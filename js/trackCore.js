// Track geometry, queries and terrain heightfield. Pure JS (no Three.js) so it can run in Node for testing.

export const TRACKS = [
  {
    id: 'riviera',
    name: 'Costa Riviera',
    blurb: 'Golden-hour seaside circuit. A long main straight along the cliffs, fast esses and a hilltop hairpin.',
    width: 14,
    laps: 3, start: [-210, 0], curbK: 1 / 230,
    // [x, z, y]  (x east, z south, y up) in metres
    pts: [
      [-450, 0, 0], [-150, 0, 0], [150, 0, 1], [290, -30, 3], [345, -125, 6], [305, -225, 9],
      [190, -255, 11], [70, -230, 12], [-25, -270, 13], [-55, -360, 15], [-10, -450, 17],
      [95, -495, 18], [215, -470, 19], [330, -520, 21], [420, -610, 24], [395, -715, 26],
      [290, -735, 26], [160, -670, 24], [20, -640, 22], [-140, -660, 21], [-290, -600, 18],
      [-440, -500, 14], [-545, -360, 9], [-585, -200, 5], [-560, -70, 2],
    ],
    env: {
      sky: { elevation: 6, azimuth: 200, turbidity: 6, rayleigh: 2.2, mie: 0.006, mieG: 0.86 },
      sunColor: 0xffc58a, sunIntensity: 3.2, hemiSky: 0xb9c8e6, hemiGround: 0x5a4a32, hemiIntensity: 0.9,
      fog: 0xcdbfb4, fogDensity: 0.00027, exposure: 0.68, mtn: 0.16,
      look: { meadowA: 0x8a8448, meadowB: 0x6f7a3a, forestA: 0x3f5226, forestB: 0x5d6d35, rockA: 0xc2b496, rockB: 0x958669, snow: 0xffffff, treeLine: 700, snowLine: 99999 },
      cloud: { lit: 0xfff0dc, shade: 0x8a8fa8, cover: 0.50, hazeTop: 0.16, glare: 0.55, glareSize: 5200 },
      sea: -4, hillAmp: 34, hillScale: 340, tilt: [0, -0.045], coast: { z: 70, slope: 0.18 },
      grass: [0x6f7a3a, 0x8a8a45, 0x5a6a30], trees: 'riviera', treeCount: 2600, villas: 26,
    },
  },
  {
    id: 'monte',
    name: 'Monte Alto',
    blurb: 'A twisting mountain ring through pine forest. Big elevation changes, blind crests and a tight downhill hairpin.',
    width: 12,
    laps: 3, start: [70, 4], curbK: 1 / 105,
    pts: [
      [0, 0, 20], [220, 10, 22], [380, -40, 26], [450, -160, 32], [400, -280, 40], [270, -300, 46],
      [180, -380, 52], [230, -500, 58], [360, -540, 60], [470, -620, 57], [430, -740, 52],
      [290, -760, 46], [150, -700, 41], [40, -740, 36], [-60, -660, 30], [-40, -540, 27],
      [-130, -450, 24], [-270, -470, 20], [-380, -390, 17], [-360, -250, 15], [-250, -190, 14],
      [-280, -80, 15], [-200, 20, 17],
    ],
    env: {
      sky: { elevation: 38, azimuth: 140, turbidity: 3, rayleigh: 1.2, mie: 0.004, mieG: 0.8 },
      sunColor: 0xfff2e0, sunIntensity: 3.6, hemiSky: 0xbfd6ff, hemiGround: 0x3e4a2a, hemiIntensity: 1.0,
      fog: 0xb9c9d9, fogDensity: 0.0003, exposure: 0.55, mtn: 0.32,
      look: { meadowA: 0x59762f, meadowB: 0x6d8a3a, forestA: 0x1c361d, forestB: 0x2b4a27, rockA: 0x8d877b, rockB: 0x686771, snow: 0xf4f7fb, treeLine: 300, snowLine: 480 },
      cloud: { lit: 0xffffff, shade: 0x8fa3c4, cover: 0.52, hazeTop: 0.14, glare: 0.22, glareSize: 3000 },
      sea: -999, hillAmp: 70, hillScale: 280, tilt: [0, -0.06], coast: null,
      grass: [0x4d6b2c, 0x5f7a34, 0x40592a], trees: 'alpine', treeCount: 4200, villas: 8,
    },
  },
];

