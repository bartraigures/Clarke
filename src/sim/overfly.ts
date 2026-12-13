// Lining an orbit up over a point on the ground (owner, 2026-12-13: "a way of
// adjusting the orbit to overfly a point on the surface like a base ... so I
// can line up the Barque before releasing the Lighter, to save the Lighter's
// fuel"). Generic: any body that turns (or is tidally locked), any site.
//
// The physics. The body turns under a fixed orbital plane, so a ground track
// passes over a point (lat, lon) only when the point lies in the plane at the
// moment she passes it. The plane wanted has inclination i >= |lat| over the
// body's equator (i = |lat|: she passes over at her highest latitude). With i
// fixed there are two families of planes through the point at any moment
// (passing it going north, or going south), and one free number: the time T
// of the pass. A plane change rotates her orbit about the line where the two
// planes cross (at a node), so her place along the orbit at T is her place on
// the orbit she is in now, rotated the same way: no phasing burn is needed.
// T is swept over the coming orbits (up to one turn of the body), each root
// of "she is over the point at T" is a plan, priced as its delta-v plus a
// charge for the wait (the autopilot's usual 1 m/s an hour), and the cheapest
// is flown as one plane-change burn at the next node. Where a dog-leg through
// a high orbit would change the plane for less, that is reported (not flown).
import { apoapsis, period, periapsis, stateAt, vec3, type Elements, type Vec3 } from './kepler';
import { nodeFromDeltaV, type ManeuverNode } from './ship';
import { bodyFrame, fixedDir, fromFixedAxes, spinRate } from './surface';
import type { Body } from './system';

const D = Math.PI / 180;
const TAU = 2 * Math.PI;
const DAY = 86400;

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const unit = (a: Vec3) => mul(a, 1 / (len(a) || 1));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** A point to pass over: a base, a floating station's deck, or a typed position (degrees). */
export interface OverflySite {
  name: string;
  lat: number;
  lon: number;
}

/** 'match': the inclination nearest the orbit's own that reaches the site's latitude. 'polar': 90 deg. */
export type OverflyIncl = 'match' | 'polar';
/**
 * Which pass: 'cheapest' (delta-v plus 1 m/s an hour of waiting, over the
 * whole look-ahead), 'soonest' (the least delta-v among the passes in the
 * first SOONEST window), or 'auto' (the cheapest if its pass comes within a
 * day, else the soonest, with the cheapest offered as the alternative).
 */
export type OverflyPick = 'auto' | 'cheapest' | 'soonest';
/** 'auto' takes the cheapest pass only when it comes within this, s. */
export const AUTO_WAIT = 86400;
/** The 'soonest' window: one turn of the body plus two orbits, but no more than a day (and never under two orbits), s. */
export const soonestWindow = (turn: number, P: number) => Math.max(2 * P, Math.min(turn + 2 * P, 86400));

export interface OverflyOptions {
  incl?: OverflyIncl;
  /** Which pass (default 'auto'). */
  pick?: OverflyPick;
  /** What an hour of waiting for the pass is worth against delta-v, m/s per hour (default 1, as the autopilot's legs). */
  timeCost?: number;
  /** Earliest burn, s after t (default 600: time to turn). */
  lead?: number;
  /** The drive's acceleration, m/s^2 (for the burn's length: the pass must come after it). */
  accel?: number;
  /**
   * Line up for a landing rather than the overflight itself, s: the plane holds
   * the site as it is this long before she passes over its direction (a
   * lander's descent starts braking short of the site and the site turns on
   * meanwhile: SurfacePilot.landingLead). 0: the overflight.
   */
  aimEarly?: number;
  /** Look this far ahead for passes, s (default: one turn of the body plus two orbits, within 2 hours and 30 days). */
  horizon?: number;
}

export interface OverflyPlan {
  ok: boolean;
  /** Why not (ok false). */
  reason?: string;
  /** The plane-change burn, or null when the orbit already passes over it (within tolerance). */
  node: ManeuverNode | null;
  /** Delta-v of the burn, m/s. */
  dv: number;
  /** Time of the burn's centre, s (NaN without a burn). */
  tBurn: number;
  /** Time she passes over the site, s. */
  tPass: number;
  /** Inclination of the new plane over the body's equator, deg. */
  incl: number;
  /** Angle the plane turns through, deg. */
  turn: number;
  /** The same plane change by a dog-leg through a high orbit, when that is cheaper: delta-v (m/s), apoapsis height (m), and the time it adds (s). */
  highOrbit?: { dv: number; apoapsis: number; time: number };
  /** Which rule chose it ('cheapest' or 'soonest'). */
  picked: 'cheapest' | 'soonest';
  /** The other rule's pass, when it differs: its delta-v (m/s) and pass time (s). */
  alt?: { pick: 'cheapest' | 'soonest'; dv: number; tPass: number };
}

