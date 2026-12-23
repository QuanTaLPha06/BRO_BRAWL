// Readable, archetype-specific held weapons, tinted by weapon.color with emissive accents.
// Built along the hand's -y axis (down when the arm hangs, forward when the arm is extended).
import * as THREE from 'three';
import { makePBRBrushedMetalMaps, makePBRLeatherMaps } from './render-pbr.js';

let _weaponMetalPbr = null, _weaponLeatherPbr = null;
function getWeaponPbr() {
  if (!_weaponMetalPbr) {
    _weaponMetalPbr = makePBRBrushedMetalMaps(2, 2);
    _weaponMetalPbr.normalMap.userData.shared = _weaponMetalPbr.roughnessMap.userData.shared = true;
    _weaponLeatherPbr = makePBRLeatherMaps(2, 2);
    _weaponLeatherPbr.normalMap.userData.shared = _weaponLeatherPbr.roughnessMap.userData.shared = true;
  }
  return { metal: _weaponMetalPbr, leather: _weaponLeatherPbr };
}

function part(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz); m.castShadow = true; parent.add(m); return m;
}

function bladeGeo(len, width) {
  const s = new THREE.Shape();
  s.moveTo(-width / 2, 0); s.lineTo(width / 2, 0); s.lineTo(width / 2, -len * 0.82); s.lineTo(0, -len); s.lineTo(-width / 2, -len * 0.86); s.lineTo(-width / 2, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 1 });
  g.translate(0, 0, -0.015);
  return g;
}