// ---------- spline ----------
function cr(p0, p1, p2, p3, t) {
  // centripetal Catmull-Rom (Barry-Goldman)
  const d = (a, b) => Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), 0.5) || 1e-4;
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const L = (a, b, ta, tb) => a.map((v, k) => ((tb - u) * v + (u - ta) * b[k]) / (tb - ta));
  const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
  const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
  return L(B1, B2, t1, t2);
}

export function buildTrack(def, spacing = 2) {
  const P = def.pts.map(p => [p[0], p[2], p[1]]); // -> [x,y,z]
  const n = P.length;
  const dense = [];
  for (let i = 0; i < n; i++) {
    const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    for (let k = 0; k < 60; k++) dense.push(cr(p0, p1, p2, p3, k / 60));
  }
  // arc length
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[2] - a[2]));
  }
  const total = cum[dense.length];
  const N = Math.round(total / spacing);
  const ds = total / N;
  const px = new Float32Array(N), py = new Float32Array(N), pz = new Float32Array(N);
  let j = 0;
  for (let i = 0; i < N; i++) {
    const s = i * ds;
    while (cum[j + 1] < s) j++;
    const f = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    const a = dense[j], b = dense[(j + 1) % dense.length];
    px[i] = a[0] + (b[0] - a[0]) * f; py[i] = a[1] + (b[1] - a[1]) * f; pz[i] = a[2] + (b[2] - a[2]) * f;
  }
  // smooth elevation a bit
  for (let pass = 0; pass < 6; pass++) {
    const c = py.slice();
    for (let i = 0; i < N; i++) py[i] = (c[(i - 2 + N) % N] + c[(i - 1 + N) % N] + c[i] + c[(i + 1) % N] + c[(i + 2) % N]) / 5;
  }
  const tx = new Float32Array(N), tz = new Float32Array(N), nx = new Float32Array(N), nz = new Float32Array(N);
  const k = new Float32Array(N), slope = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = (i - 1 + N) % N, b = (i + 1) % N;
    let dx = px[b] - px[a], dz = pz[b] - pz[a];
    const l = Math.hypot(dx, dz); dx /= l; dz /= l;
    tx[i] = dx; tz[i] = dz; nx[i] = -dz; nz[i] = dx; // right-hand normal
    slope[i] = (py[b] - py[a]) / (2 * ds);
  }
  for (let i = 0; i < N; i++) {
    const a = (i - 2 + N) % N, b = (i + 2) % N;
    // signed curvature: + = turning right
    const cross = tx[a] * tz[b] - tz[a] * tx[b];
    k[i] = cross / (4 * ds);
  }
  const ks = k.slice();
  for (let pass = 0; pass < 4; pass++) {
    const c = ks.slice();
    for (let i = 0; i < N; i++) ks[i] = (c[(i - 1 + N) % N] + 2 * c[i] + c[(i + 1) % N]) / 4;
  }
  const half = def.width / 2;
  const wallL = new Float32Array(N), wallR = new Float32Array(N), curb = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const kk = ks[i];
    const run = Math.min(22, Math.abs(kk) * 3200);
    // outside of a right-hander (k>0) is the left side
    wallL[i] = half + 5 + (kk > 0 ? run : run * 0.15);
    wallR[i] = half + 5 + (kk < 0 ? run : run * 0.15);
  }
  for (let pass = 0; pass < 25; pass++) {
    const a = wallL.slice(), b = wallR.slice();
    for (let i = 0; i < N; i++) {
      wallL[i] = Math.max(a[i], (a[(i - 1 + N) % N] + a[i] + a[(i + 1) % N]) / 3);
      wallR[i] = Math.max(b[i], (b[(i - 1 + N) % N] + b[i] + b[(i + 1) % N]) / 3);
    }
  }
  // curbs: where curvature is significant, both sides, with a little lead in/out
  const cflag = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (Math.abs(ks[i]) > (def.curbK || 1 / 230)) cflag[i] = 1;
  for (let i = 0; i < N; i++) {
    let on = 0;
    for (let d = -6; d <= 6; d++) on |= cflag[(i + d + N) % N];
    curb[i] = on;
  }
  // gravel traps on the outside of fast/medium corners
  const gravelL = new Float32Array(N), gravelR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const g = Math.max(0, Math.min(1, (Math.abs(ks[i]) - 1 / 200) * 400));
    if (ks[i] > 0) gravelL[i] = g; else gravelR[i] = g;
  }
  for (let pass = 0; pass < 12; pass++) {
    const a = gravelL.slice(), b = gravelR.slice();
    for (let i = 0; i < N; i++) {
      gravelL[i] = Math.max(a[i], (a[(i - 1 + N) % N] + a[(i + 1) % N]) / 2);
      gravelR[i] = Math.max(b[i], (b[(i - 1 + N) % N] + b[(i + 1) % N]) / 2);
    }
  }
  const T = { def, N, ds, total: N * ds, px, py, pz, tx, tz, nx, nz, k: ks, slope, half, wallL, wallR, curb, curbW: 1.3, gravelL, gravelR };
  buildGrid(T);
  T.startIdx = def.start ? nearestIndex(T, def.start[0], def.start[1]) : 0;
  return T;
}

