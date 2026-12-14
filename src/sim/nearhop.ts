// Keeping clear of stations when going to another ship, and short hops in a
// station's roads (docs/npcs.md). Pure, DOM-free.
//
//  - Clearance of a path: a planned course (coasts and finite burns, as
//    Ship's predictFrom has it) or a chain of coasting arcs, checked against
//    every station round the same body: its real shape (sim/collision.ts
//    stationClearance: still parts, rings and spokes as they turn) plus a
//    margin. A path that starts close to a station (just undocked) may leave
//    it; what it may not do is come back in: the rule is that the clearance
//    never drops below the smaller of the margin and the most it has been so
//    far.
//  - A hop: two burns (Lambert between her state after a short lead and a
//    goal point moving with the station), for meeting a ship at a mooring or
//    moving out to a clear point beside a station. Flight times are tried
//    from a few minutes up; if no straight hop is clear, a hop via a
//    waypoint beside the station (above, below, out, round) is tried.
//  - Hold points: a point to keep beside a ship is moved out of a station's
//    keep-out (margin) along the line from the station's centre.
import { elementsFromState, stateAt, vec3, type Elements, type Vec3 } from './kepler';
import { lambert } from './lambert';
import { stationClearance, wheelRate } from './collision';
import { isCarrier } from './carrier';
import { stationReach } from './porttrack';
import type { ManeuverNode } from './ship';
import type { Body } from './system';

/** Kept between a ship's path and any station's structure, m. */
export const STATION_MARGIN = 500;
/** Within this of a station, the meeting is flown as a hop in its roads (not a transfer), m. */
export const HOP_RANGE = 60e3;
/** Most Δv a hop may take, all burns, m/s. */
export const HOP_MOST_DV = 150;
/** Longest burn in a hop, s (its burns are planned as impulses). */
export const HOP_LONGEST_BURN = 30;
/** Time between planning a hop and its first burn, s. */
export const HOP_LEAD = 60;

const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => { const l = len(a) || 1; return vec3(a.x / l, a.y / l, a.z / l); };
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/** The stations (and carriers) round body P. */
export function stationsRound(P: Body): Body[] {
  return P.children.filter((b) => b.def.kind === 'station' && !!b.def.elements);
}

/** A station's state relative to its parent at t. */
export function stationState(st: Body, t: number, r = vec3(), v = vec3()): { r: Vec3; v: Vec3 } {
  stateAt(st.def.elements!, st.orbitMu, t, r, v);
  return { r, v };
}

/** Worst approach found along a path. */
export interface Clearance {
  /** Least clearance from any station's structure, m (Infinity: none near). */
  least: number;
  /** The station and time of the worst breach of the rule (or of the least clearance if none). */
  station: Body | null;
  t: number;
  /** The path keeps the rule (never closer than min(margin, the most it has been)). */
  ok: boolean;
  /** The other ship it would come too near (an obstacle's name), if that was the breach. */
  ship?: string | null;
}

/** Kept between a ship's path and another ship's hull, m. */
export const SHIP_MARGIN = 100;

/** Another ship to keep clear of: where she is (relative to the stations' parent) at t, and how far her hull reaches. */
export interface Obstacle {
  name: string;
  reach: number;
  at: (t: number) => { r: Vec3; v: Vec3 };
}

/** A ship lying still beside a station (docked, moored, a wreck at its port): moves with it. */
export function stillBeside(st: Body, r: Vec3, t0: number): (t: number) => { r: Vec3; v: Vec3 } {
  const S = stationState(st, t0), off = sub(r, S.r);
  return (t) => { const s = stationState(st, t); return { r: add(s.r, off), v: s.v }; };
}

/** A ship coasting round P from (r, v) at t0. */
export function coasting(P: Body, r: Vec3, v: Vec3, t0: number): (t: number) => { r: Vec3; v: Vec3 } {
  const el = elementsFromState(r, v, P.def.mu, t0);
  return (t) => { const a = vec3(), b = vec3(); stateAt(el, P.def.mu, t, a, b); return { r: a, v: b }; };
}

