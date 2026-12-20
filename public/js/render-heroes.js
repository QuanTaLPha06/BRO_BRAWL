// Procedural heroes (Rex / Nova / Zen) with a simple joint rig and layered procedural animation.
// Rig convention: forward = +x, right = +z, up = +y. Limbs hang along -y; +rotation.z swings a limb forward.
import * as THREE from 'three';
import { charMat, makeShared } from './render-util.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const HERO_FX_COLOR = { rex: 0xff6a2a, nova: 0xc77dff, zen: 0x5ff3ff };
export const HERO_ABIL = {
  rex: { basic: 'melee', q: 'aoe', e: 'dash', r: 'rage' },
  nova: { basic: 'melee', q: 'blink', e: 'flurry', r: 'aoe' },
  zen: { basic: 'projectile', q: 'projectile', e: 'aoe', r: 'shield' },
};
const LOOK = {
  rex: { scale: 1.36, skin: 0xe0a07a, top: 0xd22a24, top2: 0x8e1414, pants: 0x2a2a30, shoe: 0xe0262a, sole: 0xf2f2f2, hair: 0x4a2412, glove: 0x18181c, accent: 0xe83a2a, rim: 0xffb08a, sh: 0.37 },
  nova: { scale: 1.24, skin: 0xf2c4a2, top: 0x2c1446, top2: 0x9b4dff, pants: 0x1a1424, shoe: 0x8b3dff, sole: 0xf2f2f2, hair: 0x8b3dff, hair2: 0x29c6ff, glove: 0x9b4dff, accent: 0x9b4dff, rim: 0xd9b0ff, sh: 0.29 },
  zen: { scale: 1.3, skin: 0xcf9d7c, top: 0x1c2842, top2: 0x0b1120, pants: 0x0f1624, shoe: 0x161a22, sole: 0x19d3e6, hair: 0x0d0d14, glove: 0x19d3e6, accent: 0x19d3e6, rim: 0x5aa8ff, sh: 0.33 },
};

function part(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
  m.castShadow = true; parent.add(m); return m;
}
const grp = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };

