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
//   The pure core (seedOf, rng, makeNoise, fbm, ridged, quantile, hash4,
//   remix, cellEdge, craterScales, surfaceTypeFor) is ONE copy in
//   sim/paintcore.ts, imported by both files. The crater function and the
//   per-type painters' relief sums stay duplicated here (each beside its
//   physical twin): folding them into planettex would mean re-ordering the
//   painters' colour work, which risks changing every texture.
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
import {
  HEIGHT_MAP_TERRAIN, apronGround, heightMapRadius, levelled, levelledFor, classifyTouchdown, meshGroundRadius, offsetLatLon, rangeBearing, PACKET_GEAR, RELIEF_SEGMENTS, TOUCHDOWN,
  type Contact, type Gear, type Ground, type HeightMap, type Levelled, type Pad, type SurfaceSite, type TerrainRange, type Touchdown, type VertexRadius,
} from './surface';
import { AU, type BodyDef } from './sol';
import { BASE_KEEPOUT } from './baseworks';
import { SOL_SURFACE, cellEdge, clamp01, craterScales, fbm, hash4, makeNoise, quantile, remix, ridged, rng, seedOf, smooth, surfaceTypeFor, type Noise, type SurfaceType } from './paintcore';
import type { StationSite } from './trade';
import { LIQUIDS, SHORE_W, liquidFor, unitAt, type Liquid, type UnitMap, type UnitSample } from './liquid';
import { airOf, isBottomless, pressure } from './aero';
import { oceanOf, wellRefusal, wellSpot } from './ocean'; // (ocean.ts imports this file too: used only inside functions)
import { WELL_HEAD_BIAS } from './well'; // (aero.ts imports this file too: used only inside functions)

const D = Math.PI / 180;
const TAU = 2 * Math.PI;

// =====================================================================
// 0. The painter's core: shared with render/planettex.ts (sim/paintcore.ts)
// =====================================================================

/** Painted surface types (planettex SurfaceType). */
export type GroundType = SurfaceType;
export { seedOf, surfaceTypeFor };

/** What planettex paints a body as (its surfaceFor), or null where a photograph is used (or nothing is painted). */
export function paintedTypeOf(def: BodyDef): { type: GroundType; temp: number } | null {
  if (def.kind === 'star' || def.kind === 'station' || def.kind === 'ship' || def.kind === 'visitor') return null;
  const seed = seedOf(def.id);
  if (def.surface) {
    const roll = rng(seed ^ 0x5bd1e995)();
    return { type: surfaceTypeFor(def.surface.kind, def.surface.temp, def.radius / 6.371e6, roll), temp: def.surface.temp ?? 250 };
  }
  const type = SOL_SURFACE[def.id];
  return type ? { type, temp: 60 } : null;
}

/** planettex jitter/pick, kept only so the random draws happen in the painter's order. */
const jitter = (r: () => number) => { r(); r(); r(); r(); };
const pick = (r: () => number) => { r(); };

// =====================================================================
// 1. Craters: the painter's lattice, with a physical depth beside the painted one
// =====================================================================

/** Accumulator for one point: painted relief (planettex C.h), physical metres, and the deepest crater floor it lies in. */
interface Acc { paint: number; m: number; floor: number; floorR: number; rim: number }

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
        // Ejecta: blocks lie thickest on and just outside a fresh rim (sim/rockfield.ts reads this); nothing else uses it.
        if (d > 0.6) {
          const k = Math.exp(-(((d - 1.05) / 0.3) ** 2)) * (0.25 + 0.75 * fresh) * Math.min(1, Rc / 120);
          if (k > acc.rim) acc.rim = k;
        }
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
export type Material = 'regolith' | 'rock' | 'ice' | 'lava' | 'water' | 'soil' | 'snow' | 'sand' | 'sea';
/** Ground that is liquid: a painted world's water ('water'), or any world's sea or lake by its unit map ('sea', of the world's own liquid: sim/liquid.ts). */
export const isLiquid = (m: Material): boolean => m === 'water' || m === 'sea';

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
  /** Near a fresh crater's rim (0..1), where ejecta blocks lie; filled only by World.at with fine detail. */
  rim?: number;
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
  // New Horizons maps (2015 flyby): nitrogen, methane and water ice; Pluto's air is a thin haze.
  pluto: { type: 'ice', temp: 44, air: 'thin' },
  charon: { type: 'ice', temp: 53, air: 'none' },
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
  /**
   * The drawn globe's own ground, when the world knows it (a height-map body:
   * the relief mesh main.ts builds, levelled under `patches`): what the
   * terrain patch blends into at its rim. Generated worlds leave it out (the
   * patch is told the globe's segments instead: PatchOptions.globeSegments).
   */
  globe?: (patches: readonly Levelled[]) => Ground;
  /** Height-map worlds: the map. */
  heightMap?: HeightMap;
  /** Its open liquid (sim/liquid.ts), if it has seas or lakes: what they are. */
  liquid?: Liquid;
  /**
   * Where its liquid lies and at what level, and its land units (worlds with a
   * unit map: sim/liquid.ts unitAt). The physics' ground is the liquid's flat
   * surface where `wet` is 0.5 or more. Worlds without leave it out (a
   * generated world's sea is where its painted field is under sea level: `sea`).
   */
  unitsAt?: (lat: number, lon: number) => UnitSample;
}

/** What each land unit of a unit map is made of (sim/liquid.ts UnitMap.units); bedrock is ice on an icy world, else rock. */
function unitMaterial(unit: string, type: GroundType): Material | null {
  switch (unit) {
    case 'plains': case 'basin': return 'regolith'; // sediment; a dry lake bed
    case 'dunes': return 'sand';
    case 'mountains': case 'labyrinth': case 'craters': return type === 'ice' ? 'ice' : 'rock';
    default: return null;
  }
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
  const acc: Acc = { paint: 0, m: 0, floor: 0, floorR: 0, rim: 0 };
  return (x, y, z) => {
    ev(x, y, z, false, acc, null);
    return acc.paint;
  };
}