/** A running check fed with points of a path in time order. */
export class ClearWalk {
  least = Infinity;
  station: Body | null = null;
  /** The other ship (an obstacle's name) the path would come too near, if that was the breach. */
  ship: string | null = null;
  t = NaN;
  ok = true;
  private best = -Infinity;
  private readonly reach: number[];
  /** How fast the station's turning parts move at their rims (rings and spokes sweep past a point), m/s. */
  private readonly rim: number[];
  private readonly sr = vec3();
  private readonly sv = vec3();
  /** Other ships to keep clear of (her own fleet, ships lying in the roads, wrecks), each with its own best-so-far. */
  readonly obstacles: readonly Obstacle[];
  private readonly obBest: number[];
  constructor(readonly stations: readonly Body[], readonly margin = STATION_MARGIN, obstacles: readonly Obstacle[] = []) {
    this.obstacles = obstacles;
    this.obBest = obstacles.map(() => -Infinity);
    this.reach = stations.map((s) => stationReach(s));
    this.rim = stations.map((s) => (isCarrier(s) ? 0 : wheelRate(s) * s.def.radius));
  }

  /**
   * One point (relative to the stations' parent) at t, and the ship's velocity
   * there; returns how long a step to the next point is safe (sphere tracing in time), s.
   */
  point(t: number, r: Vec3, v: Vec3): number {
    let cmin = Infinity, step = 600;
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      stationState(st, t, this.sr, this.sv);
      const dx = r.x - this.sr.x, dy = r.y - this.sr.y, dz = r.z - this.sr.z;
      const d = Math.hypot(dx, dy, dz);
      const far = d - this.reach[i];
      const c = far > 2 * this.margin + 200 ? far : stationClearance(st, dx, dy, dz, t);
      // Within the rings' reach their rims move past at rim speed: step short enough that a spoke cannot jump the point.
      const vr = Math.max(0.1, Math.hypot(v.x - this.sv.x, v.y - this.sv.y, v.z - this.sv.z)) + (d < this.reach[i] + this.margin ? this.rim[i] : 0);
      step = Math.min(step, Math.max(0.2, (0.5 * Math.max(c, 5)) / vr));
      if (c < cmin) cmin = c;
      if (c < this.least) { this.least = c; if (this.ok) { this.station = st; this.t = t; } }
      if (this.ok && c < Math.min(this.margin, this.best) - 25) { this.ok = false; this.station = st; this.t = t; }
    }
    if (cmin > this.best) this.best = cmin;
    // Other ships: never back in closer than min(SHIP_MARGIN, the most she has been from each) past its hull.
    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i];
      const p = o.at(t);
      const c = Math.hypot(r.x - p.r.x, r.y - p.r.y, r.z - p.r.z) - o.reach;
      const vr = Math.max(0.1, Math.hypot(v.x - p.v.x, v.y - p.v.y, v.z - p.v.z));
      step = Math.min(step, Math.max(0.2, (0.5 * Math.max(c, 5)) / vr));
      if (this.ok && c < Math.min(SHIP_MARGIN, this.obBest[i]) - 10) { this.ok = false; this.t = t; this.station = null; this.ship = o.name; }
      if (c > this.obBest[i]) this.obBest[i] = c;
    }
    return step;
  }

  /** A coast from (r0, v0) at t0 to t1 round a body of mass mu. */
  coast(r0: Vec3, v0: Vec3, t0: number, t1: number, mu: number): void {
    const el = elementsFromState(r0, v0, mu, t0);
    const r = vec3(), v = vec3();
    let t = t0;
    for (let k = 0; k < 200000 && t <= t1; k++) {
      stateAt(el, mu, t, r, v);
      const dt = this.point(t, r, v);
      if (t >= t1) break;
      t = Math.min(t1, t + dt);
    }
  }

  result(): Clearance {
    return { least: this.least, station: this.station, t: this.t, ok: this.ok, ship: this.ship };
  }
}

/** What predictFrom gives (sim/ship.ts Patch), as far as the check needs it. */
export interface PathPatch {
  parent: Body;
  el: Elements;
  t0: number;
  t1: number;
  path?: Float32Array;
}

/**
 * A planned course (predictFrom's patches) against the stations round P, up
 * to tEnd: coasts traced finely near a station, burns at their traced points.
 */
