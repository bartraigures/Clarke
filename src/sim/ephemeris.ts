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
//   other moons  fitted to JPL's satellite ephemerides (satEph below;
//             the numbers in moonfits.ts, made by tools/astro/fitmoons.py).
//
// Time: TT (timescale.ts).

import { stateAtAnomaly, solveKepler, wrapPi, type Elements, type Ephemeris, type Vec3 } from './kepler';
import { MOON_MASS_FRACTION, moonGeocentric, moonMeanElements } from './lunar';
import { apply3, EQ_TO_ECL, mul3, rotX, rotZ, type Mat3 } from './astro';
import { gameTimeOfTT, ttCenturies, ttDays } from './timescale';
import { PLANET_CORR } from './moonfits';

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

/**
 * Corrections to a Table 1 planet (moonfits.ts PLANET_CORR, fitted by
 * tools/astro/fitplanets.py to JPL Horizons DE441, 1969-2030): rows of
 * [P days, radius C, S, along-track C, S, normal C, S], each a fraction of
 * the distance times cos / sin (2 pi T / P), T days TT from the fit epoch.
 * They are the planets' pulls on each other, which Table 1's straight-line
 * rates leave out.
 */
export type PlanetCorr = [number, number, number, number, number, number, number][];

/** A planet on JPL's elements with their rates, and corrections if given (heliocentric, m and m/s). */
export function jplPlanet(row: PlanetRow, corr?: PlanetCorr): Ephemeris {
  // Position from the elements of date; velocity its centred difference over a minute (the two-body velocity misses
  // the elements' own turning by up to a centimetre a second, enough to show against the positions).
  const state = withVelocity((t: number, pos: Vec3) => {
    const { el } = rowElements(row, ttCenturies(t));
    stateAtAnomaly(el, 1, solveKepler(el.M0, el.e), pos);
    if (!corr) return;
    const T = ttDays(t) - FIT_EPOCH_DAYS;
    let dr = 0, dl = 0, db = 0;
    for (const [P, rc, rs, lc, ls, bc, bs] of corr) {
      const w = (2 * Math.PI * T) / P, c = Math.cos(w), s = Math.sin(w);
      dr += rc * c + rs * s; dl += lc * c + ls * s; db += bc * c + bs * s;
    }
    const r = Math.hypot(pos.x, pos.y, pos.z);
    const si = Math.sin(el.i), n = { x: Math.sin(el.lan) * si, y: -Math.cos(el.lan) * si, z: Math.cos(el.i) };
    const u = { x: pos.x / r, y: pos.y / r, z: pos.z / r };
    const tv = { x: n.y * u.z - n.z * u.y, y: n.z * u.x - n.x * u.z, z: n.x * u.y - n.y * u.x };
    pos.x += r * (dr * u.x + dl * tv.x + db * n.x);
    pos.y += r * (dr * u.y + dl * tv.y + db * n.y);
    pos.z += r * (dr * u.z + dl * tv.z + db * n.z);
  }, 60);
  return {
    state,
    // The elements of date, epoch t: plain Kepler propagation from them runs true for a while.
    mean: (t) => ({ ...rowElements(row, ttCenturies(t)).el, epoch: t }),
    refresh: 10 * DAYS,
  };
}

/** PLANET_CORR.emb on the Earth-Moon barycentre (22" -> 7"): on. A switch for tests comparing the two. */
export const EMB_CORR = { on: true };
const embPlain = jplPlanet(JPL_TABLE1.emb), embFit = jplPlanet(JPL_TABLE1.emb, PLANET_CORR.emb);
const emb: Ephemeris = {
  state: (t, pos, vel) => (EMB_CORR.on ? embFit : embPlain).state(t, pos, vel),
  mean: embPlain.mean,
  refresh: embPlain.refresh,
};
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

// ------------------------------------------------------------------ moons

