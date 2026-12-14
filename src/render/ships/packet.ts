// Packet (fast mail, passengers and light cargo), modelled by hand from
// art/concepts/courier2-ortho.png.
// Local frame: +X forward (nose), +Y port, +Z up.
//
// The shape is laid out in design units and then scaled by SCALE to metres:
// 45 units long, so 112 m. Crews live aboard for months, so it is five decks
// deep, and the detail (portholes, bridge windows, hatches, rails) is sized in
// metres so that it reads at that scale.
//
// The hull is a loft through eight-sided cross-sections with chamfered edges,
// flat shaded. Its surface is two layers (render/hullkit.ts): a repeating
// 5 m plating tile (seams, rivets, oil-canning) on the first uv set, and a
// unique paint atlas on the second, painted here in plain typed arrays: white
// thermal paint, a charcoal belly, stencilled numerals, hatch surrounds,
// scorch round every thruster and at the drive end, streaks running aft (she
// lands on her tail, so aft is down), and pitting on the nose. Everything
// else is merged into one mesh per material; the portholes are instanced.
import * as THREE from 'three/webgpu';
import { tagParts } from '../parttags';
import { PACKET_LAYOUT } from '../../sim/damage';
import { releaseGeometryAfterUpload, releaseTextureAfterUpload } from '../release';
import {
  Lattice, Raster, bake, coarseField, bellMaterial, chamferBox, glass, glow, hazardMaterial, revolve, rng, rodMesh, stencilText, surface,
} from '../hullkit';

/** Metres per design unit. */
export const SCALE = 2.5;

export interface PacketOptions {
  /** Hull numeral stencilled on both bows and quarters. */
  numeral?: string;
  /** Accent colour (CSS): hatch surrounds, keep-out marks, hazard banding. */
  accent?: string;
  /** Seed for weathering and which portholes are lit. */
  seed?: number;
  /** 0 new from the yard .. 1 long in service. Default 0.5. */
  weathering?: number;
}

type Pt = [number, number];
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ---------- hull shape ----------
/** One cross-section: half-widths at roof, waist and keel, and the heights between. */
interface Station { x: number; wt: number; wm: number; wb: number; zt: number; zs: number; zl: number; zb: number }

const FULL = { wt: 2.4, wm: 4.6, wb: 3.2, zt: 3.4, zs: 1.4, zl: -2.4, zb: -3.4 };
const STATIONS: Station[] = [
  { x: 22.5, wt: 0.9, wm: 1.3, wb: 0.9, zt: -1.2, zs: -1.5, zl: -2.0, zb: -2.3 }, // blunt nose tip, set low
  { x: 17, wt: 1.6, wm: 3.0, wb: 2.2, zt: 0.2, zs: -0.6, zl: -2.2, zb: -3.0 },
  { x: 11, wt: 2.2, wm: 4.4, wb: 3.0, zt: 2.6, zs: 1.0, zl: -2.4, zb: -3.4 },
  { x: 6, ...FULL },
  { x: -14, ...FULL },
  { x: -16, wt: 2.0, wm: 3.6, wb: 2.6, zt: 2.8, zs: 1.2, zl: -2.0, zb: -2.8 },
];

/** The cross-section at x, interpolated between stations (clamped to the hull's length). */
function sectionAt(x: number): Station {
  if (x >= STATIONS[0].x) return STATIONS[0];
  for (let i = 0; i < STATIONS.length - 1; i++) {
    const a = STATIONS[i], b = STATIONS[i + 1];
    if (x <= a.x && x >= b.x) {
      const t = (a.x - x) / (a.x - b.x);
      const l = (p: number, q: number) => p + (q - p) * t;
      return { x, wt: l(a.wt, b.wt), wm: l(a.wm, b.wm), wb: l(a.wb, b.wb), zt: l(a.zt, b.zt), zs: l(a.zs, b.zs), zl: l(a.zl, b.zl), zb: l(a.zb, b.zb) };
    }
  }
  return STATIONS[STATIONS.length - 1];
}

/**
 * Whether a point (design units) lies inside the hull's loft, and by how much:
 * the distance outside the section's octagon (negative inside), design units.
 * Coarse (the facets are straight between stations); for clearance checks.
 */
export function hullClearance(x: number, y: number, z: number): number {
  if (x > STATIONS[0].x || x < STATIONS[STATIONS.length - 1].x) return Infinity;
  const c = corners(sectionAt(x));
  let d = -Infinity;
  for (let k = 0; k < 8; k++) {
    const a = c[k], b = c[(k + 1) % 8];
    // Outward normal of edge a->b (the corners go round clockwise seen from ahead: port roof, down the port side, up the starboard).
    let nx = b[1] - a[1], ny = -(b[0] - a[0]);
    const m = Math.hypot(nx, ny);
    if (m < 1e-9) continue;
    nx /= m; ny /= m;
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const cz = c.reduce((s, p) => s + p[1], 0) / 8;
    if (nx * (mid[0] - 0) + ny * (mid[1] - cz) < 0) { nx = -nx; ny = -ny; }
    d = Math.max(d, nx * (y - a[0]) + ny * (z - a[1]));
  }
  return d;
}

/** Height of the middle of the hull's section at x (design units): the axis its faces look away from. */
export const hullCentreZ = (x: number) => {
  const s = sectionAt(x);
  return (s.zt + s.zb) / 2;
};

/** The eight corners of a section, port roof first, going down the port side and up the starboard. */
const corners = (s: Station): Pt[] =>
  [[s.wt, s.zt], [s.wm, s.zs], [s.wm, s.zl], [s.wb, s.zb], [-s.wb, s.zb], [-s.wm, s.zl], [-s.wm, s.zs], [-s.wt, s.zt]];

/**
 * A point on the hull: x along, on the facet from corner k to corner k+1,
 * fraction t of the way across; with the facet's outward normal there.
 */
function onHull(x: number, k: number, t: number): { p: THREE.Vector3; n: THREE.Vector3 } {
  const at = (xx: number) => {
    const c = corners(sectionAt(xx));
    const a = c[k], b = c[(k + 1) % 8];
    return V(xx, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
  };
  const p = at(x);
  const along = at(x + 0.05).sub(at(x - 0.05));
  const c = corners(sectionAt(x));
  const across = V(0, c[(k + 1) % 8][0] - c[k][0], c[(k + 1) % 8][1] - c[k][1]);
  const n = along.cross(across).normalize();
  const s = sectionAt(x);
  if (n.dot(V(0, p.y, p.z - (s.zt + s.zb) / 2)) < 0) n.negate();
  return { p, n };
}

// ---------- the paint atlas ----------
const X_MIN = -16.5, X_MAX = 22.5, LEN = X_MAX - X_MIN;
const Z_MIN = -3.6, Z_MAX = 3.6;
const Y_HALF = 5;
const AW = 2048, ROW = 384, AH = ROW * 4;
/** Rows: 0 port side (nose left), 1 starboard side (nose right), 2 roof, 3 belly. */
const ROW_PORT = 0, ROW_STBD = 1, ROW_ROOF = 2, ROW_BELLY = 3;

const srgb = (hex: string | number): number[] => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b].map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
};
const WHITE = '#dedad0', CHARCOAL = '#3a3b3e', STENCIL = '#2c2d30';

