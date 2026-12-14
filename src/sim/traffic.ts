// Other ships (NPCs, docs/npcs.md stage N1): Sol's traffic as voyage records
// that move the markets. Pure, DOM-free, deterministic.
//
// About 400 named ships (liners, tramps, packets, miners, hoys, cutters,
// ferries), each on a timetable that is a pure function of the fleet's seed
// and the clock:
//  - Her time is cut into slots of fixed length (sized for her longest
//    passage) from a seeded phase. In slot n she lies at port P(n) for a
//    seeded spell, then sails to P(n+1), arriving before the slot ends. A
//    liner's P(n) runs round her route; a tramp's is drawn from her beat (and
//    she may lie over a slot where she is); a miner alternates refinery and
//    workings.
//  - Each passage is a voyage record (src/sim/legestimate.ts): departure,
//    arrival, delta-v, and a path of Kepler arcs and powered legs, so where
//    she is at any moment is worked out, never stepped. Nothing needs her
//    history: on a new game or a load the fleet is simply there, mid-voyage.
//  - Her cargo is decided from the price lists at departure (trade.ts
//    listPrice: the clock's prices with stock at equilibrium), so it too
//    depends only on the seed and the clock.
//
// The markets: one queue of events (departures and arrivals) in strict time
// order, whatever the frame or warp. A departure loads her cargo and the
// caloric she burns from the port's market; an arrival lands it. They move
// stock only (trade.ts shipTraffic), on top of today's model, whose
// relaxation pulls every market back to its equilibrium; prices are never set
// by NPCs (the owner's answer, 2026-12-12). Since cargo depends on the clock
// alone, the same events at the same times give the same markets at x10 and
// at x10,000,000: only the player's own trades make histories differ.
//
// Saved: the seed and the time up to which events are applied (and, later,
// ships the player has dealt with). Everything else is derived.
//
// Simplifications for this stage (N2 flies ships near the player properly):
// a ship on the ground stands at the mean radius of her world; her cargo is
// what she planned to carry even if the port ran short (the shortfall is
// counted; the caps keep it rare); fuel is bought at departure, not tracked.
import { vec3, type Vec3 } from './kepler';
import type { Body, System } from './system';
import { airSeverity } from './worldground';
import type { SurfaceSite } from './surface';
import { CALORIC_FRACTION, GOODS, goodById, listPrice, shipTraffic, type Economy, type GoodId } from './trade';

const GOOD_INDEX = new Map(GOODS.map((g, i) => [g.id, i]));
import { NPC_CLASSES, burnsCaloric, npcTripFuel, type NpcClassId, type NpcRole } from './npcclass';
import { burning, homeOf, pointIn, segPos, stateIn, voyagePath, voyageTiming, type Port, type Seg, type Timing, type VoyageMode } from './legestimate';

const DAY = 86400;
const YEAR = 365.25 * DAY;

// ------------------------------------------------------------------ seeded chance