export function courseClearance(patches: readonly PathPatch[], P: Body, tEnd: number, margin = STATION_MARGIN): Clearance {
  const walk = new ClearWalk(stationsRound(P), margin);
  if (!walk.stations.length) return walk.result();
  const r = vec3(), v = vec3();
  for (const p of patches) {
    if (p.t0 > tEnd) break;
    if (p.parent !== P) continue;
    const t1 = Math.min(p.t1, tEnd);
    if (p.path) {
      const n = p.path.length / 3;
      for (let i = 0; i < n; i++) {
        const t = p.t0 + ((p.t1 - p.t0) * i) / Math.max(1, n - 1);
        if (t > tEnd) break;
        r.x = p.path[3 * i]; r.y = p.path[3 * i + 1]; r.z = p.path[3 * i + 2];
        const j = Math.min(n - 1, i + 1), k = Math.max(0, j - 1), dt = ((p.t1 - p.t0) * (j - k)) / Math.max(1, n - 1);
        if (dt > 0) { v.x = (p.path[3 * j] - p.path[3 * k]) / dt; v.y = (p.path[3 * j + 1] - p.path[3 * k + 1]) / dt; v.z = (p.path[3 * j + 2] - p.path[3 * k + 2]) / dt; }
        walk.point(t, r, v);
      }
    } else {
      const el = p.el;
      let t = p.t0;
      for (let k = 0; k < 200000 && t <= t1; k++) {
        stateAt(el, P.def.mu, t, r, v);
        const dt = walk.point(t, r, v);
        if (t >= t1) break;
        t = Math.min(t1, t + dt);
      }
    }
  }
  return walk.result();
}

/**
 * A point to hold at (relative to the station's parent) moved out of every
 * station's keep-out: along the line from the nearest offending station's
 * centre until it is `need` m clear of its structure.
 */
export function clearHoldPoint(P: Body, p: Vec3, t: number, need = STATION_MARGIN): { r: Vec3; moved: number; station: Body | null } {
  let r = vec3(p.x, p.y, p.z), moved = 0, hit: Body | null = null;
  for (const st of stationsRound(P)) {
    const s = stationState(st, t).r;
    let d = sub(r, s);
    if (len(d) < 1) d = vec3(0, 0, 1);
    const u = unit(d);
    let k = len(d);
    for (let i = 0; i < 200 && stationClearance(st, u.x * k, u.y * k, u.z * k, t) < need; i++) k += 50;
    if (k > len(d) + 1e-6) {
      const r2 = add(s, mul(u, k));
      moved += len(sub(r2, r));
      r = r2;
      hit = st;
    }
  }
  return { r, moved, station: hit };
}

/** A hop planned: its burns (fixed in direction), when she arrives, its cost and its least clearance. */
export interface Hop {
  nodes: ManeuverNode[];
  t1: number;
  t2: number;
  dv: number;
  via: Vec3 | null;
  clear: Clearance;
}

export interface HopAsk {
  /** The body both are round. */
  P: Body;
  /** Her state relative to P at t0. */
  r0: Vec3;
  v0: Vec3;
  t0: number;
  /** Where to be, and how to move, at t (relative to P). */
  goal: (t: number) => { r: Vec3; v: Vec3 };
  /** Her drive's acceleration (to centre the arrival burn), m/s^2. */
  accel: number;
  /** Flight times to try, s. */
  times?: number[];
  /** Arrive no later than this. */
  by?: number;
  margin?: number;
  lead?: number;
  /** Filled with why candidates were turned down (for tests and messages). */
  why?: string[];
  /** Other ships to keep clear of. */
  obstacles?: readonly Obstacle[];
  /** The station whose roads these are (for waypoints round it); else the nearest round P. */
  station?: Body | null;
}

const TIMES = [300, 450, 600, 900, 1200, 1800, 2700];

/**
 * Two (or three, via a waypoint) burns from her state to the goal, clear of
 * every station round P by the margin, the cheapest such; null if none is
 * found.
 */
