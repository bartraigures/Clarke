// The rock's autopilot: Go to while clamped. A ship clamped nose-first to a
// rock (grapple.ts) is flown as one pair to a station (to hand the rock
// over: capture.ts DELIVER), into an orbit round a world (to park it), or to
// another body. The owner, 2026-12-12: "We do also need autopilot from
// things that are clamped to rocks." Pure and DOM-free; main.ts ticks it.
//
// Anything it does the pilot can do by hand: every burn is an ordinary
// planned push (n), flown by Ship.pushStep with the gated thrust of
// grapple.ts; every change of grip is the clamping autopilot (key 5 and the
// Rock row) to a point she could choose herself.
//
// ------------------------------------------------------------------ the physics
//
// What she can push. The rock turns, and her nose turns with it: clamped at
// latitude L her nose sweeps a cone of half-angle c = 90 deg + L about the
// spin axis k (0 at the south pole, where her nose points north). Fired in a
// window of +-theta about a bearing, the mean of her thrust is
//   m = cos(c) k + sin(c) (sin theta / theta) e
// (e the bearing, across k; grapple.ts pushGate): a direction at an angle
//   alpha = atan2(sin(c) sin(theta)/theta, cos(c))
// from k, whatever the bearing. Its part along k is the same for every
// bearing and every window, so from one grip she can push only within that
// cone, and for a push the other way she must change her grip. So before
// each push the pilot finds the latitude whose cone holds it (gripPoint: c =
// atan2(sin alpha, cos alpha sinc(theta0)) for the mode's window theta0, on a
// face square enough to clamp on), and once clamped there sets the window so
// that alpha is met exactly (alignPush: sinc(theta) = cos(c) tan(alpha) /
// sin(c), theta between 10 and 60 deg). A push lies within the cone she is
// clamped on already, within the window's range, as often as not: then she
// keeps her grip. Pushes within 5 deg of the axis are made from a pole, where
// the drive fires throughout. Each change of grip is a short hop over the
// rock's face (an hour or less, about 10-15 m/s of the pair's delta-v on the
// thrusters), never within six hours of a sphere-of-influence crossing: a
// rock let go of rides its rails and is not carried across (ship.ts
// advanceClamped carries only a clamped pair).
//
// How fast. The pair's push along the way asked is the drive's acceleration
// times the share of the time it fires (theta / pi) times the share of its
// thrust going that way (about sin theta / theta): for a hoy and a 1,000 t
// boulder, 2.55 m/s2 x 1/6 x 0.955 = 0.41 m/s2 in Economy (30 deg window),
// 0.66 m/s2 Fast (55 deg: dearer in propellant, sooner). Burns of a few km/s
// last hours against transfers of months, so transfers are planned as for any
// ship (autopilot.ts planLeg, Lambert's problem and finite burns) on a
// stand-in ship with the pair's mean push, each burn flown as a push centred
// on its node. Near a planet a burn can last longer than the pass through
// periapsis: a capture is then cut to what can be pushed in about one and a
// half times the time the pair takes to cover its own distance from the
// planet's centre at periapsis speed (r / v), but never to less than will
// hold the rock (apoapsis within half the sphere of influence), and the
// orbit is brought down over the following passes. If even that takes more
// than four times r / v, the pair is too weak to be caught there: refused.
//
// Corrections. A push is flown in pulses round a turning rock, so it never
// lands exactly where the impulsive plan said. After the departure the pilot
// aims again at the planet until the pass is within 3% (at least 50 km) of
// the height asked, at most five times; then it coasts in and captures. With
// the pass in sight: Newton's method on the miss vector at the sphere's edge
// (nudge), on the side that brings her round the way the station (or the
// planet) goes; else Lambert's problem to the point beside the planet that
// gives the pass asked, at the same arrival time. Within a planet's sphere
// it plans leg by leg, as planLeg does. At a station: an orbit like its own
// (its plane, at the farther node; its height), a phasing orbit of N turns
// that brings the berth round to her, then a hop by Lambert's problem to a
// berth a few kilometres behind or ahead on the station's own orbit, clear of
// its structure (never aimed at the station itself), and a match there,
// until she lies still within capture.ts DELIVER of its centre.
//
// Propellant is real: the dry run (planPair) flies the whole trip on the
// stand-in and counts the drive's delta-v fired (the delta-v along the way
// asked over the share of thrust that goes that way, plus the thrusters'
// share for holding the torque and for each change of grip), and refuses a
// trip the tanks cannot do, with the figures.
//
// Warp. Decisions are taken at set times (a push's end plus five minutes, a
// crossing plus a minute, a hold's end) and pushes are flown in at most 60 s
// pieces of the ship's own clock, so the trip does not depend on the frames
// it is flown in.
import { apoapsis, elementsFromState, periapsis, stateAt, timeAtRadius, vec3, type Elements, type Vec3 } from './kepler';
import { ringHazard } from './ringsafe';
import { lambert } from './lambert';
import { parkingRadius, planLeg, type Arrival, type PlanMode } from './autopilot';
import { reachOf } from './carrier';
import { DELIVER } from './capture';
import {
  PUSH_AXIS, PUSH_WINDOW, polePoint, pushBudget, pushGate, pushPhase, pushRule, pushWindow, rockMass,
} from './grapple';
import { Ship, enterFrame, findEvent, ignitionTime, nodeDeltaV, nodeMagnitude, predictFrom, predictPair, type ManeuverNode, type Patch } from './ship';
import { airMargin, patchLowest } from './airsafe';
import { airTopRadius } from './aero';
import { lowestOrbit } from './loworbit';
import type { BodyDef } from './sol';
import { bodyFrame, fixedDir, groundNormal, latLon, spinRate, toFixedAxes, type Ground } from './surface';
import { SurfacePilot } from './surfacepilot';
import type { Body } from './system';

const D = Math.PI / 180;
const DAY = 86400;

// ------------------------------------------------------------------ modes

/** The three ways to go, as the Go to panel's buttons: Fast, Economy, Wait for window. */
export type PairMode = PlanMode;

/**
 * Per mode: the firing window's half-angle (wider: more push an hour, less
 * of it along the way: dearer), and what an hour of the trip is worth
 * against delta-v in choosing the transfer (autopilot.ts Arrival.timeCost).
 */
export const PAIR_MODES: Record<PairMode, { window: number; timeCost: number; label: string }> = {
  fast: { window: 55 * D, timeCost: 2, label: 'Fast' },
  now: { window: 30 * D, timeCost: 0.2, label: 'Economy' },
  cheapest: { window: 20 * D, timeCost: 0.02, label: 'Wait for window' },
};

export interface PairOptions {
  mode?: PairMode;
  /** At a world: the orbit to park in (autopilot.ts Arrival: altitude, apoapsis). */
  arrival?: Arrival;
  /** For a station: why it will not take the rock (null: it will). The trip is allowed, with a warning: she may park it there. */
  buyerNote?: (station: Body) => string | null;
  /**
   * Called when she has clamped on again after a change of grip, to set the
   * pair's figures (the game's fleet.reload; a frame may have ended with her
   * free and counted without the rock).
   */
  reload?: () => void;
}

/** Done beside a station: this near its centre (m) and this still against it (m/s); within DELIVER. */
export const PAIR_DONE = { gap: DELIVER.range - 300, speed: DELIVER.speed - 0.4 };
/** A change of grip: about this long and this much of the pair's delta-v (thrusters), for the dry run's figures. */
export const REGRIP = { time: 3600, dv: 15 };

/** A push's share of the drive along the way asked, for the mode's window: duty (theta / pi) x sin theta / theta. Full on a rock that does not turn. */
export function nominalShare(rock: Body, t: number, window: number): { share: number; duty: number; eff: number } {
  if (!(Math.abs(spinRate(rock, t)) > 1e-12)) return { share: 1, duty: 1, eff: 1 };
  const duty = window / Math.PI, eff = Math.sin(window) / window;
  return { share: duty * eff, duty, eff };
}

// ------------------------------------------------------------------ small vector helpers
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / (len(a) || 1));
const angle = (a: Vec3, b: Vec3) => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b)))));
const sinc = (x: number) => (x > 1e-9 ? Math.sin(x) / x : 1);

// ------------------------------------------------------------------ keeping clear of worlds
//
// A clamped pair has no flight through air (ship.ts pairDown, Ship.losePair):
// it is lost at a world's air top as at its surface. The pilot keeps every
// path it flies above the air with a quarter of airsafe.ts's margin to spare
// (and aims with all of it), or above an airless world's surface by 2% of its
// radius (less where its lowest safe orbit is lower, as autopilot.ts hitHeight).

/** The lowest a pair's path may come round a world, m from its centre. */
export function pairFloor(def: BodyDef): number {
  const top = airTopRadius(def);
  return top > 0 ? top + 0.25 * airMargin(def) : def.radius + Math.min(0.02 * def.radius, 0.9 * lowestOrbit(def).height);
}

/** The lowest the pilot aims a pair round a world, m from its centre: the air top and all its margin, or the floor. */
export function pairAim(def: BodyDef): number {
  const top = airTopRadius(def);
  return top > 0 ? top + airMargin(def) : pairFloor(def);
}

/** A path into (or too near) a world. */
export interface PairDip {
  body: Body;
  /** When, s. */
  t: number;
  /** Lowest point, m from the world's centre (0: struck it). */
  r: number;
}

/**
 * The first place along these predicted legs (ship.ts predictFrom) where the
 * pair would meet a world or come below its floor (pairFloor), no later than
 * tEnd; null if none.
 */
