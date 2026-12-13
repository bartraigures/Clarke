// Captured rocks: what a rock brought in whole is worth, the rule for handing
// one over at a station, mining one away in place, and the record (for the
// save) of rocks that have left the world or lost mass. Pure and DOM-free.
//
// General on purpose: a "captured rock" is any small body a ship can clamp,
// push and bring in, known here only by its id, name, rock type, mass and
// grade (a Haul). The boulder fields (boulderfield.ts) are the first source;
// ring pieces (ringfield.ts, later) are meant to be another: they need only
// say how to make a Haul of one of theirs and how to take one out of the
// world (main.ts registers each source with a Captures).
//
// ------------------------------------------------------------------ the price
//
// A station pays for a rock delivered whole in two parts:
//
//   mass      HAUL_PRICE.massPerT for every tonne, whatever it is made of:
//             raw mass already in orbit, for radiation shielding (a habitat
//             wants a few tonnes of it per square metre of hull), ballast and
//             feedstock, that nobody had to lift out of a gravity well. Paid
//             by any yard (a developed station: grapple.ts grappleSoldAt) or
//             refinery.
//   ore       grade x tonnes x the ore's base price (trade.ts): the ore the
//             refinery will get out of it, the same ore and the same grade a
//             Packet's excavator would load from it (mining.ts). Paid only by
//             a refinery that buys that ore (Mars Roads: stony and metal;
//             Port Tranquil: stony and carbon-rich; frontier refineries by
//             world). Ice (ring pieces) counts as water, and its mass part is
//             HAUL_PRICE.icePerT (bulk water), not massPerT.
//
// Base prices, not the market's price of the day: a whole rock goes to the
// works, not onto the market floor, so it neither moves the price nor
// depends on it. A station that is neither a yard nor a refinery (a surface
// field, a carrier) takes none.
//
// Figures (HAUL_PRICE.massPerT = 500 cr/t; grade 0.3-1.0, mean 0.53):
//   1,000 t stony (Eros, Ida, Gaspra, Apophis) at grade 0.6:
//             500,000 at High Dock (mass only), 508,100 at Mars Roads
//   1,000 t carbon-rich (Bennu) at 0.6: 500,000 / 545,000 at Port Tranquil
//   1,000 t metal (Psyche) at 0.6: 500,000 / 632,000 at Mars Roads
// The balance (capture.test.ts, haulRun: the hoy from full tanks, legs
// flown burn-coast-burn at the best cruising speeds, a day at each end,
// straight-line distances, velocity to match at each end as given):
//   Eros to Mars Roads, 0.5 AU, 3 km/s to match: 1,000 t in 176 days,
//             2,900 cr a day; 3,000 t in 424 days, 3,600 a day
//   Eros to High Dock, 0.5 AU, 6 km/s: 1,000 t in 212 days, 2,350 a day
//   Bennu to Port Tranquil, 0.3 AU, 4 km/s: 1,000 t in 110 days, 4,900 a
//             day; 3,000 t in 303 days, 5,400 a day
//   Psyche to Mars Roads, 1.5 AU, 6 km/s: 1,000 t in 632 days, 1,000 a day
//   10,000 t: beyond one hoy's tanks on any of these.
// Trading earns ~2,300 cr a day on a 25,000 cr purse and ~6,800 on 100,000;
// Packet mining 2,300-2,650. So a near run pays about twice a beginner's
// trading and less than a rich trader's, after the price of a hoy (180,000
// cr) and months of patient flying: well, but not absurdly. Far rocks (Psyche)
// pay for their metal only if the run is short.
//
// ------------------------------------------------------------------ delivery
//
// The rock must be within DELIVER.range of the station's centre and within
// DELIVER.speed of its velocity: brought alongside and nearly stopped, as a
// ship is before her docking approach. A station's tugs take it from there.

import { siteAt, type MiningGear, type MiningSite, type OreStore, type RockType } from './mining';
import { grappleSoldAt } from './grapple';
import { GOODS, goodById, refineryOres, stationProfile, caloricCost, caloricFraction, type Economy, type GoodId } from './trade';
import type { BodyDef } from './sol';

/** A captured rock's make-up: the boulder fields' types, and ice for ring pieces. */
export type HaulRock = RockType | 'I';

