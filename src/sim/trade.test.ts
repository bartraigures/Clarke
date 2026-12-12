// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DAY } from './sol';
import { buildStarSystem } from './starsystem';
import type { Catalogue, Star } from './stars';
import {
  FREIGHT_RATE, GOODS, PACKET_DRY_MASS, PACKET_HOLD_TONNES, PACKET_TANK, START_CREDITS, CALORIC_FRACTION,
  accountSummary, addSites, bestSells, bestTrades, buy, buyFuel, buyRepair, caloricCost, cargoMass, carrierPassage,
  createEconomy, dvSpentAt, estimateRoute, fuelQuote, fullPropellant, loadedPerformance, marketView, maxBuy, newsDelay,
  quoteBuy, quoteSell, refreshMarket, repairQuote, restore, sell, sitesFromDefs, snapshot, stationProfile, tankFraction,
  tripFuel, type Economy, type GoodId,
} from './trade';

const YEAR = 365.25 * DAY;
const T0 = 26 * YEAR; // about 2026
const SOL_STATIONS = ['highdock', 'tranquil', 'marsroads'];
const CARRIERS = ['meridian', 'halcyon'];

const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
cat.stars.forEach((s, i) => (s.index = i));
const nearest = cat.stars.filter((s) => s.pc !== null).sort((a, b) => a.pc! - b.pc!).slice(0, 30);
const proxima = cat.stars.find((s) => s.name === 'Proxima Centauri')!;

function withStar(econ: Economy, star: Star): string[] {
  const sites = sitesFromDefs(buildStarSystem(cat, star), star);
  addSites(econ, sites);
  return sites.map((s) => s.id);
}

/** Every traded line at a station is finite, positive, with a positive spread. */
function checkSane(econ: Economy, id: string, t: number) {
  const v = marketView(econ, id, t)!;
  expect(v, id).not.toBeNull();
  const traded = v.lines.filter((l) => l.traded);
  expect(traded.length, id).toBeGreaterThan(0);
  for (const l of traded) {
    const base = GOODS.find((g) => g.id === l.good)!.base;
    expect(Number.isFinite(l.mid) && l.mid > 0, `${id} ${l.good}`).toBe(true);
    expect(l.buy, `${id} ${l.good}`).toBeGreaterThan(l.sell);
    expect(l.sell).toBeGreaterThan(0);
    // Never absurd: within a factor of 4 of the base price.
    expect(l.mid / base, `${id} ${l.good}`).toBeGreaterThan(0.25);
    expect(l.mid / base, `${id} ${l.good}`).toBeLessThan(4);
    expect(l.stock).toBeGreaterThan(0);
  }
  return v;
}

// ------------------------------------------------------------------ trip assumptions
// Economy (coasting transfers, from the Packet's model): High Dock (1,200 km up) to low lunar
// orbit about 4 km/s, 5 days; Earth or Moon to Mars on a Hohmann transfer about 6 km/s, 259 days.
// Fast (brachistochrone at the Packet's 9.81 m/s^2): dv = 2 sqrt(d a), time 2 sqrt(d / a):
// Earth-Moon 384,400 km -> 123 km/s, 3.5 h; Earth-Mars at a typical 1.5 AU -> 2,970 km/s, 3.5 days.
const A = 9.81, AU = 1.495978707e11;
const brach = (d: number) => ({ dv: 2 * Math.sqrt(d * A), time: 2 * Math.sqrt(d / A) });
const LEGS: Record<string, { econ: { dv: number; time: number }; fast: { dv: number; time: number } }> = {
  'highdock>tranquil': { econ: { dv: 4e3, time: 5 * DAY }, fast: brach(3.844e8) },
  'highdock>marsroads': { econ: { dv: 6e3, time: 259 * DAY }, fast: brach(1.5 * AU) },
  'tranquil>marsroads': { econ: { dv: 6e3, time: 259 * DAY }, fast: brach(1.5 * AU) },
};
const leg = (a: string, b: string) => LEGS[`${a}>${b}`] ?? LEGS[`${b}>${a}`];

const pad = (s: string | number, n: number) => String(s).padStart(n);
const padr = (s: string | number, n: number) => String(s).padEnd(n);

