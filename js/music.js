// Menu music: a synthwave "night drive" played live with Web Audio (no audio files). Style recipe from the TuneFrames
// chillwave/retrowave guide: ~100 BPM in A minor, a 16th-note arpeggio through chorus and a dotted-eighth ping-pong
// delay, a plucked saw bass, four-on-the-floor kick with a gated-reverb snare on 2 and 4, 16th hats, a detuned saw pad
// that pumps with the kick, and a written lead melody in the chorus. Sections (intro, verse, chorus, breakdown) follow
// each other with some chance, with fills, risers and crashes at the joins, so it plays like a song rather than a loop
// (audio-design skill: own bus and slider, squared; variation instead of one repeating loop).
const BPM = 100, SPB = 60 / BPM, BAR = SPB * 4, S16 = SPB / 4;
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
const pick = a => a[(Math.random() * a.length) | 0];
// chord: bass root + pad voicing (A minor)
const CH = {
  Am: [33, [57, 60, 64, 71]], F: [29, [57, 60, 65, 67]], C: [36, [55, 60, 64, 67]],
  G: [31, [55, 59, 62, 67]], Em: [28, [55, 59, 64, 66]], Dm: [38, [57, 62, 65, 69]],
};
const PROG = {
  intro: ['Am', 'F', 'C', 'G'], verse: ['Am', 'F', 'C', 'G'], break: ['Dm', 'F', 'C', 'G'],
  chorus: [['F', 'G', 'Em', 'Am'], ['F', 'G', 'Am', 'Am']], // first pass, second pass
};
const LEN = { intro: 4, verse: 8, chorus: 8, break: 4 };
// lead phrases, [beat, midi, beats] per bar; 1st-pass phrases fit F G Em Am, 2nd-pass ones F G Am Am
const LEAD1 = [
  [[[0, 69, 1], [1, 72, 1], [2, 76, 2]], [[0, 74, 1.5], [1.5, 71, 0.5], [2, 74, 1], [3, 79, 1]], [[0, 76, 2], [2, 74, 1], [3, 71, 1]], [[0, 72, 1], [1, 69, 2.5]]],
  [[[0, 81, 1.5], [1.5, 79, 0.5], [2, 77, 1], [3, 76, 1]], [[0, 74, 2], [2, 71, 1], [3, 74, 1]], [[0, 79, 1.5], [1.5, 76, 0.5], [2, 71, 2]], [[0, 76, 1], [1, 72, 1], [2, 69, 1.5]]],
];
const LEAD2 = [
  [[[0, 72, 1], [1, 69, 0.5], [1.5, 72, 0.5], [2, 77, 2]], [[0, 76, 1], [1, 74, 1], [2, 71, 1], [3, 74, 1]], [[0, 76, 3], [3, 74, 0.5], [3.5, 72, 0.5]], [[0, 69, 2.5]]],
  [[[0, 77, 1], [1, 76, 1], [2, 72, 2]], [[0, 74, 1], [1, 76, 1], [2, 79, 2]], [[0, 81, 2], [2, 79, 1], [3, 76, 1]], [[0, 76, 1], [1, 72, 1], [2, 69, 2]]],
];
// arpeggio orders over the chord's tones an octave up (index 4 = top note an octave above the first), -1 = rest
const ARPS = {
  up: [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3],
  wave: [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1],
  broken: [0, 2, 1, 3, 2, 4, 3, 1, 0, 2, 1, 3, 2, 4, 3, 2],
  sparse: [0, -1, 2, -1, 1, -1, 3, -1, 4, -1, 2, -1, 3, -1, 1, -1],
};

export class MenuMusic {
  constructor(sys) { this.sys = sys; this.on = false; this.level = 0.6; this.timer = 0; this.err = ''; this.bars = 0; }
  // one line for Settings: what the music is doing right now
  status() {
    const c = this.sys.ctx;
    if (this.err) return 'Music error: ' + this.err;
    if (!c) return 'Music is waiting for your first tap.';
    if (c.state !== 'running') return 'Phone audio is ' + c.state + '. Tap the screen, and check the silent switch and volume.';
    if (!this.on) return 'Music plays on the main menu.';
    return this.bars ? 'Music playing (bar ' + this.bars + ').' : 'Music starting…';
  }