// spatial hash over samples for fast nearest queries
function buildGrid(T) {
  const cell = 40;
  const map = new Map();
  for (let i = 0; i < T.N; i++) {
    const key = Math.floor(T.px[i] / cell) + ',' + Math.floor(T.pz[i] / cell);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(i);
  }
  T.grid = { cell, map };
}

export function nearestIndex(T, x, z, hint = -1, maxR = 6) {
  let best = -1, bd = Infinity;
  if (hint >= 0) {
    for (let d = -40; d <= 40; d++) {
      const i = (hint + d + T.N) % T.N;
      const dx = T.px[i] - x, dz = T.pz[i] - z, dd = dx * dx + dz * dz;
      if (dd < bd) { bd = dd; best = i; }
    }
    if (bd < 45 * 45) return best;
  }
  const { cell, map } = T.grid;
  const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
  for (let r = 1; r <= maxR; r++) {
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
      const arr = map.get((cx + a) + ',' + (cz + b));
      if (!arr) continue;
      for (const i of arr) {
        const dx = T.px[i] - x, dz = T.pz[i] - z, dd = dx * dx + dz * dz;
        if (dd < bd) { bd = dd; best = i; }
      }
    }
    if (best >= 0 && bd < (r * cell) * (r * cell)) break;
  }
  if (best < 0 && maxR >= 6) {
    for (let i = 0; i < T.N; i++) {
      const dx = T.px[i] - x, dz = T.pz[i] - z, dd = dx * dx + dz * dz;
      if (dd < bd) { bd = dd; best = i; }
    }
  }
  return best;
}

// Returns {i, f, lat, y, s, wallL, wallR, k} – projection onto the centreline
export function query(T, x, z, hint = -1, out = {}) {
  const N = T.N;
  let i = nearestIndex(T, x, z, hint);
  // choose segment i->i+1 or i-1->i
  const dxp = x - T.px[i], dzp = z - T.pz[i];
  if (dxp * T.tx[i] + dzp * T.tz[i] < 0) i = (i - 1 + N) % N;
  const j = (i + 1) % N;
  const sx = T.px[j] - T.px[i], sz = T.pz[j] - T.pz[i];
  const L2 = sx * sx + sz * sz;
  let f = ((x - T.px[i]) * sx + (z - T.pz[i]) * sz) / L2;
  f = Math.max(0, Math.min(1, f));
  const cx = T.px[i] + sx * f, cz = T.pz[i] + sz * f;
  const nxx = T.nx[i] + (T.nx[j] - T.nx[i]) * f, nzz = T.nz[i] + (T.nz[j] - T.nz[i]) * f;
  out.i = i; out.f = f;
  out.lat = (x - cx) * nxx + (z - cz) * nzz;
  out.y = T.py[i] + (T.py[j] - T.py[i]) * f;
  out.s = (i + f) * T.ds;
  out.wallL = T.wallL[i] + (T.wallL[j] - T.wallL[i]) * f;
  out.wallR = T.wallR[i] + (T.wallR[j] - T.wallR[i]) * f;
  out.k = T.k[i];
  out.nx = nxx; out.nz = nzz;
  out.tx = T.tx[i]; out.tz = T.tz[i];
  out.slope = T.slope[i];
  return out;
}

