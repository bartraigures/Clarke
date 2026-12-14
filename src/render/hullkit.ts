// Hull kit: shared surfaces and shapes for hard-surface models (ships first;
// stations and carriers may adopt it).
//
// Surfaces are built in two layers, so a 112 m hull holds up from a few metres:
//  - a DETAIL tile that repeats every few metres and carries what is small and
//    sharp: plate seams, rivet rows, fastener heads, oil-canned plates, grain,
//    foil crinkle, radiator tubes. Each kind is two RGBA textures: a mask
//    (R albedo x2, G roughness offset, B cavity, A edge-wear likelihood) and a
//    tangent-space normal map. The tiles are sized so that their repeat falls
//    on a plate boundary, as a real hull's would.
//  - a unique, large-scale layer: either a per-ship atlas (the Packet's paint,
//    markings, streaks and scorch; on the mesh's second uv set, alpha = grime)
//    or, for everything else, a slow noise that varies dirt and gloss.
// The material reads both in TSL (MeshStandardNodeMaterial). Detail uvs are
// in TILES (metres / tile size); bake() below assigns them by box projection
// in metres, so texel density is the same on every part.
//
// All pixel generation is pure (typed arrays in, typed arrays out) so it can
// be checked without a canvas; the DataTexture wrappers are thin.
import * as THREE from 'three/webgpu';
import { releaseTextureAfterUpload } from './release';
import { clamp, float, mix, normalMap, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { damageLook } from './damageskin';
import { PART_ATTR, PART_UNKNOWN, hintedPart, partIndex } from './parttags';

/** A colour as a constant shader vec3 (linear). */
const col = (c: THREE.ColorRepresentation) => {
  const k = new THREE.Color(c);
  return vec3(k.r, k.g, k.b);
};

// ====================================================================== noise
/** Seeded generator (mulberry32), uniform in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A lattice of random values that wraps (cells x cells), sampled with smooth interpolation at (x, y) in cell units. */
export class Lattice {
  readonly v: Float32Array;
  constructor(readonly cx: number, readonly cy: number, rnd: () => number) {
    this.v = new Float32Array(cx * cy);
    for (let i = 0; i < this.v.length; i++) this.v[i] = rnd();
  }
  at(x: number, y: number): number {
    const fx = Math.floor(x) | 0, fy = Math.floor(y) | 0;
    let tx = x - fx, ty = y - fy;
    tx = tx * tx * (3 - 2 * tx);
    ty = ty * ty * (3 - 2 * ty);
    const cx = this.cx | 0, cy = this.cy | 0;
    let x0 = (fx % cx) | 0, y0 = (fy % cy) | 0;
    if (x0 < 0) x0 += cx;
    if (y0 < 0) y0 += cy;
    const x1 = x0 + 1 === cx ? 0 : x0 + 1, y1 = y0 + 1 === cy ? 0 : y0 + 1;
    const v = this.v, w = this.cx;
    const a = v[y0 * w + x0] + (v[y0 * w + x1] - v[y0 * w + x0]) * tx;
    const b = v[y1 * w + x0] + (v[y1 * w + x1] - v[y1 * w + x0]) * tx;
    return a + (b - a) * ty;
  }
}

/** Tileable fractal noise over [0,1)^2, about 0..1 (mean 0.5): `cells` lattice cells at the coarsest octave. */
export function fbm(cells: number, octaves: number, seed: number, aspect = 1): (u: number, v: number) => number {
  const r = rng(seed);
  const layers: Lattice[] = [];
  for (let o = 0; o < octaves; o++) layers.push(new Lattice(Math.max(1, Math.round(cells * aspect * 2 ** o)), cells * 2 ** o, r));
  let norm = 0;
  for (let o = 0; o < octaves; o++) norm += 0.5 ** o;
  return (u, v) => {
    let s = 0;
    for (let o = 0; o < octaves; o++) s += layers[o].at(u * layers[o].cx, v * layers[o].cy) * 0.5 ** o;
    return s / norm;
  };
}

/**
 * A smooth field over a w x h pixel image, evaluated only every `step` pixels
 * and interpolated between: for slow noise over big images. f takes (u, v) in 0..1.
 */
export function coarseField(w: number, h: number, step: number, f: (u: number, v: number) => number): Float32Array {
  const gw = Math.ceil(w / step) + 1, gh = Math.ceil(h / step) + 1;
  const g = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) g[j * gw + i] = f((i * step) / w, (j * step) / h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / step, j = Math.floor(fy), ty = fy - j;
    for (let x = 0; x < w; x++) {
      const fx = x / step, i = Math.floor(fx), tx = fx - i;
      const a = g[j * gw + i] + (g[j * gw + i + 1] - g[j * gw + i]) * tx;
      const b = g[(j + 1) * gw + i] + (g[(j + 1) * gw + i + 1] - g[(j + 1) * gw + i]) * tx;
      out[y * w + x] = a + (b - a) * ty;
    }
  }
  return out;
}