function makeWorld(def: BodyDef): World | null {
  if (def.kind === 'star' || def.kind === 'station' || def.kind === 'ship' || def.kind === 'visitor') return null;
  const painted = paintedTypeOf(def);
  const photo = !painted ? SOL_PHOTO[def.id] : undefined;
  const type: GroundType = painted?.type ?? photo?.type ?? 'airless';
  if (type === 'gas' || type === 'icegiant') return null;
  const seed = seedOf(def.id);
  const R = def.radius, g = def.mu / (R * R);
  const temp = painted?.temp ?? photo?.temp ?? 100;
  const H = reliefBudget(R, g, type);
  const isPhoto = !painted;
  const hm = HEIGHT_MAPS.get(def.id);
  if (hm) return heightMapWorld(def, hm, type, seed, R, g, temp, H, UNIT_MAPS.get(def.id));
  const ev = evaluator(type, seed, temp, PAINT_WIDTH, R, g, H, isPhoto, craterSurvival(def));
  const acc: Acc = { paint: 0, m: 0, floor: 0, floorR: 0, rim: 0 };
  const at = (x: number, y: number, z: number, fine: boolean, info?: PointInfo) => {
    acc.rim = 0;
    const h = ev(x, y, z, fine, acc, info ?? null);
    if (info) info.rim = acc.rim;
    return h;
  };
  const dir = (lat: number, lon: number): [number, number, number] => {
    const cl = Math.cos(lat * D);
    return [cl * Math.cos(lon * D), Math.sin(lat * D), -cl * Math.sin(lon * D)];
  };
  const w: World = {
    def, type, seed, R, g, H, photo: isPhoto, sea: type === 'temperate' || type === 'ocean', temp,
    // The hook for generated worlds: a painted sea is of the liquid its temperature allows (water if none fits).
    liquid: type === 'temperate' || type === 'ocean' ? LIQUIDS[liquidFor(temp) ?? 'water'] : undefined,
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

// ---------------------------------------------------------------------
// Height-map worlds (the Moon)
// ---------------------------------------------------------------------
//
// A body with a measured height map (main.ts fetches public/textures/
// <id>_height.*) keeps its drawn globe as it was (surface.ts: a 1536 x 768
// mesh, each vertex the nearest sample), but its ground near the surface is
// no longer that mesh's 7 km triangles: it is a smooth (Catmull-Rom bicubic)
// interpolation of the samples plus the same kind of seeded small craters and
// roughness the generated worlds carry, sampled on the same 20 m physics
// lattice, so the close-up terrain patch is drawn from it exactly as for any
// other world. Sites are levelled exactly as before (surface.ts levelled with
// the same Levelled patches; the apron is the same plane), so Midbay Hard's
// ground radius, pads and base do not move.

const HEIGHT_MAPS = new Map<string, HeightMap>();

const UNIT_MAPS = new Map<string, UnitMap>();

/**
 * Give a body its unit map (sim/liquid.ts: its geomorphological units and its
 * seas and lakes): from now on its height-map world's ground is the flat
 * liquid surface where the map says liquid, and its material the units'.
 * Attach it before the height map, or attach the height map again after.
 */
export function attachUnitMap(id: string, map: UnitMap): void {
  if (UNIT_MAPS.get(id) === map) return;
  UNIT_MAPS.set(id, map);
  worlds.delete(id);
  ranges.delete(id);
}

/** A body's unit map, once attached. */
export const attachedUnitMap = (id: string): UnitMap | undefined => UNIT_MAPS.get(id);

/** Give a body its measured height map: from now on worldOf(def) is the smooth map plus fine detail (see above). */
export function attachHeightMap(id: string, map: HeightMap): void {
  if (HEIGHT_MAPS.get(id) === map) return;
  HEIGHT_MAPS.set(id, map);
  worlds.delete(id);
  ranges.delete(id);
}

/**
 * Radius from a height map at (lat, lon), m: Catmull-Rom bicubic through the
 * samples (sample (x, y) stands for the middle of its texel, x + 0.5 of W
 * along longitude from -180, y + 0.5 of H down from the north pole, as
 * surface.ts heightMapRadius reads them), wrapping round in longitude,
 * clamped at the poles. Continuous with a continuous slope everywhere.
 */
export function heightMapSmooth(map: HeightMap): (lat: number, lon: number) => number {
  const W = map.width, Hh = map.height, data = map.data;
  const cr = (p0: number, p1: number, p2: number, p3: number, t: number) =>
    p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  const row = [0, 0, 0, 0];
  return (lat, lon) => {
    const X = ((((lon + 180) / 360) % 1) + 1) % 1 * W - 0.5;
    const Y = ((90 - lat) / 180) * Hh - 0.5;
    const x0 = Math.floor(X), y0 = Math.floor(Y), tx = X - x0, ty = Y - y0;
    const c0 = (((x0 - 1) % W) + W) % W, c1 = (c0 + 1) % W, c2 = (c0 + 2) % W, c3 = (c0 + 3) % W;
    for (let r = 0; r < 4; r++) {
      const y = Math.min(Hh - 1, Math.max(0, y0 - 1 + r)) * W;
      row[r] = cr(data[y + c0], data[y + c1], data[y + c2], data[y + c3], tx);
    }
    return map.base + map.scale * cr(row[0], row[1], row[2], row[3], ty);
  };
}

/**
 * The drawn relief of a height-map body (main.ts loadTerrain, World.globe):
 * the map's samples levelled under its sites, except where its unit map says
 * open liquid, which keeps its own flat level (as keepLiquid for the physics).
 */
export function reliefRadius(id: string, map: HeightMap, patches: readonly Levelled[], R: number): VertexRadius {
  const raw: VertexRadius = (u, y) => heightMapRadius(map, u, y);
  const lev = levelled(raw, patches, R);
  const units = UNIT_MAPS.get(id);
  if (!units) return lev;
  return (u, y) => (unitAt(units, 90 - (1 - y) * 180, u * 360 - 180).wet >= 0.5 ? raw(u, y) : lev(u, y));
}

/** A VertexRadius with a cache (the globe's vertices are asked for again and again near the patch's rim). */
function cachedVertexRadius(vr: VertexRadius): VertexRadius {
  const cache = new Map<string, number>();
  return (u, y) => {
    const key = `${u},${y}`;
    let v = cache.get(key);
    if (v === undefined) {
      if (cache.size > 50000) cache.clear();
      v = vr(u, y);
      cache.set(key, v);
    }
    return v;
  };
}

function heightMapWorld(def: BodyDef, map: HeightMap, type: GroundType, seed: number, R: number, g: number, temp: number, H: number, units?: UnitMap): World {
  const smoothR = heightMapSmooth(map);
  // Small craters, the largest 400 m in radius (about a pixel of the 16k photo, so none contradicts it), and
  // roughness from the map's own sample spacing (3.8 km on the Moon) down to the lattice. Under a thick air
  // (Titan) small craters are few: the air stops the small impactors and wind and rain wear the rest away (craterSurvival).
  const fine = fineDetail(seed, R, g, H, type, (0.3 * R) / 400, 0.6 * craterSurvival(def), 0.8, true, map.width / TAU);
  // Seas and lakes from the unit map (sim/liquid.ts), of the liquid the world's temperature allows.
  const liquidKind = units ? liquidFor(temp) : null;
  const liquid = liquidKind ? LIQUIDS[liquidKind] : undefined;
  const us: UnitSample = { unit: 'unmapped', wet: 0, shore: Infinity, level: NaN };
  const unitsAt = units ? (lat: number, lon: number) => unitAt(units, lat, lon, { unit: 'unmapped', wet: 0, shore: Infinity, level: NaN }) : undefined;
  const acc: Acc = { paint: 0, m: 0, floor: 0, floorR: 0, rim: 0 };
  // How level the broad ground is (a mare is level over 10 km; uplands are not): 1 level .. 0 rough.
  const step = (3 * 360) / map.width;
  const plainAt = (lat: number, lon: number, r0: number) => {
    const k = step / Math.max(0.05, Math.cos(lat * D));
    const dev = Math.max(
      Math.abs(smoothR(Math.min(90, lat + step), lon) - r0), Math.abs(smoothR(Math.max(-90, lat - step), lon) - r0),
      Math.abs(smoothR(lat, lon + k) - r0), Math.abs(smoothR(lat, lon - k) - r0),
    );
    return 1 - smooth(60, 400, dev);
  };
  const at = (x: number, y: number, z: number, f: boolean, info?: PointInfo) => {
    const lat = Math.asin(Math.max(-1, Math.min(1, y))) / D, lon = Math.atan2(-z, x) / D;
    const r0 = smoothR(lat, lon);
    let h = r0 - R;
    acc.rim = 0;
    let material: Material = type === 'ice' ? 'ice' : 'regolith';
    if (units) {
      unitAt(units, lat, lon, us);
      if (liquid && us.wet >= 0.5) {
        // Open liquid: its flat surface at its level, nothing on it.
        if (info) Object.assign(info, { material: 'sea', craterFloor: 0, plain: 1, volcano: 0, canyon: 0, shore: 0.5 - us.wet, rim: 0 });
        return us.level;
      }
      material = unitMaterial(us.unit, type) ?? material;
      if (f) h += fine(x, y, z, acc) * (liquid && us.wet > 0 ? 1 - 2 * us.wet : 1); // a smooth beach: the roughness fades out to the shore
      // Land beside liquid never below it: held just over its level near the shore (the build raised the map there too).
      if (liquid && us.wet > 0) h += smooth(0, 0.15, us.wet) * Math.max(0, us.level + 0.5 - h);
    } else if (f) h += fine(x, y, z, acc);
    if (info) Object.assign(info, { material, craterFloor: 0, plain: plainAt(lat, lon, r0), volcano: 0, canyon: 0, shore: units && us.wet > 0 ? 0.5 - us.wet : 1, rim: acc.rim });
    return h;
  };
  const dir = (lat: number, lon: number): [number, number, number] => {
    const cl = Math.cos(lat * D);
    return [cl * Math.cos(lon * D), Math.sin(lat * D), -cl * Math.sin(lon * D)];
  };
  return {
    def, type, seed, R, g, H, photo: true, sea: false, temp, liquid, unitsAt,
    height: (lat, lon) => at(...dir(lat, lon), true),
    coarse: (lat, lon) => smoothR(lat, lon) - R,
    at,
    paintShape: () => 0,
    lattice: makeLattice(R),
    heightMap: map,
    globe: (patches) => {
      const vr = cachedVertexRadius(reliefRadius(def.id, map, patches, R));
      return (lat, lon) => meshGroundRadius(lat, lon, vr, RELIEF_SEGMENTS.w, RELIEF_SEGMENTS.h);
    },
  };
}

/** Fine detail shared by every type: small craters and roughness. */
function fineDetail(seed: number, R: number, g: number, H: number, type: GroundType, startScale: number, craterDensity: number, rough: number, photo: boolean, from?: number) {
  const nf = makeNoise(seed + 77);
  const P: CraterPhys = { R, Dt: craterDt(g, type), cap: 0.45 * H };
  // Crater scales from startScale up, x2.4, until the largest crater of the scale is under FINEST.
  const scales: number[] = [];
  if (craterDensity > 0) for (let s = startScale; (0.3 / s) * R > FINEST && scales.length < 10; s *= 2.4) scales.push(s);
  // Roughness octaves: feature size R / f from where the painting (or photo) stops, down to FINEST.
  const f0 = from ?? (photo ? PHOTO_WIDTH / TAU : 200);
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
function evaluator(type: GroundType, seed: number, T: number, width: number, R: number, g: number, H: number, photo: boolean, survive = 1): Evaluator {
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
    const fine = fineDetail(seed, R, g, H, type, startScale, craterD * survive, type === 'ice' ? 0.6 : 0.8, true);
    const material: Material = type === 'ice' ? 'ice' : type === 'generic' ? 'rock' : 'regolith';
    // Worlds with water and air (temperate, ocean): soil, and snow where the latitude makes it cold, as the painted ones.
    const wet = type === 'temperate' || type === 'ocean';
    return (x, y, z, f, acc, info) => {
      acc.paint = 0;
      if (info) Object.assign(info, { material: wet ? (T + 42 - 52 * Math.pow(Math.abs(y), 1.5) < 253 ? 'snow' : 'soil') : material, craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 });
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
    const fine = fineDetail(seed, R, g, H, type, 34 * 2.4, 0.7 * density * survive, 1, false);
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
    const fine = fineDetail(seed, R, g, H, type, 34 * 2.4, 0.7 * cdens * survive, 0.8, false);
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
    const fine = fineDetail(seed, R, g, H, type, 34 * 2.4, 0.7 * cdens * survive, 0.6, false);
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
  return keepLiquid(w, aproned(levelled(base, patches, w.R), patches, w.R), base);
}

/**
 * Open liquid is never levelled: a base's levelled ground (surface.ts
 * levelled) may reach over a shore, but the sea or lake there keeps its own
 * flat level (`raw`: the vertex radius before levelling). For worlds with a
 * unit map (World.unitsAt); others unchanged.
 */
export function keepLiquid(w: World, vr: VertexRadius, raw: VertexRadius): VertexRadius {
  const at = w.unitsAt;
  if (!at || !w.liquid) return vr;
  return (u, uvY) => (at(90 - (1 - uvY) * 180, u * 360 - 180).wet >= 0.5 ? raw(u, uvY) : vr(u, uvY));
}

/** How far outside a site's apron its plane eases back into the levelled ground, m. */
export const APRON_RAMP = 400;

/**
 * The apron's plane carried into the lattice: within a site's apron the
 * lattice vertices lie on the site's tangent plane (which is the physics'
 * ground there, surface.ts apronGround), and over APRON_RAMP outside it they
 * ease back to the levelled sphere. Without this the physics' ground stepped
 * down by the plane's rise over the sphere at the apron's edge (d^2 / 2R:
 * 2.4 m on Ceres, 0.65 m on the Moon) and the drawn patch, which is the
 * lattice, was a sphere under a flat base.
 */
function aproned(vr: VertexRadius, patches: readonly Levelled[], R: number): VertexRadius {
  const ap = patches.filter((p) => p.apron);
  if (!ap.length) return vr;
  return (u, uvY) => {
    const r = vr(u, uvY);
    const lat = 90 - (1 - uvY) * 180, lon = u * 360 - 180;
    for (const p of ap) {
      const d = rangeBearing(p.lat, p.lon, lat, lon, R).range;
      if (d >= p.apron! + APRON_RAMP) continue;
      const plane = p.radius / Math.cos(d / R);
      if (d <= p.apron!) return plane;
      return plane + (r - plane) * smooth(0, 1, (d - p.apron!) / APRON_RAMP);
    }
    return r;
  };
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
/**
 * Is (lat, lon) open sea? True or false where the ground model knows (a
 * painted world's sea, shore below zero); null where only the photograph can
 * tell (a photographed world with seas: Earth), for main.ts to read from it.
 */
export function seaAt(def: BodyDef, lat: number, lon: number): boolean | null {
  const w = worldOf(def);
  // A world with a unit map (sim/liquid.ts): its seas and lakes, by the same shore the physics' ground has.
  if (w?.unitsAt) return !!w.liquid && w.unitsAt(lat, lon).wet >= 0.5;
  if (!w || !w.sea) return false;
  if (w.photo) return null;
  const info = { material: 'rock' as Material, craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 };
  const cl = Math.cos(lat * D);
  w.at(cl * Math.cos(lon * D), Math.sin(lat * D), -cl * Math.sin(lon * D), false, info);
  return info.shore < 0;
}

/** Does a photograph's colour (0-1) show open water: blue over red and green, and not bright (ice, cloud)? */
export const seaColour = (r: number, g: number, b: number): boolean => b > r + 0.1 && b >= g && Math.max(r, g, b) < 0.7;

export function terrainRangeOf(def: BodyDef): TerrainRange {
  const measured = HEIGHT_MAP_TERRAIN.get(def.id);
  if (measured) return measured; // a height-map body: its samples' range, known before the map is fetched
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

/**
 * The hardest air a ship is rated to come down through (shipclass.ts):
 *   thin   Mars, Pluto, Triton: drag and heat she meets under power (every lander);
 *   mild   thick but slow air: Titan's (orbital speed under 3 km/s; entry heating a few
 *          kW/m^2): any ship whose drive and hull can take the fall (the Packet);
 *   thick  a fast entry into thick air (Earth, thick generated worlds): an entry
 *          vehicle with a heat shield and entry guidance (the lighter);
 *   deep   a giant's air, which has no surface (docs/jupiter.md J0): down into
 *          it and back out to orbit, under a high-thrust drive, rated for the
 *          crush (the tender). Rated for thick air too.
 */
export type AirRating = 'thin' | 'mild' | 'thick' | 'deep';
const RATING_ORDER: Record<AirRating, number> = { thin: 0, mild: 1, thick: 2, deep: 3 };
/** Is a ship rated `rating` rated for air of severity `air`? */
export const ratedFor = (rating: AirRating, air: AirRating): boolean => RATING_ORDER[rating] >= RATING_ORDER[air];
/** Orbital speed at the ground under which a world's thick air counts as 'mild', m/s. */
export const MILD_AIR_SPEED = 3000;

/** How hard a world's air is to come down through (null: no air to speak of, or no ground). */
export function airSeverity(def: BodyDef): AirRating | null {
  const air = airClassOf(def);
  if (air === 'none') return null;
  if (air === 'thin') return 'thin';
  return Math.sqrt(def.mu / def.radius) < MILD_AIR_SPEED ? 'mild' : 'thick';
}

export interface Landability {
  /** A ship (of the rating asked about) can put down here now. */
  landable: boolean;
  /**
   * Has air thicker than the ship is rated for (see AirRating): its ground
   * is defined, but this ship cannot come down through it.
   */
  needsAtmosphere: boolean;
  /** The world has solid ground some ship can land on (with the right rating): ground models, terrain patches and bases. */
  ground: boolean;
  /** The air's severity (null: airless). */
  air: AirRating | null;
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
export const isLumpy = (def: BodyDef) => ROCK_IDS.has(def.id) || def.kind === 'asteroid' || def.kind === 'comet' || (def.kind === 'moon' && def.radius < 220e3);

/** The e-folding surface pressure of the small-crater field (craterSurvival), Pa. */
export const CRATER_AIR_PA = 1000;
/** The share of the small-crater field left on ground with running water and weather (a sea world's, under its air). */
export const CRATER_WET = 0.3;

/**
 * How much of a world's small-crater field (the ones below a pixel of its
 * map: tens of m to a few hundred) lasts, 0..1, from its data alone: 1 on
 * airless ground; under an air, exp(-p0 / CRATER_AIR_PA) for its surface
 * pressure p0 (the air burns up or slows the small impactors, and wind
 * fills and planes what does land: Mars, 600 Pa, keeps about half, softened;
 * Earth, Titan and Venus none); times CRATER_WET on a world with seas and
 * weather (temperate and ocean types). A rough rule of thumb (CHECK against
 * crater counts: Mars's small craters are real but shallow and dust-filled;
 * Earth has a few hundred metre-scale craters in all, Titan almost none).
 * Used for the fine craters in the ground (worldground.ts fineDetail) and
 * the close detail's crater layer and bright halos (render/grounddetail.ts).
 */
export function craterSurvival(def: BodyDef): number {
  const air = airOf(def);
  if (!air || air.bottomless) return 1;
  const p0 = pressure(air, 0);
  let s = Math.exp(-Math.max(0, p0) / CRATER_AIR_PA);
  const type = paintedTypeOf(def)?.type ?? SOL_PHOTO[def.id]?.type ?? null;
  if (type === 'temperate' || type === 'ocean') s *= CRATER_WET;
  return s < 1e-4 ? 0 : s;
}

/**
 * Which kind of air a solid body has: Sol's from what is known (SOL_AIR,
 * SOL_PHOTO); a generated world's from its painted type and escape speed
 * (temperate and ocean worlds have clouds; any other non-airless world with
 * an escape speed over 7 km/s keeps a thick atmosphere; Mars is 5.0, Earth
 * 11.2). Giants and things without ground: 'none' here (aero.ts gives the
 * giants their hydrogen air).
 */
export function airClassOf(def: BodyDef): 'none' | 'thin' | 'thick' {
  if (def.kind === 'star' || def.kind === 'station' || def.kind === 'ship' || def.kind === 'visitor' || isLumpy(def)) return 'none';
  const photo = SOL_PHOTO[def.id];
  const type = paintedTypeOf(def)?.type ?? photo?.type ?? null;
  if (type === null || type === 'gas' || type === 'icegiant') return 'none';
  const escape = Math.sqrt((2 * def.mu) / Math.max(def.radius, 1));
  return SOL_AIR[def.id] ?? photo?.air ??
    (type === 'temperate' || type === 'ocean' ? 'thick' : type !== 'airless' && escape > 7000 ? 'thick' : 'none');
}

/**
 * Can a ship of thrust `accel` and air rating `rating` (default 'thin': any
 * lander) land on this body?
 *   never:  stars, stations, ships; gas and ice giants (no surface); ground
 *           hotter than 700 K (Venus, molten worlds); thick air over ground
 *           above 600 K (the generated runaway-greenhouse worlds, 10 to 100
 *           bar): crushing;
 *   rated:  air thicker than her rating (needsAtmosphere; see AirRating):
 *           Titan ('mild') for the Packet and the lighter; Earth and the
 *           thick generated worlds (temperate and ocean worlds, which have
 *           clouds, and desert, ice or lava worlds with an escape speed over
 *           7 km/s, which keep an atmosphere) for the lighter only. `ground`
 *           is true for these whatever the rating: the ground exists;
 *   no:     gravity over 0.7 of the ship's full thrust (no hover margin);
 *   yes:    everything else: airless, thin air (Mars, Pluto, Triton,
 *           flagged thinAir) or air she is rated for; drag and heating are
 *           flown (aero.ts), entries guided (entry.ts).
 */
export function landability(def: BodyDef, opts: { accel?: number; rating?: AirRating } = {}): Landability {
  const accel = opts.accel ?? 9.81, rating = opts.rating ?? 'thin';
  const g = def.mu / (def.radius * def.radius), escape = Math.sqrt((2 * def.mu) / Math.max(def.radius, 1));
  const base = { gravity: g, escape, thinAir: false, heightMap: false, needsAtmosphere: false, autopilot: false, ground: false, air: null };
  if (def.kind === 'star' || def.kind === 'station' || def.kind === 'ship' || def.kind === 'visitor') return { ...base, landable: false, reason: 'not a solid body', type: null };
  // A lumpy small body: no air, the drawn rock is the ground (rockground.ts). On the smallest the
  // ship weighs next to nothing: the landing guidance hovers down to them (surfacepilot.ts).
  if (isLumpy(def)) return { ...base, ground: true, landable: true, autopilot: g <= 0.5 * accel, reason: 'airless small body: the drawn rock is the ground', type: null };
  const painted = paintedTypeOf(def);
  const photo = SOL_PHOTO[def.id];
  const type = painted?.type ?? photo?.type ?? null;
  if (type === 'gas' || type === 'icegiant') return { ...base, landable: false, reason: 'no surface: the air thickens into hot fluid', type };
  if (type === null) return { ...base, landable: false, reason: isBottomless(def) ? 'no surface: the air thickens into hot fluid' : 'no solid surface', type };
  const temp = painted?.temp ?? photo?.temp ?? 100;
  const air = airClassOf(def);
  const severity = airSeverity(def);
  const heightMap = HEIGHT_MAP_TERRAIN.has(def.id);
  const over = !!severity && RATING_ORDER[severity] > RATING_ORDER[rating];
  const b = { ...base, heightMap, air: severity, thinAir: air === 'thin', needsAtmosphere: over };
  // Ground no ship survives on: Venus (737 K, 92 bar) and the hot, crushing thick-air generated worlds.
  if (temp > 700) return { ...b, landable: false, reason: `surface too hot (${temp.toFixed(0)} K)${air === 'thick' ? ' under crushing air' : ''}`, type };
  if (air === 'thick' && temp > 600) return { ...b, landable: false, reason: `crushing air (tens of bar) over ${temp.toFixed(0)} K ground: no pressure hull built for 1 bar inside survives it`, type };
  // Air thicker than her rating: the ground is there, for a ship rated for it (docs/atmospheres.md stage D).
  if (over) {
    const who = severity === 'mild' ? 'a lander or a ship whose hull and drive take a slow entry (the Packet does)' : 'an entry vehicle with a heat shield (the lighter)';
    return { ...b, ground: true, landable: false, reason: `${air} air: coming down through it takes ${who}`, type };
  }
  if (!(accel > 0.01)) return { ...b, ground: true, landable: false, reason: 'no thrust: her drive has nothing left in the tank it burns', type };
  if (g > 0.7 * accel) return { ...b, ground: true, landable: false, reason: `gravity ${(g / 9.81).toFixed(2)} g: no margin to hover`, type };
  // Through thick air the guidance meets the ground from the air's terminal speed, not from orbit: it flies to 0.75 of full thrust.
  return {
    ...b, ground: true, landable: true, autopilot: g <= (air === 'thick' ? 0.75 : 0.5) * accel,
    reason: `${air === 'thin' ? 'thin air' : severity ? `${air} air, entry flown (${severity === 'mild' ? 'slow' : 'shielded'})` : 'airless'}${heightMap ? '; real height map' : ''}`, type,
  };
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
  if (isLiquid(ground.material)) {
    const liquid = worlds.get(bodyId)?.liquid;
    return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: `came down in the sea${liquid && liquid.kind !== 'water' ? ` (${liquid.name})` : ''}` };
  }
  if (ground.material === 'lava') return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: 'came down on molten rock' };
  const slope = ground.slope * D;
  if (slope > TOUCHDOWN.tiltCrash) return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: `toppled on a ${ground.slope.toFixed(0)} deg slope` };
  return classifyTouchdown({ ...c, tilt: Math.max(c.tilt, slope) }, bodyId, gear, sites);
}

// =====================================================================
// 5. Generated surface bases
// =====================================================================

/** 'well': a well head over a shaft through an ocean world's ice (docs/oceans.md; sim/well.ts). */
export type SiteKind = 'mine' | 'iceworks' | 'port' | 'outpost' | 'well';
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

/** Where buildBase (render/base.ts) puts its works, in site metres: pads must keep clear. [east0, north0, east1, north1] (sim/baseworks.ts, shared with the drawing) */
export { BASE_KEEPOUT };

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

/**
 * Sol's surface bases: chosen, not scored. Midbay Hard (surface.ts) is the
 * Moon's. Bases under thick air are for ships rated for it (`rating`: the
 * lighter at Earth, any lander or the Packet at Titan) and stand where they
 * are put (`at`, degrees, within SITE_MAX_LAT of the equator): Earth's on
 * land in the photograph, a coastal port and an inland field (the ground
 * itself is the mean sphere with fine roughness: Earth's sea is not
 * modelled, so the bases stand well inland of any coast).
 */
/**
 * Bases that have been moved (a world given its measured ground): where each stood before. Old saves
 * with ships or rovers standing within its levelled ground there are carried to the same place
 * relative to the base where it stands now (main.ts moveFromOldSites). Add one line whenever a base moves.
 */
export const SITE_MOVES: { site: string; body: string; lat: number; lon: number; reach: number }[] = [
  { site: 'mars-b1', body: 'mars', lat: 0, lon: 85.76164362980768, reach: 20e3 }, // Fairlead Strand, 2026-12-13 (MOLA)
  { site: 'titan-b1', body: 'titan', lat: 0, lon: -151.36100672468353, reach: 20e3 }, // Marline Hard, 2026-12-13 (Cassini topography)
];

const SOL_BASES: { id: string; kind: SiteKind; size: 1 | 2 | 3; n?: number; rating?: AirRating; at?: SiteAt }[] = [
  // Mars (a height-map body: placed by hand on the MOLA map, surface.ts HEIGHT_MAP_TERRAIN). Fairlead Strand
  // stands on the plain south-west of Isidis, at 1.5 N 77.75 E, 840 m up: the ground within 17 km of
  // it spans 74 m, within 42 km 186 m (where the generated Mars had put it, 0 N 85.8 E, the real
  // ground spans 1.9 km within 17 km, on the slopes of Libya Montes). groundRadius is the map's mean
  // height over the levelled disc (worldground.test.ts checks it against mars_height.bin).
  { id: 'mars', kind: 'port', size: 3, at: { lat: 1.5, lon: 77.75, setting: 'plain', groundRadius: 3389500 + 839 } },
  { id: 'ceres', kind: 'iceworks', size: 2 },
  { id: 'callisto', kind: 'iceworks', size: 2 },
  // Earth: a port on the coastal plain of west equatorial Africa, and a field on the east African plateau.
  { id: 'earth', n: 1, kind: 'port', size: 3, rating: 'thick', at: { lat: 0.25, lon: 9.95, setting: 'coast' } },
  { id: 'earth', n: 2, kind: 'outpost', size: 2, rating: 'thick', at: { lat: 0.55, lon: 35.4, setting: 'plateau' } },
  // Titan (a height-map body with seas: surface.ts HEIGHT_MAP_TERRAIN, sim/liquid.ts): an ice works on the
  // equatorial plains, reached by the Packet through slow, thick air. Marline Hard stands at 1.25 N 162.25 W
  // on a plain between dune fields (Lopes et al. 2020's plains unit everywhere within 20 km), 70 m up: the
  // ground within 42 km spans 10 m (the generated spot, 0 N 151.4 W, sat on dunes where the real ground
  // spans 300 m). Heights there are interpolated between Cassini's measured tracks, as over most of Titan.
  { id: 'titan', kind: 'iceworks', size: 2, rating: 'mild', at: { lat: 1.25, lon: -162.25, setting: 'plain', groundRadius: 2574700 + 70 } },
  // Titan's sea port (owner, 2026-12-13: "a surface base next to a lake"): Foreshore Staithe on the low southern
  // shore of Ligeia Mare, at 74.4 N 90.4 E, 4 m above the sea (-1090 m). The open liquid is 4.2 km west of the
  // middle of the base (every pad stands on dry ground, 3 km or more from it); the dry ground within 12.6 km
  // (the levelled disc) spans 16 m, and the sea inside the disc keeps its own level (worldground.ts keepLiquid),
  // so the base stands on a 4 m bank over it. Methane and ethane by the shore: volatiles and fuel are cheap.
  {
    id: 'titan', n: 2, kind: 'port', size: 2, rating: 'mild',
    at: { lat: 74.4, lon: 90.4, setting: 'coast', groundRadius: 2574700 - 1086, name: 'Foreshore Staithe', bias: { water: 0.8, caloric: 0.6, food: -0.3, machinery: -0.2, medicines: -0.1 } },
  },
  // Well heads (docs/oceans.md; owner agreed 2026-12-13: Europa and Enceladus's south pole first): shafts through the ice
  // to an under-ice station (sim/well.ts). Europa's on level ground near the equator, chosen by the generator as any
  // base is; Enceladus's on the south polar terrain, 80 S, where the shell is about 3 km (sol.ts OCEANS.enceladus),
  // between the fractures (CHECK: the longitude is not placed against a map of the tiger stripes).
  { id: 'europa', kind: 'well', size: 2 },
  { id: 'enceladus', kind: 'well', size: 2, at: { lat: -80, lon: 30, setting: 'south polar terrain' } },
];

/**
 * Where a base is put by hand (degrees). On a height-map body groundRadius
 * (m from the centre: the level the base is graded to) must be given too, so
 * that the base does not depend on whether the map has been fetched yet.
 */
interface SiteAt {
  lat: number;
  lon: number;
  setting: string;
  groundRadius?: number;
  /** A name chosen for it (else one is drawn as for any base). */
  name?: string;
  /** Its market's leanings (else its kind's). */
  bias?: MarketHint['bias'];
}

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
      // A base under thick air is for landers (their thrust, not the Packet's: 3 g).
      const a = b.rating === 'thick' ? Math.max(accel, 30) : accel;
      if (!def || !landability(def, { accel: a, rating: b.rating }).landable) continue;
      const s = makeSite(def, b.n ?? 1, b.kind, b.size, taken, a, b.rating, b.at);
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
    // A well head on the first landable world (by id) whose ocean a well can reach (ocean.ts wellRefusal): over its thin spot if it has one.
    for (const d of [...ctx.defs].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const rec = oceanOf(d, ctx.defs);
      if (!rec || wellRefusal(d, rec) || !landability(d, { accel }).landable) continue;
      const spot = wellSpot(rec);
      const s = makeSite(d, 2, 'well', 2, taken, accel, undefined, spot ? { ...spot, setting: 'thin ice' } : undefined);
      if (s) { out.push(s); break; }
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

function makeSite(
  def: BodyDef, n: number, kind: SiteKind, size: 1 | 2 | 3, taken: Set<string>, accel: number,
  rating?: AirRating, at?: SiteAt,
): GeneratedSite | null {
  const w = worldOf(def);
  if (!w) return null;
  // A height-map body's bases are put by hand, level included (SiteAt): never chosen on the ground as it happens to be loaded.
  if (HEIGHT_MAP_TERRAIN.has(def.id) && at?.groundRadius === undefined) return null;
  const R = w.R;
  const L = landability(def, { accel, rating });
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
  // Put where it is put: the only candidate.
  if (at) cands.push({ lat: at.lat, lon: at.lon, score: 1, setting: at.setting });
  for (let lat = -2.5; lat <= 2.5 && !at; lat += 1.25) {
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
    if (!isFinite(rough) && !at) continue;
    const score = c.score * 0.3 - rough / 40;
    if (!best || score > best.score) best = { ...c, score };
  }
  if (!best) return null;
  const Lt = w.lattice;
  const i = Math.round((best.lon + 180) / Lt.dlon), j = Math.round((best.lat + 90) / Lt.dlat);
  const lat = -90 + j * Lt.dlat, lon = -180 + (i % Lt.N) * Lt.dlon;
  const groundRadius = at?.groundRadius ?? worldVertexRadius(w, [], true)(i / Lt.N, j / Lt.M);
  const seed = (w.seed ^ Math.imul(n, 0x9e3779b1)) >>> 0;
  const { layout, pads } = padLayout(seed, size, kind);
  const drawn = at?.name ?? siteName(seed, taken);
  // A well head is "X Well", and its under-ice station "X Under" (sim/well.ts).
  const name = kind === 'well' && !at?.name ? `${drawn.split(' ')[0]} Well` : drawn;
  taken.add(name);
  if (kind === 'well') taken.add(`${name.split(' ')[0]} Under`);
  // Level far enough that the globe's own vertices under the base are levelled too.
  const globeStep = (TAU * R) / 1536;
  const reach = Math.min(30e3, Math.max(4000, 1.2 * globeStep)), fade = 2.5 * reach;
  const kindWords: Record<SiteKind, string> = {
    mine: 'Mine and smelter', iceworks: 'Ice works and propellant plant', port: 'Landing port and depot', outpost: 'Survey outpost',
    well: 'Well head over a shaft through the ice to the ocean below,',
  };
  const where: Record<string, string> = {
    'crater floor': 'on a crater floor', 'volcano foot': 'under the shoulder of a great volcano', 'canyon rim': 'above a canyon',
    'ice plain edge': 'at the edge of a bright ice plain', mare: 'on a dark lava plain', 'dark plain': 'on a dark plain', coast: 'by the shore', plain: 'on level ground',
    plateau: 'on a high inland plateau', 'south polar terrain': 'on the fractured south polar terrain', 'thin ice': 'where the ice is thinnest',
  };
  const bias: Record<SiteKind, MarketHint['bias']> = {
    mine: { alloys: 0.4, rareearths: 0.4, structural: 0.3, fissiles: 0.2, machinery: -0.2 },
    iceworks: { water: 0.6, caloric: 0.5, structural: 0.1, food: -0.2 },
    port: { caloric: 0.2, structural: 0.2, machinery: -0.1 },
    outpost: { specimens: 0.6, food: -0.3, medicines: -0.2 },
    well: WELL_HEAD_BIAS,
  };
  return {
    id: `${def.id}-b${n}`,
    name,
    body: def.id,
    lat, lon, groundRadius,
    pads,
    level: { reach, fade, apron: 1500 },
    blurb: `${kindWords[kind]} ${where[best.setting] ?? 'on level ground'}, ${Math.abs(lat) <= SITE_MAX_LAT ? 'near the equator' : `in the far ${lat > 0 ? 'north' : 'south'}`} of ${def.name}.`,
    kind, size, seed, layout, setting: best.setting,
    market: { bias: at?.bias ?? bias[kind], devScale: kind === 'outpost' ? 0.4 : kind === 'port' ? 0.9 : 0.7 },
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
    // A well head's leanings count (sim/well.ts); other bases' bias waits for trade.ts to take it (see above).
    ...(site.kind === 'well' ? { affinity: site.market.bias } : {}),
  };
}

// =====================================================================
// 6. Drawing the ground the physics uses
// =====================================================================

/**
 * A terrain patch around (lat, lon): nested square windows of the physics
 * lattice, level k spaced 2^k lattice cells, each `cells` cells across, every
 * vertex a lattice vertex (on level k's own sub-lattice), level 0 exactly the
 * physics' triangles. Each level leaves a hole where the finer one lies.
 *
 *   * Where levels meet, the finer level's last `cells / 16` cells are
 *     morphed into the coarser level's triangles (its odd vertices slide onto
 *     the coarse edges and diagonals), so the two meet without a crack or a
 *     step; a small skirt (`skirt` m a level-0 cell) still hangs from each
 *     level's edge against rounding. Level 0 is untouched within
 *     (cells / 2 - cells / 16) cells of the centre (560 m by default): the
 *     ship is always within 320 m of it.
 *   * Normals are worked out from the lattice itself (central differences on
 *     each level, eased to the coarser level's own across the morph band),
 *     never from the mesh's triangles: the skirts and the levels' edges
 *     cannot bend them, so shading is continuous across the levels (an edge
 *     of each level used to average in its skirt's vertical faces, which drew
 *     straight, stepped lines round the patch: worst on levelled ground round
 *     a base, under a low sun).
 *   * Out from `blendFrom` (default 0.45 of the mask radius) the heights ease,
 *     by true distance along the ground, to the drawn globe's own surface
 *     (World.globe, or the globe mesh of `globeSegments`, or the coarse field
 *     at the vertex), reaching it by 0.93 of the mask radius. The mask radius
 *     (`maskRadius`, 0.96 of the patch's smaller half-extent) is the cone the
 *     renderer cuts both ways: the globe is not drawn inside it, the patch not
 *     outside, so the two meet on a circle with no overlap and no gap.
 *   * On a site's apron the drawn patch lies 0.5 m under the physics' plane
 *     (easing back by 100 m outside it): the base model's own apron (at -0.15
 *     m) is the ground seen there; everywhere else drawn and physics agree.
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
  /** Unit normals, local axes (see above). */
  normals: Float32Array;
  uvs: Float32Array;
  /**
   * Per vertex, 4 numbers for the ground's detail (render/grounddetail.ts):
   * x the body's second ground (PatchOptions.secondary) 0..1; y steepness
   * (0 under 18 deg .. 1 over 38 deg); z on a site's apron (1, easing to 0
   * 300 m outside); w how level the broad ground is (World PointInfo.plain),
   * or near a shore of open liquid the distance to it (sim/liquid.ts SHORE_W).
   */
  ground: Float32Array;
  /** Detail coordinates, 2 per vertex (PatchOptions.detail; empty without): m east and north in the detail frame, less detailOffset. */
  detail: Float32Array;
  /** The whole periods taken off the detail coordinates (so they stay small), m. */
  detailOffset: [number, number];
  /** Detail frame to patch axes: d(detail east)/dx, d(detail east)/dy, d(detail north)/dx, d(detail north)/dy. */
  detailAxes: [number, number, number, number];
  indices: Uint32Array;
  /** Number of vertices. */
  count: number;
  /** The patch's shape: its drawn radius anywhere, for seating things on it. */
  shape: PatchShape;
}

export interface PatchOptions {
  sites?: readonly SurfaceSite[];
  cells?: number;
  levels?: number;
  skirt?: number;
  /** Where the heights begin to ease to the globe's, in level-0 cells from the centre (default 0.45 of the mask radius). */
  blendFrom?: number;
  /** The drawn globe is a SphereGeometry of these segments displaced by the coarse field (render/worldrelief.ts globeJob): ease to its very triangles. */
  globeSegments?: { w: number; h: number };
  /** Make detail coordinates in this frame (a point on the body and a period, m; see render/grounddetail.ts). */
  detail?: DetailFrame;
  /** The material that counts as the body's second ground (PatchData.ground x). */
  secondary?: Material | null;
  /**
   * Changes laid over the lattice ground, as the physics' ground has them
   * (sim/landings.ts groundAdjust: the heritage sites' levels, craters and
   * channels): (lat, lon, lattice radius) -> radius. Applied at each vertex
   * before the rim eases into the globe.
   */
  adjust?: (lat: number, lon: number, r: number) => number;
}

/** A tangent frame on the body for detail coordinates: east and north metres from (lat, lon), taken modulo `period`. */
export interface DetailFrame {
  lat: number;
  lon: number;
  period: number;
}

/** The drawn shape of a terrain patch (latticePatch's vertices, as functions). */
export interface PatchShape {
  lat: number;
  lon: number;
  r0: number;
  ci: number;
  cj: number;
  cells: number;
  levels: number;
  /** Half the patch's extent east and north, m. */
  halfEast: number;
  halfNorth: number;
  /** Radius along the ground of the cone the patch is drawn in (the globe outside it), m. */
  maskRadius: number;
  /** Drawn radius of level k's vertex (a, b), m. */
  vertex(k: number, a: number, b: number): number;
  /** Drawn radius at (lat, lon), m: on the patch's own triangle there (NaN off the patch). */
  radiusAt(lat: number, lon: number): number;
  /** The point (lat, lon, radius) in the patch's local axes, m. */
  local(lat: number, lon: number, radius: number): [number, number, number];
}

/** How far the drawn patch lies under the physics' plane on a site's apron, m: just under the pads' plinths and the base's see-through apron decal (at -0.05; render/base.ts). */
export const APRON_DROP = 0.15;

/** The patch's shape (see latticePatch). Vertices are worked out when first asked for, and kept. */
export function patchShape(def: BodyDef, lat: number, lon: number, opts: PatchOptions = {}): PatchShape {
  const w = worldOf(def);
  if (!w) throw new Error(`${def.id}: no ground`);
  const Lt = w.lattice, R = w.R;
  const cells = opts.cells ?? 64, levels = opts.levels ?? 6, half = cells / 2;
  const top = 2 ** (levels - 1);
  const band = Math.max(1, cells / 16);
  const sitesL = levelledFor(def.id, opts.sites ?? []);
  const aprons = sitesL.filter((p) => p.apron);
  const vr = worldVertexRadius(w, sitesL, true);
  const latticeCache = new Map<number, number>();
  const lattice = (i: number, j: number): number => {
    i = ((i % Lt.N) + Lt.N) % Lt.N;
    j = Math.max(0, Math.min(Lt.M, j));
    const key = j * Lt.N + i;
    let v = latticeCache.get(key);
    if (v === undefined) {
      v = vr(i / Lt.N, j / Lt.M);
      latticeCache.set(key, v);
    }
    return v;
  };
  // Centre on a vertex of the coarsest level's sub-lattice, so all levels nest.
  const ci = Math.round((lon + 180) / Lt.dlon / top) * top, cj = Math.round((lat + 90) / Lt.dlat / top) * top;
  const clat = -90 + cj * Lt.dlat, clon = -180 + ci * Lt.dlon;
  const r0 = lattice(ci, cj);
  const cosLat = Math.cos(clat * D), sinLat = Math.sin(clat * D), cosLon = Math.cos(clon * D), sinLon = Math.sin(clon * D);
  const E = [-sinLon, cosLon, 0], Nn = [-sinLat * cosLon, -sinLat * sinLon, cosLat], U = [cosLat * cosLon, cosLat * sinLon, sinLat];
  const halfNorth = half * top * Lt.dlat * D * R, halfEast = half * top * Lt.dlon * D * R * Math.max(1e-3, cosLat);
  const inner = Math.min(halfNorth, halfEast);
  const maskRadius = 0.96 * inner;
  const b1 = 0.93 * inner;
  // (Never inside level 0's corners: that is the physics' own ground.)
  const b0 = Math.min(b1 - 1, opts.blendFrom !== undefined ? opts.blendFrom * Lt.spacing : Math.max(0.45 * inner, 1.5 * half * Lt.spacing));
  // What the rim eases into: the drawn globe.
  let globe: Ground;
  if (w.globe) globe = w.globe(sitesL);
  else {
    const cvr = cachedVertexRadius(worldVertexRadius(w, sitesL, false));
    const segs = opts.globeSegments;
    globe = segs ? (la, lo) => meshGroundRadius(la, lo, cvr, segs.w, segs.h) : (la, lo) => cvr(((((lo + 180) / 360) % 1) + 1) % 1, (la + 90) / 180);
  }
  const apronDist = aprons.map((p) => rangeBearing(clat, clon, p.lat, p.lon, R).range);
  const adjust = opts.adjust;
  const rawCache = new Map<number, number>();
  /** Lattice ground at (i, j), eased to the globe outwards, lowered on aprons: the same at every level. */
  const raw = (i: number, j: number): number => {
    const jj = Math.max(0, Math.min(Lt.M, j));
    const ii = ((i % Lt.N) + Lt.N) % Lt.N;
    const key = jj * Lt.N + ii;
    let v = rawCache.get(key);
    if (v !== undefined) return v;
    const la = -90 + jj * Lt.dlat, lo = -180 + i * Lt.dlon;
    v = lattice(i, jj);
    if (adjust) v = adjust(la, lo, v);
    const cl = Math.cos(la * D);
    const dx = cl * Math.cos(lo * D), dy = cl * Math.sin(lo * D), dz = Math.sin(la * D);
    const c = dx * U[0] + dy * U[1] + dz * U[2];
    const sx = dy * U[2] - dz * U[1], sy = dz * U[0] - dx * U[2], sz = dx * U[1] - dy * U[0];
    const dist = Math.atan2(Math.hypot(sx, sy, sz), c) * R;
    const t = smooth(b0, b1, dist);
    if (t > 0) v += (globe(la, lo) - v) * t;
    for (let q = 0; q < aprons.length; q++) {
      const p = aprons[q];
      if (dist > apronDist[q] + p.apron! + 100) continue;
      const d = rangeBearing(p.lat, p.lon, la, lo, R).range;
      if (d < p.apron! + 100) v -= APRON_DROP * (1 - smooth(p.apron!, p.apron! + 100, d));
    }
    rawCache.set(key, v);
    return v;
  };
  const levelCache: Map<number, number>[] = Array.from({ length: levels }, () => new Map());
  const keyOf = (a: number, b: number) => (a + 8192) * 16384 + (b + 8192);
  const morphOf = (k: number, a: number, b: number) =>
    k < levels - 1 ? clamp01((Math.max(Math.abs(a), Math.abs(b)) - (half - band)) / band) : 0;
  /** Where (a, b) of level k lies on the next level's triangles (the pairs the morph and the normals ease to). */
  const coarsePair = (a: number, b: number): [number, number, number, number] =>
    (a & 1) && !(b & 1) ? [a - 1, b, a + 1, b] : !(a & 1) && (b & 1) ? [a, b - 1, a, b + 1] : [a + 1, b - 1, a - 1, b + 1];
  const vertex = (k: number, a: number, b: number): number => {
    const m = levelCache[k], key = keyOf(a, b);
    let v = m.get(key);
    if (v !== undefined) return v;
    const s = 2 ** k;
    v = raw(ci + a * s, cj + b * s);
    const f = morphOf(k, a, b);
    if (f > 0 && ((a & 1) || (b & 1))) {
      const [a0, b0_, a1, b1_] = coarsePair(a, b);
      const c = 0.5 * (raw(ci + a0 * s, cj + b0_ * s) + raw(ci + a1 * s, cj + b1_ * s));
      v += (c - v) * f;
    }
    m.set(key, v);
    return v;
  };
  const local = (la: number, lo: number, rad: number): [number, number, number] => {
    const cl = Math.cos(la * D);
    const px = cl * Math.cos(lo * D) * rad - U[0] * r0, py = cl * Math.sin(lo * D) * rad - U[1] * r0, pz = Math.sin(la * D) * rad - U[2] * r0;
    return [px * E[0] + py * E[1] + pz * E[2], px * Nn[0] + py * Nn[1] + pz * Nn[2], px * U[0] + py * U[1] + pz * U[2]];
  };
  const radiusAt = (la: number, lo: number): number => {
    let x = (lo + 180) / Lt.dlon - ci;
    x -= Lt.N * Math.round(x / Lt.N);
    const y = (la + 90) / Lt.dlat - cj;
    const ext = Math.max(Math.abs(x), Math.abs(y));
    let k = 0;
    while (k < levels && ext > half * 2 ** k) k++;
    if (k >= levels) return NaN;
    const s = 2 ** k, X = x / s, Y = y / s;
    const a = Math.max(-half, Math.min(half - 1, Math.floor(X))), b = Math.max(-half, Math.min(half - 1, Math.floor(Y)));
    const fx = X - a, fy = Y - b;
    if (fx + fy <= 1) {
      const A = vertex(k, a, b), B = vertex(k, a + 1, b), C = vertex(k, a, b + 1);
      return A + (B - A) * fx + (C - A) * fy;
    }
    const A = vertex(k, a + 1, b + 1), B = vertex(k, a, b + 1), C = vertex(k, a + 1, b);
    return A + (B - A) * (1 - fx) + (C - A) * (1 - fy);
  };
  return { lat: clat, lon: clon, r0, ci, cj, cells, levels, halfEast, halfNorth, maskRadius, vertex, radiusAt, local };
}

export function latticePatch(def: BodyDef, lat: number, lon: number, opts: PatchOptions = {}): PatchData {
  const job = latticePatchJob(def, lat, lon, opts);
  let s = job.next();
  while (!s.done) s = job.next();
  return s.value;
}

/** latticePatch as a generator that yields every few rows (a 64-cell, 6-level patch takes some 100 ms in all): spread it over frames. */
export function* latticePatchJob(def: BodyDef, lat: number, lon: number, opts: PatchOptions = {}): Generator<void, PatchData, void> {
  const w = worldOf(def);
  if (!w) throw new Error(`${def.id}: no ground`);
  const Lt = w.lattice, R = w.R;
  const shape = patchShape(def, lat, lon, opts);
  const { cells, levels, ci, cj, r0 } = shape;
  const half = cells / 2, top = 2 ** (levels - 1), band = Math.max(1, cells / 16);
  const skirt = opts.skirt ?? 0;
  const clat = shape.lat, clon = shape.lon;
  const cosLat = Math.cos(clat * D), sinLat = Math.sin(clat * D), cosLon = Math.cos(clon * D), sinLon = Math.sin(clon * D);
  const E = [-sinLon, cosLon, 0], Nn = [-sinLat * cosLon, -sinLat * sinLon, cosLat];
  // Broad facts about the ground (second material, level plains) on a 17 x 17 grid over the patch, bilinear between.
  const G = 16, gStep = (cells * top) / G;
  const gSec = new Float32Array((G + 1) * (G + 1)), gPlain = new Float32Array((G + 1) * (G + 1));
  const info: PointInfo = { material: 'rock', craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 };
  for (let q = 0; q <= G; q++) {
    for (let p = 0; p <= G; p++) {
      const i = ci + (p - G / 2) * gStep, j = Math.max(0, Math.min(Lt.M, cj + (q - G / 2) * gStep));
      const la = -90 + j * Lt.dlat, lo = -180 + i * Lt.dlon, cl = Math.cos(la * D);
      w.at(cl * Math.cos(lo * D), Math.sin(la * D), -cl * Math.sin(lo * D), false, info);
      gSec[q * (G + 1) + p] = opts.secondary && info.material === opts.secondary ? 1 : 0;
      gPlain[q * (G + 1) + p] = info.plain;
    }
    yield;
  }
  const grid = (arr: Float32Array, di: number, dj: number) => {
    const X = Math.max(0, Math.min(G - 1e-9, di / gStep + G / 2)), Y = Math.max(0, Math.min(G - 1e-9, dj / gStep + G / 2));
    const p = Math.floor(X), q = Math.floor(Y), fx = X - p, fy = Y - q, n = G + 1;
    return (arr[q * n + p] * (1 - fx) + arr[q * n + p + 1] * fx) * (1 - fy) + (arr[(q + 1) * n + p] * (1 - fx) + arr[(q + 1) * n + p + 1] * fx) * fy;
  };
  // The detail frame.
  const df = opts.detail;
  let Ea = [0, 0, 0], Na = [0, 0, 0], A = [0, 0, 0], off: [number, number] = [0, 0], axes: [number, number, number, number] = [1, 0, 0, 1];
  if (df) {
    const la = df.lat * D, lo = df.lon * D;
    Ea = [-Math.sin(lo), Math.cos(lo), 0];
    Na = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
    A = [Math.cos(la) * Math.cos(lo) * R, Math.cos(la) * Math.sin(lo) * R, Math.sin(la) * R];
    const C = [cosLat * cosLon * R - A[0], cosLat * sinLon * R - A[1], sinLat * R - A[2]];
    off = [Math.round((C[0] * Ea[0] + C[1] * Ea[1] + C[2] * Ea[2]) / df.period) * df.period, Math.round((C[0] * Na[0] + C[1] * Na[1] + C[2] * Na[2]) / df.period) * df.period];
    const d3 = (p: number[], q: number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    axes = [d3(Ea, E), d3(Ea, Nn), d3(Na, E), d3(Na, Nn)];
  }
  const aprons = levelledFor(def.id, opts.sites ?? []).filter((p) => p.apron);
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [], gnd: number[] = [], det: number[] = [];
  // Local positions of level k's vertices (cached), for the normals.
  const pcache: Map<number, [number, number, number]>[] = Array.from({ length: levels }, () => new Map());
  const P = (k: number, a: number, b: number): [number, number, number] => {
    const key = (a + 8192) * 16384 + (b + 8192);
    let v = pcache[k].get(key);
    if (!v) {
      const s = 2 ** k, j = Math.max(0, Math.min(Lt.M, cj + b * s));
      v = shape.local(-90 + j * Lt.dlat, -180 + (ci + a * s) * Lt.dlon, shape.vertex(k, a, b));
      pcache[k].set(key, v);
    }
    return v;
  };
  const normalStep = (k: number, a: number, b: number, st: number): [number, number, number] => {
    const x1 = P(k, a + st, b), x0 = P(k, a - st, b), y1 = P(k, a, b + st), y0 = P(k, a, b - st);
    const tx = [x1[0] - x0[0], x1[1] - x0[1], x1[2] - x0[2]], ty = [y1[0] - y0[0], y1[1] - y0[1], y1[2] - y0[2]];
    const n: [number, number, number] = [tx[1] * ty[2] - tx[2] * ty[1], tx[2] * ty[0] - tx[0] * ty[2], tx[0] * ty[1] - tx[1] * ty[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const normalAt = (k: number, a: number, b: number): [number, number, number] => {
    const n = normalStep(k, a, b, 1);
    const f = k < levels - 1 ? clamp01((Math.max(Math.abs(a), Math.abs(b)) - (half - band)) / band) : 0;
    if (f <= 0) return n;
    // The next level's own normal here: at its vertices, its central differences; between them, the mean of the two it lies between.
    let c: number[];
    if (!(a & 1) && !(b & 1)) c = normalStep(k, a, b, 2);
    else {
      const pr = (a & 1) && !(b & 1) ? [a - 1, b, a + 1, b] : !(a & 1) && (b & 1) ? [a, b - 1, a, b + 1] : [a + 1, b - 1, a - 1, b + 1];
      const p0 = normalStep(k, pr[0], pr[1], 2), p1 = normalStep(k, pr[2], pr[3], 2);
      c = [p0[0] + p1[0], p0[1] + p1[1], p0[2] + p1[2]];
      const l = Math.hypot(c[0], c[1], c[2]) || 1;
      c = [c[0] / l, c[1] / l, c[2] / l];
    }
    const m = [n[0] + (c[0] - n[0]) * f, n[1] + (c[1] - n[1]) * f, n[2] + (c[2] - n[2]) * f];
    const l = Math.hypot(m[0], m[1], m[2]) || 1;
    return [m[0] / l, m[1] / l, m[2] / l];
  };
  const cos18 = Math.cos(18 * D), cos38 = Math.cos(38 * D);
  const put = (k: number, a: number, b: number, drop: number, n: [number, number, number]) => {
    const s = 2 ** k, i = ci + a * s, j = cj + b * s;
    const jj = Math.max(0, Math.min(Lt.M, j));
    const la = -90 + jj * Lt.dlat, lo = -180 + i * Lt.dlon;
    const rad = shape.vertex(k, a, b) - drop;
    const p = shape.local(la, lo, rad);
    pos.push(p[0], p[1], p[2]);
    nrm.push(n[0], n[1], n[2]);
    uv.push((lo + 180) / 360, (la + 90) / 180);
    // Steepness against the vertex's own up.
    const ux = p[0], uy = p[1], uz = p[2] + r0, ul = Math.hypot(ux, uy, uz);
    const cs = (n[0] * ux + n[1] * uy + n[2] * uz) / ul;
    let apron = 0;
    for (const q of aprons) {
      const d = rangeBearing(q.lat, q.lon, la, lo, R).range;
      apron = Math.max(apron, 1 - smooth(q.apron!, q.apron! + 300, d));
    }
    // w: how level the broad ground is; near a shore of open liquid instead the distance to it (sim/liquid.ts SHORE_W:
    // render/grounddetail.ts draws the liquid on its side of the shore; worlds with a unit map).
    const shoreD = w.liquid && w.unitsAt ? w.unitsAt(la, lo).shore : Infinity;
    const coast = shoreD < SHORE_W.reach;
    gnd.push(grid(gSec, i - ci, jj - cj), coast && shoreD < 0 ? 0 : smooth(0, 1, (cos18 - cs) / (cos18 - cos38)), apron,
      coast ? SHORE_W.base + Math.max(-SHORE_W.reach, shoreD) / 1000 : grid(gPlain, i - ci, jj - cj));
    if (df) {
      // From the place alone (on the mean sphere), not the vertex's height: a vertex morphed or lowered differently by another patch keeps its detail.
      const cl = Math.cos(la * D);
      const bx = cl * Math.cos(lo * D) * R - A[0], by = cl * Math.sin(lo * D) * R - A[1], bz = Math.sin(la * D) * R - A[2];
      det.push(bx * Ea[0] + by * Ea[1] + bz * Ea[2] - off[0], bx * Na[0] + by * Na[1] + bz * Na[2] - off[1]);
    }
    return pos.length / 3 - 1;
  };
  for (let k = 0; k < levels; k++) {
    const s = 2 ** k;
    const map = new Map<number, number>();
    const normals = new Map<number, [number, number, number]>();
    const nAt = (a: number, b: number) => {
      const key = (a + half) * (cells + 1) + (b + half);
      let n = normals.get(key);
      if (!n) normals.set(key, (n = normalAt(k, a, b)));
      return n;
    };
    const at = (a: number, b: number) => {
      const key = (a + half) * (cells + 1) + (b + half);
      let v = map.get(key);
      if (v === undefined) {
        v = put(k, a, b, 0, nAt(a, b));
        map.set(key, v);
      }
      return v;
    };
    const inner = k === 0 ? -1 : half / 2; // the finer level covers |a|,|b| < half / 2 (in this level's cells)
    for (let b = -half; b < half; b++) {
      yield;
      for (let a = -half; a < half; a++) {
        if (k > 0 && a >= -inner && a < inner && b >= -inner && b < inner) continue;
        // Same split as the physics: (a,b) (a+1,b) (a,b+1) and (a+1,b+1) (a,b+1) (a+1,b); counter-clockwise seen from above.
        const v00 = at(a, b), v10 = at(a + 1, b), v01 = at(a, b + 1), v11 = at(a + 1, b + 1);
        idx.push(v00, v10, v01, v11, v01, v10);
      }
    }
    if (skirt > 0) {
      // A curtain round this level's outer edge, lit as the ground above it.
      const edge: [number, number][] = [];
      for (let a = -half; a < half; a++) edge.push([a, -half]);
      for (let b = -half; b < half; b++) edge.push([half, b]);
      for (let a = half; a > -half; a--) edge.push([a, half]);
      for (let b = half; b > -half; b--) edge.push([-half, b]);
      edge.push(edge[0]);
      let prevTop = at(edge[0][0], edge[0][1]), prevLow = put(k, edge[0][0], edge[0][1], skirt * s, nAt(edge[0][0], edge[0][1]));
      for (let q = 1; q < edge.length; q++) {
        const topV = at(edge[q][0], edge[q][1]), low = put(k, edge[q][0], edge[q][1], skirt * s, nAt(edge[q][0], edge[q][1]));
        idx.push(prevTop, prevLow, topV, topV, prevLow, low);
        prevTop = topV; prevLow = low;
      }
    }
  }
  // Unwrap u across the seam relative to the centre.
  const uc = (clon + 180) / 360;
  for (let k = 0; k < uv.length; k += 2) uv[k] -= Math.round(uv[k] - uc);
  return {
    lat: clat, lon: clon, r0, positions: new Float32Array(pos), normals: new Float32Array(nrm), uvs: new Float32Array(uv),
    ground: new Float32Array(gnd), detail: new Float32Array(det), detailOffset: off, detailAxes: axes,
    indices: new Uint32Array(idx), count: pos.length / 3, shape,
  };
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
