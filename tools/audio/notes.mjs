// The plucks in [T0, T1) of a WAV (file seconds): onset times (spectral flux) and pitch (MIDI, snapped to Malkauns on D) 50 ms after
import fs from 'node:fs'; import { readWav, mag } from './dsp.mjs';
const [file, T0, T1, out] = [process.argv[2], +process.argv[3], +process.argv[4], process.argv[5]];
const { sr, x } = readWav(file), N = 4096, hop = Math.round(sr * 0.01), SA = 293.66, MK = [0, 3, 5, 8, 10];
const a = Math.round(T0 * sr), b = Math.round(T1 * sr), F = []; for (let s = a - N; s < b; s += hop) F.push(mag(x, s, N));
const flux = F.map((m, i) => { if (!i) return 0; let e = 0; for (let k = Math.round(1000 * N / sr); k < Math.round(8000 * N / sr); k++) { const d = m[k] - F[i - 1][k]; if (d > 0) e += d; } return e; });
const srt = [...flux].sort((p, q) => p - q), thr = srt[Math.floor(srt.length * 0.8)] * 1.5;
const notes = [];
for (let i = 3; i < flux.length - 6; i++) { if (!(flux[i] > thr && flux[i] === Math.max(...flux.slice(i - 3, i + 4)))) continue; if (notes.length && i - notes[notes.length - 1].i < 8) continue;
  const m = F[i + 5]; let best = 0, bc = 0;
  for (let c = -500; c <= 2500; c += 5) { const f = SA * 2 ** (c / 1200); let sal = 0; for (let h = 1; h <= 6; h++) { const k = Math.round(h * f * N / sr); if (k + 1 >= m.length) break; sal += Math.max(m[k - 1], m[k], m[k + 1]) / h; }
    const k1 = Math.round(f * N / sr); sal *= Math.min(1, 4 * Math.max(m[k1 - 1], m[k1], m[k1 + 1]) / (sal + 1e-9) + 0.2); if (sal > best) { best = sal; bc = c; } }
  // snap to the nearest raga note
  let semi = Math.round(bc / 100), o = Math.floor(semi / 12), s = ((semi % 12) + 12) % 12, sn = MK.reduce((p, q) => Math.abs(q - s) < Math.abs(p - s) ? q : p, 0); if (s === 11) { sn = 0; o++; }
  notes.push({ i, t: (i * hop - N) / sr, midi: 62 + 12 * o + sn, vel: Math.min(1, flux[i] / (thr * 4)) }); }
fs.writeFileSync(out, JSON.stringify(notes.map(({ t, midi, vel }) => ({ t: +t.toFixed(3), midi, vel: +vel.toFixed(2) }))));
const nm = { 0: 'Sa', 3: 'ga', 5: 'ma', 8: 'dha', 10: 'ni' };
console.log(notes.length, 'plucks in', T1 - T0, 's:', notes.map((n) => nm[((n.midi - 62) % 12 + 12) % 12] + (n.midi >= 74 ? "'" : n.midi < 62 ? ',' : '')).join(' '));