  build() {
    const c = this.sys.ctx;
    const gain = (v, to) => { const g = c.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    this.bus = gain(0, this.sys.master);
    this.duck = gain(1, this.bus);
    this.pump = gain(1, this.duck); // synths dip with the kick
    // hall: dark stereo tail
    const hall = c.createConvolver(); hall.buffer = this.ir(2.8, 3, 0.75); hall.connect(this.pump);
    this.hall = gain(1, hall);
    // gated reverb for the snare: dense, flat, then cut short (the 80s drum sound)
    const gate = c.createConvolver(); gate.buffer = this.ir(0.32, 0, 0.4, true); gate.connect(this.duck);
    this.gated = gain(0.55, gate);
    // dotted-eighth ping-pong delay
    const dl = c.createDelay(1), dr = c.createDelay(1), lp = c.createBiquadFilter(), merge = c.createChannelMerger(2);
    dl.delayTime.value = dr.delayTime.value = SPB * 0.75;
    lp.type = 'lowpass'; lp.frequency.value = 2600;
    dl.connect(merge, 0, 0); dr.connect(merge, 0, 1);
    dl.connect(lp); lp.connect(gain(0.42, dr)); dr.connect(gain(0.42, dl));
    merge.connect(this.pump); merge.connect(gain(0.35, this.hall));
    this.delay = dl;
    // stereo chorus for pad and arp
    this.chorus = gain(1, this.pump);
    const cm = c.createChannelMerger(2); cm.connect(this.pump);
    this.lfos = [];
    for (let i = 0; i < 2; i++) {
      const d = c.createDelay(0.05), lfo = c.createOscillator(), lg = gain(0.0032);
      d.delayTime.value = i ? 0.0148 : 0.0112; lfo.frequency.value = i ? 0.47 : 0.61;
      lfo.connect(lg); lg.connect(d.delayTime); lfo.start(); this.lfos.push(lfo);
      this.chorus.connect(d); d.connect(gain(0.8)).connect(cm, 0, i);
    }
    // instrument buses
    this.padBus = gain(1, this.chorus); this.padBus.connect(gain(0.5, this.hall));
    this.arpBus = gain(1, this.chorus); this.arpBus.connect(gain(0.45, this.delay)); this.arpBus.connect(gain(0.25, this.hall));
    this.leadBus = gain(1, this.pump); this.leadBus.connect(gain(0.35, this.delay)); this.leadBus.connect(gain(0.45, this.hall));
    this.bassBus = gain(1, this.pump);
    this.drums = gain(1, this.duck);
  }
  // generated impulse response: stereo noise, exponential decay (or flat then cut for a gated room), one-pole darkening
  ir(sec, decay, dark, gated = false) {
    const c = this.sys.ctx, n = Math.floor(c.sampleRate * sec), b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let y = 0;
      for (let i = 0; i < n; i++) {
        const u = i / n, env = gated ? (u < 0.85 ? 1 - u * 0.4 : (1 - u) / 0.15 * 0.66) : Math.pow(1 - u, decay);
        y += (1 - dark) * ((Math.random() * 2 - 1) - y); d[i] = y * env;
      }
    }
    return b;
  }

  // level 0..1 from the Music slider (squared, like the master volume)
  setLevel(v) { this.level = v; if (this.bus && this.on) this.bus.gain.setTargetAtTime(this.gain(), this.sys.ctx.currentTime, 0.1); }
  gain() { return this.level <= 0 ? 0 : this.level * this.level * 1.05; }

