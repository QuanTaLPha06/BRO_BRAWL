// Skyforge Stadium: tiered floating stone arena in a purple/pink sunset sky.
// Static geometry is merged per material (StaticBatch) and decor is instanced to keep draw calls ~25.
import * as THREE from 'three';
import { mergeSiblings, canvasTex, rng, StaticBatch, tint, jitter, SHADER_TAIL } from './render-util.js';
import { heightToNormalTex, makePBRBrickMaps, makePBRBrushedMetalMaps } from './render-pbr.js';

const R = 13;            // gameplay radius (do not change)
const FLOOR_R = 13.9;    // visual top tier
const T2_IN = 14.3, T2_OUT = 18.6, T2_Y = -1.2;
const TOWER_D = 16.6;

// Mirrors server/config.js ARENA_OBSTACLES so the arena renders immediately before Socket.IO connects
export const DEFAULT_OBSTACLES = [
  { id: 'p_ne', kind: 'pillar', x:  5.8, z: -5.4, r: 0.95, h: 2.85 },
  { id: 'p_nw', kind: 'pillar', x: -5.8, z: -5.4, r: 0.95, h: 2.85 },
  { id: 'p_se', kind: 'pillar', x:  5.8, z:  5.4, r: 0.95, h: 2.85 },
  { id: 'p_sw', kind: 'pillar', x: -5.8, z:  5.4, r: 0.95, h: 2.85 },
  { id: 'c_n',  kind: 'crate',  x:  0.0, z: -6.4, r: 0.92, h: 1.05 },
  { id: 'c_s',  kind: 'crate',  x:  0.0, z:  6.4, r: 0.92, h: 1.05 },
  { id: 'x_n',  kind: 'crystal', x: 0.0, z: -10.2, r: 0.78, h: 2.2 },
  { id: 'x_s',  kind: 'crystal', x: 0.0, z:  10.2, r: 0.78, h: 2.2 },
];

const PALETTE = {
  skyTop: new THREE.Color('#140f3e'), skyMid: new THREE.Color('#4b2f96'), horizon: new THREE.Color('#e48cc0'), sunGlow: new THREE.Color('#ffc58f'),
  fog: new THREE.Color('#9a74c2'), cloud: new THREE.Color('#d7a0d6'),
};
const SUN_DIR = new THREE.Vector3(-0.45, 0.10, -1).normalize();

// ---------------- textures ----------------
function floorTextures() {
  const S = 1024, cx = S / 2, px = (S / 2) / FLOOR_R; // pixels per world unit
  const rand = rng(7);
  const bumpC = document.createElement('canvas'); bumpC.width = bumpC.height = 512; const b = bumpC.getContext('2d', { willReadFrequently: true });
  const bs = 512 / S;
  const color = canvasTex(S, S, (g) => {
    g.fillStyle = '#2c2238'; g.fillRect(0, 0, S, S);
    b.fillStyle = '#000'; b.fillRect(0, 0, 512, 512);
    // centre plaza (rune sits on it)
    const plaza = g.createRadialGradient(cx, cx, 0, cx, cx, 4.5 * px);
    plaza.addColorStop(0, '#3e3354'); plaza.addColorStop(1, '#4a3d60');
    g.fillStyle = plaza; g.beginPath(); g.arc(cx, cx, 4.45 * px, 0, Math.PI * 2); g.fill();
    b.fillStyle = '#b0b0b0'; b.beginPath(); b.arc(cx * bs, cx * bs, 4.45 * px * bs, 0, Math.PI * 2); b.fill();
    // flagstone rings
    let r0 = 4.6;
    while (r0 < FLOOR_R) {
      const w = 1.25 + rand() * 0.35, r1 = Math.min(FLOOR_R + 0.3, r0 + w);
      const n = Math.max(8, Math.round((Math.PI * 2 * (r0 + r1) / 2) / (1.3 + rand() * 0.5)));
      const off = rand() * 6;
      for (let i = 0; i < n; i++) {
        const a0 = off + (i / n) * Math.PI * 2, a1 = off + ((i + 1) / n) * Math.PI * 2;
        const gap = 2.6 / ((r0 + r1) / 2 * px);
        const h = 256 + rand() * 22, s = 12 + rand() * 12, l = 24 + rand() * 12;
        const path = (ctx, sc) => { ctx.beginPath(); ctx.arc(cx * sc, cx * sc, (r1 * px - 2.5) * sc, a0 + gap, a1 - gap); ctx.arc(cx * sc, cx * sc, (r0 * px + 2.5) * sc, a1 - gap, a0 + gap, true); ctx.closePath(); };
        path(g, 1);
        const am = (a0 + a1) / 2, rm = (r0 + r1) / 2 * px;
        const gr = g.createLinearGradient(cx + Math.cos(am) * (rm - 30), cx + Math.sin(am) * (rm - 30), cx + Math.cos(am) * (rm + 30), cx + Math.sin(am) * (rm + 30));
        gr.addColorStop(0, `hsl(${h},${s}%,${l + 4}%)`); gr.addColorStop(1, `hsl(${h},${s}%,${l - 4}%)`);
        g.fillStyle = gr; g.fill();
        g.strokeStyle = `hsla(${h},20%,${l + 18}%,.35)`; g.lineWidth = 1.5; g.stroke();
        path(b, bs); b.fillStyle = `rgb(${170 + rand() * 60 | 0},${170 + rand() * 60 | 0},${170 + rand() * 60 | 0})`; b.fill();
        // cracks
        if (rand() < 0.35) {
          g.strokeStyle = 'rgba(18,10,28,.55)'; g.lineWidth = 1.4; g.beginPath();
          let a = a0 + (a1 - a0) * rand(), r = (r0 + (r1 - r0) * rand()) * px;
          g.moveTo(cx + Math.cos(a) * r, cx + Math.sin(a) * r);
          for (let k = 0; k < 4; k++) { a += (rand() - 0.5) * 0.06; r += (rand() - 0.5) * 22; g.lineTo(cx + Math.cos(a) * r, cx + Math.sin(a) * r); }
          g.stroke();
        }
      }
      r0 = r1;
    }
    // grime / speckle / moss near the rim
    for (let i = 0; i < 16000; i++) {
      const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * FLOOR_R * px;
      const moss = r > 10.5 * px && rand() < 0.35;
      g.fillStyle = moss ? `rgba(${80 + rand() * 40 | 0},${140 + rand() * 50 | 0},${70 + rand() * 30 | 0},.22)` : (rand() < 0.5 ? 'rgba(15,8,25,.16)' : 'rgba(255,220,255,.07)');
      const sz = moss ? 2 + rand() * 5 : 1 + rand() * 2.5;
      g.fillRect(cx + Math.cos(a) * r, cx + Math.sin(a) * r, sz, sz);
    }
    // soft vignette of wear toward the centre
    const v = g.createRadialGradient(cx, cx, 4 * px, cx, cx, FLOOR_R * px);
    v.addColorStop(0, 'rgba(255,230,255,.06)'); v.addColorStop(0.8, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(10,0,20,.35)');
    g.fillStyle = v; g.fillRect(0, 0, S, S);
  });
  const bump = new THREE.CanvasTexture(bumpC); bump.anisotropy = 4;
  // Build real tangent-space normal map + PBR roughness map (glossy rune center + damp seams vs matte stone)
  const normal = heightToNormalTex(bumpC, 2.2, 1, 1);
  const rC = document.createElement('canvas'); rC.width = rC.height = 512; const rc = rC.getContext('2d');
  const bData = b.getImageData(0, 0, 512, 512).data;
  const rImg = rc.createImageData(512, 512);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const idx = (y * 512 + x) * 4;
      const dist = Math.hypot(x - 256, y - 256) / 256;
      const hVal = bData[idx] / 255;
      // Central rune marble plaza is semi-glossy (0.22-0.36); outer worn stone is matte (0.72-0.94); cracks/seams catch subtle sheen
      let rough = dist < 0.33 ? 0.48 + (1 - hVal) * 0.2 : (hVal < 0.25 ? 0.38 : 0.68 + (1 - hVal) * 0.26);
      // Damp sunset specular puddles scattered near inner ring
      const puddle = Math.sin(x * 0.042 + 1.1) * Math.cos(y * 0.039 - 0.7) + Math.sin((x + y) * 0.025) * 0.5;
      if (puddle > 0.92 && dist > 0.3 && dist < 0.85) rough = Math.min(rough, 0.16);
      const rv = Math.round(Math.max(0.12, Math.min(0.96, rough)) * 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  rc.putImageData(rImg, 0, 0);
  const roughness = new THREE.CanvasTexture(rC);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.anisotropy = 4;
  color.generateMipmaps = true;
  return { color, bump, normal, roughness };
}

function brickTexture() {
  const rand = rng(11);
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#2a2034'; g.fillRect(0, 0, 512, 256);
  const rows = 6, rh = 256 / rows;
  for (let r = 0; r < rows; r++) {
    const bw = 64 + rand() * 30; let x = -(r % 2) * bw / 2;
    while (x < 512) {
      const ww = bw * (0.7 + rand() * 0.6);
      const l = 30 + rand() * 12;
      g.fillStyle = `hsl(${258 + rand() * 18},${12 + rand() * 10}%,${l}%)`;
      g.fillRect(x + 2, r * rh + 2, ww - 4, rh - 4);
      g.fillStyle = 'rgba(255,230,255,.08)'; g.fillRect(x + 2, r * rh + 2, ww - 4, 3);
      g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x + 2, r * rh + rh - 6, ww - 4, 4);
      x += ww;
    }
  }
  for (let i = 0; i < 2500; i++) { g.fillStyle = rand() < 0.5 ? 'rgba(10,5,20,.2)' : 'rgba(120,170,90,.12)'; g.fillRect(rand() * 512, rand() * 256, 2, 2); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  const pbr = makePBRBrickMaps(c);
  return { color: t, normal: pbr.normalMap, roughness: pbr.roughnessMap };
}

function bannerTexture(base, accent) {
  return canvasTex(128, 320, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, base); gr.addColorStop(1, '#14082a');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    // swallowtail bottom
    g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.moveTo(0, h); g.lineTo(w / 2, h - 46); g.lineTo(w, h); g.fill(); g.globalCompositeOperation = 'source-over';
    g.strokeStyle = '#e8b04a'; g.lineWidth = 7; g.beginPath(); g.moveTo(6, 0); g.lineTo(6, h - 12); g.lineTo(w / 2, h - 54); g.lineTo(w - 6, h - 12); g.lineTo(w - 6, 0); g.stroke();
    g.fillStyle = '#e8b04a'; g.fillRect(0, 0, w, 16);
    // glowing rune emblem
    const cy = h * 0.42;
    g.shadowColor = accent; g.shadowBlur = 18; g.strokeStyle = accent; g.lineWidth = 6;
    g.beginPath(); g.moveTo(w / 2, cy - 52); g.lineTo(w / 2 + 34, cy); g.lineTo(w / 2, cy + 52); g.lineTo(w / 2 - 34, cy); g.closePath(); g.stroke();
    g.beginPath(); g.moveTo(w / 2, cy - 30); g.lineTo(w / 2, cy + 30); g.moveTo(w / 2 - 16, cy - 8); g.lineTo(w / 2 + 16, cy - 8); g.stroke();
    g.fillStyle = accent; g.beginPath(); g.arc(w / 2, cy + 14, 6, 0, 7); g.fill();
    g.shadowBlur = 0;
  });
}