describe('goods', () => {
  it('has 12 to 18 goods with sane figures, caloric among them', () => {
    expect(GOODS.length).toBeGreaterThanOrEqual(12);
    expect(GOODS.length).toBeLessThanOrEqual(18);
    expect(new Set(GOODS.map((g) => g.id)).size).toBe(GOODS.length);
    for (const g of GOODS) {
      expect(g.unitMass).toBeGreaterThan(0);
      expect(g.base).toBeGreaterThan(0);
    }
    expect(GOODS.some((g) => g.id === 'caloric')).toBe(true);
    console.log('\nGoods\n' + GOODS.map((g) => `${padr(g.name, 20)} ${pad(g.unitMass, 5)} t/unit ${pad(g.base, 5)} cr/unit ${pad(Math.round(g.base / g.unitMass), 6)} cr/t  ${g.category}${g.hazard ? ', hazard' : ''}`).join('\n'));
  });
});

describe('markets', () => {
  it('are deterministic', () => {
    const a = createEconomy(), b = createEconomy();
    withStar(a, proxima);
    withStar(b, proxima);
    for (const id of [...SOL_STATIONS, ...CARRIERS, `s${proxima.index}-st1`]) {
      expect(marketView(a, id, T0 + 1234)).toEqual(marketView(b, id, T0 + 1234));
      expect(stationProfile(a, id)).toEqual(stationProfile(b, id));
    }
  });

  it('price rises as stock falls, and buy is always above sell', () => {
    const econ = createEconomy({ credits: 1e9, holdCapacity: 1e6 });
    let last = marketView(econ, 'highdock', T0)!.lines.find((l) => l.good === 'alloys')!;
    for (let k = 0; k < 10; k++) {
      expect(buy(econ, 'highdock', 'alloys', 100, T0).ok).toBe(true);
      const now = marketView(econ, 'highdock', T0)!.lines.find((l) => l.good === 'alloys')!;
      expect(now.stock).toBe(last.stock - 100);
      expect(now.mid).toBeGreaterThan(last.mid);
      expect(now.buy).toBeGreaterThan(now.sell);
      last = now;
    }
    for (let k = 0; k < 10; k++) {
      expect(sell(econ, 'highdock', 'alloys', 100, T0).ok).toBe(true);
      const now = marketView(econ, 'highdock', T0)!.lines.find((l) => l.good === 'alloys')!;
      expect(now.mid).toBeLessThan(last.mid);
      last = now;
    }
  });

  it('relaxes toward equilibrium over hours, weeks and centuries, with finite prices', () => {
    const econ = createEconomy({ credits: 1e9, holdCapacity: 1e6 });
    const eq = marketView(econ, 'tranquil', T0)!.lines.find((l) => l.good === 'food')!;
    const take = Math.floor(eq.stock * 0.6);
    expect(buy(econ, 'tranquil', 'food', take, T0).ok).toBe(true);
    const food = (t: number) => marketView(econ, 'tranquil', t)!.lines.find((l) => l.good === 'food')!;
    const s0 = food(T0).stock;
    const deficit = eq.eqStock - s0;
    // A few hours: almost nothing.
    expect(eq.eqStock - food(T0 + 3 * 3600).stock).toBeGreaterThan(0.99 * deficit);
    // One time constant (14 days for food): about 63% made good.
    const recovered = 1 - (eq.eqStock - food(T0 + 14 * DAY).stock) / deficit;
    expect(recovered).toBeGreaterThan(0.6);
    expect(recovered).toBeLessThan(0.66);
    // A trend arrow shows it recovering: price falling back.
    expect(food(T0).trend).toBe('down');
    // Two hundred years at once: back at equilibrium, prices sane everywhere.
    const far = T0 + 200 * YEAR;
    expect(Math.abs(food(far).stock - eq.eqStock)).toBeLessThanOrEqual(1);
    checkSane(econ, 'tranquil', far);
    refreshMarket(econ, 'tranquil', far);
    expect(econ.markets.get('tranquil')!.t).toBe(far);
    // Prices decades on differ, but stay within reason.
    const ratios = SOL_STATIONS.flatMap((id) => {
      const a = marketView(econ, id, T0)!.lines, b = marketView(econ, id, T0 + 40 * YEAR)!.lines;
      return a.filter((l) => l.traded).map((l) => b.find((x) => x.good === l.good)!.mid / l.mid); // (ores: refineries only)
    });
    expect(ratios.some((r) => Math.abs(r - 1) > 0.05)).toBe(true);
    expect(ratios.every((r) => r > 0.7 && r < 1.4)).toBe(true);
  });

  it('exist and are sane for every Sol station, the carriers, and the 30 nearest stars', () => {
    const econ = createEconomy();
    for (const id of [...SOL_STATIONS, ...CARRIERS]) for (const t of [T0, T0 + 3600, T0 + 200 * YEAR]) checkSane(econ, id, t);
    // Carriers keep a chandlery: fuel and stores only.
    const car = marketView(econ, 'meridian', T0)!;
    expect(car.lines.filter((l) => l.traded).map((l) => l.good).sort()).toEqual(['caloric', 'food', 'medicines', 'water']);
    let count = 0;
    const envs = new Map<string, number>();
    for (const s of nearest) {
      for (const id of withStar(econ, s)) {
        for (const t of [T0, T0 + 100 * YEAR]) checkSane(econ, id, t);
        const p = stationProfile(econ, id)!;
        expect(p.kind).toBe('frontier');
        expect(p.dev).toBeGreaterThan(0);
        expect(p.dev).toBeLessThan(0.7);
        envs.set(p.env, (envs.get(p.env) ?? 0) + 1);
        count++;
      }
    }
    expect(count).toBeGreaterThanOrEqual(30);
    console.log(`\n${count} frontier stations round the 30 nearest stars; environments: ${[...envs].map(([e, n]) => `${e} ${n}`).join(', ')}`);
  });
});

