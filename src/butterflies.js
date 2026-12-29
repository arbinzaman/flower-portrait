import * as THREE from 'three';
import { clamp, easeInOutCubic, heartPoint, lerp, mulberry32, smoothstep } from './prng.js';
import { createButterflyWingTexture } from './textures.js';
import { PORTRAIT_CENTER } from './cameraRig.js';

/**
 * Hinged 3D butterfly geometry:
 *  - Left wing (-X) & right wing (+X) meet along body axis (Z).
 *  - Attribute aSide: -1 left, +1 right, 0 slender body.
 * Vertex shader smoothly flaps wings around the body axis!
 */
function createButterflyGeometry() {
  const positions = [];
  const uvs = [];
  const sides = [];

  const pushTri = (ax, ay, az, au, av, sA, bx, by, bz, bu, bv, sB, cx, cy, cz, cu, cv, sC) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uvs.push(au, av, bu, bv, cu, cv);
    sides.push(sA, sB, sC);
  };

  // Right wing (spans x: 0..0.68, z: -0.52..0.52)
  pushTri(
    0.01, 0, -0.52, 0, 1, 1,
    0.68, 0, -0.52, 1, 1, 1,
    0.68, 0,  0.52, 1, 0, 1
  );
  pushTri(
    0.01, 0, -0.52, 0, 1, 1,
    0.68, 0,  0.52, 1, 0, 1,
    0.01, 0,  0.52, 0, 0, 1
  );

  // Left wing (mirrored across X)
  pushTri(
    -0.01, 0, -0.52, 0, 1, -1,
    -0.68, 0,  0.52, 1, 0, -1,
    -0.68, 0, -0.52, 1, 1, -1
  );
  pushTri(
    -0.01, 0, -0.52, 0, 1, -1,
    -0.01, 0,  0.52, 0, 0, -1,
    -0.68, 0,  0.52, 1, 0, -1
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSide', new THREE.Float32BufferAttribute(sides, 1));
  geo.computeVertexNormals();
  return geo;
}

// Scheduled hero butterfly landing events on her floating portrait!
// Exposed to vortexAndPortrait.js so expanding petal ripples trigger right where butterflies land!
export const LANDING_EVENTS = [
  { tStart: 11.75, tLand: 12.65, tLeave: 14.15, x: -0.92, y: 1.48, z: 0.34, color: '#ff5ab4', scale: 0.34 },
  { tStart: 13.75, tLand: 14.55, tLeave: 16.05, x: 1.02, y: 0.72, z: 0.32, color: '#ffd966', scale: 0.32 },
  { tStart: 15.55, tLand: 16.35, tLeave: 18.60, x: -1.18, y: -0.55, z: 0.28, color: '#ff4da6', scale: 0.36 },
];

