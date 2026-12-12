// Ship against ship: the flown ship meeting another ship's hull (an NPC, the
// practice hulk, one of her own fleet), and what the blow does to both.
// Pure, DOM-free; main.ts gathers the ships near her and applies the results.
//
// Finding the touch (sweepShips). Both hulls are spheres in ship axes
// (sim/hulls.ts), held at their attitudes over the frame. Only their motion
// relative to each other matters, and between two ships close together that
// motion is gentle (gravity pulls both alike; what is left is the tide and
// any thrust), so it is taken as the cubic through the relative place and
// velocity at both ends of the frame (Hermite). The cubic is cut into short
// pieces, each a straight line, and on each piece every pair of spheres is
// solved exactly for the first moment they touch. A bounding-sphere test on
// the whole frame first, and on each piece, leaves far ships at a few
// multiplications. The pieces are no longer than SUB seconds, so the same
// contact is found at 1/60 s a frame or at the near field's longest frames.
//
// What the blow does (resolveShips). Along the line between the two spheres'
// centres (the normal): momentum is conserved with restitution RESTITUTION
// (0.2), by real masses; a ship bolted to a station or standing on the
// ground is immovable. Along the surfaces, a drag of FRICTION (0.2) of the
// sliding speed, as station hits have. The impact energy is that of the
// reduced mass at the closing speed, E = 1/2 mu v^2. Each ship's share is her
// own kinetic energy in the frame of the pair's centre of mass, so the
// lighter ship takes the most (a ship striking a much heavier one takes what
// she would striking a station; two alike take a quarter of it each). Each
// share becomes damage by the station rule (collision.ts): the speed she was
// stopped at (closing speed plus a fifth of the sliding speed, times her
// share of the masses) below SCRAPE harms nothing; above, (speed / WRECK)^2 of
// her hull. A ship bolted down is struck as if free (by both real masses)
// though she is not moved.
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import { SCRAPE, WRECK } from './collision';
import { hullReach, type HullSphere } from './hulls';

export const RESTITUTION = 0.2;
export const FRICTION = 0.2;
/** Longest straight piece of the relative path, s. */
export const SUB = 1;
/** Most pieces in one frame. */
const MAX_SUB = 4096;

/** A ship for the hit: her hull at an attitude (ship axes to system axes), mass, and whether she is held fast. */
export interface HullBody {
  q: Quat;
  hull: readonly HullSphere[];
  /** Kg (dry, propellant, load). */
  mass: number;
  /** Bolted to a station or standing on the ground: she takes no velocity change. */
  fixed?: boolean;
}

/** B's place and velocity relative to A's origin (system axes), at both ends of the frame. */
export interface RelMotion {
  t0: number;
  t1: number;
  r0: Vec3;
  v0: Vec3;
  r1: Vec3;
  v1: Vec3;
}

export interface ShipContact {
  /** When they first touched. */
  t: number;
  /** Unit normal, from A's sphere to B's, system axes. */
  n: Vec3;
  /** B's velocity relative to A at the touch, the spheres' own spin included, system axes, m/s. */
  w: Vec3;
  /** The spheres that touched (indexes into the hulls), and their centres in each ship's axes. */
  ia: number;
  ib: number;
  atA: Vec3;
  atB: Vec3;
  /** How deep they already were (they overlapped at the frame's start), m; 0 for a fresh touch. */
  depth: number;
  /** Where it was, relative to A's origin, system axes. */
  point: Vec3;
}

// Scratch, grown as needed: the spheres' offsets in system axes.
let offA: Float64Array = new Float64Array(0), offB: Float64Array = new Float64Array(0);
const tmp = vec3();

function rotated(h: readonly HullSphere[], q: Quat, buf: Float64Array): Float64Array {
  if (buf.length < 3 * h.length) buf = new Float64Array(3 * h.length);
  for (let i = 0; i < h.length; i++) {
    qrotate(q, h[i].at, tmp);
    buf[3 * i] = tmp.x; buf[3 * i + 1] = tmp.y; buf[3 * i + 2] = tmp.z;
  }
  return buf;
}

