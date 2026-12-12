import { describe, expect, it } from 'vitest';
import { buy, createEconomy, GOODS, marketView, PACKET_HOLD_TONNES, SOL_MARKET } from '../sim/trade';
import { SOL_LEAN, TRADE_TIPS, tradeTipSource } from './tradetips';

const T0 = 8e8;

describe('station services tips', () => {
  const econ = createEconomy();
  buy(econ, 'highdock', 'food', 20, T0);
  const src = tradeTipSource({
    econ: () => econ, now: () => T0, dockedAt: () => ({ id: 'highdock' }),
    peers: () => [{ id: 'tranquil', name: 'Port Tranquil', travel: 4 * 3600 }, { id: 'marsroads', name: 'Mars Roads', travel: 5 * 86400 }],
  });

  it('has a tip for every column, button and section, each with a heading line', () => {
    for (const k of ['col.goods', 'col.unit', 'col.stock', 'col.buy', 'col.sell', 'col.trend', 'col.pc', 'col.held',
      'btn.buy.1', 'btn.buy.10', 'btn.buy.max', 'btn.sell.1', 'btn.sell.10', 'btn.sell.max', 'fuel', 'hull', 'account', 'hints']) {
      expect(src(k, null), k).toBeTruthy();
    }
    for (const t of Object.values(TRADE_TIPS)) expect(t.length).toBeGreaterThan(5);
  });

  it('writes per-row tips from the live market', () => {
    for (const g of GOODS) {
      for (const kind of ['good', 'stock', 'buy', 'sell', 'trend', 'role', 'held', 'unit']) {
        expect(src(`${kind}:${g.id}`, null), `${kind}:${g.id}`).toBeTruthy();
      }
    }
    const line = marketView(econ, 'highdock', T0)!.lines.find((l) => l.good === 'food')!;
    expect(src('stock:food', null)).toContain(`${line.stock.toLocaleString('en-GB')} units`);
    expect(src('held:food', null)).toContain('Held: 20 Foodstuffs');
    expect(src('good:food', null)).toMatch(/^Foodstuffs\nGrain/);
    expect(src('good:food', null)).toContain('produces it (P)');
    // Food bought at Earth's port is worth more at Mars, which consumes it.
    expect(src('good:food', null)).toContain('Best sale in this system: Foodstuffs ×20: best at');
    expect(src('role:specimens', null)).toMatch(/^C: High Dock consumes this/);
    expect(src('buy:water', null)).toMatch(/spread of 5%/);
  });

  it('says nothing when not docked, or for keys it does not know', () => {
    const off = tradeTipSource({ econ: () => econ, now: () => T0, dockedAt: () => null, peers: () => [] });
    expect(off('stock:food', null)).toBeNull();
    expect(off('col.buy', null)).toBe(TRADE_TIPS['col.buy']);
    expect(src('nonsense', null)).toBeNull();
  });

  it('quotes the hold size, the spread and the price leans the model uses', () => {
    expect(TRADE_TIPS.perf).toContain(`${PACKET_HOLD_TONNES} t`);
    expect(TRADE_TIPS['col.sell']).toContain(`It is ${SOL_MARKET.spread * 100}% of the price at Sol's stations`);
    // The strongest lean in Sol's tables is 0.9: a producer's price against a consumer's.
    const ratio = Math.exp(2 * 0.9 * SOL_MARKET.k);
    expect(SOL_LEAN).toContain(`about ${ratio.toFixed(1)} times`);
    expect(TRADE_TIPS['col.pc']).toContain(SOL_LEAN);
    expect(src('role:specimens', null)).toContain(SOL_LEAN);
    // And it is so: Port Tranquil makes caloric (0.9), High Dock uses it (-0.5).
    const mid = (id: string) => marketView(createEconomy(), id, T0)!.lines.find((l) => l.good === 'caloric')!.mid;
    expect(mid('highdock') / mid('tranquil')).toBeGreaterThan(1.5);
  });
});
