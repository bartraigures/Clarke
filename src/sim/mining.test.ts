import { describe, expect, it } from 'vitest';
import { applyCargo, loadedFigures } from './loading';
import {
  CELL, MINING_GEAR, ORE_OF, digRate, fitGear, gearSoldAt, gradeAt, holdStore, mineTo, miningCycle, newMining, oreValue,
  removeGear, restoreMining, rockOf, shipLoad, siteAt, snapshotMining, startMining, yieldOver, type OreStore, type RockType,
} from './mining';
import { DAY, SOL } from './sol';
import {
  PACKET_HOLD_TONNES, PACKET_TANK, bestTrades, buy, caloricCost, cargoMass, createEconomy, quoteBuy, refineryOres, restore, sell,
  snapshot, tankFraction, tripFuel, type Economy,
} from './trade';

const T0 = 26 * 365.25 * DAY;
const AU = 1.495978707e11;
const def = (id: string) => SOL.find((d) => d.id === id)!;
const moon = def('moon'), ceres = def('ceres');

describe('rock', () => {
  it('gives the named bodies their spectral classes, and sensible defaults', () => {
    const want: Record<string, RockType | null> = {
      bennu: 'C', hygiea: 'C', ceres: 'C', psyche: 'M', eros: 'S', ida: 'S', gaspra: 'S', vesta: 'V',
      moon: 'S', mars: 'S', phobos: 'C', callisto: 'C', titan: 'C', charon: 'C', jupiter: null, sun: null, highdock: null,
    };
    for (const [id, r] of Object.entries(want)) expect(rockOf(def(id)), id).toBe(r);
    expect(ORE_OF.V).toBe('stonyore');
  });

  it('seeds generated worlds: frozen ones mostly carbon-rich, warm ones stony, giants none', () => {
    const w = (id: string, kind: string) => rockOf({ id, name: id, kind: 'planet', mu: 1, radius: 1, color: 0, surface: { kind, temp: 100 } });
    const frozen = Array.from({ length: 200 }, (_, i) => w(`s1-p${i}`, 'frozen rocky'));
    const c = frozen.filter((r) => r === 'C').length;
    expect(c).toBeGreaterThan(160);
    expect(c).toBeLessThan(200);
    expect(w('s1-p1', 'hot rocky')).toBe('S');
    expect(w('s1-p2', 'cold gas giant')).toBeNull();
    expect(w('s9-p3', 'frozen rocky')).toBe(w('s9-p3', 'frozen rocky'));
  });
});

describe('the rate', () => {
  it('follows power over energy, slowest on metal, fastest on loose carbon-rich ground', () => {
    const c = digRate('C', 1), s = digRate('S', 1), m = digRate('M', 1);
    expect(c.rate).toBeGreaterThan(s.rate);
    expect(s.rate).toBeGreaterThan(m.rate);
    // 105 kW of work at 47 kJ/kg: 8 t/h of stony ore.
    expect(s.rate).toBeCloseTo((0.35 * 300e3 / (12e3 + 35e3 + 1.62 * 40)) * 3.6, 9);
    expect(m.rate).toBeGreaterThan(1);
    expect(m.rate).toBeLessThan(1.5);
    // Poorer ground: the digging is spent on waste too.
    expect(digRate('M', 0.5).rate).toBeLessThan(0.6 * m.rate);
  });

  it('has a deterministic grade per 2 km cell, which changes from cell to cell', () => {
    const g = gradeAt('moon', 10, 20, moon.radius);
    expect(gradeAt('moon', 10, 20, moon.radius)).toBe(g);
    const grades = new Set<number>();
    for (let k = 0; k < 40; k++) grades.add(gradeAt('moon', 10 + ((k * CELL) / moon.radius) * (180 / Math.PI), 20, moon.radius));
    expect(grades.size).toBeGreaterThan(30);
    for (const x of grades) {
      expect(x).toBeGreaterThanOrEqual(0.3);
      expect(x).toBeLessThanOrEqual(1);
    }
    expect(gradeAt('ceres', 10, 20, ceres.radius)).not.toBe(g);
  });

  it('yields at the rate, up to the room', () => {
    const site = siteAt(moon, 5, 5)!;
    expect(site.rock).toBe('S');
    const y = yieldOver(site, 3600, 1000);
    expect(y.tonnes).toBeCloseTo(site.rate, 9);
    expect(y.full).toBe(false);
    const f = yieldOver(site, 1e7, 300);
    expect(f.tonnes).toBe(300);
    expect(f.full).toBe(true);
    expect(f.seconds).toBeCloseTo((300 / site.rate) * 3600, 6);
  });
});

