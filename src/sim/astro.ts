// Reference frames: precession, nutation, the Earth's turning.
//
// The game's frame is the mean ecliptic and equinox of J2000 (sol.ts), the one
// JPL's planetary elements use. Theories given "of date" (the Moon's, Meeus
// ch. 47) are turned into it with the ecliptic precession of Lieske (1977) as
// Meeus ch. 21 gives it; the Earth's equator of date comes from the IAU 2006
// precession angles (Capitaine et al. 2003; IERS Conventions 2010 5.6.4) and
// a short IAU 1980 nutation series (Meeus ch. 22, about 0.5"). The Earth's
// turning is the Earth Rotation Angle (IERS Conventions 2010 eq. 5.15) with
// UT1 = UTC (timescale.ts), and Greenwich sidereal time from it (eq. 5.32).
//
// Matrices are row-major 3x3 arrays (m[3 r + c]); they act on column vectors.

import type { Vec3 } from './kepler';
import { ttCenturies, ut1Days } from './timescale';

export type Mat3 = number[];
const D = Math.PI / 180;
const AS = D / 3600;

/** Obliquity of the ecliptic at J2000 used for the game's frame (IAU 1976, 84381.448"; IAU 2006's 84381.406" differs by 0.04"). */
export const OBLIQUITY_J2000 = 23.4392911 * D;

export const mul3 = (a: Mat3, b: Mat3): Mat3 => {
  const m = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[3 * r + c] = a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c];
  return m;
};
export const transpose3 = (a: Mat3): Mat3 => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
export const apply3 = (m: Mat3, v: Vec3, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 => {
  const x = m[0] * v.x + m[1] * v.y + m[2] * v.z, y = m[3] * v.x + m[4] * v.y + m[5] * v.z, z = m[6] * v.x + m[7] * v.y + m[8] * v.z;
  out.x = x; out.y = y; out.z = z;
  return out;
};
/** Active rotations (turn a vector by +a about the axis, right-handed). */
export const rotX = (a: number): Mat3 => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
export const rotY = (a: number): Mat3 => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
export const rotZ = (a: number): Mat3 => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };

/** J2000 equatorial (ICRF, frame bias left out: 0.02") to the game's ecliptic J2000. */
export const EQ_TO_ECL: Mat3 = rotX(-OBLIQUITY_J2000);
export const ECL_TO_EQ: Mat3 = transpose3(EQ_TO_ECL);

/**
 * The mean ecliptic and equinox of date (T Julian centuries TT from J2000) to
 * that of J2000 (Lieske 1977; Meeus eq. 21.5 with T = 0, t = T). Vectors given
 * in ecliptic-of-date axes come out in the game's axes.
 */
export function eclipticDateToJ2000(T: number): Mat3 {
  const eta = (47.0029 * T - 0.03302 * T * T + 0.00006 * T * T * T) * AS;
  const Pi = 174.876384 * D + (-869.8089 * T + 0.03536 * T * T) * AS;
  const p = (5029.0966 * T + 1.11113 * T * T - 0.000006 * T * T * T) * AS;
  // J2000 -> date is Rz(Pi + p) Rx(-eta) Rz(-Pi); this is its inverse.
  return mul3(rotZ(Pi), mul3(rotX(eta), rotZ(-(Pi + p))));
}

/** IAU 2006 precession: J2000 mean equator and equinox to the mean equator and equinox of date (active form: vector components J2000 -> date). */
export function precessionMatrix(T: number): Mat3 {
  const zeta = (2.650545 + 2306.083227 * T + 0.2988499 * T * T + 0.01801828 * T ** 3 - 0.000005971 * T ** 4) * AS;
  const z = (-2.650545 + 2306.077181 * T + 1.0927348 * T * T + 0.01826837 * T ** 3 - 0.000028596 * T ** 4) * AS;
  const theta = (2004.191903 * T - 0.4294934 * T * T - 0.04182264 * T ** 3 - 0.000007089 * T ** 4) * AS;
  // Coordinates of date = R3(-z) R2(theta) R3(-zeta) applied to J2000 coordinates (passive rotations), which as
  // active rotation matrices are Rz(z) Ry(-theta) Rz(zeta).
  return mul3(rotZ(z), mul3(rotY(-theta), rotZ(zeta)));
}

