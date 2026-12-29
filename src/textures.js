import * as THREE from 'three';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finalizeTexture(canvas, { srgb = true, clamp = true } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Rich translucent organic RGBA flower petal texture with true rounded botanical silhouette
 * (transparent outside the curved tip & tapered base), delicate radial veins, and luminous rim.
 * Used on 3D curved flower petals so petals NEVER look polygonal/angular up close.
 */
export function createPetalVeinTexture() {
  const w = 256;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  // True rounded organic petal silhouette (base at bottom y=h, rounded tip at top y=0)
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.99);
  ctx.bezierCurveTo(w * 0.24, h * 0.95, w * 0.04, h * 0.58, w * 0.07, h * 0.28);
  ctx.bezierCurveTo(w * 0.10, h * 0.08, w * 0.30, h * 0.01, w * 0.50, h * 0.025);
  ctx.bezierCurveTo(w * 0.70, h * 0.01, w * 0.90, h * 0.08, w * 0.93, h * 0.28);
  ctx.bezierCurveTo(w * 0.96, h * 0.58, w * 0.76, h * 0.95, w * 0.5, h * 0.99);
  ctx.closePath();
  ctx.clip();

  // Soft velvety gradient from warmer shaded base (throat) to luminous translucent tip
  const g = ctx.createLinearGradient(0, h, 0, 0);
  g.addColorStop(0.0, 'rgba(155, 138, 146, 1.0)');
  g.addColorStop(0.24, 'rgba(222, 214, 224, 1.0)');
  g.addColorStop(0.66, 'rgba(248, 246, 250, 1.0)');
  g.addColorStop(1.0, 'rgba(255, 255, 255, 1.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Subtle longitudinal silk veins radiating from base
  ctx.lineCap = 'round';
  for (let i = -8; i <= 8; i++) {
    const t = i / 8;
    ctx.beginPath();
    ctx.moveTo(w * 0.5 + t * 14, h * 0.99);
    ctx.quadraticCurveTo(w * 0.5 + t * 58, h * 0.52, w * 0.5 + t * 102, h * 0.06);
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(255,255,255,0.24)' : 'rgba(165,148,175,0.14)';
    ctx.lineWidth = i === 0 ? 3.5 : 1.8;
    ctx.stroke();
  }

  // Soft translucent inner rim highlight
  const edgeGlow = ctx.createRadialGradient(w * 0.5, h * 0.46, w * 0.22, w * 0.5, h * 0.46, w * 0.52);
  edgeGlow.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  edgeGlow.addColorStop(0.76, 'rgba(255,255,255,0.10)');
  edgeGlow.addColorStop(1.0, 'rgba(255,255,255,0.38)');
  ctx.fillStyle = edgeGlow;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  return finalizeTexture(c, { srgb: true, clamp: true });
}

/**
 * Wider, soft-notched rose/blossom petal silhouette for the 7,857-petal floating portrait & 9s vortex.
 */
export function createPortraitPetalTexture() {
  const s = 128;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, s, s);

  ctx.save();
  ctx.translate(s * 0.5, s * 0.5);

  // Lush broad rose/blossom petal with gentle organic heart-notch at outer tip
  ctx.beginPath();
  ctx.moveTo(-s * 0.42, 0);
  ctx.bezierCurveTo(-s * 0.40, -s * 0.34, -s * 0.05, -s * 0.44, s * 0.22, -s * 0.36);
  ctx.bezierCurveTo(s * 0.42, -s * 0.29, s * 0.46, -s * 0.11, s * 0.34, 0);
  ctx.bezierCurveTo(s * 0.46, s * 0.11, s * 0.42, s * 0.29, s * 0.22, s * 0.36);
  ctx.bezierCurveTo(-s * 0.05, s * 0.44, -s * 0.40, s * 0.34, -s * 0.42, 0);
  ctx.closePath();

  const grad = ctx.createRadialGradient(-s * 0.10, -s * 0.04, s * 0.05, 0, 0, s * 0.50);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.55, 'rgba(246, 240, 248, 0.99)');
  grad.addColorStop(0.84, 'rgba(220, 210, 226, 0.95)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Delicate center vein crease
  ctx.beginPath();
  ctx.moveTo(-s * 0.34, 0);
  ctx.quadraticCurveTo(0, -s * 0.02, s * 0.26, 0);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = 2.0;
  ctx.stroke();

  // Soft curved inner edge glow
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
  ctx.lineWidth = 2.0;
  ctx.stroke();
  ctx.restore();

  return finalizeTexture(c, { srgb: true, clamp: true });
}

