// Port tracks (docs/npcs.md stage N2): how another ship comes into a port,
// lies there and leaves it, as canned paths that already obey the rules a
// pilot at the keys would. Pure, DOM-free.
//
// At a station (its own frame: centred on it, system axes; stations do not
// turn, docking.ts):
//  - she arrives (the timetable's arrival time) at the edge of the control
//    zone, ZONE out along the line she will come in on, at rest: her main
//    drive is never lit nearer than that, so its exhaust never plays on the
//    station;
//  - turns (TURN_TIME, eased) to face the station's port, comes in on her
//    attitude thrusters (trapezoid: a share of her thruster push, a speed
//    cap), stops at the gate GATE_N out, lines up, and creeps in at a speed
//    the latches take (docking.ts CAPTURE);
//  - lies at the port while she works cargo, then backs out and moves to a
//    mooring in the roads (a point of her own a few km out, on a radial line
//    of its own) until she sails; or, with little time, sails from the port;
//  - if no port is free when she comes in, she goes to her mooring first and
//    waits; she is called in when one frees (harbour.ts).
// Lines in and out stay clear of the station's structure (collision.ts's
// distance function), with waypoints where a straight line would not.
//
// At a base or workings (the ground's own turning frame: east, north, up at
// the port's point): she arrives hovering PAD_HOVER over her pad (or a spot
// on the hard standing beside the pads), comes straight down to touch at
// DESCENT.touch (within surface.ts's touchdown rules), stands on the ground,
// and climbs straight back to the hover point to sail.
//
// Joining the voyage records (legestimate.ts): a Hermite cubic, in the frame
// of the world the port belongs to, from her record's state to the zone's
// edge at rest (and the reverse on leaving), as long as the drive allows
// (MERGE_SHARE of her push, gravity included). It replaces the record's
// impulsive capture and escape near the port.
import { vec3, type Vec3 } from './kepler';
import { qFromAxes, qrotate, qslerp, type Quat } from './quat';
import type { Body } from './system';
import { stationPorts } from './docking';
import { layout, stationClearance } from './collision';
import { isCarrier } from './carrier';
import { hardStandingR0 } from './surface';

/** Control zone: the main drive is never lit within this of a station, m. */
export const ZONE = 20e3;
/** The gate: where she stops and lines up, this far out along the port's axis (dockpilot.ts GATE), m. */
export const GATE_N = 40;
/** She waits at the gate this long, lining up, s. */
export const GATE_HOLD = 20;
/** Final approach: creep, top speed and speed at contact (CAPTURE.speed is 0.4 m/s). */
export const CREEP = { a: 0.01, v: 0.3, touch: 0.1 };
/** Share of her thruster push a canned move uses; the rest is left for tides and holding. */
export const RCS_SHARE = 0.4;
/** Speed cap inside the zone, m/s. */
export const RCS_SPEED = 30;
/** Every turn on the spot takes this long, eased: a half turn peaks at 1.5 pi / TURN_TIME = 0.039 rad/s (dockpilot.ts MAX_TURN 0.05). */
export const TURN_TIME = 120;
/** Hover height over a pad, where a descent starts and a climb ends, m. */
export const PAD_HOVER = 400;
/** Vertical moves at a pad: acceleration, top speed, and speed at touchdown (surface.ts allows 2 m/s down). */
export const DESCENT = { a: 0.6, v: 8, touch: 1.0 };
/** Share of her main drive a join to her voyage record may use. */
export const MERGE_SHARE = 0.9;
/** How clear of station structure her origin keeps on moves in the roads, beyond half her length, m. */
export const CLEAR = 30;

// ------------------------------------------------------------------ vectors

const add = (a: Vec3, b: Vec3, o = vec3()) => ((o.x = a.x + b.x), (o.y = a.y + b.y), (o.z = a.z + b.z), o);
const sub = (a: Vec3, b: Vec3, o = vec3()) => ((o.x = a.x - b.x), (o.y = a.y - b.y), (o.z = a.z - b.z), o);
const scale = (a: Vec3, s: number, o = vec3()) => ((o.x = a.x * s), (o.y = a.y * s), (o.z = a.z * s), o);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3, o = vec3()) => {
  const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x;
  o.x = x; o.y = y; o.z = z;
  return o;
};
const unit = (a: Vec3, o = vec3()) => scale(a, 1 / (len(a) || 1), o);
const lerp = (a: Vec3, b: Vec3, s: number, o = vec3()) => ((o.x = a.x + (b.x - a.x) * s), (o.y = a.y + (b.y - a.y) * s), (o.z = a.z + (b.z - a.z) * s), o);

