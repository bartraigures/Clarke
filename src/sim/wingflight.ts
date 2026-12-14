// Winged flight (docs/wings.md stages W1-W2): six degrees of freedom in air,
// on the same warp-invariant time grid as sim/airflight.ts, a point-mass
// trimmed cruise when a hold is engaged and settled, and hover on the
// tilting fans with the existing hover guidance (surface.ts guideHoverTo).
//
// State: position and velocity relative to the body's centre (system axes),
// attitude quaternion (her axes into the system's), body rates. Forces and
// moments from wing.ts (strip build-up), thrust from airbreather.ts along
// the nacelles' axis at their pivot, the bleed-air puffers as a torque,
// gravity from the body's GM. Euler's equations with her principal moments
// (scaled with mass).
//
// Time: steps never straddle the grid. Free flight (hand flying, take-off,
// manoeuvres, hover) steps 1/32 s; cruise steps up to 2 s (ladder values),
// each ending on a whole multiple of its size. advanceWing only takes whole
// steps up to the frame's time, so whatever the frame length (the warp) she
// takes exactly the same steps and ends in exactly the same state; her
// drawn place is her state run on by the part of a step still to come. The
// switch between free flight and cruise depends on her state only. Free
// flight's warp is capped at x100 (wingWarpRate), cruise's at x10,000.
import { vec3, type Vec3 } from './kepler';
import { qmul, qnormalize, qFromAxes, qrotate, type Quat } from './quat';
import { addWind, airHere, G0, type Air } from './aero';
import { surfaceRadius } from './spheroid';
import { bodyFrame, guideHoverTo, inertialToFixed, fixedToInertial, latLon, pointFrame, type Aim, type Gear } from './surface';
import { gridEnd } from './airflight';
import type { BodyDef } from './sol';
import type { Body } from './system';
import { GIG, newAeroOut, polarOf, trimFor, wingAero, type AeroIn, type AeroOut, type WingClass } from './wing';
import { fanThrust, newFanOut, thrustAxis, throttleFor, type FanOut } from './airbreather';
import { baseOf, deckOf } from './aerostat';
import { GEAR_SPECS, STOPPED, judgeScrape, judgeWheels, steerAngle, wheelGround, wheelLoads, type Contacts, type GearSpec, type SurfaceHere, type WheelGround, type WingTouch } from './groundroll';

const D = Math.PI / 180;

/** Step sizes, s: free flight; cruise, straight; cruise, turning or low. */
export const WING_STEP = { free: 1 / 32, cruise: 2, turning: 0.5, low: 0.25 };
/** Warp caps (docs/wings.md 2.5). */
export const WING_WARP = { free: 100, cruise: 10000 };

/** Autopilot holds (docs/wings.md 4.5; W5 adds routes and approaches). */
export interface WingHold {
  /** Height over the ground (the mean radius, or a giant's 1 bar level), m. */
  alt: number;
  /** Speed through the air, m/s. */
  speed: number;
  /** Heading, rad clockwise from north. */
  heading: number;
}

/** Hover to a point: the aim (a ground point) and the point, m east, north of it and her wheels' height over its ground. */
export interface WingHover {
  aim: Aim;
  to: Vec3;
  tol: number;
}

/**
 * The transition from wingborne flight to a hover (key 2 at speed, owner
 * 2026-12-14): she holds her height, slats out, and slows to a stop over a
 * ground point ahead, the nacelles tilting up and the fans taking her
 * weight from the wing as the speed goes (their ram drag doing most of the
 * braking), then hovers there (`hover`).
 */
export interface WingTransit {
  aim: Aim;
  /** Height over the mean surface held, m. */
  alt: number;
}

/**
 * The transition's figures. Braking planned: a(v) = min(top, low + v / tau)
 * m/s^2, `low` at most the lean of `lean` against local gravity (slow, the
 * fans brake her only by leaning back; fast, the wing's drag and the fans'
 * ram drag brake her hard); the nacelles' swing allowed for (`lag` s at her
 * first speed); hover taken over below `handover` m/s over the ground
 * within `near` m of the point; pitch and bank limits, the wing's highest
 * angle of attack (rad).
 */
export const TRANSIT = { low: 1.2, lean: 8 * D, top: 2.5, tau: 60, lag: 6, handover: 6, near: 120, pitchMax: 15 * D, bankMax: 15 * D, alphaMax: 12 * D };

/** The transition's braking at speed v on a world of gravity g, m/s^2. */
const transitDecel = (v: number, g: number) => Math.min(TRANSIT.top, Math.min(TRANSIT.low, g * Math.tan(TRANSIT.lean)) + Math.max(0, v) / TRANSIT.tau);

/** How far she takes to stop from v braking at transitDecel, m (Simpson over 24 slices). */
export function transitStop(v: number, g: number): number {
  if (!(v > 0)) return 0;
  const n = 24, h = v / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const u = i * h, w = i === 0 || i === n ? 1 : i % 2 ? 4 : 2;
    s += (w * u) / transitDecel(u, g);
  }
  return (s * h) / 3;
}

/** The speed from which she stops in d m (bisection on transitStop). */
function transitSpeedFor(d: number, g: number): number {
  if (!(d > 0)) return 0;
  let lo = 0, hi = 2000;
  for (let i = 0; i < 30; i++) {
    const m = 0.5 * (lo + hi);
    if (transitStop(m, g) < d) lo = m; else hi = m;
  }
  return lo;
}

/**
 * Attitude hold while the fans carry her (hands on, nacelles past 30 deg,
 * throttle open, off the ground): the stick then asks pitch, roll and yaw
 * rates and she holds the attitude it leaves (as jump-jets' reaction
 * controls are flown), pitch within +-20 deg, bank within +-30 deg. Without
 * it a wing still flying fast with the fans lifting hard climbs away and
 * weathercocks nose up after its climbing path (owner's crash, 2026-12-14).
 */
export const FAN_AUG = { tilt: 30 * D, throttle: 0.1, pitchRate: 10 * D, rollRate: 15 * D, yawRate: 10 * D, pitchMax: 20 * D, bankMax: 30 * D };

/** Her control positions (or, as `cmd`, what the hands ask): -1..1, throttle 0..1, nacelle tilt rad, flap notch. */
export interface WingControls {
  elev: number;
  ail: number;
  rud: number;
  throttle: number;
  tilt: number;
  flap: number;
}

export interface WingCraft {
  cls: WingClass;
  mass: number;
  /** Time of her state, s (on the grid; the game's clock may be up to a step ahead). */
  t: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
  /** Body rates, rad/s. */
  w: Vec3;
  /** Where her controls are, and where the hands put them. */
  ctl: WingControls;
  cmd: WingControls;
  /** Rudder follows the ailerons and the sideslip (owner, 2026-12-13: on by default). */
  coord: boolean;
  /** Free flight (6-DOF) or the trimmed point-mass cruise. */
  mode: 'free' | 'cruise';
  hold: WingHold | null;
  hover: WingHover | null;
  /** Slowing from wingborne flight to a hover (key 2 at speed); null otherwise. */
  transit?: WingTransit | null;
  /** The fans' attitude hold (FAN_AUG): pitch, bank, heading held, rad; null when not engaged. */
  aug?: { pitch: number; bank: number; heading: number } | null;
  /** The stick alone (keys, -1..1: pitch up, roll right, yaw right), read by the fans' attitude hold as rates. */
  stick?: { pitch: number; roll: number; yaw: number };
  /** The fans' ram drag of the last step, body axes, N (the transition reads it). */
  ram?: Vec3;
  /** The puffers' torque now, body axes, N m. */
  puff: Vec3;
  status: 'flying' | 'down' | 'crashed';
  why: string;
  /** Where she rests when down (body-fixed axes of the ground's frame), and her attitude in those axes. */
  rest: Vec3 | null;
  restQ: Quat | null;
  /** Gear (stage W3, sim/groundroll.ts): wanted down, and where it is (0 up .. 1 down; the wheels bear only when fully down). */
  gearDown: boolean;
  gearPos: number;
  /** Wheel brakes, 0..1. */
  brake: number;
  /** Wheels touching after the last step (0: in the air); seconds since one last touched. */
  wow: number;
  airborne: number;
  /** The last touchdown judged, and the hull lost to touchdowns since she was made (0..1; the game takes it off her hull). */
  touch: WingTouch | null;
  damage: number;
  /** Hull points touching after the last step (bits, in her gear's strike order): a scrape is judged when one first touches. */
  scrapes: number;
  /** Caloric burned, kg; time flown, s. */
  caloric: number;
  flown: number;
  /** The holds' integral of the height error, m s. */
  hInt: number;
  /** The last trim found (guess for the next). */
  trim: { alpha: number; elev: number; bank: number; throttle: number; ok: boolean };
  /** Readout of the last step's start. */
  last: { alpha: number; beta: number; V: number; mach: number; h: number; thrust: number; nz: number; stalled: number; rho: number };
}

/** The world she flies in: fixed through a flight. */
export interface WingCtx {
  body: Body;
  mu: number;
  R: number;
  oblate?: BodyDef;
  air: Air;
  /** The body's angular velocity, system axes. */
  w: Vec3;
  /** Its north pole (the body frame's z: latitudes are measured from it, whichever way it spins). */
  pole: Vec3;
  /** Ground radius under a point (system axes, from the body's centre) at time t; default the mean radius (or a giant's 1 bar level: no ground). */
  ground?: (r: Vec3, t: number) => number;
  /**
   * The ground's own turning, system axes: the body's (w), or a floating
   * station's deck frame's (the body's plus the wind's drift: `body` is then
   * the deck view, aerostat.ts deckBody). Wheels, rest and the ground's
   * velocity use it; the air turns with the body (w) and its wind.
   */
  gw: Vec3;
  /** What the wheels stand on under a point (W3); default the ground's radius, rock, rough. */
  surface?: (r: Vec3, t: number) => SurfaceHere;
}

export function wingCtx(body: Body, air: Air, t: number, ground?: (r: Vec3, t: number) => number, surface?: (r: Vec3, t: number) => SurfaceHere): WingCtx {
  const d = body.def;
  const f = bodyFrame(body, t);
  // In a float's deck frame the air still turns with the world itself (its wind on top).
  const fa = deckOf(body) ? bodyFrame(baseOf(body), t) : f;
  return { body, mu: d.mu, R: d.radius, oblate: d.polar ? d : undefined, air, w: fa.w, pole: f.z, ground, gw: f.w, surface };
}

/** Her gear (W3), if her class has wheels. */
export const gearOf = (c: WingCraft): GearSpec | null => GEAR_SPECS[c.cls.id] ?? null;

