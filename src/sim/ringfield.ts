// The rings close up (stage R2 of docs/rings.md): the near field of ring
// pieces. Nothing here is stored or simulated. Every piece is made on demand,
// the same every time, from where it is in the ring and a hash, and every
// piece is on its own exact Kepler orbit about the planet (point-mass gravity,
// as the ship's), so its place at any time is a formula: warp, saving and
// loading cannot change it. src/render/ringfield.ts draws the same pieces from
// the same hash on the GPU; the tests here check the maths.
//
// Lanes. The ring is cut into lanes LANE metres wide; lane L's orbits all have
// semi-major axis a_L = (L + 1/2) LANE and turn at its exact Kepler rate n_L.
// Pieces in two lanes drift apart at a_1 n_1 - a_2 n_2, which is the
// Keplerian shear (3/2) n dr; within a lane they do not (the neglected drift,
// 1.5 n LANE, is under 1 mm/s). A point in lane L has a lane coordinate u, its
// distance along the lane in the lane's own turning frame: u = a_L wrap(lambda
// - n_L t), lambda its longitude in the ring plane.
//
// Pieces. Radii follow a power law n(s) ~ s^-q between sMin and sMax per
// region (SizeLaw), split into CLASSES classes a factor of two wide from S0
// (1 cm) up. For class k a lane is cut into rows ROW(k) long; each cell (k,
// lane, row) has SLOTS slots, and a slot holds a piece with probability p =
// (mean pieces in the cell) / SLOTS, the mean being the law's count for the
// local optical depth tau. Rows are short for the small classes (4 mm for 1 cm
// pieces) and long for the big (1 km for 5 m blocks), so a cell holds about
// one to three pieces anywhere. Where tau is so high that a cell would need
// more than SLOTS pieces (the opaque B ring), pieces are made for tauCap and
// the rest of the optical depth is left to the haze.
//
// Each piece's orbit has semi-major axis a_L, a small eccentricity (a radial
// epicycle of amplitude X) and a small inclination (a vertical oscillation of
// amplitude Z), the exact first-order solution of Hill's equations:
//   x = X cos(n t + phi), y = -2 X sin(n t + phi), z = Z sin(n t + psi)
// (x outward, y along the orbit, z north). Z is Rayleigh distributed with
// sigma_z = DISPERSION / n, so the layer is Gaussian, about 10 m thick (full
// width at half maximum) in the A ring. X has the same sigma for pieces of
// 16 cm and up; for the small ones it is held to 0.3 m x 2^k (truncated at 3
// sigma), so the GPU's windows need only a small margin round the eye.
//
// Frames: "planet axes" (sim/rings.ts) have z along the planet's pole; here x
// is the ascending node of its equator on the ecliptic (ringBasis).
import type { Vec3 } from './kepler';
import { regionAt, tauAt, type Rings } from './rings';
import type { BodyDef } from './sol';

/** Lane width, m. */
export const LANE = 4;
/** Smallest piece made, m (radius; class 0 is S0 to 2 S0). */
export const S0 = 0.01;
/** Size classes, a factor of two each: 1 cm to 10.24 m. */
export const CLASSES = 10;
/** Slots per cell. */
export const SLOTS = 4;
/** Row length of class k, m: 4^k / 256 (4 mm to 1,024 m). */
export const rowLength = (k: number) => Math.pow(4, k) / 256;
/** Lane coordinates are split into whole BLOCKs and the rest (a multiple of every row length) for float32 shaders. */
export const BLOCK = 4096;
/** Classes drawn as meshes close up (the rest are only ever sprites): 32 cm and up. */
export const MESH_CLASS = 5;
/** Random velocity of the pieces, m/s: the layer's thickness is about this over the orbital rate. */
export const DISPERSION = 6e-4;
/** Cap on the radial epicycle of class k, m (sigma). */
export const radialCap = (k: number) => 0.3 * Math.pow(2, k);
/** Sprites fade out between FADE_IN and 1 times kRes x radius; the haze takes a piece as unresolved beyond FADE_MID. */
export const FADE_IN = 0.8, FADE_MID = 0.9;
/** Truncation of the radial epicycle, in sigma. */
export const X_TRUNC = 3;
const X_TAIL = 1 - Math.exp(-0.5 * X_TRUNC * X_TRUNC);

