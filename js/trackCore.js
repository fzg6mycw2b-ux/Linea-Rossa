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
      sky: { elevation: 12, azimuth: 200, turbidity: 6, rayleigh: 2.2, mie: 0.006, mieG: 0.86 },
      sunColor: 0xffc58a, sunIntensity: 5.4, hemiSky: 0xb9c8e6, hemiGround: 0x5a4a32, hemiIntensity: 1.52, envIntensity: 0.24,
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
      sunColor: 0xfff2e0, sunIntensity: 5.2, hemiSky: 0xbfd6ff, hemiGround: 0x3e4a2a, hemiIntensity: 1.45, envIntensity: 0.26,
      fog: 0xb9c9d9, fogDensity: 0.0003, exposure: 0.55, mtn: 0.32,
      look: { meadowA: 0x59762f, meadowB: 0x6d8a3a, forestA: 0x1c361d, forestB: 0x2b4a27, rockA: 0x8d877b, rockB: 0x686771, snow: 0xf4f7fb, treeLine: 300, snowLine: 480 },
      cloud: { lit: 0xffffff, shade: 0x8fa3c4, cover: 0.52, hazeTop: 0.14, glare: 0.22, glareSize: 3000 },
      sea: -999, hillAmp: 70, hillScale: 280, tilt: [0, -0.06], coast: null,
      grass: [0x4d6b2c, 0x5f7a34, 0x40592a], trees: 'alpine', treeCount: 4200, villas: 8,
    },
  },
  {
    id: 'citta',
    name: 'Città Notte',
    blurb: 'Night street circuit through a neon city. Wet tarmac, concrete walls and corner after corner: built for drifting.',
    width: 18,
    laps: 3, start: [-89, -571.5], curbK: 1 / 70,
    pts: [
      [-169, -571.5, 0], [-161, -571.5, 0], [-153, -571.5, 0], [-145, -571.5, 0], [-137, -571.5, 0], [-129, -571.5, 0], [-121, -571.5, 0], [-113, -571.5, 0], [-105, -571.5, 0], [-97, -571.5, 0], [-89, -571.5, 0], [-81, -571.5, 0],
      [-73, -571.5, 0], [-65, -571.5, 0], [-57, -571.5, 0], [-49, -571.5, 0], [-41, -571.5, 0], [-33, -571.9, 0], [-25.2, -574.1, 0], [-18, -577.8, 0], [-11.8, -583, 0], [-6.4, -589.1, 0], [-0.2, -594.3, 0], [7, -598, 0],
      [14.8, -600.2, 0], [22.9, -600.6, 0], [30.9, -599.3, 0], [38.4, -596.4, 0], [45.2, -591.9, 0], [50.8, -586.1, 0], [56.4, -580.2, 0], [63.2, -575.8, 0], [70.7, -572.8, 0], [78.7, -571.5, 0], [88.7, -570.8, 0], [98.3, -568.4, 0],
      [107.2, -564.1, 0], [115.1, -558.1, 0], [121.8, -550.8, 0], [126.9, -542.3, 0], [130.2, -532.9, 0], [131.7, -523.1, 0], [131.2, -513.2, 0], [128.9, -503.6, 0], [124.7, -494.7, 0], [118.4, -487.1, 0], [110.4, -481.5, 0], [101.2, -478.2, 0],
      [91.4, -477.4, 0], [81.7, -478.2, 0], [72, -476.9, 0], [62.9, -473.1, 0], [55.2, -467, 0], [49.4, -459.2, 0], [45.2, -450.6, 0], [41, -442.1, 0], [37.9, -434.7, 0], [36.4, -426.7, 0], [36.5, -418.5, 0], [38.3, -410.6, 0],
      [41.8, -403.2, 0], [46.3, -396.5, 0], [50.3, -387.4, 0], [51.9, -377.6, 0], [51, -367.7, 0], [47.5, -358.3, 0], [41.9, -350.2, 0], [34.3, -343.7, 0], [25.3, -339.3, 0], [15.6, -337.4, 0], [7.5, -336.7, 0], [-0.3, -334.5, 0],
      [-7.5, -330.7, 0], [-13.8, -325.4, 0], [-18.8, -319, 0], [-23.3, -310.3, 0], [-27.4, -301.8, 0], [-31, -292.8, 0], [-32.3, -283, 0], [-31.2, -273.2, 0], [-27.7, -264, 0], [-22.1, -255.8, 0], [-18.1, -248.9, 0], [-15.5, -241.3, 0],
      [-14.5, -233.3, 0], [-15.1, -225.2, 0], [-17.3, -217.5, 0], [-21, -210.3, 0], [-26.1, -204.1, 0], [-32.3, -199, 0], [-39.4, -195.2, 0], [-47.1, -192.9, 0], [-55.2, -192.3, 0], [-65.1, -192.4, 0], [-75.1, -192.6, 0], [-85.1, -192.8, 0],
      [-95.1, -193, 0], [-105.1, -193.1, 0], [-115.1, -193.3, 0], [-125.1, -193.5, 0], [-134.9, -192.4, 0], [-144.2, -189, 0], [-152.3, -183.5, 0], [-158.8, -176.1, 0], [-163.5, -167.4, 0], [-167.1, -160.2, 0], [-170.6, -153, 0], [-174.5, -146, 0],
      [-180.9, -141, 0], [-188.8, -139.3, 0], [-196.6, -141.3, 0], [-202.8, -146.4, 0], [-206.2, -153.8, 0], [-206.1, -161.7, 0], [-204.7, -171.2, 0], [-203.4, -180.7, 0], [-202.6, -190.6, 0], [-203.4, -198.6, 0], [-205.4, -206.4, 0], [-208.6, -213.7, 0],
      [-213, -220.5, 0], [-218.3, -226.5, 0], [-224.5, -231.6, 0], [-231.4, -235.6, 0], [-238.9, -238.5, 0], [-246.7, -240.2, 0], [-254.7, -240.7, 0], [-262.7, -239.9, 0], [-270.4, -237.9, 0], [-277.8, -234.7, 0], [-285, -231.2, 0], [-292.2, -227.7, 0],
      [-299.5, -224.4, 0], [-307.5, -223.4, 0], [-315.5, -225, 0], [-322.5, -229, 0], [-327.8, -235, 0], [-331, -242.4, 0], [-331.7, -250.4, 0], [-329.8, -258.3, 0], [-326.1, -265.5, 0], [-321, -271.7, 0], [-314.5, -276.6, 0], [-307.2, -280, 0],
      [-299.6, -282.5, 0], [-291.9, -284.9, 0], [-284.3, -287.4, 0], [-276.7, -289.9, 0], [-269.1, -292.4, 0], [-261.5, -294.8, 0], [-253.8, -297.3, 0], [-246.2, -299.8, 0], [-238.6, -302.3, 0], [-231, -304.7, 0], [-223.4, -307.2, 0], [-216, -310.6, 0],
      [-209.6, -315.5, 0], [-204.4, -321.7, 0], [-200.7, -328.9, 0], [-198.8, -336.7, 0], [-198.6, -344.8, 0], [-200.3, -352.7, 0], [-203.7, -360.1, 0], [-208.6, -366.5, 0], [-213.5, -372.9, 0], [-216.9, -380.2, 0], [-218.5, -388.1, 0], [-218.4, -396.2, 0],
      [-216.4, -404.1, 0], [-212.8, -411.4, 0], [-207.8, -417.8, 0], [-201.6, -423.1, 0], [-194.4, -426.9, 0], [-186.5, -429.2, 0], [-177, -432.1, 0], [-168.6, -437.4, 0], [-161.8, -444.7, 0], [-157, -453.4, 0], [-154.6, -463, 0], [-154.7, -473, 0],
      [-157.3, -482.6, 0], [-162.3, -491.2, 0], [-169.3, -498.3, 0], [-177.1, -504.4, 0], [-184.9, -510.6, 0], [-190.5, -516.6, 0], [-194.7, -523.5, 0], [-197.4, -531.3, 0], [-198.3, -539.4, 0], [-197.6, -547.5, 0], [-195.1, -555.2, 0], [-190.6, -561.9, 0],
      [-184.4, -567, 0], [-177, -570.3, 0],
    ],
    env: {
      city: true, night: true,
      sky: { elevation: 34, azimuth: 235 },
      sunColor: 0x9fb4ff, sunIntensity: 0.32, hemiSky: 0x3a4c86, hemiGround: 0x1a1420, hemiIntensity: 0.55,
      fog: 0x1a1628, fogDensity: 0.0011, exposure: 1.0, bloom: 0.5, bloomCap: 16, smokeLight: 0.5, mtn: 0,
      sea: -999, hillAmp: 0, hillScale: 340, tilt: [0, 0], coast: null,
      grass: [0x2a2a2e, 0x2a2a2e, 0x2a2a2e],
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
    if (def.env.city) {
      // street circuit: concrete walls close to the kerb, with a little more room on the outside of corners for sliding cars
      const run = Math.min(9, Math.abs(kk) * 900);
      wallL[i] = half + 2.5 + (kk > 0 ? run : 0);
      wallR[i] = half + 2.5 + (kk < 0 ? run : 0);
      continue;
    }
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
  for (let i = 0; i < N && !def.env.city; i++) {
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
  T.corners = findCorners(ks, N, ds);
  buildGrid(T);
  T.startIdx = def.start ? nearestIndex(T, def.start[0], def.start[1]) : 0;
  return T;
}

// Corners as the driver sees them: runs of curvature tighter than a 80 m radius, one direction, small gaps merged,
// anything under 18 m dropped. dir +1 = right-hander. i0..i1 = the corner's samples, iApex = its tightest point.
function findCorners(k, N, ds) {
  const KT = 1 / 80, MERGE = Math.round(14 / ds), MINLEN = Math.round(18 / ds);
  let s0 = 0; while (s0 < N && Math.abs(k[s0]) > KT) s0++;
  if (s0 === N) return [];                                   // no straight to start from
  const runs = []; let cur = null;
  for (let n = 1; n <= N; n++) {
    const kk = k[(s0 + n) % N];
    if (Math.abs(kk) <= KT) continue;
    const dir = kk > 0 ? 1 : -1;
    if (cur && cur.dir === dir && n - cur.n1 <= MERGE) cur.n1 = n;
    else { if (cur) runs.push(cur); cur = { dir, n0: n, n1: n }; }
  }
  if (cur) runs.push(cur);
  return runs.filter(r => r.n1 - r.n0 + 1 >= MINLEN).map(r => {
    let apex = r.n0, rmin = 1e9;
    for (let n = r.n0; n <= r.n1; n++) { const a = Math.abs(k[(s0 + n) % N]); if (a > 0 && 1 / a < rmin) { rmin = 1 / a; apex = n; } }
    return { dir: r.dir, i0: (s0 + r.n0) % N, i1: (s0 + r.n1) % N, iApex: (s0 + apex) % N, len: (r.n1 - r.n0 + 1) * ds, r: rmin };
  });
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
  else if (T.def.env.city) { out.type = 0; out.grip = 0.95; out.h = q.y; } // paved run-off up to the walls
  else {
    const gv = q.lat > 0 ? T.gravelR[i] : T.gravelL[i];
    const side = q.lat > 0 ? q.wallR : q.wallL;
    if (gv > 0.5 && a < side + 1) { out.type = 3; out.grip = 0.5; }
    else { out.type = 2; out.grip = 0.62; }
    out.h = a < side + 2 ? q.y - 0.02 : terrainHeight(G, x, z);
  }
  return out;
}