/** Atlas uv (on the second uv set) for a hull point, by the facet's normal. */
function atlasUV(n: THREE.Vector3, p: THREE.Vector3): Pt {
  const v = (row: number, f: number): number => 1 - (row * ROW + f * ROW) / AH;
  if (n.x > 0.9 || n.x < -0.9) return [((p.x - X_MIN) / LEN), v(ROW_ROOF, 1 - (p.y + Y_HALF) / (2 * Y_HALF))];
  if (n.z > 0.85) return [(p.x - X_MIN) / LEN, v(ROW_ROOF, 1 - (p.y + Y_HALF) / (2 * Y_HALF))];
  if (n.z < -0.6) return [(p.x - X_MIN) / LEN, v(ROW_BELLY, (p.y + Y_HALF) / (2 * Y_HALF))];
  const port = n.y >= 0;
  const u = port ? (X_MAX - p.x) / LEN : (p.x - X_MIN) / LEN;
  return [u, v(port ? ROW_PORT : ROW_STBD, 1 - (p.z - Z_MIN) / (Z_MAX - Z_MIN))];
}

interface Paint {
  numeral: string;
  accent: string;
  seed: number;
  weathering: number;
}

/**
 * Paint the atlas: RGB albedo, A grime (0 clean .. 1 sooted). Pure: returns
 * bytes, rows bottom-up, ready for a DataTexture.
 */
export function paintPacketAtlas(o: Paint): Uint8Array {
  const r = new Raster(AW, AH);
  const rnd = rng(o.seed * 7919 + 1);
  const W = o.weathering;
  const white = srgb(WHITE), charcoal = srgb(CHARCOAL), stencil = srgb(STENCIL), accent = srgb(o.accent);
  r.fill([...white, 0.04 + 0.08 * W]);

  // Low-frequency tone and dirt, sampled coarse and spread (cheap over three million pixels).
  const tone = new Lattice(48, 32, rng(o.seed + 3)), dirt = new Lattice(96, 64, rng(o.seed + 4));
  const toneF = coarseField(AW, AH, 4, (u, v) => (tone.at(u * 48, v * 32) - 0.5) * 0.05);
  const dirtF = coarseField(AW, AH, 4, (u, v) => Math.max(0, dirt.at(u * 96, v * 64) - 0.55) * 0.5 * W);
  const d = r.data;
  for (let i = 0; i < AW * AH; i++) {
    const t = toneF[i];
    d[i * 4] *= 1 + t; d[i * 4 + 1] *= 1 + t; d[i * 4 + 2] *= 1 + t * 1.2;
    d[i * 4 + 3] += dirtF[i];
  }

  // --- the two sides
  for (const row of [ROW_PORT, ROW_STBD]) {
    const top = row * ROW;
    const noseLeft = row === ROW_PORT;
    const X = (x: number) => ((noseLeft ? X_MAX - x : x - X_MIN) / LEN) * AW;
    const Z = (z: number) => top + (1 - (z - Z_MIN) / (Z_MAX - Z_MIN)) * ROW;
    const pxPerUnit = AW / LEN;
    const rect = (x0: number, x1: number, z0: number, z1: number, c: number[], a = 1, ch = 3) =>
      r.rect(Math.min(X(x0), X(x1)), Math.min(Z(z0), Z(z1)), Math.max(X(x0), X(x1)), Math.max(Z(z0), Z(z1)), c, a, ch);
    const outline = (x0: number, x1: number, z0: number, z1: number, w: number, c: number[]) => {
      rect(x0, x1, z0, z0 + w, c); rect(x0, x1, z1 - w, z1, c); rect(x0, x0 + w * Math.sign(x1 - x0), z0, z1, c); rect(x1 - w * Math.sign(x1 - x0), x1, z0, z1, c);
    };

    // Charcoal underbody, a soft dirt line above it.
    rect(X_MIN, X_MAX, Z_MIN, -2.3, charcoal);
    rect(X_MIN, X_MAX, -2.3, -1.6, [0.1, 0.09, 0.08, 0.35 * W], 0.25 * W, 4);
    // Recess behind the flank pods.
    rect(-1.5, -13.9, -2.3, 0.6, charcoal);
    // Leg wells under the stowed upper legs (on the shoulder, near the roof).
    rect(-16.4, -9.0, 2.45, 3.05, charcoal);
    // Bridge band (the glazing itself is geometry): a dark surround.
    r.poly(([[16.4, -0.25], [16.4, 0.42], [11, 2.3], [9.7, 2.45], [9.7, 1.75], [11, 1.65]] as Pt[]).map(([x, z]) => [X(x), Z(z)] as [number, number]), charcoal);
    // Main hatch surround, keep-out frames by the side thrusters.
    outline(4.05, 5.25, -1.85, -0.45, 0.06, accent);
    for (const qx of [13.5, -15]) outline(qx + 0.9, qx - 0.9, -1.5, 0.3, 0.05, accent);
    // Vents: small louvred grilles.
    const vent = (x0: number, x1: number, z0: number, z1: number) => {
      rect(x0, x1, z0, z1, charcoal);
      for (let z = z0 + 0.06; z < z1 - 0.03; z += 0.1) rect(x0 - 0.04, x1 + 0.04, z, z + 0.03, srgb('#6d6e70'));
    };
    vent(8.6, 7.9, 1.9, 2.3);
    vent(-0.4, -1.1, 1.9, 2.3);
    vent(10.2, 9.5, -2.0, -1.75);
    // Numerals: on the bow under the bridge, and aft on the quarter. About 1.5 m tall.
    const capH = 0.62 * (ROW / (Z_MAX - Z_MIN));
    const sx = pxPerUnit / (ROW / (Z_MAX - Z_MIN));
    const label = (x: number, z: number) => {
      const w = stencilText(new Raster(1, 1), o.numeral, 0, 0, capH, stencil, sx);
      stencilText(r, o.numeral, X(x) - w / 2, Z(z), capH, stencil, sx);
    };
    label(11.4, -1.3);
    label(-10.5, 2.2);
    // Scorch round the side thrusters: soot fans fore, aft, up and down from each quad.
    for (const qx of [13.5, -15]) {
      const qz = -0.6;
      for (const [dx, dz, len] of [[1, 0, 3.2], [-1, 0, 3.2], [0, 1, 1.6], [0, -1, 1.4]]) {
        for (let k = 0; k < 14; k++) {
          const f = k / 14, w = 0.15 + f * 0.55;
          const cx = qx + dx * (0.6 + f * len), cz = qz + dz * (0.6 + f * len);
          const a = 0.06 * (1 - f) * (0.4 + W);
          rect(cx - (dz ? w : 0.12), cx + (dz ? w : 0.12), cz - (dx ? w : 0.12), cz + (dx ? w : 0.12), [0.13, 0.11, 0.1, 0.9], a, 4);
        }
      }
    }
    // Streaks running aft (down, standing on her tail) from vents, the hatch, and some portholes.
    const streak = (x: number, z: number, len: number, a: number) => {
      for (let k = 0; k < 10; k++) {
        const f = k / 10;
        rect(x - f * len, x - (f + 0.1) * len, z - 0.04 + f * 0.01, z + 0.04 - f * 0.01, [0.35, 0.3, 0.24, 0.5], a * (1 - f) * W, 4);
      }
    };
    for (const [x, z] of [[7.9, 2.1], [-1.1, 2.1], [9.5, -1.85], [4.05, -1.2], [4.05, -0.6]]) streak(x, z, 2 + rnd() * 3, 0.25);
    for (let k = 0; k < 14; k++) streak(12 - rnd() * 26, 1.2 - rnd() * 3.2, 0.6 + rnd() * 2, 0.12);
    // Scorch and soot over the last metres before the drive.
    for (let k = 0; k < 12; k++) {
      const f = k / 12;
      rect(X_MIN, X_MIN + 2.2 * (1 - f), Z_MIN, Z_MAX, [0.09, 0.08, 0.07, 0.9], 0.07 * (0.5 + W), 4);
    }
  }

  // --- roof (from above, nose to the right) and belly (from below, nose to the right)
  for (const row of [ROW_ROOF, ROW_BELLY]) {
    const top = row * ROW;
    const X = (x: number) => ((x - X_MIN) / LEN) * AW;
    const Y = (y: number) => top + (row === ROW_ROOF ? 1 - (y + Y_HALF) / (2 * Y_HALF) : (y + Y_HALF) / (2 * Y_HALF)) * ROW;
    const rect = (x0: number, x1: number, y0: number, y1: number, c: number[], a = 1, ch = 3) =>
      r.rect(Math.min(X(x0), X(x1)), Math.min(Y(y0), Y(y1)), Math.max(X(x0), X(x1)), Math.max(Y(y0), Y(y1)), c, a, ch);
    if (row === ROW_BELLY) {
      rect(X_MIN, X_MAX, -Y_HALF, Y_HALF, charcoal);
      // Lower leg wells.
      for (const s of [1, -1]) rect(-16.4, -9.0, s * 2.9, s * 3.7, srgb('#2a2b2d'));
    } else {
      // Walkway: a dashed charcoal line each side of the spine, and the upper leg wells.
      for (const s of [1, -1]) {
        for (let x = 10; x > -15; x -= 0.8) rect(x, x - 0.5, s * 1.25, s * 1.32, charcoal);
        rect(-16.4, -9.0, s * 2.85, s * 3.55, charcoal);
      }
    }
    // Soot fans from the top and bottom thrusters, along x and across y.
    for (const qx of [13.5, -15]) {
      for (const [dx, dy, len] of [[1, 0, 3], [-1, 0, 3], [0, 1, 1.6], [0, -1, 1.6]]) {
        for (let k = 0; k < 14; k++) {
          const f = k / 14, w = 0.15 + f * 0.5;
          const cx = qx + dx * (0.6 + f * len), cy = dy * (0.6 + f * len);
          rect(cx - (dy ? w : 0.12), cx + (dy ? w : 0.12), cy - (dx ? w : 0.12), cy + (dx ? w : 0.12), [0.13, 0.11, 0.1, 0.9], 0.06 * (1 - f) * (0.4 + W), 4);
        }
      }
    }
    for (let k = 0; k < 12; k++) rect(X_MIN, X_MIN + 2.2 * (1 - k / 12), -Y_HALF, Y_HALF, [0.09, 0.08, 0.07, 0.9], 0.07 * (0.5 + W), 4);
  }

  // Micrometeoroid pitting and erosion on everything forward of x = 15, densest at the tip.
  const pits = rng(o.seed + 9);
  for (let k = 0; k < 5000; k++) {
    const x = 15 + 7.5 * Math.sqrt(pits());
    const f = (x - 15) / 7.5;
    if (pits() > f * f + 0.15) continue;
    const row = Math.floor(pits() * 4);
    const px = row === ROW_PORT ? ((X_MAX - x) / LEN) * AW : ((x - X_MIN) / LEN) * AW;
    const py = row * ROW + pits() * ROW;
    const s = 0.5 + pits() * 0.8;
    const dark = pits() < 0.7;
    r.rect(px, py, px + s, py + s, dark ? [0.3, 0.29, 0.27, 0.5] : [0.92, 0.91, 0.88, 0.3], 0.3, 4);
  }
  return r.bytes();
}

