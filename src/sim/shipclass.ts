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
import { BELLY_GEAR, NOSE_TIP, type DriveMode, type Ship } from './ship';
import { SHIP_PORT } from './docking';
import { PACKET_DRY_MASS, PACKET_HOLD_TONNES, PACKET_TANK, dvSpentAt, fullPropellant, tankFraction, type Tank } from './trade';
import { TUG, TUG_LAYOUT, towShipParams } from './tug';
import { grapplePush } from './grapple';
import { aeroShapeOf, type AeroShape } from './aero';
import type { AirRating } from './worldground';
import { SLOTS, type CradleSlot } from './cradles';
import { BARQUE, BARQUE_PORT } from './barque';
import { LUGGER, PRIVATEER, PRIVATEER_YARDS, RAIDER_YARD_NOTE } from './raiders';
import { PACKET_LAYOUT, layoutForHull, type PartLayout } from './damage';
import { WASTE, heatClassOf, type HeatClass } from './heat';
import { hullFor, type HullSphere } from './hulls';
import { HULL_CRUSH_BAR } from './giant';
import { GIG } from './wing';
import { WHALER, WHALER_FIGURES, WHALER_LAYOUT, WHALER_PORT } from './whaler';
import { MERCHANTS, type MerchantId } from './merchants';

export type ClassId = 'packet' | 'hoy' | 'lander' | 'lighter' | 'barque' | 'whaler' | 'privateer' | 'lugger' | 'tender' | 'gig' | MerchantId;

/** A hull sphere for collisions (sim/hulls.ts): centre in ship axes, m, and radius, m. */
export type { HullSphere } from './hulls';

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
  /**
   * Lander water tanks, tonnes: water kept for the landers on her cradles,
   * apart from the hold (sim/fleet.ts refuelFromHost takes from these first).
   * Bought at a station like fuel; real mass while aboard. 0: none.
   */
  landerWater: number;
  /**
   * Bulk water tanks, tonnes: the whaler's harvest (sim/fleet.ts FleetShip.bulk
   * holds the level). Apart from the hold and its market; real mass while
   * aboard. Unset: none.
   */
  waterTanks?: number;
  /** Blow energy on her armoured faces is divided by this (the whaler's 5; stage H3 of docs/harvester.md). Unset: none. */
  armour?: number;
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
  /** Cradle slots for carried landers, each with the classes it takes (sim/cradles.ts; none: she carries nothing). */
  cradles: readonly CradleSlot[];
  /** Null if she can ride a cradle (some host's slot that takes her class); else why not, for the pilot. */
  cradleRefusal: string | null;
  /** Set for a ship never built to stand on a world: why the landing autopilots refuse her (and a touchdown wrecks her). */
  landRefusal?: string;
  /** Built only at yards of stations at least this big (their radius, m); unset: any yard. */
  yardMinRadius?: number;
  /** Too big for a carrier's ordinary berths: she takes a great berth (sim/carrier.ts). */
  greatBerth?: boolean;
  /** Outer shape for drag, lift and heating (atmospheric flight), where it has been worked out. */
  aero?: AeroShape;
  /** The hardest air she is rated to come down through and climb back out of (worldground.ts AirRating). */
  airRating: AirRating;
  /** Her hull's crush rating, bar outside, in a giant's deep air (sim/giant.ts); unset: an ordinary hull's 3 bar. */
  crushBar?: number;
  /**
   * A two-mode drive (the tender; ship.ts DualDrive): one engine's thrust, N,
   * each mode's exhaust speed and tank, and the mode a new ship starts in.
   * `tank` and `accel` above are then the start mode's (wet), the other
   * tank full as dead mass.
   */
  dual?: { thrust: number; start: DriveMode; wet: { ve: number; tonnes: number; waste: number }; torch: { ve: number; tonnes: number; waste: number } };
  /** An air lander's entry figures (shield, flaps, lift over drag). */
  entry?: EntryShape;
  /** A built-in ablative shield's ablator when new, kg/m^2 of its face (the air lander's). */
  builtAblator?: number;
  /** Crew aboard in normal service, as a number (docs/privateer.md: named officers maybe later). */
  crew: number;
  /** Extra berths for prize crews (a privateer's: each prize she takes needs some of them to sail her home). */
  prizeCrew?: number;
  /** Her hull as spheres for collisions; unset: her class's in sim/hulls.ts. */
  hull?: readonly HullSphere[];
  /** Built only at these stations' yards (ids); unset: any yard. */
  yards?: readonly string[];
  /** Why only those yards, for the refusal. */
  yardNote?: string;
  /** New from a yard, credits (for a class never built for sale, her value new: a prize's is a share of it). */
  price: number;
  /** Set for a class no yard builds (the merchant and revenue hulls, stage P3): why, for the yard's refusal. Had only as a prize. */
  prizeOnly?: string;
  /** Hired from a station, credits a day (null: not for hire). */
  hirePerDay: number | null;
  /**
   * A winged craft of the air (sim/wing.ts WING_CLASSES, by id): world-bound,
   * bought or hired only at bases and floats on worlds where she flies (her
   * flight envelope, never by name), flown by sim/wingflight.ts, never by
   * the rocket code. Unset for the rocket ships.
   */
  wings?: string;
}

/**
 * An air lander's entry figures beyond aero.ts's drag and heating shape:
 * plain numbers, metres and square metres, ship axes (+X the nose).
 */
export interface EntryShape {
  /** Silhouette side-on and end-on (the shield's face), m^2. */
  broadside: number;
  endOn: number;
  /** Heat shield, all of it (the face and the dark lower cone), m^2. */
  shieldArea: number;
  /** Which way the shield's face looks, ship axes (unit): she flies into the flow along this. */
  shieldNormal: Vec3;
  /** The shield face's radius of curvature, m (a blunt body's heating goes as 1 / sqrt of it). */
  noseRadius: number;
  /** The shield face, m along x from her origin. */
  shieldX: number;
  /** Trim flaps: how many, each one's area, m^2, and their hinge line, m along x from her origin. */
  flaps: number;
  flapArea: number;
  flapX: number;
  /** Lift over drag at her trim angle, from her centre of mass set off the axis. */
  liftToDrag: number;
}