const sat = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a: number, b: number, x: number) => {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// ====================================================================== tiles
/** A detail tile: size x size pixels covering `metres` x `metres`, rows bottom-up (row 0 at v = 0). */
export interface Tile {
  size: number;
  metres: number;
  /** Height above the mean surface, metres. */
  height: Float32Array;
  /** R albedo factor x0.5, G roughness offset +0.5, B cavity (1 open), A edge-wear likelihood. All 0..1. */
  mask: Float32Array;
}

function newTile(size: number, metres: number): Tile {
  return { size, metres, height: new Float32Array(size * size), mask: new Float32Array(size * size * 4) };
}

/**
 * Painted hull plating, 5 m square: four 2.5 m plates with staggered butt
 * joints (the upper row offset by 1.25 m), one plate split in two, one with a
 * screwed inspection hatch, one with a riveted doubler; rivet rows inboard of
 * every seam, gentle oil-canning in each plate, fine grain.
 */
export function platingTile(seed = 11, size = 1024): Tile {
  const M = 5;
  const t = newTile(size, M);
  const r = rng(seed);
  const grain = fbm(64, 2, seed + 1);
  const blotF = fbm(6, 4, seed + 2);
  const blotC = coarseField(size, size, 8, (u, v) => blotF(u, v));
  const speck = fbm(128, 2, seed + 3);
  // Plates as [u0, v0, u1, v1] in metres (u1 may run past 5 and wrap).
  const plates: number[][] = [
    [0, 0, 2.5, 2.5], [2.5, 0, 5, 1.25], [2.5, 1.25, 5, 2.5],
    [1.25, 2.5, 3.75, 5], [3.75, 2.5, 6.25, 5],
  ];
  const tone = plates.map(() => (r() - 0.5) * 0.07);
  const gloss = plates.map(() => (r() - 0.5) * 0.12);
  const bow = plates.map(() => (r() < 0.5 ? -1 : 1) * (0.0006 + r() * 0.0012));
  const hatch = [3.75 + 1.25 - 0.4, 2.5 + 1.25 - 0.3, 3.75 + 1.25 + 0.4, 2.5 + 1.25 + 0.3]; // in the plate starting 3.75
  const doubler = [0.5, 0.6, 1.7, 1.5];
  const PITCH = 0.12, INSET = 0.035, RIVET = 0.0095;
  const px = M / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * px, v = (y + 0.5) * px;
      // Which plate (allowing the wrapped one).
      let k = 0, pu = u;
      for (let i = 0; i < plates.length; i++) {
        const p = plates[i];
        const uu = u < p[0] ? u + M : u;
        if (uu >= p[0] && uu < p[2] && v >= p[1] && v < p[3]) { k = i; pu = uu; break; }
      }
      const p = plates[k];
      const dl = pu - p[0], dr = p[2] - pu, db = v - p[1], dt = p[3] - v;
      const d = Math.min(dl, dr, db, dt);
      // Rivets: rows INSET inboard of each edge at PITCH.
      let rv = 1e9;
      const rivetRow = (e: number, a: number) => {
        const da = a - Math.round(a / PITCH) * PITCH;
        rv = Math.min(rv, Math.hypot(e - INSET, da));
      };
      rivetRow(dl, v); rivetRow(dr, v); rivetRow(db, pu); rivetRow(dt, pu);
      // Plate bow (oil-canning) and grain.
      const w = p[2] - p[0], h = p[3] - p[1];
      let ht = bow[k] * Math.sin((Math.PI * dl) / w) * Math.sin((Math.PI * db) / h);
      ht += (blotC[y * size + x] - 0.5) * 0.0012 + (grain(u / M, v / M) - 0.5) * 0.00012;
      // Seam groove, 8 mm wide, 1.5 mm deep, with a softened lip.
      const groove = 1 - sstep(0.002, 0.006, d);
      ht -= groove * 0.0015;
      // Rivet heads: low domes.
      if (rv < RIVET) ht += 0.0009 * Math.sqrt(1 - (rv / RIVET) ** 2);
      // Inspection hatch: a recessed outline, eight screws.
      let inHatch = 0, hatchEdge = 1e9;
      {
        const [a0, b0, a1, b1] = hatch;
        const qu = pu;
        if (qu > a0 - 0.02 && qu < a1 + 0.02 && v > b0 - 0.02 && v < b1 + 0.02) {
          hatchEdge = Math.min(Math.abs(qu - a0), Math.abs(qu - a1), Math.abs(v - b0), Math.abs(v - b1));
          const inside = qu > a0 && qu < a1 && v > b0 && v < b1;
          if (hatchEdge < 0.004) ht -= 0.0012;
          if (inside) {
            inHatch = 1;
            ht += 0.0003;
            for (const [su, sv] of [[a0 + 0.04, b0 + 0.04], [a1 - 0.04, b0 + 0.04], [a0 + 0.04, b1 - 0.04], [a1 - 0.04, b1 - 0.04], [(a0 + a1) / 2, b0 + 0.04], [(a0 + a1) / 2, b1 - 0.04], [a0 + 0.04, (b0 + b1) / 2], [a1 - 0.04, (b0 + b1) / 2]]) {
              const sr = Math.hypot(qu - su, v - sv);
              if (sr < 0.008) ht += 0.0006 * (sr < 0.002 ? 0.2 : 1);
            }
          }
        }
      }
      // Doubler: a 1.5 mm plate laid over, rivets round its border.
      let onDoubler = 0;
      if (k === 0) {
        const [a0, b0, a1, b1] = doubler;
        if (pu > a0 && pu < a1 && v > b0 && v < b1) {
          onDoubler = 1;
          const e = Math.min(pu - a0, a1 - pu, v - b0, b1 - v);
          ht += 0.0015 * sstep(0, 0.004, e);
          const da = Math.min(Math.abs(((pu - a0) % 0.08) - 0.04), Math.abs(((v - b0) % 0.08) - 0.04));
          if (Math.abs(e - 0.025) < 0.007 && da < 0.007) ht += 0.0007;
        }
      }
      const i = y * size + x;
      t.height[i] = ht;
      const sp = speck(u / M, v / M);
      const rivetHead = rv < RIVET ? 1 : 0;
      t.mask[i * 4] = 0.5 * (1 + tone[k] + (sp - 0.5) * 0.06 - groove * 0.45 - rivetHead * 0.04 - inHatch * 0.02 + onDoubler * 0.03);
      t.mask[i * 4 + 1] = sat(0.5 + gloss[k] + groove * 0.25 + (sp - 0.5) * 0.12 + inHatch * 0.05);
      t.mask[i * 4 + 2] = sat(1 - groove * 0.65 - (rv < RIVET * 1.6 && rv >= RIVET ? 0.15 : 0) - (hatchEdge < 0.006 ? 0.4 : 0));
      // Wear likes plate edges, rivet heads and the hatch rim, broken up by noise.
      const edge = Math.max(1 - sstep(0.004, 0.03, d), rivetHead * 0.9, hatchEdge < 0.012 ? 0.8 : 0);
      t.mask[i * 4 + 3] = sat(edge * (0.45 + 0.8 * sp) - 0.15 + (sp - 0.5) * 0.35);
    }
  }
  return t;
}

/** Machinery: 2 m square of bare or dark-painted metal, brushed grain, a 1 m access-panel grid with corner bolts. */
export function machineryTile(seed = 21, size = 512): Tile {
  const M = 2;
  const t = newTile(size, M);
  const brush = fbm(4, 4, seed, 24); // long along v, fine across u
  const blot = fbm(4, 4, seed + 1);
  const speck = fbm(96, 2, seed + 2);
  const scratch = rng(seed + 3);
  const px = M / size;
  // Fine scratches, drawn pixel by pixel along their length (wrapping).
  const scr = new Uint8Array(size * size);
  for (let k = 0; k < 40; k++) {
    const u = scratch() * M, v = scratch() * M, a = scratch() * Math.PI, l = 0.05 + scratch() * 0.25;
    for (let s = 0; s < l; s += px * 0.5) {
      const x = Math.floor((u + Math.cos(a) * s) / px), y = Math.floor((v + Math.sin(a) * s) / px);
      scr[(((y % size) + size) % size) * size + (((x % size) + size) % size)] = 1;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * px, v = (y + 0.5) * px;
      const lu = u % 1, lv = v % 1;
      const d = Math.min(lu, 1 - lu, lv, 1 - lv);
      let ht = (brush(u / M, v / M) - 0.5) * 0.0003 + (blot(u / M, v / M) - 0.5) * 0.0008;
      const groove = 1 - sstep(0.0015, 0.004, d);
      ht -= groove * 0.0012;
      let bolt = 0;
      for (const cu of [0.05, 0.95]) for (const cv of [0.05, 0.95]) {
        const br = Math.hypot(lu - cu, lv - cv);
        if (br < 0.014) { ht += 0.0025 * (br < 0.006 ? 1 : 0.6); bolt = 1; }
      }
      const sc = scr[y * size + x];
      ht -= sc * 0.0001;
      const i = y * size + x;
      const sp = speck(u / M, v / M);
      t.height[i] = ht;
      t.mask[i * 4] = 0.5 * (1 + (blot(v / M, u / M) - 0.5) * 0.18 + (brush(u / M, v / M) - 0.5) * 0.08 - groove * 0.4 + sc * 0.05);
      t.mask[i * 4 + 1] = sat(0.5 + (brush(u / M, v / M) - 0.5) * 0.3 + groove * 0.2 - sc * 0.15);
      t.mask[i * 4 + 2] = sat(1 - groove * 0.6);
      t.mask[i * 4 + 3] = sat(Math.max(1 - sstep(0.003, 0.02, d), bolt, sc) * (0.4 + sp) - 0.2);
    }
  }
  return t;
}

/** Multi-layer insulation: 2 m square of crinkled foil (two scales of faceted creases) with a taped blanket seam along one edge. */
export function foilTile(seed = 31, size = 512): Tile {
  const M = 2;
  const t = newTile(size, M);
  // One jittered point per grid cell; each Voronoi cell is a flat facet tilted at random.
  const facets = (G: number, tilt: number, s: number) => {
    const r = rng(s);
    const pts = new Float32Array(G * G * 4);
    for (let k = 0; k < G * G; k++) {
      pts[k * 4] = ((k % G) + 0.15 + 0.7 * r()) / G;
      pts[k * 4 + 1] = (Math.floor(k / G) + 0.15 + 0.7 * r()) / G;
      pts[k * 4 + 2] = (r() - 0.5) * tilt;
      pts[k * 4 + 3] = (r() - 0.5) * tilt;
    }
    return (u: number, v: number): [number, number, number] => {
      const gx = Math.floor(u * G), gy = Math.floor(v * G);
      let best = 1e9, second = 1e9, bi = 0, bdu = 0, bdv = 0;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const cx = (gx + ox + G) % G, cy = (gy + oy + G) % G, k = cy * G + cx;
        let du = u - pts[k * 4], dv = v - pts[k * 4 + 1];
        du -= Math.round(du);
        dv -= Math.round(dv);
        const dd = du * du + dv * dv;
        if (dd < best) { second = best; best = dd; bi = k; bdu = du; bdv = dv; } else if (dd < second) second = dd;
      }
      const h = (bdu * pts[bi * 4 + 2] + bdv * pts[bi * 4 + 3]) * M;
      return [h, (Math.sqrt(second) - Math.sqrt(best)) * M, pts[bi * 4 + 2] + pts[bi * 4 + 3]];
    };
  };
  const big = facets(7, 0.25, seed), small = facets(22, 0.35, seed + 1);
  const fine = fbm(40, 2, seed + 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size, v = (y + 0.5) / size;
      const [h1, c1, s1] = big(u, v), [h2, c2, s2] = small(u, v);
      const fold = Math.max(1 - sstep(0, 0.008, c1), 0.6 * (1 - sstep(0, 0.004, c2)));
      let ht = h1 + h2 * 0.6 - fold * 0.0008 + (fine(u, v) - 0.5) * 0.0004;
      // Tape along u = 0, 6 cm wide and smooth.
      const tape = 1 - sstep(0.025, 0.032, Math.min(u, 1 - u) * M);
      ht = ht * (1 - tape) + tape * 0.001;
      const i = y * size + x;
      t.height[i] = ht;
      const shade = (s1 + s2) * 0.9 + (fine(v, u) - 0.5) * 0.15;
      t.mask[i * 4] = 0.5 * (1 + shade * (1 - tape) - fold * 0.08 - tape * 0.06);
      t.mask[i * 4 + 1] = sat(0.5 + (s2 - s1) * 0.4 + fold * 0.15 + tape * 0.15);
      t.mask[i * 4 + 2] = sat(1 - fold * 0.3);
      t.mask[i * 4 + 3] = 0;
    }
  }
  return t;
}

