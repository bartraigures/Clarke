// What covers the ground of a world with air, seen from beside the ship: how
// much of it is vegetation, dry grass, bare soil, rock outcrop or snow, in
// patches from kilometres down to a few centimetres. Pure and DOM-free: the
// shader (render/groundcover.ts) does the same sums per pixel, the bushes
// (render/scrub.ts) and the rock field (sim/rockfield.ts) ask it where
// vegetation stands, and the tests judge it here.
//
// GENERIC: every world's cover comes from what the game knows of it (its
// ground type, mean temperature and air class: worldground.ts), never from
// its name. Earth is one data point: a temperate world at 288 K under thick
// air. Worlds without thick air (the Moon, Mars, Ceres, ...) have no cover:
// their ground is drawn exactly as before.
//
// COLOUR: the globe's map (photo or painting) still drives the hue: its local
// colour, with its own variation brought out (local contrast against a
// blurred copy), is split into brightness and chroma; the chroma is mixed half
// (40 to 80%) to the cover's palette (dark olive, dry yellow-brown, soil brown, rock
// grey: per world kind), the brightness is varied by the cover and by noise
// at four scales, and the result's saturation is capped (land seen from the
// ground is far less saturated than a map seen from orbit lifted to a floor).
//
// NOISE: value noise (the hash of grounddetail.ts) at
//   1.6 km and 330 m on the globe's own uv (continuous over the whole world,
//     wrapping at the date line; no tile to repeat),
//   32 m and 4 m on the detail coordinates (finer grain is the detail textures') (metres, taken modulo
//     DETAIL_PERIOD: the lattices are periodic in it, so the patch's
//     rebuilds never move them),
// the fine ones fading as the pixel's footprint grows past them (no shimmer).
//
// Units: metres, kelvin; colours linear rgb.
import type { BodyDef } from './sol';
import { airClassOf, worldOf } from './worldground';
import { liquidFor } from './liquid';

export type CoverKind = 'vegetated' | 'tundra' | 'arid' | 'frozen' | 'barren';

/** Linear-rgb multipliers about grey; their luminance is the brightness they give. */
export type Tint = [number, number, number];

export interface GroundCover {
  kind: CoverKind;
  /** How much of the ground the cover (A/B) takes where the photo is neutral, 0..1. */
  cover: number;
  /** Share of the cover that is the second kind (dry grass; pale sand; old snow), 0..1. */
  dry: number;
  /** How far the photo's greenness raises the cover (vegetated kinds), 0..1. */
  green: number;
  /** Palette: cover, its dry kind, bare ground, rock. */
  tints: { lush: Tint; dry: Tint; soil: Tint; rock: Tint };
  /** Saturation cap (HSV saturation of the linear colour: (max - min) / max). */
  sat: number;
  /** Gain on the map's own local variation (1: as it is). */
  contrast: number;
  /** Strength of the brightness noise. */
  vary: number;
  /** Mean temperature (K), for the snow line. */
  temp: number;
  /** Bushes per m^2 where the cover is full (render/scrub.ts), 0: none. */
  bushes: number;
  /** Rock density factor on covered ground (sim/rockfield.ts): fewer stones under vegetation. */
  rocks: number;
}

/** Saturation caps: vegetated ground seen from beside it, and the other kinds. HSV saturation of LINEAR rgb (0.6 linear is about 0.34 in sRGB). */
export const SAT_VEGETATED = 0.6;
export const SAT_OTHER = 0.5;
/** Share of the hue taken from the palette (the rest is the map's own): on the lush cover, and on dry or bare ground. */
export const PALETTE_LUSH = 0.4, PALETTE_BARE = 0.8;
/** Noise scales, m: two on the globe's uv, three on the detail coordinates. */
export const COVER_SCALES = { large: 1600, mid: 330, clump: 32, fine: 4 } as const;
/**
 * On a base's apron (the `ground` attribute's z: 1 within it, easing out over
 * 300 m) the ground is graded, not stripped: the apron is 1.5 km across and
 * the works take only its middle (the base model covers them). Vegetation is
 * thinned by this share there and drier (mown, trodden); no rock outcrops.
 */
export const APRON_THIN = 0.3, APRON_DRY = 0.25;
/** Snow: the world's sea-level rule (worldground.ts: T + 42 - 52 |sin lat|^1.5 < 253 K) and a lapse rate, K/m. */
export const SNOW_LAPSE = 0.0065;

