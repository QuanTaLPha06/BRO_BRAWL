// Unified GLB character & skeletal animation loader for Bro Brawl.
// Integrates ALL 6 character GLBs in /assets/characters/ and ALL 5 Rig_Medium_*.glb animation packs in /assets/animations/:
//   - Model style 'heroic' (default): Tripo3D PBR rex.glb + nova.glb + matching procedural Mystic Zen
//   - Model style 'kaykit': Fully rigged KayKit barbarian.glb (Rex), rogue_hooded.glb (Nova), mage.glb (Zen)
//   - Model style 'kaykit_knight': Same full rigs with bonus knight.glb for Rex
//   - Model style 'procedural': Lightweight zero-GLB stylized heroes
// Preserves full HDRI/CubeCamera PBR reflections, hit-flash, status rim tint, ghost disconnect fade, and Reality Forge weapons.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { makeShared } from './render-util.js';
import { buildAutoRiggedHumanoid, animateAutoRig } from './render-autorig.js';

const MODEL_STYLES = ['heroic', 'kaykit', 'kaykit_knight', 'procedural'];
let currentStyle = 'heroic';

const KAYKIT_PACK_URLS = [
  '/assets/animations/Rig_Medium_MovementBasic.glb',
  '/assets/animations/Rig_Medium_MovementAdvanced.glb',
  '/assets/animations/Rig_Medium_CombatMelee.glb',
  '/assets/animations/Rig_Medium_CombatRanged.glb',
  '/assets/animations/Rig_Medium_General.glb',
];

// Clean default prop visibility per KayKit hero (hides redundant stacked axes/swords/shields/crossbows)
const KAYKIT_DEFAULT_PROPS = {
  barbarian: {
    show: ['2H_Axe', 'Barbarian_Hat', 'Barbarian_Cape'],
    hide: ['1H_Axe', '1H_Axe_Offhand', 'Barbarian_Round_Shield', 'Mug'],
    rightProps: ['2H_Axe'],
    leftProps: [],
  },
  knight: {
    show: ['2H_Sword', 'Round_Shield', 'Knight_Helmet', 'Knight_Cape'],
    hide: ['1H_Sword', '1H_Sword_Offhand', 'Badge_Shield', 'Rectangle_Shield', 'Spike_Shield'],
    rightProps: ['2H_Sword'],
    leftProps: ['Round_Shield'],
  },
  rogue_hooded: {
    show: ['Knife', 'Knife_Offhand', 'Rogue_Cape'],
    hide: ['1H_Crossbow', '2H_Crossbow', 'Throwable'],
    rightProps: ['Knife'],
    leftProps: ['Knife_Offhand'],
  },
  mage: {
    show: ['2H_Staff', 'Spellbook_open', 'Mage_Hat', 'Mage_Cape'],
    hide: ['1H_Wand', 'Spellbook'],
    rightProps: ['2H_Staff'],
    leftProps: ['Spellbook_open'],
  },
};

