// Ground for worlds with no height map: every planet of another star, and the
// Sol bodies that have none (everything but the Moon). Pure, deterministic and
// DOM-free, like surface.ts, which it feeds: a `Ground` for any body, what the
// ground is made of and how steep it is, which bodies a ship can land on, and
// generated surface bases with their pads.
//
// THE HEIGHT FIELD AND THE PAINTED GLOBE
//   Globes without a photograph are painted by render/planettex.ts from seeded
//   noise on the unit sphere. Each painter computes a relief value `o.h` (unit
//   radii, exaggerated: it only feeds the normal map). This file rebuilds those
//   painters' relief EXACTLY (same seed from the body id, same Perlin tables,
//   same random draws in the same order, same crater lattice), so `paintShape`
//   reproduces planettex's relief bit for bit (worldground.test.ts compares the
//   normal maps byte for byte). The physical height re-weights the very same
//   components (craters, maria, volcanoes, canyons, ice ridges, lava seams,
//   coastlines) in metres, scaled to the body's size and gravity, so every
//   crater, mare, volcano and shore the player sees is where the ground is.
//   Unify at wiring time by exporting from planettex (or moving here) the
//   shared core: seedOf, rng, makeNoise, fbm, ridged, quantile, hash4, remix,
//   craters, cellEdge and the per-type painters' relief parts.
//
//   Globes WITH a photograph (Mercury, Venus, Earth, Mars, Io, Europa,
//   Ganymede, Callisto, Titan) get no invented relief bigger than a texel of
//   the photo, so nothing contradicts the picture: they stay smooth spheres on
//   the globe and gain only small craters and roughness near the ground (real
//   elevation models, as for the Moon, are the way to give them more).
//
// TWO FORMS
//   coarse  the painted features only (features of a few km and up): for
//           displacing the globe mesh.
//   full    coarse + small craters and multi-octave roughness down to ~60 m:
//           the physics' ground, sampled on a fixed lattice (LATTICE_SPACING,
//           ~20 m) and interpolated over the lattice's triangles. The local
//           terrain patch drawn near the ship is built from exactly those
//           lattice vertices and triangles, so drawn and physical ground are the
//           same surface under the ship (see latticePatch).
//
// Units: metres; latitude and longitude in degrees, east positive (surface.ts).
import { apronGround, levelled, levelledFor, classifyTouchdown, offsetLatLon, PACKET_GEAR, TOUCHDOWN, type Contact, type Gear, type Ground, type Levelled, type Pad, type SurfaceSite, type TerrainRange, type Touchdown, type VertexRadius } from './surface';
import { AU, type BodyDef } from './sol';
import type { StationSite } from './trade';

const D = Math.PI / 180;
const TAU = 2 * Math.PI;

// =====================================================================
// 0. The painter's core, copied from render/planettex.ts (must stay identical)
// =====================================================================

/** Painted surface types (planettex SurfaceType). */
export type GroundType = 'airless' | 'desert' | 'temperate' | 'ocean' | 'ice' | 'lava' | 'gas' | 'icegiant' | 'generic';

/** planettex seedOf. */
export function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** planettex rng (mulberry32). */
function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** planettex SOL_SURFACE: Sol bodies painted from noise. */
const SOL_PAINTED: Record<string, GroundType> = {
  pluto: 'ice', eris: 'ice', haumea: 'ice', makemake: 'ice', quaoar: 'ice', gonggong: 'ice', sedna: 'ice',
  enceladus: 'ice', miranda: 'ice', ariel: 'ice', triton: 'ice',
  ceres: 'airless', charon: 'airless', mimas: 'airless', tethys: 'airless', dione: 'airless', rhea: 'airless',
  iapetus: 'airless', umbriel: 'airless', titania: 'airless', oberon: 'airless', nereid: 'airless',
};

