// Ephemerides: where Sol's planets and moons really are on a date.
//
// Each is an Ephemeris (kepler.ts) hung on a body's elements, so stateAt, and
// with it everything that asks where a body is (System.update, ship.ts sphere
// hand-offs and rails, the autopilots, the traffic records, the renderer),
// gets the theory's answer. All of them are pure functions of time: exact
// under any warp, the same on every machine.
//
//   planets   JPL "Approximate Positions of the Planets" (E. M. Standish,
//             JPL/SSD), Table 1 (1800-2050): J2000 elements and their rates
//             per century, so perihelia turn and nodes slide. Standish gives
//             the errors over 1800-2050 as (RA, Dec, distance): Mercury 15",
//             1", 1e-6 AU... Venus 20", 1", 4e-6; EM barycentre 20", 8", 6e-6;
//             Mars 40", 2", 25e-6; Jupiter 400", 10", 600e-6; Saturn 600",
//             25", 1500e-6; Uranus 50", 2", 1000e-6; Neptune 10", 1", 200e-6
//             (CHECK: the table's own header). Jupiter's and Saturn's are the
//             great inequality that linear rates cannot follow.
//   Earth     The JPL elements are the Earth-Moon barycentre's. The Earth is
//             4,671 km from it, towards the opposite side from the Moon: so
//             Earth = barycentre - Moon (geocentric) x m_Moon / (m_Earth + m_Moon),
//             and the Moon, a child of the Earth, comes out right too.
//   Moon      lunar.ts (Meeus ch. 47, ELP-2000/82 truncated).
//   Galilean  Lieske's E5 theory as Meeus ch. 44 gives it (mean longitudes,
//             perijoves and nodes with their rates, the largest periodic
//             terms in longitude, latitude and radius).
//   others    Mean elements at J2000 (JPL/SSD planetary satellite mean
//             elements) about each moon's Laplace plane, with the node and
//             periapsis turning at the rate the planet's oblateness (J2)
//             gives. See sol.ts for the numbers and their sources.
//
// Time: TT (timescale.ts).

import { stateAtAnomaly, solveKepler, wrapPi, type Elements, type Ephemeris, type Vec3, elementsFromState } from './kepler';
import { MOON_MASS_FRACTION, moonGeocentric, moonMeanElements } from './lunar';
import { apply3, eclipticDateToJ2000, EQ_TO_ECL, mul3, rotX, rotZ, type Mat3 } from './astro';
import { ttCenturies, ttDays } from './timescale';

const D = Math.PI / 180;
const AU = 1.495978707e11;
const DAYS = 86400;

// ------------------------------------------------------------------ planets

/** JPL Table 1 row: a (AU), e, I, L, long. perihelion, long. node (deg), then the same per century. */
export type PlanetRow = [number, number, number, number, number, number, number, number, number, number, number, number];

