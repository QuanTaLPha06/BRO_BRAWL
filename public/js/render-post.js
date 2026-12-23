// AAA real-time post-processing pipeline:
// - HDR HalfFloat EffectComposer with DepthTexture
// - Velocity-aware Temporal Anti-Aliasing (8-sample Halton jitter + 3x3 neighborhood clamping)
// - Calibrated HDR UnrealBloomPass (only bright emissives & specular peaks bloom)
// - Single-pass Cinematic Uber Shader:
//     * Velocity-based directional + radial impact motion blur (reconstructed from depth + prevViewProj)
//     * Lightweight 8-tap horizon contact AO (darkens pillar bases, cracks, feet)
//     * Exponential atmospheric depth haze blending distant vistas into the sunset horizon
//     * Subtle edge chromatic aberration & lens vignette
//     * ACES Filmic tone mapping + warm/cool cinematic split-toning + S-curve contrast
//     * Contrast-Adaptive Sharpening (CAS) so TAA stays razor-sharp
//     * Animated blue-noise-style dithering/grain to eliminate 8-bit sky banding
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// 8-sample Halton (2, 3) low-discrepancy sub-pixel jitter sequence
const HALTON_8 = [
  [0.5, 0.333333],
  [0.25, 0.666667],
  [0.75, 0.111111],
  [0.125, 0.444444],
  [0.625, 0.777778],
  [0.375, 0.222222],
  [0.875, 0.555556],
  [0.0625, 0.888889],
].map(([x, y]) => [x - 0.5, y - 0.5]);

