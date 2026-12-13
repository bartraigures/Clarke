// The Moon's orbit: a real lunar theory, not fixed Kepler elements.
//
// Meeus, Astronomical Algorithms (2nd ed. 1998), chapter 47: the mean
// elements of ELP-2000/82 (Chapront-Touze and Chapront) with their secular
// terms (so the node regresses once in 18.6 years and the perigee advances
// once in 8.85) and the 60 + 60 largest periodic terms in longitude and
// distance and 60 in latitude (evection, variation, the annual equation, the
// parallactic inequality and the rest), plus the planetary terms A1-A3.
// Meeus gives the accuracy as about 10" in longitude and 4" in latitude
// against the full ELP (about 20 km along the orbit; the Moon moves 0.55" a
// second against the Sun, so phases and eclipses come within half a minute).
//
// The series gives geocentric longitude, latitude and distance referred to the
// mean ecliptic and equinox of date; astro.ts turns them into the game's
// ecliptic J2000. The velocity is the series' exact time derivative (the
// slow turning of the precession matrix, under a mm/s, left out), so position
// and velocity agree to the last digit: ships handed into or out of the Moon's
// sphere of influence see the same Moon wherever they ask.
//
// Time: TT (timescale.ts). A result is cached for the last two times asked,
// since the same instant is asked for many times a frame.

import type { Elements, Vec3 } from './kepler';
import { apply3, eclipticDateToJ2000, type Mat3 } from './astro';
import { ttCenturies } from './timescale';

const D = Math.PI / 180;
const CY = 3155760000; // s in a Julian century

// [D, M, M', F, sum_l (1e-6 deg), sum_r (1e-3 km)]  CHECK: Meeus 1998 table 47.A
const TA: number[] = [
  0, 0, 1, 0, 6288774, -20905355,
  2, 0, -1, 0, 1274027, -3699111,
  2, 0, 0, 0, 658314, -2955968,
  0, 0, 2, 0, 213618, -569925,
  0, 1, 0, 0, -185116, 48888,
  0, 0, 0, 2, -114332, -3149,
  2, 0, -2, 0, 58793, 246158,
  2, -1, -1, 0, 57066, -152138,
  2, 0, 1, 0, 53322, -170733,
  2, -1, 0, 0, 45758, -204586,
  0, 1, -1, 0, -40923, -129620,
  1, 0, 0, 0, -34720, 108743,
  0, 1, 1, 0, -30383, 104755,
  2, 0, 0, -2, 15327, 10321,
  0, 0, 1, 2, -12528, 0,
  0, 0, 1, -2, 10980, 79661,
  4, 0, -1, 0, 10675, -34782,
  0, 0, 3, 0, 10034, -23210,
  4, 0, -2, 0, 8548, -21636,
  2, 1, -1, 0, -7888, 24208,
  2, 1, 0, 0, -6766, 30824,
  1, 0, -1, 0, -5163, -8379,
  1, 1, 0, 0, 4987, -16675,
  2, -1, 1, 0, 4036, -12831,
  2, 0, 2, 0, 3994, -10445,
  4, 0, 0, 0, 3861, -11650,
  2, 0, -3, 0, 3665, 14403,
  0, 1, -2, 0, -2689, -7003,
  2, 0, -1, 2, -2602, 0,
  2, -1, -2, 0, 2390, 10056,
  1, 0, 1, 0, -2348, 6322,
  2, -2, 0, 0, 2236, -9884,
  0, 1, 2, 0, -2120, 5751,
  0, 2, 0, 0, -2069, 0,
  2, -2, -1, 0, 2048, -4950,
  2, 0, 1, -2, -1773, 4130,
  2, 0, 0, 2, -1595, 0,
  4, -1, -1, 0, 1215, -3958,
  0, 0, 2, 2, -1110, 0,
  3, 0, -1, 0, -892, 3258,
  2, 1, 1, 0, -810, 2616,
  4, -1, -2, 0, 759, -1897,
  0, 2, -1, 0, -713, -2117,
  2, 2, -1, 0, -700, 2354,
  2, 1, -2, 0, 691, 0,
  2, -1, 0, -2, 596, 0,
  4, 0, 1, 0, 549, -1423,
  0, 0, 4, 0, 537, -1117,
  4, -1, 0, 0, 520, -1571,
  1, 0, -2, 0, -487, -1739,
  2, 1, 0, -2, -399, 0,
  0, 0, 2, -2, -381, -4421,
  1, 1, 1, 0, 351, 0,
  3, 0, -2, 0, -340, 0,
  4, 0, -3, 0, 330, 0,
  2, -1, 2, 0, 327, 0,
  0, 2, 1, 0, -323, 1165,
  1, 1, -1, 0, 299, 0,
  2, 0, 3, 0, 294, 0,
  2, 0, -1, -2, 0, 8752,
];