/** The Hermite cubic of the relative motion at u in [0, 1] (h = frame length): place into out (and velocity into vel). */
function hermite(m: RelMotion, u: number, out: Vec3, vel?: Vec3): void {
  const h = m.t1 - m.t0;
  if (!(h > 0)) {
    out.x = m.r1.x; out.y = m.r1.y; out.z = m.r1.z;
    if (vel) { vel.x = m.v1.x; vel.y = m.v1.y; vel.z = m.v1.z; }
    return;
  }
  const u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  out.x = h00 * m.r0.x + h10 * h * m.v0.x + h01 * m.r1.x + h11 * h * m.v1.x;
  out.y = h00 * m.r0.y + h10 * h * m.v0.y + h01 * m.r1.y + h11 * h * m.v1.y;
  out.z = h00 * m.r0.z + h10 * h * m.v0.z + h01 * m.r1.z + h11 * h * m.v1.z;
  if (vel) {
    const d00 = (6 * u2 - 6 * u) / h, d10 = 3 * u2 - 4 * u + 1, d01 = (-6 * u2 + 6 * u) / h, d11 = 3 * u2 - 2 * u;
    vel.x = d00 * m.r0.x + d10 * m.v0.x + d01 * m.r1.x + d11 * m.v1.x;
    vel.y = d00 * m.r0.y + d10 * m.v0.y + d01 * m.r1.y + d11 * m.v1.y;
    vel.z = d00 * m.r0.z + d10 * m.v0.z + d01 * m.r1.z + d11 * m.v1.z;
  }
}

/** Least distance from the origin to the segment p0-p1. */
function segDist(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az, L2 = dx * dx + dy * dy + dz * dz;
  const f = L2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy + az * dz) / L2)) : 0;
  return Math.hypot(ax + dx * f, ay + dy * f, az + dz * f);
}

const pa = vec3(), pb = vec3(), vrel = vec3();

/** How far the cubic can bow away from its chord over a piece of length d, m (from its greatest second derivative). */
function bow(m: RelMotion, d: number): number {
  const h = m.t1 - m.t0;
  if (!(h > 0)) return 0;
  // The cubic's second derivative is linear in u: its largest is at an end.
  const ax0 = (6 * (m.r1.x - m.r0.x)) / (h * h) - (4 * m.v0.x + 2 * m.v1.x) / h, ax1 = (-6 * (m.r1.x - m.r0.x)) / (h * h) + (2 * m.v0.x + 4 * m.v1.x) / h;
  const ay0 = (6 * (m.r1.y - m.r0.y)) / (h * h) - (4 * m.v0.y + 2 * m.v1.y) / h, ay1 = (-6 * (m.r1.y - m.r0.y)) / (h * h) + (2 * m.v0.y + 4 * m.v1.y) / h;
  const az0 = (6 * (m.r1.z - m.r0.z)) / (h * h) - (4 * m.v0.z + 2 * m.v1.z) / h, az1 = (-6 * (m.r1.z - m.r0.z)) / (h * h) + (2 * m.v0.z + 4 * m.v1.z) / h;
  const a = Math.max(Math.hypot(ax0, ay0, az0), Math.hypot(ax1, ay1, az1));
  return 0.125 * a * d * d;
}

/**
 * The first touch between A's hull and B's over the frame, or null. The
 * spheres' own spin (the barque's ring) counts in the velocity at the touch.
 */