// ---------- the hull mesh ----------
function buildHull(mat: THREE.Material): THREE.Mesh {
  const pos: number[] = [], nor: number[] = [], uv0: number[] = [], uv1: number[] = [];
  const TILE = 5 / SCALE; // design units per detail tile (5 m)
  // Rings: roof centre, then each corner split in two by a chamfer, the keel centre between corners 3 and 4.
  const rings = STATIONS.map((s) => {
    const c = corners(s);
    const out: Pt[] = [[0, s.zt]];
    for (let k = 0; k < 8; k++) {
      const p = c[k], prev = c[(k + 7) % 8], next = c[(k + 1) % 8];
      const lp = Math.hypot(prev[0] - p[0], prev[1] - p[1]), ln = Math.hypot(next[0] - p[0], next[1] - p[1]);
      const b = Math.min(0.14, 0.2 * lp, 0.2 * ln);
      out.push([p[0] + ((prev[0] - p[0]) / lp) * b, p[1] + ((prev[1] - p[1]) / lp) * b]);
      out.push([p[0] + ((next[0] - p[0]) / ln) * b, p[1] + ((next[1] - p[1]) / ln) * b]);
      if (k === 3) out.push([0, s.zb]);
    }
    return out.map(([y, z]) => V(s.x, y, z));
  });
  const N = rings[0].length; // 18
  const KEEL = 9;
  // Girth along the surface from the roof centre: port positive, starboard negative.
  const girth = rings.map((ring) => {
    const port = [0], stbd: number[] = new Array(N + 1).fill(0);
    for (let j = 1; j <= KEEL; j++) port.push(port[j - 1] + ring[j].distanceTo(ring[j - 1]));
    for (let j = N - 1; j >= KEEL; j--) stbd[j] = stbd[j + 1] - ring[j].distanceTo(ring[(j + 1) % N]);
    return { port, stbd };
  });
  const mid = STATIONS.map((s) => (s.zt + s.zb) / 2);
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();

  const emit = (pts: THREE.Vector3[], d0: Pt[], out: THREE.Vector3) => {
    n.crossVectors(e1.subVectors(pts[1], pts[0]), e2.subVectors(pts[2], pts[0])).normalize();
    const flip = n.dot(out) < 0;
    if (flip) n.negate();
    const order = (k: number) => (flip ? [0, k + 1, k] : [0, k, k + 1]);
    for (let k = 1; k < pts.length - 1; k++) {
      for (const q of order(k)) {
        const p = pts[q];
        pos.push(p.x, p.y, p.z);
        nor.push(n.x, n.y, n.z);
        uv0.push(d0[q][0] / TILE, d0[q][1] / TILE);
        uv1.push(...atlasUV(n, p));
      }
    }
  };

  const out = new THREE.Vector3();
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N;
      const a = rings[i][j], b = rings[i][j1], c = rings[i + 1][j1], d = rings[i + 1][j];
      const g = (ii: number, jj: number, side: 'port' | 'stbd') => (side === 'port' ? girth[ii].port[jj] : girth[ii].stbd[jj === 0 ? N : jj]);
      const side = j < KEEL ? 'port' : 'stbd';
      out.set(0, (a.y + b.y + c.y + d.y) / 4, (a.z + b.z + c.z + d.z) / 4 - (mid[i] + mid[i + 1]) / 2);
      emit([a, b, c, d], [[a.x, g(i, j, side)], [b.x, g(i, j1, side)], [c.x, g(i + 1, j1, side)], [d.x, g(i + 1, j, side)]], out);
    }
  }
  // End caps, detail projected flat.
  for (const [ring, dir] of [[rings[0], 1], [rings[rings.length - 1], -1]] as const) {
    out.set(dir, 0, 0);
    const c = ring.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(ring.length);
    for (let j = 0; j < N; j++) {
      const a = ring[j], b = ring[(j + 1) % N];
      emit([c, a, b], [[c.y, c.z], [a.y, a.z], [b.y, b.z]], out);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv0, 2));
  geo.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
  const m = new THREE.Mesh(geo, mat);
  m.name = 'hull';
  m.userData.uv = 'keep';
  return m;
}

