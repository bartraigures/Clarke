// Painted surfaces for globes that have no photograph: every planet of another
// star, and the dwarf planets and mid-sized moons of Sol that no map is
// installed for. Each is painted from seeded noise evaluated on the unit
// sphere at every texel, so there is no seam at longitude 0 and no pinching at
// the poles, and the seed comes from the body's id, so a planet always looks
// the same while two planets of one type differ (palette, sea level, band
// count, crater density...).
//
// The painter works on plain byte arrays (no DOM, no GPU) and is a generator
// that yields after every row, so the caller can spread the work across
// frames. Rows run south to north, the order a THREE.DataTexture expects
// (row 0 is v = 0, which on THREE.SphereGeometry is the -y pole).
import * as THREE from 'three/webgpu';
import type { BodyDef } from '../sim/sol';

export type SurfaceType = 'airless' | 'desert' | 'temperate' | 'ocean' | 'ice' | 'lava' | 'gas' | 'icegiant' | 'generic';
export const SURFACE_TYPES: SurfaceType[] = ['airless', 'desert', 'temperate', 'ocean', 'ice', 'lava', 'gas', 'icegiant', 'generic'];

export interface SurfaceSpec {
  seed: number;
  type: SurfaceType;
  /** The body's flat colour; the painted map's mean is pulled towards it, by `tint` (0..1). */
  color: number;
  tint?: number;
  /** Equilibrium temperature, K. */
  temp?: number | null;
}

/** RGBA byte images, `width` x `width / 2`, rows south to north. */
export interface SurfaceImages {
  width: number;
  height: number;
  map: Uint8ClampedArray;
  /** Tangent-space normal map (x east, y north). */
  normal?: Uint8ClampedArray;
  emissive?: Uint8ClampedArray;
  roughness?: Uint8ClampedArray;
  /** Cloud cover, grey, for an alphaMap on a separate shell. */
  clouds?: Uint8ClampedArray;
}

export interface SurfaceTextures {
  map: THREE.DataTexture;
  normal?: THREE.DataTexture;
  emissive?: THREE.DataTexture;
  roughness?: THREE.DataTexture;
  clouds?: THREE.DataTexture;
}

