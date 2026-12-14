// The merchant and revenue classes (brig, transport, sloop, cutter): the
// figures the traffic sails them with (sim/npcclass.ts) and, since stage P3
// (docs/privateer.md: "captured NPC-only classes become flyable"), the class
// entries the player flies a prize on (sim/shipclass.ts). One table, so a
// prize brig is exactly the brig the traffic sails. Plain numbers; no imports
// from the class tables (both read this). Pure, DOM-free.
//
// Figures (docs/npcs.md, docs/privateer.md 3.1), against the Packet (112 m,
// 1,800 t dry, a 300 t hold, 8,000 km/s, 1 g, 12 crew, 1.5 million cr):
//  - Brig: 170 m, 2,600 t dry, 2,000 t of hold, 6,000 km/s, 0.5 g, crew 15.
//  - Transport: 280 m, 6,000 t dry, 8,000 t of hold, 4,000 km/s, 0.25 g, crew 20.
//  - Sloop: 64 m, 420 t dry, 150 t of hold, 8,000 km/s, 1.2 g, crew 6.
//  - Cutter: 58 m, 380 t dry, a 20 t hold, 12,000 km/s, 2 g, crew 14.
// Turning (rcsAngular, rad/s^2): from the thrusters' push on the hull's
// length, about rcsAccel / (length / 6): a long hull turns slowly.
// Prices (never built for sale: a prize's value at the court is a share of
// it, sim/boarding.ts PRIZE_SHARE): per tonne dry, a bulk hull is cheap and a
// fast, finely built one dear: the brig 600 cr/t, the transport 400, the
// sloop 900, the cutter (deep tanks, a 2 g drive) 1,300.
// Legs: each that sets down on the ground (the NPC table's `lands`) stands on
// her drive end, tail-down like the Packet, feet level with her stern.

export type MerchantId = 'brig' | 'transport' | 'sloop' | 'cutter';
export const MERCHANT_IDS: readonly MerchantId[] = ['brig', 'transport', 'sloop', 'cutter'];
export const isMerchantId = (x: unknown): x is MerchantId => typeof x === 'string' && (MERCHANT_IDS as readonly string[]).includes(x);

export interface MerchantFigures {
  name: string;
  blurb: string;
  length: number;
  dryTonnes: number;
  holdTonnes: number;
  /** Tanks full and unladen, m/s, on the torch's 10,000 km/s exhaust. */
  dv: number;
  /** Main drive with full tanks and an empty hold, m/s^2. */
  accel: number;
  /** Highest surface gravity she sets down in, m/s^2 (0: never lands). */
  lands: number;
  rcsAccel: number;
  rcsAngular: number;
  crew: number;
  price: number;
}

const G = 9.81;

export const MERCHANTS: Readonly<Record<MerchantId, MerchantFigures>> = {
  brig: {
    name: 'Brig',
    blurb: 'General trader of the inner system: 170 m, 2,600 t dry, two holds of 2,000 t in all. 0.5 g; coasts between ports, and sets down on small airless worlds.',
    length: 170, dryTonnes: 2600, holdTonnes: 2000, dv: 6e6, accel: 0.5 * G, lands: 1.5, rcsAccel: 0.25, rcsAngular: 0.009, crew: 15, price: 1_560_000,
  },
  transport: {
    name: 'Transport',
    blurb: 'Bulk freighter: 280 m of truss and cargo frames, 6,000 t dry, 8,000 t of hold. 0.25 g; station to station on slow, cheap transfers.',
    length: 280, dryTonnes: 6000, holdTonnes: 8000, dv: 4e6, accel: 0.25 * G, lands: 0, rcsAccel: 0.2, rcsAngular: 0.004, crew: 20, price: 2_400_000,
  },
  sloop: {
    name: 'Sloop',
    blurb: 'Small fast trader and ferry: 64 m, 420 t dry, a 150 t hold, 1.2 g. Lands on airless worlds up to the Moon.',
    length: 64, dryTonnes: 420, holdTonnes: 150, dv: 8e6, accel: 1.2 * G, lands: 1.7, rcsAccel: 0.5, rcsAngular: 0.05, crew: 6, price: 380_000,
  },
  cutter: {
    name: 'Cutter',
    blurb: 'Revenue cutter: 58 m, 380 t dry, 2 g on deep tanks. Patrols the approaches and answers distress calls.',
    length: 58, dryTonnes: 380, holdTonnes: 20, dv: 1.2e7, accel: 2 * G, lands: 1.7, rcsAccel: 0.6, rcsAngular: 0.06, crew: 14, price: 500_000,
  },
};