describe('mining into the hold', () => {
  const setup = () => {
    const econ = createEconomy();
    econ.account.gear = MINING_GEAR.id;
    return { econ, store: holdStore(() => econ), st: newMining(), site: siteAt(ceres, -10, 40)! };
  };

  it('fills the hold and stops there', () => {
    const { econ, store, st, site } = setup();
    startMining(st, site, T0);
    const r = mineTo(st, site, T0 + 1e9, [store]);
    expect(r.full).toBe(true);
    expect(st.on).toBe(false);
    expect(cargoMass(econ.account)).toBe(PACKET_HOLD_TONNES);
    expect(econ.account.hold[0]).toMatchObject({ good: 'carbonore', units: PACKET_HOLD_TONNES, paid: 0 });
  });

  it('gives the same ore in one warp-sized step as in many small ones', () => {
    const a = setup(), b = setup();
    startMining(a.st, a.site, T0);
    startMining(b.st, b.site, T0);
    const span = 5.3 * 3600;
    mineTo(a.st, a.site, T0 + span, [a.store]);
    for (let t = T0; t <= T0 + span; t += 1 / 60) mineTo(b.st, b.site, Math.min(t, T0 + span), [b.store]);
    mineTo(b.st, b.site, T0 + span, [b.store]);
    expect(cargoMass(b.econ.account)).toBe(cargoMass(a.econ.account));
    expect(cargoMass(a.econ.account)).toBe(Math.floor((a.site.rate * span) / 3600));
  });

  it('fills stores in turn (room for ore containers later)', () => {
    const { econ, st, site } = setup();
    let inBox = 0;
    const box: OreStore = { name: 'box', room: () => 1000 - inBox, put: (_, t) => void (inBox += t) };
    econ.account.holdCapacity = 100;
    startMining(st, site, T0);
    mineTo(st, site, T0 + (500 / site.rate) * 3600 + 1, [holdStore(() => econ), box]);
    expect(cargoMass(econ.account)).toBe(100);
    expect(inBox).toBe(400);
  });

  it('starts afresh when she moves to another cell', () => {
    const { store, st, site } = setup();
    startMining(st, site, T0);
    mineTo(st, site, T0 + 3600, [store]);
    const other = siteAt(ceres, -10, 40 + 1)!;
    expect(other.key).not.toBe(site.key);
    mineTo(st, other, T0 + 7200, [store]);
    expect(st.since).toBe(T0 + 7200);
    expect(st.done).toBe(0);
  });

  it('round-trips the run and the fitted gear through a save', () => {
    const { econ, st, site, store } = setup();
    startMining(st, site, T0);
    mineTo(st, site, T0 + 3600, [store]);
    const back = restoreMining(JSON.parse(JSON.stringify(snapshotMining(st))));
    expect(back).toEqual(st);
    const e2 = restore(JSON.parse(JSON.stringify(snapshot(econ))));
    expect(e2.account.gear).toBe(MINING_GEAR.id);
    expect(e2.account.hold).toEqual(econ.account.hold);
    // An older save (no gear field) loads with none fitted.
    const old = snapshot(createEconomy());
    delete (old.account as { gear?: unknown }).gear;
    expect(restore(old).account.gear).toBeNull();
    expect(restoreMining(undefined)).toEqual(newMining());
  });
});

