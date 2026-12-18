/*
 * RetroSampler – Analyse
 * Findet Toneinsätze (Spectral Flux), bestimmt pro Ton die Tonhöhe (YIN)
 * und liefert eine Liste von Snippet-Kandidaten. Reines JS, keine Abhängigkeiten,
 * läuft im Browser und in Node (für Tests).
 */
(function (root) {
  'use strict';

  const TARGET_SR = 11025;

  function mixToMono(channels) {
    if (channels.length === 1) return channels[0];
    const n = channels[0].length;
    const out = new Float32Array(n);
    for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i];
    const g = 1 / channels.length;
    for (let i = 0; i < n; i++) out[i] *= g;
    return out;
  }

  // Tiefpass (gefensterter Sinc) + Dezimierung um ganzzahligen Faktor
  function downsample(x, sr) {
    const D = Math.max(1, Math.floor(sr / TARGET_SR));
    if (D === 1) return { y: x, srA: sr, D };
    const taps = 63, M = (taps - 1) / 2, fc = 0.45 / D;
    const h = new Float32Array(taps);
    let sum = 0;
    for (let i = 0; i < taps; i++) {
      const k = i - M;
      const sinc = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k);
      const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1));
      h[i] = sinc * w; sum += h[i];
    }
    for (let i = 0; i < taps; i++) h[i] /= sum;
    const n = Math.floor(x.length / D);
    const y = new Float32Array(n);
    for (let o = 0; o < n; o++) {
      const c = o * D;
      let acc = 0;
      const lo = Math.max(0, c - M), hi = Math.min(x.length - 1, c + M);
      for (let j = lo; j <= hi; j++) acc += x[j] * h[j - c + M];
      y[o] = acc;
    }
    return { y, srA: sr / D, D };
  }

  // In-place radix-2 FFT
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }

  function spectralFlux(y, srA, N = 512, hop = 64) {
    const frames = Math.max(0, Math.floor((y.length - N) / hop));
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    const re = new Float32Array(N), im = new Float32Array(N);
    let prev = new Float32Array(N / 2), cur = new Float32Array(N / 2);
    const flux = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      const s = f * hop;
      for (let i = 0; i < N; i++) { re[i] = y[s + i] * win[i]; im[i] = 0; }
      fft(re, im);
      let acc = 0;
      for (let k = 1; k < N / 2; k++) {
        const m = Math.log(1 + 100 * Math.hypot(re[k], im[k]));
        cur[k] = m;
        const d = m - prev[k];
        if (d > 0) acc += d;
      }
      flux[f] = acc;
      const t = prev; prev = cur; cur = t;
    }
    return { flux, hop, N, frameRate: srA / hop };
  }

  function pickOnsets(fluxObj, srA, sensitivity = 1.0) {
    const { flux, hop, N } = fluxObj;
    const n = flux.length;
    if (!n) return [];
    let mean = 0; for (let i = 0; i < n; i++) mean += flux[i]; mean /= n;
    const w = Math.round((0.15 * srA) / hop);
    const minGap = Math.round((0.06 * srA) / hop);
    const delta = (0.55 / sensitivity) * mean;
    const onsets = [];
    let last = -1e9;
    const buf = [];
    for (let i = 0; i < n; i++) {
      const lo = Math.max(0, i - w), hi = Math.min(n - 1, i + w);
      let isMax = true;
      for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) if (flux[j] > flux[i]) { isMax = false; break; }
      if (!isMax) continue;
      buf.length = 0;
      for (let j = lo; j <= hi; j++) buf.push(flux[j]);
      buf.sort((a, b) => a - b);
      const med = buf[buf.length >> 1];
      if (flux[i] > med + delta && i - last >= minGap) {
        // Nachzügler kurz nach einem starken Einsatz (Anschlagsgeräusch) ignorieren
        if (i - last < 2 * minGap && flux[i] < 0.5 * flux[last]) continue;
        onsets.push((i * hop + N) / srA);
        last = i;
      }
    }
    return onsets;
  }

  // Einsatz auf volle Abtastrate verfeinern (Hüllkurvenanstieg)
  function refineOnset(x, sr, t) {
    const a = Math.max(0, Math.floor((t - 0.05) * sr)), b = Math.min(x.length, Math.floor((t + 0.04) * sr));
    if (b - a < 16) return t;
    const k = Math.max(1, Math.round(0.004 * sr));
    const env = new Float32Array(b - a);
    let acc = 0;
    for (let i = a; i < b; i++) {
      acc += Math.abs(x[i]);
      if (i - k >= a) acc -= Math.abs(x[i - k]);
      env[i - a] = acc / k;
    }
    let pk = 0, pi = 0;
    for (let i = 0; i < env.length; i++) if (env[i] > pk) { pk = env[i]; pi = i; }
    let mn = pk;
    // Minimum nur kurz vor dem Maximum suchen (sonst zählt das Tal des Vorgängers)
    for (let i = Math.max(0, pi - Math.round(0.03 * sr)); i <= pi; i++) if (env[i] < mn) mn = env[i];
    // vom Maximum rückwärts bis zum Anstiegsbeginn
    const thr = mn + 0.2 * (pk - mn);
    for (let i = pi; i > 0; i--) if (env[i] < thr) return (a + i - k) / sr;
    // kein klarer Anstieg (Vorgänger klingt laut weiter): steilste Stelle nehmen
    let bi = pi, bs = -Infinity;
    for (let i = k; i <= pi; i++) { const d = env[i] - env[i - k]; if (d > bs) { bs = d; bi = i; } }
    return (a + bi - k) / sr;
    return t;
  }

  // YIN auf dem dezimierten Signal
  function yin(y, start, srA, W, tauMax, thr) {
    const tauMin = Math.max(2, Math.floor(srA / 1800));
    if (start < 0 || start + W + tauMax >= y.length) return null;
    const d = new Float32Array(tauMax + 1);
    let energy = 0;
    for (let j = 0; j < W; j++) energy += y[start + j] * y[start + j];
    if (energy / W < 1e-8) return null;
    for (let tau = 1; tau <= tauMax; tau++) {
      let s = 0;
      for (let j = 0; j < W; j++) { const df = y[start + j] - y[start + j + tau]; s += df * df; }
      d[tau] = s;
    }
    const cm = new Float32Array(tauMax + 1);
    cm[0] = 1;
    let run = 0;
    for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; cm[tau] = run > 0 ? (d[tau] * tau) / run : 1; }
    // Erstes lokales Minimum unter einer relativen Schwelle. Bei überlappenden
    // Tönen (alter Ton klingt noch) liegt das absolute Minimum oft bei einer
    // gemeinsamen Unterperiode, das erste deutliche Minimum ist der neue Ton.
    let gmin = Infinity;
    for (let t = tauMin; t <= tauMax; t++) if (cm[t] < gmin) gmin = cm[t];
    const th = Math.max(thr, Math.min(0.5, gmin + 0.25));
    let tau = -1;
    for (let t = tauMin; t <= tauMax; t++) {
      if (cm[t] < th) { while (t + 1 <= tauMax && cm[t + 1] < cm[t]) t++; tau = t; break; }
    }
    if (tau < 0) {
      let best = Infinity;
      for (let t = tauMin; t <= tauMax; t++) if (cm[t] < best) { best = cm[t]; tau = t; }
    }
    let tr = tau;
    if (tau > 1 && tau < tauMax) {
      const a = cm[tau - 1], b = cm[tau], c = cm[tau + 1];
      const den = a - 2 * b + c;
      if (Math.abs(den) > 1e-12) tr = tau + (0.5 * (a - c)) / den;
    }
    return { f0: srA / tr, ap: cm[tau] };
  }

  // Spektrum eines Snippets (erste ~370 ms nach dem Einsatz) und seine stärksten Peaks
  function segmentPeaks(y, srA, t0, t1, N = 4096) {
    const a = Math.round((t0 + 0.015) * srA);
    const L = Math.max(512, Math.min(N, Math.round((t1 - t0 - 0.015) * srA)));
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let i = 0; i < L && a + i < y.length; i++) re[i] = y[a + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (L - 1)));
    fft(re, im);
    const binHz = srA / N, mag = new Float32Array(N / 2);
    for (let k = 0; k < N / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    const lo = Math.ceil(60 / binHz), hi = Math.min(N / 2 - 2, Math.floor(4000 / binHz));
    const pk = [];
    for (let k = lo; k <= hi; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]) {
      // parabolische Interpolation für genauere Frequenz
      const al = Math.log(mag[k - 1] + 1e-12), be = Math.log(mag[k] + 1e-12), ga = Math.log(mag[k + 1] + 1e-12);
      const d = 0.5 * (al - ga) / (al - 2 * be + ga || 1e-12);
      pk.push({ f: (k + d) * binHz, m: mag[k] });
    }
    pk.sort((p, q) => q.m - p.m);
    const top = pk.slice(0, 12);
    const mx = top.length ? top[0].m : 1;
    return top.filter((p) => p.m >= 0.1 * mx).map((p) => ({ f: p.f, m: p.m / mx }));
  }

  // Anteil der Peak-Energie, den die Harmonischen 1..8 von c erklären
  function explained(peaks, c) {
    let tot = 0, ex = 0, hTop = 0;
    for (const p of peaks) {
      tot += p.m;
      const h = Math.round(p.f / c);
      if (h >= 1 && h <= 8 && Math.abs(p.f / (h * c) - 1) < 0.03) { ex += p.m; if (p.m === 1) hTop = h; }
    }
    return { ratio: tot ? ex / tot : 0, hTop };
  }

  // Oktave bestimmen: unter f/4 … 4f die höchste Grundfrequenz wählen, die das
  // Spektrum (fast) so gut erklärt wie die beste. Mehrstimmigkeit erkennen.
  function resolveOctave(y, srA, t0, t1, midi) {
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    const peaks = segmentPeaks(y, srA, t0, t1);
    if (!peaks.length) return { shift: 0, harm: 0, poly: true };
    const r0 = explained(peaks, f);
    let pick = { o: 0, ...r0 };
    // nach oben: wenn die ungeraden Harmonischen fehlen, war f eine Unterperiode
    for (let o = 1; o <= 2; o++) {
      const c = f * Math.pow(2, o); if (c > 2000) break;
      const r = explained(peaks, c);
      if (r.ratio >= 0.93 * pick.ratio) pick = { o, ...r }; else break;
    }
    // nach unten nur bei deutlich besserer Erklärung (fehlender Grundton bei Trichteraufnahmen)
    if (pick.o === 0 && f / 2 >= 65) {
      const r = explained(peaks, f / 2);
      if (r.ratio >= r0.ratio + 0.15) pick = { o: -1, ...r };
    }
    // mehrstimmig: Grundton erklärt das Spektrum schlecht oder der stärkste
    // Peak ist eine sehr hohe Harmonische (typisch für Akkorde → gemeinsame Unterperiode)
    const poly = pick.ratio < 0.7 || pick.hTop > 5 || pick.hTop === 0;
    return { shift: pick.o, harm: pick.ratio, poly };
  }

  function median(a) {
    const s = a.slice().sort((p, q) => p - q);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
  }

  function rmsDb(x, a, b) {
    a = Math.max(0, a); b = Math.min(x.length, b);
    if (b <= a) return -120;
    let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i];
    return 10 * Math.log10(s / (b - a) + 1e-12);
  }

  function overview(x, sr, perSec = 100) {
    const step = Math.max(1, Math.floor(sr / perSec));
    const n = Math.ceil(x.length / step);
    const mn = new Float32Array(n), mx = new Float32Array(n);
    for (let b = 0; b < n; b++) {
      let lo = 1, hi = -1;
      for (let i = b * step, e = Math.min(x.length, i + step); i < e; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      mn[b] = lo; mx[b] = hi;
    }
    return { mn, mx, perSec: sr / step };
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  /**
   * analyze(mono, sr, {sensitivity}) -> {notes, duration, overview}
   * note: {id, t0, t1, midi (float), key (int), conf, levelDb, spreadCents}
   */
  async function analyze(x, sr, opts = {}, onProgress = () => {}) {
    const sensitivity = opts.sensitivity || 1.0;
    onProgress('Heruntertakten', 0.05); await tick();
    const { y, srA } = downsample(x, sr);
    onProgress('Toneinsätze suchen', 0.2); await tick();
    const fl = spectralFlux(y, srA);
    let onsets = pickOnsets(fl, srA, sensitivity).map((t) => refineOnset(x, sr, t));
    onsets = onsets.filter((t, i) => i === 0 || t - onsets[i - 1] > 0.04);
    const duration = x.length / sr;
    const W = Math.round(0.035 * srA), tauMax = Math.floor(srA / 42);
    const notes = [];
    for (let i = 0; i < onsets.length; i++) {
      if (i % 50 === 0) { onProgress('Tonhöhen bestimmen', 0.3 + 0.65 * (i / onsets.length)); await tick(); }
      const t0 = onsets[i];
      const t1 = i + 1 < onsets.length ? onsets[i + 1] : Math.min(duration, t0 + 4);
      const a = t0 + 0.025, b = Math.min(t0 + 0.35, t1 - 0.015);
      const est = [];
      let apSum = 0, frames = 0;
      for (let t = a; t <= b || frames === 0; t += 0.02) {
        frames++;
        const r = yin(y, Math.round(t * srA), srA, W, tauMax, 0.15);
        if (r && r.ap < 0.5 && r.f0 > 40 && r.f0 < 1800) { est.push(69 + 12 * Math.log2(r.f0 / 440)); apSum += r.ap; }
        if (t > b) break;
      }
      const level = rmsDb(x, Math.round(t0 * sr), Math.round((t0 + 0.08) * sr));
      if (!est.length) { notes.push({ id: i, t0, t1, midi: null, key: null, conf: 0, levelDb: level, spreadCents: null }); continue; }
      let m = median(est);
      // Oktave anhand des Spektrums prüfen (YIN verrutscht bei alten Aufnahmen gern)
      const oc = resolveOctave(y, srA, t0, t1, m);
      if (oc.shift) { m += 12 * oc.shift; for (let j = 0; j < est.length; j++) est[j] += 12 * oc.shift; }
      const spread = 100 * median(est.map((v) => Math.abs(v - m)));
      const voiced = est.length / frames;
      const conf = voiced * Math.exp(-spread / 35) * (1 - apSum / est.length);
      notes.push({ id: i, t0, t1, midi: m, key: Math.round(m), conf, levelDb: level, spreadCents: spread, octFix: oc.shift, poly: oc.poly, harm: oc.harm });
    }
    onProgress('Fertig', 1);
    return { notes, duration, overview: overview(x, sr) };
  }

  /**
   * Noten von Basic Pitch (polyphon) in Snippets umwandeln.
   * events: [{t0, dur, midi (Float, schon in Aufnahme-Stimmung), amp}]
   * Gleichzeitig angeschlagene Töne (< 40 ms) bilden einen Akkord; der Akkord
   * wird auf seinen höchsten Ton gemappt (beim Banjo meist die Melodie).
   */
  function fromEvents(events, x, sr, duration) {
    const ev = events.slice().sort((a, b) => a.t0 - b.t0);
    const groups = [];
    for (const e of ev) {
      const g = groups[groups.length - 1];
      if (g && e.t0 - g[0].t0 < 0.04) g.push(e); else groups.push([e]);
    }
    const notes = [];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      let t0 = g[0].t0;
      const r = refineOnset(x, sr, t0 + 0.01);
      if (Math.abs(r - t0) < 0.03) t0 = r;
      const next = i + 1 < groups.length ? groups[i + 1][0].t0 : duration;
      const maxDur = Math.max(...g.map((e) => e.dur));
      const t1 = Math.max(t0 + 0.03, Math.min(next, t0 + Math.max(maxDur, 0.05)));
      const top = g.reduce((p, c) => (c.midi > p.midi ? c : p));
      const amp = Math.max(...g.map((e) => e.amp));
      notes.push({
        id: i, t0, t1, midi: top.midi, key: Math.round(top.midi),
        conf: 0.4 + 0.6 * Math.min(1, amp / 0.6), levelDb: rmsDb(x, Math.round(t0 * sr), Math.round((t0 + 0.08) * sr)),
        spreadCents: null, poly: g.length > 1, chord: g.map((e) => e.midi).sort((a, b) => a - b), source: 'basicpitch',
      });
    }
    return notes;
  }

  const api = { analyze, fromEvents, rmsDb, resolveOctave, segmentPeaks, explained, mixToMono, downsample, fft, yin, spectralFlux, pickOnsets, refineOnset };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.RetroAnalysis = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