/**
 * Radiator: 2 m square of fin with coolant tubes along u every 12.5 cm and a header seam at v = 0.
 * Its A channel is the tube runs (0.3 on a tube's crest), not edge wear: surface() lights the
 * tubes alone from it when the drive is hot (radiatorHeat).
 */
export function radiatorTile(seed = 41, size = 256): Tile {
  const M = 2;
  const t = newTile(size, M);
  const blot = fbm(4, 3, seed);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size, v = (y + 0.5) / size;
      const lv = ((v * M) % 0.125) / 0.125; // 0..1 across one tube pitch
      const dt = Math.abs(lv - 0.5) * 0.125; // metres from the tube's centre
      const tube = dt < 0.012 ? Math.sqrt(1 - (dt / 0.012) ** 2) : 0;
      const header = 1 - sstep(0.01, 0.02, Math.min(u, 1 - u) * M);
      const i = y * size + x;
      t.height[i] = tube * 0.008 + header * 0.006 + (blot(u, v) - 0.5) * 0.0006;
      // Tube crests catch a little more light; the header seam is a dark line between panels.
      t.mask[i * 4] = 0.5 * (1 + tube * 0.3 - header * 0.35 + (blot(v, u) - 0.5) * 0.15);
      t.mask[i * 4 + 1] = sat(0.5 - tube * 0.15 + (blot(u, v) - 0.5) * 0.2);
      t.mask[i * 4 + 2] = sat(1 - (dt > 0.012 && dt < 0.02 ? 0.35 : 0));
      t.mask[i * 4 + 3] = tube * 0.3;
    }
  }
  return t;
}

/**
 * Heat-shield tiles, 6 m square: hexagonal ceramic tiles 0.5 m across the
 * flats in staggered rows (12 across, 14 rows up the tile; true hexagons to
 * within 1%), each a little pillowed and tilted at random, with dark 12 mm
 * gaps between. Tones vary tile to tile (newer replacements a touch lighter,
 * some sootier); the black coating is chipped pale at a few corners.
 */
export function shieldTile(seed = 51, size = 1024): Tile {
  const M = 6, NX = 12, NY = 14; // columns; rows (even, so the stagger wraps)
  const t = newTile(size, M);
  const r = rng(seed);
  const n = NX * NY;
  const tone = new Float32Array(n), gloss = new Float32Array(n), tu = new Float32Array(n), tv = new Float32Array(n), dome = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const q = r();
    tone[k] = q < 0.06 ? 0.16 + r() * 0.08 : q < 0.14 ? -0.1 - r() * 0.06 : (r() - 0.5) * 0.08; // a few replaced, a few sooty
    gloss[k] = (r() - 0.5) * 0.16;
    tu[k] = (r() - 0.5) * 0.006;
    tv[k] = (r() - 0.5) * 0.006;
    dome[k] = 0.002 + r() * 0.002;
  }
  const W = M / NX, H = M / NY; // column pitch and row pitch, metres
  const grain = fbm(96, 2, seed + 1);
  const speck = fbm(48, 3, seed + 2);
  const chipF = fbm(24, 3, seed + 3);
  const px = M / size;
  const cx = (i: number, j: number) => (i + 0.5 + 0.5 * (j & 1)) * W;
  const cy = (j: number) => (j + 0.5) * H;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * px, v = (y + 0.5) * px;
      // The nearest two tile centres (the Voronoi cells of a hexagonal lattice are the hexagons).
      const j0 = Math.floor(v / H);
      let b1 = 1e9, b2 = 1e9, k1 = 0, dx1 = 0, dy1 = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0;
      for (let dj = -1; dj <= 1; dj++) {
        const j = j0 + dj, jj = ((j % NY) + NY) % NY;
        const i0 = Math.floor(u / W - 0.5 * (j & 1));
        for (let di = -1; di <= 1; di++) {
          const i = i0 + di, ii = ((i % NX) + NX) % NX;
          const ccx = cx(i, j & 1 ? 1 : 0), ccy = cy(j);
          const ddx = u - ccx, ddy = v - ccy, dd = ddx * ddx + ddy * ddy;
          if (dd < b1) { b2 = b1; x2 = x1; y2 = y1; b1 = dd; k1 = jj * NX + ii; dx1 = ddx; dy1 = ddy; x1 = ccx; y1 = ccy; } else if (dd < b2) { b2 = dd; x2 = ccx; y2 = ccy; }
        }
      }
      // Distance to the cell's edge (the bisector with the next nearest centre).
      const edge = (b2 - b1) / (2 * Math.hypot(x2 - x1, y2 - y1));
      const gap = 1 - sstep(0.004, 0.008, edge);
      const rim = 1 - sstep(0.008, 0.03, edge);
      const rr = Math.hypot(dx1, dy1) / (W * 0.58);
      let ht = dome[k1] * (1 - rr * rr) + tu[k1] * dx1 / W + tv[k1] * dy1 / W + (grain(u / M, v / M) - 0.5) * 0.0004;
      ht -= gap * 0.006 + rim * 0.0008;
      const sp = speck(u / M, v / M);
      // Chipped coating: near corners (where three tiles meet, the edge is short of the hexagon's), here and there.
      const corner = rr > 0.93 ? 1 : 0;
      const chip = corner * (chipF(u / M, v / M) > 0.74 ? 1 : 0) * (1 - gap);
      const i = y * size + x;
      t.height[i] = ht;
      t.mask[i * 4] = 0.5 * (1 + tone[k1] + (sp - 0.5) * 0.12 - gap * 0.7 - rim * 0.1);
      t.mask[i * 4 + 1] = sat(0.5 + gloss[k1] + (sp - 0.5) * 0.1 + gap * 0.2);
      t.mask[i * 4 + 2] = sat(1 - gap * 0.8 - rim * 0.15);
      t.mask[i * 4 + 3] = sat(chip * 1.2 + rim * 0.2 * sp);
    }
  }
  return t;
}

/**
 * Ablative heat shield, 4 m square: bonded blocks 0.8 m across (u) by 1 m
 * along (v) in staggered rows, with dark filled seams 1 cm wide; each block a
 * little proud or sunk and its own shade of char, mottled and streaked along v
 * (the flow runs up the shield), with a few drilled repair plugs.
 */
