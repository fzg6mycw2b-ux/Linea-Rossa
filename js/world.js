import * as THREE from '../lib/build/three.module.min.js';
import { Sky } from '../lib/jsm/objects/Sky.js';
import { hills, fbm, nearestIndex } from './trackCore.js';
import { mergeGeometries } from '../lib/jsm/utils/BufferGeometryUtils.js';

// ---------- small helpers ----------
function canvasTex(w, h, draw, { repeat = true, srgb = true, aniso = 8 } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

function mergeColored(parts) {
  // parts: [{geo, color}] -> single non-indexed geometry with vertex colours
  let n = 0; const gs = parts.map(p => { const g = p.geo.index ? p.geo.toNonIndexed() : p.geo; n += g.attributes.position.count; return g; });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  gs.forEach((g, k) => {
    const c = new THREE.Color(parts[k].color);
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    const jit = parts[k].jitter || 0;
    for (let i = 0; i < g.attributes.position.count; i++) {
      const j = 1 + (Math.random() - 0.5) * jit;
      col[(o + i) * 3] = c.r * j; col[(o + i) * 3 + 1] = c.g * j; col[(o + i) * 3 + 2] = c.b * j;
    }
    o += g.attributes.position.count;
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

// ---------- textures ----------
function asphaltTex() {
  return canvasTex(1024, 1024, (g, w, h) => {
    const r = rng(7);
    g.fillStyle = '#4d4e52'; g.fillRect(0, 0, w, h);
    // large soft tonal variation (resurfacing patches / sun-faded areas)
    for (let i = 0; i < 40; i++) { const x = r() * w, y = r() * h, rx = 40 + r() * 160, ry = 60 + r() * 260; g.fillStyle = `rgba(${r() < 0.5 ? '25,25,28' : '110,110,114'},${0.05 + r() * 0.07})`; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); }
    // aggregate: dense small speckle in several tones
    for (let i = 0; i < 260000; i++) {
      const v = 55 + r() * 75 | 0; g.fillStyle = `rgba(${v},${v},${v + 3},${0.3 + r() * 0.5})`;
      const s2 = r() < 0.9 ? 1 : 2; g.fillRect(r() * w, r() * h, s2, s2);
    }
    for (let i = 0; i < 5000; i++) { g.fillStyle = r() < 0.5 ? 'rgba(200,196,185,0.35)' : 'rgba(15,15,17,0.5)'; g.fillRect(r() * w, r() * h, 2, 2); }
    // two rubbered-in wheel lanes + the racing line between them (darker, smoother)
    for (const [cx, wd, a] of [[0.30, 0.085, 0.30], [0.70, 0.085, 0.30], [0.5, 0.12, 0.12]]) {
      const grd = g.createLinearGradient(w * (cx - wd), 0, w * (cx + wd), 0);
      grd.addColorStop(0, 'rgba(8,8,10,0)'); grd.addColorStop(0.5, `rgba(8,8,10,${a})`); grd.addColorStop(1, 'rgba(8,8,10,0)');
      g.fillStyle = grd; g.fillRect(w * (cx - wd), 0, w * wd * 2, h);
    }
    // marbles (loose rubber/grit) pushed to the outer edges
    for (let i = 0; i < 9000; i++) { const side = r() < 0.5 ? 0.06 + r() * 0.14 : 0.80 + r() * 0.14; g.fillStyle = `rgba(${r() < 0.6 ? '30,30,32' : '120,118,112'},${0.25 + r() * 0.4})`; g.fillRect(side * w, r() * h, 2, 2 + r() * 3); }
    // tar-snake cracks and a couple of repair patches
    g.lineWidth = 1.5; g.strokeStyle = 'rgba(12,12,14,0.8)';
    for (let k = 0; k < 7; k++) { let x = r() * w, y = r() * h; g.beginPath(); g.moveTo(x, y); for (let j = 0; j < 14; j++) { x += (r() - 0.5) * 18; y += 12 + r() * 22; g.lineTo(x, y); } g.stroke(); }
    g.lineWidth = 3; g.strokeStyle = 'rgba(10,10,12,0.5)';
    for (let k = 0; k < 3; k++) { const y = r() * h; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y + (r() - 0.5) * 20); g.stroke(); }
    for (let k = 0; k < 4; k++) { const x = r() * w * 0.6 + w * 0.1, y = r() * h; const gr = g.createRadialGradient(x, y, 10, x, y, 120 + r() * 90); gr.addColorStop(0, 'rgba(26,26,29,0.16)'); gr.addColorStop(1, 'rgba(26,26,29,0)'); g.fillStyle = gr; g.fillRect(x - 220, y - 220, 440, 440); }
    // painted edge lines with wear
    g.fillStyle = '#ecebe4';
    g.fillRect(w * 0.018, 0, w * 0.022, h); g.fillRect(w * 0.96, 0, w * 0.022, h);
    for (let i = 0; i < 14000; i++) { g.fillStyle = `rgba(${70 + r() * 30 | 0},${70 + r() * 30 | 0},${72 + r() * 30 | 0},${0.35 + r() * 0.4})`; const x = r() < 0.5 ? w * (0.018 + r() * 0.022) : w * (0.96 + r() * 0.022); g.fillRect(x, r() * h, 1 + r() * 2, 1 + r() * 2); }
    // make it tile seamlessly along the road: cross-fade towards a half-height-shifted copy at the top/bottom edges
    const A = document.createElement('canvas'); A.width = w; A.height = h; A.getContext('2d').drawImage(g.canvas, 0, 0);
    const B = document.createElement('canvas'); B.width = w; B.height = h; const bg = B.getContext('2d');
    bg.drawImage(A, 0, h / 2); bg.drawImage(A, 0, -h / 2);
    bg.globalCompositeOperation = 'destination-in';
    const mk = bg.createLinearGradient(0, 0, 0, h);
    for (const [t, a] of [[0, 1], [0.125, 0.85], [0.25, 0.5], [0.375, 0.15], [0.5, 0], [0.625, 0.15], [0.75, 0.5], [0.875, 0.85], [1, 1]]) mk.addColorStop(t, `rgba(0,0,0,${a})`);
    bg.fillStyle = mk; bg.fillRect(0, 0, w, h);
    g.drawImage(B, 0, 0);
  }, { aniso: 16 });
}
function noiseTex(base, amp, size = 256, seed = 3) {
  return canvasTex(size, size, (g, w, h) => {
    const d = g.createImageData(w, h), r = rng(seed);
    for (let i = 0; i < w * h; i++) {
      const x = i % w, y = i / w | 0;
      const n = fbm(x / 9, y / 9, 3) * 0.6 + r() * 0.4;
      const v = Math.max(0, Math.min(255, (base + (n - 0.5) * amp) * 255));
      d.data[i * 4] = v; d.data[i * 4 + 1] = v; d.data[i * 4 + 2] = v; d.data[i * 4 + 3] = 255;
    }
    g.putImageData(d, 0, 0);
  });
}
function curbTex() {
  return canvasTex(64, 256, (g, w, h) => {
    for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#f2f0ea' : '#c4161c'; g.fillRect(0, i * h / 4, w, h / 4); }
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, w * 0.12, h);
  });
}
function armcoTex() {
  return canvasTex(64, 64, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, '#d9dde0'); grd.addColorStop(0.25, '#8e959a'); grd.addColorStop(0.5, '#e8ecee'); grd.addColorStop(0.75, '#80878c'); grd.addColorStop(1, '#c9ced2');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  });
}
function bannerTex(text, bg, fg) {
  return canvasTex(1024, 128, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.font = 'italic 800 86px "Saira Condensed", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 4);
  }, { repeat: false });
}
function checkerTex() {
  return canvasTex(256, 64, (g, w, h) => {
    const s = 16; for (let y = 0; y < h / s; y++) for (let x = 0; x < w / s; x++) { g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4'; g.fillRect(x * s, y * s, s, s); }
  }, { repeat: false });
}


// ---------- tileable fbm noise (R,G,B = three independent fields, A = ridged) used by cloud + ground shaders ----------
function fbmNoiseTex(size = 256, seed = 7) {
  const r = rng(seed);
  const chan = (octs, base, ridged) => {
    const out = new Float32Array(size * size);
    let amp = 1, tot = 0;
    for (let o = 0; o < octs; o++) {
      const P = base << o;
      const g = new Float32Array(P * P); for (let i = 0; i < g.length; i++) g[i] = r();
      for (let y = 0; y < size; y++) {
        const fy = y / size * P, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
        for (let x = 0; x < size; x++) {
          const fx = x / size * P, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
          const a = g[(y0 % P) * P + (x0 % P)], b = g[(y0 % P) * P + ((x0 + 1) % P)];
          const c = g[((y0 + 1) % P) * P + (x0 % P)], d = g[((y0 + 1) % P) * P + ((x0 + 1) % P)];
          let v = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
          if (ridged) v = 1 - Math.abs(v * 2 - 1);
          out[y * size + x] += v * amp;
        }
      }
      tot += amp; amp *= 0.5;
    }
    for (let i = 0; i < out.length; i++) out[i] /= tot;
    return out;
  };
  const A = chan(5, 4, false), B = chan(5, 4, false), C = chan(4, 4, false), D = chan(5, 4, true);
  const data = new Uint8Array(size * size * 4);
  // normalise each channel to use the full range (fbm clusters around 0.5)
  const norm = (arr) => { let lo = 1, hi = 0; for (const v of arr) { if (v < lo) lo = v; if (v > hi) hi = v; } return (v) => (v - lo) / (hi - lo); };
  const nA = norm(A), nB = norm(B), nC = norm(C), nD = norm(D);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = nA(A[i]) * 255; data[i * 4 + 1] = nB(B[i]) * 255; data[i * 4 + 2] = nC(C[i]) * 255; data[i * 4 + 3] = nD(D[i]) * 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}


// pre-computed wave slopes (same maths the sea shader used per pixel: forward difference of two noise scales over 0.6 m) -> 2 lookups instead of 6
function bakeSwell(noiseT) {
  const n = noiseT.image.width, d = noiseT.image.data, out = new Uint8Array(n * n * 4);
  const at = (x, y, c) => d[((((y % n) + n) % n) * n + (((x % n) + n) % n)) * 4 + c] / 255;
  const enc = (v) => Math.max(0, Math.min(255, Math.round((0.5 + 2 * v) * 255)));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = (y * n + x) * 4, a0 = at(x, y, 0), b0 = at(x, y, 1);
    out[o] = enc(at(x + 14, y, 0) - a0); out[o + 1] = enc(at(x, y + 14, 0) - a0);
    out[o + 2] = enc(at(x + 50, y, 1) - b0); out[o + 3] = enc(at(x, y + 50, 1) - b0);
  }
  const t = new THREE.DataTexture(out, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

// ---------- sky dome: two cloud decks (cumulus + cirrus), horizon haze that matches the fog, sun glare ----------
function skyDome(env, sunDir, noise) {
  const fogC = new THREE.Color(env.fog);
  const sunC = new THREE.Color(env.sunColor);
  const lowSun = THREE.MathUtils.clamp(1 - env.sky.elevation / 40, 0, 1);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
    uniforms: {
      tNoise: { value: noise }, uSun: { value: sunDir.clone() }, uTime: { value: 0 },
      uSunCol: { value: sunC.clone().multiplyScalar(1.0) },
      uLit: { value: new THREE.Color(env.cloud.lit) }, uShade: { value: new THREE.Color(env.cloud.shade) },
      uHaze: { value: fogC.clone() }, uCover: { value: env.cloud.cover }, uLow: { value: lowSun },
      uHazeTop: { value: env.cloud.hazeTop }
    },
    vertexShader: `varying vec3 vP; void main(){ vec4 w = modelMatrix * vec4(position,1.); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; gl_Position.z = gl_Position.w; }`,
    fragmentShader: `
      uniform sampler2D tNoise; uniform vec3 uSun, uSunCol, uLit, uShade, uHaze; uniform float uTime, uCover, uLow, uHazeTop;
      varying vec3 vP;
      float cumulus(vec2 p, out float raw){
        vec2 w = vec2(uTime * 6.0, uTime * 2.5);
        vec2 q = (p + w) / 5200.0;
        float n = texture2D(tNoise, q).r * 0.52 + texture2D(tNoise, q * 2.3 + 0.37).g * 0.30 + texture2D(tNoise, q * 5.9 + 0.71).b * 0.18;
        // large-scale coverage modulation so the deck breaks up into cells and gaps
        float cov = texture2D(tNoise, (p + w * 0.4) / 21000.0 + 0.2).g;
        raw = n + (cov - 0.5) * 0.55;
        return smoothstep(uCover, uCover + 0.17, raw);
      }
      void main(){
        vec3 d = normalize(vP - cameraPosition);
        float y = d.y;
        // ---- horizon haze (identical colour to scene fog => terrain fades into the sky with no seam)
        float hz = 1.0 - smoothstep(0.0, uHazeTop, y);
        vec3 haze = uHaze;
        float sd = max(dot(d, uSun), 0.0);
        haze += uSunCol * (pow(sd, 6.0) * 0.20 + pow(sd, 48.0) * 0.5) * (0.35 + 0.65 * uLow) * (1.0 - smoothstep(0.0, 0.5, y));
        float hazeA = hz * 0.92 + step(y, 0.0);
        vec3 col = haze; float a = clamp(hazeA, 0., 1.);
        if (y > 0.0) {
          // ---- cumulus deck @ 1700 m
          float t1 = (1700.0 - cameraPosition.y) / max(y, 0.02);
          vec2 p1 = cameraPosition.xz + d.xz * t1;
          float raw, raw2;
          float d0 = cumulus(p1, raw);
          vec2 sdir = normalize(uSun.xz + 1e-4) * 160.0;
          cumulus(p1 + sdir, raw2);
          float lightAmt = clamp(0.62 + (raw - raw2) * 4.2, 0.0, 1.0);
          float core = smoothstep(uCover + 0.05, uCover + 0.38, raw);
          vec3 lit = uLit * (1.0 + 0.7 * pow(sd, 3.0));
          vec3 cc = mix(uShade, lit, lightAmt);
          cc = mix(cc, uShade * 0.8, core * 0.55 * (1.0 - lightAmt));
          // silver / golden rim toward the sun on thin edges
          cc += uSunCol * pow(sd, 5.0) * (1.0 - core) * 0.9 * (0.5 + uLow);
          float fadeH = smoothstep(0.0, 0.20, y);
          cc = mix(haze, cc, fadeH);
          float ca = d0 * fadeH * 0.96;
          // ---- cirrus veil @ 7000 m, stretched streaks
          float t2 = (7000.0 - cameraPosition.y) / max(y, 0.03);
          vec2 p2 = (cameraPosition.xz + d.xz * t2) + vec2(uTime * 14.0, 0.0);
          float c2 = texture2D(tNoise, vec2(p2.x / 30000.0, p2.y / 9000.0) + 0.5).a * 0.6 + texture2D(tNoise, vec2(p2.x / 11000.0, p2.y / 3200.0)).b * 0.4;
          float ci = smoothstep(0.52, 0.86, c2) * smoothstep(0.03, 0.3, y) * 0.55;
          vec3 cic = mix(uLit, uSunCol * 1.1, 0.3 + 0.4 * uLow) * (0.9 + 0.5 * pow(sd, 4.0));
          // composite: haze (back) <- cirrus <- cumulus (front)
          vec3 base = haze; float ba = a;
          // cirrus over background
          float na = ci + ba * (1.0 - ci);
          base = (cic * ci + base * ba * (1.0 - ci)) / max(na, 1e-4); ba = na;
          na = ca + ba * (1.0 - ca);
          col = (cc * ca + base * ba * (1.0 - ca)) / max(na, 1e-4); a = na;
        }
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(20000, 48, 24), mat);
  m.renderOrder = -10; m.frustumCulled = false;
  return m;
}

function glowTex() {
  return canvasTex(256, 256, (g, w, h) => {
    const grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.04, 'rgba(255,255,255,0.9)'); grd.addColorStop(0.15, 'rgba(255,255,255,0.28)');
    grd.addColorStop(0.45, 'rgba(255,255,255,0.06)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  }, { repeat: false });
}


// ---------- terrain shading: procedural, non-tiling detail + slope/altitude rock, forest, snow ----------
// mode 0 = near ground (vertex colours x multi-scale detail), mode 1 = mountains (fully procedural albedo)
function patchTerrain(mat, noise, env, mode, hi = true) {
  const L = env.look, C = (h) => new THREE.Color(h);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tNoise = { value: noise };
    sh.uniforms.uCA = { value: C(L.meadowA) }; sh.uniforms.uCB = { value: C(L.meadowB) };
    sh.uniforms.uForestA = { value: C(L.forestA) }; sh.uniforms.uForestB = { value: C(L.forestB) };
    sh.uniforms.uRockA = { value: C(L.rockA) }; sh.uniforms.uRockB = { value: C(L.rockB) };
    sh.uniforms.uSnow = { value: C(L.snow) }; sh.uniforms.uSand = { value: C(0xd8c49a) };
    sh.uniforms.uTreeLine = { value: L.treeLine }; sh.uniforms.uSnowLine = { value: L.snowLine };
    sh.uniforms.uSea = { value: env.sea > -100 ? env.sea : -9999 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = (hi ? '' : '#define LOWQ\n') + sh.fragmentShader;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tNoise; uniform vec3 uCA, uCB, uForestA, uForestB, uRockA, uRockB, uSnow, uSand;
        uniform float uTreeLine, uSnowLine, uSea;
        varying vec3 vWPos; varying vec3 vWN;
        vec4 tri(vec3 p, vec3 n, float s){ vec3 w = pow(abs(n), vec3(4.0)); w /= (w.x + w.y + w.z);
          return texture2D(tNoise, p.zy * s) * w.x + texture2D(tNoise, p.xz * s) * w.y + texture2D(tNoise, p.xy * s) * w.z; }`)
      .replace('#include <color_fragment>', mode === 0 ? `
        #include <color_fragment>
        vec2 wp = vWPos.xz;
        float nA = texture2D(tNoise, wp / 47.0).r;
        float nB = texture2D(tNoise, wp / 8.3 + 0.3).g;
        float nC = texture2D(tNoise, wp / 1.7 + 0.6).b;
        float nD = texture2D(tNoise, wp / 0.37 + 0.1).g;
        float nE = texture2D(tNoise, wp * vec2(1.0, 0.18) / 0.9).r;
        float dv = (nA - 0.5) * 0.45 + (nB - 0.5) * 0.6 + (nC - 0.5) * 0.5 + (nD - 0.5) * 0.55 + (nE - 0.5) * 0.25;
        diffuseColor.rgb *= clamp(1.0 + dv, 0.35, 1.9);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.18, 1.05, 0.62), smoothstep(0.58, 0.82, nA) * 0.45);
      ` : `
        vec3 wn = normalize(vWN);
        float slope = 1.0 - wn.y;
        float h = vWPos.y;
        vec2 wp = vWPos.xz;
        float nlo = texture2D(tNoise, wp / 1400.0).r;
        float nm = texture2D(tNoise, wp / 330.0 + 0.2).g;
        float nh = texture2D(tNoise, wp / 70.0 + 0.6).b;
        vec4 r1 = tri(vWPos, wn, 1.0 / 95.0);
        vec4 r2 = length(vViewPosition) < 1800.0 ? tri(vWPos, wn, 1.0 / 41.0) : r1;
        float crack = r1.a * 0.8 + r2.a * 0.2;
        vec3 meadow = mix(uCA, uCB, smoothstep(0.3, 0.7, nlo)) * (0.8 + 0.4 * nh);
        float treeM = smoothstep(0.30, 0.55, nm + (nh - 0.5) * 0.25) * (1.0 - smoothstep(uTreeLine - 70.0, uTreeLine + 30.0, h + (nlo - 0.5) * 90.0)) * (1.0 - smoothstep(0.22, 0.45, slope));
        vec3 forest = mix(uForestA, uForestB, nh) * (0.7 + 0.6 * texture2D(tNoise, wp / 9.0).g);
        vec3 alb = mix(meadow, forest, treeM);
        float strata = 0.5 + 0.5 * sin(h * 0.045 + nlo * 11.0 + r1.r * 5.0);
        vec3 rockC = mix(uRockA, uRockB, 0.5 + (strata - 0.5) * 0.7 + (nh - 0.5) * 0.5) * (0.8 + 0.34 * crack);
        float rockM = max(smoothstep(0.2, 0.42, slope), smoothstep(uTreeLine - 30.0, uTreeLine + 80.0, h + (nlo - 0.5) * 70.0));
        alb = mix(alb, rockC, rockM);
        float snowM = smoothstep(uSnowLine - 35.0, uSnowLine + 35.0, h + (nm - 0.5) * 80.0) * (1.0 - smoothstep(0.36, 0.72, slope + (crack - 0.5) * 0.12));
        alb = mix(alb, uSnow * (0.93 + 0.07 * r1.g), snowM);
        alb = mix(alb, uSand, 1.0 - smoothstep(uSea + 1.0, uSea + 3.0, h));
        diffuseColor.rgb = alb;
      `)
      .replace('#include <normal_fragment_maps>', mode === 0 ? `
        #include <normal_fragment_maps>
        #ifndef LOWQ
        {
          float fd = 1.0 - smoothstep(25.0, 110.0, length(vViewPosition));
          float e = 1.0 / 256.0;
          vec2 g1 = vec2(texture2D(tNoise, wp / 1.7 + vec2(0.6 + e, 0.6)).b, texture2D(tNoise, wp / 1.7 + vec2(0.6, 0.6 + e)).b) - nC;
          vec2 g2 = vec2(texture2D(tNoise, wp / 0.37 + vec2(0.1 + e, 0.1)).g, texture2D(tNoise, wp / 0.37 + vec2(0.1, 0.1 + e)).g) - nD;
          normal = normalize(normal + (viewMatrix * vec4(vec3(-(g1.x * 9.0 + g2.x * 7.0), 0.0, -(g1.y * 9.0 + g2.y * 7.0)) * fd, 0.0)).xyz);
        }
        #endif
      ` : `
        #include <normal_fragment_maps>
        #ifndef LOWQ
        {
          vec3 pert = (r1.rgb * 2.0 - 1.0) * 0.4 + (r2.rgb * 2.0 - 1.0) * 0.18;
          float pm = 0.12 + slope * 0.8;
          normal = normalize(normal + (viewMatrix * vec4(pert * pm, 0.0)).xyz);
        }
        #endif
      `);
  };
  mat.customProgramCacheKey = () => 'terrain' + mode;
  return mat;
}

