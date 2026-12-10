import * as THREE from '../lib/build/three.module.min.js';
import { mergeGeometries } from '../lib/jsm/utils/BufferGeometryUtils.js';

// Procedural car model built from the side-profile in the car spec.
// Model space: +z forward, +y up, +x = LEFT side of the car. Origin = centre of gravity at ground level.

const glassMat = () => new THREE.MeshPhysicalMaterial({ color: 0x0b0f14, metalness: 0.1, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.4 });
const darkPlastic = () => new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.55, metalness: 0.2 });
const carbon = () => new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.3, metalness: 0.5 });
const chrome = () => new THREE.MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.12, metalness: 1 });

export function paintMaterial(hex) {
  const c = new THREE.Color(hex);
  const hsl = {}; c.getHSL(hsl);
  return new THREE.MeshPhysicalMaterial({
    color: c, metalness: hsl.l > 0.75 ? 0.05 : 0.45, roughness: hsl.l > 0.75 ? 0.28 : 0.34,
    clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.1,
  });
}

function shapeFrom(pts) { const s = new THREE.Shape(); pts.forEach((p, i) => (i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1]))); s.closePath(); return s; }

// weld duplicate vertices so normals can be smoothed
export function weld(geo, eps = 1e-4) {
  const p = geo.attributes.position, map = new Map(), idx = [], pos = [];
  const src = geo.index ? geo.index.array : null, n = src ? src.length : p.count;
  const groups = geo.groups.length ? geo.groups : [{ start: 0, count: n, materialIndex: 0 }];
  const groupOf = k => { for (const g of groups) if (k >= g.start && k < g.start + g.count) return g.materialIndex; return 0; };
  for (let k = 0; k < n; k++) {
    const i = src ? src[k] : k;
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const key = groupOf(k) + ':' + Math.round(x / eps) + '_' + Math.round(y / eps) + '_' + Math.round(z / eps);
    let j = map.get(key);
    if (j === undefined) { j = pos.length / 3; pos.push(x, y, z); map.set(key, j); }
    idx.push(j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function extrudeSide(pts, width, bevel) {
  const geo = new THREE.ExtrudeGeometry(shapeFrom(pts), { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 3, curveSegments: 12, steps: 1 });
  geo.translate(0, 0, -(width - bevel * 2) / 2);
  geo.rotateY(-Math.PI / 2);
  return weld(geo);
}

// soft dark blob under the car so it sits on the road even where the shadow map is coarse
export function contactShadow(W, L) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const grd = g.createRadialGradient(64, 64, 10, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.75)'); grd.addColorStop(0.6, 'rgba(0,0,0,0.45)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.35, L * 1.12).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -10 }));
  sh.position.y = 0.03; sh.renderOrder = 1;
  return sh;
}

// Merge a group's direct child meshes that share a material and shadow flags into one mesh each, baking every
// part's transform into its vertices. Looks identical, but a car costs a handful of draw calls instead of ~100
// (twice: main view and shadow map). Transparent, ordered or mirrored parts are left as they are.
function mergeParts(parent, dropped) {
  const bins = new Map();
  for (const m of parent.children) {
    if (!m.isMesh || m.children.length || m.isInstancedMesh || Array.isArray(m.material)) continue;
    if (m.material.transparent || m.renderOrder !== 0 || m.morphTargetInfluences) continue;
    m.updateMatrix();
    if (m.matrix.determinant() <= 0) continue;
    const key = m.material.uuid + (m.castShadow ? 'c' : '-') + (m.receiveShadow ? 'r' : '-');
    if (!bins.has(key)) bins.set(key, []);
    bins.get(key).push(m);
  }
  for (const list of bins.values()) {
    if (list.length < 2) continue;
    const names = ['position', 'normal', 'uv'].filter(n => list.some(m => m.geometry.attributes[n]));
    const geos = list.map(m => {
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const n of Object.keys(g.attributes)) if (!names.includes(n)) g.deleteAttribute(n);
      for (const n of names) if (!g.attributes[n]) g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * (n === 'uv' ? 2 : 3)), n === 'uv' ? 2 : 3));
      g.morphAttributes = {}; g.clearGroups();
      return g.applyMatrix4(m.matrix);
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());
    if (!merged) continue;
    const mm = new THREE.Mesh(merged, list[0].material);
    mm.castShadow = list[0].castShadow; mm.receiveShadow = list[0].receiveShadow;
    for (const m of list) { parent.remove(m); dropped.add(m.geometry); }
    parent.add(mm);
  }
}