// [D, M, M', F, sum_b (1e-6 deg)]  CHECK: Meeus 1998 table 47.B
const TB: number[] = [
  0, 0, 0, 1, 5128122, 0, 0, 1, 1, 280602, 0, 0, 1, -1, 277693, 2, 0, 0, -1, 173237,
  2, 0, -1, 1, 55413, 2, 0, -1, -1, 46271, 2, 0, 0, 1, 32573, 0, 0, 2, 1, 17198,
  2, 0, 1, -1, 9266, 0, 0, 2, -1, 8822, 2, -1, 0, -1, 8216, 2, 0, -2, -1, 4324,
  2, 0, 1, 1, 4200, 2, 1, 0, -1, -3359, 2, -1, -1, 1, 2463, 2, -1, 0, 1, 2211,
  2, -1, -1, -1, 2065, 0, 1, -1, -1, -1870, 4, 0, -1, -1, 1828, 0, 1, 0, 1, -1794,
  0, 0, 0, 3, -1749, 0, 1, -1, 1, -1565, 1, 0, 0, 1, -1491, 0, 1, 1, 1, -1475,
  0, 1, 1, -1, -1410, 0, 1, 0, -1, -1344, 1, 0, 0, -1, -1335, 0, 0, 3, 1, 1107,
  4, 0, 0, -1, 1021, 4, 0, -1, 1, 833, 0, 0, 1, -3, 777, 4, 0, -2, 1, 671,
  2, 0, 0, -3, 607, 2, 0, 2, -1, 596, 2, -1, 1, -1, 491, 2, 0, -2, 1, -451,
  0, 0, 3, -1, 439, 2, 0, 2, 1, 422, 2, 0, -3, -1, 421, 2, 1, -1, 1, -366,
  2, 1, 0, 1, -351, 4, 0, 0, 1, 331, 2, -1, 1, 1, 315, 2, -2, 0, -1, 302,
  0, 0, 1, 3, -283, 2, 1, 1, -1, -229, 1, 1, 0, -1, 223, 1, 1, 0, 1, 223,
  0, 1, -2, -1, -220, 2, 1, -1, -1, -220, 1, 0, 1, 1, -185, 2, -1, -2, -1, 181,
  0, 1, 2, 1, -177, 4, 0, -2, -1, 176, 4, -1, -1, -1, 166, 1, 0, 1, -1, -164,
  4, 0, 1, -1, 132, 1, 0, -1, -1, -119, 4, -1, 0, -1, 115, 2, -2, 0, 1, 107,
];

/** A polynomial in T (deg) and its derivative (deg per century). */
function poly(c: number[], T: number): [number, number] {
  let v = 0, dv = 0;
  for (let k = c.length - 1; k >= 0; k--) { dv = dv * T + v; v = v * T + c[k]; }
  return [v, dv];
}
// Mean elements, deg, Meeus 47.1-47.5 and 47.7 (CHECK).
const LP = [218.3164477, 481267.88123421, -0.0015786, 1 / 538841, -1 / 65194000];
const DD = [297.8501921, 445267.1114034, -0.0018819, 1 / 545868, -1 / 113065000];
const MS = [357.5291092, 35999.0502909, -0.0001536, 1 / 24490000];
const MM = [134.9633964, 477198.8675055, 0.0087414, 1 / 69699, -1 / 14712000];
const FF = [93.272095, 483202.0175233, -0.0036539, -1 / 3526000, 1 / 863310000];
/** Mean longitude of the ascending node and of perigee, deg (Meeus 47.7 and the perigee polynomial of ch. 47). */
const NODE = [125.0445479, -1934.1362891, 0.0020754, 1 / 467441, -1 / 60616000];
const PERI = [83.3532465, 4069.0137287, -0.01032, -1 / 80053, 1 / 18999000];