// Rig_Medium clip choices mapped per KayKit character archetype + fallback embedded names
const KAYKIT_ANIM_MAP = {
  barbarian: {
    idle: ['Melee_2H_Idle', 'Idle_A', 'idle'],
    run: ['Running_A', 'run'],
    back: ['Walking_Backwards', 'run'],
    strafeL: ['Running_Strafe_Left', 'Running_A', 'run'],
    strafeR: ['Running_Strafe_Right', 'Running_A', 'run'],
    jump: ['Jump_Start', 'jump'],
    air: ['Jump_Idle', 'jump'],
    land: ['Jump_Land', 'idle'],
    dodge: ['Dodge_Forward', 'dodge'],
    hit: ['Hit_A', 'hit'],
    hitB: ['Hit_B', 'hitB'],
    ko: ['Death_A', 'death'],
    cheer: ['cheer'],
    atk_basic: ['Melee_2H_Attack_Chop', 'throw'],
    atk_basic_alt: ['Melee_2H_Attack_Slice', 'throw'],
    atk_q: ['Melee_2H_Attack_Spin', 'cast'],
    atk_e: ['Melee_2H_Attack_Stab', 'dodge'],
    atk_r: ['Melee_2H_Attack_Spinning', 'castLong'],
    atk_f: ['Melee_2H_Attack_Slice', 'throw'],
  },
  knight: {
    idle: ['Melee_2H_Idle', 'Idle_A', 'idle'],
    run: ['Running_A', 'run'],
    back: ['Walking_Backwards', 'run'],
    strafeL: ['Running_Strafe_Left', 'Running_A', 'run'],
    strafeR: ['Running_Strafe_Right', 'Running_A', 'run'],
    jump: ['Jump_Start', 'jump'],
    air: ['Jump_Idle', 'jump'],
    land: ['Jump_Land', 'idle'],
    dodge: ['Dodge_Forward', 'dodge'],
    hit: ['Hit_A', 'hit'],
    hitB: ['Hit_B', 'hitB'],
    ko: ['Death_A', 'death'],
    cheer: ['cheer'],
    atk_basic: ['Melee_2H_Attack_Chop', 'throw'],
    atk_basic_alt: ['Melee_2H_Attack_Slice', 'throw'],
    atk_q: ['Melee_2H_Attack_Spin', 'cast'],
    atk_e: ['Melee_2H_Attack_Stab', 'dodge'],
    atk_r: ['Melee_2H_Attack_Spinning', 'castLong'],
    atk_f: ['Melee_2H_Attack_Slice', 'throw'],
  },
  rogue_hooded: {
    idle: ['Melee_Unarmed_Idle', 'Idle_B', 'Idle_A', 'idle'],
    run: ['Running_B', 'Running_A', 'run'],
    back: ['Walking_Backwards', 'run'],
    strafeL: ['Running_Strafe_Left', 'Running_B', 'run'],
    strafeR: ['Running_Strafe_Right', 'Running_B', 'run'],
    jump: ['Jump_Start', 'jump'],
    air: ['Jump_Idle', 'jump'],
    land: ['Jump_Land', 'idle'],
    dodge: ['Dodge_Forward', 'dodge'],
    hit: ['Hit_B', 'Hit_A', 'hit'],
    hitB: ['Hit_A', 'hitB'],
    ko: ['Death_A', 'death'],
    cheer: ['cheer'],
    atk_basic: ['Melee_1H_Attack_Slice_Diagonal', 'throw'],
    atk_basic_alt: ['Melee_Dualwield_Attack_Chop', 'throw'],
    atk_q: ['Dodge_Forward', 'dodge'],
    atk_e: ['Melee_Dualwield_Attack_Slice', 'cast'],
    atk_r: ['Melee_Unarmed_Attack_Kick', 'castLong'],
    atk_f: ['Melee_Dualwield_Attack_Stab', 'throw'],
  },
  mage: {
    idle: ['Idle_B', 'Idle_A', 'idle'],
    run: ['Running_A', 'run'],
    back: ['Walking_Backwards', 'run'],
    strafeL: ['Running_Strafe_Left', 'Running_A', 'run'],
    strafeR: ['Running_Strafe_Right', 'Running_A', 'run'],
    jump: ['Jump_Start', 'jump'],
    air: ['Jump_Idle', 'jump'],
    land: ['Jump_Land', 'idle'],
    dodge: ['Dodge_Forward', 'dodge'],
    hit: ['Hit_A', 'hit'],
    hitB: ['Hit_B', 'hitB'],
    ko: ['Death_A', 'death'],
    cheer: ['cheer'],
    atk_basic: ['Ranged_Magic_Shoot', 'cast'],
    atk_basic_alt: ['Throw', 'cast'],
    atk_q: ['Ranged_Magic_Spellcasting', 'castLong'],
    atk_e: ['Ranged_Magic_Raise', 'raise'],
    atk_r: ['Ranged_Magic_Spellcasting_Long', 'castLong'],
    atk_f: ['Throw', 'throw'],
  },
};

