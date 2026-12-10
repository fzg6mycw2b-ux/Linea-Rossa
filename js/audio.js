// Procedural audio: synthesised engine loops (crossfaded by rpm & load), turbo, tyres, wind, impacts, UI.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const PATTERNS = {
  v8: { amp: [1, 0.68, 0.96, 0.74, 1, 0.7, 0.9, 0.8], jit: [0, 0.04, -0.03, 0.05, 0, -0.04, 0.03, -0.05] },
  v6tt: { amp: [1, 0.9, 0.97, 0.88, 1, 0.92], jit: [0, 0.02, -0.02, 0.01, 0, -0.01] },
  i6tt: { amp: [1, 0.96, 0.98, 0.95, 1, 0.97], jit: [0, 0, 0, 0, 0, 0] },
  flat6: { amp: [1, 0.85, 1, 0.85, 1, 0.85], jit: [0, 0.03, 0, 0.03, 0, 0.03] },
  v10: { amp: [1, 0.86, 0.95, 0.9, 0.98, 0.88, 1, 0.85, 0.96, 0.9], jit: [0, 0.02, -0.01, 0.02, 0, -0.02, 0.01, 0.02, -0.01, 0] },
  i4: { amp: [1, 0.92, 0.97, 0.9], jit: [0, 0.01, 0, 0.01] },
  v8fp: { amp: [1, 0.9, 1, 0.9, 1, 0.9, 1, 0.9], jit: [0, 0.01, 0, 0.01, 0, 0.01, 0, 0.01] }, // flat-plane V8: even firing, raspy
  v12: { amp: [1, 0.95, 0.98, 0.94, 1, 0.96, 0.99, 0.94, 1, 0.95, 0.98, 0.95], jit: [0, 0.01, 0, -0.01, 0, 0.01, 0, -0.01, 0, 0.01, 0, -0.01] },
};

function genEngine(ctx, snd, baseRpm, load, high) {
  const sr = ctx.sampleRate;
  const cyl = snd.cyl;
  const cyc = 120 / baseRpm;
  const nCyc = Math.max(6, Math.round(0.42 / cyc));
  const len = Math.round(cyc * nCyc * sr);
  const d = new Float32Array(len);
  const pat = PATTERNS[snd.type] || PATTERNS.v6tt;
  const rnd = mulberry(snd.res * 7 + (load ? 1 : 2) + (high ? 5 : 0));
  const f1 = snd.res * (high ? 1.35 : 1);
  const f2 = f1 * (2.6 + snd.bright * 0.8);
  const f0 = 55 + cyl * 4;
  const tau1 = high ? 0.0032 : 0.0055, tau2 = 0.0016, tau0 = high ? 0.006 : 0.011;
  const gap = cyc / cyl;
  const dur = Math.min(gap * 3, 0.045);
  const loadAmp = load ? 1 : 0.5;
  for (let c = 0; c < nCyc; c++) {
    for (let k = 0; k < cyl; k++) {
      const t0 = (c * cyl + k) * gap + (pat.jit[k] || 0) * gap + (rnd() - 0.5) * snd.rough * gap * 0.06;
      const amp = (pat.amp[k] || 1) * (1 + (rnd() - 0.5) * snd.rough * 0.45) * loadAmp;
      const n0 = Math.floor(t0 * sr), n1 = Math.floor((t0 + dur) * sr);
      const nb = load ? (0.35 + 0.6 * snd.bright) : 0.18;
      const ph = rnd() * 6.28;
      for (let n = n0; n < n1; n++) {
        const t = n / sr - t0;
        if (t < 0) continue;
        const e1 = Math.exp(-t / tau1), e2 = Math.exp(-t / tau2), e0 = Math.exp(-t / tau0);
        let v = Math.sin(6.2832 * f1 * t + ph) * e1 * 0.9
          + Math.sin(6.2832 * f2 * t) * e2 * (0.12 + snd.bright * 0.26) * (load ? 1 : 0.4)
          + Math.sin(6.2832 * f0 * t) * e0 * 1.1
          + (rnd() * 2 - 1) * Math.exp(-t / 0.0016) * nb * 0.4;
        d[((n % len) + len) % len] += v * amp;
      }
    }
  }
  // DC removal (one-pole highpass) + optional lowpass for off-load
  let prevX = 0, prevY = 0, lp = 0;
  const a = 0.995, lpA = load ? 0.5 : 0.3;      // one-pole lowpass: ~4.9 kHz on-load, ~2.5 kHz off-load
  // run twice so the filters are in steady state across the loop point
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < len; i++) {
      const x = d[i];
      const y = x - prevX + a * prevY; prevX = x; prevY = y;
      lp += (y - lp) * lpA;
      if (pass === 1) d[i] = lp;
    }
  }
  let peak = 0;
  const drive = load ? 1.5 : 1.15;
  for (let i = 0; i < len; i++) { d[i] = Math.tanh(d[i] * drive); peak = Math.max(peak, Math.abs(d[i])); }
  for (let i = 0; i < len; i++) d[i] *= 0.85 / (peak || 1);
  const buf = ctx.createBuffer(1, len, sr);
  buf.copyToChannel(d, 0);
  return buf;
}

