// Flying inside a spinning habitat (Rama): the physics, with no rendering.
//
// The ship is integrated in the habitat's own non-rotating frame, centred on
// it and falling with it round the Sun (the Sun's tide across 25 km is about
// 1e-7 m/s^2, and the habitat's own gravity, a few micro-g, is left out too).
// In that frame nothing pulls on her: only her thrust and the air. The air
// turns with the habitat (its velocity is omega x r), so a ship at rest
// relative to the floor is really moving at 209 m/s round an 8 km circle,
// held there by the floor. "Gravity" (omega^2 r outward) and Coriolis are not
// put in: they come out of plain straight-line motion seen from the turning
// floor. A ship dropped at rest in the air flies a straight chord and meets
// the floor antispinward of the point that was under her: in the time T she
// takes, the floor turns omega T while she, seen from the axis, sweeps only
// atan(omega T). Drag, pulling her round with the air, makes that less.
//
// The air: an isothermal column in the spin's centrifugal field,
//   rho(r) = rho_floor * exp(-omega^2 (R^2 - r^2) / (2 R_s T)),
// R_s T = 287 J/(kg K) * 288 K, so 1.0 kg/m^3 on the floor and 0.77 on the
// axis. Drag = 1/2 rho Cd A |v_rel| v_rel against the moving air.
//
// The Packet's drag area (Cd times frontal area): 112 m long, about 20 m
// across. Nose or tail first a blunt cylinder, Cd 0.8 on 314 m^2 = 250 m^2;
// broadside a long cylinder, Cd 1.0 on 112 x 20 = 2,240 m^2. Between them as
// sin^2 of the angle off the nose. Her mass for drag: 1,800 t dry plus
// propellant (2,200 t on full tanks), cargo left out.
import { vec3, type Vec3 } from './kepler';
import { qFromAxes, qrotate, type Quat } from './quat';
import type { BodyDef } from './sol';
import {
  RAMA_CAP_WALL, RAMA_FLANGE_T, RAMA_FLOOR, RAMA_HALF, RAMA_OMEGA, RAMA_OPENING, RAMA_TOP, carriedBy, spinVector, visitorBasis,
} from './rama';
import { TOUCHDOWN, type Contact, type Gear } from './surface';

export const AIR = {
  /** Air on the floor, kg/m^3. */
  rhoFloor: 1.0,
  /** Specific gas constant times temperature, m^2/s^2 (air at 15 C). */
  RT: 287 * 288,
};
/** Drag area nose-on and broadside, m^2 (Cd x A, see the notes at the top). */
export const DRAG_AREA = { end: 250, side: 2240 };
/** The Packet's mass with no propellant, kg, and her full tanks' propellant, kg. */
export const PACKET_DRY_KG = 1.8e6, PACKET_PROP_KG = 2.2e6;
/** Inside the air, steps are at most this long, s (and shorter near the floor). */
export const HAB_STEP = 0.25, HAB_STEP_LOW = 0.05;
/** The highest time warp inside, x real time. */
export const HAB_WARP = 10;

/** Air density at distance r from the axis, kg/m^3. */
export function airDensity(r: number, omega = RAMA_OMEGA, R = RAMA_FLOOR): number {
  return AIR.rhoFloor * Math.exp((-omega * omega * (R * R - Math.min(r, R) ** 2)) / (2 * AIR.RT));
}

/** Drag area for air meeting her at `vrel` (her velocity through the air, system axes), nose `nose`. */
export function dragArea(nose: Vec3, vrel: Vec3): number {
  const s = Math.hypot(vrel.x, vrel.y, vrel.z);
  if (s < 1e-9) return DRAG_AREA.end;
  const c = (nose.x * vrel.x + nose.y * vrel.y + nose.z * vrel.z) / s;
  return DRAG_AREA.end + (DRAG_AREA.side - DRAG_AREA.end) * (1 - c * c);
}

/** The axis of the habitat and how far a point (from its centre, system axes) is along it and from it. */
export function axial(def: BodyDef, p: Vec3): { z: number; r: number; out: Vec3 } {
  const { ez } = visitorBasis(def);
  const z = p.x * ez.x + p.y * ez.y + p.z * ez.z;
  const o = vec3(p.x - z * ez.x, p.y - z * ez.y, p.z - z * ez.z);
  const r = Math.hypot(o.x, o.y, o.z);
  return { z, r, out: r > 1e-9 ? vec3(o.x / r, o.y / r, o.z / r) : vec3(1, 0, 0) };
}