// ---------- ribbon builder along the track ----------
// latA(i), latB(i): lateral offsets (right +). y(i, lat): height. v scale in metres per texture repeat.
function ribbon(T, latA, latB, yfn, vRepeat, { from = 0, to = T.N, colors = null, uvA = 0, uvB = 1 } = {}) {
  const pos = [], uv = [], col = [], idx = [];
  const reps = Math.max(1, Math.round(T.total / vRepeat));
  const closed = from === 0 && to === T.N;
  const count = closed ? T.N + 1 : to - from + 1;
  for (let k = 0; k < count; k++) {
    const i = (from + k) % T.N;
    const a = latA(i), b = latB(i);
    const x = T.px[i], z = T.pz[i];
    pos.push(x + T.nx[i] * a, yfn(i, a), z + T.nz[i] * a, x + T.nx[i] * b, yfn(i, b), z + T.nz[i] * b);
    const v = closed ? (k / T.N) * reps : (from + k) * T.ds / vRepeat;
    uv.push(uvA, v, uvB, v);
    if (colors) { const c = colors(i); col.push(c[0], c[1], c[2], c[3], c[4], c[5]); }
    if (k < count - 1) { const o = k * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function runs(T, flag) {
  // contiguous [from,to) runs where flag(i) is true
  const out = []; let s = -1;
  for (let i = 0; i < T.N; i++) {
    if (flag(i) && s < 0) s = i;
    if (!flag(i) && s >= 0) { out.push([s, i]); s = -1; }
  }
  if (s >= 0) { if (out.length && out[0][0] === 0) out[0][0] = s - T.N; else out.push([s, T.N]); }
  return out.map(([a, b]) => [((a % T.N) + T.N) % T.N, b - a]);
}


// ---------- gradient noise for landforms (value noise turns ridges into needles) ----------
const PERM = (() => { const r = rng(1337), a = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return Uint8Array.from([...a, ...a]); })();
function perlin2(x, y) { // about -0.7..0.7
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, X = xi & 255, Y = yi & 255;
  const g = (h, dx, dy) => { const k = h & 7; const u = k < 4 ? dx : dy, v = k < 4 ? dy : dx; return ((k & 1) ? -u : u) + ((k & 2) ? -2 * v : 2 * v) * 0.5; };
  const fu = xf * xf * xf * (xf * (xf * 6 - 15) + 10), fv = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const aa = PERM[PERM[X] + Y], ab = PERM[PERM[X] + Y + 1], ba = PERM[PERM[X + 1] + Y], bb = PERM[PERM[X + 1] + Y + 1];
  const x1 = g(aa, xf, yf) + (g(ba, xf - 1, yf) - g(aa, xf, yf)) * fu, x2 = g(ab, xf, yf - 1) + (g(bb, xf - 1, yf - 1) - g(ab, xf, yf - 1)) * fu;
  return (x1 + (x2 - x1) * fv) * 0.7;
}
// Musgrave ridged multifractal: sharp crests, each octave weighted by the one above so valleys stay smooth
function ridgedMF(x, y, oct = 6) {
  let sum = 0, f = 1, amp = 0.5, w = 1;
  for (let o = 0; o < oct; o++) {
    let n = 1 - Math.abs(perlin2(x * f + o * 17.3, y * f - o * 9.1) * 1.43); n *= n; n *= w;
    w = Math.min(1, Math.max(0, n * 1.6));
    sum += n * amp; f *= 2.05; amp *= 0.5;
  }
  return sum;
}


// ---------- baked long sun shadows (the day-time counterpart of the city's light map) ----------
// The real shadow map only covers ~70 m round the car. Beyond it, hills and trees threw no shadow at all, which is
// most of what made the day tracks look flat. Two top-down maps are baked once per track: terrain visibility of the
// sun (a horizon march over the height field) and tree / house shadows drawn as their projected silhouettes. Ground,
// road, kerbs, grass and trees multiply their sunlight by them; near the car the real shadow map takes over.
const SB_GLSL = `
uniform sampler2D tSBTerr, tSBObj; uniform vec4 uSB; uniform vec3 uSBFocus;
float sunBake(vec3 wp, float objW) {
  vec2 u = (wp.xz - uSB.xy) * uSB.z;
  if (u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0) return 1.0;
  float t = texture2D(tSBTerr, u).r;
  float o = texture2D(tSBObj, u).r;
  return t * mix(1.0, o, smoothstep(44.0, 60.0, length(wp.xz - uSBFocus.xz)) * objW);
}`;
const SB_SHADOW = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
const SB_LFB = (objects) => {
  const src = THREE.ShaderChunk.lights_fragment_begin;
  const out = src
    .replace('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )', `float sbVis = sunBake(transpose(mat3(viewMatrix)) * (-vViewPosition) + cameraPosition, ${objects ? '1.0' : '0.0'});\n#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )`)
    .replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= sbVis;')
    // where both see a shadow, keep the darker one (not both multiplied)
    .replace(SB_SHADOW, SB_SHADOW.replace('directLight.color *= ', '{ float sh_ = ').replace(' : 1.0;', ' : 1.0; directLight.color *= min( sh_, sbVis ) / max( sbVis, 0.001 ); }'));
  if (out.split('sbVis').length !== 5) console.warn('sun bake: lights chunk changed, baked shadows only partly applied');
  return out;
};
function addSunBake(mat, SB, objects = true) {
  const prev = mat.onBeforeCompile, own = Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey') ? mat.customProgramCacheKey : null;
  const prevSrc = prev ? prev.toString() : '';
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    Object.assign(sh.uniforms, SB);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + SB_GLSL).replace('#include <lights_fragment_begin>', SB_LFB(objects));
  };
  mat.customProgramCacheKey = () => (own ? own.call(mat) : prevSrc) + '|sb' + (objects ? 1 : 0);
  return mat;
}
function bakeSunShadows(SB, G, env, sunDir, casters, hi) {
  const hl = Math.hypot(sunDir.x, sunDir.z), dx = sunDir.x / hl, dz = sunDir.z / hl, tanE = sunDir.y / hl;
  const x0 = G.x0, z0 = G.z0, size = G.size;
  // terrain: march toward the sun over the height field (hills() past the edge, so ranges outside still cast)
  const N = 512, px = size / N, data = new Uint8Array(N * N);
  // past the height field's edge the march only needs coarse ground: cache hills() on a 20 m grid (one call per cell, not per step)
  const PAD = 1320, CS = 20, CN = Math.ceil((size + 2 * PAD) / CS) + 1, cx0 = x0 - PAD, cz0 = z0 - PAD, far = new Float32Array(CN * CN).fill(NaN);
  const farH = (i, j) => { const k = j * CN + i; let v = far[k]; if (v !== v) v = far[k] = hills(env, cx0 + i * CS, cz0 + j * CS); return v; };
  const hAt = (x, z) => {
    if (x > x0 && z > z0 && x < x0 + size && z < z0 + size) return sampleH(G, x, z);
    const fx = Math.min(CN - 1.001, Math.max(0, (x - cx0) / CS)), fz = Math.min(CN - 1.001, Math.max(0, (z - cz0) / CS)), i = fx | 0, j = fz | 0, u = fx - i, v = fz - j;
    return (farH(i, j) * (1 - u) + farH(i + 1, j) * u) * (1 - v) + (farH(i, j + 1) * (1 - u) + farH(i + 1, j + 1) * u) * v;
  };
  // Horizon sweep: walk lines running away from the sun, keeping the upper convex hull of the ground profile seen so far.
  // After a point joins the hull, the hull vertex before it is exactly where its sun horizon lies, so each line costs
  // O(samples) instead of a ray march per texel. Lines are laid on a grid turned to the sun, then read back per texel.
  const ax = -dx, az = -dz, qx = -az, qz = ax, gx = x0 + size / 2, gz = z0 + size / 2;
  const R = size / 2 * (Math.abs(ax) + Math.abs(az)), L = Math.ceil(2 * R / px) + 2, K = Math.ceil((2 * R + PAD) / px) + 2;
  const S = new Float32Array(L * K), hs = new Float32Array(K), hh = new Float32Array(K); // hull: along-distance, height
  for (let l = 0; l < L; l++) {
    const pq = -R + l * px; let n = 0;
    for (let k = 0; k < K; k++) {
      const al = -R - PAD + k * px, x = gx + ax * al + qx * pq, z = gz + az * al + qz * pq, h = hAt(x, z);
      while (n >= 2 && (hh[n - 1] - hh[n - 2]) * (al - hs[n - 2]) <= (h - hh[n - 2]) * (hs[n - 1] - hs[n - 2])) n--;
      S[l * K + k] = n ? (hh[n - 1] - h) / (al - hs[n - 1]) : -1;
      hs[n] = al; hh[n] = h; n++;
    }
  }
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const wx = x0 + (c + 0.5) * px - gx, wz = z0 + (r + 0.5) * px - gz;
    const fl = (wx * qx + wz * qz + R) / px, fk = (wx * ax + wz * az + R + PAD) / px, l = Math.min(L - 2, fl | 0), k = Math.min(K - 2, fk | 0), u = fl - l, v = fk - k;
    const mx = (S[l * K + k] * (1 - v) + S[l * K + k + 1] * v) * (1 - u) + (S[(l + 1) * K + k] * (1 - v) + S[(l + 1) * K + k + 1] * v) * u;
    data[r * N + c] = Math.round(255 * Math.max(0, Math.min(1, (tanE - mx - 0.01) / 0.045 + 0.5)));
  }
  const terr = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.UnsignedByteType);
  terr.magFilter = terr.minFilter = THREE.LinearFilter; terr.unpackAlignment = 1; terr.needsUpdate = true;
  // trees and houses: each casts its silhouette stretched away from the sun
  const M = hi ? 2048 : 1024, k = M / size, ox = -dx / tanE, oz = -dz / tanE;
  const objTex = canvasTex(M, M, (g) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, M, M);
    g.fillStyle = g.strokeStyle = '#000'; g.lineCap = 'round';
    const X = (x) => (x - x0) * k, Z = (z) => (z - z0) * k;
    for (const tr of casters.trees) {
      const ty = casters.types[tr.ti], s = tr.s;
      g.globalAlpha = 0.78; g.lineWidth = Math.max(1, ty.R * 2 * s * k);
      g.beginPath(); g.moveTo(X(tr.x + ox * ty.hb * s), Z(tr.z + oz * ty.hb * s)); g.lineTo(X(tr.x + ox * ty.ht * s), Z(tr.z + oz * ty.ht * s)); g.stroke();
      if (ty.hb > 1.5) { g.globalAlpha = 0.6; g.lineWidth = Math.max(0.6, 0.45 * s * k); g.beginPath(); g.moveTo(X(tr.x), Z(tr.z)); g.lineTo(X(tr.x + ox * ty.hb * s), Z(tr.z + oz * ty.hb * s)); g.stroke(); }
    }
    g.globalAlpha = 0.92;
    for (const v of casters.villas) {
      const c = Math.cos(v.rot), sn = Math.sin(v.rot), hw = v.w / 2, hd = v.d / 2;
      const base = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([a, b]) => [v.x + a * c + b * sn, v.z - a * sn + b * c]);
      const top = base.map(([x, z]) => [x + ox * v.ht, z + oz * v.ht]);
      const quad = (q) => { g.beginPath(); q.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z)))); g.closePath(); g.fill(); };
      quad(top); for (let e = 0; e < 4; e++) quad([base[e], base[(e + 1) % 4], top[(e + 1) % 4], top[e]]);
    }
  }, { repeat: false, srgb: false });
  objTex.flipY = false; objTex.needsUpdate = true;
  SB.tSBTerr.value = terr; SB.tSBObj.value = objTex;
  SB.uSB.value.set(x0, z0, 1 / size, 1);
  return [terr, objTex];
}

