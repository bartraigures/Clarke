// Two-body orbital mechanics. SI units throughout: metres, seconds, radians.
// All maths is float64 (plain JS numbers); nothing here knows about rendering.
//
// Orbits may be elliptical (e < 1, a > 0) or hyperbolic (e > 1, a < 0). The
// "anomaly" used below is the eccentric anomaly E for an ellipse and the
// hyperbolic anomaly H for a hyperbola.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export interface Elements {
  /** Semi-major axis, m. Negative for a hyperbola. */
  a: number;
  /** Eccentricity */
  e: number;
  /** Inclination, rad */
  i: number;
  /** Longitude of ascending node, rad */
  lan: number;
  /** Argument of periapsis, rad */
  argp: number;
  /** Mean anomaly at epoch, rad */
  M0: number;
  /** Epoch, s */
  epoch: number;
  /**
   * A body whose path is a theory, not a fixed ellipse (the Moon, the planets
   * with their secular rates, the Galilean moons; src/sim/ephemeris.ts): its
   * true state relative to the parent. stateAt hands every question to it, so
   * all code that asks where a body is gets the same answer. The other fields
   * are then the body's mean orbit near `epoch` (System.update remakes them
   * now and then), for code that reasons with elements: periods, spheres of
   * influence, apsides, drawn orbit lines.
   */
  eph?: Ephemeris;
}

/** A body's path from a theory (see Elements.eph). */
export interface Ephemeris {
  /** Position (and velocity) relative to the parent at game time t, m and m/s. */
  state(t: number, pos: Vec3, vel?: Vec3): void;
  /** The mean orbit at t as plain elements (no eph), epoch t, consistent with mu = the body's orbitMu. */
  mean(t: number, mu: number): Elements;
  /** How long the mean elements serve before System.update remakes them, s. */
  refresh: number;
}

const TAU = Math.PI * 2;

export function wrapPi(x: number): number {
  x = x % TAU;
  if (x > Math.PI) x -= TAU;
  else if (x < -Math.PI) x += TAU;
  return x;
}

/** Solve Kepler's equation M = E - e sin E for the eccentric anomaly E. */
export function solveKepler(M: number, e: number): number {
  M = wrapPi(M);
  let E = e < 0.8 ? M : M >= 0 ? Math.PI : -Math.PI;
  for (let k = 0; k < 60; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-14) break;
  }
  return E;
}

/** Solve the hyperbolic Kepler equation M = e sinh H - H. */
export function solveKeplerHyp(M: number, e: number): number {
  let H = Math.asinh(M / e);
  for (let k = 0; k < 80; k++) {
    const dH = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1);
    H -= dH;
    if (Math.abs(dH) < 1e-13 * Math.max(1, Math.abs(H))) break;
  }
  return H;
}

export function meanMotion(a: number, mu: number): number {
  const s = Math.abs(a);
  return Math.sqrt(mu / (s * s * s));
}

/** Orbital period of an ellipse. */
export function period(a: number, mu: number): number {
  return TAU / meanMotion(a, mu);
}

export const periapsis = (el: Elements) => el.a * (1 - el.e);
export const apoapsis = (el: Elements) => (el.e < 1 ? el.a * (1 + el.e) : Infinity);

/** Anomaly (E or H) at time t. E is wrapped to (-pi, pi]. */
export function anomalyAt(el: Elements, mu: number, t: number): number {
  const M = el.M0 + meanMotion(el.a, mu) * (t - el.epoch);
  return el.e < 1 ? solveKepler(M, el.e) : solveKeplerHyp(M, el.e);
}

