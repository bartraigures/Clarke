// Close-range ground detail for the terrain patch (render/worldrelief.ts):
// what the ground looks like from the last minutes of a landing down to a
// camera a few metres over it, on every landable body, in the globe's own
// colours.
//
// COLOUR MATCHING
//   The patch's colour is the globe's own map at the patch's uv (the same
//   texel the globe shows there; painted or photographed), times the globe's
//   tint. The detail only MODULATES it: albedo variation of zero mean (a
//   factor 1 + a x, x averaging nothing over any tile) and a normal map; so
//   from far off, and averaged over any patch of ground, the colour is the
//   globe's.
//
// THE DETAIL
//   Fields made once on the CPU in time slices (detailFieldsJob, seeded,
//   deterministic), three 512 x 512 RGBA, tileable:
//     tex0  slopes of a crater field (bowls and rims, sizes to the power law,
//           most degraded, a few fresh) | slopes of pebbles and fine grit
//     tex1  slopes of ripples (wind ripples and dunes, asymmetric) | slopes of
//           cracks (two scales of polygonal fractures)
//     tex2  slopes of ropy flow folds (pahoehoe lobes) | albedo variation
//           (zero mean; fresh craters' bright halos) | the crater field's
//           height, for shadows
//   For a body they are premixed by its two ground families (premix) into
//   two half-float textures with mip chains (5.3 MB), so a layer is ONE fetch:
//   slope east, slope north, albedo, crater height. (groundMaterial.step.)
//   Slopes, not heights, are stored (dh/dx, each field scaled to unit RMS),
//   so the hardware's mip filtering averages them correctly and the normal
//   needs one fetch. They are sampled in four layers, tiles of 2048 m, 256 m,
//   32 m and 4 m (texels of 4 m, 0.5 m, 6 cm and 8 mm), each turned or
//   mirrored differently so no two line up. Layers whose footprint fade is
//   nil are skipped by real branches, and the work per pixel is set by a
//   quality level (QUALITY, FETCHES; medium the default). Each layer is two copies of its
//   tile at different offsets, chosen and blended by a slow index (stochastic
//   tiling), so no tile is seen to repeat; and each fades out as the pixel's
//   footprint on the ground grows past a few of its texels (screen-space
//   derivatives), so nothing shimmers at grazing views and the horizon is
//   the plain globe colour. The textures are made at their final size,
//   format, filtering and mip count before the shader is compiled (a 1 x 1
//   nearest-filtered stand-in made three compile unfiltered texel loads).
//   The look is tuned for a low sun: the layers' slopes add to an RMS of
//   about 0.1 and are eased below SLOPE_SOFT; cast shadows are soft and take
//   at most SHADOW_MAX of the light; FILL puts back some of what the detail
//   darkens (light scattered from the sunlit ground about); the albedo varies
//   by about 10%. cpuDetail is the same on the CPU, and the tests judge it:
//   flat ground at a 19 deg sun has the globe's mean brightness, its darkest
//   1% over 0.5 of it, no visible repetition at the tile.
//   What the ground is made of picks the mix (GROUND_FAMILIES): regolith
//   (craters, grit), bare rock (blocky grit, cracks; on slopes over ~20 deg),
//   ice (smooth, fractures, bluish where it faces from the sun), basalt
//   (ropy folds), dust (ripples), snow (soft drifts), soil. A body has a
//   first and second family (groundStyle), mixed per vertex by the patch's
//   `ground` attribute; on a base's apron the coarse layers are laid flat
//   and the fine grain kept (graded, compacted ground).
//   The material is fully matte (no specular glint at grazing views), as the
//   landable globes are.
//   Over the map, before the detail: the globe's tiles where it shows them,
//   and the broad tone (render/groundtone.ts: patchy brightness at 6 km, 1.8
//   km and 550 m on the body-fixed point), worked out exactly as the globe's
//   own material does, so the two agree where they meet. The detail's albedo
//   is DETAIL_ALBEDO times cpuDetail's.
//
// THE RIM
//   From RIM[0] to RIM[1] of the mask radius the patch hands over to the
//   globe's look: its normals to the globe's (the sphere's turned by the
//   globe's normal map), a ground cover to the plain lifted map, the detail
//   out; terrain shadows fade over the same band (terrainshadow.ts fadeOut).
//   So the circle where globe and patch meet has the same colour, sharpness
//   and lighting on both sides.
//
// ANCHORING (no swimming, no popping)
//   The detail coordinates are metres east and north in a tangent frame at a
//   fixed point of the body (detailAnchor: points on a 40 km grid, kept until
//   the ship is 32 km from the one in use), made per vertex on the CPU in
//   float64 from the body-fixed position (worldground.ts PatchData.detail),
//   less a whole number of 4096 m periods: every tile divides 4096 m, so two
//   patches built round different centres give a point the same detail, and
//   the numbers stay small enough for float32 (2 mm at 20 km). No lat/long
//   in them: nothing happens at the 180 deg seam or near the poles.
//
// Units: metres.
import * as THREE from 'three/webgpu';
import {
  Fn, If, attribute, cross, dFdx, dFdy, dot, float, floor, fract, length, max, mix, normalize, normalLocal, normalWorld, positionLocal, saturate, select, sin, smoothstep,
  texture, transformNormalToView, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { BodyDef } from '../sim/sol';
import { rangeBearing } from '../sim/surface';
import { airClassOf, craterSurvival, worldOf, type Material } from '../sim/worldground';
import { SHORE_W, normalReflectance, type Liquid } from '../sim/liquid';
import { rng } from '../sim/paintcore';
import { groundCover, snowLine, type GroundCover } from '../sim/groundcover';
import { coverColourNode, coverUniforms, hazedGround, hazeNodes, seaSkyNode } from './groundcover';
import { BOUNCE_MAX, BOUNCE_MIN, BOUNCE_VIEW, LAMBERT, PHOTOMETRY } from './lightmath';
import { photometryUniforms, regolithLighting } from './regolith';
import { LIFT_LEVEL, TONE, liftNode, macroNode, patchFrame, toneColour } from './groundtone';
import type { TiledMap } from './planettiles';

/** Texels a side of each detail texture. */
export const DETAIL_SIZE = 512;
/** Every layer's tile divides this, m: detail coordinates are taken modulo it. */
export const DETAIL_PERIOD = 4096;
/** Spacing of the detail frames' anchors, m. */
export const ANCHOR_GRID = 40e3;

/**
 * The layers: tile size T (m); turned (swap axes) and mirrored so no two line
 * up; a fixed offset (tiles); `amp` the RMS slope (m/m) the layer adds at a
 * family weight of 1; `alb` its share of the albedo variation; `shadow`
 * whether the crater field casts shadows in it. Each layer fades out as the
 * pixel's footprint on the ground grows from T/128 to T/24 (see footprintFade).
 */
export const DETAIL_LAYERS = [
  { T: 2048, swap: false, fx: 1, fy: 1, ox: 0.13, oy: 0.71, amp: 0.035, alb: 0.5, shadow: false },
  { T: 256, swap: true, fx: 1, fy: -1, ox: 0.37, oy: 0.19, amp: 0.05, alb: 0.4, shadow: true },
  { T: 32, swap: false, fx: -1, fy: 1, ox: 0.61, oy: 0.43, amp: 0.06, alb: 0.35, shadow: true },
  { T: 4, swap: true, fx: -1, fy: -1, ox: 0.83, oy: 0.07, amp: 0.05, alb: 0.25, shadow: false },
] as const;

/** The total detail slope is eased towards this, m/m (never steeper): a low sun never finds a face turned fully from it. */
export const SLOPE_SOFT = 0.25;
/** Darkest a cast shadow makes the ground (share taken off the direct light). */
export const SHADOW_MAX = 0.4;
/**
 * Light scattered back from the sunlit ground round about, as a share of the flat ground's own light: fills what the
 * detail darkens. The constant of cpuDetail (and of the shader with the bounce switched off); the shader's own is the
 * local albedo times lightmath.ts BOUNCE_VIEW (bounceFill), so bright ground fills more than dark.
 */
export const FILL = 0.15;
/** The physical bounce (1) or the constant FILL (0) (space.surface.layers({ bounce })). */
export const BOUNCE = { on: uniform(1) };
/** Shadows are marched only while the sun is lower than this (tangent of its elevation; 35 deg): higher, the bowls are lit. */
export const SHADOW_TAN = Math.tan((35 * Math.PI) / 180);

/**
 * Quality levels, by what the shader does per pixel (every layer whose
 * footprint fade is zero is skipped by a real branch):
 *   high    both tile copies always, the second texture (secondary ground or
 *           bare rock on steep slopes) where it is used, shadows in two
 *           layers, 3 taps on both copies;
 *   medium  (the default) both copies only where the copies blend (half the
 *           ground), none on the finest layer; first texture only; shadows
 *           2 taps on the copy that dominates, in the 32 m layer near and
 *           the 256 m layer beyond it;
 *   low     one copy, no anti-tiling, no shadows, first texture only;
 *   phone   (the phones' tier, render/surfacebudget.ts) as low, with 2-tap
 *           shadows in the 32 m layer only (the ground near the eye).
 * Detail off is its own material with no detail fetches at all.
 */
export type DetailQuality = 'phone' | 'low' | 'medium' | 'high';
export const QUALITY: Record<DetailQuality, { copies: (n: number) => 0 | 1 | 2; second: boolean; taps: readonly number[]; shadowLayers: readonly number[]; bothShadows: boolean }> = {
  // copies: 0 plain tile, 1 two copies only where they blend, 2 two copies always
  high: { copies: () => 2, second: true, taps: [3, 8, 16], shadowLayers: [1, 2], bothShadows: true },
  medium: { copies: (n) => (n < 3 ? 1 : 0), second: false, taps: [4, 12], shadowLayers: [1, 2], bothShadows: false },
  low: { copies: () => 0, second: false, taps: [], shadowLayers: [], bothShadows: false },
  phone: { copies: () => 0, second: false, taps: [4, 12], shadowLayers: [2], bothShadows: false },
};
/** Texture fetches per pixel, worst case and typical (open ground, both shadow layers' bands, half the ground in a blend), by level. */
export const FETCHES: Record<DetailQuality, { worst: number; typical: number }> = {
  high: { worst: 4 * 2 * 2 + 2 * 2 * 3, typical: 4 * 2 + 2 * 2 * 3 },
  medium: { worst: 3 * 2 + 1 + 2 * 2, typical: 3 * 1.5 + 1 + 2 },
  low: { worst: 4, typical: 4 },
  phone: { worst: 4 + 2, typical: 4 + 2 },
};

/** Stochastic tiling: the copy index is a value noise at 1/VARIANT_SPREAD of the layer's tile (no texture fetch), times 2 x VARIANT_GAIN. */
export const VARIANT_SPREAD = 3.7, VARIANT_GAIN = 5;
/** The offset (tiles) of copy i: as in the shader, sin(3 i), sin(7 i). */
export const variantOffset = (i: number): [number, number] => [Math.sin(3 * i), Math.sin(7 * i)];
/** How much of a layer is left at a footprint (m per pixel, along the longer axis, halved for the anisotropic filter). */
export const footprintFade = (T: number, fp: number) => 1 - smoothstepJs(T / 128, T / 24, 0.5 * fp);
function smoothstepJs(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
const fractJs = (x: number) => x - Math.floor(x);
/** Hash without sine (as the shader): 0..1 for a lattice point. */
export function hash2(x: number, y: number): number {
  let a = fractJs(x * 0.1031), b = fractJs(y * 0.1031), c = fractJs(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fractJs((a + b) * c);
}
/** Value noise 0..1 (as the shader). */
export function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

// =====================================================================
// The atlas (CPU, pure: tested in grounddetail.test.ts)
// =====================================================================

export interface DetailFields {
  size: number;
  /** tex0, tex1, tex2: RGBA, size x size, row 0 at v = 0 (north increasing with the row). */
  tex: [Float32Array, Float32Array, Float32Array];
  /**
   * The albedo variation without the fresh craters' bright halos (zero mean, unit spread, size x size), for ground
   * where craters do not last (premix `craters` under 1). Absent: the halos stay whatever `craters` says.
   */
  albPlain?: Float32Array;
}

/** Periodic value noise: lattice of `P` cells over [0, P), quintic, about -1..1. */
function periodicNoise(seed: number) {
  const hash = (x: number, y: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1;
  };
  const q = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x: number, y: number, P: number) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = q(x - ix), fy = q(y - iy);
    const x0 = ((ix % P) + P) % P, y0 = ((iy % P) + P) % P, x1 = (x0 + 1) % P, y1 = (y0 + 1) % P;
    const a = hash(x0, y0), b = hash(x1, y0), c = hash(x0, y1), d = hash(x1, y1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

/** Periodic fBm over the tile: u, v in [0, 1); first octave P0 cells across. */
function periodicFbm(seed: number, P0: number, octaves: number, gain = 0.5) {
  const n = periodicNoise(seed);
  return (u: number, v: number) => {
    let s = 0, a = 1, norm = 0, P = P0;
    for (let o = 0; o < octaves; o++) {
      s += a * n(u * P + o * 0.31, v * P + o * 0.77, P);
      norm += a;
      a *= gain;
      P *= 2;
    }
    return s / norm;
  };
}

/** Periodic jittered-grid Voronoi on a g x g grid: [F1, F2] distances in texels at (x, y) texels. */
function periodicVoronoi(seed: number, g: number, size: number) {
  const r = rng(seed);
  const pts = new Float32Array(g * g * 2);
  const cell = size / g;
  for (let k = 0; k < g * g; k++) {
    pts[2 * k] = ((k % g) + 0.1 + 0.8 * r()) * cell;
    pts[2 * k + 1] = (Math.floor(k / g) + 0.1 + 0.8 * r()) * cell;
  }
  return (x: number, y: number): [number, number] => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    let f1 = 1e9, f2 = 1e9;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const gx = cx + dx, gy = cy + dy;
      const wx = ((gx % g) + g) % g, wy = ((gy % g) + g) % g;
      const k = wy * g + wx;
      const px = pts[2 * k] + (gx - wx) * cell, py = pts[2 * k + 1] + (gy - wy) * cell;
      const d = Math.hypot(px - x, py - y);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
    return [f1, f2];
  };
}

/**
 * The detail atlas's fields, a few rows at a time (yields often; about 0.3 s
 * in all at 512). Heights are in texels (so their slopes are metres per
 * metre at any tile size). Deterministic for a seed.
 */
export function* detailFieldsJob(size = DETAIL_SIZE, seed = 0x5eed1): Generator<void, DetailFields, void> {
  const S = size, n = S * S;
  // Yield every 3 ms of work.
  let last = performance.now();
  const due = () => {
    const t = performance.now();
    if (t - last < 3) return false;
    last = t;
    return true;
  };
  const crater = new Float32Array(n), craterAlb = new Float32Array(n), pebble = new Float32Array(n), ripple = new Float32Array(n);
  const crack = new Float32Array(n), rope = new Float32Array(n), alb = new Float32Array(n), albPlain = new Float32Array(n);
  const r = rng(seed);
  const wrap = (v: number) => ((v % S) + S) % S;

  // Craters: N(>r) = K r^-2 from 1.5 texels to 6% of the tile, covering the ground about once over. (No big ones: a
  // crater a tenth of the tile across is recognised when it comes round again. The big ones are in the ground itself.)
  const rMin = 1.5 * (S / 512), rMax = 0.06 * S;
  const K = (0.9 * S * S) / (2 * Math.PI * Math.log(rMax / rMin));
  const count = Math.round(K / (rMin * rMin));
  const q = 1 - (rMin / rMax) ** 2;
  for (let c = 0; c < count; c++) {
    const rad = rMin * Math.pow(1 - r() * q, -0.5);
    const cx = r() * S, cy = r() * S, fresh = r() ** 3;
    const depth = 0.2 * 2 * rad * (0.2 + 0.8 * fresh), rim = 0.22 * depth;
    const ext = Math.ceil(1.5 * rad + 1);
    for (let y = Math.floor(cy - ext); y <= cy + ext; y++) {
      const row = wrap(y) * S;
      for (let x = Math.floor(cx - ext); x <= cx + ext; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / rad;
        if (d >= 1.5) continue;
        const k = row + wrap(x);
        if (d < 1) crater[k] += -depth + (depth + rim) * d * d;
        else crater[k] += rim * (1 - (d - 1) / 0.5) ** 2;
        craterAlb[k] += fresh ** 3 * Math.exp(-(((d - 1) / 0.35) ** 2));
      }
    }
    if (due()) yield;
  }
  // Pebbles: rounded stones (the highest wins where they touch) on fine grit.
  const stones = Math.round((0.35 * S * S) / 2.6);
  for (let c = 0; c < stones; c++) {
    const rad = (0.6 + 1.9 * r() ** 2) * (S / 512), cx = r() * S, cy = r() * S, hgt = (0.35 + 0.3 * r()) * rad;
    const ext = Math.ceil(rad + 1);
    for (let y = Math.floor(cy - ext); y <= cy + ext; y++) {
      const row = wrap(y) * S;
      for (let x = Math.floor(cx - ext); x <= cx + ext; x++) {
        const d2 = ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / (rad * rad);
        if (d2 >= 1) continue;
        const k = row + wrap(x);
        pebble[k] = Math.max(pebble[k], hgt * (1 - d2) ** 1.5);
      }
    }
    if ((c & 63) === 63 && due()) yield;
  }
  const grit = periodicFbm(seed + 1, 64, 3);
  const warp = periodicFbm(seed + 2, 4, 3), warp2 = periodicFbm(seed + 3, 8, 3);
  const albLo = periodicFbm(seed + 4, 4, 5), albHi = periodicFbm(seed + 5, 32, 3);
  const vorA = periodicVoronoi(seed + 6, 8, S), vorB = periodicVoronoi(seed + 7, 24, S), vorL = periodicVoronoi(seed + 8, 6, S);
  const ropeMod = periodicFbm(seed + 9, 16, 2);
  const speck = rng(seed + 10);
  const hump = (f: number) => Math.sin(Math.PI * (f < 0.75 ? (f / 0.75) * 0.5 : 0.5 + ((f - 0.75) / 0.25) * 0.5));
  const sc = S / 512;
  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S, k = y * S + x;
      pebble[k] += 0.3 * sc * grit(u, v);
      // Ripples: crests across (23, 7) waves a tile, wandering; a finer cross set.
      const ph = 23 * u + 7 * v + 1.2 * warp(u, v);
      ripple[k] = 1.2 * sc * hump(ph - Math.floor(ph)) + 0.35 * sc * hump(fract01(61 * u - 19 * v + 0.6 * warp2(u, v)));
      // Cracks: two scales of polygons.
      const [a1, a2] = vorA(x + 0.5, y + 0.5), [b1, b2] = vorB(x + 0.5, y + 0.5);
      crack[k] = -1.6 * sc * Math.exp(-(((a2 - a1) / (1.4 * sc)) ** 2)) - 0.6 * sc * Math.exp(-(((b2 - b1) / (0.9 * sc)) ** 2));
      // Ropes: folds round the middle of each flow lobe, a seam between lobes.
      const [l1, l2] = vorL(x + 0.5, y + 0.5);
      const dd = l1 + 6 * sc * warp2(u, v);
      rope[k] = 0.7 * sc * Math.sin((2 * Math.PI * dd) / (7 * sc)) * (0.6 + 0.4 * ropeMod(u, v)) - 1.0 * sc * Math.exp(-(((l2 - l1) / (1.5 * sc)) ** 2));
      albPlain[k] = 0.6 * albLo(u, v) + 0.25 * albHi(u, v) + 0.12 * (speck() * 2 - 1);
      alb[k] = albPlain[k] + 0.9 * craterAlb[k];
    }
    if (due()) yield;
  }
  // Albedo: zero mean, unit spread.
  let m = 0, m2 = 0;
  for (let k = 0; k < n; k++) m += alb[k];
  m /= n;
  for (let k = 0; k < n; k++) m2 += (alb[k] - m) ** 2;
  const sd = Math.sqrt(m2 / n) || 1;
  for (let k = 0; k < n; k++) alb[k] = (alb[k] - m) / sd;
  // The same without the halos.
  let pm = 0, pm2 = 0;
  for (let k = 0; k < n; k++) pm += albPlain[k];
  pm /= n;
  for (let k = 0; k < n; k++) pm2 += (albPlain[k] - pm) ** 2;
  const psd = Math.sqrt(pm2 / n) || 1;
  for (let k = 0; k < n; k++) albPlain[k] = (albPlain[k] - pm) / psd;
  // Slopes by central differences (wrapping), packed.
  const tex: [Float32Array, Float32Array, Float32Array] = [new Float32Array(n * 4), new Float32Array(n * 4), new Float32Array(n * 4)];
  const slope = (f: Float32Array, x: number, y: number): [number, number] => [
    (f[y * S + ((x + 1) % S)] - f[y * S + ((x + S - 1) % S)]) / 2,
    (f[((y + 1) % S) * S + x] - f[((y + S - 1) % S) * S + x]) / 2,
  ];
  // Each field's slopes scaled to unit RMS (so the families' weights and the layers' strengths are RMS slopes, m/m);
  // the crater height (tile units) by the crater slopes' own scale, so the shadows agree with the shading.
  const scales: number[] = [];
  for (const f of [crater, pebble, ripple, crack, rope]) {
    let acc = 0;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const [gx, gy] = slope(f, x, y);
        acc += gx * gx + gy * gy;
      }
      if (due()) yield;
    }
    scales.push(1 / (Math.sqrt(acc / n) || 1));
  }
  const [kc, kp, kw, kk, kr] = scales;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const k = y * S + x, o = 4 * k;
      const c = slope(crater, x, y), p = slope(pebble, x, y), w = slope(ripple, x, y), k2 = slope(crack, x, y), rp = slope(rope, x, y);
      tex[0][o] = kc * c[0]; tex[0][o + 1] = kc * c[1]; tex[0][o + 2] = kp * p[0]; tex[0][o + 3] = kp * p[1];
      tex[1][o] = kw * w[0]; tex[1][o + 1] = kw * w[1]; tex[1][o + 2] = kk * k2[0]; tex[1][o + 3] = kk * k2[1];
      tex[2][o] = kr * rp[0]; tex[2][o + 1] = kr * rp[1]; tex[2][o + 2] = alb[k]; tex[2][o + 3] = (kc * crater[k]) / S;
    }
    if (due()) yield;
  }
  return { size: S, tex, albPlain };
}
const fract01 = (x: number) => x - Math.floor(x);

