// Ship classes: one table of what each kind of ship is (size, masses, drive,
// tanks, hold, legs, port, what may be fitted, price), and the figures a Ship
// flies with for a given load. Pure, DOM-free.
//
// Every class burns caloric. The Packet and the pinnace use the torch's
// 10,000 km/s exhaust (docs/atmospheres.md 4.1 leaves a slower high-thrust
// mode for landers open with the owner: change the pinnace's tank here if it
// is chosen). The hoy runs her small drive "wet" at 120 km/s (src/sim/tug.ts).
//
// How load works, for every class alike (and exactly as loading.ts and
// grapple.ts have it for the Packet): the tanks hold a fixed mass of
// propellant P, sized so the empty, unladen hull gets tank.dvCapacity; the
// drive's thrust is sized for `accel` with full tanks and an empty hold. With
// m = dry + load (+ a clamped rock):
//   dvCapacity = ve ln((m + P) / m),   accel = thrust / (m + P)
// the thrust being held to the grapple's push when a rock is clamped.
import { vec3, type Vec3 } from './kepler';
import { PACKET_GEAR, type Gear } from './surface';
import { BELLY_GEAR, NOSE_TIP, type Ship } from './ship';
import { SHIP_PORT } from './docking';
import { PACKET_DRY_MASS, PACKET_HOLD_TONNES, PACKET_TANK, dvSpentAt, fullPropellant, tankFraction, type Tank } from './trade';
import { TUG, TUG_LAYOUT, towShipParams } from './tug';
import { grapplePush } from './grapple';
import { aeroShapeOf } from './aero';

export type ClassId = 'packet' | 'hoy' | 'lander';

export interface ShipClass {
  id: ClassId;
  /** The class's naval name, as shown. */
  name: string;
  blurb: string;
  /** Overall length (or height, for the pinnace), m. */
  length: number;
  /** Radius the camera keeps outside of, m. */
  radius: number;
  /** Dry mass, tonnes. */
  dryTonnes: number;
  /** Hold, tonnes. */
  holdTonnes: number;
  /** Unladen tanks, full: delta-v and exhaust speed. */
  tank: Tank;
  /** Main drive acceleration with full tanks and an empty hold, m/s^2. */
  accel: number;
  /** Thruster push along any axis, m/s^2, and turning authority, rad/s^2. */
  rcsAccel: number;
  rcsAngular: number;
  /** Landing legs (null: none), and what she stands on without them. */
  legs: Gear | null;
  belly: Gear;
  /** Nose tip, m forward of her origin. */
  noseTip: number;
  /** Her docking port, ship axes. */
  port: { pos: Vec3; axis: Vec3 };
  /** What a yard may fit her with. */
  fits: { gear: boolean; grapple: boolean };
  /** Cradles for carried landers. */
  cradles: number;
  /** New from a yard, credits. */
  price: number;
  /** Hired from a station, credits a day (null: not for hire). */
  hirePerDay: number | null;
}

/** Hoy figures from her tug spec: full tanks, nothing clamped. */
const HOY = towShipParams(0);

/**
 * The classes. Prices against the economy (src/sim/trade.ts): a new game has
 * 10,000 cr and good trading earns about 2,300 cr a day on 25,000 (17,000 on
 * a million); mining gear is 8,000 and a carrier crossing about 6,000. A
 * pinnace is a few weeks' trading, a hoy a season's, and a Packet a fortune.
 */
export const SHIP_CLASSES: Record<ClassId, ShipClass> = {
  packet: {
    id: 'packet', name: 'Packet',
    blurb: 'Mail, passengers and light cargo: 112 m, five decks, a 300 t hold and a lander cradle under the keel. Lands tail-first.',
    length: 112, radius: 22.5 * 2.5,
    dryTonnes: PACKET_DRY_MASS, holdTonnes: PACKET_HOLD_TONNES, tank: { ...PACKET_TANK }, accel: 9.81,
    rcsAccel: 0.25, rcsAngular: 0.06,
    legs: PACKET_GEAR, belly: BELLY_GEAR, noseTip: NOSE_TIP, port: SHIP_PORT,
    fits: { gear: true, grapple: true }, cradles: 1,
    price: 1_500_000, hirePerDay: null,
  },
  hoy: {
    id: 'hoy', name: 'Hoy',
    blurb: 'Asteroid tug: 41 m, crew of three, 150 t dry on 300 t of water at 120 km/s. Strong and slow; no hold to speak of, no legs.',
    length: TUG_LAYOUT.length, radius: 25,
    dryTonnes: TUG.dryMass / 1000, holdTonnes: 10,
    tank: { dvCapacity: HOY.dvCapacity, dvSpent: 0, exhaustVelocity: TUG.exhaustVelocity }, accel: HOY.accel,
    rcsAccel: HOY.rcsAccel, rcsAngular: HOY.rcsAngular,
    // No legs: set down she stands on her engine cluster (exits 20 m aft of her origin).
    legs: null, belly: { foot: -TUG_LAYOUT.engine.x, span: 3 }, noseTip: TUG_LAYOUT.port.pos.x,
    port: { pos: vec3(TUG_LAYOUT.port.pos.x, 0, 0), axis: vec3(1, 0, 0) },
    fits: { gear: false, grapple: true }, cradles: 0,
    price: 180_000, hirePerDay: null,
  },
  lander: {
    // docs/atmospheres.md 4: 45 t dry, 20 t payload. Airless worlds only (the model is foil and bare legs).
    id: 'lander', name: 'Pinnace',
    blurb: 'Lander for airless worlds: 28 m tall on four legs, 45 t dry, 20 t of crew and cargo, 10 t of propellant. 1.5 g on full tanks: down to the Moon, Mars or Ceres and back up.',
    length: 28.4, radius: 16,
    dryTonnes: 45, holdTonnes: 20,
    // 10 t of propellant at 10,000 km/s: 2,000 km/s, far more than any landing needs (so the honest limit is thrust, not tanks).
    tank: { dvCapacity: 1e7 * Math.log(55 / 45), dvSpent: 0, exhaustVelocity: 1e7 }, accel: 1.5 * 9.81,
    rcsAccel: 0.5, rcsAngular: 0.2,
    // render/ships/lander.ts LANDER: feet 11 m below the origin on a 10.5 m circle; port at the crown 17.4 m up.
    legs: { foot: 11, span: 10.5 }, belly: { foot: 9.5, span: 3 }, noseTip: 17.4,
    port: { pos: vec3(17.4, 0, 0), axis: vec3(1, 0, 0) },
    fits: { gear: false, grapple: false }, cradles: 0,
    price: 45_000, hirePerDay: 150,
  },
};