/** A region's size distribution: number per radius interval ~ s^-q, radii sMin..sMax (m). */
export interface SizeLaw {
  q: number;
  sMin: number;
  sMax: number;
}

/**
 * Size laws per region (Cuzzi et al. 2009; Zebker et al. 1985; French &
 * Nicholson 2000; docs/rings.md "Particles"). The B ring's small-size cut is
 * high so its surface density stays near the measured 50 - 150 g/cm2.
 */
export const LAWS: Record<string, SizeLaw> = {
  'D ring': { q: 3.5, sMin: 1e-5, sMax: 1e-3 },
  'C ring': { q: 3.1, sMin: 0.004, sMax: 3 },
  'B ring': { q: 2.9, sMin: 0.03, sMax: 5 },
  'Cassini Division': { q: 3.1, sMin: 0.004, sMax: 3 },
  'A ring': { q: 2.9, sMin: 0.01, sMax: 7 },
  'Roche Division': { q: 3.5, sMin: 1e-5, sMax: 1e-3 },
  'F ring': { q: 3.5, sMin: 1e-4, sMax: 1 },
};
const DUSTY: SizeLaw = { q: 3.5, sMin: 1e-5, sMax: 1e-3 };
const PLAIN: SizeLaw = { q: 3, sMin: 0.01, sMax: 5 };

/** Optical depth carried by radii below s, as a share of the whole law's (0..1). */
export function tauShareBelow(law: SizeLaw, s: number): number {
  const { q, sMin, sMax } = law;
  if (s <= sMin) return 0;
  if (s >= sMax) return 1;
  if (Math.abs(q - 3) < 1e-9) return Math.log(s / sMin) / Math.log(sMax / sMin);
  const a = 3 - q;
  return (Math.pow(s, a) - Math.pow(sMin, a)) / (Math.pow(sMax, a) - Math.pow(sMin, a));
}

/** Radii of class k under a law (m); hi <= lo when the class is empty. */
export function classBounds(law: SizeLaw, k: number): { lo: number; hi: number } {
  return { lo: Math.max(S0 * Math.pow(2, k), law.sMin), hi: Math.min(S0 * Math.pow(2, k + 1), law.sMax) };
}

/** Pieces of class k per square metre of ring per unit of normal optical depth. */
export function perTau(law: SizeLaw, k: number): number {
  const { lo, hi } = classBounds(law, k);
  if (!(hi > lo)) return 0;
  const { q, sMin, sMax } = law;
  // tau = pi C I2 with I2 = integral of s^(2-q); the count is C times the integral of s^-q.
  const I2 = Math.abs(q - 3) < 1e-9 ? Math.log(sMax / sMin) : (Math.pow(sMax, 3 - q) - Math.pow(sMin, 3 - q)) / (3 - q);
  const C = 1 / (Math.PI * I2);
  return (C * (Math.pow(lo, 1 - q) - Math.pow(hi, 1 - q))) / (q - 1);
}

/** Highest optical depth for which every class's cells fit in SLOTS. */
export function tauCap(law: SizeLaw): number {
  let cap = Infinity;
  for (let k = 0; k < CLASSES; k++) {
    const m = perTau(law, k) * LANE * rowLength(k);
    if (m > 0) cap = Math.min(cap, SLOTS / m);
  }
  return cap;
}

// ---------- the hash (the GPU's is the same: render/ringfield.ts) ----------

