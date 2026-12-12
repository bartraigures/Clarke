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
//   One small atlas, made here on the CPU at first use in time slices
//   (detailAtlasJob, seeded, deterministic): three 512 x 512 RGBA half-float
//   textures, each tileable, with their mip chains:
//     tex0  slopes of a crater field (bowls and rims, sizes to the power law,
//           most degraded, a few fresh) | slopes of pebbles and fine grit
//     tex1  slopes of ripples (wind ripples and dunes, asymmetric) | slopes of
//           cracks (two scales of polygonal fractures)
//     tex2  slopes of ropy flow folds (pahoehoe lobes) | albedo variation
//           (zero mean; fresh craters' bright halos) | the crater field's
//           height, for shadows
//   Slopes, not heights, are stored (dh/dx, each field scaled to unit RMS),
//   so the hardware's mip filtering averages them correctly and the normal
//   needs one fetch. They are sampled in four layers, tiles of 2048 m, 256 m,
//   32 m and 4 m (texels of 4 m, 0.5 m, 6 cm and 8 mm), each turned or
//   mirrored differently so no two line up. Each layer is two copies of its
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
  attribute, dFdx, dFdy, dot, float, floor, fract, length, max, mix, normalize, normalLocal, positionLocal, saturate, sin, smoothstep, texture,
  transformNormalToView, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { BodyDef } from '../sim/sol';
