// Bro Brawl renderer: Skyforge Stadium, procedural heroes, weapons, VFX, camera and post-processing.
// Public API (see .swarm/CONTRACT.md): initRenderer, renderFrame, setFighters, applyState, onFx, onHit,
// setLowGravity, clearFighters, setWeapon, setChaos, setLocalInput, setQuality, getFps.
import * as THREE from 'three';
import { buildArena, DEFAULT_OBSTACLES } from './render-arena.js';
import { buildHero, animateHero, setGhost, HERO_FX_COLOR, HERO_ABIL } from './render-heroes.js';
import { preloadHeroGlb, instantiateHeroGlb, animateHeroGlb, setModelStyle as setGlbStyle, getModelStyle as getGlbStyle, syncGlbWeaponProps } from './render-glb.js';
import { buildWeapon } from './render-weapons.js';
import { createFx, makeFresnelMat } from './render-fx.js';
import { canvasTex, disposeObject } from './render-util.js';
import { buildHDRIEnvironment, createArenaReflectionProbe } from './render-pbr.js';
import { createPostPipeline } from './render-post.js';

const ARENA_R = 13;
const BASE_FOV = 48;
const HERO_SPEED = { rex: 5.4, nova: 7.4, zen: 6.1 };
const SLOT_COLORS = ['#ff5a3a', '#3ab8ff'];
// Cached horizontal camera basis (forward/right) so main.js maps WASD relative to the third-person view
const camBasis = { fx: 0, fz: -1, rx: 1, rz: 0 };
let camAxisX = 1, camAxisZ = 0; // smoothed opponent direction to avoid spinning when fighters overlap

let renderer, scene, camera, postPipeline, reflectionProbe, sun, hemi, rimLight, arena, fx, envRT;
let clock;
// pr = max device pixel ratio, post = post-processing chain on/off
const TIERS = {
  low: { pr: 1, shadow: 1024, post: false, motion: 0, ao: 0 },
  medium: { pr: 1, shadow: 1024, post: true, motion: 0, ao: 0 },
  high: { pr: 1.75, shadow: 2048, post: true, motion: 0.42, ao: 0.34 },
  ultra: { pr: 2, shadow: 4096, post: true, motion: 0.42, ao: 0.4 },
};
let quality = 'high', autoQuality = true, resScale = 1, adaptT = 0;
const fighters = new Map();
let youId = null;
let lowGrav = false, chaosType = null;
let chaosSurgeAmt = 0, chaosLowAmt = 0;
let matchStatus = null;
const localInput = { mx: 0, mz: 0, speed: 0, at: 0, movedAt: 0 };
// camera / feel
let shake = 0, fovPunch = 0, radialBlur = 0, timeScale = 1, slowmoT = 0, hitstopT = 0, koFocus = null;
const camLook = new THREE.Vector3(0, 1.2, 0);
let visualTime = 0;
// fps
const frameTimes = new Float32Array(90); let ftIdx = 0, ftCount = 0, matchTime = 0;
// shared assets
let blobTex = null;
const _v = new THREE.Vector3();

