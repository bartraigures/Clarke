// Entry, descent and landing in air (docs/atmospheres.md stage D): the
// guidance a lander flies from a low orbit to a point on the ground of a world
// with air, and back up through it. Pure, DOM-free; SI units, float64.
// surfacepilot.ts flies a ship with it, through her own controls and the
// trim she holds in air (ship.ts setTrim), exactly as for airless landings.
//
// From orbit to the ground:
//   deorbit   a retrograde burn, planned as an ordinary manoeuvre node, sized
//             so she meets the entry interface (where the air's density is
//             ENTRY.rhoEI, 120 km at Earth) at a set flight-path angle, and
//             timed so the whole flight, coast and entry flown ahead with the
//             same integrator, ends over the site;
//   entry     a lifting entry: she holds her trim (base first, tilted for a
//             lift over drag of about 0.3) and steers range by the bank
//             angle, the lift vector rolled about her motion through the
//             air. Every few seconds a numerical predictor-corrector flies
//             the rest of the flight ahead (airflight.ts, the same steps as
//             the flight itself) and adjusts the bank's size so the predicted
//             end lands on the site; its sign is reversed, rolling at a
//             finite rate, when the crossrange grows past a deadband that
//             narrows as she closes. Slow (subsonic), she steers by bank
//             alone, the bank chosen all round the clock to put the end on
//             the site.
//   airbrake  the engine covers open and the drive lights base first into
//             the flow, at the height where a full burn (with the air still
//             helping) stops her above the site: explicit guidance to a gate
//             over the aim (as guideDescent's braking), its command less the
//             air's push, which helps it;
//   terminal  guideDescent's own near-vertical descent to touchdown, with the
//             air's push fed forward, and side speed against the turning
//             ground (the air turns with it: no winds; ENTRY.wind is zero).
//
// Up through air (guideAirAscent): straight up off the pad, a pitch-over
// into a gravity turn that holds her nose to her motion through the air
// (nose first: least drag and no side load), throttled to her axial g limit
// as her tanks empty, then out of the air on a steepened climb, a coast to
// apoapsis and the circularising burn. Losses (gravity, drag, steering) are
// whatever the flight gives; nothing is fudged.
import { elementsFromState, meanMotion, stateAt, vec3, type Vec3 } from './kepler';
import type { Body } from './system';
import { AIR_RULES, G0, airOf, density, scaleHeight, type Air, type AirTrim } from './aero';
import { MILD_AIR_SPEED } from './worldground';
import { NO_PUSH, airGridStep, flyAir, newSample, sampleAt, type AirCtx, type AirSample, type Attitude, type Skin } from './airflight';
import { bodyFrame, pointFrame, type Aim, type Gear } from './surface';

const D = Math.PI / 180;
const TAU = 2 * Math.PI;
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / (len(a) || 1));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const wrapPi = (x: number) => ((((x + Math.PI) % TAU) + TAU) % TAU) - Math.PI;

/** The guidance's settings. */
export const ENTRY = {
  /** Entry interface: where the air's density reaches this, kg/m^3 (Earth: about 120 km). */
  rhoEI: 2e-8,
  /** Flight-path angle at the entry interface from a low orbit, rad (fast worlds; slow ones steeper, entryAngle). */
  gamma: -1.5 * D,
  /** Bank flown in the plan (the deorbit's timing), rad from lift-up: margin both ways for the guidance (more bank costs load). */
  sigmaPlan: 35 * D,
  /** Bank solved every this many seconds (hypersonic) and when slow. */
  every: 4,
  everyLate: 2,
  /** Slower than this through the air, m/s, she steers by bank all round (the late solve). */
  vLate: 600,
  /** Fastest roll of the lift vector, rad/s. */
  rollRate: 15 * D,
  /** Shortest time between bank reversals, s. */
  reversalGap: 25,
  /** Share of full thrust the ignition height is worked out at (the rest is margin). */
  brakeShare: 0.8,
  /** The braking ends this high over the aim (feet), m, sinking at gateSpeed: guideDescent's terminal descent from there. */
  gate: 60,
  gateSpeed: 4,
  /** Load the guidance keeps under, g (her axial limit is AIR_RULES.gAxial). */
  gLimit: 3.6,
  /** Wind, m/s: none (the air turns with the ground). Recorded for the readout. */
  wind: 0,
  /**
   * The guidance's belief about the air's density, as a share of the truth
   * (1: it knows the air exactly). Tests set it off 1 to fly with a wrong model.
   */
  modelDensity: 1,
  /** On the climb, the pitch schedule hands over to the heat-floor climb this high, m. */
  turnTop: 10e3,
  /** The climb's heating floor allows this many times her leading skin's radiative limit (its heat capacity takes the rest). */
  climbHeat: 1,
};

/**
 * A climb to orbit through air keeps gentle on her (the owner, 2026-12-13:
 * "would plasma happen taking off?!"). Real launches climb out of the thick
 * of the air first and gain their speed above it, so on the way up there is
 * no glowing shock layer:
 *   heat   the nose's heating (Sutton-Graves) the climb holds under, W/m^2:
 *          under the shock layer's glow (render/reentrymath.ts SHEATH_ON,
 *          10 kW/m^2), so an ordinary climb never glows;
 *   q      the air's push a climb through thin air (guideAscent: Mars,
 *          Pluto, Triton...) holds under, Pa: half of what tears off
 *          deployed legs (AIR_RULES.tearQ). Through thick air (Earth, Venus's
 *          decks, Titan) the bottom of the air alone pushes harder than this
 *          at any speed worth climbing at, so there the legs come in first
 *          and the q is what the air gives (guideAirAscent);
 *   gearUp her legs come in this high over the ground, m, climbing, or
 *   gearQ  sooner, once the air presses on her with this share of tearQ
 *          (Titan's 1.5 bar does that a few tens of metres up).
 */
export const ASCENT_AIR = { heat: 8e3, q: 500, gearUp: 60, gearQ: 0.1 };

/**
 * The lowest height (m over the mean radius) a climb through this air may
 * be at moving at V m/s through it: over the heating floor (heatFloor) and,
 * when q is given, where the air's push is no more than q, Pa.
 */
/**
 * The fastest a climb may move through this air at height h (m over the
 * mean radius), m/s: its nose's heating at no more than heat.qMax and, when
 * q is given, the air's push at no more than q, Pa.
 */
export function ascentSpeedCap(heat: { air: Air; k: number; rn: number; qMax: number }, q: number | null, h: number): number {
  const rho = Math.max(1e-15, density(heat.air, h));
  const byHeat = Math.cbrt(heat.qMax / (heat.k * Math.sqrt(rho / heat.rn)));
  return q ? Math.min(byHeat, Math.sqrt((2 * q) / rho)) : byHeat;
}

/**
 * Through air, the throttle's share a climb may use moving at V m/s where
 * it may move at no more than `cap` (ascentSpeedCap): all of it under 85 %
 * (`from`) of the cap, easing to `hold` (what holds her up against gravity) at it.
 */
export function capShare(V: number, cap: number, hold: number, from = 0.85): number {
  return clamp(1 - (V - from * cap) / ((1 - from) * cap), Math.min(1, hold), 1);
}

export function ascentFloor(heat: { air: Air; k: number; rn: number; qMax: number }, q: number | null, V: number): number {
  const f = heatFloor(heat, V);
  return q && V > 0 ? Math.max(f, heightOfDensity(heat.air, (2 * q) / (V * V))) : f;
}

const MODEL = new WeakMap<Air, { k: number; air: Air }>();
const SCALED = new WeakMap<Air, { k: number; air: Air }>();
/** An air with every density scaled by k (rounded to 0.5 %, so the copy is reused). */
export function scaledAir(air: Air, k: number): Air {
  const kr = Math.round(k * 200) / 200;
  if (kr === 1) return air;
  const hit = SCALED.get(air);
  if (hit && hit.k === kr) return hit.air;
  const out = { ...air, lnRho: air.lnRho.map((x) => x + Math.log(kr)) };
  SCALED.set(air, { k: kr, air: out });
  return out;
}