// ---------------------------------------------------------------- choosing a surface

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
function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sol bodies that have no photograph installed, and what they are made of. */
const SOL_SURFACE: Record<string, SurfaceType> = {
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

/** The painted surface for a body, or null if it has a photograph (or is a star). */
export function surfaceFor(def: BodyDef): SurfaceSpec | null {
  if (def.kind === 'star' || def.kind === 'station' || def.kind === 'ship') return null;
  const seed = seedOf(def.id);
  if (def.surface) {
    const roll = rng(seed ^ 0x5bd1e995)();
    const type = surfaceTypeFor(def.surface.kind, def.surface.temp, def.radius / 6.371e6, roll);
    return { seed, type, color: def.color, temp: def.surface.temp, tint: 0.45 };
  }
  const type = SOL_SURFACE[def.id];
  return type ? { seed, type, color: def.color, temp: 60, tint: 0.85 } : null;
}

// ---------------------------------------------------------------- noise

/** Seeded improved Perlin noise, roughly -1..1. */
function makeNoise(seed: number): (x: number, y: number, z: number) => number {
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

type Noise = (x: number, y: number, z: number) => number;

/** Fractal sum of octaves, normalised so its spread stays about that of one octave. */
function fbm(n: Noise, x: number, y: number, z: number, octaves: number, gain = 0.5): number {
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
function ridged(n: Noise, x: number, y: number, z: number, octaves: number): number {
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

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

type RGB = [number, number, number];
const rgb = (hex: number): RGB => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
const mixc = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** A colour nudged by up to `amt` per channel, and in brightness by up to `bright`. */
const jitter = (c: RGB, r: () => number, amt: number, bright = 0): RGB => {
  const k = 1 + bright * (2 * r() - 1);
  return [clamp01((c[0] + amt * (2 * r() - 1)) * k), clamp01((c[1] + amt * (2 * r() - 1)) * k), clamp01((c[2] + amt * (2 * r() - 1)) * k)];
};
const pick = <T>(list: T[], r: () => number): T => list[Math.floor(r() * list.length)];

/** The value below which `frac` of a field's samples over the sphere lie. */
function quantile(field: (x: number, y: number, z: number) => number, frac: number, seed: number): number {
  const r = rng(seed);
  const s: number[] = [];
  for (let k = 0; k < 1500; k++) {
    const z = 2 * r() - 1, a = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
    s.push(field(q * Math.cos(a), z, q * Math.sin(a)));
  }
  s.sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(frac * s.length)))];
}

function hash4(x: number, y: number, z: number, w: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ Math.imul(w, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  return (h ^ (h >>> 15)) >>> 0;
}
const remix = (h: number) => {
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
};

/** What the craters do to one point: height change (unit radii), brightening. */
const C = { h: 0, bright: 0 };

/**
 * One size class of craters, scattered through a 3D grid of `scale` cells per
 * radius and pulled onto the sphere, so they come out round everywhere.
 * density is the chance a cell near the surface holds one; `rays` the chance a
 * fresh crater throws bright rays.
 */
function craters(n: Noise, x: number, y: number, z: number, scale: number, density: number, salt: number, rays: number) {
  const px = x * scale, py = y * scale, pz = z * scale;
  const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
  const lim = density * 65536;
  for (let dx = -1; dx <= 1; dx++) {
    const cx = ix + dx, mx = cx + 0.5;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = iy + dy, my = cy + 0.5;
      for (let dz = -1; dz <= 1; dz++) {
        const cz = iz + dz, mz = cz + 0.5;
        const L = Math.sqrt(mx * mx + my * my + mz * mz);
        if (L < scale - 1.2 || L > scale + 1.2) continue;
        let h = hash4(cx, cy, cz, salt);
        if ((h & 0xffff) >= lim) continue;
        h = remix(h);
        let ox = cx + (h & 1023) / 1024, oy = cy + ((h >>> 10) & 1023) / 1024, oz = cz + ((h >>> 20) & 1023) / 1024;
        const l = Math.sqrt(ox * ox + oy * oy + oz * oz);
        if (l < scale - 0.25 || l > scale + 0.25) continue;
        const k = scale / l;
        ox *= k; oy *= k; oz *= k;
        h = remix(h);
        const u1 = (h & 0xffff) / 65536, fresh = (h >>> 16) / 65536;
        const rad = 0.1 + 0.2 * u1 * u1; // cell units, so the effect stays inside the neighbour cells searched
        const ex = px - ox, ey = py - oy, ez = pz - oz;
        const d2 = ex * ex + ey * ey + ez * ez;
        const ray = fresh > 1 - rays && rad > 0.16;
        const reach = ray ? 2.5 * rad : 1.5 * rad;
        if (d2 > reach * reach) continue;
        const d = Math.sqrt(d2) / rad;
        const depth = ((0.18 * rad) / scale) * (0.35 + 0.65 * fresh);
        const rim = 0.3 * depth;
        if (d < 1) {
          C.h += -depth + (depth + rim) * d * d * d;
          if (rad / scale > 0.03) C.h += 0.35 * depth * Math.exp(-((d / 0.14) ** 2)); // central peak
          C.bright += 0.12 * fresh * d * d;
        } else {
          const t = Math.min(1, (d - 1) / 0.5);
          C.h += rim * (1 - t) * (1 - t);
          C.bright += 0.18 * fresh * (1 - t) * (1 - t);
        }
        if (ray && d > 0.8) {
          const q = 1 / (Math.sqrt(d2) + 1e-9);
          const s = 1 - Math.abs(n(ex * q * 6 + salt, ey * q * 6, ez * q * 6 - salt));
          const fall = 1 - clamp01((d - 1) / 1.5);
          C.bright += 0.3 * smooth(0.6, 0.97, s) * fall * fall;
        }
      }
    }
  }
}

// ---------------------------------------------------------------- the surface types

interface Out { r: number; g: number; b: number; h: number; er: number; eg: number; eb: number; cloud: number; wet: number }
interface Painter {
  texel(x: number, y: number, z: number, o: Out): void;
  /** Exaggeration of slopes for the normal map; 0 for none. */
  relief: number;
  clouds?: boolean;
  emissive?: boolean;
  water?: boolean;
}

type Make = (r: () => number, seed: number, T: number, width: number) => Painter;

/** Crater sizes worth drawing at this resolution: [cells per radius, density]. */
const craterScales = (width: number, density: number): [number, number][] => {
  const s: [number, number][] = [[2.2, 0.55 * density], [5.5, 0.6 * density], [14, 0.65 * density]];
  if (width >= 1024) s.push([34, 0.7 * density]);
  return s;
};

const airless: Make = (r, seed, _T, width) => {
  const n = makeNoise(seed), n2 = makeNoise(seed + 1);
  const base = jitter(pick([rgb(0x9a958f), rgb(0xa39a8c), rgb(0x8f9094), rgb(0xa8a29a), rgb(0x8c8478)], r), r, 0.02, 0.08);
  const dk = 0.45 + 0.2 * r();
  const dark = jitter([base[0] * dk, base[1] * dk, base[2] * dk], r, 0.015);
  const warm = jitter(mixc(base, rgb(0xb09070), 0.3), r, 0.02);
  const mariaCover = r() < 0.3 ? 0 : 0.1 + r() * 0.35;
  const mariaField = (x: number, y: number, z: number) => fbm(n2, x * 1.1 + 4, y * 1.1, z * 1.1, 5, 0.45);
  const mariaAt = quantile(mariaField, 1 - mariaCover, seed + 2);
  const density = 0.35 + 0.65 * r();
  const scales = craterScales(width, density);
  const rays = 0.05 + 0.25 * r();
  return {
    relief: 1,
    texel(x, y, z, o) {
      C.h = 0; C.bright = 0;
      const mf = mariaField(x, y, z);
      const mare = mariaCover > 0 ? smooth(mariaAt - 0.02, mariaAt + 0.1, mf) : 0;
      for (let k = 0; k < scales.length; k++) {
        // Maria are younger: fewer of the smaller craters on them.
        craters(n, x, y, z, scales[k][0], scales[k][1] * (k > 0 ? 1 - 0.75 * mare : 1), seed + k * 101, rays);
      }
      const mottle = fbm(n, x * 3, y * 3, z * 3, 5);
      const fine = n(x * 60, y * 60, z * 60);
      const tone = fbm(n2, x * 1.7 + 13, y * 1.7, z * 1.7, 3);
      let c = mixc(base, warm, clamp01(0.5 + 1.5 * tone));
      c = mixc(c, dark, mare * (0.75 + 0.25 * clamp01((mf - mariaAt) * 8)));
      const k = 1 + 0.14 * mottle + 0.04 * fine + C.bright;
      o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
      o.h = 0.002 * fbm(n2, x * 3, y * 3, z * 3, 5) - 0.0015 * mare + C.h;
    },
  };
};

const desert: Make = (r, seed, T, width) => {
  const n = makeNoise(seed), n2 = makeNoise(seed + 1), n3 = makeNoise(seed + 2);
  const hot = T > 400;
  const dust = jitter(pick(hot ? [rgb(0x9a8470), rgb(0x8c7a6a), rgb(0xa08a6c)] : [rgb(0xc06a3c), rgb(0xc29a5b), rgb(0xbfa07a), rgb(0x9e7c62), rgb(0xc08a74), rgb(0xd0b890)], r), r, 0.04, 0.06);
  const bright = mixc(dust, rgb(0xeadcc0), 0.3 + 0.2 * r());
  const basalt = mixc(dust, jitter(rgb(0x4c4038), r, 0.05), 0.55 + 0.2 * r());
  const ice = jitter(rgb(0xf2f0ec), r, 0.02);
  const darkField = (x: number, y: number, z: number) => fbm(n2, x * 1.6 + 2, y * 1.6, z * 1.6, 5);
  const darkAt = quantile(darkField, 1 - (0.15 + 0.3 * r()), seed + 3);
  // Polar caps by temperature (surface ~ equilibrium + a thin greenhouse).
  const Ts = T + 15;
  const cap = Ts < 170 ? 58 + 10 * r() : Ts < 230 ? 68 + 12 * r() : Ts < 270 ? 80 + 6 * r() : 95;
  const capS = Math.sin((Math.min(90, cap) * Math.PI) / 180);
  // A few great volcanoes and a canyon belt.
  const volcanoes: [number, number, number, number][] = [];
  const nv = Math.floor(r() * 5);
  for (let k = 0; k < nv; k++) {
    const zz = 1.6 * r() - 0.8, a = 2 * Math.PI * r(), q = Math.sqrt(1 - zz * zz);
    volcanoes.push([q * Math.cos(a), zz, q * Math.sin(a), 0.04 + 0.08 * r()]);
  }
  const canyonTilt = [r() - 0.5, 1, r() - 0.5];
  const cl = Math.hypot(canyonTilt[0], canyonTilt[1], canyonTilt[2]);
  const canyonAxis = [canyonTilt[0] / cl, canyonTilt[1] / cl, canyonTilt[2] / cl];
  const canyonOn = r() < 0.7;
  const scales = craterScales(width, 0.15 + 0.35 * r()).slice(1);
  return {
    relief: 1,
    texel(x, y, z, o) {
      C.h = 0; C.bright = 0;
      for (let k = 0; k < scales.length; k++) craters(n3, x, y, z, scales[k][0], scales[k][1], seed + k * 131, 0);
      const land = fbm(n, x * 1.4, y * 1.4, z * 1.4, 6);
      const dk = smooth(darkAt - 0.1, darkAt + 0.12, darkField(x, y, z));
      const streak = fbm(n3, x * 6, y * 6, z * 6, 4);
      let c = mixc(dust, bright, clamp01(0.4 + 1.2 * fbm(n2, x * 3 + 9, y * 3, z * 3, 4)));
      c = mixc(c, basalt, clamp01(dk * (0.7 + 1.2 * streak)));
      let h = 0.006 * land - 0.002 * dk + C.h;
      // Canyons: ridged noise lines, near a great circle.
      if (canyonOn) {
        const g = x * canyonAxis[0] + y * canyonAxis[1] + z * canyonAxis[2];
        const belt = Math.exp(-((g / 0.16) ** 2));
        if (belt > 0.02) {
          const rv = ridged(n2, x * 3 + 30, y * 3, z * 3, 2);
          const cut = smooth(0.84, 0.97, rv) * belt;
          h -= 0.01 * cut;
          c = mixc(c, basalt, 0.6 * cut);
        }
      }
      for (const [vx, vy, vz, vr] of volcanoes) {
        const d = Math.acos(Math.min(1, x * vx + y * vy + z * vz)) / vr;
        if (d > 2.5) continue;
        h += 0.012 * vr * 10 * Math.exp(-d * d) - 0.006 * vr * 10 * Math.exp(-((d / 0.15) ** 2));
        c = mixc(c, basalt, 0.35 * Math.exp(-d * d));
      }
      const k = 1 + 0.08 * n(x * 40, y * 40, z * 40) + 0.6 * C.bright;
      c = [c[0] * k, c[1] * k, c[2] * k];
      if (cap < 90) {
        const edge = capS + 0.05 * fbm(n3, x * 3, y * 3, z * 3, 5);
        const t = smooth(edge - 0.008, edge + 0.008, Math.abs(y));
        const frost = smooth(edge - 0.06, edge, Math.abs(y)) * smooth(0.0, 0.3, fbm(n2, x * 12, y * 12, z * 12, 3) + 0.1);
        c = mixc(c, ice, Math.max(t * 0.95, frost * 0.6));
      }
      if (hot) c = mixc(c, [c[0] * 0.7, c[1] * 0.62, c[2] * 0.6], 0.5);
      o.r = c[0]; o.g = c[1]; o.b = c[2];
      o.h = h;
    },
  };
};

/** Land under a temperate sky, by surface temperature, height and wetness. */
function makeBiomes(r: () => number) {
  const leafy = r() < 0.85;
  const forest = leafy ? jitter(pick([rgb(0x2f4a24), rgb(0x34502a), rgb(0x2a4430), rgb(0x3d4f22)], r), r, 0.03) : jitter(pick([rgb(0x5a3040), rgb(0x4a3a20), rgb(0x30404a)], r), r, 0.03);
  const grass = mixc(forest, jitter(rgb(0x8a8a4c), r, 0.05), 0.55);
  const sand = jitter(pick([rgb(0xc8b088), rgb(0xb89a74), rgb(0xd0bc94), rgb(0xb08a68)], r), r, 0.03);
  const tundra = jitter(rgb(0x6e6656), r, 0.04);
  const rock = jitter(rgb(0x7a7068), r, 0.04);
  const snow = rgb(0xf0f2f4);
  return (Ts: number, alt: number, wet: number, detail: number): RGB => {
    const veg = smooth(0.34, 0.6, wet) * smooth(262, 276, Ts) * (1 - smooth(325, 352, Ts));
    let c = mixc(sand, mixc(grass, forest, smooth(0.55, 0.8, wet)), veg);
    c = mixc(c, tundra, smooth(275, 262, Ts) * (1 - veg));
    c = mixc(c, rock, smooth(0.45, 0.8, alt));
    const k = 1 + 0.1 * detail;
    c = [c[0] * k, c[1] * k, c[2] * k];
    return mixc(c, snow, smooth(258, 248, Ts));
  };
}

/** Cloud cover with bands by latitude and swirls from warped noise. */
function makeClouds(seed: number, r: () => number) {
  const n = makeNoise(seed + 50), w = makeNoise(seed + 51);
  const cover = 0.25 + 0.3 * r();
  const field = (x: number, y: number, z: number) => {
    const s = 2.5;
    const wx = fbm(w, x * s, y * s, z * s, 3), wy = fbm(w, x * s + 7, y * s, z * s, 3), wz = fbm(w, x * s, y * s + 5, z * s, 3);
    const lat = Math.abs(y);
    const belt = 0.18 * (Math.exp(-((lat / 0.12) ** 2)) + Math.exp(-(((lat - 0.8) / 0.15) ** 2)) - Math.exp(-(((lat - 0.42) / 0.12) ** 2)));
    return fbm(n, x * 3 + wx * 1.6, y * 6 + wy * 0.8, z * 3 + wz * 1.6, 6) + belt;
  };
  const at = quantile(field, 1 - cover, seed + 52);
  return (x: number, y: number, z: number) => 0.92 * smooth(at - 0.06, at + 0.3, field(x, y, z));
}

const temperate: Make = (r, seed, T) => {
  const n = makeNoise(seed), n2 = makeNoise(seed + 1), w = makeNoise(seed + 2);
  const land = 0.18 + 0.45 * r();
  const field = (x: number, y: number, z: number) => {
    const wx = fbm(w, x * 1.2, y * 1.2, z * 1.2, 3);
    return fbm(n, x * 0.9 + wx * 0.35, y * 0.9 - wx * 0.25, z * 0.9 + wx * 0.3, 7, 0.47);
  };
  const sea = quantile(field, 1 - land, seed + 3);
  const deep = jitter(pick([rgb(0x0c2448), rgb(0x0e2a52), rgb(0x0a2a40), rgb(0x10283e)], r), r, 0.02);
  const shallow = mixc(deep, jitter(pick([rgb(0x2a7a8c), rgb(0x3a8aa0), rgb(0x2e7066)], r), r, 0.04), 0.9);
  const seaIce = rgb(0xdde6ee);
  const biome = makeBiomes(r);
  const cloud = makeClouds(seed, r);
  const Tsurf = T + 30;
  return {
    relief: 1,
    clouds: true,
    water: true,
    texel(x, y, z, o) {
      const c0 = field(x, y, z);
      const lat = Math.abs(y);
      const Tlat = Tsurf + 12 - 52 * Math.pow(lat, 1.5);
      o.cloud = cloud(x, y, z);
      if (c0 < sea) {
        const d = sea - c0;
        let c = mixc(shallow, deep, smooth(0, 0.07, d));
        c = mixc(c, seaIce, smooth(256, 249, Tlat + 3 * n2(x * 9, y * 9, z * 9)));
        o.r = c[0]; o.g = c[1]; o.b = c[2];
        o.h = 0;
        o.wet = Tlat > 258 ? 1 : 0;
        return;
      }
      const e = c0 - sea;
      const ridge = ridged(n2, x * 3, y * 3, z * 3, 5);
      const alt = clamp01(e / 0.25) * 0.7 + smooth(0.05, 0.25, e) * ridge * 0.5;
      const wet = 0.58 + 1.3 * fbm(n2, x * 2.2 + 11, y * 2.2, z * 2.2, 5) - 0.35 * Math.exp(-(((lat - 0.42) / 0.14) ** 2)) + 0.2 * Math.exp(-((lat / 0.15) ** 2));
      const Ts = Tlat - 45 * alt;
      const c = biome(Ts, alt, wet, fbm(n, x * 30, y * 30, z * 30, 3));
      o.r = c[0]; o.g = c[1]; o.b = c[2];
      o.h = 0.001 + 0.005 * alt;
      o.wet = 0;
    },
  };
};

const ocean: Make = (r, seed, T) => {
  const n = makeNoise(seed), n2 = makeNoise(seed + 1);
  const field = (x: number, y: number, z: number) => fbm(n, x * 2, y * 2, z * 2, 6);
  const sea = quantile(field, 0.96 + 0.035 * r(), seed + 3);
  const deep = jitter(pick([rgb(0x0a2050), rgb(0x0c2c58), rgb(0x0a3040), rgb(0x123a5c), rgb(0x0e3a3a)], r), r, 0.03);
  const bloom = jitter(pick([rgb(0x1e5a6a), rgb(0x2a6a58), rgb(0x24507a)], r), r, 0.03);
  const shallow = jitter(rgb(0x3a9aa8), r, 0.05);
  const ice = rgb(0xe4ecf2);
  const biome = makeBiomes(r);
  const cloud = makeClouds(seed, r);
  const Tsurf = T + 30;
  return {
    relief: 1,
    clouds: true,
    water: true,
    texel(x, y, z, o) {
      const c0 = field(x, y, z);
      const lat = Math.abs(y);
      const Tlat = Tsurf + 12 - 52 * Math.pow(lat, 1.5);
      o.cloud = cloud(x, y, z);
      if (c0 < sea) {
        let c = mixc(deep, bloom, smooth(0.1, 0.6, fbm(n2, x * 2.5, y * 5, z * 2.5, 5) + 0.3));
        c = mixc(c, shallow, smooth(0.05, 0, sea - c0) * 0.8);
        c = mixc(c, ice, smooth(256, 248, Tlat + 4 * n2(x * 10, y * 10, z * 10)));
        o.r = c[0]; o.g = c[1]; o.b = c[2];
        o.h = 0;
        o.wet = Tlat > 258 ? 1 : 0;
        return;
      }
      const alt = clamp01((c0 - sea) / 0.12);
      const c = biome(Tlat - 30 * alt, alt, 0.7, n2(x * 30, y * 30, z * 30));
      o.r = c[0]; o.g = c[1]; o.b = c[2];
      o.h = 0.001 + 0.004 * alt;
      o.wet = 0;
    },
  };
};

/** A random unit vector. */
const unit = (r: () => number): [number, number, number] => {
  const z = 2 * r() - 1, a = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
  return [q * Math.cos(a), z, q * Math.sin(a)];
};

const ice: Make = (r, seed, _T, width) => {
  const n = makeNoise(seed), n2 = makeNoise(seed + 1), n3 = makeNoise(seed + 2);
  const cracked = r() < 0.55;
  const base = jitter(pick([rgb(0xeae6dc), rgb(0xe0e4ea), rgb(0xf0ece4), rgb(0xd8dce0)], r), r, 0.03);
  const stain = jitter(pick([rgb(0x9a6a48), rgb(0xa8785a), rgb(0x8a5a4a), rgb(0x7a7a88), rgb(0xb08a6a)], r), r, 0.05);
  const blue = jitter(rgb(0xc8d8ea), r, 0.04);
  const patchField = (x: number, y: number, z: number) => fbm(n2, x * 1.8 + 3, y * 1.8, z * 1.8, 5);
  const patchAt = quantile(patchField, 1 - (0.15 + 0.35 * r()), seed + 4);
  // Lineae: long arcs of small circles, each over part of its length, some wide double bands, most thin.
  const arcs: { a: number[]; c: number; m: number[]; ext: number; w: number; s: number; ridge: boolean }[] = [];
  const count = cracked ? 25 + Math.floor(r() * 40) : 0;
  for (let k = 0; k < count; k++) {
    const a = unit(r), c = (r() - 0.5) * 0.5;
    const m = unit(r);
    // No narrower than about a texel (no aliasing), fainter in proportion when widened.
    const w = 0.002 + 0.01 * r() * r(), wMin = (0.6 * 2 * Math.PI) / width;
    arcs.push({ a, c, m, ext: Math.cos(0.5 + 2 * r()), w: Math.max(w, wMin), s: (0.5 + 0.5 * r()) * Math.min(1, w / wMin), ridge: w > Math.max(0.006, 4 * wMin) });
  }
  const scales = craterScales(width, cracked ? 0.1 * r() : 0.15 + 0.4 * r());
  return {
    relief: 1,
    texel(x, y, z, o) {
      C.h = 0; C.bright = 0;
      for (let k = 0; k < scales.length; k++) craters(n3, x, y, z, scales[k][0], scales[k][1], seed + k * 71, 0.15);
      const patch = smooth(patchAt - 0.03, patchAt + 0.1, patchField(x, y, z));
      let c = mixc(base, blue, clamp01(0.5 + 1.5 * fbm(n, x * 2.5, y * 2.5, z * 2.5, 4)) * 0.6);
      let h = 0.002 * fbm(n, x * 4, y * 4, z * 4, 5) + C.h;
      if (cracked) {
        const wob = 0.012 * n2(x * 7, y * 7, z * 7);
        let dark = 0, ridge = 0;
        for (const L of arcs) {
          const d = Math.abs(x * L.a[0] + y * L.a[1] + z * L.a[2] - L.c + wob);
          if (d > 2.5 * L.w) continue;
          const along = x * L.m[0] + y * L.m[1] + z * L.m[2];
          const fade = smooth(L.ext - 0.05, L.ext + 0.15, along);
          if (fade <= 0) continue;
          const t = d / L.w;
          dark = Math.max(dark, L.s * fade * Math.exp(-t * t));
          ridge += fade * Math.exp(-((t / 0.35) ** 2)) * (L.ridge ? 1 : 0);
        }
        // A finer web of cracks between the big ones.
        const web = smooth(0.94, 0.99, 1 - Math.abs(n3(x * 14, y * 14, z * 14))) * 0.35 * Math.min(1, width / 1024);
        c = mixc(c, stain, Math.min(1, dark * 0.8 + web));
        c = mixc(c, base, Math.min(1, ridge) * 0.5); // bright central ridge of the wide bands
        h += 0.0012 * Math.min(1, ridge) - 0.0004 * web;
        c = mixc(c, mixc(stain, base, 0.35), patch * 0.65 * (0.6 + 0.4 * n3(x * 12, y * 12, z * 12)));
      } else {
        // Smooth bright plains against darker, stained uplands.
        c = mixc(c, stain, patch * clamp01(0.75 + 0.8 * fbm(n3, x * 6, y * 6, z * 6, 3)));
        h += 0.002 * patch;
      }
      const k = 1 + 0.05 * n(x * 50, y * 50, z * 50) + 0.5 * C.bright;
      o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
      o.h = h;
    },
  };
};

/** Distance to the nearest cell wall of a jittered 3D grid (Worley F2 - F1), in cell units. */
function cellEdge(x: number, y: number, z: number, salt: number): number {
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

const lava: Make = (r, seed, T) => {
  const n = makeNoise(seed), n2 = makeNoise(seed + 1), n3 = makeNoise(seed + 2);
  const heat = clamp01((T - 400) / 1400);
  const crust = jitter(pick([rgb(0x2a2420), rgb(0x302624), rgb(0x24201e), rgb(0x3a2a22)], r), r, 0.02);
  const ash = jitter(rgb(0x5a504a), r, 0.04);
  const glowHot = rgb(0xffd070), glowMid = rgb(0xff6a10), glowCool = rgb(0x8a1a04);
  const lakeField = (x: number, y: number, z: number) => fbm(n2, x * 1.5, y * 1.5, z * 1.5, 5);
  const lakeAt = quantile(lakeField, 1 - (0.03 + 0.25 * heat * r()), seed + 5);
  const plate = 4 + 5 * r(), crackW = 0.04 + 0.05 * heat;
  return {
    relief: 0.7,
    emissive: true,
    texel(x, y, z, o) {
      const wx = 0.15 * fbm(n3, x * 3, y * 3, z * 3, 3);
      // Plates of crust with glowing seams between; smaller plates inside the big ones.
      const e1 = cellEdge(x * plate + wx, y * plate - wx, z * plate + wx, seed);
      const e2 = cellEdge(x * plate * 3.1 + 5, y * plate * 3.1, z * plate * 3.1, seed + 9);
      const cr = Math.max(smooth(crackW, 0, e1), 0.55 * smooth(crackW * 0.8, 0, e2));
      const lf = lakeField(x, y, z);
      const lake = smooth(lakeAt - 0.01, lakeAt + 0.04, lf);
      // Lakes carry rafts of cooler crust.
      const raft = smooth(0.0, 0.25, fbm(n, x * 18, y * 18, z * 18, 3));
      const seam = 0.35 + 0.65 * smooth(-0.25, 0.3, n2(x * 2.5 + 7, y * 2.5, z * 2.5));
      let g = Math.max(cr * seam * (0.55 + 0.45 * heat), lake * (0.65 + 0.35 * (1 - raft)));
      g *= 0.75 + 0.25 * n3(x * 25, y * 25, z * 25) + 0.25;
      g = clamp01(g);
      const glow = g > 0.5 ? mixc(glowMid, glowHot, (g - 0.5) * 2) : mixc(glowCool, glowMid, g * 2);
      let c = mixc(crust, ash, clamp01(0.4 + fbm(n2, x * 4 + 5, y * 4, z * 4, 4)) * 0.5);
      const k = 1 + 0.15 * n(x * 40, y * 40, z * 40);
      c = [c[0] * k, c[1] * k, c[2] * k];
      c = mixc(c, glow, g * 0.6);
      o.r = c[0]; o.g = c[1]; o.b = c[2];
      o.er = glow[0] * g; o.eg = glow[1] * g; o.eb = glow[2] * g;
      o.h = 0.003 * fbm(n, x * 5, y * 5, z * 5, 5) - 0.002 * cr - 0.002 * lake;
    },
  };
};

/** Band colours along latitude: a 1D table from south pole to north. */
function bandTable(r: () => number, light: RGB[], dark: RGB[], count: number, contrast: number, polar: RGB): Float32Array {
  const N = 1024;
  const t = new Float32Array(N * 3);
  // Uneven widths, broader near the equator.
  const widths = Array.from({ length: count }, (_, k) => (0.35 + 1.6 * r() * r()) * (1 + 0.8 * Math.sin((Math.PI * (k + 0.5)) / count)));
  const total = widths.reduce((a, b) => a + b, 0);
  const edges: number[] = [0];
  for (let k = 0, acc = 0; k < count; k++) edges.push((acc += widths[k]) / total);
  const cols: RGB[] = [];
  for (let k = 0; k < count; k++) {
    const isZone = k % 2 === 0;
    const c = jitter(pick(isZone ? light : dark, r), r, 0.03, 0.05);
    cols.push(mixc(pick(light, r), c, contrast));
  }
  let band = 0;
  for (let i = 0; i < N; i++) {
    const v = (i + 0.5) / N;
    while (band < count - 1 && v > edges[band + 1]) band++;
    const lat = Math.abs(v - 0.5) * 2;
    const c = mixc(cols[band], polar, smooth(0.7, 0.95, lat));
    t[i * 3] = c[0]; t[i * 3 + 1] = c[1]; t[i * 3 + 2] = c[2];
  }
  // Soften the edges, by a random amount.
  const passes = 1 + Math.floor(r() * 3), wide = 3 + Math.floor(r() * 6);
  const tmp = new Float32Array(t.length);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < N; i++) {
      for (let ch = 0; ch < 3; ch++) {
        let s = 0, m = 0;
        for (let d = -wide; d <= wide; d++) {
          const j = i + d;
          if (j < 0 || j >= N) continue;
          s += t[j * 3 + ch];
          m++;
        }
        tmp[i * 3 + ch] = s / m;
      }
    }
    t.set(tmp);
  }
  return t;
}

