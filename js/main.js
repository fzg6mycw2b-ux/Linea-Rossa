import * as THREE from '../lib/build/three.module.min.js';
import { EffectComposer } from '../lib/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../lib/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../lib/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from '../lib/jsm/postprocessing/ShaderPass.js';
import { TRACKS, buildTrack, buildTerrain, terrainHeight, query } from './trackCore.js';
import { CARS, carById, peakPower } from './cars.js';
import { buildWorld, gridSlot } from './world.js';
import { buildCity } from './city.js';
import { buildCarModel } from './carModel.js';
import { buildRealModel, hasRealModel, preloadRealModels, prefetchRealModels, releaseRealModels, modelErrors } from './realModel.js';
import { FX, SmokePass } from './fx.js';
// The scene renders into a half-float target, which tops out at 65504. A mirror-like car panel catching a
// street lamp can go past that on iPhone GPUs: the pixel becomes infinite, bloom smears it into big black
// blocks. A ceiling well above anything visible (tone mapping turns ~16 into white) keeps every pixel finite.
THREE.ShaderChunk.opaque_fragment += '\ngl_FragColor.rgb = min( gl_FragColor.rgb, vec3( 30000.0 ) );';
import { AudioSys } from './audio.js';
import { MenuMusic } from './music.js';
import { Input } from './input.js';
import { RaceCar, collideCars } from './race.js';
import { AIDriver, buildRacingLine } from './ai.js';