/** The air the guidance predicts with: the real one, or one with every density scaled by ENTRY.modelDensity. */
export function modelAir(air: Air): Air {
  const k = ENTRY.modelDensity;
  if (k === 1) return air;
  const hit = MODEL.get(air);
  if (hit && hit.k === k) return hit.air;
  const out = { ...air, lnRho: air.lnRho.map((x) => x + Math.log(k)) };
  MODEL.set(air, { k, air: out });
  return out;
}

/**
 * Deep, slow air (docs/atmospheres.md, "Deep air"): a world whose orbital
 * speed at the ground is under MILD_AIR_SPEED (worldground.ts airSeverity
 * 'mild': Titan, and generated low-gravity worlds with thick air). Its air
 * reaches far up and she meets it slowly, so the flight down takes hours,
 * not minutes: the deorbit aims for a periapsis the air surely captures
 * (captureHeight), the predictions fly further ahead, and the bank is
 * solved at a cadence set by the time left (DEEP). Everything else (the
 * bank's predictor-corrector, the airbrake, the terminal descent) is the
 * same guidance as Earth's.
 */
export const DEEP = {
  /**
   * The deorbit's vacuum periapsis goes no higher than where a grazing pass
   * (her path through a column of air rho sqrt(2 pi r H)) meets this many
   * times her ballistic coefficient of air: her speed falls by e at 1, so 3
   * captures her with room for the bank to steer either way.
   */
  capture: 3,
  /** Bank solved no more often than every (time to go) times this, s: hypersonic, and slow (ENTRY.vLate). */
  everyShare: 1 / 600,
  everyShareLate: 1 / 200,
  /** While the air pushes her less than this, g, the bank is solved only every `quietEvery` s (nothing to steer with yet). */
  quietG: 0.005,
  quietEvery: 60,
  /** The climb: no faster than this share of her terminal speed through the thick of the air (climbCap). */
  climbCap: 1,
  /** The climb's pitch-over is stretched to, and the burn takes over at, the height where the air thins to this, kg/m^3 (Titan about 150 km). */
  climbRho: 3e-3,
  /** On the coast up through the air, the apoapsis is topped up when drag has taken this much off it, m. */
  apoSlack: 2000,
  /** The glide (glideSteer) flies this many times the glide ratio the miss needs, to close it early. */
  glideGain: 1.5,
};

/** Does this world have deep, slow air (see DEEP)? */
export function deepAir(body: Body): boolean {
  return !!airOf(body.def) && Math.sqrt(body.def.mu / body.def.radius) < MILD_AIR_SPEED;
}

/**
 * Height over the mean radius, m, of the lowest vacuum periapsis a deorbit
 * from a deep-air world's parking orbit aims for (DEEP.capture): where the
 * air column of a grazing pass, rho sqrt(2 pi r H), is DEEP.capture times
 * her ballistic coefficient (mass over hypersonic base-first drag area).
 * Titan, the Lighter (840 kg/m^2): about 170 km.
 */
export function captureHeight(ctx: AirCtx): number {
  const beta = ctx.mass / Math.max(1, ctx.shape.tail);
  const col = (h: number) => density(ctx.air, h) * Math.sqrt(TAU * (ctx.R + h) * scaleHeight(ctx.air, h));
  let lo = Math.max(0, ctx.air.h0), hi = ctx.air.top;
  if (col(lo) < DEEP.capture * beta) return lo;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (col(mid) > DEEP.capture * beta) lo = mid; else hi = mid;
  }
  return lo;
}

