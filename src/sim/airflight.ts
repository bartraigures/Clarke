// Flying through air: the integrator Ship (ship.ts) and the trajectory
// prediction both use, so the drawn path through a pass is the path flown.
// Pure; SI units, float64. The physics of the air and of her shape is
// aero.ts; this file steps her state (gravity + drag + lift + thrust, RK4)
// and her skin's heat, and chooses the steps.
//
// Steps sit on a fixed time grid: sizes from a power-of-two ladder (1/32 s
// to 8 s), and a step of size h always ends on a whole multiple of h. A
// frame that ends between grid points clips one step there, and the next
// carries on to the grid point; so whatever the time warp, nearly the same
// steps are taken, and an entry flown at x1 and at x1,000 ends within
// centimetres (airflight.test.ts). The size is the smallest of: gravity's
// (a small part of the orbital timescale), drag's (her air speed may change
// by at most 2% a step), the scale height's (she may climb or fall at most
// 5% of it a step), heating's (no skin warms more than 30 K a step) and the
// ground's (close to it, a twentieth of the height a step). An error check
// then halves any step over which the air's push changes by more than a
// quarter.
import { elementsFromState, meanMotion, stateAt, vec3, type Elements, type Vec3 } from './kepler';
import { qFromAxes, qrotate, type Quat } from './quat';
import { bodyFrame } from './surface';
import { surfaceRadius } from './spheroid';
import type { BodyDef } from './sol';
import type { Body } from './system';
import {
  FACES, MATERIALS, addWind, airHere, aeroForce, airTopRadius, coolSkin, faceHeating, heatDamage, loadDamage, newForce, scaleHeight, skinStep, trimAxes,
  G0, SKIN_COLD, AIR_RULES,
  type AeroForce, type AeroShape, type Air, type AirHere, type AirTrim, type Face, type Material,
} from './aero';

/** Step ladder, s. */
export const STEP_MIN = 1 / 32, STEP_MAX = 8;

/** Everything about the body and the ship that a step needs, fixed over it. */
export interface AirCtx {
  mu: number;
  /** Mean radius, m. */
  R: number;
  /**
   * An oblate body (BodyDef.polar set, as Saturn): heights are then measured
   * over its spheroid (spheroid.ts), whose equatorial radius is R. Absent: over
   * the sphere of radius R.
   */
  oblate?: BodyDef;
  air: Air;
  /** The body's angular velocity, system axes, rad/s (the air turns with it). */
  w: Vec3;
  shape: AeroShape;
  /** Her mass, kg. */
  mass: number;
  /** Each face's skin. */
  skin: Record<Face, Material>;
}

/** Her attitude through a step: a trim held against the flow, or a fixed attitude q. */
export interface Attitude {
  trim: AirTrim | null;
  q: Quat;
}

/** Her own push through a step: an acceleration (system axes, m/s^2), and the drive's share of full thrust along her nose. */
export interface Push {
  a: Vec3;
  drive: number;
}

export const NO_PUSH: Push = { a: vec3(), drive: 0 };
const SWUNG: Attitude = { trim: { mode: 'tail', bank: 0 }, q: [0, 0, 0, 1] };

const X = vec3(1, 0, 0), Z = vec3(0, 0, 1);
const uS = vec3(), upS = vec3(), vrelS = vec3(), fS = vec3();

/** Her nose and keel-up axes now (system axes): the trim's for her motion through the air, or her fixed attitude's. */
export function axesNow(att: Attitude, r: Vec3, vrel: Vec3, nose: Vec3, z: Vec3): void {
  if (att.trim) {
    const V = Math.hypot(vrel.x, vrel.y, vrel.z), rm = Math.hypot(r.x, r.y, r.z);
    if (V > 1e-6) {
      uS.x = vrel.x / V; uS.y = vrel.y / V; uS.z = vrel.z / V;
      upS.x = r.x / rm; upS.y = r.y / rm; upS.z = r.z / rm;
      trimAxes(att.trim, uS, upS, nose, z);
      return;
    }
  }
  qrotate(att.q, X, nose);
  qrotate(att.q, Z, z);
}

