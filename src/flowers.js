import * as THREE from 'three';
import { heartPoint, mulberry32 } from './prng.js';
import { createPetalVeinTexture } from './textures.js';

/**
 * Self-contained non-indexed geometry merger expecting position, normal, uv, aMask.
 */
function mergeFlowerParts(parts) {
  let totalVerts = 0;
  for (const p of parts) totalVerts += p.positions.length / 3;

  const pos = new Float32Array(totalVerts * 3);
  const nrm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const mask = new Float32Array(totalVerts * 3);

  let vo = 0;
  for (const p of parts) {
    const count = p.positions.length / 3;
    pos.set(p.positions, vo * 3);
    nrm.set(p.normals, vo * 3);
    uv.set(p.uvs, vo * 2);
    mask.set(p.masks, vo * 3);
    vo += count;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aMask', new THREE.BufferAttribute(mask, 3));
  // Preserve silky-smooth analytic normals computed on the structured grid! (Do NOT call flat computeVertexNormals.)
  return geo;
}

/**
 * Generate a single curved 3D sculpted petal patch (non-indexed triangles).
 * Petal grows from local origin along +Z, curved upward/cupped in Y, widened across X.
 */
function buildSculptedPetal({
  length = 0.5,
  width = 0.22,
  segL = 5,
  segW = 3,
  cupY = 0.08,
  archY = 0.10,
  tipDroop = 0.0,
  tipSharp = 0.7,
  baseWidth = 0.25,
  ruffle = 0.0,
  azimuth = 0,
  elevation = 0.18,
  radiusOffset = 0.04,
  yOffset = 0.0,
  twist = 0.0,
  petalMaskX = 1.0,
}) {
  const cols = segW + 1;
  const rows = segL + 1;
  const grid = new Array(rows * cols);
  const gridUV = new Array(rows * cols);
  const gridMask = new Array(rows * cols);

  const ca = Math.cos(azimuth);
  const sa = Math.sin(azimuth);
  const ce = Math.cos(elevation);
  const se = Math.sin(elevation);

  for (let r = 0; r < rows; r++) {
    const v = r / segL; // 0 base -> 1 tip
    // Natural botanical petal width profile
    const wProfile =
      v < 0.001
        ? baseWidth
        : Math.pow(Math.sin(Math.min(v, 0.999) * Math.PI), tipSharp) * (1.0 - v * 0.12) +
          baseWidth * Math.pow(1.0 - v, 2.2);

    const zBase = v * length;
    const arch = Math.sin(v * Math.PI * 0.85) * archY - Math.pow(v, 2.6) * tipDroop;

    for (let c = 0; c < cols; c++) {
      const u = c / segW; // 0 left -> 1 right
      const s = u * 2.0 - 1.0; // -1..1
      const xLocal = s * width * 0.5 * wProfile;
      // Cupping bends edges upward in Y
      const cup = (s * s) * cupY * Math.sin(v * Math.PI * 0.9);
      const rfl = ruffle * Math.sin(u * Math.PI * 3.0) * v * v;
      const yLocal = arch + cup + rfl;

      // Apply slight twist
      const tw = twist * v;
      const ctw = Math.cos(tw);
      const stw = Math.sin(tw);
      const xt = xLocal * ctw - yLocal * stw;
      const yt = xLocal * stw + yLocal * ctw;

      // Pitch up by elevation angle
      const zp = zBase * ce - yt * se + radiusOffset;
      const yp = zBase * se + yt * ce + yOffset;
      const xp = xt;

      // Rotate around Y by azimuth
      const wx = xp * ca + zp * sa;
      const wz = -xp * sa + zp * ca;

      const idx = r * cols + c;
      grid[idx] = [wx, yp, wz];
      gridUV[idx] = [u, v];
      gridMask[idx] = [petalMaskX, v, Math.abs(s)];
    }
  }

  const triCount = segL * segW * 2;
  const positions = new Float32Array(triCount * 9);
  const normals = new Float32Array(triCount * 9);
  const uvs = new Float32Array(triCount * 6);
  const masks = new Float32Array(triCount * 9);

  // Compute smooth shared vertex normals across the structured (rows x cols) grid
  const smoothNormals = new Array(rows * cols);
  for (let i = 0; i < smoothNormals.length; i++) smoothNormals[i] = [0, 0, 0];
  const accumTri = (ia, ib, ic) => {
    const a = grid[ia], b = grid[ib], c = grid[ic];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const idx of [ia, ib, ic]) {
      smoothNormals[idx][0] += nx;
      smoothNormals[idx][1] += ny;
      smoothNormals[idx][2] += nz;
    }
  };
  for (let r = 0; r < segL; r++) {
    for (let c = 0; c < segW; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      accumTri(a, d, b);
      accumTri(b, d, e);
    }
  }
  for (let i = 0; i < smoothNormals.length; i++) {
    const n = smoothNormals[i];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= len; n[1] /= len; n[2] /= len;
  }

  let ptr = 0;
  let uptr = 0;
  const pushV = (idx) => {
    const p = grid[idx];
    const n = smoothNormals[idx];
    const t = gridUV[idx];
    const m = gridMask[idx];
    positions[ptr] = p[0];
    positions[ptr + 1] = p[1];
    positions[ptr + 2] = p[2];
    normals[ptr] = n[0];
    normals[ptr + 1] = n[1];
    normals[ptr + 2] = n[2];
    masks[ptr] = m[0];
    masks[ptr + 1] = m[1];
    masks[ptr + 2] = m[2];
    ptr += 3;
    uvs[uptr] = t[0];
    uvs[uptr + 1] = t[1];
    uptr += 2;
  };

  for (let r = 0; r < segL; r++) {
    for (let c = 0; c < segW; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      pushV(a); pushV(d); pushV(b);
      pushV(b); pushV(d); pushV(e);
    }
  }

  return { positions, normals, uvs, masks };
}