/** Position (and optionally velocity) relative to the parent at a given anomaly. */
export function stateAtAnomaly(el: Elements, mu: number, A: number, pos: Vec3, vel?: Vec3): void {
  const { a, e } = el;
  let xp: number, yp: number, vxp = 0, vyp = 0;
  if (e < 1) {
    const cE = Math.cos(A), sE = Math.sin(A);
    const b = Math.sqrt(1 - e * e);
    xp = a * (cE - e);
    yp = a * b * sE;
    if (vel) {
      const k = Math.sqrt(mu * a) / (a * (1 - e * cE));
      vxp = -k * sE;
      vyp = k * b * cE;
    }
  } else {
    const cH = Math.cosh(A), sH = Math.sinh(A);
    const b = Math.sqrt(e * e - 1);
    xp = a * (cH - e);
    yp = -a * b * sH;
    if (vel) {
      const k = Math.sqrt(mu * -a) / (a * (1 - e * cH));
      vxp = -k * sH;
      vyp = k * b * cH;
    }
  }

  // Perifocal frame (x toward periapsis) to the parent's frame.
  const cO = Math.cos(el.lan), sO = Math.sin(el.lan);
  const cw = Math.cos(el.argp), sw = Math.sin(el.argp);
  const ci = Math.cos(el.i), si = Math.sin(el.i);
  const m00 = cO * cw - sO * sw * ci, m01 = -cO * sw - sO * cw * ci;
  const m10 = sO * cw + cO * sw * ci, m11 = -sO * sw + cO * cw * ci;
  const m20 = sw * si, m21 = cw * si;

  pos.x = m00 * xp + m01 * yp;
  pos.y = m10 * xp + m11 * yp;
  pos.z = m20 * xp + m21 * yp;
  if (vel) {
    vel.x = m00 * vxp + m01 * vyp;
    vel.y = m10 * vxp + m11 * vyp;
    vel.z = m20 * vxp + m21 * vyp;
  }
}

/**
 * Position (and optionally velocity) relative to the parent at time t.
 * Position is a pure function of time, so any time-warp factor is exact.
 */
export function stateAt(el: Elements, mu: number, t: number, pos: Vec3, vel?: Vec3): void {
  if (el.eph) return el.eph.state(t, pos, vel);
  stateAtAnomaly(el, mu, anomalyAt(el, mu, t), pos, vel);
}

/**
 * Elements from a state vector relative to the parent. This is what puts a
 * coasting ship "on rails". Handles bound and escape trajectories.
 */
export function elementsFromState(r: Vec3, v: Vec3, mu: number, t: number): Elements {
  const rm = Math.hypot(r.x, r.y, r.z);
  const v2 = v.x * v.x + v.y * v.y + v.z * v.z;
  let energy = v2 / 2 - mu / rm;
  // An exactly parabolic orbit has no finite semi-major axis: nudge it bound.
  if (Math.abs(energy) < 1e-12 * (mu / rm)) energy = -1e-12 * (mu / rm);
  const a = -mu / (2 * energy);

  // Angular momentum h = r x v
  const hx = r.y * v.z - r.z * v.y;
  const hy = r.z * v.x - r.x * v.z;
  const hz = r.x * v.y - r.y * v.x;
  const h = Math.hypot(hx, hy, hz);

  // Eccentricity vector
  const rv = r.x * v.x + r.y * v.y + r.z * v.z;
  const c1 = v2 - mu / rm;
  const ex = (c1 * r.x - rv * v.x) / mu;
  const ey = (c1 * r.y - rv * v.y) / mu;
  const ez = (c1 * r.z - rv * v.z) / mu;
  const e = Math.hypot(ex, ey, ez);

  const i = Math.acos(Math.max(-1, Math.min(1, hz / h)));

  // Node vector n = z x h = (-hy, hx, 0)
  const nx = -hy, ny = hx;
  const nm = Math.hypot(nx, ny);
  const equatorial = nm < 1e-11 * h;
  const circular = e < 1e-11;

  const lan = equatorial ? 0 : Math.atan2(ny, nx);
  // Unit vectors spanning the orbital plane: p toward the node, q = h^ x p.
  const px = equatorial ? 1 : nx / nm;
  const py = equatorial ? 0 : ny / nm;
  const qx = (-hz * py) / h;
  const qy = (hz * px) / h;
  const qz = (hx * py - hy * px) / h;

  const argp = circular ? 0 : Math.atan2(ex * qx + ey * qy + ez * qz, ex * px + ey * py);
  // Argument of latitude, then true anomaly.
  const u = Math.atan2(r.x * qx + r.y * qy + r.z * qz, r.x * px + r.y * py);
  const nu = wrapPi(u - argp);

  let M0: number;
  if (e < 1) {
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    M0 = wrapPi(E - e * Math.sin(E));
  } else {
    const H = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
    M0 = e * Math.sinh(H) - H;
  }
  return { a, e, i, lan, argp, M0, epoch: t };
}

