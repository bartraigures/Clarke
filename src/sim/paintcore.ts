// The painter's pure core, shared by render/planettex.ts (which paints the
// globes) and sim/worldground.ts (which rebuilds the painted relief as the
// physical ground): the seed from a body's id, the random draws, the noise,
// the crater lattice's hashes, the cell walls, and which surface a body is
// painted as. One copy, so the two can never drift apart; changing anything
// here changes every painted planet AND its ground (worldground.test.ts
// compares the normal maps byte for byte, planettex.test.ts the textures).
// No DOM, no GPU.

/** Painted surface types. */
export type SurfaceType = 'airless' | 'desert' | 'temperate' | 'ocean' | 'ice' | 'lava' | 'gas' | 'icegiant' | 'generic';

/** A repeatable 32-bit seed from a body id. */
export function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** mulberry32, uniform in [0, 1). */
export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sol bodies that have no photograph installed, and what they are made of. */
export const SOL_SURFACE: Record<string, SurfaceType> = {
  pluto: 'ice', eris: 'ice', haumea: 'ice', makemake: 'ice', quaoar: 'ice', gonggong: 'ice', sedna: 'ice',
  enceladus: 'ice', miranda: 'ice', ariel: 'ice', triton: 'ice',
  ceres: 'airless', charon: 'airless', mimas: 'airless', tethys: 'airless', dione: 'airless', rhea: 'airless',
  iapetus: 'airless', umbriel: 'airless', titania: 'airless', oberon: 'airless', nereid: 'airless',
};

/**
 * Which surface a catalogue planet gets, from its kind words (stars.ts
 * classify: heat in molten/scorching/hot/warm/temperate/cold/frozen or none,
 * size in rocky/super-Earth/sub-Neptune/ice giant/gas giant/planet), its
 * equilibrium temperature and size (Earth radii). `roll` in [0, 1) picks among
 * the plausible ones.
 */
export function surfaceTypeFor(kind: string, temp: number | null, radiusEarth: number, roll: number): SurfaceType {
  const T = temp ?? 250;
  if (/gas giant/.test(kind)) return 'gas';
  if (/sub-Neptune/.test(kind)) return T > 220 && T < 360 && roll < 0.25 ? 'ocean' : 'icegiant';
  if (/ice giant/.test(kind)) return 'icegiant';
  if (/rocky|super-Earth/.test(kind)) {
    const small = radiusEarth < 0.55;
    if (/molten/.test(kind) || T > 1000) return 'lava';
    if (T > 400) return roll < 0.35 ? 'lava' : roll < 0.75 || !small ? 'desert' : 'airless';
    if (T > 320) return small ? (roll < 0.6 ? 'airless' : 'desert') : roll < 0.3 ? 'temperate' : roll < 0.85 ? 'desert' : 'airless';
    if (T > 200) {
      if (small) return roll < 0.6 ? 'airless' : 'desert';
      return roll < 0.55 ? 'temperate' : roll < 0.75 ? 'ocean' : roll < 0.92 ? 'desert' : 'ice';
    }
    if (T > 110) return small ? (roll < 0.7 ? 'airless' : 'ice') : roll < 0.45 ? 'desert' : roll < 0.8 ? 'ice' : 'airless';
    return roll < 0.6 ? 'ice' : 'airless';
  }
  return 'generic';
}

/** Seeded improved Perlin noise, roughly -1..1. */
export function makeNoise(seed: number): Noise {
  const r = rng(seed);
  const p = new Uint8Array(512);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (let i = 0; i < 256; i++) p[i + 256] = p[i];
  const grad = (h: number, x: number, y: number, z: number) => {
    const k = h & 15;
    const u = k < 8 ? x : y;
    const v = k < 4 ? y : k === 12 || k === 14 ? x : z;
    return ((k & 1) === 0 ? u : -u) + ((k & 2) === 0 ? v : -v);
  };
  return (x, y, z) => {
    let X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    x -= X; y -= Y; z -= Z;
    X &= 255; Y &= 255; Z &= 255;
    const u = x * x * x * (x * (x * 6 - 15) + 10);
    const v = y * y * y * (y * (y * 6 - 15) + 10);
    const w = z * z * z * (z * (z * 6 - 15) + 10);
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
    const B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    const x1 = x - 1, y1 = y - 1, z1 = z - 1;
    const a0 = grad(p[AA], x, y, z), a1 = grad(p[BA], x1, y, z);
    const b0 = grad(p[AB], x, y1, z), b1 = grad(p[BB], x1, y1, z);
    const c0 = grad(p[AA + 1], x, y, z1), c1 = grad(p[BA + 1], x1, y, z1);
    const d0 = grad(p[AB + 1], x, y1, z1), d1 = grad(p[BB + 1], x1, y1, z1);
    const l0 = a0 + u * (a1 - a0), l1 = b0 + u * (b1 - b0);
    const l2 = c0 + u * (c1 - c0), l3 = d0 + u * (d1 - d0);
    const m0 = l0 + v * (l1 - l0), m1 = l2 + v * (l3 - l2);
    return m0 + w * (m1 - m0);
  };
}

export type Noise = (x: number, y: number, z: number) => number;

/** Fractal sum of octaves, normalised so its spread stays about that of one octave. */
export function fbm(n: Noise, x: number, y: number, z: number, octaves: number, gain = 0.5): number {
  let sum = 0, amp = 1, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * n(x * f + o * 19.1, y * f - o * 7.3, z * f + o * 3.7);
    norm += amp;
    amp *= gain;
    f *= 2.02;
  }
  return sum / norm;
}

/** Sharp ridges (1 on the crest) from noise, summed over octaves. */
export function ridged(n: Noise, x: number, y: number, z: number, octaves: number): number {
  let sum = 0, amp = 1, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    const v = 1 - Math.abs(n(x * f + o * 11.3, y * f + o * 5.9, z * f - o * 8.1));
    sum += amp * v * v;
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The value below which `frac` of a field's samples over the sphere lie. */
export function quantile(field: Noise, frac: number, seed: number): number {
  const r = rng(seed);
  const s: number[] = [];
  for (let k = 0; k < 1500; k++) {
    const z = 2 * r() - 1, a = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
    s.push(field(q * Math.cos(a), z, q * Math.sin(a)));
  }
  s.sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(frac * s.length)))];
}

export function hash4(x: number, y: number, z: number, w: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ Math.imul(w, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  return (h ^ (h >>> 15)) >>> 0;
}
export const remix = (h: number) => {
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
};

/** Crater sizes worth drawing at this resolution: [cells per radius, density]. */
export const craterScales = (width: number, density: number): [number, number][] => {
  const s: [number, number][] = [[2.2, 0.55 * density], [5.5, 0.6 * density], [14, 0.65 * density]];
  if (width >= 1024) s.push([34, 0.7 * density]);
  return s;
};

/** Distance to the nearest cell wall of a jittered 3D grid (Worley F2 - F1), in cell units. */
export function cellEdge(x: number, y: number, z: number, salt: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let f1 = 9, f2 = 9;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
    const cx = ix + dx, cy = iy + dy, cz = iz + dz;
    const h = hash4(cx, cy, cz, salt);
    const ex = cx + 0.15 + 0.7 * (h & 1023) / 1024 - x, ey = cy + 0.15 + 0.7 * ((h >>> 10) & 1023) / 1024 - y, ez = cz + 0.15 + 0.7 * ((h >>> 20) & 1023) / 1024 - z;
    const d = ex * ex + ey * ey + ez * ez;
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return Math.sqrt(f2) - Math.sqrt(f1);
}