/** The ground under a point for the wheels: the context's surface, or its ground's radius over rock. */
function surfaceAt(ctx: WingCtx, p: Vec3, t: number): SurfaceHere {
  if (ctx.surface) return ctx.surface(p, t);
  return { radius: groundRadius(ctx, p, t), footing: 'rock', smooth: false };
}
function groundRadius(ctx: WingCtx, p: Vec3, t: number): number {
  if (ctx.air.bottomless && !ctx.ground) return 0;
  return ctx.ground ? ctx.ground(p, t) : ctx.oblate ? surfaceRadius(ctx.oblate, p) : ctx.R;
}

// ---------- small vector helpers ----------
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => { const m = norm(a) || 1; return vec3(a.x / m, a.y / m, a.z / m); };
const crs = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Height over the surface (a giant's 1 bar level) at r. */
function heightOf(ctx: WingCtx, r: Vec3): number {
  const rm = norm(r);
  return rm - (ctx.oblate ? surfaceRadius(ctx.oblate, r) : ctx.R);
}

/** Height over the ground under her (the mean surface if no ground is given). */
export function clearance(ctx: WingCtx, c: { r: Vec3; t: number }): number {
  const rm = norm(c.r);
  if (ctx.air.bottomless) return Infinity;
  const g = ctx.ground ? ctx.ground(c.r, c.t) : ctx.oblate ? surfaceRadius(ctx.oblate, c.r) : ctx.R;
  return rm - g;
}

const windS = vec3();
/** Velocity through the air, system axes. */
function airRel(ctx: WingCtx, r: Vec3, v: Vec3, out: Vec3): Vec3 {
  const w = ctx.w;
  out.x = v.x - (w.y * r.z - w.z * r.y);
  out.y = v.y - (w.z * r.x - w.x * r.z);
  out.z = v.z - (w.x * r.y - w.y * r.x);
  if (ctx.air.wind) {
    windS.x = windS.y = windS.z = 0;
    addWind(ctx.air, w, r, windS);
    out.x -= windS.x; out.y -= windS.y; out.z -= windS.z;
  }
  return out;
}

/** Local east, north (from the body's north pole) and up at r. */
function localAxes(ctx: WingCtx, r: Vec3): { east: Vec3; north: Vec3; up: Vec3 } {
  const up = unit(r);
  let east = crs(ctx.pole, up);
  if (norm(east) < 1e-9) east = crs(vec3(1, 0, 0), up);
  east = unit(east);
  return { east, north: crs(up, east), up };
}

/** Principal moments now (scaled with mass). */
const inertiaOf = (c: WingCraft) => {
  const k = c.mass / c.cls.mass;
  return vec3(c.cls.inertia.x * k, c.cls.inertia.y * k, c.cls.inertia.z * k);
};

// =====================================================================
// 1. The forces at a state
// =====================================================================

const aIn: AeroIn = { rho: 0, a: 0, u: vec3(), w: vec3(), elev: 0, ail: 0, rud: 0, flap: 0 };
const vrelS = vec3(), tmpS = vec3();

/** The air's force and moment (body axes) at a state with her present controls; fills `out` and returns the air's density. */
function airLoads(ctx: WingCtx, c: WingCraft, r: Vec3, v: Vec3, q: Quat, w: Vec3, ctl: WingControls, out: AeroOut): number {
  const h = heightOf(ctx, r);
  const here = airHere(ctx.air, h);
  airRel(ctx, r, v, vrelS);
  qrotate(conj(q), vrelS, aIn.u);
  aIn.rho = here.rho; aIn.a = here.a;
  aIn.w.x = w.x; aIn.w.y = w.y; aIn.w.z = w.z;
  aIn.elev = ctl.elev; aIn.ail = ctl.ail; aIn.rud = ctl.rud; aIn.flap = ctl.flap;
  wingAero(c.cls, aIn, out);
  return here.rho;
}

/** Her thrust now (held over a step): magnitude along the nacelles at the pivot. */
function thrustNow(ctx: WingCtx, c: WingCraft, out: FanOut): FanOut {
  const h = heightOf(ctx, c.r);
  const here = airHere(ctx.air, h);
  airRel(ctx, c.r, c.v, vrelS);
  qrotate(conj(c.q), vrelS, tmpS);
  const ax = thrustAxis(c.ctl.tilt);
  const Vin = dot(tmpS, ax), V = norm(tmpS);
  return fanThrust(c.cls.engine, ctx.air.gamma, here.rho, here.T, here.a, Vin, here.a > 0 ? V / here.a : 0, c.ctl.throttle, out);
}

/**
 * The fans' ram (momentum) drag, body axes, N: the air they swallow
 * (fan.mdot) loses the speed it had across their axis. Weighted by
 * sin(tilt): the lift fans' share (with the nacelles forward the cruise
 * fans face the flow and their intake momentum is already in the thrust;
 * docs/wings.md: one thrust axis stands for both sets of fans).
 */
function ramDrag(ctx: WingCtx, c: WingCraft, fan: FanOut, out: Vec3): Vec3 {
  out.x = out.y = out.z = 0;
  const k = fan.mdot * Math.sin(Math.max(0, c.ctl.tilt));
  if (!(k > 0)) return out;
  airRel(ctx, c.r, c.v, vrelS);
  qrotate(conj(c.q), vrelS, tmpS);
  const ax = thrustAxis(c.ctl.tilt);
  const along = dot(tmpS, ax);
  out.x = -k * (tmpS.x - along * ax.x);
  out.y = -k * tmpS.y;
  out.z = -k * (tmpS.z - along * ax.z);
  return out;
}

// =====================================================================
// 2. Six degrees of freedom: RK4 over 13 numbers
// =====================================================================

const S0 = new Float64Array(13), K1 = new Float64Array(13), K2 = new Float64Array(13), K3 = new Float64Array(13), K4 = new Float64Array(13), ST = new Float64Array(13);
const dOut = newAeroOut();
const rS = vec3(), vS = vec3(), wS = vec3(), fS = vec3(), whF = vec3(), whM = vec3();
/** The wheels' ground for the step being taken (null: none bear, or she has no gear down). */
let WG: WheelGround | null = null;
let WGEAR: GearSpec | null = null;

/** Derivative of the state s into ds. Thrust (body force and moment) and the puffers' torque are held. */
function deriv(ctx: WingCtx, c: WingCraft, I: Vec3, tB: Vec3, tM: Vec3, s: Float64Array, ds: Float64Array): void {
  rS.x = s[0]; rS.y = s[1]; rS.z = s[2];
  vS.x = s[3]; vS.y = s[4]; vS.z = s[5];
  const qm = Math.hypot(s[6], s[7], s[8], s[9]) || 1;
  const q: Quat = [s[6] / qm, s[7] / qm, s[8] / qm, s[9] / qm];
  wS.x = s[10]; wS.y = s[11]; wS.z = s[12];
  airLoads(ctx, c, rS, vS, q, wS, c.ctl, dOut);
  const F = dOut.F, M = dOut.M;
  fS.x = F.x + tB.x; fS.y = F.y + tB.y; fS.z = F.z + tB.z;
  qrotate(q, fS, fS);
  // The wheels on the ground (W3): their force (system axes) and moment (body axes).
  whF.x = whF.y = whF.z = whM.x = whM.y = whM.z = 0;
  if (WG && WGEAR) {
    wheelLoads(WGEAR, WG, c.mass, rS, vS, q, wS, whF, whM);
    fS.x += whF.x; fS.y += whF.y; fS.z += whF.z;
  }
  const rm = Math.hypot(rS.x, rS.y, rS.z), k = -ctx.mu / (rm * rm * rm), im = 1 / c.mass;
  ds[0] = vS.x; ds[1] = vS.y; ds[2] = vS.z;
  ds[3] = fS.x * im + k * rS.x;
  ds[4] = fS.y * im + k * rS.y;
  ds[5] = fS.z * im + k * rS.z;
  // q' = q (x) (w, 0) / 2
  const [qx, qy, qz, qw] = q;
  ds[6] = 0.5 * (qw * wS.x + qy * wS.z - qz * wS.y);
  ds[7] = 0.5 * (qw * wS.y + qz * wS.x - qx * wS.z);
  ds[8] = 0.5 * (qw * wS.z + qx * wS.y - qy * wS.x);
  ds[9] = -0.5 * (qx * wS.x + qy * wS.y + qz * wS.z);
  // Euler: I w' = M - w x I w
  const Mx = M.x + tM.x + c.puff.x + whM.x, My = M.y + tM.y + c.puff.y + whM.y, Mz = M.z + tM.z + c.puff.z + whM.z;
  const Ix = I.x, Iy = I.y, Iz = I.z;
  ds[10] = (Mx - (wS.y * Iz * wS.z - wS.z * Iy * wS.y)) / Ix;
  ds[11] = (My - (wS.z * Ix * wS.x - wS.x * Iz * wS.z)) / Iy;
  ds[12] = (Mz - (wS.x * Iy * wS.y - wS.y * Ix * wS.x)) / Iz;
}

function pack(c: WingCraft, s: Float64Array): void {
  s[0] = c.r.x; s[1] = c.r.y; s[2] = c.r.z; s[3] = c.v.x; s[4] = c.v.y; s[5] = c.v.z;
  s[6] = c.q[0]; s[7] = c.q[1]; s[8] = c.q[2]; s[9] = c.q[3]; s[10] = c.w.x; s[11] = c.w.y; s[12] = c.w.z;
}

function rk4Free(ctx: WingCtx, c: WingCraft, dt: number, tB: Vec3, tM: Vec3): void {
  const I = inertiaOf(c);
  pack(c, S0);
  deriv(ctx, c, I, tB, tM, S0, K1);
  for (let i = 0; i < 13; i++) ST[i] = S0[i] + 0.5 * dt * K1[i];
  deriv(ctx, c, I, tB, tM, ST, K2);
  for (let i = 0; i < 13; i++) ST[i] = S0[i] + 0.5 * dt * K2[i];
  deriv(ctx, c, I, tB, tM, ST, K3);
  for (let i = 0; i < 13; i++) ST[i] = S0[i] + dt * K3[i];
  deriv(ctx, c, I, tB, tM, ST, K4);
  for (let i = 0; i < 13; i++) ST[i] = S0[i] + (dt / 6) * (K1[i] + 2 * K2[i] + 2 * K3[i] + K4[i]);
  c.r.x = ST[0]; c.r.y = ST[1]; c.r.z = ST[2]; c.v.x = ST[3]; c.v.y = ST[4]; c.v.z = ST[5];
  c.q = qnormalize([ST[6], ST[7], ST[8], ST[9]]);
  c.w.x = ST[10]; c.w.y = ST[11]; c.w.z = ST[12];
}

// =====================================================================
// 3. Trimmed flight: the attitude for an angle of attack and bank
// =====================================================================

/**
 * Her attitude flying through the air along `vrel` (system axes) at angle of
 * attack alpha and bank phi (positive: right wing down), no sideslip.
 */
export function trimAttitude(vrel: Vec3, up: Vec3, alpha: number, bank: number): Quat {
  const u = unit(vrel);
  let y0 = crs(up, u);
  if (norm(y0) < 1e-9) y0 = crs(vec3(1, 0, 0), u);
  if (norm(y0) < 1e-9) y0 = crs(vec3(0, 1, 0), u);
  y0 = unit(y0);
  const z0 = crs(u, y0);
  const cb = Math.cos(bank), sb = Math.sin(bank);
  const zb = vec3(cb * z0.x - sb * y0.x, cb * z0.y - sb * y0.y, cb * z0.z - sb * y0.z);
  const yb = vec3(cb * y0.x + sb * z0.x, cb * y0.y + sb * z0.y, cb * y0.z + sb * z0.z);
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  const x = vec3(ca * u.x + sa * zb.x, ca * u.y + sa * zb.y, ca * u.z + sa * zb.z);
  const z = vec3(-sa * u.x + ca * zb.x, -sa * u.y + ca * zb.y, -sa * u.z + ca * zb.z);
  return qFromAxes(x, yb, z);
}

/** The thrust's body force and moment for a magnitude and tilt (and the fans' ram drag, body axes, if given), all at the nacelles' pivot. */
function thrustLoads(c: WingCraft, T: number, tilt: number, tB: Vec3, tM: Vec3, ram?: Vec3): void {
  const ax = thrustAxis(tilt);
  tB.x = T * ax.x; tB.y = 0; tB.z = T * ax.z;
  if (ram) { tB.x += ram.x; tB.y += ram.y; tB.z += ram.z; }
  const p = c.cls.engine.pivot;
  tM.x = p.y * tB.z - p.z * tB.y;
  tM.y = p.z * tB.x - p.x * tB.z;
  tM.z = p.x * tB.y - p.y * tB.x;
}

/** What the holds ask now: lift, bank, the along-path force wanted. */
interface HoldAsk { L: number; bank: number; along: number; vz: number }

function holdAsk(ctx: WingCtx, c: WingCraft, hold: WingHold, dt: number): HoldAsk {
  const rm = norm(c.r);
  const ax = localAxes(ctx, c.r);
  const vg = airRel(ctx, c.r, c.v, vec3()); // through the air
  const vzI = dot(c.v, ax.up);
  const V = norm(vg);
  const h = heightOf(ctx, c.r);
  const vzMax = Math.min(10, 0.08 * V);
  const err = hold.alt - h;
  c.hInt = clamp(c.hInt + err * dt, -2000, 2000);
  const vzWant = clamp(err / 20 + c.hInt / 2000, -vzMax, vzMax);
  const aUp = (vzWant - vzI) / 4;
  const vh2 = Math.max(0, dot(c.v, c.v) - vzI * vzI);
  const geff = ctx.mu / (rm * rm) - vh2 / rm;
  // Heading over the ground (the air moves with it, bar the wind).
  const psi = Math.atan2(dot(vg, ax.east), dot(vg, ax.north));
  const bank = clamp(1.5 * wrapPi(hold.heading - psi), -25 * D, 25 * D);
  const gam = Math.asin(clamp(vzI / Math.max(1, V), -1, 1));
  const L = (c.mass * (geff + aUp) * Math.cos(gam)) / Math.cos(bank);
  const along = c.mass * ((hold.speed - V) / 15 + geff * Math.sin(gam));
  return { L, bank, along, vz: vzWant };
}

const trimFan = newFanOut();
/**
 * The trim for the holds: alpha and elevator for the lift asked (her thrust
 * included), the throttle that gives the along-path force, the bank. Starts
 * from the last trim.
 */
function solveHoldTrim(ctx: WingCtx, c: WingCraft, ask: HoldAsk): void {
  const h = heightOf(ctx, c.r);
  const here = airHere(ctx.air, h);
  const vrel = airRel(ctx, c.r, c.v, vec3());
  const V = norm(vrel);
  const tr = c.trim;
  const tilt = c.ctl.tilt;
  const fan = fanThrust(c.cls.engine, ctx.air.gamma, here.rho, here.T, here.a, V * Math.cos(tr.alpha + tilt), V / here.a, tr.throttle, trimFan);
  const T = fan.thrust;
  const tB = vec3(), tM = vec3();
  const extra = (al: number, o: { F: Vec3; M: Vec3 }) => {
    thrustLoads(c, T, tilt, tB, tM);
    o.F.x += tB.x; o.F.z += tB.z; o.M.y += tM.y;
    void al;
  };
  const t = trimFor(c.cls, here.rho, here.a, V, ask.L, c.cmd.flap, extra, { alpha: tr.alpha, elev: tr.elev });
  // Net force along the path now (thrust less drag), and the thrust that would give the force asked.
  const net = -t.D;
  const cosT = Math.max(0.2, Math.cos(t.alpha + tilt));
  const want = Math.max(0, T + (ask.along - net) / cosT);
  const th = throttleFor(c.cls.engine, ctx.air.gamma, here.rho, here.T, here.a, V * Math.cos(t.alpha + tilt), V / here.a, want);
  c.trim = { alpha: t.alpha, elev: t.elev, bank: ask.bank, throttle: th, ok: t.ok };
}

const pmS = newAeroOut();
/** Point-mass acceleration in cruise: forces at the trimmed attitude for the velocity there, no rates. */
function cruiseAccel(ctx: WingCtx, c: WingCraft, T: number, r: Vec3, v: Vec3, out: Vec3): void {
  const vrel = airRel(ctx, r, v, vec3());
  const q = trimAttitude(vrel, unit(r), c.trim.alpha, c.trim.bank);
  const ctl = c.ctl;
  airLoads(ctx, c, r, v, q, vec3(), ctl, pmS);
  const tB = vec3(), tM = vec3();
  thrustLoads(c, T, ctl.tilt, tB, tM);
  const F = vec3(pmS.F.x + tB.x, pmS.F.y + tB.y, pmS.F.z + tB.z);
  qrotate(q, F, F);
  const rm = norm(r), k = -ctx.mu / (rm * rm * rm);
  out.x = F.x / c.mass + k * r.x;
  out.y = F.y / c.mass + k * r.y;
  out.z = F.z / c.mass + k * r.z;
}

function rk4Cruise(ctx: WingCtx, c: WingCraft, dt: number, T: number): void {
  const r0 = { ...c.r }, v0 = { ...c.v };
  const a1 = vec3(), a2 = vec3(), a3 = vec3(), a4 = vec3();
  const add = (a: Vec3, b: Vec3, k: number) => vec3(a.x + b.x * k, a.y + b.y * k, a.z + b.z * k);
  cruiseAccel(ctx, c, T, r0, v0, a1);
  const r2 = add(r0, v0, dt / 2), v2 = add(v0, a1, dt / 2);
  cruiseAccel(ctx, c, T, r2, v2, a2);
  const r3 = add(r0, v2, dt / 2), v3 = add(v0, a2, dt / 2);
  cruiseAccel(ctx, c, T, r3, v3, a3);
  const r4 = add(r0, v3, dt), v4 = add(v0, a3, dt);
  cruiseAccel(ctx, c, T, r4, v4, a4);
  c.r.x += (dt / 6) * (v0.x + 2 * v2.x + 2 * v3.x + v4.x);
  c.r.y += (dt / 6) * (v0.y + 2 * v2.y + 2 * v3.y + v4.y);
  c.r.z += (dt / 6) * (v0.z + 2 * v2.z + 2 * v3.z + v4.z);
  c.v.x += (dt / 6) * (a1.x + 2 * a2.x + 2 * a3.x + a4.x);
  c.v.y += (dt / 6) * (a1.y + 2 * a2.y + 2 * a3.y + a4.y);
  c.v.z += (dt / 6) * (a1.z + 2 * a2.z + 2 * a3.z + a4.z);
  const vrel = airRel(ctx, c.r, c.v, vec3());
  c.q = trimAttitude(vrel, unit(c.r), c.trim.alpha, c.trim.bank);
  c.w.x = c.w.y = c.w.z = 0;
}

// =====================================================================
// 4. Attitude control: surfaces (dynamic inversion) and puffers
// =====================================================================

/** The most her fans' thrust leans from the vertical in a hover, rad. */
export const HOVER_LEAN = 15 * D;

/** Attitude loop: natural frequency (rad/s) and damping, per axis (roll, pitch, yaw). */
export const ATT_LOOP = { wn: vec3(1.4, 1.4, 1.0), zeta: 0.9 };

const ctlOut = newAeroOut(), ctlOut2 = newAeroOut();
/**
 * Fly her towards attitude qT: the angular acceleration a PD loop asks,
 * the surfaces set by inverting their moment at this flight condition
 * (feed-forward of the trim included), the puffers taking what the
 * surfaces cannot (when the nacelles are tilted past 30 deg: their valves
 * are fed from the engines, as in jump-jets). Writes c.cmd.elev/ail/rud and
 * c.puff.
 */
function steerTo(ctx: WingCtx, c: WingCraft, qT: Quat, thrustM: Vec3): void {
  const I = inertiaOf(c);
  const qe = qmul(conj(c.q), qT);
  const sg = qe[3] < 0 ? -1 : 1;
  const e = vec3(2 * sg * qe[0], 2 * sg * qe[1], 2 * sg * qe[2]);
  const { wn, zeta } = ATT_LOOP;
  const want = vec3(
    I.x * (wn.x * wn.x * e.x - 2 * zeta * wn.x * c.w.x),
    I.y * (wn.y * wn.y * e.y - 2 * zeta * wn.y * c.w.y),
    I.z * (wn.z * wn.z * e.z - 2 * zeta * wn.z * c.w.z),
  );
  // Gyroscopic terms.
  want.x += c.w.y * I.z * c.w.z - c.w.z * I.y * c.w.y;
  want.y += c.w.z * I.x * c.w.x - c.w.x * I.z * c.w.z;
  want.z += c.w.x * I.y * c.w.y - c.w.y * I.x * c.w.x;
  const ctl = { ...c.ctl };
  airLoads(ctx, c, c.r, c.v, c.q, c.w, ctl, ctlOut);
  const M0 = vec3(ctlOut.M.x + thrustM.x, ctlOut.M.y + thrustM.y, ctlOut.M.z + thrustM.z);
  const power = (key: 'ail' | 'elev' | 'rud', axis: 'x' | 'y' | 'z') => {
    const d = 0.05;
    const p = { ...ctl, [key]: ctl[key] + d };
    airLoads(ctx, c, c.r, c.v, c.q, c.w, p, ctlOut2);
    return (ctlOut2.M[axis] - ctlOut.M[axis]) / d;
  };
  const Bx = power('ail', 'x'), By = power('elev', 'y'), Bz = power('rud', 'z');
  const set = (now: number, B: number, need: number) => (Math.abs(B) > 1e-6 ? clamp(now + need / B, -1, 1) : now);
  c.cmd.ail = set(ctl.ail, Bx, want.x - M0.x);
  c.cmd.elev = set(ctl.elev, By, want.y - M0.y);
  c.cmd.rud = set(ctl.rud, Bz, want.z - M0.z);
  // What the surfaces give at those settings (linear), and the puffers for the rest.
  const left = vec3(
    want.x - (M0.x + Bx * (c.cmd.ail - ctl.ail)),
    want.y - (M0.y + By * (c.cmd.elev - ctl.elev)),
    want.z - (M0.z + Bz * (c.cmd.rud - ctl.rud)),
  );
  if (c.ctl.tilt > 30 * D) {
    const P = c.cls.puff;
    c.puff = vec3(clamp(left.x, -P * I.x, P * I.x), clamp(left.y, -P * I.y, P * I.y), clamp(left.z, -P * I.z, P * I.z));
  } else c.puff = vec3();
}

/** The attitude that points the thrust axis (for her tilt) along `dir`, keeping her nose's heading. */
export function thrustAttitude(dir: Vec3, tilt: number, nose: Vec3): Quat {
  const d = unit(dir);
  let h = vec3(nose.x - dot(nose, d) * d.x, nose.y - dot(nose, d) * d.y, nose.z - dot(nose, d) * d.z);
  if (norm(h) < 1e-6) h = crs(d, vec3(0, 0, 1));
  if (norm(h) < 1e-6) h = crs(d, vec3(1, 0, 0));
  h = unit(h);
  // t = cos(tilt) x + sin(tilt) z = d; the other axis in their plane: -sin x + cos z = -h.
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const x = vec3(ct * d.x + st * h.x, ct * d.y + st * h.y, ct * d.z + st * h.z);
  const z = vec3(st * d.x - ct * h.x, st * d.y - ct * h.y, st * d.z - ct * h.z);
  return qFromAxes(unit(x), unit(crs(z, x)), unit(z));
}

/** Her attitude from a heading (rad clockwise from north), pitch (nose up) and bank (right wing down), in local axes. */
function attitudeOf(ax: { east: Vec3; north: Vec3; up: Vec3 }, heading: number, pitch: number, bank: number): Quat {
  const sh = Math.sin(heading), ch = Math.cos(heading), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const fwd = vec3(sh * ax.east.x + ch * ax.north.x, sh * ax.east.y + ch * ax.north.y, sh * ax.east.z + ch * ax.north.z);
  const x = vec3(cp * fwd.x + sp * ax.up.x, cp * fwd.y + sp * ax.up.y, cp * fwd.z + sp * ax.up.z);
  const z0 = vec3(-sp * fwd.x + cp * ax.up.x, -sp * fwd.y + cp * ax.up.y, -sp * fwd.z + cp * ax.up.z);
  const y0 = crs(z0, x);
  const cb = Math.cos(bank), sb = Math.sin(bank);
  const y = vec3(cb * y0.x + sb * z0.x, cb * y0.y + sb * z0.y, cb * y0.z + sb * z0.z);
  const z = vec3(cb * z0.x - sb * y0.x, cb * z0.y - sb * y0.y, cb * z0.z - sb * y0.z);
  return qFromAxes(x, y, z);
}

/** Her pitch, bank and nose heading now, rad. */
function eulerOf(ctx: WingCtx, c: WingCraft): { pitch: number; bank: number; heading: number } {
  const ax = localAxes(ctx, c.r);
  const xb = qrotate(c.q, vec3(1, 0, 0), vec3()), yb = qrotate(c.q, vec3(0, 1, 0), vec3()), zb = qrotate(c.q, vec3(0, 0, 1), vec3());
  return { pitch: Math.asin(clamp(dot(xb, ax.up), -1, 1)), bank: Math.atan2(dot(yb, ax.up), dot(zb, ax.up)), heading: Math.atan2(dot(xb, ax.east), dot(xb, ax.north)) };
}

/** Her velocity against the ground under her, system axes. */
function groundVel(ctx: WingCtx, c: { r: Vec3; v: Vec3 }): Vec3 {
  const g = ctx.gw;
  return vec3(c.v.x - (g.y * c.r.z - g.z * c.r.y), c.v.y - (g.z * c.r.x - g.x * c.r.z), c.v.z - (g.x * c.r.y - g.y * c.r.x));
}

/** The transition's ground point: where it is from her (horizontal), how far, and her speed over the ground. */
function transitGeometry(ctx: WingCtx, c: WingCraft, tr: WingTransit) {
  const ax = localAxes(ctx, c.r);
  const P = pointFrame(ctx.body, tr.aim.lat, tr.aim.lon, tr.aim.groundRadius, c.t).origin;
  const d = vec3(P.x - c.r.x, P.y - c.r.y, P.z - c.r.z);
  const du = dot(d, ax.up);
  const dh = vec3(d.x - du * ax.up.x, d.y - du * ax.up.y, d.z - du * ax.up.z);
  const dist = norm(dh);
  const vg = groundVel(ctx, c), vz = dot(vg, ax.up);
  const vh = vec3(vg.x - vz * ax.up.x, vg.y - vz * ax.up.y, vg.z - vz * ax.up.z);
  return { ax, dh, dist, vh, vz, speed: norm(vh) };
}

/**
 * Start the transition from wingborne flight to a hover: the point she will
 * stop over is ahead along her track, as far as she needs to slow at
 * TRANSIT.decel (plus the nacelles' swing), and she holds her height (at
 * least 30 m over the ground). Slats out, gear down.
 */
export function startTransit(ctx: WingCtx, c: WingCraft): { dist: number } {
  const ax = localAxes(ctx, c.r);
  const vg = groundVel(ctx, c), vz = dot(vg, ax.up);
  const vh = vec3(vg.x - vz * ax.up.x, vg.y - vz * ax.up.y, vg.z - vz * ax.up.z);
  const V = norm(vh);
  const dir = V > 0.5 ? unit(vh) : unit(qrotate(c.q, vec3(1, 0, 0), vec3()));
  const rm = norm(c.r);
  const dist = transitStop(V, ctx.mu / (rm * rm)) + V * TRANSIT.lag;
  const ahead = vec3(c.r.x + dir.x * dist, c.r.y + dir.y * dist, c.r.z + dir.z * dist);
  const ll = latLon(inertialToFixed(ctx.body, c.t, ahead).r);
  const g = groundRadius(ctx, ahead, c.t);
  const h = heightOf(ctx, c.r), clear = clearance(ctx, c) - c.cls.gearHeight;
  c.hold = null;
  c.hover = null;
  c.aug = null;
  c.transit = { aim: { lat: ll.lat, lon: ll.lon, groundRadius: g }, alt: Math.max(h, h - clear + 30) };
  c.cmd.flap = c.cls.flaps.deg.length - 1;
  c.gearDown = true;
  if (c.mode === 'cruise') c.mode = 'free';
  return { dist };
}

/** How far (m, over the ground) she is from the point the transition stops her over; null if not in a transition. */
export function transitLeft(ctx: WingCtx, c: WingCraft): number | null {
  return c.transit ? transitGeometry(ctx, c, c.transit).dist : null;
}

/** Slow and near the point (or slow anywhere): the hover takes over, at her height over the ground there. */
function transitHandover(ctx: WingCtx, c: WingCraft): void {
  const tr = c.transit!;
  const g = transitGeometry(ctx, c, tr);
  if (!(g.speed < TRANSIT.handover && (g.dist < TRANSIT.near || g.speed < 2))) return;
  const up = Math.max(5, clearance(ctx, c) - c.cls.gearHeight);
  c.transit = null;
  c.hover = { aim: tr.aim, to: vec3(0, 0, up), tol: 1 };
}

/**
 * One step of the transition: the force she needs (braking along the track
 * to stop over the point, any drift across it taken out, her height held),
 * the wing's share of her weight (all of it while fast and no braking is
 * needed beyond its drag; less as the fans' ram drag is wanted to brake her,
 * and none below about half her slats' stall), her attitude for that (pitch
 * and bank within TRANSIT's limits), and the fans for the rest: the nacelle
 * angle that points them along it, the throttle for its part along where
 * the nacelles are now.
 */
function transitStep(ctx: WingCtx, c: WingCraft, dt: number): void {
  void dt;
  const tr = c.transit!, e = c.cls.engine;
  const g = transitGeometry(ctx, c, tr);
  const { ax } = g;
  const rm = norm(c.r), gl = ctx.mu / (rm * rm), m = c.mass;
  const geff = gl - (g.speed * g.speed) / rm;
  const here = airHere(ctx.air, heightOf(ctx, c.r));
  const vrel = airRel(ctx, c.r, c.v, vec3());
  const V = norm(vrel);
  // Along the track to the point, and across it.
  const dir = g.dist > 1 ? unit(g.dh) : g.speed > 0.5 ? unit(g.vh) : unit(qrotate(c.q, vec3(1, 0, 0), vec3()));
  const along = dot(g.vh, dir);
  const vWant = transitSpeedFor(g.dist, gl);
  const aTop = transitDecel(Math.max(along, 0), gl);
  const aAlong = clamp((vWant - along) / 2, -1.5 * aTop, aTop);
  const cross = vec3(g.vh.x - along * dir.x, g.vh.y - along * dir.y, g.vh.z - along * dir.z);
  const cm = norm(cross), ck = cm > 1 ? Math.min(1, 2 / (cm / 2)) / 2 : 0.5; // -cross / 2, at most 2 m/s^2
  const aCross = vec3(-cross.x * ck, -cross.y * ck, -cross.z * ck);
  const h = heightOf(ctx, c.r);
  const vzWant = clamp((tr.alt - h) / 8, -3, 3);
  const aUp = clamp((vzWant - g.vz) / 1.5, -3, 3);
  const Fw = vec3(
    m * (aAlong * dir.x + aCross.x + (geff + aUp) * ax.up.x),
    m * (aAlong * dir.y + aCross.y + (geff + aUp) * ax.up.y),
    m * (aAlong * dir.z + aCross.z + (geff + aUp) * ax.up.z),
  );
  // The air on her now (at her present attitude and surfaces), system axes.
  airLoads(ctx, c, c.r, c.v, c.q, c.w, c.ctl, ctlOut);
  const aero = qrotate(c.q, ctlOut.F, vec3());
  const ramW = c.ram ? qrotate(c.q, c.ram, vec3()) : vec3();
  // The wing's share: braking wanted beyond the wing's drag comes from the fans' ram drag,
  // R = V sqrt(rho A T / 2) for fans lifting T across a flow of V: T = 2 R^2 / (rho A V^2).
  const Vu = V > 0.1 ? vec3(vrel.x / V, vrel.y / V, vrel.z / V) : dir;
  const dragW = Math.max(0, -dot(aero, Vu));
  const brakeNeed = Math.max(0, -aAlong * m - dragW);
  const rhoA = Math.max(1e-9, here.rho) * e.area;
  const Tbrake = V > 5 ? (2 * brakeNeed * brakeNeed) / (rhoA * V * V) : Infinity;
  const vs = stallOf(c, here.rho, gl);
  const share = Math.min(clamp((V - 0.5 * vs) / (0.8 * vs), 0, 1), clamp(1 - Tbrake / (m * geff), 0, 1));
  // Her attitude: the angle of attack for the wing's share, along her path; pitch and bank limited.
  let alpha = 0;
  if (V > 5 && share > 0) {
    const t = trimFor(c.cls, here.rho, here.a, V, share * m * Math.max(0, geff + aUp), c.ctl.flap, undefined, { alpha: c.trim.alpha, elev: c.trim.elev });
    alpha = Number.isFinite(t.alpha) ? clamp(t.alpha, -2 * D, TRANSIT.alphaMax) : TRANSIT.alphaMax;
  }
  // Slow (the wing no longer flying), she leans her fans' thrust the way the force wanted lies, as in a hover.
  const wv = clamp((V - 0.8 * vs) / (0.6 * vs), 0, 1);
  const vzAir = dot(vrel, ax.up), vhAir = Math.sqrt(Math.max(0, V * V - vzAir * vzAir));
  const gamma = V > 1 ? Math.atan2(vzAir, vhAir) : 0;
  const now = eulerOf(ctx, c);
  // Her nose along her path while the wing flies her (forwards); slow, it stays where it is.
  const vHead = Math.atan2(dot(vrel, ax.east), dot(vrel, ax.north));
  const heading = wv > 0 && vhAir > 10 && Math.cos(vHead - now.heading) > 0 ? vHead : now.heading;
  const fwd = vec3(Math.sin(heading) * ax.east.x + Math.cos(heading) * ax.north.x, Math.sin(heading) * ax.east.y + Math.cos(heading) * ax.north.y, Math.sin(heading) * ax.east.z + Math.cos(heading) * ax.north.z);
  const fanH = dot(Fw, fwd) - dot(aero, fwd) - dot(ramW, fwd), fanV = Math.max(0.1 * m * gl, dot(Fw, ax.up) - dot(aero, ax.up) - dot(ramW, ax.up));
  const lean = Math.atan2(-fanH, fanV) - (e.tiltMax - Math.PI / 2);
  const pitch = clamp(wv * (gamma + alpha) + (1 - wv) * lean, -TRANSIT.pitchMax, TRANSIT.pitchMax);
  const right = vec3(Math.cos(heading) * ax.east.x - Math.sin(heading) * ax.north.x, Math.cos(heading) * ax.east.y - Math.sin(heading) * ax.north.y, Math.cos(heading) * ax.east.z - Math.sin(heading) * ax.north.z);
  const bank = clamp(Math.atan2(dot(aCross, right), Math.max(0.1, geff)), -TRANSIT.bankMax, TRANSIT.bankMax);
  const qT = attitudeOf(ax, heading, pitch, bank);
  // The fans: what the air and the ram drag leave, in her axes.
  const need = vec3(Fw.x - aero.x - ramW.x, Fw.y - aero.y - ramW.y, Fw.z - aero.z - ramW.z);
  const nb = qrotate(conj(c.q), need, vec3());
  // The nacelles turn only for a fan force worth having (3% of her weight): no hunting while the wing does it all.
  if (Math.hypot(nb.x, nb.z) > 0.03 * m * gl) c.cmd.tilt = nb.x < 0 ? e.tiltMax : clamp(Math.atan2(Math.max(0, nb.z), nb.x), 0, e.tiltMax);
  const axis = thrustAxis(c.ctl.tilt);
  const T = Math.max(0, nb.x * axis.x + nb.z * axis.z);
  airRel(ctx, c.r, c.v, vrelS);
  qrotate(conj(c.q), vrelS, tmpS);
  c.cmd.throttle = throttleFor(e, ctx.air.gamma, here.rho, here.T, here.a, dot(tmpS, axis), here.a > 0 ? V / here.a : 0, T);
  c.cmd.flap = c.cls.flaps.deg.length - 1;
  const tB = vec3(), tM = vec3();
  thrustLoads(c, thrustNow(ctx, c, stepFan).thrust, c.ctl.tilt, tB, tM, c.ram);
  steerTo(ctx, c, qT, tM);
}

/** Stall speed with the slats as set, m/s. */
function stallOf(c: WingCraft, rho: number, g: number): number {
  return Math.sqrt((2 * c.mass * g) / (Math.max(1e-30, rho) * c.cls.sref * polarOf(c.cls, c.cmd.flap, 0.2).clMax));
}

/**
 * Hands on with the fans carrying her (FAN_AUG): hold the attitude the stick
 * leaves; off the fans (or on the ground), the surfaces are the hands' again.
 */
function fanAug(ctx: WingCtx, c: WingCraft, dt: number): void {
  const A = FAN_AUG;
  const on = c.ctl.tilt > A.tilt && c.ctl.throttle > A.throttle && c.wow === 0;
  if (!on) {
    if (c.aug) { c.aug = null; c.cmd.ail = 0; c.cmd.rud = 0; }
    c.puff = vec3();
    return;
  }
  const now = eulerOf(ctx, c);
  if (!c.aug) c.aug = { pitch: clamp(now.pitch, -A.pitchMax, A.pitchMax), bank: clamp(now.bank, -A.bankMax, A.bankMax), heading: now.heading };
  const s = c.stick ?? { pitch: 0, roll: 0, yaw: 0 }, g = c.aug;
  g.pitch = clamp(g.pitch + s.pitch * A.pitchRate * dt, -A.pitchMax, A.pitchMax);
  g.bank = clamp(g.bank + s.roll * A.rollRate * dt, -A.bankMax, A.bankMax);
  // Fast, the nose follows her path through the air (no sideslip); slow, the yaw keys turn her.
  const ax = localAxes(ctx, c.r);
  const vrel = airRel(ctx, c.r, c.v, vec3());
  const vz = dot(vrel, ax.up), vh = Math.sqrt(Math.max(0, dot(vrel, vrel) - vz * vz));
  g.heading = vh > 20 ? Math.atan2(dot(vrel, ax.east), dot(vrel, ax.north)) : wrapPi(g.heading + s.yaw * A.yawRate * dt);
  const qT = attitudeOf(ax, g.heading, g.pitch, g.bank);
  const tB = vec3(), tM = vec3();
  thrustLoads(c, thrustNow(ctx, c, stepFan).thrust, c.ctl.tilt, tB, tM, c.ram);
  steerTo(ctx, c, qT, tM);
}

// =====================================================================
// 5. A step, and advancing to a time
// =====================================================================

/** Free flight, cruise or resting, and the step's size, from her state only. */
function chooseStep(ctx: WingCtx, c: WingCraft): { mode: 'free' | 'cruise'; h: number } {
  if (!c.hold || c.hover) return { mode: 'free', h: WING_STEP.free };
  const settled = c.mode === 'cruise' || (norm(c.w) < 0.02 && attitudeOff(ctx, c) < 1.5 * D);
  const clear = clearance(ctx, c);
  const here = airHere(ctx.air, heightOf(ctx, c.r));
  const V = norm(airRel(ctx, c.r, c.v, vec3()));
  const stall = Math.sqrt((2 * c.mass * (ctx.mu / dot(c.r, c.r))) / (Math.max(1e-30, here.rho) * c.cls.sref * polarOf(c.cls, c.cmd.flap, 0.2).clMax));
  const inside = c.trim.ok && V > 1.25 * stall && V / here.a < 0.8 && clear > 300;
  if (!settled || !inside) return { mode: 'free', h: WING_STEP.free };
  const turning = Math.abs(c.trim.bank) > 2 * D || Math.abs(c.hold.heading - headingOf(ctx, c)) > 2 * D;
  const h = clear < 1500 ? WING_STEP.low : turning || Math.abs(c.hold.alt - heightOf(ctx, c.r)) > 30 ? WING_STEP.turning : WING_STEP.cruise;
  return { mode: 'cruise', h };
}

/** How far her attitude is off the holds' trim attitude, rad. */
function attitudeOff(ctx: WingCtx, c: WingCraft): number {
  const vrel = airRel(ctx, c.r, c.v, vec3());
  const qT = trimAttitude(vrel, unit(c.r), c.trim.alpha, c.trim.bank);
  const qe = qmul(conj(c.q), qT);
  return 2 * Math.acos(Math.min(1, Math.abs(qe[3])));
}

/** Her heading over the ground, rad clockwise from north. */
export function headingOf(ctx: WingCtx, c: { r: Vec3; v: Vec3 }): number {
  const ax = localAxes(ctx, c.r);
  const vg = airRel(ctx, c.r, c.v, vec3());
  return Math.atan2(dot(vg, ax.east), dot(vg, ax.north));
}

/** Move a control towards its command at a rate (per second), over dt. */
const toward = (now: number, want: number, rate: number, dt: number) => (want > now ? Math.min(want, now + rate * dt) : Math.max(want, now - rate * dt));

const stepFan = newFanOut();
/** One step of `dt` (already on the grid). */
function wingStep(ctx: WingCtx, c: WingCraft, mode: 'free' | 'cruise', dt: number): void {
  const e = c.cls.engine;
  c.mode = mode;
  // The autopilot's asks.
  if (c.transit && !c.hover) transitHandover(ctx, c);
  if (c.hover) {
    // Hover (surface.ts guideHoverTo, as the landers fly it) with the thrust axis of her tilt as the "nose".
    const here = airHere(ctx.air, heightOf(ctx, c.r));
    const full = fanThrust(e, ctx.air.gamma, here.rho, here.T, here.a, 0, 0, 1, newFanOut()).thrust;
    const A = full / c.mass;
    const ax = qrotate(c.q, thrustAxis(c.ctl.tilt), vec3());
    airLoads(ctx, c, c.r, c.v, c.q, c.w, c.ctl, ctlOut);
    // The air on her (and her fans' ram drag of the last step, in a wind or drifting), per kg: the guidance leans against it.
    const rm0 = c.ram ?? vec3();
    const drag = qrotate(c.q, vec3((ctlOut.F.x + rm0.x) / c.mass, (ctlOut.F.y + rm0.y) / c.mass, (ctlOut.F.z + rm0.z) / c.mass), vec3());
    const gear: Gear = { foot: c.cls.gearHeight, span: 4 };
    const g = guideHoverTo(ctx.body, c.hover.aim, c.hover.to, gear, A, { t: c.t, r: c.r, v: c.v, nose: ax, drag }, c.hover.tol);
    // Her thrust kept within HOVER_LEAN of the vertical (the guidance would lean her further to fight the wing's own air in thick air).
    const up = unit(c.r), cu = dot(g.dir, up);
    if (cu < Math.cos(HOVER_LEAN)) {
      const hz = vec3(g.dir.x - cu * up.x, g.dir.y - cu * up.y, g.dir.z - cu * up.z), hm = norm(hz) || 1;
      const s = Math.sin(HOVER_LEAN) / hm, k = Math.cos(HOVER_LEAN);
      g.dir = vec3(up.x * k + hz.x * s, up.y * k + hz.y * s, up.z * k + hz.z * s);
    }
    c.cmd.tilt = Math.PI / 2;
    c.cmd.throttle = throttleFor(e, ctx.air.gamma, here.rho, here.T, here.a, 0, 0, g.throttle * full);
    const nose = qrotate(c.q, vec3(1, 0, 0), vec3());
    const qT = thrustAttitude(g.dir, c.ctl.tilt, nose);
    const tB = vec3(), tM = vec3();
    thrustLoads(c, thrustNow(ctx, c, stepFan).thrust, c.ctl.tilt, tB, tM);
    steerTo(ctx, c, qT, tM);
  } else if (c.transit) {
    transitStep(ctx, c, dt);
  } else if (c.hold) {
    const ask = holdAsk(ctx, c, c.hold, dt);
    solveHoldTrim(ctx, c, ask);
    c.cmd.throttle = c.trim.throttle;
    if (mode === 'free') {
      const vrel = airRel(ctx, c.r, c.v, vec3());
      const qT = trimAttitude(vrel, unit(c.r), c.trim.alpha, c.trim.bank);
      const tB = vec3(), tM = vec3();
      thrustLoads(c, thrustNow(ctx, c, stepFan).thrust, c.ctl.tilt, tB, tM);
      steerTo(ctx, c, qT, tM);
    } else {
      c.cmd.elev = c.trim.elev; c.cmd.ail = 0; c.cmd.rud = 0;
      c.puff = vec3();
    }
  } else {
    fanAug(ctx, c, dt);
  }
  // Controls move at their rates (cruise: they are the trim's).
  const ctl = c.ctl, cmd = c.cmd, rate = c.cls.ctrlRate / (20 * D); // full travel of a 20 deg surface: 0.5 s
  let rud = cmd.rud;
  if (c.coord && !c.hold && !c.hover && !c.transit && !c.aug) rud = clamp(cmd.rud + 0.3 * cmd.ail + 3 * c.last.beta, -1, 1);
  if (mode === 'cruise') {
    ctl.elev = cmd.elev; ctl.ail = 0; ctl.rud = 0; ctl.throttle = cmd.throttle;
  } else {
    ctl.elev = toward(ctl.elev, clamp(cmd.elev, -1, 1), rate, dt);
    ctl.ail = toward(ctl.ail, clamp(cmd.ail, -1, 1), rate, dt);
    ctl.rud = toward(ctl.rud, rud, rate, dt);
    ctl.throttle = toward(ctl.throttle, clamp(cmd.throttle, 0, 1), 0.5, dt); // the core's heat: 2 s from idle to full
  }
  ctl.tilt = toward(ctl.tilt, clamp(cmd.tilt, 0, e.tiltMax), e.tiltRate, dt);
  ctl.flap = Math.round(clamp(cmd.flap, 0, c.cls.flaps.deg.length - 1));
  // The gear swings (never up with weight on the wheels); near the ground, the ground under each wheel for this step.
  const gs = gearOf(c);
  WGEAR = gs;
  WG = null;
  if (gs) {
    if (!c.gearDown && c.wow > 0) c.gearDown = true;
    c.gearPos = toward(c.gearPos, c.gearDown ? 1 : 0, 1 / gs.swing, dt);
    if (mode === 'free' && clearance(ctx, c) - c.cls.gearHeight < 3) {
      WG = wheelGround(gs, c.gearPos >= 0.999, c.r, c.q, c.t, (p, t) => surfaceAt(ctx, p, t), ctx.gw, steerAngle(gs, cmd.rud, groundSpeed(ctx, c)), c.brake);
    }
  }
  // The thrust (and the fans' ram drag) held over the step.
  const fan = thrustNow(ctx, c, stepFan);
  const ram = ramDrag(ctx, c, fan, vec3());
  c.ram = ram;
  const rho = airLoads(ctx, c, c.r, c.v, c.q, c.w, ctl, ctlOut);
  c.last = {
    alpha: ctlOut.alpha, beta: ctlOut.beta, V: ctlOut.V, mach: ctlOut.mach, h: heightOf(ctx, c.r), thrust: fan.thrust,
    nz: (ctlOut.F.z + fan.thrust * Math.sin(ctl.tilt) + ram.z) / (c.mass * G0), stalled: ctlOut.stalled, rho,
  };
  c.caloric += fan.caloric * dt;
  const tB = vec3(), tM = vec3();
  thrustLoads(c, fan.thrust, ctl.tilt, tB, tM, ram);
  if (mode === 'cruise') rk4Cruise(ctx, c, dt, fan.thrust);
  else rk4Free(ctx, c, dt, tB, tM);
  c.t += dt;
  c.flown += dt;
  // Sanity: never NaN.
  if (![c.r.x, c.r.y, c.r.z, c.v.x, c.v.y, c.v.z, c.q[0], c.q[3], c.w.x, c.w.y, c.w.z].every(Number.isFinite)) {
    c.status = 'crashed';
    c.why = 'lost (numerical)';
  }
}

/** Her speed over the ground (across it, not into it), m/s. */
export function groundSpeed(ctx: WingCtx, c: { r: Vec3; v: Vec3 }): number {
  const up = unit(c.r), g = ctx.gw;
  const vx = c.v.x - (g.y * c.r.z - g.z * c.r.y), vy = c.v.y - (g.z * c.r.x - g.x * c.r.z), vz = c.v.z - (g.x * c.r.y - g.y * c.r.x);
  const n = vx * up.x + vy * up.y + vz * up.z;
  return Math.hypot(vx - n * up.x, vy - n * up.y, vz - n * up.z);
}

/** The ground frame's axes as a quaternion (fixed axes into system axes) at time t. */
function frameQ(ctx: WingCtx, t: number): Quat {
  const f = bodyFrame(ctx.body, t);
  return qFromAxes(f.x, f.y, f.z);
}

/** Hold her where she is now, in the ground's frame (parked or wrecked). */
function holdHere(ctx: WingCtx, c: WingCraft, r: Vec3 = c.r): void {
  c.rest = inertialToFixed(ctx.body, c.t, r).r;
  c.restQ = qmul(conj(frameQ(ctx, c.t)), c.q);
  c.w = vec3();
  c.mode = 'free';
}

/** Wrecked where she is: on the ground under her. */
function wreck(ctx: WingCtx, c: WingCraft, why: string): void {
  c.status = 'crashed';
  c.why = why;
  c.hold = null;
  c.hover = null;
  c.damage = 1;
  const up = unit(c.r), g = groundRadius(ctx, c.r, c.t) + 1;
  holdHere(ctx, c, vec3(up.x * g, up.y * g, up.z * g));
}

const gF = vec3(), gM = vec3();
const gC: Contacts = { touching: 0, deepest: 0, depth: [], into: [] };
/**
 * After each step: the ground (W3). A leg bottomed out is a crash; a hull
 * point meeting the ground is a scrape (judgeScrape: damage, or a crash if
 * hard or a wingtip digs in at speed; the belly with the gear up a belly
 * landing); the first wheel down after a while in the air is judged
 * (judgeWheels); on all her wheels (or her belly), stopped, throttle
 * closed, she is parked ('down'). With no gear data (none yet but the
 * gig has), any touch: gentle and slow down, else a crash.
 */
function groundCheck(ctx: WingCtx, c: WingCraft, dt: number): void {
  if (c.status !== 'flying') return;
  const gs = gearOf(c);
  if (!gs) return void plainGroundCheck(ctx, c);
  if (!WG) {
    c.wow = 0;
    c.scrapes = 0;
    c.airborne += dt;
    return;
  }
  gF.x = gF.y = gF.z = gM.x = gM.y = gM.z = 0;
  wheelLoads(gs, WG, c.mass, c.r, c.v, c.q, c.w, gF, gM, gC);
  const touching = gC.touching;
  // A leg past its travel: on its stops (a blow to the gear), or, struck hard, broken.
  for (let i = 0; i < WG.pts.length; i++) {
    const w = WG.pts[i].wheel;
    if (!w) continue;
    const bit = 1 << (16 + i);
    if (gC.depth[i] <= gs.stroke) { c.scrapes &= ~bit; continue; }
    if (c.scrapes & bit) continue;
    c.scrapes |= bit;
    const f = contactFigures(ctx, c), hit = gC.into[i];
    const td: WingTouch = hit > 4
      ? { kind: 'crash', damage: 1, reason: `her ${w.name} gear collapsed: struck at ${hit.toFixed(1)} m/s`, sink: f.sink, side: f.side, pitch: f.pitch, bank: f.bank, t: c.t }
      : { kind: 'hard', damage: Math.min(0.3, 0.05 + 0.05 * hit), reason: `her ${w.name} gear bottomed out at ${hit.toFixed(1)} m/s`, sink: f.sink, side: f.side, pitch: f.pitch, bank: f.bank, t: c.t };
    c.touch = td;
    if (td.kind === 'crash') return void wreck(ctx, c, td.reason);
    c.damage = Math.min(1, c.damage + td.damage);
  }
  // Hull points: a scrape when one first meets the ground (one judged at a time: the belly's points are one belly).
  let scrapes = c.scrapes & ~0xffff, belly = false, judged = false;
  const bellyBefore = gs.strike.some((k, j) => k.kind === 'belly' && c.scrapes & (1 << j));
  for (let i = 0; i < WG.pts.length; i++) {
    const k = WG.pts[i].skid;
    if (!k) continue;
    const bit = 1 << gs.strike.indexOf(k);
    if (gC.depth[i] <= 0) continue;
    scrapes |= bit;
    if (k.kind === 'belly') belly = true;
    if (c.scrapes & bit || judged || (k.kind === 'belly' && bellyBefore)) continue;
    judged = true;
    const f = contactFigures(ctx, c);
    const td = WG.refuse[i] ? judgeWheels(gs, { ...f, footing: WG.footing[i], smooth: WG.smooth[i], refuse: WG.refuse[i] }, c.t)
      : WG.footing[i] === 'water' || WG.footing[i] === 'sea' || WG.footing[i] === 'lava' ? judgeWheels(gs, { ...f, footing: WG.footing[i], smooth: false }, c.t)
        : judgeScrape(k, gC.into[i], f.along, c.gearPos >= 0.999, c.t, f);
    c.touch = td;
    if (td.kind === 'crash') return void wreck(ctx, c, td.reason);
    c.damage = Math.min(1, c.damage + td.damage);
    if (c.damage >= 1) return void wreck(ctx, c, td.reason);
  }
  c.scrapes = scrapes;
  if (touching > 0 && c.wow === 0 && c.airborne > 0.5) {
    // The first wheel down: judged by her motion now, on what that wheel meets.
    const f = contactFigures(ctx, c);
    let k = 0;
    while (k < WG.pts.length && !(WG.pts[k].wheel && gC.depth[k] > 0)) k++;
    const td = judgeWheels(gs, { ...f, footing: WG.footing[k], smooth: WG.smooth[k], refuse: WG.refuse[k] }, c.t);
    c.touch = td;
    if (td.kind === 'crash') return void wreck(ctx, c, td.reason);
    c.damage = Math.min(1, c.damage + td.damage);
  }
  c.wow = touching;
  c.airborne = touching || scrapes ? 0 : c.airborne + dt;
  const all = touching === gs.wheels.length;
  // Hovering down onto her wheels (the hover's aim at the ground): the fans let go and she settles.
  if (c.hover && c.hover.to.z <= 0.5 && (all || (touching > 0 && groundSpeed(ctx, c) < 1))) {
    c.hover = null;
    c.cmd.throttle = 0;
    c.puff = vec3();
  }
  // Stopped on all her wheels (or her belly) with the throttle closed: parked.
  if ((all || belly) && !c.hover && c.cmd.throttle < 0.05 && c.ctl.throttle < 0.05 && groundSpeed(ctx, c) < STOPPED && norm(c.w) < 0.02) {
    c.status = 'down';
    c.why = all ? 'parked' : 'down on her belly';
    holdHere(ctx, c);
  }
}

/** Her motion against the ground under her: sink, drift across her wheels, speed along, pitch, bank. */
function contactFigures(ctx: WingCtx, c: WingCraft): { sink: number; side: number; along: number; pitch: number; bank: number } {
  const ax = localAxes(ctx, c.r), g = ctx.gw;
  const vr = vec3(c.v.x - (g.y * c.r.z - g.z * c.r.y), c.v.y - (g.z * c.r.x - g.x * c.r.z), c.v.z - (g.x * c.r.y - g.y * c.r.x));
  const vz = dot(vr, ax.up);
  const hx = vr.x - vz * ax.up.x, hy = vr.y - vz * ax.up.y, hz = vr.z - vz * ax.up.z;
  const xb = qrotate(c.q, vec3(1, 0, 0), vec3()), yb = qrotate(c.q, vec3(0, 1, 0), vec3()), zb = qrotate(c.q, vec3(0, 0, 1), vec3());
  return {
    sink: Math.max(0, -vz), side: Math.abs(hx * yb.x + hy * yb.y + hz * yb.z), along: Math.hypot(hx, hy, hz),
    pitch: Math.asin(clamp(dot(xb, ax.up), -1, 1)), bank: Math.atan2(dot(yb, ax.up), dot(zb, ax.up)),
  };
}

/** Touching the ground with no gear data: gentle and slow, she is down; otherwise she crashes. */
function plainGroundCheck(ctx: WingCtx, c: WingCraft): void {
  const clear = clearance(ctx, c) - c.cls.gearHeight;
  if (clear > 0) return;
  const f = contactFigures(ctx, c);
  if (f.sink < 3 && f.along < 3 && Math.abs(f.bank) < 10 * D && Math.abs(f.pitch) < 10 * D) {
    c.status = 'down';
    c.why = `down at ${f.sink.toFixed(1)} m/s`;
    const up = unit(c.r), g = groundRadius(ctx, c.r, c.t) + c.cls.gearHeight;
    holdHere(ctx, c, vec3(up.x * g, up.y * g, up.z * g));
  } else wreck(ctx, c, `struck the ground at ${f.sink.toFixed(1)} m/s down, ${f.along.toFixed(1)} m/s across`);
}

/** Held on the ground (parked or wrecked): placed at its spot at time t, turning with the ground. */
function rest(ctx: WingCtx, c: WingCraft, t: number): void {
  if (!c.rest) return;
  const s = fixedToInertial(ctx.body, t, c.rest, vec3());
  c.r = s.r; c.v = s.v;
  if (c.restQ) c.q = qnormalize(qmul(frameQ(ctx, t), c.restQ));
  c.t = t;
}

/** Lift-off from rest: her thrust's upward part beats her weight. */
function liftOff(ctx: WingCtx, c: WingCraft): boolean {
  if (c.status !== 'down') return false;
  const here = airHere(ctx.air, heightOf(ctx, c.r));
  const up = unit(c.r);
  const ax = qrotate(c.q, thrustAxis(c.cmd.tilt), vec3());
  const T = fanThrust(c.cls.engine, ctx.air.gamma, here.rho, here.T, here.a, 0, 0, c.cmd.throttle, newFanOut()).thrust;
  return T * dot(ax, up) > c.mass * (ctx.mu / dot(c.r, c.r));
}

/** Parked, with her throttle opened (or her fans asked to hover, or her thrust beating her weight): she rolls or lifts. */
function wakes(ctx: WingCtx, c: WingCraft): boolean {
  return !!c.hover || (gearOf(c) ? c.cmd.throttle > 0.05 : false) || liftOff(ctx, c);
}

/**
 * Fly her on to time tEnd in whole grid steps (the last part of a step is
 * left for the next call). At most maxSteps steps (the cap on the work per
 * frame: past it she falls behind the clock, which the warp cap prevents).
 * Returns the steps taken.
 */
export function advanceWing(ctx: WingCtx, c: WingCraft, tEnd: number, maxSteps = 20000): number {
  let n = 0;
  if (c.status === 'crashed') { rest(ctx, c, tEnd); return 0; }
  if (c.status === 'down') {
    if (wakes(ctx, c)) {
      c.status = 'flying'; c.why = ''; c.rest = null; c.restQ = null;
      c.t = Math.floor(c.t / WING_STEP.free) * WING_STEP.free;
      c.w = vec3();
      // Standing on her wheels: no touchdown to judge.
      const gs = gearOf(c);
      c.wow = gs ? gs.wheels.length : 0;
      c.airborne = 0;
    } else { rest(ctx, c, Math.floor(tEnd / WING_STEP.free) * WING_STEP.free); return 0; }
  }
  while (n < maxSteps && c.status === 'flying') {
    const { mode, h } = chooseStep(ctx, c);
    const end = gridEnd(c.t, h);
    if (end > tEnd + 1e-9) break;
    const dt = end - c.t;
    wingStep(ctx, c, mode, dt);
    c.t = end; // exact grid time (no rounding drift)
    groundCheck(ctx, c, dt);
    n++;
  }
  return n;
}

/** The warp she allows now (x100 in free flight, x10,000 in cruise; down: no limit). */
export function wingWarpRate(c: WingCraft): number {
  if (c.status !== 'flying') return Infinity;
  return c.mode === 'cruise' ? WING_WARP.cruise : WING_WARP.free;
}

/** Her place at time t (for drawing): her state run on by the part of a step not yet flown. */
export function wingPlace(c: WingCraft, t: number, out: Vec3 = vec3()): Vec3 {
  const dt = c.status === 'flying' ? Math.max(0, t - c.t) : 0;
  out.x = c.r.x + c.v.x * dt; out.y = c.r.y + c.v.y * dt; out.z = c.r.z + c.v.z * dt;
  return out;
}

// =====================================================================
// 6. Making a craft, and reading her
// =====================================================================

export interface DropOpts {
  /** Over this ground point, deg. */
  lat?: number;
  lon?: number;
  /** Height over the mean radius (a giant's 1 bar level), m. */
  h: number;
  /** Speed through the air, m/s (0: at rest in the air). */
  V: number;
  /** Heading, rad clockwise from north. */
  heading?: number;
  flap?: number;
  mass?: number;
  /** Engage the holds (height, speed, heading as dropped): she then flies trimmed, in cruise once settled. */
  hold?: boolean;
  cls?: WingClass;
}

/**
 * A craft in level flight at a height and speed over a point, trimmed:
 * angle of attack and elevator for her weight, throttle for her drag,
 * nacelles forward. V = 0: at rest in the air, nacelles up, throttle for a hover.
 */
export function dropWing(ctx: WingCtx, t: number, o: DropOpts): WingCraft {
  const cls = o.cls ?? GIG;
  const mass = o.mass ?? cls.mass;
  const lat = o.lat ?? 0, lon = o.lon ?? 0, hd = o.heading ?? 0;
  const groundR = ctx.R + o.h;
  const fr = pointFrame(ctx.body, lat, lon, groundR, t);
  const r = fr.origin;
  const dir = vec3(Math.sin(hd) * fr.east.x + Math.cos(hd) * fr.north.x, Math.sin(hd) * fr.east.y + Math.cos(hd) * fr.north.y, Math.sin(hd) * fr.east.z + Math.cos(hd) * fr.north.z);
  // Moving with the air (the ground's turning and any wind), plus her speed through it.
  const still = airRel(ctx, r, vec3(), vec3());
  const v = vec3(dir.x * o.V - still.x, dir.y * o.V - still.y, dir.z * o.V - still.z);
  const ctl: WingControls = { elev: 0, ail: 0, rud: 0, throttle: 0, tilt: 0, flap: o.flap ?? 0 };
  const c: WingCraft = {
    cls, mass, t, r: { ...r }, v, q: [0, 0, 0, 1], w: vec3(), ctl, cmd: { ...ctl }, coord: true, mode: 'free',
    hold: null, hover: null, puff: vec3(), status: 'flying', why: '', rest: null, restQ: null, caloric: 0, flown: 0, hInt: 0,
    gearDown: o.V <= 0 || o.h < 300, gearPos: o.V <= 0 || o.h < 300 ? 1 : 0, brake: 0, wow: 0, airborne: 10, touch: null, damage: 0, scrapes: 0,
    trim: { alpha: 0.05, elev: 0, bank: 0, throttle: 0.3, ok: true },
    last: { alpha: 0, beta: 0, V: o.V, mach: 0, h: o.h, thrust: 0, nz: 1, stalled: 0, rho: 0 },
  };
  if (o.V <= 0) {
    // At rest in the air: nacelles up, level, the throttle that holds her weight.
    c.q = qFromAxes(unit(dir), unit(crs(fr.up, dir)), fr.up);
    ctl.tilt = c.cmd.tilt = Math.PI / 2;
    const here = airHere(ctx.air, o.h);
    ctl.throttle = c.cmd.throttle = throttleFor(cls.engine, ctx.air.gamma, here.rho, here.T, here.a, 0, 0, (mass * ctx.mu) / dot(r, r));
    return c;
  }
  // Trim for level flight: a few passes of the holds' trim (lift for her weight less what her speed across carries).
  const hold: WingHold = { alt: o.h, speed: o.V, heading: hd };
  for (let i = 0; i < 8; i++) {
    const ask = holdAsk(ctx, c, hold, 0);
    ask.along = 0;
    solveHoldTrim(ctx, c, ask);
  }
  c.hInt = 0;
  const vrel = airRel(ctx, c.r, c.v, vec3());
  c.q = trimAttitude(vrel, unit(c.r), c.trim.alpha, 0);
  ctl.elev = c.cmd.elev = c.trim.elev;
  ctl.throttle = c.cmd.throttle = c.trim.throttle;
  if (o.hold) c.hold = hold;
  return c;
}

/** Where to park a craft: a ground point (degrees, in the context's ground frame) and her heading (rad clockwise from north). */
export interface ParkOpts {
  lat: number;
  lon: number;
  heading?: number;
  mass?: number;
  cls?: WingClass;
}

/**
 * A craft parked on her wheels (W3): standing level on the ground at a
 * point, the legs sagged under her weight, throttle closed, nacelles
 * forward, gear down, brakes on. Opening the throttle (or asking a hover)
 * wakes her (advanceWing).
 */
export function parkWing(ctx: WingCtx, t: number, o: ParkOpts): WingCraft {
  const cls = o.cls ?? GIG;
  const hd = o.heading ?? 0;
  const c = dropWing(ctx, t, { lat: o.lat, lon: o.lon, h: 0, V: 0, heading: hd, mass: o.mass, cls });
  const fr = pointFrame(ctx.body, o.lat, o.lon, 1, t);
  const up = fr.up;
  // Looked for from well above (a float's decks stand tens of km over the world's mean radius).
  const probe = ctx.R + 200e3;
  const g = groundRadius(ctx, vec3(up.x * probe, up.y * probe, up.z * probe), t);
  const gs = GEAR_SPECS[cls.id];
  const sag = gs ? (gs.sag * (ctx.mu / (g * g))) / G0 : 0;
  const rr = g + cls.gearHeight - sag;
  c.r = vec3(up.x * rr, up.y * rr, up.z * rr);
  const gw = ctx.gw;
  c.v = vec3(gw.y * c.r.z - gw.z * c.r.y, gw.z * c.r.x - gw.x * c.r.z, gw.x * c.r.y - gw.y * c.r.x);
  const dir = vec3(Math.sin(hd) * fr.east.x + Math.cos(hd) * fr.north.x, Math.sin(hd) * fr.east.y + Math.cos(hd) * fr.north.y, Math.sin(hd) * fr.east.z + Math.cos(hd) * fr.north.z);
  c.q = qFromAxes(unit(dir), unit(crs(up, dir)), up);
  c.ctl.throttle = c.cmd.throttle = 0;
  c.ctl.tilt = c.cmd.tilt = 0;
  c.gearDown = true;
  c.gearPos = 1;
  c.brake = 1;
  c.wow = gs ? gs.wheels.length : 0;
  c.airborne = 0;
  c.status = 'down';
  c.why = 'parked';
  holdHere(ctx, c);
  return c;
}

/** A craft as saved (plain numbers; her class by id). */
export interface WingSnap {
  cls: string;
  mass: number;
  t: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
  w: Vec3;
  ctl: WingControls;
  cmd: WingControls;
  coord: boolean;
  mode: WingCraft['mode'];
  hold: WingHold | null;
  hover: { aim: Aim; to: Vec3; tol: number } | null;
  transit?: WingTransit | null;
  aug?: WingCraft['aug'];
  status: WingCraft['status'];
  why: string;
  rest: Vec3 | null;
  restQ: Quat | null;
  gearDown: boolean;
  gearPos: number;
  brake: number;
  wow: number;
  airborne: number;
  caloric: number;
  flown: number;
  hInt: number;
  damage: number;
  trim: WingCraft['trim'];
}

export function snapWing(c: WingCraft): WingSnap {
  const j = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
  return {
    cls: c.cls.id, mass: c.mass, t: c.t, r: { ...c.r }, v: { ...c.v }, q: [...c.q] as Quat, w: { ...c.w }, ctl: { ...c.ctl }, cmd: { ...c.cmd },
    coord: c.coord, mode: c.mode, hold: c.hold && { ...c.hold }, hover: c.hover && j(c.hover), transit: c.transit ? j(c.transit) : null, aug: c.aug ? { ...c.aug } : null, status: c.status, why: c.why,
    rest: c.rest && { ...c.rest }, restQ: c.restQ && ([...c.restQ] as Quat), gearDown: c.gearDown, gearPos: c.gearPos, brake: c.brake,
    wow: c.wow, airborne: c.airborne, caloric: c.caloric, flown: c.flown, hInt: c.hInt, damage: c.damage, trim: { ...c.trim },
  };
}

/** A craft from a snapshot (null if it is not one: unknown class, or numbers missing). */
export function unsnapWing(s: WingSnap, classes: Record<string, WingClass>): WingCraft | null {
  const cls = classes[s?.cls];
  const fin = (...xs: number[]) => xs.every(Number.isFinite);
  if (!cls || !fin(s.mass, s.t, s.r.x, s.r.y, s.r.z, s.v.x, s.v.y, s.v.z, ...s.q, s.w.x, s.w.y, s.w.z)) return null;
  return {
    cls, mass: s.mass, t: s.t, r: { ...s.r }, v: { ...s.v }, q: [...s.q] as Quat, w: { ...s.w }, ctl: { ...s.ctl }, cmd: { ...s.cmd },
    coord: s.coord !== false, mode: s.mode === 'cruise' ? 'cruise' : 'free', hold: s.hold ? { ...s.hold } : null,
    hover: s.hover ? { aim: { ...s.hover.aim }, to: { ...s.hover.to }, tol: s.hover.tol } : null, puff: vec3(),
    transit: s.transit ? { aim: { ...s.transit.aim }, alt: s.transit.alt } : null, aug: s.aug ? { ...s.aug } : null,
    status: s.status === 'down' || s.status === 'crashed' ? s.status : 'flying', why: s.why ?? '',
    rest: s.rest ? { ...s.rest } : null, restQ: s.restQ ? ([...s.restQ] as Quat) : null,
    gearDown: !!s.gearDown, gearPos: Number.isFinite(s.gearPos) ? s.gearPos : 1, brake: Number.isFinite(s.brake) ? s.brake : 0,
    wow: s.wow ?? 0, airborne: s.airborne ?? 0, touch: null, scrapes: 0, damage: s.damage ?? 0, caloric: s.caloric ?? 0, flown: s.flown ?? 0, hInt: s.hInt ?? 0,
    trim: s.trim ? { ...s.trim } : { alpha: 0.05, elev: 0, bank: 0, throttle: 0.3, ok: true },
    last: { alpha: 0, beta: 0, V: 0, mach: 0, h: 0, thrust: 0, nz: 1, stalled: 0, rho: 0 },
  };
}

/** Her readout (the HUD's figures, docs/wings.md 4.3). */
export interface WingReadout {
  status: WingCraft['status'];
  why: string;
  mode: WingCraft['mode'];
  /** Height over the mean surface and over the ground, m; climb rate, m/s. */
  h: number;
  clear: number;
  vz: number;
  /** True air speed, m/s; Mach; angle of attack, sideslip, pitch, bank (right wing down positive), heading, deg. */
  V: number;
  mach: number;
  alpha: number;
  beta: number;
  pitch: number;
  bank: number;
  heading: number;
  /** Load factor (lift and thrust over weight in Earth g), throttle, nacelle tilt (deg), flap notch, thrust (kN). */
  nz: number;
  throttle: number;
  tilt: number;
  flap: number;
  thrust: number;
  /** Share of the wing stalled, 0-1; caloric burned, g; time flown, h. */
  stalled: number;
  caloricG: number;
  hours: number;
  /** Gear (0 up .. 1 down, and wanted down), brakes 0..1, wheels on the ground, speed over the ground (m/s). */
  gear: number;
  gearDown: boolean;
  brake: number;
  wow: number;
  groundSpeed: number;
}

export function wingReadout(ctx: WingCtx, c: WingCraft): WingReadout {
  const ax = localAxes(ctx, c.r);
  const xb = qrotate(c.q, vec3(1, 0, 0), vec3()), yb = qrotate(c.q, vec3(0, 1, 0), vec3()), zb = qrotate(c.q, vec3(0, 0, 1), vec3());
  const vrel = airRel(ctx, c.r, c.v, vec3());
  const here = airHere(ctx.air, heightOf(ctx, c.r));
  const V = norm(vrel);
  const u = qrotate(conj(c.q), vrel, vec3());
  return {
    status: c.status, why: c.why, mode: c.mode,
    h: heightOf(ctx, c.r), clear: clearance(ctx, c) - c.cls.gearHeight, vz: dot(c.v, ax.up),
    V, mach: here.a > 0 ? V / here.a : 0,
    alpha: V > 1e-6 ? Math.atan2(-u.z, u.x) / D : 0, beta: V > 1e-6 ? Math.asin(clamp(-u.y / V, -1, 1)) / D : 0,
    pitch: Math.asin(clamp(dot(xb, ax.up), -1, 1)) / D, bank: Math.atan2(dot(yb, ax.up), dot(zb, ax.up)) / D,
    heading: ((Math.atan2(dot(xb, ax.east), dot(xb, ax.north)) / D) + 360) % 360,
    nz: c.last.nz, throttle: c.ctl.throttle, tilt: c.ctl.tilt / D, flap: c.ctl.flap, thrust: c.last.thrust / 1e3,
    stalled: c.last.stalled, caloricG: c.caloric * 1e3, hours: c.flown / 3600,
    gear: c.gearPos, gearDown: c.gearDown, brake: c.brake, wow: c.wow, groundSpeed: groundSpeed(ctx, c),
  };
}

/** Hands on the controls (any of them): the holds and hover let go, she flies free. */
export function handsOn(c: WingCraft, cmd: Partial<WingControls>): void {
  c.hold = null;
  c.hover = null;
  c.transit = null;
  c.puff = vec3();
  Object.assign(c.cmd, cmd);
  if (c.mode === 'cruise') c.mode = 'free';
}
