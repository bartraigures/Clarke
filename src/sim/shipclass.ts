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

export type ClassId = 'packet' | 'hoy' | 'lander' | 'lighter';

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
  /**
   * A drive of fixed thrust (the landers' reaction-mass engines): her
   * acceleration grows as the propellant burns (ship.ts accelNow). False: the
   * torch ships, whose drive throttles to hold its acceleration.
   */
  fixedThrust: boolean;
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
  /** Null if she can ride a cradle (on a host's keel); else why not, for the pilot. */
  cradleRefusal: string | null;
  /** Outer shape for drag, lift and heating (atmospheric flight), where it has been worked out. */
  aero?: AeroShape;
  /** New from a yard, credits. */
  price: number;
  /** Hired from a station, credits a day (null: not for hire). */
  hirePerDay: number | null;
}

/**
 * Outer shape figures for the aerodynamics (sim/aero.ts, atmosphere stage A):
 * plain numbers, metres and square metres, ship axes (+X the nose).
 */
export interface AeroShape {
  /** Engine exits to the docking port face, m. */
  length: number;
  /** Hull diameter, m. */
  diameter: number;
  /** Silhouette side-on (the hull, nose and skirt, fins excluded), m^2. */
  broadside: number;
  /** Silhouette end-on (the hull's cross-section), m^2. */
  endOn: number;
  /** Tiled heat shield (the windward half of the hull and nose), m^2. */
  shield: number;
  /** Which way the shield faces, ship axes (unit). */
  shieldNormal: Vec3;
  /** Fins, planform area of each pair (one side of each fin), m^2, and where each pair's middle sits along the axis, m from her origin. */
  foreFins: number;
  aftFins: number;
  foreFinX: number;
  aftFinX: number;
}

// ------------------------------------------------------------ the lighter
//
// The air lander (docs/atmospheres.md 4.2, the owner's design): a tall rocket
// with a tiled heat shield down one side and two pairs of small moving fins on
// the shield's edges, that enters side-on, swings upright low down and lands
// on its engines and four legs, and lifts off again vertically.
//
// Named a LIGHTER: the harbour craft that carried cargo and passengers
// between ships lying in the roads and the shore. A lighter belonged to the
// port, not to a ship, and so does this one: at 50 m and 225 t fuelled she is
// far too big for the Packet's cradle (a pinnace's place), so she is bought or
// hired at a station and flown from it.
//
// Sizing (worked for the reaction-mass mode of docs 4.1, because that is the
// mode an air lander needs and it sets her bulk):
//  - Job: low Earth orbit to the ground and back with 20 t of crew (up to
//    eight) and cargo, single stage, no refuelling below: entry, the swing
//    upright and landing (about 0.3 km/s), the ascent (9.4 km/s with losses),
//    and 0.2 km/s reserve: 9.9 km/s, laden.
//  - Reaction mass: hydrogen heated by caloric to 10 km/s (the lightest
//    propellant gives the fastest exhaust from a hot drive). Mass ratio
//    e^(9.9/10) = 2.69: with 90 t dry and laden, 155 t of hydrogen.
//  - Hydrogen is light (71 kg/m^3): 155 t is 2,190 m^3, 36 m of a 8.8 m
//    tank. With the engine bay (4 m), the crew and cargo deck (6 m) and the
//    nose, that is the 50 m hull: her size is her tanks.
//  - Dry 70 t: tanks 15.5 (TANK_RATIO of 155 t) and structure 18.5, tiles 12 (700 m^2 at 17 kg/m^2, fins
//    included), engines 9, legs 5, fins and their actuators 4, crew deck and
//    systems 6.
//  - Thrust 3.6 MN from six engines: 1.5 times her weight at Earth fully
//    fuelled and laden (245 t), above the 1.3 docs 4.4 asks for lift-off.
//  - Entry: broadside she shows about 390 m^2 to the flow (LIGHTER_AERO), a
//    cylinder across the flow at drag coefficient about 1.2. Coming down light
//    (dry, laden, 10 t of hydrogen left: 100 t) that is a ballistic
//    coefficient near 210 kg/m^2, against 550 for the blunt capsule of docs
//    4.1 coming down light: a gentler entry, spread over 620 m^2 of tiles.
//    The fins trim her angle and steer her.
//
// She flies in the reaction-mass mode (the owner chose it: "whatever is more
// realistic"). The torch mode is kept in the table for comparison: the same
// tanks and engines, only the exhaust a thousand times faster.
export const LIGHTER_DRIVES = {
  /** The game's caloric torch, as the Packet and the pinnace have it. */
  torch: { exhaustVelocity: 1e7, propellantTonnes: 155 },
  /** Docs 4.1's high-thrust reaction-mass mode: hydrogen at 10 km/s. */
  reaction: { exhaustVelocity: 1e4, propellantTonnes: 155 },
} as const;
export type LighterDrive = keyof typeof LIGHTER_DRIVES;
/** Which mode the lighter flies on (the owner's decision is open). */
export const LIGHTER_DRIVE: LighterDrive = 'reaction'; // the owner, 2026-12-12: "whatever is more realistic"

