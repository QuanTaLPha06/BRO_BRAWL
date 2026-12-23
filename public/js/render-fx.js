// Pooled VFX: zero per-hit geometry/material allocation. Everything is created once in createFx().
import * as THREE from 'three';
import { canvasTex, SHADER_TAIL } from './render-util.js';

const MAXP = 1600;
const P_VS = `uniform float uScale; attribute vec3 aColor; attribute float aSize; attribute float aAlpha; varying vec3 vC; varying float vA;
void main(){ vC = aColor; vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uScale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; }`;
const P_FS = `varying vec3 vC; varying float vA;
void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.05, d); float core = smoothstep(0.22, 0.0, d);
  if (a * vA < 0.004) discard; vec3 col = vC * a + vec3(core) * 0.9 * length(vC) * 0.5; gl_FragColor = vec4(col * vA, a * vA); ${SHADER_TAIL} }`;

const RING_VS = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RING_FS = `uniform vec3 uColor; uniform float uProg; uniform float uFill; uniform float uW; varying vec2 vP;
void main(){ float r = length(vP); float w = mix(0.16, 0.035, uProg) * uW;
  float ring = exp(-abs(r - 0.92) / w) * step(r, 1.0);
  float fill = smoothstep(0.95, 0.0, r) * uFill;
  float a = (ring + fill * 0.35) * (1.0 - uProg) ;
  gl_FragColor = vec4(uColor * a, a); ${SHADER_TAIL} }`;

const SLASH_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SLASH_FS = `uniform vec3 uColor; uniform float uProg; varying vec2 vUv;
void main(){ float along = vUv.x; float across = vUv.y;
  float head = uProg * 1.4; float trail = smoothstep(head - 0.75, head, along) * step(along, head);
  float edge = smoothstep(0.0, 0.35, across) * smoothstep(1.0, 0.75, across);
  float a = trail * edge * (1.0 - smoothstep(0.6, 1.0, uProg));
  vec3 col = mix(uColor, vec3(1.6), smoothstep(0.55, 0.95, across) * 0.6);
  gl_FragColor = vec4(col * a * 1.6, a); ${SHADER_TAIL} }`;

const HALO_VS = `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`;
const HALO_FS = `uniform vec3 uColor; uniform float uAlpha; uniform float uTime; varying vec3 vN; varying vec3 vV;
void main(){ float f = 1.0 - abs(dot(vN, vV)); float a = (pow(f, 2.0) * 1.2 + 0.08) * uAlpha; a *= 0.85 + 0.15 * sin(uTime * 20.0);
  gl_FragColor = vec4(uColor * a, a); ${SHADER_TAIL} }`;

export function makeFresnelMat(color, alpha = 1) {
  return new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Color(color) }, uAlpha: { value: alpha }, uTime: { value: 0 } }, vertexShader: HALO_VS, fragmentShader: HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
}

