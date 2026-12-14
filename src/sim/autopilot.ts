// Automatic course plotting. Given a destination, plan the burns for the next
// leg of the journey. The caller arms the plan and asks again when the leg
// has been flown, until the answer is 'arrived'.
//
// Method: a grid search over departure time and flight time using Lambert's
// problem finds a cheap transfer; a shooting method (Newton's method on the
// real finite-burn simulation) then corrects the departure burn until the
// ship actually passes through the aim point; a second burn at the far end
// captures into a parking orbit, or matches velocity with a station.
import { reachOf } from './carrier';
import {
  apoapsis, elementsFromState, meanMotion, periapsis, period, stateAt, timeAtMeanAnomaly, timeAtRadius, vec3,
  type Elements, type Vec3,
} from './kepler';
import { lambert } from './lambert';
import { airTopRadius } from './aero';
import { airDip, airDipText, airMargin, airSafeRadius } from './airsafe';
import { lowestHeight } from './spheroid';
import { lowestOrbit, lowestOrbitRadius } from './loworbit';
import { orbitMeetsBand, patchCrossings, ringDip, ringDipText, ringHazard, type RingHazard } from './ringsafe';
import {
  exitFrame, flyBurn, ignitionTime, nodeFromDeltaV, nodeMagnitude, predictFrom, simulateBurn,
  type FlightState, type ManeuverNode, type Patch, type Ship,
} from './ship';
import { isUnbound, isVisitor, VISITOR_STANDOFF } from './rama';
import type { Body } from './system';
import type { BodyDef } from './sol';
import { nextPass, passesOver, planOverfly, siteDir, type OverflyIncl, type OverflyPick, type OverflySite } from './overfly';

/**
 * fast: burn continuously, flip half way, brake into orbit (days, heavy on propellant).
 * now: an economical coasting transfer leaving at once (months, nearly free).
 * cheapest: the same, but waiting for the best launch window.
 */
export type PlanMode = 'fast' | 'now' | 'cheapest';

export interface LegPlan {
  status: 'planned' | 'arrived' | 'failed';
  message: string;
  nodes: ManeuverNode[];
  /** A leg flown before the journey proper (a climb clear of the air): a wait for a launch window still comes after it. */
  prelude?: boolean;
}

const DAY = 86400;
const YEAR = 365.25 * DAY;
/** Time allowed between plotting a course and the earliest ignition, s. */
const LEAD = 600;
/** Orbits rounder than this count as "in orbit" rather than "passing through". */
const SETTLED_E = 0.25;
/** Orbits rounder than this are what the autopilot leaves you in at a planet or moon. */
const ROUND_E = 0.02;
/** Close and slow enough to a station to hold position beside it: m, m/s. */
const HOLD_GAP = 10e3, HOLD_SPEED = 2;

/**
 * Radius of the low parking orbit the autopilot aims for around a body:
 * 1.1 R + 100 km (closer in for a body with a small sphere of influence),
 * and always above its air (aero.ts air top, plus 50 km, 2% of the radius or
 * airsafe.ts's margin, a tenth of the air's depth, whichever is most):
 * Titan's parking orbit was 357 km up, deep in its air; Pluto's 219 km.
 */
export const parkingRadius = (b: Body) => {
  const top = airTopRadius(b.def);
  const base = Math.min(b.def.radius * 1.1 + 100e3, Math.max(0.3 * b.soi, 1.06 * b.def.radius));
  const low = top > 0 ? Math.max(base, top + Math.max(airMargin(b.def), 50e3, 0.02 * b.def.radius)) : base;
  return Math.max(low, ringClear(b));
};

/** The rings' guard (ringsafe.ts): `on` false plans as before it (for tests comparing the two). */
export const RING_GUARD = { on: true };

/**
 * Round a ringed world (ringsafe.ts), the lowest radius an approach may come
 * in to: just outside the rings' keep-out band, whose ice wrecks a ship
 * crossing it at orbital speed. A pass aimed lower must cross the ring plane
 * somewhere between its low point and infinity, most often in the rings (the
 * owner's Packet, wrecked in the A ring). Orbits below the rings are reached
 * from there, by burns at the ring plane's nodes (planReshape). 0 without rings.
 */
const ringClear = (b: Body) => {
  const H = b.soi > 0 && RING_GUARD.on ? ringHazard(b.def) : null;
  return H && H.clear > 0 ? Math.min(H.clear, 0.6 * b.soi) : 0;
};

/**
 * Below this height a path counts as hitting the body: 2% of its radius, or
 * nine tenths of the lowest safe orbit (loworbit.ts) where that is lower (the
 * Moon: an arrival asked at its lowest safe 20 km must not count as a hit).
 */
const hitHeight = (def: BodyDef) => Math.min(0.02 * def.radius, 0.9 * lowestOrbit(def).height);

/** How the player wants to end up at the destination. */
export interface Arrival {
  /** At a planet or moon: height of the orbit's low point above the surface, m. */
  altitude?: number;
  /** Height of the orbit's high point, m. Omitted or lower than altitude: a circular orbit. */
  apoapsis?: number;
  /** At a station: how far behind it on its orbit to stop, m. */
  standoff?: number;
  /** Arrive by then at the latest (s): a ship whose path leaves this orbit then (sim/npcmeet.ts). */
  by?: number;
  /**
   * What an hour of the trip is worth against delta-v when choosing a
   * transfer, m/s per hour (default 1). A pushed rock (sim/pairpilot.ts),
   * whose delta-v is dear and whose time is cheap, asks for less.
   */
  timeCost?: number;
  /**
   * At a planet or moon: line the orbit up so its ground track passes over
   * this point (sim/overfly.ts), after reaching the height asked for: a plane
   * change at a node, timed so the turning body brings the point under her.
   */
  overfly?: OverflySite & {
    incl?: OverflyIncl;
    /** Which pass (overfly.ts OverflyPick; default 'auto'). */
    pick?: OverflyPick;
    /** Line up for a lander's descent, not the overflight (OverflyOptions.aimEarly), s; asked of her as she is when the leg is planned. */
    aimEarly?: (ship: Ship) => number;
  };
}

/** How far from a station's (or small moon's) surface the autopilot stops, m. It never aims at the thing itself. */
let standoff = 2000;
/** Arrival.by for the plan in hand: transfers to a small target arriving later are not considered. */
let latest = Infinity;
/** Arrival.timeCost for the plan in hand: m/s an hour of waiting and flying is charged in choosing a transfer. */
let timeCost = 1;
/** Arrival.timeCost was asked for (a pushed rock): transfers between worlds are then charged for their flight time too. */
let timeAsked = false;

/** The stand-off the autopilot keeps from b when asked for `asked`: never under 200 m, nor under 5 km from a visitor's spinning hull. */
export const standoffFor = (b: Body, asked = 2000) => Math.max(isVisitor(b) ? VISITOR_STANDOFF : 200, asked);
/**
 * Where to stop beside G: the point this far behind it on its own orbit. On an
 * unbound orbit, that far behind at its speed far out (Ship.holdStation does the same).
 */
function berth(G: Body, t: number): { r: Vec3; v: Vec3 } {
  const e = G.def.elements!;
  const r = vec3(), v = vec3();
  stateAt({ ...e, M0: e.M0 - (berthSide * (reachOf(G) + standoff)) / (e.e >= 1 ? Math.abs(e.a) : e.a) }, G.orbitMu, t, r, v);
  return { r, v };
}

/**
 * Which side of a station the berth is on: 1 behind it on its orbit, -1 ahead.
 * Both are points on its own orbit, where a ship stays put beside it. The
 * planner picks, per station, the side whose approach keeps clear of the
 * structure: a ship coming in from ahead would otherwise fly through the
 * station to reach a berth behind it (seen at High Dock).
 */
let berthSide = 1;
const berthSides = new Map<Body, number>();
/** The signed distance to give Ship.holdStation for the berth the autopilot chose at `G` (negative: ahead of it). */
export function berthBehind(G: Body, gap: number): number {
  return (berthSides.get(G) ?? 1) * gap;
}

/** Closest the planned path comes to G's centre, m (sampling coasts and the traced burns). */
function clearanceOf(ship: Ship, G: Body, nodes: ManeuverNode[]): number {
  let best = Infinity;
  const g = vec3(), gv = vec3(), r = vec3(), v = vec3();
  const tEnd = (nodes.length ? Math.max(...nodes.map((n) => n.t)) : ship.t) + 6 * 3600;
  for (const p of predictFrom({ parent: ship.parent, el: ship.el, t: ship.t }, nodes, ship.accel)) {
    if (p.parent !== G.parent || p.t0 > tEnd) continue;
    const t1 = Math.min(p.t1, tEnd);
    if (p.path) {
      const n = p.path.length / 3;
      for (let i = 0; i < n; i++) {
        const t = p.t0 + ((p.t1 - p.t0) * i) / Math.max(1, n - 1);
        stateAt(G.def.elements!, G.orbitMu, t, g, gv);
        best = Math.min(best, Math.hypot(p.path[3 * i] - g.x, p.path[3 * i + 1] - g.y, p.path[3 * i + 2] - g.z));
      }
    } else {
      // Fine enough steps that a pass at orbital speed cannot hide between them (~1 s near the station).
      const steps = Math.min(20000, Math.max(200, Math.ceil(t1 - p.t0)));
      for (let i = 0; i <= steps; i++) {
        const t = p.t0 + ((t1 - p.t0) * i) / steps;
        stateAt(p.el, p.parent.def.mu, t, r, v);
        stateAt(G.def.elements!, G.orbitMu, t, g, gv);
        best = Math.min(best, Math.hypot(r.x - g.x, r.y - g.y, r.z - g.z));
      }
    }
  }
  return best;
}

