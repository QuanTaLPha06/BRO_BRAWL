// Three.js renderer: Skyforge Stadium arena, procedural heroes, weapons and FX.
import * as THREE from 'three';

const ARENA_R = 13;
let renderer, scene, camera, clock;
const fighters = new Map(); // id -> {group, parts, heroId, ...}
const projMeshes = new Map();
const fxList = [];
let shake = 0;
let lowGrav = false;
const torches = [];
let centerRing;

const HERO_LOOK = {
  rex:  { skin: 0xe0a47a, shirt: 0xd8302a, pants: 0x26262c, shoes: 0xe8e8e8, hair: 0x5a2a12, band: 0xe83a2a, glove: 0x1b1b1b, scale: 1.12 },
  nova: { skin: 0xf1c3a0, shirt: 0x2a1640, pants: 0x1d1530, shoes: 0x9b4dff, hair: 0x8b3dff, band: 0x29c6ff, glove: 0x9b4dff, scale: 0.95 },
  zen:  { skin: 0xd9a986, shirt: 0x0f2338, pants: 0x101a2a, shoes: 0x19d3e6, hair: 0x101018, band: 0x19d3e6, glove: 0x19d3e6, scale: 1.0 },
};

export function initRenderer(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  scene = new THREE.Scene();
  scene.background = skyTexture();
  scene.fog = new THREE.Fog(0x6a5aa8, 40, 95);

  camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 300);
  camera.position.set(0, 14, 20);
  camera.lookAt(0, 0, 0);
  clock = new THREE.Clock();

  scene.add(new THREE.HemisphereLight(0xbfb2ff, 0x3a2a50, 1.1));
  const sun = new THREE.DirectionalLight(0xffe2c0, 2.2);
  sun.position.set(12, 24, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 1, far: 70 });
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  buildArena();
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function skyTexture() {
  return canvasTex(16, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#2b1f6e'); gr.addColorStop(0.45, '#7b5fd0'); gr.addColorStop(0.7, '#f0a0c8'); gr.addColorStop(1, '#ffd6a8');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}

function stoneTexture() {
  const t = canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#6d5a7e'; g.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    // concentric flagstone rings
    for (let ring = 0; ring < 9; ring++) {
      const r0 = ring * 58, r1 = r0 + 58;
      const n = 6 + ring * 5;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2 + ring * 0.3, a1 = ((i + 1) / n) * Math.PI * 2 + ring * 0.3;
        const l = 38 + Math.random() * 14;
        g.fillStyle = `hsl(${265 + Math.random() * 20}, ${14 + Math.random() * 10}%, ${l}%)`;
        g.beginPath(); g.arc(cx, cy, r1 - 3, a0 + 0.01, a1 - 0.01); g.arc(cx, cy, r0 + 3, a1 - 0.01, a0 + 0.01, true); g.closePath(); g.fill();
      }
    }
    // cracks + moss specks
    for (let i = 0; i < 900; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(20,10,30,.25)' : 'rgba(90,160,80,.18)'; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 4, 2 + Math.random() * 4); }
    // glowing runes on ring 3
    g.strokeStyle = 'rgba(80,200,255,.55)'; g.lineWidth = 3;
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; const r = 200; g.beginPath(); g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); g.lineTo(cx + Math.cos(a + .12) * (r + 30), cy + Math.sin(a + .12) * (r + 30)); g.stroke(); }
  });
  return t;
}