const HERO_SPEC_BY_STYLE = {
  heroic: {
    rex: { url: '/assets/characters/rex.glb', height: 2.38, rim: 0xff8a65, yawOffset: 0, handR: [0.18, 1.12, 0.54], handL: [-0.05, 1.12, -0.54], kind: 'tripo' },
    nova: { url: '/assets/characters/nova.glb', height: 2.16, rim: 0x45d2ff, yawOffset: 0, handR: [0.16, 1.02, 0.42], handL: [-0.05, 1.02, -0.42], kind: 'tripo' },
  },
  kaykit: {
    rex: { url: '/assets/characters/barbarian.glb', kaykit: 'barbarian', height: 2.36, rim: 0xff8a65, yawOffset: Math.PI / 2, handR: [0.2, 1.1, 0.5], handL: [0.0, 1.1, -0.5], kind: 'kaykit' },
    nova: { url: '/assets/characters/rogue_hooded.glb', kaykit: 'rogue_hooded', height: 2.18, rim: 0x45d2ff, yawOffset: Math.PI / 2, handR: [0.18, 1.0, 0.42], handL: [0.0, 1.0, -0.42], kind: 'kaykit' },
    zen: { url: '/assets/characters/mage.glb', kaykit: 'mage', height: 2.24, rim: 0xb870ff, yawOffset: Math.PI / 2, handR: [0.18, 1.05, 0.46], handL: [0.0, 1.05, -0.46], kind: 'kaykit' },
  },
  kaykit_knight: {
    rex: { url: '/assets/characters/knight.glb', kaykit: 'knight', height: 2.38, rim: 0xffb347, yawOffset: Math.PI / 2, handR: [0.2, 1.1, 0.5], handL: [0.0, 1.1, -0.5], kind: 'kaykit' },
    nova: { url: '/assets/characters/rogue_hooded.glb', kaykit: 'rogue_hooded', height: 2.18, rim: 0x45d2ff, yawOffset: Math.PI / 2, handR: [0.18, 1.0, 0.42], handL: [0.0, 1.0, -0.42], kind: 'kaykit' },
    zen: { url: '/assets/characters/mage.glb', kaykit: 'mage', height: 2.24, rim: 0xb870ff, yawOffset: Math.PI / 2, handR: [0.18, 1.05, 0.46], handL: [0.0, 1.05, -0.46], kind: 'kaykit' },
  },
  procedural: {},
};

const loader = new GLTFLoader();
try { loader.setMeshoptDecoder(MeshoptDecoder); } catch { /* optional */ }

const gltfCache = new Map(); // url -> Promise<gltf|null>
let rigMediumPromise = null; // Promise<Map<clipName, AnimationClip>>

export function setModelStyle(style) {
  if (MODEL_STYLES.includes(style)) currentStyle = style;
  return currentStyle;
}

export function getModelStyle() {
  return currentStyle;
}

function getHeroSpec(heroId, style = currentStyle) {
  return (HERO_SPEC_BY_STYLE[style] || {})[heroId] || null;
}

function loadGltfUrl(url) {
  if (gltfCache.has(url)) return gltfCache.get(url);
  const p = new Promise((resolve) => {
    loader.load(
      url,
      (gltf) => resolve(gltf),
      undefined,
      (err) => {
        console.warn(`[glb] Could not load ${url}:`, err?.message || err);
        resolve(null);
      },
    );
  });
  gltfCache.set(url, p);
  return p;
}

export function loadRigMediumClips() {
  if (rigMediumPromise) return rigMediumPromise;
  rigMediumPromise = Promise.all(KAYKIT_PACK_URLS.map(loadGltfUrl)).then((results) => {
    const map = new Map();
    for (const gltf of results) {
      if (!gltf || !gltf.animations) continue;
      for (const clip of gltf.animations) {
        if (!map.has(clip.name)) map.set(clip.name, clip);
      }
    }
    return map;
  });
  return rigMediumPromise;
}

export async function preloadHeroGlb(heroId, style = currentStyle) {
  const spec = getHeroSpec(heroId, style);
  if (!spec) return null;
  if (spec.kind === 'kaykit') {
    const [gltf, sharedClips] = await Promise.all([loadGltfUrl(spec.url), loadRigMediumClips()]);
    if (!gltf) return null;
    return { gltf, spec, sharedClips, style };
  }
  const gltf = await loadGltfUrl(spec.url);
  if (!gltf) return null;
  return { gltf, spec, sharedClips: null, style };
}