/**
 * Domed golden stamen center disk.
 */
function buildCenterDome(radius = 0.14, height = 0.085, rings = 3, segs = 12, yOffset = 0.0) {
  const triCount = segs + (rings - 1) * segs * 2;
  const positions = new Float32Array(triCount * 9);
  const normals = new Float32Array(triCount * 9);
  const uvs = new Float32Array(triCount * 6);
  const masks = new Float32Array(triCount * 9);

  const ringPt = (rIdx, sIdx) => {
    const f = rIdx / rings;
    const ang = (sIdx / segs) * Math.PI * 2;
    const rad = radius * f;
    const y = yOffset + height * Math.cos(f * Math.PI * 0.5);
    return [Math.cos(ang) * rad, y, Math.sin(ang) * rad, f];
  };

  let ptr = 0;
  let uptr = 0;
  const push = (p) => {
    positions[ptr] = p[0];
    positions[ptr + 1] = p[1];
    positions[ptr + 2] = p[2];
    // Smooth outward dome normal
    const nx = p[0] / Math.max(radius, 1e-4);
    const nz = p[2] / Math.max(radius, 1e-4);
    const ny = Math.max(0.25, (p[1] - yOffset) / Math.max(height, 1e-4));
    const nl = Math.hypot(nx, ny, nz) || 1;
    normals[ptr] = nx / nl; normals[ptr + 1] = ny / nl; normals[ptr + 2] = nz / nl;
    masks[ptr] = 0.0; // center mask
    masks[ptr + 1] = 1.0 - p[3]; // 1 at apex, 0 at outer rim
    masks[ptr + 2] = p[3];
    ptr += 3;
    uvs[uptr] = 0.5 + p[0] / (radius * 2.2);
    uvs[uptr + 1] = 0.5 + p[2] / (radius * 2.2);
    uptr += 2;
  };

  const apex = [0, yOffset + height, 0, 0];
  for (let s = 0; s < segs; s++) {
    push(apex);
    push(ringPt(1, s + 1));
    push(ringPt(1, s));
  }
  for (let r = 1; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = ringPt(r, s);
      const b = ringPt(r, s + 1);
      const c = ringPt(r + 1, s);
      const d = ringPt(r + 1, s + 1);
      push(a); push(d); push(c);
      push(a); push(b); push(d);
    }
  }
  return { positions, normals, uvs, masks };
}

