// Load the app, start the sound in malkauns, time touches before and after the worker warms up, report errors
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), port = 9396;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'at-'));
const chrome = spawn('chromium', ['--headless', '--no-sandbox', '--use-angle=gl', '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { chrome.kill(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} });
let list; for (let i = 0; i < 50 && !list; i++) { await sleep(200); try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch {} }
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const pend = new Map(), errs = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') errs.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errs.push(d.params.args.map((a) => a.value || a.description).join(' ')); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', { url: 'http://localhost:8000/' }); await sleep(1500);
const touch = `(() => { const t = performance.now(); Sound.touch(Math.random(), [0.4, 0.5, 0.6], Math.random(), 0.6); return +(performance.now() - t).toFixed(1); })()`;
console.log('palette, start:', await ev(`Sound.setPalette('malkauns'); Sound.start('test'); 'ok'`));
console.log('touch at once (ms):', await ev(touch), await ev(touch));
await sleep(5000);
const times = []; for (let i = 0; i < 12; i++) { times.push(await ev(touch)); await sleep(300); }
console.log('touches after 5 s (ms):', times.join(' '));
console.log('flick, bounce:', await ev(`(() => { const t = performance.now(); Sound.flick(0.5, 0.4, 2.5, 1); Sound.bounce(0.2, 0.7); return +(performance.now() - t).toFixed(1); })()`), 'ms');
console.log('audio running:', await ev('Sound.running'));
await sleep(3000);
console.log('errors:', errs.length ? errs : 'none'); process.exit(0);