export function buildHero(heroId) {
  const L = LOOK[heroId] || LOOK.rex;
  const shared = makeShared(L.rim);
  const mats = [];
  const cache = new Map();
  const M = (color, o) => { const key = color + JSON.stringify(o || {}); if (cache.has(key)) return cache.get(key); const m = charMat(color, shared, o); mats.push(m); cache.set(key, m); return m; };
  const glowM = (color, k = 2.2) => M(color, { emissive: color, emissiveIntensity: k, rimStr: 0.2 });
  const skin = M(L.skin, { roughness: 0.55 }), top = M(L.top), top2 = M(L.top2), pants = M(L.pants, { roughness: 0.8 });
  const shoe = M(L.shoe, { roughness: 0.45 }), sole = heroId === 'zen' ? glowM(L.sole, 1.6) : M(L.sole, { roughness: 0.5 });
  const hair = M(L.hair, { roughness: 0.5 }), glove = heroId === 'zen' ? glowM(L.glove, 1.8) : M(L.glove, { roughness: 0.5 });
  const dark = M(0x111116, { roughness: 0.4 }), white = M(0xffffff, { roughness: 0.3 }), gold = M(0xe8b04a, { metalness: 0.8, roughness: 0.3 });

  const root = new THREE.Group();
  const fall = grp(root); const spin = grp(fall);
  const pelvis = grp(spin, 0, 0.95, 0);
  const spine = grp(pelvis, 0, 0.06, 0);
  const neck = grp(spine, 0, 0.7, 0);
  const head = grp(neck, 0, 0.05, 0);
  const rig = { root, fall, spin, pelvis, spine, neck, head, shared, mats, heroId, arms: [], legs: [], tails: [], coat: null, extras: [] };

  // ---------- legs ----------
  for (const s of [-1, 1]) {
    const hip = grp(pelvis, 0, -0.04, s * (heroId === 'rex' ? 0.17 : 0.14));
    const knee = grp(hip, 0, -0.44, 0);
    const foot = grp(knee, 0, -0.42, 0);
    if (heroId === 'nova') {
      part(hip, new THREE.CapsuleGeometry(0.14, 0.2, 4, 10), pants, 0, -0.2, 0);
      part(knee, new THREE.CylinderGeometry(0.12, 0.155, 0.34, 10), pants, 0, -0.18, 0);
      part(knee, new THREE.TorusGeometry(0.12, 0.035, 6, 14), top2, 0, -0.36, 0, Math.PI / 2);
      part(hip, new THREE.BoxGeometry(0.1, 0.16, 0.06), top2, 0.02, -0.25, s * 0.14); // cargo strap
    } else if (heroId === 'rex') {
      part(hip, new THREE.CapsuleGeometry(0.135, 0.2, 4, 10), pants, 0, -0.2, 0);
      part(hip, new THREE.BoxGeometry(0.16, 0.18, 0.06), pants, 0, -0.26, s * 0.15); // cargo pocket
      part(knee, new THREE.CylinderGeometry(0.11, 0.14, 0.34, 10), pants, 0, -0.18, 0);
    } else {
      part(hip, new THREE.CapsuleGeometry(0.12, 0.2, 4, 10), pants, 0, -0.2, 0);
      part(knee, new THREE.CylinderGeometry(0.1, 0.12, 0.34, 10), pants, 0, -0.18, 0);
    }
    // sneaker
    part(foot, new THREE.CapsuleGeometry(0.1, 0.2, 4, 10), shoe, 0.07, -0.02, 0, 0, 0, Math.PI / 2, 1, 1, 1.05);
    part(foot, new THREE.BoxGeometry(0.42, 0.06, 0.2), sole, 0.07, -0.1, 0);
    part(foot, new THREE.CylinderGeometry(0.1, 0.1, 0.1, 10), heroId === 'zen' ? top : white, -0.03, 0.06, 0);
    rig.legs.push({ hip, knee, foot, s });
  }

  // ---------- pelvis / torso ----------
  part(pelvis, new THREE.SphereGeometry(0.22, 14, 10), pants, 0, 0, 0, 0, 0, 0, 0.85, 0.7, 1.25);
  part(pelvis, new THREE.CylinderGeometry(0.235, 0.235, 0.08, 16), heroId === 'rex' ? dark : heroId === 'nova' ? top2 : dark, 0, 0.1, 0, 0, 0, 0, 0.85, 1, 1.25);
  part(pelvis, new THREE.BoxGeometry(0.04, 0.08, 0.1), heroId === 'zen' ? glowM(L.accent, 2.4) : gold, 0.2, 0.1, 0);

  if (heroId === 'rex') {
    part(spine, new THREE.SphereGeometry(0.33, 18, 14), top, 0.0, 0.38, 0, 0, 0, 0, 0.72, 0.95, 1.22); // hoodie vest
    part(spine, new THREE.SphereGeometry(0.2, 12, 10), M(0x1d1d22), 0.12, 0.5, 0, 0, 0, 0, 0.6, 0.7, 1.2); // inner shirt V
    part(spine, new THREE.BoxGeometry(0.02, 0.42, 0.03), M(0x222222), 0.235, 0.32, 0.04); // zipper
    part(spine, new THREE.SphereGeometry(0.22, 12, 10), top2, -0.17, 0.66, 0, 0, 0, 0, 0.6, 0.55, 1.15); // hood
    part(spine, new THREE.TorusGeometry(0.2, 0.05, 6, 16, Math.PI), top, 0.02, 0.66, 0, Math.PI / 2, 0, Math.PI / 2, 1, 1.2, 1); // collar
    part(spine, new THREE.CylinderGeometry(0.11, 0.13, 0.16, 10), skin, 0.02, 0.7, 0);
    part(spine, new THREE.BoxGeometry(0.02, 0.02, 0.02), gold, 0.24, 0.52, 0.14); // pin
  } else if (heroId === 'nova') {
    part(spine, new THREE.SphereGeometry(0.27, 16, 12), skin, 0, 0.22, 0, 0, 0, 0, 0.62, 0.75, 1.0); // midriff
    part(spine, new THREE.SphereGeometry(0.29, 16, 12), top, 0.0, 0.46, 0, 0, 0, 0, 0.66, 0.55, 1.05); // crop top
    part(spine, new THREE.TorusGeometry(0.17, 0.025, 6, 16), top2, 0.03, 0.31, 0, Math.PI / 2, 0, 0, 1.15, 1.45, 1); // hem trim
    part(spine, new THREE.CylinderGeometry(0.08, 0.1, 0.16, 10), skin, 0.01, 0.68, 0);
    part(spine, new THREE.TorusGeometry(0.085, 0.022, 6, 14), dark, 0.01, 0.7, 0, Math.PI / 2); // choker
  } else {
    part(spine, new THREE.SphereGeometry(0.32, 18, 14), top, 0, 0.38, 0, 0, 0, 0, 0.72, 1.0, 1.12); // coat body
    for (const s of [-1, 1]) part(spine, new THREE.BoxGeometry(0.03, 0.58, 0.035), glowM(L.accent, 2.6), 0.225, 0.36, s * 0.07, 0, 0, s * 0.0); // trim lines
    part(spine, new THREE.TorusGeometry(0.09, 0.025, 6, 16), glowM(L.accent, 2.4), 0.23, 0.38, 0, 0, Math.PI / 2, 0); // chest emblem
    part(spine, new THREE.CylinderGeometry(0.12, 0.14, 0.16, 10), top2, 0.01, 0.7, 0);
    // long open coat skirt
    const gap = 1.15;
    const coat = grp(pelvis, 0, 0.12, 0);
    part(coat, new THREE.CylinderGeometry(0.27, 0.45, 0.85, 16, 1, true, Math.PI / 2 + gap / 2, Math.PI * 2 - gap), M(L.top, { roughness: 0.7, side: 2 }), 0, -0.42, 0).material.side = THREE.DoubleSide;
    part(coat, new THREE.TorusGeometry(0.45, 0.018, 4, 24, Math.PI * 2 - gap), glowM(L.accent, 2.4), 0, -0.84, 0, Math.PI / 2, 0, Math.PI / 2 - (Math.PI / 2 + gap / 2) + Math.PI);
    rig.coat = coat;
  }

  // ---------- arms ----------
  for (const s of [-1, 1]) {
    const sh = grp(spine, 0, 0.6, s * L.sh);
    const el = grp(sh, 0, -0.36, 0);
    const hand = grp(el, 0, -0.33, 0);
    if (heroId === 'rex') {
      part(sh, new THREE.SphereGeometry(0.135, 12, 10), skin, 0, -0.02, 0); // deltoid
      part(sh, new THREE.CapsuleGeometry(0.105, 0.18, 4, 10), skin, 0, -0.18, 0);
      part(sh, new THREE.SphereGeometry(0.09, 10, 8), skin, 0.05, -0.17, 0); // bicep
      part(sh, new THREE.TorusGeometry(0.135, 0.04, 6, 14), top, 0, 0.02, 0, Math.PI / 2, 0, 0, 1, 1, 0.8); // vest armhole
      part(el, new THREE.CapsuleGeometry(0.09, 0.17, 4, 10), skin, 0, -0.15, 0);
      part(el, new THREE.CylinderGeometry(0.1, 0.1, 0.07, 10), M(L.accent), 0, -0.26, 0);
      part(hand, new THREE.SphereGeometry(0.12, 12, 10), glove, 0.01, -0.02, 0, 0, 0, 0, 1.05, 1, 0.95);
    } else if (heroId === 'nova') {
      part(sh, new THREE.SphereGeometry(0.085, 10, 8), skin, 0, -0.02, 0);
      part(sh, new THREE.CapsuleGeometry(0.075, 0.2, 4, 10), skin, 0, -0.18, 0);
      part(el, new THREE.CapsuleGeometry(0.08, 0.16, 4, 10), top, 0, -0.15, 0); // arm warmer
      part(el, new THREE.TorusGeometry(0.08, 0.02, 6, 12), top2, 0, -0.05, 0, Math.PI / 2);
      part(hand, new THREE.SphereGeometry(0.09, 10, 8), glove, 0, -0.01, 0);
    } else {
      part(sh, new THREE.SphereGeometry(0.13, 12, 10), top, 0, 0, 0, 0, 0, 0, 1, 0.9, 1); // shoulder of coat
      part(sh, new THREE.CapsuleGeometry(0.095, 0.2, 4, 10), top, 0, -0.18, 0);
      part(el, new THREE.CapsuleGeometry(0.09, 0.16, 4, 10), top, 0, -0.14, 0);
      part(el, new THREE.CylinderGeometry(0.105, 0.105, 0.06, 12), glowM(L.accent, 2.6), 0, -0.25, 0);
      part(hand, new THREE.SphereGeometry(0.085, 10, 8), M(0x15151c), 0, -0.01, 0);
    }
    rig.arms.push({ sh, el, hand, s });
  }

  // ---------- head ----------
  const hc = grp(head, 0, 0.22, 0);
  part(hc, new THREE.SphereGeometry(0.265, 20, 16), skin, 0, 0, 0, 0, 0, 0, 1, 1.02, 0.95);
  part(hc, new THREE.SphereGeometry(0.1, 10, 8), skin, 0.15, -0.12, 0, 0, 0, 0, 1, 0.7, 1.4); // jaw
  for (const s of [-1, 1]) {
    if (heroId !== 'zen') {
      part(hc, new THREE.SphereGeometry(0.05, 10, 8), white, 0.225, 0.03, s * 0.095, 0, 0, 0, 0.6, 1.15, 0.9);
      part(hc, new THREE.SphereGeometry(0.032, 8, 6), dark, 0.255, 0.025, s * 0.095, 0, 0, 0, 0.6, 1.2, 0.9);
      part(hc, new THREE.BoxGeometry(0.03, 0.025, 0.1), hair, 0.235, 0.11, s * 0.1, s * (heroId === 'rex' ? 0.35 : -0.15), 0, 0);
    } else {
      part(hc, new THREE.BoxGeometry(0.03, 0.03, 0.08), glowM(L.accent, 3.0), 0.245, 0.05, s * 0.095, s * 0.2, 0, 0);
    }
    part(hc, new THREE.SphereGeometry(0.06, 8, 6), skin, 0, 0, s * 0.255, 0, 0, 0, 0.7, 1, 0.5); // ear
  }
  if (heroId === 'rex') {
    part(hc, new THREE.SphereGeometry(0.28, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2.1), hair, -0.03, 0.04, 0, 0, 0, 0.25);
    for (let i = 0; i < 9; i++) {
      const a = (i / 8 - 0.5) * 2.2;
      part(hc, new THREE.ConeGeometry(0.075, 0.3, 6), hair, -0.05 - Math.abs(a) * 0.04, 0.22 + Math.cos(a) * 0.05, Math.sin(a) * 0.2, Math.sin(a) * 0.6, 0, 0.7 + (i % 2) * 0.25);
    }
    part(hc, new THREE.TorusGeometry(0.265, 0.045, 6, 24), M(L.accent), 0.0, 0.1, 0, Math.PI / 2, 0.1, 0);
    for (const s of [-1, 1]) { const tl = grp(hc, -0.27, 0.1, s * 0.05); part(tl, new THREE.BoxGeometry(0.34, 0.07, 0.025), M(L.accent), -0.16, 0, 0); rig.tails.push({ g: tl, s, base: 0.75 + s * 0.15, kind: 'band' }); }
  } else if (heroId === 'nova') {
    part(hc, new THREE.SphereGeometry(0.285, 16, 12, 0, Math.PI * 2, 0, Math.PI / 1.9), hair, -0.02, 0.03, 0, 0, 0, 0.32);
    part(hc, new THREE.SphereGeometry(0.16, 12, 8), hair, 0.17, 0.17, -0.05, 0, 0, -0.6, 0.7, 0.6, 1.4); // bangs
    for (const s of [-1, 1]) {
      const col = M(s > 0 ? L.hair2 : L.hair, { roughness: 0.45 });
      const base = grp(hc, -0.06, 0.2, s * 0.24);
      part(base, new THREE.SphereGeometry(0.06, 8, 6), M(L.hair2), 0, 0, 0);
      const t1 = grp(base, -0.02, -0.02, s * 0.03);
      part(t1, new THREE.CapsuleGeometry(0.1, 0.36, 4, 10), M(L.hair), 0, -0.26, 0);
      const t2 = grp(t1, 0, -0.5, 0);
      part(t2, new THREE.CapsuleGeometry(0.085, 0.32, 4, 10), col, 0, -0.2, 0);
      part(t2, new THREE.ConeGeometry(0.075, 0.24, 8), col, 0, -0.46, 0, Math.PI);
      rig.tails.push({ g: t1, g2: t2, s, base: -0.35, kind: 'twin' });
    }
  } else {
    // hood (up) + glowing mask
    part(hc, new THREE.SphereGeometry(0.3, 18, 12, Math.PI + 0.85, Math.PI * 2 - 1.7, 0, Math.PI / 1.45), M(L.top, { side: 2 }), -0.04, 0.03, 0, 0, 0, 0.25, 1.05, 1.08, 1.12).material.side = THREE.DoubleSide;
    part(hc, new THREE.TorusGeometry(0.255, 0.025, 6, 24, Math.PI * 1.3), glowM(L.accent, 2.4), 0.05, 0.05, 0, Math.PI / 2, -0.25, -Math.PI * 0.15 - Math.PI / 2 + Math.PI);
    part(hc, new THREE.SphereGeometry(0.2, 14, 10, -Math.PI / 2, Math.PI, Math.PI / 2, Math.PI / 2.2), glowM(L.accent, 1.5), 0.08, 0.02, 0, 0, Math.PI / 2, 0, 1.0, 0.7, 1.05);
    part(hc, new THREE.SphereGeometry(0.12, 10, 8), hair, 0.14, 0.16, 0.0, 0, 0, -0.5, 0.6, 0.5, 1.4);
    // hood tail at the back
    const ht = grp(hc, -0.25, -0.05, 0); part(ht, new THREE.ConeGeometry(0.12, 0.35, 8), top, -0.06, -0.12, 0, 0, 0, 2.6); rig.tails.push({ g: ht, s: 0, base: 0, kind: 'hood' });
  }

  mergeRig(root);
  root.scale.setScalar(L.scale);
  rig.scale = L.scale;
  rig.pose = newPose();
  rig.cur = newPose();
  rig.phase = 0; rig.jab = 1; rig.tailV = 0; rig.tailA = 0; rig.koT = 0;
  // remember base rotations so the animator only writes deltas on joints we drive
  return rig;
}