/** The orbit asked for at the final destination, while a leg is being planned. */
let wanted: { body: Body; rp: number; ra: number; overfly?: Arrival['overfly'] } | null = null;
/** Radius the autopilot aims for around a body: the player's choice at the destination, a low parking orbit elsewhere. */
const park = (b: Body) => (wanted && wanted.body === b ? Math.max(wanted.rp, ringClear(b)) : parkingRadius(b));


// ---------- small vector helpers (allocating; this code is not per-frame) ----------
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / len(a));
/** Rotate v (perpendicular to unit axis h) by angle about h. */
const rotate = (v: Vec3, h: Vec3, angle: number) => add(mul(v, Math.cos(angle)), mul(cross(h, v), Math.sin(angle)));

function stateOf(parent: Body, el: Elements, t: number): { r: Vec3; v: Vec3 } {
  const r = vec3(), v = vec3();
  stateAt(el, parent.def.mu, t, r, v);
  return { r, v };
}

/** State of a body relative to its own parent. */
function bodyState(b: Body, t: number): { r: Vec3; v: Vec3 } {
  const r = vec3(), v = vec3();
  stateAt(b.def.elements!, b.orbitMu, t, r, v);
  return { r, v };
}

/** Delta-v to go from a hyperbolic approach at v-infinity to a circular orbit of radius rp. */
const captureCost = (vinf: number, mu: number, rp: number) => Math.sqrt(vinf * vinf + (2 * mu) / rp) - Math.sqrt(mu / rp);
/** How far off-centre to aim so that gravity pulls the flyby in to periapsis rp. */
const impactParameter = (rp: number, vinf: number, mu: number) => rp * Math.sqrt(1 + (2 * mu) / (rp * vinf * vinf));

const failed = (message: string): LegPlan => ({ status: 'failed', message, nodes: [] });
const planned = (message: string, nodes: ManeuverNode[]): LegPlan => ({ status: 'planned', message, nodes });

