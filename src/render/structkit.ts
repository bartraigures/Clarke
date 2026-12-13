// Shared parts for the big built things (stations, carriers, surface bases):
// procedural surface pictures made as pure pixel functions (testable without
// a browser), the textures and PBR materials made from them, metre-scaled
// primitive geometry, and a merger that gathers every part drawn in one
// material into a single mesh.
//
// Scale. All UVs are in METRES, so every texture states the size it covers
// (texture.repeat = 1 / metres) and a 4 m hull plate is 4 m on a 400 m spoke
// and on a 4 km ring alike. Large-scale wear (soot, sun-fading, patch
// repairs) is baked into vertex colours from 3-D noise at 60 to 400 m, so a
// tile that repeats every 16 m never shows as a grid from afar; up close the
// tile itself carries plates, seams, fasteners, hatches and chips. Every
// texture is mipmapped and anisotropic, so window rows and seams fade to
// their average (a soft glow band, a uniform tone) rather than shimmering.
//
// Paint is kept matte and of moderate albedo (no pure white): a ship's own
// floodlights at a few metres are many times brighter than the sun.
import * as THREE from 'three/webgpu';
import { releaseTextureAfterUpload } from './release';

// ---------------------------------------------------------------- numbers

export function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Hash of integer lattice coordinates to [0, 1). */
export function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1440670441) ^ Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * (3 - 2 * t);
const mod = (a: number, n: number) => a - Math.floor(a / n) * n;

/** Value noise in 2-D, periodic with integer period (px, py) in lattice units. 0..1. */
export function pnoise(x: number, y: number, px: number, py: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = fade(x - xi), fy = fade(y - yi);
  const x0 = mod(xi, px), x1 = mod(xi + 1, px), y0 = mod(yi, py), y1 = mod(yi + 1, py);
  const a = hash3(x0, y0, 0, seed), b = hash3(x1, y0, 0, seed), c = hash3(x0, y1, 0, seed), d = hash3(x1, y1, 0, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Fractal periodic noise: `oct` octaves starting at period (px, py). About 0..1. */
export function pfbm(x: number, y: number, px: number, py: number, oct: number, seed: number): number {
  let s = 0, amp = 0.5, tot = 0;
  for (let o = 0; o < oct; o++) {
    s += amp * pnoise(x, y, px, py, seed + o * 101);
    tot += amp;
    x *= 2; y *= 2; px *= 2; py *= 2; amp *= 0.5;
  }
  return s / tot;
}

/**
 * Fractal noise over a tile of T metres, `perM` cells a metre at its coarsest
 * octave, tabulated once and read back by bilinear lookup (much quicker than
 * evaluating per pixel). Returns a sampler of (x, y) in metres; periodic.
 */
export function field(T: [number, number], perM: number, oct: number, seed: number): (x: number, y: number) => number {
  oct = Math.max(1, oct);
  const px = Math.max(1, Math.round(T[0] * perM)), py = Math.max(1, Math.round(T[1] * perM));
  const nx = px * 2 ** oct, ny = py * 2 ** oct;
  const tab = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) tab[j * nx + i] = pfbm((i / nx) * px, (j / ny) * py, px, py, oct, seed);
  const sx = nx / T[0], sy = ny / T[1];
  return (x, y) => {
    let u = x * sx, v = y * sy;
    u -= Math.floor(u / nx) * nx;
    v -= Math.floor(v / ny) * ny;
    const i0 = u | 0, j = v | 0, fu = u - i0, fv = v - j;
    const i1 = i0 + 1 >= nx ? 0 : i0 + 1, j0 = j * nx, j1 = (j + 1 >= ny ? 0 : j + 1) * nx;
    const a = tab[j0 + i0], b = tab[j0 + i1], c = tab[j1 + i0], d = tab[j1 + i1];
    return a + (b - a) * fu + (c - a) * fv + (a - b - c + d) * fu * fv;
  };
}

/** Value noise in 3-D (not periodic), 0..1. */
export function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = fade(x - xi), fy = fade(y - yi), fz = fade(z - zi);
  let s = 0;
  for (let k = 0; k < 8; k++) {
    const dx = k & 1, dy = (k >> 1) & 1, dz = (k >> 2) & 1;
    s += hash3(xi + dx, yi + dy, zi + dz, seed) * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
  }
  return s;
}

/** Math.hypot is slow in hot loops. */
const len2 = (a: number, b: number) => Math.sqrt(a * a + b * b);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (e0: number, e1: number, v: number) => fade(clamp01((v - e0) / (e1 - e0)));

// ---------------------------------------------------------------- pixel pictures

/** An RGBA8 picture, rows from v = 0. */
export interface Pixels { width: number; height: number; data: Uint8Array }

/** Everything a PBR surface needs, made on one tile. Values 0..1; colour is display (sRGB) values. */
export interface SurfaceSet {
  width: number;
  height: number;
  /** Metres the tile covers across and down. */
  size: [number, number];
  albedo: Pixels;
  normal: Pixels;
  /** R occlusion (1), G roughness, B metalness: as three.js reads roughnessMap and metalnessMap. */
  orm: Pixels;
  emissive?: Pixels;
  /** Relief, m, for tests. */
  relief: Float32Array;
}

function pixels(width: number, height: number): Pixels {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

/** Per-pixel painter for a tileable surface: f(x, y) in metres sets colour, height, roughness, metalness and glow. */
export interface Texel { r: number; g: number; b: number; h: number; rough: number; metal: number; er: number; eg: number; eb: number }

export function paintSet(width: number, height: number, size: [number, number], f: (x: number, y: number, t: Texel) => void, glow = false): SurfaceSet {
  const albedo = pixels(width, height), orm = pixels(width, height), emissive = glow ? pixels(width, height) : undefined;
  const hgt = new Float32Array(width * height);
  const t: Texel = { r: 0, g: 0, b: 0, h: 0, rough: 0, metal: 0, er: 0, eg: 0, eb: 0 };
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      t.r = t.g = t.b = 0.5; t.h = 0; t.rough = 0.6; t.metal = 0; t.er = t.eg = t.eb = 0;
      f(((i + 0.5) / width) * size[0], ((j + 0.5) / height) * size[1], t);
      const k = j * width + i, q = 4 * k;
      albedo.data[q] = Math.round(clamp01(t.r) * 255);
      albedo.data[q + 1] = Math.round(clamp01(t.g) * 255);
      albedo.data[q + 2] = Math.round(clamp01(t.b) * 255);
      albedo.data[q + 3] = 255;
      orm.data[q] = 255;
      orm.data[q + 1] = Math.round(clamp01(t.rough) * 255);
      orm.data[q + 2] = Math.round(clamp01(t.metal) * 255);
      orm.data[q + 3] = 255;
      if (emissive) {
        emissive.data[q] = Math.round(clamp01(t.er) * 255);
        emissive.data[q + 1] = Math.round(clamp01(t.eg) * 255);
        emissive.data[q + 2] = Math.round(clamp01(t.eb) * 255);
        emissive.data[q + 3] = 255;
      }
      hgt[k] = t.h;
    }
  }
  const pxPerM = width / size[0];
  return { width, height, size, albedo, normal: normalFromHeight(hgt, width, height, pxPerM), orm, emissive, relief: hgt };
}