describe('gear, and what it does to the ship', () => {
  it('is fitted and taken off at a yard, at a loss', () => {
    const econ = createEconomy({ credits: 20000 });
    expect(gearSoldAt(econ, 'highdock')).toBe(true);
    expect(gearSoldAt(econ, 'meridian')).toBe(false);
    expect(fitGear(econ, 'meridian').ok).toBe(false);
    expect(fitGear(econ, 'highdock').ok).toBe(true);
    expect(econ.account.credits).toBe(20000 - MINING_GEAR.price);
    expect(fitGear(econ, 'highdock').ok).toBe(false);
    expect(removeGear(econ, 'tranquil').credits).toBe(MINING_GEAR.price * MINING_GEAR.resale);
    expect(econ.account.gear).toBeNull();
    expect(econ.account.credits).toBe(20000 - MINING_GEAR.price * (1 - MINING_GEAR.resale));
  });

  it('weighs: drive and delta-v fall with the gear, and again with each tonne of ore', () => {
    const econ = createEconomy();
    const bare = loadedFigures(shipLoad(econ.account), 9.81);
    econ.account.gear = MINING_GEAR.id;
    expect(shipLoad(econ.account)).toBe(MINING_GEAR.mass);
    const fitted = loadedFigures(shipLoad(econ.account), 9.81);
    expect(fitted.dvCapacity).toBeLessThan(bare.dvCapacity);
    expect(fitted.accel).toBeLessThan(bare.accel);
    holdStore(() => econ).put('stonyore', 300);
    const laden = loadedFigures(shipLoad(econ.account), 9.81);
    expect(laden.dvCapacity).toBeLessThan(fitted.dvCapacity);
    // The real path: the propellant aboard is unchanged as the mass comes aboard.
    const ship = { ...PACKET_TANK, dvSpent: 2e6, accel: 9.81 };
    const f = tankFraction(ship);
    applyCargo(ship, shipLoad(econ.account), 9.81);
    expect(tankFraction(ship)).toBeCloseTo(f, 12);
    expect(ship.dvCapacity).toBe(laden.dvCapacity);
  });
});

describe('refineries', () => {
  it('buy ore where they should, sell none, and pay less when flooded', () => {
    const econ = createEconomy();
    expect(refineryOres(econ, 'highdock')).toEqual([]);
    expect(refineryOres(econ, 'tranquil').sort()).toEqual(['carbonore', 'stonyore']);
    expect(refineryOres(econ, 'marsroads').sort()).toEqual(['metalore', 'stonyore']);
    expect(refineryOres(econ, 'meridian')).toEqual([]);
    expect(quoteBuy(econ, 'tranquil', 'stonyore', 1, T0).ok).toBe(false);
    expect(bestTrades(createEconomy({ credits: 1e6 }), 'tranquil', 'marsroads', T0, T0 + DAY).some((i) => i.good.endsWith('ore'))).toBe(false);
    const first = oreValue(econ, 'marsroads', 'metalore', 300, T0);
    holdStore(() => econ).put('metalore', 300);
    expect(sell(econ, 'marsroads', 'metalore', 300, T0).ok).toBe(true);
    const second = oreValue(econ, 'marsroads', 'metalore', 300, T0);
    expect(second).toBeLessThan(first);
    expect(oreValue(econ, 'highdock', 'metalore', 300, T0)).toBe(0);
  });
});

// ------------------------------------------------------------------ balance

/**
 * The trading benchmark: the best in-system run (High Dock and Port Tranquil
 * on Economy transfers, 5 days a leg and 2 in port), buying each time the
 * single most profitable cargo, fuel paid, over 120 days. Credits a day at a
 * steady working purse: profit is banked after each leg, so the figure is what
 * that much capital earns, not what it grows into.
 */
function tradingPerDay(purse: number): number {
  const econ: Economy = createEconomy({ credits: purse });
  let t = T0, at = 'highdock', banked = 0;
  const leg = 5 * DAY, dv = 4e3;
  while (t < T0 + 120 * DAY) {
    banked += econ.account.credits - purse;
    econ.account.credits = purse;
    const to = at === 'highdock' ? 'tranquil' : 'highdock';
    const i = bestTrades(econ, at, to, t, t + leg, { credits: econ.account.credits - 100, limit: 1 })[0];
    econ.account.credits -= caloricCost(econ, at, t, tripFuel(dv, i ? i.tonnes : 0).caloricTonnes);
    if (i) buy(econ, at, i.good, i.units, t);
    t += leg;
    if (i) sell(econ, to, i.good, i.units, t);
    at = to;
    t += 2 * DAY;
  }
  banked += econ.account.credits - purse;
  return banked / ((t - T0) / DAY);
}

