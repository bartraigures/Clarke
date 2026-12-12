// The price board: for one good, every market in the present star system (stations,
// surface bases, carriers present) with the price to buy and to sell there, what
// the place makes or uses, the trip from here and how old the news is. Opened by
// the ⌕ button by a good's name in the station services market (src/ui/trade.ts).
// Pure data and text here, so it can be tested; trade.ts puts it on the page.
//
// News: prices travel by radio at light speed, so a market light-minutes away is
// seen as it was that long ago (its drift and its stock then). Within one system
// that is seconds to an hour or so; the model's other price knowledge
// (Route.knownAt, newsDelay) is for other stars, which are never on this board.
import { goodById, marketView, type Economy, type GoodId } from '../sim/trade';
import { AU } from '../sim/sol';
import { C } from '../sim/voyage';
import { fmtDuration } from './format';
import { fmtPrice } from './tradeview';

/** A market to show: where it is from here, as far as known. */
export interface BoardPlace {
  id: string;
  name: string;
  /** Guessed trip from here, s (a fast transfer at the present drive). */
  travel?: number;
  /** Straight-line distance from here, m. */
  distance?: number;
}

export type BoardSort = 'buy' | 'sell' | 'trip' | 'name';

export interface BoardRow {
  id: string;
  name: string;
  /** The market the ship is at. */
  here: boolean;
  /** Price of the next unit bought there; null where none is for sale (ore, or empty stock). */
  buy: number | null;
  /** Price paid there for the next unit sold. */
  sell: number;
  /** 'P' produces it, 'C' consumes it, '' neither. */
  role: 'P' | 'C' | '';
  stock: number;
  /** Trip from here, s (0 here; null when not known). */
  travel: number | null;
  distance: number | null;
  /** How old these prices are, s: light time from here. */
  age: number;
  /** The cheapest place to buy, and the dearest to sell, of those shown. */
  cheapest: boolean;
  dearest: boolean;
}

export interface PriceBoard {
  good: GoodId;
  name: string;
  /** Raw ore: refineries only, and none sells it. */
  ore: boolean;
  rows: BoardRow[];
  cheapest: BoardRow | null;
  dearest: BoardRow | null;
  /** Markets in the system that do not trade it. */
  untraded: string[];
}

/**
 * The board for `good` at home time t: `here` (null when not at a market) and
 * the other places of the system. Places that do not trade the good are left
 * out (so ore shows only refineries) and named in `untraded`.
 */
export function priceBoard(econ: Economy, good: GoodId, here: BoardPlace | null, others: readonly BoardPlace[], t: number, sort: BoardSort = 'buy'): PriceBoard {
  const g = goodById(good);
  if (!g) throw new Error(`Unknown goods: ${good}`);
  const rows: BoardRow[] = [];
  const untraded: string[] = [];
  const seen = new Set<string>();
  const places = [...(here ? [{ ...here, travel: 0, distance: 0 }] : []), ...others];
  for (const p of places) {
    if (seen.has(p.id) || !econ.sites.has(p.id)) continue;
    seen.add(p.id);
    const age = p.distance && p.distance > 0 ? p.distance / C : 0;
    const v = marketView(econ, p.id, t - age);
    const line = v?.lines.find((l) => l.good === good);
    if (!v || !line || !line.traded) {
      untraded.push(p.name);
      continue;
    }
    rows.push({
      id: p.id, name: p.name, here: !!here && p.id === here.id,
      buy: g.ore || line.stock <= 0 ? null : line.buy,
      sell: line.sell,
      role: line.role === 'produces' ? 'P' : line.role === 'consumes' ? 'C' : '',
      stock: line.stock,
      travel: p.travel ?? null, distance: p.distance ?? null, age,
      cheapest: false, dearest: false,
    });
  }
  let cheapest: BoardRow | null = null, dearest: BoardRow | null = null;
  for (const r of rows) {
    if (r.buy !== null && (!cheapest || r.buy < cheapest.buy!)) cheapest = r;
    if (!dearest || r.sell > dearest.sell) dearest = r;
  }
  if (cheapest) cheapest.cheapest = true;
  if (dearest) dearest.dearest = true;
  const key: Record<BoardSort, (r: BoardRow) => number | string> = {
    buy: (r) => r.buy ?? Infinity,
    sell: (r) => -r.sell,
    trip: (r) => r.travel ?? Infinity,
    name: (r) => r.name,
  };
  const k = key[sort];
  rows.sort((a, b) => {
    const x = k(a), y = k(b);
    return x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name);
  });
  return { good, name: g.name, ore: !!g.ore, rows, cheapest, dearest, untraded };
}

/** One line, for the ⌕ button's tip: "cheapest to buy: X at N cr; dearest to sell: Y at M cr". */
export function boardSummary(b: PriceBoard): string {
  const buy = b.cheapest ? `cheapest to buy: ${b.cheapest.name} at ${fmtPrice(b.cheapest.buy!)} cr` : b.ore ? 'no market sells it (refineries buy it)' : 'none for sale here';
  const sell = b.dearest ? `dearest to sell: ${b.dearest.name} at ${fmtPrice(b.dearest.sell)} cr` : 'no market here buys it';
  return `${buy}; ${sell}`;
}

/** Distance in a few characters: km near by, AU further out. */
export function fmtReach(m: number | null): string {
  if (m === null) return '';
  if (m < 1e3) return 'here';
  if (m < 1e9) return `${Math.round(m / 1e3).toLocaleString('en-GB')} km`;
  return `${(m / AU).toFixed(2)} AU`;
}

/** The board's cells as text, one object per row, in the board's order. */
export function boardCells(b: PriceBoard): { id: string; here: boolean; cheapest: boolean; dearest: boolean; cells: string[] }[] {
  return b.rows.map((r) => ({
    id: r.id, here: r.here, cheapest: r.cheapest, dearest: r.dearest,
    cells: [
      r.here ? `${r.name} (here)` : r.name,
      r.role,
      r.buy === null ? '—' : fmtPrice(r.buy),
      fmtPrice(r.sell),
      r.stock.toLocaleString('en-GB'),
      r.here ? '' : r.travel === null ? '?' : `~${fmtDuration(r.travel)}`,
      r.here ? '' : fmtReach(r.distance),
      r.here ? 'now' : r.age < 1 ? 'now' : `${fmtDuration(r.age)} old`,
    ],
  }));
}

export const BOARD_HEADINGS = ['Market', 'P/C', 'Buy', 'Sell', 'Stock', 'Trip', 'Dist', 'News'] as const;