/**
 * A tangent-space normal map from a tileable height field (metres of relief),
 * wrapping at the edges. `pxPerM` converts the slope to metres per metre.
 */
export function normalFromHeight(h: Float32Array, w: number, hh: number, pxPerM: number): Pixels {
  const out = pixels(w, hh);
  for (let j = 0; j < hh; j++) {
    for (let i = 0; i < w; i++) {
      const l = h[j * w + (i ? i - 1 : w - 1)], r = h[j * w + (i < w - 1 ? i + 1 : 0)];
      const u = h[(j ? j - 1 : hh - 1) * w + i], d = h[(j < hh - 1 ? j + 1 : 0) * w + i];
      // Slope in metres per metre; v grows with j, which three.js reads as the texture's +v.
      let nx = -((r - l) * pxPerM) / 2, ny = -((d - u) * pxPerM) / 2, nz = 1;
      const m = Math.sqrt(nx * nx + ny * ny + 1);
      nx /= m; ny /= m; nz /= m;
      const q = 4 * (j * w + i);
      out.data[q] = Math.round((nx * 0.5 + 0.5) * 255);
      out.data[q + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out.data[q + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out.data[q + 3] = 255;
    }
  }
  return out;
}

/** The picture at half size each way (2 x 2 box filter), for maps that need less detail than the colour. */
export function halve(p: Pixels): Pixels {
  const w = p.width >> 1, h = p.height >> 1, out = pixels(w, h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      for (let c = 0; c < 4; c++) {
        const a = 4 * (2 * j * p.width + 2 * i) + c, b = a + 4 * p.width;
        out.data[4 * (j * w + i) + c] = (p.data[a] + p.data[a + 4] + p.data[b] + p.data[b + 4] + 2) >> 2;
      }
    }
  }
  return out;
}

/**
 * Painted hull plating, 16 m square: 4 x 2 m plates in staggered courses with
 * recessed seams, fastener rows a hand-span apart, the odd access hatch,
 * louvred vent and doubler patch, soot and wear, paint chipped to bare metal
 * at edges. Neutral light grey: the material's colour gives the paint.
 */
export function platingSet(px = 1024, seed = 11): SurfaceSet {
  const T = 16;
  const grimeF = field([T, T], 0.25, 4, seed + 7), chipF = field([T, T], 3, 3, seed + 13);
  return paintSet(px, px, [T, T], (x, y, t) => {
    const row = Math.floor(y / 2), off = row % 2 ? 2 : 0;
    const xs = mod(x + off, T), col = Math.floor(xs / 4);
    const u = xs - col * 4, v = y - row * 2; // inside the plate, metres
    const id = hash3(row, col, 1, seed), id2 = hash3(row, col, 2, seed);
    const seam = Math.min(u, 4 - u, v, 2 - v);
    let h = -0.004 * (1 - smooth(0.006, 0.018, seam));
    // Fasteners: rows 6 cm in from each seam, every 15 cm.
    const fu = Math.min(u, 4 - u), fv = Math.min(v, 2 - v);
    const along = (s: number) => Math.abs(mod(s, 0.15) - 0.075);
    const dRow = len2(fv - 0.06, along(u)), dCol = len2(fu - 0.06, along(v));
    const fast = Math.min(fv > 0.03 ? dRow : 9, fu > 0.03 ? dCol : 9);
    if (fast < 0.011) h += 0.002 * (1 - fast / 0.011);
    let base = 0.8 + 0.05 * (id - 0.5), rough = 0.58 + 0.12 * id2, metal = 0;
    // Hatches, vents and doublers, one plate in so many.
    const cu = u - 2, cv = v - 1;
    if (id < 0.07) {
      const e = Math.max(Math.abs(cu) - 0.45, Math.abs(cv) - 0.45);
      if (Math.abs(e) < 0.012) h -= 0.004;
      if (e < 0) base *= 0.96;
      for (const [bx, by] of [[-0.38, -0.38], [0.38, -0.38], [-0.38, 0.38], [0.38, 0.38]]) if (len2(cu - bx, cv - by) < 0.018) h += 0.003;
    } else if (id < 0.11) {
      if (Math.abs(cu) < 0.7 && Math.abs(cv) < 0.4) {
        const slot = mod(cv + 0.4, 0.1);
        h -= slot < 0.05 ? 0.006 * Math.sin((slot / 0.05) * Math.PI) : 0;
        base *= 0.7;
        rough = 0.75;
      }
    } else if (id < 0.16) {
      const e = Math.max(Math.abs(cu + 0.6) - 0.9, Math.abs(cv) - 0.6);
      if (e < 0) { h += 0.003; base *= 1.03; }
      if (Math.abs(e) < 0.008) h -= 0.002;
    }
    // Soot and wear: low-frequency grime, streaked across the courses.
    const grime = grimeF(x, y * 2);
    const g = smooth(0.45, 0.85, grime);
    base *= 1 - 0.16 * g;
    rough += 0.12 * g;
    // Chips to bare metal near seams and plate corners.
    const chip = chipF(x, y);
    if (chip > 0.68 + 0.5 * smooth(0, 0.08, seam)) {
      base = 0.46; rough = 0.32; metal = 0.85; h -= 0.0008;
    }
    t.r = base; t.g = base * 0.995; t.b = base * 0.985;
    t.h = h; t.rough = rough; t.metal = metal;
  });
}

/** How the windows of one room are lit: warm, cool, dim, or dark. */
function roomLight(r: number): [number, number, number] {
  if (r < 0.42) return [1, 0.74, 0.46];
  if (r < 0.54) return [0.66, 0.8, 1];
  if (r < 0.64) return [0.45, 0.33, 0.22];
  return [0, 0, 0];
}

/**
 * Habitat wall with windows, 64 m across by 16 m (four 4 m decks): a row of
 * 1.1 x 0.75 m windows every 2 m on each deck, in frames, the rooms behind
 * them lit warm, cool, dim or dark in runs of two to five. Glass is dark and
 * glossy; the glow is in `emissive`.
 */
export function windowSet(w = 2048, h = 512, seed = 23): SurfaceSet {
  const W = 64, H = 16, DECK = 4, PITCH = 2;
  // Rooms: a run of windows sharing a light, per deck.
  const rooms: number[][] = [];
  for (let d = 0; d < H / DECK; d++) {
    const row: number[] = [];
    let k = 0;
    while (k < W / PITCH) {
      const len = 2 + Math.floor(hash3(d, k, 3, seed) * 4), light = hash3(d, k, 4, seed);
      for (let q = 0; q < len && k < W / PITCH; q++, k++) row.push(light);
    }
    rooms.push(row);
  }
  const toneF = field([W, H], 0.25, 3, seed);
  return paintSet(w, h, [W, H], (x, y, t) => {
    const deck = Math.floor(y / DECK), dv = y - deck * DECK;
    const slot = Math.floor(x / PITCH), du = x - slot * PITCH - PITCH / 2;
    const wv = dv - 1.9; // window centre 1.9 m above the deck line
    const ew = Math.max(Math.abs(du) - 0.55, Math.abs(wv) - 0.375); // <0 inside the glass
    const frame = Math.max(Math.abs(du) - 0.7, Math.abs(wv) - 0.5);
    let base = 0.7 - 0.06 * toneF(x, y);
    let hh = 0, rough = 0.6, metal = 0;
    // Deck seams and a frame every 8 m.
    if (Math.min(dv, DECK - dv) < 0.02 || Math.abs(mod(x, 8) - 4) > 3.985) hh -= 0.004;
    if (frame < 0 && ew >= 0) { hh = 0.012; base *= 0.62; rough = 0.45; metal = 0.6; }
    if (ew < 0) {
      hh = -0.03;
      const [lr, lg, lb] = roomLight(rooms[deck][slot]);
      // Light falls off towards the frame; a sill shadow at the bottom.
      const v = smooth(0, 0.12, -ew) * (0.75 + 0.25 * smooth(-0.375, 0.2, wv));
      const k = 0.8 + 0.2 * hash3(deck, slot, 9, seed);
      t.er = lr * v * k; t.eg = lg * v * k; t.eb = lb * v * k;
      base = 0.05; rough = 0.08; metal = 0;
    }
    t.r = base; t.g = base; t.b = base * 0.99;
    t.h = hh; t.rough = rough; t.metal = metal;
  }, true);
}

/** Multi-layer insulation blanket, 4 m square: crinkled film with stitched seams every 2 m and taped joints. Pale; the material's colour gives gold or silver. */
export function foilSet(px = 512, seed = 31): SurfaceSet {
  const T = 4;
  const aF = field([T, T], 2, 3, seed), bF = field([T, T], 5, 2, seed + 1);
  return paintSet(px, px, [T, T], (x, y, t) => {
    // Creases: ridged noise at two scales.
    const a = Math.abs(aF(x, y) - 0.5);
    const b = Math.abs(bF(x, y) - 0.5);
    let h = 0.012 * (0.5 - a) + 0.005 * (0.5 - b);
    const su = Math.abs(mod(x, 2) - 1), sv = Math.abs(mod(y, 2) - 1);
    const seam = Math.min(1 - su, 1 - sv); // distance to a 2 m seam
    let base = 0.76 + 0.12 * (0.5 - a), rough = 0.28 + 0.25 * b, metal = 1;
    if (seam < 0.025) {
      h = 0.002;
      // Stitches every 3 cm.
      const along = 1 - su < 0.025 ? y : x;
      if (mod(along, 0.03) < 0.015) h += 0.0015;
      base = 0.7; rough = 0.5;
    }
    if (Math.abs(mod(x + 0.5, 2) - 1) < 0.05 && Math.abs(mod(y, 1) - 0.5) < 0.12) { base = 0.9; rough = 0.2; h = 0.001; } // tape
    t.r = t.g = t.b = base;
    t.h = h; t.rough = rough; t.metal = metal;
  });
}

/**
 * Radiator panel, 8 m square: coolant tubes every 0.5 m running down v with
 * fins between, cross-stiffeners every 2 m and a panel joint at the edge.
 * Emissive: the tubes glow and the fins less (for radiators run hot).
 */
export function radiatorSet(px = 512, seed = 41): SurfaceSet {
  const T = 8;
  const soilF = field([T, T], 0.5, 3, seed);
  return paintSet(px, px, [T, T], (x, y, t) => {
    const tu = Math.abs(mod(x, 0.5) - 0.25); // distance from a tube's centre line
    let h = 0, base = 0.6, rough = 0.55;
    if (tu < 0.035) h = 0.02 * Math.sqrt(1 - (tu / 0.035) ** 2);
    if (Math.abs(mod(y, 2) - 1) > 0.97) h = Math.max(h, 0.012);
    if (Math.min(x, T - x) < 0.04) { h = -0.01; base = 0.35; }
    const soil = soilF(x, y);
    base *= 1 - 0.18 * smooth(0.4, 0.8, soil);
    const heat = tu < 0.035 ? 1 : 0.35 + 0.2 * soil;
    t.r = base; t.g = base; t.b = base * 1.02;
    t.h = h; t.rough = rough + 0.1 * soil; t.metal = 0.1;
    t.er = heat; t.eg = heat * 0.35; t.eb = heat * 0.18;
  }, true);
}

/** Photovoltaic blanket, 2 m square: 16 cm cells in a dark blue glass, silver bus lines, a frame seam. */
export function solarSet(px = 256, seed = 51): SurfaceSet {
  const T = 2;
  return paintSet(px, px, [T, T], (x, y, t) => {
    const cu = mod(x, 0.16), cv = mod(y, 0.16);
    const gap = Math.min(cu, 0.16 - cu, cv, 0.16 - cv) < 0.006;
    const bus = Math.abs(cu - 0.08) < 0.003 || Math.abs(cu - 0.04) < 0.0015 || Math.abs(cu - 0.12) < 0.0015;
    const id = hash3(Math.floor(x / 0.16), Math.floor(y / 0.16), 0, seed);
    if (gap) { t.r = 0.75; t.g = 0.76; t.b = 0.78; t.rough = 0.5; t.metal = 0.4; t.h = -0.001; }
    else if (bus) { t.r = 0.55; t.g = 0.56; t.b = 0.58; t.rough = 0.35; t.metal = 0.8; t.h = 0.0005; }
    else { const v = 0.12 + 0.03 * id; t.r = v * 0.6; t.g = v * 0.75; t.b = v * 1.5; t.rough = 0.12; t.metal = 0.2; t.h = 0; }
    if (Math.min(x, T - x, y, T - y) < 0.02) { t.r = t.g = t.b = 0.5; t.metal = 0.7; t.h = 0.002; }
  });
}

/** Regolith grain, 4 m square: pebbles and footprint-scale lumps, mid grey (the material gives the world's colour). */
export function regolithSet(px = 512, seed = 61): SurfaceSet {
  const T = 4;
  const nF = field([T, T], 1, 5, seed), pF = field([T, T], 12, 0, seed + 3), fF = field([T, T], 40, 0, seed + 5);
  return paintSet(px, px, [T, T], (x, y, t) => {
    const n = nF(x, y);
    const pebble = pF(x, y);
    let h = 0.03 * (n - 0.5) + (pebble > 0.82 ? 0.01 * (pebble - 0.82) / 0.18 : 0);
    const fine = fF(x, y);
    const v = 0.9 + 0.2 * (n - 0.5) + (pebble > 0.82 ? 0.06 : 0) - 0.05 * fine;
    h += 0.002 * fine;
    t.r = v * 0.62; t.g = v * 0.62; t.b = v * 0.62;
    t.h = h; t.rough = 0.95; t.metal = 0;
  });
}

// ---------------------------------------------------------------- lettering

/** Stencil digits as polylines in a unit cell (x across 0..1, y down 0..1). */
const GLYPH: Record<string, [number, number][][]> = (() => {
  const six: [number, number][] = [[0.75, 0.05], [0.4, 0.05], [0.15, 0.4], [0.15, 0.8], [0.3, 0.95], [0.7, 0.95], [0.85, 0.8], [0.85, 0.6], [0.7, 0.45], [0.3, 0.45], [0.15, 0.55]];
  return {
    '0': [[[0.3, 0.05], [0.7, 0.05], [0.85, 0.2], [0.85, 0.8], [0.7, 0.95], [0.3, 0.95], [0.15, 0.8], [0.15, 0.2], [0.3, 0.05]]],
    '1': [[[0.28, 0.22], [0.55, 0.05], [0.55, 0.95]]],
    '2': [[[0.15, 0.2], [0.3, 0.05], [0.7, 0.05], [0.85, 0.2], [0.85, 0.38], [0.15, 0.95], [0.87, 0.95]]],
    '3': [[[0.15, 0.05], [0.85, 0.05], [0.48, 0.42], [0.68, 0.42], [0.85, 0.58], [0.85, 0.8], [0.7, 0.95], [0.3, 0.95], [0.13, 0.82]]],
    '4': [[[0.68, 0.95], [0.68, 0.05], [0.13, 0.68], [0.9, 0.68]]],
    '5': [[[0.85, 0.05], [0.2, 0.05], [0.17, 0.45], [0.65, 0.42], [0.85, 0.58], [0.85, 0.8], [0.7, 0.95], [0.3, 0.95], [0.13, 0.82]]],
    '6': [six],
    '7': [[[0.13, 0.05], [0.87, 0.05], [0.87, 0.18], [0.4, 0.95]]],
    '8': [
      [[0.3, 0.05], [0.7, 0.05], [0.82, 0.17], [0.82, 0.33], [0.7, 0.45], [0.3, 0.45], [0.18, 0.33], [0.18, 0.17], [0.3, 0.05]],
      [[0.28, 0.45], [0.72, 0.45], [0.85, 0.58], [0.85, 0.82], [0.72, 0.95], [0.28, 0.95], [0.15, 0.82], [0.15, 0.58], [0.28, 0.45]],
    ],
    '9': [six.map(([x, y]) => [1 - x, 1 - y] as [number, number])],
  };
})();

/** Width of a glyph cell as a fraction of its height. */
export const GLYPH_ASPECT = 0.62;

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? clamp01(((px - ax) * dx + (py - ay) * dy) / l) : 0;
  return len2(px - ax - t * dx, py - ay - t * dy);
}