{
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerpAngle = (a, b, t) => { let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + d * t; };
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

// ---------------- persistence ----------------
const store = {
  get(k, d) { try { const v = localStorage.getItem('lr_' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('lr_' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};
const S = Object.assign({
  car: 'giuliana', colors: {}, track: 'riviera', mode: 'race', opp: 5, laps: 3, diff: 1,
  tc: true, esc: true, steer: 0.6, helper: true, cam: 0, quality: 'max', gfx: 3, shakeAmt: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1, volume: 0.8, music: 0.6, units: 'kmh',
}, store.get('settings', {}));
// v2: phones used to default to the low-res path, which looks soft on 3x screens. Move saved settings to the sharp default once.
if (S.gfx !== 3) { S.gfx = 3; S.quality = 'max'; store.set('settings', S); }
const save = () => store.set('settings', S);
const fmt = t => { if (!isFinite(t) || t <= 0) return '–'; const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`; };
const speedVal = ms => S.units === 'mph' ? ms * 2.23694 : ms * 3.6;

// ---------------- renderer ----------------
const canvas = $('view');
// No powerPreference: on iPhone 'high-performance' has been reported to run WebGL far slower than the default
// (WebKit bug 276959), and a phone has one GPU anyway.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.15, 24000);
scene.add(camera);

// Final pass: tone mapping + sRGB (what OutputPass did) folded into the lens finish, so the frame is written
// once instead of twice. Each tap is tone-mapped before it is blended, exactly as when the two passes were separate.
const FinishMaterial = new THREE.RawShaderMaterial({
  name: 'Finish',
  uniforms: { tDiffuse: { value: null }, speed: { value: 0 }, time: { value: 0 }, res: { value: new THREE.Vector2(1, 1) }, hit: { value: 0 }, toneMappingExposure: { value: 1 } },
  defines: { ACES_FILMIC_TONE_MAPPING: '', SRGB_TRANSFER: '' },
  vertexShader: `precision highp float; uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix; attribute vec3 position; attribute vec2 uv; varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    precision highp float;
    uniform sampler2D tDiffuse; uniform float speed; uniform float time; uniform vec2 res; uniform float hit; varying vec2 vUv;
    #include <tonemapping_pars_fragment>
    #include <colorspace_pars_fragment>
    vec3 tap(vec2 uv){
      vec3 c = texture2D(tDiffuse, uv).rgb;
      #ifdef ACES_FILMIC_TONE_MAPPING
        c = ACESFilmicToneMapping(c);
      #endif
      #ifdef SRGB_TRANSFER
        c = sRGBTransferOETF(vec4(c, 1.0)).rgb;
      #endif
      return c;
    }
    void main(){
      vec2 uv = vUv; vec2 c = uv - 0.5; float r = length(c * vec2(res.x/res.y, 1.0)) * 0.85;
      vec3 col = tap(uv);
      float amt = speed * smoothstep(0.25, 0.85, r) * 0.05;
      if (amt > 0.0004) { vec3 acc = col; for (int i = 1; i < 7; i++) acc += tap(uv - c * amt * float(i) / 6.0); col = acc / 7.0; }
      float ca = (0.0004 + speed * 0.0012 + hit * 0.008) * smoothstep(0.35, 0.9, r);
      if (length(c) * ca * res.x > 0.25) { // under a quarter of a pixel apart the fringe is invisible: skip the two extra taps
        col.r = tap(uv + c * ca).r * 0.5 + col.r * 0.5; col.b = tap(uv - c * ca).b * 0.5 + col.b * 0.5;
      }
      col *= 1.0 - smoothstep(0.42, 1.0, r) * 0.42;
      float n = fract(sin(dot(uv * res + time * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (n - 0.5) * 0.008;
      gl_FragColor = vec4(col, 1.0);
    }`,
});
let composer, bloom, finish, smokePass, resScale = 1, bloomStrength = 0.38, bloomCap = 30000;
// Max = the phone's native pixels (up to 3x), Sharp = up to 2x, Fast = 1.25x. Adaptive resolution trims it if frames get slow.
const PR_CAP = { max: 3, high: 2, low: 1.25 };
function pixelRatio() { return Math.min(devicePixelRatio || 1, PR_CAP[S.quality] || 2) * resScale; }
function buildComposer(test = {}) {
  const hi = S.quality !== 'low' && !test.noMsaa;
  const pr = pixelRatio() * (test.scale || 1);
  renderer.setPixelRatio(pr);
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  // the depth texture lets the smoke pass hide puffs behind the scene
  const rt = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: hi ? 4 : 0, depthTexture: new THREE.DepthTexture(w * pr, h * pr) });
  if (composer) composer.dispose();
  composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pr); composer.setSize(w, h);
  composer.addPass(new RenderPass(scene, camera));
  if (!smokePass) smokePass = new SmokePass(() => cur && cur.fx, camera);
  composer.addPass(smokePass);
  bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), bloomStrength, 0.5, 0.92);
  // how bright a pixel may be when it feeds the glow (night tracks: lamp glints on paint glow like neon, not like flares)
  bloom.highPassUniforms.maxBright = { value: bloomCap };
  const hp = bloom.materialHighPassFilter;
  hp.fragmentShader = 'uniform float maxBright;\n' + hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );', 'vec4 texel = min( texture2D( tDiffuse, vUv ), vec4( maxBright ) );');
  hp.needsUpdate = true;
  composer.addPass(bloom);
  finish = new ShaderPass(FinishMaterial);
  finish.uniforms.res.value.set(w, h);
  finish.needsSwap = false; // it draws to the screen: swapping would only make the composer allocate a second full-size target
  composer.addPass(finish);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
buildComposer();
// adaptive resolution: drop render scale when frames get slow, creep back up when there is headroom
const perf = { acc: 0, n: 0, t: 0, fast: 0 };
function adaptResolution(ms) {
  if (warping || document.hidden || perf.testing) return;
  perf.acc += Math.min(ms, 100); perf.n++; perf.t += ms; // capped: a one-off stall (shaders compiling as a race loads) can't drag the average down alone
  if (perf.t < 2000) return;
  const avg = perf.acc / perf.n; perf.acc = perf.n = perf.t = 0; perf.last = avg;
  const prev = resScale;
  // down at once, up only after three fast windows in a row: stepping back and forth reallocates the render targets every 2 s
  if (avg > 21) { perf.fast = 0; resScale = Math.max(S.quality === 'max' ? 0.62 : 0.72, resScale - 0.07); }
  else if (avg < 13.5) { if (++perf.fast >= 3) { perf.fast = 0; resScale = Math.min(1, resScale + 0.05); } }
  else perf.fast = 0;
  if (resScale !== prev) { const pr = pixelRatio(); renderer.setPixelRatio(pr); composer.setPixelRatio(pr); composer.setSize(innerWidth, innerHeight); }
}
addEventListener('resize', () => {
  menuRects.age = 99;
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); composer.setSize(w, h);
  finish.uniforms.res.value.set(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  if (cur) cur.fx.setView(renderer, camera, scene);
});

// ---------------- systems ----------------
const audio = new AudioSys();
audio.volume = S.volume;
const music = new MenuMusic(audio); music.level = S.music;
// menu music plays while the menu is up and audio is unlocked (it needs a tap first on iPhone)
const menuMusic = () => { if (phase === 'menu' && audio.ctx && !document.hidden) music.start(); };
const input = new Input();
// iOS opens its text magnifier on a double tap (and double-tap-and-hold) whatever the CSS says; the only cure is to
// cancel the second touchstart of a quick pair on the same spot. That would also swallow the second tap's click,
// so a quick second tap on a menu button or toggle is clicked by hand. Sliders, scrolling and the in-race controls
// (pointer events, which still fire) are unaffected.
{
  let last = 0, lx = 0, ly = 0, held = null;
  document.addEventListener('touchstart', e => {
    const t = e.changedTouches[0], quick = e.timeStamp - last < 400 && Math.hypot(t.clientX - lx, t.clientY - ly) < 40;
    last = e.timeStamp; lx = t.clientX; ly = t.clientY;
    if (!quick || e.touches.length !== 1 || e.target.closest('input[type=range]')) return;
    e.preventDefault();
    held = { el: e.target.closest('button, label, a, input'), x: t.clientX, y: t.clientY };
  }, { passive: false });
  document.addEventListener('touchend', e => {
    if (!held) return;
    const t = e.changedTouches[0], h = held; held = null;
    if (h.el && Math.hypot(t.clientX - h.x, t.clientY - h.y) < 12) h.el.click();
  });
  for (const ev of ['dblclick', 'gesturestart', 'gesturechange']) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
}
input.bindTouch(document);
// Free look: drag open screen (not a button) to swing the camera round the car, pinch to zoom.
// In a race the swing eases back behind the car once you drive on (zoom stays); in the menu it stays put.
const look = { yaw: 0, pitch: 0, zoom: clamp(S.zoom || 1, 0.55, 2.4), mzoom: 1, idle: 99, pts: new Map(), pinch: 0 };
{
  const view = $('view');
  const spread = () => { const [a, b] = [...look.pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  view.addEventListener('pointerdown', e => {
    if (look.pts.size >= 2) return;
    look.pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); look.idle = 0;
    try { view.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
    look.pinch = look.pts.size === 2 ? spread() : 0;
  });
  view.addEventListener('pointermove', e => {
    const p = look.pts.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; look.idle = 0;
    if (look.pts.size === 2) { // pinch: fingers apart = closer
      const d = spread();
      if (look.pinch > 0 && d > 0) { const f = look.pinch / d; if (phase === 'menu') look.mzoom = clamp(look.mzoom * f, 0.6, 1.8); else look.zoom = clamp(look.zoom * f, 0.55, 2.4); }
      look.pinch = d; return;
    }
    const k = Math.PI / Math.max(320, innerWidth); // a full-width swipe is half a turn
    if (phase === 'menu') orbitA -= dx * k; else look.yaw -= dx * k; // the car follows the finger
    look.pitch = clamp(look.pitch + dy * k * 0.8, -0.3, 0.95);
  });
  const up = e => {
    if (!look.pts.delete(e.pointerId)) return;
    look.pinch = 0;
    if (!look.pts.size && S.zoom !== look.zoom) { S.zoom = look.zoom; save(); }
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) view.addEventListener(ev, up);
}

// ---------------- track loading ----------------
const trackCache = {};
function getTrack(id) {
  if (!trackCache[id]) {
    const def = TRACKS.find(t => t.id === id) || TRACKS[0];
    const T = buildTrack(def); const G = buildTerrain(T); const line = buildRacingLine(T);
    trackCache[id] = { def, T, G, line, mini: null };
  }
  return trackCache[id];
}
let cur = null;
function setLoading(on, msg, pct) {
  $('loading').classList.toggle('show', on);
  if (msg) $('load-msg').textContent = msg;
  if (pct !== undefined) $('load-bar').style.width = pct + '%';
}
async function loadTrack(id, force = false) {
  if (cur && cur.id === id && !force) return false;
  const def = TRACKS.find(t => t.id === id) || TRACKS[0];
  setLoading(true, `Building ${def.name}…`, 15); await nextFrame();
  if (cur) { cur.world.dispose(); cur.fx.dispose(); cur = null; }
  const tk = getTrack(def.id);
  setLoading(true, def.env.city ? 'Switching on the neon…' : 'Planting trees and painting kerbs…', 55); await nextFrame();
  const world = (def.env.city ? buildCity : buildWorld)(renderer, scene, tk.T, tk.G, S.quality);
  bloom.strength = bloomStrength = def.env.bloom || 0.38;
  bloom.highPassUniforms.maxBright.value = bloomCap = def.env.bloomCap || 30000;
  carShoulder.value = def.env.city ? 1 : 0;
  const fx = new FX(scene, S.quality);
  fx.smokeMat.uniforms.uLight.value = def.env.smokeLight || 1; // night: smoke lit by the street, not glowing white
  cur = { id: def.id, ...tk, world, fx };
  fx.setView(renderer, camera, scene);
  setLoading(true, 'Polishing the paint…', 90); await nextFrame();
  if (phase === 'menu') buildShowcase();
  await warmUp();
  setLoading(false);
  return true;
}
// Compile every shader the scene needs while the loading screen is up. A frame that meets a new material
// stops to compile it (an iPhone takes a few seconds for a whole track), so the first frames of a new
// track, and far buildings appearing mid-race, used to stutter. Hidden objects are shown for the warm-up.
let warming = false;
async function warmUp() {
  if (!cur) return;
  warming = true;
  const hidden = [];
  scene.traverse(o => { if (!o.visible && !o.isLight) { hidden.push(o); o.visible = true; } });
  const prev = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(composer.readBuffer); // the scene draws into the composer's target: compile for that target
    await Promise.race([renderer.compileAsync(scene, camera), new Promise(r => setTimeout(r, 12000))]);
  } catch (e) { console.warn(e); }
  renderer.setRenderTarget(prev);
  try { if (phase === 'menu') menuFrame(0); composer.render(0); smokePass.warm(renderer, composer.readBuffer); } catch (e) { console.warn(e); } // shadow-map and post programs come from one real frame
  for (const o of hidden) o.visible = false;
  warming = false;
}

// ---------------- game state ----------------
let phase = 'loading'; // menu | countdown | race | done
let paused = false;
let cars = [], player = null, ais = [];
let raceTime = 0, countdown = 0, lightsOn = 0, goDelay = 0;
let finishOrder = [], resultsShown = false, doneTimer = 0;
let ghost = null, ghostModel = null, ghostRec = null, ghostT = 0;
let drift = null;
let showcase = null;
const DIFF = [0.87, 0.945, 1.0];
const NAMES = ['Marco Ferrante', 'Lea Okafor', 'Sven Lindqvist', 'Ren Takeda', 'Camille Moreau', 'Diego Alvarez', 'Jonas Becker', 'Aiko Mori', 'Tom Harlow'];

// ---------------- showroom (menu) ----------------
// detailed model when the car has one (AI copies on Low quality keep the light built-in body)
function makeCar(spec, color, opts = {}) {
  const m = (hasRealModel(spec) && !(opts.lod === 'low' && S.quality === 'low')) ? buildRealModel(spec, color, opts) : buildCarModel(spec, color, opts);
  applyCarEnv(m.root);
  return m;
}
// A track may give cars their own reflections (the day tracks: see world.js carEnv); otherwise they use the scene's.
// Materials can be shared between cars and kept across tracks, so this sets or clears them every time.
// Night-city glare: the floodlight and lamp point lights, the player's headlight beam and the clear coat can push lit paint
// (white cars above all) to many times white, and bloom then smears it over half the screen. On tracks that ask for it the car
// materials roll their lit colour off softly above a knee (like a film shoulder, ceiling just under the bloom threshold) and limit the clear-coat highlight. Emissive lights
// (tail, head, brake lamps) are not touched. One shared uniform switches it, so cars carry no per-track shaders.
const carShoulder = { value: 0 };
const carShoulderP = { value: new THREE.Vector3(0.8, 2.0, 2.0) }; // knee, curve steepness (ceiling = knee + 1/steepness), clear-coat cap
function patchShoulder(m) {
  if (m.userData.shoulder) return;
  m.userData.shoulder = true;
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey;
  m.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    sh.uniforms.uShoulder = carShoulder; sh.uniforms.uShoulderP = carShoulderP;
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform float uShoulder;\nuniform vec3 uShoulderP;\nvoid main() {').replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      if (uShoulder > 0.5) {
        vec3 Lt = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular;
        float lum = max(max(Lt.r, Lt.g), Lt.b);
        if (lum > uShoulderP.x) { // soft ceiling a little above the bloom threshold: paint keeps real highlights but cannot flare
          float over = lum - uShoulderP.x, k = (uShoulderP.x + over / (1.0 + over * uShoulderP.y)) / lum;
          reflectedLight.directDiffuse *= k; reflectedLight.indirectDiffuse *= k; reflectedLight.directSpecular *= k; reflectedLight.indirectSpecular *= k;
        }
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect = min(clearcoatSpecularDirect, vec3(uShoulderP.z));
        #endif
      }`);
  };
  m.customProgramCacheKey = function () { return (key ? key.call(this) : '') + 'shoulder'; };
  m.needsUpdate = true;
}
function applyCarEnv(root) {
  const ce = cur && cur.world.carEnv;
  root.traverse(o => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || !m.isMeshStandardMaterial) continue;
      patchShoulder(m);
      if (m.userData.ownEnv === undefined) m.userData.ownEnv = m.envMap, m.userData.ownEnvI = m.envMapIntensity;
      if (m.userData.ownEnv) continue; // a material with its own map keeps it
      const map = ce ? ce.map : null;
      if (m.envMap !== map) { m.envMap = map; m.envMapIntensity = ce ? ce.intensity : m.userData.ownEnvI; m.needsUpdate = true; }
    }
  });
}
function colorFor(spec) { const i = S.colors[spec.id] ?? 0; return spec.colors[i % spec.colors.length][1]; }
function buildShowcase() {
  if (showcase) { scene.remove(showcase.root); showcase.dispose(); }
  const spec = carById(S.car);
  const m = makeCar(spec, colorFor(spec));
  const T = cur.T, slot = gridSlot(T, 0);
  m.root.position.set(slot.x, slot.y, slot.z); m.root.rotation.y = slot.heading;
  scene.add(m.root);
  showcase = m; showcase.spec = spec;
  cine.shot = null; cine.n = 0; // a new car: open on it
  if (audio.ctx) {
    if (menuVoice) menuVoice.dispose();
    menuVoice = audio.createVoice(spec, true);
    menuRev = 1.1;
  }
}
let menuVoice = null, menuRev = 0, menuRpm = 0, orbitA = 2.4;
const menuQ = {}, camQ = {};

// ---------------- session ----------------
function clearSession() {
  for (const c of cars) { scene.remove(c.model.root); c.model.dispose(); if (c.voice) c.voice.dispose(); }
  cars = []; ais = []; player = null;
  if (ghostModel) { scene.remove(ghostModel.root); ghostModel.dispose(); ghostModel = null; }
  if (cur) cur.fx.clearSkids();
}

// Opponents for a race. At most MAX_REAL different detailed models share the track (each holds its own textures, and
// phones run short of graphics memory); extra opponents reuse them in other colours.
const MAX_REAL = 4;
let field = null, fieldKey = '', rivals = null;
// rivals: one shuffle per visit to the menu, so picking another car or grid size keeps the same opponents (whose
// models are already downloading in the background) instead of drawing a new set.
function pickField(pspec, n) {
  if (!rivals) rivals = CARS.slice().sort(() => Math.random() - 0.5);
  const out = []; let real = pspec.glb ? 1 : 0;
  for (const c of rivals) { if (c.id === pspec.id) continue; if (out.length >= n) break; if (c.glb) { if (real >= MAX_REAL) continue; real++; } out.push(c); }
  for (let i = 0; out.length < n; i++) out.push(out[i]);
  return out;
}
const fieldSpecs = (pspec, f) => S.quality === 'low' ? [pspec] : [pspec, ...f]; // low quality races opponents on the simple body
// While the menu is up, download the next race's cars so Start has little left to do.
let prefetchTimer = 0;
function schedulePrefetch() {
  clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => {
    const pspec = carById(S.car);
    if (phase !== 'menu' || (pspec.glb && !hasRealModel(pspec) && !modelErrors[pspec.id])) return; // the menu car goes first
    prefetchRealModels(menuField(), c => phase === 'menu' && menuField().includes(c));
  }, 800);
}
const menuField = () => { const pspec = carById(S.car); return fieldSpecs(pspec, pickField(pspec, S.mode === 'race' ? S.opp : 0)); };
async function startSession(sameField = false) {
  const pspec = carById(S.car);
  const nOpp = S.mode === 'race' ? S.opp : 0;
  const key = pspec.id + ':' + nOpp;
  if (!sameField || !field || fieldKey !== key) { field = pickField(pspec, nOpp); fieldKey = key; }
  const keep = new Set([pspec.id, ...field.map(c => c.id)]);
  input.clear();
  // take the showcase and the grid out of the scene first, so no frame draws geometry that release is about to dispose
  if (showcase) { scene.remove(showcase.root); showcase.dispose(); showcase = null; }
  clearMenuGrid();
  releaseRealModels(keep);
  const need = fieldSpecs(pspec, field).filter(c => c.glb && !hasRealModel(c) && !modelErrors[c.id]);
  if (need.length) {
    setLoading(true, 'Bringing the cars to the grid…', 10); await nextFrame();
    await preloadRealModels([...new Set(need)], f => setLoading(true, 'Bringing the cars to the grid…', 10 + f * 85));
    setLoading(false);
  }
  perf.acc = perf.n = perf.t = 0; // judge the frame rate on the race, not the menu
  audio.init(); audio.setVolume(S.volume); music.stop(1.2);
  if (menuVoice) { menuVoice.dispose(); menuVoice = null; }
  if (showcase) { scene.remove(showcase.root); showcase.dispose(); showcase = null; }
  clearMenuGrid();
  clearSession();
  bestRec = store.get(`best_${cur.id}`, null); // kept in memory for the HUD instead of parsing storage every update
  const T = cur.T, G = cur.G;
  const slotP = S.mode === 'race' ? Math.min(nOpp, Math.ceil(nOpp * 0.6)) : 0;
  const names = NAMES.slice().sort(() => Math.random() - 0.5);
  let ai = 0; const firstColour = new Map();
  for (let slot = 0; slot <= nOpp; slot++) {
    const isP = slot === slotP;
    const spec = isP ? pspec : field[ai];
    const twins = isP ? 0 : field.slice(0, ai).filter(c => c === spec).length; // a repeated model gets the next colour along
    if (!isP && !twins) firstColour.set(spec, (Math.random() * spec.colors.length) | 0);
    const color = isP ? colorFor(spec) : spec.colors[(firstColour.get(spec) + twins) % spec.colors.length][1];
    const c = new RaceCar(spec, T, G, { player: isP, name: isP ? 'You' : names[ai % names.length], color });
    const g = gridSlot(T, slot);
    c.place(g.x, g.z, g.heading);
    c.lap = 0; c.sRel = (T.total + (g.i - T.startIdx) * T.ds) % T.total; c.progress = c.sRel - T.total; c.half = false;
    c.model = makeCar(spec, color, { lod: isP ? 'high' : 'low' });
    scene.add(c.model.root);
    c.voice = audio.createVoice(spec, isP);
    if (isP) {
      player = c;
      const a = c.veh.assists;
      a.tc = S.tc; a.esc = S.mode === 'drift' ? false : S.esc; a.autoGear = true; a.steer = S.steer;
    } else {
      const skill = DIFF[S.diff] * (0.985 + Math.random() * 0.03);
      const d = new AIDriver(c, T, cur.line, skill);
      c.veh.assists.tc = true; c.veh.assists.esc = true; c.veh.assists.steer = 0.6;
      c.ai = d; ais.push(d); ai++;
    }
    cars.push(c);
  }
  raceTime = 0; finishOrder = []; resultsShown = false; doneTimer = 0;
  countdown = 0; lightsOn = 0; goDelay = 0.6 + Math.random() * 0.9;
  phase = 'countdown'; voiceMaster = 0.3; rivalMaster = 0.12;
  drift = S.mode === 'drift' ? { points: 0, mult: 1, time: 0, calm: 0, active: false, total: 0, best: 0, chain: 0 } : null;
  // ghost
  ghost = S.mode === 'trial' ? store.get(`ghost_${cur.id}`, null) : null;
  if (ghost) {
    ghost.pts = new Float32Array(ghost.pts);
    ghostModel = makeCar(carById(ghost.car), 0, { ghost: true });
    ghostModel.root.visible = false; scene.add(ghostModel.root);
  }
  ghostRec = null; ghostT = -1;
  camState.init = false; look.yaw = look.pitch = 0;
  camera.clearViewOffset();
  showScreen('hud');
  $('drift-box').classList.toggle('show', !!drift);
  $('h-posof').style.display = $('h-pos').style.display = S.mode === 'race' ? '' : 'none';
  $('h-laplabel').textContent = 'Lap';
  $('lights').className = 'lights show';
  [...$('lights').children].forEach(i => i.classList.remove('on'));
  $('h-delta').textContent = '';
  renderAssists();
  audio.ambience(cur.id);
  buildMinimap();
  paused = false;
  // AI cars, smoke and skid materials compile now, not mid-race
  const slow = setTimeout(() => setLoading(true, 'Lighting up the grid…', 96), 150);
  await warmUp();
  clearTimeout(slow); setLoading(false);
}

function finishPlayerSession() {
  phase = 'done'; doneTimer = 0;
  if (player.voice) player.voice.update({ rpm: player.veh.rpm, throttle: 0, boost: 0, speed: player.veh.speed, slip: 0, surface: 0, dt: 0 });
}

// ---------------- simulation ----------------
const DT = 1 / 120;
let acc = 0;
const pIn = { throttle: 0, brake: 0, steer: 0, handbrake: false, analog: false, helper: false, drift: true };

function holdOnGrid(c, inp, dt) {
  const v = c.veh, s = c.spec;
  const thr = c.player ? inp.throttle : Math.min(inp.throttle, 0.16); // rivals just idle with a slight lift, not a scream (six engines in one place)
  const tgt = s.idle + thr * (s.redline * 0.78 - s.idle);
  v.rpm += (tgt - v.rpm) * Math.min(1, dt * (tgt > v.rpm ? 7 : 3.5));
  if (v.rpm > s.limiter) v.rpm = s.limiter - 400;
  v.throttle = thr; v.boost += (thr * 0.5 - v.boost) * dt * 2;
  v.lastThr = v.throttle;
}

// render interpolation: remember the state before each physics tick and draw between the last two
function savePrev(c) {
  const v = c.veh, p = c.prev || (c.prev = {});
  p.x = v.x; p.y = v.y; p.z = v.z; p.h = v.heading; p.pg = c.pitchG || 0; p.rg = c.rollG || 0; p.bp = v.pitch; p.br = v.roll;
}
function interp(c) {
  const v = c.veh, p = c.prev, r = c.rp || (c.rp = {});
  const k = p && Math.abs(p.x - v.x) + Math.abs(p.z - v.z) < 8 ? clamp(acc / DT, 0, 1) : 1; // snap after a reset/teleport
  const L = (a, b) => (p ? a + (b - a) * k : b);
  r.x = L(p?.x, v.x); r.y = L(p?.y, v.y); r.z = L(p?.z, v.z); r.h = p ? lerpAngle(p.h, v.heading, k) : v.heading;
  r.pg = L(p?.pg, c.pitchG || 0); r.rg = L(p?.rg, c.rollG || 0); r.bp = L(p?.bp, v.pitch); r.br = L(p?.br, v.roll);
  return r;
}
function simStep(dt) {
  const racing = phase === 'race' || phase === 'done';
  if (phase === 'race') raceTime += dt;
  for (const c of cars) {
    savePrev(c);
    let inp;
    if (c.player && !c.finished && !testAuto) inp = pIn;
    else if (c.ai) {
      const rub = player && S.mode === 'race' ? clamp(1 - (c.progress - player.progress) / 400 * 0.05, 0.95, 1.04) : 1;
      inp = c.ai.drive(dt, cars, rub);
    } else {
      if (!c.autopilot) c.autopilot = new AIDriver(c, cur.T, cur.line, 0.8);
      inp = c.autopilot.drive(dt, cars, 1);
    }
    if (!racing) { holdOnGrid(c, inp, dt); continue; }
    c.raceActive = true;
    c.lastIn = inp;
    c.step(dt, inp);
    if (c.ai && c.ai.stuck > 3.5) { c.resetToTrack(); breakTrails(c); c.ai.stuck = 0; }
    for (const e of c.events) handleEvent(c, e);
    c.events.length = 0;
    for (const e of c.veh.events) handleVehEvent(c, e);
    c.veh.events.length = 0;
  }
  if (racing) {
    for (const h of collideCars(cars)) {
      if (h.a.player || h.b.player) {
        audio.crash(Math.min(1.2, h.strength / 10));
        addTrauma(clamp(h.strength / 14, 0.12, 0.5)); // medium tier: contact
        if (drift && drift.active && h.strength > 3) loseDrift('Contact!');
      }
    }
  }
  if (drift && racing && !player.finished) driftStep(dt);
  if (ghost && racing && ghostT >= 0) ghostT += dt;
  if (S.mode === 'trial' && racing && ghostRec) recordGhost(dt);
}

function handleVehEvent(c, e) {
  if (!c.player) return;
  if (e.type === 'blowoff') audio.blowoff(e.amount);
  if (e.type === 'shift') { audio.shiftClunk(); if (e.dir > 0 && c.veh.throttle > 0.6) audio.pop(0.5); }
  if (e.type === 'flick') { // a drift swung to the other side: a little kick, and the chain pays
    addTrauma(0.09);
    if (drift && drift.active) {
      drift.chain++; drift.mult = Math.min(5, drift.mult + 1); drift.time = Math.max(drift.time, (drift.mult - 1) * 2.2);
      drift.points += 120 * drift.chain * drift.mult;
      showMsg('Flick', `link x${drift.chain}`, 0.9);
    }
  }
}

function handleEvent(c, e) {
  const T = cur.T;
  if (e.type === 'cross') {
    c.lapStart = raceTime;
    if (c.player) { if (S.mode === 'trial') startGhostLap(); }
  } else if (e.type === 'lap') {
    const lt = raceTime - c.lapStart;
    c.lapTimes.push(lt); c.lapStart = raceTime;
    const isBest = lt < c.bestLap; if (isBest) c.bestLap = lt;
    const done = c.lap - 1;
    if (c.player) {
      const key = `best_${cur.id}`;
      const rec = store.get(key, null);
      const isRecord = S.mode !== 'drift' && (!rec || lt < rec.time);
      if (isRecord) { bestRec = { time: lt, car: c.spec.id }; store.set(key, bestRec); }
      if (S.mode === 'trial') {
        finishGhostLap(lt);
        showMsg(fmt(lt), isRecord ? 'New track record' : isBest ? 'Personal best' : `Lap ${done}`, 2.6);
        audio.chime();
      } else if (S.mode === 'race' && done < S.laps) {
        showMsg(done === S.laps - 1 ? 'Final lap' : `Lap ${done + 1}`, `${fmt(lt)}${isBest && done > 1 ? ' · best lap' : ''}`, 2.4);
      } else if (S.mode === 'drift' && done < 2) showMsg('Final lap', `${Math.round(drift.total)} pts`, 2.2);
    }
    const target = S.mode === 'race' ? S.laps : S.mode === 'drift' ? 2 : Infinity;
    if (done >= target && !c.finished) {
      c.finished = true; c.finishTime = raceTime; finishOrder.push(c);
      if (c.player) {
        if (drift) bankDrift();
        const pos = S.mode === 'race' ? finishOrder.length : 1;
        showMsg(S.mode === 'race' ? (pos === 1 ? 'Victory!' : `Finished P${pos}`) : 'Finished', S.mode === 'drift' ? `${Math.round(drift.total).toLocaleString()} pts` : fmt(raceTime), 3.5);
        audio.chime();
        finishPlayerSession();
      }
    }
  } else if (e.type === 'hit') {
    if (c.player) {
      audio.crash(Math.min(1.3, e.strength / 12));
      addTrauma(clamp(e.strength / 10, 0.25, 0.9)); // large tier: wall
      if (drift && drift.active) loseDrift('Wall!');
    }
    if (dist2Cam(c) < 120 * 120) for (let k = 0; k < 14; k++) cur.fx.spark(e.x, c.veh.y + 0.5, e.z, (-e.nx + (Math.random() - 0.5)) * 6 + c.veh.vx * 0.5, 2 + Math.random() * 4, (-e.nz + (Math.random() - 0.5)) * 6 + c.veh.vz * 0.5);
  } else if (e.type === 'scrape' && c.player) {
    addTrauma(0.012);
    if (Math.random() < 0.15) { audio.crash(0.15, true); cur.fx.spark(c.veh.x, c.veh.y + 0.4, c.veh.z, c.veh.vx * 0.6, 2, c.veh.vz * 0.6); }
  }
}

// ---- drift scoring ----
function driftStep(dt) {
  const v = player.veh;
  const ang = Math.abs(v.slipAngle);
  if (ang > 0.2 && v.speed > 9 && player.offRoad < 2 && v.vLong > 2) {
    if (!drift.active) { drift.active = true; drift.time = 0; drift.points = 0; drift.mult = 1; }
    drift.time += dt; drift.calm = 0;
    drift.points += dt * Math.min(ang, 1.2) * 57.3 * v.speed * 0.32 * drift.mult;
    if (drift.time > drift.mult * 2.2 && drift.mult < 5) { drift.mult++; }
  } else if (drift.active) {
    drift.calm += dt;
    if (player.offRoad >= 2) loseDrift('Off track');
    else if (drift.calm > 0.7) bankDrift();
  }
}
function bankDrift() {
  if (!drift.active) return;
  const p = Math.round(drift.points);
  if (p > 50) { drift.total += p; drift.best = Math.max(drift.best, p); showMsg(`+${p.toLocaleString()}`, drift.mult > 1 ? `x${drift.mult} combo` : 'Nice drift', 1.4); }
  drift.active = false; drift.points = 0; drift.mult = 1; drift.chain = 0;
}
function loseDrift(why) {
  if (!drift.active) return;
  showMsg(why, 'Drift lost', 1.2);
  drift.active = false; drift.points = 0; drift.mult = 1; drift.chain = 0;
}

// ---- ghost ----
function startGhostLap() {
  ghostRec = { t: 0, pts: [], s: [] }; ghostT = 0;
}
function recordGhost(dt) {
  ghostRec.t += dt;
  const n = ghostRec.pts.length / 4;
  if (ghostRec.t >= n * 0.05) {
    const v = player.veh;
    ghostRec.pts.push(+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2), +v.heading.toFixed(3));
    ghostRec.s.push(Math.round(player.sRel));
  }
  if (ghostRec.pts.length > 4 * 20 * 400) ghostRec = null; // 400 s cap
}
function finishGhostLap(lt) {
  if (ghostRec && (!ghost || lt < ghost.time)) {
    ghost = { time: lt, car: player.spec.id, pts: new Float32Array(ghostRec.pts), s: ghostRec.s };
    store.set(`ghost_${cur.id}`, { time: lt, car: player.spec.id, pts: Array.from(ghostRec.pts), s: ghostRec.s });
    if (ghostModel) { scene.remove(ghostModel.root); ghostModel.dispose(); }
    ghostModel = makeCar(carById(ghost.car), 0, { ghost: true }); scene.add(ghostModel.root);
  }
  startGhostLap();
}
function ghostDelta() {
  if (!ghost || !ghost.s || ghostT < 0 || !player) return null;
  const s = player.sRel, arr = ghost.s;
  if (s < 30) return null;
  let lo = 0, hi = arr.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < s) lo = m + 1; else hi = m; }
  if (lo <= 0 || lo >= arr.length - 1) return null;
  const f = (s - arr[lo - 1]) / ((arr[lo] - arr[lo - 1]) || 1);
  const gt = (lo - 1 + f) * 0.05;
  return (raceTime - player.lapStart) - gt;
}