/** The mip chain of an RGBA float field (2 x 2 box, wrapping is not needed: the size halves exactly). */
export function mipChain(data: Float32Array, size: number): { data: Float32Array; size: number }[] {
  const out = [{ data, size }];
  let cur = data, s = size;
  while (s > 1) {
    const h = s / 2, next = new Float32Array(h * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) {
      for (let c = 0; c < 4; c++) {
        next[(y * h + x) * 4 + c] = 0.25 * (cur[(2 * y * s + 2 * x) * 4 + c] + cur[(2 * y * s + 2 * x + 1) * 4 + c] + cur[((2 * y + 1) * s + 2 * x) * 4 + c] + cur[((2 * y + 1) * s + 2 * x + 1) * 4 + c]);
      }
    }
    out.push({ data: next, size: h });
    cur = next;
    s = h;
  }
  return out;
}

/**
 * One ground family's detail premixed from the fields, so a layer is one
 * fetch: RGBA = slope east, slope north (m/m at a layer strength of 1),
 * albedo variation (times the family's contrast), crater height (tile units,
 * times its crater weight, for the shadows).
 */
export function premix(fields: DetailFields, fam: GroundFamily, craters = 1): Float32Array {
  const [w0, w1] = GROUND_FAMILIES[fam];
  const [t0, t1, t2] = fields.tex, n = fields.size * fields.size, out = new Float32Array(n * 4);
  // How much of the crater field lasts (GroundStyle.craters, from the world's air and liquid: sim/worldground.ts
  // craterSurvival): its bowls, rims and shadow heights scaled by it, the fresh craters' bright halos (which weather
  // first) by its square. At 1 exactly as before (the airless worlds).
  const c = Math.max(0, Math.min(1, craters)), wc = w0[0] * c;
  const plain = c < 1 ? fields.albPlain : undefined, halo = c * c;
  for (let k = 0; k < n; k++) {
    const o = 4 * k;
    out[o] = t0[o] * wc + t0[o + 2] * w0[1] + t1[o] * w0[2] + t1[o + 2] * w0[3] + t2[o] * w1[0];
    out[o + 1] = t0[o + 1] * wc + t0[o + 3] * w0[1] + t1[o + 1] * w0[2] + t1[o + 3] * w0[3] + t2[o + 1] * w1[0];
    out[o + 2] = (plain ? plain[k] + (t2[o + 2] - plain[k]) * halo : t2[o + 2]) * w1[1];
    out[o + 3] = t2[o + 3] * wc;
  }
  return out;
}

