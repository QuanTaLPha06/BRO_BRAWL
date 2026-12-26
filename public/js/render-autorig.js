// Real-time 17-bone humanoid auto-rigger & martial-arts skeletal animator for unrigged PBR GLB fighters.
// Turns static A-pose Tripo3D PBR meshes (rex.glb, nova.glb) into fully skinned THREE.SkinnedMesh fighters
// with articulated fists, elbows, shoulders, hips, knees, ankles, torso twist, and head reaction —
// while preserving 100% of their original PBR textures, normal maps, roughness maps, and silhouettes.
// Rig convention: +X forward, +Y up, +Z right. Limbs hang along -Y; +rotation.z swings forward (+X).
import * as THREE from 'three';

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Per-character anatomical landmarks in normalized height (0..1) space, measured directly from GLB vertices.
// torsoGap(y) follows the exact measured zero-vertex air gap between arms and torso/thighs (0.09-0.13 wide!).
const LANDMARKS = {
  rex: {
    shZ: 0.145, elZ: 0.215, elY: 0.655, hdZ: 0.268, hdY: 0.505, hdX: 0.036,
    hipZ: 0.078, kneeZ: 0.095, footZ: 0.106, footX: -0.019,
    minArmY: 0.435,
    torsoGap: (y) => (y < 0.64 ? 0.196 - (y - 0.46) * 0.38 : 0.128 + (y - 0.64) * 0.14),
  },
  nova: {
    shZ: 0.138, elZ: 0.225, elY: 0.648, hdZ: 0.292, hdY: 0.486, hdX: 0.034,
    hipZ: 0.072, kneeZ: 0.098, footZ: 0.115, footX: -0.014,
    minArmY: 0.435,
    torsoGap: (y) => (y < 0.64 ? 0.207 - (y - 0.46) * 0.46 : 0.124 + (y - 0.64) * 0.15),
  },
};

const BONE_NAMES = [
  'hips', 'spine', 'chest', 'neck', 'head',           // 0..4
  'upperArmL', 'foreArmL', 'handL',                   // 5..7
  'upperArmR', 'foreArmR', 'handR',                   // 8..10
  'upperLegL', 'lowerLegL', 'footL',                  // 11..13
  'upperLegR', 'lowerLegR', 'footR',                  // 14..16
];

/**
 * Converts a static upright A-pose humanoid mesh inside `sceneRoot` into a fully rigged THREE.SkinnedMesh.
 * Returns { model, bones, skeleton, skinMesh, handL, handR, normScale, isAutoRigged: true }.
 */