function fmtT(s: number): string {
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 86400 * 2) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} d`;
}
const fmtV = (v: number) => `${(v / 1000).toFixed(2)} km/s`;

// ---------- shooting ----------
type Start = { parent: Body; el: Elements; t: number };
/** Where the ship is at the target time, in the target frame, after flying a burn. */
type Propagate = (el: Elements, tEnd: number) => { r: Vec3; v: Vec3 } | null;

function solve3(c0: Vec3, c1: Vec3, c2: Vec3, b: Vec3): Vec3 | null {
  const det = dot(c0, cross(c1, c2));
  if (!Number.isFinite(det) || det === 0) return null;
  return vec3(dot(b, cross(c1, c2)) / det, dot(c0, cross(b, c2)) / det, dot(c0, cross(c1, b)) / det);
}

/**
 * Adjust a burn at tNode, starting from the guess dv0, until the ship passes
 * through `aim` at the target time. Returns the burn and the remaining miss.
 * Steered (airGuard), the node may be moved a little round the orbit first
 * (steeredGuess): the burn returned carries its own time.
 */
function shoot(
  start: Start, accel: number, tNode: number, dv0: Vec3, aim: Vec3, propagate: Propagate, tol: number, again = false,
): { node: ManeuverNode; dv: Vec3; miss: number; state: { r: Vec3; v: Vec3 } } | null {
  // (`again`: the guess is an earlier shot's answer, steered already.)
  if (steering && !again) ({ tNode, dv: dv0 } = steeredGuess(start, accel, tNode, dv0));
  const at = stateOf(start.parent, start.el, tNode);
  const evalAt = (dv: Vec3) => {
    const node: ManeuverNode = nodeFromDeltaV(at.r, at.v, dv, tNode);
    if (steering) node.steer = true;
    const b = simulateBurn(start.parent, start.el, node, accel, start.t);
    const state = propagate(b.el, b.tEnd);
    return state ? { node, state, err: sub(state.r, aim) } : null;
  };
  let x = dv0;
  let cur = evalAt(x);
  if (!cur) return null;
  const h = 0.02; // m/s
  for (let it = 0; it < 25 && len(cur.err) > tol; it++) {
    const cols: Vec3[] = [];
    for (const axis of [vec3(h, 0, 0), vec3(0, h, 0), vec3(0, 0, h)]) {
      const e = evalAt(add(x, axis));
      if (!e) return null;
      cols.push(mul(sub(e.err, cur.err), 1 / h));
    }
    let step = solve3(cols[0], cols[1], cols[2], mul(cur.err, -1));
    if (!step) return null;
    const cap = 0.5 * len(x) + 20;
    if (len(step) > cap) step = mul(step, cap / len(step));
    let better = null;
    for (let k = 0, s = 1; k < 10 && !better; k++, s /= 2) {
      const xt = add(x, mul(step, s));
      const e = evalAt(xt);
      if (e && len(e.err) < len(cur.err)) better = { x: xt, e };
    }
    if (!better) break;
    x = better.x;
    cur = better.e;
  }
  return { node: cur.node, dv: x, miss: len(cur.err), state: cur.state };
}

/**
 * Which way an orbit is turned round its world, in the plane normal to h:
 * an escape's way out (its asymptote), else the direction of its low point.
 * Null for an orbit too round to say.
 */
function wayOut(parent: Body, el: Elements, t: number, h: Vec3): Vec3 | null {
  const mu = parent.def.mu, s = stateOf(parent, el, t);
  const r = len(s.r);
  const e = mul(sub(mul(s.r, dot(s.v, s.v) - mu / r), mul(s.v, dot(s.r, s.v))), 1 / mu);
  const em = len(e);
  if (em < 0.05) return null;
  return em > 1 ? rotate(mul(e, 1 / em), h, Math.acos(-1 / em)) : e;
}

/**
 * A steered burn (ship.ts ManeuverNode.steer) leaves her on a different orbit
 * from the same burn fixed in direction: climbing, not sagging, she gains a
 * little more or less energy, and the orbit it makes (an escape's way out
 * with it) is turned a few degrees. The guesses the legs make are for burns
 * fixed in direction, so first scale the burn to give the fixed burn's
 * energy, then move the node on round the orbit by the angle between the
 * two, its burn turned with it, before shooting: otherwise, aimed months
 * ahead, the shooting starts too far off to close.
 */
function steeredGuess(start: Start, accel: number, tNode: number, dv: Vec3): { tNode: number; dv: Vec3 } {
  if (!(start.el.e < 1)) return { tNode, dv };
  const P = start.parent, n = meanMotion(start.el.a, P.def.mu);
  const at = stateOf(P, start.el, tNode);
  const h = unit(cross(at.r, at.v));
  const node = (k: number): ManeuverNode => nodeFromDeltaV(at.r, at.v, mul(dv, k), tNode);
  const f = simulateBurn(P, start.el, node(1), accel, start.t);
  if (f.parent !== P) return { tNode, dv };
  const steered = (k: number) => simulateBurn(P, start.el, { ...node(k), steer: true }, accel, start.t);
  // Energy as 1/a (negative for an escape), matched by the secant method on the burn's size.
  let k0 = 1, s0 = steered(1);
  if (s0.parent !== P) return { tNode, dv };
  let g0 = 1 / s0.el.a - 1 / f.el.a;
  let k1 = 1.02, s1 = steered(k1), g1 = 1 / s1.el.a - 1 / f.el.a;
  for (let it = 0; it < 8 && s1.parent === P && Math.abs(g1) > 1e-4 / start.el.a && g1 !== g0; it++) {
    const k2 = Math.min(1.5, Math.max(0.67, k1 - (g1 * (k1 - k0)) / (g1 - g0)));
    k0 = k1; g0 = g1;
    k1 = k2; s1 = steered(k1); g1 = 1 / s1.el.a - 1 / f.el.a;
  }
  if (s1.parent !== P) return { tNode, dv };
  const ef = wayOut(P, f.el, f.tEnd, h), es = wayOut(P, s1.el, s1.tEnd, h);
  if (!ef || !es) return { tNode, dv: mul(dv, k1) };
  const turn = Math.atan2(dot(cross(es, ef), h), dot(es, ef));
  if (!Number.isFinite(turn)) return { tNode, dv };
  // On a round orbit, the same burn a little later is the same burn turned by the angle she has moved through.
  return { tNode: tNode + turn / n, dv: rotate(mul(dv, k1), h, turn) };
}

/** Stay in the same frame and coast to time t2. */
const coastTo = (parent: Body, t2: number): Propagate => (el, tEnd) => {
  if (tEnd >= t2) return null;
  return stateOf(parent, el, t2);
};

/** Climb out of P's sphere of influence, then coast in its parent's frame to time t2. */
const escapeTo = (P: Body, t2: number): Propagate => (el, tEnd) => {
  if (apoapsis(el) <= P.soi) return null;
  const tx = timeAtRadius(el, P.def.mu, P.soi, tEnd, false);
  if (tx === null || tx >= t2) return null;
  const s = stateOf(P, el, tx);
  exitFrame(P, s.r, s.v, tx);
  return stateOf(P.parent!, elementsFromState(s.r, s.v, P.parent!.def.mu, tx), t2);
};

/**
 * Finish a transfer whose first burn is roughly known: aim it properly at G
 * and add the arrival burn. G is reached in the frame `propagate` works in,
 * at time t2, with approach velocity (relative to G) of about vinf.
 */
function aimedTransfer(
  start: Start, accel: number, tNode: number, dv0: Vec3, t2: number, G: Body, vinf: Vec3,
  propagate: Propagate, tol: number,
): ManeuverNode[] | null {
  const nodes = aimTransfer(start, accel, tNode, dv0, t2, G, vinf, propagate, tol);
  // Never hand back a plan that runs into something on the way.
  if (nodes && predictFrom(start, nodes, accel).some((p) => p.end === 'impact')) return null;
  return nodes;
}

function aimTransfer(
  start: Start, accel: number, tNode: number, dv0: Vec3, t2: number, G: Body, vinf: Vec3,
  propagate: Propagate, tol: number,
): ManeuverNode[] | null {
  const g = G.soi > 0 ? bodyState(G, t2) : berth(G, t2);

  if (!(G.soi > 0)) {
    // A station: arrive at the berth beside it, then match its velocity.
    const s = shoot(start, accel, tNode, dv0, g.r, propagate, tol);
    if (!s || s.miss > 50 * tol) return null;
    return [s.node, nodeFromDeltaV(s.state.r, s.state.v, sub(g.v, s.state.v), t2)];
  }

  // A body with gravity: aim to one side so the flyby's closest approach is at
  // the parking radius, then brake into a circle there.
  let rpWant = park(G);
  const speed = len(vinf);
  const side = unit(cross(vinf, unit(cross(g.r, g.v)))); // gives a prograde pass

  if ((speed * speed) / (2 * accel) > 0.5 * rpWant && G.def.mu / (rpWant * rpWant) < 0.05 * accel) {
    // A small world approached fast: braking takes far longer than the flyby,
    // so swinging round it will not do. Instead come to a stop beside it, as
    // with a station, but finishing at orbital speed at the parking height.
    // Stop with some room to spare; the orbit is trimmed to the height asked for afterwards.
    const rStop = Math.max(rpWant, Math.min(1.5 * G.def.radius, 0.6 * G.soi));
    const fine = Math.min(tol, 0.03 * rStop);
    const s = shoot(start, accel, tNode, dv0, add(g.r, mul(side, rStop)), propagate, fine);
    if (!s || s.miss > 3 * fine) return null;
    const rel = sub(s.state.v, g.v);
    const along = unit(sub(rel, mul(side, dot(rel, side))));
    const dv2 = sub(add(g.v, mul(along, Math.sqrt(G.def.mu / rStop))), s.state.v);
    // Fixed direction, timed so the burn straddles the arrival point.
    return [s.node, { t: t2 - len(dv2) / accel / 2, prograde: 0, normal: 0, radial: 0, inertial: dv2 }];
  }

  // The pass and the capture burn must stay clear of G's air (airsafe.ts): the
  // flyby can come in a little low, and a long capture burn centred on the low
  // point sinks her below it. If they would dip, aim the pass higher by the
  // shortfall and try again.
  const safe = airSafeRadius(G.def);
  let dv = dv0, again = false;
  for (let tries = 0; tries < 4; tries++) {
    let b = impactParameter(rpWant, speed, G.def.mu);
    let best: { node: ManeuverNode; el: Elements } | null = null;
    for (let outer = 0; outer < 7; outer++) {
      const s = shoot(start, accel, tNode, dv, add(g.r, mul(side, b)), propagate, tol, again);
      if (!s) break;
      dv = s.dv;
      tNode = s.node.t;
      again = true;
      const leg = predictFrom(start, [s.node], accel).find((p) => p.planned && p.end !== 'burn' && p.parent === G);
      if (!leg) break;
      best = { node: s.node, el: leg.el };
      const rp = periapsis(leg.el);
      // (Never low into the air: within 2% of the pass asked, and above the air's margin.)
      if (Math.abs(rp / rpWant - 1) < 0.02 && !(rp < safe)) break;
      b *= impactParameter(rpWant, speed, G.def.mu) / impactParameter(rp, speed, G.def.mu);
    }
    if (!best || lowestHeight(G.def, best.el, G.def.mu) < hitHeight(G.def) || Math.abs(periapsis(best.el) / rpWant - 1) > 0.25) return null;
    const nodes = [best.node, circulariseAtPeriapsis(G, best.el, -Infinity)!];
    if (!(safe > 0)) return nodes;
    const dip = airDip(predictFrom(start, nodes, accel).filter((p) => p.parent === G), { margin: 0.5 });
    if (!dip) return nodes;
    rpWant += dip.asked - dip.over + 0.5 * airMargin(G.def);
  }
  return null;
}

/** A retrograde burn at the next periapsis that leaves a circular orbit. Null if periapsis has passed. */
function circulariseAtPeriapsis(parent: Body, el: Elements, tNow: number): ManeuverNode | null {
  const mu = parent.def.mu;
  const rp = periapsis(el);
  const t = el.e < 1
    ? timeAtMeanAnomaly(el, mu, 0, Math.max(tNow, el.epoch - 0.75 * period(el.a, mu)))
    : el.epoch - el.M0 / meanMotion(el.a, mu);
  if (t < tNow) return null;
  const dv = Math.sqrt((mu * (1 + el.e)) / rp) - Math.sqrt(mu / rp);
  return { t, prograde: -dv, normal: 0, radial: 0 };
}

// ---------- the legs ----------

/** Ship and G both orbit the same body: a direct transfer. */
function planDirect(ship: Ship, G: Body): LegPlan {
  const P = ship.parent, mu = P.def.mu;
  const start: Start = { parent: P, el: ship.el, t: ship.t };
  const Ge = G.def.elements!;
  let window: number, tofOf: (j: number, NF: number) => number;
  if (isUnbound(G) || ship.el.e >= 1) {
    // Something passing through, or a ship not in orbit: no periods or windows to speak of.
    // Leave within a month, on any flight from six hours to five months.
    window = 30 * DAY;
    tofOf = (j, NF) => 6 * 3600 * Math.pow(600, j / (NF - 1));
  } else {
    const Ps = period(ship.el.a, mu), Pg = period(Ge.a, G.orbitMu);
    const hohmann = Math.PI * Math.sqrt(((ship.el.a + Ge.a) / 2) ** 3 / mu);
    const synodic = Math.abs(Ps - Pg) < 1e-6 * Ps ? Ps : 1 / Math.abs(1 / Ps - 1 / Pg);
    window = Math.min(synodic, 30 * Ps);
    tofOf = (j, NF) => hohmann * (0.3 + (1.4 * j) / (NF - 1));
  }
  const tMin = ship.t + LEAD;
  const now = stateOf(P, ship.el, ship.t);
  const h = unit(cross(now.r, now.v));
  const rpWant = park(G);

  type Cand = { i: number; j: number; t1: number; tof: number; dv: Vec3; vinf: Vec3; cost: number };
  const found: Cand[] = [];
  const NT = 160, NF = 30;
  for (let i = 0; i < NT; i++) {
    const t1 = tMin + (window * i) / NT;
    const s = stateOf(P, ship.el, t1);
    for (let j = 0; j < NF; j++) {
      const tof = tofOf(j, NF);
      if (t1 + tof > latest) continue;
      const g = bodyState(G, t1 + tof);
      const L = lambert(s.r, g.r, tof, mu, h);
      if (!L) continue;
      // Reject transfers that dive into the body we are leaving.
      if (dot(s.r, L.v1) < 0 && lowestHeight(P.def, elementsFromState(s.r, L.v1, mu, t1), mu) < 50e3) continue;
      // Steered (airGuard: a long burn from low over the air), only paths that leave climbing: one that
      // heads down first has her burn steering her down into the air too.
      if (steering && dot(s.r, L.v1) < 0) continue;
      const dv = sub(L.v1, s.v), vinf = sub(L.v2, g.v);
      // Delta-v, plus a small charge for waiting (1 m/s an hour) so that a
      // slightly cheaper burn days away does not beat a good one now.
      const cost = len(dv) + (G.soi > 0 ? captureCost(len(vinf), G.def.mu, rpWant) : len(vinf)) + ((t1 - tMin + tof) / 3600) * timeCost;
      found.push({ i, j, t1, tof, dv, vinf, cost });
    }
  }
  if (!found.length) return failed(`No transfer to ${G.def.name} found`);
  found.sort((a, b) => a.cost - b.cost);

  // Aim within a kilometre; at something small with a near berth (one of your own ships), within a quarter of the berth's distance.
  const tol = G.soi > 0 ? 1e3 : Math.min(1e3, 0.25 * (reachOf(G) + standoff));
  // The cheapest; steered, the next few cheapest too (not near neighbours of one tried). Unsteered, the next few only
  // if the cheapest will not close (a slow ship, such as a laden whaler at 0.14 g, often cannot close the first).
  const tried: Cand[] = [];
  const kept = new Picks();
  for (const best of found) {
    if (tried.length >= 4) break;
    if (tried.some((q) => Math.abs(q.i - best.i) + Math.abs(q.j - best.j) < 4)) continue;
    tried.push(best);
    const t2 = best.t1 + best.tof;
    const nodes = aimedTransfer(start, ship.accel, best.t1, best.dv, t2, G, best.vinf, coastTo(P, t2), tol);
    if (nodes && kept.add(nodes, t2 - tMin, `To ${G.def.name}: burn in ${fmtT(nodes[0].t - ship.t)}, ${fmtT(best.tof)} flight, ${fmtV(nodes.reduce((s, n) => s + nodeMagnitude(n), 0))}`)) break;
  }
  if (kept.best) return kept.best;
  return failed(`Could not converge on a transfer to ${G.def.name}`);
}

/**
 * When, near time t, the ship should burn prograde so that it leaves its
 * (near-circular) parking orbit along the direction of vinf. Returns the node
 * time and a first guess at the burn.
 */
function escapeBurnGuess(ship: Ship, t: number, vinf: Vec3): { tNode: number; dv: Vec3 } {
  const P = ship.parent, mu = P.def.mu;
  const s = stateOf(P, ship.el, t);
  const h = unit(cross(s.r, s.v));
  const speed = len(vinf);
  const r0 = len(s.r);
  // Asymptote direction projected into the parking orbit's plane.
  const sp = unit(sub(vinf, mul(h, dot(vinf, h))));
  // The burn point is the hyperbola's periapsis, which sits this far before the asymptote.
  const e = 1 + (r0 * speed * speed) / mu;
  const periDir = rotate(sp, h, -Math.acos(-1 / e));
  const rHat = unit(s.r);
  let phi = Math.atan2(dot(cross(rHat, periDir), h), dot(rHat, periDir));
  if (phi < 0) phi += 2 * Math.PI;
  const tNode = t + phi / meanMotion(ship.el.a, mu);
  // From that point, the one velocity whose hyperbola has exactly the wanted
  // asymptote, out-of-plane part included (Battin's departure formula).
  const at = stateOf(P, ship.el, tNode);
  const rN = unit(at.r), sN = unit(vinf);
  const D = Math.sqrt(1 + (4 * mu) / (len(at.r) * speed * speed * (1 + dot(rN, sN))));
  const need = mul(add(mul(sN, D + 1), mul(rN, D - 1)), speed / 2);
  return { tNode, dv: sub(need, at.v) };
}

/**
 * True cost of leaving a circular parking orbit (normal h, radius r0) along
 * vinf with one burn. Unlike the textbook figure this includes the plane
 * change needed when vinf does not lie in the parking orbit's plane, which at
 * orbital speed is expensive and often decides which launch window is best.
 */
function departureCost(h: Vec3, r0: number, mu: number, vinf: Vec3): number {
  const speed = len(vinf);
  const sp = unit(sub(vinf, mul(h, dot(vinf, h))));
  const e = 1 + (r0 * speed * speed) / mu;
  const rN = rotate(sp, h, -Math.acos(-1 / e));
  const sN = unit(vinf);
  const D = Math.sqrt(1 + (4 * mu) / (r0 * speed * speed * (1 + dot(rN, sN))));
  const need = mul(add(mul(sN, D + 1), mul(rN, D - 1)), speed / 2);
  return len(sub(need, mul(cross(h, rN), Math.sqrt(mu / r0))));
}

/** Ship orbits P; G orbits P's parent. Escape P, cross to G. */
function planViaParent(ship: Ship, G: Body, mode: PlanMode): LegPlan {
  const P = ship.parent, A = P.parent!, muA = A.def.mu;
  const start: Start = { parent: P, el: ship.el, t: ship.t };
  const Pe = P.def.elements!, Ge = G.def.elements!;
  let window: number, tofOf: (j: number, NF: number) => number;
  if (isUnbound(G)) {
    // A visitor passing through: wait up to two months for the cheapest start, on any flight from three days to seven months.
    window = mode === 'cheapest' ? 60 * DAY : 0;
    tofOf = (j, NF) => 3 * DAY * Math.pow(70, j / (NF - 1));
  } else {
    const hohmann = Math.PI * Math.sqrt(((Pe.a + Ge.a) / 2) ** 3 / muA);
    const Pp = period(Pe.a, P.orbitMu), Pg = period(Ge.a, G.orbitMu);
    const synodic = 1 / Math.abs(1 / Pp - 1 / Pg);
    window = mode === 'cheapest' ? Math.min(synodic, 3 * YEAR) : 0;
    tofOf = (j, NF) => hohmann * (0.25 + (1.05 * j) / (NF - 1));
  }
  const tMin = ship.t + LEAD;
  const p0 = bodyState(P, ship.t);
  const hP = unit(cross(p0.r, p0.v));
  const r0 = len(ship.r);
  const hShip = unit(cross(ship.r, ship.v));
  const rpWant = park(G);

  const found: { i: number; j: number; t1: number; tof: number; vinfD: Vec3; vinfA: Vec3; cost: number }[] = [];
  const NT = window > 0 ? 240 : 1, NF = 44;
  for (let i = 0; i < NT; i++) {
    const t1 = tMin + (window * i) / NT;
    const p = bodyState(P, t1);
    for (let j = 0; j < NF; j++) {
      const tof = tofOf(j, NF);
      const g = bodyState(G, t1 + tof);
      const L = lambert(p.r, g.r, tof, muA, hP);
      if (!L) continue;
      const vinfD = sub(L.v1, p.v), vinfA = sub(L.v2, g.v);
      // Asked to (a pushed rock: Arrival.timeCost), the flight time is charged too. Without it, candidates of near
      // the same delta-v but years apart in length are ranked by a hair, and which comes first (or first closes)
      // turns on the smallest change in where she starts.
      const cost =
        departureCost(hShip, r0, P.def.mu, vinfD) +
        (G.soi > 0 ? captureCost(len(vinfA), G.def.mu, rpWant) : len(vinfA)) +
        (timeAsked ? ((t1 - tMin + tof) / 3600) * timeCost : 0);
      found.push({ i, j, t1, tof, vinfD, vinfA, cost });
    }
  }
  if (!found.length) return failed(`No transfer to ${G.def.name} found`);

  // Try the cheapest candidate; if the solver cannot close on it, move on to
  // the next cheapest that is not a near neighbour of one already tried.
  found.sort((a, b) => a.cost - b.cost);
  const tried: typeof found = [];
  const kept = new Picks();
  for (const c of found) {
    if (tried.length >= 6) break;
    if (tried.some((q) => Math.abs(q.i - c.i) + Math.abs(q.j - c.j) < 4)) continue;
    tried.push(c);
    const t2 = c.t1 + c.tof;
    const guess = escapeBurnGuess(ship, c.t1, c.vinfD);
    const nodes = aimedTransfer(start, ship.accel, guess.tNode, guess.dv, t2, G, c.vinfA, escapeTo(P, t2), 2e4);
    // (Chosen on delta-v alone, as the candidates are ranked here, unless the time was asked to be charged.)
    if (nodes && kept.add(nodes, timeAsked ? t2 - tMin : 0, `To ${G.def.name}: burn in ${fmtT(nodes[0].t - ship.t)}, ${fmtT(c.tof)} flight, ${fmtV(nodes.reduce((s, n) => s + nodeMagnitude(n), 0))}`)) break;
  }
  if (kept.best) return kept.best;
  if (mode === 'now') {
    // Nothing workable leaving at once (often a burn too long to make from low orbit): wait for a better window.
    const later = planViaParent(ship, G, 'cheapest');
    if (later.status === 'planned') return { ...later, message: `No good departure now. ${later.message}` };
  }
  return failed(`Could not converge on a transfer to ${G.def.name}`);
}

/** Ship orbits P (a moon, say); drop to a low orbit around P's parent. */
function planDescent(ship: Ship): LegPlan {
  const P = ship.parent, A = P.parent!, muA = A.def.mu;
  const start: Start = { parent: P, el: ship.el, t: ship.t };
  const t1 = ship.t + LEAD;
  const p = bodyState(P, t1);
  const hP = unit(cross(p.r, p.v));
  const rpWant = park(A);

  // Direction and rough size of the burn: leave P backwards along its orbit so
  // as to fall half way round A to the parking radius.
  const sweep = (175 * Math.PI) / 180; // just short of half way, to keep the plane defined
  const tof = Math.PI * Math.sqrt(((len(p.r) + rpWant) / 2) ** 3 / muA) * (sweep / Math.PI);
  const L = lambert(p.r, mul(rotate(unit(p.r), hP, sweep), rpWant), tof, muA, hP);
  if (!L) return failed(`No descent to ${A.def.name} found`);
  const guess = escapeBurnGuess(ship, t1, sub(L.v1, p.v));
  const at = stateOf(P, ship.el, guess.tNode);

  // Then one unknown, the size of the burn, against one condition, the
  // periapsis it produces around A. (Aiming at a point in space at a fixed
  // time is hopeless here: near periapsis the ship covers 10 km every second.)
  const trial = (k: number) => {
    const node = nodeFromDeltaV(at.r, at.v, mul(guess.dv, k), guess.tNode);
    const leg = predictFrom(start, [node], ship.accel).find((q) => q.planned && q.end !== 'burn' && q.parent === A);
    return leg ? { node, leg, rp: periapsis(leg.el) } : null;
  };
  let lo = trial(1), kLo = 1;
  if (!lo) return failed(`Could not converge on a descent to ${A.def.name}`);
  // A bigger burn cancels more of P's orbital speed and so drops the periapsis.
  const dk = lo.rp > rpWant ? 0.02 : -0.02;
  let hi = null, kHi = 1;
  for (let n = 1; n <= 40 && !hi; n++) {
    const k = 1 + n * dk;
    const tr = trial(k);
    if (!tr) continue;
    if ((tr.rp > rpWant) !== (lo.rp > rpWant)) {
      hi = tr;
      kHi = k;
    } else {
      lo = tr;
      kLo = k;
    }
  }
  if (!hi) return failed(`Could not converge on a descent to ${A.def.name}`);
  let best = Math.abs(lo.rp - rpWant) < Math.abs(hi.rp - rpWant) ? lo : hi;
  for (let n = 0; n < 40 && Math.abs(best.rp / rpWant - 1) > 0.005; n++) {
    const k = (kLo + kHi) / 2;
    const tr = trial(k);
    if (!tr) break;
    if ((tr.rp > rpWant) === (lo.rp > rpWant)) {
      lo = tr;
      kLo = k;
    } else {
      hi = tr;
      kHi = k;
    }
    best = tr;
  }
  const brake = circulariseAtPeriapsis(A, best.leg.el, best.leg.t0);
  if (!brake || Math.abs(best.rp / rpWant - 1) > 0.1) return failed(`Could not converge on a descent to ${A.def.name}`);
  const nodes = [best.node, brake];
  return planned(
    `To ${A.def.name}: burn in ${fmtT(best.node.t - ship.t)}, ${fmtV(nodes.reduce((s, n) => s + nodeMagnitude(n), 0))}`,
    nodes,
  );
}

/** Ship is passing through, or in a lopsided orbit: brake into a circle at periapsis. */
function planCapture(ship: Ship): LegPlan {
  const P = ship.parent;
  if (lowestHeight(P.def, ship.el, P.def.mu) < hitHeight(P.def)) return failed(`Trajectory hits ${P.def.name}`); // over a spheroid for an oblate body (spheroid.ts)
  const node = circulariseAtPeriapsis(P, ship.el, ship.t + 30) ?? brakeIntoCircleNow(P, ship);
  if (!node) return failed(`Already past closest approach to ${P.def.name}`);
  return planned(`Capturing at ${P.def.name}: burn in ${fmtT(node.t - ship.t)}, ${fmtV(nodeMagnitude(node))}`, [node]);
}

/**
 * Past the closest point and climbing away (or about to leave): brake now
 * into a round orbit at her present distance. It costs more than braking at
 * the low point would have, but is the only capture left; the next leg
 * shapes the orbit as asked. Null if she is falling straight in or out.
 */
function brakeIntoCircleNow(P: Body, ship: Ship): ManeuverNode | null {
  const t = ship.t + 30;
  const { r, v } = stateOf(P, ship.el, t);
  const ru = unit(r);
  const radial = v.x * ru.x + v.y * ru.y + v.z * ru.z;
  const across = sub(v, mul(ru, radial));
  if (len(across) < 1e-6 * len(v)) return null;
  const vc = Math.sqrt(P.def.mu / len(r));
  return nodeFromDeltaV(r, v, sub(mul(unit(across), vc), v), t);
}

/** Re-express a state relative to `parent` in the system (star-centred) frame. */
function toSystem(parent: Body, r: Vec3, v: Vec3, t: number): void {
  for (let b = parent; b.parent; b = b.parent) exitFrame(b, r, v, t);
}

/** Solve the n x n system A x = b by Gaussian elimination with partial pivoting. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    if (!(Math.abs(M[p][c]) > 0)) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let i = c + 1; i < n; i++) {
      const f = M[i][c] / M[c][c];
      for (let k = c; k <= n; k++) M[i][k] -= f * M[c][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let k = i + 1; k < n; k++) sum -= M[i][k] * x[k];
    x[i] = sum / M[i][i];
  }
  return x.every(Number.isFinite) ? x : null;
}

/**
 * Torch transfer to body B: one long burn toward it, then one long burn to
 * brake, timed and aimed so the ship finishes in a circular orbit around B.
 *
 * Six unknowns (the two delta-v vectors) against six conditions (position and
 * velocity at the end), solved by Newton's method on the real simulation,
 * which carries the ship through every sphere of influence on the way.
 */
function planFast(ship: Ship, B: Body): LegPlan {
  // Leaving from the wrong side of a low orbit would take the ship through the
  // planet, so try points around the orbit until one gives a clear path.
  const P = ship.el.e < 1 ? period(ship.el.a, ship.parent.def.mu) : 0;
  let last = failed(`No fast transfer to ${B.def.name} found`);
  for (let k = 0; k < 8; k++) {
    last = planFastAt(ship, B, ship.t + 120 + (k * P) / 8);
    // (Asked again by airGuard, a start whose path dips into the air is passed over for the next:
    // a torch burn is not steered, but from where its fixed direction points up she climbs from the start.)
    if (last.status === 'planned' && steering && !steerOk(last.nodes)) {
      last = failed(`No fast transfer to ${B.def.name} found that keeps out of the air`);
      continue;
    }
    if (last.status === 'planned' || !P || /tanks/.test(last.message)) break;
  }
  return last;
}

function planFastAt(ship: Ship, B: Body, ts: number): LegPlan {
  const a = ship.accel;
  const s0 = stateOf(ship.parent, ship.el, ts);
  const abs0 = { r: { ...s0.r }, v: { ...s0.v } };
  toSystem(ship.parent, abs0.r, abs0.v, ts);

  // Finish no lower than where the drive still comfortably out-pulls gravity,
  // which keeps the last minutes of the approach well behaved.
  const rp = Math.max(park(B), Math.sqrt(B.def.mu / (0.3 * a)));
  const vc = Math.sqrt(B.def.mu / rp);
  const bRel = bodyState(B, ts);
  const hB = unit(cross(bRel.r, bRel.v));
  /**
   * The state to end in: on the near side of B, moving along a prograde circle;
   * or, for something with no gravity to orbit (a visitor), at its berth with its velocity.
   */
  const target = (tf: number) => {
    if (!(B.soi > 0)) {
      const g = berth(B, tf);
      toSystem(B.parent!, g.r, g.v, tf);
      return g;
    }
    const b = { r: vec3(), v: vec3() };
    toSystem(B, b.r, b.v, tf);
    const u = unit(sub(abs0.r, b.r));
    return { r: add(b.r, mul(u, rp)), v: add(b.v, mul(unit(cross(hB, u)), vc)) };
  };

  // First guess: straight-line flip-and-burn, ignoring gravity.
  let T = 2 * Math.sqrt(len(sub(target(ts).r, abs0.r)) / a);
  let D = vec3(), dV = vec3();
  for (let k = 0; k < 12; k++) {
    const tg = target(ts + T);
    D = sub(sub(tg.r, abs0.r), mul(abs0.v, T));
    dV = sub(tg.v, abs0.v);
    T = 2 * Math.sqrt(len(D) / a);
  }
  const push = mul(unit(D), (a * T) / 2);
  let x = [push.x + dV.x / 2, push.y + dV.y / 2, push.z + dV.z / 2, -push.x + dV.x / 2, -push.y + dV.y / 2, -push.z + dV.z / 2];

  const TAU_V = 1000; // seconds: weighs velocity error against position error
  const evaluate = (q: number[]) => {
    const dv1 = vec3(q[0], q[1], q[2]), dv2 = vec3(q[3], q[4], q[5]);
    const m1 = len(dv1), m2 = len(dv2);
    if (!(m1 > 1) || !(m2 > 1)) return null;
    const s: FlightState = { parent: ship.parent, r: { ...s0.r }, v: { ...s0.v }, t: ts };
    const low = Math.min(flyBurn(s, mul(dv1, 1 / m1), m1, a), flyBurn(s, mul(dv2, 1 / m2), m2, a));
    const tEnd = s.t;
    toSystem(s.parent, s.r, s.v, tEnd);
    const tg = target(tEnd);
    const dr = sub(s.r, tg.r), dv = sub(s.v, tg.v);
    return { e: [dr.x, dr.y, dr.z, dv.x, dv.y, dv.z], dr: len(dr), dv: len(dv), merit: len(dr) + TAU_V * len(dv), tEnd, low };
  };

  let cur = evaluate(x);
  // A tiny probe: 1 m/s on the outbound burn moves the arrival by hundreds of
  // kilometres, far outside the range where the response is a straight line.
  const h = 1e-3; // m/s
  for (let it = 0; cur && it < 60 && !(cur.dr < 2000 && cur.dv < 1); it++) {
    const J: number[][] = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
    let ok = true;
    for (let j = 0; j < 6 && ok; j++) {
      const q = [...x];
      q[j] += h;
      const e = evaluate(q);
      if (!e) ok = false;
      else for (let i = 0; i < 6; i++) J[i][j] = (e.e[i] - cur.e[i]) / h;
    }
    const step = ok ? solveLinear(J, cur.e.map((v) => -v)) : null;
    if (!step) break;
    let better = null;
    for (let k = 0, sc = 1; k < 14 && !better; k++, sc /= 2) {
      const q = x.map((v, i) => v + sc * step[i]);
      const e = evaluate(q);
      if (e && e.merit < cur.merit) better = { q, e };
    }
    if (!better) break;
    x = better.q;
    cur = better.e;
  }
  if (!cur || !(cur.dr < 50e3 && cur.dv < 25)) return failed(`Could not converge on a fast transfer to ${B.def.name}`);

  // 50 km clear of every surface; but a comet or small rock whose whole sphere of influence is
  // smaller than that is parked closer in, so there only half the parking height is asked for.
  if (cur.low < Math.min(50e3, 0.5 * (rp - B.def.radius))) return failed(`Fast transfer to ${B.def.name} would pass too close to a surface`);

  const dv1 = vec3(x[0], x[1], x[2]), dv2 = vec3(x[3], x[4], x[5]);
  const total = len(dv1) + len(dv2);
  if (total > ship.dvLeft) {
    return failed(`Fast transfer to ${B.def.name} needs ${fmtV(total)}; the tanks hold ${fmtV(ship.dvLeft)}`);
  }
  return planned(`Fast to ${B.def.name}: burn in ${fmtT(ts - ship.t)}, ${fmtT(cur.tEnd - ts)} under thrust, ${fmtV(total)}`, [
    { t: ts, prograde: 0, normal: 0, radial: 0, inertial: dv1 },
    { t: ts + len(dv1) / a, prograde: 0, normal: 0, radial: 0, inertial: dv2 },
  ]);
}

/**
 * Final approach to a station the ship is already near: a short hop to where
 * the station will be, then a burn to match its velocity exactly, so the ship
 * ends up sharing its orbit.
 */
function planClose(ship: Ship, G: Body): LegPlan {
  const P = ship.parent, mu = P.def.mu;
  const start: Start = { parent: P, el: ship.el, t: ship.t };
  const t1 = ship.t + 90;
  const s = stateOf(P, ship.el, t1);
  const h = unit(cross(s.r, s.v));
  const unbound = isUnbound(G);
  // A visitor races round the Sun far too fast for a fraction of an orbit to mean anything: an hour or so, nearly straight.
  let tofs = unbound ? [1800, 3600, 7200] : [0.12, 0.2, 0.3].map((f) => f * period(G.def.elements!.a, G.orbitMu));
  // Arriving by a time asked for: shorter hops if need be.
  if (latest < Infinity) tofs = tofs.map((x) => Math.min(x, [0.3, 0.5, 0.7][tofs.indexOf(x)] * (latest - t1))).filter((x) => x > 600);
  for (const tof of tofs) {
    const t2 = t1 + tof;
    const g = berth(G, t2);
    let dv: Vec3, vinf: Vec3;
    if (unbound) {
      // So short a hop against so wide an orbit is a straight line; the shooting adds the Sun's pull.
      const hop = mul(sub(g.r, s.r), 1 / tof);
      dv = sub(hop, s.v);
      vinf = sub(hop, g.v);
    } else {
      const L = lambert(s.r, g.r, tof, mu, h);
      if (!L) continue;
      dv = sub(L.v1, s.v);
      vinf = sub(L.v2, g.v);
    }
    const nodes = aimedTransfer(start, ship.accel, t1, dv, t2, G, vinf, coastTo(P, t2), 20);
    if (nodes) {
      return planned(
        `Closing on ${G.def.name}: ${fmtT(tof)}, ${fmtV(nodes.reduce((a, n) => a + nodeMagnitude(n), 0))}`,
        nodes,
      );
    }
  }
  return failed(`Could not close on ${G.def.name}`);
}

/** Speed at an apsis of radius r on an orbit whose other apsis is at radius x. */
const apsisSpeed = (mu: number, r: number, x: number) => Math.sqrt((2 * mu * x) / (r * (r + x)));

/**
 * Ship is in orbit around the destination but not the orbit asked for: plan
 * one burn at an apsis that fixes the opposite apsis. Two or three of these in
 * a row reach any orbit. Null when the orbit is already right.
 */
function planReshape(ship: Ship, rpW: number, raW: number): LegPlan | null {
  const P = ship.parent, mu = P.def.mu, el = ship.el;
  const rp = periapsis(el), ra = apoapsis(el);
  const near = (x: number, w: number) => Math.abs(x - w) < Math.max(2e3, 0.002 * w);
  if (near(rp, rpW) && near(ra, raW)) return null;
  // Burn at periapsis (to set the high point) or apoapsis (to set the low point)?
  const atPe = near(ra, raW) ? false : near(rp, rpW) ? true : raW >= rp;
  const rb = atPe ? rp : ra, other = atPe ? ra : rp;
  const goal = atPe ? Math.max(raW, rp) : Math.min(rpW, ra);
  const alt = (r: number) => `${Math.round((r - P.def.radius) / 1e3).toLocaleString('en')} km`;
  // Round a ringed world, reshaping across its rings from a round orbit: the burn goes at a node of the
  // ring plane, so the new low and high points both lie on the line of nodes and the orbit crosses the
  // plane only there, clear of the ice (ringsafe.ts). From an orbit already lopsided its apsides are
  // where earlier burns put them: on the nodes.
  const H = RING_GUARD.on ? ringHazard(P.def) : null;
  if (H && el.e < 0.05 && orbitMeetsBand(H, Math.min(rp, goal), Math.max(ra, goal))) {
    const tn = nextNode(P, el, ship.t + 60, H);
    if (tn !== null) {
      const s = stateOf(P, el, tn);
      const r = len(s.r), ru = unit(s.r);
      const horiz = unit(sub(s.v, mul(ru, dot(s.v, ru))));
      const want = mul(horiz, apsisSpeed(mu, r, goal));
      return planned(
        `Adjusting orbit at ${P.def.name} to ${alt(rpW)}${near(raW, rpW) ? '' : ` × ${alt(raW)}`} across its rings, burning where she crosses their plane: burn in ${fmtT(tn - ship.t)}, ${fmtV(len(sub(want, s.v)))}`,
        [nodeFromDeltaV(s.r, s.v, sub(want, s.v), tn)],
      );
    }
  }
  const t = timeAtMeanAnomaly(el, mu, atPe ? 0 : Math.PI, ship.t + 60);
  const dv = apsisSpeed(mu, rb, goal) - apsisSpeed(mu, rb, other);
  return planned(
    `Adjusting orbit at ${P.def.name} to ${alt(rpW)}${near(raW, rpW) ? '' : ` × ${alt(raW)}`}: burn in ${fmtT(t - ship.t)}, ${fmtV(Math.abs(dv))}`,
    [{ t, prograde: dv, normal: 0, radial: 0 }],
  );
}

/** A pass this close counts as over the site, m: half the landing autopilot's own allowance (surfacepilot.ts TRACK_MISS). */
export const OVERFLY_TOLERANCE = 1000;

/**
 * In the orbit asked for round the destination, with a site to pass over
 * (Arrival.overfly, sim/overfly.ts): the plane change that brings the ground
 * track over it, at the next node; or arrived, when the orbit already passes
 * over it no later than the cheapest plan would (a few m/s allowed for).
 */
function planOverflyLeg(ship: Ship, o: NonNullable<Arrival['overfly']>): LegPlan {
  const P = ship.parent, el = ship.el;
  let early = 0;
  try { early = o.aimEarly?.(ship) ?? 0; } catch { early = 0; }
  const opts = { incl: o.incl, pick: o.pick, timeCost, lead: LEAD, accel: ship.accel, aimEarly: early };
  const plan = planOverfly(P, el, ship.t, o, opts);
  if (!plan.ok) return failed(plan.reason!);
  const when = (t: number) => fmtT(Math.max(0, t - ship.t));
  const dvText = (dv: number) => (dv < 100 ? `${dv.toFixed(1)} m/s` : fmtV(dv));
  // Passing over it already (for a lander: lined up at her braking point) no later, all told, than the plan would bring.
  const tol = OVERFLY_TOLERANCE;
  const already = passesOver(P, el, ship.t, { ...o }, Math.max(plan.tPass - ship.t + 3600, 3600), Infinity)
    .find((p) => p.miss <= tol && (p.t - ship.t) / 3600 * timeCost <= (plan.tPass - ship.t) / 3600 * timeCost + plan.dv + 5);
  // The plan's own pass: how far the site lies from her present plane then (for a lander, as it is at her braking point).
  const h1 = unit(cross(ship.r, ship.v));
  const offPlane = Math.abs(Math.asin(Math.max(-1, Math.min(1, dot(h1, siteDir(P, plan.tPass - early, o.lat, o.lon)))))) * P.def.radius;
  const aligned = !plan.node || offPlane <= tol || (early === 0 && !!already);
  if (aligned) {
    const p = early !== 0 ? null : already ?? nextPass(P, el, ship.t, o);
    const line = p ? `passes over ${o.name} in ${when(p.t)} (${(p.miss / 1e3).toFixed(1)} km off)` : `lined up for a landing at ${o.name}, braking point in about ${when(plan.tPass - early)}`;
    return { status: 'arrived', message: `In orbit around ${P.def.name}: ${line}`, nodes: [] };
  }
  if (plan.dv > ship.dvLeft) return failed(`Lining up over ${o.name} needs ${fmtV(plan.dv)}; the tanks hold ${fmtV(ship.dvLeft)}`);
  const alt = plan.alt ? `. The ${plan.alt.pick} pass instead: ${dvText(plan.alt.dv)}, over it in ${when(plan.alt.tPass)}` : '';
  const hi = plan.highOrbit ? `. Through a high orbit (${Math.round((plan.highOrbit.apoapsis - P.def.radius) / 1e3).toLocaleString('en')} km, ${fmtT(plan.highOrbit.time)} more) it would cost ${fmtV(plan.highOrbit.dv)}: not flown` : '';
  return planned(
    `Lining up over ${o.name}: plane change of ${plan.turn < 0.1 ? plan.turn.toFixed(3) : plan.turn.toFixed(1)}° to ${plan.incl.toFixed(1)}° inclination, burn in ${when(plan.tBurn)}, ${dvText(plan.dv)}; passes over it in ${when(plan.tPass)}${early !== 0 ? ' (timed for a landing)' : ''}${alt}${hi}`,
    [plan.node!],
  );
}

/** The next time from t that an orbit round P crosses its ring plane, or null. */
function nextNode(P: Body, el: Elements, t: number, H: RingHazard): number | null {
  const T = el.e < 1 ? period(el.a, P.def.mu) : 0;
  if (!T) return null;
  const c = patchCrossings({ parent: P, el, t0: t, t1: t + T, end: 'orbit', next: null, planned: true }, H);
  return c.length && c[0].wz !== 0 ? c[0].t : null;
}

/**
 * Plan the next leg of the journey to `target`. `arrival` says what orbit to
 * finish in when the target is a planet or moon.
 */
export function planLeg(ship: Ship, target: Body, mode: PlanMode = 'now', arrival?: Arrival): LegPlan {
  // No drive (shot away, or held to nothing by a full heat store: sim/damage.ts, sim/heat.ts). A damaged one
  // plans with what it gives: ship.accel is the drive's figure now.
  if (!(ship.accel > 0)) {
    return { status: 'failed', message: ship.heatThrottle <= 0 ? 'The heat store is full: the drive is held to nothing until it cools' : 'The drive is out: a yard must repair it (or a tug tow her)', nodes: [] };
  }
  const steered = (ok: (nodes: ManeuverNode[]) => boolean) => {
    steering = true;
    steerOk = ok;
    try {
      return planLegRaw(ship, target, mode, arrival);
    } finally {
      steering = false;
      steerOk = () => true;
    }
  };
  const leg = (m: PlanMode) => airGuard(ship, target, planLegRaw(ship, target, m, arrival), steered, (from) => planLegRaw(from, target, m, arrival));
  return ringGuard(ship, target, leg(mode), mode, () => leg('now'), steered);
}

/**
 * Every leg the autopilot hands back keeps out of every world's rings
 * (ringsafe.ts): no planned coast or burn crosses a ring plane where the ice
 * would cost her more than PLAN_LOSS of the hull, the orbit she is left in
 * included. The legs already aim clear (parking orbits outside the rings,
 * reshaping at the plane's nodes); what still crosses is put right when it
 * can be, by a leg first:
 *   in the rings, moving with the ice (a ring orbit): a nudge of under 1 m/s
 *     out of the plane, then at her highest over it a burn along her orbit
 *     that puts both its crossings of the plane outside the rings;
 *   in an orbit below or among the rings: a climb clear of them, both burns
 *     where she crosses the plane;
 *   leaving on a long burn that sags in among them: the leg planned again
 *     with its burns steered (as airGuard does for the air);
 *   a Fast trip that would cross them: Economy instead;
 * and otherwise refused, with the reason.
 */
function ringGuard(
  ship: Ship, target: Body, plan: LegPlan, mode: PlanMode, economy: () => LegPlan, steered: (ok: (nodes: ManeuverNode[]) => boolean) => LegPlan,
): LegPlan {
  if (plan.status !== 'planned' || !plan.nodes.length || !RING_GUARD.on) return plan;
  const start = { parent: ship.parent, el: ship.el, t: ship.t };
  const check = (nodes: ManeuverNode[]) => ringDip(predictFrom(start, nodes, ship.accel), { massKg: ship.airMass, hull: ship.hullSpheres });
  const dip = check(plan.nodes);
  if (!dip) return plan;
  const P = ship.parent, H = ringHazard(P.def);
  if (H && H.outer > 0 && P.soi > 0) {
    const st = H.ringState(ship.r, ship.v);
    if (H.inBand(st.rho) && Math.abs(st.z) < 20e3 && st.w < 20) {
      const out = ringLeave(ship, H);
      if (out && !check(out.nodes)) return out;
    } else if (ship.el.e < 0.3 && (orbitMeetsBand(H, periapsis(ship.el), apoapsis(ship.el)) || apoapsis(ship.el) < H.inner)) {
      const up = ringClimb(ship, H);
      if (up && !check(up.nodes)) return up;
    }
  }
  // A long burn fixed in direction sags in towards the world as it leaves: planned again with its burns
  // steered (as airGuard does for the air), she climbs from the first second.
  if (dip.body === P && AIR_GUARD.steer) {
    const clean = (nodes: ManeuverNode[]) => !check(nodes) && !airDip(predictFrom(start, nodes, ship.accel));
    const s = steered(clean);
    if (s.status === 'planned' && s.nodes.length && clean(s.nodes)) return s;
  }
  if (mode === 'fast') {
    const slow = economy();
    if (slow.status === 'planned' && !check(slow.nodes)) return { ...slow, message: `Fast would cross the rings of ${dip.body.def.name}. Economy instead. ${slow.message}` };
  }
  const inside = target.parent && target.def.elements && ringHazard(target.parent.def)?.inBand(periapsis(target.def.elements));
  return failed(`Refused: ${ringDipText(dip)}.${inside ? ` ${target.def.name} lies in the rings: go among them by Ring orbit.` : ''} ${plan.message}`);
}

/**
 * From an orbit below or among a world's rings, a climb clear of them: at
 * the next crossing of the ring plane (below the rings) a burn along her
 * orbit lifts the far side to the clear radius (ringsafe.ts), which lies on
 * the other crossing; there she is rounded off. Both crossings stay clear.
 */
function ringClimb(ship: Ship, H: RingHazard): LegPlan | null {
  const P = ship.parent, mu = P.def.mu, el = ship.el;
  const tn = nextNode(P, el, ship.t + LEAD, H);
  if (tn === null) return null;
  const s = stateOf(P, el, tn);
  const r = len(s.r), ru = unit(s.r);
  if (H.inBand(r) || !(H.clear > r)) return null;
  const horiz = unit(sub(s.v, mul(ru, dot(s.v, ru))));
  const want = mul(horiz, apsisSpeed(mu, r, H.clear));
  const n1 = nodeFromDeltaV(s.r, s.v, sub(want, s.v), tn);
  const b = simulateBurn(P, el, n1, ship.accel, ship.t);
  const n2 = circulariseAtApoapsis(P, b.el, b.tEnd);
  if (!n2) return null;
  const alt = `${Math.round((H.clear - P.def.radius) / 1e3).toLocaleString('en')} km`;
  return { ...planned(`Climbing clear of the rings of ${P.def.name} first (to ${alt}, burning where she crosses their plane): burn in ${fmtT(tn - ship.t)}, ${fmtV(len(sub(want, s.v)) + nodeMagnitude(n2))}`, [n1, n2]), prelude: true };
}

/**
 * From among a world's rings, moving with the ice: a nudge straight out of
 * the plane (0.8 m/s, under ringhit.ts RING_SAFE, so it harms nothing), and a
 * quarter of an orbit later, at her highest over it (a few km), a burn along
 * her orbit that makes the semi-latus rectum (the radius at both of the
 * plane's crossings, 90 deg either side of the burn) the clear radius.
 */
function ringLeave(ship: Ship, H: RingHazard): LegPlan | null {
  const P = ship.parent, mu = P.def.mu;
  const t0 = ship.t + 60;
  const s0 = stateOf(P, ship.el, t0);
  const up = H.B.z, vz = dot(s0.v, up);
  const nudge = mul(up, 0.8 - vz);
  const n1 = nodeFromDeltaV(s0.r, s0.v, nudge, t0);
  const el1 = elementsFromState(s0.r, add(s0.v, nudge), mu, t0);
  const t1 = t0 + 0.25 * period(el1.a, mu);
  const s1 = stateOf(P, el1, t1);
  const r1 = len(s1.r), ru = unit(s1.r);
  const horiz = unit(sub(s1.v, mul(ru, dot(s1.v, ru))));
  const want = mul(horiz, Math.sqrt(mu * H.clear) / r1);
  const dv = sub(want, s1.v);
  const n2 = nodeFromDeltaV(s1.r, s1.v, dv, t1);
  return {
    ...planned(`Leaving the rings of ${P.def.name}: a nudge of 0.8 m/s out of their plane, then at her highest over it ${fmtV(len(dv))} along her orbit, crossing the plane again only outside them`, [n1, n2]),
    prelude: true,
  };
}

/**
 * Plan the departure burns steered (ship.ts ManeuverNode.steer: never
 * thrusting down at the world), so a long burn from a low orbit holds its
 * height. Set only while airGuard plans again for a leg that would sag into
 * the air; `steerOk` is then its check of a leg against the air.
 */
let steering = false;
/** airGuard's remedies: `steer` false leaves only the climb first (as before steering; for tests comparing the two). */
export const AIR_GUARD = { steer: true };
let steerOk: (nodes: ManeuverNode[]) => boolean = () => true;

/**
 * The transfers a leg has closed on. Unsteered, the first is taken (as the
 * legs always have). Steered, the cheapest of those tried that keeps out of
 * the air (delta-v, plus the leg's usual charge for time): pitching up
 * costs some transfers far more than others.
 */
class Picks {
  best: LegPlan | null = null;
  private cost = Infinity;
  /** Offer a transfer taking `span` s from now (0: delta-v alone decides); true when the search may stop. */
  add(nodes: ManeuverNode[], span: number, message: string): boolean {
    if (!steering) {
      this.best = planned(message, nodes);
      return true;
    }
    if (!steerOk(nodes)) return false;
    const c = nodes.reduce((s, n) => s + nodeMagnitude(n), 0) + (span / 3600) * timeCost;
    if (c < this.cost) {
      this.cost = c;
      this.best = planned(message, nodes);
    }
    return false;
  }
}

/**
 * Every leg the autopilot hands back keeps clear of every world's air
 * (airsafe.ts), with a quarter of its margin to spare (the aims keep all of
 * it; a finite burn can sag below its aim a little): a leg that would dip into it
 * is refused with the reason. Two remedies are tried first, for leaving a low
 * orbit on a long burn (a burn centred on its node is fixed in direction, so
 * it pushes her down at the start): the same leg planned again with its burns
 * steered (held in the orbit's frame, so she climbs from the first second;
 * no dearer, often cheaper, than the fixed burn); and only if that still
 * dips, a climb first to an orbit twice as high, from which the burn is
 * gentler (about 2.2 km/s more from a 400 km Earth orbit).
 */
function airGuard(
  ship: Ship, target: Body, plan: LegPlan, steered: (ok: (nodes: ManeuverNode[]) => boolean) => LegPlan, replan: (from: Ship) => LegPlan,
): LegPlan {
  if (plan.status !== 'planned' || !plan.nodes.length) return plan;
  const P = ship.parent;
  const top = airTopRadius(P.def);
  const rNow = len(ship.r);
  // Already in the air (or below its top): flying out is better than refusing.
  if (top > 0 && rNow < top) return plan;
  const start = { parent: P, el: ship.el, t: ship.t };
  const floors: { body: Body; r: number }[] = [];
  // Leaving from below the margin: ask no more than the orbit she is in, less a little.
  if (ship.el.e < 1) floors.push({ body: P, r: Math.min(periapsis(ship.el), rNow) - 1e3 });
  // Going to something small that itself orbits low (another ship, a station): no more than its own low point, less a little.
  if (!(target.soi > 0) && target.parent && target.def.elements) floors.push({ body: target.parent, r: periapsis(target.def.elements) - 5e3 });
  const check = (nodes: ManeuverNode[]) => airDip(predictFrom(start, nodes, ship.accel), { margin: 0.25, floors });
  const dip = check(plan.nodes);
  if (!dip) return plan;
  // Sagging on the way out of this orbit (during or soon after the first burn): climb first.
  const n0 = plan.nodes[0];
  const leaving = dip.body === P && dip.t < ignitionTime(n0, ship.accel) + 2 * nodeMagnitude(n0) / ship.accel + 0.25 * period(ship.el.a, P.def.mu);
  if (!leaving) return failed(`Refused: ${airDipText(dip)}. ${plan.message}`);
  const sum = (nodes: ManeuverNode[]) => nodes.reduce((a, n) => a + nodeMagnitude(n), 0);
  // The same leg, its burns steered so as never to thrust down at the world.
  const s = AIR_GUARD.steer ? steered((nodes) => !check(nodes)) : null;
  const steer = s && s.status === 'planned' && s.nodes.length && !check(s.nodes) ? s : null;
  // Or a climb first, priced with the leg she would plan from the orbit it leaves her in.
  let climb: LegPlan | null = null, climbCost = Infinity;
  if (ship.el.e < SETTLED_E && apoapsis(ship.el) < 0.12 * P.soi) {
    const raise = raiseOrbit(ship, Math.min(2 * ship.el.a, 0.25 * P.soi));
    if (raise && !check(raise.nodes)) {
      climb = { ...raise, prelude: true, message: `${raise.message} (${airDipText(dip)} from here)` };
      if (steer) {
        const then = afterwards(ship, predictFrom(start, raise.nodes, ship.accel), sum(raise.nodes));
        const next = then && replan(then);
        if (next?.status === 'planned') climbCost = sum(raise.nodes) + sum(next.nodes);
      }
    }
  }
  // Steering, unless climbing first is cheaper all told (from very low over a world whose pull is near her thrust).
  if (steer && !(climbCost < sum(steer.nodes))) return steer;
  if (climb) return climb;
  return failed(`Refused: ${airDipText(dip)}. ${plan.message}`);
}

/**
 * A stand-in for the ship as she would be after flying a predicted path to
 * its end (a whole orbit after its last burn), for planning only: never flown.
 */
function afterwards(ship: Ship, path: Patch[], dv: number): Ship | null {
  const last = path[path.length - 1];
  if (!last || last.end !== 'orbit') return null;
  const s = stateOf(last.parent, last.el, last.t0);
  const then = Object.create(ship) as Ship;
  Object.assign(then, { parent: last.parent, el: last.el, t: last.t0, r: s.r, v: s.v, dvSpent: ship.dvSpent + dv });
  return then;
}

/** Two burns to a round orbit of radius r about her parent: raise the far side at the next periapsis, round it off there. */
function raiseOrbit(ship: Ship, r: number): LegPlan | null {
  const P = ship.parent, mu = P.def.mu, el = ship.el;
  if (!(r > apoapsis(el))) return null;
  const t1 = el.e > 1e-3 ? timeAtMeanAnomaly(el, mu, 0, ship.t + LEAD) : ship.t + LEAD;
  const s1 = stateOf(P, el, t1);
  const r1 = len(s1.r);
  const v1 = len(s1.v);
  // Prograde along her motion there, to the speed that takes the far side out to r.
  const horiz = unit(sub(s1.v, mul(unit(s1.r), dot(s1.v, unit(s1.r)))));
  const vWant = mul(horiz, apsisSpeed(mu, r1, r));
  const n1 = nodeFromDeltaV(s1.r, s1.v, sub(vWant, s1.v), t1);
  const b = simulateBurn(P, el, n1, ship.accel, ship.t);
  const n2 = circulariseAtApoapsis(P, b.el, b.tEnd);
  if (!n2) return null;
  const alt = (x: number) => `${Math.round((x - P.def.radius) / 1e3).toLocaleString('en')} km`;
  return planned(`Climbing to a ${alt(r)} orbit at ${P.def.name} first: burn in ${fmtT(t1 - ship.t)}, ${fmtV(Math.abs(v1 - len(vWant)) + nodeMagnitude(n2))}`, [n1, n2]);
}

/** A prograde burn at the next apoapsis that leaves a circular orbit. */
function circulariseAtApoapsis(parent: Body, el: Elements, tNow: number): ManeuverNode | null {
  if (!(el.e < 1)) return null;
  const mu = parent.def.mu, ra = apoapsis(el);
  const t = timeAtMeanAnomaly(el, mu, Math.PI, tNow);
  const dv = Math.sqrt(mu / ra) - Math.sqrt((mu * (1 - el.e)) / ra);
  return { t, prograde: dv, normal: 0, radial: 0 };
}

function planLegRaw(ship: Ship, target: Body, mode: PlanMode, arrival?: Arrival): LegPlan {
  wanted = null;
  standoff = standoffFor(target, arrival?.standoff);
  latest = arrival?.by ?? Infinity;
  timeCost = arrival?.timeCost ?? 1;
  timeAsked = arrival?.timeCost !== undefined;
  if (arrival?.altitude !== undefined && target.soi > 0) {
    const R = target.def.radius;
    // Keep the whole orbit above the peaks and the air (loworbit.ts lowestOrbit: the plan
    // panel's "lowest" figure) and well inside the body's sphere of influence.
    const rp = Math.min(Math.max(R + arrival.altitude, lowestOrbitRadius(target.def)), Math.max(0.4 * target.soi, R * 1.06));
    let ra = Math.min(Math.max(R + (arrival.apoapsis ?? 0), rp), Math.max(0.7 * target.soi, rp));
    // Never an orbit with a low or high point among a world's rings (ringsafe.ts: it would cross them at
    // speed twice an orbit): outside them instead. Low points below them and high points beyond are kept
    // (planReshape puts both on the ring plane's nodes).
    const H = ringHazard(target.def), clear = ringClear(target);
    let lo = rp;
    if (H && clear > 0) {
      if (H.inBand(lo)) lo = clear;
      if (H.inBand(ra)) ra = clear;
      ra = Math.max(ra, lo);
    }
    wanted = { body: target, rp: lo, ra, overfly: arrival.overfly };
  }
  try {
    if (target.soi > 0 || isUnbound(target)) return planLegInner(ship, target, mode);
    // A station: plan to the berth on the side it has used so far, and if that path passes
    // too near the structure, try the other side and keep whichever stays clearer.
    const safe = reachOf(target) + 0.5 * standoff;
    const first = berthSides.get(target) ?? 1;
    berthSide = first;
    const a = planLegInner(ship, target, mode);
    if (a.status !== 'planned') return a;
    const ca = clearanceOf(ship, target, a.nodes);
    if (ca >= safe) return a;
    berthSide = -first;
    const b = planLegInner(ship, target, mode);
    const cb = b.status === 'planned' ? clearanceOf(ship, target, b.nodes) : -1;
    if (cb > ca) {
      berthSides.set(target, -first);
      return b;
    }
    return a;
  } finally {
    wanted = null;
    berthSide = 1;
    latest = Infinity;
    timeCost = 1;
    timeAsked = false;
  }
}

function planLegInner(ship: Ship, target: Body, mode: PlanMode): LegPlan {
  if (ship.crashed) return failed('Ship lost');
  if (mode === 'fast' && !(target.soi > 0) && isUnbound(target)) {
    // A visitor on its way through: torch straight to its berth and match its velocity there.
    // Close in already, the ordinary legs finish the job.
    const near = target.parent === ship.parent && len(sub(ship.r, berth(target, ship.t).r)) < 500e3;
    if (!near) {
      const fast = planFast(ship, target);
      if (fast.status === 'planned' || steering) return fast; // (asked again by airGuard: Fast or nothing; it climbs first otherwise)
      const slow = planLegInner(ship, target, 'now');
      return { ...slow, message: `${fast.message}. Economy instead. ${slow.message}` };
    }
    mode = 'now';
  }
  if (mode === 'fast') {
    // Torch to the body the destination is at; a station there is reached by an ordinary leg afterwards.
    const B = target.soi > 0 ? target : target.parent!;
    if (B !== ship.parent && B.parent) {
      const fast = planFast(ship, B);
      if (fast.status === 'planned' || steering) return fast; // (as above)
      const slow = planLegInner(ship, target, 'now');
      return { ...slow, message: `${fast.message}. Economy instead. ${slow.message}` };
    }
    mode = 'now';
  }
  const P = ship.parent;
  const settled = ship.el.e < SETTLED_E;
  const chain: Body[] = [];
  for (let b: Body | null = target; b; b = b.parent) chain.push(b);

  if (target === P && wanted && ship.el.e < 0.95 && apoapsis(ship.el) < 0.9 * P.soi) {
    return planReshape(ship, wanted.rp, wanted.ra)
      ?? (wanted.overfly ? planOverflyLeg(ship, wanted.overfly) : null)
      ?? { status: 'arrived', message: `In orbit around ${P.def.name}`, nodes: [] };
  }
  if (target === P) {
    // Arriving at a planet means a proper round orbit, not merely a captured one.
    if (ship.el.e < ROUND_E) return { status: 'arrived', message: `In orbit around ${P.def.name}`, nodes: [] };
    const round = planCapture(ship);
    return round.status === 'failed' && settled
      ? { status: 'arrived', message: `In orbit around ${P.def.name}`, nodes: [] }
      : round;
  }
  const k = chain.indexOf(P);
  // Unsettled, the ship first gets into a proper orbit; except when chasing a visitor, whose own orbit is unbound,
  // or anything small that is itself on a lopsided path (another ship on a transfer, sim/npcmeet.ts).
  const G0 = k > 0 ? chain[k - 1] : null;
  if (!settled && !(G0 && (isUnbound(G0) || (!(G0.soi > 0) && !(G0.def.elements!.e < SETTLED_E))))) return planCapture(ship);

  if (k > 0) {
    const G = chain[k - 1];
    if (G === target && !(G.soi > 0)) {
      // Waiting at either berth, behind it or ahead, is arrived (whichever side she came in on).
      const at = (side: number) => {
        const keep = berthSide;
        berthSide = side;
        const g = berth(G, ship.t);
        berthSide = keep;
        return { gap: len(sub(ship.r, g.r)), closing: len(sub(ship.v, g.v)) };
      };
      const here = at(berthSide), there = at(-berthSide);
      const side = there.gap < here.gap ? -berthSide : berthSide;
      const { gap, closing } = side === berthSide ? here : there;
      if (gap < HOLD_GAP && closing < HOLD_SPEED) {
        berthSides.set(G, side);
        return { status: 'arrived', message: `Holding station ${((len(sub(ship.r, bodyState(G, ship.t).r)) - G.def.radius) / 1e3).toFixed(1)} km from ${G.def.name}`, nodes: [] };
      }
      if (gap < 500e3 && closing < 100) {
        const close = planClose(ship, G);
        if (close.status === 'planned') return close;
      }
    }
    return planDirect(ship, G);
  }
  if (P.parent) {
    const k2 = chain.indexOf(P.parent);
    if (k2 > 0) return planViaParent(ship, chain[k2 - 1], mode);
    // The destination is the body our parent orbits, or lies beyond it: go down to it first.
    return planDescent(ship);
  }
  return failed(`No route to ${target.def.name}`);
}
