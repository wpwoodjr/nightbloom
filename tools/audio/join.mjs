// A comparison WAV: a recording's excerpt, then our renders, each at the same RMS, 1.5 s apart (48 kHz stereo).
//   node join.mjs OUT.wav REC.wav T0 SECS PART...
// REC.wav: a capture (any rate, mono), from T0 (seconds into the file) for SECS; '-' for none. Each PART is a Float32 file
// at 48 kHz: mono (a track from sitar-track.mjs), or stereo interleaved if its name ends in ":st" (from render.mjs),
// played for SECS plus 3 s of tail.
import fs from 'node:fs'; import { readWav } from './dsp.mjs';
const [out, rec, T0, secs, ...files] = process.argv.slice(2), sr = 48000, n = Math.round(secs * sr), tail = 3 * sr, gap = Math.round(1.5 * sr);
// (REC '-': no recording, just the parts)
const led = new Float32Array(n);
if (rec !== '-') { const { sr: rsr, x } = readWav(rec); for (let i = 0; i < n; i++) { const p = T0 * rsr + i * rsr / sr, k = Math.floor(p), u = p - k; led[i] = (x[k] || 0) * (1 - u) + (x[k + 1] || 0) * u; } }
const rms = (a, m) => { let s = 0; for (let i = 0; i < m; i++) s += a[i] * a[i]; return Math.sqrt(s / m); };
const part = ([L, R], len) => { len = Math.min(len, L.length); const g = 0.1 / rms(L, Math.min(n, L.length)), f = Math.round(0.4 * sr), oL = new Float32Array(len), oR = new Float32Array(len);
  for (let i = 0; i < len; i++) { const e = i > len - f ? (len - i) / f : 1; oL[i] = L[i] * g * e; oR[i] = R[i] * g * e; } return [oL, oR]; };
const load = (spec) => { const st = spec.endsWith(':st'), w = new Float32Array(fs.readFileSync(st ? spec.slice(0, -3) : spec).buffer.slice(0));
  if (!st) return [w, w]; const L = new Float32Array(w.length / 2), R = new Float32Array(w.length / 2); for (let i = 0; i < L.length; i++) { L[i] = w[2 * i]; R[i] = w[2 * i + 1]; } return [L, R]; };
const parts = [...(rec !== '-' ? [part([led, led], n)] : []), ...files.map((f) => part(load(f), n + tail))];
let pk = 0; for (const [L, R] of parts) for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
const k = Math.min(1, 0.95 / pk), total = parts.reduce((s, [L]) => s + L.length + gap, 0), pcm = Buffer.alloc(total * 4); let o = 0; const at = [];
for (const [L, R] of parts) { at.push((o / 4 / sr).toFixed(1)); for (let i = 0; i < L.length; i++) { pcm.writeInt16LE(Math.round(L[i] * k * 32767), o); pcm.writeInt16LE(Math.round(R[i] * k * 32767), o + 2); o += 4; } o += gap * 4; }
const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
fs.writeFileSync(out, Buffer.concat([h, pcm])); console.log('parts at', at.join(', '), 's; total', (total / sr).toFixed(1), 's');