export class AudioSys {
  constructor() { this.ctx = null; this.volume = 0.8; this.cache = {}; this.voices = new Set(); }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return true; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try { this.ctx = new AC(); } catch (e) { return false; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = this.gainFor(this.volume);
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -16; this.comp.ratio.value = 4; this.comp.attack.value = 0.004; this.comp.release.value = 0.2;
    // glue compressor, then a brick-wall-ish limiter as a safety net so stacked crashes never clip
    this.limit = c.createDynamicsCompressor();
    this.limit.threshold.value = -2; this.limit.knee.value = 0; this.limit.ratio.value = 20; this.limit.attack.value = 0.001; this.limit.release.value = 0.12;
    this.master.connect(this.comp); this.comp.connect(this.limit); this.limit.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
    // noise buffers
    const n = c.sampleRate * 2;
    this.noise = c.createBuffer(1, n, c.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.brown = c.createBuffer(1, n, c.sampleRate);
    const b = this.brown.getChannelData(0); let last = 0; for (let i = 0; i < n; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
    if (c.state === 'suspended') c.resume().catch(() => {});
    return true;
  }
  // sliders feel even when squared: a linear amplitude slider does nearly nothing over most of its travel
  gainFor(v) { return v <= 0 ? 0 : v * v * 1.2; }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.setTargetAtTime(this.gainFor(v), this.ctx.currentTime, 0.05); }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); }

  buffers(spec) {
    if (this.cache[spec.id]) return this.cache[spec.id];
    const s = spec.sound;
    const lowRpm = 1300, highRpm = Math.round(spec.redline * 0.62), ctx = this.ctx;
    let lowOff = null;
    const r = {
      lowRpm, highRpm,
      lowOn: genEngine(this.ctx, s, lowRpm, true, false),
      // only the player's voice uses the off-throttle low layer, so rivals never pay for synthesising it
      get lowOff() { return lowOff || (lowOff = genEngine(ctx, s, lowRpm, false, false)); },
      highOn: genEngine(this.ctx, s, highRpm, true, true), highOff: genEngine(this.ctx, s, highRpm, false, true),
    };
    this.cache[spec.id] = r;
    return r;
  }

  noiseSrc(brown = false) { const s = this.ctx.createBufferSource(); s.buffer = brown ? this.brown : this.noise; s.loop = true; s.loopStart = Math.random(); return s; }

  createVoice(spec, player) { if (!this.ctx) return null; const v = new CarVoice(this, spec, player); this.voices.add(v); return v; }

  // ---- one-shots ----
  env(node, t, peak, a, dcy) { node.gain.setValueAtTime(0.0001, t); node.gain.linearRampToValueAtTime(peak, t + a); node.gain.exponentialRampToValueAtTime(0.0001, t + a + dcy); }
  blowoff(amount = 1) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    const src = this.noiseSrc(); const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.9;
    const g = c.createGain(); const am = c.createGain(); am.gain.value = 0.6;
    const lfo = c.createOscillator(); lfo.frequency.value = 24; const lg = c.createGain(); lg.gain.value = 0.4; lfo.connect(lg); lg.connect(am.gain);
    src.connect(bp); bp.connect(am); am.connect(g); g.connect(this.sfx);
    bp.frequency.setValueAtTime(3400, t); bp.frequency.exponentialRampToValueAtTime(1300, t + 0.5);
    this.env(g, t, 0.28 * amount, 0.008, 0.55);
    src.start(t); lfo.start(t); src.stop(t + 0.7); lfo.stop(t + 0.7);
  }
  pop(strength = 1, pan = 0) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    const src = this.noiseSrc(); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + Math.random() * 1400;
    const g = c.createGain(); const p = c.createStereoPanner(); p.pan.value = pan;
    src.connect(lp); lp.connect(g); g.connect(p); p.connect(this.sfx);
    this.env(g, t, 0.55 * strength, 0.002, 0.06 + Math.random() * 0.05);
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.08);
    const og = c.createGain(); o.connect(og); og.connect(p); this.env(og, t, 0.5 * strength, 0.002, 0.09);
    src.start(t); src.stop(t + 0.2); o.start(t); o.stop(t + 0.2);
  }
  shiftClunk() {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    const src = this.noiseSrc(true); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 330 + Math.random() * 140;
    const g = c.createGain(); src.connect(lp); lp.connect(g); g.connect(this.sfx); this.env(g, t, 0.25, 0.003, 0.08);
    src.start(t); src.stop(t + 0.15);
  }
  crash(intensity = 1, scrape = false) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    const k = clamp(intensity, 0.1, 1.5);
    const src = this.noiseSrc(); src.playbackRate.value = 0.85 + Math.random() * 0.3; // no two knocks identical
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = (scrape ? 3000 : 900) * (0.8 + Math.random() * 0.4);
    const g = c.createGain(); src.connect(lp); lp.connect(g); g.connect(this.sfx); this.env(g, t, 0.7 * k * (0.85 + Math.random() * 0.3), 0.003, scrape ? 0.25 : 0.35);
    src.start(t); src.stop(t + 0.5);
    for (const f of [180, 410, 720, 1260]) {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f * (0.9 + Math.random() * 0.2);
      const og = c.createGain(); o.connect(og); og.connect(this.sfx); this.env(og, t, 0.08 * k, 0.002, 0.25 + Math.random() * 0.3);
      o.start(t); o.stop(t + 0.7);
    }
  }
  beep(go = false) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'square'; o.frequency.value = go ? 1320 : 660;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
    const g = c.createGain(); o.connect(lp); lp.connect(g); g.connect(this.sfx);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.16, t + 0.01); g.gain.setValueAtTime(0.16, t + (go ? 0.5 : 0.2)); g.gain.exponentialRampToValueAtTime(0.0001, t + (go ? 0.75 : 0.3));
    o.start(t); o.stop(t + 0.8);
  }
  click() {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.frequency.setValueAtTime(900, t); o.frequency.exponentialRampToValueAtTime(500, t + 0.05);
    const g = c.createGain(); o.connect(g); g.connect(this.sfx); this.env(g, t, 0.08, 0.002, 0.06); o.start(t); o.stop(t + 0.1);
  }
  chime() {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime;
    [880, 1108.7, 1318.5].forEach((f, i) => { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = c.createGain(); o.connect(g); g.connect(this.sfx); this.env(g, t + i * 0.07, 0.09, 0.005, 0.5); o.start(t + i * 0.07); o.stop(t + i * 0.07 + 0.6); });
  }

  // ambience bed (sea / mountain wind)
  ambience(kind) {
    if (!this.ctx) return;
    this.stopAmbience(); // also stops the lfo and the constant source, which the old inline stop left running
    const c = this.ctx;
    if (kind === 'citta') { // distant city: low traffic rumble with a slow swell, a faint high hum on top
      const src = this.noiseSrc(true), f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 220; f.Q.value = 0.4;
      const g = c.createGain(); g.gain.value = 0;
      const lfo = c.createOscillator(); lfo.frequency.value = 0.07; const lg = c.createGain(); lg.gain.value = 0.035; lfo.connect(lg); lg.connect(g.gain);
      const hum = c.createOscillator(); hum.type = 'sine'; hum.frequency.value = 100; const hg = c.createGain(); hg.gain.value = 0.004; hum.connect(hg); hg.connect(this.master);
      src.connect(f); f.connect(g); g.connect(this.master);
      const base = c.createConstantSource ? c.createConstantSource() : null;
      if (base) { base.offset.value = 0.09; base.connect(g.gain); base.start(); }
      src.start(); lfo.start(); hum.start();
      this.amb = { src, lfo, base, g, hum };
      return;
    }
    const src = this.noiseSrc(kind === 'riviera');
    const f = c.createBiquadFilter(); f.type = kind === 'riviera' ? 'lowpass' : 'bandpass'; f.frequency.value = kind === 'riviera' ? 420 : 700; f.Q.value = 0.6;
    const g = c.createGain(); g.gain.value = 0.0;
    const lfo = c.createOscillator(); lfo.frequency.value = kind === 'riviera' ? 0.11 : 0.05; const lg = c.createGain(); lg.gain.value = kind === 'riviera' ? 0.05 : 0.025;
    lfo.connect(lg); lg.connect(g.gain);
    src.connect(f); f.connect(g); g.connect(this.master);
    const base = c.createConstantSource ? c.createConstantSource() : null;
    if (base) { base.offset.value = kind === 'riviera' ? 0.07 : 0.035; base.connect(g.gain); base.start(); }
    src.start(); lfo.start();
    this.amb = { src, lfo, base, g };
  }
  stopAmbience() { if (this.amb) { try { this.amb.src.stop(); this.amb.lfo.stop(); this.amb.base && this.amb.base.stop(); this.amb.hum && this.amb.hum.stop(); } catch (e) {} this.amb = null; } }
}