interface Storm { lat: number; lon: number; a: number; b: number; col: RGB; spin: number }

function giant(r: () => number, seed: number, light: RGB[], dark: RGB[], opts: { bands: number; contrast: number; turb: number; storms: number; streak: number; polar: RGB }): Painter {
  const n = makeNoise(seed), n2 = makeNoise(seed + 1), n3 = makeNoise(seed + 2);
  const table = bandTable(r, light, dark, opts.bands, opts.contrast, opts.polar);
  const N = table.length / 3;
  // Jets: each latitude turns the noise domain about the pole by its own amount, so neighbouring bands shear.
  const jets = Array.from({ length: 6 }, () => [(r() - 0.5) * 2, 2 + r() * 10, r() * 6] as const);
  const storms: Storm[] = [];
  for (let k = 0; k < opts.storms; k++) {
    const big = k === 0 && r() < 0.5;
    const b = big ? 0.07 + 0.06 * r() : 0.02 + 0.04 * r();
    storms.push({
      lat: (r() - 0.5) * 2 * (big ? 0.5 : 1.0), lon: r() * 2 * Math.PI, b, a: b * (1.4 + r()),
      col: r() < 0.5 ? jitter(pick(light, r), r, 0.03, 0.1) : jitter(pick(dark, r), r, 0.05, 0.1), spin: (r() < 0.5 ? -1 : 1) * (2 + 3 * r()),
    });
  }
  const look = (lat: number, out: RGB) => {
    let v = (lat / Math.PI + 0.5) * N - 0.5;
    v = v < 0 ? 0 : v > N - 1 ? N - 1 : v;
    const i = Math.floor(v), f = v - i, j = Math.min(N - 1, i + 1);
    out[0] = table[i * 3] + (table[j * 3] - table[i * 3]) * f;
    out[1] = table[i * 3 + 1] + (table[j * 3 + 1] - table[i * 3 + 1]) * f;
    out[2] = table[i * 3 + 2] + (table[j * 3 + 2] - table[i * 3 + 2]) * f;
  };
  const col: RGB = [0, 0, 0];
  return {
    relief: 0,
    texel(x, y, z, o) {
      const lat = Math.asin(Math.max(-1, Math.min(1, y)));
      let ang = 0;
      for (const [amp, f, ph] of jets) ang += amp * Math.sin(lat * f + ph);
      const cs = Math.cos(ang), sn = Math.sin(ang);
      let xr = x * cs - z * sn, zr = x * sn + z * cs;
      let yy = y;
      // Storms: swirl the domain round their centres.
      let stormT = 0, stormC: RGB | null = null;
      for (const s of storms) {
        let dl = Math.atan2(z, -x) - s.lon;
        dl -= 2 * Math.PI * Math.round(dl / (2 * Math.PI));
        const ex = (dl * Math.cos(s.lat)) / s.a, ey = (lat - s.lat) / s.b;
        const d = Math.sqrt(ex * ex + ey * ey);
        if (d > 1.6) continue;
        const tw = s.spin * (1 - d / 1.6) ** 2;
        const c2 = Math.cos(tw), s2 = Math.sin(tw);
        const nx = xr * c2 - yy * s2, ny = xr * s2 + yy * c2;
        xr = nx; yy = ny;
        const inside = smooth(1.0, 0.75, d) - 0.25 * Math.exp(-(((d - 1.05) / 0.08) ** 2));
        if (Math.abs(inside) > Math.abs(stormT)) {
          stormT = inside;
          stormC = s.col;
        }
      }
      const t0 = fbm(n3, xr * 1.3 + 3, yy * 3, zr * 1.3, 3);
      const t1 = fbm(n, xr * 2.5, yy * 9, zr * 2.5, 5);
      const t2 = fbm(n2, xr * 6, yy * 24, zr * 6, 4);
      // Edges ripple more where the jets shear hardest.
      const shear = Math.abs(Math.cos(lat * jets[0][1] + jets[0][2]));
      const latw = lat + opts.turb * (0.05 * t0 + (0.04 + 0.06 * shear) * t1 + 0.025 * t2);
      look(latw, col);
      const streak = 1 + opts.streak * fbm(n3, xr * 3, yy * 40, zr * 3, 4);
      let r0 = col[0] * streak, g0 = col[1] * streak, b0 = col[2] * streak;
      if (stormT < 0) {
        r0 *= 1 + stormT; g0 *= 1 + stormT; b0 *= 1 + stormT; // dark collar round a storm
      } else if (stormC && stormT > 0) {
        const swirl = 0.85 + 0.3 * n2(xr * 20, yy * 20, zr * 20);
        r0 += (stormC[0] * swirl - r0) * stormT;
        g0 += (stormC[1] * swirl - g0) * stormT;
        b0 += (stormC[2] * swirl - b0) * stormT;
      }
      o.r = r0; o.g = g0; o.b = b0;
      o.h = 0;
    },
  };
}

