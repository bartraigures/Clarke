// Every popup tip on the station services panel (src/ui/trade.ts), in one
// place to edit. The figures quoted are the economy model's own
// (src/sim/trade.ts, src/sim/loading.ts); change them here if the rules change.
//
// Static tips are in TRADE_TIPS, by key. Keys of the form `<kind>:<good>` on
// the market table's cells are written per row from the live market
// (goodTip, stockTip and the rest below). The first line of each tip is its heading.
import {
  GOODS, SOL_MARKET, accountSummary, bestSells, bestTrades, goodById, marketView, type Economy, type GoodId, type MarketLine, type MarketView, type SellHint,
} from '../sim/trade';
import type { TipSource } from './tips';
import { fmtCr, fmtPrice, fmtTonnes, sellHintLines, tradeIdeaLines, type RouteIdea } from './tradeview';
import { boardSummary, priceBoard } from './priceboard';

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Sol's strongest lean (|a| 0.9) on the price: what a producer asks and a consumer pays, against the usual. */
const SOL_LOW = Math.exp(-SOL_MARKET.k * 0.9), SOL_HIGH = Math.exp(SOL_MARKET.k * 0.9);
/** In words, for the P/C tips: "about a third off where it is made, about half again where it is used". */
export const SOL_LEAN = `up to about ${pct(1 - SOL_LOW)} off where it is made and ${pct(SOL_HIGH - 1)} over where it is used, so about ${(SOL_HIGH / SOL_LOW).toFixed(1)} times between them`;