// 1) White Daisy: two lush staggered rings of 13 elongated petals + bumpy golden center
function createDaisyGeometry() {
  const parts = [];
  const count = 13;
  for (let i = 0; i < count; i++) {
    const az = (i / count) * Math.PI * 2;
    parts.push(buildSculptedPetal({
      length: 0.46,
      width: 0.165,
      segL: 6,
      segW: 3,
      cupY: 0.025,
      archY: 0.055,
      tipDroop: 0.032,
      tipSharp: 0.52,
      baseWidth: 0.36,
      azimuth: az,
      elevation: 0.08,
      radiusOffset: 0.085,
      yOffset: 0.02,
    }));
  }
  for (let i = 0; i < count; i++) {
    const az = ((i + 0.5) / count) * Math.PI * 2;
    parts.push(buildSculptedPetal({
      length: 0.41,
      width: 0.155,
      segL: 6,
      segW: 3,
      cupY: 0.028,
      archY: 0.06,
      tipDroop: 0.018,
      tipSharp: 0.54,
      baseWidth: 0.35,
      azimuth: az,
      elevation: 0.22,
      radiusOffset: 0.075,
      yOffset: 0.038,
    }));
  }
  parts.push(buildCenterDome(0.155, 0.09, 3, 14, 0.018));
  return mergeFlowerParts(parts);
}

// 2) Sculptural Layered Rose: 4 concentric spiral whorls of velvety ruffled petals!
function createRoseGeometry() {
  const parts = [];
  const whorls = [
    { n: 5, len: 0.23, wid: 0.24, elev: 1.04, rad: 0.025, y: 0.06, cup: 0.10, arch: 0.04, droop: -0.02, rfl: 0.012 },
    { n: 7, len: 0.32, wid: 0.30, elev: 0.72, rad: 0.055, y: 0.04, cup: 0.11, arch: 0.06, droop: 0.025, rfl: 0.020 },
    { n: 9, len: 0.40, wid: 0.36, elev: 0.42, rad: 0.082, y: 0.015, cup: 0.095, arch: 0.08, droop: 0.072, rfl: 0.025 },
    { n: 10, len: 0.44, wid: 0.37, elev: 0.14, rad: 0.10, y: 0.0, cup: 0.075, arch: 0.08, droop: 0.098, rfl: 0.026 },
  ];
  let phase = 0;
  for (const w of whorls) {
    for (let i = 0; i < w.n; i++) {
      const az = (i / w.n) * Math.PI * 2 + phase;
      parts.push(buildSculptedPetal({
        length: w.len,
        width: w.wid,
        segL: 7,
        segW: 4,
        cupY: w.cup,
        archY: w.arch,
        tipDroop: w.droop,
        tipSharp: 0.34,
        baseWidth: 0.48,
        ruffle: w.rfl,
        azimuth: az,
        elevation: w.elev,
        radiusOffset: w.rad,
        yOffset: w.y,
        twist: 0.10,
      }));
    }
    phase += 0.42;
  }
  parts.push(buildCenterDome(0.085, 0.095, 2, 12, 0.06));
  return mergeFlowerParts(parts);
}

// 3) Cupped Tulip: 2 overlapping rings of 3 deeply cupped goblet petals
function createTulipGeometry() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const az = (i / 3) * Math.PI * 2;
    parts.push(buildSculptedPetal({
      length: 0.47,
      width: 0.34,
      segL: 6,
      segW: 3,
      cupY: 0.13,
      archY: 0.11,
      tipDroop: -0.04,
      tipSharp: 0.46,
      baseWidth: 0.38,
      azimuth: az,
      elevation: 0.92,
      radiusOffset: 0.035,
      yOffset: 0.0,
    }));
  }
  for (let i = 0; i < 3; i++) {
    const az = ((i + 0.5) / 3) * Math.PI * 2;
    parts.push(buildSculptedPetal({
      length: 0.45,
      width: 0.33,
      segL: 6,
      segW: 3,
      cupY: 0.115,
      archY: 0.12,
      tipDroop: 0.025,
      tipSharp: 0.45,
      baseWidth: 0.36,
      azimuth: az,
      elevation: 0.70,
      radiusOffset: 0.055,
      yOffset: 0.0,
    }));
  }
  parts.push(buildCenterDome(0.075, 0.11, 2, 10, 0.02));
  return mergeFlowerParts(parts);
}

