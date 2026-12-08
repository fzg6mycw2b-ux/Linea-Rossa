import * as THREE from '../lib/build/three.module.min.js';

// Tyre smoke / dust (soft lit particles), sparks, and skid marks.
const SMOKE_VS = `
attribute float size; attribute float alpha; attribute vec3 tint; attribute float rot;
varying float vA; varying vec3 vC; varying float vR;
uniform float scale;
void main(){
  vec4 mv = modelViewMatrix * vec4(position,1.0);
  float d = -mv.z;
  gl_PointSize = min(size * scale / d, 900.0);
  // draw the puff a little nearer the camera along its own view ray (same place and size on screen): a flat
  // sprite sitting on the road is otherwise sliced by it in a hard horizontal line; pulled forward, the road
  // cuts it lower down, where the soft puff has already faded out
  mv.xyz *= (d - min(size * 0.45, d * 0.5)) / d;
  gl_Position = projectionMatrix * mv;
  vA = alpha; vC = tint; vR = rot;
}`;
const SMOKE_FS = `
varying float vA; varying vec3 vC; varying float vR;
uniform vec3 fogColor; uniform float fogDensity;
void main(){
  vec2 p = gl_PointCoord - 0.5;
  float c = cos(vR), s = sin(vR); p = mat2(c,-s,s,c) * p;
  float d = length(p) * 2.0;
  float n = sin(p.x*13.0+vR*3.0)*sin(p.y*11.0-vR*2.0)*0.12;
  float a = (1.0 - smoothstep(0.15, 1.0, d + n)) * vA; // edges in ascending order: reversed smoothstep is undefined in GLSL
  if (a < 0.003) discard;
  float depth = gl_FragCoord.z / gl_FragCoord.w;
  float f = 1.0 - exp(-fogDensity*fogDensity*depth*depth);
  vec3 col = mix(vC, fogColor, f);
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;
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
      vertexShader: SMOKE_VS, fragmentShader: SMOKE_FS, transparent: true, depthWrite: false,
      uniforms: { scale: { value: 800 }, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 } },
    });
    this.points = new THREE.Points(g, this.smokeMat); this.points.frustumCulled = false; this.points.renderOrder = 5;
    scene.add(this.points);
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
    this.knext = 0; this.trails = new Map(); this.kDirty = false;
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
        this.kpos.set([prev.lx, prev.y + 0.02, prev.lz, prev.rx, prev.y + 0.02, prev.rz, lx, y + 0.02, lz, rx2, y + 0.02, rz2], o);
        const a = Math.min(0.7, strength * 0.75);
        this.ka.set([prev.a, prev.a, a, a], i * 4);
        this.kDirty = true;
        prev.a = a;
      }
      prev.x = x; prev.y = y; prev.z = z; prev.lx = lx; prev.lz = lz; prev.rx = rx2; prev.rz = rz2;
    } else this.trails.set(key, { x, y, z, lx, lz, rx: rx2, rz: rz2, a: 0 });
  }
  skidBreak(key) { this.trails.delete(key); }
  clearSkids() { this.ka.fill(0); this.kDirty = true; this.trails.clear(); }

  update(dt) {
    const N = this.N;
    for (let i = 0; i < N; i++) {
      const p = this.p[i];
      if (p.life <= 0) { this.alpha[i] = 0; continue; }
      p.life -= dt;
      const t = 1 - p.life / p.max;
      p.vx *= 1 - dt * 1.6; p.vz *= 1 - dt * 1.6; p.vy = p.vy * (1 - dt * 1.2) + dt * 0.5;
      this.pos[i * 3] += p.vx * dt; this.pos[i * 3 + 1] += p.vy * dt; this.pos[i * 3 + 2] += p.vz * dt;
      this.size[i] = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
      this.alpha[i] = p.a0 * Math.min(1, t * 8) * (1 - t) * (1 - t);
      this.rot[i] += p.spin * dt;
    }
    const g = this.points.geometry.attributes;
    g.position.needsUpdate = g.size.needsUpdate = g.alpha.needsUpdate = g.tint.needsUpdate = g.rot.needsUpdate = true;
    for (let i = 0; i < this.SN; i++) {
      const p = this.sp[i];
      if (p.life <= 0) { this.salpha[i] = 0; continue; }
      p.life -= dt; p.vy -= 9.8 * dt;
      this.spos[i * 3] += p.vx * dt; this.spos[i * 3 + 1] += p.vy * dt; this.spos[i * 3 + 2] += p.vz * dt;
      this.salpha[i] = Math.min(1, p.life * 3);
    }
    const sa = this.sparks.geometry.attributes; sa.position.needsUpdate = sa.alpha.needsUpdate = true;
    if (this.kDirty) { const k = this.skids.geometry.attributes; k.position.needsUpdate = k.a.needsUpdate = true; this.kDirty = false; }
  }

  dispose() {
    for (const o of [this.points, this.sparks, this.skids]) { this.scene.remove(o); o.geometry.dispose(); o.material.dispose(); }
  }
}