/** Coverage (0..1) of a digit at a point in its cell (x 0..GLYPH_ASPECT, y 0..1, in heights), stroke `stroke` heights wide, `aa` heights of soft edge. */
export function glyphCoverage(ch: string, x: number, y: number, stroke = 0.14, aa = 0.01): number {
  const lines = GLYPH[ch];
  if (!lines) return 0;
  let d = Infinity;
  const gx = x / GLYPH_ASPECT;
  for (const line of lines) {
    for (let k = 1; k < line.length; k++) {
      const [ax, ay] = line[k - 1], [bx, by] = line[k];
      d = Math.min(d, segDist(gx * GLYPH_ASPECT, y, ax * GLYPH_ASPECT, ay, bx * GLYPH_ASPECT, by));
    }
  }
  return clamp01((stroke / 2 - d) / aa + 0.5);
}

/**
 * The ten digits side by side, each cell `cell` px high and GLYPH_ASPECT as
 * wide, light paint on a transparent ground (alpha = coverage), for number
 * decals: digit n covers u from n/10 to (n+1)/10.
 */
export function digitAtlas(cell = 128): Pixels {
  const cw = Math.round(cell * GLYPH_ASPECT), out = pixels(cw * 10, cell);
  for (let n = 0; n < 10; n++) {
    for (let j = 0; j < cell; j++) {
      for (let i = 0; i < cw; i++) {
        // A margin so mipmaps of neighbouring digits do not bleed.
        const x = ((i + 0.5) / cw) * GLYPH_ASPECT, y = (j + 0.5) / cell;
        const c = glyphCoverage(String(n), (x - 0.5 * GLYPH_ASPECT) * 1.15 + 0.5 * GLYPH_ASPECT, (y - 0.5) * 1.15 + 0.5, 0.15, 1.2 / cell);
        const q = 4 * (j * cw * 10 + n * cw + i);
        out.data[q] = out.data[q + 1] = out.data[q + 2] = 255;
        out.data[q + 3] = Math.round(c * 255);
      }
    }
  }
  return out;
}

