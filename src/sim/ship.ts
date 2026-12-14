// A ship under patched conics. While coasting it rides a Kepler orbit about
// one body (exact at any time warp); at a sphere-of-influence boundary it is
// handed to the next body. Under thrust it is integrated numerically, and the
// planner predicts burns with the same integrator, so plan and flight agree.
import {
  apoapsis, elementsFromState, meanMotion, periapsis, period, stateAt, timeAtRadius, vec3, wrapPi,
  type Elements, type Vec3,
} from './kepler';
import type { Body } from './system';
import type { BodyDef } from './sol';
import { qFromAxes, qrotate, qturn, type Quat } from './quat';
import {
  PACKET_GEAR, bodyFrame, contactState, fromFixedAxes, groundNormal, latLon, liftOff, landedState, noseOf, settle, settleNose, settleSquare, spinRate, toFixedAxes,
  type Contact, type Gear, type Ground, type Landed, type Touchdown,
} from './surface';
import { judgeLanding } from './landings';
import { TORCH_ON_DECK, deckOf, groundCeiling } from './aerostat';
import {
  PUSH_WINDOW, clampRefusal, deployRefusal, gatedThrust, grappleOut, stepDeploy, stowRefusal, judgeClamp, pushPhase, moveRock, pushDirection, pushGate, pushRule, pushWindow, rockMass,
  pushBudget, rehomeRock, type Grapple, type PushBudget, type PushDirName, type PushGate, type PushReport,
} from './grapple';
import { RAMA_FLOOR, attitudeInBody, carriedBy, inShipAxes, isVisitor, spinVector, toBody, visitorBasis } from './rama';
import { PACKET_DRY_KG, PACKET_PROP_KG, HAB_STEP, HAB_STEP_LOW, apparentG, axial, floorContact, habStep, within, type FloorContact } from './spinhab';
import { classifyTouchdown } from './surface';
import { belowSurface, heightOver, isOblate, lowestHeight, surfaceImpact } from './spheroid';
import {
  AIR_RULES, FACES, PACKET_AERO, airOf, airTopRadius, density, shieldById,
  type AeroShape, type AirTrim, type Face, type HeatShield, type Material,
} from './aero';
import {
  NO_PUSH, airGridStep, airHeight, coldSkin, coolTo, copySample, flyAir, newSample, quatOf, sampleAt, skinStepAll,
  type AirCtx, type AirSample, type Attitude, type Push, type Skin,
} from './airflight';
import type { AirRating } from './worldground';
import { HULL_CRUSH_BAR, crushDamage, crushOf, crushText, type CrushState } from './giant';
import {
  PACKET_LAYOUT, cleanParts, driveFactor, hitAt, hitPart, hullOf, leakRate, rcsFactor, radiatorFactor, setHull, soundParts, uniformParts, casualtiesFrom,
  type Conditions, type HitReport, type PartLayout, type SubId,
} from './damage';
import { PACKET_HEAT, coldHeat, heatInputs, stepHeat, sunlightAt, type HeatClass, type HeatState } from './heat';
import { addMark, blowMark, heatMarks, landingMark, packMarks, repairMarks, toShipAxes, unpackMarks, type Mark, type MarkHolder, type PackedMark } from './hitmarks';
import { hullFor } from './hulls';

/** A planned burn: a time, and a delta-v in the orbit's own frame, m/s. */
export interface ManeuverNode {
  /** Centre of the burn. */
  t: number;
  /** Along the velocity vector. */
  prograde: number;
  /** Along the orbit normal (changes inclination). */
  normal: number;
  /** In the orbital plane, perpendicular to prograde, pointing outward. */
  radial: number;
  /**
   * If set, this is a fixed-direction burn instead: the delta-v vector in
   * system axes. It ignites at t (rather than being centred on it) and the
   * three components above are ignored. Long torch burns are planned this way.
   */
  inertial?: Vec3;
  /**
   * A push on a clamped rock (src/sim/grapple.ts, pulsed pushing): `inertial`
   * is then the fixed direction d times the Δv to deliver to the pair along
   * d. The drive fires only while her turning nose is within `window` of d
   * (grapple.ts pushGate); ignites at t like any fixed-direction burn.
   */
  push?: boolean;
  /** A push's firing window, half-angle, rad (grapple.ts PUSH_WINDOW; default 30 deg). */
  window?: number;
  /** A push's direction by name, for the plan panel (d is resolved from it on the pair's orbit at t). */
  aim?: PushDirName;
  /**
   * Steered: flown along its direction fixed in space, as any burn, except
   * that she never thrusts down at the world she is round: while that
   * direction points below her horizon, its downward part is left out (she
   * pitches up to the horizon). A long burn fixed in direction and centred on
   * its node points down in its first half, and from a low orbit sags into
   * the air; steered she holds her height instead (autopilot.ts airGuard).
   * Times and Δv as unsteered: the drive delivers nodeMagnitude in all.
   */
  steer?: boolean;
}

/**
 * A burn in progress: fixed inertial direction and delta-v still to deliver.
 * A push on a clamped rock adds its window (rad), when its drive may first
 * fire (`from`: whole windows only), and whether its last window has been
 * trimmed to what is left (`last`); see shapePush.
 */
export interface PushBurn {
  dir: Vec3; remaining: number; window?: number; from?: number; last?: boolean;
  /** A steered burn (ManeuverNode.steer): its direction fixed in space; dir is where she points now. */
  steer?: Steer;
}
/** A steered burn (ManeuverNode.steer): its direction fixed in space (unit), whose part below her horizon is left out. */
export interface Steer { d: Vec3 }

/** 'air': she falls through her parent's air top (aero.ts), and is flown through the air from there. */
type EventKind = 'orbit' | 'exit' | 'enter' | 'impact' | 'air';
interface Event {
  t: number;
  kind: EventKind;
  body: Body | null;
}

/** One leg of a predicted trajectory. */
export interface Patch {
  parent: Body;
  el: Elements;
  t0: number;
  t1: number;
  /**
   * What ends this leg: a complete orbit, an SOI change, the surface, or a
   * planned burn. 'burn' marks a leg flown under thrust, which has a path
   * instead of an orbit.
   */
  end: EventKind | 'node' | 'burn' | 'aero';
  /**
   * For 'burn' and 'aero' legs (an 'aero' leg is flown through air: drag,
   * lift, heating; see airflight.ts): points along the way, xyz triples
   * relative to parent.
   */
  path?: Float32Array;
  /** The body whose SOI comes next, for 'exit' and 'enter'. */
  next: Body | null;
  /** True for legs after the first planned burn. */
  planned: boolean;
}

const YEAR = 365.25 * 86400;
/**
 * Integration step under thrust, s: a small fraction of the local orbital
 * timescale, so it is fine near a planet and coarse in deep space.
 */
const thrustDt = (mu: number, r: number) => Math.min(60, Math.max(0.5, 0.002 * Math.sqrt((r * r * r) / mu)));
const sA = vec3(), sB = vec3(), sC = vec3(), sD = vec3();

function dist(parent: Body, el: Elements, c: Body, t: number): number {
  stateAt(el, parent.def.mu, t, sA);
  stateAt(c.def.elements!, c.orbitMu, t, sB);
  return Math.hypot(sA.x - sB.x, sA.y - sB.y, sA.z - sB.z);
}
const vA = vec3(), vB = vec3();
/** Distance to c, and the speed of one against the other, at t. */
function distSpeed(parent: Body, el: Elements, c: Body, t: number): { d: number; s: number } {
  stateAt(el, parent.def.mu, t, sA, vA);
  stateAt(c.def.elements!, c.orbitMu, t, sB, vB);
  return { d: Math.hypot(sA.x - sB.x, sA.y - sB.y, sA.z - sB.z), s: Math.hypot(vA.x - vB.x, vA.y - vB.y, vA.z - vB.z) };
}

/** First time in (t0, tMax) at which the orbit enters child c's sphere of influence. */
function firstEncounter(parent: Body, el: Elements, c: Body, t0: number, tMax: number): number | null {
  const ce = c.def.elements!;
  // Cheap rejection: the two orbits never come within an SOI radius of each other.
  if (periapsis(el) > apoapsis(ce) + c.soi || apoapsis(el) < periapsis(ce) - c.soi) return null;

  const vShip = Math.sqrt((parent.def.mu * (1 + el.e)) / periapsis(el));
  const vChild = Math.sqrt((c.orbitMu * (1 + ce.e)) / periapsis(ce));
  const vSum = vShip + vChild; // the two can never close faster than this
  const floor = (0.2 * c.soi) / vSum;
  // A second safe step, for two bodies moving together (a ship holding station in an asteroid's field): their
  // speed against each other, s, can grow by no more than the two pulls towards the parent together, A, so in a
  // time h they close by at most s h + A h^2 / 2. Far better than the sum of speeds when s is small.
  const A = parent.def.mu / periapsis(el) ** 2 + c.orbitMu / periapsis(ce) ** 2;
  const safe = (gap: number, s: number) => Math.max(gap / vSum, A > 0 && Number.isFinite(A) ? (Math.sqrt(s * s + 2 * A * gap) - s) / A : 0);

  // Step forward by as much as is certain not to jump over the sphere: the
  // gap to it divided by the fastest possible closing speed. Far away that is
  // days at a time; close in it shortens to seconds, so nothing is missed
  // however small the body.
  let t = t0;
  let { d, s } = distSpeed(parent, el, c, t0);
  // If we start inside (we have just left this SOI), wait until we are clear of it.
  let wasInside = d < c.soi * 1.001;
  for (let guard = 0; t < tMax && guard < 400000; guard++) {
    const tn = Math.min(tMax, t + Math.max(floor, wasInside ? floor : safe(d - c.soi, s)));
    const ds = distSpeed(parent, el, c, tn);
    const dn = ds.d;
    s = ds.s;
    const inside = dn < c.soi;
    if (inside && !wasInside) {
      let lo = t, hi = tn;
      for (let k = 0; k < 40; k++) {
        const mid = (lo + hi) / 2;
        if (dist(parent, el, c, mid) < c.soi) hi = mid;
        else lo = mid;
      }
      return hi;
    }
    if (!inside) wasInside = false;
    t = tn;
    d = dn;
  }
  return null;
}

/**
 * What happens next to something coasting on this orbit. `air`: falling
 * through the parent's air top is an event too ('air'): a ship is flown
 * through the air from there (the autopilot's planning leaves it out).
 */
export function findEvent(parent: Body, el: Elements, t0: number, air = false, skip: Body | null = null): Event {
  const mu = parent.def.mu;
  let best: Event = { t: t0 + (el.e < 1 ? period(el.a, mu) : 20 * YEAR), kind: 'orbit', body: null };
  if (periapsis(el) < parent.def.radius) {
    const t = surfaceImpact(parent.def, el, mu, t0); // the sphere, or an oblate body's spheroid (spheroid.ts)
    if (t !== null && t < best.t) best = { t, kind: 'impact', body: null };
  }
  const top = air ? airTopRadius(parent.def) : 0;
  if (top > 0 && periapsis(el) < top) {
    const t = timeAtRadius(el, mu, top, t0, true);
    if (t !== null && t <= best.t) best = { t, kind: 'air', body: null };
  }
  if (apoapsis(el) > parent.soi) {
    const t = timeAtRadius(el, mu, parent.soi, t0, false);
    if (t !== null && t < best.t) best = { t, kind: 'exit', body: parent.parent };
  }
  for (const c of parent.children) {
    if (!(c.soi > 0) || c.def.frame || c === skip) continue; // stations have no gravity to be captured by; a boulder's frame is entered on request; (skip: a pushed rock is not captured by itself)
    const t = firstEncounter(parent, el, c, t0, best.t);
    if (t !== null && t < best.t) best = { t, kind: 'enter', body: c };
  }
  return best;
}

/**
 * Is a clamped pair at r (relative to the world's centre) into the world: below
 * its surface (a spheroid for an oblate body), or below its air top? A ship and
 * a rock clamped together have no flight through air (nothing models the pair's
 * drag and heating), so for them the air top is where they are lost. Null if
 * clear of both.
 */
export function pairDown(def: BodyDef, r: Vec3): 'impact' | 'air' | null {
  if (belowSurface(def, r)) return 'impact';
  const top = airTopRadius(def);
  return top > 0 && Math.hypot(r.x, r.y, r.z) < top ? 'air' : null;
}

/** Re-express a state relative to `from` as relative to from's parent. */
export function exitFrame(from: Body, r: Vec3, v: Vec3, t: number): void {
  stateAt(from.def.elements!, from.orbitMu, t, sC, sD);
  r.x += sC.x; r.y += sC.y; r.z += sC.z;
  v.x += sD.x; v.y += sD.y; v.z += sD.z;
}

/** Re-express a state relative to child's parent as relative to child. */
export function enterFrame(child: Body, r: Vec3, v: Vec3, t: number): void {
  stateAt(child.def.elements!, child.orbitMu, t, sC, sD);
  r.x -= sC.x; r.y -= sC.y; r.z -= sC.z;
  v.x -= sD.x; v.y -= sD.y; v.z -= sD.z;
}

/** Unit prograde, normal and radial-out vectors for a state. */
function orbitFrame(r: Vec3, v: Vec3, p: Vec3, n: Vec3, o: Vec3): void {
  const vm = Math.hypot(v.x, v.y, v.z);
  p.x = v.x / vm; p.y = v.y / vm; p.z = v.z / vm;
  n.x = r.y * v.z - r.z * v.y; n.y = r.z * v.x - r.x * v.z; n.z = r.x * v.y - r.y * v.x;
  const nm = Math.hypot(n.x, n.y, n.z);
  n.x /= nm; n.y /= nm; n.z /= nm;
  // radial-out = prograde x normal
  o.x = p.y * n.z - p.z * n.y; o.y = p.z * n.x - p.x * n.z; o.z = p.x * n.y - p.y * n.x;
}

const fP = vec3(), fN = vec3(), fO = vec3();

/** The node's delta-v as a vector in the parent's frame, given the state at the node. */
export function nodeDeltaV(r: Vec3, v: Vec3, node: ManeuverNode, out: Vec3): Vec3 {
  orbitFrame(r, v, fP, fN, fO);
  out.x = fP.x * node.prograde + fN.x * node.normal + fO.x * node.radial;
  out.y = fP.y * node.prograde + fN.y * node.normal + fO.y * node.radial;
  out.z = fP.z * node.prograde + fN.z * node.normal + fO.z * node.radial;
  return out;
}

/** The inverse: a delta-v vector as a node at time t, given the state there. */
export function nodeFromDeltaV(r: Vec3, v: Vec3, dv: Vec3, t: number): ManeuverNode {
  orbitFrame(r, v, fP, fN, fO);
  return {
    t,
    prograde: dv.x * fP.x + dv.y * fP.y + dv.z * fP.z,
    normal: dv.x * fN.x + dv.y * fN.y + dv.z * fN.z,
    radial: dv.x * fO.x + dv.y * fO.y + dv.z * fO.z,
  };
}

export const nodeMagnitude = (n: ManeuverNode) =>
  n.inertial ? Math.hypot(n.inertial.x, n.inertial.y, n.inertial.z) : Math.hypot(n.prograde, n.normal, n.radial);

/** When the drive lights for this node: at t for a fixed-direction burn, otherwise centred on t. */
export const ignitionTime = (n: ManeuverNode, accel: number) => (n.inertial ? n.t : n.t - nodeMagnitude(n) / accel / 2);

/** Unit thrust direction for a node, given the orbit it is flown from and the earliest it can start. */
function nodeDirection(parent: Body, el: Elements, node: ManeuverNode, tMin: number, out: Vec3): Vec3 {
  if (node.inertial) {
    out.x = node.inertial.x; out.y = node.inertial.y; out.z = node.inertial.z;
  } else {
    const r = vec3(), v = vec3();
    stateAt(el, parent.def.mu, Math.max(node.t, tMin), r, v);
    nodeDeltaV(r, v, node, out);
  }
  const m = Math.hypot(out.x, out.y, out.z);
  out.x /= m; out.y /= m; out.z /= m;
  return out;
}

const k1 = vec3(), k2 = vec3(), k3 = vec3(), k4 = vec3();

/** The thrust direction for a steered burn at r: its fixed direction, less any part of it towards the world's centre. */
function steerDir(st: Steer, rx: number, ry: number, rz: number, out: Vec3): Vec3 {
  const d = st.d, rm = Math.hypot(rx, ry, rz);
  const down = Math.min(0, (d.x * rx + d.y * ry + d.z * rz) / rm);
  let x = d.x - (down * rx) / rm, y = d.y - (down * ry) / rm, z = d.z - (down * rz) / rm;
  const m = Math.hypot(x, y, z);
  if (m < 1e-9) { x = rx / rm; y = ry / rm; z = rz / rm; } // (straight down: straight up instead... never planned so)
  else { x /= m; y /= m; z /= m; }
  out.x = x; out.y = y; out.z = z;
  return out;
}

const dS = vec3();
/**
 * One RK4 step of two-body gravity plus constant thrust along dir (or, for a
 * steered burn, along its direction as it is at each stage's position: a
 * function of the state, so the step size changes only the integration
 * error, not the path). Mutates r and v.
 */
function thrustStep(mu: number, r: Vec3, v: Vec3, dir: Vec3, a: number, dt: number, steer?: Steer): void {
  const acc = (x: number, y: number, z: number, out: Vec3) => {
    const rm = Math.hypot(x, y, z);
    const k = -mu / (rm * rm * rm);
    const d = steer ? steerDir(steer, x, y, z, dS) : dir;
    out.x = k * x + a * d.x;
    out.y = k * y + a * d.y;
    out.z = k * z + a * d.z;
  };
  const h = dt / 2;
  acc(r.x, r.y, r.z, k1);
  const v2x = v.x + k1.x * h, v2y = v.y + k1.y * h, v2z = v.z + k1.z * h;
  acc(r.x + v.x * h, r.y + v.y * h, r.z + v.z * h, k2);
  const v3x = v.x + k2.x * h, v3y = v.y + k2.y * h, v3z = v.z + k2.z * h;
  acc(r.x + v2x * h, r.y + v2y * h, r.z + v2z * h, k3);
  const v4x = v.x + k3.x * dt, v4y = v.y + k3.y * dt, v4z = v.z + k3.z * dt;
  acc(r.x + v3x * dt, r.y + v3y * dt, r.z + v3z * dt, k4);
  r.x += (dt / 6) * (v.x + 2 * v2x + 2 * v3x + v4x);
  r.y += (dt / 6) * (v.y + 2 * v2y + 2 * v3y + v4y);
  r.z += (dt / 6) * (v.z + 2 * v2z + 2 * v3z + v4z);
  v.x += (dt / 6) * (k1.x + 2 * k2.x + 2 * k3.x + k4.x);
  v.y += (dt / 6) * (k1.y + 2 * k2.y + 2 * k3.y + k4.y);
  v.z += (dt / 6) * (k1.z + 2 * k2.z + 2 * k3.z + k4.z);
  // A steered burn's direction now, for her attitude and the readouts.
  if (steer) steerDir(steer, r.x, r.y, r.z, dir);
}

