// Landing guidance for small rocks (Bennu, Eros, Phobos...): where the ship
// weighs next to nothing there is no orbit to brake out of and no descent
// burn. She is flown like a docking: on her attitude thrusters (0.25 m/s^2,
// thousands of times the rock's pull), in the rock's own turning frame,
// to a point above the site along the ground's normal, then straight down
// that line at a walking pace, to meet the ground slowly enough for the
// anchors to bite (landings.ts ANCHOR.capture).
//
// The physics is all there: the commanded push is what makes the motion in
// the turning frame come out as wanted, so it carries the rock's gravity
// (point mass), the centrifugal push of its spin and the Coriolis term:
//   a_thrust = a_wanted + 2 w x v_rel + w x (w x r) - g(r)
// with a_wanted = (v_wanted - v_rel) / TAU, v_rel the velocity against the
// turning ground. A ship on the far side goes round, not through: she aims
// first at a waypoint at a safe radius swung towards the site.
//
// Climbing away is the reverse: up the normal to clear the rock's long
// ends, then a push sideways to a round orbit at that height, and she is
// handed back on rails.
//
// Clamping on with the rock grapple (src/sim/grapple.ts) is the same flight
// turned over: she comes down nose first (`noseDown`), her pads `gear.foot`
// forward of her origin, along a line chosen so that her drive will push
// through the rock's centre once she is on: the radial line through the aim,
// or the rock's spin axis (`line: 'axis'`, for a clamp beside a pole, where
// the spin does not sweep the push round).
import { vec3, type Vec3 } from './kepler';
import { bodyFrame, fixedDir, fromFixedAxes, groundNormal, type Aim, type Gear, type Ground } from './surface';
import type { Body } from './system';

export type HoverPhase = 'approach' | 'descend' | 'rise' | 'circularise';

export interface HoverPlan {
  body: Body;
  aim: Aim;
  ground: Ground;
  gear: Gear;
  /** Thruster push available, m/s^2. */
  rcs: number;
  /** Feet height of the hover point over the site, m. */
  hover: number;
  /** Least distance from the rock's centre to pass at when going round it, m. */
  safeRadius: number;
  /** Come down nose first, to clamp on with the grapple: `gear.foot` is then how far forward of her origin her pads are. */
  noseDown?: boolean;
  /**
   * The line she comes down along: the ground's normal (landing on her legs,
   * the default), the radial line through the aim, or the rock's spin axis.
   */
  line?: 'normal' | 'radial' | 'axis';
}

export interface HoverCommand {
  phase: HoverPhase | 'orbit';
  /** Push wanted from the thrusters, system axes, m/s^2 (capped at rcs). */
  push: Vec3;
  /** Where the nose should point: the site's normal. */
  nose: Vec3;
  /** Feet height over the site along its normal, m. */
  height: number;
  /** Distance to the current target point, m. */
  dist: number;
  status: string;
}

const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / (len(a) || 1));

/** Time constant of the velocity loop, s. */
const TAU = 8;
/** Fastest she is flown across, m/s. */
const VMAX = 60;
/** Of the thrusters' push, what the approach plans its braking on. */
const BRAKE_SHARE = 0.3;
/** Final descent speed at the ground, m/s: a fraction of what the anchors take. */
const TOUCH_SPEED = 0.15;
/** Turn towards the site no more than this per waypoint while going round, rad. */
const ROUND_STEP = (35 * Math.PI) / 180;

/** The site in system axes at time t: its ground point, normal and the rock's turn. */
export function siteNow(p: HoverPlan, t: number): { G: Vec3; n: Vec3; w: Vec3 } {
  const f = bodyFrame(p.body, t);
  const G = fromFixedAxes(f, mul(fixedDir(p.aim.lat, p.aim.lon), p.aim.groundRadius));
  const n = fromFixedAxes(f, groundNormal(p.ground, p.aim.lat, p.aim.lon));
  return { G, n, w: f.w };
}

/** The way up the line she comes down along, unit, system axes (HoverPlan.line). */
export function descentLine(p: HoverPlan, t: number, site = siteNow(p, t)): Vec3 {
  if (p.line === 'radial') return unit(site.G);
  if (p.line === 'axis') {
    const z = bodyFrame(p.body, t).z;
    return dot(z, site.G) >= 0 ? z : mul(z, -1);
  }
  return site.n;
}

/** The push that gives acceleration `want` in the turning frame at (r, vRel). */
function pushFor(p: HoverPlan, r: Vec3, vRel: Vec3, w: Vec3, want: Vec3): Vec3 {
  const rm = len(r);
  const g = mul(r, -p.body.def.mu / (rm * rm * rm));
  const a = add(add(want, mul(cross(w, vRel), 2)), cross(w, cross(w, r)));
  let push = sub(a, g);
  const m = len(push);
  if (m > p.rcs) push = mul(push, p.rcs / m);
  return push;
}