/** An attitude with her nose (+x) along `nose`, her top (+z) as near `up` as it allows. */
export function lookAlong(nose: Vec3, up: Vec3 = vec3(0, 0, 1)): Quat {
  const x = unit(nose);
  let u = sub(up, scale(x, dot(up, x)));
  if (len(u) < 1e-6) u = sub(vec3(1, 0, 0), scale(x, x.x));
  if (len(u) < 1e-6) u = sub(vec3(0, 1, 0), scale(x, x.y));
  const z = unit(u);
  const y = cross(z, x);
  return qFromAxes(x, y, z);
}

/** Angle between two attitudes, rad. */
export function qangle(a: Quat, b: Quat): number {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, d));
}

// ------------------------------------------------------------------ a straight move

/** A move along a line from rest: speed up at `a` to at most `vmax`, then slow to `v1` at the end. */
export interface Profile { L: number; a: number; vp: number; v1: number; t1: number; t2: number; t3: number; T: number }

export function profile(L: number, a: number, vmax: number, v1 = 0): Profile {
  if (!(L > 0)) return { L: 0, a, vp: 0, v1: 0, t1: 0, t2: 0, t3: 0, T: 0 };
  let vp = vmax;
  v1 = Math.min(v1, vmax);
  if (vp * vp / (2 * a) + (vp * vp - v1 * v1) / (2 * a) > L) vp = Math.sqrt(a * L + (v1 * v1) / 2);
  if (vp < v1) { vp = v1 = Math.sqrt(2 * a * L); } // too short to slow: she is still speeding up at the end
  const d1 = (vp * vp) / (2 * a), d3 = (vp * vp - v1 * v1) / (2 * a);
  const t1 = vp / a, t3 = (vp - v1) / a, t2 = Math.max(0, (L - d1 - d3) / vp);
  return { L, a, vp, v1, t1, t2, t3, T: t1 + t2 + t3 };
}

/** Distance along, speed and acceleration at time tau into the move. */
export function along(p: Profile, tau: number): { s: number; v: number; acc: number } {
  if (p.T <= 0 || tau <= 0) return { s: 0, v: 0, acc: tau <= 0 ? 0 : 0 };
  if (tau >= p.T) return { s: p.L, v: 0, acc: 0 };
  if (tau < p.t1) return { s: 0.5 * p.a * tau * tau, v: p.a * tau, acc: p.a };
  const d1 = 0.5 * p.a * p.t1 * p.t1;
  if (tau < p.t1 + p.t2) return { s: d1 + p.vp * (tau - p.t1), v: p.vp, acc: 0 };
  const u = tau - p.t1 - p.t2;
  return { s: Math.min(p.L, d1 + p.vp * p.t2 + p.vp * u - 0.5 * p.a * u * u), v: p.vp - p.a * u, acc: -p.a };
}

// ------------------------------------------------------------------ steps

export type Phase =
  | 'arriving' | 'turning' | 'approach' | 'lining up' | 'final approach' | 'docked' | 'undocking' | 'backing out'
  | 'to moorings' | 'moored' | 'to a port' | 'leaving' | 'sailing'
  | 'descent' | 'landed' | 'lift-off' | 'hover' | 'to the hard standing';

/**
 * One piece of a port track, in the plan's frame (a station's, or the
 * ground's east-north-up at the port). A hold may turn her (eased, over the
 * first TURN_TIME); a move goes straight from a to b at a fixed attitude.
 */
export interface Step {
  k: 'hold' | 'move';
  t0: number;
  t1: number;
  a: Vec3;
  b: Vec3;
  prof: Profile | null;
  qa: Quat;
  qb: Quat;
  what: Phase;
  /** Nothing moves: docked, moored, standing on the ground. */
  still: boolean;
  /** Her main drive is lit (holding her up over the ground). */
  drive: boolean;
}

const hold = (t0: number, t1: number, p: Vec3, qa: Quat, qb: Quat, what: Phase, still = false, drive = false): Step =>
  ({ k: 'hold', t0, t1, a: p, b: p, prof: null, qa, qb, what, still, drive });