/** A burn's steering, if its node is flown steered, given its direction (unit, fixed in space). */
export function steerOf(node: ManeuverNode, dir: Vec3): Steer | undefined {
  return node.steer && !node.push ? { d: { x: dir.x, y: dir.y, z: dir.z } } : undefined;
}

const rcsDir = vec3(1, 0, 0), noseAxis = vec3(1, 0, 0), noseDir = vec3(), pushDir = vec3();
const TAIL_FIRST: AirTrim = { mode: 'tail', bank: 0 };
const airTmp = newSample(), airS0 = newSample(), airS1 = newSample();
const airDensity = (ctx: AirCtx, h: number) => density(ctx.air, h);
const habC = { r: vec3(), v: vec3() };
/** Attitude hold swinging the nose to an aim: rad/s per rad of error, and at most, rad/s. */
const AIM_GAIN = 0.4, AIM_RATE = 0.05;

/** A Ship's state as plain data (see Ship.snapshot). */
export interface ShipSnapshot {
  /** Id of the body whose sphere of influence she is in. */
  parent: string;
  el: Elements;
  t: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
  w: Vec3;
  dvSpent: number;
  hull: number;
  crashed: boolean;
  wreckedOn: string | null;
  free: boolean;
  /** offset: system axes from the station's centre; for a spinning visitor, its body axes, with q her attitude in them. */
  docked: { station: string; offset: Vec3; q?: Quat } | null;
  nodes: ManeuverNode[];
  armed: boolean;
  /** A push on a clamped rock carries its window (rad); remaining is then the Δv still to deliver along dir. */
  burn: PushBurn | null;
  hold: boolean;
  fine: boolean;
  /** Standing on the ground (save version 2; absent in older saves). */
  landed?: Landed | null;
  /** Landing legs deployed (save version 2). */
  gear?: boolean;
  /** Inside a spinning habitat's air (its id), and standing on its floor (centre and attitude in its body axes). */
  habitat?: string | null;
  habLanded?: { pos: Vec3; q: Quat } | null;
  /** Her skin and her flying in air (aero.ts; absent in older saves: cold, untrimmed). */
  /** ablKept: skin.abl is the built-in shield's own (saves from before it was tracked lack it: theirs is renewed). */
  air?: { skin: Skin; trim: AirTrim | null; shield: string | null; legsLost: boolean; ablKept?: boolean };
  /** Her parts' conditions and the lives lost (save version 7; absent in older saves: hull spread evenly). */
  damage?: { parts: Partial<Conditions>; casualties: number; marks?: PackedMark[] };
  /** Her heat store (version 7; absent: cold, radiators out). */
  heat?: HeatState;
  /** A two-tank ship's drive mode and the idle tank's propellant, kg (version 10: the tender; absent: one tank). */
  dual?: { mode: DriveMode; idleKg: number };
  /** Her grapple: how far out (0..1) and which way it is being driven (absent: stowed; clamped it is out whatever this says). */
  grapple?: { out: number; want: 0 | 1 };
}

/**
 * A two-mode drive (docs/jupiter.md 2: the tender): one engine and two
 * tanks. 'wet': hydrogen heated to 10 km/s, whose plume is only hot gas;
 * 'torch': the caloric torch, a thousand times faster on water. The
 * flown figures (dvCapacity, dvSpent, exhaustVelocity, propKg, accel) are
 * always the active tank's, with the idle tank's propellant carried as dead
 * mass; switching swaps them, keeping both masses (exact: no time passes).
 */
export type DriveMode = 'wet' | 'torch';
export interface DualDrive {
  mode: DriveMode;
  /** Thrust in either mode, N. */
  thrust: number;
  /** Each mode's exhaust speed, m/s, full tank, kg, and its waste heat as a share of jet power (heat.ts WASTE). */
  drives: Record<DriveMode, { ve: number; fullKg: number; waste: number }>;
  /** Propellant in the idle tank, kg. */
  idleKg: number;
}

/**
 * A two-tank ship's manoeuvring thrusters are plumbed to both tanks (2026-12-14:
 * a tender at Jove Roads with her hydrogen spent could not dock on her water).
 * They burn the active tank as before; with it dry they draw on the other,
 * heating it in the same caloric heaters as the wet drive. Their exhaust speed
 * on each tank's propellant, m/s: hydrogen 10 km/s (as the wet drive); water
 * at the same temperature goes as 1/sqrt(molar mass), 10 x sqrt(2.016/18.015)
 * = 3.3 km/s (the torch's 10,000 km/s needs the main nozzle's magnetic field,
 * which thrusters have not). Keyed by tank: 'wet' holds hydrogen, 'torch' water.
 */
export const THRUSTER_VE: Record<DriveMode, number> = { wet: 1e4, torch: 1e4 * Math.sqrt(2.016 / 18.015) };

/** With the legs stowed she comes down on her drive bell's rim, 56.25 m aft of her origin. */
export const BELLY_GEAR: Gear = { foot: 56.25, span: 9 };
/** How far forward of her origin the tip of her nose is, m (the docking collar). */
export const NOSE_TIP = 57;
/** Above this height over the mean radius no ground is looked for: higher than any relief on a body with a height map. */
const GROUND_CEILING = 30e3;
/** Of the speed into the ground, what the legs give back in a rebound (crushable, damped legs). */
const REBOUND = 0.2;
/** Of the speed across the ground, what sliding feet keep in a rebound. */
const SLIDE = 0.7;

/** A ship under thrust: which body it is near, and its state relative to that body. */
export interface FlightState {
  parent: Body;
  r: Vec3;
  v: Vec3;
  t: number;
}

/** Move a state across an SOI boundary if it has crossed one. Returns true if the parent changed. */
function rehome(s: FlightState, skip: Body | null = null): boolean {
  const { r, v } = s;
  const d = Math.hypot(r.x, r.y, r.z);
  if (d > s.parent.soi) {
    exitFrame(s.parent, r, v, s.t);
    s.parent = s.parent.parent!;
    return true;
  }
  for (const c of s.parent.children) {
    if (!(c.soi > 0) || c.def.frame || c === skip) continue;
    const ce = c.def.elements!;
    // Cheap rejection: not within the band of radii this child ever occupies.
    if (Math.abs(d - ce.a) > ce.a * ce.e + c.soi) continue;
    stateAt(ce, c.orbitMu, s.t, sA);
    if (Math.hypot(r.x - sA.x, r.y - sA.y, r.z - sA.z) < c.soi) {
      enterFrame(c, r, v, s.t);
      s.parent = c;
      return true;
    }
  }
  return false;
}

/**
 * One integration step under thrust, no longer than dtMax and delivering no
 * more than dvMax. Follows the ship across SOI boundaries. Returns the
 * delta-v delivered.
 */
function thrustAdvance(s: FlightState, dir: Vec3, accel: number, dvMax: number, dtMax: number, steer?: Steer): number {
  const mu = s.parent.def.mu;
  const dt = Math.min(thrustDt(mu, Math.hypot(s.r.x, s.r.y, s.r.z)), dtMax, dvMax / accel);
  thrustStep(mu, s.r, s.v, dir, accel, dt, steer);
  s.t += dt;
  // (Into another world's sphere, "down" is towards that world.)
  if (rehome(s) && steer) steerDir(steer, s.r.x, s.r.y, s.r.z, dir);
  return accel * dt;
}

/** A leg of a burn's path, in one body's frame. */
interface Trace {
  parent: Body;
  t0: number;
  t1: number;
  pts: number[];
}

/**
 * Fly a whole burn from the given state, which is updated in place. Optionally
 * record the path. Returns the lowest height above any surface on the way, m.
 */
export function flyBurn(s: FlightState, dir: Vec3, dv: number, accel: number, trace?: Trace[], steer?: Steer): number {
  if (!(accel > 0)) return heightOver(s.parent.def, s.r); // no drive: nothing is flown
  const every = dv / accel / 240;
  let seg: Trace | null = null, tMark = -Infinity;
  let lowest = Infinity;
  for (let remaining = dv; remaining > 1e-9; ) {
    lowest = Math.min(lowest, heightOver(s.parent.def, s.r));
    if (trace && (!seg || seg.parent !== s.parent)) {
      seg = { parent: s.parent, t0: s.t, t1: s.t, pts: [s.r.x, s.r.y, s.r.z] };
      trace.push(seg);
      tMark = s.t;
    }
    remaining -= thrustAdvance(s, dir, accel, remaining, Infinity, steer);
    if (seg && seg.parent === s.parent && (s.t - tMark >= every || remaining <= 1e-9)) {
      seg.pts.push(s.r.x, s.r.y, s.r.z);
      seg.t1 = s.t;
      tMark = s.t;
    }
  }
  return lowest;
}

/**
 * Fly a node as a real, finite burn (never starting before tMin). Returns the
 * body and orbit the ship is left in, and when the burn starts and ends.
 */
export function simulateBurn(
  parent: Body, el: Elements, node: ManeuverNode, accel: number, tMin = -Infinity, trace?: Trace[],
): { parent: Body; el: Elements; tStart: number; tEnd: number; lowest: number } {
  const tStart = Math.max(ignitionTime(node, accel), tMin);
  const dir = nodeDirection(parent, el, node, tStart, vec3());
  const s: FlightState = { parent, r: vec3(), v: vec3(), t: tStart };
  stateAt(el, parent.def.mu, tStart, s.r, s.v);
  const lowest = flyBurn(s, dir, nodeMagnitude(node), accel, trace, steerOf(node, dir));
  return { parent: s.parent, el: elementsFromState(s.r, s.v, s.parent.def.mu, s.t), tStart, tEnd: s.t, lowest };
}

export class Ship {
  /** Body whose sphere of influence the ship is in. */
  parent: Body;
  /** Current orbit about the parent. Refreshed every step while burning. */
  el: Elements;
  /** Ship's clock, s since J2000. */
  t: number;
  /** State relative to the parent at time t. */
  readonly r = vec3();
  readonly v = vec3();

  /** Her drive as built and loaded (her class and load set it), m/s^2, before damage and heat. */
  private accelBuilt = 9.81;
  /**
   * Main drive acceleration, m/s^2. Held constant (the drive throttles down as
   * the ship lightens). Read: what she can do now, the built figure times her
   * drive's condition (sim/damage.ts driveFactor) and any heat limit
   * (sim/heat.ts: a full heat store throttles the drive). Set: the built figure.
   * So the autopilot plans, and burns fly, with what a damaged drive gives.
   */
  get accel(): number {
    return this.accelBuilt * driveFactor(this.parts) * this.heatThrottle;
  }
  set accel(a: number) {
    this.accelBuilt = a;
  }
  /** Her drive's figure before damage and heat, m/s^2. */
  get accelRated(): number {
    return this.accelBuilt;
  }
  /**
   * True for a drive of fixed thrust (the landers' reaction-mass engines at
   * 10 km/s, whose propellant is a large share of their mass): her
   * acceleration then grows as the tanks empty, and `accel` is the figure
   * with full tanks. False (the torch ships): held constant as above.
   * Set by her class (shipclass.ts fitClass), not saved.
   */
  fixedThrust = false;
  /** Main drive acceleration now, m/s^2: `accel`, grown by the propellant burned for a fixed-thrust drive (full mass over mass now). */
  get accelNow(): number {
    return this.fixedThrust ? this.accel * Math.exp(Math.min(this.dvSpent, this.dvCapacity) / this.exhaustVelocity) : this.accel;
  }
  /** Exhaust velocity, m/s. Very high, so gentle transfers cost almost nothing and only torch burns drain the tanks. */
  exhaustVelocity = 1e7;
  /** Delta-v available on full tanks, m/s. */
  dvCapacity = 8e6;
  /** Delta-v used since the tanks were last filled, m/s. */
  dvSpent = 0;
  /** Planned burns, earliest first. */
  nodes: ManeuverNode[] = [];
  /** When armed, planned burns are flown automatically, one after another. */
  armed = false;
  /**
   * Set while the drive is firing: fixed inertial direction and delta-v still
   * to deliver. A push on a clamped rock has a window (rad): it fires only
   * inside it, and `remaining` counts the Δv delivered along dir.
   */
  burn: PushBurn | null = null;
  crashed = false;
  /**
   * The name of a ship riding her cradle, or null (src/sim/fleet.ts keeps it):
   * the landing and lift-off autopilots refuse while it is set.
   */
  carrying: string | null = null;
  /**
   * Why she cannot sail for want of hands, or null (src/sim/fleet.ts keeps it,
   * sim/prize.ts crewRefusal): standing on the ground, her drive will not lift
   * her off while it is set (main.ts refuses undocking and the autopilots too).
   */
  shortHanded: string | null = null;
  /** Set for a ship never built to stand on a world (the barque; sim/shipclass.ts landRefusal): the landing autopilots refuse, and a touchdown wrecks her. */
  noLanding: string | null = null;
  /** Too big for a carrier's ordinary berths: she docks only at its great berths (sim/carrier.ts). */
  greatBerth = false;
  /** Her hull as spheres for collisions (her class's, sim/hulls.ts, with any ships on her cradles); null: the Packet's (sim/collision.ts HULL). */
  hullSpheres: readonly { at: Vec3; r: number; spin?: number }[] | null = null;
  /** What the ship was wrecked against, if it was a structure and not a planet. */
  wreckedOn: string | null = null;
  /**
   * Her parts' conditions, 1 sound to 0 gone (src/sim/damage.ts): drive,
   * radiators, sensors, thrusters fore and aft, tanks, hold, crew decks,
   * docking port and structure. Each has its effect (thrust, heat rejection,
   * sensor range, thruster rates, leaks, spilled cargo, casualties, docking).
   */
  parts: Conditions = soundParts();
  /** Where her parts are, ship axes (her class's: shipclass.ts fitClass). */
  partLayout: PartLayout = PACKET_LAYOUT;
  /**
   * The marks her hull carries (src/sim/hitmarks.ts, docs/damage-visuals.md
   * D0): dents, holes, cuts, panels gone, heat, patches; in her axes, at most
   * MAX_MARKS. Saved with her parts (version 15).
   */
  marks: Mark[] = [];
  /** Crew aboard in service (her class's), and lives lost so far (a running figure; a yard's full repair makes the crew up again). */
  crew = 12;
  casualties = 0;
  /** Share of her cargo spilled by hits to the hold since main.ts last looked (it takes it off the hold). */
  cargoSpill = 0;
  /**
   * Hull integrity, 1 sound to 0 destroyed: the weighted mean of her parts.
   * Knocks against structures wear it down; a station yard repairs it, for a
   * price (src/sim/trade.ts). Setting it spreads the change over the parts in
   * proportion (damage.ts setHull).
   */
  get hull(): number {
    return hullOf(this.parts);
  }
  set hull(h: number) {
    setHull(this.parts, h);
  }

  // ----- heat (src/sim/heat.ts) -----
  /** Her class's heat figures (fitClass sets them; the Packet's by default). */
  heatClass: HeatClass = PACKET_HEAT;
  /** Heat-sink capacity fitted (sim/arms.ts), J. */
  heatSink = 0;
  /** The heat store, the radiators out or folded, and when it was brought up to date. */
  heat: HeatState = coldHeat(0);
  /** Share of her drive the heat allows (1 unless the store is full). */
  heatThrottle = 1;
  /** Heat coming in on top of the drive, sun and hotel load, W (weapons, later). */
  heatExtra = 0;
  /** Sunlight: distance from her star, m, and its luminosity, Suns; and when they were worked out. */
  private sun = { d: 1.496e11, L: 1, t: -Infinity, parent: null as Body | null };
  /** Bumps whenever the orbit changes, so views know to redraw. */
  version = 0;

  // ----- her build (src/sim/shipclass.ts fitClass sets these for each class; the defaults are the Packet's) -----
  /** Landing legs, deployed; null for a ship without any (the hoy). */
  legs: Gear | null = PACKET_GEAR;
  /** What she stands on with no legs out: her drive bell or engine cluster. */
  belly: Gear = BELLY_GEAR;
  /** Her nose tip, m forward of her origin. */
  noseTip = NOSE_TIP;
  /** Her docking port, ship axes; undefined: the Packet's (sim/docking.ts SHIP_PORT). */
  port?: { pos: Vec3; axis: Vec3 };
  /** Dry mass and full-tank propellant, kg (for drag in a habitat's air). */
  dryKg = PACKET_DRY_KG;
  propKg = PACKET_PROP_KG;

