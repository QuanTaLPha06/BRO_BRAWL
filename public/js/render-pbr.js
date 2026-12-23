// Procedural HDRI Environment (IBL) + Tangent-Space PBR Normal/Roughness Map Generators + Dynamic CubeCamera Probe.
// Zero external asset downloads, linear color space for data maps, clean WebGL2 + SwiftShader compatibility.
import * as THREE from 'three';

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Generates a real floating-point equirectangular HDRI matching Skyforge Stadium's twilight sky:
 * - Deep indigo-violet zenith
 * - Warm magenta/peach sunset horizon band
 * - Intense HDR golden sun disc (radiance > 9.0) for crisp specular highlights
 * - Glowing cyan floor rune bounce from below + subtle warm orange torch accents
 */
export function buildHDRIEnvironment(renderer, sunDir = new THREE.Vector3(-0.45, 0.14, -1).normalize()) {
  const W = 256, H = 128;
  const data = new Float32Array(W * H * 4);
  const sd = sunDir.clone().normalize();
  const dir = new THREE.Vector3();

  // Warm side torch directions in the horizontal plane
  const torches = [
    new THREE.Vector3( 0.85, -0.05, -0.5).normalize(),
    new THREE.Vector3(-0.85, -0.05, -0.5).normalize(),
    new THREE.Vector3( 0.72, -0.05,  0.68).normalize(),
    new THREE.Vector3(-0.72, -0.05,  0.68).normalize(),
  ];

  // Linear RGB palette values matching Skyforge Stadium
  const topR = 0.03, topG = 0.025, topB = 0.16;
  const midR = 0.18, midG = 0.09,  midB = 0.44;
  const horR = 0.92, horG = 0.36,  horB = 0.54;
  const bounceR = 0.04, bounceG = 0.18, bounceB = 0.30; // cool cyan arena rune bounce

  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const theta = (1 - v) * Math.PI; // 0 = zenith (+y), pi = nadir (-y)
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const phi = u * Math.PI * 2;
      dir.set(sinT * Math.cos(phi), cosT, sinT * Math.sin(phi));

      let r, g, b;
      if (cosT >= 0) {
        const m = smoothstep(0.0, 0.34, cosT);
        const t = smoothstep(0.32, 0.94, cosT);
        r = horR + (midR - horR) * m;
        g = horG + (midG - horG) * m;
        b = horB + (midB - horB) * m;
        r = r + (topR - r) * t;
        g = g + (topG - g) * t;
        b = b + (topB - b) * t;
      } else {
        const down = smoothstep(0.0, -0.55, cosT);
        r = horR * 0.42 * (1 - down) + bounceR * down;
        g = horG * 0.36 * (1 - down) + bounceG * down;
        b = horB * 0.48 * (1 - down) + bounceB * down;
        // Central rune glow directly beneath arena
        const rune = Math.pow(Math.max(0, -cosT), 4.0);
        r += rune * 0.18;
        g += rune * 0.72;
        b += rune * 1.15;
      }

      // Intense HDR sun disc + wide atmospheric solar corona
      const sDot = Math.max(0, dir.dot(sd));
      const corona = Math.pow(sDot, 8.0) * 1.6;
      const disc = Math.pow(sDot, 96.0) * 9.5;
      const sunHalo = corona + disc;
      r += sunHalo * 1.25;
      g += sunHalo * 0.84;
      b += sunHalo * 0.52;

      // Subtle warm key light lobe from upper front-right (mirrors main directional sun fill)
      const keyDot = Math.max(0, dir.x * 0.42 + dir.y * 0.72 + dir.z * 0.55);
      const keyLobe = Math.pow(keyDot, 12.0) * 2.2;
      r += keyLobe * 1.05;
      g += keyLobe * 0.9;
      b += keyLobe * 0.78;

      // Warm torch accent reflections around the stadium rim
      for (const td of torches) {
        const tDot = Math.max(0, dir.dot(td));
        const flame = Math.pow(tDot, 48.0) * 2.6;
        r += flame * 1.2;
        g += flame * 0.52;
        b += flame * 0.16;
      }

      const idx = (y * W + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1.0;
    }
  }

  const equirect = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.LinearSRGBColorSpace;
  equirect.magFilter = THREE.LinearFilter;
  equirect.minFilter = THREE.LinearFilter;
  equirect.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();
  return envRT;
}

/**
 * Generates a real Sobel tangent-space NormalMap texture from a grayscale height canvas.
 */