// ---------------- camera ----------------
const camState = { pos: new THREE.Vector3(), yaw: 0, roadW: 0, init: false, shake: 0, trauma: 0, st: 0, fov: 60, look: new THREE.Vector3() };
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
function addTrauma(a) { camState.trauma = Math.min(1, camState.trauma + a); }
function dist2Cam(c) { const dx = c.veh.x - camera.position.x, dz = c.veh.z - camera.position.z; return dx * dx + dz * dz; }

const UP = new THREE.Vector3(0, 1, 0);
// once you drive on and leave the screen alone, a swung camera drifts back behind the car
function freeLookEase(dt, spd) {
  look.idle += dt;
  look.yaw = Math.atan2(Math.sin(look.yaw), Math.cos(look.yaw));
  if (look.pts.size || look.idle < 1.2 || spd < 6) return;
  const t = 1 - Math.exp(-dt * 1.6);
  look.yaw -= look.yaw * t; look.pitch -= look.pitch * t;
  if (Math.abs(look.yaw) < 1e-3) look.yaw = 0; if (Math.abs(look.pitch) < 1e-3) look.pitch = 0;
}
// pull a camera position back inside the track walls (street circuit)
function keepInsideWalls(p, margin) {
  const q = query(cur.T, p.x, p.z, -1, menuQ), lim = (q.lat > 0 ? q.wallR : q.wallL) - margin;
  if (Math.abs(q.lat) > lim) { const d = (Math.abs(q.lat) - lim) * Math.sign(q.lat); p.x -= q.nx * d; p.z -= q.nz * d; }
}
function updateCamera(dt, c) {
  const v = c.veh, m = c.model;
  const spd = v.speed;
  let fov;
  // trauma decays in real time; shake = trauma^2 so light knocks barely move and big hits punch
  camState.trauma = Math.max(0, camState.trauma - dt * 1.4);
  camState.shake = camState.trauma * camState.trauma;
  camState.st += dt;
  if (S.cam <= 1) {
    const velYaw = spd > 4 && v.vLong > 0 ? Math.atan2(v.vx, v.vz) : v.heading;
    let target = lerpAngle(v.heading, velYaw, 0.5);
    // street circuit: lean the view toward where the road goes (a point 20-45 m down it), so a sideways drift never turns
    // the view away from the corner exit. Straight road: no change. Other tracks keep the plain chase view.
    if (cur.def.env.city && spd > 6 && v.vLong > 0) {
      const T = cur.T, q = query(T, v.x, v.z, c.camHint ?? -1, camQ);
      c.camHint = q.i;
      if (Math.abs(q.lat) < T.half + 3) {
        const j = (q.i + Math.round(clamp(14 + spd * 0.75, 20, 45) / T.ds)) % T.N;
        const roadYaw = Math.atan2(T.px[j] - v.x, T.pz[j] - v.z);
        camState.roadW += (0.4 - camState.roadW) * (1 - Math.exp(-dt * 2));       // fade the lean in, so it never snaps
        target = lerpAngle(target, roadYaw, camState.roadW);
      }
    } else camState.roadW *= Math.exp(-dt * 3);
    if (!camState.init) { camState.yaw = target; }
    camState.yaw = lerpAngle(camState.yaw, target, 1 - Math.exp(-dt * 5.5));
    const far = S.cam === 1;
    const port = portraitK() > 1 ? 1 : (innerHeight < 520 ? 0.9 : 0);   // tall screen or short landscape phone: aim lower so the car sits above the controls/dial
    const dist = ((far ? 8.8 : 6.1) + Math.min(spd, 80) * 0.018) * (1 + 0.12 * port);
    const h = (far ? 2.9 : 1.85) + Math.min(spd, 80) * 0.003;
    const R = c.rp || v;
    // free look: swing (yaw), tilt (pitch) and zoom on top of the chase position, measured round the car
    freeLookEase(dt, spd);
    const yaw = camState.yaw + look.yaw, rad = Math.hypot(h, dist) * look.zoom;
    const el = clamp(Math.atan2(h, dist) + look.pitch, 0.04, 1.35);
    const hd = rad * Math.cos(el);
    tmpV.set(R.x - Math.sin(yaw) * hd, R.y + rad * Math.sin(el), R.z - Math.cos(yaw) * hd);
    if (cur.def.env.city) keepInsideWalls(tmpV, 1.0); // street circuit: never behind the fence or inside a building
    const gy = Math.max(c.groundY, terrainHeight(cur.G, tmpV.x, tmpV.z)) + 0.7;
    if (tmpV.y < gy) tmpV.y = gy;
    if (!camState.init) camState.pos.copy(tmpV);
    camState.pos.lerp(tmpV, 1 - Math.exp(-dt * 14));
    camera.position.copy(camState.pos);
    // look ahead of the car when behind it; at the car itself once swung round it
    const ahead = (3.5 - 1.2 * port) * clamp(1 - (Math.abs(look.yaw) + Math.abs(look.pitch)) * 1.6, 0, 1);
    tmpV2.set(R.x + Math.sin(camState.yaw) * ahead, R.y + 0.95 - 0.55 * port, R.z + Math.cos(camState.yaw) * ahead);
    camera.lookAt(tmpV2);
    fov = 56 + clamp(spd * 0.24, 0, 24);
  } else {
    const hood = S.cam === 2;
    const d = m.dims;
    m.root.updateMatrixWorld(true);
    tmpV.set(0, hood ? d.height * 0.86 : 0.55, hood ? 0.2 : d.zf + 0.05);
    m.body.localToWorld(tmpV);
    tmpV2.set(0, hood ? d.height * 0.8 : 0.5, 40);
    m.body.localToWorld(tmpV2);
    camera.position.copy(tmpV);
    camera.lookAt(tmpV2);
    freeLookEase(dt, spd);
    if (look.yaw || look.pitch) { camera.rotateOnWorldAxis(UP, look.yaw); camera.rotateX(-look.pitch * 0.6); } // look round from the seat
    fov = 66 + clamp(spd * 0.16, 0, 18);
  }
  camState.init = true;
  // shake: impacts + kerbs + high speed buzz
  const curb = c.onCurb ? 0.25 : 0, off = c.offRoad >= 2 ? 0.35 * clamp(spd / 30, 0, 1) : 0;
  // summed sines at unrelated rates: a smooth rumble rather than per-frame static
  const k = (S.shakeAmt ?? 1) * (S.cam >= 2 ? 0.6 : 1), t = camState.st;
  const hit = camState.shake * 0.32 * k;
  const rumble = (curb * 0.035 + off * 0.045 + Math.max(0, spd - 55) * 0.0005) * k;
  if (hit + rumble > 0) {
    const fr = t * 31, fh = t * 7;
    camera.position.x += hit * Math.sin(fh * 1.7) + rumble * Math.sin(fr * 1.3 + 1);
    camera.position.y += hit * Math.sin(fh * 2.3 + 2) + rumble * Math.sin(fr * 1.9);
    camera.position.z += hit * 0.6 * Math.sin(fh * 1.1 + 4) + rumble * 0.5 * Math.sin(fr * 0.7 + 3);
    if (hit > 0) camera.rotateZ(0.05 * camState.shake * k * Math.sin(fh * 1.3));
  }
  camState.fov += (fov - camState.fov) * (1 - Math.exp(-dt * 4));
  applyFov();
}
// designed for landscape; on tall screens widen the vertical FOV so the horizontal view stays usable
function portraitK() { return clamp(0.95 / camera.aspect, 1, 1.9); }
function applyFov() {
  const eff = 2 * Math.atan(Math.tan(camState.fov * Math.PI / 360) * portraitK()) * 180 / Math.PI;
  if (Math.abs(camera.fov - eff) > 0.01) { camera.fov = eff; camera.updateProjectionMatrix(); if (cur) cur.fx.setView(renderer, camera, scene); }
}

