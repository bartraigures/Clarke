// Rama: a huge alien cylinder that falls in from interstellar space on a
// hyperbolic orbit, swings close past the Sun and leaves (docs/eastereggs.md,
// section 1). Everything here is plain physics with no rendering: its size,
// spin and mass, the orbit it is given when it appears, the frame it turns
// in, and the shape the collision code (sim/collision.ts) and the model
// (render/rama.ts) share.
//
// Spin axis: fixed in space, along the normal of its orbit plane (the
// direction of its orbital angular momentum), north end cap toward +normal.
// So its velocity always lies across the axis, and a ship that holds station
// behind it on its path waits beside the middle of its long side.
import { stateAt, vec3, type Elements, type Vec3 } from './kepler';
import { AU, DAY, SOL, type BodyDef } from './sol';
import type { Body } from './system';

export const RAMA_ID = 'rama';
/** Length, m, and half of it. */
export const RAMA_LENGTH = 50e3;
export const RAMA_HALF = RAMA_LENGTH / 2;
/** Radius of the inner floor, and of the outside of the hull, m. */
export const RAMA_FLOOR = 10e3;
export const RAMA_HULL = 10.1e3;
/** Thickness of each end cap's wall, m: the cavity runs to this short of each end. */
export const RAMA_CAP_WALL = 200;
/** Spin period, s: one gravity at the inner floor (omega^2 r = 9.87 m/s^2). */
export const RAMA_PERIOD = 200;
export const RAMA_OMEGA = (2 * Math.PI) / RAMA_PERIOD;
/** GM, m^3/s^2 (a hollow shell of about 1e16 kg). */
export const RAMA_MU = 6.674e5;
/** Its speed far from the Sun, m/s, and its closest approach to the Sun, m. */
export const RAMA_VINF = 35e3;
export const RAMA_PERIHELION = 0.25 * AU;
/** The open passage along the axis through the north hub: no collision within this radius, m. */
export const RAMA_OPENING = 300;
/** The still-looking hub at the north end: radius and height above the cap, m. */
export const RAMA_HUB_R = 1500, RAMA_HUB_H = 120;
/** A narrower collar on top of the hub, round the passage: radius and height, m. */
export const RAMA_COLLAR_R = 700, RAMA_COLLAR_H = 50;
/** Three domes round the north hub: distance from the axis, radius, m; the first at this angle (body axes). */
export const RAMA_DOME_RHO = 4000, RAMA_DOME_R = 350, RAMA_DOME_A0 = Math.PI / 2;
/** Low ridges from the hub out to each dome: half-width and height, m. */
export const RAMA_RIDGE_W = 40, RAMA_RIDGE_H = 30;
/** A low boss on the south cap: radius and height, m. */
export const RAMA_SOUTH_R = 2000, RAMA_SOUTH_H = 40;
/** The autopilot never stops nearer its hull than this, m: the hull moves at 317 m/s. */
export const VISITOR_STANDOFF = 5000;
/** Bounding radius from its centre, m (for collision and camera). */
export const RAMA_REACH = Math.hypot(RAMA_HALF + RAMA_HUB_H + RAMA_COLLAR_H, RAMA_HULL);

export const isVisitor = (b: Body | BodyDef): boolean => ('def' in b ? b.def : b).kind === 'visitor';
/** On an unbound orbit about its parent. */
export const isUnbound = (b: Body): boolean => !!b.def.elements && b.def.elements.e >= 1;

const D = Math.PI / 180;
const MU_SUN = SOL.find((d) => d.id === 'sun')!.mu;
const EARTH = SOL.find((d) => d.id === 'earth')!;

export interface RamaOptions {
  /** Days from now to perihelion. */
  daysToPerihelion?: number;
  /** Inclination of its orbit to the ecliptic, deg. */
  inclination?: number;
  /** How far ahead of the Earth (in longitude) it crosses the Earth's orbit on the way in, deg. */
  lead?: number;
}

/**
 * Rama's orbit, made at time t so that it is a fair chase: perihelion
 * `daysToPerihelion` from now, and on the way in it crosses the Earth's orbit
 * (at the ascending node, so in the ecliptic) a little ahead of where the Earth
 * is then. With v-infinity 35 km/s and perihelion 0.25 AU that crossing is
 * about 28 days before perihelion; at 120 days out it is about 3.3 AU away.
 */
