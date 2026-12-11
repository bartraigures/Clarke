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
//   Slopes, not heights, are stored (dh/dx in metres per metre at any scale),
//   so the hardware's mip filtering averages them correctly and the normal
//   needs one fetch. They are sampled in four layers, tiles of 2048 m, 256 m,
//   32 m and 4 m (texels of 4 m, 0.5 m, 6 cm and 8 mm), each turned or
//   mirrored differently so no two line up, faded in by distance (the 4 m
//   tile only within 45 m of the eye, the 32 m one within 380 m, ...): a
//   band-limit on top of the mip chain that keeps grazing views from
//   shimmering and costs nothing up high.
//   What the ground is made of picks the mix (GROUND_FAMILIES): regolith
//   (craters, grit), bare rock (blocky grit, cracks; on slopes over ~20 deg),
//   ice (smooth, fractures, bluish where it faces from the sun), basalt
//   (ropy folds), dust (ripples), snow (soft drifts), soil. A body has a
//   first and second family (groundStyle), mixed per vertex by the patch's
//   `ground` attribute; on a base's apron the detail is laid flat.
//   Shadows: the crater field's height is marched three steps towards the
//   sun in the 256 m and 32 m layers, so a low sun throws long shadows into
//   bowls (beyond what the normal's own shading gives).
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
  attribute, dot, float, fract, length, max, mix, normalize, normalLocal, positionLocal, positionView, saturate, smoothstep, texture,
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

/** The layers: tile size (m), turned (swap axes), mirrored, offset (tiles), faded out between near and far (m from the eye), strength of slope and albedo. */
export const DETAIL_LAYERS = [
  { T: 2048, swap: false, fx: 1, fy: 1, ox: 0.13, oy: 0.71, near: 9000, far: 24000, amp: 0.5, alb: 0.7 },
  { T: 256, swap: true, fx: 1, fy: -1, ox: 0.37, oy: 0.19, near: 1200, far: 3200, amp: 0.7, alb: 0.5 },
  { T: 32, swap: false, fx: -1, fy: 1, ox: 0.61, oy: 0.43, near: 120, far: 380, amp: 0.75, alb: 0.4 },
  { T: 4, swap: true, fx: -1, fy: -1, ox: 0.83, oy: 0.07, near: 14, far: 45, amp: 0.55, alb: 0.3 },
] as const;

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

  // Craters: N(>r) = K r^-2 from 1.5 texels to 12% of the tile, covering the ground about once over.
  const rMin = 1.5 * (S / 512), rMax = 0.12 * S;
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
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const k = y * S + x, o = 4 * k;
      const c = slope(crater, x, y), p = slope(pebble, x, y), w = slope(ripple, x, y), k2 = slope(crack, x, y), rp = slope(rope, x, y);
      tex[0][o] = c[0]; tex[0][o + 1] = c[1]; tex[0][o + 2] = p[0]; tex[0][o + 3] = p[1];
      tex[1][o] = w[0]; tex[1][o + 1] = w[1]; tex[1][o + 2] = k2[0]; tex[1][o + 3] = k2[1];
      tex[2][o] = rp[0]; tex[2][o + 1] = rp[1]; tex[2][o + 2] = alb[k]; tex[2][o + 3] = crater[k] / S;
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
// What the ground is made of: the families and a body's two
// =====================================================================

export type GroundFamily = 'regolith' | 'rock' | 'ice' | 'basalt' | 'dust' | 'snow' | 'soil';

/** Per family: [crater, pebble, ripple, crack] and [ropes, albedo contrast, ice blue, spare]. */
export const GROUND_FAMILIES: Record<GroundFamily, [[number, number, number, number], [number, number, number, number]]> = {
  regolith: [[1.0, 0.55, 0, 0], [0, 0.22, 0, 0]],
  rock: [[0.25, 1.1, 0, 0.6], [0, 0.3, 0, 0]],
  ice: [[0.35, 0.15, 0, 0.9], [0, 0.1, 1, 0]],
  basalt: [[0.1, 0.6, 0, 0.35], [1.0, 0.18, 0, 0]],
  dust: [[0.3, 0.25, 1.0, 0], [0, 0.14, 0, 0]],
  snow: [[0.05, 0.1, 0.45, 0], [0, 0.05, 0.7, 0]],
  soil: [[0.15, 0.7, 0.1, 0.1], [0, 0.2, 0, 0]],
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
  /** The sun's direction in the patch's axes (x east, y north, z up), unit. */
  sun(x: number, y: number, z: number): void;
  /** The atlas, when made. */
  atlas(tex: THREE.DataTexture[]): void;
  /** Detail on or off (off: the plain globe colour and the patch's own normals). */
  detail(on: boolean): void;
  /** Debug: show only the detail's albedo and shading (grey ground). */
  grey(on: boolean): void;
}