// ---------- fittings ----------
const ALONG_X = -Math.PI / 2; // rotation.z that lays a Y-axis cylinder along +X

function put(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}

/** Chamfered box; bevel 4 cm unless given (in design units). */
function box(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04): THREE.Mesh {
  return put(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
}

/** Revolved part along X (profile [x, r] in design units). */
function lathe(g: THREE.Object3D, mat: THREE.Material, profile: [number, number][], sides: number, keepUV = false): THREE.Mesh {
  return put(g, revolve(profile, sides), mat, 0, 0, 0, keepUV);
}

/** A round bar from a to b. */
function rod(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): THREE.Mesh {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
}

/** A grab rail: a bar on two or more stanchions, standing `h` off a surface whose outward normal is n. */
function handrail(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, n: THREE.Vector3, h = 0.07) {
  const off = n.clone().multiplyScalar(h);
  rod(g, mat, a.clone().add(off), b.clone().add(off), 0.014, 5);
  const L = a.distanceTo(b), k = Math.max(2, Math.round(L / 0.5) + 1);
  for (let i = 0; i < k; i++) {
    const p = a.clone().lerp(b, i / (k - 1));
    rod(g, mat, p.clone().sub(n.clone().multiplyScalar(0.02)), p.clone().add(off), 0.012, 4);
  }
}

/**
 * Where the manoeuvring-thruster quads sit, in design units: [x, y, z, outY, outZ],
 * (outY, outZ) being the outboard direction. Four at the bow, four at the stern.
 */
export const RCS_QUADS: readonly (readonly [number, number, number, number, number])[] = [13.5, -15].flatMap((x) => {
  const bow = x > 0;
  return [
    [x, 0, bow ? 1.85 : 3.3, 0, 1],
    [x, 0, -3.3, 0, -1],
    [x, bow ? 3.9 : 4.3, -0.6, 1, 0],
    [x, bow ? -3.9 : -4.3, -0.6, -1, 0],
  ] as const;
});

/**
 * Nozzle layout inside a quad (local axes; +Z outboard): exit direction and mouth
 * position. Shared with the gas puffs in rcs.ts.
 */
export const RCS_NOZZLES: readonly (readonly [number, number, number])[] = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1],
];
/** Rotation about x that turns a quad's local +Z to point outboard. */
export const rcsQuadRoll = (outY: number, outZ: number) => Math.atan2(outZ, outY) - Math.PI / 2;

interface Mats {
  mech: THREE.Material;
  steel: THREE.Material;
  panel: THREE.Material;
  bellOut: THREE.Material;
  bellIn: THREE.Material;
  foil: THREE.Material;
  lens: THREE.Material;
}

/**
 * A reaction-control quad: a chamfered housing on a pedestal, five small bells
 * (fore, aft, both ways across, and out) on valve blocks, a heater-blanketed
 * cap. Nozzle centres and axes are exactly RCS_NOZZLES' (rcs.ts puts the puffs
 * at their mouths: centre (dx*0.6, dy*0.6, 0.3 + dz*0.4) plus 0.2 along the axis).
 */
function rcsQuad(g: THREE.Object3D, k: Mats, x: number, y: number, z: number, outY: number, outZ: number) {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  q.rotation.x = rcsQuadRoll(outY, outZ); // local +Z points outboard
  box(q, k.mech, 0.9, 0.9, 0.5, 0, 0, 0.2, 0.08);
  box(q, k.foil, 0.56, 0.56, 0.05, 0, 0, 0.465, 0.02); // blanketed cap
  box(q, k.mech, 0.7, 0.7, 0.62, 0, 0, -0.36, 0.05); // pedestal down into the hull
  box(q, k.steel, 1.06, 1.06, 0.05, 0, 0, -0.05, 0.02); // doubler plate where it meets the skin
  // Small bells: centre and axis as RCS_NOZZLES; throat radius 0.09, mouth 0.2, 0.4 long.
  const prof: [number, number][] = [];
  for (let i = 0; i <= 3; i++) { const s = i / 3; prof.push([-0.2 + 0.4 * s, 0.09 + 0.11 * Math.pow(s, 0.7)]); }
  // Walked out along the axis, revolve() lays the outside (v from the throat); inward = true the inside.
  const outer = revolve(prof.map(([px, r]) => [px, r + 0.012] as [number, number]), 10);
  const inner = revolve(prof, 10, true);
  const lip = revolve([[0.18, 0.2], [0.18, 0.218], [0.2, 0.218], [0.2, 0.2]], 10);
  for (const [dx, dy, dz] of RCS_NOZZLES) {
    const n = new THREE.Group();
    n.position.set(dx * 0.6, dy * 0.6, 0.3 + dz * 0.4);
    n.quaternion.setFromUnitVectors(V(1, 0, 0), V(dx, dy, dz)); // revolve's axis is +X
    put(n, outer, k.bellOut, 0, 0, 0, true);
    put(n, inner, k.bellIn, 0, 0, 0, true);
    put(n, lip, k.steel, 0, 0, 0);
    box(n, k.steel, 0.14, 0.16, 0.16, -0.26, 0, 0, 0.02); // valve block behind the throat
    q.add(n);
  }
  g.add(q);
}