/** Her attitude as a quaternion from nose and keel-up axes. */
export function quatOf(nose: Vec3, z: Vec3): Quat {
  // y = z x x
  const y = vec3(z.y * nose.z - z.z * nose.y, z.z * nose.x - z.x * nose.z, z.x * nose.y - z.y * nose.x);
  const ym = Math.hypot(y.x, y.y, y.z) || 1;
  y.x /= ym; y.y /= ym; y.z /= ym;
  const zz = vec3(nose.y * y.z - nose.z * y.y, nose.z * y.x - nose.x * y.z, nose.x * y.y - nose.y * y.x);
  return qFromAxes(nose, y, zz);
}

const windS = vec3();
/** Velocity through the air: v - w x r, less the air record's zonal wind if it has one (aero.ts addWind). */
function airRel(ctx: AirCtx, r: Vec3, v: Vec3, out: Vec3): Vec3 {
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

const hereS: AirHere = { rho: 0, T: 0, a: 0, lambda: 0 };
const noseS = vec3(), zS = vec3();
const forceS = newForce();

/** Height over the body's surface (the 1 bar level of a giant) at r, |r| = rm, m. */
export const airHeight = (ctx: AirCtx, r: Vec3, rm: number): number => rm - (ctx.oblate ? surfaceRadius(ctx.oblate, r) : ctx.R);

/** Total acceleration (gravity, her push and the air's), into out. */
function accelAt(ctx: AirCtx, att: Attitude, push: Push, r: Vec3, v: Vec3, out: Vec3): void {
  const rm = Math.hypot(r.x, r.y, r.z);
  const k = -ctx.mu / (rm * rm * rm);
  out.x = k * r.x + push.a.x;
  out.y = k * r.y + push.a.y;
  out.z = k * r.z + push.a.z;
  airHere(ctx.air, airHeight(ctx, r, rm), hereS);
  if (!(hereS.rho > 0)) return;
  airRel(ctx, r, v, vrelS);
  axesNow(att, r, vrelS, noseS, zS);
  aeroForce(ctx.shape, hereS, vrelS, noseS, zS, fS, forceS);
  const im = 1 / ctx.mass;
  out.x += fS.x * im; out.y += fS.y * im; out.z += fS.z * im;
}

/** What the air is doing to her at one instant, with her heating and the loads she feels. */
export interface AirSample extends AeroForce {
  /** Height over the mean radius, m. */
  h: number;
  rho: number;
  /** Air temperature, K. */
  T: number;
  /** The air's push, m/s^2, system axes. */
  accel: Vec3;
  /** Felt load (air plus her own push) along and across her axis, g. */
  gAxial: number;
  gLateral: number;
  /** Heating of each face, W/m^2 (convective plus radiative). */
  heat: Record<Face, number>;
  /** Radiative part of the hottest face's heating, W/m^2. */
  radiative: number;
  nose: Vec3;
  z: Vec3;
  /** Climb rate, m/s, and density scale height here, m. */
  vUp: number;
  H: number;
}

export function newSample(): AirSample {
  return {
    ...newForce(), h: 0, rho: 0, T: 0, accel: vec3(), gAxial: 0, gLateral: 0,
    heat: { tail: 0, nose: 0, belly: 0, side: 0 }, radiative: 0, nose: vec3(), z: vec3(), vUp: 0, H: 1e9,
  };
}

/** Copy a sample into another (no allocation). */
export function copySample(a: AirSample, out: AirSample = newSample()): AirSample {
  const { accel, heat, wind, nose, z } = out;
  Object.assign(out, a);
  out.accel = Object.assign(accel, a.accel);
  out.heat = Object.assign(heat, a.heat);
  out.wind = Object.assign(wind, a.wind);
  out.nose = Object.assign(nose, a.nose);
  out.z = Object.assign(z, a.z);
  return out;
}

/** The air and her heating at a state. `push` for the loads felt and the drive's shielding of her tail. */
export function sampleAt(ctx: AirCtx, att: Attitude, push: Push, r: Vec3, v: Vec3, out: AirSample = newSample()): AirSample {
  const rm = Math.hypot(r.x, r.y, r.z);
  out.h = airHeight(ctx, r, rm);
  const here = airHere(ctx.air, out.h);
  out.rho = here.rho;
  out.T = here.T;
  out.H = scaleHeight(ctx.air, out.h);
  out.vUp = (r.x * v.x + r.y * v.y + r.z * v.z) / rm;
  const vrel = airRel(ctx, r, v, vec3());
  axesNow(att, r, vrel, out.nose, out.z);
  const F = vec3();
  aeroForce(ctx.shape, here, vrel, out.nose, out.z, F, out);
  const im = 1 / ctx.mass;
  out.accel.x = F.x * im; out.accel.y = F.y * im; out.accel.z = F.z * im;
  const ax = out.accel.x + push.a.x, ay = out.accel.y + push.a.y, az = out.accel.z + push.a.z;
  const along = ax * out.nose.x + ay * out.nose.y + az * out.nose.z;
  out.gAxial = Math.abs(along) / G0;
  out.gLateral = Math.hypot(ax - along * out.nose.x, ay - along * out.nose.y, az - along * out.nose.z) / G0;
  // The drive firing into the flow (tail leading) pushes the shock off her tail.
  const retro = push.drive >= AIR_RULES.retroThrottle && out.wind.tail > 0.5;
  let hot = 0;
  out.radiative = 0;
  for (const f of FACES) {
    const q = faceHeating(ctx.air.gas, out.rho, ctx.shape.rn[f], out.V, out.wind[f], f === 'tail' && retro);
    out.heat[f] = q.conv + q.rad;
    if (out.heat[f] > hot) { hot = out.heat[f]; out.radiative = q.rad; }
  }
  return out;
}

const k1r = vec3(), k1v = vec3(), k2r = vec3(), k2v = vec3(), k3r = vec3(), k3v = vec3(), k4v = vec3(), tr = vec3(), tv = vec3();

/** One RK4 step of gravity, her push and the air's, held attitude or trim throughout. Mutates r and v. */
export function rk4Air(ctx: AirCtx, att: Attitude, push: Push, r: Vec3, v: Vec3, dt: number): void {
  const h = dt / 2;
  accelAt(ctx, att, push, r, v, k1v);
  k1r.x = v.x; k1r.y = v.y; k1r.z = v.z;
  tr.x = r.x + k1r.x * h; tr.y = r.y + k1r.y * h; tr.z = r.z + k1r.z * h;
  tv.x = v.x + k1v.x * h; tv.y = v.y + k1v.y * h; tv.z = v.z + k1v.z * h;
  k2r.x = tv.x; k2r.y = tv.y; k2r.z = tv.z;
  accelAt(ctx, att, push, tr, tv, k2v);
  tr.x = r.x + k2r.x * h; tr.y = r.y + k2r.y * h; tr.z = r.z + k2r.z * h;
  tv.x = v.x + k2v.x * h; tv.y = v.y + k2v.y * h; tv.z = v.z + k2v.z * h;
  k3r.x = tv.x; k3r.y = tv.y; k3r.z = tv.z;
  accelAt(ctx, att, push, tr, tv, k3v);
  tr.x = r.x + k3r.x * dt; tr.y = r.y + k3r.y * dt; tr.z = r.z + k3r.z * dt;
  tv.x = v.x + k3v.x * dt; tv.y = v.y + k3v.y * dt; tv.z = v.z + k3v.z * dt;
  accelAt(ctx, att, push, tr, tv, k4v);
  r.x += (dt / 6) * (k1r.x + 2 * k2r.x + 2 * k3r.x + tv.x);
  r.y += (dt / 6) * (k1r.y + 2 * k2r.y + 2 * k3r.y + tv.y);
  r.z += (dt / 6) * (k1r.z + 2 * k2r.z + 2 * k3r.z + tv.z);
  v.x += (dt / 6) * (k1v.x + 2 * k2v.x + 2 * k3v.x + k4v.x);
  v.y += (dt / 6) * (k1v.y + 2 * k2v.y + 2 * k3v.y + k4v.y);
  v.z += (dt / 6) * (k1v.z + 2 * k2v.z + 2 * k3v.z + k4v.z);
}

/** The largest ladder step no bigger than x. */
export const ladder = (x: number) => Math.min(STEP_MAX, Math.max(STEP_MIN, Math.pow(2, Math.floor(Math.log2(Math.max(x, STEP_MIN))))));

/** The end of a step of size h from t: the next whole multiple of h (never a sliver: at least a 64th of h on). */
export function gridEnd(t: number, h: number): number {
  let e = (Math.floor(t / h) + 1) * h;
  if (e - t < h / 64) e += h;
  return e;
}

/**
 * The step size wanted from a sample (a ladder value). `clearance`: her
 * height over the ground when it is near (else null); `powered`: her own
 * push is changing by the hand or the autopilot (kept to 1/16 s, as hand
 * flight is); `coarse`: for drawing a prediction (four times longer).
 */
export function stepSize(ctx: AirCtx, s: AirSample, rm: number, skin: Record<Face, Material>, o: { clearance?: number | null; powered?: boolean; coarse?: boolean } = {}): number {
  let h = 0.004 * Math.sqrt((rm * rm * rm) / ctx.mu);
  const a = Math.hypot(s.accel.x, s.accel.y, s.accel.z);
  if (a > 0 && s.V > 0) h = Math.min(h, (0.02 * s.V) / a);
  if (Math.abs(s.vUp) > 0) h = Math.min(h, (0.05 * s.H) / Math.abs(s.vUp));
  for (const f of FACES) if (s.heat[f] > 0) h = Math.min(h, (30 * MATERIALS[skin[f]].C) / s.heat[f]);
  if (o.coarse) h *= 4;
  if (o.clearance !== null && o.clearance !== undefined) {
    const sp = Math.max(1, Math.hypot(s.V, s.vUp));
    h = Math.min(h, Math.max(STEP_MIN, (0.05 * Math.max(0, o.clearance)) / sp));
  }
  if (o.powered) h = Math.min(h, 1 / 16);
  return ladder(h);
}

/**
 * One grid step from (r, v, t), no further than tMax: chooses the size,
 * flies it, halves it while the air's push changes by more than a quarter
 * over it (down to the smallest step). Mutates r and v; returns the step
 * taken, s.
 */
export function airGridStep(
  ctx: AirCtx, att: Attitude, push: Push, r: Vec3, v: Vec3, t: number, tMax: number, s0: AirSample,
  o: { clearance?: number | null; powered?: boolean; coarse?: boolean } = {},
): number {
  let h = stepSize(ctx, s0, Math.hypot(r.x, r.y, r.z), ctx.skin, o);
  const a0 = Math.hypot(s0.accel.x, s0.accel.y, s0.accel.z);
  const r1 = vec3(), v1 = vec3(), probe = vec3();
  for (;;) {
    const dt = Math.min(gridEnd(t, h), tMax) - t;
    r1.x = r.x; r1.y = r.y; r1.z = r.z;
    v1.x = v.x; v1.y = v.y; v1.z = v.z;
    rk4Air(ctx, att, push, r1, v1, dt);
    if (h > STEP_MIN && a0 > 1e-4) {
      // Error check: the air's push at the end against the start's.
      accelAt(ctx, att, NO_PUSH, r1, v1, probe);
      const rm = Math.hypot(r1.x, r1.y, r1.z), k = ctx.mu / (rm * rm * rm);
      const a1 = Math.hypot(probe.x + k * r1.x, probe.y + k * r1.y, probe.z + k * r1.z);
      if (Math.abs(a1 - a0) > 0.25 * a0 + 0.02) {
        h /= 2;
        continue;
      }
    }
    Object.assign(r, r1);
    Object.assign(v, v1);
    return dt;
  }
}

// ---------- her skin: temperatures, heat taken, ablator, damage ----------

export interface Skin {
  /** Temperature of each face, K. */
  T: Record<Face, number>;
  /** Heat taken by each face since she last came into the air, J/m^2. */
  Q: Record<Face, number>;
  /** Ablator left, kg/m^2 (when an ablative shield is fitted). */
  abl: number;
  /** When T was last brought up to date, s. */
  t: number;
}

export const coldSkin = (t: number, abl = 0): Skin => ({
  T: { tail: SKIN_COLD, nose: SKIN_COLD, belly: SKIN_COLD, side: SKIN_COLD },
  Q: { tail: 0, nose: 0, belly: 0, side: 0 }, abl, t,
});

/** Out of the air: skins cool toward space's equilibrium. */
export function coolTo(skin: Skin, t: number): void {
  if (t <= skin.t) return;
  for (const f of FACES) skin.T[f] = coolSkin(skin.T[f], t - skin.t);
  skin.t = t;
}

/**
 * What her skin radiates against, K: in thick air (0.1 bar and more) the
 * air's own temperature; in thin air, space's equilibrium (SKIN_COLD): a
 * thermosphere at 1,000 K is too thin to warm anything.
 */
export function envTemp(ctx: AirCtx, s: AirSample): number {
  const p = (s.rho * 8.314462618 * s.T) / ctx.air.M;
  return SKIN_COLD + (s.T - SKIN_COLD) * Math.min(1, p / 1e4);
}

/** What a step did to her. */
export interface HeatStepResult {
  /** Hull lost to heat and to load. */
  heat: number;
  load: number;
  /** Past twice a structural limit: broken up at once. */
  broken: boolean;
  /** Hottest face (over its limit by the most, or nearest it) and how near its limit, 0..>1. */
  hottest: Face;
  nearLimit: number;
  /** Hull lost to heat by each face (for her marks, sim/hitmarks.ts heatMarks): only faces that lost any. */
  perFace: Partial<Record<Face, number>>;
}

/**
 * Her skin over a step from sample s0 to s1 (the heating averaged over the
 * two, the trapezoid rule), and the hull it costs: heat over each face's
 * limit, and loads over her structure's.
 */
export function skinStepAll(ctx: AirCtx, skin: Skin, s0: AirSample, s1: AirSample, dt: number): HeatStepResult {
  let heat = 0, hottest: Face = 'tail', near = -Infinity;
  const perFace: Partial<Record<Face, number>> = {};
  const Tenv = 0.5 * (envTemp(ctx, s0) + envTemp(ctx, s1));
  for (const f of FACES) {
    const m = ctx.skin[f], q = 0.5 * (s0.heat[f] + s1.heat[f]);
    skin.Q[f] += q * dt;
    const mat: Material = m === 'ablator' && !(skin.abl > 0) ? 'hull' : m;
    const st = skinStep(mat, skin.T[f], q, Tenv, dt, skin.abl);
    skin.T[f] = st.T;
    if (st.eaten > 0) skin.abl = Math.max(0, skin.abl - st.eaten);
    const Tmax = MATERIALS[mat].Tmax;
    const dmg = heatDamage(st.T, Tmax, dt);
    heat += dmg;
    if (dmg > 0) perFace[f] = dmg;
    const ratio = Number.isFinite(Tmax) ? (st.T - SKIN_COLD) / (Tmax - SKIN_COLD) : 0;
    if (ratio > near) { near = ratio; hottest = f; }
  }
  skin.t += dt;
  const ld = loadDamage(Math.max(s0.gAxial, s1.gAxial), Math.max(s0.gLateral, s1.gLateral), dt, ctx.shape.gAxial);
  return { heat, load: ld.damage, broken: ld.broken, hottest, nearLimit: near, perFace };
}

// ---------- a whole pass, for the drawn path and for tests ----------

export interface AirPass {
  /** How it ended: back out above the air top (climbing), down at the ground (or the mean radius), lost to heat or load, or still going. */
  end: 'out' | 'ground' | 'wreck' | 'time';
  t: number;
  r: Vec3;
  v: Vec3;
  /** Path points (xyz triples, relative to the body), every `every` s. */
  path: number[];
  hull: number;
  skin: Skin;
  peak: { q: number; heat: number; g: number; gAlt: number; heatAlt: number };
  steps: number;
}

/**
 * Fly her through the air from (r, v, t), unpowered, holding `att`, until
 * she climbs back out above the air top, meets the mean radius (or
 * `groundAt`'s height), is lost, or tMax passes. Her hull and skin are
 * followed (heat and load damage as Ship takes them), so the drawn path
 * ends where she would burn up.
 */
export function flyAir(
  ctx: AirCtx, att: Attitude, r0: Vec3, v0: Vec3, t0: number,
  o: { tMax?: number; every?: number; coarse?: boolean; skin?: Skin; hull?: number; maxSteps?: number; ground?: number; push?: Push; swing?: boolean } = {},
): AirPass {
  const r = { ...r0 }, v = { ...v0 };
  let t = t0;
  const skin = o.skin ? { T: { ...o.skin.T }, Q: { ...o.skin.Q }, abl: o.skin.abl, t } : coldSkin(t);
  let hull = o.hull ?? 1;
  const push = o.push ?? NO_PUSH;
  const top = ctx.air.top, ground = o.ground ?? (ctx.air.bottomless ? ctx.air.h0 : 0); // heights over the surface (a giant's: the table's end)
  const path: number[] = [r.x, r.y, r.z];
  const every = o.every ?? 0;
  let mark = t;
  const peak = { q: 0, heat: 0, g: 0, gAlt: 0, heatAlt: 0 };
  const held = att;
  // Untrimmed and unpowered, above what the thrusters can hold she swings tail-first (as Ship flies her).
  const swingAt = (x: AirSample): Attitude => (o.swing && !held.trim && !(push.drive > 0) && x.q > AIR_RULES.holdQ ? SWUNG : held);
  let s0 = sampleAt(ctx, att, push, r, v);
  att = swingAt(s0);
  if (att !== held) s0 = sampleAt(ctx, att, push, r, v);
  const s1 = newSample();
  let end: AirPass['end'] = 'time', steps = 0;
  const tMax = o.tMax ?? t0 + 86400, maxSteps = o.maxSteps ?? 400000;
  while (t < tMax && steps < maxSteps) {
    const hg = airHeight(ctx, r, Math.hypot(r.x, r.y, r.z)) - ground;
    const clearance = hg < 30e3 ? hg : null;
    const dt = airGridStep(ctx, att, push, r, v, t, tMax, s0, { clearance, coarse: o.coarse });
    t += dt;
    steps++;
    sampleAt(ctx, att, push, r, v, s1);
    const d = skinStepAll(ctx, skin, s0, s1, dt);
    hull -= d.heat + d.load;
    const g = Math.hypot(s1.gAxial, s1.gLateral);
    if (s1.q > peak.q) peak.q = s1.q;
    const hot = Math.max(s1.heat.tail, s1.heat.nose, s1.heat.belly, s1.heat.side);
    if (hot > peak.heat) { peak.heat = hot; peak.heatAlt = s1.h; }
    if (g > peak.g) { peak.g = g; peak.gAlt = s1.h; }
    if (every > 0 && t - mark >= every) { path.push(r.x, r.y, r.z); mark = t; }
    s0 = copySample(s1, s0);
    const next = swingAt(s0);
    if (next !== att) { att = next; sampleAt(ctx, att, push, r, v, s0); }
    if ((d.broken || hull <= 0) && AIR_RULES.wreck) { end = 'wreck'; break; }
    const hn = airHeight(ctx, r, Math.hypot(r.x, r.y, r.z));
    if (hn <= ground) { end = 'ground'; break; }
    if (hn > top && s1.vUp > 0) { end = 'out'; break; }
  }
  path.push(r.x, r.y, r.z);
  return { end, t, r, v, path, hull: Math.max(0, hull), skin, peak, steps };
}

// ---------- setting up a pass (tests and the console's space.air) ----------

/**
 * An orbit round `body` (apoapsis and vacuum periapsis, m over its mean
 * radius) and her state `lead` seconds before it falls through the air top,
 * at time t. Periapsis over the equator; the orbit along it (prograde, east)
 * or over the poles ('polar': the turning air then crosses her path, not
 * along it).
 */
export function entryState(body: Body, o: { apo: number; peri: number; t: number; lead?: number; polar?: boolean }): { r: Vec3; v: Vec3; el: Elements } {
  const R = body.def.radius, mu = body.def.mu;
  const ra = R + o.apo, rp = R + o.peri;
  const a = (ra + rp) / 2, vp = Math.sqrt(mu * (2 / rp - 1 / a));
  const f = bodyFrame(body, o.t);
  const dir = o.polar ? f.z : f.y;
  const r = vec3(f.x.x * rp, f.x.y * rp, f.x.z * rp), v = vec3(dir.x * vp, dir.y * vp, dir.z * vp);
  // Periapsis at tp, chosen so that she is `lead` s short of the air top at t.
  const el0 = elementsFromState(r, v, mu, 0);
  const top = airTopRadius(body.def) || R;
  const n = meanMotion(el0.a, mu), e = el0.e;
  const c = (1 - top / el0.a) / e;
  const M = e < 1 ? Math.acos(Math.max(-1, Math.min(1, c))) - e * Math.sin(Math.acos(Math.max(-1, Math.min(1, c)))) : e * Math.sinh(Math.acosh(Math.max(1, c))) - Math.acosh(Math.max(1, c));
  const tp = o.t + (o.lead ?? 60) + M / n;
  const el: Elements = { ...el0, M0: 0, epoch: tp };
  const rs = vec3(), vs = vec3();
  stateAt(el, mu, o.t, rs, vs);
  return { r: rs, v: vs, el };
}
