// Deep air in the giants (docs/jupiter.md J0, docs/giants.md G0-G1): what
// happens to a ship below a giant's 1 bar level, where there is no surface
// and the hydrogen only thickens. Pure functions; SI units.
//
//   The crush. A crewed hull is a pressure vessel built for her own air
//   inside; outside pressure is the weak way to load it (thin shells buckle).
//   Each class has a rating, `crushBar` (ShipClass; 3 bar for ordinary hulls,
//   10 for the tender): past it the hull takes damage, faster the deeper she
//   goes, and at CRUSH.collapse times the rating it gives way.
//
//   Can she climb? Hovering in a giant's air she must hold her weight against
//   gravity less the air's turning (the air carries her round with the planet
//   and its wind; at the equator that takes off a tenth of Jupiter's pull).
//   Lifting off to orbit needs thrust of at least CLIMB.ratio times that
//   (docs/jupiter.md 1: the rule): under it, the HUD warns that she cannot
//   climb back out, and the autopilots refuse.
//
// Generic: every giant's air (aero.ts `bottomless`), Sol's or generated.
import { vec3, type Vec3 } from './kepler';
import type { Body } from './system';
import { G0, airOf, density, pressure, temperature, zonalWind, type Air, type CloudLayer } from './aero';
import { heightOver, surfaceRadius } from './spheroid';
import { bodyFrame, pointFrame } from './surface';

/** The crush: damage from the rating up, collapse at `collapse` times it; `rate` is the hull lost per second at the collapse depth. */
export const CRUSH = { collapse: 1.5, rate: 0.02 };

/** Lift-off from a giant's air needs thrust over local weight of at least this (docs/jupiter.md 1). */
export const CLIMB = { ratio: 1.3 };

/** The ordinary hull's rating, bar outside (docs/giants.md 3.3). */
export const HULL_CRUSH_BAR = 3;

export interface CrushState {
  /** Outside pressure, Pa. */
  p: number;
  /** Her rating and the collapse pressure, Pa. */
  rated: number;
  collapse: number;
  /** 0 within her rating, rising to 1 at the collapse depth. */
  over: number;
  /** Below the collapse pressure, or past the bottom of the table: lost. */
  crushed: boolean;
}

/** The crush at height h (over the 1 bar level) in a bottomless air, for a hull rated `crushBar`. */
export function crushOf(air: Air, h: number, crushBar: number): CrushState {
  const rated = crushBar * 1e5, collapse = CRUSH.collapse * rated;
  const bottom = h < air.h0;
  const p = pressure(air, Math.max(h, air.h0));
  const over = Math.max(0, Math.min(1, (p - rated) / (collapse - rated)));
  return { p, rated, collapse, over, crushed: bottom || p >= collapse };
}

/** Hull lost to the crush over dt seconds at this state (exact for a held depth; steps are short). */
export const crushDamage = (c: CrushState, dt: number): number => (c.over > 0 ? CRUSH.rate * c.over * c.over * dt : 0);

/** The wreck text. */
export const crushText = (c: CrushState, body: string): string => `crushed at ${(c.p / 1e5).toFixed(1)} bar in the air of ${body}`;

/** The height (over the 1 bar level) where a hull rated crushBar collapses, m, or NaN past the table. */
export function collapseHeight(air: Air, crushBar: number): number {
  const p = CRUSH.collapse * crushBar * 1e5;
  let lo = air.h0, hi = 0;
  if (pressure(air, lo) < p) return NaN;
  for (let i = 0; i < 60; i++) {
    const m = 0.5 * (lo + hi);
    if (pressure(air, m) > p) lo = m;
    else hi = m;
  }
  return 0.5 * (lo + hi);
}

/** The air's own velocity at r (body axes as system axes, the body's spin w), with its wind. */
function airVel(w: Vec3, r: Vec3, air: Air, out = vec3()): Vec3 {
  out.x = w.y * r.z - w.z * r.y;
  out.y = w.z * r.x - w.x * r.z;
  out.z = w.x * r.y - w.y * r.x;
  const wm = Math.hypot(w.x, w.y, w.z), rm = Math.hypot(r.x, r.y, r.z);
  const u = zonalWind(air, rm - air.R);
  if (u !== 0 && wm > 0) {
    const k = u / (wm * rm);
    out.x += (w.y * r.z - w.z * r.y) * k;
    out.y += (w.z * r.x - w.x * r.z) * k;
    out.z += (w.x * r.y - w.y * r.x) * k;
  }
  return out;
}

/**
 * Her weight per kg held still in the air at r (relative to the body),
 * m/s^2: gravity less the centripetal pull the air's turning (and its
 * wind) needs, along the local vertical.
 */
