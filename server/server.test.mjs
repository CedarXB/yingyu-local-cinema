import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createApplication, parseRange } from './index.mjs';
import { startDiscovery } from './discovery.mjs';
import { sameProjectRoot } from './instance-utils.mjs';
import { MediaPipeline, resolveMediaTools } from './media-pipeline.mjs';

const execFileAsync = promisify(execFile);

async function availablePort() { const server = net.createServer(); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); const port = server.address().port; await new Promise(resolve=>server.close(resolve)); return port; }
async function fixture(t, host = '127.0.0.1', options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'local-cinema-test-'));
  await fs.mkdir(path.join(root,'public')); await fs.writeFile(path.join(root,'public','index.html'),'<h1>Local cinema</h1>');
  const media = path.join(root,'videos'); await fs.mkdir(path.join(media,'纪录片'),{recursive:true});
  await fs.writeFile(path.join(media,'sample.mp4'),'0123456789'); await fs.writeFile(path.join(media,'纪录片','片段 02.webm'),'abcdefghij'); await fs.writeFile(path.join(media,'ignore.txt'),'not a video');
  const port = await availablePort(); const app = await createApplication({projectRoot:root,host,defaultPort:port,...options});
  const origin = `http://127.0.0.1:${port}`;
  t.after(async()=>{ await app.close(); await fs.rm(root,{recursive:true,force:true}); });
  const call = async (route, data, address=origin) => {
    const response = await fetch(address+route,data===undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    return {status:response.status,body:await response.json()};
  };
  await app.waitForScan(); return {root,media,port,app,origin,call};
}

test('byte ranges support bounded, open-ended, and suffix ranges; reject malformed/out-of-bounds',()=>{
  assert.equal(parseRange(null,10),null);
  assert.deepEqual(parseRange('bytes=2-5',10),{start:2,end:5});
  assert.deepEqual(parseRange('bytes=5-',10),{start:5,end:9});
  assert.deepEqual(parseRange('bytes=-3',10),{start:7,end:9});
  assert.deepEqual(parseRange('bytes=5-100',10),{start:5,end:9});
  for (const header of ['bytes=10-','bytes=5-2','bytes=-0','bytes=0-1,4-5','bytes=-','potato']) assert.throws(()=>parseRange(header,10),{status:416});
});

test('directory config is persisted; nested browsing, global search and pagination use an in-memory index',async t=>{
  const {media,root,app,call} = await fixture(t);
  assert.equal((await call('/api/settings',{mediaRoot:media})).status,200);
  const library = (await call('/api/library')).body;
  assert.equal(library.items.length,1); assert.equal(library.totalInLibrary,2); assert.equal(library.directories[0].name,'纪录片');
  const nested = (await call('/api/library?directory='+encodeURIComponent('纪录片'))).body;
  assert.equal(nested.items[0].name,'片段 02.webm'); assert.equal(nested.breadcrumbs[1].name,'纪录片');
  assert.equal((await call('/api/library?q='+encodeURIComponent('片段'))).body.total,1);
  assert.equal(JSON.parse(await fs.readFile(path.join(root,'config','settings.json'),'utf8')).mediaRoot,media);
  const previous = app.settings; assert.equal((await call('/api/settings',{mediaRoot:path.join(root,'missing')})).status,400); assert.deepEqual(app.settings,previous);
});

test('media HEAD and Range stream only requested bytes; stale IDs fail clearly',async t=>{
  const {media,origin,call} = await fixture(t); await call('/api/settings',{mediaRoot:media});
  const item = (await call('/api/library')).body.items[0];
  const response = await fetch(`${origin}/media/${item.id}`,{headers:{Range:'bytes=2-5'}});
  assert.equal(response.status,206); assert.equal(response.headers.get('content-range'),'bytes 2-5/10'); assert.equal(await response.text(),'2345');
  const head = await fetch(`${origin}/media/${item.id}`,{method:'HEAD'}); assert.equal(head.headers.get('content-length'),'10'); assert.equal(await head.text(),'');
  const invalid = await fetch(`${origin}/media/${item.id}`,{headers:{Range:'bytes=40-50'}}); assert.equal(invalid.status,416); assert.equal(invalid.headers.get('content-range'),'bytes */10');
  await fs.writeFile(path.join(media,'sample.mp4'),'changed');
  assert.equal((await fetch(`${origin}/media/${item.id}`)).status,409);
  assert.equal((await fetch(`${origin}/media/../../config/settings.json`)).status,404);
});

