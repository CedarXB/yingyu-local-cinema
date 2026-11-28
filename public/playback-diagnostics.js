// Opt-in measurements with ?diagnostics=1; never change media or control playback.
export function observePlayback() {
  const wait = setInterval(() => {
    const video = document.querySelector('#video');
    if (!video) return;
    clearInterval(wait);
    const began = performance.now();
    const report = {events:[],samples:[],hls:[],firstPlayingMs:null,rebufferCount:0,rebufferMs:0,errors:[],longTasks:0,longestTaskMs:0};
    video.addEventListener('hls-diagnostic',event=>{report.hls.push(event.detail);if(report.hls.length>120)report.hls.shift();publish();});
    let bufferingAt=null, didPlay=false;
    const publish=()=>{video.dataset.playbackDiagnostics=JSON.stringify(report);};
    const endBuffering=()=>{if(bufferingAt!==null){report.rebufferMs+=performance.now()-bufferingAt;bufferingAt=null;}};
    for(const event of ['loadedmetadata','playing','waiting','stalled','seeking','seeked','pause','ended','error']) {
      video.addEventListener(event,()=>{
        const elapsed=performance.now()-began;
        report.events.push({event,elapsedMs:Math.round(elapsed),time:video.currentTime,seeking:video.seeking,visibility:document.visibilityState});
        if(event==='playing') {if(!didPlay)report.firstPlayingMs=Math.round(elapsed);didPlay=true;endBuffering();}
        if(event==='waiting' && didPlay && !video.seeking && !video.paused && bufferingAt===null) {report.rebufferCount++;bufferingAt=performance.now();}
        if(['pause','seeking','ended'].includes(event)) endBuffering();
        if(event==='error')report.errors.push({code:video.error?.code,message:video.error?.message});
        publish();
      });
    }
    let observer;
    try {observer=new PerformanceObserver(list=>{for(const task of list.getEntries()){report.longTasks++;report.longestTaskMs=Math.max(report.longestTaskMs,task.duration);}});observer.observe({entryTypes:['longtask']});} catch {}
    const timer=setInterval(()=>{
      let ahead=0;
      for(let i=0;i<video.buffered.length;i++)if(video.currentTime>=video.buffered.start(i)&&video.currentTime<=video.buffered.end(i))ahead=video.buffered.end(i)-video.currentTime;
      const quality=video.getVideoPlaybackQuality?.();
      report.samples.push({elapsedMs:Math.round(performance.now()-began),time:video.currentTime,paused:video.paused,seeking:video.seeking,ready:video.readyState,width:video.videoWidth,height:video.videoHeight,bufferAhead:Number(ahead.toFixed(2)),totalFrames:quality?.totalVideoFrames,droppedFrames:quality?.droppedVideoFrames,rate:video.playbackRate,visibility:document.visibilityState,focused:document.hasFocus(),heapBytes:performance.memory?.usedJSHeapSize,rebufferActiveMs:bufferingAt===null?0:Math.round(performance.now()-bufferingAt)});
      if(report.samples.length>180)report.samples.shift();
      publish();
    },1000);
    window.addEventListener('pagehide',()=>{clearInterval(timer);observer?.disconnect();},{once:true});
    publish();
  },100);
  window.addEventListener('pagehide',()=>clearInterval(wait),{once:true});
}
