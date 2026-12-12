// The real comets (docs/comets.md, stage C0), on their true paths.
//
// The data (cometdata.ts, from JPL Horizons) is one set of osculating
// heliocentric elements a year, 2020-2070, with Jupiter's pull and each comet's
// own outgassing already integrated in. A single fixed Kepler orbit would drift
// from the truth by days per orbit for the Jupiter-family comets; instead:
//
//   - Motion: the comet's state at time t is a blend of the two Kepler states
//     propagated from the rows either side of t. The weight runs from 0 to 1
//     across the year as a smooth step (3x^2 - 2x^3 of the fraction of the
//     year gone), so at each row's epoch both position and velocity are
//     exactly that row's: nothing jumps at a change-over. The velocity is the
//     exact time derivative of the blended position. Outside 2020-2070 the
//     first or last row's orbit is used on its own.
//     Accuracy: the rows are a year apart and a Kepler orbit propagated for
//     half a year from a heliocentric osculating set is off by tens of
//     thousands of km (more near Jupiter), so mid-year positions are good to
//     roughly that. At each row epoch they are JPL's, and perihelion times
//     agree with JPL's (the nearest row's) to hours.
//   - def.elements: other code (ship.ts, autopilot.ts) propagates a body by
//     stateAt(def.elements). System.update keeps it an osculating set: when
//     game time is more than COMET_REFRESH from its epoch (either way, so a big jump
//     back in time is covered too), it is remade from the blended state, so it
//     reproduces the blend exactly at its epoch and closely for a while round it.
//
// Nothing here knows about rendering.
import { elementsFromState, periapsisTime, stateAt, vec3, wrapPi, type Elements, type Vec3 } from './kepler';
import { COMET_DATA, type CometData } from './cometdata';
import type { BodyDef } from './sol';

const D = Math.PI / 180;
const G = 6.6743e-11;
/** The Sun's GM, as sol.ts has it (not imported from there: sol.ts imports this file). */
const MU_SUN = 1.32712440018e20;
/**
 * How far game time may drift from def.elements' epoch before it is remade, s.
 * The true path is not a Kepler orbit (Jupiter's pull, and the Sun's own sway
 * about the barycentre in this Sun-centred frame): an hour-old set is off it by
 * a few metres typically, 100 m at worst in 99 cases of 100, up to 2 km in a
 * close pass by Jupiter. A day-old set would be off by 1.4 km typically.
 */
export const COMET_REFRESH = 3600;
/** Assumed sidereal day where no rotation period is known, h: typical of measured comet nuclei (most spin in 5-20 h). */
export const ASSUMED_DAY_HOURS = 15;

interface Track {
  data: CometData;
  /** Each row's epoch, s since J2000. */
  t: Float64Array;
  /** Each row as game elements (epoch = the row's time). */
  el: Elements[];
  mu: number;
}

/** A row [t, e, q, i, node, argp, tp] as game elements, epoch at the row's time. */
function rowElements(row: CometData['elements'][number], mu: number): Elements {
  const [t, e, q, i, node, argp, tp] = row;
  const a = q / (1 - e);
  const n = Math.sqrt(mu / Math.abs(a * a * a));
  const M = n * (t - tp);
  return { a, e, i: i * D, lan: node * D, argp: argp * D, M0: e < 1 ? wrapPi(M) : M, epoch: t };
}

const TRACKS = new Map<string, Track>();
for (const data of COMET_DATA) {
  const mu = MU_SUN + G * data.mass;
  TRACKS.set(data.id, {
    data, mu,
    t: Float64Array.from(data.elements, (r) => r[0]),
    el: data.elements.map((r) => rowElements(r, mu)),
  });
}

export const isComet = (def: BodyDef): boolean => def.kind === 'comet';
export const cometData = (id: string): CometData | undefined => TRACKS.get(id)?.data;
/** First and last epochs of the yearly rows, s since J2000. */
export function cometSpan(id: string): [number, number] | null {
  const tr = TRACKS.get(id);
  return tr ? [tr.t[0], tr.t[tr.t.length - 1]] : null;
}

const pA = vec3(), vA = vec3(), pB = vec3(), vB = vec3();

/**
 * The comet's true state relative to the Sun at time t (m, m/s), into pos and
 * vel. False (and nothing written) if id is not one of the comets.
 */
