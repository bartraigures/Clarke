// The shapes of the lumpy small bodies (asteroids and small moons), shared by
// the renderer (render/rocks.ts builds the drawn globe from it) and the
// landing physics (worldground.ts rockGround stands a ship on the same drawn
// triangles). Where a body's real proportions are known (Phobos, Deimos,
// Eros...) those are used; the rest get a random but repeatable shape, less
// round the smaller they are. Craters are invented, apart from Phobos's
// Stickney and Vesta's Rheasilvia.
//
// Directions are sphere-local as the drawn globes use them: poles along y,
// longitude 0 along +x, east towards -z (surface.ts meshGroundRadius).

import { ICE_SHAPES, iceSurface } from './iceshape';

/** Real half-lengths in km: towards the parent / long axis, across, and pole to pole. */
export const KNOWN: Record<string, [number, number, number]> = {
  phobos: [13.0, 11.4, 9.1],
  deimos: [8.0, 6.1, 5.1],
  amalthea: [125, 73, 64],
  hyperion: [180, 133, 103],
  proteus: [212, 208, 201],
  eros: [17.2, 5.6, 5.6],
  ida: [29.9, 12.7, 9.3],
  gaspra: [9.1, 5.2, 4.5],
  bennu: [0.282, 0.268, 0.249],
  apophis: [0.225, 0.17, 0.16],
  psyche: [139, 116, 94],
  vesta: [286, 279, 223],
  pallas: [284, 266, 239],
  juno: [144, 125, 100],
  // Comet nuclei whose shapes were seen by spacecraft (src/sim/cometdata.ts).
  // The rest (Encke, 29P, Tempel-Tuttle, Swift-Tuttle, Hale-Bopp) get a seeded
  // shape. A two-lobed nucleus is one lump in its big lobe's proportions until
  // stage C3 of docs/comets.md gives it its two lobes.
  halley: [15.3, 7.2, 7.2],
  tempel1: [7.6, 4.9, 4.9],
  borrelly: [8, 3.2, 3.2],
  cg67p: [4.1, 3.3, 1.8],
  wild2: [5.5, 4.0, 3.3],
  hartley2: [2.33, 0.9, 0.9],
};

/** A named crater: longitude and latitude (deg, east positive), angular radius (rad), depth (fraction of radius). */
const LANDMARKS: Record<string, [number, number, number, number][]> = {
  phobos: [[-49, 1, 0.42, 0.11]], // Stickney, 9 km across on a 22 km moon
  vesta: [[-59, -75, 0.85, 0.07]], // Rheasilvia, the giant south-polar basin
};