/** The air's velocity at p (from its centre, system axes): omega x p. */
export function airVelocity(def: BodyDef, p: Vec3): Vec3 {
  const w = spinVector(def);
  return vec3(w.y * p.z - w.z * p.y, w.z * p.x - w.x * p.z, w.x * p.y - w.y * p.x);
}

/**
 * Is a point (from its centre, system axes; the spin does not matter, the
 * shape being round) inside: in the cavity, or in the north passage up to
 * `beyond` m past its mouth (the flange's top face; negative: short of it)?
 * A ship comes into the air (ENTER) once her middle is below the flange, and
 * leaves it (the default, 300 m) well clear of the mouth, so a ship docked on
 * the flange (her middle 61 m over it) is outside.
 */
export const ENTER = -RAMA_FLANGE_T;
/** The eye is inside (Sun hidden) when in the cavity or the passage below the cap's outer face. */
export const EYE_IN = RAMA_HALF - RAMA_TOP;
export function within(def: BodyDef, p: Vec3, beyond = 300): boolean {
  const { z, r } = axial(def, p);
  if (r < RAMA_FLOOR && Math.abs(z) < RAMA_HALF - RAMA_CAP_WALL) return true;
  return r < RAMA_OPENING && z > 0 && z < RAMA_TOP + beyond;
}

/** Drag acceleration on her (system axes, m/s^2): p, v from its centre, mass kg. */
export function dragAccel(def: BodyDef, p: Vec3, v: Vec3, nose: Vec3, mass: number): Vec3 {
  const u = airVelocity(def, p);
  const rel = vec3(v.x - u.x, v.y - u.y, v.z - u.z);
  const s = Math.hypot(rel.x, rel.y, rel.z);
  const { r } = axial(def, p);
  const k = (-0.5 * airDensity(r) * dragArea(nose, rel) * s) / mass;
  return vec3(k * rel.x, k * rel.y, k * rel.z);
}

/**
 * One step of free flight inside, in its non-rotating frame: p, v (from its
 * centre) changed in place. Kick-drift-kick (leapfrog), so circling with the
 * air stays on its circle: half the step's push and drag at the start, the
 * move, the other half at the end. `push0`, `nose0` are her thrust (system
 * axes, m/s^2) and nose at the start, `push1`, `nose1` at the end.
 */
export function habStep(def: BodyDef, p: Vec3, v: Vec3, push0: Vec3, nose0: Vec3, mass: number, h: number, push1 = push0, nose1 = nose0): void {
  kick(def, p, v, push0, nose0, mass, h / 2);
  p.x += v.x * h; p.y += v.y * h; p.z += v.z * h;
  kick(def, p, v, push1, nose1, mass, h / 2);
}

function kick(def: BodyDef, p: Vec3, v: Vec3, push: Vec3, nose: Vec3, mass: number, h: number): void {
  const d = dragAccel(def, p, v, nose, mass);
  // Drag may not reverse the air-relative velocity within a step (stiff when slow and light).
  const u = airVelocity(def, p);
  const s = Math.hypot(v.x - u.x, v.y - u.y, v.z - u.z), ds = Math.hypot(d.x, d.y, d.z) * h;
  const f = ds > s && ds > 0 ? s / ds : 1;
  v.x += (push.x + d.x * f) * h; v.y += (push.y + d.y * f) * h; v.z += (push.z + d.z * f) * h;
}

/** How she meets the floor: as surface.ts's Contact, measured against the turning floor; with the feet's height over it. */
export interface FloorContact extends Contact {
  /** Height of her feet over the floor, m. */
  height: number;
  /** Height of her nose tip over the floor, m. */
  tipHeight: number;
}

/**
 * Her contact with the floor: p, v from its centre (system axes); q her
 * attitude; w her turn (ship axes). Up is toward the axis. Her turn is
 * measured against the floor's (a ship standing still on it turns with it).
 */