/**
 * Right half-wing texture for neon-outlined flapping butterflies.
 * Wing spans UV x: [0..1] (body at x=0, outer tip at x=1), y: [0..1].
 * Returns white/alpha luminance mask + bright neon veins/border so per-instance color tints vibrantly.
 */
export function createButterflyWingTexture() {
  const w = 256;
  const h = 384;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const drawWingOutline = (pathOnly = false) => {
    // Upper forewing
    ctx.beginPath();
    ctx.moveTo(6, h * 0.48);
    ctx.bezierCurveTo(18, h * 0.25, w * 0.42, h * 0.02, w * 0.88, h * 0.08);
    ctx.bezierCurveTo(w * 0.99, h * 0.14, w * 0.94, h * 0.34, w * 0.72, h * 0.44);
    ctx.bezierCurveTo(w * 0.56, h * 0.50, w * 0.26, h * 0.52, 8, h * 0.50);
    ctx.closePath();
    if (!pathOnly) ctx.fill();

    // Lower hindwing
    ctx.beginPath();
    ctx.moveTo(8, h * 0.51);
    ctx.bezierCurveTo(w * 0.36, h * 0.49, w * 0.68, h * 0.54, w * 0.76, h * 0.68);
    ctx.bezierCurveTo(w * 0.82, h * 0.82, w * 0.62, h * 0.96, w * 0.34, h * 0.91);
    ctx.bezierCurveTo(w * 0.16, h * 0.87, 10, h * 0.70, 6, h * 0.54);
    ctx.closePath();
    if (!pathOnly) ctx.fill();
  };

  // Translucent stained-glass membrane fill
  const mem = ctx.createLinearGradient(0, h * 0.1, w, h * 0.85);
  mem.addColorStop(0.0, 'rgba(255, 255, 255, 0.78)');
  mem.addColorStop(0.45, 'rgba(218, 224, 255, 0.46)');
  mem.addColorStop(1.0, 'rgba(255, 240, 255, 0.72)');
  ctx.fillStyle = mem;
  drawWingOutline(false);

  // Soft outer neon rim glow (layered strokes)
  const strokes = [
    { width: 18, color: 'rgba(255, 255, 255, 0.22)' },
    { width: 9, color: 'rgba(255, 255, 255, 0.55)' },
    { width: 3.5, color: 'rgba(255, 255, 255, 1.0)' },
  ];
  for (const s of strokes) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width;
    ctx.lineJoin = 'round';
    // Forewing outline
    ctx.beginPath();
    ctx.moveTo(6, h * 0.48);
    ctx.bezierCurveTo(18, h * 0.25, w * 0.42, h * 0.02, w * 0.88, h * 0.08);
    ctx.bezierCurveTo(w * 0.99, h * 0.14, w * 0.94, h * 0.34, w * 0.72, h * 0.44);
    ctx.bezierCurveTo(w * 0.56, h * 0.50, w * 0.26, h * 0.52, 8, h * 0.50);
    ctx.closePath();
    ctx.stroke();

    // Hindwing outline
    ctx.beginPath();
    ctx.moveTo(8, h * 0.51);
    ctx.bezierCurveTo(w * 0.36, h * 0.49, w * 0.68, h * 0.54, w * 0.76, h * 0.68);
    ctx.bezierCurveTo(w * 0.82, h * 0.82, w * 0.62, h * 0.96, w * 0.34, h * 0.91);
    ctx.bezierCurveTo(w * 0.16, h * 0.87, 10, h * 0.70, 6, h * 0.54);
    ctx.closePath();
    ctx.stroke();
  }

  // Luminous wing veins radiating from thorax
  const foreVeins = [
    [w * 0.32, h * 0.24, w * 0.74, h * 0.11],
    [w * 0.42, h * 0.30, w * 0.86, h * 0.17],
    [w * 0.46, h * 0.36, w * 0.83, h * 0.28],
    [w * 0.40, h * 0.43, w * 0.71, h * 0.39],
  ];
  const hindVeins = [
    [w * 0.30, h * 0.59, w * 0.66, h * 0.63],
    [w * 0.32, h * 0.67, w * 0.68, h * 0.78],
    [w * 0.26, h * 0.74, w * 0.48, h * 0.88],
    [w * 0.18, h * 0.75, w * 0.28, h * 0.88],
  ];
  ctx.lineCap = 'round';
  for (const [cx1, cy1, ex, ey] of foreVeins) {
    ctx.beginPath();
    ctx.moveTo(8, h * 0.48);
    ctx.quadraticCurveTo(cx1, cy1, ex, ey);
    ctx.strokeStyle = 'rgba(255,255,255,0.40)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 2.6;
    ctx.stroke();
  }
  for (const [cx1, cy1, ex, ey] of hindVeins) {
    ctx.beginPath();
    ctx.moveTo(8, h * 0.53);
    ctx.quadraticCurveTo(cx1, cy1, ex, ey);
    ctx.strokeStyle = 'rgba(255,255,255,0.36)';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 2.3;
    ctx.stroke();
  }

  // Sparkling marginal dots (classic magical butterfly motif)
  const dots = [
    [w * 0.82, h * 0.13, 6],
    [w * 0.88, h * 0.21, 5],
    [w * 0.83, h * 0.29, 4.5],
    [w * 0.72, h * 0.37, 4],
    [w * 0.68, h * 0.68, 5],
    [w * 0.66, h * 0.79, 5],
    [w * 0.52, h * 0.86, 4.5],
    [w * 0.36, h * 0.86, 4],
  ];
  for (const [dx, dy, dr] of dots) {
    ctx.beginPath();
    ctx.arc(dx, dy, dr, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.fill();
  }

  return finalizeTexture(c, { srgb: true, clamp: true });
}