// ------------------------------------------------------------ the lighter
//
// The air lander (docs/atmospheres.md 4.2; the owner's final choice,
// art/concepts/airlander-c.png): a squat, wide-based cone that enters BASE
// FIRST, like a blunt capsule, on a dark ablative shield covering the whole
// base and the lower cone; four small trim flaps on the shield's shoulder;
// eight engines set into the shield; legs folded up against the cone; above
// the shield, white aluminium with stiffener rings and two open truss bays of
// foil-wrapped tanks; the crew cabin and docking collar at the top. She lands
// and lifts off on her engines, base down, the way she flew in.
//
// Named a LIGHTER: the harbour craft that carried cargo and passengers
// between ships lying in the roads and the shore. A lighter belonged to the
// port, not to a ship, and so does this one: 40 m tall, 16 m across and 256 t
// fuelled, she is far too big for the Packet's cradle (a pinnace's place), so
// she is bought or hired at a station and flown from it.
//
// Sizing, for the reaction-mass mode (docs 4.1; the owner chose it):
//  - Job: low Earth orbit to the ground and back with 20 t of crew (up to
//    eight) and cargo, single stage, no refuelling below. The air brakes her
//    on the way down (about 0.3 km/s of powered landing left); the climb is
//    9.4 km/s with losses: 9.7 km/s laden, and a little to spare.
//  - Reaction mass: hydrogen heated by caloric to 10 km/s. A heated gas's
//    exhaust speed goes as the square root of temperature over molecular
//    mass: methane (16) or water (18) at 10 km/s would need eight or nine
//    times hydrogen's temperature, so the propellant stays hydrogen, and her
//    SIZE follows from its low density (71 kg/m^3).
//  - Propellant 160 t: 2,250 m^3. The concept's 35 m by 14 m holds about
//    2,500 m^3 in all, too little, so she is drawn 14% larger: 40 m from
//    shield to port face, 16 m across the base, 3,650 m^3 inside: the engine
//    bay 580 m^3 (the base to 3 m up), the crew cabin and hold 300 m^3 (29 m
//    up to the collar), and 2,780 m^3 between for the tanks, conformal ones
//    inside the shield's cone and the capsule tanks in the two bays (81%
//    filled).
//  - Dry 76 t: tanks 16 (TANK_RATIO of 160 t), structure 24 (with the
//    thin ablative layer on the cone and shoulder), ablative shield 14 (for
//    the heating, all of it on the 201 m^2 face: about 70 kg/m^2), engines
//    9, legs 6, flaps 1.5, cabin and systems 5.5.
//  - Thrust 3.8 MN from eight engines: 1.5 times her weight at Earth fully
//    fuelled and laden (256 t), above the 1.3 docs 4.4 asks for lift-off.
//  - Delta-v: 11.3 km/s empty, 9.8 km/s with 20 t aboard.
//  - Entry: base first, the shield face 201 m^2 at a drag coefficient of
//    about 1.4 (a blunt capsule's). Coming down light (dry, laden, 10 t of
//    hydrogen left: 106 t) her ballistic coefficient is about 380 kg/m^2:
//    against the docs' blunt-capsule lander at 550 coming down light, a
//    gentler entry, and the stable, well-understood one. The face is a
//    shallow dish, radius 1.2 times her diameter (19 m). Her centre of mass
//    sits a little off the axis (the cabin and hold to one side), so she
//    trims at an angle for a lift over drag of about 0.3 and steers by
//    rolling that lift, as capsules do; the four trim flaps on the shoulder
//    trim that angle and damp her.
//  - Engines in the shield: each of the eight sits in a bay in the face,
//    closed by a flush ablative cover through the hot part of entry and
//    opened (slid into the bay's wall) for the landing burn, low and slow.
//    Firing into the hypersonic flow instead (retropropulsion) would put the
//    bells in the plasma; covers are simpler and honest.
// The torch mode stays in the table for comparison: the same tanks and
// engines, only the exhaust a thousand times faster.
export const LIGHTER_DRIVES = {
  /** The game's caloric torch, as the Packet has it. */
  torch: { exhaustVelocity: 1e7, propellantTonnes: 160 },
  /** Docs 4.1's high-thrust reaction-mass mode: hydrogen at 10 km/s. */
  reaction: { exhaustVelocity: 1e4, propellantTonnes: 160 },
} as const;
export type LighterDrive = keyof typeof LIGHTER_DRIVES;
/** Which mode the lighter flies on. */
export const LIGHTER_DRIVE: LighterDrive = 'reaction'; // the owner, 2026-12-12: "whatever is more realistic"

/**
 * Tank mass per tonne of hydrogen they hold: insulated cryogenic tanks, their
 * mounts and plumbing, 10%. The landers' dry masses grow with their tanks by this.
 */
export const TANK_RATIO = 0.1;

/**
 * The lighter's fixed figures: masses, thrust, and her shape (render/ships/
 * airlander.ts draws exactly these). Heights are m along x from her origin,
 * which is 12 m above the shield face.
 */
export const LIGHTER = {
  dryTonnes: 76,
  payloadTonnes: 20,
  /** Main engines, N (eight). */
  thrust: 3.8e6,
  /** The shield face, below the origin; the docking port face, above it. */
  base: 12,
  port: 28,
  /** The shield's radius at its widest (the shoulder), m. */
  radius: 8,
  /** Origin to the soles of the deployed feet, and the feet's circle, m. */
  foot: 15.5,
  span: 11.5,
  /** Trim flaps: the hinge line (m above the shield face), size along the cone and across, m. */
  flap: { hinge: 3.8, length: 2.8, width: 2.4 },
} as const;

/** Her ablative shield, t: counted in her dry mass, spread over the face for entry heating. */
export const LIGHTER_ABLATOR_TONNES = 14;

/** The lighter's entry figures (see LIGHTER and the notes above; areas from her drawn profile). */
export const LIGHTER_ENTRY: EntryShape = {
  broadside: 408,
  endOn: Math.PI * LIGHTER.radius ** 2,
  // The face, the dark cone (456 m^2) and the shoulder (59 m^2).
  shieldArea: Math.PI * LIGHTER.radius ** 2 + 456 + 59,
  shieldNormal: vec3(-1, 0, 0),
  noseRadius: 1.2 * 2 * LIGHTER.radius,
  shieldX: -LIGHTER.base,
  flaps: 4,
  flapArea: LIGHTER.flap.length * LIGHTER.flap.width,
  flapX: LIGHTER.flap.hinge - LIGHTER.base,
  liftToDrag: 0.3,
};