/**
 * A docking ranging target, `radius` metres, as albedo and glow pictures:
 * matte charcoal ground with plate seams, rings every 10 m in mid-grey paint
 * (dashed at the odd tens) with their radius beside them, a cross to line up
 * on with a lamp every 5 m (the "up" arm's lamps green, the others white), an
 * amber arrow on the up arm, and a yellow and black collar 4 to 8 m out.
 * Mid-grey, not white, so a ship's floodlights at close range do not blow it
 * out; the lamps carry it in the dark. Up is -v (the top of the picture).
 */
export function targetPixels(px = 1024, radius = 60): { albedo: Pixels; glow: Pixels } {
  const albedo = pixels(px, px), glow = pixels(px, px);
  const M = (2 * radius) / px; // metres per pixel
  const PAINT = 0.5, GROUND = 0.16, AMBER: [number, number, number] = [0.72, 0.42, 0.12], YEL: [number, number, number] = [0.62, 0.5, 0.12];
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      const x = (i + 0.5) * M - radius, y = (j + 0.5) * M - radius; // y down
      const r = len2(x, y), a = Math.atan2(y, x);
      const n = hash3(Math.floor((x + 1000) / 4), Math.floor((y + 1000) / 4), 0, 77);
      let c: [number, number, number] = [GROUND * (0.95 + 0.1 * n), GROUND * (0.95 + 0.1 * n), GROUND * (0.97 + 0.1 * n)];
      if (Math.abs(mod(x, 4) - 2) > 1.95 || Math.abs(mod(y, 4) - 2) > 1.95) c = [GROUND * 0.7, GROUND * 0.7, GROUND * 0.7];
      // Rings.
      for (let R = 10; R < radius; R += 10) {
        if (Math.abs(r - R) < 0.35) {
          const dashed = (R / 10) % 2 === 1 && mod(a * R, 6) > 4;
          if (!dashed) c = [PAINT, PAINT, PAINT * 0.97];
        }
        // Radius figures at the four diagonals, 3 m tall, just outside the ring.
        if (Math.abs(Math.abs(x) - Math.abs(y)) > 6 || Math.abs(r - R) > 6) continue;
        for (const d of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
          const ox = Math.cos(d) * (R + 0.8) + 0.8, oy = Math.sin(d) * (R + 0.8) - 1.5;
          const s = String(R), H = 3, cw = H * GLYPH_ASPECT;
          const lx = x - ox, ly = (y - oy) / H;
          if (ly >= 0 && ly <= 1 && lx >= 0 && lx < cw * s.length) {
            const k = Math.floor(lx / cw);
            if (glyphCoverage(s[k], (lx - k * cw) / H, ly, 0.15, 0.03) > 0.5) c = [PAINT, PAINT, PAINT * 0.97];
          }
        }
      }
      // The cross, 0.8 m wide.
      if ((Math.abs(x) < 0.4 || Math.abs(y) < 0.4) && r > 8.5 && r < radius - 1) c = y < -8 && Math.abs(x) < 0.4 ? AMBER : [PAINT, PAINT, PAINT * 0.97];
      // Up arrow: an 8 m chevron on the up arm, 46 to 54 m out.
      const ay = -y;
      if (ay > 44 && ay < 54 && Math.abs(x) < (54 - ay) * 0.5 && Math.abs(x) > (54 - ay) * 0.5 - 1.6) c = AMBER;
      // Collar.
      if (r < 8 && r >= 4) c = Math.floor(((a + Math.PI) / (2 * Math.PI)) * 24) % 2 ? [0.1, 0.1, 0.1] : YEL;
      if (r < 4) c = [0.07, 0.07, 0.07];
      if (r > radius - 0.6) c = [PAINT * 0.8, PAINT * 0.8, PAINT * 0.8];
      // Lamps on the cross every 5 m from 10 m out, 0.9 m across; and a ring of eight at the collar.
      let e: [number, number, number] = [0, 0, 0];
      if (Math.abs(x) < 0.45 || Math.abs(y) < 0.45) {
        const along = Math.abs(x) < 0.45 ? y : x, across = Math.abs(x) < 0.45 ? x : y;
        const R = Math.round(Math.abs(along) / 5) * 5;
        if (R >= 10 && R < radius && len2(Math.abs(along) - R, across) < 0.45) e = along < 0 && Math.abs(x) < 0.45 ? [0.35, 1, 0.55] : [1, 0.92, 0.8];
      }
      if (r > 8.2 && r < 9) {
        const b = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
        if (len2(x - 8.6 * Math.cos(b), y - 8.6 * Math.sin(b)) < 0.35) e = [1, 0.7, 0.3];
      }
      if (e[0] || e[1]) c = [0.8, 0.8, 0.8];
      const q = 4 * (j * px + i);
      for (let k = 0; k < 3; k++) {
        albedo.data[q + k] = Math.round(clamp01(c[k]) * 255);
        glow.data[q + k] = Math.round(clamp01(e[k]) * 255);
      }
      albedo.data[q + 3] = glow.data[q + 3] = 255;
    }
  }
  return { albedo, glow };
}