/** Retrograde delta-v at (r, v) to bring the vacuum periapsis down to radius rp, m/s (0 if it is already there). */
export function periapsisDv(r: Vec3, v: Vec3, mu: number, rp: number): number {
  const peri = (dv: number) => {
    const vm = len(v), v1 = mul(v, (vm - dv) / vm);
    const h = len(cross(r, v1)), E = dot(v1, v1) / 2 - mu / len(r);
    const a = -mu / (2 * E), e = Math.sqrt(Math.max(0, 1 + (2 * E * h * h) / (mu * mu)));
    return E < 0 ? a * (1 - e) : (h * h) / mu / (1 + e);
  };
  if (peri(0) <= rp) return 0;
  let lo = 0, hi = len(v);
  for (let k = 0; k < 60; k++) {
    const m = (lo + hi) / 2;
    if (peri(m) > rp) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

/**
 * The deorbit's retrograde delta-v from (r, v): to meet the entry interface
 * at entryAngle; on a deep-air world, at least enough to bring the vacuum
 * periapsis down to captureHeight (the entry angle at an interface 700 km up
 * would only graze it).
 */
export function deorbitDvFor(body: Body, ctx: AirCtx, r: Vec3, v: Vec3): number {
  const mu = body.def.mu;
  const dv = deorbitDv(r, v, mu, body.def.radius + entryInterface(ctx.air), entryAngle(body));
  if (!deepAir(body)) return dv;
  return Math.max(dv, periapsisDv(r, v, mu, body.def.radius + captureHeight(ctx)));
}

/** A world's entry interface height over its mean radius, m. */
export function entryInterface(air: Air): number {
  let h = air.top;
  while (h > air.h0 && density(air, h) < ENTRY.rhoEI) h -= 500;
  return h;
}

/** Flight-path angle to aim for at the entry interface, rad: -1.5 deg from a fast orbit; slow worlds (Titan) steeper, the air being deep and the speed low. */
export function entryAngle(body: Body): number {
  const vc = Math.sqrt(body.def.mu / body.def.radius);
  return vc > 5000 ? ENTRY.gamma : vc > 3000 ? -3 * D : -6 * D;
}

/**
 * Her trim for a lift vector `sigma` rad from straight up (positive: rolled
 * to the right of her motion), at `alpha` off base-first. A base-first body's
 * lift points opposite to the side its base tilts towards (aero.ts: the
 * face's force is along her axis), so aero.ts's bank is sigma + pi.
 */
export const liftTrim = (alpha: number, sigma: number): AirTrim => ({ mode: 'belly', alpha, bank: sigma + Math.PI });

/** Her trim angle for a lift over drag, rad (the face's force is square to it: L/D = tan alpha, less a little friction). */
export const trimAlpha = (ld: number) => Math.atan(ld) + 1.5 * D;

/** Where a flight flown ahead ends. */
export interface EntryEnd {
  /** low: down to where the airbrake would light; ground: into the ground first; out: back out of the air; time: still going. */
  end: 'low' | 'ground' | 'out' | 'time';
  t: number;
  r: Vec3;
  v: Vec3;
  peakG: number;
  peakHeat: number;
  steps: number;
}

/** Height over the aim's ground at which the airbrake must light, for a fall at `fall` m/s with the air's push `aD` m/s^2 now (proportional to speed squared), net drive `b` = share A - g. */
export function brakeHeight(fall: number, aD: number, b: number, gate = ENTRY.gate): number {
  if (!(fall > 0)) return gate;
  if (!(b > 0)) return Infinity;
  const c = aD / (fall * fall);
  const stop = c > 1e-12 ? Math.log((b + c * fall * fall) / b) / (2 * c) : (fall * fall) / (2 * b);
  return gate + stop + 1.5 * fall; // 1.5 s for the nose to settle and the drive to come up
}

/** Half an orbit's period from (r, v), s (0 unbound): the longest coast down to the air from a parking orbit. */
function coastTime(mu: number, r: Vec3, v: Vec3): number {
  const E = dot(v, v) / 2 - mu / len(r);
  if (!(E < 0)) return 0;
  const a = -mu / (2 * E);
  return Math.PI * Math.sqrt((a * a * a) / mu);
}

/**
 * Fly her ahead, unpowered, holding a lift vector `sigma` from up at `alpha`,
 * from (r, v, t) until she is down to where the airbrake would light (over
 * the aim's ground, `aimRadius`), meets the ground, climbs back out, or tMax.
 * `brakeAccel`: her drive's full push then (for the ignition height); `gear`
 * the feet's drop from her origin. The final state is interpolated to the
 * ignition height.
 */
export function flyEntry(
  ctx: AirCtx, alpha: number, sigma: number, r0: Vec3, v0: Vec3, t0: number,
  o: { aimRadius: number; brakeAccel: number; feet: number; tMax?: number; coarse?: boolean; maxSteps?: number; gate?: number },
): EntryEnd {
  const att: Attitude = { trim: liftTrim(alpha, sigma), q: [0, 0, 0, 1] };
  const r = { ...r0 }, v = { ...v0 };
  let t = t0;
  const tMax = o.tMax ?? t0 + 4 * 3600 + coastTime(ctx.mu, r0, v0), maxSteps = o.maxSteps ?? 20000;
  const s = newSample();
  sampleAt(ctx, att, NO_PUSH, r, v, s);
  const top = ctx.air.top, Rm = ctx.R;
  let peakG = 0, peakHeat = 0, steps = 0;
  const pr = vec3(), pv = vec3();
  let pt = t, pmargin = Infinity;
  const margin = (smp: AirSample, rm: number) => {
    // Height of the feet over the aim's ground, less the airbrake's height for this fall.
    const hFeet = rm - o.aimRadius - o.feet;
    const g = ctx.mu / (rm * rm);
    const fall = Math.max(0, -smp.vUp);
    const aD = Math.hypot(smp.accel.x, smp.accel.y, smp.accel.z);
    // Still slowing (the air's push over her weight): the air will take her down to its terminal speed first.
    if (aD > 1.05 * g && hFeet > 3000) return Infinity;
    return hFeet - brakeHeight(fall, Math.min(aD, 3 * g), ENTRY.brakeShare * o.brakeAccel - g, o.gate ?? ENTRY.gate);
  };
  let end: EntryEnd['end'] = 'time';
  while (t < tMax && steps < maxSteps) {
    Object.assign(pr, r); Object.assign(pv, v); pt = t;
    const rm0 = Math.hypot(r.x, r.y, r.z);
    const clearance = rm0 - o.aimRadius < 30e3 ? rm0 - o.aimRadius : null;
    const dt = airGridStep(ctx, att, NO_PUSH, r, v, t, tMax, s, { coarse: o.coarse, clearance });
    t += dt;
    steps++;
    sampleAt(ctx, att, NO_PUSH, r, v, s);
    peakG = Math.max(peakG, Math.hypot(s.gAxial, s.gLateral));
    peakHeat = Math.max(peakHeat, s.heat.tail, s.heat.belly, s.heat.side, s.heat.nose);
    const rm = Math.hypot(r.x, r.y, r.z);
    if (rm - Rm > top && s.vUp > 0) { end = 'out'; break; }
    // Only once below the thick of it (the airbrake is never lit high up).
    const m = rm - o.aimRadius < 40e3 ? margin(s, rm) : Infinity;
    if (m <= 0) {
      const f = Number.isFinite(pmargin) && pmargin > m ? pmargin / (pmargin - m) : 1;
      r.x = pr.x + f * (r.x - pr.x); r.y = pr.y + f * (r.y - pr.y); r.z = pr.z + f * (r.z - pr.z);
      v.x = pv.x + f * (v.x - pv.x); v.y = pv.y + f * (v.y - pv.y); v.z = pv.z + f * (v.z - pv.z);
      t = pt + f * (t - pt);
      end = 'low';
      break;
    }
    pmargin = m;
    if (rm <= o.aimRadius) { end = 'ground'; break; }
  }
  return { end, t, r, v, peakG, peakHeat, steps };
}

/**
 * How far a flown-ahead end misses the aim, m along the ground: `down`
 * beyond it (positive: long) along `track` (a unit direction, tangent at
 * the aim: the way she is going), `cross` to the right of it.
 */
export function missOf(body: Body, aim: Aim, e: { t: number; r: Vec3 }, track: Vec3): { down: number; cross: number } {
  const a = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, e.t).up;
  const p = unit(e.r);
  const c = clamp(dot(p, a), -1, 1);
  const tang = sub(p, mul(a, c));
  const tl = len(tang);
  const m = tl > 1e-12 ? mul(tang, (Math.acos(c) * aim.groundRadius) / tl) : vec3();
  const tr = unit(sub(track, mul(a, dot(track, a))));
  const right = cross(tr, a);
  return { down: dot(m, tr), cross: dot(m, right) };
}

/** The way she is going, as seen from the aim: tangent at the aim along the great circle from her ground point through it (or, close in, her ground speed's way). */
export function trackAt(body: Body, aim: Aim, t: number, r: Vec3, v: Vec3): Vec3 {
  const fr = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, t);
  const a = fr.up, c = unit(r);
  const away = sub(mul(a, dot(c, a)), c);
  if (len(away) * aim.groundRadius > 30e3) return unit(away);
  const rel = sub(v, cross(fr.w, r));
  const h = sub(rel, mul(a, dot(rel, a)));
  return len(h) > 1 ? unit(h) : unit(away);
}

// ---------------------------------------------------------------- deorbit

/** The flight-path angle at radius rEI after an impulse taking dv off her speed (retrograde) at (r, v), rad (0 if she would not reach it). */
function gammaAt(r: Vec3, v: Vec3, mu: number, rEI: number, dv: number): number {
  const vm = len(v);
  const v1 = mul(v, (vm - dv) / vm);
  const h = len(cross(r, v1));
  const E = (dot(v1, v1)) / 2 - mu / len(r);
  const vE2 = 2 * (E + mu / rEI);
  if (!(vE2 > 0)) return -Math.PI / 2;
  const c = h / (rEI * Math.sqrt(vE2));
  return c >= 1 ? 0 : -Math.acos(c);
}