export function buildAutoRiggedHumanoid(gltfScene, heroId, targetHeight, enhanceMatFn) {
  let srcMesh = null;
  gltfScene.updateMatrixWorld(true);
  gltfScene.traverse((o) => {
    if (!srcMesh && o.isMesh && o.geometry?.attributes?.position) srcMesh = o;
  });
  if (!srcMesh) return null;

  const lm = LANDMARKS[heroId] || LANDMARKS.rex;
  const rawGeo = srcMesh.geometry.clone();
  rawGeo.applyMatrix4(srcMesh.matrixWorld);
  rawGeo.computeBoundingBox();

  const box = rawGeo.boundingBox;
  const rawSize = box.getSize(new THREE.Vector3());
  const rawCenter = box.getCenter(new THREE.Vector3());
  const H = Math.max(rawSize.y, 0.001);
  const scale = targetHeight / H;

  // Normalize geometry into clean rig space: feet strictly at y=0, centered x/z, height = targetHeight
  const posAttr = rawGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const nx = (posAttr.getX(i) - rawCenter.x) * scale;
    const ny = (posAttr.getY(i) - box.min.y) * scale;
    const nz = (posAttr.getZ(i) - rawCenter.z) * scale;
    posAttr.setXYZ(i, nx, ny, nz);
  }
  posAttr.needsUpdate = true;
  rawGeo.computeBoundingBox();
  rawGeo.computeBoundingSphere();

  // Compute smooth 4-bone skin weights per vertex
  const count = posAttr.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);

  const pushW = (arr, idx, w) => {
    if (w > 0.0005) arr.push([idx, w]);
  };

  for (let i = 0; i < count; i++) {
    const ny = posAttr.getY(i) / targetHeight;
    const nz = posAttr.getZ(i) / targetHeight;
    const az = Math.abs(nz);
    const isRight = nz >= 0;
    const weights = [];

    const gap = lm.torsoGap(ny);
    // Strict zero-vertex air gap below the shoulder (y < 0.65); smooth deltoid blend only above armpit
    const isArm = ny >= lm.minArmY && ny <= 0.84 && az > gap;

    if (isArm) {
      const bUpper = isRight ? 8 : 5;
      const bFore = isRight ? 9 : 6;
      const bHand = isRight ? 10 : 7;
      // Blend smoothly into chest ONLY across the actual shoulder joint (y > 0.67)
      const chestBlend = (1 - smoothstep(gap, gap + 0.045, az)) * smoothstep(0.67, 0.77, ny);
      const armTotal = 1 - chestBlend;
      if (chestBlend > 0.001) pushW(weights, 2, chestBlend);

      // Position along arm from shoulder (0) -> elbow (0.48) -> wrist (0.86) -> hand (1.0)
      const dArm = clamp((az - lm.shZ) / Math.max(0.06, lm.hdZ - lm.shZ), 0, 1.2);
      const yDrop = clamp((0.79 - ny) / Math.max(0.1, 0.79 - lm.hdY), 0, 1.2);
      const t = clamp(dArm * 0.45 + yDrop * 0.55, 0, 1);

      const wUpper = 1 - smoothstep(0.40, 0.56, t);
      const wHand = smoothstep(0.80, 0.92, t);
      const wFore = Math.max(0, 1 - wUpper - wHand);

      pushW(weights, bUpper, armTotal * wUpper);
      pushW(weights, bFore, armTotal * wFore);
      pushW(weights, bHand, armTotal * wHand);
    } else if (ny < 0.515) {
      // Lower body: strictly isolated Left/Right legs so legs never glue together when kicking/running!
      const bHipL = 11, bKneeL = 12, bFootL = 13;
      const bHipR = 14, bKneeR = 15, bFootR = 16;

      // Gentle crotch blend strictly near centerline at top of hips
      const hipCore = smoothstep(0.43, 0.515, ny) * (1 - smoothstep(0.02, 0.095, az));
      const legTotal = 1 - hipCore;
      if (hipCore > 0.001) pushW(weights, 0, hipCore);

      const wUpper = 1 - smoothstep(0.23, 0.31, ny);
      const wKneeToFoot = smoothstep(0.23, 0.31, ny);
      const wFoot = 1 - smoothstep(0.045, 0.095, ny);
      const wLower = Math.max(0, 1 - wUpper - wFoot);
      const upperW = 1 - wKneeToFoot;

      // Keep legs cleanly separated except very top pelvic bridge
      const sideR = smoothstep(-0.012, 0.012, nz);
      const sideL = 1 - sideR;
      const lUpper = legTotal * sideL * wUpper;
      const rUpper = legTotal * sideR * wUpper;
      const lLower = legTotal * sideL * wLower;
      const rLower = legTotal * sideR * wLower;
      const lFoot = legTotal * sideL * wFoot;
      const rFoot = legTotal * sideR * wFoot;

      // Ensure thigh dominates above knee
      if (ny > 0.28) {
        pushW(weights, bHipL, legTotal * sideL * (1 - smoothstep(0.24, 0.30, ny) * 0) * Math.max(upperW, smoothstep(0.25, 0.32, ny)));
        pushW(weights, bHipR, legTotal * sideR * Math.max(upperW, smoothstep(0.25, 0.32, ny)));
        const rem = 1 - Math.max(upperW, smoothstep(0.25, 0.32, ny));
        pushW(weights, bKneeL, legTotal * sideL * rem);
        pushW(weights, bKneeR, legTotal * sideR * rem);
      } else {
        const kneeBlend = smoothstep(0.23, 0.30, ny);
        const ankleBlend = smoothstep(0.045, 0.095, ny);
        const uW = kneeBlend;
        const lW = (1 - kneeBlend) * ankleBlend;
        const fW = (1 - kneeBlend) * (1 - ankleBlend);
        pushW(weights, bHipL, legTotal * sideL * uW);
        pushW(weights, bHipR, legTotal * sideR * uW);
        pushW(weights, bKneeL, legTotal * sideL * lW);
        pushW(weights, bKneeR, legTotal * sideR * lW);
        pushW(weights, bFootL, legTotal * sideL * fW);
        pushW(weights, bFootR, legTotal * sideR * fW);
      }
      // Unused vars suppressed for clarity
      void lUpper; void rUpper; void lLower; void rLower; void lFoot; void rFoot;
    } else {
      // Torso / Neck / Head smooth vertical blend
      const wHips = 1 - smoothstep(0.50, 0.59, ny);
      const wHead = smoothstep(0.84, 0.90, ny);
      const wNeck = smoothstep(0.80, 0.85, ny) * (1 - wHead);
      const wChest = smoothstep(0.61, 0.71, ny) * (1 - smoothstep(0.80, 0.86, ny));
      const wSpine = Math.max(0, 1 - wHips - wChest - wNeck - wHead);
      pushW(weights, 0, wHips);
      pushW(weights, 1, wSpine);
      pushW(weights, 2, wChest);
      pushW(weights, 3, wNeck);
      pushW(weights, 4, wHead);
    }

    // Keep top 4 weights and normalize strictly to 1.0
    weights.sort((a, b) => b[1] - a[1]);
    const top = weights.slice(0, 4);
    let sum = 0;
    for (const [, w] of top) sum += w;
    if (sum < 1e-6) {
      top.length = 0;
      top.push([0, 1]);
      sum = 1;
    }
    for (let k = 0; k < 4; k++) {
      const bi = i * 4 + k;
      if (k < top.length) {
        skinIndices[bi] = top[k][0];
        skinWeights[bi] = top[k][1] / sum;
      } else {
        skinIndices[bi] = 0;
        skinWeights[bi] = 0;
      }
    }
  }

  rawGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  rawGeo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

  // Build 17-bone hierarchy in exact world positions, converted to parent-local offsets
  const S = targetHeight;
  const worldPos = [
    [0, 0.51 * S, 0],                             // 0 hips
    [0, 0.60 * S, 0],                             // 1 spine
    [0, 0.73 * S, 0],                             // 2 chest
    [0, 0.835 * S, 0],                            // 3 neck
    [0, 0.895 * S, 0],                            // 4 head
    [0, 0.785 * S, -lm.shZ * S],                  // 5 upperArmL
    [0.01 * S, lm.elY * S, -lm.elZ * S],          // 6 foreArmL
    [lm.hdX * S, lm.hdY * S, -lm.hdZ * S],        // 7 handL
    [0, 0.785 * S, lm.shZ * S],                   // 8 upperArmR
    [0.01 * S, lm.elY * S, lm.elZ * S],           // 9 foreArmR
    [lm.hdX * S, lm.hdY * S, lm.hdZ * S],         // 10 handR
    [-0.01 * S, 0.49 * S, -lm.hipZ * S],          // 11 upperLegL
    [-0.018 * S, 0.27 * S, -lm.kneeZ * S],        // 12 lowerLegL
    [lm.footX * S, 0.07 * S, -lm.footZ * S],      // 13 footL
    [-0.01 * S, 0.49 * S, lm.hipZ * S],           // 14 upperLegR
    [-0.018 * S, 0.27 * S, lm.kneeZ * S],         // 15 lowerLegR
    [lm.footX * S, 0.07 * S, lm.footZ * S],       // 16 footR
  ];
  const parentIdx = [-1, 0, 1, 2, 3, 2, 5, 6, 2, 8, 9, 0, 11, 12, 0, 14, 15];

  const bones = BONE_NAMES.map((name, i) => {
    const b = new THREE.Bone();
    b.name = name;
    const [wx, wy, wz] = worldPos[i];
    if (parentIdx[i] < 0) {
      b.position.set(wx, wy, wz);
    } else {
      const [px, py, pz] = worldPos[parentIdx[i]];
      b.position.set(wx - px, wy - py, wz - pz);
    }
    return b;
  });

  for (let i = 1; i < bones.length; i++) bones[parentIdx[i]].add(bones[i]);

  // Enhance material(s) while preserving full WebP PBR textures
  const srcMats = Array.isArray(srcMesh.material) ? srcMesh.material : [srcMesh.material];
  const outMats = srcMats.map((m) => {
    const next = enhanceMatFn ? enhanceMatFn(m) : m.clone();
    next.skinning = true;
    return next;
  });

  const skinMesh = new THREE.SkinnedMesh(rawGeo, Array.isArray(srcMesh.material) ? outMats : outMats[0]);
  skinMesh.castShadow = true;
  skinMesh.receiveShadow = true;
  skinMesh.frustumCulled = false;

  const model = new THREE.Group();
  model.add(skinMesh);
  model.add(bones[0]); // attach root bone inside model group

  const skeleton = new THREE.Skeleton(bones);
  model.updateMatrixWorld(true);
  skinMesh.bind(skeleton);

  // Weapon sockets mounted directly on the real animated hand bones!
  const handL = new THREE.Group();
  handL.position.set(0.02, -0.02, 0);
  bones[7].add(handL);
  const handR = new THREE.Group();
  handR.position.set(0.02, -0.02, 0);
  bones[10].add(handR);

  const named = {};
  BONE_NAMES.forEach((n, i) => { named[n] = bones[i]; });

  return {
    model,
    bones: named,
    baseHipY: worldPos[0][1],
    skeleton,
    skinMesh,
    mats: outMats,
    handL,
    handR,
    normScale: scale,
    curPose: newPose(),
    tgtPose: newPose(),
    initialized: false,
  };
}