  // ----- attitude and manoeuvring thrusters -----
  /** Attitude: turns ship axes (x towards the nose, y to port, z up) into system axes. */
  q: Quat = [0, 0, 0, 1];
  /** Rate of turn about the ship's own x (roll), y (pitch) and z (yaw) axes, rad/s. */
  readonly w = vec3();
  /** Thrusters as built (her class sets them). */
  private rcsBuilt = 0.25;
  private rcsTurnBuilt = 0.06;
  /** Thruster push available along any ship axis, m/s^2: as built, times the thrusters' condition (damage.ts rcsFactor). */
  get rcsAccel(): number {
    return this.rcsBuilt * rcsFactor(this.parts);
  }
  set rcsAccel(a: number) {
    this.rcsBuilt = a;
  }
  /** Thruster turning authority about any ship axis, rad/s^2: as built, times the thrusters' condition. */
  get rcsAngular(): number {
    return this.rcsTurnBuilt * rcsFactor(this.parts);
  }
  set rcsAngular(a: number) {
    this.rcsTurnBuilt = a;
  }
  /**
   * Hand controls. thrust and torque are -1..1 along the ship's axes; fine
   * cuts both to a tenth; hold fires the thrusters to stop any turn the pilot
   * is not commanding. main is the main drive's throttle, 0..1 of `accel`
   * along the nose, used in free flight (landing and lifting off); it is cut
   * by itself on touchdown.
   */
  readonly controls = { thrust: vec3(), torque: vec3(), fine: false, hold: true, main: 0 };
  /**
   * Free flight: the ship is stepped under real gravity and thruster push
   * instead of riding an exact orbit. Needed for hand flying, where pushes
   * of millimetres a second matter. Limited to modest time warp.
   */
  free = false;
  /**
   * Set while docked: the ship is carried by the station, at this position (system axes, from the station's centre).
   * At a spinning visitor (Rama) the offset is in its turning body axes, and q is her attitude in them: she turns with it.
   */
  docked: { station: Body; offset: Vec3; q?: Quat } | null = null;
  /**
   * Attitude hold matching a spin (rad/s, system axes): with hold on, the thrusters bring her turn to
   * this instead of to a stop, so she keeps her attitude in a turning body's frame (Rama's roll). Null: stop.
   */
  matchSpin: Vec3 | null = null;
  /**
   * Inside a spinning habitat (Rama): free flight there is integrated in its non-rotating frame,
   * with thrust and drag from its turning air and nothing else (spinhab.ts). Set by enterHabitat;
   * cleared when she flies out of it.
   */
  habitat: Body | null = null;
  /** Standing on the habitat's floor, or wrecked on it: her centre and attitude in its turning body axes. */
  habLanded: { pos: Vec3; q: Quat } | null = null;
  /** Inside a habitat: where attitude hold points her nose (system axes) instead of upright. Set by an autopilot. */
  aim: Vec3 | null = null;
  /** Set while standing on the ground: carried round by the turning body (src/sim/surface.ts). */
  landed: Landed | null = null;
  /** Landing legs deployed. Without them a touchdown is on the drive bell: damage at the least. */
  gear = false;
  /** The true ground of a body, if known (main.ts gives the Moon's height map). Null: the old smooth-ball rule. */
  groundOf: (body: Body) => Ground | null = () => null;
  /** Something standing on the ground at (lat, lon) that a ship must not come down on, by name; null if clear. */
  obstacle: (bodyId: string, lat: number, lon: number) => string | null = () => null;
  /** How a touchdown on a body is judged: by default src/sim/landings.ts (the Moon by its pads, generated ground by its slope and what it is made of). */
  judge: (c: Contact, body: Body, gear: Gear) => Touchdown = judgeLanding;
  /** The last touchdown and how it was judged (for the HUD), with when it happened and how she was moving (m/s, rad, rad/s). */
  touchdown: (Touchdown & { t: number; down: number; side: number; tilt: number; rate: number }) | null = null;
  /** The rock grapple at her nose, if fitted (src/sim/grapple.ts): she may then clamp on nose-first. main.ts sets it from what is fitted. */
  grapple: Grapple | null = null;
  /**
   * How far her grapple is out, 0 stowed along her shoulders .. 1 deployed
   * (grapple.ts GRAPPLE_RIG), and which way it is being driven (1 out, 0 in).
   * She clamps on only at 1 and docks only at 0. Moved in advance().
   */
  grappleDeployed = 0;
  grappleWant: 0 | 1 = 0;
  /**
   * The rock's mass counted in accel and dvCapacity, kg (grapple.ts
   * applyPairLoad sets both together); 0 when none. The drive will not push a
   * rock whose mass is not the one counted.
   */
  clampMass = 0;
  /**
   * Which way the hand throttle pushes a clamped rock, and its firing window
   * (rad): the drive fires only while her nose is in the window (pulsed
   * pushing, grapple.ts pushGate). 'auto': along the spin axis at a pole,
   * otherwise prograde. The plan panel's Push row sets it.
   */
  pushAim: { dir: PushDirName | 'auto' | Vec3; window: number } = { dir: 'auto', window: PUSH_WINDOW.def };
  /** While pushing by hand: whether the drive fired in the last step (the HUD's cue). */
  pushFiring = false;
  /** When the last planned push ended (delivered, or the tanks ran dry), ship's clock: the rock's autopilot (pairpilot.ts) plans on from there. */
  pushEnded = -Infinity;
  /** Why the drive last refused to push a clamped rock (for the HUD), and when. */
  pushNote: { t: number; reason: string } | null = null;
  // ----- in air (aero.ts, airflight.ts) -----
  /** Her shape for drag, lift and heating (shipclass.ts fitClass sets it; the default is the Packet's). */
  aero: AeroShape = PACKET_AERO;
  /** The hardest air she may come down through (worldground.ts AirRating; fitClass sets it; the Packet's by default). */
  airRating: AirRating = 'mild';
  /** Her hull's crush rating, bar outside (sim/giant.ts; fitClass sets it): damage past it in a giant's deep air, collapse at 1.5 times. */
  crushBar = HULL_CRUSH_BAR;
  /** The crush at her depth, while in a giant's deep air (null elsewhere). */
  crushNow: CrushState | null = null;
  /** Her two-mode drive (the tender), or null for the one-tank ships (shipclass.ts fitClass sets it). */
  dual: DualDrive | null = null;
  /**
   * Why her torch may not burn where she is (the plume keep-out round a
   * floating station: sim/tender.ts torchKeepOut), or null. main.ts sets it;
   * a torch held off by it gives no thrust, and the mode will not switch to it.
   */
  torchGuard: ((r: Vec3, parent: Body) => string | null) | null = null;
  /** The keep-out holding her torch now (for the HUD), or null. */
  torchHeld: string | null = null;
  /** A two-mode drive's state as restored from a save, until her class is fitted (shipclass.ts). */
  dualSaved: { mode: DriveMode; idleKg: number } | null = null;
  /** Cargo and fittings aboard, kg (shipclass.ts keeps it with her load): counted in her mass in air. */
  loadKg = 0;
  /**
   * Her attitude in air: a trim held against the flow (tail-first,
   * broadside, belly-first at an angle and bank); null: as the pilot holds
   * her, except that above AIR_RULES.holdQ with the drive unlit she swings
   * tail-first (her stable attitude: the thrusters alone cannot hold her;
   * the drive's gimbal can).
   */
  airTrim: AirTrim | null = null;
  /** A heat shield fitted (aero.ts HEAT_SHIELDS). */
  shield: HeatShield | null = null;
  /** Her skin: each face's temperature, the heat it has taken, ablator left. */
  skin: Skin = coldSkin(0);
  /** Her landing legs were torn off in the air (a yard's repair puts them back). */
  legsLost = false;
  /** A built-in ablative shield (an air lander's), kg/m^2 when new; 0 for none. Set by fitClass. */
  builtAbl = 0;
  /** Her built-in shield is to be given its full ablator at the next fitClass (a new ship, or an old save). */
  ablPending = true;
  /** The mining gear is fitted under her keel (main.ts sets it): the air can tear it off. */
  keelGear = false;
  /** Fittings lost to the air since main.ts last looked (it takes them off her account). */
  airLosses: { what: 'legs' | 'gear' | 'grapple'; t: number }[] = [];
  /** In air: what the air is doing to her now (for the HUD); null out of it. */
  airNow: (AirSample & { hottest: Face; near: number; swung: boolean }) | null = null;
  /** Peaks since she last came into the air: dynamic pressure, Pa; heating, W/m^2; load, g. */
  airPeak = { q: 0, heat: 0, g: 0 };
  /** Bumps whenever a pushed rock's orbit is rewritten, so views know to redraw its orbit line. */
  rockVersion = 0;
  /** While pushing a rock: the pair's state round the rock's parent (the rock's centre), integrated under the drive. */
  private pair: FlightState | null = null;
  /** While clamped and coasting: when the rock's rails next cross a sphere of influence, for the orbit it was found on. */
  /** Set when a clamped pair met its world (Ship.losePair): which rock, where, how, when. */
  pairLost: { rock: string; body: string; how: 'impact' | 'air'; t: number } | null = null;
  private pairEvent: { el: Elements; parent: Body; t: number; to: Body | null; lost: 'impact' | 'air' | null; until: number } | null = null;

  private event: Event;

  constructor(parent: Body, el: Elements, t: number) {
    this.parent = parent;
    this.el = el;
    this.t = t;
    stateAt(el, parent.def.mu, t, this.r, this.v);
    this.event = findEvent(parent, el, t);
    this.heat = coldHeat(t);
  }

  get dvLeft(): number {
    return Math.max(0, this.dvCapacity - this.dvSpent);
  }

  /**
   * Can her thrusters push: propellant in the active tank, or (a two-tank
   * ship: THRUSTER_VE) in the other.
   */
  get thrustersFed(): boolean {
    return this.dvLeft > 0 || (this.dual !== null && this.dual.idleKg > 1e-6);
  }

  /** Why she cannot manoeuvre at all (no propellant for drive or thrusters anywhere), or null. */
  thrustRefusal(): string | null {
    if (this.thrustersFed) return null;
    return this.dual ? 'Both tanks dry (hydrogen and water): nothing for her thrusters, she cannot manoeuvre' : 'Tanks dry: nothing for her thrusters, she cannot manoeuvre';
  }

  /**
   * Charge a step of `dt` s at drive share `main` and thruster share `rcs`
   * (m/s^2) to her tanks: the active tank's delta-v, as always; a two-tank
   * ship's thrusters, with the active tank dry, burn the idle tank's
   * propellant by the rocket equation at THRUSTER_VE, never below empty.
   */
  private spendPush(main: number, rcs: number, dt: number): void {
    const tw = this.dual;
    if (!tw || this.dvLeft > 0 || rcs <= 0 || !(dt > 0)) {
      this.dvSpent += (main + rcs) * dt;
      if (tw && this.dvSpent > this.dvCapacity) this.dvSpent = this.dvCapacity; // (the last drop: no negative tank)
      return;
    }
    const other: DriveMode = tw.mode === 'wet' ? 'torch' : 'wet';
    const m = this.dryKg + this.loadKg + this.clampMass + tw.idleKg;
    const kg = Math.min(tw.idleKg, m * (1 - Math.exp(-(rcs * dt) / THRUSTER_VE[other])));
    tw.idleKg = Math.max(0, tw.idleKg - kg);
    this.retank(0);
  }

  /** Propellant remaining as a fraction of full tanks, by mass (rocket equation). */
  get propellant(): number {
    const full = 1 - Math.exp(-this.dvCapacity / this.exhaustVelocity);
    return (Math.exp(-this.dvSpent / this.exhaustVelocity) - Math.exp(-this.dvCapacity / this.exhaustVelocity)) / full;
  }

  refuel(): void {
    this.dvSpent = 0;
    if (this.dual) {
      const tw = this.dual, other: DriveMode = tw.mode === 'wet' ? 'torch' : 'wet';
      tw.idleKg = tw.drives[other].fullKg;
      this.retank(tw.drives[tw.mode].fullKg);
    }
  }

  /**
   * Fill one tank of a two-mode drive (a cloud station's gas works fills the
   * hydrogen; station fuel, sim/loading.ts dualFuel), to `toKg` (default full;
   * never down), the other kept to the gram. Returns the kg put in.
   */
  fillTank(mode: DriveMode, toKg?: number): number {
    const tw = this.dual;
    if (!tw) return 0;
    const cap = tw.drives[mode].fullKg;
    const full = Math.max(tw.mode === mode ? this.activeKg : tw.idleKg, Math.min(cap, toKg ?? cap));
    if (tw.mode === mode) {
      const had = this.activeKg;
      if (full - had < 1e-6) return 0;
      this.retank(full);
      this.version++;
      return full - had;
    }
    const had = tw.idleKg;
    if (full - had < 1e-6) return 0;
    tw.idleKg = full;
    this.retank(this.activeKg);
    this.version++;
    return full - had;
  }

  /** The active tank's propellant aboard, kg. */
  get activeKg(): number {
    return this.propKg * this.propellant;
  }

  /**
   * A two-mode drive's flown figures from her masses (dry, load, a clamped
   * rock, the idle tank) and the active tank's propellant `activeKg`
   * (undefined: as it is, dvSpent kept: after a load, whose dvSpent was saved
   * with these masses).
   */
  retank(activeKg?: number): void {
    const tw = this.dual;
    if (!tw) return;
    const d = tw.drives[tw.mode];
    const m = this.dryKg + this.loadKg + this.clampMass + tw.idleKg, P = d.fullKg;
    this.exhaustVelocity = d.ve;
    this.propKg = P;
    this.dvCapacity = d.ve * Math.log((m + P) / m);
    if (activeKg !== undefined) this.dvSpent = d.ve * Math.log((m + P) / (m + Math.max(0, Math.min(P, activeKg))));
    this.accel = tw.thrust / (m + P);
    this.fixedThrust = true;
    this.heatClass = { ...this.heatClass, drive: d.waste * 0.5 * tw.thrust * d.ve };
  }

  /**
   * A two-mode drive: the delta-v left in each mode, m/s, each with the other
   * tank carried as dead mass (what she would have if she switched now), and
   * both tanks' propellant aboard as a share of both full. Null: one drive.
   */
  get dualReserve(): { torch: number; wet: number; fill: number } | null {
    const tw = this.dual, t = this.tanks;
    if (!tw || !t) return null;
    const m = this.dryKg + this.loadKg + this.clampMass;
    const dv = (mode: DriveMode, other: DriveMode) => tw.drives[mode].ve * Math.log((m + t[mode].kg + t[other].kg) / (m + t[other].kg));
    return { torch: dv('torch', 'wet'), wet: dv('wet', 'torch'), fill: (t.torch.kg + t.wet.kg) / (t.torch.fullKg + t.wet.fullKg) };
  }

  /** Both tanks, kg: the wet (hydrogen) and the torch's (water), now and full. */
  get tanks(): Record<DriveMode, { kg: number; fullKg: number }> | null {
    const tw = this.dual;
    if (!tw) return null;
    const act = this.activeKg, other: DriveMode = tw.mode === 'wet' ? 'torch' : 'wet';
    return {
      [tw.mode]: { kg: act, fullKg: tw.drives[tw.mode].fullKg },
      [other]: { kg: tw.idleKg, fullKg: tw.drives[other].fullKg },
    } as Record<DriveMode, { kg: number; fullKg: number }>;
  }

  /**
   * Switch a two-mode drive to `mode`. Null if done (or already so), else why
   * not: not a two-mode drive, mid-burn, or the torch's keep-out.
   */
  setDriveMode(mode: DriveMode): string | null {
    const tw = this.dual;
    if (!tw) return 'She has one drive';
    if (tw.mode === mode) return null;
    if (this.burn) return 'Not during a planned burn';
    if (mode === 'torch' && this.torchGuard && !this.docked && !this.landed) {
      // (Berthed or standing on a deck nothing is lit: she may switch, to fill her water, say; a lit torch is still held.)
      const why = this.torchGuard(this.r, this.parent);
      if (why) return why;
    }
    const act = this.activeKg;
    tw.mode = mode;
    const idle = tw.idleKg;
    tw.idleKg = act;
    this.retank(idle);
    this.version++;
    return null;
  }

  /**
   * The frame her parent's ground is in: the parent itself, or a view of it
   * turning with a floating station's deck (sim/aerostat.ts deckBody), so the
   * surface code lands her on the deck as on a pad. main.ts sets it.
   */
  frameOf: (body: Body) => Body = (b) => b;

  /** Her parent as the ground code sees it (frameOf). */
  get surf(): Body {
    return this.frameOf(this.parent);
  }

  /** The ground of the body she is near, if it is known (in its surface frame, surf). */
  get ground(): Ground | null {
    return this.groundOf(this.surf);
  }

  /** What she lands on: her legs, or with none (or the air having torn them off) her belly or base. */
  get landingGear(): Gear {
    return this.legs && !this.legsLost ? this.legs : this.belly;
  }

  /** What she would stand on: her legs, or with them stowed her drive bell. */
  get gearNow(): Gear {
    return this.gear && this.legs && !this.legsLost ? this.legs : this.belly;
  }

  /**
   * Put her somewhere outright: in orbit round `parent` at r, v (relative to
   * it, system axes), on rails, nothing planned. For tests and test scripts.
   */
  place(parent: Body, r: Vec3, v: Vec3, t = this.t): void {
    this.parent = parent;
    this.t = t;
    Object.assign(this.r, r);
    Object.assign(this.v, v);
    this.docked = null;
    this.landed = null;
    this.habitat = null;
    this.habLanded = null;
    this.aim = null;
    this.free = false;
    this.burn = null;
    this.nodes = [];
    this.armed = false;
    this.crashed = false;
    this.wreckedOn = null;
    this.pairLost = null;
    this.w.x = this.w.y = this.w.z = 0;
    this.controls.main = 0;
    this.airNow = null;
    this.setOrbitFromState();
    this.event = findEvent(this.parent, this.el, this.t, true);
  }

  /**
   * Take up position beside a station: adopt its orbit exactly, a fixed
   * distance behind it, so the two stay together indefinitely. Stands in for
   * the last few metres a second of thruster work (and, later, docking).
   * Only valid once the ship is already close and nearly matched.
   */
  holdStation(station: Body, behind = 2000, circle = false): void {
    if (station.parent !== this.parent || this.burn) return;
    const mu = this.parent.def.mu;
    // The station's orbit as of now, with its size trimmed so that the ship,
    // which feels the parent's pull alone, keeps exactly the same period.
    const base = station.def.elements!;
    const se: Elements = {
      ...base,
      a: base.a * Math.cbrt(mu / station.orbitMu),
      // (A hyperbola's mean anomaly does not come round again: it is not wrapped.)
      M0: (base.e < 1 ? wrapPi : (x: number) => x)(base.M0 + meanMotion(base.a, station.orbitMu) * (this.t - base.epoch)),
      epoch: this.t,
    };
    if (se.e >= 1) {
      // Something on an unbound orbit (a visitor): the same path, `behind` metres back at
      // its speed far out. The gap is never less than that, and wider nearer the Sun, where
      // both move faster. (Circling is for bound orbits; here the ship just waits alongside.)
      this.el = { ...se, M0: se.M0 - behind / Math.abs(se.a) };
    } else if (circle) {
      // Same period, but slightly more lopsided. Seen from the station the
      // ship then loops round it once per orbit, on an oval `behind` away at
      // its nearest and twice that at its farthest. No gravity from the
      // station is needed: both are simply orbiting the parent.
      const ex = se.e * Math.cos(se.argp) + behind / se.a, ey = se.e * Math.sin(se.argp);
      const argp = Math.atan2(ey, ex);
      this.el = { ...se, e: Math.hypot(ex, ey), argp, M0: se.M0 + se.argp - argp };
    } else {
      this.el = { ...se, M0: se.M0 - behind / se.a };
    }
    stateAt(this.el, this.parent.def.mu, this.t, this.r, this.v);
    this.event = findEvent(this.parent, this.el, this.t, true);
    this.version++;
  }

  /** The next planned burn. */
  get node(): ManeuverNode | null {
    return this.nodes[0] ?? null;
  }