function mix(...parts: number[]): number {
  let h = 0x9e3779b9;
  for (const p of parts) {
    h = Math.imul(h ^ (p | 0), 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return h >>> 0;
}
/** Uniform in [0, 1) from integer parts. */
const u01 = (...parts: number[]) => mix(...parts) / 4294967296;

// ------------------------------------------------------------------ ports

/** Mining workings: where miners dig and hoys fill their containers. Rock type gives the ore. */
const WORKINGS: { id: string; body: string; name: string; lat: number; lon: number; ore: GoodId }[] = [
  { id: 'w-moon-1', body: 'moon', name: 'Mare Nubium workings', lat: -12, lon: -18, ore: 'stonyore' },
  { id: 'w-moon-2', body: 'moon', name: 'Mare Fecunditatis workings', lat: -4, lon: 48, ore: 'stonyore' },
  { id: 'w-moon-ice', body: 'moon', name: 'Shackleton ice traps', lat: -88, lon: 20, ore: 'water' },
  { id: 'w-mars-1', body: 'mars', name: 'Amazonis workings', lat: 6, lon: -160, ore: 'stonyore' },
  { id: 'w-psyche', body: 'psyche', name: 'Psyche workings', lat: 10, lon: 30, ore: 'metalore' },
  { id: 'w-vesta', body: 'vesta', name: 'Vesta workings', lat: -20, lon: 100, ore: 'stonyore' },
  { id: 'w-juno', body: 'juno', name: 'Juno workings', lat: 5, lon: -60, ore: 'stonyore' },
  { id: 'w-pallas', body: 'pallas', name: 'Pallas workings', lat: 15, lon: 200, ore: 'carbonore' },
  { id: 'w-ceres', body: 'ceres', name: 'Occator workings', lat: 20, lon: 240, ore: 'carbonore' },
];
const ORE_AT = new Map(WORKINGS.map((w) => [w.id, w.ore]));

/**
 * Sol's ports for the traffic: the stations (not the carriers, which sail),
 * the bases on the ground (`bases`: Midbay Hard and the generated ones,
 * worldground.ts systemSites), and the mining workings.
 */
export function solPorts(sys: System, bases: readonly SurfaceSite[]): Port[] {
  const out: Port[] = [];
  for (const id of ['highdock', 'tranquil', 'marsroads']) {
    if (!sys.has(id)) continue;
    const b = sys.get(id);
    out.push({ id, name: b.def.name, kind: 'station', body: b, lat: 0, lon: 0, ground: 0, market: id });
  }
  for (const s of bases) {
    if (!sys.has(s.body)) continue;
    // Bases under fast thick air (Earth's) are served by lighters, not by the system's traffic.
    if (airSeverity(sys.get(s.body).def) === 'thick') continue;
    out.push({
      id: s.id, name: s.name, kind: 'surface', body: sys.get(s.body), lat: s.lat, lon: s.lon, ground: s.groundRadius, market: s.id,
      pads: s.pads.map((p) => ({ east: p.east, north: p.north, radius: p.radius })),
    });
  }
  for (const w of WORKINGS) {
    if (!sys.has(w.body)) continue;
    const b = sys.get(w.body);
    out.push({ id: w.id, name: w.name, kind: 'site', body: b, lat: w.lat, lon: w.lon, ground: b.def.radius, market: null });
  }
  return out;
}

// ------------------------------------------------------------------ the fleet

/** Owners: carrying lines and services. Plain, invented names. */
export const LINES = {
  cislunar: 'Cislunar Carrying Company',
  inner: 'Inner Planets Line',
  belt: 'Belt and Jovian Line',
  packet: 'General Packet Office',
  guild: "Miners' Guild",
  towing: 'Ceres Towing Company',
  tranquil: 'Tranquil Lighterage',
  fairlead: 'Fairlead Lighterage',
  revenue: 'Revenue Service',
  free: 'Independent',
} as const;
export type LineId = keyof typeof LINES;

interface Group {
  n: number;
  cls: NpcClassId;
  role: NpcRole;
  line: LineId;
  /** Ports by id: the route sailed in turn, or the beat drawn from. */
  ports: string[];
  beat?: boolean;
  /** 'local' hops are taken where both ends share a world; otherwise this. 'mixed': fast or economy by the ship. */
  mode: VoyageMode | 'mixed';
  /** Days in port: at stations and bases, and at workings. */
  dwell: [number, number];
  dig?: [number, number];
  /** Share of the class's push used (a liner does not hurry). */
  push?: number;
}

const FAIRLEAD = 'mars-b1', KEELSON = 'ceres-b1', SHOAL = 'callisto-b1';

/** Sol's fleet: 400 ships. Every group is a fixed share; names, phases and choices come from the seed. */
export const SOL_GROUPS: Group[] = [
  // Liners: scheduled freight, 100.
  { n: 16, cls: 'transport', role: 'liner', line: 'inner', ports: ['highdock', 'marsroads'], mode: 'economy', dwell: [4, 12] },
  { n: 20, cls: 'transport', role: 'liner', line: 'cislunar', ports: ['highdock', 'tranquil'], mode: 'economy', dwell: [2, 6] },
  { n: 10, cls: 'transport', role: 'liner', line: 'inner', ports: ['tranquil', 'marsroads'], mode: 'economy', dwell: [4, 12] },
  { n: 14, cls: 'brig', role: 'liner', line: 'inner', ports: ['highdock', 'marsroads'], mode: 'economy', dwell: [3, 9] },
  { n: 6, cls: 'brig', role: 'liner', line: 'cislunar', ports: ['highdock', 'tranquil'], mode: 'economy', dwell: [2, 5] },
  { n: 6, cls: 'brig', role: 'liner', line: 'inner', ports: ['tranquil', 'marsroads'], mode: 'economy', dwell: [3, 9] },
  { n: 10, cls: 'brig', role: 'liner', line: 'belt', ports: ['marsroads', KEELSON], mode: 'economy', dwell: [3, 9] },
  { n: 8, cls: 'brig', role: 'liner', line: 'belt', ports: ['highdock', KEELSON], mode: 'economy', dwell: [3, 9] },
  { n: 6, cls: 'brig', role: 'liner', line: 'belt', ports: ['highdock', SHOAL], mode: 'economy', dwell: [5, 15] },
  { n: 4, cls: 'brig', role: 'liner', line: 'belt', ports: ['marsroads', SHOAL], mode: 'economy', dwell: [5, 15] },
  // Tramps: free traders, 60.
  { n: 20, cls: 'brig', role: 'tramp', line: 'free', ports: ['highdock', 'tranquil', 'marsroads', KEELSON], beat: true, mode: 'economy', dwell: [2, 10] },
  { n: 30, cls: 'sloop', role: 'tramp', line: 'free', ports: ['highdock', 'tranquil', 'midbay', 'marsroads'], beat: true, mode: 'mixed', dwell: [1, 6] },
  { n: 10, cls: 'packet', role: 'tramp', line: 'free', ports: ['highdock', 'tranquil', 'midbay', 'marsroads', FAIRLEAD], beat: true, mode: 'economy', dwell: [2, 8] },
  // Packets: passengers and mail on fast legs, 30.
  { n: 10, cls: 'packet', role: 'packet', line: 'packet', ports: ['highdock', 'marsroads'], mode: 'fast', dwell: [1, 4], push: 0.3 },
  { n: 6, cls: 'packet', role: 'packet', line: 'packet', ports: ['highdock', 'tranquil'], mode: 'fast', dwell: [0.5, 2], push: 0.3 },
  { n: 4, cls: 'packet', role: 'packet', line: 'packet', ports: ['highdock', KEELSON], mode: 'fast', dwell: [1, 4], push: 0.3 },
  { n: 4, cls: 'packet', role: 'packet', line: 'packet', ports: ['marsroads', KEELSON], mode: 'fast', dwell: [1, 4], push: 0.3 },
  { n: 3, cls: 'packet', role: 'packet', line: 'packet', ports: ['highdock', SHOAL], mode: 'fast', dwell: [2, 6], push: 0.3 },
  { n: 3, cls: 'packet', role: 'packet', line: 'packet', ports: ['tranquil', 'marsroads'], mode: 'fast', dwell: [1, 4], push: 0.3 },
  // Miners: Packets with mining gear, 40.
  { n: 8, cls: 'packet', role: 'miner', line: 'guild', ports: ['tranquil', 'w-moon-1'], mode: 'local', dwell: [1, 3], dig: [8, 24] },
  { n: 6, cls: 'packet', role: 'miner', line: 'guild', ports: ['tranquil', 'w-moon-2'], mode: 'local', dwell: [1, 3], dig: [8, 24] },
  { n: 10, cls: 'packet', role: 'miner', line: 'guild', ports: ['marsroads', 'w-mars-1'], mode: 'local', dwell: [1, 3], dig: [10, 30] },
  { n: 8, cls: 'packet', role: 'miner', line: 'guild', ports: ['marsroads', 'w-psyche'], mode: 'economy', dwell: [2, 6], dig: [15, 40] },
  { n: 8, cls: 'packet', role: 'miner', line: 'guild', ports: ['tranquil', 'w-pallas'], mode: 'economy', dwell: [2, 6], dig: [15, 40] },
  // Hoys: ore containers from the rocks, and bulk containers between stations, 60.
  { n: 12, cls: 'hoy', role: 'tow', line: 'towing', ports: ['marsroads', 'w-psyche'], mode: 'economy', dwell: [2, 6], dig: [20, 60] },
  { n: 10, cls: 'hoy', role: 'tow', line: 'towing', ports: ['marsroads', 'w-vesta'], mode: 'economy', dwell: [2, 6], dig: [20, 60] },
  { n: 8, cls: 'hoy', role: 'tow', line: 'towing', ports: ['marsroads', 'w-juno'], mode: 'economy', dwell: [2, 6], dig: [20, 60] },
  { n: 10, cls: 'hoy', role: 'tow', line: 'towing', ports: ['tranquil', 'w-ceres'], mode: 'economy', dwell: [2, 6], dig: [20, 60] },
  { n: 20, cls: 'hoy', role: 'tow', line: 'cislunar', ports: ['tranquil', 'highdock'], mode: 'economy', dwell: [1, 4] },
  // Revenue cutters, 10.
  { n: 5, cls: 'cutter', role: 'cutter', line: 'revenue', ports: ['highdock', 'tranquil'], mode: 'fast', dwell: [2, 8], push: 0.5 },
  { n: 3, cls: 'cutter', role: 'cutter', line: 'revenue', ports: ['tranquil', 'midbay'], mode: 'local', dwell: [1, 5] },
  { n: 2, cls: 'cutter', role: 'cutter', line: 'revenue', ports: ['marsroads', FAIRLEAD], mode: 'local', dwell: [1, 5] },
  // Tenders: short hops, 100.
  { n: 34, cls: 'lander', role: 'ferry', line: 'tranquil', ports: ['tranquil', 'midbay'], mode: 'local', dwell: [1, 4] },
  { n: 10, cls: 'lander', role: 'ferry', line: 'tranquil', ports: ['midbay', 'w-moon-ice'], mode: 'local', dwell: [1, 4], dig: [2, 6] },
  { n: 26, cls: 'lighter', role: 'ferry', line: 'fairlead', ports: ['marsroads', FAIRLEAD], mode: 'local', dwell: [1, 4] },
  { n: 30, cls: 'sloop', role: 'ferry', line: 'cislunar', ports: ['highdock', 'tranquil'], mode: 'fast', dwell: [1, 4], push: 0.5 },
];

// Names: plain, plausible, invented; people, virtues, birds, working words and
// places, in the style of old merchant ships. No famous ship or craft names.
const GIVEN = ['Mary', 'Anne', 'Eliza', 'Grace', 'Hannah', 'Ruth', 'Martha', 'Jane', 'Ada', 'Nell', 'Amara', 'Ines', 'Yuki', 'Leila', 'Priya',
  'Thomas', 'John', 'William', 'Samuel', 'Owen', 'Hugh', 'Kofi', 'Tomas', 'Ravi', 'Kenji', 'Mateo', 'Ilya', 'Farid', 'Duncan', 'Rhys',
  'Bridget', 'Agnes', 'Esther', 'Lydia', 'Rosa', 'Mei', 'Ayla', 'Zainab', 'Freya', 'Ingrid', 'Catrin', 'Sunita', 'Abena', 'Marta', 'Lucia',
  'Edwin', 'Robert', 'Isaac', 'Ezra', 'Jonah', 'Emeka', 'Arjun', 'Haruto', 'Pavel', 'Anders', 'Callum', 'Ewan', 'Joaquin', 'Tariq', 'Niall'];
const FAMILY = ['Tregarthen', 'Penhallow', 'Haldane', 'Okafor', 'Nakamura', 'Lindqvist', 'Moreau', 'Castell', 'Brannock', 'Osei', 'Varga',
  'Achterberg', 'Quayle', 'Iqbal', 'Ferreira', 'Halloran', 'Mbeki', 'Sorensen', 'Takeda', 'Kowal', 'Rasmussen', 'Ochoa', 'Pryor', 'Ndlovu', 'Garrow',
  'Trelawney', 'Polglase', 'Ashdown', 'Fairweather', 'Mackintosh', 'Abernethy', 'Delacroix', 'Vasquez', 'Adeyemi', 'Mensah', 'Hashimoto',
  'Bergstrom', 'Novak', 'Dalgleish', 'Pennock', 'Rourke', 'Esterhazy', 'Kirkbride', 'Oyelaran', 'Saltonstall', 'Venn', 'Whitlock', 'Yarrow', 'Zielinski'];
const VIRTUES = ['Good Intent', 'Diligent', 'Thrift', 'Amity', 'Concord', 'Patience', 'Fair Trader', 'Two Brothers', 'Three Sisters', "Hope's Return",
  'Steady', 'Kindly Light', 'Providence', 'Prosper', 'Industry', 'Faithful', 'Prudent', 'Plain Dealing', 'Content', 'Willing Mind',
  'Good Fortune', 'Fair Promise', 'Constance', 'Temperance', 'Fortitude', 'Charity', 'Clemency', 'Constant', 'Good Will', 'Free Gift',
  'Friendship', 'Good Neighbour', "Brothers' Venture", 'Mutual Aid', 'Fair Exchange', 'True Love', 'Happy Return', 'Safe Return', 'Welcome Home',
  'Busy Bee', 'Even Keel', 'True Measure', 'Full Measure', 'Honest Penny', 'Small Hope', 'Plenty', 'Bountiful', 'Frugal', 'Industrious',
  'Prudence', 'Trusty', 'Steadfast', 'Gratitude', 'Blessing', 'Good Report', 'Fair Wind', 'Merry Meeting', 'Long Expected', 'Increase', 'Delight',
  'Four Friends', 'Two Sisters', 'Brotherly Love', 'Good Account', 'Fair Dealer', 'Sure Return', 'Honest Trader', 'Willing Hands'];
const BIRDS = ['Petrel', 'Curlew', 'Kittiwake', 'Plover', 'Whimbrel', 'Shearwater', 'Fulmar', 'Sanderling', 'Dunlin', 'Turnstone', 'Godwit', 'Skua',
  'Gannet', 'Tern', 'Lapwing', 'Redshank', 'Greenshank', 'Knot', 'Ruff', 'Avocet', 'Stint', 'Phalarope', 'Guillemot', 'Razorbill', 'Puffin',
  'Cormorant', 'Shag', 'Heron', 'Egret', 'Bittern', 'Grebe', 'Dabchick', 'Moorhen', 'Coot', 'Teal', 'Wigeon', 'Pintail', 'Shoveler', 'Eider',
  'Scoter', 'Merganser', 'Goosander', 'Smew', 'Linnet', 'Wren', 'Siskin', 'Redpoll', 'Bunting', 'Pipit', 'Wagtail', 'Whinchat', 'Stonechat',
  'Wheatear', 'Fieldfare', 'Redwing', 'Nightjar', 'Dotterel', 'Oystercatcher'];
const WORK = ['Hard Graft', 'Stubborn', 'Mule', 'Carthorse', 'Badger', 'Plodder', 'Shoulder', 'Bulldog', 'Toiler', 'Grindstone', 'Ox', 'Hauler',
  'Mattock', 'Crowbar', 'Windlass', 'Capstan', 'Bollard', 'Hawser', 'Shire', 'Dray', 'Drudge', 'Packhorse', 'Steady Pull', 'Heave Ho', 'Long Haul',
  'Dogged', 'Tenacious', 'Sturdy', 'Stalwart', 'Bullock', 'Yoke', 'Hod', 'Sledge', 'Maul', 'Tusker', 'Brawn', 'Plough', 'Harrow', 'Winch',
  'Tackle', 'Purchase', 'Gritstone', 'Anvil', 'Lever', 'Jackscrew', 'Grapnel', 'Bulwark', 'Millstone', 'Drayhorse', 'Old Reliable'];
const PLACES = ['Tharsis', 'Hellas', 'Syrtis', 'Arcadia', 'Chryse', 'Tempe', 'Noachis', 'Meridiani', 'Crisium', 'Argyre', 'Isidis', 'Amazonis',
  'Hesperia', 'Aonia', 'Imbrium', 'Nectaris', 'Fecunditatis', 'Nubium', 'Humorum', 'Vaporum', 'Frigoris', 'Procellarum', 'Aristarchus',
  'Albategnius', 'Grimaldi', 'Langrenus', 'Marius', 'Reiner', 'Plinius', 'Theophilus', 'Cyrillus', 'Catharina', 'Posidonius', 'Endymion',
  'Petavius', 'Vendelinus', 'Furnerius', 'Schickard', 'Gassendi', 'Bullialdus', 'Arzachel', 'Alphonsus', 'Maurolycus', 'Ceraunius', 'Olympia'];

/** One ship of the traffic. */
export interface NpcShip {
  /** Index in the fleet, and a stable id ('n12'). */
  idx: number;
  id: string;
  name: string;
  cls: NpcClassId;
  role: NpcRole;
  line: LineId;
  /** Indexes into Traffic.ports: her route, or her beat. */
  ports: number[];
  beat: boolean;
  mode: VoyageMode;
  /** Days in port at a market, and at workings. */
  dwell: [number, number];
  dig: [number, number];
  /** Drive acceleration used, m/s^2. */
  accel: number;
  /** Slot length and phase, s. */
  slot: number;
  phase: number;
  /**
   * How often a ship of her group sails any one leg of hers, s: the group's
   * cargo on a leg is sized so that its steady flow moves a market's stock by
   * a set share of its equilibrium (LOT_SHARE), however many ships sail it.
   */
  cadence: number;
}

/**
 * One lot of a ship's cargo. She carries `units`, most of her hold; only
 * `market` of them move the stock of the stations at either end, the rest
 * being bought from and sold to traders not modelled (the stations stand for
 * whole ports). That keeps the market effect of a big hull bounded however
 * plausible her manifest.
 */
export interface CargoLot { good: GoodId; units: number; market: number }

/** A passage: one voyage record. */
export interface Voyage {
  n: number;
  from: number;
  to: number;
  /** Start of the slot, and when she is ready to sail (after her spell in port). */
  start: number;
  ready: number;
  timing: Timing;
  cargo: CargoLot[];
  /** Caloric burnt on the passage, tonnes. */
  caloric: number;
  /** Of which bought from the departure station's market (scaled like the cargo), tonnes. */
  caloricMarket: number;
  /** The path, worked out when first asked for. */
  segs?: Seg[];
}

/** Where a ship is and what she is doing. Position relative to `frame` (add frame.pos for the system frame at the live time). */
export interface NpcWhere {
  frame: Body;
  r: Vec3;
  /** In port (docked, or standing on the ground at a field or workings) or under way. */
  state: 'port' | 'under way';
  /** The port she is at, or sailing from and to. */
  at: Port | null;
  from: Port | null;
  to: Port | null;
  /** When she sails (in port) or arrives (under way), s. */
  next: number;
  burning: boolean;
  voyage: Voyage | null;
}

/** A line of the arrivals and departures board. */
export interface TrafficLine {
  ship: NpcShip;
  kind: 'inbound' | 'outbound' | 'in port';
  /** The other end. */
  other: Port;
  /** Arrival (inbound), departure (in port), or arrival at the other end (outbound), s. */
  t: number;
  cargo: CargoLot[];
}

export interface TrafficStats {
  events: number;
  departures: number;
  arrivals: number;
  /** Units loaded and landed (all goods), and units planned but not there to load. */
  loaded: number;
  landed: number;
  short: number;
  /** Caloric bought, tonnes. */
  caloric: number;
  /** Voyages that fell back from Economy to fast. */
  fallbacks: number;
  voyages: number;
}

export interface TrafficSnap {
  v: 1;
  seed: number;
  /** Every event at or before this time has moved the markets. */
  done: number;
  /** Ships the player has dealt with (none yet: stage N3). */
  known: string[];
}

/** Sol's traffic's default seed. */
export const SOL_SEED = 1;
/** Beyond this lag (a crossing between stars, say) the queue is not replayed: it starts again this far back. */
export const LONG_ABSENCE = YEAR;
export const RESTART_BACK = 120 * DAY;

interface Ev { t: number; ship: number; kind: 0 | 1; n: number }
const before = (a: Ev, b: Ev) => a.t < b.t || (a.t === b.t && (a.ship < b.ship || (a.ship === b.ship && a.kind < b.kind)));

/** A binary heap of events. */
class Queue {
  private h: Ev[] = [];
  get size() { return this.h.length; }
  peek(): Ev | undefined { return this.h[0]; }
  clear() { this.h.length = 0; }
  push(e: Ev) {
    const h = this.h;
    h.push(e);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!before(h[i], h[p])) break;
      [h[i], h[p]] = [h[p], h[i]];
      i = p;
    }
  }
  /** Keep only the events `keep` says to (then put the heap back in order). */
  filter(keep: (e: Ev) => boolean): number {
    const before = this.h.length;
    const kept = this.h.filter(keep);
    this.h.length = 0;
    for (const e of kept) this.push(e);
    return before - kept.length;
  }
  /** Every event queued (a copy), for tests. */
  list(): Ev[] { return [...this.h]; }
  pop(): Ev | undefined {
    const h = this.h;
    if (!h.length) return undefined;
    const top = h[0], last = h.pop()!;
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < h.length && before(h[l], h[m])) m = l;
        if (r < h.length && before(h[r], h[m])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]];
        i = m;
      }
    }
    return top;
  }
}

