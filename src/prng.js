// Deterministic PRNG & math utilities — zero Math.random() anywhere.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(x, min = 0, max = 1) {
  return x < min ? min : x > max ? max : x;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(edge1 - edge0, 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

export function smootherstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(edge1 - edge0, 1e-6), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function easeInOutCubic(t) {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutQuart(t) {
  t = clamp(t, 0, 1);
  return 1 - Math.pow(1 - t, 4);
}

export function easeInOutQuad(t) {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

export function easeOutCubic(t) {
  t = clamp(t, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

export function fract(x) {
  return x - Math.floor(x);
}

export function hash1(n) {
  return fract(Math.sin(n * 127.1 + 311.7) * 43758.5453123);
}

// Parametric heart centered near origin. Returns {x, z} with tip pointing +Z (bottom in top-down view).
export function heartPoint(theta, scale = 0.56) {
  const s = Math.sin(theta);
  const x = 16 * s * s * s * scale;
  const z = -(13 * Math.cos(theta) - 5 * Math.cos(2 * theta) - 2 * Math.cos(3 * theta) - Math.cos(4 * theta)) * scale;
  return { x, z: z - 0.6 * scale };
}