test('grouped library folds movie folders, keeps seasons and versions, and serves local poster art',async t=>{
  const {media,origin,call} = await fixture(t);
  const files = new Map([
    ['某电影（2012）/source.mkv','movie'],
    ['某电影（2012）/source.nfo','<movie><title>来自 NFO 的片名</title><year>2012</year></movie>'],
    ['某电影（2012）/poster.jpg','poster bytes'],
    ['某剧 1-2季/01 第一季（2013）全1集/01.mkv','first season'],
    ['某剧 1-2季/02 第二季（2014）全1集/01.mkv','second season'],
    ['某系列/第二部（2014）/4K 120帧.mp4','alternate version'],
    ['某系列/第二部（2014）/4K 外挂字幕/source.mkv','alternate version'],
    ['经典系列/01.rmvb','legacy video'],
    ['陷落系列/飞机陷落.mp4','grouped movie'],
    ['莫斯科陷落.mp4','loose movie'],
    ['伦敦陷落.HD1280超清.mp4','loose movie'],
  ]);
  for (const [relative,content] of files) {
    const file=path.join(media,relative);
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,content);
  }
  await call('/api/settings',{mediaRoot:media});
  const grouped=async directory=>(await call(`/api/library?grouped=true&directory=${encodeURIComponent(directory)}`)).body;
  const home=await grouped('');
  assert.equal(home.items.length,5);
  const movie=home.items.find(item=>item.name==='source.mkv');
  assert.equal(movie.displayTitle,'来自 NFO 的片名');
  assert.equal(movie.year,'2012');
  assert.equal(home.directories.some(dir=>dir.name==='某电影（2012）'),false);
  assert.equal((await call('/api/library')).body.items.length,3);
  const poster=await fetch(origin+movie.posterUrl);
  assert.equal(poster.headers.get('content-type'),'image/jpeg');
  assert.equal(await poster.text(),'poster bytes');
  assert.equal((await call(`/api/library?q=${encodeURIComponent('NFO 的片名')}`)).body.total,1);
  const show=await grouped('某剧 1-2季');
  assert.equal(show.current.kind,'show');
  assert.equal(show.current.seasons,2);
  assert.deepEqual(show.directories.map(dir=>dir.displayTitle),['第一季','第二季']);
  assert.equal((await grouped(show.directories[0].path)).items[0].displayTitle,'第 1 集');
  assert.equal((await grouped('某系列')).directories[0].kind,'versions');
  assert.deepEqual((await grouped('某系列/第二部（2014）')).items.map(item=>item.displayTitle).sort(),['4K 120帧','4K 外挂字幕']);
  assert.equal((await grouped('经典系列')).items[0].extension,'rmvb');
  const rows=(await call('/api/library?grouped=true&shelves=true')).body;
  const seasons=rows.shelves.find(row=>row.kind==='show');
  assert.deepEqual(seasons.entries.map(entry=>entry.folder.displayTitle),['第一季','第二季']);
  const related=rows.shelves.find(row=>row.related);
  assert.deepEqual(related.entries.map(entry=>entry.item.displayTitle).sort(),['伦敦陷落','莫斯科陷落','飞机陷落'].sort());
  assert.equal(rows.total,3);
  const versions=rows.shelves.find(row=>row.displayTitle==='某');
  assert.equal(versions.entries[0].folder.kind,'versions');
});

test('port changes retain exactly startup and latest ports; occupied port and invalid combined save roll back',async t=>{
  const {media,app,port,call,origin} = await fixture(t);
  const port2 = await availablePort(), port3 = await availablePort();
  assert.equal((await call('/api/settings',{mediaRoot:media,port:port2})).status,200); assert.deepEqual(app.activePorts,[port,port2]);
  assert.equal((await call('/api/settings',{port:port3})).status,200); assert.deepEqual(app.activePorts,[port,port3]);
  assert.equal((await call('/api/state',undefined,`http://127.0.0.1:${port3}`)).status,200);
  await assert.rejects(fetch(`http://127.0.0.1:${port2}/api/health`,{signal:AbortSignal.timeout(500)}));
  const occupied = net.createServer(); const occupiedPort = await availablePort(); await new Promise(resolve=>occupied.listen(occupiedPort,'127.0.0.1',resolve)); t.after(()=>new Promise(resolve=>occupied.close(resolve)));
  assert.equal((await call('/api/settings',{port:occupiedPort})).status,409); assert.equal(app.settings.port,port3);
  assert.equal((await call('/api/settings',{port:port2,mediaRoot:path.join(media,'missing')})).status,400); assert.equal(app.settings.port,port3);
  assert.equal((await call('/api/settings',{port})).status,200); assert.deepEqual(app.activePorts,[port]);
});

test('config write failure revokes candidate listener and preserves prior settings',async t=>{
  const {root,app,port,call} = await fixture(t); const settingsFile = path.join(root,'config','settings.json');
  await fs.rm(settingsFile); await fs.mkdir(settingsFile);
  const candidate = await availablePort(); const response = await call('/api/settings',{port:candidate});
  assert.equal(response.status,500); assert.equal(app.settings.port,port); assert.deepEqual(app.activePorts,[port]);
  await assert.rejects(fetch(`http://127.0.0.1:${candidate}/api/health`,{signal:AbortSignal.timeout(500)}));
});

test('cache clear and disabled caching erase progress without affecting original media or active range requests',async t=>{
  const {media,origin,app,call} = await fixture(t); await call('/api/settings',{mediaRoot:media});
  const item = (await call('/api/library')).body.items[0];
  await call('/api/progress',{id:item.id,position:3,duration:10}); assert.equal((await call('/api/library')).body.items[0].progress.position,3);
  await call('/api/cache/clear',{}); assert.equal((await call('/api/library')).body.items[0].progress,null); assert.equal(app.settings.cacheEnabled,true);
  await call('/api/settings',{cacheEnabled:false}); assert.equal((await call('/api/progress',{id:item.id,position:5,duration:10})).body.saved,false);
  assert.equal((await call('/api/library')).body.items[0].progress,null);
  const video = await fetch(`${origin}/media/${item.id}`,{headers:{Range:'bytes=0-9'}}); assert.equal(await video.text(),'0123456789');
});

test('cross-origin mutations and DNS-rebinding hosts are rejected',async t=>{
  const {origin} = await fixture(t);
  const response = await fetch(`${origin}/api/settings`,{method:'POST',headers:{Origin:'https://attacker.example','Content-Type':'application/json'},body:'{"port":8080}'}); assert.equal(response.status,403);
  const rebound = await new Promise((resolve,reject)=>{ const req = http.get(`${origin}/api/state`,{headers:{Host:'attacker.example'}},response=>{ response.resume(); resolve(response.statusCode); }); req.on('error',reject); }); assert.equal(rebound,403);
});

