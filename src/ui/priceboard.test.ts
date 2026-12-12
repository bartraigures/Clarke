import { describe, expect, it } from 'vitest';
import { AU, DAY } from '../sim/sol';
import { buy, createEconomy, marketView } from '../sim/trade';
import { BOARD_HEADINGS, boardCells, boardSummary, fmtReach, priceBoard } from './priceboard';
import { tradeTipSource } from './tradetips';

const T0 = 26 * 365.25 * DAY;
const HERE = { id: 'highdock', name: 'High Dock' };
const PEERS = [
  { id: 'tranquil', name: 'Port Tranquil', travel: 3.5 * 3600, distance: 3.844e8 },
  { id: 'midbay', name: 'Midbay Hard', travel: 6.5 * 3600, distance: 3.85e8 },
  { id: 'marsroads', name: 'Mars Roads', travel: 3.5 * DAY, distance: 1.5 * AU },
  { id: 'meridian', name: 'Indiaman Meridian', travel: 600, distance: 2e5 },
  { id: 'nowhere', name: 'Nowhere', travel: 1, distance: 1 }, // not a market: left out
];

describe('the price board', () => {
  it('lists every market of the good, marks the cheapest and dearest, and sorts', () => {
    const econ = createEconomy();
    const b = priceBoard(econ, 'food', HERE, PEERS, T0);
    expect(b.rows.map((r) => r.id).sort()).toEqual(['highdock', 'marsroads', 'meridian', 'midbay', 'tranquil']);
    expect(b.rows.find((r) => r.here)!.id).toBe('highdock');
    // Sorted by buy price, cheapest first: Earth grows food (P), the Moon and Mars eat it (C).
    const buys = b.rows.map((r) => r.buy!);
    expect([...buys].sort((x, y) => x - y)).toEqual(buys);
    expect(b.cheapest!.id).toBe('highdock');
    expect(b.cheapest!.role).toBe('P');
    expect(b.rows.filter((r) => r.cheapest)).toHaveLength(1);
    expect(b.dearest!.role).toBe('C');
    expect(b.rows.filter((r) => r.dearest)).toHaveLength(1);
    expect(Math.max(...b.rows.map((r) => r.sell))).toBe(b.dearest!.sell);
    // The figures are the markets' own.
    const tq = b.rows.find((r) => r.id === 'tranquil')!;
    const line = marketView(econ, 'tranquil', T0 - 3.844e8 / 299792458)!.lines.find((l) => l.good === 'food')!;
    expect([tq.buy, tq.sell, tq.stock]).toEqual([line.buy, line.sell, line.stock]);
    // Other orders.
    const bySell = priceBoard(econ, 'food', HERE, PEERS, T0, 'sell').rows.map((r) => r.sell);
    expect([...bySell].sort((x, y) => y - x)).toEqual(bySell);
    expect(priceBoard(econ, 'food', HERE, PEERS, T0, 'trip').rows.map((r) => r.id)).toEqual(['highdock', 'meridian', 'tranquil', 'midbay', 'marsroads']);
    expect(priceBoard(econ, 'food', HERE, PEERS, T0, 'name').rows[0].name).toBe('High Dock');
  });

  it('follows the market: buying a station out makes it dearer on the board', () => {
    const econ = createEconomy({ credits: 1e8, holdCapacity: 1e6 });
    const before = priceBoard(econ, 'medicines', HERE, PEERS, T0).rows.find((r) => r.here)!.buy!;
    buy(econ, 'highdock', 'medicines', 2000, T0);
    expect(priceBoard(econ, 'medicines', HERE, PEERS, T0).rows.find((r) => r.here)!.buy!).toBeGreaterThan(before);
  });

  it('shows ore only at refineries, which buy and never sell it', () => {
    const econ = createEconomy();
    const b = priceBoard(econ, 'stonyore', HERE, PEERS, T0);
    expect(b.ore).toBe(true);
    expect(b.rows.map((r) => r.id).sort()).toEqual(['marsroads', 'tranquil']);
    expect(b.rows.every((r) => r.buy === null)).toBe(true);
    expect(b.cheapest).toBeNull();
    expect(b.untraded).toEqual(expect.arrayContaining(['High Dock', 'Midbay Hard', 'Indiaman Meridian']));
    expect(boardSummary(b)).toMatch(/^no market sells it \(refineries buy it\); dearest to sell: (Port Tranquil|Mars Roads) at [\d.,]+ cr$/);
    expect(priceBoard(econ, 'metalore', HERE, PEERS, T0).rows.map((r) => r.id)).toEqual(['marsroads']);
  });

  it('says how far, how long and how old, in cells and a one-line summary', () => {
    const econ = createEconomy();
    const b = priceBoard(econ, 'caloric', HERE, PEERS, T0, 'trip');
    const cells = boardCells(b);
    expect(cells[0].cells[0]).toBe('High Dock (here)');
    expect(cells[0].cells.length).toBe(BOARD_HEADINGS.length);
    const tq = cells.find((c) => c.id === 'tranquil')!.cells;
    expect(tq[5]).toBe('~3h 30m');
    expect(tq[6]).toBe('384,400 km');
    expect(tq[7]).toBe('1s old'); // 1.3 light-seconds
    expect(cells.find((c) => c.id === 'marsroads')!.cells[7]).toBe('12m 28s old');
    expect(cells.find((c) => c.id === 'marsroads')!.cells[6]).toBe('1.50 AU');
    expect(fmtReach(null)).toBe('');
    // Caloric is made on the Moon and burned at Earth.
    expect(b.cheapest!.id).toBe('tranquil');
    expect(boardSummary(b)).toMatch(/^cheapest to buy: Port Tranquil at [\d,]+ cr; dearest to sell: .+ at [\d,]+ cr$/);
  });

  it('works away from a market, and gives the ≡ button its tip', () => {
    const econ = createEconomy();
    const away = priceBoard(econ, 'water', null, PEERS, T0);
    expect(away.rows.some((r) => r.here)).toBe(false);
    expect(away.rows.length).toBe(4);
    const src = tradeTipSource({ econ: () => econ, now: () => T0, dockedAt: () => ({ id: 'highdock' }), peers: () => PEERS });
    const tip = src('pb:food', null)!;
    expect(tip.split('\n')[0]).toBe('Prices in this system: Foodstuffs');
    expect(tip.split('\n')[1]).toBe(`${boardSummary(priceBoard(econ, 'food', HERE, PEERS, T0))}.`);
    expect(src('pb.col.news', null)).toMatch(/^News/);
  });
});
