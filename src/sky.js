import * as THREE from 'three';
import { mulberry32, smoothstep } from './prng.js';
import { createMoonTexture, createSoftGlowTexture } from './textures.js';

export function createSkySystem() {
  const group = new THREE.Group();
  const rng = mulberry32(88421);

  // 1) Deep cosmic navy sky dome with subtle violet/magenta night horizon sheen
  const skyGeo = new THREE.SphereGeometry(140, 32, 24);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uNightMix: { value: 0.5 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNightMix;
      varying vec3 vWorldDir;

      void main() {
        float h = clamp(vWorldDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 zenith = pow(vec3(0.015, 0.020, 0.082), vec3(2.2));
        vec3 mid = pow(vec3(0.028, 0.036, 0.130), vec3(2.2));
        vec3 horizon = pow(vec3(0.072, 0.042, 0.155), vec3(2.2));

        vec3 col = mix(horizon, mid, smoothstep(0.32, 0.65, h));
        col = mix(col, zenith, smoothstep(0.58, 0.98, h));

        // Subtle drifting violet-magenta nebula sheen high in the night sky
        float neb = sin(vWorldDir.x * 3.1 + 0.8) * cos(vWorldDir.z * 2.4 - 0.5) * 0.5 + 0.5;
        neb *= smoothstep(0.38, 0.78, h);
        col += pow(vec3(0.11, 0.03, 0.16), vec3(2.2)) * neb * (0.35 + 0.65 * uNightMix);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyDome);

  // 2) 4,000 twinkling stars distributed across the celestial dome & portrait backdrop
  const starCount = 4000;
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  const starSize = new Float32Array(starCount);
  const starSeed = new Float32Array(starCount);

  const starPalette = [
    new THREE.Color('#ffffff'),
    new THREE.Color('#e6edff'),
    new THREE.Color('#ffe9d6'),
    new THREE.Color('#f7d8ff'),
    new THREE.Color('#c8dcff'),
  ];

  for (let i = 0; i < starCount; i++) {
    // Full spherical shell skewed slightly upward + behind portrait (-Z)
    const u = rng();
    const v = rng();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(1.0 - v * 1.65); // cover sky + around horizon
    const rad = 62 + rng() * 58;
    const x = rad * Math.sin(phi) * Math.cos(theta);
    const y = rad * Math.cos(phi) + 8.0;
    const z = rad * Math.sin(phi) * Math.sin(theta);

    starPos[i * 3] = x;
    starPos[i * 3 + 1] = y;
    starPos[i * 3 + 2] = z;

    const base = starPalette[Math.floor(rng() * starPalette.length)];
    const bright = 0.65 + rng() * 0.55;
    starCol[i * 3] = base.r * bright;
    starCol[i * 3 + 1] = base.g * bright;
    starCol[i * 3 + 2] = base.b * bright;

    // Power-law size so most stars are crisp pinpoints and a few gleam larger
    const p = Math.pow(rng(), 3.2);
    starSize[i] = 2.4 + p * 9.0;
    starSize[i] = Math.min(starSize[i], 11.4);
    starSeed[i] = rng();
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(starCol, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));
  starGeo.setAttribute('aSeed', new THREE.BufferAttribute(starSeed, 1));

  const starMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aSeed;
      uniform float uTime;
      varying vec3 vColor;
      varying float vTwinkle;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float tw = 0.58 + 0.42 * sin(uTime * (2.2 + aSeed * 5.4) + aSeed * 62.83);
        vTwinkle = tw;
        vColor = aColor;
        gl_PointSize = aSize * (105.0 / max(-mvPosition.z, 10.0)) * (0.85 + 0.3 * tw);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vTwinkle;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float core = exp(-d * d * 26.0);
        float halo = exp(-d * d * 7.5) * 0.45;
        float a = (core + halo) * vTwinkle * uOpacity;
        gl_FragColor = vec4(vColor * (1.0 + core * 0.4), a);
      }
    `,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  group.add(stars);

  // 3) Glowing Full Moon & Atmospheric Halo (appears during 5.0–7.5s, fades out cleanly for portrait)
  const moonTex = createMoonTexture();
  const glowTex = createSoftGlowTexture();

  const moonMat = new THREE.SpriteMaterial({
    map: moonTex,
    color: new THREE.Color(1.0, 0.98, 1.0),
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    fog: false,
  });
  const moonSprite = new THREE.Sprite(moonMat);
  moonSprite.position.set(14, 18, -56);
  moonSprite.scale.set(22, 22, 1);
  group.add(moonSprite);

  const haloMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: new THREE.Color('#c8ceff'),
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const moonHalo = new THREE.Sprite(haloMat);
  moonHalo.position.copy(moonSprite.position);
  moonHalo.scale.set(58, 58, 1);
  group.add(moonHalo);

  // Soft portrait backdrop glow (subtle deep magenta/violet nebula halo right behind her hair)
  const portraitGlowMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: new THREE.Color('#6a2278'),
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const portraitGlow = new THREE.Sprite(portraitGlowMat);
  portraitGlow.position.set(0, 14.0, -3.5);
  portraitGlow.scale.set(11.5, 13.0, 1);
  group.add(portraitGlow);

  function update(t) {
    skyMat.uniforms.uTime.value = t;
    // Stars fade gently in around 4.2–5.8s and stay shimmering through the portrait finale
    const starFadeIn = smoothstep(3.8, 5.8, t);
    const portraitStarLift = smoothstep(10.0, 12.0, t);
    starMat.uniforms.uOpacity.value = Math.max(starFadeIn * 0.95, portraitStarLift * 0.92);
    skyMat.uniforms.uNightMix.value = smoothstep(2.5, 6.0, t);

    // Moon rises into view during 4.8–7.5s, fades gently as vortex overtakes the sky
    const moonIn = smoothstep(4.8, 6.8, t);
    const moonOut = 1.0 - smoothstep(8.1, 9.6, t);
    const moonVis = moonIn * moonOut;
    moonSprite.visible = moonVis > 0.005;
    moonHalo.visible = moonVis > 0.005;
    moonMat.opacity = moonVis * 0.92;
    haloMat.opacity = moonVis * 0.26;
    moonSprite.scale.set(14, 14, 1);
    moonHalo.scale.set(34, 34, 1);
    // Subtle moon lift
    moonSprite.position.set(6.2 + (1 - moonIn) * 3.0, 17.5 + moonIn * 3.5, -52);
    moonHalo.position.copy(moonSprite.position);

    // Soft violet/rose halo behind her floating petal portrait (10.8–18.1s)
    const pGlow = smoothstep(10.8, 12.4, t);
    portraitGlow.visible = pGlow > 0.005;
    portraitGlowMat.opacity = pGlow * 0.24;
  }

  return { group, update };
}