export const TRADE_TIPS: Record<string, string> = {
  // The market table's headings.
  'col.goods': `Goods
The goods traded here. Point at a name for what it is and where it sells best; click a row to choose it for the Quantity line.`,
  'col.unit': `t/unit: tonnes per unit
Prices are per unit, and the hold is filled by mass. Light goods (0.02 to 0.1 t) pack far more value into each tonne of hold than bulk goods at 1 t.`,
  'col.stock': `Stock: units this market holds now
You cannot buy more than this. Buying lowers it and the price rises; selling raises it and the price falls. Left alone, stock drifts back to its normal level over a few weeks (two to six, by good).`,
  'col.buy': `Buy: what the next unit costs you
A big order costs more than units × this figure: each unit is priced at the stock left after the one before, so the average climbs as you buy. Point at a buy button for the exact total.`,
  'col.sell': `Sell: what the market pays for your next unit
Always below Buy: the gap is the spread, the market's cut. It is ${pct(SOL_MARKET.spread)} of the price at Sol's stations, 8 to 16% around other stars (wider where settlements are small), 14% on a carrier, and 3 points more on hazardous Caloric and Fissiles. So buying and selling again at the same station always loses money.
Selling a lot floods the market: stock rises and the price falls under your own order. Twice the normal stock takes about a quarter off the price; four times, about half.`,
  'col.trend': `Tr: the price a week from now
If nobody trades: ▲ more than 1% dearer, ▼ more than 1% cheaper, – within 1%. Prices move as stock drifts back to normal (after your own trades too) and wander slowly over months and years.`,
  'col.pc': `P/C: what this place makes and uses
P: produced here, so stock is deep and the price low: a good place to buy.
C: consumed here, so stock is thin and the price high: a good place to sell.
Blank: neither leans strongly. In Sol the difference is ${SOL_LEAN}; around other stars it can be more again. The ≡ button by a good's name shows every station's prices for it.`,
  'col.held': `Held: units of it in your hold
Point at a figure for what you paid and what it would fetch here.`,
  'col.buybtns': `Buy buttons
1 or 10 units, or max: as many as you can, limited by stock, free hold or credits, whichever runs out first. Point at one to see the cost in the blue line below the table.`,
  'col.sellbtns': `Sell buttons
1 or 10 units, or all you hold. Point at one to see what it fetches in the blue line below the table.`,

  // The buttons on every row.
  'btn.buy.1': 'Buy one unit\nThe blue line below the table shows the cost and your credits after it.',
  'btn.buy.10': 'Buy ten units\nThe price climbs a little with each unit; the blue line shows the total.',
  'btn.buy.max': 'Buy as many as you can\nUntil the stock runs out, the hold is full, or the credits run out, whichever comes first. The blue line shows how many, and the cost.',
  'btn.sell.1': 'Sell one unit\nThe blue line below the table shows what it fetches.',
  'btn.sell.10': 'Sell ten units\nThe price falls a little with each unit; the blue line shows the total.',
  'btn.sell.max': 'Sell all you hold of this\nA big lot depresses the price under it; the blue line shows the total. Another station may pay more: see HINTS.',

  // The rest of the panel.
  account: `Credits and hold
Credits: your purse. Hold: cargo aboard / capacity, by mass in tonnes. "Cargo would fetch" is what selling everything here now would bring, each lot priced as it would sell, falling under its own weight.
Cargo makes the ship heavier: see the line under the fuel and hull.`,
  qty: 'Quantity\nClick a row to choose the good, type how many units, then Buy or Sell. The two lines below quote both ways.',
  qbuy: 'Buy the typed quantity of the chosen good',
  qsell: 'Sell the typed quantity of the chosen good',
  quote: 'Quote\nPoint at any buy, sell, fuel or repair button to see what it would cost or fetch here; after a click, what it did.',
  services: 'Ship services\nFuel and repairs, at this station\'s prices.',
  fuel: `Fuel: caloric
Caloric is the drive fuel: a dense energetic compound that heats reaction mass (mostly water) to an exhaust speed of 10,000 km/s. It is 2% of the propellant by mass and nearly all of its cost; the water is thrown in.
Fuel % is how full the tanks are by mass. Full tanks hold about 2,200 t of propellant (44 t of caloric) and give 8,000 km/s of Δv with an empty hold.
Fuel is bought off this market's Caloric stock, so it raises Caloric's price here. Caloric bought in the market table goes in the hold as cargo, not in the tanks.`,
  water: `Lander water: tanks kept for the landers on her cradles
Apart from the hold: a barque carries 500 t, a Packet 40 t. Refuelling a lander on a cradle (fleet panel, 6) takes from these first, then from Water & Volatiles in the hold. Bought at this market's Water & Volatiles price; real mass while aboard.`,
  water10: 'Lander water +10%\nAdds a tenth of the tanks\' capacity. Point at it for the price.',
  waterfill: 'Fill the lander water tanks\nPoint at it for the tonnes and the price, off this market\'s Water & Volatiles.',
  fuel10: 'Fuel +10%\nAdds a tenth of full tanks by mass: about 220 t of propellant, 4.4 t of caloric. Point at it for the price.',
  fuelfill: 'Fill the tanks\nPoint at it for the tonnes of caloric and the price. A fill from empty is about 44 t of caloric: roughly 10,000 cr on the Moon, where it is made, to 18,000 cr at Earth or Mars.',
  hull: `Hull
Hull strength left. Collisions with stations and hard landings wear it down; at 0% the ship is wrecked, and a weak hull can give way in a landing it would otherwise survive.
Each % repaired costs 0.6 t of Refined Metals and 0.1 t of Machinery at this market's prices, plus 30 cr of labour: about 115 to 135 cr a % in Sol, half as much again aboard a carrier.`,
  rep10: 'Repair +10%\nRestores a tenth of the hull. Point at it for the price.',
  repfull: 'Repair in full\nRestores the hull to 100%. Point at it for the price.',
  perf: `Cargo and the drive
The tanks hold a fixed mass of propellant, so cargo cuts both acceleration and Δv. A full 300 t hold costs about 7% of acceleration and 10% of full-tank Δv. The fuel gauge is unchanged when cargo comes aboard; the Δv it buys falls.`,
  carrier: `Carrier
A carrier's chandlery stocks only Water & Volatiles, Caloric, Foodstuffs and Medicines, in small stores (a tenth of a big station's), at a 14% spread (17% on Caloric). Repairs cost half as much again as at a yard.
A fare between stars is the carrier's fuel bill shared out: 3 cr per tonne of your ship (1,800 t for the Packet) plus 50 cr per tonne of cargo, for each c (light speed) of proper Δv she spends accelerating and braking. Flat out costs more than cruising at half light speed, but arrives sooner.`,
  hints: `Hints (updated every 3 s)
"best at": for goods in your hold, the other station or base in this system that would pay most for all of it now, and the gain over what you paid.
"Buy … here, sell at": the most profitable single cargo from here to each other station or base (best two shown), sized to your credits and free hold, priced for when you would arrive on a fast transfer at your present drive (bases add 3 hours for the descent). Fuel is not counted.`,
  gear: `Mining gear
A 45 t excavator rig: a boom with a cutter drum and a conveyor into the hold, driven by 300 kW from the ship's own plant (no caloric). Fitted, it rides under the keel and digs while landed (key 4).
Its 45 t counts against acceleration and Δv like cargo, whether digging or not. Dig rate depends on the rock: loose carbon-rich ground is fast, stony slower, metal must be milled and is slowest.`,
  gearfit: 'Fit mining gear\nBuy and fit the rig here. Point at it for the price.',
  gearoff: 'Remove the gear\nThe yard takes it back at half price and the ship is 45 t lighter.',
  grapple: `Rock grapple
Four lattice arms at the nose with 4 m thrust pads and ground screws. With it she can come down nose first on a small rock (Bennu, Eros, Phobos and the like; not one with a base or station) and clamp on (key 5 flies her to a pole), then push the whole rock with her drive, pointing out into space, and change its orbit.
Its 60 t counts like cargo. It sits at the nose and the mining gear under the keel, so both can be fitted. Clamped, the rock's mass joins hers: Bennu's 73 million t leaves the pair about 300 m/s on full tanks and 0.14 mm/s² of push (the pads bear 10 MN); weeks of thrust. Clamped at a pole she pushes along the rock's spin axis; clamped near the equator ("Clamp at equator") she pushes prograde, retrograde or radially in pulses, firing only while the turning rock brings her nose round to face the way asked: about a sixth of the time, 95% of the thrust going that way.`,
  grapplefit: 'Fit the rock grapple\nBuy and fit it here. Point at it for the price.',
  grappleoff: 'Remove the grapple\nThe yard takes it back at half price and the ship is 60 t lighter.',
  close: 'Close (b)\nb opens it again while docked, or landed on a pad.',

  // The price board (src/ui/priceboard.ts), opened by the ≡ button by a good's name.
  'pb.title': `Price board
One good at every station, base and carrier in this system: what it costs to buy and fetches to sell there. Green marks the cheapest place to buy, orange the dearest to sell. Ore shows only the refineries that buy it. Close it with ×, or the ≡ button again.`,
  'pb.col.market': 'Market\nThe station, surface base or carrier. Click to sort by name.',
  'pb.col.pc': 'P/C\nP: made there, so cheap. C: used there, so dear.',
  'pb.col.buy': 'Buy: the price of the next unit there\nBig orders cost more as the stock falls. — where none is for sale. Click to sort, cheapest first.',
  'pb.col.sell': 'Sell: what the next unit fetches there\nBig lots fetch less as the market fills. Click to sort, dearest first.',
  'pb.col.stock': 'Stock: units in that market now',
  'pb.col.trip': 'Trip: a fast transfer from here at the present drive\nAccelerate half way, brake the rest (bases add 3 hours for the descent). An Economy transfer takes far longer but costs little fuel. Click to sort, nearest first.',
  'pb.col.dist': 'Dist: straight-line distance from here now',
  'pb.col.news': `News: how old these prices are
Prices come by radio at light speed: a second from the Moon, minutes from Mars, hours from the outer planets. Prices from another star are years old.`,
};

