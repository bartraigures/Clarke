// The shape a ship can hit: a sphere of `radius`, or for a body with `polar`
// set (Saturn) an oblate spheroid, equatorial radius `radius` and polar radius
// `polar`, round the body's pole (sol.ts tilt and node). For a giant the
// "surface" is its 1 bar level: nothing lands there, but it is where a ship is
// lost. Positions are relative to the body's centre in system axes (as
// Ship.r is when the body is her parent).
import { anomalyAt, meanMotion, periapsis, stateAtAnomaly, timeAtMeanAnomaly, timeAtRadius, type Elements, type Vec3 } from './kepler';
import type { BodyDef } from './sol';

const D = Math.PI / 180;
const poles = new WeakMap<BodyDef, Vec3>();

/** The body's north pole in system axes: Rz(node) Rx(tilt) z (surface.ts bodyFrame's z). */
export function poleOf(def: BodyDef): Vec3 {
  let p = poles.get(def);
  if (!p) {
    const t = (def.tilt ?? 0) * D, n = (def.node ?? 0) * D;
    p = { x: Math.sin(n) * Math.sin(t), y: -Math.cos(n) * Math.sin(t), z: Math.cos(t) };
    poles.set(def, p);
  }
  return p;
}

/** True when the body is drawn and hit as a spheroid. */
export const isOblate = (def: BodyDef): boolean => def.polar !== undefined && def.polar > 0 && def.polar < def.radius;

/** Radius of the surface along the direction of r (m). */
export function surfaceRadius(def: BodyDef, r: Vec3): number {
  if (!isOblate(def)) return def.radius;
  const p = poleOf(def);
  const m = Math.hypot(r.x, r.y, r.z);
  if (!(m > 0)) return def.polar!;
  const c = (r.x * p.x + r.y * p.y + r.z * p.z) / m;
  const eq = def.radius, pol = def.polar!;
  return 1 / Math.sqrt((1 - c * c) / (eq * eq) + (c * c) / (pol * pol));
}

/** Height over the surface along the radius through r (m; negative below it). */
export const heightOver = (def: BodyDef, r: Vec3): number => Math.hypot(r.x, r.y, r.z) - surfaceRadius(def, r);

/** Is r below the surface? */
export const belowSurface = (def: BodyDef, r: Vec3): boolean => heightOver(def, r) < 0;

const sP: Vec3 = { x: 0, y: 0, z: 0 };

/** Height over the surface at anomaly A of an orbit (m). */
function heightAt(def: BodyDef, el: Elements, mu: number, A: number): number {
  stateAtAnomaly(el, mu, A, sP);
  return heightOver(def, sP);
}

/** The anomaly span (|A| <= this) of the arc inside the equatorial radius; 0 if the orbit stays outside it. */
function arcInside(el: Elements, eq: number): number {
  if (!(periapsis(el) < eq)) return 0;
  if (el.e < 1) {
    if (el.e < 1e-12) return Math.PI; // a circle inside the equatorial radius: all of it
    const c = (1 - eq / el.a) / el.e;
    return c <= -1 ? Math.PI : Math.acos(Math.min(1, c));
  }
  const c = (1 - eq / el.a) / el.e;
  return c >= 1 ? Math.acosh(c) : 0;
}

/** First anomaly in [A0, A1] at which the height goes below zero (sampled, then bisected), or null. */
function firstBelow(def: BodyDef, el: Elements, mu: number, A0: number, A1: number): number | null {
  const N = 96;
  let prevA = A0;
  if (heightAt(def, el, mu, A0) < 0) return A0;
  for (let i = 1; i <= N; i++) {
    const A = A0 + ((A1 - A0) * i) / N;
    if (heightAt(def, el, mu, A) < 0) {
      let lo = prevA, hi = A;
      for (let k = 0; k < 50; k++) {
        const m = 0.5 * (lo + hi);
        if (heightAt(def, el, mu, m) < 0) hi = m;
        else lo = m;
      }
      return hi;
    }
    prevA = A;
  }
  return null;
}

/** Time at which an orbit reaches anomaly A, next after t0 (an ellipse) or the one time (a hyperbola). */
function timeAtAnomaly(el: Elements, mu: number, A: number, t0: number): number {
  if (el.e < 1) return timeAtMeanAnomaly(el, mu, A - el.e * Math.sin(A), t0);
  return el.epoch + (el.e * Math.sinh(A) - A - el.M0) / meanMotion(el.a, mu);
}

/**
 * When something coasting on this orbit first meets the surface after t0, or
 * null. For a sphere this is the inbound crossing of its radius (as before);
 * for a spheroid the arc inside the equatorial radius is searched, this pass
 * and (on a closed orbit) the next one.
 */
export function surfaceImpact(def: BodyDef, el: Elements, mu: number, t0: number): number | null {
  if (!(periapsis(el) < def.radius)) return null;
  if (!isOblate(def)) return timeAtRadius(el, mu, def.radius, t0, true);
  const Ac = arcInside(el, def.radius);
  if (Ac <= 0) return null;
  const now = anomalyAt(el, mu, t0);
  if (now < Ac) {
    const A = firstBelow(def, el, mu, Math.max(now, -Ac), Ac);
    if (A !== null) return Math.max(t0, timeAtAnomaly(el, mu, A, t0));
  }
  if (el.e >= 1) return null;
  const A = firstBelow(def, el, mu, -Ac, Ac);
  return A === null ? null : timeAtAnomaly(el, mu, A, t0);
}

/** Lowest height over the surface anywhere on the orbit (m): periapsis height for a sphere. */
export function lowestHeight(def: BodyDef, el: Elements, mu: number): number {
  const rp = periapsis(el);
  if (!isOblate(def) || !(rp < def.radius)) return rp - def.radius;
  const Ac = arcInside(el, def.radius);
  let lo = Infinity;
  const N = 96;
  for (let i = 0; i <= N; i++) lo = Math.min(lo, heightAt(def, el, mu, -Ac + (2 * Ac * i) / N));
  return lo; // the sampled minimum (to about the sampling step)
}
