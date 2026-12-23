// Tripo3D / Mixamo GLB character loader with seamless fallback & dual animation support.
// - If a GLB contains skeletal animations (idle/run/jump/attack/ko from Mixamo/Blender), drives THREE.AnimationMixer.
// - If a GLB is unrigged (static high-detail Tripo3D PBR mesh), drives lively whole-body procedural combat motion.
// Preserves full HDRI/CubeCamera PBR reflections, hit-flash, status rim tint, ghost disconnect fade, and weapon sockets.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { makeShared } from './render-util.js';

const HERO_SPEC = {
  rex: { url: '/assets/characters/rex.glb', height: 2.38, rim: 0xff8a65, yawOffset: 0, handR: [0.18, 1.12, 0.54], handL: [-0.05, 1.12, -0.54] },
  nova: { url: '/assets/characters/nova.glb', height: 2.16, rim: 0x45d2ff, yawOffset: 0, handR: [0.16, 1.02, 0.42], handL: [-0.05, 1.02, -0.42] },
  // zen: stays on the matching white/purple/gold Mystic procedural hero until a single-character GLB is exported
};

const loader = new GLTFLoader();
try { loader.setMeshoptDecoder(MeshoptDecoder); } catch { /* optional */ }

const gltfCache = new Map(); // heroId -> Promise<gltf|null>

export function preloadHeroGlb(heroId) {
  const spec = HERO_SPEC[heroId];
  if (!spec) return Promise.resolve(null);
  if (gltfCache.has(heroId)) return gltfCache.get(heroId);

  const promise = new Promise((resolve) => {
    loader.load(
      spec.url,
      (gltf) => resolve(gltf),
      undefined,
      (err) => {
        console.warn(`[glb] Could not load ${spec.url}, keeping procedural hero:`, err?.message || err);
        resolve(null);
      },
    );
  });
  gltfCache.set(heroId, promise);
  return promise;
}

function findBone(root, patterns) {
  let found = null;
  root.traverse((o) => {
    if (found) return;
    const name = (o.name || '').toLowerCase();
    if (patterns.some((p) => name.includes(p))) found = o;
  });
  return found;
}

function enhanceMaterial(mat, shared, heroId) {
  const m = mat.clone();
  m.envMapIntensity = heroId === 'zen' ? 1.25 : 1.05;
  if ('roughness' in m && m.roughnessMap) m.roughness = 1.0;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = shared.uRim;
    sh.uniforms.uRimStr = shared.uRimStr;
    sh.uniforms.uFlash = shared.uFlash;
    sh.uniforms.uFlashCol = shared.uFlashCol;
    sh.fragmentShader =
      'uniform vec3 uRim; uniform float uRimStr; uniform float uFlash; uniform vec3 uFlashCol;\n' +
      sh.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        float rimF = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.8);
        outgoingLight += uRim * rimF * uRimStr * 0.65;
        outgoingLight = mix(outgoingLight, uFlashCol, uFlash);
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => `bb-glb-${heroId}`;
  return m;
}

/**
 * Instantiates a rig-compatible object from a loaded GLTF matching buildHero()'s interface.
 */