/** Element ids on the panel and the tip each carries. */
export const TRADE_TIP_IDS: Record<string, string> = {
  'trade-account': 'account', 'trade-qty': 'qty', 'trade-qbuy': 'qbuy', 'trade-qsell': 'qsell', 'trade-quote': 'quote',
  'trade-fuel': 'fuel', 'trade-fuel10': 'fuel10', 'trade-fuelfill': 'fuelfill',
  'trade-water': 'water', 'trade-water10': 'water10', 'trade-waterfill': 'waterfill',
  'trade-hull': 'hull', 'trade-rep10': 'rep10', 'trade-repfull': 'repfull',
  'trade-gear': 'gear', 'trade-gearfit': 'gearfit', 'trade-gearoff': 'gearoff',
  'trade-grapple': 'grapple', 'trade-grapplefit': 'grapplefit', 'trade-grappleoff': 'grappleoff', 'trade-perf': 'perf', 'trade-carrier': 'carrier', 'trade-hints': 'hints', 'trade-close': 'close',
};

/** Section headings (by their text) and their tips. */
export const TRADE_TIP_HEADINGS: Record<string, string> = { 'SHIP SERVICES': 'services', HINTS: 'hints' };

const DAYS = (g: GoodId) => goodById(g)!.tauDays;
const n = (x: number) => x.toLocaleString('en-GB');

