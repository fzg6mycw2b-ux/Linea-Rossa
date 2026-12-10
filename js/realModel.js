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
// Loads only what is asked for (the menu car, then the race field); repeated calls share the same download.
// Decoded bytes are kept in the browser's Cache Storage, so a car downloads once per device rather than once per race.
// MODEL_REV must go up whenever any file in assets/cars changes, or phones keep the old copy.
const MODEL_REV = 2, CACHE = 'linea-rossa-cars-' + MODEL_REV;
const cacheP = (async () => {
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('linea-rossa-cars-') && k !== CACHE).map(k => caches.delete(k)));
    return await caches.open(CACHE);
  } catch (e) { return null; } // no Cache Storage here (private mode, sandboxed frame): download each time
})();
const b64ToBytes = s => {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s); // native decoder (Safari 18.2+)
  const bin = atob(s), b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
};
async function download(spec) {
  const cache = await cacheP;
  if (cache) try { const hit = await cache.match(spec.glb); if (hit) return await hit.arrayBuffer(); } catch (e) { /* fall through to the network */ }
  const res = await fetch(spec.glb);
  if (!res.ok) throw new Error('download failed (' + res.status + ')');
  const bytes = b64ToBytes((await res.text()).trim());
  if (cache) cache.put(spec.glb, new Response(bytes, { headers: { 'content-type': 'model/gltf-binary' } })).catch(() => {});
  return bytes.buffer;
}
const fetched = new Map(); // spec.id -> promise of the file's bytes, downloaded ahead of the race but not yet parsed
// at most 3 downloads at once: each one is decoded from base64 in memory, and several together can spike iOS past its limit
let inflight = 0; const waiters = [];
const takeSlot = async () => { if (inflight < 3) { inflight++; return; } await new Promise(r => waiters.push(r)); }; // a freed slot is handed straight on
const freeSlot = () => { const w = waiters.shift(); if (w) w(); else inflight--; };
const bytesOf = spec => {
  if (!fetched.has(spec.id)) fetched.set(spec.id, takeSlot().then(() => download(spec).finally(freeSlot)).catch(err => { fetched.delete(spec.id); throw err; }));
  return fetched.get(spec.id);
};
// Gets the next race's cars ready in the background while the menu is up: all downloads start at once, then the
// models are parsed one at a time with a pause between, so the menu never stalls for long.
let parseQueue = Promise.resolve();
// wanted(spec) is asked again just before each parse, so a car the player no longer needs (or a race that has
// already started) is never parsed mid-game.
export function prefetchRealModels(specs, wanted = () => true) {
  for (const s of specs) if (s.glb && !loaded.has(s.id) && !modelErrors[s.id] && !pending.has(s.id)) bytesOf(s).then(() => {
    parseQueue = parseQueue.then(() => new Promise(r => setTimeout(r, 150))).then(() => wanted(s) && preloadRealModels([s]));
  }, () => {});
}
const pending = new Map(); // spec.id -> promise
export async function preloadRealModels(specs, onProgress = () => {}) {
  const list = specs.filter(s => s.glb && !loaded.has(s.id) && !modelErrors[s.id]);
  if (!list.length) return;
  let done = 0;
  await Promise.all(list.map(spec => {
    if (!pending.has(spec.id)) pending.set(spec.id, loadOne(spec).finally(() => pending.delete(spec.id)));
    return pending.get(spec.id).then(() => { done++; onProgress(done / list.length); });
  }));
}
const loader = new GLTFLoader();
async function loadOne(spec) {
  try {
    const buf = await bytesOf(spec);
    const gltf = await loader.parseAsync(buf, '');
    prepare(gltf.scene);
    loaded.set(spec.id, { scene: gltf.scene });
    fetched.delete(spec.id); // the parsed scene replaces the raw bytes (dropped only now, so a second request never downloads it again)
  } catch (err) {
    modelErrors[spec.id] = String((err && err.message) || err).slice(0, 120);
    console.warn('Detailed model unavailable for', spec.id, err);
  }
}

// Frees the GPU copies of models no car on screen uses (phones run out of texture memory with every car resident).
export function releaseRealModels(keepIds) {
  for (const [id, { scene }] of loaded) {
    if (keepIds.has(id)) continue;
    const seen = new Set();
    scene.traverse(o => {
      if (!o.isMesh) return;
      o.geometry.dispose();
      for (const m of [].concat(o.material)) {
        if (seen.has(m)) continue; seen.add(m);
        for (const k in m) if (m[k] && m[k].isTexture) m[k].dispose();
        m.dispose();
      }
    });
    loaded.delete(id);
  }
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

// default node/material naming (the Giulia and the converted cars); other models override through spec.glbMap.
// GLTFLoader turns spaces in node names into underscores, so match either.
const DEF = { wheel: /3DWheel[ _](Front|Rear)[ _](L|R)/i, caliper: /^Calliper[ _](Front|Rear)[ _](L|R)/i, paint: /paint/i, tail: /red_glass/i };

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
    if (MAP.paint.test(n)) {
      const src = o.material; // keep the artist's baked shading and panel detail under the chosen colour
      if (src.aoMap && !paint.aoMap) { paint.aoMap = src.aoMap; paint.aoMapIntensity = src.aoMapIntensity; paint.needsUpdate = true; }
      if (src.normalMap && !paint.normalMap) { paint.normalMap = src.normalMap; paint.normalScale.copy(src.normalScale); paint.needsUpdate = true; }
      o.material = paint;
    }
    else if (MAP.tail.test(n)) o.material = tailMat;
    o.castShadow = !o.material.transparent;
    o.receiveShadow = !o.material.transparent;
  });

  // distance versions: each LOD_<name> node is a lighter copy of its sibling <name>; hidden until the car is far away
  const lodPairs = [];
  model.traverse(o => { if (o.name.startsWith('LOD_') && o.parent) { const full = o.parent.children.find(c => c.name === o.name.slice(4)); if (full) lodPairs.push([full, o]); } });
  for (const [, lod] of lodPairs) lod.visible = false;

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
  for (const [full, lod] of lodPairs) if (lod.parent !== full.parent) full.parent.attach(lod); // a calliper's copy follows it onto the steering
  body.attach(holder); // everything else rides on the suspension

  // overall size for camera framing
  const bb = new THREE.Box3().setFromObject(root), size = bb.getSize(new THREE.Vector3());
  const dims = { length: size.z, width: size.x, height: size.y, zf: bb.max.z, zr: bb.min.z };
  if (!ghost) { const sh = contactShadow(Math.min(size.x, spec.body.width), size.z); sh.position.z = (bb.max.z + bb.min.z) / 2; root.add(sh); own.push(sh.material, sh.material.map); sh.geometry && own.push(sh.geometry); }

  return {
    root, body, wheels, paint, tailMat, revMat, headMat, dims, real: true,
    setColor(hex) { if (paint) { const m = paintMaterial(hex); paint.color.copy(m.color); paint.metalness = m.metalness; paint.roughness = m.roughness; m.dispose(); } },
    setBrake(on) { if (!ghost) tailMat.emissiveIntensity = on ? 5 : 0.9; },
    far: false,
    setLod(dist) { // lighter copy beyond ~15 m (with a margin so it does not flicker at the boundary)
      if (ghost || !lodPairs.length) return;
      const far = this.far ? dist > 12 : dist > 15; if (far === this.far) return;
      this.far = far; for (const [full, lod] of lodPairs) { full.visible = !far; lod.visible = far; }
    },
    dispose() { for (const m of own) m && m.dispose && m.dispose(); }, // shared geometry stays cached for the next race
  };
}

function isAncestor(a, b) { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; }
