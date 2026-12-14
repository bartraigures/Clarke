// Rocks and boulders on the ground: where they lie, how big, how many. Pure,
// deterministic and DOM-free (render/rockfield.ts draws them): the same rock
// is always in the same place, whoever asks and from wherever.
//
// WHERE
//   The body's physics lattice (worldground.ts, ~20 m) is cut into cells of
//   8 rows by G columns, G = 8 at the equator doubling towards the poles
//   (so a cell stays about 160 m square; G divides the lattice's columns, so
//   cells close at the 180 deg seam). Each cell is seeded from its indices
//   and the body's seed; each size class in it from those and the class, so
//   asking only for big rocks (or a smaller radius) gives the same big rocks.
//
// HOW MANY
//   Cumulative number per square metre larger than D (m):
//     N(>D) = A (D / 0.3)^-2.5        0.3 m .. 14 m
//   (the steep power law measured on the Moon and Mars), A by what the ground
//   is (regolith 0.01 /m^2, about the Surveyor counts on lunar maria; bare
//   rock 0.025, ice 0.003, basalt 0.015, a desert's ground 0.02 (as regolith) under thin or
//   no air (a lag of stones the wind has stripped the fines from: the Viking,
//   Pathfinder and Spirit sites; real rock cover there is 5-20%, about
//   x15 this; the drawn budget's limit) and 0.002 under thick air (dunes
//   and drifts bury them), snow 0.0008, soil
//   0.004), times the place: near a fresh
//   crater's rim up to x3.5 (ejecta blocks, worldground.ts PointInfo.rim),
//   on slopes up to x3.5 (blocks shed down them), on a level plain (a mare)
//   down to x0.4; under a ground cover (sim/groundcover.ts GroundCover.rocks:
//   vegetated ground x0.35, easing back to x1 on slopes); inside a site's levelled ground x0.3 (cleared), and none
//   within a site's apron and 150 m beyond it (pads, works, tracks).
//   Drawn in size classes of a factor of two, 0.3-0.6 m up: Poisson counts,
//   sizes from the truncated power law within each.
//
// SHAPE
//   Each rock names one of ROCK_SHAPES stock shapes, a yaw, how flat it is
//   and how deep it sits (a quarter to two fifths of its height buried) and
//   an albedo factor about the ground's own colour.
//
// HAZARD (for later; touchdown rules are not changed here)
//   rocksNear(def, sites, lat, lon, radius) gives the rocks round any point
//   with their physics ground. The Packet stands on four feet on a 16 m
//   circle with her drive bell 2.25 m above the ground: a block over ~2.2 m
//   under the bell strikes it, one over ~2.8 m under a foot tips her past
//   the 5 deg gentle limit (atan(2.8 / 32)), one over ~6.8 m past the 12 deg
//   toppling limit. See HAZARD_SIZE.
//
// Units: metres; latitude and longitude in degrees (surface.ts).
import type { BodyDef } from './sol';
import { offsetLatLon, rangeBearing, type Ground, type SurfaceSite } from './surface';
import { hash4, remix, smooth } from './paintcore';
import { BASE_KEEPOUT } from './baseworks';
import { inHeritageDisc } from './heritage';
import { airClassOf, groundFor, worldOf, type Material, type PointInfo } from './worldground';
import { groundCover } from './groundcover';

const D = Math.PI / 180;

/** Stock shapes the renderer builds; Rock.shape is one of 0 .. ROCK_SHAPES - 1. */
export const ROCK_SHAPES = 6;
/** Smallest and largest rocks, m (diameter). */
export const ROCK_MIN = 0.3;
export const ROCK_MAX = 14;
/** Size classes: [ROCK_MIN 2^c, ROCK_MIN 2^(c+1)). */
export const ROCK_CLASSES = 6;
/** Slope of the cumulative size law. */
const ALPHA = 2.5;
/** Rows of the lattice in a cell. */
const ROWS = 8;
/** Rocks at least this big (m) would matter to a landing ship (see the header); not used by the touchdown rules yet. */
export const HAZARD_SIZE = 2;
/** Cleared ground round a site, beyond its apron, m. */
export const SITE_CLEAR = 150;

/** Rocks per square metre over ROCK_MIN by what the ground is made of. */
const DENSITY: Record<Material, number> = { regolith: 0.02, rock: 0.025, ice: 0.003, lava: 0, water: 0, soil: 0.004, snow: 0.0008, sand: 0.0005, sea: 0 };
/** Basalt worlds: their 'rock' is lava crust, blockier than regolith but not a cliff. */
const BASALT = 0.015;
/** Deserts under thick air: fewer, half-buried in dunes and drifts. */
const DUST = 0.002;
/** Deserts under thin air or none (Mars): stony plains, the wind's lag (see the header). */
const STONY = 0.02;