export function pathDip(patches: readonly Patch[], tEnd = Infinity): PairDip | null {
  for (const p of patches) {
    if (p.t0 > tEnd) break;
    const def = p.parent.def, floor = pairFloor(def);
    const hit = p.end === 'impact' && p.t1 <= tEnd;
    const low = patchLowest(p.t1 > tEnd ? { ...p, t1: tEnd } : p);
    if (!hit && !(low.r < floor)) continue;
    // When it goes below the floor (on the way down to its low point).
    let t = hit ? Math.min(p.t1, low.t) : low.t;
    if (!p.path) {
      const tc = timeAtRadius(p.el, def.mu, floor, p.t0, true);
      if (tc !== null && tc >= p.t0 && tc <= t) t = tc;
    }
    return { body: p.parent, t, r: hit ? Math.min(low.r, def.radius) : low.r };
  }
  return null;
}

/** In words: "into Saturn", "into the air of Earth", "within 30 km of the air of Saturn". */
export function dipText(d: PairDip): string {
  const def = d.body.def, top = airTopRadius(def);
  const km = (m: number) => `${Math.round(m / 1e3).toLocaleString('en-GB')} km`;
  if (d.r <= def.radius) return `into ${def.name}`;
  if (top > 0 && d.r < top) return `into the air of ${def.name}`;
  return top > 0 ? `within ${km(d.r - top)} of the air of ${def.name}` : `within ${km(d.r - def.radius)} of ${def.name}`;
}