/**
 * Her drag and heating shape for aero.ts. Her base is her drive end, so in
 * aero.ts's terms she enters TAIL first (the same swing the Packet makes):
 * - tail: a blunt capsule's C_D 1.4 on the 201 m^2 face; 1.05 subsonic; 2 free-molecular.
 * - nose: a 10 degree cone point-first (Newtonian 2 sin^2 on the face's
 *   area) plus her flat cabin top: about 30 m^2; 60 subsonic; 120 thin.
 * - cross: 1.2 on her 408 m^2 side-on silhouette; 1.0 subsonic; 2.2 thin.
 * - heating radii: the face's dish 19.2 m; the cabin top 1.6 m; flanks 8 m.
 * - built: the tail face is ablative, and so is her lower cone, which is
 *   the flank that leads into the flow when she trims at an angle for lift
 *   (aero.ts's 'belly' trim; the heat there is a fraction of the face's).
 *   aero.ts's 'side' face is the other flanks, white aluminium.
 * - shadow: base first, her flanks hide in the face's lee up to her cone's
 *   10 deg half-angle, so tilted a little her force is mostly the face's,
 *   square to it, and tilts with it: lift over drag about tan(alpha), 0.3
 *   at 17 to 20 deg, as a capsule's.
 * She flies a lifting entry as capsules do: 'belly' trim at about 20 deg
 * off base-first, banked 180 deg (a blunt body's lift is opposite to a
 * wing's).
 */