export function buildWeapon(w) {
  const color = new THREE.Color(w?.color || '#ffb020');
  const hot = color.clone().lerp(new THREE.Color(1, 1, 1), 0.35);
  const pbr = getWeaponPbr();
  const metal = new THREE.MeshPhysicalMaterial({
    color: color.clone().lerp(new THREE.Color(0.86, 0.87, 0.92), 0.42),
    metalness: 0.88, roughness: 1.0,
    normalMap: pbr.metal.normalMap, normalScale: new THREE.Vector2(0.5, 0.5),
    roughnessMap: pbr.metal.roughnessMap, clearcoat: 0.4, clearcoatRoughness: 0.16,
    envMapIntensity: 1.85,
  });
  const paint = new THREE.MeshPhysicalMaterial({
    color, metalness: 0.35, roughness: 0.34,
    clearcoat: 0.85, clearcoatRoughness: 0.14, envMapIntensity: 1.4,
  });
  const dark = new THREE.MeshStandardMaterial({
    color: 0x383b4e, metalness: 0.65, roughness: 1.0,
    normalMap: pbr.metal.normalMap, normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: pbr.metal.roughnessMap, envMapIntensity: 1.6,
  });
  const grip = new THREE.MeshStandardMaterial({
    color: 0x2a1a12, roughness: 1.0,
    normalMap: pbr.leather.normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: pbr.leather.roughnessMap, envMapIntensity: 0.85,
  });
  const glow = new THREE.MeshStandardMaterial({ color: hot, emissive: color, emissiveIntensity: 2.35, roughness: 0.22 });
  const glowAdd = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(1.6), transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });
  const g = new THREE.Group(); g.name = 'weapon';
  const spinners = []; const pulses = []; const floaters = [];
  let mount = 'right';
  switch (w?.archetype) {
    case 'heavy_melee': { // war hammer
      part(g, new THREE.CylinderGeometry(0.045, 0.05, 1.25, 8), grip, 0, -0.45, 0);
      for (let i = 0; i < 4; i++) part(g, new THREE.TorusGeometry(0.052, 0.012, 4, 10), dark, 0, -0.05 - i * 0.07, 0, Math.PI / 2);
      part(g, new THREE.BoxGeometry(0.62, 0.36, 0.36), metal, 0, -1.08, 0);
      for (const s of [-1, 1]) part(g, new THREE.CylinderGeometry(0.22, 0.2, 0.08, 8), dark, s * 0.33, -1.08, 0, 0, 0, Math.PI / 2);
      part(g, new THREE.BoxGeometry(0.64, 0.08, 0.38), glow, 0, -1.08, 0);
      part(g, new THREE.ConeGeometry(0.1, 0.25, 6), metal, 0, -1.37, 0, Math.PI);
      pulses.push(glow);
      break;
    }
    case 'light_melee': { // glowing katana
      part(g, new THREE.CylinderGeometry(0.035, 0.035, 0.32, 8), grip, 0, -0.06, 0);
      part(g, new THREE.CylinderGeometry(0.11, 0.11, 0.035, 12), metal, 0, -0.23, 0);
      const bl = part(g, bladeGeo(1.15, 0.1), metal, 0, -0.25, 0);
      part(g, new THREE.BoxGeometry(0.022, 1.0, 0.045), glow, 0.05, -0.78, 0);
      const aura = part(g, new THREE.BoxGeometry(0.2, 1.1, 0.06), glowAdd, 0, -0.8, 0); aura.castShadow = false;
      pulses.push(glow); bl.userData.k = 1;
      break;
    }
    case 'projectile': { // blaster pistol, barrel along -y
      part(g, new THREE.BoxGeometry(0.1, 0.18, 0.12), grip, -0.04, -0.02, 0, 0, 0, 0.3);
      part(g, new THREE.BoxGeometry(0.2, 0.42, 0.16), paint, 0.05, -0.28, 0);
      part(g, new THREE.CylinderGeometry(0.06, 0.07, 0.3, 10), metal, 0.05, -0.62, 0);
      part(g, new THREE.TorusGeometry(0.08, 0.02, 6, 14), glow, 0.05, -0.78, 0, Math.PI / 2);
      part(g, new THREE.BoxGeometry(0.06, 0.22, 0.17), glow, 0.13, -0.28, 0);
      part(g, new THREE.BoxGeometry(0.08, 0.12, 0.06), dark, 0.18, -0.18, 0);
      pulses.push(glow);
      break;
    }
    case 'energy': { // arm cannon with coils
      part(g, new THREE.CylinderGeometry(0.16, 0.19, 0.7, 12), paint, 0, -0.15, 0);
      for (let i = 0; i < 3; i++) { const r = part(g, new THREE.TorusGeometry(0.19, 0.03, 6, 18), glow, 0, -0.0 - i * 0.18, 0, Math.PI / 2); spinners.push([r, 'z', 2 + i]); }
      part(g, new THREE.CylinderGeometry(0.12, 0.16, 0.18, 12), dark, 0, -0.56, 0);
      const crystal = part(g, new THREE.OctahedronGeometry(0.11, 0), glow, 0, -0.72, 0, 0, 0, 0, 1, 1.6, 1);
      spinners.push([crystal, 'y', 3]); pulses.push(glow);
      break;
    }
    case 'sonic': { // speaker gauntlet + pulsing sound rings
      part(g, new THREE.BoxGeometry(0.32, 0.3, 0.32), paint, 0, -0.12, 0);
      part(g, new THREE.CylinderGeometry(0.15, 0.13, 0.1, 16), dark, 0, -0.31, 0);
      part(g, new THREE.CylinderGeometry(0.08, 0.08, 0.04, 16), glow, 0, -0.37, 0);
      for (let i = 0; i < 3; i++) {
        const r = part(g, new THREE.TorusGeometry(0.17, 0.012, 4, 24), glowAdd.clone(), 0, -0.4 - i * 0.12, 0, Math.PI / 2); r.castShadow = false;
        floaters.push({ m: r, kind: 'sound', i });
      }
      pulses.push(glow);
      break;
    }
    case 'shield': { // round shield on the left forearm
      mount = 'left';
      const sg = new THREE.Group(); sg.position.set(0.05, -0.15, -0.14); sg.rotation.y = 0; g.add(sg);
      part(sg, new THREE.CylinderGeometry(0.52, 0.52, 0.07, 24), paint, 0, 0, 0, Math.PI / 2, 0, 0);
      part(sg, new THREE.TorusGeometry(0.52, 0.04, 6, 32), metal, 0, 0, -0.01);
      part(sg, new THREE.CylinderGeometry(0.14, 0.18, 0.08, 16), metal, 0, 0, -0.06, Math.PI / 2, 0, 0);
      const emb = part(sg, new THREE.TorusGeometry(0.3, 0.025, 4, 6), glow, 0, 0, -0.045);
      spinners.push([emb, 'z', 0.6]); pulses.push(glow);
      break;
    }
    case 'gravity': { // dark singularity orb with orbiting rings and debris
      part(g, new THREE.CylinderGeometry(0.12, 0.14, 0.18, 10), dark, 0, -0.05, 0);
      const core = part(g, new THREE.SphereGeometry(0.2, 16, 12), new THREE.MeshStandardMaterial({ color: 0x050008, roughness: 0.1, metalness: 1 }), 0, -0.42, 0);
      const halo = part(g, new THREE.SphereGeometry(0.28, 16, 12), glowAdd, 0, -0.42, 0); halo.castShadow = false;
      const r1 = part(g, new THREE.TorusGeometry(0.36, 0.022, 6, 28), glow, 0, -0.42, 0, 1.2, 0, 0);
      const r2 = part(g, new THREE.TorusGeometry(0.3, 0.018, 6, 28), glow, 0, -0.42, 0, -0.5, 0.8, 0);
      spinners.push([r1, 'y', 2.5], [r2, 'x', -3]);
      for (let i = 0; i < 4; i++) floaters.push({ m: part(g, new THREE.TetrahedronGeometry(0.05, 0), metal, 0, -0.42, 0), kind: 'orbit', i, c: core });
      pulses.push(glow);
      break;
    }
    default: { // precision: crystal-tipped lance
      part(g, new THREE.CylinderGeometry(0.03, 0.035, 1.7, 8), metal, 0, -0.55, 0);
      part(g, new THREE.CylinderGeometry(0.045, 0.045, 0.3, 8), grip, 0, -0.05, 0);
      for (const s of [-1, 1]) part(g, new THREE.BoxGeometry(0.03, 0.18, 0.14), paint, 0, -1.3, s * 0.06, s * 0.4);
      const tip = part(g, new THREE.OctahedronGeometry(0.1, 0), glow, 0, -1.55, 0, 0, 0, 0, 0.8, 2.4, 0.8);
      const fc = part(g, new THREE.OctahedronGeometry(0.06, 0), glow, 0.16, -1.25, 0, 0, 0, 0, 1, 1.6, 1);
      floaters.push({ m: fc, kind: 'bob', i: 0 }); spinners.push([tip, 'y', 2]); pulses.push(glow);
    }
  }
  const t0 = Math.random() * 10;
  function update(t, dt = 0.016) {
    const tt = t + t0;
    for (const [m, ax, sp] of spinners) m.rotation[ax] += sp * dt;
    for (const p of pulses) p.emissiveIntensity = 2.0 + Math.sin(tt * 3.2) * 0.8;
    for (const f of floaters) {
      if (f.kind === 'sound') { const k = (tt * 0.9 + f.i / 3) % 1; f.m.position.y = -0.4 - k * 0.45; f.m.scale.setScalar(0.7 + k * 1.3); f.m.material.opacity = 0.6 * (1 - k); }
      else if (f.kind === 'orbit') { const a = tt * 3 + f.i * Math.PI / 2; f.m.position.set(Math.cos(a) * 0.42, -0.42 + Math.sin(a * 1.3) * 0.1, Math.sin(a) * 0.42); f.m.rotation.x += 0.1; }
      else if (f.kind === 'bob') { f.m.position.y = -1.25 + Math.sin(tt * 2.5) * 0.06; f.m.rotation.y += 0.05; }
    }
  }
  return { group: g, mount, update };
}