// ======================================================================
export function initRenderer(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, TIERS.high.pr));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.info.autoReset = false;

  scene = new THREE.Scene();
  // Atmospheric depth fog harmonised seamlessly with Skyforge's sunset horizon + uber-post haze
  scene.fog = new THREE.FogExp2(0x8e5ea8, 0.0068);

  camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / window.innerHeight, 0.1, 1200);
  camera.position.set(0, 14, 24);
  camera.lookAt(0, 1, 0);
  clock = new THREE.Clock();

  hemi = new THREE.HemisphereLight(0xc8b2ff, 0x2e1f4c, 0.78);
  scene.add(hemi);
  sun = new THREE.DirectionalLight(0xffe0be, 2.75);
  sun.position.set(11, 24, 15);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 4, far: 62 });
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.024; sun.shadow.radius = 3.5;
  scene.add(sun); scene.add(sun.target);
  rimLight = new THREE.DirectionalLight(0xff7ad8, 1.35);
  rimLight.position.set(-10, 7, -18);
  scene.add(rimLight);

  arena = buildArena(scene);
  fx = createFx(scene);
  blobTex = canvasTex(64, 64, (g) => {
    const gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    gr.addColorStop(0, 'rgba(8,4,18,.68)');
    gr.addColorStop(0.55, 'rgba(8,4,18,.32)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  });
  blobTex.userData.shared = true;

  // 1. Procedural HDRI environment (IBL matching Skyforge sunset sky, sun disc & rune bounce)
  try {
    envRT = buildHDRIEnvironment(renderer, arena.sunDir);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.72;
  } catch (e) {
    console.warn('[render] HDRI IBL fallback:', e);
  }

  // 2. Dynamic CubeCamera reflection probe capturing actual towers, banners, sky & torches
  try {
    reflectionProbe = createArenaReflectionProbe(renderer, scene, 2.0);
    const probeTex = reflectionProbe.capture();
    if (probeTex) {
      scene.environment = probeTex;
      scene.environmentIntensity = 0.78;
    }
  } catch (e) {
    console.warn('[render] reflection probe fallback to HDRI:', e);
  }

  // 3. AAA post-processing pipeline (HDR HalfFloat + DepthTexture + TAA + Bloom + Velocity Motion Blur + Contact AO + Haze + ACES + CAS + Grain)
  try {
    postPipeline = createPostPipeline(renderer, scene, camera);
  } catch (e) {
    console.warn('[render] post-processing unavailable, falling back to direct render:', e);
    postPipeline = null;
  }

  window.addEventListener('resize', onResize);
  onResize();
}

function onResize() {
  if (!renderer) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (postPipeline) postPipeline.setSize(window.innerWidth, window.innerHeight, renderer.getPixelRatio());
  updatePointScale();
}
function updatePointScale() {
  const h = renderer.getDrawingBufferSize(_v2).y;
  const s = h / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  arena.setViewport(s); fx.setViewport(s);
}
const _v2 = new THREE.Vector2();

// ======================================================================
export function setQuality(q) {
  autoQuality = !TIERS[q]; // 'auto' or anything unknown
  resScale = 1; adaptT = 0; matchTime = 0;
  applyQuality(TIERS[q] ? q : 'high');
}
function applyQuality(q) {
  quality = q;
  if (!renderer) return;
  const T = TIERS[q];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, T.pr) * resScale);
  if (postPipeline) postPipeline.setTier(T);
  const ms = T.shadow;
  if (sun.shadow.mapSize.x !== ms) { sun.shadow.mapSize.set(ms, ms); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
  onResize();
}
export function getFps() {
  if (!ftCount) return 0;
  let s = 0; for (let i = 0; i < ftCount; i++) s += frameTimes[i];
  return Math.round(ftCount / Math.max(1e-6, s));
}

// Auto mode: shed resolution first, then a tier; restore resolution when there is headroom.
function adaptQuality(dt) {
  if (!autoQuality || !fighters.size || document.hidden) return;
  if ((matchTime += dt) < 4) return; // let shaders compile and the FPS average settle
  adaptT += dt;
  if (adaptT < 3) return;
  adaptT = 0;
  const fps = getFps();
  if (fps < 50 && resScale > 0.71) resScale -= 0.15;
  else if (fps < 38 && quality !== 'low') { quality = quality === 'high' ? 'medium' : 'low'; } // keep the reduced scale
  else if (fps > 57 && resScale < 0.99) resScale = Math.min(1, resScale + 0.15);
  else return;
  console.info(`[render] auto quality: ${quality} @ ${Math.round(resScale * 100)}% (${fps} fps)`);
  applyQuality(quality);
}

// ======================================================================
function labelSprite(text, color) {
  const tex = canvasTex(512, 112, (g, w, h) => {
    g.font = '700 46px Rajdhani, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const tw = Math.min(w - 20, g.measureText(text).width + 44);
    g.fillStyle = 'rgba(12,6,32,.78)'; g.beginPath(); g.roundRect((w - tw) / 2, 18, tw, 64, 18); g.fill();
    g.fillStyle = color; g.beginPath(); g.roundRect((w - tw) / 2, 74, tw, 8, 4); g.fill();
    g.beginPath(); g.moveTo(w / 2 - 14, 82); g.lineTo(w / 2 + 14, 82); g.lineTo(w / 2, 100); g.fill();
    g.fillStyle = '#fff'; g.fillText(text, w / 2, 50);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }));
  s.scale.set(2.1, 0.46, 1); s.renderOrder = 15;
  return s;
}
function dcSprite() {
  const tex = canvasTex(512, 96, (g, w, h) => {
    g.font = '700 50px Rajdhani, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(40,6,16,.85)'; g.beginPath(); g.roundRect(40, 10, w - 80, 76, 20); g.fill();
    g.strokeStyle = '#ff5a7a'; g.lineWidth = 4; g.stroke();
    g.fillStyle = '#ffd0da'; g.fillText('⚠ RECONNECTING…', w / 2, 50);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }));
  s.scale.set(3.6, 0.68, 1); s.renderOrder = 16; s.visible = false;
  return s;
}

function disposeFighter(F) {
  scene.remove(F.rig.root, F.label, F.dcLabel, F.ring, F.blob, F.shield);
  disposeObject(F.rig.root);
  for (const o of [F.label, F.dcLabel, F.ring, F.blob, F.shield]) disposeObject(o);
}

function swapFighterRig(F, newRig) {
  const prevRig = F.rig;
  const prevWeapon = F.weapon ? F.weapon.group : null;
  const prevMount = F.weapon ? F.weapon.mount : 'right';
  newRig.root.position.copy(prevRig.root.position);
  newRig.root.rotation.copy(prevRig.root.rotation);
  scene.add(newRig.root);
  if (prevWeapon) {
    const arm = prevMount === 'left' ? newRig.arms[0] : newRig.arms[1];
    arm.hand.add(prevWeapon);
  }
  syncGlbWeaponProps(newRig, !!prevWeapon, prevMount);
  F.rig = newRig;
  F.headY = 2.3 * newRig.scale;
  scene.remove(prevRig.root);
  disposeObject(prevRig.root);
}

function attachHeroStyle(F) {
  const style = getGlbStyle();
  if (style === 'procedural') {
    if (F.rig.isGlb) swapFighterRig(F, buildHero(F.heroId));
    return;
  }
  preloadHeroGlb(F.heroId, style).then((bundle) => {
    if (fighters.get(F.id) !== F || getGlbStyle() !== style) return;
    if (!bundle) {
      if (F.rig.isGlb) swapFighterRig(F, buildHero(F.heroId));
      return;
    }
    swapFighterRig(F, instantiateHeroGlb(F.heroId, bundle));
  });
}

export function setModelStyle(style) {
  const next = setGlbStyle(style);
  for (const F of fighters.values()) attachHeroStyle(F);
  return next;
}

export function getModelStyle() {
  return getGlbStyle();
}