export function sweepShips(a: HullBody, b: HullBody, m: RelMotion): ShipContact | null {
  const R = hullReach(a.hull) + hullReach(b.hull);
  const h = Math.max(0, m.t1 - m.t0);
  // The whole frame: the chord, widened by how far the cubic can bow.
  const slack = bow(m, h);
  if (segDist(m.r0.x, m.r0.y, m.r0.z, m.r1.x, m.r1.y, m.r1.z) > R + slack + 1e-6) return null;
  offA = rotated(a.hull, a.q, offA);
  offB = rotated(b.hull, b.q, offB);
  const n = h > 0 ? Math.min(MAX_SUB, Math.max(1, Math.ceil(h / SUB))) : 1;
  const sl = bow(m, h / n);
  let best = Infinity, bi = -1, bj = -1, bu = 0, deep = 0;
  hermite(m, 0, pa);
  for (let k = 0; k < n && best === Infinity; k++) {
    const u0 = k / n, u1 = (k + 1) / n, d = (u1 - u0) * h;
    hermite(m, u1, pb);
    if (segDist(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z) <= R + sl) {
      const wx = d > 0 ? (pb.x - pa.x) / d : 0, wy = d > 0 ? (pb.y - pa.y) / d : 0, wz = d > 0 ? (pb.z - pa.z) / d : 0;
      const w2 = wx * wx + wy * wy + wz * wz;
      for (let i = 0; i < a.hull.length; i++) {
        const oax = offA[3 * i], oay = offA[3 * i + 1], oaz = offA[3 * i + 2], ra = a.hull[i].r;
        for (let j = 0; j < b.hull.length; j++) {
          const S = ra + b.hull[j].r;
          const Dx = pa.x + offB[3 * j] - oax, Dy = pa.y + offB[3 * j + 1] - oay, Dz = pa.z + offB[3 * j + 2] - oaz;
          const c = Dx * Dx + Dy * Dy + Dz * Dz - S * S;
          let tau: number;
          if (c <= 0) {
            // Already touching at the piece's start (only the frame's first piece: otherwise the last would have found it).
            tau = 0;
            if (k === 0) { const dd = S - Math.sqrt(c + S * S); if (tau < best || (tau === best && dd > deep)) { best = 0; bi = i; bj = j; bu = u0; deep = dd; } }
            continue;
          }
          if (!(w2 > 0)) continue;
          const bq = Dx * wx + Dy * wy + Dz * wz;
          if (bq >= 0) continue; // moving apart
          const disc = bq * bq - w2 * c;
          if (disc < 0) continue;
          tau = (-bq - Math.sqrt(disc)) / w2;
          if (tau < 0 || tau > d) continue;
          const tt = u0 * h + tau;
          if (tt < best) { best = tt; bi = i; bj = j; bu = h > 0 ? tt / h : 0; deep = 0; }
        }
      }
    }
    pa.x = pb.x; pa.y = pb.y; pa.z = pb.z;
  }
  if (bi < 0) return null;
  // The contact: the relative place and velocity there, the normal between the two centres.
  const p = vec3(), v = vec3();
  hermite(m, bu, p, vrel);
  v.x = vrel.x; v.y = vrel.y; v.z = vrel.z;
  const cx = p.x + offB[3 * bj] - offA[3 * bi], cy = p.y + offB[3 * bj + 1] - offA[3 * bi + 1], cz = p.z + offB[3 * bj + 2] - offA[3 * bi + 2];
  const L = Math.hypot(cx, cy, cz) || 1;
  const nrm = vec3(cx / L, cy / L, cz / L);
  // The spheres' own spin (about each ship's +X): B's surface velocity less A's.
  const sa = a.hull[bi], sb = b.hull[bj];
  if (sb.spin) { const s = qrotate(b.q, vec3(0, -sb.spin * sb.at.z, sb.spin * sb.at.y), vec3()); v.x += s.x; v.y += s.y; v.z += s.z; }
  if (sa.spin) { const s = qrotate(a.q, vec3(0, -sa.spin * sa.at.z, sa.spin * sa.at.y), vec3()); v.x -= s.x; v.y -= s.y; v.z -= s.z; }
  const point = vec3(offA[3 * bi] + nrm.x * sa.r, offA[3 * bi + 1] + nrm.y * sa.r, offA[3 * bi + 2] + nrm.z * sa.r);
  return { t: m.t0 + bu * h, n: nrm, w: v, ia: bi, ib: bj, atA: sa.at, atB: sb.at, depth: deep, point };
}

export interface ShipBlow {
  /** Speed at which they closed along the normal, and slid across it, m/s. */
  closing: number;
  slide: number;
  /** Impact energy, J: 1/2 mu closing^2 (mu the reduced mass of the two as they move). */
  energy: number;
  /** Velocity changes, system axes, m/s (zero for a ship held fast). */
  dvA: Vec3;
  dvB: Vec3;
  /** Each ship's share: the speed she was stopped at, m/s, its energy, J, and the hull it costs (0..; 1 the whole hull). */
  speedA: number;
  speedB: number;
  energyA: number;
  energyB: number;
  damageA: number;
  damageB: number;
}

