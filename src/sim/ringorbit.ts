// Ring orbit: the autopilot's way into a planet's rings (docs/rings.md). Go
// to a ringed planet with "Ring orbit" and she ends on a circular orbit in the
// ring plane at the radius asked, moving with the ring pieces (within a few
// mm/s), a few tens of metres above or below the plane, where she can drift
// among them and take them with the grapple (key 5).
//
// Generic: the ring plane is the planet's equator (BodyDef tilt and node, the
// pole of spheroid.ts poleOf), the ring zone is BodyDef.rings (its inner and
// outer radii), and the named places come from the ring profile's regions and
// gaps (sim/rings.ts). Nothing here knows Saturn.
//
// ------------------------------------------------------------------ the physics
//
// The plane. Seen from the planet, a ship coming in from another planet
// arrives along a fixed direction (its hyperbolic excess velocity), which for
// Saturn lies up to 27 deg out of the ring plane. A plane change costs
// 2 v sin(angle / 2): about 8 km/s at the rings, where v is 17 km/s; a few
// tens of m/s at the far end of a long ellipse, where v is a few hundred. So
// two routes are worked out and the cheaper taken (delta-v plus 0.2 m/s an
// hour, so a cheaper route is not bought with months of waiting):
//   H (high): far out on the approach, a small burn (Lambert's problem) aims
//     the pass so its low point lies in the ring plane, outside the rings
//     (115% of the outer edge). Captured there into a long ellipse, her high
//     point lies in the ring plane too, opposite; there, moving slowly, one
//     burn swings her into the ring plane, prograde, falling to the radius
//     asked.
//   D (direct): far out, a burn aims her to cross the ring plane far from the
//     planet; there one burn turns her path into the plane (keeping her speed)
//     with its low point at the radius asked. Cheap only when she arrives
//     nearly in the plane already.
// From an orbit round the planet (route E): at the farther crossing of the
// ring plane either she turns straight into the plane and falls from there
// (from a low orbit this is cheapest: climbing costs more than it saves), or
// she climbs to a long ellipse whose high point is the other crossing, and
// goes on from there as H.
//
// Never through the rings at speed (sim/ringhit.ts: past 1 m/s against the
// ice she is harmed; at 5 m/s a crossing costs a few % of the hull). A path
// in the ring plane would cross them at km/s. So the fall is aimed (a burn of
// a few m/s, outside the rings) to pass a little out of the plane: its low
// point RING_ARRIVE_H above it, and wherever she is over the rings on the way
// down, at least RING_CLEAR above them. At the low point she is rounded off to
// the circular speed there, moving horizontally (this burn is aimed by
// Newton's method on the finite burn as flown, so the orbit it leaves is round
// at the radius asked), and trimmed. Moving with the ring now, she sinks
// towards the plane at under 1 m/s (n H, n the orbital rate); RING_FINAL_H
// above it a last burn of a few tenths of a m/s stops the sinking, leaving her
// bobbing RING_FINAL_H through the plane at a few mm/s: still in the rings,
// matched to them.
//
// Warp. Each decision is taken at a set time (a burn's end plus SETTLE, or a
// point on the orbit), from the orbit there, and RingPilot flies her to it,
// so the trip does not depend on the frames it is flown in.
import { airSafeRadius } from './airsafe';
import { planLeg, type PlanMode } from './autopilot';
import {
  apoapsis, elementsFromState, periapsis, periapsisTime, period, stateAt, timeAtMeanAnomaly, timeAtRadius, vec3,
  type Elements, type Vec3,
} from './kepler';
import { lambert } from './lambert';
import { Ship, ignitionTime, nodeFromDeltaV, nodeMagnitude, predictFrom, simulateBurn, type ManeuverNode } from './ship';
import { poleOf } from './spheroid';
import type { Rings } from './rings';
import type { Body } from './system';

/** Height of the descent's low point over the ring plane, m. */
export const RING_ARRIVE_H = 2000;
/** Least height over the ring zone while moving against the ring, m. */
export const RING_CLEAR = 500;
/** Height she is left bobbing through the plane, m. */
export const RING_FINAL_H = 30;
/** Done when bobbing no more than this, m, and moving with the ring within RING_MATCHED, m/s. */
export const RING_DONE_H = 50, RING_MATCHED = 0.05;
/** After a burn's end, s, before the next decision. */
const SETTLE = 60;
/** From a decision to a burn far out, s. */
const LEAD = 600;
/** What an hour is worth in choosing a route, m/s. */
const TIME_COST = 0.2 / 3600;
const DAY = 86400;

// ---------- vectors ----------
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / len(a));
/** Speed at an apsis of radius r on an orbit whose other apsis is x. */
const apsisSpeed = (mu: number, r: number, x: number) => Math.sqrt((2 * mu * x) / (r * (r + x)));

function stateOf(mu: number, el: Elements, t: number): { r: Vec3; v: Vec3 } {
  const r = vec3(), v = vec3();
  stateAt(el, mu, t, r, v);
  return { r, v };
}

// ---------- the ring and where to go in it ----------

/** A named place in the rings: a radius, km. */
export interface RingPreset { name: string; km: number }

/**
 * Places to offer, from the profile: the inner and outer parts of each broad
 * region of pieces, the middle of each narrow one, and the middle of each
 * named gap. Dusty regions (no pieces worth taking) are left out.
 */
export function ringPresets(R: Rings): RingPreset[] {
  const out: RingPreset[] = [];
  for (const g of R.regions) {
    if (g.dust >= 0.5) continue;
    const w = g.outer - g.inner;
    if (w > 10000) {
      out.push({ name: `${g.name}, inner`, km: Math.round(g.inner + 0.15 * w) });
      out.push({ name: `${g.name}, outer`, km: Math.round(g.outer - 0.15 * w) });
    } else out.push({ name: g.name, km: Math.round((g.inner + g.outer) / 2) });
  }
  for (const g of R.gaps) out.push({ name: g.name, km: Math.round((g.inner + g.outer) / 2) });
  return out.sort((a, b) => a.km - b.km);
}

/** Has this body rings the autopilot can go to? */
export const hasRings = (b: Body) => !!b.def.rings && b.soi > 0;