export interface Rock {
  /** Stable id within the body: cell and index. */
  id: number;
  lat: number;
  lon: number;
  /** Diameter, m. */
  size: number;
  /** Height over width, 0.45 .. 0.85. */
  flat: number;
  /** Stock shape, 0 .. ROCK_SHAPES - 1. */
  shape: number;
  /** Turn about the local up, rad. */
  yaw: number;
  /** Albedo factor about the ground's colour, 0.7 .. 1.25. */
  shade: number;
  /** Share of its height below the ground, 0.25 .. 0.4. */
  sink: number;
  /** The physics' ground radius under its centre, m (filled by near / rocksNear; NaN in RockField.rocks). */
  ground: number;
  /** Distance from the point asked about, m (rocksNear). */
  range?: number;
}

/** What a cell's ground is like (one sample at its middle). */
export interface CellContext {
  material: Material;
  /** Rocks per m^2 over ROCK_MIN. */
  density: number;
  rim: number;
  slope: number;
  plain: number;
}

export interface RockCell {
  key: number;
  /** Middle, degrees. */
  lat: number;
  lon: number;
  /** Half its diagonal, m. */
  reach: number;
  context: CellContext;
  /** Rocks by size class (each class made when first asked for). */
  classes: (Rock[] | undefined)[];
}

/** How far away (m) a rock of this size is still worth drawing: about a pixel and a half at 1080 lines and 50 deg. */
export function rockReach(size: number): number {
  return Math.min(2000, 220 * Math.pow(size / ROCK_MIN, 0.9));
}

/** The rock field of a body with its sites. Caches cells; rocks are made only when first asked for. */
export class RockField {
  readonly def: BodyDef;
  /** The world it was made for. */
  readonly world: object;
  private readonly sites: readonly SurfaceSite[];
  private readonly ground: Ground;
  private readonly cells = new Map<number, RockCell>();
  private readonly seed: number;
  private readonly N: number;
  private readonly M: number;
  private readonly dlat: number;
  private readonly R: number;
  private readonly basalt: boolean;
  private readonly dust: boolean;
  /** A desert under thin air or none: stony (STONY), from the world's type and air (no world named). */
  private readonly stony: boolean;
  /** Under a ground cover (sim/groundcover.ts: vegetation, sand sheets, snow fields): fewer stones show, except on slopes. */
  private readonly coverRocks: number;
  private readonly info: PointInfo = { material: 'rock', craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 };

  constructor(def: BodyDef, sites: readonly SurfaceSite[] = []) {
    const w = worldOf(def);
    if (!w) throw new Error(`${def.id}: no ground`);
    this.def = def;
    this.world = w;
    this.sites = sites.filter((s) => s.body === def.id);
    this.ground = groundFor(def, this.sites);
    this.seed = (w.seed ^ 0x0b0c4) >>> 0;
    this.N = w.lattice.N;
    this.M = w.lattice.M;
    this.dlat = w.lattice.dlat;
    this.R = w.R;
    this.basalt = w.type === 'lava' || def.id === 'io';
    this.dust = w.type === 'desert';
    this.stony = this.dust && airClassOf(def) !== 'thick';
    this.coverRocks = groundCover(def)?.rocks ?? 1;
  }

  /** Columns in a cell of row band J. */
  private groupOf(J: number): number {
    const lat = -90 + (J * ROWS + ROWS / 2) * this.dlat;
    const c = Math.max(1 / 32, Math.cos(lat * D));
    return Math.min(256, ROWS * 2 ** Math.ceil(Math.log2(1 / c) - 1e-9));
  }

  /** The keys of the cells within `radius` m of (lat, lon) (whole cells: any that might hold a point that near). */
  cellsNear(lat: number, lon: number, radius: number): number[] {
    const rows = (radius / this.R / D) / this.dlat;
    const j = (lat + 90) / this.dlat;
    const J0 = Math.max(0, Math.floor((j - rows) / ROWS) - 1), J1 = Math.min(Math.floor(this.M / ROWS), Math.floor((j + rows) / ROWS) + 1);
    const out: number[] = [];
    const i = (lon + 180) / this.dlat;
    for (let J = J0; J <= J1; J++) {
      const G = this.groupOf(J), nI = this.N / G;
      const latJ = -90 + (J * ROWS + ROWS / 2) * this.dlat;
      const cols = (radius / (this.R * Math.max(1e-3, Math.cos(latJ * D))) / D) / this.dlat;
      const span = Math.min(nI, Math.ceil(cols / G) + 2);
      const I0 = Math.floor(i / G);
      for (let d = -span; d <= span; d++) {
        if (2 * span + 1 > nI && (d < 0 || d >= nI)) continue;
        const I = (((I0 + d) % nI) + nI) % nI;
        out.push(J * 65536 * 64 + I);
      }
    }
    // Keep the ones whose reach can come within radius.
    return out.filter((key) => {
      const c = this.geom(key);
      return rangeBearing(lat, lon, c.lat, c.lon, this.R).range <= radius + c.reach;
    });
  }