/**
 * A moon's orbit fitted to JPL's own ephemeris (tools/astro/fitmoons.py: JPL
 * Horizons vectors, 2024-2031 every 2 days, from JPL's satellite
 * ephemerides mar099, jup365/jup347, sat441, ura184, nep098,
 * plu060; generated into moonfits.ts). The form, the one fitmoons.py fits:
 *
 *   in the axes of a reference plane (pole: J2000 right ascension and
 *   declination; x at its ascending node on the ICRF equator; the moon's
 *   Laplace plane, or for Himalia and Nereid the ecliptic):
 *     e-vector (e cos peri, e sin peri) turning at periRate, inclination
 *     vector tan(i/2) (cos node, sin node) turning at nodeRate, mean
 *     longitude lam + n T; each plus periodic terms (kind, period P days,
 *     C cos(2 pi T / P) + S sin(2 pi T / P)): 'l' in the mean longitude
 *     (deg), 'k' 'h' in the e-vector, 'q' 'p' in the inclination vector;
 *     the Kepler ellipse of those, then 'a' terms scale the radius and 'b'
 *     terms move it along the orbit's normal (times a).
 *   T: days TT from the fit epoch.
 *
 * The periodic terms stand in for the resonances (Io-Europa-Ganymede,
 * Mimas-Tethys, Enceladus-Dione, Titan-Hyperion), the neighbours' pulls
 * (the Uranian moons) and the Sun's (Iapetus, Himalia, Nereid). Their
 * periods are the true ones (fitmoons.py places a peak that the sampling
 * folds onto a slower one at the moon's own frequency combination, and the
 * velocities in the fit tell such placements apart). Fitted to 2000-2050
 * (every 4 days, with 2024-2031 every 2 days); errors against JPL:
 * astrofixture.test.ts, astrocompare.test.ts. Outside the fitted years the
 * mean motions and rates carry on, but the terms do not extrapolate well:
 * fitted to 40 of the 50 years, the 10 left out were tens to hundreds of km
 * off for most moons, thousands for Iapetus, Hyperion and Nereid.
 */
export interface SatFit {
  /** Semi-major axis (mean distance), km. */
  a: number;
  e: number;
  /** Longitude of periapsis (node + argument), inclination, node, mean longitude, all deg at the epoch in the plane's axes. */
  peri: number; i: number; node: number; lam: number;
  /** Mean motion and the turning of the periapsis and node, deg/day. */
  n: number; periRate: number; nodeRate: number;
  /** The reference plane's pole, J2000 RA and Dec, deg. */
  pole: [number, number];
  terms?: [string, number, number, number][];
}

/** The fits' epoch: JD 2461589.0 TT (2027-07-02 12:00 TT), in days from J2000.0. */
export const FIT_EPOCH_DAYS = 2461589.0 - 2451545.0;

interface SatLocal { k: number; h: number; q: number; p: number; lam: number; rad: number; lat: number }

function satLocal(s: SatFit, T: number, withTerms: boolean, out: SatLocal): SatLocal {
  const e = s.e, peri = s.peri * D + s.periRate * D * T;
  const ti = Math.tan((s.i * D) / 2), node = s.node * D + s.nodeRate * D * T;
  out.k = e * Math.cos(peri); out.h = e * Math.sin(peri);
  out.q = ti * Math.cos(node); out.p = ti * Math.sin(node);
  out.lam = (s.lam + s.n * T) * D; out.rad = 0; out.lat = 0;
  if (withTerms && s.terms) for (const [what, P, C, S] of s.terms) {
    const w = (2 * Math.PI * T) / P, v = C * Math.cos(w) + S * Math.sin(w);
    switch (what) {
      case 'l': out.lam += v * D; break;
      case 'k': out.k += v; break;
      case 'h': out.h += v; break;
      case 'q': out.q += v; break;
      case 'p': out.p += v; break;
      case 'a': out.rad += v; break;
      case 'b': out.lat += v; break;
    }
  }
  return out;
}