// 4) Star Lily: 6 long graceful recurved pointed petals + golden center
function createLilyGeometry() {
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const az = (i / 6) * Math.PI * 2;
    const inner = i % 2 === 1;
    parts.push(buildSculptedPetal({
      length: inner ? 0.51 : 0.55,
      width: inner ? 0.22 : 0.20,
      segL: 6,
      segW: 3,
      cupY: 0.05,
      archY: 0.16,
      tipDroop: 0.18,
      tipSharp: 0.74,
      baseWidth: 0.30,
      azimuth: az,
      elevation: inner ? 0.56 : 0.42,
      radiusOffset: 0.03,
      yOffset: inner ? 0.02 : 0.0,
    }));
  }
  parts.push(buildCenterDome(0.10, 0.12, 2, 10, 0.03));
  return mergeFlowerParts(parts);
}

// 5) Rounded Blossom / Wildflower: 6 broad velvet petals with glowing golden eye
function createBlossomGeometry() {
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const az = (i / 6) * Math.PI * 2;
    const upper = i % 2 === 1;
    parts.push(buildSculptedPetal({
      length: 0.42,
      width: 0.31,
      segL: 6,
      segW: 3,
      cupY: 0.05,
      archY: 0.07,
      tipDroop: 0.028,
      tipSharp: 0.38,
      baseWidth: 0.34,
      azimuth: az,
      elevation: upper ? 0.28 : 0.16,
      radiusOffset: 0.055,
      yOffset: upper ? 0.018 : 0.0,
    }));
  }
  parts.push(buildCenterDome(0.12, 0.08, 3, 12, 0.015));
  return mergeFlowerParts(parts);
}

