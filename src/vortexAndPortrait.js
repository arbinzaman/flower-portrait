import * as THREE from 'three';
import { mulberry32, smoothstep } from './prng.js';
import { createPortraitPetalTexture } from './textures.js';
import { PORTRAIT_CENTER } from './cameraRig.js';
import { LANDING_EVENTS } from './butterflies.js';

/**
 * Slightly cupped miniature 3D teardrop petal quad (3x2 grid) so petals catch soft light
 * and look organic up close without heavy triangle count.
 */
function createCurvedMiniPetalGeometry() {
  const geo = new THREE.PlaneGeometry(1.0, 1.0, 2, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    // Gentle soft petal dish/cup curvature
    const z = -(x * x * 0.14 + y * y * 0.10);
    pos.setZ(i, z);
  }
  geo.computeVertexNormals();
  return geo;
}

export async function createVortexAndPortrait() {
  const group = new THREE.Group();
  const rng = mulberry32(78570);
  const petalTex = createPortraitPetalTexture();
  const petalGeo = createCurvedMiniPetalGeometry();

  // Load prepared 7,857-petal portrait JSON
  const res = await fetch('./portrait_petals.json');
  if (!res.ok) throw new Error(`Failed to load portrait_petals.json: ${res.status}`);
  const data = await res.json();
  const count = data.count;
  const petals = data.petals;
  const hasClosedEyes = Boolean(data.hasClosedEyes);

  // Build landing event uniform vectors (x, y, tLand, active)
  const landingUniforms = [0, 1, 2].map((idx) => {
    const ev = LANDING_EVENTS[idx];
    return ev ? new THREE.Vector4(ev.x, ev.y, ev.tLand, 1.0) : new THREE.Vector4(0, 0, 999, 0);
  });

  // Portrait instanced petal buffers
  const targetPos = new Float32Array(count * 3);
  const vortexParams = new Float32Array(count * 4); // ang0, rad0, yOff, spin
  const petalMeta = new Float32Array(count * 4);    // size, rot, seed, layerNorm
  const baseColor = new Float32Array(count * 3);
  const stormColor = new Float32Array(count * 3);
  const closedColor = new Float32Array(count * 3);
  const eyeMask = new Float32Array(count);

  const STORM_PALETTE = [
    new THREE.Color('#ff1474'), // vivid hot pink
    new THREE.Color('#e0129c'), // deep magenta
    new THREE.Color('#ffaa18'), // molten gold
    new THREE.Color('#ff5e1a'), // warm coral orange
    new THREE.Color('#b61cff'), // rich violet
    new THREE.Color('#ff58a8'), // rose pink
    new THREE.Color('#ffd366'), // bright gold highlight
  ];

  for (let i = 0; i < count; i++) {
    const p = petals[i];
    targetPos[i * 3] = p.x;
    targetPos[i * 3 + 1] = p.y;
    targetPos[i * 3 + 2] = p.z;

    vortexParams[i * 4] = rng() * Math.PI * 2;
    vortexParams[i * 4 + 1] = 0.25 + Math.pow(rng(), 0.72) * 5.8;
    vortexParams[i * 4 + 2] = (rng() - 0.5) * 9.5;
    vortexParams[i * 4 + 3] = 2.6 + rng() * 2.8;

    petalMeta[i * 4] = p.s;
    petalMeta[i * 4 + 1] = p.rot;
    petalMeta[i * 4 + 2] = rng();
    petalMeta[i * 4 + 3] = (p.l || 0) / 2.0;

    baseColor[i * 3] = p.r;
    baseColor[i * 3 + 1] = p.g;
    baseColor[i * 3 + 2] = p.b;

    const sc = STORM_PALETTE[Math.floor(rng() * STORM_PALETTE.length)];
    stormColor[i * 3] = sc.r;
    stormColor[i * 3 + 1] = sc.g;
    stormColor[i * 3 + 2] = sc.b;

    if (hasClosedEyes && p.cr !== undefined) {
      closedColor[i * 3] = p.cr;
      closedColor[i * 3 + 1] = p.cg;
      closedColor[i * 3 + 2] = p.cb;
      eyeMask[i] = p.eye || 0;
    } else {
      closedColor[i * 3] = p.r;
      closedColor[i * 3 + 1] = p.g;
      closedColor[i * 3 + 2] = p.b;
      eyeMask[i] = 0;
    }
  }

  // Custom GPU-animated ShaderMaterial for all 7,857 portrait petals!
  // Handles:
  //   - Spinning upward vortex (7.48-10.3s)
  //   - Organic center-first settling into her exact portrait (10.3-12.0s)
  //   - Two gentle floating waves of motion (12.0-18.1s)
  //   - Expanding circular ripples where butterflies land
  //   - Optional closed->open eye morph at 14.3s
  const portraitGeo = petalGeo.clone();
  portraitGeo.setAttribute('aTarget', new THREE.InstancedBufferAttribute(targetPos, 3));
  portraitGeo.setAttribute('aVortex', new THREE.InstancedBufferAttribute(vortexParams, 4));
  portraitGeo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(petalMeta, 4));
  portraitGeo.setAttribute('aBaseColor', new THREE.InstancedBufferAttribute(baseColor, 3));
  portraitGeo.setAttribute('aStormColor', new THREE.InstancedBufferAttribute(stormColor, 3));
  portraitGeo.setAttribute('aClosedColor', new THREE.InstancedBufferAttribute(closedColor, 3));
  portraitGeo.setAttribute('aEyeMask', new THREE.InstancedBufferAttribute(eyeMask, 1));

  const portraitMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uTime: { value: 0 },
      uRippleTime: { value: 0 },
      uMap: { value: petalTex },
      uCenter: { value: PORTRAIT_CENTER.clone() },
      uLandings: { value: landingUniforms },
      uHasClosed: { value: hasClosedEyes ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aTarget;
      attribute vec4 aVortex;     // ang0, rad0, yOff, spin
      attribute vec4 aMeta;       // size, rot, seed, layerNorm
      attribute vec3 aBaseColor;
      attribute vec3 aStormColor;
      attribute vec3 aClosedColor;
      attribute float aEyeMask;

      uniform float uTime;
      uniform float uRippleTime;
      uniform vec3 uCenter;
      uniform vec4 uLandings[3];
      uniform float uHasClosed;

      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vShimmer;

      void main() {
        vUv = uv;

        float sizeBase = aMeta.x;
        float rotBase = aMeta.y;
        float seed = aMeta.z;
        float layerNorm = aMeta.w;

        // Visibility from vortex start (7.48s)
        float appear = smoothstep(7.35, 8.15, uTime);

        // Settle progress: center of her face emerges FIRST, outer hair/shoulders finish by 12.0s!
        float faceDist = length(vec2(aTarget.x * 0.92, (aTarget.y - 0.55) * 0.78));
        float settleStart = 9.95 + clamp(faceDist * 0.24, 0.0, 0.58) + seed * 0.16;
        float settleEnd = settleStart + 1.15;
        float settle = smoothstep(settleStart, settleEnd, uTime);
        float settleEase = 1.0 - pow(1.0 - settle, 3.0);

        // --- Vortex position (7.48 - 10.5s) ---
        float lt = max(0.0, uTime - 7.35);
        float vAng = aVortex.x + lt * aVortex.w;
        float vRad = aVortex.y * (1.0 - 0.15 * sin(lt * 1.1));
        vec3 vortexPos = uCenter + vec3(
          cos(vAng) * vRad,
          aVortex.z * (1.0 - smoothstep(8.8, 10.8, uTime) * 0.45) + sin(lt * 1.8 + seed * 6.2) * 0.65,
          sin(vAng) * vRad + 2.5 * (1.0 - settleEase)
        );

        // --- Settled portrait position (with 2 gentle floating waves + landing ripples) ---
        float floatAmt = smoothstep(11.1, 12.4, uTime);
        float wave1 = sin(aTarget.x * 1.35 + aTarget.y * 0.75 + uTime * 1.15) * 0.075;
        float wave2 = cos(aTarget.y * 1.65 - aTarget.x * 0.65 + uTime * 0.85) * 0.060;
        float zWave = (wave1 + wave2) * floatAmt;
        // Tiny XY drift (keeps eyes, lips, and glasses razor sharp!)
        float xyWave = sin(aTarget.y * 1.4 + uTime * 0.9) * 0.012 * floatAmt * (1.0 - layerNorm * 0.65);

        // Butterfly landing ripples expanding outward from exact landing points!
        float rippleZ = 0.0;
        float rippleGlow = 0.0;
        for (int k = 0; k < 3; k++) {
          vec4 ev = uLandings[k];
          float dt = uRippleTime - ev.z;
          if (ev.w > 0.5 && dt > 0.0 && dt < 2.8) {
            float d = length(aTarget.xy - ev.xy);
            float radius = dt * 2.15;
            float band = exp(-pow((d - radius) / 0.24, 2.0));
            float env = (1.0 - smoothstep(0.0, 2.8, dt));
            float w = sin((d - radius) * 16.0) * band * env;
            rippleZ += w * 0.14;
            rippleGlow += band * env * 0.48;
          }
        }

        // Strict layer z-separation ensures tiny Layer 2 facial details NEVER get occluded
        vec3 targetWorld = uCenter + vec3(
          aTarget.x + xyWave,
          aTarget.y,
          aTarget.z + zWave + rippleZ + layerNorm * 0.08
        );

        vec3 centerPos = mix(vortexPos, targetWorld, settleEase);

        // Petal size: lush swirling rose/blossom petals in the vortex -> silky tiled portrait mosaic
        float sVortex = sizeBase * (1.22 + seed * 0.72);
        float sPortrait = sizeBase * (1.42 + 0.07 * sin(uTime * 1.4 + seed * 12.0));
        float curSize = mix(sVortex, sPortrait, settleEase) * appear;

        // Petal rotation: tumbles freely during storm -> settles aligned to hair/face/glasses tangent!
        float rotZ = mix(vAng * 1.6 + seed * 6.28, rotBase, settleEase);
        float rotX = mix(sin(lt * 3.1 + seed * 9.0) * 1.2, (wave1 + wave2) * 1.2 + rippleZ * 3.0, settleEase);
        float rotY = mix(cos(lt * 2.6 + seed * 7.0) * 1.1, wave2 * 0.9, settleEase);

        // Apply local rotation (Euler Z -> X -> Y) to sculpted mini petal quad
        vec3 lp = position * vec3(curSize * 1.18, curSize * 0.88, curSize);
        float cz = cos(rotZ), sz = sin(rotZ);
        lp = vec3(lp.x * cz - lp.y * sz, lp.x * sz + lp.y * cz, lp.z);
        float cx = cos(rotX), sx = sin(rotX);
        lp = vec3(lp.x, lp.y * cx - lp.z * sx, lp.y * sx + lp.z * cx);
        float cy = cos(rotY), sy = sin(rotY);
        lp = vec3(lp.x * cy + lp.z * sy, lp.y, -lp.x * sy + lp.z * cy);

        vec3 worldPos = centerPos + lp;

        // Convert sRGB JSON portrait petal colors cleanly to linear space (aStormColor comes from THREE.Color, already linear!)
        vec3 linBase = pow(max(aBaseColor, vec3(0.0)), vec3(2.2));
        vec3 linClosed = pow(max(aClosedColor, vec3(0.0)), vec3(2.2));
        vec3 linStorm = aStormColor;

        // Eye opening morph at t = 14.3s (only when her_closed.png was supplied)
        float openT = smoothstep(14.30, 14.68, uTime);
        vec3 pCol = mix(linBase, mix(linClosed, linBase, openT), uHasClosed * aEyeMask);
        // Storm colors swirl pink/gold/violet, transitioning smoothly into her exact photo colors
        vColor = mix(linStorm, pCol, smoothstep(0.28, 0.88, settleEase));
        vShimmer = 1.0 + rippleGlow + (0.06 * sin(uTime * 2.6 + seed * 24.0) * floatAmt);
        vAlpha = appear * (0.96 + 0.04 * settleEase);

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vShimmer;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float a = tex.a * vAlpha;
        if (a < 0.08) discard;
        // tex.rgb is already linear-decoded by Three.js SRGBColorSpace sampler!
        vec3 col = vColor * tex.rgb * vShimmer * 0.94;
        gl_FragColor = vec4(col, a);
      }
    `,
  });

  const portraitMesh = new THREE.InstancedMesh(portraitGeo, portraitMat, count);
  portraitMesh.frustumCulled = false;
  portraitMesh.renderOrder = 2;
  group.add(portraitMesh);

  // Companion Storm/Vortex Petals (4,200 lush hot-pink, magenta, molten gold & coral rose petals)
  // Fill 100% of the upper frame during 7.5-10.3s, kept safely away from camera lens so zero giant slabs clip!
  const STORM_COUNT = 4200;
  const sGeo = petalGeo.clone();
  const sParams = new Float32Array(STORM_COUNT * 4); // ang0, rad0, yOff, spin
  const sMeta = new Float32Array(STORM_COUNT * 4);   // size, speedY, seed, depthBias
  const sColor = new Float32Array(STORM_COUNT * 3);

  for (let i = 0; i < STORM_COUNT; i++) {
    sParams[i * 4] = rng() * Math.PI * 2;
    sParams[i * 4 + 1] = 0.25 + Math.pow(rng(), 0.78) * 7.8;
    // Spread vertically across the full portrait frustum including lower third above the caption & upper corners
    sParams[i * 4 + 2] = (rng() - 0.56) * 14.5;
    sParams[i * 4 + 3] = 2.0 + rng() * 3.0;

    sMeta[i * 4] = 0.16 + Math.pow(rng(), 1.25) * 0.18;
    sMeta[i * 4 + 1] = (rng() - 0.5) * 2.2;
    sMeta[i * 4 + 2] = rng();
    sMeta[i * 4 + 3] = -1.8 + rng() * 4.2;

    const c = STORM_PALETTE[Math.floor(rng() * STORM_PALETTE.length)];
    sColor[i * 3] = c.r;
    sColor[i * 3 + 1] = c.g;
    sColor[i * 3 + 2] = c.b;
  }

  sGeo.setAttribute('aVortex', new THREE.InstancedBufferAttribute(sParams, 4));
  sGeo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(sMeta, 4));
  sGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(sColor, 3));

  const stormMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: petalTex },
      uCenter: { value: PORTRAIT_CENTER.clone() },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aVortex;
      attribute vec4 aMeta;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uRippleTime;
      uniform vec3 uCenter;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vUv = uv;
        vColor = aColor;

        float vIn = smoothstep(7.25, 8.25, uTime);
        float vOut = 1.0 - smoothstep(10.05, 11.75, uTime);
        float vis = vIn * vOut;

        float lt = max(0.0, uTime - 7.25);
        float seed = aMeta.z;
        float ang = aVortex.x + lt * aVortex.w;
        float disperse = smoothstep(9.8, 11.8, uTime) * 6.5;
        float rad = aVortex.y * (0.45 + 0.55 * smoothstep(7.25, 9.1, uTime)) + disperse;
        vec3 cp = uCenter + vec3(
          cos(ang) * rad,
          aVortex.z + sin(lt * 1.9 + seed * 6.28) * 1.2 + aMeta.y * disperse * 0.15,
          clamp(sin(ang) * rad * 0.52 + aMeta.w * smoothstep(7.4, 9.2, uTime) * (1.0 - smoothstep(10.0, 11.5, uTime)), -6.5, 5.2)
        );

        float sz = aMeta.x * (0.4 + 0.85 * sin(smoothstep(7.25, 11.6, uTime) * 3.14159));
        float rz = ang * 1.8 + seed * 6.28;
        float rx = sin(lt * 3.5 + seed * 10.0) * 1.4;
        float ry = cos(lt * 2.8 + seed * 8.0) * 1.2;

        vec3 lp = position * vec3(sz * 1.22, sz * 0.86, sz);
        float cz = cos(rz), sZ = sin(rz);
        lp = vec3(lp.x * cz - lp.y * sZ, lp.x * sZ + lp.y * cz, lp.z);
        float cx = cos(rx), sx = sin(rx);
        lp = vec3(lp.x, lp.y * cx - lp.z * sx, lp.y * sx + lp.z * cx);
        float cy = cos(ry), sy = sin(ry);
        lp = vec3(lp.x * cy + lp.z * sy, lp.y, -lp.x * sy + lp.z * cy);

        vAlpha = vis * (0.86 + 0.14 * seed);
        gl_Position = projectionMatrix * viewMatrix * vec4(cp + lp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        if (vAlpha < 0.02) discard;
        vec4 tex = texture2D(uMap, vUv);
        float a = tex.a * vAlpha;
        if (a < 0.08) discard;
        // Subtle inner rim vignette + rich contrast so vortex reads lush & velvety, not flat pastel!
        float depthTone = 0.72 + 0.36 * vUv.y;
        gl_FragColor = vec4(vColor * tex.rgb * depthTone * 0.96, a);
      }
    `,
  });

  const stormMesh = new THREE.InstancedMesh(sGeo, stormMat, STORM_COUNT);
  stormMesh.frustumCulled = false;
  stormMesh.renderOrder = 3;
  group.add(stormMesh);

  function update(t) {
    portraitMat.uniforms.uTime.value = t;
    // Recycle ripple clock gently during post-finale live hold (>18.1s) in lockstep with landing butterflies!
    portraitMat.uniforms.uRippleTime.value = t > 18.1 ? 12.2 + ((t - 18.1) % 6.5) : t;
    stormMat.uniforms.uTime.value = t;
    portraitMesh.visible = t >= 7.2;
    stormMesh.visible = t >= 7.1 && t <= 12.1;
  }

  return { group, update, count, hasClosedEyes };
}
