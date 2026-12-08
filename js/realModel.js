// Detailed glTF car models. A car spec with `glb` gets its artist-made model here; every other car
// (and any car whose file fails to load) keeps the procedural body from carModel.js.
// The returned object matches buildCarModel's API: root, body, wheels[{steer, spin, front, side}], dims, setColor, setBrake, dispose.
import * as THREE from '../lib/build/three.module.min.js';
import { GLTFLoader } from '../lib/jsm/loaders/GLTFLoader.js';
import { paintMaterial, contactShadow } from './carModel.js';

const loaded = new Map(); // spec.id -> { scene } once ready

export const hasRealModel = spec => !!spec.glb && loaded.has(spec.id);

export const modelErrors = {}; // spec.id -> why the detailed model could not be used (shown in the menu)

// Models ship as base64 text (the host only serves certain file types): fetch, decode, and hand the bytes to GLTFLoader.
export async function preloadRealModels(specs, onProgress = () => {}) {
  const list = specs.filter(s => s.glb && !loaded.has(s.id));
  const loader = new GLTFLoader();
  let done = 0;
  await Promise.all(list.map(async spec => {
    try {
      const res = await fetch(spec.glb);
      if (!res.ok) throw new Error('download failed (' + res.status + ')');
      const b64 = (await res.text()).trim();
      const bin = atob(b64), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      onProgress(0.5 / list.length + done / list.length);
      const gltf = await new Promise((ok, no) => loader.parse(bytes.buffer, '', ok, no));
      prepare(gltf.scene);
      loaded.set(spec.id, { scene: gltf.scene });
    } catch (err) {
      modelErrors[spec.id] = String((err && err.message) || err).slice(0, 120);
      console.warn('Detailed model unavailable for', spec.id, err);
    }
    done++; onProgress(done / list.length);
  }));
}

// one-time material fixes on the shared source scene
function prepare(scene) {
  scene.traverse(o => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      // real refraction needs an extra full-scene render per frame: fake glass with plain transparency instead
      if (m.transmission) { m.transmission = 0; m.transparent = true; m.opacity = Math.max(m.opacity, 0.35); }
      if (m.transparent) m.depthWrite = false;
      if (m.map) m.map.anisotropy = 8;
    }
  });
}

// default node/material naming (the Giulia); other models override through spec.glbMap
const DEF = { wheel: /3DWheel (Front|Rear) (L|R)/i, caliper: /^Calliper (Front|Rear) (L|R)/i, paint: /paint/i, tail: /red_glass/i };

