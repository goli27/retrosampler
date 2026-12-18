/* RetroSampler – Oberfläche, Klangerzeugung, Export */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'H'];
  const noteName = (k) => NAMES[((k % 12) + 12) % 12] + (Math.floor(k / 12) - 1);
  const KB_LO = 21, KB_HI = 108;

  const DEMOS = [
    { label: 'Banjo 1917', title: 'Alfred A. Farland – Carnival of Venice (Banjo solo, 1917)', license: 'gemeinfrei',
      page: 'https://commons.wikimedia.org/wiki/File:Carnival_of_Venice,_composed_by_Julius_Benedict,_arranged_for_banjo_and_played_by_Alfred_A._Farland.flac',
      url: 'https://upload.wikimedia.org/wikipedia/commons/a/a5/Carnival_of_Venice%2C_composed_by_Julius_Benedict%2C_arranged_for_banjo_and_played_by_Alfred_A._Farland.flac' },
    { label: 'Zither', title: 'Zither-Solo aus „G’schichten aus dem Wienerwald“', license: 'CC0',
      page: "https://commons.wikimedia.org/wiki/File:Zither_solo_from_G'schichten_aus_dem_Wienerwald_Op.325.ogg",
      url: 'https://upload.wikimedia.org/wikipedia/commons/c/cf/Zither_solo_from_G%27schichten_aus_dem_Wienerwald_Op.325.ogg' },
    { label: 'Hawaii-Gitarre 1916', title: 'Frank Ferera & Helen Louise – Hawaiian Portuguese Tango (1916, Gitarrenduett)', license: 'gemeinfrei',
      page: 'https://commons.wikimedia.org/wiki/File:Frank_Ferera,_Helen_Louise_-_Hawaiian_Portuguese_Tango.ogg',
      url: 'https://upload.wikimedia.org/wikipedia/commons/6/64/Frank_Ferera%2C_Helen_Louise_-_Hawaiian_Portuguese_Tango.ogg' },
  ];

  const S = {
    ctx: null, master: null, buffer: null, mono: null, sr: 44100, name: '',
    analysis: null, disabled: new Set(), octShift: new Map(),
    inst: null, experimental: false, selected: null,
    voices: new Map(), rr: new Map(), baseOct: 4, midiOk: false, ref: 0,
  };

  // ---------- Audio-Kontext ----------
  function ensureCtx() {
    if (!S.ctx) {
      S.ctx = new (window.AudioContext || window.webkitAudioContext)();
      S.master = S.ctx.createGain();
      const comp = S.ctx.createDynamicsCompressor();
      comp.threshold.value = -10; comp.ratio.value = 4;
      S.master.connect(comp).connect(S.ctx.destination);
      applyVolume();
    }
    // Safari kennt zusätzlich 'interrupted'; nach langer Rechenzeit bei jeder Geste neu starten
    if (S.ctx.state !== 'running') S.ctx.resume().catch(() => {});
    return S.ctx;
  }
  function applyVolume() { if (S.master) S.master.gain.value = +$('vol').value / 100; }

  // ---------- Laden ----------
  function setStatus(t) { $('status').textContent = t; }

  async function loadArrayBuffer(ab, name, credit) {
    ensureCtx();
    setStatus('Dekodiere …');
    let buf;
    try { buf = await S.ctx.decodeAudioData(ab.slice(0)); }
    catch (e) { setStatus('Diese Datei kann der Browser nicht dekodieren (' + e.message + '). WAV oder FLAC geht fast immer.'); return; }
    S.buffer = buf; S.sr = buf.sampleRate; S.name = name;
    const chans = []; for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
    S.mono = RetroAnalysis.mixToMono(chans);
    $('credit').innerHTML = credit || '';
    await runAnalysis();
  }

  // ---------- KI-Erkennung (Spotify Basic Pitch, Apache-2.0, läuft lokal im Browser) ----------
  const BP_VER = '1.0.1';
  let bpLib = null, bpModel = null;
  async function loadBasicPitch() {
    if (!bpLib) {
      bpLib = await import(`https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@${BP_VER}/+esm`);
      bpModel = new bpLib.BasicPitch(`https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@${BP_VER}/model/model.json`);
      await bpModel.model;
    }
    return bpLib;
  }
  function circularRef(notes) {
    let sx = 0, sy = 0;
    for (const n of notes) { const a = 2 * Math.PI * (n.midi - Math.round(n.midi)); sx += Math.cos(a); sy += Math.sin(a); }
    return notes.length ? Math.atan2(sy, sx) / (2 * Math.PI) : 0;
  }
  async function basicPitchNotes(quick) {
    setStatus('KI-Modell laden …');
    const BP = await loadBasicPitch();
    // Aufnahme vorher auf 440 Hz ziehen, sonst landen Töne einer verstimmten Platte zwischen den Halbtönen
    const ref = circularRef(quick.notes.filter((n) => n.midi != null && !n.poly && n.conf >= 0.35));
    const r = Math.pow(2, -ref / 12);
    const len = Math.ceil((S.mono.length / r) * 22050 / S.sr);
    const oc = new OfflineAudioContext(1, len, 22050);
    const ab = oc.createBuffer(1, S.mono.length, S.sr); ab.copyToChannel(S.mono, 0);
    const src = oc.createBufferSource(); src.buffer = ab; src.playbackRate.value = r; src.connect(oc.destination); src.start();
    const audio = (await oc.startRendering()).getChannelData(0);
    const F = [], O = [], C = [];
    await bpModel.evaluateModel(audio, (f, o, c) => { F.push(...f); O.push(...o); C.push(...c); },
      (p) => setStatus(`KI-Erkennung … ${Math.round(p * 100)} %`));
    const evs = BP.noteFramesToTime(BP.addPitchBendsToNoteEvents(C, BP.outputToNotesPoly(F, O, 0.5, 0.3, 5)));
    const med = (a) => { if (!a || !a.length) return 0; const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
    const events = evs.map((e) => ({
      t0: e.startTimeSeconds * r, dur: e.durationSeconds * r, amp: e.amplitude,
      midi: e.pitchMidi + ref + Math.max(-0.5, Math.min(0.5, med(e.pitchBends) / 3)),
    }));
    return RetroAnalysis.fromEvents(events, S.mono, S.sr, S.mono.length / S.sr);
  }

  async function runAnalysis() {
    if (!S.mono) return;
    $('reanalyze').disabled = true;
    const t = performance.now();
    S.analysis = await RetroAnalysis.analyze(S.mono, S.sr, { sensitivity: +$('sens').value },
      (msg, p) => setStatus(`${msg} … ${Math.round(p * 100)} %`));
    let engine = 'schnelle Analyse';
    if ($('engine').value === 'bp') {
      try { S.analysis.notes = await basicPitchNotes(S.analysis); engine = 'KI-Erkennung (Basic Pitch)'; }
      catch (e) { console.error(e); engine = 'schnelle Analyse (KI nicht verfügbar: ' + e.message + ')'; }
    }
    S.disabled.clear(); S.octShift.clear(); S.selected = null;
    setStatus(`„${S.name}“: ${S.analysis.duration.toFixed(1)} s analysiert in ${((performance.now() - t) / 1000).toFixed(1)} s, ${engine}.`);
    $('reanalyze').disabled = false;
    ['playPanel', 'rollPanel', 'exportPanel'].forEach((id) => ($(id).hidden = false));
    rebuild();
  }

  // ---------- Instrument aufbauen ----------
  function effMidi(n) { return n.midi + 12 * (S.octShift.get(n.id) || 0); }
  // Taste relativ zur Grundstimmung der Aufnahme (alte Platten laufen oft zu schnell/langsam)
  const keyOf = (n) => Math.round(effMidi(n) - S.ref);
  const quality = (n) => n.conf * Math.min(1, (n.t1 - n.t0) / 0.3);
  // Tonhöhe, auf der die Taste klingen soll, und Tonhöhe des Snippets
  const targetPitch = (key) => key + ($('a440').checked ? 0 : S.ref);
  const srcPitchOf = (n) => ($('tune').checked ? effMidi(n) : keyOf(n) + S.ref);
  function usable(n) { return n.midi != null && !S.disabled.has(n.id) && n.conf >= +$('minConf').value && (!n.poly || $('poly').checked) && n.t1 - n.t0 >= +$('minLen').value / 1000; }

  function rebuild() {
    const notes = S.analysis.notes.filter(usable);
    // Grundstimmung: zirkulärer Mittelwert der Abweichungen von der 440-Hz-Stimmung
    const monoN = notes.filter((n) => !n.poly);
    S.ref = circularRef(monoN.length >= 10 ? monoN : notes);
    // Anschlagstärke: Pegel auf 1..127 abbilden (5.–95. Perzentil)
    const lv = notes.map((n) => n.levelDb).sort((a, b) => a - b);
    const p = (q) => lv[Math.min(lv.length - 1, Math.max(0, Math.round(q * (lv.length - 1))))];
    const lo = p(0.05), hi = p(0.95);
    const byKey = new Map();
    for (const n of notes) {
      const k = keyOf(n);
      const vel = hi > lo ? Math.max(1, Math.min(127, Math.round(1 + (126 * (n.levelDb - lo)) / (hi - lo)))) : 100;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push({ n, vel });
    }
    const keys = new Map();
    for (const [k, list] of byKey) {
      list.sort((a, b) => a.vel - b.vel);
      // bis zu 3 Velocity-Bänder, darin Round-Robin
      const nb = Math.min(3, Math.max(1, Math.floor(list.length / 2)));
      const bands = [];
      for (let b = 0; b < nb; b++) bands.push(list.slice(Math.floor((b * list.length) / nb), Math.floor(((b + 1) * list.length) / nb)));
      const bounds = [];
      for (let b = 0; b < nb - 1; b++) {
        const a = bands[b][bands[b].length - 1].vel, c = bands[b + 1][0].vel;
        bounds.push(Math.round((a + c) / 2));
      }
      keys.set(k, { list, bands, bounds });
    }
    const sampled = [...keys.keys()].sort((a, b) => a - b);
    // Originalumfang robust bestimmen: 1 % / 99 % der Töne, einzelne Ausreißer
    // (Oktavfehler, Obertöne) fallen raus und sind nur im experimentellen Modus spielbar
    const ks = notes.map(keyOf).sort((a, b) => a - b);
    const kq = (q) => ks[Math.min(ks.length - 1, Math.max(0, Math.round(q * (ks.length - 1))))];
    const lo0 = ks.length >= 30 ? kq(0.01) : ks[0], hi0 = ks.length >= 30 ? kq(0.99) : ks[ks.length - 1];
    const sampledIn = sampled.filter((k) => k >= lo0 && k <= hi0);
    S.inst = { keys, sampled, sampledIn, lo: sampledIn[0], hi: sampledIn[sampledIn.length - 1], refDb: p(0.5) };
    drawKeyboard(); drawRoll(); updateStats();
    if (sampled.length) S.baseOct = Math.max(1, Math.min(7, Math.floor((S.inst.lo + S.inst.hi) / 24) - 1));
    markBase();
  }

  const activeKeys = () => (S.experimental ? S.inst.sampled : S.inst.sampledIn);
  function nearestSampled(k) {
    const s = activeKeys(); let best = null, bd = 1e9;
    for (const x of s) { const d = Math.abs(x - k); if (d < bd || (d === bd && x < k)) { bd = d; best = x; } }
    return best;
  }
  function keyState(k) {
    if (!S.inst || !S.inst.sampledIn.length) return 'off';
    const inRange = k >= S.inst.lo && k <= S.inst.hi;
    if (S.inst.keys.has(k) && (inRange || S.experimental)) return 'own';
    if (inRange) return 'fill';
    return S.experimental ? 'fill' : 'off';
  }

  function updateStats() {
    const a = S.analysis, inst = S.inst;
    const used = [...inst.keys.values()].reduce((s, v) => s + v.list.length, 0);
    const span = inst.sampledIn.length ? `${noteName(inst.lo)} – ${noteName(inst.hi)}` : '–';
    const gaps = inst.sampledIn.length ? inst.hi - inst.lo + 1 - inst.sampledIn.length : 0;
    const outl = inst.sampled.length - inst.sampledIn.length;
    $('stats').innerHTML =
      `<span><b>${a.notes.length}</b>Toneinsätze</span>` +
      `<span><b>${used}</b>brauchbare Snippets</span>` +
      `<span><b>${inst.sampledIn.length}</b>eigene Tasten</span>` +
      `<span><b>${span}</b>Originalumfang (${gaps} Lücken${outl ? `, ${outl} Ausreißer` : ''})</span>` +
      `<span><b>${S.ref >= 0 ? '+' : '−'}${Math.abs(Math.round(S.ref * 100))} ct</b>Stimmung der Aufnahme</span>`;
  }

  // ---------- Klangerzeugung ----------
  function chooseCandidate(src, vel) {
    const e = S.inst.keys.get(src);
    let b = 0; while (b < e.bounds.length && vel > e.bounds[b]) b++;
    const band = e.bands[b];
    if (!$('rr').checked) return band.reduce((p, c) => (quality(c.n) > quality(p.n) ? c : p));
    const rk = src + ':' + b;
    let i = S.rr.get(rk);
    if (i == null) i = Math.floor(Math.random() * band.length);
    else i = (i + 1 + (band.length > 2 ? Math.floor(Math.random() * (band.length - 1)) : 0)) % band.length;
    S.rr.set(rk, i);
    return band[i];
  }

  function snippetBounds(n, jitter = 0) {
    const pre = +$('pre').value / 1000, tail = +$('tail').value / 1000;
    let a = n.t0 - pre, b = n.t1 - 0.004 + tail;
    if (jitter) { const j = (Math.random() * 2 - 1) * jitter; a += j; b += j; }
    const dur = S.buffer.duration;
    a = Math.max(0, Math.min(dur - 0.01, a)); b = Math.max(a + 0.02, Math.min(dur, b));
    return [a, b];
  }

  function normGain(n) {
    const amt = +$('norm').value / 100;
    const g = Math.pow(10, (S.inst.refDb - n.levelDb) / 20);
    return Math.pow(Math.min(8, Math.max(0.125, g)), amt);
  }

  function noteOn(key, vel = +$('vel').value) {
    if (!S.inst || !S.inst.sampledIn.length) return;
    const st = keyState(key);
    if (st === 'off') return;
    const ctx = ensureCtx();
    let src = st === 'own' ? key : nearestSampled(key);
    const scat = S.experimental ? +$('scat').value : 0;
    if (scat > 0) {
      const pool = activeKeys().filter((k) => Math.abs(k - key) <= scat);
      if (pool.length) src = pool[Math.floor(Math.random() * pool.length)];
    }
    const c = chooseCandidate(src, vel);
    const n = c.n;
    const rate = Math.pow(2, (targetPitch(key) - srcPitchOf(n)) / 12);
    const [a, b] = snippetBounds(n, S.experimental ? +$('jit').value / 1000 : 0);
    const node = ctx.createBufferSource();
    node.buffer = S.buffer; node.playbackRate.value = rate;
    const g = ctx.createGain();
    const level = normGain(n) * (0.35 + 0.65 * (vel / 127));
    const now = ctx.currentTime, len = (b - a) / rate;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(level, now + 0.003);
    const fade = Math.min(0.04, len / 3);
    g.gain.setValueAtTime(level, now + Math.max(0.004, len - fade));
    g.gain.linearRampToValueAtTime(0, now + len);
    node.connect(g).connect(S.master);
    node.start(now, a, b - a);
    const v = { node, g, end: now + len };
    if (!S.voices.has(key)) S.voices.set(key, []);
    S.voices.get(key).push(v);
    node.onended = () => { const l = S.voices.get(key); if (l) { const i = l.indexOf(v); if (i >= 0) l.splice(i, 1); } };
    flashKey(key, true);
    S.selected = n; drawRoll(); showSel();
  }

  function noteOff(key) {
    flashKey(key, false);
    const l = S.voices.get(key); if (!l || !S.ctx) return;
    const now = S.ctx.currentTime, rel = +$('rel').value / 1000;
    for (const v of l) {
      if (v.end <= now) continue;
      v.g.gain.cancelScheduledValues(now);
      v.g.gain.setValueAtTime(v.g.gain.value, now);
      v.g.gain.linearRampToValueAtTime(0, now + rel);
      try { v.node.stop(now + rel + 0.01); } catch (e) { /* schon gestoppt */ }
    }
  }

  function audition(n) {
    const ctx = ensureCtx();
    const [a, b] = snippetBounds(n);
    const node = ctx.createBufferSource(); node.buffer = S.buffer;
    const g = ctx.createGain(); g.gain.value = normGain(n) * 0.8;
    node.connect(g).connect(S.master); node.start(ctx.currentTime, a, b - a);
  }

  // ---------- Tastatur-Darstellung ----------
  const isBlack = (k) => [1, 3, 6, 8, 10].includes(((k % 12) + 12) % 12);
  function drawKeyboard() {
    const kb = $('kb'); kb.innerHTML = '';
    const ww = 22; let x = 0;
    for (let k = KB_LO; k <= KB_HI; k++) {
      const d = document.createElement('div');
      d.dataset.key = k;
      const st = keyState(k);
      d.className = `key ${isBlack(k) ? 'black' : 'white'} ${st}`;
      if (isBlack(k)) { d.style.left = x - 7 + 'px'; d.style.width = '14px'; }
      else { d.style.left = x + 'px'; d.style.width = ww + 'px'; x += ww; if (k % 12 === 0) d.textContent = noteName(k); }
      const cnt = S.inst && S.inst.keys.get(k);
      d.title = noteName(k) + (cnt ? ` · ${cnt.list.length} Snippet(s)` : st === 'fill' ? ' · geliehen' : ' · aus');
      kb.appendChild(d);
    }
    kb.style.width = x + 'px';
    markBase();
  }
  function flashKey(k, on) { const el = document.querySelector(`.key[data-key="${k}"]`); if (el) el.classList.toggle('down', on); }
  function markBase() {
    document.querySelectorAll('.key.base').forEach((e) => e.classList.remove('base'));
    const el = document.querySelector(`.key[data-key="${(S.baseOct + 1) * 12}"]`); if (el) el.classList.add('base');
  }

  let mouseKey = null;
  $('kb').addEventListener('pointerdown', (e) => {
    const k = e.target.dataset && e.target.dataset.key; if (!k) return;
    mouseKey = +k; $('kb').setPointerCapture(e.pointerId);
    const r = e.target.getBoundingClientRect();
    const vel = Math.round(30 + 97 * Math.min(1, (e.clientY - r.top) / r.height));
    noteOn(mouseKey, vel);
  });
  const up = () => { if (mouseKey != null) { noteOff(mouseKey); mouseKey = null; } };
  $('kb').addEventListener('pointerup', up);
  $('kb').addEventListener('pointercancel', up);

  // Computertastatur (physische Tastenpositionen, passt für deutsches und US-Layout)
  const CODE = { KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11,
    KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17 };
  const held = new Map();
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.code === 'KeyZ') { S.baseOct = Math.max(0, S.baseOct - 1); markBase(); return; }
    if (e.code === 'KeyX') { S.baseOct = Math.min(8, S.baseOct + 1); markBase(); return; }
    if (!(e.code in CODE)) return;
    e.preventDefault();
    const k = (S.baseOct + 1) * 12 + CODE[e.code];
    held.set(e.code, k); noteOn(k);
  });
  window.addEventListener('keyup', (e) => { const k = held.get(e.code); if (k != null) { held.delete(e.code); noteOff(k); } });

  // Web MIDI
  if (navigator.requestMIDIAccess) {
    navigator.requestMIDIAccess().then((acc) => {
      const bind = () => { let n = 0; acc.inputs.forEach((inp) => { n++; inp.onmidimessage = onMidi; }); $('midiState').textContent = n ? `(${n} verbunden)` : ''; };
      bind(); acc.onstatechange = bind;
    }).catch(() => {});
  }
  function onMidi(m) {
    const [st, d1, d2] = m.data, t = st & 0xf0;
    if (t === 0x90 && d2 > 0) noteOn(d1, d2);
    else if (t === 0x80 || (t === 0x90 && d2 === 0)) noteOff(d1);
  }

  // ---------- Korrekturansicht ----------
  function rollGeom() {
    const ns = S.analysis.notes.filter((n) => n.midi != null);
    let lo = Math.min(...ns.map(effMidi)), hi = Math.max(...ns.map(effMidi));
    if (!isFinite(lo)) { lo = 48; hi = 72; }
    lo = Math.floor(lo) - 2; hi = Math.ceil(hi) + 2;
    const pps = +$('zoom').value, H = 300, rowH = H / (hi - lo + 1);
    return { lo, hi, pps, H, rowH };
  }
  function drawRoll() {
    if (!S.analysis) return;
    const cv = $('roll'), g = rollGeom();
    const W = Math.min(32000, Math.ceil(S.analysis.duration * g.pps) + 20);
    cv.width = W; cv.height = g.H;
    const c = cv.getContext('2d');
    const css = getComputedStyle(document.documentElement);
    c.clearRect(0, 0, W, g.H);
    // Wellenform
    const ov = S.analysis.overview;
    c.fillStyle = css.getPropertyValue('--line');
    for (let i = 0; i < ov.mn.length; i++) {
      const x = (i / ov.perSec) * g.pps;
      c.fillRect(x, g.H / 2 - ov.mx[i] * g.H * 0.45, Math.max(1, g.pps / ov.perSec), (ov.mx[i] - ov.mn[i]) * g.H * 0.45 + 1);
    }
    // Oktavlinien
    c.fillStyle = css.getPropertyValue('--muted'); c.font = '10px system-ui';
    for (let k = g.lo; k <= g.hi; k++) if (k % 12 === 0) {
      const y = g.H - (k - g.lo + 0.5) * g.rowH;
      c.globalAlpha = 0.3; c.fillRect(0, y, W, 1); c.globalAlpha = 1;
      for (let x = 4; x < W; x += 600) c.fillText(noteName(k), x, y - 2);
    }
    const accent = css.getPropertyValue('--accent'), off = css.getPropertyValue('--off');
    for (const n of S.analysis.notes) {
      if (n.midi == null) continue;
      const y = g.H - (effMidi(n) - g.lo + 0.5) * g.rowH - 3;
      const x = n.t0 * g.pps, w = Math.max(3, (n.t1 - n.t0) * g.pps - 1);
      if (n.poly && !usable(n)) { c.strokeStyle = off; c.lineWidth = 1; c.strokeRect(x + 0.5, y + 0.5, w - 1, 5); }
      else {
        c.fillStyle = usable(n) ? accent : off;
        c.globalAlpha = usable(n) ? 0.35 + 0.65 * n.conf : 0.7;
        c.fillRect(x, y, w, 6);
        c.globalAlpha = 1;
      }
      if (S.selected === n) { c.strokeStyle = css.getPropertyValue('--ink'); c.lineWidth = 2; c.strokeRect(x - 1, y - 2, w + 2, 10); }
    }
  }
  $('roll').addEventListener('click', (e) => {
    if (!S.analysis) return;
    const g = rollGeom(), r = e.target.getBoundingClientRect();
    const t = (e.clientX - r.left) / g.pps, m = g.lo + (g.H - (e.clientY - r.top)) / g.rowH - 0.5;
    let best = null, bd = 1e9;
    for (const n of S.analysis.notes) {
      if (n.midi == null) continue;
      const dt = t < n.t0 ? n.t0 - t : t > n.t1 ? t - n.t1 : 0;
      const d = dt * g.pps + Math.abs(effMidi(n) - m) * g.rowH;
      if (d < bd) { bd = d; best = n; }
    }
    if (best && bd < 25) { S.selected = best; audition(best); drawRoll(); showSel(); }
  });
  function showSel() {
    const n = S.selected, has = !!n;
    ['selToggle', 'selDown', 'selUp'].forEach((id) => ($(id).disabled = !has));
    if (!has) { $('selInfo').textContent = 'Kein Snippet gewählt.'; return; }
    const cents = Math.round((effMidi(n) - S.ref - keyOf(n)) * 100);
    $('selInfo').textContent = `${noteName(keyOf(n))} (${cents >= 0 ? '+' : ''}${cents} ct) · bei ${n.t0.toFixed(2)} s · ${n.poly ? (n.chord ? 'Akkord ' + n.chord.map((m) => noteName(Math.round(m - S.ref))).join(' ') : 'mehrstimmig') : 'einstimmig'} · Sicherheit ${Math.round(n.conf * 100)} % · ${n.levelDb.toFixed(0)} dB`;
    $('selToggle').textContent = S.disabled.has(n.id) ? 'Freigeben' : 'Sperren';
  }
  $('selToggle').onclick = () => { const n = S.selected; if (!n) return; S.disabled.has(n.id) ? S.disabled.delete(n.id) : S.disabled.add(n.id); rebuild(); showSel(); };
  $('selDown').onclick = () => { const n = S.selected; S.octShift.set(n.id, (S.octShift.get(n.id) || 0) - 1); rebuild(); showSel(); };
  $('selUp').onclick = () => { const n = S.selected; S.octShift.set(n.id, (S.octShift.get(n.id) || 0) + 1); rebuild(); showSel(); };
  $('zoom').oninput = drawRoll;

  // ---------- Export SFZ (ZIP) ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files) {
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    }
    const cs = central.reduce((s, a) => s + a.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cs, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
  }
  function wav16(samples, sr) {
    const dv = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data');
    dv.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
    return new Uint8Array(dv.buffer);
  }
  function exportSfz() {
    const inst = S.inst; if (!inst || !inst.sampledIn.length) return;
    const files = [], lines = [];
    const base = (S.name || 'instrument').replace(/\.(wav|flac|mp3|ogg|oga|opus|aiff?|m4a)$/i, '').replace(/[^\w-]+/g, '_').slice(0, 40);
    lines.push(`// RetroSampler-Export aus „${S.name}“`, `// Originalumfang ${noteName(inst.lo)}–${noteName(inst.hi)}, ${S.experimental ? 'ganzer Tonraum (experimentell)' : 'nur Originalumfang'}`,
      '<control>', 'default_path=samples/', '', '<global>', `ampeg_release=${(+$('rel').value / 1000).toFixed(3)}`, 'ampeg_attack=0.003', '');
    const s = activeKeys();
    s.forEach((k, i) => {
      let lok = i === 0 ? Math.min(k, inst.lo) : Math.floor((s[i - 1] + k) / 2) + 1;
      let hik = i === s.length - 1 ? Math.max(k, inst.hi) : Math.floor((k + s[i + 1]) / 2);
      if (S.experimental) { if (i === 0) lok = 0; if (i === s.length - 1) hik = 127; }
      const e = inst.keys.get(k);
      e.bands.forEach((band, b) => {
        const lov = b === 0 ? 1 : e.bounds[b - 1] + 1, hiv = b === e.bands.length - 1 ? 127 : e.bounds[b];
        band.forEach((c, r) => {
          const n = c.n, [a, bb] = snippetBounds(n);
          const sa = Math.floor(a * S.sr), sb = Math.floor(bb * S.sr);
          const seg = new Float32Array(sb - sa);
          for (let ch = 0; ch < S.buffer.numberOfChannels; ch++) {
            const d = S.buffer.getChannelData(ch);
            for (let j = 0; j < seg.length; j++) seg[j] += d[sa + j] / S.buffer.numberOfChannels;
          }
          const fo = Math.min(seg.length, Math.round(0.02 * S.sr));
          for (let j = 0; j < fo; j++) seg[seg.length - 1 - j] *= j / fo;
          const fname = `${noteName(k).replace('#', 's')}_v${b + 1}_rr${r + 1}.wav`;
          files.push({ name: `${base}/samples/${fname}`, data: wav16(seg, S.sr) });
          const tc = Math.round((targetPitch(k) - srcPitchOf(n)) * 100);
          const tune = tc ? ` tune=${tc}` : '';
          const vol = (20 * Math.log10(normGain(n))).toFixed(1);
          const rand = band.length > 1 ? ` lorand=${(r / band.length).toFixed(3)} hirand=${((r + 1) / band.length).toFixed(3)}` : '';
          lines.push(`<region> sample=${fname} pitch_keycenter=${k} lokey=${lok} hikey=${hik} lovel=${lov} hivel=${hiv}${rand}${tune} volume=${vol}`);
        });
      });
    });
    files.push({ name: `${base}/${base}.sfz`, data: new TextEncoder().encode(lines.join('\n') + '\n') });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(zip(files)); a.download = `${base}_retrosampler.zip`;
    document.body.appendChild(a); a.click(); a.remove();
  }
  $('exportSfz').onclick = exportSfz;

  // ---------- Bedienelemente ----------
  const fmt = {
    sens: (v) => (+v).toFixed(1), minLen: (v) => (+v ? v + ' ms' : 'aus'), minConf: (v) => Math.round(v * 100) + ' %', pre: (v) => v + ' ms', tail: (v) => v + ' ms',
    rel: (v) => v + ' ms', norm: (v) => v + ' %', vel: (v) => v, vol: (v) => v + ' %', scat: (v) => (+v ? v + ' HT' : 'aus'), jit: (v) => (+v ? v + ' ms' : 'aus'),
  };
  const outId = { minLen: 'minLenOut', sens: 'sensOut', minConf: 'confOut', pre: 'preOut', tail: 'tailOut', rel: 'relOut', norm: 'normOut', vel: 'velOut', vol: 'volOut', scat: 'scatOut', jit: 'jitOut' };
  for (const id in fmt) {
    const el = $(id), upd = () => ($(outId[id]).textContent = fmt[id](el.value));
    el.addEventListener('input', upd); upd();
  }
  $('minConf').addEventListener('input', () => S.analysis && rebuild());
  $('poly').addEventListener('change', () => S.analysis && rebuild());
  $('minLen').addEventListener('input', () => S.analysis && rebuild());
  $('vol').addEventListener('input', applyVolume);
  $('reanalyze').onclick = runAnalysis;
  $('expBtn').onclick = () => {
    S.experimental = !S.experimental;
    $('expBtn').classList.toggle('on', S.experimental);
    $('expBtn').textContent = 'Experimentell: ' + (S.experimental ? 'AN' : 'AUS');
    $('expCtl').hidden = !S.experimental;
    drawKeyboard();
  };

  $('pick').onclick = () => $('file').click();
  $('file').onchange = async () => { const f = $('file').files[0]; if (f) loadArrayBuffer(await f.arrayBuffer(), f.name, ''); };
  const drop = $('drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', async (e) => {
    e.preventDefault(); drop.classList.remove('over');
    const f = e.dataTransfer.files[0]; if (f) loadArrayBuffer(await f.arrayBuffer(), f.name, '');
  });
  for (const d of DEMOS) {
    const b = document.createElement('button'); b.textContent = d.label; b.title = d.title;
    b.onclick = async () => {
      ensureCtx();
      setStatus('Lade „' + d.title + '“ …');
      try {
        const r = await fetch(d.url); if (!r.ok) throw new Error('HTTP ' + r.status);
        const credit = `Quelle: <a href="${d.page}" target="_blank" rel="noopener">${d.title}</a>, Wikimedia Commons, ${d.license}.`;
        await loadArrayBuffer(await r.arrayBuffer(), d.title, credit);
      } catch (e) {
        setStatus('Download nicht möglich (' + e.message + '). Lade die Datei über den Link selbst herunter und zieh sie hier hinein.');
        $('credit').innerHTML = `<a href="${d.page}" target="_blank" rel="noopener">${d.title} auf Wikimedia Commons</a>`;
      }
    };
    $('demos').appendChild(b);
  }
  drawKeyboard();
})();
