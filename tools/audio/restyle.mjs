// From notes-bend.json (fast-smoothed contours): note changes as semitone steps, then either instant (MODE=step),
// eased glides of GLIDE seconds (MODE=meend), or none (MODE=none)
import fs from 'node:fs';
const notes = JSON.parse(fs.readFileSync(process.argv[2])), mode = process.env.MODE, G = Math.round((+process.env.GLIDE || 0.15) / 0.01);
for (const n of notes) { if (mode === 'none') { n.bend = [0]; continue; }
  // semitone plateaus: a new step only once the pitch has stayed there 3 frames (30 ms)
  const q = n.bend.map((c) => 100 * Math.round(c / 100)), st = []; let cur = 0;
  for (let i = 0; i < q.length; i++) { if (q[i] !== cur && q.slice(i, i + 3).every((v) => v === q[i])) cur = q[i]; st.push(cur); }
  if (mode === 'step') { n.bend = st; continue; }
  const out = []; let from = 0, to = 0, k = G, v = 0;
  for (let i = 0; i < st.length; i++) { if (st[i] !== to) { from = v; to = st[i]; k = 0; } k = Math.min(G, k + 1); const u = k / G; v = from + (to - from) * u * u * (3 - 2 * u); out.push(+v.toFixed(1)); }
  n.bend = out; }
fs.writeFileSync(process.argv[3], JSON.stringify(notes));
console.log(mode, notes.filter((n) => n.bend.some((c) => Math.abs(c) >= 100)).length, 'notes change pitch');