function newPose() {
  return {
    hipY: 0, hipX: 0,
    hipRX: 0, hipRY: 0, hipRZ: 0,
    spX: 0, spY: 0, spZ: 0,
    chX: 0, chY: 0, chZ: 0,
    hdX: 0, hdY: 0, hdZ: 0,
    uALx: 0, uALy: 0, uALz: 0, fALx: 0, fALz: 0,
    uARx: 0, uARy: 0, uARz: 0, fARx: 0, fARz: 0,
    uLLx: 0, uLLz: 0, lLLz: 0, fLz: 0,
    uLRx: 0, uLRz: 0, lLRz: 0, fRz: 0,
    spinY: 0, fallZ: 0, fallY: 0,
  };
}

/**
 * Drives expressive, snappy Tekken/Street-Fighter-style skeletal combat motion on the 17 real bones.
 * For +X forward, -Y hanging limbs: +rotation.z swings limb FORWARD, -rotation.z swings BACKWARD.
 * For Left arm (-Z): -rx pulls inward toward chest, +rx flares out.
 * For Right arm (+Z): +rx pulls inward toward chest, -rx flares out.
 */
export function animateAutoRig(rig, st) {
  const ar = rig.autoRig;
  if (!ar) return;
  const { dt, t } = st;
  const P = ar.tgtPose;
  const hero = rig.heroId;
  const br = Math.sin(t * 3.1 + (hero === 'nova' ? 1.4 : 0));
  const br2 = Math.cos(t * 3.1);

  // ---------- 1. ACTIVE FIGHTING GUARD STANCE (Idle) ----------
  P.hipY = -0.03 + br * 0.022;
  P.hipX = 0;
  P.hipRX = 0; P.hipRY = hero === 'rex' ? -0.18 : -0.26; P.hipRZ = -0.04;
  P.spX = 0; P.spY = -0.08 + br2 * 0.03; P.spZ = -0.05;
  P.chX = 0; P.chY = hero === 'rex' ? -0.12 : -0.18; P.chZ = -0.03;
  P.hdX = 0; P.hdY = hero === 'rex' ? 0.24 : 0.34; P.hdZ = 0.07;

  // Raised boxer/brawler fists guarding chest & chin!
  P.uALx = -0.24; P.uALy = 0; P.uALz = 0.68 + br * 0.06;
  P.fALx = -0.12; P.fALz = 1.24 + br * 0.08;
  P.uARx = 0.24; P.uARy = 0; P.uARz = 0.54 - br * 0.06;
  P.fARx = 0.12; P.fARz = 1.08 - br * 0.08;

  // Athletic staggered fighter legs firmly planted with slightly bent knees
  P.uLLx = 0.05; P.uLLz = 0.16; P.lLLz = -0.22; P.fLz = 0.06;
  P.uLRx = -0.05; P.uLRz = -0.14; P.lLRz = -0.18; P.fRz = 0.24;
  P.spinY = 0; P.fallZ = 0; P.fallY = 0;

  // ---------- 2. ATHLETIC RUN / BACKPEDAL / STRAFE ----------
  const run = clamp(st.speed / Math.max(1, st.maxSpeed * 0.62), 0, 1);
  if (run > 0.02 && !st.air) {
    const dir = st.fwd >= -0.35 ? 1 : -1;
    rig.phase += dt * (8.8 + st.speed * 1.45) * dir;
    const s = Math.sin(rig.phase);
    const c = Math.cos(rig.phase);
    const bounce = Math.abs(s);

    P.hipY = -0.08 + bounce * 0.14 * run;
    P.hipRY = -s * 0.22 * run;
    P.spZ = -0.22 * run * dir;
    P.spY = s * 0.26 * run;
    P.chY = s * 0.22 * run;
    P.chZ = -0.12 * run * dir;
    P.hdZ = 0.22 * run * dir;
    P.hdY = -s * 0.18 * run;

    // Big real leg strides + bending knees!
    P.uLLz = s * 0.88 * run;
    P.lLLz = -Math.max(0.1, -c * 1.05 + 0.22) * run;
    P.fLz = -s * 0.25 * run + 0.15;

    P.uLRz = -s * 0.88 * run;
    P.lLRz = -Math.max(0.1, c * 1.05 + 0.22) * run;
    P.fRz = s * 0.25 * run + 0.15;

    // Pumping arms in opposition!
    P.uALx = 0.05;
    P.uALz = -s * 0.85 * run + 0.18;
    P.fALz = (0.95 + Math.max(0, -s) * 0.55) * run + (1 - run) * 1.2;

    P.uARx = -0.05;
    P.uARz = s * 0.85 * run + 0.18;
    P.fARz = (0.95 + Math.max(0, s) * 0.55) * run + (1 - run) * 1.1;

    // Subtle lateral lean when strafing
    const side = st.side || 0;
    if (Math.abs(side) > 0.6) {
      const lean = clamp(side / 5, -0.22, 0.22);
      P.hipRX = lean;
      P.spX = lean * 0.6;
    }
  }

  // ---------- 3. AIRBORNE / JUMP ----------
  if (st.air) {
    const up = st.vy > 0;
    P.hipY = 0;
    P.spZ = up ? -0.18 : 0.14;
    P.uLLz = up ? 0.92 : 0.35; P.lLLz = up ? -1.15 : -0.55;
    P.uLRz = up ? 0.22 : -0.25; P.lLRz = up ? -0.65 : -0.45;
    P.uALz = up ? 1.65 : 0.95; P.uALx = up ? 0.35 : 0.65; P.fALz = 0.65;
    P.uARz = up ? 1.45 : 0.85; P.uARx = up ? -0.35 : -0.65; P.fARz = 0.65;
  }

  // ---------- 4. HIGH-IMPACT MARTIAL ARTS ATTACKS ----------
  if (st.attackKey && st.attackT < 0.52) {
    const k = st.attackKey;
    if (k === 'basic') {
      const p = clamp(st.attackT / 0.36, 0, 1);
      const snap = Math.sin(p * Math.PI);
      const thrust = p < 0.22 ? -(p / 0.22) * 0.45 : Math.sin(((p - 0.22) / 0.78) * Math.PI);
      const isRight = rig.jab === 1;
      const side = isRight ? 1 : -1;
      P.hipRY = -side * 0.42 * thrust;
      P.spY = -side * 0.52 * thrust;
      P.chY = -side * 0.48 * thrust;
      P.spZ = -0.24 * snap;
      P.hdY = side * 0.55 * thrust;
      P.hipX = 0.18 * Math.max(0, thrust);
      if (isRight) {
        // Big right cross straight forward!
        P.uARz = 1.62 * thrust + 0.4 * (1 - Math.abs(thrust));
        P.uARx = 0.18 * thrust;
        P.fARz = 0.12 + (1 - Math.max(0, thrust)) * 1.1;
        P.uALz = 0.65; P.fALz = 1.65; P.uALx = -0.35; // tight chin guard
      } else {
        // Fast left jab straight forward!
        P.uALz = 1.65 * thrust + 0.4 * (1 - Math.abs(thrust));
        P.uALx = -0.18 * thrust;
        P.fALz = 0.10 + (1 - Math.max(0, thrust)) * 1.15;
        P.uARz = 0.65; P.fARz = 1.62; P.uARx = 0.35;
      }
    } else if (k === 'q') {
      const p = clamp(st.attackT / 0.5, 0, 1);
      if (hero === 'rex') {
        // Two-handed overhead seismic smash!
        if (p < 0.42) {
          const w = p / 0.42;
          P.spZ = 0.28 * w; P.chZ = 0.15 * w;
          P.uALz = 2.75 * w; P.uARz = 2.75 * w;
          P.fALz = 0.25; P.fARz = 0.25;
          P.uALx = 0.2; P.uARx = -0.2;
        } else {
          const sw = (p - 0.42) / 0.58;
          const slam = Math.sin(sw * Math.PI);
          P.spZ = -0.58 * slam; P.chZ = -0.22 * slam;
          P.hipY = -0.22 * slam;
          P.uLLz = 0.55 * slam; P.lLLz = -0.78 * slam;
          P.uLRz = -0.35 * slam; P.lLRz = -0.45 * slam;
          P.uALz = 1.15; P.uARz = 1.15;
          P.fALz = 0.32; P.fARz = 0.32;
        }
      } else {
        // Nova shinobi dash!
        const a = Math.sin(p * Math.PI);
        P.spZ = -0.68 * a; P.hdZ = 0.48 * a;
        P.uALz = -1.15 * a; P.uARz = -1.15 * a;
        P.fALz = 0.25; P.fARz = 0.25;
        P.uLLz = 0.85 * a; P.uLRz = -0.65 * a;
      }
    } else if (k === 'e') {
      const p = clamp(st.attackT / 0.5, 0, 1);
      if (hero === 'rex') {
        // Bull Charge shoulder ram!
        const a = Math.sin(p * Math.PI);
        P.spZ = -0.55 * a; P.chZ = -0.2 * a; P.hdZ = 0.4 * a;
        P.uARz = 1.25; P.fARz = 1.45; P.uARx = 0.45;
        P.uALz = 0.4; P.fALz = 1.2;
        P.hipY = -0.14 * a;
      } else {
        // Blazing multi-punch flurry!
        const fl = Math.sin(st.attackT * 42);
        P.spY = fl * 0.45; P.chY = fl * 0.35; P.spZ = -0.25;
        P.uALz = 1.55 + Math.max(0, -fl) * 0.35; P.fALz = 0.15 + Math.max(0, fl) * 1.25;
        P.uARz = 1.55 + Math.max(0, fl) * 0.35; P.fARz = 0.15 + Math.max(0, -fl) * 1.25;
      }
    } else if (k === 'r') {
      const p = clamp(st.attackT / 0.52, 0, 1);
      if (hero === 'rex') {
        // Berserk rage roar!
        const a = Math.sin(p * Math.PI);
        P.spZ = 0.38 * a; P.hdZ = -0.45 * a;
        P.uALz = 0.9 * a; P.uALx = 0.95 * a; P.fALz = 1.0;
        P.uARz = 0.9 * a; P.uARx = -0.95 * a; P.fARz = 1.0;
      } else {
        // Cyclone Kick — 360° high spinning roundhouse kick!
        P.spinY = p * Math.PI * 4;
        P.uLRz = 1.52; P.lLRz = -0.05;
        P.uLLz = -0.25; P.lLLz = -0.18;
        P.spZ = 0.25; P.spX = -0.22;
        P.uALx = 0.7; P.uARx = -0.7;
      }
    } else if (k === 'f') {
      // Forged Weapon Ultimate — wide dramatic cross-slash!
      const p = clamp(st.attackT / 0.48, 0, 1);
      const sw = p < 0.28 ? -(p / 0.28) : Math.sin(((p - 0.28) / 0.72) * Math.PI);
      P.spY = -0.65 * sw; P.chY = -0.55 * sw; P.spZ = -0.28 * Math.abs(sw);
      P.uARz = 2.05 * Math.max(0, -sw) + 1.35 * Math.max(0, sw);
      P.uARx = -0.55 * sw; P.fARz = 0.18;
      P.uALz = 0.75; P.fALz = 1.45;
    }
  }

  // ---------- 5. HIT REACTION ----------
  if (st.hitW > 0 && !st.ko) {
    const hw = st.hitW;
    P.spZ = 0.42 * hw;
    P.hdZ = 0.48 * hw;
    P.uALx = 0.55 * hw; P.uALz = 0.5 * hw;
    P.uARx = -0.55 * hw; P.uARz = 0.5 * hw;
    P.hipX = -0.16 * hw;
  }

  // ---------- 6. ARTICULATED KO COLLAPSE ----------
  if (st.ko) {
    const kk = clamp(st.koT / 0.6, 0, 1);
    const e = kk * kk;
    P.fallZ = e * 1.48;
    P.fallY = e * 0.26;
    P.spZ = 0.35 * e;
    P.hdZ = 0.42 * e;
    P.uALx = 0.9 * e; P.uALz = 0.4 * e; P.fALz = 0.2;
    P.uARx = -0.9 * e; P.uARz = 0.4 * e; P.fARz = 0.2;
    P.uLLz = 0.3 * e; P.lLLz = -0.75 * e;
    P.uLRz = -0.15 * e; P.lLRz = -0.35 * e;
  }

  // ---------- 7. VICTORY CHEER ----------
  if (st.cheer && !st.ko) {
    const pump = Math.sin(t * 7) * 0.15;
    P.spZ = 0.12; P.hdZ = -0.12;
    P.uARz = 2.65 + pump; P.uARx = -0.25; P.fARz = 0.18;
    P.uALz = 0.85; P.uALx = 0.45; P.fALz = 1.2;
  }

  // Smooth exponential damping for silky 60fps transitions (snap cleanly on very first frame — no A-pose flash!)
  const C = ar.curPose;
  if (!ar.initialized) {
    Object.assign(C, P);
    ar.initialized = true;
  } else {
    const k = 1 - Math.exp(-dt * (st.attackKey && st.attackT < 0.45 ? 24 : 15));
    for (const key of Object.keys(P)) {
      C[key] += (P[key] - C[key]) * k;
    }
  }

  const B = ar.bones;
  B.hips.position.set(C.hipX, ar.baseHipY + C.hipY, 0);
  B.hips.rotation.set(C.hipRX, C.hipRY, C.hipRZ);
  B.spine.rotation.set(C.spX, C.spY, C.spZ);
  B.chest.rotation.set(C.chX, C.chY, C.chZ);
  B.head.rotation.set(C.hdX, C.hdY, C.hdZ);

  B.upperArmL.rotation.set(C.uALx, C.uALy, C.uALz);
  B.foreArmL.rotation.set(C.fALx, 0, C.fALz);
  B.upperArmR.rotation.set(C.uARx, C.uARy, C.uARz);
  B.foreArmR.rotation.set(C.fARx, 0, C.fARz);

  B.upperLegL.rotation.set(C.uLLx, 0, C.uLLz);
  B.lowerLegL.rotation.set(0, 0, C.lLLz);
  B.footL.rotation.set(0, 0, C.fLz);
  B.upperLegR.rotation.set(C.uLRx, 0, C.uLRz);
  B.lowerLegR.rotation.set(0, 0, C.lLRz);
  B.footR.rotation.set(0, 0, C.fRz);

  rig.spin.rotation.y = C.spinY;
  rig.fall.rotation.z = C.fallZ;
  rig.fall.position.y = C.fallY;
}