/** The site's direction from the body's centre at time t, system axes. */
export function siteDir(body: Body, t: number, lat: number, lon: number): Vec3 {
  return fromFixedAxes(bodyFrame(body, t), fixedDir(clamp(lat, -89.99, 89.99), lon));
}

/** Rotate p about the unit axis k by angle a (Rodrigues). */
function rotateAbout(p: Vec3, k: Vec3, a: number): Vec3 {
  const c = Math.cos(a), s = Math.sin(a);
  return add(add(mul(p, c), mul(cross(k, p), s)), mul(k, dot(k, p) * (1 - c)));
}

/**
 * The plane of inclination i (rad, over the pole z) through the direction s:
 * its unit normal (the way of the orbit's angular momentum). `branch` +1 or -1
 * picks one of the two (passing the point going north or going south).
 */
export function planeThrough(z: Vec3, s: Vec3, i: number, branch: 1 | -1): Vec3 {
  const sinPhi = clamp(dot(s, z), -1, 1), cosPhi = Math.sqrt(Math.max(1e-12, 1 - sinPhi * sinPhi));
  const e = mul(sub(s, mul(z, sinPhi)), 1 / cosPhi);
  const q = cross(z, e);
  const c = clamp((-Math.cos(i) / Math.sin(i)) * (sinPhi / cosPhi), -1, 1);
  const b = branch * Math.acos(c);
  return unit(add(mul(z, Math.cos(i)), mul(add(mul(e, Math.cos(b)), mul(q, Math.sin(b))), Math.sin(i))));
}

/** The inclination (rad) the plan asks for, from the orbit's own (rad) and the site's latitude (deg). */
export function overflyInclination(iNow: number, lat: number, how: OverflyIncl = 'match'): number {
  const lo = Math.max(Math.abs(clamp(lat, -89.99, 89.99)) * D, 0.01 * D);
  if (how === 'polar') return 90 * D;
  return clamp(iNow, lo, Math.PI - lo);
}

/** How long the body takes to turn once, s (Infinity if it does not). */
function turnTime(body: Body, t: number): number {
  const w = Math.abs(spinRate(body, t));
  return w > 0 ? TAU / w : Infinity;
}

/** The default look-ahead for passes: one turn of the body plus two orbits, between 6 orbits (or 2 hours) and 30 days. */
function lookAhead(body: Body, el: Elements, t: number): number {
  const P = period(el.a, body.def.mu);
  return clamp(Math.min(turnTime(body, t), 30 * DAY) + 2 * P, Math.max(6 * P, 7200), 30 * DAY);
}

/** Plane change at a node: same radial and horizontal speed, the horizontal turned into the plane with normal h2. */
function turnedVelocity(r: Vec3, v: Vec3, h2: Vec3): Vec3 {
  const ru = unit(r), vr = dot(v, ru);
  const vh = Math.sqrt(Math.max(0, dot(v, v) - vr * vr));
  return add(mul(ru, vr), mul(unit(cross(h2, ru)), vh));
}

/** The next time from t0 the orbit crosses the plane with normal h2 (bisection on a scan), or null. */
function nextCrossing(el: Elements, mu: number, h2: Vec3, t0: number): number | null {
  const P = period(el.a, mu), r = vec3();
  const f = (t: number) => (stateAt(el, mu, t, r), dot(r, h2));
  let a = t0, fa = f(a), b = a;
  let found = false;
  for (let k = 1; k <= 400; k++) {
    b = t0 + (k / 360) * P;
    const fb = f(b);
    if (Math.sign(fb) !== Math.sign(fa)) { found = true; break; }
    a = b; fa = fb;
  }
  if (!found) return null;
  for (let k = 0; k < 60; k++) {
    const m = (a + b) / 2, fm = f(m);
    if (Math.sign(fm) === Math.sign(fa)) { a = m; fa = fm; } else b = m;
  }
  return (a + b) / 2;
}