/** CHECK: JPL/SSD "Approximate Positions of the Planets", Table 1 (valid 1800-2050), mean ecliptic and equinox of J2000. */
export const JPL_TABLE1: Record<string, PlanetRow> = {
  mercury: [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  venus: [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255, 0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418],
  emb: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
  mars: [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  jupiter: [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  saturn: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
  uranus: [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503, -0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
  neptune: [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574, 0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
};

/** The row's elements at T (Julian centuries TT). */
function rowElements(r: PlanetRow, T: number): { el: Elements } {
  const a = (r[0] + r[6] * T) * AU, e = r[1] + r[7] * T, I = (r[2] + r[8] * T) * D;
  const L = (r[3] + r[9] * T) * D, peri = (r[4] + r[10] * T) * D, node = (r[5] + r[11] * T) * D;
  return { el: { a, e, i: I, lan: node, argp: peri - node, M0: wrapPi(L - peri), epoch: 0 } };
}

/** A planet on JPL's elements with their rates (heliocentric, m and m/s). */
export function jplPlanet(row: PlanetRow): Ephemeris {
  // Position from the elements of date; velocity its centred difference over a minute (the two-body velocity misses
  // the elements' own turning by up to a centimetre a second, enough to show against the positions).
  const state = withVelocity((t: number, pos: Vec3) => {
    const { el } = rowElements(row, ttCenturies(t));
    stateAtAnomaly(el, 1, solveKepler(el.M0, el.e), pos);
  }, 60);
  return {
    state,
    // The elements of date, epoch t: plain Kepler propagation from them runs true for a while.
    mean: (t) => ({ ...rowElements(row, ttCenturies(t)).el, epoch: t }),
    refresh: 10 * DAYS,
  };
}

const emb = jplPlanet(JPL_TABLE1.emb);
const mB = { x: 0, y: 0, z: 0 }, mBv = { x: 0, y: 0, z: 0 };

/** The Earth: the barycentre's JPL elements less the Moon's share of the pair. */
export const EARTH_EPH: Ephemeris = {
  state(t, pos, vel) {
    emb.state(t, pos, vel);
    moonGeocentric(t, mB, vel ? mBv : undefined);
    pos.x -= MOON_MASS_FRACTION * mB.x; pos.y -= MOON_MASS_FRACTION * mB.y; pos.z -= MOON_MASS_FRACTION * mB.z;
    if (vel) { vel.x -= MOON_MASS_FRACTION * mBv.x; vel.y -= MOON_MASS_FRACTION * mBv.y; vel.z -= MOON_MASS_FRACTION * mBv.z; }
  },
  mean: emb.mean,
  refresh: emb.refresh,
};

/** The Moon (geocentric). */
export const MOON_EPH: Ephemeris = {
  state: moonGeocentric,
  mean: moonMeanElements,
  refresh: 0.25 * DAYS,
};

// ------------------------------------------------------------------ helpers

/** Velocity by a centred difference of a position function (for theories given as positions only). */
function withVelocity(place: (t: number, out: Vec3) => void, h: number): (t: number, pos: Vec3, vel?: Vec3) => void {
  const a = { x: 0, y: 0, z: 0 }, b = { x: 0, y: 0, z: 0 };
  const cache: { t: number; p: Vec3; v: Vec3 | null }[] = [];
  return (t, pos, vel) => {
    for (const c of cache) if (c.t === t && (c.v || !vel)) {
      pos.x = c.p.x; pos.y = c.p.y; pos.z = c.p.z;
      if (vel && c.v) { vel.x = c.v.x; vel.y = c.v.y; vel.z = c.v.z; }
      return;
    }
    place(t, pos);
    let v: Vec3 | null = null;
    if (vel) {
      place(t - h, a); place(t + h, b);
      vel.x = (b.x - a.x) / (2 * h); vel.y = (b.y - a.y) / (2 * h); vel.z = (b.z - a.z) / (2 * h);
      v = { x: vel.x, y: vel.y, z: vel.z };
    }
    cache.unshift({ t, p: { x: pos.x, y: pos.y, z: pos.z }, v });
    if (cache.length > 3) cache.pop();
  };
}

/**
 * Elements given in some plane's axes (M: that frame to the game's) as
 * elements in the game's frame: the same orbit, its node, inclination and
 * argument of periapsis counted from the ecliptic.
 */
export function elementsInFrame(M: Mat3, el: Elements): Elements {
  const cO = Math.cos(el.lan), sO = Math.sin(el.lan), ci = Math.cos(el.i), si = Math.sin(el.i), cw = Math.cos(el.argp), sw = Math.sin(el.argp);
  const h = apply3(M, { x: si * sO, y: -si * cO, z: ci });
  const p = apply3(M, { x: cO * cw - sO * sw * ci, y: sO * cw + cO * sw * ci, z: sw * si });
  const i = Math.acos(Math.max(-1, Math.min(1, h.z)));
  const lan = Math.hypot(h.x, h.y) < 1e-12 ? 0 : Math.atan2(h.x, -h.y);
  const nx = Math.cos(lan), ny = Math.sin(lan), qx = -Math.cos(i) * ny, qy = Math.cos(i) * nx, qz = Math.sin(i);
  const argp = Math.atan2(p.x * qx + p.y * qy + p.z * qz, p.x * nx + p.y * ny);
  return { ...el, i, lan, argp };
}

/**
 * Axes of a reference plane given by its pole (J2000 right ascension and
 * declination, deg): columns x towards the plane's ascending node on the
 * ICRF equator (RA + 90 deg, as the IAU counts), z the pole, in the game's
 * ecliptic axes.
 */
export function planeAxes(raDeg: number, decDeg: number): Mat3 {
  // Rz(ra + 90) Rx(90 - dec) in equatorial axes, then to the ecliptic.
  return mul3(EQ_TO_ECL, mul3(rotZ((raDeg + 90) * D), rotX((90 - decDeg) * D)));
}

// ------------------------------------------------------------------ Galilean moons

// Lieske E5 (Meeus 1998 ch. 44, CHECK). t: days TT from JDE 2443000.5. Angles deg.
const E5_EPOCH = 2443000.5 - 2451545.0; // days from J2000
/** Jupiter's equatorial radius as the theory's unit, km: from the four mean distances 421,700, 671,034, 1,070,412 and 1,882,709 km (CHECK). */
const E5_RADIUS = 71416;

interface E5 { l: number[]; pi: number[]; om: number[]; psi: number; G: number; Gp: number; Pi: number; phi: number }
function e5Args(t: number): E5 {
  const l = [106.07719 + 203.48895579 * t, 175.73161 + 101.374724735 * t, 120.55883 + 50.317609207 * t, 84.44459 + 21.571071177 * t];
  const pi = [97.0881 + 0.16138586 * t, 154.8663 + 0.04726307 * t, 188.184 + 0.00712734 * t, 335.2868 + 0.00184 * t];
  const om = [312.3346 - 0.13279386 * t, 100.4411 - 0.03263064 * t, 119.1942 - 0.00717703 * t, 322.6186 - 0.00175934 * t];
  const Gam = 0.33033 * Math.sin((163.679 + 0.0010512 * t) * D) + 0.03439 * Math.sin((34.486 - 0.0161731 * t) * D);
  return {
    l, pi, om,
    psi: 316.5182 - 0.00000208 * t,
    G: 30.23756 + 0.0830925701 * t + Gam,
    Gp: 31.97853 + 0.0334597339 * t,
    Pi: 13.469942,
    phi: 199.6766 + 0.1737919 * t,
  };
}
const sd = (x: number) => Math.sin(x * D), cd = (x: number) => Math.cos(x * D);

/** Longitude (deg, from the B1950 equinox along the ecliptic to Jupiter's equator's node, then along the equator), latitude (rad) and radius (km) of moon k. */
function e5Moon(k: number, t: number): { L: number; B: number; r: number; psi: number } {
  const { l, pi, om, psi, G, Gp, Pi, phi } = e5Args(t);
  const [l1, l2, l3, l4] = l, [p1, p2, p3, p4] = pi, [w1, w2, w3, w4] = om;
  let S = 0, X = 0, Bs = 0, a = 0;
  if (k === 0) {
    S = 0.47259 * sd(2 * (l1 - l2)) - 0.03478 * sd(p3 - p4) + 0.01081 * sd(l2 - 2 * l3 + p3) + 0.00738 * sd(phi) + 0.00713 * sd(l2 - 2 * l3 + p2)
      - 0.00674 * sd(p1 + p3 - 2 * Pi - 2 * G) + 0.00666 * sd(l2 - 2 * l3 + p4) + 0.00445 * sd(l1 - p3) - 0.00354 * sd(l1 - l2) + 0.00317 * sd(2 * psi - 2 * Pi);
    a = 5.90569;
    X = -0.0041339 * cd(2 * (l1 - l2)) - 0.0000387 * cd(l1 - p3) - 0.0000214 * cd(l1 - p4) + 0.000017 * cd(l1 - l2);
  } else if (k === 1) {
    S = 1.06476 * sd(2 * (l2 - l3)) + 0.04256 * sd(l1 - 2 * l2 + p3) + 0.03581 * sd(l2 - p3) + 0.02395 * sd(l1 - 2 * l2 + p4) + 0.01984 * sd(l2 - p4)
      - 0.01778 * sd(phi) + 0.01654 * sd(l2 - p2) + 0.01334 * sd(l2 - 2 * l3 + p2) + 0.01294 * sd(p3 - p4) - 0.01142 * sd(l2 - l3) - 0.01057 * sd(G)
      - 0.00775 * sd(2 * (psi - Pi)) + 0.00524 * sd(2 * (l1 - l2)) - 0.0046 * sd(l1 - l3) + 0.00316 * sd(psi - 2 * G + w3 - 2 * Pi);
    a = 9.39657;
    X = 0.0093848 * cd(l1 - l2) - 0.0003116 * cd(l2 - p3) - 0.0001744 * cd(l2 - p4) - 0.0001442 * cd(l2 - p2) + 0.0000553 * cd(l2 - l3) + 0.0000523 * cd(l1 - l3);
  } else if (k === 2) {
    S = 0.1649 * sd(l3 - p3) + 0.09081 * sd(l3 - p4) - 0.06907 * sd(l2 - l3) + 0.03784 * sd(p3 - p4) + 0.01846 * sd(2 * (l3 - l4)) - 0.0134 * sd(G)
      - 0.01014 * sd(2 * (psi - Pi)) + 0.00704 * sd(l2 - 2 * l3 + p3) - 0.0062 * sd(l2 - 2 * l3 + p2) - 0.00541 * sd(l3 - l4) + 0.00381 * sd(l2 - 2 * l3 + p4)
      + 0.00235 * sd(psi - w3) + 0.00198 * sd(psi - w4) + 0.00176 * sd(phi) + 0.0013 * sd(3 * (l3 - l4)) + 0.00125 * sd(l1 - l3) - 0.00119 * sd(5 * Gp - 2 * G + 52.225);
    a = 14.98832;
    X = -0.0014388 * cd(l3 - p3) - 0.0007919 * cd(l3 - p4) + 0.0006342 * cd(l2 - l3) - 0.0001761 * cd(2 * (l3 - l4)) + 0.0000294 * cd(l3 - l4);
  } else {
    S = 0.84287 * sd(l4 - p4) + 0.03431 * sd(p4 - p3) - 0.03305 * sd(2 * (psi - Pi)) - 0.03211 * sd(G) - 0.01862 * sd(l4 - p3) + 0.01186 * sd(psi - w4)
      + 0.00623 * sd(l4 + p4 - 2 * G - 2 * Pi) + 0.00387 * sd(2 * (l4 - p4)) - 0.00284 * sd(5 * Gp - 2 * G + 52.225) - 0.00234 * sd(2 * (psi - p4))
      - 0.00223 * sd(l3 - l4) - 0.00208 * sd(l4 - Pi) + 0.00178 * sd(psi + w4 - 2 * p4) + 0.00134 * sd(p4 - Pi) + 0.00125 * sd(2 * (l4 - G - Pi));
    a = 26.36273;
    X = -0.0073546 * cd(l4 - p4) + 0.0001621 * cd(l4 - p3) + 0.0000974 * cd(l3 - l4) - 0.0000543 * cd(l4 + p4 - 2 * Pi - 2 * G);
  }
  const L = l[k] + S;
  if (k === 0) Bs = 0.0006393 * sd(L - w1) + 0.0001825 * sd(L - w2) + 0.0000329 * sd(L - w3) - 0.0000311 * sd(L - psi);
  else if (k === 1) Bs = 0.0081004 * sd(L - w2) + 0.0004512 * sd(L - w3) - 0.0003284 * sd(L - psi) + 0.000116 * sd(L - w4);
  else if (k === 2) Bs = 0.0032402 * sd(L - w3) - 0.0016911 * sd(L - psi) + 0.0006847 * sd(L - w4) - 0.0002797 * sd(L - w2);
  else Bs = -0.0076579 * sd(L - psi) + 0.0044134 * sd(L - w4) - 0.0005112 * sd(L - w3) + 0.0000773 * sd(L + psi - 2 * Pi - 2 * G);
  return { L, B: Math.atan(Bs), r: a * (1 + X) * E5_RADIUS * 1e3, psi };
}

/**
 * From Jupiter's equator to the game's frame (Meeus ch. 44): the theory's
 * axes have x at the node of Jupiter's equator on its orbit (longitude psi,
 * counted along the B1950 ecliptic to the orbit's node, then along the
 * orbit), the equator inclined I = 3.120262 deg to the orbit; the orbit's
 * node and inclination on the B1950 ecliptic are Meeus's ch. 31 elements of
 * date at B1950 (100.464441 + 1.0209550 T..., 1.303270 - 0.0054966 T...,
 * CHECK). Rz(node) Rx(incl) Rz(psi - node) Rx(I), then precessed from B1950.
 */
const B1950 = (2433282.4235 - 2451545.0) / 36525;
const JUP_ORBIT_B1950 = {
  node: (100.464441 + 1.020955 * B1950 + 0.00040117 * B1950 ** 2) * D,
  incl: (1.30327 - 0.0054966 * B1950 + 0.00000465 * B1950 ** 2) * D,
};
function jupiterEquatorToGame(psiDeg: number, IDeg: number): Mat3 {
  const { node, incl } = JUP_ORBIT_B1950;
  return mul3(eclipticDateToJ2000(B1950), mul3(rotZ(node), mul3(rotX(incl), mul3(rotZ(psiDeg * D - node), rotX(IDeg * D)))));
}
let jupRotDay = NaN, jupRot: Mat3 = [];

function galileanPlace(k: number): (t: number, out: Vec3) => void {
  return (t, out) => {
    const d = ttDays(t), te = d - E5_EPOCH;
    const m = e5Moon(k, te);
    const u = (m.L - m.psi) * D, cb = Math.cos(m.B);
    out.x = m.r * Math.cos(u) * cb; out.y = m.r * Math.sin(u) * cb; out.z = m.r * Math.sin(m.B);
    // The frame moves by thousandths of a degree a century: remade once a game day.
    const day = Math.floor(d);
    if (day !== jupRotDay) { jupRotDay = day; jupRot = jupiterEquatorToGame(m.psi, 3.120262 + 0.0006 * ((day - B1950 * 36525) / 36525)); }
    apply3(jupRot, out, out);
  };
}

const E5_N = [203.48895579, 101.374724735, 50.317609207, 21.571071177];
/** Mean eccentricities (forced for Io and Europa) and inclinations to Jupiter's equator, deg (CHECK: JPL/SSD mean elements). */
const E5_E = [0.0041, 0.0094, 0.0013, 0.0074], E5_I = [0.036, 0.466, 0.177, 0.192];

/** Io, Europa, Ganymede, Callisto (k = 0..3), jovicentric. */
export function galileanEph(k: number): Ephemeris {
  const state = withVelocity(galileanPlace(k), 20);
  const n = (E5_N[k] * D) / DAYS;
  return {
    state,
    // The theory's mean orbit: mean longitude, perijove and node on Jupiter's equator, the mean e and i.
    mean: (t, mu) => {
      const te = ttDays(t) - E5_EPOCH, g = e5Args(te), psi = g.psi;
      const lan = (g.om[k] - psi) * D, peri = (g.pi[k] - psi) * D, lam = (g.l[k] - psi) * D;
      const local: Elements = { a: Math.cbrt(mu / (n * n)), e: E5_E[k], i: E5_I[k] * D, lan, argp: peri - lan, M0: wrapPi(lam - peri), epoch: t };
      const d = ttDays(t);
      return elementsInFrame(jupiterEquatorToGame(psi, 3.120262 + 0.0006 * ((d - B1950 * 36525) / 36525)), local);
    },
    refresh: 0.5 * DAYS,
  };
}

// ------------------------------------------------------------------ other moons

/**
 * A moon on mean elements about its Laplace plane, with the node regressing
 * and the periapsis advancing at the first-order rate from the planet's J2:
 * k = 3/2 n J2 (R/a)^2 (both, opposite ways). Its mean longitude runs at the
 * observed rate n, so the J2 rate does not touch where along the orbit it is.
 */
export interface SatMean {
  /** km */ a: number; e: number;
  /** Argument of periapsis, mean anomaly, inclination, node (deg) at J2000 (TDB), in the Laplace plane counted from its node on the ICRF equator. */
  w: number; M: number; i: number; node: number;
  /** Mean motion (of the mean longitude), deg/day. */
  n: number;
  /** The Laplace plane's pole, J2000 RA and Dec (deg). */
  pole: [number, number];
  /** The planet's J2 and the radius it is given for, m. Absent: no precession. */
  j2?: [number, number];
}

export function satEph(s: SatMean): Ephemeris {
  const P = planeAxes(s.pole[0], s.pole[1]);
  const n = (s.n * D) / DAYS;
  const k = s.j2 ? 1.5 * n * s.j2[0] * (s.j2[1] / (s.a * 1e3)) ** 2 : 0; // rad/s
  const lam0 = (s.node + s.w + s.M) * D, peri0 = (s.node + s.w) * D;
  const muEff = n * n * (s.a * 1e3) ** 3;
  const local = (t: number): Elements => {
    const T = ttDays(t) * DAYS;
    const node = s.node * D - k * T, peri = peri0 + k * T, lam = lam0 + n * T;
    return { a: s.a * 1e3, e: s.e, i: s.i * D, lan: node, argp: peri - node, M0: wrapPi(lam - peri), epoch: 0 };
  };
  const tmp = { x: 0, y: 0, z: 0 }, tmv = { x: 0, y: 0, z: 0 };
  const state = (t: number, pos: Vec3, vel?: Vec3) => {
    const el = local(t);
    stateAtAnomaly(el, muEff, solveKepler(el.M0, el.e), tmp, vel ? tmv : undefined);
    apply3(P, tmp, pos);
    if (vel) apply3(P, tmv, vel);
  };
  return {
    state,
    // Its mean orbit at t, with the semi-major axis that gives n under mu (what Kepler code expects).
    mean: (t, mu) => elementsInFrame(P, { ...local(t), a: Math.cbrt(mu / (n * n)), epoch: t }),
    refresh: Math.max(0.25 * DAYS, Math.min(30 * DAYS, (2 * Math.PI / n) / 4)),
  };
}

/** Elements for the body's def: the ephemeris's mean set at J2000, carrying the ephemeris. */
export function ephElements(eph: Ephemeris, mu: number, t = 0): Elements {
  return withEph(eph.mean(t, mu), eph);
}

/**
 * Hang an ephemeris on elements. Not enumerable: a copy ({ ...el }, as a ship
 * holding station beside a body takes its orbit) or a save (JSON) gets the
 * plain mean ellipse, never the body's own path.
 */
export function withEph(el: Elements, eph: Ephemeris): Elements {
  return Object.defineProperty({ ...el }, 'eph', { value: eph, enumerable: false });
}

/**
 * A moon too small to be orbited (no sphere of influence: Phobos, Deimos,
 * Amalthea, Mimas) on a plain Kepler ellipse from its mean elements, with the
 * semi-major axis that gives its observed mean motion under point-mass
 * gravity (as ships feel it), and no turning of node or apse: a ship holding
 * station beside it rides a plain ellipse and must stay with it. Costs the
 * position up to about e a + i a (Phobos ~300 km, Mimas ~8,000 km) as the
 * real node and apse turn.
 */
export function satKepler(s: SatMean, orbitMu: number): Elements {
  const n = (s.n * D) / DAYS, a = Math.cbrt(orbitMu / (n * n)) / 1e3;
  const p = { x: 0, y: 0, z: 0 }, v = { x: 0, y: 0, z: 0 };
  satEph({ ...s, a, j2: undefined }).state(0, p, v);
  return elementsFromState(p, v, orbitMu, 0); // (the state at game time 0: satEph turns it into TT itself)
}
