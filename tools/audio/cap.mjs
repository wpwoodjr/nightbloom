// node --experimental-websocket cap.mjs FROM SECS RATE OUT.wav  (WAV at 48000/RATE Hz: real time and pitch)
// Needs serve.mjs running first: node serve.mjs RECORDING 8140
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [from, secs, rate] = process.argv.slice(2, 5).map(Number), out = process.argv[5], sleep = (ms) => new Promise((r) => setTimeout(r, ms)), port = 9391;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-'));
const chrome = spawn('chromium', ['--headless', '--no-sandbox', '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { chrome.kill(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} });
let list; for (let i = 0; i < 50 && !list; i++) { await sleep(200); try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch {} }
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const pend = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable'); await send('Page.navigate', { url: 'http://localhost:8140/cap.html' }); await sleep(1500);
const r = await send('Runtime.evaluate', { expression: `capture(${from}, ${secs}, ${rate})`, awaitPromise: true, returnByValue: true });
const x = new Float32Array(Buffer.from(r.result.result.value, 'base64').buffer.slice(0)), sr = Math.round(48000 / rate);
let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v)); const pcm = Buffer.alloc(x.length * 2); for (let i = 0; i < x.length; i++) pcm.writeInt16LE(Math.round(x[i] / pk * 0.9 * 32767), 2 * i);
const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
fs.writeFileSync(out, Buffer.concat([h, pcm])); console.log('saved', out, (x.length / sr).toFixed(1), 's at', sr, 'Hz'); process.exit(0);