/** Yellow and black hazard chevrons, 2 m by 1 m, matte (deep yellow, so floodlight does not wash it to white). */
export function hazardPixels(px = 128): Pixels {
  const out = pixels(px * 2, px);
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < 2 * px; i++) {
      const s = mod(i + j, px) < px / 2;
      const q = 4 * (j * 2 * px + i);
      const wear = hash3(i >> 2, j >> 2, 5, 3) * 0.08;
      out.data[q] = Math.round(255 * (s ? 0.66 - wear : 0.09));
      out.data[q + 1] = Math.round(255 * (s ? 0.52 - wear : 0.09));
      out.data[q + 2] = Math.round(255 * (s ? 0.1 : 0.09));
      out.data[q + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------- textures

/** A mipmapped, anisotropic GPU texture from a picture covering `metres` (u, v); UVs are in metres. */
export function makeTexture(p: Pixels, metres: [number, number] = [1, 1], srgb = true, wrap = true): THREE.DataTexture {
  const t = new THREE.DataTexture(p.data, p.width, p.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16;
  t.repeat.set(1 / metres[0], 1 / metres[1]);
  t.needsUpdate = true;
  return releaseTextureAfterUpload(t); // never painted again: the pixels go once on the GPU
}

export interface SetTextures { map: THREE.DataTexture; normalMap: THREE.DataTexture; orm: THREE.DataTexture; emissiveMap?: THREE.DataTexture; bytes: number }

/** GPU textures for a set. `fine` lists which maps keep full size; the rest are halved (roughness and metal, and often relief, need less). */
export function setTextures(s: SurfaceSet, fine: { normal?: boolean; emissive?: boolean } = {}): SetTextures {
  const normal = fine.normal ? s.normal : halve(s.normal), orm = halve(s.orm);
  const emissive = s.emissive && (fine.emissive ? s.emissive : halve(s.emissive));
  const bytes = (s.albedo.data.length + normal.data.length + orm.data.length + (emissive?.data.length ?? 0)) * (4 / 3);
  return {
    map: makeTexture(s.albedo, s.size),
    normalMap: makeTexture(normal, s.size, false),
    orm: makeTexture(orm, s.size, false),
    emissiveMap: emissive ? makeTexture(emissive, s.size) : undefined,
    bytes,
  };
}

let textureBytes = 0;
/** GPU memory taken by the textures made here so far (with mipmaps), bytes. */
export const kitTextureBytes = () => textureBytes;

function lazy<T>(make: () => T): () => T {
  let v: T | undefined;
  return () => (v ??= make());
}
function lazySet(make: () => SurfaceSet, fine: { normal?: boolean; emissive?: boolean } = {}): () => SetTextures {
  return lazy(() => {
    const t = setTextures(make(), fine);
    textureBytes += t.bytes;
    return t;
  });
}

export const PLATING = lazySet(() => platingSet(), { normal: true });
export const WINDOWS = lazySet(() => windowSet(), { emissive: true });
export const FOIL = lazySet(() => foilSet(), { normal: true });
export const RADIATOR = lazySet(() => radiatorSet());
export const SOLAR = lazySet(() => solarSet());
export const REGOLITH = lazySet(() => regolithSet());
export const DIGITS = lazy(() => {
  const p = digitAtlas();
  textureBytes += p.data.length * (4 / 3);
  const t = makeTexture(p, [1, 1], true, false);
  return t;
});
export const HAZARD = lazy(() => {
  const p = hazardPixels();
  textureBytes += p.data.length * (4 / 3);
  return makeTexture(p, [2, 1]);
});
const targets = new Map<number, { map: THREE.DataTexture; glow: THREE.DataTexture }>();
export function targetTextures(radius: number) {
  let t = targets.get(radius);
  if (!t) {
    const p = targetPixels(1024, radius), glow = halve(p.glow);
    textureBytes += (p.albedo.data.length + glow.data.length) * (4 / 3);
    // UVs on the disc run 0..1 across it.
    t = { map: makeTexture(p.albedo, [1, 1], true, false), glow: makeTexture(glow, [1, 1], true, false) };
    targets.set(radius, t);
  }
  return t;
}

// ---------------------------------------------------------------- materials

export interface Weather {
  /** How much the large-scale tone wanders, 0..1. */
  amp: number;
  /** Size of the patches, m. */
  scale: number;
  /** Colour of the grime it wanders towards. */
  grime?: [number, number, number];
}
const weather = new WeakMap<THREE.Material, Weather>();
/** Large-scale wear baked into the vertex colours of whatever is drawn in this material. */
export function setWeather<M extends THREE.Material>(m: M, w: Weather): M {
  weather.set(m, w);
  return m;
}

/** Painted plating in a colour. */
export function plateMat(color: number, opts: { emissive?: number; emissiveIntensity?: number; normal?: number; side?: THREE.Side } = {}): THREE.MeshStandardMaterial {
  const t = PLATING();
  return setWeather(new THREE.MeshStandardMaterial({
    color, map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(opts.normal ?? 1, opts.normal ?? 1),
    roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1, vertexColors: true,
    emissive: opts.emissive ?? 0, emissiveIntensity: opts.emissiveIntensity ?? 1, side: opts.side ?? THREE.FrontSide,
  }), { amp: 0.22, scale: 90 });
}

/** A wall with windows (rooms lit behind them). */
export function windowMat(color: number, glow = 2.4, side: THREE.Side = THREE.FrontSide): THREE.MeshStandardMaterial {
  const t = WINDOWS();
  return setWeather(new THREE.MeshStandardMaterial({
    color, map: t.map, normalMap: t.normalMap, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1,
    emissiveMap: t.emissiveMap, emissive: 0xffffff, emissiveIntensity: glow, vertexColors: true, side,
  }), { amp: 0.18, scale: 120 });
}

export function foilMat(color: number): THREE.MeshStandardMaterial {
  const t = FOIL();
  return setWeather(new THREE.MeshStandardMaterial({
    color, map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(1.5, 1.5), roughnessMap: t.orm, metalnessMap: t.orm,
    // Mostly diffuse: with no surroundings to mirror, a fully metallic blanket renders black with one blinding glint (seen in the browser).
    roughness: 1, metalness: 0.3, vertexColors: true,
  }), { amp: 0.15, scale: 50 });
}

export function radiatorMat(color: number, glow: number, glowColor = 0xff5a28, side: THREE.Side = THREE.FrontSide): THREE.MeshStandardMaterial {
  const t = RADIATOR();
  return setWeather(new THREE.MeshStandardMaterial({
    color, map: t.map, normalMap: t.normalMap, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1,
    emissiveMap: glow > 0 ? t.emissiveMap : null, emissive: glow > 0 ? glowColor : 0, emissiveIntensity: glow, vertexColors: true, side,
  }), { amp: 0.2, scale: 140 });
}

export function solarMat(): THREE.MeshStandardMaterial {
  const t = SOLAR();
  return new THREE.MeshStandardMaterial({
    map: t.map, normalMap: t.normalMap, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1, side: THREE.DoubleSide,
  });
}

/** Plain bare metal or paint with no picture (small parts: rails, clamps, pipes). */
export function plainMat(color: number, roughness = 0.6, metalness = 0.3): THREE.MeshStandardMaterial {
  return setWeather(new THREE.MeshStandardMaterial({ color, roughness, metalness, vertexColors: true }), { amp: 0.12, scale: 40 });
}

/** Hazard chevrons. */
export function hazardMat(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ map: HAZARD(), roughness: 0.85, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}

/** Something that shines by its own light: a lamp lens, a beacon, a lit sign. Not affected by tone-mapping saturation of nearby paint. */
export function lampMat(color: number, intensity = 3): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0x0c0c0c, emissive: color, emissiveIntensity: intensity, roughness: 0.4, metalness: 0 });
}

