// Onset vs body (first 15 ms vs 40-140 ms) and brightness of sitar touch tones, with and without the touch tone's sine an octave below
globalThis.self = globalThis; await import(new URL('../../sitar.js', import.meta.url));
const R = SITAR_RATE, mtof = (m) => 440 * 2 ** ((m - 69) / 12), vel = 0.13;
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] ** 2; return Math.sqrt(s / (b - a)); };
for (const m of [46, 50, 55, 62, 67, 74]) { const res = []; for (let r = 0; r < 4; r++) { const [s] = sitarNote(m), n = Math.round(0.6 * R), y = new Float32Array(n), z = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = i / R; y[i] = vel * 1.2 * s[i];
    const g = t < 0.08 ? 0.0001 * Math.pow(vel * 0.6 / 0.0001, t / 0.08) : vel * 0.6 * Math.pow(0.0001 / (vel * 0.6), (t - 0.08) / 2.42); z[i] = y[i] + g * Math.sin(2 * Math.PI * mtof(m - 12) * t); }
  const on = (x) => 20 * Math.log10(rms(x, 0, 0.015 * R) / rms(x, 0.04 * R, 0.14 * R)); res.push([on(y), on(z), 20 * Math.log10(rms(z, 0, 0.3 * R) / rms(y, 0, 0.3 * R))]); }
  const av = (k) => (res.reduce((a, v) => a + v[k], 0) / res.length).toFixed(1);
  console.log('midi', m, '  onset vs body: sitar', av(0), 'dB, with the sine', av(1), 'dB;  the sine adds', av(2), 'dB to the note'); }
