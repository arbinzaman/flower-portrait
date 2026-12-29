import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { lerp, smoothstep } from './prng.js';

/**
 * Dreamy soft-focus / tilt-shift depth-of-field pass (active during the garden close-ups,
 * fading smoothly to 0 so the floating petal portrait stays razor-sharp).
 * Also adds a very gentle radial cinematic glow vignette.
 */
const DreamyLensShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1080, 1920) },
    uBlurAmount: { value: 0.0 },
    uFocusY: { value: 0.64 },
    uVignette: { value: 0.25 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uBlurAmount;
    uniform float uFocusY;
    uniform float uVignette;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);

      if (uBlurAmount > 0.002) {
        // Soft tilt-shift bokeh blur strongest at very top & bottom edges of the 3D scene
        float distFromFocus = abs(vUv.y - uFocusY);
        float coc = smoothstep(0.14, 0.44, distFromFocus) * uBlurAmount;
        if (coc > 0.002) {
          vec2 px = (1.0 / uResolution) * (coc * 5.2);
          vec3 acc = base.rgb * 0.20;
          acc += texture2D(tDiffuse, vUv + vec2( px.x,  0.0)).rgb * 0.12;
          acc += texture2D(tDiffuse, vUv + vec2(-px.x,  0.0)).rgb * 0.12;
          acc += texture2D(tDiffuse, vUv + vec2( 0.0,  px.y)).rgb * 0.12;
          acc += texture2D(tDiffuse, vUv + vec2( 0.0, -px.y)).rgb * 0.12;
          acc += texture2D(tDiffuse, vUv + vec2( px.x * 0.7,  px.y * 0.7)).rgb * 0.08;
          acc += texture2D(tDiffuse, vUv + vec2(-px.x * 0.7,  px.y * 0.7)).rgb * 0.08;
          acc += texture2D(tDiffuse, vUv + vec2( px.x * 0.7, -px.y * 0.7)).rgb * 0.08;
          acc += texture2D(tDiffuse, vUv + vec2(-px.x * 0.7, -px.y * 0.7)).rgb * 0.08;
          base.rgb = mix(base.rgb, acc, smoothstep(0.0, 0.45, coc));
        }
      }

      // Subtle dreamy vignette around upper edges (bottom is handled cleanly by CSS overlay gradient)
      vec2 centered = (vUv - vec2(0.5, 0.65)) * vec2(1.0, 0.9);
      float vig = 1.0 - dot(centered, centered) * uVignette;
      base.rgb *= clamp(vig, 0.72, 1.0);

      gl_FragColor = base;
    }
  `,
};

export function createPostProcessing(renderer, scene, camera, width = 1080, height = 1920) {
  const isHighRes = width * height > 3_000_000;
  const maxSamples = renderer.capabilities.maxSamples || 0;
  const renderTarget = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    samples: isHighRes ? 0 : Math.min(4, maxSamples),
  });

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setSize(width, height);
  composer.setPixelRatio(1);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const lensPass = new ShaderPass(DreamyLensShader);
  lensPass.uniforms.uResolution.value.set(width, height);
  composer.addPass(lensPass);

  // Lush soft bloom for glowing fairy flowers, neon butterflies, moon halo & subtle petal shimmer
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    0.72, // strength (dynamically tuned per timeline phase)
    0.68, // radius
    0.54  // threshold
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  function update(t) {
    // Dynamic bloom tuning for true HDR linear pipeline: dreamy glowing highlights, crisp shadows & sharp portrait!
    const gardenToVortex = smoothstep(7.0, 8.8, t);
    const vortexToPortrait = smoothstep(10.0, 12.2, t);

    // Keep the garden vibrant & crisp without white bloom blowout over daisies
    let bloomStrength = lerp(0.38, 0.50, smoothstep(1.2, 4.5, t));
    bloomStrength = lerp(bloomStrength, 0.44, gardenToVortex);
    bloomStrength = lerp(bloomStrength, 0.24, vortexToPortrait);
    bloomPass.strength = bloomStrength;

    bloomPass.threshold = lerp(0.86, 0.86, vortexToPortrait);
    bloomPass.radius = lerp(0.54, 0.48, vortexToPortrait);

    // Dreamy tilt-shift DoF strongest during close-up garden (2.0-7.5s), off during portrait (10s+)
    const dofIn = smoothstep(1.2, 3.0, t);
    const dofOut = 1.0 - smoothstep(7.2, 9.5, t);
    lensPass.uniforms.uBlurAmount.value = dofIn * dofOut * 0.68;
    lensPass.uniforms.uFocusY.value = lerp(0.60, 0.68, smoothstep(4.5, 6.8, t));
  }

  function resize(w, h) {
    const rw = Math.max(1, Math.round(w));
    const rh = Math.max(1, Math.round(h));
    composer.setSize(rw, rh);
    bloomPass.setSize(rw, rh);
    lensPass.uniforms.uResolution.value.set(rw, rh);
  }

  return { composer, update, resize, bloomPass, lensPass };
}