/** Mean obliquity of date, rad (IAU 2006). */
export const meanObliquity = (T: number): number =>
  (84381.406 - 46.836769 * T - 0.0001831 * T * T + 0.0020034 * T ** 3) * AS;

/** Nutation in longitude and obliquity, rad: the four largest IAU 1980 terms (Meeus ch. 22; about 0.5"). */
export function nutation(T: number): { dpsi: number; deps: number } {
  const Om = (125.04452 - 1934.136261 * T) * D, L = (280.4665 + 36000.7698 * T) * D, Lm = (218.3165 + 481267.8813 * T) * D;
  return {
    dpsi: (-17.2 * Math.sin(Om) - 1.32 * Math.sin(2 * L) - 0.23 * Math.sin(2 * Lm) + 0.21 * Math.sin(2 * Om)) * AS,
    deps: (9.2 * Math.cos(Om) + 0.57 * Math.cos(2 * L) + 0.1 * Math.cos(2 * Lm) - 0.09 * Math.cos(2 * Om)) * AS,
  };
}

/** Earth Rotation Angle, rad (IERS 2010 eq. 5.15), from days of UT1 since JD 2451545.0. */
export function earthRotationAngle(du: number): number {
  const f = du % 1; // the fraction separately keeps precision
  const r = (0.779057273264 + f + 0.00273781191135448 * du) % 1;
  return (r < 0 ? r + 1 : r) * 2 * Math.PI;
}

/** Greenwich mean sidereal time, rad (IERS 2010 eq. 5.32: ERA plus the precession in right ascension). */
export function gmst(t: number): number {
  const T = ttCenturies(t);
  const g = earthRotationAngle(ut1Days(t)) + (0.014506 + 4612.156534 * T + 1.3915817 * T * T - 0.00000044 * T ** 3 - 0.000029956 * T ** 4) * AS;
  return ((g % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
}

/** Greenwich apparent sidereal time, rad: GMST plus the equation of the equinoxes (dpsi cos eps; the small complementary terms left out). */
export function gast(t: number): number {
  const T = ttCenturies(t), n = nutation(T);
  return gmst(t) + n.dpsi * Math.cos(meanObliquity(T));
}

/** The Earth's rate of turning against the stars, rad/s (dGMST/dt). */
export const EARTH_SPIN_RATE = 2 * Math.PI * 1.00273781191135448 / 86400 + 4612.156534 * AS / 3155760000;

/**
 * The Earth's body-fixed axes (ITRS, polar motion left out: under 15 m) as
 * seen in the game's frame: the matrix whose columns are the directions of
 * (lat 0, lon 0), (0, 90 E) and the north pole, in ecliptic J2000 axes. True
 * equator and equinox of date from precession and nutation, turned by GAST.
 */
export function earthAxesMatrix(t: number): Mat3 {
  const T = ttCenturies(t);
  const eA = meanObliquity(T), n = nutation(T);
  // Mean of date -> true of date: passive R1(-(eA + deps)) R3(-dpsi) R1(eA), as active rotations Rx(eA + deps) Rz(dpsi) Rx(-eA).
  const N = mul3(rotX(eA + n.deps), mul3(rotZ(n.dpsi), rotX(-eA)));
  const P = precessionMatrix(T);
  const gst = gmst(t) + n.dpsi * Math.cos(eA);
  // ITRS -> true of date: Rz(GAST); true of date -> J2000: (N P)^T; J2000 equator -> ecliptic.
  return mul3(EQ_TO_ECL, mul3(transpose3(mul3(N, P)), rotZ(gst)));
}

/** Unit vector of right ascension and declination (rad) in J2000 equatorial axes. */
export const raDecVec = (ra: number, dec: number): Vec3 => ({ x: Math.cos(dec) * Math.cos(ra), y: Math.cos(dec) * Math.sin(ra), z: Math.sin(dec) });
