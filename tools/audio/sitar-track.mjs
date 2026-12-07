// The sitar (version B) playing notes with their bends, each note stopped (30 ms) at the next pluck
import fs from 'node:fs';
// SEED: the same random plucks every run, so versions differ only in their settings
if (process.env.SEED) { let sd = +process.env.SEED; Math.random = () => ((sd = (sd * 1103515245 + 12345) % 2147483648) / 2147483648); } import { sitar, P } from './sitar-model.mjs';
Object.assign(P, { sr: 48000, jaw: 4, jawAt: 0.4, ex: 0.3, pos: 0.2, A: 2.2, lpRel: 1.5, fixed: 0.8, wah: { gain: 15, q: 3, from: 9, peak: 9, up: 0.001, settle: 1.5, tau: 0.35 } }, JSON.parse(process.env.SP || '{}'));
let notes = JSON.parse(fs.readFileSync(process.argv[2])); const sr = 48000, len = 24 * sr, y = new Float32Array(len), fade = Math.round((P.overlap || 0.03) * sr);
// sparser: drop notes closer than P.sparse s to the last one kept; a kept note then rings to the next kept one
if (P.sparse) { const k = []; for (const n of notes) if (!k.length || n.t - k[k.length - 1].t >= P.sparse) k.push({ ...n }); k.forEach((n, i) => { n.end = Math.min(i + 1 < k.length ? k[i + 1].t : n.t + 2.4, n.t + 2.4); }); notes = k; }
for (const n of notes) { const b = sitar(n.midi, { ...P, bend: n.bend }), o = Math.round(n.t * sr), stop = Math.round((n.end - n.t) * sr), g = 0.4 + 0.6 * n.vel;
  for (let j = 0; j < Math.min(b.length, stop + fade) && o + j < len; j++) y[o + j] += g * b[j] * (j > stop ? 1 - (j - stop) / fade : 1); }
// sympathetic strings (taraf): eleven combs tuned to the raga, D4-D6, ringing ~2 s, fed by the played string
if (P.taraf) { const t = new Float32Array(len); for (const m of [62, 65, 67, 70, 72, 74, 77, 79, 82, 84, 86]) { const D = sr / (440 * 2 ** ((m - 69) / 12)), g = 10 ** (-3 * D / sr / 2.0), buf = new Float32Array(len); let lp = 0;
  for (let i = 0; i < len; i++) { const k = i - D, j = Math.floor(k), u = k - j, past = j >= 0 ? buf[j] * (1 - u) + (j + 1 >= 0 ? buf[j + 1] : 0) * u : 0; lp += 0.6 * (past - lp); buf[i] = 0.02 * y[i] + g * lp; t[i] += buf[i]; } }
  let a = 0, b = 0; for (let i = 0; i < len; i++) { a += y[i] ** 2; b += t[i] ** 2; } const k = P.taraf * Math.sqrt(a / b); for (let i = 0; i < len; i++) y[i] += k * t[i]; }
fs.writeFileSync(process.argv[3], Buffer.from(y.buffer)); console.log('track', notes.length, 'notes');