describe('trading', () => {
  it('validates buys and sells', () => {
    const econ = createEconomy();
    expect(buy(econ, 'nowhere', 'food', 1, T0)).toMatchObject({ ok: false, reason: 'No market here' });
    expect(buy(econ, 'meridian', 'art', 1, T0).reason).toMatch(/not traded at Indiaman Meridian/);
    expect(buy(econ, 'highdock', 'food', 1.5, T0).reason).toMatch(/whole number/);
    expect(buy(econ, 'highdock', 'food', 0, T0).reason).toMatch(/whole number/);
    expect(buy(econ, 'highdock', 'nonsense' as GoodId, 1, T0).reason).toMatch(/Unknown goods/);
    const artStock = marketView(econ, 'highdock', T0)!.lines.find((l) => l.good === 'art')!.stock;
    expect(buy(econ, 'highdock', 'art', artStock + 1, T0).reason).toMatch(/Only \d+ units of Art & Heirlooms in stock/);
    expect(buy(econ, 'highdock', 'water', 301, T0).reason).toMatch(/hold has room for 300 more units/);
    expect(buy(econ, 'highdock', 'machinery', 200, T0).reason).toMatch(/That costs [\d,]+ cr; you have 10,000 cr/);
    expect(sell(econ, 'highdock', 'food', 1, T0).reason).toBe('You have no Foodstuffs aboard');
    expect(econ.account.credits).toBe(START_CREDITS);
    expect(econ.markets.size).toBe(0);

    const q = quoteBuy(econ, 'highdock', 'food', 50, T0);
    expect(q.ok).toBe(true);
    expect(econ.account.credits).toBe(START_CREDITS);
    const r = buy(econ, 'highdock', 'food', 50, T0);
    expect(r).toEqual({ ...q, balance: START_CREDITS - q.credits });
    expect(econ.account.credits).toBe(START_CREDITS - r.credits);
    expect(cargoMass(econ.account)).toBe(50);
    expect(sell(econ, 'highdock', 'food', 51, T0).reason).toBe('You have only 50 units of Foodstuffs');
    const qs = quoteSell(econ, 'highdock', 'food', 20, T0);
    expect(qs.credits).toBeLessThan(q.credits * 0.4); // the spread: selling back at once loses
    const s = sell(econ, 'highdock', 'food', 20, T0);
    expect(s).toEqual({ ...qs, balance: qs.balance });
    expect(s.ok).toBe(true);
    expect(econ.account.hold).toEqual([{ good: 'food', units: 30, paid: expect.closeTo(r.credits * 0.6, 6) }]);

    const m = maxBuy(econ, 'highdock', 'machinery', T0);
    expect(m.limit).toBe('credits');
    expect(buy(econ, 'highdock', 'machinery', m.units, T0).ok).toBe(true);
    expect(buy(econ, 'highdock', 'machinery', 1, T0).ok).toBe(false);
    const w = maxBuy(econ, 'highdock', 'water', T0);
    expect(buy(econ, 'highdock', 'water', w.units + 1, T0).ok).toBe(false);
    expect(buy(econ, 'highdock', 'water', w.units, T0).ok).toBe(true);
    expect(sell(econ, 'highdock', 'water', w.units, T0).ok).toBe(true);
    const sum = accountSummary(econ, T0, 'highdock');
    expect(sum.holdUsed).toBe(30 + m.units);
    expect(sum.holdFree).toBe(PACKET_HOLD_TONNES - 30 - m.units);
    expect(sum.cargoValue).toBeGreaterThan(0);
  });

  it('makes no profit from any sequence of buys and sells at one station at one time', () => {
    let seed = 12345;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
    for (const id of [...SOL_STATIONS, ...CARRIERS]) {
      const econ = createEconomy({ credits: 1e7, holdCapacity: 1e5 });
      const traded = marketView(econ, id, T0)!.lines.filter((l) => l.traded).map((l) => l.good);
      for (let trial = 0; trial < 40; trial++) {
        const before = econ.account.credits;
        const goods = new Map<GoodId, number>();
        for (let k = 0; k < 12; k++) {
          const g = traded[Math.floor(rnd() * traded.length)];
          const n = 1 + Math.floor(rnd() * 200);
          if (rnd() < 0.5) { if (buy(econ, id, g, n, T0).ok) goods.set(g, (goods.get(g) ?? 0) + n); }
          else if ((goods.get(g) ?? 0) >= n && sell(econ, id, g, n, T0).ok) goods.set(g, goods.get(g)! - n);
        }
        // Unwind to the holdings we started with.
        for (const [g, n] of goods) if (n > 0) expect(sell(econ, id, g, n, T0).ok).toBe(true);
        expect(econ.account.credits, `${id} trial ${trial}`).toBeLessThanOrEqual(before);
      }
    }
  });

  it('saturates when the best route is worked over and over', () => {
    const econ = createEconomy({ credits: 1e6 });
    const profits: number[] = [];
    let t = T0;
    let [a, b] = ['highdock', 'tranquil'];
    for (let run = 0; run < 40; run++) {
      const best = bestTrades(econ, a, b, t, t + 1 * DAY, { limit: 1 })[0];
      if (!best) { profits.push(0); } else {
        expect(buy(econ, a, best.good, best.units, t).ok).toBe(true);
        t += DAY;
        const r = sell(econ, b, best.good, best.units, t);
        profits.push(r.credits - best.cost);
      }
      [a, b] = [b, a];
      t += DAY;
    }
    const first = (profits[0] + profits[1]) / 2, last = (profits[38] + profits[39]) / 2;
    console.log(`\nWorking High Dock <-> Port Tranquil on a day's hop each way: first runs ${profits.slice(0, 4).map((p) => Math.round(p)).join(', ')}; last runs ${profits.slice(-4).map((p) => Math.round(p)).join(', ')}`);
    expect(last).toBeLessThan(0.6 * first);
  });
});