export function ramaElements(t: number, opts: RamaOptions = {}): Elements {
  const days = opts.daysToPerihelion ?? 120;
  const incl = (opts.inclination ?? 15) * D, lead = (opts.lead ?? 10) * D;
  const mu = MU_SUN + RAMA_MU;
  const a = -mu / (RAMA_VINF * RAMA_VINF);
  const e = 1 - RAMA_PERIHELION / a;
  const n = Math.sqrt(mu / -(a * a * a));
  const tPeri = t + days * DAY;
  // Inbound crossing of 1 AU: true anomaly and time.
  const p = a * (1 - e * e);
  const nu = -Math.acos((p / AU - 1) / e);
  const H = -Math.acosh((1 - AU / a) / e);
  const tCross = tPeri + (e * Math.sinh(H) - H) / n;
  const earth = vec3();
  stateAt(EARTH.elements!, MU_SUN + EARTH.mu, tCross, earth);
  const lon = Math.atan2(earth.y, earth.x) + lead;
  return { a, e, i: incl, lan: lon, argp: -nu, M0: n * (t - tPeri), epoch: t };
}

/** Unit normal of an orbit plane (the direction of its angular momentum), system axes. */
export function orbitNormal(el: Elements): Vec3 {
  return vec3(Math.sin(el.i) * Math.sin(el.lan), -Math.sin(el.i) * Math.cos(el.lan), Math.cos(el.i));
}

/** Rama's body definition, on the given orbit round the Sun. */
export function ramaDef(el: Elements, name = 'Rama'): BodyDef {
  return {
    id: RAMA_ID, name, kind: 'visitor', parent: 'sun', mu: RAMA_MU, radius: RAMA_HULL, color: 0x8c8a86,
    elements: { ...el }, spinAxis: orbitNormal(el),
  };
}

/** Make Rama for a game at time t. */
export const makeRama = (t: number, opts: RamaOptions = {}) => ramaDef(ramaElements(t, opts));

// ---------------------------------------------------------------- its frame

/**
 * The visitor's own still axes: ez along the spin axis (north), ex and ey
 * across it. Its body turns about ez; see spinAngle.
 */
export function visitorBasis(def: BodyDef): { ex: Vec3; ey: Vec3; ez: Vec3 } {
  const ez = def.spinAxis ?? vec3(0, 0, 1);
  // ex: across the axis, in the ecliptic where it can be.
  const ref = Math.abs(ez.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0);
  let ex = vec3(ref.y * ez.z - ref.z * ez.y, ref.z * ez.x - ref.x * ez.z, ref.x * ez.y - ref.y * ez.x);
  const m = Math.hypot(ex.x, ex.y, ex.z);
  ex = vec3(ex.x / m, ex.y / m, ex.z / m);
  const ey = vec3(ez.y * ex.z - ez.z * ex.y, ez.z * ex.x - ez.x * ex.z, ez.x * ex.y - ez.y * ex.x);
  return { ex, ey, ez };
}

/**
 * How far it has turned at time t, rad. Taken from t modulo the period, so it
 * stays exact at any date and any time warp.
 */
export function spinAngle(t: number): number {
  const f = ((t % RAMA_PERIOD) + RAMA_PERIOD) % RAMA_PERIOD;
  return (f / RAMA_PERIOD) * 2 * Math.PI;
}

/** Its spin as a vector (rad/s, system axes). */
export function spinVector(def: BodyDef): Vec3 {
  const z = def.spinAxis ?? vec3(0, 0, 1);
  return vec3(z.x * RAMA_OMEGA, z.y * RAMA_OMEGA, z.z * RAMA_OMEGA);
}

// ---------------------------------------------------------------- its shape

/** Signed distance to a solid round cylinder about the z axis, radius R, from z0 to z1. */
function cappedCylinder(rho: number, z: number, R: number, z0: number, z1: number): number {
  const dx = rho - R, dz = Math.abs(z - (z0 + z1) / 2) - (z1 - z0) / 2;
  return Math.min(Math.max(dx, dz), 0) + Math.hypot(Math.max(dx, 0), Math.max(dz, 0));
}

/**
 * Distance from a point in its turning body axes (x, y across the axis, z
 * along it toward the north cap, m from its centre) to its solid surface;
 * negative inside the solid. The hull is a shell: open inside, with a passage
 * along the axis through the north hub.
 */
