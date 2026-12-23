// Stylized procedural heroes (Rex / Nova / Zen) matching the Bro Brawl turnaround sheet.
// Rig convention: forward = +x, right = +z, up = +y. Limbs hang along -y; +rotation.z swings a limb forward.
// Note: when looking from +x toward -x (FRONT VIEW), character LEFT (-z, arms[0]/legs[0]) is on viewer RIGHT,
// and character RIGHT (+z, arms[1]/legs[1]) is on viewer LEFT.
import * as THREE from 'three';
import { charMat, canvasTex, makeShared } from './render-util.js';
import { makePBRFabricMaps, makePBRLeatherMaps, makePBRBrushedMetalMaps } from './render-pbr.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const HERO_FX_COLOR = { rex: 0xff6a2a, nova: 0xc77dff, zen: 0x5ff3ff };
export const HERO_ABIL = {
  rex: { basic: 'melee', q: 'aoe', e: 'dash', r: 'rage' },
  nova: { basic: 'melee', q: 'blink', e: 'flurry', r: 'aoe' },
  zen: { basic: 'projectile', q: 'projectile', e: 'aoe', r: 'shield' },
};

const LOOK = {
  rex: {
    scale: 1.36, skin: 0xdf9d79, top: 0xd6302a, top2: 0x8e1919, tee: 0x28282e,
    pants: 0x3b3535, shoe: 0xcc2926, sole: 0xf2f2f6, hair: 0x5b301b,
    glove: 0x1e1d22, accent: 0xcc2926, gold: 0xe6b44a, rim: 0xffb08a, sh: 0.39,
  },
  nova: {
    scale: 1.24, skin: 0xf2c5aa, top: 0x251736, top2: 0x9b4dff,
    pants: 0x2e233a, pocket: 0x7b3fe4, shoe: 0x7c3be0, sole: 0xeeedf5,
    hair: 0x8942db, hair2: 0x28c8e8, glove: 0x241a30, accent: 0x9b4dff, rim: 0xd9b0ff, sh: 0.285,
  },
  zen: {
    scale: 1.30, skin: 0x54ccf7, top: 0x1e2638, top2: 0x111722,
    pants: 0x1a2232, shoe: 0x171b24, sole: 0x22b8f5, hair: 0x171b26,
    glove: 0x1a202e, accent: 0x22b8f5, rim: 0x5aa8ff, sh: 0.34,
  },
};

// ---------------- geometry helpers ----------------

function part(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.scale.set(sx, sy, sz);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

const grp = (parent, x = 0, y = 0, z = 0) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
};

function ensureUV(geo) {
  if (!geo.attributes.uv) {
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
  }
  return geo;
}

function lathe(pts, segs = 16, phiStart = 0, phiLen = Math.PI * 2) {
  // LatheGeometry expects points ordered bottom-to-top (ascending Y); reverse if descending so normals face outward!
  const ordered = pts.length >= 2 && pts[pts.length - 1][1] < pts[0][1] ? [...pts].reverse() : pts;
  const v = ordered.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y));
  return ensureUV(new THREE.LatheGeometry(v, segs, phiStart, phiLen));
}

function tube(pts, r, segs = 14, radSegs = 8) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  return ensureUV(new THREE.TubeGeometry(curve, segs, r, radSegs, false));
}

function taperedLock(pts, rStart, rEnd, segs = 10, radSegs = 7) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const geo = new THREE.TubeGeometry(curve, segs, 1, radSegs, false);
  const pos = geo.attributes.position;
  const ring = radSegs + 1;
  const center = new THREE.Vector3();
  const vert = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const radius = rStart * (1 - t) + rEnd * t;
    // Slight oval fullness in middle of hair spikes
    const swell = 1 + Math.sin(t * Math.PI) * 0.18;
    curve.getPointAt(t, center);
    for (let j = 0; j < ring; j++) {
      const idx = i * ring + j;
      vert.fromBufferAttribute(pos, idx).sub(center).multiplyScalar(radius * swell).add(center);
      pos.setXYZ(idx, vert.x, vert.y, vert.z);
    }
  }
  geo.computeVertexNormals();
  return ensureUV(geo);
}

function makeShapeMesh(pts, depth, bevel = 0.01) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -depth / 2);
  return ensureUV(geo);
}

// ---------------- procedural PBR bump maps ----------------

function fabricBumpTex() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#808080';
    g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const checker = ((x + y) / 4) % 2 === 0;
        g.fillStyle = checker ? '#9a9a9a' : '#646464';
        g.fillRect(x, y, 3, 2);
        g.fillStyle = checker ? '#6c6c6c' : '#969696';
        g.fillRect(x, y + 2, 3, 2);
      }
    }
  }, false);
}

function leatherBumpTex() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#808080';
    g.fillRect(0, 0, w, h);
    let seed = 91;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 650; i++) {
      const v = 90 + Math.floor(rnd() * 80);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.beginPath();
      g.arc(rnd() * w, rnd() * h, 1 + rnd() * 2.8, 0, Math.PI * 2);
      g.fill();
    }
  }, false);
}

// Smooth averaged-normal inverted-hull ink outline (inspired by Broskis toon.ts) so heroes pop sharply in third-person.
function makeOutlineMat() {
  const m = new THREE.MeshBasicMaterial({ color: 0x160e26, side: THREE.BackSide, depthWrite: true });
  m.userData.isOutline = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uThick = { value: 0.014 };
    sh.vertexShader = 'attribute vec3 outlineNormal;\nuniform float uThick;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttransformed += outlineNormal * uThick;');
  };
  m.customProgramCacheKey = () => 'bb-hero-outline';
  return m;
}

function attachOutlines(root, outlineMat) {
  const targets = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (o.material?.userData?.isOutline) return;
    // Skip very bright emissive trims so neon glows remain crisp without black halos
    if (o.material?.emissiveIntensity >= 0.85 && !o.material?.map) return;
    if (o.material?.side === THREE.DoubleSide) return;
    targets.push(o);
  });
  for (const m of targets) {
    const g = m.geometry;
    const pos = g.attributes.position;
    if (!pos || pos.count > 2600) continue;
    if (!g.attributes.normal) g.computeVertexNormals();
    const nrm = g.attributes.normal;
    if (!g.attributes.outlineNormal) {
      const acc = new Map();
      const keys = new Array(pos.count);
      for (let i = 0; i < pos.count; i++) {
        const k = `${Math.round(pos.getX(i) * 1000)}|${Math.round(pos.getY(i) * 1000)}|${Math.round(pos.getZ(i) * 1000)}`;
        keys[i] = k;
        let a = acc.get(k);
        if (!a) { a = [0, 0, 0]; acc.set(k, a); }
        a[0] += nrm.getX(i); a[1] += nrm.getY(i); a[2] += nrm.getZ(i);
      }
      const out = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const a = acc.get(keys[i]);
        const len = Math.hypot(a[0], a[1], a[2]) || 1;
        out[i * 3] = a[0] / len; out[i * 3 + 1] = a[1] / len; out[i * 3 + 2] = a[2] / len;
      }
      g.setAttribute('outlineNormal', new THREE.BufferAttribute(out, 3));
    }
    const hull = new THREE.Mesh(g, outlineMat);
    hull.position.copy(m.position);
    hull.rotation.copy(m.rotation);
    hull.scale.copy(m.scale);
    hull.castShadow = false;
    hull.receiveShadow = false;
    hull.userData.isOutline = true;
    m.parent.add(hull);
  }
}

// ---------------- procedural canvas textures ----------------