const damageAt = (speed: number) => (speed < SCRAPE ? 0 : (speed / WRECK) ** 2);

/**
 * The blow between A and B at a touch with unit normal n (A to B) and B's
 * velocity relative to A, w. Null if they are already moving apart.
 */
export function resolveShips(a: { mass: number; fixed?: boolean }, b: { mass: number; fixed?: boolean }, n: Vec3, w: Vec3): ShipBlow | null {
  const closing = -(w.x * n.x + w.y * n.y + w.z * n.z);
  if (!(closing > 0)) return null;
  const sx = w.x + closing * n.x, sy = w.y + closing * n.y, sz = w.z + closing * n.z;
  const slide = Math.hypot(sx, sy, sz);
  const ia = a.fixed ? 0 : 1 / a.mass, ib = b.fixed ? 0 : 1 / b.mass;
  const mu = ia + ib > 0 ? 1 / (ia + ib) : 0;
  const J = (1 + RESTITUTION) * mu * closing, F = FRICTION * mu;
  const dvA = vec3((-J * n.x + F * sx) * ia, (-J * n.y + F * sy) * ia, (-J * n.z + F * sz) * ia);
  const dvB = vec3((J * n.x - F * sx) * ib, (J * n.y - F * sy) * ib, (J * n.z - F * sz) * ib);
  // Each one's share of the blow: her speed against the pair's centre of mass (the other held fast: all of it for her).
  const base = closing + FRICTION * slide, M = a.mass + b.mass;
  const speedA = base * (b.fixed ? 1 : b.mass / M);
  const speedB = base * (a.fixed ? 1 : a.mass / M);
  return {
    closing, slide, energy: 0.5 * mu * closing * closing, dvA, dvB,
    speedA, speedB, energyA: 0.5 * a.mass * speedA * speedA, energyB: 0.5 * b.mass * speedB * speedB,
    damageA: damageAt(speedA), damageB: damageAt(speedB),
  };
}

// ------------------------------------------------------------------ ships lying at ports

/** Kept clear between two ships lying at a station's ports, m: beyond touching, for the thrusters' plumes and a little slop. */
export const DOCK_CLEAR = 5;

/** Her attitude latched square at a port facing `axis` (out of the station): nose into it (as Fleet.dockAt latches her). */
export function dockedAttitude(axis: Vec3): Quat {
  const nose = vec3(-axis.x, -axis.y, -axis.z);
  const ref = Math.abs(nose.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
  let sx = ref.y * nose.z - ref.z * nose.y, sy = ref.z * nose.x - ref.x * nose.z, sz = ref.x * nose.y - ref.y * nose.x;
  const m = Math.hypot(sx, sy, sz);
  sx /= m; sy /= m; sz /= m;
  const up = vec3(nose.y * sz - nose.z * sy, nose.z * sx - nose.x * sz, nose.x * sy - nose.y * sx);
  return fromAxes(nose, vec3(sx, sy, sz), up);
}

/** Rotation taking ship axes (x, y, z) to the given unit vectors. */
function fromAxes(x: Vec3, y: Vec3, z: Vec3): Quat {
  const m00 = x.x, m11 = y.y, m22 = z.z, tr = m00 + m11 + m22;
  let qx: number, qy: number, qz: number, qw: number;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    qw = 0.25 / s; qx = (y.z - z.y) * s; qy = (z.x - x.z) * s; qz = (x.y - y.x) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    qw = (y.z - z.y) / s; qx = 0.25 * s; qy = (y.x + x.y) / s; qz = (z.x + x.z) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    qw = (z.x - x.z) / s; qx = (y.x + x.y) / s; qy = 0.25 * s; qz = (z.y + y.z) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    qw = (x.y - y.x) / s; qx = (z.x + x.z) / s; qy = (z.y + y.z) / s; qz = 0.25 * s;
  }
  return [qx, qy, qz, qw];
}

/** Her origin when latched at a port (pos, axis; station frame) with her attitude q and her own port at `shipPort` (ship axes). */
export function dockedOrigin(pos: Vec3, q: Quat, shipPort: Vec3): Vec3 {
  const tip = qrotate(q, shipPort, vec3());
  return vec3(pos.x - tip.x, pos.y - tip.y, pos.z - tip.z);
}