const gas: Make = (r, seed, T) => {
  let light: RGB[], dark: RGB[], polar: RGB;
  if (T > 1000) {
    light = [rgb(0x7a5a50), rgb(0x6a5a58), rgb(0x8a6050)];
    dark = [rgb(0x3a2422), rgb(0x502a20), rgb(0x2e2a2c), rgb(0x6a2a1a)];
    polar = rgb(0x2a2224);
  } else if (T > 400) {
    const style = r();
    light = style < 0.5 ? [rgb(0xd8b088), rgb(0xc8a07a), rgb(0xe0c4a0)] : [rgb(0x9aa4b0), rgb(0xb0b4b8), rgb(0x8c9aa8)];
    dark = style < 0.5 ? [rgb(0x8a5a3a), rgb(0xa06840), rgb(0x704a34)] : [rgb(0x5a6470), rgb(0x4a5260), rgb(0x6a6a70)];
    polar = style < 0.5 ? rgb(0x6a4a3a) : rgb(0x4a5260);
  } else if (T > 110) {
    const style = r();
    if (style < 0.45) {
      light = [rgb(0xe8dcc4), rgb(0xf0e6d0), rgb(0xdccaa8)];
      dark = [rgb(0xa8784e), rgb(0x8c5a3a), rgb(0xb88a60), rgb(0x9a4a30)];
    } else if (style < 0.8) {
      light = [rgb(0xe6d4a4), rgb(0xd8c08c), rgb(0xeedcb0)];
      dark = [rgb(0xc8a06a), rgb(0xb08a5a), rgb(0xd0b07a)];
    } else {
      light = [rgb(0xf0ece0), rgb(0xe4e0d4)];
      dark = [rgb(0xc0b49a), rgb(0xa89c88), rgb(0xb4a080)];
    }
    polar = rgb(0x8a8070);
  } else {
    light = [rgb(0xbfe0ea), rgb(0xa8d4e4), rgb(0xd0eaf0)];
    dark = [rgb(0x5a8ec0), rgb(0x4a7ab0), rgb(0x6aa0c8), rgb(0x3e6aa0)];
    polar = rgb(0x4a6a98);
  }
  return giant(r, seed, light, dark, {
    bands: 8 + Math.floor(r() * 14), contrast: 0.6 + 0.4 * r(), turb: 0.6 + 0.8 * r(),
    storms: 1 + Math.floor(r() * 6), streak: 0.06 + 0.06 * r(), polar,
  });
};

