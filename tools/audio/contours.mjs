// Each note's pitch movement (cents from its start, every 10 ms) until the next pluck: octave slips folded back,
// jumps beyond 7 semitones held (tracker errors), median of 5, then smoothed (~15 ms)
import fs from 'node:fs'; import { readWav, mag } from './dsp.mjs';
const { sr, x } = readWav(process.argv[2]), T0 = +process.argv[3], notes = JSON.parse(fs.readFileSync(process.argv[4])), N = 4096, SA = 293.66;
const pitch = (t) => { const m = mag(x, Math.round((T0 + t) * sr) - N / 2, N); let best = 0, bc = 0;
  for (let c = -500; c <= 2500; c += 5) { const f = SA * 2 ** (c / 1200); let s = 0; for (let h = 1; h <= 6; h++) { const k = h * f * N / sr, i = Math.floor(k), u = k - i; if (i + 1 >= m.length) break; s += (m[i] * (1 - u) + m[i + 1] * u) / h; } if (s > best) { best = s; bc = c; } } return bc; };
let moved = 0;
notes.forEach((n, j) => { const next = j + 1 < notes.length ? notes[j + 1].t : n.t + 2.4; n.end = +Math.min(next, n.t + 2.4).toFixed(3);
  const raw = []; for (let t = n.t + 0.04; t < n.end - 0.02; t += 0.01) raw.push(pitch(t)); if (!raw.length) { n.bend = [0]; return; }
  const st = raw[0], c = [0]; n.midi = 62 + Math.round(st / 100); /* (the start pitch from the same track as the bend) */ for (let i = 1; i < raw.length; i++) { let v = raw[i] - st, prev = c[i - 1]; v -= 1200 * Math.round((v - prev) / 1200); c.push(Math.abs(v) > 700 ? prev : v); }
  const med = c.map((_, i) => { const w = c.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b); return w[w.length >> 1]; });
  const b = [0, 0, 0, 0]; let y = 0; for (const v of med) { y += (+process.env.BS || 0.5) * (v - y); b.push(+y.toFixed(1)); } n.bend = b; if (Math.max(...b.map(Math.abs)) > 60) moved++; });
fs.writeFileSync(process.argv[5], JSON.stringify(notes)); console.log(moved, 'of', notes.length, 'notes bend');