/** Where a step has her at t: position, velocity and acceleration in the plan's frame, and attitude. */
export function stepAt(s: Step, t: number, r: Vec3, v: Vec3, acc: Vec3): Quat {
  if (s.k === 'hold') {
    r.x = s.a.x; r.y = s.a.y; r.z = s.a.z;
    v.x = v.y = v.z = acc.x = acc.y = acc.z = 0;
    const turn = Math.min(TURN_TIME, s.t1 - s.t0);
    const u = turn > 0 ? Math.min(1, Math.max(0, (t - s.t0) / turn)) : 1;
    return u >= 1 ? s.qb : qslerp(s.qa, s.qb, u * u * (3 - 2 * u));
  }
  const p = s.prof!;
  const m = along(p, t - s.t0);
  const d = sub(s.b, s.a, vec3());
  const L = len(d) || 1;
  lerp(s.a, s.b, p.L > 0 ? m.s / L : 1, r);
  scale(d, m.v / L, v);
  scale(d, m.acc / L, acc);
  return s.qa;
}

/** The step in force at t (the first before it, or the last after it). */
export function stepIndex(steps: Step[], t: number): number {
  let lo = 0, hi = steps.length - 1;
  if (t <= steps[0].t0) return 0;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (steps[m].t0 <= t) lo = m; else hi = m - 1;
  }
  return lo;
}

// ------------------------------------------------------------------ stations: geometry

export interface Berth {
  /** The port's face (station frame) and the way it faces. */
  P: Vec3;
  n: Vec3;
  name: string;
}

export interface StationGeo {
  station: Body;
  berths: Berth[];
  /** Furthest reach of the structure from the centre, m. */
  ext: number;
  /** Mooring directions (unit, station frame), each with a radial line of its own. */
  moorDirs: Vec3[];
}

const geoCache = new WeakMap<Body, StationGeo>();

/** How far the structure reaches from the station's centre, m. */
export function stationReach(station: Body): number {
  if (isCarrier(station)) return 1.2 * station.def.radius;
  const L = layout(station);
  return L.design === 'drum' ? L.R + L.ringThick : Math.max(L.spineHalf, L.R + L.ringThick);
}

/** A station's berths and moorings. */
export function stationGeo(station: Body): StationGeo {
  let g = geoCache.get(station);
  if (g) return g;
  const berths = stationPorts(station).map((p, k) => ({ P: p.pos, n: p.axis, name: p.name ?? String(k + 1).padStart(2, '0') }));
  const ext = stationReach(station);
  // Fibonacci directions; a mooring's radial line keeps well clear of every port's line in.
  const moorDirs: Vec3[] = [];
  const N = 48;
  const rIn = ext + 2500;
  for (let i = 0; i < N; i++) {
    const z = 1 - (2 * (i + 0.5)) / N, rho = Math.sqrt(1 - z * z), ph = i * Math.PI * (3 - Math.sqrt(5));
    const d = vec3(rho * Math.cos(ph), rho * Math.sin(ph), z);
    let ok = true;
    for (const b of berths) {
      const a0 = add(b.P, scale(b.n, GATE_N)), a1 = add(b.P, scale(b.n, ZONE));
      if (segSegDist(scale(d, rIn), scale(d, ZONE), a0, a1) < 1200) { ok = false; break; }
    }
    if (ok) moorDirs.push(d);
  }
  g = { station, berths, ext, moorDirs };
  geoCache.set(station, g);
  return g;
}

/** Mooring m: a point in the roads, and the point at the zone's edge on its own radial line. Beyond the list, further rings out. */
export function mooring(geo: StationGeo, m: number): { M: Vec3; Z: Vec3; dir: Vec3 } {
  const n = geo.moorDirs.length;
  const ring = Math.floor(m / n), dir = geo.moorDirs[m % n];
  const r = geo.ext + 2500 + 1500 * ring;
  return { M: scale(dir, r), Z: scale(dir, ZONE), dir };
}