/** What is being sold: any capturable rock, from any source. */
export interface Haul {
  id: string;
  name: string;
  rock: HaulRock;
  /** Mass now, kg. */
  kg: number;
  /** Share of it that is ore, 0.3-1 (mining.ts gradeAt). */
  grade: number;
}

/** The good a rock's ore counts as. */
export const HAUL_ORE: Record<HaulRock, GoodId> = { C: 'carbonore', S: 'stonyore', V: 'stonyore', M: 'metalore', I: 'water' };
export const HAUL_ROCK_NAME: Record<HaulRock, string> = { C: 'carbon-rich', S: 'stony', V: 'basaltic', M: 'metal', I: 'ice' };

/** The price of a rock delivered whole (see the header). Ice (ring pieces, rock 'I') is bulk water at the
 *  works, not building mass: 60 cr/t, so that a whaler's 30,000 t (docs/harvester.md) pays ~1.8 M cr, not 15 M. */
export const HAUL_PRICE = { massPerT: 500, icePerT: 60 };

/** How close and how still a rock must be to be handed over at a station. */
export const DELIVER = { range: 5000, speed: 5 };

export interface HaulQuote {
  ok: boolean;
  reason?: string;
  credits: number;
  /** The two parts, credits. */
  mass: number;
  ore: number;
  tonnes: number;
}

/** Will this station take whole rocks at all (a yard or a refinery), and does its refinery take this one's ore? */
export function haulBuyer(econ: Economy, stationId: string, rock: HaulRock): { takes: boolean; ore: boolean } {
  const p = stationProfile(econ, stationId);
  if (!p || p.kind === 'carrier') return { takes: false, ore: false };
  const ores = refineryOres(econ, stationId);
  const good = HAUL_ORE[rock];
  const ore = good === 'water' ? !!p.goods[GOODS.findIndex((g) => g.id === 'water')]?.traded : ores.includes(good);
  return { takes: grappleSoldAt(econ, stationId) || ores.length > 0, ore };
}

/** What this station pays for this rock whole. */
export function haulValue(econ: Economy, stationId: string, h: Haul): HaulQuote {
  const tonnes = Math.max(0, h.kg / 1000);
  const name = stationProfile(econ, stationId)?.name ?? stationId;
  const b = haulBuyer(econ, stationId, h.rock);
  if (!b.takes) return { ok: false, reason: `${name} has no yard or refinery to take rock`, credits: 0, mass: 0, ore: 0, tonnes };
  const mass = (h.rock === 'I' ? HAUL_PRICE.icePerT : HAUL_PRICE.massPerT) * tonnes;
  const ore = b.ore ? h.grade * tonnes * (goodById(HAUL_ORE[h.rock])?.base ?? 0) : 0;
  return { ok: true, credits: Math.round(mass + ore), mass, ore, tonnes };
}

/** Of these stations, those that take the rock, best payer first. */
export function haulBuyers(econ: Economy, stationIds: readonly string[], h: Haul): { id: string; name: string; credits: number; ore: boolean }[] {
  return stationIds
    .map((id) => ({ id, q: haulValue(econ, id, h) }))
    .filter((x) => x.q.ok)
    .map((x) => ({ id: x.id, name: stationProfile(econ, x.id)!.name, credits: x.q.credits, ore: x.q.ore > 0 }))
    .sort((a, b) => b.credits - a.credits);
}

/** Why a rock this far (m) from a station and moving this fast (m/s) against it cannot be handed over; null if it can. */
export function deliveryRefusal(gap: number, speed: number, stationName: string): string | null {
  if (!(gap <= DELIVER.range)) return `Too far: ${(gap / 1000).toFixed(gap < 1e5 ? 1 : 0)} km from ${stationName}; bring her within ${DELIVER.range / 1000} km`;
  if (!(speed <= DELIVER.speed)) return `Too fast: ${speed.toFixed(1)} m/s against ${stationName}; bring her to under ${DELIVER.speed} m/s`;
  return null;
}

/**
 * The most a station takes whole, kg (100,000 t: the boulder fields' biggest,
 * 32,000 t, with room to spare). A rock bigger than that is a mine, not cargo.
 */
export const WHOLE_MAX_KG = 1e8;

/**
 * Why a body she is clamped to cannot be sold whole, when it is no capture
 * source's rock (sim/grapple.ts clampRefusal lets her clamp to any small
 * lumpy body: a named asteroid such as Bennu, a small moon). She is clamped
 * all the same: pushing, the pair autopilot and digging work as on any rock;
 * only the sale at a station is refused, and this says why.
 */