export const LIGHTER_AERO: AeroShape = {
  length: LIGHTER.base + LIGHTER.port,
  diameter: 2 * LIGHTER.radius,
  tail: 1.4 * LIGHTER_ENTRY.endOn, nose: 30, cross: 1.2 * LIGHTER_ENTRY.broadside,
  tailSub: 1.05 * LIGHTER_ENTRY.endOn, noseSub: 60, crossSub: 1.0 * LIGHTER_ENTRY.broadside,
  tailFM: 2.0 * LIGHTER_ENTRY.endOn, noseFM: 120, crossFM: 2.2 * LIGHTER_ENTRY.broadside,
  // C_f 0.002 on about 1,450 m^2 of wetted skin.
  friction: 2.9,
  rn: { tail: LIGHTER_ENTRY.noseRadius, nose: 1.6, belly: LIGHTER.radius, side: LIGHTER.radius },
  built: { tail: 'ablator', belly: 'ablator' },
  // Her shield's cone narrows at about 10 deg from the shoulder (8 m to 6.3 m radius over 10 m), the white hull above it at 7.
  shadow: Math.atan2(LIGHTER.radius - 6.3, 10),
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

// ------------------------------------------------------------ the tender
//
// The heavy lander for the giants' cloud stations (docs/jupiter.md 2; the
// owner named the class, 2026-12-12: a vessel serving ships lying off a
// harbour). Jupiter's clouds pull 2.4 g and the climb to orbit is about
// 38-44 km/s: no reaction drive does that, so she has a caloric TORCH for
// the descent and the climb (about 4 t of water each way), and a WET mode
// (hydrogen heated to 10 km/s) for the last 30 km round a floating station,
// where the torch's plume would burn it (sim/tender.ts). Two tanks
// (ship.ts DualDrive), the same 40 MN either way.
//  - Shape (owner, 2026-12-13: "make it like the Lighter, just a bit
//    bigger"): the Lighter's design built TENDER_SCALE (1.5) times as big:
//    60 m from the shield face to the port, 24 m across the base, four
//    trim flaps, four heavier legs on broad pads for a float's deck. The
//    torch's magnetic nozzle sits in the middle of the base, the eight
//    hydrogen engines round it, all behind covers for entry
//    (render/ships/airlander.ts buildTender).
//  - Dry 520 t: a pressure cabin and structure rated 10 bar outside
//    (crushBar; frames every 1.5 m on the solid hull), the ablative base
//    42 t (about 90 kg/m^2 over the 452 m^2 face: one aero entry with
//    margin), engines 90 t, tanks, legs.
//  - Hold 200 t (cargo, and up to 40 people in couches); crew 6.
//  - Hydrogen 200 t in eight capsules in her two bays and the foil-wrapped
//    band between them (wet: 2.4 km/s laden); water 20 t (torch: about
//    190 km/s).
//  - Thrust 40 MN either way: 4.3 g full and laden (940 t), 1.7 times her
//    weight at Jupiter's clouds (the climb needs 1.3: sim/giant.ts CLIMB).
//  - Price about 1.6 million (the barque 2.4, a privateer 0.9).
/** The tender is the Lighter's drawing this many times as big (her figures below follow). */
export const TENDER_SCALE = 1.5;
export const TENDER = {
  dryTonnes: 520,
  payloadTonnes: 200,
  hydrogenTonnes: 200,
  waterTonnes: 20,
  thrust: 40e6,
  /** The shield face below the origin and the port face above it, m; the base's radius. */
  base: LIGHTER.base * TENDER_SCALE,
  port: LIGHTER.port * TENDER_SCALE,
  radius: LIGHTER.radius * TENDER_SCALE,
  /** Origin to the soles of the deployed feet, and the feet's circle (radius), m. */
  foot: LIGHTER.foot * TENDER_SCALE,
  span: LIGHTER.span * TENDER_SCALE,
  /** Trim flaps, as the Lighter's. */
  flap: { hinge: LIGHTER.flap.hinge * TENDER_SCALE, length: LIGHTER.flap.length * TENDER_SCALE, width: LIGHTER.flap.width * TENDER_SCALE },
  crushBar: 10,
} as const;

/** Her ablative base, t (counted in her dry mass). */
export const TENDER_ABLATOR_TONNES = 42;

/** The Lighter's entry figures scaled to her (areas by TENDER_SCALE squared). */
export const TENDER_ENTRY: EntryShape = {
  broadside: LIGHTER_ENTRY.broadside * TENDER_SCALE ** 2,
  endOn: Math.PI * TENDER.radius ** 2,
  shieldArea: Math.PI * TENDER.radius ** 2 + (456 + 59) * TENDER_SCALE ** 2,
  shieldNormal: vec3(-1, 0, 0),
  noseRadius: 1.2 * 2 * TENDER.radius,
  shieldX: -TENDER.base,
  flaps: 4,
  flapArea: TENDER.flap.length * TENDER.flap.width,
  flapX: TENDER.flap.hinge - TENDER.base,
  liftToDrag: 0.3,
};

/** LIGHTER_AERO scaled to her: base first, ablative base and lower cone; areas by TENDER_SCALE squared, radii by it. */
export const TENDER_AERO: AeroShape = {
  length: TENDER.base + TENDER.port,
  diameter: 2 * TENDER.radius,
  tail: 1.4 * TENDER_ENTRY.endOn, nose: 30 * TENDER_SCALE ** 2, cross: 1.2 * TENDER_ENTRY.broadside,
  tailSub: 1.05 * TENDER_ENTRY.endOn, noseSub: 60 * TENDER_SCALE ** 2, crossSub: 1.0 * TENDER_ENTRY.broadside,
  tailFM: 2.0 * TENDER_ENTRY.endOn, noseFM: 120 * TENDER_SCALE ** 2, crossFM: 2.2 * TENDER_ENTRY.broadside,
  friction: LIGHTER_AERO.friction * TENDER_SCALE ** 2,
  rn: { tail: TENDER_ENTRY.noseRadius, nose: 1.6 * TENDER_SCALE, belly: TENDER.radius, side: TENDER.radius },
  built: { tail: 'ablator', belly: 'ablator' },
  shadow: LIGHTER_AERO.shadow,
  // Built for her work: a 940 t hull pushed at 4.3 g laden, and aero entries at Jupiter's 2.4 g (about 6 g with
  // her lift up: docs/jupiter.md 1); rated 8 g along her axis (the Packet's ships 4).
  gAxial: 8,
};

const TENDER_WET = { ve: 1e4, tonnes: TENDER.hydrogenTonnes, waste: WASTE.hydrogen };
const TENDER_TORCH = { ve: 1e7, tonnes: TENDER.waterTonnes, waste: WASTE.torch };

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
//    (surfacepilot.ts). Her bare tail cannot take an aerobraking entry, so
//    Mars's air barely helps: the powered descent from 220 km, braking high
//    over the air, takes about 3.9 km/s (sim/marspinnace.test.ts).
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

// ------------------------------------------------------------ the barque
//
// The exploration mother ship (sim/barque.ts for her layout, docs/barque.md):
// 180 m of open truss with a caloric torch at one end and a bow full of survey
// kit at the other, a spinning habitat ring for a crew of about forty on
// voyages of a year or more, and three cradles on her back for two pinnaces
// and a lighter. She never lands (no legs, no streamlining: a truss with a
// ring on it). Figures, against the Packet's (1,800 t dry, 8,000 km/s, 1 g):
//  - Dry 2,600 t: spine and frames 500, the ring, hub and bearing with the
//    crew's quarters 600, tanks 260, drive, shield and thrust frame 500,
//    radiators 250, bow module and survey kit 300, cradles 90, systems 100.
//  - Tanks: 7,000 km/s on the torch's 10,000 km/s exhaust, empty: 2,640 t of
//    propellant. With both pinnaces and the lighter aboard, fuelled (400 t),
//    and a full hold (150 t), about 6,100 km/s.
//  - Drive: 0.5 g with full tanks and an empty hold, 26 MN: half the
//    Packet's acceleration, on a ship built for long hauls, not fast mail.
//  - Hold 150 t: stores, samples and spares; she is not a trader.
//  - Lander water 500 t, in its own tanks beside the hold (owner, 2026-12-12):
//    one lighter takes about 160 t from empty and each pinnace 37 t, so a
//    full set of tanks fills all three landers twice over. Real mass: full,
//    it costs her about 850 of her 7,000 km/s (6,150 left) and
//    0.46 g for 0.5 g (sim/landerwater.test.ts).
export const BARQUE_FIGURES = {
  dryTonnes: 2600,
  holdTonnes: 150,
  landerWater: 500,
  dvCapacity: 7e6,
  accel: 0.5 * 9.81,
  price: 2_400_000,
} as const;

// ------------------------------------------------------------ prize classes
//
// The merchant and revenue hulls the traffic sails (sim/merchants.ts), flown
// by the player only as prizes (docs/privateer.md stage P3, owner's answer 8).
// The same figures as the traffic's: mass, hold, tanks on the torch, drive,
// thrusters, crew. She stands tail-down on legs at her stern if her kind sets
// down at all (the transport never does); her docking collar is at her bow,
// on her axis; her hull for collisions is sim/hulls.ts's for her class; her
// model render/ships/<class>.ts. No hardpoints, nothing fitted at yards.
export const PRIZE_ONLY_NOTE = 'Merchant and revenue hulls are not built for sale: a brig, transport, sloop or cutter is had only as a prize';

function merchantClass(id: MerchantId): ShipClass {
  const m = MERCHANTS[id], half = m.length / 2, name = m.name.toLowerCase();
  return {
    id, name: m.name, blurb: `${m.blurb} A crew of ${m.crew}. Not built for sale: taken as a prize.`,
    length: m.length, radius: Math.max(20, 0.35 * m.length),
    dryTonnes: m.dryTonnes, holdTonnes: m.holdTonnes, landerWater: 0,
    tank: { dvCapacity: m.dv, dvSpent: 0, exhaustVelocity: 1e7 }, accel: m.accel, fixedThrust: false,
    rcsAccel: m.rcsAccel, rcsAngular: m.rcsAngular,
    legs: m.lands > 0 ? { foot: half, span: 0.12 * m.length } : null, belly: { foot: half, span: 0.08 * m.length },
    noseTip: half, port: { pos: vec3(half, 0, 0), axis: vec3(1, 0, 0) },
    fits: { gear: false, grapple: false }, cradles: [], airRating: 'thin',
    cradleRefusal: `A ${name} is ${m.length} m and ${m.dryTonnes.toLocaleString('en-GB')} t dry: no cradle takes her`,
    ...(m.lands > 0 ? {} : { landRefusal: `A ${name} never lands: a truss of cargo frames, no legs` }),
    crew: m.crew,
    price: m.price, hirePerDay: null, prizeOnly: PRIZE_ONLY_NOTE,
  };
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
    // Lander water 40 t: one pinnace fill (37 t) for her one cradle.
    dryTonnes: PACKET_DRY_MASS, holdTonnes: PACKET_HOLD_TONNES, landerWater: 40, tank: { ...PACKET_TANK }, accel: 9.81, fixedThrust: false,
    rcsAccel: 0.25, rcsAngular: 0.06,
    legs: PACKET_GEAR, belly: BELLY_GEAR, noseTip: NOSE_TIP, port: SHIP_PORT,
    fits: { gear: true, grapple: true }, cradles: SLOTS.packet!,
    // Titan's slow, deep air: she enters tail first on her bare hull (docs/atmospheres.md 2.5); never Earth (1 g in 1 g).
    airRating: 'mild',
    cradleRefusal: 'The Packet carries landers; she does not ride on a cradle',
    crew: 12,
    price: 1_500_000, hirePerDay: null,
  },
  hoy: {
    id: 'hoy', name: 'Hoy',
    blurb: 'Asteroid tug: 41 m, crew of three, 150 t dry on 300 t of water at 120 km/s. Strong and slow; no hold to speak of, no legs.',
    length: TUG_LAYOUT.length, radius: 25,
    dryTonnes: TUG.dryMass / 1000, holdTonnes: 10, landerWater: 0,
    tank: { dvCapacity: HOY.dvCapacity, dvSpent: 0, exhaustVelocity: TUG.exhaustVelocity }, accel: HOY.accel, fixedThrust: false,
    rcsAccel: HOY.rcsAccel, rcsAngular: HOY.rcsAngular,
    // No legs: set down she stands on her engine cluster (exits 20 m aft of her origin).
    legs: null, belly: { foot: -TUG_LAYOUT.engine.x, span: 3 }, noseTip: TUG_LAYOUT.port.pos.x,
    port: { pos: vec3(TUG_LAYOUT.port.pos.x, 0, 0), axis: vec3(1, 0, 0) },
    fits: { gear: false, grapple: true }, cradles: [], airRating: 'thin',
    cradleRefusal: 'A hoy is 41 m and 450 t fuelled: no cradle takes her',
    crew: 3,
    price: 180_000, hirePerDay: null,
  },
  lander: {
    // docs/atmospheres.md 4: 45 t dry, 20 t payload. Airless worlds only (the model is foil and bare legs).
    id: 'lander', name: 'Pinnace',
    blurb: 'Lander for airless worlds: 28 m tall on four legs, 45 t dry, 20 t of crew and cargo, 37 t of hydrogen at 10 km/s: 4.5 km/s laden, ' +
      'a round trip to the Moon on a fill. Mars only where she can refuel to climb back. Rides the Packet\'s cradle, or either of a barque\'s pinnace cradles.',
    length: 28.4, radius: 16,
    dryTonnes: PINNACE.dryTonnes, holdTonnes: PINNACE.payloadTonnes, landerWater: 0,
    // See PINNACE above.
    tank: { dvCapacity: PINNACE.exhaustVelocity * Math.log(PINNACE_FULL / PINNACE.dryTonnes), dvSpent: 0, exhaustVelocity: PINNACE.exhaustVelocity },
    accel: PINNACE.thrust / (PINNACE_FULL * 1000), fixedThrust: true,
    rcsAccel: 0.5, rcsAngular: 0.2,
    // render/ships/lander.ts LANDER: feet 11 m below the origin on a 10.5 m circle; port at the crown 17.4 m up.
    legs: { foot: 11, span: 10.5 }, belly: { foot: 9.5, span: 3 }, noseTip: 17.4,
    port: { pos: vec3(17.4, 0, 0), axis: vec3(1, 0, 0) },
    // Foil, bare tanks and legs: thin air under power only.
    fits: { gear: false, grapple: false }, cradles: [], airRating: 'thin',
    cradleRefusal: null,
    crew: 2,
    price: 45_000, hirePerDay: 150,
  },
  lighter: {
    // See LIGHTER above for the figures and the reasoning.
    id: 'lighter', name: 'Lighter',
    blurb: 'Air lander: a 40 m cone on a 16 m ablative shield, entering base first, with four trim flaps, for worlds with air (once entry is modelled) as well as airless ones. ' +
      '76 t dry, 20 t of crew and cargo, 160 t of hydrogen at 10 km/s; eight engines lift her at 1.5 g even off Earth fully fuelled and laden. Station-based, or carried on a barque\'s middle cradle: too big for the Packet\'s.',
    length: LIGHTER.foot + LIGHTER.port, radius: 26,
    dryTonnes: LIGHTER.dryTonnes, holdTonnes: LIGHTER.payloadTonnes, landerWater: 0,
    tank: LIGHTER_NOW.tank, accel: LIGHTER_NOW.accel, fixedThrust: true,
    // Thruster quads round the cabin and between the bays, on a 256 t hull.
    rcsAccel: 0.3, rcsAngular: 0.06,
    // Legs stowed, she sits on her shield's face (the engines are recessed in it).
    legs: { foot: LIGHTER.foot, span: LIGHTER.span }, belly: { foot: LIGHTER.base, span: 6 }, noseTip: LIGHTER.port,
    port: { pos: vec3(LIGHTER.port, 0, 0), axis: vec3(1, 0, 0) },
    // Nothing to fit: her heat shield is her hull (a refit slot for a heavier one may come with entry heating).
    fits: { gear: false, grapple: false }, cradles: [],
    // Built for it: an ablative shield, base first, lifting entry guidance (sim/entry.ts).
    airRating: 'thick',
    // Too big for the Packet's cradle (sim/cradles.ts CRADLE says so); a barque's middle frame takes her.
    cradleRefusal: null,
    aero: LIGHTER_AERO, entry: LIGHTER_ENTRY,
    // Her ablative shield: 14 t over the 201 m^2 face, about 70 kg/m^2 when new; it wears, and a yard's full repair re-lines it.
    builtAblator: LIGHTER_ABLATOR_TONNES * 1000 / LIGHTER_ENTRY.endOn,
    crew: 2,
    price: 120_000, hirePerDay: 400,
  },
  barque: {
    // See BARQUE_FIGURES above and sim/barque.ts.
    id: 'barque', name: 'Barque',
    blurb: 'Exploration mother ship: 180 m of open truss, a spinning habitat ring, survey radar, telescope and probe launchers at the bow, ' +
      'and cradles on her back for two pinnaces and a lighter. 2,600 t dry, 7,000 km/s, 0.5 g; a 150 t hold. Never lands; rides an Indiaman\'s great berth between the stars.',
    length: BARQUE.length, radius: 60,
    dryTonnes: BARQUE_FIGURES.dryTonnes, holdTonnes: BARQUE_FIGURES.holdTonnes, landerWater: BARQUE_FIGURES.landerWater,
    tank: { dvCapacity: BARQUE_FIGURES.dvCapacity, dvSpent: 0, exhaustVelocity: 1e7 }, accel: BARQUE_FIGURES.accel, fixedThrust: false,
    // Thruster clusters at both ends of a long, heavy hull: slow to turn.
    rcsAccel: 0.12, rcsAngular: 0.015,
    // No legs; set down (by hand, against the rules) she would stand on her bells, and break.
    legs: null, belly: { foot: -BARQUE.stern, span: 4 }, noseTip: BARQUE.bow, port: BARQUE_PORT,
    fits: { gear: false, grapple: false }, cradles: SLOTS.barque!, airRating: 'thin',
    cradleRefusal: 'A barque is 180 m and 5,000 t fuelled: she carries landers, and no cradle takes her',
    landRefusal: 'A barque never lands: 180 m of open truss and a spinning ring, no legs. Launch a lander from her cradles',
    yardMinRadius: 1500, greatBerth: true,
    crew: 40,
    price: BARQUE_FIGURES.price, hirePerDay: null,
  },
  whaler: {
    // docs/harvester.md; her layout and figures in sim/whaler.ts.
    id: 'whaler', name: 'Whaler',
    blurb: 'Ring harvest vessel: 260 m, an armoured head 64 m wide whose lower jaw drops to open a 56 m by 20 m mouth behind two ranks of screen bars; ' +
      'crushers, a melt plant and 30,000 t of water tanks; a crew of 30. 9,700 t dry with her ice armour belt, 60 MN: 0.42 g and 4,160 km/s empty, ' +
      '0.14 g and 1,190 km/s with her tanks full. A 100 t hold. Never lands; rides an Indiaman\'s great berth between the stars.',
    length: WHALER.length, radius: 140,
    dryTonnes: WHALER_FIGURES.dryTonnes, holdTonnes: WHALER_FIGURES.holdTonnes, landerWater: 0, waterTanks: WHALER_FIGURES.waterTonnes,
    tank: {
      dvCapacity: WHALER_FIGURES.exhaustVelocity * Math.log((WHALER_FIGURES.dryTonnes + WHALER_FIGURES.propellantTonnes) / WHALER_FIGURES.dryTonnes),
      dvSpent: 0, exhaustVelocity: WHALER_FIGURES.exhaustVelocity,
    },
    accel: WHALER_FIGURES.thrust / ((WHALER_FIGURES.dryTonnes + WHALER_FIGURES.propellantTonnes) * 1000), fixedThrust: false,
    // Thruster quads at the head's four corners and round the drive, on a 15,000-45,000 t hull: slow to move and slower to turn.
    rcsAccel: WHALER_FIGURES.rcsAccel, rcsAngular: WHALER_FIGURES.rcsAngular,
    // No legs; set down (by hand, against the rules) she would stand on her bell, and break.
    legs: null, belly: { foot: -WHALER.stern, span: 6 }, noseTip: WHALER_PORT.pos.x, port: WHALER_PORT,
    // A grapple for pieces too big to bite (docs 10.7); no mining gear: her mouth is her mining gear.
    fits: { gear: false, grapple: true }, cradles: [], airRating: 'thin',
    cradleRefusal: 'A whaler is 260 m and 14,700 t fuelled: no cradle takes her',
    landRefusal: 'A whaler never lands: 260 m of armoured head, tanks and truss, no legs',
    yardMinRadius: 1500, greatBerth: true,
    armour: WHALER_FIGURES.armour,
    crew: WHALER_FIGURES.crew,
    price: WHALER_FIGURES.price, hirePerDay: null,
  },
  privateer: {
    // docs/privateer.md 3.1; her layout and the reasoning in sim/raiders.ts.
    id: 'privateer', name: 'Privateer',
    blurb: 'Armed raider: 96 m of open truss with a spinal coilgun, two laser turret mounts, point defence, a drone rack bay and a boarding clamp at the bow. ' +
      '900 t dry, 10,000 km/s, 2.5 g (2.35 g with her 150 t hold full); a crew of 40 and berths for 20 more as prize crews. Weapons are fitted at a yard. Never lands.',
    length: PRIVATEER.length, radius: 34,
    dryTonnes: PRIVATEER.dryTonnes, holdTonnes: PRIVATEER.holdTonnes, landerWater: 0,
    tank: { dvCapacity: PRIVATEER.dvCapacity, dvSpent: 0, exhaustVelocity: 1e7 }, accel: PRIVATEER.accel, fixedThrust: false,
    // Big thruster clusters at bow and stern on a light, long hull: she turns quickly for her size.
    rcsAccel: 0.4, rcsAngular: 0.08,
    legs: null, belly: { foot: -PRIVATEER.stern, span: 4 }, noseTip: PRIVATEER.bow, port: PRIVATEER.port,
    fits: { gear: false, grapple: false }, cradles: [], airRating: 'thin',
    cradleRefusal: 'A privateer is 96 m and 2,450 t fuelled: no cradle takes her',
    landRefusal: 'A privateer never lands: an open truss, a shadow shield and a clamp at the bow, no legs',
    crew: PRIVATEER.crew, prizeCrew: PRIVATEER.prizeCrew, hull: PRIVATEER.hull,
    yards: PRIVATEER_YARDS, yardNote: RAIDER_YARD_NOTE,
    price: PRIVATEER.price, hirePerDay: null,
  },
  lugger: {
    // docs/privateer.md 3.7: the small, cheap first privateer.
    id: 'lugger', name: 'Lugger',
    blurb: 'Small privateer: 60 m, an open truss round four foil tanks, a patched crew module, one turret mount, one point-defence mount and a boarding clamp at the nose. ' +
      '360 t dry, 8,000 km/s, 2 g; a 60 t hold; a crew of 15 and berths for 5 more. Never lands.',
    length: LUGGER.length, radius: 22,
    dryTonnes: LUGGER.dryTonnes, holdTonnes: LUGGER.holdTonnes, landerWater: 0,
    tank: { dvCapacity: LUGGER.dvCapacity, dvSpent: 0, exhaustVelocity: 1e7 }, accel: LUGGER.accel, fixedThrust: false,
    rcsAccel: 0.5, rcsAngular: 0.15,
    legs: null, belly: { foot: -LUGGER.stern, span: 3 }, noseTip: LUGGER.bow, port: LUGGER.port,
    fits: { gear: false, grapple: false }, cradles: [], airRating: 'thin',
    cradleRefusal: 'A lugger is 60 m and 800 t fuelled: no cradle takes her',
    landRefusal: 'A lugger never lands: an open truss round her tanks, no legs',
    crew: LUGGER.crew, prizeCrew: LUGGER.prizeCrew, hull: LUGGER.hull,
    yards: PRIVATEER_YARDS, yardNote: RAIDER_YARD_NOTE,
    price: LUGGER.price, hirePerDay: null,
  },
  tender: {
    // See TENDER above; docs/jupiter.md 2.
    id: 'tender', name: 'Tender',
    blurb: 'Heavy lander for the giants\' cloud stations: a 44 m cone on a 30 m ablative base, six legs, a hull rated 10 bar. ' +
      'One engine set, two drives: the torch (20 t of water) down to the clouds and back to orbit, hydrogen (200 t at 10 km/s) within 30 km of a floating station. ' +
      '520 t dry, a 200 t hold; 40 MN, 4.3 g full and laden. Based at a giant\'s low orbital port.',
    length: TENDER.foot + TENDER.port, radius: 40,
    dryTonnes: TENDER.dryTonnes, holdTonnes: TENDER.payloadTonnes, landerWater: 0,
    tank: { dvCapacity: TENDER_WET.ve * Math.log((TENDER.dryTonnes + TENDER.hydrogenTonnes) / TENDER.dryTonnes), dvSpent: 0, exhaustVelocity: TENDER_WET.ve },
    accel: TENDER.thrust / ((TENDER.dryTonnes + TENDER.hydrogenTonnes + TENDER.waterTonnes) * 1000), fixedThrust: true,
    dual: { thrust: TENDER.thrust, start: 'wet', wet: TENDER_WET, torch: TENDER_TORCH },
    // Thruster quads round the cabin and on the base's rim, on a 940 t hull.
    rcsAccel: 0.3, rcsAngular: 0.05,
    legs: { foot: TENDER.foot, span: TENDER.span }, belly: { foot: TENDER.base, span: 6 * TENDER_SCALE }, noseTip: TENDER.port,
    port: { pos: vec3(TENDER.port, 0, 0), axis: vec3(1, 0, 0) },
    fits: { gear: false, grapple: false }, cradles: [],
    airRating: 'deep', crushBar: TENDER.crushBar,
    yards: ['joveroads'], yardNote: 'tenders are built and based at a giant\'s low port (Jove Roads)',
    cradleRefusal: 'A tender is 60 m and 940 t fuelled: no cradle takes her',
    aero: TENDER_AERO, entry: TENDER_ENTRY,
    builtAblator: (TENDER_ABLATOR_TONNES * 1000) / TENDER_ENTRY.endOn,
    crew: 6,
    price: 1_600_000, hirePerDay: 5_000,
  },
  gig: {
    // docs/wings.md: the flying wing of sim/wing.ts GIG, a world-bound craft of the air. She has no rocket: her
    // fans heat air with caloric (sim/airbreather.ts). The tank below is a token for the rocket code, which never flies her.
    id: 'gig', name: 'Gig',
    blurb: `Flying wing for worlds with air: ${GIG.bref} m span, ${Math.round(GIG.mass / 1000)} t, two cruise fans that tilt up and four lift fans for vertical landings, ` +
      'wheels for strips and fields. Caloric heats the air through her fans: no rocket, so she never leaves her world. Bought or hired at bases and floating stations where she can fly.',
    length: 16.3, radius: 16,
    dryTonnes: GIG.mass / 1000 - 2, holdTonnes: 2, landerWater: 0,
    tank: { dvCapacity: 1, dvSpent: 0, exhaustVelocity: 1e7 }, accel: 0.001, fixedThrust: false,
    rcsAccel: 0.01, rcsAngular: 0.01,
    legs: null, belly: { foot: GIG.gearHeight, span: 4.8 }, noseTip: 6.7,
    port: { pos: vec3(6.7, 0, 0), axis: vec3(1, 0, 0) },
    fits: { gear: false, grapple: false }, cradles: [],
    airRating: 'thin',
    cradleRefusal: 'A gig is a craft of one world\'s air: no cradle takes her',
    landRefusal: 'A gig lands on her wheels or her lift fans (keys of the gig), not by the rocket autopilots',
    crushBar: GIG.crushBar,
    crew: 2,
    price: 60_000, hirePerDay: 200,
    wings: GIG.id,
  },
  brig: merchantClass('brig'),
  transport: merchantClass('transport'),
  sloop: merchantClass('sloop'),
  cutter: merchantClass('cutter'),
};