/** Where ships off their timetables are (sim/npcloose.ts). */
export interface LooseHook {
  /** Fill w with her place at t (frame, r, state 'under way', burning); false if she is not loose at t. */
  place(s: NpcShip, t: number, w: NpcWhere): boolean;
  /** Her attitude and drive at t, for the near field's models. */
  attitude(s: NpcShip, t: number): { q: [number, number, number, number]; drive: boolean; throttle: number; phase: string } | null;
  /** Her stand-in Body at t (an 'npc:' body on her orbit), for the autopilot. */
  body(s: NpcShip, t: number): Body | null;
}

export interface TrafficOpts {
  sys: System;
  ports: Port[];
  econ: () => Economy;
  /** Start: events after this time will be applied. */
  t: number;
  seed?: number;
  groups?: Group[];
  /** Scale on every cargo (for tuning and tests). */
  cargoScale?: number;
}

/**
 * How far each group's steady flow on a leg may move a market's stock, as a
 * share of the smaller end's equilibrium stock (the lots are sized from it and
 * the group's cadence). Several groups feed most markets, so the sum is a few
 * times this. Set by the 20-year balance test (traffic.test.ts).
 */
export const LOT_SHARE: Record<NpcRole, number> = { liner: 0.025, tramp: 0.02, packet: 0.005, miner: 0.04, tow: 0.03, cutter: 0, ferry: 0.01 };
/** Most of what is in stock any one ship will load. */
const TAKE = 0.3;