export function buildRealModel(spec, colorHex, { ghost = false } = {}) {
  const MAP = Object.assign({}, DEF, spec.glbMap), WHEEL = MAP.wheel, CALIPER = MAP.caliper;
  const src = loaded.get(spec.id).scene;
  const model = src.clone(true); // geometry + shared materials are reused between instances
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const holder = new THREE.Group(); holder.add(model);
  root.add(holder);
  root.updateMatrixWorld(true);

  // find the wheels and orient/scale the model so it matches the physics car:
  // +z forward, +x left, front axle at z = a, rear axle at z = -b, tyres touching y = 0
  const wheelNodes = [], calipers = [];
  model.traverse(o => {
    if (WHEEL.test(o.name) && !o.isMesh && !wheelNodes.some(w => w.node === o || isAncestor(w.node, o))) {
      const [, fr, lr] = o.name.match(WHEEL); wheelNodes.push({ node: o, front: /^f/i.test(fr), left: /^l/i.test(lr) });
    }
    if (CALIPER.test(o.name)) { const [, fr, lr] = o.name.match(CALIPER); calipers.push({ node: o, front: /^f/i.test(fr), left: /^l/i.test(lr) }); }
  });
  const wpos = w => new THREE.Box3().setFromObject(w.node).getCenter(new THREE.Vector3());
  const avg = (sel) => { const v = new THREE.Vector3(); const l = wheelNodes.filter(sel); l.forEach(w => v.add(wpos(w))); return v.multiplyScalar(1 / Math.max(1, l.length)); };
  if (wheelNodes.length === 4) {
    const F = avg(w => w.front), Rr = avg(w => !w.front), Lf = avg(w => w.left), Rt = avg(w => !w.left);
    const fwd = F.clone().sub(Rr), left = Lf.clone().sub(Rt);
    holder.rotation.y = -Math.atan2(fwd.x, fwd.z);
    if (left.applyAxisAngle(new THREE.Vector3(0, 1, 0), holder.rotation.y).x < 0) holder.scale.x = -1; // mirrored export
    holder.updateMatrixWorld(true);
    const s = spec.wheelbase / Math.hypot(fwd.x, fwd.z);
    holder.scale.multiplyScalar(s);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(wheelNodes[0].node);
    const r = (box.max.y - box.min.y) / 2;
    const F2 = avg(w => w.front), R2 = avg(w => !w.front);
    const a = spec.wheelbase * (1 - spec.cgFront);
    holder.position.set(-(F2.x + R2.x) / 2, r - (F2.y + R2.y) / 2, a - F2.z);
  } else {
    // no tagged wheels: just fit the body to the spec length and sit it on the ground
    const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3());
    holder.scale.setScalar(spec.body.length / Math.max(size.x, size.z));
    holder.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(model), c = b2.getCenter(new THREE.Vector3());
    holder.position.set(-c.x, -b2.min.y, -c.z);
  }
  root.updateMatrixWorld(true);

  // per-instance materials
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1a10, emissiveIntensity: 0.9, roughness: 0.3, transparent: true, opacity: 0.85, depthWrite: false });
  const revMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffffff, emissiveIntensity: 0 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4e0, emissiveIntensity: 1 });
  const paint = ghost ? null : paintMaterial(colorHex);
  const ghostMat = ghost ? new THREE.MeshBasicMaterial({ color: 0x7fd4ff, transparent: true, opacity: 0.28, depthWrite: false }) : null;
  const own = [tailMat, revMat, headMat, paint, ghostMat].filter(Boolean);
  model.traverse(o => {
    if (!o.isMesh) return;
    if (ghost) { o.material = ghostMat; o.castShadow = o.receiveShadow = false; return; }
    const n = o.material.name || '';
    if (MAP.paint.test(n)) o.material = paint;
    else if (MAP.tail.test(n)) o.material = tailMat;
    o.castShadow = !o.material.transparent;
    o.receiveShadow = !o.material.transparent;
  });

  // wheels: steer group at the hub, spin group inside it; calipers steer but do not spin
  const wheels = [];
  const order = [[true, true], [true, false], [false, true], [false, false]]; // FL, FR, RL, RR like the physics
  for (const [front, left] of order) {
    const w = wheelNodes.find(x => x.front === front && x.left === left);
    const steer = new THREE.Group(), spin = new THREE.Group();
    steer.add(spin); root.add(steer);
    if (w) {
      const c = new THREE.Box3().setFromObject(w.node).getCenter(new THREE.Vector3());
      steer.position.copy(c); steer.updateMatrixWorld(true);
      spin.attach(w.node);
      const cal = calipers.find(x => x.front === front && x.left === left);
      if (cal) steer.attach(cal.node);
    }
    wheels.push({ steer, spin, front, side: left ? 1 : -1 });
  }
  body.attach(holder); // everything else rides on the suspension

  // overall size for camera framing
  const bb = new THREE.Box3().setFromObject(root), size = bb.getSize(new THREE.Vector3());
  const dims = { length: size.z, width: size.x, height: size.y, zf: bb.max.z, zr: bb.min.z };
  if (!ghost) { const sh = contactShadow(Math.min(size.x, spec.body.width), size.z); sh.position.z = (bb.max.z + bb.min.z) / 2; root.add(sh); own.push(sh.material, sh.material.map); sh.geometry && own.push(sh.geometry); }

  return {
    root, body, wheels, paint, tailMat, revMat, headMat, dims, real: true,
    setColor(hex) { if (paint) { const m = paintMaterial(hex); paint.color.copy(m.color); paint.metalness = m.metalness; paint.roughness = m.roughness; m.dispose(); } },
    setBrake(on) { if (!ghost) tailMat.emissiveIntensity = on ? 5 : 0.9; },
    dispose() { for (const m of own) m && m.dispose && m.dispose(); }, // shared geometry stays cached for the next race
  };
}

function isAncestor(a, b) { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; }