function buildArena() {
  const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTexture(), roughness: 0.92 });
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x4a3c5c, roughness: 1, flatShading: true });
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x4f8a45, roughness: 1, flatShading: true });

  // main platform
  const top = new THREE.Mesh(new THREE.CylinderGeometry(ARENA_R + 1.2, ARENA_R + 1.2, 0.6, 72), [new THREE.MeshStandardMaterial({ color: 0x544463, roughness: 1 }), stoneMat, stoneMat]);
  top.position.y = -0.3; top.receiveShadow = true; scene.add(top);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(ARENA_R + 1.2, 4, 10, 24, 3), rockMat);
  base.position.y = -5.6; scene.add(base);
  // jagged rocks under the platform
  for (let i = 0; i < 26; i++) {
    const r = new THREE.Mesh(new THREE.DodecahedronGeometry(1 + Math.random() * 2.2, 0), rockMat);
    const a = Math.random() * Math.PI * 2, d = 4 + Math.random() * 9;
    r.position.set(Math.cos(a) * d, -3 - Math.random() * 8, Math.sin(a) * d); r.rotation.set(Math.random() * 3, Math.random() * 3, 0); scene.add(r);
  }
  // rim wall segments with gaps
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x5e4d70, roughness: 0.95, flatShading: true });
  for (let i = 0; i < 24; i++) {
    if (i % 6 === 0) continue;
    const a = (i / 24) * Math.PI * 2;
    const w = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.9 + Math.random() * 0.3, 0.8), wallMat);
    w.position.set(Math.cos(a) * (ARENA_R + 0.9), 0.4, Math.sin(a) * (ARENA_R + 0.9));
    w.rotation.y = -a + Math.PI / 2; w.castShadow = true; w.receiveShadow = true; scene.add(w);
  }
  // glowing centre ring
  centerRing = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x3fd8ff, transparent: true, opacity: 0.85 });
  for (const [r, t] of [[3.2, 0.09], [2.4, 0.05], [1.2, 0.07]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, t, 8, 72), ringMat);
    ring.rotation.x = -Math.PI / 2; centerRing.add(ring);
  }
  const star = new THREE.Mesh(new THREE.CircleGeometry(0.9, 5), new THREE.MeshBasicMaterial({ color: 0xffd36a, transparent: true, opacity: 0.8 }));
  star.rotation.x = -Math.PI / 2; centerRing.add(star);
  centerRing.position.y = 0.02; scene.add(centerRing);

  // towers with banners + torches
  const bannerColors = [0x8b3dff, 0x29c6ff, 0xff3da5, 0x8b3dff, 0x29c6ff, 0xff3da5];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const d = ARENA_R + 6.5;
    const tower = new THREE.Group();
    const col = new THREE.Mesh(new THREE.BoxGeometry(1.8, 7, 1.8), wallMat); col.position.y = 3.5; col.castShadow = true; tower.add(col);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.6, 2.4), rockMat); cap.position.y = 7.2; tower.add(cap);
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 3.6), new THREE.MeshStandardMaterial({ color: bannerColors[i], emissive: bannerColors[i], emissiveIntensity: 0.55, side: THREE.DoubleSide }));
    banner.position.set(0, 4.3, 0.95); tower.add(banner);
    const rune = new THREE.Mesh(new THREE.CircleGeometry(0.35, 4), new THREE.MeshBasicMaterial({ color: 0xffffff })); rune.position.set(0, 4.8, 0.97); tower.add(rune);
    // torch
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.2, 0.4, 8), rockMat); bowl.position.set(0, 7.7, 0); tower.add(bowl);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.9, 8), new THREE.MeshBasicMaterial({ color: 0xffa31a })); flame.position.set(0, 8.3, 0); tower.add(flame);
    const light = new THREE.PointLight(0xff9a3a, 8, 14, 1.6); light.position.set(0, 8.4, 0); tower.add(light);
    torches.push({ flame, light, seed: Math.random() * 10 });
    tower.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
    tower.lookAt(0, 0, 0);
    scene.add(tower);
  }

  // floating islands + clouds
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, roughness: 1 });
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2, d = 30 + Math.random() * 30;
    const isl = new THREE.Group();
    const rock = new THREE.Mesh(new THREE.ConeGeometry(2 + Math.random() * 2.5, 4 + Math.random() * 4, 7), rockMat); rock.rotation.x = Math.PI; rock.position.y = -2; isl.add(rock);
    const grass = new THREE.Mesh(new THREE.CylinderGeometry(2.3 + Math.random() * 2.2, 2.3, 0.6, 7), grassMat); isl.add(grass);
    isl.position.set(Math.cos(a) * d, -6 + Math.random() * 14, Math.sin(a) * d);
    isl.userData.bob = Math.random() * 6;
    scene.add(isl); torches.push({ island: isl });
  }
  for (let i = 0; i < 40; i++) {
    const c = new THREE.Group();
    for (let j = 0; j < 4; j++) { const s = new THREE.Mesh(new THREE.SphereGeometry(1.5 + Math.random() * 2, 10, 8), cloudMat); s.position.set(j * 2 - 3, Math.random(), Math.random() * 1.5); c.add(s); }
    const a = Math.random() * Math.PI * 2, d = 22 + Math.random() * 45;
    c.position.set(Math.cos(a) * d, -14 + Math.random() * 10, Math.sin(a) * d);
    scene.add(c);
  }
}