/** The Moon's place in ecliptic-of-date spherical coordinates (rad, km) and their rates per century. */
export interface LunarSpherical { lon: number; lat: number; dist: number; dlon: number; dlat: number; ddist: number }

/** Geocentric ecliptic longitude, latitude (mean equinox of date, rad) and distance (km), with rates (per Julian century). */
export function moonSpherical(T: number): LunarSpherical {
  const [Lp, dLp] = poly(LP, T), [Dm, dDm] = poly(DD, T), [Ms, dMs] = poly(MS, T), [Mm, dMm] = poly(MM, T), [F, dF] = poly(FF, T);
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  let sl = 0, sr = 0, sb = 0, dsl = 0, dsr = 0, dsb = 0;
  for (let k = 0; k < TA.length; k += 6) {
    const d = TA[k], m = TA[k + 1], mp = TA[k + 2], f = TA[k + 3];
    const arg = (d * Dm + m * Ms + mp * Mm + f * F) * D, rate = (d * dDm + m * dMs + mp * dMm + f * dF) * D;
    const e = m === 0 ? 1 : m === 1 || m === -1 ? E : E * E;
    const s = Math.sin(arg), c = Math.cos(arg);
    sl += e * TA[k + 4] * s; dsl += e * TA[k + 4] * c * rate;
    sr += e * TA[k + 5] * c; dsr -= e * TA[k + 5] * s * rate;
  }
  for (let k = 0; k < TB.length; k += 5) {
    const d = TB[k], m = TB[k + 1], mp = TB[k + 2], f = TB[k + 3];
    const arg = (d * Dm + m * Ms + mp * Mm + f * F) * D, rate = (d * dDm + m * dMs + mp * dMm + f * dF) * D;
    const e = m === 0 ? 1 : m === 1 || m === -1 ? E : E * E;
    sb += e * TB[k + 4] * Math.sin(arg); dsb += e * TB[k + 4] * Math.cos(arg) * rate;
  }
  // Additive terms: Venus (A1), Jupiter (A2) and the Earth's flattening (L' - F, A3...).
  const A1 = (119.75 + 131.849 * T) * D, dA1 = 131.849 * D;
  const A2 = (53.09 + 479264.29 * T) * D, dA2 = 479264.29 * D;
  const A3 = (313.45 + 481266.484 * T) * D, dA3 = 481266.484 * D;
  const lp = Lp * D, dlp = dLp * D, mm = Mm * D, dmm = dMm * D, ff = F * D, dff = dF * D;
  sl += 3958 * Math.sin(A1) + 1962 * Math.sin(lp - ff) + 318 * Math.sin(A2);
  dsl += 3958 * Math.cos(A1) * dA1 + 1962 * Math.cos(lp - ff) * (dlp - dff) + 318 * Math.cos(A2) * dA2;
  sb += -2235 * Math.sin(lp) + 382 * Math.sin(A3) + 175 * Math.sin(A1 - ff) + 175 * Math.sin(A1 + ff) + 127 * Math.sin(lp - mm) - 115 * Math.sin(lp + mm);
  dsb += -2235 * Math.cos(lp) * dlp + 382 * Math.cos(A3) * dA3 + 175 * Math.cos(A1 - ff) * (dA1 - dff) + 175 * Math.cos(A1 + ff) * (dA1 + dff)
    + 127 * Math.cos(lp - mm) * (dlp - dmm) - 115 * Math.cos(lp + mm) * (dlp + dmm);
  return {
    lon: lp + sl * 1e-6 * D, dlon: dlp + dsl * 1e-6 * D,
    lat: sb * 1e-6 * D, dlat: dsb * 1e-6 * D,
    dist: 385000.56 + sr / 1000, ddist: dsr / 1000,
  };
}

const cache: { t: number; p: Vec3; v: Vec3 }[] = [];
let rotT = NaN, rot: Mat3 = [];