export function instantiateHeroGlb(heroId, gltf) {
  const spec = HERO_SPEC[heroId] || HERO_SPEC.rex;
  const shared = makeShared(spec.rim);
  const mats = [];

  const root = new THREE.Group();
  const fall = new THREE.Group();
  const spin = new THREE.Group();
  const body = new THREE.Group();
  root.add(fall);
  fall.add(spin);
  spin.add(body);

  const model = SkeletonUtils.clone(gltf.scene);
  // Measure raw bounds before scaling
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  // Tripo models are centered and tall along Y; inspect horizontal extent to ensure facing +X
  const normScale = spec.height / Math.max(size.y, 0.001);
  model.scale.setScalar(normScale);

  // Align feet strictly at y = 0, centered on X/Z
  const aligned = new THREE.Group();
  model.position.set(-center.x * normScale, -box.min.y * normScale, -center.z * normScale);
  aligned.add(model);

  // Auto-orient if depth axis is wider along X than Z (standard glTF faces +Z, rig convention faces +X)
  const autoYaw = size.x > size.z * 1.15 ? -Math.PI / 2 : 0;
  aligned.rotation.y = autoYaw + spec.yawOffset;
  body.add(aligned);

  model.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    node.frustumCulled = false; // prevent bounding-box pop-out during jumps/KO
    if (node.material) {
      if (Array.isArray(node.material)) {
        node.material = node.material.map((mm) => {
          const next = enhanceMaterial(mm, shared, heroId);
          mats.push(next);
          return next;
        });
      } else {
        const next = enhanceMaterial(node.material, shared, heroId);
        mats.push(next);
        node.material = next;
      }
    }
  });

  // Weapon mount sockets (real bones when Mixamo-rigged, clean body-anchored sockets when unrigged)
  const leftHandSocket = findBone(model, ['lefthand', 'hand_l', 'hand.l', 'left_hand']);
  const rightHandSocket = findBone(model, ['righthand', 'hand_r', 'hand.r', 'right_hand']);
  const fallbackL = new THREE.Group();
  fallbackL.position.set(...spec.handL);
  body.add(fallbackL);
  const fallbackR = new THREE.Group();
  fallbackR.position.set(...spec.handR);
  body.add(fallbackR);

  // Optional skeletal AnimationMixer (auto-activates when Mixamo/Blender clips exist!)
  let mixer = null;
  const actions = {};
  if (gltf.animations && gltf.animations.length > 0) {
    mixer = new THREE.AnimationMixer(model);
    for (const clip of gltf.animations) {
      const n = clip.name.toLowerCase();
      const key = n.includes('idle') ? 'idle'
        : n.includes('run') || n.includes('walk') ? 'run'
          : n.includes('jump') ? 'jump'
            : n.includes('attack') || n.includes('punch') || n.includes('slash') ? 'attack'
              : n.includes('ko') || n.includes('death') || n.includes('die') ? 'ko'
                : null;
      if (key && !actions[key]) {
        const act = mixer.clipAction(clip);
        if (key === 'ko' || key === 'attack' || key === 'jump') {
          act.setLoop(THREE.LoopOnce, 1);
          act.clampWhenFinished = key === 'ko';
        }
        actions[key] = act;
      }
    }
  }

  return {
    root,
    fall,
    spin,
    body,
    shared,
    mats,
    heroId,
    isGlb: true,
    hasSkeletalAnims: !!mixer && Object.keys(actions).length > 0,
    mixer,
    actions,
    curAnim: null,
    arms: [
      { hand: leftHandSocket || fallbackL },
      { hand: rightHandSocket || fallbackR },
    ],
    fallbackHandL: !leftHandSocket ? fallbackL : null,
    fallbackHandR: !rightHandSocket ? fallbackR : null,
    legs: [],
    tails: [],
    coat: null,
    scale: spec.height / 1.82,
    phase: 0,
    jab: 1,
    koT: 0,
    ghost: false,
    tiltX: 0,
    tiltZ: 0,
    posY: 0,
    yaw: 0,
    sx: 1,
    sy: 1,
    sz: 1,
  };
}

/**
 * Animates a GLB hero instance: uses real AnimationMixer clips if rigged,
 * otherwise expressive whole-body procedural combat motion (squash/stretch, lean, lunge, recoil, KO).
 */
