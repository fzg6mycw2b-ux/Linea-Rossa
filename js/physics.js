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

export const LAT_GRIP = 1.5;
// Player drift: how long the slide holds after the arrow is let go (s), and how much a held arrow tightens the line
// (extra share of grip-limited cornering; 0.45 before 2026-12-09, when tight city corners could not be made).
const DRIFT_HOLD = 0.36, DRIFT_OPP = 0.12, DRIFT_ACTIVE = 0.4, DRIFT_TURN = 1.3;
// the other arrow past this share of full lock flicks a drift to the other side; the nose then swings at DRIFT_FLICK_RATE
// (rad/s) for DRIFT_FLICK_TIME s
const DRIFT_FLICK_AT = 0.5, DRIFT_FLICK_TIME = 0.7, DRIFT_FLICK_RATE = 2.3, DRIFT_FLICK_ACC = 9, DRIFT_FLICK_BEND = 3.2;
const HELPER_K = 1.4, HELPER_RATE = 3.2;
// arcade cornering on top of the tyres (player helper): full-arrow turn rate (rad/s) and how much of the extra
// lateral acceleration is paid back as speed loss
// ARC_DELAY s of holding one arrow before the extra turn starts building, ARC_RAMP s from there to full
export const ARC_SCRUB = 0.1, ARC_RAMP = 0.25, ARC_DELAY = 0.15;
// share of the grip lost off the tarmac that a held arrow's turn loses with it (grass 0.62 -> 87% of the road turn)
export const OFFROAD_TURN_LOSS = 0.35;
// full-arrow turn rate (rad/s) by speed (m/s): 1.5 at town speed, 0.75 from ~115 km/h up
export const arcTurn = v => 0.9 + 0.84 * clamp((32 - v) / 22, 0, 1);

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
    const x0 = this.x, z0 = this.z, h0 = this.heading, slip0 = this.slipAngle;
    this.vx0 = this.vx; this.vz0 = this.vz;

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
    let delta = clamp(frontFlow * assist + this.steerInput * lim, -s.maxSteer, s.maxSteer);
    // Steering helper (player only): the arrow asks for a share of the tyres' cornering grip instead of a raw
    // wheel angle. A yaw-rate loop turns that into front-wheel angle and the angle is held inside the tyre's
    // peak slip, so a held arrow bites as hard as the grip allows and never ploughs on (or spins on dirt).
    const helperOn = input.helper && !input.handbrake && this.gear > 0 && !(this.dr && this.dr.on);
    if (helperOn) {
      const vE = Math.max(vLong, 3);
      const gF = (W[0].grip + W[1].grip) * 0.5;                            // surface under the front tyres (last tick)
      const aMax = s.mu * gF * LAT_GRIP * G * (1 + s.downforce * speed * speed * 1.6 / (this.m * G)) * 0.97;     // lateral acceleration we may ask for (m/s²)
      const u = this.steerInput;
      // The arrow asks for a turn: a held arrow (u = 1) asks for a turn rate of arcTurn(v) rad/s, which is much
      // more than the tyres give at speed. The tyres are steered to give what they can (aT); the arcade-cornering
      // step after integration makes up whatever the path is short of, braking or not. Quick taps (small
      // corrections) get the plain tyre turn; the full arcade turn builds up while one arrow is held.
      // switching arrows starts the build-up again from nothing
      if (u * (this.arcSgn || 0) < -0.1) { this.arcHold = -ARC_DELAY / ARC_RAMP; this.arcSgn = 0; }
      const hold = Math.abs(u) > 0.6;
      if (hold) this.arcSgn = Math.sign(u);
      this.arcHold = clamp((this.arcHold ?? -ARC_DELAY / ARC_RAMP) + (hold ? dt / ARC_RAMP : -dt * 5), -ARC_DELAY / ARC_RAMP, 1);
      // off the tarmac the arrow still asks for most of its road turn (grass is a debuff, not a crash): the tyres
      // give what the low grip allows and the arcade step makes up the rest
      const gT = 1 - (1 - gF) * OFFROAD_TURN_LOSS;
      const aBase = aMax * gT / Math.max(gF, 0.3);
      const aFull = Math.max(aBase, arcTurn(speed) * speed * gT);
      const aD = u * (aBase + (aFull - aBase) * Math.max(0, this.arcHold));
      const aT = clamp(aD, -aMax, aMax);
      this.arcD = aD; this.arcOver = aD - clamp(aD, -aBase, aBase);       // scrub only for turning past road grip
      const rT = aT / vE;                                                  // wanted yaw rate (rad/s)
      // front-axle force needed for that lateral acceleration, and the tyre slip angle that makes it (inverse of the tyre curve)
      const fyF = this.m * (this.b / this.L) * aT;
      const fMaxF = s.mu * gF * LAT_GRIP * (W[0].Fz + W[1].Fz) * 0.97;
      const xN = clamp(fyF / Math.max(1, fMaxF), -0.93, 0.93);
      const aNeed = Math.tan(Math.asin(xN) / 1.32) / 11.5;
      const dFf = frontFlow + aNeed;                                       // wheels point 'aNeed' past where the axle is travelling
      const dFb = HELPER_K * (rT - this.yawRate) * this.L / vE;            // trim: close the loop on yaw rate
      const slipLim = 0.185;                                               // just inside the tyres' peak slip angle
      let dH = clamp(dFf + dFb, frontFlow - slipLim, frontFlow + slipLim);
      dH = clamp(dH, -s.maxSteer, s.maxSteer);
      // blend in from low speed, where the plain wheel-angle law is better behaved
      const w = clamp((vLong - 2.5) / 4, 0, 1);
      delta = delta + (dH - delta) * w;
      // the wheels turn at a real steering rate
      const mx = HELPER_RATE * dt;
      delta = clamp(delta, this.steer - mx, this.steer + mx);
      this.helperActive = w;
    } else { this.helperActive = 0; this.arcD = 0; this.arcOver = 0; this.arcHold = -ARC_DELAY / ARC_RAMP; }
    this.steer = delta;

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
    const fl = 0.62, rl = 0.38; // lateral transfer split front/rear (front-biased so the higher grip stays stable)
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
    const rawDrive = driveForce;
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
          const avail = FxM * Math.sqrt(Math.max(0, 0.985 - (fy / Fmax) ** 2 * (input.helper ? 1 : 0.8)));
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
    const roll = 0.012 * mg + (W[0].grip < 0.9 ? 0.07 * mg : 0);
    let surfDrag = 0;
    for (const w of W) if (w.grip < 0.8) surfDrag += 0.07 * w.Fz * (1 - w.grip);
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

    // ---- arcade cornering (player, steering helper on) ----
    // The tyres alone cap a full arrow at ~1.5 g (a 150 m circle at 165 km/h), give less while braking, and take a
    // moment to build up. Here the car's path (and nose with it) is turned by whatever it is short of what the
    // arrow asks for, so a held arrow always turns at the rate it asks, at any speed and under braking.
    this.arcA = 0;
    if (helperOn && vLong > 3 && speed > 3) {
      // lateral acceleration the path actually got this tick (+ = to the right)
      let dphi = Math.atan2(this.vx, this.vz) - Math.atan2(this.vx0, this.vz0);
      dphi = Math.atan2(Math.sin(dphi), Math.cos(dphi));
      const aPath = -dphi / dt * speed;
      const aD = this.arcD * clamp((vLong - 3) / 4, 0, 1);
      const extra = aD > 0 ? Math.max(0, aD - Math.max(0, aPath)) : Math.min(0, aD - Math.min(0, aPath));
      if (extra !== 0) {
        const dA = (extra / speed) * dt, c = Math.cos(dA), sn = Math.sin(dA);
        const vx = this.vx, vz = this.vz;
        this.vx = vx * c - vz * sn; this.vz = vz * c + vx * sn;
        this.heading -= dA;
        this.arcA = extra;
      }
      // turning harder than the tyres could scrubs speed (the part beyond their grip only)
      const over = Math.abs(this.arcOver) * clamp((vLong - 3) / 4, 0, 1);
      if (over > 0) {
        const k = Math.max(0, 1 - (ARC_SCRUB * over * dt) / speed);
        this.vx *= k; this.vz *= k;
        const sl = clamp((over - 4) / 40, 0, 0.36);                        // tyres squeal (and mark) when it bites hard
        for (let i = 0; i < 4; i++) W[i].slip = Math.max(W[i].slip, i < 2 ? sl * 0.8 : sl);
      }
    }

    // ---- arcade drift (player): handbrake + arrow starts it, the arrow holds the angle and the line ----
    if (input.drift) this.driftStep(dt, input, speed, vLong, rawDrive, brakeTotal, drag, x0, z0, h0, slip0);
    else { if (this.dr) this.dr.on = false; this.drifting = 0; }

    // ---- body motion (visual) ----
    const kr = 60, cr = 9;
    this.rollV += (-(this.ay + (this.arcA || 0) * 0.5) * 0.0065 - this.roll) * kr * dt - this.rollV * cr * dt;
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

  // Arcade drift. The tyre model alone makes a slide scrub off speed and spin or snap back; here, while drifting,
  // the car's angle to its path and the path's curvature are steered directly: the arrow into the turn holds a
  // bigger angle and a tighter line, letting go straightens it out. Speed comes from the engine minus a modest
  // scrub, so a drift costs a little speed and turns tighter than grip alone.
  // The drift is signed (D.dir = the way the path bends, D.B = the nose's angle to the path, + = nose into the bend),
  // so the other arrow while sliding is a FLICK: the path swings through straight to the other side, the nose whips
  // across (faster than a plain angle change, with a little weight-transfer speed loss), and the slide carries on in
  // the new direction, link after link. Gas widens the angle, lifting tightens it, a firm brake lets the tyres catch.
  driftStep(dt, input, speed, vLongPre, rawDrive, brakeTotal, drag, x0, z0, h0, slip0) {
    const s = this.spec, W = this.wheels;
    const D = this.dr || (this.dr = { on: false, dir: 1, B: 0, c: 0, calm: 0, exit: false, flick: 0, lock: 0 });
    const u = this.steerInput;
    if (!D.on) {
      if (input.handbrake && speed > 11 && vLongPre > 8 && Math.abs(u) > 0.25 && this.gear > 0) {
        D.on = true; D.dir = Math.sign(u); D.held = DRIFT_ACTIVE; D.opp = 0; D.calm = 0; D.exit = false; D.flick = 0; D.lock = 0;
        D.B = D.dir * Math.max(0, -D.dir * slip0);
        D.c = 0;
        this.events.push({ type: 'drift' });
      } else { this.drifting = 0; return; }
    }
    D.lock = Math.max(0, D.lock - dt); D.flick = Math.max(0, D.flick - dt);
    // the other arrow, held clearly, while there is an angle to swing from: flick to the other side
    // (a quick tap of it only straightens the car so the tyres can catch; it has to be held a moment to flick)
    // 'driving the slide' = the arrow was held into it (or the handbrake is on) a moment ago. Only then does the other arrow flick; after
    // that (letting it settle, correcting on a straight) the other arrow just straightens the car and the tyres catch.
    D.held = u * D.dir > 0.4 || input.handbrake ? DRIFT_ACTIVE : Math.max(0, (D.held || 0) - dt);
    D.opp = D.held > 0 && -u * D.dir > DRIFT_FLICK_AT ? (D.opp || 0) + dt : 0;
    if (D.opp > DRIFT_OPP && Math.abs(D.B) > 0.2 && speed > 9 && this.gear > 0 && D.lock <= 0) {
      D.dir = -D.dir; D.flick = DRIFT_FLICK_TIME; D.lock = 0.4; D.w = 0; D.exit = false; D.calm = 0; D.opp = 0;
      if (input.handbrake) D.B += D.dir * 0.08;   // handbrake on the flick: a bigger kick
      this.events.push({ type: 'flick' });
    }
    const sg = D.dir, along = u * sg;                         // > 0: arrow held into the drift
    const braking = this.brake > 0.6 && this.throttle < 0.2;
    if (speed < 7 || this.gear <= 0 || braking) D.exit = true;
    if (Math.abs(u) < 0.12 && !input.handbrake) { D.calm += dt; if (D.calm > DRIFT_HOLD) D.exit = true; } else D.calm = 0; // arrow let go: the slide carries on a moment on a wider line
    if (D.exit && !braking && along > 0.4 && Math.abs(D.B) > 0.12 && speed > 9) D.exit = false;   // caught it again
    const thr = clamp(this.throttle, 0, 1);
    const straighten = D.flick <= 0 && D.held <= 0 && along < -0.25 && !input.handbrake;   // steering out of the drift: the angle closes up
    const mag = D.exit || straighten ? 0 : D.opp > 0 ? Math.abs(D.B) : clamp(0.3 + 0.28 * clamp(along, 0, 1) + (input.handbrake ? 0.1 : 0) + 0.1 * (thr - 0.55), 0.18, 0.7);
    if (straighten && Math.abs(D.B) < 0.1) D.exit = true;
    // the angle (measured into the drift's own direction) moves toward its target at a limited rate: quicker during a
    // flick, where it also eases in to the target so the nose lands softly, and gentle when the tyres catch
    const B0 = D.B, Bd = D.B * sg, gap = mag - Bd;
    const rate = gap > 0 ? (D.flick > 0 ? DRIFT_FLICK_RATE : 1.5) : (D.exit || straighten ? 1.5 : 1.8);
    // the nose's swing speed has limited acceleration (gentler in a flick), so it builds up and dies away smoothly: no snap at either end
    const mv = Math.min(rate, Math.abs(gap) * (D.flick > 0 ? 5 : 8) + 0.1) * Math.sign(gap), acc = D.flick > 0 ? DRIFT_FLICK_ACC : 18;
    D.w = clamp((D.w || 0) + clamp(mv - (D.w || 0), -acc * dt, acc * dt), -3.5, 3.5);
    let step = D.w * dt; if (Math.abs(step) > Math.abs(gap) && step * gap > 0) step = gap;
    D.B = (Bd + step) * sg;
    const swing = Math.abs(D.B - B0) / dt;                      // how fast the nose is moving across (rad/s)
    const gAvg = (W[0].grip + W[1].grip + W[2].grip + W[3].grip) / 4;
    const aGrip = s.mu * gAvg * LAT_GRIP * G * (1 + s.downforce * speed * speed * 1.6 / (this.m * G));
    const aD = D.exit ? aGrip * 0.7 * clamp(Math.abs(D.B) / 0.3, 0, 1) : aGrip * (0.8 + DRIFT_TURN * clamp(along, 0, 1)); // arrow held: a tighter line
    // the path's bend follows the wanted bend with a little inertia, so a flick swings it through straight, not in a jump
    D.c += (sg * aD - D.c) * Math.min(1, dt * (D.flick > 0 ? DRIFT_FLICK_BEND : 9));
    const thrust = Math.max(0, rawDrive) / this.m * 0.7;
    const scrub = 1.5 + 4 * Math.abs(D.B) + (1 - gAvg) * 6 + (input.handbrake ? 4.5 : 0) + (D.flick > 0 ? 3 : 0);
    let v = speed + (thrust - scrub - brakeTotal / this.m - drag / this.m - (this.slopeF || 0) * G) * dt;
    v = Math.max(0, v);
    // at a standstill atan2(0, 0) is 0 and would snap the car toward +Z: carry on from the heading and slip angle instead
    const phi = (speed > 0.5 ? Math.atan2(this.vx0, this.vz0) : h0 + D.B) - (D.c / Math.max(v, 5)) * dt;
    const head = phi - D.B;
    this.vx = Math.sin(phi) * v; this.vz = Math.cos(phi) * v;
    let dh = head - h0; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    this.heading = h0 + dh;
    this.yawRate = -dh / dt;
    this.x = x0 + this.vx * dt; this.z = z0 + this.vz * dt;
    this.ay += (D.c - this.ay) * Math.min(1, dt * 8);
    this.ax += ((v - speed) / dt - this.ax) * Math.min(1, dt * 8);
    this.steer = clamp(-D.B * 0.85, -s.maxSteer, s.maxSteer);   // front wheels point down the road: countersteer
    const sl = clamp(Math.abs(D.B) * 2.4 + swing * 0.12, 0, 1) * clamp(v / 8, 0, 1);
    W[2].slip = Math.max(W[2].slip, sl); W[3].slip = Math.max(W[3].slip, sl);
    W[0].slip = Math.max(W[0].slip, sl * 0.35); W[1].slip = Math.max(W[1].slip, sl * 0.35);
    this.spin = 0;
    if (D.exit && Math.abs(D.B) < 0.03) { D.on = false; this.yawRate = -Math.sign(D.c || sg) * aD / Math.max(v, 5) * 0.5; D.B = 0; D.c = 0; }
    this.drifting = D.on ? Math.abs(D.B) : 0;
  }
}
