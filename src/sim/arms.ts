// Weapons and fighting gear as fitted items (docs/privateer.md stage P0; no
// fighting yet): what each is, what it weighs, costs, draws and heats, and
// which hardpoints each class has to take them. Fitted at yards like the
// mining gear and the rock grapple (sim/mining.ts, sim/grapple.ts): mass,
// price, power, fit and unfit, resale, saved with the ship. Their mass is
// carried like cargo (mining.ts fittedMass), so it lowers her acceleration
// and her delta-v on full tanks. Pure, DOM-free.
//
// Figures (docs 3.2 to 3.4):
//  - Spinal coilgun: 30 t, 10 kg slugs at 5 km/s (125 MJ each), one every
//    10 s, a magazine of 400 slugs (4 t): 34 t fitted. At 80% efficiency it
//    draws 15.6 MW while firing and leaves 31 MJ of heat per shot. The whole
//    ship aims it.
//  - Laser turret: a 3 m mirror behind a domed shutter, 10 MW in the beam at
//    a third efficiency: draws 30 MW, rejects 20 MW while firing. 12 t. Cuts
//    thin things out to 1,000 to 2,000 km, heats and blinds to 10,000 km.
//  - Point-defence turret: a small laser, 1 MW in the beam (3 MW drawn, 2 MW
//    of heat), for drones at 100 to 500 km. 2.5 t.
//  - Drone rack: one drone on hydrogen at 10 km/s (3 t wet, 1.8 t of
//    hydrogen: 9.2 km/s, 10 to 30 g) in an open cradle: 3.5 t with the rack.
//  - Boarding clamp: four lattice arms with magnetic and mechanical grips and
//    a telescoping, pressurised tube with a hull cutter; 20 t; 200 kW while
//    working.
//  - Heat sink: 40 t of water that soaks up heat by warming and boiling, about
//    2.6 MJ/kg: 104 GJ, about an hour of one laser with the radiators in.
// Prices are this stage's own (the docs give none): against mining gear at
// 8,000 cr and the grapple at 6,000, weapons are dear precision hardware.
//
// Hardpoints: the privateer has a spinal mount, two turret mounts, four
// point-defence mounts, six drone cradles, the clamp mount at the bow and an
// internal bay for the heat sink; the lugger a turret, a point-defence mount,
// the clamp and a bay; a Packet may take a turret and a clamp (the
// "letter-of-marque trader", docs 3.7). The Packet's nose takes the rock
// grapple or the boarding clamp, not both. A fitted item goes only into a
// hardpoint of its own kind.
import type { ClassId } from './shipclass';
import { stationProfile, type Account, type Economy } from './trade';

export type MountKind = 'spinal' | 'turret' | 'pd' | 'drone' | 'clamp' | 'bay';

export interface ArmItem {
  id: string;
  name: string;
  /** The kind of hardpoint it goes into. */
  mount: MountKind;
  /** Mass fitted, tonnes (carried like cargo: mining.ts fittedMass). */
  mass: number;
  /** Price fitted at a yard, credits, and the share a yard pays to take it off again. */
  price: number;
  resale: number;
  /** Electrical power drawn while working (firing, clamping), W. */
  power: number;
  /** Heat left by one shot, J (a gun that fires shots). */
  heatPerShot?: number;
  /** Heat rejected while working, W (a beam, a clamp). */
  heatRate?: number;
  /** Heat it can soak up, J (the heat sink). */
  sink?: number;
  /** The figures, for the yard's line. */
  figures: string;
  blurb: string;
}

export const ARMS: readonly ArmItem[] = [
  {
    id: 'coilgun', name: 'Spinal coilgun', mount: 'spinal', mass: 34, price: 60_000, resale: 0.5,
    power: 15.6e6, heatPerShot: 31e6,
    figures: '10 kg slugs at 5 km/s, one every 10 s, 400 in the magazine',
    blurb: 'A coil stack down her spine: 10 kg slugs at 5 km/s (125 MJ each), one every 10 s; 400 slugs aboard. The whole ship aims it. 34 t.',
  },
  {
    id: 'laser', name: 'Laser turret', mount: 'turret', mass: 12, price: 45_000, resale: 0.5,
    power: 30e6, heatRate: 20e6,
    figures: '3 m mirror, 10 MW in the beam; cuts to about 2,000 km',
    blurb: 'A 3 m mirror behind a domed shutter, 10 MW in the beam: cuts radiators and sensors out to 1,000-2,000 km, blinds to 10,000 km. 12 t.',
  },
  {
    id: 'pd', name: 'Point-defence turret', mount: 'pd', mass: 2.5, price: 12_000, resale: 0.5,
    power: 3e6, heatRate: 2e6,
    figures: '1 MW laser against drones at 100-500 km',
    blurb: 'A small laser turret, 1 MW in the beam: burns through a drone\'s hydrogen tank at 100 to 500 km. 2.5 t.',
  },
  {
    id: 'drone', name: 'Drone rack', mount: 'drone', mass: 3.5, price: 8_000, resale: 0.5,
    power: 5e3,
    figures: 'one 3 t drone on hydrogen, 9.2 km/s, 10-30 g',
    blurb: 'An open cradle with one drone: 3 t wet, 1.8 t of hydrogen heated to 10 km/s (no torch): 9.2 km/s, 10 to 30 g. 3.5 t.',
  },
  {
    id: 'clamp', name: 'Boarding clamp', mount: 'clamp', mass: 20, price: 15_000, resale: 0.5,
    power: 200e3, heatRate: 0.2e6,
    figures: 'four lattice arms, magnetic grips, a telescoping boarding tube',
    blurb: 'Four lattice arms with magnetic and mechanical grips round a docking collar, and a telescoping, pressurised tube with a hull cutter. 20 t.',
  },
  {
    id: 'heatsink', name: 'Heat sink', mount: 'bay', mass: 40, price: 4_000, resale: 0.5,
    power: 0, sink: 104e9,
    figures: '40 t of water: 104 GJ, an hour of one laser',
    blurb: '40 t of water in an insulated tank that soaks up heat by warming and boiling (2.6 MJ/kg): about an hour of one laser with the radiators in. 40 t.',
  },
];