test('cross-site top-level app navigation loads while frames, APIs and mutations stay protected',async t=>{
  const {origin,app} = await fixture(t);
  // Node fetch sets Sec-Fetch-Mode=cors itself; send raw HTTP to reproduce
  // the headers emitted by an actual top-level browser navigation.
  const request = (route, options = {}) => new Promise((resolve,reject)=>{
    const req = http.request(origin+route,options,response=>{
      let body = ''; response.setEncoding('utf8');
      response.on('data',chunk=>{body+=chunk;});
      response.on('end',()=>resolve({status:response.statusCode,headers:new Map(Object.entries(response.headers)),text:async()=>body}));
    });
    req.on('error',reject); req.end();
  });
  const navigation = {'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'};
  for (const route of ['/', '/index.html', '/play', '/player', '/watch?id=example']) {
    const response = await request(route,{headers:navigation});
    assert.equal(response.status,200,route);
    assert.match(await response.text(),/Local cinema/);
    assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  }
  const head = await request('/watch',{method:'HEAD',headers:navigation});
  assert.equal(head.status,200); assert.equal(await head.text(),'');
  for (const [route,headers,method] of [
    ['/',{...navigation,'Sec-Fetch-Dest':'iframe'},'GET'],
    ['/',{...navigation,'Sec-Fetch-Mode':'cors'},'GET'],
    ['/api/state',navigation,'GET'],
    ['/api/library',navigation,'GET'],
    ['/media/example',navigation,'GET'],
    ['/hls/example/index.m3u8',navigation,'GET'],
    ['/api/settings',navigation,'POST'],
    ['/api/auth',navigation,'POST'],
    ['/watch',navigation,'POST'],
  ]) {
    assert.equal((await request(route,{method,headers})).status,403,`${method} ${route}`);
  }
  const rebound = await new Promise((resolve,reject)=>{
    const req = http.get(origin+'/watch',{headers:{...navigation,Host:'attacker.example'}},response=>{response.resume();resolve(response.statusCode);});
    req.on('error',reject);
  });
  assert.equal(rebound,403);
  assert.equal(app.settings.cacheEnabled,true);
});

test('startup restores saved port and reports missing directory instead of silently falling back',async t=>{
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'local-cinema-restart-')); t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.mkdir(path.join(root,'config')); const port = await availablePort(); const mediaRoot = path.join(root,'missing');
  await fs.writeFile(path.join(root,'config','settings.json'),JSON.stringify({version:1,mediaRoot,port,cacheEnabled:false}));
  const app = await createApplication({projectRoot:root,host:'127.0.0.1'}); t.after(()=>app.close()); await app.waitForScan();
  assert.equal(app.startupPort,port); assert.equal(app.settings.cacheEnabled,false);
  const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json(); assert.match(state.scan.error,/目录/); assert.equal(state.settings.mediaRoot,mediaRoot);
});

test('LAN requests access library, settings, media, and state directly without pairing code',async t=>{
  const address = Object.values(os.networkInterfaces()).flat().find(item=>item && item.family==='IPv4' && !item.internal)?.address;
  if (!address) return t.skip('No LAN interface available');
  const {port,media,call} = await fixture(t,'0.0.0.0'); await call('/api/settings',{mediaRoot:media});
  const origin = `http://${address}:${port}`;
  const state = await (await fetch(`${origin}/api/state`)).json();
  assert.equal(state.authenticated,true);
  assert.equal(state.pairingCode,undefined);
  assert.equal((state.network?.addresses || []).some(url=>/169\.254\.|198\.18\./.test(url)),false);
  const libRes = await fetch(`${origin}/api/library`);
  assert.equal(libRes.status,200);
  const library = await libRes.json(); const id = library.items[0].id;
  assert.equal((await fetch(`${origin}/media/${id}`,{headers:{Range:'bytes=0-2'}})).status,206);
});

test('recent library includes nested videos and applies history ordering before totals and pagination',async t=>{
  const {media,call} = await fixture(t); await call('/api/settings',{mediaRoot:media});
  const all = (await call('/api/library?recursive=true')).body; assert.equal(all.total,2);
  const rootItem = all.items.find(item=>!item.directory), nestedItem = all.items.find(item=>item.directory);
  await call('/api/progress',{id:rootItem.id,position:3,duration:10});
  await new Promise(resolve=>setTimeout(resolve,5));
  await call('/api/progress',{id:nestedItem.id,position:4,duration:10});
  const recent = (await call('/api/library?recent=true&pageSize=1')).body;
  assert.equal(recent.total,2); assert.equal(recent.items.length,1); assert.equal(recent.items[0].id,nestedItem.id);
  assert.equal((await call('/api/library?recent=true&pageSize=1&page=2')).body.items[0].id,rootItem.id);
  const search = (await call('/api/library?recent=true&q=sample')).body; assert.equal(search.total,1);
  await call('/api/settings',{cacheEnabled:false}); assert.equal((await call('/api/library?recent=true')).body.total,0);
});

test('watch route renders app shell and settings redirect retains a same-origin current page',async t=>{
  const {origin,port,app,call} = await fixture(t);
  const watch = await fetch(`${origin}/watch?id=example`); assert.equal(watch.status,200); assert.match(await watch.text(),/Local cinema/);
  const response = await fetch(`${origin}/api/settings`,{method:'POST',headers:{Referer:`${origin}/watch?id=example`,'Content-Type':'application/json'},body:JSON.stringify({cacheEnabled:false})});
  assert.equal(response.status,200); const state = await response.json(); assert.equal(state.redirectUrl,`${origin}/watch?id=example`); assert.equal(state.settings.port,port); assert.equal(app.settings.cacheEnabled,false);
  const external = await fetch(`${origin}/api/settings`,{method:'POST',headers:{Referer:'https://attacker.example/watch?id=external','Content-Type':'application/json'},body:JSON.stringify({cacheEnabled:true})});
  assert.equal((await external.json()).redirectUrl,`${origin}/`);
});

