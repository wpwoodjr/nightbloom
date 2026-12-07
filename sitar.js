// A sitar note (malkauns), computed into a buffer: the plucked string with its
// jawari, gourd and vowel, and the sympathetic strings it sets ringing. Loaded
// by the page (audio.js computes a note here if it's needed before the worker
// has it) and as a Web Worker, which computes the key's notes in the
// background (about 40 ms each on a Pixel, too long for the main thread).
//
// Matched by ear and by measurement against a recording of Raga Malkauns on
// sitar (Sa on D, as ours), from the same analysis as the guitar's: overtone
// balance, decay per overtone, the brightness over each note, how the notes
// start, and the balance per octave. What it took:
//  - a string, not added sine overtones (those sounded electronic and metallic)
//  - the jawari as part of the string: the sitar's flat bridge, which the
//    string grazes as it swings. While the swing is up on the bridge, the
//    string is shorter (by up to JAW samples), so its own motion makes the
//    buzz, and it changes as the note decays: the bridge sits at a fixed
//    height (FIXED: mostly from the pluck's swing, not the recent one).
//    Flattening the swing in the loop instead drained the overtones in a
//    fraction of a second.
//  - run at 192 kHz: reading the loop at fractional positions softens the
//    highs every pass, and at the output rate the overtones died at once.
//    The loop barely damps (S 0.01): the recording's overtones fade almost as
//    slowly as the fundamental.
//  - the vowel (the owner: "more eeeooow"): a resonance falling from 2.6 kHz
//    after each pluck over ~0.45 s, like a voice's formant. Tied to the
//    note's own overtones it sounded less like a vowel. Ending at 700 Hz it
//    said "ow", at 400 "oo"; now 550, with a strong "aw" resonance at 800 Hz
//    (the owner: "more of an awe sound"). A sharp, strong sweep (Q 3, +12 dB)
//    sounded smooth and electronic: now broader and gentler (Q 1.8, +9 dB),
//    and each note's a little different.
//  - depth and balance, measured against the recording by half-octave band:
//    the gourd and lower mids (+10 dB at 100 Hz, +7 at 200, +5 at 300, +3 at
//    600) and cuts at 1.25 and 1.5 kHz (it was 5-10 dB too strong at 1-2 kHz:
//    honky, not raw). A broad cut at 1.1 kHz took the "aw" out with it.
//  - the pluck: a 10 ms swell (its onset ~3 dB under the note's body, as the
//    recording's; instant was a "pop", 18-30 ms lacked attack), and a light
//    click of the wire plectrum (bright noise for ~2 ms; the recording's
//    plucks have ~10 dB more treble at the onset, this adds ~4 of it)
//  - sympathetic strings (taraf): eleven strings tuned to the raga, D4-D6,
//    ringing ~2 s from the played string, at 0.6 of its level. Kept in their
//    own channel, so they ring on when the next note stops the string.
// Bends (meend) aren't computed here: audio.js glides the played buffer's
// pitch (its detune), which leaves the sympathetic strings where they are.
// Tuning measured within a cent from B♭2 to D6 (4 cents at D7).
(function () {
  const RATE = 24000; // (output rate; the string runs at 8x this)
  const TARAF = [62, 65, 67, 70, 72, 74, 77, 79, 82, 84, 86]; // (Malkauns, D4-D6)
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // [string, taraf]: Float32Arrays at RATE, the string's peak at 1
  function sitarNote(midi) {
    const os = 8, sr = RATE * os, f = mtof(midi), len = Math.round(2.5 * sr);
    const y = new Float32Array(len);
    // Loop delay: one period minus the damping filter's delay (the cubic
    // read's own delay is nil). Low strings ring a little longer.
    const S = 0.01, w = 2 * Math.PI * f / sr;
    const D0 = sr / f - Math.atan2(S * Math.sin(w), 1 - S + S * Math.cos(w)) / w;
    const T60 = 2.2 + 1.2 * Math.pow(0.5, (midi - 62) / 12), rho = Math.pow(10, -3 / (T60 * f));
    // The pluck: one period of softened noise, minus a copy delayed by a fifth
    // of it (plucked a fifth of the way along)
    const P = Math.ceil(sr / f), ex = new Float32Array(P);
    for (let n = 0, l = 0; n < P; n++) { l += 0.16 * ((Math.random() * 2 - 1) - l); ex[n] = l; }
    const q = Math.max(1, Math.round(P * 0.2));
    for (let n = P - 1; n >= q; n--) ex[n] -= ex[n - q];
    const JAW = 9, JAW_AT = 0.3, FIXED = 0.9, fall = Math.exp(-1 / (2 * P));
    const cr = (u, a, b, c, e) => b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - e + u * (3 * (b - c) + e - a)));
    let env = 1e-9, peak0 = 0, last = 0;
    for (let n = 0; n < len; n++) {
      env = Math.max(env * fall, Math.abs(last));
      if (n < 2 * P) peak0 = Math.max(peak0, env);
      const ref = env * (1 - FIXED) + peak0 * FIXED;
      const over = Math.min(1, Math.max(0, last / ref - JAW_AT) / (1 - JAW_AT)); // (0..1: up on the bridge)
      const x = n - (D0 - JAW * over), i = Math.floor(x), u = x - i;
      const ym2 = i >= 2 ? y[i - 2] : 0, ym1 = i >= 1 ? y[i - 1] : 0, y0 = i >= 0 ? y[i] : 0, y1 = y[i + 1] || 0, y2 = y[i + 2] || 0;
      last = y[n] = (n < P ? ex[n] : 0) + rho * ((1 - S) * cr(u, ym1, y0, y1, y2) + S * cr(u, ym2, ym1, y0, y1));
    }
    // In place on x at rate r: peaking (dB) or lowpass (lp) biquad
    const bq = (x, r, f0, Q, dB, lp) => {
      const A = Math.pow(10, dB / 40), w = 2 * Math.PI * f0 / r, al = Math.sin(w) / (2 * Q), c = Math.cos(w);
      const [b0, b1, b2, a0, a1, a2] = lp ? [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al]
        : [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A];
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; x[i] = v; }
    };
    { // the vowel: +9 dB, Q 1.8, from 2.6 kHz down to 550 Hz in ~0.45 s, each
      // note's a little different (±20% in its start, end and pace)
      const vary = () => 0.8 + 0.4 * Math.random(), from = 2600 * vary(), to = 550 * vary(), tau = 0.45 * vary();
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0 = 1, b1 = 0, b2 = 0, a2 = 0;
      for (let i = 0; i < len; i++) {
        if (i % 64 === 0) {
          const fr = to + (from - to) * Math.exp(-i / sr / tau), A = Math.pow(10, 9 / 40), w = 2 * Math.PI * fr / sr;
          const al = Math.sin(w) / 3.6, a0 = 1 + al / A;
          b0 = (1 + al * A) / a0; b1 = -2 * Math.cos(w) / a0; b2 = (1 - al * A) / a0; a2 = (1 - al / A) / a0;
        }
        const v = b0 * y[i] + b1 * x1 + b2 * x2 - b1 * y1 - a2 * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; y[i] = v;
      }
    }
    // Rolling off from 1.5x the note (the recording's overtones fall ~12 dB an
    // octave), above 5 kHz, and before taking every 8th sample
    bq(y, sr, 1.5 * f, 0.5, 0, true); bq(y, sr, 5000, 0.6, 0, true); bq(y, sr, 0.45 * RATE, 0.7, 0, true);
    const L = Math.floor(len / os), s = new Float32Array(L);
    for (let i = 0; i < L; i++) s[i] = y[i * os];
    // The gourd and the "aw": body at 100-600 Hz, a strong resonance at 800 Hz,
    // and the honky 1.25-1.5 kHz cut (a broad cut at 1.1 kHz also took out the
    // "aw"). (At the output rate: all below 2 kHz, and 8x cheaper.)
    for (const [f0, dB, Q] of [[100, 10, 0.9], [200, 7, 1.1], [300, 5, 1], [600, 3, 1], [800, 12, 1.4], [1250, -9, 1.2], [1500, -7, 1.2]]) bq(s, RATE, f0, Q, dB);
    const A = Math.round(0.01 * RATE);
    for (let i = 0; i < A; i++) s[i] *= Math.pow(Math.sin(0.5 * Math.PI * i / A), 2);
    let pk = 0; for (let i = 0; i < L; i++) pk = Math.max(pk, Math.abs(s[i]));
    { // the plectrum's click (a wire mizrab): noise through a resonance at 4 kHz
      // (Q 1.5), decaying in ~2 ms, at the note's peak level
      const w = 2 * Math.PI * 4000 / RATE, al = Math.sin(w) / 3, cs = Math.cos(w), a0 = 1 + al;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < Math.round(0.03 * RATE); i++) {
        const x = (Math.random() * 2 - 1) * Math.exp(-i / RATE / 0.002);
        const v = (al * x - al * x2 + 2 * cs * y1 - (1 - al) * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = v;
        s[i] += pk * v;
      }
    }
    const fade = Math.round(0.2 * RATE);
    for (let i = 0; i < L; i++) s[i] = s[i] / pk * (i > L - fade ? (L - i) / fade : 1);
    // Sympathetic strings: a comb per string (one period of delay, a gentle
    // lowpass in the loop), fed by the played string, ringing ~2 s
    const T = new Float32Array(L + Math.round(0.5 * RATE)), buf = new Float32Array(T.length);
    for (const m of TARAF) {
      const d = RATE / mtof(m), g = Math.pow(10, -3 * d / RATE / 2);
      let lp = 0; buf.fill(0);
      for (let i = 0; i < T.length; i++) {
        const k = i - d, j = Math.floor(k), u = k - j, past = j >= 0 ? buf[j] * (1 - u) + buf[j + 1] * u : 0;
        lp += 0.6 * (past - lp);
        buf[i] = 0.02 * (i < L ? s[i] : 0) + g * lp;
        T[i] += buf[i];
      }
    }
    let a = 0, b = 0;
    for (let i = 0; i < L; i++) a += s[i] * s[i];
    for (let i = 0; i < T.length; i++) b += T[i] * T[i];
    const k = 0.6 * Math.sqrt(a / b), tf = Math.round(0.4 * RATE);
    for (let i = 0; i < T.length; i++) T[i] *= k * (i > T.length - tf ? (T.length - i) / tf : 1);
    return [s, T];
  }
  self.sitarNote = sitarNote;
  self.SITAR_RATE = RATE;

  // As a worker: compute each note asked for and send it back
  if (typeof document === 'undefined' && typeof importScripts === 'function') {
    self.onmessage = (e) => {
      const [s, T] = sitarNote(e.data);
      self.postMessage({ midi: e.data, s, T }, [s.buffer, T.buffer]);
    };
  }
})();