export function setFighters(list, you) {
  for (const F of fighters.values()) disposeFighter(F);
  fighters.clear();
  youId = you ?? null;
  if (fx) fx.clear();
  if (postPipeline) postPipeline.resetHistory();
  (list || []).forEach((p, i) => {
    const rig = buildHero(p.hero);
    const slotCol = SLOT_COLORS[i] || '#ffffff';
    const label = labelSprite(`${i === 0 ? 'P1' : 'P2'}  ${p.name}${p.id === you ? ' (YOU)' : ''}`, slotCol);
    const dcLabel = dcSprite();
    // ground ring with facing pip
    const ringGeo = new THREE.RingGeometry(0.72, 0.86, 40);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(slotCol).multiplyScalar(p.id === you ? 1.8 : 1.2), transparent: true, opacity: 0.85, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.renderOrder = 2;
    const pip = new THREE.Mesh(new THREE.CircleGeometry(0.16, 3), ring.material); pip.position.set(1.02, 0, 0); pip.rotation.z = 0; ring.add(pip);
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2; blob.renderOrder = 1;
    const shield = new THREE.Mesh(new THREE.SphereGeometry(1.55, 28, 18), makeFresnelMat(0x6dffd0, 1));
    shield.visible = false; shield.renderOrder = 9;
    label.layers.set(1); dcLabel.layers.set(1);
    scene.add(rig.root, label, dcLabel, ring, blob, shield);
    const x0 = i === 0 ? -6 : 6;
    const F = {
      id: p.id, idx: i, heroId: p.hero, rig, label, dcLabel, ring, blob, shield, weapon: null,
      target: { x: x0, y: 0, z: 0, f: i === 0 ? 0 : Math.PI }, cur: { x: x0, y: 0, z: 0, f: i === 0 ? 0 : Math.PI },
      vel: new THREE.Vector3(), vy: 0, flags: {}, hp: 1, lastLat: 99, attackKey: null, attackT: 9, hitT: 0, flash: 0,
      ko: false, koT: 0, predPause: 0, pred: null, maxSpeed: HERO_SPEED[p.hero] || 6, shieldPulse: 0, headY: 2.3 * rig.scale,
    };
    rig.root.position.set(x0, 0, 0);
    fighters.set(p.id, F);
    if (p.weapon) setWeapon(p.id, p.weapon, true);
    attachHeroStyle(F);
  });
}

export function clearFighters() {
  setFighters([], null);
  if (fx) fx.clearProjectiles();
  koFocus = null; timeScale = 1; slowmoT = 0;
}

export function setWeapon(playerId, weapon, silent = false) {
  const F = fighters.get(playerId); if (!F) return;
  if (F.weapon) { F.weapon.group.parent?.remove(F.weapon.group); disposeObject(F.weapon.group); F.weapon = null; }
  if (!weapon) { syncGlbWeaponProps(F.rig, false); return; }
  const W = buildWeapon(weapon);
  const arm = W.mount === 'left' ? F.rig.arms[0] : F.rig.arms[1];
  W.group.position.set(0.02, -0.03, 0);
  arm.hand.add(W.group);
  syncGlbWeaponProps(F.rig, true, W.mount);
  W.color = new THREE.Color(weapon.color || '#ffb020');
  F.weapon = W;
  if (!silent && fx) { const c = F.cur; fx.burst(c.x, 1.8, c.z, W.color, 28, 5, 0.3, 0.6, 0.3); fx.ring(c.x, 0.06, c.z, 2.2, W.color, 0.5); }
}

export function setLocalInput(mx, mz, speed) {
  localInput.mx = +mx || 0; localInput.mz = +mz || 0; localInput.speed = +speed || 0; localInput.at = performance.now();
  if (Math.hypot(localInput.mx, localInput.mz) > 0.1) localInput.movedAt = localInput.at;
}

export function getCameraBasis() {
  return { fx: camBasis.fx, fz: camBasis.fz, rx: camBasis.rx, rz: camBasis.rz };
}

export function setLowGravity(on) {
  lowGrav = !!on;
  if (on) setChaos('lowgrav'); else if (chaosType === 'lowgrav') setChaos(null);
}
export function setChaos(type) {
  chaosType = type || null; lowGrav = chaosType === 'lowgrav';
  if (arena) arena.setChaos(chaosType);
  if (reflectionProbe) {
    try {
      const hidden = [];
      for (const F of fighters.values()) hidden.push(F.rig.root, F.label, F.dcLabel, F.ring, F.blob, F.shield);
      const tex = reflectionProbe.capture(hidden);
      if (tex) scene.environment = tex;
    } catch { /* keep current environment */ }
  }
  if (chaosType && fx) {
    const col = chaosType === 'surge' ? 0xff4030 : chaosType === 'roulette' ? 0xffd040 : 0xa070ff;
    fx.ring(0, 0.06, 0, 13.4, col, 0.9, 0, 0.18); fx.ring(0, 0.07, 0, 5, col, 0.6, 0.15, 0.5);
    for (const F of fighters.values()) fx.burst(F.cur.x, 1.5, F.cur.z, col, 20, 4, 0.3, 0.7, 0.2);
  }
}

// ======================================================================
export function applyState(st) {
  if (!st) return;
  matchStatus = st.s;
  const now = performance.now();
  for (const p of st.p || []) {
    const F = fighters.get(p.id); if (!F) continue;
    F.target.x = p.x; F.target.y = p.y; F.target.z = p.z; F.target.f = p.f;
    F.flags = p; F.hp = p.hp;
    if (p.hp <= 0 && !F.ko) startKO(F, false);
    if (p.hp > 0 && F.ko) { F.ko = false; F.koT = 0; }
    if (p.la && p.lat != null && p.lat < F.lastLat - 1e-3 && p.lat < 0.35) {
      F.attackKey = p.la; F.attackT = p.lat;
      if (p.la === 'basic') F.rig.jab = F.rig.jab ? 0 : 1;
      const type = (HERO_ABIL[F.heroId] || {})[p.la];
      if (p.id === youId && (type === 'dash' || type === 'blink')) F.predPause = type === 'dash' ? 0.45 : 0.32;
    }
    if (p.lat != null) F.lastLat = p.lat;
    // reconcile local prediction against history
    if (p.id === youId && F.pred) reconcile(F, now);
  }
  fx.syncProjectiles(st.pr || [], (pr) => {
    const o = fighters.get(pr.o);
    if (pr.k === 'q') return 0xb44dff;
    if (o && o.weapon && o.heroId !== 'zen') return o.weapon.color;
    return o ? HERO_FX_COLOR[o.heroId] : 0x7ff6ff;
  });
}