/** Retrograde delta-v at (r, v) to meet radius rEI at flight-path angle gamma, m/s. */
export function deorbitDv(r: Vec3, v: Vec3, mu: number, rEI: number, gamma: number): number {
  let lo = 0, hi = len(v);
  for (let k = 0; k < 60; k++) {
    const m = (lo + hi) / 2;
    if (gammaAt(r, v, mu, rEI, m) > gamma) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

/** A deorbit burn: when, its delta-v (system axes), and what flying the whole way ahead gives. */
export interface DeorbitPlan {
  t: number;
  dv: Vec3;
  /** Where and when the flight ahead ends (at the airbrake's height). */
  end: EntryEnd;
  /** The aim's distance from the orbit's plane at that time, rad. */
  offPlane: number;
}

/** The vehicle as the entry guidance needs it. */
export interface EntryVehicle {
  ctx: AirCtx;
  alpha: number;
  /** Her drive's full push at the bottom (her mass then), m/s^2. */
  brakeAccel: number;
  /** Feet's drop from her origin, m. */
  feet: number;
}

/**
 * Plan the deorbit from a state on a low orbit: the retrograde burn that
 * meets the entry interface at entryAngle, at the time that brings the end
 * of the flight (flown ahead at ENTRY.sigmaPlan) over the aim. `after`:
 * the earliest burn time. Iterates on the burn time (the aim turns with the
 * body meanwhile).
 */
export function planDeorbit(body: Body, aim: Aim, veh: EntryVehicle, s: { t: number; r: Vec3; v: Vec3 }, after: number): DeorbitPlan {
  const mu = body.def.mu, air = veh.ctx.air;
  const rEI = body.def.radius + entryInterface(air);
  const gamma = entryAngle(body);
  const deep = deepAir(body);
  const el = elementsFromState(s.r, s.v, mu, s.t);
  const n = unit(cross(s.r, s.v));
  const w0 = el.e < 1 ? meanMotion(el.a, mu) : len(cross(s.r, s.v)) / dot(s.r, s.r);
  const wBody = bodyFrame(body, s.t).w;
  // The aim's own motion along her orbit's plane, rad/s (the body turns under it).
  const wRel = Math.max(1e-6, w0 - dot(wBody, n));
  let tb = after;
  let best: DeorbitPlan | null = null;
  for (let k = 0; k < 8; k++) {
    const r = vec3(), v = vec3();
    stateAt(el, mu, tb, r, v);
    const dvm = deep ? deorbitDvFor(body, veh.ctx, r, v) : deorbitDv(r, v, mu, rEI, gamma);
    const dv = mul(unit(v), -dvm);
    const v1 = add(v, dv);
    const e = flyEntry(veh.ctx, veh.alpha, ENTRY.sigmaPlan, r, v1, tb, { aimRadius: aim.groundRadius, brakeAccel: veh.brakeAccel, feet: veh.feet, coarse: true, gate: aim.gate });
    const a = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, e.t).up;
    const e1 = unit(r), e2 = cross(n, e1);
    const thEnd = Math.atan2(dot(e.r, e2), dot(e.r, e1));
    const thAim = Math.atan2(dot(a, e2), dot(a, e1));
    const err = wrapPi(thAim - thEnd);
    const offPlane = Math.asin(clamp(dot(a, n), -1, 1));
    best = { t: tb, dv, end: e, offPlane };
    // Positive: the aim lies beyond where she comes down: burn later.
    let shift = err / wRel;
    if (tb + shift < after) shift += TAU / wRel;
    if (Math.abs(shift) < 0.5) break;
    tb += shift;
  }
  return best!;
}

// ---------------------------------------------------------------- the bank

/** The bank guidance's state (save it as it is). */
export interface BankState {
  /** Bank commanded and flown now, rad from lift-up (signed: positive rolled right). */
  cmd: number;
  now: number;
  /** When the bank was last solved, and the last reversal. */
  solved: number;
  reversed: number;
  reversals: number;
  /** The last prediction's miss, m, and how it ended. */
  down: number;
  cross: number;
  end: EntryEnd['end'] | '';
  /** Predicted peaks, g and W/m^2. */
  peakG: number;
  peakHeat: number;
  /** When the last prediction ended (the airbrake's ignition), s. */
  tEnd?: number;
}

export const newBank = (sigma = ENTRY.sigmaPlan): BankState => ({ cmd: sigma, now: sigma, solved: -Infinity, reversed: -Infinity, reversals: 0, down: NaN, cross: NaN, end: '', peakG: 0, peakHeat: 0 });

/**
 * Solve the bank from a state in the air (or about to enter it): hypersonic,
 * the bank's size by the secant method on the downrange miss (more lift up,
 * longer), its sign kept but reversed when the crossrange passes a deadband
 * that narrows as she closes; slow (under ENTRY.vLate through the air), the
 * bank chosen all round to bring the end, carried on by her remaining
 * drift, nearest the aim. Mutates b.cmd and the miss figures.
 */
export function solveBank(body: Body, aim: Aim, veh: EntryVehicle, s: { t: number; r: Vec3; v: Vec3 }, b: BankState): void {
  const fly = (sig: number) => flyEntry(veh.ctx, veh.alpha, sig, s.r, s.v, s.t, { aimRadius: aim.groundRadius, brakeAccel: veh.brakeAccel, feet: veh.feet, coarse: true, gate: aim.gate });
  const fr = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, s.t);
  const rel = sub(s.v, cross(fr.w, s.r));
  const V = len(rel);
  b.solved = s.t;
  const record = (e: EntryEnd, m: { down: number; cross: number }) => {
    b.down = m.down; b.cross = m.cross; b.end = e.end; b.peakG = e.peakG; b.peakHeat = e.peakHeat; b.tEnd = e.t;
  };
  if (V < ENTRY.vLate) {
    // Slow: all round. The end's own drift (her ground speed there) carries her on while the airbrake works.
    const missAt = (sig: number) => {
      const e = fly(sig);
      const fe = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, e.t);
      const u = sub(e.v, cross(fe.w, e.r));
      const h = sub(u, mul(fe.up, dot(u, fe.up)));
      const fall = Math.max(1, -dot(u, fe.up));
      const carry = mul(h, (0.5 * (e.r.x * fe.up.x + e.r.y * fe.up.y + e.r.z * fe.up.z - aim.groundRadius)) / fall);
      const p = add(e.r, carry);
      const tr = unit(rel);
      const m = missOf(body, aim, { t: e.t, r: p }, len(sub(rel, mul(fe.up, dot(rel, fe.up)))) > 1 ? tr : fe.north);
      return { e, m, d: Math.hypot(m.down, m.cross) };
    };
    let best = { sig: b.cmd, ...missAt(b.cmd) };
    for (let k = 0; k < 12; k++) {
      const sig = -Math.PI + (k + 0.5) * (TAU / 12);
      const x = missAt(sig);
      if (x.d < best.d) best = { sig, ...x };
    }
    // Refine about the best (a few halvings of the step).
    let step = TAU / 24;
    for (let k = 0; k < 4; k++) {
      for (const sig of [best.sig - step, best.sig + step]) {
        const x = missAt(sig);
        if (x.d < best.d) best = { sig, ...x };
      }
      step /= 2;
    }
    b.cmd = wrapPi(best.sig);
    record(best.e, best.m);
    return;
  }
  const track = trackAt(body, aim, s.t, s.r, s.v);
  let sign = b.cmd < 0 ? -1 : 1;
  const at = (sig: number) => {
    const e = fly(sig);
    return { e, m: missOf(body, aim, e, track) };
  };
  const value = (x: { e: EntryEnd; m: { down: number } }) => (x.e.end === 'out' ? 5e6 : x.m.down);
  // The sign first: reversed when her lateral drift (the crossrange midway between the two signs)
  // has carried her past the aim, on the side she is lifting to, by more than a deadband that narrows as she closes.
  const mag0 = Math.abs(b.cmd);
  const toGo = Math.acos(clamp(dot(unit(s.r), fr.up), -1, 1)) * aim.groundRadius;
  if (mag0 > 2 * D) {
    const xs = at(sign * mag0), xo = at(-sign * mag0);
    const neutral = (xs.m.cross + xo.m.cross) / 2;
    const deadband = clamp(0.012 * toGo, 300, 20e3);
    if (sign * neutral > deadband && s.t - b.reversed >= ENTRY.reversalGap) {
      sign = -sign;
      b.reversed = s.t;
      b.reversals++;
    }
  }
  // The size: |bank| in [0, pi], longer with less (lift up): a bracketed secant on the downrange miss.
  const gOk = (y: { e: EntryEnd }) => y.e.peakG <= ENTRY.gLimit;
  let lo = 0, hi = Math.PI;
  let m = mag0, x = at(sign * m), f = value(x);
  let mPrev = NaN, fPrev = NaN;
  const tol = Math.max(150, 0.002 * Math.abs(f));
  for (let k = 0; k < 8 && Math.abs(f) > tol; k++) {
    if (f > 0) lo = m; else hi = m;
    // Long, and already at the load limit: no more bank (the late steering takes what is left).
    if (f > 0 && !gOk(x)) break;
    let next = Number.isFinite(fPrev) && fPrev !== f ? m - (f * (m - mPrev)) / (f - fPrev) : m + (f > 0 ? 0.15 : -0.15);
    if (!(next > lo && next < hi)) next = (lo + hi) / 2;
    mPrev = m; fPrev = f;
    m = next; x = at(sign * m); f = value(x);
  }
  if (!gOk(x)) {
    // Too hard a pull: back off (more lift up) to the most the load allows.
    let a = 0, bnd = m, xa = at(0);
    for (let k = 0; k < 6; k++) {
      const mid = (a + bnd) / 2, xm = at(sign * mid);
      if (gOk(xm)) { a = mid; xa = xm; } else bnd = mid;
    }
    m = a; x = xa;
  }
  b.cmd = sign * m;
  record(x.e, x.m);
}

/** The glide's command (glideSteer). */
export interface GlideCommand {
  /** Lift vector from up, rad (as BankState.cmd), and the trim angle that gives the lift wanted, rad. */
  sigma: number;
  alpha: number;
  /** Time to the airbrake's height, s, and where she would come down drifting as she is: m east and north of the aim. */
  tgo: number;
  missE: number;
  missN: number;
}