/** Elements (in the plane's axes) of a SatLocal; a in m. */
function localElements(l: SatLocal, aM: number, epoch: number): Elements {
  const e = Math.min(Math.hypot(l.k, l.h), 0.99), peri = Math.atan2(l.h, l.k);
  const i = 2 * Math.atan(Math.hypot(l.q, l.p)), node = Math.atan2(l.p, l.q);
  return { a: aM, e, i, lan: node, argp: peri - node, M0: wrapPi(l.lam - peri), epoch };
}

/** A moon on its fitted orbit (relative to its planet, m and m/s). */
export function satEph(s: SatFit): Ephemeris {
  const P = planeAxes(s.pole[0], s.pole[1]);
  const n = (s.n * D) / DAYS;
  const L: SatLocal = { k: 0, h: 0, q: 0, p: 0, lam: 0, rad: 0, lat: 0 };
  const tmp = { x: 0, y: 0, z: 0 };
  const place = (t: number, out: Vec3) => {
    satLocal(s, ttDays(t) - FIT_EPOCH_DAYS, true, L);
    const el = localElements(L, s.a * 1e3, 0);
    stateAtAnomaly(el, 1, solveKepler(el.M0, el.e), tmp);
    if (L.rad || L.lat) {
      // Along the normal: Rz(node) Rx(i) z = (sin node sin i, -cos node sin i, cos i).
      const f = 1 + L.rad, b = L.lat * s.a * 1e3, si = Math.sin(el.i);
      tmp.x = tmp.x * f + b * Math.sin(el.lan) * si;
      tmp.y = tmp.y * f - b * Math.cos(el.lan) * si;
      tmp.z = tmp.z * f + b * Math.cos(el.i);
    }
    apply3(P, tmp, out);
  };
  const L0: SatLocal = { ...L };
  return {
    // Velocity by a centred difference over 20 s: the periodic terms move it too.
    state: withVelocity(place, 20),
    // Its mean orbit at t (no periodic terms), with the semi-major axis that gives n under mu (what Kepler code expects).
    mean: (t, mu) => elementsInFrame(P, localElements(satLocal(s, ttDays(t) - FIT_EPOCH_DAYS, false, L0), Math.cbrt(mu / (n * n)), t)),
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
 * Amalthea, Mimas) on a plain Kepler ellipse: its fitted orbit as it is at the
 * fit epoch (2027-07-02), periodic terms in longitude included there, with
 * the semi-major axis that gives that mean motion under point-mass gravity
 * (as ships feel it), and no turning of node or apse: a ship holding station
 * beside it rides a plain ellipse and must stay with it. Exact at the epoch;
 * away from it the real node and apse turn (Phobos's in about 2.3 years:
 * up to ~600 km off by mid-2026 or mid-2028), and Mimas's 70.8-year
 * libration bends its longitude (thousands of km within a few years).
 * astrocompare.test.ts prints the figures.
 */
export function satKepler(s: SatFit, orbitMu: number): Elements {
  // The slow terms (periods over 20 orbits: Mimas's libration) as they are at the epoch, in value and slope; the
  // quick ones average out.
  const slow = (s.terms ?? []).filter(([, P]) => Math.abs(P) > (20 * 360) / s.n);
  const L: SatLocal = { k: 0, h: 0, q: 0, p: 0, lam: 0, rad: 0, lat: 0 };
  satLocal({ ...s, terms: slow }, 0, true, L);
  let ndeg = s.n;
  for (const [what, P, , S] of slow) if (what === 'l') ndeg += (S * 2 * Math.PI) / P;
  const n = (ndeg * D) / DAYS;
  const el = localElements(L, Math.cbrt(orbitMu / (n * n)), gameTimeOfTT(2451545.0 + FIT_EPOCH_DAYS));
  return elementsInFrame(planeAxes(s.pole[0], s.pole[1]), el);
}