export class Traffic {
  readonly ships: NpcShip[] = [];
  readonly ports: Port[];
  readonly seed: number;
  done: number;
  stats: TrafficStats = { events: 0, departures: 0, arrivals: 0, loaded: 0, landed: 0, short: 0, caloric: 0, fallbacks: 0, voyages: 0 };
  /** Optional: every market move, for tests and the debug hooks. */
  onTrade: ((e: { t: number; ship: NpcShip; port: Port; good: GoodId; units: number }) => void) | null = null;

  /**
   * Ships off their timetables for good (stage P2, docs/privateer.md): fired
   * on, they fled (or drift disabled), from the time given. No event of hers
   * at or after it is queued or applied: her cargo never arrives, so her
   * voyage's market effect stops there. Where she is comes from `loose`
   * (sim/npcloose.ts) from then on.
   */
  readonly struck = new Map<number, number>();
  /** Where a struck ship is (sim/npcloose.ts LooseShips); without it she stays on her timetable's record. */
  loose: LooseHook | null = null;

  private readonly econ: () => Economy;
  private readonly portIndex = new Map<string, number>();
  private readonly queue = new Queue();
  private readonly cache: Voyage[][] = [];
  private readonly cargoScale: number;
  private readonly lists = new Map<string, ({ buy: number; sell: number; eqStock: number } | null)[] | null>();