const PORTHOLE_R = 0.08; // 40 cm across, glazing

function portholes(g: THREE.Group, k: Mats, seed: number, glassMat: THREE.Material) {
  // Bezel: a short flanged ring; glass: a disc set into it. Both face +X before placing.
  const bezel = revolve([[-0.02, PORTHOLE_R + 0.035], [0.02, PORTHOLE_R + 0.022], [0.02, PORTHOLE_R], [-0.01, PORTHOLE_R]], 12);
  const disc = new THREE.CircleGeometry(PORTHOLE_R, 12).rotateY(Math.PI / 2);
  disc.translate(0.012, 0, 0);
  const spots: { p: THREE.Vector3; n: THREE.Vector3 }[] = [];
  for (const side of [1, -1]) {
    const k0 = side > 0 ? 1 : 5; // the waist facet, port or starboard
    const add = (x: number, z: number) => {
      const s = sectionAt(x);
      if (z + PORTHOLE_R + 0.08 > s.zs || z - PORTHOLE_R - 0.08 < s.zl) return;
      const t = side > 0 ? (s.zs - z) / (s.zs - s.zl) : (z - s.zl) / (s.zs - s.zl);
      spots.push(onHull(x, k0, t));
    };
    for (const z of [0.68, -0.42, -1.52]) {
      for (let x = 12.5; x > -1.2; x -= 0.62) {
        if (z < 0 && x > 3.75 && x < 5.55) continue; // the main hatch
        if (z < -1.4 && x > 10) continue;
        add(x, z);
      }
    }
    for (let x = -2.2; x > -14.2; x -= 0.62) add(x, 1.0);
  }
  const rnd = rng(seed * 31 + 5);
  const lit = spots.map(() => rnd() < 0.3);
  const nLit = lit.filter(Boolean).length;
  const bez = new THREE.InstancedMesh(bezel, k.mech, spots.length);
  const dark = new THREE.InstancedMesh(disc, glassMat, Math.max(1, spots.length - nLit));
  dark.count = spots.length - nLit;
  const glowMat = glow(0xffffff, 'porthole-lit');
  const bright = new THREE.InstancedMesh(disc, glowMat, Math.max(1, nLit));
  bright.count = nLit;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = V(1, 1, 1), c = new THREE.Color();
  let iDark = 0, iLit = 0;
  spots.forEach(({ p, n }, i) => {
    q.setFromUnitVectors(V(1, 0, 0), n);
    m.compose(p.clone().addScaledVector(n, 0.005), q, one);
    bez.setMatrixAt(i, m);
    if (lit[i]) {
      // Cabin light: mostly warm, some cool, some dimmed.
      const w = rnd();
      c.set(w < 0.65 ? 0xffd28a : w < 0.85 ? 0xcfe0ff : 0xffb070).multiplyScalar(0.55 + 0.6 * rnd());
      bright.setMatrixAt(iLit, m);
      bright.setColorAt(iLit++, c);
    } else dark.setMatrixAt(iDark++, m);
  });
  bez.name = 'porthole-bezels';
  dark.name = 'portholes-dark';
  bright.name = 'portholes-lit';
  g.add(bez, dark, bright);
}