/** planettex surfaceTypeFor. */
export function surfaceTypeFor(kind: string, temp: number | null, radiusEarth: number, roll: number): GroundType {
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

/** What planettex paints a body as (its surfaceFor), or null where a photograph is used (or nothing is painted). */
export function paintedTypeOf(def: BodyDef): { type: GroundType; temp: number } | null {
  if (def.kind === 'star' || def.kind === 'station' || def.kind === 'ship') return null;
  const seed = seedOf(def.id);
  if (def.surface) {
    const roll = rng(seed ^ 0x5bd1e995)();
    return { type: surfaceTypeFor(def.surface.kind, def.surface.temp, def.radius / 6.371e6, roll), temp: def.surface.temp ?? 250 };
  }
  const type = SOL_PAINTED[def.id];
  return type ? { type, temp: 60 } : null;
}

type Noise = (x: number, y: number, z: number) => number;

/** planettex makeNoise: seeded improved Perlin noise. */
function makeNoise(seed: number): Noise {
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

/** planettex jitter/pick, kept only so the random draws happen in the painter's order. */
const jitter = (r: () => number) => { r(); r(); r(); r(); };
const pick = (r: () => number) => { r(); };

function quantile(field: Noise, frac: number, seed: number): number {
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

/** planettex craterScales. */
const craterScales = (width: number, density: number): [number, number][] => {
  const s: [number, number][] = [[2.2, 0.55 * density], [5.5, 0.6 * density], [14, 0.65 * density]];
  if (width >= 1024) s.push([34, 0.7 * density]);
  return s;
};

/** planettex cellEdge (Worley F2 - F1). */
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

// =====================================================================
// 1. Craters: the painter's lattice, with a physical depth beside the painted one
// =====================================================================

/** Accumulator for one point: painted relief (planettex C.h), physical metres, and the deepest crater floor it lies in. */
interface Acc { paint: number; m: number; floor: number; floorR: number }

/** Physical crater rules for a body. */
interface CraterPhys {
  R: number;
  /** Simple-to-complex transition diameter, m. */
  Dt: number;
  /** Deepest allowed, m. */
  cap: number;
}

/** Depth of a crater of diameter Dm, metres, before freshness (Pike: simple d = 0.15 D; complex d = 0.15 Dt (D / Dt)^0.3). */
function craterDepth(Dm: number, P: CraterPhys): number {
  const d = Dm <= P.Dt ? 0.15 * Dm : 0.15 * P.Dt * Math.pow(Dm / P.Dt, 0.3);
  return Math.min(d, P.cap);
}

/**
 * planettex craters(), unchanged in where craters fall, how big and how fresh
 * they are, and in the painted relief it adds; also adds a physical crater
 * (parabolic bowl, rim at the same place, depth by craterDepth). `paint`
 * false skips the painted sum (fine scales that are never painted).
 */
function craters(x: number, y: number, z: number, scale: number, density: number, salt: number, P: CraterPhys, acc: Acc, paint: boolean) {
  const px = x * scale, py = y * scale, pz = z * scale;
  const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
  const fx = px - ix, fy = py - iy, fz = pz - iz;
  const lim = density * 65536;
  // A crater reaches 1.5 x 0.3 cells from its centre, which may sit up to 0.26
  // cells outside its own cell after being pulled onto the sphere: cells
  // farther than that cannot touch this point (they add exactly nothing).
  const M = 0.72;
  for (let dx = -1; dx <= 1; dx++) {
    if ((dx < 0 && fx > M) || (dx > 0 && 1 - fx > M)) continue;
    const cx = ix + dx, mx = cx + 0.5;
    for (let dy = -1; dy <= 1; dy++) {
      if ((dy < 0 && fy > M) || (dy > 0 && 1 - fy > M)) continue;
      const cy = iy + dy, my = cy + 0.5;
      for (let dz = -1; dz <= 1; dz++) {
        if ((dz < 0 && fz > M) || (dz > 0 && 1 - fz > M)) continue;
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
        const rad = 0.1 + 0.2 * u1 * u1;
        const ex = px - ox, ey = py - oy, ez = pz - oz;
        const d2 = ex * ex + ey * ey + ez * ez;
        const reach = 1.5 * rad; // the painted relief ends here (bright rays reach further, but add no relief)
        if (d2 > reach * reach) continue;
        const d = Math.sqrt(d2) / rad;
        const big = rad / scale > 0.03;
        if (paint) {
          const depth = ((0.18 * rad) / scale) * (0.35 + 0.65 * fresh);
          const rim = 0.3 * depth;
          if (d < 1) {
            acc.paint += -depth + (depth + rim) * d * d * d;
            if (big) acc.paint += 0.35 * depth * Math.exp(-((d / 0.14) ** 2));
          } else {
            const t = Math.min(1, (d - 1) / 0.5);
            acc.paint += rim * (1 - t) * (1 - t);
          }
        }
        const Rc = (rad / scale) * P.R;
        const dm = craterDepth(2 * Rc, P) * (0.35 + 0.65 * fresh);
        const rimm = 0.25 * dm;
        if (d < 1) {
          acc.m += -dm + (dm + rimm) * d * d;
          if (big) acc.m += 0.3 * dm * Math.exp(-((d / 0.14) ** 2));
          if (d < 0.7 && Rc > acc.floorR) acc.floorR = Rc;
        } else {
          const t = Math.min(1, (d - 1) / 0.5);
          acc.m += rimm * (1 - t) * (1 - t);
        }
      }
    }
  }
}

// =====================================================================
// 2. Worlds
// =====================================================================

/** What the ground is made of, for touchdown and the HUD. */
export type Material = 'regolith' | 'rock' | 'ice' | 'lava' | 'water' | 'soil' | 'snow';

/** Extra facts about a point, filled in by World.sample. */
export interface PointInfo {
  material: Material;
  /** In a crater floor (radius of the largest crater whose floor this is, m; 0 if none). */
  craterFloor: number;
  /** On a mare / dark plain / bright ice plain: 0..1. */
  plain: number;
  /** Near a great volcano (0..1, 1 at its foot) or a canyon (0..1). */
  volcano: number;
  canyon: number;
  /** Temperate / ocean worlds: height of the painted field over its sea level (negative under the sea). */
  shore: number;
}

/** Per-type evaluator: unit vector in planettex axes, fine detail or not, info or not. Sets painted relief in out.paint, returns metres. */
type Evaluator = (x: number, y: number, z: number, fine: boolean, acc: Acc, info: PointInfo | null) => number;

/** Sol bodies with a photograph, what their ground is like, and their air. */
const SOL_PHOTO: Record<string, { type: GroundType; temp: number; air: 'none' | 'thin' | 'thick' }> = {
  mercury: { type: 'airless', temp: 440, air: 'none' },
  venus: { type: 'desert', temp: 737, air: 'thick' },
  earth: { type: 'temperate', temp: 288, air: 'thick' },
  mars: { type: 'desert', temp: 210, air: 'thin' },
  io: { type: 'generic', temp: 110, air: 'none' },
  europa: { type: 'ice', temp: 102, air: 'none' },
  ganymede: { type: 'ice', temp: 110, air: 'none' },
  callisto: { type: 'airless', temp: 134, air: 'none' },
  titan: { type: 'ice', temp: 94, air: 'thick' },
  moon: { type: 'airless', temp: 250, air: 'none' },
};
/** Sol bodies with real (if thin) air that the guidance may ignore, and those with thick air. */
const SOL_AIR: Record<string, 'thin' | 'thick'> = { pluto: 'thin', triton: 'thin', mars: 'thin', venus: 'thick', earth: 'thick', titan: 'thick' };

/** Width (texels) of photographs, for keeping invented relief below what they show. */
const PHOTO_WIDTH = 4096;
/** Width planettex paints at close range (main.ts updatePaints: 2048 when big on screen). */
export const PAINT_WIDTH = 2048;
/** Physics lattice spacing at the equator, m. */
export const LATTICE_SPACING = 20;
/** Smallest feature the full field carries, m. */
const FINEST = 60;

export interface World {
  def: BodyDef;
  /** Painted (or photographed-equivalent) ground type; null for no solid ground. */
  type: GroundType;
  seed: number;
  /** Mean radius, m (sea level on temperate and ocean worlds). */
  R: number;
  /** Surface gravity, m/s^2. */
  g: number;
  /** Relief budget H, m: the scale every component is set against (see reliefBudget). */
  H: number;
  /** Uses a photograph: no relief larger than a photo texel. */
  photo: boolean;
  /** Has a sea at radius R. */
  sea: boolean;
  /** Equilibrium temperature, K. */
  temp: number;
  /** Full height, m above R, at (lat, lon) degrees, NOT on the lattice (use groundFor for the physics). */
  height(lat: number, lon: number): number;
  /** Coarse height (globe form), m. */
  coarse(lat: number, lon: number): number;
  /** Height at a unit vector in planettex axes (x = cos lat cos lon, y = sin lat, z = -cos lat sin lon). */
  at(x: number, y: number, z: number, fine: boolean, info?: PointInfo): number;
  /** planettex's own relief value o.h at a unit vector (unit radii): for the agreement test. */
  paintShape(x: number, y: number, z: number): number;
  lattice: Lattice;
}

/**
 * The relief budget H of a body, m: about the full range of its ground. It
 * falls as gravity rises (rock and ice hold up mountains in proportion to
 * strength / (density g)), and on small bodies is capped at 5% of the radius.
 * Moon 19.6 km (measured range 19.0), Mars 13.0 km (+ volcanoes), an Earth 8 km,
 * Ceres 23.5 km (capped by size; measured ~15). Times a factor for the kind:
 * ice is weak and relaxes, lava resurfaces, seas drown the low ground.
 */
export function reliefBudget(R: number, g: number, type: GroundType): number {
  const kind: Record<GroundType, number> = { airless: 1, desert: 1, ice: 0.6, lava: 0.5, temperate: 0.8, ocean: 0.6, generic: 0.8, gas: 0, icegiant: 0 };
  return Math.min(25e3 / Math.sqrt(Math.max(g, 0.05)), 0.05 * R) * kind[type];
}

const worlds = new Map<string, World | null>();

/** The world model for a body (memoised by id), or null for stars, stations, ships and giants. */
export function worldOf(def: BodyDef): World | null {
  const hit = worlds.get(def.id);
  if (hit !== undefined && (hit === null || hit.def === def || (hit.def.radius === def.radius && hit.def.mu === def.mu))) return hit;
  const w = makeWorld(def);
  worlds.set(def.id, w);
  return w;
}

/**
 * planettex's relief value o.h for a painted surface spec at a paint width,
 * exactly (unit radii): what the normal map is made from. For the agreement
 * test, and for planettex to take over at wiring time.
 */
export function paintShapeOf(spec: { seed: number; type: GroundType; temp?: number | null }, width = PAINT_WIDTH): (x: number, y: number, z: number) => number {
  const ev = evaluator(spec.type, spec.seed, spec.temp ?? 250, width, 1e6, 1, 1e4, false);
  const acc: Acc = { paint: 0, m: 0, floor: 0, floorR: 0 };
  return (x, y, z) => {
    ev(x, y, z, false, acc, null);
    return acc.paint;
  };
}

function makeWorld(def: BodyDef): World | null {
  if (def.kind === 'star' || def.kind === 'station' || def.kind === 'ship') return null;
  const painted = paintedTypeOf(def);
  const photo = !painted ? SOL_PHOTO[def.id] : undefined;
  const type: GroundType = painted?.type ?? photo?.type ?? 'airless';
  if (type === 'gas' || type === 'icegiant') return null;
  const seed = seedOf(def.id);
  const R = def.radius, g = def.mu / (R * R);
  const temp = painted?.temp ?? photo?.temp ?? 100;
  const H = reliefBudget(R, g, type);
  const isPhoto = !painted;
  const ev = evaluator(type, seed, temp, PAINT_WIDTH, R, g, H, isPhoto);
  const acc: Acc = { paint: 0, m: 0, floor: 0, floorR: 0 };
  const at = (x: number, y: number, z: number, fine: boolean, info?: PointInfo) => ev(x, y, z, fine, acc, info ?? null);
  const dir = (lat: number, lon: number): [number, number, number] => {
    const cl = Math.cos(lat * D);
    return [cl * Math.cos(lon * D), Math.sin(lat * D), -cl * Math.sin(lon * D)];
  };
  const w: World = {
    def, type, seed, R, g, H, photo: isPhoto, sea: type === 'temperate' || type === 'ocean', temp,
    height: (lat, lon) => at(...dir(lat, lon), true),
    coarse: (lat, lon) => at(...dir(lat, lon), false),
    at,
    paintShape: (x, y, z) => {
      ev(x, y, z, false, acc, null);
      return acc.paint;
    },
    lattice: makeLattice(R),
  };
  return w;
}

/** Fine detail shared by every type: small craters and roughness. */
function fineDetail(seed: number, R: number, g: number, H: number, type: GroundType, startScale: number, craterDensity: number, rough: number, photo: boolean) {
  const nf = makeNoise(seed + 77);
  const P: CraterPhys = { R, Dt: craterDt(g, type), cap: 0.45 * H };
  // Crater scales from startScale up, x2.4, until the largest crater of the scale is under FINEST.
  const scales: number[] = [];
  if (craterDensity > 0) for (let s = startScale; (0.3 / s) * R > FINEST && scales.length < 10; s *= 2.4) scales.push(s);
  // Roughness octaves: feature size R / f from where the painting (or photo) stops, down to FINEST.
  const f0 = photo ? PHOTO_WIDTH / TAU : 200;
  const octs: [number, number][] = [];
  for (let f = f0; R / f > FINEST && octs.length < 14; f *= 2.03) octs.push([f, rough * 0.008 * (R / f)]);
  return (x: number, y: number, z: number, acc: Acc): number => {
    let h = 0;
    for (let k = 0; k < scales.length; k++) {
      acc.m = 0;
      craters(x, y, z, scales[k], craterDensity, seed + 1000 + 37 * k, P, acc, false);
      h += acc.m;
    }
    for (let k = 0; k < octs.length; k++) {
      const [f, a] = octs[k];
      h += a * nf(x * f + k * 31.7, y * f - k * 17.3, z * f + k * 5.1);
    }
    return h;
  };
}

const craterDt = (g: number, type: GroundType) => Math.min(60e3, Math.max(3e3, 15e3 * (1.62 / Math.max(g, 0.05)))) * (type === 'ice' ? 0.6 : 1);

/**
 * The per-type evaluator. Each block repeats the planettex painter's setup
 * (every random draw, in order) and its relief sum, and beside it the
 * physical metres.
 */
function evaluator(type: GroundType, seed: number, T: number, width: number, R: number, g: number, H: number, photo: boolean): Evaluator {
  const r = rng(seed);
  const P: CraterPhys = { R, Dt: craterDt(g, type), cap: 0.45 * H };
  // Broad swells and plains: the budget, but no more than the Moon's share of
  // the radius, so on small bodies craters stay the main relief, as painted.
  const Hb = Math.min(H, 0.0125 * R);
  const none = (): Evaluator => (_x, _y, _z, _f, acc, info) => {
    acc.paint = 0;
    if (info) Object.assign(info, { material: 'rock', craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 });
    return 0;
  };

  if (photo) {
    // No relief on the globe; small craters and roughness only, below a texel of the photo.
    const startScale = (0.3 * PHOTO_WIDTH) / TAU;
    const craterD = type === 'airless' ? 0.6 : type === 'ice' ? 0.3 : type === 'desert' ? 0.35 : 0;
    const fine = fineDetail(seed, R, g, H, type, startScale, craterD, type === 'ice' ? 0.6 : 0.8, true);
    const material: Material = type === 'ice' ? 'ice' : type === 'generic' ? 'rock' : 'regolith';
    return (x, y, z, f, acc, info) => {
      acc.paint = 0;
      if (info) Object.assign(info, { material, craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 });
      return f ? fine(x, y, z, acc) : 0;
    };
  }

  if (type === 'airless') {
    const n2 = makeNoise(seed + 1);
    pick(r); jitter(r); // base
    r(); // dk
    jitter(r); // dark
    jitter(r); // warm
    const mariaCover = r() < 0.3 ? 0 : 0.1 + r() * 0.35;
    const mariaField = (x: number, y: number, z: number) => fbm(n2, x * 1.1 + 4, y * 1.1, z * 1.1, 5, 0.45);
    const mariaAt = quantile(mariaField, 1 - mariaCover, seed + 2);
    const density = 0.35 + 0.65 * r();
    const scales = craterScales(width, density);
    r(); // rays
    const fine = fineDetail(seed, R, g, H, type, 34 * 2.4, 0.7 * density, 1, false);
    return (x, y, z, f, acc, info) => {
      acc.paint = 0; acc.m = 0; acc.floorR = 0;
      const mf = mariaField(x, y, z);
      const mare = mariaCover > 0 ? smooth(mariaAt - 0.02, mariaAt + 0.1, mf) : 0;
      for (let k = 0; k < scales.length; k++) craters(x, y, z, scales[k][0], scales[k][1] * (k > 0 ? 1 - 0.75 * mare : 1), seed + k * 101, P, acc, true);
      const base = fbm(n2, x * 3, y * 3, z * 3, 5);
      const cr = acc.paint, crm = acc.m, floorR = acc.floorR;
      acc.paint = 0.002 * base - 0.0015 * mare + cr;
      let h = 0.2 * Hb * base - 0.12 * Hb * mare + crm;
      if (info) Object.assign(info, { material: 'regolith', craterFloor: floorR, plain: mare, volcano: 0, canyon: 0, shore: 1 });
      if (f) h += fine(x, y, z, acc);
      return h;
    };
  }

  if (type === 'desert') {
    const n = makeNoise(seed), n2 = makeNoise(seed + 1), n3 = makeNoise(seed + 2);
    void n3;
    const hot = T > 400;
    void hot;
    pick(r); jitter(r); // dust
    r(); // bright
    jitter(r); r(); // basalt
    jitter(r); // ice
    const darkField = (x: number, y: number, z: number) => fbm(n2, x * 1.6 + 2, y * 1.6, z * 1.6, 5);
    const darkAt = quantile(darkField, 1 - (0.15 + 0.3 * r()), seed + 3);
    const Ts = T + 15;
    const cap = Ts < 170 ? 58 + 10 * r() : Ts < 230 ? 68 + 12 * r() : Ts < 270 ? 80 + 6 * r() : 95;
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
    const cdens = 0.15 + 0.35 * r();
    const scales = craterScales(width, cdens).slice(1);
    const capS = Math.sin((Math.min(90, cap) * Math.PI) / 180);
    const fine = fineDetail(seed, R, g, H, type, 34 * 2.4, 0.7 * cdens, 0.8, false);
    return (x, y, z, f, acc, info) => {
      acc.paint = 0; acc.m = 0; acc.floorR = 0;
      for (let k = 0; k < scales.length; k++) craters(x, y, z, scales[k][0], scales[k][1], seed + k * 131, P, acc, true);
      const land = fbm(n, x * 1.4, y * 1.4, z * 1.4, 6);
      const dk = smooth(darkAt - 0.1, darkAt + 0.12, darkField(x, y, z));
      let h = 0.006 * land - 0.002 * dk + acc.paint;
      let m = 0.3 * Hb * land - 0.06 * Hb * dk + acc.m;
      let canyon = 0, volc = 0;
      if (canyonOn) {
        const gg = x * canyonAxis[0] + y * canyonAxis[1] + z * canyonAxis[2];
        const belt = Math.exp(-((gg / 0.16) ** 2));
        if (belt > 0.02) {
          const rv = ridged(n2, x * 3 + 30, y * 3, z * 3, 2);
          const cut = smooth(0.84, 0.97, rv) * belt;
          h -= 0.01 * cut;
          m -= 0.35 * H * cut;
          canyon = belt * smooth(0.6, 0.84, rv);
        }
      }
      for (const [vx, vy, vz, vr] of volcanoes) {
        const d = Math.acos(Math.min(1, x * vx + y * vy + z * vz)) / vr;
        if (d > 2.5) continue;
        h += 0.012 * vr * 10 * Math.exp(-d * d) - 0.006 * vr * 10 * Math.exp(-((d / 0.15) ** 2));
        m += 1.4 * H * (vr / 0.12) * Math.exp(-d * d) - 0.25 * H * (vr / 0.12) * Math.exp(-((d / 0.15) ** 2));
        volc = Math.max(volc, Math.exp(-((d - 1.6) ** 2) * 2));
      }
      acc.paint = h;
      if (info) {
        const frost = cap < 90 && Math.abs(y) > capS;
        Object.assign(info, { material: frost ? 'ice' : 'regolith', craterFloor: acc.floorR, plain: dk, volcano: volc, canyon, shore: 1 });
      }
      if (f) m += fine(x, y, z, acc);
      return m;
    };
  }

  if (type === 'ice') {
    const n = makeNoise(seed), n2 = makeNoise(seed + 1), n3 = makeNoise(seed + 2);
    const cracked = r() < 0.55;
    pick(r); jitter(r); // base
    pick(r); jitter(r); // stain
    jitter(r); // blue
    const patchField = (x: number, y: number, z: number) => fbm(n2, x * 1.8 + 3, y * 1.8, z * 1.8, 5);
    const patchAt = quantile(patchField, 1 - (0.15 + 0.35 * r()), seed + 4);
    const arcs: { a: number[]; c: number; m: number[]; ext: number; w: number; ridge: boolean }[] = [];
    const count = cracked ? 25 + Math.floor(r() * 40) : 0;
    const unitv = (): number[] => {
      const zz = 2 * r() - 1, a = 2 * Math.PI * r(), q = Math.sqrt(1 - zz * zz);
      return [q * Math.cos(a), zz, q * Math.sin(a)];
    };
    for (let k = 0; k < count; k++) {
      const a = unitv(), c = (r() - 0.5) * 0.5;
      const m = unitv();
      const w = 0.002 + 0.01 * r() * r(), wMin = (0.6 * 2 * Math.PI) / width;
      const ext = Math.cos(0.5 + 2 * r());
      r(); // s (strength of the stain)
      arcs.push({ a, c, m, ext, w: Math.max(w, wMin), ridge: w > Math.max(0.006, 4 * wMin) });
    }
    const cdens = cracked ? 0.1 * r() : 0.15 + 0.4 * r();
    const scales = craterScales(width, cdens);
    const fine = fineDetail(seed, R, g, H, type, 34 * 2.4, 0.7 * cdens, 0.6, false);
    return (x, y, z, f, acc, info) => {
      acc.paint = 0; acc.m = 0; acc.floorR = 0;
      for (let k = 0; k < scales.length; k++) craters(x, y, z, scales[k][0], scales[k][1], seed + k * 71, P, acc, true);
      const patch = smooth(patchAt - 0.03, patchAt + 0.1, patchField(x, y, z));
      const base = fbm(n, x * 4, y * 4, z * 4, 5);
      let h = 0.002 * base + acc.paint;
      let m = 0.15 * Hb * base + acc.m;
      if (cracked) {
        const wob = 0.012 * n2(x * 7, y * 7, z * 7);
        let ridge = 0;
        for (const L of arcs) {
          const d = Math.abs(x * L.a[0] + y * L.a[1] + z * L.a[2] - L.c + wob);
          if (d > 2.5 * L.w) continue;
          const along = x * L.m[0] + y * L.m[1] + z * L.m[2];
          const fade = smooth(L.ext - 0.05, L.ext + 0.15, along);
          if (fade <= 0) continue;
          const t = d / L.w;
          ridge += fade * Math.exp(-((t / 0.35) ** 2)) * (L.ridge ? 1 : 0);
        }
        const web = smooth(0.94, 0.99, 1 - Math.abs(n3(x * 14, y * 14, z * 14))) * 0.35 * Math.min(1, width / 1024);
        h += 0.0012 * Math.min(1, ridge) - 0.0004 * web;
        m += 0.03 * H * Math.min(1, ridge) - 0.01 * H * web;
      } else {
        h += 0.002 * patch;
        m += 0.06 * Hb * patch;
      }
      acc.paint = h;
      if (info) Object.assign(info, { material: 'ice', craterFloor: acc.floorR, plain: patch, volcano: 0, canyon: 0, shore: 1 });
      if (f) m += fine(x, y, z, acc);
      return m;
    };
  }

  if (type === 'lava') {
    const n = makeNoise(seed), n2 = makeNoise(seed + 1), n3 = makeNoise(seed + 2);
    const heat = clamp01((T - 400) / 1400);
    pick(r); jitter(r); // crust
    jitter(r); // ash
    const lakeField = (x: number, y: number, z: number) => fbm(n2, x * 1.5, y * 1.5, z * 1.5, 5);
    const lakeAt = quantile(lakeField, 1 - (0.03 + 0.25 * heat * r()), seed + 5);
    const plate = 4 + 5 * r(), crackW = 0.04 + 0.05 * heat;
    const fine = fineDetail(seed, R, g, H, type, 34 * 2.4, 0, 0.7, false);
    return (x, y, z, f, acc, info) => {
      const wx = 0.15 * fbm(n3, x * 3, y * 3, z * 3, 3);
      const e1 = cellEdge(x * plate + wx, y * plate - wx, z * plate + wx, seed);
      const e2 = cellEdge(x * plate * 3.1 + 5, y * plate * 3.1, z * plate * 3.1, seed + 9);
      const cr = Math.max(smooth(crackW, 0, e1), 0.55 * smooth(crackW * 0.8, 0, e2));
      const lake = smooth(lakeAt - 0.01, lakeAt + 0.04, lakeField(x, y, z));
      const base = fbm(n, x * 5, y * 5, z * 5, 5);
      acc.paint = 0.003 * base - 0.002 * cr - 0.002 * lake;
      let m = 0.25 * H * base - 0.04 * H * cr - 0.06 * H * lake;
      if (info) {
        const seam = 0.35 + 0.65 * smooth(-0.25, 0.3, n2(x * 2.5 + 7, y * 2.5, z * 2.5));
        const glow = Math.max(cr * seam * (0.55 + 0.45 * heat), lake);
        Object.assign(info, { material: glow > 0.3 ? 'lava' : 'rock', craterFloor: 0, plain: lake, volcano: 0, canyon: 0, shore: 1 });
      }
      if (f) m += fine(x, y, z, acc);
      return m;
    };
  }

  if (type === 'temperate' || type === 'ocean') {
    const n = makeNoise(seed), n2 = makeNoise(seed + 1), w = makeNoise(seed + 2);
    let field: Noise, sea: number;
    if (type === 'temperate') {
      const land = 0.18 + 0.45 * r();
      field = (x, y, z) => {
        const wx = fbm(w, x * 1.2, y * 1.2, z * 1.2, 3);
        return fbm(n, x * 0.9 + wx * 0.35, y * 0.9 - wx * 0.25, z * 0.9 + wx * 0.3, 7, 0.47);
      };
      sea = quantile(field, 1 - land, seed + 3);
    } else {
      field = (x, y, z) => fbm(n, x * 2, y * 2, z * 2, 6);
      sea = quantile(field, 0.96 + 0.035 * r(), seed + 3);
    }
    const Tsurf = T + 30;
    const fine = fineDetail(seed, R, g, H, type, 34 * 2.4, 0, 0.6, false);
    return (x, y, z, f, acc, info) => {
      const c0 = field(x, y, z);
      const Tlat = Tsurf + 12 - 52 * Math.pow(Math.abs(y), 1.5);
      if (c0 < sea) {
        acc.paint = 0;
        if (info) Object.assign(info, { material: 'water', craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: c0 - sea });
        return 0;
      }
      let alt: number, m: number;
      if (type === 'temperate') {
        const e = c0 - sea;
        const ridge = ridged(n2, x * 3, y * 3, z * 3, 5);
        alt = clamp01(e / 0.25) * 0.7 + smooth(0.05, 0.25, e) * ridge * 0.5;
        acc.paint = 0.001 + 0.005 * alt;
        m = 2 + 0.6 * H * alt;
        if (f) m = Math.max(1, m + smooth(0, 0.02, e) * fine(x, y, z, acc));
      } else {
        alt = clamp01((c0 - sea) / 0.12);
        acc.paint = 0.001 + 0.004 * alt;
        m = 2 + 0.5 * H * alt;
        if (f) m = Math.max(1, m + smooth(0, 0.02, c0 - sea) * fine(x, y, z, acc));
      }
      if (info) Object.assign(info, { material: Tlat - 45 * alt < 253 ? 'snow' : 'soil', craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: c0 - sea });
      return m;
    };
  }

  if (type === 'generic') {
    const n2 = makeNoise(seed + 1);
    const fine = fineDetail(seed, R, g, H, type, 34 * 2.4, 0, 0.8, false);
    return (x, y, z, f, acc, info) => {
      const b = fbm(n2, x * 3, y * 3, z * 3, 5);
      acc.paint = 0.004 * b;
      let m = 0.3 * H * b;
      if (info) Object.assign(info, { material: 'rock', craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 });
      if (f) m += fine(x, y, z, acc);
      return m;
    };
  }
  return none();
}

// =====================================================================
// 3. The physics lattice: the ground a ship stands on
// =====================================================================

/**
 * A latitude-longitude lattice about LATTICE_SPACING apart at the equator:
 * N columns (a multiple of 256, so the coarser levels of the terrain patch
 * also close at the seam), N / 2 rows. Vertex (i, j) is at lon -180 + i dlon,
 * lat -90 + j dlat. Cell (i, j) is split along the diagonal from (i+1, j) to
 * (i, j+1): with fx, fy the cell fractions, fx + fy <= 1 is the triangle
 * (i,j) (i+1,j) (i,j+1), otherwise (i+1,j+1) (i,j+1) (i+1,j).
 */
export interface Lattice {
  N: number;
  M: number;
  /** Degrees between columns and between rows. */
  dlon: number;
  dlat: number;
  /** Actual spacing at the equator, m. */
  spacing: number;
}

function makeLattice(R: number): Lattice {
  const N = Math.max(256, 256 * Math.round((TAU * R) / (LATTICE_SPACING * 256)));
  return { N, M: N / 2, dlon: 360 / N, dlat: 360 / N, spacing: (TAU * R) / N };
}

/**
 * A VertexRadius (surface.ts: radius from texture coordinate u, uvY) over the
 * world's full (or coarse) field, with the sites' levelled patches pressed in
 * by surface.ts `levelled`, exactly as the Moon's mesh is levelled.
 */
export function worldVertexRadius(w: World, patches: readonly Levelled[], fine: boolean): VertexRadius {
  const base: VertexRadius = (u, uvY) => {
    const lat = 90 - (1 - uvY) * 180, lon = u * 360 - 180;
    return w.R + (fine ? w.height(lat, lon) : w.coarse(lat, lon));
  };
  return levelled(base, patches, w.R);
}

/** Radius at lattice vertex (i, j), levelled, with a small cache. */
function latticeVertex(w: World, patches: readonly Levelled[]) {
  const L = w.lattice;
  const vr = worldVertexRadius(w, patches, true);
  const cache = new Map<number, number>();
  return (i: number, j: number): number => {
    i = ((i % L.N) + L.N) % L.N;
    j = Math.max(0, Math.min(L.M, j));
    const key = j * L.N + i;
    let v = cache.get(key);
    if (v === undefined) {
      if (cache.size > 20000) cache.clear();
      v = vr(i / L.N, j / L.M);
      cache.set(key, v);
    }
    return v;
  };
}

/** Interpolate a lattice at (lat, lon) over its triangles. */
function latticeGround(L: Lattice, vertex: (i: number, j: number) => number, lat: number, lon: number): number {
  const x = ((((lon + 180) % 360) + 360) % 360) / L.dlon, y = Math.max(0, Math.min(L.M - 1e-9, (lat + 90) / L.dlat));
  const i = Math.floor(x), j = Math.min(L.M - 1, Math.floor(y));
  const fx = x - i, fy = y - j;
  if (fx + fy <= 1) {
    const a = vertex(i, j), b = vertex(i + 1, j), c = vertex(i, j + 1);
    return a + (b - a) * fx + (c - a) * fy;
  }
  const a = vertex(i + 1, j + 1), b = vertex(i, j + 1), c = vertex(i + 1, j);
  return a + (b - a) * (1 - fx) + (c - a) * (1 - fy);
}

/**
 * The Ground (surface.ts) for any body that has no height map: the full field
 * on the physics lattice, levelled under the sites (same Levelled patches as
 * levelledFor gives the drawn mesh), each site's apron a true plane.
 * Returns surface.ts smooth-sphere behaviour (def.radius) for bodies with no
 * solid ground model (giants, stars, stations).
 */
export function groundFor(def: BodyDef, sites: readonly SurfaceSite[] = []): Ground {
  const w = worldOf(def);
  const patches = levelledFor(def.id, sites);
  if (!w) return (lat, lon) => apronGround(lat, lon, patches, def.radius) ?? def.radius;
  const vertex = latticeVertex(w, patches);
  return (lat, lon) => apronGround(lat, lon, patches, w.R) ?? latticeGround(w.lattice, vertex, lat, lon);
}

/** What touchdown and the HUD need to know about a point. */
export interface SurfaceInfo {
  /** Ground radius, m (identical to groundFor's). */
  radius: number;
  /** Height above the mean radius (sea level), m. */
  height: number;
  material: Material;
  /** Slope of the ground over one lattice cell, degrees. */
  slope: number;
  /** Downhill direction, degrees from north towards east (NaN on the flat). */
  downhill: number;
  /** On a site's apron. */
  apron: boolean;
  /** Scenery the site chooser uses. */
  craterFloor: number;
  plain: number;
}

/** surfaceAt(def, sites)(lat, lon): the ground under a point, as the physics sees it. */
export function surfaceAt(def: BodyDef, sites: readonly SurfaceSite[] = []): (lat: number, lon: number) => SurfaceInfo {
  const w = worldOf(def);
  const ground = groundFor(def, sites);
  const patches = levelledFor(def.id, sites);
  const info: PointInfo = { material: 'rock', craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 };
  return (lat, lon) => {
    const radius = ground(lat, lon);
    const R = def.radius;
    const apron = apronGround(lat, lon, patches, R) !== null;
    if (!w) return { radius, height: radius - R, material: 'rock', slope: 0, downhill: NaN, apron, craterFloor: 0, plain: 0 };
    // Slope from the lattice ground a cell apart each way (exactly the surface the ship stands on).
    const s = w.lattice.spacing;
    const p = (e: number, n: number) => {
      const q = offsetLatLon(lat, lon, e, n, R);
      return ground(q.lat, q.lon);
    };
    const ge = (p(s, 0) - p(-s, 0)) / (2 * s), gn = (p(0, s) - p(0, -s)) / (2 * s);
    const grad = Math.hypot(ge, gn);
    const cl = Math.cos(lat * D);
    w.at(cl * Math.cos(lon * D), Math.sin(lat * D), -cl * Math.sin(lon * D), false, info);
    let material: Material = info.material;
    // Sea: the ground is the sea surface (radius R) over water.
    if (w.sea && info.shore < 0 && !apron) material = 'water';
    if (material === 'regolith' && grad > Math.tan(30 * D)) material = 'rock';
    return {
      radius, height: radius - R, material, slope: Math.atan(grad) / D, downhill: grad > 1e-6 ? ((Math.atan2(-ge, -gn) / D) + 360) % 360 : NaN,
      apron, craterFloor: info.craterFloor, plain: info.plain,
    };
  };
}

/** Highest and lowest ground relative to the mean radius, m (for surface.ts minSafeOrbitHeight). Conservative: sampled plus a margin. */
export function terrainRangeOf(def: BodyDef): TerrainRange {
  const w = worldOf(def);
  if (!w) return { min: 0, max: 0 };
  const cached = ranges.get(def.id);
  if (cached) return cached;
  const r = rng(w.seed ^ 0x2545f491);
  let lo = Infinity, hi = -Infinity;
  const tops: [number, number, number][] = [], lows: [number, number, number][] = [];
  for (let k = 0; k < 8000; k++) {
    const zz = 2 * r() - 1, a = TAU * r(), q = Math.sqrt(1 - zz * zz);
    const lat = Math.asin(zz) / D, lon = Math.atan2(-q * Math.sin(a), q * Math.cos(a)) / D;
    const h = w.coarse(lat, lon);
    tops.push([h, lat, lon]);
    lows.push([-h, lat, lon]);
  }
  // Climb from the highest (and down from the lowest) few samples: sampling alone misses the tops of narrow peaks.
  for (const [list, sign] of [[tops, 1], [lows, -1]] as const) {
    list.sort((p, q) => q[0] - p[0]);
    for (const [h0, lat0, lon0] of list.slice(0, 12)) {
      let best = h0, lat = lat0, lon = lon0, step = 0.5;
      while (step > 0.002) {
        let moved = false;
        for (const [dl, dn] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
          const la = Math.max(-90, Math.min(90, lat + dl)), lo2 = lon + dn / Math.max(0.05, Math.cos(lat * D));
          const v = sign * w.coarse(la, lo2);
          if (v > best) { best = v; lat = la; lon = lo2; moved = true; }
        }
        if (!moved) step /= 2;
      }
      if (sign > 0) hi = Math.max(hi, best);
      else lo = Math.min(lo, -best);
    }
  }
  // Sampling misses the very tops of peaks and the fine detail adds a little:
  // widen by a fifth of the relief budget (and by 3% for the fine detail's own reach).
  const out = { min: Math.min(0, lo - 0.2 * w.H), max: hi + 0.2 * w.H + 0.03 * w.H };
  ranges.set(def.id, out);
  return out;
}
const ranges = new Map<string, TerrainRange>();

// =====================================================================
// 4. Who can land where
// =====================================================================

export interface Landability {
  /** A ship can put down here now (airless or thin air the guidance ignores). */
  landable: boolean;
  /** Has a real atmosphere: excluded until entry and drag are modelled; its ground is still defined. */
  needsAtmosphere: boolean;
  /** Has thin air that is ignored (Mars, Pluto, Triton): landable, but say so. */
  thinAir: boolean;
  /** Uses surface.ts's real height map rather than this file. */
  heightMap: boolean;
  reason: string;
  type: GroundType | null;
  /** Surface gravity, m/s^2. */
  gravity: number;
  /** Escape speed, m/s. */
  escape: number;
  /** surface.ts guideDescent / guideAscent fly it (gravity no more than half the ship's thrust; see descentOptions). */
  autopilot: boolean;
}

/** Lumpy small bodies (render/rocks.ts isRock): out of scope here. */
const ROCK_IDS = new Set(['phobos', 'deimos', 'amalthea', 'hyperion', 'proteus', 'eros', 'ida', 'gaspra', 'bennu', 'apophis', 'psyche', 'vesta', 'pallas', 'juno']);
export const isLumpy = (def: BodyDef) => ROCK_IDS.has(def.id) || def.kind === 'asteroid' || (def.kind === 'moon' && def.radius < 220e3);

/**
 * Can a ship land on this body now?
 *   never:  stars, stations, ships; gas and ice giants (no surface); the lumpy
 *           small bodies of rocks.ts (out of scope: not spheres);
 *   later:  real atmospheres (needsAtmosphere): Venus, Earth, Titan; painted
 *           temperate and ocean worlds (they have clouds); and a desert, ice,
 *           or lava world whose escape speed is over 7 km/s (it keeps an
 *           atmosphere; Mars is 5.0, Earth 11.2);
 *   no:     ground hotter than 700 K (molten or near it), or gravity over
 *           0.7 of the ship's full thrust (no hover margin, `accel`);
 *   yes:    everything else, airless or with thin air ignored (Mars, Pluto,
 *           Triton, flagged thinAir).
 */
export function landability(def: BodyDef, opts: { accel?: number } = {}): Landability {
  const accel = opts.accel ?? 9.81;
  const g = def.mu / (def.radius * def.radius), escape = Math.sqrt((2 * def.mu) / Math.max(def.radius, 1));
  const base = { gravity: g, escape, thinAir: false, heightMap: false, needsAtmosphere: false, autopilot: false };
  if (def.kind === 'star' || def.kind === 'station' || def.kind === 'ship') return { ...base, landable: false, reason: 'not a solid body', type: null };
  if (isLumpy(def)) return { ...base, landable: false, reason: 'small lumpy body (rocks.ts): out of scope', type: null };
  const painted = paintedTypeOf(def);
  const photo = SOL_PHOTO[def.id];
  const type = painted?.type ?? photo?.type ?? null;
  if (type === 'gas' || type === 'icegiant' || type === null) return { ...base, landable: false, reason: 'no solid surface', type };
  const temp = painted?.temp ?? photo?.temp ?? 100;
  const air: 'none' | 'thin' | 'thick' = SOL_AIR[def.id] ?? photo?.air ??
    (type === 'temperate' || type === 'ocean' ? 'thick' : type !== 'airless' && escape > 7000 ? 'thick' : 'none');
  const heightMap = def.id === 'moon';
  if (air === 'thick') return { ...base, heightMap, landable: false, needsAtmosphere: true, reason: 'atmosphere (entry and drag not modelled yet)', type };
  if (temp > 700) return { ...base, heightMap, landable: false, reason: `surface too hot (${temp.toFixed(0)} K)`, type };
  if (g > 0.7 * accel) return { ...base, heightMap, landable: false, reason: `gravity ${(g / 9.81).toFixed(2)} g: no margin to hover`, type };
  return { ...base, heightMap, thinAir: air === 'thin', landable: true, autopilot: g <= 0.5 * accel, reason: heightMap ? 'airless; real height map' : air === 'thin' ? 'thin air, ignored' : 'airless', type };
}

/**
 * Settings for surface.ts guideDescent on any body (pass into DescentPlan and
 * the parking orbit). Measured (worldground.test.ts and a sweep, the Packet
 * at 9.81 m/s^2): with these, pad landings within 1 cm and back to orbit from
 * 0.01 g (a 250 km moon) to 0.5 g.
 *   orbit      circular parking height over the mean radius: 50 km, or the
 *              safe height over the peaks plus 10 km;
 *   periapsis  of the descent orbit over the aim's ground: 15 km, or enough
 *              to clear the highest peak by 5 km;
 *   share      of thrust the braking is planned at: 0.6, or less on small
 *              slow worlds so the braking distance is four times the
 *              periapsis height (with 0.6 a world slower than ~0.8 km/s at
 *              the surface would pass the gate before braking was due, and
 *              never light the drive).
 */
export function descentOptions(def: BodyDef, aimGroundRadius: number, accel = 9.81): { orbit: number; periapsis: number; share: number } {
  const range = terrainRangeOf(def);
  const R = def.radius;
  const safe = Math.max(0, range.max) + Math.max(5000, 0.005 * R); // surface.ts minSafeOrbitHeight
  const orbit = Math.max(50e3, safe + 10e3);
  const periapsis = Math.max(15000, range.max - (aimGroundRadius - R) + 5000);
  const vp = Math.sqrt(def.mu / (aimGroundRadius + periapsis));
  const share = Math.max(0.03, Math.min(0.6, (vp * vp) / (2 * accel * 4 * periapsis)));
  return { orbit, periapsis, share };
}

/**
 * Touchdown judged with the ground's nature (wrap surface.ts classifyTouchdown;
 * nothing there changes):
 *   water           lost, whatever the speed: the sea is not a landing ground;
 *   lava            lost;
 *   slope > 12 deg  the legs cannot level her: she topples (crash);
 *   otherwise       classifyTouchdown with the tilt taken as at least the
 *                   ground's slope (the legs settle to the ground), so 5..12
 *                   deg slopes give a hard landing, under 5 the usual rules.
 * Pads and aprons are flat (slope ~0), so pad landings are unchanged.
 */
export function judgeTouchdown(c: Contact, bodyId: string, ground: SurfaceInfo, gear: Gear = PACKET_GEAR, sites?: readonly SurfaceSite[]): Touchdown {
  if (ground.material === 'water') return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: 'came down in the sea' };
  if (ground.material === 'lava') return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: 'came down on molten rock' };
  const slope = ground.slope * D;
  if (slope > TOUCHDOWN.tiltCrash) return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: `toppled on a ${ground.slope.toFixed(0)} deg slope` };
  return classifyTouchdown({ ...c, tilt: Math.max(c.tilt, slope) }, bodyId, gear, sites);
}