/** An RGBA float field's mip chain as half floats, a slice at a time. */
export function* halfMips(f: Float32Array, size: number): Generator<void, { data: Uint16Array; width: number; height: number }[], void> {
  const chain = mipChain(f, size);
  yield;
  const mips: { data: Uint16Array; width: number; height: number }[] = [];
  for (const lv of chain) {
    const h = new Uint16Array(lv.data.length);
    for (let k = 0; k < h.length; k++) {
      h[k] = THREE.DataUtils.toHalfFloat(Math.max(-60000, Math.min(60000, lv.data[k])));
      if ((k & 65535) === 65535) yield;
    }
    mips.push({ data: h, width: lv.size, height: lv.size });
  }
  return mips;
}

/** GPU memory of the detail textures, bytes: 2 textures x 4 channels x 2 bytes x size^2 x 4/3 for the mips. */
export const detailAtlasBytes = (size = DETAIL_SIZE) => Math.round(2 * 4 * 2 * size * size * (4 / 3));

// =====================================================================
// The shading, on the CPU (the shader below does the same; the tests judge
// the look by it: brightness, contrast, darkest, repetition)
// =====================================================================

/** Bilinear, wrapping, sample of channel c of an RGBA field at (u, v) tiles. */
export function sampleField(f: Float32Array, S: number, u: number, v: number, c: number): number {
  const x = u * S - 0.5, y = v * S - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const w = (i: number) => ((i % S) + S) % S;
  const at = (i: number, j: number) => f[4 * (w(j) * S + w(i)) + c];
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}

export interface CpuDetail {
  /** Slope of the detail, m/m, east and north (after the soft limit). */
  gx: number;
  gy: number;
  /** Albedo factor. */
  albedo: number;
  /** Cast shadow, 0..SHADOW_MAX. */
  shadow: number;
  /** Light on the detailed ground over light on the flat ground, fill included (1: as the globe would show it). */
  light: number;
  /** Texture fetches the shader makes here. */
  fetches: number;
}

/**
 * The detail at (x, y) m in the detail frame, from a premixed field (premix;
 * level 0 sampled: fine for small footprints), at a pixel footprint `fp` (m),
 * a sun (unit, x east, y north, z up), on flat ground, at a quality level:
 * what the shader computes.
 */
