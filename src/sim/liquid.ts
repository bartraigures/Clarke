// Seas and lakes as world data: which liquid can stand open on a world, and
// where it stands. Pure and DOM-free, like worldground.ts, which uses it.
//
// GENERIC: no world is a special case. A world's liquid is the one that is
// liquid at its surface temperature under a thick air (liquidFor): water on
// a temperate world, methane and ethane on a 90 K one. Where the liquid lies
// comes from what the game has of the world:
//   * a unit map (UnitMap: a geomorphological map of the world with its seas
//     and lakes and their levels, built from published data; Titan's by
//     tools/titan/build.mjs from Lopes et al. 2020 and Corlies et al. 2017),
//     installed for the bodies listed in UNIT_MAP_BODIES;
//   * otherwise, for a generated world, its own height field: worldground.ts
//     World.sea, where the painted field is under its sea level (the hook for
//     exoplanets; their liquid is liquidFor their temperature too).
// Where there is liquid the physics' ground is the flat liquid surface (its
// level), touchdown there is lost (worldground.ts judgeTouchdown), the landing
// autopilot will not aim at it (main.ts seaRefusal), and the ground's material
// reads 'sea'.
//
// Units: metres; latitude and longitude in degrees, east positive.

/** The liquids a world's seas can be. */
export type LiquidKind = 'water' | 'hydrocarbon';

export interface Liquid {
  kind: LiquidKind;
  /** What it is, for the HUD. */
  name: string;
  /** Linear rgb of the open liquid seen from close by: very dark (it reflects; little comes back from inside). */
  colour: [number, number, number];
  /** Roughness of its surface (render/grounddetail.ts; the globe's sea glint, main.ts). */
  roughness: number;
  /** Refractive index (visible light): how much of the sky its surface mirrors (Fresnel). */
  ior: number;
}

/** Reflectance of a liquid's surface looking straight down (Fresnel, unpolarised): ((n - 1) / (n + 1))^2. */
export const normalReflectance = (l: Liquid): number => ((l.ior - 1) / (l.ior + 1)) ** 2;

export const LIQUIDS: Record<LiquidKind, Liquid> = {
  // Deep water: absorbs red first, so what little comes back is blue-green.
  water: { kind: 'water', name: 'water', colour: [0.006, 0.018, 0.03], roughness: 0.12, ior: 1.333 },
  // Liquid methane and ethane (Titan's seas): clear, nearly colourless; seen from above, black but for
  // the sky's reflection. Cassini's radar and its sun glints off Kraken Mare showed it glassy (waves under 1 cm).
  hydrocarbon: { kind: 'hydrocarbon', name: 'liquid methane and ethane', colour: [0.012, 0.01, 0.008], roughness: 0.06, ior: 1.3 }, // methane 1.27, ethane 1.36 (liquid, near their boiling points)
};

/**
 * The liquid that can stand open on a world's surface at this mean surface
 * temperature (K), given an air thick enough to hold it there; null for none.
 * Water between its freezing and boiling points (high pressure lets it go
 * hotter); methane and ethane between ~85 K (ethane-methane mixtures freeze
 * below Titan's 90-94 K only near 72-85 K) and ~190 K (methane's critical
 * point; ethane's 305 K is near water's range, and water wins there).
 */
export function liquidFor(temp: number): LiquidKind | null {
  if (temp >= 255 && temp <= 400) return 'water';
  if (temp >= 85 && temp <= 190) return 'hydrocarbon';
  return null;
}

/**
 * Bodies with a unit map installed (public/data/<id>_units.json + .bin, read
 * by main.ts with the height map; for tests, testmaps.ts installedUnitMap).
 * Each such body is a height-map body too (surface.ts HEIGHT_MAP_TERRAIN): the
 * height map holds its seas flat at their levels.
 */
export const UNIT_MAP_BODIES: ReadonlySet<string> = new Set(['titan']);

/**
 * A world's geomorphological units and its liquid, one byte a cell, in the
 * height maps' layout (row 0 at the north pole, column 0 at longitude -180,
 * east positive, cell (x, y) the middle of its texel). Codes under liquidCode
 * index `units` (land: 'plains', 'dunes', 'mountains', 'labyrinth', 'craters',
 * 'basin' (a dry lake bed), 'unmapped'); codes from liquidCode up are liquid
 * whose surface stands at levelBase + (code - liquidCode) * levelStep metres
 * over the mean radius.
 */
export interface UnitMap {
  width: number;
  height: number;
  data: Uint8Array;
  units: readonly string[];
  liquidCode: number;
  levelBase: number;
  levelStep: number;
  /**
   * The shore field, if installed: at each cell the distance to the nearest
   * coast of open liquid, `shoreStep` m a step, negative on the liquid,
   * clamped at +-127 steps. Interpolated, it puts the shore where the source
   * map's polygons have it, smoothly (the cells alone give a staircase a cell
   * across). Without it the shore is the cells' bilinear half-wet line.
   */
  shore?: Int8Array;
  shoreStep?: number;
}

