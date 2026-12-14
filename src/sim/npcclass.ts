// Ship classes as the traffic of other ships (NPCs, docs/npcs.md stage N0)
// sees them: the player's class table (src/sim/shipclass.ts) unchanged, plus
// the classes only others sail so far (brig, transport, sloop, cutter), and
// what each class is used for. Pure, DOM-free.
//
// NPC code reads masses, hold, tanks and drive from here only, never the
// Packet's constants: an NPC Packet is SHIP_CLASSES.packet itself, so a change
// to the Packet changes the NPC Packets too. The NPC-only classes are not for
// sale at yards (they are not in SHIP_CLASSES, which the yards list); each
// names the model drawn for her (stage N2: each has her own now).
//
// Every class burns caloric (the torch's 10,000 km/s exhaust) except the hoy,
// which runs her small drive wet at 120 km/s (src/sim/tug.ts). Sizes follow
// the owner's rules (CLAUDE.md): long-haul ships are big, since people live
// aboard for months; working craft are small.
import { SHIP_CLASSES, type ClassId } from './shipclass';
import { fullPropellant, type Tank } from './trade';

/** What a ship does in the traffic (docs/npcs.md "Who is out there"). */
export type NpcRole =
  /** Scheduled freight on a fixed route, contract cargo whatever the price. */
  | 'liner'
  /** Free trader: cargo and port of call chosen from the price lists. */
  | 'tramp'
  /** Passengers and mail on a timetable, on fast (torch) legs. */
  | 'packet'
  /** Digs ore at a site and brings it to a refinery (a Packet with mining gear). */
  | 'miner'
  /** Tows ore containers from a rock to a refinery (a hoy). */
  | 'tow'
  /** Revenue cutter: patrols between ports. */
  | 'cutter'
  /** Short hops: station to the ground below, field to field. */
  | 'ferry';

// (No NPC barques yet: the player's exploration ship only. No NPC privateers or luggers until stage P5, docs/privateer.md.)
// (NPC tenders come with the giants' traffic: docs/jupiter.md J7.)
export type NpcClassId = Exclude<ClassId, 'barque' | 'privateer' | 'lugger' | 'tender' | 'gig'> | 'brig' | 'transport' | 'sloop' | 'cutter';

export interface NpcClass {
  id: NpcClassId;
  /** The class's naval name, as shown. */
  name: string;
  blurb: string;
  /** Overall length, m. */
  length: number;
  /** Dry mass and hold, tonnes. */
  dryTonnes: number;
  holdTonnes: number;
  /** Tanks full and unladen: delta-v and exhaust speed. */
  tank: Tank;
  /** Main drive with full tanks and an empty hold, m/s^2. */
  accel: number;
  /** May she set down on the ground (airless worlds, low gravity), and up to what surface gravity, m/s^2. */
  lands: number;
  /** What she is used for. */
  roles: NpcRole[];
  /** Attitude thrusters' push, m/s^2 (stage N2: port tracks stay within it). */
  rcsAccel: number;
  /** From her origin to the tip of her docking port, along her nose (+x), m. */
  nose: number;
  /** Height of her origin above the ground when she stands on it (tail down, nose up), m. */
  foot: number;
  /** The model drawn for her (stage N2): her own class's (render/ships/npcmodels.ts), or the nearest until hers is built. */
  model: NpcClassId;
}

/** Torch tanks sized for `dv` (m/s) on the empty hull. */
const torch = (dv: number): Tank => ({ dvCapacity: dv, dvSpent: 0, exhaustVelocity: 1e7 });

/** From the player's table: the same figures, so an NPC Packet is a Packet. */
function fromShipClass(id: Exclude<ClassId, 'barque' | 'privateer' | 'lugger' | 'tender' | 'gig'>, roles: NpcRole[], lands: number): NpcClass {
  const c = SHIP_CLASSES[id];
  return {
    id, name: c.name, blurb: c.blurb, length: c.length, dryTonnes: c.dryTonnes, holdTonnes: c.holdTonnes,
    tank: { ...c.tank }, accel: c.accel, lands, roles, model: id,
    rcsAccel: c.rcsAccel, nose: c.port?.pos.x ?? c.noseTip, foot: c.legs?.foot ?? c.belly.foot,
  };
}