// ---------------- animation ----------------
const POSE_KEYS = ['py', 'pz', 'px', 'pyaw', 'sz', 'sy', 'sx', 'hz', 'hy',
  'shZ0', 'shX0', 'elZ0', 'shZ1', 'shX1', 'elZ1', 'hipZ0', 'hipX0', 'knZ0', 'hipZ1', 'hipX1', 'knZ1', 'ftZ0', 'ftZ1'];
function newPose() { const p = {}; for (const k of POSE_KEYS) p[k] = 0; return p; }
const mixP = (p, q, w) => { if (w <= 0) return; for (const k in q) p[k] += (q[k] - p[k]) * w; };
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (x) => x * x * (3 - 2 * x);
const env = (p, a = 0.12, r = 0.35) => p < 0 || p > 1 ? 0 : p < a ? smooth(p / a) : p > 1 - r ? smooth((1 - p) / r) : 1;

const ATTACK_DUR = {
  rex: { basic: 0.36, q: 0.6, e: 0.42, r: 0.75 },
  nova: { basic: 0.24, q: 0.3, e: 0.55, r: 0.6 },
  zen: { basic: 0.3, q: 0.5, e: 0.5, r: 0.8 },
};

// attack pose (side 0 = left, 1 = right arm)
function attackPose(hero, key, p, rig) {
  const q = {};
  const jab = rig.jab;
  if (hero === 'rex') {
    if (key === 'basic') {
      const strike = p > 0.32;
      Object.assign(q, strike
        ? { shZ1: 1.6, shX1: -0.1, elZ1: 0.08, sy: -0.55, sz: -0.3, hipZ0: 0.5, knZ0: -0.4, hipZ1: -0.35, shZ0: 0.6, elZ0: 1.9 }
        : { shZ1: 0.1, shX1: -0.5, elZ1: 2.2, sy: 0.55, sz: -0.05, shZ0: 0.7, elZ0: 1.9 });
    } else if (key === 'q') {
      Object.assign(q, p < 0.42
        ? { shZ0: 2.9, shZ1: 2.9, elZ0: 0.5, elZ1: 0.5, shX0: 0.2, shX1: -0.2, sz: 0.25, hz: 0.25, py: 0.05 }
        : { shZ0: 0.85, shZ1: 0.85, elZ0: 0.15, elZ1: 0.15, shX0: -0.1, shX1: 0.1, sz: -0.7, hz: -0.3, py: -0.38, hipZ0: 0.9, knZ0: -1.3, hipZ1: -0.5, knZ1: -0.6 });
    } else if (key === 'e') {
      Object.assign(q, { sz: -0.75, sy: 0.65, shZ0: 1.0, elZ0: 1.7, shX0: 0.2, shZ1: -0.5, elZ1: 1.0, hz: 0.4, py: -0.12 });
    } else if (key === 'r') {
      Object.assign(q, { shX0: 1.25, shX1: -1.25, shZ0: 0.2, shZ1: 0.2, elZ0: 2.0, elZ1: 2.0, sz: 0.38, hz: 0.45, py: -0.14, hipX0: 0.25, hipX1: -0.25, knZ0: -0.45, knZ1: -0.45 });
    }
  } else if (hero === 'nova') {
    if (key === 'basic') {
      const a = jab ? 1 : 0, b = 1 - a;
      Object.assign(q, { ['shZ' + a]: 1.6, ['elZ' + a]: 0.05, ['shX' + a]: a ? 0.05 : -0.05, ['shZ' + b]: 0.7, ['elZ' + b]: 2.0, sy: a ? -0.45 : 0.45, sz: -0.2 });
    } else if (key === 'q') {
      Object.assign(q, { sz: -0.85, shZ0: -1.1, shZ1: -1.1, elZ0: 0.3, elZ1: 0.3, shX0: 0.3, shX1: -0.3, hipZ0: 0.7, knZ0: -1.5, hipZ1: -0.7, knZ1: -0.25, py: -0.12, hz: 0.5 });
    } else if (key === 'e') {
      const a = Math.floor(p * 9) % 2, b = 1 - a;
      Object.assign(q, { ['shZ' + a]: 1.6, ['elZ' + a]: 0.05, ['shZ' + b]: 0.6, ['elZ' + b]: 2.0, sy: a ? -0.5 : 0.5, sz: -0.3, hipZ0: 0.45, knZ0: -0.5, hipZ1: -0.3 });
    } else if (key === 'r') {
      Object.assign(q, { hipZ1: 1.45, hipX1: -0.5, knZ1: -0.05, hipZ0: -0.15, knZ0: -0.45, shX0: 1.3, shX1: -1.3, elZ0: 0.3, elZ1: 0.3, sz: 0.4, py: 0.12 });
    }
  } else {
    if (key === 'basic') {
      Object.assign(q, { shZ1: 1.5, elZ1: 0.12, shX1: 0.1, sy: -0.35, sz: -0.12, shZ0: 0.5, elZ0: 1.3 });
    } else if (key === 'q') {
      Object.assign(q, p < 0.35
        ? { shZ0: -0.5, shZ1: -0.5, elZ0: 1.7, elZ1: 1.7, sz: 0.2, sy: 0.3, py: -0.1, knZ0: -0.4, knZ1: -0.4 }
        : { shZ0: 1.45, shZ1: 1.45, elZ0: 0.1, elZ1: 0.1, shX0: -0.25, shX1: 0.25, sz: -0.35, hipZ0: 0.5, knZ0: -0.5, hipZ1: -0.4 });
    } else if (key === 'e') {
      Object.assign(q, p < 0.3
        ? { shZ0: 2.7, shZ1: 2.7, elZ0: 0.3, elZ1: 0.3, sz: 0.15, py: 0.05 }
        : { shZ0: 0.55, shZ1: 0.55, shX0: 1.0, shX1: -1.0, elZ0: 0.2, elZ1: 0.2, sz: -0.55, py: -0.4, hipZ0: 0.8, knZ0: -1.3, hipZ1: -0.4, knZ1: -0.9, hz: -0.2 });
    } else if (key === 'r') {
      Object.assign(q, { shZ0: 1.55, shZ1: 1.55, shX0: -0.65, shX1: 0.65, elZ0: 1.25, elZ1: 1.25, py: 0.22, knZ0: -0.55, knZ1: -0.35, hipZ0: 0.3, hz: -0.1 });
    }
  }
  return q;
}