/** PCG hash of a 32-bit unsigned integer (pcg-random.org; as three.js TSL `hash`, without the float). */
export function pcg(x: number): number {
  const state = (Math.imul(x >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}
/** A hash as a float in [0, 1), exact in float32 (24 bits). */
export const unit = (h: number) => (h >>> 8) / 16777216;
/** The golden-ratio multiplier separating the classes' seeds. */
export const CLASS_SALT = 0x9e3779b9;

/** Seed of a cell: class k, lane L, row R (rows as their value mod 2^32). */
export function cellSeed(k: number, L: number, R: number): number {
  return pcg(pcg((L >>> 0) ^ (Math.imul(k + 1, CLASS_SALT) >>> 0)) ^ (R >>> 0));
}

// ---------- the field ----------

/** One ring piece: which cell and slot it is, its size, and its orbit's figures. */
export interface RingPiece {
  /** Size class, lane, row (the true row index along the lane, from the lane's origin), slot. */
  k: number;
  lane: number;
  row: number;
  slot: number;
  /** Radius, m. */
  s: number;
  /** Semi-major axis (the lane's), m, and mean motion, rad/s. */
  a: number;
  n: number;
  /** Lane coordinate of its guiding centre, m. */
  u: number;
  /** Radial epicycle amplitude, m, and phase; vertical amplitude, m, and phase. */
  X: number;
  phi: number;
  Z: number;
  psi: number;
  /** Shape (0..5), and a brightness factor (0.92 - 1.08). */
  shape: number;
  shade: number;
  /** Three more hash values, for orientation (renderer). */
  h: [number, number, number];
}

/** The planet's equatorial axes in system axes: x the ascending node of its equator on the ecliptic, z its pole. */
export function ringBasis(def: BodyDef): { x: Vec3; y: Vec3; z: Vec3 } {
  const D = Math.PI / 180, t = (def.tilt ?? 0) * D, n = (def.node ?? 0) * D;
  const x = { x: Math.cos(n), y: Math.sin(n), z: 0 };
  const z = { x: Math.sin(n) * Math.sin(t), y: -Math.cos(n) * Math.sin(t), z: Math.cos(t) };
  const y = { x: z.y * x.z - z.z * x.y, y: z.z * x.x - z.x * x.z, z: z.x * x.y - z.y * x.x };
  return { x, y, z };
}

const TAU = 2 * Math.PI;
const wrap = (x: number) => { const y = x % TAU; return y < 0 ? y + TAU : y; };

// Exact products (Dekker): at a clock of 1e9 s a lane has turned 1e5 rad, and
// n t rounded in float64 is off by ~1e-11 rad, 2 mm at the rings: enough to
// make pieces a metre from the eye shimmer. These keep it to ~1e-16 rad.
const SPLIT = 134217729; // 2^27 + 1
function twoProd(a: number, b: number): [number, number] {
  const p = a * b;
  let c = SPLIT * a;
  const ah = c - (c - a), al = a - ah;
  c = SPLIT * b;
  const bh = c - (c - b), bl = b - bh;
  return [p, ((ah * bh - p) + ah * bl + al * bh) + al * bl];
}
const TAU_LO = 2.4492935982947064e-16; // 2 pi less its float64 value

/** n t (rad) reduced to [0, 2 pi), to about 1e-15 rad. */
export function turned(n: number, t: number): number {
  const [p, e] = twoProd(n, t);
  const k = Math.floor(p / TAU);
  const [q, qe] = twoProd(k, TAU);
  return wrap(p - q + (e - qe) - k * TAU_LO);
}

/** A piece's id: class, lane, row and slot (`rp:k:L:row:slot`); the same piece always has the same id. */
export const pieceKey = (k: number, L: number, row: number, slot: number) => `rp:${k}:${L}:${row}:${slot}`;
export const pieceId = (pc: RingPiece) => pieceKey(pc.k, pc.lane, pc.row, pc.slot);

export class RingField {
  /**
   * Pieces no longer in the field (taken by a ship, or knocked out by one:
   * sim/ringpieces.ts keeps the record): `cell` leaves them out, and so does
   * everything built on it.
   */
  readonly gone = new Set<string>();
  readonly R: Rings;
  readonly mu: number;
  readonly laws: SizeLaw[] = [];
  /** Per law: pieces per m2 per unit tau for each class, and the tau cap. */
  readonly perTau: Float64Array[] = [];
  readonly caps: number[] = [];
  /** Per profile sample: index into laws. */
  readonly lawIndex: Uint8Array;

  constructor(R: Rings, mu: number) {
    this.R = R;
    this.mu = mu;
    const n = R.tau.length;
    this.lawIndex = new Uint8Array(n);
    const seen = new Map<SizeLaw, number>();
    for (let i = 0; i < n; i++) {
      const r = R.inner + i * R.step, km = r / 1e3;
      const g = regionAt(R, r);
      // Inside a named gap (Encke, Keeler, Huygens...) what optical depth there is is dusty ringlets: the moonlet
      // clearing it has swept the big pieces out (and a ship crossing it meets dust, not ice blocks).
      const gap = R.gaps?.some((x) => km >= x.inner && km <= x.outer);
      const law = gap ? DUSTY : g ? LAWS[g.name] ?? (g.dust >= 0.5 ? DUSTY : PLAIN) : PLAIN;
      let j = seen.get(law);
      if (j === undefined) {
        j = this.laws.length;
        seen.set(law, j);
        this.laws.push(law);
        this.perTau.push(Float64Array.from({ length: CLASSES }, (_, k) => perTau(law, k)));
        this.caps.push(tauCap(law));
      }
      this.lawIndex[i] = j;
    }
  }

  /** Index of the profile sample nearest radius r (clamped), as the GPU takes it. */
  sampleAt(r: number): number {
    const x = Math.round((r - this.R.inner) / this.R.step);
    if (!Number.isFinite(x)) return x > 0 ? this.R.tau.length - 1 : 0; // (NaN or infinite r: an end, never an undefined index)
    return Math.max(0, Math.min(this.R.tau.length - 1, x));
  }

  /** The law in force at radius r (m), and its index. */
  lawAt(r: number): { law: SizeLaw; index: number } {
    const index = this.lawIndex[this.sampleAt(r)];
    return { law: this.laws[index], index };
  }

  /** Optical depth at r (as R1's profile: linear between samples). */
  tau(r: number): number {
    return tauAt(this.R, r);
  }

  /** The optical depth the pieces made carry at r (the profile's, up to the law's cap). */
  tauMade(r: number): number {
    return Math.min(this.tau(r), this.caps[this.lawAt(r).index]);
  }

  /** Mean pieces in a cell of class k in lane L. */
  cellMean(k: number, L: number): number {
    const a = (L + 0.5) * LANE, { index } = this.lawAt(a);
    return this.perTau[index][k] * Math.min(this.tau(a), this.caps[index]) * LANE * rowLength(k);
  }

  /** Mean motion of lane L. */
  laneRate(L: number): number {
    const a = (L + 0.5) * LANE;
    return Math.sqrt(this.mu / (a * a * a));
  }

  /** Lane coordinate (m) of a point at longitude lambda (rad, planet axes) in lane L at time t. */
  laneCoord(L: number, lambda: number, t: number): number {
    return (L + 0.5) * LANE * wrap(lambda - turned(this.laneRate(L), t));
  }

  /** The pieces of cell (k, L, row): `row` is the true row index (any integer; hashed mod 2^32). Gone pieces are left out unless `withGone`. */
  cell(k: number, L: number, row: number, out: RingPiece[] = [], withGone = false): RingPiece[] {
    const p = this.cellMean(k, L) / SLOTS;
    if (!(p > 0)) return out;
    const a = (L + 0.5) * LANE, n = Math.sqrt(this.mu / (a * a * a));
    const { law } = this.lawAt(a);
    const { lo, hi } = classBounds(law, k);
    const q1 = 1 - law.q, lo1 = Math.pow(lo, q1), hi1 = Math.pow(hi, q1);
    const sz = DISPERSION / n, sr = Math.min(sz, radialCap(k));
    const len = rowLength(k);
    const seed = cellSeed(k, L, row);
    for (let j = 0; j < SLOTS; j++) {
      const h0 = pcg((seed + j) >>> 0);
      if (!(unit(h0) < p)) continue;
      if (!withGone && this.gone.size && this.gone.has(pieceKey(k, L, row, j))) continue;
      const h1 = pcg(h0), h2 = pcg(h1), h3 = pcg(h2), h4 = pcg(h3), h5 = pcg(h4), h6 = pcg(h5), h7 = pcg(h6);
      const s = Math.pow(lo1 + unit(h1) * (hi1 - lo1), 1 / q1);
      out.push({
        k, lane: L, row, slot: j, s, a, n,
        u: (row + unit(h2)) * len,
        X: sr * Math.sqrt(-2 * Math.log(1 - unit(h3) * X_TAIL)),
        phi: TAU * unit(h4),
        Z: sz * Math.sqrt(-2 * Math.log(1 - unit(h5))),
        psi: TAU * unit(h6),
        shape: h7 % 6,
        shade: 0.92 + 0.16 * unit(pcg(h7)),
        h: [pcg(h7 ^ 0x51ed27), pcg(h7 ^ 0x2c1b3c6d), pcg(h7 ^ 0x297a2d39)],
      });
    }
    return out;
  }

  /** A piece's position at time t (planet axes, m, from the planet's centre), and optionally its velocity. */
  position(pc: RingPiece, t: number, out: Vec3 = { x: 0, y: 0, z: 0 }, vel?: Vec3): Vec3 {
    const { a, n, X, Z } = pc;
    const nt = turned(n, t);
    const th = nt + pc.phi, tz = nt + pc.psi;
    const ct = Math.cos(th), st = Math.sin(th);
    const rho = a + X * ct;
    const lam = wrap(pc.u / a + nt) - (2 * X * st) / a;
    const cl = Math.cos(lam), sl = Math.sin(lam);
    out.x = rho * cl;
    out.y = rho * sl;
    out.z = Z * Math.sin(tz);
    if (vel) {
      const rhoDot = -X * n * st, lamDot = n - (2 * X * n * ct) / a;
      vel.x = rhoDot * cl - rho * lamDot * sl;
      vel.y = rhoDot * sl + rho * lamDot * cl;
      vel.z = Z * n * Math.cos(tz);
    }
    return out;
  }

  /**
   * Every piece of at least `minSize` m radius within `radius` m of point p
   * (planet axes) at time t, nearest first, with its position and distance.
   * Cost grows with radius^2 / minSize^(q-1): keep minSize at 0.1 m or more
   * over tens of metres.
   */
  piecesNear(t: number, p: Vec3, radius: number, minSize = 0.3, limit = Infinity): { piece: RingPiece; pos: Vec3; d: number }[] {
    const out: { piece: RingPiece; pos: Vec3; d: number }[] = [];
    const rho = Math.hypot(p.x, p.y), lam = Math.atan2(p.y, p.x);
    const tmp: RingPiece[] = [];
    for (let k = 0; k < CLASSES; k++) {
      if (S0 * Math.pow(2, k + 1) <= minSize) continue;
      const len = rowLength(k);
      const L0 = Math.floor((rho - radius) / LANE - 1), L1 = Math.floor((rho + radius) / LANE + 1);
      for (let L = L0; L <= L1; L++) {
        const a = (L + 0.5) * LANE;
        if (a < this.R.inner || a > this.R.outer) continue;
        const n = Math.sqrt(this.mu / (a * a * a));
        const sr = Math.min(DISPERSION / n, radialCap(k));
        if (Math.abs(a - rho) > radius + X_TRUNC * sr + LANE) continue;
        const along = radius + 2 * X_TRUNC * sr; // along-track reach of an epicycle
        const u = this.laneCoord(L, lam, t);
        const r0 = Math.floor((u - along) / len), r1 = Math.floor((u + along) / len);
        for (let row = r0; row <= r1; row++) {
          tmp.length = 0;
          this.cell(k, L, row, tmp);
          for (const pc of tmp) {
            if (pc.s < minSize) continue;
            const q = this.position(pc, t);
            const d = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
            if (d <= radius) out.push({ piece: pc, pos: q, d });
          }
        }
      }
    }
    out.sort((x, y) => x.d - y.d);
    return out.length > limit ? out.slice(0, limit) : out;
  }

  /**
   * The eye's lane coordinates for `count` lanes from L0, for the shaders:
   * per lane (whole BLOCKs of u, the rest, the epicycle phase n t mod 2 pi, 0),
   * for lanes from..to of the table.
   */
  eyeLanes(t: number, lambda: number, L0: number, count: number, out: Float32Array, from = 0, to = count): void {
    // Each lane's turn is the middle lane's (exact) plus its difference in rate times t: a few
    // nanoseconds a lane, and as precise (the difference is small, so is its product's rounding).
    if (this.ratesFor !== L0 || this.rates.length !== count) {
      this.rates = Float64Array.from({ length: count }, (_, i) => this.laneRate(L0 + i));
      this.ratesFor = L0;
    }
    const rates = this.rates, mid = count >> 1, nm = rates[mid], ntm = turned(nm, t);
    for (let i = from; i < to; i++) {
      const a = (L0 + i + 0.5) * LANE;
      const nt = wrap(ntm + (rates[i] - nm) * t);
      const u = a * wrap(lambda - nt);
      const hi = Math.floor(u / BLOCK);
      out[4 * i] = hi;
      out[4 * i + 1] = u - hi * BLOCK;
      out[4 * i + 2] = nt;
      out[4 * i + 3] = 0;
    }
  }
  private rates = new Float64Array(0);
  private ratesFor = NaN;

  /**
   * Normal optical depth at radius r not drawn as pieces by an eye d metres
   * away (resolution kRes: a piece of radius s is drawn out to kRes s): the
   * pieces too small to see from there, those under S0 and over the largest
   * class, and anything over the law's cap. The renderer's haze carries this.
   */
  unresolvedTau(r: number, d: number, kRes: number): number {
    const tau = this.tau(r);
    if (!(tau > 0)) return 0;
    const { law, index } = this.lawAt(r);
    const made = Math.min(tau, this.caps[index]);
    const sCut = Math.min(S0 * Math.pow(2, CLASSES), Math.max(S0, d / (FADE_MID * kRes)));
    const share = tauShareBelow(law, sCut) + (1 - tauShareBelow(law, S0 * Math.pow(2, CLASSES)));
    return made * Math.min(1, share) + (tau - made);
  }
}

/** Sprite resolution factors by quality: a piece of radius s is drawn out to kRes s (then haze). */
export const QUALITY_K = { low: 220, medium: 300, high: 550 } as const;
/** Mesh reach by quality: a piece of 32 cm and up is a mesh out to kMesh s (at most K_MESH), then a sprite. */
export const QUALITY_MESH = { low: 90, medium: 140, high: 300 } as const;
/** Haze samples along each view ray, by quality. */
export const QUALITY_HAZE = { low: 6, medium: 8, high: 12 } as const;
export type RingQuality = keyof typeof QUALITY_K;

/**
 * The GPU's window for class k: lanes (columns) and rows of cells round the
 * eye that hold every piece of the class within kRes x its radius, with room
 * for the epicycles.
 */
export function windowOf(k: number, kRes: number, sigmaMax: number): { cols: number; rows: number; reach: number } {
  const reach = 2 * kRes * S0 * Math.pow(2, k); // the largest piece of the class is drawn out to here
  const sr = Math.min(sigmaMax, radialCap(k));
  return {
    cols: Math.ceil((2 * reach + 2 * X_TRUNC * sr) / LANE) + 1,
    rows: Math.ceil((2 * reach + 4 * X_TRUNC * sr) / rowLength(k)) + 1,
    reach,
  };
}

/** Rings' largest sigma (m): DISPERSION over the slowest mean motion in the profile. */
export const sigmaMax = (R: Rings, mu: number) => DISPERSION / Math.sqrt(mu / Math.pow(R.outer, 3));

/** Mesh reach at most (high quality): a piece of radius s is a mesh out to kMesh s. */
export const K_MESH = 300;