  start() {
    const c = this.sys.ctx; if (!c || this.on) return;
    if (!this.bus) { try { this.build(); } catch (e) { this.err = 'setup: ' + (e && e.message || e); console.error(e); return; } }
    this.on = true;
    clearTimeout(this.stopT);
    this.bus.gain.cancelScheduledValues(c.currentTime);
    this.bus.gain.setValueAtTime(this.bus.gain.value, c.currentTime);
    this.bus.gain.linearRampToValueAtTime(this.gain(), c.currentTime + 2.5);
    if (!this.timer) { this.sec = null; this.next = c.currentTime + 0.12; this.timer = setInterval(() => this.tick(), 50); }
  }
  stop(fade = 1.2) {
    const c = this.sys.ctx; if (!c || !this.on) return;
    this.on = false;
    this.bus.gain.cancelScheduledValues(c.currentTime);
    this.bus.gain.setValueAtTime(this.bus.gain.value, c.currentTime);
    this.bus.gain.linearRampToValueAtTime(0, c.currentTime + fade);
    clearTimeout(this.stopT);
    this.stopT = setTimeout(() => { if (!this.on) { clearInterval(this.timer); this.timer = 0; } }, fade * 1000 + 100);
  }
  // dip under the showcase engine when it revs
  duckTo(x) { if (!this.duck || x === this.ducked) return; this.ducked = x; this.duck.gain.setTargetAtTime(x, this.sys.ctx.currentTime, x < 1 ? 0.05 : 0.4); }

  tick() {
    const c = this.sys.ctx;
    if (c.state !== 'running') { this.next = c.currentTime + 0.1; return; }
    if (this.next < c.currentTime - 0.2) this.next = c.currentTime + 0.05; // fell behind (tab asleep): pick up cleanly
    while (this.next < c.currentTime + 0.35) {
      try { this.playBar(this.next); this.bars++; } catch (e) { this.err = 'bar ' + this.bars + ': ' + (e && e.message || e); console.error(e); }
      this.next += BAR; // a failed bar is skipped, not retried forever
    }
  }

  // ---- arrangement ----
  section(kind) {
    const after = { intro: ['verse'], verse: ['chorus'], chorus: ['break', 'verse'], break: ['chorus', 'verse'] }[kind];
    return { kind, bar: 0, len: LEN[kind], then: pick(after), arp: kind === 'intro' ? 'sparse' : pick(['up', 'wave', 'broken']),
      leads: [pick(LEAD1), pick(LEAD2)], up: Math.random() < 0.25 ? 12 : 0 };
  }
  playBar(t0) {
    if (!this.sec || this.sec.bar >= this.sec.len) this.sec = this.section(this.sec ? this.sec.then : 'intro');
    const s = this.sec, k = s.kind, i = s.bar++, last = i === s.len - 1;
    const pass = (i / 4) | 0, name = k === 'chorus' ? PROG.chorus[pass][i % 4] : PROG[k][i % 4];
    const [root, pad] = CH[name];
    const drums = k === 'verse' || k === 'chorus';
    // pad: filter opens through the intro, wider in the chorus, closes in the breakdown
    const cut = k === 'intro' ? 380 + i * 360 : k === 'chorus' ? 2100 : k === 'break' ? 900 : 1500;
    this.pad(pad, t0, BAR, cut, k === 'chorus' ? 1.15 : 1);
    // arpeggio (from bar 2 of the intro)
    if (k !== 'intro' || i >= 1) {
      const tones = [...pad.map(m => m + 12), pad[0] + 24], pat = ARPS[s.arp];
      const v = k === 'intro' ? 0.55 + i * 0.12 : k === 'break' ? 0.8 : 1;
      pat.forEach((n, j) => { if (n >= 0) this.arp(tones[n], t0 + j * S16, v * (j % 4 === 0 ? 1 : 0.72), k === 'intro' ? 1200 + i * 500 : 3200); });
    }
    // bass
    if (k === 'break' || k === 'intro') { if (k === 'break' || i >= 2) this.bass(root, t0, BAR * 0.95, 0.85, 500); }
    else for (let e = 0; e < 8; e++) {
      const oct = k === 'chorus' && e % 2 === 1 ? 12 : 0;
      this.bass(root + oct, t0 + e * SPB / 2, SPB * 0.42, e % 2 ? 0.75 : 1, 1100);
    }
    // drums
    if (drums) {
      for (let b = 0; b < 4; b++) { this.kick(t0 + b * SPB, 1); this.pumpAt(t0 + b * SPB); }
      if (!(last && s.then === 'chorus')) { this.snare(t0 + SPB, 1); this.snare(t0 + 3 * SPB, 1); }
      else this.snare(t0 + SPB, 1);
      const sixteen = k === 'chorus';
      for (let h = 0; h < 16; h += sixteen ? 1 : 2) this.hat(t0 + h * S16, (h % 4 === 2 ? 1 : 0.55) * (0.85 + Math.random() * 0.3), false);
      if (k === 'chorus') for (let b = 0; b < 4; b++) this.hat(t0 + b * SPB + SPB / 2, 0.5, true);
      if (i === 0 && k === 'chorus') this.crash(t0, 1);
      if (last && s.then === 'chorus') this.fill(t0);
      else if (last && Math.random() < 0.5) { this.tom(t0 + 3.5 * SPB, 150, 0.8); this.tom(t0 + 3.75 * SPB, 110, 0.8); }
      if (k === 'verse' && Math.random() < 0.3) this.snare(t0 + 3.75 * SPB, 0.35); // ghost note
    }
    if (last && s.then === 'chorus') this.riser(t0, BAR);
    if (k === 'break' && last && s.then !== 'chorus') this.riser(t0 + BAR / 2, BAR / 2);
    if (k !== 'chorus' && i === 0 && this.prevKind === 'chorus') this.crash(t0, 0.7);
    this.prevKind = k;
    // lead melody in the chorus, a phrase per four-bar pass
    if (k === 'chorus') this.leadBar(s.leads[pass][i % 4], t0, s.up);
  }

