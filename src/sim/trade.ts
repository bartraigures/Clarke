// Trade: goods, station markets, the player's account, fuel and repairs.
// Pure, DOM-free and deterministic: every function takes the game's home
// clock `t` (seconds since J2000) explicitly, and nothing reads a real clock
// or Math.random.
//
// ------------------------------------------------------------------ API
//
// Setting up
//   createEconomy(opts?)                       new state: Sol's stations known, START_CREDITS, empty hold
//   sitesFromDefs(defs, star?)                 StationSite[] for every station in a built system
//                                              (pass the catalogue Star for a generated system)
//   addSites(econ, sites)                      make those stations' markets known (idempotent)
//   GOODS, goodById(id)                        the commodity list
//   stationProfile(econ, stationId)            what a station makes and uses (derived, cached)
//
// Markets (all at home time t)
//   marketView(econ, stationId, t)             per good: stock, buy/sell price, trend, produces/consumes
//   refreshMarket(econ, stationId, t)          bring a market's stored stock forward to t
//   quoteBuy / quoteSell(econ, stationId, goodId, units, t)    TradeResult without changing anything
//   buy / sell(econ, stationId, goodId, units, t)              TradeResult; changes credits, hold, stock
//   maxBuy(econ, stationId, goodId, t)         largest purchase allowed, and what limits it
//
// Ship services (the caller asserts the ship is docked at stationId)
//   fuelQuote / buyFuel(econ, stationId, t, tank, fill?)   fill = target fraction of full tanks, by mass
//                                              buyFuel's result.dvSpent replaces ship.dvSpent
//   repairQuote / buyRepair(econ, stationId, t, hull, toHull?)   result.hull replaces ship.hull
//
// Account and hints
//   accountSummary(econ, t?, stationId?)       credits, hold use, lots (valued at stationId if given)
//   bestSells(econ, stationIds, t, limit?)     where the hold's contents fetch most, for a hint line
//   cargoMass(account), loadedPerformance(cargoTonnes, tank?)    suggested effect of cargo on the ship
//
// Planning
//   tripFuel(dv, cargoTonnes, tank?, startFill?)       propellant and caloric burned by a trip
//   caloricCost(econ, stationId, t, tonnes)            what that caloric costs to replace there
//   carrierPassage(distance, cruise, cargoTonnes, shipTonnes?)   an Indiaman's fare between stars
//   newsDelay(econ, stationId)                 light-time to Sol: how stale that market's news is at home
//   estimateRoute(econ, route)                 profit of a given cargo from one station to another
//   bestTrades(econ, from, to, tBuy, tSell, opts?)     best single-good cargoes for a route
//
// Other ships (src/sim/traffic.ts)
//   listPrice(econ, stationId, goodId, t)      buy/sell with stock at equilibrium: what NPC masters choose by
//   shipTraffic(econ, stationId, goodId, units, t, takeFrac?)   stock moved by an NPC (no credits, no hold),
//                                              back-dated exactly if the market was updated after t
//
// Saving
//   snapshot(econ) -> EconomySnapshot (plain JSON, versioned); restore(snapshot) -> Economy
//   Generated systems' sites must be added again after restore (they are derived, not saved).
//
// ------------------------------------------------------------------ model
//
// Each station has a profile: a development level D (0..1), and for each good
// an affinity a in -1..1, the balance of production p and consumption c,
// a = (p - c) / (p + c). From these:
//   equilibrium stock  S_eq = depth_g * (f + D) * (1 + 0.6 a)   (tonnes; f = 0.1 in Sol, 0.25 on the
//                      frontier, where every settlement keeps stores; carriers a tenth of that;
//                      Sol's markets twice that: SOL_MARKET.depthScale)
//   equilibrium price  P_eq(t) = base_g * exp(-k a + drift(t))
// where k is how strongly local supply sets the price (SOL_MARKET.k = 0.45 in
// Sol; 0.5 + 0.5 (1 - D) on the frontier, where there is less of everything).
// Mid price at stock S is
//   P(S) = P_eq * sqrt((S_eq + h) / (S + h)),  h = S_eq / 4
// so an empty market asks about 2.2x, and a glutted one falls off slowly.
// Buying pays P (1 + s/2), selling gets P (1 - s/2), each integrated exactly
// over the stock the trade moves, so the price moves under a big order and a
// round trip at one station always loses the spread s.
// Stock relaxes to S_eq with time constant tau_g (2 to 6 weeks), in closed
// form: S(t) = S_eq + (S0 - S_eq) exp(-(t - t0) / tau). The drift is smooth
// seeded value noise in log price (a system-wide part with a 6-year and a
// 1.7-year scale, and a station part with a 0.8-year scale): at most about
// +-9% in Sol and +-27% on the frontier, so prices decades on are different
// but never absurd.
//
// Balance (retuned 2026-12-12; src/sim/mining.test.ts measures it): the best
// Economy loop in Sol, High Dock and Port Tranquil, earns about 2,300 cr a day
// on a steady 25,000 cr purse (950 on 10,000, 6,800 on 100,000, 17,000 on a
// million); mining a full hold earns about the same. Before the retune it was
// about 210 a day, too little to ever pay for a carrier crossing.
import { C, G0 } from './voyage';
import { DAY, SOL, type BodyDef } from './sol';
import { SITES } from './surface';
import { SUB_NAMES, hullOf, partRepairCost, partRepairHull, type Conditions, type SubId } from './damage';

const YEAR = 365.25 * DAY;
const LIGHT_YEAR = 9.4607304725808e15;
const PARSEC_LY = 3.261563777;

// ------------------------------------------------------------------ goods

export type GoodId =
  | 'water' | 'caloric' | 'structural' | 'alloys' | 'rareearths' | 'fissiles' | 'food'
  | 'machinery' | 'instruments' | 'medicines' | 'seedstock' | 'finegoods' | 'art' | 'specimens'
  | 'carbonore' | 'stonyore' | 'metalore';

export type Category =
  | 'volatiles' | 'fuel' | 'construction' | 'metals' | 'radioactives' | 'provisions'
  | 'manufactures' | 'biologicals' | 'luxury' | 'cultural' | 'science' | 'ore';

export interface Good {
  id: GoodId;
  name: string;
  category: Category;
  /** Tonnes per unit traded. */
  unitMass: number;
  /** Price of one unit at a balanced market, credits. */
  base: number;
  /** Equilibrium stock at a fully developed station, tonnes. */
  depth: number;
  /** Days for a disturbed stock to recover 63% of the way to equilibrium. */
  tauDays: number;
  /** Dangerous to carry (radioactive, energetic): wider spread, and a flag for later rules. */
  hazard: boolean;
  /** Raw ore from mining (src/sim/mining.ts): bought only by refineries, never sold to ships. */
  ore?: boolean;
  blurb: string;
}

/**
 * The drive fuel. Caloric is a dense energetic compound, distilled from
 * helium-3 and heavy volatiles under enormous power; a drive burns it to heat
 * inert reaction mass (mostly water) to an exhaust speed of 10,000 km/s. The
 * caloric is about 2% of propellant by mass, and nearly all its cost.
 */
export const CALORIC_FRACTION = 0.02;

/**
 * Drives slower than this (the landers' reaction-mass mode, 10 km/s) burn a
 * great deal of plain reaction mass, so it is bought: hydrogen cracked from the
 * station's ice (the oxygen goes to its air), sold off its water market tonne
 * for tonne. Their caloric scales with the energy of the exhaust, (ve / 10,000
 * km/s)^2 of the torch's 2%: a few grams a fill. Faster drives (the Packet's
 * torch, the hoy's 120 km/s) keep their reaction mass thrown in, as before.
 */
export const REACTION_MAX = 5e4;
/** Caloric per tonne of propellant for a drive of this exhaust speed. */
export const caloricFraction = (exhaustVelocity: number): number =>
  exhaustVelocity <= REACTION_MAX ? CALORIC_FRACTION * (exhaustVelocity / 1e7) ** 2 : CALORIC_FRACTION;