/**
 * Slow, deep in the air (deep air, under ENTRY.vLate): she falls near her
 * terminal speed, steeply, and her lift is a push across the ground in
 * whatever way she rolls it. Across the ground, drag damps any drift in
 * V / (drag) seconds (some 20 s on Titan near the ground), so her ground
 * speed settles at her lift over drag times her fall: she glides at that
 * ratio. So no predictor: an explicit glide law, every tick.
 *   drift       where she would come down as she is going: her ground
 *               speed carried on for its damping time;
 *   lift        rolled to point the push at the aim (the bank, on the same
 *               axes as aero.ts trimAxes), and only as strong as wanted:
 *               the glide ratio that covers the drift's miss in the height
 *               left (a little more, to close early), up to ldMax, as a
 *               trim angle (trimAlpha);
 *   time to go  the fall to the airbrake's height at the terminal speed,
 *               which grows as the air thins with height (her fall now,
 *               scaled by the square root of the density ratio): for the
 *               readout.
 * `drag` is the air's push now (system axes, m/s^2), `air` the guidance's
 * model air, `stop` the height over the aim's ground where the glide ends.
 */
export function glideSteer(body: Body, aim: Aim, air: Air, s: { t: number; r: Vec3; v: Vec3 }, drag: Vec3, stop: number, ldMax = 0.3): GlideCommand {
  const fr = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, s.t);
  const d = sub(s.r, fr.origin), rel = sub(s.v, cross(fr.w, s.r));
  const pE = dot(d, fr.east), pN = dot(d, fr.north), hAim = dot(d, fr.up);
  const uE = dot(rel, fr.east), uN = dot(rel, fr.north), fall = Math.max(1, -dot(rel, fr.up));
  const V = len(rel), aD = Math.max(1e-6, len(drag));
  // Time to go: the fall's speed scales as 1 / sqrt(density) (terminal), integrated down to `stop`.
  const R = body.def.radius, ground = aim.groundRadius - R;
  const h0 = len(s.r) - R, rho0 = density(air, h0);
  let tgo = 0;
  const n = 40, span = Math.max(1, hAim - stop);
  for (let i = 0; i < n; i++) {
    const h = ground + stop + (span * (i + 0.5)) / n;
    tgo += span / n / (fall * Math.sqrt(rho0 / Math.max(1e-12, density(air, h))));
  }
  tgo = Math.max(tgo, 1);
  // Her drift: the ground speed she has, damped by drag in V / aD.
  const carry = Math.min(V / aD, tgo);
  const missE = pE + uE * carry, missN = pN + uN * carry;
  // The push across the ground wanted: toward the aim (system axes).
  const want = add(mul(fr.east, -missE), mul(fr.north, -missN));
  // Lift lies square to her motion through the air: the part of the push it can give, on trimAxes' axes.
  const u = V > 1e-6 ? mul(rel, 1 / V) : mul(fr.up, -1);
  const up = unit(s.r);
  let l = sub(up, mul(u, dot(up, u)));
  if (len(l) < 1e-9) {
    const a = Math.abs(u.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0);
    l = sub(a, mul(u, dot(a, u)));
  }
  l = unit(l);
  const side = cross(u, l);
  const wp = sub(want, mul(u, dot(want, u)));
  const sigma = Math.atan2(dot(wp, side), dot(wp, l));
  const ld = clamp((DEEP.glideGain * Math.hypot(missE, missN)) / span, 0, ldMax);
  return { sigma, alpha: trimAlpha(ld), tgo, missE, missN };
}

/** Roll the flown bank toward the command at ENTRY.rollRate over dt (the short way round). */
export function rollBank(b: BankState, dt: number): void {
  const d = wrapPi(b.cmd - b.now), step = ENTRY.rollRate * dt;
  b.now = Math.abs(d) <= step ? b.cmd : wrapPi(b.now + Math.sign(d) * step);
}

// ---------------------------------------------------------------- the airbrake

/**
 * The airbrake, base first into the flow (her engines' covers open): down to
 * a gate ENTRY.gate over the aim (feet), sinking at ENTRY.gateSpeed.
 *   vertical    the deceleration that brings her fall to the gate speed in
 *               the height left, (v^2 - v_gate^2) / 2h: a suicide burn with
 *               feedback, so the air's push, which falls as she slows, is
 *               met as it goes;
 *   across      zero-effort-miss guidance onto the aim over the same time to
 *               go, her lean no more than 20 deg;
 * the air's push now (`drag`, system axes, m/s^2) taken off what the drive
 * must give. Everything against the ground, which the air turns with.
 */
export function guideAirBrake(body: Body, aim: Aim, gear: Gear, A: number, s: { t: number; r: Vec3; v: Vec3; nose?: Vec3 }, drag: Vec3): { dir: Vec3; throttle: number; tgo: number; hGate: number; need: number } {
  const fr = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, s.t);
  const d = sub(s.r, fr.origin), rel = sub(s.v, cross(fr.w, s.r));
  // A side approach (Aim.side): the gate is over the point beside, not over the aim.
  const via = aim.side?.via ?? { x: 0, y: 0 };
  const p = vec3(dot(d, fr.east) - via.x, dot(d, fr.north) - via.y, dot(d, fr.up));
  const u = vec3(dot(rel, fr.east), dot(rel, fr.north), dot(rel, fr.up));
  const dl = vec3(dot(drag, fr.east), dot(drag, fr.north), dot(drag, fr.up));
  const g = body.def.mu / dot(s.r, s.r);
  const hGate = p.z - gear.foot - (aim.gate ?? ENTRY.gate);
  const fall = Math.max(0, -u.z), gs = ENTRY.gateSpeed;
  const h = Math.max(1, hGate);
  const decel = fall > gs ? (fall * fall - gs * gs) / (2 * h) : (gs - fall) / 2;
  const tgo = Math.max(1, (2 * h) / Math.max(fall + gs, 1));
  const aZ = decel + g - dl.z;
  // Across: ZEM/ZEV to the aim (position and speed zero) in tgo.
  let aE = (6 * (-p.x - u.x * tgo)) / (tgo * tgo) + (2 * -u.x) / tgo - dl.x;
  let aN = (6 * (-p.y - u.y * tgo)) / (tgo * tgo) + (2 * -u.y) / tgo - dl.y;
  const aH = Math.hypot(aE, aN), lim = Math.tan(20 * D) * Math.max(aZ, 0.1);
  if (aH > lim) { aE *= lim / aH; aN *= lim / aH; }
  const aL = vec3(aE, aN, Math.max(aZ, 0.05));
  const a = add(add(mul(fr.east, aL.x), mul(fr.north, aL.y)), mul(fr.up, aL.z));
  const dir = unit(a);
  // The throttle for the vertical need along the nose as it points (a swinging nose never lets her drop).
  const lift = s.nose ? Math.max(0.5, dot(s.nose, fr.up)) : aL.z / len(aL);
  const thr = clamp(aL.z / lift / A, 0, 1);
  return { dir, throttle: thr, tgo, hGate, need: aZ };
}

// ---------------------------------------------------------------- ascent

/** The air ascent's plan. */
export interface AirAscentPlan {
  body: Body;
  /** Unit normal of the orbit's plane (fixed at lift-off), system axes. */
  normal: Vec3;
  /** Radius of the round orbit to reach, m. */
  radius: number;
  groundRadius: number;
  /** Straight up this far before pitching over, m. */
  rise: number;
  /** The pitch-over: the climb tipped this far from the vertical, rad, then a gravity turn. */
  kick: number;
  /** Axial load she is throttled to, g. */
  gMax: number;
  /**
   * Her leading face's heating limit: the climb stays high enough for its
   * speed that Sutton-Graves heating on it (nose radius rn, gas constant k)
   * is under qMax, W/m^2 (the skin's radiative equilibrium at its limit).
   */
  heat?: { air: Air; k: number; rn: number; qMax: number };
  /**
   * Deep air (DEEP; absent elsewhere): the climb through the thick of it at
   * no more than `cap` times her terminal speed there (drag k rho V^2 equal
   * to her weight: the speed at which gravity and drag losses together are
   * least, the sum 2 g / V_t a metre), nose first; pitched over on a schedule
   * stretched to the height `top` where the air thins to DEEP.climbRho, and
   * handed to the burn there; on the coast to apoapsis through the upper
   * air, the apoapsis topped up as drag wears it down.
   */
  deep?: { k: number; cap: number; top: number };
  /**
   * From aloft (a floating station's deck, sim/aerostat.ts): the pitch
   * schedule hands over to the burn this high over the launch point, m,
   * in place of ENTRY.turnTop (absent: ENTRY.turnTop, from the ground).
   */
  turnTop?: number;
  /**
   * Her drag area nose first (subsonic) over twice her mass at lift-off,
   * m^2/kg: with it the climb knows when it is drag-bound (dragBound) and
   * goes straight up. Absent (older saves): never.
   */
  drag?: number;
}