export function wholeSaleRefusal(name: string, kg: number): string {
  const t = (x: number) => `${Math.round(x / 1000).toLocaleString('en-GB')} t`;
  if (kg > WHOLE_MAX_KG) return `${name} is ${t(kg)}: far too big to sell whole (stations take up to ${t(WHOLE_MAX_KG)}). Dig it for ore, or clamp a boulder from a field`;
  return `${name} is not a rock a station buys whole: dig it for ore instead`;
}

// ------------------------------------------------------------------ mining a rock away

/**
 * The digging on a small rock: one grade for the whole rock (its 2 km cell
 * round lat 0, lon 0, as gradeAt has it), so the ore dug and the rock's
 * price agree. Null where there is nothing to dig.
 */
export function rockSite(def: BodyDef, gear?: MiningGear): MiningSite | null {
  return siteAt(def, 0, 0, gear);
}

/** The grade of a whole small rock (rockSite's). */
export function rockGrade(def: BodyDef): number {
  return rockSite(def)?.grade ?? 0.5;
}

/** Whole tonnes of ore still in a rock of `kg` at `grade`. */
export const oreLeftT = (kg: number, grade: number): number => Math.floor((Math.max(0, kg) * grade) / 1000 + 1e-9);

/** The rock's mass dug away to load `tonnes` of ore: the ore and the waste the screen threw off with it, kg. */
export const dugKg = (tonnes: number, grade: number): number => (tonnes * 1000) / grade;

/** Ore stores capped by what is left in the rock: the digging stops when it is used up (or the stores are full). */
export function cappedStores(stores: readonly OreStore[], left: () => number): OreStore[] {
  let given = 0;
  return stores.map((s) => ({
    name: s.name,
    room: () => Math.max(0, Math.min(s.room(), left() - given)),
    put: (good, tonnes) => {
      given += tonnes;
      s.put(good, tonnes);
    },
  }));
}

// ------------------------------------------------------------------ the record

/** A rock that has left the world for good. */
export interface GoneRock {
  id: string;
  how: 'sold' | 'mined';
  /** Home time, s. */
  t: number;
  /** Where it was sold, and for what. */
  at?: string;
  credits?: number;
  /** Its mass when it went, kg. */
  kg: number;
}

/** Rocks gone, and mass dug out of those still there (kg, by id): kept in the save. */
export interface RockLedger {
  gone: GoneRock[];
  taken: Record<string, number>;
}

export const newLedger = (): RockLedger => ({ gone: [], taken: {} });
export const isGone = (l: RockLedger, id: string): boolean => l.gone.some((g) => g.id === id);
export const takenKg = (l: RockLedger, id: string): number => l.taken[id] ?? 0;

/** A rock's mass now, kg: as made, less what has been dug out of it. */
export const massNow = (l: RockLedger, id: string, madeKg: number): number => Math.max(0, madeKg - takenKg(l, id));

export function recordTaken(l: RockLedger, id: string, kg: number): void {
  if (kg > 0) l.taken[id] = takenKg(l, id) + kg;
}

export function recordGone(l: RockLedger, g: GoneRock): void {
  if (isGone(l, g.id)) return;
  l.gone.push({ ...g });
  delete l.taken[g.id];
}

export const snapshotLedger = (l: RockLedger): RockLedger => ({ gone: l.gone.map((g) => ({ ...g })), taken: { ...l.taken } });

/** Take back a saved ledger; anything malformed is dropped (a missing section: an empty ledger). */
export function restoreLedger(d: unknown): RockLedger {
  const out = newLedger();
  const x = d as Partial<RockLedger> | null;
  if (!x || typeof x !== 'object') return out;
  if (Array.isArray(x.gone)) {
    for (const g of x.gone) {
      if (g && typeof g.id === 'string' && (g.how === 'sold' || g.how === 'mined') && Number.isFinite(g.t) && Number.isFinite(g.kg)) out.gone.push({ ...g });
    }
  }
  if (x.taken && typeof x.taken === 'object') {
    for (const [id, kg] of Object.entries(x.taken)) if (Number.isFinite(kg) && kg > 0 && !isGone(out, id)) out.taken[id] = kg;
  }
  return out;
}

// ------------------------------------------------------------------ sources