function findBone(root, patterns) {
  let found = null;
  const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const want = patterns.map(norm);
  // Prefer exact normalized match first (e.g. 'handslotr' over 'handr')
  for (const w of want) {
    root.traverse((o) => {
      if (!found && norm(o.name) === w) found = o;
    });
    if (found) return found;
  }
  root.traverse((o) => {
    if (found) return;
    const n = norm(o.name);
    if (want.some((w) => n.includes(w))) found = o;
  });
  return found;
}

function enhanceMaterial(mat, shared, key) {
  const m = mat.clone();
  m.envMapIntensity = key.includes('mage') || key === 'zen' ? 1.2 : 1.02;
  if ('roughness' in m && m.roughnessMap) m.roughness = 1.0;
  if ('metalness' in m && key.includes('knight')) m.envMapIntensity = 1.45;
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
        outgoingLight += uRim * rimF * uRimStr * 0.6;
        outgoingLight = mix(outgoingLight, uFlashCol, uFlash);
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => `bb-glb-${key}`;
  return m;
}

function applyKaykitPropVisibility(rig, hasWeapon, mount) {
  if (!rig || !rig.kaykitProps) return;
  const { rightMeshes, leftMeshes, shown } = rig.kaykitProps;
  for (const m of rightMeshes) m.visible = shown.has(m.name) && !(hasWeapon && mount !== 'left');
  for (const m of leftMeshes) m.visible = shown.has(m.name) && !(hasWeapon && mount === 'left');
}

export function syncGlbWeaponProps(rig, hasWeapon, mount = 'right') {
  applyKaykitPropVisibility(rig, !!hasWeapon, mount);
}

/**
 * Instantiates a rig-compatible object from a preloaded bundle matching buildHero()'s interface.
 */
