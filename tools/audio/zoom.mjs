// node zoom.mjs WAV OUT.png T0(file s) T1 FLO FHI [noteRows: midi list, comma] : log-frequency spectrogram, 5 ms columns; grey lines every 0.5 s (white each 5 s); blue rows at the given MIDI notes
import { readWav, mag } from './dsp.mjs'; import { writePng } from './png.mjs';
const [f, out, t0, t1, flo, fhi, rows = ''] = process.argv.slice(2); const { sr, x } = readWav(f);
const N = 4096, hop = Math.round(sr * 0.01), a = Math.round(t0 * sr), W = Math.floor((t1 * sr - a) / hop), H = 520, img = Buffer.alloc(W * H * 3), fl = Math.log(+flo), fh = Math.log(+fhi);
for (let c = 0; c < W; c++) { const m = mag(x, a + c * hop - N / 2, N); for (let r = 0; r < H; r++) { const fr = Math.exp(fh - (fh - fl) * r / (H - 1)), kf = fr * N / sr, k = Math.floor(kf), u = kf - k, v0 = m[k] * (1 - u) + m[k + 1] * u;
  const v = Math.max(0, Math.min(1, (20 * Math.log10(v0 + 1e-9) + 10) / 55)), o = (r * W + c) * 3; img[o] = Math.min(255, v * 2 * 255); img[o + 1] = Math.max(0, v * 2 - 1) * 255; } }
for (const mi of rows.split(',').filter(Boolean).map(Number)) { const fq = 440 * 2 ** ((mi - 69) / 12), r = Math.round((fh - Math.log(fq)) / (fh - fl) * (H - 1)); if (r >= 0 && r < H) for (let c = 0; c < W; c += 3) img[(r * W + c) * 3 + 2] = 255; }
for (let c = 1; c < W; c++) { const t = (c * hop) / sr, tp = ((c - 1) * hop) / sr; if (Math.floor(t * 2) !== Math.floor(tp * 2)) for (let r = 0; r < H; r += 2) { const o = (r * W + c) * 3; img[o] = img[o + 1] = img[o + 2] = Math.floor(t / 5) !== Math.floor(tp / 5) ? 230 : 90; } }
writePng(out, W, H, img); console.log(out, W, 'x', H);
