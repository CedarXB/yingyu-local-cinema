import fs from 'node:fs/promises';
const root=new URL('../docs/',import.meta.url);
const backend=JSON.parse(await fs.readFile(new URL('playback-audit-2026-11-06.json',root),'utf8'));
const browser=JSON.parse(await fs.readFile(new URL('playback-browser-audit-2026-11-06.json',root),'utf8'));
const sessions=backend.files.flatMap(f=>[f.open,f.seek]).filter(s=>s?.readyMs);
const failed=backend.files.filter(f=>f.error||f.open?.status==='error'||f.seek?.status==='error');
const rows=browser.map(record=>{
  const m=record.metrics,last=m.samples.at(-1)||{};
  const lastTransition=[...m.events].reverse().find(e=>['waiting','playing','pause','seeking','ended'].includes(e.event));
  const inferredOpenWait=last.rebufferActiveMs===undefined && lastTransition?.event==='waiting' && !lastTransition.seeking && m.firstPlayingMs!==null ? Math.max(0,last.elapsedMs-lastTransition.elapsedMs):0;
  const wait=(m.rebufferMs||0)+(last.rebufferActiveMs||inferredOpenWait);
  return `| ${record.case} | ${((last.elapsedMs||0)/1000).toFixed(1)} | ${m.rebufferCount} / ${(wait/1000).toFixed(2)}秒 | ${last.droppedFrames??'未取得'}/${last.totalFrames??'未取得'} | ${m.errors.length} / ${(m.hls||[]).length} |`;
});
const sustained=backend.sustained.map(s=>`- ${s.name}：${s.status}；观测 ${s.samples.at(-1)?.elapsed} 秒，末尾已生成媒体超前约 ${s.samples.at(-1)?.aheadSeconds} 秒。`).join('\n');
const text=`# 原画播放流畅度检查（2026-11-06）

## 结论

不能声称“所有格式、所有大小、所有设备都不会卡顿”。本次真实库共 ${backend.files.length} 个 MP4/MKV 文件，约 3.0～66.5 GB；覆盖 H.264/HEVC、1080P/4K、SDR/HDR 及 AAC/DTS/TrueHD/E-AC-3 音轨。浏览器选取不同类型的真实片源进行实际播放和帧计数；不是只运行单元测试。

发现并调整了三处问题：

1. HLS 只生成首分片就起播，高码率/长 GOP 片源可能很快耗尽缓冲。现至少准备两个完整分片、至少 6 秒媒体后放行，短片结束列表除外，不重编码视频。
2. HEVC Main10 + AAC 的 MP4 原先被强制走转封装。异常 DTS 的实片曾在约 32 秒、25 秒处长时间等待。现直接播放原文件；复测连续约 100 秒未再缓冲、未掉帧，也恢复了大幅跳转后的持续播放。
3. 高码率 4K 发现非致命的 MSE 缓冲区满警告。前端改为按源视频码率控制缓存时长与内存预算，并减少后向缓存；只改变缓冲策略，不降低视频清晰度。

## 真实库服务端检查

- ${backend.files.length} 个文件均完成探测；${backend.files.filter(f=>f.mode==='direct').length} 个可直放，${sessions.length} 次无损转封装打开/跳转检查，异常文件数 ${failed.length}。
- 转封装 API 预备时间约 ${(Math.min(...sessions.map(s=>s.readyMs))/1000).toFixed(2)}～${(Math.max(...sessions.map(s=>s.readyMs))/1000).toFixed(2)} 秒。这是服务器准备时间，不是手机/电视首帧时间。
- 所有转封装请求保持原始分辨率并使用视频 copy；没有降低分辨率、码率或烧录字幕。
- 两路供流并发持续超过 60 秒，经过初始突发阶段后仍有供流余量：
${sustained}
- 测得的传输吞吐为本机回环结果，可能命中系统缓存，不能等同于 Wi-Fi、电视网口或磁盘冷读取速度。抽样分片的媒体码率峰值约 95.8 Mbps，局域网要留出余量。

## Chrome 实际播放记录

“再缓冲”统计不含起播和主动跳转等待；“观察时长”包含页面加载、手动播放等待和主动跳转，不能当作全程流畅时长。每秒样本中的 time、ready、bufferAhead 与 visibility/focused 信息保存在原始 JSON。中途停住但未恢复的旧记录需结合最后的时间推进判断，不能只看已结算的等待时长。

| 实际片源 / 阶段 | 页面观察秒数 | 再缓冲次数 / 已观测等待 | 丢帧 / 总帧 | 媒体错误 / HLS警告 |
| --- | ---: | ---: | ---: | ---: |
${rows.join('\n')}

## 尚未通过的项目

- 异常时间戳 MP4 的一次大幅跳转，恢复约需 8 秒。持续播放已恢复，但不能把跳转表现称为即时响应。
- 4K SDR 样本有一次约 15.5 秒才触发 playing 的起播记录，并有少量掉帧；尽管之后持续播放，仍须单独定位起播同步/解码等待，不能计为全面通过。
- AVI、MOV、TS、WebM、WMV、AV1、VP9 等本库没有对应实片，未做真实播放验证。扩展名可识别不等于浏览器支持其中的编码；不支持源编码时仍不得暗中转码降画质。
- 未验收真实手机、实体电视和整部电影的长时间播放。PC 结果不能替代设备硬件解码、HDR 显示与局域网承载测试。

## 证据

- 服务端原始记录：playback-audit-2026-11-06.json（另保留修复前和中间阶段记录）。
- 浏览器逐秒/事件记录：playback-browser-audit-2026-11-06.json。
- 回归测试与语法检查通过（51 项）。
`;
await fs.writeFile(new URL('播放流畅度检查-2026-11-06.md',root),text);
console.log('Saved playback audit summary.');
