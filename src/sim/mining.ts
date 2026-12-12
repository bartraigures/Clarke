// Mining from the Packet: rock types, site grades, the mining gear, how fast
// it digs, where the ore goes, and what a whole mining trip earns. Pure and
// deterministic: no DOM, no clocks; every function takes the home clock t.
//
// The ship must be landed to mine (main.ts checks ship.landed). Everything is
// keyed on the body (its BodyDef), never on its kind, so the lumpy asteroids
// mine the same way once they can be landed on (stage 1b, docs/mining.md).
//
// ------------------------------------------------------------------ the physics
//
// The gear is an excavator boom with a cutting head, a jaw crusher, a screen
// and a conveyor up to the hold hatch, run off the ship's electrical plant.
// Its rate comes from power and the energy each kilogram of ore takes:
//
//   e_ore = e_dig / grade + e_crush + g h         (J per kg of ore loaded)
//   rate  = eta P / e_ore                          (kg/s)
//
//   P      electrical power drawn, 300 kW (a 45 t terrestrial excavator has a
//          250-300 kW engine; this set is about that size and mass)
//   eta    overall efficiency from the bus to work done on the rock, 0.35
//          (motors and hydraulics ~0.75, the rest digging-cycle losses, swing,
//          idling and haul-back)
//   e_dig  energy to break out and scoop a kilogram of ground:
//            C  3 kJ/kg    loose, friable carbon-rich regolith (bucket digging
//                          of loose soil on Earth is 1-3 kJ/kg)
//            S  12 kJ/kg   compacted regolith and breccia, ripped first
//            V  15 kJ/kg   basaltic regolith, harder still
//            M  300 kJ/kg  native nickel-iron cannot be dug, only cut or
//                          milled: machining steel takes 2-4 J/mm3, which at
//                          7,800 kg/m3 is 260-510 kJ/kg of metal removed
//   grade  fraction of the dug ground worth loading (the site's richness,
//          0.3-1.0); the screen rejects the rest after digging, so the digging
//          energy is spent on the waste too
//   e_crush energy to crush the ore to conveyor size (under ~50 mm):
//            C  4 kJ/kg    soft, crumbles (Bond work index ~5 kWh/t, coarse)
//            S  35 kJ/kg   Bond work index ~15 kWh/t for silicate rock
//            V  40 kJ/kg   basalt
//            M  0          milled chips go straight on the belt
//   g h    lifting it up the conveyor, h = 40 m (the Packet stands 112 m tall
//          on her tail; the hold hatch is about 40 m up): 64 J/kg on the Moon,
//          negligible but counted
//
// At grade 1 that is about 54 t/h of carbon-rich ore, 8 t/h of stony and
// 1.3 t/h of metal. Mass is conserved: each tonne dug goes into the ore store
// (today the hold: a cargo lot) and so into the ship's mass through
// loading.ts applyCargo; the gear's own 45 t is carried the same way
// (shipLoad). The rate is constant while she stands at one site with the same
// gear, so the ore dug by time t is exact in closed form (mineTo): a frame of
// time warp gives the same tonnes as many small frames, and the hold fills at
// the rate the power allows, never at once.
import { armsMass } from './arms';
import type { BodyDef } from './sol';
import { COMPOSITION } from './tug';
import { grappleMass } from './grapple';
import {
  PACKET_HOLD_TONNES, caloricCost, cargoMass, createEconomy, fullPropellant, goodById, quoteSell, refineryOres, stationProfile, tripFuel,
  PACKET_TANK, CALORIC_FRACTION, type Account, type Economy, type GoodId,
} from './trade';

const HOUR = 3600;
const DAY = 86400;
const G0 = 9.80665;

// ------------------------------------------------------------------ rock

/**
 * C carbon-rich, S stony, M metal, V basaltic (Vesta's kind, mined as stony
 * ore), I water ice (Saturn's ring pieces: nearly pure ice with a little dust;
 * it is the Water & Volatiles good as it comes, no ore to refine).
 */
