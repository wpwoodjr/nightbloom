// Long-term level per octave band (dB relative to the loudest band) of a WAV from T0 for SECS
import { readWav, mag } from './dsp.mjs';
const { sr, x } = readWav(process.argv[2]), T0 = +process.argv[3], secs = +process.argv[4], N = 8192, edges = [62, 125, 250, 500, 1000, 2000, 4000, 8000];
const e = new Array(edges.length - 1).fill(0);
for (let s = Math.round(T0 * sr); s + N < Math.round((T0 + secs) * sr); s += N / 2) { const m = mag(x, s, N); for (let k = 1; k < m.length; k++) { const f = k * sr / N; for (let b = 0; b < e.length; b++) if (f >= edges[b] && f < edges[b + 1]) e[b] += m[k] ** 2; } }
const top = Math.max(...e); console.log(process.argv[5].padEnd(10), e.map((v, b) => `${edges[b]}:${(10 * Math.log10(v / top)).toFixed(0)}`).join('  '));
