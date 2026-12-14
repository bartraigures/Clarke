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
import { stationClearance } from './collision';
import { stationReach } from './porttrack';
import type { ManeuverNode } from './ship';
import type { Body } from './system';

/** Kept between a ship's path and any station's structure, m. */
export const STATION_MARGIN = 500;
/** Within this of a station, the meeting is flown as a hop in its roads (not a transfer), m. */
export const HOP_RANGE = 60e3;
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
}

/** A running check fed with points of a path in time order. */
export class ClearWalk {
  least = Infinity;
  station: Body | null = null;
  t = NaN;
  ok = true;
  private best = -Infinity;
  private readonly reach: number[];
  private readonly sr = vec3();
  private readonly sv = vec3();
  constructor(readonly stations: readonly Body[], readonly margin = STATION_MARGIN) {
    this.reach = stations.map((s) => stationReach(s));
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
      const vr = Math.max(0.1, Math.hypot(v.x - this.sv.x, v.y - this.sv.y, v.z - this.sv.z));
      step = Math.min(step, Math.max(0.2, (0.5 * Math.max(c, 5)) / vr));
      if (c < cmin) cmin = c;
      if (c < this.least) { this.least = c; if (this.ok) { this.station = st; this.t = t; } }
      if (this.ok && c < Math.min(this.margin, this.best) - 25) { this.ok = false; this.station = st; this.t = t; }
    }
    if (cmin > this.best) this.best = cmin;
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
    return { least: this.least, station: this.station, t: this.t, ok: this.ok };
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
      const s = lambert(L.a, L.b, L.tb - L.ta, mu, N);
      if (!s || !Number.isFinite(s.v1.x)) return;
      sols.push(s);
    }
    const burns: { t: number; dv: Vec3 }[] = [{ t: legs[0].ta, dv: sub(sols[0].v1, v1) }];
    for (let i = 1; i < legs.length; i++) burns.push({ t: legs[i].ta, dv: sub(sols[i].v1, sols[i - 1].v2) });
    const last = legs[legs.length - 1];
    burns.push({ t: last.tb, dv: sub(last.vb, sols[sols.length - 1].v2) });
    const dv = burns.reduce((s, b) => s + len(b.dv), 0);
    if (best && dv >= best.dv) return;
    const walk = new ClearWalk(stations, margin);
    walk.coast(o.r0, o.v0, o.t0, t1, mu);
    legs.forEach((L, i) => walk.coast(L.a, sols[i].v1, L.ta, L.tb, mu));
    // And a few minutes held at the goal (it moves with the station: clear if the goal point is).
    const g = o.goal(last.tb + 300);
    walk.point(last.tb + 300, g.r, g.v);
    const clear = walk.result();
    if (!clear.ok) return;
    const nodes = burns.filter((b) => len(b.dv) > 1e-3).map((b, i) => inertial(i === 0 ? b.t : b.t - half(len(b.dv)), b.dv));
    best = { nodes, t1, t2: last.tb, dv, via: legs.length > 1 ? legs[0].b : null, clear };
  };
  const times = (o.times ?? TIMES).filter((T) => !o.by || t1 + T <= o.by);
  for (const T of times) {
    const t2 = t1 + T, g = o.goal(t2);
    consider([{ a: r1, ta: t1, b: g.r, tb: t2, vb: g.v }]);
  }
  if (best) return best;
  // Via a waypoint beside the station: out, above, below, ahead, behind, either side.
  let st = o.station ?? null;
  if (!st) {
    let bd = Infinity;
    for (const s of stations) { const d = len(sub(stationState(s, t1).r, r1)); if (d < bd) { bd = d; st = s; } }
  }
  if (!st) return null;
  const S = stationState(st, t1);
  const R = stationReach(st) + margin + 1500;
  const up = unit(normal(S.r, S.v)), out = unit(S.r), ahead = unit(cross(up, out));
  const dirs = [up, mul(up, -1), out, mul(out, -1), ahead, mul(ahead, -1)];
  for (const T of times) {
    for (const d of dirs) {
      for (const share of [0.5]) {
        const tw = t1 + share * T, t2 = t1 + T;
        const Sw = stationState(st, tw);
        const w = add(Sw.r, mul(d, R));
        const g = o.goal(t2);
        consider([{ a: r1, ta: t1, b: w, tb: tw, vb: Sw.v }, { a: w, ta: tw, b: g.r, tb: t2, vb: g.v }]);
      }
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
