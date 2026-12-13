// Which way a body faces: its body-fixed axes in the game's frame at a time.
//
// Three kinds, by what the body's data carries (sol.ts BodyDef):
//
//   rotation 'earth'   The Earth: Earth Rotation Angle with the IAU 2006
//                      precession and a short nutation (astro.ts), so Greenwich,
//                      launch sites and bases are where they really are on the
//                      date, and the pole wanders 20" a year as it really does.
//   rotation (IAU)     A pole (right ascension, declination) and prime
//                      meridian W with their rates and periodic terms, as the
//                      IAU Working Group on Cartographic Coordinates and
//                      Rotational Elements gives them (Archinal et al. 2018,
//                      "Report of the IAU WGCCRE: 2015"). The Moon's model
//                      carries the physical librations (and the optical ones
//                      come from her real orbit), so the near side nods and
//                      turns as seen from Earth and every site sits at its true
//                      selenographic place.
//   dayHours           A generated world: a fixed pole (tilt, node) and a
//                      steady turn (dayHours, spin0).
//   neither            A moon with no data keeps the same face to its parent:
//                      longitude 0 towards it, the pole along its orbit's pole.
//
// Body axes are columns x (lat 0, lon 0), y (lat 0, lon 90 E), z (north pole).
// The renderer draws a globe as Rz(node) Rx(tilt) Rz(spin) (main.ts makeView);
// eulerOf gives those three angles for any axes, so drawing and physics agree.

import { stateAt, vec3, type Vec3 } from './kepler';
import { earthAxesMatrix, EARTH_SPIN_RATE, EQ_TO_ECL, apply3, raDecVec } from './astro';
import { ttCenturies, ttDays } from './timescale';
import type { BodyDef } from './sol';
import type { Body } from './system';

const D = Math.PI / 180;
const TAU = Math.PI * 2;

/** A periodic term: its argument is a0 + a1 x (deg; x is days when `days`, else Julian centuries), times `k`. */
export interface IauTerm { arg: [number, number]; days?: boolean; k?: number; ra?: number; dec?: number; w?: number }

/** IAU rotation elements (deg; T Julian centuries and d days, TDB, from J2000). */
export interface IauRotation {
  /** Pole right ascension: a0 + a1 T. */
  ra: [number, number];
  /** Pole declination: d0 + d1 T. */
  dec: [number, number];
  /** Prime meridian: W0 + W1 d (+ W2 d^2). */
  w: [number, number, number?];
  /** Periodic terms: ra and w multiply sin(arg), dec multiplies cos(arg). */
  terms?: IauTerm[];
}

export type Rotation = IauRotation | 'earth';

export interface Axes {
  x: Vec3; y: Vec3; z: Vec3;
  /** Angular velocity of the body, system axes, rad/s. */
  w: Vec3;
}

/** IAU pole and prime meridian (rad) at game time t, and dW/dt (rad/s). */
export function iauAngles(r: IauRotation, t: number): { ra: number; dec: number; W: number; dW: number } {
  const T = ttCenturies(t), d = ttDays(t);
  let ra = r.ra[0] + r.ra[1] * T, dec = r.dec[0] + r.dec[1] * T, W = r.w[0] + r.w[1] * d + (r.w[2] ?? 0) * d * d;
  let dW = r.w[1] + 2 * (r.w[2] ?? 0) * d; // deg/day
  for (const p of r.terms ?? []) {
    const x = p.days ? d : T, k = p.k ?? 1;
    const a = k * (p.arg[0] + p.arg[1] * x) * D, rate = (k * p.arg[1]) / (p.days ? 1 : 36525); // deg/day
    const s = Math.sin(a), c = Math.cos(a);
    if (p.ra) ra += p.ra * s;
    if (p.dec) dec += p.dec * c;
    if (p.w) { W += p.w * s; dW += p.w * c * rate * D; }
  }
  return { ra: ra * D, dec: dec * D, W: W * D, dW: (dW * D) / 86400 };
}

/** Body axes from an IAU pole and prime meridian, in the game's ecliptic axes. */
function iauAxes(r: IauRotation, t: number): Axes {
  const { ra, dec, W, dW } = iauAngles(r, t);
  const z = apply3(EQ_TO_ECL, raDecVec(ra, dec));
  // The node of the body's equator on the ICRF equator is at right ascension ra + 90 deg; W is counted from it.
  const q = apply3(EQ_TO_ECL, { x: -Math.sin(ra), y: Math.cos(ra), z: 0 });
  const zq = cross(z, q);
  const cw = Math.cos(W), sw = Math.sin(W);
  const x = { x: q.x * cw + zq.x * sw, y: q.y * cw + zq.y * sw, z: q.z * cw + zq.z * sw };
  return { x, y: cross(z, x), z, w: scale(z, dW) };
}