  constructor(o: TrafficOpts) {
    this.ports = o.ports;
    this.econ = o.econ;
    this.seed = o.seed ?? SOL_SEED;
    this.cargoScale = o.cargoScale ?? 1;
    o.ports.forEach((p, i) => this.portIndex.set(p.id, i));
    this.build(o.groups ?? SOL_GROUPS);
    this.done = o.t;
    this.restart(o.t);
  }

  // -------------------------------------------------------------- the fleet

  private build(groups: Group[]): void {
    const used = new Set<string>();
    const slotCache = new Map<string, number>();
    let idx = 0;
    groups.forEach((g) => {
      const ports = g.ports.map((id) => this.portIndex.get(id));
      for (let k = 0; k < g.n; k++) {
        const i = idx++;
        if (ports.some((p) => p === undefined)) continue; // a base this system lacks
        const c = NPC_CLASSES[g.cls];
        const mode: VoyageMode = g.mode === 'mixed' ? (u01(this.seed, i, 3) < 0.5 ? 'fast' : 'economy') : g.mode;
        const push = (g.push ?? 1) * (0.9 + 0.2 * u01(this.seed, i, 4));
        const ship: NpcShip = {
          idx: this.ships.length, id: `n${i + 1}`, name: this.nameFor(g, i, used), cls: g.cls, role: g.role, line: g.line,
          ports: ports as number[], beat: !!g.beat, mode, dwell: g.dwell, dig: g.dig ?? g.dwell,
          accel: c.accel * push, slot: 0, phase: 0, cadence: 0,
        };
        ship.slot = this.slotFor(ship, c.accel * (g.push ?? 1) * 0.9, slotCache);
        ship.phase = u01(this.seed, i, 5) * ship.slot;
        const L = ship.ports.length;
        ship.cadence = ((ship.beat ? L * L : L) * ship.slot) / g.n;
        this.ships.push(ship);
        this.cache.push([]);
      }
    });
  }

  private nameFor(g: Group, i: number, used: Set<string>): string {
    const pick = <T>(xs: readonly T[], salt: number) => xs[mix(this.seed, i, salt) % xs.length];
    const person = (s: number) => `${pick(GIVEN, s + 2)} ${pick(FAMILY, s + 3)}`;
    for (let tries = 0; tries < 200; tries++) {
      const s = 100 + tries * 7, r = u01(this.seed, i, s + 1);
      let name: string;
      switch (g.role) {
        case 'cutter': name = pick(BIRDS, s); break;
        case 'tow': name = r < 0.6 ? pick(WORK, s) : person(s); break;
        case 'liner':
          name = r < 0.2 ? pick(PLACES, s) : r < 0.32 ? `City of ${pick(PLACES, s)}` : r < 0.42 ? `Pride of ${pick(PLACES, s)}`
            : r < 0.52 ? `Lady ${pick(GIVEN, s + 2)}` : person(s);
          break;
        case 'ferry': name = r < 0.45 ? pick(BIRDS, s) : r < 0.85 ? pick(VIRTUES, s + 2) : `Little ${pick(GIVEN, s + 2)}`; break;
        default:
          name = r < 0.45 ? person(s) : r < 0.8 ? pick(VIRTUES, s) : r < 0.9 ? `${pick(GIVEN, s + 2)} and ${pick(GIVEN, s + 4)}`
            : `${pick(PLACES, s)} Trader`;
      }
      if (!used.has(name) && !/^(\w+) and \1$/.test(name)) { used.add(name); return name; }
    }
    // Every person's name in turn: thousands, so one is always free.
    for (let k = 0; ; k++) {
      const name = `${GIVEN[(i + k) % GIVEN.length]} ${FAMILY[Math.floor((i + k) / GIVEN.length) % FAMILY.length]}`;
      if (!used.has(name)) { used.add(name); return name; }
    }
  }