export function planHop(o: HopAsk): Hop | null {
  const mu = o.P.def.mu;
  const margin = o.margin ?? STATION_MARGIN;
  const lead = o.lead ?? HOP_LEAD;
  const stations = stationsRound(o.P);
  const t1 = o.t0 + lead;
  const el0 = elementsFromState(o.r0, o.v0, mu, o.t0);
  const r1 = vec3(), v1 = vec3();
  stateAt(el0, mu, t1, r1, v1);
  const normal = (r: Vec3, v: Vec3) => {
    const h = cross(r, v);
    return len(h) > 0 ? h : vec3(0, 0, 1);
  };
  const N = normal(r1, v1);
  const half = (dv: number) => 0.5 * dv / Math.max(1e-6, o.accel);
  const inertial = (t: number, dv: Vec3): ManeuverNode => ({ t, prograde: 0, normal: 0, radial: 0, inertial: dv });
  let best: Hop | null = null;
  const consider = (legs: { a: Vec3; ta: number; b: Vec3; tb: number; vb: Vec3 }[]) => {
    // Velocities on each leg, burns between them.
    const sols: { v1: Vec3; v2: Vec3 }[] = [];
    for (const L of legs) {
      // (Both move on round the body the while: the way round is hers, prograde. Near half an orbit apart
      // the transfer's plane is undefined: those flight times are left out below.)
      const s = lambert(L.a, L.b, L.tb - L.ta, mu, N);
      if (!s || !Number.isFinite(s.v1.x)) { o.why?.push('no transfer'); return; }
      sols.push(s);
    }
    const burns: { t: number; dv: Vec3 }[] = [{ t: legs[0].ta, dv: sub(sols[0].v1, v1) }];
    for (let i = 1; i < legs.length; i++) burns.push({ t: legs[i].ta, dv: sub(sols[i].v1, sols[i - 1].v2) });
    const last = legs[legs.length - 1];
    burns.push({ t: last.tb, dv: sub(last.vb, sols[sols.length - 1].v2) });
    const dv = burns.reduce((s, b) => s + len(b.dv), 0);
    // A hop is a few metres a second: anything more is the long way round (or no hop), and burns long enough to bend the path are not impulses.
    if (!(dv <= HOP_MOST_DV) || burns.some((b) => len(b.dv) / Math.max(1e-6, o.accel) > HOP_LONGEST_BURN)) { o.why?.push(`dv ${dv.toFixed(0)}`); return; }
    if (best && dv >= best.dv) return;
    const walk = new ClearWalk(stations, margin, o.obstacles ?? []);
    walk.coast(o.r0, o.v0, o.t0, t1, mu);
    legs.forEach((L, i) => walk.coast(L.a, sols[i].v1, L.ta, L.tb, mu));
    // And a few minutes held at the goal (it moves with the station: clear if the goal point is).
    const g = o.goal(last.tb + 300);
    walk.point(last.tb + 300, g.r, g.v);
    const clear = walk.result();
    if (!clear.ok) { o.why?.push(`${legs.length} legs ${legs[legs.length - 1].tb - legs[0].ta}s: ${clear.station?.def.name} at ${(clear.t - o.t0).toFixed(0)} s, least ${clear.least.toFixed(0)} m`); return; }
    const nodes = burns.filter((b) => len(b.dv) > 1e-3).map((b, i) => inertial(i === 0 ? b.t : b.t - half(len(b.dv)), b.dv));
    best = { nodes, t1, t2: last.tb, dv, via: legs.length > 1 ? legs[0].b : null, clear };
  };
  // Mean motion round P where she is: flight times near half an orbit (or a whole one) leave Lambert's plane undefined.
  const n0 = Math.sqrt(mu / len(r1) ** 3);
  const awkward = (T: number) => { const a = (n0 * T) % (2 * Math.PI); return Math.abs(a - Math.PI) < 0.35 || a < 0.02 || a > 2 * Math.PI - 0.35; };
  const times = (o.times ?? TIMES).filter((T) => (!o.by || t1 + T <= o.by) && !awkward(T));
  for (const T of times) {
    const t2 = t1 + T, g = o.goal(t2);
    consider([{ a: r1, ta: t1, b: g.r, tb: t2, vb: g.v }]);
  }
  if (best) return best;
  // Via waypoints beside the station: straight out from its centre through where she starts (off a port, its line
  // out is clear), and/or one above, below, outside, inside, ahead or behind it; each a burn.
  let st = o.station ?? null;
  if (!st) {
    let bd = Infinity;
    for (const s of stations) { const d = len(sub(stationState(s, t1).r, r1)); if (d < bd) { bd = d; st = s; } }
  }
  if (!st) return null;
  const S = stationState(st, t1);
  const R = stationReach(st) + margin + 1500;
  const up = unit(normal(S.r, S.v)), out = unit(S.r), ahead = unit(cross(up, out));
  const away = sub(r1, S.r);
  const leave = len(away) > 1 ? unit(away) : up;
  const dirs = [up, mul(up, -1), out, mul(out, -1), ahead, mul(ahead, -1)];
  // Lying against another ship (a wreck at the next port): leave away from her too.
  let shy = vec3();
  for (const ob of o.obstacles ?? []) {
    const p = ob.at(t1).r, d = sub(r1, p);
    if (len(d) < ob.reach + 3 * SHIP_MARGIN) shy = add(shy, unit(d));
  }
  const leaves = len(shy) > 0 ? [leave, unit(add(leave, unit(shy))), unit(add(leave, mul(unit(shy), 2)))] : [leave];
  const routes: { d: Vec3; at: number }[][] = [
    ...leaves.map((l) => [{ d: l, at: 0.5 }]), ...dirs.map((d) => [{ d, at: 0.5 }]),
    ...leaves.flatMap((l) => dirs.map((d) => [{ d: l, at: 0.3 }, { d, at: 0.65 }])),
  ];
  for (const T of times) {
    for (const route of routes) {
      const t2 = t1 + T, g = o.goal(t2);
      const legs: { a: Vec3; ta: number; b: Vec3; tb: number; vb: Vec3 }[] = [];
      let a = r1, ta = t1;
      for (const w of route) {
        const tw = t1 + w.at * T, Sw = stationState(st, tw);
        const p = add(Sw.r, mul(w.d, R));
        legs.push({ a, ta, b: p, tb: tw, vb: Sw.v });
        a = p; ta = tw;
      }
      legs.push({ a, ta, b: g.r, tb: t2, vb: g.v });
      consider(legs);
    }
  }
  return best;
}

