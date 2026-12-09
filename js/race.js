// Race simulation glue: per-car track tracking, ground/surface, walls, car-car contacts, laps. No rendering.
import { Vehicle } from './physics.js';
import { query, surfaceAt } from './trackCore.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class RaceCar {
  constructor(spec, T, G, { player = false, name = '', color = 0 } = {}) {
    this.veh = new Vehicle(spec);
    this.spec = spec; this.T = T; this.G = G;
    this.player = player; this.name = name; this.color = color;
    this.trackIdx = 0; this.lat = 0; this.s = 0; this.sRel = 0; this.lap = 0; this.progress = 0;
    this.half = false; this.finished = false; this.finishTime = 0;
    this.lapTimes = []; this.lapStart = 0; this.bestLap = Infinity;
    this.surf = [{}, {}, {}, {}]; this.q = {};
    this.raceActive = false; this.wrongWay = 0; this.events = [];
    this.groundY = 0; this.pitchG = 0; this.rollG = 0;
    this.onCurb = false; this.offRoad = 0; this.hitT = 0;
    this.surfaceFn = (x, z, i) => surfaceAt(this.T, this.G, x, z, this.trackIdx, this.surf[i]);
  }

  place(x, z, heading) {
    this.veh.reset(x, z, heading);
    const q = query(this.T, x, z, -1, this.q);
    this.trackIdx = q.i; this.updateTrack(true);
    // ground height and slope under the car before physics runs (cars wait on the grid without stepping; Monte Alto's grid is 20 m up)
    const v = this.veh, fx = Math.sin(heading), fz = Math.cos(heading), half = v.L / 2, s = {};
    const hf = surfaceAt(this.T, this.G, x + fx * half, z + fz * half, this.trackIdx, s).h || 0;
    const hr = surfaceAt(this.T, this.G, x - fx * half, z - fz * half, this.trackIdx, s).h || 0;
    this.groundY = (hf + hr) / 2; this.pitchG = Math.atan2(hf - hr, v.L);
    v.y = this.groundY;
  }

  updateTrack(init = false) {
    const T = this.T, v = this.veh;
    const q = query(T, v.x, v.z, init ? -1 : this.trackIdx, this.q);
    this.trackIdx = q.i; this.lat = q.lat; this.s = q.s;
    const startS = T.startIdx * T.ds;
    const rel = (q.s - startS + T.total) % T.total;
    if (!init) {
      if (this.sRel > T.total * 0.75 && rel < T.total * 0.25) {
        if (this.half) { this.lap++; this.half = false; this.events.push({ type: 'lap' }); }
        else { this.lap++; this.events.push({ type: 'cross' }); }
      } else if (this.sRel < T.total * 0.25 && rel > T.total * 0.75) this.lap--;
      if (rel > T.total * 0.4 && rel < T.total * 0.6) this.half = true;
    }
    this.sRel = rel;
    this.progress = this.lap * T.total + rel;
    // wrong way detection
    const dirDot = Math.sin(v.heading) * q.tx + Math.cos(v.heading) * q.tz;
    this.wrongWay = (dirDot < -0.3 && v.speed > 3) ? this.wrongWay + 1 : 0;
    return q;
  }

  step(dt, input) {
    const v = this.veh, T = this.T;
    // gravity along slope
    const q = this.q;
    const fwdSlope = q.slope * (Math.sin(v.heading) * q.tx + Math.cos(v.heading) * q.tz);
    v.slopeF = Math.abs(this.lat) < T.half + 4 ? fwdSlope : this.pitchG;
    v.step(dt, input, this.surfaceFn);
    this.updateTrack();
    // ground height: average of wheel contact heights
    let h = 0, curb = false, off = 0;
    for (let k = 0; k < 4; k++) { const s = this.surf[k]; h += s.h || 0; if (s.type === 1) curb = true; if (s.type >= 2) off++; }
    const hf = ((this.surf[0].h || 0) + (this.surf[1].h || 0)) / 2, hr = ((this.surf[2].h || 0) + (this.surf[3].h || 0)) / 2;
    const hl = ((this.surf[0].h || 0) + (this.surf[2].h || 0)) / 2, hrr = ((this.surf[1].h || 0) + (this.surf[3].h || 0)) / 2;
    this.groundY = h / 4;
    this.pitchG = Math.atan2(hf - hr, v.L);
    this.rollG = Math.atan2(hl - hrr, v.spec.trackW);
    this.onCurb = curb; this.offRoad = off;
    v.y += (this.groundY - v.y) * Math.min(1, dt * 25);
    // walls
    this.hitT = Math.max(0, this.hitT - dt);
    const side = this.lat > 0 ? q.wallR : q.wallL;
    const lim = side - v.spec.body.width * 0.5 - 0.15;
    const over = Math.abs(this.lat) - lim;
    if (over > 0) {
      const sgn = Math.sign(this.lat);
      const nx = q.nx * sgn, nz = q.nz * sgn; // outward normal
      v.x -= nx * over; v.z -= nz * over;
      const vn = v.vx * nx + v.vz * nz;
      if (vn > 0) {
        const e = 0.25;
        v.vx -= (1 + e) * vn * nx; v.vz -= (1 + e) * vn * nz;
        const fr = clamp(1 - vn * 0.035, 0.6, 0.99);
        v.vx *= fr; v.vz *= fr;
        // glancing blows straighten the car along the wall
        v.yawRate *= 0.7;
        const th = Math.atan2(q.tx, q.tz) + (Math.sin(v.heading) * q.tx + Math.cos(v.heading) * q.tz < 0 ? Math.PI : 0);
        let dh = th - v.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        v.heading += clamp(dh, -0.5, 0.5) * clamp(vn * 0.03, 0, 0.35);
        if (vn > 1.5) this.events.push({ type: 'hit', strength: vn, x: v.x + nx * 1, z: v.z + nz * 1, nx, nz });
        this.hitT = 0.25;
      } else if (v.speed > 3) this.events.push({ type: 'scrape', strength: v.speed });
    }
  }

  resetToTrack(back = 0) {
    const T = this.T;
    const i = (this.trackIdx - Math.round(back / T.ds) + T.N) % T.N;
    const lat = clamp(this.lat, -T.half * 0.5, T.half * 0.5) * 0.3;
    const keepLap = this.lap, keepHalf = this.half, keepRel = this.sRel;
    this.veh.reset(T.px[i] + T.nx[i] * lat, T.pz[i] + T.nz[i] * lat, Math.atan2(T.tx[i], T.tz[i]));
    this.trackIdx = i;
    this.lap = keepLap; this.half = keepHalf;
    this.updateTrack();
    // avoid lap jumps when resetting across the line
    if (Math.abs(this.sRel - keepRel) > T.total / 2) { this.sRel = keepRel; }
    this.veh.y = T.py[i];
  }
}

