import * as THREE from '../lib/build/three.module.min.js';
import { Pass, FullScreenQuad } from '../lib/jsm/postprocessing/Pass.js';

// Tyre smoke / dust (soft lit particles), sparks, and skid marks.
// Smoke is drawn into its own buffer at a lower pixel density (soft puffs look the same) and blended over the scene
// afterwards: a car sliding through grass can stack dozens of screen-sized puffs, and at full phone resolution
// with anti-aliasing that blending is what made the frame rate drop. It is depth-tested by hand against the
// scene's depth texture, so it still hides behind cars and scenery exactly as before.
const SMOKE_VS = `
attribute float size; attribute float alpha; attribute vec3 tint; attribute float rot;
varying float vA; varying vec3 vC; varying vec2 vCS; varying float vR;
uniform float scale; uniform float k; uniform vec3 fogColor; uniform float fogDensity;
uniform vec3 uFocus; uniform float uOcc; uniform float uLight;
void main(){
  vec4 mv = modelViewMatrix * vec4(position,1.0);
  float d = -mv.z;
  // keep the driven car readable: a puff fades as it nears the lens, and thins where it sits between the camera
  // and the car (screen overlap with the car, and nearer than it). Smoke beside and behind the car is untouched.
  vec4 fv = viewMatrix * vec4(uFocus, 1.0);
  float dc = max(-fv.z, 0.5);
  float over = 1.0 - smoothstep(2.8 / dc, (2.8 + size * 0.5) / dc, length(mv.xy / max(d, 0.1) - fv.xy / dc));
  float occ = uOcc * over * smoothstep(0.3, 2.0, dc - d);
  float near = smoothstep(1.5, 5.5, d);
  gl_PointSize = min(size * scale * k / d, 900.0 * k);
  // draw the puff a little nearer the camera along its own view ray (same place and size on screen): a flat
  // sprite sitting on the road is otherwise sliced by it in a hard horizontal line; pulled forward, the road
  // cuts it lower down, where the soft puff has already faded out
  mv.xyz *= (d - min(size * 0.45, d * 0.5)) / d;
  gl_Position = projectionMatrix * mv;
  // a point sprite is flat at one depth, so its fog and spin are the same for every pixel: worked out once here
  float fd = -mv.z, f = 1.0 - exp(-fogDensity*fogDensity*fd*fd);
  vA = alpha * near * (1.0 - 0.88 * occ); vC = mix(tint * uLight, fogColor, f); vCS = vec2(cos(rot), sin(rot)); vR = rot;
}`;
const SMOKE_FS = `
varying float vA; varying vec3 vC; varying vec2 vCS; varying float vR;
uniform sampler2D tDepth; uniform vec2 invRes;
void main(){
  vec2 p = gl_PointCoord - 0.5;
  p = mat2(vCS.x,-vCS.y,vCS.y,vCS.x) * p;
  float d = length(p) * 2.0;
  if (d > 1.12) discard; // past the widest the noise below can push the edge: nothing to draw
  if (gl_FragCoord.z > texture2D(tDepth, gl_FragCoord.xy * invRes).r) discard; // behind the scene
  float n = sin(p.x*13.0+vR*3.0)*sin(p.y*11.0-vR*2.0)*0.12;
  float a = (1.0 - smoothstep(0.15, 1.0, d + n)) * vA; // edges in ascending order: reversed smoothstep is undefined in GLSL
  if (a < 0.003) discard;
  gl_FragColor = vec4(vC, a);
}`;
// premultiplied smoke over the scene: the same result as blending each puff straight onto it
const COMPOSITE_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const COMPOSITE_FS = 'uniform sampler2D tSmoke; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tSmoke, vUv); }';
const SPARK_VS = `
attribute float alpha; varying float vA; uniform float scale;
void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = 0.18*scale/-mv.z; vA = alpha; }`;
const SPARK_FS = `
varying float vA;
void main(){ float d = length(gl_PointCoord-0.5)*2.0; float a = (1.0-d)*vA; if(a<0.01) discard; gl_FragColor = vec4(vec3(1.0,0.62,0.2)*3.0, a); }`;