test('shutdown verifies instance, local origin and explicitly supplied lifecycle handler',async t=>{
  let invoked = 0, closeApp;
  const {app,origin,call} = await fixture(t,'0.0.0.0',{onShutdown:async()=>{ invoked++; await closeApp(); }});
  closeApp = ()=>app.close();
  assert.equal((await call('/api/shutdown',{instanceId:'wrong-instance'})).status,409); assert.equal(invoked,0);
  const crossOrigin = await fetch(`${origin}/api/shutdown`,{method:'POST',headers:{Origin:'http://attacker.example'},body:JSON.stringify({instanceId:app.instanceId})}); assert.equal(crossOrigin.status,403);
  const address = Object.values(os.networkInterfaces()).flat().find(item=>item && item.family==='IPv4' && !item.internal)?.address;
  if (address) { const remote = await fetch(`http://${address}:${app.settings.port}/api/shutdown`,{method:'POST',body:JSON.stringify({instanceId:app.instanceId})}); assert.equal(remote.status,403); }
  const stopped = await call('/api/shutdown',{instanceId:app.instanceId}); assert.equal(stopped.status,200); assert.equal(stopped.body.stopping,true);
  await new Promise(resolve=>setTimeout(resolve,50)); assert.equal(invoked,1); assert.deepEqual(app.activePorts,[]);
  await assert.rejects(fetch(`${origin}/api/health`,{signal:AbortSignal.timeout(500)}));
});

test('createApplication does not enable a process shutdown handler implicitly',async t=>{
  const {app,call} = await fixture(t);
  const response = await call('/api/shutdown',{instanceId:app.instanceId}); assert.equal(response.status,503);
  assert.equal((await call('/api/health')).status,200);
});