// ---------------- shaders ----------------
const SKY_VS = `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`;
const SKY_FS = `
uniform vec3 uTop, uMid, uHorizon, uSun, uSunDir, uTint; uniform float uTime, uTintAmt;
varying vec3 vDir;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec3 d = normalize(vDir); float y = d.y;
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.35, y));
  col = mix(col, uTop, smoothstep(0.3, 0.95, y));
  col = mix(col, uHorizon * 0.85, smoothstep(0.0, -0.3, y));
  float s = max(dot(d, uSunDir), 0.0);
  col += uSun * (pow(s, 6.0) * 0.55 + pow(s, 60.0) * 1.4) * smoothstep(-0.15, 0.05, y);
  // wispy high clouds
  vec2 uv = d.xz / (0.25 + max(y, 0.02)) * 1.6 + vec2(uTime * 0.01, 0.0);
  float c = n2(uv) * 0.6 + n2(uv * 2.3) * 0.3 + n2(uv * 5.1) * 0.1;
  c = smoothstep(0.55, 0.85, c) * smoothstep(0.02, 0.2, y) * (1.0 - smoothstep(0.5, 0.9, y));
  col = mix(col, mix(vec3(1.0, 0.78, 0.9), uSun, pow(s, 3.0)), c * 0.45);
  // stars near zenith
  float st = step(0.997, h21(floor(d.xz * 260.0 / (0.2 + y)))) * smoothstep(0.45, 0.9, y);
  col += vec3(st) * 0.8;
  col = mix(col, col * uTint, uTintAmt);
  gl_FragColor = vec4(col, 1.0);
  ${SHADER_TAIL}
}`;

const CLOUDSEA_VS = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const CLOUDSEA_FS = `
uniform float uTime; uniform vec3 uA, uB, uFar, uSun; uniform vec3 uTint; uniform float uTintAmt;
varying vec3 vW;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<4;i++){ v+=a*n2(p); p*=2.03; a*=0.5; } return v; }
void main(){
  vec2 p = vW.xz * 0.035 + vec2(uTime * 0.012, uTime * 0.006);
  float c = fbm(p + fbm(p * 1.7 - uTime * 0.01));
  vec3 col = mix(uA, uB, smoothstep(0.35, 0.8, c));
  float dist = length(vW.xz);
  col += uSun * smoothstep(0.6, 0.95, c) * 0.25;
  col = mix(col, uFar, smoothstep(60.0, 360.0, dist));
  col = mix(col, col * uTint, uTintAmt);
  gl_FragColor = vec4(col, 1.0);
  ${SHADER_TAIL}
}`;

const RUNE_VS = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const RUNE_FS = `
uniform float uTime, uPulse, uRoulette, uBoost; uniform vec3 uColA, uColB, uColC;
varying vec2 vP;
#define PI 3.14159265
float ring(float r, float r0, float w){ return exp(-abs(r - r0) / w); }
float star(vec2 p, float r, float n, float m){ float a = atan(p.y, p.x); float seg = PI * 2.0 / n; float aa = mod(a, seg) - seg * 0.5; float rr = cos(seg*0.5) / cos(aa); return r * mix(1.0, 1.0/m, abs(aa)/(seg*0.5)); }
void main(){
  float r = length(vP); float a = atan(vP.y, vP.x);
  float t = uTime;
  float pulse = 0.78 + 0.22 * sin(t * 2.2) + uPulse;
  vec3 col = vec3(0.0);
  // centre sigil
  col += uColA * (ring(r, 4.05, 0.035) * 1.6 + ring(r, 3.55, 0.025) * 1.1 + ring(r, 2.35, 0.03) + ring(r, 1.25, 0.03) * 0.9) * pulse;
  // rotating rune ticks between 3.6 and 4.0
  float ar = a + t * 0.25;
  float tick = step(0.55, fract(ar / (PI * 2.0) * 28.0)) * step(3.62, r) * step(r, 3.98);
  float glyph = step(0.8, fract(ar / (PI*2.0) * 84.0 + floor(ar / (PI*2.0) * 28.0) * 0.37));
  col += uColA * tick * (0.25 + glyph * 0.9) * pulse;
  // counter-rotating inner hexagram
  float ai = a - t * 0.35;
  vec2 pi = vec2(cos(ai), sin(ai)) * r;
  for (int k = 0; k < 3; k++) {
    float ang = float(k) * PI / 3.0; vec2 dir = vec2(cos(ang), sin(ang));
    float dl = abs(dot(pi, vec2(-dir.y, dir.x)) - 1.17);
    float dl2 = abs(dot(pi, vec2(-dir.y, dir.x)) + 1.17);
    col += uColA * (exp(-dl / 0.03) + exp(-dl2 / 0.03)) * step(r, 2.35) * 0.55 * pulse;
  }
  // golden star core
  float sr = star(vec2(cos(a + t * 0.5), sin(a + t * 0.5)) * r, 0.95, 5.0, 2.4);
  col += uColB * (smoothstep(sr + 0.04, sr - 0.04, r) * 0.7 + exp(-r / 0.25) * 0.6) * pulse;
  // energy wave travelling outward
  float wave = fract(t * 0.35);
  col += uColA * ring(r, wave * 13.0, 0.18) * (1.0 - wave) * 0.35 * step(4.1, r);
  // outer boundary + spokes
  col += uColA * ring(r, 12.95, 0.05) * 0.9 * pulse;
  float spoke = exp(-abs(fract((a + PI) / (PI * 2.0) * 8.0) - 0.5) * r / 0.05);
  col += uColA * spoke * step(4.6, r) * step(r, 12.6) * 0.18 * (0.6 + 0.4 * sin(r * 1.5 - t * 4.0));
  // roulette: spinning gold segments on the boundary
  float seg = step(0.5, fract((a + t * 2.5) / (PI * 2.0) * 12.0));
  col += uColC * uRoulette * seg * ring(r, 12.6, 0.12) * 2.0;
  col += uColC * uRoulette * exp(-r / 0.8) * 1.5;
  col *= uBoost;
  float fade = 1.0 - smoothstep(13.2, 13.6, r);
  gl_FragColor = vec4(col * fade, 1.0);
  ${SHADER_TAIL}
}`;