/** The Moon's geocentric position (m) and velocity (m/s) in the game's frame (ecliptic J2000) at game time t. */
export function moonGeocentric(t: number, pos: Vec3, vel?: Vec3): void {
  for (const c of cache) if (c.t === t) {
    pos.x = c.p.x; pos.y = c.p.y; pos.z = c.p.z;
    if (vel) { vel.x = c.v.x; vel.y = c.v.y; vel.z = c.v.z; }
    return;
  }
  const T = ttCenturies(t);
  const s = moonSpherical(T);
  const cl = Math.cos(s.lon), sl = Math.sin(s.lon), cb = Math.cos(s.lat), sb = Math.sin(s.lat);
  const r = s.dist * 1e3, dr = (s.ddist * 1e3) / CY, dl = s.dlon / CY, db = s.dlat / CY;
  const p = { x: r * cb * cl, y: r * cb * sl, z: r * sb };
  const v = {
    x: dr * cb * cl - r * sb * cl * db - r * cb * sl * dl,
    y: dr * cb * sl - r * sb * sl * db + r * cb * cl * dl,
    z: dr * sb + r * cb * db,
  };
  // The precession matrix turns a fraction of an arcsecond a day: remade once a game hour is plenty (under 0.02 m).
  if (!(Math.abs(T - rotT) * CY < 3600)) { rotT = T; rot = eclipticDateToJ2000(T); }
  apply3(rot, p, p); apply3(rot, v, v);
  cache.unshift({ t, p, v });
  if (cache.length > 2) cache.pop();
  pos.x = p.x; pos.y = p.y; pos.z = p.z;
  if (vel) { vel.x = v.x; vel.y = v.y; vel.z = v.z; }
}

/** GM of the Earth + Moon over GM of the Moon's share: the Earth sits this fraction of the Moon's geocentric vector from the barycentre. */
export const MOON_MASS_FRACTION = 4.9048695e12 / (3.986004418e14 + 4.9048695e12);

/**
 * The Moon's mean orbit at t as Kepler elements in the game's frame, for the
 * code that reasons with elements (periods, spheres of influence, drawn
 * orbit lines): the mean node and perigee of date, the mean eccentricity
 * 0.0549 and inclination 5.145 deg, and a semi-major axis that gives the
 * sidereal month (27.3217 d) under GM(Earth + Moon). Positions never come
 * from these: stateAt hands them to moonGeocentric.
 */
export function moonMeanElements(t: number, orbitMu: number): Elements {
  const T = ttCenturies(t);
  const node = poly(NODE, T)[0] * D, peri = poly(PERI, T)[0] * D, L = poly(LP, T)[0] * D;
  const n = poly(LP, T)[1] * D / CY; // rad/s, sidereal-ish (from the equinox of date: adds 0.0014 %)
  const a = Math.cbrt(orbitMu / (n * n));
  const i = 5.145 * D, e = 0.0549;
  // Normal and perigee direction in ecliptic-of-date axes, then into the game's frame.
  const R = eclipticDateToJ2000(T);
  const h = apply3(R, { x: Math.sin(i) * Math.sin(node), y: -Math.sin(i) * Math.cos(node), z: Math.cos(i) });
  const w = peri - node; // argument of perigee (in the orbit's plane, from the node)
  const nx = Math.cos(node), ny = Math.sin(node);
  const q = { x: -Math.cos(i) * ny, y: Math.cos(i) * nx, z: Math.sin(i) }; // in-plane, 90 deg on from the node
  const pDir = apply3(R, { x: nx * Math.cos(w) + q.x * Math.sin(w), y: ny * Math.cos(w) + q.y * Math.sin(w), z: q.z * Math.sin(w) });
  const inc = Math.acos(Math.max(-1, Math.min(1, h.z)));
  const lan = Math.atan2(h.x, -h.y);
  const nl = { x: Math.cos(lan), y: Math.sin(lan), z: 0 };
  const ql = { x: -Math.cos(inc) * nl.y, y: Math.cos(inc) * nl.x, z: Math.sin(inc) };
  const argp = Math.atan2(pDir.x * ql.x + pDir.y * ql.y + pDir.z * ql.z, pDir.x * nl.x + pDir.y * nl.y);
  return { a, e, i: inc, lan, argp, M0: L - peri, epoch: t };
}