/** Number decals: light paint on a dark sign, lit from within so they read at any light. */
export function digitsMat(glow = 1.4): THREE.MeshStandardMaterial {
  const map = DIGITS();
  return new THREE.MeshStandardMaterial({
    color: 0xb8b4aa, map, emissiveMap: map, emissive: 0xfff0d8, emissiveIntensity: glow, roughness: 0.8, metalness: 0,
    transparent: false, alphaTest: 0.5, alphaToCoverage: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
}

/**
 * A beacon that flashes: one short flash every `period` seconds, phase-shifted
 * by `phase`. Animated from the render loop through onBeforeRender of the mesh
 * it is drawn with (see blink()).
 */
export function blinkMat(color: number, intensity = 6): THREE.MeshStandardMaterial {
  const m = lampMat(color, intensity);
  m.userData.blink = intensity;
  return m;
}

// ---------------------------------------------------------------- geometry

/** Scale a geometry's 0..1 UVs to metres per vertex, by a rule on the vertex's normal. */
function metreUV(g: THREE.BufferGeometry, rule: (nx: number, ny: number, nz: number) => [number, number]): THREE.BufferGeometry {
  const uv = g.attributes.uv as THREE.BufferAttribute, n = g.attributes.normal as THREE.BufferAttribute;
  for (let k = 0; k < uv.count; k++) {
    const [su, sv] = rule(n.getX(k), n.getY(k), n.getZ(k));
    uv.setXY(k, uv.getX(k) * su, uv.getY(k) * sv);
  }
  return g;
}

const segs = (len: number, cell: number) => Math.max(1, Math.min(64, Math.ceil(len / cell)));

/** Box sx x sy x sz, UVs in metres, faces cut into cells of about `cell` metres (for the vertex-colour wear). */
export function boxG(sx: number, sy: number, sz: number, cell = 80): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sx, sy, sz, segs(sx, cell), segs(sy, cell), segs(sz, cell));
  return metreUV(g, (nx, ny) => (Math.abs(nx) > 0.5 ? [sz, sy] : Math.abs(ny) > 0.5 ? [sx, sz] : [sx, sy]));
}

/** Cylinder along y, radius r1 at the top, r2 at the bottom, UVs in metres (side: round x along). */
export function cylG(r1: number, r2: number, h: number, radial = 24, open = false, cell = 80): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r2, h, radial, segs(h, cell), open);
  const round = Math.PI * (r1 + r2), slant = Math.hypot(h, r1 - r2);
  return metreUV(g, (_x, ny) => (Math.abs(ny) > 0.999 ? [2 * Math.max(r1, r2), 2 * Math.max(r1, r2)] : [round, slant]));
}

export function torusG(R: number, r: number, radial = 8, tubular = 48, arc = Math.PI * 2): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(R, r, radial, tubular, arc);
  return metreUV(g, () => [arc * R, 2 * Math.PI * r]);
}

export function sphereG(r: number, w = 32, h = 16): THREE.BufferGeometry {
  return metreUV(new THREE.SphereGeometry(r, w, h), () => [2 * Math.PI * r, Math.PI * r]);
}

/** A lamp's lens: a small octahedron (eight triangles; it only has to glow). */
export function lampG(r: number): THREE.BufferGeometry {
  return new THREE.OctahedronGeometry(r, 0);
}

export function planeG(w: number, h: number, cell = 80): THREE.BufferGeometry {
  return metreUV(new THREE.PlaneGeometry(w, h, segs(w, cell), segs(h, cell)), () => [w, h]);
}

/**
 * A flat ring (annulus) in the xy plane facing +z, from radius ri to ro,
 * `rings` bands across: u is arc length along the middle (m), v the radius
 * (m), so rows in a texture follow the circles.
 */