export function instantiateHeroGlb(heroId, bundle) {
  const gltf = bundle?.gltf || bundle;
  const spec = bundle?.spec || getHeroSpec(heroId, currentStyle) || HERO_SPEC_BY_STYLE.heroic.rex;
  const sharedClips = bundle?.sharedClips || null;
  const shared = makeShared(spec.rim);
  const mats = [];

  const root = new THREE.Group();
  const fall = new THREE.Group();
  const spin = new THREE.Group();
  const body = new THREE.Group();
  root.add(fall);
  fall.add(spin);
  spin.add(body);

  // Auto-rig unrigged realistic Tripo3D PBR meshes (rex.glb, nova.glb) into real 17-bone SkinnedMesh fighters!
  if (spec.kind === 'tripo') {
    const autoRig = buildAutoRiggedHumanoid(
      gltf.scene,
      heroId,
      spec.height,
      (mm) => {
        const next = enhanceMaterial(mm, shared, `tripo-${heroId}`);
        mats.push(next);
        return next;
      },
    );
    if (autoRig) {
      body.add(autoRig.model);
      return {
        root,
        fall,
        spin,
        body,
        shared,
        mats,
        heroId,
        isGlb: true,
        glbKind: 'tripo-rigged',
        autoRig,
        modelStyle: bundle?.style || currentStyle,
        spec,
        hasSkeletalAnims: false,
        mixer: null,
        actions: {},
        curAnim: null,
        arms: [
          { hand: autoRig.handL },
          { hand: autoRig.handR },
        ],
        legs: [],
        tails: [],
        coat: null,
        scale: spec.height / 1.82,
        phase: 0,
        jab: 1,
        koT: 0,
        ghost: false,
      };
    }
  }

  const model = SkeletonUtils.clone(gltf.scene);

  // Clean up stacked KayKit weapon props immediately so each fighter carries a crisp signature loadout
  let kaykitProps = null;
  const propCfg = spec.kaykit ? KAYKIT_DEFAULT_PROPS[spec.kaykit] : null;
  if (propCfg) {
    const shown = new Set(propCfg.show);
    const hidden = new Set(propCfg.hide);
    const rightSet = new Set(propCfg.rightProps);
    const leftSet = new Set(propCfg.leftProps);
    const rightMeshes = [];
    const leftMeshes = [];
    model.traverse((node) => {
      if (!node.name) return;
      if (hidden.has(node.name)) node.visible = false;
      else if (shown.has(node.name)) node.visible = true;
      if (rightSet.has(node.name)) rightMeshes.push(node);
      if (leftSet.has(node.name)) leftMeshes.push(node);
    });
    kaykitProps = { rightMeshes, leftMeshes, shown };
  }

  // Measure bounds after hiding redundant props so scale matches exact fighter height
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const normScale = spec.height / Math.max(size.y, 0.001);
  model.scale.setScalar(normScale);

  // Align feet strictly at y = 0, centered on X/Z, rotated so character faces +X
  const aligned = new THREE.Group();
  model.position.set(-center.x * normScale, -box.min.y * normScale, -center.z * normScale);
  aligned.add(model);
  aligned.rotation.y = spec.yawOffset;
  body.add(aligned);

  const matKey = spec.kaykit ? `kk-${spec.kaykit}` : `tripo-${heroId}`;
  model.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    node.frustumCulled = false; // prevent bounding-box pop-out during jumps/KO
    if (node.material) {
      if (Array.isArray(node.material)) {
        node.material = node.material.map((mm) => {
          const next = enhanceMaterial(mm, shared, matKey);
          mats.push(next);
          return next;
        });
      } else {
        const next = enhanceMaterial(node.material, shared, matKey);
        mats.push(next);
        node.material = next;
      }
    }
  });

  // Weapon mount sockets (real KayKit handslot bones when rigged; animated body-anchored sockets for unrigged Tripo)
  const leftHandBone = findBone(model, ['handslotl', 'lefthand', 'handl']);
  const rightHandBone = findBone(model, ['handslotr', 'righthand', 'handr']);
  let weaponSocketL = null;
  let weaponSocketR = null;
  let fallbackL = null;
  let fallbackR = null;

  if (leftHandBone) {
    // KayKit weapons point along +Y of handslot; Bro Brawl weapons build along -Y, so flip 180 deg on X.
    weaponSocketL = new THREE.Group();
    weaponSocketL.scale.setScalar(1 / Math.max(normScale, 0.01));
    weaponSocketL.rotation.set(Math.PI, 0, 0);
    leftHandBone.add(weaponSocketL);
  } else {
    fallbackL = new THREE.Group();
    fallbackL.position.set(...spec.handL);
    body.add(fallbackL);
  }
  if (rightHandBone) {
    weaponSocketR = new THREE.Group();
    weaponSocketR.scale.setScalar(1 / Math.max(normScale, 0.01));
    weaponSocketR.rotation.set(Math.PI, 0, 0);
    rightHandBone.add(weaponSocketR);
  } else {
    fallbackR = new THREE.Group();
    fallbackR.position.set(...spec.handR);
    body.add(fallbackR);
  }

  // Skeletal AnimationMixer (combines external Rig_Medium_*.glb clips with embedded GLB clips)
  let mixer = null;
  const actions = {};
  const embeddedMap = new Map();
  for (const c of gltf.animations || []) embeddedMap.set(c.name, c);

  const pickClip = (candidates) => {
    for (const name of candidates) {
      if (sharedClips && sharedClips.has(name)) return sharedClips.get(name);
      if (embeddedMap.has(name)) return embeddedMap.get(name);
    }
    return null;
  };

  if (spec.kaykit && (sharedClips?.size || embeddedMap.size)) {
    mixer = new THREE.AnimationMixer(model);
    const mapCfg = KAYKIT_ANIM_MAP[spec.kaykit] || KAYKIT_ANIM_MAP.barbarian;
    for (const [state, candidates] of Object.entries(mapCfg)) {
      const clip = pickClip(candidates);
      if (!clip) continue;
      const act = mixer.clipAction(clip);
      const isOneShot = state.startsWith('atk_') || state === 'hit' || state === 'hitB' || state === 'ko' || state === 'dodge' || state === 'jump' || state === 'land';
      if (isOneShot) {
        act.setLoop(THREE.LoopOnce, 1);
        act.clampWhenFinished = state === 'ko';
      }
      if (state.startsWith('atk_')) act.timeScale = spec.kaykit === 'rogue_hooded' ? 1.8 : 1.6;
      if (state === 'run' || state === 'strafeL' || state === 'strafeR') act.timeScale = spec.kaykit === 'rogue_hooded' ? 1.32 : 1.24;
      if (state === 'land') act.timeScale = 1.65;
      if (state === 'hit' || state === 'hitB') act.timeScale = 1.35;
      actions[state] = act;
    }
    // Start cleanly in idle pose immediately (no T-pose on frame 0)
    if (actions.idle) {
      actions.idle.play();
      mixer.update(0.016);
    }
  } else if (gltf.animations && gltf.animations.length > 0) {
    mixer = new THREE.AnimationMixer(model);
    for (const clip of gltf.animations) {
      const n = clip.name.toLowerCase();
      const key = n.includes('idle') ? 'idle'
        : n.includes('run') || n.includes('walk') ? 'run'
          : n.includes('jump') ? 'jump'
            : n.includes('attack') || n.includes('punch') || n.includes('slash') ? 'atk_basic'
              : n.includes('ko') || n.includes('death') || n.includes('die') ? 'ko'
                : null;
      if (key && !actions[key]) {
        const act = mixer.clipAction(clip);
        if (key === 'ko' || key === 'atk_basic' || key === 'jump') {
          act.setLoop(THREE.LoopOnce, 1);
          act.clampWhenFinished = key === 'ko';
        }
        actions[key] = act;
      }
    }
    if (actions.idle) {
      actions.idle.play();
      mixer.update(0.016);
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
    glbKind: spec.kind,
    kaykitName: spec.kaykit || null,
    kaykitProps,
    modelStyle: bundle?.style || currentStyle,
    spec,
    hasSkeletalAnims: !!mixer && Object.keys(actions).length > 0,
    mixer,
    actions,
    curAnim: actions.idle ? 'idle' : null,
    lastAtkKey: null,
    prevAttackT: 99,
    wasAir: false,
    landT: 0,
    arms: [
      { hand: weaponSocketL || fallbackL },
      { hand: weaponSocketR || fallbackR },
    ],
    fallbackHandL: fallbackL,
    fallbackHandR: fallbackR,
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

function playAnim(rig, want, fade = 0.14, forceRestart = false) {
  const next = rig.actions[want];
  if (!next) return false;
  if (want === rig.curAnim && !forceRestart) return true;
  const prev = rig.curAnim ? rig.actions[rig.curAnim] : null;
  next.reset().fadeIn(fade).play();
  if (prev && prev !== next) prev.fadeOut(fade);
  rig.curAnim = want;
  return true;
}

/**
 * Animates a GLB hero instance:
 * - KayKit rigged GLBs: full skeletal cross-faded combat animations from Rig_Medium_*.glb packs.
 * - Unrigged Tripo3D GLBs: expressive whole-body + weapon-socket combat motion.
 */
export function animateHeroGlb(rig, st) {
  const { dt, t } = st;

  if (rig.autoRig) {
    animateAutoRig(rig, st);
    return;
  }

  if (rig.hasSkeletalAnims && rig.mixer) {
    // Detect landing transition for crisp Jump_Land squash recovery
    if (rig.wasAir && !st.air) rig.landT = 0.22;
    rig.wasAir = !!st.air;
    if (rig.landT > 0) rig.landT = Math.max(0, rig.landT - dt);

    // Detect fresh attack trigger reliably even on 30 Hz network ticks
    const newAtk = !!st.attackKey && st.attackT < 0.45 && (st.attackT < rig.prevAttackT - 0.03 || st.attackKey !== rig.lastAtkKey);
    rig.prevAttackT = st.attackT;

    let want = 'idle';
    let fade = 0.12;
    let forceRestart = false;

    if (st.ko) {
      want = 'ko';
      fade = 0.1;
    } else if (st.cheer && rig.actions.cheer) {
      want = 'cheer';
      fade = 0.16;
    } else if (st.hitW > 0.25 && rig.actions.hit) {
      want = rig.jab ? 'hit' : (rig.actions.hitB ? 'hitB' : 'hit');
      fade = 0.05;
    } else if (st.attackKey && st.attackT < 0.52) {
      const atkState = st.attackKey === 'basic' && rig.jab && rig.actions.atk_basic_alt
        ? 'atk_basic_alt'
        : ('atk_' + st.attackKey);
      want = rig.actions[atkState] ? atkState : (rig.actions.atk_basic ? 'atk_basic' : 'idle');
      fade = 0.05;
      if (newAtk) forceRestart = true;
      rig.lastAtkKey = st.attackKey;
    } else if (st.air) {
      want = st.vy > 1.2 && rig.actions.jump ? 'jump' : (rig.actions.air ? 'air' : (rig.actions.jump ? 'jump' : 'idle'));
      fade = 0.09;
    } else if (rig.landT > 0 && st.speed < 2.2 && rig.actions.land) {
      want = 'land';
      fade = 0.06;
    } else if (st.speed > 0.55) {
      const side = st.side || 0;
      const absFwd = Math.abs(st.fwd || 0);
      const absSide = Math.abs(side);
      if (absSide > absFwd * 1.15 && absSide > 0.8) {
        want = side > 0 ? (rig.actions.strafeR ? 'strafeR' : 'run') : (rig.actions.strafeL ? 'strafeL' : 'run');
      } else {
        want = st.fwd < -0.45 && rig.actions.back ? 'back' : 'run';
      }
      fade = 0.1;
    }

    if (!rig.actions[want]) want = rig.actions.idle ? 'idle' : Object.keys(rig.actions)[0];
    if (want) playAnim(rig, want, fade, forceRestart);
    rig.mixer.update(dt);

    // Subtle secondary juice on the outer wrapper so hits & ultimates feel punchy
    rig.fall.rotation.z = st.hitW > 0 && !st.ko ? st.hitW * 0.12 : 0;
    rig.spin.rotation.y = 0;
    return;
  }

  // Whole-body + weapon-socket procedural combat motion for unrigged Tripo3D PBR meshes
  let targetY = Math.sin(t * 2.5 + (rig.heroId === 'nova' ? 1.2 : 0)) * 0.025;
  let targetTiltZ = -0.04;
  let targetTiltX = 0;
  let targetYaw = 0;
  let targetSy = 1 + Math.sin(t * 2.5) * 0.012;
  let targetSx = 1 - Math.sin(t * 2.5) * 0.006;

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

  if (st.air) {
    const up = st.vy > 0;
    targetTiltZ = up ? -0.16 : 0.12;
    targetSy = up ? 1.07 : 0.96;
    targetSx = up ? 0.96 : 1.03;
  }

  let attackSpin = 0;
  if (st.attackKey && st.attackT < 0.45) {
    const p = st.attackT / 0.45;
    const punch = Math.sin(p * Math.PI);
    targetTiltZ -= (p < 0.25 ? -0.25 : 0.34) * punch;
    targetYaw += (rig.jab ? -0.35 : 0.35) * punch;
    targetSy *= 1 - 0.05 * punch;
    targetSx *= 1 + 0.04 * punch;
    if (rig.heroId === 'nova' && st.attackKey === 'r') attackSpin = p * Math.PI * 4;
  }

  if (st.hitW > 0) {
    targetTiltZ += 0.38 * st.hitW + Math.sin(t * 60) * 0.08 * st.hitW;
    targetSy *= 1 - 0.06 * st.hitW;
    targetSx *= 1 + 0.05 * st.hitW;
  }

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

  const handR = rig.fallbackHandR;
  const handL = rig.fallbackHandL;
  if (handR || handL) {
    const baseSpec = rig.spec || HERO_SPEC_BY_STYLE.heroic.rex;
    let wRotZ = 0.72 + Math.sin(t * 2.5) * 0.05;
    let wRotX = -0.14;
    let wPosX = 0;
    let wPosY = Math.sin(t * 2.5) * 0.02;
    let lRotZ = 0.45 + Math.sin(t * 2.5 + 1.0) * 0.04;
    const lRotX = 0.12;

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
      handR.position.set(baseSpec.handR[0] + wPosX, baseSpec.handR[1] + wPosY, baseSpec.handR[2]);
    }
    if (handL) {
      handL.rotation.set(lRotX, 0, lRotZ);
    }
  }
}