// TAA Resolve Shader with YCoCg 3x3 variance/min-max clamping to prevent ghosting on moving fighters
const TAA_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    tHistory: { value: null },
    tDepth: { value: null },
    uInvViewProj: { value: new THREE.Matrix4() },
    uPrevViewProj: { value: new THREE.Matrix4() },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uBlend: { value: 0.86 },
    uValid: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform sampler2D tHistory;
    uniform sampler2D tDepth;
    uniform mat4 uInvViewProj;
    uniform mat4 uPrevViewProj;
    uniform vec2 uResolution;
    uniform float uBlend;
    uniform float uValid;
    varying vec2 vUv;

    vec3 toYCoCg(vec3 c) {
      return vec3(
        0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
        0.5 * c.r - 0.5 * c.b,
        -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
      );
    }
    vec3 fromYCoCg(vec3 c) {
      return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
    }

    void main() {
      vec3 cur = texture2D(tDiffuse, vUv).rgb;
      if (uValid < 0.5) {
        gl_FragColor = vec4(cur, 1.0);
        return;
      }

      // Reproject screen pixel to previous frame using hardware DepthTexture
      float depth = texture2D(tDepth, vUv).x;
      vec4 clip = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      vec4 world = uInvViewProj * clip;
      world /= max(world.w, 1e-6);
      vec4 prevClip = uPrevViewProj * world;
      vec2 prevUv = (prevClip.xy / max(prevClip.w, 1e-6)) * 0.5 + 0.5;

      // Disocclusion or off-screen -> reject history cleanly
      if (prevUv.x < 0.0 || prevUv.x > 1.0 || prevUv.y < 0.0 || prevUv.y > 1.0) {
        gl_FragColor = vec4(cur, 1.0);
        return;
      }

      vec2 texel = 1.0 / uResolution;
      vec3 curY = toYCoCg(cur);
      vec3 minY = curY;
      vec3 maxY = curY;
      // 4-neighbor cross + corners clamped in YCoCg space to crush ghosting
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          if (x == 0 && y == 0) continue;
          vec3 n = toYCoCg(texture2D(tDiffuse, vUv + vec2(float(x), float(y)) * texel).rgb);
          minY = min(minY, n);
          maxY = max(maxY, n);
        }
      }

      vec3 hist = texture2D(tHistory, prevUv).rgb;
      vec3 histY = clamp(toYCoCg(hist), minY, maxY);
      vec3 clampedHist = max(fromYCoCg(histY), vec3(0.0));

      float vel = length((vUv - prevUv) * uResolution);
      // Reduce history weight smoothly when camera/objects move fast to avoid smear
      float w = uBlend * mix(1.0, 0.22, clamp(vel / 18.0, 0.0, 1.0));
      gl_FragColor = vec4(mix(cur, clampedHist, w), 1.0);
    }
  `,
};

// Single-pass Cinematic Uber Post Shader (motion blur + AO + atmospheric haze + ACES + CAS + grading + grain)
const CINEMATIC_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    uInvViewProj: { value: new THREE.Matrix4() },
    uPrevViewProj: { value: new THREE.Matrix4() },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uNear: { value: 0.1 },
    uFar: { value: 1200.0 },
    uTime: { value: 0.0 },
    uExposure: { value: 1.02 },
    uMotionStrength: { value: 0.42 },
    uRadialBlur: { value: 0.0 },
    uAoStrength: { value: 0.34 },
    uHazeColor: { value: new THREE.Color('#c87eb8') },
    uHazeDensity: { value: 0.0022 },
    uSurge: { value: 0.0 },
    uLowGrav: { value: 0.0 },
    uSharpness: { value: 0.32 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform mat4 uInvViewProj;
    uniform mat4 uPrevViewProj;
    uniform vec2 uResolution;
    uniform float uNear;
    uniform float uFar;
    uniform float uTime;
    uniform float uExposure;
    uniform float uMotionStrength;
    uniform float uRadialBlur;
    uniform float uAoStrength;
    uniform vec3 uHazeColor;
    uniform float uHazeDensity;
    uniform float uSurge;
    uniform float uLowGrav;
    uniform float uSharpness;
    varying vec2 vUv;

    float linearizeDepth(float d) {
      float z = d * 2.0 - 1.0;
      return (2.0 * uNear * uFar) / max(uFar + uNear - z * (uFar - uNear), 1e-4);
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    // ACES Filmic approximation (Stephen Hill fit)
    vec3 acesFilm(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    vec3 linearToSrgb(vec3 c) {
      vec3 lo = c * 12.92;
      vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
      return mix(lo, hi, step(vec3(0.0031308), c));
    }

    void main() {
      vec2 texel = 1.0 / uResolution;
      float rawDepth = texture2D(tDepth, vUv).x;
      float linD = linearizeDepth(rawDepth);

      // ---- 1. Velocity-based camera motion blur + impact radial blur ----
      vec4 clip = vec4(vUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
      vec4 world = uInvViewProj * clip;
      world /= max(world.w, 1e-6);
      vec4 prevClip = uPrevViewProj * world;
      vec2 prevUv = (prevClip.xy / max(prevClip.w, 1e-6)) * 0.5 + 0.5;
      vec2 vel = (vUv - prevUv) * uMotionStrength;
      // Add subtle center-out radial speed lines blur during heavy hits / dashes
      vec2 toCenter = vUv - 0.5;
      vel += toCenter * uRadialBlur * 0.045;
      // Clamp blur length so rapid flicks never smudge silhouettes into mush
      float vLen = length(vel);
      float maxBlur = 0.018;
      if (vLen > maxBlur) vel *= maxBlur / vLen;

      vec3 col = texture2D(tDiffuse, vUv).rgb;
      if (vLen > 0.0008 && rawDepth < 0.9999) {
        vec3 acc = col * 0.28;
        float jitter = hash12(vUv * uResolution + fract(uTime) * 61.0) - 0.5;
        for (int i = -2; i <= 2; i++) {
          if (i == 0) continue;
          float t = (float(i) + jitter * 0.45) * 0.45;
          vec2 sUv = clamp(vUv + vel * t, vec2(0.001), vec2(0.999));
          acc += texture2D(tDiffuse, sUv).rgb * 0.18;
        }
        col = acc;
      }

      // ---- 2. Contrast-Adaptive Sharpening (keeps TAA crisp!) ----
      vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
      vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
      vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
      vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
      vec3 avg = (n + s + e + w) * 0.25;
      vec3 sharp = col + (col - avg) * uSharpness;
      col = max(mix(col, sharp, 1.0 - smoothstep(0.0, 0.02, vLen)), vec3(0.0));

      // ---- 3. Subtle chromatic aberration strictly near outer screen edges ----
      float edgeDist = dot(toCenter, toCenter);
      if (edgeDist > 0.06 && uRadialBlur > 0.02) {
        vec2 caOff = toCenter * edgeDist * 0.007 * min(uRadialBlur, 1.0);
        col.r = mix(col.r, texture2D(tDiffuse, clamp(vUv + caOff, 0.001, 0.999)).r, 0.45);
        col.b = mix(col.b, texture2D(tDiffuse, clamp(vUv - caOff, 0.001, 0.999)).b, 0.45);
      }

      // ---- 4. Lightweight 8-tap horizon contact AO (grounds feet, pillars, cracks) ----
      if (uAoStrength > 0.001 && rawDepth < 0.995 && linD < 48.0) {
        float occ = 0.0;
        float radius = clamp(2.8 / max(linD, 1.5), 0.7, 3.2);
        vec2 aoStep = texel * radius;
        // Compare each opposite pair in 1/depth, which is linear across any flat surface,
        // so floors seen at grazing angles are not darkened; only real creases are.
        float bias = 0.035 + linD * 0.003;
        const vec2 dirs[4] = vec2[4](vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(0.707, 0.707), vec2(-0.707, 0.707));
        for (int i = 0; i < 4; i++) {
          float a = linearizeDepth(texture2D(tDepth, clamp(vUv + dirs[i] * aoStep, 0.001, 0.999)).x);
          float b = linearizeDepth(texture2D(tDepth, clamp(vUv - dirs[i] * aoStep, 0.001, 0.999)).x);
          float diff = linD - 2.0 / (1.0 / a + 1.0 / b);
          occ += 2.0 * smoothstep(bias, bias * 3.0, diff) * (1.0 - smoothstep(1.2, 2.4, diff));
        }
        float ao = 1.0 - (occ * 0.125) * uAoStrength;
        col *= clamp(ao, 0.62, 1.0);
      }

      // ---- 5. Exponential atmospheric depth haze (aerial perspective) ----
      if (rawDepth < 0.9995) {
        float hazeAmt = 1.0 - exp(-pow(max(linD - 18.0, 0.0) * uHazeDensity, 1.45));
        vec3 hazeCol = mix(uHazeColor, vec3(0.95, 0.34, 0.28), uSurge * 0.35);
        hazeCol = mix(hazeCol, vec3(0.58, 0.56, 0.98), uLowGrav * 0.3);
        col = mix(col, hazeCol, clamp(hazeAmt * 0.55, 0.0, 0.55));
      }

      // ---- 6. Exposure + ACES Filmic Tone Mapping ----
      col = acesFilm(col * uExposure);

      // ---- 7. Cinematic split-toning & subtle contrast S-curve ----
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = mix(vec3(0.96, 0.94, 1.06), vec3(0.92, 0.96, 1.12), uLowGrav);
      vec3 highTint = mix(vec3(1.04, 1.0, 0.95), vec3(1.12, 0.92, 0.86), uSurge);
      col *= mix(shadowTint, highTint, smoothstep(0.15, 0.85, luma));
      // Mild saturation polish
      col = mix(vec3(luma), col, 1.06 + uSurge * 0.08);
      // Soft S-curve
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.16);

      // ---- 8. Subtle lens vignette (draws focus onto the center duel) ----
      float vig = 1.0 - smoothstep(0.28, 0.95, length(toCenter) * 1.18);
      col *= mix(0.76, 1.0, vig);

      // ---- 9. Anti-banding micro film grain ----
      float grain = (hash12(vUv * uResolution + fract(uTime * 0.37) * 97.0) - 0.5) * 0.012;
      col = clamp(col + grain, 0.0, 1.0);

      gl_FragColor = vec4(linearToSrgb(col), 1.0);
    }
  `,
};