// =====================================================================
// 5. Generated surface bases
// =====================================================================

export type SiteKind = 'mine' | 'iceworks' | 'port' | 'outpost';
export type PadLayout = 'square' | 'line' | 'arc' | 'ring' | 'pair';

/** A generated surface base: a SurfaceSite (use it wherever surface.ts takes one) plus what the base model and the market need. */
export interface GeneratedSite extends SurfaceSite {
  kind: SiteKind;
  /** 1 outpost .. 3 port: how much the base model builds. */
  size: 1 | 2 | 3;
  /** For buildBase(site, { seed }). */
  seed: number;
  layout: PadLayout;
  /** What it stands in: 'crater floor', 'mare', 'ice plain edge', 'volcano foot', 'canyon rim', 'plain'. */
  setting: string;
  /** Market hook (see siteMarket). */
  market: MarketHint;
  /** Body facts at the time of generation (for the HUD). */
  gravity: number;
  thinAir: boolean;
}

/** What a surface base makes and lacks, as data for trade.ts. */
export interface MarketHint {
  /** Affinity nudges, -1..1, to add to what the body's environment gives (trade.ts Affinities). */
  bias: Partial<Record<string, number>>;
  /** Multiplies development (a surface base is smaller than an orbital port). */
  devScale: number;
}