export function cpuDetail(
  P: Float32Array, S: number, x: number, y: number, fp: number, sun: readonly [number, number, number], apron = 0, quality: DetailQuality = 'medium', antiTile = true,
): CpuDetail {
  const Q = QUALITY[quality];
  let gu = 0, gv = 0, alb = 0, shadow = 0, fetches = 0;
  const sunH = Math.max(1e-4, Math.hypot(sun[0], sun[1])), tanElev = sun[2] / sunH;
  const fades = DETAIL_LAYERS.map((L, n) => footprintFade(L.T, fp) * (1 - (n < 2 ? 0.9 : 0.4) * apron));
  DETAIL_LAYERS.forEach((L, n) => {
    const fade = fades[n];
    if (fade <= 0.001) return;
    const qx0 = (x / L.T) * L.fx, qy0 = (y / L.T) * L.fy;
    const qx = (L.swap ? qy0 : qx0) + L.ox, qy = (L.swap ? qx0 : qy0) + L.oy;
    const copies = antiTile ? Q.copies(n) : 0;
    let t = 0, oa: [number, number] = [0, 0], ob: [number, number] = [0, 0];
    if (copies > 0) {
      const k = valueNoise(qx / VARIANT_SPREAD, qy / VARIANT_SPREAD) * 2 * VARIANT_GAIN + 64;
      const i = Math.floor(k);
      t = smoothstepJs(0.25, 0.75, k - i);
      oa = variantOffset(i);
      ob = variantOffset(i + 1);
    }
    const useA = copies === 2 || t < 0.999, useB = copies === 2 || (copies === 1 && t > 0.001);
    const A = [0, 1, 2, 3].map((c) => (useA ? sampleField(P, S, qx + oa[0], qy + oa[1], c) : 0));
    const B = [0, 1, 2, 3].map((c) => (useB ? sampleField(P, S, qx + ob[0], qy + ob[1], c) : 0));
    fetches += (useA ? 1 : 0) + (useB ? 1 : 0);
    const m = (c: number) => (copies === 0 ? A[c] : A[c] * (1 - t) + B[c] * t);
    const gx = m(0), gy = m(1);
    const ux = (L.swap ? gy : gx) * L.fx, uy = (L.swap ? gx : gy) * L.fy;
    gu += ux * L.amp * fade;
    gv += uy * L.amp * fade;
    alb += m(2) * L.alb * fade;
    if (Q.shadowLayers.includes(n) && tanElev < SHADOW_TAN) {
      // As the shader: the 32 m layer while it shows, the 256 m one as it goes (weighted by what the 32 m one has left).
      const weight = n === 1 && Q.shadowLayers.includes(2) ? 1 - fades[2] : 1;
      if (weight > 0.001) {
        const sx0 = (sun[0] / sunH) * L.fx, sy0 = (sun[1] / sunH) * L.fy;
        const sx = L.swap ? sy0 : sx0, sy = L.swap ? sx0 : sy0;
        const occ = (o: [number, number], h0: number) => {
          let v = 0;
          for (const st of Q.taps) {
            const d = st / S;
            const h = sampleField(P, S, qx + o[0] + sx * d, qy + o[1] + sy * d, 3);
            fetches++;
            v = Math.max(v, smoothstepJs(0, 1.5 / S, (h - h0) * L.amp - tanElev * d));
          }
          return v;
        };
        let o: number;
        if (Q.bothShadows && copies > 0) o = occ(oa, A[3]) * (1 - t) + occ(ob, B[3]) * t;
        else o = copies === 0 || t < 0.5 ? occ(oa, A[3]) : occ(ob, B[3]);
        shadow = Math.max(shadow, o * fade * weight * (1 - apron));
      }
    }
  });
  const g = Math.hypot(gu, gv), soft = 1 / Math.sqrt(1 + (g / SLOPE_SOFT) ** 2);
  gu *= soft;
  gv *= soft;
  shadow *= SHADOW_MAX;
  const nl = Math.hypot(gu, gv, 1);
  const lit = Math.max(0, (-gu * sun[0] - gv * sun[1] + sun[2]) / nl) * (1 - shadow), flat = Math.max(1e-3, sun[2]);
  const r = lit / flat;
  return { gx: gu, gy: gv, albedo: Math.min(1.9, Math.max(0.35, 1 + alb)), shadow, light: r + FILL * Math.max(0, 1 - r), fetches };
}

// =====================================================================
// What the ground is made of: the families and a body's two
// =====================================================================

export type GroundFamily = 'regolith' | 'rock' | 'ice' | 'basalt' | 'dust' | 'snow' | 'soil' | 'sand' | 'scrub';

/** Per family: [crater, pebble, ripple, crack] and [ropes, albedo contrast, ice blue, spare]. */
export const GROUND_FAMILIES: Record<GroundFamily, [[number, number, number, number], [number, number, number, number]]> = {
  regolith: [[1.0, 0.5, 0, 0], [0, 0.12, 0, 0]],
  rock: [[0.3, 1.0, 0, 0.5], [0, 0.2, 0, 0]],
  ice: [[0.3, 0.15, 0, 0.8], [0, 0.08, 1, 0]],
  basalt: [[0.1, 0.5, 0, 0.3], [1.0, 0.12, 0, 0]],
  dust: [[0.25, 0.2, 1.0, 0], [0, 0.1, 0, 0]],
  snow: [[0.05, 0.1, 0.5, 0], [0, 0.04, 0.7, 0]],
  soil: [[0.15, 0.6, 0.1, 0.1], [0, 0.14, 0, 0]],
  // Wind-worked sand under thick air: ripples, little else.
  sand: [[0.05, 0.15, 1.0, 0], [0, 0.08, 0, 0]],
  // Grass and scrub on a world with water and air: clumpy, patchy (strong albedo contrast), few stones.
  scrub: [[0.05, 0.9, 0.15, 0.05], [0, 0.28, 0, 0]],
};

/**
 * A body's ground: its first family, its second, the material (worldground.ts)
 * that marks the second, and what covers it under a thick air (sim/groundcover.ts;
 * null on every other world, whose ground shader is then exactly as before).
 */
export interface GroundStyle {
  primary: GroundFamily;
  secondary: GroundFamily;
  secondaryMaterial: Material | null;
  cover?: GroundCover | null;
  /** The body's mean radius, m (for the cover's noise and snow line). */
  radius?: number;
  /**
   * Its seas' liquid (sim/liquid.ts), drawn where the patch's `ground` w is -1
   * (worldground.ts latticePatch: the physics' flat liquid surface): dark,
   * smooth and glossy. Only under a thick air (the covered materials); liquid
   * does not stand open without one.
   */
  liquid?: Liquid | null;
  /** Drawn hazed without a cover: under a thin air whose haze shows over the close-up ground (render/groundcover.ts hazedGround). */
  haze?: boolean;
  /** How much of the small-crater field lasts, 0..1 (sim/worldground.ts craterSurvival): 1 airless, ~0.5 Mars, 0 Earth, Titan, Venus. */
  craters?: number;
}

export function groundStyle(def: BodyDef): GroundStyle {
  const st = familiesOf(def);
  const cover = groundCover(def);
  return { ...st, cover, radius: def.radius, liquid: worldOf(def)?.liquid ?? null, haze: !cover && hazedGround(def), craters: craterSurvival(def) };
}

function familiesOf(def: BodyDef): GroundStyle {
  const w = worldOf(def);
  const type = w?.type ?? 'airless';
  if (def.id === 'io') return { primary: 'basalt', secondary: 'rock', secondaryMaterial: null };
  // From what is known of any world (its type, temperature and air), not world by world.
  const air = airClassOf(def);
  switch (type) {
    case 'desert': return { primary: air === 'thick' ? 'sand' : 'dust', secondary: 'ice', secondaryMaterial: 'ice' };
    // Under a thick air an icy world is mantled in wind-worked sediment (Titan's organic sands), the icy bedrock
    // showing where the ground is ice (its mountains and labyrinths: a unit map's, worldground.ts unitMaterial).
    case 'ice': return air === 'thick' ? { primary: 'sand', secondary: 'ice', secondaryMaterial: 'ice' } : { primary: 'ice', secondary: 'snow', secondaryMaterial: null };
    case 'lava': return { primary: 'basalt', secondary: 'basalt', secondaryMaterial: null };
    case 'temperate': case 'ocean': return { primary: air === 'thick' && (w?.temp ?? 0) >= 255 && (w?.temp ?? 0) <= 320 ? 'scrub' : 'soil', secondary: 'snow', secondaryMaterial: 'snow' };
    case 'generic': return { primary: 'rock', secondary: 'regolith', secondaryMaterial: null };
    default: return { primary: 'regolith', secondary: 'rock', secondaryMaterial: null };
  }
}

/**
 * The detail frame's anchor for a ship over (lat, lon): the nearest point of
 * a grid ANCHOR_GRID apart, unless the anchor in use is still within 0.8 of
 * that (so the detail does not change while she hovers about a boundary).
 */
export function detailAnchor(R: number, lat: number, lon: number, current?: { lat: number; lon: number } | null): { lat: number; lon: number } {
  if (current && rangeBearing(current.lat, current.lon, lat, lon, R).range < 0.8 * ANCHOR_GRID) return current;
  const dphi = ANCHOR_GRID / R;
  const rows = Math.max(1, Math.round(Math.PI / dphi));
  const row = Math.round(((lat + 90) * Math.PI) / 180 / (Math.PI / rows));
  const alat = -90 + (row * 180) / rows;
  const cols = Math.max(1, Math.floor((2 * Math.PI * R * Math.cos((alat * Math.PI) / 180)) / ANCHOR_GRID));
  const step = 360 / cols;
  let alon = Math.round(lon / step) * step;
  if (alon > 180) alon -= 360;
  return { lat: alat, lon: alon };
}

