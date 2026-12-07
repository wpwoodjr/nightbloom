// Sitar plucks: at strong onsets, harmonic profile at 30 ms and 300 ms, spectral centroid over time (relative to f0), and per-harmonic decay
import { readWav, mag } from './dsp.mjs';
const { sr, x } = readWav(process.argv[2]), N = 2048, hop = Math.round(sr * 0.01), SA = 293.66;
const F = []; for (let s = 0; s + N < x.length; s += hop) F.push(mag(x, s, N));
const flux = F.map((m, i) => { if (!i) return 0; let e = 0; const k0 = Math.round(1500 * N / sr), k1 = Math.round(8000 * N / sr); for (let k = k0; k < k1; k++) { const d = m[k] - F[i - 1][k]; if (d > 0) e += d; } return e; });
const srt = [...flux].sort((a, b) => a - b), thr = srt[Math.floor(srt.length * 0.97)];
const on = []; for (let i = 2; i < flux.length - 70; i++) if (flux[i] > thr && flux[i] === Math.max(...flux.slice(i - 2, i + 3)) && (!on.length || i - on[on.length - 1] > 15)) on.push(i);
const prof = (m, f0, K) => { const o = []; for (let h = 1; h <= K; h++) { const k = Math.round(h * f0 * N / sr); o.push(k + 2 < m.length ? Math.max(m[k - 1], m[k], m[k + 1]) : 0); } return o; };
const db = (v) => 20 * Math.log10(v + 1e-9), K = 24; const p30 = new Float64Array(K), p300 = new Float64Array(K); const cents = [[], [], [], [], [], []]; let n = 0; const dec = new Float64Array(K);
for (const i of on) { // f0: strongest of the raga notes F4..D5 region by harmonic sum
  let best = 0, f0 = 0; for (let c = 200; c <= 1300; c += 5) { const f = SA * 2 ** (c / 1200); const s = prof(F[i + 3], f, 5).reduce((a, v, j) => a + v / (j + 1), 0); if (s > best) { best = s; f0 = f; } }
  const a = prof(F[i + 3], f0, K), b = prof(F[i + 30], f0, K), mx = Math.max(...a); if (mx <= 0) continue; n++;
  for (let h = 0; h < K; h++) { p30[h] += db(a[h]) - db(mx); p300[h] += db(b[h]) - db(mx); dec[h] += (db(a[h]) - db(b[h])) / 0.27; }
  [2, 5, 10, 20, 35, 60].forEach((d, j) => { const m = F[i + d]; let num = 0, den = 0; for (let k = 2; k < m.length; k++) { const f = k * sr / N; if (f > 8000) break; num += f * m[k] ** 2; den += m[k] ** 2; } cents[j].push(num / den / f0); }); }
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
console.log('plucks analyzed', n);
console.log('harmonic   ' + [...Array(K)].map((_, h) => String(h + 1).padStart(4)).join(''));
console.log('at 30 ms   ' + [...p30].map((v) => (v / n).toFixed(0).padStart(4)).join(''));
console.log('at 300 ms  ' + [...p300].map((v) => (v / n).toFixed(0).padStart(4)).join(''));
console.log('decay dB/s ' + [...dec].map((v) => (v / n).toFixed(0).padStart(4)).join(''));
console.log('spectral centroid (in harmonics of the note) at 20/50/100/200/350/600 ms:', cents.map((c) => med(c).toFixed(1)).join(' / '));