const sweptCache = new WeakMap<readonly HullSphere[], readonly HullSphere[]>();
/** Her hull at any roll about her own axis: each sphere off the axis repeated at sixteen angles round it. */
export function rollSwept(hull: readonly HullSphere[]): readonly HullSphere[] {
  let s = sweptCache.get(hull);
  if (s) return s;
  const out: HullSphere[] = [];
  for (const h of hull) {
    const rho = Math.hypot(h.at.y, h.at.z);
    if (rho < 0.5) { out.push(h); continue; }
    const a0 = Math.atan2(h.at.z, h.at.y);
    // Sixteen copies; each a little larger where they lie far apart, to fill the gaps along the circle (rho sin(pi/16) to the next).
    const grow = Math.max(0, rho * Math.sin(Math.PI / 16) - 0.5 * h.r);
    for (let k = 0; k < 16; k++) {
      const a = a0 + (k * Math.PI) / 8;
      out.push({ at: vec3(h.at.x, rho * Math.cos(a), rho * Math.sin(a)), r: h.r + grow });
    }
  }
  sweptCache.set(hull, (s = out));
  return s;
}

/** A ship lying at a station: origin (station frame, m), attitude and hull. */
export interface Lying { origin: Vec3; q: Quat; hull: readonly HullSphere[] }

/** The least gap between two hulls, m (negative: they overlap). */
export function hullGap(A: Lying, B: Lying): number {
  const dx = B.origin.x - A.origin.x, dy = B.origin.y - A.origin.y, dz = B.origin.z - A.origin.z;
  const far = Math.hypot(dx, dy, dz) - hullReach(A.hull) - hullReach(B.hull);
  if (far > 0) return far;
  offA = rotated(A.hull, A.q, offA);
  offB = rotated(B.hull, B.q, offB);
  let g = Infinity;
  for (let i = 0; i < A.hull.length; i++) {
    for (let j = 0; j < B.hull.length; j++) {
      const d = Math.hypot(dx + offB[3 * j] - offA[3 * i], dy + offB[3 * j + 1] - offA[3 * i + 1], dz + offB[3 * j + 2] - offA[3 * i + 2]) - A.hull[i].r - B.hull[j].r;
      if (d < g) g = d;
    }
  }
  return g;
}

/**
 * Is a port clear for a ship of this hull (her own port at `shipPort`, ship
 * axes) with these ships lying at the station? She is taken at any roll
 * (rollSwept: the pilot may latch her at any), the others as they lie.
 */
export function portClear(port: { pos: Vec3; axis: Vec3 }, hull: readonly HullSphere[], shipPort: Vec3, others: readonly Lying[], margin = DOCK_CLEAR): boolean {
  if (!others.length) return true;
  const q = dockedAttitude(port.axis);
  const me: Lying = { origin: dockedOrigin(port.pos, q, shipPort), q, hull: rollSwept(hull) };
  for (const o of others) if (hullGap(me, o) < margin) return false;
  return true;
}

// ------------------------------------------------------------------ aiming at a ship (test scripts)

/**
 * Her velocity (relative to her parent, gravitational parameter mu) to leave
 * r at t0 with, coasting, so as to reach target(t0 + T) at t0 + T. A straight
 * aim misses: over a minute or two near another ship in low orbit the
 * difference in the parent's pull (the tide, and the Coriolis turn of the
 * relative motion) bends her path tens of metres aside. `guess`: the straight
 * aim. Fixed-point on her Kepler coast: the miss over T, added as velocity.
 */
export function aimAt(mu: number, r: Vec3, guess: Vec3, t0: number, T: number, target: (t: number, out: Vec3) => Vec3): Vec3 {
  const v = vec3(guess.x, guess.y, guess.z), goal = target(t0 + T, vec3()), p = vec3(), q = vec3();
  for (let i = 0; i < 12; i++) {
    stateAt(elementsFromState(r, v, mu, t0), mu, t0 + T, p, q);
    const ex = goal.x - p.x, ey = goal.y - p.y, ez = goal.z - p.z;
    if (Math.hypot(ex, ey, ez) < 1e-3) break;
    v.x += ex / T; v.y += ey / T; v.z += ez / T;
  }
  return v;
}