/** The ring medium's velocity at r (planet-centred): a circular orbit about the pole through r's projection on the plane. */
export function ringFlow(P: Body, r: Vec3): Vec3 {
  const z = poleOf(P.def), h = dot(r, z);
  const rho = Math.sqrt(Math.max(0, dot(r, r) - h * h));
  return mul(unit(cross(z, r)), Math.sqrt(P.def.mu / rho));
}

/** Round, horizontal, prograde velocity at r: what each rounding-off burn sets. */
function roundAt(P: Body, r: Vec3): Vec3 {
  return mul(unit(cross(poleOf(P.def), r)), Math.sqrt(P.def.mu / len(r)));
}

/** Where she is against the ring: radius in the plane, height over it, speed against the medium, how far she bobs. */
export function ringState(P: Body, r: Vec3, v: Vec3): { rho: number; height: number; rel: number; relFlat: number; vz: number; bob: number } {
  const z = poleOf(P.def);
  const h = dot(r, z);
  const rho = Math.sqrt(Math.max(0, dot(r, r) - h * h));
  const relV = sub(v, ringFlow(P, r));
  const vz = dot(relV, z);
  const n = Math.sqrt(P.def.mu / (rho * rho * rho));
  return { rho, height: h, rel: len(relV), relFlat: Math.sqrt(Math.max(0, dot(relV, relV) - vz * vz)), vz, bob: Math.hypot(h, vz / n) };
}

// ---------- what to do next ----------

export type RingAction =
  | { kind: 'burn'; node: ManeuverNode; label: string }
  | { kind: 'wait'; until: number; label: string }
  | { kind: 'done'; message: string }
  | { kind: 'fail'; message: string };

/** A route weighed for the choice: its delta-v, m/s, and days to the rings. */
export interface RingRoute { kind: 'H' | 'D' | 'E'; dv: number; days: number }

type Route =
  | { kind: 'H'; phi: number; Rc: number; Rhi: number }
  | { kind: 'D'; phi: number; Rx: number }
  | { kind: 'E'; Rhi: number };

/** Per-planet figures for one trip. */
export class RingCourse {
  readonly P: Body;
  readonly mu: number;
  readonly z: Vec3;
  /** The ring plane's axes: x the equator's node on the ecliptic, y = z x x. */
  readonly ex: Vec3;
  readonly ey: Vec3;
  readonly inner: number;
  readonly outer: number;
  /** Radius asked, m. */
  readonly rT: number;
  /** Where the far burns aim the pass, m: outside the rings and the air. */
  readonly Rc: number;
  /** Where the fall is aimed out of the plane, m. */
  readonly Raim: number;
  /** Low point's height over the plane, m. */
  readonly H: number;
  route: Route | null = null;
  /** The routes weighed (the first time one was chosen), and the plain way's cost for comparison. */
  routes: RingRoute[] = [];
  naive = 0;
  accel: number;

  constructor(P: Body, rT: number, accel: number) {
    if (!P.def.rings) throw new Error(`${P.def.name} has no rings`);
    this.P = P;
    this.mu = P.def.mu;
    this.accel = accel;
    this.z = poleOf(P.def);
    const D = Math.PI / 180, nd = (P.def.node ?? 0) * D;
    this.ex = vec3(Math.cos(nd), Math.sin(nd), 0);
    this.ey = cross(this.z, this.ex);
    this.inner = P.def.rings.inner;
    this.outer = P.def.rings.outer;
    const floor = Math.max(P.def.radius * 1.02, airSafeRadius(P.def));
    if (!(rT >= floor)) throw new Error(`${Math.round(rT / 1e3).toLocaleString('en')} km is inside ${P.def.name} or its air`);
    if (!(rT <= this.outer * 1.5)) throw new Error(`${Math.round(rT / 1e3).toLocaleString('en')} km is well outside the rings`);
    this.rT = rT;
    this.Rc = Math.max(1.15 * this.outer, floor);
    this.Raim = Math.max(1.6 * this.outer, 2 * rT);
    // Low enough that she sinks to the plane at under 1 m/s (n H) once matched.
    const n = Math.sqrt(this.mu / rT ** 3);
    this.H = Math.min(RING_ARRIVE_H, 0.8 / n);
  }

  private height = (r: Vec3) => dot(r, this.z);
  private inPlane = (phi: number) => add(mul(this.ex, Math.cos(phi)), mul(this.ey, Math.sin(phi)));
  /** Angle of her orbit to the ring plane, rad (over 90 deg: retrograde). */
  tilt = (r: Vec3, v: Vec3) => Math.acos(Math.max(-1, Math.min(1, dot(unit(cross(r, v)), this.z))));