/** Least distance between segments [p0, p1] and [q0, q1]. */
export function segSegDist(p0: Vec3, p1: Vec3, q0: Vec3, q1: Vec3): number {
  const d1 = sub(p1, p0), d2 = sub(q1, q0), r = sub(p0, q0);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s: number, t: number;
  if (a < 1e-12 && e < 1e-12) return len(r);
  if (a < 1e-12) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else {
    const c = dot(d1, r);
    if (e < 1e-12) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  const cp = add(p0, scale(d1, s)), cq = add(q0, scale(d2, t));
  return len(sub(cp, cq));
}

/** Least clearance from the structure along a straight line (sphere tracing on its distance function), m. */
export function lineClearance(station: Body, a: Vec3, b: Vec3): number {
  const d = sub(b, a), L = len(d);
  let s = 0, least = Infinity;
  const p = vec3();
  for (let k = 0; k < 4000; k++) {
    lerp(a, b, L > 0 ? s / L : 0, p);
    const c = stationClearance(station, p.x, p.y, p.z, 0);
    least = Math.min(least, c);
    if (s >= L) break;
    s = Math.min(L, s + Math.max(5, 0.7 * c));
  }
  return least;
}

/**
 * A clear way from a to b in the roads: straight if that is clear by
 * `margin`; else straight out from the centre to a safe sphere, round it in
 * short chords, and straight in.
 */
export function route(geo: StationGeo, a: Vec3, b: Vec3, margin: number, da?: Vec3, db?: Vec3): Vec3[] {
  if (lineClearance(geo.station, a, b) >= margin) return [a, b];
  const R = geo.ext + margin + 300;
  // Out to the sphere along the given way (a port's axis: its line is clear), or straight out from the centre.
  const outTo = (p: Vec3, d?: Vec3) => {
    if (!d) return scale(unit(p), R);
    const pd = dot(p, d), k = -pd + Math.sqrt(Math.max(0, pd * pd - dot(p, p) + R * R));
    return add(p, scale(d, k));
  };
  const a1 = len(a) < R ? outTo(a, da) : a, b1 = len(b) < R ? outTo(b, db) : b;
  const ua = unit(a1), ub = unit(b1);
  const pts: Vec3[] = [a];
  if (a1 !== a) pts.push(a1);
  // Round the sphere: chords whose middles stay at R cos(step / 2), well outside the structure.
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(ua, ub))));
  const step = 2 * Math.acos((geo.ext + margin) / R) * 0.8;
  const n = Math.max(1, Math.ceil(ang / step));
  let axis = cross(ua, ub);
  if (len(axis) < 1e-9) axis = cross(ua, Math.abs(ua.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0));
  unit(axis, axis);
  for (let k = 1; k < n; k++) {
    const th = (ang * k) / n, c = Math.cos(th), sn = Math.sin(th);
    // Rodrigues: ua turned by th about axis (ua is square to it).
    const w = cross(axis, ua);
    pts.push(scale(vec3(ua.x * c + w.x * sn, ua.y * c + w.y * sn, ua.z * c + w.z * sn), R));
  }
  if (b1 !== b) pts.push(b1);
  else if (n > 1) pts.push(scale(ub, len(b)));
  pts.push(b);
  // Drop repeats.
  return pts.filter((p, i) => i === 0 || len(sub(p, pts[i - 1])) > 1);
}

// ------------------------------------------------------------------ stations: plans

export interface ShipGeo {
  /** Origin to port tip along the nose, m. */
  nose: number;
  /** Overall length, m. */
  length: number;
  /** Thruster push, m/s^2. */
  rcs: number;
}

/** Her origin's points for a berth: docked, at the gate, backed out, and at the zone's edge. */
export function berthPoints(b: Berth, sg: ShipGeo) {
  const at = (d: number) => add(b.P, scale(b.n, d));
  return { B: at(sg.nose), G: at(GATE_N + sg.nose), P: at(Math.max(400, 0.6 * sg.length) + sg.nose + 300), Z: at(ZONE) };
}

const moveSteps = (pts: Vec3[], t0: number, a: number, v: number, q: Quat, what: Phase, v1 = 0): Step[] => {
  const out: Step[] = [];
  let t = t0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = profile(len(sub(pts[i + 1], pts[i])), a, v, i + 2 === pts.length ? v1 : 0);
    out.push({ k: 'move', t0: t, t1: t + p.T, a: pts[i], b: pts[i + 1], prof: p, qa: q, qb: q, what, still: false, drive: false });
    t += p.T;
  }
  return out;
};
const timeOf = (pts: Vec3[], a: number, v: number, v1 = 0) => {
  let T = 0;
  for (let i = 0; i + 1 < pts.length; i++) T += profile(len(sub(pts[i + 1], pts[i])), a, v, i + 2 === pts.length ? v1 : 0).T;
  return T;
};

/** What the harbour decided for a stay at a station. */
export interface StationAlloc {
  /** Port index, or -1 (none: she lies at her mooring all the while). */
  berth: number;
  /** Mooring index, or -1 (none: she sails straight from the port). */
  mooring: number;
  /** Waiting: when she leaves her mooring for the port (else she goes straight in from the zone's edge). */
  callIn: number | null;
  /** Time at the port, s. */
  work: number;
}

const legCache = new WeakMap<StationGeo, Map<string, ReturnType<typeof legsOf>>>();

