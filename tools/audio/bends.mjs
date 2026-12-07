// Pitch track (harmonic sum, 5-cent steps) every 10 ms through each detected note: how far it bends
import fs from 'node:fs'; import { readWav, mag } from './dsp.mjs';
const { sr, x } = readWav(process.argv[2]), T0 = +process.argv[3], notes = JSON.parse(fs.readFileSync(process.argv[4])), N = 4096, SA = 293.66;
const pitch = (t) => { const m = mag(x, Math.round((T0 + t) * sr) - N / 2, N); let best = 0, bc = 0;
  for (let c = -500; c <= 2500; c += 5) { const f = SA * 2 ** (c / 1200); let s = 0; for (let h = 1; h <= 6; h++) { const k = h * f * N / sr, i = Math.floor(k), u = k - i; if (i + 1 >= m.length) break; s += (m[i] * (1 - u) + m[i + 1] * u) / h; } if (s > best) { best = s; bc = c; } } return bc; };
let bent = 0, out = [];
notes.forEach((n, j) => { const end = Math.min(j + 1 < notes.length ? notes[j + 1].t : n.t + 0.6, n.t + 0.8) - 0.03; const tr = []; for (let t = n.t + 0.04; t < end; t += 0.01) tr.push(pitch(t));
  if (tr.length < 3) return; const st = tr[0], dev = tr.map((c) => c - st), mx = Math.max(...dev.map(Math.abs)); if (mx >= 60) bent++;
  out.push(`${n.t.toFixed(2)}s ${((st + 1200) / 100).toFixed(1)} st: ${mx >= 60 ? 'BEND ' + dev.filter((_, i) => i % 3 === 0).map((d) => Math.round(d / 10) * 10).join(' ') : 'steady (±' + mx + ' c)'}`); });
console.log(out.join('\n')); console.log(`${bent} of ${out.length} notes move 60+ cents`);