// ---------- heroes ----------
function mat(color, extra = {}) { return new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...extra }); }

function buildHero(heroId, weapon) {
  const L = HERO_LOOK[heroId] || HERO_LOOK.rex;
  const g = new THREE.Group();
  const body = new THREE.Group(); g.add(body);
  const add = (geo, m, x, y, z, parent = body) => { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = true; parent.add(me); return me; };

  // legs (pivot at hip)
  const legs = [];
  for (const s of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(0, 0.95, s * 0.2); body.add(hip);
    add(new THREE.CapsuleGeometry(0.15, 0.55, 4, 8), mat(L.pants), 0, -0.4, 0, hip);
    add(new THREE.BoxGeometry(0.42, 0.18, 0.24), mat(L.shoes), 0.06, -0.85, 0, hip);
    legs.push(hip);
  }
  add(new THREE.BoxGeometry(0.42, 0.22, 0.62), mat(L.pants), 0, 1.0, 0); // hips
  const torso = add(new THREE.CapsuleGeometry(0.3, 0.45, 4, 10), mat(L.shirt), 0, 1.45, 0);
  torso.scale.set(0.9, 1, 1.15);
  add(new THREE.BoxGeometry(0.44, 0.08, 0.64), mat(0x2b1a10), 0, 1.12, 0); // belt
  // arms (pivot at shoulder)
  const arms = [];
  for (const s of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(0, 1.72, s * 0.42); body.add(sh);
    add(new THREE.CapsuleGeometry(0.11, 0.45, 4, 8), mat(heroId === 'nova' ? L.skin : L.shirt), 0, -0.3, 0, sh);
    add(new THREE.SphereGeometry(0.14, 10, 8), mat(L.glove), 0, -0.62, 0, sh);
    arms.push(sh);
  }
  // head
  const head = new THREE.Group(); head.position.set(0, 2.15, 0); body.add(head);
  add(new THREE.SphereGeometry(0.32, 18, 14), mat(L.skin), 0, 0, 0, head);
  for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.045, 8, 6), mat(0x111111), 0.29, 0.03, s * 0.11, head); // eyes
  const hair = add(new THREE.SphereGeometry(0.34, 16, 12, 0, Math.PI * 2, 0, Math.PI / 1.9), mat(L.hair), -0.03, 0.04, 0, head);
  hair.rotation.z = 0.35;
  if (heroId === 'rex') {
    for (let i = 0; i < 6; i++) { const sp = add(new THREE.ConeGeometry(0.09, 0.32, 6), mat(L.hair), -0.12 + Math.random() * 0.1, 0.32, -0.2 + i * 0.08, head); sp.rotation.z = 0.6; }
    add(new THREE.TorusGeometry(0.33, 0.05, 6, 20), mat(L.band), 0, 0.12, 0, head).rotation.x = Math.PI / 2;
    const tail = add(new THREE.BoxGeometry(0.4, 0.06, 0.1), mat(L.band), -0.45, 0.1, 0.05, head); tail.rotation.z = -0.4;
  } else if (heroId === 'nova') {
    for (const s of [-1, 1]) { add(new THREE.SphereGeometry(0.16, 10, 8), mat(L.hair), -0.12, 0.28, s * 0.3, head); const pt = add(new THREE.CapsuleGeometry(0.1, 0.5, 4, 8), mat(s > 0 ? L.band : L.hair), -0.2, -0.05, s * 0.42, head); pt.rotation.x = s * 0.4; }
  } else {
    add(new THREE.BoxGeometry(0.1, 0.12, 0.6), mat(L.band, { emissive: L.band, emissiveIntensity: 1.5 }), 0.27, 0.04, 0, head); // glowing visor
    const hood = add(new THREE.SphereGeometry(0.4, 14, 10, 0, Math.PI * 2, 0, Math.PI / 1.7), mat(L.shirt), -0.06, 0.02, 0, head); hood.rotation.z = 0.5;
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.05, 0.5, 0.05), mat(L.band, { emissive: L.band, emissiveIntensity: 1.2 }), 0.3, 1.45 - 2.15, s * 0.15, head);
  }
  g.scale.setScalar(L.scale * 1.25);

  // weapon in right hand
  let weaponMesh = null;
  if (weapon) { weaponMesh = buildWeapon(weapon); weaponMesh.position.set(0.05, -0.65, 0); arms[1].add(weaponMesh); }

  // aura (rage) / shield bubble / ground ring
  const shield = new THREE.Mesh(new THREE.SphereGeometry(1.4, 24, 16), new THREE.MeshBasicMaterial({ color: 0x5ff3ff, transparent: true, opacity: 0.25, depthWrite: false }));
  shield.position.y = 1.2; shield.visible = false; g.add(shield);
  const aura = new THREE.PointLight(0xff3010, 0, 5); aura.position.y = 1.2; g.add(aura);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.78, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03;
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.7, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.02;
  return { group: g, body, legs, arms, head, shield, aura, ring, blob, weaponMesh };
}