export const GOODS: readonly Good[] = [
  { id: 'water', name: 'Water & Volatiles', category: 'volatiles', unitMass: 1, base: 14, depth: 6000, tauDays: 21, hazard: false,
    blurb: 'Ice, ammonia and carbon ices: drinking, air and reaction mass.' },
  { id: 'caloric', name: 'Caloric', category: 'fuel', unitMass: 1, base: 320, depth: 2000, tauDays: 21, hazard: true,
    blurb: 'Drive fuel. Distilled where there is helium-3 and power to spare.' },
  { id: 'structural', name: 'Structural Stock', category: 'construction', unitMass: 1, base: 40, depth: 4000, tauDays: 35, hazard: false,
    blurb: 'Hull plate, girders and sintered regolith block.' },
  { id: 'alloys', name: 'Refined Metals', category: 'metals', unitMass: 1, base: 85, depth: 3000, tauDays: 35, hazard: false,
    blurb: 'Steel, titanium and aluminium in billet and coil.' },
  { id: 'rareearths', name: 'Rare Earths', category: 'metals', unitMass: 1, base: 650, depth: 300, tauDays: 35, hazard: false,
    blurb: 'Neodymium, dysprosium and the like, for magnets and drives.' },
  { id: 'fissiles', name: 'Fissiles', category: 'radioactives', unitMass: 1, base: 1100, depth: 150, tauDays: 42, hazard: true,
    blurb: 'Reactor fuel in shielded casks: station power where the sun is weak.' },
  { id: 'food', name: 'Foodstuffs', category: 'provisions', unitMass: 1, base: 110, depth: 2500, tauDays: 14, hazard: false,
    blurb: 'Grain, tinned and dried stores.' },
  { id: 'machinery', name: 'Machinery', category: 'manufactures', unitMass: 1, base: 520, depth: 500, tauDays: 28, hazard: false,
    blurb: 'Pumps, mills, fabricators and spares.' },
  { id: 'instruments', name: 'Instruments', category: 'manufactures', unitMass: 0.1, base: 260, depth: 300, tauDays: 28, hazard: false,
    blurb: 'Electronics, sensors and navigation gear.' },
  { id: 'medicines', name: 'Medicines', category: 'provisions', unitMass: 0.1, base: 340, depth: 250, tauDays: 21, hazard: false,
    blurb: 'Drugs, vaccines and surgical stores.' },
  { id: 'seedstock', name: 'Seed & Embryo Stock', category: 'biologicals', unitMass: 0.05, base: 300, depth: 80, tauDays: 21, hazard: false,
    blurb: 'Frozen seed, cultures and livestock embryos for new farms.' },
  { id: 'finegoods', name: 'Fine Goods', category: 'luxury', unitMass: 0.1, base: 450, depth: 250, tauDays: 28, hazard: false,
    blurb: 'Wine, tea, silk and tobacco: the comforts of a long voyage.' },
  // Art and Specimens are the exotic goods of the star trade (out and home): their base prices were
  // raised 2026-12-12 (500 -> 1,200 and 360 -> 900) so each market holds more value and a big
  // merchant's capital goes further on a carrier crossing (60,000 and 45,000 cr a tonne).
  { id: 'art', name: 'Art & Heirlooms', category: 'cultural', unitMass: 0.02, base: 1200, depth: 30, tauDays: 42, hazard: false,
    blurb: 'Originals, instruments and keepsakes: what cannot be sent by radio.' },
  { id: 'specimens', name: 'Specimens & Cores', category: 'science', unitMass: 0.02, base: 900, depth: 30, tauDays: 42, hazard: false,
    blurb: 'Rock cores, ices and samples from other worlds, for the laboratories.' },
  // Run-of-mine ore, dug by a ship's own mining gear (src/sim/mining.ts). Bulky; only refineries
  // buy it, and none sells it. Prices are set by src/sim/mining.test.ts's balance check (a full
  // 300 t hold, dug and delivered, earns a day about what trading does on 25,000 cr); metal pays
  // most a tonne but lies far out. Retuned 2026-12-12 with trading's tenfold rise: carbon-rich
  // 34 -> 75, stony 2.2 -> 13.5, metal 55 -> 220 (its platinum-group traces, ~25 g/t, carry it).
  // These are dear for raw ore because a hold is small; ore containers of 1,000 t (docs/mining.md
  // stage 1e) should bring them down again.
  { id: 'carbonore', name: 'Carbonaceous Ore', category: 'ore', unitMass: 1, base: 75, depth: 4000, tauDays: 30, hazard: false, ore: true,
    blurb: 'Dark carbon-rich regolith: clays, organics and bound water, for the volatile works.' },
  { id: 'stonyore', name: 'Stony Ore', category: 'ore', unitMass: 1, base: 13.5, depth: 4000, tauDays: 30, hazard: false, ore: true,
    blurb: 'Crushed silicate rock with grains of nickel-iron, for sintering and smelting.' },
  { id: 'metalore', name: 'Metal Ore', category: 'ore', unitMass: 1, base: 220, depth: 3000, tauDays: 30, hazard: false, ore: true,
    blurb: 'Cut blocks of native nickel-iron with platinum-group traces, for the smelters.' },
];

const GOOD_INDEX = new Map(GOODS.map((g, i) => [g.id, i]));
export const goodById = (id: string): Good | undefined => {
  const i = GOOD_INDEX.get(id as GoodId);
  return i === undefined ? undefined : GOODS[i];
};

// ------------------------------------------------------------------ the Packet

/**
 * The Packet's dry mass, tonnes. A 112 m hull of several decks, sized for a
 * crew living aboard for months: comparable to a large naval vessel's steel
 * but built light.
 */
export const PACKET_DRY_MASS = 1800;
/**
 * The Packet's hold, tonnes: a sixth of her dry mass. She is a packet (mail,
 * passengers, light cargo), so the hold is one deck aft of the quarters, about
 * 1,500 m3, which at the 0.2 t/m3 of mixed crated freight is 300 t.
 */
export const PACKET_HOLD_TONNES = 300;
/** Starting purse: enough for a cautious first cargo of bulk goods, not a full hold of anything dear. */
export const START_CREDITS = 10_000;

/** Tank state, as ship.ts keeps it. */
export interface Tank {
  dvCapacity: number;
  dvSpent: number;
  exhaustVelocity: number;
}
/** The Packet's tanks as ship.ts defines them, full. */
export const PACKET_TANK: Tank = { dvCapacity: 8e6, dvSpent: 0, exhaustVelocity: 1e7 };

/** Propellant aboard with full tanks, tonnes: the dry mass times (e^(dv/ve) - 1), about 2,200 t for the Packet. */
export function fullPropellant(tank: Tank, dryMass = PACKET_DRY_MASS): number {
  return dryMass * Math.expm1(tank.dvCapacity / tank.exhaustVelocity);
}

/** Tanks filled, as a fraction by mass: exactly ship.ts's `propellant`. */
export function tankFraction(tank: Tank): number {
  const lo = Math.exp(-tank.dvCapacity / tank.exhaustVelocity);
  return (Math.exp(-tank.dvSpent / tank.exhaustVelocity) - lo) / (1 - lo);
}

/** The dvSpent that leaves the tanks at fraction f by mass (inverse of tankFraction). */
export function dvSpentAt(tank: Tank, f: number): number {
  const lo = Math.exp(-tank.dvCapacity / tank.exhaustVelocity);
  const e = Math.min(1, Math.max(0, f)) * (1 - lo) + lo;
  return Math.min(tank.dvCapacity, Math.max(0, -tank.exhaustVelocity * Math.log(e)));
}

// ------------------------------------------------------------------ randomness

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

/** Uniform in [0, 1) from integer parts. */
const unit = (...parts: number[]) => hash(...parts) / 4294967296;

/** Smooth value noise in [-1, 1] along x. */
function noise(seed: number, x: number): number {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  const a = 2 * unit(seed, i) - 1, b = 2 * unit(seed, i + 1) - 1;
  return a + (b - a) * u;
}

// ------------------------------------------------------------------ stations

export interface StationSite {
  id: string;
  name: string;
  /** 'sol' or the generated system's star id, e.g. 's6169'. Stations in one system share news. */
  system: string;
  /** Distance of its system from Sol, parsecs (0 for Sol). */
  distancePc: number;
  /** The body it orbits, if any (for what it makes and uses). */
  parent?: BodyDef;
  /** An interstellar carrier (an Indiaman). */
  carrier: boolean;
  /**
   * Leanings added to what its world gives, -1..1 by good id (sim/well.ts:
   * a well head's cheap water, an under-ice station's specimens). Only these
   * sites set it so far (worldground.ts siteMarket's bias is not used yet).
   */
  affinity?: Partial<Record<string, number>>;
}

export type Environment = 'earth' | 'luna' | 'mars' | 'garden' | 'hot' | 'barren' | 'icy' | 'gasgiant' | 'icegiant' | 'deep' | 'carrier';

export interface GoodProfile {
  traded: boolean;
  /** -1 (only consumed) .. 1 (only produced). */
  affinity: number;
  /** Equilibrium stock, units. */
  eqStock: number;
  /** Production and consumption, units per day. */
  production: number;
  consumption: number;
}

export interface StationProfile {
  id: string;
  name: string;
  system: string;
  kind: 'sol' | 'frontier' | 'carrier';
  env: Environment;
  /** Development, 0..1: depth of markets and what can be made locally. */
  dev: number;
  /** How strongly local balance sets the price. */
  k: number;
  /** Base bid-ask spread, as a fraction of mid price. */
  spread: number;
  /** Drift amplitudes (log price): system-wide and station's own. */
  driftSys: number;
  driftOwn: number;
  goods: GoodProfile[];
}

type Affinities = Partial<Record<GoodId, number>>;

/**
 * Sol's markets (retuned 2026-12-12, when trading paid about a tenth of what the
 * owner wanted; see the balance note at the top).
 *   k 0.115 -> 0.45: how far a producer's or consumer's lean moves the price. At
 *     0.115 the strongest lean moved it 12% at most, so after the 5% spread a
 *     Packet-load cleared a few hundred credits. The new figure says what a lean
 *     costs in Sol: goods lifted out of Earth's well or shipped up from the Moon
 *     go by slow bulk freighter, and the freight shows in the price. A strong
 *     producer (|a| 0.9) sells at about two-thirds of the usual price, a strong
 *     consumer pays about half again: up to about 2.2x between them. The
 *     frontier's k (0.68 to 1.0) is still steeper.
 *   depthScale 1 -> 2: Sol's markets hold twice the stock of the plain formula
 *     (the old, populous economy), so big orders do not flatten a price in one
 *     go and earnings keep growing with capital: a merchant with 100,000 cr
 *     earns about three times what one with 25,000 does.
 *   spread 0.05: unchanged (quoted in src/ui/tradetips.ts).
 */
export const SOL_MARKET = { k: 0.45, depthScale: 2, spread: 0.05 } as const;