// ---------------- visuals per frame ----------------
const brakeCol = [0.85, 0.85, 0.87];
function syncCar(c, dt) {
  const v = c.veh, m = c.model, r = interp(c);
  m.root.position.set(r.x, r.y, r.z);
  m.root.rotation.order = 'YXZ';
  m.root.rotation.set(-r.pg, r.h, r.rg);
  m.body.rotation.set(-r.bp, 0, r.br);
  if (m.setLod && c !== player) m.setLod(Math.hypot(r.x - camera.position.x, r.y - camera.position.y, r.z - camera.position.z));
  const tb = performance.now() / 1000, bz = v.speed * 1.9; // kerb/grass judder tied to road speed, not frame rate
  m.body.position.y = (c.onCurb ? Math.sin(tb * bz * 3.1) * 0.006 : 0) + (c.offRoad >= 2 ? (Math.sin(tb * 23 + c.veh.x) * 0.6 + Math.sin(tb * 37) * 0.4) * 0.01 * clamp(v.speed / 20, 0, 1) : 0);
  for (let i = 0; i < 4; i++) {
    const w = m.wheels[i], pw = v.wheels[i];
    if (w.front) w.steer.rotation.y = -v.steer;
    w.spin.rotation.x = pw.rot;
  }
  const inp = c.lastIn;
  const braking = !!inp && (v.gear === -1 ? inp.throttle > 0.1 : (inp.brake > 0.1 || inp.handbrake));
  m.setBrake(braking, v.gear === -1);
}

// a reset teleports the car: end all four wheel trails so no skid mark is drawn across the jump
function breakTrails(c) { for (let i = 0; i < 4; i++) cur.fx.skidBreak(c.name + i); }
function emitFx(c, dt) {
  const v = c.veh, fx = cur.fx;
  const near = dist2Cam(c) < 160 * 160;
  const sin = Math.sin(v.heading), cos = Math.cos(v.heading);
  for (let i = 0; i < 4; i++) {
    const w = v.wheels[i];
    const wx = v.x + sin * w.lz - cos * w.lx, wz = v.z + cos * w.lz + sin * w.lx;
    const key = c.name + i;
    const surf = c.surf[i];
    const onRoad = surf.type <= 1;
    const slip = w.slip;
    if (onRoad && slip > 0.28 && v.speed > 1.5) {
      fx.skid(key, wx, surf.h ?? v.y, wz, -cos, sin, 0.24, slip);
      if (near && Math.random() < dt * 60 * clamp(slip - 0.25, 0, 1) * (S.quality !== 'low' ? 0.9 : 0.45)) {
        const k = clamp(slip, 0, 1);
        fx.smoke(wx + (Math.random() - 0.5) * 0.3, (surf.h ?? v.y) + 0.25, wz + (Math.random() - 0.5) * 0.3, v.vx * 0.25 + (Math.random() - 0.5), 0.6 + Math.random() * 0.6, v.vz * 0.25 + (Math.random() - 0.5), { size: 0.9 + k * 0.6, grow: 4 + k * 5, alpha: 0.18 + k * 0.28, life: 1.6 + k * 1.6, color: brakeCol });
      }
    } else fx.skidBreak(key);
    if (!onRoad && v.speed > 4 && near && Math.random() < dt * 30 * clamp(v.speed / 30, 0, 1)) {
      const col = surf.type === 3 ? [0.72, 0.62, 0.45] : [0.55, 0.5, 0.36];
      fx.smoke(wx, (surf.h ?? v.y) + 0.2, wz, v.vx * 0.15 + (Math.random() - 0.5) * 2, 1 + Math.random(), v.vz * 0.15 + (Math.random() - 0.5) * 2, { size: 0.8, grow: 3.5, alpha: surf.type === 3 ? 0.4 : 0.22, life: 1.4, color: col });
    }
  }
}

// engine level: low while the cars sit on the grid (six engines at one spot add up), then swells back as the race starts
let voiceMaster = 0.3, rivalMaster = 0.12;
function updateVoices(dt) {
  const cd = phase === 'countdown', ek = 1 - Math.exp(-dt * (cd ? 6 : 1.6));
  voiceMaster += ((cd ? 0.3 : 1) - voiceMaster) * ek; rivalMaster += ((cd ? 0.12 : 1) - rivalMaster) * ek;
  const camYaw = Math.atan2(camera.getWorldDirection(tmpV).x, tmpV.z);
  for (const c of cars) {
    if (!c.voice) continue;
    const v = c.veh;
    const inp = c.lastIn || pIn;
    let slip = 0; for (const w of v.wheels) slip = Math.max(slip, w.slip);
    if (c.player) {
      c.voice.update({ rpm: v.rpm, throttle: phase === 'done' && c.finished ? Math.min(v.throttle, 0.3) : v.throttle, boost: v.boost, speed: v.speed, slip, surface: c.offRoad >= 2 ? c.surf[2].type : 0, onCurb: c.onCurb, dt, master: voiceMaster });
    } else {
      const dx = v.x - camera.position.x, dz = v.z - camera.position.z, d = Math.hypot(dx, dz);
      const ang = Math.atan2(dx, dz) - camYaw;
      const pan = -Math.sin(ang);
      // doppler from relative radial velocity
      const pv = player ? player.veh : { vx: 0, vz: 0 };
      const rel = d > 0.1 ? ((v.vx - pv.vx) * dx + (v.vz - pv.vz) * dz) / d : 0;
      const dop = clamp(343 / (343 + rel), 0.85, 1.15);
      c.voice.update({ rpm: v.rpm, throttle: v.throttle, boost: v.boost, speed: v.speed, slip, dist: d, pan, doppler: dop, dt, master: rivalMaster });
    }
  }
}