/** The legs' durations for one berth and mooring: the harbour times its windows with these. Worked out once each. */
export function stationLegs(geo: StationGeo, sg: ShipGeo, berth: number, moor: number) {
  let m = legCache.get(geo);
  if (!m) legCache.set(geo, (m = new Map()));
  const key = `${sg.nose}|${sg.length}|${sg.rcs}|${berth}|${moor}`;
  let L = m.get(key);
  if (!L) m.set(key, (L = legsOf(geo, sg, berth, moor)));
  return L;
}

function legsOf(geo: StationGeo, sg: ShipGeo, berth: number, moor: number) {
  const a = RCS_SHARE * sg.rcs, margin = 0.5 * sg.length + CLEAR;
  const out = { zIn: null as Vec3 | null, zOut: null as Vec3 | null, inZone: 0, creepIn: 0, creepOut: 0, toMoor: 0, fromMoor: 0, moorToBerth: 0, berthOut: 0, routes: {} as Record<string, Vec3[]> };
  const creep = profile(GATE_N, CREEP.a, CREEP.v, CREEP.touch).T;
  out.creepIn = GATE_HOLD + creep;
  out.creepOut = profile(GATE_N, CREEP.a, CREEP.v).T;
  if (berth >= 0) {
    const bp = berthPoints(geo.berths[berth], sg);
    out.zIn = bp.Z;
    out.inZone = timeOf([bp.Z, bp.G], a, RCS_SPEED);
    out.berthOut = timeOf([bp.G, bp.Z], a, RCS_SPEED);
    if (moor >= 0) {
      const mo = mooring(geo, moor);
      const n = geo.berths[berth].n;
      out.routes.toMoor = [bp.G, ...route(geo, bp.P, mo.M, margin, n)];
      out.routes.fromMoorToBerth = [...route(geo, mo.M, bp.P, margin, undefined, n), bp.G];
      out.toMoor = timeOf(out.routes.toMoor, a, RCS_SPEED);
      out.moorToBerth = timeOf(out.routes.fromMoorToBerth, a, RCS_SPEED);
    }
  }
  if (moor >= 0) {
    const mo = mooring(geo, moor);
    out.fromMoor = timeOf([mo.M, mo.Z], a, RCS_SPEED);
  }
  return out;
}

/**
 * Her steps at a station from A (at the zone's edge, at rest, attitude qIn)
 * to D (at the zone's edge, at rest, attitude qOut), as the harbour decided.
 */
export function stationPlan(geo: StationGeo, sg: ShipGeo, al: StationAlloc, A: number, D: number, qIn: Quat, qOut: Quat): Step[] {
  const a = RCS_SHARE * sg.rcs;
  const L = stationLegs(geo, sg, al.berth, al.mooring);
  const steps: Step[] = [];
  const push = (...s: Step[]) => { for (const x of s) if (x.t1 > x.t0 || x.k === 'hold') steps.push(x); };
  const mo = al.mooring >= 0 ? mooring(geo, al.mooring) : null;
  const bp = al.berth >= 0 ? berthPoints(geo.berths[al.berth], sg) : null;
  const faceIn = bp ? lookAlong(scale(geo.berths[al.berth].n, -1)) : null;
  let t = A;
  if (bp && al.callIn === null) {
    // Straight in from the zone's edge.
    push(hold(t, t + TURN_TIME, bp.Z, qIn, faceIn!, 'turning'));
    t += TURN_TIME;
    push(...moveSteps([bp.Z, bp.G], t, a, RCS_SPEED, faceIn!, 'approach'));
    t += L.inZone;
  } else {
    // To her mooring, to wait or to lie there.
    const qm = lookAlong(scale(mo!.dir, -1));
    push(hold(t, t + TURN_TIME, mo!.Z, qIn, qm, 'turning'));
    t += TURN_TIME;
    push(...moveSteps([mo!.Z, mo!.M], t, a, RCS_SPEED, qm, 'to moorings'));
    t += timeOf([mo!.Z, mo!.M], a, RCS_SPEED);
    if (bp && al.callIn !== null) {
      push(hold(t, al.callIn, mo!.M, qm, faceIn!, 'moored', true));
      t = al.callIn;
      push(...moveSteps(L.routes.fromMoorToBerth, t, a, RCS_SPEED, faceIn!, 'to a port'));
      t += L.moorToBerth;
    }
  }
  if (bp) {
    // Line up at the gate, creep in, work cargo, creep out.
    push(hold(t, t + GATE_HOLD, bp.G, faceIn!, faceIn!, 'lining up'));
    t += GATE_HOLD;
    const cp = profile(GATE_N, CREEP.a, CREEP.v, CREEP.touch);
    push({ k: 'move', t0: t, t1: t + cp.T, a: bp.G, b: bp.B, prof: cp, qa: faceIn!, qb: faceIn!, what: 'final approach', still: false, drive: false });
    t += cp.T;
    push(hold(t, t + al.work, bp.B, faceIn!, faceIn!, 'docked', true));
    t += al.work;
    const co = profile(GATE_N, CREEP.a, CREEP.v);
    push({ k: 'move', t0: t, t1: t + co.T, a: bp.B, b: bp.G, prof: co, qa: faceIn!, qb: faceIn!, what: 'undocking', still: false, drive: false });
    t += co.T;
    if (mo) {
      push(...moveSteps(L.routes.toMoor, t, a, RCS_SPEED, faceIn!, 'to moorings'));
      t += L.toMoor;
    } else {
      // No time to moor: back straight out to the zone's edge and sail.
      push(...moveSteps([bp.G, bp.Z], t, a, RCS_SPEED, faceIn!, 'backing out'));
      t += L.berthOut;
      push(hold(t, Math.max(t, D - TURN_TIME), bp.Z, faceIn!, faceIn!, 'leaving'));
      push(hold(Math.max(t, D - TURN_TIME), D, bp.Z, faceIn!, qOut, 'turning'));
      return steps;
    }
  }
  // At her mooring until it is time to go out along her line, then turn for the burn.
  const qo = lookAlong(mo!.dir);
  const tGo = D - TURN_TIME - L.fromMoor;
  const qPrev = steps.length ? steps[steps.length - 1].qb : qIn;
  push(hold(t, Math.max(t, tGo), mo!.M, qPrev, qo, 'moored', true));
  t = Math.max(t, tGo);
  push(...moveSteps([mo!.M, mo!.Z], t, a, RCS_SPEED, qo, 'leaving'));
  t += L.fromMoor;
  push(hold(t, Math.max(t, D), mo!.Z, qo, qOut, 'turning'));
  return steps;
}

