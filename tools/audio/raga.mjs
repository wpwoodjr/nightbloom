// Pitch-class profile (peaks 100-2000 Hz, every 0.1 s) and the best Malkauns root
import { readWav, mag } from './dsp.mjs';
const { sr, x } = readWav(process.argv[2]), N = 8192, NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const prof = new Float64Array(12), fine = new Float64Array(1200);
for (let s = 0; s + N < x.length; s += Math.round(sr * 0.1)) { const m = mag(x, s, N);
  for (let k = 3; k < m.length - 1; k++) { const f = k * sr / N; if (f < 100 || f > 2000 || !(m[k] > m[k - 1] && m[k] >= m[k + 1])) continue;
    const d = 0.5 * (Math.log(m[k - 1]) - Math.log(m[k + 1])) / (Math.log(m[k - 1]) - 2 * Math.log(m[k]) + Math.log(m[k + 1]) || 1);
    const c = 1200 * Math.log2((k + d) * sr / N / 261.6256), w = Math.sqrt(m[k]); prof[((Math.round(c / 100) % 12) + 12) % 12] += w; fine[((Math.round(c) % 1200) + 1200) % 1200] += w; } }
const mx = Math.max(...prof); console.log('pitch classes:', [...prof].map((v, i) => `${NAMES[i]} ${(v / mx * 100).toFixed(0)}`).join('  '));
const MK = [0, 3, 5, 8, 10]; let best = [-1e9, 0];
for (let r = 0; r < 12; r++) { let s = 0; for (let i = 0; i < 12; i++) s += (MK.includes(((i - r) % 12 + 12) % 12) ? 1 : -1.2) * prof[i] / mx; if (s > best[0]) best = [s, r]; }
const r = best[1]; console.log('best Malkauns Sa:', NAMES[r], '-> notes', MK.map((i) => NAMES[(r + i) % 12]).join(' '));
// intonation of each raga note: weighted mean cents offset within +-50 of the equal-tempered note
const sw = ['Sa', 'ga', 'ma', 'dha', 'ni'];
console.log('intonation (cents from equal temperament):', MK.map((iv, j) => { const c0 = ((r + iv) % 12) * 100; let a = 0, b = 0; for (let d = -50; d < 50; d++) { const w = fine[(c0 + d + 1200) % 1200]; a += w * d; b += w; } return `${sw[j]} ${(a / b).toFixed(0)}`; }).join(', '));