// SphereGeometry UV puts +x (front face) at u = 0.5, character right (+z) at u = 0.25, left (-z) at u = 0.75.
function faceTex(heroId) {
  return canvasTex(512, 256, (g, w, h) => {
    const cx = w * 0.5;
    if (heroId === 'rex') {
      g.fillStyle = '#df9d79';
      g.fillRect(0, 0, w, h);
      // Warm blush / jaw shading
      const jaw = g.createLinearGradient(0, h * 0.58, 0, h);
      jaw.addColorStop(0, 'rgba(130, 58, 32, 0)');
      jaw.addColorStop(1, 'rgba(110, 46, 28, 0.25)');
      g.fillStyle = jaw;
      g.fillRect(0, h * 0.58, w, h * 0.42);
      // Cheekbone subtle shadow
      for (const s of [-1, 1]) {
        g.fillStyle = 'rgba(165, 78, 52, 0.22)';
        g.beginPath(); g.ellipse(cx + s * 42, h * 0.57, 16, 6, 0, 0, Math.PI * 2); g.fill();
      }
      // Headband forehead shadow
      const hs = g.createLinearGradient(0, h * 0.29, 0, h * 0.40);
      hs.addColorStop(0, 'rgba(65, 22, 14, 0.45)');
      hs.addColorStop(1, 'rgba(65, 22, 14, 0)');
      g.fillStyle = hs; g.fillRect(0, h * 0.29, w, h * 0.11);
      // Eyes (determined narrow arcade eyes, lowered cleanly below headband)
      for (const s of [-1, 1]) {
        const ex = cx + s * 29, ey = h * 0.54;
        g.fillStyle = '#ffffff';
        g.beginPath(); g.ellipse(ex, ey, 14.5, 9.5, s * -0.06, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#22100a'; g.lineWidth = 4.6;
        g.beginPath(); g.moveTo(ex - s * 16, ey + 1); g.quadraticCurveTo(ex, ey - 12, ex + s * 16, ey - 4); g.stroke();
        g.fillStyle = '#4a2618';
        g.beginPath(); g.arc(ex - s * 1.5, ey + 1, 7, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#180c08';
        g.beginPath(); g.arc(ex - s * 1.5, ey + 1, 3.8, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#fff';
        g.beginPath(); g.arc(ex - s * 4, ey - 2, 2.3, 0, Math.PI * 2); g.fill();
        // Fierce thick angled brow
        g.fillStyle = '#402010';
        g.beginPath();
        g.moveTo(ex - s * 16, ey - 10);
        g.lineTo(ex + s * 18, ey - 18);
        g.lineTo(ex + s * 16, ey - 10);
        g.lineTo(ex - s * 14, ey - 4);
        g.closePath(); g.fill();
      }
      // Nose shadow
      g.fillStyle = 'rgba(130, 58, 32, 0.45)';
      g.beginPath(); g.moveTo(cx - 2, h * 0.60); g.lineTo(cx + 6, h * 0.65); g.lineTo(cx - 4, h * 0.66); g.closePath(); g.fill();
      // Determined smirk / firm mouth
      g.strokeStyle = '#5e2c1d'; g.lineWidth = 3.4; g.lineCap = 'round';
      g.beginPath(); g.moveTo(cx - 14, h * 0.74); g.quadraticCurveTo(cx + 2, h * 0.72, cx + 15, h * 0.70); g.stroke();
    } else if (heroId === 'nova') {
      g.fillStyle = '#f2c5aa';
      g.fillRect(0, 0, w, h);
      // Soft rosy cheeks
      for (const s of [-1, 1]) {
        const bg = g.createRadialGradient(cx + s * 44, h * 0.58, 2, cx + s * 44, h * 0.58, 22);
        bg.addColorStop(0, 'rgba(242, 118, 152, 0.45)');
        bg.addColorStop(1, 'rgba(242, 118, 152, 0)');
        g.fillStyle = bg; g.fillRect(cx + s * 20, h * 0.48, 48, 44);
      }
      // Large anime purple eyes
      for (const s of [-1, 1]) {
        const ex = cx + s * 28, ey = h * 0.49;
        g.fillStyle = '#ffffff';
        g.beginPath(); g.ellipse(ex, ey, 16, 15, 0, 0, Math.PI * 2); g.fill();
        // violet gradient iris
        const ig = g.createLinearGradient(0, ey - 12, 0, ey + 13);
        ig.addColorStop(0, '#3a1470');
        ig.addColorStop(0.5, '#7c3be0');
        ig.addColorStop(1, '#c77dff');
        g.fillStyle = ig;
        g.beginPath(); g.ellipse(ex - s * 1, ey + 1, 10.5, 11.5, 0, 0, Math.PI * 2); g.fill();
        // pupil
        g.fillStyle = '#1b0936';
        g.beginPath(); g.ellipse(ex - s * 1, ey + 1, 5, 6, 0, 0, Math.PI * 2); g.fill();
        // big dual catchlights
        g.fillStyle = '#ffffff';
        g.beginPath(); g.arc(ex - 4, ey - 5, 3.6, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.arc(ex + 5, ey + 4, 2.0, 0, Math.PI * 2); g.fill();
        // thick curved lash
        g.strokeStyle = '#241038'; g.lineWidth = 5; g.lineCap = 'round';
        g.beginPath(); g.moveTo(ex - s * 18, ey - 4); g.quadraticCurveTo(ex, ey - 18, ex + s * 17, ey - 5); g.stroke();
        // soft purple eyebrow
        g.strokeStyle = '#5a259e'; g.lineWidth = 3.5;
        g.beginPath(); g.moveTo(ex - s * 13, ey - 20); g.quadraticCurveTo(ex, ey - 26, ex + s * 13, ey - 21); g.stroke();
      }
      // Cute nose dot
      g.fillStyle = 'rgba(195, 120, 98, 0.65)';
      g.beginPath(); g.arc(cx, h * 0.59, 2.4, 0, Math.PI * 2); g.fill();
      // Confident smile
      g.strokeStyle = '#9c4558'; g.lineWidth = 3.2; g.lineCap = 'round';
      g.beginPath(); g.moveTo(cx - 12, h * 0.67); g.quadraticCurveTo(cx, h * 0.73, cx + 13, h * 0.66); g.stroke();
    } else {
      // Cyber Rider: cool glowing light-blue face mask/skin with crisp confident eyes
      const bg = g.createRadialGradient(cx, h * 0.52, 16, cx, h * 0.52, 118);
      bg.addColorStop(0, '#80e4ff');
      bg.addColorStop(0.58, '#46c6f5');
      bg.addColorStop(1, '#1b6d9e');
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#151b26';
      g.fillRect(0, 0, w * 0.30, h);
      g.fillRect(w * 0.70, 0, w * 0.30, h);
      // Subtle cyber cheekbone seam lines
      g.strokeStyle = 'rgba(14, 52, 92, 0.42)'; g.lineWidth = 2.4;
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(cx + s * 15, h * 0.63);
        g.lineTo(cx + s * 44, h * 0.68);
        g.lineTo(cx + s * 58, h * 0.56);
        g.stroke();
      }
      // Sharp determined eyes + black eyebrows
      for (const s of [-1, 1]) {
        const ex = cx + s * 29, ey = h * 0.53;
        g.fillStyle = '#101c2e';
        g.beginPath(); g.ellipse(ex, ey, 15.5, 9, s * -0.07, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#ccf8ff';
        g.beginPath(); g.ellipse(ex - s * 1, ey, 10, 6, s * -0.07, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#041c2c';
        g.beginPath(); g.arc(ex - s * 1, ey, 3.8, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#ffffff';
        g.beginPath(); g.arc(ex - 4, ey - 2.2, 2.0, 0, Math.PI * 2); g.fill();
        // Thick angled dark brow
        g.fillStyle = '#10141c';
        g.beginPath();
        g.moveTo(ex - s * 16, ey - 9);
        g.lineTo(ex + s * 19, ey - 17);
        g.lineTo(ex + s * 18, ey - 10);
        g.lineTo(ex - s * 15, ey - 4);
        g.closePath(); g.fill();
      }
      g.fillStyle = 'rgba(12, 60, 96, 0.35)';
      g.beginPath(); g.moveTo(cx - 2, h * 0.59); g.lineTo(cx + 5, h * 0.65); g.lineTo(cx - 4, h * 0.65); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(12, 50, 82, 0.78)'; g.lineWidth = 3.2; g.lineCap = 'round';
      g.beginPath(); g.moveTo(cx - 14, h * 0.73); g.lineTo(cx + 14, h * 0.725); g.stroke();
    }
  });
}

function rexTeeTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#2a2a2e';
    g.fillRect(0, 0, w, h);
    // Subtle fabric ribs
    g.fillStyle = 'rgba(255,255,255,0.03)';
    for (let x = 0; x < w; x += 8) g.fillRect(x, 0, 2, h);
    // Dark red geometric chest crest (matches sheet's dark graphic tee)
    g.strokeStyle = '#991e1e'; g.lineWidth = 7;
    g.beginPath(); g.moveTo(w * 0.5, h * 0.24); g.lineTo(w * 0.72, h * 0.44); g.lineTo(w * 0.5, h * 0.72); g.lineTo(w * 0.28, h * 0.44); g.closePath(); g.stroke();
    g.fillStyle = '#b52424';
    g.beginPath(); g.arc(w * 0.5, h * 0.46, 22, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2a2a2e';
    g.beginPath(); g.moveTo(w * 0.5, h * 0.36); g.lineTo(w * 0.58, h * 0.52); g.lineTo(w * 0.42, h * 0.52); g.closePath(); g.fill();
  });
}

function rexTattooTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#df9d79';
    g.fillRect(0, 0, w, h);
    // Subtle warm muscle shading
    const sh = g.createLinearGradient(0, 0, w, 0);
    sh.addColorStop(0, 'rgba(130, 56, 30, 0.14)');
    sh.addColorStop(0.5, 'rgba(255, 220, 190, 0.08)');
    sh.addColorStop(1, 'rgba(130, 56, 30, 0.14)');
    g.fillStyle = sh; g.fillRect(0, 0, w, h);
    // Wolf/wing tribal shoulder tattoo centered on outer bicep
    const tx = w * 0.5, ty = h * 0.42;
    g.fillStyle = 'rgba(42, 34, 34, 0.58)';
    g.beginPath();
    g.moveTo(tx, ty - 42);
    g.lineTo(tx + 34, ty - 18);
    g.lineTo(tx + 22, ty + 14);
    g.lineTo(tx, ty + 48);
    g.lineTo(tx - 22, ty + 14);
    g.lineTo(tx - 34, ty - 18);
    g.closePath(); g.fill();
    // Sharp inner cutout notches
    g.fillStyle = '#df9d79';
    g.beginPath();
    g.moveTo(tx, ty - 16);
    g.lineTo(tx + 12, ty + 4);
    g.lineTo(tx, ty + 22);
    g.lineTo(tx - 12, ty + 4);
    g.closePath(); g.fill();
  });
}

function novaHairGradTex() {
  return canvasTex(128, 256, (g, w, h) => {
    // Tube UV: u goes along the length from root (0) to tip (1)
    const gr = g.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, '#32d4f0');
    gr.addColorStop(0.28, '#46a8f5');
    gr.addColorStop(0.55, '#834ce6');
    gr.addColorStop(1, '#682ec4');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    // Glossy anime hair sheen bands
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(w * 0.2, 0, w * 0.14, h);
    g.fillStyle = 'rgba(30, 8, 60, 0.12)';
    for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 3);
  });
}

function zenBodysuitTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#141926';
    g.fillRect(0, 0, w, h);
    // Armored chest plates
    g.fillStyle = '#1d2536';
    g.beginPath(); g.moveTo(w * 0.14, h * 0.16); g.lineTo(w * 0.48, h * 0.28); g.lineTo(w * 0.46, h * 0.56); g.lineTo(w * 0.18, h * 0.48); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(w * 0.86, h * 0.16); g.lineTo(w * 0.52, h * 0.28); g.lineTo(w * 0.54, h * 0.56); g.lineTo(w * 0.82, h * 0.48); g.closePath(); g.fill();
    // Glowing cyan diagonal V-lines
    g.strokeStyle = '#28c8ff'; g.lineWidth = 6; g.lineCap = 'round';
    g.beginPath(); g.moveTo(w * 0.22, h * 0.18); g.lineTo(w * 0.5, h * 0.48); g.lineTo(w * 0.78, h * 0.18); g.stroke();
    g.lineWidth = 4;
    g.beginPath(); g.moveTo(w * 0.28, h * 0.56); g.lineTo(w * 0.5, h * 0.76); g.lineTo(w * 0.72, h * 0.56); g.stroke();
    g.beginPath(); g.moveTo(w * 0.5, h * 0.48); g.lineTo(w * 0.5, h * 0.86); g.stroke();
  });
}

function zenBodysuitEmissive() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#000000';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#28c8ff'; g.lineWidth = 7; g.lineCap = 'round';
    g.beginPath(); g.moveTo(w * 0.22, h * 0.18); g.lineTo(w * 0.5, h * 0.48); g.lineTo(w * 0.78, h * 0.18); g.stroke();
    g.lineWidth = 4.5;
    g.beginPath(); g.moveTo(w * 0.28, h * 0.56); g.lineTo(w * 0.5, h * 0.76); g.lineTo(w * 0.72, h * 0.56); g.stroke();
    g.beginPath(); g.moveTo(w * 0.5, h * 0.48); g.lineTo(w * 0.5, h * 0.86); g.stroke();
  });
}

function zenLegCircuitTex() {
  return canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#1b2232';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#28c8ff'; g.lineWidth = 6; g.lineCap = 'round'; g.lineJoin = 'round';
    // Glowing geometric circuit chevron along front/outer right thigh
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.1);
    g.lineTo(w * 0.5, h * 0.42);
    g.lineTo(w * 0.76, h * 0.62);
    g.lineTo(w * 0.5, h * 0.88);
    g.stroke();
    g.beginPath();
    g.arc(w * 0.5, h * 0.42, 11, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.54);
    g.lineTo(w * 0.28, h * 0.7);
    g.stroke();
  });
}

function zenLegCircuitEmissive() {
  return canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#000000';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#28c8ff'; g.lineWidth = 6.5; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.1);
    g.lineTo(w * 0.5, h * 0.42);
    g.lineTo(w * 0.76, h * 0.62);
    g.lineTo(w * 0.5, h * 0.88);
    g.stroke();
    g.beginPath();
    g.arc(w * 0.5, h * 0.42, 11, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.54);
    g.lineTo(w * 0.28, h * 0.7);
    g.stroke();
  });
}

// ---------------- sneaker builder ----------------

function addSneaker(foot, mats, heroId) {
  const { shoe, sole, white, dark, glowCyan } = mats;
  if (heroId === 'rex') {
    // Chunky red & white arcade high-top
    part(foot, makeShapeMesh([[-0.11, -0.06], [0.22, -0.06], [0.28, -0.02], [0.26, 0.02], [-0.11, 0.02]], 0.21, 0.015), sole, 0.01, -0.065, 0);
    part(foot, new THREE.BoxGeometry(0.32, 0.11, 0.195), shoe, 0.03, 0.01, 0);
    part(foot, new THREE.SphereGeometry(0.102, 12, 8), white, 0.165, 0.0, 0, 0, 0, 0, 1.15, 0.72, 0.96); // white toe cap
    part(foot, new THREE.BoxGeometry(0.13, 0.09, 0.205), white, 0.02, 0.0, 0); // side white panel
    part(foot, new THREE.CylinderGeometry(0.098, 0.106, 0.12, 12), shoe, -0.025, 0.085, 0); // red high-top collar
    part(foot, new THREE.BoxGeometry(0.08, 0.1, 0.11), white, 0.045, 0.085, 0, 0, 0, -0.22); // white tongue/laces
    part(foot, new THREE.BoxGeometry(0.05, 0.08, 0.17), white, -0.105, 0.02, 0); // heel tab
  } else if (heroId === 'nova') {
    // Purple, dark charcoal & white high-top
    part(foot, makeShapeMesh([[-0.10, -0.055], [0.21, -0.055], [0.26, -0.015], [0.24, 0.02], [-0.10, 0.02]], 0.19, 0.014), sole, 0.01, -0.06, 0);
    part(foot, new THREE.BoxGeometry(0.29, 0.1, 0.175), dark, 0.025, 0.01, 0);
    part(foot, new THREE.SphereGeometry(0.09, 12, 8), shoe, 0.15, 0.0, 0, 0, 0, 0, 1.12, 0.72, 0.95); // purple toe
    part(foot, new THREE.BoxGeometry(0.12, 0.05, 0.185), shoe, 0.01, 0.025, 0); // violet side stripe
    part(foot, new THREE.CylinderGeometry(0.088, 0.096, 0.12, 12), shoe, -0.025, 0.08, 0); // purple collar
    part(foot, new THREE.BoxGeometry(0.075, 0.085, 0.095), white, 0.04, 0.075, 0, 0, 0, -0.2); // white tongue/laces
  } else {
    // Cyber Rider: sleek black & glowing cyan sneaker
    part(foot, makeShapeMesh([[-0.11, -0.055], [0.22, -0.055], [0.27, -0.015], [0.25, 0.02], [-0.11, 0.02]], 0.2, 0.014), glowCyan, 0.01, -0.065, 0);
    part(foot, new THREE.BoxGeometry(0.31, 0.1, 0.185), dark, 0.025, 0.01, 0);
    part(foot, new THREE.SphereGeometry(0.095, 12, 8), dark, 0.16, 0.0, 0, 0, 0, 0, 1.16, 0.72, 0.95);
    part(foot, new THREE.BoxGeometry(0.14, 0.032, 0.195), glowCyan, 0.02, 0.02, 0); // cyan sole/side trim
    part(foot, new THREE.CylinderGeometry(0.092, 0.1, 0.12, 12), dark, -0.025, 0.08, 0); // ankle collar
    part(foot, new THREE.TorusGeometry(0.096, 0.018, 6, 14), glowCyan, -0.025, 0.135, 0, Math.PI / 2); // collar glow ring
    part(foot, new THREE.BoxGeometry(0.07, 0.085, 0.095), glowCyan, 0.045, 0.07, 0, 0, 0, -0.22); // cyan tongue
  }
}