const SOL_TABLE: Record<string, { env: Environment; dev: number; a: Affinities }> = {
  // Earth: farms, factories and money; short of everything that must be lifted from a deep well.
  highdock: { env: 'earth', dev: 1, a: {
    water: -0.5, caloric: -0.5, structural: -0.3, alloys: -0.3, rareearths: -0.5, fissiles: -0.4, food: 0.7,
    machinery: 0.5, instruments: 0.8, medicines: 0.8, seedstock: 0.8, finegoods: 0.8, art: 0.6, specimens: -0.8 } },
  // The Moon: polar ice, regolith and sunlight; caloric is distilled here. Imports everything that lives.
  tranquil: { env: 'luna', dev: 0.7, a: {
    water: 0.4, caloric: 0.9, structural: 0.8, alloys: 0.3, rareearths: -0.1, fissiles: 0.2, food: -0.5,
    machinery: -0.3, instruments: -0.3, medicines: -0.4, seedstock: -0.4, finegoods: -0.3, art: -0.2, specimens: 0 } },
  // Midbay Hard: the landing ground on the lunar equator (src/sim/surface.ts MIDBAY). Its fuel works
  // melt ice hauled from the polar traps and distil caloric, and its yards sinter regolith block; like
  // Port Tranquil it lives on imports, but it is a working field, not a port: water and fuel cheaper
  // still, the core samples of the field crews for sale, and machinery, instruments and medicines
  // dearer, with the night-long power of fissiles in demand. Smaller and thinner than Tranquil.
  midbay: { env: 'luna', dev: 0.45, a: {
    water: 0.7, caloric: 0.6, structural: 0.7, alloys: 0.1, rareearths: 0, fissiles: -0.3, food: -0.7,
    machinery: -0.6, instruments: -0.6, medicines: -0.6, seedstock: -0.3, finegoods: -0.5, art: -0.3, specimens: 0.5 } },
  // Leeway Float, the floating station in Venus's clouds (sim/aerostat.ts; sol.ts SOL_FLOATS). Its works
  // crack the air: carbon (fibre, block and graphite) and sulphur for building stock, oxygen and nitrogen
  // for its own envelope; its laboratories sell cloud and sky samples. Venus is bone dry: water, the
  // landers' reaction mass, is dearer here than anywhere in Sol, and food and machinery come up from below
  // the sky's edge. (Breathable gas would be its best export, but the market has no good for gases apart
  // from water: Water & Volatiles is both, and this station must buy water.)
  leeway: { env: 'hot', dev: 0.4, a: {
    water: -0.95, caloric: -0.3, structural: 0.75, alloys: -0.2, rareearths: -0.3, fissiles: -0.4, food: -0.8,
    machinery: -0.7, instruments: -0.4, medicines: -0.5, seedstock: -0.5, finegoods: -0.2, art: -0.3, specimens: 0.6 } },
  // Mars: mines, ice and reactors; a frontier town short of comforts.
  marsroads: { env: 'mars', dev: 0.6, a: {
    water: 0.6, caloric: -0.4, structural: 0.2, alloys: 0.7, rareearths: 0.8, fissiles: 0.6, food: -0.7,
    machinery: 0.2, instruments: -0.6, medicines: -0.7, seedstock: -0.7, finegoods: -0.7, art: -0.6, specimens: -0.3 } },
  // Jupiter's low port (docs/jupiter.md 3): the giant's own trade (hydrogen, for now as Water & Volatiles; caloric
  // dear), a yard that builds and hires tenders. Developed enough for a yard (dev 0.5 and more: mining.ts gearSoldAt).
  // Jupiter's cloud station (docs/jupiter.md 3): hydrogen from the air (the tenders' fuel; Water & Volatiles stands in
  // for it until there is a hydrogen good), cloud samples; it burns caloric to keep 42 envelopes hot (about 4 GW), and
  // everything else comes down from Jove Roads.
  weatherfloat: { env: 'gasgiant', dev: 0.45, a: {
    water: 0.9, caloric: -0.95, structural: -0.6, food: -0.85, alloys: -0.5, fissiles: -0.3, machinery: -0.7, medicines: -0.7,
    instruments: -0.4, rareearths: -0.2, seedstock: -0.6, finegoods: -0.3, art: -0.2, specimens: 0.7 } },
  joveroads: { env: 'gasgiant', dev: 0.55, a: {
    water: 0.8, caloric: -0.8, structural: -0.5, food: -0.8, alloys: -0.4, fissiles: -0.2, machinery: -0.5, medicines: -0.6,
    instruments: -0.3, rareearths: 0, seedstock: -0.5, finegoods: -0.4, art: -0.3, specimens: 0.4 } },
};

const ENV_TABLE: Record<Exclude<Environment, 'earth' | 'luna' | 'mars' | 'carrier'>, Affinities> = {
  garden: { food: 0.8, seedstock: 0.5, water: 0.3, finegoods: 0.3, caloric: -0.4, alloys: -0.2, structural: 0.1, rareearths: -0.2 },
  hot: { alloys: 0.7, rareearths: 0.7, fissiles: 0.5, structural: 0.3, water: -0.7, food: -0.6, caloric: -0.1 },
  barren: { structural: 0.7, alloys: 0.4, water: 0.1, rareearths: 0.2, food: -0.6, caloric: -0.2 },
  icy: { water: 0.9, caloric: 0.3, structural: 0.2, food: -0.6, alloys: -0.2, fissiles: -0.3 },
  gasgiant: { caloric: 0.9, water: 0.5, structural: -0.5, food: -0.7, alloys: -0.4, fissiles: -0.2 },
  icegiant: { water: 0.7, caloric: 0.7, food: -0.6, structural: -0.3, alloys: -0.3 },
  deep: { caloric: 0.5, instruments: 0.2, food: -0.8, water: -0.5, structural: -0.3, alloys: -0.2 },
};

/** What every frontier settlement lacks: things only an old, deep economy makes. */
const FRONTIER_IMPORTS: Affinities = {
  instruments: -0.8, medicines: -0.8, machinery: -0.5, finegoods: -0.7, art: -0.9, seedstock: -0.6, specimens: 0.9,
};
/** What a frontier settlement learns to make for itself as it grows (times D). */
const FRONTIER_MAKES: Affinities = { instruments: 0.3, medicines: 0.3, machinery: 0.5, finegoods: 0.2 };

/**
 * Refineries: the stations that buy ore, and which. Each takes the ores its
 * works can use and its own world does not already give it in plenty, so no
 * ore is dug next door to the refinery that pays most for it.
 *   Port Tranquil: regolith for sintering, and carbon-rich ore for the volatiles
 *                  its caloric works distil.
 *   Mars Roads:    stony and metal ore for its smelters.
 *   Frontier:      barren and hot worlds' stations take all three; icy worlds'
 *                  (water in plenty) stony and metal only.
 * High Dock, the surface bases and the carriers buy none.
 */
const SOL_REFINERIES: Record<string, GoodId[]> = { tranquil: ['stonyore', 'carbonore'], marsroads: ['stonyore', 'metalore'] };
const ENV_REFINERIES: Partial<Record<Environment, GoodId[]>> = {
  barren: ['carbonore', 'stonyore', 'metalore'], hot: ['carbonore', 'stonyore', 'metalore'], icy: ['stonyore', 'metalore'],
};
/** How strongly a refinery wants its ore (affinity: it consumes, never produces). */
const REFINERY_AFFINITY = -0.8;

/** The ores a station buys (empty: no refinery). */
export function refineryOres(econ: Economy, stationId: string): GoodId[] {
  const p = stationProfile(econ, stationId);
  if (!p) return [];
  return GOODS.filter((g, gi) => g.ore && p.goods[gi].traded).map((g) => g.id);
}

/** What a carrier keeps in her stores for berthed ships. */
const CARRIER_GOODS: Affinities = { water: 0, caloric: 0.3, food: -0.2, medicines: -0.3 };

function environmentOf(site: StationSite): Environment {
  if (site.carrier) return 'carrier';
  const p = site.parent;
  if (!p || p.kind === 'star') return 'deep';
  if (site.system === 'sol') {
    if (p.id === 'earth') return 'earth';
    if (p.id === 'moon') return 'luna';
    if (p.id === 'mars') return 'mars';
    if (p.id === 'jupiter' || p.id === 'saturn') return 'gasgiant';
    if (p.id === 'uranus' || p.id === 'neptune') return 'icegiant';
    if (p.id === 'mercury' || p.id === 'venus') return 'hot';
    if (p.kind === 'moon' && ['jupiter', 'saturn', 'uranus', 'neptune', 'pluto'].includes(p.parent ?? '')) return 'icy';
    return 'barren';
  }
  const kind = p.surface?.kind ?? '';
  const rocky = /rocky|super-Earth/.test(kind);
  if (/gas giant/.test(kind)) return 'gasgiant';
  if (/ice giant|sub-Neptune/.test(kind)) return 'icegiant';
  if (rocky && /molten|scorching|hot|warm/.test(kind)) return 'hot';
  if (rocky && /temperate/.test(kind)) return 'garden';
  if (rocky && /frozen/.test(kind)) return 'icy';
  return 'barren';
}

function buildProfile(site: StationSite): StationProfile {
  const env = environmentOf(site);
  const seed = hashStr(site.id);
  const a: number[] = GOODS.map(() => 0);
  const traded: boolean[] = GOODS.map(() => true);
  let dev: number, k: number, spread: number, driftSys: number, driftOwn: number, depthScale = 1, depthFloor = 0.1;
  let kind: StationProfile['kind'];

  if (env === 'carrier') {
    kind = 'carrier';
    dev = 1;
    k = 0.3;
    spread = 0.14;
    driftSys = 0.05;
    driftOwn = 0.04;
    depthScale = 0.1;
    GOODS.forEach((g, i) => {
      traded[i] = g.id in CARRIER_GOODS;
      a[i] = CARRIER_GOODS[g.id] ?? 0;
    });
  } else if (site.system === 'sol') {
    kind = 'sol';
    const known = SOL_TABLE[site.id];
    dev = known ? known.dev : 0.4;
    k = SOL_MARKET.k;
    spread = SOL_MARKET.spread;
    driftSys = 0.05;
    driftOwn = 0.04;
    depthScale = SOL_MARKET.depthScale;
    GOODS.forEach((g, i) => {
      if (known) a[i] = known.a[g.id] ?? 0;
      else {
        const e = env === 'earth' || env === 'luna' || env === 'mars' ? SOL_TABLE[{ earth: 'highdock', luna: 'tranquil', mars: 'marsroads' }[env]].a : ENV_TABLE[env];
        a[i] = (e[g.id] ?? 0) + 0.3 * (FRONTIER_IMPORTS[g.id] ?? 0) + 0.3 * (2 * unit(seed, i, 11) - 1);
      }
    });
  } else {
    kind = 'frontier';
    const starIndex = Number(/^s(\d+)/.exec(site.system)?.[1] ?? 0);
    const r = unit(starIndex, 4242);
    dev = 0.55 * Math.exp(-site.distancePc / 9) * (0.6 + 0.8 * r);
    if (env === 'garden') dev *= 1.25;
    const n = Number(/-st(\d+)$/.exec(site.id)?.[1] ?? 1);
    if (n >= 2) dev *= 0.75;
    dev = Math.min(0.65, Math.max(0.05, dev));
    k = 0.5 + 0.5 * (1 - dev);
    spread = 0.08 + 0.08 * (1 - dev);
    driftSys = 0.2;
    driftOwn = 0.07;
    depthFloor = 0.25;
    const e = ENV_TABLE[env as keyof typeof ENV_TABLE] ?? {};
    GOODS.forEach((g, i) => {
      a[i] = (e[g.id] ?? 0) + (FRONTIER_IMPORTS[g.id] ?? 0) + dev * (FRONTIER_MAKES[g.id] ?? 0) + 0.4 * (unit(seed, i, 7) - 0.5);
    });
  }

  // A site's own leanings (sim/well.ts: well heads and under-ice stations).
  if (site.affinity && kind !== 'carrier') GOODS.forEach((g, i) => { a[i] += site.affinity![g.id] ?? 0; });

  // Ore: traded only at a refinery, which always consumes it.
  const refines = kind === 'carrier' ? [] : kind === 'sol' ? SOL_REFINERIES[site.id] ?? [] : ENV_REFINERIES[env] ?? [];
  GOODS.forEach((g, i) => {
    if (!g.ore) return;
    traded[i] = refines.includes(g.id);
    a[i] = kind === 'frontier' ? REFINERY_AFFINITY + 0.2 * (unit(seed, i, 13) - 0.5) : REFINERY_AFFINITY;
  });

  const goods: GoodProfile[] = GOODS.map((g, i) => {
    const af = Math.max(-1, Math.min(1, a[i]));
    const eqStock = traded[i] ? (g.depth * (depthFloor + dev) * (1 + 0.6 * af) * depthScale) / g.unitMass : 0;
    const through = eqStock / g.tauDays;
    return { traded: traded[i], affinity: af, eqStock, production: (through * (1 + af)) / 2, consumption: (through * (1 - af)) / 2 };
  });
  return { id: site.id, name: site.name, system: site.system, kind, env, dev, k, spread, driftSys, driftOwn, goods };
}

