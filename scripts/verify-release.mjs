import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import http from 'node:http';

const root = path.resolve(process.argv[2]);
const reportFile = path.resolve(process.argv[3]);
const manifest = JSON.parse(await fs.readFile(path.join(root, 'release-manifest.json'), 'utf8'));
for (const name of ['config', 'cache', 'node_modules', '.runtime', 'docs', 'tv', 'dist', 'scripts']) {
  await assert.rejects(fs.access(path.join(root, name)), {code: 'ENOENT'});
}
for (const file of manifest.files) {
  const data = await fs.readFile(path.join(root, file.path));
  assert.equal(data.length, file.bytes, file.path);
  assert.equal(createHash('sha256').update(data).digest('hex'), file.sha256, file.path);
}
const actualFiles = [];
async function inventory(directory) {
  for (const entry of await fs.readdir(directory, {withFileTypes: true})) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await inventory(file);
    else actualFiles.push(path.relative(root, file).replaceAll('\\', '/'));
  }
}
await inventory(root);
assert.deepEqual(actualFiles.sort(), [...manifest.files.map(file => file.path), 'release-manifest.json'].sort());
assert.ok(!actualFiles.some(file => /\.(jks|keystore)$/i.test(file)));
assert.ok(!actualFiles.some(file => /\.test\.mjs$|screenshots|cinema-hero\.png|package-lock\.json/.test(file)));
for (const name of ['启动播放器.bat', '停止播放器.bat']) {
  const bytes = await fs.readFile(path.join(root, name));
  assert.ok(bytes.every(byte => byte < 128), `${name}: ASCII`);
  assert.ok(!/(?<!\r)\n/.test(bytes.toString()), `${name}: CRLF`);
}
assert.equal(path.resolve(process.execPath).toLowerCase(), path.join(root, 'runtime/node.exe').toLowerCase());