function buildWeapon(w) {
  const color = new THREE.Color(w.color || '#ffb020');
  const m = new THREE.MeshStandardMaterial({ color, metalness: 0.5, roughness: 0.35 });
  const glow = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x222233, metalness: 0.6, roughness: 0.4 });
  const g = new THREE.Group();
  const add = (geo, mm, x, y, z) => { const me = new THREE.Mesh(geo, mm); me.position.set(x, y, z); me.castShadow = true; g.add(me); return me; };
  switch (w.archetype) {
    case 'heavy_melee': add(new THREE.CylinderGeometry(0.05, 0.05, 1.1), dark, 0, -0.4, 0); add(new THREE.BoxGeometry(0.5, 0.35, 0.35), m, 0, -0.95, 0); break;
    case 'light_melee': add(new THREE.BoxGeometry(0.06, 0.25, 0.06), dark, 0, -0.1, 0); add(new THREE.BoxGeometry(0.05, 0.8, 0.12), glow, 0, -0.6, 0); break;
    case 'projectile': add(new THREE.BoxGeometry(0.12, 0.25, 0.12), dark, 0, -0.1, 0); add(new THREE.CylinderGeometry(0.09, 0.12, 0.7), m, 0.3, -0.25, 0).rotation.z = Math.PI / 2; break;
    case 'energy': add(new THREE.CylinderGeometry(0.16, 0.2, 0.8, 10), m, 0.25, -0.2, 0).rotation.z = Math.PI / 2; add(new THREE.TorusGeometry(0.18, 0.04, 6, 16), glow, 0.62, -0.2, 0).rotation.y = Math.PI / 2; break;
    case 'sonic': add(new THREE.TorusGeometry(0.3, 0.05, 6, 20, Math.PI), m, 0, -0.2, 0); add(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 14), glow, 0, -0.5, 0.3).rotation.x = Math.PI / 2; add(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 14), glow, 0, -0.5, -0.3).rotation.x = Math.PI / 2; break;
    case 'shield': add(new THREE.CylinderGeometry(0.5, 0.5, 0.08, 20), m, 0, -0.3, 0.2).rotation.x = Math.PI / 2; add(new THREE.CircleGeometry(0.2, 5), glow, 0, -0.3, 0.25); break;
    case 'gravity': add(new THREE.SphereGeometry(0.28, 16, 12), glow, 0, -0.4, 0); add(new THREE.TorusGeometry(0.42, 0.03, 6, 24), m, 0, -0.4, 0).rotation.x = 1.2; break;
    default: add(new THREE.CylinderGeometry(0.03, 0.03, 1.2), m, 0, -0.55, 0); add(new THREE.ConeGeometry(0.06, 0.25, 8), glow, 0, -1.25, 0).rotation.z = Math.PI;
  }
  return g;
}