function createFlowerMaterial(petalTex) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: false,
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: petalTex },
      uFade: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aMask;       // x=petal(1)/center(0), y=tip(0..1), z=edge(0..1)
      attribute vec3 aColor;
      attribute float aSeed;
      attribute float aHeartDist;
      attribute float aGlowBoost;

      uniform float uTime;

      varying vec2 vUv;
      varying vec3 vMask;
      varying vec3 vColor;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vTwinkle;
      varying float vRipple;

      void main() {
        vUv = uv;
        vMask = aMask;
        vColor = aColor;

        // Gentle fairy-light twinkle: matches formula in the code panel!
        float flicker = 0.5 + 0.5 * sin(uTime * (5.0 + aSeed * 9.0) + aSeed * 43.17);
        vTwinkle = 0.66 + 0.36 * flicker;

        // Expanding beat ripples outward from heart center at speed 9.0
        float beatPhase = mod(uTime, 1.85);
        float rippleWave = sin((aHeartDist - beatPhase * 9.0) * 1.15);
        vRipple = smoothstep(0.65, 1.0, rippleWave) * exp(-abs(aHeartDist - beatPhase * 9.0) * 0.22);

        // Subtle organic breeze sway & petal breathing
        vec3 p = position;
        float breathe = 1.0 + vRipple * 0.14 + 0.03 * sin(uTime * 2.1 + aSeed * 19.0);
        p.xz *= breathe;
        p.y += vRipple * 0.05 * aMask.y;

        vec4 worldPos = modelMatrix * instanceMatrix * vec4(p, 1.0);
        float sway = sin(uTime * 1.45 + aSeed * 12.0 + worldPos.x * 0.35) * 0.045;
        worldPos.x += sway * (0.3 + 0.7 * aMask.y);
        worldPos.y += vRipple * 0.18 + sin(uTime * 1.1 + aSeed * 9.0) * 0.025;

        vWorldPos = worldPos.xyz;
        vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);

        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uFade;

      varying vec2 vUv;
      varying vec3 vMask;
      varying vec3 vColor;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vTwinkle;
      varying float vRipple;

      void main() {
        vec3 N = normalize(vNormalW);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Discard transparent border outside the true rounded botanical petal silhouette!
        vec4 texVal4 = texture2D(uMap, vUv);
        if (vMask.x > 0.5 && texVal4.a < 0.12) discard;

        // Soft dreamy moonlit overhead + warm front fill (calibrated for linear HDR -> ACESFilmic!)
        vec3 L1 = normalize(vec3(0.32, 0.85, 0.42));
        vec3 L2 = normalize(vec3(-0.45, 0.35, -0.65));
        float diff = 0.44 + 0.52 * max(dot(N, L1), 0.0) + 0.24 * max(dot(N, L2), 0.0);

        // Translucent backlit rim glow
        float fresnel = pow(1.0 - max(abs(dot(N, V)), 0.0), 2.3);

        vec3 petalTint = vColor * texVal4.rgb;
        // Rich velvety throat -> luminous bright tips for sculptural 3D depth
        float throat = smoothstep(0.0, 0.60, vMask.y);
        petalTint *= mix(0.48, 1.12, throat);

        // Sunny golden-amber pollen center disk with dotted bumpy micro-contrast
        float dotP = 0.80 + 0.20 * sin(vUv.x * 38.0) * sin(vUv.y * 38.0);
        vec3 cInner = pow(vec3(0.95, 0.48, 0.06), vec3(2.2));
        vec3 cOuter = pow(vec3(1.0, 0.90, 0.28), vec3(2.2));
        vec3 centerCol = mix(cInner, cOuter, clamp(vMask.y * 1.15, 0.0, 1.0)) * dotP * 1.35;

        vec3 baseCol = mix(centerCol, petalTint, step(0.5, vMask.x));

        // Dreamy night illumination + twinkle + beat ripple shimmer
        float lumBoost = (0.70 + 0.36 * vTwinkle + 0.32 * vRipple) * diff;
        vec3 col = baseCol * lumBoost;
        // Crisp glowing petal rim edges (selectively blooms tips & white daisies!)
        float rimGlow = fresnel * (0.28 + 0.56 * vMask.y) * (0.60 + 0.40 * vTwinkle);
        col += mix(cOuter, vColor, step(0.5, vMask.x)) * rimGlow * 0.44;

        // Luminous creamy-white fairy-light lift on white daisies forming the heart outline
        float isWhite = smoothstep(0.75, 0.96, min(min(vColor.r, vColor.g), vColor.b));
        col += vColor * isWhite * (0.24 + 0.34 * vMask.y) * vTwinkle;

        // Smooth dark-navy night garden horizon fog
        float dist = length(cameraPosition - vWorldPos);
        float fogAmt = smoothstep(18.0, 48.0, dist);
        col = mix(col, pow(vec3(0.02, 0.022, 0.078), vec3(2.2)), fogAmt * 0.82);

        gl_FragColor = vec4(col * uFade, 1.0);
      }
    `,
  });
}

function insideHeartNormalized(x, z, scale = 0.56) {
  // Check distance to sampled heart polyline to classify inside vs outside
  const nx = x / (16 * scale);
  const nz = -(z + 0.6 * scale) / (15 * scale);
  // Smooth implicit heart test approximation (matches parametric shape closely)
  const a = nx * nx + nz * nz - 0.78;
  return a * a * a - nx * nx * nz * nz * nz;
}

export function createHeartGarden() {
  const group = new THREE.Group();
  const rng = mulberry32(13379);
  const petalTex = createPetalVeinTexture();
  const flowerMat = createFlowerMaterial(petalTex);

  // Dark lush garden soil plane beneath stems
  const groundGeo = new THREE.CircleGeometry(65, 48);
  const groundMat = new THREE.MeshBasicMaterial({ color: 0x050907 });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  group.add(ground);

  const SPECIES_KEYS = ['daisy', 'rose', 'tulip', 'lily', 'blossom'];
  const geos = {
    daisy: createDaisyGeometry(),
    rose: createRoseGeometry(),
    tulip: createTulipGeometry(),
    lily: createLilyGeometry(),
    blossom: createBlossomGeometry(),
  };

  // Rich romantic night-garden palette (exact requested hues)
  const PALETTE = [
    '#ff2d8b', // hot pink
    '#ff4fa3', // rose pink
    '#d91db5', // magenta
    '#ffaa1d', // gold
    '#ffd147', // warm yellow-gold
    '#ff621c', // glowing orange
    '#8f2cff', // violet
    '#b14cff', // lavender-violet
    '#2f68ff', // vivid electric blue
    '#4a9cff', // sky cobalt
    '#ff82c4', // blush pink
    '#fff5e8', // cream white
  ].map((h) => new THREE.Color(h));

  const WHITE_DAISY_COLORS = [
    new THREE.Color('#fffcf5'),
    new THREE.Color('#fff6ea'),
    new THREE.Color('#f7f4ff'),
    new THREE.Color('#fff2f7'),
  ];

  // Collect exact 4,200 flowers:
  //  - 620 dense overlapping white daisies forming the iconic heart border
  //  - 2,380 vibrant multi-species flowers densely filling inside the heart
  //  - 1,200 flowers surrounding the heart outside
  //  (Including curated large hero blooms in the t=4.0-5.2s camera landing zone!)
  const buckets = { daisy: [], rose: [], tulip: [], lily: [], blossom: [] };
  const allStems = [];

  const HEART_SCALE = 0.56;
  const pickPalette = (species) => {
    if (species === 'daisy') {
      return rng() < 0.72
        ? WHITE_DAISY_COLORS[Math.floor(rng() * WHITE_DAISY_COLORS.length)]
        : PALETTE[Math.floor(rng() * PALETTE.length)];
    }
    if (species === 'rose') {
      const idx = [0, 1, 2, 3, 4, 5, 10][Math.floor(rng() * 7)];
      return PALETTE[idx];
    }
    if (species === 'tulip') {
      const idx = [0, 1, 2, 3, 5, 6, 8][Math.floor(rng() * 7)];
      return PALETTE[idx];
    }
    if (species === 'lily') {
      const idx = [0, 1, 10, 11, 3, 6][Math.floor(rng() * 6)];
      return PALETTE[idx];
    }
    return PALETTE[Math.floor(rng() * PALETTE.length)];
  };

  const addFlower = (species, x, y, z, scale, rotX, rotY, rotZ, color, glowBoost = 1.0) => {
    const c = color.clone();
    // Tiny organic hue/lightness variation
    c.offsetHSL((rng() - 0.5) * 0.03, (rng() - 0.5) * 0.06, (rng() - 0.5) * 0.06);
    const heartDist = Math.hypot(x, z);
    buckets[species].push({ x, y, z, scale, rotX, rotY, rotZ, color: c, seed: rng(), heartDist, glowBoost });
    allStems.push({ x, z, h: y, s: scale, rot: rotY, sway: (rng() - 0.5) * 0.14 });
  };

  // A) Curated hero blooms along BOTH the t=4.0s camera sightline (ray from (-10, 1.7, 1.55) -> (0.3, 2.0, -3.4))
  //    AND the t=5.0s garden landing sightline (near (0, 1.5, 2.5))!
  const heroSpecs = [
    // Exact t=4.0s foreground & midground showstoppers (giant lush blooms with stems underneath!)
    ['rose',    -7.45, 1.78,  0.88, 2.05, 0.28,  0.55,  0.10, '#ff9c24'],
    ['daisy',   -7.05, 1.92, -0.35, 1.95, 0.22, -0.45, -0.08, '#fffcf4'],
    ['tulip',   -6.65, 1.55,  0.32, 1.85, 0.18,  0.70,  0.08, '#ff2d85'],
    ['lily',    -6.15, 1.98,  0.95, 1.98, 0.26, -0.65,  0.06, '#ff88ce'],
    ['blossom', -6.30, 1.58, -0.95, 1.78, 0.22,  0.30, -0.10, '#2e6fff'],
    ['rose',    -5.45, 1.82, -0.45, 2.12, 0.26, -0.25,  0.05, '#ff358d'],
    ['daisy',   -5.15, 2.08,  0.65, 1.92, 0.18,  0.15,  0.04, '#fffdf7'],
    ['tulip',   -5.75, 1.62, -1.45, 1.72, 0.16, -0.50,  0.08, '#a03cff'],
    ['lily',    -4.65, 1.88, -0.95, 1.95, 0.24,  0.40, -0.06, '#ffd052'],
    ['blossom', -7.85, 1.48,  0.05, 1.68, 0.20,  1.05, -0.08, '#3878ff'],
    // t=5.0s landing zone blooms
    ['rose',    -1.05, 1.52,  2.55, 1.75, 0.25,  0.40,  0.10, '#ff9c24'],
    ['daisy',    0.92, 1.58,  2.85, 1.65, 0.18, -0.30, -0.10, '#fffaf0'],
    ['tulip',   -0.22, 1.45,  3.25, 1.55, 0.15,  0.60,  0.08, '#ff2d85'],
    ['lily',     1.48, 1.62,  1.85, 1.68, 0.22, -0.80,  0.05, '#ff8fd2'],
  ];
  for (const [sp, x, y, z, sc, rx, ry, rz, hex] of heroSpecs) {
    addFlower(sp, x, y, z, sc, rx, ry, rz, new THREE.Color(hex), 1.35);
  }

  // B) 620 dense overlapping white daisies along the huge heart border
  const borderCount = 620;
  for (let i = 0; i < borderCount; i++) {
    const theta = (i / borderCount) * Math.PI * 2 + (rng() - 0.5) * 0.025;
    const hp = heartPoint(theta, HEART_SCALE);
    const tangentP = heartPoint(theta + 0.01, HEART_SCALE);
    const tx = tangentP.x - hp.x;
    const tz = tangentP.z - hp.z;
    const len = Math.hypot(tx, tz) || 1;
    const nx = -tz / len;
    const nz = tx / len;

    // Thick ribbon of layered daisies (wider near lobes, crisp tip!)
    const ribbonOffset = (rng() - 0.5) * 2.05;
    const x = hp.x + nx * ribbonOffset;
    const z = hp.z + nz * ribbonOffset;
    const sc = 0.88 + rng() * 0.72;
    const y = 0.72 + rng() * 0.62;
    const col = WHITE_DAISY_COLORS[Math.floor(rng() * WHITE_DAISY_COLORS.length)];
    addFlower('daisy', x, y, z, sc, (rng() - 0.5) * 0.26, rng() * Math.PI * 2, (rng() - 0.5) * 0.26, col, 1.15);
  }

  // C) 2,368 vibrant multi-species flowers densely filling the heart interior
  const interiorTarget = 2380 - heroSpecs.length;
  let placed = 0;
  let guard = 0;
  while (placed < interiorTarget && guard < 25000) {
    guard++;
    const x = (rng() * 2 - 1) * 9.8;
    const z = (rng() * 2 - 1) * 9.6 - 0.35;
    if (insideHeartNormalized(x, z, HEART_SCALE * 0.94) > 0.02) continue;

    // Weighted species distribution for lush varied look
    const r = rng();
    const sp = r < 0.26 ? 'rose' : r < 0.46 ? 'tulip' : r < 0.64 ? 'lily' : r < 0.84 ? 'blossom' : 'daisy';
    const sc = (sp === 'rose' ? 0.72 : 0.66) + Math.pow(rng(), 1.25) * 0.86;
    const y = 0.48 + rng() * 0.82;
    addFlower(sp, x, y, z, sc, (rng() - 0.5) * 0.32, rng() * Math.PI * 2, (rng() - 0.5) * 0.32, pickPalette(sp));
    placed++;
  }

  // D) 1,200 colorful & cream flowers surrounding outside the heart (fading into dark garden depth)
  const outerTarget = 4200 - borderCount - interiorTarget - heroSpecs.length;
  let oPlaced = 0;
  guard = 0;
  while (oPlaced < outerTarget && guard < 25000) {
    guard++;
    const ang = rng() * Math.PI * 2;
    const dist = 7.5 + Math.pow(rng(), 0.72) * 16.5;
    const x = Math.cos(ang) * dist;
    const z = Math.sin(ang) * dist - 0.4;
    // Keep strictly outside the white daisy border so heart silhouette stays razor-clear!
    if (insideHeartNormalized(x, z, HEART_SCALE * 1.12) < 0.05) continue;

    const r = rng();
    const sp = r < 0.24 ? 'rose' : r < 0.44 ? 'tulip' : r < 0.62 ? 'lily' : r < 0.82 ? 'blossom' : 'daisy';
    const sc = 0.60 + rng() * 0.76;
    const y = 0.42 + rng() * 0.78;
    const col = pickPalette(sp).clone();
    // Slight moody darkening very far outside to focus eyes on the glowing heart
    const falloff = Math.max(0.45, 1.0 - Math.max(0, dist - 10) / 22);
    col.multiplyScalar(falloff);
    addFlower(sp, x, y, z, sc, (rng() - 0.5) * 0.34, rng() * Math.PI * 2, (rng() - 0.5) * 0.34, col);
    oPlaced++;
  }

  // Create per-species InstancedMeshes
  const dummy = new THREE.Object3D();
  const flowerMeshes = [];
  for (const key of SPECIES_KEYS) {
    const items = buckets[key];
    const geo = geos[key];
    const mesh = new THREE.InstancedMesh(geo, flowerMat, items.length);
    const colArr = new Float32Array(items.length * 3);
    const seedArr = new Float32Array(items.length);
    const distArr = new Float32Array(items.length);
    const glowArr = new Float32Array(items.length);

    for (let i = 0; i < items.length; i++) {
      const f = items[i];
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(f.rotX, f.rotY, f.rotZ);
      dummy.scale.setScalar(f.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      colArr[i * 3] = f.color.r;
      colArr[i * 3 + 1] = f.color.g;
      colArr[i * 3 + 2] = f.color.b;
      seedArr[i] = f.seed;
      distArr[i] = f.heartDist;
      glowArr[i] = f.glowBoost;
    }

    mesh.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(colArr, 3));
    mesh.geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seedArr, 1));
    mesh.geometry.setAttribute('aHeartDist', new THREE.InstancedBufferAttribute(distArr, 1));
    mesh.geometry.setAttribute('aGlowBoost', new THREE.InstancedBufferAttribute(glowArr, 1));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    flowerMeshes.push(mesh);
  }

  // E) Dark emerald stems under all 4,200 flowers so close-ups look completely grounded!
  const stemGeo = new THREE.CylinderGeometry(0.018, 0.032, 1.0, 5, 1);
  stemGeo.translate(0, 0.5, 0);
  const stemMat = new THREE.MeshBasicMaterial({ color: 0x132c19 });
  const stemMesh = new THREE.InstancedMesh(stemGeo, stemMat, allStems.length);
  for (let i = 0; i < allStems.length; i++) {
    const s = allStems[i];
    dummy.position.set(s.x, 0, s.z);
    dummy.rotation.set(s.sway, s.rot, s.sway * 0.6);
    dummy.scale.set(0.9 + s.s * 0.35, Math.max(0.25, s.h), 0.9 + s.s * 0.35);
    dummy.updateMatrix();
    stemMesh.setMatrixAt(i, dummy.matrix);
  }
  stemMesh.instanceMatrix.needsUpdate = true;
  group.add(stemMesh);

  // F) 2,200 lush dark grass blades filling beneath flower heads
  const bladeGeo = new THREE.ConeGeometry(0.042, 0.78, 3);
  bladeGeo.translate(0, 0.39, 0);
  const bladeMat = new THREE.MeshBasicMaterial({ color: 0x0f2516 });
  const grassCount = 2200;
  const grassMesh = new THREE.InstancedMesh(bladeGeo, bladeMat, grassCount);
  const gCol = new THREE.Color();
  for (let i = 0; i < grassCount; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * 17.5;
    dummy.position.set(Math.cos(ang) * rad, 0, Math.sin(ang) * rad);
    dummy.rotation.set((rng() - 0.5) * 0.45, rng() * Math.PI * 2, (rng() - 0.5) * 0.45);
    const gh = 0.55 + rng() * 1.15;
    dummy.scale.set(0.8 + rng() * 0.6, gh, 0.8 + rng() * 0.6);
    dummy.updateMatrix();
    grassMesh.setMatrixAt(i, dummy.matrix);
    gCol.setHSL(0.32 + (rng() - 0.5) * 0.05, 0.48, 0.09 + rng() * 0.08);
    grassMesh.setColorAt(i, gCol);
  }
  grassMesh.instanceMatrix.needsUpdate = true;
  if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
  group.add(grassMesh);

  function update(t) {
    flowerMat.uniforms.uTime.value = t;
    // Hide garden cleanly once camera rises into the upper starry sky / vortex
    const gardenVisible = t < 9.6;
    group.visible = gardenVisible;
  }

  return { group, update, flowerCount: allStems.length };
}
