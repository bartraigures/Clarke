// A ship among the ring pieces (docs/rings.md R3): what she hits, and what it
// does to her.
//
// The rule is the stations' (collision.ts damageFromEnergy): a blow takes the
// hull in proportion to the energy it delivers, a ship's own kinetic energy
// at WRECK (6 m/s) into something immovable being the whole hull. Ring ice is
// soft and porous: at walking pace it crumbles or is pushed aside, so only the
// speed over RING_SAFE (1 m/s) counts: energy 1/2 m (v^2 - RING_SAFE^2). Into
// a piece much heavier than she is, the energy is the reduced mass's.
//
// Two parts, split at HIT_MIN (32 cm, where the near field's meshes start):
//   Medium: everything smaller (and, where a dense ring has more optical depth
//           than the field makes pieces for, the rest of the law) is a mass
//           density, the profile's surface density spread over the Gaussian
//           layer. She sweeps it with her frontal area along her path relative
//           to the local flow; integrated exactly over the layer, so the same
//           at any step size (and any warp).
//   Pieces: everything bigger is the field's own pieces (RingField.piecesNear),
//           each tested against her hull spheres over a short straight chunk
//           of relative path. A piece hit at RING_SAFE or more is knocked out
//           of the field (the record keeps it gone); one is counted once.
// Momentum: what she sweeps or hits sticks to her or is thrown along at her
// speed (inelastic), so she slows against the flow: dv = -(m / M) v_rel.
//
// Finding the layer: a frame's flight (from her Kepler rails, or a burn's or
// free flight's path) is sampled coarsely; where she is in or crosses the
// layer the crossing is found by bisection and only the stretch near it is
// swept. A ship matched with the ring (moving under RING_SAFE against it, as
// a ship holding station in it does) is not swept at all: nothing there can
// harm her, and nothing is computed.
//
// Figures (tests in ringhit.test.ts; the Packet, 2,700 t, crossing the A ring
// at 130,000 km nose first, 60 places): at 1 m/s nothing; at 5 m/s 3.3% on
// average (median 1.8%: about 23 pieces of 32 cm and up hit, 1.3 t of small
// stuff swept); at 50 m/s wrecked in 35 crossings of 60, and the rest lose
// 20 - 90%. The big pieces carry nearly all the mass (227 kg/m2 against the
// small ones' 8) and are met one at a time, so single crossings scatter.
// Crossing at 5 km/s always wrecks her. The named gaps hold only dust
// (ringfield.ts: their law is the dusty one), so the Encke Gap is a way
// through.
import { vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import { damageFromEnergy, HULL } from './collision';
import {
  CLASSES, DISPERSION, MESH_CLASS, S0, pieceId, ringBasis, sigmaMax,
  type RingField, type RingPiece, type SizeLaw,
} from './ringfield';
import { ICE_DENSITY, pieceMass } from './ringpieces';
import type { BodyDef } from './sol';

/** Below this speed against the ice, nothing is harmed, m/s. */
export const RING_SAFE = 1;
/** Pieces from this radius up are hit one by one; smaller ones are the medium, m. */
export const HIT_MIN = S0 * Math.pow(2, MESH_CLASS);
/** Largest piece radius the field makes, m. */
const BIG = S0 * Math.pow(2, CLASSES);
/** Relative path per chunk, m (straight-line motion over it). */
const CHUNK = 20;
/** Most chunks in one sweep (beyond, chunks grow: a ship that long in the layer at speed is long wrecked). */
const MAX_CHUNKS = 20000;
/** Coarse sampling of a frame's path, s. */
const COARSE = 20;
/** A piece hit is not hit again for this long, s (she is carrying it, or it is gone). */
const RECENT = 600;
/** The list of pieces near her is made this much wider than needed, m, and used again for up to CACHE_TIME s. */
const CACHE_MARGIN = 50, CACHE_TIME = 30;
const wrapPi = (x: number) => x - 2 * Math.PI * Math.floor((x + Math.PI) / (2 * Math.PI));

export { HULLS, hullFor, type HullSphere } from './hulls';
import type { HullSphere } from './hulls';

/** Mass per m2 of ring, per unit optical depth, in radii lo..hi under a law, kg. */
export function massPerTau(law: SizeLaw, lo: number, hi: number): number {
  const { q, sMin, sMax } = law;
  lo = Math.max(lo, sMin);
  hi = Math.min(hi, sMax);
  if (!(hi > lo)) return 0;
  const I2 = Math.abs(q - 3) < 1e-9 ? Math.log(sMax / sMin) : (Math.pow(sMax, 3 - q) - Math.pow(sMin, 3 - q)) / (3 - q);
  const I3 = Math.abs(q - 4) < 1e-9 ? Math.log(hi / lo) : (Math.pow(hi, 4 - q) - Math.pow(lo, 4 - q)) / (4 - q);
  return ((4 / 3) * Math.PI * ICE_DENSITY * I3) / (Math.PI * I2);
}

/** erf to 1.5e-7 (Abramowitz and Stegun 7.1.26). */
function erf(x: number): number {
  const s = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}
/** Mean of the unit-area Gaussian layer (sigma) over heights za..zb, per m. */
function layerMean(za: number, zb: number, sigma: number): number {
  const dz = zb - za;
  if (Math.abs(dz) < 1e-3 * sigma) {
    const z = 0.5 * (za + zb);
    return Math.exp((-z * z) / (2 * sigma * sigma)) / (sigma * Math.sqrt(2 * Math.PI));
  }
  return (0.5 * (erf(zb / (sigma * Math.SQRT2)) - erf(za / (sigma * Math.SQRT2)))) / dz;
}

/** One piece hit. */
export interface RingContact {
  id: string; radius: number; massKg: number; speed: number; energy: number; t: number;
  /** The hull sphere it struck (index into her hull), and her outward normal there (toward the piece, system axes): for her mark (sim/hitmarks.ts). */
  sphere?: number;
  n?: Vec3;
}

export interface RingSweep {
  /** Energy delivered to her, J (over RING_SAFE), and the hull it costs (0..; 1 is the whole hull). */
  energy: number;
  damage: number;
  /** Mass swept from the medium, kg, and pieces hit. */
  swept: number;
  hits: RingContact[];
  /** Pieces knocked out of the field (hit at RING_SAFE or more). */
  knocked: string[];
  /** Her velocity change from it all, system axes, m/s. */
  dv: Vec3;
  /** Fastest she met the ice, m/s (0: never in it at RING_SAFE or more). */
  speed: number;
  /** Time of the first harmful contact (NaN: none). */
  first: number;
  /** The side the ice struck: her outward normal there, energy-weighted, system axes (unit; absent if nothing struck). */
  face?: Vec3;
}

/** Her path: position and velocity relative to the planet, system axes, at time t. */
export type ShipPath = (t: number, r: Vec3, v: Vec3) => void;

export class RingHitter {
  readonly B: { x: Vec3; y: Vec3; z: Vec3 };
  private readonly smallPerTau: number[];
  private readonly allPerTau: number[];
  private readonly sigMax: number;
  /** Pieces hit lately: id to time. */
  private readonly recent = new Map<string, number>();

  constructor(readonly F: RingField, readonly planet: BodyDef) {
    this.B = ringBasis(planet);
    this.smallPerTau = F.laws.map((l) => massPerTau(l, l.sMin, HIT_MIN));
    this.allPerTau = F.laws.map((l) => massPerTau(l, l.sMin, l.sMax));
    this.sigMax = sigmaMax(F.R, F.mu);
  }

  /** Surface density of the medium at radius r, kg/m2: the small pieces, and any optical depth the field makes no pieces for. */
  mediumDensity(r: number): number {
    const tau = this.F.tau(r);
    if (!(tau > 0)) return 0;
    const { index } = this.F.lawAt(r);
    const made = Math.min(tau, this.F.caps[index]);
    return this.smallPerTau[index] * made + this.allPerTau[index] * (tau - made);
  }

  /** Surface density of the pieces hit one by one at radius r, kg/m2 (their mean: they come one at a time). */
  pieceDensity(r: number): number {
    const tau = this.F.tau(r);
    if (!(tau > 0)) return 0;
    const { index } = this.F.lawAt(r);
    return (this.allPerTau[index] - this.smallPerTau[index]) * Math.min(tau, this.F.caps[index]);
  }

  /** Energy-weighted struck side over a sweep, ring axes. */
  private faceAcc = vec3();
  private fromRing(a: Vec3): Vec3 {
    const B = this.B;
    return vec3(a.x * B.x.x + a.y * B.y.x + a.z * B.z.x, a.x * B.x.y + a.y * B.y.y + a.z * B.z.y, a.x * B.x.z + a.y * B.y.z + a.z * B.z.z);
  }

  private toRing(a: Vec3, out: Vec3): Vec3 {
    const B = this.B;
    const x = a.x * B.x.x + a.y * B.x.y + a.z * B.x.z, y = a.x * B.y.x + a.y * B.y.y + a.z * B.y.z, z = a.x * B.z.x + a.y * B.z.y + a.z * B.z.z;
    out.x = x; out.y = y; out.z = z;
    return out;
  }

  /** Her velocity against the local flow (a circular orbit in the ring plane at her radius), ring axes. */
  private relFlow(p: Vec3, v: Vec3, out: Vec3): Vec3 {
    const rho = Math.hypot(p.x, p.y) || 1, vc = Math.sqrt(this.F.mu / rho);
    out.x = v.x + (vc * p.y) / rho;
    out.y = v.y - (vc * p.x) / rho;
    out.z = v.z;
    return out;
  }

  /** Is she, now, within the layer's reach (height and radius) of a hull reaching `reach` m? */
  private zone(reach: number): number {
    return 6 * this.sigMax + reach + BIG;
  }

  /**
   * Sweep her flight from t0 to t1. `q`: her attitude (held through the
   * sweep); `massKg`: her mass; `hull`: her shape. Nothing in her state is
   * changed: the caller takes the damage, the velocity change and the
   * knocked pieces.
   */
  sweep(path: ShipPath, q: Quat, t0: number, t1: number, massKg: number, hull: readonly HullSphere[] = HULL): RingSweep {
    const out: RingSweep = { energy: 0, damage: 0, swept: 0, hits: [], knocked: [], dv: vec3(), speed: 0, first: NaN };
    if (!(t1 > t0)) return out;
    for (const [id, t] of this.recent) if (Math.abs(t1 - t) > RECENT) this.recent.delete(id);
    const reach = Math.max(...hull.map((h) => Math.hypot(h.at.x, h.at.y, h.at.z) + h.r));
    const zone = this.zone(reach);
    const R = this.F.R;
    const r = vec3(), v = vec3(), p = vec3();
    const zAt = (t: number) => (path(t, r, v), this.toRing(r, p).z);
    const rhoNow = () => Math.hypot(p.x, p.y);
    const inRings = (rho: number) => rho > R.inner - zone && rho < R.outer + zone;
    // Coarse samples: where is she in or across the layer?
    const n = Math.max(1, Math.min(4000, Math.ceil((t1 - t0) / COARSE)));
    let ta = t0, za = zAt(ta), ra = rhoNow();
    const dvRing = vec3();
    this.faceAcc.x = this.faceAcc.y = this.faceAcc.z = 0;
    for (let i = 1; i <= n; i++) {
      const tb = t0 + ((t1 - t0) * i) / n, zb = zAt(tb), rb = rhoNow();
      const inA = Math.abs(za) < zone, inB = Math.abs(zb) < zone, across = za * zb < 0;
      if ((inA || inB || across) && (inRings(ra) || inRings(rb))) {
        let wa = ta, wb = tb;
        if (!inA && !inB) {
          // Across in one step: find where, and sweep the stretch either side of it.
          let lo = ta, hi = tb, zl = za;
          for (let k = 0; k < 60 && hi - lo > 1e-6; k++) {
            const mid = 0.5 * (lo + hi), zm = zAt(mid);
            if (zm * zl > 0) { lo = mid; zl = zm; } else hi = mid;
          }
          const tc = 0.5 * (lo + hi);
          path(tc, r, v);
          this.toRing(v, p);
          const w = (1.5 * zone) / Math.max(Math.abs(p.z), 1e-3);
          wa = Math.max(ta, tc - w);
          wb = Math.min(tb, tc + w);
        }
        this.window(path, q, wa, wb, massKg, hull, reach, zone, out, dvRing);
        if (out.damage >= 1) break;
      }
      ta = tb; za = zb; ra = rb;
    }
    // Back to system axes.
    const B = this.B;
    out.dv = vec3(
      dvRing.x * B.x.x + dvRing.y * B.y.x + dvRing.z * B.z.x,
      dvRing.x * B.x.y + dvRing.y * B.y.y + dvRing.z * B.z.y,
      dvRing.x * B.x.z + dvRing.y * B.y.z + dvRing.z * B.z.z,
    );
    const fa = this.faceAcc, fm = Math.hypot(fa.x, fa.y, fa.z);
    if (fm > 0) out.face = this.fromRing(vec3(fa.x / fm, fa.y / fm, fa.z / fm));
    for (const h of out.hits) if (h.n) h.n = this.fromRing(h.n);
    return out;
  }

  /** Sweep one stretch of her path in chunks of straight relative motion. */
  private window(path: ShipPath, q: Quat, wa: number, wb: number, M: number, hull: readonly HullSphere[], reach: number, zone: number, out: RingSweep, dvRing: Vec3): void {
    const F = this.F;
    const r = vec3(), v = vec3(), pa = vec3(), pb = vec3(), va = vec3(), vb = vec3(), rel = vec3(), tmp = vec3();
    // Harmless all through (sampled at both ends and the middle)? Then there is nothing to do.
    let fastest = 0;
    for (const t of [wa, 0.5 * (wa + wb), wb]) {
      path(t, r, v);
      this.toRing(r, pa);
      this.toRing(v, va);
      this.relFlow(pa, va, rel);
      fastest = Math.max(fastest, Math.hypot(rel.x, rel.y, rel.z));
    }
    if (fastest < 0.95 * RING_SAFE) return;
    const nC = Math.max(1, Math.min(MAX_CHUNKS, Math.ceil((fastest * (wb - wa)) / CHUNK)));
    // Her hull: axis and spheres in ring axes (her attitude held through the sweep).
    const axis = this.toRing(qrotate(q, vec3(1, 0, 0), tmp), vec3());
    const spheres = hull.map((h) => ({ at: this.toRing(qrotate(q, h.at, vec3()), vec3()), r: h.r }));
    const xs = hull.map((h) => h.at.x), rMean = hull.reduce((a, h) => a + h.r, 0) / hull.length;
    const len = Math.max(...xs) - Math.min(...xs);
    const pc = vec3(), pv = vec3();
    for (let c = 0; c < nC; c++) {
      const ca = wa + ((wb - wa) * c) / nC, cb = wa + ((wb - wa) * (c + 1)) / nC, dt = cb - ca, tm = 0.5 * (ca + cb);
      path(ca, r, v); this.toRing(r, pa); this.toRing(v, va);
      path(cb, r, v); this.toRing(r, pb); this.toRing(v, vb);
      // Her place and velocity at the chunk's middle (not the chord's: over seconds at orbital speed the path bows by metres).
      // Pieces and she fall alike, so against each other both go straight to the tide's accuracy.
      path(tm, r, v);
      const pm = this.toRing(r, vec3()), vm = this.toRing(v, vec3());
      const rho = Math.hypot(pm.x, pm.y);
      if (!(F.tau(rho) > 0) || (Math.min(Math.abs(pa.z), Math.abs(pb.z)) > zone && pa.z * pb.z > 0)) continue;
      this.relFlow(pm, vm, rel);
      const speed = Math.hypot(rel.x, rel.y, rel.z);
      if (speed < RING_SAFE) continue;
      // The medium: her frontal area across the flow, through the layer's mean density over the heights she spans.
      const cosA = Math.abs(axis.x * rel.x + axis.y * rel.y + axis.z * rel.z) / speed;
      const area = Math.PI * rMean * rMean + 2 * rMean * len * Math.sqrt(Math.max(0, 1 - cosA * cosA));
      const sigma = DISPERSION / Math.sqrt(F.mu / (rho * rho * rho));
      const dm = this.mediumDensity(rho) * area * layerMean(pa.z, pb.z, sigma) * speed * dt;
      if (dm > 0) {
        out.swept += dm;
        const e = 0.5 * dm * (speed * speed - RING_SAFE * RING_SAFE);
        out.energy += e;
        // She drives into the ice along rel: that side is struck.
        this.faceAcc.x += (e * rel.x) / speed; this.faceAcc.y += (e * rel.y) / speed; this.faceAcc.z += (e * rel.z) / speed;
        const k = dm / M;
        dvRing.x -= k * rel.x; dvRing.y -= k * rel.y; dvRing.z -= k * rel.z;
        out.speed = Math.max(out.speed, speed);
        if (Number.isNaN(out.first)) out.first = tm;
      }
      // The pieces big enough to be hit one by one, near her over this chunk.
      if (Math.abs(pm.z) > 6 * sigma + reach + BIG) continue;
      const half = 0.5 * speed * dt;
      const near = this.nearPieces(tm, pm, reach + BIG + half + 1);
      for (const x of near) {
        const id = pieceId(x.piece);
        if (this.recent.has(id) || F.gone.has(id)) continue;
        F.position(x.piece, tm, pc, pv);
        const wx = pv.x - vm.x, wy = pv.y - vm.y, wz = pv.z - vm.z, w2 = wx * wx + wy * wy + wz * wz;
        let when = Infinity, si = 0;
        for (let i = 0; i < spheres.length; i++) {
          const sp = spheres[i];
          const Px = pc.x - (pm.x + sp.at.x), Py = pc.y - (pm.y + sp.at.y), Pz = pc.z - (pm.z + sp.at.z);
          const tau = w2 > 0 ? Math.max(-0.5 * dt, Math.min(0.5 * dt, -(Px * wx + Py * wy + Pz * wz) / w2)) : 0;
          const d = Math.hypot(Px + wx * tau, Py + wy * tau, Pz + wz * tau);
          if (d < sp.r + x.piece.s && tau < when) { when = tau; si = i; }
        }
        if (!Number.isFinite(when)) continue;
        this.recent.set(id, tm + when);
        const w = Math.sqrt(w2);
        if (w < RING_SAFE) continue; // pushed aside, unharmed
        const m = pieceMass(x.piece.s), mu = (m * M) / (m + M);
        const energy = 0.5 * mu * (w2 - RING_SAFE * RING_SAFE);
        out.energy += energy;
        // Her outward normal there: toward the piece, against its motion relative to her (ring axes until the sweep's end).
        out.hits.push({ id, radius: x.piece.s, massKg: m, speed: w, energy, t: tm + when, sphere: si, n: vec3(-wx / w, -wy / w, -wz / w) });
        this.faceAcc.x -= (energy * wx) / w; this.faceAcc.y -= (energy * wy) / w; this.faceAcc.z -= (energy * wz) / w;
        out.knocked.push(id);
        const k = m / (m + M);
        dvRing.x += k * wx; dvRing.y += k * wy; dvRing.z += k * wz;
        out.speed = Math.max(out.speed, w);
        if (Number.isNaN(out.first) || tm + when < out.first) out.first = tm + when;
      }
      out.damage = damageFromEnergy(out.energy, M);
      if (out.damage >= 1) return;
    }
    out.damage = damageFromEnergy(out.energy, M);
  }

  /** Forget the pieces hit lately (after a load, say). */
  reset(): void {
    this.recent.clear();
    this.cache = null;
  }

  /**
   * The pieces of HIT_MIN and up that may be within `radius` of p at time t
   * (a superset: the caller tests each). Looking them up is the costly part
   * (~10 ms for 90 m), so a wider list is kept and used again while she stays
   * well inside it, measured in the frame turning with the flow there (the
   * pieces go round with it, shearing by millimetres a second).
   */
  private nearPieces(t: number, p: Vec3, radius: number): { piece: RingPiece }[] {
    const c = this.cache;
    if (c && Math.abs(t - c.t) < CACHE_TIME) {
      const rho = Math.hypot(p.x, p.y);
      const dl = wrapPi(Math.atan2(p.y, p.x) - c.lam - c.n * (t - c.t)) * rho;
      const shear = 1.5 * c.n * c.radius * Math.abs(t - c.t);
      if (Math.hypot(rho - c.rho, dl, p.z - c.z) + radius + shear + 1 < c.radius) return c.list;
    }
    const big = radius + CACHE_MARGIN;
    const rho = Math.hypot(p.x, p.y);
    this.cache = { t, rho, lam: Math.atan2(p.y, p.x), z: p.z, n: Math.sqrt(this.F.mu / (rho * rho * rho)), radius: big, list: this.F.piecesNear(t, p, big, HIT_MIN) };
    return this.cache.list;
  }
  private cache: { t: number; rho: number; lam: number; z: number; n: number; radius: number; list: { piece: RingPiece }[] } | null = null;
}

/**
 * Is she in the layer and moving against it fast enough to be harmed (m/s
 * against the flow, or 0)? For the warp limit: at speed in the layer a frame
 * should not carry her further than a chunk or two.
 */
export function speedInLayer(H: RingHitter, r: Vec3, v: Vec3, reach: number): number {
  const p = vec3(), w = vec3(), rel = vec3();
  const B = H.B;
  p.x = r.x * B.x.x + r.y * B.x.y + r.z * B.x.z; p.y = r.x * B.y.x + r.y * B.y.y + r.z * B.y.z; p.z = r.x * B.z.x + r.y * B.z.y + r.z * B.z.z;
  w.x = v.x * B.x.x + v.y * B.x.y + v.z * B.x.z; w.y = v.x * B.y.x + v.y * B.y.y + v.z * B.y.z; w.z = v.x * B.z.x + v.y * B.z.y + v.z * B.z.z;
  const rho = Math.hypot(p.x, p.y);
  if (!(H.F.tau(rho) > 0) || Math.abs(p.z) > 6 * sigmaMax(H.F.R, H.F.mu) + reach + BIG) return 0;
  const vc = Math.sqrt(H.F.mu / rho);
  rel.x = w.x + (vc * p.y) / rho; rel.y = w.y - (vc * p.x) / rho; rel.z = w.z;
  const s = Math.hypot(rel.x, rel.y, rel.z);
  return s >= RING_SAFE ? s : 0;
}