function earthAxes(t: number): Axes {
  const m = earthAxesMatrix(t);
  const z = { x: m[2], y: m[5], z: m[8] };
  return { x: { x: m[0], y: m[3], z: m[6] }, y: { x: m[1], y: m[4], z: m[7] }, z, w: scale(z, EARTH_SPIN_RATE) };
}

const r0 = vec3(), v0 = vec3();

/** The body's axes at game time t. */
export function bodyAxes(body: Body, t: number): Axes {
  const a = ownAxes(body, t), k = body.def.extraTurn;
  if (!k) return a;
  // Turned on by k t about the pole (a deck frame drifting with the wind).
  const c = Math.cos(k * t), s = Math.sin(k * t);
  return { x: add(scale(a.x, c), scale(a.y, s)), y: add(scale(a.y, c), scale(a.x, -s)), z: a.z, w: add(a.w, scale(a.z, k)) };
}

function ownAxes(body: Body, t: number): Axes {
  const d = body.def;
  if (d.rotation === 'earth') return earthAxes(t);
  if (d.rotation) return iauAxes(d.rotation, t);
  if (d.dayHours || !body.parent || !d.elements) return fixedPoleAxes(d, t);
  stateAt(d.elements, body.orbitMu, t, r0, v0);
  if (d.kind !== 'moon') {
    // Anything else without a day (a visitor, say): as it always was, its fixed pole and longitude 0 turned towards
    // the parent in the system's x-y plane.
    const a = fixedPoleAxes(d, t), s = Math.atan2(-r0.y, -r0.x), cs = Math.cos(s), ss = Math.sin(s);
    const e = fixedPoleAxes({ ...d, dayHours: undefined }, t);
    const rate = (r0.x * v0.y - r0.y * v0.x) / (r0.x * r0.x + r0.y * r0.y);
    return { x: add(scale(e.x, cs), scale(e.y, ss)), y: add(scale(e.y, cs), scale(e.x, -ss)), z: a.z, w: scale(a.z, rate) };
  }
  // A moon: the same face to the parent, x along -r, z along the orbit's pole.
  const x = unit(scale(r0, -1)), h = cross(r0, v0);
  const z = unit(h);
  return { x, y: cross(z, x), z, w: scale(h, 1 / dot(r0, r0)) };
}

/** A fixed pole (tilt, node) and a steady turn (dayHours, spin0); no dayHours: no turn. */
function fixedPoleAxes(d: BodyDef, t: number): Axes {
  const tilt = (d.tilt ?? 0) * D, node = (d.node ?? 0) * D;
  const spin = d.dayHours ? ((d.spin0 ?? 0) * D + (t / (d.dayHours * 3600)) * TAU) % TAU : 0;
  const rate = d.dayHours ? TAU / (d.dayHours * 3600) : 0;
  const ct = Math.cos(tilt), st = Math.sin(tilt), cs = Math.cos(spin), ss = Math.sin(spin), cn = Math.cos(node), sn = Math.sin(node);
  const turn = (a: Vec3): Vec3 => ({ x: cn * a.x - sn * a.y, y: sn * a.x + cn * a.y, z: a.z });
  // Columns of Rz(node) Rx(tilt) Rz(spin).
  const x = turn({ x: cs, y: ct * ss, z: st * ss }), y = turn({ x: -ss, y: ct * cs, z: st * cs }), z = turn({ x: 0, y: -st, z: ct });
  return { x, y, z, w: scale(z, rate) };
}

/**
 * The three angles that draw these axes as Rz(node) Rx(tilt) Rz(spin): the
 * renderer's group rotation (node, tilt) and the globe's turn (spin), rad.
 */
export function eulerOf(a: Axes): { node: number; tilt: number; spin: number } {
  const tilt = Math.acos(Math.max(-1, Math.min(1, a.z.z)));
  // A pole on the ecliptic's own pole has no node: take 0 and put all the turn in spin.
  const node = Math.hypot(a.z.x, a.z.y) < 1e-12 ? 0 : Math.atan2(a.z.x, -a.z.y);
  const cn = Math.cos(node), sn = Math.sin(node), ct = Math.cos(tilt), st = Math.sin(tilt);
  const ex = { x: cn, y: sn, z: 0 }, ey = { x: -sn * ct, y: cn * ct, z: st };
  return { node, tilt, spin: Math.atan2(dot(a.x, ey), dot(a.x, ex)) };
}

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const scale = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const unit = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a.x, a.y, a.z) || 1));