  get nextEvent(): Readonly<Event> {
    return this.event;
  }

  burnDuration(): number {
    const node = this.node;
    if (!node) return 0;
    // A push on a rock fires only in its window, and only part of the thrust goes along it.
    if (node.push && this.clampedTo && node.inertial) {
      const b = this.pushCost(node);
      return b ? b.span : Infinity;
    }
    return nodeMagnitude(node) / this.accelNow;
  }

  /** When the next planned burn ignites. */
  burnStart(): number {
    return this.node && !this.driveOut ? ignitionTime(this.node, this.accelNow) : Infinity;
  }

  /** Unit direction of the next planned burn, in the parent's frame (the rock's parent's while clamped). */
  burnDirection(out: Vec3): Vec3 | null {
    const node = this.node;
    if (!node || nodeMagnitude(node) === 0) return null;
    const o = this.flightOrbit();
    return nodeDirection(o.parent, o.el, node, this.t, out);
  }

  /**
   * Turn the ship for dt seconds under the hand controls. `aim` (system axes): attitude hold also
   * swings her nose toward it (inside a habitat: "up", toward its axis, so she stays upright there).
   */
  private turn(dt: number, aim: Vec3 | null = null): void {
    const { torque, fine, hold } = this.controls;
    const w = this.w;
    // The turn attitude hold works toward: none, or the spin being matched, in her own axes.
    let goal = this.matchSpin ? inShipAxes(this.q, this.matchSpin) : null;
    if (aim && hold) {
      // Plus a turn bringing the nose (+x) round to the aim: n x u in her axes, at most AIM_RATE.
      const u = inShipAxes(this.q, aim), ul = Math.hypot(u.x, u.y, u.z) || 1;
      let cy = -u.z / ul, cz = u.y / ul;
      const m = Math.hypot(cy, cz), err = Math.acos(Math.max(-1, Math.min(1, u.x / ul)));
      if (m > 1e-12) {
        const rate = Math.min(AIM_RATE, AIM_GAIN * err);
        cy = (cy / m) * rate; cz = (cz / m) * rate;
      } else if (u.x < 0) cy = AIM_RATE; // dead astern: any way round
      goal = goal ?? vec3();
      goal = vec3(goal.x, goal.y + cy, goal.z + cz);
    }
    if (dt > 30) {
      // Time is being skipped: any tumble would be a blur, so settle it.
      if (hold) Object.assign(w, goal ?? { x: 0, y: 0, z: 0 });
      return;
    }
    const authority = this.rcsAngular * (fine ? 0.1 : 1);
    for (let left = dt; left > 1e-9; ) {
      const h = Math.min(left, 0.02);
      for (const k of ['x', 'y', 'z'] as const) {
        const aim = goal ? goal[k] : 0;
        if (torque[k] !== 0) w[k] += torque[k] * authority * h;
        else if (hold && w[k] !== aim) {
          // Counter-fire until the turn stops (or matches the spin being held to).
          const cut = this.rcsAngular * h, e = w[k] - aim;
          w[k] = Math.abs(e) <= cut ? aim : w[k] - Math.sign(e) * cut;
        }
      }
      if (w.x !== 0 || w.y !== 0 || w.z !== 0) this.q = qturn(this.q, w.x * h, w.y * h, w.z * h);
      left -= h;
    }
  }

  /** One step of free flight: gravity plus whatever the translation thrusters and the main drive are doing. */
  /** Her own push now: pushDir (system axes) and its size, with the main drive's and thrusters' shares (m/s^2). */
  private pushNow(): { a: number; main: number; rcs: number } {
    const { thrust, fine } = this.controls;
    const level = Math.hypot(thrust.x, thrust.y, thrust.z);
    let rcs = 0;
    rcsDir.x = rcsDir.y = rcsDir.z = 0;
    if (level > 0 && this.thrustersFed) {
      qrotate(this.q, thrust, rcsDir);
      rcsDir.x /= level; rcsDir.y /= level; rcsDir.z /= level;
      rcs = this.rcsAccel * Math.min(1, level) * (fine ? 0.1 : 1);
    }
    let main = this.dvLeft > 0 ? Math.min(1, Math.max(0, this.controls.main)) * this.accelNow : 0;
    // A torch inside a floating station's keep-out: held off (sim/tender.ts).
    this.torchHeld = main > 0 && this.dual?.mode === 'torch' && this.torchGuard ? this.torchGuard(this.r, this.parent) : null;
    if (this.torchHeld) main = 0;
    qrotate(this.q, noseAxis, noseDir);
    const x = noseDir.x * main + rcsDir.x * rcs, y = noseDir.y * main + rcsDir.y * rcs, z = noseDir.z * main + rcsDir.z * rcs;
    const a = Math.hypot(x, y, z);
    if (a > 0) { pushDir.x = x / a; pushDir.y = y / a; pushDir.z = z / a; } else pushDir.x = pushDir.y = pushDir.z = 0;
    return { a, main, rcs };
  }

  /** Mass for the air's drag, kg: dry, plus the propellant aboard (cargo left out). */
  get dragMass(): number {
    return this.dryKg + this.propKg * this.propellant + (this.dual?.idleKg ?? 0);
  }

  /** Fly into a spinning habitat's air (free flight only): from now on it is integrated in its frame. */
  enterHabitat(b: Body): void {
    if (this.docked || this.landed || this.habLanded || this.crashed) return;
    if (!this.free) this.setFree(true);
    this.burn = null;
    this.habitat = b;
  }

  /** One step in a habitat's air: see spinhab.ts. */
  private habDrift(dtMax: number): void {
    const b = this.habitat!, d = b.def;
    stateAt(d.elements!, b.orbitMu, this.t, habC.r, habC.v);
    const p = vec3(this.r.x - habC.r.x, this.r.y - habC.r.y, this.r.z - habC.r.z);
    const v = vec3(this.v.x - habC.v.x, this.v.y - habC.v.y, this.v.z - habC.v.z);
    const low = RAMA_FLOOR - axial(d, p).r < 400;
    const h = Math.min(dtMax, low ? HAB_STEP_LOW : HAB_STEP);
    // Her push and nose at the start of the step and, turned through it, at the end.
    const { a, main, rcs } = this.pushNow();
    const push0 = vec3(pushDir.x * a, pushDir.y * a, pushDir.z * a), nose0 = { ...noseDir };
    // Attitude hold keeps her upright here (nose toward the axis), turning with it; or on the autopilot's aim.
    const out = axial(d, p).out;
    this.turn(h, this.aim ?? vec3(-out.x, -out.y, -out.z));
    const e = this.pushNow();
    habStep(d, p, v, push0, nose0, this.dragMass, h, vec3(pushDir.x * e.a, pushDir.y * e.a, pushDir.z * e.a), noseDir);
    this.t += h;
    this.spendPush(main, rcs, h);
    stateAt(d.elements!, b.orbitMu, this.t, habC.r, habC.v);
    this.r.x = habC.r.x + p.x; this.r.y = habC.r.y + p.y; this.r.z = habC.r.z + p.z;
    this.v.x = habC.v.x + v.x; this.v.y = habC.v.y + v.y; this.v.z = habC.v.z + v.z;
    const fc = floorContact(d, p, v, this.q, this.w, this.gearNow, this.noseTip);
    const lowest = Math.min(fc.height, fc.tipHeight);
    if (lowest <= 0 && !(fc.down < 0 && lowest > -3)) this.habTouchdown(fc, p);
    else if (!within(d, p)) this.habitat = null; // out through the passage: plain free flight again
  }

  /** Feet (or worse) on the habitat's floor: judged as on any ground, against the turning floor. */
  private habTouchdown(fc: FloorContact, p: Vec3): void {
    const b = this.habitat!, d = b.def, gear = this.gearNow;
    let td: Touchdown;
    if (fc.tipHeight < fc.height) {
      td = { kind: 'crash', site: null, pad: null, damage: 1, impact: Math.hypot(Math.max(0, fc.down), 0.5 * fc.side), reason: 'came down nose first' };
    } else {
      td = classifyTouchdown(fc, d.id, gear, []);
      if (!this.gear && td.kind !== 'crash') {
        const damage = Math.min(1, td.damage + 0.5);
        td = damage >= 1
          ? { ...td, kind: 'crash', damage: 1, reason: 'came down on her drive bell with the legs stowed, and broke her back' }
          : { ...td, kind: 'hard', damage, reason: 'came down on her drive bell with the legs stowed' };
      }
    }
    if (td.kind !== 'crash' && this.hull - td.damage <= 0) td = { ...td, kind: 'crash', damage: 1, reason: `${td.reason}: the damaged hull gave way` };
    if (td.kind === 'ground') td = { ...td, reason: `down on the floor of ${d.name}` };
    this.touchdown = { ...td, t: this.t, down: fc.down, side: fc.side, tilt: fc.tilt, rate: fc.rate };
    if (td.kind === 'crash') {
      this.landMark('stern', this.hull, Math.hypot(fc.down, fc.side));
      this.wreck(`the floor of ${d.name}`);
      this.controls.main = 0;
      // The wreck lies where she struck, carried round with it.
      this.habLanded = { pos: toBody(d, p.x, p.y, p.z, this.t), q: attitudeInBody(d, this.q, this.t) };
      return;
    }
    this.landMark('stern', Math.min(this.hull, td.damage), Math.hypot(fc.down, fc.side));
    this.hull = Math.max(0, this.hull - td.damage);
    // Stand her upright on her legs where her feet touched, keeping her heading.
    const nose = noseOf(this.q);
    const feet = vec3(p.x - nose.x * gear.foot, p.y - nose.y * gear.foot, p.z - nose.z * gear.foot);
    const ax = axial(d, feet), up = vec3(-ax.out.x, -ax.out.y, -ax.out.z);
    const { ez } = visitorBasis(d);
    const foot = vec3(ez.x * ax.z + ax.out.x * RAMA_FLOOR, ez.y * ax.z + ax.out.y * RAMA_FLOOR, ez.z * ax.z + ax.out.z * RAMA_FLOOR);
    const centre = vec3(foot.x + up.x * gear.foot, foot.y + up.y * gear.foot, foot.z + up.z * gear.foot);
    const yb = qrotate(this.q, vec3(0, 1, 0), vec3());
    const k = yb.x * up.x + yb.y * up.y + yb.z * up.z;
    let y = vec3(yb.x - k * up.x, yb.y - k * up.y, yb.z - k * up.z);
    const yl = Math.hypot(y.x, y.y, y.z);
    y = yl > 1e-6 ? vec3(y.x / yl, y.y / yl, y.z / yl) : vec3(ez.x, ez.y, ez.z);
    const z = vec3(up.y * y.z - up.z * y.y, up.z * y.x - up.x * y.z, up.x * y.y - up.y * y.x);
    const q = qFromAxes(up, y, z);
    this.habLanded = { pos: toBody(d, centre.x, centre.y, centre.z, this.t), q: attitudeInBody(d, q, this.t) };
    this.free = false;
    this.burn = null;
    this.nodes = [];
    this.armed = false;
    this.controls.main = 0;
    this.w.x = this.w.y = this.w.z = 0;
    this.carryHab();
    this.version++;
  }

  /** Standing on a habitat's floor: carried round by it. */
  private carryHab(): void {
    const b = this.habitat!, h = this.habLanded!;
    stateAt(b.def.elements!, b.orbitMu, this.t, habC.r, habC.v);
    const c = carriedBy(b.def, habC, h.pos, h.q, this.t);
    Object.assign(this.r, c.r);
    Object.assign(this.v, c.v);
    this.q = c.q;
  }

  /** On a habitat's floor: is her push up (toward the axis) more than the floor's apparent gravity? */
  private habLiftsOff(): boolean {
    if (!this.habLanded || this.dvLeft <= 0) return false;
    this.carryHab();
    const d = this.habitat!.def, { a } = this.pushNow();
    stateAt(d.elements!, this.habitat!.orbitMu, this.t, habC.r, habC.v);
    const ax = axial(d, vec3(this.r.x - habC.r.x, this.r.y - habC.r.y, this.r.z - habC.r.z));
    const along = -(pushDir.x * ax.out.x + pushDir.y * ax.out.y + pushDir.z * ax.out.z);
    return a * along > apparentG(ax.r);
  }

  /** Leave the habitat's floor: free flight in its air, moving with the floor and turning with it. */
  habLiftOff(): void {
    if (!this.habLanded || this.crashed) return;
    this.carryHab();
    this.habLanded = null;
    this.free = true;
    Object.assign(this.w, inShipAxes(this.q, spinVector(this.habitat!.def)));
    this.version++;
  }

  private drift(dtMax: number): void {
    const { thrust, fine } = this.controls;
    const level = Math.hypot(thrust.x, thrust.y, thrust.z);
    let rcs = 0;
    if (level > 0 && this.thrustersFed) {
      qrotate(this.q, thrust, rcsDir);
      rcsDir.x /= level; rcsDir.y /= level; rcsDir.z /= level;
      rcs = this.rcsAccel * Math.min(1, level) * (fine ? 0.1 : 1);
    }
    // The main drive pushes along the nose; the two add as vectors, and each spends its own delta-v.
    const main = this.dvLeft > 0 ? Math.min(1, Math.max(0, this.controls.main)) * this.accelNow : 0;
    let a = rcs;
    if (main > 0) {
      qrotate(this.q, noseAxis, noseDir);
      const x = noseDir.x * main + rcsDir.x * rcs, y = noseDir.y * main + rcsDir.y * rcs, z = noseDir.z * main + rcsDir.z * rcs;
      a = Math.hypot(x, y, z);
      if (a > 0) { pushDir.x = x / a; pushDir.y = y / a; pushDir.z = z / a; }
    } else Object.assign(pushDir, rcsDir);
    const ground = this.ground;
    let cap = a > 0 ? 0.05 : 1;
    // Coasting close over known ground: small steps, so touchdown is caught at the speed it happens.
    if (ground && cap > 0.05 && this.groundClearance(ground) < 5000) cap = 0.05;
    const t0 = this.t;
    thrustAdvance(this, pushDir, a, Infinity, Math.min(dtMax, cap));
    this.spendPush(main, rcs, this.t - t0);
    if (ground) this.checkGround(ground);
    else if (belowSurface(this.parent.def, this.r)) {
      this.crashed = true;
      this.free = false;
    }
  }

  /** Height of her lowest end (tail or nose tip) over the ground, m; Infinity when well clear of any relief. */
  groundClearance(ground: Ground): number {
    const rm = Math.hypot(this.r.x, this.r.y, this.r.z), surf = this.surf;
    if (rm - this.parent.def.radius > groundCeiling(surf, GROUND_CEILING)) return Infinity;
    const f = bodyFrame(surf, this.t);
    const nose = noseOf(this.q);
    let lo = Infinity;
    for (const k of [-this.gearNow.foot, this.noseReach]) {
      const p = toFixedAxes(f, vec3(this.r.x + nose.x * k, this.r.y + nose.y * k, this.r.z + nose.z * k));
      const ll = latLon(p);
      lo = Math.min(lo, ll.radius - ground(ll.lat, ll.lon, ll.radius));
    }
    return lo;
  }

  /** How far forward of her origin her foremost point is: the grapple's pads as far as they are out (grapple.ts grappleOut), else her nose tip, m. */
  get noseReach(): number {
    return this.noseTip + (this.grapple ? this.grapple.reach * grappleOut(this.grappleDeployed) : 0);
  }
  /** Where the grapple's pads stand deployed, m forward of her origin (what the clamp is planned for); her nose tip if none. */
  get grappleReach(): number {
    return this.noseTip + (this.grapple?.reach ?? 0);
  }

  /** Run the grapple out (grapple.ts GRAPPLE_RIG.seconds). The reason if it cannot be, else null. */
  deployGrapple(): string | null {
    const no = deployRefusal(this);
    if (no) return no;
    this.grappleWant = 1;
    return null;
  }
  /** Stow the grapple along her shoulders. The reason if it cannot be, else null. */
  stowGrapple(): string | null {
    const no = stowRefusal(this);
    if (no) return no;
    this.grappleWant = 0;
    return null;
  }
  /** The grapple driven towards its want over the time to tTarget; clamped it is held out, without one nothing is out. */
  private stepGrapple(tTarget: number): void {
    if (!this.grapple) {
      this.grappleDeployed = 0;
      this.grappleWant = 0;
    } else if (this.landed?.clamped) {
      this.grappleDeployed = 1;
      this.grappleWant = 1;
    } else this.grappleDeployed = stepDeploy(this.grappleDeployed, this.grappleWant, tTarget - this.t);
  }