const FALL_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const FALL_FS = `
uniform float uTime; varying vec2 vUv;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
void main(){
  float x = vUv.x; float y = vUv.y;
  float cols = floor(x * 14.0);
  float s = fract(y * 3.0 + uTime * (0.9 + h21(vec2(cols, 1.0)) * 0.6) + h21(vec2(cols, 3.0)));
  float streak = smoothstep(0.0, 0.5, s) * smoothstep(1.0, 0.6, s);
  float edge = smoothstep(0.0, 0.15, x) * smoothstep(1.0, 0.85, x);
  float a = (0.35 + streak * 0.65) * edge * smoothstep(0.0, 0.35, y) ;
  vec3 col = mix(vec3(0.55, 0.85, 1.0), vec3(1.2, 1.25, 1.35), streak);
  gl_FragColor = vec4(col * a, a);
  ${SHADER_TAIL}
}`;

// Points: flames (shape drawn in fragment shader), and ambient particles animated fully on GPU.
const FLAME_VS = `
uniform float uTime, uScale; attribute float aSeed; attribute float aSize; varying float vSeed;
void main(){ vSeed = aSeed; vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / -mv.z * (1.0 + 0.12 * sin(uTime * 13.0 + aSeed * 7.0)); gl_Position = projectionMatrix * mv; }`;
const FLAME_FS = `
uniform float uTime; uniform vec3 uHot, uCool; varying float vSeed;
void main(){
  vec2 uv = gl_PointCoord * 2.0 - 1.0; uv.y = -uv.y;
  float y = uv.y * 0.5 + 0.5;
  float sway = sin(y * 5.0 - uTime * 11.0 + vSeed * 9.0) * 0.12 * y;
  float width = 0.62 * pow(max(1.0 - y, 0.0), 0.75) * (1.0 + 0.1 * sin(uTime * 17.0 + vSeed));
  float d = abs(uv.x + sway) / max(width, 0.001);
  float body = smoothstep(1.0, 0.15, d) * smoothstep(0.0, 0.18, y + 0.1);
  float core = smoothstep(0.55, 0.0, d) * smoothstep(0.75, 0.15, y);
  vec3 col = mix(uCool, uHot, core) * (body * 1.1 + core * 1.3);
  gl_FragColor = vec4(col, body);
  ${SHADER_TAIL}
}`;

const AMB_VS = `
uniform float uTime, uScale, uRoulette, uLowGrav, uSurge;
attribute vec3 aBase; attribute vec4 aP; attribute vec3 aColor; attribute float aGroup;
varying vec3 vCol; varying float vA;
void main(){
  float seed = aP.w;
  float life = fract(uTime * aP.y + seed * 13.7);
  vec3 p = aBase;
  float vis = 1.0;
  if (aGroup < 0.5) { // torch embers
    p += vec3(sin(seed * 40.0 + uTime * 2.0) * 0.35 * life, life * aP.x, cos(seed * 30.0 + uTime * 1.7) * 0.35 * life);
  } else if (aGroup < 1.5) { // arena motes
    p += vec3(sin(uTime * 0.4 + seed * 20.0) * 1.2, life * aP.x, cos(uTime * 0.33 + seed * 17.0) * 1.2);
    vis = 1.0 + uLowGrav * 1.5;
  } else if (aGroup < 2.5) { // roulette sparkles
    float a = seed * 6.283 + uTime * 0.8; float rr = 3.0 + fract(seed * 7.3) * 10.0;
    p = vec3(cos(a) * rr, life * aP.x, sin(a) * rr);
    vis = uRoulette;
  } else { // surge storm sparks
    p += vec3(0.0, -life * aP.x, 0.0);
    vis = uSurge;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float tw = 0.65 + 0.35 * sin(uTime * 9.0 + seed * 50.0);
  gl_PointSize = aP.z * uScale / -mv.z * (1.0 - life * 0.6) * tw * step(0.001, vis);
  vCol = aColor; vA = sin(life * 3.14159) * min(vis, 1.5);
  gl_Position = projectionMatrix * mv;
}`;
const AMB_FS = `varying vec3 vCol; varying float vA;
void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); float a = smoothstep(0.5, 0.0, d); a *= a; if (a * vA < 0.01) discard; gl_FragColor = vec4(vCol * a * vA, a * vA);
  ${SHADER_TAIL} }`;