function reconcile(F, now) {
  const P = F.pred, tg = F.target;
  let best = null, bd = Infinity;
  for (const h of P.hist) { if (now - h.t > 700) continue; const d = (h.x - tg.x) ** 2 + (h.z - tg.z) ** 2; if (d < bd) { bd = d; best = h; } }
  const ex = best ? tg.x - best.x : tg.x - P.x, ez = best ? tg.z - best.z : tg.z - P.z;
  if (Math.hypot(tg.x - P.x, tg.z - P.z) > 2.5 && Math.hypot(ex, ez) > 2.5) { P.x = tg.x; P.z = tg.z; P.hist.length = 0; P.cx = P.cz = 0; return; }
  P.cx = ex; P.cz = ez;
}

function predictLocal(F, dt, now) {
  const tg = F.target;
  if (!F.pred) F.pred = { x: F.cur.x, z: F.cur.z, hist: [], cx: 0, cz: 0 };
  const P = F.pred;
  const active = matchStatus === 'active' && !F.ko && !F.flags.hs && !F.flags.dc && F.predPause <= 0 && localInput.at > 0 && now - localInput.at < 1500;
  if (!active) {
    const k = 1 - Math.exp(-16 * dt); P.x += (tg.x - P.x) * k; P.z += (tg.z - P.z) * k;
    P.hist.length = 0; P.cx = P.cz = 0; return;
  }
  let mx = localInput.mx, mz = localInput.mz; const l = Math.hypot(mx, mz);
  if (l > 0.1) { const n = Math.max(1, l); P.x += mx / n * localInput.speed * dt; P.z += mz / n * localInput.speed * dt; }
  const ck = 1 - Math.exp(-9 * dt); const cx = P.cx * ck, cz = P.cz * ck;
  P.x += cx; P.z += cz; P.cx -= cx; P.cz -= cz;
  for (const h of P.hist) { h.x += cx; h.z += cz; }
  if (l <= 0.1 && now - localInput.movedAt > 300) { const k = 1 - Math.exp(-6 * dt); P.x += (tg.x - P.x) * k; P.z += (tg.z - P.z) * k; }
  // Match server-side obstacle collision for buttery-smooth zero-rubberband prediction
  const bodyR = 0.52;
  for (const ob of DEFAULT_OBSTACLES) {
    if (F.cur.y >= ob.h - 0.18) continue;
    const ox = P.x - ob.x, oz = P.z - ob.z;
    const od = Math.hypot(ox, oz) || 0.001;
    const minD = ob.r + bodyR;
    if (od < minD) {
      P.x = ob.x + (ox / od) * minD;
      P.z = ob.z + (oz / od) * minD;
    }
  }
  const d = Math.hypot(P.x, P.z); if (d > ARENA_R) { P.x *= ARENA_R / d; P.z *= ARENA_R / d; }
  P.hist.push({ t: now, x: P.x, z: P.z });
  while (P.hist.length > 2 && now - P.hist[0].t > 700) P.hist.shift();
}

function startKO(F, fromHit) {
  F.ko = true; F.koT = 0;
  slowmoT = 1.0; koFocus = F;
  const c = F.cur, col = HERO_FX_COLOR[F.heroId];
  fx.burst(c.x, 1.4, c.z, 0xffffff, 40, 10, 0.35, 0.8, 0.5);
  fx.burst(c.x, 1.4, c.z, col, 40, 8, 0.4, 0.9, 0.4);
  fx.ring(c.x, 0.06, c.z, 6, 0xffe0a0, 0.9, 0.15, 0.6);
  shake = Math.max(shake, 0.8); fovPunch = 1.4;
  arena.pulseRune(1.2);
}

// ======================================================================
const fxCol = (F) => F ? (F.weapon && F.heroId !== 'zen' ? F.weapon.color : HERO_FX_COLOR[F.heroId]) : 0xffffff;