/**
 * Tank mass per tonne of hydrogen they hold: insulated cryogenic tanks, their
 * mounts and plumbing, 10%. The landers' dry masses grow with their tanks by this.
 */
export const TANK_RATIO = 0.1;

/** The lighter's fixed figures: masses, thrust, shape. */
export const LIGHTER = {
  dryTonnes: 70,
  payloadTonnes: 20,
  /** Main engines, N (six bells). */
  thrust: 3.6e6,
  /** Origin to the soles of the deployed feet, and the feet's circle, m (render/ships/airlander.ts draws exactly these). */
  foot: 22,
  span: 10,
  /** Origin to the engine exits (what she stands on with the legs stowed), m. */
  bells: 20.5,
  /** Origin to the docking port face at the nose, m. */
  port: 29.5,
  /** Hull radius, and where the cylinder ends and the nose begins, m from the origin. */
  radius: 4.5,
  skirt: -17.5,
  shoulder: 20,
  /** Fins: [root start, root end] along x (m), tip chord's [start, end], span out from the hull (m). */
  foreFin: { root: [15, 21.5], tip: [17, 20.5], span: 3 },
  aftFin: { root: [-17, -6], tip: [-16.5, -10], span: 4.5 },
} as const;

const trapezoid = (f: { root: readonly number[]; tip: readonly number[]; span: number }) => f.span * ((f.root[1] - f.root[0]) + (f.tip[1] - f.tip[0])) / 2;

/** The lighter's outer shape (see LIGHTER). The nose is a 9.5 m ogive, about 3 m mean radius. */
export const LIGHTER_AERO: AeroShape = {
  length: LIGHTER.port + LIGHTER.bells,
  diameter: 2 * LIGHTER.radius,
  broadside: 2 * LIGHTER.radius * (LIGHTER.shoulder - LIGHTER.skirt) + 2 * 3 * (LIGHTER.port - LIGHTER.shoulder),
  endOn: Math.PI * LIGHTER.radius ** 2,
  shield: Math.PI * LIGHTER.radius * (LIGHTER.shoulder - LIGHTER.skirt) + Math.PI * 3 * (LIGHTER.port - LIGHTER.shoulder),
  shieldNormal: vec3(0, 0, -1),
  foreFins: 2 * trapezoid(LIGHTER.foreFin),
  aftFins: 2 * trapezoid(LIGHTER.aftFin),
  foreFinX: (LIGHTER.foreFin.root[0] + LIGHTER.foreFin.root[1]) / 2,
  aftFinX: (LIGHTER.aftFin.root[0] + LIGHTER.aftFin.root[1]) / 2,
};

