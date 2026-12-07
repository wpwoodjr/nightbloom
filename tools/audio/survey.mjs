// Per 2 s: level, and how tonal it is (share of energy in spectral peaks), to find songs vs talk/applause; plus overall tuning
import { readWav, mag } from './dsp.mjs';
const { sr, x } = readWav(process.argv[2]), t0 = Number(process.argv[3]), N = 4096, hop = sr * 2;
const rows = []; const cents = new Float64Array(100);
for (let s = 0; s + N < x.length; s += hop) { let e = 0, pk = 0; for (let j = 0; j < 4; j++) { const m = mag(x, s + j * N / 2, N); for (let k = 2; k < m.length - 2; k++) { const p = m[k] ** 2; e += p; if (m[k] > m[k - 1] && m[k] > m[k + 1] && m[k] > 4 * (m[k - 2] + m[k + 2]) / 2) { pk += p; const f = k * sr / N; if (f > 100 && f < 1200 && m[k] > 1) { // parabolic interpolation for the peak frequency
          const d = 0.5 * (Math.log(m[k - 1]) - Math.log(m[k + 1])) / (Math.log(m[k - 1]) - 2 * Math.log(m[k]) + Math.log(m[k + 1])); const fr = (k + d) * sr / N; const c = 1200 * Math.log2(fr / 440); cents[((Math.round(c) % 100) + 100) % 100] += m[k]; } } } }
  rows.push([s / sr, 10 * Math.log10(e / 4 + 1e-12), pk / e]); }
const mx = Math.max(...rows.map((r) => r[1]));
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
let line = ''; rows.forEach(([t, db, tonal], i) => { const c = db < mx - 35 ? ' ' : tonal > 0.55 ? '#' : tonal > 0.35 ? '+' : '.'; if (i % 30 === 0) line += `\n${fmt(t0 + t)} `; line += c; });
console.log('per 2 s, from', fmt(t0), "('#' tonal music, '+' mixed, '.' noisy: talk or applause, ' ' quiet):" + line);
// tuning: circular mean of the cents histogram
let a = 0, b = 0; for (let c = 0; c < 100; c++) { a += cents[c] * Math.cos(2 * Math.PI * c / 100); b += cents[c] * Math.sin(2 * Math.PI * c / 100); }
let off = Math.atan2(b, a) / (2 * Math.PI) * 100; if (off > 50) off -= 100; console.log(`\ntuning: ${off.toFixed(0)} cents from A440 (strength ${(Math.hypot(a, b) / cents.reduce((s, v) => s + v, 0)).toFixed(2)})`);