// ---------------- HUD ----------------
const tach = $('tach'), tctx = tach.getContext('2d');
// The dial's fixed parts are drawn once per car (and again once the fonts arrive), not 60 times a second.
let faceKey = '', faceCache = null;
function tachFace(s, maxR, a0, a1, ang) {
  const key = s.id + '|' + document.fonts.check('700 18px "Saira Condensed"') + document.fonts.check('600 12px "Saira"');
  if (key === faceKey) return faceCache;
  faceKey = key;
  const W = 300, cx = 150, cy = 150, R = 118;
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = W; return c; };
  const bottom = mk(), top = mk();
  let ctx = bottom.getContext('2d'); ctx.lineCap = 'round';
  const g = ctx.createRadialGradient(cx, cy, 20, cx, cy, R + 18);
  g.addColorStop(0, 'rgba(12,12,14,0.82)'); g.addColorStop(1, 'rgba(12,12,14,0.55)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R + 16, 0, 7); ctx.fill();
  ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(255,40,60,0.85)';
  ctx.beginPath(); ctx.arc(cx, cy, R - 4, ang(s.redline), ang(maxR)); ctx.stroke();
  ctx = top.getContext('2d'); ctx.lineCap = 'round';
  ctx.fillStyle = '#f3efe6'; ctx.font = '700 18px "Saira Condensed", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let r = 0; r <= maxR; r += 500) {
    const a = ang(r), major = r % 1000 === 0;
    ctx.strokeStyle = r >= s.redline ? '#ff3b4e' : 'rgba(243,239,230,0.85)'; ctx.lineWidth = major ? 3 : 1.5;
    const r0 = R - (major ? 22 : 15);
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); ctx.lineTo(cx + Math.cos(a) * (R - 9), cy + Math.sin(a) * (R - 9)); ctx.stroke();
    if (major) { ctx.fillStyle = r >= s.redline ? '#ff3b4e' : '#f3efe6'; ctx.fillText(String(r / 1000), cx + Math.cos(a) * (R - 36), cy + Math.sin(a) * (R - 36)); }
  }
  ctx.font = '600 12px "Saira", sans-serif'; ctx.fillStyle = '#857f75'; ctx.fillText('gear', cx + 78, cy + 100);
  ctx.fillText('rpm × 1000', cx - 64, cy + 96);
  return faceCache = { bottom, top };
}
function drawTach(v) {
  const s = v.spec, W = 300, cx = 150, cy = 150, R = 118;
  const ctx = tctx; ctx.clearRect(0, 0, W, W);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineCap = 'round'; // the dial was always drawn with these (they carried over from the tick loop)
  const maxR = Math.ceil(s.limiter / 1000) * 1000;
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
  const ang = r => a0 + (a1 - a0) * clamp(r / maxR, 0, 1);
  const face = tachFace(s, maxR, a0, a1, ang);
  ctx.drawImage(face.bottom, 0, 0); // backdrop and red zone
  // rpm fill
  const rr = clamp(v.rpm, 0, maxR);
  const grd = ctx.createLinearGradient(cx - R, 0, cx + R, 0); grd.addColorStop(0, 'rgba(243,239,230,0.15)'); grd.addColorStop(1, 'rgba(243,239,230,0.55)');
  ctx.strokeStyle = grd; ctx.lineWidth = 9; ctx.beginPath(); ctx.arc(cx, cy, R - 4, a0, ang(rr)); ctx.stroke();
  ctx.drawImage(face.top, 0, 0); // ticks, numbers and the fixed labels
  // needle
  const na = ang(rr);
  ctx.strokeStyle = '#ff3b4e'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx - Math.cos(na) * 14, cy - Math.sin(na) * 14); ctx.lineTo(cx + Math.cos(na) * (R - 12), cy + Math.sin(na) * (R - 12)); ctx.stroke();
  ctx.fillStyle = '#16171a'; ctx.beginPath(); ctx.arc(cx, cy, 44, 0, 7); ctx.fill();
  // speed + gear
  ctx.fillStyle = '#f3efe6'; ctx.font = '800 italic 50px "Saira Condensed", sans-serif';
  ctx.fillText(String(Math.round(speedVal(v.speed))), cx, cy - 2);
  ctx.font = '600 14px "Saira", sans-serif'; ctx.fillStyle = '#b9b2a6';
  ctx.fillText(S.units === 'mph' ? 'mph' : 'km/h', cx, cy + 30);
  const gear = v.gear === -1 ? 'R' : v.gear === 0 ? 'N' : String(v.gear);
  ctx.font = '800 italic 44px "Saira Condensed", sans-serif';
  ctx.fillStyle = v.rpm > s.redline * 0.95 ? '#ff3b4e' : '#f2c14e';
  ctx.fillText(gear, cx + 78, cy + 72);
  // shift lights
  const n = 9;
  for (let i = 0; i < n; i++) {
    const th = s.redline * (0.78 + i * 0.026);
    const on = v.rpm >= th;
    const a = -Math.PI / 2 + (i - (n - 1) / 2) * 0.13;
    ctx.fillStyle = on ? (i < 3 ? '#3ad07a' : i < 6 ? '#f2c14e' : '#ff3b4e') : 'rgba(255,255,255,0.08)';
    if (on && v.rpm >= s.redline * 0.985 && (performance.now() / 70 | 0) % 2) ctx.fillStyle = '#3ab0ff';
    ctx.beginPath(); ctx.arc(cx + Math.cos(a) * (R + 6), cy + Math.sin(a) * (R + 6), 5, 0, 7); ctx.fill();
  }
  // boost gauge for turbo cars
  if (s.turbo) {
    ctx.strokeStyle = 'rgba(255,255,255,0.1)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(cx, cy, 52, Math.PI * 0.8, Math.PI * 1.2); ctx.stroke();
    ctx.strokeStyle = '#3ab0ff'; ctx.beginPath(); ctx.arc(cx, cy, 52, Math.PI * 1.2 - 0.4 * Math.PI * clamp(v.boost, 0, 1), Math.PI * 1.2); ctx.stroke();
  }
}

const mini = $('minimap'), mctx = mini.getContext('2d');
function buildMinimap() {
  const T = cur.T;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < T.N; i++) { x0 = Math.min(x0, T.px[i]); x1 = Math.max(x1, T.px[i]); z0 = Math.min(z0, T.pz[i]); z1 = Math.max(z1, T.pz[i]); }
  const sc = 190 / Math.max(x1 - x0, z1 - z0);
  const ox = 110 - (x0 + x1) / 2 * sc, oz = 110 - (z0 + z1) / 2 * sc;
  const off = document.createElement('canvas'); off.width = off.height = 220;
  const g = off.getContext('2d');
  g.lineJoin = 'round';
  g.beginPath(); for (let i = 0; i <= T.N; i++) { const j = i % T.N; const x = T.px[j] * sc + ox, y = T.pz[j] * sc + oz; i ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 9; g.stroke();
  g.strokeStyle = 'rgba(243,239,230,0.9)'; g.lineWidth = 4; g.stroke();
  const s = T.startIdx; g.strokeStyle = '#ff3b4e'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(T.px[s] * sc + ox - T.nx[s] * 7, T.pz[s] * sc + oz - T.nz[s] * 7); g.lineTo(T.px[s] * sc + ox + T.nx[s] * 7, T.pz[s] * sc + oz + T.nz[s] * 7); g.stroke();
  cur.mini = { off, sc, ox, oz };
}
function drawMinimap() {
  const M = cur.mini; if (!M) return;
  mctx.clearRect(0, 0, 220, 220);
  mctx.drawImage(M.off, 0, 0);
  if (ghost && ghostModel && ghostModel.root.visible) { const p = ghostModel.root.position; mctx.fillStyle = 'rgba(127,212,255,0.9)'; mctx.beginPath(); mctx.arc(p.x * M.sc + M.ox, p.z * M.sc + M.oz, 4, 0, 7); mctx.fill(); }
  for (const c of cars) {
    if (c.player) continue;
    mctx.fillStyle = '#' + new THREE.Color(c.color).getHexString(); mctx.strokeStyle = '#111'; mctx.lineWidth = 1.5;
    mctx.beginPath(); mctx.arc(c.veh.x * M.sc + M.ox, c.veh.z * M.sc + M.oz, 4.5, 0, 7); mctx.fill(); mctx.stroke();
  }
  if (player) {
    const x = player.veh.x * M.sc + M.ox, y = player.veh.z * M.sc + M.oz, h = player.veh.heading;
    mctx.save(); mctx.translate(x, y); mctx.rotate(-h + Math.PI);
    mctx.fillStyle = '#ff3b4e'; mctx.strokeStyle = '#fff'; mctx.lineWidth = 1.5;
    mctx.beginPath(); mctx.moveTo(0, 8); mctx.lineTo(5.5, -6); mctx.lineTo(-5.5, -6); mctx.closePath(); mctx.fill(); mctx.stroke();
    mctx.restore();
  }
}

let msgTimer = 0;
function showMsg(text, sub = '', dur = 2) {
  const el = $('msg');
  el.textContent = text;
  if (sub) { const s = document.createElement('small'); s.textContent = sub; el.appendChild(s); }
  el.classList.add('show'); msgTimer = dur;
}
function standings() {
  const unfinished = cars.filter(c => !c.finished).sort((a, b) => b.progress - a.progress);
  return finishOrder.concat(unfinished);
}
function renderAssists() {
  if (!player) return;
  const a = player.veh.assists;
  $('assist-row').innerHTML = `<span class="${a.tc ? '' : 'off'}" id="as-tc">TC${a.tc ? '' : ' off'}</span><span id="as-esc">ESC${a.esc ? '' : ' off'}</span><span>${a.autoGear ? 'Auto' : 'Manual'}</span>`;
}
let hudT = 0, bestRec = null;
function updateHud(dt) {
  if (!player) return;
  hudT += dt;
  const v = player.veh;
  drawTach(v);
  drawMinimap();
  if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0) $('msg').classList.remove('show'); }
  if (hudT < 0.08) return; hudT = 0;
  const a = $('as-tc'), e = $('as-esc');
  if (a) a.classList.toggle('on', (v.tcActive || 0) > 0.05);
  if (e) e.classList.toggle('on', (v.escActive || 0) > 0.05);
  const st = standings();
  const pos = st.indexOf(player) + 1;
  $('h-pos').textContent = pos; $('h-posof').textContent = '/' + cars.length;
  const total = S.mode === 'race' ? S.laps : S.mode === 'drift' ? 2 : 0;
  const lapN = clamp(player.lap, 1, total || 999);
  $('h-lap').textContent = total ? `${lapN}/${total}` : String(Math.max(1, player.lap));
  const curT = player.lap >= 1 && !player.finished && player.lapStart !== undefined && phase !== 'countdown' ? raceTime - player.lapStart : 0;
  $('h-time').textContent = player.lap >= 1 ? fmt(curT) : '0:00.000';
  $('h-last').textContent = fmt(player.lapTimes[player.lapTimes.length - 1]);
  const rec = bestRec;
  $('h-best').textContent = fmt(Math.min(player.bestLap, rec ? rec.time : Infinity));
  if (S.mode === 'trial') {
    const d = ghostDelta();
    const el = $('h-delta');
    if (d === null) { el.textContent = ''; el.className = 'delta'; }
    else { el.textContent = (d < 0 ? '−' : '+') + Math.abs(d).toFixed(2); el.className = 'delta ' + (d < 0 ? 'ahead' : 'behind'); }
  }
  if (drift) {
    $('drift-score').textContent = Math.round(drift.points).toLocaleString();
    $('drift-combo').textContent = drift.active && drift.mult > 1 ? `x${drift.mult}` : '';
    $('drift-total').textContent = `Total ${Math.round(drift.total).toLocaleString()}`;
  }
  if (player.wrongWay > 90 && phase === 'race') showMsg('Wrong way', 'Turn around', 0.3);
}