  /** The next thing to do, from her orbit about the planet at time t. */
  decide(el: Elements, t: number): RingAction {
    const P = this.P, mu = this.mu;
    const { r, v } = stateOf(mu, el, t);
    const rs = ringState(P, r, v);
    const vc = Math.sqrt(mu / len(r));
    // ---- in the ring: matched, bobbing down to rest ----
    const near = Math.abs(rs.rho - this.rT) < Math.max(50e3, 0.01 * this.rT) && rs.relFlat < 0.02 * vc && el.e < 0.02;
    if (near) {
      if (rs.relFlat <= RING_MATCHED && rs.bob <= RING_DONE_H && Math.abs(rs.vz) <= RING_MATCHED) {
        return { kind: 'done', message: `In the rings of ${P.def.name} at ${fmtKm(rs.rho)}, ${Math.round(rs.bob)} m from the plane at most, moving with the ice` };
      }
      if (rs.relFlat > RING_MATCHED) {
        // Trim: round and horizontal where she will be in a minute.
        const tb = t + SETTLE;
        return { kind: 'burn', node: this.roundOff(el, tb), label: 'trim' };
      }
      // Moving with the ring: stop the sinking RING_FINAL_H over the plane.
      const tz = this.nextHeight(el, t, RING_FINAL_H);
      if (tz === null) return { kind: 'burn', node: this.roundOff(el, t + SETTLE), label: 'settle' };
      return { kind: 'burn', node: this.roundOff(el, tz), label: 'settle in the plane' };
    }
    // ---- falling to the rings: aimed, then rounded off at the low point ----
    const inc = this.tilt(r, v);
    const rp = periapsis(el);
    const tp = periapsisTime(el, mu, t);
    const inbound = dot(r, v) < 0;
    const falling = inc < 3 * Math.PI / 180 && Math.abs(rp / this.rT - 1) < 0.3 && (inbound || el.e >= 1 ? tp > t : true);
    if (falling && len(r) > 1.1 * this.outer) {
      if (this.aimed(el, t)) {
        const node = this.circularise(el, t, tp);
        return node ? { kind: 'burn', node, label: 'round off at the rings' } : { kind: 'fail', message: 'Could not plan the burn into the rings' };
      }
      // Aimed 120 deg before the low point (a tilt there puts the low point well out of the plane), and
      // in any case before she is within 112% of the rings' outer edge.
      const tAim = this.aimTime(el, t);
      if (tAim > t + LEAD) return { kind: 'wait', until: tAim - LEAD + SETTLE, label: 'falling towards the rings' };
      const ta = t + SETTLE;
      const aim = this.aim(el, ta);
      if (aim) return { kind: 'burn', node: aim, label: 'aim the fall clear of the rings' };
      return { kind: 'fail', message: `Could not aim the fall to ${fmtKm(this.rT)} clear of the rings` };
    }
    if (falling && !(len(r) > 1.1 * this.outer)) return { kind: 'fail', message: 'Too near the rings to aim the fall: choose the ring orbit again from farther out' };
    // ---- a long ellipse with its high point in the ring plane: into the plane there ----
    if (el.e < 1) {
      const ra = apoapsis(el);
      const tA = timeAtMeanAnomaly(el, mu, Math.PI, t);
      const A = stateOf(mu, el, tA);
      if (ra > 2 * this.Raim && Math.abs(this.height(A.r)) < 0.03 * ra && ra < 0.9 * P.soi) {
        const want = mul(unit(cross(this.z, A.r)), apsisSpeed(mu, ra, this.rT));
        return { kind: 'burn', node: nodeFromDeltaV(A.r, A.v, sub(want, A.v), tA), label: 'into the ring plane, far out' };
      }
      return this.fromOrbit(el, t);
    }
    return this.fromApproach(el, t);
  }

  /** When to aim the fall: 120 deg before the low point, but before she is within 112% of the rings' outer edge. */
  private aimTime(el: Elements, t: number): number {
    let tAim = timeAtTrue(el, this.mu, -AIM_ANGLE, t) ?? t;
    const tLim = timeAtRadius(el, this.mu, 1.12 * this.outer, t, true);
    if (tLim !== null) tAim = Math.min(tAim, tLim - LEAD);
    return Math.max(tAim, t + SETTLE);
  }

  /** Round and horizontal at time tb: the velocity change, as a node. */
  private roundOff(el: Elements, tb: number): ManeuverNode {
    const s = stateOf(this.mu, el, tb);
    return nodeFromDeltaV(s.r, s.v, sub(roundAt(this.P, s.r), s.v), tb);
  }