const SITE_WORDS = [
  'Shingle', 'Saltings', 'Breakwater', 'Driftwood', 'Ballast', 'Keelson', 'Foreshore', 'Tideline', 'Sandbar', 'Shoal',
  'Lugger', 'Barque', 'Pinnace', 'Hawser', 'Davit', 'Bollard', 'Sheerwater', 'Whitecap', 'Longshore', 'Cutwater',
  'Holdfast', 'Brigantine', 'Spritsail', 'Topsail', 'Grapnel', 'Kedge', 'Marline', 'Saltpan', 'Cockle', 'Fairlead',
];
const SITE_PATTERNS = [(w: string) => `${w} Hard`, (w: string) => `${w} Quay`, (w: string) => `${w} Landing`, (w: string) => `${w} Staithe`, (w: string) => `${w} Strand`, (w: string) => `${w} Wharf`];
/** Never reuse these. */
const RESERVED = ['High Dock', 'Port Tranquil', 'Mars Roads', 'Midbay Hard', 'Midbay', 'Tranquil'];

/** Where buildBase (render/base.ts, as built for Midbay) puts its works, in site metres: pads must keep clear. [east0, north0, east1, north1] */
export const BASE_KEEPOUT: [number, number, number, number][] = [
  [-300, -280, 280, 260], // habitat, works, tank farm, crane, dishes, floodlights
  [-380, -60, -190, 130], // solar masts
  [30, -200, 410, -130], // rail and crane
  [360, -270, 1340, -210], // mass driver
  [-130, 380, 130, 460], // surface-shuttle stand
  [290, 130, 310, 150], [-430, 200, -410, 220], // parked rovers
];

