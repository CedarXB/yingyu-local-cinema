import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

// Real-library API checks. Never change settings, source files or user sessions.
const origin = process.env.PLAYBACK_AUDIT_ORIGIN || 'http://127.0.0.1:9527';
const target = new URL('../docs/playback-audit-2026-11-06.json', import.meta.url);
const report = {date:'2026-11-06', origin, scope:'Local host; actual files; original video copy. Not an end-to-end device smoothness guarantee.', files:[], sustained:[]};
const owned = new Set();
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
async function request(route, body) {
  const response = await fetch(origin+route,{method:body ? 'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(45000)});
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response;
}
async function json(route,body) { return (await request(route,body)).json(); }
async function close(id) { if (!id) return; try {await json('/api/playback/close',{sessionId:id});} finally {owned.delete(id);} }
async function open(item,start) {
  const began=performance.now();
  const stream = await json(`/api/playback/${item.id}`,{start,rate:1,quality:'original',videoMode:'copy',preserveVideo:true});
  owned.add(stream.sessionId);
  return {stream,readyMs:Math.round(performance.now()-began)};
}
async function playlist(url) {
  const text = await (await request(url)).text();
  const sequence=Number(/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(text)?.[1] || 0);
  const parts=[...text.matchAll(/#EXTINF:([\d.]+),[^\n]*\n([^#\s]+)/g)].map(m=>({seconds:Number(m[1]),name:m[2]}));
  return {sequence,parts,seconds:parts.reduce((n,p)=>n+p.seconds,0)};
}
async function check(item,start) {
  let session;
  try {
    const {stream,readyMs}=await open(item,start); session=stream.sessionId;
    const list=await playlist(stream.url);
    const began=performance.now();
    const bytes=(await (await request(stream.url.replace('index.m3u8',list.parts[0].name))).arrayBuffer()).byteLength;
    const transferMs=Math.max(1,performance.now()-began);
    return {start,readyMs,videoMode:stream.videoMode,width:stream.output.width,height:stream.output.height,initialPlaylistSeconds:list.seconds,firstSegmentSeconds:list.parts[0].seconds,firstSegmentBytes:bytes,segmentTransferMs:Math.round(transferMs),localMbps:Number((bytes*8/transferMs/1000).toFixed(1)),status:'ok'};
  } catch(error) {return {start,status:'error',error:error.message};}
  finally {await close(session);}
}
try {
  const library=await json('/api/library?recursive=true&pageSize=200');
  for(const item of library.items) {
    const began=performance.now();
    const entry={id:item.id,name:item.name,relativePath:item.relativePath,bytes:item.size,extension:item.extension};
    report.files.push(entry);
    try {
      const info=await json(`/api/playback/${item.id}`);
      Object.assign(entry,{probeMs:Math.round(performance.now()-began),duration:info.duration,bitRate:info.bitRate,mode:info.mode,video:info.video,audio:info.audio,subtitles:info.subtitles.map(t=>({codec:t.codec,language:t.language}))});
      if(info.mode==='hls') {
        entry.open=await check(item,Math.min(120,info.duration*.1));
        entry.seek=await check(item,Math.floor(info.duration*.8));
      } else {
        entry.open={status:'direct'};
        const at=performance.now();
        const response=await fetch(origin+`/media/${item.id}`,{headers:{Range:'bytes=0-1048575'},signal:AbortSignal.timeout(10000)});
        const size=(await response.arrayBuffer()).byteLength;
        entry.range={status:response.status,bytes:size,ms:Math.round(performance.now()-at)};
      }
      console.log(JSON.stringify({file:item.name,mode:entry.mode,open:entry.open,seek:entry.seek}));
    } catch(error) {entry.error=error.message;console.log(JSON.stringify({file:item.name,error:error.message}));}
    await fs.writeFile(target,JSON.stringify(report,null,2));
  }
  // Past the 24s initial burst, check whether two independent streams continue
  // generating media at playback speed. Keep user playback sessions untouched.
  const candidates=report.files.filter(f=>f.mode==='hls'&&f.open?.status==='ok').sort((a,b)=>b.bitRate-a.bitRate);
  const chosen=[candidates[0],candidates.find(f=>f.video.colorTransfer!=='smpte2084') || candidates.at(-1)].filter(Boolean);
  async function sustain(item) {
    let session;
    const result={id:item.id,name:item.name,samples:[]};report.sustained.push(result);
    try {
      const {stream,readyMs}=await open(item,120);session=stream.sessionId;result.readyMs=readyMs;
      const began=performance.now();let previousSequence=0,removedSeconds=0,previousParts=[];
      while(performance.now()-began<65000) {
        const list=await playlist(stream.url);
        if(list.sequence>previousSequence) removedSeconds+=previousParts.slice(0,list.sequence-previousSequence).reduce((n,p)=>n+p.seconds,0);
        const elapsed=(performance.now()-began)/1000;
        result.samples.push({elapsed:Number(elapsed.toFixed(2)),producedSeconds:Number((removedSeconds+list.seconds).toFixed(2)),aheadSeconds:Number((removedSeconds+list.seconds-elapsed).toFixed(2))});
        previousSequence=list.sequence;previousParts=list.parts;
        await delay(2000);
      }
      result.status='ok';
      console.log(JSON.stringify({sustained:item.name,first:result.samples[0],last:result.samples.at(-1),minAhead:Math.min(...result.samples.map(s=>s.aheadSeconds))}));
    } catch(error) {result.status='error';result.error=error.message;}
    finally {await close(session);}
  }
  await Promise.all(chosen.map(sustain));
} finally {
  await Promise.allSettled([...owned].map(close));
  await fs.writeFile(target,JSON.stringify(report,null,2));
}
console.log(`Saved ${report.files.length} actual-file checks and ${report.sustained.length} sustained checks.`);