import { rangeBearing } from '../sim/surface';
import { worldOf, type Material } from '../sim/worldground';
import { rng } from '../sim/paintcore';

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
/** Light scattered back from the sunlit ground round about, as a share of the flat ground's own light: fills what the detail darkens. */
export const FILL = 0.15;
/** Shadow march taps, texels towards the sun. */
export const SHADOW_TAPS = [3, 8, 16] as const;
/** Stochastic tiling: the variant index is the albedo's mip `VARIANT_MIP`, read at 1/VARIANT_SPREAD of the layer's tile, times VARIANT_GAIN. */
export const VARIANT_MIP = 5, VARIANT_SPREAD = 3.7, VARIANT_GAIN = 5;
/** The offset (tiles) of variant i: as in the shader, sin(3 i), sin(7 i). */
export const variantOffset = (i: number): [number, number] => [Math.sin(3 * i), Math.sin(7 * i)];
/** How much of a layer is left at a footprint (m per pixel, along the longer axis, halved for the anisotropic filter). */
export const footprintFade = (T: number, fp: number) => 1 - smoothstepJs(T / 128, T / 24, 0.5 * fp);
function smoothstepJs(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// =====================================================================
// The atlas (CPU, pure: tested in grounddetail.test.ts)
// =====================================================================

export interface DetailFields {
  size: number;
  /** tex0, tex1, tex2: RGBA, size x size, row 0 at v = 0 (north increasing with the row). */
  tex: [Float32Array, Float32Array, Float32Array];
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
  const crack = new Float32Array(n), rope = new Float32Array(n), alb = new Float32Array(n);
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
      alb[k] = 0.6 * albLo(u, v) + 0.25 * albHi(u, v) + 0.12 * (speck() * 2 - 1) + 0.9 * craterAlb[k];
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
  return { size: S, tex };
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

/** The atlas as GPU textures (half float, own mip chains, repeating, trilinear and anisotropic). Made from detailFieldsJob, a slice at a time. */
export function* detailAtlasJob(size = DETAIL_SIZE): Generator<void, THREE.DataTexture[], void> {
  const fields: DetailFields = yield* detailFieldsJob(size);
  const out: THREE.DataTexture[] = [];
  for (const f of fields.tex) {
    const chain = mipChain(f, fields.size);
    yield;
    const mips: { data: Uint16Array; width: number; height: number }[] = [];
    for (const lv of chain) {
      const h = new Uint16Array(lv.data.length);
      for (let k = 0; k < h.length; k++) {
        h[k] = THREE.DataUtils.toHalfFloat(Math.max(-60000, Math.min(60000, lv.data[k])));
        if ((k & 65535) === 65535) yield;
      }
      mips.push({ data: h, width: lv.size, height: lv.size });
      yield;
    }
    const t = new THREE.DataTexture(mips[0].data, fields.size, fields.size, THREE.RGBAFormat, THREE.HalfFloatType);
    t.mipmaps = mips as unknown as THREE.DataTexture['mipmaps'];
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = false;
    t.anisotropy = 8;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    out.push(t);
  }
  return out;
}

/** GPU memory of the atlas, bytes: 3 textures x 4 channels x 2 bytes x size^2 x 4/3 for the mips. */
export const detailAtlasBytes = (size = DETAIL_SIZE) => Math.round(3 * 4 * 2 * size * size * (4 / 3));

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
}

/**
 * The detail at (x, y) m in the detail frame, for a family mix [w0, w1], a
 * pixel footprint `fp` (m), a sun (unit, x east, y north, z up), on flat
 * ground. Mip levels of the fields (mipChain) are needed for the variant
 * index; level 0 is sampled for the rest (fine for small footprints).
 */
export function cpuDetail(
  mips: { data: Float32Array; size: number }[][], w: [readonly number[], readonly number[]], x: number, y: number, fp: number,
  sun: readonly [number, number, number], apron = 0, variants = true,
): CpuDetail {
  const S = mips[0][0].size, [w0, w1] = w;
  let gu = 0, gv = 0, alb = 0, shadow = 0;
  const sunH = Math.max(1e-4, Math.hypot(sun[0], sun[1])), tanElev = sun[2] / sunH;
  DETAIL_LAYERS.forEach((L, n) => {
    const fade = footprintFade(L.T, fp) * (1 - (n < 2 ? 0.9 : 0.4) * apron);
    if (fade <= 0) return;
    const qx0 = (x / L.T) * L.fx, qy0 = (y / L.T) * L.fy;
    const qx = (L.swap ? qy0 : qx0) + L.ox, qy = (L.swap ? qx0 : qy0) + L.oy;
    const m5 = mips[2][VARIANT_MIP];
    const k = variants ? sampleField(m5.data, m5.size, qx / VARIANT_SPREAD, qy / VARIANT_SPREAD, 2) * VARIANT_GAIN + 64 : 64;
    const i = Math.floor(k), t = smoothstepJs(0.25, 0.75, k - i);
    const s0 = (u: number, v: number) => [0, 1, 2].map((tx) => [0, 1, 2, 3].map((c) => sampleField(mips[tx][0].data, S, u, v, c)));
    const oa = variantOffset(i), ob = variantOffset(i + 1);
    const A = s0(qx + oa[0], qy + oa[1]), B = s0(qx + ob[0], qy + ob[1]);
    const mixv = (tx: number, c: number) => A[tx][c] * (1 - t) + B[tx][c] * t;
    const gx = mixv(0, 0) * w0[0] + mixv(0, 2) * w0[1] + mixv(1, 0) * w0[2] + mixv(1, 2) * w0[3] + mixv(2, 0) * w1[0];
    const gy = mixv(0, 1) * w0[0] + mixv(0, 3) * w0[1] + mixv(1, 1) * w0[2] + mixv(1, 3) * w0[3] + mixv(2, 1) * w1[0];
    const ux = (L.swap ? gy : gx) * L.fx, uy = (L.swap ? gx : gy) * L.fy;
    gu += ux * L.amp * fade;
    gv += uy * L.amp * fade;
    alb += mixv(2, 2) * L.alb * fade;
    if (L.shadow) {
      const sx0 = (sun[0] / sunH) * L.fx, sy0 = (sun[1] / sunH) * L.fy;
      const sx = L.swap ? sy0 : sx0, sy = L.swap ? sx0 : sy0;
      const hk = L.amp * w0[0];
      let occA = 0, occB = 0;
      for (const st of SHADOW_TAPS) {
        const d = st / S;
        const ha = sampleField(mips[2][0].data, S, qx + oa[0] + sx * d, qy + oa[1] + sy * d, 3), hb = sampleField(mips[2][0].data, S, qx + ob[0] + sx * d, qy + ob[1] + sy * d, 3);
        occA = Math.max(occA, smoothstepJs(0, 1.5 / S, (ha - A[2][3]) * hk - tanElev * d));
        occB = Math.max(occB, smoothstepJs(0, 1.5 / S, (hb - B[2][3]) * hk - tanElev * d));
      }
      shadow = Math.max(shadow, (occA * (1 - t) + occB * t) * fade * (1 - apron));
    }
  });
  const g = Math.hypot(gu, gv), soft = 1 / Math.sqrt(1 + (g / SLOPE_SOFT) ** 2);
  gu *= soft;
  gv *= soft;
  shadow *= SHADOW_MAX;
  const nl = Math.hypot(gu, gv, 1);
  const lit = Math.max(0, (-gu * sun[0] - gv * sun[1] + sun[2]) / nl) * (1 - shadow), flat = Math.max(1e-3, sun[2]);
  const r = lit / flat;
  return { gx: gu, gy: gv, albedo: Math.min(1.9, Math.max(0.35, 1 + alb * w1[1])), shadow, light: r + FILL * Math.max(0, 1 - r) };
}

// =====================================================================
// What the ground is made of: the families and a body's two
// =====================================================================

export type GroundFamily = 'regolith' | 'rock' | 'ice' | 'basalt' | 'dust' | 'snow' | 'soil';

/** Per family: [crater, pebble, ripple, crack] and [ropes, albedo contrast, ice blue, spare]. */
export const GROUND_FAMILIES: Record<GroundFamily, [[number, number, number, number], [number, number, number, number]]> = {
  regolith: [[1.0, 0.5, 0, 0], [0, 0.12, 0, 0]],
  rock: [[0.3, 1.0, 0, 0.5], [0, 0.2, 0, 0]],
  ice: [[0.3, 0.15, 0, 0.8], [0, 0.08, 1, 0]],
  basalt: [[0.1, 0.5, 0, 0.3], [1.0, 0.12, 0, 0]],
  dust: [[0.25, 0.2, 1.0, 0], [0, 0.1, 0, 0]],
  snow: [[0.05, 0.1, 0.5, 0], [0, 0.04, 0.7, 0]],
  soil: [[0.15, 0.6, 0.1, 0.1], [0, 0.14, 0, 0]],
};

/** A body's ground: its first family, its second, and the material (worldground.ts) that marks the second. */
export interface GroundStyle {
  primary: GroundFamily;
  secondary: GroundFamily;
  secondaryMaterial: Material | null;
}

export function groundStyle(def: BodyDef): GroundStyle {
  const w = worldOf(def);
  const type = w?.type ?? 'airless';
  if (def.id === 'io') return { primary: 'basalt', secondary: 'rock', secondaryMaterial: null };
  switch (type) {
    case 'desert': return { primary: 'dust', secondary: 'ice', secondaryMaterial: 'ice' };
    case 'ice': return { primary: 'ice', secondary: 'snow', secondaryMaterial: null };
    case 'lava': return { primary: 'basalt', secondary: 'basalt', secondaryMaterial: null };
    case 'temperate': case 'ocean': return { primary: 'soil', secondary: 'snow', secondaryMaterial: 'snow' };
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
// The material
// =====================================================================

export interface GroundMaterial {
  material: THREE.MeshStandardMaterial;
  /** Follow the globe's map and tint. */
  set(tex: THREE.Texture | null, colour: THREE.Color): void;
  /** A new patch: its centre radius, mask, and detail axes. */
  patch(p: { r0: number; maskRadius: number; R: number; detailAxes: readonly number[] }): void;
  /** The body's families. */
  style(s: GroundStyle): void;
  /** The sun's direction in the patch's axes (x east, y north, z up), unit, and its light (three.js: intensity / pi). */
  sun(x: number, y: number, z: number, light?: number): void;
  /** The atlas, when made (copied into the material's own textures). */
  atlas(tex: THREE.DataTexture[]): void;
  /** Detail on or off (off: the plain globe colour and the patch's own normals). */
  detail(on: boolean): void;
  /** Debug: show only the detail's albedo and shading (grey ground). */
  grey(on: boolean): void;
}

/**
 * A texture made for the material from the start, at its final size, format,
 * filtering and mip count (zeros until the atlas is copied in). The shader is
 * compiled against it: a 1 x 1 stand-in with three's default NearestFilter
 * made three compile plain texel loads (textureLoad: no filtering, no mips),
 * which drew the detail as big square texels and let it alias.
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
  t.anisotropy = 8;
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

/**
 * The patch's material: the globe's map (u wrapped, so a patch across the
 * 180 deg seam reads the map's other edge) times its tint, with the detail
 * above (as cpuDetail); discards itself outside the patch's mask cone (the
 * globe draws there; globeMask makes the same test the other way). Fully
 * matte: no specular lobe (MeshPhysicalMaterial with specularIntensity 0),
 * as the landable globes are drawn (main.ts). Compiled once: every change is
 * a uniform or a texture's contents.
 */
export function groundMaterial(): GroundMaterial {
  const blank = blankMap();
  const map = texture(blank, vec2(fract(uv().x), uv().y));
  const tint = uniform(new THREE.Color(0xffffff));
  const atlasTex = [atlasTexture(), atlasTexture(), atlasTexture()];
  const fam = (f: GroundFamily) => [new THREE.Vector4(...GROUND_FAMILIES[f][0]), new THREE.Vector4(...GROUND_FAMILIES[f][1])];
  const [p0, p1] = fam('regolith'), [s0, s1] = fam('rock'), [k0, k1] = fam('rock');
  const uP0 = uniform(p0), uP1 = uniform(p1), uS0 = uniform(s0), uS1 = uniform(s1), uR0 = uniform(k0), uR1 = uniform(k1);
  const axes = uniform(new THREE.Vector4(1, 0, 0, 1));
  const sunDir = uniform(new THREE.Vector3(0, 0, 1));
  const sunLight = uniform(1);
  const r0 = uniform(1), tanMask = uniform(1);
  const on = uniform(0), greyOn = uniform(0);

  const gnd = attribute('ground', 'vec4');
  const dxy = attribute('detail', 'vec2');
  // The pixel's footprint on the ground, m (the longer axis).
  const fp = max(length(dFdx(dxy)), length(dFdy(dxy)));
  // The mix for this point: first/second family, bare rock on slopes.
  const w0 = mix(mix(vec4(uP0), vec4(uS0), gnd.x), vec4(uR0), gnd.y);
  const w1 = mix(mix(vec4(uP1), vec4(uS1), gnd.x), vec4(uR1), gnd.y);
  const apron = gnd.z;
  // Sun across the detail frame (for the shadow march), and its height.
  const sunH = length(vec2(sunDir.x, sunDir.y)).max(1e-4);
  const sunUV = vec2(axes.x.mul(sunDir.x).add(axes.y.mul(sunDir.y)), axes.z.mul(sunDir.x).add(axes.w.mul(sunDir.y))).div(sunH);
  const tanElev = sunDir.z.div(sunH);

  type N = THREE.Node<'float'>;
  let gu = float(0) as unknown as N, gv = float(0) as unknown as N, albedo = float(0) as unknown as N, shadow = float(0) as unknown as N;
  DETAIL_LAYERS.forEach((L, n) => {
    const q0 = dxy.div(L.T);
    const qf = vec2(q0.x.mul(L.fx), q0.y.mul(L.fy));
    const q = (L.swap ? vec2(qf.y, qf.x) : qf).add(vec2(L.ox, L.oy));
    // Derivatives of the continuous coordinates: the variants' offsets jump, these do not (no seams of wrong mip levels).
    const dqx = dFdx(q), dqy = dFdy(q);
    // Stochastic tiling: two offset copies of the tile, chosen and blended by a slow index (the albedo's mip 5 at 1/8 scale).
    const kk = texture(atlasTex[2], q.div(VARIANT_SPREAD)).level(float(VARIANT_MIP)).z.mul(VARIANT_GAIN).add(64);
    const vi = floor(kk), vt = smoothstep(0.25, 0.75, fract(kk));
    const qa = q.add(sin(vec2(3, 7).mul(vi))), qb = q.add(sin(vec2(3, 7).mul(vi.add(1))));
    const get = (i: number, at: typeof q) => texture(atlasTex[i], at).grad(dqx, dqy);
    const a = mix(get(0, qa), get(0, qb), vt), b = mix(get(1, qa), get(1, qb), vt);
    const ca = get(2, qa), cb = get(2, qb), c = mix(ca, cb, vt);
    const fade = float(1).sub(smoothstep(L.T / 128, L.T / 24, fp.mul(0.5))).mul(float(1).sub(apron.mul(n < 2 ? 0.9 : 0.4)));
    const gx = a.x.mul(w0.x).add(a.z.mul(w0.y)).add(b.x.mul(w0.z)).add(b.z.mul(w0.w)).add(c.x.mul(w1.x));
    const gy = a.y.mul(w0.x).add(a.w.mul(w0.y)).add(b.y.mul(w0.z)).add(b.w.mul(w0.w)).add(c.y.mul(w1.x));
    // Back to the detail frame: undo the swap, then the mirror.
    const ux = (L.swap ? gy : gx).mul(L.fx), uy = (L.swap ? gx : gy).mul(L.fy);
    const k = fade.mul(L.amp);
    gu = gu.add(ux.mul(k));
    gv = gv.add(uy.mul(k));
    albedo = albedo.add(c.z.mul(fade).mul(L.alb));
    if (L.shadow) {
      // Cast shadows: march the crater field's height towards the sun (tile units, at the same scale as the slopes), soft.
      const sl = vec2(sunUV.x.mul(L.fx), sunUV.y.mul(L.fy));
      const sv = L.swap ? vec2(sl.y, sl.x) : sl;
      const hk = w0.x.mul(L.amp);
      let occA = float(0) as unknown as N, occB = float(0) as unknown as N;
      for (const st of SHADOW_TAPS) {
        const d = st / DETAIL_SIZE;
        const ha = texture(atlasTex[2], qa.add(sv.mul(d))).grad(dqx, dqy).w, hb = texture(atlasTex[2], qb.add(sv.mul(d))).grad(dqx, dqy).w;
        occA = max(occA, smoothstep(0, 1.5 / DETAIL_SIZE, ha.sub(ca.w).mul(hk).sub(tanElev.mul(d))));
        occB = max(occB, smoothstep(0, 1.5 / DETAIL_SIZE, hb.sub(cb.w).mul(hk).sub(tanElev.mul(d))));
      }
      shadow = max(shadow, mix(occA, occB, vt).mul(fade).mul(float(1).sub(apron)));
    }
  });
  const sunUp = smoothstep(-0.02, 0.05, sunDir.z);
  // To the patch's axes, scaled, then eased below SLOPE_SOFT.
  const gxL0 = gu.mul(axes.x).add(gv.mul(axes.z)).mul(on), gyL0 = gu.mul(axes.y).add(gv.mul(axes.w)).mul(on);
  const soft = float(1).div(float(1).add(gxL0.mul(gxL0).add(gyL0.mul(gyL0)).div(SLOPE_SOFT * SLOPE_SOFT)).sqrt());
  const gxL = gxL0.mul(soft), gyL = gyL0.mul(soft);
  const nLocal = normalize(normalLocal.add(vec3(gxL.negate(), gyL.negate(), 0)));
  const material = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, specularIntensity: 0 });
  material.normalNode = transformNormalToView(nLocal);
  const base = mix(map.rgb.mul(tint), vec3(0.5), greyOn);
  const albF = float(1).add(albedo.mul(w1.y).mul(on)).clamp(0.35, 1.9);
  // Ice and snow: bluish where they turn from the sun.
  const away = saturate(float(1).sub(dot(nLocal, sunDir).mul(3))).mul(w1.z).mul(on);
  const blue = mix(vec3(1), vec3(0.85, 0.92, 1.08), away);
  const shadowed = shadow.mul(SHADOW_MAX).mul(sunUp).mul(on);
  const colour = base.mul(albF).mul(blue).mul(float(1).sub(shadowed));
  material.colorNode = vec4(colour, float(1));
  // The light the sunlit ground round about scatters back: fills what the detail darkens (never black), adds nothing to flat lit ground.
  const flatL = max(dot(normalLocal, sunDir), 0);
  const ratio = max(dot(nLocal, sunDir), 0).mul(float(1).sub(shadowed)).div(flatL.max(0.02));
  material.emissiveNode = base.mul(albF).mul(sunLight).mul(flatL).mul(FILL).mul(saturate(float(1).sub(ratio))).mul(on);
  // The patch is drawn inside the cone round its centre; the globe outside it (globeMask).
  const across = length(vec2(positionLocal.x, positionLocal.y));
  material.maskNode = across.lessThan(positionLocal.z.add(r0).mul(tanMask));

  let ready = false, wanted = true;
  return {
    material,
    set(tex, colour) {
      map.value = tex ?? blank;
      tint.value.copy(colour);
    },
    patch(p) {
      r0.value = p.r0;
      tanMask.value = Math.tan(p.maskRadius / p.R);
      axes.value.set(p.detailAxes[0], p.detailAxes[1], p.detailAxes[2], p.detailAxes[3]);
    },
    style(st) {
      const [a, b] = fam(st.primary), [c, d] = fam(st.secondary);
      uP0.value.copy(a); uP1.value.copy(b); uS0.value.copy(c); uS1.value.copy(d);
    },
    sun(x, y, zz, light = 1) {
      sunDir.value.set(x, y, zz);
      sunLight.value = light;
    },
    atlas(tex) {
      tex.forEach((t, i) => {
        const dst = atlasTex[i].mipmaps as unknown as { data: Uint16Array }[], src = t.mipmaps as unknown as { data: Uint16Array }[];
        src.forEach((m, k) => dst[k].data.set(m.data));
        atlasTex[i].needsUpdate = true;
      });
      ready = true;
      on.value = wanted ? 1 : 0;
    },
    detail(v) {
      wanted = v;
      on.value = v && ready ? 1 : 0;
    },
    grey(v) {
      greyOn.value = v ? 1 : 0;
    },
  };
}