  // ---- instruments ----
  osc(type, f, t, end, to, detune = 0) { const o = this.sys.ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune; o.connect(to); o.start(t); o.stop(end); return o; }
  env(g, t, a, peak, hold, rel) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.setTargetAtTime(0, t + a + hold, rel); }
  pumpAt(t) { const g = this.pump.gain; g.setTargetAtTime(0.5, t, 0.004); g.setTargetAtTime(1, t + 0.03, 0.11); }
  pad(notes, t, len, cut, amp) { // three detuned saws per note, resonant lowpass that breathes over the bar
    const c = this.sys.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.Q.value = 1.6;
    f.frequency.setValueAtTime(cut * 0.8, t); f.frequency.linearRampToValueAtTime(cut * 1.25, t + len * 0.55); f.frequency.linearRampToValueAtTime(cut, t + len);
    this.env(g, t, 0.35, 0.03 * amp, len - 0.3, 0.35);
    f.connect(g); g.connect(this.padBus);
    for (const m of notes) for (const d of [-11, 0, 9]) this.osc('sawtooth', mtof(m), t, t + len + 1.6, f, d);
    this.osc('sine', mtof(notes[0] - 12), t, t + len + 1.6, g);
  }
  arp(m, t, v, cut) {
    const c = this.sys.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.Q.value = 2; f.frequency.setValueAtTime(cut, t); f.frequency.exponentialRampToValueAtTime(cut * 0.3, t + 0.14);
    this.env(g, t, 0.004, 0.06 * v, 0.02, 0.07);
    f.connect(g); g.connect(this.arpBus);
    this.osc('square', mtof(m), t, t + 0.5, f);
  }
  bass(m, t, len, v, cut) { // saw with a plucked, slightly squelchy filter, plus a sine sub
    const c = this.sys.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.Q.value = 3.5; f.frequency.setValueAtTime(cut, t); f.frequency.setTargetAtTime(cut * 0.28, t, 0.07);
    this.env(g, t, 0.005, 0.13 * v, len, 0.04);
    f.connect(g); g.connect(this.bassBus);
    this.osc('sawtooth', mtof(m), t, t + len + 0.3, f);
    const sg = c.createGain(); sg.gain.value = 0.6; sg.connect(g); this.osc('sine', mtof(m), t, t + len + 0.3, sg);
  }
  leadBar(notes, t0, up) { // mono saw+square lead, gliding between tied notes, delayed vibrato
    const c = this.sys.ctx;
    for (let n = 0; n < notes.length; n++) {
      const [b, m, len] = notes[n], t = t0 + b * SPB, d = len * SPB, f0 = mtof(m + up);
      const f = c.createBiquadFilter(), g = c.createGain(); f.type = 'lowpass'; f.frequency.value = 2400; f.Q.value = 0.8;
      f.connect(g); g.connect(this.leadBus);
      const prev = n > 0 ? notes[n - 1] : null, slide = prev && prev[0] + prev[2] >= b - 0.01 && Math.random() < 0.6;
      const vib = c.createOscillator(), vg = c.createGain(); vib.frequency.value = 5.3;
      vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(d > 0.5 ? 14 : 0, t + Math.min(d, 0.6));
      vib.connect(vg); vib.start(t); vib.stop(t + d + 0.5);
      for (const [type, det, a] of [['sawtooth', 0, 1], ['square', 7, 0.4]]) {
        const o = c.createOscillator(), og = c.createGain(); o.type = type; o.detune.value = det; og.gain.value = a;
        if (slide) { o.frequency.setValueAtTime(mtof(prev[1] + up), t); o.frequency.setTargetAtTime(f0, t, 0.03); } else o.frequency.value = f0;
        vg.connect(o.detune); o.connect(og); og.connect(f); o.start(t); o.stop(t + d + 0.5);
      }
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.085, t + 0.015); g.gain.setTargetAtTime(0.065, t + 0.05, 0.2);
      g.gain.setTargetAtTime(0, t + d - 0.03, 0.06);
    }
  }
  noise(t, len) { const s = this.sys.ctx.createBufferSource(); s.buffer = this.sys.noise; if (len > 1.4) { s.loop = true; s.start(t); s.stop(t + len); } else s.start(t, Math.random() * 0.5, len); return s; }
  kick(t, v) {
    const c = this.sys.ctx, g = c.createGain(), o = c.createOscillator();
    o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(46, t + 0.1);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5 * v, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    o.connect(g); g.connect(this.drums); o.start(t); o.stop(t + 0.45);
  }
  snare(t, v) { // noise crack + tone body, sent into the gated room
    const c = this.sys.ctx, out = c.createGain(); out.gain.value = v; out.connect(this.drums); out.connect(this.gated);
    const s = this.noise(t, 0.3), f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 0.7;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.8, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    s.connect(f); f.connect(g); g.connect(out);
    const o = c.createOscillator(), og = c.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    og.gain.setValueAtTime(0.6, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(og); og.connect(out); o.start(t); o.stop(t + 0.15);
  }
  hat(t, v, open) {
    const c = this.sys.ctx, len = open ? 0.28 : 0.05, s = this.noise(t, len + 0.02), f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'highpass'; f.frequency.value = open ? 6500 : 7800;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime((open ? 0.065 : 0.1) * v, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f); f.connect(g); g.connect(this.drums);
  }
  tom(t, f0, v) {
    const c = this.sys.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * 0.62, t + 0.25);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.32 * v, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g); g.connect(this.drums); g.connect(this.gated); o.start(t); o.stop(t + 0.4);
  }
  fill(t0) { // last two beats before a chorus: snare roll into toms
    for (let j = 0; j < 4; j++) this.snare(t0 + 2 * SPB + j * S16, 0.4 + j * 0.12);
    [190, 150, 120, 95].forEach((f, j) => this.tom(t0 + 3 * SPB + j * S16, f, 0.9));
  }
  crash(t, v) {
    const c = this.sys.ctx, s = this.noise(t, 2), f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'highpass'; f.frequency.value = 4200;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06 * v, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
    s.connect(f); f.connect(g); g.connect(this.drums); g.connect(this.hall);
  }
  riser(t, len) { // filtered noise sweeping up into the next section
    const c = this.sys.ctx, s = this.noise(t, len), f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'bandpass'; f.Q.value = 3; f.frequency.setValueAtTime(350, t); f.frequency.exponentialRampToValueAtTime(6000, t + len);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.1, t + len * 0.95); g.gain.linearRampToValueAtTime(0, t + len);
    s.connect(f); f.connect(g); g.connect(this.hall); g.connect(this.duck);
  }
}
