import { describe, expect, it } from 'vitest';
import { buy, createEconomy, GOODS, marketView, PACKET_HOLD_TONNES } from '../sim/trade';
import { TRADE_TIPS, tradeTipSource } from './tradetips';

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
    expect(src('buy:water', null)).toMatch(/spread of about [5-7]%/);
  });

  it('says nothing when not docked, or for keys it does not know', () => {
    const off = tradeTipSource({ econ: () => econ, now: () => T0, dockedAt: () => null, peers: () => [] });
    expect(off('stock:food', null)).toBeNull();
    expect(off('col.buy', null)).toBe(TRADE_TIPS['col.buy']);
    expect(src('nonsense', null)).toBeNull();
  });

  it('quotes the hold size the model uses', () => {
    expect(TRADE_TIPS.perf).toContain(`${PACKET_HOLD_TONNES} t`);
  });
});