// ---------------- builder ----------------
export function buildArena(scene) {
  const root = new THREE.Group(); root.name = 'arena'; scene.add(root);
  const rand = rng(1234);
  const uniforms = { uTime: { value: 0 }, uScale: { value: 400 } };
  const disposables = [];

  // ---- sky ----
  const skyU = { uTop: { value: PALETTE.skyTop.clone() }, uMid: { value: PALETTE.skyMid.clone() }, uHorizon: { value: PALETTE.horizon.clone() }, uSun: { value: PALETTE.sunGlow.clone() }, uSunDir: { value: SUN_DIR }, uTime: uniforms.uTime, uTint: { value: new THREE.Color(1, 1, 1) }, uTintAmt: { value: 0 } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), new THREE.ShaderMaterial({ uniforms: skyU, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false }));
  sky.renderOrder = -10; sky.frustumCulled = false; root.add(sky);

  // ---- cloud sea far below ----
  const seaU = { uTime: uniforms.uTime, uA: { value: new THREE.Color('#7d58b0') }, uB: { value: new THREE.Color('#f2b6dc') }, uFar: { value: PALETTE.horizon.clone().multiplyScalar(0.92) }, uSun: { value: PALETTE.sunGlow.clone() }, uTint: skyU.uTint, uTintAmt: skyU.uTintAmt };
  const sea = new THREE.Mesh(new THREE.CircleGeometry(480, 48), new THREE.ShaderMaterial({ uniforms: seaU, vertexShader: CLOUDSEA_VS, fragmentShader: CLOUDSEA_FS, fog: false }));
  sea.rotation.x = -Math.PI / 2; sea.position.y = -34; root.add(sea);

  // ---- distant mountain silhouettes (3 layered rings, one draw call) ----
  {
    const geos = [];
    const layers = [[300, 70, '#8d6cbc', '#d394c6', 0], [230, 52, '#6a4c9e', '#c58bc4', 1.7], [170, 34, '#4f3786', '#b27fbe', 3.1]];
    for (const [rad, hMax, top, base, ph] of layers) {
      const N = 160, pos = [], col = [], idx = [];
      const ct = new THREE.Color(top), cb = new THREE.Color(base);
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        const n = Math.abs(Math.sin(a * 3 + ph)) * 0.5 + Math.abs(Math.sin(a * 7.3 + ph * 2)) * 0.3 + Math.abs(Math.sin(a * 17.1 + ph)) * 0.2;
        let h = hMax * (0.25 + n * 0.75 + (rand() - 0.5) * 0.12);
        // keep the view toward the sun (behind the arena) low so the sunset glow reads
        const toSun = Math.max(0, Math.cos(a - Math.atan2(SUN_DIR.z, SUN_DIR.x)));
        h *= 1 - toSun * toSun * 0.55;
        const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
        pos.push(x, -34, z, x, -34 + h + 20, z);
        col.push(cb.r, cb.g, cb.b, ct.r, ct.g, ct.b);
        if (i < N) { const k = i * 2 + geos.length * 0; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
      geos.push(g);
    }
    const sb = new StaticBatch();
    const mm = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
    for (const g of geos) sb.add(mm, g);
    sb.build(root, { cast: false, receive: false });
  }

  // ---- physically based materials (normal + roughness + clearcoat + real HDRI/CubeCamera reflections) ----
  const { color: floorMap, bump: floorBump, normal: floorNormal, roughness: floorRough } = floorTextures();
  const { color: brick, normal: brickNormal, roughness: brickRough } = brickTexture();
  const goldPbr = makePBRBrushedMetalMaps(2, 2);
  const floorMat = new THREE.MeshPhysicalMaterial({
    map: floorMap, normalMap: floorNormal, normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: floorRough, roughness: 1.0, metalness: 0.06,
    clearcoat: 0.22, clearcoatRoughness: 0.38, envMapIntensity: 0.98,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    map: brick, normalMap: brickNormal, normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: brickRough, roughness: 1.0, metalness: 0.02, envMapIntensity: 0.85,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x4b3b62, roughness: 0.68, metalness: 0.08, flatShading: true, envMapIntensity: 0.9 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x3a2d4e, roughness: 0.58, metalness: 0.14, flatShading: true, envMapIntensity: 1.0 });
  const goldMat = new THREE.MeshPhysicalMaterial({
    color: 0xe8b24c, metalness: 0.92, roughness: 1.0,
    normalMap: goldPbr.normalMap, normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: goldPbr.roughnessMap, clearcoat: 0.4, clearcoatRoughness: 0.18,
    emissive: 0xff9a2a, emissiveIntensity: 0.22, envMapIntensity: 1.65,
  });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true });
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, flatShading: true, envMapIntensity: 0.6 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x3b2618, roughness: 0.85, envMapIntensity: 0.6 });
  disposables.push(floorMap, floorBump, floorNormal, floorRough, brick, brickNormal, brickRough, goldPbr.normalMap, goldPbr.roughnessMap);

  const stone = new StaticBatch();
  // ---- top tier floor ----
  const floor = new THREE.Mesh(new THREE.CircleGeometry(FLOOR_R, 128), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; root.add(floor);
  // tier walls
  const wallGeo = (r, h, rep) => { const g = new THREE.CylinderGeometry(r, r, h, 96, 1, true); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * rep); return g; };
  stone.add(wallMat, wallGeo(FLOOR_R + 0.05, 1.25, 26), 0, -0.62, 0);
  stone.add(wallMat, wallGeo(T2_OUT + 0.1, 1.6, 34), 0, T2_Y - 0.8, 0);
  // tier 2 ring floor (uses its own simple texture via floor mat? keep it cheap: trim colour)
  const t2 = new THREE.Mesh(new THREE.RingGeometry(FLOOR_R, T2_OUT + 0.1, 96, 1), new THREE.MeshStandardMaterial({ color: 0x55456b, roughness: 0.9, map: brick }));
  { const uv = t2.geometry.attributes.uv, p = t2.geometry.attributes.position; for (let i = 0; i < uv.count; i++) { const a = Math.atan2(p.getY(i), p.getX(i)); const rr = Math.hypot(p.getX(i), p.getY(i)); uv.setXY(i, a * 8, rr * 0.5); } }
  t2.rotation.x = -Math.PI / 2; t2.position.y = T2_Y; t2.receiveShadow = true; root.add(t2);
  // curb stones around the play area
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2; const w = (Math.PI * 2 * 14.15) / 64 - 0.08;
    stone.add(trimMat, new THREE.BoxGeometry(w, 0.34 + rand() * 0.06, 0.5), Math.cos(a) * 14.15, 0.12, Math.sin(a) * 14.15, 0, -a + Math.PI / 2, 0);
  }
  // outer battlement on tier 2 (skip the front arc so the camera sees the floor)
  for (let i = 0; i < 56; i++) {
    const a = (i / 56) * Math.PI * 2;
    if (Math.sin(a) > 0.55) continue;
    const w = (Math.PI * 2 * T2_OUT) / 56 - 0.25;
    const h = i % 2 ? 0.9 : 1.4;
    stone.add(trimMat, new THREE.BoxGeometry(w, h, 0.7), Math.cos(a) * (T2_OUT - 0.3), T2_Y + h / 2, Math.sin(a) * (T2_OUT - 0.3), 0, -a + Math.PI / 2, 0);
  }
  // front stairs from top tier down to tier 2
  for (let s = 0; s < 4; s++) {
    stone.add(trimMat, new THREE.BoxGeometry(4.2, 0.3, 0.7), 0, -0.15 - s * 0.3, FLOOR_R + 0.35 + s * 0.65);
  }
  // gold inlay lines
  const goldGeo = (r, tube) => new THREE.TorusGeometry(r, tube, 5, 160);
  stone.add(goldMat, goldGeo(FLOOR_R - 0.05, 0.045), 0, 0.012, 0, Math.PI / 2);
  stone.add(goldMat, goldGeo(T2_OUT + 0.12, 0.07), 0, T2_Y, 0, Math.PI / 2);
  stone.add(goldMat, goldGeo(FLOOR_R + 0.08, 0.06), 0, -1.22, 0, Math.PI / 2);

  // ---- underside: jagged inverted rock spire + hanging rocks + glowing crystals ----
  {
    const g = new THREE.CylinderGeometry(T2_OUT + 0.1, 2.5, 18, 28, 6, true);
    jitter(g, 2.4, rand);
    const p = g.attributes.position; const c = new Float32Array(p.count * 3);
    const top = new THREE.Color('#5a4670'), bot = new THREE.Color('#231a33');
    for (let i = 0; i < p.count; i++) { const k = (p.getY(i) + 9) / 18; const col = bot.clone().lerp(top, k).multiplyScalar(0.85 + rand() * 0.3); c.set([col.r, col.g, col.b], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    // keep the top rim exactly circular so it meets the tier wall
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 8.5) { const a = Math.atan2(p.getZ(i), p.getX(i)); p.setXYZ(i, Math.cos(a) * (T2_OUT + 0.1), 9, Math.sin(a) * (T2_OUT + 0.1)); }
    g.computeVertexNormals();
    stone.add(rockMat, g, 0, T2_Y - 1.6 - 9, 0);
    for (let i = 0; i < 22; i++) {
      const a = rand() * Math.PI * 2, d = 5 + rand() * 11;
      const rg = jitter(new THREE.DodecahedronGeometry(1 + rand() * 1.6, 0), 0.5, rand);
      tint(rg, new THREE.Color('#3a2c4e').multiplyScalar(0.8 + rand() * 0.4));
      stone.add(rockMat, rg, Math.cos(a) * d, -12 - rand() * 9, Math.sin(a) * d, rand() * 3, rand() * 3, 0, 1, 1.6 + rand(), 1);
    }
    for (let i = 0; i < 14; i++) {
      const a = rand() * Math.PI * 2, d = 7 + rand() * 9;
      const cg = new THREE.OctahedronGeometry(0.5 + rand() * 0.5, 0);
      tint(cg, (i % 3 ? new THREE.Color(0.35, 1.6, 2.4) : new THREE.Color(1.6, 0.6, 2.6)));
      stone.add(glowMat, cg, Math.cos(a) * d, -4 - rand() * 7, Math.sin(a) * d, rand(), rand(), rand(), 1, 2.2, 1);
    }
  }

  // ---- towers, banners, torches ----
  const bannerU = { uTime: uniforms.uTime };
  const mkBannerMat = (base, accent) => {
    const tex = bannerTexture(base, accent); disposables.push(tex);
    const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.75, side: THREE.DoubleSide, roughness: 0.8, alphaTest: 0.5, transparent: false });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = bannerU.uTime;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float hang = 1.0 - uv.y;
        float ph = position.x * 0.7 + position.z * 0.53;
        transformed += normal * (sin(uTime * 2.3 + hang * 4.0 + ph) * 0.22 + sin(uTime * 3.9 + uv.x * 5.0 + ph) * 0.05) * hang;`);
    };
    m.customProgramCacheKey = () => 'bbbanner';
    return m;
  };
  const bannerMats = [mkBannerMat('#7a2fe0', '#ff8cf0'), mkBannerMat('#1f6fe0', '#7ff6ff')];
  const bannerBatch = new StaticBatch();
  const flamePts = []; const emberBases = []; const torchLightPos = [];
  const tm = new THREE.Matrix4(); const tq = new THREE.Quaternion(); const ts = new THREE.Vector3(1, 1, 1); const tp = new THREE.Vector3();

  const towerSpec = [
    { a: -Math.PI / 2, h: 12, main: true },
    { a: -Math.PI / 2 - 0.72, h: 9 }, { a: -Math.PI / 2 + 0.72, h: 9 },
    { a: Math.PI + 0.42, h: 7.5 }, { a: -0.42, h: 7.5 },
    { a: Math.PI / 2 + 0.95, h: 2.4, low: true }, { a: Math.PI / 2 - 0.95, h: 2.4, low: true },
  ];
  towerSpec.forEach((T, ti) => {
    const d = T.low ? T2_OUT - 1.6 : TOWER_D + (T.main ? 0.4 : 0);
    tp.set(Math.cos(T.a) * d, T2_Y, Math.sin(T.a) * d);
    const ry = Math.atan2(-Math.cos(T.a), -Math.sin(T.a)); // local +z faces the arena centre
    tq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry); tm.compose(tp, tq, ts);
    const add = (b, mat, geo, x, y, z, rx = 0, rY = 0, rz = 0, sx = 1, sy = sx, sz = sx) => b.add(mat, geo, x, y, z, rx, rY, rz, sx, sy, sz, tm);
    const w = T.main ? 3.0 : T.low ? 1.3 : 2.2;
    add(stone, trimMat, new THREE.BoxGeometry(w + 1.0, 0.8, w + 1.0), 0, 0.4, 0);
    if (T.low) {
      add(stone, wallMat, new THREE.CylinderGeometry(w * 0.62, w * 0.72, T.h, 4, 1), 0, 0.8 + T.h / 2, 0, 0, Math.PI / 4);
      add(stone, capMat, new THREE.CylinderGeometry(0.75, 0.45, 0.5, 8), 0, 0.8 + T.h + 0.25, 0);
      add(stone, goldMat, new THREE.TorusGeometry(0.72, 0.06, 5, 16), 0, 0.8 + T.h + 0.5, 0, Math.PI / 2);
      const fp = new THREE.Vector3(0, 0.8 + T.h + 0.75, 0).applyMatrix4(tm);
      flamePts.push([fp, 1.5]); emberBases.push(fp); torchLightPos.push(fp.clone().setY(fp.y + 0.4));
      return;
    }
    const H = T.h;
    add(stone, wallMat, new THREE.CylinderGeometry(w * 0.62, w * 0.74, H, 4, 1), 0, 0.8 + H / 2, 0, 0, Math.PI / 4);
    for (const band of [0.25, 0.62, 0.97]) add(stone, trimMat, new THREE.BoxGeometry(w * 1.0 + 0.2 - band * 0.2, 0.28, w * 1.0 + 0.2 - band * 0.2), 0, 0.8 + H * band, 0);
    // crown with merlons
    add(stone, capMat, new THREE.BoxGeometry(w + 0.7, 0.5, w + 0.7), 0, 0.8 + H + 0.25, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(stone, capMat, new THREE.BoxGeometry(0.45, 0.6, 0.45), sx * (w / 2 + 0.12), 0.8 + H + 0.8, sz * (w / 2 + 0.12));
    add(stone, goldMat, new THREE.BoxGeometry(w + 0.75, 0.07, w + 0.75), 0, 0.8 + H + 0.02, 0);
    // glowing rune slot on the face toward the arena
    const runeCol = ti % 2 ? new THREE.Color(0.4, 1.8, 2.6) : new THREE.Color(1.9, 0.7, 2.8);
    add(stone, glowMat, tint(new THREE.BoxGeometry(0.22, H * 0.32, 0.05), runeCol), 0, 0.8 + H * 0.78, w * 0.36 + 0.03);
    add(stone, glowMat, tint(new THREE.OctahedronGeometry(0.28, 0), runeCol), 0, 0.8 + H * 0.78 - H * 0.2, w * 0.37 + 0.05, 0, 0, 0, 1, 1.3, 0.3);
    // top crystal
    add(stone, glowMat, tint(new THREE.OctahedronGeometry(T.main ? 0.7 : 0.45, 0), runeCol), 0, 0.8 + H + 1.5 + (T.main ? 0.4 : 0), 0, 0, 0.6, 0, 1, 1.9, 1);
    // banner arms + banners (one or two per tower)
    const offs = T.main ? [-0.85, 0.85] : [0];
    for (const ox of offs) {
      const by = 0.8 + H * 0.9;
      add(stone, woodMat, new THREE.CylinderGeometry(0.06, 0.06, 1.9, 6), ox, by, w * 0.37 + 0.55, 0, 0, Math.PI / 2);
      add(stone, goldMat, new THREE.SphereGeometry(0.1, 8, 6), ox - 0.95, by, w * 0.37 + 0.55);
      add(stone, goldMat, new THREE.SphereGeometry(0.1, 8, 6), ox + 0.95, by, w * 0.37 + 0.55);
      const bh = T.main ? 5.2 : 4.0;
      const bg = new THREE.PlaneGeometry(1.7, bh, 6, 14); bg.translate(0, -bh / 2, 0);
      add(bannerBatch, bannerMats[(ti + (ox > 0 ? 1 : 0)) % 2], bg, ox, by - 0.05, w * 0.37 + 0.6);
    }
    // wall-mounted torches either side of the banner
    for (const sx of [-1, 1]) {
      const lx = sx * (w * 0.5 + 0.35), ly = 0.8 + H * 0.42;
      add(stone, capMat, new THREE.CylinderGeometry(0.28, 0.14, 0.35, 8), lx, ly, w * 0.3 + 0.25);
      add(stone, woodMat, new THREE.BoxGeometry(0.12, 0.12, 0.5), lx, ly - 0.25, w * 0.3 + 0.05, -0.5);
      const fp = new THREE.Vector3(lx, ly + 0.45, w * 0.3 + 0.25).applyMatrix4(tm);
      flamePts.push([fp, 1.0]); emberBases.push(fp);
      if (ti === 0) torchLightPos.push(fp.clone());
    }
  });
  // stone bridges joining the back towers (as in the concept art)
  for (const [a0, a1] of [[-Math.PI / 2, -Math.PI / 2 - 0.72], [-Math.PI / 2, -Math.PI / 2 + 0.72]]) {
    const p0 = new THREE.Vector3(Math.cos(a0) * TOWER_D, 0, Math.sin(a0) * TOWER_D), p1 = new THREE.Vector3(Math.cos(a1) * TOWER_D, 0, Math.sin(a1) * TOWER_D);
    const mid = p0.clone().add(p1).multiplyScalar(0.5); const len = p0.distanceTo(p1);
    const ang = Math.atan2(p1.z - p0.z, p1.x - p0.x);
    stone.add(trimMat, new THREE.BoxGeometry(len, 0.6, 1.2), mid.x, T2_Y + 7.4, mid.z, 0, -ang, 0);
    stone.add(goldMat, new THREE.BoxGeometry(len, 0.06, 1.25), mid.x, T2_Y + 7.12, mid.z, 0, -ang, 0);
    for (let k = 1; k < 4; k++) { const q = p0.clone().lerp(p1, k / 4); stone.add(capMat, new THREE.BoxGeometry(0.35, 0.5, 0.35), q.x, T2_Y + 7.95, q.z); }
  }
  stone.build(root);
  bannerBatch.build(root, { cast: true, receive: false });

  // ---- flames (points) ----
  const flameMat = new THREE.ShaderMaterial({ uniforms: { uTime: uniforms.uTime, uScale: uniforms.uScale, uHot: { value: new THREE.Color(1.0, 0.7, 0.3) }, uCool: { value: new THREE.Color(0.9, 0.22, 0.03) } }, vertexShader: FLAME_VS, fragmentShader: FLAME_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  {
    const pos = [], seed = [], size = [];
    for (const [p, s] of flamePts) {
      pos.push(p.x, p.y + 0.25 * s / 2, p.z); seed.push(rand() * 10); size.push(s);
      pos.push(p.x, p.y + 0.12 * s / 2, p.z); seed.push(rand() * 10); size.push(s * 0.6);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1)); g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    const pts = new THREE.Points(g, flameMat); pts.frustumCulled = false; pts.renderOrder = 5; root.add(pts);
  }
  // ---- ambient GPU particles: embers, motes, roulette sparkles, surge sparks ----
  const ambU = { uTime: uniforms.uTime, uScale: uniforms.uScale, uRoulette: { value: 0 }, uLowGrav: { value: 0 }, uSurge: { value: 0 } };
  {
    const base = [], P = [], col = [], grp = [];
    const push = (b, p, c, gr) => { base.push(b.x, b.y, b.z); P.push(...p); col.push(c.r, c.g, c.b); grp.push(gr); };
    const ember = new THREE.Color(2.2, 0.9, 0.25);
    for (const b of emberBases) for (let i = 0; i < 9; i++) push(b, [2.6 + rand() * 1.5, 0.35 + rand() * 0.4, 0.09 + rand() * 0.07, rand()], ember, 0);
    for (let i = 0; i < 90; i++) { const a = rand() * Math.PI * 2, d = 2 + rand() * 16; push(new THREE.Vector3(Math.cos(a) * d, -1 + rand() * 2, Math.sin(a) * d), [6 + rand() * 6, 0.04 + rand() * 0.06, 0.12 + rand() * 0.1, rand()], rand() < 0.6 ? new THREE.Color(0.5, 1.6, 2.2) : new THREE.Color(1.6, 0.8, 2.2), 1); }
    for (let i = 0; i < 120; i++) push(new THREE.Vector3(), [3 + rand() * 4, 0.25 + rand() * 0.3, 0.16 + rand() * 0.12, rand()], new THREE.Color(2.6, 1.9, 0.6), 2);
    for (let i = 0; i < 80; i++) { const a = rand() * Math.PI * 2, d = rand() * 14; push(new THREE.Vector3(Math.cos(a) * d, 9 + rand() * 4, Math.sin(a) * d), [10, 0.5 + rand() * 0.5, 0.1 + rand() * 0.08, rand()], new THREE.Color(2.6, 0.5, 0.35), 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(base.length), 3));
    g.setAttribute('aBase', new THREE.Float32BufferAttribute(base, 3)); g.setAttribute('aP', new THREE.Float32BufferAttribute(P, 4));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('aGroup', new THREE.Float32BufferAttribute(grp, 1));
    const pts = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: ambU, vertexShader: AMB_VS, fragmentShader: AMB_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    pts.frustumCulled = false; pts.renderOrder = 6; root.add(pts);
  }

  // ---- rune circle (one shader plane over the whole floor) ----
  const runeU = { uTime: uniforms.uTime, uPulse: { value: 0 }, uRoulette: { value: 0 }, uBoost: { value: 1 }, uColA: { value: new THREE.Color(0.16, 0.85, 1.45) }, uColB: { value: new THREE.Color(1.6, 1.05, 0.3) }, uColC: { value: new THREE.Color(2.8, 2.0, 0.5) } };
  const rune = new THREE.Mesh(new THREE.PlaneGeometry(27.4, 27.4), new THREE.ShaderMaterial({ uniforms: runeU, vertexShader: RUNE_VS, fragmentShader: RUNE_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  rune.rotation.x = -Math.PI / 2; rune.position.y = 0.015; rune.renderOrder = 1; root.add(rune);
  const runeLight = new THREE.PointLight(0x3fd8ff, 6, 9, 1.6); runeLight.position.set(0, 3.2, 0); root.add(runeLight);

  // ---- torch point lights (fixed count so shaders never recompile) ----
  const torchLights = [];
  const lightPick = [torchLightPos[0], torchLightPos[1], torchLightPos[torchLightPos.length - 1]].filter(Boolean);
  for (const p of lightPick) { const l = new THREE.PointLight(0xff8a2a, 10, 13, 1.7); l.position.copy(p); root.add(l); torchLights.push({ l, seed: rand() * 10 }); }

  // ---- floating islands (instanced) + waterfalls ----
  const islands = [];
  {
    const g = new THREE.ConeGeometry(1, 2.2, 9, 3); g.rotateX(Math.PI); g.translate(0, -1.1, 0);
    jitter(g, 0.35, rand, true);
    const top = new THREE.CylinderGeometry(1.12, 1.0, 0.35, 9, 1); jitter(top, 0.12, rand); top.translate(0, 0.05, 0);
    const p = g.attributes.position; const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const k = Math.min(1, (p.getY(i) + 2.2) / 2.2); const col = new THREE.Color('#2a1f3c').lerp(new THREE.Color('#6a5584'), k); c.set([col.r, col.g, col.b], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    tint(top, '#4a7a4e');
    const merged = new StaticBatch(); const im = new THREE.Group();
    merged.add(rockMat, g); merged.add(rockMat, top);
    const [mesh] = merged.build(im); const geo = mesh.geometry;
    const N = 16;
    const inst = new THREE.InstancedMesh(geo, rockMat, N); inst.castShadow = false; inst.receiveShadow = false;
    const fallGeo = []; const fallMat = new THREE.ShaderMaterial({ uniforms: { uTime: uniforms.uTime }, vertexShader: FALL_VS, fragmentShader: FALL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    for (let i = 0; i < N; i++) {
      let a; do { a = rand() * Math.PI * 2; } while (Math.sin(a) > 0.25);
      const big = i < 5;
      const d = big ? 48 + rand() * 25 : 38 + rand() * 50;
      const s = big ? 3.2 + rand() * 2.2 : 0.8 + rand() * 1.8;
      const isl = { x: Math.cos(a) * d, y: (big ? -4 : -12) + rand() * 14, z: Math.sin(a) * d, s, ry: rand() * 6, ph: rand() * 6, fall: null };
      islands.push(isl);
      if (big && i < 4) {
        const fh = 10 + rand() * 8; const fw = 0.9 + s * 0.15;
        const fg = new THREE.PlaneGeometry(fw, fh, 1, 1); fg.translate(0, -fh / 2, 0);
        const fm = new THREE.Mesh(fg, fallMat); fm.renderOrder = 2;
        const fa = Math.atan2(-isl.z, -isl.x);
        isl.fall = { m: fm, ox: Math.cos(fa) * s * 0.9, oz: Math.sin(fa) * s * 0.9 };
        fm.rotation.y = -fa + Math.PI / 2; root.add(fm); fallGeo.push(fg);
      }
    }
    root.add(inst); islands.inst = inst;
  }

  // ---- cloud puffs (instanced) ----
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, emissive: new THREE.Color('#8a4f9a'), emissiveIntensity: 0.55, envMapIntensity: 0.2 });
  const cloudN = 150;
  const clouds = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), cloudMat, cloudN);
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    let k = 0;
    const banks = 30;
    for (let b = 0; b < banks && k < cloudN; b++) {
      let a; do { a = rand() * Math.PI * 2; } while (Math.sin(a) > 0.2 && rand() < 0.7);
      const d = 30 + rand() * 90; const y = rand() < 0.65 ? -24 + rand() * 6 : -10 + rand() * 12;
      const cx = Math.cos(a) * d, cz = Math.sin(a) * d; const sc = 2 + rand() * 3;
      const n = 4 + (rand() * 3 | 0);
      for (let j = 0; j < n && k < cloudN; j++, k++) {
        p.set(cx + (j - n / 2) * sc * 1.1 + rand() * sc, y + rand() * sc * 0.4, cz + (rand() - 0.5) * sc * 2);
        const ss = sc * (0.8 + rand() * 0.7); s.set(ss * 1.25, ss * 0.75, ss);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6);
        m.compose(p, q, s); clouds.setMatrixAt(k, m);
      }
    }
    clouds.count = k;
  }
  const cloudGroup = new THREE.Group(); cloudGroup.add(clouds); root.add(cloudGroup);

  // ---- playable arena obstacles (synced with server/config.js ARENA_OBSTACLES) ----
  const obsGroup = new THREE.Group();
  obsGroup.name = 'arenaObstacles';
  root.add(obsGroup);
  const obsFloaters = [];
  const obsStoneMat = new THREE.MeshStandardMaterial({
    map: brick, normalMap: brickNormal, normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: brickRough, roughness: 1.0, color: 0x766796, metalness: 0.04, envMapIntensity: 0.95,
  });
  const obsDarkMat = new THREE.MeshPhysicalMaterial({
    color: 0x241a36, roughness: 1.0, metalness: 0.68,
    normalMap: goldPbr.normalMap, normalScale: new THREE.Vector2(0.4, 0.4),
    roughnessMap: goldPbr.roughnessMap, clearcoat: 0.5, clearcoatRoughness: 0.22, envMapIntensity: 1.35,
  });
  const obsGoldMat = goldMat;
  const obsRuneCyan = new THREE.MeshPhysicalMaterial({
    color: 0x4ae4ff, emissive: 0x22c8f8, emissiveIntensity: 1.65,
    roughness: 0.14, metalness: 0.15, clearcoat: 1.0, clearcoatRoughness: 0.08, iridescence: 0.5, envMapIntensity: 1.4,
  });
  const obsRunePurple = new THREE.MeshPhysicalMaterial({
    color: 0xc26eff, emissive: 0x9b4dff, emissiveIntensity: 1.55,
    roughness: 0.14, metalness: 0.15, clearcoat: 1.0, clearcoatRoughness: 0.08, iridescence: 0.5, envMapIntensity: 1.4,
  });
  const obsPadMat = new THREE.MeshStandardMaterial({
    map: canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = '#2d2342'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#ffb020'; g.lineWidth = 10; g.strokeRect(14, 14, w - 28, h - 28);
      g.strokeStyle = '#38d8ff'; g.lineWidth = 6;
      g.beginPath(); g.arc(w / 2, h / 2, 62, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#ffb020';
      for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
        g.save(); g.translate(w / 2, h / 2); g.rotate(a);
        g.beginPath(); g.moveTo(0, -48); g.lineTo(14, -24); g.lineTo(-14, -24); g.closePath(); g.fill();
        g.restore();
      }
    }),
    emissive: 0x1e4058, emissiveIntensity: 0.45, roughness: 0.42, metalness: 0.25,
  });
  const obsContactTex = canvasTex(64, 64, (g) => {
    const gr = g.createRadialGradient(32, 32, 6, 32, 32, 32);
    gr.addColorStop(0, 'rgba(0,0,0,0.58)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  });
  const obsContactMat = new THREE.MeshBasicMaterial({ map: obsContactTex, transparent: true, depthWrite: false });
  disposables.push(obsPadMat.map, obsContactTex);

  for (const [idx, ob] of DEFAULT_OBSTACLES.entries()) {
    const g = new THREE.Group();
    g.position.set(ob.x, 0, ob.z);

    // Ground contact shadow + subtle neon perimeter marker so obstacle bounds read clearly in combat
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(ob.r * 3.1, ob.r * 3.1), obsContactMat);
    sh.rotation.x = -Math.PI / 2; sh.position.y = 0.015; sh.renderOrder = 1; g.add(sh);
    const ringCol = ob.kind === 'crate' ? 0xffb020 : ob.kind === 'crystal' ? 0xc26eff : 0x38d8ff;
    const baseRing = new THREE.Mesh(new THREE.RingGeometry(ob.r * 0.98, ob.r * 1.12, 24), new THREE.MeshBasicMaterial({ color: ringCol, transparent: true, opacity: 0.55, depthWrite: false }));
    baseRing.rotation.x = -Math.PI / 2; baseRing.position.y = 0.025; g.add(baseRing);

    if (ob.kind === 'pillar') {
      // Stepped carved stone obelisk pillar + floating spinning gold ring + crystal topper
      const base = new THREE.Mesh(new THREE.CylinderGeometry(ob.r * 0.92, ob.r * 1.05, 0.36, 8), obsDarkMat);
      base.position.y = 0.18; base.castShadow = base.receiveShadow = true; g.add(base);
      const trim1 = new THREE.Mesh(new THREE.CylinderGeometry(ob.r * 0.88, ob.r * 0.94, 0.12, 8), obsGoldMat);
      trim1.position.y = 0.42; trim1.castShadow = true; g.add(trim1);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(ob.r * 0.68, ob.r * 0.82, ob.h - 0.85, 8), obsStoneMat);
      shaft.position.y = 0.48 + (ob.h - 0.85) / 2; shaft.castShadow = shaft.receiveShadow = true; g.add(shaft);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const rune = new THREE.Mesh(new THREE.BoxGeometry(0.11, ob.h - 1.25, 0.08), idx % 2 ? obsRunePurple : obsRuneCyan);
        rune.position.set(Math.cos(a) * ob.r * 0.72, ob.h * 0.52, Math.sin(a) * ob.r * 0.72);
        rune.rotation.y = -a + Math.PI / 2; g.add(rune);
      }
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(ob.r * 0.92, ob.r * 0.72, 0.34, 8), obsDarkMat);
      cap.position.y = ob.h - 0.17; cap.castShadow = cap.receiveShadow = true; g.add(cap);
      const capTrim = new THREE.Mesh(new THREE.CylinderGeometry(ob.r * 0.96, ob.r * 0.96, 0.08, 8, 1, true), obsGoldMat); // open: gold rim, not a solid gold lid
      capTrim.position.y = ob.h - 0.02; g.add(capTrim);
      // Floating spinning halo + crystal above cover pillar
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.045, 6, 20), obsGoldMat);
      halo.position.y = ob.h + 0.55; halo.rotation.x = Math.PI / 2; g.add(halo);
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), idx % 2 ? obsRunePurple : obsRuneCyan);
      gem.position.y = ob.h + 0.58; gem.scale.set(0.85, 1.45, 0.85); g.add(gem);
      obsFloaters.push({ halo, gem, baseY: ob.h + 0.58, ph: idx * 1.4 });
    } else if (ob.kind === 'crate') {
      // Jumpable energy cover crate / high-ground pad
      const body = new THREE.Mesh(new THREE.CylinderGeometry(ob.r * 0.94, ob.r * 1.0, ob.h - 0.1, 6), obsDarkMat);
      body.position.y = (ob.h - 0.1) / 2; body.castShadow = body.receiveShadow = true; g.add(body);
      const top = new THREE.Mesh(new THREE.CylinderGeometry(ob.r * 0.92, ob.r * 0.96, 0.12, 6), obsPadMat);
      top.position.y = ob.h - 0.06; top.receiveShadow = true; g.add(top);
      const edgeRing = new THREE.Mesh(new THREE.TorusGeometry(ob.r * 0.92, 0.045, 6, 6), obsGoldMat);
      edgeRing.rotation.x = Math.PI / 2; edgeRing.rotation.z = Math.PI / 6; edgeRing.position.y = ob.h - 0.01; g.add(edgeRing);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.16, ob.h - 0.14, 0.16), obsGoldMat);
        bumper.position.set(Math.cos(a) * ob.r * 0.88, (ob.h - 0.12) / 2, Math.sin(a) * ob.r * 0.88);
        bumper.rotation.y = -a; g.add(bumper);
      }
    } else {
      // Arcane crystal monolith cluster
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(ob.r * 0.85, ob.r * 1.02, 0.55, 7), obsStoneMat);
      ped.position.y = 0.275; ped.castShadow = ped.receiveShadow = true; g.add(ped);
      const mainSpire = new THREE.Mesh(new THREE.OctahedronGeometry(ob.r * 0.62, 0), obsRunePurple);
      mainSpire.position.set(0, ob.h * 0.58, 0); mainSpire.scale.set(0.75, 2.0, 0.75); mainSpire.castShadow = true; g.add(mainSpire);
      for (const [ox, oz, sc, rz] of [[0.35, 0.22, 0.65, -0.32], [-0.34, -0.18, 0.58, 0.28], [0.1, -0.36, 0.48, 0.22]]) {
        const sp = new THREE.Mesh(new THREE.OctahedronGeometry(ob.r * 0.46, 0), obsRuneCyan);
        sp.position.set(ox, 0.75 + sc * 0.45, oz); sp.scale.set(0.65, 1.8 * sc, 0.65); sp.rotation.set(rz * 0.6, 0.4, rz);
        sp.castShadow = true; g.add(sp);
      }
      obsFloaters.push({ halo: null, gem: mainSpire, baseY: ob.h * 0.58, ph: idx * 2.1, subtle: true });
    }
    mergeSiblings(g, new Set(obsFloaters.flatMap(f => [f.halo, f.gem])));
    obsGroup.add(g);
  }

  // Low glowing rim bollards around the arena edge for rich foreground/background framing
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const bx = Math.cos(a) * 13.55, bz = Math.sin(a) * 13.55;
    stone.add(obsDarkMat, new THREE.CylinderGeometry(0.18, 0.26, 0.62, 6), bx, 0.31, bz);
    stone.add(obsRuneCyan, new THREE.OctahedronGeometry(0.16, 0), bx, 0.78, bz, 0, a, 0, 0.9, 1.35, 0.9);
  }

  // ---- low gravity floating debris (instanced, hidden until chaos) ----
  const debrisN = 36;
  const debrisMat = new THREE.MeshStandardMaterial({ color: 0x6a5884, roughness: 0.9, flatShading: true, emissive: 0x3a1a6a, emissiveIntensity: 0.4 });
  const debris = new THREE.InstancedMesh(jitter(new THREE.DodecahedronGeometry(0.4, 0), 0.15, rand), debrisMat, debrisN);
  debris.castShadow = true; debris.frustumCulled = false;
  const debrisData = []; for (let i = 0; i < debrisN; i++) { const a = rand() * Math.PI * 2; debrisData.push({ a, d: 4 + rand() * 11, y: 0.5 + rand() * 6, s: 0.4 + rand() * 1.1, sp: (rand() - 0.5) * 0.4, ph: rand() * 6 }); }
  root.add(debris);

  // ---------------- runtime ----------------
  const chaos = { lowgrav: 0, surge: 0, roulette: 0 };
  let chaosType = null;
  const baseRuneA = runeU.uColA.value.clone(), surgeRuneA = new THREE.Color(1.8, 0.3, 0.15), lowRuneA = new THREE.Color(0.9, 0.4, 1.8);
  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), tmpE = new THREE.Euler();

  function update(t, dt) {
    uniforms.uTime.value = t;
    for (const k of Object.keys(chaos)) chaos[k] += ((chaosType === k ? 1 : 0) - chaos[k]) * Math.min(1, dt * 2.5);
    ambU.uRoulette.value = chaos.roulette; ambU.uLowGrav.value = chaos.lowgrav; ambU.uSurge.value = chaos.surge;
    runeU.uRoulette.value = chaos.roulette;
    runeU.uColA.value.copy(baseRuneA).lerp(surgeRuneA, chaos.surge).lerp(lowRuneA, chaos.lowgrav);
    runeU.uBoost.value = 1 + chaos.surge * (0.4 + 0.3 * Math.sin(t * 9));
    skyU.uTint.value.setRGB(1.6, 0.55, 0.6); skyU.uTintAmt.value = chaos.surge * 0.75;
    runeLight.color.copy(runeU.uColA.value).multiplyScalar(0.4);
    runeLight.intensity = 5 + Math.sin(t * 2.2) * 1.5 + chaos.surge * 4 + runeU.uPulse.value * 20;
    runeU.uPulse.value *= Math.exp(-dt * 4);
    for (const tl of torchLights) tl.l.intensity = 9 + Math.sin(t * 13 + tl.seed) * 1.6 + Math.sin(t * 7.1 + tl.seed * 2) * 1.2;
    // islands bob
    const inst = islands.inst;
    islands.forEach((is, i) => {
      const y = is.y + Math.sin(t * 0.5 + is.ph) * 0.5;
      tmpP.set(is.x, y, is.z); tmpQ.setFromEuler(tmpE.set(0, is.ry, 0)); tmpS.setScalar(is.s);
      tmpM.compose(tmpP, tmpQ, tmpS); inst.setMatrixAt(i, tmpM);
      if (is.fall) is.fall.m.position.set(is.x + is.fall.ox, y + 0.1, is.z + is.fall.oz);
    });
    inst.instanceMatrix.needsUpdate = true;
    cloudGroup.rotation.y = t * 0.004;
    // animate floating obstacle halos & crystals
    for (const fl of obsFloaters) {
      if (fl.halo) { fl.halo.rotation.z = t * 0.8 + fl.ph; fl.halo.rotation.x = Math.PI / 2 + Math.sin(t * 1.1 + fl.ph) * 0.2; }
      if (fl.gem) {
        fl.gem.rotation.y = t * (fl.subtle ? 0.35 : 1.1) + fl.ph;
        if (!fl.subtle) fl.gem.position.y = fl.baseY + Math.sin(t * 2.2 + fl.ph) * 0.1;
      }
    }
    // floating debris
    const lg = chaos.lowgrav;
    debris.visible = lg > 0.01;
    if (debris.visible) {
      debrisData.forEach((d, i) => {
        const a = d.a + t * d.sp * 0.3;
        tmpP.set(Math.cos(a) * d.d, d.y * lg + Math.sin(t * 0.8 + d.ph) * 0.4 - (1 - lg) * 1.5, Math.sin(a) * d.d);
        tmpQ.setFromEuler(tmpE.set(t * d.sp + d.ph, t * d.sp * 1.3, 0)); tmpS.setScalar(d.s * Math.min(1, lg * 1.5));
        tmpM.compose(tmpP, tmpQ, tmpS); debris.setMatrixAt(i, tmpM);
      });
      debris.instanceMatrix.needsUpdate = true;
    }
  }

  function setChaos(type) { chaosType = type || null; runeU.uPulse.value = 0.6; }
  function pulseRune(v = 0.5) { runeU.uPulse.value = Math.max(runeU.uPulse.value, v); }
  function setViewport(heightPx) { uniforms.uScale.value = heightPx * 0.5; }

  return { root, update, setChaos, pulseRune, setViewport, chaos, palette: PALETTE, sunDir: SUN_DIR, disposables };
}