/** Frontier development as trade.ts buildProfile computes it for a system's first station (copied: hash, unit). */
export function frontierDev(starIndex: number, pc: number | null): number {
  const hash = (...parts: number[]) => {
    let h = 2166136261;
    for (const p of parts) {
      h = Math.imul(h ^ (p | 0), 16777619);
      h ^= h >>> 15;
      h = Math.imul(h, 2246822507);
      h ^= h >>> 13;
    }
    return h >>> 0;
  };
  const unit = hash(starIndex, 4242) / 4294967296;
  const dev = 0.55 * Math.exp(-(pc ?? 30) / 9) * (0.6 + 0.8 * unit);
  return Math.min(0.65, Math.max(0.05, dev));
}

export interface SystemContext {
  /** Every body of the system (buildStarSystem's list, or SOL). */
  defs: readonly BodyDef[];
  /** The catalogue star for a generated system; leave out for Sol. */
  star?: { index: number; pc: number | null };
  /** The ship's thrust, for landability. Default 9.81. */
  accel?: number;
}

/** Sol's surface bases: chosen, not scored. Midbay Hard (surface.ts) is the Moon's. */
const SOL_BASES: { id: string; kind: SiteKind; size: 1 | 2 | 3 }[] = [
  { id: 'mars', kind: 'port', size: 3 },
  { id: 'ceres', kind: 'iceworks', size: 2 },
  { id: 'callisto', kind: 'iceworks', size: 2 },
];