/**
 * The width over which `wet` goes from 1 to 0 across a shore, m (0.5 at the
 * shore itself): the beach the physics' ground eases its roughness over.
 */
export const SHORE_BAND = 1000;

/**
 * How the terrain patch's vertices carry the shore to the shader
 * (worldground.ts latticePatch, render/grounddetail.ts): within `reach` m of a
 * shore the `ground` attribute's w is base + distance / 1000 (distance signed,
 * negative on the liquid, clamped to +-reach), so it interpolates smoothly over
 * the triangles and the drawn shore is where it is 0; elsewhere w is as before
 * (0..1, or over 1.5 on a site's own ground).
 */
export const SHORE_W = { base: -10, reach: 3000 } as const;

/** What the unit map says at a point. */
export interface UnitSample {
  /** The land unit of the nearest land cell ('unmapped' if none of the four is land). */
  unit: string;
  /** How much of the point is liquid, 0..1: 0.5 at the shore, 1 SHORE_BAND / 2 out on the liquid, 0 as far inland. */
  wet: number;
  /** Signed distance to the shore, m (negative on the liquid), as far as the shore field reaches (5 km); from `wet` without one. */
  shore: number;
  /** The liquid's level there (m over the mean radius), from the wettest of the four cells; NaN if none is liquid. */
  level: number;
}

/** Read a unit map at (lat, lon). `out` is filled and returned (no garbage in the physics' inner loops). */
export function unitAt(map: UnitMap, lat: number, lon: number, out: UnitSample = { unit: 'unmapped', wet: 0, shore: Infinity, level: NaN }): UnitSample {
  const W = map.width, H = map.height, d = map.data, L = map.liquidCode;
  const X = ((((lon + 180) / 360) % 1) + 1) % 1 * W - 0.5;
  const Y = Math.max(0, Math.min(H - 1, ((90 - lat) / 180) * H - 0.5));
  const x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0;
  const xa = (x0 + W) % W, xb = (x0 + 1) % W, ya = y0 * W, yb = Math.min(H - 1, y0 + 1) * W;
  const c = [d[ya + xa], d[ya + xb], d[yb + xa], d[yb + xb]];
  const w = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
  let wet = 0, bestWet = -1, bestLand = -1, level = NaN, unit = 'unmapped';
  for (let k = 0; k < 4; k++) {
    if (c[k] >= L) {
      wet += w[k];
      if (w[k] > bestWet) { bestWet = w[k]; level = map.levelBase + (c[k] - L) * map.levelStep; }
    } else if (w[k] > bestLand) { bestLand = w[k]; unit = map.units[c[k]] ?? 'unmapped'; }
  }
  let shore = wet <= 0 ? Infinity : wet >= 1 ? -Infinity : (0.5 - wet) * SHORE_BAND;
  const sf = map.shore;
  if (sf) {
    const st = map.shoreStep ?? 40;
    shore = st * ((sf[ya + xa] * (1 - fx) + sf[ya + xb] * fx) * (1 - fy) + (sf[yb + xa] * (1 - fx) + sf[yb + xb] * fx) * fy);
    wet = Math.max(0, Math.min(1, 0.5 - shore / SHORE_BAND));
    // The level, where the four cells hold no liquid but the shore field reaches over them: the nearest liquid cell round about.
    if (wet > 0 && !(level === level)) {
      let best = Infinity;
      for (let dy = -1; dy <= 2; dy++) for (let dx = -1; dx <= 2; dx++) {
        const yy = Math.max(0, Math.min(H - 1, y0 + dy)), code = d[yy * W + (((x0 + dx) % W) + W) % W];
        const dd = (dx - fx) * (dx - fx) + (dy - fy) * (dy - fy);
        if (code >= L && dd < best) { best = dd; level = map.levelBase + (code - L) * map.levelStep; }
      }
      if (!(level === level)) { wet = 0; shore = Math.max(shore, SHORE_BAND / 2); }
    }
  }
  out.unit = unit;
  out.wet = wet;
  out.shore = shore;
  out.level = level;
  return out;
}

/** Is a point liquid by the unit map (wet over half: the same shore the physics' ground has)? */
export const liquidHere = (map: UnitMap, lat: number, lon: number): boolean => unitAt(map, lat, lon).wet >= 0.5;

/** Decode a unit map as installed: its JSON, its cells and its shore field (<name>_shore.bin, int8), both already inflated. */
export function unitMapOf(
  info: { width: number; height: number; units: string[]; liquidCode: number; levelBase: number; levelStep: number; shoreStep?: number },
  cells: Uint8Array, shore?: Int8Array,
): UnitMap {
  if (cells.length !== info.width * info.height) throw new Error(`unit map: ${cells.length} cells, expected ${info.width * info.height}`);
  if (shore && shore.length !== cells.length) throw new Error(`shore field: ${shore.length} cells, expected ${cells.length}`);
  return {
    width: info.width, height: info.height, data: cells, units: info.units, liquidCode: info.liquidCode, levelBase: info.levelBase, levelStep: info.levelStep,
    shore, shoreStep: shore ? info.shoreStep ?? 40 : undefined,
  };
}