export function onFx(e) {
  if (!fx || !e) return;
  const F = fighters.get(e.by);
  const col = F ? HERO_FX_COLOR[F.heroId] : 0xffffff;
  const hero = F?.heroId;
  const fac = e.facing ?? F?.cur.f ?? 0;
  const x = e.x ?? F?.cur.x ?? 0, z = e.z ?? F?.cur.z ?? 0;
  const y = F ? F.cur.y : 0;
  switch (e.kind) {
    case 'melee': {
      const big = hero === 'rex';
      fx.slash(x, y + (big ? 1.7 : 1.6), z, fac, fxCol(F), { scale: big ? 1.35 : 1.05, tilt: F?.rig.jab ? 0.45 : -0.45, dir: F?.rig.jab ? 1 : -1, dur: big ? 0.24 : 0.16, reach: -0.25 });
      break;
    }
    case 'flurry': {
      let n = 0;
      fx.emit(0.5, (dt, p) => { const k = Math.floor(p * 4.2); if (k > n && F) { n = k; fx.slash(F.cur.x, F.cur.y + 1.4 + (k % 2) * 0.35, F.cur.z, F.cur.f, col, { scale: 1.1, tilt: k % 2 ? 0.6 : -0.6, dir: k % 2 ? 1 : -1, dur: 0.14, reach: -0.2 }); fx.burst(F.cur.x + Math.cos(F.cur.f) * 1.4, F.cur.y + 1.5, F.cur.z + Math.sin(F.cur.f) * 1.4, col, 6, 4, 0.2, 0.25, 0.2); } });
      break;
    }
    case 'aoe': {
      if (!e.phase) { // wind-up
        if (hero === 'rex') fx.emit(0.25, () => { for (let i = 0; i < 3; i++) { const a = Math.random() * 6.28, r = 1.5 + Math.random() * 1.5; fx.spawn(x + Math.cos(a) * r, 0.2, z + Math.sin(a) * r, -Math.cos(a) * 5, 1.5, -Math.sin(a) * 5, 0xffa060, 0.3, 0.3, 0, 1); } });
        if (hero === 'nova') fx.ring(x, 0.06, z, 2.5, col, 0.3);
        break;
      }
      const R = e.radius || 3;
      arena.pulseRune(0.5);
      if (hero === 'rex') {
        fx.ring(x, 0.07, z, R * 1.15, 0xff7a2a, 0.55, 0.6); fx.ring(x, 0.09, z, R * 0.7, 0xffd080, 0.35);
        for (let i = 0; i < 16; i++) { const a = Math.random() * 6.28, s = 3 + Math.random() * 5; fx.chunk(0, x + Math.cos(a) * 0.6, 0.3, z + Math.sin(a) * 0.6, Math.cos(a) * s, 5 + Math.random() * 6, Math.sin(a) * s, 0.7 + Math.random() * 1.2, 1.4); }
        fx.ringBurst(x, 0.2, z, 0xd9a070, 26, 8, 0.6, 0.6);
        fx.burst(x, 0.4, z, 0xff8a2a, 30, 9, 0.32, 0.6, 1);
        shake = Math.max(shake, 0.6); fovPunch = Math.max(fovPunch, 1); radialBlur = Math.max(radialBlur, 0.72);
      } else if (hero === 'nova') {
        fx.ring(x, 0.07, z, R * 1.1, col, 0.5, 0.4);
        for (let i = 0; i < 40; i++) { const a = (i / 40) * 6.28, r = 0.6 + Math.random() * R * 0.8; fx.spawn(x + Math.cos(a) * r, 0.3 + Math.random() * 2, z + Math.sin(a) * r, -Math.sin(a) * 9, 1 + Math.random() * 2, Math.cos(a) * 9, i % 3 ? col : 0xffffff, 0.3, 0.5, 0.2, 2); }
        shake = Math.max(shake, 0.4); fovPunch = Math.max(fovPunch, 0.7);
      } else {
        fx.ring(x, 0.07, z, R * 1.1, 0x7ff6ff, 0.6, 0.5); fx.ring(x, 0.09, z, R * 0.6, 0xffffff, 0.4);
        for (let i = 0; i < 22; i++) { const a = (i / 22) * 6.28 + Math.random() * 0.2, r = R * (0.45 + Math.random() * 0.55); fx.chunk(1, x + Math.cos(a) * r, 0.1, z + Math.sin(a) * r, 0, 0, 0, 0.8 + Math.random() * 1.1, 0.9 + Math.random() * 0.3, 1, 2.6); }
        fx.ringBurst(x, 0.3, z, 0xbff8ff, 30, 7, 0.3, 0.7);
        shake = Math.max(shake, 0.3); fovPunch = Math.max(fovPunch, 0.5);
      }
      break;
    }
    case 'dash': {
      radialBlur = Math.max(radialBlur, 0.55);
      fx.ring(x, 0.06, z, 1.8, col, 0.3);
      fx.emit(0.34, () => { if (!F) return; const c = F.cur; for (let i = 0; i < 4; i++) fx.spawn(c.x + (Math.random() - 0.5) * 0.5, c.y + 0.4 + Math.random() * 2.2, c.z + (Math.random() - 0.5) * 0.5, -Math.cos(c.f) * 3, 0.3, -Math.sin(c.f) * 3, i % 2 ? col : 0xffd080, 0.38, 0.3, 0, 2); fx.spawn(c.x, 0.15, c.z, (Math.random() - 0.5) * 2, 1, (Math.random() - 0.5) * 2, 0xb89070, 0.5, 0.45, 0.3, 2); });
      break;
    }
    case 'blink': {
      radialBlur = Math.max(radialBlur, 0.65);
      fx.burst(x, 1.4, z, col, 18, 4, 0.35, 0.4, 0); fx.ring(x, 0.06, z, 1.6, col, 0.3);
      fx.emit(0.2, () => { if (!F) return; const c = F.cur; for (let i = 0; i < 5; i++) fx.spawn(c.x + (Math.random() - 0.5) * 0.4, c.y + 0.3 + Math.random() * 2.4, c.z + (Math.random() - 0.5) * 0.4, 0, 0, 0, i % 2 ? col : 0x29c6ff, 0.45, 0.35, 0, 0); });
      break;
    }
    case 'projectile': {
      const mx = x + Math.cos(fac) * 0.9, mz = z + Math.sin(fac) * 0.9;
      fx.burst(mx, y + 1.5, mz, e.key === 'q' ? 0xb44dff : fxCol(F), e.key === 'q' ? 18 : 8, 3.5, 0.3, 0.3, 0);
      break;
    }
    case 'rage': {
      fx.burst(x, 1.2, z, 0xff3a10, 40, 8, 0.4, 0.7, 0.2); fx.ring(x, 0.06, z, 4, 0xff4010, 0.6, 0.4);
      shake = Math.max(shake, 0.35); fovPunch = Math.max(fovPunch, 0.6);
      break;
    }
    case 'shield': {
      fx.ring(x, 0.06, z, 3, 0x6dffb0, 0.6, 0.3);
      fx.emit(0.8, () => { for (let i = 0; i < 2; i++) { const a = Math.random() * 6.28, r = Math.random() * 1.2; fx.spawn(x + Math.cos(a) * r, 0.2, z + Math.sin(a) * r, 0, 3 + Math.random() * 2, 0, 0x6dffb0, 0.3, 0.8, -0.05, 0.5); } });
      if (F) F.shieldPulse = 1;
      break;
    }
    case 'block': { if (F) F.shieldPulse = 1; fx.burst(x, 1.4, z, 0x7ff6ff, 16, 5, 0.25, 0.35, 0.3); break; }
    case 'dodge': { fx.burst(x, 1.3, z, 0xffffff, 12, 3, 0.4, 0.35, 0); break; }
    default: break;
  }
}