test('playback API serves authenticated HLS assets, preserves active streams on clear, and closes sessions',async t=>{
  const playbackArgs=[];
  const box=(type,...payload)=>{
    const header=Buffer.alloc(8);
    header.writeUInt32BE(8+payload.reduce((size,part)=>size+part.length,0));
    header.write(type,4,'ascii');
    return Buffer.concat([header,...payload]);
  };
  const clock=Buffer.alloc(16);
  clock.writeUInt32BE(1000,12);
  const edits=Buffer.alloc(32);
  edits.writeUInt32BE(2,4);
  edits.writeUInt32BE(2083,8);
  edits.writeInt32BE(-1,12);
  edits.writeInt32BE(83,24);
  const timedInit=box('moov',box('mvhd',clock),box('trak',box('edts',box('elst',edits)),box('mdia',box('mdhd',clock))));
  const spawnProcess = (binary,args) => {
    const child = new EventEmitter(); child.stdout=new PassThrough(); child.stderr=new PassThrough(); let stopped=false;
    child.kill=()=>{ if(!stopped){stopped=true;setImmediate(()=>child.emit('close',null));}return true; };
    if(args.includes('-show_entries')) setImmediate(()=>{ child.stdout.emit('data',Buffer.from(JSON.stringify({format:{duration:'20',format_name:'matroska,webm'},streams:[{index:0,codec_type:'video',codec_name:'h264',width:1920,height:1080,pix_fmt:'yuv420p'},{index:1,codec_type:'audio',codec_name:'ac3',channels:6}]}))); child.emit('close',0); });
    else {
      playbackArgs.push(args);
      setTimeout(async()=>{ const directory=path.dirname(args.at(-1)); await fs.writeFile(path.join(directory,'init.mp4'),args.includes('-copyts')?timedInit:'init'); await fs.writeFile(path.join(directory,'seg_000000.m4s'),'fragment'); await fs.writeFile(path.join(directory,'seg_000001.m4s'),'fragment2'); await fs.writeFile(path.join(directory,'index.m3u8'),'#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4.0,\nseg_000000.m4s\n#EXTINF:4.0,\nseg_000001.m4s\n'); },5);
    }
    return child;
  };
  const {media,origin,call}=await fixture(t,'0.0.0.0',{mediaPipelineOptions:{spawnProcess,ffmpegPath:process.execPath,ffprobePath:process.execPath}});
  await call('/api/settings',{mediaRoot:media}); const item=(await call('/api/library')).body.items[0];
  const probe=await call(`/api/playback/${item.id}`); assert.equal(probe.status,200); assert.equal(probe.body.audio.codec,'ac3'); assert.equal(probe.body.mode,'hls');
  const aligned=await call(`/api/playback/${item.id}`,{start:4,videoMode:'copy',sourceTimeline:true});
  assert.equal(aligned.status,200);
  assert.equal(aligned.body.sourceTimeline,true);
  assert.equal(aligned.body.offset,2);
  assert.ok(playbackArgs[0].includes('-copyts'));
  assert.ok(playbackArgs[0].includes('-noaccurate_seek'));
  await call('/api/playback/close',{sessionId:aligned.body.sessionId});
  const created=await call(`/api/playback/${item.id}`,{start:5,rate:2,videoMode:'copy'}); assert.equal(created.status,200); assert.equal(created.body.offset,5); const token=created.body.sessionId;
  assert.equal(created.body.sourceTimeline,undefined);
  assert.ok(!playbackArgs[1].includes('-copyts'));
  const manifest=await fetch(origin+created.body.url); assert.equal(manifest.status,200); assert.match(await manifest.text(),/#EXTM3U/); assert.match(manifest.headers.get('content-type'),/mpegurl/);
  const segment=await fetch(`${origin}/hls/${token}/seg_000000.m4s`); assert.equal(segment.status,200); assert.equal(await segment.text(),'fragment');
  // Reproduce a queue switch aborting HTTP while the segment file is still
  // opening. Returning the resource after res.close must still close its fd.
  const originalResource=MediaPipeline.prototype.resource;
  let opened,unblock,resourceHandle,released=0;
  const opening=new Promise(resolve=>{opened=resolve;});
  const gate=new Promise(resolve=>{unblock=resolve;});
  MediaPipeline.prototype.resource=async function(...args) {
    const resource=await originalResource.apply(this,args);
    resourceHandle=resource.handle;
    const release=resource.release;
    resource.release=()=>{released++;release();};
    opened(); await gate; return resource;
  };
  try {
    const request=http.get(`${origin}/hls/${token}/init.mp4`);
    request.on('error',()=>{});
    await opening;
    const closed=new Promise(resolve=>request.once('close',resolve));
    request.destroy(); await closed;
    await new Promise(resolve=>setTimeout(resolve,20));
    unblock();
    for(let attempt=0;attempt<50&&resourceHandle.fd!==-1;attempt++) await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(released,1); assert.equal(resourceHandle.fd,-1);
  } finally {unblock();MediaPipeline.prototype.resource=originalResource;}
  const cleared=await call('/api/cache/clear',{}); assert.equal(cleared.body.deferred,1); assert.equal((await fetch(origin+created.body.url)).status,200);
  const ranged=await fetch(origin+created.body.url,{headers:{Range:'bytes=0-6'}}); assert.equal(ranged.status,206); assert.equal(ranged.headers.get('accept-ranges'),'bytes'); assert.match(ranged.headers.get('content-range'),/^bytes 0-6\/\d+$/); assert.equal(await ranged.text(),'#EXTM3U');
  assert.equal((await fetch(origin+created.body.url,{headers:{Range:'bytes=999999-'}})).status,416);
  const address=Object.values(os.networkInterfaces()).flat().find(entry=>entry&&entry.family==='IPv4'&&!entry.internal)?.address;
  if(address) assert.equal((await fetch(`http://${address}:${new URL(origin).port}${created.body.url}`)).status,200);
  assert.equal((await call('/api/playback/close',{sessionId:token})).status,200); assert.equal((await fetch(origin+created.body.url)).status,410);
});

test('TV subtitle routes work over LAN without pairing, expose supported text tracks, and apply session timeline offset',async t=>{
  const subtitleExtractions=[];
  const spawnProcess=(binary,args)=>{
    const child=new EventEmitter(); child.stdout=new PassThrough(); child.stderr=new PassThrough(); let stopped=false;
    child.kill=()=>{if(!stopped){stopped=true;setImmediate(()=>child.emit('close',null));}return true;};
    setImmediate(()=>{
      if(args.includes('-show_entries')) child.stdout.emit('data',Buffer.from(JSON.stringify({format:{duration:'100'},streams:[
        {index:0,codec_type:'video',codec_name:'h264',width:1920,height:1080},
        {index:1,codec_type:'audio',codec_name:'aac',channels:2},
        {index:2,codec_type:'subtitle',codec_name:'subrip',tags:{language:'zho',title:'中文'}},
        {index:3,codec_type:'subtitle',codec_name:'hdmv_pgs_subtitle'},
      ]})));
      else {
        subtitleExtractions.push(args);
        const cues = args.includes('-ss')
          ? '00:00:57.000 --> 00:01:02.000\n跨分段字幕\n\n00:01:10.000 --> 00:01:15.000\n测试字幕'
          : '00:00:10.000 --> 00:00:15.000\n测试字幕';
        child.stdout.emit('data',Buffer.from(`WEBVTT\n\n${cues}\n\n`));
      }
      child.emit('close',0);
    });return child;
  };
  const {media,origin,call}=await fixture(t,'0.0.0.0',{mediaPipelineOptions:{spawnProcess,ffmpegPath:process.execPath,ffprobePath:process.execPath}});
  await call('/api/settings',{mediaRoot:media}); const item=(await call('/api/library')).body.items[0];
  const probe=(await call(`/api/playback/${item.id}`)).body;
  assert.equal(probe.subtitles[0].url,`/api/subtitles/${item.id}/2.vtt`); assert.equal(probe.subtitles[1].supported,false);
  const url=origin+probe.subtitles[0].url;
  const full=await fetch(url);assert.equal(full.status,200);assert.match(full.headers.get('content-type'),/text\/vtt/);assert.match(await full.text(),/测试字幕/);
  const shifted=await fetch(url+'?start=12');assert.equal(shifted.status,200);assert.match(await shifted.text(),/00:00:00\.000 --> 00:00:03\.000/);assert.equal(subtitleExtractions.length,1);
  assert.equal(probe.subtitles[0].windowSeconds,90);
  const directWindow=await fetch(url+'?from=60');
  assert.equal(directWindow.status,200);
  const directCues=await directWindow.text();
  assert.match(directCues,/00:00:57\.000 --> 00:01:02\.000/);
  assert.match(directCues,/00:01:10\.000 --> 00:01:15\.000/);
  const resumedWindow=await fetch(url+'?from=60&start=72');
  assert.equal(resumedWindow.status,200);
  assert.match(await resumedWindow.text(),/00:00:00\.000 --> 00:00:03\.000/);
  assert.equal(subtitleExtractions.length,2);
  const windowArgs=subtitleExtractions[1];
  assert.equal(windowArgs[windowArgs.indexOf('-ss')+1],'60');
  assert.equal(windowArgs[windowArgs.indexOf('-to')+1],'150');
  assert.ok(windowArgs.includes('-copyts'));
  assert.equal(windowArgs[windowArgs.indexOf('-avoid_negative_ts')+1],'disabled');
  assert.equal((await fetch(url+'?from=101')).status,400);
  assert.equal((await fetch(url+'?start=NaN')).status,400);
  assert.equal((await fetch(url+'?start=-1')).status,400);
  assert.equal((await fetch(origin+`/api/subtitles/${item.id}/3.vtt`)).status,415);
  assert.equal((await fetch(origin+`/api/subtitles/${item.id}/1.vtt`)).status,404);
  assert.equal((await fetch(origin+`/api/subtitles/${item.id}/../../settings.json`)).status,404);
  const head=await fetch(url,{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');
  const address=Object.values(os.networkInterfaces()).flat().find(entry=>entry&&entry.family==='IPv4'&&!entry.internal)?.address;
  if(address) assert.equal((await fetch(`http://${address}:${new URL(origin).port}${probe.subtitles[0].url}`)).status,200);
});

test('UDP discovery advertises actual HTTP port without pairing secrets and ignores unrelated datagrams',async t=>{
  const {app,origin,call}=await fixture(t,'127.0.0.1',{discovery:true,discoveryPort:0});
  assert.ok(app.discoveryPort>0);
  const client=dgram.createSocket('udp4'); await new Promise(resolve=>client.bind(0,'127.0.0.1',resolve));
  t.after(()=>{try{client.close();}catch{}});
  const request=(payload,timeout=500)=>new Promise((resolve,reject)=>{
    const receive=packet=>{clearTimeout(timer);resolve(JSON.parse(packet));};
    const timer=setTimeout(()=>{client.off('message',receive);resolve(null);},timeout);
    client.once('message',receive);client.send(Buffer.from(payload),app.discoveryPort,'127.0.0.1',error=>{if(error){clearTimeout(timer);client.off('message',receive);reject(error);}});
  });
  assert.equal(await request('{bad json',30),null);
  assert.equal(await request(JSON.stringify({service:'other-service',version:1}),30),null);
  const first=await request(JSON.stringify({service:'yingyu-discover',version:1}));
  assert.deepEqual(first,{service:'yingyu-local-cinema',version:1,port:app.settings.port,name:'映屿'});
  assert.equal(app.pairingCode,undefined);
  const nextPort=await availablePort();await call('/api/settings',{port:nextPort});
  await new Promise(resolve=>setTimeout(resolve,510));
  assert.equal((await request(JSON.stringify({service:'yingyu-discover',version:1}))).port,nextPort);
  await app.close();assert.equal(app.discoveryPort,null);
});

test('UDP bind conflicts leave HTTP available and discovery is opt-in for embedded applications',async t=>{
  const occupied=dgram.createSocket('udp4');await new Promise(resolve=>occupied.bind(0,'127.0.0.1',resolve));t.after(()=>occupied.close());
  const warnings=[];
  const disabled=await startDiscovery({getPort:()=>9527,port:occupied.address().port,host:'127.0.0.1',onWarning:message=>warnings.push(message)});
  assert.equal(disabled.port,null);assert.equal(warnings.length,1);await disabled.close();
  const {app,origin}=await fixture(t);
  assert.equal(app.discoveryPort,null);assert.equal((await fetch(origin+'/api/health')).status,200);
});

test('collection shelves and directory views sort entries chronologically by release year and episodes inherit season year',async t=>{
  const {media,call}=await fixture(t);
  const files = new Map([
    ['测试系列/第六部 2023.mp4','v6'],
    ['测试系列/外传 2018.mp4','spinoff'],
    ['测试系列/第一部（2007）/movie.mp4','v1'],
    ['测试系列/缺失年份.mp4','noyear'],
    ['测试剧集/01 第一季（2013）全1集/01.mkv','ep'],
  ]);
  for (const [relative,content] of files) {
    const file=path.join(media,relative);
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,content);
  }
  await call('/api/settings',{mediaRoot:media});
  const shelves=(await call('/api/library?grouped=true&shelves=true')).body.shelves;
  const col=shelves.find(row=>row.displayTitle==='测试');
  assert.deepEqual(col.entries.map(entry=>entry.item.year),['2007','2018','2023',null]);
  const dirView=(await call(`/api/library?grouped=true&directory=${encodeURIComponent('测试系列')}`)).body;
  assert.deepEqual(dirView.items.map(item=>item.year),['2007','2018','2023',null]);
  const epView=(await call(`/api/library?grouped=true&directory=${encodeURIComponent('测试剧集/01 第一季（2013）全1集')}`)).body;
  assert.equal(epView.items[0].year,'2013');
  assert.equal((await call('/api/library?grouped=true&shelves=true')).body.shelves.find(row=>row.displayTitle==='测试剧集').entries[0].folder.watchedCount,0);
  await call('/api/progress',{id:epView.items[0].id,position:99,duration:100});
  const afterShow=(await call('/api/library?grouped=true&shelves=true')).body.shelves.find(row=>row.displayTitle==='测试剧集');
  assert.equal(afterShow.watchedCount,1);
  assert.equal(afterShow.entries[0].folder.watchedCount,1);
});

test('multi-episode season folders share a single poster.jpg across episodes while non-season collections require stem posters',async t=>{
  const {media,call}=await fixture(t);
  const files = new Map([
    ['某剧/第一季/01.mkv','e1'],
    ['某剧/第一季/02.mkv','e2'],
    ['某剧/第一季/poster.jpg','season poster'],
    ['某合集/a.mkv','a'],
    ['某合集/b.mkv','b'],
    ['某合集/poster.jpg','wrong shared poster'],
  ]);
  for (const [relative,content] of files) {
    const file=path.join(media,relative);
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,content);
  }
  await call('/api/settings',{mediaRoot:media});
  const seasonDir=(await call(`/api/library?grouped=true&directory=${encodeURIComponent('某剧/第一季')}`)).body;
  assert.equal(seasonDir.items.length,2);
  assert.ok(seasonDir.items[0].posterUrl);
  assert.ok(seasonDir.items[1].posterUrl);
  const showDir=(await call(`/api/library?grouped=true&directory=${encodeURIComponent('某剧')}`)).body;
  assert.ok(showDir.directories[0].posterUrl);
  const colDir=(await call(`/api/library?grouped=true&directory=${encodeURIComponent('某合集')}`)).body;
  assert.equal(colDir.items[0].posterUrl,null);
  assert.equal(colDir.items[1].posterUrl,null);
});

test('sameProjectRoot matches Windows drive letter and path casing insensitively',()=>{
  assert.equal(sameProjectRoot('e:\\projects\\本地网页播放器','E:\\projects\\本地网页播放器\\','win32'),true);
  assert.equal(sameProjectRoot('e:\\projects\\本地网页播放器','D:\\projects\\本地网页播放器','win32'),false);
  assert.equal(sameProjectRoot('/srv/Cinema','/srv/cinema','linux'),false);
  assert.equal(sameProjectRoot(null,'E:\\projects\\本地网页播放器','win32'),false);
});

test('artwork endpoint sets immutable cache headers, handles 304, caches resized thumbnails independent of progress cache, and prunes only stale thumbnails',async t=>{
  const tools=resolveMediaTools(process.cwd());
  const {root,media,origin,call}=await fixture(t,'127.0.0.1',{mediaPipelineOptions:{ffmpegPath:tools.ffmpeg,ffprobePath:tools.ffprobe,artworkThumbnailMinBytes:4096}});
  const filmDir=path.join(media,'测试大图');
  const orphanDir=path.join(media,'已删影片');
  await fs.mkdir(filmDir,{recursive:true});
  await fs.mkdir(orphanDir,{recursive:true});
  const videoFile=path.join(filmDir,'movie.mp4');
  const orphanVideo=path.join(orphanDir,'gone.mp4');
  await fs.writeFile(videoFile,'video');
  await fs.writeFile(orphanVideo,'video');
  const posterFile=path.join(filmDir,'poster.jpg');
  const orphanPoster=path.join(orphanDir,'poster.jpg');
  if (tools.ffmpeg) {
    await execFileAsync(tools.ffmpeg,['-hide_banner','-nostdin','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=1200x1800:rate=1','-frames:v','1','-q:v','1',posterFile]);
    await execFileAsync(tools.ffmpeg,['-hide_banner','-nostdin','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=900x1350:rate=1','-frames:v','1','-q:v','1',orphanPoster]);
  } else {
    await fs.writeFile(posterFile,Buffer.alloc(8192,1));
    await fs.writeFile(orphanPoster,Buffer.alloc(8192,2));
  }
  const sourceStat=await fs.stat(posterFile);
  await call('/api/settings',{mediaRoot:media,cacheEnabled:false});
  const list=(await call('/api/library?grouped=true')).body;
  const item=list.items.find(entry=>entry.name==='movie.mp4');
  const orphanItem=list.items.find(entry=>entry.name==='gone.mp4');
  assert.ok(item?.posterUrl?.includes('?v='));

  // Thumbnail is generated and cached even when cacheEnabled is false
  const first=await fetch(origin+item.posterUrl);
  assert.equal(first.status,200);
  assert.equal(first.headers.get('cache-control'),'private, max-age=31536000, immutable');
  const etag=first.headers.get('etag');
  assert.ok(etag);
  const body=Buffer.from(await first.arrayBuffer());
  const orphanResp=await fetch(origin+orphanItem.posterUrl);
  assert.equal(orphanResp.status,200);

  if (tools.ffmpeg) {
    assert.ok(body.length > 0 && body.length < sourceStat.size);
    const cacheFiles=await fs.readdir(path.join(root,'cache','artwork'));
    assert.equal(cacheFiles.length,2);
  }
  assert.equal((await fs.stat(posterFile)).size,sourceStat.size);

  const revalidated=await fetch(origin+item.posterUrl,{headers:{'If-None-Match':etag}});
  assert.equal(revalidated.status,304);

  const unversioned=await fetch(origin+item.posterUrl.split('?')[0]);
  assert.equal(unversioned.status,200);
  assert.equal(unversioned.headers.get('cache-control'),'private, no-cache');

  // Toggling cacheEnabled true -> false keeps valid artwork thumbnails untouched
  await call('/api/settings',{cacheEnabled:true});
  await call('/api/progress',{id:item.id,position:12,duration:100});
  await call('/api/settings',{cacheEnabled:false});
  if (tools.ffmpeg) {
    assert.equal((await fs.readdir(path.join(root,'cache','artwork'))).length,2);
  }

  // Clearing cache keeps thumbnails whose video & poster still exist, and removes only those missing a video or poster
  await call('/api/cache/clear',{});
  if (tools.ffmpeg) {
    assert.equal((await fs.readdir(path.join(root,'cache','artwork'))).length,2);
  }

  // Delete video file while leaving orphanPoster on disk -> clearing cache must remove its stale thumbnail
  await fs.rm(orphanVideo);
  const cleared=await call('/api/cache/clear',{});
  if (tools.ffmpeg) {
    assert.equal(cleared.body.artworkRemoved,1);
    assert.equal((await fs.readdir(path.join(root,'cache','artwork'))).length,1);
  }

  // Delete remaining poster source -> clearing cache removes remaining thumbnail
  await fs.rm(posterFile);
  const clearedAll=await call('/api/cache/clear',{});
  if (tools.ffmpeg) {
    assert.equal(clearedAll.body.artworkRemoved,1);
    await assert.rejects(fs.access(path.join(root,'cache','artwork')),{code:'ENOENT'});
  }
});

test('supports homeBannerMode, widescreen banner artwork, lastPlayed, and flat year-desc library sort', async t => {
  const tools=resolveMediaTools(process.cwd());
  const {root,media,call,origin}=await fixture(t,'127.0.0.1',{mediaPipelineOptions:{ffmpegPath:tools.ffmpeg,ffprobePath:tools.ffprobe,artworkThumbnailMinBytes:4096}});
  const folderA=path.join(media,'Series A'), folderB=path.join(media,'Series B');
  await fs.mkdir(folderA,{recursive:true});
  await fs.mkdir(folderB,{recursive:true});
  await fs.writeFile(path.join(folderA,'Old.Film.2010.mp4'),Buffer.alloc(32));
  await fs.writeFile(path.join(folderA,'New.Film.2023.mp4'),Buffer.alloc(32));
  await fs.writeFile(path.join(folderB,'Mid.Film.2018.mp4'),Buffer.alloc(32));

  const bannerFile=path.join(folderA,'New.Film.2023-backdrop.jpg');
  if (tools.ffmpeg) {
    await execFileAsync(tools.ffmpeg,['-hide_banner','-nostdin','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=1600x900:rate=1','-frames:v','1','-q:v','1',bannerFile]);
  } else {
    await fs.writeFile(bannerFile,Buffer.alloc(8192,1));
  }

  // Default homeBannerMode is 'none'
  const initState=await fetch(origin+'/api/state').then(r => r.json());
  assert.equal(initState.settings.homeBannerMode,'none');

  await call('/api/settings',{mediaRoot:media});

  // Toggle between spotlight, last_played, none; invalid mode returns 400
  const spotRes=await call('/api/settings',{homeBannerMode:'spotlight'});
  assert.equal(spotRes.status,200);
  assert.equal(spotRes.body.settings.homeBannerMode,'spotlight');
  const lastRes=await call('/api/settings',{homeBannerMode:'last_played'});
  assert.equal(lastRes.status,200);
  assert.equal(lastRes.body.settings.homeBannerMode,'last_played');
  const invalidRes=await call('/api/settings',{homeBannerMode:'both'});
  assert.equal(invalidRes.status,400);

  await call('/api/refresh',{});

  // Flat year-desc returns all items flatly ordered newest -> oldest with empty directories
  const flat=await fetch(origin+'/api/library?recursive=true&sort=year-desc').then(r => r.json());
  assert.equal(flat.directories.length,0);
  const ourYears=flat.items.map(i => i.year).filter(Boolean);
  assert.deepEqual(ourYears,['2023','2018','2010']);

  const newFilm=flat.items.find(i => i.name==='New.Film.2023.mp4');
  assert.ok(newFilm?.bannerUrl?.includes('kind=banner'));
  const bannerResp=await fetch(origin+newFilm.bannerUrl);
  assert.equal(bannerResp.status,200);
  assert.equal(bannerResp.headers.get('cache-control'),'private, max-age=31536000, immutable');

  // Recording progress updates lastPlayed on root library response
  await call('/api/progress',{id:newFilm.id,position:45,duration:200});
  const rootLib=await fetch(origin+'/api/library?grouped=true&shelves=true').then(r => r.json());
  assert.equal(rootLib.lastPlayed?.id,newFilm.id);
  assert.ok(rootLib.lastPlayed?.bannerUrl?.includes('kind=banner'));

  // Valid banner thumbnail is kept during clearCache
  await call('/api/cache/clear',{});
  if (tools.ffmpeg) {
    const cached=await fs.readdir(path.join(root,'cache','artwork'));
    assert.equal(cached.length,1);
  }
});

test('preserves watch progress when folders or files are renamed without modifying file stats', async t => {
  const {media,call,origin}=await fixture(t,'127.0.0.1');
  await call('/api/settings',{mediaRoot:media});
  const oldDir=path.join(media,'剧集','01 第一季');
  await fs.mkdir(oldDir,{recursive:true});
  await fs.writeFile(path.join(oldDir,'01.mp4'),Buffer.alloc(128,7));
  await call('/api/refresh',{});

  const before=await fetch(origin+'/api/library?recursive=true').then(r => r.json());
  const ep=before.items.find(i => i.name==='01.mp4');
  await call('/api/progress',{id:ep.id,position:99,duration:100});

  const newDir=path.join(media,'剧集','第一季');
  await fs.rename(oldDir,newDir);
  await call('/api/refresh',{});

  const after=await fetch(origin+'/api/library?grouped=true&directory='+encodeURIComponent('剧集')).then(r => r.json());
  assert.equal(after.directories[0].watchedCount,1);
  const eps=await fetch(origin+'/api/library?grouped=true&directory='+encodeURIComponent('剧集/第一季')).then(r => r.json());
  assert.equal(eps.items[0].progress?.position,99);
});

test('serves media with optional extension hint and allows mobile video hooks in CSP', async t => {
  const {media,call,origin}=await fixture(t,'127.0.0.1');
  await fs.writeFile(path.join(media,'clip.mp4'),'0123456789');
  await call('/api/settings',{mediaRoot:media});

  const lib=await fetch(origin+'/api/library?recursive=true').then(r => r.json());
  const item=lib.items.find(entry => entry.name==='clip.mp4');
  const hinted=await fetch(`${origin}/media/${item.id}.mp4`,{headers:{Range:'bytes=2-5'}});
  assert.equal(hinted.status,206);
  assert.equal(await hinted.text(),'2345');

  const doc=await fetch(`${origin}/watch?id=${item.id}`);
  assert.equal(doc.status,200);
  const csp=doc.headers.get('content-security-policy');
  assert.match(csp,/script-src 'self' 'unsafe-eval'/);
});
