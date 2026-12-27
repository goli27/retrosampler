/* Resonator – die Aufnahme regt Filter an, die auf die gespielten Töne gestimmt sind.
   Jede Taste = eine Bank schmaler Bandpässe auf Grundton und Obertönen. */
(function (root) {
  'use strict';
  const PARTIALS = 14, MAX_VOICES = 8, BURST = 0.07;
  const WIDE = 6;                           // zweites, breiteres Filter je Teilton: hält laute Nachbartöne der Aufnahme draußen
  const LEVEL = 0.09;                       // Ziel-RMS einer Stimme und der rohen Aufnahme
  const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const h = len >> 1, a = (-2 * Math.PI) / len, cr = new Float64Array(h), ci = new Float64Array(h);
      for (let k = 0; k < h; k++) { cr[k] = Math.cos(a * k); ci[k] = Math.sin(a * k); }
      for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) {
        const p = i + k, q = p + h, xr = re[q] * cr[k] - im[q] * ci[k], xi = re[q] * ci[k] + im[q] * cr[k];
        re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
      }
    }
  }

  /* Mittleres Spektrum (Leistung je Hz), Grundstimmung, Anschläge, Hüllkurve für die Anzeige */
  async function analyze(mono, sr) {
    const N = 16384, frames = Math.max(1, Math.min(240, Math.floor((2 * mono.length) / N)));
    const psd = new Float64Array(N / 2), re = new Float64Array(N), im = new Float64Array(N);
    const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    const scale = 2 / (sr * N * 0.375 * frames);
    for (let f = 0; f < frames; f++) {
      const o = Math.floor((f * Math.max(0, mono.length - N)) / Math.max(1, frames - 1));
      for (let i = 0; i < N; i++) { re[i] = (mono[o + i] || 0) * win[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 0; k < N / 2; k++) psd[k] += (re[k] * re[k] + im[k] * im[k]) * scale;
      if (f % 20 === 19) await new Promise((r) => setTimeout(r));   // Oberfläche nicht blockieren
    }
    const df = sr / N;
    // Über eine Terz geglättet: grobe Klangfarbe der Aufnahme
    const cum = new Float64Array(psd.length + 1);
    for (let k = 0; k < psd.length; k++) cum[k + 1] = cum[k] + psd[k];
    const mean = (a, b) => {
      a = Math.max(1, Math.min(psd.length - 1, Math.floor(a))); b = Math.max(a + 1, Math.min(psd.length, Math.ceil(b)));
      return (cum[b] - cum[a]) / (b - a);
    };
    let peak = 0; for (let f = 100; f < sr / 2.5; f *= 1.05) peak = Math.max(peak, mean((f / 1.15) / df, (f * 1.15) / df));

    // Grundstimmung: Abweichung der Spektralspitzen vom 440-Hz-Raster, zirkulär gemittelt
    let sx = 0, sy = 0;
    for (let k = Math.ceil(250 / df); k < 2200 / df; k++) {
      if (psd[k] <= psd[k - 1] || psd[k] < psd[k + 1]) continue;
      const w = psd[k] / mean(k / 1.06, k * 1.06); if (w < 2) continue;
      const [a, b, c] = [psd[k - 1], psd[k], psd[k + 1]].map((x) => Math.log(x + 1e-30));
      const hz = (k + (0.5 * (a - c)) / (a - 2 * b + c)) * df, m = 69 + 12 * Math.log2(hz / 440);
      sx += w * Math.cos(2 * Math.PI * m); sy += w * Math.sin(2 * Math.PI * m);
    }
    const tuning = Math.atan2(sy, sx) / (2 * Math.PI);        // in Halbtönen, −0,5 … 0,5

    // Anschläge: stärkster Energieanstieg je 10-ms-Schritt, mindestens 120 ms auseinander
    const hop = Math.round(sr / 100), H = Math.floor(mono.length / hop), env = new Float32Array(H);
    let tot = 0;
    for (let h = 0; h < H; h++) { let e = 0; for (let i = h * hop; i < (h + 1) * hop; i++) e += mono[i] * mono[i]; env[h] = Math.sqrt(e / hop); tot += e; }
    const rms = Math.sqrt(tot / Math.max(1, H * hop)) || 1e-6, rise = [];
    for (let h = 2; h < H - 1; h++) { const d = env[h] - env[h - 2]; if (d > 0.15 * rms) rise.push([d, h]); }
    rise.sort((a, b) => b[0] - a[0]);
    const taken = new Uint8Array(H), onsets = [];
    for (const [, h] of rise) {
      if (taken[h]) continue; onsets.push(Math.max(0, (h - 1.5) * hop / sr));
      taken.fill(1, Math.max(0, h - 12), h + 13);
    }
    onsets.sort((a, b) => a - b);
    return { psd, df, mean, peak, tuning, onsets, env, rms, duration: mono.length / sr };
  }

  class Resonator {
    constructor(ctx, out) {
      this.ctx = ctx;
      this.p = { mix: 0.85, decay: 2.5, bright: 0.5, strike: 0.6, speed: 1, volume: 0.8, running: false };
      this.voices = new Map(); this.tail = new Set(); this.rate = 1; this.pos = 0; this.src = null;
      const g = () => ctx.createGain();
      this.tape = g(); this.raw = g(); this.wet = g(); this.master = g();
      const lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -9; lim.ratio.value = 12; lim.knee.value = 6; lim.attack.value = 0.004; lim.release.value = 0.2;
      this.tape.connect(this.raw).connect(this.master); this.wet.connect(this.master);
      const post = g(); post.gain.value = 0.95;
      this.master.connect(lim).connect(post).connect(out || ctx.destination);
      this.applyMix();
    }
    load(buffer, mono, info) {
      this.stopTape(); this.allOff(true);
      this.buffer = buffer; this.mono = mono; this.info = info; this.pos = 0;
      this.setRate(); this.applyMix(); if (this.p.running) this.startTape();
    }
    set(name, v) {
      this.p[name] = v;
      if (name === 'mix' || name === 'volume') this.applyMix();
      if (name === 'speed') this.setRate();
      if (name === 'running') { if (v) this.startTape(); else if (!this.voices.size) this.stopTape(); }
      if (name === 'decay' || name === 'bright' || name === 'speed') for (const s of this.voices.values()) this.tune(s);
    }
    ramp(param, v, tc = 0.03) { param.setTargetAtTime(v, this.ctx.currentTime, tc); }
    applyMix() {
      const a = (this.p.mix * Math.PI) / 2, n = this.info ? LEVEL / this.info.rms : 1;
      this.ramp(this.raw.gain, 1.6 * Math.cos(a) * n); this.ramp(this.wet.gain, Math.sin(a)); this.ramp(this.master.gain, 1.45 * this.p.volume);
    }

    // ---------- Band ----------
    // Bei Tempo 1 läuft das Band so, dass seine Grundstimmung auf 440 Hz liegt
    setRate() {
      const r = this.p.speed * Math.pow(2, -(this.info ? this.info.tuning : 0) / 12);
      this.pos = this.position(); this.t0 = this.ctx.currentTime; this.rate = r;
      if (this.src) this.src.playbackRate.setValueAtTime(r, this.t0);
    }
    position() {
      if (!this.src) return this.pos;
      return (this.pos + Math.max(0, this.ctx.currentTime - this.t0) * this.rate) % this.buffer.duration;
    }
    startTape() {
      if (this.src || !this.buffer) return;
      const s = this.ctx.createBufferSource(), g = this.ctx.createGain(), t = this.ctx.currentTime;
      s.buffer = this.buffer; s.loop = true; s.playbackRate.value = this.rate;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.015);
      s.connect(g).connect(this.tape); s.start(t, this.pos);
      this.t0 = t; this.src = s; this.srcGain = g;
    }
    stopTape() {
      if (!this.src) return;
      this.pos = this.position();
      const t = this.ctx.currentTime; this.srcGain.gain.setTargetAtTime(0, t, 0.03); this.src.stop(t + 0.25); this.src = null;
    }
    seek(sec) { const on = !!this.src; this.stopTape(); this.pos = sec; if (on) this.startTape(); }

    // ---------- Stimmen ----------
    /* Mitte, Bandbreite und Pegel jedes Teiltons. Der Pegel gleicht aus, wie viel Energie die
       Aufnahme an dieser Stelle hat, sonst wären manche Tasten stumm und andere übersteuert. */
    plan(key) {
      const { info, rate, p } = this, f0 = midiHz(key), out = [];
      let sum = 0;
      for (let k = 1; k <= PARTIALS; k++) {
        const f = f0 * k * Math.pow(2, (((k * 7919) % 7) - 3) / 1200);        // ±3 ct, leicht unsauber
        if (f > Math.min(9000, this.ctx.sampleRate * 0.42)) break;
        const t60 = Math.max(0.05, p.decay * Math.pow(k, -0.6)), bw = 2.2 / t60, src = f / rate / info.df;
        const w = Math.max(1.5, bw / rate / info.df);
        const fine = info.mean(src - w, src + w) / rate, broad = info.mean(src / 1.15, src * 1.15) / rate;
        const color = Math.pow(Math.max(1e-6, broad * rate / info.peak), 0.22);
        const target = color * Math.pow(k, -2.2 * (1 - p.bright));
        const have = Math.sqrt(Math.max(Math.pow(fine, 0.8) * Math.pow(broad, 0.2), info.peak * 1e-6) * bw * 1.5708 * WIDE / (WIDE + 1));
        out.push({ f, bw, gain: target / have }); sum += target * target;
      }
      for (const o of out) o.gain *= LEVEL / Math.sqrt(sum || 1);
      return out;
    }
    tune(v) {
      const pl = this.plan(v.key);
      v.bank.forEach((b, i) => {
        const o = pl[i]; if (!o) return;
        this.ramp(b.bq.Q, o.f / o.bw); this.ramp(b.pre.Q, o.f / o.bw / WIDE); this.ramp(b.g.gain, o.gain);
      });
      v.plan = pl;
    }
    noteOn(key, vel = 0.8) {
      if (!this.buffer || !(key >= 0)) return;
      if (this.voices.has(key)) this.noteOff(key);
      while (this.voices.size + this.tail.size >= MAX_VOICES) this.kill(this.tail.size ? this.tail.values().next().value : this.voices.values().next().value);
      this.startTape();
      const c = this.ctx, t = c.currentTime, gate = c.createGain(), inp = c.createGain(), out = c.createGain(), pan = [-0.45, 0.45].map((x) => {
        const n = c.createStereoPanner(); n.pan.value = x; n.connect(out); return n;
      });
      gate.gain.setValueAtTime(0, t); gate.gain.linearRampToValueAtTime(1, t + 0.02);
      this.tape.connect(gate).connect(inp); out.gain.value = 0.35 + 0.65 * vel; out.connect(this.wet);
      const v = { key, gate, inp, out, plan: this.plan(key) };
      v.bank = v.plan.map((o, i) => {
        const pre = c.createBiquadFilter(), bq = c.createBiquadFilter(), g = c.createGain();
        pre.type = bq.type = 'bandpass'; pre.frequency.value = bq.frequency.value = o.f;
        bq.Q.value = o.f / o.bw; pre.Q.value = o.f / o.bw / WIDE; g.gain.value = o.gain;
        inp.connect(pre).connect(bq).connect(g).connect(pan[i % 2]); return { pre, bq, g };
      });
      this.voices.set(key, v); this.strike(v, vel);
    }
    /* Anschlag: der nächstgelegene echte Anschlag der Aufnahme stößt die Filter sofort an */
    strike(v, vel) {
      const { onsets } = this.info, amt = this.p.strike * vel; if (!amt) return;
      const pos = this.position();
      let at = pos, d = 1e9; for (const o of onsets) if (Math.abs(o - pos) < d) { d = Math.abs(o - pos); at = o; }
      const sr = this.buffer.sampleRate, a = Math.floor(at * sr), n = Math.floor(BURST * this.rate * sr), dt = 1 / (sr * this.rate);
      let e = 0;
      for (const o of v.plan) {
        const w = 2 * Math.PI * o.f * dt; let x = 0, y = 0;
        for (let i = 0; i < n; i++) { const s = (this.mono[a + i] || 0) * Math.sin((Math.PI * i) / n); x += s * Math.cos(w * i); y += s * Math.sin(w * i); }
        const amp = 2 * Math.PI * o.bw * Math.hypot(x, y) * dt * o.gain; e += (amp * amp) / 2;
      }
      const g = Math.min(400, (4 * LEVEL * amt) / Math.sqrt(e || 1)), t = this.ctx.currentTime;
      const s = this.ctx.createBufferSource(), eg = this.ctx.createGain();
      s.buffer = this.buffer; s.playbackRate.value = this.rate;
      eg.gain.value = 0;
      eg.gain.setValueCurveAtTime(Float32Array.from({ length: 33 }, (_, i) => g * Math.sin((Math.PI * i) / 32)), t, BURST);
      s.connect(eg).connect(v.inp); s.start(t, at, BURST * this.rate + 0.01);
    }
    noteOff(key) {
      const v = this.voices.get(key); if (!v) return;
      this.voices.delete(key); this.tail.add(v);
      const t = this.ctx.currentTime;
      v.gate.gain.cancelScheduledValues(t); v.gate.gain.setTargetAtTime(0, t, 0.025);
      v.timer = setTimeout(() => this.kill(v), (this.p.decay * 1.1 + 0.3) * 1000);
      if (!this.voices.size && !this.p.running) this.stopTape();
    }
    kill(v) {
      clearTimeout(v.timer); this.tail.delete(v); if (this.voices.get(v.key) === v) this.voices.delete(v.key);
      this.ramp(v.out.gain, 0, 0.015);
      setTimeout(() => { this.tape.disconnect(v.gate); v.out.disconnect(); }, 120);
    }
    allOff(hard) {
      for (const k of [...this.voices.keys()]) this.noteOff(k);
      if (hard) for (const v of [...this.tail]) this.kill(v);
    }
  }
  root.Resonator = Resonator; root.ResonatorAnalysis = { analyze, midiHz };
})(typeof window !== 'undefined' ? window : globalThis);