export function ablatorTile(seed = 61, size = 512): Tile {
  const M = 4, W = 0.8, H = 1, NX = 5, NY = 4;
  const t = newTile(size, M);
  const r = rng(seed);
  const n = NX * NY;
  const tone = new Float32Array(n), lift = new Float32Array(n), gloss = new Float32Array(n);
  for (let k = 0; k < n; k++) { tone[k] = (r() - 0.5) * 0.16; lift[k] = (r() - 0.5) * 0.002; gloss[k] = (r() - 0.5) * 0.12; }
  const plugs: [number, number][] = [];
  for (let k = 0; k < 9; k++) plugs.push([r() * M, r() * M]);
  const mott = fbm(16, 4, seed + 1);
  const streak = fbm(4, 3, seed + 2, 10); // long along v
  const grain = fbm(128, 2, seed + 3);
  const px = M / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * px, v = (y + 0.5) * px;
      // Blocks set off a quarter block from the tile's edges, so no seam lies on the wrap.
      const bv = v + H / 2, j = Math.floor(bv / H), off = (j & 1) * W * 0.5 + W / 4;
      const uu = (((u - off) % M) + M) % M;
      const i = Math.floor(uu / W);
      const k = (j % NY) * NX + (i % NX);
      const du = uu - i * W, dv = bv - j * H;
      const d = Math.min(du, W - du, dv, H - dv);
      const seam = 1 - sstep(0.004, 0.007, d);
      let plug = 0;
      for (const [pu, pv] of plugs) {
        const qu = Math.abs(u - pu), qv = Math.abs(v - pv);
        const pr = Math.hypot(Math.min(qu, M - qu), Math.min(qv, M - qv));
        if (pr < 0.035) plug = pr < 0.028 ? 1 : 0.5;
      }
      const m = mott(u / M, v / M), st = streak(u / M, v / M), gr = grain(u / M, v / M);
      const idx = y * size + x;
      t.height[idx] = lift[k] + (m - 0.5) * 0.002 + (gr - 0.5) * 0.0005 - seam * 0.003 - plug * 0.0008;
      t.mask[idx * 4] = 0.5 * (1 + tone[k] + (m - 0.5) * 0.35 + (st - 0.5) * 0.3 + (gr - 0.5) * 0.1 - seam * 0.5 + plug * 0.25);
      t.mask[idx * 4 + 1] = sat(0.5 + gloss[k] + (st - 0.5) * 0.15 + seam * 0.1);
      t.mask[idx * 4 + 2] = sat(1 - seam * 0.7);
      t.mask[idx * 4 + 3] = sat((m > 0.72 ? (m - 0.72) * 3 : 0) * (0.5 + gr));
    }
  }
  return t;
}

/**
 * Armour plate, 8 m square (the whaler's head and jaws): heavy plates 4 m by
 * 2.67 m in three staggered rows, each a little proud or sunk and its own
 * shade of grey (clearly, so the patchwork of plates reads from a few
 * hundred metres), joined by bevelled seams 6 cm wide with dark gaps, FROST
 * packed in along parts of them. Big bolt heads at each plate's corners and
 * mid-edges; the face scuffed along u, streaked darker by grime, and PITTED
 * by impacts (craters a few mm to 8 cm, dark floors, raised rims of bright
 * bared metal); the plate edges CHIPPED (A channel: bare metal shows through
 * where wear reaches it).
 */
export function armourTile(seed = 71, size = 1024): Tile {
  const M = 8, NX = 2, NY = 3, W = M / NX, H = M / NY;
  const t = newTile(size, M);
  const r = rng(seed);
  const n = NX * NY;
  const tone = new Float32Array(n), lift = new Float32Array(n), gloss = new Float32Array(n), tiltU = new Float32Array(n), tiltV = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    tone[k] = (k % 2 ? 0.1 : -0.1) + (r() - 0.5) * 0.18; // light and dark plates, so the patchwork shows
    lift[k] = (r() - 0.5) * 0.003;
    gloss[k] = (r() - 0.5) * 0.14;
    tiltU[k] = (r() - 0.5) * 0.0015;
    tiltV[k] = (r() - 0.5) * 0.0015;
  }
  const px = M / size;
  const grain = fbm(128, 2, seed + 1);
  const mott = fbm(8, 4, seed + 2);
  const scuff = fbm(6, 3, seed + 3, 14); // streaks along u
  const chipF = fbm(32, 3, seed + 4);
  const mottC = coarseField(size, size, 4, mott);
  // Impact pits, stamped onto the tile (wrapping): radius, depth, and the rim they throw up.
  const pit = new Float32Array(size * size), rimB = new Float32Array(size * size), floor = new Float32Array(size * size);
  for (let k = 0; k < 700; k++) {
    const pu = r() * M, pv = r() * M;
    const rad = 0.006 + 0.075 * r() ** 3; // mostly small
    const depth = rad * (0.08 + 0.07 * r());
    const reach = Math.ceil((rad * 1.6) / px);
    const cx = pu / px, cy = pv / px;
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const X = Math.floor(cx) + dx, Y = Math.floor(cy) + dy;
        const d = Math.hypot((X + 0.5 - cx) * px, (Y + 0.5 - cy) * px) / rad;
        if (d > 1.6) continue;
        const i = ((Y % size) + size) % size * size + (((X % size) + size) % size);
        // A bowl inside, a low rim just outside, fading out by 1.6 radii.
        const bowl = d < 1 ? -(1 - d * d) : 0.25 * Math.max(0, 1 - Math.abs(d - 1.15) / 0.45);
        pit[i] += bowl * depth;
        if (d < 1) floor[i] = Math.max(floor[i], 1 - d);
        if (d > 0.85 && d < 1.35) rimB[i] = Math.max(rimB[i], 1 - Math.abs(d - 1.1) / 0.25);
      }
    }
  }
  const BOLT = 0.04, BOLT_IN = 0.12;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * px, v = (y + 0.5) * px;
      const j = Math.floor(v / H), off = (j % NY) * (W / NY) + W / 6; // each row set across a third of a plate
      const uu = (((u - off) % M) + M) % M;
      const ii = Math.floor(uu / W);
      const k = (j % NY) * NX + (ii % NX);
      const du = uu - ii * W, dv = v - j * H;
      const d = Math.min(du, W - du, dv, H - dv);
      // Seam: a 12 mm gap with a 3 cm bevel either side; frost packed into it here and there.
      const gap = 1 - sstep(0.012, 0.02, d);
      const bevel = 1 - sstep(0.02, 0.05, d);
      // Bolt heads: corners and mid-edges, inset.
      let bolt = 0;
      for (const bu of [BOLT_IN, W / 2, W - BOLT_IN]) {
        for (const bv of [BOLT_IN, H - BOLT_IN]) {
          const br = Math.hypot(du - bu, dv - bv);
          if (br < BOLT) bolt = Math.max(bolt, br < BOLT * 0.55 ? 1 : 0.7);
        }
      }
      const i = y * size + x;
      const gr = grain(u / M, v / M), sc = scuff(u / M, v / M), m = mottC[i];
      let ht = lift[k] + tiltU[k] * (du / W - 0.5) + tiltV[k] * (dv / H - 0.5);
      ht += (m - 0.5) * 0.0015 + (gr - 0.5) * 0.00025 + pit[i];
      ht -= bevel * 0.003 * (1 - d / 0.05) + gap * 0.003;
      ht += bolt * 0.004;
      // Chips: near a plate's edge, where the noise says so (not in the frosty gap).
      const chip = (1 - sstep(0.025, 0.12, d)) * (chipF(u / M, v / M) > 0.6 ? 1 : 0) * (1 - gap);
      ht -= chip * 0.0012;
      t.height[i] = ht;
      const frost = gap * (mott(v / M, u / M) > 0.55 ? 0.8 + 0.2 * gr : 0);
      const shade = tone[k] + (m - 0.5) * 0.3 + (sc - 0.5) * 0.22 + (gr - 0.5) * 0.06;
      t.mask[i * 4] = sat(0.5 * (1 + shade - bevel * (1 - gap) * 0.25 - gap * 0.55 - floor[i] * 0.4 + rimB[i] * 0.12 - bolt * 0.04) * (1 - frost) + frost * 0.82);
      t.mask[i * 4 + 1] = sat(0.5 + gloss[k] + (sc - 0.5) * 0.25 + frost * 0.35 + floor[i] * 0.1 - rimB[i] * 0.12);
      t.mask[i * 4 + 2] = sat(1 - bevel * (1 - gap) * 0.35 - floor[i] * 0.3);
      t.mask[i * 4 + 3] = sat(Math.max(chip * 1.3, rimB[i] * 0.9, bolt * 0.55, (1 - sstep(0.025, 0.06, d)) * (1 - gap) * 0.55) * (0.55 + 0.7 * gr) - 0.12);
    }
  }
  return t;
}