function siteOf(def: BodyDef, defs: readonly BodyDef[], system: string, distancePc: number): StationSite {
  return {
    id: def.id,
    name: def.name,
    system,
    distancePc,
    parent: def.parent ? defs.find((d) => d.id === def.parent) : undefined,
    carrier: def.design === 'truss' || def.design === 'needle',
  };
}

/** Markets on the ground (src/sim/surface.ts SITES): a ship landed on one of their pads trades there. */
export function surfaceSites(): StationSite[] {
  return SITES.map((s) => ({ id: s.id, name: s.name, system: 'sol', distancePc: 0, parent: SOL.find((d) => d.id === s.body), carrier: false }));
}

/**
 * Every station in a list of body definitions, as market sites. Pass the
 * catalogue star (index and distance) for a generated system; leave it out for Sol.
 */
export function sitesFromDefs(defs: readonly BodyDef[], star?: { index: number; pc: number | null }): StationSite[] {
  const system = star ? `s${star.index}` : 'sol';
  const pc = star ? star.pc ?? 30 : 0;
  return defs.filter((d) => d.kind === 'station').map((d) => siteOf(d, defs, system, pc));
}

// ------------------------------------------------------------------ state

export interface CargoLot {
  good: GoodId;
  units: number;
  /** Credits paid for the units still held (for an average cost). */
  paid: number;
}

export interface Account {
  credits: number;
  /** Hold capacity, tonnes. */
  holdCapacity: number;
  hold: CargoLot[];
  /** Fitted equipment (src/sim/mining.ts MINING_GEAR's id), or null. Its mass counts in the ship's (mining.ts shipLoad). */
  gear: string | null;
  /** Fitted rock grapple (src/sim/grapple.ts GRAPPLE's id), or null/absent. A separate fitting at the nose: it goes with the mining gear. */
  grapple?: string | null;
  /** The flown class has the grapple built in (the hoy, an asteroid tug): it cannot be taken off. Set each frame by main.ts; not saved. */
  grappleBuiltIn?: boolean;
  /** Fitted arms (src/sim/arms.ts): hardpoint id to item id. Their mass counts in the ship's (mining.ts shipLoad). */
  arms?: Record<string, string>;
}

export interface MarketState {
  /** Home time the stock was last brought up to date. */
  t: number;
  /** Units in stock, by good index (GOODS order). */
  stock: number[];
}

export interface Economy {
  account: Account;
  /** Stored state of markets the player has dealt with; others are at equilibrium. */
  markets: Map<string, MarketState>;
  /** Known stations (derived, not saved). */
  sites: Map<string, StationSite>;
  profiles: Map<string, StationProfile>;
}

export function createEconomy(opts: { credits?: number; holdCapacity?: number; hold?: CargoLot[]; gear?: string | null; grapple?: string | null } = {}): Economy {
  const econ: Economy = {
    account: { credits: opts.credits ?? START_CREDITS, holdCapacity: opts.holdCapacity ?? PACKET_HOLD_TONNES, hold: (opts.hold ?? []).map((l) => ({ ...l })), gear: opts.gear ?? null, grapple: opts.grapple ?? null, arms: {} },
    markets: new Map(),
    sites: new Map(),
    profiles: new Map(),
  };
  addSites(econ, sitesFromDefs(SOL));
  addSites(econ, surfaceSites());
  return econ;
}

export function addSites(econ: Economy, sites: readonly StationSite[]): void {
  for (const s of sites) {
    if (econ.sites.has(s.id)) continue;
    econ.sites.set(s.id, s);
  }
}

export function stationProfile(econ: Economy, stationId: string): StationProfile | null {
  let p = econ.profiles.get(stationId);
  if (p) return p;
  const site = econ.sites.get(stationId);
  if (!site) return null;
  p = buildProfile(site);
  econ.profiles.set(stationId, p);
  return p;
}

// ------------------------------------------------------------------ pricing

interface Pricing {
  peq: number;
  seq: number;
  h: number;
  spread: number;
}

function drift(p: StationProfile, gi: number, t: number): number {
  const sys = hashStr(p.system);
  const own = hashStr(p.id);
  return (
    p.driftSys * (0.7 * noise(hash(sys, gi, 1), t / (6 * YEAR)) + 0.3 * noise(hash(sys, gi, 2), t / (1.7 * YEAR))) +
    p.driftOwn * noise(hash(own, gi, 3), t / (0.8 * YEAR))
  );
}

function pricing(p: StationProfile, gi: number, t: number): Pricing {
  const g = GOODS[gi], gp = p.goods[gi];
  return {
    peq: g.base * Math.exp(-p.k * gp.affinity + drift(p, gi, t)),
    seq: gp.eqStock,
    h: gp.eqStock / 4,
    spread: p.spread + (g.hazard ? 0.03 : 0),
  };
}

const midAt = (c: Pricing, S: number) => c.peq * Math.sqrt((c.seq + c.h) / (Math.max(0, S) + c.h));

/** Integral of the mid price over stock from S1 to S2 (S1 <= S2). */
const integral = (c: Pricing, S1: number, S2: number) =>
  c.peq * Math.sqrt(c.seq + c.h) * 2 * (Math.sqrt(Math.max(0, S2) + c.h) - Math.sqrt(Math.max(0, S1) + c.h));

const buyCost = (c: Pricing, S: number, q: number) => (1 + c.spread / 2) * integral(c, S - q, S);
const sellRevenue = (c: Pricing, S: number, q: number) => (1 - c.spread / 2) * integral(c, S, S + q);

function stockAt(econ: Economy, p: StationProfile, gi: number, t: number): number {
  const st = econ.markets.get(p.id);
  const seq = p.goods[gi].eqStock;
  const s0 = st?.stock[gi];
  if (!st || s0 === undefined || !Number.isFinite(s0)) return seq;
  const dt = Math.max(0, t - st.t);
  return seq + (s0 - seq) * Math.exp(-dt / (GOODS[gi].tauDays * DAY));
}

function touch(econ: Economy, p: StationProfile, t: number): MarketState {
  const st = econ.markets.get(p.id);
  if (st && t <= st.t) return st;
  const stock = GOODS.map((_, gi) => stockAt(econ, p, gi, t));
  const next = { t, stock };
  econ.markets.set(p.id, next);
  return next;
}

/** Bring a market's stored stock forward to t (creating its record if it has none). */
export function refreshMarket(econ: Economy, stationId: string, t: number): void {
  const p = stationProfile(econ, stationId);
  if (p) touch(econ, p, t);
}

export type Trend = 'up' | 'down' | 'flat';

export interface MarketLine {
  good: GoodId;
  name: string;
  unitMass: number;
  traded: boolean;
  /** Whole units in stock. */
  stock: number;
  eqStock: number;
  /** Price to buy / sell the next unit, credits. */
  buy: number;
  sell: number;
  mid: number;
  /** The bid-ask spread here, as a fraction of mid (0 when not traded). */
  spread: number;
  /** Where the price is heading over the next week, with no further trading. */
  trend: Trend;
  role: 'produces' | 'consumes' | 'trades';
  production: number;
  consumption: number;
  /** Units of it in the player's hold. */
  held: number;
}

export interface MarketView {
  stationId: string;
  name: string;
  t: number;
  kind: StationProfile['kind'];
  lines: MarketLine[];
}

export function marketView(econ: Economy, stationId: string, t: number): MarketView | null {
  const p = stationProfile(econ, stationId);
  if (!p) return null;
  const lines = GOODS.map((g, gi): MarketLine => {
    const gp = p.goods[gi];
    const held = econ.account.hold.find((l) => l.good === g.id)?.units ?? 0;
    const role = gp.affinity > 0.25 ? 'produces' : gp.affinity < -0.25 ? 'consumes' : 'trades';
    if (!gp.traded) {
      return { good: g.id, name: g.name, unitMass: g.unitMass, traded: false, stock: 0, eqStock: 0, buy: 0, sell: 0, mid: 0, spread: 0, trend: 'flat', role, production: 0, consumption: 0, held };
    }
    const c = pricing(p, gi, t);
    const S = stockAt(econ, p, gi, t);
    const mid = midAt(c, S);
    const later = midAt(pricing(p, gi, t + 7 * DAY), stockAt(econ, p, gi, t + 7 * DAY));
    const trend: Trend = later > mid * 1.01 ? 'up' : later < mid * 0.99 ? 'down' : 'flat';
    return {
      good: g.id, name: g.name, unitMass: g.unitMass, traded: true,
      stock: Math.floor(S + 1e-9), eqStock: Math.round(gp.eqStock),
      buy: Math.ceil(mid * (1 + c.spread / 2)), sell: Math.floor(mid * (1 - c.spread / 2)), mid, spread: c.spread,
      trend, role, production: gp.production, consumption: gp.consumption, held,
    };
  });
  return { stationId, name: p.name, t, kind: p.kind, lines };
}