/**
 * The NPC-only classes. Figures, against the Packet (112 m, 1,800 t dry, a
 * 300 t hold, 8,000 km/s of tanks, 1 g):
 *  - Brig: the general trader of the inner system. Two holds, 2,000 t, on a
 *    170 m hull; 0.5 g, so she coasts (Economy transfers) and seldom burns
 *    hard. Lands on small airless worlds (Ceres, Callisto: under 0.15 g).
 *  - Transport: the bulk freighter, 280 m, 6,000 t dry and 8,000 t of hold;
 *    0.25 g and modest tanks: she only coasts, station to station.
 *  - Sloop: a small fast trader and ferry, 64 m, 150 t hold, 1.2 g; lands
 *    anywhere airless up to the Moon's 0.17 g.
 *  - Cutter: the revenue service's patrol ship, 58 m, small hold, 2 g on
 *    deep tanks.
 */
const NPC_ONLY: Record<'brig' | 'transport' | 'sloop' | 'cutter', NpcClass> = {
  brig: {
    id: 'brig', name: 'Brig',
    blurb: 'General trader of the inner system: 170 m, 2,600 t dry, two holds of 2,000 t in all. 0.5 g; coasts between ports, and sets down on small airless worlds.',
    length: 170, dryTonnes: 2600, holdTonnes: 2000, tank: torch(6e6), accel: 0.5 * 9.81, lands: 1.5,
    roles: ['liner', 'tramp'], model: 'brig', rcsAccel: 0.25, nose: 85, foot: 85,
  },
  transport: {
    id: 'transport', name: 'Transport',
    blurb: 'Bulk freighter: 280 m of truss and cargo frames, 6,000 t dry, 8,000 t of hold. 0.25 g; station to station on slow, cheap transfers.',
    length: 280, dryTonnes: 6000, holdTonnes: 8000, tank: torch(4e6), accel: 0.25 * 9.81, lands: 0,
    roles: ['liner'], model: 'transport', rcsAccel: 0.2, nose: 140, foot: 140,
  },
  sloop: {
    id: 'sloop', name: 'Sloop',
    blurb: 'Small fast trader and ferry: 64 m, 420 t dry, a 150 t hold, 1.2 g. Lands on airless worlds up to the Moon.',
    length: 64, dryTonnes: 420, holdTonnes: 150, tank: torch(8e6), accel: 1.2 * 9.81, lands: 1.7,
    roles: ['tramp', 'ferry'], model: 'sloop', rcsAccel: 0.5, nose: 32, foot: 32,
  },
  cutter: {
    id: 'cutter', name: 'Cutter',
    blurb: 'Revenue cutter: 58 m, 380 t dry, 2 g on deep tanks. Patrols the approaches and answers distress calls.',
    length: 58, dryTonnes: 380, holdTonnes: 20, tank: torch(1.2e7), accel: 2 * 9.81, lands: 1.7,
    roles: ['cutter'], model: 'cutter', rcsAccel: 0.6, nose: 29, foot: 29,
  },
};

export const NPC_CLASSES: Record<NpcClassId, NpcClass> = {
  packet: fromShipClass('packet', ['packet', 'tramp', 'miner'], 4),
  hoy: fromShipClass('hoy', ['tow'], 0.5),
  lander: fromShipClass('lander', ['ferry'], 2),
  lighter: fromShipClass('lighter', ['ferry'], 10),
  ...NPC_ONLY,
};

export const NPC_CLASS_IDS = Object.keys(NPC_CLASSES) as NpcClassId[];
export const isNpcClassId = (x: unknown): x is NpcClassId => typeof x === 'string' && x in NPC_CLASSES;

/** Propellant in full tanks, tonnes. */
export const npcPropellant = (c: NpcClass) => fullPropellant(c.tank, c.dryTonnes);

/**
 * Propellant burned for `dv` m/s carrying `cargoTonnes`, starting with full
 * tanks: rocket equation on the whole ship. Tonnes. Caloric is 2% of it
 * (trade.ts CALORIC_FRACTION); a wet hoy burns water and no caloric.
 */
export function npcTripFuel(c: NpcClass, dv: number, cargoTonnes: number): number {
  const m0 = c.dryTonnes + Math.max(0, cargoTonnes) + npcPropellant(c);
  return m0 * -Math.expm1(-Math.max(0, dv) / c.tank.exhaustVelocity);
}

/** Does she burn caloric (a torch), or plain reaction mass? */
export const burnsCaloric = (c: NpcClass) => c.tank.exhaustVelocity >= 1e6;

/** Her mass for a collision, kg: dry, half her tanks and half her hold (what each NPC carries is not tracked). */
export const npcMassKg = (id: NpcClassId): number => {
  const c = NPC_CLASSES[id];
  return (c.dryTonnes + 0.5 * npcPropellant(c) + 0.5 * c.holdTonnes) * 1000;
};