// ---------------- results ----------------
function showResults() {
  resultsShown = true; input.clear();
  const st = standings();
  const T = $('r-table');
  if (S.mode === 'race') {
    const pos = st.indexOf(player) + 1;
    $('r-title').textContent = pos === 1 ? 'Victory' : `You finished P${pos}`;
    $('r-sub').textContent = `${cur.def.name} · ${S.laps} laps · ${['Easy', 'Pro', 'Legend'][S.diff]}`;
    const leader = st[0];
    const finishD = S.laps * cur.T.total, ref = leader.finished ? finishD : leader.progress; // the finish line, not a leader who keeps driving on autopilot
    T.innerHTML = '<tr><th>#</th><th>Driver</th><th class="t">Time</th><th class="t">Best lap</th></tr>' + st.map((c, i) => {
      let time;
      if (c.finished) time = i === 0 ? fmt(c.finishTime) : '+' + (c.finishTime - leader.finishTime).toFixed(3);
      else { const gap = (ref - c.progress) / Math.max(20, c.veh.speed || 40); time = c.progress < ref - cur.T.total ? '+1 lap' : '+' + (gap + (raceTime - (leader.finishTime || raceTime))).toFixed(1) + 's'; }
      return `<tr class="${c.player ? 'me' : ''}"><td class="n">${i + 1}</td><td>${esc(c.name)}<small>${esc(c.spec.make + ' ' + c.spec.model)}</small></td><td class="t">${time}</td><td class="t">${fmt(c.bestLap)}</td></tr>`;
    }).join('');
  } else if (S.mode === 'drift') {
    $('r-title').textContent = `${Math.round(drift.total).toLocaleString()} points`;
    const key = `drift_${cur.id}`; const best = store.get(key, 0);
    const rec = drift.total > best; if (rec) store.set(key, Math.round(drift.total));
    $('r-sub').textContent = rec ? 'New drift record on this track' : `Track record ${best.toLocaleString()} pts`;
    T.innerHTML = `<tr><td>Best single drift</td><td class="t">${Math.round(drift.best).toLocaleString()}</td></tr><tr><td>Total time</td><td class="t">${fmt(raceTime)}</td></tr><tr><td>Car</td><td class="t">${esc(player.spec.make + ' ' + player.spec.model)}</td></tr>`;
  }
  showScreen('results');
}
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// ---------------- screens ----------------
function showScreen(id) {
  const base = phase === 'menu' ? 'menu' : 'hud';
  const vis = new Set([id]);
  if (id !== 'menu' && id !== 'hud') vis.add(base);
  for (const sc of ['menu', 'hud', 'pause', 'results', 'settings', 'help']) $(sc).classList.toggle('show', vis.has(sc));
  $('touch').classList.toggle('show', id === 'hud');
  topScreen = id;
}
let topScreen = 'loading';
let settingsReturn = 'menu';

function setPaused(p) {
  if (phase === 'menu' || phase === 'loading') return;
  paused = p;
  if (p) { input.clear(); audio.suspend(); showScreen('pause'); }
  else { audio.resume(); showScreen('hud'); acc = 0; }
}

async function goMenu() {
  clearSession();
  audio.stopAmbience();
  phase = 'menu'; paused = false; rivals = null; look.yaw = look.pitch = 0;
  if (!await loadTrack(S.track)) buildShowcase();
  renderMenu();
  showScreen('menu');
  menuMusic();
}

// ---------------- menu UI ----------------
function renderMenu() {
  menuRects.age = 99; // the panels may have changed size
  const spec = carById(S.car);
  $('car-make').textContent = spec.make;
  $('car-model').textContent = spec.model;
  $('car-tag').textContent = spec.tag;
  $('car-blurb').textContent = spec.blurb;
  const cr = $('car-credit'), cd = spec.credit;
  const fetching = spec.glb && !hasRealModel(spec) && !modelErrors[spec.id];
  cr.hidden = !(cd && hasRealModel(spec)) && !(spec.glb && modelErrors[spec.id]) && !fetching;
  if (fetching) cr.textContent = 'Loading the detailed 3D model…';
  else if (spec.glb && modelErrors[spec.id] && !hasRealModel(spec)) cr.textContent = 'Detailed 3D model unavailable on this device (' + modelErrors[spec.id] + '), so the simple body is used.';
  else  if (!cr.hidden) cr.innerHTML = `3D model: <a href="${esc(cd.url)}" target="_blank" rel="noopener">“${esc(cd.title)}”</a> by ${esc(cd.author)}, <a href="${esc(cd.licenseUrl)}" target="_blank" rel="noopener">${esc(cd.license)}</a>. Optimised and recoloured for this game.`;
  const kw = peakPower(spec), hp = Math.round(kw * 1.341);
  const maxTq = Math.max(...spec.torque.map(t => t[1]));
  const stats = [
    ['Power', hp / 650, `${hp} hp`],
    ['Torque', maxTq / 650, `${maxTq} Nm`],
    ['Weight', 1 - (spec.mass - 900) / 1100, `${spec.mass} kg`],
    ['Grip', (spec.mu - 0.95) / 0.32 + spec.downforce * 0.6, spec.drive + (spec.drive === 'RWD' ? ' · rear drive' : ' · all-wheel')],
  ];
  $('car-stats').innerHTML = stats.map(([k, f, val]) => `<span class="k">${k}</span><span class="bar"><i style="width:${Math.round(clamp(f, 0.06, 1) * 100)}%"></i></span><span class="v">${val}</span>`).join('');
  const ci = S.colors[spec.id] ?? 0;
  $('swatches').innerHTML = spec.colors.map((c, i) => `<button class="${i === ci ? 'on' : ''}" data-ci="${i}" style="background:#${c[1].toString(16).padStart(6, '0')}" aria-label="${esc(c[0])}"></button>`).join('');
  $('color-name').textContent = spec.colors[ci % spec.colors.length][0];
  for (const b of $('mode-seg').children) b.classList.toggle('on', b.dataset.mode === S.mode);
  for (const b of $('diff-seg').children) b.classList.toggle('on', +b.dataset.diff === S.diff);
  $('race-opts').style.display = S.mode === 'race' ? '' : 'none';
  $('mode-hint').textContent = { race: 'Grid start against AI drivers. Beat them to the flag.', trial: 'Just you, the clock and a ghost of your best lap.', drift: 'Two laps. Hold long, fast slides for combo multipliers. Stability control is off.' }[S.mode];
  $('opt-opp').textContent = S.opp; $('opt-laps').textContent = S.laps;
  $('track-list').innerHTML = TRACKS.map(t => {
    const rec = store.get(`best_${t.id}`, null), dr = store.get(`drift_${t.id}`, 0);
    const recTxt = S.mode === 'drift' ? (dr ? `Record ${dr.toLocaleString()} pts` : '') : rec ? `Record ${fmt(rec.time)} · ${esc(carById(rec.car).model)}` : '';
    return `<button class="track-card ${t.id === S.track ? 'on' : ''}" data-track="${t.id}"><b>${esc(t.name)}</b><span>${esc(t.blurb)}</span>${recTxt ? `<em>${recTxt}</em>` : ''}</button>`;
  }).join('');
  schedulePrefetch();
}

