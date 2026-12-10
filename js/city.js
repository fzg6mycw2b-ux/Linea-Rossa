// Città Notte: a night street circuit through a neon city. Same interface as buildWorld in world.js.
//
// Lighting plan (phone friendly):
//  - Street lamps, shop windows, neon signs and the start floodlights are painted into a top-down light map. Every
//    static surface (road, pavement, walls, building fronts) adds it in its shader, so hundreds of lamps cost one
//    texture lookup instead of hundreds of real lights. Those materials skip the real point lights below.
//  - Cars and people are lit by a small pool of real point lights that sits on the lamps nearest the player.
//  - Wet tarmac: puddle mask (near-mirror roughness, flat normal inside it), the neon environment map, and lamp and
//    sign reflections traced against a second top-down map at lamp height, smeared along the view like on a wet road.
//  - Buildings: one instanced box mesh per band; windows, lit rooms with fake interior depth, shop fronts and roofs
//    are all drawn by the shader (window lighting seeded by building, floor and bay so it never changes).
import * as THREE from '../lib/build/three.module.min.js';
import { mergeGeometries } from '../lib/jsm/utils/BufferGeometryUtils.js';
import { canvasTex, rng, asphaltTex, curbTex, bannerTex, checkerTex, fbmNoiseTex, ribbon, runs, buildCrowd, gridSlot } from './world.js';

const LM_K = 7.0, HM_K = 9.0;          // light-map / reflection-map decode scales (value^2 * K)
const SIDEWALK = 5;                      // pavement width behind the walls
const NEON = ['#19f0ff', '#ff2bd6', '#a24bff', '#ffb020', '#7dff3a', '#ff2a3a', '#4d7bff', '#ffe95a'];

const GLSL_HASH = `
  float cHash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }`;

// ---------- material patch: light map + (optional) wet reflections; real point lights skipped ----------
function cityLit(mat, U, { wet = 0, puddles = false, facade = false, key = '' } = {}) {
  // every city material shares this function's source, so the program cache needs the options spelled out
  mat.customProgramCacheKey = () => `city|${wet}|${puddles}|${facade}|${key}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tLM: U.tLM, tHM: U.tHM, uLM: U.uLM, tNoise: U.tNoise });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 cw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
          cw = instanceMatrix * cw;
          #endif
          vCW = (modelMatrix * cw).xyz; }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tLM, tHM, tNoise; uniform vec4 uLM; varying vec3 vCW;
        vec3 cityMap(sampler2D t, vec2 p, float bias, float k){
          vec2 u = (p - uLM.xy) * uLM.z;
          if (u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0) return vec3(0.0);
          vec3 c = texture2D(t, u, bias).rgb; return c * c * k; }`)
      // this material gets its lamp light from the light map: leave the real point lights (meant for cars) out
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace('#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )', '#if 0'));
    if (puddles) {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          float pud = texture2D(tNoise, vCW.xz / 41.0).r * 0.62 + texture2D(tNoise, vCW.xz / 9.0 + 0.37).g * 0.26 + texture2D(tNoise, vCW.xz / 2.3 + 0.71).b * 0.12;
          pud = smoothstep(0.57, 0.69, pud);
          roughnessFactor = mix(roughnessFactor, 0.035, pud);
          diffuseColor.rgb *= mix(1.0, 0.45, pud);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          normal = normalize(mix(normal, nonPerturbedNormal, pud));`);
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      // a headlight on a mirror-wet puddle reads as a bright sheen, not a white-out flare toward a camera in front of the car
      reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(1.2));
      {
        ${facade ? 'float hf = exp(-max(vCW.y - 1.5, 0.0) * 0.16);' : 'float hf = 1.0;'}
        vec3 cl = cityMap(tLM, vCW.xz, 0.0, ${LM_K.toFixed(1)}) * hf;
        vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float facing = mix(0.6, 1.0, max(dot(normal, upV), 0.0));
        reflectedLight.indirectDiffuse += cl * material.diffuseColor * facing;
        reflectedLight.indirectSpecular += cl * material.specularColor * pow(1.0 - material.roughness, 2.0) * 0.8;
        ${wet > 0 ? `
        // lamp heads and signs mirrored in the wet surface: trace the reflected view ray up to lamp height
        vec3 Vw = normalize(cameraPosition - vCW);
        vec3 Rw = reflect(-Vw, vec3(0.0, 1.0, 0.0));
        float tH = (7.5 - vCW.y) / max(Rw.y, 0.04);
        vec2 hp = vCW.xz + Rw.xz * tH;
        vec2 dH = normalize(Rw.xz + 1e-5);
        float rg = material.roughness;
        float spread = (0.25 + rg * 5.0) * (1.0 + tH * 0.03);
        vec3 refl = vec3(0.0);
        for (int k = -2; k <= 2; k++) refl += cityMap(tHM, hp + dH * float(k) * spread, rg * 5.0, ${HM_K.toFixed(1)});
        refl *= 0.2 * (1.0 - smoothstep(25.0, 110.0, tH));   // very shallow views would average whole rows of distant lamps into a glare band
        float frw = 0.02 + 0.6 * pow(1.0 - saturate(dot(normal, geometryViewDir)), 5.0);
        reflectedLight.indirectSpecular += refl * frw * ${wet.toFixed(2)} * (1.0 - rg * 0.75);` : ''}
      }`);
  };
  return mat;
}

// ---------- textures ----------
function streetTex() {
  return canvasTex(512, 512, (g, w, h) => {
    const r = rng(21);
    g.fillStyle = '#2f3034'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60000; i++) { const v = 30 + r() * 60 | 0; g.fillStyle = `rgba(${v},${v},${v + 4},${0.25 + r() * 0.4})`; g.fillRect(r() * w, r() * h, 1 + (r() < 0.1), 1); }
    for (let i = 0; i < 12; i++) { const x = r() * w, y = r() * h; const gr = g.createRadialGradient(x, y, 4, x, y, 40 + r() * 80); gr.addColorStop(0, 'rgba(15,15,18,0.35)'); gr.addColorStop(1, 'rgba(15,15,18,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }
    g.strokeStyle = 'rgba(10,10,12,0.7)'; g.lineWidth = 1.2;
    for (let k = 0; k < 6; k++) { let x = r() * w, y = r() * h; g.beginPath(); g.moveTo(x, y); for (let j = 0; j < 10; j++) { x += (r() - 0.5) * 30; y += (r() - 0.5) * 30; g.lineTo(x, y); } g.stroke(); }
  });
}
function pavingTex() {
  return canvasTex(256, 256, (g, w, h) => {
    const r = rng(5);
    g.fillStyle = '#77777a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) { const v = 90 + r() * 60 | 0; g.fillStyle = `rgba(${v},${v},${v},${0.2 + r() * 0.3})`; g.fillRect(r() * w, r() * h, 1, 1); }
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const v = (r() - 0.5) * 18 | 0; g.fillStyle = `rgba(${120 + v},${120 + v},${124 + v},0.12)`; g.fillRect(x * 64 + 2, y * 64 + 2, 60, 60); }
    g.fillStyle = 'rgba(30,30,32,0.65)';
    for (let k = 0; k <= 4; k++) { g.fillRect(k * 64 - 1, 0, 2, h); g.fillRect(0, k * 64 - 1, w, 2); }
  });
}
function concreteTex() {
  return canvasTex(256, 128, (g, w, h) => {
    const r = rng(12);
    const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, '#b9b8b2'); grd.addColorStop(0.7, '#a9a7a0'); grd.addColorStop(1, '#6d6b66');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 7000; i++) { const v = 120 + r() * 90 | 0; g.fillStyle = `rgba(${v},${v},${v - 4},${0.15 + r() * 0.3})`; g.fillRect(r() * w, r() * h, 1, 1); }
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(20,18,16,${0.05 + r() * 0.12})`; g.fillRect(r() * w, h * 0.55 + r() * h * 0.45, 2 + r() * 20, 1 + r() * 4); } // tyre rubs low on the face
    g.fillStyle = 'rgba(40,40,40,0.55)'; g.fillRect(0, 0, 2, h); // block joint every 4 m
  });
}
function fenceTex() {
  return canvasTex(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(200,205,210,1)'; g.lineWidth = 5;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h);
    g.moveTo(-w / 2, h / 2); g.lineTo(w / 2, -h / 2); g.moveTo(w / 2, h * 1.5); g.lineTo(w * 1.5, h / 2);
    g.moveTo(-w / 2, h / 2); g.lineTo(w / 2, h * 1.5); g.moveTo(w / 2, -h / 2); g.lineTo(w * 1.5, h / 2);
    g.stroke();
  }, { srgb: true });
}

// neon tube text: coloured halo passes, a tinted tube and a white-hot core
function neonStroke(g, draw, color, scale = 1) {
  g.save();
  g.lineJoin = 'round'; g.lineCap = 'round'; g.shadowColor = color;
  for (const [blur, lw, a] of [[34, 14, 0.35], [16, 8, 0.7]]) { g.shadowBlur = blur * scale; g.globalAlpha = a; g.strokeStyle = color; g.lineWidth = lw * scale; draw('stroke'); }
  g.shadowBlur = 6 * scale; g.globalAlpha = 1; g.strokeStyle = color; g.lineWidth = 4.5 * scale; draw('stroke');
  g.shadowBlur = 0; g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 1.6 * scale; draw('stroke');
  g.restore();
}
const H_WORDS = ['DRIFT', 'NOTTE', 'Bar Luna', 'HOTEL', 'RAMEN', 'Karaoke', 'PIZZERIA', 'CLUB VOLT', 'MOTEL', 'Caffè', 'GARAGE 24', 'TATTOO', 'ARCADE', 'SUSHI', 'DISCO', 'OPEN', 'CINEMA', 'Gelato', 'JAZZ', 'Lounge', 'OSTERIA', 'TURBO', 'NOODLES', 'BOWLING', 'Vinile', 'STUDIO 9', 'LIVE', 'Dolce Vita', 'NIGHT', 'Amore', 'ROSSO', 'GIRI'];
const V_WORDS = ['HOTEL', 'BAR', 'RAMEN', 'CLUB', 'LUNA', 'NEON', 'SUSHI', 'JAZZ', 'DRIFT', 'MOTEL', 'GIRI', 'NOTTE', 'OPEN', 'DISCO', 'VOLT', 'CAFÈ'];
function signAtlas() {
  const W = 2048, cells = { h: [], v: [] };
  const tex = canvasTex(W, W, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, W, W);
    const r = rng(77);
    // horizontal signs: 4 x 12 cells of 512 x 128
    H_WORDS.forEach((word, k) => {
      const cx = (k % 4) * 512, cy = Math.floor(k / 4) * 128, col = NEON[k % NEON.length];
      const script = /[a-z]/.test(word);
      g.save(); g.beginPath(); g.rect(cx, cy, 512, 128); g.clip();
      let px = 78; g.font = script ? `italic 700 ${px}px "Snell Roundhand", "Brush Script MT", "Marker Felt", cursive` : `800 ${px}px "Saira Condensed", Impact, "Arial Narrow", sans-serif`;
      while (g.measureText(word).width > 400 && px > 30) { px -= 4; g.font = g.font.replace(/\d+px/, px + 'px'); }
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const filled = !script && r() < 0.35;
      if (filled) { g.shadowColor = col; g.shadowBlur = 26; g.fillStyle = col; g.fillText(word, cx + 256, cy + 66); g.shadowBlur = 0; g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillText(word, cx + 256, cy + 66); }
      else neonStroke(g, (m) => g.strokeText(word, cx + 256, cy + 66), col);
      if (r() < 0.45) neonStroke(g, () => { g.beginPath(); g.roundRect(cx + 26, cy + 14, 460, 100, 18); g.stroke(); }, NEON[(k + 3) % NEON.length], 0.6);
      g.restore();
      cells.h.push([cx / W, 1 - (cy + 128) / W, 512 / W, 128 / W]);
    });
    // vertical blade signs: 16 cells of 128 x 512 along the bottom
    V_WORDS.forEach((word, k) => {
      const cx = k * 128, cy = 1536, col = NEON[(k * 3 + 1) % NEON.length];
      g.save(); g.beginPath(); g.rect(cx, cy, 128, 512); g.clip();
      const n = word.length, step = Math.min(92, 440 / n);
      g.font = `800 ${Math.round(step * 0.86)}px "Saira Condensed", Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      neonStroke(g, () => { for (let i = 0; i < n; i++) g.strokeText(word[i], cx + 64, cy + 256 + (i - (n - 1) / 2) * step); }, col);
      neonStroke(g, () => { g.beginPath(); g.roundRect(cx + 12, cy + 12, 104, 488, 14); g.stroke(); }, NEON[(k * 3 + 4) % NEON.length], 0.5);
      g.restore();
      cells.v.push([cx / W, 1 - (cy + 512) / W, 128 / W, 512 / W]);
    });
  }, { repeat: false });
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex, cells };
}