export function cometState(id: string, t: number, pos: Vec3, vel: Vec3): boolean {
  const tr = TRACKS.get(id);
  if (!tr) return false;
  const T = tr.t, last = T.length - 1;
  if (t <= T[0] || t >= T[last]) {
    stateAt(tr.el[t <= T[0] ? 0 : last], tr.mu, t, pos, vel);
    return true;
  }
  // Rows are a year apart (365 or 366 days): guess the interval, then step to it.
  let k = Math.min(last - 1, Math.max(0, Math.floor(((t - T[0]) / (T[last] - T[0])) * last)));
  while (k > 0 && t < T[k]) k--;
  while (k < last - 1 && t >= T[k + 1]) k++;
  // Smooth-step weight: 0 to 1 across the year with zero rate at both ends, so at each row's epoch
  // both the position and the velocity are exactly that row's (a linear weight would leave the
  // velocity jumping at a change-over: by up to 1.5 km/s round a close pass by Jupiter).
  const span = T[k + 1] - T[k], x = (t - T[k]) / span;
  const w = x * x * (3 - 2 * x), u = 1 - w, dw = (6 * x * (1 - x)) / span;
  stateAt(tr.el[k], tr.mu, t, pA, vA);
  stateAt(tr.el[k + 1], tr.mu, t, pB, vB);
  pos.x = u * pA.x + w * pB.x;
  pos.y = u * pA.y + w * pB.y;
  pos.z = u * pA.z + w * pB.z;
  vel.x = u * vA.x + w * vB.x + (pB.x - pA.x) * dw;
  vel.y = u * vA.y + w * vB.y + (pB.y - pA.y) * dw;
  vel.z = u * vA.z + w * vB.z + (pB.z - pA.z) * dw;
  return true;
}

/** Osculating elements of the comet's true motion at time t (about mu, the orbit's GM; default Sun + comet). */
export function cometElements(id: string, t: number, mu?: number): Elements | null {
  const tr = TRACKS.get(id);
  if (!tr) return null;
  const p = vec3(), v = vec3();
  cometState(id, t, p, v);
  return elementsFromState(p, v, mu ?? tr.mu, t);
}

/**
 * The next perihelion after t0 (s since J2000) of the comet's true motion: the
 * time its distance from the Sun is least (radial speed through zero, inward to
 * outward). Past the last row, from the last row's orbit.
 */
export function nextPerihelion(id: string, t0: number): number | null {
  const tr = TRACKS.get(id);
  if (!tr) return null;
  const tEnd = tr.t[tr.t.length - 1];
  const p = vec3(), v = vec3();
  const radial = (t: number) => (cometState(id, t, p, v), p.x * v.x + p.y * v.y + p.z * v.z);
  // Step in a few days (far shorter than any perihelion passage) until the radial speed turns from in to out.
  const step = 4 * 86400;
  let ta = t0, ra = radial(ta);
  while (ta < tEnd) {
    const tb = Math.min(ta + step, tEnd), rb = radial(tb);
    if (ra < 0 && rb >= 0) {
      let lo = ta, hi = tb;
      for (let n = 0; n < 60 && hi - lo > 1; n++) {
        const mid = (lo + hi) / 2;
        if (radial(mid) < 0) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    }
    ta = tb;
    ra = rb;
  }
  const el = tr.el[tr.el.length - 1];
  return el.e < 1 ? periapsisTime(el, tr.mu, Math.max(t0, tEnd)) : null;
}

/** Mean radius of the nucleus, m: the sphere of the same volume (both lobes of a two-lobed one). */
export function cometRadius(d: CometData): number {
  const [a, b, c] = d.axesKm, s = d.smallLobeKm;
  return (Math.cbrt(a * b * c + (s ? s[0] * s[1] * s[2] : 0)) / 2) * 1e3;
}

/**
 * The comets as bodies round the Sun. def.elements starts as the osculating set
 * at the start of 2027; System.update remakes it near the game's time.
 */
export const COMETS: BodyDef[] = COMET_DATA.map((d) => ({
  id: d.id,
  name: d.name,
  kind: 'comet',
  parent: 'sun',
  mu: G * d.mass,
  radius: cometRadius(d),
  // Albedo about 0.04: as dark as fresh asphalt.
  color: 0x3b3936,
  dayHours: d.rotHours ?? ASSUMED_DAY_HOURS,
  elements: cometElements(d.id, 851860800)!, // 2027-01-01 00:00
}));