/**
 * Is the climb drag-bound here: her terminal speed nose first V_t so low
 * against the air's scale height H that a path leaned over falls faster than
 * the air thins (g H / V_t^2 over AIR_DRAG_BOUND)? Then the crossflow on her
 * hull takes all her nose can lead by, and only a climb straight up gets her
 * through. Earth, the Lighter: about 1.3 at the ground (not bound); a 1 g
 * world with two and a half times Earth's air: about 3.
 */
export function dragBound(p: AirAscentPlan, h: number, g: number): boolean {
  const air = airOf(p.body.def);
  if (!p.drag || !air || g <= 0) return false;
  const rho = density(air, h);
  if (!(rho > 0)) return false;
  const vt2 = g / (p.drag * rho);
  return (g * scaleHeight(air, h)) / vt2 > AIR_DRAG_BOUND;
}

/** Her terminal speed nose first at height h, m/s (k: drag area over twice her mass, m^2/kg). */
export function climbCap(p: AirAscentPlan, h: number, g: number): number {
  const air = airOf(p.body.def);
  if (!p.deep || !air) return Infinity;
  return p.deep.cap * Math.sqrt(g / (p.deep.k * Math.max(1e-12, density(air, h))));
}

/**
 * Delta-v a climb from the ground to a round orbit of radius `orbit` takes
 * through deep air (DEEP), m/s, for a ship of drag area over twice her mass
 * k (nose first, subsonic): her terminal-speed climb through the thick of
 * it costs 2 g / V_t a metre (her weight and the drag, equal), summed up to
 * where the burn takes over; then the orbit's speed there, the climb on to
 * the orbit and the circularising, with a share for steering and the drag
 * still met above (measured: Titan, the Lighter, about 5.5 km/s against 5.6
 * estimated; deepair.test.ts).
 */
export function deepClimbNeed(body: Body, k: number, orbit: number): number {
  const air = airOf(body.def);
  if (!air) return 0;
  const mu = body.def.mu, R = body.def.radius;
  const top = heightOfDensity(air, DEEP.climbRho);
  let loss = 0;
  const dh = Math.max(100, top / 400);
  for (let h = dh / 2; h < top; h += dh) {
    const g = mu / ((R + h) * (R + h));
    loss += (2 * g / (DEEP.climbCap * Math.sqrt(g / (k * density(air, h))))) * dh;
  }
  // From the top of the thick air: the speed of a transfer to the orbit's height, and the circularising there.
  const r1 = R + top, a = (r1 + orbit) / 2;
  const transfer = Math.sqrt(mu * (2 / r1 - 1 / a));
  const circ = Math.sqrt(mu / orbit) - Math.sqrt(mu * (2 / orbit - 1 / a));
  return 1.25 * (loss + transfer + circ) + 100;
}

/** What the air would do to her on the way down (entryCheck). */
export interface EntryCheck {
  /** Why the autopilot will not take her down, or null. */
  refusal: string | null;
  /** How the flight ahead ended, its length, s, peaks (g, W/m^2, Pa), her hull at the end and her speed at the ground, m/s. */
  end: string;
  duration: number;
  peakG: number;
  peakHeat: number;
  peakQ: number;
  hull: number;
  ground: number;
}

/**
 * Can she come down through this air at all? The physics, not a list: from
 * her orbit (r, v at t), the deorbit the guidance would fly (deorbitDvFor),
 * then the whole flight to the ground flown ahead at the plan's bank
 * (ENTRY.sigmaPlan), her skin and hull followed as the ship takes them
 * (airflight.ts flyAir: heating, ablation, load damage). Refused if she
 * would be lost or hurt (heat or load), if the load passes her axial limit,
 * if she would skip back out, or if she meets the ground faster than her
 * drive can stop in the last of the air. Its figures are the flight's.
 */
export function entryCheck(body: Body, ctx: AirCtx, alpha: number, skin: Skin, s: { t: number; r: Vec3; v: Vec3 }, accel: number): EntryCheck {
  const name = body.def.name;
  const rm = len(s.r);
  const inAir = rm - ctx.R < ctx.air.top;
  const dv = inAir ? 0 : deorbitDvFor(body, ctx, s.r, s.v);
  const v1 = mul(s.v, (len(s.v) - dv) / len(s.v));
  const att: Attitude = { trim: liftTrim(alpha, ENTRY.sigmaPlan), q: [0, 0, 0, 1] };
  const pass = flyAir(ctx, att, s.r, v1, s.t, { coarse: true, skin, hull: 1, tMax: s.t + 2 * (4 * 3600 + coastTime(ctx.mu, s.r, v1)) });
  const V = len(sub(pass.v, cross(ctx.w, pass.r)));
  const g = body.def.mu / (ctx.R * ctx.R);
  const out: EntryCheck = { refusal: null, end: pass.end, duration: pass.t - s.t, peakG: pass.peak.g, peakHeat: pass.peak.heat, peakQ: pass.peak.q, hull: pass.hull, ground: V };
  const kw = (pass.peak.heat / 1e3).toFixed(0), at = (pass.peak.heatAlt / 1e3).toFixed(0);
  if (pass.end === 'wreck') out.refusal = `She would not survive ${name}'s air: ${kw} kW/m² at ${at} km and ${pass.peak.g.toFixed(1)} g on the way down would burn or break her up`;
  else if (pass.hull < 0.98) out.refusal = `${name}'s air would hurt her: ${kw} kW/m² at ${at} km and ${pass.peak.g.toFixed(1)} g on the way down would cost ${((1 - pass.hull) * 100).toFixed(0)}% of her hull${skin.abl > 0 ? '' : ' (her ablative shield is worn through: a yard re-lines it)'}`;
  else if (pass.peak.g > AIR_RULES.gAxial) out.refusal = `${name}'s air would brake her at ${pass.peak.g.toFixed(1)} g, more than the ${AIR_RULES.gAxial} g she is built for`;
  else if (pass.end === 'out') out.refusal = `${name}'s air is too thin to hold her: she would skip back out of it`;
  else if (pass.end !== 'ground') out.refusal = `${name}'s air is too thin to bring her down in time: still ${((len(pass.r) - ctx.R) / 1e3).toFixed(0)} km up after ${((pass.t - s.t) / 3600).toFixed(0)} h`;
  else if (accel <= g || (V * V) / (2 * (accel - g)) > 30e3) out.refusal = `${name}'s air is too thin to slow her: she would meet the ground at ${V.toFixed(0)} m/s, more than her drive can stop`;
  return out;
}

/** Height where a world's air thins to density rho, m (its top if it never does). */
export function heightOfDensity(air: Air, rho: number): number {
  let lo = air.h0, hi = air.top;
  if (density(air, lo) <= rho) return lo;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (density(air, mid) > rho) lo = mid; else hi = mid;
  }
  return hi;
}

/**
 * The lowest height at which a face of nose radius rn, at speed V through
 * the air, heats at no more than qMax (Sutton-Graves, convective), m.
 */
export function heatFloor(h: { air: Air; k: number; rn: number; qMax: number }, V: number): number {
  const rhoMax = h.rn * Math.pow(h.qMax / (h.k * V * V * V), 2);
  let lo = h.air.h0, hi = h.air.top;
  if (density(h.air, lo) <= rhoMax) return lo;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (density(h.air, mid) > rhoMax) lo = mid; else hi = mid;
  }
  return hi;
}

