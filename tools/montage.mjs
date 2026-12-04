// Tile PNGs into one image: node tools/montage.mjs OUT.png TILE "a.png,b.png;c.png,d.png"
// (rows separated by ;). Uses headless Chromium to draw them.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const [outFile, tile, spec] = process.argv.slice(2);
if (!spec) { console.log('usage: node tools/montage.mjs OUT.png TILE "a.png,b.png;c.png"'); process.exit(1); }
const rows = spec.split(';').map(r => r.split(',').map(f => 'file://' + path.resolve(f)));
const html = path.resolve(outFile + '.html');
fs.writeFileSync(html, `<!DOCTYPE html><html><body><canvas id="m"></canvas><script>
const t = ${+tile}, rows = ${JSON.stringify(rows)};
const m = document.getElementById('m'); m.width = t * Math.max(...rows.map(r => r.length)); m.height = t * rows.length;
const g = m.getContext('2d'); let n = 0; const total = rows.flat().length;
rows.forEach((row, j) => row.forEach((f, i) => { const im = new Image(); im.onload = () => { g.drawImage(im, i * t, j * t, t, t); if (++n === total) { const p = document.createElement('pre'); p.id = 'out'; p.textContent = m.toDataURL(); document.body.appendChild(p); } }; im.src = f; }));
</script></body></html>`);
const out = execFileSync('chromium', ['--headless', '--no-sandbox', '--allow-file-access-from-files', '--virtual-time-budget=3000', '--dump-dom', 'file://' + html],
  { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const m = out.match(/<pre id="out">data:image\/png;base64,([^<]*)<\/pre>/);
if (!m) { console.log('no output'); process.exit(1); }
fs.writeFileSync(outFile, Buffer.from(m[1], 'base64')); fs.unlinkSync(html);
console.log(outFile);
