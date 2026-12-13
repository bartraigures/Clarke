// Lander water tanks (sim/shipclass.ts landerWater, sim/fleet.ts fillWater and
// refuelFromHost, trade.ts landerWaterQuote): bought at a station like fuel,
// real mass aboard, drawn before the hold's water when a lander on a cradle
// refuels, and kept in saves (version 8).
import { describe, expect, it } from 'vitest';
import { vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { GOODS, caloricFraction, createEconomy, dvSpentAt, landerWaterQuote, quoteBuy, refreshMarket, type Economy } from './trade';
import { Fleet, type FleetSnap } from './fleet';
import { CLASS_IDS, SHIP_CLASSES, propellantOf } from './shipclass';
import { decode, encode, migrate, placesOf, resolveSnapshot, takeSnapshot, SectionRegistry, SAVE_VERSION } from '../save';

const T0 = 8.1e8;
const WATER = GOODS.findIndex((g) => g.id === 'water');

/** A Packet docked at High Dock with 5 Mcr; she buys a barque there and is flown in her. */
function setup() {
  const sys = new System(SOL);
  sys.update(T0);
  const econ: { e: Economy } = { e: createEconomy({ credits: 5e6 }) };
  const earth = sys.get('earth'), highdock = sys.get('highdock');
  const ship = new Ship(earth, { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
  const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id));
  Fleet.dockAt(ship, highdock, fleet.freePort(highdock)!);
  const q = fleet.buy('barque', highdock, T0, true);
  expect(q.ok).toBe(true);
  expect(fleet.switchTo(q.index!)).toBeNull();
  return { sys, econ, ship, fleet, earth, highdock, barque: fleet.current };
}

function toOrbit(f: ReturnType<typeof setup>) {
  const r = f.earth.def.radius + 4e5;
  f.ship.place(f.earth, vec3(r, 0, 0), vec3(0, Math.sqrt(f.earth.def.mu / r), 0), f.ship.t);
  f.fleet.advance(f.ship.t);
  f.fleet.reload(f.barque);
}

function roundTrip(ship: Ship, fleet: Fleet, edit: (s: Record<string, any>) => void = () => undefined) {
  const snap = takeSnapshot({
    t: ship.t, clockLag: 0, systems: [], ship: ship.snapshot(), carriers: placesOf([]), berths: [], cross: null, auto: null, docking: null,
    visitors: [], moved: [], fleet: fleet.snapshot(), view: { focus: null, dist: 190, yaw: 0, pitch: 0, orbits: true },
  }, new SectionRegistry(), 1);
  const raw = JSON.parse(encode(snap));
  edit(raw);
  const back = migrate(raw);
  const again = decode(encode(back));
  const sys = new System(SOL);
  sys.update(ship.t);
  const find = (id: string) => { try { return sys.get(id); } catch { return undefined; } };
  const get = resolveSnapshot(again, { ensureStar: () => undefined, find });
  const cockpit = new Ship(sys.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
  cockpit.restore(again.ship, get);
  const econ = createEconomy({ credits: 1 });
  const g = new Fleet(cockpit, () => econ.account, get);
  g.restore(again.fleet as FleetSnap, cockpit);
  return g;
}

describe('lander water tanks', () => {
  it('capacity per class: the barque 500 t, the Packet 40 t, the rest none', () => {
    expect(SHIP_CLASSES.barque.landerWater).toBe(500);
    expect(SHIP_CLASSES.packet.landerWater).toBe(40);
    for (const c of CLASS_IDS) if (c !== 'barque' && c !== 'packet') expect(SHIP_CLASSES[c].landerWater).toBe(0);
    // The barque's tanks fill her lighter from empty and both pinnaces, twice over; the Packet's one pinnace fill.
    expect(500).toBeGreaterThan(2 * (propellantOf(SHIP_CLASSES.lighter) + 2 * propellantOf(SHIP_CLASSES.lander)));
    expect(40).toBeGreaterThan(propellantOf(SHIP_CLASSES.lander));
  });

  it('buys at the station\'s Water & Volatiles price, taking market stock and paying from the purse', () => {
    const f = setup();
    const econ = f.econ.e;
    refreshMarket(econ, 'highdock', T0);
    const stock0 = econ.markets.get('highdock')!.stock[WATER], purse0 = econ.account.credits;
    // The same price as buying 100 units of water into the hold.
    const hold = quoteBuy(econ, 'highdock', 'water', 100, T0);
    const q = f.fleet.fillWater(econ, 'highdock', T0, 100, false);
    expect(q.ok).toBe(true);
    expect(q.cost).toBe(hold.credits);
    expect(f.barque.water).toBe(0); // a quote moves nothing
    const r = f.fleet.fillWater(econ, 'highdock', T0, 100);
    expect(r.ok).toBe(true);
    expect(r.tonnes).toBeCloseTo(100, 9);
    expect(f.barque.water).toBeCloseTo(100, 9);
    expect(econ.account.credits).toBe(purse0 - r.cost);
    expect(econ.markets.get('highdock')!.stock[WATER]).toBeCloseTo(stock0 - 100, 6);
    expect(econ.account.hold.length).toBe(0); // not into the hold
    // Fill: the rest, and no further.
    const fill = f.fleet.fillWater(econ, 'highdock', T0);
    expect(fill.ok).toBe(true);
    expect(fill.tonnes).toBeCloseTo(400, 9);
    expect(f.fleet.water()).toEqual({ name: f.barque.name, level: 500, capacity: 500 });
    expect(f.fleet.fillWater(econ, 'highdock', T0).reason).toMatch(/full/);
    // Too poor.
    econ.account.credits = 1;
    expect(landerWaterQuote(econ, 'highdock', T0, 0, 500).reason).toMatch(/you have 1 cr/);
  });

  it('refuses when she is not docked, or has no tanks', () => {
    const f = setup();
    toOrbit(f);
    const q = f.fleet.fillWater(f.econ.e, null, T0, 50);
    expect(q.ok).toBe(false);
    expect(q.reason).toMatch(/Dock at a station/);
    expect(f.barque.water).toBe(0);
    const g = setup();
    // A hoy has none.
    const hoy = g.fleet.buy('hoy', g.highdock, T0, true);
    expect(g.fleet.switchTo(hoy.index!)).toBeNull();
    expect(g.fleet.fillWater(g.econ.e, 'highdock', T0).reason).toMatch(/no lander water tanks/);
  });

  it('is real mass: full tanks cost the barque about 850 km/s of her 7,000 and some acceleration', () => {
    const f = setup();
    const B = SHIP_CLASSES.barque, P = propellantOf(B);
    expect(f.ship.dvCapacity).toBeCloseTo(7e6, 0);
    const accel0 = f.ship.accel;
    expect(f.fleet.fillWater(f.econ.e, 'highdock', T0).ok).toBe(true);
    const want = B.tank.exhaustVelocity * Math.log((B.dryTonnes + 500 + P) / (B.dryTonnes + 500));
    expect(f.ship.dvCapacity).toBeCloseTo(want, 0);
    expect(f.ship.dvCapacity / 1e3).toBeGreaterThan(6100);
    expect(f.ship.dvCapacity / 1e3).toBeLessThan(6200);
    expect(f.ship.accel / accel0).toBeCloseTo((B.dryTonnes + P) / (B.dryTonnes + P + 500), 6);
    expect(f.fleet.loadOf(f.barque)).toBeCloseTo(500, 9);
  });

  it('refuels a lander from the tanks first, then the hold, with caloric from the host\'s tanks', () => {
    const f = setup();
    const li = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lighter').index!];
    expect(f.fleet.fillWater(f.econ.e, 'highdock', T0, 100).ok).toBe(true);
    f.econ.e.account.hold.push({ good: 'water', units: 150, paid: 14 * 150 });
    toOrbit(f);
    li.ship.dvSpent = dvSpentAt(li.ship, 0);
    f.fleet.reload(f.barque);
    const L = SHIP_CLASSES.lighter, PL = propellantOf(L);
    const PB = propellantOf(SHIP_CLASSES.barque), hostFill0 = f.ship.propellant;
    const quote = f.fleet.refuelFromHost(f.fleet.ships.indexOf(li), Infinity, false);
    expect(quote.fromTanks).toBeCloseTo(100, 9);
    expect(quote.fromHold).toBeCloseTo(PL - 100, 6);
    expect(f.barque.water).toBeCloseTo(100, 9); // a quote moves nothing
    const r = f.fleet.refuelFromHost(f.fleet.ships.indexOf(li));
    expect(r.ok).toBe(true);
    expect(r.tonnes).toBeCloseTo(PL, 6);
    expect(r.fromTanks).toBeCloseTo(100, 9);
    expect(r.fromHold).toBeCloseTo(PL - 100, 6);
    expect(f.barque.water).toBeCloseTo(0, 9);
    expect(f.fleet.waterAboard(f.barque)).toBeCloseTo(150 - (PL - 100), 6);
    expect(li.ship.propellant).toBeCloseTo(1, 9);
    expect(r.caloricTonnes).toBeCloseTo(PL * caloricFraction(L.tank.exhaustVelocity), 9);
    expect(PB * (hostFill0 - f.ship.propellant)).toBeCloseTo(r.caloricTonnes, 6);
    // Tanks only, when they hold enough: the hold is not touched.
    const g = setup();
    const pin = g.fleet.ships[g.fleet.hire(g.highdock, T0, true, true, 'lander').index!];
    g.fleet.fillWater(g.econ.e, 'highdock', T0, 50);
    g.econ.e.account.hold.push({ good: 'water', units: 20, paid: 280 });
    toOrbit(g);
    pin.ship.dvSpent = dvSpentAt(pin.ship, 0.5);
    g.fleet.reload(g.barque);
    const r2 = g.fleet.refuelFromHost(g.fleet.ships.indexOf(pin));
    expect(r2.fromHold).toBe(0);
    expect(r2.fromTanks).toBeCloseTo(0.5 * propellantOf(SHIP_CLASSES.lander), 6);
    expect(g.fleet.waterAboard(g.barque)).toBe(20);
  });

  it('says to fill the lander water when tanks and hold are dry', () => {
    const f = setup();
    const pin = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lander').index!];
    toOrbit(f);
    pin.ship.dvSpent = dvSpentAt(pin.ship, 0.5);
    f.fleet.reload(f.barque);
    expect(f.fleet.refuelFromHost(f.fleet.ships.indexOf(pin)).reason).toMatch(/lander tanks or hold: fill her lander water/);
  });

  it('shows the level in the fleet list\'s cradles text', () => {
    const f = setup();
    f.fleet.fillWater(f.econ.e, 'highdock', T0, 320);
    const row = f.fleet.list().find((r) => r.id === f.barque.id)!;
    expect(row.cradles).toMatch(/water 320\/500 t/);
    expect(row.water).toBeCloseTo(320, 9);
    expect(row.waterCap).toBe(500);
  });

  it('keeps the level through a save, for the flown ship and the others; old saves load empty', () => {
    const f = setup();
    f.fleet.fillWater(f.econ.e, 'highdock', T0, 320);
    const packet = f.fleet.ships[0];
    packet.water = 25;
    const g = roundTrip(f.ship, f.fleet);
    expect(g.byId(f.barque.id)!.water).toBeCloseTo(320, 9);
    expect(g.byId(packet.id)!.water).toBeCloseTo(25, 9);
    expect(g.ships[g.active].ship.dvCapacity).toBeCloseTo(f.ship.dvCapacity, 3); // the mass counted again
    // A version 7 save: no water anywhere.
    const h = roundTrip(f.ship, f.fleet, (raw) => {
      raw.version = 7;
      for (const x of raw.fleet.ships) delete x.water;
    });
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(8);
    expect(h.byId(f.barque.id)!.water).toBe(0);
    expect(h.byId(packet.id)!.water).toBe(0);
    expect(h.ships[h.active].ship.dvCapacity).toBeCloseTo(7e6, 0);
    // A bad level is refused.
    expect(() => roundTrip(f.ship, f.fleet, (raw) => { raw.fleet.ships[0].water = -1; })).toThrow();
  });
});
