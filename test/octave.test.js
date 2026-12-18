// Härterer synthetischer Test: schwacher/fehlender Grundton (wie Trichteraufnahme),
// starke 2. Harmonische, überlappende Töne, Rauschen. Zählt Oktavfehler.
const A = require('../web/analysis.js');
const sr = 44100;
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const notes = [];
for (let i = 0; i < 120; i++) notes.push(48 + Math.floor(((rnd() + 1) / 2) * 37)); // C3..C6
const spacing = 0.18, dur = notes.length * spacing + 1.5;
const x = new Float32Array(Math.round(sr * dur));
const truth = [];
notes.forEach((m, k) => {
  const t0 = 0.3 + k * spacing;
  truth.push({ t0, m });
  const f = 440 * Math.pow(2, (m - 69) / 12);
  // Banjo-artig: Grundton schwach, viele Obertöne, leichte Inharmonizität
  const amps = [0.15 + 0.3 * Math.abs(rnd()), 1, 0.7, 0.5, 0.45, 0.3, 0.25, 0.2, 0.15, 0.1];
  const s = Math.round(t0 * sr), L = Math.round(0.9 * sr);
  const ph = amps.map(() => Math.random() * 6.28);
  for (let i = 0; i < L && s + i < x.length; i++) {
    const t = i / sr; let v = 0;
    for (let h = 1; h <= amps.length; h++) {
      const fh = f * h * (1 + 0.0004 * h * h);
      if (fh > 5000) break;
      // Trichter: unter ~250 Hz stark gedämpft
      const hp = fh < 250 ? Math.pow(fh / 250, 2) : 1;
      v += amps[h - 1] * hp * Math.sin(2 * Math.PI * fh * t + ph[h - 1]) * Math.exp(-t * (4 + 1.5 * h));
    }
    x[s + i] += 0.25 * v * Math.min(1, i / 30);
  }
});
for (let i = 0; i < x.length; i++) { x[i] += 0.008 * rnd(); if (Math.abs(rnd()) > 0.99997) x[i] += 0.3 * rnd(); }
(async () => {
  const r = await A.analyze(x, sr, {});
  let ok = 0, oct = 0, other = 0, miss = 0;
  if (process.env.DBG) console.log(r.notes.length, r.notes.slice(0, 12).map((n) => n.t0.toFixed(3)).join(" "), truth.slice(0, 12).map((t) => t.t0.toFixed(3)).join(" "));
  for (const t of truth) {
    const n = r.notes.find((n) => Math.abs(n.t0 - t.t0) < 0.03);
    if (!n || n.key == null) { miss++; continue; }
    const d = n.key - t.m;
    if (d === 0) ok++; else if (d % 12 === 0) oct++; else other++;
  }
  console.log("als mehrstimmig markiert:", r.notes.filter((n) => n.poly).length);
  console.log(`richtig ${ok}, Oktavfehler ${oct}, andere Fehler ${other}, nicht gefunden ${miss} (von ${truth.length})`);
  if (process.argv[2] !== 'nofail' && (oct > truth.length * 0.05 || ok < truth.length * 0.85)) process.exit(1);
})();