export function onHit(h) {
  if (!fx || !h) return;
  const V = fighters.get(h.to), A = fighters.get(h.by);
  const hero = A?.heroId;
  const col = A ? fxCol(A) : 0xffe14a;
  const y = (V ? V.cur.y : 0) + 1.55;
  if (V) { V.flash = 1; V.hitT = 0.32; }
  const heavy = h.dmg >= 18;
  fx.burst(h.x, y, h.z, 0xffffff, 8, 7, 0.3, 0.18, 0.2);
  fx.burst(h.x, y, h.z, col, heavy ? 30 : 18, heavy ? 10 : 7, 0.28, 0.45, 0.4);
  if (hero === 'rex') for (let i = 0; i < (heavy ? 6 : 3); i++) fx.chunk(0, h.x, y, h.z, (Math.random() - 0.5) * 6, 3 + Math.random() * 4, (Math.random() - 0.5) * 6, 0.5 + Math.random() * 0.5, 1);
  if (hero === 'zen') for (let i = 0; i < 4; i++) fx.chunk(1, h.x, y, h.z, (Math.random() - 0.5) * 5, 2 + Math.random() * 3, (Math.random() - 0.5) * 5, 0.35, 0.6, 0, 1.5);
  fx.ring(h.x, y - 1.5 + 0.06, h.z, heavy ? 2.4 : 1.4, col, 0.3);
  fx.damageNumber(h.x, y + 1.6, h.z, h.dmg, heavy ? '#ff4a3a' : '#ffe14a', h.combo || 0);
  shake = Math.max(shake, Math.min(0.55, 0.12 + h.dmg / 45));
  fovPunch = Math.max(fovPunch, Math.min(1, h.dmg / 22));
  radialBlur = Math.max(radialBlur, heavy ? 0.85 : 0.25);
  if (heavy) hitstopT = 0.07;
  if (V && h.hp <= 0 && !V.ko) startKO(V, true);
}