// ------------------------------------------------------------------ trading

export interface TradeResult {
  ok: boolean;
  /** Why not, in words, when ok is false. */
  reason?: string;
  good: GoodId;
  units: number;
  /** Credits paid (buy) or received (sell), whole credits. */
  credits: number;
  /** Average price per unit. */
  perUnit: number;
  /** Credits after the trade (or as they would be). */
  balance: number;
}

const tonnes = (n: number) => (n >= 10 ? n.toFixed(0) : n.toFixed(1));
const cr = (n: number) => `${Math.round(n).toLocaleString('en-GB')} cr`;

export function cargoMass(account: Account): number {
  let m = 0;
  for (const l of account.hold) m += l.units * (goodById(l.good)?.unitMass ?? 0);
  return m;
}

function fail(reason: string, good: GoodId, units: number, balance: number): TradeResult {
  return { ok: false, reason, good, units, credits: 0, perUnit: 0, balance };
}

function prepare(econ: Economy, stationId: string, goodId: string, units: number):
  { p: StationProfile; gi: number; g: Good } | { error: string } {
  const p = stationProfile(econ, stationId);
  if (!p) return { error: 'No market here' };
  const gi = GOOD_INDEX.get(goodId as GoodId);
  if (gi === undefined) return { error: `Unknown goods: ${goodId}` };
  const g = GOODS[gi];
  if (!p.goods[gi].traded) return { error: `${g.name} is not traded at ${p.name}` };
  if (!Number.isInteger(units) || units <= 0) return { error: 'Choose a whole number of units, at least one' };
  return { p, gi, g };
}

function tradeBuy(econ: Economy, stationId: string, goodId: GoodId, units: number, t: number, commit: boolean): TradeResult {
  const acc = econ.account;
  const r = prepare(econ, stationId, goodId, units);
  if ('error' in r) return fail(r.error, goodId, units, acc.credits);
  const { p, gi, g } = r;
  if (g.ore) return fail(`${p.name} buys ${g.name} for its refinery; it sells none`, goodId, units, acc.credits);
  const S = stockAt(econ, p, gi, t);
  const have = Math.floor(S + 1e-9);
  if (units > have) return fail(have > 0 ? `Only ${have} units of ${g.name} in stock` : `${p.name} has no ${g.name} to sell`, goodId, units, acc.credits);
  const free = acc.holdCapacity - cargoMass(acc);
  if (units * g.unitMass > free + 1e-9) {
    const fit = Math.floor((free + 1e-9) / g.unitMass);
    return fail(`The hold has room for ${fit} more units (${tonnes(Math.max(0, free))} t free)`, goodId, units, acc.credits);
  }
  const c = pricing(p, gi, t);
  const cost = Math.ceil(buyCost(c, S, units));
  if (cost > acc.credits) return fail(`That costs ${cr(cost)}; you have ${cr(acc.credits)}`, goodId, units, acc.credits);
  if (commit) {
    const st = touch(econ, p, t);
    st.stock[gi] = Math.max(0, st.stock[gi] - units);
    acc.credits -= cost;
    const lot = acc.hold.find((l) => l.good === goodId);
    if (lot) { lot.units += units; lot.paid += cost; } else acc.hold.push({ good: goodId, units, paid: cost });
  }
  return { ok: true, good: goodId, units, credits: cost, perUnit: cost / units, balance: acc.credits - (commit ? 0 : cost) };
}

function tradeSell(econ: Economy, stationId: string, goodId: GoodId, units: number, t: number, commit: boolean): TradeResult {
  const acc = econ.account;
  const r = prepare(econ, stationId, goodId, units);
  if ('error' in r) return fail(r.error, goodId, units, acc.credits);
  const { p, gi, g } = r;
  const lot = acc.hold.find((l) => l.good === goodId);
  const held = lot?.units ?? 0;
  if (units > held) return fail(held ? `You have only ${held} units of ${g.name}` : `You have no ${g.name} aboard`, goodId, units, acc.credits);
  const S = stockAt(econ, p, gi, t);
  const got = Math.floor(sellRevenue(pricing(p, gi, t), S, units));
  if (commit) {
    const st = touch(econ, p, t);
    st.stock[gi] += units;
    acc.credits += got;
    lot!.paid -= (lot!.paid * units) / lot!.units;
    lot!.units -= units;
    if (lot!.units === 0) acc.hold.splice(acc.hold.indexOf(lot!), 1);
  }
  return { ok: true, good: goodId, units, credits: got, perUnit: got / units, balance: acc.credits + (commit ? 0 : got) };
}

export const quoteBuy = (econ: Economy, stationId: string, goodId: GoodId, units: number, t: number) => tradeBuy(econ, stationId, goodId, units, t, false);
export const buy = (econ: Economy, stationId: string, goodId: GoodId, units: number, t: number) => tradeBuy(econ, stationId, goodId, units, t, true);
export const quoteSell = (econ: Economy, stationId: string, goodId: GoodId, units: number, t: number) => tradeSell(econ, stationId, goodId, units, t, false);
export const sell = (econ: Economy, stationId: string, goodId: GoodId, units: number, t: number) => tradeSell(econ, stationId, goodId, units, t, true);

/** The most units that could be bought now, and what stops more. */
export function maxBuy(econ: Economy, stationId: string, goodId: GoodId, t: number): { units: number; limit: 'stock' | 'hold' | 'credits' | 'none' } {
  const p = stationProfile(econ, stationId);
  const gi = GOOD_INDEX.get(goodId);
  if (!p || gi === undefined || !p.goods[gi].traded || GOODS[gi].ore) return { units: 0, limit: 'none' };
  const g = GOODS[gi], acc = econ.account;
  const S = stockAt(econ, p, gi, t);
  const byStock = Math.floor(S + 1e-9);
  const byHold = Math.max(0, Math.floor((acc.holdCapacity - cargoMass(acc) + 1e-9) / g.unitMass));
  const c = pricing(p, gi, t);
  let lo = 0, hi = Math.min(byStock, byHold);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (Math.ceil(buyCost(c, S, mid)) <= acc.credits) lo = mid; else hi = mid - 1;
  }
  const limit = lo < Math.min(byStock, byHold) ? 'credits' : byStock <= byHold ? 'stock' : 'hold';
  return { units: lo, limit };
}

// ------------------------------------------------------------------ fuel and repairs

export interface FuelQuote {
  ok: boolean;
  reason?: string;
  /** Tanks before and after, fraction by mass. */
  from: number;
  to: number;
  /** ship.dvSpent after filling. */
  dvSpent: number;
  /** Delta-v restored, m/s. */
  dvRestored: number;
  propellantTonnes: number;
  caloricTonnes: number;
  /** Reaction mass bought (off the water market), tonnes: 0 for drives whose reaction mass is thrown in. */
  reactionTonnes: number;
  cost: number;
  /** Cost per km/s restored (0 when nothing is restored). */
  perKms: number;
}

/**
 * Fill the tanks to `fill` (fraction by mass, default full). The caloric is
 * bought off the station's market; the reaction mass is thrown in, or for a
 * slow drive (REACTION_MAX) bought off its water market.
 */
export function fuelQuote(econ: Economy, stationId: string, t: number, tank: Tank, fill = 1, dryMass = PACKET_DRY_MASS): FuelQuote {
  const from = tankFraction(tank), to = Math.max(from, Math.min(1, fill));
  const dvSpent = Math.min(tank.dvSpent, dvSpentAt(tank, to));
  const propellantTonnes = fullPropellant(tank, dryMass) * (to - from);
  const slow = tank.exhaustVelocity <= REACTION_MAX;
  const caloricTonnes = propellantTonnes * caloricFraction(tank.exhaustVelocity);
  const reactionTonnes = slow ? propellantTonnes : 0;
  const base = { from, to, dvSpent, dvRestored: tank.dvSpent - dvSpent, propellantTonnes, caloricTonnes, reactionTonnes, cost: 0, perKms: 0 };
  const p = stationProfile(econ, stationId);
  if (!p) return { ...base, ok: false, reason: 'No fuel here' };
  const gi = GOOD_INDEX.get('caloric')!, wi = GOOD_INDEX.get('water')!;
  if (!p.goods[gi].traded) return { ...base, ok: false, reason: `${p.name} sells no caloric` };
  if (slow && !p.goods[wi].traded) return { ...base, ok: false, reason: `${p.name} sells no reaction mass (no water market)` };
  if (caloricTonnes <= 0 && reactionTonnes <= 0) return { ...base, ok: true };
  const S = stockAt(econ, p, gi, t);
  if (caloricTonnes > S) return { ...base, ok: false, reason: `Only ${tonnes(S)} t of caloric here; that needs ${tonnes(caloricTonnes)} t` };
  let cost = caloricTonnes > 0 ? Math.ceil(buyCost(pricing(p, gi, t), S, caloricTonnes)) : 0;
  if (reactionTonnes > 0) {
    const W = stockAt(econ, p, wi, t);
    if (reactionTonnes > W) return { ...base, ok: false, reason: `Only ${tonnes(W)} t of reaction mass here; that needs ${tonnes(reactionTonnes)} t` };
    cost += Math.ceil(buyCost(pricing(p, wi, t), W, reactionTonnes));
  }
  const q = { ...base, cost, perKms: base.dvRestored > 0 ? cost / (base.dvRestored / 1000) : 0 };
  if (cost > econ.account.credits) return { ...q, ok: false, reason: `Fuel costs ${cr(cost)}; you have ${cr(econ.account.credits)}` };
  return { ...q, ok: true };
}

