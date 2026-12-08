// node touch-melody.mjs [SEED] [SECS] > MELODY.json: touch tones in malkauns for app-render.mjs, as the app picks and
// bends them (a quarter bend from the raga's neighbour, 60% from above, shallower toward D5, none from D5 up: copies of
// audio.js values).
// Phrases of four notes cycle through the four quarters of the touch range (A2-D6), so every register is heard.
const seed = +(process.argv[2] || 4242), secs = +(process.argv[3] || 40);
let sd = seed; const rnd = () => ((sd = (sd * 1103515245 + 12345) % 2147483648) / 2147483648);
const ROOT = 62, STEPS = [0, 3, 5, 8, 10], ok = (m) => STEPS.includes((((m - ROOT) % 12) + 12) % 12);
const BEND = 0.25, DOWN = 0.6, TOP = 74, FULL = 67, HALF = 84;
const notes = [], pool = []; for (let m = 45; m <= 86; m++) if (ok(m)) pool.push(m);
let i = 0, t = 0.5;
while (t < secs) {
  if (notes.length % 4 === 0) { const q = [0, 2, 1, 3][(notes.length / 4) % 4]; i = Math.floor((q + rnd()) * pool.length / 4); }
  else i = Math.max(0, Math.min(pool.length - 1, i + Math.round((rnd() - 0.5) * 4)));
  const midi = pool[i], u = rnd(), down = rnd() < DOWN, pan = (rnd() - 0.5) * 0.8;
  let bend = 0;
  if (u < BEND && midi < TOP) { let k = 1; while (k <= 4 && !ok(midi + (down ? k : -k))) k++;
    const high = Math.min(1, Math.max(0, (midi - FULL) / (HALF - FULL))); if (k <= 4) bend = +((down ? k : -k) * (1 - 0.5 * high)).toFixed(3); }
  notes.push({ t: +t.toFixed(3), midi, vel: +(0.1 + 0.06 * (1 - (midi - 45) / 41)).toFixed(4), pan: +pan.toFixed(2), bend });
  t += 0.6 + rnd() * 1.2;
}
console.log(JSON.stringify(notes));