const icegiant: Make = (r, seed, T) => {
  let base: RGB;
  if (T > 500) base = jitter(pick([rgb(0xa8a49a), rgb(0x9aa0a4), rgb(0xb0a48c)], r), r, 0.04);
  else if (T > 200) base = jitter(pick([rgb(0x7ab0b0), rgb(0x8ab8a8), rgb(0x90a8b8)], r), r, 0.04);
  else base = jitter(pick([rgb(0x8fd0dc), rgb(0x5a86d8), rgb(0x6aa8d8), rgb(0x9fd6dc)], r), r, 0.04);
  const lighter = mixc(base, rgb(0xffffff), 0.25), darker = mixc(base, rgb(0x000000), 0.2);
  return giant(r, seed, [base, lighter], [darker, base], {
    bands: 3 + Math.floor(r() * 6), contrast: 0.15 + 0.25 * r(), turb: 0.3 + 0.4 * r(),
    storms: Math.floor(r() * 2.5), streak: 0.03 + 0.03 * r(), polar: mixc(base, rgb(0xffffff), 0.15 + 0.2 * r()),
  });
};

const generic: Make = (r, seed) => {
  const n = makeNoise(seed), n2 = makeNoise(seed + 1);
  const a = jitter(rgb(0xa0a0a0), r, 0.05), b = jitter(rgb(0x707070), r, 0.05);
  return {
    relief: 0.8,
    texel(x, y, z, o) {
      const t = clamp01(0.5 + 1.4 * fbm(n, x * 2, y * 2, z * 2, 6));
      const c = mixc(b, a, t);
      const k = 1 + 0.08 * n2(x * 30, y * 30, z * 30);
      o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
      o.h = 0.004 * fbm(n2, x * 3, y * 3, z * 3, 5);
    },
  };
};