// ------------------------------------------------------------------ the ground

/** Pads and spots on the hard standing: east and north of the port's point, m. Pads first. */
export function groundSpot(pads: { east: number; north: number }[] | undefined, k: number): { east: number; north: number; pad: boolean } {
  const P = pads ?? [];
  if (k < P.length) return { ...P[k], pad: true };
  let j = k - P.length;
  const r0 = hardStandingR0(P);
  // Rings of spots 160 m apart round the pads.
  for (let ring = 0; ; ring++) {
    const r = r0 + 200 * ring, n = Math.floor((2 * Math.PI * r) / 160);
    if (j < n) {
      const a = ((j + 0.5 * (ring % 2)) / n) * 2 * Math.PI;
      return { east: r * Math.sin(a), north: r * Math.cos(a), pad: false };
    }
    j -= n;
  }
}

/** Nose up, in the ground's east-north-up axes. */
export const UPRIGHT: Quat = qFromAxes(vec3(0, 0, 1), vec3(1, 0, 0), vec3(0, 1, 0));

/** Durations of the descent and the climb. */
export const descentTime = () => profile(PAD_HOVER, DESCENT.a, DESCENT.v, DESCENT.touch).T;
export const climbTime = () => profile(PAD_HOVER, DESCENT.a, DESCENT.v).T;

/** A hop from a pad to the hard standing: up to this height, across, and down, m; across at this acceleration and speed. */
export const HOP = { height: 60, a: 0.5, v: 20 };

/** How long a hop from `a` to `b` (east, north) takes: up, across, down, s. */
export function hopTime(a: { east: number; north: number }, b: { east: number; north: number }): number {
  const up = profile(HOP.height, DESCENT.a, DESCENT.v), dn = profile(HOP.height, DESCENT.a, DESCENT.v, DESCENT.touch);
  return up.T + profile(Math.hypot(b.east - a.east, b.north - a.north), HOP.a, HOP.v).T + dn.T;
}

/**
 * Her steps at a base or workings, in east-north-up metres from the port's
 * point: hover, descend, stand, climb. With `rest`, she stands on the first
 * spot (a pad) only until rest.t, then hops to the hard standing spot
 * rest.spot and stands there until she climbs away from it.
 */
