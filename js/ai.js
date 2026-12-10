import { LAT_GRIP } from './physics.js';
// AI driver: follows a pre-computed racing line with a speed profile, using the same physics as the player.
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function buildRacingLine(T) {
  const N = T.N, lim = T.half - 1.6;
  const off = new Float32Array(N);
  const x = new Float32Array(N), z = new Float32Array(N);
  const K = 6; // neighbour span
  for (let it = 0; it < 900; it++) {
    for (let i = 0; i < N; i++) { x[i] = T.px[i] + T.nx[i] * off[i]; z[i] = T.pz[i] + T.nz[i] * off[i]; }
    for (let i = 0; i < N; i++) {
      const a = (i - K + N) % N, b = (i + K) % N;
      const mx = (x[a] + x[b]) / 2, mz = (z[a] + z[b]) / 2;
      const target = (mx - T.px[i]) * T.nx[i] + (mz - T.pz[i]) * T.nz[i];
      off[i] = clamp(off[i] + (target - off[i]) * 0.5, -lim, lim);
    }
  }
  for (let i = 0; i < N; i++) { x[i] = T.px[i] + T.nx[i] * off[i]; z[i] = T.pz[i] + T.nz[i] * off[i]; }
  // curvature of the line
  const k = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = (i - 3 + N) % N, b = (i + 3) % N;
    const ax = x[i] - x[a], az = z[i] - z[a], bx = x[b] - x[i], bz = z[b] - z[i];
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    const cross = (ax * bz - az * bx) / (la * lb);
    k[i] = Math.asin(clamp(cross, -1, 1)) / ((la + lb) / 2);
  }
  const ks = k.slice();
  for (let p = 0; p < 3; p++) { const c = ks.slice(); for (let i = 0; i < N; i++) ks[i] = (c[(i - 1 + N) % N] + c[i] + c[(i + 1) % N]) / 3; }
  return { off, x, z, k: ks };
}

// speed profile for a given grip level (m/s)
export function speedProfile(T, line, mu, downforce = 0, mass = 1500, brakeG = 1.0) {
  const N = T.N, g = 9.81;
  const v = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let kk = 1e-5;
    for (let d = -4; d <= 4; d++) kk = Math.max(kk, Math.abs(line.k[(i + d + N) % N]));
    // include a little aero: v^2 k = mu (g + dfa v^2)
    const dfa = downforce * 1.6 / mass;
    const denom = Math.max(0.0005, kk - mu * dfa);
    v[i] = Math.min(92, Math.sqrt(mu * g / denom));
  }
  // braking pass (backwards, two laps to wrap)
  const dec = mu * g * brakeG;
  for (let lap = 0; lap < 2; lap++) for (let j = N - 1; j >= 0; j--) {
    const n = (j + 1) % N;
    v[j] = Math.min(v[j], Math.sqrt(v[n] * v[n] + 2 * dec * T.ds));
  }
  return v;
}

export class AIDriver {
  constructor(car, T, line, skill = 1) {
    this.car = car; this.T = T; this.line = line; this.skill = skill;
    const s = car.veh.spec;
    const latMu = s.mu * LAT_GRIP * (s.drive === "AWD" ? 0.88 : 0.92) * 0.85 * (0.9 + 0.1 * skill);
    // braking is limited by the brakes and longitudinal grip, not by the (higher) cornering grip
    const decG = Math.min(s.mu * 0.82, s.brake / s.mass / 9.81 * 0.88);
    this.profile = speedProfile(T, line, latMu, s.downforce, s.mass, decG / latMu);
    this.laneBias = (Math.random() - 0.5) * 1.2;
    this.stuck = 0; this.overtake = 0; this.overSide = 1;
    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: false, analog: true };
    this.mistakeT = 5 + Math.random() * 20;
  }

  drive(dt, cars, rubber = 1) {
    const c = this.car, v = c.veh, T = this.T, L = this.line, N = T.N;
    const i = c.trackIdx;
    const spd = v.speed;
    const look = 7 + spd * 0.42;
    const j = (i + Math.round(look / T.ds)) % N;
    // lateral offset target (racing line + avoidance)
    let offT = L.off[j] + this.laneBias;
    // avoidance: check cars ahead
    let blocked = false;
    for (const o of cars) {
      if (o === c) continue;
      let ds = o.sRel - c.sRel; // position on the lap, so a gap of more than a lap still wraps the right way
      if (ds < -T.total / 2) ds += T.total; if (ds > T.total / 2) ds -= T.total;
      if (ds > 0 && ds < 22) {
        const dl = o.lat - c.lat;
        if (Math.abs(dl) < 2.6) {
          blocked = true;
          if (this.overtake <= 0) { this.overSide = (o.lat > 0 ? -1 : 1); this.overtake = 1.5; }
        }
      }
    }
    if (this.overtake > 0) { this.overtake -= dt; offT += this.overSide * 3.2; }
    offT = clamp(offT, -T.half + 1.4, T.half - 1.4);
    const tx = T.px[j] + T.nx[j] * offT, tz = T.pz[j] + T.nz[j] * offT;
    // pure pursuit
    const dx = tx - v.x, dz = tz - v.z;
    const sin = Math.sin(v.heading), cos = Math.cos(v.heading);
    const fu = dx * sin + dz * cos, fw = dx * -cos + dz * sin;
    const ang = Math.atan2(fw, Math.max(0.1, fu));
    const Ld = Math.hypot(dx, dz);
    const delta = Math.atan(2 * v.L * Math.sin(ang) / Math.max(4, Ld));
    const lim = v.steerLim || v.spec.maxSteer;
    // undo the counter-steer assist the physics adds, and damp yaw to stay tidy
    const yawDamp = (v.yawRate - spd * Math.sin(ang) * 2 / Math.max(4, Ld)) * 0.06;
    let steer = clamp((delta - (v.frontFlow || 0) * (v.assistK || 0) - yawDamp) / lim, -1, 1);
    // speed control
    const k2 = (i + Math.round((6 + spd * 0.25) / T.ds)) % N;
    let target = Math.min(this.profile[(i + 2) % N], this.profile[k2] * 1.02) * this.skill * rubber;
    // occasional small mistakes for realism
    this.mistakeT -= dt;
    if (this.mistakeT < 0) { this.mistakeT = 8 + Math.random() * 25; this.mistakeDur = 0.6; }
    if (this.mistakeDur > 0) { this.mistakeDur -= dt; target *= 0.93; }
    if (blocked) target *= 0.985;
    const err = target - spd;
    let thr = 0, brk = 0;
    if (err > 0) thr = clamp(0.35 + err * 0.35, 0, 1);
    else if (err < -1.2) brk = clamp(-err * 0.18, 0, 1);
    else thr = 0.25;
    // stability: lift when sliding a lot
    thr *= clamp(1 - (Math.abs(v.slipAngle) - 0.035) * 9, 0.15, 1);
    if (v.escActive > 0.2) thr *= 0.6;
    // stuck / reversing recovery
    if (spd < 2 && c.raceActive) this.stuck += dt; else this.stuck = Math.max(0, this.stuck - dt * 2);
    this.input.throttle = thr; this.input.brake = brk; this.input.steer = steer;
    return this.input;
  }
}