// st: { speed, fwd, air, vy, attackKey, attackT, hitW, ko, koT, stun, dt, t, maxSpeed }
export function animateHero(rig, st) {
  const { dt, t } = st;
  const P = rig.pose; const hero = rig.heroId;
  for (const k of POSE_KEYS) P[k] = 0;
  const breathe = Math.sin(t * 2.2 + (hero === 'nova' ? 1 : 0));
  // ---- idle fighting stance ----
  if (hero === 'zen') {
    Object.assign(P, { py: -0.03 + breathe * 0.012, sz: -0.04, shZ0: 0.25, shZ1: 0.35, shX0: 0.18, shX1: -0.18, elZ0: 0.9, elZ1: 1.1, hipZ0: 0.12, hipZ1: -0.1, knZ0: -0.15, knZ1: -0.15, hipX0: 0.06, hipX1: -0.06, sx: 0, hz: 0.04 });
  } else {
    const bounce = hero === 'nova' ? Math.abs(Math.sin(t * 4.2)) * 0.035 : 0;
    Object.assign(P, { py: -0.06 + breathe * 0.012 + bounce, sz: -0.1, sy: 0.18, hy: -0.15, shZ0: 0.75, shZ1: 0.5, shX0: 0.25, shX1: -0.32, elZ0: 2.0, elZ1: 2.05, hipZ0: 0.3, hipZ1: -0.22, knZ0: -0.35, knZ1: -0.3, hipX0: 0.1, hipX1: -0.1, ftZ0: 0.05, ftZ1: 0.15 });
  }
  P.shZ0 += breathe * 0.03; P.shZ1 += breathe * 0.03;

  // ---- locomotion ----
  const run = clamp01(st.speed / (st.maxSpeed * 0.6));
  if (run > 0.01 && !st.air) {
    const dir = st.fwd < -0.3 ? -1 : 1;
    rig.phase += dt * (5 + st.speed * 1.75) * dir;
    const ph = rig.phase, s = Math.sin(ph), c = Math.cos(ph);
    const R = {
      py: -0.09 + Math.abs(c) * 0.08, sz: -0.3 * (st.fwd / Math.max(st.speed, 0.01)) * run - 0.05, sy: s * 0.18, hy: -s * 0.12, pyaw: -s * 0.12,
      hipZ0: s * 0.85, hipZ1: -s * 0.85, knZ0: -0.2 - 1.25 * Math.max(0, c), knZ1: -0.2 - 1.25 * Math.max(0, -c), ftZ0: Math.max(0, -s) * 0.4, ftZ1: Math.max(0, s) * 0.4,
      hipX0: 0.05, hipX1: -0.05,
      shZ0: -s * 0.9 + 0.25, shZ1: s * 0.9 + 0.25, elZ0: 1.35, elZ1: 1.35, shX0: 0.12, shX1: -0.12,
    };
    if (hero === 'zen') { R.elZ0 = 0.7; R.elZ1 = 0.7; R.shZ0 = -s * 0.6 - 0.2; R.shZ1 = s * 0.6 - 0.2; }
    mixP(P, R, run);
  }
  // ---- airborne ----
  if (st.air) {
    const up = st.vy > 0;
    mixP(P, { py: 0.02, hipZ0: 0.95, knZ0: -1.3, hipZ1: -0.25, knZ1: -0.55, shZ0: up ? 0.6 : 1.1, shZ1: up ? 0.2 : 1.0, shX0: 0.75, shX1: -0.75, elZ0: 0.7, elZ1: 0.8, sz: up ? -0.15 : 0.12, hz: up ? 0.15 : -0.1, ftZ0: 0.3 }, 1);
  }
  // ---- attack layer ----
  let attackSpin = 0;
  if (st.attackKey && st.attackT < 2) {
    const dur = (ATTACK_DUR[hero] || ATTACK_DUR.rex)[st.attackKey] || 0.4;
    const p = st.attackT / dur;
    const w = env(p, 0.1, 0.35);
    if (w > 0) mixP(P, attackPose(hero, st.attackKey, p, rig), w);
    if (hero === 'nova' && st.attackKey === 'r' && p <= 1) attackSpin = smooth(clamp01(p * 1.15)) * Math.PI * 4;
  }
  // ---- hit react / hitstun ----
  if (st.hitW > 0) {
    const sh = Math.sin(t * 60) * 0.05 * st.hitW;
    mixP(P, { sz: 0.5 + sh, hz: 0.4, py: -0.12, shZ0: -0.4, shZ1: -0.6, shX0: 0.6, shX1: -0.6, elZ0: 0.7, elZ1: 0.5, hipZ0: -0.2, hipZ1: 0.3, knZ0: -0.5, knZ1: -0.3 }, st.hitW);
  }
  // ---- KO ----
  let fallZ = 0, fallY = 0;
  if (st.ko) {
    const k = clamp01(st.koT / 0.55);
    const e = k * k; // gravity-ish ease in
    const bounce = st.koT > 0.55 ? Math.exp(-(st.koT - 0.55) * 7) * Math.abs(Math.sin((st.koT - 0.55) * 14)) * 0.12 : 0;
    fallZ = e * 1.5 - bounce; fallY = e * 0.28 + bounce * 0.5;
    mixP(P, { sz: 0.2, hz: 0.5, shZ0: 2.4, shZ1: 2.7, shX0: 0.7, shX1: -0.5, elZ0: 0.3, elZ1: 0.2, hipZ0: 0.35, hipZ1: -0.05, knZ0: -0.5, knZ1: -0.2, py: -0.05 }, clamp01(st.koT / 0.25));
  }

  // ---- apply (critically damped for smooth transitions) ----
  const C = rig.cur; const a = 1 - Math.exp(-dt * (st.hitW > 0.5 ? 30 : 22));
  for (const k of POSE_KEYS) C[k] += (P[k] - C[k]) * a;
  rig.pelvis.position.y = 0.95 + C.py;
  rig.pelvis.rotation.set(C.px, C.pyaw, C.pz * 0.5);
  rig.spine.rotation.set(C.sx, C.sy, C.sz);
  rig.neck.rotation.set(0, C.hy - C.sy * 0.5, C.hz - C.sz * 0.35);
  for (let i = 0; i < 2; i++) {
    const A = rig.arms[i]; A.sh.rotation.set(C['shX' + i], 0, C['shZ' + i]); A.el.rotation.set(0, 0, C['elZ' + i]);
    const G = rig.legs[i]; G.hip.rotation.set(C['hipX' + i], 0, C['hipZ' + i]); G.knee.rotation.set(0, 0, C['knZ' + i]); G.foot.rotation.set(0, 0, C['ftZ' + i] - (C['hipZ' + i] + C['knZ' + i]) * 0.5);
  }
  rig.spin.rotation.y = attackSpin;
  rig.fall.rotation.z = fallZ; rig.fall.position.y = fallY;

  // ---- secondary motion: hair tails, headband, coat ----
  const drag = Math.max(-1, Math.min(1, st.fwd / Math.max(1, st.maxSpeed))) * (st.ko ? 0 : 1);
  const tgt = drag * 0.9 + (st.air ? (st.vy > 0 ? -0.5 : 0.6) : 0) + (attackSpin ? 1.0 : 0);
  rig.tailV += ((tgt - rig.tailA) * 60 - rig.tailV * 9) * dt; rig.tailA += rig.tailV * dt;
  for (const tl of rig.tails) {
    const wob = Math.sin(t * (tl.kind === 'band' ? 9 : 3) + tl.s * 1.3) * (tl.kind === 'band' ? 0.25 : 0.06);
    if (tl.kind === 'twin') {
      tl.g.rotation.set(tl.s * (0.12 + Math.abs(rig.tailA) * 0.1), 0, -0.3 - rig.tailA * 0.55 + wob - C.sz * 0.5);
      tl.g2.rotation.set(0, 0, -rig.tailA * 0.35 + Math.sin(t * 3 + 1 + tl.s) * 0.08);
    } else if (tl.kind === 'band') {
      tl.g.rotation.set(tl.s * 0.25, tl.s * 0.3, tl.base - rig.tailA * 0.4 + wob);
    } else {
      tl.g.rotation.z = -rig.tailA * 0.25 + wob * 0.5;
    }
  }
  if (rig.coat) rig.coat.rotation.z = -rig.tailA * 0.32 + Math.sin(t * 2.4) * 0.03 - Math.max(0, C.hipZ0, C.hipZ1) * 0.25;
}

