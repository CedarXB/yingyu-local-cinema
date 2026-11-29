import http from 'node:http';
import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MediaPipeline } from './media-pipeline.mjs';
import { startDiscovery } from './discovery.mjs';
import { describeFile, folderTitle, IMAGE_TYPES, isCollectionName, isVersionLabel, seasonName, yearPattern } from './library-display.mjs';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIDEO_TYPES = new Map(Object.entries({mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',ogv:'video/ogg',ogg:'video/ogg',mov:'video/quicktime',mkv:'video/x-matroska',avi:'video/x-msvideo',wmv:'video/x-ms-wmv',flv:'video/x-flv',ts:'video/mp2t',m2ts:'video/mp2t',mpeg:'video/mpeg',mpg:'video/mpeg',rmvb:'application/vnd.rn-realmedia-vbr'}));
const STATIC_TYPES = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2','.json':'application/json; charset=utf-8'};
const httpError = (status, message) => Object.assign(new Error(message), {status});
const within = (root, target) => { const relative = path.relative(root, target); return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)); };
const isLoopback = (address = '') => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 24);
const artworkVersion = stat => `${stat.size.toString(36)}-${Math.trunc(stat.mtimeMs).toString(36)}`;
const HOME_BANNER_MODES = new Set(['none', 'spotlight', 'last_played']);
const artworkUrl = (id, version, kind = 'poster') => {
  if (!id) return null;
  const params = new URLSearchParams();
  if (kind !== 'poster') params.set('kind', kind);
  if (version) params.set('v', version);
  const query = params.toString();
  return `/api/artwork/${id}${query ? `?${query}` : ''}`;
};

export function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) throw httpError(416, '无效的视频字节范围');
  let start, end;
  if (!match[1]) { const suffix = Number(match[2]); if (!Number.isSafeInteger(suffix) || suffix <= 0) throw httpError(416, '无效的视频字节范围'); start = Math.max(0, size - suffix); end = size - 1; }
  else { start = Number(match[1]); end = match[2] ? Number(match[2]) : size - 1; }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end || start < 0) throw httpError(416, '无效的视频字节范围');
  return {start, end:Math.min(end, size - 1)};
}

async function atomicJSON(file, value) {
  await fsp.mkdir(path.dirname(file), {recursive:true});
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try { await fsp.writeFile(temporary, JSON.stringify(value, null, 2), {encoding:'utf8',mode:0o600}); await fsp.rename(temporary, file); }
  finally { await fsp.rm(temporary, {force:true}).catch(() => {}); }
}

async function bodyJSON(req) {
  let length = 0, body = '';
  for await (const chunk of req) { length += chunk.length; if (length > 16384) throw httpError(413, '请求内容过大'); body += chunk; }
  try { return JSON.parse(body || '{}'); } catch { throw httpError(400, '请求必须为有效 JSON'); }
}

