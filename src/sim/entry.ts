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
import { G0, airOf, density, type Air, type AirTrim } from './aero';
import { NO_PUSH, airGridStep, newSample, sampleAt, type AirCtx, type AirSample, type Attitude } from './airflight';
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
  o: { aimRadius: number; brakeAccel: number; feet: number; tMax?: number; coarse?: boolean; maxSteps?: number },
): EntryEnd {
  const att: Attitude = { trim: liftTrim(alpha, sigma), q: [0, 0, 0, 1] };
  const r = { ...r0 }, v = { ...v0 };
  let t = t0;
  const tMax = o.tMax ?? t0 + 4 * 3600, maxSteps = o.maxSteps ?? 20000;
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
    return hFeet - brakeHeight(fall, Math.min(aD, 3 * g), ENTRY.brakeShare * o.brakeAccel - g);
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
    const dvm = deorbitDv(r, v, mu, rEI, gamma);
    const dv = mul(unit(v), -dvm);
    const v1 = add(v, dv);
    const e = flyEntry(veh.ctx, veh.alpha, ENTRY.sigmaPlan, r, v1, tb, { aimRadius: aim.groundRadius, brakeAccel: veh.brakeAccel, feet: veh.feet, coarse: true });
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
  const fly = (sig: number) => flyEntry(veh.ctx, veh.alpha, sig, s.r, s.v, s.t, { aimRadius: aim.groundRadius, brakeAccel: veh.brakeAccel, feet: veh.feet, coarse: true });
  const fr = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, s.t);
  const rel = sub(s.v, cross(fr.w, s.r));
  const V = len(rel);
  b.solved = s.t;
  const record = (e: EntryEnd, m: { down: number; cross: number }) => {
    b.down = m.down; b.cross = m.cross; b.end = e.end; b.peakG = e.peakG; b.peakHeat = e.peakHeat;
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
  const p = vec3(dot(d, fr.east), dot(d, fr.north), dot(d, fr.up));
  const u = vec3(dot(rel, fr.east), dot(rel, fr.north), dot(rel, fr.up));
  const dl = vec3(dot(drag, fr.east), dot(drag, fr.north), dot(drag, fr.up));
  const g = body.def.mu / dot(s.r, s.r);
  const hGate = p.z - gear.foot - ENTRY.gate;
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
  const lim = (thr: number) => Math.min(thr, Math.max(0.05, (p.gMax * G0 + Math.max(0, airAlong)) / accel));
  const aligned = (thr: number, dir: Vec3) => (s.nose ? thr * clamp((dot(dir, s.nose) - Math.cos(25 * D)) / (Math.cos(4 * D) - Math.cos(25 * D)), 0, 1) : thr);
  if (phase === 'rise') {
    if (height >= p.rise) return guideAirAscent(p, 'kick', s, accel, q, airAlong);
    return { dir: up, throttle: aligned(lim(1), up), phase, status: 'Lift-off', wait: 0 };
  }
  const vz = dot(rel, up), vh = dot(rel, pro);
  const tilt = Math.atan2(Math.max(0, vh), Math.max(1e-3, vz));
  if (phase === 'kick') {
    if (tilt >= p.kick) return guideAirAscent(p, 'turn', s, accel, q, airAlong);
    // Lean a little past the kick toward the orbit's way.
    const dir = unit(add(mul(up, Math.cos(p.kick + 2 * D)), mul(pro, Math.sin(p.kick + 2 * D))));
    return { dir, throttle: aligned(lim(1), dir), phase, status: 'Pitching over', wait: 0 };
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
      const x = clamp(height / 50e3, 0, 1);
      const want = 90 * D - (90 * D - 20 * D) * Math.sqrt(x);
      const room = q > 20e3 ? 4 * D : q > 5e3 ? 8 * D : 20 * D;
      const pitch = clamp(gam + 2 * (want - gam), gam - room, gam + room);
      let dir = unit(add(mul(up, Math.sin(pitch)), mul(pro, Math.cos(pitch))));
      dir = unit(add(dir, mul(n, clamp(-vn / 2000 - dot(s.r, n) / 4e6, -0.05, 0.05))));
      const out = (q < 1000 && height > 30e3) || height > ENTRY.turnTop;
      if (out) return guideAirAscent(p, 'burn', s, accel, q, airAlong);
      return { dir, throttle: aligned(lim(1), dir), phase, status: `Climbing, ${(height / 1e3).toFixed(1)} km, ${(q / 1e3).toFixed(1)} kPa`, wait: 0 };
    }
    // Above the thick of the air: as guideAscent's burn, inertial speed now.
    const vzi = dot(s.v, up), vhi = dot(s.v, pro);
    const vc = Math.sqrt(mu / rm);
    const A = lim(1) * accel;
    let vzWant = 5 + 60 * (1 - clamp(vhi / vc, 0, 1));
    // Through the air: climbing fast enough to stay over the heating floor for the speed she is coming to.
    if (p.heat) {
      const floor = heatFloor(p.heat, len(rel) + 400);
      vzWant = Math.max(vzWant, clamp((floor + 2000 - (rm - p.body.def.radius)) / 30, 0, 2500));
    }
    const geff = mu / (rm * rm) - (vhi * vhi) / rm;
    const aZ = clamp(geff + (vzWant - vzi) / 4, -0.5 * A, 0.9 * A);
    const aN = clamp(-vn / 4 - dot(s.r, n) / 400, -0.3 * A, 0.3 * A);
    const aH = Math.sqrt(Math.max(0, A * A - aZ * aZ - aN * aN));
    const dir = unit(add(add(mul(up, aZ), mul(pro, aH)), mul(n, aN)));
    const ease = clamp((p.radius - apo) / 20000, 0.02, 1);
    return { dir, throttle: aligned(lim(ease), dir), phase, status: `Climbing, apoapsis ${((apo - p.body.def.radius) / 1e3).toFixed(1)} km`, wait: 0 };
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
    return { dir: unit(dv), throttle: 0, phase, status: `Coasting to apoapsis, ${tApo.toFixed(0)} s`, wait: Math.max(0, tApo - burnTime / 2 - 60) };
  }
  if (phase === 'circularise') {
    if (dvm < 0.2) return { dir: pro, throttle: 0, phase: 'orbit', status: 'In orbit', wait: Infinity };
    const dir = unit(dv);
    return { dir, throttle: aligned(lim(Math.min(1, dvm / accel)), dir), phase, status: `Circularising, ${dvm.toFixed(0)} m/s`, wait: 0 };
  }
  return { dir: pro, throttle: 0, phase: 'orbit', status: 'In orbit', wait: Infinity };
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
export function entryNeed(body: Body, ship: { airMass: number; aero: { tailSub: number }; r: Vec3; v: Vec3 }): number {
  const air = airOf(body.def);
  if (!air) return 0;
  const R = body.def.radius, mu = body.def.mu;
  const rm = len(ship.r);
  const rEI = R + entryInterface(air);
  const deorbit = rm > rEI ? deorbitDv(ship.r, ship.v, mu, rEI, entryAngle(body)) : 0;
  const g = mu / (R * R);
  const vt = Math.sqrt((2 * ship.airMass * g) / (density(air, 0) * ship.aero.tailSub));
  return deorbit + 2 * vt + 150;
}