export function groundPlan(
  spot: { east: number; north: number }, foot: number, A: number, D: number, qIn: Quat, qOut: Quat,
  rest?: { spot: { east: number; north: number }; t: number },
): Step[] {
  const H = vec3(spot.east, spot.north, PAD_HOVER + foot), G = vec3(spot.east, spot.north, foot);
  const dp = profile(PAD_HOVER, DESCENT.a, DESCENT.v, DESCENT.touch), cp = profile(PAD_HOVER, DESCENT.a, DESCENT.v);
  const turn = Math.min(30, 0.25 * (D - A));
  const steps: Step[] = [];
  let t = A;
  steps.push(hold(t, t + turn, H, qIn, UPRIGHT, 'hover', false, true));
  t += turn;
  steps.push({ k: 'move', t0: t, t1: t + dp.T, a: H, b: G, prof: dp, qa: UPRIGHT, qb: UPRIGHT, what: 'descent', still: false, drive: true });
  t += dp.T;
  let at = G, over = H;
  if (rest) {
    // Off the pad: up a little, across, and down on the hard standing.
    const tHop = Math.max(t, rest.t);
    steps.push(hold(t, tHop, G, UPRIGHT, UPRIGHT, 'landed', true));
    t = tHop;
    const up = profile(HOP.height, DESCENT.a, DESCENT.v), dn = profile(HOP.height, DESCENT.a, DESCENT.v, DESCENT.touch);
    const P1 = vec3(G.x, G.y, foot + HOP.height), P2 = vec3(rest.spot.east, rest.spot.north, foot + HOP.height);
    const G2 = vec3(rest.spot.east, rest.spot.north, foot);
    const mv = profile(Math.hypot(P2.x - P1.x, P2.y - P1.y), HOP.a, HOP.v);
    steps.push({ k: 'move', t0: t, t1: t + up.T, a: G, b: P1, prof: up, qa: UPRIGHT, qb: UPRIGHT, what: 'lift-off', still: false, drive: true });
    t += up.T;
    steps.push({ k: 'move', t0: t, t1: t + mv.T, a: P1, b: P2, prof: mv, qa: UPRIGHT, qb: UPRIGHT, what: 'to the hard standing', still: false, drive: true });
    t += mv.T;
    steps.push({ k: 'move', t0: t, t1: t + dn.T, a: P2, b: G2, prof: dn, qa: UPRIGHT, qb: UPRIGHT, what: 'descent', still: false, drive: true });
    t += dn.T;
    at = G2;
    over = vec3(rest.spot.east, rest.spot.north, PAD_HOVER + foot);
  }
  const tUp = Math.max(t, D - turn - cp.T);
  steps.push(hold(t, tUp, at, UPRIGHT, UPRIGHT, 'landed', true));
  steps.push({ k: 'move', t0: tUp, t1: tUp + cp.T, a: at, b: over, prof: cp, qa: UPRIGHT, qb: UPRIGHT, what: 'lift-off', still: false, drive: true });
  steps.push(hold(tUp + cp.T, Math.max(tUp + cp.T, D), over, UPRIGHT, qOut, 'hover', false, true));
  return steps;
}

// ------------------------------------------------------------------ joins to the voyage record

/**
 * A join between her voyage record R(t) and the port's point K(t) (the zone's
 * edge, moving with the station or the turning ground): she is at
 *   x = K + (R - K) (1 - s)^2 (1 + 2s + 3s^2)
 * where s runs 0 to 1 over the join, from the record to the port (reversed on
 * leaving). Far out she flies her record, which coasts in free fall; near in
 * she flies with the port, itself in free fall (a station) or held (a pad's
 * hover point); so the drive's push is only what the blend adds: the
 * normalised gap (1 - s)(1 + 2s + 3s^2)(1 - s)^2 / (1 - s) closes with zero
 * acceleration at both ends (a quintic), peaking near 3.9 V / T for a closing
 * speed V. The push is worked out by differences.
 */
export interface Join {
  t0: number;
  t1: number;
  arrive: boolean;
  /** The record's position, and the port point's, in the join's frame. */
  rec: (t: number, out: Vec3) => Vec3;
  ref: (t: number, out: Vec3) => Vec3;
  /** The frame body's gravity, m^3/s^2, and her drive, m/s^2. */
  mu: number;
  accel: number;
  /** Largest push sampled, m/s^2. */
  peak: number;
  /** Where the push is weak (turning over), she turns between these times. */
  turnA: number;
  turnB: number;
}

const ja = vec3(), jb = vec3();
/** Share of the record's offset from the port left at progress s. */
const gap = (s: number) => { s = Math.min(1, Math.max(0, s)); return (1 - s) * (1 - s) * (1 + 2 * s + 3 * s * s); };