/** Cheapest dog-leg plane change through a high orbit from a round orbit of radius r0 (turn rad), or null if the direct burn is cheaper. */
export function highOrbitTurn(mu: number, r0: number, rMax: number, turn: number): { dv: number; apoapsis: number; time: number } | null {
  const v0 = Math.sqrt(mu / r0), direct = 2 * v0 * Math.sin(turn / 2);
  let best: { dv: number; apoapsis: number; time: number } | null = null;
  for (let k = 1; k <= 60; k++) {
    const ra = r0 * Math.pow(rMax / r0, k / 60);
    if (!(ra > r0 * 1.01)) continue;
    const vp = Math.sqrt((2 * mu * ra) / (r0 * (r0 + ra))), va = Math.sqrt((2 * mu * r0) / (ra * (r0 + ra)));
    const dv = 2 * (vp - v0) + 2 * va * Math.sin(turn / 2);
    if (!best || dv < best.dv) best = { dv, apoapsis: ra, time: 2 * Math.PI * Math.sqrt(((r0 + ra) / 2) ** 3 / mu) };
  }
  return best && best.dv < 0.95 * direct ? best : null;
}

/**
 * Plan the plane change that makes her ground track pass over the site. She
 * is on `el` round `body` at time t (any bound orbit; the autopilot hands it
 * a round one at the height asked for).
 */
export function planOverfly(body: Body, el: Elements, t: number, site: OverflySite, opts: OverflyOptions = {}): OverflyPlan {
  const no = (reason: string): OverflyPlan => ({ ok: false, reason, node: null, dv: 0, tBurn: NaN, tPass: NaN, incl: 0, turn: 0, picked: 'cheapest' });
  const mu = body.def.mu;
  if (!(el.e < 1)) return no('Not in orbit');
  const P = period(el.a, mu);
  const r0 = vec3(), v0 = vec3();
  stateAt(el, mu, t, r0, v0);
  const h1 = unit(cross(r0, v0));
  const z = bodyFrame(body, t).z;
  const iNow = Math.acos(clamp(dot(h1, z), -1, 1));
  const i = overflyInclination(iNow, site.lat, opts.incl);
  const lead = opts.lead ?? 600, early = opts.aimEarly ?? 0;
  const timeCost = opts.timeCost ?? 1;
  const horizon = opts.horizon ?? lookAhead(body, el, t);
  const Trot = turnTime(body, t);
  const step = Math.max(Math.min(P, Trot) / 48, horizon / 40000);
  const p = vec3();
  /** Her direction at time T on the orbit she is in now. */
  const shipDir = (T: number) => (stateAt(el, mu, T, p), unit(p));
  /** For a pass at T: the plane, and the signed angle (rad, along her motion) from her (once turned into it) to the site. */
  const solve = (T: number, branch: 1 | -1) => {
    const s = siteDir(body, T - early, site.lat, site.lon);
    const h2 = planeThrough(z, s, i, branch);
    const k = cross(h1, h2), sk = len(k);
    const turn = Math.atan2(sk, dot(h1, h2));
    const d = shipDir(T);
    const w = sk > 1e-12 ? rotateAbout(d, mul(k, 1 / sk), turn) : d;
    return { h2, turn, g: Math.atan2(dot(cross(w, s), h2), dot(w, s)) };
  };
  type Cand = { T: number; h2: Vec3; turn: number; cost: number; dv: number; tn: number; node: ManeuverNode | null };
  const cands: Cand[] = [];
  const tEnd = t + horizon;
  for (const branch of [1, -1] as const) {
    let Ta = t + lead, ga = solve(Ta, branch).g;
    for (let Tb = Ta + step; Tb <= tEnd; Tb += step) {
      const gb = solve(Tb, branch).g;
      if (Math.sign(ga) !== Math.sign(gb) && Math.abs(ga) < Math.PI / 2 && Math.abs(gb) < Math.PI / 2) {
        // A pass: refined by bisection.
        let a = Ta, b = Tb, fa = ga;
        for (let k = 0; k < 50; k++) {
          const m = (a + b) / 2, fm = solve(m, branch).g;
          if (Math.sign(fm) === Math.sign(fa)) { a = m; fa = fm; } else b = m;
        }
        const T = (a + b) / 2;
        const c = solve(T, branch);
        const wait = ((T - t) / 3600) * timeCost;
        {
          // Price it: the burn at the next node, which must come (with the burn's length) before the pass.
          let dv = 0, tn = NaN, node: ManeuverNode | null = null;
          if (c.turn > 1e-7) {
            const tc = nextCrossing(el, mu, c.h2, t + lead);
            if (tc !== null) {
              const r = vec3(), v = vec3();
              stateAt(el, mu, tc, r, v);
              const dvv = sub(turnedVelocity(r, v, c.h2), v);
              dv = len(dvv);
              tn = tc;
              node = nodeFromDeltaV(r, v, dvv, tc);
            } else tn = Infinity;
          }
          const burnEnd = node ? tn + (opts.accel ? 0.5 * dv / opts.accel : 0) + 60 : t;
          const cost = dv + wait;
          if (burnEnd < T) cands.push({ T, h2: c.h2, turn: c.turn, cost, dv, tn, node });
        }
      }
      Ta = Tb; ga = gb;
    }
  }
  if (!cands.length) return no(`No pass over ${site.name} could be found in the next ${(horizon / 3600).toFixed(0)} h`);
  const min = (l: Cand[], f: (c: Cand) => number) => l.reduce<Cand | null>((a, c) => (!a || f(c) < f(a) ? c : a), null);
  const cheapest = min(cands, (c) => c.cost)!;
  const W = soonestWindow(Trot, P);
  const soonest = min(cands.filter((c) => c.T - t <= W), (c) => c.dv) ?? min(cands, (c) => c.T)!;
  const how = opts.pick ?? 'auto';
  const pickCheap = how === 'cheapest' || (how === 'auto' && cheapest.T - t <= AUTO_WAIT);
  const best = pickCheap ? cheapest : soonest, other = pickCheap ? soonest : cheapest;
  const plan: OverflyPlan = { ok: true, node: best.node, dv: best.dv, tBurn: best.node ? best.tn : NaN, tPass: best.T, incl: i / D, turn: best.turn / D, picked: pickCheap ? 'cheapest' : 'soonest' };
  if (other !== best) plan.alt = { pick: pickCheap ? 'soonest' : 'cheapest', dv: other.dv, tPass: other.T };
  const ra = apoapsis(el), rp = periapsis(el);
  if (best.node && ra - rp < 0.02 * ra && body.soi > 0) {
    const hi = highOrbitTurn(mu, el.a, 0.5 * body.soi, best.turn);
    if (hi) plan.highOrbit = hi;
  }
  return plan;
}