function changeCar(d) {
  const i = CARS.findIndex(c => c.id === S.car);
  const spec = CARS[(i + d + CARS.length) % CARS.length];
  S.car = spec.id; save();
  audio.init(); audio.click();
  buildShowcase(); renderMenu(); // simple body straight away, swapped for the detailed one when it arrives
  if (spec.glb && !hasRealModel(spec) && !modelErrors[spec.id]) preloadRealModels([spec]).then(() => {
    if (S.car !== spec.id || phase !== 'menu') return;
    releaseRealModels(new Set(menuField().map(c => c.id))); // keeps this car and the rivals already prepared
    buildShowcase(); renderMenu();
  });
}
$('car-prev').onclick = () => changeCar(-1);
$('car-next').onclick = () => changeCar(1);
$('swatches').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const spec = carById(S.car); S.colors[spec.id] = +b.dataset.ci; save();
  if (showcase) showcase.setColor(colorFor(spec));
  audio.init(); audio.click(); renderMenu();
};
$('mode-seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.mode = b.dataset.mode; save(); audio.init(); audio.click(); renderMenu(); };
$('diff-seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.diff = +b.dataset.diff; save(); audio.click(); renderMenu(); };
document.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
  const k = b.dataset.step, d = +b.dataset.d;
  if (k === 'opp') S.opp = clamp(S.opp + d, 1, 7); else S.laps = clamp(S.laps + d, 1, 10);
  save(); audio.init(); audio.click(); renderMenu();
});
$('track-list').onclick = async e => {
  const b = e.target.closest('[data-track]'); if (!b || b.dataset.track === S.track) return;
  S.track = b.dataset.track; save(); audio.init(); audio.click();
  if (showcase) { scene.remove(showcase.root); showcase.dispose(); showcase = null; }
  await loadTrack(S.track); renderMenu();
};
$('btn-start').onclick = async () => { audio.init(); await loadTrack(S.track); await startSession(); };
$('btn-settings').onclick = () => { settingsReturn = 'menu'; openSettings(); };
$('btn-help').onclick = () => showScreen('help');
$('h-done').onclick = () => showScreen(phase === 'menu' ? 'menu' : 'pause');
$('p-resume').onclick = () => setPaused(false);
$('p-restart').onclick = () => { audio.resume(); startSession(true); };
$('p-settings').onclick = () => { settingsReturn = 'pause'; openSettings(); };
$('p-quit').onclick = () => { audio.resume(); goMenu(); };
$('r-again').onclick = () => startSession(true);
$('r-menu').onclick = () => goMenu();
$('tc-pause').onclick = () => setPaused(true);
document.addEventListener('visibilitychange', () => { if (document.hidden) music.stop(0.3); else { menuMusic(); syncSoundBtn(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && (phase === 'race' || phase === 'countdown') && !paused) setPaused(true); }); // switching apps pauses the race

// settings modal
// On-device speed test: times the current view under a few switches (GPU work is forced to finish each frame),
// so we can see what is actually slow on this phone. Everything is put back afterwards.
async function speedTest() {
  const out = $('perf-out'), btn = $('s-perf');
  btn.disabled = true; perf.testing = true; out.textContent = 'Testing… keep the phone still (about 20 s)';
  await new Promise(r => setTimeout(r, 60));
  const gl = renderer.getContext(), px = new Uint8Array(4);
  const sun = []; scene.traverse(o => { if (o.isDirectionalLight && o.castShadow) sun.push(o); });
  const time = (fn, n = 24) => { fn(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const ts = [];
    for (let i = 0; i < n; i++) { const t0 = performance.now(); fn(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ts.push(performance.now() - t0); }
    ts.sort((a, b) => a - b); return ts[n >> 1]; };
  const full = () => composer.render(1 / 60);
  const rows = [];
  const add = (name, ms) => { rows.push(`${name.padEnd(22)} ${ms.toFixed(1).padStart(6)} ms  ${(1000 / ms).toFixed(0).padStart(4)} fps`); out.textContent = rows.join('\n') + '\n…'; };
  const pause = () => new Promise(r => setTimeout(r, 30));
  try {
    add('Everything (now)', time(full)); await pause();
    bloom.enabled = false; add('Without bloom', time(full)); bloom.enabled = true; await pause();
    finish.enabled = false; add('Without lens finish', time(full)); finish.enabled = true; await pause();
    renderer.shadowMap.autoUpdate = false; add('Without shadow pass', time(full)); renderer.shadowMap.autoUpdate = true; await pause();
    add('Scene only (no post)', time(() => { renderer.setRenderTarget(null); renderer.render(scene, camera); })); await pause();
    buildComposer({ noMsaa: true }); add('Without MSAA', time(full)); await pause();
    buildComposer({ scale: 0.5 }); add('Half resolution', time(full)); await pause();
    const cpu = []; for (let i = 0; i < 20; i++) { const t0 = performance.now(); scene.updateMatrixWorld(); cpu.push(performance.now() - t0); }
    cpu.sort((a, b) => a - b); rows.push(`Scene update (CPU)     ${cpu[10].toFixed(2).padStart(6)} ms`);
  } finally {
    buildComposer(); bloom.enabled = true; finish.enabled = true; renderer.shadowMap.autoUpdate = true;
    if (cur) cur.fx.setView(renderer, camera, scene);
    btn.disabled = false; perf.testing = false; perf.acc = perf.n = perf.t = 0;
  }
  rows.unshift(`${navigator.userAgent.match(/OS [\d_]+|Android [\d.]+|Mac OS X [\d_]+/)?.[0] || ''} · ${pixelRatio().toFixed(2)}x · ${innerWidth}×${innerHeight} · ${S.quality}`);
  out.textContent = rows.join('\n') + '\n\nScreenshot this and send it to Claude.';
}

function openSettings() {
  $('s-tc').checked = S.tc; $('s-esc').checked = S.esc; $('s-helper').checked = S.helper;
  $('s-steer').value = S.steer; $('s-steer-o').textContent = Math.round(S.steer * 100) + '%';
  $('s-vol').value = S.volume; $('s-vol-o').textContent = Math.round(S.volume * 100) + '%';
  $('s-music-st').textContent = music.status();
  $('s-music').value = S.music; $('s-music-o').textContent = Math.round(S.music * 100) + '%';
  for (const b of $('cam-seg').children) b.classList.toggle('on', +b.dataset.cam === S.cam);
  for (const b of $('q-seg').children) b.classList.toggle('on', b.dataset.q === S.quality);
  $('q-info').textContent = `Rendering at ${pixelRatio().toFixed(1)}x (your screen is ${(devicePixelRatio || 1).toFixed(0)}x). Max uses every pixel; it eases off by itself if the frame rate drops.${perf.last ? ` Running at about ${Math.round(1000 / perf.last)} fps.` : ''}`;
  for (const b of $('shake-seg').children) b.classList.toggle('on', +b.dataset.s === (S.shakeAmt ?? 1));
  showScreen('settings');
}
function applyAssists() {
  if (!player) return;
  const a = player.veh.assists; a.tc = S.tc; a.esc = S.mode === 'drift' ? false : S.esc; a.autoGear = true; a.steer = S.steer;
  renderAssists();
}
$('s-tc').onchange = e => { S.tc = e.target.checked; save(); applyAssists(); };
$('s-esc').onchange = e => { S.esc = e.target.checked; save(); applyAssists(); };
$('s-perf').onclick = () => speedTest();
$('s-helper').onchange = e => { S.helper = e.target.checked; save(); };
$('s-steer').oninput = e => { S.steer = +e.target.value; $('s-steer-o').textContent = Math.round(S.steer * 100) + '%'; save(); applyAssists(); };
$('s-vol').oninput = e => { S.volume = +e.target.value; $('s-vol-o').textContent = Math.round(S.volume * 100) + '%'; save(); audio.setVolume(S.volume); };
$('s-music').oninput = e => { audio.init(); menuMusic(); S.music = +e.target.value; $('s-music-o').textContent = Math.round(S.music * 100) + '%'; save(); music.setLevel(S.music); };
$('shake-seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.shakeAmt = +b.dataset.s; save(); openSettings(); };
$('cam-seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.cam = +b.dataset.cam; save(); openSettings(); };
$('q-seg').onclick = async e => {
  const b = e.target.closest('button'); if (!b || b.dataset.q === S.quality) return;
  S.quality = b.dataset.q; save(); buildComposer();
  if (phase === 'menu') await loadTrack(S.track, true);
  openSettings();
};
$('s-done').onclick = () => showScreen(settingsReturn);

// ---------------- main loop ----------------
let last = performance.now();
let testAuto = false, warping = false; // test hooks (window.__game.warp)
function frame(now) {
  requestAnimationFrame(frame);
  const ms = now - last;
  const dt = Math.min(0.05, ms / 1000); last = now;
  if (!warping && !warming) { adaptResolution(ms); update(dt, input.read()); } // resize first: a canvas resized after drawing shows a black frame
}
function update(dt, inp) {
  const ed = inp.edges;
  if (!cur) return;

  if (phase === 'menu') {
    menuFrame(dt);
    composer.render(dt);
    return;
  }
  if (!paused && player) {
    pIn.throttle = inp.throttle; pIn.brake = inp.brake; pIn.steer = inp.steer; pIn.handbrake = inp.handbrake; pIn.analog = inp.analog; pIn.helper = !!S.helper && S.mode !== 'drift';
    if (ed.has('camera')) { S.cam = (S.cam + 1) % 4; save(); camState.init = false; look.yaw = look.pitch = 0; }
    if (ed.has('reset') && phase === 'race' && !player.finished) { player.resetToTrack(); breakTrails(player); camState.init = false; if (drift) loseDrift('Reset'); }
    // countdown
    if (phase === 'countdown') {
      countdown += dt;
      const n = Math.min(5, Math.floor(countdown / 0.75));
      if (n > lightsOn && countdown < 0.75 * 5 + 0.1) { lightsOn = n; audio.beep(false); [...$('lights').children].forEach((el, i) => el.classList.toggle('on', i < n)); cur.world.setLamps(n, false); }
      if (countdown > 0.75 * 5 + goDelay) {
        phase = 'race'; $('lights').className = 'lights show green'; audio.beep(true); cur.world.setLamps(5, true);
        showMsg('Go!', '', 1);
        setTimeout(() => { $('lights').className = 'lights'; }, 1200);
        for (const c of cars) c.lapStart = 0;
      }
    }
    acc += dt;
    let steps = 0;
    while (acc >= DT && steps < 10) { simStep(DT); acc -= DT; steps++; }
    if (phase === 'done') {
      doneTimer += dt;
      if (doneTimer > 4 && !resultsShown && S.mode !== 'trial') showResults();
    }
  }
  // visuals
  for (const c of cars) { syncCar(c, dt); if (!paused) emitFx(c, dt); }
  if (ghost && ghostModel) {
    const i = Math.floor(ghostT / 0.05), n = ghost.pts.length / 4;
    if (ghostT >= 0 && i < n - 1) {
      const f = ghostT / 0.05 - i, p = ghost.pts, o = i * 4;
      ghostModel.root.visible = true;
      ghostModel.root.position.set(p[o] + (p[o + 4] - p[o]) * f, p[o + 1] + (p[o + 5] - p[o + 1]) * f, p[o + 2] + (p[o + 6] - p[o + 2]) * f);
      ghostModel.root.rotation.y = lerpAngle(p[o + 3], p[o + 7], f);
    } else ghostModel.root.visible = false;
  }
  if (player) {
    updateCamera(dt, player);
    const su = cur.fx.smokeMat.uniforms; // smoke thins between the chase camera and your car
    su.uFocus.value.set(player.model.root.position.x, player.model.root.position.y + 0.7, player.model.root.position.z); su.uOcc.value = S.cam <= 1 ? 1 : 0;
  }
  cur.world.update(dt, player ? tmpV.set(player.veh.x, player.veh.y, player.veh.z) : camera.position, player ? player.veh.heading : 0);
  if (!paused) { cur.fx.update(dt); updateVoices(dt); }
  updateHud(dt);
  const spd = player ? player.veh.speed : 0;
  finish.uniforms.speed.value = S.cam <= 1 ? clamp((spd - 25) / 60, 0, 1) : clamp((spd - 30) / 70, 0, 0.6);
  finish.uniforms.time.value = (performance.now() / 1000) % 97; // wrapped: huge values lose precision on mobile GPUs
  finish.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
  finish.uniforms.hit.value = camState.shake * (0.4 + 0.6 * (S.shakeAmt ?? 1));
  if (!warping) composer.render(dt);
}

// ---------------- menu: the grid and the cinematic camera ----------------
// The next race's rivals park behind the player's car as their models arrive (the menu downloads them anyway), and an
// idle camera cuts between authored shots (threejs-camera-direction: shots built in the car's own frame and sized
// from its dimensions, one lens per shot, hard cuts with nothing smoothed across them). A finger on the open screen
// takes the camera from exactly where it is; the show comes back after a while untouched.
const menuGrid = { cars: [], placed: [], specs: [], key: '', busy: false, check: 0 };
function clearMenuGrid() {
  for (const m of menuGrid.placed) if (m) { scene.remove(m.root); m.dispose(); }
  menuGrid.placed = []; menuGrid.cars = []; menuGrid.key = '';
}
function syncMenuGrid(dt) {
  if ((menuGrid.check -= dt) > 0 || menuGrid.busy) return;
  menuGrid.check = 0.4;
  const specs = menuField().slice(1), key = cur.id + '|' + specs.map(c => c.id).join(',');
  if (key !== menuGrid.key) {
    clearMenuGrid(); menuGrid.key = key; menuGrid.specs = specs; menuGrid.placed = specs.map(() => null);
    const first = new Map(); // colours as on the race grid: a repeated model takes the next colour along
    menuGrid.colours = specs.map((c, i) => { if (!first.has(c)) first.set(c, (Math.random() * c.colors.length) | 0); return c.colors[(first.get(c) + specs.slice(0, i).filter(x => x === c).length) % c.colors.length][1]; });
  }
  // one car per check, shaders compiled before it shows, so no menu frame stalls
  const i = menuGrid.placed.findIndex((m, k) => !m && !(specs[k].glb && !hasRealModel(specs[k]) && !modelErrors[specs[k].id]));
  if (i < 0) return;
  const m = makeCar(specs[i], menuGrid.colours[i], { lod: 'low' }), g = gridSlot(cur.T, i + 1);
  m.root.position.set(g.x, g.y, g.z); m.root.rotation.y = g.heading;
  const hidden = []; m.root.traverse(o => { if (!o.visible) { hidden.push(o); o.visible = true; } }); // the distance copies too
  const prev = renderer.getRenderTarget(); renderer.setRenderTarget(composer.readBuffer);
  menuGrid.busy = true;
  const done = renderer.compileAsync(m.root, camera, scene).catch(() => {});
  renderer.setRenderTarget(prev); for (const o of hidden) o.visible = false;
  done.then(() => {
    menuGrid.busy = false;
    if (phase !== 'menu' || menuGrid.key !== key) { m.dispose(); return; }
    scene.add(m.root); menuGrid.placed[i] = m; menuGrid.cars.push(m);
  });
}

const cine = { on: true, shot: null, n: 0, idle: 0, blend: 0, from: { p: new THREE.Vector3(), q: new THREE.Vector3(), fov: 38 } };
const CINE_BACK = 12; // seconds untouched before the show resumes
const cv = { f: new THREE.Vector3(), s: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(), tgt: new THREE.Vector3() };
const CINE_ORDER = ['orbit', 'front', 'crane', 'wheel', 'tele', 'rival', 'rear'];
// A shot: duration, lens, and pose(e, rF) writing camera.position and cv.tgt for eased time e in 0..1.
function makeShot(kind) {
  const P = showcase.root.position, h = showcase.root.rotation.y, L = showcase.dims ? showcase.dims.length : 4.7;
  const f = cv.f.set(Math.sin(h), 0, Math.cos(h)), sd = cv.s.set(Math.cos(h), 0, -Math.sin(h));
  const side = Math.random() < 0.5 ? -1 : 1, rv = menuGrid.cars, last = rv.length ? rv.reduce((a, m) => (a.distanceToSquared(P) > m.root.position.distanceToSquared(P) ? a : m.root.position), P).clone() : null;
  const at = (out, along, lat, up, base = P) => out.copy(base).addScaledVector(f, along).addScaledVector(sd, lat * side).setY(base.y + up);
  const path = (a, b, ta, tb) => (e) => { camera.position.lerpVectors(a, b, e); cv.tgt.lerpVectors(ta, tb, e); };
  switch (kind) {
    case 'orbit': { const a0 = Math.random() * Math.PI * 2; return { dur: 9, fov: 38, pose: (e, rF, t) => {
      const a = a0 + t * 0.14; camera.position.set(P.x + Math.sin(a) * rF, P.y + 1.15 + rF * 0.06, P.z + Math.cos(a) * rF); cv.tgt.set(P.x, P.y + 0.55, P.z); } }; }
    case 'front': // low across the nose
      return { dur: 6, fov: 32, pose: path(at(new THREE.Vector3(), L * 1.3, -4.6, 0.42), at(new THREE.Vector3(), L * 1.3, 4.6, 0.55), at(new THREE.Vector3(), L * 0.25, 0, 0.5), at(new THREE.Vector3(), L * 0.25, 0, 0.55)) };
    case 'wheel': { // push in on the front wheel
      const w = at(new THREE.Vector3(), L * 0.31, 0.95, 0.36);
      return { dur: 5.5, fov: 28, pose: path(at(new THREE.Vector3(), L * 0.31 + 1.6, 2.6, 0.5), at(new THREE.Vector3(), L * 0.31 + 0.6, 1.9, 0.42), w, w) }; }
    case 'crane': // high behind the grid, gliding up it toward pole (or up and over the car with no rivals yet)
      if (last) return { dur: 8, fov: 42, pose: path(at(new THREE.Vector3(), -6, 0.6, 9, last), at(new THREE.Vector3(), -L * 1.6, 1.2, 4.2), new THREE.Vector3().lerpVectors(last, P, 0.35).setY(P.y + 0.6), at(new THREE.Vector3(), 0, 0, 0.6)) };
      return { dur: 7, fov: 40, pose: path(at(new THREE.Vector3(), -L * 2, 0.5, 1.2), at(new THREE.Vector3(), -L * 1.2, 1.5, 7), at(new THREE.Vector3(), 0, 0, 0.6), at(new THREE.Vector3(), 0, 0, 0.5)) };
    case 'tele': { // long lens low in front of pole, looking back down the whole grid, drifting sideways
      if (!last) return null;
      const mid = new THREE.Vector3().lerpVectors(P, last, 0.4).setY(P.y + 0.5);
      return { dur: 7, fov: 16, pose: path(at(new THREE.Vector3(), 17, -2.4, 1.35), at(new THREE.Vector3(), 15, 2.4, 1.6), mid, mid) }; }
    case 'rival': { // a slow turn round one of the rivals
      if (!rv.length) return null;
      const R = rv[(Math.random() * rv.length) | 0], Rp = R.root.position, a0 = R.root.rotation.y + (side > 0 ? 0.7 : -0.7), rr = 6.2;
      return { dur: 6, fov: 34, pose: (e) => { const a = a0 + e * 0.6 * side; camera.position.set(Rp.x + Math.sin(a) * rr, Rp.y + 1.0, Rp.z + Math.cos(a) * rr); cv.tgt.set(Rp.x, Rp.y + 0.55, Rp.z); } }; }
    case 'rear': // low behind, rising
      return { dur: 6, fov: 34, pose: path(at(new THREE.Vector3(), -L * 1.05, 1.1, 0.4), at(new THREE.Vector3(), -L * 1.7, 2.6, 2.6), at(new THREE.Vector3(), 0, 0, 0.55), at(new THREE.Vector3(), 0, 0, 0.6)) };
  }
  return null;
}
function nextShot() {
  for (let k = 0; k < CINE_ORDER.length; k++) {
    const sh = makeShot(CINE_ORDER[cine.n++ % CINE_ORDER.length]);
    if (sh) { sh.t = 0; return sh; }
  }
  return makeShot('orbit');
}

// the two menu panels' boxes, read from layout a few times a second instead of every frame
const menuRects = { L: null, R: null, age: 99 };
function refreshMenuRects() { menuRects.L = document.querySelector('.menu-left').getBoundingClientRect(); menuRects.R = document.querySelector('.menu-car').getBoundingClientRect(); menuRects.age = 0; }
function menuFrame(dt) {
  if (!showcase) return;
  if (!menuRects.L || (menuRects.age += dt) > 0.4) refreshMenuRects();
  const p = showcase.root.position;
  syncMenuGrid(dt);
  // frame the car in the free space between the menu panels, sized to fit it
  const w = innerWidth, h = innerHeight;
  const L = menuRects.L, R = menuRects.R;
  const t = Math.tan(19 * Math.PI / 180), len = (showcase.dims ? showcase.dims.length : 4.7) + 0.6;
  let cx = w / 2, cy = h / 2, r;
  if (w > h) { // landscape: the gap between the two columns
    const free = Math.max(150, R.left - L.right);
    cx = (L.right + R.left) / 2;
    r = len * w / (0.9 * free * 2 * t * (w / h));
  } else {
    const free = Math.max(140, L.top - R.bottom);
    cy = (R.bottom + L.top) / 2;
    r = len * 0.7 * h / (0.9 * free * 2 * t);
  }
  const rF = clamp(r, 7.5, 17);
  if (look.pts.size) {
    if (cine.on) { // hand over: start the manual orbit from the shot's own camera position
      cine.on = false;
      const dx = camera.position.x - p.x, dz = camera.position.z - p.z;
      orbitA = Math.atan2(dx, dz); look.mzoom = clamp(Math.hypot(dx, dz) / rF, 0.6, 1.8);
      const R2 = rF * look.mzoom; look.pitch = clamp((camera.position.y - p.y - 1.3 - R2 * 0.06 - Math.sin(orbitA * 0.7) * 0.25) / (R2 * 0.7), -0.3, 0.95);
      cine.from.p.copy(camera.position); cine.from.q.copy(cv.tgt); cine.from.fov = camera.fov; cine.blend = 1;
    }
    cine.idle = 0;
  } else if (!cine.on && (cine.idle += dt) > CINE_BACK) { cine.on = true; cine.shot = null; }
  let fov = 38;
  if (cine.on) {
    if (!cine.shot || cine.shot.t >= cine.shot.dur) cine.shot = nextShot(); // a hard cut
    const sh = cine.shot; sh.t += dt;
    if (cine.forceFrac !== undefined) sh.t = cine.forceFrac * sh.dur; // test hook: hold a shot at one moment
    const u = Math.min(1, sh.t / sh.dur), e = 0.6 * u + 0.4 * (0.5 - 0.5 * Math.cos(Math.PI * u));
    sh.pose(e, rF, sh.t); fov = sh.fov;
    if (camera.position.y < p.y + 0.3) camera.position.y = p.y + 0.3;
    if (camera.position.y < p.y + 6) keepInsideWalls(camera.position, 1.0); // low shots stay on the track side of the barriers and boards
  } else {
    if (!look.pts.size) orbitA += dt * 0.12;
    r = rF * look.mzoom;
    const lift = look.pitch * r * 0.7;
    camera.position.set(p.x + Math.sin(orbitA) * r, p.y + 1.3 + r * 0.06 + Math.sin(orbitA * 0.7) * 0.25 + lift, p.z + Math.cos(orbitA) * r);
    if (camera.position.y < p.y + 0.35) camera.position.y = p.y + 0.35;
    cv.tgt.set(p.x, p.y + 0.55, p.z);
    if (cine.blend > 0) { // ease out of the shot's aim and lens over half a second
      cine.blend = Math.max(0, cine.blend - dt * 2); const b = cine.blend * cine.blend * (3 - 2 * cine.blend);
      camera.position.lerp(cine.from.p, b); cv.tgt.lerp(cine.from.q, b); fov = 38 + (cine.from.fov - 38) * b;
    }
  }
  if (cur.def.env.city) keepInsideWalls(camera.position, 1.2); // street circuit: fences and crowds stand right behind the walls
  camera.lookAt(cv.tgt);
  camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
  if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  camState.fov = fov;
  for (const m of menuGrid.cars) if (m.setLod) m.setLod(camera.position.distanceTo(m.root.position)); // rivals as in a race; your car stays full detail
  // day tracks: centre the sun's shadow map on the grid so the parked rivals get shadows too. The night track keeps
  // it on your car, because its headlight beam and nearby street lights are placed from the same point.
  const back = menuGrid.cars.length && !cur.def.env.city ? menuGrid.cars.reduce((a, m) => (a.distanceToSquared(p) > m.root.position.distanceToSquared(p) ? a : m.root.position), p) : p;
  cv.d.lerpVectors(p, back, 0.5);
  cur.world.update(dt, cv.d, showcase.root.rotation.y);
  if (menuVoice) {
    const s = showcase.spec;
    menuRev = Math.max(0, menuRev - dt);
    const tgt = menuRev > 0.6 ? s.redline * 0.72 : s.idle;
    menuRpm += (tgt - menuRpm) * Math.min(1, dt * (tgt > menuRpm ? 6 : 2.5));
    music.duckTo(menuRev > 0.6 ? 0.55 : 1);
    menuVoice.update({ rpm: menuRpm || s.idle, throttle: menuRev > 0.6 ? 1 : 0, boost: menuRev > 0.6 ? 0.6 : 0, speed: 0, slip: 0, surface: 0, dt, master: 0.7 });
  }
  finish.uniforms.speed.value = 0; finish.uniforms.hit.value = 0; finish.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
  finish.uniforms.time.value = (performance.now() / 1000) % 97; // wrapped: huge values lose precision on mobile GPUs
}

// ---------------- boot ----------------
(async function boot() {
  try {
    setLoading(true, 'Warming up the engines…', 5);
    await nextFrame();
    await preloadRealModels([carById(S.car)], f => setLoading(true, 'Loading your car…', 5 + f * 10)); // the rest load when picked or raced
    phase = 'menu';
    await loadTrack(S.track); // builds the showcase car and compiles every shader while the loading screen is up
    renderMenu();
    setLoading(false);
    showScreen('menu');
    requestAnimationFrame(frame);
    window.__game = { get smokePass() { return smokePass; }, get cur() { return cur; }, get showcase() { return showcase; }, menuGrid, cine, makeShot, music, THREE_V: THREE.Vector3, warpDrive(sec, fn) { // test hook: drive the player through the real input path, fn(player, t) -> {dir, gas, brake}
        testAuto = false; warping = true; let t = 0; try { for (; t < sec; t += 1 / 60) { const g = fn(player, t); input.dir = g.dir; input.hold.gas = g.gas; input.hold.brake = g.brake; input.hold.hb = g.hb ? 1 : 0; update(1 / 60, input.read(1 / 60)); } } finally { warping = false; input.dir = 0; input.hold.gas = input.hold.brake = input.hold.hb = 0; } return { t }; }, scene, renderer, get composer() { return composer; }, get phase() { return phase; }, get player() { return player; }, get cars() { return cars; }, S, startSession, goMenu, loadTrack, input, camera,
      breakdown() { // triangles per top-level scene object, biggest first (test hook)
        const tri = o => { let n = 0; o.traverse(m => { if (m.isMesh && m.visible) { const g = m.geometry, c = g.index ? g.index.count : g.attributes.position.count; n += (c / 3) * (m.isInstancedMesh ? m.count : 1); } }); return n; };
        const rows = []; scene.children.forEach((c, i) => c.children.length > 3 ? c.children.forEach(k => rows.push([(c.name || 'grp' + i) + '/' + (k.name || k.type), Math.round(tri(k))])) : rows.push([c.name || c.type + i, Math.round(tri(c))]));
        return rows.filter(r => r[1] > 3000).sort((a, b) => b[1] - a[1]).slice(0, 14);
      },
      probe() { // lighting / colour-space sanity check from the threejs-materials-lighting skill (test hook)
        const lights = [], casters = [], bad = [], dataSRGB = [];
        scene.traverse(o => {
          if (o.isLight) lights.push(o.type + ':' + o.intensity.toFixed(2) + (o.castShadow ? ':shadow' : ''));
          if (o.isMesh && o.castShadow) casters.push(1);
          for (const m of [].concat(o.material ?? [])) {
            if (m.map && m.map.colorSpace !== THREE.SRGBColorSpace) bad.push(m.name || m.type);
            for (const k of ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) if (m[k] && m[k].colorSpace !== THREE.NoColorSpace) dataSRGB.push((m.name || m.type) + '.' + k);
          }
        });
        return { lights, environment: !!scene.environment, shadowMap: renderer.shadowMap.enabled, shadowCasters: casters.length, toneMapping: renderer.toneMapping, colorMapsNotSRGB: [...new Set(bad)], dataMapsSRGB: [...new Set(dataSRGB)] };
      },
      stats() { const i = renderer.info; i.reset(); renderer.render(scene, camera); return { calls: i.render.calls, tris: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures, scale: +resScale.toFixed(2) }; },
      // test hook: advance the game quickly with the player on autopilot
      warp(sec, auto = true) { testAuto = auto; warping = true; const none = { throttle: 0, brake: 0, steer: 0, handbrake: false, analog: false, edges: new Set() }; try { for (let t = 0; t < sec; t += 1 / 30) update(1 / 30, none); } finally { warping = false; } return { phase, lap: player && player.lap, t: +raceTime.toFixed(1), laps: player && player.lapTimes.map(x => +x.toFixed(2)), order: [...cars].sort((a, b) => b.progress - a.progress).map(c => c.name + (c.finished ? '*' : '')) }; } };
    window.ready = true;
  } catch (err) {
    console.error(err);
    setLoading(true, 'Something went wrong starting the game: ' + (err && err.message ? err.message : err), 100);
  }
})();
// first user gesture unlocks audio
// iOS only lets audio start from a finished tap (touchend / click), not from the touch-down, so listen for all of them
// and keep listening until the context is really running.
const unlockAudio = () => {
  if (!audio.init()) return;
  const c = audio.ctx;
  if (c.state !== 'running') { // the classic iOS nudge: resume, and push one silent sample through the output
    try { const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, 22050); s.connect(c.destination); s.start(0); } catch (e) { /* ok */ }
  }
  if (phase === 'menu') { if (!menuVoice && showcase) menuVoice = audio.createVoice(showcase.spec, true); menuMusic(); }
  syncSoundBtn();
  if (c.state === 'running') for (const ev of unlockEvents) removeEventListener(ev, unlockAudio, true);
};
// "Tap for sound": a real button for the phone's audio rules, visible only while the audio is still locked
// the browser tells us when audio starts or stops (iOS interrupts it for calls and alarms); a slow check is only the safety net
const syncSoundBtn = () => {
  const c = audio.ctx; if (c && !c.onstatechange) c.onstatechange = syncSoundBtn;
  const hide = !!(c && c.state === 'running'); if ($('btn-sound').hidden !== hide) $('btn-sound').hidden = hide;
};
$('btn-sound').onclick = () => { unlockAudio(); setTimeout(syncSoundBtn, 150); setTimeout(syncSoundBtn, 600); };
setInterval(syncSoundBtn, 3000);
setInterval(() => { if ($('settings').classList.contains('show')) $('s-music-st').textContent = music.status(); }, 500);
const unlockEvents = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
syncSoundBtn();
for (const ev of unlockEvents) addEventListener(ev, unlockAudio, true);
}