/** Tangent-space normal map (RGBA, +Y = +v) from a tile's height, wrapping at the edges. */
export function heightToNormal(t: Tile, gain = 1): Uint8Array {
  const { size, height } = t;
  const px = t.metres / size;
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const h = (xx: number, yy: number) => height[((yy + size) % size) * size + ((xx + size) % size)];
      const dx = ((h(x + 1, y) - h(x - 1, y)) / (2 * px)) * gain;
      const dy = ((h(x, y + 1) - h(x, y - 1)) / (2 * px)) * gain;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      out[i] = Math.round(((-dx / l) * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round(((-dy / l) * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round(((1 / l) * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

export function maskBytes(t: Tile): Uint8Array {
  const out = new Uint8Array(t.mask.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(sat(t.mask[i]) * 255);
  return out;
}

// ====================================================================== textures
export function dataTexture(data: Uint8Array, w: number, h: number, o: { srgb?: boolean; repeat?: boolean; name?: string } = {}): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = o.repeat === false ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.name = o.name ?? '';
  t.needsUpdate = true;
  return releaseTextureAfterUpload(t); // never painted again: the pixels go once on the GPU
}

export type DetailKind = 'plating' | 'machinery' | 'foil' | 'radiator' | 'tiles' | 'ablator' | 'armour';
export interface Detail { mask: THREE.DataTexture; normal: THREE.DataTexture; metres: number }

const details = new Map<DetailKind, Detail>();
/** The shared detail textures of one kind (made on first use). */
export function detail(kind: DetailKind): Detail {
  let d = details.get(kind);
  if (d) return d;
  const t = kind === 'plating' ? platingTile() : kind === 'machinery' ? machineryTile() : kind === 'foil' ? foilTile() : kind === 'tiles' ? shieldTile() : kind === 'ablator' ? ablatorTile() : kind === 'armour' ? armourTile() : radiatorTile();
  const gain = kind === 'foil' ? 0.6 : kind === 'tiles' ? 0.7 : 1;
  d = {
    mask: dataTexture(maskBytes(t), t.size, t.size, { name: `${kind}-mask` }),
    normal: dataTexture(heightToNormal(t, gain), t.size, t.size, { name: `${kind}-normal` }),
    metres: t.metres,
  };
  details.set(kind, d);
  return d;
}

let grimeTex: THREE.DataTexture | null = null;
/** Slow tileable noise (R, G, B: three independent fields) for large-scale dirt and gloss variation. */
function grime(): THREE.DataTexture {
  if (grimeTex) return grimeTex;
  const S = 256;
  const f = [fbm(4, 5, 101), fbm(4, 5, 202), fbm(8, 4, 303)];
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(sat((f[c](x / S, y / S) - 0.5) * 2.2 + 0.5) * 255);
    data[i + 3] = 255;
  }
  return (grimeTex = dataTexture(data, S, S, { name: 'grime' }));
}

// ====================================================================== materials
export interface SurfaceSpec {
  name: string;
  /** Base colour (sRGB), multiplied with the atlas if there is one. */
  color?: THREE.ColorRepresentation;
  detail: DetailKind;
  roughness: number;
  metalness: number;
  /** Detail normal strength. */
  normalScale?: number;
  /** 0..1: how readily paint has worn through at edges and fasteners. */
  wear?: number;
  /** 0..1: large-scale dirt and gloss variation. */
  grime?: number;
  /** Unique layer on the second uv set: RGB albedo (sRGB), A grime 0..1. */
  atlas?: THREE.DataTexture;
  /** Colour metal shows through where worn. */
  bare?: THREE.ColorRepresentation;
  side?: THREE.Side;
  /**
   * Self-light (sRGB colour, intensity), as for a warm lens or glowing panel. On a 'radiator'
   * surface it is the glow of the coolant tubes alone at full heat, scaled by radiatorHeat:
   * cold (and in previews) the panels are plain dark grey.
   */
  emissive?: [THREE.ColorRepresentation, number];
  /** Draw a ship's hull damage on it (render/damageskin.ts; default true: costs one uniform test where there is none). */
  damage?: boolean;
}

/**
 * How hot the flown ship's radiators run, 0 (cold) .. 1 (drive at full for a while): main.ts
 * sets it from the main drive's recent use. One value for every radiator surface.
 */
export const radiatorHeat = uniform(0);

/** A two-layer surface material (see the file comment). userData.tile is its detail tile size in metres, for bake(). */
export function surface(s: SurfaceSpec): THREE.MeshStandardNodeMaterial {
  const d = detail(s.detail);
  const m = new THREE.MeshStandardNodeMaterial({ side: s.side ?? THREE.FrontSide });
  m.name = s.name;
  const tuv = uv();
  const mask = texture(d.mask, tuv);
  const big = texture(grime(), tuv.mul(d.metres / 37));
  const base = s.atlas ? texture(s.atlas, uv(1)) : vec4(col(s.color ?? 0xffffff), float(0));
  const tint = s.atlas && s.color !== undefined ? col(s.color) : vec3(1, 1, 1);
  const dirt = clamp(base.a.add(big.r.sub(0.5).mul(s.grime ?? 0.3)), 0, 1);
  const wear = smoothstep(float(1.02 - (s.wear ?? 0)), float(1.12 - (s.wear ?? 0)), mask.a.add(big.g.sub(0.5).mul(0.3)));
  let albedo = base.rgb.mul(tint).mul(mask.r.mul(2)).mul(mix(float(1), mask.b, 0.6));
  albedo = mix(albedo, albedo.mul(vec3(0.5, 0.46, 0.4)), dirt.mul(0.7));
  albedo = mix(albedo, col(s.bare ?? 0x8a8b8d), wear);
  const roughness = mix(clamp(mask.g.sub(0.5).mul(0.6).add(s.roughness).add(dirt.mul(0.2)).add(big.b.sub(0.5).mul(0.12)), 0.04, 1), float(0.4), wear);
  const metalness = mix(float(s.metalness), float(0.9), wear);
  const normal = normalMap(texture(d.normal, tuv), vec2(s.normalScale ?? 1, s.normalScale ?? 1));
  const ao = mix(float(1), mask.b, 0.8);
  let emissive = null;
  if (s.emissive && s.detail === 'radiator') {
    // Only the tubes glow, and only while hot: a uniform panel-wide glow read as a red slab in sunlight.
    const tubes = clamp(mask.a.mul(1 / 0.3), 0, 1);
    emissive = col(s.emissive[0]).mul(s.emissive[1]).mul(tubes).mul(radiatorHeat);
    m.userData.hotGlow = s.emissive;
  } else if (s.emissive) {
    m.emissive = new THREE.Color(s.emissive[0]);
    m.emissiveIntensity = s.emissive[1];
  }
  if (s.damage === false) {
    m.colorNode = vec4(albedo, 1);
    m.roughnessNode = roughness;
    m.metalnessNode = metalness;
    m.normalNode = normal;
    m.aoNode = ao;
    if (emissive) m.emissiveNode = emissive;
  } else {
    // Hull damage (render/damageskin.ts): worked out once, in the colour (built first), and read by the rest.
    const dmg = damageLook(s.detail === 'radiator');
    m.colorNode = vec4(dmg.albedo(albedo, mask.b, metalness), 1);
    m.roughnessNode = dmg.roughness(roughness);
    m.metalnessNode = dmg.metalness(metalness);
    m.normalNode = dmg.normal(normal);
    m.aoNode = dmg.ao(ao);
    m.emissiveNode = dmg.emissive(emissive);
    m.positionNode = dmg.position(); // D3: pushed in round crumpled dents
    if (s.detail === 'radiator') m.maskNode = dmg.mask(); // D2: cells gone are cut out
  }
  m.userData.detail = s.detail;
  m.userData.tile = d.metres;
  m.userData.previewColor = s.atlas ? 0xffffff : s.color;
  if (s.atlas) {
    m.userData.previewMap = s.atlas;
    m.userData.previewUV1 = true;
  }
  m.userData.textures = [d.mask, d.normal, grime(), ...(s.atlas ? [s.atlas] : [])];
  return m;
}

/**
 * Rocket-bell metal, heat-tinted along the bell: v = 0 at the throat, 1 at the
 * lip (as revolve() lays it out). Outside: straw and blue temper colours near
 * the throat fading to dull grey-brown; inside: soot, darkest at the throat.
 */
export function bellMaterial(inside: boolean): THREE.MeshStandardNodeMaterial {
  const d = detail('machinery');
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.FrontSide });
  m.name = inside ? 'bell-inside' : 'bell-outside';
  const t = uv().y;
  const mask = texture(d.mask, vec2(uv().x.mul(8), t.mul(2)));
  let c;
  if (inside) {
    c = mix(vec3(0.03, 0.028, 0.026), vec3(0.16, 0.13, 0.11), smoothstep(0, 1, t));
  } else {
    const straw = vec3(0.55, 0.42, 0.22), blue = vec3(0.18, 0.2, 0.32), grey = vec3(0.3, 0.28, 0.26);
    c = mix(mix(straw, blue, smoothstep(0.05, 0.3, t)), grey, smoothstep(0.25, 0.75, t));
  }
  m.colorNode = vec4(c.mul(mask.r.mul(2)), 1);
  m.roughnessNode = float(inside ? 0.85 : 0.42).add(mask.g.sub(0.5).mul(0.4));
  m.metalnessNode = float(inside ? 0.3 : 0.9);
  m.userData.previewColor = inside ? 0x1a1816 : 0x5d5247;
  m.userData.textures = [d.mask];
  return m;
}

/** Yellow and black hazard banding, 25 cm stripes at 45 degrees (in tile units of 1 m). */
export function hazardMaterial(a: THREE.ColorRepresentation = 0xd9a520, b: THREE.ColorRepresentation = 0x1b1b1c): THREE.MeshStandardNodeMaterial {
  const d = detail('machinery');
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = 'hazard';
  const s = uv().x.add(uv().y).mul(d.metres * 2).fract();
  const mask = texture(d.mask, uv());
  m.colorNode = vec4(mix(col(a), col(b), smoothstep(0.48, 0.52, s)).mul(mask.r.mul(2)), 1);
  m.roughnessNode = float(0.6).add(mask.g.sub(0.5).mul(0.4));
  m.metalnessNode = float(0.1);
  m.normalNode = normalMap(texture(d.normal, uv()), vec2(0.5, 0.5));
  m.userData.tile = d.metres;
  m.userData.previewColor = a;
  m.userData.textures = [d.mask, d.normal];
  return m;
}

/** Unlit glow (window light, lamp lens, running light). */
export function glow(color: THREE.ColorRepresentation, name: string): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color, toneMapped: false });
  m.name = name;
  return m;
}

/** Dark glazing that reflects. */
export function glass(name = 'glass'): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0x0b1016, roughness: 0.06, metalness: 0.4 });
  m.name = name;
  return m;
}