  /** In free flight or under a planned burn over known ground: has she met it? If so, judge the touchdown. */
  private checkGround(ground: Ground): void {
    const rm = Math.hypot(this.r.x, this.r.y, this.r.z), surf = this.surf;
    if (rm - this.parent.def.radius > groundCeiling(surf, GROUND_CEILING)) return;
    const gear = this.gearNow;
    const cs = contactState(surf, this.t, this.r, this.v, this.q, this.w, ground, gear);
    const nose = noseOf(this.q);
    const f = bodyFrame(surf, this.t);
    const reach = this.noseReach;
    const P = vec3(this.r.x + nose.x * reach, this.r.y + nose.y * reach, this.r.z + nose.z * reach);
    const tip = latLon(toFixedAxes(f, P));
    const tipH = tip.radius - ground(tip.lat, tip.lon, tip.radius);
    const low = Math.min(cs.height, tipH);
    if (low > 0) return;
    if (tipH < cs.height && this.grapple && this.grappleDeployed >= 1 && !clampRefusal(this.parent)) {
      this.noseDown(ground, f, nose, P, tip.lat, tip.lon, tipH);
      return;
    }
    // Rising away from the ground (just lifted off): not a touchdown.
    if (cs.down < 0 && low > -3) return;
    let td: Touchdown;
    if (tipH < cs.height) {
      td = { kind: 'crash', site: null, pad: null, damage: 1, impact: Math.hypot(Math.max(0, cs.down), 0.5 * cs.side), reason: this.grapple && this.grappleDeployed < 1 && !clampRefusal(this.parent) ? 'came down nose first with the grapple not out' : 'came down nose first' };
    } else {
      td = this.judge(cs, surf, gear);
      // A floating station's deck takes reaction-drive landers only (sim/aerostat.ts deckRefusal).
      if (deckOf(surf) && !this.fixedThrust && td.site) td = { ...td, kind: 'crash', damage: 1, reason: TORCH_ON_DECK };
      if (this.noLanding && td.kind !== 'crash') td = { ...td, kind: 'crash', damage: 1, reason: 'came down on a hull never built to stand on a world, and broke her spine' };
      if ((!this.gear || this.legsLost) && td.kind !== 'crash') {
        // Not on her legs (stowed, or torn off in the air): on her drive bell or base, and it costs hull.
        const damage = Math.min(1, td.damage + 0.5);
        const how = this.legsLost ? 'came down on her base, her legs torn off' : 'came down on her drive bell with the legs stowed';
        td = damage >= 1
          ? { ...td, kind: 'crash', damage: 1, reason: `${how}, and broke her back` }
          : { ...td, kind: 'hard', damage, reason: how };
      }
      const blocked = td.kind !== 'crash' ? this.obstacle(this.parent.def.id, cs.lat, cs.lon) : null;
      if (blocked) td = { ...td, kind: 'crash', damage: 1, reason: `came down on ${blocked}` };
    }
    if (td.kind !== 'crash' && this.hull - td.damage <= 0) td = { ...td, kind: 'crash', damage: 1, reason: `${td.reason}: the damaged hull gave way` };
    if (td.kind !== 'crash' && td.bounce) {
      this.rebound(ground, cs.lat, cs.lon, td);
      return;
    }
    this.touchdown = { ...td, t: this.t, down: cs.down, side: cs.side, tilt: cs.tilt, rate: cs.rate };
    if (td.kind === 'crash') {
      this.landMark('stern', this.hull, Math.hypot(cs.down, cs.side));
      this.hull = 0;
      this.crashed = true;
      this.free = false;
      this.burn = null;
      this.nodes = [];
      this.armed = false;
      this.controls.main = 0;
      this.w.x = this.w.y = this.w.z = 0;
      this.version++;
      return;
    }
    this.landMark('stern', Math.min(this.hull, td.damage), Math.hypot(cs.down, cs.side));
    this.hull = Math.max(0, this.hull - td.damage);
    const at = (td.anchored ? settleSquare : settle)(surf, this.t, this.r, this.q, ground, gear);
    const deck = deckOf(surf);
    this.land(deck ? { ...at, deck: deck.def.id } : at);
  }

  /**
   * Her grapple's pads have met a rock she may clamp to (grapple.ts
   * clampRefusal): judged at the pads (grapple.ts judgeClamp), by how fast
   * they move into and across the turning ground, how square she meets its
   * face and how she turns against it. Clamped, she is held as settleNose has
   * her; otherwise she rebounds off the pads, or is wrecked.
   */
  private noseDown(ground: Ground, f: ReturnType<typeof bodyFrame>, nose: Vec3, P: Vec3, lat: number, lon: number, tipH: number): void {
    const n = fromFixedAxes(f, groundNormal(ground, lat, lon, 0.25, Math.hypot(P.x, P.y, P.z)));
    const wSys = qrotate(this.q, this.w, vec3());
    const off = vec3(P.x - this.r.x, P.y - this.r.y, P.z - this.r.z);
    // The pads' velocity (her own plus her turn), less the ground's under them.
    const vp = vec3(
      this.v.x + wSys.y * off.z - wSys.z * off.y - (f.w.y * P.z - f.w.z * P.y),
      this.v.y + wSys.z * off.x - wSys.x * off.z - (f.w.z * P.x - f.w.x * P.z),
      this.v.z + wSys.x * off.y - wSys.y * off.x - (f.w.x * P.y - f.w.y * P.x),
    );
    const vn = vp.x * n.x + vp.y * n.y + vp.z * n.z;
    // Backing away (just let go): not a contact.
    if (vn > 0 && tipH > -3) return;
    const side = Math.hypot(vp.x - vn * n.x, vp.y - vn * n.y, vp.z - vn * n.z);
    const pm = Math.hypot(P.x, P.y, P.z) || 1;
    const clampAngle = (x: number) => Math.acos(Math.max(-1, Math.min(1, x)));
    let td = judgeClamp({
      down: -vn, side,
      angle: clampAngle(-(nose.x * n.x + nose.y * n.y + nose.z * n.z)),
      slope: clampAngle((n.x * P.x + n.y * P.y + n.z * P.z) / pm),
      rate: Math.hypot(wSys.x - f.w.x, wSys.y - f.w.y, wSys.z - f.w.z),
      lat, lon,
    });
    if (td.kind !== 'crash' && this.hull - td.damage <= 0) td = { ...td, kind: 'crash', damage: 1, reason: `${td.reason}: the damaged hull gave way` };
    if (td.kind !== 'crash' && td.bounce) {
      this.rebound(ground, lat, lon, td);
      return;
    }
    this.touchdown = { ...td, t: this.t, down: -vn, side, tilt: 0, rate: 0 };
    if (td.kind === 'crash') {
      this.landMark('bow', this.hull, Math.hypot(vn, side));
      this.hull = 0;
      this.crashed = true;
      this.free = false;
      this.burn = null;
      this.nodes = [];
      this.armed = false;
      this.controls.main = 0;
      this.w.x = this.w.y = this.w.z = 0;
      this.version++;
      return;
    }
    this.land(settleNose(this.surf, this.t, this.r, this.q, ground, this.noseReach));
  }

  /**
   * A rebound off a small rock (too fast for the anchors to bite): the legs
   * give back REBOUND of the speed into the ground, along the ground's
   * normal; sliding feet keep SLIDE of the speed across it. Measured against
   * the turning ground. She stays in free flight: on a rock whose escape
   * speed is a few cm/s a hard arrival can send her off it altogether.
   */
  private rebound(ground: Ground, lat: number, lon: number, td: Touchdown): void {
    const f = bodyFrame(this.surf, this.t);
    const n = fromFixedAxes(f, groundNormal(ground, lat, lon));
    const wr = { x: f.w.y * this.r.z - f.w.z * this.r.y, y: f.w.z * this.r.x - f.w.x * this.r.z, z: f.w.x * this.r.y - f.w.y * this.r.x };
    const rel = { x: this.v.x - wr.x, y: this.v.y - wr.y, z: this.v.z - wr.z };
    const vn = rel.x * n.x + rel.y * n.y + rel.z * n.z;
    if (vn >= 0) return;
    const tx = rel.x - vn * n.x, ty = rel.y - vn * n.y, tz = rel.z - vn * n.z;
    const out = -vn * REBOUND;
    this.v.x = wr.x + tx * SLIDE + n.x * out;
    this.v.y = wr.y + ty * SLIDE + n.y * out;
    this.v.z = wr.z + tz * SLIDE + n.z * out;
    this.landMark('stern', Math.min(this.hull, td.damage), -vn);
    this.hull = Math.max(0, this.hull - td.damage);
    this.touchdown = { ...td, t: this.t, down: -vn, side: Math.hypot(tx, ty, tz), tilt: 0, rate: 0 };
    this.controls.main = 0;
    this.setOrbitFromState();
    this.version++;
  }

  /** Stand on the ground: the drive is cut and the turning body carries her. */
  land(at: Landed): void {
    this.landed = { ...at, q: [...at.q] as Quat };
    this.free = false;
    this.burn = null;
    this.nodes = [];
    this.armed = false;
    this.controls.main = 0;
    this.w.x = this.w.y = this.w.z = 0;
    this.carryLanded();
    this.setOrbitFromState();
  }

  /** Leave the ground: free flight from where she stands, with the ground's motion plus `rise` m/s straight up. */
  liftOffNow(rise = 0): void {
    if (!this.landed || this.crashed) return;
    const s = liftOff(this.surf, this.landed, this.t, rise);
    Object.assign(this.r, s.r);
    Object.assign(this.v, s.v);
    this.q = s.q;
    this.landed = null;
    this.free = true;
    this.w.x = this.w.y = this.w.z = 0;
    this.setOrbitFromState();
    this.event = findEvent(this.parent, this.el, this.t, true);
  }

  /**
   * Standing on the ground: stand her on `ground` where she is (the ground
   * may have been made afresh since she landed, after a load): her radius is
   * read again, and she is carried from there.
   */
  resettle(ground: Ground): void {
    if (!this.landed) return;
    const g = ground(this.landed.lat, this.landed.lon, this.landed.groundRadius + 1);
    if (!Number.isFinite(g)) return;
    this.landed.groundRadius = g;
    this.carryLanded();
    this.setOrbitFromState();
  }

  /** While landed: is the drive pushing her up harder than the body pulls her down? (Never when clamped nose-first: her drive then pushes her into the rock.) */
  private liftsOff(): boolean {
    if (!this.landed || this.landed.clamped || this.dvLeft <= 0 || this.shortHanded) return false;
    const rm = Math.hypot(this.r.x, this.r.y, this.r.z);
    const up = noseOf(this.q);
    const along = (up.x * this.r.x + up.y * this.r.y + up.z * this.r.z) / rm;
    return Math.min(1, this.controls.main) * this.accelNow * along > this.parent.def.mu / (rm * rm);
  }

  /** While landed the ground carries the ship. */
  private carryLanded(): void {
    const s = landedState(this.surf, this.landed!, this.t);
    Object.assign(this.r, s.r);
    Object.assign(this.v, s.v);
    this.q = s.q;
  }

  /**
   * A blow from outside changes her velocity by dv (system axes, m/s): ring
   * ice she has swept or struck (sim/ringhit.ts). On rails she takes up the
   * new orbit; in free flight or a burn the stepping carries it on.
   */
  kick(dv: Vec3): void {
    if (this.docked || this.landed || this.habLanded || this.crashed) return;
    this.v.x += dv.x; this.v.y += dv.y; this.v.z += dv.z;
    if (this.free || this.burn) return;
    this.setOrbitFromState();
    this.event = findEvent(this.parent, this.el, this.t, true);
  }

  /** The ship is destroyed against a structure. */
  wreck(what: string): void {
    this.crashed = true;
    this.wreckedOn = what;
    this.hull = 0;
    this.burn = null;
    this.nodes = [];
    this.armed = false;
    this.free = false;
    this.controls.main = 0;
    this.w.x = this.w.y = this.w.z = 0;
    this.version++;
  }

  /** Switch between riding an exact orbit and stepping under real forces. */
  setFree(on: boolean): void {
    if (on === this.free || this.docked || this.crashed || this.landed || this.habLanded) return;
    if (!on && this.habitat) return; // in the air inside: always stepped
    if (!on && this.ground) {
      // Over known ground a ship on a path into the body stays in free flight, where the
      // true ground is felt: on rails only the mean radius is (and Midbay is 680 m below it).
      const el = elementsFromState(this.r, this.v, this.parent.def.mu, this.t);
      if (lowestHeight(this.parent.def, el, this.parent.def.mu) < 0) return;
    }
    this.free = on;
    if (!on) {
      this.setOrbitFromState();
      this.event = findEvent(this.parent, this.el, this.t, true);
    }
  }

  /** Fix the ship to a station at its present attitude, with the ship's origin at `offset` from the station's centre. */
  dock(station: Body, offset: Vec3): void {
    this.habitat = null;
    this.docked = isVisitor(station)
      ? { station, offset: toBody(station.def, offset.x, offset.y, offset.z, this.t), q: attitudeInBody(station.def, this.q, this.t) }
      : { station, offset: { ...offset } };
    // In port the grapple is stowed (docking.ts contact latches only so; an instant docking, fleet.ts dockAt, stows it outright).
    this.grappleDeployed = 0;
    this.grappleWant = 0;
    this.free = false;
    this.w.x = this.w.y = this.w.z = 0;
    this.nodes = [];
    this.armed = false;
    this.carry();
  }

  /** Let go of the station, drifting off along `push` (system axes, m/s). */
  undock(push: Vec3): void {
    if (!this.docked) return;
    this.carry();
    // Off a spinning body she keeps its turn (the pilot's attitude hold then stops it, or matches it).
    const spin = isVisitor(this.docked.station) ? inShipAxes(this.q, spinVector(this.docked.station.def)) : null;
    this.docked = null;
    this.v.x += push.x; this.v.y += push.y; this.v.z += push.z;
    if (spin) Object.assign(this.w, spin);
    this.free = true;
    this.setOrbitFromState();
  }

  /** While docked the station carries the ship. */
  private carry(): void {
    const { station, offset, q } = this.docked!;
    stateAt(station.def.elements!, station.orbitMu, this.t, this.r, this.v);
    if (q) {
      const c = carriedBy(station.def, { r: this.r, v: this.v }, offset, q, this.t);
      Object.assign(this.r, c.r);
      Object.assign(this.v, c.v);
      this.q = c.q;
      return;
    }
    this.r.x += offset.x; this.r.y += offset.y; this.r.z += offset.z;
  }

  // ----- damage and heat -----

  /**
   * A blow struck at `at` (ship axes: the hull sphere that touched), of
   * `amount` of hull figure: onto the parts nearest it (damage.ts hitAt). The
   * hull falls by exactly `amount`. Lives and cargo lost are counted.
   */
  hitAt(at: Vec3, amount: number, blow?: { n: Vec3; energy?: number; shipAxes?: boolean }): HitReport {
    const rep = this.took(hitAt(this.parts, this.partLayout, at, amount));
    // Her mark (sim/hitmarks.ts): where it struck, its side `n` (her outward normal there; system axes unless shipAxes).
    if (blow && amount > 0) {
      const n = blow.shipAxes ? blow.n : toShipAxes(blow.n, this.q);
      const energy = blow.energy ?? amount * 0.5 * this.airMass * 36; // collision.ts: hull = E / (1/2 M WRECK^2), WRECK 6 m/s
      addMark(this.marks, blowMark(this.marksOn().hull, this.partLayout, { centre: at, n, energy, harm: rep.hull, t: this.t, rep }));
    }
    return rep;
  }

  /** Her marks with what places them: her hull spheres, her layout, her attitude. */
  marksOn(): MarkHolder {
    return { list: this.marks, hull: this.hullSpheres ?? hullFor('packet'), layout: this.partLayout, q: this.q };
  }

  /**
   * A yard's repairs (or any mending) since `before` (her parts then): the
   * marks on mended parts become patches (hitmarks.ts repairMarks).
   */
  repairMarks(before: Conditions): void {
    repairMarks(this.marks, before, this.parts, this.t);
  }

  /** A landing that cost hull (hard, or a crash): a dent where she came down (her stern, or her bow set down nose-first). */
  private landMark(end: 'stern' | 'bow', harm: number, speed: number): void {
    if (!(harm > 0)) return;
    landingMark(this.marksOn(), end, 0.5 * this.airMass * speed * speed, harm, this.t, this.marks.length);
  }

  /** A blow to one part: it loses `amount` of its condition (damage.ts hitPart). */
  hitPart(part: SubId, amount: number): HitReport {
    return this.took(hitPart(this.parts, part, amount));
  }

  private took(rep: HitReport): HitReport {
    if (rep.lost.crew) this.casualties = Math.min(this.crew, this.casualties + casualtiesFrom(this.crew, rep.lost.crew));
    if (rep.cargo > 0) this.cargoSpill = 1 - (1 - this.cargoSpill) * (1 - rep.cargo);
    return rep;
  }

  /** Her drive is out (shot away, or the heat allows none): no burn can be flown. */
  get driveOut(): boolean {
    return !(this.accel > 0);
  }

  /** The drive share asked for now (before heat): a planned burn's full thrust, or the hand throttle under way. */
  private driveAsked(): number {
    if (this.crashed || this.docked || this.dvLeft <= 0) return 0;
    if (this.burn) return 1;
    if (this.controls.main > 0 && (this.free || this.landed || this.habLanded || this.airNow)) return Math.min(1, this.controls.main);
    return 0;
  }

  /** Her heat inputs now (heat.ts heatInputs), for the HUD and the hooks. */
  heatNow() {
    const sun = this.sunNow();
    return heatInputs(this.heatClass, {
      throttle: this.driveAsked(), driveShare: driveFactor(this.parts), radiators: radiatorFactor(this.parts),
      extended: this.heat.extended, sink: this.heatSink, sunD: sun.d, sunL: sun.L, extra: this.heatExtra,
    });
  }

  /** Distance from her star and its luminosity (refreshed every ten minutes of her clock, or on a new parent). */
  private sunNow(): { d: number; L: number } {
    const s = this.sun;
    if (s.parent !== this.parent || Math.abs(this.t - s.t) > 600) {
      const x = sunlightAt(this.parent, this.r, this.t);
      s.d = x.d; s.L = x.L; s.t = this.t; s.parent = this.parent;
    }
    return s;
  }

  /**
   * Bring her heat store and her tanks' leak up to tTarget, exactly (heat.ts
   * stepHeat; a leak is exponential), with the inputs as they are now: so the
   * same at any warp. Sets the drive's heat limit for the step; overheating
   * burns out the radiators, then hurts the crew.
   */
  private stepHeatAndLeak(tTarget: number): void {
    const dt = tTarget - this.heat.t;
    if (!(dt > 0)) {
      if (dt < 0) this.heat.t = tTarget; // her clock was set back (a load): start from here
      return;
    }
    this.heat.t = tTarget;
    if (this.crashed) {
      this.heatThrottle = 1;
      return;
    }
    const inp = this.heatNow();
    const step = stepHeat(this.heat.H, inp, dt, this.parts.radiators);
    this.heat.H = step.H;
    this.heatThrottle = step.throttle;
    if (step.radiatorLoss > 0) this.parts.radiators = Math.max(0, this.parts.radiators - step.radiatorLoss);
    if (step.crewLoss > 0) this.took(hitPart(this.parts, 'crew', step.crewLoss));
    const k = leakRate(this.parts);
    if (k > 0 && this.dvSpent < this.dvCapacity) {
      const f = this.propellant * Math.exp(-k * dt);
      const lo = Math.exp(-this.dvCapacity / this.exhaustVelocity);
      const e = Math.min(1, Math.max(0, f)) * (1 - lo) + lo;
      this.dvSpent = Math.min(this.dvCapacity, Math.max(this.dvSpent, -this.exhaustVelocity * Math.log(e)));
    }
  }

  /** Set her parts (a save, or a test), and the casualties so far. */
  setParts(parts: unknown, hull?: number): void {
    this.parts = parts ? cleanParts(parts) : uniformParts(hull ?? 1);
  }

