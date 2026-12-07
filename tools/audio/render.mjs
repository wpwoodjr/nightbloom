// node --experimental-websocket render.mjs NOTES.json SITAR.f32 OUTDIR  [TANG=0.35]  -> OUTDIR/mix-tan.f32 (stereo interleaved):
// the sitar track (from sitar-track.mjs) at the bells' loudness for these notes, with the guitar's sends, over the app's tanpura
// (TANG: the tanpura bus's gain, PAD_LEVEL x TANPURA_LEVEL; 0.7 by default), in the app's room
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
const [notesF, sitF, dir] = process.argv.slice(2), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), port = 9395;
const page = fs.readFileSync(new URL('./render.html', import.meta.url)); const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(page); }).listen(8145);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-'));
const chrome = spawn('chromium', ['--headless', '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { chrome.kill(); srv.close(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} });
let list; for (let i = 0; i < 50 && !list; i++) { await sleep(200); try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch {} }
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const pend = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable'); await send('Page.navigate', { url: 'http://localhost:8145/' }); await sleep(800);
const ev = async (expr) => Buffer.from((await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.result.value, 'base64');
const target = JSON.parse((await send('Runtime.evaluate', { expression: `bellsRMS(${fs.readFileSync(notesF, 'utf8')}, 24)`, awaitPromise: true, returnByValue: true })).result.result.value);
if (process.env.TANG) await send('Runtime.evaluate', { expression: 'TANG = ' + process.env.TANG });
const b64 = JSON.stringify(fs.readFileSync(sitF).toString('base64'));
fs.writeFileSync(path.join(dir, 'mix-tan.f32'), await ev(`mix(${b64}, ${target}, 0.5, 0.33, true)`));
console.log('rendered'); process.exit(0);