// ---------- the world ----------
export function buildWorld(renderer, scene, T, G, quality) {
  const env = T.def.env;
  const group = new THREE.Group();
  scene.add(group);
  const disposables = [];
  const hi = quality !== 'low';

  // Sky
  const sky = new Sky();
  sky.scale.setScalar(30000);
  const su = sky.material.uniforms;
  su.turbidity.value = env.sky.turbidity; su.rayleigh.value = env.sky.rayleigh;
  su.mieCoefficient.value = env.sky.mie; su.mieDirectionalG.value = env.sky.mieG;
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - env.sky.elevation), THREE.MathUtils.degToRad(env.sky.azimuth));
  su.sunPosition.value.copy(sunDir);
  group.add(sky);

  // environment map from the sky
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const sky2 = new Sky(); sky2.scale.setScalar(1000);
  for (const k in su) if (sky2.material.uniforms[k]) sky2.material.uniforms[k].value = su[k].value.clone ? su[k].value.clone() : su[k].value;
  envScene.add(sky2);
  const groundDisk = new THREE.Mesh(new THREE.CircleGeometry(900, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(env.grass[0]).multiplyScalar(0.5) }));
  groundDisk.position.y = -20; envScene.add(groundDisk);
  // Cars keep the reflections they were tuned with: the whole sky, sun disc included, at 0.62. Glossy paint is mostly
  // reflection, so the world's lower fill below would leave it flat (main.js applyCarEnv gives every car material this).
  const carEnvRT = pmrem.fromScene(envScene, 0.02, 1, 5000);
  // world fill only: the sun disc inside an environment map is a second, shadowless sun that lights every shadow
  // (threejs-lighting-and-gi). The real sun is the directional light.
  sky2.material.fragmentShader = sky2.material.fragmentShader.replace('vSunE * 19000.0', 'vSunE * 0.0'); sky2.material.needsUpdate = true;
  const envRT = pmrem.fromScene(envScene, 0.02, 1, 5000);
  scene.environment = envRT.texture;
  scene.environmentIntensity = env.envIntensity ?? 0.62; // sky fill, set per track to a clear-sky sun:sky ratio (threejs-lighting-and-gi sun-sky.mjs)
  disposables.push(envRT, carEnvRT, pmrem);
  // the env scene's own pieces are only needed for the two bakes above
  disposables.push(sky2.material, sky2.geometry, groundDisk.geometry, groundDisk.material);

  const noiseT = fbmNoiseTex(256, 7);
  disposables.push(noiseT); // referenced from shader uniforms only, so the mesh traversal never finds it
  const SB = { tSBTerr: { value: null }, tSBObj: { value: null }, uSB: { value: new THREE.Vector4(0, 0, 0, 0) }, uSBFocus: { value: new THREE.Vector3() } };
  scene.fog = new THREE.FogExp2(env.fog, env.fogDensity);
  renderer.toneMappingExposure = env.exposure;

  // Lights
  const hemi = new THREE.HemisphereLight(env.hemiSky, env.hemiGround, env.hemiIntensity * 0.42);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(env.sunColor, env.sunIntensity);
  sun.castShadow = true;
  const sm = hi ? 2048 : 1024;
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 10; sc.far = 600;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04;
  group.add(sun); group.add(sun.target);

  // ---- terrain ----
  const W = G.res + 1;
  const tpos = new Float32Array(W * W * 3), tcol = new Float32Array(W * W * 3), tuv = new Float32Array(W * W * 2);
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c;
    tpos[i * 3] = G.x0 + c * G.step; tpos[i * 3 + 1] = G.H[i]; tpos[i * 3 + 2] = G.z0 + r * G.step;
    tuv[i * 2] = c * G.step / 9; tuv[i * 2 + 1] = r * G.step / 9;
  }
  const tidx = [];
  for (let r = 0; r < G.res; r++) for (let c = 0; c < G.res; c++) {
    const a = r * W + c, b = a + 1, d = a + W, e = d + 1;
    tidx.push(a, d, b, d, e, b);
  }
  const tgeo = new THREE.BufferGeometry();
  tgeo.setAttribute('position', new THREE.BufferAttribute(tpos, 3));
  tgeo.setAttribute('uv', new THREE.BufferAttribute(tuv, 2));
  tgeo.setIndex(tidx);
  tgeo.computeVertexNormals();
  const tn = tgeo.attributes.normal.array;
  const cg = env.grass.map(c => new THREE.Color(c));
  const sand = new THREE.Color(0xcdb58a), rock = new THREE.Color(0x8b8274), dry = new THREE.Color(0xa69a5a), wet = new THREE.Color(0x9a8a68), verge = new THREE.Color(cg[0]).lerp(new THREE.Color(0x7a8c40), 0.4);
  const tmp = new THREE.Color();
  for (let i = 0; i < W * W; i++) {
    const x = tpos[i * 3], h = tpos[i * 3 + 1], z = tpos[i * 3 + 2];
    const n1 = fbm(x / 60, z / 60, 3), n2 = fbm(x / 23 + 50, z / 23, 2);
    tmp.copy(cg[0]).lerp(cg[1], Math.min(1, n1 * 1.4)).lerp(cg[2], Math.max(0, n2 - 0.45) * 2);
    if (env.trees === 'riviera') tmp.lerp(dry, Math.max(0, fbm(x / 140, z / 140, 2) - 0.5) * 1.6);
    if (G.near[i] < 8) tmp.lerp(verge, 0.5);
    const ny = tn[i * 3 + 1];
    tmp.lerp(rock, Math.max(0, Math.min(1, (0.86 - ny) * 5)));
    if (env.sea > -100) {
      if (h < env.sea + 3) tmp.lerp(sand, Math.min(1, (env.sea + 3 - h) / 2));
      if (h < env.sea) tmp.lerp(wet, 0.6);
    }
    if (env.trees === 'alpine' && h > 150) tmp.lerp(rock, Math.min(1, (h - 150) / 60));
    if (env.trees === 'alpine' && h > 260) tmp.lerp(new THREE.Color(0xf4f6f8), Math.min(1, (h - 260) / 40));
    tcol[i * 3] = tmp.r; tcol[i * 3 + 1] = tmp.g; tcol[i * 3 + 2] = tmp.b;
  }
  const terrainMat = addSunBake(patchTerrain(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 }), noiseT, env, 0, hi), SB);
  // Tiled terrain with two detail levels (full grid near the player, every second vertex further away). All tiles share
  // one set of vertex data; only the index lists differ. Short skirts along tile borders hide any crack between levels.
  const tiles = [];
  {
    const TILE = 50, SKIRT = 5, nT = Math.ceil(G.res / TILE);
    const border = new Map(); let extra = 0;
    for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) if (r % TILE === 0 || c % TILE === 0 || r === W - 1 || c === W - 1) border.set(r * W + c, W * W + extra++);
    const N2 = W * W + extra;
    const P2 = new Float32Array(N2 * 3), C2 = new Float32Array(N2 * 3), U2 = new Float32Array(N2 * 2), N2a = new Float32Array(N2 * 3);
    P2.set(tpos); C2.set(tcol); U2.set(tuv); N2a.set(tn);
    for (const [v, k] of border) {
      P2[k * 3] = tpos[v * 3]; P2[k * 3 + 1] = tpos[v * 3 + 1] - SKIRT; P2[k * 3 + 2] = tpos[v * 3 + 2];
      C2[k * 3] = tcol[v * 3]; C2[k * 3 + 1] = tcol[v * 3 + 1]; C2[k * 3 + 2] = tcol[v * 3 + 2];
      U2[k * 2] = tuv[v * 2]; U2[k * 2 + 1] = tuv[v * 2 + 1];
      N2a[k * 3] = tn[v * 3]; N2a[k * 3 + 1] = tn[v * 3 + 1]; N2a[k * 3 + 2] = tn[v * 3 + 2];
    }
    const aPos = new THREE.BufferAttribute(P2, 3), aCol = new THREE.BufferAttribute(C2, 3), aUv = new THREE.BufferAttribute(U2, 2), aNor = new THREE.BufferAttribute(N2a, 3);
    const mk = (idx, sph) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', aPos); g.setAttribute('color', aCol); g.setAttribute('uv', aUv); g.setAttribute('normal', aNor);
      g.setIndex(idx); g.boundingSphere = sph; return g;
    };
    for (let tr = 0; tr < nT; tr++) for (let tc = 0; tc < nT; tc++) {
      const r0 = tr * TILE, c0 = tc * TILE, r1 = Math.min(G.res, r0 + TILE), c1 = Math.min(G.res, c0 + TILE);
      let lo = 1e9, hi2 = -1e9;
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const h = G.H[r * W + c]; if (h < lo) lo = h; if (h > hi2) hi2 = h; }
      const cx = G.x0 + (c0 + c1) / 2 * G.step, cz = G.z0 + (r0 + r1) / 2 * G.step, hw = (c1 - c0) / 2 * G.step, hh = (hi2 - lo) / 2 + SKIRT;
      const sph = new THREE.Sphere(new THREE.Vector3(cx, (lo + hi2) / 2 - SKIRT / 2, cz), Math.hypot(hw * 1.4143, hh) + 1);
      const build = (st) => {
        const ix = [];
        for (let r = r0; r < r1; r += st) for (let c = c0; c < c1; c += st) { const a = r * W + c, b = a + st, d = a + st * W, e = d + st; ix.push(a, d, b, d, e, b); }
        const wall = (v1, v2) => { const k1 = border.get(v1), k2 = border.get(v2); ix.push(v1, k1, v2, v2, k1, k2, v1, v2, k1, v2, k2, k1); };
        for (let c = c0; c < c1; c += st) { wall(r0 * W + c, r0 * W + c + st); wall(r1 * W + c, r1 * W + c + st); }
        for (let r = r0; r < r1; r += st) { wall(r * W + c0, (r + st) * W + c0); wall(r * W + c1, (r + st) * W + c1); }
        return ix;
      };
      const hiM = new THREE.Mesh(mk(build(1), sph), terrainMat), loM = new THREE.Mesh(mk(build(2), sph), terrainMat);
      hiM.receiveShadow = loM.receiveShadow = true; loM.visible = true; hiM.visible = false;
      group.add(hiM, loM);
      tiles.push({ hiM, loM, x: cx, z: cz, r: sph.radius });
    }
  }

  // far terrain + mountains to the horizon. A ring mesh around the map: vertices spaced in proportion to their
  // distance (about the same size on screen near and far), so ridgelines 1.5-5 km out get 3x the old detail.
  // Shape: ridged multifractal on gradient noise, domain-warped, inside slowly varying massifs (threejs-terrain-and-
  // landscapes: real ranges with ridges, saddles and valleys instead of needle cones on a coarse grid).
  {
    const cx = G.x0 + G.size / 2, cz = G.z0 + G.size / 2, half = G.size / 2;
    const r0 = half - 25, r1 = 11000, SEG = 720, KR = 0.0155;
    const RINGS = Math.ceil(Math.log(r1 / r0) / KR) + 1;
    const p = new Float32Array(SEG * RINGS * 3);
    const sm = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
    const mtnH = 3200 * (env.mtn ?? 0.3);
    for (let k = 0; k < RINGS; k++) {
      const r = r0 * Math.exp(k * KR);
      for (let s = 0; s < SEG; s++) {
        const a = s / SEG * Math.PI * 2, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r, i = k * SEG + s;
        const inside = Math.abs(x - cx) < half - 10 && Math.abs(z - cz) < half - 10;
        const dEdge = Math.max(Math.abs(x - cx), Math.abs(z - cz)) - half;
        const ramp = Math.max(0, Math.min(1, dEdge / 1800));
        const base = hills(env, x, z);
        let h = base * (1 + 0.8 * ramp);
        const rr = Math.hypot(x, z + 350);
        const landF = env.coast ? Math.max(0, Math.min(1, (env.coast.z - z) / 600)) : 1;
        const rm = sm(1300, 3600, rr) * sm(0, 500, dEdge) * landF;
        if (rm > 0) {
          // the old straight cone of hills() gives way to real ranges
          const cone = rr > 900 ? (rr - 900) * (env.mtn ?? 0.3) * fbm(x / 500, z / 500, 3) * landF : 0;
          const wx = x + perlin2(x / 1700 + 3.3, z / 1700 - 1.1) * 650, wz = z + perlin2(x / 1700 - 7.4, z / 1700 + 2.9) * 650;
          const massif = 0.35 + 0.65 * sm(-0.25, 0.45, perlin2(wx / 3600 + 0.7, wz / 3600 - 5.1));
          const ridge = ridgedMF(wx / 1500, wz / 1500, 7);
          const foot = sm(1300, 5200, rr) * 0.22;
          h += rm * (mtnH * (massif * Math.pow(ridge, 1.35) + foot) - cone * 0.85);
        }
        p[i * 3] = x; p[i * 3 + 1] = h - (inside ? 40 : 0); p[i * 3 + 2] = z;
      }
    }
    const idx = [];
    for (let k = 0; k < RINGS - 1; k++) for (let s = 0; s < SEG; s++) {
      const a = k * SEG + s, b = k * SEG + (s + 1) % SEG, d = a + SEG, e = b + SEG;
      idx.push(a, b, d, d, b, e);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const farMat = patchTerrain(new THREE.MeshStandardMaterial({ roughness: 0.97, metalness: 0 }), noiseT, env, 1, hi);
    group.add(new THREE.Mesh(g, farMat));
  }

  // ---- sea: depth-tinted, animated, foam at the shore, sun glitter via low roughness ----
  let seaMat = null, seaU = null;
  if (env.sea > -100) {
    const Wd = G.res + 1, dd = new Uint8Array(Wd * Wd);
    for (let i = 0; i < Wd * Wd; i++) dd[i] = Math.max(0, Math.min(255, (env.sea - G.H[i]) / 14 * 255));
    const depthT = new THREE.DataTexture(dd, Wd, Wd, THREE.RedFormat); depthT.magFilter = depthT.minFilter = THREE.LinearFilter; depthT.needsUpdate = true; disposables.push(depthT);
    seaMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.07, metalness: 0.0, envMapIntensity: 1.3 });
    const swellT = bakeSwell(noiseT); disposables.push(swellT);
    seaMat.onBeforeCompile = (sh) => {
      seaU = sh.uniforms;
      sh.uniforms.tNoise = { value: noiseT }; sh.uniforms.tSlope = { value: swellT }; sh.uniforms.tDepth = { value: depthT }; sh.uniforms.uTime = { value: 0 };
      sh.uniforms.uOrg = { value: new THREE.Vector2(G.x0, G.z0) }; sh.uniforms.uSize = { value: G.size };
      sh.uniforms.uShallow = { value: new THREE.Color(0x2fa6a0) }; sh.uniforms.uDeep = { value: new THREE.Color(0x0a3550) };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        uniform sampler2D tNoise, tDepth, tSlope; uniform vec2 uOrg; uniform float uSize, uTime; uniform vec3 uShallow, uDeep;
        varying vec3 vWPos;
        vec4 swellSlope(vec2 p){ return vec4(texture2D(tSlope, p / 11.0 + vec2(uTime * 0.012, uTime * 0.007)).rg, texture2D(tSlope, p / 3.1 - vec2(uTime * 0.02, -uTime * 0.013)).ba); }`)
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 sp = vWPos.xz;
        vec2 duv = (sp - uOrg) / uSize;
        float depth = (duv.x > 0.0 && duv.x < 1.0 && duv.y > 0.0 && duv.y < 1.0) ? texture2D(tDepth, duv).r : 1.0;
        float dpt = smoothstep(0.0, 0.55, depth);
        diffuseColor.rgb = mix(uShallow, uDeep, dpt);
        float wob = texture2D(tNoise, sp / 6.0 + vec2(uTime * 0.03, 0.0)).g;
        float foamLine = smoothstep(0.075 + wob * 0.04, 0.0, depth + sin(uTime * 0.7 + sp.x * 0.08 + sp.y * 0.05) * 0.012);
        float foam = foamLine * (0.5 + 0.5 * texture2D(tNoise, sp / 1.3 + uTime * 0.02).b);
        foam = clamp(foam * 1.4, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.96, 0.97), foam);
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        {
          vec4 sl = (swellSlope(sp) - 0.5) * 0.5;
          float fade = 1.0 / (1.0 + length(vViewPosition) * 0.0035);
          vec3 wnrm = vec3(-(0.6 * sl.x + 0.4 * sl.z) * 1.1, 0.0, -(0.6 * sl.y + 0.4 * sl.w) * 1.1) * fade;
          normal = normalize(normal + (viewMatrix * vec4(wnrm, 0.0)).xyz);
        }
      `)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.9, foam);');
    };
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(30000, 30000).rotateX(-Math.PI / 2), seaMat);
    sea.position.set(0, env.sea, 0);
    group.add(sea);
  }

  // ---- road & runoff ----
  const half = T.half;
  const asphalt = asphaltTex(); asphalt.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const roadMat = new THREE.MeshStandardMaterial({ map: asphalt, bumpMap: asphalt, bumpScale: 1.6, roughness: 0.82, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  addSunBake(roadMat, SB);
  const road = new THREE.Mesh(ribbon(T, () => -half, () => half, i => T.py[i], 16), roadMat);
  road.receiveShadow = true; group.add(road);

  const gc = new THREE.Color(env.grass[0]).lerp(new THREE.Color(0x8aa04a), 0.35), gr = new THREE.Color(0xc9b48a);
  const runMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: noiseTex(0.85, 0.5, 128, 9), roughness: 0.97, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  addSunBake(runMat, SB);
  for (const side of [-1, 1]) {
    // lateral offsets always run left to right, so the strip faces up on both sides (reversed, the left one faced down and was culled)
    const geo = ribbon(T,
      i => side < 0 ? -(T.wallL[i] + 2.5) : half, i => side < 0 ? -half : T.wallR[i] + 2.5,
      (i, l) => T.py[i] - 0.02 - Math.max(0, Math.abs(l) - half) * 0.004, 5,
      { colors: i => { const g = side < 0 ? T.gravelL[i] : T.gravelR[i]; const c = gc.clone().lerp(gr, Math.min(1, g * 1.4)); return [c.r, c.g, c.b, c.r, c.g, c.b]; } });
    const m = new THREE.Mesh(geo, runMat); m.receiveShadow = true; group.add(m);
  }
  // curbs
  const ctex = curbTex();
  const curbMat = new THREE.MeshStandardMaterial({ map: ctex, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
  addSunBake(curbMat, SB);
  const curbGeos = [];
  for (const [from, len] of runs(T, i => T.curb[i])) {
    for (const side of [-1, 1]) {
      const a = side < 0 ? -(half + T.curbW) : half - 0.25, b = side < 0 ? -(half - 0.25) : half + T.curbW; // left to right (see the run-off)
      const geo = ribbon(T, () => a, () => b, (i, l) => T.py[i] + (Math.abs(l) < half + 0.6 ? 0.07 : 0.02), 4, { from, to: from + len, uvA: 0, uvB: 1 });
      curbGeos.push(geo);
    }
  }
  if (curbGeos.length) { const m = new THREE.Mesh(mergeGeometries(curbGeos, false), curbMat); m.receiveShadow = true; group.add(m); }
  // start / finish line + grid boxes
  {
    const i0 = T.startIdx;
    const line = new THREE.Mesh(new THREE.PlaneGeometry(T.def.width, 2.2).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: checkerTex(), roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
    line.position.set(T.px[i0], T.py[i0] + 0.01, T.pz[i0]);
    line.rotation.y = Math.atan2(T.tx[i0], T.tz[i0]);
    group.add(line);
    const boxMat = new THREE.MeshBasicMaterial({ color: 0xe8e6df, transparent: true, opacity: 0.8, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    for (let k = 0; k < 8; k++) {
      const s = gridSlot(T, k);
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.25).rotateX(-Math.PI / 2), boxMat);
      bar.position.set(s.x + s.tx * 2.6, s.y + 0.01, s.z + s.tz * 2.6); bar.rotation.y = s.heading; group.add(bar);
    }
  }

  // ---- barriers ----
  const cull = [];   // static instanced props that are hidden when far from the player: { im, x, z, r, lim }
  const segN = Math.max(8, Math.round(120 / T.ds));
  const addCull = (im, lim) => { im.computeBoundingSphere(); cull.push({ im, x: im.boundingSphere.center.x, z: im.boundingSphere.center.z, r: im.boundingSphere.radius, lim }); group.add(im); };
  const armco = armcoTex();
  const armMat = new THREE.MeshStandardMaterial({ map: armco, metalness: 0.75, roughness: 0.35, side: THREE.DoubleSide });
  const postGeo = new THREE.BoxGeometry(0.12, 0.9, 0.12);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a4, metalness: 0.6, roughness: 0.5 });
  const posts = [];
  const tyreSpots = [];
  for (const side of [-1, 1]) {
    const off = i => side * (side < 0 ? T.wallL[i] : T.wallR[i]);
    const geo = ribbon(T, off, off, (i, l) => 0, 6);
    // make it vertical: duplicate as quad strip from y+0.35 to y+0.85
    const p = geo.attributes.position.array;
    for (let k = 0; k < p.length / 6; k++) {
      const i = k % T.N;
      p[k * 6 + 1] = T.py[i] + 0.38; p[k * 6 + 4] = T.py[i] + 0.88;
      // second vertex shares xz with first
      p[k * 6 + 3] = p[k * 6]; p[k * 6 + 5] = p[k * 6 + 2];
    }
    geo.attributes.position.needsUpdate = true; geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, armMat); m.castShadow = true; m.receiveShadow = true; group.add(m);
    for (let i = 0; i < T.N; i += 2) {
      const l = off(i) + side * 0.15;
      posts.push([T.px[i] + T.nx[i] * l, T.py[i] + 0.45, T.pz[i] + T.nz[i] * l, i]);
      const outside = side < 0 ? T.k[i] > 1 / 95 : T.k[i] < -1 / 95;
      if (outside && i % 1 === 0) tyreSpots.push([i, off(i)]);
    }
  }
  {
    const bySeg = new Map();
    for (const p of posts) { const k = Math.floor(p[3] / segN); if (!bySeg.has(k)) bySeg.set(k, []); bySeg.get(k).push(p); }
    const mtx = new THREE.Matrix4();
    for (const list of bySeg.values()) {
      const im = new THREE.InstancedMesh(postGeo, postMat, list.length);
      list.forEach((p, k) => { mtx.makeTranslation(p[0], p[1], p[2]); im.setMatrixAt(k, mtx); });
      addCull(im, 1000);
    }
  }
  // tyre walls in front of the armco at slow corners
  if (tyreSpots.length) {
    const tg = new THREE.TorusGeometry(0.32, 0.17, 6, 12).rotateX(Math.PI / 2);
    const tm = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });
    const bySeg = new Map();
    for (const sp of tyreSpots) { const k = Math.floor(sp[0] / segN); if (!bySeg.has(k)) bySeg.set(k, []); bySeg.get(k).push(sp); }
    const mtx = new THREE.Matrix4();
    const white = new THREE.Color(0xeeeeee), black = new THREE.Color(0x1a1a1a);
    for (const list of bySeg.values()) {
      const im = new THREE.InstancedMesh(tg, tm, list.length * 6); let n = 0;
      for (const [i, off] of list) for (let row = 0; row < 2; row++) for (let h = 0; h < 3; h++) {
        const l = off - Math.sign(off) * (0.55 + row * 0.95);
        mtx.makeTranslation(T.px[i] + T.nx[i] * l, T.py[i] + 0.17 + h * 0.34, T.pz[i] + T.nz[i] * l);
        im.setMatrixAt(n, mtx); im.setColorAt(n, (h === 1 && row === 0) ? white : black); n++;
      }
      im.castShadow = true; addCull(im, 1000);
    }
  }

  // ---- start area: gantry, grandstand, banners ----
  const startGroup = new THREE.Group(); group.add(startGroup);
  const i0 = T.startIdx;
  const sx = T.px[i0], sy = T.py[i0], sz = T.pz[i0], hd = Math.atan2(T.tx[i0], T.tz[i0]);
  startGroup.position.set(sx, sy, sz); startGroup.rotation.y = hd;
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.5, metalness: 0.5 });
  const gw = T.def.width + 4;
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.6, 7, 0.6), darkMat); p.position.set(s * gw / 2, 3.5, 0); p.castShadow = true; startGroup.add(p); }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(gw + 0.6, 1.4, 0.7), darkMat); beam.position.set(0, 7.2, 0); beam.castShadow = true; startGroup.add(beam);
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(gw - 1, 1.2), new THREE.MeshBasicMaterial({ map: bannerTex(T.def.name.toUpperCase(), '#14161b', '#f2efe6'), toneMapped: false }));
  banner.position.set(0, 7.2, -0.36); banner.rotation.y = Math.PI; startGroup.add(banner);
  const banner2 = banner.clone(); banner2.position.z = 0.36; banner2.rotation.y = 0; startGroup.add(banner2);
  const lampMats = [];
  for (let k = 0; k < 5; k++) {
    const m = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1010, emissiveIntensity: 0 });
    lampMats.push(m);
    for (const zs of [-1, 1]) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.28, 16), m); l.position.set((k - 2) * 0.9, 8.4, zs * 0.36); if (zs < 0) l.rotation.y = Math.PI; startGroup.add(l); }
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.75, 0.6), darkMat); pod.position.set((k - 2) * 0.9, 8.4, 0); startGroup.add(pod);
  }
  const peopleList = [];
  // static trackside pieces are baked into a few merged meshes (one draw call per material instead of one per board)
  const bakeBin = { dark: [], faces: new Map() };
  const bake = (m) => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); };
  const addDark = (m) => bakeBin.dark.push(bake(m));
  const addFace = (m) => { const k = m.material; if (!bakeBin.faces.has(k)) bakeBin.faces.set(k, []); bakeBin.faces.get(k).push(bake(m)); };
  const crowdU = { uTime: { value: 0 } };
  // grandstand on the left (outside) of the straight
  {
    const len = 90;
    const gs = new THREE.Group();
    const standMat = new THREE.MeshStandardMaterial({ color: 0xbfc3c8, roughness: 0.8 });
    for (let r = 0; r < 8; r++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.6 + r * 0.55, len), standMat);
      step.position.set(-(r * 0.9), (0.6 + r * 0.55) / 2, 0); step.castShadow = true; step.receiveShadow = true; gs.add(step);
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(9, 0.3, len + 2), new THREE.MeshStandardMaterial({ color: 0xe9e9ea, roughness: 0.5, metalness: 0.3 }));
    roof.position.set(-4, 9.6, 0); roof.rotation.z = -0.08; roof.castShadow = true; gs.add(roof);
    for (let k = -2; k <= 2; k++) { const col = new THREE.Mesh(new THREE.BoxGeometry(0.3, 9.6, 0.3), darkMat); col.position.set(-7.6, 4.8, k * len / 4.4); gs.add(col); }
    const wl = T.wallL[i0];
    // in startGroup local space +x is the left side of the track
    gs.position.set(wl + 3.5, 0, 25); gs.rotation.y = Math.PI;
    startGroup.add(gs);
    startGroup.updateMatrixWorld(true);
    // seated crowd: instanced people on every step
    const cr = rng(88), v = new THREE.Vector3();
    for (let r2 = 0; r2 < 8; r2++) {
      const topY = 0.6 + r2 * 0.55;
      for (let z = -len / 2 + 1.2; z < len / 2 - 1; z += 0.72) {
        if (cr() < 0.07) continue;
        v.set(-(r2 * 0.9) + (cr() - 0.5) * 0.25, topY, z + (cr() - 0.5) * 0.2).applyMatrix4(gs.matrixWorld);
        peopleList.push([v.x, v.y, v.z, gs.rotation.y + startGroup.rotation.y + Math.PI / 2 * 0 + (cr() - 0.5) * 0.5, 1]);
      }
    }
  }
  // advertising boards along the straight (right side)
  {
    const words = [['LINEA ROSSA', '#a8121a', '#fff'], ['PIRELLONI', '#f2c400', '#111'], ['CAFFÈ CORSA', '#14161b', '#e8c27a'], ['OLIO MOTORE', '#0f5c3a', '#fff'], ['RIVA BLU', '#1f4fa0', '#fff']];
    const wr = T.wallR[i0];
    for (let k = 0; k < 10; k++) {
      const w = words[k % words.length];
      const m = new THREE.Mesh(new THREE.PlaneGeometry(8, 1), new THREE.MeshStandardMaterial({ map: bannerTex(w[0], w[1], w[2]), roughness: 0.6 }));
      const idx = (i0 + (k - 5) * 5 + T.N) % T.N;
      const l = T.wallR[idx] + 0.25;
      m.position.set(T.px[idx] + T.nx[idx] * l, T.py[idx] + 1.45, T.pz[idx] + T.nz[idx] * l);
      m.rotation.y = Math.atan2(-T.nx[idx], -T.nz[idx]);
      const back = new THREE.Mesh(new THREE.BoxGeometry(8.2, 1.2, 0.12), darkMat); back.position.copy(m.position); back.rotation.copy(m.rotation); back.translateZ(-0.08); back.castShadow = true;
      addFace(m); addDark(back);
    }
  }


  // ---- trackside: corner ad boards, braking boards, spectator groups, flags, overhead bridge ----
  {
    const brands = [['LINEA ROSSA', '#a8121a', '#fff'], ['PIRELLONI', '#f2c400', '#111'], ['CAFFÈ CORSA', '#14161b', '#e8c27a'], ['OLIO MOTORE', '#0f5c3a', '#fff'], ['RIVA BLU', '#1f4fa0', '#fff'], ['TURBO ENERGIA', '#d94a00', '#fff'], ['ALTA QUOTA', '#2b2f36', '#9fd0ff'], ['MONTE BANCA', '#e9e6dc', '#7a1020'], ['VELOCE', '#7a1020', '#f2efe6']];
    const texCache = new Map();
    const brandMat = (k) => { const w = brands[k % brands.length]; if (!texCache.has(w[0])) texCache.set(w[0], new THREE.MeshStandardMaterial({ map: bannerTex(w[0], w[1], w[2]), roughness: 0.55 })); return texCache.get(w[0]); };
    // corner detection: runs where curvature is high
    const kTh = 1 / 135;
    const corners = runs(T, i => Math.abs(T.k[i]) > kTh).filter(([f, n]) => n >= 6);
    const cr = rng(303);
    const face = (side, i) => Math.atan2(-side * T.nx[i], -side * T.nz[i]);
    const place = (mesh, i, side, lat, y) => { const x = T.px[i] + T.nx[i] * side * lat, z = T.pz[i] + T.nz[i] * side * lat; mesh.position.set(x, (y ?? 0) + sampleH(G, x, z), z); };
    const flagList = [], brakeMats = {};
    let bk = 0;
    corners.forEach(([from, n], ci) => {
      const apex = (from + (n >> 1)) % T.N;
      const out = T.k[apex] > 0 ? -1 : 1;           // outside of the bend (left is outside when k>0)
      // ad boards on the outside, angled to face approaching cars
      for (let j = -1; j <= 1; j++) {
        const idx = (apex + j * 4 + T.N) % T.N;
        const wl = out < 0 ? T.wallL[idx] : T.wallR[idx];
        const m = new THREE.Mesh(new THREE.PlaneGeometry(8, 1.1), brandMat(bk++));
        place(m, idx, out, wl + 1.4, 1.35); m.rotation.y = face(out, idx);
        const back = new THREE.Mesh(new THREE.BoxGeometry(8.2, 1.3, 0.12), darkMat); back.position.copy(m.position); back.rotation.copy(m.rotation); back.translateZ(-0.09); back.castShadow = true;
        for (const s2 of [-3.6, 0, 3.6]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.4, 0.12), darkMat); post.position.copy(m.position); post.rotation.copy(m.rotation); post.translateX(s2); post.translateY(-0.35); post.translateZ(-0.12); addDark(post); }
        addFace(m); addDark(back);
      }
      // braking boards 150 / 100 / 50 m before the corner (right-hand side)
      for (const [dist, label] of [[150, '150'], [100, '100'], [50, '50']]) {
        const idx = ((from - Math.round(dist / T.ds)) % T.N + T.N) % T.N;
        if (!brakeMats[label]) brakeMats[label] = new THREE.MeshStandardMaterial({ roughness: 0.5, map: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#f4f2ea'; g.fillRect(0, 0, w, h); g.fillStyle = '#c4161c'; g.fillRect(0, 0, w, 14); g.fillRect(0, h - 14, w, 14); g.fillStyle = '#111'; g.font = '800 70px "Saira Condensed", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, w / 2, h / 2 + 2); }, { repeat: false }) });
        const bd = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), brakeMats[label]);
        place(bd, idx, 1, T.wallR[idx] + 1.6, 2.1); bd.rotation.y = face(1, idx);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 5), darkMat); pole.position.copy(bd.position); pole.position.y -= 1.1; pole.translateZ(-0.06);
        addFace(bd); addDark(pole);
      }
      // spectators + flags on the outside of the corner
      const nPeople = hi ? 46 : 26;
      for (let k = 0; k < nPeople; k++) {
        const idx = (apex + Math.round((cr() - 0.5) * 36 / T.ds) + T.N) % T.N;
        const wl = out < 0 ? T.wallL[idx] : T.wallR[idx];
        const lat = wl + 3.2 + cr() * 5;
        const x = T.px[idx] + T.nx[idx] * out * lat, z = T.pz[idx] + T.nz[idx] * out * lat;
        const y = sampleH(G, x, z);
        if (env.sea > -100 && y < env.sea + 1) continue;
        peopleList.push([x, y, z, Math.atan2(-out * T.nx[idx], -out * T.nz[idx]) + (cr() - 0.5) * 0.9, 1]);
      }
      for (let k = 0; k < 4; k++) {
        const idx = (apex + Math.round((k - 1.5) * 9 / T.ds) + T.N) % T.N;
        const wl = out < 0 ? T.wallL[idx] : T.wallR[idx];
        const lat = wl + 2.6 + cr() * 1.5;
        const x = T.px[idx] + T.nx[idx] * out * lat, z = T.pz[idx] + T.nz[idx] * out * lat;
        flagList.push([x, sampleH(G, x, z), z, cr() * 6.28, k + ci]);
      }
    });
    // flags
    if (flagList.length) {
      const poleG = new THREE.CylinderGeometry(0.04, 0.05, 6.5, 5); poleG.translate(0, 3.25, 0);
      const poles = new THREE.InstancedMesh(poleG, new THREE.MeshStandardMaterial({ color: 0xcfd2d6, metalness: 0.5, roughness: 0.4 }), flagList.length);
      const fg = new THREE.PlaneGeometry(1.3, 0.8, 8, 1); fg.translate(0.65, 5.9, 0);
      const fm = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: true });
      fm.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = crowdU.uTime;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', `#include <begin_vertex>
          { vec4 ip = instanceMatrix * vec4(0., 0., 0., 1.); float a = position.x; transformed.z += sin(uTime * 4.0 - a * 3.5 + ip.x * 0.7) * 0.16 * a; transformed.y += sin(uTime * 5.0 - a * 3.0 + ip.z) * 0.04 * a; }`);
      };
      const flags = new THREE.InstancedMesh(fg, fm, flagList.length);
      const cols = [0xc4161c, 0xf4f2ea, 0x1f4fa0, 0xf2c400, 0x0f8a4a, 0xc4161c];
      const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pp = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
      flagList.forEach(([x, y, z, rot, k], i) => { q.setFromAxisAngle(up, rot); pp.set(x, y, z); mtx.compose(pp, q, sc); poles.setMatrixAt(i, mtx); flags.setMatrixAt(i, mtx); flags.setColorAt(i, new THREE.Color(cols[Math.abs(k) % cols.length])); });
      poles.castShadow = true; group.add(poles, flags);
    }
    // overhead bridge on the straightest stretch of the middle of the lap
    {
      let best = -1, bestK = 1;
      for (let i = Math.round(T.N * 0.3); i < T.N * 0.75; i++) { let m = 0; for (let j = -10; j <= 10; j++) m = Math.max(m, Math.abs(T.k[(i + j + T.N) % T.N])); if (m < bestK) { bestK = m; best = i; } }
      if (best >= 0 && bestK < 1 / 250 && Math.abs(best - T.startIdx) > 30) {
        const i = best, wl = T.wallL[i] + 2.2, wr = T.wallR[i] + 2.2;
        const g = new THREE.Group(); g.position.set(T.px[i], T.py[i], T.pz[i]); g.rotation.y = Math.atan2(T.tx[i], T.tz[i]);
        const span = wl + wr, cx = (wl - wr) / 2;
        const deck = new THREE.Mesh(new THREE.BoxGeometry(span, 0.9, 3), darkMat); deck.position.set(cx, 6.9, 0); deck.castShadow = true; g.add(deck);
        for (const [x, w2] of [[wl, 1], [-wr, 1]]) { const pylon = new THREE.Mesh(new THREE.BoxGeometry(1.2, 7.2, 3), new THREE.MeshStandardMaterial({ color: 0xcfd0d2, roughness: 0.7 })); pylon.position.set(x, 3.6, 0); pylon.castShadow = true; g.add(pylon); }
        for (const zs of [-1, 1]) { const bn = new THREE.Mesh(new THREE.PlaneGeometry(span - 3, 0.9), brandMat(zs + 4)); bn.position.set(cx, 6.9, zs * 1.52); if (zs < 0) bn.rotation.y = Math.PI; g.add(bn); }
        group.add(g);
      }
    }
  }
    if (bakeBin.dark.length) { const m = new THREE.Mesh(mergeGeometries(bakeBin.dark, false), darkMat); m.castShadow = true; group.add(m); }
    for (const [mat, geos] of bakeBin.faces) group.add(new THREE.Mesh(mergeGeometries(geos, false), mat));
    buildCrowd(group, peopleList, crowdU, addCull);

  // ---- trees & buildings ----
  const trees = scatterScenery(group, T, G, env, hi, noiseT, SB);
  const grass = scatterGrass(group, T, G, env, hi, noiseT, SB);
  disposables.push(...bakeSunShadows(SB, G, env, sunDir, trees.casters, hi));

  // ---- sky dome: clouds + haze + sun glare ----
  const dome = skyDome(env, sunDir, noiseT);
  group.add(dome);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: new THREE.Color(env.sunColor), transparent: true, opacity: env.cloud.glare, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
  glow.position.copy(sunDir).multiplyScalar(17000); glow.scale.setScalar(env.cloud.glareSize);
  glow.renderOrder = -5;
  group.add(glow);

  let t = 0;
  const world = {
    group, sun, sunDir, lampMats, seaMat, sb: SB, carEnv: { map: carEnvRT.texture, intensity: 0.62 },
    update(dt, focus) {
      t += dt; dome.material.uniforms.uTime.value = t;
      sun.position.copy(focus).addScaledVector(sunDir, 250);
      sun.target.position.copy(focus);
      SB.uSBFocus.value.copy(focus);
      if (seaU) seaU.uTime.value = t;
      grass.update(dt, t, focus);
      for (const c of cull) c.im.visible = Math.hypot(c.x - focus.x, c.z - focus.z) - c.r < c.lim;
      for (const tl of tiles) { const near = Math.hypot(tl.x - focus.x, tl.z - focus.z) - tl.r < 650; tl.hiM.visible = near; tl.loM.visible = !near; }
      trees.uni.uTime.value = t; crowdU.uTime.value = t;
      for (const c of trees.chunks) c.im.visible = Math.hypot(c.x - focus.x, c.z - focus.z) - c.r < 2600;
    },
    setLamps(n, green) {
      lampMats.forEach((m, k) => {
        m.emissive.setHex(green ? 0x20ff40 : 0xff1010);
        m.emissiveIntensity = green ? 6 : (k < n ? 7 : 0);
      });
    },
    dispose() {
      scene.remove(group);
      group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => { for (const k in m) if (m[k] && m[k].isTexture) m[k].dispose(); m.dispose(); }); } });
      disposables.forEach(d => d.dispose());
      scene.environment = null;
    },
  };
  return world;
}

export function gridSlot(T, k) {
  // k=0 is pole. Staggered two-wide grid behind the line.
  const back = 10 + k * 8;
  const i = (T.startIdx - Math.round(back / T.ds) + T.N * 4) % T.N;
  const lat = (k % 2 ? 1 : -1) * T.half * 0.36;
  return { i, x: T.px[i] + T.nx[i] * lat, y: T.py[i], z: T.pz[i] + T.nz[i] * lat, heading: Math.atan2(T.tx[i], T.tz[i]), tx: T.tx[i], tz: T.tz[i] };
}

function scatterScenery(group, T, G, env, hi, noiseT, SB) {
  const out = { chunks: [] }; const uniTrees = { uTime: { value: 0 } }; out.uni = uniTrees;
  const r = rng(env.trees === 'alpine' ? 99 : 42);
  const types = env.trees === 'alpine' ? alpineTrees() : rivieraTrees();
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const lists = types.map(() => []);
  const count = hi ? env.treeCount : env.treeCount * 0.5;
  let tries = 0;
  const { terrainHeight } = { terrainHeight: (x, z) => sampleH(G, x, z) };
  while (lists.reduce((a, l) => a + l.length, 0) < count && tries < count * 8) {
    tries++;
    const x = G.x0 + 80 + r() * (G.size - 160), z = G.z0 + 80 + r() * (G.size - 160);
    const dens = fbm(x / 180 + 3, z / 180 - 8, 3);
    if (r() > (dens - 0.3) * 2.2) continue;
    const ni = nearestIndex(T, x, z, -1, 3);
    if (ni >= 0) {
      const d = Math.hypot(x - T.px[ni], z - T.pz[ni]);
      if (d < Math.max(T.wallL[ni], T.wallR[ni]) + 7) continue;
    }
    const h = terrainHeight(x, z);
    if (env.sea > -100 && h < env.sea + 1.5) continue;
    if (env.trees === 'alpine' && h > 240) continue;
    // choose type by weights
    let wsum = 0; for (const t of types) wsum += t.w;
    let pick = r() * wsum, ti = 0; for (; ti < types.length - 1; ti++) { pick -= types[ti].w; if (pick < 0) break; }
    lists[ti].push([x, h, z, 0.75 + r() * 0.6, r() * Math.PI * 2]);
  }
  const foliageMat = addSunBake(patchFoliage(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), noiseT, uniTrees), SB, false);
  // what each tree type throws on the ground: canopy from hb to ht (metres at scale 1), radius R
  out.casters = { trees: [], villas: [], types: types.map(t => {
    const pa = t.geo.attributes.position; let top = 0, Rm = 0; const sl = new Float32Array(64);
    t.geo.computeBoundingBox(); top = t.geo.boundingBox.max.y;
    for (let i = 0; i < pa.count; i++) { const y = pa.getY(i), rr = Math.hypot(pa.getX(i), pa.getZ(i)), b = Math.min(63, Math.max(0, Math.floor(y / top * 64))); if (rr > sl[b]) sl[b] = rr; if (rr > Rm) Rm = rr; }
    let hb = 0; for (let b = 0; b < 64; b++) if (sl[b] > Rm * 0.4) { hb = b / 64 * top; break; }
    return { hb, ht: top * 0.92, R: Rm * 0.8 };
  }) };
  lists.forEach((L, ti) => L.forEach(([x, , z, s]) => out.casters.trees.push({ x, z, s, ti })));
  const CELL = 420;
  types.forEach((t, k) => {
    const L = lists[k]; if (!L.length) return;
    const cells = new Map();
    L.forEach((it, i) => { const key = Math.floor(it[0] / CELL) + ',' + Math.floor(it[2] / CELL); if (!cells.has(key)) cells.set(key, []); cells.get(key).push([...it, i]); });
    const col = new THREE.Color();
    for (const items of cells.values()) {
      const im = new THREE.InstancedMesh(t.geo, foliageMat, items.length);
      items.forEach(([x, h, z, s, rot, gi], i) => {
        q.setFromAxisAngle(up, rot); sc.set(s, s * (0.85 + (gi % 7) * 0.05), s); p.set(x, h - 0.3, z);
        mtx.compose(p, q, sc); im.setMatrixAt(i, mtx);
        col.setHSL(0, 0, 0.82 + ((gi * 7919) % 100) / 400); im.setColorAt(i, col);
      });
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
      im.castShadow = true; im.receiveShadow = false;
      group.add(im);
      out.chunks.push({ im, x: im.boundingSphere.center.x, z: im.boundingSphere.center.z, r: im.boundingSphere.radius });
    }
  });
  // villas / chalets
  const vparts = [];
  const vr = rng(5);
  let placed = 0, vt = 0;
  while (placed < env.villas && vt < 4000) {
    vt++;
    const x = G.x0 + 150 + vr() * (G.size - 300), z = G.z0 + 150 + vr() * (G.size - 300);
    const ni = nearestIndex(T, x, z, -1, 3);
    if (ni >= 0 && Math.hypot(x - T.px[ni], z - T.pz[ni]) < Math.max(T.wallL[ni], T.wallR[ni]) + 25) continue;
    const h = sampleH(G, x, z);
    if (env.sea > -100 && h < env.sea + 3) continue;
    if (h > 200) continue;
    const w = 8 + vr() * 8, d = 7 + vr() * 6, ht = 5 + vr() * 4, rot = vr() * Math.PI;
    const wallCol = env.trees === 'alpine' ? [0xe8dcc4, 0x9a6a40, 0xf0ebe0][vr() * 3 | 0] : [0xf1e4c8, 0xe9c79a, 0xf4efe6, 0xd99a6c, 0xe7d3a2][vr() * 5 | 0];
    const roofCol = env.trees === 'alpine' ? 0x4a3a32 : 0xb5532e;
    const body = new THREE.BoxGeometry(w, ht, d); body.translate(0, ht / 2, 0);
    const roof = new THREE.ConeGeometry(Math.hypot(w, d) / 2 * 1.05, env.trees === 'alpine' ? 4.5 : 2.6, 4); roof.rotateY(Math.PI / 4); roof.scale(w / Math.hypot(w, d) * 1.414, 1, d / Math.hypot(w, d) * 1.414); roof.translate(0, ht + (env.trees === 'alpine' ? 2.25 : 1.3), 0);
    for (const g of [body, roof]) { g.rotateY(rot); g.translate(x, h - 0.5, z); }
    out.casters.villas.push({ x, z, w, d, ht: ht + (env.trees === 'alpine' ? 3 : 1.6), rot });
    vparts.push({ geo: body, color: wallCol, jitter: 0.05 }, { geo: roof, color: roofCol, jitter: 0.1 });
    // windows: dark strips
    const win = new THREE.BoxGeometry(w * 0.8, ht * 0.25, d + 0.1); win.translate(0, ht * 0.55, 0); win.rotateY(rot); win.translate(x, h - 0.5, z);
    vparts.push({ geo: win, color: 0x2a2f38 });
    placed++;
  }
  if (vparts.length) {
    const m = new THREE.Mesh(mergeColored(vparts), addSunBake(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), SB, false));
    m.castShadow = true; m.receiveShadow = true; group.add(m);
  }
  return out;
}


// ---------- grass: crossed-card tufts along the verges, chunked + distance-culled ----------
function grassTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d'), w = 256, h = 256, r = rng(31);
  for (let k = 0; k < 46; k++) {
    const bx = w * (0.08 + r() * 0.84), hgt = h * (0.45 + r() * 0.5), lean = (r() - 0.5) * w * 0.35, bw = 4 + r() * 5;
    const tipx = bx + lean, tipy = h - hgt;
    const grd = g.createLinearGradient(0, h, 0, tipy);
    grd.addColorStop(0, `rgb(${185 + r() * 25 | 0},${185 + r() * 25 | 0},${185 + r() * 25 | 0})`); grd.addColorStop(1, `rgb(${235 + r() * 20 | 0},${235 + r() * 20 | 0},${215 + r() * 40 | 0})`);
    g.fillStyle = grd; g.beginPath();
    g.moveTo(bx - bw / 2, h); g.quadraticCurveTo(bx + lean * 0.2 - bw * 0.3, h - hgt * 0.6, tipx, tipy); g.quadraticCurveTo(bx + lean * 0.2 + bw * 0.3, h - hgt * 0.6, bx + bw / 2, h); g.fill();
  }
  // canvas storage is premultiplied, so build a straight-alpha texture where empty texels keep a mid-grey colour (no dark fringes when filtered)
  const src = g.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, o = ((h - 1 - y) * w + x) * 4, a = src[i + 3];
    out[o] = a < 8 ? 200 : src[i]; out[o + 1] = a < 8 ? 200 : src[i + 1]; out[o + 2] = a < 8 ? 200 : src[i + 2]; out[o + 3] = a;
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

function scatterGrass(group, T, G, env, hi, noiseT, SB) {
  const tex = grassTex();
  const mk = () => {
    const pos = [], uv = [], nor = [], idx = [];
    for (let k = 0; k < 2; k++) {
      const a = k * Math.PI / 2, cx = Math.cos(a) * 0.5, cz = Math.sin(a) * 0.5, o = pos.length / 3;
      pos.push(-cx, 0, -cz, cx, 0, cz, cx, 1, cz, -cx, 1, -cz);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1); nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
    return g;
  };
  const geo = mk();
  const uni = { uTime: { value: 0 }, uFar: { value: hi ? 85 : 55 } };
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.42, alphaToCoverage: hi, side: THREE.DoubleSide, roughness: 1, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec4 ip = instanceMatrix * vec4(0., 0., 0., 1.);
          float sw = sin(uTime * 1.7 + ip.x * 0.35 + ip.z * 0.27) + 0.5 * sin(uTime * 3.1 + ip.x * 0.9);
          transformed.x += sw * 0.07 * position.y * position.y; transformed.z += sw * 0.04 * position.y * position.y; }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uFar;')
      .replace('#include <alphatest_fragment>', `
        { float dd = length(vViewPosition); float hs = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
          if (dd > uFar * (0.72 + 0.28 * hs)) discard; }
        #include <alphatest_fragment>`);
  };
  addSunBake(mat, SB);
  const r = rng(env.trees === 'alpine' ? 77 : 55);
  const gA = new THREE.Color(env.grass[0]), gB = new THREE.Color(env.grass[1]), gC = new THREE.Color(env.look.meadowA);
  const chunkLen = Math.max(8, Math.round(110 / T.ds));
  const perMetre = hi ? 1.7 : 1.0;
  const chunks = [];
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pp = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  for (let c0 = 0; c0 < T.N; c0 += chunkLen) {
    const items = [];
    const c1 = Math.min(T.N, c0 + chunkLen);
    for (let i = c0; i < c1; i++) for (const side of [-1, 1]) {
      const wall = side < 0 ? T.wallL[i] : T.wallR[i], gv = side < 0 ? T.gravelL[i] : T.gravelR[i];
      const n = Math.round(T.ds * perMetre * 14 * (r() < (T.ds * perMetre * 14) % 1 ? 1 : 0) + Math.floor(T.ds * perMetre * 14));
      for (let k = 0; k < n; k++) {
        const lat = wall + 3.4 + Math.pow(r(), 1.3) * 18;
        if (lat < wall + 3.4 + gv * 3.5) continue;
        const along = (r() - 0.5) * T.ds;
        const x = T.px[i] + T.nx[i] * side * lat + T.tx[i] * along, z = T.pz[i] + T.nz[i] * side * lat + T.tz[i] * along;
        const y = sampleH(G, x, z);
        if (env.sea > -100 && y < env.sea + 2.2) continue;
        items.push([x, y, z]);
      }
    }
    if (!items.length) continue;
    const im = new THREE.InstancedMesh(geo, mat, items.length);
    let mx = 0, mz = 0; for (const it of items) { mx += it[0]; mz += it[2]; } mx /= items.length; mz /= items.length;
    items.forEach(([x, y, z], k) => {
      const s2 = 0.3 + r() * 0.45;
      q.setFromAxisAngle(up, r() * 6.283); sc.set(s2 * (0.9 + r() * 0.5), s2 * (0.7 + r() * 0.7), s2 * (0.9 + r() * 0.5)); pp.set(x, y - 0.03, z);
      mtx.compose(pp, q, sc); im.setMatrixAt(k, mtx);
      const f = fbm(x / 40, z / 40, 2);
      col.copy(gA).lerp(gB, f).lerp(gC, Math.max(0, fbm(x / 120 + 9, z / 120, 2) - 0.5) * 0.6).multiplyScalar(2.1 + r() * 0.6); im.setColorAt(k, col);
    });
    im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); im.castShadow = false; im.receiveShadow = true; im.frustumCulled = true;
    group.add(im);
    chunks.push({ im, x: im.boundingSphere.center.x, z: im.boundingSphere.center.z, r: im.boundingSphere.radius });
  }
  return {
    update(dt, t, f) {
      uni.uTime.value = t;
      const lim = uni.uFar.value;
      for (const c of chunks) { const d = Math.hypot(c.x - f.x, c.z - f.z) - c.r; c.im.visible = d < lim; }
    }
  };
}