/** Representative mining trips, one per ore, at a typical grade. */
const BALANCE_TRIPS = (tonnes = PACKET_HOLD_TONNES) => [
  // Stony ore from the Moon to Port Tranquil overhead: half a day down and back up, 4.5 km/s.
  { name: 'Moon > Port Tranquil (stony)', rock: 'S' as const, g: 1.62, refinery: 'tranquil', distance: 0, localTime: 0.5 * DAY, localDv: 4.5e3 },
  // Stony ore from Mars to Mars Roads.
  { name: 'Mars > Mars Roads (stony)', rock: 'S' as const, g: 3.71, refinery: 'marsroads', distance: 0, localTime: 0.5 * DAY, localDv: 9e3 },
  // Carbon-rich ore from Ceres to Port Tranquil, at a good window (1.8 AU).
  { name: 'Ceres > Port Tranquil (carbon-rich)', rock: 'C' as const, g: 0.28, refinery: 'tranquil', distance: 1.8 * AU, localTime: DAY, localDv: 5e3 },
  // Metal ore from Psyche (landable from stage 1b) to Mars Roads, at a good window (1.8 AU).
  { name: 'Psyche > Mars Roads (metal)', rock: 'M' as const, g: 0.13, refinery: 'marsroads', distance: 1.8 * AU, localTime: DAY, localDv: 5e3 },
].map((x) => ({ ...x, tonnes }));

describe('balance', () => {
  it('trades for 2,000 to 3,000 cr a day on 25,000 cr, and mines for about the same', () => {
    const trade10 = tradingPerDay(10_000), trade25 = tradingPerDay(25_000), trade100 = tradingPerDay(100_000);
    const grade = 0.53; // the mean grade
    const rows = BALANCE_TRIPS().map((s) => ({ s, e: miningCycle({ ...s, grade, t: T0 }) }));
    console.log(`\nTrading High Dock <-> Port Tranquil (Economy): ${trade10.toFixed(0)} cr/day on 10,000 cr, ${trade25.toFixed(0)} on 25,000, ${trade100.toFixed(0)} on 100,000\n` +
      `Mining, ${PACKET_HOLD_TONNES} t a trip, grade ${grade}:\n` +
      rows.map(({ s, e }) => `  ${s.name.padEnd(38)} dig ${e.digDays.toFixed(1).padStart(5)} d  travel ${e.travelDays.toFixed(1).padStart(5)} d (at ${(e.accel / 9.81).toFixed(2)} g)  ore ${e.revenue.toFixed(0).padStart(6)}  fuel ${e.fuel.toFixed(0).padStart(5)}  net ${e.profit.toFixed(0).padStart(6)}  ${e.perDay.toFixed(0).padStart(4)} cr/day`).join('\n'));
    // The owner's target (2026-12-12): about ten times the old ~210 cr/day, so 2,000 to 3,000 a day on
    // 25,000 cr, growing with capital (a richer merchant fills more of the hold with dear goods).
    expect(trade25).toBeGreaterThan(2000);
    expect(trade25).toBeLessThan(3000);
    expect(trade10).toBeLessThan(0.6 * trade25);
    expect(trade100).toBeGreaterThan(2.5 * trade25);
    // Mining about level with trading on 25,000 cr.
    const ref = trade25;
    for (const { s, e } of rows) {
      expect(e.perDay, s.name).toBeGreaterThan(0.75 * ref);
      expect(e.perDay, s.name).toBeLessThan(1.35 * ref);
    }
    // Metal pays most a tonne, and a trip; stony least.
    const perTonne = (r: (typeof rows)[number]) => r.e.revenue / r.s.tonnes;
    expect(perTonne(rows[3])).toBeGreaterThan(perTonne(rows[2]));
    expect(perTonne(rows[2])).toBeGreaterThan(perTonne(rows[0]));
  });

  it('takes the tonnes a trip as a parameter (for ore containers later)', () => {
    const s = BALANCE_TRIPS(3000)[3];
    const big = miningCycle({ ...s, grade: 0.53, t: T0 });
    const small = miningCycle({ ...BALANCE_TRIPS()[3], grade: 0.53, t: T0 });
    expect(big.digDays).toBeCloseTo(small.digDays * 10, 6);
    expect(big.revenue).toBeGreaterThan(small.revenue);
  });
});