const siteCache = new Map<string, GeneratedSite[]>();

/** Every generated surface base of a system (memoised). Deterministic from the ids. */
export function systemSites(ctx: SystemContext): GeneratedSite[] {
  const key = ctx.star ? `s${ctx.star.index}` : 'sol';
  const hit = siteCache.get(key);
  if (hit) return hit;
  const accel = ctx.accel ?? 9.81;
  const taken = new Set<string>(ctx.defs.map((d) => d.name));
  const out: GeneratedSite[] = [];
  const stationHosts = new Set(ctx.defs.filter((d) => d.kind === 'station' && d.parent).map((d) => d.parent!));
  if (!ctx.star) {
    for (const b of SOL_BASES) {
      const def = ctx.defs.find((d) => d.id === b.id);
      if (!def || !landability(def, { accel }).landable) continue;
      const s = makeSite(def, 1, b.kind, b.size, taken, accel);
      if (s) out.push(s);
    }
  } else {
    const dev = frontierDev(ctx.star.index, ctx.star.pc);
    const scored = ctx.defs
      .filter((d) => landability(d, { accel }).landable)
      .map((d) => ({ d, score: siteScore(d, stationHosts.has(d.id)) }))
      .sort((a, b) => b.score - a.score || (a.d.id < b.d.id ? -1 : 1));
    const want = scored.length ? (dev > 0.2 && scored.length > 1 && scored[1].score > 1.5 ? 2 : 1) : 0;
    for (const { d } of scored.slice(0, want)) {
      const kind = siteKindFor(d, stationHosts.has(d.id), dev);
      const size: 1 | 2 | 3 = kind === 'port' ? 3 : kind === 'outpost' ? 1 : dev > 0.4 ? 3 : 2;
      const s = makeSite(d, 1, kind, size, taken, accel);
      if (s) out.push(s);
    }
  }
  siteCache.set(key, out);
  return out;
}

/** The generated sites on one body (systemSites filtered). */
export function sitesFor(def: BodyDef, ctx: SystemContext): GeneratedSite[] {
  return systemSites(ctx).filter((s) => s.body === def.id);
}

/** How much a body is worth a base: resources, a station overhead, comfort, ease. */
function siteScore(def: BodyDef, hasStation: boolean): number {
  const w = worldOf(def);
  if (!w) return 0;
  const T = w.temp;
  let s = 1;
  if (hasStation) s += 2;
  if (w.type === 'ice') s += 1.5; // ice: water and propellant
  else if (T < 150) s += 0.8; // cold traps hold ice
  if (w.type === 'airless' || w.type === 'desert' || w.type === 'lava') s += 1; // metals
  s += Math.exp(-(((T - 220) / 150) ** 2));
  if (w.g < 3) s += 0.5;
  s += 0.3 * rng(w.seed ^ 0x51ed)();
  return s;
}

function siteKindFor(def: BodyDef, hasStation: boolean, dev: number): SiteKind {
  const w = worldOf(def)!;
  if (dev < 0.12) return 'outpost';
  if (hasStation && dev > 0.3) return 'port';
  if (w.type === 'ice' || w.temp < 130) return 'iceworks';
  return 'mine';
}

function siteName(seed: number, taken: Set<string>): string {
  const r = rng(seed ^ 0x7001);
  for (let k = 0; k < 400; k++) {
    const word = SITE_WORDS[Math.floor(r() * SITE_WORDS.length)];
    const name = SITE_PATTERNS[Math.floor(r() * SITE_PATTERNS.length)](word);
    const suffix = name.slice(word.length);
    if ([...taken].some((t) => t.includes(word)) || RESERVED.some((x) => name.includes(x) || x.includes(word))) continue;
    if (k < 200 && [...taken].some((t) => t.endsWith(suffix))) continue; // vary the kind of name within a system
    taken.add(name);
    return name;
  }
  const name = `Landing ${seed % 1000}`;
  taken.add(name);
  return name;
}

