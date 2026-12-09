// Menu music: a light lounge groove played live with Web Audio (no audio files). Electric piano chords, round bass,
// brushed drums, a soft pad and now and then a few vibraphone notes. Every bar picks its own piano rhythm, the drums
// drop out for a breather every so often and the melody is improvised from the chord, so it never loops audibly
// (audio-design skill: music on its own bus with its own slider, squared; no single repeating loop).
const BPM = 92, SPB = 60 / BPM, BAR = SPB * 4, SWING = 0.58;
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
// [bass root, electric piano voicing] per bar. A: Dmaj9 Bm9 Em9 A13, B: Gmaj9 F#m7 Em9 A7sus4
const A = [[38, [54, 57, 61, 64]], [35, [57, 61, 62, 66]], [40, [55, 59, 62, 66]], [33, [55, 59, 61, 66]]];
const B = [[43, [54, 57, 59, 62]], [42, [52, 57, 61, 64]], [40, [55, 59, 62, 66]], [45, [55, 57, 62, 64]]];
const FORM = [...A, ...A, ...B, ...A];
const PENTA = [74, 76, 78, 81, 83, 86]; // D major pentatonic, upper octave
const COMP = [[0, 1.5, 3], [0, 2.5], [0.5, 2, 3.5], [0, 1.5, 2.5], [0, 3]];

export class MenuMusic {
  constructor(sys) { this.sys = sys; this.on = false; this.level = 0.6; this.timer = 0; }

  build() {
    const c = this.sys.ctx;
    this.bus = c.createGain(); this.bus.gain.value = 0; this.bus.connect(this.sys.master);
    this.duck = c.createGain(); this.duck.connect(this.bus);
    // room: a short generated stereo hall on a send
    const len = Math.floor(c.sampleRate * 2.2), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    this.verb = c.createConvolver(); this.verb.buffer = ir;
    this.send = c.createGain(); this.send.gain.value = 0.32; this.send.connect(this.verb); this.verb.connect(this.duck);
    // electric piano bus with a slow tremolo
    this.ep = c.createGain(); this.ep.gain.value = 0.9; this.ep.connect(this.duck); this.ep.connect(this.send);
    const trem = c.createOscillator(), tg = c.createGain(); trem.frequency.value = 4.2; tg.gain.value = 0.12; trem.connect(tg); tg.connect(this.ep.gain); trem.start();
    this.trem = trem;
  }

  // level 0..1 from the Music slider (squared, like the master volume)
  setLevel(v) { this.level = v; if (this.bus && this.on) this.bus.gain.setTargetAtTime(this.gain(), this.sys.ctx.currentTime, 0.1); }
  gain() { return this.level <= 0 ? 0 : this.level * this.level * 2.1; }

  start() {
    const c = this.sys.ctx; if (!c || this.on) return;
    if (!this.bus) this.build();
    this.on = true;
    clearTimeout(this.stopT);
    this.bus.gain.cancelScheduledValues(c.currentTime);
    this.bus.gain.setValueAtTime(this.bus.gain.value, c.currentTime);
    this.bus.gain.linearRampToValueAtTime(this.gain(), c.currentTime + 2.5);
    if (!this.timer) { this.bar = 0; this.step = 0; this.next = c.currentTime + 0.12; this.timer = setInterval(() => this.tick(), 40); }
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
    if (this.next < c.currentTime - 0.2) this.next = c.currentTime + 0.05; // fell behind (tab asleep): pick up again cleanly
    while (this.next < c.currentTime + 0.3) {
      if (this.step === 0) this.playBar(this.next);
      this.step = (this.step + 1) % 8; if (this.step === 0) this.bar++;
      this.next += SPB / 2;
    }
  }

  // one bar, scheduled whole at its downbeat
  playBar(t0) {
    const n = this.bar, [root, chord] = FORM[n % FORM.length], [nextRoot] = FORM[(n + 1) % FORM.length];
    const at = b => t0 + (Math.floor(b) + ((b % 1) ? SWING : 0)) * SPB; // swung eighths
    const intro = n < 4, rest = n % 16 === 14 || n % 16 === 15; // drums enter on bar 5, a two-bar breather every 16
    // pad: whole bar
    this.pad(chord, t0, BAR);
    if (n < 2) return; // the pad alone first, then piano and bass
    // electric piano comping, a rhythm picked per bar
    const pat = COMP[(Math.random() * COMP.length) | 0];
    pat.forEach((b, i) => this.epChord(chord, at(b), i === 0 ? 0.9 : 0.62 + Math.random() * 0.18, i === pat.length - 1 ? 1.6 : 0.9));
    // bass: root, octave pickup, fifth, chromatic approach to the next root
    this.bass(root, at(0), SPB * 1.4, 1); this.bass(root + 12, at(1.5), SPB * 0.4, 0.55);
    this.bass(root + 7, at(2), SPB * 1.2, 0.8); this.bass(nextRoot - 1 + (Math.random() < 0.5 ? 0 : 2), at(3.5), SPB * 0.45, 0.7);
    if (!intro && !rest) {
      this.kick(at(0), 1); this.kick(at(2.5), 0.6); if (Math.random() < 0.3) this.kick(at(3), 0.45);
      this.rim(at(1), 0.8); this.rim(at(3), 0.9);
    }
    if (!intro) for (let e = 0; e < 8; e++) this.shaker(at(e / 2), e % 2 ? 0.55 : 1);
    // vibraphone: a few notes over the B section and now and then elsewhere
    const inB = n % 16 >= 8 && n % 16 < 12;
    if (!intro && Math.random() < (inB ? 0.75 : 0.25)) {
      const k = 2 + ((Math.random() * 3) | 0); let b = Math.random() < 0.5 ? 0.5 : 1;
      for (let i = 0; i < k && b < 4; i++) { this.vibe(PENTA[(Math.random() * PENTA.length) | 0], at(b), 0.5 + Math.random() * 0.3); b += [0.5, 1, 1.5][(Math.random() * 3) | 0]; }
    }
  }