  /** Next time after t at which she comes down to height h over the plane (|z| falling through h), or null. */
  private nextHeight(el: Elements, t: number, h: number): number | null {
    const T = period(el.a, this.mu), N = 720;
    const zAt = (tt: number) => Math.abs(this.height(stateOf(this.mu, el, tt).r));
    let prev = zAt(t), tPrev = t;
    if (prev <= h) {
      // Inside already: wait till she is out and coming back.
      for (let i = 1; i <= N && prev <= h; i++) { tPrev = t + (T * i) / N; prev = zAt(tPrev); }
    }
    for (let i = 1; i <= 2 * N; i++) {
      const tt = tPrev + (T * i) / N;
      const zz = zAt(tt);
      if (zz <= h) {
        let lo = tt - T / N, hi = tt;
        for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (zAt(m) <= h) hi = m; else lo = m; }
        return lo;
      }
    }
    return null;
  }

  /** The fall as it stands: its low point at the radius asked, RING_ARRIVE_H-ish over the plane, clear of the rings on the way. */
  private aimed(el: Elements, t: number): boolean {
    const tp = periapsisTime(el, this.mu, t);
    if (!(tp > t)) return false;
    const P = stateOf(this.mu, el, tp);
    const zp = Math.abs(this.height(P.r));
    return Math.abs(periapsis(el) - this.rT) < Math.max(1e3, 2e-5 * this.rT) && zp > 0.5 * this.H && zp < 4.5 * this.H && this.clear(el, t, tp);
  }

  /** Clear of the rings from t to the low point: at least RING_CLEAR over (or under) the plane wherever over the ring zone. */
  clear(el: Elements, t: number, tp: number): boolean {
    const tIn = timeAtRadius(el, this.mu, this.outer, t, true);
    const t0 = tIn !== null && tIn < tp ? Math.max(t, tIn) : t;
    const N = 400;
    for (let i = 0; i <= N; i++) {
      const tt = t0 + ((tp - t0) * i) / N;
      const s = stateOf(this.mu, el, tt);
      const h = this.height(s.r);
      const rho = Math.sqrt(Math.max(0, dot(s.r, s.r) - h * h));
      if (rho >= this.inner && rho <= this.outer && Math.abs(h) < RING_CLEAR) return false;
    }
    return true;
  }

  /**
   * The aiming burn at ta: along her horizontal prograde and along the pole,
   * by Newton's method, so that the low point is at the radius asked and
   * H over the plane; higher (2 H, 4 H) if the path would pass too near the
   * rings on the way.
   */
  private aim(el: Elements, ta: number): ManeuverNode | null {
    const mu = this.mu;
    const s = stateOf(mu, el, ta);
    const th = unit(cross(this.z, s.r));
    let best: { dv: Vec3; m: number } | null = null;
    // Over the plane or under it, whichever is cheaper from the path she is on; higher if need be.
    for (const k of [1, -1, 2, -2, 4, -4]) {
      if (best && Math.abs(k) > 1) break;
      const H = this.H * k;
      const f = (a: number, b: number) => {
        const v = add(s.v, add(mul(th, a), mul(this.z, b)));
        const e2 = elementsFromState(s.r, v, mu, ta);
        const tp = periapsisTime(e2, mu, ta);
        if (!(tp > ta)) return null;
        const p = stateOf(mu, e2, tp);
        return { e: [periapsis(e2) - this.rT, this.height(p.r) - H], el: e2, tp };
      };
      let x = [0, 0], cur = f(0, 0);
      for (let it = 0; it < 30 && cur; it++) {
        if (Math.abs(cur.e[0]) < 50 && Math.abs(cur.e[1]) < 5) break;
        const h = [1e-3, 1e-3];
        const fa = f(x[0] + h[0], x[1]), fb = f(x[0], x[1] + h[1]);
        if (!fa || !fb) return null;
        const J = [[(fa.e[0] - cur.e[0]) / h[0], (fb.e[0] - cur.e[0]) / h[1]], [(fa.e[1] - cur.e[1]) / h[0], (fb.e[1] - cur.e[1]) / h[1]]];
        const det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
        if (!(Math.abs(det) > 0)) return null;
        let da = (-cur.e[0] * J[1][1] + cur.e[1] * J[0][1]) / det, db = (-cur.e[1] * J[0][0] + cur.e[0] * J[1][0]) / det;
        const cap = 200;
        const m = Math.hypot(da, db);
        if (m > cap) { da *= cap / m; db *= cap / m; }
        let next = null;
        for (let q = 0, sc = 1; q < 12 && !next; q++, sc /= 2) {
          const c = f(x[0] + sc * da, x[1] + sc * db);
          if (c && Math.hypot(c.e[0], c.e[1] * 10) < Math.hypot(cur.e[0], cur.e[1] * 10)) next = { x: [x[0] + sc * da, x[1] + sc * db], c };
        }
        if (!next) break;
        x = next.x;
        cur = next.c;
      }
      if (!cur || Math.abs(cur.e[0]) > 500 || Math.abs(cur.e[1]) > 0.25 * Math.abs(H)) continue;
      if (!this.clear(cur.el, ta, cur.tp)) continue;
      const dv = add(mul(th, x[0]), mul(this.z, x[1])), m = len(dv);
      if (!best || m < best.m) best = { dv, m };
    }
    return best ? nodeFromDeltaV(s.r, s.v, best.dv, ta) : null;
  }

  /**
   * The burn into the ring orbit, centred near the low point: Newton's method
   * on the finite burn as flown (prograde and radial parts and its time), so
   * the orbit it leaves is round, of radius rT.
   */
  private circularise(el: Elements, t: number, tp: number): ManeuverNode | null {
    const mu = this.mu, P = this.P;
    const s = stateOf(mu, el, tp);
    const n0 = nodeFromDeltaV(s.r, s.v, sub(roundAt(P, s.r), s.v), tp);
    const ex = this.ex, ey = this.ey;
    const res = (x: number[]) => {
      const node: ManeuverNode = { t: tp + x[2], prograde: n0.prograde + x[0], radial: n0.radial + x[1], normal: n0.normal };
      if (ignitionTime(node, this.accel) < t) return null;
      const b = simulateBurn(P, el, node, this.accel, t);
      if (b.parent !== P) return null;
      const f = stateOf(mu, b.el, b.tEnd);
      const ev = mul(sub(mul(f.r, dot(f.v, f.v) - mu / len(f.r)), mul(f.v, dot(f.r, f.v))), 1 / mu);
      return { node, e: [dot(ev, ex), dot(ev, ey), (b.el.a - this.rT) / this.rT] };
    };
    let x = [0, 0, 0], cur = res(x);
    if (!cur) return n0;
    const norm = (e: number[]) => Math.hypot(e[0], e[1], e[2]);
    for (let it = 0; it < 15 && norm(cur.e) > 1e-7; it++) {
      const steps = [0.05, 0.05, 0.5];
      const J: number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let j = 0; j < 3; j++) {
        const q = [...x];
        q[j] += steps[j];
        const c = res(q);
        if (!c) return cur.node;
        for (let i = 0; i < 3; i++) J[i][j] = (c.e[i] - cur.e[i]) / steps[j];
      }
      const d = solve3x3(J, cur.e.map((e) => -e));
      if (!d) break;
      let next = null;
      for (let q = 0, sc = 1; q < 12 && !next; q++, sc /= 2) {
        const xt = x.map((xi, i) => xi + sc * d[i]);
        const c = res(xt);
        if (c && norm(c.e) < norm(cur.e)) next = { x: xt, c };
      }
      if (!next) break;
      x = next.x;
      cur = next.c;
    }
    return cur.node;
  }

  // ---------- from an orbit round the planet (route E) ----------

  private fromOrbit(el: Elements, t: number): RingAction {
    const mu = this.mu;
    // The two crossings of the ring plane, by sampling the orbit; the farther is where she climbs.
    const T = period(el.a, mu), N = 720;
    const hAt = (tt: number) => this.height(stateOf(mu, el, tt).r);
    const t0 = t + SETTLE;
    let best: { t: number; r: number } | null = null;
    let tPrev = t0, hPrev = hAt(t0);
    for (let i = 1; i <= N; i++) {
      const tt = t0 + (T * i) / N, h = hAt(tt);
      if ((h > 0) !== (hPrev > 0)) {
        let lo = tPrev, hi = tt;
        for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if ((hAt(m) > 0) === (hPrev > 0)) lo = m; else hi = m; }
        const rr = len(stateOf(mu, el, hi).r);
        if (!best || rr > best.r) best = { t: hi, r: rr };
      }
      tPrev = tt;
      hPrev = h;
    }
    if (!best) {
      // In the plane already (or nearly): she climbs from where she is, a little out of it first if over the rings.
      const s = stateOf(mu, el, t0);
      const rs = ringState(this.P, s.r, s.v);
      if (rs.rho > this.inner && rs.rho < this.outer * 1.1) {
        if (rs.bob < 0.5 * RING_ARRIVE_H) {
          const n = Math.sqrt(mu / rs.rho ** 3);
          const up = mul(this.z, RING_ARRIVE_H * n - rs.vz);
          return { kind: 'burn', node: nodeFromDeltaV(s.r, s.v, up, t0), label: 'rise out of the ring plane' };
        }
      }
      best = { t: t0, r: len(s.r) };
      // At her highest over the plane.
      const tz = this.topTime(el, t0);
      if (tz !== null) best = { t: tz, r: len(stateOf(mu, el, tz).r) };
    } else if (best.r < this.outer * 1.1 && best.r > this.inner * 0.98) {
      return { kind: 'fail', message: `Her orbit crosses the rings of ${this.P.def.name} at ${fmtKm(best.r)}: climb clear of them first` };
    }
    if (!this.route) this.route = this.chooseE(el, t, best.t);
    const Rhi = (this.route as { Rhi: number }).Rhi ?? this.defaultRhi();
    const s = stateOf(mu, el, best.t);
    if (Rhi === 0) {
      // Straight into the ring plane here, falling to the radius asked.
      const want = mul(unit(cross(this.z, s.r)), apsisSpeed(mu, len(s.r), this.rT));
      return { kind: 'burn', node: nodeFromDeltaV(s.r, s.v, sub(want, s.v), best.t), label: 'into the ring plane' };
    }
    const hz = unit(cross(s.r, s.v));
    const want = mul(unit(cross(hz, s.r)), apsisSpeed(mu, len(s.r), Math.max(Rhi, len(s.r))));
    return { kind: 'burn', node: nodeFromDeltaV(s.r, s.v, sub(want, s.v), best.t), label: 'climb to a long ellipse' };
  }

  /** Her next highest point over (or under) the plane: where the vertical speed changes sign. */
  private topTime(el: Elements, t0: number): number | null {
    const T = period(el.a, this.mu), N = 360;
    const vzAt = (tt: number) => dot(stateOf(this.mu, el, tt).v, this.z);
    let a = t0, va = vzAt(a);
    for (let i = 1; i <= N; i++) {
      const b = t0 + (T * i) / N, vb = vzAt(b);
      if ((va > 0) !== (vb > 0)) {
        let lo = a, hi = b;
        for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if ((vzAt(m) > 0) === (va > 0)) lo = m; else hi = m; }
        return hi;
      }
      a = b; va = vb;
    }
    return null;
  }

  private defaultRhi = () => Math.min(0.08 * this.P.soi, 400 * this.outer);

  /** Route E's high point, from the climb at time tN: the cheapest by delta-v and time. */
  private chooseE(el: Elements, t: number, tN: number): Route {
    const mu = this.mu;
    const s = stateOf(mu, el, tN);
    const rN = len(s.r);
    const hz = unit(cross(s.r, s.v));
    let best: { Rhi: number; cost: number; dv: number; time: number } | null = null;
    for (const k of [0.01, 0.02, 0.04, 0.08, 0.16, 0.3]) {
      const Rhi = k * this.P.soi;
      if (!(Rhi > 2 * this.Raim) || !(Rhi > rN)) continue;
      const dv1 = len(sub(mul(unit(cross(hz, s.r)), apsisSpeed(mu, rN, Rhi)), s.v));
      const A = mul(unit(s.r), -Rhi);
      const vA = mul(unit(cross(hz, s.r)), -apsisSpeed(mu, Rhi, rN));
      const dv2 = len(sub(mul(unit(cross(this.z, A)), apsisSpeed(mu, Rhi, this.rT)), vA));
      const dv3 = apsisSpeed(mu, this.rT, Rhi) - Math.sqrt(mu / this.rT);
      const time = tN - t + period((rN + Rhi) / 2, mu) / 2 + period((this.rT + Rhi) / 2, mu) / 2;
      const dv = dv1 + dv2 + dv3, cost = dv + TIME_COST * time;
      if (!best || cost < best.cost) best = { Rhi, cost, dv, time };
    }
    // Or straight into the plane at the crossing, falling from there (no long ellipse): Rhi 0.
    const vE0 = mul(unit(cross(this.z, s.r)), apsisSpeed(mu, rN, this.rT));
    const e0 = elementsFromState(s.r, vE0, mu, tN);
    // (Only if that fall can be aimed clear of the rings: from just outside them it may not.)
    if (rN > 1.12 * this.outer && rN > this.rT && this.aim(e0, this.aimTime(e0, tN))) {
      const dv1 = len(sub(vE0, s.v));
      const dv3 = apsisSpeed(mu, this.rT, rN) - Math.sqrt(mu / this.rT);
      const time = tN - t + period((rN + this.rT) / 2, mu) / 2;
      const dv = dv1 + dv3, cost = dv + TIME_COST * time;
      if (!best || cost < best.cost) best = { Rhi: 0, cost, dv, time };
    }
    const Rhi = best?.Rhi ?? this.defaultRhi();
    if (best) this.routes = [{ kind: 'E', dv: best.dv, days: best.time / DAY }];
    // The plain way, for comparison: change plane where she is, then down by a Hohmann transfer (through the rings).
    const vN = len(s.v), inc = this.tilt(s.r, s.v);
    this.naive = 2 * vN * Math.sin(inc / 2) + hohmann(mu, rN, this.rT);
    return { kind: 'E', Rhi };
  }

  // ---------- on the way in from another planet (routes H and D) ----------

  private fromApproach(el: Elements, t: number): RingAction {
    const mu = this.mu;
    const tb = t + LEAD;
    const s = stateOf(mu, el, tb);
    const r0 = len(s.r);
    const tp = periapsisTime(el, mu, t);
    if (!this.route) {
      if (!(tp > tb)) return { kind: 'fail', message: `Already past the closest point to ${this.P.def.name}` };
      this.route = this.chooseApproach(el, t, tb);
      if (!this.route) return { kind: 'fail', message: `No way into the ring plane found from this approach` };
    }
    const route = this.route;
    if (route.kind === 'E') return this.fromOrbit(el, t);
    if (route.kind === 'H') {
      const rp = periapsis(el);
      const P = tp > t ? stateOf(mu, el, tp) : null;
      // Pass aimed: captured at the low point into the long ellipse.
      if (P && Math.abs(rp / route.Rc - 1) < 0.03 && Math.abs(this.height(P.r)) < 0.005 * rp) {
        const want = mul(unit(P.v), apsisSpeed(mu, rp, route.Rhi));
        return { kind: 'burn', node: nodeFromDeltaV(P.r, P.v, sub(want, P.v), tp), label: 'capture into a long ellipse' };
      }
      if (r0 > 20 * route.Rc && tp > tb) {
        const x = this.retargetH(s, tb, tp, route.phi, route.Rc);
        if (x) return { kind: 'burn', node: nodeFromDeltaV(s.r, s.v, x.dv1, tb), label: 'aim the pass into the ring plane' };
      }
      // Too near to aim again: captured where she passes if that is clear of the rings, and on from the orbit.
      if (P && rp > 1.1 * this.outer) {
        const want = mul(unit(P.v), apsisSpeed(mu, rp, route.Rhi));
        this.route = { kind: 'E', Rhi: route.Rhi };
        return { kind: 'burn', node: nodeFromDeltaV(P.r, P.v, sub(want, P.v), tp), label: 'capture into a long ellipse' };
      }
      return { kind: 'fail', message: `The pass of ${this.P.def.name} goes through its rings: could not aim it` };
    }
    // D: across the plane far out, then into it.
    const cross0 = this.planeCrossing(el, t, route.Rx * 0.5);
    if (cross0 !== null) {
      const c = stateOf(mu, el, cross0);
      const vNew = this.intoPlane(c.r, c.v);
      if (vNew) return { kind: 'burn', node: nodeFromDeltaV(c.r, c.v, sub(vNew, c.v), cross0), label: 'turn into the ring plane' };
    }
    if (r0 > 2 * route.Rx) {
      const tx = timeAtRadius(el, mu, route.Rx, tb, true);
      const x = tx !== null ? this.retargetD(s, tb, tx, route.phi, route.Rx) : null;
      if (x) return { kind: 'burn', node: nodeFromDeltaV(s.r, s.v, x.dv1, tb), label: 'aim across the ring plane far out' };
    }
    return { kind: 'fail', message: 'Could not aim her across the ring plane' };
  }

  /** The next crossing of the ring plane while falling in, at least rMin out, before the low point; or null. */
  private planeCrossing(el: Elements, t: number, rMin: number): number | null {
    const mu = this.mu, tp = periapsisTime(el, mu, t);
    if (!(tp > t)) return null;
    const N = 600;
    const hAt = (tt: number) => this.height(stateOf(mu, el, tt).r);
    let a = t + SETTLE, ha = hAt(a);
    for (let i = 1; i <= N; i++) {
      const b = t + SETTLE + ((tp - t - SETTLE) * i) / N, hb = hAt(b);
      if ((ha > 0) !== (hb > 0) || Math.abs(hb) < 1) {
        let lo = a, hi = b;
        for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if ((hAt(m) > 0) === (ha > 0)) lo = m; else hi = m; }
        return len(stateOf(mu, el, hi).r) >= rMin ? hi : null;
      }
      a = b; ha = hb;
    }
    return null;
  }

  /** At a point in the plane: the velocity of the same speed, in the plane, prograde, whose low point is rT. */
  private intoPlane(r: Vec3, v: Vec3): Vec3 | null {
    const mu = this.mu, R = len(r), V = len(v);
    const vp2 = V * V - (2 * mu) / R + (2 * mu) / this.rT;
    if (!(vp2 > 0)) return null;
    const vt = (this.rT * Math.sqrt(vp2)) / R;
    if (!(vt < V)) return null;
    const rh = unit(sub(r, mul(this.z, this.height(r))));
    return add(mul(rh, -Math.sqrt(V * V - vt * vt)), mul(unit(cross(this.z, rh)), vt));
  }

  /** Lambert from s at tb to P* = Rc (cos phi, sin phi) in the plane, arriving at its low point: the burn and what follows. */
  private retargetH(s: { r: Vec3; v: Vec3 }, tb: number, tp: number, phi: number, Rc: number) {
    const mu = this.mu, X = mul(this.inPlane(phi), Rc), h0 = cross(s.r, s.v);
    if (dot(cross(s.r, X), h0) < 0) return null; // only the short way round, in her own sense
    const at = (tof: number) => {
      if (!(tof > 3600)) return null;
      const L = lambert(s.r, X, tof, mu, h0);
      return L ? { L, radial: dot(L.v2, unit(X)) } : null;
    };
    // The time of flight at which X is the low point (no radial speed there): secant from the present pass's time.
    let t1 = tp - tb, t2 = t1 * 1.02;
    let a = at(t1), b = at(t2);
    for (let k = 0; k < 40 && a && b && Math.abs(b.radial) > 1e-3; k++) {
      const tn = t2 - (b.radial * (t2 - t1)) / (b.radial - a.radial);
      if (!(tn > 3600) || !isFinite(tn)) return null;
      t1 = t2; a = b; t2 = tn; b = at(t2);
    }
    if (!b || Math.abs(b.radial) > 1) return null;
    return { dv1: sub(b.L.v1, s.v), v2: b.L.v2, tof: t2 };
  }

  /** Lambert from s at tb to N* = Rx (cos phi, sin phi) in the plane: the burn and her velocity there. */
  private retargetD(s: { r: Vec3; v: Vec3 }, tb: number, tx: number, phi: number, Rx: number) {
    const mu = this.mu, X = mul(this.inPlane(phi), Rx), h0 = cross(s.r, s.v);
    if (dot(cross(s.r, X), h0) < 0) return null;
    const L = lambert(s.r, X, tx - tb, mu, h0);
    return L ? { dv1: sub(L.v1, s.v), v2: L.v2, tof: tx - tb } : null;
  }

  /** Weighs routes H and D from the approach, keeps the cheaper. */
  private chooseApproach(el: Elements, t: number, tb: number): Route | null {
    const mu = this.mu, s = stateOf(mu, el, tb), tp = periapsisTime(el, mu, t);
    const vinf = Math.sqrt(Math.max(0, dot(s.v, s.v) - (2 * mu) / len(s.r)));
    const routes: (RingRoute & { route: Route; cost: number })[] = [];
    // H: each place round the ring plane for the low point, each high point.
    let bestH: (RingRoute & { route: Route; cost: number }) | null = null;
    for (let i = 0; i < 72; i++) {
      const phi = (2 * Math.PI * i) / 72;
      const x = this.retargetH(s, tb, tp, phi, this.Rc);
      if (!x) continue;
      const X = mul(this.inPlane(phi), this.Rc);
      const vh = unit(sub(x.v2, mul(unit(X), dot(x.v2, unit(X)))));
      for (const k of [0.01, 0.02, 0.04, 0.08, 0.16, 0.3]) {
        const Rhi = k * this.P.soi;
        if (!(Rhi > 2 * this.Raim)) continue;
        const dv2 = len(sub(mul(vh, apsisSpeed(mu, this.Rc, Rhi)), x.v2));
        const A = mul(X, -Rhi / this.Rc);
        const vA = mul(vh, -apsisSpeed(mu, Rhi, this.Rc));
        const dv3 = len(sub(mul(unit(cross(this.z, A)), apsisSpeed(mu, Rhi, this.rT)), vA));
        const dv4 = apsisSpeed(mu, this.rT, Rhi) - Math.sqrt(mu / this.rT);
        const dv = len(x.dv1) + dv2 + dv3 + dv4;
        const time = x.tof + period((this.Rc + Rhi) / 2, mu) / 2 + period((this.rT + Rhi) / 2, mu) / 2 + (tb - t);
        const cost = dv + TIME_COST * time;
        if (!bestH || cost < bestH.cost) bestH = { kind: 'H', dv, days: time / DAY, cost, route: { kind: 'H', phi, Rc: this.Rc, Rhi } };
      }
    }
    if (bestH) routes.push(bestH);
    // D: each place round the plane to cross it, a few distances out.
    let bestD: (RingRoute & { route: Route; cost: number }) | null = null;
    const r0 = len(s.r);
    for (const f of [0.4, 0.2, 0.1, 0.05]) {
      const Rx = f * r0;
      if (!(Rx > 3 * this.Raim)) continue;
      const tx0 = timeAtRadius(el, mu, Rx, tb, true);
      if (tx0 === null) continue;
      for (let i = 0; i < 72; i++) {
        const phi = (2 * Math.PI * i) / 72;
        for (const g of [0.9, 1, 1.1]) {
          const tx = tb + (tx0 - tb) * g;
          const x = this.retargetD(s, tb, tx, phi, Rx);
          if (!x) continue;
          const X = mul(this.inPlane(phi), Rx);
          const vNew = this.intoPlane(X, x.v2);
          if (!vNew) continue;
          const V = len(x.v2);
          const dv4 = Math.sqrt(V * V - (2 * mu) / Rx + (2 * mu) / this.rT) - Math.sqrt(mu / this.rT);
          const dv = len(x.dv1) + len(sub(vNew, x.v2)) + dv4;
          const e2 = elementsFromState(X, vNew, mu, tx);
          const time = tx - t + (periapsisTime(e2, mu, tx) - tx);
          const cost = dv + TIME_COST * time;
          if (!bestD || cost < bestD.cost) bestD = { kind: 'D', dv, days: time / DAY, cost, route: { kind: 'D', phi, Rx } };
        }
      }
    }
    if (bestD) routes.push(bestD);
    this.routes = routes.map(({ kind, dv, days }) => ({ kind, dv, days }));
    // The plain way: captured round at the pass outside the rings in the plane she comes in on, plane changed there, down by Hohmann (through the rings).
    const Rn = Math.max(this.Rc, periapsis(el));
    const inc = this.tilt(s.r, s.v);
    const vcN = Math.sqrt(mu / Rn);
    this.naive = Math.sqrt(vinf * vinf + (2 * mu) / Rn) - vcN + 2 * vcN * Math.sin(Math.min(inc, Math.PI - inc) / 2) + hohmann(mu, Rn, this.rT);
    routes.sort((a, b) => a.cost - b.cost);
    return routes[0]?.route ?? null;
  }
}