const MAKERS: Record<SurfaceType, Make> = { airless, desert, temperate, ocean, ice, lava, gas, icegiant, generic };

// ---------------------------------------------------------------- painting

/**
 * Paint a surface, `width` x `width / 2`. Yields after each row (twice over:
 * a painting pass and a finishing pass), so a caller can stop when its time
 * for the frame is up and carry on next frame. Returns the images.
 */
export function* paintSurface(spec: SurfaceSpec, width = 1024): Generator<void, SurfaceImages, void> {
  const W = width, H = width >> 1;
  const r = rng(spec.seed);
  const p = MAKERS[spec.type](r, spec.seed, spec.temp ?? 250, W);
  const map = new Uint8ClampedArray(W * H * 4);
  const height = p.relief > 0 ? new Float32Array(W * H) : null;
  const emissive = p.emissive ? new Uint8ClampedArray(W * H * 4) : undefined;
  const clouds = p.clouds ? new Uint8ClampedArray(W * H * 4) : undefined;
  const roughness = p.water ? new Uint8ClampedArray(W * H * 4) : undefined;
  const cosP = new Float64Array(W), sinP = new Float64Array(W);
  for (let i = 0; i < W; i++) {
    const phi = (2 * Math.PI * (i + 0.5)) / W;
    cosP[i] = Math.cos(phi);
    sinP[i] = Math.sin(phi);
  }
  const o: Out = { r: 0, g: 0, b: 0, h: 0, er: 0, eg: 0, eb: 0, cloud: 0, wet: 0 };
  const sum = [0, 0, 0];
  let weight = 0;

  // Painting pass. Point on THREE.SphereGeometry for (u, v): theta = (1 - v) pi
  // from +y; x = -cos(phi) sin(theta), y = cos(theta), z = sin(phi) sin(theta).
  for (let j = 0; j < H; j++) {
    const theta = Math.PI * (1 - (j + 0.5) / H);
    const st = Math.sin(theta), y = Math.cos(theta);
    let rs = 0, gs = 0, bs = 0;
    for (let i = 0; i < W; i++) {
      const x = -cosP[i] * st, z = sinP[i] * st;
      o.er = o.eg = o.eb = o.cloud = o.wet = 0;
      p.texel(x, y, z, o);
      const q = (j * W + i) * 4;
      map[q] = o.r * 255; map[q + 1] = o.g * 255; map[q + 2] = o.b * 255; map[q + 3] = 255;
      rs += map[q]; gs += map[q + 1]; bs += map[q + 2];
      if (height) height[j * W + i] = o.h;
      if (emissive) {
        emissive[q] = o.er * 255; emissive[q + 1] = o.eg * 255; emissive[q + 2] = o.eb * 255; emissive[q + 3] = 255;
      }
      if (clouds) {
        const c = o.cloud * 255;
        clouds[q] = c; clouds[q + 1] = c; clouds[q + 2] = c; clouds[q + 3] = 255;
      }
      if (roughness) {
        const v = o.wet ? 110 : 255;
        roughness[q] = v; roughness[q + 1] = v; roughness[q + 2] = v; roughness[q + 3] = 255;
      }
    }
    sum[0] += rs * st; sum[1] += gs * st; sum[2] += bs * st;
    weight += W * st;
    yield;
  }

  // Finishing pass: pull the mean colour towards the body's own, and take slopes for the normal map.
  const tint = spec.tint ?? 0.5;
  const target = rgb(spec.color);
  const gain = [0, 1, 2].map((c) => {
    const mean = sum[c] / weight / 255;
    const g = (target[c] + 0.02) / (mean + 0.02);
    return Math.min(2.2, Math.max(0.45, 1 + (g - 1) * tint));
  });
  const normal = height ? new Uint8ClampedArray(W * H * 4) : undefined;
  const exag = 15 * p.relief;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const q = (j * W + i) * 4;
      map[q] *= gain[0]; map[q + 1] *= gain[1]; map[q + 2] *= gain[2];
    }
    if (height && normal) {
      const theta = Math.PI * (1 - (j + 0.5) / H);
      const dE = (2 * Math.PI * Math.max(Math.sin(theta), Math.PI / H)) / W;
      const dN = Math.PI / H;
      const jn = Math.min(H - 1, j + 1), js = Math.max(0, j - 1);
      const row = j * W;
      for (let i = 0; i < W; i++) {
        const e = height[row + (i + 1 === W ? 0 : i + 1)], w = height[row + (i === 0 ? W - 1 : i - 1)];
        const nn = height[jn * W + i], s = height[js * W + i];
        let nx = (-(e - w) / (2 * dE)) * exag;
        let ny = (-(nn - s) / ((jn - js) * dN)) * exag;
        // Keep the steepest walls from tipping right over.
        const m = Math.hypot(nx, ny);
        if (m > 2) { nx *= 2 / m; ny *= 2 / m; }
        const len = Math.sqrt(nx * nx + ny * ny + 1);
        const q = (row + i) * 4;
        normal[q] = (nx / len) * 127.5 + 127.5;
        normal[q + 1] = (ny / len) * 127.5 + 127.5;
        normal[q + 2] = (1 / len) * 127.5 + 127.5;
        normal[q + 3] = 255;
      }
    }
    yield;
  }
  return { width: W, height: H, map, normal, emissive, roughness, clouds };
}

