/* Resonator – Oberfläche */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const NAMES = ['C', 'Cis', 'D', 'Es', 'E', 'F', 'Fis', 'G', 'As', 'A', 'B', 'H'];
  const PADS = [['As-Dur', [44, 56, 63, 68, 72]], ['f-Moll', [41, 53, 60, 68, 72]], ['Des-Dur', [37, 49, 61, 65, 68]],
    ['Es-Dur', [39, 51, 63, 67, 70]], ['C-Dur', [36, 48, 60, 64, 67]], ['e-Moll', [40, 52, 59, 64, 67]]];
  const CTL = [
    ['decay', 'Nachklang', -1.3, 1, 0.01, Math.log10(2.5), (v) => Math.pow(10, v), (v) => v.toFixed(v < 1 ? 2 : 1).replace('.', ',') + ' s'],
    ['strike', 'Anschlag', 0, 1, 0.01, 0.6, (v) => v, (v) => Math.round(v * 100) + ' %'],
    ['bright', 'Helligkeit', 0, 1, 0.01, 0.5, (v) => v, (v) => Math.round(v * 100) + ' %'],
    ['speed', 'Bandtempo', -2, 1, 0.01, 0, (v) => Math.pow(2, v), (v) => Math.round(v * 100) + ' %'],
    ['volume', 'Lautstärke', 0, 1, 0.01, 0.8, (v) => v, (v) => Math.round(v * 100) + ' %'],
  ];
  let ctx, eng, an, loaded = null, pending = {}, hold = false, pad = null, base = 48, ready = false;
  const down = new Map();                                   // Taste -> Anzahl Finger, Tasten, MIDI

  $('ctl').innerHTML = CTL.map(([id, l, a, b, s, v]) => `<label><span>${l}<output id="${id}O"></output></span><input type="range" id="${id}" min="${a}" max="${b}" step="${s}" value="${v}"></label>`).join('');
  const param = (id, v) => { pending[id] = v; if (eng) eng.set(id, v); };
  for (const [id, , , , , , map, fmt] of CTL) {
    const f = () => { const v = map(+$(id).value); $(id + 'O').textContent = fmt(v); param(id, v); };
    $(id).addEventListener('input', f); f();
  }
  $('mix').addEventListener('input', () => param('mix', +$('mix').value)); param('mix', +$('mix').value);

  // ---------- Ton ----------
  // iOS gibt Ton erst nach einer Berührung frei und kennt zusätzlich den Zustand „interrupted“
  function audio() {
    if (!ctx) {
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* nur Safari */ }
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      eng = new Resonator(ctx); an = ctx.createAnalyser(); an.fftSize = 8192; an.smoothingTimeConstant = 0.75; eng.master.connect(an);
      for (const k in pending) eng.set(k, pending[k]);
      if (loaded) eng.load(...loaded);
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    return eng;
  }
  for (const t of ['touchend', 'click', 'keydown']) document.addEventListener(t, () => { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); }, true);
  function begin() { if (!ready) return false; $('start').hidden = true; $('start').style.display = 'none'; audio(); return true; }

  function press(k, vel) {
    if (!begin()) return;
    if (hold && eng.voices.has(k)) { eng.noteOff(k); return paint(); }
    down.set(k, (down.get(k) || 0) + 1); eng.noteOn(k, vel); paint();
  }
  function release(k) {
    const n = (down.get(k) || 0) - 1; if (n > 0) return void down.set(k, n);
    down.delete(k); if (!hold && eng && !(pad != null && PADS[pad][1].includes(k))) eng.noteOff(k); paint();
  }
  function setPad(i) {
    if (!begin()) return;
    const old = pad == null ? [] : PADS[pad][1]; pad = pad === i ? null : i;
    const now = pad == null ? [] : PADS[pad][1];
    for (const k of old) if (!now.includes(k) && !down.has(k)) eng.noteOff(k);
    for (const k of now) eng.noteOn(k, 0.75);
    paint();
  }
  function silence() { pad = null; down.clear(); if (eng) eng.allOff(); paint(); }

  // ---------- Klaviatur ----------
  const black = (k) => [1, 3, 6, 8, 10].includes(k % 12);
  let keys = [];
  function buildKeys() {
    const w = $('kb').clientWidth, n = Math.max(8, Math.min(22, Math.floor(w / 42))), ww = w / n;
    keys = []; let x = 0;
    for (let k = base; x < n || black(k); k++) {
      if (k > 108) break;
      if (black(k)) { if (x < n) keys.push({ k, b: true, x: x * ww - ww * 0.3, w: ww * 0.6 }); else break; }
      else { keys.push({ k, b: false, x: x * ww, w: ww }); x++; }
    }
    $('kb').innerHTML = keys.map((o) => `<div class="k${o.b ? ' b' : ''}" data-k="${o.k}" style="left:${o.x}px;width:${o.w}px">${o.k % 12 ? '' : 'C' + (o.k / 12 - 1)}</div>`).join('');
    $('oct').textContent = `ab C${base / 12 - 1}`; paint();
  }
  function paint() {
    const on = eng ? eng.voices : new Map();
    for (const e of $('kb').children) e.classList.toggle('on', on.has(+e.dataset.k));
    [...$('pads').children].forEach((b, i) => b.setAttribute('aria-pressed', pad === i));
  }
  const at = (e) => {
    const r = $('kb').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (y < 0 || y > r.height) return null;
    const hit = (b) => keys.find((o) => o.b === b && x >= o.x && x < o.x + o.w);
    const o = (y < r.height * 0.6 && hit(true)) || hit(false);
    return o ? { k: o.k, vel: 0.45 + 0.55 * Math.min(1, y / (r.height * (o.b ? 0.6 : 1))) } : null;
  };
  const fingers = new Map();
  $('kb').addEventListener('pointerdown', (e) => {
    e.preventDefault(); const h = at(e); if (!h) return;
    try { $('kb').setPointerCapture(e.pointerId); } catch (x) { /* egal */ }
    fingers.set(e.pointerId, h.k); press(h.k, h.vel);
  });
  $('kb').addEventListener('pointermove', (e) => {              // Glissando
    if (!fingers.has(e.pointerId)) return; const h = at(e), old = fingers.get(e.pointerId);
    if (!h || h.k === old) return; release(old); fingers.set(e.pointerId, h.k); press(h.k, h.vel);
  });
  for (const t of ['pointerup', 'pointercancel']) $('kb').addEventListener(t, (e) => { if (fingers.has(e.pointerId)) { release(fingers.get(e.pointerId)); fingers.delete(e.pointerId); } });
  $('kb').addEventListener('contextmenu', (e) => e.preventDefault());

  const octave = (d) => { base = Math.max(24, Math.min(84, base + 12 * d)); buildKeys(); };
  $('down').onclick = () => octave(-1); $('up').onclick = () => octave(1);
  $('hold').onclick = () => {
    hold = !hold; $('hold').setAttribute('aria-pressed', hold);
    if (!hold && eng) { for (const k of [...eng.voices.keys()]) if (!down.has(k) && !(pad != null && PADS[pad][1].includes(k))) eng.noteOff(k); paint(); }
  };
  $('off').onclick = () => { silence(); if (pending.running) $('running').click(); };
  $('running').onclick = () => { if (!begin()) return; param('running', !pending.running); $('running').setAttribute('aria-pressed', pending.running); };
  $('pads').innerHTML = PADS.map(([n]) => `<button aria-pressed="false">${n}</button>`).join('');
  [...$('pads').children].forEach((b, i) => (b.onclick = () => setPad(i)));
  $('start').onclick = () => { if (pad == null) setPad(0); };

  const CODE = { KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16 };
  const held = new Map();
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.code === 'KeyZ') return octave(-1); if (e.code === 'KeyX') return octave(1);
    if (e.code in CODE) { const k = base + CODE[e.code]; held.set(e.code, k); press(k, 0.8); }
  });
  addEventListener('keyup', (e) => { if (held.has(e.code)) { release(held.get(e.code)); held.delete(e.code); } });
  addEventListener('blur', () => { for (const k of held.values()) release(k); held.clear(); });
  if (navigator.requestMIDIAccess) navigator.requestMIDIAccess().then((m) => {
    const bind = () => m.inputs.forEach((i) => (i.onmidimessage = ({ data: [s, k, v] }) => { s &= 0xf0; if (s === 0x90 && v) press(k, v / 127); else if (s === 0x80 || s === 0x90) release(k); }));
    bind(); m.onstatechange = bind;
  }).catch(() => {});

  // ---------- Laden ----------
  async function load(ab, name) {
    silence(); ready = false; $('status').textContent = `„${name}“ wird vorbereitet …`;
    try {
      const buf = await new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100).decodeAudioData(ab);
      const mono = new Float32Array(buf.length);
      for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < mono.length; i++) mono[i] += d[i] / buf.numberOfChannels; }
      const info = await ResonatorAnalysis.analyze(mono, buf.sampleRate);
      loaded = [buf, mono, info]; if (eng) eng.load(...loaded);
      const ct = Math.round(info.tuning * 100);
      $('status').textContent = `„${name}“, ${Math.floor(buf.duration / 60)}:${String(Math.floor(buf.duration % 60)).padStart(2, '0')} Minuten. Stimmung der Platte: ${ct < 0 ? '−' : '+'}${Math.abs(ct)} Cent, wird beim Abspielen ausgeglichen.`;
    } catch (e) { $('status').textContent = `„${name}“ lässt sich nicht öffnen. MP3, WAV und M4A funktionieren fast immer.`; }
    ready = !!loaded; $('start').disabled = !ready; $('start').textContent = ready ? 'Einschalten' : 'Lade unten eine eigene Aufnahme'; drawWave();
  }
  $('file').onchange = async () => { const f = $('file').files[0]; if (!f) return; $('credit').textContent = ''; load(await f.arrayBuffer(), f.name); $('file').value = ''; };

  // ---------- Anzeige ----------
  const size = (c) => { const d = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight; if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); } const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h]; };
  function drawWave() {
    const [g, w, h] = size($('wave')); if (!loaded) return;
    const { env, rms, duration } = loaded[2], pos = eng ? eng.position() / duration : 0;
    for (let x = 0; x < w; x += 3) {
      let m = 0; for (let i = Math.floor((x / w) * env.length), e = ((x + 3) / w) * env.length; i < e; i++) m = Math.max(m, env[i] || 0);
      const y = Math.min(h - 6, (m / (rms * 4)) * h) + 2; g.fillStyle = x / w < pos ? '#dbe5ff' : '#5b76e6'; g.fillRect(x, (h - y) / 2, 2, y);
    }
    g.fillStyle = '#ff6a45'; g.fillRect(pos * w - 1.5, 0, 3, h); $('wave').setAttribute('aria-valuenow', Math.round(pos * 100));
  }
  const seek = (f) => { if (begin()) { eng.seek(Math.max(0, Math.min(0.999, f)) * loaded[2].duration); drawWave(); } };
  $('wave').addEventListener('click', (e) => { const r = $('wave').getBoundingClientRect(); seek((e.clientX - r.left) / r.width); });
  $('wave').addEventListener('keydown', (e) => { const d = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key]; if (d && loaded && begin()) { e.preventDefault(); seek(eng.position() / loaded[2].duration + d); } });

  const F0 = 55, F1 = 7000, fx = (f, w) => (Math.log(f / F0) / Math.log(F1 / F0)) * w;
  let bins;
  function drawSpec() {
    const [g, w, h] = size($('spec')), base = h - 22;
    g.font = '13px Gabarito, sans-serif'; g.fillStyle = '#a9bcff'; g.textAlign = 'center';
    for (let m = 36; m < 108; m += 12) { const x = fx(ResonatorAnalysis.midiHz(m), w); g.fillText('C' + (m / 12 - 1), x, h - 6); }
    let level = () => 0;
    if (an) {
      bins = bins || new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(bins);
      const df = ctx.sampleRate / an.fftSize;
      level = (a, b) => { let m = -140; for (let i = Math.floor(a / df), e = Math.max(i + 1, Math.ceil(b / df)); i < e; i++) m = Math.max(m, bins[i]); return Math.max(0, Math.min(1, (m + 95) / 70)); };
    }
    const tuned = [];
    if (eng) for (const v of [...eng.tail, ...eng.voices.values()]) v.plan.forEach((o, i) => tuned.push([fx(o.f, w), i]));
    const step = 5;
    for (let x = 0; x < w; x += step) {
      const a = F0 * Math.pow(F1 / F0, x / w), b = F0 * Math.pow(F1 / F0, (x + step) / w), y = 2 + level(a, b) * (base - 12);
      const hit = tuned.some(([t]) => t >= x && t < x + step);
      g.fillStyle = hit ? '#ff6a45' : '#5b76e6'; g.fillRect(x, base - y, step - 2, y);
    }
  }
  let last = 0;
  (function loop(t) {
    if (t - last > 32 && !document.hidden) { last = t; drawSpec(); if (eng && eng.src) drawWave(); }
    requestAnimationFrame(loop);
  })(0);
  addEventListener('resize', () => { buildKeys(); drawWave(); });

  buildKeys();
  const D = window.RESONATOR_DEMO;
  if (D) {
    const a = document.createElement('a'); a.href = D.page; a.textContent = D.title; $('credit').append('Aufnahme: ', a, `, Wikimedia Commons, ${D.license}.`);
    load(Uint8Array.from(atob(D.mp3), (c) => c.charCodeAt(0)).buffer, D.title);
  } else load(new ArrayBuffer(0), 'Demo');
  window.resonatorUI = { get engine() { return eng; }, get loaded() { return loaded; } };
})();