// ======================================================================
export function renderFrame() {
  if (!renderer) return;
  renderer.info.reset();
  const realDt = Math.min(clock.getDelta(), 0.1);
  frameTimes[ftIdx] = realDt; ftIdx = (ftIdx + 1) % frameTimes.length; ftCount = Math.min(ftCount + 1, frameTimes.length);
  const now = performance.now();
  // time scale: hit-stop + KO slow motion (visual only)
  if (slowmoT > 0) slowmoT -= realDt;
  if (hitstopT > 0) hitstopT -= realDt;
  const wantScale = hitstopT > 0 ? 0.08 : slowmoT > 0 ? 0.42 : 1;
  timeScale += (wantScale - timeScale) * Math.min(1, realDt * (wantScale < timeScale ? 40 : 14));
  const dt = Math.min(0.1, realDt) * timeScale;
  visualTime += dt;
  const t = visualTime;

  adaptQuality(realDt);

  const pts = [];
  const kPos = 1 - Math.exp(-15 * realDt), kRot = 1 - Math.exp(-14 * realDt);
  for (const F of fighters.values()) {
    const c = F.cur, tg = F.target;
    const px = c.x, py = c.y, pz = c.z;
    if (F.predPause > 0) F.predPause -= realDt;
    if (F.id === youId) { predictLocal(F, realDt, now); c.x = F.pred.x; c.z = F.pred.z; }
    else { c.x += (tg.x - c.x) * kPos; c.z += (tg.z - c.z) * kPos; }
    c.y += (tg.y - c.y) * Math.min(1, kPos * 1.4);
    let df = tg.f - c.f; df = Math.atan2(Math.sin(df), Math.cos(df)); c.f += df * kRot;
    // velocity estimate for animation
    if (realDt > 0) {
      const ivx = (c.x - px) / realDt, ivz = (c.z - pz) / realDt, ivy = (c.y - py) / realDt;
      const kv = 1 - Math.exp(-12 * realDt);
      F.vel.x += (ivx - F.vel.x) * kv; F.vel.z += (ivz - F.vel.z) * kv; F.vy += (ivy - F.vy) * kv;
    }
    let speed = Math.hypot(F.vel.x, F.vel.z);
    if (!F.flags.mv && speed < 1.2) speed = 0;
    const fwd = F.vel.x * Math.cos(c.f) + F.vel.z * Math.sin(c.f);
    const side = -F.vel.x * Math.sin(c.f) + F.vel.z * Math.cos(c.f);
    const R = F.rig;
    R.root.position.set(c.x, c.y, c.z);
    R.root.rotation.y = -c.f;
    F.attackT += dt; F.hitT = Math.max(0, F.hitT - dt);
    if (F.ko) F.koT += dt;
    const hitW = F.flags.hs ? Math.max(0.75, F.hitT / 0.32) : Math.min(1, F.hitT / 0.2);
    if (R.isGlb) {
      animateHeroGlb(R, { dt, t, speed, fwd, side, air: c.y > 0.08, vy: F.vy, attackKey: F.attackKey, attackT: F.attackT, hitW: F.ko ? 0 : hitW, ko: F.ko, koT: F.koT, maxSpeed: F.maxSpeed, cheer: matchStatus === 'finished' && !F.ko });
    } else {
      animateHero(R, { dt, t, speed, fwd, air: c.y > 0.08, vy: F.vy, attackKey: F.attackKey, attackT: F.attackT, hitW: F.ko ? 0 : hitW, ko: F.ko, koT: F.koT, maxSpeed: F.maxSpeed });
    }
    if (F.weapon) F.weapon.update(t, dt);
    // shader-driven status looks
    F.flash = Math.max(0, F.flash - realDt * 7);
    const sh = R.shared;
    sh.uFlash.value = F.flash * 0.6;
    if (F.flags.rg) { sh.uRim.value.setRGB(2.2, 0.35, 0.1); sh.uRimStr.value = 1.1 + Math.sin(t * 18) * 0.35; }
    else if (F.flags.sl) { sh.uRim.value.setRGB(0.4, 0.9, 2.0); sh.uRimStr.value = 1.0; }
    else if (chaosType === 'surge') { sh.uRim.value.setRGB(1.6, 0.3, 0.25); sh.uRimStr.value = 0.8; }
    else { sh.uRim.value.set(F.heroId === 'rex' ? 0xff8a65 : F.heroId === 'nova' ? 0x45d2ff : 0xb870ff); sh.uRimStr.value = F.heroId === 'zen' ? 0.55 : 0.5; }
    setGhost(R, !!F.flags.dc);
    R.root.visible = !(F.flags.iv && Math.floor(now / 50) % 2 === 0);
    // rage embers
    if (F.flags.rg && Math.random() < 0.8) fx.spawn(c.x + (Math.random() - 0.5) * 1, c.y + 0.3 + Math.random() * 2, c.z + (Math.random() - 0.5) * 1, 0, 2 + Math.random() * 2, 0, Math.random() < 0.5 ? 0xff3a10 : 0xffa020, 0.35, 0.5, -0.1, 1);
    if (F.flags.sl && Math.random() < 0.3) fx.spawn(c.x + (Math.random() - 0.5) * 1.2, c.y + Math.random() * 2.5, c.z + (Math.random() - 0.5) * 1.2, 0, -0.5, 0, 0xbff8ff, 0.2, 0.6, 0.1, 1);
    // shield bubble
    F.shieldPulse = Math.max(0, F.shieldPulse - dt * 3);
    F.shield.visible = !!F.flags.sh || F.shieldPulse > 0.05;
    if (F.shield.visible) {
      F.shield.position.set(c.x, c.y + 1.45, c.z);
      F.shield.scale.setScalar(1 + Math.sin(t * 8) * 0.03 + F.shieldPulse * 0.15);
      F.shield.material.uniforms.uTime.value = t; F.shield.material.uniforms.uAlpha.value = (F.flags.sh ? 1 : 0) + F.shieldPulse;
      F.shield.material.uniforms.uColor.value.setRGB(0.5, 2.0, 1.6);
    }
    // ground decals + labels
    F.ring.position.set(c.x, 0.03, c.z); F.ring.rotation.z = c.f; F.ring.visible = !F.ko;
    F.blob.position.set(c.x, 0.02, c.z); F.blob.scale.setScalar(Math.max(0.35, 1 - c.y * 0.12));
    const ly = c.y + F.headY + 0.9;
    F.label.position.set(c.x, ly, c.z);
    F.label.material.opacity = F.flags.dc ? 0.45 : 1;
    F.dcLabel.visible = !!F.flags.dc;
    if (F.dcLabel.visible) { F.dcLabel.position.set(c.x, ly + 0.75 + Math.sin(now / 300) * 0.08, c.z); F.dcLabel.material.opacity = 0.65 + Math.sin(now / 160) * 0.35; }
    pts.push(c);
  }

  fx.update(dt, t, lowGrav);
  arena.update(t, dt);

  updateCamera(realDt, t, pts);
  chaosSurgeAmt += ((chaosType === 'surge' ? 1 : 0) - chaosSurgeAmt) * Math.min(1, realDt * 2.5);
  chaosLowAmt += ((chaosType === 'lowgrav' ? 1 : 0) - chaosLowAmt) * Math.min(1, realDt * 2.5);
  radialBlur = Math.max(0, radialBlur - realDt * 3.8);

  if (TIERS[quality].post && postPipeline) {
    camera.layers.disable(1); // overlay text is drawn after post
    postPipeline.render({
      t,
      dt: realDt,
      radialBlur,
      surge: chaosSurgeAmt,
      lowGrav: chaosLowAmt,
      bloomStrength: 0.28 + chaosSurgeAmt * 0.16 + Math.min(0.22, fovPunch * 0.12),
      exposure: 1.02 + chaosSurgeAmt * 0.06,
    });
  } else {
    camera.layers.enable(1);
    renderer.render(scene, camera);
  }
}