// corner board: white chevrons and border on near-black (tinted per board by vertex colour, so one texture serves all
// severities). The arrow points along +u.
function chevronTex() {
  return canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#04050a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#fff'; g.lineWidth = 12; g.lineJoin = 'round';
    g.beginPath(); g.roundRect(14, 14, w - 28, h - 28, 22); g.stroke();
    g.lineWidth = 36; g.lineJoin = 'miter'; g.lineCap = 'butt'; g.miterLimit = 6;
    for (const x0 of [92, 206, 320]) { g.beginPath(); g.moveTo(x0, 56); g.lineTo(x0 + 78, h / 2); g.lineTo(x0, h - 56); g.stroke(); }
  }, { repeat: false, aniso: 8 });
}

// ---------- the night city ----------
export function buildCity(renderer, scene, T, G, quality) {
  const env = T.def.env;
  const group = new THREE.Group();
  scene.add(group);
  const disposables = [];
  const hi = quality !== 'low';
  const R = rng(2024);
  const N = T.N, half = T.half;

  // map bounds: the track plus a margin, square
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < N; i++) { x0 = Math.min(x0, T.px[i]); x1 = Math.max(x1, T.px[i]); z0 = Math.min(z0, T.pz[i]); z1 = Math.max(z1, T.pz[i]); }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, LMS = Math.max(x1 - x0, z1 - z0) + 160;
  const lmOrg = new THREE.Vector2(cx - LMS / 2, cz - LMS / 2);
  const noiseT = fbmNoiseTex(256, 7);
  const U = { tLM: { value: null }, tHM: { value: null }, uLM: { value: new THREE.Vector4(lmOrg.x, lmOrg.y, 1 / LMS, 0) }, tNoise: { value: noiseT }, uTime: { value: 0 } };
  disposables.push(noiseT);

  // everything that paints light, gathered while building, drawn into the maps at the end
  const lamps = [];   // {x, z, hx, hz, y, col}  pole base and head position
  const pools = [];   // light-map blobs {x, z, r, col:[r,g,b], a}
  const heads = [];   // reflection-map blobs {x, z, r, col, a, w?, h?, rot?}
  const lines = [];   // light-map polylines along the walls {pts, col}

  // ---------- free space beyond each wall (other parts of the track can be close) ----------
  const clearL = new Float32Array(N).fill(60), clearR = new Float32Array(N).fill(60);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const along = Math.min(Math.abs(i - j), N - Math.abs(i - j)) * T.ds;
      if (along < 60) continue;
      const dx = T.px[j] - T.px[i], dz = T.pz[j] - T.pz[i], d = Math.hypot(dx, dz);
      if (d > 90) { j += Math.floor((d - 90) / T.ds / 2); continue; }
      const lat = dx * T.nx[i] + dz * T.nz[i], other = Math.max(T.wallL[j], T.wallR[j]);
      if (lat > 0 && Math.abs(lat) > d * 0.6) clearR[i] = Math.min(clearR[i], lat - T.wallR[i] - other);
      if (lat < 0 && Math.abs(lat) > d * 0.6) clearL[i] = Math.min(clearL[i], -lat - T.wallL[i] - other);
    }
  }
  const wallAt = (i, side) => side < 0 ? T.wallL[i] : T.wallR[i];
  const clearAt = (i, side) => side < 0 ? clearL[i] : clearR[i];
  const walkW = (i, side) => Math.max(1.2, Math.min(SIDEWALK, clearAt(i, side) / 2 - 0.15));

  // ---------- occupancy raster (2 m cells): track + pavements, then buildings ----------
  const OC = 2, OS = 1600, ON = OS / OC, ox = cx - OS / 2, oz = cz - OS / 2;
  const occ = new Uint8Array(ON * ON);
  const cellOf = (x, z) => { const c = Math.floor((x - ox) / OC), r = Math.floor((z - oz) / OC); return c < 0 || r < 0 || c >= ON || r >= ON ? -1 : r * ON + c; };
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    for (let sub = 0; sub < 4; sub++) {
      const f = sub / 4, px = T.px[i] + (T.px[j] - T.px[i]) * f, pz = T.pz[i] + (T.pz[j] - T.pz[i]) * f;
      const a = -(T.wallL[i] + walkW(i, -1) + 0.6), b = T.wallR[i] + walkW(i, 1) + 0.6;
      for (let l = a; l <= b; l += 1) { const c = cellOf(px + T.nx[i] * l, pz + T.nz[i] * l); if (c >= 0) occ[c] = 1; }
    }
  }
  const rectFree = (x, z, rot, w, d) => {
    const ca = Math.cos(rot), sa = Math.sin(rot);
    for (let u = -w / 2 + 0.5; u <= w / 2 - 0.5 + 1e-6; u += 1.5) for (let v = -d / 2 + 0.5; v <= d / 2 - 0.5 + 1e-6; v += 1.5) {
      const c = cellOf(x + u * ca + v * sa, z - u * sa + v * ca);
      if (c < 0 || occ[c]) return false;
    }
    return true;
  };
  const rectMark = (x, z, rot, w, d) => {
    const ca = Math.cos(rot), sa = Math.sin(rot);
    for (let u = -w / 2 - 1; u <= w / 2 + 1; u += 1) for (let v = -d / 2 - 1; v <= d / 2 + 1; v += 1) { const c = cellOf(x + u * ca + v * sa, z - u * sa + v * ca); if (c >= 0) occ[c] = 2; }
  };

  // ---------- sky, moon, stars, city glow ----------
  const moonDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - env.sky.elevation), THREE.MathUtils.degToRad(env.sky.azimuth));
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { uMoon: { value: moonDir }, uTime: U.uTime, tNoise: { value: noiseT } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `${GLSL_HASH}
      uniform vec3 uMoon; uniform float uTime; uniform sampler2D tNoise; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir); float h = d.y;
        vec3 zen = vec3(0.004, 0.006, 0.018), mid = vec3(0.020, 0.018, 0.055), hor = vec3(0.16, 0.075, 0.13);
        vec3 col = mix(mid, zen, smoothstep(0.0, 0.6, h));
        col = mix(col, hor, pow(1.0 - clamp(h, 0.0, 1.0), 7.0));               // sodium / neon glow over the city
        col += vec3(0.10, 0.04, 0.10) * pow(1.0 - clamp(h, 0.0, 1.0), 22.0);
        // low cloud deck lit from below by the city
        if (h > 0.02) {
          vec2 cp = d.xz / (h + 0.08) * 0.22 + vec2(uTime * 0.0015, 0.0);
          float c = texture2D(tNoise, cp).r * 0.65 + texture2D(tNoise, cp * 2.7 + 0.3).g * 0.35;
          c = smoothstep(0.42, 0.85, c) * smoothstep(0.02, 0.25, h);
          col = mix(col, mix(vec3(0.20, 0.10, 0.16), vec3(0.05, 0.05, 0.09), smoothstep(0.05, 0.6, h)), c * 0.85);
          // stars where the sky is clear
          vec3 sd = d * 420.0; vec3 id = floor(sd); float s = cHash(id.xy + id.z * 17.1);
          float star = step(0.9975, s) * smoothstep(0.5, 0.0, length(fract(sd) - 0.5)) * (0.5 + 0.5 * sin(uTime * (1.0 + s * 4.0) + s * 40.0));
          col += vec3(0.9, 0.92, 1.0) * star * (1.0 - c) * smoothstep(0.1, 0.4, h) * 1.4;
          // moon + halo
          float md = dot(d, uMoon);
          col += vec3(0.9, 0.93, 1.0) * smoothstep(0.99955, 0.9997, md) * 3.0 * (1.0 - c * 0.7);
          col += vec3(0.25, 0.28, 0.4) * pow(max(md, 0.0), 300.0) * 0.6 + vec3(0.06, 0.06, 0.1) * pow(max(md, 0.0), 12.0);
        }
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  });
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(20000, 32, 16), skyMat);
  skyMesh.renderOrder = -10; skyMesh.frustumCulled = false;
  group.add(skyMesh);

  // ---------- environment map: dark sky ringed with lit windows and neon, for car paint and puddles ----------
  const pmrem = new THREE.PMREMGenerator(renderer);
  let carEnvRT = null;
  {
    const es = new THREE.Scene();
    { const sk = new THREE.Mesh(new THREE.SphereGeometry(400, 24, 12), skyMat); sk.renderOrder = -10; es.add(sk); }
    const wins = [], cols = [];
    const er = rng(9);
    for (let k = 0; k < 520; k++) {
      const a = er() * Math.PI * 2, y = Math.pow(er(), 1.6) * 110 + 2, r = 160 + er() * 60;
      const neon = er() < 0.22, w = neon ? 6 + er() * 14 : 1.5 + er() * 3, h = neon ? 1 + er() * 2 : 1.2 + er() * 1.5;
      const g = new THREE.PlaneGeometry(w, h); g.lookAt(new THREE.Vector3(-Math.cos(a), 0, -Math.sin(a))); g.translate(Math.cos(a) * r, y, Math.sin(a) * r);
      const c = neon ? new THREE.Color(NEON[k % NEON.length]).multiplyScalar(1.6 + er() * 1.4) : new THREE.Color(er() < 0.7 ? 0xffc890 : 0xcfe0ff).multiplyScalar(0.25 + er() * 0.5);
      wins.push(g); cols.push(c);
    }
    const merged = mergeGeometries(wins.map((g, k) => { const n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) cols[k].toArray(c, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; }));
    es.add(new THREE.Mesh(merged, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    const street = new THREE.Mesh(new THREE.CircleGeometry(400, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x0c0a10 }));
    street.position.y = -1.5; es.add(street);
    for (let k = 0; k < 40; k++) { const s = new THREE.Mesh(new THREE.CircleGeometry(6 + er() * 8, 12).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb070).multiplyScalar(0.35) })); const a = er() * 6.28, r = 20 + er() * 150; s.position.set(Math.cos(a) * r, -1.4, Math.sin(a) * r); es.add(s); }
    const envRT = pmrem.fromScene(es, 0.02, 1, 2000);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.85;
    disposables.push(envRT, pmrem, merged);
    // low neon bars and a faint city-glow band at the horizon: what the flanks of a car actually see (the windows above sit too high to show from the side). Cars get this richer map; the road keeps the plain one
    {
      const br = rng(21), bars = [], bcols = [];
      for (let k = 0; k < 110; k++) {
        const a = br() * Math.PI * 2, y = 1.5 + br() * 16, r = 70 + br() * 110, w = 8 + br() * 34, h = 0.5 + br() * 1.1;
        const g = new THREE.PlaneGeometry(w, h); g.lookAt(new THREE.Vector3(-Math.cos(a), 0, -Math.sin(a))); g.translate(Math.cos(a) * r, y, Math.sin(a) * r);
        bars.push(g); bcols.push(new THREE.Color(br() < 0.25 ? 0xfff0d8 : NEON[k % NEON.length]).multiplyScalar(0.9 + br() * 1.3));
      }
      const bm = mergeGeometries(bars.map((g, k) => { const n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) bcols[k].toArray(c, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; }));
      es.add(new THREE.Mesh(bm, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
      const band = new THREE.CylinderGeometry(300, 300, 70, 48, 1, true).translate(0, 25, 0), bp = band.attributes.position, bc = new Float32Array(bp.count * 3), gl = new THREE.Color(0xff7ab8);
      for (let i = 0; i < bp.count; i++) { const t = Math.max(0, 1 - Math.max(0, bp.getY(i)) / 60); gl.clone().multiplyScalar(0.16 * t * t).toArray(bc, i * 3); }
      band.setAttribute('color', new THREE.BufferAttribute(bc, 3));
      es.add(new THREE.Mesh(band, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
      disposables.push(bm, band);
    }
    carEnvRT = pmrem.fromScene(es, 0.02, 1, 2000);
    disposables.push(carEnvRT);
    // the 520 window planes were merged into one geometry, and the street, lamp pools and sky only fed the bake
    for (const g of wins) g.dispose();
    es.traverse(o => { if (o.isMesh && o.geometry !== merged) { o.geometry.dispose(); if (o.material !== skyMat) o.material.dispose(); } });
  }
  scene.fog = new THREE.FogExp2(env.fog, env.fogDensity);
  renderer.toneMappingExposure = env.exposure;

  // ---------- lights ----------
  const hemi = new THREE.HemisphereLight(env.hemiSky, env.hemiGround, env.hemiIntensity * 0.42);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(env.sunColor, env.sunIntensity); // the moon
  sun.castShadow = true;
  const sm = hi ? 2048 : 1024;
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera; sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60; sc.near = 10; sc.far = 600;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04;
  group.add(sun, sun.target);
  // pool of real lights that follows the player from lamp to lamp (lights the cars; static surfaces use the map)
  const POOL = 4;
  const pool = [];
  for (let k = 0; k < POOL; k++) { const l = new THREE.PointLight(0xffc080, 0, 32, 2); pool.push(l); group.add(l); }
  // headlights of the player's car
  const head = new THREE.SpotLight(0xfff1dc, 0, 120, 0.46, 0.55, 1.25);
  group.add(head, head.target);

  // ---------- road surfaces ----------
  const asphalt = asphaltTex(); asphalt.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const roadMat = cityLit(new THREE.MeshStandardMaterial({ map: asphalt, bumpMap: asphalt, bumpScale: 1.2, color: 0x8a8a8e, roughness: 0.46, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), U, { wet: 1, puddles: true, key: 'road' });
  roadMat.onBeforeCompile = ((prev) => (sh, r) => {
    prev(sh, r);
    // dashed centre line (3 m dash, 5 m gap) painted in the shader
    // plus a neon line along each road edge (0.3 m wide, 0.3 m in from the kerb) and a little self-light on the dashes, so
    // the road reads as a lit ribbon against the dark run-off (leading lines: the eye follows them round the corner)
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float roadDash = 0.0, roadEdge = 0.0;
      { float cu = abs(vMapUv.x - 0.5); float dash = step(fract(vMapUv.y * 2.0), 0.375);
        float aa = fwidth(vMapUv.x) * 1.2; float ln = (1.0 - smoothstep(0.0045 - aa, 0.0045 + aa, cu)) * dash;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.84, 0.78), ln * 0.85); roadDash = ln;
        float ew = 0.4 / ${(half * 2).toFixed(2)}, ec = 0.5 - 0.5 / ${(half * 2).toFixed(2)}, ea = fwidth(vMapUv.x) * 1.4;
        float ed = smoothstep(ec - ew * 0.5 - ea, ec - ew * 0.5 + ea, cu) * (1.0 - smoothstep(ec + ew * 0.5 - ea, ec + ew * 0.5 + ea, cu));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.55, 0.62), ed * 0.85); roadEdge = ed; }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(0.86, 0.84, 0.78) * roadDash * 0.6 + vec3(0.3, 0.85, 1.0) * roadEdge * mix(0.12, 1.9, smoothstep(9.0, 55.0, vFogDepth));`);
  })(roadMat.onBeforeCompile);
  const road = new THREE.Mesh(ribbon(T, () => -half, () => half, i => T.py[i], 16), roadMat);
  road.receiveShadow = true; group.add(road);

  const runTex = streetTex(); runTex.anisotropy = 8; disposables.push(runTex);
  const runMat = cityLit(new THREE.MeshStandardMaterial({ map: runTex, color: 0xb0b0b6, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), U, { wet: 0.9, puddles: true });
  for (const side of [-1, 1]) {
    const m = new THREE.Mesh(ribbon(T, i => side < 0 ? -(T.wallL[i] + 0.1) : half, i => side < 0 ? -half : T.wallR[i] + 0.1, (i) => T.py[i] - 0.015, 6, { uvA: 0, uvB: 1 }), runMat);
    m.receiveShadow = true; group.add(m);
  }
  // street level everywhere else (wet, puddled)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), cityLit(new THREE.MeshStandardMaterial({ map: runTex, color: 0x9a9aa0, roughness: 0.55 }), U, { wet: 0.8, puddles: true }));
  {
    const uv = ground.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 9000 / 7, uv.getY(i) * 9000 / 7);
    ground.material.map.anisotropy = 8;
  }
  ground.position.set(cx, -0.08, cz); ground.receiveShadow = true; group.add(ground);

  // kerbs
  const curbMat = cityLit(new THREE.MeshStandardMaterial({ map: curbTex(), roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }), U, { wet: 0.7 });
  const curbGeos = [];
  for (const [from, len] of runs(T, i => T.curb[i])) for (const side of [-1, 1]) {
    const a = side < 0 ? -(half + T.curbW) : half - 0.25, b = side < 0 ? -(half - 0.25) : half + T.curbW;
    curbGeos.push(ribbon(T, () => a, () => b, (i, l) => T.py[i] + (Math.abs(l) < half + 0.6 ? 0.07 : 0.02), 4, { from, to: from + len, uvA: 0, uvB: 1 }));
  }
  if (curbGeos.length) { const m = new THREE.Mesh(mergeGeometries(curbGeos, false), curbMat); m.receiveShadow = true; group.add(m); }

  // start line + grid boxes
  {
    const i0 = T.startIdx;
    const line = new THREE.Mesh(new THREE.PlaneGeometry(T.def.width, 2.2).rotateX(-Math.PI / 2), cityLit(new THREE.MeshStandardMaterial({ map: checkerTex(), roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), U, { wet: 0.6 }));
    line.position.set(T.px[i0], T.py[i0] + 0.01, T.pz[i0]); line.rotation.y = Math.atan2(T.tx[i0], T.tz[i0]);
    group.add(line);
    const boxMat = new THREE.MeshBasicMaterial({ color: 0xe8e6df, transparent: true, opacity: 0.75, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    const bars = [];
    for (let k = 0; k < 8; k++) { const s = gridSlot(T, k); const g = new THREE.PlaneGeometry(3.2, 0.25).rotateX(-Math.PI / 2).rotateY(s.heading); g.translate(s.x + s.tx * 2.6, s.y + 0.01, s.z + s.tz * 2.6); bars.push(g); }
    group.add(new THREE.Mesh(mergeGeometries(bars), boxMat));
  }

  // ---------- profile strips along the walls (barriers, pavements, fence) ----------
  // prof: [[lateral offset beyond the wall line, height], ...]; one quad strip per profile segment
  const profile = (side, prof, offFn, { uScale = 4, vScale = 1, colorFn = null } = {}) => {
    const geos = [];
    for (let k = 0; k < prof.length - 1; k++) {
      const pos = [], uv = [], col = [], idx = [];
      for (let n = 0; n <= N; n++) {
        const i = n % N, base = offFn(i);
        for (const [l, y] of [prof[k], prof[k + 1]]) {
          const lat = side * (base + l);
          pos.push(T.px[i] + T.nx[i] * lat, T.py[i] + y, T.pz[i] + T.nz[i] * lat);
          uv.push(n * T.ds / uScale, (k + (l === prof[k + 1][0] && y === prof[k + 1][1] ? 1 : 0)) * vScale);
          if (colorFn) col.push(...colorFn(i));
        }
        if (n < N) { const o = n * 2; idx.push(...(side > 0 ? [o, o + 1, o + 2, o + 1, o + 3, o + 2] : [o, o + 2, o + 1, o + 1, o + 2, o + 3])); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx); g.computeVertexNormals();
      geos.push(g);
    }
    return geos;
  };
  // concrete jersey barriers: the road face sits on the collision line
  const jersey = [[0, 0], [0.07, 0.08], [0.24, 0.32], [0.31, 0.82], [0.56, 0.82], [0.63, 0.32], [0.8, 0.08], [0.87, 0]];
  const barMat = cityLit(new THREE.MeshStandardMaterial({ map: concreteTex(), roughness: 0.78 }), U, { facade: true });
  const barGeos = [];
  for (const side of [-1, 1]) barGeos.push(...profile(side, jersey, i => wallAt(i, side), { uScale: 4 }));
  const barriers = new THREE.Mesh(mergeGeometries(barGeos, false), barMat);
  barriers.castShadow = true; barriers.receiveShadow = true; group.add(barriers);
  // LED strip along the top of the barrier faces, colour shifting around the lap (also painted into the light map)
  const stripCol = (i) => {
    const s = i / N * 6, a = Math.floor(s), f = s - a, sm2 = f * f * (3 - 2 * f);
    const c1 = new THREE.Color(NEON[[0, 1, 2, 0, 3, 1][a % 6]]), c2 = new THREE.Color(NEON[[0, 1, 2, 0, 3, 1][(a + 1) % 6]]);
    return c1.lerp(c2, sm2);
  };
  {
    const ledGeos = [];
    for (const side of [-1, 1]) ledGeos.push(...profile(side, [[0.29, 0.74], [0.305, 0.8]], i => wallAt(i, side) - 0.01, { colorFn: i => stripCol(i).toArray() }));
    const led = new THREE.Mesh(mergeGeometries(ledGeos, false), new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(2.4, 2.4, 2.4) }));
    group.add(led);
    for (const side of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= N; i += 2) { const j = i % N, l = side * (wallAt(j, side) - 0.3); pts.push([T.px[j] + T.nx[j] * l, T.pz[j] + T.nz[j] * l, stripCol(j)]); }
      lines.push(pts);
    }
  }
  // corner boards: glowing chevrons on the outside wall of every corner, pointing the way the road turns. They start a
  // little before the turn-in so you see the corner coming, and tighter corners are denser and hotter in colour.
  {
    const pos = [], uv = [], col = [], idx = [];
    const BW = 3.3, BH = 1.85, Y0 = 1.25, TILT = 0.3;
    const board = (i, side, c) => {
      const tx = T.tx[i], tz = T.tz[i], mx = -side * T.nx[i], mz = -side * T.nz[i];       // m = from the wall toward the road
      const ax = Math.cos(TILT) * tx + Math.sin(TILT) * mx, az = Math.cos(TILT) * tz + Math.sin(TILT) * mz; // board axis, turned toward oncoming cars
      const lat = side * (wallAt(i, side) + 0.38);
      const cx = T.px[i] + T.nx[i] * lat, cz = T.pz[i] + T.nz[i] * lat, y = T.py[i];
      const o = pos.length / 3;
      for (const [e, v] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
        pos.push(cx + ax * e * BW / 2, y + Y0 + v * BH, cz + az * e * BW / 2);
        uv.push((e * -side + 1) / 2, v);                                                  // arrow runs forward along the track as seen from the road
        col.push(c.r, c.g, c.b);
      }
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    };
    for (const cn of T.corners) {
      const side = cn.dir > 0 ? -1 : 1;                                                   // outside of a right-hander is the left wall
      const c = new THREE.Color(cn.r < 24 ? 0xff2a3a : cn.r < 33 ? 0xff7a1a : 0xffb81f).multiplyScalar(2.6);
      const step = Math.max(4, Math.round((cn.r < 24 ? 10 : cn.r < 33 ? 12 : 14) / T.ds));
      const n = ((cn.i1 - cn.i0 + N) % N) + 1, lead = Math.round(10 / T.ds);
      for (let k = -lead; k < n; k += step) board((cn.i0 + k + N) % N, side, c);
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
      const ct = chevronTex(); disposables.push(ct);
      const bm = new THREE.MeshBasicMaterial({ map: ct, vertexColors: true, side: THREE.DoubleSide });
      // a board right beside the camera would bloom out half the screen: fade it down inside ~14 m (vFogDepth = view distance)
      bm.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb *= mix(0.12, 1.0, smoothstep(5.0, 15.0, vFogDepth));`); };
      bm.customProgramCacheKey = () => 'cornerboard';
      const m = new THREE.Mesh(g, bm);
      m.frustumCulled = false; group.add(m);
    }
  }
  // pavements behind the walls (raised 15 cm), with their kerb face
  {
    const paveMat = cityLit(new THREE.MeshStandardMaterial({ map: pavingTex(), roughness: 0.6, color: 0xc8c8cc }), U, { wet: 0.5, puddles: true });
    const pg = [];
    for (const side of [-1, 1]) {
      const pos = [], uv = [], idx = [];
      for (let n = 0; n <= N; n++) {
        const i = n % N, a = wallAt(i, side) + 0.86, b = wallAt(i, side) + 0.86 + walkW(i, side);
        for (const [l, y] of [[a, 0.15], [b, 0.15], [b, 0.15], [b + 0.05, -0.05]]) {
          const lat = side * l; const x = T.px[i] + T.nx[i] * lat, z = T.pz[i] + T.nz[i] * lat;
          pos.push(x, T.py[i] + y, z); uv.push(x / 6, z / 6);
        }
        if (n < N) for (const [p, q] of [[0, 1], [2, 3]]) { const o = n * 4; idx.push(...(side > 0 ? [o + p, o + q, o + 4 + p, o + q, o + 4 + q, o + 4 + p] : [o + p, o + 4 + p, o + q, o + q, o + 4 + p, o + 4 + q])); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx); g.computeVertexNormals(); pg.push(g);
    }
    const pave = new THREE.Mesh(mergeGeometries(pg, false), paveMat); pave.receiveShadow = true; group.add(pave);
  }
  // catch fence on top of the barriers
  {
    const ft = fenceTex(); ft.anisotropy = 8;
    const fenceMat = cityLit(new THREE.MeshStandardMaterial({ map: ft, alphaTest: 0.45, alphaToCoverage: hi, side: THREE.DoubleSide, color: 0x9aa0a6, metalness: 0.7, roughness: 0.45 }), U, { facade: true });
    const fg = [];
    for (const side of [-1, 1]) fg.push(...profile(side, [[0.44, 0.82], [0.44, 3.9]], i => wallAt(i, side), { uScale: 0.55, vScale: 3.08 / 0.55 }));
    group.add(new THREE.Mesh(mergeGeometries(fg, false), fenceMat));
    const posts = [];
    for (const side of [-1, 1]) for (let i = 0; i < N; i += 2) { const l = side * (wallAt(i, side) + 0.44); posts.push([T.px[i] + T.nx[i] * l, T.py[i], T.pz[i] + T.nz[i] * l]); }
    const pgeo = new THREE.CylinderGeometry(0.045, 0.05, 3.2, 6); pgeo.translate(0, 0.8 + 1.6, 0);
    const im = new THREE.InstancedMesh(pgeo, new THREE.MeshStandardMaterial({ color: 0x5c6066, metalness: 0.7, roughness: 0.5 }), posts.length);
    const mtx = new THREE.Matrix4(); posts.forEach((p, k) => { mtx.makeTranslation(p[0], p[1], p[2]); im.setMatrixAt(k, mtx); });
    group.add(im);
  }
  // tyre stacks on the outside of the tight corners
  {
    const spots = [];
    for (const side of [-1, 1]) for (let i = 0; i < N; i += 1) { const outside = side < 0 ? T.k[i] > 1 / 34 : T.k[i] < -1 / 34; if (outside) spots.push([i, side]); }
    if (spots.length) {
      const tg = new THREE.TorusGeometry(0.32, 0.17, 6, 12).rotateX(Math.PI / 2);
      const im = new THREE.InstancedMesh(tg, new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.85 }), spots.length * 3);
      const mtx = new THREE.Matrix4(), cc = [new THREE.Color(0x151515), new THREE.Color(0xff2bd6).multiplyScalar(0.7), new THREE.Color(0x151515)];
      let n = 0;
      for (const [i, side] of spots) for (let h = 0; h < 3; h++) {
        const l = side * (wallAt(i, side) - 0.42);
        mtx.makeTranslation(T.px[i] + T.nx[i] * l, T.py[i] + 0.17 + h * 0.34, T.pz[i] + T.nz[i] * l); im.setMatrixAt(n, mtx); im.setColorAt(n, cc[h]); n++;
      }
      im.castShadow = true; group.add(im);
    }
  }

  // ---------- street lamps ----------
  {
    const spacing = 34;
    for (const side of [-1, 1]) {
      for (let s = side < 0 ? 0 : spacing / 2; s < T.total - 4; s += spacing) {
        const i = Math.round(s / T.ds) % N;
        if (Math.abs(i - T.startIdx) < 12) continue; // the gantry stands there
        const w = wallAt(i, side), l = side * (w + 0.75);
        const x = T.px[i] + T.nx[i] * l, z = T.pz[i] + T.nz[i] * l;
        // keep clear of other parts of the track
        let ok = true;
        for (let j = 0; j < N && ok; j += 2) { const along = Math.min(Math.abs(i - j), N - Math.abs(i - j)) * T.ds; if (along < 40) continue; if (Math.hypot(T.px[j] - x, T.pz[j] - z) < Math.max(T.wallL[j], T.wallR[j]) + 0.9) ok = false; }
        if (!ok) continue;
        const reach = Math.min(3.2, w - 1), hx = x - T.nx[i] * side * reach, hz = z - T.nz[i] * side * reach;
        const warm = Math.floor(s / 260) % 2 === 0;
        lamps.push({ x, z, hx, hz, y: T.py[i] + 8.6, rot: Math.atan2(-side * T.nx[i], -side * T.nz[i]), reach, col: warm ? [1.0, 0.62, 0.3] : [0.78, 0.88, 1.0] });
      }
    }
    const pole = new THREE.CylinderGeometry(0.1, 0.15, 8.7, 8); pole.translate(0, 4.35, 0);
    const arm = new THREE.BoxGeometry(0.1, 0.1, 1); arm.translate(0, 8.62, 0.5);
    const hous = new THREE.BoxGeometry(0.42, 0.16, 0.95); hous.translate(0, 8.62, 0);
    const lens = new THREE.PlaneGeometry(0.32, 0.8).rotateX(Math.PI / 2); lens.translate(0, 8.53, 0);
    const metal = new THREE.MeshStandardMaterial({ color: 0x3a3d44, metalness: 0.6, roughness: 0.45 });
    const imPole = new THREE.InstancedMesh(pole, metal, lamps.length), imArm = new THREE.InstancedMesh(arm, metal, lamps.length), imHous = new THREE.InstancedMesh(hous, metal, lamps.length);
    const imLens = new THREE.InstancedMesh(lens, new THREE.MeshBasicMaterial({ color: 0xffffff }), lamps.length);
    const coneG = new THREE.ConeGeometry(3.4, 8.4, 20, 1, true); coneG.translate(0, 8.45 - 4.2, 0);
    const coneMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff });
    coneMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vCH; varying float vCF;').replace('#include <project_vertex>', `#include <project_vertex>
        vCH = uv.y; vec3 nv = normalize(normalMatrix * mat3(instanceMatrix) * normal); vCF = abs(dot(nv, normalize(-mvPosition.xyz)));
        vCF *= smoothstep(9.0, 26.0, -mvPosition.z);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vCH; varying float vCF;').replace('#include <opaque_fragment>', `
        outgoingLight *= pow(vCH, 1.6) * vCF * vCF * 0.055;
        #include <opaque_fragment>`);
    };
    const imCone = new THREE.InstancedMesh(coneG, coneMat, lamps.length);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), col = new THREE.Color();
    lamps.forEach((L, k) => {
      q.setFromAxisAngle(up, L.rot);
      p.set(L.x, L.y - 8.6, L.z); mtx.compose(p, q, one); imPole.setMatrixAt(k, mtx);
      mtx.compose(p, q, new THREE.Vector3(1, 1, L.reach)); imArm.setMatrixAt(k, mtx);
      p.set(L.hx, L.y - 8.6, L.hz); mtx.compose(p, q, one); imHous.setMatrixAt(k, mtx); imLens.setMatrixAt(k, mtx); imCone.setMatrixAt(k, mtx);
      col.setRGB(L.col[0] * 5, L.col[1] * 5, L.col[2] * 5); imLens.setColorAt(k, col);
      col.setRGB(L.col[0], L.col[1], L.col[2]); imCone.setColorAt(k, col);
      pools.push({ x: L.hx, z: L.hz, r: 17, col: L.col, a: 0.62 });
      heads.push({ x: L.hx, z: L.hz, r: 1.3, col: L.col, a: 1 });
    });
    imPole.castShadow = true;
    group.add(imPole, imArm, imHous, imLens, imCone);
  }

  // ---------- buildings ----------
  const blds = [];  // {x, z, rot, w, d, h, style, lit, shops, wall:Color, shop:Color}
  const wallCols = [[0x6e6a66, 0], [0x8a8378, 0], [0x5a5f68, 0], [0x7c5446, 2], [0x684034, 2], [0x2b3440, 1], [0x1f2a33, 1], [0x9a948a, 0], [0x4c4a52, 0]];
  const shopCols = [0xffd2a0, 0xfff0d8, 0xff8ad8, 0x8ff3ff, 0xffe08a, 0xc8a0ff, 0xa0ffb4];
  const addBld = (x, z, rot, w, d, h, shops) => {
    const wc = wallCols[R() * wallCols.length | 0];
    const style = h > 45 && R() < 0.6 ? 1 : wc[1];
    blds.push({ x, z, rot, w, d, h, style, lit: 0.22 + R() * 0.38, shops, wall: new THREE.Color(wc[0]).multiplyScalar(0.42 + R() * 0.2), shop: new THREE.Color(shopCols[R() * shopCols.length | 0]) });
    return blds[blds.length - 1];
  };
  const front = [];
  // frontage: a continuous street wall along both sides, set back behind the pavement and facing the track
  for (const side of [-1, 1]) {
    let s = 0;
    while (s < T.total) {
      const w = 12 + R() * 16, i0 = Math.round(s / T.ds) % N, im = Math.round((s + w / 2) / T.ds) % N;
      let off = 0; for (let k = 0; k <= Math.round(w / T.ds); k++) { const j = (i0 + k) % N; off = Math.max(off, wallAt(j, side) + 0.86 + walkW(j, side)); }
      off += 0.6;
      const rot = Math.atan2(T.tx[im], T.tz[im]) - Math.PI / 2; // box x along the track
      let placed = false;
      for (const d of [14 + R() * 12, 10, 7]) {
        const l = side * (off + d / 2), x = T.px[im] + T.nx[im] * l, z = T.pz[im] + T.nz[im] * l;
        if (rectFree(x, z, rot, w, d)) {
          const tall = R() < 0.22, h = tall ? 30 + R() * 45 : 10 + R() * 16;
          const b = addBld(x, z, rot, w, d, h, true); b.face = side; b.im = im; b.off = off; front.push(b);
          rectMark(x, z, rot, w, d); placed = true; break;
        }
      }
      s += placed ? w + R() * 1.5 : 4;
    }
  }
  // blocks filling the rest of the city on a grid of streets
  for (let gx = -720; gx <= 720; gx += 34) for (let gz = -720; gz <= 720; gz += 34) {
    const x = cx + gx + (R() - 0.5) * 6, z = cz + gz + (R() - 0.5) * 6;
    const dc = Math.hypot(gx, gz); if (dc > 760) continue;
    for (const k of [1, 0.75, 0.5]) {
      const w = (16 + R() * 12) * k, d = (16 + R() * 12) * k;
      if (rectFree(x, z, 0, w, d)) {
        const tower = R() < 0.18 + dc / 2500;
        addBld(x, z, 0, w, d, tower ? 35 + R() * 70 : 9 + R() * 22, R() < 0.5); rectMark(x, z, 0, w, d); break;
      }
    }
  }
  const nearCount = blds.length;
  // skyline ring beyond the streets
  for (let k = 0; k < (hi ? 520 : 300); k++) {
    const a = R() * Math.PI * 2, r = 800 + Math.pow(R(), 0.7) * 1700, w = 22 + R() * 30, d = 22 + R() * 30;
    addBld(cx + Math.cos(a) * r, cz + Math.sin(a) * r, R() * 0.6, w, d, 30 + Math.pow(R(), 1.6) * 180 * (r < 1400 ? 1 : 1.3), false);
  }
  const bldMat = cityLit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.0, envMapIntensity: 0.4 }), U, { facade: true, key: 'bld' });
  bldMat.onBeforeCompile = ((prev) => (sh, r) => {
    prev(sh, r);
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
        attribute vec4 aB; attribute vec3 aShop; varying vec4 vB; varying vec3 vShop; varying vec3 vFP; varying vec3 vTU; varying vec3 vTN; varying vec2 vWD;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec3 bs = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vec3 lp = position * bs;
          vec3 t = abs(normal.x) > 0.5 ? vec3(0.0, 0.0, -sign(normal.x)) : vec3(sign(normal.z) + (abs(normal.y) > 0.5 ? 1.0 : 0.0), 0.0, 0.0);
          float hw = abs(dot(bs, t)) * 0.5;
          vFP = vec3(dot(lp, t) + hw, lp.y, normal.y);
          mat3 im3 = mat3(modelMatrix) * mat3(instanceMatrix);
          vTU = normalize(im3 * t); vTN = normalize(im3 * normal);
          vWD = vec2(hw * 2.0, bs.y);
          vB = aB; vShop = aShop; }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        uniform float uTime; varying vec4 vB; varying vec3 vShop; varying vec3 vFP; varying vec3 vTU; varying vec3 vTN; varying vec2 vWD;
        ${GLSL_HASH}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      {
        float seed = vB.x, style = vB.y, litF = vB.z, shops = vB.w;
        float roof = step(0.5, vFP.z);
        float u = vFP.x, y = vFP.y, H = vWD.y;
        float gf = 4.6;
        bool glassy = style > 0.5 && style < 1.5;
        float fl = style > 1.5 ? 3.3 : 3.6;
        float bayT = glassy ? 2.2 : 3.0 + fract(seed * 13.1) * 1.2;
        float bay = vWD.x / max(1.0, floor(vWD.x / bayT + 0.5));   // whole bays per face, clean corners
        vec2 c = vec2(u / bay, (y - gf) / fl);
        vec2 id = floor(c), f = fract(c);
        vec2 mg = glassy ? vec2(0.05, 0.1) : vec2(0.2 + fract(seed * 5.7) * 0.08, 0.24);
        vec2 fw = max(fwidth(c), vec2(1e-4));
        vec2 wm2 = clamp((0.5 - mg - abs(f - 0.5)) / fw + 0.5, 0.0, 1.0);
        float rowsOk = step(0.0, c.y) * step(y, H - 1.4) * (1.0 - roof);
        float win = wm2.x * wm2.y * rowsOk;
        float h1 = cHash(id + seed * 37.0), h2 = cHash(id.yx * 1.31 + seed * 11.0 + 3.1);
        // offices light up in groups along a floor, with a few odd windows on or off inside a group
        float hg = cHash(vec2(floor(id.x / 4.0), id.y) + seed * 5.3);
        float lit = step(hg, litF) * step(0.14, h1) + step(0.93, h1) * (1.0 - step(hg, litF));
        vec3 wc = h2 < 0.55 ? vec3(1.0, 0.70, 0.40) : h2 < 0.86 ? vec3(0.80, 0.88, 1.0) : h2 < 0.93 ? vec3(1.0, 0.45, 0.78) : vec3(0.35, 1.0, 0.85);
        float bri = 0.5 + 0.9 * fract(h1 * 7.31);
        // fake room behind the glass: trace the view ray into a box (back wall, side walls, floor, ceiling)
        vec3 Vw = normalize(cameraPosition - vCW);
        vec3 dd = -vec3(dot(Vw, vTU), Vw.y, dot(Vw, vTN)) / vec3(bay * (1.0 - 2.0 * mg.x), fl * (1.0 - 2.0 * mg.y), 4.5);
        vec2 p = clamp((f - mg) / (1.0 - 2.0 * mg), 0.0, 1.0);
        float tx = ((dd.x > 0.0 ? 1.0 : 0.0) - p.x) / (abs(dd.x) < 1e-4 ? 1e-4 : dd.x);
        float ty = ((dd.y > 0.0 ? 1.0 : 0.0) - p.y) / (abs(dd.y) < 1e-4 ? 1e-4 : dd.y);
        float tz = 1.0 / max(-dd.z, 1e-4);
        float sh2 = 1.0;
        if (tz <= tx && tz <= ty) { vec2 bp = p + dd.xy * tz; sh2 = 0.85 - 0.35 * step(bp.y, 0.32) * step(0.2, fract(bp.x * 1.7 + h2)); }
        else if (ty < tx) sh2 = dd.y > 0.0 ? 1.25 : 0.4;
        else sh2 = 0.62;
        sh2 = mix(sh2, 0.95, step(0.72, h2));      // some windows have curtains drawn
        vec3 room = wc * bri * sh2;
        // far away the windows shrink below a pixel: blend to their average instead of shimmering
        float far = smoothstep(0.3, 0.75, max(fw.x, fw.y));
        float area = (1.0 - 2.0 * mg.x) * (1.0 - 2.0 * mg.y);
        // far: whole office groups (4 bays) on or off, so a distant tower keeps its pattern instead of a flat glow
        float farLit = step(hg, litF) * 0.86 + 0.07;
        vec3 em = mix(win * lit * room, vec3(0.95, 0.72, 0.48) * area * farLit * 0.7 * rowsOk, far);
        float glass = mix(win, area * rowsOk, far);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.015, 0.02, 0.03), glass * 0.9);
        roughnessFactor = mix(roughnessFactor, 0.22, glass);
        // floor slabs: slightly lighter band under each row of windows
        diffuseColor.rgb *= 1.0 + 0.25 * (1.0 - glass) * step(0.88, fract(c.y)) * rowsOk;
        // ground floor: shop fronts (lit glass, dark fascia above) or a dim lobby
        if (y < gf && roof < 0.5) {
          float sc2 = u / 6.5, sid = floor(sc2), sf = fract(sc2);
          float sw = fwidth(sc2) + 1e-4;
          float glassS = clamp((0.44 - abs(sf - 0.5)) / sw, 0.0, 1.0) * smoothstep(0.25, 0.32, y) * (1.0 - smoothstep(3.25, 3.32, y));
          float on = shops > 0.5 ? step(0.28, cHash(vec2(sid, seed * 3.3))) : step(0.7, cHash(vec2(sid, seed * 3.3))) * 0.35;
          // mullions every ~1.6 m, a brighter band near the ceiling, darker displays low down
          float mu = fract(sf * 4.0); float mw = fwidth(sf * 4.0) + 1e-4;
          float mull = clamp((abs(mu - 0.5) - 0.46) / mw + 0.5, 0.0, 1.0);
          float inside = mix(0.45, 1.0, smoothstep(0.4, 2.4, y)) * (0.75 + 0.5 * cHash(vec2(floor(sf * 4.0) + sid * 4.0, seed * 1.9)));
          vec3 sc3 = vShop * (0.55 + 0.6 * cHash(vec2(sid * 1.7, seed))) * inside;
          glassS *= 1.0 - mull;
          em += glassS * on * sc3 * 0.62;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02), glassS);
          roughnessFactor = mix(roughnessFactor, 0.08, glassS);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.03, 0.035), step(3.4, y) * (1.0 - step(4.4, y)));
        }
        // roofs: dark membrane, a parapet line
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.05, 0.055), roof);
        // red aircraft lights at the top corners of tall towers
        totalEmissiveRadiance += em * 1.15;
      }`);
  })(bldMat.onBeforeCompile);
  const mkBuildings = (list, mat, shadow) => {
    const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0); g.deleteAttribute('uv');
    const im = new THREE.InstancedMesh(g, mat, list.length);
    const aB = new Float32Array(list.length * 4), aS = new Float32Array(list.length * 3);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3();
    list.forEach((b, k) => {
      q.setFromAxisAngle(up, b.rot); p.set(b.x, -0.1, b.z); s.set(b.w, b.h + 0.1, b.d); mtx.compose(p, q, s); im.setMatrixAt(k, mtx);
      im.setColorAt(k, b.wall);
      aB.set([R() * 97.0, b.style, b.lit, b.shops ? 1 : 0], k * 4); b.shop.toArray(aS, k * 3);
    });
    g.setAttribute('aB', new THREE.InstancedBufferAttribute(aB, 4)); g.setAttribute('aShop', new THREE.InstancedBufferAttribute(aS, 3));
    im.receiveShadow = true; im.castShadow = shadow;
    im.computeBoundingSphere();
    return im;
  };
  group.add(mkBuildings(blds.slice(0, nearCount), bldMat, false));
  group.add(mkBuildings(blds.slice(nearCount), bldMat, false));
  // red aircraft-warning lights on the tall towers
  {
    const towers = blds.filter(b => b.h > 55);
    const g = new THREE.SphereGeometry(0.6, 8, 6);
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.3, 0.2) });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = U.uTime;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; varying float vBlink;').replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec4 ip = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0); vBlink = step(0.55, fract(uTime * 0.6 + fract(ip.x * 0.013 + ip.z * 0.007))); }`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBlink;').replace('#include <opaque_fragment>', 'outgoingLight *= 0.08 + vBlink;\n#include <opaque_fragment>');
    };
    const im = new THREE.InstancedMesh(g, m, towers.length * 2), mtx = new THREE.Matrix4(); let n = 0;
    for (const b of towers) for (const sgn of [-1, 1]) {
      const ca = Math.cos(b.rot), sa = Math.sin(b.rot), u = sgn * (b.w / 2 - 0.8), v = sgn * (b.d / 2 - 0.8);
      const sz = Math.max(1, b.h / 60); mtx.makeScale(sz, sz, sz).setPosition(b.x + u * ca + v * sa, b.h + 0.5, b.z - u * sa + v * ca); im.setMatrixAt(n++, mtx);
    }
    group.add(im);
  }
  // neon outlines along some roof edges
  {
    const list = blds.slice(0, nearCount).filter(() => R() < 0.3);
    const g = new THREE.BoxGeometry(1, 0.22, 0.22);
    const im = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff }), list.length * 4);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
    let n = 0;
    for (const b of list) {
      c.set(NEON[R() * NEON.length | 0]).multiplyScalar(3.5);
      for (const [u, v, len, turn] of [[0, b.d / 2, b.w, 0], [0, -b.d / 2, b.w, 0], [b.w / 2, 0, b.d, 1], [-b.w / 2, 0, b.d, 1]]) {
        const ca = Math.cos(b.rot), sa = Math.sin(b.rot);
        q.setFromAxisAngle(up, b.rot + turn * Math.PI / 2); p.set(b.x + u * ca + v * sa, b.h + 0.1, b.z - u * sa + v * ca); s.set(len, 1, 1);
        mtx.compose(p, q, s); im.setMatrixAt(n, mtx); im.setColorAt(n, c); n++;
      }
    }
    im.count = n; group.add(im);
  }

  // ---------- neon signs (one merged mesh, one atlas) ----------
  {
    const atlas = signAtlas();
    const pos = [], uv = [], fl = [], idx = [];
    const backs = [];
    const quad = (cxw, cy, czw, ang, w, h, cell, flick) => {
      const ca = Math.cos(ang), sa = Math.sin(ang), o = pos.length / 3;
      for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
        pos.push(cxw + a * w * ca, cy + b * h, czw - a * w * sa);
        uv.push(cell[0] + (a + 0.5) * cell[2], cell[1] + (b + 0.5) * cell[3]);
        fl.push(flick);
      }
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    };
    let hk = 0, vk = 0;
    for (const b of front) {
      const ca = Math.cos(b.rot), sa = Math.sin(b.rot);
      // facade facing the track: local -z (side>0) or +z; signs sit just in front of it
      const fz = -b.face; // local z of the street face
      const faceAng = b.rot + (fz > 0 ? 0 : Math.PI);
      const nxw = fz * sa, nzw = fz * ca;              // world normal of the street face
      const at = (u, out) => [b.x + u * ca + (fz * b.d / 2 + fz * out) * sa, b.z - u * sa + (fz * b.d / 2 + fz * out) * ca];
      const flick = R() < 0.12 ? R() * 6.28 : -1;
      if (R() < 0.62) {
        const cell = atlas.cells.h[hk++ % atlas.cells.h.length];
        const w = Math.min(b.w * 0.8, 5 + R() * 5), h = w / 4, u = (R() - 0.5) * (b.w - w) * 0.8;
        const [x, z] = at(u, 0.12), y = 4.6 + 0.2 + h / 2 + R() * 1.2;
        quad(x, y, z, faceAng, w, h, cell, flick);
        const bk = new THREE.BoxGeometry(w * 1.02, h * 1.05, 0.1); bk.rotateY(faceAng); bk.translate(x - nxw * 0.07, y, z - nzw * 0.07); backs.push(bk);
        const col = new THREE.Color(NEON[(hk - 1) % NEON.length]);
        pools.push({ x: x + nxw * 4, z: z + nzw * 4, r: 7 + w * 0.6, col: col.toArray(), a: 0.4 });
        heads.push({ x: x + nxw * 0.5, z: z + nzw * 0.5, r: w * 0.45, col: col.toArray(), a: 0.75, rect: [w, 0.8, faceAng] });
      }
      if (R() < 0.42) {
        const cell = atlas.cells.v[vk++ % atlas.cells.v.length];
        const h = 4 + R() * 2.5, w = h / 4, u = (R() < 0.5 ? -1 : 1) * (b.w / 2 - 1.2), y = 5.6 + h / 2 + R() * 2;
        const [x, z] = at(u, 0.15 + w / 2 + 0.25);
        // double-sided blade sign, perpendicular to the facade so it reads along the street
        for (const sgn of [1, -1]) { const a = faceAng + sgn * Math.PI / 2; quad(x + Math.sin(a) * 0.05, y, z + Math.cos(a) * 0.05, a, w, h, cell, flick); }
        const bk = new THREE.BoxGeometry(0.08, h * 1.02, w * 1.02); bk.rotateY(faceAng); bk.translate(x, y, z); backs.push(bk);
        const br = new THREE.BoxGeometry(0.06, 0.06, w + 0.4); br.rotateY(faceAng); br.translate(x - nxw * 0.1, y + h / 2 - 0.2, z - nzw * 0.1); backs.push(br);
        const col = new THREE.Color(NEON[((vk - 1) * 3 + 1) % NEON.length]);
        pools.push({ x: x + nxw * 3, z: z + nzw * 3, r: 7, col: col.toArray(), a: 0.38 });
        heads.push({ x, z, r: 0.9, col: col.toArray(), a: 0.8 });
      }
      if (b.h > 30 && R() < 0.65) {
        const cell = atlas.cells.h[hk++ % atlas.cells.h.length];
        const w = Math.min(b.w * 0.9, 14), h = w / 4;
        const [x, z] = at(0, -1.0), y = b.h + h / 2 + 0.8;
        quad(x, y, z, faceAng, w, h, cell, -1);
        for (const sgn of [-0.35, 0.35]) { const leg = new THREE.BoxGeometry(0.15, 1.2, 0.15); leg.translate(x + sgn * w * ca, b.h + 0.6, z - sgn * w * sa); backs.push(leg); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aFl', new THREE.Float32BufferAttribute(fl, 1));
    g.setIndex(idx); g.computeBoundingSphere();
    const m = new THREE.MeshBasicMaterial({ map: atlas.tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: new THREE.Color(2.6, 2.6, 2.6) });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = U.uTime;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aFl; uniform float uTime; varying float vOn;').replace('#include <begin_vertex>', `#include <begin_vertex>
        vOn = 1.0;
        if (aFl >= 0.0) { float t = uTime * 1.3 + aFl; float fk = fract(sin(floor(t * 9.0) * 12.9898 + aFl) * 43758.55); vOn = fract(t * 0.21) < 0.16 ? step(0.45, fk) * 0.9 + 0.1 : 1.0; }`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vOn;').replace('#include <opaque_fragment>', 'outgoingLight *= vOn;\n#include <opaque_fragment>');
    };
    const signs = new THREE.Mesh(g, m); signs.renderOrder = 2; group.add(signs);
    if (backs.length) group.add(new THREE.Mesh(mergeGeometries(backs.map(b => b.index ? b.toNonIndexed() : b), false), new THREE.MeshStandardMaterial({ color: 0x14151a, metalness: 0.5, roughness: 0.5 })));
  }
  // shop light spilling onto the pavement and the track side
  for (const b of front) {
    const ca = Math.cos(b.rot), sa = Math.sin(b.rot), fz = -b.face, nxw = fz * sa, nzw = fz * ca;
    for (let u = -b.w / 2 + 3; u < b.w / 2 - 2; u += 6.5) {
      const x = b.x + u * ca + (fz * b.d / 2) * sa + nxw * 2.5, z = b.z - u * sa + (fz * b.d / 2) * ca + nzw * 2.5;
      pools.push({ x, z, r: 6.5, col: b.shop.toArray(), a: 0.3 });
    }
  }

  // ---------- start area: gantry with the lights, floodlight towers, a crowd behind the fences ----------
  const lampMats = [];
  const peopleList = [];
  const crowdU = { uTime: U.uTime };
  const cull = [];
  const addCull = (im, lim) => { im.computeBoundingSphere(); cull.push({ im, x: im.boundingSphere.center.x, z: im.boundingSphere.center.z, r: im.boundingSphere.radius, lim }); group.add(im); };
  {
    const i0 = T.startIdx;
    const sg = new THREE.Group(); group.add(sg);
    sg.position.set(T.px[i0], T.py[i0], T.pz[i0]); sg.rotation.y = Math.atan2(T.tx[i0], T.tz[i0]);
    const dark = new THREE.MeshStandardMaterial({ color: 0x23262d, roughness: 0.45, metalness: 0.6 });
    const wl = T.wallL[i0] + 0.7, wr = T.wallR[i0] + 0.7, span = wl + wr, mid = (wl - wr) / 2;
    for (const x of [wl, -wr]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.7, 7.4, 0.7), dark); p.position.set(x, 3.7, 0); p.castShadow = true; sg.add(p); }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.7, 1.4, 0.8), dark); beam.position.set(mid, 7.4, 0); sg.add(beam);
    const bt = bannerTex(T.def.name.toUpperCase(), '#0b0b12', '#ff3fd8');
    for (const zs of [-1, 1]) {
      const bn = new THREE.Mesh(new THREE.PlaneGeometry(span - 2, 1.15), new THREE.MeshBasicMaterial({ map: bt, color: new THREE.Color(2.2, 2.2, 2.2) }));
      bn.position.set(mid, 7.4, zs * 0.41); if (zs < 0) bn.rotation.y = Math.PI; sg.add(bn);
    }
    const ledBar = new THREE.Mesh(new THREE.BoxGeometry(span + 0.7, 0.08, 0.84), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 3.5, 4) })); ledBar.position.set(mid, 6.68, 0); sg.add(ledBar);
    for (let k = 0; k < 5; k++) {
      const m = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1010, emissiveIntensity: 0 });
      lampMats.push(m);
      for (const zs of [-1, 1]) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.28, 16), m); l.position.set(mid + (k - 2) * 0.9, 8.6, zs * 0.36); if (zs < 0) l.rotation.y = Math.PI; sg.add(l); }
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.75, 0.6), dark); pod.position.set(mid + (k - 2) * 0.9, 8.6, 0); sg.add(pod);
    }
    // floodlight towers on both sides of the grid
    for (const [along, side] of [[-34, -1], [-34, 1], [12, -1], [12, 1]]) {
      const i = (i0 + Math.round(along / T.ds) + N) % N, l = side * (wallAt(i, side) + 2.2);
      const x = T.px[i] + T.nx[i] * l, z = T.pz[i] + T.nz[i] * l;
      const tower = new THREE.Group(); tower.position.set(x, T.py[i], z); tower.rotation.y = Math.atan2(-side * T.nx[i], -side * T.nz[i]); group.add(tower);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 15, 8), dark); mast.position.y = 7.5; tower.add(mast);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.6, 0.35), dark); panel.position.set(0, 15, 0.3); panel.rotation.x = 0.5; tower.add(panel);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 1.4), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 3.4, 3.2) })); face.position.set(0, 14.92, 0.49); face.rotation.x = 0.5 - Math.PI / 2 + Math.PI / 2; face.rotateX(Math.PI * 0); tower.add(face);
      const tx2 = T.px[i] - T.nx[i] * side * 6, tz2 = T.pz[i] - T.nz[i] * side * 6;
      lamps.push({ x, z, hx: tx2, hz: tz2, y: T.py[i] + 15, col: [1, 0.97, 0.92], flood: true });
      pools.push({ x: tx2, z: tz2, r: 34, col: [1, 0.96, 0.9], a: 0.7 });
      heads.push({ x: (x + tx2) / 2, z: (z + tz2) / 2, r: 2.4, col: [1, 0.97, 0.92], a: 1 });
    }
    // spectators on the pavements along the grid, behind the fence
    const cr = rng(88);
    for (const side of [-1, 1]) for (let d = -70; d < 60; d += 0.8) {
      if (cr() < 0.35) continue;
      const i = (i0 + Math.round(d / T.ds) + N) % N, lat = side * (wallAt(i, side) + 1.3 + cr() * (walkW(i, side) - 0.6));
      const x = T.px[i] + T.nx[i] * lat, z = T.pz[i] + T.nz[i] * lat;
      peopleList.push([x, T.py[i] + 0.15, z, Math.atan2(-side * T.nx[i], -side * T.nz[i]) + (cr() - 0.5) * 0.9, 1]);
    }
    // and a few groups at the hairpins
    const corners = runs(T, i => Math.abs(T.k[i]) > 1 / 30).filter(([, n]) => n >= 6);
    for (const [from, n] of corners) {
      const apex = (from + (n >> 1)) % N, out = T.k[apex] > 0 ? -1 : 1;
      for (let k = 0; k < (hi ? 30 : 16); k++) {
        const i = (apex + Math.round((cr() - 0.5) * 30 / T.ds) + N) % N, lat = out * (wallAt(i, out) + 1.3 + cr() * (walkW(i, out) - 0.6));
        peopleList.push([T.px[i] + T.nx[i] * lat, T.py[i] + 0.15, T.pz[i] + T.nz[i] * lat, Math.atan2(-out * T.nx[i], -out * T.nz[i]) + (cr() - 0.5) * 0.9, 1]);
      }
    }
  }
  buildCrowd(group, peopleList, crowdU, addCull);

  // ---------- paint the light map and the reflection map ----------
  const toPx = (x, z, res) => [(x - lmOrg.x) / LMS * res, (z - lmOrg.y) / LMS * res];
  const rgba = (c, a) => `rgba(${Math.round(Math.min(1, c[0]) * 255)},${Math.round(Math.min(1, c[1]) * 255)},${Math.round(Math.min(1, c[2]) * 255)},${a})`;
  const LMR = hi ? 2048 : 1024, HMR = hi ? 1024 : 512;
  const lmTex = canvasTex(LMR, LMR, (g) => {
    g.fillStyle = 'rgb(6,6,10)'; g.fillRect(0, 0, LMR, LMR); // faint sky glow everywhere
    g.globalCompositeOperation = 'lighter';
    const k = LMR / LMS;
    for (const p of pools) {
      const [x, y] = toPx(p.x, p.z, LMR), r = p.r * k;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, rgba(p.col, p.a)); gr.addColorStop(0.3, rgba(p.col, p.a * 0.7)); gr.addColorStop(0.65, rgba(p.col, p.a * 0.25)); gr.addColorStop(1, rgba(p.col, 0));
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // the LED strips on the barriers wash the run-off in colour
    g.lineCap = 'round';
    for (const pts of lines) for (let n = 0; n < pts.length - 1; n++) {
      const [ax, ay] = toPx(pts[n][0], pts[n][1], LMR), [bx, by] = toPx(pts[n + 1][0], pts[n + 1][1], LMR), c = pts[n][2];
      g.strokeStyle = rgba([c.r, c.g, c.b], 0.08); g.lineWidth = 4 * k; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
      g.strokeStyle = rgba([c.r, c.g, c.b], 0.12); g.lineWidth = 1.4 * k; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
    }
  }, { repeat: false, srgb: false });
  lmTex.generateMipmaps = true; lmTex.minFilter = THREE.LinearMipmapLinearFilter; lmTex.anisotropy = 4;
  const hmTex = canvasTex(HMR, HMR, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, HMR, HMR);
    g.globalCompositeOperation = 'lighter';
    const k = HMR / LMS;
    for (const p of heads) {
      const [x, y] = toPx(p.x, p.z, HMR);
      if (p.rect) {
        g.save(); g.translate(x, y); g.rotate(-p.rect[2]); g.fillStyle = rgba(p.col, p.a * 0.8); g.fillRect(-p.rect[0] * k / 2, -p.rect[1] * k / 2, p.rect[0] * k, p.rect[1] * k); g.restore();
      } else {
        const r = Math.max(1.5, p.r * k);
        const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, rgba(p.col, p.a)); gr.addColorStop(0.5, rgba(p.col, p.a * 0.45)); gr.addColorStop(1, rgba(p.col, 0));
        g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    }
  }, { repeat: false, srgb: false });
  hmTex.generateMipmaps = true; hmTex.minFilter = THREE.LinearMipmapLinearFilter;
  U.tLM.value = lmTex; U.tHM.value = hmTex;
  disposables.push(lmTex, hmTex);

  // ---------- per frame ----------
  let t = 0, poolT = 0;
  const cand = lamps.map(L => ({ x: L.hx, z: L.hz, y: L.y - 0.2, col: new THREE.Color(L.col[0], L.col[1], L.col[2]), I: L.flood ? 2600 : 380, d: 0 }));
  const fwd = new THREE.Vector3();
  const world = {
    group, carEnv: { map: carEnvRT.texture, intensity: 1.7 }, sun, sunDir: moonDir, lampMats, seaMat: null,
    update(dt, focus, heading = 0) {
      t += dt; U.uTime.value = t;
      sun.position.copy(focus).addScaledVector(moonDir, 250); sun.target.position.copy(focus);
      // lamp light pool: the nearest few lamps become real lights (re-picked a few times a second)
      poolT -= dt;
      if (poolT <= 0) {
        poolT = 0.15;
        for (const c of cand) c.d = (c.x - focus.x) ** 2 + (c.z - focus.z) ** 2;
        const best = cand.slice().sort((a, b) => a.d - b.d).slice(0, POOL);
        best.forEach((c, k) => { const l = pool[k]; l.position.set(c.x, c.y, c.z); l.color.copy(c.col); l.intensity = c.I; l.distance = c.I > 1000 ? 70 : 32; });
      }
      // headlights
      fwd.set(Math.sin(heading), 0, Math.cos(heading));
      head.intensity = 360;
      head.position.set(focus.x + fwd.x * 2.1, focus.y + 0.75, focus.z + fwd.z * 2.1);
      head.target.position.set(focus.x + fwd.x * 24, focus.y - 0.2, focus.z + fwd.z * 24);
      for (const c of cull) c.im.visible = Math.hypot(c.x - focus.x, c.z - focus.z) - c.r < c.lim;
    },
    setLamps(n, green) {
      lampMats.forEach((m, k) => { m.emissive.setHex(green ? 0x20ff40 : 0xff1010); m.emissiveIntensity = green ? 6 : (k < n ? 7 : 0); });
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