/**
 * Luminous full moon texture with soft organic maria and dreamy feathered limb.
 */
export function createMoonTexture() {
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const cx = s * 0.5;
  const cy = s * 0.5;
  const r = s * 0.34;

  // Soft outer corona
  const corona = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, s * 0.5);
  corona.addColorStop(0.0, 'rgba(255, 252, 255, 1.0)');
  corona.addColorStop(0.45, 'rgba(232, 236, 255, 0.42)');
  corona.addColorStop(0.75, 'rgba(182, 198, 255, 0.12)');
  corona.addColorStop(1.0, 'rgba(140, 160, 255, 0.0)');
  ctx.fillStyle = corona;
  ctx.fillRect(0, 0, s, s);

  // Moon disc clipped
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  const disc = ctx.createRadialGradient(cx - r * 0.18, cy - r * 0.18, r * 0.08, cx, cy, r * 1.05);
  disc.addColorStop(0.0, '#ffffff');
  disc.addColorStop(0.62, '#f3f2ff');
  disc.addColorStop(1.0, '#cfd4f2');
  ctx.fillStyle = disc;
  ctx.fillRect(0, 0, s, s);

  // Subtle painted craters / maria
  const spots = [
    [-0.22, -0.10, 0.24, 0.10],
    [0.18, -0.18, 0.18, 0.08],
    [-0.08, 0.22, 0.28, 0.09],
    [0.24, 0.15, 0.22, 0.07],
    [0.02, -0.02, 0.14, 0.06],
    [-0.30, 0.18, 0.14, 0.06],
  ];
  for (const [ox, oy, sr, a] of spots) {
    const g = ctx.createRadialGradient(cx + ox * r, cy + oy * r, 0, cx + ox * r, cy + oy * r, sr * r);
    g.addColorStop(0.0, `rgba(162, 168, 206, ${a})`);
    g.addColorStop(1.0, 'rgba(162, 168, 206, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx + ox * r, cy + oy * r, sr * r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  return finalizeTexture(c, { srgb: true, clamp: true });
}

/**
 * Smooth radial halo texture for moon aura, soft bokeh glints, and fairy glow.
 */
export function createSoftGlowTexture() {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const cx = s * 0.5;
  const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
  g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.22, 'rgba(255,244,255,0.65)');
  g.addColorStop(0.50, 'rgba(220,210,255,0.22)');
  g.addColorStop(0.78, 'rgba(170,175,255,0.05)');
  g.addColorStop(1.0, 'rgba(140,150,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return finalizeTexture(c, { srgb: true, clamp: true });
}