/** A good's own tip: what it is, its mass, this market's lean, and where it sells best. */
export function goodTip(line: MarketLine, view: Pick<MarketView, 'name'>, extra: { sell?: SellHint | null; idea?: RouteIdea | null } = {}): string {
  const g = goodById(line.good)!;
  const out = [g.name, g.blurb];
  const perT = g.unitMass < 1 ? ` (${n(Math.round(1 / g.unitMass))} units to the tonne)` : '';
  out.push(`${g.unitMass >= 1 ? g.unitMass : fmtTonnes(g.unitMass)} t per unit${perT}.${g.hazard ? ' Hazardous: a wider spread.' : ''}`);
  if (!line.traded) out.push(`Not traded at ${view.name}.`);
  else {
    const lean = line.role === 'produces' ? 'produces it (P): cheap to buy here' : line.role === 'consumes' ? 'consumes it (C): worth selling here' : 'neither makes nor uses much of it';
    out.push(`${view.name} ${lean}.`);
  }
  if (extra.sell) out.push(`Best sale in this system: ${sellHintLines([extra.sell], 1)[0]}.`);
  if (extra.idea) out.push(`Best run from here: ${tradeIdeaLines([extra.idea], 1)[0]}.`);
  return out.join('\n');
}

/** The stock cell: now against normal, and how fast it recovers. */
export function stockTip(line: MarketLine): string {
  if (!line.traded) return `Stock\n${line.name} is not traded here.`;
  const rel = line.eqStock > 0 ? line.stock / line.eqStock : 1;
  const state = rel < 0.9 ? 'below normal, so the price is above its usual level' : rel > 1.1 ? 'above normal, so the price is below its usual level' : 'about normal';
  return `Stock: ${n(line.stock)} units\nNormal here: about ${n(line.eqStock)}. Now ${state}. Disturbed stock recovers about two-thirds of the way to normal in ${DAYS(line.good)} days. An emptied market asks about 2.2 times its usual price.`;
}

/** The buy or sell cell: the price, and this market's spread. */
export function priceTip(line: MarketLine, side: 'buy' | 'sell'): string {
  const head = side === 'buy' ? TRADE_TIPS['col.buy'] : TRADE_TIPS['col.sell'];
  if (!line.traded) return head;
  return `${head}\nHere: buy ${fmtPrice(line.buy)}, sell ${fmtPrice(line.sell)}, a spread of ${(line.spread * 100).toFixed(0)}%.`;
}

/** The trend cell. */
export function trendTip(line: MarketLine): string {
  if (!line.traded) return `Tr\n${line.name} is not traded here.`;
  const what = line.trend === 'up' ? '▲ Rising: a week from now, with no trading, over 1% dearer.'
    : line.trend === 'down' ? '▼ Falling: a week from now, with no trading, over 1% cheaper.'
      : '– Steady: within 1% a week from now, with no trading.';
  const why = line.stock < line.eqStock * 0.97 ? ' Stock is below normal and refilling, which pulls the price down.'
    : line.stock > line.eqStock * 1.03 ? ' Stock is above normal and draining, which pulls the price up.' : '';
  return `Trend: ${line.name}\n${what}${why} Prices also wander slowly over months and years.`;
}