/** How far before the low point the fall is aimed, rad. */
const AIM_ANGLE = (120 * Math.PI) / 180;

/** The next time after t0 at true anomaly f (rad, -pi..pi), or null (a hyperbola: past it, or beyond its asymptotes). */
export function timeAtTrue(el: Elements, mu: number, f: number, t0: number): number | null {
  const e = el.e;
  if (e < 1) {
    const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(f / 2));
    return timeAtMeanAnomaly(el, mu, E - e * Math.sin(E), t0);
  }
  if (Math.abs(f) >= Math.acos(-1 / e)) return null;
  const H = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(f / 2));
  const n = Math.sqrt(mu / -(el.a ** 3));
  const t = el.epoch + (e * Math.sinh(H) - H - el.M0) / n;
  return t > t0 ? t : null;
}

/** Two-burn Hohmann transfer between round orbits, m/s. */
function hohmann(mu: number, r1: number, r2: number): number {
  return Math.abs(apsisSpeed(mu, r1, r2) - Math.sqrt(mu / r1)) + Math.abs(Math.sqrt(mu / r2) - apsisSpeed(mu, r2, r1));
}

function solve3x3(A: number[][], b: number[]): number[] | null {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (!(Math.abs(M[p][c]) > 1e-300)) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

const fmtKm = (m: number) => `${Math.round(m / 1e3).toLocaleString('en')} km`;

// ------------------------------------------------------------------ flying it

/** One burn flown, for the record. */
export interface RingBurn { t: number; label: string; dv: number }

/**
 * Flies her there: outside the planet's sphere by the ordinary autopilot
 * (planLeg, its capture burn left off: the pass is aimed afresh inside), then
 * by RingCourse. flyTo(t) as the other autopilots: true once done or failed.
 */
export class RingPilot {
  readonly course: RingCourse;
  status = 'Plotting…';
  done = false;
  failed = '';
  burns: RingBurn[] = [];
  /** Delta-v flown, m/s. */
  dv = 0;
  private next: number;
  private mode: PlanMode;
  private legs = 0;

  constructor(readonly ship: Ship, readonly P: Body, rT: number, mode: PlanMode = 'now') {
    this.course = new RingCourse(P, rT, ship.accelNow);
    this.mode = mode;
    this.next = ship.t;
  }

  /** Stop: the burns planned are dropped. */
  cancel(): void {
    if (this.ship.nodes.length && !this.ship.burn) {
      this.ship.nodes = [];
      this.ship.armed = false;
    }
  }

  flyTo(t: number): boolean {
    const ship = this.ship;
    for (let guard = 0; guard < 5000 && !this.done && !this.failed && !ship.crashed; guard++) {
      if (ship.burn || ship.nodes.length) {
        // The burns in hand: flown to SETTLE after the last one's end, where the next decision is taken.
        const last = ship.nodes[ship.nodes.length - 1];
        if (last) this.next = Math.max(this.next, ignitionTime(last, ship.accelNow) + nodeMagnitude(last) / ship.accelNow + SETTLE);
        if (ship.t >= t) return false;
        ship.advance(Math.min(t, Math.max(this.next, ship.t + 1)));
        if (ship.burn || ship.nodes.length) {
          if (ship.t >= t) return false;
          this.next = ship.t + SETTLE; // (still burning: a little later)
        }
        continue;
      }
      if (ship.t < this.next) {
        ship.advance(Math.min(t, this.next));
        if (ship.t < this.next) return false;
      }
      this.decide();
    }
    if (ship.crashed && !this.failed) this.failed = `Lost: ${ship.wreckedOn ?? 'crashed'}`;
    return this.done || !!this.failed;
  }

  private arm(nodes: ManeuverNode[], label: string): void {
    const ship = this.ship;
    ship.nodes = nodes;
    ship.armed = true;
    for (const n of nodes) {
      const m = nodeMagnitude(n);
      this.burns.push({ t: n.t, label, dv: m });
      this.dv += m;
    }
  }

  private decide(): void {
    const ship = this.ship, P = this.P;
    if (ship.parent !== P) {
      if (++this.legs > 24) { this.failed = `Gave up on ${P.def.name} after ${this.legs} legs`; return; }
      // Coasting into the planet's sphere already: wait for it.
      const ahead = predictFrom({ parent: ship.parent, el: ship.el, t: ship.t }, [], ship.accelNow, 6);
      const into = ahead.find((p) => p.parent === P);
      if (into && into.t0 > ship.t) {
        this.status = `Coasting to ${P.def.name}: there in ${(Math.max(0, into.t0 - ship.t) / DAY).toFixed(1)} days`;
        this.next = into.t0 + 1;
        return;
      }
      const leg = planLeg(ship, P, this.mode, { altitude: this.course.Rc - P.def.radius });
      if (this.mode === 'cheapest' && !leg.prelude) this.mode = 'now';
      if (leg.status !== 'planned') { this.failed = leg.message; return; }
      // The capture is left off: inside the sphere, the pass is aimed into the ring plane instead.
      const path = predictFrom({ parent: ship.parent, el: ship.el, t: ship.t }, leg.nodes, ship.accelNow);
      const entry = path.find((p) => p.parent === P);
      const keep = entry ? leg.nodes.filter((n, i) => i === 0 || ignitionTime(n, ship.accelNow) < entry.t0) : leg.nodes;
      this.status = leg.message;
      this.arm(keep, `to ${P.def.name}`);
      return;
    }
    this.course.accel = ship.accelNow;
    const a = this.course.decide(ship.el, ship.t);
    if (a.kind === 'done') { this.done = true; this.status = a.message; return; }
    if (a.kind === 'fail') { this.failed = a.message; this.status = a.message; return; }
    if (a.kind === 'wait') { this.next = Math.max(a.until, ship.t + 1); this.status = `Ring orbit: ${a.label}`; return; }
    if (!(nodeMagnitude(a.node) > 1e-4)) { this.next = ship.t + SETTLE; return; }
    if (a.node.t < ship.t) a.node.t = ship.t;
    this.status = `Ring orbit: ${a.label}, ${nodeMagnitude(a.node).toFixed(nodeMagnitude(a.node) < 10 ? 2 : 0)} m/s`;
    this.arm([a.node], a.label);
  }
}

// ------------------------------------------------------------------ the dry run

export interface RingPlan {
  ok: boolean;
  reason: string;
  /** Delta-v, m/s; days; share of full tanks used, and left. */
  dv: number;
  days: number;
  tanksUsed: number;
  tanksAfter: number;
  arrive: number;
  burns: RingBurn[];
  /** The routes weighed at the planet, which was taken, and the plain way's delta-v. */
  routes: RingRoute[];
  route: string;
  naive: number;
  /** Where she ends: radius in the plane, m; bobbing, m; against the ice, m/s. */
  rho: number;
  bob: number;
  rel: number;
  summary: string;
}

/** The whole trip flown on a stand-in (no time passes for her): delta-v, days, tanks; or why not. */
export function planRingOrbit(ship: Ship, P: Body, rT: number, mode: PlanMode = 'now', step = 86400): RingPlan {
  const base: RingPlan = { ok: false, reason: '', dv: 0, days: 0, tanksUsed: 0, tanksAfter: ship.propellant, arrive: ship.t, burns: [], routes: [], route: '', naive: 0, rho: 0, bob: 0, rel: 0, summary: '' };
  if (!hasRings(P)) return { ...base, reason: `${P.def.name} has no rings` };
  let pilot: RingPilot;
  const o = ship.flightOrbit();
  const p = new Ship(o.parent, o.el, ship.t);
  p.accel = ship.accel;
  p.fixedThrust = ship.fixedThrust;
  p.exhaustVelocity = ship.exhaustVelocity;
  p.dvCapacity = ship.dvCapacity;
  p.dvSpent = ship.dvSpent;
  try {
    pilot = new RingPilot(p, P, rT, mode);
  } catch (e) {
    return { ...base, reason: (e as Error).message };
  }
  const tMax = ship.t + 40 * 365.25 * DAY;
  while (!pilot.flyTo(Math.min(tMax, p.t + step)) && p.t < tMax);
  const c = pilot.course;
  const out: RingPlan = {
    ...base, dv: pilot.dv, burns: pilot.burns, arrive: p.t, days: (p.t - ship.t) / DAY, routes: c.routes, route: c.route?.kind ?? '', naive: c.naive,
  };
  if (!pilot.done) return { ...out, reason: pilot.failed || 'No way into the rings found' };
  if (pilot.dv > ship.dvLeft) return { ...out, reason: `Not enough propellant: ${(pilot.dv / 1000).toFixed(2)} km/s; the tanks hold ${(ship.dvLeft / 1000).toFixed(2)} km/s` };
  const rs = ringState(P, p.r, p.v);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const used = ship.propellant - p.propellant;
  const routeName = { H: 'plane changed far out', D: 'aimed into the plane on the way in', E: 'plane changed far out' }[c.route?.kind ?? 'E'];
  return {
    ...out, ok: true, tanksUsed: used, tanksAfter: p.propellant, rho: rs.rho, bob: rs.bob, rel: rs.rel,
    summary: `Ring orbit at ${fmtKm(rT)}: ${out.days < 2 ? `${(out.days * 24).toFixed(0)} hours` : `${Math.round(out.days)} days`}, ` +
      `${(pilot.dv / 1000).toFixed(2)} km/s in ${pilot.burns.length} burns (${routeName}), ${pct(used)} of the tanks (${pct(p.propellant)} left)`,
  };
}