/** The lighter's tank and drive in a mode: full tanks, empty hold. */
export function lighterDrive(mode: LighterDrive = LIGHTER_DRIVE): { tank: Tank; accel: number } {
  const d = LIGHTER_DRIVES[mode], D = LIGHTER.dryTonnes, P = d.propellantTonnes;
  return {
    tank: { dvCapacity: d.exhaustVelocity * Math.log((D + P) / D), dvSpent: 0, exhaustVelocity: d.exhaustVelocity },
    accel: LIGHTER.thrust / ((D + P) * 1000),
  };
}
const LIGHTER_NOW = lighterDrive();

// ------------------------------------------------------------ the pinnace
//
// The airless lander (render/ships/lander.ts), on the same 10 km/s reaction-
// mass drive as the lighter, sized for real round trips with 20 t aboard:
//  - Moon: about 1.9 km/s down and 1.9 up from low orbit, with hover and
//    margins 4.5 km/s laden. That sets her tanks: 4.5 km/s laden is a mass
//    ratio of e^0.45 = 1.57, so 37 t of hydrogen on 65 t dry and laden.
//  - Dry 45 t: structure 26, engines and legs 9, systems 4, docking and the
//    cradle mounts 2.3, tanks 3.7 (TANK_RATIO of 37 t).
//  - Ceres (about 0.4 km/s each way): easy, many trips on a fill.
//  - Mars (no air yet, so powered both ways, about 4.1 km/s each): she can
//    go down on full tanks, but not come back up on what is left. Honestly,
//    then: she lands on Mars only where she can refuel (a base), and the
//    autopilots refuse a landing or a climb her tanks cannot finish
//    (surfacepilot.ts). Once Mars's air brakes her on the way down (stage A),
//    the descent costs under 1 km/s and the round trip from orbit fits.
//  - Thrust 1.5 MN: full and laden (102 t) that is 14.7 m/s^2, 9 times her
//    weight on the Moon and 4 times on Mars; nearly dry and empty, 33 m/s^2.
export const PINNACE = {
  dryTonnes: 45,
  payloadTonnes: 20,
  propellantTonnes: 37,
  exhaustVelocity: 1e4,
  thrust: 1.5e6,
} as const;
const PINNACE_FULL = PINNACE.dryTonnes + PINNACE.propellantTonnes;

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
    dryTonnes: PACKET_DRY_MASS, holdTonnes: PACKET_HOLD_TONNES, tank: { ...PACKET_TANK }, accel: 9.81, fixedThrust: false,
    rcsAccel: 0.25, rcsAngular: 0.06,
    legs: PACKET_GEAR, belly: BELLY_GEAR, noseTip: NOSE_TIP, port: SHIP_PORT,
    fits: { gear: true, grapple: true }, cradles: 1,
    cradleRefusal: 'The Packet carries landers; she does not ride on a cradle',
    price: 1_500_000, hirePerDay: null,
  },
  hoy: {
    id: 'hoy', name: 'Hoy',
    blurb: 'Asteroid tug: 41 m, crew of three, 150 t dry on 300 t of water at 120 km/s. Strong and slow; no hold to speak of, no legs.',
    length: TUG_LAYOUT.length, radius: 25,
    dryTonnes: TUG.dryMass / 1000, holdTonnes: 10,
    tank: { dvCapacity: HOY.dvCapacity, dvSpent: 0, exhaustVelocity: TUG.exhaustVelocity }, accel: HOY.accel, fixedThrust: false,
    rcsAccel: HOY.rcsAccel, rcsAngular: HOY.rcsAngular,
    // No legs: set down she stands on her engine cluster (exits 20 m aft of her origin).
    legs: null, belly: { foot: -TUG_LAYOUT.engine.x, span: 3 }, noseTip: TUG_LAYOUT.port.pos.x,
    port: { pos: vec3(TUG_LAYOUT.port.pos.x, 0, 0), axis: vec3(1, 0, 0) },
    fits: { gear: false, grapple: true }, cradles: 0,
    cradleRefusal: 'A hoy is 41 m and 450 t fuelled: no cradle takes her',
    price: 180_000, hirePerDay: null,
  },
  lander: {
    // docs/atmospheres.md 4: 45 t dry, 20 t payload. Airless worlds only (the model is foil and bare legs).
    id: 'lander', name: 'Pinnace',
    blurb: 'Lander for airless worlds: 28 m tall on four legs, 45 t dry, 20 t of crew and cargo, 37 t of hydrogen at 10 km/s: 4.5 km/s laden, ' +
      'a round trip to the Moon on a fill. Mars only where she can refuel to climb back. Rides the Packet\'s cradle.',
    length: 28.4, radius: 16,
    dryTonnes: PINNACE.dryTonnes, holdTonnes: PINNACE.payloadTonnes,
    // See PINNACE above.
    tank: { dvCapacity: PINNACE.exhaustVelocity * Math.log(PINNACE_FULL / PINNACE.dryTonnes), dvSpent: 0, exhaustVelocity: PINNACE.exhaustVelocity },
    accel: PINNACE.thrust / (PINNACE_FULL * 1000), fixedThrust: true,
    rcsAccel: 0.5, rcsAngular: 0.2,
    // render/ships/lander.ts LANDER: feet 11 m below the origin on a 10.5 m circle; port at the crown 17.4 m up.
    legs: { foot: 11, span: 10.5 }, belly: { foot: 9.5, span: 3 }, noseTip: 17.4,
    port: { pos: vec3(17.4, 0, 0), axis: vec3(1, 0, 0) },
    fits: { gear: false, grapple: false }, cradles: 0,
    cradleRefusal: null,
    price: 45_000, hirePerDay: 150,
  },
  lighter: {
    // See LIGHTER above for the figures and the reasoning.
    id: 'lighter', name: 'Lighter',
    blurb: 'Air lander: 50 m tall, a tiled heat shield down one side and four moving fins, for worlds with air (once entry is modelled) as well as airless ones. ' +
      '70 t dry, 20 t of crew and cargo, 155 t of hydrogen; six engines lift her at 1.5 g even off Earth fully fuelled and laden. Station-based: too big for a cradle.',
    length: LIGHTER.foot + LIGHTER.port, radius: 30,
    dryTonnes: LIGHTER.dryTonnes, holdTonnes: LIGHTER.payloadTonnes,
    tank: LIGHTER_NOW.tank, accel: LIGHTER_NOW.accel, fixedThrust: true,
    // Thruster quads at the nose and the tail, 27 m apart, on a 225 t hull.
    rcsAccel: 0.3, rcsAngular: 0.05,
    legs: { foot: LIGHTER.foot, span: LIGHTER.span }, belly: { foot: LIGHTER.bells, span: 3 }, noseTip: LIGHTER.port,
    port: { pos: vec3(LIGHTER.port, 0, 0), axis: vec3(1, 0, 0) },
    // Nothing to fit: her heat shield is her hull (a refit slot for a heavier one may come with entry heating).
    fits: { gear: false, grapple: false }, cradles: 0,
    cradleRefusal: `A lighter is ${LIGHTER.foot + LIGHTER.port} m tall and ${LIGHTER.dryTonnes} t dry: the Packet's cradle takes a pinnace, not her. She is flown from a station`,
    aero: LIGHTER_AERO,
    price: 120_000, hirePerDay: 400,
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
  s.fixedThrust = c.fixedThrust;
  s.propKg = propellantOf(c) * 1000;
  // Shape for drag, lift and heating: the class's own figures if it has them (aero.ts aeroShapeOf).
  s.aero = aeroShapeOf(c as unknown as { id: string; length: number } & Record<string, unknown>);
  if (!c.legs) s.gear = false;
  setClassLoaded(s, c, loadTonnes, rockKg);
}

/** Resale at a yard: 70% of the new price, less the hull's damage (in proportion). */
export const resaleOf = (c: ShipClass, hull: number) => Math.round(0.7 * c.price * Math.min(1, Math.max(0, hull)));