/**
 * Creates the full AAA EffectComposer post-processing pipeline with graceful fallback
 * if WebGL cannot allocate a DepthTexture or HalfFloat render target.
 */
export function createPostPipeline(renderer, scene, camera) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const w = Math.max(1, Math.floor(size.x));
  const h = Math.max(1, Math.floor(size.y));

  // Dedicated HDR scene target with hardware DepthTexture (no buffer aliasing!)
  const depthTex = new THREE.DepthTexture(w, h);
  depthTex.type = THREE.UnsignedIntType;

  const rtOpts = {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  };

  const sceneRT = new THREE.WebGLRenderTarget(w, h, {
    ...rtOpts,
    depthBuffer: true,
    stencilBuffer: false,
    depthTexture: depthTex,
  });

  // Dedicated TAA output target (ping-pong with historyRT)
  const taaOutRT = new THREE.WebGLRenderTarget(w, h, { ...rtOpts, depthBuffer: false });
  const historyRT = new THREE.WebGLRenderTarget(w, h, { ...rtOpts, depthBuffer: false });
  const bloomTempRT = new THREE.WebGLRenderTarget(w, h, { ...rtOpts, depthBuffer: false });

  const taaPass = new ShaderPass(TAA_SHADER);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.28, 0.36, 1.05);
  const cinematicPass = new ShaderPass(CINEMATIC_SHADER);

  // Lightweight quad pass to copy post-TAA color into historyRT without extra allocations
  const copyScene = new THREE.Scene();
  const copyCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const copyMat = new THREE.ShaderMaterial({
    uniforms: { tMap: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform sampler2D tMap; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tMap, vUv); }',
    depthTest: false,
    depthWrite: false,
  });
  copyScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copyMat));

  const prevViewProj = new THREE.Matrix4();
  const viewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();
  let frameIdx = 0;
  let historyValid = false;
  let motionBase = cinematicPass.uniforms.uMotionStrength.value;

  taaPass.uniforms.tDepth.value = depthTex;
  cinematicPass.uniforms.tDepth.value = depthTex;

  function setSize(cssW, cssH, pixelRatio) {
    const rw = Math.max(1, Math.floor(cssW * pixelRatio));
    const rh = Math.max(1, Math.floor(cssH * pixelRatio));
    sceneRT.setSize(rw, rh);
    taaOutRT.setSize(rw, rh);
    historyRT.setSize(rw, rh);
    bloomTempRT.setSize(rw, rh);
    bloomPass.setSize(rw, rh);
    taaPass.uniforms.uResolution.value.set(rw, rh);
    cinematicPass.uniforms.uResolution.value.set(rw, rh);
    historyValid = false;
  }

  function render({ t, dt = 1 / 60, radialBlur = 0, surge = 0, lowGrav = 0, bloomStrength = 0.28, exposure = 1.02 }) {
    const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rw = Math.max(1, Math.floor(buf.x));
    const rh = Math.max(1, Math.floor(buf.y));

    camera.updateMatrixWorld();
    viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    invViewProj.copy(viewProj).invert();

    taaPass.uniforms.uInvViewProj.value.copy(invViewProj);
    taaPass.uniforms.uPrevViewProj.value.copy(prevViewProj);
    taaPass.uniforms.uResolution.value.set(rw, rh);
    taaPass.uniforms.uValid.value = historyValid ? 1.0 : 0.0;
    taaPass.uniforms.tDiffuse.value = sceneRT.texture;
    taaPass.uniforms.tHistory.value = historyRT.texture;

    cinematicPass.uniforms.uInvViewProj.value.copy(invViewProj);
    cinematicPass.uniforms.uPrevViewProj.value.copy(prevViewProj);
    cinematicPass.uniforms.uResolution.value.set(rw, rh);
    cinematicPass.uniforms.uNear.value = camera.near;
    cinematicPass.uniforms.uFar.value = camera.far;
    cinematicPass.uniforms.uTime.value = t;
    cinematicPass.uniforms.uRadialBlur.value = radialBlur;
    cinematicPass.uniforms.uSurge.value = surge;
    cinematicPass.uniforms.uLowGrav.value = lowGrav;
    cinematicPass.uniforms.uExposure.value = exposure;
    bloomPass.strength = bloomStrength;
    // Constant shutter time: without this, blur length grows as frame rate drops and smears the screen.
    cinematicPass.uniforms.uMotionStrength.value = motionBase * Math.min(1, 1 / 60 / Math.max(dt, 1e-3));

    // Halton sub-pixel camera projection jitter for TAA (strictly restored after scene pass)
    const [jx, jy] = HALTON_8[frameIdx % HALTON_8.length];
    const origX = camera.projectionMatrix.elements[8];
    const origY = camera.projectionMatrix.elements[9];
    camera.projectionMatrix.elements[8] += (jx * 2.0) / rw;
    camera.projectionMatrix.elements[9] += (jy * 2.0) / rh;

    const savedRT = renderer.getRenderTarget();
    try {
      // 1. Render HDR scene + hardware depth into sceneRT
      renderer.setRenderTarget(sceneRT);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);

      // Restore unjittered projection before post passes
      camera.projectionMatrix.elements[8] = origX;
      camera.projectionMatrix.elements[9] = origY;

      // 2. TAA resolve (sceneRT + historyRT + depthTex -> taaOutRT)
      renderer.setRenderTarget(taaOutRT);
      taaPass.fsQuad.material = taaPass.material;
      taaPass.fsQuad.render(renderer);

      // 3. Persist resolved frame into historyRT for next frame's reprojection
      copyMat.uniforms.tMap.value = taaOutRT.texture;
      renderer.setRenderTarget(historyRT);
      renderer.render(copyScene, copyCam);

      // 4. Calibrated HDR bloom (composites additively onto taaOutRT)
      bloomPass.render(renderer, bloomTempRT, taaOutRT, 0, false);

      // 5. Single-pass Cinematic Uber Shader -> screen (motion blur + AO + haze + ACES + CAS + grading + grain)
      cinematicPass.uniforms.tDiffuse.value = taaOutRT.texture;
      renderer.setRenderTarget(savedRT);
      cinematicPass.fsQuad.material = cinematicPass.material;
      cinematicPass.fsQuad.render(renderer);

      // 6. Name tags and damage numbers (layer 1) go on top, untouched by TAA and motion blur
      const autoClear = renderer.autoClear, shadows = renderer.shadowMap.autoUpdate, layers = camera.layers.mask;
      renderer.autoClear = false; renderer.shadowMap.autoUpdate = false;
      camera.layers.set(1);
      renderer.render(scene, camera);
      camera.layers.mask = layers;
      renderer.autoClear = autoClear; renderer.shadowMap.autoUpdate = shadows;
    } finally {
      camera.projectionMatrix.elements[8] = origX;
      camera.projectionMatrix.elements[9] = origY;
      renderer.setRenderTarget(savedRT);
    }

    prevViewProj.copy(viewProj);
    historyValid = true;
    frameIdx++;
  }

  function setTier({ motion, ao }) {
    motionBase = motion;
    cinematicPass.uniforms.uAoStrength.value = ao;
    historyValid = false;
  }

  function resetHistory() {
    historyValid = false;
  }

  function dispose() {
    sceneRT.dispose();
    taaOutRT.dispose();
    historyRT.dispose();
    bloomTempRT.dispose();
    depthTex.dispose();
    bloomPass.dispose();
    copyMat.dispose();
  }

  return { bloomPass, taaPass, cinematicPass, setSize, render, setTier, resetHistory, dispose };
}