  /** A cell's middle and half-diagonal (cheap). */
  geom(key: number): { lat: number; lon: number; reach: number } {
    const J = Math.floor(key / (65536 * 64)), I = key - J * 65536 * 64;
    const G = this.groupOf(J);
    const lat = -90 + (J * ROWS + ROWS / 2) * this.dlat, lon = -180 + (I * G + G / 2) * this.dlat;
    const h = (ROWS * this.dlat * D * this.R) / 2, wv = (G * this.dlat * D * this.R * Math.cos(lat * D)) / 2;
    return { lat, lon, reach: Math.hypot(h, wv) };
  }

  /** A cell (its context worked out on first use: a few field samples, the costly part). */
  cell(key: number): RockCell {
    let c = this.cells.get(key);
    if (c) return c;
    const g = this.geom(key);
    c = { key, ...g, context: this.contextAt(g.lat, g.lon), classes: [] };
    if (this.cells.size > 40000) this.cells.clear();
    this.cells.set(key, c);
    return c;
  }

  /** Is the cell's context worked out already (the costly part)? */
  has(key: number): boolean {
    return this.cells.has(key);
  }

  private contextAt(lat: number, lon: number): CellContext {
    const w = worldOf(this.def)!;
    const cl = Math.cos(lat * D);
    w.at(cl * Math.cos(lon * D), Math.sin(lat * D), -cl * Math.sin(lon * D), true, this.info);
    const s = 40;
    const p = (e: number, n: number) => {
      const q = offsetLatLon(lat, lon, e, n, this.R);
      return this.ground(q.lat, q.lon);
    };
    const ge = (p(s, 0) - p(-s, 0)) / (2 * s), gn = (p(0, s) - p(0, -s)) / (2 * s);
    const slope = Math.atan(Math.hypot(ge, gn)) / D;
    let material = this.info.material;
    if (material === 'regolith' && slope > 30) material = 'rock';
    const rim = this.info.rim ?? 0, plain = this.info.plain;
    let A = this.dust && material === 'regolith' ? (this.stony ? STONY : DUST) : this.basalt && material === 'rock' ? BASALT : DENSITY[material];
    A *= (0.5 + 2 * Math.min(1, rim)) * (1 + 2.5 * smooth(8, 30, slope)) * (1 - 0.4 * Math.min(1, plain));
    if (this.coverRocks !== 1 && material !== 'rock') A *= this.coverRocks + (1 - this.coverRocks) * smooth(8, 30, slope);
    // Levelled round a site: cleared (the apron itself is kept empty rock by rock).
    for (const site of this.sites) {
      const d = rangeBearing(site.lat, site.lon, lat, lon, this.R).range;
      // Cleared round the base's works, as far as its rovers go; the levelled ground beyond is natural ground, rocks and all.
      const a = site.level.apron ?? 0;
      if (d < a + 2000) A *= 0.3 + 0.7 * smooth(a + 300, a + 2000, d);
    }
    return { material, density: A, rim, slope, plain };
  }

  /** Are a cell's rocks of size class c made already? */
  made(key: number, c: number): boolean {
    return !!this.cells.get(key)?.classes[c];
  }