const BY_ID = new Map(ARMS.map((a) => [a.id, a]));
export const armById = (id: string | null | undefined): ArmItem | null => (id ? BY_ID.get(id) ?? null : null);
/** The item that goes into a kind of hardpoint (one each). */
export const armForMount = (kind: MountKind): ArmItem => ARMS.find((a) => a.mount === kind)!;

export interface Hardpoint {
  /** Unique within her class: 'turret1', 'pd3'. */
  id: string;
  kind: MountKind;
}

const points = (kind: MountKind, n: number): Hardpoint[] => Array.from({ length: n }, (_, i) => ({ id: `${kind}${i + 1}`, kind }));

/** Each class's hardpoints (none: she takes no arms). */
export const HARDPOINTS: Partial<Record<ClassId, readonly Hardpoint[]>> = {
  privateer: [...points('spinal', 1), ...points('turret', 2), ...points('pd', 4), ...points('drone', 6), ...points('clamp', 1), ...points('bay', 1)],
  lugger: [...points('turret', 1), ...points('pd', 1), ...points('clamp', 1), ...points('bay', 1)],
  // The letter-of-marque trader: a turret on her back and a clamp at her nose.
  packet: [...points('turret', 1), ...points('clamp', 1)],
};

export const hardpointsOf = (cls: ClassId): readonly Hardpoint[] => HARDPOINTS[cls] ?? [];

/** What is fitted: hardpoint id to item id. */
export type Fitted = Record<string, string>;

/** The account's fitted arms (an empty set if none). */
export const armsOf = (a: { arms?: Fitted | null }): Fitted => a.arms ?? {};

/** Mass of the arms fitted, tonnes. */
export function armsMass(a: { arms?: Fitted | null }): number {
  let m = 0;
  for (const id of Object.values(armsOf(a))) m += armById(id)?.mass ?? 0;
  return m;
}

/** What she has fitted, slot by slot, and the totals: mass, power drawn with everything working, heat-sink capacity. */
export interface ArmsState {
  slots: { id: string; kind: MountKind; item: string | null; name: string | null }[];
  mass: number;
  power: number;
  sink: number;
  value: number;
}

export function armsState(cls: ClassId, fitted: Fitted): ArmsState {
  const slots = hardpointsOf(cls).map((h) => {
    const it = armById(fitted[h.id]);
    return { id: h.id, kind: h.kind, item: it?.id ?? null, name: it?.name ?? null };
  });
  let mass = 0, power = 0, sink = 0, value = 0;
  for (const s of slots) {
    const it = armById(s.item);
    if (!it) continue;
    mass += it.mass;
    power += it.power;
    sink += it.sink ?? 0;
    value += it.price;
  }
  return { slots, mass, power, sink, value };
}

/** Keep only what her class can carry: known items in her own hardpoints of their kind (a save, a switch of class). */
export function cleanArms(cls: ClassId, raw: unknown): Fitted {
  const out: Fitted = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const h of hardpointsOf(cls)) {
    const it = armById((raw as Record<string, unknown>)[h.id] as string);
    if (it && it.mount === h.kind) out[h.id] = it.id;
  }
  return out;
}

/** Yards that fit arms: the same yards as fit mining gear (developed stations; not carriers or surface fields). */
export function armsSoldAt(econ: Economy, stationId: string): boolean {
  const p = stationProfile(econ, stationId);
  if (!p || p.kind === 'carrier') return false;
  return p.kind === 'sol' ? p.dev >= 0.5 : p.dev >= 0.4;
}

export interface ArmDeal {
  ok: boolean;
  reason?: string;
  /** Credits paid (fit) or received (remove). */
  credits: number;
  balance: number;
  /** The hardpoint it went into or came out of. */
  slot?: string;
}