/** The P/C cell. */
export function roleTip(line: MarketLine, view: Pick<MarketView, 'name' | 'kind'>): string {
  if (!line.traded) return `P/C\n${line.name} is not traded here.`;
  const strength = view.kind === 'sol' ? `In Sol the effect on price is ${SOL_LEAN}.` : 'Away from Sol the effect on price is larger still.';
  if (line.role === 'produces') return `P: ${view.name} produces this\nStock runs deep and the price low: buy here, sell where it is marked C. ${strength}`;
  if (line.role === 'consumes') return `C: ${view.name} consumes this\nStock runs thin and the price high: sell here, buy where it is marked P. ${strength}`;
  return `P/C: blank\n${view.name} neither makes nor uses much ${line.name}; its price here is near the usual.`;
}

/** The held cell. */
export function heldTip(name: string, units: number, avgPaid: number | null, value: number | null): string {
  if (!units) return `Held\nYou have no ${name} aboard.`;
  const paid = avgPaid !== null ? `, paid ${fmtPrice(avgPaid)} each on average` : '';
  const fetch = value ? `\nSelling all here now fetches ${fmtCr(value)}.` : '';
  return `Held: ${n(units)} ${name}\n${n(units)} units${paid}.${fetch}`;
}

export interface TradeTipContext {
  econ(): Economy;
  now(): number;
  dockedAt(): { id: string } | null;
  peers(): { id: string; name: string; travel: number; distance?: number }[];
}

/** The ≡ button's tip: the one-line summary of a good's price board. */
export function boardTip(ctx: TradeTipContext, good: GoodId): string | null {
  const at = ctx.dockedAt();
  const g = goodById(good);
  if (!at || !g) return null;
  const econ = ctx.econ();
  const here = { id: at.id, name: econ.sites.get(at.id)?.name ?? at.id };
  const b = priceBoard(econ, good, here, ctx.peers().filter((p) => p.id !== at.id), ctx.now());
  return `Prices in this system: ${g.name}\n${boardSummary(b)}.\nClick for every station's prices.`;
}

/** The tip source for the station services panel: static tips, and the market table's per-row tips from the live market. */
export function tradeTipSource(ctx: TradeTipContext): TipSource {
  return (key) => {
    if (key in TRADE_TIPS) return TRADE_TIPS[key];
    const pb = /^pb:(\w+)$/.exec(key);
    if (pb) return boardTip(ctx, pb[1] as GoodId);
    const m = /^(good|stock|buy|sell|trend|role|held|unit):(\w+)$/.exec(key);
    if (!m) return null;
    const [, kind, good] = m;
    if (kind === 'unit') return TRADE_TIPS['col.unit'];
    const at = ctx.dockedAt();
    if (!at) return null;
    const econ = ctx.econ(), t = ctx.now();
    const v = marketView(econ, at.id, t);
    const line = v?.lines.find((l) => l.good === good);
    if (!v || !line) return null;
    switch (kind) {
      case 'stock': return stockTip(line);
      case 'buy': case 'sell': return priceTip(line, kind);
      case 'trend': return trendTip(line);
      case 'role': return roleTip(line, v);
      case 'held': {
        const lot = accountSummary(econ, t, at.id).lots.find((l) => l.good === good);
        return heldTip(line.name, line.held, lot ? lot.avgPaid : null, lot?.value ?? null);
      }
      default: {
        const peers = ctx.peers().filter((p) => p.id !== at.id && econ.sites.has(p.id));
        const sell = line.held ? bestSells(econ, peers.map((p) => p.id), t, GOODS.length).find((h) => h.good === good) ?? null : null;
        let idea: RouteIdea | null = null;
        if (line.traded) {
          for (const p of peers) {
            const i = bestTrades(econ, at.id, p.id, t, t + p.travel).find((x) => x.good === good);
            if (i && (!idea || i.profit > idea.idea.profit)) idea = { to: p.name, travel: p.travel, idea: i };
          }
        }
        return goodTip(line, v, { sell, idea });
      }
    }
  };
}