export type RockType = 'C' | 'S' | 'M' | 'V' | 'I';

export const ROCK_NAME: Record<RockType, string> = { C: 'carbon-rich (C)', S: 'stony (S)', M: 'metal (M)', V: 'basaltic (V)', I: 'water ice (I)' };

/** The ore each rock gives (ice is sold as water and volatiles as it is). */
export const ORE_OF: Record<RockType, GoodId> = { C: 'carbonore', S: 'stonyore', V: 'stonyore', M: 'metalore', I: 'water' };

/** Energies in the rate model above, J/kg (porous ring ice: loose, weak, nothing to crush). */
export const DIG_ENERGY: Record<RockType, number> = { C: 3e3, S: 12e3, V: 15e3, M: 300e3, I: 1e3 };
export const CRUSH_ENERGY: Record<RockType, number> = { C: 4e3, S: 35e3, V: 40e3, M: 0, I: 0 };
/** Height the conveyor lifts the ore into the hold, m. */
export const LIFT_HEIGHT = 40;

/**
 * What the ore is made of, as fractions (volatiles, silicates, iron-nickel,
 * platinum group), from tug.ts COMPOSITION; V as S.
 */
export function compositionOf(rock: RockType): { volatiles: number; silicates: number; ironNickel: number; platinumGroup: number } {
  if (rock === 'I') return { volatiles: 0.97, silicates: 0.03, ironNickel: 0, platinumGroup: 0 }; // ring ice: a few per cent dust (Cuzzi et al. 2009)
  const [volatiles, silicates, ironNickel, platinumGroup] = COMPOSITION[rock === 'V' ? 'S' : rock];
  return { volatiles, silicates, ironNickel, platinumGroup };
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function hash(...parts: number[]): number {
  let h = 2166136261;
  for (const p of parts) {
    h = Math.imul(h ^ (p | 0), 16777619);
    h ^= h >>> 15;
    h = Math.imul(h, 2246822507);
    h ^= h >>> 13;
  }
  return h >>> 0;
}
const unit = (...parts: number[]) => hash(...parts) / 4294967296;

const GIANTS = new Set(['jupiter', 'saturn', 'uranus', 'neptune']);
const ICY_PARENTS = new Set(['jupiter', 'saturn', 'uranus', 'neptune', 'pluto']);

/**
 * A body's rock: its own `rock` if it has one (the named minor bodies and a
 * few Sol worlds); else the outer moons and small bodies are carbon-rich ice
 * and dark organics, the inner worlds stony; a generated world by its kind,
 * seeded on its id: frozen or cold ones nine times in ten carbon-rich (water
 * in the rock), the rest stony. Null where there is no rock to dig (stars,
 * stations, giant planets).
 */
export function rockOf(def: BodyDef): RockType | null {
  if (def.rock) return def.rock;
  if (def.kind === 'star' || def.kind === 'station' || def.kind === 'ship' || def.kind === 'visitor') return null;
  // Comets: ice, dust and organics, mined in their own way (docs/comets.md, stage C4); none yet.
  if (def.kind === 'comet') return null;
  if (GIANTS.has(def.id)) return null;
  const s = def.surface?.kind;
  if (s !== undefined) {
    if (/gas giant|ice giant|sub-Neptune/.test(s)) return null;
    const icy = /frozen|cold/.test(s);
    return icy ? (unit(hashStr(def.id), 1) < 0.9 ? 'C' : 'S') : 'S';
  }
  if (def.kind === 'moon') return ICY_PARENTS.has(def.parent ?? '') ? 'C' : 'S';
  if (def.kind === 'dwarf' || def.kind === 'asteroid') return 'C';
  return 'S';
}

// ------------------------------------------------------------------ sites

/** Side of a prospecting cell, m: the grade is the same within one and independent between them. */
export const CELL = 2000;

/**
 * The grade (richness) of the ground at (lat, lon) degrees on a body of
 * radius R: the share of what is dug that is worth loading, 0.3 to 1.0, mean
 * about 0.6. Seeded on the body id and a 2 km cell, so moving a few km
 * changes it and prospecting pays.
 */
export function gradeAt(bodyId: string, lat: number, lon: number, R: number): number {
  const { ix, iy } = cellOf(lat, lon, R);
  const u = unit(hashStr(bodyId), ix, iy, 77);
  return 0.3 + 0.7 * u * u;
}

function cellOf(lat: number, lon: number, R: number): { ix: number; iy: number } {
  const D = Math.PI / 180;
  const north = R * lat * D;
  const east = R * Math.cos(lat * D) * (((lon % 360) + 540) % 360 - 180) * D;
  return { ix: Math.floor(east / CELL), iy: Math.floor(north / CELL) };
}

// ------------------------------------------------------------------ the gear

export interface MiningGear {
  id: string;
  name: string;
  /** Price fitted at a yard, credits. */
  price: number;
  /** Share of the price a yard pays to take it off again. */
  resale: number;
  /** Mass, tonnes: carried like cargo (shipLoad). */
  mass: number;
  /** Electrical power drawn while digging, W. */
  power: number;
  /** Share of that power that does work on the rock. */
  efficiency: number;
  blurb: string;
}

export const MINING_GEAR: MiningGear = {
  id: 'excavator',
  name: 'Excavator set',
  price: 8000,
  resale: 0.5,
  mass: 45,
  power: 300e3,
  efficiency: 0.35,
  blurb: 'Boom excavator with a cutting head, jaw crusher, screen and conveyor to the hold: 45 t, 300 kW.',
};

const GEARS = new Map([[MINING_GEAR.id, MINING_GEAR]]);
export const gearById = (id: string | null | undefined): MiningGear | null => (id ? GEARS.get(id) ?? null : null);

/** Mass of what is fitted, tonnes: the mining gear, the rock grapple (src/sim/grapple.ts) and any arms (src/sim/arms.ts). */
export const fittedMass = (account: Account): number => (gearById(account.gear)?.mass ?? 0) + grappleMass(account) + armsMass(account);

/**
 * Everything the ship carries beyond her dry mass, tonnes: the hold's cargo
 * and the fitted gear. Pass this to loading.ts applyCargo / setLoaded. (When
 * external ore containers come, their own mass and their contents add here.)
 */
export const shipLoad = (account: Account): number => cargoMass(account) + fittedMass(account);

/** Yards that fit mining gear: developed stations (not carriers, not surface fields). */
export function gearSoldAt(econ: Economy, stationId: string): boolean {
  const p = stationProfile(econ, stationId);
  if (!p || p.kind === 'carrier') return false;
  return p.kind === 'sol' ? p.dev >= 0.5 : p.dev >= 0.4;
}

export interface GearDeal {
  ok: boolean;
  reason?: string;
  /** Credits paid (fit) or received (remove). */
  credits: number;
  balance: number;
}

/** Fit the gear at a yard (commit false: just quote). */
export function fitGear(econ: Economy, stationId: string, commit = true, gear = MINING_GEAR): GearDeal {
  const a = econ.account;
  const no = (reason: string): GearDeal => ({ ok: false, reason, credits: 0, balance: a.credits });
  if (!gearSoldAt(econ, stationId)) return no('No yard here fits mining gear');
  if (a.gear) return no(`${gearById(a.gear)?.name ?? 'Gear'} is already fitted`);
  if (gear.price > a.credits) return no(`${gear.name} costs ${gear.price.toLocaleString('en-GB')} cr; you have ${Math.round(a.credits).toLocaleString('en-GB')} cr`);
  if (commit) {
    a.credits -= gear.price;
    a.gear = gear.id;
  }
  return { ok: true, credits: gear.price, balance: a.credits - (commit ? 0 : gear.price) };
}

/** Take the gear off at a yard, which pays its resale share (commit false: just quote). */
export function removeGear(econ: Economy, stationId: string, commit = true): GearDeal {
  const a = econ.account, g = gearById(a.gear);
  if (!g) return { ok: false, reason: 'No mining gear fitted', credits: 0, balance: a.credits };
  if (!gearSoldAt(econ, stationId)) return { ok: false, reason: 'No yard here takes mining gear', credits: 0, balance: a.credits };
  const pay = Math.round(g.price * g.resale);
  if (commit) {
    a.credits += pay;
    a.gear = null;
  }
  return { ok: true, credits: pay, balance: a.credits + (commit ? 0 : pay) };
}

// ------------------------------------------------------------------ a site's figures

export interface MiningSite {
  body: string;
  rock: RockType;
  ore: GoodId;
  grade: number;
  /** Energy per kg of ore loaded, J. */
  energy: number;
  /** Ore loaded, tonnes per hour. */
  rate: number;
  /** Identifies the run: body, cell and gear. A change starts a new run. */
  key: string;
}

/** Surface gravity of a body, m/s^2. */
const gravity = (def: BodyDef) => def.mu / (def.radius * def.radius);

/** The rate model for a rock at a grade (and surface gravity), tonnes per hour. */
export function digRate(rock: RockType, grade: number, gear: MiningGear = MINING_GEAR, g = 1.62): { energy: number; rate: number } {
  const energy = DIG_ENERGY[rock] / grade + CRUSH_ENERGY[rock] + g * LIFT_HEIGHT;
  return { energy, rate: ((gear.efficiency * gear.power) / energy) * HOUR / 1000 };
}

/** What the gear would dig standing at (lat, lon) on this body; null if there is nothing to dig. */
export function siteAt(def: BodyDef, lat: number, lon: number, gear: MiningGear = MINING_GEAR): MiningSite | null {
  const rock = rockOf(def);
  if (!rock) return null;
  const grade = gradeAt(def.id, lat, lon, def.radius);
  const { energy, rate } = digRate(rock, grade, gear, gravity(def));
  const { ix, iy } = cellOf(lat, lon, def.radius);
  return { body: def.id, rock, ore: ORE_OF[rock], grade, energy, rate, key: `${def.id}|${ix}|${iy}|${gear.id}` };
}

/**
 * Ore dug in `seconds` at a site with `room` tonnes free: tonnes, the time it
 * took, and whether the store filled.
 */
export function yieldOver(site: MiningSite, seconds: number, room: number): { good: GoodId; tonnes: number; seconds: number; full: boolean } {
  const could = (site.rate * Math.max(0, seconds)) / HOUR;
  const tonnes = Math.min(could, Math.max(0, room));
  return { good: site.ore, tonnes, seconds: (tonnes / site.rate) * HOUR, full: could >= room };
}

// ------------------------------------------------------------------ where ore goes

/**
 * Somewhere ore can go: today the hold, later an external ore container
 * clamped to the hull (its own capacity and mass; shipLoad adds them). Stores
 * take whole tonnes (the market counts whole units).
 */
export interface OreStore {
  readonly name: string;
  /** Whole tonnes it can still take. */
  room(): number;
  /** Put whole tonnes of ore in. */
  put(good: GoodId, tonnes: number): void;
}

/** The hold as an ore store: ore goes in as a cargo lot that cost nothing. */
export function holdStore(econ: () => Economy): OreStore {
  return {
    name: 'hold',
    room: () => {
      const a = econ().account;
      return Math.max(0, Math.floor(a.holdCapacity - cargoMass(a) + 1e-9));
    },
    put: (good, tonnes) => {
      if (!(tonnes > 0)) return;
      const a = econ().account;
      const units = tonnes / (goodById(good)?.unitMass ?? 1);
      const lot = a.hold.find((l) => l.good === good);
      if (lot) lot.units += units;
      else a.hold.push({ good, units, paid: 0 });
    },
  };
}

// ------------------------------------------------------------------ a mining run

/** The digging, as the game keeps (and saves) it. */
export interface MiningState {
  on: boolean;
  /** Home time the present run began (constant rate since). */
  since: number;
  /** Whole tonnes put away in this run. */
  done: number;
  /** MiningSite.key of the run. */
  key: string | null;
}

export const newMining = (): MiningState => ({ on: false, since: 0, done: 0, key: null });

/** Start (or restart) digging at a site at time t. */
export function startMining(st: MiningState, site: MiningSite, t: number): void {
  st.on = true;
  st.since = t;
  st.done = 0;
  st.key = site.key;
}

export function stopMining(st: MiningState): void {
  st.on = false;
}

/**
 * Bring the digging forward to time t: the whole tonnes due since the run
 * began (exact, however t advances), into the stores in turn. Stops itself
 * when they are full. Returns tonnes put away now, and whether they filled.
 * If the site changed (another cell, other gear) the run starts afresh at t.
 */
export function mineTo(st: MiningState, site: MiningSite, t: number, stores: readonly OreStore[]): { added: number; full: boolean } {
  if (!st.on) return { added: 0, full: false };
  if (st.key !== site.key) startMining(st, site, t);
  const due = Math.floor((site.rate * Math.max(0, t - st.since)) / HOUR + 1e-9);
  let want = due - st.done, added = 0;
  for (const s of stores) {
    if (want <= 0) break;
    const n = Math.min(want, s.room());
    if (n > 0) {
      s.put(site.ore, n);
      added += n;
      want -= n;
    }
  }
  st.done += added;
  const full = stores.every((s) => s.room() <= 0);
  if (full) st.on = false;
  return { added, full };
}

/** Hours until the stores are full at this site, from a run in progress. */
export function hoursToFull(site: MiningSite, room: number): number {
  return room <= 0 ? 0 : room / site.rate;
}

export function snapshotMining(st: MiningState): MiningState {
  return { ...st };
}

/** Take back a saved run (anything odd: not digging). */
export function restoreMining(d: unknown): MiningState {
  const x = d as Partial<MiningState> | null;
  if (!x || typeof x !== 'object') return newMining();
  const ok = typeof x.on === 'boolean' && Number.isFinite(x.since) && Number.isFinite(x.done) && (x.key === null || typeof x.key === 'string');
  return ok ? { on: x.on!, since: x.since!, done: x.done!, key: x.key! } : newMining();
}

// ------------------------------------------------------------------ selling

/** What `tonnes` of an ore would fetch at a station now (0 where it is not bought). */
export function oreValue(econ: Economy, stationId: string, good: GoodId, tonnes: number, t: number): number {
  if (!(tonnes >= 1) || !refineryOres(econ, stationId).includes(good)) return 0;
  // Priced on a copy of the account holding exactly this ore, the station's market as it stands.
  const probe: Economy = { ...econ, account: { credits: 0, holdCapacity: tonnes, hold: [{ good, units: Math.floor(tonnes), paid: 0 }], gear: null } };
  const q = quoteSell(probe, stationId, good, Math.floor(tonnes), t);
  return q.ok ? q.credits : 0;
}

/** Of the stations given, the refinery paying most for this ore now. */
export function bestRefinery(econ: Economy, stationIds: readonly string[], good: GoodId, tonnes: number, t: number): { id: string; name: string; value: number } | null {
  let best: { id: string; name: string; value: number } | null = null;
  for (const id of stationIds) {
    const v = oreValue(econ, id, good, Math.max(1, tonnes), t);
    if (v > 0 && (!best || v > best.value)) best = { id, name: stationProfile(econ, id)!.name, value: v };
  }
  return best;
}

// ------------------------------------------------------------------ a whole trip

export interface CycleSpec {
  rock: RockType;
  grade: number;
  /** Surface gravity where she digs, m/s^2. */
  g: number;
  /** The refinery that buys the ore, where fuel is bought too. */
  refinery: string;
  /** Distance between the refinery and the rock, m (0: same world, only the local hops). */
  distance: number;
  /** Descent, ascent and docking at each end: time (s) and delta-v (m/s) for the round trip. */
  localTime: number;
  localDv: number;
  /** Tonnes of ore carried a trip: the hold today, thousands with ore containers later. */
  tonnes?: number;
  /** Extra mass carried both ways besides gear (empty containers, say), tonnes. */
  tare?: number;
  gear?: MiningGear;
  /** The ship's top acceleration, m/s^2 (the Packet: 1 g). */
  accel?: number;
  t: number;
}

export interface CycleEstimate {
  /** Transfer acceleration chosen (0 for a local trip), m/s^2. */
  accel: number;
  digDays: number;
  travelDays: number;
  days: number;
  revenue: number;
  fuel: number;
  profit: number;
  perDay: number;
}

/**
 * The best a careful miner does on one trip: leave the refinery with full
 * tanks, fly out, land, dig `tonnes`, climb back, sell, and buy back the fuel.
 * The interplanetary legs are flown flip-and-burn at a steady acceleration,
 * chosen (from 0.5% of g to the ship's top) for the most profit per day:
 * gentle burns are cheap and slow, hard ones fast and dear. Legs:
 * dv = 2 sqrt(d a), time = 2 sqrt(d / a); out with the gear (and tare), back
 * laden, propellant by the rocket equation on the whole ship (trade.ts
 * tripFuel), caloric at the refinery's price. The ore sells into the
 * refinery's market as it stands at equilibrium (its price falls under the
 * load as for any good).
 */
export function miningCycle(spec: CycleSpec): CycleEstimate {
  const gear = spec.gear ?? MINING_GEAR, tonnes = spec.tonnes ?? PACKET_HOLD_TONNES, tare = spec.tare ?? 0;
  const top = spec.accel ?? G0;
  const { rate } = digRate(spec.rock, spec.grade, gear, spec.g);
  const digDays = tonnes / rate / 24;
  const econ = createEconomy({ credits: 1e12, holdCapacity: tonnes, hold: [{ good: ORE_OF[spec.rock], units: tonnes, paid: 0 }] });
  const full = fullPropellant(PACKET_TANK);
  const out = gear.mass + tare, back = out + tonnes;
  const tries = spec.distance > 0 ? Array.from({ length: 60 }, (_, k) => top * Math.pow(0.005, k / 59)) : [0];
  let best: CycleEstimate | null = null;
  for (const a of tries) {
    const legDv = a > 0 ? 2 * Math.sqrt(spec.distance * a) : 0, legTime = a > 0 ? 2 * Math.sqrt(spec.distance / a) : 0;
    // Out: the outbound leg and half the local hops (descent); back: the ascent and the return leg.
    const p1 = tripFuel(legDv + spec.localDv / 2, out).propellantTonnes;
    const fill = 1 - p1 / full;
    if (fill <= 0) continue;
    const p2 = tripFuel(legDv + spec.localDv / 2, back, PACKET_TANK, fill).propellantTonnes;
    if (p1 + p2 >= full) continue;
    const travelDays = (2 * legTime + spec.localTime) / DAY;
    const days = digDays + travelDays;
    const tSell = spec.t + days * DAY;
    const sold = quoteSell(econ, spec.refinery, ORE_OF[spec.rock], tonnes, tSell);
    const revenue = sold.ok ? sold.credits : 0;
    const fuel = caloricCost(econ, spec.refinery, tSell, (p1 + p2) * CALORIC_FRACTION);
    const profit = revenue - fuel;
    const e: CycleEstimate = { accel: a, digDays, travelDays, days, revenue, fuel, profit, perDay: profit / days };
    if (!best || e.perDay > best.perDay) best = e;
  }
  return best ?? { accel: 0, digDays, travelDays: Infinity, days: Infinity, revenue: 0, fuel: 0, profit: 0, perDay: 0 };
}