class CarVoice {
  constructor(sys, spec, player) {
    this.sys = sys; this.spec = spec; this.player = player;
    const c = sys.ctx;
    const B = sys.buffers(spec);
    this.B = B;
    this.out = c.createGain(); this.out.gain.value = 0;
    this.pan = c.createStereoPanner();
    this.filter = c.createBiquadFilter(); this.filter.type = 'lowpass'; this.filter.Q.value = 0.5;
    this.shaper = c.createWaveShaper();
    const curve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(x * 1.3); }
    this.shaper.curve = curve;
    // tone shaping after the saturation: warm up the low mids, tame the 3-5 kHz bite phone speakers exaggerate
    this.body = c.createBiquadFilter(); this.body.type = 'peaking'; this.body.frequency.value = 230; this.body.Q.value = 0.7; this.body.gain.value = 3;
    this.bite = c.createBiquadFilter(); this.bite.type = 'peaking'; this.bite.frequency.value = 3000; this.bite.Q.value = 0.8; this.bite.gain.value = -3.5;
    this.air = c.createBiquadFilter(); this.air.type = 'highshelf'; this.air.frequency.value = 4500; this.air.gain.value = -4.5;
    this.filter.connect(this.shaper); this.shaper.connect(this.body); this.body.connect(this.bite); this.bite.connect(this.air); this.air.connect(this.out); this.out.connect(this.pan); this.pan.connect(sys.master);
    this.layers = {};
    const keys = player ? ['lowOn', 'lowOff', 'highOn', 'highOff'] : ['lowOn', 'highOn', 'highOff'];
    for (const k of keys) {
      const src = c.createBufferSource(); src.buffer = B[k]; src.loop = true;
      const g = c.createGain(); g.gain.value = 0;
      src.connect(g); g.connect(this.filter);
      src.start(c.currentTime + Math.random() * 0.05);
      this.layers[k] = { src, g, base: k.startsWith('low') ? B.lowRpm : B.highRpm };
    }
    // intake / induction roar
    this.intake = sys.noiseSrc(); this.intakeF = c.createBiquadFilter(); this.intakeF.type = 'bandpass'; this.intakeF.Q.value = 1.2;
    this.intakeG = c.createGain(); this.intakeG.gain.value = 0;
    this.intake.connect(this.intakeF); this.intakeF.connect(this.intakeG); this.intakeG.connect(this.out); this.intake.start();
    if (spec.turbo || spec.supercharger) {
      this.turbo = c.createOscillator(); this.turbo.type = spec.supercharger ? 'triangle' : 'sine';
      this.blower = !!spec.supercharger;
      this.turboG = c.createGain(); this.turboG.gain.value = 0;
      this.turbo.connect(this.turboG); this.turboG.connect(this.pan); this.turbo.start();
    }
    if (player) {
      // tyres
      this.sq = sys.noiseSrc(); this.sqF = c.createBiquadFilter(); this.sqF.type = 'bandpass'; this.sqF.Q.value = 7;
      this.sqO = c.createOscillator(); this.sqO.type = 'triangle'; this.sqO2 = c.createOscillator(); this.sqO2.type = 'sawtooth';
      this.sqOF = c.createBiquadFilter(); this.sqOF.type = 'bandpass'; this.sqOF.Q.value = 4; this.sqOF.frequency.value = 1100;
      this.vib = c.createOscillator(); this.vib.frequency.value = 9; this.vibG = c.createGain(); this.vibG.gain.value = 35; this.vib.connect(this.vibG); this.vibG.connect(this.sqO.frequency); this.vibG.connect(this.sqO2.frequency);
      this.sqG = c.createGain(); this.sqG.gain.value = 0;
      this.sq.connect(this.sqF); this.sqF.connect(this.sqG);
      const og = c.createGain(); og.gain.value = 0.35; this.sqO.connect(og); this.sqO2.connect(og); og.connect(this.sqOF); this.sqOF.connect(this.sqG);
      this.sqG.connect(sys.master);
      this.sq.start(); this.sqO.start(); this.sqO2.start(); this.vib.start();
      // wind
      this.wind = sys.noiseSrc(); this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.Q.value = 0.4;
      this.windG = c.createGain(); this.windG.gain.value = 0; this.wind.connect(this.windF); this.windF.connect(this.windG); this.windG.connect(sys.master); this.wind.start();
      // road / surface
      this.road = sys.noiseSrc(true); this.roadF = c.createBiquadFilter(); this.roadF.type = 'lowpass'; this.roadF.frequency.value = 180;
      this.roadG = c.createGain(); this.roadG.gain.value = 0; this.road.connect(this.roadF); this.roadF.connect(this.roadG); this.roadG.connect(sys.master); this.road.start();
      this.dirt = sys.noiseSrc(); this.dirtF = c.createBiquadFilter(); this.dirtF.type = 'bandpass'; this.dirtF.frequency.value = 900; this.dirtF.Q.value = 0.7;
      this.dirtG = c.createGain(); this.dirtG.gain.value = 0; this.dirt.connect(this.dirtF); this.dirtF.connect(this.dirtG); this.dirtG.connect(sys.master); this.dirt.start();
      this.curb = c.createOscillator(); this.curb.type = 'square'; this.curbF = c.createBiquadFilter(); this.curbF.type = 'lowpass'; this.curbF.frequency.value = 260;
      this.curbG = c.createGain(); this.curbG.gain.value = 0; this.curb.connect(this.curbF); this.curbF.connect(this.curbG); this.curbG.connect(sys.master); this.curb.start();
    }
    this.load = 0; this.popT = 0; this.liftT = 0;
  }

  // Writes a parameter straight to its smoothed value instead of scheduling a setTargetAtTime every frame: WebKit keeps every scheduled
  // automation event on the parameter's timeline and walks the list, so ~25 events per voice per frame (six voices, 60 fps) made the
  // audio thread slower and slower the longer a race ran. This is the same one-pole glide done here (time constant tc), with no events.
  ap(p, target, tc, dt) {
    const v = p._v === undefined || !(dt > 0) ? target : p._v + (target - p._v) * (1 - Math.exp(-dt / tc));
    p._v = v; p.value = v;
  }
  update(s) {
    // s: {rpm, throttle, boost, speed, slip, surface, onCurb, dist, pan, doppler, limiter}
    const sp = this.spec, tc = 0.03, dt = s.dt > 0 ? Math.min(s.dt, 0.1) : (s.dt === 0 ? 0 : 1 / 60);
    const rpm = clamp(s.rpm, sp.idle * 0.8, sp.limiter + 200);
    this.load += ((s.throttle > 0.05 ? 0.25 + s.throttle * 0.75 : 0) - this.load) * 0.25;
    const L = this.load;
    const hiMix = clamp((rpm - this.B.lowRpm * 1.7) / (Math.max(100, this.B.highRpm * 0.95 - this.B.lowRpm * 1.7)), 0, 1);
    const lo = Math.cos(hiMix * Math.PI / 2), hi = Math.sin(hiMix * Math.PI / 2);
    const dop = s.doppler || 1;
    for (const k in this.layers) {
      const ly = this.layers[k];
      this.ap(ly.src.playbackRate, clamp(rpm / ly.base * dop, 0.25, 6), 0.012, dt);
      const on = k.endsWith('On');
      const mix = (k.startsWith('low') ? lo : hi) * (this.player ? (on ? 0.25 + L * 0.75 : 1 - L * 0.85) : (on ? 1 : 0.5 - L * 0.4));
      this.ap(ly.g.gain, mix, tc, dt);
    }
    const r = rpm / sp.redline;
    this.ap(this.filter.frequency, 300 + rpm * (0.32 + 0.4 * L) + L * 1100 * sp.sound.bright, tc, dt);
    this.ap(this.intakeF.frequency, 300 + rpm * 0.35, tc, dt);
    this.ap(this.intakeG.gain, L * r * 0.12, tc, dt);
    let vol = (0.32 + 0.3 * L + 0.28 * r);
    if (!this.player) { const d = s.dist || 0; vol *= 0.85 / (1 + (d / 14) ** 1.6); }
    this.ap(this.out.gain, vol * (s.master ?? 1), tc, dt);
    this.ap(this.pan.pan, clamp(s.pan || 0, -0.9, 0.9), 0.05, dt);
    if (this.turbo) {
      const far = (s.master ?? 1) * (this.player ? 1 : 0.85 / (1 + ((s.dist || 0) / 14) ** 1.6));
      if (this.blower) { // supercharger: belt-driven, so its whine tracks the revs and swells with throttle
        this.ap(this.turbo.frequency, 500 + r * 3300, 0.03, dt);
        this.ap(this.turboG.gain, (0.3 + 0.7 * L) * r * r * (this.player ? 0.014 : 0.005) * far, 0.05, dt);
      } else {
        const b = clamp(s.boost, 0, 1);
        this.ap(this.turbo.frequency, 900 + b * r * 2600, 0.05, dt);
        this.ap(this.turboG.gain, b * b * r * (this.player ? 0.018 : 0.006) * far, 0.05, dt);
      }
    }
    if (this.player) {
      const v = s.speed;
      const slip = clamp(s.slip, 0, 1) * (s.surface <= 1 ? 1 : 0.15) * clamp(v / 5, 0, 1);
      this.ap(this.sqF.frequency, 900 + slip * 500 + v * 3, 0.05, dt);
      this.ap(this.sqO.frequency, 780 + v * 2 + slip * 160, 0.05, dt);
      this.ap(this.sqO2.frequency, 1180 + v * 2.5, 0.05, dt);
      this.ap(this.sqG.gain, Math.pow(slip, 1.4) * 0.3, 0.04, dt);
      this.ap(this.windF.frequency, 400 + v * 12, 0.1, dt);
      this.ap(this.windG.gain, Math.pow(v / 85, 2) * 0.22, 0.1, dt);
      this.ap(this.roadG.gain, clamp(v / 70, 0, 1) * 0.12, 0.1, dt);
      const off = s.surface >= 2;
      this.ap(this.dirtG.gain, off ? clamp(v / 25, 0, 1) * (s.surface === 3 ? 0.34 : 0.2) : 0, 0.05, dt);
      this.ap(this.dirtF.frequency, s.surface === 3 ? 1500 : 650, 0.05, dt);
      this.ap(this.curb.frequency, Math.max(8, v / 1.0), 0.02, dt);
      this.ap(this.curbG.gain, s.onCurb ? clamp(v / 20, 0, 1) * 0.3 : 0, 0.02, dt);
      // overrun crackle
      if (s.throttle < 0.05 && r > 0.45) this.liftT += s.dt; else this.liftT = 0;
      if (this.liftT > 0.05 && this.liftT < 1.6) {
        this.popT -= s.dt;
        if (this.popT <= 0) { this.popT = 0.04 + Math.random() * 0.18; if (Math.random() < 0.55) this.sys.pop(0.35 + Math.random() * 0.6 * r, (Math.random() - 0.5) * 0.4); }
      }
    }
  }

  dispose() {
    const all = [this.intake, this.turbo, this.sq, this.sqO, this.sqO2, this.vib, this.wind, this.road, this.dirt, this.curb, ...Object.values(this.layers).map(l => l.src)];
    for (const n of all) if (n) { try { n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} }
    try { this.out.disconnect(); this.pan.disconnect(); } catch (e) {}
    this.sys.voices.delete(this);
  }
}