// =====================================================================
// Boot prints (Tranquility Base: sim/apollo11.ts, render/apollo11.ts)
// =====================================================================
//
// A boot print is a small quad of the site's own ground lifted a centimetre
// (render/apollo11.ts), drawn with this very material so its colour is the
// ground's; its `ground` attribute marks it (w = 3 + heading / 360) and
// carries its place in the print texture (x, y). The texture holds the
// print's slopes and albedo (RGB) and where the print is (A): outside the
// print the quad is discarded, so prints overlap freely. Ground drawn for a
// site (w = 2) carries its albedo in x.

/** Size of the boot-print texture (along the print, across) and of the ground it covers, m. */
export const PRINT_TEX = { w: 128, h: 64, length: 0.4, width: 0.22 };
/** Slopes are stored as 128 + slope * 127 / PRINT_SLOPE. */
export const PRINT_SLOPE = 3;

/**
 * The boot print's height (m, negative: pressed in) at print coordinates:
 * `a` along it from the heel end of the quad (0..1), `b` across (0..1).
 * A sole 33 x 15 cm with parallel cross ribs (the lunar overshoe's), pressed
 * about 2 cm in, the ribs' grooves 0.6 cm deeper, a low rim of pushed-up soil.
 */
export function printHeight(a: number, b: number, sole = { length: 0.33, width: 0.15 }): { h: number; inside: number; edge: number } {
  const L = PRINT_TEX.length, W = PRINT_TEX.width;
  const x = (a - 0.5) * L, y = (b - 0.5) * W;
  const s = x / sole.length + 0.5; // heel 0 .. toe 1
  const hw0 = sole.width / 2;
  // Half-width along the sole: heel, a narrower waist, the ball widest, rounded at both ends.
  const sc = Math.min(1, Math.max(0, s));
  const shape = 0.86 + 0.1 * Math.exp(-(((sc - 0.7) / 0.16) ** 2)) - 0.08 * Math.exp(-(((sc - 0.38) / 0.12) ** 2));
  const ends = Math.sqrt(Math.max(0, 1 - Math.abs(2 * s - 1) ** 6));
  const hw = hw0 * shape * ends;
  // Distance inside the outline (approx.: across, and along at the ends).
  const dAcross = hw - Math.abs(y);
  const dAlong = Math.min(s, 1 - s) * sole.length;
  const inside = Math.min(dAcross, dAlong);
  const ss = (e0: number, e1: number, v: number) => { const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  let h = 0;
  if (inside > 0) {
    const ribs = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * 13 * s), 4);
    h = -(0.021 + 0.006 * ribs * ss(0.006, 0.016, inside)) * ss(0, 0.012, inside);
  } else if (inside > -0.016) {
    const k = 1 + inside / 0.016;
    h = 0.004 * k * k;
  }
  return { h, inside, edge: inside > -0.018 ? 1 : 0 };
}

/** The print texture's levels (RGBA8: slope along, slope across, albedo, coverage), largest first, box-filtered. */
export function printPixels(): { data: Uint8Array; width: number; height: number }[] {
  const { w, h, length, width } = PRINT_TEX;
  const H = new Float32Array(w * h), cov = new Float32Array(w * h), ins = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const p = printHeight((i + 0.5) / w, (j + 0.5) / h);
    H[j * w + i] = p.h; cov[j * w + i] = p.edge; ins[j * w + i] = p.inside;
  }
  const at = (i: number, j: number) => H[Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, i))];
  const du = length / w, dv = width / h;
  const lv0 = new Float32Array(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i;
    lv0[4 * k] = (at(i + 1, j) - at(i - 1, j)) / (2 * du);
    lv0[4 * k + 1] = (at(i, j + 1) - at(i, j - 1)) / (2 * dv);
    // Pressed soil is a little darker; the rim a little lighter.
    lv0[4 * k + 2] = ins[k] > 0 ? 0.88 : H[k] > 0 ? 1.03 : 1;
    lv0[4 * k + 3] = cov[k];
  }
  const enc = (f: Float32Array, W2: number, H2: number) => {
    const out = new Uint8Array(W2 * H2 * 4);
    for (let k = 0; k < W2 * H2; k++) {
      out[4 * k] = Math.round(Math.min(255, Math.max(0, 128 + (f[4 * k] * 127) / PRINT_SLOPE)));
      out[4 * k + 1] = Math.round(Math.min(255, Math.max(0, 128 + (f[4 * k + 1] * 127) / PRINT_SLOPE)));
      out[4 * k + 2] = Math.round(Math.min(255, Math.max(0, f[4 * k + 2] * 200)));
      out[4 * k + 3] = Math.round(Math.min(255, Math.max(0, f[4 * k + 3] * 255)));
    }
    return { data: out, width: W2, height: H2 };
  };
  const levels = [enc(lv0, w, h)];
  let cur = lv0, cw = w, ch = h;
  while (cw > 1 || ch > 1) {
    const nw = Math.max(1, cw >> 1), nh = Math.max(1, ch >> 1);
    const nxt = new Float32Array(nw * nh * 4);
    for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) for (let c = 0; c < 4; c++) {
      let sum = 0, n = 0;
      for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const x = Math.min(cw - 1, 2 * i + di), y = Math.min(ch - 1, 2 * j + dj);
        sum += cur[4 * (y * cw + x) + c]; n++;
      }
      nxt[4 * (j * nw + i) + c] = sum / n;
    }
    levels.push(enc(nxt, nw, nh));
    cur = nxt; cw = nw; ch = nh;
  }
  return levels;
}