export function buyFuel(econ: Economy, stationId: string, t: number, tank: Tank, fill = 1, dryMass = PACKET_DRY_MASS): FuelQuote {
  const q = fuelQuote(econ, stationId, t, tank, fill, dryMass);
  if (!q.ok || (q.caloricTonnes <= 0 && q.reactionTonnes <= 0)) return q;
  const p = stationProfile(econ, stationId)!;
  const st = touch(econ, p, t);
  st.stock[GOOD_INDEX.get('caloric')!] -= q.caloricTonnes;
  st.stock[GOOD_INDEX.get('water')!] -= q.reactionTonnes;
  econ.account.credits -= q.cost;
  return q;
}

/** One tank of a two-tank ship (the tender: ship.ts DualDrive): propellant aboard and full, kg, and its drive's exhaust speed, m/s. */
export interface TankLevel { kg: number; fullKg: number; ve: number }
/** What one tank gets: kg before and after, the caloric and reaction mass bought for it, tonnes, and its share of the bill. */
export interface TankFill { fromKg: number; toKg: number; caloricTonnes: number; reactionTonnes: number; cost: number }
export interface DualFuelQuote {
  ok: boolean;
  reason?: string;
  tanks: { wet: TankFill; torch: TankFill };
  caloricTonnes: number;
  reactionTonnes: number;
  cost: number;
}

/**
 * Station fuel for a two-tank ship (the tender), filling BOTH tanks: each
 * full (`step` undefined) or up by `step` of its own capacity. Each tank is
 * priced as fuelQuote prices a drive of its exhaust speed, so a tender pays
 * what a one-tank ship with that drive would:
 *  - the wet tank (hydrogen, 10 km/s, below REACTION_MAX) buys its reaction
 *    mass off the water market tonne for tonne, as the landers' reaction mass
 *    (at a giant's port the water market stands for the giant's hydrogen:
 *    trade.ts PROFILES joveroads), plus its caloric at caloricFraction(10
 *    km/s): a few grams;
 *  - the torch tank (water, 10,000 km/s) buys caloric at 2% of the water's
 *    mass, its reaction mass thrown in, as the Packet's torch.
 * The caloric (and the reaction mass) for both tanks is bought in one lot
 * along the market's price curve; each tank's share of the bill is in
 * proportion to what it takes. commit: the stock falls and the purse pays;
 * the caller fills the tanks (Ship.fillTank) to each toKg.
 */
export function dualFuelQuote(econ: Economy, stationId: string, t: number, tanks: { wet: TankLevel; torch: TankLevel }, step?: number, commit = false): DualFuelQuote {
  const fill = (k: TankLevel): TankFill => {
    const fromKg = Math.max(0, Math.min(k.fullKg, k.kg));
    const toKg = step === undefined ? k.fullKg : Math.min(k.fullKg, fromKg + step * k.fullKg);
    const tn = Math.max(0, toKg - fromKg) / 1000;
    return { fromKg, toKg: Math.max(fromKg, toKg), caloricTonnes: tn * caloricFraction(k.ve), reactionTonnes: k.ve <= REACTION_MAX ? tn : 0, cost: 0 };
  };
  const wet = fill(tanks.wet), torch = fill(tanks.torch);
  const caloricTonnes = wet.caloricTonnes + torch.caloricTonnes, reactionTonnes = wet.reactionTonnes + torch.reactionTonnes;
  const base = { tanks: { wet, torch }, caloricTonnes, reactionTonnes, cost: 0 };
  const p = stationProfile(econ, stationId);
  if (!p) return { ...base, ok: false, reason: 'No fuel here' };
  const gi = GOOD_INDEX.get('caloric')!, wi = GOOD_INDEX.get('water')!;
  if (!p.goods[gi].traded) return { ...base, ok: false, reason: `${p.name} sells no caloric` };
  if (reactionTonnes > 0 && !p.goods[wi].traded) return { ...base, ok: false, reason: `${p.name} sells no reaction mass (no water market)` };
  if (caloricTonnes <= 0 && reactionTonnes <= 0) return { ...base, ok: true };
  const S = stockAt(econ, p, gi, t);
  if (caloricTonnes > S) return { ...base, ok: false, reason: `Only ${tonnes(S)} t of caloric here; that needs ${tonnes(caloricTonnes)} t` };
  const calCost = caloricTonnes > 0 ? buyCost(pricing(p, gi, t), S, caloricTonnes) : 0;
  let resCost = 0;
  if (reactionTonnes > 0) {
    const W = stockAt(econ, p, wi, t);
    if (reactionTonnes > W) return { ...base, ok: false, reason: `Only ${tonnes(W)} t of reaction mass here; that needs ${tonnes(reactionTonnes)} t` };
    resCost = buyCost(pricing(p, wi, t), W, reactionTonnes);
  }
  const share = (f: TankFill) =>
    (caloricTonnes > 0 ? (calCost * f.caloricTonnes) / caloricTonnes : 0) + (reactionTonnes > 0 ? (resCost * f.reactionTonnes) / reactionTonnes : 0);
  const cost = Math.ceil(calCost) + Math.ceil(resCost);
  wet.cost = Math.round(share(wet));
  torch.cost = cost - wet.cost;
  const q = { ...base, cost };
  if (cost > econ.account.credits) return { ...q, ok: false, reason: `Fuel costs ${cr(cost)}; you have ${cr(econ.account.credits)}` };
  if (commit) {
    const st = touch(econ, p, t);
    st.stock[gi] -= caloricTonnes;
    st.stock[wi] -= reactionTonnes;
    econ.account.credits -= cost;
  }
  return { ...q, ok: true };
}

/** Buying water into a ship's lander tanks (sim/shipclass.ts landerWater). */
export interface WaterQuote {
  ok: boolean;
  reason?: string;
  /** Tanks before and after, tonnes, and their capacity. */
  from: number;
  to: number;
  capacity: number;
  /** Water bought, tonnes, and its cost. */
  tonnes: number;
  cost: number;
}

/**
 * Fill a ship's lander water tanks from `level` up to `target` tonnes (at
 * most `capacity`) off the station's Water & Volatiles market, at its buy
 * price as stock goes (the same curve as the market and fuel): the stock
 * falls and the purse pays, like any purchase, but the water goes into the
 * tanks, not the hold. commit false: just quote. The caller keeps the level.
 */
export function landerWaterQuote(econ: Economy, stationId: string, t: number, level: number, capacity: number, target = capacity, commit = false): WaterQuote {
  const from = Math.max(0, level), to = Math.max(from, Math.min(capacity, target));
  const base = { from, to, capacity, tonnes: to - from, cost: 0 };
  if (!(capacity > 0)) return { ...base, ok: false, reason: 'She has no lander water tanks' };
  if (to - from < 1e-6) return { ...base, ok: false, reason: 'Lander water tanks are full' };
  const p = stationProfile(econ, stationId);
  if (!p) return { ...base, ok: false, reason: 'No market here' };
  const wi = GOOD_INDEX.get('water')!;
  if (!p.goods[wi].traded) return { ...base, ok: false, reason: `${p.name} sells no water` };
  const W = stockAt(econ, p, wi, t);
  if (base.tonnes > W) return { ...base, ok: false, reason: `Only ${tonnes(W)} t of water here; that needs ${tonnes(base.tonnes)} t` };
  const cost = Math.ceil(buyCost(pricing(p, wi, t), W, base.tonnes));
  if (cost > econ.account.credits) return { ...base, cost, ok: false, reason: `That water costs ${cr(cost)}; you have ${cr(econ.account.credits)}` };
  if (commit) {
    const st = touch(econ, p, t);
    st.stock[wi] = Math.max(0, st.stock[wi] - base.tonnes);
    econ.account.credits -= cost;
  }
  return { ...base, cost, ok: true };
}

/**
 * Pump `tonnes` of a whaler's bulk water (her water tanks, not the hold) into
 * a station's Water & Volatiles market, at its sell price as stock goes (the
 * same curve as selling from the hold: a big load floods the market and the
 * price falls with it). Until the bulk works price of docs/harvester.md H6.
 * commit false: just quote. The caller lowers her tanks by `tonnes`.
 */
export function bulkWaterSale(econ: Economy, stationId: string, t: number, tonnes: number, commit = false): { ok: boolean; reason?: string; tonnes: number; credits: number } {
  const q = Math.floor(Math.max(0, tonnes));
  if (q < 1) return { ok: false, reason: 'No water in her tanks', tonnes: 0, credits: 0 };
  const p = stationProfile(econ, stationId);
  if (!p) return { ok: false, reason: 'No market here', tonnes: 0, credits: 0 };
  const wi = GOOD_INDEX.get('water')!;
  if (!p.goods[wi].traded) return { ok: false, reason: `${p.name} buys no water`, tonnes: 0, credits: 0 };
  const S = stockAt(econ, p, wi, t);
  const got = Math.floor(sellRevenue(pricing(p, wi, t), S, q));
  if (commit) {
    const st = touch(econ, p, t);
    st.stock[wi] += q;
    econ.account.credits += got;
  }
  return { ok: true, tonnes: q, credits: got };
}

// ------------------------------------------------------------------ hands

/**
 * Signing on one hand at a station or base with a market, credits: the
 * agent's fee, a bounty, and a month's advance on wages. THE OWNER'S KNOB:
 * change this one figure to make crews dearer or cheaper. Set against the
 * game's prices (ships 300,000-2,400,000 cr, a full repair of a Packet some
 * tens of thousands), crewing a Packet from nothing (5 of her 12 to sail)
 * costs about 10,000 cr, a privateer prize (16 of 40) about 32,000.
 */
export const SIGN_ON_FEE = 2000;

/**
 * The fee per hand at a station: SIGN_ON_FEE scaled by how developed it is
 * (StationProfile.dev, 0..1): the big ports, with more people looking for a
 * berth, a little cheaper (x0.8 at the most developed), the frontier dearer
 * (x1.2 at the least). Whole credits.
 */
export function signOnFee(econ: Economy, stationId: string): number {
  const dev = stationProfile(econ, stationId)?.dev ?? 0.5;
  return Math.round(SIGN_ON_FEE * (1.2 - 0.4 * Math.min(1, Math.max(0, dev))));
}