// circle-pair collisions between cars
const _pts = [], _hits = [];
export function collideCars(cars) {
  // reuse the circle and hit arrays: this runs 120 times a second, so fresh arrays would feed the garbage collector
  for (let k = 0; k < cars.length; k++) {
    const c = cars[k], v = c.veh, L = c.spec.body.length, r = c.spec.body.width * 0.52;
    const fx = Math.sin(v.heading), fz = Math.cos(v.heading);
    const o = L * 0.27;
    const p = _pts[k] || (_pts[k] = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
    p[0][0] = v.x + fx * o; p[0][1] = v.z + fz * o; p[0][2] = r; p[0][3] = o;
    p[1][0] = v.x; p[1][1] = v.z; p[1][2] = r; p[1][3] = 0;
    p[2][0] = v.x - fx * o; p[2][1] = v.z - fz * o; p[2][2] = r; p[2][3] = -o;
  }
  const pts = _pts, hits = _hits; hits.length = 0;
  for (let a = 0; a < cars.length; a++) for (let b = a + 1; b < cars.length; b++) {
    const A = cars[a].veh, B = cars[b].veh;
    if (Math.abs(A.x - B.x) > 8 || Math.abs(A.z - B.z) > 8) continue;
    for (const pa of pts[a]) for (const pb of pts[b]) {
      const dx = pb[0] - pa[0], dz = pb[1] - pa[1];
      const d = Math.hypot(dx, dz), rr = pa[2] + pb[2];
      if (d >= rr || d < 1e-4) continue;
      const nx = dx / d, nz = dz / d, pen = rr - d;
      const ma = A.m, mb = B.m, tot = ma + mb;
      A.x -= nx * pen * mb / tot; A.z -= nz * pen * mb / tot;
      B.x += nx * pen * ma / tot; B.z += nz * pen * ma / tot;
      const rv = (B.vx - A.vx) * nx + (B.vz - A.vz) * nz;
      if (rv < 0) {
        const e = 0.3;
        const j = -(1 + e) * rv / (1 / ma + 1 / mb);
        A.vx -= j * nx / ma; A.vz -= j * nz / ma;
        B.vx += j * nx / mb; B.vz += j * nz / mb;
        // yaw from off-centre impact
        const yawA = pa[3] * ((-nx) * -Math.cos(A.heading) + (-nz) * Math.sin(A.heading));
        const yawB = pb[3] * ((nx) * -Math.cos(B.heading) + (nz) * Math.sin(B.heading));
        A.yawRate += clamp(yawA * j / A.I, -1.5, 1.5);
        B.yawRate += clamp(yawB * j / B.I, -1.5, 1.5);
        if (-rv > 1) hits.push({ a: cars[a], b: cars[b], strength: -rv, x: (pa[0] + pb[0]) / 2, z: (pa[1] + pb[1]) / 2 });
      }
    }
  }
  return hits;
}