const lumOf = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * A world's ground cover, from its type, temperature and air; null without
 * thick air (airless and thin-air worlds keep their ground as it was).
 */
const COVERS = new WeakMap<BodyDef, { world: object | null; cover: GroundCover | null }>();
export function groundCover(def: BodyDef): GroundCover | null {
  const w = worldOf(def);
  const hit = COVERS.get(def);
  if (hit && hit.world === w) return hit.cover;
  const cover = makeCover(def);
  COVERS.set(def, { world: w, cover });
  return cover;
}
function makeCover(def: BodyDef): GroundCover | null {
  if (airClassOf(def) !== 'thick') return null;
  const w = worldOf(def);
  if (!w) return null;
  const T = w.temp ?? 250;
  const base = { sat: SAT_OTHER, contrast: 1.6, vary: 1, temp: T, bushes: 0, rocks: 1, green: 0 };
  switch (w.type) {
    case 'temperate': case 'ocean': {
      if (T >= 255 && T <= 330) {
        // Liquid water and air: plants. Lusher near 290 K, drier towards the hot end.
        const lush = Math.max(0, 1 - Math.abs(T - 292) / 40);
        return {
          ...base, kind: 'vegetated', cover: Math.min(0.9, 0.5 + 0.4 * lush), dry: Math.min(0.85, Math.max(0.1, 0.22 + (T - 292) / 40)), green: 0.5,
          sat: SAT_VEGETATED, bushes: 0.015 * (0.4 + 0.6 * lush), rocks: 0.35,
          tints: { lush: [0.62, 0.86, 0.42], dry: [1.32, 1.12, 0.6], soil: [1.2, 0.93, 0.7], rock: [1.12, 1.08, 1.02] },
        };
      }
      // Cold wet worlds: tundra (mosses, frost, stones); hot ones: scorched and bare.
      if (T < 255) return {
        ...base, kind: 'tundra', cover: 0.35, dry: 0.5, green: 0.4, bushes: 0.004, rocks: 0.7,
        tints: { lush: [0.85, 0.92, 0.7], dry: [1.12, 1.04, 0.86], soil: [0.95, 0.88, 0.8], rock: [1.05, 1.05, 1.08] },
      };
      return {
        ...base, kind: 'barren', cover: 0.3, dry: 0.6,
        tints: { lush: [1.05, 0.95, 0.8], dry: [1.2, 1.05, 0.8], soil: [1.1, 0.9, 0.75], rock: [0.9, 0.88, 0.86] },
      };
    }
    case 'desert':
      // Sand sheets and dunes (pale, wind-sorted), darker gravel and desert pavement, rock outcrops.
      return {
        ...base, kind: 'arid', cover: 0.55, dry: 0.4, contrast: 1.4,
        tints: { lush: [1.08, 1.0, 0.9], dry: [1.22, 1.08, 0.88], soil: [0.85, 0.8, 0.76], rock: [0.78, 0.76, 0.75] },
      };
    case 'ice':
      // Cold enough for methane and ethane to rain and pool (sim/liquid.ts liquidFor: Titan's 94 K): no water snow
      // falls; the air's organic haze settles as dark sediment, worked by wind into sand sheets and dunes, over icy
      // bedrock (the rock tint) that shows pale where it stands out.
      if (liquidFor(T) === 'hydrocarbon') return {
        ...base, kind: 'arid', cover: 0.6, dry: 0.45, contrast: 1.3, vary: 0.8,
        tints: { lush: [1.02, 0.96, 0.88], dry: [1.1, 1.0, 0.86], soil: [0.82, 0.78, 0.74], rock: [1.08, 1.08, 1.1] },
      };
      // Snow fields, older glazed or dirty snow, wind-scoured ice, dark rock showing through.
      return {
        ...base, kind: 'frozen', cover: 0.65, dry: 0.4, contrast: 1.3, vary: 0.7,
        tints: { lush: [1.06, 1.06, 1.08], dry: [0.95, 0.95, 0.95], soil: [0.86, 0.9, 0.98], rock: [0.6, 0.6, 0.62] },
      };
    default:
      return {
        ...base, kind: 'barren', cover: 0.3, dry: 0.5,
        tints: { lush: [1.05, 1.0, 0.92], dry: [1.12, 1.04, 0.9], soil: [0.95, 0.9, 0.85], rock: [0.85, 0.85, 0.86] },
      };
  }
}

