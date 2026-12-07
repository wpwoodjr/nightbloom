// node --experimental-websocket loudness/run.mjs: the guitar vs the sitar on the same notes, the pad vs the tanpura, by
// perceived loudness (K-weighted), RMS and a phone-speaker stand-in (high-passed at 300 Hz), dry and with the app's room
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
const dir = path.dirname(new URL(import.meta.url).pathname), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), port = 9397;
// (sitar.js from the app, string.js (the guitar) from the web-audio skill)
const files = { '/': path.join(dir, 'index.html'), '/sitar.js': path.join(dir, '../../../sitar.js'), '/string.js': path.join(os.homedir(), '.claude/skills/web-audio/string.js') };
const srv = http.createServer((q, r) => { const f = files[q.url] || path.join(dir, q.url.slice(1)); if (!fs.existsSync(f)) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); r.end(fs.readFileSync(f)); }).listen(8146);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-'));
const chrome = spawn('chromium', ['--headless', '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { chrome.kill(); srv.close(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} });
let list; for (let i = 0; i < 50 && !list; i++) { await sleep(200); try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch {} }
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const pend = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable'); await send('Page.navigate', { url: 'http://localhost:8146/' }); await sleep(1000);
const r = await send('Runtime.evaluate', { expression: 'run()', awaitPromise: true, returnByValue: true });
if (r.result.exceptionDetails) console.log(r.result.exceptionDetails); else for (const [k, [a, b, c]] of Object.entries(r.result.result.value)) console.log(k.padEnd(12), 'loudness (K-weighted)', c.toFixed(1), '  RMS', a.toFixed(1), '  phone stand-in', b.toFixed(1));
process.exit(0);