export function joinPos(j: Join, t: number, out: Vec3): Vec3 {
  t = Math.min(j.t1, Math.max(j.t0, t));
  const T = j.t1 - j.t0;
  const s = j.arrive ? (t - j.t0) / T : (j.t1 - t) / T;
  j.rec(t, ja);
  j.ref(t, jb);
  const k = gap(s);
  out.x = jb.x + (ja.x - jb.x) * k; out.y = jb.y + (ja.y - jb.y) * k; out.z = jb.z + (ja.z - jb.z) * k;
  return out;
}

const jp = vec3(), jm = vec3(), j0 = vec3();
/** Position and velocity on a join at t. */
export function joinAt(j: Join, t: number, r: Vec3, v?: Vec3): Vec3 {
  joinPos(j, t, r);
  if (v) {
    const h = 0.25;
    joinPos(j, t + h, jp); joinPos(j, t - h, jm);
    v.x = (jp.x - jm.x) / (2 * h); v.y = (jp.y - jm.y) / (2 * h); v.z = (jp.z - jm.z) / (2 * h);
  }
  return r;
}

/** The push the drive gives at t on a join: acceleration less the frame body's gravity, m/s^2. */
export function joinThrust(j: Join, t: number, out = vec3()): Vec3 {
  const h = 4;
  const tc = Math.min(j.t1 - h, Math.max(j.t0 + h, t));
  joinPos(j, tc + h, jp); joinPos(j, tc - h, jm); joinPos(j, tc, j0);
  const r = len(j0), g = r > 0 ? -j.mu / (r * r * r) : 0;
  out.x = (jp.x - 2 * j0.x + jm.x) / (h * h) - g * j0.x;
  out.y = (jp.y - 2 * j0.y + jm.y) / (h * h) - g * j0.y;
  out.z = (jp.z - 2 * j0.z + jm.z) / (h * h) - g * j0.z;
  return out;
}

const SAMPLES = 24;
function survey(j: Join): void {
  let peak = 0, weakest = Infinity, tw = j.t0;
  const p = vec3();
  for (let k = 0; k <= SAMPLES; k++) {
    const t = j.t0 + ((j.t1 - j.t0) * k) / SAMPLES;
    const m = len(joinThrust(j, t, p));
    peak = Math.max(peak, m);
    if (k > 0 && k < SAMPLES && m < weakest) { weakest = m; tw = t; }
  }
  j.peak = peak;
  // She turns over where the push is weakest, over TURN_TIME (or a fifth of the join).
  const half = Math.min(TURN_TIME, 0.2 * (j.t1 - j.t0)) / 2;
  j.turnA = Math.max(j.t0, tw - half);
  j.turnB = Math.min(j.t1, tw + half);
}

/**
 * The join to (or from) her record: the shortest duration, from `least` up to
 * `most`, whose push stays within MERGE_SHARE of her drive; else the gentlest tried.
 */
export function joinRecord(o: {
  rec: (t: number, out: Vec3) => Vec3; ref: (t: number, out: Vec3) => Vec3; tFixed: number; arrive: boolean;
  mu: number; accel: number; least: number; most: number;
}): Join {
  let best: Join | null = null;
  for (let T = Math.min(o.least, o.most); ; T = Math.min(o.most, T * 1.3)) {
    const j: Join = {
      t0: o.arrive ? o.tFixed - T : o.tFixed, t1: o.arrive ? o.tFixed : o.tFixed + T, arrive: o.arrive,
      rec: o.rec, ref: o.ref, mu: o.mu, accel: o.accel, peak: 0, turnA: 0, turnB: 0,
    };
    survey(j);
    if (!best || j.peak < best.peak) best = j;
    if (j.peak <= MERGE_SHARE * o.accel || T >= o.most) break;
  }
  return best!;
}

/** Her attitude on a join: nose along the push, turning over where it is weak. */
export function joinAttitude(j: Join, t: number): Quat {
  const at = (tt: number) => {
    const p = joinThrust(j, tt, vec3());
    if (len(p) > 1e-6) return lookAlong(p);
    joinAt(j, tt, jm, jp);
    return lookAlong(len(jp) > 0 ? jp : vec3(1, 0, 0));
  };
  if (t > j.turnA && t < j.turnB) {
    const u = (t - j.turnA) / (j.turnB - j.turnA);
    return qslerp(at(j.turnA), at(j.turnB), u * u * (3 - 2 * u));
  }
  return at(t);
}

export { qrotate };