// translucent "ghost" look for disconnected players
export function setGhost(rig, on) {
  if (rig.ghost === on) return; rig.ghost = on;
  for (const m of rig.mats) { m.transparent = on; m.opacity = on ? 0.35 : 1; m.depthWrite = !on; m.needsUpdate = true; }
}

// Merge sibling meshes that share a material under each joint -> ~3x fewer draw calls per hero.
function mergeRig(root) {
  const groups = [];
  root.traverse(o => { if (!o.isMesh) groups.push(o); });
  for (const g of groups) {
    const byMat = new Map();
    for (const c of g.children) if (c.isMesh) { if (!byMat.has(c.material)) byMat.set(c.material, []); byMat.get(c.material).push(c); }
    for (const [mat, list] of byMat) {
      if (list.length < 2) continue;
      const geos = list.map(m => { m.updateMatrix(); const gg = (m.geometry.index ? m.geometry : m.geometry).clone(); gg.applyMatrix4(m.matrix); for (const k of Object.keys(gg.attributes)) if (!['position', 'normal', 'uv'].includes(k)) gg.deleteAttribute(k); return gg.index ? gg : gg; });
      const allIdx = geos.every(x => x.index);
      const merged = mergeGeometries(allIdx ? geos : geos.map(x => x.index ? x.toNonIndexed() : x), false);
      geos.forEach(x => x.dispose());
      if (!merged) continue;
      for (const m of list) { g.remove(m); m.geometry.dispose(); }
      const mm = new THREE.Mesh(merged, mat); mm.castShadow = true; g.add(mm);
    }
  }
}
