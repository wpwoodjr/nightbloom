// Melody f0 every 20 ms (harmonic sum, 140-1200 Hz), then: time per note (relative to Sa = D), note sequence, transitions, glides
import { readWav, mag } from './dsp.mjs';
const { sr, x } = readWav(process.argv[2]), t0 = Number(process.argv[3]), N = 4096, hop = Math.round(sr * 0.02), SA = 293.66;
const SW = { 0: 'Sa', 1: 're', 2: 'Re', 3: 'ga', 4: 'Ga', 5: 'ma', 6: 'Ma', 7: 'Pa', 8: 'dha', 9: 'Dha', 10: 'ni', 11: 'Ni' };
const name = (c) => { const n = Math.round(c / 100), o = Math.floor(n / 12), s = ((n % 12) + 12) % 12; return SW[s] + (o < 0 ? ','.repeat(-o) : "'".repeat(o)); };
const fr = []; let maxSal = 0;
for (let s = 0; s + N < x.length; s += hop) { const m = mag(x, s, N); let best = 0, bf = 0;
  for (let c = -1300; c < 2600; c += 5) { const f = SA * 2 ** (c / 1200); let sal = 0; for (let h = 1; h <= 6; h++) { const k = Math.round(h * f * N / sr); if (k + 1 >= m.length) break; sal += Math.max(m[k - 1], m[k], m[k + 1]) / h; }
    // penalize octave-below choices: require the fundamental itself
    const k1 = Math.round(f * N / sr); sal *= Math.min(1, 4 * Math.max(m[k1 - 1], m[k1], m[k1 + 1]) / (sal + 1e-9) + 0.2); if (sal > best) { best = sal; bf = c; } }
  fr.push({ t: s / sr, c: bf, sal: best }); maxSal = Math.max(maxSal, best); }
const sals = fr.map((f) => f.sal).sort((a, b) => a - b), thr = sals[Math.floor(sals.length * 0.35)];
const voiced = fr.filter((f) => f.sal > thr);
// time per note (semitones folded to one octave, and by register)
const per = {}; for (const f of voiced) { const n = name(f.c); per[n] = (per[n] || 0) + 0.02; }
console.log('time per note (s), voiced frames', voiced.length, ':'); console.log(Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 18).map(([n, d]) => `${n} ${d.toFixed(1)}`).join(', '));
// steady notes: runs of >=4 frames within 40 cents of the run's first quantized note
const notes = []; let run = null;
for (const f of fr) { if (f.sal <= thr) { run = null; continue; } const q = Math.round(f.c / 100) * 100;
  if (run && Math.abs(f.c - run.q) < 45) { run.n++; run.end = f.t; } else { run = { q, n: 1, start: f.t, end: f.t }; notes.push(run); } }
const steady = notes.filter((r) => r.n >= 4); const seq = []; for (const r of steady) if (!seq.length || seq[seq.length - 1].q !== r.q) seq.push(r);
console.log('\nsteady notes:', steady.length, 'in', ((x.length / sr) / 60).toFixed(1), 'min; median length', steady.map((r) => (r.end - r.start + 0.02)).sort((a, b) => a - b)[steady.length >> 1].toFixed(2), 's');
const fmt = (t) => `${Math.floor((t0 + t) / 60)}:${String(Math.floor((t0 + t) % 60)).padStart(2, '0')}`;
console.log('\nmelody from 4:18 (note and seconds held):'); console.log(seq.filter((r) => t0 + r.start >= 258 && t0 + r.start < 290).map((r) => `${name(r.q)}(${(r.end - r.start + 0.02).toFixed(1)})`).join(' '));
const big = {}; for (let i = 1; i < seq.length; i++) { const k = name(seq[i - 1].q) + '→' + name(seq[i].q); big[k] = (big[k] || 0) + 1; }
console.log('\nmost common moves:'); console.log(Object.entries(big).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, n]) => `${k} ${n}`).join(', '));
// glides: voiced frames moving faster than 400 cents/s, between steady notes
let glide = 0, vt = 0; for (let i = 1; i < fr.length; i++) if (fr[i].sal > thr && fr[i - 1].sal > thr) { vt++; const rate = Math.abs(fr[i].c - fr[i - 1].c) / 0.02; if (rate > 400 && rate < 6000) glide++; }
console.log(`\nglides: ${(100 * glide / vt).toFixed(0)}% of voiced time moving faster than 400 cents/s (slides, not jumps over 6000 cents/s)`);
// register range
const cs = voiced.map((f) => f.c).sort((a, b) => a - b); console.log('range (10th-90th percentile):', name(cs[Math.floor(cs.length * 0.1)]), 'to', name(cs[Math.floor(cs.length * 0.9)]), '| Sa = D4 (\' = octave up, , = down)');
