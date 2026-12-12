import { describe, expect, it } from 'vitest';
import { bestSells, bestTrades, buy, createEconomy, fuelQuote, marketView, PACKET_TANK, quoteBuy, quoteSell, repairQuote } from '../sim/trade';
import { fmtCr, fmtGain, fmtTonnes, fuelLine, marketRows, purseLine, repairLine, sellHintLines, tradeIdeaLines, tradeLine, travelGuess } from './tradeview';

const T0 = 8e8;

describe('formatting', () => {
  it('formats credits and tonnes', () => {
    expect(fmtCr(10000)).toBe('10,000 cr');
    expect(fmtCr(1234.6)).toBe('1,235 cr');
    expect(fmtGain(-567)).toBe('−567 cr');
    expect(fmtGain(1234)).toBe('+1,234 cr');
    expect(fmtTonnes(0)).toBe('0');
    expect(fmtTonnes(0.02)).toBe('0.02');
    expect(fmtTonnes(2.5)).toBe('2.5');
    expect(fmtTonnes(1300)).toBe('1,300');
    expect(purseLine(10000, 12.5, 300)).toBe('purse   <b>10,000 cr</b>   cargo 13 / 300 t');
  });

  it('guesses a fast transfer time', () => {
    // Earth to Moon at 1 g: about 3.5 hours.
    expect(travelGuess(3.844e8, 9.81) / 3600).toBeCloseTo(3.5, 1);
  });
});

describe('market rows', () => {
  it('has one row per good with prices, marks and holdings', () => {
    const econ = createEconomy();
    buy(econ, 'highdock', 'food', 10, T0);
    const v = marketView(econ, 'highdock', T0)!;
    const rows = marketRows(v);
    expect(rows).toHaveLength(v.lines.length);
    const food = rows.find((r) => r.good === 'food')!;
    expect(food.held).toBe('10');
    expect(food.canSell).toBe(true);
    expect(food.role).toBe('P'); // Earth grows food
    expect(Number(food.buy.replace(/,/g, ''))).toBeGreaterThan(Number(food.sell.replace(/,/g, '')));
    expect(['▲', '▼', '–']).toContain(food.trend);
    expect(rows.find((r) => r.good === 'specimens')!.role).toBe('C');
    expect(rows.find((r) => r.good === 'water')!.held).toBe('');
  });

  it('marks goods a carrier does not keep', () => {
    const econ = createEconomy();
    const rows = marketRows(marketView(econ, 'meridian', T0)!);
    const art = rows.find((r) => r.good === 'art')!;
    expect(art.traded).toBe(false);
    expect(art.canBuy).toBe(false);
    expect(rows.find((r) => r.good === 'caloric')!.traded).toBe(true);
  });
});

describe('quote lines', () => {
  it('words a quote, a result and a refusal', () => {
    const econ = createEconomy();
    const q = tradeLine('buy', quoteBuy(econ, 'highdock', 'food', 10, T0), 'Foodstuffs');
    expect(q.ok).toBe(true);
    expect(q.text).toMatch(/^Buy 10 Foodstuffs: costs [\d,]+ cr \(.+ each\); leaves [\d,]+ cr$/);
    const r = tradeLine('buy', buy(econ, 'highdock', 'food', 10, T0), 'Foodstuffs', true);
    expect(r.text).toMatch(/^Bought 10 Foodstuffs: paid/);
    const no = tradeLine('sell', quoteSell(econ, 'highdock', 'water', 1, T0), 'Water');
    expect(no.ok).toBe(false);
    expect(no.text).toMatch(/no Water/);
    const broke = tradeLine('buy', quoteBuy(econ, 'highdock', 'fissiles', 100, T0), 'Fissiles');
    expect(broke.ok).toBe(false);
    expect(broke.text).toMatch(/costs .* you have|room|Only/);
  });

  it('words fuel and repair quotes', () => {
    const econ = createEconomy({ credits: 50_000 });
    expect(fuelLine(fuelQuote(econ, 'highdock', T0, PACKET_TANK), 'Fill').text).toBe('Tanks are full');
    const half = fuelLine(fuelQuote(econ, 'highdock', T0, { ...PACKET_TANK, dvSpent: 4e6 }), 'Fill');
    expect(half.text).toMatch(/^Fill: [\d.]+% → 100\.0%, .* t caloric, [\d,]+ cr$/);
    expect(repairLine(repairQuote(econ, 'highdock', T0, 1), 'Full').text).toBe('Hull is sound');
    expect(repairLine(repairQuote(econ, 'highdock', T0, 0.9), 'Full').text).toMatch(/^Full: 10\.0% of hull, [\d,]+ cr$/);
  });
});

describe('hints', () => {
  it('names where to sell what is aboard, and the best cargoes from here', () => {
    const econ = createEconomy();
    buy(econ, 'highdock', 'food', 20, T0);
    const sells = sellHintLines(bestSells(econ, ['tranquil', 'marsroads'], T0));
    expect(sells).toHaveLength(1);
    expect(sells[0]).toMatch(/^Foodstuffs ×20: best at (Port Tranquil|Mars Roads), [\d,]+ cr \([+−][\d,]+ cr on cost\)$/);
    const ideas = ['tranquil', 'marsroads'].flatMap((to) =>
      bestTrades(econ, 'highdock', to, T0, T0 + 86400, { limit: 1 }).map((idea) => ({ to, travel: 86400, idea })));
    const lines = tradeIdeaLines(ideas, 2);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines[0]).toMatch(/^Buy [\d,]+ .+ here \(.+ t, [\d,]+ cr\), sell at \w+ in ~1d 0h: \+[\d,]+ cr$/);
  });
});