// =====================================================================
// Noise (as the shader: the hash of grounddetail.ts, lattices wrapped)
// =====================================================================

const fract = (x: number) => x - Math.floor(x);
/** Hash without sine (grounddetail.ts hash2, as the shader). */
export function hash2(x: number, y: number): number {
  let a = fract(x * 0.1031), b = fract(y * 0.1031), c = fract(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fract((a + b) * c);
}
const smoothJs = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const modP = (i: number, P: number) => i - P * Math.floor(i / P);
/** Lattice indices are folded into 0..HASH_FOLD - 1 before hashing (exact in float32; the noise repeats only every 289 cells: 460 km for the largest). */
export const HASH_FOLD = 289;
/** Value noise 0..1 on a lattice wrapped every (Px, Py) cells (as the shader's coverNoise). */
export function wrappedNoise(x: number, y: number, Px: number, Py: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  // Wrapped, then folded into HASH_FOLD so the hash's float32 sums stay exact on the GPU (it repeats every HASH_FOLD cells).
  const w = (i: number, P: number) => modP(modP(i, P), HASH_FOLD);
  const x0 = w(ix, Px), x1 = w(ix + 1, Px), y0 = w(iy, Py), y1 = w(iy + 1, Py);
  const a = hash2(x0, y0), b = hash2(x1, y0), c = hash2(x0, y1), d = hash2(x1, y1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

/** Cells round the world (u) and pole to pole (v) for a noise of cell `scale` m on a body of radius R (u's a whole number: it wraps). */
export function uvCells(R: number, scale: number): [number, number] {
  const n = Math.max(1, Math.round((2 * Math.PI * R) / scale));
  return [n, Math.max(1, Math.round(n / 2))];
}
/** Cells of a noise of cell `scale` in the detail period (a whole number: it wraps with the detail coordinates). */
export const detailCells = (scale: number, period: number) => Math.max(1, Math.round(period / scale));

/** How much of a noise of cell `scale` m is left at a pixel footprint `fp` m (it fades from scale / 16 to scale / 4). */
export const coverFade = (scale: number, fp: number) => 1 - smoothJs(scale / 16, scale / 4, fp);

/** The four noises at a point: globe uv (u, v; u may run past 1), detail coordinates (m), footprint (m). */
export interface CoverNoise { large: number; mid: number; clump: number; fine: number }
export function coverNoise(R: number, u: number, v: number, dx: number, dy: number, fp: number, period: number): CoverNoise {
  const [lu, lv] = uvCells(R, COVER_SCALES.large), [mu, mv] = uvCells(R, COVER_SCALES.mid);
  const at = (s: number, off: number) => {
    const P = detailCells(s, period), k = P / period;
    return wrappedNoise(dx * k + off, dy * k + off * 0.37, P, P);
  };
  // The fine ones fade to their mean (0.5) as the footprint grows.
  const f = (s: number, n: number) => 0.5 + (n - 0.5) * coverFade(s, fp);
  return {
    large: wrappedNoise(u * lu, v * lv, lu, lv),
    mid: wrappedNoise(u * mu + 17, v * mv + 5, mu, mv),
    clump: f(COVER_SCALES.clump, at(COVER_SCALES.clump, 0)),
    fine: f(COVER_SCALES.fine, at(COVER_SCALES.fine, 31)),
  };
}

// =====================================================================
// The cover and its colour (as the shader)
// =====================================================================

/** How much of the ground at a place is covered (vegetation, sand sheet, snow field), 0..1: the photo's say, noise, slope. */
export function coverShare(c: GroundCover, greenness: number, n: Pick<CoverNoise, 'large' | 'mid' | 'clump'>, steep: number): number {
  const raw = c.cover * (1 + c.green * (greenness - 0.5)) + 1.1 * (n.large - 0.5) + 0.8 * (n.mid - 0.5) + 0.55 * (n.clump - 0.5) - 1.3 * steep;
  return smoothJs(0.3, 0.7, raw);
}

/** The photo's greenness: green over the larger of red and blue, against brightness, 0..1. */
export const greennessOf = (col: readonly number[]) => Math.max(0, Math.min(1, ((col[1] - Math.max(col[0], col[2])) / Math.max(lumOf(col), 1e-4)) * 2));

/** Cap the HSV saturation of a linear colour at `s`, keeping its luminance (pulled towards its own grey). */
export function capSaturation(col: readonly number[], s: number): [number, number, number] {
  const L = lumOf(col), mx = Math.max(col[0], col[1], col[2]), mn = Math.min(col[0], col[1], col[2]);
  const k = Math.min(1, (s * L) / Math.max(mx - mn - s * (mx - L), 1e-6));
  return [L + (col[0] - L) * k, L + (col[1] - L) * k, L + (col[2] - L) * k];
}
export const saturationOf = (col: readonly number[]) => {
  const mx = Math.max(col[0], col[1], col[2]), mn = Math.min(col[0], col[1], col[2]);
  return mx > 1e-6 ? (mx - mn) / mx : 0;
};

/** Snow share at a height (m over the mean radius) and latitude (deg), with the mid noise (patchy near the line). */
export function snowShare(c: GroundCover, alt: number, lat: number, mid: number): number {
  const y = Math.abs(Math.sin((lat * Math.PI) / 180));
  const line = (c.temp + 42 - 52 * y ** 1.5 - 253) / SNOW_LAPSE;
  return smoothJs(-150, 150, alt - line + 500 * (mid - 0.5));
}

/** The snow line's height over the mean radius at a latitude, m (negative: snow down to the sea). For main.ts's uniform. */
export const snowLine = (c: GroundCover, lat: number) => (c.temp + 42 - 52 * Math.abs(Math.sin((lat * Math.PI) / 180)) ** 1.5 - 253) / SNOW_LAPSE;

/**
 * The ground's colour (linear rgb) from the map's colour `m`, its blurred
 * colour `mb` (local mean), the noises, steepness (0..1), snow share (0..1),
 * a base's apron (0..1): what the shader computes (before the detail's albedo and the light).
 */
export function coverColour(c: GroundCover, m: readonly number[], mb: readonly number[], n: CoverNoise, steep: number, snow: number, apron = 0): [number, number, number] {
  // The photo's own variation, brought out.
  const p = [0, 1, 2].map((i) => Math.max(0, mb[i] + (m[i] - mb[i]) * c.contrast));
  const L = lumOf(p);
  const hue = capSaturation(p.map((x) => x / Math.max(L, 1e-4)), c.sat);
  const cov = coverShare(c, greennessOf(p), n, steep) * (1 - APRON_THIN * apron);
  const dryW = Math.max(0, Math.min(1, c.dry + 1.2 * (n.mid - 0.5) + 0.9 * (n.clump - 0.5) - 0.6 * (n.large - 0.5) + APRON_DRY * apron));
  const rockW = Math.max(0, Math.min(1, 2.5 * (steep - 0.35) + 3 * (n.large - 0.72) + 2 * (n.mid - 0.75))) * (1 - apron);
  const t = c.tints;
  const mixT = (a: readonly number[], b: readonly number[], k: number): Tint => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * k) as Tint;
  const coverT = mixT(t.lush, t.dry, dryW), bareT = mixT(t.soil, t.rock, rockW);
  const tint = mixT(bareT, coverT, cov);
  const tl = lumOf(tint);
  const vary = 1 + c.vary * (0.22 * (n.clump - 0.5) + 0.4 * (n.fine - 0.5) + 0.12 * (n.mid - 0.5));
  const share = PALETTE_BARE + (PALETTE_LUSH - PALETTE_BARE) * cov * (1 - dryW);
  const out = [0, 1, 2].map((i) => L * tl * vary * (hue[i] * (1 - share) + (tint[i] / Math.max(tl, 1e-4)) * share));
  const snowC = [0.8, 0.83, 0.88].map((x) => x * (0.92 + 0.16 * n.clump));
  const mixed = out.map((x, i) => x + (snowC[i] - x) * snow);
  return capSaturation(mixed, c.sat);
}

/** Bushes per m^2 at a place (render/scrub.ts): where the cover is vegetation, thinning to none on bare ground. */
export function bushDensity(c: GroundCover, n: Pick<CoverNoise, 'large' | 'mid' | 'clump'>, steep: number): number {
  if (c.bushes <= 0) return 0;
  // Without the photo (the CPU does not read it), a neutral greenness.
  const cov = coverShare(c, 0.5, n, steep);
  return c.bushes * cov * cov;
}