export function annulusG(ri: number, ro: number, sides = 128, rings = 1, a0 = 0, arc = Math.PI * 2): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  const rm = (ri + ro) / 2;
  for (let j = 0; j <= rings; j++) {
    const r = ri + ((ro - ri) * j) / rings;
    for (let i = 0; i <= sides; i++) {
      const a = a0 + (arc * i) / sides;
      pos.push(r * Math.cos(a), r * Math.sin(a), 0);
      nrm.push(0, 0, 1);
      uv.push((a - a0) * rm, r);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < sides; i++) {
      const a = j * (sides + 1) + i, b = a + 1, c = a + sides + 1, d = c + 1;
      idx.push(a, c, d, a, d, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** A flat regular polygon (n sides, circumradius r) facing +z, UVs in metres; the first corner at angle a0. */
export function polygonG(n: number, r: number, a0 = 0): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(r, n, a0);
  const uv = g.attributes.uv as THREE.BufferAttribute, p = g.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, p.getX(k), p.getY(k));
  return g;
}

/** A disc facing +z with 0..1 UVs across it (for pictures that are drawn to fit, such as a ranging target). */
export function discG(r: number, sides = 64): THREE.BufferGeometry {
  return new THREE.CircleGeometry(r, sides);
}

/** Turn a geometry inside out: normals reversed and triangles wound the other way (to see the inside of a dish or a well). */
export function inside(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
  const n = g.attributes.normal as THREE.BufferAttribute, ix = g.index!;
  for (let k = 0; k < n.count; k++) n.setXYZ(k, -n.getX(k), -n.getY(k), -n.getZ(k));
  for (let k = 0; k < ix.count; k += 3) {
    const b = ix.getX(k + 1);
    ix.setX(k + 1, ix.getX(k + 2));
    ix.setX(k + 2, b);
  }
  return g;
}

/** A matrix placing a part: position, then turn so the part's +y lies along `dir` (optional) and spin about it by `roll`. */
export function place(x: number, y: number, z: number, dir?: THREE.Vector3, roll = 0): THREE.Matrix4 {
  const q = new THREE.Quaternion();
  if (dir) q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  if (roll) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), roll));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
}

/** A matrix from a frame: the part's x, y, z axes along ex, ey, ez, its origin at o. */
export function frame(o: THREE.Vector3, ex: THREE.Vector3, ey: THREE.Vector3, ez: THREE.Vector3): THREE.Matrix4 {
  return new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(o);
}