export function floorContact(def: BodyDef, p: Vec3, v: Vec3, q: Quat, w: Vec3, gear: Gear, noseTip: number): FloorContact {
  const nose = qrotate(q, vec3(1, 0, 0), vec3());
  const feet = vec3(p.x - nose.x * gear.foot, p.y - nose.y * gear.foot, p.z - nose.z * gear.foot);
  const tip = vec3(p.x + nose.x * noseTip, p.y + nose.y * noseTip, p.z + nose.z * noseTip);
  const a = axial(def, feet);
  const up = vec3(-a.out.x, -a.out.y, -a.out.z);
  const u = airVelocity(def, p);
  const rel = vec3(v.x - u.x, v.y - u.y, v.z - u.z);
  const vUp = rel.x * up.x + rel.y * up.y + rel.z * up.z;
  const side = Math.hypot(rel.x - vUp * up.x, rel.y - vUp * up.y, rel.z - vUp * up.z);
  const ws = qrotate(q, w, vec3()), sp = spinVector(def);
  const tilt = Math.acos(Math.max(-1, Math.min(1, nose.x * up.x + nose.y * up.y + nose.z * up.z)));
  return {
    height: RAMA_FLOOR - a.r, tipHeight: RAMA_FLOOR - axial(def, tip).r,
    down: -vUp, side, tilt, rate: Math.hypot(ws.x - sp.x, ws.y - sp.y, ws.z - sp.z),
    lat: 0, lon: 0, slope: 0, normalTilt: tilt,
  };
}

/** The apparent gravity at distance r from the axis, m/s^2 (omega^2 r, outward). */
export const apparentG = (r: number, omega = RAMA_OMEGA) => omega * omega * r;

/** The touchdown limits are surface.ts's: re-exported for the instruments. */
export { TOUCHDOWN };

/** Instruments inside: what a pilot flies by. */
export interface HabReadout {
  /** Height of her feet over the floor, m. */
  height: number;
  /** Distance from the axis, m. */
  r: number;
  /** Along the axis from the middle, m (+ north). */
  along: number;
  /** Speed through the (turning) air, m/s, and its parts: up (toward the axis) and across. */
  airSpeed: number;
  vertical: number;
  across: number;
  /** Apparent gravity here, m/s^2. */
  g: number;
  /** Air density here, kg/m^3. */
  rho: number;
  /** Nose off "up" (toward the axis), degrees. */
  tilt: number;
  /** The speed across through the air (system axes), and its parts: spinward (with the turning) and north (along the axis). */
  acrossVec: Vec3;
  spinward: number;
  north: number;
  /** The same in her own axes (for the thrusters: y left, z up when upright on the display). */
  acrossShip: Vec3;
}

export function habReadout(def: BodyDef, p: Vec3, v: Vec3, q: Quat, w: Vec3, gear: Gear, noseTip: number): HabReadout {
  const c = floorContact(def, p, v, q, w, gear, noseTip);
  const a = axial(def, p), up = vec3(-a.out.x, -a.out.y, -a.out.z);
  const u = airVelocity(def, p), rel = vec3(v.x - u.x, v.y - u.y, v.z - u.z);
  const k = rel.x * up.x + rel.y * up.y + rel.z * up.z;
  const across = vec3(rel.x - k * up.x, rel.y - k * up.y, rel.z - k * up.z);
  const { ez } = visitorBasis(def);
  const sp = spinVector(def), sl = Math.hypot(sp.x, sp.y, sp.z) || 1;
  const n = vec3(sp.x / sl, sp.y / sl, sp.z / sl);
  // Spinward: the way the floor moves, n x out.
  const tw = vec3(n.y * a.out.z - n.z * a.out.y, n.z * a.out.x - n.x * a.out.z, n.x * a.out.y - n.y * a.out.x);
  return {
    height: c.height, r: a.r, along: a.z, airSpeed: Math.hypot(c.down, c.side), vertical: -c.down, across: c.side,
    g: apparentG(a.r), rho: airDensity(a.r), tilt: (c.tilt * 180) / Math.PI,
    acrossVec: across,
    spinward: across.x * tw.x + across.y * tw.y + across.z * tw.z,
    north: across.x * ez.x + across.y * ez.y + across.z * ez.z,
    acrossShip: qrotate([-q[0], -q[1], -q[2], q[3]], across, vec3()),
  };
}

/** Upright on the floor, in its body axes: nose toward the axis (body -x at body angle 0), her y along body y. */
export const UPRIGHT: Quat = qFromAxes(vec3(-1, 0, 0), vec3(0, 1, 0), vec3(0, 0, -1));

/**
 * Hovering inside, at rest in the turning air: her feet `height` m over the
 * floor at body angle 0, `along` m from the middle (+ north), upright. Returns
 * her state relative to the habitat's parent, given its centre's state; and
 * her turn (system axes), its spin.
 */
export function hoverState(def: BodyDef, centre: { r: Vec3; v: Vec3 }, along: number, height: number, foot: number, t: number): { r: Vec3; v: Vec3; q: Quat; spin: Vec3 } {
  const c = carriedBy(def, centre, vec3(RAMA_FLOOR - height - foot, 0, along), UPRIGHT, t);
  return { ...c, spin: spinVector(def) };
}