export async function createApplication({projectRoot = PROJECT_ROOT, host = '0.0.0.0', defaultPort = 9527, writeInstance = true, onShutdown = null, mediaPipelineOptions = {}, discovery = false, discoveryPort = 9526} = {}) {
  const configDir = path.join(projectRoot, 'config'), cacheDir = path.join(projectRoot, 'cache');
  const settingsFile = path.join(configDir, 'settings.json'), progressFile = path.join(cacheDir, 'progress.json');
  const instanceFile = path.join(configDir, 'instance.json');
  let settings;
  try { settings = JSON.parse(await fsp.readFile(settingsFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error(`配置文件无法读取或已损坏：${error.message}`); settings = {version:1,mediaRoot:'',port:defaultPort,cacheEnabled:true,homeBannerMode:'none'}; await atomicJSON(settingsFile, settings); }
  if (settings && typeof settings === 'object' && settings.homeBannerMode === undefined) settings.homeBannerMode = 'none';
  if (!Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535 || typeof settings.mediaRoot !== 'string' || typeof settings.cacheEnabled !== 'boolean' || !HOME_BANNER_MODES.has(settings.homeBannerMode)) throw new Error('配置文件字段无效，请检查 config/settings.json');
  const startupPort = settings.port, instanceId = crypto.randomUUID();
  const servers = new Map(), draining = new Set();
  let index = new Map(), directories = new Map(), rootReal = '', history = {}, progressTimer = null;
  let scan = {scanning:false,error:null,count:0}, scanGeneration = 0, scanPromise = null, watcher = null, watchTimer = null, closed = false;
  let mutation = Promise.resolve();
  const serial = fn => { const operation = mutation.then(fn); mutation = operation.catch(() => {}); return operation; };
  const mediaPipeline = new MediaPipeline({...mediaPipelineOptions,projectRoot,cacheEnabled:()=>settings.cacheEnabled,verifyMedia:safeMedia});

  function pruneHistory() {
    const cutoff = Date.now() - 90 * 86400000;
    history = Object.fromEntries(Object.entries(history).filter(([,value]) => value && Number.isFinite(value.position) && Date.parse(value.updatedAt) > cutoff).sort((a,b) => Date.parse(b[1].updatedAt)-Date.parse(a[1].updatedAt)).slice(0,1000));
  }
  if (settings.cacheEnabled) {
    try { history = JSON.parse(await fsp.readFile(progressFile, 'utf8')); if (!history || typeof history !== 'object' || Array.isArray(history)) history = {}; pruneHistory(); }
    catch (error) { if (error.code !== 'ENOENT') console.warn('观看记录缓存无法读取，已忽略。'); }
  }
  async function flushProgress() { if (settings.cacheEnabled && !closed) { pruneHistory(); await atomicJSON(progressFile, history); } }
  function scheduleProgress() { if (!progressTimer) { progressTimer = setTimeout(() => { progressTimer = null; serial(flushProgress).catch(console.error); }, 2000); progressTimer.unref(); } }

  function isPrivateLanIPv4(address) {
    const parts = address.split('.').map(Number);
    if (parts.length !== 4) return false;
    return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168);
  }
  function isVirtualAdapter(name = '', address = '') {
    if (/^(169\.254\.|198\.1[89]\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(address)) return true;
    return /(?:meta|clash|mihomo|sing-box|vethernet|hyper-v|vmware|virtualbox|vbox|tailscale|zerotier|wireguard|wintun|npcap|bluetooth|蓝牙|\btun\b|\btap\b)/i.test(name);
  }
  function localAddresses() {
    const entries = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
      (list || []).filter(entry => entry && entry.family === 'IPv4' && !entry.internal).map(entry => ({name, address: entry.address}))
    );
    const realLan = entries.filter(entry => !isVirtualAdapter(entry.name, entry.address) && isPrivateLanIPv4(entry.address));
    const usable = realLan.length ? realLan : entries.filter(entry => !isVirtualAdapter(entry.name, entry.address));
    const picked = usable.length ? usable : entries;
    return [...new Set(picked.map(entry => `http://${entry.address}:${settings.port}`))];
  }
  function state() {
    return {authenticated:true,settings:{...settings},startupPort,activePorts:[...servers.keys()],scan:{...scan},network:{addresses:localAddresses()},capabilities:mediaPipeline.capabilities};
  }
  async function validateDirectory(value) {
    if (typeof value !== 'string' || !value.trim()) throw httpError(400, '请输入运行服务的电脑上的视频目录');
    if (!path.isAbsolute(value.trim())) throw httpError(400, '视频目录必须为电脑上的绝对路径');
    try { const real = await fsp.realpath(value.trim()); const stat = await fsp.stat(real); if (!stat.isDirectory()) throw new Error('不是目录'); await fsp.access(real, fs.constants.R_OK); const handle = await fsp.opendir(real); await handle.close(); return real; }
    catch { throw httpError(400, '视频目录不存在或无法读取，请检查路径和权限'); }
  }
  const publicItem = item => ({id:item.id,name:item.name,title:path.parse(item.name).name,displayTitle:item.displayTitle,year:item.year,posterUrl:item.poster ? artworkUrl(item.id, item.posterVersion) : null,bannerUrl:item.banner ? artworkUrl(item.id, item.bannerVersion, 'banner') : null,directory:item.directory,relativePath:item.relativePath,size:item.size,modifiedAt:item.modifiedAt,extension:item.extension,progress:settings.cacheEnabled ? history[item.id] || null : null});
  const parentPath = value => path.posix.dirname(value).replace(/^\.$/,'');
  const makeDirectory = (name,path) => ({name,path,count:0,firstVideo:null,poster:null,banner:null,seasons:0,hasVersions:false,year:yearPattern.exec(name)?.[1] || null});
  const directoryKind = dir => dir.seasons ? 'show' : seasonName(dir.name) ? 'season' : dir.count > 1 && dir.hasVersions && !isCollectionName(dir.name) ? 'versions' : 'collection';
  const isWatchedItem = item => {
    if (!settings.cacheEnabled) return false;
    const entry = history[item.id];
    return Boolean(entry?.duration > 0 && (entry.position / entry.duration) * 100 > 98);
  };
  function migrateProgressHistory(nextIndex) {
    if (!settings.cacheEnabled || !nextIndex.size) return;
    const byFingerprint = new Map();
    for (const item of nextIndex.values()) {
      const fp = `${item.size}|${item.mtimeMs}`;
      const bucket = byFingerprint.get(fp);
      if (bucket) bucket.push(item);
      else byFingerprint.set(fp, [item]);
    }
    let changed = false;
    for (const [oldId, entry] of Object.entries(history)) {
      if (nextIndex.has(oldId) || !entry?.fingerprint) continue;
      const matches = byFingerprint.get(entry.fingerprint);
      if (!matches || matches.length !== 1) continue;
      const target = matches[0];
      const existing = history[target.id];
      if (!existing || Date.parse(entry.updatedAt) > Date.parse(existing.updatedAt)) {
        history[target.id] = entry;
      }
      delete history[oldId];
      changed = true;
    }
    if (changed) scheduleProgress();
  }
  function countWatchedByDirectory() {
    const counts = new Map();
    if (!settings.cacheEnabled) return counts;
    for (const item of index.values()) {
      if (!isWatchedItem(item)) continue;
      for (let parent = item.directory;; parent = parentPath(parent)) {
        counts.set(parent, (counts.get(parent) || 0) + 1);
        if (!parent) break;
      }
    }
    return counts;
  }
  const publicDirectory = (dir,grouped,watchedCounts) => ({name:dir.name,path:dir.path,count:dir.count,...(grouped ? {
    displayTitle:folderTitle(dir.name),kind:directoryKind(dir),seasons:dir.seasons,
    posterUrl:dir.poster ? artworkUrl(dir.poster, index.get(dir.poster)?.posterVersion) : null,
    bannerUrl:dir.banner ? artworkUrl(dir.banner, index.get(dir.banner)?.bannerVersion, 'banner') : null,
    watchedCount:watchedCounts?.get(dir.path) || 0,
  } : {})});
  const compareNames = (a,b) => a.localeCompare(b,'zh-CN',{numeric:true});
  const compareByRelease = (aYear,aName,bYear,bName) => {
    const diff = (Number(aYear) || Number.POSITIVE_INFINITY) - (Number(bYear) || Number.POSITIVE_INFINITY);
    return diff !== 0 ? diff : compareNames(aName,bName);
  };
  const compareByYearDesc = (aYear,aName,bYear,bName) => {
    const diff = (Number(bYear) || -1) - (Number(aYear) || -1);
    return diff !== 0 ? diff : compareNames(aName,bName);
  };
  function groupChildren(children) {
    const folded = new Set(children.filter(dir=>dir.count === 1 && !dir.seasons && !isCollectionName(dir.name)).map(dir=>dir.firstVideo));
    return {folded, visible:children.filter(dir=>dir.count && !folded.has(dir.firstVideo))};
  }
  function libraryShelves(groups, compareItems, relatedPath, relatedItems, watchedCounts) {
    const foldersByShelf = new Map(groups.map(dir=>[dir.path, []]));
    const filesByShelf = new Map(groups.map(dir=>[dir.path, []]));
    for (const dir of directories.values()) {
      if (dir.path) foldersByShelf.get(parentPath(dir.path))?.push(dir);
    }
    for (const item of index.values()) filesByShelf.get(item.directory)?.push(item);

    return groups.map(dir=>{
      const folders = foldersByShelf.get(dir.path).sort((a,b)=>compareByRelease(a.year,a.name,b.year,b.name));
      const {folded, visible} = groupChildren(folders);
      const files = [...filesByShelf.get(dir.path), ...Array.from(folded,id=>index.get(id))];
      const related = dir.path === relatedPath;
      if (related) files.push(...relatedItems);
      files.sort((a,b)=>compareByRelease(a.year,a.relativePath,b.year,b.relativePath));
      const shelf = publicDirectory(dir,true,watchedCounts);
      const cards = files.map(item=>({item:publicItem(item)}));
      const folderCards = visible.map(folder=>({folder:publicDirectory(folder,true,watchedCounts), _year:folder.year, _name:folder.name}));
      if (shelf.kind === 'show') {
        cards.unshift(...folderCards.map(({folder})=>({folder})));
      } else {
        const merged = [
          ...files.map(item=>({entry:{item:publicItem(item)}, _year:item.year, _name:item.relativePath})),
          ...folderCards.map(({folder,_year,_name})=>({entry:{folder}, _year, _name})),
        ].sort((a,b)=>compareByRelease(a._year,a._name,b._year,b._name));
        cards.splice(0, cards.length, ...merged.map(({entry})=>entry));
      }
      return {...shelf, count:shelf.count + (related ? relatedItems.length : 0), related, totalEntries:cards.length, entries:cards.slice(0,12)};
    });
  }

  async function scanRoot() {
    const generation = ++scanGeneration, root = settings.mediaRoot;
    scan = {scanning:true,error:null,count:index.size};
    const work = (async () => {
      const nextIndex = new Map(), nextDirectories = new Map([['',makeDirectory('视频库','')]]);
      const artworkVersions = new Map();
      const readArtworkVersion = (artPath) => {
        if (!artPath) return Promise.resolve(null);
        if (artworkVersions.has(artPath)) return artworkVersions.get(artPath);
        const task = fsp.stat(artPath).then(st => st.isFile() ? artworkVersion(st) : null).catch(() => null);
        artworkVersions.set(artPath, task);
        return task;
      };
      try {
        if (!root) { if (generation === scanGeneration) { index = nextIndex; directories = nextDirectories; rootReal = ''; scan = {scanning:false,error:null,count:0}; } return; }
        const real = await validateDirectory(root), pending = [{absolute:real,relative:''}];
        let skipped = 0;
        while (pending.length && generation === scanGeneration && !closed) {
          const directory = pending.shift();
          let entries;
          try { entries = await fsp.readdir(directory.absolute, {withFileTypes:true}); } catch (error) { if (directory.relative === '') throw error; skipped++; continue; }
          const names = new Map(entries.filter(entry=>entry.isFile()).map(entry=>[entry.name.toLowerCase(),entry.name]));
          const onlyVideo = [...names.keys()].filter(name=>VIDEO_TYPES.has(path.extname(name).slice(1))).length === 1;
          const current = nextDirectories.get(directory.relative);
          for (const entry of entries) {
            if (entry.isSymbolicLink()) continue;
            const relative = directory.relative ? `${directory.relative}/${entry.name}` : entry.name;
            const absolute = path.join(directory.absolute, entry.name);
            if (entry.isDirectory()) { nextDirectories.set(relative,makeDirectory(entry.name,relative)); pending.push({absolute,relative}); }
            else if (entry.isFile()) {
              const extension = path.extname(entry.name).slice(1).toLowerCase(); if (!VIDEO_TYPES.has(extension)) continue;
              try {
                const stat = await fsp.stat(absolute), id = hash(`${real}|${relative}|${stat.size}|${stat.mtimeMs}`);
                const item = {id,name:entry.name,directory:directory.relative,relativePath:relative,size:stat.size,mtimeMs:stat.mtimeMs,modifiedAt:stat.mtime.toISOString(),extension,absolute};
                Object.assign(item,await describeFile(item,names,onlyVideo,actual=>within(real,actual)));
                item.posterVersion = await readArtworkVersion(item.poster);
                item.bannerVersion = await readArtworkVersion(item.banner);
                nextIndex.set(id,item);
                current.hasVersions ||= isVersionLabel(entry.name);
                for (let parent = directory.relative;; parent = parentPath(parent)) {
                  const group = nextDirectories.get(parent);
                  group.count++;
                  group.firstVideo ??= id;
                  if (item.poster) group.poster ??= id;
                  if (item.banner) group.banner ??= id;
                  if (item.year && (!group.year || Number(item.year) < Number(group.year))) group.year = item.year;
                  if (!parent) break;
                }
              } catch { skipped++; }
            }
          }
        }
        for (const dir of nextDirectories.values()) {
          if (!dir.path || !dir.count) continue;
          const parent = nextDirectories.get(parentPath(dir.path));
          if (seasonName(dir.name)) parent.seasons++;
          parent.hasVersions ||= isVersionLabel(dir.name);
        }
        if (generation === scanGeneration && !closed) { index = nextIndex; directories = nextDirectories; rootReal = real; migrateProgressHistory(nextIndex); scan = {scanning:false,error:skipped ? `${skipped} 项资源无法读取，已跳过` : null,count:index.size}; }
      } catch (error) { if (generation === scanGeneration) { index = new Map(); directories = nextDirectories; rootReal = ''; scan = {scanning:false,error:error.message,count:0}; } }
    })();
    scanPromise = work; await work;
  }
  function installWatcher() {
    watcher?.close(); watcher = null;
    if (!settings.mediaRoot || !rootReal || closed) return;
    try { watcher = fs.watch(rootReal,{recursive:true},() => { clearTimeout(watchTimer); watchTimer = setTimeout(() => scanRoot().catch(console.error),750); watchTimer.unref(); }); watcher.on('error',() => { scan.error = '目录监听已停止，请使用刷新重新扫描'; }); }
    catch { scan.error = '自动监听不可用，请使用刷新更新视频库'; }
  }
  async function collectValidArtworkKeys() {
    if (!settings.mediaRoot) return new Set();
    if (!rootReal) return null;
    const validKeys = new Set();
    const artChecks = new Map();
    const resolveArtKey = (artPath, maxWidth) => {
      const cacheKey = `${artPath}|${maxWidth}`;
      if (artChecks.has(cacheKey)) return artChecks.get(cacheKey);
      const task = (async () => {
        try {
          const actual = await fsp.realpath(artPath);
          if (!within(rootReal, actual) || !IMAGE_TYPES.has(path.extname(actual).toLowerCase())) return null;
          const stat = await fsp.stat(actual);
          return stat.isFile() ? mediaPipeline.artworkKey(actual, stat, maxWidth) : null;
        } catch {
          return null;
        }
      })();
      artChecks.set(cacheKey, task);
      return task;
    };
    for (const item of index.values()) {
      if (!item.poster && !item.banner) continue;
      try {
        const videoStat = await fsp.stat(item.absolute);
        if (!videoStat.isFile()) continue;
      } catch {
        continue;
      }
      if (item.poster) {
        const key = await resolveArtKey(item.poster, mediaPipeline.artworkMaxWidth);
        if (key) validKeys.add(key);
      }
      if (item.banner) {
        const key = await resolveArtKey(item.banner, 1280);
        if (key) validKeys.add(key);
      }
    }
    return validKeys;
  }
  async function clearCache({pruneArtwork = true} = {}) {
    clearTimeout(progressTimer); progressTimer = null; history = {};
    // Only derived cache files are removed; original media and active streams stay untouched.
    await fsp.rm(progressFile, {force:true});
    const validArtworkKeys = pruneArtwork ? await collectValidArtworkKeys() : null;
    const {deferred, artworkRemoved = 0} = await mediaPipeline.clearCache({validArtworkKeys});
    return {cleared:true,deferred,artworkRemoved,message:deferred ? `缓存已清理，正在播放的影片将在结束后释放` : '缓存已清理，当前播放不受影响'};
  }
  function stopListener(port) {
    const server = servers.get(port); if (!server) return;
    servers.delete(port); draining.add(server);
    server.close(() => draining.delete(server)); server.closeIdleConnections();
    const timer = setTimeout(() => { server.closeAllConnections(); draining.delete(server); },30000); timer.unref();
  }
  async function bind(port) {
    const server = http.createServer((req,res) => handle(req,res).catch(error => {
      if (res.headersSent) { res.destroy(); return; }
      json(res,error.status || 500,{error:error.status ? error.message : '服务处理失败，请查看运行日志'});
      if (!error.status) console.error(error);
    }));
    server.requestTimeout = 30000; server.headersTimeout = 15000;
    await new Promise((resolve,reject) => { server.once('error',reject); server.listen(port,host,() => { server.removeListener('error',reject); resolve(); }); });
    server.on('error',error => console.error('监听错误',error));
    servers.set(port,server); return server;
  }
  async function writeInstanceInfo() { if (writeInstance) await atomicJSON(instanceFile,{pid:process.pid,instanceId,startupPort,port:settings.port,activePorts:[...servers.keys()],projectRoot}); }
  async function applySettings(input, req) {
    const next = {...settings};
    if ('port' in input) { if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw httpError(400,'端口必须为 1～65535 的整数'); next.port = input.port; }
    if ('cacheEnabled' in input) { if (typeof input.cacheEnabled !== 'boolean') throw httpError(400,'缓存开关值无效'); next.cacheEnabled = input.cacheEnabled; }
    if ('homeBannerMode' in input) { if (!HOME_BANNER_MODES.has(input.homeBannerMode)) throw httpError(400,'首页横幅模式无效'); next.homeBannerMode = input.homeBannerMode; }
    if ('mediaRoot' in input) { next.mediaRoot = input.mediaRoot === '' && settings.mediaRoot === '' ? '' : await validateDirectory(input.mediaRoot); }
    const newListener = !servers.has(next.port);
    if (newListener) { try { await bind(next.port); } catch (error) { throw httpError(409,`无法监听端口 ${next.port}，可能已被占用或被系统拒绝（${error.code || '未知错误'}）`); } }
    try { await atomicJSON(settingsFile,next); }
    catch { if (newListener) stopListener(next.port); throw httpError(500,'配置无法保存，原目录与端口已保留'); }
    const previous = settings; settings = next;
    for (const port of servers.keys()) if (port !== startupPort && port !== settings.port) stopListener(port);
    if (previous.cacheEnabled && !settings.cacheEnabled) await clearCache({pruneArtwork:false});
    if (previous.mediaRoot !== settings.mediaRoot) { watcher?.close(); index = new Map(); directories = new Map(); await scanRoot(); installWatcher(); }
    await writeInstanceInfo().catch(error => console.warn('运行实例记录保存失败',error.message));
    let url = new URL(`http://${req.headers.host}`);
    // A settings drawer can be opened from a player or a filtered library page.
    // Preserve that page when moving ports; never accept an off-site redirect.
    if (req.headers.referer) { try { const page = new URL(req.headers.referer); if (page.origin === url.origin) url = page; } catch {} }
    url.port = String(settings.port);
    return {...state(req),redirectUrl:url.href};
  }
  function json(res,status,value,headers={}) { const data = JSON.stringify(value); res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(data),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}); res.end(data); }
  function validateHost(req) {
    let hostname; try { hostname = new URL(`http://${req.headers.host}`).hostname.replace(/^\[|\]$/g,''); } catch { throw httpError(400,'访问地址无效'); }
    const allowed = new Set(['localhost','127.0.0.1','::1',os.hostname().toLowerCase(),...Object.values(os.networkInterfaces()).flat().filter(Boolean).map(entry => entry.address)]);
    if (!allowed.has(hostname.toLowerCase())) throw httpError(403,'请使用 localhost 或电脑的局域网 IP 访问');
  }
  function validateRequestSource(req, route) {
    // Opening a public page from a bookmark, external link or browser tool is
    // navigation, not an API call. Fetch Metadata can legitimately mark that
    // navigation cross-site. Exempt only top-level, read-only app-shell routes;
    // frames, data/media requests and every mutation still require our origin.
    const pageNavigation = ['GET','HEAD'].includes(req.method)
      && ['/', '/index.html', '/play', '/player', '/watch'].includes(route)
      && req.headers['sec-fetch-mode'] === 'navigate'
      && req.headers['sec-fetch-dest'] === 'document';
    if (pageNavigation) return;
    if (req.headers.origin) { let origin; try { origin = new URL(req.headers.origin); } catch { throw httpError(403,'请求来源无效'); } if (origin.host !== req.headers.host || origin.protocol !== 'http:') throw httpError(403,'不允许跨站请求'); }
    if (req.headers['sec-fetch-site'] === 'cross-site') throw httpError(403,'不允许跨站请求');
  }
  async function safeMedia(id) {
    const item = index.get(id); if (!item || !rootReal) throw httpError(404,'视频已移动、删除或资源目录已切换，请返回视频库刷新');
    let actual, stat;
    try { actual = await fsp.realpath(item.absolute); if (!within(rootReal,actual)) throw new Error('越界'); stat = await fsp.stat(actual); }
    catch { throw httpError(404,'视频已移动、删除或无法访问'); }
    if (!stat.isFile() || stat.size !== item.size || stat.mtimeMs !== item.mtimeMs) throw httpError(409,'视频文件已变化，请刷新视频库后重新打开');
    return {item,actual,stat};
  }
  async function handle(req,res) {
    validateHost(req);
    const url = new URL(req.url,`http://${req.headers.host}`), route = url.pathname;
    validateRequestSource(req, route);
    res.setHeader('X-Content-Type-Options','nosniff'); res.setHeader('Referrer-Policy','same-origin');
    if (route === '/api/health' && req.method === 'GET') return json(res,200,{ok:true,service:'local-cinema',instanceId,port:settings.port});
    if (route === '/api/playback/diagnostic' && req.method === 'POST') {
      const input = await bodyJSON(req).catch(() => ({}));
      if (writeInstance) console.log('[playback-diag]', JSON.stringify({ua: req.headers['user-agent'], ...input}));
      return json(res,200,{ok:true});
    }
    if (route === '/api/state' && req.method === 'GET') return json(res,200,state());
    if (route === '/api/auth' && req.method === 'POST') {
      const token = crypto.randomBytes(32).toString('hex');
      return json(res,200,{authenticated:true},{'Set-Cookie':`cinema_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`});
    }
    if (route.startsWith('/api/') || route.startsWith('/media/') || route.startsWith('/hls/')) {
      if (route === '/api/shutdown' && req.method === 'POST') {
        if (!isLoopback(req.socket.remoteAddress)) throw httpError(403,'仅运行服务的电脑可关闭服务');
        const input = await bodyJSON(req);
        if (input.instanceId !== instanceId) throw httpError(409,'服务实例已变化，已取消关闭操作');
        if (typeof onShutdown !== 'function') throw httpError(503,'当前运行方式未启用远程关闭入口');
        res.once('finish',()=>setImmediate(()=>Promise.resolve(onShutdown()).catch(error=>console.error('服务关闭失败',error))));
        return json(res,200,{stopping:true,instanceId,message:'正在保存观看进度并关闭服务'});
      }
      if (route.startsWith('/api/artwork/') && ['GET','HEAD'].includes(req.method)) {
        const {item} = await safeMedia(route.slice('/api/artwork/'.length));
        const kind = url.searchParams.get('kind') === 'banner' ? 'banner' : 'poster';
        const source = kind === 'banner' ? item.banner : item.poster;
        const maxWidth = kind === 'banner' ? 1280 : mediaPipeline.artworkMaxWidth;
        let actual, stat;
        try {
          if (!source) throw new Error('无图片');
          actual = await fsp.realpath(source);
          if (!within(rootReal,actual) || !IMAGE_TYPES.has(path.extname(actual).toLowerCase())) throw new Error('无效图片');
          stat = await fsp.stat(actual);
          if (!stat.isFile()) throw new Error('无效图片');
        } catch { throw httpError(404,'图片不存在或无法读取'); }
        const version = artworkVersion(stat);
        const thumb = await mediaPipeline.artworkThumbnail(actual, stat, { maxWidth });
        const file = thumb ? thumb.file : actual;
        const length = thumb ? thumb.size : stat.size;
        const contentType = thumb ? thumb.contentType : IMAGE_TYPES.get(path.extname(actual).toLowerCase());
        const etag = thumb ? thumb.etag : `"${hash(`${actual}|${stat.size}|${Math.trunc(stat.mtimeMs)}|raw`)}"`;
        const cacheControl = url.searchParams.get('v') === version ? 'private, max-age=31536000, immutable' : 'private, no-cache';
        const lastModified = stat.mtime.toUTCString();
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, {'ETag':etag,'Last-Modified':lastModified,'Cache-Control':cacheControl});
          return res.end();
        }
        res.writeHead(200,{'Content-Type':contentType,'Content-Length':length,'ETag':etag,'Last-Modified':lastModified,'Cache-Control':cacheControl});
        if (req.method === 'HEAD') return res.end();
        const image = fs.createReadStream(file); image.on('error',()=>res.destroy()); res.on('close',()=>image.destroy()); image.pipe(res); return;
      }
      if (route.startsWith('/api/subtitles/') && ['GET','HEAD'].includes(req.method)) {
        const bitmap = /^\/api\/subtitles\/([a-f0-9]{24})\/(\d+)\.sup$/.exec(route);
        if (bitmap) {
          const media = await safeMedia(bitmap[1]);
          const data = await mediaPipeline.bitmapSubtitle(media,Number(bitmap[2]),Number(url.searchParams.get('start') || 0));
          res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':data.length,'Cache-Control':'no-store'});
          res.end(req.method === 'HEAD' ? undefined : data); return;
        }
        const match = /^\/api\/subtitles\/([a-f0-9]{24})\/(\d+)\.vtt$/.exec(route);
        if (!match) throw httpError(404,'字幕轨道不存在');
        const media = await safeMedia(match[1]);
        const from = url.searchParams.get('from');
        const subtitle = await mediaPipeline.subtitle(media,Number(match[2]),Number(url.searchParams.get('start') || 0),from === null ? null : Number(from));
        res.writeHead(200,{'Content-Type':'text/vtt; charset=utf-8','Content-Length':subtitle.length,'Cache-Control':'no-store'});
        res.end(req.method === 'HEAD' ? undefined : subtitle); return;
      }
      if (route === '/api/playback/close' && req.method === 'POST') { const input = await bodyJSON(req); return json(res,200,await mediaPipeline.stop(input.sessionId)); }
      if (route.startsWith('/api/playback/session/') && req.method === 'DELETE') return json(res,200,await mediaPipeline.stop(route.slice('/api/playback/session/'.length)));
      if (route.startsWith('/api/playback/') && ['GET','POST'].includes(req.method)) {
        const media = await safeMedia(route.slice('/api/playback/'.length));
        if (req.method === 'GET') return json(res,200,await mediaPipeline.describe(media));
        const created = await mediaPipeline.create(media,await bodyJSON(req));
        if (writeInstance) console.log('[playback-create]', JSON.stringify({ext: media.item.extension, mode: created.mode, videoMode: created.videoMode, sourceTimeline: Boolean(created.sourceTimeline), ua: req.headers['user-agent']}));
        return json(res,200,created);
      }
      if (route.startsWith('/hls/') && ['GET','HEAD'].includes(req.method)) {
        const match = /^\/hls\/([a-f0-9]{32})\/([^/]+)$/.exec(route); if (!match) throw httpError(404,'播放分片不存在');
        const resource = await mediaPipeline.resource(match[1],match[2]);
        let released = false; const release = ()=>{ if (!released) { released = true; resource.release(); } };
        // A queue switch can abort the request while resource() is opening the
        // file. Its close event has already fired in that case.
        if (res.destroyed || res.writableEnded) { release(); return; }
        let range;
        try { range = parseRange(req.headers.range, resource.size); }
        catch (error) { release(); return json(res,416,{error:error.message},{'Content-Range':`bytes */${resource.size}`,'Accept-Ranges':'bytes'}); }
        res.once('close',release); res.once('finish',release);
        const headers = {'Content-Type':resource.type,'Accept-Ranges':'bytes','Cache-Control':'private, no-cache','Content-Length':range ? range.end-range.start+1 : resource.size};
        if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${resource.size}`;
        res.writeHead(range ? 206 : 200,headers);
        if (writeInstance && (match[2] === 'index.m3u8' || match[2] === 'init.mp4')) {
          console.log('[hls-get]', req.method, match[2], range ? 206 : 200, req.headers.range || 'full', req.headers['user-agent'] || '');
        }
        if (req.method === 'HEAD' || !resource.size) { res.end(); release(); return; }
        const stream = resource.handle.createReadStream({...(range || {}),highWaterMark:256*1024,autoClose:false}); stream.on('error',()=>{ release(); res.destroy(); }); res.once('close',()=>stream.destroy()); stream.pipe(res); return;
      }
      if (route === '/api/settings' && req.method === 'POST') { const input = await bodyJSON(req); return json(res,200,await serial(() => applySettings(input,req))); }
      if (route === '/api/cache/clear' && req.method === 'POST') return json(res,200,await serial(() => clearCache({pruneArtwork:true})));
      if (route === '/api/refresh' && req.method === 'POST') { await scanRoot(); installWatcher(); return json(res,200,state(req)); }
      if (route === '/api/library' && req.method === 'GET') {
        const directory = url.searchParams.get('directory') || '', q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const recent = url.searchParams.get('recent') === 'true', recursive = url.searchParams.get('recursive') === 'true';
        const sort = url.searchParams.get('sort') || '';
        const grouped = url.searchParams.get('grouped') === 'true' && !q && !recent;
        const withShelves = grouped && !directory && !recursive && url.searchParams.get('shelves') === 'true';
        const page = Math.max(1,Math.min(100000,parseInt(url.searchParams.get('page'),10)||1)), pageSize = Math.max(1,Math.min(200,parseInt(url.searchParams.get('pageSize'),10)||60));
        const current = directories.get(directory);
        const kind = grouped && current ? directoryKind(current) : null;
        const chronological = grouped && Boolean(directory) && ['collection','show'].includes(kind);
        const flatSort = !grouped && sort === 'year-desc';
        const children = flatSort ? [] : [...directories.values()].filter(item=>item.path && parentPath(item.path) === directory).sort((a,b)=>
          chronological ? compareByRelease(a.year,a.name,b.year,b.name) : compareNames(a.name,b.name)
        );
        const {folded, visible:visibleChildren} = grouped ? groupChildren(children) : {folded:new Set(), visible:children};
        const isDescendant = value => !directory || value === directory || value.startsWith(`${directory}/`);
        let list = [...index.values()].filter(item => {
          if (recent && (!settings.cacheEnabled || !(history[item.id]?.position > 0))) return false;
          const inDirectory = recent || recursive || q ? isDescendant(item.directory) : item.directory === directory || folded.has(item.id);
          return inDirectory && (!q || `${item.relativePath}\n${item.displayTitle}\n${item.year || ''}`.toLowerCase().includes(q));
        });
        const compareItems = recent ? (a,b) => Date.parse(history[b.id].updatedAt)-Date.parse(history[a.id].updatedAt)
          : sort === 'year-desc' ? (a,b) => compareByYearDesc(a.year, a.displayTitle || a.name, b.year, b.displayTitle || b.name)
          : chronological ? (a,b) => compareByRelease(a.year,a.relativePath,b.year,b.relativePath)
          : (a,b) => compareNames(grouped ? a.relativePath : a.name, grouped ? b.relativePath : b.name);
        // The home shelf groups titles with “陷落” for browsing across folders.
        const relatedShelf = withShelves && visibleChildren.find(dir=>folderTitle(dir.name) === '陷落');
        const relatedItems = relatedShelf ? list.filter(item=>item.displayTitle.includes('陷落')) : [];
        if (relatedItems.length) {
          const relatedIds = new Set(relatedItems.map(item=>item.id));
          list = list.filter(item=>!relatedIds.has(item.id));
        }
        list.sort(compareItems);
        const breadcrumbs = [{name:'视频库',path:''}]; let accumulated = ''; for (const part of directory.split('/').filter(Boolean)) { accumulated += `${accumulated ? '/' : ''}${part}`; breadcrumbs.push({name:grouped ? folderTitle(part) : part,path:accumulated}); }
        const items = list.slice((page-1)*pageSize,page*pageSize).map(item=>{
          const result = publicItem(item);
          if (kind === 'versions') {
            const label = item.directory === directory ? result.title.trim() : path.posix.basename(item.directory);
            if (isVersionLabel(label)) result.displayTitle = label;
          }
          return result;
        });
        const watchedCounts = grouped ? countWatchedByDirectory() : null;
        const shelves = withShelves && page === 1 ? libraryShelves(visibleChildren,compareItems,relatedItems.length ? relatedShelf.path : null,relatedItems,watchedCounts) : undefined;
        let lastPlayedItem = null, lastPlayedAt = -1;
        if (settings.cacheEnabled && page === 1 && !directory && !q && !recent) {
          for (const item of index.values()) {
            const entry = history[item.id];
            if (!(entry?.position > 0)) continue;
            const ts = Date.parse(entry.updatedAt) || 0;
            if (ts > lastPlayedAt) { lastPlayedAt = ts; lastPlayedItem = item; }
          }
        }
        const lastPlayed = page === 1 && !directory && !q && !recent ? (lastPlayedItem ? publicItem(lastPlayedItem) : null) : undefined;
        return json(res,200,{items,shelves,lastPlayed,directories:visibleChildren.map(dir=>publicDirectory(dir,grouped,watchedCounts)),current:current && publicDirectory(current,grouped,watchedCounts),total:list.length,totalInLibrary:index.size,page,pageSize,breadcrumbs,scan:{...scan}});
      }
      if (route.startsWith('/api/media/') && req.method === 'GET') { const {item} = await safeMedia(route.slice(11)); const queue = [...index.values()].filter(entry=>entry.directory===item.directory).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true})); return json(res,200,{item:publicItem(item),queue:queue.map(publicItem)}); }
      if (route === '/api/progress' && req.method === 'POST') {
        const {id,position,duration} = await bodyJSON(req);
        if (!index.has(id)) throw httpError(404,'视频已失效，请刷新视频库');
        if (!Number.isFinite(position) || !Number.isFinite(duration) || position < 0 || duration < 0 || position > duration+1) throw httpError(400,'播放进度无效');
        if (settings.cacheEnabled) { const item = index.get(id); history[id] = {position,duration,updatedAt:new Date().toISOString(),fingerprint:`${item.size}|${item.mtimeMs}`}; pruneHistory(); scheduleProgress(); }
        return json(res,200,{saved:settings.cacheEnabled});
      }
      if (route.startsWith('/media/') && ['GET','HEAD'].includes(req.method)) {
        const rawId = route.slice(7);
        const mediaId = /^[a-f0-9]+\.[a-z0-9]+$/i.test(rawId) ? rawId.slice(0, rawId.indexOf('.')) : rawId;
        const {item,actual,stat} = await safeMedia(mediaId);
        let range; try { range = parseRange(req.headers.range,stat.size); } catch (error) { return json(res,416,{error:error.message},{'Content-Range':`bytes */${stat.size}`,'Accept-Ranges':'bytes'}); }
        const headers = {'Content-Type':VIDEO_TYPES.get(item.extension),'Accept-Ranges':'bytes','Cache-Control':'private, no-cache','Content-Length':range ? range.end-range.start+1 : stat.size};
        if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
        res.writeHead(range ? 206 : 200,headers);
        if (writeInstance && (!range || range.start === 0)) {
          console.log('[media-get]', req.method, item.extension, range ? 206 : 200, req.headers.range || 'full', req.headers['user-agent'] || '');
        }
        if (req.method === 'HEAD' || !stat.size) return res.end();
        const stream = fs.createReadStream(actual,{...(range || {}),highWaterMark:256*1024}); stream.on('error',()=>res.destroy()); res.on('close',()=>stream.destroy()); stream.pipe(res); return;
      }
      throw httpError(404,'接口不存在');
    }
    if (!['GET','HEAD'].includes(req.method)) throw httpError(405,'不支持此请求方式');
    let decoded; try { decoded = decodeURIComponent(route); } catch { throw httpError(400,'路径无效'); }
    const publicDir = path.join(projectRoot,'public');
    const relative = ['/', '/play', '/player', '/watch'].includes(decoded) ? 'index.html' : decoded.replace(/^\/+/, '');
    const file = path.resolve(publicDir,relative); if (!within(publicDir,file)) throw httpError(403,'路径无效');
    let actual, stat; try { actual = await fsp.realpath(file); if (!within(publicDir,actual)) throw new Error(); stat = await fsp.stat(actual); if (!stat.isFile()) throw new Error(); } catch { throw httpError(404,'页面或资源不存在'); }
    res.writeHead(200,{'Content-Type':STATIC_TYPES[path.extname(actual)] || 'application/octet-stream','Content-Length':stat.size,'Cache-Control':'no-cache','Content-Security-Policy':"default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-eval'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"});
    if (req.method === 'HEAD') return res.end(); const stream = fs.createReadStream(actual); stream.on('error',()=>res.destroy()); res.on('close',()=>stream.destroy()); stream.pipe(res);
  }

  try { await bind(startupPort); } catch (error) { await mediaPipeline.close(); throw error; }
  try { await writeInstanceInfo(); } catch (error) { stopListener(startupPort); await mediaPipeline.close(); throw new Error(`实例信息无法保存：${error.message}`); }
  const discoveryService = discovery ? await startDiscovery({getPort:()=>settings.port,port:discoveryPort,host}) : null;
  // Build asynchronously so a large library does not block startup or the settings page.
  scanRoot().then(installWatcher).catch(console.error);
  return {
    startupPort, instanceId,
    get settings() { return {...settings}; },
    get activePorts() { return [...servers.keys()]; },
    get discoveryPort() { return discoveryService?.port ?? null; },
    waitForScan:() => scanPromise,
    async close() {
      clearTimeout(watchTimer); watcher?.close(); await mutation; clearTimeout(progressTimer); await flushProgress().catch(console.error); closed = true; scanGeneration++;
      await discoveryService?.close();
      await mediaPipeline.close();
      const all = [...servers.values(),...draining]; servers.clear(); draining.clear();
      await Promise.all(all.map(server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); })));
      if (writeInstance) { try { const instance = JSON.parse(await fsp.readFile(instanceFile,'utf8')); if (instance.instanceId === instanceId) await fsp.rm(instanceFile,{force:true}); } catch {} }
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    let app, stopping = false;
    const stop = async () => { if (stopping) return; stopping = true; console.log(`[${new Date().toISOString()}] 正在关闭本地影院…`); await app.close(); console.log(`[${new Date().toISOString()}] 服务已正常关闭。`); process.exit(0); };
    console.log(`[${new Date().toISOString()}] 正在读取配置并启动本地影院…`);
    app = await createApplication({onShutdown:stop,discovery:true});
    console.log(`\n[${new Date().toISOString()}] READY 本地影院已就绪：http://localhost:${app.settings.port}\n关闭网页后服务继续运行。双击“停止播放器.bat”或按 Ctrl+C 停止服务。\n`);
    process.on('SIGINT',stop); process.on('SIGTERM',stop);
  } catch (error) { console.error(`启动失败：${error.message}`); process.exitCode = 1; }
}