export function createButterflySystem() {
  const group = new THREE.Group();
  const rng = mulberry32(44911);
  const wingTex = createButterflyWingTexture();
  const geo = createButterflyGeometry();

  // Vibrant stained-glass butterflies with glowing neon outlines using NormalBlending (zero whiteout glare!)
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: wingTex },
    },
    vertexShader: /* glsl */ `
      attribute float aSide;
      attribute vec3 aColor;
      attribute float aSeed;
      attribute float aFlapFreq;
      attribute float aFlapAmp;
      attribute float aOpacity;

      uniform float uTime;

      varying vec2 vUv;
      varying vec3 vColor;
      varying float vOpacity;
      varying float vSpark;

      void main() {
        vUv = uv;
        vColor = aColor;
        vOpacity = aOpacity;

        // Smooth realistic butterfly wing flap around body axis Z
        float flap = sin(uTime * aFlapFreq + aSeed * 31.4);
        float angle = flap * aFlapAmp;
        float ca = cos(angle);
        float sa = sin(angle);

        vec3 p = position;
        float absX = abs(p.x);
        // Subtle dihedral resting lift so wings always catch the light
        float liftedAngle = (angle + 0.32) * aSide;
        float cl = cos(liftedAngle);
        float sl = sin(liftedAngle);

        // Rotate wing outward around Z axis
        p.x = (absX * cl) * aSide;
        p.y = absX * sl;

        // Soft sparkle pulse when wings sweep past horizontal
        vSpark = 0.85 + 0.40 * (0.5 + 0.5 * flap);

        vec4 worldPos = modelMatrix * instanceMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vOpacity;
      varying float vSpark;

      void main() {
        if (vOpacity <= 0.01) discard;
        vec4 tex = texture2D(uMap, vUv);
        float alpha = tex.a * vOpacity;
        if (alpha < 0.06) discard;

        // Rich saturated stained-glass membrane + crisp emissive neon veins & rim outline!
        float edgeHot = smoothstep(0.60, 0.96, tex.r);
        vec3 membrane = vColor * (0.72 + 0.28 * vSpark);
        vec3 neonOutline = mix(vColor * 1.48, vec3(1.0, 0.94, 1.0), 0.42) * 1.55;
        vec3 col = mix(membrane, neonOutline, edgeHot * 0.82);

        gl_FragColor = vec4(col, clamp(alpha * 0.96, 0.0, 0.98));
      }
    `,
  });

  const PALETTE = [
    '#ff2f92', // hot pink
    '#ff62c2', // luminous rose
    '#34a8ff', // electric cyan-blue
    '#6642ff', // neon violet
    '#ffaa1d', // bright gold
    '#d629ff', // neon magenta
    '#ff6c2b', // coral orange
    '#7cf2ff', // ice cyan
  ].map((h) => new THREE.Color(h));

  const PORTRAIT_PALETTE = [
    '#ff338d',
    '#ff66b5',
    '#f244c9',
    '#ffbe4d',
    '#ff88ce',
    '#c64cff',
  ].map((h) => new THREE.Color(h));

  // Build 4 coordinated butterfly groups in one clean InstancedMesh:
  //   0..319   : Field roamers (320 butterflies over/around the heart garden 0..7.5s)
  //   320..409 : Rising neon heroes (90 large glowing butterflies rising into moonlit sky 4.8..7.8s)
  //   410..969 : Vortex swarm (560 butterflies lifting in the spinning cyclone 7.48..11.2s)
  //   970..1001: Portrait orbiters (32 graceful butterflies drifting around her portrait 10.8..18.1s)
  //   1002..1004: 3 hero landing butterflies (swooping to land & triggering petal ripples!)
  const N_FIELD = 320;
  const N_RISING = 90;
  const N_VORTEX = 560;
  const N_ORBIT = 32;
  const N_LAND = LANDING_EVENTS.length;
  const TOTAL = N_FIELD + N_RISING + N_VORTEX + N_ORBIT + N_LAND;

  const mesh = new THREE.InstancedMesh(geo, mat, TOTAL);
  mesh.frustumCulled = false;
  group.add(mesh);

  const colArr = new Float32Array(TOTAL * 3);
  const seedArr = new Float32Array(TOTAL);
  const freqArr = new Float32Array(TOTAL);
  const ampArr = new Float32Array(TOTAL);
  const opacArr = new Float32Array(TOTAL);

  const configs = [];

  // 1) Field roamers
  for (let i = 0; i < N_FIELD; i++) {
    const theta = rng() * Math.PI * 2;
    const hp = heartPoint(theta, 0.56);
    const spread = (rng() - 0.5) * 8.0;
    const col = PALETTE[Math.floor(rng() * PALETTE.length)];
    configs.push({
      kind: 'field',
      bx: hp.x * (0.4 + rng() * 0.9) + spread * 0.35,
      bz: hp.z * (0.4 + rng() * 0.9) + spread * 0.35,
      by: 1.55 + rng() * 3.8,
      orbitR: 0.6 + rng() * 1.9,
      speed: 0.45 + rng() * 0.95,
      phase: rng() * Math.PI * 2,
      scale: 0.28 + Math.pow(rng(), 1.3) * 0.52,
      col,
      seed: rng(),
      freq: 10.5 + rng() * 6.5,
      amp: 0.85 + rng() * 0.35,
    });
  }

  // 2) Rising neon heroes (big dramatic glowing butterflies sweeping up against the moon!)
  for (let i = 0; i < N_RISING; i++) {
    const col = PALETTE[Math.floor(rng() * PALETTE.length)];
    const startX = (rng() - 0.5) * 9.5;
    const startZ = -1.5 - rng() * 9.0;
    configs.push({
      kind: 'rising',
      sx: startX,
      sz: startZ,
      sy: 1.0 + rng() * 1.4,
      riseSpeed: 1.35 + rng() * 2.1,
      driftX: (rng() - 0.5) * 2.8,
      delay: rng() * 1.45,
      scale: 0.58 + Math.pow(rng(), 1.1) * 0.92,
      phase: rng() * Math.PI * 2,
      col,
      seed: rng(),
      freq: 7.5 + rng() * 4.5,
      amp: 0.92 + rng() * 0.25,
    });
  }

  // 3) Vortex swarm (spinning pink/gold/blue/violet cyclone 7.48..11.2s)
  for (let i = 0; i < N_VORTEX; i++) {
    const isHot = rng() < 0.72;
    const col = isHot
      ? PORTRAIT_PALETTE[Math.floor(rng() * PORTRAIT_PALETTE.length)]
      : PALETTE[Math.floor(rng() * PALETTE.length)];
    configs.push({
      kind: 'vortex',
      ang0: rng() * Math.PI * 2,
      rad0: 0.65 + Math.pow(rng(), 0.75) * 6.8,
      yOff: (rng() - 0.5) * 8.5,
      spin: 2.2 + rng() * 2.4,
      scale: 0.24 + rng() * 0.52,
      col,
      seed: rng(),
      freq: 11.5 + rng() * 6.5,
      amp: 0.9 + rng() * 0.3,
    });
  }

  // 4) Portrait orbiters (32 graceful butterflies framing her floating face & shoulders!)
  for (let i = 0; i < N_ORBIT; i++) {
    const col = PORTRAIT_PALETTE[Math.floor(rng() * PORTRAIT_PALETTE.length)];
    const side = i % 2 === 0 ? -1 : 1;
    const ringX = side * (2.05 + rng() * 1.55);
    const ringY = (rng() - 0.45) * 6.0;
    const ringZ = -0.6 + rng() * 2.4;
    configs.push({
      kind: 'orbit',
      bx: ringX,
      by: ringY,
      bz: ringZ,
      ampX: 0.25 + rng() * 0.45,
      ampY: 0.22 + rng() * 0.42,
      speed: 0.55 + rng() * 0.55,
      phase: rng() * Math.PI * 2,
      scale: 0.26 + Math.pow(rng(), 1.25) * 0.34,
      col,
      seed: rng(),
      freq: 8.5 + rng() * 4.5,
      amp: 0.85 + rng() * 0.3,
    });
  }

  // 5) 3 hero landing butterflies (exact landing coords drive petal ripples!)
  for (let i = 0; i < N_LAND; i++) {
    const ev = LANDING_EVENTS[i];
    configs.push({
      kind: 'lander',
      ev,
      col: new THREE.Color(ev.color),
      seed: 0.17 + i * 0.31,
      freq: 9.0,
      amp: 0.95,
    });
  }

  for (let i = 0; i < TOTAL; i++) {
    const cfg = configs[i];
    colArr[i * 3] = cfg.col.r;
    colArr[i * 3 + 1] = cfg.col.g;
    colArr[i * 3 + 2] = cfg.col.b;
    seedArr[i] = cfg.seed;
    freqArr[i] = cfg.freq;
    ampArr[i] = cfg.amp;
    opacArr[i] = 0;
  }

  mesh.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(colArr, 3));
  mesh.geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seedArr, 1));
  const freqAttr = new THREE.InstancedBufferAttribute(freqArr, 1);
  const ampAttr = new THREE.InstancedBufferAttribute(ampArr, 1);
  const opacAttr = new THREE.InstancedBufferAttribute(opacArr, 1);
  mesh.geometry.setAttribute('aFlapFreq', freqAttr);
  mesh.geometry.setAttribute('aFlapAmp', ampAttr);
  mesh.geometry.setAttribute('aOpacity', opacAttr);

  const dummy = new THREE.Object3D();
  const prevPos = new THREE.Vector3();
  const currPos = new THREE.Vector3();

  function update(t) {
    mat.uniforms.uTime.value = t;

    for (let i = 0; i < TOTAL; i++) {
      const cfg = configs[i];
      let op = 0;
      let sc = 0;
      let x = 0, y = -50, z = 0;
      let rx = 0, ry = 0, rz = 0;

      if (cfg.kind === 'field') {
        const fade = 1.0 - smoothstep(6.6, 8.2, t);
        if (fade > 0.01) {
          const ang = t * cfg.speed + cfg.phase;
          const angP = (t + 0.05) * cfg.speed + cfg.phase;
          x = cfg.bx + Math.cos(ang) * cfg.orbitR;
          z = cfg.bz + Math.sin(ang * 0.8) * cfg.orbitR;
          y = cfg.by + Math.sin(ang * 1.9) * 0.55 + smoothstep(4.2, 7.2, t) * 2.4;

          const nx = cfg.bx + Math.cos(angP) * cfg.orbitR;
          const nz = cfg.bz + Math.sin(angP * 0.8) * cfg.orbitR;
          ry = Math.atan2(nx - x, nz - z);
          rx = -0.25 + Math.sin(ang * 2.0) * 0.25;
          rz = Math.sin(ang) * 0.22;
          // Subtle jewel butterflies at top-down 0s so the heart daisies shine unmistakably!
          const aerialCalm = lerp(0.58, 0.86, smoothstep(0.8, 3.2, t));
          op = fade * aerialCalm;
          sc = cfg.scale * lerp(0.62, 0.86, smoothstep(0.8, 3.2, t));
        }
      } else if (cfg.kind === 'rising') {
        const lt = t - (4.55 + cfg.delay);
        const fadeIn = smoothstep(0.0, 0.7, lt);
        const fadeOut = 1.0 - smoothstep(8.2, 9.6, t);
        const vis = fadeIn * fadeOut;
        if (vis > 0.01) {
          const u = Math.max(0, lt);
          x = cfg.sx + Math.sin(u * 1.4 + cfg.phase) * 0.95 + cfg.driftX * (u * 0.22);
          y = cfg.sy + u * cfg.riseSpeed;
          z = cfg.sz + Math.cos(u * 1.1 + cfg.phase) * 0.75;
          // Orient gently facing camera/upward so glowing neon stained-glass wings shine!
          rx = 0.65 + Math.sin(u * 2.0 + cfg.phase) * 0.18;
          ry = Math.sin(u * 1.2 + cfg.phase) * 0.45;
          rz = Math.cos(u * 1.5 + cfg.phase) * 0.22;
          op = vis * 0.98;
          sc = cfg.scale;
        }
      } else if (cfg.kind === 'vortex') {
        const vIn = smoothstep(7.35, 8.05, t);
        const vOut = 1.0 - smoothstep(10.0, 11.45, t);
        const vis = vIn * vOut;
        if (vis > 0.01) {
          const lt = Math.max(0, t - 7.35);
          const ang = cfg.ang0 + lt * cfg.spin;
          const expand = smoothstep(9.9, 11.4, t) * 7.5;
          const r = cfg.rad0 * (0.55 + 0.45 * Math.sin(lt * 1.3 + cfg.seed * 6.0)) + expand;
          x = PORTRAIT_CENTER.x + Math.cos(ang) * r;
          z = PORTRAIT_CENTER.z + Math.sin(ang) * r + 2.2;
          y = lerp(2.0, PORTRAIT_CENTER.y, smoothstep(7.35, 8.6, t)) + cfg.yOff + Math.sin(lt * 2.1 + cfg.ang0) * 1.2;
          rx = 0.75 + Math.sin(ang) * 0.35;
          ry = -ang + Math.PI * 0.5;
          rz = 0.28 * Math.cos(ang);
          op = vis * 0.92;
          sc = cfg.scale;
        }
      } else if (cfg.kind === 'orbit') {
        const pIn = smoothstep(10.75, 12.15, t);
        if (pIn > 0.01) {
          const ang = t * cfg.speed + cfg.phase;
          x = PORTRAIT_CENTER.x + cfg.bx + Math.sin(ang) * cfg.ampX;
          y = PORTRAIT_CENTER.y + cfg.by + Math.cos(ang * 0.85) * cfg.ampY;
          z = PORTRAIT_CENTER.z + cfg.bz + Math.sin(ang * 0.55) * 0.35;
          // Keep wings gracefully open toward camera (avoid thin edge-on silhouettes!)
          rx = 1.24 + Math.sin(ang * 1.1) * 0.14;
          ry = Math.sin(ang * 0.7) * 0.24;
          rz = Math.cos(ang * 0.9) * 0.22;
          op = pIn * 0.94;
          sc = cfg.scale;
        }
      } else if (cfg.kind === 'lander') {
        const ev = cfg.ev;
        // Recycle hero landings gently every ~6.5s during post-finale live hold (>18.1s)
        const tl = t > 18.1 ? 12.2 + ((t - 18.1) % 6.5) : t;
        if (tl >= ev.tStart && tl <= ev.tLeave + 1.2) {
          const inU = clamp((tl - ev.tStart) / (ev.tLand - ev.tStart), 0, 1);
          const outU = clamp((tl - ev.tLeave) / 1.1, 0, 1);
          const px = PORTRAIT_CENTER.x + ev.x;
          const py = PORTRAIT_CENTER.y + ev.y;
          const pz = PORTRAIT_CENTER.z + ev.z;

          if (tl < ev.tLand) {
            const eu = easeInOutCubic(inU);
            const side = ev.x < 0 ? -1 : 1;
            x = lerp(px + side * 2.8, px, eu);
            y = lerp(py + 1.6, py, eu) + Math.sin(inU * Math.PI) * 0.35;
            z = lerp(pz + 1.8, pz, eu);
            op = smoothstep(0.0, 0.22, inU);
            freqAttr.array[i] = 11.0;
            ampAttr.array[i] = 0.92;
            rx = 1.05;
            ry = side * lerp(0.55, 0.15, eu);
            rz = -side * 0.22;
          } else if (tl <= ev.tLeave) {
            // Perched softly on portrait petals, gentle slow wing breathe!
            x = px;
            y = py + Math.sin((tl - ev.tLand) * 1.8) * 0.025;
            z = pz;
            op = 0.98;
            freqAttr.array[i] = 2.6;
            ampAttr.array[i] = 0.48;
            rx = 1.18;
            ry = (ev.x < 0 ? -0.18 : 0.18);
            rz = (ev.x < 0 ? 0.22 : -0.22);
          } else {
            const eu = easeInOutCubic(outU);
            const side = ev.x < 0 ? -1 : 1;
            x = lerp(px, px + side * 2.6, eu);
            y = lerp(py, py + 2.1, eu);
            z = lerp(pz, pz + 1.6, eu);
            op = 1.0 - smoothstep(0.65, 1.0, outU);
            freqAttr.array[i] = 12.5;
            ampAttr.array[i] = 0.95;
            rx = 0.98;
            ry = -side * 0.45;
            rz = side * 0.32;
          }
          sc = ev.scale;
        }
      }

      dummy.position.set(x, y, z);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      opacAttr.array[i] = op;
    }

    mesh.instanceMatrix.needsUpdate = true;
    opacAttr.needsUpdate = true;
    freqAttr.needsUpdate = true;
    ampAttr.needsUpdate = true;
  }

  return { group, update, LANDING_EVENTS };
}