// ---------------- main builder ----------------

// Module-level shared PBR maps (zero redundant texture creation across hero builds/rematches)
let _heroPbr = null;
function getHeroPbr() {
  if (!_heroPbr) {
    const fabricPbr = makePBRFabricMaps(3, 3);
    const leatherPbr = makePBRLeatherMaps(2, 2);
    const metalPbr = makePBRBrushedMetalMaps(2, 2);
    for (const set of [fabricPbr, leatherPbr, metalPbr]) {
      set.normalMap.userData.shared = true;
      set.roughnessMap.userData.shared = true;
    }
    _heroPbr = { fabricPbr, leatherPbr, metalPbr };
  }
  return _heroPbr;
}

export function buildHero(heroId) {
  const L = LOOK[heroId] || LOOK.rex;
  const shared = makeShared(L.rim);
  const mats = [];
  const cache = new Map();

  const M = (color, o) => {
    const key = color + JSON.stringify(o || {});
    if (cache.has(key)) return cache.get(key);
    const m = charMat(color, shared, o);
    if (o?.side != null) m.side = o.side;
    mats.push(m);
    cache.set(key, m);
    return m;
  };
  const texM = (color, tex, o = {}) => {
    const m = charMat(color, shared, o);
    m.map = tex;
    if (o.emissiveMap) m.emissiveMap = o.emissiveMap;
    if (o.side != null) m.side = o.side;
    m.needsUpdate = true;
    mats.push(m);
    return m;
  };
  const glowM = (color, k = 2.0) => M(color, { emissive: color, emissiveIntensity: k, rimStr: 0.2 });

  const { fabricPbr, leatherPbr, metalPbr } = getHeroPbr();

  const skin = M(L.skin, { roughness: 0.50 });
  const top = M(L.top, { roughness: 1.0 });
  top.normalMap = fabricPbr.normalMap; top.normalScale.set(0.65, 0.65); top.roughnessMap = fabricPbr.roughnessMap; top.envMapIntensity = 0.75;
  const top2 = M(L.top2, { roughness: 1.0 });
  top2.normalMap = fabricPbr.normalMap; top2.normalScale.set(0.55, 0.55); top2.roughnessMap = fabricPbr.roughnessMap; top2.envMapIntensity = 0.75;
  const pants = M(L.pants, { roughness: 1.0 });
  pants.normalMap = fabricPbr.normalMap; pants.normalScale.set(0.8, 0.8); pants.roughnessMap = fabricPbr.roughnessMap; pants.envMapIntensity = 0.7;
  const shoe = M(L.shoe, { roughness: 1.0 });
  shoe.normalMap = leatherPbr.normalMap; shoe.normalScale.set(0.55, 0.55); shoe.roughnessMap = leatherPbr.roughnessMap; shoe.envMapIntensity = 1.25;
  const sole = M(L.sole, { roughness: 0.44, envMapIntensity: 0.9 });
  const hair = M(L.hair, { roughness: 0.36, metalness: 0.10, envMapIntensity: 1.15 });
  const glove = M(L.glove, { roughness: 1.0, metalness: 0.15 });
  glove.normalMap = leatherPbr.normalMap; glove.normalScale.set(0.65, 0.65); glove.roughnessMap = leatherPbr.roughnessMap; glove.envMapIntensity = 1.2;
  const dark = M(0x16161e, { roughness: 0.40, metalness: 0.25, envMapIntensity: 1.05 });
  const white = M(0xf4f4f8, { roughness: 0.36, envMapIntensity: 1.0 });
  const gold = M(L.gold || 0xe6b44a, { metalness: 0.92, roughness: 1.0 });
  gold.normalMap = metalPbr.normalMap; gold.normalScale.set(0.4, 0.4); gold.roughnessMap = metalPbr.roughnessMap; gold.envMapIntensity = 1.6;
  const silver = M(0xcbd0dc, { metalness: 0.9, roughness: 1.0 });
  silver.normalMap = metalPbr.normalMap; silver.normalScale.set(0.4, 0.4); silver.roughnessMap = metalPbr.roughnessMap; silver.envMapIntensity = 1.6;
  const glowCyan = glowM(0x1dbaf0, 0.95);
  const violetTrim = M(0x9b4dff, { roughness: 0.45, emissive: 0x3b1280, emissiveIntensity: 0.35 });
  const shoeMats = { shoe, sole, white, dark, glowCyan };

  const root = new THREE.Group();
  const fall = grp(root);
  const spin = grp(fall);
  const pelvis = grp(spin, 0, 0.95, 0);
  const spine = grp(pelvis, 0, 0.06, 0);
  const neck = grp(spine, 0, 0.68, 0);
  const head = grp(neck, 0, 0.04, 0);
  const rig = { root, fall, spin, pelvis, spine, neck, head, shared, mats, heroId, arms: [], legs: [], tails: [], coat: null, extras: [] };

  // ---------- LEGS ----------
  const zenLegCircuitMat = heroId === 'zen'
    ? texM(0xffffff, zenLegCircuitTex(), { roughness: 0.68, emissive: 0x22b8f5, emissiveMap: zenLegCircuitEmissive(), emissiveIntensity: 0.95 })
    : null;

  for (const s of [-1, 1]) {
    const hipZ = s * (heroId === 'rex' ? 0.165 : heroId === 'nova' ? 0.135 : 0.145);
    const hip = grp(pelvis, 0, -0.04, hipZ);
    const knee = grp(hip, 0, -0.43, 0);
    const foot = grp(knee, 0, -0.42, 0);

    if (heroId === 'rex') {
      // Baggy dark charcoal cargo pants
      part(hip, lathe([[0.12, 0.04], [0.16, -0.08], [0.165, -0.26], [0.138, -0.43]], 14), pants);
      // Side cargo pocket + flap
      part(hip, new THREE.BoxGeometry(0.16, 0.19, 0.06), pants, 0.01, -0.24, s * 0.16);
      part(hip, new THREE.BoxGeometry(0.17, 0.055, 0.072), dark, 0.01, -0.16, s * 0.162);
      // Tapered lower leg with ankle gather
      part(knee, lathe([[0.142, 0.04], [0.155, -0.16], [0.148, -0.30], [0.105, -0.39]], 14), pants);
      part(knee, new THREE.TorusGeometry(0.108, 0.025, 6, 14), dark, 0, -0.37, 0, Math.PI / 2);
    } else if (heroId === 'nova') {
      const pocketMat = M(L.pocket, { roughness: 0.6 });
      // Baggy purple-charcoal jogger thighs
      part(hip, lathe([[0.115, 0.04], [0.155, -0.09], [0.158, -0.25], [0.125, -0.43]], 14), pants);
      // Violet-trimmed cargo pocket on outer thigh
      part(hip, new THREE.BoxGeometry(0.14, 0.17, 0.055), pocketMat, 0.01, -0.25, s * 0.15);
      part(hip, new THREE.BoxGeometry(0.148, 0.048, 0.066), violetTrim, 0.01, -0.175, s * 0.152);
      // Gathered jogger calf with bold violet cuff
      part(knee, lathe([[0.132, 0.04], [0.152, -0.18], [0.135, -0.31], [0.095, -0.38]], 14), pants);
      part(knee, new THREE.TorusGeometry(0.098, 0.028, 6, 14), violetTrim, 0, -0.355, 0, Math.PI / 2);
    } else {
      // Cyber Rider: sleek tapered trousers; glowing cyan circuit on RIGHT leg (s === 1, viewer's left!)
      const thighMat = s === 1 ? zenLegCircuitMat : pants;
      part(hip, lathe([[0.11, 0.04], [0.142, -0.1], [0.138, -0.28], [0.112, -0.43]], 14), thighMat, 0, 0, 0, 0, -Math.PI * 0.5, 0);
      part(knee, lathe([[0.115, 0.04], [0.122, -0.18], [0.105, -0.32], [0.088, -0.39]], 14), pants);
      if (s === 1) {
        // Extra crisp raised glowing chevron line down right shin/knee
        part(knee, new THREE.BoxGeometry(0.025, 0.24, 0.025), glowCyan, 0.115, -0.14, 0.03, 0, 0, 0.08);
      }
      part(knee, new THREE.TorusGeometry(0.092, 0.018, 6, 14), dark, 0, -0.36, 0, Math.PI / 2);
    }

    addSneaker(foot, shoeMats, heroId);
    rig.legs.push({ hip, knee, foot, s });
  }

  // ---------- PELVIS / BELT ----------
  if (heroId === 'rex') {
    part(pelvis, new THREE.SphereGeometry(0.22, 16, 12), pants, 0, 0, 0, 0, 0, 0, 0.86, 0.72, 1.28);
    // Thick dark belt + gold buckle + gold pocket trims
    part(pelvis, new THREE.CylinderGeometry(0.23, 0.23, 0.082, 18), M(0x261e1a, { roughness: 0.55 }), 0, 0.105, 0, 0, 0, 0, 0.86, 1, 1.27);
    part(pelvis, new THREE.BoxGeometry(0.045, 0.09, 0.11), gold, 0.205, 0.105, 0);
    part(pelvis, new THREE.BoxGeometry(0.052, 0.05, 0.062), dark, 0.208, 0.105, 0);
    for (const s of [-1, 1]) {
      part(pelvis, new THREE.BoxGeometry(0.055, 0.11, 0.035), gold, 0.08, 0.06, s * 0.245, 0.2, 0, -0.35);
    }
  } else if (heroId === 'nova') {
    part(pelvis, new THREE.SphereGeometry(0.205, 16, 12), pants, 0, 0, 0, 0, 0, 0, 0.82, 0.7, 1.18);
    part(pelvis, new THREE.CylinderGeometry(0.208, 0.208, 0.068, 18), dark, 0, 0.105, 0, 0, 0, 0, 0.82, 1, 1.18);
    part(pelvis, new THREE.BoxGeometry(0.038, 0.07, 0.085), silver, 0.178, 0.105, 0);
  } else {
    part(pelvis, new THREE.SphereGeometry(0.21, 16, 12), pants, 0, 0, 0, 0, 0, 0, 0.84, 0.68, 1.18);
    part(pelvis, new THREE.CylinderGeometry(0.218, 0.218, 0.075, 18), dark, 0, 0.105, 0, 0, 0, 0, 0.84, 1, 1.18);
    // Glowing cyan square digital buckle
    part(pelvis, new THREE.BoxGeometry(0.048, 0.082, 0.1), dark, 0.188, 0.105, 0);
    part(pelvis, new THREE.BoxGeometry(0.054, 0.054, 0.068), glowCyan, 0.192, 0.105, 0);
  }

  // ---------- TORSO ----------
  if (heroId === 'rex') {
    const teeMat = texM(0xffffff, rexTeeTex(), { roughness: 0.75 });
    // Fitted charcoal inner graphic tee
    part(spine, lathe([[0.21, 0.02], [0.24, 0.22], [0.285, 0.45], [0.26, 0.63], [0.13, 0.69]], 18), teeMat, 0, 0, 0, 0, -Math.PI / 2, 0, 1.16, 1, 0.84);
    // Ribbed dark waist hem under vest
    part(spine, new THREE.CylinderGeometry(0.24, 0.225, 0.07, 18), dark, 0, 0.06, 0, 0, 0, 0, 0.86, 1, 1.24);
    // Sleeveless red hoodie vest — solid back shell + left/right open front revealing the graphic tee!
    part(spine, lathe([[0.235, 0.08], [0.262, 0.25], [0.312, 0.48], [0.28, 0.65], [0.16, 0.70]], 18, Math.PI * 1.24, Math.PI * 1.52), M(L.top, { roughness: 0.6, side: THREE.DoubleSide }), 0, 0, 0, 0, -Math.PI / 2, 0, 1.19, 1, 0.88);
    // Thick zipper seam borders framing the open front tee
    for (const s of [-1, 1]) {
      part(spine, tube([[0.215, 0.09, s * 0.145], [0.246, 0.3, s * 0.155], [0.236, 0.52, s * 0.165], [0.145, 0.67, s * 0.14]], 0.022, 10, 8), top2);
      // Hanging drawstrings
      part(spine, tube([[0.205, 0.60, s * 0.105], [0.248, 0.47, s * 0.11], [0.240, 0.36, s * 0.098]], 0.009, 8, 6), dark);
      part(spine, new THREE.CylinderGeometry(0.013, 0.011, 0.032, 6), white, 0.240, 0.35, s * 0.098);
    }
    // Soft draped hoodie collar & folded hood resting naturally behind shoulders
    part(spine, new THREE.TorusGeometry(0.19, 0.056, 8, 20, Math.PI * 1.25), top, 0.0, 0.65, 0, Math.PI / 2, 0, Math.PI * 0.88, 1.05, 1.16, 1);
    part(spine, new THREE.SphereGeometry(0.185, 14, 10), top, -0.155, 0.56, 0, 0.25, 0, 0.42, 0.82, 0.95, 1.22);
    // Muscular neck
    part(spine, new THREE.CylinderGeometry(0.112, 0.138, 0.18, 12), skin, 0.01, 0.69, 0);
  } else if (heroId === 'nova') {
    // Toned bare midriff
    part(spine, lathe([[0.175, 0.02], [0.16, 0.18], [0.19, 0.34], [0.23, 0.48]], 16), skin, 0, 0, 0, 0, 0, 0, 1.0, 1, 0.78);
    // Dark purple cropped racerback sports top
    part(spine, lathe([[0.198, 0.32], [0.228, 0.44], [0.238, 0.56], [0.19, 0.63]], 16), top, 0, 0, 0, 0, 0, 0, 1.05, 1, 0.82);
    // Bright violet hem & neckline trim
    part(spine, new THREE.TorusGeometry(0.168, 0.02, 6, 18), violetTrim, 0.01, 0.33, 0, Math.PI / 2, 0, 0, 1.05, 1.24, 1);
    // Shoulder straps (racerback X visible from back!)
    for (const s of [-1, 1]) {
      part(spine, tube([[0.11, 0.56, s * 0.125], [0.0, 0.66, s * 0.11], [-0.125, 0.56, s * 0.055], [-0.16, 0.44, 0]], 0.018, 10, 6), violetTrim);
    }
    // Slender neck + black choker
    part(spine, new THREE.CylinderGeometry(0.08, 0.098, 0.17, 12), skin, 0.01, 0.68, 0);
    part(spine, new THREE.TorusGeometry(0.086, 0.02, 6, 16), dark, 0.01, 0.68, 0, Math.PI / 2);
    part(spine, new THREE.BoxGeometry(0.022, 0.022, 0.032), violetTrim, 0.098, 0.68, 0);
  } else {
    // Cyber Rider: black bodysuit with glowing cyan chest armor + open trench coat
    const suitMat = texM(0xffffff, zenBodysuitTex(), { roughness: 0.52, emissive: 0x22b8f5, emissiveMap: zenBodysuitEmissive(), emissiveIntensity: 0.9 });
    part(spine, lathe([[0.185, 0.02], [0.21, 0.22], [0.255, 0.47], [0.225, 0.64], [0.11, 0.69]], 18), suitMat, 0, 0, 0, 0, -Math.PI / 2, 0, 1.12, 1, 0.80);
    // Outer open dark slate-navy trench coat upper torso — open in FRONT (+x)!
    const coatOuterMat = M(L.top, { roughness: 0.66, side: THREE.DoubleSide });
    part(spine, lathe([[0.218, 0.04], [0.242, 0.26], [0.292, 0.49], [0.268, 0.66], [0.145, 0.70]], 18, Math.PI * 1.28, Math.PI * 1.44), coatOuterMat, 0, 0, 0, 0, -Math.PI / 2, 0, 1.15, 1, 0.86);
    // Glowing cyan lapels framing the open front bodysuit
    for (const s of [-1, 1]) {
      part(spine, tube([[0.16, 0.06, s * 0.165], [0.195, 0.30, s * 0.18], [0.188, 0.54, s * 0.185], [0.115, 0.68, s * 0.14]], 0.015, 10, 6), glowCyan);
    }
    // Glowing cyan back spine V-chevron (BACK VIEW signature!)
    for (const s of [-1, 1]) {
      part(spine, tube([[-0.22, 0.54, s * 0.17], [-0.252, 0.39, s * 0.09], [-0.222, 0.20, 0]], 0.014, 8, 6), glowCyan);
    }
    // Soft draped hood resting DOWN on upper back with cyan edge trim
    part(spine, new THREE.TorusGeometry(0.182, 0.052, 8, 20, Math.PI * 1.25), top, -0.01, 0.65, 0, Math.PI / 2, 0, Math.PI * 0.88, 1.05, 1.18, 1);
    part(spine, new THREE.TorusGeometry(0.186, 0.015, 6, 20, Math.PI * 1.18), glowCyan, -0.015, 0.68, 0, Math.PI / 2, 0, Math.PI * 0.91, 1.05, 1.18, 1);
    part(spine, new THREE.SphereGeometry(0.175, 14, 10), top, -0.15, 0.55, 0, 0.22, 0, 0.38, 0.80, 0.95, 1.18);
    // High collar neck
    part(spine, new THREE.CylinderGeometry(0.105, 0.125, 0.18, 12), top2, 0.01, 0.69, 0);

    // Long split swallow-tail coat skirt (double-sided, animated via rig.coat)
    const coat = grp(pelvis, 0, 0.11, 0);
    const gap = 1.08;
    const skirtGeo = lathe([[0.23, 0.0], [0.29, -0.25], [0.39, -0.58], [0.47, -0.84]], 18, Math.PI * 0.5 + gap / 2, Math.PI * 2 - gap);
    part(coat, skirtGeo, coatOuterMat, 0, 0, 0, 0, 0, 0, 0.94, 1, 1.04);
    // Glowing cyan bottom hem trim aligned directly with front slit
    part(coat, new THREE.TorusGeometry(0.455, 0.015, 5, 24, Math.PI * 2 - gap), glowCyan, 0, -0.83, 0, Math.PI / 2, 0, gap / 2, 0.94, 1.04, 1);
    // Glowing cyan vertical front slit lapels
    for (const s of [-1, 1]) {
      part(coat, tube([[0.18, 0.0, s * 0.12], [0.25, -0.35, s * 0.20], [0.31, -0.82, s * 0.28]], 0.015, 8, 6), glowCyan);
    }
    // Back center glowing cyan chevron accent flush along coat back
    for (const s of [-1, 1]) {
      part(coat, tube([[-0.35, -0.52, 0], [-0.425, -0.80, s * 0.095]], 0.013, 6, 6), glowCyan);
    }
    rig.coat = coat;
  }

  // ---------- ARMS & HANDS ----------
  const rexTattooMat = heroId === 'rex' ? texM(0xffffff, rexTattooTex(), { roughness: 0.56 }) : null;

  for (const s of [-1, 1]) {
    // s = -1 => left arm (arms[0], viewer right in front view)
    // s = +1 => right arm (arms[1], viewer left in front view)
    const sh = grp(spine, 0, 0.58, s * L.sh);
    const el = grp(sh, 0, -0.34, 0);
    const hand = grp(el, 0, -0.31, 0);

    if (heroId === 'rex') {
      // Sleeveless vest armhole seam + massive muscular deltoid & bicep with tattoo on left arm (-z)
      part(sh, new THREE.TorusGeometry(0.118, 0.03, 6, 14), top, 0, 0.035, -s * 0.065, Math.PI / 2, s * 0.65, 0, 1.0, 0.92, 0.85);
      part(sh, new THREE.SphereGeometry(0.136, 14, 10), skin, 0, -0.02, 0, 0, 0, 0, 0.98, 0.95, 0.96);
      part(sh, lathe([[0.118, 0.0], [0.132, -0.13], [0.105, -0.27], [0.095, -0.34]], 14), s === -1 ? rexTattooMat : skin, 0, 0, 0, 0, 0, 0);
      // Forearm
      part(el, lathe([[0.10, 0.02], [0.112, -0.1], [0.088, -0.23], [0.075, -0.30]], 12), skin);
      // Fingerless black leather brawler glove + red knuckle pad + wrist strap
      part(el, new THREE.CylinderGeometry(0.088, 0.084, 0.072, 12), glove, 0, -0.26, 0);
      part(el, new THREE.BoxGeometry(0.095, 0.035, 0.095), M(L.accent, { roughness: 0.4 }), 0.015, -0.26, 0);
      part(hand, new THREE.SphereGeometry(0.095, 12, 8), glove, 0.01, -0.02, 0, 0, 0, 0, 1.05, 0.92, 0.86);
      part(hand, new THREE.BoxGeometry(0.085, 0.055, 0.085), M(L.accent, { roughness: 0.4 }), 0.055, -0.01, 0); // red knuckle guard
      part(hand, new THREE.BoxGeometry(0.06, 0.055, 0.072), skin, 0.04, -0.075, 0); // bare fingers
    } else if (heroId === 'nova') {
      part(sh, new THREE.SphereGeometry(0.086, 12, 8), skin, 0, -0.02, 0);
      part(sh, lathe([[0.08, 0.0], [0.082, -0.15], [0.07, -0.33]], 12), skin);
      // Dark forearm warmer + padded violet elbow guard
      part(el, new THREE.SphereGeometry(0.082, 10, 8), M(L.pocket, { roughness: 0.5 }), -0.02, 0.0, 0);
      part(el, lathe([[0.078, 0.0], [0.082, -0.14], [0.068, -0.29]], 12), top);
      part(el, new THREE.TorusGeometry(0.078, 0.018, 6, 12), violetTrim, 0, -0.05, 0, Math.PI / 2);
      // Fingerless glove
      part(hand, new THREE.SphereGeometry(0.075, 10, 8), glove, 0.01, -0.02, 0, 0, 0, 0, 1.0, 0.92, 0.82);
      part(hand, new THREE.BoxGeometry(0.05, 0.048, 0.058), skin, 0.035, -0.065, 0);
    } else {
      // Cyber Rider: structured trench sleeve with thick glowing cyan rolled cuff
      part(sh, new THREE.SphereGeometry(0.125, 12, 10), top, 0, -0.01, 0, 0, 0, 0, 1.0, 0.9, 1.0);
      part(sh, lathe([[0.115, 0.0], [0.112, -0.18], [0.105, -0.34]], 12), top);
      // Upper forearm sleeve ends in bold cyan cuff band
      part(el, lathe([[0.105, 0.0], [0.108, -0.11], [0.102, -0.14]], 12), top);
      part(el, new THREE.CylinderGeometry(0.11, 0.108, 0.058, 12), glowCyan, 0, -0.155, 0);
      part(el, lathe([[0.082, -0.17], [0.075, -0.30]], 12), dark);
      // Asymmetric glove matching turnaround: LEFT hand (s === -1) is armored cyan cyber gauntlet!
      if (s === -1) {
        const gauntletMat = M(0x1da8ec, { roughness: 0.34, metalness: 0.35, emissive: 0x0e6fb8, emissiveIntensity: 0.65 });
        part(el, new THREE.CylinderGeometry(0.094, 0.088, 0.095, 12), gauntletMat, 0, -0.255, 0);
        part(el, new THREE.TorusGeometry(0.095, 0.012, 6, 14), glowCyan, 0, -0.21, 0, Math.PI / 2);
        part(hand, new THREE.SphereGeometry(0.096, 12, 8), gauntletMat, 0.01, -0.02, 0, 0, 0, 0, 1.08, 0.95, 0.92);
        part(hand, new THREE.BoxGeometry(0.04, 0.032, 0.09), glowCyan, 0.072, -0.01, 0); // knuckle glow bar
        part(hand, new THREE.BoxGeometry(0.068, 0.055, 0.08), dark, 0.045, -0.068, 0);
      } else {
        part(el, new THREE.TorusGeometry(0.078, 0.016, 6, 12), glowCyan, 0, -0.25, 0, Math.PI / 2);
        part(hand, new THREE.SphereGeometry(0.082, 10, 8), dark, 0.01, -0.02, 0, 0, 0, 0, 1.02, 0.92, 0.86);
      }
    }

    rig.arms.push({ sh, el, hand, s });
  }

  // ---------- HEAD & FACE ----------
  const hc = grp(head, 0, 0.195, 0);
  const headRadius = heroId === 'nova' ? 0.245 : 0.258;
  const faceMat = texM(0xffffff, faceTex(heroId), { roughness: heroId === 'zen' ? 0.42 : 0.54 });
  part(hc, new THREE.SphereGeometry(headRadius, 24, 18), faceMat, 0, 0, 0, 0, 0, 0, 0.98, 1.04, 0.92);
  // Subtle sculpted chin taper & nose
  const chinMat = heroId === 'zen' ? M(0x3cbef5, { roughness: 0.44 }) : skin;
  part(hc, new THREE.SphereGeometry(headRadius * 0.52, 12, 8), chinMat, 0.075, -0.135, 0, 0, 0, 0, 0.85, 0.72, 0.82);
  part(hc, new THREE.SphereGeometry(0.036, 8, 6), chinMat, headRadius * 0.94, -0.04, 0, 0, 0, 0, 0.78, 0.75, 0.52);
  for (const s of [-1, 1]) {
    part(hc, new THREE.SphereGeometry(0.056, 8, 6), chinMat, -0.01, -0.01, s * (headRadius * 0.91), 0, 0, 0, 0.7, 1.02, 0.45);
    if (heroId === 'nova') {
      // Cyan drop earrings
      part(hc, new THREE.ConeGeometry(0.025, 0.068, 6), glowCyan, -0.01, -0.095, s * (headRadius * 0.93), Math.PI, 0, 0);
    }
  }

  // ---------- HAIR & SIGNATURE HEADGEAR ----------
  if (heroId === 'rex') {
    // Full brown hair cap + layered spiky crown & swept bangs
    part(hc, new THREE.SphereGeometry(0.272, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), hair, -0.025, 0.035, 0, 0, 0, 0.2);
    const spikes = [
      // front/top spiky tuft swept slightly up & forward-right
      [[0.08, 0.21, -0.06], [0.16, 0.34, -0.08], [0.12, 0.43, -0.07], 0.072, 0.01],
      [[0.05, 0.23, 0.06], [0.13, 0.36, 0.10], [0.06, 0.45, 0.10], 0.074, 0.01],
      [[-0.02, 0.24, 0.0], [-0.04, 0.40, 0.0], [-0.14, 0.46, 0.0], 0.082, 0.01],
      // side spikes
      [[-0.03, 0.18, 0.20], [-0.08, 0.28, 0.30], [-0.18, 0.30, 0.29], 0.065, 0.01],
      [[-0.03, 0.18, -0.20], [-0.08, 0.28, -0.30], [-0.18, 0.30, -0.29], 0.065, 0.01],
      [[0.06, 0.14, 0.22], [0.04, 0.22, 0.32], [-0.06, 0.24, 0.33], 0.058, 0.01],
      [[0.06, 0.14, -0.22], [0.04, 0.22, -0.32], [-0.06, 0.24, -0.33], 0.058, 0.01],
      // back spikes sweeping backward
      [[-0.12, 0.19, 0.12], [-0.24, 0.28, 0.16], [-0.34, 0.27, 0.15], 0.068, 0.01],
      [[-0.12, 0.19, -0.12], [-0.24, 0.28, -0.16], [-0.34, 0.27, -0.15], 0.068, 0.01],
      [[-0.16, 0.17, 0.0], [-0.30, 0.24, 0.0], [-0.39, 0.21, 0.0], 0.072, 0.01],
      // nape hair
      [[-0.22, 0.04, 0.0], [-0.25, -0.09, 0.0], [-0.22, -0.19, 0.0], 0.095, 0.025],
    ];
    for (const [p0, p1, p2, r0, r1] of spikes) part(hc, taperedLock([p0, p1, p2], r0, r1), hair);
    // Bold crimson headband + back knot + two flowing animated ribbon tails
    part(hc, new THREE.TorusGeometry(0.26, 0.044, 8, 28), M(L.accent, { roughness: 0.55 }), 0.0, 0.115, 0, Math.PI / 2, 0.06, 0, 1.0, 0.94, 1);
    part(hc, new THREE.SphereGeometry(0.056, 10, 8), M(L.accent), -0.26, 0.11, 0);
    for (const s of [-1, 1]) {
      const tl = grp(hc, -0.26, 0.11, s * 0.03);
      part(tl, makeShapeMesh([[0, -0.03], [-0.34, -0.048], [-0.28, 0], [-0.36, 0.042], [0, 0.03]], 0.018, 0.005), M(L.accent, { roughness: 0.55 }));
      rig.tails.push({ g: tl, s, base: 0.32 + s * 0.18, kind: 'band' });
    }
  } else if (heroId === 'nova') {
    const tailMat = texM(0xffffff, novaHairGradTex(), { roughness: 0.42 });
    // Purple crown cap + layered side bangs
    part(hc, new THREE.SphereGeometry(0.268, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.60), hair, -0.015, 0.035, 0, 0, 0, 0.28);
    // Swept bangs across forehead (parted slightly higher to keep eyebrows crisp)
    part(hc, taperedLock([[0.12, 0.21, 0.02], [0.22, 0.16, -0.10], [0.19, 0.07, -0.17]], 0.056, 0.014), hair);
    part(hc, taperedLock([[0.12, 0.20, -0.04], [0.22, 0.15, 0.12], [0.18, 0.06, 0.18]], 0.054, 0.014), hair);
    for (const s of [-1, 1]) {
      // Side framing hair locks
      part(hc, taperedLock([[0.06, 0.12, s * 0.21], [0.08, -0.04, s * 0.24], [0.09, -0.22, s * 0.20]], 0.052, 0.012), hair);
      // High cyan/teal hair tie scrunchie
      const base = grp(hc, -0.06, 0.21, s * 0.225);
      part(base, new THREE.TorusGeometry(0.062, 0.026, 8, 14), M(L.hair2, { roughness: 0.35 }), 0, 0, 0, 0.2, 0.4, s * 0.6);
      // Upper bouncy twin-tail curve (animated)
      const t1 = grp(base, -0.02, 0.0, s * 0.04);
      part(t1, taperedLock([[0, 0, 0], [-0.08, 0.06, s * 0.16], [-0.14, -0.14, s * 0.28], [-0.12, -0.34, s * 0.24]], 0.072, 0.082, 12, 9), tailMat);
      // Lower sweeping curl tip (secondary animation)
      const t2 = grp(t1, -0.12, -0.33, s * 0.24);
      part(t2, taperedLock([[0, 0, 0], [0.02, -0.16, s * 0.08], [-0.04, -0.30, s * 0.0], [-0.08, -0.36, -s * 0.06]], 0.08, 0.012, 10, 8), tailMat);
      rig.tails.push({ g: t1, g2: t2, s, base: -0.25, kind: 'twin' });
    }
  } else {
    // Cyber Rider: fuller messy spiky jet-black hair (hood is DOWN on his back!)
    part(hc, new THREE.SphereGeometry(0.28, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.58), hair, -0.02, 0.042, 0, 0, 0, 0.2);
    const zenSpikes = [
      [[0.08, 0.22, 0.06], [0.19, 0.21, 0.12], [0.24, 0.10, 0.14], 0.075, 0.014],
      [[0.08, 0.22, -0.06], [0.20, 0.20, -0.10], [0.25, 0.09, -0.10], 0.078, 0.014],
      [[0.05, 0.23, 0.0], [0.15, 0.29, 0.02], [0.22, 0.20, 0.02], 0.082, 0.014],
      [[0.0, 0.24, -0.10], [0.06, 0.34, -0.15], [-0.04, 0.38, -0.17], 0.078, 0.012],
      [[0.0, 0.24, 0.08], [0.05, 0.35, 0.11], [-0.06, 0.40, 0.10], 0.082, 0.012],
      [[-0.06, 0.22, 0.15], [-0.18, 0.31, 0.20], [-0.27, 0.28, 0.19], 0.074, 0.012],
      [[-0.06, 0.22, -0.15], [-0.18, 0.31, -0.20], [-0.27, 0.28, -0.19], 0.074, 0.012],
      [[-0.12, 0.20, 0.0], [-0.25, 0.27, 0.0], [-0.34, 0.21, 0.0], 0.084, 0.012],
      [[-0.18, 0.06, 0.0], [-0.23, -0.08, 0.0], [-0.20, -0.19, 0.0], 0.10, 0.028],
    ];
    for (const [p0, p1, p2, r0, r1] of zenSpikes) part(hc, taperedLock([p0, p1, p2], r0, r1), hair);
  }

  mergeRig(root);
  const outlineMat = makeOutlineMat();
  mats.push(outlineMat);
  attachOutlines(root, outlineMat);
  root.scale.setScalar(L.scale);
  rig.scale = L.scale;
  rig.pose = newPose();
  rig.cur = newPose();
  rig.phase = 0;
  rig.jab = 1;
  rig.tailV = 0;
  rig.tailA = 0;
  rig.koT = 0;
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

export function animateHero(rig, st) {
  const { dt, t } = st;
  const P = rig.pose;
  const hero = rig.heroId;
  for (const k of POSE_KEYS) P[k] = 0;
  const breathe = Math.sin(t * 2.2 + (hero === 'nova' ? 1 : 0));

  if (hero === 'zen') {
    Object.assign(P, { py: -0.03 + breathe * 0.012, sz: -0.04, shZ0: 0.25, shZ1: 0.35, shX0: 0.18, shX1: -0.18, elZ0: 0.9, elZ1: 1.1, hipZ0: 0.12, hipZ1: -0.1, knZ0: -0.15, knZ1: -0.15, hipX0: 0.06, hipX1: -0.06, sx: 0, hz: 0.04 });
  } else {
    const bounce = hero === 'nova' ? Math.abs(Math.sin(t * 4.2)) * 0.035 : 0;
    Object.assign(P, { py: -0.06 + breathe * 0.012 + bounce, sz: -0.1, sy: 0.18, hy: -0.15, shZ0: 0.75, shZ1: 0.5, shX0: 0.25, shX1: -0.32, elZ0: 2.0, elZ1: 2.05, hipZ0: 0.3, hipZ1: -0.22, knZ0: -0.35, knZ1: -0.3, hipX0: 0.1, hipX1: -0.1, ftZ0: 0.05, ftZ1: 0.15 });
  }
  P.shZ0 += breathe * 0.03;
  P.shZ1 += breathe * 0.03;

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

  if (st.air) {
    const up = st.vy > 0;
    mixP(P, { py: 0.02, hipZ0: 0.95, knZ0: -1.3, hipZ1: -0.25, knZ1: -0.55, shZ0: up ? 0.6 : 1.1, shZ1: up ? 0.2 : 1.0, shX0: 0.75, shX1: -0.75, elZ0: 0.7, elZ1: 0.8, sz: up ? -0.15 : 0.12, hz: up ? 0.15 : -0.1, ftZ0: 0.3 }, 1);
  }

  let attackSpin = 0;
  if (st.attackKey && st.attackT < 2) {
    const dur = (ATTACK_DUR[hero] || ATTACK_DUR.rex)[st.attackKey] || 0.4;
    const p = st.attackT / dur;
    const w = env(p, 0.1, 0.35);
    if (w > 0) mixP(P, attackPose(hero, st.attackKey, p, rig), w);
    if (hero === 'nova' && st.attackKey === 'r' && p <= 1) attackSpin = smooth(clamp01(p * 1.15)) * Math.PI * 4;
  }

  if (st.hitW > 0) {
    const sh = Math.sin(t * 60) * 0.05 * st.hitW;
    mixP(P, { sz: 0.5 + sh, hz: 0.4, py: -0.12, shZ0: -0.4, shZ1: -0.6, shX0: 0.6, shX1: -0.6, elZ0: 0.7, elZ1: 0.5, hipZ0: -0.2, hipZ1: 0.3, knZ0: -0.5, knZ1: -0.3 }, st.hitW);
  }

  let fallZ = 0, fallY = 0;
  if (st.ko) {
    const k = clamp01(st.koT / 0.55);
    const e = k * k;
    const bounce = st.koT > 0.55 ? Math.exp(-(st.koT - 0.55) * 7) * Math.abs(Math.sin((st.koT - 0.55) * 14)) * 0.12 : 0;
    fallZ = e * 1.5 - bounce; fallY = e * 0.28 + bounce * 0.5;
    mixP(P, { sz: 0.2, hz: 0.5, shZ0: 2.4, shZ1: 2.7, shX0: 0.7, shX1: -0.5, elZ0: 0.3, elZ1: 0.2, hipZ0: 0.35, hipZ1: -0.05, knZ0: -0.5, knZ1: -0.2, py: -0.05 }, clamp01(st.koT / 0.25));
  }

  const C = rig.cur;
  const a = 1 - Math.exp(-dt * (st.hitW > 0.5 ? 30 : 22));
  for (const k of POSE_KEYS) C[k] += (P[k] - C[k]) * a;
  rig.pelvis.position.y = 0.95 + C.py;
  rig.pelvis.rotation.set(C.px, C.pyaw, C.pz * 0.5);
  rig.spine.rotation.set(C.sx, C.sy, C.sz);
  rig.neck.rotation.set(0, C.hy - C.sy * 0.5, C.hz - C.sz * 0.35);
  for (let i = 0; i < 2; i++) {
    const A = rig.arms[i];
    A.sh.rotation.set(C['shX' + i], 0, C['shZ' + i]);
    A.el.rotation.set(0, 0, C['elZ' + i]);
    const G = rig.legs[i];
    G.hip.rotation.set(C['hipX' + i], 0, C['hipZ' + i]);
    G.knee.rotation.set(0, 0, C['knZ' + i]);
    G.foot.rotation.set(0, 0, C['ftZ' + i] - (C['hipZ' + i] + C['knZ' + i]) * 0.5);
  }
  rig.spin.rotation.y = attackSpin;
  rig.fall.rotation.z = fallZ;
  rig.fall.position.y = fallY;

  const drag = Math.max(-1, Math.min(1, st.fwd / Math.max(1, st.maxSpeed))) * (st.ko ? 0 : 1);
  const tgt = drag * 0.9 + (st.air ? (st.vy > 0 ? -0.5 : 0.6) : 0) + (attackSpin ? 1.0 : 0);
  rig.tailV += ((tgt - rig.tailA) * 60 - rig.tailV * 9) * dt;
  rig.tailA += rig.tailV * dt;
  for (const tl of rig.tails) {
    const wob = Math.sin(t * (tl.kind === 'band' ? 9 : 3) + tl.s * 1.3) * (tl.kind === 'band' ? 0.22 : 0.06);
    if (tl.kind === 'twin') {
      tl.g.rotation.set(tl.s * (0.08 + Math.abs(rig.tailA) * 0.08), 0, -0.18 - rig.tailA * 0.48 + wob - C.sz * 0.4);
      tl.g2.rotation.set(0, 0, -rig.tailA * 0.35 + Math.sin(t * 3 + 1 + tl.s) * 0.08);
    } else if (tl.kind === 'band') {
      tl.g.rotation.set(tl.s * 0.22, tl.s * 0.28, tl.base - rig.tailA * 0.4 + wob);
    } else {
      tl.g.rotation.z = -rig.tailA * 0.25 + wob * 0.5;
    }
  }
  if (rig.coat) rig.coat.rotation.z = -rig.tailA * 0.3 + Math.sin(t * 2.4) * 0.025 - Math.max(0, C.hipZ0, C.hipZ1) * 0.22;
}

export function setGhost(rig, on) {
  if (rig.ghost === on) return;
  rig.ghost = on;
  for (const m of rig.mats) {
    if (m.userData?.isOutline) { m.visible = !on; continue; }
    m.transparent = on;
    m.opacity = on ? 0.35 : 1;
    m.depthWrite = !on;
    m.needsUpdate = true;
  }
}

function mergeRig(root) {
  const groups = [];
  root.traverse((o) => { if (!o.isMesh) groups.push(o); });
  for (const g of groups) {
    const byMat = new Map();
    for (const c of g.children) {
      if (c.isMesh) {
        if (!byMat.has(c.material)) byMat.set(c.material, []);
        byMat.get(c.material).push(c);
      }
    }
    for (const [mat, list] of byMat) {
      if (list.length < 2) continue;
      const geos = list.map((m) => {
        m.updateMatrix();
        const gg = m.geometry.clone();
        gg.applyMatrix4(m.matrix);
        for (const k of Object.keys(gg.attributes)) {
          if (!['position', 'normal', 'uv'].includes(k)) gg.deleteAttribute(k);
        }
        return gg;
      });
      const allIdx = geos.every((x) => x.index);
      const merged = mergeGeometries(allIdx ? geos : geos.map((x) => (x.index ? x.toNonIndexed() : x)), false);
      geos.forEach((x) => x.dispose());
      if (!merged) continue;
      for (const m of list) { g.remove(m); m.geometry.dispose(); }
      const mm = new THREE.Mesh(merged, mat);
      mm.castShadow = true;
      mm.receiveShadow = true;
      g.add(mm);
    }
  }
}
