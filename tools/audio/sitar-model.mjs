// A sitar as a plucked string (Karplus-Strong, tuned like nightbloom's guitar) with a jawari: a one-sided
// bridge in the loop that flattens the string's swing on one side each time round, so the string itself
// buzzes as it rings. Then a gourd body and a gentle roll-off.
export const P = { sr: 48000, dur: 2.5, S: 0.01, A: 1.6, B: 1.2, ex: 0.6, pos: 0.12, jaw: 1.5, jawAt: 0.5, body: [[150, 4, 1.2], [420, 3, 1.5]], lp: 5000, lpRel: 1.5 };
function biquad(x, sr, type, f0, Q, dB = 0) { const A = 10 ** (dB / 40), w = 2 * Math.PI * f0 / sr, al = Math.sin(w) / (2 * Q), c = Math.cos(w); let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; } else { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; } return y; }
export function sitar(midi, p = P) {
  // (run the string at os x the rate: re-reading it at fractional positions every pass softened the highs
  // hundreds of times a second, and the overtones died in a fraction of a second)
  const os = p.os || 4, sr = p.sr * os, f = 440 * 2 ** ((midi - 69) / 12), len = Math.round(p.dur * sr); let y = new Float32Array(len);
  const w = 2 * Math.PI * f / sr, S = p.S; // (the loop's damping, (1 - S)·now + S·before: nearly none, since the recording's overtones fade almost as slowly as its fundamental; the guitar's formula, at this rate, hit its limit: a plain average, which killed the highs)
  const pdF = Math.atan2(S * Math.sin(w), 1 - S + S * Math.cos(w)) / w, N = Math.floor(sr / f - pdF - 0.1), want = sr / f - pdF - N;
  const pdAP = (c) => -Math.atan2(-(1 - c * c) * Math.sin(w), 2 * c + (1 + c * c) * Math.cos(w)) / w; let lo = -0.99, hi = 0.99, C = 0;
  for (let i = 0; i < 40; i++) { C = (lo + hi) / 2; if (pdAP(C) > want) lo = C; else hi = C; }
  const T60 = p.A + p.B * 0.5 ** ((midi - 62) / 12), rho = 10 ** (-3 / (T60 * f));
  const Pn = Math.ceil(sr / f), ex = new Float32Array(Pn); for (let n = 0, l = 0; n < Pn; n++) { l += p.ex * ((Math.random() * 2 - 1) - l); ex[n] = l; }
  const q = Math.max(1, Math.round(Pn * p.pos)); for (let n = Pn - 1; n >= q; n--) ex[n] -= ex[n - q];
  // Jawari: the string's length shortens while its swing is up on the flat bridge (by up to `jaw` samples,
  // as the swing rises above `jawAt` of its recent peak): its own motion modulates its timing, which
  // makes the buzz without draining energy (flattening the swing in the loop killed the overtones in
  // a fraction of a second). Read with cubic interpolation (the all-pass can't vary).
  const at = (i) => (i >= 0 ? y[i] : 0), fall = Math.exp(-1 / (2 * Pn)); let env = 1e-9;
  const D0 = sr / f - pdF; // loop delay for the pitch
  const read = (n, d) => { const x = n - d, i = Math.floor(x), u = x - i, ym1 = at(i - 1), y0 = at(i), y1 = at(i + 1), y2 = at(i + 2);
    return y0 + 0.5 * u * (y1 - ym1 + u * (2 * ym1 - 5 * y0 + 4 * y1 - y2 + u * (3 * (y0 - y1) + y2 - ym1))); }; // (Catmull-Rom)
  let last = 0, peak0 = 0;
  for (let n = 0; n < len; n++) {
    env = Math.max(env * fall, Math.abs(last)); if (n < 2 * Pn) peak0 = Math.max(peak0, env);
    // the bridge: relative to the recent swing (p.fixed 0), or at a fixed height from the pluck's swing
    // (p.fixed 1), so the contact changes as the note decays and the buzz moves through it
    const ref = p.fixed ? Math.max(env, 1e-9) * (1 - p.fixed) + peak0 * p.fixed : env;
    const over = Math.min(1, Math.max(0, last / ref - p.jawAt) / (1 - p.jawAt)); // 0..1 while the swing is up on the bridge
    // bends (meend): p.bend holds cents every 10 ms from the pluck, followed smoothly
    let D = D0; if (p.bend) { const k = n / sr / 0.01, i = Math.min(p.bend.length - 1, Math.floor(k)), u = Math.min(1, k - i), c = i + 1 < p.bend.length ? p.bend[i] * (1 - u) + p.bend[i + 1] * u : p.bend[i]; D = D0 * 2 ** (-c / 1200); }
    const d = D - p.jaw * over;
    const v = (1 - S) * read(n, d) + S * read(n, d + 1);
    const z = (n < Pn ? ex[n] : 0) + rho * v;
    y[n] = z; last = z; }
  for (const [f0, dB, Q] of p.body) y = biquad(y, sr, 'peaking', f0, Q, dB);
  // The "wah": a resonant peak sweeping up through the overtones after the pluck (from wah.from to
  // wah.peak times the note over wah.up seconds), then settling back to wah.settle (time constant wah.tau)
  // (wah.vary: each note's sweep a little different: its start, end and pace up to ±vary)
  if (p.wah) { const W0 = p.wah, rv = () => 1 + (W0.vary || 0) * (2 * Math.random() - 1), k0 = rv(),
      W = { ...W0, from: W0.from * k0, peak: W0.peak * k0, settle: W0.settle * rv(), tau: W0.tau * rv() }, o = new Float32Array(len); let x1 = 0, x2 = 0, y1 = 0, y2 = 0, c = null;
    for (let i = 0; i < len; i++) { if (i % 64 === 0) { const t = i / sr, u = Math.min(1, t / W.up), e = u * u * (3 - 2 * u);
        const r = t < W.up ? W.from + (W.peak - W.from) * e : W.settle + (W.peak - W.settle) * Math.exp(-(t - W.up) / W.tau);
        const A = 10 ** (W.gain / 40), w = 2 * Math.PI * Math.min(W.hz ? r : r * f, 0.4 * p.sr) / sr, al = Math.sin(w) / (2 * W.q), cs = Math.cos(w), a0 = 1 + al / A;
        c = [(1 + al * A) / a0, -2 * cs / a0, (1 - al * A) / a0, -2 * cs / a0, (1 - al / A) / a0]; }
      const v = c[0] * y[i] + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v; }
    y = o; }
  // Formants (vowels): peaking filters gliding from `from` to `to` Hz with time constant `tau` s
  // (`gain` dB, `q`), e.g. ee -> oo: one fixed low (~320 Hz) and one from ~2.4 kHz to ~850 Hz
  for (const F of p.formants || []) { const o = new Float32Array(len); let x1 = 0, x2 = 0, y1 = 0, y2 = 0, c = null;
    for (let i = 0; i < len; i++) { if (i % 64 === 0) { const fr = F.to + (F.from - F.to) * Math.exp(-i / sr / (F.tau || 1e9));
        const A = 10 ** (F.gain / 40), w = 2 * Math.PI * Math.min(fr, 0.4 * p.sr) / sr, al = Math.sin(w) / (2 * F.q), cs = Math.cos(w), a0 = 1 + al / A;
        c = [(1 + al * A) / a0, -2 * cs / a0, (1 - al * A) / a0, (1 - al / A) / a0]; }
      const v = c[0] * y[i] + c[1] * x1 + c[2] * x2 - c[1] * y1 - c[3] * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v; }
    y = o; }
  // Rounding: a lowpass closing from close.from to close.to Hz (time constant close.tau s)
  if (p.close) { const C = p.close, o = new Float32Array(len); let x1 = 0, x2 = 0, y1 = 0, y2 = 0, c = null;
    for (let i = 0; i < len; i++) { if (i % 64 === 0) { const fr = C.to + (C.from - C.to) * Math.exp(-i / sr / C.tau), w = 2 * Math.PI * Math.min(fr, 0.4 * p.sr) / sr, al = Math.sin(w) / (2 * 0.7), cs = Math.cos(w), a0 = 1 + al;
        c = [(1 - cs) / 2 / a0, (1 - cs) / a0, (1 - cs) / 2 / a0, -2 * cs / a0, (1 - al) / a0]; }
      const v = c[0] * y[i] + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v; }
    y = o; }
  // tone: rolling off ~12 dB an octave from lpRel x the note (the recording's overtones fall about that fast), and above lp
  y = biquad(y, sr, 'lowpass', p.lpRel * f, 0.5);
  y = biquad(biquad(y, sr, 'lowpass', Math.min(p.lp, 0.45 * p.sr), 0.6), sr, 'lowpass', 0.45 * p.sr, 0.7);
  { const o = new Float32Array(Math.floor(len / os)); for (let i = 0; i < o.length; i++) o[i] = y[i * os]; y = o; }
  // a softer pluck: fade in over p.attack seconds (sin²)
  if (p.attack) { const A = Math.round(p.attack * p.sr); for (let i = 0; i < A && i < y.length; i++) y[i] *= Math.sin(0.5 * Math.PI * i / A) ** 2; }
  let pk = 0; for (const v of y) pk = Math.max(pk, Math.abs(v)); const fade = Math.round(0.2 * p.sr), L2 = y.length;
  // The plectrum's click (a wire mizrab): noise through a resonance at click.hz (Q 1.5), decaying with time
  // constant click.ms, at click.level of the note's peak (added after the attack's swell, so it isn't faded)
  if (p.click) { const C = p.click, w = 2 * Math.PI * (C.hz || 4000) / p.sr, al = Math.sin(w) / 3, cs = Math.cos(w), a0 = 1 + al;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < Math.round(0.03 * p.sr); i++) { const x = (Math.random() * 2 - 1) * Math.exp(-i / p.sr / (C.ms / 1000));
      const v = (al * x - al * x2 + 2 * cs * y1 - (1 - al) * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = v; y[i] += C.level * pk * v; } }
  for (let i = 0; i < L2; i++) y[i] = y[i] / pk * (i > L2 - fade ? (L2 - i) / fade : 1);
  return y; }