export class FX {
  constructor(scene, quality) {
    this.scene = scene;
    const N = quality === 'low' ? 260 : 520;
    this.N = N;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(N * 3); this.size = new Float32Array(N); this.alpha = new Float32Array(N); this.tint = new Float32Array(N * 3); this.rot = new Float32Array(N);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('rot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.smokeMat = new THREE.ShaderMaterial({
      vertexShader: SMOKE_VS, fragmentShader: SMOKE_FS, transparent: true, depthWrite: false, depthTest: false,
      // accumulate premultiplied: colour blends as before, alpha builds up coverage for the composite
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      uniforms: { scale: { value: 800 }, k: { value: 1 }, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 }, tDepth: { value: null }, invRes: { value: new THREE.Vector2() }, uFocus: { value: new THREE.Vector3() }, uOcc: { value: 0 }, uLight: { value: 1 } },
    });
    this.points = new THREE.Points(g, this.smokeMat); this.points.frustumCulled = false; // drawn by renderSmoke, not with the scene
    this.live = 0;
    this.p = Array.from({ length: N }, () => ({ life: 0, max: 1, vx: 0, vy: 0, vz: 0, s0: 1, s1: 1, a0: 0, spin: 0 }));
    this.next = 0;

    const SN = 240; this.SN = SN;
    const sg = new THREE.BufferGeometry();
    this.spos = new Float32Array(SN * 3); this.salpha = new Float32Array(SN);
    sg.setAttribute('position', new THREE.BufferAttribute(this.spos, 3).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('alpha', new THREE.BufferAttribute(this.salpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.sparkMat = new THREE.ShaderMaterial({ vertexShader: SPARK_VS, fragmentShader: SPARK_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { scale: { value: 800 } } });
    this.sparks = new THREE.Points(sg, this.sparkMat); this.sparks.frustumCulled = false; scene.add(this.sparks);
    this.sp = Array.from({ length: SN }, () => ({ life: 0, vx: 0, vy: 0, vz: 0 }));
    this.snext = 0;

    // skid marks
    const M = quality === 'low' ? 1500 : 3500; this.M = M;
    const kg = new THREE.BufferGeometry();
    this.kpos = new Float32Array(M * 4 * 3); this.ka = new Float32Array(M * 4);
    const idx = new Uint32Array(M * 6);
    for (let i = 0; i < M; i++) { const o = i * 4; idx.set([o, o + 2, o + 1, o + 1, o + 2, o + 3], i * 6); }
    kg.setAttribute('position', new THREE.BufferAttribute(this.kpos, 3).setUsage(THREE.DynamicDrawUsage));
    kg.setAttribute('a', new THREE.BufferAttribute(this.ka, 1).setUsage(THREE.DynamicDrawUsage));
    kg.setIndex(new THREE.BufferAttribute(idx, 1));
    kg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.skidMat = new THREE.ShaderMaterial({
      vertexShader: 'attribute float a; varying float vA; void main(){ vA=a; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);} ',
      fragmentShader: 'varying float vA; void main(){ gl_FragColor=vec4(0.03,0.03,0.035,vA); }',
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10,
    });
    this.skids = new THREE.Mesh(kg, this.skidMat); this.skids.frustumCulled = false; this.skids.renderOrder = 2;
    scene.add(this.skids);
    this.knext = 0; this.trails = new Map(); this.kDirty = false; this.kLo = Infinity; this.kHi = -1;
  }

  setView(renderer, camera, scene) {
    const h = renderer.getSize(new THREE.Vector2()).y * renderer.getPixelRatio();
    const sc = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    this.smokeMat.uniforms.scale.value = sc; this.sparkMat.uniforms.scale.value = sc;
    if (scene.fog) { this.smokeMat.uniforms.fogColor.value.copy(scene.fog.color); this.smokeMat.uniforms.fogDensity.value = scene.fog.density; }
  }

  smoke(x, y, z, vx, vy, vz, { size = 1.6, grow = 5, alpha = 0.35, life = 2.2, color = [0.86, 0.86, 0.88] } = {}) {
    const i = this.next; this.next = (this.next + 1) % this.N;
    const p = this.p[i];
    p.life = life; p.max = life; p.vx = vx; p.vy = vy; p.vz = vz; p.s0 = size; p.s1 = size + grow; p.a0 = alpha; p.spin = (Math.random() - 0.5) * 1.5;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.tint[i * 3] = color[0]; this.tint[i * 3 + 1] = color[1]; this.tint[i * 3 + 2] = color[2];
    this.rot[i] = Math.random() * 6.28;
  }
  spark(x, y, z, vx, vy, vz) {
    const i = this.snext; this.snext = (this.snext + 1) % this.SN;
    const p = this.sp[i]; p.life = 0.35 + Math.random() * 0.4; p.vx = vx; p.vy = vy; p.vz = vz;
    this.spos[i * 3] = x; this.spos[i * 3 + 1] = y; this.spos[i * 3 + 2] = z;
  }

  // add a skid segment for trail `key` from its previous point to (x,y,z) across direction (rx,rz)
  skid(key, x, y, z, rx, rz, w, strength) {
    const prev = this.trails.get(key);
    const lx = x - rx * w / 2, lz = z - rz * w / 2, rx2 = x + rx * w / 2, rz2 = z + rz * w / 2;
    if (prev) {
      const d = Math.hypot(x - prev.x, z - prev.z);
      if (d < 0.35) return;
      if (d < 4) {
        const i = this.knext; this.knext = (this.knext + 1) % this.M;
        const o = i * 12;
        const kp = this.kpos, py = prev.y + 0.02, ny = y + 0.02;
        kp[o] = prev.lx; kp[o + 1] = py; kp[o + 2] = prev.lz; kp[o + 3] = prev.rx; kp[o + 4] = py; kp[o + 5] = prev.rz;
        kp[o + 6] = lx; kp[o + 7] = ny; kp[o + 8] = lz; kp[o + 9] = rx2; kp[o + 10] = ny; kp[o + 11] = rz2;
        const a = Math.min(0.7, strength * 0.75), ka = this.ka, ko = i * 4;
        ka[ko] = prev.a; ka[ko + 1] = prev.a; ka[ko + 2] = a; ka[ko + 3] = a;
        this.kDirty = true; if (i < this.kLo) this.kLo = i; if (i > this.kHi) this.kHi = i;
        prev.a = a;
      } else prev.a = 0; // a jump (reset, teleport): the next stretch fades in from nothing instead of popping at the old opacity
      prev.x = x; prev.y = y; prev.z = z; prev.lx = lx; prev.lz = lz; prev.rx = rx2; prev.rz = rz2;
    } else this.trails.set(key, { x, y, z, lx, lz, rx: rx2, rz: rz2, a: 0 });
  }
  skidBreak(key) { this.trails.delete(key); }
  clearSkids() { this.ka.fill(0); this.kDirty = true; this.kLo = 0; this.kHi = this.M - 1; this.trails.clear(); }

  update(dt) {
    const N = this.N;
    let live = 0;
    for (let i = 0; i < N; i++) {
      const p = this.p[i];
      if (p.life <= 0) { this.alpha[i] = 0; continue; }
      p.life -= dt; live++;
      const t = 1 - p.life / p.max;
      p.vx *= 1 - dt * 1.6; p.vz *= 1 - dt * 1.6; p.vy = p.vy * (1 - dt * 1.2) + dt * 0.5;
      this.pos[i * 3] += p.vx * dt; this.pos[i * 3 + 1] += p.vy * dt; this.pos[i * 3 + 2] += p.vz * dt;
      this.size[i] = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
      this.alpha[i] = p.a0 * Math.min(1, t * 8) * (1 - t) * (1 - t);
      this.rot[i] += p.spin * dt;
    }
    this.live = live;
    if (!live && !this.wasLive) return this.updateRest(dt); // nothing to upload while no smoke is alive
    this.wasLive = live > 0;
    const g = this.points.geometry.attributes;
    g.position.needsUpdate = g.size.needsUpdate = g.alpha.needsUpdate = g.tint.needsUpdate = g.rot.needsUpdate = true;
    this.updateRest(dt);
  }
  updateRest(dt) {
    let slive = 0;
    for (let i = 0; i < this.SN; i++) {
      const p = this.sp[i];
      if (p.life <= 0) { this.salpha[i] = 0; continue; }
      slive++; p.life -= dt; p.vy -= 9.8 * dt;
      this.spos[i * 3] += p.vx * dt; this.spos[i * 3 + 1] += p.vy * dt; this.spos[i * 3 + 2] += p.vz * dt;
      this.salpha[i] = Math.min(1, p.life * 3);
    }
    if (slive || this.wasSparks) { const sa = this.sparks.geometry.attributes; sa.position.needsUpdate = sa.alpha.needsUpdate = true; } // no upload while none are alive (one more after the last dies, to clear it)
    this.wasSparks = slive > 0;
    if (this.kDirty) { // upload only the quads written since last frame, not the whole skid buffer
      const k = this.skids.geometry.attributes, lo = this.kLo, n = this.kHi - lo + 1;
      k.position.clearUpdateRanges(); k.position.addUpdateRange(lo * 12, n * 12); k.a.clearUpdateRanges(); k.a.addUpdateRange(lo * 4, n * 4);
      k.position.needsUpdate = k.a.needsUpdate = true; this.kDirty = false; this.kLo = Infinity; this.kHi = -1;
    }
  }

  dispose() {
    for (const o of [this.points, this.sparks, this.skids]) { this.scene.remove(o); o.geometry.dispose(); o.material.dispose(); }
  }
}

// Post pass that draws the live smoke (see the note at the top) right after the scene, before bloom, as before.
// Smoke pixel density is half the scene's but never under 1 per CSS pixel: 1.5x on a 3x phone at Max.
// A long slide keeps a few hundred puffs alive and they stack: how many times over the smoke buffer gets painted ("overdraw")
// is what the phone's GPU pays for. When that gets very high the buffer is drawn a little smaller (the puffs are soft blurs,
// so it is hard to see), and it goes back to full size as soon as the cloud thins out.
const SMOKE_LEVELS = [1, 0.82, 0.68];
export class SmokePass extends Pass {
  constructor(getFx, camera) {
    super();
    this.needsSwap = false; this.getFx = getFx; this.camera = camera; this.cc = new THREE.Color();
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.level = 0; this.over = 0;
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      vertexShader: COMPOSITE_VS, fragmentShader: COMPOSITE_FS, uniforms: { tSmoke: { value: this.rt.texture } },
      depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    }));
  }
  // overdraw estimate: summed projected puff areas over the screen area (independent of the buffer's own size)
  measure(fx, renderer, readBuffer) {
    const c = this.camera.position, sc = fx.smokeMat.uniforms.scale.value, pos = fx.pos, size = fx.size, al = fx.alpha;
    let area = 0;
    for (let i = 0, n = fx.N; i < n; i++) {
      if (al[i] < 0.004) continue;
      const dx = pos[i * 3] - c.x, dy = pos[i * 3 + 1] - c.y, dz = pos[i * 3 + 2] - c.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const px = Math.min(size[i] * sc / Math.max(d, 1), 900); area += px * px;
    }
    const o = area / Math.max(1, readBuffer.width * readBuffer.height), L = this.level;
    this.over += (o - this.over) * 0.15; // smoothed, so one puff drifting past doesn't flip the level
    const v = fx.over = this.over;
    if (L < 2 && v > (L === 0 ? 2.5 : 4.5)) this.level = L + 1; else if (L > 0 && v < (L === 2 ? 3.2 : 1.8)) this.level = L - 1;
  }
  size(renderer, readBuffer) {
    const W = readBuffer.width, H = readBuffer.height, pr = renderer.getPixelRatio();
    const k = Math.min(1, Math.max(1, pr / 2) / pr) * SMOKE_LEVELS[this.level];
    const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    return W;
  }
  render(renderer, writeBuffer, readBuffer) {
    const fx = this.getFx();
    if (!fx || !fx.live || !readBuffer.depthTexture) return; // no smoke alive: costs nothing
    this.measure(fx, renderer, readBuffer);
    const W = this.size(renderer, readBuffer), u = fx.smokeMat.uniforms;
    u.k.value = this.rt.width / W; u.tDepth.value = readBuffer.depthTexture; u.invRes.value.set(1 / this.rt.width, 1 / this.rt.height);
    renderer.getClearColor(this.cc); const ca = renderer.getClearAlpha(), ac = renderer.autoClear;
    renderer.setRenderTarget(this.rt); renderer.setClearColor(0x000000, 0); renderer.clear(true, false, false);
    renderer.autoClear = false; renderer.render(fx.points, this.camera);
    renderer.setRenderTarget(readBuffer); this.quad.render(renderer); // autoClear still off: blend over the scene, don't wipe it
    renderer.autoClear = ac; renderer.setClearColor(this.cc, ca);
  }
  // compile both shaders for the targets they draw into, so the first slide of a race does not stall on it
  warm(renderer, readBuffer) {
    const fx = this.getFx(); if (!fx) return;
    this.size(renderer, readBuffer);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt); renderer.compile(fx.points, this.camera);
    renderer.setRenderTarget(readBuffer); renderer.compile(this.quad._mesh, this.camera);
    renderer.setRenderTarget(prev);
  }
  dispose() { this.rt.dispose(); this.quad.material.dispose(); this.quad.dispose(); }
}