  /** Rocks of size class c in a cell (made on first use). */
  rocks(key: number, c: number): Rock[] {
    const cell = this.cell(key);
    let list = cell.classes[c];
    if (list) return list;
    list = [];
    const J = Math.floor(key / (65536 * 64)), I = key - J * 65536 * 64;
    const G = this.groupOf(J);
    const latC = cell.lat;
    const area = ROWS * this.dlat * D * this.R * G * this.dlat * D * this.R * Math.cos(latC * D);
    const lo = ROCK_MIN * 2 ** c, hi = Math.min(ROCK_MAX, lo * 2);
    const share = Math.pow(lo / ROCK_MIN, -ALPHA) - Math.pow(hi / ROCK_MIN, -ALPHA);
    const lambda = cell.context.density * area * share;
    let h = hash4(I, J, c + 1, this.seed);
    const rnd = () => ((h = remix(h + 0x9e3779b9)) / 4294967296);
    const n = Math.min(2048, poisson(lambda, rnd)); // (ids: 2048 a class a cell)
    const tail = 1 - Math.pow(hi / lo, -ALPHA);
    for (let k = 0; k < n; k++) {
      const fx = rnd(), fy = rnd();
      const lat = -90 + (J * ROWS + fy * ROWS) * this.dlat;
      const lon = -180 + (I * G + fx * G) * this.dlat;
      const size = lo * Math.pow(1 - rnd() * tail, -1 / ALPHA);
      const rock: Rock = {
        id: key * 16384 + c * 2048 + k, lat, lon, size,
        flat: 0.45 + 0.4 * rnd(), shape: Math.floor(rnd() * ROCK_SHAPES), yaw: rnd() * 2 * Math.PI,
        shade: 0.7 + 0.55 * rnd(), sink: 0.25 + 0.15 * rnd(), ground: NaN,
      };
      if (this.cleared(lat, lon, size)) continue;
      list.push(rock);
    }
    cell.classes[c] = list;
    return list;
  }

  /** Inside a site's apron (and its margin), on or by a pad, or among its works (the mass driver reaches past the apron): no rocks. */
  private cleared(lat: number, lon: number, size: number): boolean {
    // A heritage site's finely drawn ground (sim/heritage): its craters are not in the lattice the rocks sit on.
    if (inHeritageDisc(this.def.id, lat, lon, 10 + size)) return true;
    for (const s of this.sites) {
      const { range, bearing } = rangeBearing(s.lat, s.lon, lat, lon, this.R);
      if (range < s.level.apron + SITE_CLEAR + size) return true;
      if (range > 3000) continue;
      const e = range * Math.sin(bearing * D), n = range * Math.cos(bearing * D), m = 30 + size;
      for (const p of s.pads) if (Math.hypot(e - p.east, n - p.north) < p.radius + SITE_CLEAR + size) return true;
      for (const b of BASE_KEEPOUT) if (e > b[0] - m && e < b[2] + m && n > b[1] - m && n < b[3] + m) return true;
    }
    return false;
  }

  /** Every rock within `radius` m of (lat, lon), of at least `minSize` m, nearest first, each with its range. */
  near(lat: number, lon: number, radius: number, minSize = ROCK_MIN): Rock[] {
    const out: Rock[] = [];
    for (const key of this.cellsNear(lat, lon, radius)) {
      for (let c = 0; c < ROCK_CLASSES; c++) {
        if (ROCK_MIN * 2 ** (c + 1) <= minSize) continue;
        for (const r of this.rocks(key, c)) {
          if (r.size < minSize) continue;
          const range = rangeBearing(lat, lon, r.lat, r.lon, this.R).range;
          if (range <= radius) out.push({ ...r, range, ground: this.ground(r.lat, r.lon) });
        }
      }
    }
    return out.sort((a, b) => a.range! - b.range!);
  }
}

/** Poisson count with mean lambda (Knuth for small means, a rounded normal for large). */
function poisson(lambda: number, rnd: () => number): number {
  if (lambda <= 0) return 0;
  if (lambda > 40) {
    const u = Math.max(1e-12, rnd()), v = rnd();
    return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)));
  }
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do {
    k++;
    p *= rnd();
  } while (p > L);
  return k - 1;
}

const fields = new Map<string, RockField>();
/** The rock field of a body with these sites (memoised per body and site list). */
export function rockField(def: BodyDef, sites: readonly SurfaceSite[] = []): RockField {
  const key = `${def.id}|${sites.filter((s) => s.body === def.id).map((s) => s.id).join(',')}|${def.radius}`;
  let f = fields.get(key);
  // A new world for the body (the Moon's height map attached since: worldground.ts attachHeightMap) makes a new field.
  if (!f || f.world !== worldOf(def)) fields.set(key, (f = new RockField(def, sites)));
  return f;
}

/**
 * The rocks within `radius` m of (lat, lon) on a body, nearest first, each
 * with its size, place and the physics' ground under it. For making big ones
 * a landing hazard (HAZARD_SIZE): pure, and the same rocks render/rockfield.ts
 * draws.
 */
export function rocksNear(def: BodyDef, sites: readonly SurfaceSite[], lat: number, lon: number, radius: number, minSize = ROCK_MIN): Rock[] {
  return rockField(def, sites).near(lat, lon, radius, minSize);
}