export interface RepairQuote {
  ok: boolean;
  reason?: string;
  /** Hull percent to be restored. */
  percent: number;
  perPercent: number;
  cost: number;
  /** ship.hull after the repair. */
  hull: number;
}

/**
 * Repairs to hull `toHull` (0..1). Each percent of hull takes 0.6 t of refined
 * metal and 0.1 t of machinery at local mid prices, plus 30 cr of yard labour
 * (half again aboard a carrier, whose yard is a workshop): about 117 cr a
 * percent at a balanced market.
 */
export function repairQuote(econ: Economy, stationId: string, t: number, hull: number, toHull = 1): RepairQuote {
  const percent = Math.max(0, Math.round((Math.min(1, toHull) - hull) * 1000) / 10);
  const p = stationProfile(econ, stationId);
  if (!p) return { ok: false, reason: 'No yard here', percent, perPercent: 0, cost: 0, hull };
  const mid = (id: GoodId) => {
    const gi = GOOD_INDEX.get(id)!;
    return p.goods[gi].traded ? midAt(pricing(p, gi, t), stockAt(econ, p, gi, t)) : GOODS[gi].base * 1.5;
  };
  const perPercent = (0.6 * mid('alloys') + 0.1 * mid('machinery') + 30) * (p.kind === 'carrier' ? 1.5 : 1);
  const cost = Math.ceil(percent * perPercent);
  const after = Math.max(hull, Math.min(1, toHull));
  if (cost > econ.account.credits) {
    return { ok: false, reason: `Repairs cost ${cr(cost)}; you have ${cr(econ.account.credits)}`, percent, perPercent, cost, hull };
  }
  return { ok: true, percent, perPercent, cost, hull: after };
}

export function buyRepair(econ: Economy, stationId: string, t: number, hull: number, toHull = 1): RepairQuote {
  const q = repairQuote(econ, stationId, t, hull, toHull);
  if (q.ok) econ.account.credits -= q.cost;
  return q;
}

/** Repairing one part (sim/damage.ts) to sound: the hull figure it restores, at the yard's rate per percent. */
export interface PartRepairQuote extends RepairQuote {
  part: SubId;
  /** The part's condition before and after. */
  from: number;
  to: number;
}

/**
 * Repair one part to full: priced on repairQuote's rate per percent of hull
 * for the hull figure the part restores (its weight times its damage), so the
 * parts one by one cost what a full repair does. Not on a carrier: a
 * chandlery patches the hull, only a yard (a developed station's) rebuilds a part.
 */
export function partRepairQuote(econ: Economy, stationId: string, t: number, parts: Conditions, part: SubId): PartRepairQuote {
  const base = repairQuote(econ, stationId, t, hullOf(parts), 1);
  const from = parts[part];
  const percent = Math.round(partRepairHull(parts, part) * 1000) / 10;
  const out: PartRepairQuote = { ...base, part, from, to: 1, percent, cost: 0, hull: hullOf(parts) };
  if (!base.perPercent) return { ...out, ok: false, reason: base.reason ?? 'No yard here' };
  if (stationProfile(econ, stationId)?.kind === 'carrier') return { ...out, ok: false, reason: 'A carrier\'s workshop patches hulls; only a station\'s yard rebuilds a part' };
  if (from >= 1) return { ...out, ok: true, cost: 0, to: from };
  const cost = partRepairCost(parts, part, base.perPercent);
  const after = hullOf(parts) + partRepairHull(parts, part);
  if (cost > econ.account.credits) return { ...out, ok: false, cost, reason: `Repairing the ${SUB_NAMES[part].toLowerCase()} costs ${cr(cost)}; you have ${cr(econ.account.credits)}` };
  return { ...out, ok: true, cost, hull: Math.min(1, after) };
}

/** Repair one part to full (parts changed in place) and pay for it. */
export function buyPartRepair(econ: Economy, stationId: string, t: number, parts: Conditions, part: SubId): PartRepairQuote {
  const q = partRepairQuote(econ, stationId, t, parts, part);
  if (q.ok && q.cost > 0) {
    econ.account.credits -= q.cost;
    parts[part] = 1;
  }
  return q;
}

// ------------------------------------------------------------------ account and hints

export interface AccountSummary {
  credits: number;
  holdCapacity: number;
  holdUsed: number;
  holdFree: number;
  lots: { good: GoodId; name: string; units: number; tonnes: number; paid: number; avgPaid: number; value?: number }[];
  /** What the hold would fetch at stationId now (sold lot by lot), if a station was given. */
  cargoValue?: number;
}

export function accountSummary(econ: Economy, t?: number, stationId?: string): AccountSummary {
  const acc = econ.account;
  const used = cargoMass(acc);
  let cargoValue: number | undefined;
  const lots = acc.hold.map((l) => {
    const g = goodById(l.good)!;
    let value: number | undefined;
    if (stationId !== undefined && t !== undefined) {
      const q = quoteSell(econ, stationId, l.good, l.units, t);
      value = q.ok ? q.credits : 0;
      cargoValue = (cargoValue ?? 0) + value;
    }
    return { good: l.good, name: g.name, units: l.units, tonnes: l.units * g.unitMass, paid: l.paid, avgPaid: l.paid / l.units, value };
  });
  return { credits: acc.credits, holdCapacity: acc.holdCapacity, holdUsed: used, holdFree: acc.holdCapacity - used, lots, cargoValue };
}

export interface SellHint {
  good: GoodId;
  name: string;
  stationId: string;
  stationName: string;
  units: number;
  /** Credits for selling all held units there at time t. */
  revenue: number;
  /** revenue minus what was paid. */
  gain: number;
}