  /** Move the ship forward to time tTarget, handling SOI changes and burns on the way. */
  advance(tTarget: number): void {
    this.stepGrapple(tTarget);
    this.stepHeatAndLeak(tTarget);
    // No drive (shot away, or held to nothing by heat): a burn in progress stops, and planned ones wait.
    if (this.burn && this.driveOut && !this.landed?.clamped) {
      this.burn = null;
      this.armed = false;
    }
    if (this.landed?.clamped && !this.crashed) {
      this.advanceClamped(tTarget);
      return;
    }
    if (this.docked) {
      this.t = Math.max(this.t, tTarget);
      this.carry();
      this.el = elementsFromState(this.r, this.v, this.parent.def.mu, this.t);
      return;
    }
    if (this.habLanded) {
      // On the habitat's floor: its turning carries her, until the drive lifts her off it.
      if (this.crashed || !this.habLiftsOff()) {
        this.t = Math.max(this.t, tTarget);
        this.carryHab();
        this.el = elementsFromState(this.r, this.v, this.parent.def.mu, this.t);
        return;
      }
      this.habLiftOff();
    }
    if (this.landed) {
      // Opening the throttle past her weight is lifting off: free flight takes over for the rest of the step.
      if (!this.liftsOff() || this.crashed) {
        this.t = Math.max(this.t, tTarget);
        this.carryLanded();
        this.el = elementsFromState(this.r, this.v, this.parent.def.mu, this.t);
        return;
      }
      this.liftOffNow();
    }
    // In a habitat's air she turns step by step with the flight (her push follows her nose round it).
    if (tTarget > this.t && !(this.free && this.habitat)) this.turn(tTarget - this.t);
    for (let guard = 0; this.t < tTarget && !this.crashed && guard < 20000; guard++) {
      if (this.landed) {
        // Touched down during this step: the ground has her for the rest of it.
        this.t = tTarget;
        this.carryLanded();
        break;
      }
      if (this.habLanded) {
        this.t = tTarget;
        this.carryHab();
        break;
      }
      if (this.free && this.habitat) {
        this.habDrift(tTarget - this.t);
        continue;
      }
      if (this.inAirNow()) {
        this.airAdvance(tTarget - this.t);
        continue;
      }
      if (this.airNow) this.leaveAir();
      if (this.burn) {
        this.thrust(tTarget - this.t);
        continue;
      }
      if (this.free) {
        this.drift(tTarget - this.t);
        continue;
      }
      const tBurn = this.armed && this.node ? Math.max(this.burnStart(), this.t) : Infinity;
      const tNext = Math.min(tTarget, this.event.t, tBurn);
      this.t = tNext;
      stateAt(this.el, this.parent.def.mu, tNext, this.r, this.v);
      if (tNext === tBurn) this.startBurn();
      else if (tNext === this.event.t) this.transition();
    }
    // Under thrust the orbit changes continuously; keep the instantaneous one for readouts.
    if (this.burn || this.free || this.landed || this.habLanded || this.airNow) this.el = elementsFromState(this.r, this.v, this.parent.def.mu, this.t);
    if (this.burn && !this.airNow) this.setOrbitFromState();
  }

  // ----- in air -----

  /** Her mass in air, kg: dry, load and the propellant aboard. */
  get airMass(): number {
    return this.dryKg + this.loadKg + this.propKg * this.propellant + (this.dual?.idleKg ?? 0);
  }

  /** Is she in her parent's air now (below its air top, flying)? */
  inAirNow(): boolean {
    if (this.docked || this.landed || this.habitat || this.habLanded || this.crashed) return false;
    const top = airTopRadius(this.parent.def);
    return top > 0 && Math.hypot(this.r.x, this.r.y, this.r.z) < top + 1;
  }

  /** Each face's skin: a fitted shield's on its face (an ablator burnt through is bare hull again), the class's own, or bare hull. */
  skinOf(face: Face): Material {
    if (this.shield && this.shield.face === face) return this.shield.material === 'ablator' && !(this.skin.abl > 0) ? 'hull' : this.shield.material;
    return this.aero.built?.[face] ?? 'hull';
  }

  /** The figures a step through her parent's air needs, now. */
  airCtx(): AirCtx {
    const b = this.parent;
    const skin = {} as Record<Face, Material>;
    for (const f of FACES) skin[f] = this.skinOf(f);
    return { mu: b.def.mu, R: b.def.radius, oblate: isOblate(b.def) ? b.def : undefined, air: airOf(b.def)!, w: bodyFrame(b, this.t).w, shape: this.aero, mass: this.airMass, skin };
  }

  /** Fit (or take off, null) a heat shield; an ablator comes new. */
  fitShield(s: HeatShield | null): void {
    this.shield = s;
    this.skin.abl = s?.material === 'ablator' ? s.areal ?? 0 : this.builtAbl;
  }

  /** A yard re-lines her built-in ablative shield (a full repair): back to new. A fitted ablator is its own. */
  renewBuiltShield(): void {
    if (this.shield?.material === 'ablator') return;
    this.skin.abl = Math.max(this.skin.abl, this.builtAbl);
  }

  /** Set (or clear) the trim she holds in air. */
  setTrim(trim: AirTrim | null): void {
    this.airTrim = trim ? { ...trim } : null;
    this.version++;
  }

  /** Out of the air again (or never in it): the HUD's figures go; on rails if she is not being hand-flown. */
  private leaveAir(): void {
    this.airNow = null;
    this.crushNow = null;
    if (!this.free && !this.burn && !this.crashed && !this.landed && !this.docked) {
      this.setOrbitFromState();
      this.event = findEvent(this.parent, this.el, this.t, true);
    }
  }

  /** Her attitude for a step in air, and her push. Sets q to it where the air (or a trim, or a burn) decides it. */
  private airControls(ctx: AirCtx): { att: Attitude; push: Push; main: number; rcs: number; swung: boolean } {
    const up = vec3(this.r.x, this.r.y, this.r.z);
    if (this.burn) {
      // A planned burn: her nose along it.
      const d = this.burn.dir;
      let zx = up.x - d.x * (up.x * d.x + up.y * d.y + up.z * d.z), zy = up.y - d.y * (up.x * d.x + up.y * d.y + up.z * d.z), zz = up.z - d.z * (up.x * d.x + up.y * d.y + up.z * d.z);
      const zm = Math.hypot(zx, zy, zz);
      if (zm > 1e-9) { zx /= zm; zy /= zm; zz /= zm; } else { const a = qrotate(this.q, vec3(0, 0, 1), vec3()); zx = a.x; zy = a.y; zz = a.z; }
      this.q = quatOf(d, vec3(zx, zy, zz));
      this.w.x = this.w.y = this.w.z = 0;
      const a = Math.min(this.accelNow, this.dvLeft > 0 ? this.accelNow : 0);
      return { att: { trim: null, q: this.q }, push: { a: vec3(d.x * a, d.y * a, d.z * a), drive: a / this.accelNow }, main: a, rcs: 0, swung: false };
    }
    let trim = this.airTrim, swung = false;
    // The drive lit (by hand or the landing autopilot): its gimbal holds her where she is pointed.
    const powered = this.free && this.controls.main > 0;
    if (!trim && !powered) {
      // Above what the thrusters can hold, she swings tail-first.
      const h = airHeight(ctx, this.r, Math.hypot(this.r.x, this.r.y, this.r.z));
      const w = ctx.w, r = this.r;
      const vx = this.v.x - (w.y * r.z - w.z * r.y), vy = this.v.y - (w.z * r.x - w.x * r.z), vz = this.v.z - (w.x * r.y - w.y * r.x);
      const q = 0.5 * airDensity(ctx, h) * (vx * vx + vy * vy + vz * vz);
      if (q > AIR_RULES.holdQ) { trim = TAIL_FIRST; swung = true; }
    }
    if (trim) {
      const s = sampleAt(ctx, { trim, q: this.q }, NO_PUSH, this.r, this.v, airTmp);
      this.q = quatOf(s.nose, s.z);
      this.w.x = this.w.y = this.w.z = 0;
    }
    let push = NO_PUSH, main = 0, rcs = 0;
    if (this.free) {
      const p = this.pushNow();
      main = p.main; rcs = p.rcs;
      if (p.a > 0) push = { a: vec3(pushDir.x * p.a, pushDir.y * p.a, pushDir.z * p.a), drive: p.main / this.accelNow };
    }
    return { att: { trim, q: this.q }, push, main, rcs, swung };
  }

  /**
   * One step in air (airflight.ts): gravity, drag, lift and her own push
   * (a planned burn, or the hand controls in free flight), on the fixed
   * step grid; then her skin, the hull it costs, what the air tears off,
   * and the ground, the burn's end, or the way back out to her rails.
   */
  private airAdvance(dtMax: number): void {
    if (!this.airNow) {
      // Into the air: her skin has been cooling since she was last in it.
      coolTo(this.skin, this.t);
      this.skin.t = this.t;
      for (const f of FACES) this.skin.Q[f] = 0;
      this.airPeak = { q: 0, heat: 0, g: 0 };
    }
    // An armed burn falling due in the air is lit when its time comes.
    if (!this.burn && this.armed && this.node && this.burnStart() <= this.t) this.startBurn();
    const ctx = this.airCtx();
    const c = this.airControls(ctx);
    const s0 = sampleAt(ctx, c.att, c.push, this.r, this.v, airS0);
    let tMax = this.t + dtMax;
    if (this.burn) tMax = Math.min(tMax, this.t + Math.max(1e-6, Math.min(this.burn.remaining, this.dvLeft) / this.accelNow));
    else if (this.armed && this.node) tMax = Math.min(tMax, Math.max(this.t + 1e-6, this.burnStart()));
    const ground = this.ground;
    const rm = Math.hypot(this.r.x, this.r.y, this.r.z);
    // A giant: no ground but a floating station's decks (sim/aerostat.ts deckGround: nothing off them).
    const clearance = rm - this.parent.def.radius > groundCeiling(this.surf, GROUND_CEILING) || (ctx.air.bottomless && !ground) ? null : ground ? this.groundClearance(ground) : heightOver(this.parent.def, this.r);
    const t0 = this.t;
    const dt = airGridStep(ctx, c.att, c.push, this.r, this.v, this.t, tMax, s0, { clearance, powered: this.free && (c.main > 0 || c.rcs > 0) });
    this.t = t0 + dt;
    if (this.burn) {
      const dv = c.main * dt;
      this.burn.remaining -= dv;
      this.dvSpent += dv;
    } else this.spendPush(c.main, c.rcs, dt);
    const s1 = sampleAt(ctx, c.att, c.push, this.r, this.v, airS1);
    if (c.att.trim) this.q = quatOf(s1.nose, s1.z);
    const d = skinStepAll(ctx, this.skin, s0, s1, dt);
    // Her faces over their limits leave heat marks (sim/hitmarks.ts), each its share of what the hull lost.
    if (d.heat > 0) {
      const lost = Math.min(this.hull, d.heat + d.load) * (d.heat / (d.heat + d.load));
      for (const f of FACES) { const x = d.perFace[f]; if (x) heatMarks(this.marksOn(), f, (lost * x) / d.heat, this.skin.T[f], this.t); }
    }
    this.hull = Math.max(0, this.hull - d.heat - d.load);
    const hot = Math.max(s1.heat.tail, s1.heat.nose, s1.heat.belly, s1.heat.side);
    this.airPeak.q = Math.max(this.airPeak.q, s1.q);
    this.airPeak.heat = Math.max(this.airPeak.heat, hot);
    this.airPeak.g = Math.max(this.airPeak.g, Math.hypot(s1.gAxial, s1.gLateral));
    this.airNow = Object.assign(copySample(s1, this.airNow ?? undefined), { hottest: d.hottest, near: d.nearLimit, swung: c.swung });
    this.airTears(s1, c.push.drive);
    if ((d.broken || this.hull <= 0) && !this.crashed) {
      if (AIR_RULES.wreck) {
        this.wreck(`${d.broken ? 'broke up' : 'burnt up'} in the air of ${this.parent.def.name}`);
        return;
      }
      this.hull = Math.max(this.hull, 0.01);
    }
    if (this.burn && (this.burn.remaining <= 1e-9 || this.dvLeft <= 1e-9)) {
      const dry = this.dvLeft <= 1e-9;
      this.burn = null;
      if (dry) this.nodes = [];
      else this.nodes.shift();
      this.armed = this.armed && this.nodes.length > 0;
      this.version++;
    }
    if (ground) {
      this.checkGround(ground);
      if (this.crashed || this.landed) { this.airNow = null; return; }
    }
    if (ctx.air.bottomless) {
      // A giant: no surface, only the crush (sim/giant.ts).
      const cr = crushOf(ctx.air, s1.h, this.crushBar);
      this.crushNow = cr;
      if (cr.crushed || (this.hull -= crushDamage(cr, dt)) <= 0) {
        this.hull = 0;
        this.wreck(crushText(cr, this.parent.def.name));
        this.airNow = null;
        return;
      }
    } else if (!ground && belowSurface(this.parent.def, this.r)) {
      this.burn = null;
      this.nodes = [];
      this.armed = false;
      this.crashed = true;
      this.free = false;
      this.airNow = null;
      this.version++;
      return;
    }
    if (!this.inAirNow() && s1.vUp > 0) this.leaveAir();
  }

  /**
   * Flying by hand with her legs down in air pressing on her toward what
   * tears them off (AIR_RULES.tearQ, from AIR_RULES.gearWarn of it): the HUD
   * says so (the autopilots raise them on the climb, entry.ts ASCENT_AIR).
   */
  get gearAtRisk(): boolean {
    const a = this.airNow;
    return !!a && !this.landed && this.gear && !!this.legs && !this.legsLost && a.q > AIR_RULES.gearWarn * AIR_RULES.tearQ;
  }

  /** What the air tears off her: deployed legs and the keel's mining gear above AIR_RULES.tearQ (unless the drive's plume shelters her tail end), the grapple when her nose leads. */
  private airTears(s: AirSample, drive: number): void {
    const over = s.q > AIR_RULES.tearQ;
    if (!over) return;
    const sheltered = drive >= AIR_RULES.retroThrottle && s.wind.tail > 0.9;
    if (this.gear && this.legs && !this.legsLost && !sheltered) {
      // Torn off at their roots: some hull goes with them (a yard's full repair fits new ones).
      this.legsLost = true;
      this.gear = false;
      this.landMark('stern', Math.min(this.hull, 0.05), 0); // (a scuff at her stern where they were torn away)
      this.hull = Math.max(0, this.hull - 0.05);
      this.airLosses.push({ what: 'legs', t: this.t });
    }
    if (this.keelGear && !sheltered) {
      this.keelGear = false;
      this.airLosses.push({ what: 'gear', t: this.t });
    }
    if (this.grapple && this.grappleDeployed > 0 && s.wind.nose > 0.5) { // (stowed along her shoulders it rides out the air)
      this.grapple = null;
      this.airLosses.push({ what: 'grapple', t: this.t });
    }
  }

  private startBurn(): void {
    const dir = this.burnDirection(vec3());
    if (!dir) {
      this.nodes.shift();
      this.armed = this.armed && this.nodes.length > 0;
      return;
    }
    if (this.clampedTo) {
      // Clamped: a pulsed push towards the node's fixed direction, fired only in its window (grapple.ts pushGate).
      const node = this.node!;
      const window = pushWindow(node.window);
      const why = this.pushRefusal() ?? (() => {
        const g = pushGate(this.parent, this.landed!, this.t, dir, window);
        return g.ok ? null : g.reason;
      })();
      if (why) {
        this.pushNote = { t: this.t, reason: why };
        this.nodes = [];
        this.armed = false;
        this.version++;
        return;
      }
      this.burn = { dir, remaining: nodeMagnitude(node), window };
      return;
    }
    const steer = steerOf(this.node!, dir);
    this.burn = steer ? { dir, remaining: nodeMagnitude(this.node!), steer } : { dir, remaining: nodeMagnitude(this.node!) };
  }

  // ----- clamped to a rock (src/sim/grapple.ts) -----

  /** Clamped nose-first to a rock by her grapple: the rock (her parent), else null. */
  get clampedTo(): Body | null {
    return this.landed?.clamped ? this.parent : null;
  }

  /** The pair's state (the rock's centre) round the rock's parent at her time. */
  private pairNow(): FlightState {
    if (this.pair) return this.pair;
    const rock = this.parent;
    const s: FlightState = { parent: rock.parent!, r: vec3(), v: vec3(), t: this.t };
    stateAt(rock.def.elements!, rock.orbitMu, this.t, s.r, s.v);
    return s;
  }

  /**
   * The orbit she follows: her own round her parent; while clamped, the
   * pair's (the rock's) round the rock's parent, which is what nodes,
   * burns and the drawn paths are planned on.
   */
  flightOrbit(): { parent: Body; el: Elements } {
    const rock = this.clampedTo;
    if (!rock?.parent || !rock.def.elements) return { parent: this.parent, el: this.el };
    const s = this.pairNow();
    return { parent: rock.parent, el: elementsFromState(s.r, s.v, rock.parent.def.mu, s.t) };
  }

  /** While clamped: the push rule's figures now (grapple.ts pushRule). */
  pushReport(): PushReport | null {
    const rock = this.clampedTo;
    return rock ? pushRule(rock, this.landed!, this.t) : null;
  }

  /** Why the drive may not push the rock now; null if it may. */
  pushRefusal(): string | null {
    const rock = this.clampedTo;
    if (!rock) return 'not clamped to a rock';
    if (!rock.parent || !rock.def.elements) return `${rock.def.name} has no orbit to change`;
    const M = rockMass(rock);
    if (!(Math.abs(this.clampMass - M) <= 1e-6 * M)) return `the pair's mass is not set for ${rock.def.name}`;
    if (this.dvLeft <= 0) return 'tanks empty';
    const rep = this.pushReport()!;
    return rep.ok ? null : rep.reason;
  }

  /**
   * A push direction, unit, system axes, at time t (default now): a name
   * resolved on the pair's orbit round the rock's parent (as it would coast
   * to t), or a fixed vector. 'auto': along the spin axis at a pole, else
   * prograde. Null when not clamped.
   */
  pushTarget(dir: PushDirName | 'auto' | Vec3, t = this.t): Vec3 | null {
    const rep = this.pushReport();
    if (!rep) return null;
    if (typeof dir !== 'string') {
      const m = Math.hypot(dir.x, dir.y, dir.z);
      return m > 0 ? vec3(dir.x / m, dir.y / m, dir.z / m) : null;
    }
    const name = dir === 'auto' ? (rep.polar ? 'axis' : 'prograde') : dir;
    if (!this.clampedTo?.parent || !this.clampedTo.def.elements) return name === 'axis' ? { ...rep.axis } : null;
    let r: Vec3, v: Vec3;
    if (t === this.t) ({ r, v } = this.pairNow());
    else {
      const o = this.flightOrbit();
      r = vec3(); v = vec3();
      stateAt(o.el, o.parent.def.mu, t, r, v);
    }
    return pushDirection(name, r, v, rep.axis);
  }

