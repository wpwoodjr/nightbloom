// Per pluck: level in the first 15 ms vs 40-140 ms (pop), and how much of the first 15 ms is above 2.5 kHz (click), averaged
import fs from 'node:fs'; import { readWav, mag } from './dsp.mjs';
const { sr, x } = readWav(process.argv[2]), T0 = +process.argv[3], notes = JSON.parse(fs.readFileSync(process.argv[4]));
const rms = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] ** 2; return Math.sqrt(s / (b - a)); };
let pop = 0, hi = 0, low = 0, c = 0;
for (const n of notes) { const o = Math.round((T0 + n.t - 0.005) * sr); pop += 20 * Math.log10(rms(o, o + 0.015 * sr) / rms(o + 0.04 * sr, o + 0.14 * sr));
  const N = 1024, m1 = mag(x, o, N), m2 = mag(x, o + Math.round(0.06 * sr), N); let a = 0, b = 0, la = 0, lb = 0; for (let k = 1; k < m1.length; k++) { const f = k * sr / N; if (f > 2500) { a += m1[k] ** 2; la += m2[k] ** 2; } b += m1[k] ** 2; lb += m2[k] ** 2; }
  hi += 10 * Math.log10(a / b); low += 10 * Math.log10(la / lb); c++; }
console.log(process.argv[5].padEnd(8), 'onset vs body', (pop / c).toFixed(1), 'dB;  share above 2.5 kHz at the pluck', (hi / c).toFixed(1), 'dB, 60 ms later', (low / c).toFixed(1), 'dB');