// ---------- spectators: instanced low-poly people (bodies + heads), with a little cheering bob ----------
function buildCrowd(group, list, U, addCull) {
  if (!list.length) return;
  const legs = new THREE.CylinderGeometry(0.17, 0.15, 0.82, 6, 1, true); legs.translate(0, 0.41, 0);
  const torso = new THREE.BoxGeometry(0.44, 0.56, 0.27); torso.translate(0, 1.09, 0);
  const armL = new THREE.BoxGeometry(0.11, 0.52, 0.12); armL.translate(-0.28, 1.08, 0);
  const armR = armL.clone(); armR.translate(0.56, 0, 0);
  const body = mergeColored([{ geo: legs, color: 0x2a2d3a }, { geo: torso, color: 0xffffff }, { geo: armL, color: 0xffffff }, { geo: armR, color: 0xffffff }]);
  const head = new THREE.SphereGeometry(0.125, 6, 5); head.translate(0, 1.55, 0);
  const patch = (m) => {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = U.uTime;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec4 ip = instanceMatrix * vec4(0., 0., 0., 1.); float ph = ip.x * 1.7 + ip.z * 2.3;
          float b = max(0.0, sin(uTime * (2.2 + fract(ph) * 2.2) + ph)); transformed.y += b * 0.10 * (position.y > 0.2 ? 1.0 : 0.0); }`);
    };
    return m;
  };
  const bm = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })), hm = patch(new THREE.MeshStandardMaterial({ roughness: 0.8 }));
  const r = rng(444), mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  const shirts = [0xc4161c, 0xc4161c, 0xf4f2ea, 0xf4f2ea, 0x1f4fa0, 0xf2c400, 0x222428, 0x0f8a4a, 0xd96a1c, 0x7a3a8a, 0x8fb4d9, 0xe8a0b0];
  const skins = [0xf1c9a5, 0xd9a47a, 0xb87a52, 0x8a5a3a, 0xf5d3b8];
  // one instanced mesh pair per 150 m cluster so far-away crowds are skipped entirely
  const clusters = new Map();
  for (const it of list) { const k = Math.floor(it[0] / 150) + ',' + Math.floor(it[2] / 150); if (!clusters.has(k)) clusters.set(k, []); clusters.get(k).push(it); }
  for (const items of clusters.values()) {
    const bodies = new THREE.InstancedMesh(body, bm, items.length), heads = new THREE.InstancedMesh(head, hm, items.length);
    items.forEach(([x, y, z, yaw], i) => {
      const s = 0.9 + r() * 0.2;
      q.setFromAxisAngle(up, yaw); p.set(x, y, z); sc.set(s, s, s); mtx.compose(p, q, sc);
      bodies.setMatrixAt(i, mtx); heads.setMatrixAt(i, mtx);
      col.setHex(shirts[r() * shirts.length | 0]).multiplyScalar(0.8 + r() * 0.4); bodies.setColorAt(i, col);
      col.setHex(skins[r() * skins.length | 0]); heads.setColorAt(i, col);
    });
    for (const m of [bodies, heads]) { m.instanceMatrix.needsUpdate = true; m.castShadow = true; m.receiveShadow = true; addCull(m, 1400); }
  }
}

function sampleH(G, x, z) {
  const fx = (x - G.x0) / G.step, fz = (z - G.z0) / G.step;
  const c = Math.max(0, Math.min(G.res - 1, Math.floor(fx))), r = Math.max(0, Math.min(G.res - 1, Math.floor(fz)));
  const u = fx - c, v = fz - r, W = G.res + 1;
  const a = G.H[r * W + c], b = G.H[r * W + c + 1], d = G.H[(r + 1) * W + c], e = G.H[(r + 1) * W + c + 1];
  return u + v <= 1 ? a + (b - a) * u + (d - a) * v : e + (d - e) * (1 - u) + (b - e) * (1 - v);
}


// ---------- foliage shading: canopy AO, leafy normal breakup, gentle wind ----------
function patchFoliage(mat, noise, uni) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tNoise = { value: noise }; sh.uniforms.uTime = uni.uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vLy; varying vec3 vWP; uniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLy = position.y;
        { vec4 ip = instanceMatrix * vec4(0., 0., 0., 1.);
          float sw = sin(uTime * 1.3 + ip.x * 0.21 + ip.z * 0.17);
          transformed.x += sw * 0.022 * max(position.y - 2.0, 0.0); transformed.z += sw * 0.014 * max(position.y - 2.0, 0.0); }
        vWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vLy; varying vec3 vWP; uniform sampler2D tNoise;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float ao = mix(0.45, 1.0, smoothstep(0.3, 6.5, vLy));
        float lf = texture2D(tNoise, vWP.xz / 1.9 + vWP.y / 2.6).g;
        diffuseColor.rgb *= ao * (0.72 + 0.6 * lf);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 pv = texture2D(tNoise, vWP.xz * 0.55 + vWP.y * 0.31).rgb * 2.0 - 1.0;
          normal = normalize(normal + (viewMatrix * vec4(pv * 0.6, 0.0)).xyz); }`);
  };
  mat.customProgramCacheKey = () => 'foliage';
  return mat;
}
function roughen(geo, amt, seed = 1) {
  const pos = geo.attributes.position, nrm = geo.attributes.normal;
  const hash = (x, y, z) => { const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.3) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const d = (hash(x, y, z) - 0.5) * 2 * amt;
    pos.setXYZ(i, x + nrm.getX(i) * d, y + nrm.getY(i) * d * 0.6, z + nrm.getZ(i) * d);
  }
  geo.computeVertexNormals();
  return geo;
}