export function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Smooth 3D value noise in 0..1, with its own lattice per seed. */
function makeNoise(seed: number) {
  const hash = (x: number, y: number, z: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const fade = (t: number) => t * t * (3 - 2 * t);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const noise = (x: number, y: number, z: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
    return lerp(
      lerp(lerp(hash(xi, yi, zi), hash(xi + 1, yi, zi), u), lerp(hash(xi, yi + 1, zi), hash(xi + 1, yi + 1, zi), u), v),
      lerp(lerp(hash(xi, yi, zi + 1), hash(xi + 1, yi, zi + 1), u), lerp(hash(xi, yi + 1, zi + 1), hash(xi + 1, yi + 1, zi + 1), u), v),
      w,
    );
  };
  /** Several layers of noise, centred on zero. */
  return (x: number, y: number, z: number, octaves: number) => {
    let sum = 0, amp = 0.5, f = 1;
    for (let o = 0; o < octaves; o++) {
      sum += amp * (noise(x * f + 17.3, y * f + 5.1, z * f + 9.7) - 0.5);
      amp *= 0.5;
      f *= 2.03;
    }
    return sum;
  };
}

/**
 * A rock's shape: surface radius (in mean radii) along a unit sphere-local direction, and how much craters dug there
 * (for an ice aggregate, how deep a crease between its sub-lumps is there instead: it has no craters).
 */
export interface RockShape {
  surface(x: number, y: number, z: number, out: { r: number; dug: number }): void;
  /** Mottling noise for the renderer (same seed as the shape). */
  fbm(x: number, y: number, z: number, octaves: number): number;
  /** A loose aggregate of water ice (sim/iceshape.ts), not a cratered rock. */
  ice?: boolean;
  /** Craters cut into it (0 for ice). */
  craters: number;
}

/**
 * What a body's shape is made from (its data, never its name): loose ice
 * (rock type 'I': ring pieces, or any small body of water ice) is an
 * uncratered aggregate in shape `lump`; every other rock is cratered stone.
 */
export interface RockMake { ice?: boolean; lump?: number }
export const rockMake = (def: { rock?: string; lump?: number }): RockMake =>
  def.rock === 'I' ? { ice: true, lump: def.lump } : {};

const shapes = new Map<string, RockShape>();

/** The shape of rock `id` with mean radius `radius` (m), memoised; `make` from its data (rockMake). */
export function rockShape(id: string, radius: number, make: RockMake = {}): RockShape {
  const key = `${id}|${radius}|${make.ice ? `ice${make.lump ?? ''}` : ''}`;
  const hit = shapes.get(key);
  if (hit) return hit;
  const r = rng(id);
  if (make.ice) {
    // Loose ice: the ring field's aggregate (no craters: nothing that small and loose keeps one), the shape its data
    // names or one picked from the id.
    const fbm = makeNoise(Math.floor(r() * 2 ** 31));
    const lump = Number.isInteger(make.lump) ? make.lump! : Math.floor(r() * ICE_SHAPES);
    const ice = iceSurface(lump), at = { r: 0, crease: 0 };
    // The field's lumps have x, y, z all alike; here y is the pole (sphere-local).
    const surface = (x: number, y: number, z: number, out: { r: number; dug: number }) => {
      ice(x, z, y, at);
      out.r = at.r;
      out.dug = at.crease;
    };
    const shape: RockShape = { surface, fbm, ice: true, craters: 0 };
    shapes.set(key, shape);
    return shape;
  }
  const fbm = makeNoise(Math.floor(r() * 2 ** 31));

  // Proportions: real if known, otherwise random, and rounder for bigger bodies
  // (gravity pulls anything much over 200 km across into a ball).
  let axes = KNOWN[id];
  if (!axes) {
    const odd = Math.min(0.5, Math.max(0.04, 0.5 - 0.42 * Math.min(1, radius / 200e3)));
    axes = [1 + r() * odd, 1, 1 - r() * odd * 0.8];
  }
  const mean = Math.cbrt(axes[0] * axes[1] * axes[2]);
  const [ax, ay, az] = [axes[0] / mean, axes[2] / mean, axes[1] / mean]; // x: long, y: pole, z: across
  const lumpiness = Math.min(0.16, Math.max(0.02, 0.16 - 0.13 * Math.min(1, radius / 250e3)));

  // Craters: a few big ones, many small.
  const craters: { x: number; y: number; z: number; cosLimit: number; rho: number; depth: number }[] = [];
  const add = (x: number, y: number, z: number, rho: number, depth: number) =>
    craters.push({ x, y, z, cosLimit: Math.cos(Math.min(Math.PI, rho * 1.5)), rho, depth });
  for (const [lon, lat, rho, depth] of LANDMARKS[id] ?? []) {
    const l = (lon * Math.PI) / 180, p = (lat * Math.PI) / 180;
    add(Math.cos(p) * Math.cos(l), Math.sin(p), -Math.cos(p) * Math.sin(l), rho, depth);
  }
  const scatter = (count: number, lo: number, hi: number) => {
    for (let k = 0; k < count; k++) {
      const z = 2 * r() - 1, a = 2 * Math.PI * r(), s = Math.sqrt(1 - z * z);
      const rho = lo + (hi - lo) * r() * r();
      add(s * Math.cos(a), z, s * Math.sin(a), rho, rho * (0.22 + 0.12 * r()));
    }
  };
  scatter(5 + Math.floor(r() * 5), 0.12, 0.34);
  scatter(200, 0.035, 0.12);

  /** Surface radius in direction (x, y, z), and how much craters have dug in there. */
  const surface = (x: number, y: number, z: number, out: { r: number; dug: number }) => {
    let R = 1 / Math.sqrt((x / ax) ** 2 + (y / ay) ** 2 + (z / az) ** 2);
    R *= 1 + lumpiness * 2 * fbm(x * 1.6, y * 1.6, z * 1.6, 4) + 0.012 * fbm(x * 14, y * 14, z * 14, 3);
    let dug = 0;
    for (const c of craters) {
      const cos = x * c.x + y * c.y + z * c.z;
      if (cos < c.cosLimit) continue;
      const t = Math.acos(Math.min(1, cos)) / c.rho;
      if (t < 1) {
        const bowl = (1 - t * t) ** 2;
        R -= c.depth * bowl;
        dug += bowl * Math.min(1, c.rho * 6);
      }
      R += 0.22 * c.depth * Math.exp(-(((t - 1) / 0.22) ** 2)); // raised rim
    }
    out.r = R;
    out.dug = dug;
  };

  const shape: RockShape = { surface, fbm, craters: craters.length };
  shapes.set(key, shape);
  return shape;
}

/** Segments of the drawn rock globe (render/rocks.ts builds THREE.SphereGeometry(1, w, h)). */
export const ROCK_SEGMENTS = { w: 384, h: 192 };
