// Vehicle dynamics: 4-wheel model with load transfer, a simplified Pacejka tyre,
// friction circle (combined slip), drivetrain with torque curve & gearbox, aero.
// Pure JS – no rendering dependencies.
import { torqueAt } from './cars.js';

const G = 9.81, RHO = 1.225;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function pac(alpha, B, C) {
  // normalised lateral force (0..1) for slip angle alpha (rad)
  return Math.sin(C * Math.atan(B * alpha));
}

export const LAT_GRIP = 1.12;

export class Vehicle {
  constructor(spec) {
    this.spec = spec;
    this.m = spec.mass;
    this.L = spec.wheelbase;
    this.a = spec.wheelbase * (1 - spec.cgFront); // CG -> front axle
    this.b = spec.wheelbase * spec.cgFront;       // CG -> rear axle
    this.I = this.m * this.a * this.b * 1.1 * spec.inertiaK; // a touch lighter than a real car so it turns in eagerly
    this.tw = spec.trackW / 2;
    // per-wheel geometry: lz (forward), lx (right)
    this.wheels = [
      { lz: this.a, lx: -this.tw, front: true },  // FL
      { lz: this.a, lx: this.tw, front: true },   // FR
      { lz: -this.b, lx: -this.tw, front: false }, // RL
      { lz: -this.b, lx: this.tw, front: false },  // RR
    ].map(w => Object.assign(w, { Fz: 0, slip: 0, slipLat: 0, spinVel: 0, rot: 0, surface: 0, grip: 1, fx: 0, fy: 0, compress: 0 }));
    this.assists = { tc: true, steer: 0.6, abs: true, autoGear: true, esc: true };
    this.reset(0, 0, 0, 0);
  }

  reset(x, z, heading, y = 0) {
    this.x = x; this.z = z; this.y = y; this.heading = heading;
    this.vx = 0; this.vz = 0; this.yawRate = 0; this.vy = 0;
    this.gear = 1; this.rpm = this.spec.idle; this.shiftTimer = 0;
    this.steer = 0; this.steerInput = 0; this.throttle = 0; this.brake = 0; this.handbrake = 0;
    this.ax = 0; this.ay = 0; // filtered body accels (car frame)
    this.spin = 0; // drive-wheel overspeed (m/s)
    this.boost = 0; this.limiterT = 0; this.revTimer = 0;
    this.speed = 0; this.vLong = 0; this.vLat = 0; this.slipAngle = 0;
    this.roll = 0; this.pitch = 0; this.rollV = 0; this.pitchV = 0;
    this.onGround = true; this.events = [];
    this.lastShift = 0; this.pitchY = 0; this.rollY = 0;
    for (const w of this.wheels) { w.slip = 0; w.spinVel = 0; w.rot = 0; w.slipLat = 0; }
  }

  fwd() { return [Math.sin(this.heading), Math.cos(this.heading)]; }

  gearRatio(g = this.gear) {
    if (g === -1) return -3.4;
    if (g === 0) return 0;
    return this.spec.gears[g - 1];
  }

  shift(dir) {
    const ng = clamp(this.gear + dir, -1, this.spec.gears.length);
    if (ng === this.gear) return;
    if (ng === 0 && dir !== 0) { this.gear = dir > 0 ? 1 : -1; } else this.gear = ng;
    this.shiftTimer = this.spec.shiftTime;
    this.events.push({ type: 'shift', dir, gear: this.gear });
    if (dir > 0 && this.throttle > 0.5 && this.spec.turbo === false) this.events.push({ type: 'pop' });
  }

