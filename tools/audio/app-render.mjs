// node --experimental-websocket app-render.mjs MELODY.json SECS OUT.f32 [SEED]: a melody of touch tones as the app plays them in
// malkauns (app-render.html; env OPTS: its options as JSON, SITAR: a variant sitar.js), stereo interleaved 48 kHz Float32 (for join.mjs as OUT.f32:st). MELODY.json: [{ t, midi, vel, pan, bend }]
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
const [melF, secs, out, seed = '12345'] = process.argv.slice(2), dir = path.dirname(new URL(import.meta.url).pathname), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), port = 9399;
const files = { '/': path.join(dir, 'app-render.html'), '/sitar.js': process.env.SITAR || path.join(dir, '../../sitar.js') }; // (env SITAR: a variant copy)
const srv = http.createServer((q, r) => { const f = files[q.url]; if (!f) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); r.end(fs.readFileSync(f)); }).listen(8147);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-'));
const chrome = spawn('chromium', ['--headless', '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { chrome.kill(); srv.close(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} });
let list; for (let i = 0; i < 50 && !list; i++) { await sleep(200); try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch {} }
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const pend = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable'); await send('Page.navigate', { url: 'http://localhost:8147/' }); await sleep(1000);
const r = await send('Runtime.evaluate', { expression: `renderMelody(${fs.readFileSync(melF, 'utf8')}, ${+secs}, ${+seed}, ${process.env.OPTS || '{}'})`, awaitPromise: true, returnByValue: true });
if (r.result.exceptionDetails) { console.log(r.result.exceptionDetails); process.exit(1); }
fs.writeFileSync(out, Buffer.from(r.result.result.value, 'base64')); console.log('rendered', out); process.exit(0);
