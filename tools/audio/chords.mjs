// Chord estimate: chroma (pitch classes, A440) every 0.25 s from peaks 80-1600 Hz, plus a bass chroma (60-260 Hz);
// templates: major, minor, dominant 7th on 12 roots; Viterbi with a change penalty; then segments.
import { readWav, mag } from './dsp.mjs';
const [file, t0s, from, to] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4]), Number(process.argv[5])];
const { sr, x } = readWav(file), N = 8192, hopS = 0.25, NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const frames = [];
for (let t = from; t < to; t += hopS) { const s = Math.round((t - t0s) * sr) - N / 2, m = mag(x, s, N), ch = new Float64Array(12), bass = new Float64Array(12);
  for (let k = 3; k < m.length - 1; k++) { const f = k * sr / N; if (f < 60 || f > 1600) continue; if (!(m[k] > m[k - 1] && m[k] >= m[k + 1])) continue;
    const pc = ((Math.round(12 * Math.log2(f / 440)) + 9) % 12 + 12) % 12, w = Math.sqrt(m[k]); if (f >= 80) ch[pc] += w; if (f < 260) bass[pc] += w; }
  const n1 = Math.hypot(...ch) || 1, n2 = Math.hypot(...bass) || 1; frames.push({ t, ch: ch.map((v) => v / n1), bass: bass.map((v) => v / n2) }); }
const kinds = [['', [0, 4, 7]], ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]]];
const chords = []; for (let r = 0; r < 12; r++) for (const [suf, iv] of kinds) { const v = new Float64Array(12); iv.forEach((i, j) => v[(r + i) % 12] = j === 0 ? 1.2 : j === 3 ? 0.7 : 1); const n = Math.hypot(...v); chords.push({ name: NAMES[r] + suf, root: r, v: v.map((a) => a / n), seven: suf === '7' }); }
const score = (fr, c) => { let s = 0; for (let i = 0; i < 12; i++) s += fr.ch[i] * c.v[i]; return s + 0.25 * fr.bass[c.root] - (c.seven ? 0.03 : 0); };
// Viterbi
const P = 0.35, T = frames.length, C = chords.length; let prev = chords.map((c) => score(frames[0], c)); const back = [];
for (let i = 1; i < T; i++) { const best = Math.max(...prev), bi = prev.indexOf(best), cur = new Float64Array(C), b = new Int32Array(C);
  for (let c = 0; c < C; c++) { const stay = prev[c], sw = best - P; if (stay >= sw) { cur[c] = stay; b[c] = c; } else { cur[c] = sw; b[c] = bi; } cur[c] += score(frames[i], chords[c]); }
  back.push(b); prev = cur; }
const path = new Int32Array(T); path[T - 1] = prev.indexOf(Math.max(...prev)); for (let i = T - 1; i > 0; i--) path[i - 1] = back[i - 1][path[i]];
const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const segs = []; for (let i = 0; i < T; i++) { const c = chords[path[i]].name; if (segs.length && segs[segs.length - 1].c === c) segs[segs.length - 1].end = frames[i].t + hopS; else segs.push({ c, start: frames[i].t, end: frames[i].t + hopS }); }
console.log(segs.map((s) => `${fmt(s.start)}  ${s.c.padEnd(4)} ${(s.end - s.start).toFixed(1)} s`).join('\n'));
const tot = {}; for (const s of segs) tot[s.c] = (tot[s.c] || 0) + s.end - s.start; console.log('\ntime per chord:', Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([c, d]) => `${c} ${d.toFixed(0)}s`).join(', '));
// overall pitch-class profile (for the key)
const prof = new Float64Array(12); for (const f of frames) for (let i = 0; i < 12; i++) prof[i] += f.ch[i]; const pm = Math.max(...prof);
console.log('pitch classes (overall):', [...prof].map((v, i) => `${NAMES[i]} ${(v / pm * 100).toFixed(0)}`).join('  '));
// average chroma within each chord label (relative to its max), to check sevenths
const by = {}; for (let i = 0; i < T; i++) { const c = chords[path[i]].name; (by[c] ||= { n: 0, v: new Float64Array(12), b: new Float64Array(12) }); by[c].n++; for (let k = 0; k < 12; k++) { by[c].v[k] += frames[i].ch[k]; by[c].b[k] += frames[i].bass[k]; } }
for (const [c, o] of Object.entries(by)) { if (o.n < 20) continue; const m = Math.max(...o.v), mb = Math.max(...o.b); console.log(`${c.padEnd(4)} all: ` + [...o.v].map((v, i) => `${NAMES[i]} ${(v / m * 100).toFixed(0)}`).join(' ')); console.log(`     bass: ` + [...o.b].map((v, i) => `${NAMES[i]} ${(v / mb * 100).toFixed(0)}`).join(' ')); }