// ---------- noise ----------
function hash(x, z) {
  let h = (x * 374761393 + z * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, z, oct = 5) {
  let s = 0, a = 0.5, f = 1, norm = 0;
  for (let o = 0; o < oct; o++) { s += a * vnoise(x * f, z * f); norm += a; a *= 0.5; f *= 2.03; }
  return s / norm;
}

export function hills(env, x, z) {
  let h = (fbm(x / env.hillScale + 11.3, z / env.hillScale - 4.7) - 0.45) * env.hillAmp * 2;
  h += x * env.tilt[0] + z * env.tilt[1];
  // distant mountains ring
  const r = Math.hypot(x, z + 350);
  if (r > 900) h += (r - 900) * (env.mtn ?? 0.3) * fbm(x / 500, z / 500, 3) * (env.coast ? Math.max(0, Math.min(1, (env.coast.z - z) / 600)) : 1);
  if (env.coast && z > env.coast.z) h -= (z - env.coast.z) * env.coast.slope;
  return h;
}

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Terrain heightfield: flat near the track, blending into hills.
export function buildTerrain(T, size = 2600, res = 300) {
  const env = T.def.env;
  const H = new Float32Array((res + 1) * (res + 1));
  const near = new Float32Array((res + 1) * (res + 1)); // distance-to-wall metric (for colouring)
  const step = size / res, half = size / 2;
  const cx = -100, cz = -370; // centre of the map
  const q = {};
  let hint = -1;
  for (let r = 0; r <= res; r++) {
    for (let c = 0; c <= res; c++) {
      const x = cx - half + c * step, z = cz - half + r * step;
      const hh = hills(env, x, z);
      hint = nearestIndex(T, x, z, -1, 4);
      const d = hint < 0 ? 1e9 : Math.hypot(x - T.px[hint], z - T.pz[hint]);
      let h = hh;
      if (d < 140) {
        query(T, x, z, hint, q);
        const side = q.lat > 0 ? q.wallR : q.wallL;
        const edge = side + 4;
        const t = smooth(edge, edge + 55, Math.abs(q.lat));
        h = (q.y - 0.03) * (1 - t) + hh * t;
        near[r * (res + 1) + c] = Math.abs(q.lat) - side;
      } else near[r * (res + 1) + c] = Math.min(d, 999);
      H[r * (res + 1) + c] = h;
    }
  }
  return { size, res, step, x0: cx - half, z0: cz - half, H, near };
}

export function terrainHeight(G, x, z) {
  const fx = (x - G.x0) / G.step, fz = (z - G.z0) / G.step;
  const c = Math.max(0, Math.min(G.res - 1, Math.floor(fx))), r = Math.max(0, Math.min(G.res - 1, Math.floor(fz)));
  const u = Math.max(0, Math.min(1, fx - c)), v = Math.max(0, Math.min(1, fz - r));
  const W = G.res + 1;
  const a = G.H[r * W + c], b = G.H[r * W + c + 1], d = G.H[(r + 1) * W + c], e = G.H[(r + 1) * W + c + 1];
  // match the triangle split used by PlaneGeometry (a,d,b) (d,e,b)
  if (u + v <= 1) return a + (b - a) * u + (d - a) * v;
  return e + (d - e) * (1 - u) + (b - e) * (1 - v);
}

// Surface under a point: type 0 road, 1 curb, 2 grass, 3 gravel
export function surfaceAt(T, G, x, z, hint, out = {}) {
  const q = query(T, x, z, hint, out);
  const a = Math.abs(q.lat);
  const i = q.i;
  if (a <= T.half) { out.type = 0; out.grip = 1; out.h = q.y; }
  else if (a <= T.half + T.curbW && T.curb[i]) { out.type = 1; out.grip = 0.96; out.h = q.y + 0.05 + 0.03 * Math.sin(q.s * 3.1); }
  else {
    const gv = q.lat > 0 ? T.gravelR[i] : T.gravelL[i];
    const side = q.lat > 0 ? q.wallR : q.wallL;
    if (gv > 0.5 && a < side + 1) { out.type = 3; out.grip = 0.5; }
    else { out.type = 2; out.grip = 0.62; }
    out.h = a < side + 2 ? q.y - 0.02 : terrainHeight(G, x, z);
  }
  return out;
}
