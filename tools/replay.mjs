// Replay a recording from rec.js in headless Chromium and save snapshots.
//   node tools/replay.mjs REC.json OUT_PREFIX SNAPS [CROP] [MAIN_JS]
// SNAPS: ms after the first touch, e.g. 1700,1850. CROP: x,y,w,h in CSS px
// (default: whole canvas). MAIN_JS: a variant of main.js (default the repo's).
// Writes OUT_PREFIX_0.png, _1.png, ... (700 px wide) and prints their labels.
// Every coalesced sample becomes one pointermove at its recorded time, at the
// recording's window size and pixel ratio. Run one at a time (parallel
// Chromium runs get killed for memory).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const [recFile, prefix, snaps, crop, mainArg] = process.argv.slice(2);
if (!snaps) { console.log('usage: node tools/replay.mjs REC.json OUT_PREFIX SNAPS [CROP] [MAIN_JS]'); process.exit(1); }
const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dir = path.dirname(path.resolve(prefix)), base = path.basename(prefix);
const d = JSON.parse(fs.readFileSync(recFile, 'utf8'));
const S = [];
for (const e of d.events) { if (e.type === 'move' && e.co) e.co.forEach(c => S.push(['move', c[0], c[1], c[2]])); else S.push([e.type, e.t, e.x, e.y]); }
const t0 = S[0][1];
const samples = S.map(x => [x[0], +(x[1] - t0).toFixed(1), x[2], x[3]]);
// preserveDrawingBuffer so the canvas can be read back
let main = fs.readFileSync(mainArg || path.join(repo, 'main.js'), 'utf8');
main = main.replace("canvas.getContext('webgl2', {", "canvas.getContext('webgl2', { preserveDrawingBuffer: true,");
if (!main.includes('preserveDrawingBuffer')) throw new Error('getContext call not found');
fs.writeFileSync(path.join(dir, `${base}.main.js`), main);
const player = `
requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 16);
Math.random = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
const REC = ${JSON.stringify(samples)}, SNAPS = [${snaps}], CROP = ${crop ? `[${crop}]` : 'null'};
const wait = ms => new Promise(r => setTimeout(r, ms));
window.addEventListener('load', async () => {
  await wait(400);
  const c = document.getElementById('c'), k = c.width / c.getBoundingClientRect().width;
  const shots = [], snaps = SNAPS.slice();
  const snap = label => { const t = document.createElement('canvas'); const [x, y, w, h] = CROP || [0, 0, c.width / k, c.height / k]; t.width = 700; t.height = Math.round(700 * h / w); t.getContext('2d').drawImage(c, x * k, y * k, w * k, h * k, 0, 0, t.width, t.height); shots.push(label + '|' + t.toDataURL()); };
  const start = performance.now();
  for (const [type, t, x, y] of REC) {
    while (snaps.length && snaps[0] <= t) { const s = snaps.shift(); while (performance.now() - start < s) await wait(4); snap('t' + s); }
    while (performance.now() - start < t) await wait(2);
    c.dispatchEvent(new PointerEvent('pointer' + type, { pointerId: 1, clientX: x, clientY: y, width: 0, height: 0, pressure: 0.5, pointerType: 'touch', bubbles: true }));
  }
  for (const s of snaps) { while (performance.now() - start < s) await wait(4); snap('t' + s); }
  const p = document.createElement('pre'); p.id = 'out'; p.textContent = shots.join('\\n'); document.body.appendChild(p);
});`;
fs.writeFileSync(path.join(dir, `${base}.player.js`), player);
const html = fs.readFileSync(path.join(repo, 'index.html'), 'utf8')
  .replace('<script src="main.js"></script>', `<script src="${base}.player.js"></script><script src="${base}.main.js"></script>`)
  .replace('src="audio.js"', `src="file://${repo}/audio.js"`);
const page = path.join(dir, `${base}.html`);
fs.writeFileSync(page, html);
const [, , w, h] = d.meta.canvasCss.map(Math.round);
const budget = Math.ceil(Math.max(...samples.map(x => x[1]), ...String(snaps).split(',').map(Number))) + 3000; // (Chromium ignores a fractional budget and dumps nothing)
const out = execFileSync('chromium', ['--headless', '--use-angle=gl', '--no-sandbox', '--mute-audio',
  `--window-size=${w},${h}`, `--force-device-scale-factor=${d.meta.dpr}`, `--virtual-time-budget=${budget}`,
  '--dump-dom', 'file://' + page], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const m = out.match(/<pre id="out">([\s\S]*?)<\/pre>/);
if (!m) { console.log('no output (shader error?)'); process.exit(1); }
m[1].trim().split('\n').forEach((line, i) => {
  const k = line.lastIndexOf('|');
  fs.writeFileSync(`${prefix}_${i}.png`, Buffer.from(line.slice(k + 1).split(',')[1], 'base64'));
  console.log(`${prefix}_${i}.png  ${line.slice(0, k)}`);
});
