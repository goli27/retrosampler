// Synthetischer Test: gezupfte Töne (Karplus-Strong) + Rauschen + Knistern
const A = require('../web/analysis.js');
const sr = 44100;
const melody = [52, 55, 57, 59, 62, 64, 67, 69, 64, 60, 57, 48, 72, 76, 71];
const dur = 0.35 * melody.length + 1;
const x = new Float32Array(Math.round(sr * dur));
let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const truth = [];
melody.forEach((m, k) => {
  const t0 = 0.3 + k * 0.35 + (k % 3) * 0.01;
  truth.push({ t0, m });
  const f = 440 * Math.pow(2, (m - 69) / 12), P = Math.round(sr / f);
  const buf = new Float32Array(P); for (let i = 0; i < P; i++) buf[i] = rnd() * 0.5;
  const s = Math.round(t0 * sr);
  for (let i = 0, p = 0; i < sr * 0.8 && s + i < x.length; i++, p = (p + 1) % P) {
    const nx = (p + 1) % P; const v = buf[p];
    buf[p] = 0.996 * 0.5 * (buf[p] + buf[nx]);
    x[s + i] += v;
  }
});
for (let i = 0; i < x.length; i++) { x[i] += 0.01 * rnd(); if (Math.abs(rnd()) > 0.99995) x[i] += 0.3 * rnd(); }
(async () => {
  const r = await A.analyze(x, sr, {});
  let ok = 0;
  for (const t of truth) {
    const n = r.notes.find((n) => Math.abs(n.t0 - t.t0) < 0.03);
    const good = n && n.key === t.m;
    if (good) ok++;
    console.log(t.m, t.t0.toFixed(3), n ? `${n.t0.toFixed(3)} key=${n.key} midi=${n.midi.toFixed(2)} conf=${n.conf.toFixed(2)}` : 'MISSING', good ? '' : '  <-- FEHLER');
  }
  console.log(`erkannte Einsätze: ${r.notes.length}, korrekt: ${ok}/${truth.length}`);
  if (ok < truth.length - 1) process.exit(1);
})();