/** For each good in the hold, the station (of those listed) that pays most for all of it now; best gains first. */
export function bestSells(econ: Economy, stationIds: readonly string[], t: number, limit = 3): SellHint[] {
  const out: SellHint[] = [];
  for (const l of econ.account.hold) {
    let best: SellHint | null = null;
    for (const id of stationIds) {
      const q = quoteSell(econ, id, l.good, l.units, t);
      if (!q.ok) continue;
      if (!best || q.credits > best.revenue) {
        best = { good: l.good, name: goodById(l.good)!.name, stationId: id, stationName: stationProfile(econ, id)!.name, units: l.units, revenue: q.credits, gain: q.credits - Math.round(l.paid) };
      }
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.gain - a.gain).slice(0, limit);
}

/**
 * Suggested effect of cargo on the ship (not wired into ship.ts). Tanks hold
 * a fixed mass of propellant, sized so the empty, unladen Packet gets
 * dvCapacity; cargo makes every tonne of it worth less:
 *   dvCapacity' = ve ln((dry + cargo + P_full) / (dry + cargo))
 * The drive's thrust is sized for 1 g with full tanks and an empty hold, so
 * the most it can give laden with full tanks is accel * (dry + P_full) / (dry + cargo + P_full).
 */
export function loadedPerformance(cargoTonnes: number, tank: Tank = PACKET_TANK, dryMass = PACKET_DRY_MASS): { dvCapacity: number; accelFactor: number } {
  const P = fullPropellant(tank, dryMass);
  const m = dryMass + Math.max(0, cargoTonnes);
  return { dvCapacity: tank.exhaustVelocity * Math.log((m + P) / m), accelFactor: (dryMass + P) / (m + P) };
}

// ------------------------------------------------------------------ planning

/**
 * Propellant burned by a trip of `dv` (m/s) by the Packet carrying cargoTonnes,
 * starting with the tanks at startFill (by mass): rocket equation on the whole ship.
 */
export function tripFuel(dv: number, cargoTonnes: number, tank: Tank = PACKET_TANK, startFill = 1): { propellantTonnes: number; caloricTonnes: number } {
  const m0 = PACKET_DRY_MASS + cargoTonnes + fullPropellant(tank) * startFill;
  const propellantTonnes = m0 * -Math.expm1(-dv / tank.exhaustVelocity);
  return { propellantTonnes, caloricTonnes: propellantTonnes * CALORIC_FRACTION };
}

/** Cost to buy `caloricTonnes` of caloric at a station now (Infinity if it has none or too little). */
export function caloricCost(econ: Economy, stationId: string, t: number, caloricTonnes: number): number {
  const p = stationProfile(econ, stationId);
  const gi = GOOD_INDEX.get('caloric')!;
  if (!p || !p.goods[gi].traded) return Infinity;
  const S = stockAt(econ, p, gi, t);
  if (caloricTonnes > S) return Infinity;
  return Math.ceil(buyCost(pricing(p, gi, t), S, caloricTonnes));
}

/** An Indiaman's rates: credits per tonne per c of proper delta-v she must spend carrying it. */
export const BERTH_RATE = 3; // halved at the owner's request (2026-12-12): a first crossing within a new game's purse
export const FREIGHT_RATE = 50;

/**
 * A berth on a carrier between stars, `distance` metres, at 1 g, cruising at
 * no more than `cruise` of light speed (1 = flat out, flip at the midpoint).
 * The fare is her caloric bill shared out: the berthed ship pays BERTH_RATE
 * per tonne (dry) and its cargo FREIGHT_RATE per tonne (freight is dearer:
 * the carrier must stow and insure it), each per c of proper delta-v.
 */
export function carrierPassage(distance: number, cruise: number, cargoTonnes: number, shipTonnes = PACKET_DRY_MASS):
  { dvProper: number; home: number; ship: number; peak: number; berth: number; freight: number; cost: number } {
  const x = distance / 2;
  const phiMax = Math.acosh(1 + (G0 * x) / (C * C));
  const phi = Math.min(phiMax, Math.atanh(Math.min(cruise, 0.999999)));
  const dvProper = 2 * C * phi;
  const ta = (C * Math.sinh(phi)) / G0, tauA = (C * phi) / G0, da = ((C * C) / G0) * (Math.cosh(phi) - 1);
  const v = C * Math.tanh(phi), gamma = Math.cosh(phi);
  const coast = Math.max(0, distance - 2 * da);
  const home = 2 * ta + (coast > 0 ? coast / v : 0);
  const ship = 2 * tauA + (coast > 0 ? coast / v / gamma : 0);
  const berth = Math.ceil(BERTH_RATE * shipTonnes * (dvProper / C));
  const freight = Math.ceil(FREIGHT_RATE * cargoTonnes * (dvProper / C));
  return { dvProper, home, ship, peak: v / C, berth, freight, cost: berth + freight };
}

/** Light-time from a station's system to Sol's, seconds: how stale its news is at home. */
export function newsDelay(econ: Economy, stationId: string): number {
  const s = econ.sites.get(stationId);
  return s ? (s.distancePc * PARSEC_LY * LIGHT_YEAR) / C : 0;
}

export interface Route {
  from: string;
  to: string;
  /** When the cargo is bought, and sold. */
  tBuy: number;
  tSell: number;
  cargo: { good: GoodId; units: number }[];
  /** Fuel or passage for the trip, credits. */
  fuelCost?: number;
  /**
   * The destination's prices as known when planning: drift is evaluated at
   * this time instead of tSell (stock is still relaxed to tSell). For a far
   * star, pass tBuy - newsDelay(to).
   */
  knownAt?: number;
}

export interface RouteEstimate {
  ok: boolean;
  reason?: string;
  lines: { good: GoodId; units: number; cost: number; revenue: number; profit: number }[];
  cost: number;
  revenue: number;
  fuelCost: number;
  profit: number;
}

function sellPricing(econ: Economy, p: StationProfile, gi: number, tSell: number, knownAt?: number) {
  const c = pricing(p, gi, knownAt ?? tSell);
  return { c, S: stockAt(econ, p, gi, tSell) };
}

/** Profit for a cargo bought at `from` and sold at `to`, ignoring credits and hold (check those with quoteBuy). */
export function estimateRoute(econ: Economy, r: Route): RouteEstimate {
  const pf = stationProfile(econ, r.from), pt = stationProfile(econ, r.to);
  const fuelCost = r.fuelCost ?? 0;
  const empty = { lines: [], cost: 0, revenue: 0, fuelCost, profit: -fuelCost };
  if (!pf || !pt) return { ...empty, ok: false, reason: 'Unknown station' };
  const lines: RouteEstimate['lines'] = [];
  for (const { good, units } of r.cargo) {
    const gi = GOOD_INDEX.get(good);
    if (gi === undefined || !pf.goods[gi].traded || !pt.goods[gi].traded || GOODS[gi].ore) return { ...empty, ok: false, reason: `${goodById(good)?.name ?? good} is not traded at both ends` };
    const Sb = stockAt(econ, pf, gi, r.tBuy);
    if (units > Sb) return { ...empty, ok: false, reason: `Only ${Math.floor(Sb)} units of ${GOODS[gi].name} at ${pf.name}` };
    const cost = Math.ceil(buyCost(pricing(pf, gi, r.tBuy), Sb, units));
    const { c, S } = sellPricing(econ, pt, gi, r.tSell, r.knownAt);
    const revenue = Math.floor(sellRevenue(c, S, units));
    lines.push({ good, units, cost, revenue, profit: revenue - cost });
  }
  const cost = lines.reduce((s, l) => s + l.cost, 0), revenue = lines.reduce((s, l) => s + l.revenue, 0);
  return { ok: true, lines, cost, revenue, fuelCost, profit: revenue - cost - fuelCost };
}

export interface TradeIdea {
  good: GoodId;
  name: string;
  units: number;
  tonnes: number;
  cost: number;
  revenue: number;
  profit: number;
}

/**
 * The best single-good cargo of each good from `from` to `to`, sized for most
 * profit within the credits and hold given (default: the account's), best first.
 */
export function bestTrades(econ: Economy, from: string, to: string, tBuy: number, tSell: number,
  opts: { credits?: number; holdTonnes?: number; knownAt?: number; limit?: number } = {}): TradeIdea[] {
  const pf = stationProfile(econ, from), pt = stationProfile(econ, to);
  if (!pf || !pt) return [];
  const credits = opts.credits ?? econ.account.credits;
  const hold = opts.holdTonnes ?? econ.account.holdCapacity - cargoMass(econ.account);
  const out: TradeIdea[] = [];
  GOODS.forEach((g, gi) => {
    if (!pf.goods[gi].traded || !pt.goods[gi].traded || g.ore) return;
    const cb = pricing(pf, gi, tBuy), Sb = stockAt(econ, pf, gi, tBuy);
    const { c: cs, S: Ss } = sellPricing(econ, pt, gi, tSell, opts.knownAt);
    const cost = (q: number) => Math.ceil(buyCost(cb, Sb, q));
    const profit = (q: number) => Math.floor(sellRevenue(cs, Ss, q)) - cost(q);
    let hi = Math.min(Math.floor(Sb), Math.floor((hold + 1e-9) / g.unitMass));
    if (hi <= 0) return;
    if (cost(hi) > credits) {
      let lo = 0;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cost(m) <= credits) lo = m; else hi = m - 1; }
    }
    // Profit is concave in q: ternary search on whole units.
    let a = 0, b = hi;
    while (b - a > 2) {
      const m1 = a + Math.floor((b - a) / 3), m2 = b - Math.floor((b - a) / 3);
      if (profit(m1) < profit(m2)) a = m1 + 1; else b = m2 - 1;
    }
    let q = a;
    for (let k = a + 1; k <= b; k++) if (profit(k) > profit(q)) q = k;
    if (q <= 0 || profit(q) <= 0) return;
    out.push({ good: g.id, name: g.name, units: q, tonnes: q * g.unitMass, cost: cost(q), revenue: profit(q) + cost(q), profit: profit(q) });
  });
  return out.sort((x, y) => y.profit - x.profit).slice(0, opts.limit ?? out.length);
}

// ------------------------------------------------------------------ other ships

/**
 * A station's list prices for a good at t: buy and sell with its stock at
 * equilibrium, as the shipping news prints them. Other ships' masters
 * (src/sim/traffic.ts) choose cargo from these, so their choices depend on
 * the clock alone, never on what anyone has bought. Null if not traded there.
 */
export function listPrice(econ: Economy, stationId: string, goodId: GoodId, t: number): { buy: number; sell: number; eqStock: number } | null {
  const p = stationProfile(econ, stationId);
  const gi = GOOD_INDEX.get(goodId);
  if (!p || gi === undefined || !p.goods[gi].traded) return null;
  const c = pricing(p, gi, t);
  return { buy: c.peq * (1 + c.spread / 2), sell: c.peq * (1 - c.spread / 2), eqStock: c.seq };
}

/**
 * Stock moved by a ship that is not the player's: no credits, no hold. A
 * positive `units` is a delivery, a negative one a loading, which takes at
 * most `takeFrac` of the stock there. Done at time t, which may lie before
 * the market was last brought up to date (the queue of other ships' events
 * running behind the clock): the change is then decayed to that time as the
 * market would have relaxed it, so the result does not depend on when it is
 * applied. Returns the units actually moved (signed).
 */
export function shipTraffic(econ: Economy, stationId: string, goodId: GoodId, units: number, t: number, takeFrac = 0.5): number {
  const p = stationProfile(econ, stationId);
  const gi = GOOD_INDEX.get(goodId);
  if (!p || gi === undefined || !p.goods[gi].traded || !(units !== 0)) return 0;
  let st = econ.markets.get(p.id);
  if (!st || t >= st.t) st = touch(econ, p, t);
  const seq = p.goods[gi].eqStock, tau = GOODS[gi].tauDays * DAY;
  if (!Number.isFinite(st.stock[gi])) st.stock[gi] = stockAt(econ, p, gi, st.t);
  const lag = Math.max(0, st.t - t);
  // The stock at t, wound back from the stored time (nothing else has moved it in between).
  const S = lag > 0 ? seq + (st.stock[gi] - seq) * Math.exp(lag / tau) : st.stock[gi];
  const moved = units > 0 ? units : -Math.min(-units, Math.max(0, takeFrac * S));
  st.stock[gi] = Math.max(0, st.stock[gi] + moved * Math.exp(-lag / tau));
  return moved;
}

// ------------------------------------------------------------------ saving

export const ECONOMY_VERSION = 1;

export interface EconomySnapshot {
  version: number;
  account: { credits: number; holdCapacity: number; hold: { good: string; units: number; paid: number }[]; gear?: string | null; grapple?: string | null };
  markets: Record<string, { t: number; stock: Record<string, number> }>;
}

export function snapshot(econ: Economy): EconomySnapshot {
  const markets: EconomySnapshot['markets'] = {};
  for (const [id, st] of econ.markets) {
    const stock: Record<string, number> = {};
    GOODS.forEach((g, gi) => (stock[g.id] = st.stock[gi]));
    markets[id] = { t: st.t, stock };
  }
  const a = econ.account;
  return { version: ECONOMY_VERSION, account: { credits: a.credits, holdCapacity: a.holdCapacity, hold: a.hold.map((l) => ({ ...l })), ...(a.gear ? { gear: a.gear } : {}), ...(a.grapple ? { grapple: a.grapple } : {}) }, markets };
}

/**
 * Rebuild an economy from a snapshot. Unknown goods are dropped; goods added
 * since the save start at equilibrium (stored as NaN). Generated systems' sites must be added
 * again with addSites; stored market state waits for them.
 */
export function restore(snap: EconomySnapshot): Economy {
  if (!snap || snap.version !== ECONOMY_VERSION) throw new Error(`Unsupported economy save version ${snap?.version}`);
  const hold = snap.account.hold.filter((l) => goodById(l.good) && l.units > 0).map((l) => ({ good: l.good as GoodId, units: l.units, paid: l.paid }));
  const gear = typeof snap.account.gear === 'string' ? snap.account.gear : null; // older saves: none fitted
  const grapple = typeof snap.account.grapple === 'string' ? snap.account.grapple : null; // older saves: none fitted
  const econ = createEconomy({ credits: snap.account.credits, holdCapacity: snap.account.holdCapacity, hold, gear, grapple });
  for (const [id, m] of Object.entries(snap.markets)) {
    econ.markets.set(id, { t: m.t, stock: GOODS.map((g) => (typeof m.stock[g.id] === 'number' ? m.stock[g.id] : NaN)) });
  }
  return econ;
}