export function createFx(scene) {
  const scaleU = { value: 400 };
  // ---------- particles ----------
  const pos = new Float32Array(MAXP * 3), col = new Float32Array(MAXP * 3), size = new Float32Array(MAXP), alpha = new Float32Array(MAXP);
  const vel = new Float32Array(MAXP * 3), life = new Float32Array(MAXP), maxLife = new Float32Array(MAXP), grav = new Float32Array(MAXP), drag = new Float32Array(MAXP), size0 = new Float32Array(MAXP);
  const pg = new THREE.BufferGeometry();
  const posA = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage), colA = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
  const sizeA = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage), alphaA = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage);
  pg.setAttribute('position', posA); pg.setAttribute('aColor', colA); pg.setAttribute('aSize', sizeA); pg.setAttribute('aAlpha', alphaA);
  const points = new THREE.Points(pg, new THREE.ShaderMaterial({ uniforms: { uScale: scaleU }, vertexShader: P_VS, fragmentShader: P_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  points.frustumCulled = false; points.renderOrder = 8; scene.add(points);
  let cursor = 0, highWater = 0;
  const tmpC = new THREE.Color();

  function spawn(x, y, z, vx, vy, vz, color, sz, lf, g = 1, dr = 0) {
    const i = cursor; cursor = (cursor + 1) % MAXP; if (i + 1 > highWater) highWater = i + 1;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
    tmpC.set(color); col[i * 3] = tmpC.r; col[i * 3 + 1] = tmpC.g; col[i * 3 + 2] = tmpC.b;
    size0[i] = sz; size[i] = sz; life[i] = lf; maxLife[i] = lf; grav[i] = g; drag[i] = dr; alpha[i] = 1;
  }
  function burst(x, y, z, color, n = 16, speed = 6, sz = 0.28, lf = 0.55, g = 1, upBias = 0.6) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1 + upBias * 0.5, s = speed * (0.35 + Math.random() * 0.65);
      const r = Math.sqrt(Math.max(0, 1 - u * u));
      spawn(x, y, z, Math.cos(a) * r * s, u * s + upBias * speed * 0.3, Math.sin(a) * r * s, color, sz * (0.6 + Math.random() * 0.8), lf * (0.6 + Math.random() * 0.6), g, 2.2);
    }
  }
  function ringBurst(x, y, z, color, n, speed, sz, lf) {
    for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2 + Math.random() * 0.2; spawn(x, y, z, Math.cos(a) * speed, 0.4 + Math.random(), Math.sin(a) * speed, color, sz, lf, 0.3, 3); }
  }

  // ---------- chunks: rock debris + ice shards (instanced) ----------
  const CH = 64;
  const mkChunks = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, CH); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = true; m.frustumCulled = false; m.count = 0; scene.add(m); return m; };
  const rocks = mkChunks(new THREE.DodecahedronGeometry(0.16, 0), new THREE.MeshStandardMaterial({ color: 0x6b5a80, roughness: 0.9, flatShading: true }));
  const shards = mkChunks(new THREE.OctahedronGeometry(0.22, 0), new THREE.MeshStandardMaterial({ color: 0xbff8ff, emissive: 0x3fd8ff, emissiveIntensity: 1.4, roughness: 0.1, metalness: 0.1, flatShading: true, transparent: true, opacity: 0.92 }));
  const chunkSets = [rocks, shards].map(mesh => ({ mesh, items: [], cursor: 0 }));
  for (const cs of chunkSets) for (let i = 0; i < CH; i++) cs.items.push({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), rv: new THREE.Vector3(), s: 1, life: 0, max: 1, kind: 0, sy: 1 });
  const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
  function chunk(set, x, y, z, vx, vy, vz, s, lf, kind = 0, sy = 1) {
    const cs = chunkSets[set]; const it = cs.items[cs.cursor]; cs.cursor = (cs.cursor + 1) % CH;
    it.alive = true; it.p.set(x, y, z); it.v.set(vx, vy, vz); it.r.set(Math.random() * 6, Math.random() * 6, 0); it.rv.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, 0);
    it.s = s; it.life = lf; it.max = lf; it.kind = kind; it.sy = sy;
  }

  // ---------- shockwave rings ----------
  const ringGeo = new THREE.PlaneGeometry(2, 2); ringGeo.rotateX(-Math.PI / 2);
  const rings = [];
  for (let i = 0; i < 10; i++) {
    const m = new THREE.Mesh(ringGeo, new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Color() }, uProg: { value: 0 }, uFill: { value: 0 }, uW: { value: 1 } }, vertexShader: RING_VS.replace('position.xy', 'position.xz'), fragmentShader: RING_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.visible = false; m.renderOrder = 7; scene.add(m); rings.push({ m, t: 0, dur: 1, r: 1, active: false });
  }
  let ringCur = 0;
  function ring(x, y, z, radius, color, dur = 0.5, fill = 0, width = 1) {
    const r = rings[ringCur]; ringCur = (ringCur + 1) % rings.length;
    r.active = true; r.t = 0; r.dur = dur; r.r = radius; r.m.visible = true; r.m.position.set(x, y, z);
    r.m.material.uniforms.uColor.value.set(color).multiplyScalar(1.8); r.m.material.uniforms.uFill.value = fill; r.m.material.uniforms.uW.value = width;
  }

  // ---------- slash arcs ----------
  const slashGeo = new THREE.RingGeometry(0.75, 1.45, 24, 1, -1.25, 2.5);
  { // remap uv: x = along arc, y = across (inner->outer)
    const p = slashGeo.attributes.position, uv = slashGeo.attributes.uv;
    for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getY(i), p.getX(i)); const r = Math.hypot(p.getX(i), p.getY(i)); uv.setXY(i, (a + 1.25) / 2.5, (r - 0.75) / 0.7); }
  }
  const slashes = [];
  for (let i = 0; i < 8; i++) {
    const m = new THREE.Mesh(slashGeo, new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Color() }, uProg: { value: 0 } }, vertexShader: SLASH_VS, fragmentShader: SLASH_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    m.visible = false; m.renderOrder = 9; scene.add(m); slashes.push({ m, t: 0, dur: 0.2, active: false, dir: 1 });
  }
  let slashCur = 0;
  function slash(x, y, z, facing, color, { scale = 1, tilt = 0.35, dir = 1, dur = 0.2, reach = 0.6 } = {}) {
    const s = slashes[slashCur]; slashCur = (slashCur + 1) % slashes.length;
    s.active = true; s.t = 0; s.dur = dur; s.m.visible = true;
    s.m.position.set(x + Math.cos(facing) * reach, y, z + Math.sin(facing) * reach);
    // plane lies in local XY; lay it roughly horizontal, facing the attack direction, with a tilt
    s.m.rotation.set(0, 0, 0); s.m.rotateY(-facing); s.m.rotateX(-Math.PI / 2 + tilt); if (dir < 0) s.m.rotateX(Math.PI);
    s.m.scale.setScalar(scale);
    s.m.material.uniforms.uColor.value.set(color).multiplyScalar(1.5);
  }

  // ---------- damage numbers ----------
  const nums = [];
  for (let i = 0; i < 14; i++) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 128;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }));
    s.visible = false; s.renderOrder = 20; s.layers.set(1); scene.add(s); nums.push({ s, c, tex, t: 0, active: false, vx: 0 });
  }
  let numCur = 0;
  function damageNumber(x, y, z, dmg, color, combo = 0) {
    const n = nums[numCur]; numCur = (numCur + 1) % nums.length;
    const g = n.c.getContext('2d'); g.clearRect(0, 0, 256, 128);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const big = dmg >= 20;
    g.font = `${big ? 78 : 64}px Bangers, Impact, sans-serif`;
    g.lineWidth = 10; g.strokeStyle = '#120820'; g.strokeText(String(dmg), 128, 52);
    const gr = g.createLinearGradient(0, 20, 0, 90); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.45, color); gr.addColorStop(1, big ? '#b0140a' : '#e07a00');
    g.fillStyle = gr; g.fillText(String(dmg), 128, 52);
    if (combo >= 2) { g.font = '34px Bangers, Impact, sans-serif'; g.lineWidth = 7; g.strokeText(`${combo} HIT COMBO`, 128, 104); g.fillStyle = '#7ff6ff'; g.fillText(`${combo} HIT COMBO`, 128, 104); }
    n.tex.needsUpdate = true;
    n.active = true; n.t = 0; n.s.visible = true; n.s.position.set(x, y, z); n.vx = (Math.random() - 0.5) * 1.2; n.big = big;
  }

  // ---------- projectiles ----------
  const coreGeo = new THREE.SphereGeometry(1, 16, 12), haloGeo = new THREE.SphereGeometry(1, 20, 14);
  const projPool = [];
  for (let i = 0; i < 14; i++) {
    const g = new THREE.Group();
    const core = new THREE.Mesh(coreGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const halo = new THREE.Mesh(haloGeo, makeFresnelMat(0x19d3e6, 1));
    const ringM = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    g.add(core, halo, ringM); g.visible = false; scene.add(g);
    projPool.push({ g, core, halo, ringM, active: false, id: null, color: new THREE.Color(), target: null, light: null });
  }
  const projById = new Map();
  // fixed pool of point lights (count never changes -> no shader recompiles)
  const lights = [];
  for (let i = 0; i < 2; i++) { const l = new THREE.PointLight(0xffffff, 0, 7, 1.8); scene.add(l); lights.push({ l, owner: null }); }

  function projSpawn(pr, color, big) {
    const it = projPool.find(p => !p.active); if (!it) return null;
    it.active = true; it.id = pr.id; it.target = pr; it.color.set(color);
    it.g.visible = true; it.g.position.set(pr.x, pr.y, pr.z);
    it.core.scale.setScalar(pr.r * (big ? 0.45 : 0.5));
    it.core.material.color.copy(it.color).lerp(new THREE.Color(1, 1, 1), 0.55).multiplyScalar(2.2);
    it.halo.scale.setScalar(pr.r * (big ? 1.25 : 1.05)); it.halo.material.uniforms.uColor.value.copy(it.color).multiplyScalar(2.0);
    it.ringM.visible = big; it.ringM.scale.setScalar(pr.r * 1.1); it.ringM.material.color.copy(it.color).multiplyScalar(1.5);
    it.big = big;
    const L = lights.find(l => !l.owner); if (L) { L.owner = it; it.light = L; L.l.color.copy(it.color); }
    projById.set(pr.id, it);
    burst(pr.x, pr.y, pr.z, it.color, big ? 14 : 8, 3, 0.25, 0.35, 0);
    return it;
  }
  function projRelease(it, pop = true) {
    if (pop) { burst(it.g.position.x, it.g.position.y, it.g.position.z, it.color, it.big ? 26 : 12, it.big ? 7 : 4.5, 0.3, 0.5, 0.6); ring(it.g.position.x, 0.05, it.g.position.z, it.big ? 2.2 : 1.1, it.color, 0.35); }
    it.active = false; it.g.visible = false; projById.delete(it.id); it.id = null;
    if (it.light) { it.light.owner = null; it.light.l.intensity = 0; it.light = null; }
  }
  function syncProjectiles(list, colorFor) {
    const seen = new Set();
    for (const pr of list) {
      seen.add(pr.id);
      let it = projById.get(pr.id);
      if (!it) it = projSpawn(pr, colorFor(pr), pr.k === 'q');
      if (it) it.target = pr;
    }
    for (const it of projPool) if (it.active && !seen.has(it.id)) projRelease(it, true);
  }
  function clearProjectiles() { for (const it of projPool) if (it.active) projRelease(it, false); }

  // ---------- emitters (continuous effects for a short time) ----------
  const emitters = [];
  function emit(dur, fn) { emitters.push({ t: 0, dur, fn }); }

  // ---------- update ----------
  function update(dt, t, lowGrav) {
    const G = lowGrav ? 5 : 16;
    // particles
    for (let i = 0; i < highWater; i++) {
      if (life[i] <= 0) { if (alpha[i] !== 0) { alpha[i] = 0; size[i] = 0; } continue; }
      life[i] -= dt;
      const k = Math.max(0, life[i] / maxLife[i]);
      const dk = Math.exp(-drag[i] * dt);
      vel[i * 3] *= dk; vel[i * 3 + 1] = vel[i * 3 + 1] * dk - G * grav[i] * dt; vel[i * 3 + 2] *= dk;
      pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      if (pos[i * 3 + 1] < 0.03 && vel[i * 3 + 1] < 0) { pos[i * 3 + 1] = 0.03; vel[i * 3 + 1] *= -0.35; }
      alpha[i] = Math.min(1, k * 1.6); size[i] = size0[i] * (0.4 + 0.6 * k);
    }
    posA.needsUpdate = colA.needsUpdate = sizeA.needsUpdate = alphaA.needsUpdate = true;
    pg.setDrawRange(0, highWater);
    // chunks
    for (const cs of chunkSets) {
      let n = 0;
      for (const it of cs.items) {
        if (!it.alive) continue;
        it.life -= dt; if (it.life <= 0) { it.alive = false; continue; }
        let sc = it.s;
        if (it.kind === 1) { // ice spike: pops up, stays, shrinks
          const age = it.max - it.life; sc = it.s * Math.min(1, age * 10) * Math.min(1, it.life * 3);
          Q.setFromEuler(it.r);
        } else {
          it.v.y -= G * dt; it.p.addScaledVector(it.v, dt);
          if (it.p.y < 0.1) { it.p.y = 0.1; it.v.y = Math.abs(it.v.y) * 0.3; it.v.x *= 0.6; it.v.z *= 0.6; it.rv.multiplyScalar(0.6); }
          it.r.x += it.rv.x * dt; it.r.y += it.rv.y * dt; Q.setFromEuler(it.r);
          sc *= Math.min(1, it.life * 2.5);
        }
        S.set(sc, sc * it.sy, sc); M4.compose(it.p, Q, S); cs.mesh.setMatrixAt(n++, M4);
      }
      cs.mesh.count = n; cs.mesh.instanceMatrix.needsUpdate = true;
    }
    // rings
    for (const r of rings) {
      if (!r.active) continue;
      r.t += dt; const p = Math.min(1, r.t / r.dur);
      const e = 1 - Math.pow(1 - p, 3);
      r.m.scale.setScalar(Math.max(0.01, r.r * (0.15 + 0.85 * e)));
      r.m.material.uniforms.uProg.value = p;
      if (p >= 1) { r.active = false; r.m.visible = false; }
    }
    for (const s of slashes) {
      if (!s.active) continue;
      s.t += dt; const p = Math.min(1, s.t / s.dur);
      s.m.material.uniforms.uProg.value = p;
      if (p >= 1) { s.active = false; s.m.visible = false; }
    }
    for (const n of nums) {
      if (!n.active) continue;
      n.t += dt; const p = n.t / 0.8;
      const pop = p < 0.12 ? 0.6 + (p / 0.12) * 0.7 : 1.3 - Math.min(0.3, (p - 0.12) * 1.5);
      const s = (n.big ? 1.25 : 1) * pop;
      n.s.scale.set(1.7 * s, 0.85 * s, 1);
      n.s.position.y += (1.8 - p * 1.5) * dt; n.s.position.x += n.vx * dt;
      n.s.material.opacity = p > 0.7 ? Math.max(0, 1 - (p - 0.7) / 0.3) : 1;
      if (p >= 1) { n.active = false; n.s.visible = false; }
    }
    // projectiles: smooth toward server position + trail
    for (const it of projPool) {
      if (!it.active || !it.target) continue;
      const tg = it.target, g = it.g;
      const k = 1 - Math.exp(-25 * dt);
      g.position.x += (tg.x - g.position.x) * k; g.position.y = tg.y; g.position.z += (tg.z - g.position.z) * k;
      it.halo.material.uniforms.uTime.value = t;
      it.ringM.rotation.x = t * 6; it.ringM.rotation.y = t * 4;
      const n = it.big ? 3 : 2;
      for (let j = 0; j < n; j++) spawn(g.position.x + (Math.random() - 0.5) * 0.25, g.position.y + (Math.random() - 0.5) * 0.25, g.position.z + (Math.random() - 0.5) * 0.25, (Math.random() - 0.5), (Math.random() - 0.5) + 0.3, (Math.random() - 0.5), it.color, it.big ? 0.5 : 0.32, 0.35, 0, 1);
      if (it.light) { it.light.l.position.copy(g.position); it.light.l.intensity = it.big ? 14 : 8; }
    }
    // emitters
    for (let i = emitters.length - 1; i >= 0; i--) { const e = emitters[i]; e.t += dt; e.fn(dt, e.t / e.dur); if (e.t >= e.dur) emitters.splice(i, 1); }
  }

  function setViewport(h) { scaleU.value = h * 0.5; }
  function clear() { for (let i = 0; i < MAXP; i++) life[i] = 0; for (const cs of chunkSets) for (const it of cs.items) it.alive = false; for (const r of rings) { r.active = false; r.m.visible = false; } for (const s of slashes) { s.active = false; s.m.visible = false; } for (const n of nums) { n.active = false; n.s.visible = false; } emitters.length = 0; clearProjectiles(); }

  return { spawn, burst, ringBurst, chunk, ring, slash, damageNumber, syncProjectiles, clearProjectiles, emit, update, setViewport, clear };
}
