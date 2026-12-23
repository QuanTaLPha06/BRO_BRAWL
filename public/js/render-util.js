// Shared rendering helpers: canvas textures, seeded RNG, static batching, stylized character material.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Deterministic RNG so the arena looks identical every load (and across clients).
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Collects transformed geometries per material and merges them into one mesh each (1 draw call per material).
export class StaticBatch {
  constructor() { this.groups = new Map(); this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._s = new THREE.Vector3(); this._p = new THREE.Vector3(); }
  add(material, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, parentMatrix = null) {
    this._p.set(x, y, z); this._q.setFromEuler(this._e.set(rx, ry, rz)); this._s.set(sx, sy, sz);
    this._m.compose(this._p, this._q, this._s);
    if (parentMatrix) this._m.premultiply(parentMatrix);
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(this._m);
    if (!this.groups.has(material)) this.groups.set(material, []);
    this.groups.get(material).push(g);
    geo.dispose?.();
  }
  build(parent, { cast = true, receive = true } = {}) {
    const meshes = [];
    for (const [material, list] of this.groups) {
      const hasColor = list.some(g => g.attributes.color);
      if (hasColor) for (const g of list) if (!g.attributes.color) { const n = g.attributes.position.count; const a = new Float32Array(n * 3).fill(1); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
      const merged = mergeGeometries(list, false);
      list.forEach(g => g.dispose());
      merged.computeBoundingSphere();
      const m = new THREE.Mesh(merged, material);
      m.castShadow = cast; m.receiveShadow = receive; m.matrixAutoUpdate = false; m.updateMatrix();
      parent.add(m); meshes.push(m);
    }
    this.groups.clear();
    return meshes;
  }
}

// Paint a vertex colour onto a geometry (for batching multi-coloured props into one draw).
export function tint(geo, color) {
  const c = new THREE.Color(color); const n = geo.attributes.position.count; const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

// Jitter vertices of a geometry (welds shared positions so faceted rocks don't crack open).
export function jitter(geo, amt, rand, keepTop = false) {
  const p = geo.attributes.position; const cache = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!cache.has(key)) cache.set(key, [(rand() - 0.5) * amt, (rand() - 0.5) * amt, (rand() - 0.5) * amt]);
    const d = cache.get(key);
    p.setXYZ(i, p.getX(i) + d[0], p.getY(i) + (keepTop && p.getY(i) > 0 ? 0 : d[1]), p.getZ(i) + d[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

// Stylized character material: PBR + fresnel rim light + per-fighter hit flash / ghost uniforms.
// `shared` holds uniform objects shared by all materials of one fighter so a single write affects all.
export function charMat(color, shared, opts = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: opts.roughness ?? 0.62, metalness: opts.metalness ?? 0, emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.emissiveIntensity ?? 1, flatShading: !!opts.flat });
  m.userData.char = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = shared.uRim; sh.uniforms.uRimStr = opts.rimStr != null ? { value: opts.rimStr } : shared.uRimStr;
    sh.uniforms.uFlash = shared.uFlash; sh.uniforms.uFlashCol = shared.uFlashCol;
    sh.fragmentShader = 'uniform vec3 uRim; uniform float uRimStr; uniform float uFlash; uniform vec3 uFlashCol;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', `
      float rimF = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.6);
      outgoingLight += uRim * rimF * uRimStr;
      outgoingLight = mix(outgoingLight, uFlashCol, uFlash);
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'bbchar';
  return m;
}

export function makeShared(rimColor) {
  return { uRim: { value: new THREE.Color(rimColor) }, uRimStr: { value: 0.55 }, uFlash: { value: 0 }, uFlashCol: { value: new THREE.Color(0xffffff) } };
}

// Common shader tail so custom ShaderMaterials match the renderer's tone mapping in both pipelines.
export const SHADER_TAIL = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

// Merge sibling meshes that share a material into one draw call. `keep` holds objects that animation code moves.
export function mergeSiblings(root, keep = new Set()) {
  const parents = [];
  root.traverse(o => parents.push(o));
  for (const parent of parents) {
    const buckets = new Map();
    for (const o of parent.children) {
      if (!o.isMesh || o.isInstancedMesh || keep.has(o) || o.children.length || !o.visible || Array.isArray(o.material)) continue;
      const key = `${o.material.uuid}|${o.castShadow}|${o.receiveShadow}|${o.renderOrder}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(o);
    }
    for (const list of buckets.values()) {
      if (list.length < 2) continue;
      const geos = list.map(o => {
        o.updateMatrix();
        const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
        for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        g.applyMatrix4(o.matrix);
        if (o.matrix.determinant() < 0) flipWinding(g); // mirrored parts
        return g;
      });
      const merged = mergeGeometries(geos, false);
      geos.forEach(g => g.dispose());
      if (!merged) continue;
      const first = list[0];
      const mesh = new THREE.Mesh(merged, first.material);
      mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow; mesh.renderOrder = first.renderOrder;
      for (const o of list) { parent.remove(o); if (!o.geometry.userData?.shared) o.geometry.dispose(); }
      parent.add(mesh);
    }
  }
}
function flipWinding(g) {
  for (const a of Object.values(g.attributes)) {
    for (let i = 0; i < a.count; i += 3) for (let k = 0; k < a.itemSize; k++) {
      const i1 = (i + 1) * a.itemSize + k, i2 = (i + 2) * a.itemSize + k;
      const t = a.array[i1]; a.array[i1] = a.array[i2]; a.array[i2] = t;
    }
  }
}

export function disposeObject(root) {
  root.traverse(o => {
    if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose();
    if (o.material) {
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m.userData?.shared) continue;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'emissiveMap', 'bumpMap']) {
          if (m[k] && !m[k].userData?.shared) m[k].dispose();
        }
        m.dispose();
      }
    }
  });
}