/** A cylinder from a to b, radius r (a strut, pipe or member), as geometry already placed. */
export function rodG(a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): THREE.BufferGeometry {
  const d = b.clone().sub(a), len = d.length();
  const g = cylG(r, r, len, sides, true);
  g.applyMatrix4(place((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, d));
  return g;
}

/**
 * A number as decal quads (one per digit, `h` metres tall) in the xy plane
 * facing +z, centred on the origin, for drawing with digitsMat.
 */
export function numberG(text: string, h: number): THREE.BufferGeometry {
  const cw = h * GLYPH_ASPECT, total = cw * text.length;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  [...text].forEach((ch, k) => {
    const d = ch.charCodeAt(0) - 48;
    if (d < 0 || d > 9) return;
    const x0 = -total / 2 + k * cw, base = pos.length / 3;
    const u0 = d / 10, u1 = (d + 1) / 10;
    // Picture rows run downward from v = 0: the top of the digit is v = 0.
    pos.push(x0, -h / 2, 0, x0 + cw, -h / 2, 0, x0 + cw, h / 2, 0, x0, h / 2, 0);
    uv.push(u0, 1, u1, 1, u1, 0, u0, 0);
    for (let q = 0; q < 4; q++) nrm.push(0, 0, 1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** One stretch of a prism or cylinder: from z0 to z1 at circumradius r. */
export interface Band { z0: number; z1: number; r: number; mat: THREE.Material }

/**
 * The sides of an n-sided prism (or, n large, a cylinder) about z, as a stack
 * of bands of differing radius, with flat walls where the radius steps (a
 * recessed window band, a raised collar). Corner k is at angle a0 + k 2PI/n.
 * Normals face out, or in towards the axis if `inward` (the inside of a
 * ring). UVs: u along the perimeter, v along z, metres. `wall` draws the steps.
 */
export function bandStack(kit: Kit, bands: Band[], n: number, a0 = 0, inward = false, wall?: THREE.Material, m?: THREE.Matrix4, cell = 60): void {
  const flat = n <= 24;
  for (let b = 0; b < bands.length; b++) {
    const { z0, z1, r, mat } = bands[b];
    const g = prismSide(n, r, z0, z1, a0, flat, inward, cell);
    kit.add(mat, g, m);
    const next = bands[b + 1];
    if (next && Math.abs(next.r - r) > 1e-6 && Math.abs(next.z0 - z1) < 1e-6) {
      // Step between this band and the next: it faces whichever band is the more recessed.
      const deeper = inward ? (next.r > r ? 1 : -1) : next.r < r ? 1 : -1;
      const w = polyRing(n, Math.min(r, next.r), Math.max(r, next.r), a0, deeper);
      w.translate(0, 0, z1);
      kit.add(wall ?? mat, w, m);
    }
  }
}

function prismSide(n: number, r: number, z0: number, z1: number, a0: number, flat: boolean, inward: boolean, cell: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  const nz = Math.max(1, Math.min(64, Math.ceil(Math.abs(z1 - z0) / cell)));
  const side = 2 * r * Math.sin(Math.PI / n), s = inward ? -1 : 1;
  const per = flat ? Math.max(1, Math.min(32, Math.ceil(side / cell))) : 1;
  for (let k = 0; k < n; k++) {
    const a = a0 + (k * 2 * Math.PI) / n, b = a0 + ((k + 1) * 2 * Math.PI) / n;
    const ax = r * Math.cos(a), ay = r * Math.sin(a), bx = r * Math.cos(b), by = r * Math.sin(b);
    const mid = (a + b) / 2;
    const base = pos.length / 3;
    for (let i = 0; i <= per; i++) {
      const t = i / per, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
      const na = flat ? mid : a + (b - a) * t;
      for (let j = 0; j <= nz; j++) {
        const z = z0 + ((z1 - z0) * j) / nz;
        pos.push(x, y, z);
        nrm.push(s * Math.cos(na), s * Math.sin(na), 0);
        uv.push((k + t) * side, z);
      }
    }
    for (let i = 0; i < per; i++) {
      for (let j = 0; j < nz; j++) {
        const p = base + i * (nz + 1) + j, q = p + nz + 1;
        if (inward) idx.push(p, p + 1, q + 1, p, q + 1, q);
        else idx.push(p, q, q + 1, p, q + 1, p + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** A flat ring between two n-sided polygons (circumradii ri < ro) in the xy plane, facing +z (dir 1) or -z (dir -1). u along the arc, v the radius, metres. */
export function polyRing(n: number, ri: number, ro: number, a0 = 0, dir = 1, rings = 1): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  const rm = (ri + ro) / 2;
  for (let j = 0; j <= rings; j++) {
    const r = ri + ((ro - ri) * j) / rings;
    for (let k = 0; k <= n; k++) {
      const a = a0 + (k * 2 * Math.PI) / n;
      pos.push(r * Math.cos(a), r * Math.sin(a), 0);
      nrm.push(0, 0, dir);
      uv.push(((k * 2 * Math.PI) / n) * rm, r);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let k = 0; k < n; k++) {
      const a = j * (n + 1) + k, b = a + 1, c = a + n + 1, d = c + 1;
      if (dir > 0) idx.push(a, c, d, a, d, b);
      else idx.push(a, d, c, a, b, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * A flat n-sided polygon face (circumradius ro, corner 0 at a0) with a round
 * hole of radius rh in the middle, facing +z; cut into `rings` bands and
 * `per` pieces a side so the vertex-colour wear has points to sit on. UVs
 * are x and y, metres.
 */
export function polyFace(n: number, ro: number, rh: number, a0 = 0, rings = 8, per = 4): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  const cols = n * per;
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    for (let c = 0; c <= cols; c++) {
      const k = Math.floor(c / per) % n, f = (c % per) / per;
      const a = a0 + (k * 2 * Math.PI) / n, b = a0 + ((k + 1) * 2 * Math.PI) / n;
      let ox = ro * (Math.cos(a) + (Math.cos(b) - Math.cos(a)) * f), oy = ro * (Math.sin(a) + (Math.sin(b) - Math.sin(a)) * f);
      if (c === cols) { ox = ro * Math.cos(a0); oy = ro * Math.sin(a0); }
      const th = Math.atan2(oy, ox), ix = rh * Math.cos(th), iy = rh * Math.sin(th);
      const x = ix + (ox - ix) * t, y = iy + (oy - iy) * t;
      pos.push(x, y, 0);
      nrm.push(0, 0, 1);
      uv.push(x, y);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let c = 0; c < cols; c++) {
      const a = j * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
      idx.push(a, d, e, a, e, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// ---------------------------------------------------------------- merging

/** Gathers parts by material and merges each material's parts into one mesh. */
export class Kit {
  private parts = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; tints: (number | undefined)[] }>();
  private base: THREE.Matrix4 | null = null;
  constructor(readonly seed = 1) {}

  /** Build some parts in a frame of their own: every part added inside `fn` is then placed by `m`. */
  within(m: THREE.Matrix4, fn: () => void): void {
    const was = this.base;
    this.base = was ? was.clone().multiply(m) : m;
    try { fn(); } finally { this.base = was; }
  }

  /** Add a part; `tint` (a colour) multiplies its vertex colours, for parts that differ only in paint. */
  add(mat: THREE.Material, geo: THREE.BufferGeometry, m?: THREE.Matrix4, tint?: number): this {
    const g = geo.index ? geo : geo.setIndex([...Array(geo.attributes.position.count).keys()]);
    if (this.base) m = m ? this.base.clone().multiply(m) : this.base;
    if (m) {
      g.applyMatrix4(m);
      // A mirroring placement turns the triangles inside out: wind them back.
      if (m.determinant() < 0) {
        const ix = g.index!;
        for (let k = 0; k < ix.count; k += 3) {
          const b = ix.getX(k + 1);
          ix.setX(k + 1, ix.getX(k + 2));
          ix.setX(k + 2, b);
        }
      }
    }
    let e = this.parts.get(mat);
    if (!e) this.parts.set(mat, (e = { geos: [], tints: [] }));
    e.geos.push(g);
    e.tints.push(tint);
    return this;
  }

  /** True when nothing has been added. */
  get empty(): boolean {
    return this.parts.size === 0;
  }

  /** One mesh per material. Vertex colours carry the large-scale wear of materials that have it. */
  build(name = ''): THREE.Group {
    const out = new THREE.Group();
    out.name = name;
    for (const [mat, e] of this.parts) {
      const mesh = new THREE.Mesh(merge(e.geos, weather.get(mat), this.seed, e.tints), mat);
      mesh.name = name;
      if ((mat as THREE.MeshStandardMaterial).userData?.blink) blink(mesh, mat as THREE.MeshStandardMaterial);
      out.add(mesh);
    }
    this.parts.clear();
    return out;
  }
}

/** Flash a beacon material from the render loop: once every 1.6 s, 0.15 s long. */
export function blink(mesh: THREE.Mesh, mat: THREE.MeshStandardMaterial): void {
  const full = mat.userData.blink as number;
  mesh.onBeforeRender = () => {
    const t = (performance.now() / 1000 + (mat.userData.phase ?? 0)) % 1.6;
    mat.emissiveIntensity = t < 0.15 ? full : full * 0.04;
  };
}

/** Merge indexed geometries with position, normal and uv into one, adding vertex colours for wear. */
export function merge(list: THREE.BufferGeometry[], w: Weather | undefined, seed: number, tints: (number | undefined)[] = []): THREE.BufferGeometry {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.attributes.position.count; ni += g.index!.count; }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let v0 = 0, i0 = 0;
  const tintOf = new Float32Array(nv * 3).fill(1);
  const tc = new THREE.Color();
  list.forEach((g, gi) => {
    const p = g.attributes.position as THREE.BufferAttribute, n = g.attributes.normal as THREE.BufferAttribute | undefined, t = g.attributes.uv as THREE.BufferAttribute | undefined;
    for (let k = 0; k < p.count; k++) {
      const q = v0 + k;
      pos[3 * q] = p.getX(k); pos[3 * q + 1] = p.getY(k); pos[3 * q + 2] = p.getZ(k);
      if (n) { nrm[3 * q] = n.getX(k); nrm[3 * q + 1] = n.getY(k); nrm[3 * q + 2] = n.getZ(k); }
      if (t) { uv[2 * q] = t.getX(k); uv[2 * q + 1] = t.getY(k); }
    }
    const ix = g.index!;
    for (let k = 0; k < ix.count; k++) idx[i0 + k] = ix.getX(k) + v0;
    if (tints[gi] !== undefined) {
      tc.setHex(tints[gi]!, THREE.LinearSRGBColorSpace);
      for (let k = 0; k < p.count; k++) { tintOf[3 * (v0 + k)] = tc.r; tintOf[3 * (v0 + k) + 1] = tc.g; tintOf[3 * (v0 + k) + 2] = tc.b; }
    }
    v0 += p.count;
    i0 += ix.count;
  });
  for (let q = 0; q < nv; q++) {
    let c = 1, r = 1, gg = 1, b = 1;
    if (w) {
      const x = pos[3 * q], y = pos[3 * q + 1], z = pos[3 * q + 2];
      const big = noise3(x / (w.scale * 4), y / (w.scale * 4), z / (w.scale * 4), seed);
      const mid = noise3(x / w.scale, y / w.scale, z / w.scale, seed + 1);
      c = 1 - w.amp * (0.6 * big + 0.4 * mid);
      const [gr, gg2, gb] = w.grime ?? [0.92, 0.88, 0.82]; // soot and sun-yellowing, a little warm
      const k = w.amp * mid;
      r = c * (1 - k + k * gr); gg = c * (1 - k + k * gg2); b = c * (1 - k + k * gb);
    }
    col[3 * q] = r * tintOf[3 * q]; col[3 * q + 1] = gg * tintOf[3 * q + 1]; col[3 * q + 2] = b * tintOf[3 * q + 2];
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

/**
 * Show `detail` only within `range` metres of `centre` (in the parent's
 * axes): a THREE.LOD that swaps it for nothing further out. The renderer
 * picks the level each frame.
 */
export function nearOnly(detail: THREE.Object3D, centre: THREE.Vector3, range: number): THREE.LOD {
  const lod = new THREE.LOD();
  lod.position.copy(centre);
  const holder = new THREE.Group();
  holder.position.copy(centre).negate();
  holder.add(detail);
  lod.addLevel(holder, 0);
  lod.addLevel(new THREE.Object3D(), range);
  lod.name = 'near-detail';
  return lod;
}