function nameSprite(text, color) {
  const tex = canvasTex(256, 64, (g, w, h) => {
    g.font = 'bold 34px Rajdhani, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(10,6,30,.75)'; const tw = g.measureText(text).width + 24;
    g.beginPath(); g.roundRect((w - tw) / 2, 8, tw, 48, 12); g.fill();
    g.fillStyle = color; g.fillText(text, w / 2, 33);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  s.scale.set(2.4, 0.6, 1); s.position.y = 2.9; s.renderOrder = 10;
  return s;
}

export function setFighters(list, youId) {
  for (const f of fighters.values()) { scene.remove(f.group); scene.remove(f.ring); scene.remove(f.blob); }
  fighters.clear();
  list.forEach((p, i) => {
    const h = buildHero(p.hero, p.weapon);
    const col = i === 0 ? '#ff5a3a' : '#3ab8ff';
    const label = nameSprite(`${i === 0 ? 'P1' : 'P2'} ${p.name}${p.id === youId ? ' (you)' : ''}`, col);
    h.group.add(label);
    h.ring.material.color.set(col);
    scene.add(h.group); scene.add(h.ring); scene.add(h.blob);
    h.group.position.set(i === 0 ? -6 : 6, 0, 0);
    fighters.set(p.id, { ...h, heroId: p.hero, target: { x: i === 0 ? -6 : 6, y: 0, z: 0, f: 0 }, cur: { x: i === 0 ? -6 : 6, y: 0, z: 0, f: 0 }, flash: 0, swing: 0, lastLat: 99, phase: 0, moving: false, hp: 1, flags: {} });
  });
}

export function applyState(st) {
  for (const p of st.p) {
    const f = fighters.get(p.id); if (!f) continue;
    f.target = { x: p.x, y: p.y, z: p.z, f: p.f };
    f.moving = p.mv; f.hp = p.hp; f.flags = p;
    if (p.lat < f.lastLat && p.lat < 0.2) f.swing = 1; // new ability used -> swing animation
    f.lastLat = p.lat;
  }
  // projectiles
  const seen = new Set();
  for (const pr of st.pr) {
    seen.add(pr.id);
    let m = projMeshes.get(pr.id);
    if (!m) {
      const big = pr.k === 'q';
      m = new THREE.Group();
      const core = new THREE.Mesh(new THREE.SphereGeometry(pr.r * 0.7, 16, 12), new THREE.MeshBasicMaterial({ color: big ? 0xb44dff : 0x7ff6ff }));
      const halo = new THREE.Mesh(new THREE.SphereGeometry(pr.r * 1.25, 16, 12), new THREE.MeshBasicMaterial({ color: big ? 0x8b3dff : 0x19d3e6, transparent: true, opacity: 0.35, depthWrite: false }));
      m.add(core, halo, new THREE.PointLight(big ? 0xb44dff : 0x19d3e6, 6, 6));
      m.position.set(pr.x, pr.y, pr.z);
      scene.add(m); projMeshes.set(pr.id, m);
    }
    m.userData.target = pr;
  }
  for (const [id, m] of projMeshes) if (!seen.has(id)) { burst(m.position.x, m.position.y, m.position.z, 0x7ff6ff, 10); scene.remove(m); projMeshes.delete(id); }
}

export function setLowGravity(on) { lowGrav = on; }

// ---------- FX ----------
function burst(x, y, z, color, n = 16, speed = 6) {
  const geo = new THREE.SphereGeometry(0.09, 6, 4);
  const m = new THREE.MeshBasicMaterial({ color, transparent: true });
  for (let i = 0; i < n; i++) {
    const p = new THREE.Mesh(geo, m.clone());
    p.position.set(x, y, z);
    const a = Math.random() * Math.PI * 2, e = Math.random() * 1.2;
    p.userData = { v: new THREE.Vector3(Math.cos(a) * speed * Math.random(), Math.sin(e) * speed, Math.sin(a) * speed * Math.random()), life: 0.6 };
    scene.add(p); fxList.push(p);
  }
}

function shockwave(x, z, radius, color) {
  const m = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, 0.08, z);
  m.userData = { life: 0.45, max: 0.45, grow: radius };
  scene.add(m); fxList.push(m);
}

function damageNumber(x, z, dmg, color) {
  const tex = canvasTex(128, 64, (g, w, h) => {
    g.font = 'bold 46px Bangers, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 6; g.strokeStyle = '#000'; g.strokeText('-' + dmg, w / 2, h / 2); g.fillStyle = color; g.fillText('-' + dmg, w / 2, h / 2);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(1.6, 0.8, 1); s.position.set(x, 2.8, z); s.renderOrder = 11;
  s.userData = { life: 0.9, rise: 1.6, sprite: true };
  scene.add(s); fxList.push(s);
}

export function onFx(fx) {
  const f = fighters.get(fx.by);
  const col = f ? ({ rex: 0xff6a2a, nova: 0xc77dff, zen: 0x5ff3ff }[f.heroId]) : 0xffffff;
  if (fx.kind === 'aoe' && fx.phase === 'impact') { shockwave(fx.x, fx.z, fx.radius || 3, col); burst(fx.x, 0.3, fx.z, col, 26, 8); shake = Math.max(shake, 0.35); }
  else if (fx.kind === 'dash' || fx.kind === 'blink') { burst(fx.x, 1, fx.z, col, 14, 4); }
  else if (fx.kind === 'rage') { burst(fx.x, 1.2, fx.z, 0xff2a00, 30, 7); }
  else if (fx.kind === 'shield') { burst(fx.x, 1.2, fx.z, 0x6dff9a, 24, 5); }
  else if (fx.kind === 'block') { burst(fx.x, 1.2, fx.z, 0x5ff3ff, 12, 5); }
  else if (fx.kind === 'dodge') { burst(fx.x, 1.2, fx.z, 0xffffff, 8, 3); }
}

export function onHit(h) {
  const f = fighters.get(h.to);
  if (f) f.flash = 0.12;
  burst(h.x, 1.3, h.z, 0xffe14a, 18, 7);
  damageNumber(h.x, h.z, h.dmg, h.dmg >= 20 ? '#ff4a3a' : '#ffe14a');
  shake = Math.max(shake, Math.min(0.5, h.dmg / 50));
}

// ---------- frame ----------
export function renderFrame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  const k = 1 - Math.exp(-18 * dt);
  const pts = [];
  for (const f of fighters.values()) {
    const c = f.cur, tg = f.target;
    c.x += (tg.x - c.x) * k; c.y += (tg.y - c.y) * k; c.z += (tg.z - c.z) * k;
    let df = tg.f - c.f; df = Math.atan2(Math.sin(df), Math.cos(df)); c.f += df * k;
    f.group.position.set(c.x, c.y, c.z);
    f.group.rotation.y = -c.f;
    f.ring.position.set(c.x, 0.03, c.z); f.blob.position.set(c.x, 0.02, c.z);
    f.blob.scale.setScalar(Math.max(0.4, 1 - c.y * 0.15));
    // animation
    const ko = f.hp <= 0;
    f.phase += dt * (f.moving ? 12 : 3);
    const walk = f.moving && c.y < 0.05 ? Math.sin(f.phase) * 0.7 : 0;
    f.legs[0].rotation.z = walk; f.legs[1].rotation.z = -walk;
    f.arms[0].rotation.z = -walk * 0.8;
    f.swing = Math.max(0, f.swing - dt * 4);
    f.arms[1].rotation.z = f.swing > 0 ? Math.sin((1 - f.swing) * Math.PI) * 2.2 : walk * 0.8;
    f.body.position.y = f.moving ? Math.abs(Math.sin(f.phase)) * 0.08 : Math.sin(t * 2.5) * 0.03;
    if (c.y > 0.05) { f.legs[0].rotation.z = 0.6; f.legs[1].rotation.z = -0.2; }
    f.body.rotation.x = ko ? Math.min(f.body.rotation.x + dt * 4, Math.PI / 2) : 0;
    f.shield.visible = !!f.flags.sh;
    f.shield.scale.setScalar(1 + Math.sin(t * 10) * 0.03);
    f.aura.intensity = f.flags.rg ? 6 + Math.sin(t * 20) * 2 : 0;
    f.flash = Math.max(0, f.flash - dt);
    f.group.traverse(o => { if (o.isMesh && o.material.emissive && o !== f.shield && !o.userData.keepEmissive) {
      if (o.userData.baseEm === undefined) o.userData.baseEm = o.material.emissiveIntensity, o.userData.baseEc = o.material.emissive.getHex();
      if (f.flash > 0) { o.material.emissive.setHex(0xffffff); o.material.emissiveIntensity = 0.45; }
      else if (f.flags.sl) { o.material.emissive.setHex(0x3080ff); o.material.emissiveIntensity = 0.35; }
      else { o.material.emissive.setHex(o.userData.baseEc); o.material.emissiveIntensity = o.userData.baseEm; }
    } });
    f.group.visible = !(f.flags.iv && Math.floor(t * 30) % 2 === 0);
    pts.push(c);
  }
  for (const m of projMeshes.values()) {
    const tg = m.userData.target; if (!tg) continue;
    m.position.x += (tg.x - m.position.x) * Math.min(1, k * 1.6);
    m.position.y = tg.y; m.position.z += (tg.z - m.position.z) * Math.min(1, k * 1.6);
  }
  // FX update
  for (let i = fxList.length - 1; i >= 0; i--) {
    const p = fxList[i], u = p.userData;
    u.life -= dt;
    if (u.v) { p.position.addScaledVector(u.v, dt); u.v.y -= (lowGrav ? 4 : 16) * dt; p.material.opacity = Math.max(0, u.life / 0.6); }
    else if (u.grow) { const prog = 1 - u.life / u.max; p.scale.setScalar(0.5 + prog * u.grow); p.material.opacity = 1 - prog; }
    else if (u.sprite) { p.position.y += u.rise * dt; p.material.opacity = Math.min(1, u.life * 2); }
    if (u.life <= 0) {
      scene.remove(p);
      if (u.grow) p.geometry.dispose(); // particle geometry is shared; sprite geometry is global
      if (p.material.map) p.material.map.dispose();
      p.material.dispose();
      fxList.splice(i, 1);
    }
  }
  // environment
  for (const tr of torches) {
    if (tr.flame) { const s = 1 + Math.sin(t * 13 + tr.seed) * 0.12 + Math.sin(t * 7.3 + tr.seed) * 0.08; tr.flame.scale.set(s, s * 1.1, s); tr.light.intensity = 7 + s * 3; }
    if (tr.island) tr.island.position.y += Math.sin(t * 0.6 + tr.island.userData.bob) * 0.004;
  }
  if (centerRing) { centerRing.rotation.y = t * 0.3; centerRing.children[0].material.opacity = 0.6 + Math.sin(t * 2) * 0.25; }

  // fighting-game camera: frame both fighters
  let tx = 0, tz = 0, spread = 8;
  if (pts.length) {
    tx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    tz = pts.reduce((a, p) => a + p.z, 0) / pts.length;
    if (pts.length === 2) spread = Math.hypot(pts[0].x - pts[1].x, pts[0].z - pts[1].z);
  } else { tx = Math.sin(t * 0.1) * 3; }
  const dist = Math.max(11, Math.min(24, 8 + spread * 0.9));
  const want = new THREE.Vector3(tx, dist * 0.72, tz + dist);
  if (!pts.length) { want.set(Math.sin(t * 0.08) * 24, 11, Math.cos(t * 0.08) * 24); }
  camera.position.lerp(want, 1 - Math.exp(-3 * dt));
  shake = Math.max(0, shake - dt * 1.5);
  camera.lookAt(tx + (Math.random() - 0.5) * shake, 1.2 + (Math.random() - 0.5) * shake, tz + (Math.random() - 0.5) * shake);
  renderer.render(scene, camera);
}

export function clearFighters() { setFighters([], null); for (const m of projMeshes.values()) scene.remove(m); projMeshes.clear(); }
