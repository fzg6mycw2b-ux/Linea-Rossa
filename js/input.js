// Touch input -> normalised driving controls (this game is built for phones).
// Left thumb: touch and hold the left / right arrow. Right thumb: gas, brake, handbrake.
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class Input {
  constructor() {
    this.pressed = new Set();               // one-shot actions ('camera', 'reset') raised since the last read()
    this.hold = { gas: 0, brake: 0, hb: 0 };
    this.steerRaw = 0;                      // -1 (left) .. 1 (right)
    this.dir = 0;                           // -1 / 0 / 1: which arrow is held
    this.t = 0;
    this.clearers = [];                     // one per control: forgets its fingers and un-highlights it
  }

  // drop every held finger and highlight (app switch, pause, results: the finger-up may never arrive)
  clear() {
    this.steerRaw = 0; this.dir = 0; this.hold.gas = this.hold.brake = this.hold.hb = 0; this.pressed.clear();
    for (const f of this.clearers) f();
  }

  bindTouch(root) {
    // gas / brake / handbrake: held while a finger is down, even if it slides off the button
    const held = { 'tc-gas': 'gas', 'tc-brake': 'brake', 'tc-hb': 'hb' };
    for (const id in held) {
      const el = root.querySelector('#' + id); if (!el) continue;
      const k = held[id], ids = new Set();
      const set = () => { this.hold[k] = ids.size ? 1 : 0; el.classList.toggle('on', ids.size > 0); };
      el.addEventListener('pointerdown', e => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (err) { /* ok */ } ids.add(e.pointerId); set(); });
      const up = e => { ids.delete(e.pointerId); set(); };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
      this.clearers.push(() => { ids.clear(); set(); });
    }
    // one-shot buttons
    for (const [id, name] of [['tc-cam', 'camera'], ['tc-reset', 'reset']]) {
      const el = root.querySelector('#' + id); if (!el) continue;
      el.addEventListener('pointerdown', e => { e.preventDefault(); this.pressed.add(name); el.classList.add('on'); setTimeout(() => el.classList.remove('on'), 150); });
    }
    // steering: touch and hold the left or right half; slide across to switch sides
    const pad = root.querySelector('#tc-steer'), aL = root.querySelector('#tc-left'), aR = root.querySelector('#tc-right');
    if (pad) {
      let pid = null;
      const side = x => { const b = pad.getBoundingClientRect(); const s = x < b.left + b.width / 2 ? -1 : 1; this.dir = s; if (aL) aL.classList.toggle('on', s < 0); if (aR) aR.classList.toggle('on', s > 0); };
      pad.addEventListener('pointerdown', e => {
        if (pid !== null) return; e.preventDefault();
        pid = e.pointerId; try { pad.setPointerCapture(pid); } catch (err) { /* ok */ } side(e.clientX);
      });
      pad.addEventListener('pointermove', e => { if (e.pointerId === pid) { e.preventDefault(); side(e.clientX); } });
      const end = e => { if (e.pointerId !== pid) return; pid = null; this.dir = 0; if (aL) aL.classList.remove('on'); if (aR) aR.classList.remove('on'); };
      pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end); pad.addEventListener('lostpointercapture', end);
      this.clearers.push(() => { pid = null; this.dir = 0; if (aL) aL.classList.remove('on'); if (aR) aR.classList.remove('on'); });
    }
    addEventListener('blur', () => this.clear());
  }

  read(dtOverride) {
    // Turn the held arrow into a steering value. It bites at once (half lock in ~40 ms) and reaches full in ~0.13 s,
    // so a quick tap is a nudge and a held arrow is a full-grip corner. It releases just as quickly.
    const now = performance.now(), dt = dtOverride !== undefined ? dtOverride : Math.min(0.05, Math.max(0, (now - (this.t || now)) / 1000)); this.t = now;
    const tgt = this.dir;
    const rate = tgt === 0 ? 10 : tgt * this.steerRaw < 0 ? 16 : Math.abs(this.steerRaw) < 0.5 ? 12 : 6;
    this.steerRaw += clamp(tgt - this.steerRaw, -rate * dt, rate * dt);
    // reuse the output object and edge set every frame (no per-frame garbage)
    const o = this.out || (this.out = { throttle: 0, brake: 0, steer: 0, handbrake: false, analog: true, edges: new Set() });
    o.edges.clear(); for (const e of this.pressed) o.edges.add(e); this.pressed.clear();
    o.throttle = this.hold.gas; o.brake = this.hold.brake; o.steer = this.steerRaw; o.handbrake = !!this.hold.hb;
    return o;
  }
}