  // ---- instruments ----
  out(node, pan, wet = 0) {
    const c = this.sys.ctx;
    let o = node;
    if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; node.connect(p); o = p; }
    o.connect(this.duck); if (wet) { const s = c.createGain(); s.gain.value = wet; o.connect(s); s.connect(this.send); }
  }
  epChord(chord, t, vel, len) {
    for (const m of chord) this.epNote(m, t + Math.random() * 0.012, vel * 0.11, len);
  }
  epNote(m, t, amp, len) { // two-operator FM: a bright bark that mellows, like a tine piano
    const c = this.sys.ctx, f = mtof(m);
    const car = c.createOscillator(), mod = c.createOscillator(), mg = c.createGain(), g = c.createGain();
    car.frequency.value = f; mod.frequency.value = f;
    mg.gain.setValueAtTime(f * 1.4, t); mg.gain.exponentialRampToValueAtTime(f * 0.15, t + 0.35);
    mod.connect(mg); mg.connect(car.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(amp, t + 0.006);
    g.gain.exponentialRampToValueAtTime(amp * 0.35, t + 0.4); g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.6);
    car.connect(g); g.connect(this.ep);
    car.start(t); mod.start(t); car.stop(t + len + 0.7); mod.stop(t + len + 0.7);
  }
  bass(m, t, len, vel) {
    const c = this.sys.ctx, o = c.createOscillator(), o2 = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = mtof(m); o2.type = 'triangle'; o2.frequency.value = mtof(m);
    const g2 = c.createGain(); g2.gain.value = 0.35; o2.connect(g2); g2.connect(f); o.connect(f);
    f.type = 'lowpass'; f.frequency.value = 520;
    const a = 0.11 * vel;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(a, t + 0.012); g.gain.setTargetAtTime(a * 0.6, t + 0.05, 0.25);
    g.gain.setTargetAtTime(0.0001, t + len, 0.05);
    f.connect(g); this.out(g, 0);
    o.start(t); o2.start(t); o.stop(t + len + 0.4); o2.stop(t + len + 0.4);
  }
  pad(chord, t, len) { // detuned saws, low-passed, slow swell
    const c = this.sys.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.frequency.value = 800; f.Q.value = 0.3;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.026, t + 0.8); g.gain.setTargetAtTime(0.0001, t + len - 0.1, 0.25);
    f.connect(g); this.out(g, 0, 0.6);
    for (const m of [chord[0], chord[2]]) for (const d of [-7, 7]) {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = d;
      o.connect(f); o.start(t); o.stop(t + len + 1.2);
    }
  }
  noise(t, len) { const s = this.sys.ctx.createBufferSource(); s.buffer = this.sys.noise; s.start(t, Math.random() * 1.5, len); return s; }
  kick(t, vel) {
    const c = this.sys.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(115, t); o.frequency.exponentialRampToValueAtTime(46, t + 0.12);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.4 * vel, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g); this.out(g, 0); o.start(t); o.stop(t + 0.35);
  }
  rim(t, vel) { // brushed snare: a soft band of noise
    const c = this.sys.ctx, s = this.noise(t, 0.3), f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.7;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.4 * vel, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    s.connect(f); f.connect(g); this.out(g, -0.15, 0.5);
  }
  shaker(t, vel) {
    const c = this.sys.ctx, s = this.noise(t, 0.08), f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'highpass'; f.frequency.value = 6500;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.06 * vel * (0.8 + Math.random() * 0.4), t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    s.connect(f); f.connect(g); this.out(g, 0.3);
  }
  vibe(m, t, vel) { // vibraphone-ish: sine with a quiet fourth partial, long ring
    const c = this.sys.ctx, f0 = mtof(m), g = c.createGain();
    for (const [mul, a] of [[1, 1], [4, 0.12]]) {
      const o = c.createOscillator(), og = c.createGain(); o.frequency.value = f0 * mul; og.gain.value = a;
      o.connect(og); og.connect(g); o.start(t); o.stop(t + 2);
    }
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.13 * vel, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
    this.out(g, (Math.random() - 0.5) * 0.6, 0.7);
  }
}