  /** The longest passage between any two of her ports, sampled over a few years, plus her longest spell in port. */
  private slotFor(s: NpcShip, accel: number, cache: Map<string, number>): number {
    const pairs: [number, number][] = [];
    if (s.beat) { for (const a of s.ports) for (const b of s.ports) if (a !== b) pairs.push([a, b]); }
    else s.ports.forEach((a, k) => pairs.push([a, s.ports[(k + 1) % s.ports.length]]));
    let longest = 0;
    for (const [a, b] of pairs) {
      const key = `${a}>${b}:${this.modeFor(s, a, b)}:${accel.toFixed(3)}`;
      let T = cache.get(key);
      if (T === undefined) {
        T = 0;
        for (let k = 0; k < 7; k++) {
          // Fixed sample times (J2000 + k * 173 days): the slot is the same whatever the game's date.
          const tm = voyageTiming(this.ports[a], this.ports[b], k * 173 * DAY, { mode: this.modeFor(s, a, b), accel, maxTof: 20 * YEAR, pick: 0.5 });
          T = Math.max(T, tm.arrive - tm.depart);
        }
        cache.set(key, T);
      }
      longest = Math.max(longest, T);
    }
    const dwellMax = Math.max(s.dwell[1], s.dig[1]) * DAY;
    // Room for the passage, the spell, and the wait for a station to come overhead on a local hop.
    return 1.12 * longest + dwellMax + 6 * 3600;
  }

  private modeFor(s: NpcShip, a: number, b: number): VoyageMode {
    return homeOf(this.ports[a]) === homeOf(this.ports[b]) ? 'local' : s.mode === 'local' ? 'fast' : s.mode;
  }

  // -------------------------------------------------------------- the timetable

  /** Which slot she is in at t. */
  slotAt(s: NpcShip, t: number): number {
    return Math.floor((t - s.phase) / s.slot);
  }

  /** The port she lies at in slot n (by index into ports). */
  portAt(s: NpcShip, n: number): number {
    const L = s.ports.length;
    if (!s.beat) return s.ports[((n % L) + L) % L];
    return s.ports[mix(this.seed, s.idx, n, 7) % L];
  }

  /** Her spell in port at the start of slot n, s. */
  private dwellAt(s: NpcShip, n: number): number {
    const site = this.ports[this.portAt(s, n)].kind === 'site';
    const [lo, hi] = site ? s.dig : s.dwell;
    return (lo + (hi - lo) * u01(this.seed, s.idx, n, 11)) * DAY;
  }

  /** The voyage of slot n: from her port in slot n to the next one's. Null if she lies over (a tramp staying put). */
  voyage(s: NpcShip, n: number): Voyage | null {
    const c = this.cache[s.idx];
    for (const v of c) if (v.n === n) return v;
    const from = this.portAt(s, n), to = this.portAt(s, n + 1);
    if (from === to) return null;
    const start = s.phase + n * s.slot;
    const ready = start + this.dwellAt(s, n);
    const timing = voyageTiming(this.ports[from], this.ports[to], ready, {
      mode: this.modeFor(s, from, to), accel: s.accel, maxTof: start + s.slot - ready, pick: u01(this.seed, s.idx, n, 13),
    });
    const cargo = this.cargoFor(s, n, from, to, timing.depart);
    const cls = NPC_CLASSES[s.cls];
    const tonnes = cargo.reduce((m, l) => m + l.units * goodById(l.good)!.unitMass, 0);
    const marketTonnes = cargo.reduce((m, l) => m + l.market * goodById(l.good)!.unitMass, 0);
    const burns = burnsCaloric(cls);
    const caloric = burns ? npcTripFuel(cls, timing.dv, tonnes) * CALORIC_FRACTION : 0;
    // Her fuel draw on the station is sized like her cargo's market share.
    const caloricMarket = burns ? npcTripFuel(cls, timing.dv, marketTonnes) * CALORIC_FRACTION : 0;
    const v: Voyage = { n, from, to, start, ready, timing, cargo, caloric, caloricMarket };
    c.unshift(v);
    if (c.length > 3) c.pop();
    return v;
  }

  /** The path of a voyage (worked out once). */
  path(v: Voyage): Seg[] {
    if (!v.segs) v.segs = voyagePath(this.ports[v.from], this.ports[v.to], v.timing);
    return v.segs;
  }

  /**
   * What she carries on voyage n, from the price lists at departure. Pure in
   * the seed and the clock. Liners carry contract freight on their route (the
   * goods that sell better there, several lots); tramps take one or two
   * goods by weighted chance among the best; packets a little light freight
   * with their mail; ferries stores; miners and hoys bring ore from workings.
   */
  private cargoFor(s: NpcShip, n: number, from: number, to: number, t: number): CargoLot[] {
    const cls = NPC_CLASSES[s.cls];
    const A = this.ports[from], B = this.ports[to];
    const k = this.cargoScale * LOT_SHARE[s.role];
    if (!(k > 0)) return [];
    // She sails with most of her hold filled (a hoy with one bulk container).
    const load = 0.7 + 0.25 * u01(this.seed, s.idx, n, 17);
    const room0 = s.role === 'tow' ? 400 + 500 * u01(this.seed, s.idx, n, 19) : cls.holdTonnes * load;
    // The part of a lot that moves the market: what keeps her group's flow on
    // this leg at the set share of the market's stock. The rest of her cargo
    // passes through to buyers and sellers not modelled.
    const lot = (eq: number, gi: number) => (k * eq * s.cadence) / (GOODS[gi].tauDays * DAY);
    const lotOf = (gi: number, units: number, eq: number, least = 0): CargoLot =>
      ({ good: GOODS[gi].id, units, market: Math.min(units, Math.max(least, Math.floor(lot(eq, gi)))) });
    if (A.kind === 'site') {
      // From the workings to the refinery (or, for ice, the field's tank farm).
      const ore = ORE_AT.get(A.id);
      const gi = ore ? GOOD_INDEX.get(ore)! : -1;
      const pb = ore && B.market ? this.list(B.market, t)?.[gi] : null;
      if (!ore || !pb) return [];
      return [lotOf(gi, Math.max(1, Math.round(room0 / GOODS[gi].unitMass)), pb.eqStock, 1)];
    }
    if (!A.market || !B.market || s.role === 'miner') return [];
    const la = this.list(A.market, t), lb = this.list(B.market, t);
    if (!la || !lb) return [];
    const ideas: { gi: number; score: number; eq: number; mass: number }[] = [];
    GOODS.forEach((g, gi) => {
      const pa = la[gi], pb = lb[gi];
      if (g.ore || !pa || !pb) return;
      if (s.role === 'packet' && g.unitMass > 0.1) return;
      const score = pb.sell / pa.buy;
      if (score > 1.02) ideas.push({ gi, score, eq: Math.min(pa.eqStock, pb.eqStock), mass: g.unitMass });
    });
    if (!ideas.length) return [];
    ideas.sort((x, y) => y.score - x.score || x.gi - y.gi);
    let picks: typeof ideas;
    if (s.role === 'tramp') {
      // Weighted chance among the three best, by margin; one good, sometimes two.
      const top = ideas.slice(0, 3);
      const w = top.map((x) => x.score - 1), W = w.reduce((a, b) => a + b, 0);
      let r = u01(this.seed, s.idx, n, 23) * W, first = 0;
      while (first < top.length - 1 && (r -= w[first]) > 0) first++;
      picks = [top[first]];
      if (top.length > 1 && u01(this.seed, s.idx, n, 29) < 0.4) picks.push(top[(first + 1) % top.length]);
    } else picks = ideas.slice(0, s.role === 'liner' ? 3 : 2);
    // The best good takes the largest share of the hold; the last takes what is left.
    let room = room0;
    const out: CargoLot[] = [];
    for (const [j, x] of picks.entries()) {
      const share = j === picks.length - 1 ? 1 : 0.45 + 0.25 * u01(this.seed, s.idx, n, 31 + j);
      const units = Math.floor((room * share) / x.mass);
      if (units < 1) continue;
      out.push(lotOf(x.gi, units, x.eq));
      room -= units * x.mass;
    }
    return out;
  }