// ====================================================================== shapes
type V3 = [number, number, number];

function soup(pos: number[], nor: number[], uvs: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

/** Push a flat convex polygon (fan), wound and lit to face away from `centre`. */
function convexFace(pos: number[], nor: number[], uvs: number[], pts: V3[], centre: V3 = [0, 0, 0]) {
  const a = new THREE.Vector3(...pts[0]), b = new THREE.Vector3(...pts[1]), c = new THREE.Vector3(...pts[2]);
  const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  const g = new THREE.Vector3();
  for (const p of pts) g.add(new THREE.Vector3(...p));
  g.divideScalar(pts.length).sub(new THREE.Vector3(...centre));
  const flip = n.dot(g) < 0;
  if (flip) n.negate();
  for (let k = 1; k < pts.length - 1; k++) {
    for (const p of flip ? [pts[0], pts[k + 1], pts[k]] : [pts[0], pts[k], pts[k + 1]]) {
      pos.push(...p);
      nor.push(n.x, n.y, n.z);
      uvs.push(0, 0);
    }
  }
}

/** A box sx x sy x sz centred on the origin with every edge chamfered by `b` (flat shaded, 44 triangles). */
export function chamferBox(sx: number, sy: number, sz: number, b: number): THREE.BufferGeometry {
  const h = [sx / 2, sy / 2, sz / 2];
  b = Math.min(b, ...h.map((v) => v * 0.45));
  const i = h.map((v) => v - b);
  const pos: number[] = [], nor: number[] = [], uvs: number[] = [];
  const P = (ax: number[], s: number[]): V3 => [s[0] * ax[0], s[1] * ax[1], s[2] * ax[2]];
  // Faces.
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
    const pts: V3[] = [];
    for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const v = [0, 0, 0];
      v[a] = s * h[a];
      v[(a + 1) % 3] = p * i[(a + 1) % 3];
      v[(a + 2) % 3] = q * i[(a + 2) % 3];
      pts.push(v as V3);
    }
    convexFace(pos, nor, uvs, pts);
  }
  // Edge chamfers.
  for (let a = 0; a < 3; a++) {
    const b1 = (a + 1) % 3, b2 = (a + 2) % 3;
    for (const s1 of [-1, 1]) for (const s2 of [-1, 1]) {
      const pts: V3[] = [];
      for (const [e1, e2, t] of [[1, 0, -1], [1, 0, 1], [0, 1, 1], [0, 1, -1]]) {
        const v = [0, 0, 0];
        v[a] = t * i[a];
        v[b1] = s1 * (e1 ? h[b1] : i[b1]);
        v[b2] = s2 * (e2 ? h[b2] : i[b2]);
        pts.push(v as V3);
      }
      convexFace(pos, nor, uvs, pts);
    }
  }
  // Corners.
  for (const sx_ of [-1, 1]) for (const sy_ of [-1, 1]) for (const sz_ of [-1, 1]) {
    const s = [sx_, sy_, sz_];
    convexFace(pos, nor, uvs, [P([h[0], i[1], i[2]], s), P([i[0], h[1], i[2]], s), P([i[0], i[1], h[2]], s)]);
  }
  return soup(pos, nor, uvs);
}

/**
 * Surface of revolution about +X through profile points [x, r], flat-shaded
 * along the profile (each segment its own band, so chamfers and shoulders stay
 * crisp) and smooth round it. uv: u round (0..1), v along the profile by length
 * (0..1). Order the profile so the outside is on the left walking along it
 * (aft to fore over the top), or pass inward = true for the inside of a shell.
 */
export function revolve(profile: [number, number][], sides: number, inward = false, arc = Math.PI * 2, a0 = 0): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uvs: number[] = [];
  const lens = [0];
  for (let k = 1; k < profile.length; k++) lens.push(lens[k - 1] + Math.hypot(profile[k][0] - profile[k - 1][0], profile[k][1] - profile[k - 1][1]));
  const L = lens[lens.length - 1] || 1;
  for (let k = 0; k < profile.length - 1; k++) {
    const [x0, r0] = profile[k], [x1, r1] = profile[k + 1];
    const dx = x1 - x0, dr = r1 - r0;
    if (Math.hypot(dx, dr) < 1e-9) continue;
    let nx = -dr, nr = dx;
    const l = Math.hypot(nx, nr);
    nx /= l; nr /= l;
    if (inward) { nx = -nx; nr = -nr; }
    for (let j = 0; j < sides; j++) {
      const t0 = a0 + (j / sides) * arc, t1 = a0 + ((j + 1) / sides) * arc;
      const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
      const quad: [number, number, number, number, number][] = [
        [x0, r0, c0, s0, j / sides], [x1, r1, c0, s0, j / sides], [x1, r1, c1, s1, (j + 1) / sides], [x0, r0, c1, s1, (j + 1) / sides],
      ];
      const vs = quad.map(([x, r, c, s, u], q) => ({ p: [x, r * c, r * s], n: [nx, nr * c, nr * s], uv: [u, (q === 1 || q === 2 ? lens[k + 1] : lens[k]) / L] }));
      for (const tri of [[0, 1, 2], [0, 2, 3]]) {
        let [a, b, c] = tri.map((q) => vs[q]);
        const e1 = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]], e2 = [c.p[0] - a.p[0], c.p[1] - a.p[1], c.p[2] - a.p[2]];
        const cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0];
        // Skip slivers where a point lies on the axis.
        if (Math.hypot(cx, cy, cz) < 1e-10) continue;
        // Wind to agree with the shading normal (taken at the triangle's middle).
        const mn = [a.n, b.n, c.n].reduce((s, n) => [s[0] + n[0], s[1] + n[1], s[2] + n[2]], [0, 0, 0]);
        if (cx * mn[0] + cy * mn[1] + cz * mn[2] < 0) [b, c] = [c, b];
        for (const v of [a, b, c]) { pos.push(...v.p); nor.push(...v.n); uvs.push(...v.uv); }
      }
    }
  }
  return soup(pos, nor, uvs);
}