/** Velocity wanted towards a point `d` away (d = target - r), braking in time on a share of the thrusters. */
function towards(p: HoverPlan, d: Vec3, vmax = VMAX): Vec3 {
  const dist = len(d);
  if (dist < 1e-6) return vec3();
  const speed = Math.min(vmax, Math.sqrt(2 * BRAKE_SHARE * p.rcs * dist), 0.15 * dist);
  return mul(d, speed / dist);
}

/**
 * Where to head for: the target itself if the way is clear, else a waypoint
 * at the safe radius swung from her own direction towards the target's.
 */
function waypoint(p: HoverPlan, r: Vec3, T: Vec3): Vec3 {
  const ru = unit(r), tu = unit(T);
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(ru, tu))));
  if (ang <= ROUND_STEP) return T;
  let axis = cross(ru, tu);
  if (len(axis) < 1e-9) axis = cross(ru, Math.abs(ru.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0));
  const k = unit(axis);
  const dir = add(mul(ru, Math.cos(ROUND_STEP)), mul(cross(k, ru), Math.sin(ROUND_STEP)));
  return mul(dir, Math.max(p.safeRadius, len(r)));
}

/** One step of the guidance. s: time, position and velocity (body-centred, system axes). */
export function guideHover(p: HoverPlan, phase: HoverPhase, s: { t: number; r: Vec3; v: Vec3 }): HoverCommand {
  const site = siteNow(p, s.t);
  const { G, w } = site;
  const n = descentLine(p, s.t, site);
  // Feet down she points up the line; nose down, down it.
  const noseDir = p.noseDown ? mul(n, -1) : n;
  const vRel = sub(s.v, cross(w, s.r));
  const x = sub(s.r, G);
  const height = dot(x, n) - p.gear.foot;
  const lateral = sub(x, mul(n, dot(x, n)));
  const above = add(G, mul(n, p.gear.foot + p.hover));
  const cmd = (ph: HoverCommand['phase'], want: Vec3, dist: number, status: string): HoverCommand =>
    ({ phase: ph, push: pushFor(p, s.r, vRel, w, want), nose: noseDir, height, dist, status });

  if (phase === 'approach' || phase === 'rise') {
    const T = phase === 'approach' ? above : add(G, mul(n, p.gear.foot + p.hover));
    const aimAt = waypoint(p, s.r, T);
    const d = sub(aimAt, s.r), dist = len(sub(T, s.r));
    if (aimAt === T && dist < 3 && len(vRel) < 0.08) {
      return phase === 'approach'
        ? guideHover(p, 'descend', s)
        : guideHover(p, 'circularise', s);
    }
    const want = mul(sub(towards(p, d), vRel), 1 / TAU);
    const what = phase === 'approach' ? 'to the hover point' : 'climbing clear';
    return cmd(phase, want, dist, aimAt === T ? `${what}, ${fmt(dist)} away, ${len(vRel).toFixed(2)} m/s` : `going round the rock, ${fmt(dist)} to go`);
  }

  if (phase === 'descend') {
    const down = Math.min(1, Math.max(TOUCH_SPEED, 0.02 * height));
    const vWant = add(mul(lateral, -Math.min(0.1, 0.5 / Math.max(1, len(lateral)))), mul(n, -down));
    const want = mul(sub(vWant, vRel), 1 / TAU);
    return cmd('descend', want, Math.max(0, height), `descending, ${height.toFixed(0)} m, ${down.toFixed(2)} m/s, ${len(lateral).toFixed(1)} m off`);
  }

  // circularise: a round orbit at her present distance, prograde with the rock's turn.
  const rm = len(s.r), vc = Math.sqrt(p.body.def.mu / rm);
  const ru = unit(s.r);
  let along = cross(w, ru);
  if (len(along) < 1e-9) along = cross(ru, Math.abs(ru.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0));
  const vT = mul(unit(sub(along, mul(ru, dot(along, ru)))), vc);
  const err = sub(vT, s.v);
  if (len(err) < 0.002 + 0.01 * vc) return { phase: 'orbit', push: vec3(), nose: n, height, dist: 0, status: 'in orbit' };
  // Inertial frame here, and gravity is not fought: once round, it is what keeps her there.
  let push = mul(err, 1 / TAU);
  const m = len(push);
  if (m > p.rcs) push = mul(push, p.rcs / m);
  return { phase: 'circularise', push, nose: n, height, dist: len(err), status: `into a round orbit, ${len(err).toFixed(2)} m/s to go` };
}

function fmt(m: number): string {
  return m >= 2000 ? `${(m / 1000).toFixed(1)} km` : `${m.toFixed(0)} m`;
}