/** Paint in one go (tests, or a caller that does not mind the wait). */
export function paintSurfaceNow(spec: SurfaceSpec, width = 1024): SurfaceImages {
  const it = paintSurface(spec, width);
  for (;;) {
    const s = it.next();
    if (s.done) return s.value;
  }
}

function dataTexture(data: Uint8ClampedArray, W: number, H: number, colour: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** GPU textures from painted images. */
export function surfaceTextures(img: SurfaceImages): SurfaceTextures {
  const { width: W, height: H } = img;
  return {
    map: dataTexture(img.map, W, H, true),
    normal: img.normal && dataTexture(img.normal, W, H, false),
    emissive: img.emissive && dataTexture(img.emissive, W, H, true),
    roughness: img.roughness && dataTexture(img.roughness, W, H, false),
    clouds: img.clouds && dataTexture(img.clouds, W, H, false),
  };
}

/** Paint and wrap in one call (blocks for the whole painting). */
export function planetTexture(spec: SurfaceSpec, width = 1024): SurfaceTextures {
  return surfaceTextures(paintSurfaceNow(spec, width));
}

export function disposeSurface(t: SurfaceTextures) {
  t.map.dispose();
  t.normal?.dispose();
  t.emissive?.dispose();
  t.roughness?.dispose();
  t.clouds?.dispose();
}
