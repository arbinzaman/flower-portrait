import * as THREE from 'three';
import { clamp, easeInOutCubic, lerp, smoothstep } from './prng.js';

export const PORTRAIT_CENTER = new THREE.Vector3(0, 14.0, 0);

/**
 * Deterministic timeline camera rig supporting BOTH:
 *  - Reel / capture mode (isReel=true): exact 1080x1920 vertical layout with view offset above code panel
 *  - Website mode (isReel=false): full-bleed responsive viewport framing across desktop & mobile
 */
export function createCameraRig(width = 1080, height = 1920, isReel = true) {
  const camera = new THREE.PerspectiveCamera(44, width / height, 0.12, 240);
  let vpWidth = width;
  let vpHeight = height;
  let reelMode = isReel;

  function setViewport(w, h, useReel = reelMode) {
    vpWidth = Math.max(1, w);
    vpHeight = Math.max(1, h);
    reelMode = useReel;
    camera.aspect = vpWidth / vpHeight;
    if (reelMode) {
      camera.setViewOffset(1080, 1920, 0, 290, 1080, 1920);
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
  }
  setViewport(width, height, isReel);

  const pos = new THREE.Vector3();
  const target = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  function update(t) {
    const aspect = vpWidth / vpHeight;
    // Adaptive heights/distances so both desktop (16:10) and phone (9:19) frame heart & portrait cleanly
    const heartY0 = reelMode ? 45.0 : Math.max(33.5, 22.8 / aspect);
    const heartY1 = heartY0 - (reelMode ? 1.8 : 1.4);
    const portraitZ = reelMode ? 13.6 : Math.max(10.8, 6.8 / aspect);
    const targetShiftY = reelMode ? -0.12 : -0.34;
    const heartShiftZ = reelMode ? 0.0 : 0.85;

    if (t <= 1.0) {
      // Top-down majestic heart view showing the COMPLETE white-daisy heart with generous margin
      const u = clamp(t / 1.0, 0, 1);
      const y = lerp(heartY0, heartY1, u * u);
      const z = lerp(0.25, 0.55, u) + heartShiftZ;
      const x = Math.sin(u * Math.PI * 0.5) * 0.25;
      pos.set(x, y, z);
      target.set(0, 0.0, heartShiftZ);
      up.set(0, 1, 0);
    } else if (t <= 5.0) {
      // Smooth 1 full turn descending spiral down to intimate flower level (y≈1.45 at 4.0s)
      const u = clamp((t - 1.0) / 4.0, 0, 1);
      const ePos = easeInOutCubic(u);
      const angle = u * Math.PI * 2.0; // EXACTLY 1 full turn!

      const radius = Math.sin(u * Math.PI) * 8.4 + lerp(0.55, 4.75, ePos);
      const y = lerp(heartY1, 1.38, Math.pow(u, 0.30));

      const cx = Math.sin(angle) * radius;
      const cz = Math.cos(angle) * radius + lerp(0.0, 1.65, ePos);
      pos.set(cx, y, cz);

      const lookX = -Math.sin(angle) * lerp(0, 0.3, ePos);
      const lookY = lerp(0.0, 2.05, Math.pow(u, 0.46));
      const lookZ = lerp(heartShiftZ, -3.4, Math.pow(u, 0.60));
      target.set(lookX, lookY, lookZ);
      up.set(0, 1, 0);
    } else if (t <= 7.5) {
      const u = clamp((t - 5.0) / 2.5, 0, 1);
      const eu = easeInOutCubic(u);
      const cx = Math.sin(u * Math.PI * 0.5) * 0.35;
      const cy = lerp(1.38, 1.95, eu);
      const cz = lerp(6.1, 4.4, eu);
      pos.set(cx, cy, cz);

      target.set(lerp(0.0, 1.15, eu), lerp(2.05, 6.2, eu), lerp(-3.4, -9.5, eu));
      up.set(0, 1, 0);
    } else if (t <= 10.3) {
      // Sweeps upward into starry vortex staging space while pink & gold petals fill the screen
      const u = clamp((t - 7.5) / 2.8, 0, 1);
      const eu = easeInOutCubic(u);
      const swirlX = Math.sin(u * Math.PI) * 1.4;
      pos.set(
        lerp(0.35, 0.0, eu) + swirlX,
        lerp(1.95, PORTRAIT_CENTER.y, eu),
        lerp(4.4, portraitZ + 0.9, eu)
      );
      target.set(
        lerp(1.15, 0.0, eu),
        lerp(6.2, PORTRAIT_CENTER.y + targetShiftY, eu),
        lerp(-9.5, 0.0, eu)
      );
      up.set(0, 1, 0);
    } else if (t <= 12.0) {
      // Settles cleanly so her FULL head, hair, shoulders & surrounding butterflies float majestically
      const u = clamp((t - 10.3) / 1.7, 0, 1);
      const eu = easeInOutCubic(u);
      pos.set(
        0.0,
        PORTRAIT_CENTER.y + lerp(0.18, -0.05, eu),
        lerp(portraitZ + 0.9, portraitZ, eu)
      );
      target.set(0, PORTRAIT_CENTER.y + targetShiftY, 0);
      up.set(0, 1, 0);
    } else {
      // 12.0s+: Serene floating micro-parallax sway around her portrait
      const u = t - 12.0;
      const swayX = Math.sin(u * 0.62) * 0.28;
      const swayY = Math.sin(u * 0.44 + 0.7) * 0.10;
      const swayZ = Math.cos(u * 0.35) * 0.16;
      pos.set(swayX, PORTRAIT_CENTER.y - 0.05 + swayY, portraitZ + swayZ);
      target.set(0, PORTRAIT_CENTER.y + targetShiftY, 0);
      up.set(0, 1, 0);
    }

    camera.position.copy(pos);
    camera.up.copy(up);
    camera.lookAt(target);
    camera.updateMatrixWorld();

    const vortexWiden = Math.sin(clamp((t - 7.5) / 2.8, 0, 1) * Math.PI) * 5.0;
    const portraitFov = smoothstep(10.0, 12.0, t) * -2.0;
    const targetFov = 44.0 + vortexWiden + portraitFov;
    if (Math.abs(camera.fov - targetFov) > 0.01) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }
  }

  return { camera, update, setViewport, PORTRAIT_CENTER };
}