/** A round bar (or pipe) from a to b, radius r, as a mesh. */
export function rodMesh(mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): THREE.Mesh {
  const d = b.clone().sub(a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), sides, 1, false), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}

// ====================================================================== merging
/**
 * Replace every mesh under `root` (but not under any of `skip`, and not
 * InstancedMeshes) with one merged mesh per material, in root's own frame.
 * Detail uvs are assigned on the way: by box projection in metres
 * (`metresPerUnit` converts root's units), divided by the material's
 * userData.tile; meshes with userData.uv = 'keep' keep theirs (and a second
 * uv set, uv1, is carried through when present). Returns the merged meshes.
 */
export function bake(root: THREE.Object3D, metresPerUnit: number, skip: THREE.Object3D[] = []): THREE.Mesh[] {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const found: THREE.Mesh[] = [];
  const walk = (o: THREE.Object3D) => {
    if (skip.includes(o)) return;
    if ((o as THREE.Mesh).isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && !o.userData.noBake) found.push(o as THREE.Mesh);
    for (const c of o.children) walk(c);
  };
  for (const c of root.children) walk(c);
  const n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const m of found) {
    const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    const mat = m.material as THREE.Material;
    const tile = (mat.userData.tile as number | undefined) ?? 1;
    if (m.userData.uv !== 'keep') {
      const p = geo.attributes.position;
      const uvA = new Float32Array(p.count * 2);
      const k = metresPerUnit / tile;
      for (let t = 0; t + 2 < p.count; t += 3) {
        a.fromBufferAttribute(p, t);
        b.fromBufferAttribute(p, t + 1);
        c.fromBufferAttribute(p, t + 2);
        n.subVectors(b, a).cross(c.clone().sub(a));
        const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
        for (let j = 0; j < 3; j++) {
          const v = j === 0 ? a : j === 1 ? b : c;
          let u: number, w: number;
          if (ax >= ay && ax >= az) { u = v.y; w = v.z; } else if (ay >= az) { u = v.x; w = v.z; } else { u = v.x; w = v.y; }
          uvA[(t + j) * 2] = u * k;
          uvA[(t + j) * 2 + 1] = w * k;
        }
      }
      geo.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
    }
    // Part tag (render/parttags.ts): what the builder said of this mesh or a group above it, carried through the merge.
    const hint = hintedPart(m, root);
    if (hint) geo.setAttribute(PART_ATTR, new THREE.BufferAttribute(new Uint8Array(geo.attributes.position.count).fill(partIndex(hint)), 1));
    else if (m.geometry.attributes[PART_ATTR] && !m.geometry.index) geo.setAttribute(PART_ATTR, (m.geometry.attributes[PART_ATTR] as THREE.BufferAttribute).clone());
    if (!groups.has(mat)) groups.set(mat, []);
    groups.get(mat)!.push(geo);
    m.removeFromParent();
  }
  const prune = (o: THREE.Object3D) => {
    for (const ch of [...o.children]) {
      if (skip.includes(ch)) continue;
      prune(ch);
      if (!(ch as THREE.Mesh).isMesh && ch.children.length === 0 && ch.type === 'Group' && !ch.name) ch.removeFromParent();
    }
  };
  prune(root);
  const out: THREE.Mesh[] = [];
  for (const [mat, geos] of groups) {
    let count = 0;
    const hasUv1 = geos.some((g) => g.attributes.uv1);
    for (const g of geos) count += g.attributes.position.count;
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uvs = new Float32Array(count * 2);
    const uv1 = hasUv1 ? new Float32Array(count * 2) : null;
    const tagged = geos.some((g) => g.attributes[PART_ATTR]);
    const part = tagged ? new Uint8Array(count).fill(PART_UNKNOWN) : null;
    let at = 0;
    for (const g of geos) {
      const k = g.attributes.position.count;
      if (part && g.attributes[PART_ATTR]) part.set(g.attributes[PART_ATTR].array as Uint8Array, at);
      pos.set(g.attributes.position.array as Float32Array, at * 3);
      nor.set(g.attributes.normal.array as Float32Array, at * 3);
      if (g.attributes.uv) uvs.set(g.attributes.uv.array as Float32Array, at * 2);
      if (uv1 && g.attributes.uv1) uv1.set(g.attributes.uv1.array as Float32Array, at * 2);
      at += k;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    if (uv1) merged.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
    if (part) merged.setAttribute(PART_ATTR, new THREE.BufferAttribute(part, 1));
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = mat.name;
    root.add(mesh);
    out.push(mesh);
  }
  return out;
}

// ====================================================================== raster (for atlases)
/** A float RGBA image with antialiased polygon and stroke fills, for painting atlases without a canvas. Rows top-down. */
export class Raster {
  readonly data: Float32Array;
  constructor(readonly w: number, readonly h: number) {
    this.data = new Float32Array(w * h * 4);
  }
  /** Blend colour [r, g, b, a?] (0..1, a = the alpha channel's new value) at coverage*alpha into pixel i. */
  private put(i: number, c: number[], k: number, channels: number) {
    const d = this.data;
    for (let j = 0; j < channels; j++) d[i * 4 + j] += (c[j] - d[i * 4 + j]) * k;
  }
  fill(c: number[]) {
    for (let i = 0; i < this.w * this.h; i++) for (let j = 0; j < 4; j++) this.data[i * 4 + j] = c[j];
  }
  /** Fill a polygon (pixel coordinates) at opacity `alpha`; `channels` 3 leaves alpha alone, 4 writes c[3] too. */
  poly(pts: [number, number][], c: number[], alpha = 1, channels = 3) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const X0 = Math.max(0, Math.floor(x0)), X1 = Math.min(this.w - 1, Math.ceil(x1)), Y0 = Math.max(0, Math.floor(y0)), Y1 = Math.min(this.h - 1, Math.ceil(y1));
    const S = 4;
    const n = pts.length;
    for (let y = Y0; y <= Y1; y++) {
      // Crossings for each of S sub-rows.
      const rows: number[][] = [];
      for (let s = 0; s < S; s++) {
        const sy = y + (s + 0.5) / S;
        const xs: number[] = [];
        for (let k = 0; k < n; k++) {
          const [ax, ay] = pts[k], [bx, by] = pts[(k + 1) % n];
          if ((ay <= sy && by > sy) || (by <= sy && ay > sy)) xs.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
        }
        xs.sort((p, q) => p - q);
        rows.push(xs);
      }
      for (let x = X0; x <= X1; x++) {
        let cov = 0;
        for (const xs of rows) {
          for (let k = 0; k + 1 < xs.length; k += 2) {
            const l = Math.max(x, xs[k]), r = Math.min(x + 1, xs[k + 1]);
            if (r > l) cov += r - l;
          }
        }
        if (cov > 0) this.put(y * this.w + x, c, (cov / S) * alpha, channels);
      }
    }
  }
  rect(x0: number, y0: number, x1: number, y1: number, c: number[], alpha = 1, channels = 3) {
    this.poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], c, alpha, channels);
  }
  /** Thick line segments with square-ish ends (distance field, antialiased). */
  stroke(segs: [number, number, number, number][], width: number, c: number[], alpha = 1, channels = 3) {
    for (const [ax, ay, bx, by] of segs) {
      const X0 = Math.max(0, Math.floor(Math.min(ax, bx) - width)), X1 = Math.min(this.w - 1, Math.ceil(Math.max(ax, bx) + width));
      const Y0 = Math.max(0, Math.floor(Math.min(ay, by) - width)), Y1 = Math.min(this.h - 1, Math.ceil(Math.max(ay, by) + width));
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
      for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
        // Chebyshev-like distance gives squared stroke ends, stencil fashion.
        const qx = px - (ax + t * dx), qy = py - (ay + t * dy);
        const d = Math.hypot(qx, qy);
        const cov = sat(width / 2 - d + 0.5);
        if (cov > 0) this.put(y * this.w + x, c, cov * alpha, channels);
      }
    }
  }
  /** Bytes, top row first flipped to bottom-up (DataTexture rows run from v = 0). */
  bytes(): Uint8Array {
    const out = new Uint8Array(this.w * this.h * 4);
    for (let y = 0; y < this.h; y++) {
      const src = y * this.w * 4, dst = (this.h - 1 - y) * this.w * 4;
      for (let i = 0; i < this.w * 4; i++) out[dst + i] = Math.round(sat(this.data[src + i]) * 255);
    }
    return out;
  }
}