const crs = (n: number) => `${Math.round(n).toLocaleString('en-GB')} cr`;
const KIND_NAME: Record<MountKind, string> = { spinal: 'spinal mount', turret: 'turret mount', pd: 'point-defence mount', drone: 'drone cradle', clamp: 'clamp mount', bay: 'internal bay' };

/**
 * Why this item cannot go into her (into `slot`, or her first free hardpoint
 * of its kind), or null; and the slot it would go into.
 */
export function fitRefusal(cls: ClassId, a: Account, itemId: string, slot?: string): { reason: string | null; slot?: string } {
  const it = armById(itemId);
  if (!it) return { reason: `No such fitting: ${itemId} (${ARMS.map((x) => x.id).join(', ')})` };
  const pts = hardpointsOf(cls);
  if (!pts.length) return { reason: 'This hull has no hardpoints: arms go on a privateer, a lugger, or a Packet (a turret and a clamp)' };
  const fitted = armsOf(a);
  let h: Hardpoint | undefined;
  if (slot !== undefined) {
    h = pts.find((p) => p.id === slot);
    if (!h) return { reason: `She has no hardpoint ${slot} (${pts.map((p) => p.id).join(', ')})` };
    if (h.kind !== it.mount) return { reason: `${slot} is a ${KIND_NAME[h.kind]}: a ${it.name.toLowerCase()} goes in a ${KIND_NAME[it.mount]}` };
    if (fitted[slot]) return { reason: `${slot} already holds a ${armById(fitted[slot])?.name.toLowerCase() ?? 'fitting'}` };
  } else {
    const kind = pts.filter((p) => p.kind === it.mount);
    if (!kind.length) return { reason: `She has no ${KIND_NAME[it.mount]} for a ${it.name.toLowerCase()}` };
    h = kind.find((p) => !fitted[p.id]);
    if (!h) return { reason: `Every ${KIND_NAME[it.mount]} is full (${kind.length})` };
  }
  if (it.mount === 'clamp' && a.grapple) return { reason: 'The nose takes the rock grapple or the boarding clamp, not both: take the grapple off first' };
  return { reason: null, slot: h.id };
}

/** Fit an item at a yard (commit false: just quote), into `slot` or her first free hardpoint of its kind. */
export function fitArm(econ: Economy, stationId: string, cls: ClassId, itemId: string, slot?: string, commit = true): ArmDeal {
  const a = econ.account;
  const no = (reason: string): ArmDeal => ({ ok: false, reason, credits: 0, balance: a.credits });
  if (!armsSoldAt(econ, stationId)) return no('No yard here fits arms');
  const r = fitRefusal(cls, a, itemId, slot);
  if (r.reason) return no(r.reason);
  const it = armById(itemId)!;
  if (it.price > a.credits) return no(`A ${it.name.toLowerCase()} costs ${crs(it.price)}; you have ${crs(a.credits)}`);
  if (commit) {
    a.credits -= it.price;
    a.arms = { ...armsOf(a), [r.slot!]: it.id };
  }
  return { ok: true, credits: it.price, balance: a.credits - (commit ? 0 : it.price), slot: r.slot };
}

/** Take the item in `slot` off at a yard, which pays its resale share (commit false: just quote). */
export function removeArm(econ: Economy, stationId: string, slot: string, commit = true): ArmDeal {
  const a = econ.account, it = armById(armsOf(a)[slot]);
  if (!it) return { ok: false, reason: `Nothing fitted in ${slot}`, credits: 0, balance: a.credits };
  if (!armsSoldAt(econ, stationId)) return { ok: false, reason: 'No yard here takes arms off', credits: 0, balance: a.credits };
  const pay = Math.round(it.price * it.resale);
  if (commit) {
    a.credits += pay;
    const next = { ...armsOf(a) };
    delete next[slot];
    a.arms = next;
  }
  return { ok: true, credits: pay, balance: a.credits + (commit ? 0 : pay), slot };
}

/** What a yard pays for everything fitted, credits (selling the ship with her arms aboard). */
export const armsResale = (fitted: Fitted): number =>
  Object.values(fitted).reduce((s, id) => { const it = armById(id); return s + (it ? Math.round(it.price * it.resale) : 0); }, 0);

/** The last fitted hardpoint of a kind, for "take one off". */
export function lastOfKind(cls: ClassId, fitted: Fitted, kind: MountKind): string | null {
  const pts = hardpointsOf(cls).filter((p) => p.kind === kind && fitted[p.id]);
  return pts.length ? pts[pts.length - 1].id : null;
}

/** Her hardpoints' kinds, in order, each once. */
export const mountKindsOf = (cls: ClassId): MountKind[] => [...new Set(hardpointsOf(cls).map((h) => h.kind))];

export const mountName = (k: MountKind): string => KIND_NAME[k];