/** Pads for a base: count by size, arrangement seeded, all clear of buildBase's works. */
export function padLayout(seed: number, size: 1 | 2 | 3, kind: SiteKind): { layout: PadLayout; pads: Pad[] } {
  const r = rng(seed ^ 0x9ad5);
  const count = size === 1 ? 2 : size === 2 ? 3 + Math.floor(r() * 2) : 5 + Math.floor(r() * 4);
  const radius = size === 1 ? 70 : 85;
  const layouts: PadLayout[] = count === 2 ? ['pair', 'line'] : count <= 4 ? ['square', 'arc', 'line', 'ring'] : ['ring', 'arc', 'square', 'line'];
  const first = Math.floor(r() * layouts.length);
  void kind;
  for (let attempt = 0; attempt < 64; attempt++) {
    const layout = layouts[(first + (attempt >> 4)) % layouts.length];
    const turn = ((attempt & 15) / 16) * TAU + r() * 0.2;
    const dist = 620 + 60 * (attempt & 3) + 120 * r();
    const pts = layoutPoints(layout, count, dist, radius);
    const pads: Pad[] = pts.map(([e, n], k) => {
      const c = Math.cos(turn), s = Math.sin(turn);
      return { id: String(k + 1), east: Math.round(e * c - n * s), north: Math.round(e * s + n * c), radius };
    });
    if (padsClear(pads)) return { layout, pads };
  }
  // Midbay's square always fits.
  return { layout: 'square', pads: [[-650, 380], [-650, -380], [650, 380], [650, -380]].slice(0, count).map(([e, n], k) => ({ id: String(k + 1), east: e, north: n, radius })) };
}

function layoutPoints(layout: PadLayout, count: number, dist: number, radius: number): [number, number][] {
  const gap = 2 * radius + 320; // berms, blast and a margin between pads
  const pts: [number, number][] = [];
  if (layout === 'pair') for (let k = 0; k < count; k++) pts.push([(k - (count - 1) / 2) * gap * 1.4, dist]);
  else if (layout === 'line') for (let k = 0; k < count; k++) pts.push([(k - (count - 1) / 2) * gap, dist]);
  else if (layout === 'square') {
    const cols = Math.ceil(count / 2);
    for (let k = 0; k < count; k++) pts.push([((k % cols) - (cols - 1) / 2) * gap * 1.3, (Math.floor(k / cols) === 0 ? 1 : -1) * dist]);
  } else if (layout === 'arc') {
    const span = Math.min(Math.PI * 0.9, (count - 1) * (gap / dist));
    for (let k = 0; k < count; k++) {
      const a = count === 1 ? 0 : -span / 2 + (span * k) / (count - 1);
      pts.push([dist * Math.sin(a), dist * Math.cos(a)]);
    }
  } else {
    const rr = Math.max(dist, (gap * count) / TAU);
    for (let k = 0; k < count; k++) pts.push([rr * Math.sin((TAU * k) / count), rr * Math.cos((TAU * k) / count)]);
  }
  return pts;
}

/** Pads clear of each other (blast) and of BASE_KEEPOUT, all within 1.3 km of the centre. */
export function padsClear(pads: readonly Pad[]): boolean {
  for (let a = 0; a < pads.length; a++) {
    const p = pads[a];
    const reach = p.radius + 25; // berm and masts
    if (Math.hypot(p.east, p.north) + p.radius > 1300) return false;
    for (const [e0, n0, e1, n1] of BASE_KEEPOUT) {
      const dx = Math.max(e0 - p.east, 0, p.east - e1), dy = Math.max(n0 - p.north, 0, p.north - n1);
      if (Math.hypot(dx, dy) < reach) return false;
    }
    for (let b = a + 1; b < pads.length; b++) {
      const q = pads[b];
      if (Math.hypot(p.east - q.east, p.north - q.north) < p.radius + q.radius + 300) return false;
    }
  }
  return true;
}

/** Latitude band (deg) a base may stand in: an equatorial orbit passes within it. */
export const SITE_MAX_LAT = 3;

/**
 * Choose where on the body: search a grid within SITE_MAX_LAT of the equator
 * for dry, flat ground (no sea, no lava, no ice cap), first on the coarse field
 * then, for the best few, on the full field over the apron and its levelling;
 * prefer scenic ground (a big crater's floor, a mare's edge, the edge of a
 * bright ice plain, a volcano's foot, a canyon's rim). The centre is snapped
 * to a physics lattice vertex, whose radius is the site's groundRadius.
 */
export function siteOn(def: BodyDef, opts: { n?: number; kind?: SiteKind; size?: 1 | 2 | 3; taken?: Iterable<string>; accel?: number } = {}): GeneratedSite | null {
  return makeSite(def, opts.n ?? 1, opts.kind ?? 'outpost', opts.size ?? 1, new Set(opts.taken ?? []), opts.accel ?? 9.81);
}