/** Half-float RGBA 1 x 1 of zeros: a stand-in until the atlas is made (no detail). */
function zeros(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/**
 * The patch's material: the globe's map (u wrapped, so a patch across the
 * 180 deg seam reads the map's other edge) times its tint, with the detail
 * above; discards itself outside the patch's mask cone (the globe draws
 * there; globeMask makes the same test the other way). Compiled once: every
 * change is a uniform or a texture's value.
 */
export function groundMaterial(): GroundMaterial {
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blank.colorSpace = THREE.SRGBColorSpace; // as every globe map is: the shader is built once, with the conversion
  blank.needsUpdate = true;
  const map = texture(blank, vec2(fract(uv().x), uv().y));
  const tint = uniform(new THREE.Color(0xffffff));
  const z = zeros();
  // Every fetch of the atlas, with which of its three textures it reads (set when the atlas arrives).
  const fetches: [ReturnType<typeof texture>, number][] = [];
  const fetch = (i: number, at: Parameters<typeof texture>[1]) => {
    const t = texture(z, at);
    fetches.push([t, i]);
    return t;
  };
  const fam = (f: GroundFamily) => [new THREE.Vector4(...GROUND_FAMILIES[f][0]), new THREE.Vector4(...GROUND_FAMILIES[f][1])];
  const [p0, p1] = fam('regolith'), [s0, s1] = fam('rock'), [k0, k1] = fam('rock');
  const uP0 = uniform(p0), uP1 = uniform(p1), uS0 = uniform(s0), uS1 = uniform(s1), uR0 = uniform(k0), uR1 = uniform(k1);
  const axes = uniform(new THREE.Vector4(1, 0, 0, 1));
  const sunDir = uniform(new THREE.Vector3(0, 0, 1));
  const r0 = uniform(1), tanMask = uniform(1);
  const on = uniform(0), greyOn = uniform(0);

  const gnd = attribute('ground', 'vec4');
  const dxy = attribute('detail', 'vec2');
  const dist = length(positionView);
  // The mix for this point: first/second family, bare rock on slopes, laid flat on an apron.
  const w0 = mix(mix(vec4(uP0), vec4(uS0), gnd.x), vec4(uR0), gnd.y);
  const w1 = mix(mix(vec4(uP1), vec4(uS1), gnd.x), vec4(uR1), gnd.y);
  const flat = float(1).sub(gnd.z.mul(0.85));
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
    const a = fetch(0, q), b = fetch(1, q), c = fetch(2, q);
    const fade = float(1).sub(smoothstep(L.near, L.far, dist));
    const gx = a.x.mul(w0.x).add(a.z.mul(w0.y)).add(b.x.mul(w0.z)).add(b.z.mul(w0.w)).add(c.x.mul(w1.x));
    const gy = a.y.mul(w0.x).add(a.w.mul(w0.y)).add(b.y.mul(w0.z)).add(b.w.mul(w0.w)).add(c.y.mul(w1.x));
    // Back to the detail frame: undo the swap, then the mirror.
    const ux = (L.swap ? gy : gx).mul(L.fx), uy = (L.swap ? gx : gy).mul(L.fy);
    const k = fade.mul(L.amp);
    gu = gu.add(ux.mul(k));
    gv = gv.add(uy.mul(k));
    albedo = albedo.add(c.z.mul(fade).mul(L.alb));
    if (n === 1 || n === 2) {
      // Long shadows: march the crater field's height three steps towards the sun (tile units; the height is in tiles too).
      const sl = vec2(sunUV.x.mul(L.fx), sunUV.y.mul(L.fy));
      const s = L.swap ? vec2(sl.y, sl.x) : sl;
      const h0 = c.w;
      let occ = float(0) as unknown as N;
      for (const st of [2, 5, 10]) {
        const d = st / DETAIL_SIZE;
        const hq = fetch(2, q.add(s.mul(d)));
        occ = max(occ, smoothstep(0, 0.6 / DETAIL_SIZE, hq.w.sub(h0).sub(tanElev.mul(d))));
      }
      shadow = max(shadow, occ.mul(fade).mul(w0.x));
    }
  });
  const sunUp = smoothstep(-0.02, 0.05, sunDir.z);
  const gxL = gu.mul(axes.x).add(gv.mul(axes.z)), gyL = gu.mul(axes.y).add(gv.mul(axes.w));
  const strength = on.mul(flat);
  const nLocal = normalize(normalLocal.add(vec3(gxL.negate(), gyL.negate(), 0).mul(strength)));
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  material.normalNode = transformNormalToView(nLocal);
  const base = mix(map.rgb.mul(tint), vec3(0.5), greyOn);
  const albF = float(1).add(albedo.mul(w1.y).mul(strength)).clamp(0.35, 1.9);
  // Ice and snow: bluish where they turn from the sun.
  const away = saturate(float(1).sub(dot(nLocal, sunDir).mul(3))).mul(w1.z).mul(strength);
  const blue = mix(vec3(1), vec3(0.8, 0.9, 1.12), away);
  const shade = float(1).sub(shadow.mul(0.85).mul(sunUp).mul(strength));
  material.colorNode = vec4(base.mul(albF).mul(blue).mul(shade), float(1));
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
    style(s) {
      const [a, b] = fam(s.primary), [c, d] = fam(s.secondary);
      uP0.value.copy(a); uP1.value.copy(b); uS0.value.copy(c); uS1.value.copy(d);
    },
    sun(x, y, zz) {
      sunDir.value.set(x, y, zz);
    },
    atlas(tex) {
      for (const [node, i] of fetches) node.value = tex[i];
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