export function buildPacket(opts: PacketOptions = {}): THREE.Group {
  // Its vertex arrays are let go once it is drawn (render/release.ts: never changed or read back).
  const g = buildPacketModel(opts);
  tagParts(g, PACKET_LAYOUT); // every vertex's part (render/parttags.ts), for the damage looks
  return releaseGeometryAfterUpload(g);
}
function buildPacketModel(opts: PacketOptions = {}): THREE.Group {
  const accent = opts.accent ?? '#d4502a';
  const seed = opts.seed ?? 7;
  const weathering = Math.min(1, Math.max(0, opts.weathering ?? 0.5));
  const atlasBytes = paintPacketAtlas({ numeral: opts.numeral ?? '7', accent, seed, weathering });
  const atlas = new THREE.DataTexture(atlasBytes, AW, AH, THREE.RGBAFormat, THREE.UnsignedByteType);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.generateMipmaps = true;
  atlas.anisotropy = 8;
  atlas.needsUpdate = true;
  atlas.name = 'packet-atlas';
  releaseTextureAfterUpload(atlas); // painted once per model

  const k: Mats = {
    mech: surface({ name: 'packet-mech', color: 0x3b3c40, detail: 'machinery', roughness: 0.5, metalness: 0.55, wear: 0.35 * weathering, grime: 0.3 }),
    steel: surface({ name: 'packet-steel', color: 0x9a9da2, detail: 'machinery', roughness: 0.32, metalness: 0.9, grime: 0.2 }),
    panel: surface({ name: 'packet-panel', color: WHITE, detail: 'plating', roughness: 0.55, metalness: 0.05, wear: 0.3 * weathering, grime: 0.35 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    foil: surface({ name: 'packet-foil', color: 0xc9a24a, detail: 'foil', roughness: 0.28, metalness: 1, grime: 0.1 }),
    lens: glass('lens'),
  };
  const hullMat = surface({ name: 'packet-hull', atlas, detail: 'plating', roughness: 0.5, metalness: 0.05, wear: 0.3 * weathering, grime: 0.15, bare: 0x9c9d9f });
  const radiator = surface({ name: 'packet-radiator', color: 0x2a2c2f, detail: 'radiator', roughness: 0.65, metalness: 0.4, grime: 0.15, emissive: [0x6a1806, 0.25], side: THREE.DoubleSide });
  const accentMat = surface({ name: 'packet-accent', color: accent, detail: 'machinery', roughness: 0.6, metalness: 0.1, wear: 0.4 * weathering });
  const hazard = hazardMaterial(0xd9a520, 0x1b1b1c);
  const darkGlass = glass('packet-glass');
  const bridgeGlass = new THREE.MeshStandardMaterial({ color: 0x0b1016, roughness: 0.05, metalness: 0.4, emissive: 0x3d4a52, emissiveIntensity: 0.9 });
  bridgeGlass.name = 'bridge-glass';

  const g = new THREE.Group();
  g.scale.setScalar(SCALE);
  g.add(buildHull(hullMat));
  const fit = new THREE.Group(); // fixed fittings, merged per material at the end
  g.add(fit);

  // ---- manoeuvring thrusters: four quads round the bow, four round the stern
  for (const [x, y, z, outY, outZ] of RCS_QUADS) rcsQuad(fit, k, x, y, z, outY, outZ);

  // ---- bridge glazing on the shoulders, about 1.1 m tall, a mullion every 1.1 m
  for (const [kk, side] of [[0, 1], [6, -1]] as const) {
    for (let x = 16.1; x > 9.9; x -= 0.44) {
      const t0 = side > 0 ? 0.3 : 0.45, t1 = side > 0 ? 0.55 : 0.7;
      const a = onHull(x, kk, t0), b = onHull(x - 0.38, kk, t0), c = onHull(x - 0.38, kk, t1), d = onHull(x, kk, t1);
      const pane = new THREE.BufferGeometry().setFromPoints([a.p, b.p, c.p, a.p, c.p, d.p].map((p) => p.clone().addScaledVector(a.n, 0.012)));
      pane.computeVertexNormals();
      const n = pane.attributes.normal;
      // Make the pane face outboard.
      if (V(n.getX(0), n.getY(0), n.getZ(0)).dot(a.n) < 0) {
        pane.setFromPoints([a.p, c.p, b.p, a.p, d.p, c.p].map((p) => p.clone().addScaledVector(a.n, 0.012)));
        pane.computeVertexNormals();
      }
      pane.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(12).fill(0), 2));
      const pm = new THREE.Mesh(pane, bridgeGlass);
      fit.add(pm);
      // Mullion and sill: thin frames proud of the glass.
      const mull = rodMesh(k.mech, onHull(x + 0.03, kk, t0 - 0.02).p.addScaledVector(a.n, 0.02), onHull(x + 0.03, kk, t1 + 0.02).p.addScaledVector(a.n, 0.02), 0.025, 4);
      fit.add(mull);
    }
    for (const t of side > 0 ? [0.28, 0.57] : [0.43, 0.72]) {
      const p0 = onHull(16.2, kk, t), p1 = onHull(9.8, kk, t);
      fit.add(rodMesh(k.mech, p0.p.addScaledVector(p0.n, 0.02), p1.p.addScaledVector(p1.n, 0.02), 0.03, 4));
    }
    // Wiper-free eyebrow: a rain-gutter-like visor is wrong in space; a thin sunshade ledge instead.
    const e0 = onHull(16.2, kk, side > 0 ? 0.25 : 0.75), e1 = onHull(9.8, kk, side > 0 ? 0.25 : 0.75);
    fit.add(rodMesh(k.panel, e0.p.addScaledVector(e0.n, 0.05), e1.p.addScaledVector(e1.n, 0.05), 0.05, 4));
  }

  // ---- main hatch each side: a 2.2 m x 2.8 m door in a raised frame, grab rails either side, a step light
  for (const [kk, side] of [[1, 1], [5, -1]] as const) {
    const s = sectionAt(4.65);
    const tz = (z: number) => (side > 0 ? (s.zs - z) / (s.zs - s.zl) : (z - s.zl) / (s.zs - s.zl));
    const c = onHull(4.65, kk, tz(-1.15));
    const frame = new THREE.Group();
    frame.position.copy(c.p);
    frame.quaternion.setFromUnitVectors(V(0, side, 0), c.n);
    box(frame, k.mech, 1.1, 0.05, 1.3, 0, 0, 0, 0.02);
    box(frame, k.panel, 0.92, 0.07, 1.12, 0, 0, 0, 0.03);
    box(frame, k.mech, 0.12, 0.09, 0.05, 0.32 * side, 0, 0.1, 0.01); // handle recess
    for (const dx of [-0.66, 0.66]) {
      handrail(frame, accentMat, V(dx, 0, -0.5), V(dx, 0, 0.5), V(0, side, 0));
    }
    box(frame, k.lens, 0.12, 0.06, 0.05, 0, 0, 0.72, 0.01); // step light over the door
    fit.add(frame);
  }

  // ---- flank pods: three a side, standing proud of their recess, clear of the stern thrusters' plumes
  for (const side of [1, -1]) {
    for (const x of [-3.7, -7.7, -11.7]) {
      box(fit, k.panel, 3.6, 1.5, 2.5, x, side * 4.95, -0.85, 0.12);
      box(fit, k.panel, 3.2, 0.3, 2.1, x, side * 5.75, -0.85, 0.1); // chamfered outer face
      // Door seams: a raised frame round the door and two hinges.
      for (const [dx, dz, sx, sz] of [[0, 0.95, 2.9, 0.05], [0, -0.95, 2.9, 0.05], [1.42, 0, 0.05, 1.9], [-1.42, 0, 0.05, 1.9]] as const) {
        box(fit, k.mech, sx, 0.04, sz, x + dx, side * 5.91, -0.85 + dz, 0.01);
      }
      for (const dz of [-0.6, 0.6]) box(fit, k.steel, 0.12, 0.08, 0.2, x + 1.5, side * 5.92, -0.85 + dz, 0.02);
      box(fit, k.steel, 0.3, 0.07, 0.08, x - 1.2, side * 5.92, -0.85, 0.02); // latch
      box(fit, hazard, 0.6, 0.03, 0.18, x - 1.0, side * 5.905, -1.6, 0.005); // hazard band by the latch
      handrail(fit, k.steel, V(x - 1.5, side * 5.7, 0.43), V(x + 1.5, side * 5.7, 0.43), V(0, 0, 1), 0.06);
      box(fit, k.mech, 0.25, 1.3, 2.9, x + 1.95, side * 4.9, -0.85, 0.05); // clamp frame between pods
    }
    box(fit, k.mech, 0.25, 1.3, 2.9, -13.65, side * 4.9, -0.85, 0.05);
  }

  // ---- dorsal machinery spine: plant, piping with flanges, access hatches, a walkway rail
  box(fit, k.mech, 16.4, 1.9, 0.7, -6.0, 0, 3.7, 0.1);
  for (const [x, len, y] of [[-1, 4, 0.5], [-6, 5, -0.5], [-11.5, 4, 0.45]] as const) {
    const p = new THREE.Group();
    p.position.set(0, y, 4.3);
    lathe(p, k.steel, [[x - len / 2, 0], [x - len / 2, 0.38], [x - len / 2 + 0.06, 0.42], [x + len / 2 - 0.06, 0.42], [x + len / 2, 0.38], [x + len / 2, 0]], 12);
    for (const f of [-0.45, 0, 0.45]) lathe(p, k.mech, [[x + f * len - 0.05, 0.4], [x + f * len - 0.05, 0.47], [x + f * len + 0.05, 0.47], [x + f * len + 0.05, 0.4]], 12);
    for (const dx of [-len / 2 + 0.4, len / 2 - 0.4]) box(p, k.mech, 0.18, 0.9, 0.3, x + dx, 0, -0.42, 0.03); // saddles
    fit.add(p);
  }
  for (const x of [1.0, -3.5, -8.5, -13]) box(fit, k.panel, 1.1, 0.7, 0.06, x, side0(x), 4.07, 0.02);
  for (const s of [1, -1]) handrail(fit, k.steel, V(1.5, s * 1.05, 4.05), V(-13.5, s * 1.05, 4.05), V(0, 0, 1), 0.12);
  // Plant box with the high-gain antenna on a gimballed mast.
  box(fit, k.mech, 2.2, 1.4, 0.5, 2.6, 0, 3.75, 0.08);
  box(fit, k.mech, 1.6, 2.4, 0.6, -13.6, 0, 4.1, 0.08);
  {
    const ant = new THREE.Group();
    ant.position.set(2.6, 0, 4.0);
    rod(ant, k.steel, V(0, 0, 0), V(0, 0, 1.3), 0.08, 8);
    box(ant, k.mech, 0.3, 0.3, 0.25, 0, 0, 1.35, 0.04); // gimbal
    const dish = new THREE.Group();
    dish.position.set(0, 0, 1.45);
    dish.rotation.y = -0.9; // tipped up and forward
    const prof: [number, number][] = [];
    for (let i = 0; i <= 8; i++) { const r = (i / 8) * 0.9; prof.push([0.25 * (r / 0.9) ** 2, r]); }
    put(dish, revolve(prof, 24, true), k.panel, 0.05, 0, 0); // dish face
    put(dish, revolve(prof.map(([px, r]) => [px - 0.03, r] as [number, number]).reverse(), 24, true), k.mech, 0.05, 0, 0);
    put(dish, revolve([[0.22, 0.9], [0.25, 0.9]], 24), k.mech, 0.05, 0, 0); // rim
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      rod(dish, k.steel, V(0.25, 0.85 * Math.cos(a), 0.85 * Math.sin(a)), V(0.75, 0, 0), 0.012, 4);
    }
    box(dish, k.mech, 0.1, 0.1, 0.1, 0.78, 0, 0, 0.02); // feed
    ant.add(dish);
    fit.add(ant);
  }
  // Whip antennae and a navigation mast.
  rod(fit, k.steel, V(7.2, 0.5, 3.0), V(7.2, 0.5, 4.6), 0.025, 5);
  rod(fit, k.steel, V(7.6, -0.4, 3.0), V(7.6, -0.4, 4.1), 0.025, 5);
  box(fit, k.mech, 0.3, 0.3, 0.12, 7.2, 0.5, 3.02, 0.03);
  box(fit, k.mech, 0.3, 0.3, 0.12, 7.6, -0.4, 3.02, 0.03);

  // ---- sensor blisters and star trackers by the bridge, a rendezvous radar under the chin
  for (const [x, kk, t] of [[14.8, 7, 0.3], [14.8, 7, 0.7], [12.0, 7, 0.5]] as const) {
    const h = onHull(x, kk, t);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), k.panel);
    b.position.copy(h.p);
    b.quaternion.setFromUnitVectors(V(0, 1, 0), h.n);
    fit.add(b);
    const base = rodMesh(k.mech, h.p.clone().addScaledVector(h.n, -0.05), h.p.clone().addScaledVector(h.n, 0.03), 0.25, 16);
    fit.add(base);
  }
  {
    const h = onHull(18.5, 3, 0.5);
    const r = new THREE.Mesh(new THREE.SphereGeometry(0.35, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), darkGlass);
    r.position.copy(h.p);
    r.quaternion.setFromUnitVectors(V(0, 1, 0), h.n);
    fit.add(r);
    fit.add(rodMesh(k.mech, h.p.clone().addScaledVector(h.n, -0.05), h.p.clone().addScaledVector(h.n, 0.04), 0.4, 16));
  }

  // ---- belly tray, with sensor and landing-radar blisters
  box(fit, k.mech, 27, 5.2, 0.7, -2.5, 0, -3.6, 0.12);
  for (const x of [7, -1, -9]) box(fit, k.mech, 2.4, 3.2, 0.5, x, 0, -4.1, 0.08);
  for (const x of [3, -5, -13]) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), k.panel);
    b.position.set(x, 1.6, -3.95);
    b.rotation.x = Math.PI; // dome down
    fit.add(b);
  }

  // ---- docking collar at the nose: adapter, capture ring, three guide petals, latches, alignment target
  {
    const PX = 22.5, PZ = -1.76; // port centre in y/z (sim/docking.ts SHIP_PORT is 57 m forward)
    const d = new THREE.Group();
    d.position.set(0, 0, PZ);
    lathe(d, k.mech, [[PX - 0.5, 0], [PX - 0.5, 1.02], [PX - 0.2, 1.02], [PX - 0.16, 0.96], [PX + 0.1, 0.96], [PX + 0.1, 0]], 32);
    lathe(d, k.steel, [[PX + 0.1, 0.8], [PX + 0.1, 1.05], [PX + 0.16, 1.05], [PX + 0.2, 1.0], [PX + 0.2, 0.8]], 32); // capture ring
    lathe(d, k.mech, [[PX + 0.2, 0.8], [PX + 0.2, 0]], 32); // hatch face
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3 + Math.PI / 2;
      const petal = new THREE.Group();
      petal.rotation.x = a;
      // A guide petal leaning inwards ahead of the ring: a tapered plate.
      const geo = chamferBox(0.32, 0.04, 0.34, 0.01);
      const pm = new THREE.Mesh(geo, k.panel);
      pm.position.set(PX + 0.05, 0, 1.12); // standing round the capture ring, short of the port face
      pm.rotation.y = 0.35;
      petal.add(pm);
      box(petal, k.mech, 0.12, 0.1, 0.12, PX - 0.12, 0, 1.06, 0.02);
      d.add(petal);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6;
      const latch = box(d, k.steel, 0.14, 0.08, 0.06, PX + 0.14, 0.96 * Math.cos(a), 0.96 * Math.sin(a), 0.01);
      latch.rotation.x = a;
    }
    // Target: a black disc with a white standoff cross, on a bracket at twelve o'clock.
    const tg = new THREE.Group();
    tg.position.set(PX - 0.1, 0, 1.3);
    rod(tg, k.mech, V(0, 0, -0.32), V(0, 0, 0), 0.03, 5);
    put(tg, revolve([[0, 0], [0, 0.16], [0.02, 0.16], [0.02, 0]], 20), k.mech, 0, 0, 0);
    rod(tg, k.panel, V(0.02, 0, 0), V(0.14, 0, 0), 0.012, 4);
    box(tg, k.panel, 0.02, 0.18, 0.025, 0.14, 0, 0, 0.004);
    box(tg, k.panel, 0.02, 0.025, 0.18, 0.14, 0, 0, 0.004);
    d.add(tg);
    // Floodlight housings either side of the port, where main.ts aims the docking lights.
    for (const y of [-0.96, 0.96]) {
      box(d, k.mech, 0.34, 0.26, 0.26, PX - 0.2, y, 0, 0.04);
      put(d, revolve([[0, 0], [0, 0.09], [0.02, 0.09], [0.02, 0]], 12), k.lens, PX - 0.03, y, 0);
    }
    fit.add(d);
  }

  // ---- radiators: two panels folding out in a V over the stern, with headers, struts and a hinge
  for (const side of [1, -1]) {
    const hinge = new THREE.Group();
    hinge.position.set(-11.5, side * 1.3, 4.2);
    hinge.rotation.x = -side * 0.95; // lean outboard
    box(hinge, k.mech, 0.3, 0.3, 1.4, 0, 0, 0.6, 0.05);
    lathe(hinge, k.steel, [[-0.4, 0], [-0.4, 0.12], [0.4, 0.12], [0.4, 0]], 10).position.z = 0; // hinge barrel
    box(hinge, radiator, 5.6, 0.1, 4.4, 0, 0, 3.4, 0.02);
    // Coolant headers along both short edges and the root, and two diagonal stiffeners.
    for (const dx of [-2.85, 2.85]) {
      const pipe = rodMesh(k.steel, V(dx, 0, 1.2), V(dx, 0, 5.6), 0.07, 8);
      hinge.add(pipe);
    }
    hinge.add(rodMesh(k.steel, V(-2.9, 0, 1.15), V(2.9, 0, 1.15), 0.09, 8));
    hinge.add(rodMesh(k.mech, V(-2.8, 0.09, 1.3), V(2.8, 0.09, 5.5), 0.03, 4));
    hinge.add(rodMesh(k.mech, V(2.8, 0.09, 1.3), V(-2.8, 0.09, 5.5), 0.03, 4));
    box(hinge, k.mech, 5.8, 0.18, 0.16, 0, 0, 5.62, 0.04); // tip spar
    fit.add(hinge);
  }

  // ---- shield plate and drive
  // Thrust structure, the plate (charcoal aft face, white skirt forward), its rim.
  lathe(fit, k.mech, [[-18.4, 0], [-18.4, 2.1], [-15.9, 2.4], [-15.9, 0]], 16);
  lathe(fit, k.mech, [[-18.05, 0], [-18.05, 4.2], [-17.95, 4.62], [-17.88, 4.7]], 48);
  lathe(fit, k.panel, [[-17.88, 4.7], [-16.95, 4.42], [-16.9, 4.3], [-16.9, 2.4]], 48);
  // Gimbal ring round the throat, two actuators to the bell, propellant feeds to an injector manifold.
  lathe(fit, k.steel, [[-18.25, 1.58], [-18.25, 1.86], [-18.1, 1.86], [-18.1, 1.58]], 32);
  for (const [cy, cz] of [[1, 0], [0, 1]] as const) {
    const a = V(-18.05, 2.7 * cy, 2.7 * cz), b = V(-19.1, 2.3 * cy, 2.3 * cz);
    rod(fit, k.mech, a, a.clone().lerp(b, 0.55), 0.13, 10);
    rod(fit, k.steel, a.clone().lerp(b, 0.5), b, 0.06, 8);
    box(fit, k.mech, 0.2, 0.32, 0.32, -19.1, 2.3 * cy, 2.3 * cz, 0.03); // clevis on the bell
  }
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const c = Math.cos(a), s = Math.sin(a);
    rod(fit, k.foil, V(-18.05, 3.1 * c, 3.1 * s), V(-18.2, 1.9 * c, 1.9 * s), 0.14, 8);
    box(fit, k.mech, 0.4, 0.4, 0.4, -18.0, 3.2 * c, 3.2 * s, 0.05); // valve
  }
  // The bell: heat-tinted outside, sooted inside, a stiffening lip at the exit.
  {
    const prof: [number, number][] = [];
    for (let i = 0; i <= 10; i++) { const s = i / 10; prof.push([-18.1 - s * 4.4, 1.5 + 1.9 * Math.pow(s, 0.6)]); }
    // Walked aft from the throat, revolve() lays the inside; inward = true turns it to face out. v runs throat to exit.
    lathe(fit, k.bellIn, prof, 48, true);
    put(fit, revolve(prof.map(([x, r]) => [x, r + 0.04] as [number, number]), 48, true), k.bellOut, 0, 0, 0, true);
    lathe(fit, k.steel, [[-22.56, 3.4], [-22.56, 3.56], [-22.42, 3.56], [-22.42, 3.4], [-22.56, 3.4]], 48);
    // Regenerative-cooling bands on the outside.
    for (const s of [0.25, 0.5, 0.75]) {
      const x = -18.1 - s * 4.4, r = 1.5 + 1.9 * Math.pow(s, 0.6) + 0.04;
      lathe(fit, k.steel, [[x - 0.06, r], [x - 0.06, r + 0.05], [x + 0.06, r + 0.05], [x + 0.06, r]], 40);
    }
  }

  // ---- hinge brackets for the landing legs (lander.ts buildLandingLegs), at 45 degrees between the quads
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const br = new THREE.Group();
    br.rotation.x = a; // local +Y radial
    for (const t of [-0.36, 0.36]) box(br, k.mech, 0.75, 0.75, 0.1, -16.62, 4.55, t, 0.03);
    br.add(rodMesh(k.steel, V(-16.5, 4.6, -0.45), V(-16.5, 4.6, 0.45), 0.09, 8)); // hinge pin
    // Stowage cradles where the stowed leg rests along the hull.
    const upper = i < 2;
    for (const x of [-13.2, -10.2]) {
      if (upper) {
        box(br, k.mech, 0.4, 0.5, 0.5, x, 4.08, 0, 0.04);
      } else {
        for (const t of [-0.45, 0.45]) box(br, k.mech, 0.4, 0.3, 0.1, x, 4.55, t, 0.02);
      }
    }
    fit.add(br);
  }

  // ---- running-light and strobe housings (main.ts hangs the coloured lights on them), floodlights on the spine
  for (const side of [1, -1]) {
    box(fit, k.mech, 0.3, 0.2, 0.3, 0, side * 4.68, 0, 0.04);
    box(fit, k.mech, 0.3, 0.3, 0.3, -16.0, side * 3.4, 1.4, 0.04);
  }
  for (const [x, z] of [[-9, 4.1], [-6, -4.37]] as const) {
    box(fit, k.mech, 0.3, 0.3, 0.12, x, 0, z, 0.03);
    put(fit, new THREE.SphereGeometry(0.1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), k.lens, x, 0, z + Math.sign(z) * 0.06).rotation.x = z < 0 ? Math.PI : 0;
  }
  for (const [x, y] of [[-2.5, 0.75], [-2.5, -0.75], [-10.5, 0.75], [-10.5, -0.75]] as const) {
    const fl = new THREE.Group();
    fl.position.set(x, y, 4.15);
    fl.rotation.x = y > 0 ? -0.9 : 0.9; // aimed down at the pods
    box(fl, k.mech, 0.35, 0.3, 0.22, 0, 0, 0, 0.04);
    put(fl, new THREE.BoxGeometry(0.28, 0.02, 0.15), k.lens, 0, Math.sign(y) * 0.16, 0);
    fit.add(fl);
  }

  bake(fit, SCALE);
  portholes(g, k, seed, darkGlass);

  // Drive plume, shown only while the main engine is firing.
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(3.1, 46, 32, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x9fd4ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide,
    }),
  );
  plume.name = 'plume';
  plume.rotation.z = -ALONG_X; // apex aft
  plume.position.x = -22.5 - 23;
  plume.visible = false;
  g.add(plume);

  return g;
}

/** Which side of the spine a hatch sits on (alternating). */
function side0(x: number): number {
  return Math.round(x) % 2 === 0 ? 0.45 : -0.45;
}