/**
 * The next time after t0 at which the orbit crosses radius r, heading inward
 * or outward. Null if it never does.
 */
export function timeAtRadius(el: Elements, mu: number, r: number, t0: number, inbound: boolean): number | null {
  const n = meanMotion(el.a, mu);
  const c = (1 - r / el.a) / el.e;
  if (el.e < 1) {
    if (!(Math.abs(c) <= 1)) return null;
    const E = inbound ? -Math.acos(c) : Math.acos(c);
    const now = el.M0 + n * (t0 - el.epoch);
    let dM = (E - el.e * Math.sin(E) - now) % TAU;
    if (dM < 0) dM += TAU;
    return t0 + dM / n;
  }
  if (!(c >= 1)) return null;
  const H = inbound ? -Math.acosh(c) : Math.acosh(c);
  const t = el.epoch + (el.e * Math.sinh(H) - H - el.M0) / n;
  return t > t0 ? t : null;
}

/** The next time after t0 at which an ellipse reaches mean anomaly M (0 = periapsis, pi = apoapsis). */
export function timeAtMeanAnomaly(el: Elements, mu: number, M: number, t0: number): number {
  const n = meanMotion(el.a, mu);
  let dM = (M - el.M0 - n * (t0 - el.epoch)) % TAU;
  if (dM < 0) dM += TAU;
  return t0 + dM / n;
}

/**
 * Points along the orbit between two times, evenly spaced in anomaly (which
 * keeps the fast part near periapsis smooth). A span of a full period or more
 * gives the closed ellipse. Returns n + 1 xyz triples.
 */
export function samplePath(el: Elements, mu: number, t0: number, t1: number, n: number): Float32Array {
  let A0: number, A1: number;
  if (el.e < 1 && t1 - t0 >= period(el.a, mu) * 0.9999) {
    A0 = -Math.PI;
    A1 = Math.PI;
  } else {
    A0 = anomalyAt(el, mu, t0);
    A1 = anomalyAt(el, mu, t1);
    if (el.e < 1) while (A1 < A0) A1 += TAU;
  }
  const out = new Float32Array((n + 1) * 3);
  const p = vec3();
  for (let k = 0; k <= n; k++) {
    stateAtAnomaly(el, mu, A0 + ((A1 - A0) * k) / n, p);
    out[k * 3] = p.x;
    out[k * 3 + 1] = p.y;
    out[k * 3 + 2] = p.z;
  }
  return out;
}

/**
 * The stretch of time a hyperbola spends within distance rMax of its focus:
 * [inbound crossing, outbound crossing]. For drawing an unbound orbit, which
 * would otherwise run off to infinity. Null for an ellipse, or if the orbit
 * never comes that close.
 */
export function hyperbolaSpan(el: Elements, mu: number, rMax: number): [number, number] | null {
  if (el.e < 1) return null;
  const c = (1 - rMax / el.a) / el.e;
  if (!(c >= 1)) return null;
  const H = Math.acosh(c), n = meanMotion(el.a, mu);
  const M = el.e * Math.sinh(H) - H;
  const tPeri = el.epoch - el.M0 / n;
  return [tPeri - M / n, tPeri + M / n];
}

/** Time of periapsis passage: the one for a hyperbola, the next after t0 for an ellipse. */
export function periapsisTime(el: Elements, mu: number, t0: number): number {
  return el.e < 1 ? timeAtMeanAnomaly(el, mu, 0, t0) : el.epoch - el.M0 / meanMotion(el.a, mu);
}