  // input: {throttle, brake, steer, handbrake}; surfaceFn(x,z) -> {grip, drag, bump}
  step(dt, input, surfaceFn) {
    const s = this.spec, W = this.wheels;
    const sin = Math.sin(this.heading), cos = Math.cos(this.heading);
    // car frame velocities: forward (u) and right (w)
    let vLong = this.vx * sin + this.vz * cos;
    let vLat = this.vx * -cos + this.vz * sin;
    const speed = Math.hypot(vLong, vLat);

    // ---- input shaping ----
    let thr = clamp(input.throttle, 0, 1), brk = clamp(input.brake, 0, 1);
    // automatic reverse: holding brake at standstill engages reverse
    if (this.assists.autoGear) {
      if (this.gear > 0 && vLong < 0.8 && brk > 0.5 && thr < 0.1) { this.revTimer += dt; if (this.revTimer > 0.35) { this.gear = -1; this.revTimer = 0; } }
      else if (this.gear === -1 && vLong > -0.8 && thr > 0.5 && brk < 0.1) { this.revTimer += dt; if (this.revTimer > 0.2) { this.gear = 1; this.revTimer = 0; } }
      else this.revTimer = 0;
    }
    if (this.gear === -1) { const t = thr; thr = brk; brk = t; }
    this.throttle += (thr - this.throttle) * Math.min(1, dt * 14);
    this.brake = brk;
    this.handbrake = input.handbrake ? 1 : 0;

    // steering: rate-limited, speed-sensitive range, plus counter-steer assist
    const target = clamp(input.steer, -1, 1);
    const rate = input.analog ? 14 : (Math.abs(target) < Math.abs(this.steerInput) || target * this.steerInput < 0 ? 10 : 6.2 - Math.min(1.8, Math.abs(this.vLong || 0) / 25));
    this.steerInput += clamp(target - this.steerInput, -rate * dt, rate * dt);
    const lim = s.maxSteer * Math.max(0.18, 1 / (1 + Math.max(0, vLong - 6) / 20));
    // direction the front axle is travelling relative to the car
    const frontFlow = vLong > 2 ? Math.atan2(vLat + this.yawRate * this.a, vLong) : 0;
    const assist = this.assists.steer * clamp((speed - 3) / 6, 0, 1);
    this.frontFlow = frontFlow; this.assistK = assist; this.steerLim = lim;
    this.steer = clamp(frontFlow * assist + this.steerInput * lim, -s.maxSteer, s.maxSteer);
    const delta = this.steer;

    // ---- aero ----
    const v2 = speed * speed;
    const downF = s.downforce * v2 * 1.6; // N, split by weight distribution
    const drag = 0.5 * RHO * s.cdA * v2;

    // ---- loads with transfer ----
    const mg = this.m * G;
    const h = s.cgH;
    const lt = this.m * this.ax * h / this.L * 0.72;
    const fzF = (mg * this.b / this.L) - lt + downF * s.cgFront;
    const fzR = (mg * this.a / this.L) + lt + downF * (1 - s.cgFront);
    const latT = this.m * this.ay * h / (2 * this.tw);
    // right-turn (ay>0 means accelerating to the right) loads the left wheels
    const fl = 0.55, rl = 0.45; // lateral transfer split front/rear
    W[0].Fz = Math.max(50, fzF / 2 + latT * fl);
    W[1].Fz = Math.max(50, fzF / 2 - latT * fl);
    W[2].Fz = Math.max(50, fzR / 2 + latT * rl);
    W[3].Fz = Math.max(50, fzR / 2 - latT * rl);

    // ---- drivetrain ----
    const ratio = this.gearRatio();
    const totalRatio = ratio * s.final;
    const driveFront = s.drive === 'AWD' ? s.frontTorque : 0;
    const wheelSpeed = vLong + this.spin; // drive wheel surface speed
    let rpmWheels = Math.abs(wheelSpeed) / s.wheelR * Math.abs(totalRatio) * 60 / (2 * Math.PI);
    let rpm;
    if (this.gear === 0 || this.shiftTimer > 0) {
      rpm = this.shiftTimer > 0 ? this.rpm + (rpmWheels - this.rpm) * Math.min(1, dt * 18) : this.rpm;
    } else {
      // clutch slip at launch
      const launch = s.idle + this.throttle * (s.redline * 0.42 - s.idle);
      rpm = Math.abs(this.gear) === 1 || this.gear === -1 ? Math.max(rpmWheels, launch * clamp(1 - Math.abs(vLong) / 12, 0, 1), s.idle) : Math.max(rpmWheels, s.idle);
    }
    rpm = Math.min(rpm, s.limiter + 100);
    // rev limiter
    if (rpm >= s.limiter) this.limiterT = 0.06;
    this.limiterT = Math.max(0, this.limiterT - dt);
    const fuel = this.limiterT > 0 ? 0 : this.throttle;
    // turbo boost spools with rpm and throttle
    if (s.turbo) {
      const tgt = fuel;
      const prev = this.boost;
      const spool = 0.8 + 3.2 * clamp((rpm - 1500) / 4000, 0, 1);
      this.boost += (tgt - this.boost) * Math.min(1, dt * (tgt > this.boost ? spool : 7));
      if (prev > 0.55 && this.throttle < 0.2 && this.lastThr > 0.6) this.events.push({ type: 'blowoff', amount: prev });
    } else this.boost = fuel;
    this.lastThr = this.throttle;
    let tq = torqueAt(s, rpm);
    if (s.turbo && fuel > 0.01) tq *= 0.62 + 0.38 * clamp(this.boost / fuel, 0, 1);
    let engineTq = tq * fuel;
    // engine braking
    engineTq -= (1 - fuel) * (25 + rpm / s.redline * 55);
    if (this.shiftTimer > 0 || this.gear === 0) engineTq = 0;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    let driveForce = engineTq * totalRatio * 0.86 / s.wheelR; // total at drive wheels
    if (Math.abs(vLong) < 0.5 && fuel <= 0.01) driveForce = 0; // no engine braking at stand-still

    // ---- stability control: detect oversteer (yaw and body slip in opposite senses) ----
    const beta = speed > 4 ? Math.atan2(vLat, Math.abs(vLong)) : 0;
    let escK = 0;
    if (this.assists.esc && this.yawRate * beta < 0) escK = clamp((Math.abs(beta) - 0.05) / 0.12, 0, 1);
    this.escActive = escK;
    if (escK > 0 && driveForce > 0) driveForce *= 1 - 0.75 * escK;

    // ---- per-wheel tyre forces ----
    let Fu = 0, Fw = 0, Tq = 0;
    const brakeTotal = this.brake * s.brake;
    let driveReact = 0, spinStart = false, tcCut = 0;
    const nDrive = driveFront > 0 ? 4 : 2;
    const lowSpeed = clamp(speed / 3, 0, 1);
    for (let i = 0; i < 4; i++) {
      const w = W[i];
      const wx = this.x + sin * w.lz + (-cos) * w.lx, wz = this.z + cos * w.lz + sin * w.lx;
      const surf = surfaceFn ? surfaceFn(wx, wz, i) : null;
      const grip = surf ? surf.grip : 1;
      w.surface = surf ? surf.type : 0; w.grip = grip;
      const mu = s.mu * grip * (1 - 0.11 * (w.Fz / (mg / 4) - 1));
      const Fmax = mu * w.Fz * LAT_GRIP; // lateral capacity (slightly flattering, for a lively feel)
      const FxM = mu * w.Fz * 1.3;     // longitudinal capacity (friction ellipse)
      const Fkin = mu * w.Fz;          // sliding friction, so drifts behave as before
      // velocity of contact patch in car frame
      const pu = vLong - this.yawRate * w.lx;
      const pw = vLat + this.yawRate * w.lz;
      const d = w.front ? delta : 0;
      const cd = Math.cos(d), sd = Math.sin(d);
      const vu = pu * cd + pw * sd;   // along wheel
      const vw = -pu * sd + pw * cd;  // across wheel
      const alpha = Math.atan2(vw, Math.max(Math.abs(vu), 1.5));
      // longitudinal request
      let fxReq = 0;
      const isDrive = w.front ? driveFront > 0 : true;
      if (isDrive) fxReq += driveForce * (w.front ? driveFront : 1 - driveFront) / 2;
      // brakes (65/35)
      const bshare = (w.front ? 0.7 : 0.3) / 2 * (w.front ? 1 : 1 - escK);
      let fb = brakeTotal * bshare;
      const locked = !w.front && this.handbrake;
      // lateral
      const B = w.front ? 11.5 : 13.5, C = 1.32;
      let fy = -Fmax * pac(alpha, B, C);
      let fx;
      if (locked) {
        // sliding wheel: kinetic friction opposite contact velocity
        const vm = Math.hypot(vu, vw);
        if (vm > 0.05) { fx = -FxM * 0.8 * vu / vm; fy = -Fkin * 0.8 * vw / vm; } else { fx = 0; fy = 0; }
        const fxLim = (w.Fz / G) * Math.abs(vu) / dt * 0.5;
        if (Math.abs(fx) > fxLim) fx = Math.sign(fx) * fxLim;
      } else if (isDrive && this.spin > 0.01) {
        // drive wheel spinning: kinetic friction along the slip vector (spin, -vw)
        const vm = Math.hypot(this.spin, vw);
        fx = FxM * 0.86 * this.spin / vm; fy = -Fkin * 0.86 * vw / vm;
        driveReact += fx;
      } else {
        // brake force with ABS
        if (fb > 0) {
          const fbMax = this.assists.abs ? FxM * Math.sqrt(Math.max(0.04, 0.97 - (fy / Fmax) ** 2)) : FxM * 1.4;
          fb = Math.min(fb, fbMax);
          fxReq -= Math.sign(vu || 1) * fb;
          // don't let brakes push the car backwards
          if (Math.abs(vu) < 0.6) fxReq = Math.sign(fxReq) * Math.min(Math.abs(fxReq), Math.abs(vu) * this.m / 4 / dt + (isDrive ? Math.abs(driveForce) / 2 : 0));
        }
        // traction control: keep drive request inside the friction circle
        if (this.assists.tc && isDrive && fxReq > 0) {
          const avail = FxM * Math.sqrt(Math.max(0, 0.985 - (fy / Fmax) ** 2 * 0.8));
          if (fxReq > avail) { tcCut = Math.max(tcCut, 1 - avail / fxReq); fxReq = avail; }
        }
        fx = fxReq;
        const tot = Math.hypot(fx / FxM, fy / Fmax);
        if (tot > 1) {
          const sc = 1 / tot;
          // power-induced saturation breaks traction -> wheelspin
          if (isDrive && fxReq > FxM * 0.55) spinStart = true;
          fx *= sc; fy *= sc;
        }
        if (isDrive) driveReact += fx;
      }
      // low speed: don't overshoot lateral velocity
      const mShare = w.Fz / G;
      const fyLim = mShare * Math.abs(vw) / dt * 0.5 + 200 * lowSpeed;
      if (Math.abs(fy) > fyLim) fy = Math.sign(fy) * fyLim;
      w.fx = fx; w.fy = fy;
      // to car frame
      const cu = fx * cd - fy * sd;
      const cw = fx * sd + fy * cd;
      Fu += cu; Fw += cw;
      Tq += w.lz * cw - w.lx * cu;
      // slip measures for fx/sound
      const slideLat = Math.abs(vw) > 1 ? Math.abs(alpha) : 0;
      w.slipLat = slideLat;
      w.slip = locked ? Math.min(1, Math.hypot(vu, vw) / 8) : Math.max(0, (Math.abs(alpha) - 0.12) * 3.2) * clamp(speed / 6, 0, 1);
      w.spinVel = vu;
    }
    // wheelspin dynamics: drivetrain inertia reflected to the contact patch
    const mEff = (0.22 * totalRatio * totalRatio + nDrive * 1.1) / (s.wheelR * s.wheelR);
    if (this.spin > 0.01) {
      let drv = driveForce;
      if (this.assists.tc && this.spin > 1.2) { drv = Math.min(drv, driveReact * 0.7); this.tcActive = 1; }
      let net = drv - driveReact - brakeTotal * 0.5;
      this.spin += net / mEff * dt;
      if (this.spin < 0.01) this.spin = 0;
      this.spin = Math.min(this.spin, 45);
    } else if (spinStart) this.spin = 0.6;
    this.tcActive = Math.max(tcCut, this.spin > 1.2 && this.assists.tc ? 0.5 : 0);
    for (const w of W) {
      const drv = (w.front ? driveFront > 0 : true) && !(this.handbrake && !w.front);
      if (drv && this.spin > 1.5) w.slip = Math.max(w.slip, Math.min(1, this.spin / 10));
      const surf = drv ? this.spin : 0;
      w.rot += ((this.handbrake && !w.front) ? 0 : (w.spinVel + surf) / s.wheelR) * dt;
    }

    // resistances
    const roll = 0.012 * mg + (W[0].grip < 0.9 ? 0.18 * mg : 0);
    let surfDrag = 0;
    for (const w of W) if (w.grip < 0.8) surfDrag += 0.09 * w.Fz * (1 - w.grip);
    const vn = speed > 0.01 ? 1 / speed : 0;
    Fu -= (drag + (roll * 0.5 + surfDrag) * clamp(speed, 0, 1)) * vLong * vn;
    Fw -= (drag * 0.3) * vLat * vn;

    // gravity along slope (provided by caller as pitch)
    if (this.slopeF) Fu -= mg * this.slopeF;

    // ---- integrate ----
    const au = Fu / this.m, aw = Fw / this.m;
    // world acceleration: forward f=(sin,cos), right r=(-cos, sin)
    this.vx += (au * sin + aw * -cos) * dt;
    this.vz += (au * cos + aw * sin) * dt;
    this.yawRate += (Tq / this.I) * dt;
    if (escK > 0) this.yawRate -= this.yawRate * escK * Math.min(1, dt * 3.5);
    // low-speed yaw damping / kinematic blend for stability
    if (speed < 4) {
      const kin = vLong * Math.tan(delta) / this.L;
      const bl = 1 - speed / 4;
      this.yawRate += (kin - this.yawRate) * Math.min(1, dt * 10 * bl);
    }
    this.heading -= this.yawRate * dt;
    this.x += this.vx * dt; this.z += this.vz * dt;
    // centripetal-consistent measured accel in car frame (filtered for load transfer)
    this.ax += (au - this.ax) * Math.min(1, dt * 8);
    this.ay += (aw - this.ay) * Math.min(1, dt * 8);

    // ---- body motion (visual) ----
    const kr = 60, cr = 9;
    this.rollV += (-this.ay * 0.0065 - this.roll) * kr * dt - this.rollV * cr * dt;
    this.roll += this.rollV * dt;
    this.pitchV += (this.ax * 0.0055 - this.pitch) * kr * dt - this.pitchV * cr * dt;
    this.pitch += this.pitchV * dt;

    // ---- derived ----
    vLong = this.vx * sin + this.vz * cos;
    vLat = this.vx * -cos + this.vz * sin;
    this.vLong = vLong; this.vLat = vLat;
    this.speed = Math.hypot(this.vx, this.vz);
    this.slipAngle = this.speed > 3 ? Math.atan2(vLat, Math.abs(vLong)) : 0;
    this.rpm = rpm + (rpm < s.limiter - 50 ? 0 : -Math.random() * 300);
    if (this.gear === -1 || this.gear === 0) this.rpm = Math.max(s.idle, rpm);

    // ---- automatic gearbox ----
    if (this.assists.autoGear && this.shiftTimer <= 0 && this.gear > 0) {
      const n = s.gears.length;
      const up = s.redline * 0.97;
      const rpmW = Math.abs(vLong) / s.wheelR * s.final * 60 / (2 * Math.PI);
      if (this.gear < n && rpm > up && this.spin < 6 && Math.abs(this.slipAngle) < 0.5 && this.throttle > 0.2) this.shift(1);
      else if (this.gear > 1) {
        const lowerRpm = rpmW * s.gears[this.gear - 2];
        const x = this.brake > 0.2 ? 0.78 : this.throttle > 0.8 ? 0.72 : 0.5;
        if (lowerRpm < s.redline * x) this.shift(-1);
      }
    }
    return this;
  }
}
