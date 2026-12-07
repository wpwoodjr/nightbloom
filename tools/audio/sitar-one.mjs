import { sitar, P } from './sitar-model.mjs'; import { mag } from './dsp.mjs';
Object.assign(P, JSON.parse(process.env.SP || '{}'), { sr: 24000 }); const midi = 70, f = 440 * 2 ** ((midi - 69) / 12), sr = 24000, N = 4096; let y;
const lv = (t) => { const m = mag(y, Math.round(t * sr), N); return [...Array(16)].map((_, h) => { const c = (h + 1) * f * N / sr; let b = 0, bk = 0; for (let k = Math.floor(c * 0.98); k <= Math.ceil(c * 1.02); k++) if (m[k] > b) { b = m[k]; bk = k; } return [20 * Math.log10(b + 1e-12), bk * sr / N / (h + 1) / f]; }); };
const runs = 6, A = [], Bv = []; for (let r = 0; r < runs; r++) { y = sitar(midi); A.push(lv(0.03)); Bv.push(lv(0.53)); }
const avg = (L) => L[0].map((_, h) => [L.reduce((s, v) => s + v[h][0], 0) / L.length, 0]); const a = avg(A), b = avg(Bv);
// centroid (in harmonics) over time, averaged
const cen = [0.02, 0.05, 0.1, 0.2, 0.35, 0.6].map((t) => { let s = 0; for (let r = 0; r < 3; r++) { y = sitar(midi); const m = mag(y, Math.round(t * sr), N); let a1 = 0, b1 = 0; for (let k = 2; k < m.length; k++) { const fq = k * sr / N; if (fq > 8000) break; a1 += fq * m[k] ** 2; b1 += m[k] ** 2; } s += a1 / b1 / f; } return (s / 3).toFixed(1); });
console.log('centroid (harmonics) at 20/50/100/200/350/600 ms:', cen.join(' / '), '  (recording: 1.5 / 1.4 / 1.7 / 1.9 / 1.7 / 1.5)');
console.log('decay dB/s per harmonic (0.03 -> 0.53 s):', a.map((v, h) => ((v[0] - b[h][0]) / 0.5).toFixed(0)).join(' '));
console.log('level at 30 ms (dB vs harmonic 1):', a.map((v) => (v[0] - a[0][0]).toFixed(0)).join(' '));