export type AirAscentPhase = 'rise' | 'kick' | 'turn' | 'burn' | 'coast' | 'circularise' | 'orbit';

/** The air ascent's command: a direction for her nose and a throttle. */
export interface AirAscentCommand {
  dir: Vec3;
  throttle: number;
  phase: AirAscentPhase;
  status: string;
  wait: number;
}

/**
 * Up through air to a round orbit (see the file's head):
 *   rise    straight up to `rise` m, full thrust (throttled to gMax);
 *   kick    the climb tipped toward the orbit's way until her motion
 *           through the air is `kick` off the vertical;
 *   turn    nose held along her motion through the air (a gravity turn);
 *   burn    above the thick of the air (dynamic pressure under 1 kPa and
 *           falling): steered as guideAscent does, the climb rate held up
 *           while the apoapsis grows, cut once it reaches the target;
 *   coast, circularise   as guideAscent.
 * `accel` is her full push now (her tanks empty as she climbs); `airAccel`
 * the air's push (m/s^2) for the throttle's g limit.
 */
export function guideAirAscent(p: AirAscentPlan, phase: AirAscentPhase, s: { t: number; r: Vec3; v: Vec3; nose?: Vec3 }, accel: number, q: number, airAlong: number): AirAscentCommand {
  const mu = p.body.def.mu;
  const rm = len(s.r), up = unit(s.r), n = p.normal;
  const pro = unit(cross(n, up));
  const fr = bodyFrame(p.body, s.t);
  const rel = sub(s.v, cross(fr.w, s.r));
  const el = elementsFromState(s.r, s.v, mu, s.t);
  const apo = el.e < 1 ? el.a * (1 + el.e) : Infinity;
  const height = rm - p.groundRadius;
  // Throttle to the axial limit: her push plus the air's along her axis.
  const lim0 = (thr: number) => Math.min(thr, Math.max(0.05, (p.gMax * G0 + Math.max(0, airAlong)) / accel));
  // Deep air: no faster through it than her terminal speed (climbCap), the drive holding the speed against gravity and drag.
  const relV = sub(s.v, cross(bodyFrame(p.body, s.t).w, s.r));
  // Her nose kept under its climb heating (ASCENT_AIR.heat) as the air thins and her terminal speed grows.
  const capV = p.deep ? Math.min(climbCap(p, rm - p.body.def.radius, mu / (rm * rm)), p.heat ? 0.9 * ascentSpeedCap(p.heat, null, rm - p.body.def.radius) : Infinity) : Infinity;
  const lim = (thr: number, dir?: Vec3) => {
    if (!Number.isFinite(capV)) return lim0(thr);
    const V = len(relV), d = dir ?? (s.nose ?? unit(s.r));
    const hold = (mu / (rm * rm)) * dot(unit(s.r), d) + Math.max(0, airAlong) + (capV - V) / 5;
    return lim0(Math.min(thr, Math.max(0.02, hold / accel)));
  };
  // Cut back while her nose swings to a new heading. Never cut right off in air the thrusters cannot hold her
  // against (AIR_RULES.holdQ): unlit, she would swing tail first and fall (the drive's gimbal holds her while it burns).
  const held = q > AIR_RULES.holdQ;
  // Drag-bound (dragBound): straight up until the air thins enough to let her lean over.
  const bound = !p.deep && dragBound(p, rm - p.body.def.radius, mu / (rm * rm) - dot(s.v, pro) ** 2 / rm);
  const aligned = (thr: number, dir: Vec3) => {
    if (!s.nose) return thr;
    const k = clamp((dot(dir, s.nose) - Math.cos(25 * D)) / (Math.cos(4 * D) - Math.cos(25 * D)), 0, 1);
    return thr * (held ? Math.max(k, AIR_HOLD_THROTTLE) : k);
  };
  if (p.deep && (phase === 'rise' || phase === 'kick' || phase === 'turn') && height <= p.deep.top) {
    // Deep air: her velocity through the air steered to a climb at her terminal speed (capV),
    // its path angle from upright at the ground down to 20 deg where the air thins (p.deep.top).
    if (phase === 'rise' && height >= p.rise) phase = 'turn';
    const x = phase === 'rise' ? 0 : clamp(height / p.deep.top, 0, 1);
    const want = 90 * D - 70 * D * Math.sqrt(x);
    const vn = dot(s.v, n);
    const V = Math.min(capV, 3000);
    const vd = add(mul(up, V * Math.sin(want)), mul(pro, V * Math.cos(want)));
    const g = mu / (rm * rm);
    const relU = len(relV) > 1 ? unit(relV) : up;
    let a = add(add(mul(up, g), mul(relU, Math.max(0, airAlong))), mul(sub(vd, relV), 1 / 5));
    a = add(a, mul(n, clamp(-vn / 20 - dot(s.r, n) / 4e5, -0.1 * g, 0.1 * g)));
    const dir = unit(a);
    const thr = lim0(Math.min(1, len(a) / accel));
    const status = phase === 'rise' ? 'Lift-off' : `Climbing, ${(height / 1e3).toFixed(1)} km, ${(q / 1e3).toFixed(1)} kPa`;
    return { dir, throttle: aligned(thr, dir), phase, status, wait: 0 };
  }
  if (phase === 'rise') {
    if (height >= p.rise && !bound) return guideAirAscent(p, 'kick', s, accel, q, airAlong);
    return { dir: up, throttle: aligned(lim(1, up), up), phase, status: height >= p.rise ? `Straight up through the thick of the air, ${(height / 1e3).toFixed(1)} km, ${(q / 1e3).toFixed(1)} kPa` : 'Lift-off', wait: 0 };
  }
  const vz = dot(rel, up), vh = dot(rel, pro);
  const tilt = Math.atan2(Math.max(0, vh), Math.max(1e-3, vz));
  if (phase === 'kick') {
    if (tilt >= p.kick) return guideAirAscent(p, 'turn', s, accel, q, airAlong);
    // Lean a little past the kick toward the orbit's way.
    const dir = unit(add(mul(up, Math.cos(p.kick + 2 * D)), mul(pro, Math.sin(p.kick + 2 * D))));
    return { dir, throttle: aligned(lim(1, dir), dir), phase, status: 'Pitching over', wait: 0 };
  }
  if (phase === 'turn' || phase === 'burn') {
    if (apo >= p.radius) return guideAirAscent(p, 'coast', s, accel, q, airAlong);
    const vn = dot(s.v, n);
    if (phase === 'turn') {
      // Pitch: her path through the air held to a schedule, from upright at the kick down to
      // 20 deg at 50 km (a pure gravity turn on 1.5 g, with this much drag, falls over and
      // comes back down), the nose no more than a few degrees off her motion while the air is thick.
      const vhr = Math.max(0, dot(rel, pro)), vzr = dot(rel, up);
      const gam = Math.atan2(vzr, Math.max(1e-3, vhr));
      const x = clamp(height / (p.deep ? p.deep.top : 50e3), 0, 1);
      const room = airRoom(q);
      // Drag-bound again (bound): back toward upright, as far as the air lets her nose lead.
      const want = bound ? 90 * D : 90 * D - (90 * D - 20 * D) * Math.sqrt(x);
      const pitch = clamp(gam + 2 * (want - gam), gam - room, gam + room);
      let dir = unit(add(mul(up, Math.sin(pitch)), mul(pro, Math.cos(pitch))));
      dir = unit(add(dir, mul(n, clamp(-vn / 2000 - dot(s.r, n) / 4e6, -0.05, 0.05))));
      const out = p.deep ? height > p.deep.top : (q < 1000 && height > 30e3) || (height > (p.turnTop ?? ENTRY.turnTop) && !bound);
      if (out) return guideAirAscent(p, 'burn', s, accel, q, airAlong);
      return { dir, throttle: aligned(lim(1, dir), dir), phase, status: `Climbing, ${(height / 1e3).toFixed(1)} km, ${(q / 1e3).toFixed(1)} kPa`, wait: 0 };
    }
    // Above the thick of the air: as guideAscent's burn, inertial speed now.
    const vzi = dot(s.v, up), vhi = dot(s.v, pro);
    const vc = Math.sqrt(mu / rm);
    let A = lim(1) * accel, capped = 1;
    let vzWant = 5 + 60 * (1 - clamp(vhi / vc, 0, 1));
    // Through the air: climbing fast enough to stay over the heating floor for the speed she is coming to.
    if (p.heat) {
      const floor = heatFloor(p.heat, len(rel) + 400);
      vzWant = Math.max(vzWant, clamp((floor + 2000 - (rm - p.body.def.radius)) / 30, 0, 2500));
    }
    const geff = mu / (rm * rm) - (vhi * vhi) / rm;
    // Through air: no faster than her nose's heating allows here (ascentSpeedCap); the throttle eased toward
    // holding her up against gravity as she nears it, so she climbs into thinner air before gaining more.
    if (p.heat) {
      const share = capShare(len(rel), ascentSpeedCap({ ...p.heat, qMax: CAP_SLACK * p.heat.qMax }, null, rm - p.body.def.radius), Math.max(held ? AIR_HOLD_THROTTLE : 0, (1.05 * Math.max(0, geff)) / A), 0.95);
      A *= share;
      capped = share;
    }
    // Through air, climbing faster than she needs is let go gently (gravity takes it, the drive kept level or
    // above, and no more than 10 deg under her path through the air): pitching down hard swings her nose, the
    // throttle waits on it, and she sags back into the air.
    const aZ = p.heat
      ? clamp(geff + (vzWant - vzi) / (vzWant >= vzi ? 4 : 20), A * Math.sin(Math.max(0, Math.atan2(dot(rel, up), Math.max(1, dot(rel, pro))) - 10 * D)), 0.9 * A)
      : clamp(geff + (vzWant - vzi) / 4, -0.5 * A, 0.9 * A);
    const aN = clamp(-vn / 4 - dot(s.r, n) / 400, -0.3 * A, 0.3 * A);
    const aH = Math.sqrt(Math.max(0, A * A - aZ * aZ - aN * aN));
    const dir = unit(add(add(mul(up, aZ), mul(pro, aH)), mul(n, aN)));
    const ease = clamp((p.radius - apo) / 20000, 0.02, 1);
    // Still in air too thick for the thrusters to hold her (the turn hands over at ENTRY.turnTop, maybe in it):
    // the nose kept within what the air allows of her motion through it; drag-bound, leading her path upward.
    const out = held && bound ? keepToPath(dir, rel, up, pro, n, airRoom(q), 90 * D) : dir;
    return { dir: out, throttle: aligned(lim(ease * capped, out), out), phase, status: `Climbing, apoapsis ${((apo - p.body.def.radius) / 1e3).toFixed(1)} km`, wait: 0 };
  }
  const vcHere = Math.sqrt(mu / rm);
  const want = mul(pro, vcHere);
  const dv = sub(want, s.v);
  const dvm = len(dv);
  if (phase === 'coast') {
    const vApo = el.e < 1 ? Math.sqrt(mu * (2 / apo - 1 / el.a)) : 0;
    const burnTime = (Math.sqrt(mu / apo) - vApo) / lim(1) / accel;
    const nm = meanMotion(el.a, mu);
    const tApo = ((((Math.PI - el.M0) % TAU) + TAU) % TAU) / nm;
    if (tApo <= burnTime / 2 + 0.5 || dot(s.v, up) <= 0) return guideAirAscent(p, 'circularise', s, accel, q, airAlong);
    // Deep air: coasting up through its upper reaches, drag wears the apoapsis down: topped up.
    const airTop = airOf(p.body.def)?.top ?? 0;
    if (p.deep && apo < p.radius - DEEP.apoSlack && height < airTop) {
      const dir = unit(s.v);
      return { dir, throttle: aligned(lim(clamp((p.radius - apo) / 20000, 0.05, 1), dir), dir), phase, status: `Topping up apoapsis, ${((apo - p.body.def.radius) / 1e3).toFixed(1)} km`, wait: 0 };
    }
    return { dir: unit(dv), throttle: 0, phase, status: `Coasting to apoapsis, ${tApo.toFixed(0)} s`, wait: Math.max(0, tApo - burnTime / 2 - 60) };
  }
  if (phase === 'circularise') {
    if (dvm < 0.2) return { dir: pro, throttle: 0, phase: 'orbit', status: 'In orbit', wait: Infinity };
    const dir = unit(dv);
    return { dir, throttle: aligned(lim(Math.min(1, dvm / accel)), dir), phase, status: `Circularising, ${dvm.toFixed(0)} m/s`, wait: 0 };
  }
  return { dir: pro, throttle: 0, phase: 'orbit', status: 'In orbit', wait: Infinity };
}

