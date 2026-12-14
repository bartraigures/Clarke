// What the station services panel shows, as plain text and data: formatting,
// the market table's rows, quote lines and the hint lines. No DOM here, so it
// can be tested on its own; src/ui/trade.ts puts it on the page.
import type { DualFuelQuote, FuelQuote, MarketView, TankFill, RepairQuote, SellHint, TradeIdea, TradeResult, Trend, WaterQuote } from '../sim/trade';
import { fmtDuration } from './format';

/** Whole credits, grouped: "12,345 cr". */
export const fmtCr = (n: number): string => `${Math.round(n).toLocaleString('en-GB')} cr`;

/** A signed amount: "+1,234 cr" or "−567 cr". */
export const fmtGain = (n: number): string => `${n >= 0 ? '+' : '−'}${fmtCr(Math.abs(n))}`;

/** Tonnes, with as many decimals as small amounts need. */
export function fmtTonnes(t: number): string {
  const a = Math.abs(t);
  if (a === 0) return '0';
  if (a < 1) return t.toFixed(2);
  if (a < 10) return t.toFixed(1);
  return Math.round(t).toLocaleString('en-GB');
}

/** A price per unit: whole credits from 100 up, otherwise one decimal. */
export const fmtPrice = (n: number): string => (n >= 100 ? Math.round(n).toLocaleString('en-GB') : n.toFixed(1));

export const TREND_ARROW: Record<Trend, string> = { up: '▲', down: '▼', flat: '–' };

export interface MarketRow {
  good: string;
  name: string;
  traded: boolean;
  perUnit: string;
  stock: string;
  buy: string;
  sell: string;
  trend: string;
  trendTitle: string;
  /** "P" produces, "C" consumes, "" neither. */
  role: string;
  roleTitle: string;
  held: string;
  canBuy: boolean;
  canSell: boolean;
}

/** The market table, one row per good, in the model's order. */
export function marketRows(v: MarketView): MarketRow[] {
  return v.lines.map((l) => {
    const role = l.role === 'produces' ? 'P' : l.role === 'consumes' ? 'C' : '';
    const roleTitle = l.role === 'produces' ? `${v.name} produces this: cheap here` : l.role === 'consumes' ? `${v.name} consumes this: dear here` : '';
    if (!l.traded) {
      return { good: l.good, name: l.name, traded: false, perUnit: fmtTonnes(l.unitMass), stock: '—', buy: '—', sell: '—', trend: '', trendTitle: 'Not traded here',
        role: '', roleTitle: '', held: l.held ? l.held.toLocaleString('en-GB') : '', canBuy: false, canSell: false };
    }
    return {
      good: l.good, name: l.name, traded: true, perUnit: fmtTonnes(l.unitMass),
      stock: l.stock.toLocaleString('en-GB'), buy: fmtPrice(l.buy), sell: fmtPrice(l.sell),
      trend: TREND_ARROW[l.trend], trendTitle: l.trend === 'up' ? 'Price rising' : l.trend === 'down' ? 'Price falling' : 'Price steady',
      role, roleTitle,
      held: l.held ? l.held.toLocaleString('en-GB') : '',
      canBuy: l.stock > 0, canSell: l.held > 0,
    };
  });
}

/** One line for a trade quote or result: what it costs or fetches, or why not. */
export function tradeLine(side: 'buy' | 'sell', r: TradeResult, name: string, done = false): { ok: boolean; text: string } {
  if (!r.ok) return { ok: false, text: r.reason ?? 'Not possible' };
  const verb = side === 'buy' ? (done ? 'Bought' : 'Buy') : done ? 'Sold' : 'Sell';
  const money = side === 'buy' ? `${done ? 'paid' : 'costs'} ${fmtCr(r.credits)}` : `${done ? 'got' : 'fetches'} ${fmtCr(r.credits)}`;
  return { ok: true, text: `${verb} ${r.units.toLocaleString('en-GB')} ${name}: ${money} (${fmtPrice(r.perUnit)} each); ${done ? 'now' : 'leaves'} ${fmtCr(r.balance)}` };
}

