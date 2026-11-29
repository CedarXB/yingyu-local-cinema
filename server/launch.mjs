import { promises as fs } from 'node:fs';
import fsSync from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sameProjectRoot } from './instance-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configDir = path.join(root,'config');
const instanceFile = path.join(configDir,'instance.json');
const lockFile = path.join(configDir,'launch.lock');
const browserUrlFile = path.join(configDir,'browser.url');
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function running() {
  try {
    const instance = JSON.parse(await fs.readFile(instanceFile,'utf8'));
    if (!sameProjectRoot(instance.projectRoot, root) || !Number.isInteger(instance.port)) return null;
    for (const port of [...new Set([instance.port, instance.startupPort])]) {
      try { const response = await fetch(`http://localhost:${port}/api/health`,{signal:AbortSignal.timeout(700)}); const health = await response.json(); if (response.ok && health.service === 'local-cinema' && health.instanceId === instance.instanceId) return `http://localhost:${health.port}`; } catch {}
    }
  } catch {}
  return null;
}
async function publishBrowserUrl(url) { await fs.writeFile(browserUrlFile,`${url}\n`,'ascii'); }
let ownedLock = false;
try {
  await fs.mkdir(configDir,{recursive:true});
  let existing = await running();
  if (existing) { await publishBrowserUrl(existing); console.log(`已复用运行中的服务：${existing}`); }
  else {
    for (let attempt=0;attempt<60;attempt++) {
      try { const lock = await fs.open(lockFile,'wx'); await lock.writeFile(String(process.pid)); await lock.close(); ownedLock = true; break; }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let ownerAlive = true;
        try { const owner = Number(await fs.readFile(lockFile,'utf8')); if (!Number.isInteger(owner) || owner <= 0) ownerAlive = false; else process.kill(owner,0); } catch { ownerAlive = false; }
        if (!ownerAlive) { await fs.rm(lockFile,{force:true}); continue; }
        existing = await running(); if (existing) break;
        await delay(500);
      }
    }
    if (!ownedLock) { if (existing) { await publishBrowserUrl(existing); console.log(`已复用运行中的服务：${existing}`); } else throw new Error('另一个启动程序仍在运行，请稍后重试'); }
    else {
      existing = await running();
      if (existing) { await publishBrowserUrl(existing); console.log(`已复用运行中的服务：${existing}`); }
      else {
        const logFile = path.join(configDir,'server.log');
        const log = fsSync.openSync(logFile,'a');
        const child = spawn(process.execPath,[path.join(root,'server','index.mjs')],{cwd:root,detached:true,windowsHide:true,stdio:['ignore',log,log]});
        fsSync.closeSync(log); let spawnError = null; child.on('error',error => { spawnError = error; }); child.unref();
        let ready = null;
        for (let attempt=0;attempt<60;attempt++) { if (spawnError) throw spawnError; ready = await running(); if (ready) break; try { process.kill(child.pid,0); } catch { break; } await delay(250); }
        if (!ready) throw new Error(`服务启动失败，未打开浏览器。详情请查看 ${logFile}`);
        await publishBrowserUrl(ready); console.log(`服务已就绪：${ready}`);
      }
    }
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { if (ownedLock) await fs.rm(lockFile,{force:true}).catch(()=>{}); }