describe('fuel and repairs', () => {
  it('fills tanks by mass and charges for the caloric', () => {
    const econ = createEconomy({ credits: 1e6 });
    const full = fullPropellant(PACKET_TANK);
    expect(full).toBeCloseTo(PACKET_DRY_MASS * (Math.exp(0.8) - 1), 6);
    const empty = { ...PACKET_TANK, dvSpent: PACKET_TANK.dvCapacity };
    expect(tankFraction(empty)).toBeCloseTo(0, 12);
    expect(tankFraction(PACKET_TANK)).toBeCloseTo(1, 12);
    for (const f of [0, 0.25, 0.5, 0.9, 1]) expect(tankFraction({ ...PACKET_TANK, dvSpent: dvSpentAt(PACKET_TANK, f) })).toBeCloseTo(f, 9);

    const q = fuelQuote(econ, 'tranquil', T0, empty);
    expect(q.ok).toBe(true);
    expect(q.dvSpent).toBeCloseTo(0, 3);
    expect(q.dvRestored).toBeCloseTo(8e6, 0);
    expect(q.propellantTonnes).toBeCloseTo(full, 6);
    expect(q.caloricTonnes).toBeCloseTo(full * CALORIC_FRACTION, 6);
    const half = fuelQuote(econ, 'tranquil', T0, empty, 0.5);
    expect(half.propellantTonnes).toBeCloseTo(full / 2, 6);
    expect(half.cost).toBeLessThan(q.cost);
    expect(half.cost).toBeGreaterThan(q.cost * 0.45);
    // Already fuller than asked: nothing to buy.
    expect(fuelQuote(econ, 'tranquil', T0, PACKET_TANK, 0.5)).toMatchObject({ ok: true, cost: 0, dvRestored: 0 });
    // Cheaper where caloric is made (the Moon) than where it is used (Earth, Mars).
    const there = (id: string) => fuelQuote(econ, id, T0, empty).cost;
    expect(there('tranquil')).toBeLessThan(there('highdock'));
    expect(there('tranquil')).toBeLessThan(there('marsroads'));

    const stock0 = marketView(econ, 'tranquil', T0)!.lines.find((l) => l.good === 'caloric')!.stock;
    const r = buyFuel(econ, 'tranquil', T0, empty);
    expect(r).toEqual(q);
    expect(econ.account.credits).toBe(1e6 - q.cost);
    expect(marketView(econ, 'tranquil', T0)!.lines.find((l) => l.good === 'caloric')!.stock).toBe(Math.floor(stock0 - q.caloricTonnes + 1e-9));
    const poor = createEconomy({ credits: 100 });
    expect(buyFuel(poor, 'tranquil', T0, empty).reason).toMatch(/Fuel costs .* you have 100 cr/);
    expect(poor.account.credits).toBe(100);
    console.log(`\nFuel: full tanks from empty ${full.toFixed(0)} t propellant, ${(full * CALORIC_FRACTION).toFixed(1)} t caloric: ${['tranquil', 'highdock', 'marsroads', 'meridian'].map((id) => `${id} ${there(id)} cr`).join(', ')}`);
  });

  it('prices repairs per percent of hull', () => {
    const econ = createEconomy();
    const q = repairQuote(econ, 'highdock', T0, 0.75);
    expect(q.percent).toBe(25);
    expect(q.cost).toBe(Math.ceil(25 * q.perPercent));
    expect(q.perPercent).toBeGreaterThan(60);
    expect(q.perPercent).toBeLessThan(250);
    const r = buyRepair(econ, 'highdock', T0, 0.75);
    expect(r.ok).toBe(true);
    expect(r.hull).toBe(1);
    expect(econ.account.credits).toBe(START_CREDITS - q.cost);
    expect(repairQuote(econ, 'highdock', T0, 1).cost).toBe(0);
    expect(repairQuote(econ, 'meridian', T0, 0.5).perPercent).toBeGreaterThan(repairQuote(econ, 'highdock', T0, 0.5).perPercent);
    const poor = createEconomy({ credits: 10 });
    expect(buyRepair(poor, 'highdock', T0, 0.5)).toMatchObject({ ok: false, hull: 0.5 });
    console.log(`\nRepairs: ${['highdock', 'tranquil', 'marsroads', 'meridian'].map((id) => `${id} ${Math.round(repairQuote(econ, id, T0, 0).perPercent)} cr/%`).join(', ')}`);
  });

  it('says what cargo does to the ship', () => {
    const empty = loadedPerformance(0);
    expect(empty.dvCapacity).toBeCloseTo(8e6, 0);
    expect(empty.accelFactor).toBe(1);
    const laden = loadedPerformance(PACKET_HOLD_TONNES);
    expect(laden.dvCapacity).toBeLessThan(8e6);
    expect(laden.dvCapacity).toBeGreaterThan(6.5e6);
    expect(laden.accelFactor).toBeLessThan(1);
    expect(tripFuel(6e3, 0).propellantTonnes).toBeLessThan(tripFuel(6e3, 300).propellantTonnes);
  });
});