export function ramaBodyClearance(x: number, y: number, z: number): number {
  const rho = Math.hypot(x, y);
  const outer = cappedCylinder(rho, z, RAMA_HULL, -RAMA_HALF, RAMA_HALF);
  const inner = cappedCylinder(rho, z, RAMA_FLOOR, -RAMA_HALF + RAMA_CAP_WALL, RAMA_HALF - RAMA_CAP_WALL);
  const top = RAMA_HALF + RAMA_HUB_H;
  const hole = cappedCylinder(rho, z, RAMA_OPENING, RAMA_HALF - RAMA_CAP_WALL - 50, top + RAMA_COLLAR_H + 50);
  let d = Math.max(outer, -inner, -hole);
  // The hub round the passage, and the low boss on the south cap.
  d = Math.min(d, Math.max(cappedCylinder(rho, z, RAMA_HUB_R, RAMA_HALF - 10, top), -hole));
  d = Math.min(d, Math.max(cappedCylinder(rho, z, RAMA_COLLAR_R, top - 10, top + RAMA_COLLAR_H), -hole));
  d = Math.min(d, cappedCylinder(rho, z, RAMA_SOUTH_R, -RAMA_HALF - RAMA_SOUTH_H, -RAMA_HALF + 10));
  // Near the north cap only: the three domes and the ridges out to them.
  if (z > RAMA_HALF - RAMA_DOME_R && rho < RAMA_DOME_RHO + RAMA_DOME_R + 50) {
    for (let k = 0; k < 3; k++) {
      const a = RAMA_DOME_A0 + (k * 2 * Math.PI) / 3, c = Math.cos(a), s = Math.sin(a);
      const along = x * c + y * s, across = -x * s + y * c;
      d = Math.min(d, Math.hypot(along - RAMA_DOME_RHO, across, z - RAMA_HALF) - RAMA_DOME_R);
      const ridge = Math.max(
        Math.abs(along - (RAMA_HUB_R + RAMA_DOME_RHO) / 2) - (RAMA_DOME_RHO - RAMA_HUB_R) / 2,
        Math.abs(across) - RAMA_RIDGE_W,
        Math.abs(z - RAMA_HALF - RAMA_RIDGE_H / 2) - RAMA_RIDGE_H / 2,
      );
      d = Math.min(d, ridge);
    }
  }
  return d;
}

/** A point given from the visitor's centre in system axes, in its turning body axes at time t. */
export function toBody(def: BodyDef, sx: number, sy: number, sz: number, t: number): Vec3 {
  const { ex, ey, ez } = visitorBasis(def);
  const a = spinAngle(t), c = Math.cos(a), s = Math.sin(a);
  // Still axes first, then undo the turn about z.
  const X = sx * ex.x + sy * ex.y + sz * ex.z, Y = sx * ey.x + sy * ey.y + sz * ey.z, Z = sx * ez.x + sy * ez.y + sz * ez.z;
  return vec3(X * c + Y * s, -X * s + Y * c, Z);
}

/** The reverse of toBody: body axes at time t to system axes from its centre. */
export function fromBody(def: BodyDef, bx: number, by: number, bz: number, t: number): Vec3 {
  const { ex, ey, ez } = visitorBasis(def);
  const a = spinAngle(t), c = Math.cos(a), s = Math.sin(a);
  const X = bx * c - by * s, Y = bx * s + by * c;
  return vec3(X * ex.x + Y * ey.x + bz * ez.x, X * ex.y + Y * ey.y + bz * ez.y, X * ex.z + Y * ey.z + bz * ez.z);
}

/** Distance from a point (system axes, from its centre, m) to its surface at time t. */
export function visitorClearance(def: BodyDef, sx: number, sy: number, sz: number, t: number): number {
  if (sx * sx + sy * sy + sz * sz > (RAMA_REACH + 500) ** 2) {
    // Well clear: the outline is all that matters, and it does not depend on the turn.
    const ez = def.spinAxis ?? vec3(0, 0, 1);
    const z = sx * ez.x + sy * ez.y + sz * ez.z, rho = Math.sqrt(Math.max(0, sx * sx + sy * sy + sz * sz - z * z));
    return cappedCylinder(rho, z, RAMA_HULL, -RAMA_HALF - RAMA_SOUTH_H, RAMA_HALF + RAMA_HUB_H + RAMA_COLLAR_H);
  }
  const p = toBody(def, sx, sy, sz, t);
  return ramaBodyClearance(p.x, p.y, p.z);
}