export const CLASS_IDS = Object.keys(SHIP_CLASSES) as ClassId[];
export const isClassId = (x: unknown): x is ClassId => typeof x === 'string' && x in SHIP_CLASSES;

/** Propellant in full tanks, tonnes (a two-mode drive: both tanks). */
export const propellantOf = (c: ShipClass) => (c.dual ? c.dual.wet.tonnes + c.dual.torch.tonnes : fullPropellant(c.tank, c.dryTonnes));

/** Mass now, tonnes: dry, load, and the propellant aboard (as a fraction of full tanks). */
export const massNow = (c: ShipClass, loadTonnes: number, fill: number) => c.dryTonnes + loadTonnes + propellantOf(c) * fill;

/** Drive and full-tank delta-v with this load (and a clamped rock). Exactly the unladen figures with neither. */
export function classFigures(c: ShipClass, loadTonnes: number, rockTonnes = 0, cap?: number): { dvCapacity: number; accel: number; push: number; mass: number } {
  const P = propellantOf(c);
  const thrust = c.accel * (c.dryTonnes + P) * 1000;
  // A rock clamped (or a prize in tow: `cap`, sim/boarding.ts towPush) is pushed through the pads or grips.
  const push = rockTonnes > 0 ? Math.min(thrust, grapplePush(), cap ?? Infinity) : thrust;
  const m = c.dryTonnes + Math.max(0, loadTonnes) + Math.max(0, rockTonnes);
  if (c.dual) {
    // A two-mode drive: her start mode's delta-v on a full tank, the other full tank carried as dead mass (ship.ts retank).
    const act = c.dual[c.dual.start], idle = P - act.tonnes;
    return { dvCapacity: act.ve * Math.log((m + P) / (m + idle)), accel: push / ((m + P) * 1000), push, mass: (m + P) * 1000 };
  }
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
export function applyClassLoad(s: ClassLoadable, c: ShipClass, loadTonnes: number, rockKg = 0, cap?: number): void {
  if (c.dual && isShip(s)) return dualLoaded(s, c, loadTonnes, rockKg, true);
  const f = tankFraction(s);
  const L = classFigures(c, loadTonnes, rockKg / 1000, cap);
  s.accel = L.accel;
  s.clampMass = rockKg;
  s.loadKg = Math.max(0, loadTonnes) * 1000;
  if (L.dvCapacity === s.dvCapacity && s.exhaustVelocity === c.tank.exhaustVelocity) return;
  s.exhaustVelocity = c.tank.exhaustVelocity;
  s.dvCapacity = L.dvCapacity;
  s.dvSpent = f >= 1 ? 0 : dvSpentAt(s, f);
}

/** Is this a Ship (with a two-mode drive's place), rather than a plain tank record? */
const isShip = (s: ClassLoadable): s is ClassLoadable & Ship => 'dual' in s && 'retank' in s;

/** Give a ship her class's two-mode drive (kept as it was if she has one, from her save if restored, else the start mode, both tanks as dvSpent says / full). */
function ensureDual(s: Ship, c: ShipClass): void {
  const d = c.dual!;
  const drives = { wet: { ve: d.wet.ve, fullKg: d.wet.tonnes * 1000, waste: d.wet.waste }, torch: { ve: d.torch.ve, fullKg: d.torch.tonnes * 1000, waste: d.torch.waste } };
  if (s.dual) { s.dual.drives = drives; s.dual.thrust = d.thrust; return; }
  const saved = s.dualSaved;
  s.dualSaved = null;
  const mode = saved?.mode ?? d.start, other: DriveMode = mode === 'wet' ? 'torch' : 'wet';
  s.dual = { mode, thrust: d.thrust, drives, idleKg: Math.max(0, Math.min(drives[other].fullKg, saved?.idleKg ?? drives[other].fullKg)) };
}

/** A two-mode drive's figures for this load (sim/ship.ts retank): `keep` the active tank's propellant mass (a load changed), else her dvSpent as saved. */
function dualLoaded(s: Ship, c: ShipClass, loadTonnes: number, rockKg: number, keep: boolean): void {
  const kg = keep && s.dual ? s.activeKg : undefined;
  ensureDual(s, c);
  s.clampMass = rockKg;
  s.loadKg = Math.max(0, loadTonnes) * 1000;
  s.retank(kg);
}

/** For a ship just restored (her dvSpent saved with this load): the figures only. */
export function setClassLoaded(s: ClassLoadable, c: ShipClass, loadTonnes: number, rockKg = 0, cap?: number): void {
  if (c.dual && isShip(s)) return dualLoaded(s, c, loadTonnes, rockKg, false);
  if (isShip(s) && s.dual) { s.dual = null; s.dualSaved = null; }
  const L = classFigures(c, loadTonnes, rockKg / 1000, cap);
  s.accel = L.accel;
  s.clampMass = rockKg;
  s.loadKg = Math.max(0, loadTonnes) * 1000;
  s.exhaustVelocity = c.tank.exhaustVelocity;
  s.dvCapacity = L.dvCapacity;
}

/** Give a ship her class's build (legs, port, thrusters, masses) and its figures for this load. Leaves dvSpent alone. */
export function fitClass(s: Ship, c: ShipClass, loadTonnes = 0, rockKg = 0, cap?: number): void {
  s.legs = c.legs;
  s.belly = c.belly;
  s.noseTip = c.noseTip;
  s.port = c.port;
  s.rcsAccel = c.rcsAccel;
  s.noLanding = c.landRefusal ?? null;
  s.greatBerth = !!c.greatBerth;
  s.rcsAngular = c.rcsAngular;
  s.hullSpheres = c.hull ?? hullFor(c.id); // stations, ring pieces and other ships meet her own shape (sim/hulls.ts)
  s.dryKg = c.dryTonnes * 1000;
  s.fixedThrust = c.fixedThrust;
  s.propKg = propellantOf(c) * 1000;
  // Shape for drag, lift and heating: the class's own figures if it has them (aero.ts aeroShapeOf).
  s.aero = c.aero ?? aeroShapeOf(c as unknown as { id: string; length: number } & Record<string, unknown>);
  s.airRating = c.airRating;
  s.crushBar = c.crushBar ?? HULL_CRUSH_BAR;
  // A built-in ablative shield: new on a new ship (or one from a save made before it was tracked); otherwise as worn.
  s.builtAbl = c.builtAblator ?? 0;
  if (s.ablPending) {
    s.ablPending = false;
    if (s.shield?.material !== 'ablator') s.skin.abl = s.builtAbl;
  }
  // No legs on this class: none to be down, nor torn off.
  if (!c.legs) { s.gear = false; s.legsLost = false; }
  // Her parts' places, her crew, her heat figures (sim/damage.ts, sim/heat.ts).
  s.partLayout = partLayoutOf(c);
  s.crew = c.crew;
  s.casualties = Math.min(s.casualties, c.crew);
  s.heatClass = heatOf(c);
  setClassLoaded(s, c, loadTonnes, rockKg, cap);
}

/** Where a class's parts are (sim/damage.ts): the Packet's own, others strung along their length. */
export const partLayoutOf = (c: ShipClass): PartLayout =>
  c.id === 'packet' ? PACKET_LAYOUT : c.id === 'whaler' ? WHALER_LAYOUT : layoutForHull(c.length, c.noseTip, c.port.pos);

/** A class's heat figures (sim/heat.ts): her radiators, and her drive's heat at full thrust. */
export function heatOf(c: ShipClass): HeatClass {
  return heatClassOf(c.id, { thrust: c.accel * (c.dryTonnes + propellantOf(c)) * 1000, exhaust: c.tank.exhaustVelocity, dryTonnes: c.dryTonnes, crew: c.crew });
}

/** Resale at a yard: 70% of the new price, less the hull's damage (in proportion). */
export const resaleOf = (c: ShipClass, hull: number) => Math.round(0.7 * c.price * Math.min(1, Math.max(0, hull)));