describe('saving', () => {
  it('round-trips through JSON', () => {
    const econ = createEconomy();
    buy(econ, 'highdock', 'food', 40, T0);
    sell(econ, 'highdock', 'food', 10, T0 + DAY);
    buy(econ, 'tranquil', 'water', 100, T0 + 6 * DAY);
    const json = JSON.parse(JSON.stringify(snapshot(econ)));
    expect(json.version).toBe(1);
    expect(Object.keys(json.markets).sort()).toEqual(['highdock', 'tranquil']);
    const back = restore(json);
    expect(back.account).toEqual(econ.account);
    for (const id of [...SOL_STATIONS, ...CARRIERS]) {
      for (const t of [T0 + 6 * DAY, T0 + 30 * DAY]) expect(marketView(back, id, t)).toEqual(marketView(econ, id, t));
    }
    expect(snapshot(back)).toEqual(snapshot(econ));
    // A goods line missing from an old save starts at equilibrium.
    delete json.markets.highdock.stock.art;
    const old = restore(json);
    const art = marketView(old, 'highdock', T0 + DAY)!.lines.find((l) => l.good === 'art')!;
    expect(art.stock).toBe(Math.floor(art.eqStock));
    expect(() => restore({ ...json, version: 99 })).toThrow(/version/);
  });
});