  /** A market's price list for the day containing t (the daily shipping news): per good, or null where not traded. */
  private list(market: string, t: number): ({ buy: number; sell: number; eqStock: number } | null)[] | null {
    const day = Math.floor(t / DAY);
    const key = `${market}|${day}`;
    let l = this.lists.get(key);
    if (l === undefined) {
      const econ = this.econ();
      l = econ.sites.has(market) ? GOODS.map((g) => listPrice(econ, market, g.id, day * DAY)) : null;
      if (this.lists.size > 4096) this.lists.clear();
      this.lists.set(key, l);
    }
    return l;
  }

  // -------------------------------------------------------------- events

  /**
   * Take her off her timetable for good from t: every event of hers at or
   * after t is dropped from the queue (her cargo does not arrive; nothing
   * more of hers moves a market). Returns the events dropped.
   */
  strike(s: NpcShip, t: number): number {
    const was = this.struck.get(s.idx);
    if (was !== undefined && was <= t) return 0;
    this.struck.set(s.idx, t);
    return this.queue.filter((e) => e.ship !== s.idx || e.t < t);
  }

  /**
   * Ships no longer in the world from a time on (taken as prizes, stage P3:
   * sim/boarding.ts): by index, when. They are struck from the timetable
   * (strike) and placed nowhere (whereRecord gives NaN), so nothing draws,
   * lists or meets them; a prize is the player's fleet ship from then on.
   */
  readonly gone = new Map<number, number>();

  /** Take her out of the world for good from t (her cargo never arrives; she is no longer sailed or drawn). */
  remove(s: NpcShip, t: number): void {
    this.strike(s, t);
    if (!this.gone.has(s.idx)) this.gone.set(s.idx, t);
  }

  /** In the world at t (not taken)? */
  present(s: NpcShip, t = Infinity): boolean {
    const g = this.gone.get(s.idx);
    return g === undefined || t < g;
  }

  /** Her events still queued (for tests and hooks). */
  queuedFor(s: NpcShip): { t: number; kind: 'depart' | 'arrive'; n: number }[] {
    return this.queue.list().filter((e) => e.ship === s.idx).map((e) => ({ t: e.t, kind: e.kind === 0 ? 'depart' : 'arrive', n: e.n }));
  }

  /** Off her timetable at t? */
  isStruck(s: NpcShip, t = Infinity): boolean {
    const w = this.struck.get(s.idx);
    return w !== undefined && t >= w;
  }

  /** Throw away the queue and start it again: the next event of every ship after t. Nothing before t is applied. */
  restart(t: number): void {
    this.queue.clear();
    this.done = t;
    for (const s of this.ships) this.queueNext(s, t, this.slotAt(s, t) - 1);
  }

  /** Queue her first event strictly after t, looking from slot n on. */
  private queueNext(s: NpcShip, t: number, n: number): void {
    const off = this.struck.get(s.idx) ?? Infinity;
    for (let k = 0; k < 64; k++, n++) {
      const v = this.voyage(s, n);
      if (!v) continue;
      if (v.timing.depart > t) { if (v.timing.depart < off) this.queue.push({ t: v.timing.depart, ship: s.idx, kind: 0, n }); return; }
      if (v.timing.arrive > t) { if (v.timing.arrive < off) this.queue.push({ t: v.timing.arrive, ship: s.idx, kind: 1, n }); return; }
    }
  }

  /**
   * Apply every event up to t, in time order. With a budget (ms), stop when it
   * is spent and carry on next call (the markets far off lag a little; the
   * history is the same). Returns the number of events applied.
   */
  advance(t: number, budgetMs = Infinity): number {
    if (t - this.done > LONG_ABSENCE) this.restart(t - RESTART_BACK);
    const t0 = budgetMs < Infinity ? performance.now() : 0;
    let count = 0;
    for (;;) {
      const e = this.queue.peek();
      if (!e || e.t > t) break;
      if (budgetMs < Infinity && (count & 7) === 7 && performance.now() - t0 > budgetMs && e.t !== this.done) return count;
      this.queue.pop();
      this.apply(e);
      this.done = e.t;
      count++;
    }
    if (t > this.done) this.done = t;
    return count;
  }

  /** How far the queue runs behind t (0 when caught up), s. */
  lag(t: number): number {
    const e = this.queue.peek();
    return e && e.t <= t ? t - e.t : 0;
  }

  private apply(e: Ev): void {
    const s = this.ships[e.ship];
    if (e.t >= (this.struck.get(e.ship) ?? Infinity)) return; // off her timetable: nothing more of hers happens
    const v = this.voyage(s, e.n)!;
    const econ = this.econ();
    this.stats.events++;
    if (e.kind === 0) {
      this.stats.departures++;
      this.stats.voyages++;
      if (v.timing.fallback) this.stats.fallbacks++;
      const A = this.ports[v.from];
      if (A.market) {
        for (const l of v.cargo) {
          if (A.kind === 'site' || !(l.market > 0)) continue;
          const moved = -shipTraffic(econ, A.market, l.good, -l.market, e.t, TAKE);
          this.stats.loaded += moved;
          this.stats.short += Math.max(0, l.market - moved);
          this.onTrade?.({ t: e.t, ship: s, port: A, good: l.good, units: -moved });
        }
        if (v.caloricMarket > 0 && this.list(A.market, e.t)?.[GOOD_INDEX.get('caloric')!]) {
          const got = -shipTraffic(econ, A.market, 'caloric', -v.caloricMarket, e.t, TAKE);
          this.stats.caloric += got;
          this.onTrade?.({ t: e.t, ship: s, port: A, good: 'caloric', units: -got });
        }
      }
      if (v.timing.arrive < (this.struck.get(e.ship) ?? Infinity)) this.queue.push({ t: v.timing.arrive, ship: s.idx, kind: 1, n: e.n });
    } else {
      this.stats.arrivals++;
      const B = this.ports[v.to];
      if (B.market) {
        for (const l of v.cargo) {
          if (!(l.market > 0)) continue;
          const moved = shipTraffic(econ, B.market, l.good, l.market, e.t);
          this.stats.landed += moved;
          this.onTrade?.({ t: e.t, ship: s, port: B, good: l.good, units: moved });
        }
      }
      this.queueNext(s, e.t, e.n + 1);
    }
  }