let debugCam = null;
export function debugCamera(pos, look) {
  debugCam = pos ? { pos: new THREE.Vector3(...pos), look: new THREE.Vector3(...look) } : null;
  if (postPipeline) postPipeline.resetHistory();
}
function updateCamera(dt, t, pts) {
  if (debugCam) {
    camera.position.copy(debugCam.pos);
    camera.lookAt(debugCam.look);
    const fx = debugCam.look.x - debugCam.pos.x, fz = debugCam.look.z - debugCam.pos.z;
    const fl = Math.hypot(fx, fz) || 1;
    camBasis.fx = fx / fl; camBasis.fz = fz / fl;
    camBasis.rx = -camBasis.fz; camBasis.rz = camBasis.fx;
    return;
  }
  const want = _v;
  const me = youId ? fighters.get(youId) : null;
  let foe = null;
  if (me) { for (const F of fighters.values()) if (F.id !== youId) { foe = F; break; } }

  if (me && foe && !(koFocus && slowmoT > 0)) {
    // Closer over-the-shoulder third-person duel camera (inspired by Broskis RTVIEW)
    const dx = foe.cur.x - me.cur.x;
    const dz = foe.cur.z - me.cur.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.9) {
      const kAx = 1 - Math.exp(-7 * dt);
      const nx = dx / dist, nz = dz / dist;
      camAxisX += (nx - camAxisX) * kAx;
      camAxisZ += (nz - camAxisZ) * kAx;
      const al = Math.hypot(camAxisX, camAxisZ) || 1;
      camAxisX /= al; camAxisZ /= al;
    }
    const ux = camAxisX, uz = camAxisZ;
    const rx = -uz, rz = ux; // right vector on XZ plane

    const camBack = Math.max(5.8, Math.min(8.4, 5.2 + dist * 0.22));
    const camSide = 1.42;
    let cx = me.cur.x - ux * camBack + rx * camSide;
    let cz = me.cur.z - uz * camBack + rz * camSide;
    let cy = 3.25 + me.cur.y * 0.45;
    // Gently lift/nudge camera away from tall arena pillars so sightlines stay clear
    for (const ob of DEFAULT_OBSTACLES) {
      if (ob.kind !== 'pillar') continue;
      const dxo = cx - ob.x, dzo = cz - ob.z;
      const doDist = Math.hypot(dxo, dzo);
      if (doDist < ob.r + 1.55) {
        const push = (ob.r + 1.55 - doDist);
        const nx = doDist > 0.01 ? dxo / doDist : -ux;
        const nz = doDist > 0.01 ? dzo / doDist : -uz;
        cx += nx * push * 0.7;
        cz += nz * push * 0.7;
        cy += push * 0.85;
      }
    }
    // Gently pull closer/higher if behind arena rim so view stays unobstructed
    const cr = Math.hypot(cx, cz);
    if (cr > 16.5) {
      const pull = 16.5 / cr;
      cx *= pull; cz *= pull;
      cy += (cr - 16.5) * 0.35;
    }
    want.set(cx, Math.min(cy, 7.2), cz);
    camera.position.lerp(want, 1 - Math.exp(-6.5 * dt));

    const aimT = 0.62;
    const lx = me.cur.x + dx * aimT;
    const lz = me.cur.z + dz * aimT;
    const ly = 1.42 + me.cur.y * 0.25 + foe.cur.y * 0.28;
    camLook.lerp(_look.set(lx, ly, lz), 1 - Math.exp(-9.5 * dt));

    // Update horizontal basis for camera-relative WASD input
    camBasis.fx = ux; camBasis.fz = uz;
    camBasis.rx = rx; camBasis.rz = rz;
  } else if (pts.length) {
    let tx = 0, tz = 0, spread = 8;
    for (const p of pts) { tx += p.x; tz += p.z; }
    tx /= pts.length; tz /= pts.length;
    if (pts.length === 2) spread = Math.hypot(pts[0].x - pts[1].x, (pts[0].z - pts[1].z) * 1.4);
    let dist = Math.max(8.5, Math.min(18, 6.2 + spread * 0.78));
    if (koFocus && slowmoT > 0) { tx += (koFocus.cur.x - tx) * 0.65; tz += (koFocus.cur.z - tz) * 0.65; dist *= 0.65; }
    else if (slowmoT <= 0) koFocus = null;
    want.set(tx * 0.88, 2.8 + dist * 0.48, tz * 0.8 + dist * 0.85);
    camera.position.lerp(want, 1 - Math.exp(-4.0 * dt));
    camLook.lerp(_look.set(tx * 0.92, 1.42, tz * 0.92 - 0.3), 1 - Math.exp(-6.0 * dt));
    camBasis.fx = 0; camBasis.fz = -1; camBasis.rx = 1; camBasis.rz = 0;
  } else {
    // Menu / orbit showcase showing arena obstacles + lighting
    want.set(Math.sin(t * 0.08) * 21, 8.8 + Math.sin(t * 0.14) * 1.2, Math.cos(t * 0.08) * 21);
    camera.position.lerp(want, 1 - Math.exp(-1.5 * dt));
    camLook.lerp(_look.set(0, 1.4, 0), 1 - Math.exp(-3 * dt));
    camBasis.fx = 0; camBasis.fz = -1; camBasis.rx = 1; camBasis.rz = 0;
  }
  shake = Math.max(0, shake - dt * 1.8);
  fovPunch = Math.max(0, fovPunch - dt * 4.5);
  const s = shake * shake * 0.55;
  camera.lookAt(camLook.x + Math.sin(t * 61) * s, camLook.y + Math.sin(t * 53 + 1) * s, camLook.z + Math.sin(t * 47 + 2) * s * 0.5);
  const fov = BASE_FOV - fovPunch * 3.2;
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); updatePointScale(); }
}
const _look = new THREE.Vector3();

// Debug/perf introspection (not part of the gameplay contract).
export function debugInfo() {
  const perFighter = [...fighters.values()].map(F => { let n = 0; F.rig.root.traverse(o => { if (o.isMesh) n++; }); return n; });
  return { perFighter, ids: [...fighters.keys()], you: youId, quality, fps: getFps(), calls: renderer?.info.render.calls, triangles: renderer?.info.render.triangles, resScale, geometries: renderer?.info.memory.geometries, textures: renderer?.info.memory.textures };
}