/**
 * Stencil glyphs for registration markings: strokes on a 4 x 6 grid (x right,
 * y up), broken where a stencil's bridges would be. Unknown characters are
 * skipped (a space advances).
 */
const GLYPHS: Record<string, number[][]> = {
  '0': [[0, 0.4, 0, 5.6], [4, 0.4, 4, 5.6], [0.4, 6, 3.6, 6], [0.4, 0, 3.6, 0]],
  '1': [[2, 0, 2, 6], [0.8, 4.8, 2, 6], [0.8, 0, 3.2, 0]],
  '2': [[0, 6, 4, 6], [4, 6, 4, 3.4], [4, 3, 0, 3], [0, 2.6, 0, 0], [0.4, 0, 4, 0]],
  '3': [[0, 6, 3.6, 6], [4, 5.6, 4, 3.4], [1, 3, 3.6, 3], [4, 2.6, 4, 0.4], [0, 0, 3.6, 0]],
  '4': [[0, 6, 0, 3], [0, 3, 3.6, 3], [3, 6, 3, 0]],
  '5': [[4, 6, 0.4, 6], [0, 6, 0, 3.4], [0, 3, 3.6, 3], [4, 2.6, 4, 0.4], [3.6, 0, 0, 0]],
  '6': [[3.6, 6, 0.4, 6], [0, 5.6, 0, 0.4], [0.4, 0, 3.6, 0], [4, 0.4, 4, 2.6], [3.6, 3, 0.4, 3]],
  '7': [[0, 6, 4, 6], [4, 5.6, 1.6, 0]],
  '8': [[0.4, 6, 3.6, 6], [0, 5.6, 0, 3.4], [4, 5.6, 4, 3.4], [0.4, 3, 3.6, 3], [0, 2.6, 0, 0.4], [4, 2.6, 4, 0.4], [0.4, 0, 3.6, 0]],
  '9': [[0.4, 6, 3.6, 6], [0, 5.6, 0, 3.4], [0.4, 3, 3.6, 3], [4, 5.6, 4, 0.4], [3.6, 0, 0.4, 0]],
  '-': [[0.8, 3, 3.2, 3]],
  A: [[0, 0, 0, 5.6], [4, 0, 4, 5.6], [0.4, 6, 3.6, 6], [0.4, 3, 3.6, 3]],
  B: [[0, 0, 0, 6], [0.4, 6, 3.4, 6], [4, 5.6, 4, 3.4], [0.4, 3, 3.4, 3], [4, 2.6, 4, 0.4], [0.4, 0, 3.4, 0]],
  C: [[4, 6, 0.4, 6], [0, 5.6, 0, 0.4], [0.4, 0, 4, 0]],
  D: [[0, 0, 0, 6], [0.4, 6, 3, 6], [4, 5, 4, 1], [0.4, 0, 3, 0]],
  E: [[4, 6, 0.4, 6], [0, 6, 0, 0], [0.4, 3, 3, 3], [0.4, 0, 4, 0]],
  F: [[4, 6, 0.4, 6], [0, 6, 0, 0], [0.4, 3, 3, 3]],
  H: [[0, 0, 0, 6], [4, 0, 4, 6], [0.4, 3, 3.6, 3]],
  K: [[0, 0, 0, 6], [0.6, 3, 4, 6], [0.9, 3.4, 4, 0]],
  L: [[0, 6, 0, 0], [0.4, 0, 4, 0]],
  M: [[0, 0, 0, 6], [4, 0, 4, 6], [0.4, 6, 2, 3.4], [3.6, 6, 2, 3.4]],
  N: [[0, 0, 0, 6], [4, 0, 4, 6], [0.4, 5.6, 3.6, 0.4]],
  P: [[0, 0, 0, 6], [0.4, 6, 3.6, 6], [4, 5.6, 4, 3.4], [0.4, 3, 3.6, 3]],
  R: [[0, 0, 0, 6], [0.4, 6, 3.6, 6], [4, 5.6, 4, 3.4], [0.4, 3, 3.6, 3], [1.8, 2.6, 4, 0]],
  S: [[4, 6, 0.4, 6], [0, 5.6, 0, 3.4], [0.4, 3, 3.6, 3], [4, 2.6, 4, 0.4], [3.6, 0, 0, 0]],
  T: [[0, 6, 4, 6], [2, 5.6, 2, 0]],
  U: [[0, 6, 0, 0.4], [4, 6, 4, 0.4], [0.4, 0, 3.6, 0]],
  V: [[0, 6, 2, 0], [4, 6, 2, 0]],
  X: [[0, 6, 4, 0], [0, 0, 4, 6]],
  G: [[4, 6, 0.4, 6], [0, 5.6, 0, 0.4], [0.4, 0, 4, 0], [4, 0.4, 4, 2.6], [4, 3, 2.2, 3]],
  I: [[0.8, 6, 3.2, 6], [2, 5.6, 2, 0.4], [0.8, 0, 3.2, 0]],
  J: [[1.2, 6, 4, 6], [4, 5.6, 4, 0.4], [3.6, 0, 0.4, 0], [0, 0.4, 0, 1.6]],
  O: [[0, 0.4, 0, 5.6], [4, 0.4, 4, 5.6], [0.4, 6, 3.6, 6], [0.4, 0, 3.6, 0]],
  Q: [[0, 0.4, 0, 5.6], [4, 1.2, 4, 5.6], [0.4, 6, 3.6, 6], [0.4, 0, 3, 0], [2.4, 1.6, 4, 0]],
  W: [[0, 6, 0.8, 0], [0.8, 0, 2, 3.6], [2, 3.6, 3.2, 0], [3.2, 0, 4, 6]],
  Y: [[0, 6, 2, 3], [4, 6, 2, 3], [2, 3, 2, 0]],
  Z: [[0, 6, 4, 6], [4, 6, 0, 0], [0, 0, 4, 0]],
  '(': [[2.8, 6, 1.6, 4.6], [1.6, 4.6, 1.6, 1.4], [1.6, 1.4, 2.8, 0]],
  ')': [[1.2, 6, 2.4, 4.6], [2.4, 4.6, 2.4, 1.4], [2.4, 1.4, 1.2, 0]],
};

/** Stroke a string of stencil glyphs: (x, y) the top-left in pixels, h the cap height in pixels, sx a horizontal stretch. */
export function stencilText(r: Raster, text: string, x: number, y: number, h: number, c: number[], sx = 1, alpha = 1): number {
  const k = h / 6, wid = h * 0.15;
  let at = x;
  for (const ch of text.toUpperCase()) {
    const g = GLYPHS[ch];
    if (g) {
      r.stroke(g.map(([ax, ay, bx, by]) => [at + ax * k * sx, y + (6 - ay) * k, at + bx * k * sx, y + (6 - by) * k] as [number, number, number, number]), wid, c, alpha);
    }
    at += (4 + 1.6) * k * sx;
  }
  return at - x;
}