  /** How a planned push goes from where she is clamped (grapple.ts pushGate): its direction is its own, or its aim's. */
  pushPlan(node: ManeuverNode): PushGate | null {
    if (!this.clampedTo || !node.push) return null;
    const m = node.inertial ? nodeMagnitude(node) : 0;
    const d = m > 0 ? vec3(node.inertial!.x / m, node.inertial!.y / m, node.inertial!.z / m) : node.aim ? this.pushTarget(node.aim, node.t) : null;
    return d ? pushGate(this.parent, this.landed!, this.t, d, pushWindow(node.window)) : null;
  }

  /** What a planned push costs, flown in whole windows (grapple.ts pushBudget); null if it cannot be flown. */
  pushCost(node: ManeuverNode): PushBudget | null {
    const g = this.pushPlan(node);
    if (!g?.ok || !node.inertial) return null;
    const m = nodeMagnitude(node);
    const d = m > 0 ? vec3(node.inertial.x / m, node.inertial.y / m, node.inertial.z / m) : this.pushTarget(node.aim ?? 'auto', node.t);
    return d ? pushBudget(this.parent, this.landed!, this.t, d, pushWindow(node.window), m, this.accel) : null;
  }

  /** How the hand throttle's push goes now (its aim, pushAim); null when not clamped. */
  handPush(): (PushGate & { dir: Vec3 }) | null {
    const d = this.clampedTo ? this.pushTarget(this.pushAim.dir) : null;
    return d ? { ...pushGate(this.parent, this.landed!, this.t, d, pushWindow(this.pushAim.window)), dir: d } : null;
  }

  /**
   * Clamped: she rides the rock. A planned push or the hand throttle drives
   * the pair: the rock leaves its rails, its state round its parent is
   * integrated under gravity and the gated push (her real nose, turning with
   * the rock, fired only in the window), and its orbit is written back
   * (grapple.ts moveRock) at the end of the step and when the push stops.
   * She stays clamped throughout.
   */
  private advanceClamped(tTarget: number): void {
    this.pushFiring = false;
    for (let guard = 0; this.t < tTarget && !this.crashed && guard < 20000; guard++) {
      const hand = Math.min(1, Math.max(0, this.controls.main));
      if (this.burn || hand > 0) {
        let why = this.pushRefusal();
        let handDir: Vec3 | null = null;
        if (!why && !this.burn) {
          const g = this.handPush();
          if (g && !g.ok) why = g.reason;
          handDir = g?.dir ?? null;
        }
        if (why) {
          this.pushNote = { t: this.t, reason: why };
          this.burn = null;
          this.nodes = [];
          this.armed = false;
          this.controls.main = 0;
          this.version++;
          continue;
        }
        if (this.burn) this.pushStep(tTarget - this.t, 1, this.burn.dir, this.burn.window ?? PUSH_WINDOW.def);
        else this.pushStep(tTarget - this.t, hand, handDir!, pushWindow(this.pushAim.window));
        continue;
      }
      const tBurn = this.armed && this.node ? Math.max(this.burnStart(), this.t) : Infinity;
      // Coasting, the pair rides the rock's rails until they cross a sphere of influence: there it changes parent.
      const soi = this.pairSoi();
      const now = this.parent.parent && this.parent.def.elements ? this.pairNow() : null;
      const into = now ? pairDown(now.parent.def, now.r) : null;
      if (now && into) {
        // Already into its world (an old save, a state set by hand): lost at once.
        this.losePair(now, into);
        break;
      }
      if (soi?.lost && soi.t <= Math.min(tBurn, tTarget)) {
        this.t = Math.max(this.t, soi.t);
        this.losePair(this.pairNow(), soi.lost);
        break;
      }
      if (soi && soi.t <= Math.min(tBurn, tTarget)) {
        this.t = Math.max(this.t, soi.t);
        const s = this.pairNow();
        this.pair = s;
        if (soi.to === this.parent.parent!.parent) exitFrame(s.parent, s.r, s.v, s.t), (s.parent = soi.to!);
        else enterFrame(soi.to!, s.r, s.v, s.t), (s.parent = soi.to!);
        this.rehomePair();
        this.pair = null;
        continue;
      }
      if (tBurn <= tTarget) {
        this.t = tBurn;
        this.startBurn();
      } else this.t = tTarget;
    }
    if (this.crashed && !this.landed) return; // (lost against its world: losePair has set her down as a wreck)
    this.flushPair();
    if (!this.burn && !(this.controls.main > 0)) this.pair = null;
    this.carryLanded();
    this.el = elementsFromState(this.r, this.v, this.parent.def.mu, this.t);
  }

  /**
   * One step of pushing the pair towards d, no longer than dtMax, at `level`
   * of the push, the drive firing only while her nose is within `window` of
   * d (grapple.ts gatedThrust: the step's impulse in closed form, so the
   * result does not hang on the step). A planned push ends exactly when the
   * Δv along d is delivered; propellant is spent only while firing, with the
   * thrusters' share for holding the torque.
   */
  private pushStep(dtMax: number, level: number, d: Vec3, window: number): void {
    // (For a planned push, d and window are the burn's; shapePush may trim its last window.)
    const rock = this.parent, L = this.landed!;
    const s = (this.pair ??= this.pairNow());
    const a = this.accel * level;
    const spin = Math.abs(spinRate(rock, this.t));
    let dt = Math.min(thrustDt(rock.parent!.def.mu, Math.hypot(s.r.x, s.r.y, s.r.z)), dtMax, spin > 0 ? 0.01 * (2 * Math.PI / spin) : Infinity);
    const burn = this.burn, mean = vec3();
    if (burn) {
      // A planned push waits for the start of a whole window (shapePush), coasting under gravity alone.
      const wait = shapePush(rock, L, this.t, burn, a);
      if (wait > this.t) {
        dt = Math.min(dt, wait - this.t);
        thrustStep(rock.orbitMu, s.r, s.v, mean, 0, dt);
        s.t += dt;
        this.t = s.t;
        if (rehome(s, rock)) this.rehomePair();
        this.pushFiring = false;
        const down = pairDown(s.parent.def, s.r);
        if (down) this.losePair(s, down);
        return;
      }
      window = burn.window!;
    }
    const k = 1 + pushRule(rock, L, this.t + dt / 2).overhead;
    const step = (h: number) => {
      const on = gatedThrust(rock, L, this.t, h, d, window, mean);
      return { on, along: a * h * (mean.x * d.x + mean.y * d.y + mean.z * d.z), spent: a * h * on * k };
    };
    const over = (f: { along: number; spent: number }) => (burn !== null && f.along > burn.remaining) || f.spent > this.dvLeft;
    let f = step(dt);
    if (over(f)) {
      // The push ends (or the tanks run dry) within this step: find where.
      let lo = 0, hi = dt;
      for (let i = 0; i < 60; i++) {
        const mid = 0.5 * (lo + hi);
        if (over(step(mid))) hi = mid;
        else lo = mid;
      }
      dt = hi;
      f = step(dt);
    }
    thrustStep(rock.orbitMu, s.r, s.v, mean, a, dt);
    s.t += dt;
    this.t = s.t;
    if (rehome(s, rock)) this.rehomePair(); // pushed across a sphere of influence: the rock goes round its new parent
    this.pushFiring = f.on > 0;
    this.dvSpent += f.spent;
    const down = pairDown(s.parent.def, s.r);
    if (down) {
      // Pushed into its world (the surface, or the air top: see losePair).
      this.losePair(s, down);
      return;
    }
    if (burn) burn.remaining -= f.along;
    const dry = this.dvLeft <= 1e-9;
    if (burn && (burn.remaining <= 1e-9 || dry)) {
      this.burn = null;
      this.pushEnded = this.t;
      if (dry) this.nodes = [];
      else this.nodes.shift();
      this.armed = this.armed && this.nodes.length > 0;
      this.flushPair();
      this.pair = null;
      this.version++;
    }
    if (dry) {
      this.controls.main = 0;
      this.flushPair();
      this.pair = null;
    }
  }

  /**
   * The next sphere-of-influence crossing on the rock's rails while she rides
   * it (found once per orbit): into a planet's or moon's sphere, or out of its
   * parent's. Null if none comes before it has gone once round.
   */
  private pairSoi(): { t: number; to: Body | null; lost: 'impact' | 'air' | null } | null {
    const rock = this.parent, home = rock.parent, el = rock.def.elements;
    if (!home || !el) return null;
    const c = this.pairEvent;
    if (!c || c.el !== el || c.parent !== home || this.t >= c.until) {
      // (With the air top as an event: a clamped pair has no flight through air, so reaching it is the end, as the surface is.)
      const ev = findEvent(home, el, this.t, true, rock);
      const cross = (ev.kind === 'enter' || ev.kind === 'exit') && ev.body;
      const lost = ev.kind === 'impact' || ev.kind === 'air' ? ev.kind : null;
      this.pairEvent = { el, parent: home, t: cross || lost ? ev.t : Infinity, to: cross ? ev.body : null, lost, until: ev.t };
    }
    const e = this.pairEvent!;
    return e.to || e.lost ? { t: e.t, to: e.to, lost: e.lost } : null;
  }

  /**
   * The pair has met its world (the surface, or the air top: a ship and rock
   * clamped together have no flight through air) at s: both are lost. The
   * rock is left on the rails it struck on; she is a wreck where it struck,
   * no longer clamped (her parent the world). Exactly as a free ship on
   * rails meets the surface (transition 'impact'), at any frame size.
   */
  private losePair(s: FlightState, how: 'impact' | 'air'): void {
    const rock = this.parent, home = s.parent;
    this.pair = s;
    this.flushPair();
    this.pair = null;
    this.t = s.t;
    this.carryLanded(); // her place against the rock
    this.r.x += s.r.x; this.r.y += s.r.y; this.r.z += s.r.z;
    this.v.x += s.v.x; this.v.y += s.v.y; this.v.z += s.v.z;
    this.landed = null;
    this.parent = home;
    this.el = elementsFromState(this.r, this.v, home.def.mu, this.t);
    this.pairEvent = null;
    this.pairLost = { rock: rock.def.id, body: home.def.id, how, t: this.t };
    this.wreck(how === 'air'
      ? `broke up in the air of ${home.def.name}, clamped to ${rock.def.name} (a clamped pair cannot fly in air)`
      : `broke up striking ${home.def.name}, clamped to ${rock.def.name}`);
    this.event = { t: Infinity, kind: 'orbit', body: null };
  }

  /**
   * The pair's state (this.pair) has crossed into another body's sphere of
   * influence (its parent already changed): the rock goes round that body
   * from here (grapple.ts rehomeRock). She rides it as before.
   */
  private rehomePair(): void {
    const s = this.pair!, rock = this.parent;
    rehomeRock(rock, s.parent, elementsFromState(s.r, s.v, s.parent.def.mu + rock.def.mu, s.t));
    this.pairEvent = null;
    this.rockVersion++;
    this.version++;
  }

  /** Write the pushed pair's state back as the rock's orbit (it rides those rails again from here). */
  private flushPair(): void {
    const s = this.pair, rock = this.parent;
    if (!s) return;
    moveRock(rock, elementsFromState(s.r, s.v, rock.orbitMu, s.t));
    this.rockVersion++;
  }

  /** Let go of the rock: the screws are backed out and she drifts off it at `back` m/s along her axis. */
  release(back = 0.25): void {
    if (!this.clampedTo || this.crashed) return;
    this.flushPair();
    this.pair = null;
    this.burn = null;
    this.nodes = [];
    this.armed = false;
    this.controls.main = 0;
    this.liftOffNow(back);
  }

  private thrust(dtMax: number): void {
    const burn = this.burn!;
    // `this` has the shape of a FlightState, so the shared integrator moves the ship directly.
    const dv = thrustAdvance(this, burn.dir, this.accelNow, Math.min(burn.remaining, this.dvLeft), dtMax, burn.steer);
    burn.remaining -= dv;
    this.dvSpent += dv;
    const ground = this.ground;
    if (ground) {
      // A planned burn low over known ground meets the true ground, not the mean radius.
      this.checkGround(ground);
      if (this.crashed || this.landed) return;
    } else if (belowSurface(this.parent.def, this.r)) {
      this.burn = null;
      this.nodes = [];
      this.armed = false;
      this.crashed = true;
      this.version++;
      return;
    }

    const dry = this.dvLeft <= 1e-9;
    if (burn.remaining <= 1e-9 || dry) {
      this.burn = null;
      if (dry) this.nodes = []; // tanks empty: the rest of the plan cannot be flown
      else this.nodes.shift();
      this.armed = this.armed && this.nodes.length > 0;
      this.setOrbitFromState();
      this.event = findEvent(this.parent, this.el, this.t, true);
    }
  }

  /**
   * A copy of her to fly ahead on (a climb flown in advance, surfacepilot.ts):
   * her build and her hooks shared, her state her own, so nothing done to the
   * copy touches her. Bodies are shared too (the copy only reads them).
   */
  twin(): Ship {
    const c = Object.create(Ship.prototype) as Ship;
    Object.assign(c, this);
    // Everything flying changes in place gets its own object before the state is copied over.
    const m = c as unknown as Record<string, unknown>;
    if (this.dual) m.dual = { ...this.dual };
    m.r = vec3();
    m.v = vec3();
    m.w = vec3();
    m.controls = { thrust: vec3(), torque: vec3(), fine: false, hold: true, main: 0 };
    m.parts = { ...this.parts };
    m.sun = { ...this.sun };
    m.airPeak = { ...this.airPeak };
    m.airLosses = [];
    m.airNow = null;
    m.pairEvent = null;
    const known = new Map<string, Body>([[this.parent.def.id, this.parent]]);
    if (this.docked) known.set(this.docked.station.def.id, this.docked.station);
    if (this.habitat) known.set(this.habitat.def.id, this.habitat);
    c.restore(this.snapshot(), (id) => {
      const b = known.get(id);
      if (!b) throw new Error(`twin: no body ${id}`);
      return b;
    });
    // restore leaves these as a load would; the copy goes on as she is.
    c.heat = { ...this.heat };
    c.heatThrottle = this.heatThrottle;
    c.skin = { T: { ...this.skin.T }, Q: { ...this.skin.Q }, abl: this.skin.abl, t: this.skin.t };
    c.ablPending = this.ablPending;
    Object.assign(c.controls, { fine: this.controls.fine, hold: this.controls.hold, main: this.controls.main });
    c.version = 0;
    return c;
  }

  /** The ship's state as plain JSON-safe data, bodies named by id. */
  snapshot(): ShipSnapshot {
    const c = (p: Vec3): Vec3 => ({ x: p.x, y: p.y, z: p.z });
    return {
      parent: this.parent.def.id, el: { ...this.el }, t: this.t, r: c(this.r), v: c(this.v),
      q: [...this.q] as Quat, w: c(this.w),
      dvSpent: this.dvSpent, hull: this.hull, crashed: this.crashed, wreckedOn: this.wreckedOn,
      free: this.free,
      docked: this.docked ? { station: this.docked.station.def.id, offset: c(this.docked.offset), ...(this.docked.q ? { q: [...this.docked.q] as Quat } : {}) } : null,
      nodes: this.nodes.map((n) => ({ ...n, ...(n.inertial ? { inertial: c(n.inertial) } : {}) })),
      armed: this.armed,
      burn: this.burn ? { ...this.burn, dir: c(this.burn.dir) } : null,
      hold: this.controls.hold, fine: this.controls.fine,
      landed: this.landed ? { ...this.landed, q: [...this.landed.q] as Quat } : null,
      gear: this.gear,
      habitat: this.habitat?.def.id ?? null,
      habLanded: this.habLanded ? { pos: c(this.habLanded.pos), q: [...this.habLanded.q] as Quat } : null,
      air: {
        skin: { T: { ...this.skin.T }, Q: { ...this.skin.Q }, abl: this.skin.abl, t: this.skin.t },
        trim: this.airTrim ? { ...this.airTrim } : null, shield: this.shield?.id ?? null, legsLost: this.legsLost, ablKept: true,
      },
      damage: { parts: { ...this.parts }, casualties: this.casualties, ...(this.marks.length ? { marks: packMarks(this.marks) } : {}) },
      heat: { ...this.heat },
      ...(this.dual ? { dual: { mode: this.dual.mode, idleKg: this.dual.idleKg } } : {}),
      ...(this.grappleDeployed > 0 || this.grappleWant ? { grapple: { out: this.grappleDeployed, want: this.grappleWant } } : {}),
    };
  }

  /**
   * Put the ship back as a snapshot has it. `body` turns an id into the body;
   * it should throw for one it does not know. The hand controls are left at rest.
   */
  restore(s: ShipSnapshot, body: (id: string) => Body): void {
    const parent = body(s.parent);
    const station = s.docked ? body(s.docked.station) : null;
    this.parent = parent;
    this.el = { ...s.el };
    this.t = s.t;
    Object.assign(this.r, s.r);
    Object.assign(this.v, s.v);
    this.q = [s.q[0], s.q[1], s.q[2], s.q[3]];
    Object.assign(this.w, s.w);
    this.dvSpent = s.dvSpent;
    // Her parts (save version 7); an older save's hull figure spread evenly over them (sound if it was sound).
    this.setParts(s.damage?.parts, s.hull);
    this.casualties = Math.max(0, s.damage?.casualties ?? 0);
    // Her marks (version 15; older saves: none).
    this.marks = unpackMarks(s.damage?.marks);
    this.cargoSpill = 0;
    // Her heat store (version 7); older saves: cold, radiators out.
    this.heat = s.heat && Number.isFinite(s.heat.H) ? { H: Math.max(0, s.heat.H), extended: s.heat.extended !== false, t: Number.isFinite(s.heat.t) ? s.heat.t : s.t } : coldHeat(s.t);
    this.heatThrottle = 1;
    this.sun.t = -Infinity;
    this.crashed = s.crashed;
    this.wreckedOn = s.wreckedOn;
    this.free = s.free;
    this.docked = station ? { station, offset: { ...s.docked!.offset }, ...(s.docked!.q ? { q: [...s.docked!.q] as Quat } : {}) } : null;
    if (this.docked) this.carry();
    this.nodes = s.nodes.map((n) => ({ ...n, ...(n.inertial ? { inertial: { ...n.inertial } } : {}) }));
    this.armed = s.armed;
    // A push in progress goes on from the rock's saved orbit (the pair's state is taken from it afresh).
    this.pair = null;
    this.burn = s.burn ? { ...s.burn, dir: { ...s.burn.dir } } : null;
    const k = this.controls;
    k.thrust.x = k.thrust.y = k.thrust.z = k.torque.x = k.torque.y = k.torque.z = 0;
    k.main = 0;
    k.hold = s.hold;
    k.fine = s.fine;
    this.landed = s.landed ? { ...s.landed, q: [s.landed.q[0], s.landed.q[1], s.landed.q[2], s.landed.q[3]] } : null;
    this.gear = s.gear ?? false;
    this.touchdown = null;
    if (this.landed) this.carryLanded();
    const gr = s.grapple, out = gr && Number.isFinite(gr.out) ? Math.max(0, Math.min(1, gr.out)) : 0;
    this.grappleDeployed = this.landed?.clamped ? 1 : out;
    this.grappleWant = this.landed?.clamped || gr?.want === 1 ? 1 : 0;
    this.habitat = s.habitat ? body(s.habitat) : null;
    this.habLanded = this.habitat && s.habLanded ? { pos: { ...s.habLanded.pos }, q: [s.habLanded.q[0], s.habLanded.q[1], s.habLanded.q[2], s.habLanded.q[3]] } : null;
    if (this.habLanded) this.carryHab();
    this.pair = null;
    const a = s.air;
    this.skin = a ? { T: { ...a.skin.T }, Q: { ...a.skin.Q }, abl: a.skin.abl, t: a.skin.t } : coldSkin(s.t);
    this.airTrim = a?.trim ? { ...a.trim } : null;
    this.shield = a?.shield ? shieldById(a.shield) : null;
    this.legsLost = a?.legsLost ?? false;
    this.ablPending = !a?.ablKept;
    // A two-mode drive's mode and idle tank (version 10); fitClass/setClassLoaded then set the figures.
    this.dualSaved = s.dual && (s.dual.mode === 'wet' || s.dual.mode === 'torch') && Number.isFinite(s.dual.idleKg) ? { ...s.dual } : null;
    this.airNow = null;
    this.airLosses = [];
    this.event = findEvent(this.parent, this.el, this.t, true);
    this.version++;
  }