export function buildCarModel(spec, colorHex, { ghost = false, lod = 'high' } = {}) {
  const B = spec.body;
  const L = B.length, Wd = B.width, H = B.height;
  const a = spec.wheelbase * (1 - spec.cgFront), b = spec.wheelbase * spec.cgFront;
  const over = L - spec.wheelbase;
  const rearOH = over * (B.rearShare || (B.style === 'rear' ? 0.56 : B.style === 'wedge' ? 0.47 : 0.53));
  const zr = -b - rearOH;               // rear bumper z
  const zf = zr + L;                    // front bumper z
  const Z = x => zr + x * L;            // fraction -> z
  const Y = y => y * H;
  const wr = spec.wheelR, R = B.wheelArch, sill = Math.max(0.17, wr * 0.55);

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const paint = ghost ? null : paintMaterial(colorHex);
  const mats = ghost ? null : { glass: glassMat(), plastic: darkPlastic(), carbon: carbon(), chrome: chrome() };
  const ghostMat = ghost ? new THREE.MeshBasicMaterial({ color: 0x7fd4ff, transparent: true, opacity: 0.28, depthWrite: false }) : null;
  const M = k => (ghost ? ghostMat : k === 'paint' ? paint : mats[k]);
  const add = (geo, mat, parent = body, cast = true) => { const m = new THREE.Mesh(geo, M(mat)); m.castShadow = cast && !ghost; m.receiveShadow = !ghost; parent.add(m); return m; };

  // ---- lower body with wheel arches ----
  const pts = B.lower.map(([x, y]) => [Z(x), Y(y)]);
  // pts runs rear-bottom -> over the top -> front-bottom. Add the underside with arches (front to rear).
  const fz = a, rz = -b; // axle z
  const arch = (cz, list) => {
    list.push([cz + R, sill], [cz + R, wr]);
    for (let k = 1; k < 12; k++) { const t = (k / 12) * Math.PI; list.push([cz + Math.cos(t) * R, wr + Math.sin(t) * R]); }
    list.push([cz - R, wr], [cz - R, sill]);
  };
  const under = [];
  arch(fz, under); arch(rz, under);
  under.push([zr + 0.15, sill + 0.04]);
  const lowerPts = pts.concat(under);
  const lowerGeo = extrudeSide(lowerPts, Wd, 0.09);
  // plan-view shaping: taper nose and tail, tumblehome on upper body
  {
    const p = lowerGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i); const y = p.getY(i), z = p.getZ(i);
      const nose = Math.max(0, (z - (zf - 0.75)) / 0.75), tail = Math.max(0, ((zr + 0.6) - z) / 0.6);
      const up = Math.max(0, Math.min(1, (y - 0.5 * H) / (0.3 * H)));
      x *= 1 - 0.13 * nose * nose - 0.07 * tail * tail - 0.06 * up;
      // flared arches: slightly wider over the wheels
      const nearF = Math.max(0, 1 - Math.abs(z - fz) / (R * 1.6)), nearR = Math.max(0, 1 - Math.abs(z - rz) / (R * 1.6));
      if (y > wr * 0.8 && y < wr + R * 1.15) x *= 1 + 0.025 * Math.max(nearF, nearR * 1.3);
      p.setX(i, x);
    }
    lowerGeo.computeVertexNormals();
  }
  add(lowerGeo, 'paint');
  const BEV = 0.072;
  const seg = (filter, y, pick) => {
    let best = null;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      if (!filter(p0) || !filter(p1)) continue;
      if ((y - p0[1]) * (y - p1[1]) > 0 || p0[1] === p1[1]) continue;
      const f = (y - p0[1]) / (p1[1] - p0[1]);
      const z = p0[0] + (p1[0] - p0[0]) * f;
      const sl = (p1[0] - p0[0]) / (p1[1] - p0[1]);
      if (best === null || pick(z, best.z)) best = { z, s: sl };
    }
    return best || { z: pick(1, 0) ? zf : zr, s: 0 };
  };
  const frontAt = y => { const r = seg(p => p[0] > zr + L * 0.6, y, (a, b) => a > b); r.z += BEV; return r; };
  const rearAt = y => { const r = seg(p => p[0] < zr + L * 0.4, y, (a, b) => a < b); r.z -= BEV; return r; };
  const topAt = z => {
    let best = -1;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      if ((z - p0[0]) * (z - p1[0]) > 0 || p0[0] === p1[0]) continue;
      const f = (z - p0[0]) / (p1[0] - p0[0]);
      best = Math.max(best, p0[1] + (p1[1] - p0[1]) * f);
    }
    return best + BEV;
  };

  // ---- greenhouse ----
  const cab = B.cabin.map(([x, y]) => [Z(x), Y(y)]);
  const belt = Math.min(cab[0][1], cab[cab.length - 1][1]);
  const cabPts = cab.concat([[cab[cab.length - 1][0] - 0.05, belt - 0.12], [cab[0][0] + 0.05, belt - 0.12]]);
  const cabW = Wd * 0.88;
  const cabGeo = extrudeSide(cabPts, cabW, 0.07);
  const roofY = Math.max(...cab.map(p => p[1]));
  const taperCab = (geo, k) => {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = Math.max(0, Math.min(1, (p.getY(i) - belt) / (roofY - belt)));
      p.setX(i, p.getX(i) * (1 - k * t));
    }
    geo.computeVertexNormals();
  };
  taperCab(cabGeo, 0.24);
  add(cabGeo, 'glass');
  // painted roof panel
  if (cab.length >= 4) {
    const top = cab.slice(1, cab.length - 1);
    const roofPts = top.map(p => [p[0], p[1] + 0.075]).concat(top.slice().reverse().map(p => [p[0], p[1] + 0.01]));
    const rGeo = extrudeSide(roofPts, cabW * (1 - 0.24) + 0.13, 0.025);
    add(rGeo, 'paint');
  }
  // ---- wheels ----
  const tireW = Math.min(0.3, wr * 0.8);
  const tireProfile = [[wr * 0.66, -tireW / 2], [wr * 0.93, -tireW / 2], [wr * 0.99, -tireW / 2 + 0.03], [wr, 0], [wr * 0.99, tireW / 2 - 0.03], [wr * 0.93, tireW / 2], [wr * 0.66, tireW / 2]].map(p => new THREE.Vector2(p[0], p[1]));
  const tireGeo = new THREE.LatheGeometry(tireProfile, lod === 'high' ? 28 : 16); tireGeo.rotateZ(Math.PI / 2);
  const tireMat = ghost ? ghostMat : new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.92 });
  const rimMat = ghost ? ghostMat : new THREE.MeshStandardMaterial({ color: spec.wheelColor, metalness: 0.85, roughness: 0.28 });
  const discMat = ghost ? ghostMat : new THREE.MeshStandardMaterial({ color: 0x6c6c6c, metalness: 0.9, roughness: 0.45 });
  const calMat = ghost ? ghostMat : new THREE.MeshStandardMaterial({ color: spec.caliper, metalness: 0.3, roughness: 0.4 });
  const rimR = wr * 0.68;
  const spokeGeo = new THREE.BoxGeometry(0.035, rimR * 0.95, 0.05); spokeGeo.translate(0, rimR * 0.48, 0);
  const wheels = [];
  const positions = [[fz, 1], [fz, -1], [rz, 1], [rz, -1]]; // FL, FR, RL, RR  (+x = left)
  for (const [wz, side] of positions) {
    const steerG = new THREE.Group();
    steerG.position.set(side * (spec.trackW / 2), wr, wz);
    root.add(steerG);
    const spin = new THREE.Group(); steerG.add(spin);
    const tire = new THREE.Mesh(tireGeo, tireMat); tire.castShadow = !ghost; spin.add(tire);
    if (!ghost) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, tireW * 0.92, 20, 1, true).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6, side: THREE.DoubleSide }));
      spin.add(barrel);
      const lip = new THREE.Mesh(new THREE.TorusGeometry(rimR * 0.98, 0.018, 6, 28).rotateY(Math.PI / 2), rimMat);
      lip.position.x = side * tireW * 0.42; spin.add(lip);
      const nSp = spec.id === 'giuliana' ? 5 : 10;
      for (let k = 0; k < nSp; k++) {
        const sp = new THREE.Mesh(spokeGeo, rimMat);
        sp.rotation.x = (k / nSp) * Math.PI * 2; sp.position.x = side * tireW * 0.36;
        spin.add(sp);
      }
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 10).rotateZ(Math.PI / 2), rimMat); hub.position.x = side * tireW * 0.38; spin.add(hub);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.82, rimR * 0.82, 0.03, 24).rotateZ(Math.PI / 2), discMat);
      disc.position.x = side * tireW * 0.1; steerG.add(disc);
      const cal = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.2), calMat);
      cal.position.set(side * tireW * 0.18, rimR * 0.55, -0.08 * (wz > 0 ? 1 : -1)); steerG.add(cal);
    }
    wheels.push({ steer: steerG, spin, front: wz > 0, side });
  }
  // dark wheel wells / chassis block so you can't see through the arches
  add(new THREE.BoxGeometry(Wd - tireW * 2 - 0.12, wr + R - sill - 0.04, L * 0.9).translate(0, (sill + wr + R) / 2 - 0.04, (zf + zr) / 2), 'plastic', body, false);

  // ---- lights ----
  const headMat = ghost ? ghostMat : new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe8f0ff, emissiveIntensity: 2.2, roughness: 0.2 });
  const tailMat = ghost ? ghostMat : new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1a10, emissiveIntensity: 0.9, roughness: 0.3 });
  const revMat = ghost ? ghostMat : new THREE.MeshStandardMaterial({ color: 0x555555, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3 });
  const half = Wd / 2;
  const yHood = topAt(zf - 0.32) - BEV;     // hood height near the nose
  const yDeck = topAt(zr + 0.28) - BEV;     // boot-lid height near the tail
  const onFront = (mat, geo, x, y, yaw = 0, inset = 0.012) => {
    const f = frontAt(y); const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, f.z - inset); m.rotation.set(Math.atan(f.s), yaw, 0); body.add(m); return m;
  };
  const onRear = (mat, geo, x, y, yaw = 0, inset = 0.012) => {
    const r = rearAt(y); const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, r.z + inset); m.rotation.set(-Math.atan(r.s), yaw, 0); body.add(m); return m;
  };
  const box = (w, h, d = 0.05) => new THREE.BoxGeometry(w, h, d);
  for (const s of [-1, 1]) {
    const hx = s * (half * 0.8 - 0.26);
    switch (B.lights) {
      case 'slim': onFront(headMat, box(0.44, 0.07), hx, yHood - 0.07, s * 0.22); onFront(headMat, box(0.34, 0.02), hx + s * 0.03, yHood - 0.14, s * 0.22); break;
      case 'angular': onFront(headMat, box(0.46, 0.1), hx, yHood - 0.08, s * 0.2); break;
      case 'round': { const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 18, 12), headMat); m.scale.set(1, 0.85, 0.5); const z = zf - 0.5; m.position.set(s * (half * 0.78 - 0.2), topAt(z) - 0.04, z); m.rotation.x = 0.55; body.add(m); break; }
      case 'popup': { const pz = zf - 0.42; const m = new THREE.Mesh(box(0.36, 0.02, 0.3), ghost ? ghostMat : M('paint')); m.position.set(hx, topAt(pz) + 0.005, pz); body.add(m); onFront(headMat, box(0.36, 0.06), hx, yHood - 0.1, 0); break; }
      case 'y': onFront(headMat, box(0.5, 0.035), hx, yHood - 0.04, s * 0.3); onFront(headMat, box(0.04, 0.12), hx + s * 0.16, yHood - 0.1, s * 0.3); break;
    }
    const tx = s * (half * 0.8 - 0.26);
    const ty = yDeck - 0.09;
    switch (B.tail) {
      case 'split': onRear(tailMat, box(0.46, 0.085), tx, ty, -s * 0.2); onRear(tailMat, box(0.16, 0.06), s * (half * 0.8 - 0.6), ty - 0.01, 0); break;
      case 'quadround': for (const o of [0, 0.25]) onRear(tailMat, new THREE.CylinderGeometry(0.085, 0.085, 0.05, 20).rotateX(Math.PI / 2), s * (half * 0.8 - 0.16 - o), ty - 0.02); break;
      case 'tri': for (let k = 0; k < 3; k++) onRear(tailMat, box(0.055, 0.17), s * (half * 0.8 - 0.14 - k * 0.09), ty - 0.04); break;
      case 'y': onRear(tailMat, box(0.42, 0.04), tx, ty + 0.02, -s * 0.2); onRear(tailMat, box(0.05, 0.12), tx - s * 0.12, ty - 0.03); break;
      case 'bar': onRear(tailMat, box(0.48, 0.085), s * (half * 0.8 - 0.3), ty, -s * 0.1); break;
    }
    onRear(revMat, box(0.12, 0.045), s * (half * 0.8 - 0.62), ty - 0.13);
  }
  if (spec.id === 'pfalz') onRear(tailMat, box(Wd * 0.62, 0.03), 0, yDeck - 0.06);

  // ---- grille & intakes ----
  if (!ghost) {
    const gy = Y(0.3) + (yHood - Y(0.3)) * 0.45;
    const dark = mats.plastic;
    const addBox = (w, h, d, x, y, z, mat = dark) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); body.add(m); return m; };
    const lowY = Y(0.3) + 0.06;
    switch (B.grille) {
      case 'shield': {
        const sh = new THREE.Shape();
        sh.moveTo(0, -0.22); sh.lineTo(0.15, 0.05); sh.quadraticCurveTo(0.17, 0.16, 0.08, 0.17); sh.lineTo(-0.08, 0.17); sh.quadraticCurveTo(-0.17, 0.16, -0.15, 0.05); sh.closePath();
        const g = new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.014, bevelSegments: 2 });
        const f = frontAt(gy);
        const rim = new THREE.Mesh(g, mats.chrome); rim.scale.set(1.13, 1.1, 1); rim.position.set(0, gy, f.z - 0.035); rim.rotation.x = Math.atan(f.s); body.add(rim);
        const m = new THREE.Mesh(g, dark); m.position.set(0, gy, f.z - 0.025); m.rotation.x = Math.atan(f.s); body.add(m);
        for (const s of [-1, 1]) onFront(dark, box(0.46, 0.1, 0.05), s * 0.5, gy - 0.1, s * 0.12);
        onFront(dark, box(Wd * 0.5, 0.06, 0.05), 0, lowY);
        break;
      }
      case 'kidney':
        for (const s of [-1, 1]) { onFront(mats.chrome, box(0.31, 0.3, 0.05), s * 0.17, gy); onFront(dark, box(0.27, 0.26, 0.05), s * 0.17, gy, 0, 0.0); }
        for (const s of [-1, 1]) onFront(dark, box(0.36, 0.13, 0.05), s * 0.56, lowY + 0.04, s * 0.1);
        break;
      case 'wide': onFront(dark, box(Wd * 0.55, 0.19), 0, gy); onFront(dark, box(Wd * 0.42, 0.08), 0, lowY); break;
      case 'slot': onFront(dark, box(Wd * 0.48, 0.05), 0, yHood - 0.11); onFront(dark, box(Wd * 0.7, 0.12), 0, lowY + 0.02); break;
      default: for (const s of [-1, 1]) onFront(dark, box(0.42, 0.13), s * 0.5, lowY + 0.06, s * 0.15); onFront(dark, box(0.5, 0.07), 0, lowY + 0.07);
    }
    // exhaust tips & diffuser placed on the rear face
    const exY = sill + 0.08;
    // front splitter & rear diffuser
    addBox(Wd * 0.8, 0.03, 0.22, 0, sill - 0.035, frontAt(sill + 0.05).z - 0.1, mats.carbon);
    addBox(Wd * 0.66, 0.1, 0.3, 0, sill + 0.01, rearAt(sill + 0.06).z + 0.13, mats.carbon);
    // side skirts
    for (const s of [-1, 1]) addBox(0.05, 0.07, spec.wheelbase - R * 2 - 0.1, s * (half - 0.03), sill + 0.03, (fz + rz) / 2, mats.carbon);
    // exhausts
    const ex = B.exhaust, exGeo = new THREE.CylinderGeometry(0.048, 0.052, 0.16, 14, 1, true).rotateX(Math.PI / 2);
    const exMat = new THREE.MeshStandardMaterial({ color: 0x9a9a9a, metalness: 1, roughness: 0.25, side: THREE.DoubleSide });
    const exPos = ex === 4 ? [-0.62, -0.5, 0.5, 0.62] : ex === 2 ? [-0.09, 0.09] : [-0.55];
    for (const x of exPos) { const m = new THREE.Mesh(exGeo, exMat); m.position.set(x * half / 0.95, exY, rearAt(exY).z + 0.03); body.add(m); }
    // mirrors
    const mz = Z(B.cabin[B.cabin.length - 1][0]) - 0.15;
    for (const s of [-1, 1]) {
      const mm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.12), paint); mm.position.set(s * (cabW / 2 + 0.1), belt + 0.06, mz); mm.castShadow = true; body.add(mm);
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.07), mats.chrome); glass.position.set(s * (cabW / 2 + 0.1), belt + 0.06, mz - 0.061); glass.rotation.y = Math.PI; body.add(glass);
    }
    // hood vents
    if (B.vents) for (const s of [-1, 1]) {
      const hz = Z(0.82);
      addBox(0.1, 0.014, 0.3, s * 0.32, topAt(hz) - 0.005, hz).rotation.x = 0.08;
    }
    // spoilers
    const deckY = topAt(zr + 0.25);
    if (B.spoiler === 'wing') {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(Wd * 0.92, 0.035, 0.34), mats.carbon);
      wing.position.set(0, deckY + 0.38, zr + 0.28); wing.rotation.x = -0.12; wing.castShadow = true; body.add(wing);
      for (const s of [-1, 1]) {
        addBox(0.03, 0.4, 0.16, s * 0.3, deckY + 0.18, zr + 0.3, mats.carbon);
        addBox(0.02, 0.16, 0.4, s * Wd * 0.46, deckY + 0.38, zr + 0.28, mats.carbon);
      }
    } else if (B.spoiler === 'ducktail') {
      const m = new THREE.Mesh(new THREE.BoxGeometry(Wd * 0.8, 0.05, 0.16), paint); m.position.set(0, deckY + 0.03, zr + 0.12); m.rotation.x = -0.35; body.add(m);
    } else if (B.spoiler === 'lip') {
      addBox(Wd * 0.76, 0.02, 0.1, 0, deckY + 0.02, zr + 0.08, mats.carbon).rotation.x = -0.3;
    }
  }

  // contact shadow
  if (!ghost) { const sh = contactShadow(Wd, L); sh.position.z = (zf + zr) / 2; root.add(sh); }

  // merge static parts (body, and each wheel's spinning and steering parts) to cut draw calls
  {
    const dropped = new Set();
    mergeParts(body, dropped);
    for (const w of wheels) { mergeParts(w.spin, dropped); mergeParts(w.steer, dropped); }
    const inUse = new Set(); root.traverse(o => { if (o.geometry) inUse.add(o.geometry); });
    for (const g of dropped) if (!inUse.has(g)) g.dispose();
  }

  return {
    root, body, wheels, paint, tailMat, revMat, headMat,
    dims: { length: L, width: Wd, height: H, zf, zr },
    setColor(hex) { if (paint) { const n = paintMaterial(hex); paint.color.copy(n.color); paint.metalness = n.metalness; paint.roughness = n.roughness; n.dispose(); } },
    setBrake(on, reverse) {
      if (ghost) return;
      tailMat.emissiveIntensity = on ? 4.5 : 0.9;
      revMat.emissiveIntensity = reverse ? 3 : 0;
    },
    dispose() {
      root.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.dispose) { if (o.material.map && o.material.map.isCanvasTexture) o.material.map.dispose(); o.material.dispose(); } });
    },
  };
}