export function airWeight(body: Body, r: Vec3, t: number): number {
  const rm = Math.hypot(r.x, r.y, r.z);
  const g = body.def.mu / (rm * rm);
  const air = airOf(body.def);
  if (!air) return g;
  const w = bodyFrame(body, t).w;
  const v = airVel(w, r, air);
  // Moving at v round the axis: the horizontal part of it bends round the centre (v_h^2 / r, along -up).
  const ux = r.x / rm, uy = r.y / rm, uz = r.z / rm;
  const vu = v.x * ux + v.y * uy + v.z * uz;
  const vh2 = v.x * v.x + v.y * v.y + v.z * v.z - vu * vu;
  return g - vh2 / rm;
}

export interface ClimbCheck {
  /** Weight per kg here, m/s^2, and her thrust per kg now. */
  weight: number;
  accel: number;
  /** Thrust over weight, and what lift-off needs (CLIMB.ratio). */
  ratio: number;
  need: number;
  /** Can she lift off for orbit from here? */
  ok: boolean;
  /** For the HUD and the refusals. */
  text: string;
}

/** Can a ship with this much thrust per kg (her accelNow) climb out from r? */
export function climbCheck(body: Body, r: Vec3, t: number, accel: number): ClimbCheck {
  const weight = airWeight(body, r, t);
  const ratio = weight > 0 ? accel / weight : Infinity;
  const ok = ratio >= CLIMB.ratio;
  const g = (x: number) => `${(x / G0).toFixed(2)} g`;
  const text = ok
    ? `can climb: needs ${g(CLIMB.ratio * weight)}, has ${g(accel)}`
    : `CANNOT CLIMB OUT: needs ${g(CLIMB.ratio * weight)}, has ${g(accel)}${ratio < 1 ? ' (she cannot even hold her height)' : ''}`;
  return { weight, accel, ratio, need: CLIMB.ratio, ok, text };
}

/** The cloud deck (or haze) she is in at height h, or the nearest above and below. */
export function deckAt(air: Air, h: number): { inside: CloudLayer | null; above: CloudLayer | null; below: CloudLayer | null } {
  const cl = air.clouds ?? [];
  let inside: CloudLayer | null = null, above: CloudLayer | null = null, below: CloudLayer | null = null;
  for (const c of cl) {
    if (h >= c.base && h <= c.top) inside = c;
    else if (c.base > h && (!above || c.base < above.base)) above = c;
    else if (c.top < h && (!below || c.top > below.top)) below = c;
  }
  return { inside, above, below };
}

export interface GiantReadout {
  /** Height over the 1 bar level, m (negative below it). */
  height: number;
  /** Outside pressure, bar, and temperature, K; density kg/m^3. */
  bar: number;
  T: number;
  rho: number;
  /** Which deck she is in, or between. */
  deck: string;
  /** Her terminal speed falling base or tail first, m/s (2 m g / (rho C_D A)). */
  terminal: number;
  crush: CrushState;
  climb: ClimbCheck;
}

/** What the HUD shows in a giant's air. */
export function giantReadout(body: Body, r: Vec3, t: number, ship: { crushBar: number; accelNow: number; airMass: number; aero: { tailSub: number } }): GiantReadout | null {
  const air = airOf(body.def);
  if (!air?.bottomless) return null;
  const h = heightOver(body.def, r);
  if (h > air.top) return null;
  const rho = density(air, h);
  const d = deckAt(air, h);
  const deck = d.inside ? `in the ${d.inside.name}` : d.above || d.below ? `between ${d.above ? `the ${d.above.name} above` : 'clear sky'} and ${d.below ? `the ${d.below.name} below` : 'the deep'}` : 'no decks known';
  const w = airWeight(body, r, t);
  return {
    height: h, bar: pressure(air, Math.max(h, air.h0)) / 1e5, T: temperature(air, h), rho, deck,
    terminal: Math.sqrt((2 * ship.airMass * Math.max(0, w)) / (rho * Math.max(1, ship.aero.tailSub))),
    crush: crushOf(air, h, ship.crushBar),
    climb: climbCheck(body, r, t, ship.accelNow),
  };
}

/**
 * A state at rest in the air (moving with it: the planet's turning and its
 * wind) at latitude, longitude (deg) and height h over the 1 bar level (m),
 * at time t: where `space.giant.dive` and the tests put a ship.
 */
export function stillAir(body: Body, lat: number, lon: number, h: number, t: number): { r: Vec3; v: Vec3 } {
  const up = pointFrame(body, lat, lon, 1, t).up;
  const R = surfaceRadius(body.def, up) + h;
  const r = vec3(up.x * R, up.y * R, up.z * R);
  const air = airOf(body.def);
  const v = air ? airVel(bodyFrame(body, t).w, r, air) : vec3();
  return { r, v };
}

/** The height over the 1 bar level where the air's pressure is `bar`, m (NaN outside the table). */
export function heightOfBar(air: Air, bar: number): number {
  const p = bar * 1e5;
  let lo = air.h0, hi = air.top;
  if (pressure(air, lo) < p || pressure(air, hi) > p) return NaN;
  for (let i = 0; i < 80; i++) {
    const m = 0.5 * (lo + hi);
    if (pressure(air, m) > p) lo = m;
    else hi = m;
  }
  return 0.5 * (lo + hi);
}