// ------------------------------------------------------------------ the trade table

describe('the trade loop', () => {
  it('logs the best trades in Sol and to Proxima', () => {
    const econ = createEconomy();
    const name = (id: string) => stationProfile(econ, id)!.name;
    const rows: string[] = [];
    const head = `${padr('route', 30)} ${padr('cargo', 20)} ${pad('units', 6)} ${pad('t', 6)} ${pad('cost', 9)} ${pad('gross', 8)} ${pad('fuel E', 7)} ${pad('net E', 8)} ${pad('fuel F', 7)} ${pad('net F', 8)}`;
    let fastLosses = 0, fastRows = 0, bestNetEcon = 0;
    for (const a of SOL_STATIONS) for (const b of SOL_STATIONS) {
      if (a === b) continue;
      const L = leg(a, b);
      const ideas = bestTrades(econ, a, b, T0, T0 + L.econ.time, { credits: START_CREDITS, holdTonnes: PACKET_HOLD_TONNES, limit: 3 });
      for (const i of ideas) {
        const fuelE = caloricCost(econ, a, T0, tripFuel(L.econ.dv, i.tonnes).caloricTonnes);
        const fuelF = caloricCost(econ, a, T0, tripFuel(L.fast.dv, i.tonnes).caloricTonnes);
        // Fast arrives sooner, so its sale is priced at the earlier time.
        const fastGross = estimateRoute(econ, { from: a, to: b, tBuy: T0, tSell: T0 + L.fast.time, cargo: [i] }).profit;
        rows.push(`${padr(`${name(a)} > ${name(b)}`, 30)} ${padr(i.name, 20)} ${pad(i.units, 6)} ${pad(i.tonnes.toFixed(0), 6)} ${pad(i.cost, 9)} ${pad(i.profit, 8)} ${pad(fuelE, 7)} ${pad(i.profit - fuelE, 8)} ${pad(fuelF, 7)} ${pad(fastGross - fuelF, 8)}`);
        fastRows++;
        if (fastGross - fuelF < i.profit - fuelE) fastLosses++;
        bestNetEcon = Math.max(bestNetEcon, i.profit - fuelE);
      }
    }
    console.log(`\nBest in-system trades, ${START_CREDITS} cr and ${PACKET_HOLD_TONNES} t hold, from ${(T0 / YEAR + 2000).toFixed(0)} (E = Economy, F = Fast, fuel bought where loaded, tanks full at start)\n${head}\n${rows.join('\n')}`);
    // Good margins in Sol since the 2026-12-12 retune (producers and consumers differ by up to about
    // 1.5x each way): a leg can earn half the stake or more, but never many times it.
    expect(bestNetEcon).toBeGreaterThan(0.3 * START_CREDITS);
    expect(bestNetEcon).toBeLessThan(1.5 * START_CREDITS);
    // Fast usually earns less than Economy once its fuel is paid for.
    expect(fastLosses / fastRows).toBeGreaterThan(0.5);

    // Interstellar, by Indiaman, with a merchant's capital.
    const capital = 1_000_000;
    const [prox] = withStar(econ, proxima);
    const pp = stationProfile(econ, prox)!;
    const pv = marketView(econ, prox, T0)!, hv = marketView(econ, 'highdock', T0)!;
    console.log(`\n${pp.name} (Proxima): ${pp.env}, development ${pp.dev.toFixed(2)}, k ${pp.k.toFixed(2)}, spread ${pp.spread.toFixed(3)}\n` +
      pv.lines.map((l, i) => `   ${padr(l.name, 20)} a ${pad(pp.goods[i].affinity.toFixed(2), 5)}  stock ${pad(l.stock, 6)}  buy ${pad(l.buy, 5)} sell ${pad(l.sell, 5)}   High Dock buy ${pad(hv.lines[i].buy, 5)} sell ${pad(hv.lines[i].sell, 5)}`).join('\n'));
    const dist = proxima.pc! * 3.0856775814913673e16;
    const delay = newsDelay(econ, prox);
    const lines: string[] = [];
    const mixes: { a: string; b: string; cruise: number; cost: number; expected: number; realised: number }[] = [];
    for (const [a, b] of [['highdock', prox], [prox, 'highdock']]) {
      for (const [label, cruise] of [['Economy (0.5c)', 0.5], ['Fast (flat out)', 1]] as const) {
        const pass0 = carrierPassage(dist, cruise, 0);
        const tSell = T0 + pass0.home;
        // What the merchant believes: the far market's prices as the last news had them.
        const knownAt = a === 'highdock' ? T0 - delay : T0;
        const ideas = bestTrades(econ, a, b, T0, tSell, { credits: capital, holdTonnes: PACKET_HOLD_TONNES, knownAt, limit: 5 });
        lines.push(`${name(a)} > ${name(b)}, ${label}: ${(pass0.home / YEAR).toFixed(1)} y home, ${(pass0.ship / YEAR).toFixed(1)} y aboard, berth ${pass0.berth} cr`);
        // A mixed cargo: take the best goods in turn while hold and capital last.
        let credits = capital, hold = PACKET_HOLD_TONNES;
        const cargo: { good: GoodId; units: number }[] = [];
        for (;;) {
          const next = bestTrades(econ, a, b, T0, tSell, { credits, holdTonnes: hold, knownAt })
            .filter((i) => !cargo.some((c) => c.good === i.good))
            .find((i) => i.profit > FREIGHT_RATE * i.tonnes * (pass0.dvProper / 299792458));
          if (!next) break;
          cargo.push({ good: next.good, units: next.units });
          credits -= next.cost;
          hold -= next.tonnes;
        }
        const mixT = PACKET_HOLD_TONNES - hold;
        const exp = estimateRoute(econ, { from: a, to: b, tBuy: T0, tSell, cargo, knownAt, fuelCost: carrierPassage(dist, cruise, mixT).cost });
        const got = estimateRoute(econ, { from: a, to: b, tBuy: T0, tSell, cargo, fuelCost: exp.fuelCost });
        mixes.push({ a, b, cruise, cost: exp.cost, expected: exp.profit, realised: got.profit });
        lines.push(`   mixed cargo ${cargo.map((c) => c.good).join(', ')}: ${mixT.toFixed(1)} t, cost ${exp.cost}, passage ${exp.fuelCost}, net expected ${exp.profit}, realised ${got.profit}`);
        for (const i of ideas) {
          const pass = carrierPassage(dist, cruise, i.tonnes);
          const real = estimateRoute(econ, { from: a, to: b, tBuy: T0, tSell, cargo: [i] }).profit;
          lines.push(`   ${padr(i.name, 20)} ${pad(i.units, 6)} u ${pad(i.tonnes.toFixed(1), 6)} t  cost ${pad(i.cost, 8)}  expected gross ${pad(i.profit, 8)}  realised ${pad(real, 8)}  freight ${pad(pass.freight, 7)}  net ${pad(real - pass.cost, 8)}`);
        }
      }
    }
    console.log(`\nInterstellar (news from Proxima is ${(delay / YEAR).toFixed(1)} y old at home; ${capital} cr capital, ${PACKET_HOLD_TONNES} t hold)\n${lines.join('\n')}`);
    const toProx = bestTrades(econ, 'highdock', prox, T0, T0 + carrierPassage(dist, 0.5, 0).home, { credits: capital, holdTonnes: PACKET_HOLD_TONNES });
    // Economy crossings with a mixed light cargo are expected to pay well, both ways.
    for (const m of mixes.filter((m) => m.cruise === 0.5)) expect(m.expected).toBeGreaterThan(0.15 * m.cost);
    // Light goods lead outbound.
    expect(GOODS.find((g) => g.id === toProx[0].good)!.unitMass).toBeLessThan(1);
  });

  it('lets a careful in-system trader grow a small stake many times in a dozen runs, slowing as the markets run thin', () => {
    const econ = createEconomy();
    let t = T0, at = 'highdock';
    const log: string[] = [];
    const returns: number[] = [];
    for (let run = 0; run < 12; run++) {
      let best: { to: string; good: GoodId; units: number; net: number; time: number; dv: number } | null = null;
      for (const to of SOL_STATIONS) {
        if (to === at) continue;
        const L = leg(at, to);
        for (const i of bestTrades(econ, at, to, t, t + L.econ.time, { credits: econ.account.credits - 100, limit: 2 })) {
          const fuel = caloricCost(econ, at, t, tripFuel(L.econ.dv, i.tonnes).caloricTonnes);
          // A careful trader ranks by profit per day of travel, so the short Moon run counts.
          const score = (i.profit - fuel) / (L.econ.time / DAY);
          if (!best || score > best.net / (best.time / DAY)) best = { to, good: i.good, units: i.units, net: i.profit - fuel, time: L.econ.time, dv: L.econ.dv };
        }
      }
      if (!best) { at = at === 'highdock' ? 'tranquil' : 'highdock'; t += 5 * DAY; continue; }
      const c0 = econ.account.credits;
      const fuel = caloricCost(econ, at, t, tripFuel(best.dv, 300).caloricTonnes);
      econ.account.credits -= fuel;
      expect(buy(econ, at, best.good, best.units, t).ok).toBe(true);
      t += best.time;
      expect(sell(econ, best.to, best.good, best.units, t).ok).toBe(true);
      returns.push((econ.account.credits - c0) / c0);
      log.push(`${padr(stationProfile(econ, at)!.name, 14)} > ${padr(stationProfile(econ, best.to)!.name, 14)} ${padr(best.good, 11)} ${pad(best.units, 5)}  ${pad(econ.account.credits - c0, 6)} cr -> ${econ.account.credits}`);
      at = best.to;
      t += 2 * DAY;
    }
    const growth = econ.account.credits / START_CREDITS;
    console.log(`\nA dozen Economy runs from ${START_CREDITS} cr (${((t - T0) / YEAR).toFixed(1)} years):\n${log.join('\n')}\nx${growth.toFixed(2)}`);
    // Since the 2026-12-12 retune a leg on a small stake returns over half of it, so a stake
    // compounds fast; but the return falls as the cargo outgrows the markets' depth.
    expect(growth).toBeGreaterThan(10);
    expect(growth).toBeLessThan(200);
    expect(returns[0]).toBeGreaterThan(0.4);
    expect(returns[returns.length - 1]).toBeLessThan(0.25);
  });

  it('hints where the hold sells best', () => {
    const econ = createEconomy();
    buy(econ, 'marsroads', 'rareearths', 10, T0);
    buy(econ, 'marsroads', 'water', 50, T0);
    const hints = bestSells(econ, SOL_STATIONS, T0);
    expect(hints.length).toBe(2);
    expect(hints[0].gain).toBeGreaterThanOrEqual(hints[1].gain);
    expect(hints.find((h) => h.good === 'rareearths')!.stationId).toBe('highdock');
  });
});