let printTexture: THREE.DataTexture | null = null;
/** The boot-print texture (made on first use; shared by every ground material). */
export function printTex(): THREE.DataTexture {
  if (printTexture) return printTexture;
  const mips = printPixels();
  const t = new THREE.DataTexture(mips[0].data, mips[0].width, mips[0].height, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.mipmaps = mips as unknown as THREE.DataTexture['mipmaps'];
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = false;
  t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return (printTexture = t);
}

// =====================================================================
// The material
// =====================================================================

export interface GroundMaterial {
  /** The material to draw the patch with now (the quality's, or the plain one with the detail off). */
  readonly material: THREE.MeshStandardMaterial;
  /** Follow the globe's map and tint. */
  /** The map and its tint; `floor` lifts dark ground to at least that linear luminance (at most 3 times), 0 for none. */
  set(tex: THREE.Texture | null, colour: THREE.Color, floor?: number, more?: { tiles?: TiledMap | null; normal?: THREE.Texture | null }): void;
  /** A new patch: its centre radius, mask, and detail axes (and its latitude, deg, for the cover's snow line). */
  patch(p: { r0: number; maskRadius: number; R: number; detailAxes: readonly number[]; lat?: number; lon?: number }): void;
  /**
   * A finely drawn site (render/apollo11.ts) in the patch: the patch is not
   * drawn within `radius` of (x, y), patch axes, m; the site's own ground (its
   * `ground` attribute's w over 1.5) only within `radius` of its own origin.
   * A negative radius: none.
   */
  hole(x: number, y: number, radius: number): void;
  /** The body's families (its detail textures are remade for them, a slice at a time in step). */
  style(s: GroundStyle): void;
  /** The sun's direction in the patch's axes (x east, y north, z up), unit, and its light (three.js: intensity / pi). */
  sun(x: number, y: number, z: number, light?: number): void;
  /** Spend up to `ms` on making the detail textures (the fields once, then each body's mix). True while there is work left. */
  step(ms: number): boolean;
  /** Detail on or off (off: a material with no detail at all). */
  detail(on: boolean): void;
  /** The quality level (QUALITY). */
  quality(q: DetailQuality): void;
  /** Debug: show only the detail's albedo and shading (grey ground). */
  grey(on: boolean): void;
  /** The detail's albedo variation, times this (DETAIL_ALBEDO the default). */
  albedoGain(g: number): void;
  /** Try other figures for the present body's ground cover (sim/groundcover.ts; uniforms only, until the next body). Null: none here. */
  tuneCover(o: Partial<GroundCover>): GroundCover | null;
  /** What it is doing. */
  info(): { ready: boolean; quality: DetailQuality; detail: boolean; makingMs: number; bytes: number; fetches: { worst: number; typical: number } };
}

/**
 * A texture made for the material from the start, at its final size, format,
 * filtering and mip count (zeros until the detail is copied in). The shader is
 * compiled against it: a 1 x 1 stand-in with three's default NearestFilter
 * makes three compile plain texel loads (no filtering, no mips).
 */
function atlasTexture(size = DETAIL_SIZE): THREE.DataTexture {
  const mips: { data: Uint16Array; width: number; height: number }[] = [];
  for (let s = size; s >= 1; s /= 2) mips.push({ data: new Uint16Array(s * s * 4), width: s, height: s });
  const t = new THREE.DataTexture(mips[0].data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mipmaps = mips as unknown as THREE.DataTexture['mipmaps'];
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = false;
  t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** A 1 x 1 white stand-in for the globe's map, filtered (see atlasTexture), in sRGB as every globe map is. */
export function blankMap(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** The fields, made once for every body (by whichever material asks first). */
let sharedFields: DetailFields | null = null;
let fieldsJob: Generator<void, DetailFields, void> | null = null;

type N = THREE.Node<'float'>;
// Hash without sine, and value noise, as hash2 / valueNoise.
const hashN = (p: THREE.Node<'vec2'>) => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
  p3.addAssign(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z));
};
const noiseN = (p: THREE.Node<'vec2'>) => {
  const i = floor(p), f = fract(p), u = f.mul(f).mul(f.mul(-2).add(3));
  const a = hashN(i), b = hashN(i.add(vec2(1, 0))), c = hashN(i.add(vec2(0, 1))), d = hashN(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
};

/**
 * The patch's materials: the globe's map (u wrapped, so a patch across the
 * 180 deg seam reads the map's other edge) times its tint, with the detail
 * above (as cpuDetail) at the chosen quality; discards itself outside the
 * patch's mask cone (the globe draws there; globeMask makes the same test the
 * other way). Fully matte, as the landable globes. One material per quality
 * (and a plain one), compiled when first used; all share their uniforms and
 * textures, so every change is a uniform or a texture's contents.
 */
/**
 * The ground's albedo floor under a THICK air (linear luminance; worlds with a
 * ground cover). A colour map made from orbit is darkened by what the air takes
 * out and is built for the globe seen whole; land seen from beside the ship
 * reads as 0.1-0.25 (soil, scrub, sand). The map is lifted towards this by its
 * local mean (render/groundtone.ts liftNode, the globe alike), by at most
 * GROUND_LIFT_MAX. (Until 2026-12-13 it was per pixel, for every world with
 * any air: on Mars that made the ground round a base one flat colour, and
 * brighter than the globe beyond the patch. liftGround is that old rule.)
 */
export const GROUND_FLOOR = 0.16;
/** Half the width a shore of open liquid is blended over in the patch's shader, m. */
export const SEA_EDGE = 12;
export const GROUND_LIFT_MAX = 3;
/**
 * The detail's albedo variation in the shader, times the layers' own (cpuDetail
 * is at 1): from a few hundred metres up under a high sun the ground's look is
 * nearly all albedo (slopes shade by their square there), and 10% read as flat.
 */
export const DETAIL_ALBEDO = 1.5;
/** The lift the patch shader gives a map colour (linear rgb), for tests. */
export function liftGround(c: [number, number, number], floor = GROUND_FLOOR): [number, number, number] {
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const k = Math.min(GROUND_LIFT_MAX, Math.max(1, floor / Math.max(lum, 1e-3)));
  return [c[0] * k, c[1] * k, c[2] * k];
}

/** A 1 x 1 flat normal map (straight up), linear, filtered: the patch's stand-in for a globe with none. */
function flatNormalMap(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  t.colorSpace = THREE.NoColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * The rim of the patch, as shares of its mask radius: from RIM[0] out to
 * RIM[1] the patch hands its look over to the globe's (its normals to the
 * globe's own: the sphere's turned by the globe's normal map; the ground
 * cover to the plain toned map; the detail out), the band the heights ease to
 * the globe's in (sim/worldground.ts: 0.45 to 0.93 of the inner extent).
 */
export const RIM = [0.55, 0.92] as const;

export function groundMaterial(initial: DetailQuality = 'medium'): GroundMaterial {
  const blank = blankMap();
  const uvW = vec2(fract(uv().x), uv().y);
  const mapNode = texture(blank, uvW);
  const tint = uniform(new THREE.Color(0xffffff));
  const albFloor = uniform(0);
  const texP = atlasTexture(), texS = atlasTexture();
  const blueP = uniform(0), blueS = uniform(0);
  const axes = uniform(new THREE.Vector4(1, 0, 0, 1));
  const sunDir = uniform(new THREE.Vector3(0, 0, 1));
  const sunLight = uniform(1);
  const r0 = uniform(1), tanMask = uniform(1);
  const holeAt = uniform(new THREE.Vector2(0, 0)), holeR = uniform(-1);
  const on = uniform(0), greyOn = uniform(0);
  // The detail's albedo variation, times this (DETAIL_ALBEDO; space.surface.look).
  const albGain = uniform(DETAIL_ALBEDO);
  // Where the second texture is used: the secondary ground's share (bodies with one), else bare rock's on steep slopes.
  const secondByMaterial = uniform(0);
  // The ground cover under a thick air (render/groundcover.ts): its own materials, so nothing else changes.
  const coverU = coverUniforms();
  const mapBlur = texture(blank, uvW).level(float(3));
  // The map's local mean (the lift's, as the globe's: render/groundtone.ts), the globe's normal map (the rim's hand-over).
  const mapMean = texture(blank, uvW).level(float(LIFT_LEVEL));
  const flatNormal = flatNormalMap();
  const normNode = texture(flatNormal, uvW);
  // The patch in its globe's sphere-local axes (groundtone.ts patchFrame) and the mean radius: the ground's body-fixed points.
  const fC = uniform(new THREE.Vector3()), fE = uniform(new THREE.Vector3(1, 0, 0)), fN = uniform(new THREE.Vector3(0, 1, 0)), fU = uniform(new THREE.Vector3(0, 0, 1));
  const fR = uniform(1), maskR = uniform(1e9);
  // The globe's tiled photograph (render/planettiles.ts), if it has one: the patch shows the same tiles.
  let tiles: TiledMap | null = null;
  const tileIds = new WeakMap<TiledMap, number>();
  let nextTileId = 1;
  // Open liquid (GroundStyle.liquid): its colour and roughness.
  const seaCol = uniform(new THREE.Vector3(0, 0, 0)), seaRough = uniform(0.1), seaF0 = uniform(0.02);
  let cover: GroundCover | null = null, coverR = 1, coverSnow = false, hazed = false;
  // How the ground reflects (render/regolith.ts): its first family's figures; under a cover the plain model.
  const photo = photometryUniforms(LAMBERT);

  const build = (q: DetailQuality | 'off', covered = false, thinHaze = false): THREE.MeshStandardMaterial => {
    const material = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, specularIntensity: 0 });
    // Regolith's reflection, opposition surge and all, on every ground but a covered one (whose glossy seas need the plain model).
    if (!covered) regolithLighting(material, photo);
    const gnd = attribute('ground', 'vec4');
    // A finely drawn site's ground (w 2) and its boot prints (w 3..4): see printPixels.
    const isSite = gnd.w.greaterThan(1.5), isPrint = gnd.w.greaterThan(2.5);
    // The mask first (three tests it before the rest of the shader's work is used): the patch inside its cone and
    // outside a site's hole, the site's ground inside its own disc.
    const across = length(vec2(positionLocal.x, positionLocal.y));
    const patchIn = across.lessThan(positionLocal.z.add(r0).mul(tanMask))
      .and(length(vec2(positionLocal.x, positionLocal.y).sub(holeAt)).greaterThanEqual(holeR));
    const siteIn = across.lessThan(holeR);
    const printUV = vec2(gnd.x, gnd.y);
    const inPrint = q === 'off' ? isPrint.not() : isPrint.not().or(texture(printTex(), printUV).w.greaterThan(0.5));
    material.maskNode = isSite.and(siteIn).and(inPrint).or(isSite.not().and(patchIn));
    // The site's albedo (blast zone, trodden ground); 1 elsewhere.
    const siteAlb = select(isSite.and(isPrint.not()), gnd.x, float(1));
    // The globe's map, with its tiles where the globe shows them (the same texels as the globe round the patch).
    const tileMap = tiles;
    const mapRgb = tileMap ? tileMap.overAt(vec4(mapNode.rgb, 1), (t) => vec4(t.rgb, 1), uvW).rgb : mapNode.rgb;
    const mapped = mapRgb.mul(tint);
    // The rim: where the patch's look hands over to the globe's (RIM).
    const rimW = smoothstep(RIM[0], RIM[1], across.div(maskR)).mul(TONE.rim).toVar();
    let ground: THREE.Node<'vec3'> = mapped;
    if (covered) {
      // Thick air: lifted by the map's local mean, as the globe is (render/groundtone.ts liftNode), keeping its contrast.
      const lift = liftNode(mapMean.rgb.mul(tint), albFloor).toVar();
      const lifted = mapped.mul(lift);
      // Vegetation, soil, rock and snow in patches from km to cm, the map's own hue and variation, saturation capped.
      const blurred = mapBlur.rgb.mul(tint).mul(lift);
      const dxyC = attribute('detail', 'vec2');
      const fpC = max(length(dFdx(dxyC)), length(dFdy(dxyC)));
      const alt = length(positionLocal.add(vec3(0, 0, r0))).sub(coverU.u.R);
      // Out at the rim, the plain lifted map, as the globe beyond.
      ground = mix(coverColourNode(coverU.u, lifted, blurred, uv(), dxyC, fpC, gnd.y, alt, gnd.x, gnd.z, DETAIL_PERIOD), lifted, rimW);
    }
    // The air's haze over the ground (render/groundcover.ts): what reaches the eye of its light, and the air's own.
    const haze = covered || thinHaze ? hazeNodes() : null;
    // Open liquid, only under an air: near a shore the patch's ground w carries the distance to it (sim/liquid.ts SHORE_W,
    // interpolated smoothly over the triangles): 1 on the liquid, 0 on land, the shore blended over SEA_EDGE either side.
    // Dark, smooth and glossy: what it shows is the sky it mirrors (seaSkyNode, Fresnel) and the sun's glint.
    const coastD = gnd.w.sub(SHORE_W.base).mul(1000);
    const sea = covered
      ? select(gnd.w.lessThan(SHORE_W.base + SHORE_W.reach / 1000 + 0.5), float(1).sub(smoothstep(-SEA_EDGE, SEA_EDGE, coastD)), float(0)).mul(float(1).sub(greyOn)).toVar()
      : null;
    const seaSky = sea && haze ? seaSkyNode(normalWorld as unknown as THREE.Node<'vec3'>, seaF0).mul(sea).mul(haze.T) : null;
    // The broad tone (render/groundtone.ts), on the ground's body-fixed point exactly as the globe works it out: none on
    // open liquid; on a base's apron less of it, and the ground graded and compacted (a little darker, greyer).
    const pB = normalize(fC.add(fE.mul(positionLocal.x)).add(fN.mul(positionLocal.y)).add(fU.mul(positionLocal.z))).mul(fR);
    const apronW = gnd.z.mul(TONE.apron).mul(select(isSite, float(0), float(1)));
    const toneW = float(1).sub(apronW.mul(0.6)).mul(sea ? float(1).sub(sea) : float(1));
    const graded = mix(ground, vec3(dot(ground, vec3(0.2126, 0.7152, 0.0722))), apronW.mul(0.15)).mul(float(1).sub(apronW.mul(0.08)));
    const toned = toneColour(graded, macroNode(pB as unknown as THREE.Node<'vec3'>), toneW);
    const base = mix(toned.mul(siteAlb), vec3(0.5), greyOn);
    // The globe's own shading normal here (the sphere's, turned by its normal map), for the rim.
    const upR = normalize(positionLocal.add(vec3(0, 0, r0)));
    const eastR = normalize(vec3(1, 0, 0).sub(upR.mul(upR.x)));
    const northR = cross(upR, eastR);
    const nm = normNode.xyz.mul(2).sub(1);
    const nGlobe = normalize(eastR.mul(nm.x).add(northR.mul(nm.y)).add(upR.mul(nm.z)));
    const nBase = normalize(mix(normalLocal, nGlobe, rimW)).toVar();
    if (sea) {
      material.roughnessNode = mix(float(1), seaRough, sea);
      material.specularIntensityNode = sea;
    }
    if (q === 'off') {
      material.normalNode = transformNormalToView(sea ? normalize(mix(nBase, normalLocal, sea)) : nBase);
      const col = sea ? mix(base, seaCol, sea) : base;
      material.colorNode = vec4(haze ? col.mul(haze.T) : col, float(1));
      if (haze) material.emissiveNode = seaSky ? haze.add.add(seaSky) : haze.add;
      return material;
    }
    const Q = QUALITY[q];
    const dxy = attribute('detail', 'vec2');
    const apron = gnd.z;
    const wS = Q.second ? select(isSite, float(0), mix(gnd.y, gnd.x, secondByMaterial)) : float(0);
    const sunH = length(vec2(sunDir.x, sunDir.y)).max(1e-4);
    const sunUV = vec2(axes.x.mul(sunDir.x).add(axes.y.mul(sunDir.y)), axes.z.mul(sunDir.x).add(axes.w.mul(sunDir.y))).div(sunH);
    const tanElev = sunDir.z.div(sunH);

    // Everything the detail needs, once per pixel: slope east, slope north (detail frame), albedo, cast shadow.
    const detailNode = Fn(() => {
      const acc = vec4(0, 0, 0, 0).toVar();
      const shadow = float(0).toVar();
      const fp = max(length(dFdx(dxy)), length(dFdy(dxy))).toVar();
      const fades = DETAIL_LAYERS.map((L, n) => float(1).sub(smoothstep(L.T / 128, L.T / 24, fp.mul(0.5))).mul(float(1).sub(apron.mul(n < 2 ? 0.9 : 0.4))).mul(float(1).sub(rimW)).toVar());
      // Derivatives outside the branches (sampling inside them uses these explicit gradients).
      const qs = DETAIL_LAYERS.map((L) => {
        const q0 = dxy.div(L.T);
        const qf = vec2(q0.x.mul(L.fx), q0.y.mul(L.fy));
        return (L.swap ? vec2(qf.y, qf.x) : qf).add(vec2(L.ox, L.oy)).toVar();
      });
      const dqs = qs.map((q) => [dFdx(q).toVar(), dFdy(q).toVar()] as const);
      DETAIL_LAYERS.forEach((L, n) => {
        const fade = fades[n], q = qs[n], [dqx, dqy] = dqs[n];
        If(fade.greaterThan(0.001), () => {
          const copies = Q.copies(n);
          const sample = (t: THREE.DataTexture, at: THREE.Node<'vec2'>) => texture(t, at).grad(dqx, dqy);
          const val = vec4(0, 0, 0, 0).toVar(), valS = vec4(0, 0, 0, 0).toVar();
          let qa: THREE.Node<'vec2'> = q, qb: THREE.Node<'vec2'> = q, vt: N = float(0) as unknown as N;
          if (copies === 0) {
            val.assign(sample(texP, q));
            if (Q.second) If(wS.greaterThan(0.001), () => valS.assign(sample(texS, q)));
          } else {
            const kk = noiseN(q.div(VARIANT_SPREAD)).mul(2 * VARIANT_GAIN).add(64);
            const vi = floor(kk);
            vt = smoothstep(0.25, 0.75, fract(kk)).toVar() as unknown as N;
            qa = q.add(sin(vec2(3, 7).mul(vi))).toVar();
            qb = q.add(sin(vec2(3, 7).mul(vi.add(1)))).toVar();
            const ta = vt, tb = vt;
            if (copies === 2) {
              val.assign(mix(sample(texP, qa), sample(texP, qb), vt));
              if (Q.second) If(wS.greaterThan(0.001), () => valS.assign(mix(sample(texS, qa), sample(texS, qb), vt)));
            } else {
              If(ta.lessThan(0.999), () => val.addAssign(sample(texP, qa).mul(float(1).sub(vt))));
              If(tb.greaterThan(0.001), () => val.addAssign(sample(texP, qb).mul(vt)));
            }
          }
          const v = Q.second ? mix(val, valS, wS) : val;
          // Back to the detail frame: undo the swap, then the mirror.
          const ux = (L.swap ? v.y : v.x).mul(L.fx), uy = (L.swap ? v.x : v.y).mul(L.fy);
          acc.addAssign(vec4(ux.mul(L.amp), uy.mul(L.amp), v.z.mul(L.alb), 0).mul(fade));
          if (Q.shadowLayers.includes(n)) {
            const weight = n === 1 && Q.shadowLayers.includes(2) ? float(1).sub(fades[2]) : float(1);
            If(tanElev.lessThan(SHADOW_TAN).and(weight.greaterThan(0.001)), () => {
              const sl = vec2(sunUV.x.mul(L.fx), sunUV.y.mul(L.fy));
              const sv = L.swap ? vec2(sl.y, sl.x) : sl;
              const occ = (o: THREE.Node<'vec2'>, h0: N) => {
                let m = float(0) as unknown as N;
                for (const st of Q.taps) {
                  const d = st / DETAIL_SIZE;
                  m = max(m, smoothstep(0, 1.5 / DETAIL_SIZE, sample(texP, o.add(sv.mul(d))).w.sub(h0).mul(L.amp).sub(tanElev.mul(d))));
                }
                return m;
              };
              let o: N;
              if (copies === 0) o = occ(q, val.w as unknown as N);
              else if (Q.bothShadows) {
                // val is the blend: the copies' own heights again (cached by the GPU).
                o = mix(occ(qa, sample(texP, qa).w as unknown as N), occ(qb, sample(texP, qb).w as unknown as N), vt);
              } else {
                const dom = select(vt.lessThan(0.5), qa, qb);
                o = occ(dom, sample(texP, dom).w as unknown as N);
              }
              shadow.assign(max(shadow, o.mul(fade).mul(weight).mul(float(1).sub(apron))));
            });
          }
        });
      });
      return vec4(acc.x, acc.y, acc.z, shadow);
    })().toVar();

    const sunUp = smoothstep(-0.02, 0.05, sunDir.z);
    const gu = detailNode.x, gv = detailNode.y, albedo = detailNode.z, shadow = detailNode.w;
    // To the patch's axes, then eased below SLOPE_SOFT.
    const gxL0 = gu.mul(axes.x).add(gv.mul(axes.z)).mul(on), gyL0 = gu.mul(axes.y).add(gv.mul(axes.w)).mul(on);
    const soft = float(1).div(float(1).add(gxL0.mul(gxL0).add(gyL0.mul(gyL0)).div(SLOPE_SOFT * SLOPE_SOFT)).sqrt());
    // A boot print: its own slopes (turned from the print's axes by its heading) and albedo, unsoftened (its walls are steep).
    const pr = Fn(() => {
      const v = vec3(0, 0, 1).toVar();
      // Derivatives in uniform control flow; the sample in the branch uses them (WGSL allows no implicit ones there).
      const dpx = dFdx(printUV).toVar(), dpy = dFdy(printUV).toVar();
      If(isPrint, () => {
        const t = texture(printTex(), printUV).grad(dpx, dpy);
        const head = gnd.w.sub(3).mul(2 * Math.PI);
        const sa = t.x.sub(128 / 255).mul((255 / 127) * PRINT_SLOPE), sb = t.y.sub(128 / 255).mul((255 / 127) * PRINT_SLOPE);
        // The print's axes: along (east sin h, north cos h), across to its left (-cos h, sin h).
        const ch = head.cos(), sh = head.sin();
        v.assign(vec3(sa.mul(sh).sub(sb.mul(ch)), sa.mul(ch).add(sb.mul(sh)), t.z.mul(255 / 200)));
      });
      return v;
    })().toVar();
    const nDetail = normalize(nBase.add(vec3(gxL0.mul(soft).add(pr.x).negate(), gyL0.mul(soft).add(pr.y).negate(), 0)));
    // On open liquid no detail: its surface is the patch's own (flat at its level).
    const nLocal = (sea ? normalize(mix(nDetail, normalLocal, sea)) : nDetail).toVar();
    material.normalNode = transformNormalToView(nLocal);
    const albF = float(1).add(albedo.mul(on).mul(albGain)).clamp(0.35, 1.9).mul(pr.z);
    // Ice and snow: bluish where they turn from the sun.
    const blueW = Q.second ? mix(blueP, blueS, wS) : blueP;
    const away = saturate(float(1).sub(dot(nLocal, sunDir).mul(3))).mul(blueW).mul(on);
    const blue = mix(vec3(1), vec3(0.85, 0.92, 1.08), away);
    const shadowed = shadow.mul(SHADOW_MAX).mul(sunUp).mul(on);
    material.colorNode = vec4(base.mul(albF).mul(blue).mul(float(1).sub(shadowed)), float(1));
    // The light the sunlit ground round about scatters back: fills what the detail darkens (never black), adds nothing to flat lit ground.
    const flatL = max(dot(nBase, sunDir), 0);
    const ratio = max(dot(nLocal, sunDir), 0).mul(float(1).sub(shadowed)).div(flatL.max(0.02));
    // How much: the local albedo times the share of the view the ground round about fills (lightmath.ts bounceFill).
    const bounce = mix(float(FILL), dot(base, vec3(0.2126, 0.7152, 0.0722)).mul(BOUNCE_VIEW).clamp(BOUNCE_MIN, BOUNCE_MAX), BOUNCE.on);
    material.emissiveNode = base.mul(albF).mul(sunLight).mul(flatL).mul(bounce).mul(saturate(float(1).sub(ratio))).mul(on);
    if (haze) {
      const land = base.mul(albF).mul(blue).mul(float(1).sub(shadowed));
      const col = sea ? mix(land, seaCol, sea) : land;
      material.colorNode = vec4(col.mul(haze.T), float(1));
      const fill = material.emissiveNode as THREE.Node<'vec3'>;
      material.emissiveNode = (sea ? fill.mul(float(1).sub(sea)) : fill).mul(haze.T).add(haze.add);
      if (seaSky) material.emissiveNode = (material.emissiveNode as THREE.Node<'vec3'>).add(seaSky);
    }
    return material;
  };

  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const get = (q: DetailQuality | 'off') => {
    let key = cover ? `${q}+cover` : hazed ? `${q}+haze` : q;
    if (tiles) {
      if (!tileIds.has(tiles)) tileIds.set(tiles, nextTileId++);
      key += `+tiles${tileIds.get(tiles)}`;
    }
    let m = materials.get(key);
    if (!m) materials.set(key, (m = build(q, !!cover, !cover && hazed)));
    return m;
  };
  let quality: DetailQuality = initial, wanted = true, ready = false, makingMs = 0;
  let want: GroundStyle | null = null, made = '', mixJob: Generator<void, void, void> | null = null, mixKey = '';
  const styleKey = (st: GroundStyle) => `${st.primary}|${st.secondaryMaterial ? st.secondary : 'rock'}|${st.craters ?? 1}`;
  function* remix(fields: DetailFields, st: GroundStyle): Generator<void, void, void> {
    const second: GroundFamily = st.secondaryMaterial ? st.secondary : 'rock';
    const out: { data: Uint16Array }[][] = [];
    for (const fam of [st.primary, second]) {
      const f = premix(fields, fam, st.craters ?? 1);
      yield;
      out.push(yield* halfMips(f, fields.size));
    }
    [texP, texS].forEach((t, i) => {
      const dst = t.mipmaps as unknown as { data: Uint16Array }[];
      out[i].forEach((m, k) => dst[k].data.set(m.data));
      t.needsUpdate = true;
    });
    blueP.value = GROUND_FAMILIES[st.primary][1][2];
    blueS.value = GROUND_FAMILIES[second][1][2];
    secondByMaterial.value = st.secondaryMaterial ? 1 : 0;
    made = styleKey(st);
    ready = true;
    on.value = wanted ? 1 : 0;
  }
  return {
    get material() {
      return get(wanted ? quality : 'off');
    },
    set(tex, colour, fl = 0, more = {}) {
      mapNode.value = tex ?? blank;
      mapBlur.value = tex ?? blank;
      mapMean.value = tex ?? blank;
      normNode.value = more.normal ?? flatNormal;
      tiles = more.tiles ?? null;
      tint.value.copy(colour);
      albFloor.value = fl;
    },
    patch(p) {
      r0.value = p.r0;
      if (cover && p.lat !== undefined) coverU.u.snowLine.value = snowLine(cover, p.lat);
      tanMask.value = Math.tan(p.maskRadius / p.R);
      maskR.value = p.maskRadius;
      fR.value = p.R;
      const f = patchFrame(p.lat ?? 0, p.lon ?? 0, p.r0);
      fC.value.set(...f.c); fE.value.set(...f.e); fN.value.set(...f.n); fU.value.set(...f.u);
      axes.value.set(p.detailAxes[0], p.detailAxes[1], p.detailAxes[2], p.detailAxes[3]);
    },
    hole(x, y, radius) {
      holeAt.value.set(x, y);
      holeR.value = radius;
    },
    style(st) {
      // The liquid's colour and roughness: uniforms (none: black, never drawn).
      const lq = st.liquid ?? null;
      seaCol.value.set(lq?.colour[0] ?? 0, lq?.colour[1] ?? 0, lq?.colour[2] ?? 0);
      seaRough.value = lq?.roughness ?? 0.1;
      seaF0.value = lq ? normalReflectance(lq) : 0.02;
      // The cover is uniforms only (and which material: the covered one, built once).
      const c = st.cover ?? null;
      hazed = !c && !!st.haze;
      photo.set(c ? LAMBERT : PHOTOMETRY[st.primary] ?? LAMBERT);
      if (c !== cover) {
        cover = c;
        coverR = st.radius ?? 1;
        coverSnow = st.secondaryMaterial === 'snow';
        if (c) coverU.set(c, coverR, coverSnow);
      }
      // Called every frame (main.ts updatePatch): a mix under way for this style carries on. (Until 2026-12-13 a second
      // call restarted it, so on a frame budget it never finished: no detail on any world, 45 s of making at Mars.)
      const k = styleKey(st);
      if (mixJob && mixKey === k) return;
      if (want && styleKey(want) === k) return;
      if (k === made) {
        // Back to the style already in the textures (a mix for another was under way and is dropped; it had written nothing).
        mixJob = null;
        want = null;
        ready = true;
        on.value = wanted ? 1 : 0;
        return;
      }
      want = st;
      mixJob = null;
    },
    sun(x, y, zz, light = 1) {
      sunDir.value.set(x, y, zz);
      sunLight.value = light;
    },
    step(ms) {
      const t0 = performance.now();
      const busy = () => performance.now() - t0 < ms;
      if (!sharedFields) {
        fieldsJob ??= detailFieldsJob();
        while (busy()) {
          const r = fieldsJob.next();
          if (r.done) {
            sharedFields = r.value;
            fieldsJob = null;
            break;
          }
        }
        if (!sharedFields) {
          makingMs += performance.now() - t0;
          return true;
        }
      }
      if (want && !mixJob) {
        if (styleKey(want) === made) want = null;
        else {
          // Until the new mix is in, no detail (the old body's would be wrong).
          on.value = 0;
          ready = false;
          mixJob = remix(sharedFields, want);
          mixKey = styleKey(want);
          want = null;
        }
      }
      if (mixJob) {
        while (busy()) {
          if (mixJob.next().done) {
            mixJob = null;
            break;
          }
        }
      }
      makingMs += performance.now() - t0;
      return !!mixJob || !!want;
    },
    detail(v) {
      wanted = v;
      on.value = v && ready ? 1 : 0;
    },
    quality(q) {
      quality = q;
    },
    grey(v) {
      greyOn.value = v ? 1 : 0;
    },
    albedoGain(g) {
      albGain.value = g;
    },
    tuneCover(o) {
      if (!cover) return null;
      const t = { ...cover, ...o, tints: { ...cover.tints, ...(o.tints ?? {}) } };
      coverU.set(t, coverR, coverSnow);
      return t;
    },
    info() {
      return { ready, quality, detail: wanted, makingMs: Math.round(makingMs), bytes: detailAtlasBytes(), fetches: FETCHES[quality] };
    },
  };
}
