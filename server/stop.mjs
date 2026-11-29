import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameProjectRoot } from './instance-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const instanceFile = path.join(root,'config','instance.json');
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
try {
  let instance;
  try { instance = JSON.parse(await fs.readFile(instanceFile,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') { console.log('播放器当前未运行。'); process.exit(0); } throw new Error('无法读取播放器实例信息；为避免关闭其他程序，已取消操作。'); }
  if (!sameProjectRoot(instance.projectRoot, root) || typeof instance.instanceId !== 'string' || !instance.instanceId) throw new Error('实例信息与当前项目不匹配，已取消操作。');
  const ports = [...new Set([instance.port,instance.startupPort,...(Array.isArray(instance.activePorts) ? instance.activePorts : [])])].filter(port=>Number.isInteger(port) && port>0 && port<=65535);
  let matched = null;
  for (const port of ports) {
    try {
      const origin = `http://127.0.0.1:${port}`;
      const response = await fetch(`${origin}/api/health`,{signal:AbortSignal.timeout(1000)});
      const health = await response.json();
      if (response.ok && health.service === 'local-cinema' && health.instanceId === instance.instanceId) { matched = origin; break; }
    } catch {}
  }
  if (!matched) throw new Error('未发现与实例记录一致的服务；没有终止任何进程。服务可能已经退出。');
  const response = await fetch(`${matched}/api/shutdown`,{method:'POST',headers:{'Content-Type':'application/json',Origin:matched},body:JSON.stringify({instanceId:instance.instanceId}),signal:AbortSignal.timeout(5000)});
  const result = await response.json();
  if (!response.ok || !result.stopping || result.instanceId !== instance.instanceId) throw new Error(result.error || '关闭请求未被正确确认，没有终止任何进程。');
  console.log('服务已确认关闭请求，正在保存观看进度…');
  let stopped = false;
  for (let count=0;count<100;count++) {
    try { const record = JSON.parse(await fs.readFile(instanceFile,'utf8')); if (record.instanceId !== instance.instanceId) { stopped = true; break; } }
    catch (error) { if (error.code === 'ENOENT') { stopped = true; break; } }
    await pause(100);
  }
  if (!stopped) throw new Error('服务仍在完成关闭，请查看 config/server.log。未执行强制终止。');
  console.log('播放器已正常关闭。');
} catch (error) { console.error(error.message); process.exitCode = 1; }