  /**
   * Count her from now round `to`: a child of her parent (entering a loose
   * boulder's frame, sol.ts `frame`, which nothing enters by itself) or her
   * parent's parent (leaving it). Exact: the same state, re-expressed. Not
   * while docked, landed or burning. Returns whether it was done.
   */
  changeFrame(to: Body): boolean {
    if (this.docked || this.landed || this.crashed || this.burn || this.habitat) return false;
    if (to.parent === this.parent) enterFrame(to, this.r, this.v, this.t);
    else if (this.parent.parent === to) exitFrame(this.parent, this.r, this.v, this.t);
    else return false;
    this.parent = to;
    this.setOrbitFromState();
    this.event = findEvent(this.parent, this.el, this.t);
    return true;
  }

  setOrbitFromState(): void {
    this.el = elementsFromState(this.r, this.v, this.parent.def.mu, this.t);
    this.version++;
  }

  private transition(): void {
    const ev = this.event;
    if (ev.kind === 'impact') {
      this.crashed = true;
      this.armed = false;
      this.version++;
      return;
    }
    if (ev.kind === 'exit') {
      exitFrame(this.parent, this.r, this.v, this.t);
      this.parent = this.parent.parent!;
      this.setOrbitFromState();
    } else if (ev.kind === 'enter') {
      enterFrame(ev.body!, this.r, this.v, this.t);
      this.parent = ev.body!;
      this.setOrbitFromState();
    }
    // 'air': she is at the air top; the next step finds her in it (advance: inAirNow).
    if (ev.kind === 'air') return;
    // 'orbit': nothing changed, but a full revolution has passed, so look again for encounters.
    this.event = findEvent(this.parent, this.el, this.t, true);
  }
}

/**
 * A trajectory as a chain of legs: coast, burn (flown as a real finite burn),
 * coast, SOI change, and so on.
 */
export function predictFrom(
  start: { parent: Body; el: Elements; t: number },
  nodeList: readonly ManeuverNode[],
  accel: number,
  maxPatches = 12,
  air?: AirPredict,
  skip: Body | null = null,
): Patch[] {
  const patches: Patch[] = [];
  let { parent, el, t } = start;
  // No drive (damage.ts, heat.ts): planned burns cannot be flown, so none are drawn.
  const nodes = accel > 0 ? nodeList.filter((n) => nodeMagnitude(n) > 0) : [];
  let planned = false;
  const r = vec3(), v = vec3();

  while (patches.length < maxPatches) {
    const ev = findEvent(parent, el, t, !!air, skip);
    const node = nodes[0];
    if (node) {
      const tIgnite = Math.max(ignitionTime(node, accel), t);
      if (tIgnite < ev.t || ev.kind === 'orbit') {
        const trace: Trace[] = [];
        const b = simulateBurn(parent, el, node, accel, t, trace);
        if (b.tStart > t) patches.push({ parent, el, t0: t, t1: b.tStart, end: 'node', next: null, planned });
        for (const seg of trace) {
          patches.push({ parent: seg.parent, el: b.el, t0: seg.t0, t1: seg.t1, end: 'burn', next: null, planned: true, path: new Float32Array(seg.pts) });
        }
        parent = b.parent;
        el = b.el;
        t = b.tEnd;
        nodes.shift();
        planned = true;
        if (b.lowest < 0) {
          // The burn itself takes the ship below the surface.
          patches.push({ parent, el, t0: t, t1: t, end: 'impact', next: null, planned });
          break;
        }
        continue;
      }
    }
    // A closed orbit with nothing ahead of it is drawn as one whole revolution.
    const t1 = ev.kind === 'orbit' && el.e < 1 ? t + period(el.a, parent.def.mu) : ev.t;
    patches.push({ parent, el, t0: t, t1, end: ev.kind, next: ev.body, planned });
    if (ev.kind === 'orbit' || ev.kind === 'impact') break;
    stateAt(el, parent.def.mu, ev.t, r, v);
    if (ev.kind === 'air') {
      // Through the air, flown as the ship would fly it (coarser steps), to where she comes back out, or does not.
      const leg = airLeg(parent, r, v, ev.t, air!, planned);
      patches.push(leg.patch);
      if (leg.end !== 'out') {
        patches.push({ ...leg.patch, t0: leg.patch.t1, path: undefined, end: 'impact' });
        break;
      }
      el = leg.patch.el;
      t = leg.patch.t1;
      continue;
    }
    if (ev.kind === 'exit') {
      exitFrame(parent, r, v, ev.t);
      parent = parent.parent!;
    } else {
      enterFrame(ev.body!, r, v, ev.t);
      parent = ev.body!;
    }
    t = ev.t;
    el = elementsFromState(r, v, parent.def.mu, t);
  }
  return patches;
}

/**
 * A planned push is flown in whole windows, each centred on its direction, so
 * the sideways parts of the pulses cancel: lit mid-window, the drive waits for
 * the next one; and once what is left is no more than a whole window gives,
 * the last window is trimmed, about the same centre, to give just that. This
 * is piloting, not a change to the physics: every pulse is still flown as it
 * is. (A push with no window, at a pole, fires at once and throughout.)
 * Returns the time before which the drive waits (t: it may fire now).
 */
function shapePush(rock: Body, L: Landed, t: number, b: PushBurn, accel: number): number {
  const w = (b.window ??= PUSH_WINDOW.def);
  const ph = pushPhase(rock, L, t, b.dir, w);
  if (ph.always) return t;
  if (b.from === undefined) b.from = ph.open ? t + ph.closes : t;
  if (t < b.from) return b.from;
  if (!b.last && !ph.open && b.remaining <= accel * ph.yield(w)) {
    let lo = 0, hi = w;
    for (let i = 0; i < 60; i++) {
      const mid = 0.5 * (lo + hi);
      if (accel * ph.yield(mid) > b.remaining) hi = mid;
      else lo = mid;
    }
    b.window = hi;
    b.last = true;
  }
  return t;
}

/**
 * The path of a ship clamped to a rock: the pair's, round the rock's parent,
 * through its planned pushes to a whole orbit after the last. Each push is
 * flown as Ship.pushStep flies it: towards its fixed direction, fired only in
 * its window (grapple.ts gatedThrust, exact over each step), to the Δv along
 * that direction or until the tanks are dry. Steps are no shorter than a
 * 2,000th of the push, so a weeks-long push is drawn quickly: within a step
 * the window's pulses are spread evenly (the step's impulse is exact, only
 * its timing inside the step is smoothed; metres over a few hours, not
 * visible at an orbit's scale). The pushes are drawn round the rock's parent
 * now; the coast after the last is drawn on patched conics, through the
 * spheres of influence the pair would be carried into (Ship.advanceClamped
 * carries the rock across them: grapple.ts rehomeRock).
 */
export function predictPair(ship: Ship, maxPatches = 12): Patch[] {
  const rock = ship.parent, home = rock.parent!, L = ship.landed!;
  const mu = home.def.mu, accel = ship.accel;
  const o = ship.flightOrbit();
  let el = o.el, t = ship.t, planned = false, fuel = ship.dvLeft;
  const k = 1 + pushRule(rock, L, ship.t).overhead;
  const patches: Patch[] = [];
  const nodes: ManeuverNode[] = [];
  if (ship.burn) {
    const b = ship.burn;
    nodes.push({ t, prograde: 0, normal: 0, radial: 0, inertial: vec3(b.dir.x * b.remaining, b.dir.y * b.remaining, b.dir.z * b.remaining), push: true, window: b.window });
    nodes.push(...ship.nodes.slice(1));
  } else nodes.push(...ship.nodes);
  // The push in progress goes on as it stands: its first window and any trimming already settled.
  const going = ship.burn ? { ...ship.burn, dir: { ...ship.burn.dir } } : null;
  const r = vec3(), v = vec3(), dir = vec3(), mean = vec3();
  for (const node of nodes) {
    const dv = nodeMagnitude(node);
    if (!(dv > 0) || fuel <= 1e-9 || patches.length >= maxPatches - 2) continue;
    const t0 = Math.max(ignitionTime(node, accel), t);
    nodeDirection(home, el, node, t0, dir);
    const b: PushBurn = going && node === nodes[0] ? going : { dir: { ...dir }, remaining: dv, window: pushWindow(node.window) };
    const gate = pushGate(rock, L, t0, dir, b.window);
    if (!gate.ok) continue;
    if (t0 > t) patches.push({ parent: home, el, t0: t, t1: t0, end: 'node', next: null, planned });
    stateAt(el, mu, t0, r, v);
    const total = Math.min(dv / gate.share, fuel / (gate.duty * k)) / accel, every = total / 240, pts = [r.x, r.y, r.z];
    // Points every `every` s exactly (steps are cut to land on them, and the push's end is followed to the next
    // one on its rails): ringsafe.ts patchCrossings takes them as evenly spaced, and a point a hundredth of a step
    // off reads, at orbital speed, as a speed against the ring's ice of hundreds of m/s.
    let tt = t0, mark = t0;
    const sample = () => {
      if (tt >= mark + every - 1e-6 * every) (pts.push(r.x, r.y, r.z), (mark += every));
    };
    for (let guard = 0; b.remaining > 1e-9 && fuel > 1e-9 && guard < 100000; guard++) {
      let h = Math.min(Math.max(thrustDt(mu, Math.hypot(r.x, r.y, r.z)), total / 2000), mark + every - tt);
      const wait = shapePush(rock, L, tt, b, accel);
      if (wait > tt) {
        h = Math.min(h, wait - tt);
        thrustStep(mu, r, v, mean, 0, h);
        tt += h;
        sample();
        if (pairDown(home.def, r)) break;
        continue;
      }
      const step = (x: number) => {
        const on = gatedThrust(rock, L, tt, x, dir, b.window!, mean);
        return { along: accel * x * (mean.x * dir.x + mean.y * dir.y + mean.z * dir.z), spent: accel * x * on * k };
      };
      const over = (f: { along: number; spent: number }) => f.along > b.remaining || f.spent > fuel;
      let f = step(h);
      if (over(f)) {
        let lo = 0, hi = h;
        for (let i = 0; i < 50; i++) {
          const mid = 0.5 * (lo + hi);
          if (over(step(mid))) hi = mid;
          else lo = mid;
        }
        h = hi;
        f = step(h);
      }
      thrustStep(mu, r, v, mean, accel, h);
      tt += h;
      b.remaining -= f.along;
      fuel -= f.spent;
      sample();
      if (pairDown(home.def, r)) break;
    }
    if (!pairDown(home.def, r) && tt > mark + 1e-6 * every) {
      // On to the next point, coasting.
      const to = mark + every;
      while (tt < to) {
        const h = Math.min(thrustDt(mu, Math.hypot(r.x, r.y, r.z)), to - tt);
        thrustStep(mu, r, v, mean, 0, h);
        tt = to - tt - h < 1e-9 * every ? to : tt + h;
      }
      sample();
    }
    el = elementsFromState(r, v, mu, tt);
    if (pairDown(home.def, r)) {
      // Pushed into its world: the path ends there.
      pts.push(r.x, r.y, r.z);
      patches.push({ parent: home, el, t0, t1: tt, end: 'burn', next: null, planned: true, path: new Float32Array(pts) });
      patches.push({ parent: home, el, t0: tt, t1: tt, end: 'impact', next: null, planned: true });
      return patches;
    }
    patches.push({ parent: home, el, t0, t1: tt, end: 'burn', next: null, planned: true, path: new Float32Array(pts) });
    t = tt;
    planned = true;
  }
  // After the last push the pair coasts on patched conics, into and out of spheres of influence as the rock would be carried;
  // ending where it meets a world: its surface, or for a pair (no flight through air) its air top (Ship.losePair).
  for (const p of predictFrom({ parent: home, el, t }, [], accel, Math.max(1, maxPatches - patches.length), undefined, rock)) {
    const top = airTopRadius(p.parent.def);
    const tAir = top > 0 && !p.path && periapsis(p.el) < top ? timeAtRadius(p.el, p.parent.def.mu, top, p.t0, true) : null;
    if (tAir !== null && tAir <= p.t1) {
      patches.push({ ...p, t1: tAir, end: 'impact', next: null, planned: p.planned || planned });
      break;
    }
    patches.push({ ...p, planned: p.planned || planned });
  }
  return patches;
}

/** What the prediction needs to fly her through air: her shape, mass, skins, attitude, skin and hull now. */
export interface AirPredict {
  shape: AeroShape;
  mass: number;
  skin: Record<Face, Material>;
  trim: AirTrim | null;
  q: Quat;
  now: Skin;
  hull: number;
}

/** A leg through air from (r, v) at t: the path, and how it ends (airflight.ts flyAir, coarse steps). */
function airLeg(parent: Body, r: Vec3, v: Vec3, t: number, a: AirPredict, planned: boolean): { patch: Patch; end: string } {
  const ctx: AirCtx = { mu: parent.def.mu, R: parent.def.radius, oblate: isOblate(parent.def) ? parent.def : undefined, air: airOf(parent.def)!, w: bodyFrame(parent, t).w, shape: a.shape, mass: a.mass, skin: a.skin };
  const res = flyAir(ctx, { trim: a.trim, q: a.q }, r, v, t, { coarse: true, every: 2, skin: a.now, hull: a.hull, maxSteps: 30000, tMax: t + 3 * 86400, swing: true });
  let pts = res.path;
  if (pts.length > 3 * 1500) {
    // Thin a long descent's points for drawing.
    const k = Math.ceil(pts.length / 3 / 1500), thin: number[] = [];
    for (let i = 0; i < pts.length / 3; i += k) thin.push(pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]);
    thin.push(...pts.slice(-3));
    pts = thin;
  }
  const el = elementsFromState(res.r, res.v, parent.def.mu, res.t);
  return { patch: { parent, el, t0: t, t1: res.t, end: 'aero', next: null, planned, path: new Float32Array(pts) }, end: res.end };
}

/**
 * The fastest time warp (game seconds per real second) the frame loop may
 * use for her air, or Infinity if the air sets no limit: in it, x100 by
 * hand, x1,000 where it presses (q over 1 Pa), x10,000 high in it; on the
 * way in, eased so that a frame of up to 0.1 s cannot carry her more than
 * a fifth of the way to the air top, but no lower than x1,000. The flight
 * itself is the same at any warp (airflight.ts: a fixed step grid); this is
 * the work per frame, and the player's chance to see a pass happen.
 */
export function airWarpRate(ship: Ship, now: number): number {
  const a = ship.airNow;
  if (a) return ship.free ? 100 : a.q > 1 ? 1e3 : 1e4;
  if (ship.nextEvent.kind === 'air' && !ship.docked && !ship.landed) return Math.max(1e3, 2 * (ship.nextEvent.t - now));
  return Infinity;
}

/** Her figures for predicting a flight through air. */
export function airPredictOf(ship: Ship): AirPredict {
  const skin = {} as Record<Face, Material>;
  for (const f of FACES) skin[f] = ship.skinOf(f);
  return { shape: ship.aero, mass: ship.airMass, skin, trim: ship.airTrim, q: [...ship.q] as Quat, now: ship.skin, hull: ship.hull };
}

/** The ship's own trajectory, including its planned burns. */
export function predict(ship: Ship): Patch[] {
  if (ship.clampedTo?.parent && ship.clampedTo.def.elements) return predictPair(ship);
  const air = airTopRadius(ship.parent.def) > 0 ? airPredictOf(ship) : undefined;
  if (air && !ship.burn && ship.inAirNow()) {
    // In the air now: fly the rest of this pass first, then the plan from where she comes out.
    const leg = airLeg(ship.parent, ship.r, ship.v, ship.t, air, false);
    if (leg.end !== 'out') return [leg.patch, { ...leg.patch, t0: leg.patch.t1, path: undefined, end: 'impact' }];
    return [leg.patch, ...predictFrom({ parent: ship.parent, el: leg.patch.el, t: leg.patch.t1 }, ship.nodes, ship.accelNow, 11, air)];
  }
  if (!ship.burn) return predictFrom(ship, ship.nodes, ship.accelNow, 12, air);
  // Mid-burn: fly out the rest of the burn in progress, then the remaining plan.
  const b = ship.burn;
  const d = b.steer?.d ?? b.dir;
  const rest: ManeuverNode = {
    t: ship.t, prograde: 0, normal: 0, radial: 0,
    inertial: vec3(d.x * b.remaining, d.y * b.remaining, d.z * b.remaining),
    ...(b.steer ? { steer: true } : {}),
  };
  return predictFrom(ship, [rest, ...ship.nodes.slice(1)], ship.accelNow, 12, air);
}