export const CLASS_IDS = Object.keys(SHIP_CLASSES) as ClassId[];
export const isClassId = (x: unknown): x is ClassId => typeof x === 'string' && x in SHIP_CLASSES;

/** Propellant in full tanks, tonnes. */
export const propellantOf = (c: ShipClass) => fullPropellant(c.tank, c.dryTonnes);

/** Mass now, tonnes: dry, load, and the propellant aboard (as a fraction of full tanks). */
export const massNow = (c: ShipClass, loadTonnes: number, fill: number) => c.dryTonnes + loadTonnes + propellantOf(c) * fill;

/** Drive and full-tank delta-v with this load (and a clamped rock). Exactly the unladen figures with neither. */
export function classFigures(c: ShipClass, loadTonnes: number, rockTonnes = 0): { dvCapacity: number; accel: number; push: number; mass: number } {
  const P = propellantOf(c);
  const thrust = c.accel * (c.dryTonnes + P) * 1000;
  const push = rockTonnes > 0 ? Math.min(thrust, grapplePush()) : thrust;
  const m = c.dryTonnes + Math.max(0, loadTonnes) + Math.max(0, rockTonnes);
  if (!(loadTonnes > 0) && !(rockTonnes > 0)) return { dvCapacity: c.tank.dvCapacity, accel: c.accel, push, mass: (m + P) * 1000 };
  return { dvCapacity: c.tank.exhaustVelocity * Math.log((m + P) / m), accel: push / ((m + P) * 1000), push, mass: (m + P) * 1000 };
}

/** The fields of a Ship that her class and load set. */
export interface ClassLoadable extends Tank {
  accel: number;
  clampMass: number;
  /** Her load, kg (counted in her mass in air). */
  loadKg?: number;
}

/** Her load (or rock) has changed: new drive and capacity, the same propellant aboard. */
export function applyClassLoad(s: ClassLoadable, c: ShipClass, loadTonnes: number, rockKg = 0): void {
  const f = tankFraction(s);
  const L = classFigures(c, loadTonnes, rockKg / 1000);
  s.accel = L.accel;
  s.clampMass = rockKg;
  s.loadKg = Math.max(0, loadTonnes) * 1000;
  if (L.dvCapacity === s.dvCapacity && s.exhaustVelocity === c.tank.exhaustVelocity) return;
  s.exhaustVelocity = c.tank.exhaustVelocity;
  s.dvCapacity = L.dvCapacity;
  s.dvSpent = f >= 1 ? 0 : dvSpentAt(s, f);
}

/** For a ship just restored (her dvSpent saved with this load): the figures only. */
export function setClassLoaded(s: ClassLoadable, c: ShipClass, loadTonnes: number, rockKg = 0): void {
  const L = classFigures(c, loadTonnes, rockKg / 1000);
  s.accel = L.accel;
  s.clampMass = rockKg;
  s.loadKg = Math.max(0, loadTonnes) * 1000;
  s.exhaustVelocity = c.tank.exhaustVelocity;
  s.dvCapacity = L.dvCapacity;
}

/** Give a ship her class's build (legs, port, thrusters, masses) and its figures for this load. Leaves dvSpent alone. */
export function fitClass(s: Ship, c: ShipClass, loadTonnes = 0, rockKg = 0): void {
  s.legs = c.legs;
  s.belly = c.belly;
  s.noseTip = c.noseTip;
  s.port = c.port;
  s.rcsAccel = c.rcsAccel;
  s.rcsAngular = c.rcsAngular;
  s.dryKg = c.dryTonnes * 1000;
  s.propKg = propellantOf(c) * 1000;
  // Shape for drag, lift and heating: the class's own figures if it has them (aero.ts aeroShapeOf).
  s.aero = aeroShapeOf(c as unknown as { id: string; length: number } & Record<string, unknown>);
  if (!c.legs) s.gear = false;
  setClassLoaded(s, c, loadTonnes, rockKg);
}

/** Resale at a yard: 70% of the new price, less the hull's damage (in proportion). */
export const resaleOf = (c: ShipClass, hull: number) => Math.round(0.7 * c.price * Math.min(1, Math.max(0, hull)));