/**
 * The burn's speed cap (ascentSpeedCap) at this many times the climb's
 * heating limit: the heating floor (vzWant) does the work, the cap only
 * catches what it misses (held tight, she would hang under it on her drive
 * and lose to gravity what the climb cannot spare).
 */
export const CAP_SLACK = 1.25;

/** The share of full thrust the climb keeps lit, at least, in air the thrusters cannot hold her against (AIR_RULES.holdQ). */
export const AIR_HOLD_THROTTLE = 0.3;

/** How far the climb lets her nose lead her motion through air of dynamic pressure q, rad. */
export const airRoom = (q: number): number => (q > 20e3 ? 4 * D : q > 5e3 ? 8 * D : 20 * D);

/** The climb is drag-bound (dragBound) above this g H / V_t^2. */
export const AIR_DRAG_BOUND = 2;

/**
 * A direction for her nose kept within `room` of her motion through the air
 * (rel), and no lower over the horizontal than `floor` (in the up/pro plane;
 * out of plane parts kept).
 */
function keepToPath(dir: Vec3, rel: Vec3, up: Vec3, pro: Vec3, n: Vec3, room: number, floor: number): Vec3 {
  const vz = dot(rel, up), vh = Math.max(1e-3, dot(rel, pro));
  const gam = Math.atan2(vz, vh);
  const dz = dot(dir, up), dh = dot(dir, pro), dn = dot(dir, n);
  const elev = Math.atan2(dz, Math.max(1e-6, dh));
  const lo = Math.min(gam + room, Math.max(gam - room, floor));
  const e = clamp(elev, lo, Math.max(lo, gam + room));
  const m = Math.hypot(dz, dh) || 1;
  return unit(add(add(mul(up, m * Math.sin(e)), mul(pro, m * Math.cos(e))), mul(n, dn)));
}

/** The air's push against her nose (her axis), m/s^2 (positive: pressing her back along it, as on the climb). */
export const airAscentAxial = (accel: Vec3, nose: Vec3): number => -dot(accel, nose);

/** The phases of a landing through air before guideDescent's terminal descent. */
export type EntryPhase = 'entry-plan' | 'entry' | 'airbrake';

/**
 * Delta-v the autopilot wants in hand to come down through air from orbit:
 * the deorbit (the speed off to meet the entry interface, about 120 m/s at
 * Earth) and the landing burn from the air's terminal speed at the ground
 * (twice it, for the braking and the gravity during it), plus 150 m/s for
 * the hover and steering. Earth, a laden lighter: about 0.55 km/s.
 */
export function entryNeed(body: Body, ship: { airMass: number; aero: AirCtx['shape']; r: Vec3; v: Vec3 }): number {
  const air = airOf(body.def);
  if (!air) return 0;
  const R = body.def.radius, mu = body.def.mu;
  const rm = len(ship.r);
  const rEI = R + entryInterface(air);
  let deorbit = rm > rEI ? deorbitDv(ship.r, ship.v, mu, rEI, entryAngle(body)) : 0;
  if (deepAir(body)) {
    const ctx = { air, R, mass: ship.airMass, shape: ship.aero } as AirCtx;
    deorbit = Math.max(deorbit, periapsisDv(ship.r, ship.v, mu, R + captureHeight(ctx)));
  }
  const g = mu / (R * R);
  const vt = Math.sqrt((2 * ship.airMass * g) / (density(air, 0) * ship.aero.tailSub));
  return deorbit + 2 * vt + 150;
}