/** The fuel line: tanks now, and what filling (or +10%) costs. */
export function fuelLine(q: FuelQuote, what: string): { ok: boolean; text: string } {
  if (q.to - q.from < 1e-6) return { ok: false, text: 'Tanks are full' };
  const stuff = q.reactionTonnes > 0 ? `${fmtTonnes(q.reactionTonnes)} t reaction mass` : `${fmtTonnes(q.caloricTonnes)} t caloric`;
  const body = `${what}: ${(q.from * 100).toFixed(1)}% → ${(q.to * 100).toFixed(1)}%, ${stuff}, ${fmtCr(q.cost)}`;
  return q.ok ? { ok: true, text: body } : { ok: false, text: q.reason ?? body };
}

/** A two-tank ship's fuel line (the tender: sim/trade.ts dualFuelQuote): what each tank gets, and the bill. */
export function dualFuelLine(q: DualFuelQuote, what: string): { ok: boolean; text: string } {
  const { wet, torch } = q.tanks;
  if (wet.toKg - wet.fromKg < 1 && torch.toKg - torch.fromKg < 1) return { ok: false, text: 'Tanks are full' };
  const t = (kg: number) => fmtTonnes(kg / 1000);
  const part = (name: string, f: TankFill, stuff: string) =>
    f.toKg - f.fromKg < 1 ? `${name} full` : `${name} ${t(f.fromKg)} → ${t(f.toKg)} t (${stuff}, ${fmtCr(f.cost)})`;
  const body = `${what}: ${part('hydrogen', wet, `${fmtTonnes(wet.reactionTonnes)} t off the water market`)}; ` +
    `${part('water', torch, `${fmtTonnes(torch.caloricTonnes)} t caloric`)}; ${fmtCr(q.cost)}`;
  return q.ok ? { ok: true, text: body } : { ok: false, text: q.reason ?? body };
}

/** The lander water line: tanks now, and what filling (or +10%) costs. */
export function waterLine(q: WaterQuote, what: string): { ok: boolean; text: string } {
  if (q.to - q.from < 1e-6 && q.capacity > 0 && q.from >= q.capacity - 1e-6) return { ok: false, text: 'Lander water tanks are full' };
  const body = `${what}: ${fmtTonnes(q.from)} → ${fmtTonnes(q.to)} of ${fmtTonnes(q.capacity)} t, ${fmtTonnes(q.tonnes)} t of water, ${fmtCr(q.cost)}`;
  return q.ok ? { ok: true, text: body } : { ok: false, text: q.reason ?? body };
}

export function repairLine(q: RepairQuote, what: string): { ok: boolean; text: string } {
  if (q.percent <= 0) return { ok: false, text: 'Hull is sound' };
  const body = `${what}: ${q.percent.toFixed(1)}% of hull, ${fmtCr(q.cost)}`;
  return q.ok ? { ok: true, text: body } : { ok: false, text: q.reason ?? body };
}

/** Fast transfer between two places this far apart at this acceleration: accelerate half way, brake the rest, s. */
export const travelGuess = (distance: number, accel: number): number => 2 * Math.sqrt(Math.max(0, distance) / accel);

/** For what is in the hold: the best of the other stations to sell it at. */
export function sellHintLines(hints: readonly SellHint[], limit = 2): string[] {
  return hints.slice(0, limit).map((h) => `${h.name} ×${h.units.toLocaleString('en-GB')}: best at ${h.stationName}, ${fmtCr(h.revenue)} (${fmtGain(h.gain)} on cost)`);
}

export interface RouteIdea {
  to: string;
  /** Guessed travel time, s. */
  travel: number;
  idea: TradeIdea;
}

/** The best cargoes from here, one per destination, best first. */
export function tradeIdeaLines(ideas: readonly RouteIdea[], limit = 2): string[] {
  return [...ideas]
    .sort((a, b) => b.idea.profit - a.idea.profit)
    .slice(0, limit)
    .map(({ to, travel, idea }) =>
      `Buy ${idea.units.toLocaleString('en-GB')} ${idea.name} here (${fmtTonnes(idea.tonnes)} t, ${fmtCr(idea.cost)}), sell at ${to} in ~${fmtDuration(travel)}: ${fmtGain(idea.profit)}`);
}

/** The HUD's always-on line. */
export const purseLine = (credits: number, used: number, capacity: number): string =>
  `purse   <b>${fmtCr(credits)}</b>   cargo ${fmtTonnes(used)} / ${fmtTonnes(capacity)} t`;