function rivieraTrees() {
  // stone pine (umbrella of lumpy blobs), cypress, olive, macchia shrub
  const pineTrunk = new THREE.CylinderGeometry(0.2, 0.38, 7.4, 6, 1, true); pineTrunk.translate(0, 3.7, 0); pineTrunk.rotateZ(0.05);
  const blob = (r, y, sx, sz, ox, oz, sd) => { const g = new THREE.IcosahedronGeometry(r, 1); g.scale(sx, 0.46, sz); g.translate(ox, y, oz); return roughen(g, r * 0.16, sd); };
  const cypTrunk = new THREE.CylinderGeometry(0.15, 0.25, 1.5, 5, 1, true); cypTrunk.translate(0, 0.75, 0);
  const cyp = new THREE.CylinderGeometry(0.12, 1.25, 11, 8, 4, true); cyp.translate(0, 6.6, 0);
  { const p = cyp.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), k = Math.sin((y - 1) / 11 * Math.PI); const f = (1 + 0.25 * Math.sin(i * 12.9898)) * (0.35 + Math.max(0.1, k) * 0.9); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); } cyp.computeVertexNormals(); }
  const oliveTrunk = new THREE.CylinderGeometry(0.18, 0.32, 1.8, 5, 1, true); oliveTrunk.translate(0, 0.9, 0);
  const olive = roughen(new THREE.IcosahedronGeometry(2.2, 1).scale(1.15, 0.78, 1.05).translate(0, 2.7, 0), 0.4, 3);
  const olive2 = roughen(new THREE.IcosahedronGeometry(1.4, 1).scale(1, 0.8, 1).translate(1.3, 2.2, 0.6), 0.3, 4);
  const shrub = roughen(new THREE.IcosahedronGeometry(1.35, 1).scale(1.25, 0.65, 1.05).translate(0, 0.55, 0), 0.28, 5);
  return [
    { w: 3, geo: mergeColored([{ geo: pineTrunk, color: 0x5a4030 }, { geo: blob(4.4, 8.0, 1.05, 1.0, 0, 0, 1), color: 0x3d5a2a, jitter: 0.25 }, { geo: blob(3.0, 8.5, 1, 1, 2.8, 1.2, 2), color: 0x486a31, jitter: 0.25 }, { geo: blob(2.6, 8.2, 1, 1, -2.4, -1.5, 3), color: 0x35522a, jitter: 0.25 }]) },
    { w: 3, geo: mergeColored([{ geo: cypTrunk, color: 0x4a3828 }, { geo: cyp, color: 0x2a4224, jitter: 0.3 }]) },
    { w: 2, geo: mergeColored([{ geo: oliveTrunk, color: 0x6a5a48 }, { geo: olive, color: 0x7d8a5a, jitter: 0.25 }, { geo: olive2, color: 0x6f7d50, jitter: 0.25 }]) },
    { w: 3, geo: mergeColored([{ geo: shrub, color: 0x5f6e36, jitter: 0.3 }]) },
  ];
}
function alpineTrees() {
  // layered, ragged conifers: skirts of branches instead of three smooth cones
  const tier = (R, Hh, y, n, seed) => { const g = new THREE.ConeGeometry(R, Hh, n, 1, true); g.translate(0, y + Hh / 2, 0); return roughen(g, R * 0.12, seed); };
  const fir = (h, R, tiers, seed) => { const parts = []; for (let k = 0; k < tiers; k++) { const f = k / tiers; parts.push(tier(R * (1 - f * 0.78), h / tiers * 1.7, 1.6 + f * h * 0.8, 9, seed + k)); } return parts; };
  const trunk = new THREE.CylinderGeometry(0.2, 0.36, 3.2, 6, 1, true); trunk.translate(0, 1.6, 0);
  const t2 = new THREE.CylinderGeometry(0.15, 0.26, 2.6, 5, 1, true); t2.translate(0, 1.3, 0);
  const fA = fir(12, 3.3, 5, 1), fB = fir(10, 2.3, 4, 20);
  const rock = roughen(new THREE.DodecahedronGeometry(1.8, 1).scale(1.3, 0.7, 1).translate(0, 0.4, 0), 0.25, 9);
  const bush = roughen(new THREE.IcosahedronGeometry(1.1, 1).scale(1.2, 0.8, 1).translate(0, 0.5, 0), 0.22, 8);
  const cols = [0x2a4a2c, 0x2e522f, 0x2c4e2a, 0x335a33, 0x2f5530];
  return [
    { w: 5, geo: mergeColored([{ geo: trunk, color: 0x4a3426 }, ...fA.map((g, i) => ({ geo: g, color: cols[i % 5], jitter: 0.22 }))]) },
    { w: 4, geo: mergeColored([{ geo: t2, color: 0x4a3426 }, ...fB.map((g, i) => ({ geo: g, color: cols[(i + 2) % 5], jitter: 0.22 }))]) },
    { w: 1.2, geo: mergeColored([{ geo: rock, color: 0x8a8780, jitter: 0.2 }]) },
    { w: 1.5, geo: mergeColored([{ geo: bush, color: 0x4b6a30, jitter: 0.3 }]) },
  ];
}

// shared with the night city (city.js)
export { canvasTex, rng, mergeColored, asphaltTex, curbTex, bannerTex, checkerTex, fbmNoiseTex, glowTex, ribbon, runs, buildCrowd };