  // -------------------------------------------------------------- where they are

  /**
   * Port tracks (stage N2, harbour.ts): when set, a ship at or joining an
   * active port is placed on her canned track there instead of at the port's
   * point. Never changes the timetable or the events.
   */
  tracks: { adjust(s: NpcShip, t: number, w: NpcWhere): void } | null = null;

  /** Where she is at t, and what she is doing: her timetable, then her port track near an active port. */
  where(s: NpcShip, t: number, out: NpcWhere | null = null): NpcWhere {
    const w = this.whereRecord(s, t, out);
    if (this.tracks) this.tracks.adjust(s, t, w);
    return w;
  }

  /** Where her voyage record and timetable alone put her (stage N1): at the port's point while in port. */
  whereRecord(s: NpcShip, t: number, out: NpcWhere | null = null): NpcWhere {
    if (this.gone.size && !this.present(s, t)) {
      // Taken: nowhere (NaN never passes a distance test, so nothing draws, lists or meets her).
      const w = out ?? { frame: this.ports[0].body, r: vec3(), state: 'under way', at: null, from: null, to: null, next: Infinity, burning: false, voyage: null };
      w.frame = this.ports[0].body;
      w.r.x = w.r.y = w.r.z = NaN;
      w.state = 'under way';
      w.at = w.from = w.to = null;
      w.next = Infinity;
      w.burning = false;
      w.voyage = null;
      return w;
    }
    if (this.loose && this.struck.size && this.isStruck(s, t)) {
      const w = out ?? { frame: this.ports[0].body, r: vec3(), state: 'under way', at: null, from: null, to: null, next: Infinity, burning: false, voyage: null };
      if (this.loose.place(s, t, w)) return w;
    }
    const n = this.slotAt(s, t);
    // The voyage of this slot, or (before she sails) she is still at this slot's port.
    const v = this.voyage(s, n);
    const w = out ?? { frame: this.ports[0].body, r: vec3(), state: 'port', at: null, from: null, to: null, next: 0, burning: false, voyage: null };
    w.voyage = v;
    w.burning = false;
    if (v && t >= v.timing.depart && t < v.timing.arrive) {
      const segs = this.path(v);
      let seg = segs[segs.length - 1];
      for (const x of segs) if (t < x.t1) { seg = x; break; }
      w.frame = seg.frame;
      segPos(seg, t, w.r);
      w.state = 'under way';
      w.at = null;
      w.from = this.ports[v.from];
      w.to = this.ports[v.to];
      w.next = v.timing.arrive;
      w.burning = burning(v.timing, t);
      return w;
    }
    const arrived = !!v && t >= v.timing.arrive;
    const p = arrived ? v!.to : this.portAt(s, n);
    const port = this.ports[p];
    w.frame = port.body;
    pointIn({ body: port.body, port }, port.body, t, w.r);
    w.state = 'port';
    w.at = port;
    w.from = w.to = null;
    if (v && !arrived) { w.next = v.timing.depart; w.to = this.ports[v.to]; }
    else {
      // Next sailing: the first voyage after this slot.
      let next = Infinity;
      for (let k = 1; k < 16; k++) {
        const u = this.voyage(s, n + k);
        if (u) { next = u.timing.depart; w.to = this.ports[u.to]; break; }
      }
      w.next = next;
      if (arrived) w.voyage = null;
    }
    return w;
  }

  /** Her position in the system frame at t (for tests; the renderer adds frame.pos at the live time). */
  absolute(s: NpcShip, t: number, out = vec3()): Vec3 {
    const w = this.where(s, t);
    let root = w.frame;
    while (root.parent) root = root.parent;
    stateIn(w.frame, root, t, out);
    out.x += w.r.x; out.y += w.r.y; out.z += w.r.z;
    return out;
  }

  /** Arrivals and departures at a port: ships bound there and ships lying there (soonest first), then ships lately sailed from there. */
  board(portId: string, t: number, opts: { limit?: number; horizon?: number } = {}): TrafficLine[] {
    const p = this.portIndex.get(portId);
    if (p === undefined) return [];
    const horizon = opts.horizon ?? 60 * DAY;
    const out: TrafficLine[] = [];
    for (const s of this.ships) {
      if (!s.ports.includes(p)) continue;
      const w = this.where(s, t);
      if (w.state === 'under way' && w.voyage) {
        const v = w.voyage;
        if (v.to === p && v.timing.arrive - t < horizon) out.push({ ship: s, kind: 'inbound', other: this.ports[v.from], t: v.timing.arrive, cargo: v.cargo });
        else if (v.from === p && t - v.timing.depart < 3 * DAY) out.push({ ship: s, kind: 'outbound', other: this.ports[v.to], t: v.timing.arrive, cargo: v.cargo });
      } else if (w.at === this.ports[p] && w.to && w.next - t < horizon) {
        out.push({ ship: s, kind: 'in port', other: w.to, t: w.next, cargo: [] });
      }
    }
    // Arrivals and sailings in time order; those lately gone at the end.
    out.sort((a, b) => (a.kind === 'outbound' ? 1 : 0) - (b.kind === 'outbound' ? 1 : 0) || a.t - b.t);
    return out.slice(0, opts.limit ?? out.length);
  }

  byId(id: string): NpcShip | undefined {
    return this.ships.find((s) => s.id === id);
  }

  // -------------------------------------------------------------- saving

  snapshot(): TrafficSnap {
    return { v: 1, seed: this.seed, done: this.done, known: [] };
  }

  /** Take back a snapshot's time (the seed must match: a different fleet starts afresh at `t`). */
  load(snap: unknown, t: number): void {
    const s = snap as Partial<TrafficSnap> | null;
    if (!s || s.v !== 1 || typeof s.done !== 'number' || !Number.isFinite(s.done) || s.seed !== this.seed) return this.restart(t);
    this.restart(Math.min(s.done, t));
  }
}