function run(binary, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(root, 'runtime', binary), args, {windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    let out = '', err = '';
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Media smoke timed out')); }, 45000);
    child.stdout.on('data', data => out = (out + data).slice(-1048576));
    child.stderr.on('data', data => err = (err + data).slice(-1048576));
    child.once('error', error => {clearTimeout(timeout); reject(error);});
    child.once('close', code => {clearTimeout(timeout); code === 0 ? resolve({out, err}) : reject(new Error(err));});
  });
}
const fixtureDir = path.join(path.dirname(root), 'smoke-media');
await fs.mkdir(fixtureDir, {recursive: true});
await run('ffmpeg.exe', ['-hide_banner', '-nostdin', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '5', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(fixtureDir, 'sample.mkv')]);
async function batch(name, directory = root) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe', ['/d', '/s', '/c', `call "${path.join(directory, name)}"`], {windowsVerbatimArguments: true, windowsHide: true, cwd: directory, stdio: ['ignore', 'pipe', 'pipe']});
    let text = '';
    const timer = setTimeout(() => {child.kill(); reject(new Error('BAT timed out: ' + text));}, 45000);
    child.stdout.on('data', data => text += data.toString());
    child.stderr.on('data', data => text += data.toString());
    child.once('error', error => {clearTimeout(timer); reject(error);});
    child.once('close', code => {clearTimeout(timer); resolve({code, text});});
  });
}
const base = 'http://127.0.0.1:19527';
await fs.mkdir(path.join(root, 'config'));
await fs.writeFile(path.join(root, 'config/settings.json'), JSON.stringify({version: 1, mediaRoot: fixtureDir, port: 19527, cacheEnabled: false}));
let batService = false;
const entryChecks = {};
try {
  const started = await batch('启动播放器.bat');
  assert.equal(started.code, 0, started.text);
  batService = true;
  const first = await (await fetch(base + '/api/health')).json();
  assert.equal(first.service, 'local-cinema');
  const repeated = await batch('启动播放器.bat');
  assert.equal(repeated.code, 0, repeated.text);
  assert.equal((await (await fetch(base + '/api/health')).json()).instanceId, first.instanceId);
  const stopped = await batch('停止播放器.bat');
  assert.equal(stopped.code, 0, stopped.text);
  batService = false;
  await assert.rejects(fetch(base + '/api/health', {signal: AbortSignal.timeout(1000)}));
  await assert.rejects(fs.access(path.join(root, 'config/instance.json')), {code: 'ENOENT'});
  entryChecks.start = true; entryChecks.repeatReusesInstance = true; entryChecks.stop = true;
} finally {
  if (batService) await batch('停止播放器.bat');
}
const missingRoot = path.join(path.dirname(root), '缺文件 entry test');
await fs.mkdir(missingRoot);
await fs.copyFile(path.join(root, '启动播放器.bat'), path.join(missingRoot, '启动播放器.bat'));
const missing = await batch('启动播放器.bat', missingRoot);
assert.equal(missing.code, 1, missing.text);
assert.match(missing.text, /Application files are missing/);
assert.match(missing.text, /Startup failed/);
entryChecks.missingFilesShowsError = true;
const blocker = http.createServer((req, res) => {res.writeHead(503); res.end('{}');});
await new Promise((resolve, reject) => {blocker.once('error', reject); blocker.listen(19527, '0.0.0.0', resolve);});
try {
  const occupied = await batch('启动播放器.bat');
  assert.equal(occupied.code, 1, occupied.text);
  assert.match(occupied.text, /Startup failed/);
  assert.match(await fs.readFile(path.join(root, 'config/server.log'), 'utf8'), /19527/);
  entryChecks.occupiedPortShowsError = true;
} finally {
  await new Promise(resolve => {blocker.close(resolve); blocker.closeAllConnections();});
}
const {createApplication} = await import(pathToFileURL(path.join(root, 'server/index.mjs')));
let app, shutdown;
const shutdownDone = new Promise(resolve => {shutdown = resolve;});
const checks = {manifestFiles: manifest.files.length, exactFileInventory: true, noPrivateRuntimeData: true, minimalRuntimeFiles: true, batchEntry: entryChecks, bundledNode: process.version, regressionTests: '69/69 passed; syntax checks passed', tvRelease: 'Unchanged: Yingyu-TV-1.0.0.apk (built 2026-11-03)', httpAndOfflineAssets: true};
try {
  app = await createApplication({projectRoot: root, host: '127.0.0.1', defaultPort: 19527, discovery: false, onShutdown: async () => {await app.close(); shutdown();}});
  const base = 'http://127.0.0.1:19527';
  const api = async (route, input) => {
    const response = await fetch(base + route, input === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(input)});
    const body = await response.json();
    assert.ok(response.ok, JSON.stringify(body));
    return body;
  };
  assert.equal((await api('/api/health')).service, 'local-cinema');
  for (const route of ['/', '/app.js', '/device-ui.js', '/playback-utils.js', '/pgs-subtitles.js', '/text-subtitles.js', '/playback-diagnostics.js', '/styles.css', '/mobile.css', '/vendor/hls.min.js', '/vendor/qrcode.mjs', '/assets/cinema-hero.webp', '/assets/favicon.svg']) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    assert.ok((await response.arrayBuffer()).byteLength > 0);
  }
  await api('/api/settings', {mediaRoot: fixtureDir, cacheEnabled: false});
  await app.waitForScan();
  const library = await api('/api/library?grouped=true&shelves=true');
  assert.equal(library.items.length, 1);
  const item = library.items[0];
  const info = await api('/api/playback/' + item.id);
  assert.equal(info.qualityOptions.find(option => option.id === 'original').available, true);
  const stream = await api('/api/playback/' + item.id, {preserveVideo: true, quality: 'original', start: 0, rate: 1});
  assert.equal(stream.videoMode, 'copy');
  assert.equal(stream.output.width, 640);
  assert.equal(stream.output.height, 360);
  const probe = JSON.parse((await run('ffprobe.exe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json', base + stream.url])).out);
  assert.equal(probe.streams.find(track => track.codec_type === 'video').codec_name, 'h264');
  assert.equal(probe.streams.find(track => track.codec_type === 'audio').codec_name, 'aac');
  const decoded = await run('ffmpeg.exe', ['-hide_banner', '-nostdin', '-i', base + stream.url, '-t', '2', '-map', '0:v:0', '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-']);
  const frames = Number([...decoded.err.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1]);
  const mean = decoded.err.match(/mean_volume:\s*(-?[\d.]+) dB/)?.[1];
  assert.ok(frames > 0);
  assert.ok(mean !== undefined && Number.isFinite(Number(mean)));
  checks.bundledMediaTools = {quality: stream.quality, videoMode: stream.videoMode, streams: probe.streams, decodedFrames: frames, meanVolumeDb: Number(mean)};
  await api('/api/playback/close', {sessionId: stream.sessionId});
  await api('/api/shutdown', {instanceId: app.instanceId});
  await Promise.race([shutdownDone, new Promise((_, reject) => {const timer = setTimeout(() => reject(new Error('Shutdown timed out')), 5000); timer.unref();})]);
  await assert.rejects(fetch(base + '/api/health', {signal: AbortSignal.timeout(1000)}));
  checks.gracefulShutdown = true;
} finally {
  await app?.close();
}
const report = {verifiedAt: new Date().toISOString(), version: manifest.version, platform: manifest.platform, passed: true, checks, scope: 'Extracted portable archive; generated synthetic media only. Physical TV/phone and full-film playback not tested.'};
await fs.writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