function makeSite(def: BodyDef, n: number, kind: SiteKind, size: 1 | 2 | 3, taken: Set<string>, accel: number): GeneratedSite | null {
  const w = worldOf(def);
  if (!w) return null;
  const R = w.R;
  const L = landability(def, { accel });
  const info: PointInfo = { material: 'rock', craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 };
  const dirOf = (lat: number, lon: number): [number, number, number] => {
    const cl = Math.cos(lat * D);
    return [cl * Math.cos(lon * D), Math.sin(lat * D), -cl * Math.sin(lon * D)];
  };
  const hAt = (lat: number, lon: number, fine: boolean, inf?: PointInfo) => w.at(...dirOf(lat, lon), fine, inf);
  const ring = (lat: number, lon: number, radii: number[], fine: boolean) => {
    const h0 = hAt(lat, lon, fine);
    let worst = 0;
    for (const rr of radii) for (let k = 0; k < 8; k++) {
      const q = offsetLatLon(lat, lon, rr * Math.sin((k * TAU) / 8), rr * Math.cos((k * TAU) / 8), R);
      const inf: PointInfo = { ...info };
      const h = hAt(q.lat, q.lon, fine, inf);
      if (inf.material === 'lava' || (w.sea && inf.shore < 0.01)) return Infinity;
      worst = Math.max(worst, Math.abs(h - h0));
    }
    return worst;
  };
  const rnd = rng(w.seed ^ (0x51e5 + n));
  // Stage 1: coarse.
  const cands: { lat: number; lon: number; score: number; setting: string }[] = [];
  const dLon = 1;
  const lon0 = rnd() * dLon;
  for (let lat = -2.5; lat <= 2.5; lat += 1.25) {
    for (let lon = -180 + lon0; lon < 180; lon += dLon) {
      hAt(lat, lon, false, info);
      if (info.material === 'lava' || info.material === 'ice' && w.type === 'desert') continue;
      if (w.sea && info.shore < 0.02) continue;
      const rough = ring(lat, lon, [3000, 8000], false);
      if (!isFinite(rough)) continue;
      let scenic = 0, setting = 'plain';
      if (info.craterFloor > 8000) { scenic = 1; setting = 'crater floor'; }
      else if (info.volcano > 0.5) { scenic = 0.8; setting = 'volcano foot'; }
      else if (info.canyon > 0.4) { scenic = 0.8; setting = 'canyon rim'; }
      else if (w.type === 'ice' && info.plain > 0.25 && info.plain < 0.75) { scenic = 0.8; setting = 'ice plain edge'; }
      else if ((w.type === 'airless' || w.type === 'desert') && info.plain > 0.6) { scenic = 0.4; setting = w.type === 'airless' ? 'mare' : 'dark plain'; }
      else if (w.sea && info.shore < 0.06) { scenic = 0.6; setting = 'coast'; }
      const score = -rough / Math.max(50, 0.01 * w.H) + scenic + 0.2 * rnd() - 0.15 * Math.abs(lat);
      cands.push({ lat, lon, score, setting });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  // Stage 2: full detail, over the apron and the levelled ground.
  let best: { lat: number; lon: number; score: number; setting: string } | null = null;
  for (const c of cands.slice(0, 10)) {
    const rough = ring(c.lat, c.lon, [800, 1600, 3000], true);
    if (!isFinite(rough)) continue;
    const score = c.score * 0.3 - rough / 40;
    if (!best || score > best.score) best = { ...c, score };
  }
  if (!best) return null;
  const Lt = w.lattice;
  const i = Math.round((best.lon + 180) / Lt.dlon), j = Math.round((best.lat + 90) / Lt.dlat);
  const lat = -90 + j * Lt.dlat, lon = -180 + (i % Lt.N) * Lt.dlon;
  const groundRadius = worldVertexRadius(w, [], true)(i / Lt.N, j / Lt.M);
  const seed = (w.seed ^ Math.imul(n, 0x9e3779b1)) >>> 0;
  const { layout, pads } = padLayout(seed, size, kind);
  const name = siteName(seed, taken);
  // Level far enough that the globe's own vertices under the base are levelled too.
  const globeStep = (TAU * R) / 1536;
  const reach = Math.min(30e3, Math.max(4000, 1.2 * globeStep)), fade = 2.5 * reach;
  const kindWords: Record<SiteKind, string> = {
    mine: 'Mine and smelter', iceworks: 'Ice works and propellant plant', port: 'Landing port and depot', outpost: 'Survey outpost',
  };
  const where: Record<string, string> = {
    'crater floor': 'on a crater floor', 'volcano foot': 'under the shoulder of a great volcano', 'canyon rim': 'above a canyon',
    'ice plain edge': 'at the edge of a bright ice plain', mare: 'on a dark lava plain', 'dark plain': 'on a dark plain', coast: 'by the shore', plain: 'on level ground',
  };
  const bias: Record<SiteKind, MarketHint['bias']> = {
    mine: { alloys: 0.4, rareearths: 0.4, structural: 0.3, fissiles: 0.2, machinery: -0.2 },
    iceworks: { water: 0.6, caloric: 0.5, structural: 0.1, food: -0.2 },
    port: { caloric: 0.2, structural: 0.2, machinery: -0.1 },
    outpost: { specimens: 0.6, food: -0.3, medicines: -0.2 },
  };
  return {
    id: `${def.id}-b${n}`,
    name,
    body: def.id,
    lat, lon, groundRadius,
    pads,
    level: { reach, fade, apron: 1500 },
    blurb: `${kindWords[kind]} ${where[best.setting] ?? 'on level ground'}, near the equator of ${def.name}.`,
    kind, size, seed, layout, setting: best.setting,
    market: { bias: bias[kind], devScale: kind === 'outpost' ? 0.4 : kind === 'port' ? 0.9 : 0.7 },
    gravity: w.g, thinAir: L.thinAir,
  };
}

/**
 * A surface base as a trade.ts market site: feed it to addSites today. Its
 * environment comes from the body it stands on (trade.ts environmentOf reads
 * `parent`). site.market.bias and devScale are what trade.ts would add if
 * StationSite grew an optional `bias` (not used by trade.ts yet).
 */
export function siteMarket(site: GeneratedSite, defs: readonly BodyDef[], star?: { index: number; pc: number | null }): StationSite & { bias: MarketHint['bias']; devScale: number; surface: true } {
  return {
    id: site.id,
    name: site.name,
    system: star ? `s${star.index}` : 'sol',
    distancePc: star ? star.pc ?? 30 : 0,
    parent: defs.find((d) => d.id === site.body),
    carrier: false,
    bias: site.market.bias,
    devScale: site.market.devScale,
    surface: true,
  };
}

// =====================================================================
// 6. Drawing the ground the physics uses
// =====================================================================

/**
 * A terrain patch around (lat, lon): nested square windows of the physics
 * lattice, level k spaced 2^k lattice cells, each `cells` cells across, every
 * vertex a lattice vertex (on level k's own sub-lattice), level 0 exactly the
 * physics' triangles. Each level leaves a hole where the finer one lies; the
 * outer edge of each level carries a skirt (a strip hanging `skirt` m down)
 * that hides the cracks where levels meet. Beyond `blendFrom` (in level-0
 * cells from the centre) the heights ease from the full field to the coarse
 * one, so the outermost ring meets the coarse-displaced globe.
 *
 * Positions are in the point's local axes (x east, y north, z up, m) from the
 * ground point at radius r0 under (lat, lon) as surface.ts pointFrame makes
 * them (place the mesh at pointFrame(body, lat, lon, r0, t).origin turned by
 * its q). uv are the painted globe texture's (u = (lon + 180) / 360, v = (lat
 * + 90) / 180), unwrapped across the seam (use RepeatWrapping in u).
 */
export interface PatchData {
  /** Centre lattice vertex and its radius. */
  lat: number;
  lon: number;
  r0: number;
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  /** Number of vertices. */
  count: number;
}

export function latticePatch(def: BodyDef, lat: number, lon: number, opts: { sites?: readonly SurfaceSite[]; cells?: number; levels?: number; skirt?: number; blendFrom?: number } = {}): PatchData {
  const w = worldOf(def);
  if (!w) throw new Error(`${def.id}: no ground`);
  const Lt = w.lattice;
  const cells = opts.cells ?? 64, levels = opts.levels ?? 6, skirt = opts.skirt ?? 0;
  const patches = levelledFor(def.id, opts.sites ?? []);
  const vertex = latticeVertex(w, patches);
  const coarseVR = worldVertexRadius(w, patches, false);
  const blendFrom = opts.blendFrom ?? (cells / 2) * 2 ** (levels - 2);
  const blendTo = (cells / 2) * 2 ** (levels - 1);
  // Centre on a vertex of the coarsest level's sub-lattice, so all levels nest.
  const top = 2 ** (levels - 1);
  const ci = Math.round((lon + 180) / Lt.dlon / top) * top, cj = Math.round((lat + 90) / Lt.dlat / top) * top;
  const clat = -90 + cj * Lt.dlat, clon = -180 + ci * Lt.dlon;
  const r0 = vertex(ci, cj);
  const cosLat = Math.cos(clat * D), sinLat = Math.sin(clat * D), cosLon = Math.cos(clon * D), sinLon = Math.sin(clon * D);
  // Local axes at the centre (body-fixed): east, north, up.
  const E = [-sinLon, cosLon, 0], Nn = [-sinLat * cosLon, -sinLat * sinLon, cosLat], U = [cosLat * cosLon, cosLat * sinLon, sinLat];
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const put = (i: number, j: number, drop: number) => {
    const jj = Math.max(0, Math.min(Lt.M, j));
    const la = -90 + jj * Lt.dlat, lo = -180 + i * Lt.dlon;
    const di = Math.max(Math.abs(i - ci), Math.abs(j - cj));
    const t = clamp01((di - blendFrom) / Math.max(1, blendTo - blendFrom));
    let rad = vertex(i, jj);
    if (t > 0) rad += (coarseVR((((i % Lt.N) + Lt.N) % Lt.N) / Lt.N, jj / Lt.M) - rad) * t * t * (3 - 2 * t);
    rad -= drop;
    const cl = Math.cos(la * D);
    const p = [cl * Math.cos(lo * D) * rad, cl * Math.sin(lo * D) * rad, Math.sin(la * D) * rad];
    const d = [p[0] - U[0] * r0, p[1] - U[1] * r0, p[2] - U[2] * r0];
    pos.push(d[0] * E[0] + d[1] * E[1] + d[2] * E[2], d[0] * Nn[0] + d[1] * Nn[1] + d[2] * Nn[2], d[0] * U[0] + d[1] * U[1] + d[2] * U[2]);
    uv.push((lo + 180) / 360, (la + 90) / 180);
    return pos.length / 3 - 1;
  };
  for (let k = 0; k < levels; k++) {
    const s = 2 ** k, half = cells / 2;
    const map = new Map<number, number>();
    const at = (a: number, b: number) => {
      const key = (a + half) * (cells + 1) + (b + half);
      let v = map.get(key);
      if (v === undefined) {
        v = put(ci + a * s, cj + b * s, 0);
        map.set(key, v);
      }
      return v;
    };
    const inner = k === 0 ? -1 : half / 2; // the finer level covers |a|,|b| < half / 2 (in this level's cells)
    for (let b = -half; b < half; b++) {
      for (let a = -half; a < half; a++) {
        if (k > 0 && a >= -inner && a < inner && b >= -inner && b < inner) continue;
        // Same split as the physics: (a,b) (a+1,b) (a,b+1) and (a+1,b+1) (a,b+1) (a+1,b); counter-clockwise seen from above.
        const v00 = at(a, b), v10 = at(a + 1, b), v01 = at(a, b + 1), v11 = at(a + 1, b + 1);
        idx.push(v00, v10, v01, v11, v01, v10);
      }
    }
    if (skirt > 0) {
      // A curtain round this level's outer edge.
      const edge: [number, number][] = [];
      for (let a = -half; a < half; a++) edge.push([a, -half]);
      for (let b = -half; b < half; b++) edge.push([half, b]);
      for (let a = half; a > -half; a--) edge.push([a, half]);
      for (let b = half; b > -half; b--) edge.push([-half, b]);
      edge.push(edge[0]);
      let prevTop = at(edge[0][0], edge[0][1]), prevLow = put(ci + edge[0][0] * s, cj + edge[0][1] * s, skirt * s);
      for (let q = 1; q < edge.length; q++) {
        const topV = at(edge[q][0], edge[q][1]), low = put(ci + edge[q][0] * s, cj + edge[q][1] * s, skirt * s);
        idx.push(prevTop, prevLow, topV, topV, prevLow, low);
        prevTop = topV; prevLow = low;
      }
    }
  }
  // Unwrap u across the seam relative to the centre.
  const uc = (clon + 180) / 360;
  for (let k = 0; k < uv.length; k += 2) uv[k] -= Math.round(uv[k] - uc);
  return { lat: clat, lon: clon, r0, positions: new Float32Array(pos), uvs: new Float32Array(uv), indices: new Uint32Array(idx), count: pos.length / 3 };
}

/** The globe's displacement: per-vertex radius / R for a THREE.SphereGeometry(1, segW, segH), coarse field, levelled under the sites, in three.js vertex order. A generator yielding after each row. */
export function* globeFactors(def: BodyDef, segW: number, segH: number, sites: readonly SurfaceSite[] = []): Generator<void, Float32Array, void> {
  const w = worldOf(def);
  const out = new Float32Array((segW + 1) * (segH + 1));
  if (!w) return out.fill(1);
  const vr = worldVertexRadius(w, levelledFor(def.id, sites), false);
  let n = 0;
  for (let iy = 0; iy <= segH; iy++) {
    const v = iy / segH;
    const uOff = iy === 0 ? 0.5 / segW : iy === segH ? -0.5 / segW : 0;
    for (let ix = 0; ix <= segW; ix++) out[n++] = vr(ix / segW + uOff, 1 - v) / w.R;
    yield;
  }
  return out;
}

/** The radius of the drawn globe built from globeFactors (surface.ts meshGroundRadius over the coarse, levelled field). */
export function globeVertexRadius(def: BodyDef, sites: readonly SurfaceSite[] = []): VertexRadius {
  const w = worldOf(def);
  if (!w) return () => def.radius;
  return worldVertexRadius(w, levelledFor(def.id, sites), false);
}

/** Planet's distance from its star, AU (for a moon, its planet's). */
export function distanceAU(def: BodyDef, defs: readonly BodyDef[]): number {
  let d: BodyDef | undefined = def;
  while (d && d.parent) {
    const p = defs.find((x) => x.id === d!.parent);
    if (!p || p.kind === 'star') return (d.elements?.a ?? AU) / AU;
    d = p;
  }
  return 1;
}