/** The window theta (rad, within PUSH_WINDOW's range) whose sin(theta)/theta is s (s clamped to what the range gives). */
function windowOf(s: number): number {
  let lo = PUSH_WINDOW.min, hi = PUSH_WINDOW.max;
  if (s >= sinc(lo)) return lo;
  if (s <= sinc(hi)) return hi;
  for (let i = 0; i < 50; i++) {
    const mid = 0.5 * (lo + hi);
    if (sinc(mid) > s) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// ------------------------------------------------------------------ the grip

export interface Alignment {
  /** The drive can push that way from here at all (grapple.ts pushGate: at least 20% of the thrust along it). */
  ok: boolean;
  /** The window to fire in, rad. */
  window: number;
  /** Between the mean of her thrust and the way asked, rad: what the window cannot take out. */
  err: number;
  /** The pair's push along the way asked, per m/s2 of the drive: duty x efficiency. */
  share: number;
  reason: string;
}

/**
 * How a push along D (unit, system axes) goes from where she is clamped now:
 * the window that sets the mean of her thrust along D (see the header), or as
 * near as the window's range allows, and what is left over.
 */
export function alignPush(ship: Ship, D0: Vec3, window0: number): Alignment {
  const rock = ship.clampedTo!, L = ship.landed!, t = ship.t;
  const Du = unit(D0);
  const rep = pushRule(rock, L, t);
  const n = rep.nose;
  const spins = Math.abs(spinRate(rock, t)) > 1e-12;
  const k = bodyFrame(rock, t).z;
  let window = window0, err: number;
  if (!spins) err = angle(n, Du);
  else {
    const nk = dot(n, k), rho = Math.sqrt(Math.max(0, 1 - nk * nk));
    const dk = dot(Du, k), dp = Math.sqrt(Math.max(0, 1 - dk * dk));
    if (Math.acos(Math.min(1, Math.abs(nk))) <= PUSH_AXIS || dp < Math.sin(PUSH_AXIS)) {
      // No window: the drive fires throughout and the push averages to the axis (her side of it).
      err = angle(mul(k, Math.sign(nk) || 1), Du);
      if (dp < Math.sin(PUSH_AXIS) && rho > Math.sin(PUSH_AXIS)) err = angle(mul(k, nk), Du); // (a push along the axis from off the pole)
    } else {
      // atan2(rho s, nk) = atan2(dp, dk): s = nk dp / (rho dk).
      const den = rho * dk;
      const exact = Math.abs(den) < 1e-12 ? (nk * dp > 0 ? Infinity : nk * dp < 0 ? -Infinity : sinc(window0)) : (nk * dp) / den;
      window = windowOf(exact > 0 ? exact : -Infinity);
      err = Math.abs(Math.atan2(rho * sinc(window), nk) - Math.atan2(dp, dk));
    }
  }
  const g = pushGate(rock, L, t, Du, window);
  return { ok: g.ok, window: g.window >= Math.PI ? window : window, err, share: g.duty * g.efficiency, reason: g.reason };
}

/** A face this near square to the radial line will do to clamp on, rad (as grapple.ts equatorPoint). */
const GRIP_FACE = 7.5 * D;

/**
 * Where to clamp on for a push along D (unit, system axes) with the mode's
 * window: the latitude whose cone holds D (see the header), on a face square
 * to the radial line, as near the longitude `nearLon` (where she is) as
 * there is one (or, given `phaseAt`, as near the longitude that brings her
 * firing window round at that time: the turning rock's windows come once a
 * turn); at a pole for a push within 5 deg of the axis; on a rock that
 * does not turn, the point whose radial line runs along D.
 */
export function gripPoint(
  rock: Body, ground: Ground, t: number, D0: Vec3, window0: number, nearLon = 0, phaseAt?: number,
): { lat: number; lon: number; line: 'radial' | 'axis' } {
  const f = bodyFrame(rock, t), Du = unit(D0);
  let lat0: number, lon0 = nearLon;
  if (phaseAt !== undefined && Math.abs(spinRate(rock, t)) > 1e-12) {
    // Her nose points in along the radial line: at phaseAt it lies on D's bearing if she stands opposite it.
    const Df = toFixedAxes(bodyFrame(rock, phaseAt), Du);
    lon0 = Math.atan2(Df.y, Df.x) / D + 180;
  }
  if (!(Math.abs(spinRate(rock, t)) > 1e-12)) {
    // Her nose points in along the radial line: clamp where the ground faces away from D.
    const ll = latLon(toFixedAxes(f, mul(Du, -1)));
    lat0 = ll.lat;
    lon0 = ll.lon;
  } else {
    const dk = dot(Du, f.z), alpha = Math.acos(Math.max(-1, Math.min(1, dk)));
    if (Math.sin(alpha) < Math.sin(PUSH_AXIS)) {
      const p = polePoint(rock, ground, dk > 0 ? -1 : 1);
      return { lat: p.lat, lon: p.lon, line: 'axis' };
    }
    const c = Math.atan2(Math.sin(alpha), Math.cos(alpha) * sinc(window0));
    lat0 = c / D - 90;
    if (Math.abs(lat0) > 84) {
      const p = polePoint(rock, ground, lat0 > 0 ? 1 : -1);
      return { lat: p.lat, lon: p.lon, line: 'axis' };
    }
  }
  const lonWeight = (lon: number) => Math.abs(((((lon - lon0) % 360) + 540) % 360) - 180);
  // The faces round the latitude band that are square enough to clamp on. Where the longitude matters (her window
  // must come round at a set time, phaseAt: on a slowly turning rock, a ring piece turning once an orbit, there is
  // one window in many hours) the band is wider (the window, set by alignPush, takes up a few degrees of latitude)
  // and a face near that longitude is worth a few degrees of latitude.
  const band = phaseAt !== undefined ? [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 8, -8, 10, -10] : [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 3, -3];
  let squarest = { lat: lat0, lon: lon0, angle: Infinity };
  let best: { lat: number; lon: number; w: number } | null = null;
  for (const dl of band) {
    const lat = Math.max(-88, Math.min(88, lat0 + dl));
    for (let i = 0; i < 120; i++) {
      const lon = i * 3 - 180;
      const nrm = groundNormal(ground, lat, lon), u = fixedDir(lat, lon);
      const a = Math.acos(Math.max(-1, Math.min(1, dot(nrm, u))));
      if (a < squarest.angle) squarest = { lat, lon, angle: a };
      if (a > GRIP_FACE) continue;
      const w = lonWeight(lon) + (phaseAt !== undefined ? 3 * Math.abs(dl) : 0);
      if (!best || w < best.w) best = { lat, lon, w };
    }
    // (Without a time to meet, the first latitude with a square face will do, as before.)
    if (best && phaseAt === undefined) break;
  }
  if (best) return { lat: best.lat, lon: best.lon, line: 'radial' };
  return { lat: squarest.lat, lon: squarest.lon, line: 'radial' };
}

// ------------------------------------------------------------------ the course

type Act =
  /** loose: a burn along the orbit or across it, at an apsis or a node, that a few minutes either way hardly changes. */
  | { kind: 'burn'; dv: Vec3; t: number; centre: number | null; label: string; loose?: boolean }
  | { kind: 'wait'; until: number; label: string }
  | { kind: 'done'; message: string }
  | { kind: 'fail'; message: string };

type Orbit = { parent: Body; el: Elements };

/** Time allowed before a correction (and the first push of any leg), s: room for a change of grip first. */
const LEAD = 1800;
/** After a push ends, the next decision, s; after a crossing, s. */
const SETTLE = 300, CROSSED = 60;
const MAX_CORRECTIONS = 5;
/** A push may be flown from the grip she has if what the window cannot take out is under this much sideways, m/s (or 0.4% of the push). */
const SIDE_OK = 3;
/** A capture cut to this many times r / v of pushing at periapsis; refused beyond CAP_MAX of them. */
const CAP_K = 1.5, CAP_MAX = 4;
/** A world is aimed at no lower than where the capture takes at most this many times r / v (CAP_K's cut then needs no more passes than a few). */
const CAP_FEASIBLE = 1.2;

const impactParameter = (rp: number, vinf: number, mu: number) => rp * Math.sqrt(1 + (2 * mu) / (rp * vinf * vinf));
const apsisSpeed = (mu: number, r: number, x: number) => Math.sqrt((2 * mu * x) / (r * (r + x)));

/** The stand-off at a station that puts its berth well within DELIVER of its centre, m. */
export function pairStandoff(station: Body): number {
  const reach = reachOf(station);
  return Math.max(300, Math.min(2000, DELIVER.range - 1800 - reach));
}

/**
 * The decisions of a trip, the same for the real pair and the dry run's
 * stand-in: given the pair's orbit now, what to do next. It keeps the leg in
 * hand (burns still to come in this frame) and, on a transfer to a world, the
 * arrival time aimed for and the corrections made.
 */
class Course {
  /** The leg's burns still to come, each with the frame it was planned to be flown in and the leg's words. */
  private pending: { node: ManeuverNode; parent: Body; label: string }[] = [];
  private transfer: { to: Body; from: Body; t2: number; corrections: number } | null = null;
  /** The pair's mean push along the way, m/s2 (set at each decision). */
  private aEff = 1;
  constructor(readonly target: Body, readonly mode: PairMode, readonly arrival: Arrival | undefined, readonly rock: Body) {}

  /** The body the target is at that is a child of P (the next sphere to enter), or null. */
  private toward(P: Body): Body | null {
    let prev: Body | null = null;
    for (let b: Body | null = this.target; b; prev = b, b = b.parent) if (b === P) return prev;
    return null;
  }
  private within(P: Body): boolean {
    for (let b: Body | null = this.target; b; b = b.parent) if (b === P) return true;
    return false;
  }
  /**
   * The closest approach to aim for at G: the parking orbit there (the one
   * asked for, at the destination itself), or higher if the pair could not
   * be caught that low arriving at vinf (see the header: the push needed to
   * hold it, in at most CAP_FEASIBLE times r / v); the orbit is brought down
   * afterwards.
   */
  private rpWant(G: Body, vinf?: number): number {
    const a = this.arrival;
    let rp = parkingRadius(G);
    if (G === this.target && a?.altitude !== undefined) {
      const R = G.def.radius;
      rp = Math.min(Math.max(R + a.altitude, R * 1.02), Math.max(0.4 * G.soi, R * 1.06));
    }
    rp = Math.max(rp, pairAim(G.def));
    if (!(vinf! > 0)) return rp;
    const mu = G.def.mu;
    const fits = (r: number) => {
      const vp = Math.sqrt(vinf! * vinf! + (2 * mu) / r);
      const need = Math.max(0, vp - apsisSpeed(mu, r, Math.max(r, 0.5 * G.soi)));
      return need / this.aEff <= CAP_FEASIBLE * (r / vp);
    };
    while (!fits(rp) && rp < 0.25 * G.soi) rp *= 1.25;
    return rp;
  }

  private planArrival(): Arrival {
    return { ...this.arrival, timeCost: PAIR_MODES[this.mode].timeCost };
  }

  /** Alongside the station, within PAIR_DONE of its centre and still against it. */
  there(o: Orbit, t: number): { gap: number; speed: number } | null {
    const st = this.target;
    if (st.soi > 0 || st.parent !== o.parent || !st.def.elements) return null;
    const r = vec3(), v = vec3(), g = vec3(), gv = vec3();
    stateAt(o.el, o.parent.def.mu, t, r, v);
    stateAt(st.def.elements, st.orbitMu, t, g, gv);
    return { gap: len(sub(r, g)), speed: len(sub(v, gv)) };
  }

  /** The next sphere-of-influence crossing on the pair's rails (not into the rock itself). */
  private change(o: Orbit, t: number): { t: number; kind: 'enter' | 'exit'; body: Body } | null {
    const ev = findEvent(o.parent, o.el, t, false, this.rock);
    return (ev.kind === 'enter' || ev.kind === 'exit') && ev.body ? { t: ev.t, kind: ev.kind, body: ev.body } : null;
  }

  /**
   * What to do next. Every push it hands back has been flown ahead on the
   * rails (with the pair's mean push) and keeps the pair clear of every
   * world (pathDip): a push that would not is never made (the pilot stops,
   * saying why, if nothing else will do).
   */
  decide(o: Orbit, t: number, aEff: number): Act {
    const act = this.decideRaw(o, t, aEff);
    if (act.kind !== 'burn') return act;
    const d = this.unsafe(act, o, t, aEff);
    if (!d) return act;
    this.pending = [];
    this.transfer = null;
    return { kind: 'fail', message: `Stopped before a push (${act.label}) that would take ${this.rock.def.name} ${dipText(d)}` };
  }

  /**
   * Would this push leave the pair on a path into a world (or below its
   * floor)? Flown ahead as a fixed push with the pair's mean push, then on
   * the rails to `horizon` (default: the next burn in hand, if it is to be
   * flown in this frame). A dip at a world it is not round counts only within
   * two days of the push's end: further off, corrections on the way put the
   * pass right.
   */
  private unsafe(act: Extract<Act, { kind: 'burn' }>, o: Orbit, t: number, aEff: number, horizon?: number): PairDip | null {
    const mag = len(act.dv);
    const node: ManeuverNode = { t: Math.max(act.t, t), prograde: 0, normal: 0, radial: 0, inertial: { ...act.dv } };
    const next = this.pending[0];
    const tEnd = horizon ?? (next && next.parent === o.parent ? ignitionTime(next.node, aEff) : Infinity);
    const d = pathDip(predictFrom({ parent: o.parent, el: o.el, t }, [node], aEff, 8, undefined, this.rock), tEnd);
    if (!d) return null;
    return d.body === o.parent || d.t < node.t + mag / aEff + 2 * DAY ? d : null;
  }

  /** On the rails now (no push), the pair's path into the world it is round, if it is on one. */
  private danger(o: Orbit, t: number): PairDip | null {
    const d = pathDip(predictFrom({ parent: o.parent, el: o.el, t }, [], this.aEff, 4, undefined, this.rock));
    return d && d.body === o.parent && o.parent.def.kind !== 'star' ? d : null;
  }

  /**
   * The way out of a path into the world it is round: a push across the
   * radial line, the way she goes, that lifts the low point to where the
   * pilot aims (pairAim), centred anywhere on the way down before it is too
   * late (the earliest leaving time for a change of grip), the least found
   * that keeps the pair clear when flown as a real push. If none will do,
   * it says so, and what she can do.
   */
  private rescue(o: Orbit, t: number, aEff: number, dip: PairDip): Act {
    const P = o.parent, mu = P.def.mu;
    // Round a ringed world, an orbit reaching out to its rings is lifted clear of them too (ringsafe.ts: crossing them
    // at orbital speed wrecks her); one wholly within their inner edge only above the air.
    const H = ringHazard(P.def);
    const ringed = !!H && H.clear > 0 && apoapsis(o.el) > H.inner;
    const want = ringed ? Math.max(H!.clear, pairAim(P.def)) * 1.02 : pairAim(P.def) * 1.02;
    const T = o.el.e < 1 ? 2 * Math.PI * Math.sqrt(o.el.a ** 3 / mu) : Infinity;
    const end = Math.min(dip.t, t + (Number.isFinite(T) ? T : 30 * DAY));
    // Not before a change of grip could be made, and on a rock that turns slowly (a ring piece turns once an orbit),
    // half a firing window more: a push is flown from the opening of a whole window, whose middle is set on its centre.
    const w = Math.abs(spinRate(this.rock, t));
    const half = w > 0 ? Math.min(3 * 3600, PUSH_WINDOW.max / w) : 0;
    const first = t + Math.min(REGRIP.time + 600 + half, 0.5 * (end - t));
    let best: { dv: Vec3; t: number; tc: number; mag: number } | null = null;
    const r = vec3(), v = vec3();
    const N = 48;
    for (let i = 0; i <= N; i++) {
      const tc = first + ((end - first) * i) / N;
      stateAt(o.el, mu, tc, r, v);
      const rr = len(r);
      if (!(rr > want)) continue;
      const ru = unit(r), along = cross(unit(cross(r, v)), ru);
      const vr = dot(v, ru), vt = dot(v, along);
      const rpOf = (x: number) => periapsis(elementsFromState(r, add(mul(ru, vr), mul(along, x)), mu, tc));
      let lo = Math.max(vt, 0), hi = lo + 3 * Math.sqrt((2 * mu) / rr);
      if (rpOf(hi) < want) continue;
      for (let k = 0; k < 50; k++) {
        const mid = 0.5 * (lo + hi);
        if (rpOf(mid) < want) lo = mid;
        else hi = mid;
      }
      const need = hi - vt;
      if (!(need > 0)) continue;
      for (const k of [1, 1.1, 1.25, 1.5, 2]) {
        const mag = need * k;
        if (best && mag >= best.mag) break;
        const t0 = tc - mag / aEff / 2;
        if (t0 < t + 60) break;
        const dv = mul(along, mag);
        const node: ManeuverNode = { t: t0, prograde: 0, normal: 0, radial: 0, inertial: dv };
        const d = pathDip(predictFrom({ parent: P, el: o.el, t }, [node], aEff, 6, undefined, this.rock));
        if (d && d.body === P) continue;
        best = { dv, t: t0, tc, mag };
        break;
      }
    }
    const hrs = (s: number) => (s < 2 * 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 2 * DAY ? `${(s / 3600).toFixed(1)} h` : `${(s / DAY).toFixed(1)} days`);
    if (!best) {
      return {
        kind: 'fail',
        message: `${this.rock.def.name} is on a path ${dipText(dip)} in ${hrs(dip.t - t)}, and no push the pair can make in time keeps it clear. ` +
          `Let go (u) and take the ship away on her own, or push by hand`,
      };
    }
    const top = airTopRadius(P.def);
    return {
      kind: 'burn', dv: best.dv, t: best.t, centre: best.tc,
      label: `keeping clear of ${P.def.name} (its path was ${dipText(dip)} in ${hrs(dip.t - t)}): low point up to ` +
        (ringed ? `${Math.round(want / 1e3).toLocaleString('en-GB')} km from its centre, outside its rings` : `${Math.round((want - (top > 0 ? top : P.def.radius)) / 1e3).toLocaleString('en-GB')} km over ${top > 0 ? 'its air' : 'it'}`),
    };
  }

  private decideRaw(o: Orbit, t: number, aEff: number): Act {
    this.aEff = aEff;
    const at = this.there(o, t);
    if (at && at.gap <= PAIR_DONE.gap && at.speed <= PAIR_DONE.speed) {
      return { kind: 'done', message: `Alongside ${this.target.def.name}: ${(at.gap / 1000).toFixed(1)} km from its centre at ${at.speed.toFixed(2)} m/s` };
    }
    // On a path into this world (its surface, or its air): first of all, a push that keeps it clear.
    const dip = this.danger(o, t);
    if (dip) {
      this.pending = [];
      this.transfer = null;
      return this.rescue(o, t, aEff, dip);
    }
    const ch = this.change(o, t);
    // The leg in hand: its next burn, if the pair is still in the frame it was planned in (else it is planned afresh:
    // a burn planned for another world's sphere, flown here, would send the pair anywhere).
    if (this.pending.length) {
      const n = this.pending[0];
      if ((ch && ch.t < n.node.t) || n.parent !== o.parent) this.pending = [];
      else {
        this.pending.shift();
        const act = this.burnOf(n.node, o, t, aEff, n.label);
        if (act.kind !== 'burn' || !this.unsafe(act, o, t, aEff)) return act;
        this.pending = [];
      }
    }
    const P = o.parent, G = this.toward(P);
    // On the way to a world: aim again until the pass is right, then coast in.
    const tr = this.transfer;
    if (tr && tr.to === G && tr.from === P) {
      const enc = ch && ch.kind === 'enter' && ch.body === G ? this.encounter(o, ch.t, G) : null;
      const want = this.rpWant(G, enc ? Math.sqrt(Math.max(0, G.def.mu / -enc.el.a)) : this.approach(o, tr.t2, G));
      const tol = Math.max(50e3, 0.03 * want);
      const safe = enc && enc.rp > Math.max(G.def.radius * 1.02 + 30e3, pairFloor(G.def));
      if (enc && safe && Math.abs(enc.rp - want) <= tol) {
        return { kind: 'wait', until: ch!.t + CROSSED, label: `coasting to ${G.def.name}: closest approach ${Math.round((enc.rp - G.def.radius) / 1e3).toLocaleString('en-GB')} km up` };
      }
      if (tr.corrections < MAX_CORRECTIONS) {
        const c = this.correction(o, t, G, want, enc);
        if (c && (c.kind !== 'burn' || !this.unsafe(c, o, t, aEff))) {
          tr.corrections++;
          return c;
        }
      }
      if (enc && safe) return { kind: 'wait', until: ch!.t + CROSSED, label: `coasting to ${G.def.name}` };
    }
    // (Kept while she climbs out of the world she leaves from: the transfer it began goes on beyond.)
    if (!(tr && P.parent && tr.from === P.parent && tr.from !== P)) this.transfer = null;
    // Leaving this world's neighbourhood for good: coast out first.
    if (ch && ch.kind === 'exit' && !this.within(P)) return { kind: 'wait', until: ch.t + CROSSED, label: `coasting out of ${P.def.name}'s sphere` };

    // A station round this world: first an orbit like its own (captured, in its plane, at its height), then the meeting.
    const st = this.target;
    if (!(st.soi > 0) && st.parent === P && P.def.kind !== 'star' && st.def.elements && this.phase !== 'meet') {
      const R = P.def.radius, a = st.def.elements.a;
      const bound = o.el.e < 1 && apoapsis(o.el) < 0.9 * P.soi;
      if (bound) {
        const plane = this.planeChange(o, t, aEff);
        if (plane) return plane;
        const near = (x: number) => Math.abs(x - a) <= Math.max(30e3, 0.02 * a);
        if (near(periapsis(o.el)) && near(apoapsis(o.el))) this.phase = 'meet';
      }
      if (this.phase !== 'meet') return this.leg(o, t, aEff, P, { altitude: a - R, apoapsis: a - R, timeCost: PAIR_MODES[this.mode].timeCost }, null);
    }
    if (!(st.soi > 0) && st.parent === P && st.def.elements) return this.meet(o, t, aEff);
    return this.leg(o, t, aEff, this.target, this.planArrival(), at);
  }

  /** Coasting on a phasing orbit until then. */
  private phasing = -Infinity;

  /**
   * If the berth is more than 50 km round the orbit from her: a push along
   * her orbit now that sets its period so that after N turns she is back
   * here as the berth comes round (N chosen for the least delta-v, there and
   * back, plus the time), never lower than 150 km over the ground. Null when
   * near enough for a hop.
   */
  private phasingBurn(o: Orbit, t: number, aEff: number, Pst: number): Act | null {
    const P = o.parent, mu = P.def.mu, st = this.target;
    const t1 = t + LEAD;
    const r = vec3(), v = vec3();
    stateAt(o.el, mu, t1, r, v);
    const g = vec3(), gv = vec3();
    stateAt(st.def.elements!, st.orbitMu, t1, g, gv);
    const hs = unit(cross(g, gv));
    const b = this.berth(1, t1).r;
    const ang = (x: Vec3) => {
      const u = unit(sub(x, mul(hs, dot(x, hs))));
      const e1 = unit(sub(g, mul(hs, dot(g, hs)))), e2 = cross(hs, e1);
      return Math.atan2(dot(u, e2), dot(u, e1));
    };
    let phi = ang(b) - ang(r);
    phi = Math.atan2(Math.sin(phi), Math.cos(phi));
    if (Math.abs(phi) * len(r) < 50e3) return null;
    const n = (2 * Math.PI) / Pst, rr = len(r), vv = len(v);
    let best: { N: number; dv: number; cost: number; T: number } | null = null;
    for (let N = 1; N <= 60; N++) {
      const T = (2 * Math.PI * N - phi) / n, Pp = T / N;
      const a = Math.cbrt(mu * (Pp / (2 * Math.PI)) ** 2);
      if (2 * a - rr < P.def.radius + 150e3 || 2 * a - rr > 0.5 * P.soi) continue; // the other apsis
      const dv = Math.sqrt(mu * (2 / rr - 1 / a)) - vv;
      const cost = 2 * Math.abs(dv) + (T / 3600) * PAIR_MODES[this.mode].timeCost;
      if (!best || cost < best.cost) best = { N, dv, cost, T };
    }
    if (!best) return null;
    this.phasing = t1 + best.T - 0.3 * Pst;
    const dv = mul(unit(v), best.dv), mag = Math.abs(best.dv);
    return { kind: 'burn', dv, t: Math.max(t1 - mag / aEff / 2, t + 60), centre: t1, label: `phasing orbit: ${best.N} turns to come round to ${st.def.name}`, loose: true };
  }

  /** The match at the end of a hop to a station's berth: when, and which berth (1 behind it, -1 ahead). */
  private hop: { t2: number; side: number } | null = null;

  /** A berth beside the station on its own orbit, `side` 1 behind it or -1 ahead, at time t. */
  private berth(side: number, t: number): { r: Vec3; v: Vec3 } {
    const st = this.target, e = st.def.elements!;
    const r = vec3(), v = vec3();
    stateAt({ ...e, M0: e.M0 - (side * (reachOf(st) + pairStandoff(st))) / e.a }, st.orbitMu, t, r, v);
    return { r, v };
  }

  /**
   * Meeting a station whose orbit the pair shares (near enough): a hop to a
   * berth behind it or ahead on its own orbit, never to the station itself,
   * by Lambert's problem over departures in the next two orbits and flights
   * of a twentieth of an orbit to one and a half, the cheapest whose path
   * keeps a kilometre clear of the structure; then the match there. Hop by
   * hop until she lies still at a berth (PAIR_DONE).
   */
  private meet(o: Orbit, t: number, aEff: number): Act {
    const P = o.parent, mu = P.def.mu, st = this.target;
    if (this.hop) {
      const { t2, side } = this.hop;
      this.hop = null;
      if (t2 > t) {
        const r = vec3(), v = vec3();
        stateAt(o.el, mu, t2, r, v);
        const dv = sub(this.berth(side, t2).v, v);
        const mag = len(dv);
        if (mag > 0.01) return { kind: 'burn', dv, t: Math.max(t2 - mag / aEff / 2, t + 60), centre: t2, label: `matching ${st.def.name}'s orbit at the berth` };
      }
    }
    const Pst = 2 * Math.PI * Math.sqrt(st.def.elements!.a ** 3 / st.orbitMu);
    if (this.phasing > t) return { kind: 'wait', until: this.phasing, label: `phasing: coming round to ${st.def.name}` };
    // Far round the orbit from it: a phasing orbit first, its period set so that after N turns the berth comes round to her.
    const far = this.phasingBurn(o, t, aEff, Pst);
    if (far) return far;
    const g = vec3(), gv = vec3(), r = vec3(), v = vec3();
    let best: { t1: number; t2: number; side: number; dv: Vec3; cost: number } | null = null;
    // A kilometre clear of the structure; failing that (she is close already), a few hundred metres.
    for (const clear of [reachOf(st) + 1000, reachOf(st) + 300]) {
    if (best) break;
    for (let i = 0; i <= 48; i++) {
      const t1 = t + LEAD + (Pst * i) / 24;
      stateAt(o.el, mu, t1, r, v);
      const s1 = { r: { ...r }, v: { ...v } };
      const h = unit(cross(s1.r, s1.v));
      for (const f of [0.04, 0.06, 0.08, 0.1, 0.12, 0.16, 0.2, 0.25, 0.3, 0.35, 0.4]) {
        const tof = f * Pst, t2 = t1 + tof;
        for (const side of [1, -1]) {
          const b = this.berth(side, t2);
          const L = lambert(s1.r, b.r, tof, mu, h);
          if (!L) continue;
          const dv1 = sub(L.v1, s1.v), dv2 = sub(b.v, L.v2);
          const cost = len(dv1) + len(dv2) + ((t1 - t + tof) / 3600) * PAIR_MODES[this.mode].timeCost * 0.2;
          if (best && cost >= best.cost) continue;
          // Clear of the structure all the way (but for the berth itself, which is clear by its stand-off).
          const el = elementsFromState(s1.r, L.v1, mu, t1);
          let ok = periapsis(el) > P.def.radius * 1.02 + 50e3 || periapsis(el) > Math.min(len(s1.r), len(b.r)) - 1e3;
          for (let k = 1; k < 40 && ok; k++) {
            const tt = t1 + (tof * k) / 40;
            stateAt(el, mu, tt, r, v);
            stateAt(st.def.elements!, st.orbitMu, tt, g, gv);
            if (len(sub(r, g)) < clear) ok = false;
          }
          if (ok) best = { t1, t2, side, dv: dv1, cost };
        }
      }
    }
    }
    if (!best) return { kind: 'fail', message: `No safe way in to ${st.def.name}'s berth found` };
    this.hop = { t2: best.t2, side: best.side };
    const mag = len(best.dv);
    return { kind: 'burn', dv: best.dv, t: Math.max(best.t1 - mag / aEff / 2, t + 60), centre: best.t1, label: `closing on ${st.def.name}: ${((best.t2 - best.t1) / 60).toFixed(0)} min hop to the berth ${best.side > 0 ? 'behind' : 'ahead of'} it` };
  }

  /** Drop what is in hand (the leg's burns to come, the transfer being aimed): the next decision plans afresh. */
  reset(): void {
    this.pending = [];
    this.transfer = null;
  }

  /** Where the meeting with a station stands: 'shape' while matching its orbit, 'meet' once matched. */
  private phase: 'shape' | 'meet' = 'shape';

  /** The next leg by autopilot.ts planLeg on a stand-in with the pair's push, its first burn now and the rest in hand. */
  private leg(o: Orbit, t: number, aEff: number, target: Body, arrival: Arrival, at: { gap: number; speed: number } | null): Act {
    const P = o.parent, G = this.toward(P);
    // Planned from a little ahead (on the rails), so that a change of grip fits in before the first push;
    // failing that (the search can miss), from other starts.
    const ch = this.change(o, t);
    let leg: ReturnType<typeof planLeg> = { status: 'failed', message: `No way to ${target.def.name} found`, nodes: [] };
    // Each leg found is flown ahead: one whose first push would take the pair into a world is passed over.
    let first: { nodes: ManeuverNode[]; act: Act } | null = null, unsafe = '';
    for (const lead of ch && ch.t < t + 3 * LEAD ? [0] : [LEAD, 2 * LEAD, 0, 3600 + LEAD]) {
      const proxy = new Ship(o.parent, o.el, t + lead);
      proxy.accel = aEff;
      proxy.exhaustVelocity = 1e12;
      proxy.dvCapacity = 1e9;
      leg = planLeg(proxy, target, this.mode === 'fast' ? 'now' : this.mode, arrival);
      if (leg.status !== 'planned') {
        if (leg.status === 'failed') continue;
        break;
      }
      const nodes = leg.nodes.filter((n) => nodeMagnitude(n) > 0);
      if (!nodes.length) break;
      const act = this.burnOf(nodes[0], o, t, aEff, leg.message);
      const d = act.kind === 'burn' ? this.unsafe(act, o, t, aEff, nodes[1] ? ignitionTime(nodes[1], aEff) : Infinity) : null;
      if (!d) {
        first = { nodes, act };
        break;
      }
      unsafe = `${leg.message}: its first push would take ${this.rock.def.name} ${dipText(d)}`;
      leg = { status: 'failed', message: unsafe, nodes: [] };
    }
    if (leg.status === 'failed') return { kind: 'fail', message: unsafe ? `No safe way on found. ${unsafe}` : leg.message };
    if (leg.status === 'arrived') {
      if (target !== this.target) {
        // In the orbit asked for on the way: on to the station.
        this.phase = 'meet';
        return { kind: 'wait', until: t + 60, label: `in ${target.def.name} orbit at the station's height: meeting it` };
      }
      return { kind: 'done', message: at ? `Alongside ${this.target.def.name}: ${(at.gap / 1000).toFixed(1)} km from its centre at ${at.speed.toFixed(2)} m/s` : leg.message };
    }
    if (!first) return { kind: 'fail', message: `Nothing to push: ${leg.message}` };
    const nodes = first.nodes;
    // Each burn still to come with the frame it is to be flown in (as the leg would be flown).
    const legs = predictFrom({ parent: P, el: o.el, t }, nodes, aEff, 16, undefined, this.rock);
    this.pending = nodes.slice(1).map((n) => {
      const ti = ignitionTime(n, aEff);
      return { node: n, parent: legs.find((p) => p.t0 <= ti && ti <= p.t1)?.parent ?? P, label: leg.message };
    });
    if (G && G.soi > 0 && nodes.length > 1) this.transfer = { to: G, from: P, t2: nodes[nodes.length - 1].t, corrections: 0 };
    else if (!G && P.parent && nodes.length > 1) {
      // Leaving this world for one round its parent: the transfer is aimed again on the way there, as one begun there would be.
      const G2 = this.toward(P.parent);
      if (G2 && G2.soi > 0) this.transfer = { to: G2, from: P.parent, t2: nodes[nodes.length - 1].t, corrections: 0 };
    }
    const act = first.act;
    // A departure on a transfer is timed to the minute: its arrival hangs on it.
    if (act.kind === 'burn' && this.transfer) act.loose = false;
    return act;
  }

  /**
   * Into the station's plane: a push across the orbit where it crosses the
   * station's plane, at the crossing farther out (cheaper), turning only the
   * part of her velocity along the orbit. Cut to what the pass allows (the
   * rest on the next pass). Null within 0.3 deg.
   */
  private planeChange(o: Orbit, t: number, aEff: number): Act | null {
    const st = this.target, mu = o.parent.def.mu;
    const g = vec3(), gv = vec3(), r = vec3(), v = vec3();
    stateAt(st.def.elements!, st.orbitMu, t, g, gv);
    const hs = unit(cross(g, gv));
    stateAt(o.el, mu, t, r, v);
    const h = unit(cross(r, v));
    const di = angle(h, hs);
    if (di < 0.3 * D) return null;
    // The two crossings within the next orbit: where r . hs changes sign.
    const T = 2 * Math.PI * Math.sqrt(o.el.a ** 3 / mu), N = 360;
    const f = (tt: number) => (stateAt(o.el, mu, tt, r, v), dot(r, hs));
    let best: { t: number; r: number } | null = null;
    let t0 = t + LEAD, f0 = f(t0);
    for (let i = 1; i <= N; i++) {
      const t1 = t + LEAD + (T * i) / N, f1 = f(t1);
      if (f0 * f1 <= 0) {
        let lo = t0, hi = t1, flo = f0;
        for (let k = 0; k < 50; k++) {
          const mid = 0.5 * (lo + hi), fm = f(mid);
          if (fm * flo <= 0) hi = mid;
          else (lo = mid), (flo = fm);
        }
        f(hi);
        if (!best || len(r) > best.r) best = { t: hi, r: len(r) };
      }
      t0 = t1;
      f0 = f1;
    }
    if (!best) return null;
    stateAt(o.el, mu, best.t, r, v);
    const ru = unit(r), vr = mul(ru, dot(v, ru)), vt = sub(v, vr);
    const turned = mul(unit(cross(hs, ru)), len(vt));
    const dv = sub(turned, vt);
    let mag = len(dv);
    const tau = len(r) / len(v), cap = aEff * tau * CAP_K;
    let label = `into ${st.def.name}'s plane (${(di / D).toFixed(1)}°)`;
    if (mag > cap) {
      dv.x *= cap / mag; dv.y *= cap / mag; dv.z *= cap / mag;
      mag = cap;
      label += ', part of it this pass';
    }
    return { kind: 'burn', dv, t: Math.max(best.t - mag / aEff / 2, t + 60), centre: best.t, label, loose: true };
  }

  /** Speed against G at time t2 on the rails now (no pass yet: the approach speed to aim with). */
  private approach(o: Orbit, t2: number, G: Body): number {
    const r = vec3(), v = vec3(), g = vec3(), gv = vec3();
    stateAt(o.el, o.parent.def.mu, t2, r, v);
    stateAt(G.def.elements!, G.orbitMu, t2, g, gv);
    return len(sub(v, gv));
  }

  /** On the rails now: the pass at G entered at time tIn (its periapsis), and the approach speed. */
  private encounter(o: Orbit, tIn: number, G: Body): { rp: number; el: Elements } {
    const r = vec3(), v = vec3();
    stateAt(o.el, o.parent.def.mu, tIn, r, v);
    enterFrame(G, r, v, tIn);
    const el = elementsFromState(r, v, G.def.mu, tIn);
    return { rp: periapsis(el), el };
  }

  /**
   * A correction now: Lambert's problem from the pair's place (after a short
   * lead) to the point beside G at the arrival time aimed for that gives the
   * pass asked for (as autopilot.ts aimTransfer aims), with the aim scaled by
   * how the present pass came out against the impact parameter it was aimed at.
   */
  private correction(o: Orbit, t: number, G: Body, want: number, enc: { rp: number; el: Elements } | null): Act | null {
    if (enc) {
      const n = this.nudge(o, t, G, want);
      if (n) return n;
    }
    const tr = this.transfer!, P = o.parent, mu = P.def.mu;
    const tc = t + LEAD, t2 = tr.t2;
    if (!(t2 > tc + DAY)) return null;
    const s = { r: vec3(), v: vec3() }, c = { r: vec3(), v: vec3() }, g = { r: vec3(), v: vec3() };
    stateAt(o.el, mu, tc, s.r, s.v);
    stateAt(o.el, mu, t2, c.r, c.v);
    stateAt(G.def.elements!, G.orbitMu, t2, g.r, g.v);
    const h = unit(cross(s.r, s.v));
    let vinf = sub(c.v, g.v);
    // How the present pass came out: the miss across the approach, against the closest approach it gives.
    let scale = 1;
    if (enc) {
      const miss = sub(c.r, g.r), vu = unit(vinf);
      const across = len(sub(miss, mul(vu, dot(miss, vu))));
      const ideal = impactParameter(enc.rp, len(vinf), G.def.mu);
      if (across > 0 && ideal > 0) scale = Math.max(0.5, Math.min(2, across / ideal));
    }
    let L: { v1: Vec3; v2: Vec3 } | null = null;
    for (let i = 0; i < 4; i++) {
      const b = impactParameter(want, Math.max(1, len(vinf)), G.def.mu) * scale;
      const side = unit(cross(vinf, unit(cross(g.r, g.v))));
      L = lambert(s.r, add(g.r, mul(side, b)), t2 - tc, mu, h);
      if (!L) return null;
      vinf = sub(L.v2, g.v);
    }
    const dv = sub(L!.v1, s.v);
    if ((globalThis as any).DBG) console.log('corr', G.def.id, 'dv', len(dv).toFixed(1), 'tof h', ((t2 - tc) / 3600).toFixed(1), 'enc', enc && (enc.rp / 1e3).toFixed(0), 'want', (want / 1e3).toFixed(0), 'scale', scale.toFixed(2), 'pe', (periapsis(o.el) / 1e3).toFixed(0), 'ap', (apoapsis(o.el) / 1e3).toFixed(0), 'P', P.def.id);
    if (len(dv) < 0.02) return null;
    return { kind: 'burn', dv, t: tc, centre: null, label: `correction for ${G.def.name}` };
  }

  /**
   * A small correction when the pass at G is already in sight: Newton's
   * method on the miss vector (B, the impact parameter across the approach)
   * at G's sphere, with its slopes against pushes along, across and out
   * taken on the rails, for the least push that brings B to the closest
   * approach wanted on the side it is already on. Null if no such push of
   * under a tenth of the speed against G is found.
   */
  private nudge(o: Orbit, t: number, G: Body, want: number): Act | null {
    const P = o.parent, mu = P.def.mu, tc = t + LEAD;
    const r0 = vec3(), v0 = vec3();
    stateAt(o.el, mu, tc, r0, v0);
    const miss = (dv: Vec3): { B: Vec3; vinf: number; vh: Vec3 } | null => {
      const el = elementsFromState(r0, add(v0, dv), mu, tc);
      const ev = findEvent(P, el, tc, false, this.rock);
      if (ev.kind !== 'enter' || ev.body !== G) return null;
      const r = vec3(), v = vec3();
      stateAt(el, mu, ev.t, r, v);
      enterFrame(G, r, v, ev.t);
      const E = dot(v, v) / 2 - G.def.mu / len(r);
      if (!(E > 0)) return null;
      const vinf = Math.sqrt(2 * E), vh = unit(v);
      const across = sub(r, mul(vh, dot(r, vh)));
      return { B: mul(unit(across), len(cross(r, v)) / vinf), vinf, vh };
    };
    const m0 = miss(vec3());
    if (!m0) return null;
    const e1 = unit(m0.B), e2 = cross(m0.vh, e1);
    // On the side that brings her round G the way the station goes round it, or else G round its own parent
    // (as the transfer was aimed): B along v x n.
    const st = this.target, n = vec3(), gr = vec3(), gv = vec3();
    if (!(st.soi > 0) && st.parent === G && st.def.elements) stateAt(st.def.elements, st.orbitMu, tc, gr, gv);
    else stateAt(G.def.elements!, G.orbitMu, tc, gr, gv);
    Object.assign(n, unit(cross(gr, gv)));
    const side = cross(m0.vh, n);
    const goal = mul(len(side) > 0.1 ? unit(side) : e1, impactParameter(want, m0.vinf, G.def.mu));
    const pro = unit(v0), nor = unit(cross(r0, v0)), rad = cross(nor, pro);
    const axes = [pro, nor, rad];
    let dv = vec3();
    let m = m0;
    for (let it = 0; it < 6; it++) {
      const err = sub(goal, m.B);
      const ex = dot(err, e1), ey = dot(err, e2);
      if (len(err) < 1e3) break;
      // Slopes of B (in e1, e2) against a push of h along each axis.
      const h = Math.max(0.05, 1e-4 * len(v0));
      const J: number[][] = [];
      for (const a of axes) {
        const mm = miss(add(dv, mul(a, h)));
        if (!mm) return null;
        const d = sub(mm.B, m.B);
        J.push([dot(d, e1) / h, dot(d, e2) / h]);
      }
      // Least-norm step: x = J^T (J J^T)^-1 err, J 2x3 (columns per axis).
      const a11 = J.reduce((q, c) => q + c[0] * c[0], 0), a12 = J.reduce((q, c) => q + c[0] * c[1], 0), a22 = J.reduce((q, c) => q + c[1] * c[1], 0);
      const det = a11 * a22 - a12 * a12;
      if (!(Math.abs(det) > 0)) return null;
      const y1 = (a22 * ex - a12 * ey) / det, y2 = (a11 * ey - a12 * ex) / det;
      let step = vec3();
      axes.forEach((a, i) => (step = add(step, mul(a, J[i][0] * y1 + J[i][1] * y2))));
      // No more than a tenth of the approach speed a step: the slopes are only good near.
      const cap = 0.1 * m.vinf;
      if (len(step) > cap) step = mul(step, cap / len(step));
      const next = miss(add(dv, step));
      if (!next) return null;
      dv = add(dv, step);
      m = next;
    }
    const mag = len(dv);
    if (mag < 0.02 || mag > 0.1 * m0.vinf) return null;
    const rp = (() => {
      const b = len(m.B), vi = m.vinf, mu2 = G.def.mu;
      return (-mu2 + Math.sqrt(mu2 * mu2 + b * b * vi ** 4)) / (vi * vi);
    })();
    if (Math.abs(rp - want) > Math.max(50e3, 0.03 * want) || rp < Math.max(G.def.radius * 1.02 + 30e3, pairFloor(G.def))) return null;
    return { kind: 'burn', dv, t: tc, centre: null, label: `correction for ${G.def.name}` };
  }

  /**
   * A planned node as a push: its delta-v (fixed direction, from the orbit at
   * the node: centred nodes are flown centred on it), and for a burn at a
   * world's periapsis, cut to what the pass allows (see the header).
   */
  private burnOf(n: ManeuverNode, o: Orbit, t: number, aEff: number, label: string): Act {
    let mag = nodeMagnitude(n);
    if (n.inertial) return { kind: 'burn', dv: { ...n.inertial }, t: Math.max(n.t, t + 60), centre: null, label };
    const tC = n.t;
    const patch = predictFrom({ parent: o.parent, el: o.el, t }, [], aEff, 6, undefined, this.rock).find((p) => p.t0 <= tC && tC <= p.t1) ??
      { parent: o.parent, el: o.el };
    const r = vec3(), v = vec3(), dv = vec3();
    stateAt(patch.el, patch.parent.def.mu, tC, r, v);
    nodeDeltaV(r, v, n, dv);
    const P = patch.parent;
    if (n.normal === 0 && n.radial === 0 && P.def.kind !== 'star' && P.def.mu > 0) {
      const tau = len(r) / len(v), cap = aEff * tau * CAP_K;
      if (mag > cap) {
        const mu = P.def.mu, rr = len(r), vv = len(v);
        const E = (vv * vv) / 2 - mu / rr;
        const el = elementsFromState(r, v, mu, tC);
        let dvMin = 0;
        if (E >= 0 || apoapsis(el) > 0.6 * P.soi) dvMin = Math.max(0, vv - apsisSpeed(mu, rr, Math.max(rr, 0.5 * P.soi)));
        if (dvMin > CAP_MAX * aEff * tau) {
          return {
            kind: 'fail',
            message: `The pair pushes too weakly to be caught by ${P.def.name}: it needs ${(dvMin / 1000).toFixed(2)} km/s at closest approach, ` +
              `${(dvMin / aEff / 3600).toFixed(1)} h of pushing, where it passes in about ${(tau / 3600).toFixed(1)} h`,
          };
        }
        const k = Math.min(mag, Math.max(cap, 1.15 * dvMin)) / mag;
        dv.x *= k; dv.y *= k; dv.z *= k;
        mag *= k;
        label = `${label} (cut to ${(mag / 1000).toFixed(2)} km/s this pass)`;
      }
    }
    return { kind: 'burn', dv, t: Math.max(tC - mag / aEff / 2, t + 60), centre: tC, label, loose: n.normal === 0 && n.radial === 0 };
  }
}

/** Hide the rock from the planner while it plans: it would otherwise be "entered" by a stand-in at its own centre. */
function hidingRock<T>(rock: Body, f: () => T): T {
  const soi = rock.soi;
  rock.soi = 0;
  try {
    return f();
  } finally {
    rock.soi = soi;
  }
}

// ------------------------------------------------------------------ the dry run

export interface PairBurn {
  /** Ignition, ship's clock. */
  t: number;
  label: string;
  /** Delta-v along the way asked, m/s. */
  dv: number;
}

export interface PairPlan {
  ok: boolean;
  /** Why not (with the figures), when not ok. */
  reason: string;
  /** Allowed, but said: a station that does not take rock, say. */
  warnings: string[];
  target: string;
  mode: PairMode;
  burns: PairBurn[];
  /** Delta-v along the ways asked, all burns, m/s. */
  dv: number;
  /** The drive's delta-v fired for it (and the changes of grip), m/s of the pair's. */
  firing: number;
  /** The pair's delta-v left in the tanks now, m/s. */
  dvLeft: number;
  /** Of full tanks: used by the trip, and left after it (0-1). */
  tanksUsed: number;
  tanksAfter: number;
  /** Changes of grip expected (each a short hop over the rock's face). */
  regrips: number;
  /** The pair's mean push along the way, m/s2. */
  accel: number;
  /** Arrival, ship's clock; and the trip's length, days. */
  arrive: number;
  days: number;
  /** The line to show before committing: "This will take 290 days and 60% of the tanks". */
  summary: string;
  /** The end: the dry run's last word. */
  end: string;
}

/** Share of full tanks still aboard after `spent` of the pair's delta-v (ship.ts Ship.propellant). */
function tankShare(cap: number, ve: number, spent: number): number {
  const full = 1 - Math.exp(-cap / ve);
  return Math.max(0, (Math.exp(-spent / ve) - Math.exp(-cap / ve)) / full);
}

/** Why the pair cannot be flown at all (null: it can). */
export function pairRefusal(ship: Ship, mode: PairMode = 'now'): string | null {
  const rock = ship.clampedTo;
  if (!rock) return 'Not clamped to a rock';
  if (!rock.parent || !rock.def.elements) return `${rock.def.name} has no orbit to change`;
  const why = ship.pushRefusal();
  if (why && why !== 'tanks empty' && !/line of thrust|nose points/.test(why)) return `Cannot push: ${why}`;
  if (ship.dvLeft <= 0) return 'Tanks empty';
  if (!ship.groundOf(rock)) return `No ground model for ${rock.def.name}`;
  const a = ship.accel * nominalShare(rock, ship.t, PAIR_MODES[mode].window).share;
  const t = (kg: number) => `${Math.round(kg / 1000).toLocaleString('en-GB')} t`;
  // A thousand metres a second must be pushable in a month, and the tanks must hold a few hundred.
  if (a * 30 * DAY < 1000 || ship.dvLeft < 300) {
    return `${rock.def.name} is too massive for her: ${t(rockMass(rock))} gets ${a.toExponential(1)} m/s² along the way ` +
      `(${(1000 / a / DAY).toFixed(0)} days a km/s) and ${ship.dvLeft.toFixed(0)} m/s from the tanks as they are`;
  }
  return null;
}

/**
 * The whole trip flown on a stand-in with the pair's mean push (no time
 * passes for the real pair): the burns, delta-v, propellant, time and arrival,
 * or why not.
 */
export function planPair(ship: Ship, target: Body, opts: PairOptions = {}): PairPlan {
  const mode = opts.mode ?? 'now';
  const rock = ship.clampedTo;
  const base: PairPlan = {
    ok: false, reason: '', warnings: [], target: target.def.name, mode, burns: [], dv: 0, firing: 0, dvLeft: ship.dvLeft,
    tanksUsed: 0, tanksAfter: ship.propellant, regrips: 0, accel: 0, arrive: ship.t, days: 0, summary: '', end: '',
  };
  const no = pairRefusal(ship, mode);
  if (no) return { ...base, reason: no };
  if (target === rock) return { ...base, reason: `Already clamped to ${target.def.name}` };
  if (target.def.kind === 'star') return { ...base, reason: `Choose a world or a station round ${target.def.name}` };
  if (!(target.soi > 0)) {
    const note = opts.buyerNote?.(target);
    if (note) base.warnings.push(`${note}: she may park the rock there, but not sell it`);
  }
  const win = PAIR_MODES[mode].window;
  const ns = nominalShare(rock!, ship.t, win);
  const aEff = ship.accel * ns.share;
  base.accel = aEff;
  const overhead = 1 + (ship.pushReport()?.overhead ?? 0);
  const course = new Course(target, mode, opts.arrival, rock!);
  const o0 = ship.flightOrbit();
  return hidingRock(rock!, () => {
    const p = new Ship(o0.parent, o0.el, ship.t);
    p.accel = aEff;
    p.exhaustVelocity = 1e12;
    p.dvCapacity = 1e9;
    let last: Vec3 | null = null;
    let end = '', ok = false;
    for (let step = 0; step < 80 && p.t < ship.t + 20 * 365.25 * DAY; step++) {
      const a = course.decide({ parent: p.parent, el: p.el }, p.t, aEff);
      if (a.kind === 'fail') return { ...base, reason: a.message, burns: base.burns };
      if (a.kind === 'done') { end = a.message; ok = true; break; }
      if (a.kind === 'wait') {
        p.advance(Math.max(p.t, a.until));
        if (p.crashed || p.airNow) return { ...base, reason: `On that course the pair would be lost against ${p.parent.def.name}` };
        continue;
      }
      const mag = len(a.dv);
      const dir = unit(a.dv);
      // A change of grip, if this push lies outside the cone of the last one (the first: from her grip now).
      const need = step === 0 && ship.clampedTo ? alignPush(ship, dir, win) : null;
      if (need ? !need.ok || need.err * mag > Math.max(1, 0.004 * mag) : !last || angle(last, dir) > 2 * D) base.regrips++;
      last = dir;
      base.burns.push({ t: a.t, label: a.label, dv: mag });
      base.dv += mag;
      p.nodes = [{ t: Math.max(a.t, p.t), prograde: 0, normal: 0, radial: 0, inertial: a.dv }];
      p.armed = true;
      const tEnd = Math.max(a.t, p.t) + mag / aEff;
      p.advance(tEnd + 1);
      if (p.crashed || p.airNow) return { ...base, reason: `On that course the pair would strike ${p.parent.def.name}` };
      p.advance(Math.max(p.t, tEnd + SETTLE));
      if (p.crashed || p.airNow) return { ...base, reason: `On that course the pair would be lost against ${p.parent.def.name}` };
    }
    if (!ok) return { ...base, reason: `No way to ${target.def.name} found within 80 burns` };
    const firing = (base.dv / ns.eff) * overhead + base.regrips * REGRIP.dv;
    const after = tankShare(ship.dvCapacity, ship.exhaustVelocity, ship.dvSpent + firing);
    const plan: PairPlan = {
      ...base, ok: true, firing, arrive: p.t, days: (p.t - ship.t) / DAY, end,
      tanksUsed: ship.propellant - after, tanksAfter: after,
    };
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    plan.summary = `${PAIR_MODES[mode].label} to ${target.def.name}: ${plan.days < 2 ? `${(plan.days * 24).toFixed(0)} hours` : `${Math.round(plan.days)} days`}, ` +
      `${(plan.dv / 1000).toFixed(2)} km/s in ${plan.burns.length} pushes, ${pct(plan.tanksUsed)} of the tanks (${pct(after)} left)`;
    if (firing > ship.dvLeft) {
      return {
        ...plan, ok: false,
        reason: `Not enough propellant: ${plan.summary.replace(/, \d+% of the tanks.*$/, '')} needs ${(firing / 1000).toFixed(2)} km/s of firing; the tanks hold ${(ship.dvLeft / 1000).toFixed(2)} km/s for this pair`,
      };
    }
    return plan;
  });
}

// ------------------------------------------------------------------ flying it

/**
 * Flies the pair: decides, changes grip where a push needs it (the clamping
 * autopilot), arms each push as an ordinary planned push and flies it, and
 * decides again. flyTo(t) as the other autopilots: true once done or failed.
 */
export class PairPilot {
  readonly target: Body;
  readonly mode: PairMode;
  /** The trip's figures when it was committed. */
  readonly plan: PairPlan;
  status = '';
  done = false;
  failed = '';
  /** Pushes flown, changes of grip made. */
  pushes = 0;
  regrips = 0;
  /** The push in hand, while armed or burning. */
  burn: { label: string; dv: number; t: number; window: number; err: number } | null = null;
  /** Delta-v along the ways asked, flown so far, m/s. */
  flown = 0;
  private readonly course: Course;
  private readonly rock: Body;
  private next: number;
  private armedAt = -Infinity;
  private grip: SurfacePilot | null = null;
  private gripTries = 0;
  /** Pushes not made in a row because, flown as they would be, they took the pair into a world. */
  private refused = 0;
  /** Just clamped on again for the push in hand: it is flown from here, as near as the window allows. */
  private gripped = false;
  private readonly window: number;
  private readonly aEff: number;
  private readonly reload?: () => void;

  constructor(readonly ship: Ship, target: Body, opts: PairOptions = {}, plan?: PairPlan) {
    this.mode = opts.mode ?? 'now';
    this.reload = opts.reload;
    this.target = target;
    const no = pairRefusal(ship, this.mode);
    if (no) throw new Error(no);
    this.plan = plan ?? planPair(ship, target, opts);
    if (!this.plan.ok) throw new Error(this.plan.reason);
    this.rock = ship.clampedTo!;
    this.window = PAIR_MODES[this.mode].window;
    this.aEff = ship.accel * nominalShare(this.rock, ship.t, this.window).share;
    this.course = new Course(target, this.mode, opts.arrival, this.rock);
    this.next = ship.t;
    this.status = `${PAIR_MODES[this.mode].label} to ${target.def.name}: plotting`;
  }

  /** Fly on to time t. True once done (or failed: see `failed`). */
  flyTo(t: number): boolean {
    const ship = this.ship;
    for (let guard = 0; !this.done && ship.t < t && guard < 100000; guard++) {
      if (ship.crashed) return this.fail(ship.wreckedOn ? `Lost: she ${ship.wreckedOn}` : 'Ship lost');
      if (this.grip) {
        this.grip.flyTo(t);
        if (!this.grip.done) break;
        const why = this.grip.failed || (ship.landed?.clamped ? '' : this.grip.status);
        this.grip = null;
        if (why) {
          if (++this.gripTries < 3 && !ship.landed && !ship.crashed) {
            this.startGrip();
            continue;
          }
          return this.fail(`Could not clamp on again: ${why}. She is free beside ${this.rock.def.name}`);
        }
        this.regrips++;
        this.gripped = true;
        this.reload?.();
        this.next = ship.t;
        // The push it was for, from the new grip.
        const held = this.held;
        this.held = null;
        if (held) this.arm(held);
        continue;
      }
      if (!ship.landed?.clamped || ship.clampedTo !== this.rock) return this.fail(`No longer clamped to ${this.rock.def.name}`);
      if (this.burn) {
        // A push armed or under way: in pieces of at most a minute of her clock while it burns.
        let to = t;
        if (ship.burn) to = Math.min(to, ship.t + 60);
        else if (ship.nodes.length) to = Math.min(to, Math.max(ship.nodes[0].t, ship.t + 1e-3));
        ship.advance(to);
        if (ship.pushNote && ship.pushNote.t >= this.armedAt && !ship.burn && !ship.nodes.length && ship.pushEnded < this.armedAt) {
          // Refused at ignition (or on the way): once from a better grip, then give up.
          const why = ship.pushNote.reason;
          this.burn = null;
          if (this.gripped) return this.fail(`The push was refused: ${why}`);
          this.startGripFor(null);
          if (!this.grip) return this.fail(`The push was refused: ${why}`);
          continue;
        }
        if (!ship.burn && !ship.nodes.length) {
          this.flown += this.burn.dv;
          this.pushes++;
          this.burn = null;
          this.next = Math.max(ship.t, ship.pushEnded + SETTLE);
          this.status = `${this.head()}: push done; plotting the next`;
        }
        continue;
      }
      if (ship.t < this.next) {
        ship.advance(Math.min(t, this.next));
        continue;
      }
      const a = hidingRock(this.rock, () => this.course.decide(ship.flightOrbit(), ship.t, this.aEff));
      if (a.kind === 'done') {
        this.done = true;
        this.status = a.message;
        return true;
      }
      if (a.kind === 'fail') return this.fail(a.message);
      if (a.kind === 'wait') {
        this.next = a.until;
        this.status = `${this.head()}: ${a.label}`;
        continue;
      }
      this.arm(a);
    }
    return this.done;
  }

  private head(): string {
    return `${PAIR_MODES[this.mode].label} to ${this.target.def.name}`;
  }

  private fail(why: string): boolean {
    this.done = true;
    this.failed = why;
    this.status = `${this.head()}: ${why}`;
    this.ship.nodes = [];
    this.ship.armed = false;
    return true;
  }

  /** A push decided: from this grip if it can be flown well from here, else from a better one (and decide again once there). */
  private arm(a: Extract<Act, { kind: 'burn' }>): void {
    const ship = this.ship, mag = len(a.dv), dir = unit(a.dv);
    const al = alignPush(ship, dir, this.window);
    this.gripDir = dir;
    const good = al.ok && al.err * mag <= Math.max(SIDE_OK, (a.loose ? 0.02 : 0.004) * mag);
    // Centred on its node at the push she really gets from this grip (pushBudget: whole windows), and started as a
    // window opens. The windows come round once a turn: a push that cannot start near enough the time asked is
    // made from a grip turned to bring its window round then (gripPoint's phase).
    const span = al.ok ? pushBudget(this.rock, ship.landed!, ship.t, dir, al.window, mag, ship.accel).span : mag / this.aEff;
    const want = Math.max(a.centre !== null ? a.centre - span / 2 : a.t, ship.t + 1);
    const t0 = al.ok ? this.windowNear(dir, al.window, want) : want;
    const o = ship.flightOrbit();
    const T = o.el.e < 1 ? 2 * Math.PI * Math.sqrt(o.el.a ** 3 / o.parent.def.mu) : Infinity;
    const timely = Math.abs(t0 - want) <= Math.max(120, (a.loose ? 0.04 : 0.01) * T);
    if ((!good || !timely) && !this.gripped) {
      // Not within six hours of a crossing: a rock let go of is not carried across.
      const ev = findEvent(this.rock.parent!, this.rock.def.elements!, ship.t, false, this.rock);
      if ((ev.kind === 'enter' || ev.kind === 'exit') && ev.t < ship.t + 6 * 3600) {
        this.next = ev.t + CROSSED;
        this.status = `${this.head()}: waiting to cross into ${ev.body?.def.name}'s sphere before changing grip`;
        return;
      }
      this.gripPhase = want + span / 2;
      this.startGripFor(dir);
      if (this.grip) {
        this.held = a;
        return;
      }
    }
    if (!al.ok) {
      this.fail(`Cannot push that way from where she is clamped: ${al.reason}`);
      return;
    }
    this.gripped = false;
    this.gripTries = 0;
    ship.nodes = [{ t: t0, prograde: 0, normal: 0, radial: 0, inertial: { ...a.dv }, push: true, window: al.window }];
    ship.armed = true;
    // The push as it will really be flown (from the opening of its window, which on a slowly turning rock can come
    // hours from the time the course asked: ship.ts predictPair flies it window by window) must keep the pair clear
    // of every world too. If not, it is not made: the course is planned afresh a little later (a few times at most).
    const P = ship.flightOrbit().parent;
    const dip = pathDip(predictPair(ship, 8));
    if (dip && (dip.body === P || dip.t < t0 + span + 2 * DAY)) {
      ship.nodes = [];
      ship.armed = false;
      this.course.reset();
      if (++this.refused > 6) {
        this.fail(`Stopped before a push (${a.label}) that, flown when its firing window comes round, would take ${this.rock.def.name} ${dipText(dip)}`);
        return;
      }
      const w = Math.abs(spinRate(this.rock, ship.t));
      this.next = ship.t + Math.min(6 * 3600, w > 0 ? Math.PI / 4 / w : 3600);
      this.status = `${this.head()}: not pushing (${a.label}): flown as its firing window allows, it would take the pair ${dipText(dip)}; planning again shortly`;
      return;
    }
    this.refused = 0;
    this.armedAt = ship.t;
    this.burn = { label: a.label, dv: mag, t: t0, window: al.window, err: al.err };
    this.status = `${this.head()}: ${a.label}: push ${mag < 1000 ? `${mag.toFixed(1)} m/s` : `${(mag / 1000).toFixed(2)} km/s`}`;
  }


  /** The opening of a firing window nearest time `want` (not before now): the turning rock's windows come round once a turn. */
  private windowNear(d: Vec3, window: number, want: number): number {
    const ship = this.ship, rock = this.rock, L = ship.landed!;
    const w = Math.abs(spinRate(rock, ship.t));
    const th = Math.min(Math.PI, pushWindow(window));
    const at = pushPhase(rock, L, want, d, th);
    if (at.always || !(w > 0)) return want;
    const turn = (2 * Math.PI) / w, full = (2 * th) / w;
    // The opening at or after `want`, and the one before it: the nearer that is not past.
    const next = want + (at.open ? at.closes + turn - full : at.opens);
    let t = next - turn >= ship.t + 3 && want - (next - turn) < next - want ? next - turn : next;
    // A moment before it opens (armed inside an open window, a push waits for the next whole one: ship.ts shapePush).
    t -= Math.min(2, 0.05 * full);
    for (let i = 0; i < 20 && pushPhase(rock, L, t, d, th).open; i++) t -= 0.05 * full;
    return Math.max(t, ship.t + 1);
  }


  private gripDir: Vec3 | null = null;
  /** When the push the next grip is for is centred: the grip's longitude brings its window round then. */
  private gripPhase: number | null = null;
  /** The push a change of grip is for: armed once clamped on again. */
  private held: Extract<Act, { kind: 'burn' }> | null = null;
  /** Let go and clamp on again where a push along dir can be made (null: for the same way as last asked). */
  private startGripFor(dir: Vec3 | null): void {
    if (dir) this.gripDir = dir;
    this.gripTries = 0;
    this.startGrip();
  }
  private startGrip(): void {
    const ship = this.ship, rock = this.rock, ground = ship.groundOf(rock);
    if (!ground || !this.gripDir) return;
    const at = gripPoint(rock, ground, ship.t, this.gripDir, this.window, ship.landed?.lon ?? 0, this.gripPhase ?? undefined);
    if (ship.landed?.clamped) ship.release();
    try {
      this.grip = SurfacePilot.clamp(ship, rock, { lat: at.lat, lon: at.lon }, at.line);
      this.status = `${this.head()}: changing grip to ${at.lat.toFixed(0)}°, ${at.lon.toFixed(0)}° for the next push`;
    } catch (e) {
      this.grip = null;
      this.fail(`Could not clamp on again: ${(e as Error).message}`);
    }
  }

  /** Stop: the push in hand is dropped; she stays clamped (or, mid-grip, the clamping autopilot is stopped and she hovers). */
  cancel(): void {
    this.grip?.letGo();
    this.grip = null;
    if (this.ship.clampedTo) {
      this.ship.nodes = [];
      this.ship.armed = false;
    }
    this.done = true;
    this.failed = 'cancelled';
    this.status = `${this.head()}: cancelled`;
  }

  /** For the hooks and the HUD. */
  state(): Record<string, unknown> {
    return {
      target: this.target.def.id, mode: this.mode, status: this.status, done: this.done, failed: this.failed,
      pushes: this.pushes, regrips: this.regrips, flown: this.flown, burn: this.burn, gripping: !!this.grip,
      next: this.next, plan: { ...this.plan, burns: this.plan.burns.length },
    };
  }

  get gripping(): boolean {
    return !!this.grip;
  }
}