/** One coming pass of her ground track near the site. */
export interface Pass {
  /** When she is nearest it, s. */
  t: number;
  /** How far the ground track passes from it, m along the ground (at the body's mean radius). */
  miss: number;
}

/**
 * Her passes near the site on the orbit she is in (no burns), from t up to
 * t + horizon: each local nearest approach of her ground point to the site.
 * `within`: return only passes this close, m (default all).
 */
export function passesOver(body: Body, el: Elements, t: number, site: OverflySite, horizon?: number, within = Infinity): Pass[] {
  const mu = body.def.mu, R = body.def.radius;
  if (!(el.e < 1)) return [];
  const P = period(el.a, mu);
  const H = horizon ?? lookAhead(body, el, t);
  const step = Math.max(Math.min(P, turnTime(body, t)) / 96, H / 40000);
  const p = vec3();
  const ang = (T: number) => {
    stateAt(el, mu, T, p);
    return Math.acos(clamp(dot(unit(p), siteDir(body, T, site.lat, site.lon)), -1, 1));
  };
  const out: Pass[] = [];
  let t0 = t, f0 = ang(t0), t1 = t + step, f1 = ang(t1);
  for (let t2 = t1 + step; t2 <= t + H; t2 += step) {
    const f2 = ang(t2);
    if (f1 <= f0 && f1 < f2) {
      // Golden-section search for the nearest moment in [t0, t2].
      let a = t0, b = t2;
      const g = (Math.sqrt(5) - 1) / 2;
      let c = b - g * (b - a), d = a + g * (b - a), fc = ang(c), fd = ang(d);
      for (let k = 0; k < 50; k++) {
        if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = ang(c); }
        else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = ang(d); }
      }
      const tm = (a + b) / 2, miss = ang(tm) * R;
      if (miss <= within) out.push({ t: tm, miss });
    }
    t0 = t1; f0 = f1; t1 = t2; f1 = f2;
  }
  return out;
}

/** The pass to tell the pilot of: the first within `near` m (default 2% of the radius, at least 20 km), else the nearest in the look-ahead. */
export function nextPass(body: Body, el: Elements, t: number, site: OverflySite, near?: number, horizon?: number): Pass | null {
  const all = passesOver(body, el, t, site, horizon);
  if (!all.length) return null;
  const lim = near ?? Math.max(20e3, 0.02 * body.def.radius);
  return all.find((p) => p.miss <= lim) ?? all.reduce((a, b) => (b.miss < a.miss ? b : a));
}