export function heightToNormalTex(heightCanvas, strength = 2.0, repeatX = 1, repeatY = 1) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d', { willReadFrequently: true });
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d');
  const out = outCtx.createImageData(w, h);
  const dst = out.data;

  const sample = (x, y) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 3x3 Sobel filter for crisp, artifact-free tangent normals
      const tl = sample(x - 1, y - 1);
      const t  = sample(x,     y - 1);
      const tr = sample(x + 1, y - 1);
      const l  = sample(x - 1, y);
      const r  = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b  = sample(x,     y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen; ny *= invLen; nz *= invLen;

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(out, 0, 0);

  const tex = new THREE.CanvasTexture(outCanvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeCanvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d', { willReadFrequently: true }), w, h);
  return c;
}

function linearTexFromCanvas(canvas, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates paired PBR normalMap + roughnessMap for woven fabric (hoodies, joggers, coats).
 */
export function makePBRFabricMaps(repeatX = 3, repeatY = 3) {
  const S = 128;
  const hC = makeCanvas(S, S, (g) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 4) {
      for (let x = 0; x < S; x += 4) {
        const warp = ((x + y) / 4) % 2 === 0;
        g.fillStyle = warp ? '#b4b4b4' : '#585858';
        g.fillRect(x, y, 3, 2);
        g.fillStyle = warp ? '#5c5c5c' : '#aaaaaa';
        g.fillRect(x, y + 2, 3, 2);
      }
    }
  });
  const rC = makeCanvas(S, S, (g) => {
    g.fillStyle = '#d6d6d6'; g.fillRect(0, 0, S, S); // ~0.84 base fabric roughness
    for (let y = 0; y < S; y += 4) {
      for (let x = 0; x < S; x += 4) {
        const sheen = ((x + y) / 4) % 2 === 0;
        g.fillStyle = sheen ? '#c2c2c2' : '#ececec';
        g.fillRect(x, y, 2, 2);
      }
    }
  });
  return {
    normalMap: heightToNormalTex(hC, 1.35, repeatX, repeatY),
    roughnessMap: linearTexFromCanvas(rC, repeatX, repeatY),
  };
}

/**
 * Generates paired PBR normalMap + roughnessMap for pebbled leather (gloves, belts, sneakers).
 */
export function makePBRLeatherMaps(repeatX = 2, repeatY = 2) {
  const S = 128;
  let seed = 1337;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const hC = makeCanvas(S, S, (g) => {
    g.fillStyle = '#707070'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 650; i++) {
      const v = 100 + Math.floor(rnd() * 115);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.beginPath();
      g.arc(rnd() * S, rnd() * S, 1.1 + rnd() * 2.5, 0, Math.PI * 2);
      g.fill();
    }
  });
  const rC = makeCanvas(S, S, (g) => {
    g.fillStyle = '#686868'; g.fillRect(0, 0, S, S); // ~0.40 semi-gloss leather
    for (let i = 0; i < 380; i++) {
      const v = 72 + Math.floor(rnd() * 88);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.beginPath();
      g.arc(rnd() * S, rnd() * S, 1.5 + rnd() * 4.0, 0, Math.PI * 2);
      g.fill();
    }
  });
  return {
    normalMap: heightToNormalTex(hC, 1.55, repeatX, repeatY),
    roughnessMap: linearTexFromCanvas(rC, repeatX, repeatY),
  };
}

/**
 * Generates paired PBR normalMap + roughnessMap for brushed metal (blades, armor, gold trim).
 */
export function makePBRBrushedMetalMaps(repeatX = 2, repeatY = 2) {
  const S = 128;
  let seed = 4242;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const hC = makeCanvas(S, S, (g) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y++) {
      const v = 122 + Math.floor(rnd() * 12);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(0, y, S, 1);
    }
  });
  const rC = makeCanvas(S, S, (g) => {
    g.fillStyle = '#404040'; g.fillRect(0, 0, S, S); // ~0.25 brushed metal
    for (let y = 0; y < S; y++) {
      const v = 60 + Math.floor(rnd() * 20);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(0, y, S, 1);
    }
  });
  return {
    normalMap: heightToNormalTex(hC, 0.9, repeatX, repeatY),
    roughnessMap: linearTexFromCanvas(rC, repeatX, repeatY),
  };
}

/**
 * Builds tangent-space normalMap + roughnessMap for the carved stone walls & brick pillars.
 */
export function makePBRBrickMaps(brickCanvas) {
  const normalMap = heightToNormalTex(brickCanvas, 2.4, 1, 1);
  const w = brickCanvas.width, h = brickCanvas.height;
  const src = brickCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const rC = makeCanvas(w, h, (g) => {
    const out = g.createImageData(w, h);
    for (let i = 0; i < src.length; i += 4) {
      const lum = (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255;
      // Mortar crevices = rough (0.95); raised stone faces = slightly burnished (0.68-0.82)
      const r = Math.round(clamp(0.96 - lum * 0.36, 0.58, 0.96) * 255);
      out.data[i] = out.data[i + 1] = out.data[i + 2] = r;
      out.data[i + 3] = 255;
    }
    g.putImageData(out, 0, 0);
  });
  return {
    normalMap,
    roughnessMap: linearTexFromCanvas(rC, 1, 1),
  };
}

/**
 * Dynamic scene-captured reflection probe (CubeCamera) placed above the central rune ring.
 * Captures the actual Skyforge towers, banners, sky, torches & clouds so reflections match the scene.
 */
export function createArenaReflectionProbe(renderer, scene, y = 2.0) {
  const cubeRT = new THREE.WebGLCubeRenderTarget(128, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cubeCam = new THREE.CubeCamera(0.4, 600, cubeRT);
  cubeCam.position.set(0, y, 0);

  let pmremRT = null;
  const pmrem = new THREE.PMREMGenerator(renderer);
  function capture(hideObjects = []) {
    const savedVis = hideObjects.map((o) => o && o.visible);
    hideObjects.forEach((o) => { if (o) o.visible = false; });
    try {
      cubeCam.update(renderer, scene);
      pmremRT = pmrem.fromCubemap(cubeRT.texture, pmremRT);
      return pmremRT.texture;
    } finally {
      hideObjects.forEach((o, i) => { if (o) o.visible = savedVis[i]; });
    }
  }

  function dispose() {
    cubeRT.dispose();
    pmrem.dispose();
    if (pmremRT) pmremRT.dispose();
  }

  return { capture, getTexture: () => pmremRT?.texture || null, dispose };
}