export function animateHeroGlb(rig, st) {
  const { dt, t } = st;

  if (rig.hasSkeletalAnims && rig.mixer) {
    const want = st.ko ? 'ko'
      : st.attackKey && st.attackT < 0.48 ? 'attack'
        : st.air ? 'jump'
          : st.speed > 0.6 ? 'run'
            : 'idle';
    if (want !== rig.curAnim && rig.actions[want]) {
      const prev = rig.curAnim ? rig.actions[rig.curAnim] : null;
      const next = rig.actions[want];
      next.reset().fadeIn(want === 'attack' ? 0.08 : 0.16).play();
      if (prev && prev !== next) prev.fadeOut(want === 'attack' ? 0.08 : 0.16);
      rig.curAnim = want;
    }
    rig.mixer.update(dt);
    // Keep subtle hit reaction & spin on the outer rig wrapper
    rig.fall.rotation.z = st.hitW > 0 ? st.hitW * 0.25 : 0;
    rig.spin.rotation.y = 0;
    return;
  }

  // Whole-body procedural combat motion for unrigged sculpted Tripo3D PBR meshes
  let targetY = Math.sin(t * 2.5 + (rig.heroId === 'nova' ? 1.2 : 0)) * 0.025;
  let targetTiltZ = -0.04;
  let targetTiltX = 0;
  let targetYaw = 0;
  let targetSy = 1 + Math.sin(t * 2.5) * 0.012;
  let targetSx = 1 - Math.sin(t * 2.5) * 0.006;

  // Run bounce + forward lean
  const run = Math.max(0, Math.min(1, st.speed / Math.max(1, st.maxSpeed * 0.65)));
  if (run > 0.01 && !st.air) {
    rig.phase += dt * (7.5 + st.speed * 1.4) * (st.fwd < -0.3 ? -1 : 1);
    const bounce = Math.abs(Math.sin(rig.phase));
    targetY += bounce * 0.12 * run;
    targetTiltZ -= 0.22 * run * (st.fwd >= -0.3 ? 1 : -0.6);
    targetTiltX += Math.cos(rig.phase) * 0.08 * run;
    targetYaw += Math.sin(rig.phase) * 0.09 * run;
    targetSy *= 1 + (bounce - 0.5) * 0.06 * run;
    targetSx *= 1 - (bounce - 0.5) * 0.03 * run;
  }

  // Airborne squash & stretch
  if (st.air) {
    const up = st.vy > 0;
    targetTiltZ = up ? -0.16 : 0.12;
    targetSy = up ? 1.07 : 0.96;
    targetSx = up ? 0.96 : 1.03;
  }

  // Attack lunge & twist
  let attackSpin = 0;
  if (st.attackKey && st.attackT < 0.45) {
    const p = st.attackT / 0.45;
    const punch = Math.sin(p * Math.PI);
    targetTiltZ -= (p < 0.25 ? -0.25 : 0.34) * punch;
    targetYaw += (rig.jab ? -0.35 : 0.35) * punch;
    targetSy *= 1 - 0.05 * punch;
    targetSx *= 1 + 0.04 * punch;
    if (rig.heroId === 'nova' && st.attackKey === 'r') {
      attackSpin = p * Math.PI * 4;
    }
  }

  // Hit recoil shake
  if (st.hitW > 0) {
    targetTiltZ += 0.38 * st.hitW + Math.sin(t * 60) * 0.08 * st.hitW;
    targetSy *= 1 - 0.06 * st.hitW;
    targetSx *= 1 + 0.05 * st.hitW;
  }

  // KO fall
  let fallZ = 0, fallY = 0;
  if (st.ko) {
    const k = Math.max(0, Math.min(1, st.koT / 0.55));
    const e = k * k;
    const bounce = st.koT > 0.55 ? Math.exp(-(st.koT - 0.55) * 7) * Math.abs(Math.sin((st.koT - 0.55) * 14)) * 0.12 : 0;
    fallZ = e * 1.5 - bounce;
    fallY = e * 0.28 + bounce * 0.5;
  }

  const k = 1 - Math.exp(-dt * 18);
  rig.posY += (targetY - rig.posY) * k;
  rig.tiltZ += (targetTiltZ - rig.tiltZ) * k;
  rig.tiltX += (targetTiltX - rig.tiltX) * k;
  rig.yaw += (targetYaw - rig.yaw) * k;
  rig.sy += (targetSy - rig.sy) * k;
  rig.sx += (targetSx - rig.sx) * k;

  rig.body.position.y = rig.posY;
  rig.body.rotation.set(rig.tiltX, rig.yaw, rig.tiltZ);
  rig.body.scale.set(rig.sx, rig.sy, rig.sx);
  rig.spin.rotation.y = attackSpin;
  rig.fall.rotation.z = fallZ;
  rig.fall.position.y = fallY;

  // Dynamic weapon-socket motion for unrigged GLBs so weapons never drag through the floor
  // or stay frozen during punches, slashes, slams, runs, jumps, or hit recoil.
  const handR = rig.fallbackHandR;
  const handL = rig.fallbackHandL;
  if (handR || handL) {
    let wRotZ = 0.72 + Math.sin(t * 2.5) * 0.05; // poised forward/diagonal ready angle
    let wRotX = -0.14;
    let wPosX = 0;
    let wPosY = Math.sin(t * 2.5) * 0.02;
    let lRotZ = 0.45 + Math.sin(t * 2.5 + 1.0) * 0.04;
    let lRotX = 0.12;

    if (run > 0.01 && !st.air) {
      wRotZ += Math.sin(rig.phase) * 0.28 * run;
      wPosX += Math.cos(rig.phase) * 0.05 * run;
      lRotZ -= Math.sin(rig.phase) * 0.22 * run;
    }
    if (st.air) {
      wRotZ += st.vy > 0 ? 0.48 : -0.22;
      lRotZ += st.vy > 0 ? 0.35 : -0.15;
    }
    if (st.attackKey && st.attackT < 0.45) {
      const p = st.attackT / 0.45;
      // Fast windup (0..0.28), aggressive forward slash/slam (0.28..0.68), settle (0.68..1.0)
      if (p < 0.28) {
        const w = p / 0.28;
        wRotZ += 1.05 * w;
        wRotX -= 0.25 * w;
        wPosX -= 0.14 * w;
        wPosY += 0.24 * w;
        lRotZ -= 0.4 * w;
      } else {
        const sw = (p - 0.28) / 0.72;
        const arc = Math.sin(sw * Math.PI);
        wRotZ = 0.72 + 1.05 * (1 - sw) - 1.35 * arc;
        wRotX += 0.35 * arc;
        wPosX += 0.34 * arc;
        wPosY += 0.12 * (1 - sw) - 0.1 * arc;
        lRotZ += 0.55 * arc;
      }
    }
    if (st.hitW > 0) {
      wRotZ += 0.5 * st.hitW;
      wPosX -= 0.12 * st.hitW;
      lRotZ -= 0.45 * st.hitW;
    }
    if (handR) {
      handR.rotation.set(wRotX, 0, wRotZ);
      handR.position.set(
        (HERO_SPEC[rig.heroId] || HERO_SPEC.rex).handR[0] + wPosX,
        (HERO_SPEC[rig.heroId] || HERO_SPEC.rex).handR[1] + wPosY,
        (HERO_SPEC[rig.heroId] || HERO_SPEC.rex).handR[2],
      );
    }
    if (handL) {
      handL.rotation.set(lRotX, 0, lRotZ);
    }
  }
}