/**
 * A source of capturable rocks (the boulder fields; ring pieces later): how
 * to recognise one of its bodies, what it is as a Haul, and how to take it
 * out of the world (models, labels, the System).
 */
export interface CaptureSource<B> {
  name: string;
  owns(body: B): boolean;
  haul(body: B): Haul;
  remove(body: B): void;
}

/** The sources, in turn. */
export class Captures<B> {
  private readonly sources: CaptureSource<B>[] = [];
  add(s: CaptureSource<B>): void {
    this.sources.push(s);
  }
  sourceOf(body: B | null | undefined): CaptureSource<B> | null {
    return body ? this.sources.find((s) => s.owns(body)) ?? null : null;
  }
  haul(body: B): Haul | null {
    return this.sourceOf(body)?.haul(body) ?? null;
  }
  /** Take the body out of the world and record it gone. */
  remove(body: B, l: RockLedger, g: GoneRock): boolean {
    const s = this.sourceOf(body);
    if (!s) return false;
    recordGone(l, g);
    s.remove(body);
    return true;
  }
}

// ------------------------------------------------------------------ a whole haul, for the balance

export interface HaulRunSpec {
  rock: HaulRock;
  grade: number;
  rockT: number;
  /** Straight-line distance from the station to the rock, m. */
  distance: number;
  /** Velocity to match at each end (the rock's orbit against the station's world), m/s. */
  match: number;
  station: string;
  t: number;
  /** The hauler: dry and propellant mass (t), exhaust speed (m/s), thrust (N). The hoy by default. */
  dryT?: number;
  propT?: number;
  ve?: number;
  thrust?: number;
}

export interface HaulRunEstimate {
  /** Cruising speed out (the hoy alone) and back (the pair), m/s. */
  vOut: number;
  vBack: number;
  days: number;
  dvOut: number;
  dvBack: number;
  revenue: number;
  fuel: number;
  profit: number;
  perDay: number;
}

/**
 * The best a careful hauler does on one run: leave the station with full
 * tanks, fly out to the rock, clamp on, bring it back, sell it whole, and buy
 * back the propellant. Each leg is flown burn, coast, burn: up to a cruising
 * speed v at full push a, coast, brake: dv = 2 v + match, time = d / v + v / a
 * (the burns' distance counted as coasting: v^2 / a is small against d). The
 * two cruising speeds are chosen for the most profit per day, from one fill:
 * rocket equation on the hoy alone out, on the pair back. A day each end for
 * clamping on and handing over.
 */
export function haulRun(econ: Economy, spec: HaulRunSpec): HaulRunEstimate {
  const dry = spec.dryT ?? 150, prop = spec.propT ?? 300, ve = spec.ve ?? 120e3, thrust = spec.thrust ?? 4e6;
  const value = haulValue(econ, spec.station, { id: 'x', name: 'x', rock: spec.rock, kg: spec.rockT * 1000, grade: spec.grade });
  const DAY = 86400, d = spec.distance;
  const aOut = thrust / ((dry + prop) * 1000), aBack = thrust / ((dry + prop + spec.rockT) * 1000);
  const speeds = Array.from({ length: 60 }, (_, k) => 200 * Math.pow(1.12, k));
  let best: HaulRunEstimate | null = null;
  for (const vOut of speeds) {
    const dvOut = 2 * vOut + spec.match;
    const m1 = (dry + prop) * Math.exp(-dvOut / ve);
    if (m1 <= dry) break;
    for (const vBack of speeds) {
      const dvBack = 2 * vBack + spec.match;
      const m2 = (m1 + spec.rockT) * Math.exp(-dvBack / ve);
      if (m2 <= dry + spec.rockT) break;
      const used = dry + prop - (m2 - spec.rockT);
      const days = (d / vOut + vOut / aOut + d / vBack + vBack / aBack) / DAY + 2;
      const fuel = caloricCost(econ, spec.station, spec.t, used * caloricFraction(ve));
      const profit = value.credits - fuel;
      const e = { vOut, vBack, days, dvOut, dvBack, revenue: value.credits, fuel, profit, perDay: profit / days };
      if (!best || e.perDay > best.perDay) best = e;
    }
  }
  return best ?? { vOut: 0, vBack: 0, days: Infinity, dvOut: 0, dvBack: 0, revenue: value.credits, fuel: 0, profit: 0, perDay: 0 };
}