/** A point beside station `st` (relative to its parent), `dist` m from its centre along `dir`, moving with it. */
export function besideStation(st: Body, dir: Vec3, dist: number): (t: number) => { r: Vec3; v: Vec3 } {
  const u = unit(dir);
  return (t) => { const s = stationState(st, t); return { r: add(s.r, mul(u, dist)), v: s.v }; };
}

/** The nearest station round P to point r at t, and its distance from the centre, m. */
export function nearestStation(P: Body, r: Vec3, t: number): { station: Body; d: number } | null {
  let best: { station: Body; d: number } | null = null;
  for (const s of stationsRound(P)) {
    const d = len(sub(r, stationState(s, t).r));
    if (!best || d < best.d) best = { station: s, d };
  }
  return best;
}

/**
 * A massless Body on the orbit through (r, v) round P at t (one per P, reused):
 * Ship.holdStation(b, 0) at any time puts her on that orbit, so that she is at
 * (r, v) at t exactly. Holding a point that moves with a station (not on an
 * orbit of its own) is a fresh fit each frame, for the time the frame ends.
 */
const pointBodies = new Map<Body, Body>();
export function pointBody(P: Body, r: Vec3, v: Vec3, t: number): Body {
  const def = { id: 'hold:point', name: 'hold point', kind: 'ship' as const, parent: P.def.id, mu: 0, radius: 1, color: 0xffffff, elements: elementsFromState(r, v, P.def.mu, t) };
  let b = pointBodies.get(P);
  if (!b) { b = { def, parent: P, children: [], orbitMu: P.def.mu, soi: 0, pos: vec3(), vel: vec3(), relPos: vec3(), relVel: vec3() }; pointBodies.set(P, b); }
  b.def = def;
  Object.assign(b.relPos, r);
  Object.assign(b.relVel, v);
  return b;
}
