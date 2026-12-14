// Station services: the market, fuel and repairs, shown while docked. Opens by
// itself on docking, closes on undocking, and b toggles it. The figures all
// come from the economy model (src/sim/trade.ts); the wording is in
// src/ui/tradeview.ts.
//
// Element ids, for driving it from a script:
//   #trade                       the panel        #trade-close       its close button
//   #trade-buy-<good>-<1|10|max> buy buttons      #trade-sell-<good>-<1|10|max>  sell buttons (max sells all held)
//   #trade-qty, #trade-qbuy, #trade-qsell        a typed quantity of the selected good (click a row to select it)
//   #trade-fuel10, #trade-fuelfill               fuel: +10% of tanks, fill
//   #trade-rep10, #trade-repfull                 repairs: +10% of hull, to full
//   #trade-parts                                 her parts (src/sim/damage.ts), shown when any is damaged: a line each,
//   #trade-reppart-<part>, #trade-repall         repair that part to full; repair everything (as Full)
//   #trade-gearfit, #trade-gearoff               mining gear: fit, take off (src/sim/mining.ts)
//   #trade-grapplefit, #trade-grappleoff         rock grapple: fit, take off (src/sim/grapple.ts)
//   #trade-arms                                   arms (src/sim/arms.ts), for a hull with hardpoints: a line per kind of mount,
//   #trade-armfit-<kind>, #trade-armoff-<kind>   fit one into the first free mount of that kind, take the last one off
//                                                (kinds: spinal, turret, pd, drone, clamp, bay)
//   #trade-crew, #trade-crewn                    hands aboard, sailing minimum, full complement; how many to sign on or pay off
//   #trade-signon, #trade-payoff, #trade-crewfull  sign on that many (at the port's fee), pay off that many, sign on to full
//   #trade-quote                 the live quote / last result line   #trade-account, #trade-hints, #trade-perf
//   #trade-pb-<good>             the ≡ button by a good's name: opens the price board for it
//   #trade-traffic               arrivals and departures of other ships (src/sim/traffic.ts)
//   #trade-board                 the price board (src/ui/priceboard.ts)   #trade-board-close  its close button
//                                its headings sort it (th[data-sort]: buy, sell, trip, name)
import type { Ship } from '../sim/ship';
import {
  GOODS, PACKET_TANK, accountSummary, bestSells, bestTrades, buy, buyRepair, marketView, maxBuy, quoteBuy, quoteSell,
  buyPartRepair, dualFuelQuote, partRepairQuote, repairQuote, sell, type DualFuelQuote, type Economy, type GoodId, type WaterQuote,
} from '../sim/trade';
import { SUBSYSTEMS, isSubId, partLines } from '../sim/damage';
import { shipFuel, type HullTanks } from '../sim/loading';
import { MINING_GEAR, fitGear, gearById, gearSoldAt, removeGear, shipLoad } from '../sim/mining';
import { GRAPPLE, fitGrapple, grappleById, removeGrapple } from '../sim/grapple';
import { armForMount, armsOf, armsSoldAt, armsState, fitArm, hardpointsOf, lastOfKind, mountKindsOf, mountName, removeArm, type MountKind } from '../sim/arms';
import type { ClassId } from '../sim/shipclass';
import { fmtSpeed } from './format';
import { BOARD_HEADINGS, boardCells, priceBoard, type BoardPlace, type BoardSort } from './priceboard';
import { addTipSource, installTips } from './tips';
import { TRADE_TIP_HEADINGS, TRADE_TIP_IDS, tradeTipSource } from './tradetips';
import {
  dualFuelLine, fmtCr, fmtTonnes, fuelLine, marketRows, repairLine, sellHintLines, tradeIdeaLines, tradeLine, waterLine, type RouteIdea,
} from './tradeview';

export interface TradeHooks {
  econ(): Economy;
  /** Home clock, s. */
  now(): number;
  ship: Ship;
  /** Where the ship is docked, or null. */
  dockedAt(): { id: string; name: string; body: string; system: string } | null;
  /** The other stations and bases in this system, with a guessed travel time to each, s, and the distance, m. */
  peers(): { id: string; name: string; travel: number; distance?: number }[];
  /** Cargo has come aboard or gone ashore (the ship's drive and tanks follow it). */
  cargoChanged(): void;
  /** Berthed on a carrier: a line about passage and fares, if any. */
  passage(): string | null;
  /** News for any port (an observatory's report, say): lines shown above the trade hints. */
  notices?(): string[];
  /** Other ships bound for this port, lying here, or lately sailed (src/sim/traffic.ts): one line each, plain text. */
  traffic?(stationId: string): string[];
  /** The flown ship's hull: unladen tanks and dry mass, for fuel (src/sim/shipclass.ts); the Packet's if not given. */
  hull?(): HullTanks;
  /** What a yard may fit the flown ship with (her class); everything if not given. */
  fits?(): { gear: boolean; grapple: boolean };
  /** The flown ship's class, for her hardpoints (src/sim/arms.ts); none shown if not given. */
  armsClass?(): ClassId;
  /** Her crew, and berths for prize crews, for the arms line. */
  crew?(): { crew: number; prizeCrew?: number };
  /** The flown ship's lander water tanks (tonnes); none, or capacity 0, hides the line. */
  landerWater?(): { level: number; capacity: number } | null;
  /** A whaler's bulk water tanks (tonnes); none, or capacity 0, hides the line. */
  bulkWater?(): { level: number; capacity: number } | null;
  /** Pump all her bulk water into this station's Water & Volatiles (commit false: quote); the hook lowers her tanks. */
  pumpBulkWater?(commit: boolean): { ok: boolean; reason?: string; tonnes: number; credits: number };
  /** Buy up to `tonnes` more lander water here (commit false: quote); the hook keeps the level and her mass. */
  fillLanderWater?(tonnes: number, commit: boolean): WaterQuote;
  /** The flown ship is a winged craft (src/gigflight.ts): her caloric burned (g) in place of a rocket's tanks; null for a rocket. */
  winged?(): { caloricG: number } | null;
  /** False while the player is away from her ship (under the ice): the ship's services are hidden. */
  shipServices?(): boolean;
  /**
   * The prize court (stage P3): the prizes lying here, one row each (index,
   * plain-text line, whether her cargo can be sold, her court value), and the
   * court's actions on prize i: 'cargo' (sell her cargo on this market),
   * 'sell' (condemn and sell her), 'keep'. Each returns what it says.
   */
  court?(): { i: number; line: string; cargo: boolean; value: number }[];
  courtAct?(i: number, act: 'cargo' | 'sell' | 'keep'): string;
  /** The flown ship's hands (sim/fleet.ts crew): aboard, the sailing minimum, full complement, the fee per hand here. Null hides the line. */
  hands?(): { hands: number; min: number; full: number; fee: number; port: string | null } | null;
  /** Sign on n hands here (commit false: quote), or pay n off (no refund): what it says, and whether it went. */
  signOn?(n: number, commit: boolean): { ok: boolean; text: string };
  payOff?(n: number, commit: boolean): { ok: boolean; text: string };
}

type Side = 'buy' | 'sell';
type Msg = { ok: boolean; text: string };
const NS = ['1', '10', 'max'] as const;

const esc = (s: string) => s.replace(/[<&>]/g, (c) => (c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&amp;'));

export function createTradeUi(hooks: TradeHooks) {
  const { ship } = hooks;
  const el = document.createElement('div');
  el.id = 'trade';
  el.style.display = 'none';
  const btns = (side: Side, g: string) =>
    NS.map((n) => `<td><button id="trade-${side}-${g}-${n}" data-side="${side}" data-good="${g}" data-n="${n}" data-tip="btn.${side}.${n}">${n === 'max' ? (side === 'buy' ? 'max' : 'all') : n}</button></td>`).join('');
  el.innerHTML = `
    <div class="row"><span class="title" id="trade-title"></span><span id="trade-where"></span><button class="close" id="trade-close">×</button></div>
    <div id="trade-account"></div>
    <table id="trade-market">
      <thead><tr><th class="name" data-tip="col.goods">Goods</th><th data-tip="col.unit">t/unit</th><th data-tip="col.stock">Stock</th><th data-tip="col.buy">Buy</th><th data-tip="col.sell">Sell</th>
        <th data-tip="col.trend">Tr</th><th data-tip="col.pc">P/C</th><th data-tip="col.held">Held</th>
        <th colspan="3" class="grp" data-tip="col.buybtns">buy</th><th colspan="3" class="grp" data-tip="col.sellbtns">sell</th></tr></thead>
      <tbody>${GOODS.map((g) => `<tr data-good="${g.id}"><td class="name" data-tip="good:${g.id}"><button class="pb" id="trade-pb-${g.id}" data-pb="${g.id}" data-tip="pb:${g.id}">≡</button> ${esc(g.name)}</td>${['unit', 'stock', 'buy', 'sell', 'trend', 'role', 'held'].map((k) => `<td data-tip="${k}:${g.id}"></td>`).join('')}${btns('buy', g.id)}${btns('sell', g.id)}</tr>`).join('')}</tbody>
    </table>
    <div id="trade-board" style="display: none">
      <div class="row"><span id="trade-board-title" data-tip="pb.title"></span><span class="grow"></span><button class="close" id="trade-board-close">×</button></div>
      <table id="trade-board-table"><thead><tr>${BOARD_HEADINGS.map((h, i) => {
        const sort = ({ 0: 'name', 2: 'buy', 3: 'sell', 5: 'trip' } as Record<number, BoardSort>)[i];
        return `<th${i === 0 ? ' class="name"' : ''}${sort ? ` data-sort="${sort}"` : ''} data-tip="pb.col.${h.toLowerCase().replace('/', '')}">${h}</th>`;
      }).join('')}</tr></thead><tbody></tbody></table>
      <div id="trade-board-note" class="out"></div>
    </div>
    <div class="row"><label>Quantity</label><input id="trade-qty" type="number" min="1" step="1" value="1">
      <span id="trade-sel"></span><button id="trade-qbuy">Buy</button><button id="trade-qsell">Sell</button></div>
    <div id="trade-qquote" class="out"></div>
    <div id="trade-quote" class="out"></div>
    <div id="trade-shipserv">
    <div class="sub">SHIP SERVICES</div>
    <div class="row"><span id="trade-fuel" class="grow"></span><button id="trade-fuel10">+10%</button><button id="trade-fuelfill">Fill</button></div>
    <div class="row" id="trade-water-row" style="display: none"><span id="trade-water" class="grow"></span><button id="trade-water10">+10%</button><button id="trade-waterfill">Fill</button></div>
    <div class="row" id="trade-bulk-row" style="display: none"><span id="trade-bulk" class="grow"></span><button id="trade-waterpump">Pump across</button></div>
    <div class="row"><span id="trade-hull" class="grow"></span><button id="trade-rep10">+10%</button><button id="trade-repfull">Full</button></div>
    <div id="trade-parts" style="display: none">${SUBSYSTEMS.map((p) => `<div class="row"><span id="trade-part-${p}" class="grow"></span><button id="trade-reppart-${p}">Repair</button></div>`).join('')}
      <div class="row"><span class="grow"></span><button id="trade-repall">Repair all</button></div></div>
    <div class="row"><span id="trade-gear" class="grow"></span><button id="trade-gearfit">Fit</button><button id="trade-gearoff">Remove</button></div>
    <div class="row"><span id="trade-grapple" class="grow"></span><button id="trade-grapplefit">Fit</button><button id="trade-grappleoff">Remove</button></div>
    <div class="row" id="trade-crew-row" style="display: none"><span id="trade-crew" class="grow"></span><input id="trade-crewn" type="number" min="1" step="1" value="1" style="width: 4em"><button id="trade-signon">Sign on</button><button id="trade-payoff">Pay off</button><button id="trade-crewfull">To full</button></div>
    <div id="trade-arms"></div>
    <div id="trade-perf" class="out"></div>
    <div id="trade-carrier" class="out"></div>
    </div>
    <div id="trade-court-box" style="display: none"><div class="sub">PRIZE COURT</div><div id="trade-court"></div><div id="trade-court-out" class="out"></div></div>
    <div class="sub">HINTS</div>
    <div id="trade-hints" class="out"></div>
    <div class="sub">TRAFFIC</div>
    <div id="trade-traffic" class="out"></div>`;
  document.body.append(el);
  const courtBox = el.querySelector('#trade-court-box') as HTMLDivElement, courtList = el.querySelector('#trade-court') as HTMLDivElement;
  const courtOut = el.querySelector('#trade-court-out') as HTMLDivElement;

  // Popup tips (src/ui/tips.ts); their wording is in src/ui/tradetips.ts.
  for (const [id, key] of Object.entries(TRADE_TIP_IDS)) el.querySelector(`#${id}`)?.setAttribute('data-tip', key);
  for (const sub of el.querySelectorAll<HTMLElement>('.sub')) {
    const key = TRADE_TIP_HEADINGS[sub.textContent?.trim() ?? ''];
    if (key) sub.dataset.tip = key;
  }
  const tips = installTips();
  addTipSource(tradeTipSource(hooks));

  const $ = <T extends HTMLElement>(id: string) => el.querySelector<T>(`#${id}`)!;
  const title = $('trade-title'), where = $('trade-where'), account = $('trade-account');
  const table = $('trade-market'), quoteOut = $('trade-quote'), qquote = $('trade-qquote'), selOut = $('trade-sel');
  const qty = $<HTMLInputElement>('trade-qty');
  const gearOut = $('trade-gear'), gearFit = $<HTMLButtonElement>('trade-gearfit'), gearOff = $<HTMLButtonElement>('trade-gearoff');
  const grapOut = $('trade-grapple'), grapFit = $<HTMLButtonElement>('trade-grapplefit'), grapOff = $<HTMLButtonElement>('trade-grappleoff');
  const fuelOut = $('trade-fuel'), hullOut = $('trade-hull'), perfOut = $('trade-perf'), carrierOut = $('trade-carrier'), hintsOut = $('trade-hints');
  const trafficOut = $('trade-traffic');
  const waterRow = $('trade-water-row'), waterOut = $('trade-water');
  const bulkRow = $('trade-bulk-row'), bulkOut = $('trade-bulk');
  const armsOut = $('trade-arms');
  const crewRow = $('trade-crew-row'), crewOut = $('trade-crew'), crewN = $<HTMLInputElement>('trade-crewn');
  /** The class whose mount rows armsOut holds (rebuilt only when she changes, so a hovered button survives refreshes). */
  let armsFor: ClassId | null | undefined;
  const rows = new Map<string, HTMLTableRowElement>();
  for (const tr of table.querySelectorAll<HTMLTableRowElement>('tbody tr')) rows.set(tr.dataset.good!, tr);
  const board = $('trade-board'), boardTitle = $('trade-board-title'), boardBody = el.querySelector<HTMLElement>('#trade-board-table tbody')!, boardNote = $('trade-board-note');

  let open = false;
  let dockedId: string | null = null;
  let selected: GoodId = 'water';
  let hover: HTMLButtonElement | null = null;
  let last: Msg | null = null;
  let lastRefresh = -Infinity, lastHints = -Infinity;
  /** The good whose price board is open, and its order. */
  let boardGood: GoodId | null = null;
  let boardSort: BoardSort = 'buy';

  const show = (out: HTMLElement, m: Msg | null) => {
    out.textContent = m ? m.text : '';
    out.classList.toggle('bad', !!m && !m.ok);
  };
  const station = () => hooks.dockedAt();
  const held = (g: GoodId) => hooks.econ().account.hold.find((l) => l.good === g)?.units ?? 0;
  const goodName = (g: GoodId) => GOODS.find((x) => x.id === g)!.name;

  /** How many units a button means: 1, 10, or the most there can be. */
  function unitsFor(side: Side, g: GoodId, n: string): number {
    const at = station();
    if (!at || n !== 'max') return Number(n);
    return side === 'buy' ? maxBuy(hooks.econ(), at.id, g, hooks.now()).units : held(g);
  }

  function quote(side: Side, g: GoodId, units: number): Msg {
    const at = station();
    if (!at) return { ok: false, text: 'Not docked' };
    const econ = hooks.econ(), t = hooks.now();
    // Nothing to buy or sell at all: let the model say why, as it would for one unit.
    const n = Math.max(1, units);
    const r = side === 'buy' ? quoteBuy(econ, at.id, g, n, t) : quoteSell(econ, at.id, g, n, t);
    return tradeLine(side, r, goodName(g));
  }

  function trade(side: Side, g: GoodId, units: number): void {
    const at = station();
    if (!at) return;
    const econ = hooks.econ(), t = hooks.now();
    const n = Math.max(1, units);
    const r = side === 'buy' ? buy(econ, at.id, g, n, t) : sell(econ, at.id, g, n, t);
    if (r.ok) hooks.cargoChanged();
    last = tradeLine(side, r, goodName(g), true);
    lastHints = -Infinity;
    refresh();
  }

  const fuelTarget = (plus: boolean) => (plus ? Math.min(1, ship.propellant + 0.1) : 1);
  /**
   * A two-tank ship (the tender): station fuel fills both tanks, each priced
   * for its drive (sim/trade.ts dualFuelQuote); committed, the tanks are
   * filled. Null for a one-tank ship (shipFuel, as before).
   */
  const dualFuel = (stationId: string, plus: boolean, commit: boolean): DualFuelQuote | null => {
    const tk = ship.tanks, d = ship.dual;
    if (!tk || !d) return null;
    const q = dualFuelQuote(hooks.econ(), stationId, hooks.now(), {
      wet: { ...tk.wet, ve: d.drives.wet.ve }, torch: { ...tk.torch, ve: d.drives.torch.ve },
    }, plus ? 0.1 : undefined, commit);
    if (commit && q.ok) {
      ship.fillTank('wet', q.tanks.wet.toKg);
      ship.fillTank('torch', q.tanks.torch.toKg);
    }
    return q;
  };
  /** Lander water to buy, tonnes: a tenth of the tanks, or the rest of them. */
  const waterMore = (plus: boolean) => {
    const w = hooks.landerWater?.();
    return !w ? 0 : plus ? 0.1 * w.capacity : Math.max(0, w.capacity - w.level);
  };
  const waterQuote = (id: string, commit: boolean): Msg => {
    const plus = id === 'trade-water10';
    const q = hooks.fillLanderWater?.(waterMore(plus), commit);
    if (!q) return { ok: false, text: 'She has no lander water tanks' };
    return waterLine(q, commit ? (plus ? 'Bought lander water' : 'Filled lander water') : plus ? 'Lander water +10%' : 'Fill lander water');
  };
  /** Her bulk water pumped across to the market. */
  const pumpQuote = (commit: boolean): Msg => {
    const q = hooks.pumpBulkWater?.(commit);
    if (!q) return { ok: false, text: 'She has no bulk water tanks' };
    if (!q.ok) return { ok: false, text: q.reason ?? 'Not possible' };
    return { ok: true, text: `${commit ? 'Pumped across' : 'Pump across'} ${fmtTonnes(q.tonnes)} t of water: ${fmtCr(q.credits)}` };
  };
  const hullTarget = (plus: boolean) => (plus ? Math.min(1, ship.hull + 0.1) : 1);

  /** A fitting her class cannot take. */
  function refusal(id: string): string | null {
    const f = hooks.fits?.();
    if (f && !f.gear && id === 'trade-gearfit') return 'Mining gear goes on a Packet: this hull cannot take it';
    if (f && !f.grapple && id === 'trade-grapplefit') return 'This hull cannot take a rock grapple';
    return null;
  }

  function serviceQuote(id: string): Msg | null {
    const at = station();
    if (!at) return null;
    const econ = hooks.econ(), t = hooks.now();
    if (id === 'trade-waterpump') return pumpQuote(false);
    if (id === 'trade-water10' || id === 'trade-waterfill') return waterQuote(id, false);
    if (id === 'trade-signon' || id === 'trade-payoff' || id === 'trade-crewfull') return crewQuote(id, false);
    if (id === 'trade-fuel10' || id === 'trade-fuelfill') {
      const plus = id === 'trade-fuel10';
      const dq = dualFuel(at.id, plus, false);
      if (dq) return dualFuelLine(dq, plus ? 'Fuel +10% each tank' : 'Fill both tanks');
      return fuelLine(shipFuel(econ, at.id, t, ship, fuelTarget(plus), false, hooks.hull?.()), plus ? 'Fuel +10%' : 'Fill');
    }
    const no = refusal(id);
    if (no) return { ok: false, text: no };
    if (id === 'trade-gearfit' || id === 'trade-gearoff') {
      const q = id === 'trade-gearfit' ? fitGear(econ, at.id, false) : removeGear(econ, at.id, false);
      return q.ok ? { ok: true, text: id === 'trade-gearfit' ? `Fit ${MINING_GEAR.name}: costs ${fmtCr(q.credits)}, ${MINING_GEAR.mass} t` : `Take the gear off: the yard pays ${fmtCr(q.credits)}` } : { ok: false, text: q.reason ?? 'Not possible' };
    }
    if (id === 'trade-grapplefit' || id === 'trade-grappleoff') {
      const q = id === 'trade-grapplefit' ? fitGrapple(econ, at.id, false) : removeGrapple(econ, at.id, false);
      return q.ok ? { ok: true, text: id === 'trade-grapplefit' ? `Fit ${GRAPPLE.name}: costs ${fmtCr(q.credits)}, ${GRAPPLE.mass} t` : `Take the grapple off: the yard pays ${fmtCr(q.credits)}` } : { ok: false, text: q.reason ?? 'Not possible' };
    }
    if (id.startsWith('trade-arm')) return armQuote(id, false);
    if (id.startsWith('trade-reppart-')) {
      const part = id.slice('trade-reppart-'.length);
      if (!isSubId(part)) return null;
      const q = partRepairQuote(econ, at.id, t, ship.parts, part);
      return q.ok ? { ok: q.cost > 0, text: q.cost > 0 ? `Repair the ${partName(part)}: ${Math.round(q.from * 100)}% → 100%, ${fmtCr(q.cost)}` : `The ${partName(part)} is sound` } : { ok: false, text: q.reason ?? 'Not possible' };
    }
    if (id === 'trade-rep10' || id === 'trade-repfull' || id === 'trade-repall') {
      const plus = id === 'trade-rep10';
      return repairLine(repairQuote(econ, at.id, t, ship.hull, hullTarget(plus)), plus ? 'Repair +10%' : 'Repair in full');
    }
    return null;
  }

  function service(id: string): void {
    const at = station();
    if (!at) return;
    const econ = hooks.econ(), t = hooks.now();
    const partsBefore = { ...ship.parts }; // (her marks follow any repair: sim/hitmarks.ts)
    const no = refusal(id);
    if (no) last = { ok: false, text: no };
    else if (id === 'trade-waterpump') {
      last = pumpQuote(true);
    } else if (id === 'trade-water10' || id === 'trade-waterfill') {
      last = waterQuote(id, true);
    } else if (id === 'trade-signon' || id === 'trade-payoff' || id === 'trade-crewfull') {
      last = crewQuote(id, true);
    } else if (id.startsWith('trade-arm')) {
      last = armQuote(id, true);
    } else if (id === 'trade-gearfit' || id === 'trade-gearoff') {
      const fit = id === 'trade-gearfit';
      const q = fit ? fitGear(econ, at.id) : removeGear(econ, at.id);
      if (q.ok) hooks.cargoChanged(); // the gear's mass
      last = q.ok ? { ok: true, text: fit ? `Fitted ${MINING_GEAR.name} for ${fmtCr(q.credits)}; now ${fmtCr(q.balance)}` : `Gear taken off; the yard paid ${fmtCr(q.credits)}; now ${fmtCr(q.balance)}` } : { ok: false, text: q.reason ?? 'Not possible' };
    } else if (id === 'trade-grapplefit' || id === 'trade-grappleoff') {
      const fit = id === 'trade-grapplefit';
      const q = fit ? fitGrapple(econ, at.id) : removeGrapple(econ, at.id);
      if (q.ok) hooks.cargoChanged(); // the grapple's mass
      last = q.ok ? { ok: true, text: fit ? `Fitted ${GRAPPLE.name} for ${fmtCr(q.credits)}; now ${fmtCr(q.balance)}` : `Grapple taken off; the yard paid ${fmtCr(q.credits)}; now ${fmtCr(q.balance)}` } : { ok: false, text: q.reason ?? 'Not possible' };
    } else if (id === 'trade-fuel10' || id === 'trade-fuelfill') {
      const plus = id === 'trade-fuel10';
      const dq = dualFuel(at.id, plus, true);
      if (dq) last = dualFuelLine(dq, plus ? 'Bought fuel' : 'Filled');
      else {
        const q = shipFuel(econ, at.id, t, ship, fuelTarget(plus), true, hooks.hull?.());
        const m = fuelLine(q, plus ? 'Bought fuel' : 'Filled');
        if (q.ok && q.caloricTonnes > 0) ship.dvSpent = q.dvSpent;
        last = m;
      }
    } else if (id.startsWith('trade-reppart-')) {
      const part = id.slice('trade-reppart-'.length);
      if (isSubId(part)) {
        const q = buyPartRepair(econ, at.id, t, ship.parts, part);
        if (q.ok && ship.hull >= 1 - 1e-9) ship.legsLost = false; // made whole part by part: new legs too, as a full repair fits them
        last = q.ok ? { ok: q.cost > 0, text: q.cost > 0 ? `Repaired the ${partName(part)} for ${fmtCr(q.cost)}; now ${fmtCr(econ.account.credits)}` : `The ${partName(part)} is sound` } : { ok: false, text: q.reason ?? 'Not possible' };
      }
    } else {
      const plus = id === 'trade-rep10';
      const q = buyRepair(econ, at.id, t, ship.hull, hullTarget(plus));
      const m = repairLine(q, plus ? 'Repaired' : 'Repaired in full');
      if (q.ok && q.percent > 0) {
        ship.hull = q.hull;
        if (q.hull >= 1) ship.legsLost = false; // a full repair fits new legs where the air tore them off
      }
      if (q.ok && q.hull >= 1) ship.renewBuiltShield(); // and re-lines a built-in ablative shield (an air lander's), in the labour
      if (q.ok && q.hull >= 1) ship.casualties = 0; // and the yard makes her crew up again
      last = m;
    }
    ship.repairMarks(partsBefore);
    refresh();
  }

  /** Signing on or paying off the typed number of hands (To full: as many as her berths take). */
  function crewQuote(id: string, commit: boolean): Msg | null {
    const h = hooks.hands?.();
    if (!h) return null;
    const n = id === 'trade-crewfull' ? h.full - h.hands : Math.floor(Number(crewN.value));
    if (id === 'trade-crewfull' && n <= 0) return { ok: false, text: 'She has her full complement' };
    if (!(n >= 1)) return { ok: false, text: 'Type a whole number of hands' };
    const r = id === 'trade-payoff' ? hooks.payOff?.(n, commit) : hooks.signOn?.(n, commit);
    return r ?? null;
  }

  /** Fit (into the first free mount of a kind) or take off (the last of a kind): a quote, or done. */
  function armQuote(id: string, commit: boolean): Msg | null {
    const at = station(), cls = hooks.armsClass?.();
    if (!at || !cls) return null;
    const econ = hooks.econ();
    const fit = id.startsWith('trade-armfit-'), kind = id.slice(fit ? 'trade-armfit-'.length : 'trade-armoff-'.length) as MountKind;
    const item = armForMount(kind);
    if (fit) {
      const q = fitArm(econ, at.id, cls, item.id, undefined, commit);
      if (!q.ok) return { ok: false, text: q.reason ?? 'Not possible' };
      if (commit) hooks.cargoChanged(); // its mass
      return commit ? { ok: true, text: `Fitted a ${item.name.toLowerCase()} (${q.slot}) for ${fmtCr(q.credits)}; now ${fmtCr(q.balance)}` }
        : { ok: true, text: `Fit a ${item.name.toLowerCase()} in ${q.slot}: costs ${fmtCr(q.credits)}, ${item.mass} t, ${(item.power / 1e6).toFixed(item.power < 1e6 ? 2 : 1)} MW. ${item.figures}` };
    }
    const slot = lastOfKind(cls, armsOf(econ.account), kind);
    if (!slot) return { ok: false, text: `No ${item.name.toLowerCase()} fitted` };
    const q = removeArm(econ, at.id, slot, commit);
    if (!q.ok) return { ok: false, text: q.reason ?? 'Not possible' };
    if (commit) hooks.cargoChanged();
    return commit ? { ok: true, text: `${item.name} taken off (${slot}); the yard paid ${fmtCr(q.credits)}; now ${fmtCr(q.balance)}` }
      : { ok: true, text: `Take the ${item.name.toLowerCase()} off ${slot}: the yard pays ${fmtCr(q.credits)}` };
  }

  /** The arms lines: one per kind of mount her class has, with fit and remove buttons; a summary first. */
  function drawArms(at: { id: string }) {
    const cls = hooks.armsClass?.() ?? null;
    if (cls !== armsFor) {
      armsFor = cls;
      const kinds = cls ? mountKindsOf(cls) : [];
      armsOut.innerHTML = kinds.length ? `<div class="row"><span id="trade-arms-sum" class="grow"></span></div>` + kinds.map((k) =>
        `<div class="row"><span id="trade-arms-${k}" class="grow"></span><button id="trade-armfit-${k}">Fit</button><button id="trade-armoff-${k}">Remove</button></div>`).join('') : '';
    }
    if (!cls || !hardpointsOf(cls).length) return;
    const econ = hooks.econ(), fitted = armsOf(econ.account), st = armsState(cls, fitted), yard = armsSoldAt(econ, at.id);
    const crew = hooks.crew?.();
    const sum = armsOut.querySelector<HTMLElement>('#trade-arms-sum');
    if (sum) sum.innerHTML = `Arms: <b>${fmtTonnes(st.mass)} t</b> fitted${st.power ? `, ${(st.power / 1e6).toFixed(1)} MW with everything working` : ''}` +
      (crew ? `   crew ${crew.crew}${crew.prizeCrew ? `, prize crews ${crew.prizeCrew}` : ''}` : '') + (yard ? '' : '   (no yard here fits arms)') + '   No fighting yet.';
    for (const k of mountKindsOf(cls)) {
      const item = armForMount(k), slots = st.slots.filter((s) => s.kind === k), n = slots.filter((s) => s.item).length;
      const line = armsOut.querySelector<HTMLElement>(`#trade-arms-${k}`);
      if (line) line.innerHTML = `${esc(mountName(k)[0].toUpperCase() + mountName(k).slice(1))}s ${n}/${slots.length}: ${esc(item.name)}, ${item.mass} t, ${fmtCr(item.price)}`;
      const fit = armsOut.querySelector<HTMLElement>(`#trade-armfit-${k}`), off = armsOut.querySelector<HTMLElement>(`#trade-armoff-${k}`);
      if (fit) fit.style.display = yard && n < slots.length ? '' : 'none';
      if (off) off.style.display = yard && n > 0 ? '' : 'none';
    }
  }

  /** Her parts, a line each with its condition, effect and repair price, when any is damaged (src/sim/damage.ts). */
  function drawParts(at: { id: string }) {
    const box = $('trade-parts');
    const damaged = SUBSYSTEMS.some((p) => ship.parts[p] < 1 - 1e-9);
    box.style.display = damaged ? '' : 'none';
    if (!damaged) return;
    const econ = hooks.econ(), t = hooks.now();
    for (const l of partLines(ship.parts)) {
      const q = partRepairQuote(econ, at.id, t, ship.parts, l.id);
      const line = box.querySelector<HTMLElement>(`#trade-part-${l.id}`)!, btn = box.querySelector<HTMLElement>(`#trade-reppart-${l.id}`)!;
      const bad = l.condition < 0.5;
      line.innerHTML = `&nbsp;&nbsp;${esc(l.name)} <b${bad ? ' class="bad"' : ''}>${Math.round(l.condition * 100)}%</b>   ${esc(l.effect)}${l.condition < 1 && q.cost > 0 ? `   ${fmtCr(q.cost)}` : ''}`;
      btn.style.display = l.condition < 1 - 1e-9 && (q.ok || q.cost > 0) ? '' : 'none'; // (none on a carrier: its workshop only patches)
    }
  }
  const partName = (p: string) => (partLines(ship.parts).find((l) => l.id === p)?.name ?? p).toLowerCase();

  /** The quote for whatever the pointer is over, or the last result. */
  function showQuote() {
    if (hover && hover.isConnected) {
      const d = hover.dataset;
      if (d.side) return show(quoteOut, quote(d.side as Side, d.good as GoodId, unitsFor(d.side as Side, d.good as GoodId, d.n!)));
      const m = serviceQuote(hover.id);
      if (m) return show(quoteOut, m);
    }
    show(quoteOut, last);
  }

  function typedQuote() {
    const n = Math.floor(Number(qty.value));
    selOut.textContent = goodName(selected);
    if (!(n >= 1)) return show(qquote, { ok: false, text: 'Type a whole number of units' });
    const b = quote('buy', selected, n), s = quote('sell', selected, n);
    qquote.innerHTML = `<span class="${b.ok ? '' : 'bad'}">${esc(b.text)}</span><br><span class="${s.ok ? '' : 'bad'}">${esc(s.text)}</span>`;
  }

  function hints(at: { id: string }) {
    const econ = hooks.econ(), t = hooks.now();
    const peers = hooks.peers().filter((p) => p.id !== at.id && econ.sites.has(p.id));
    const lines = sellHintLines(bestSells(econ, peers.map((p) => p.id), t, 2), 2);
    const ideas: RouteIdea[] = peers.flatMap((p) => bestTrades(econ, at.id, p.id, t, t + p.travel, { limit: 1 }).map((idea) => ({ to: p.name, travel: p.travel, idea })));
    lines.push(...tradeIdeaLines(ideas, 2));
    if (!lines.length) lines.push(peers.length ? 'No profitable cargo from here to the other stations, with this purse and hold.' : 'No other station in this system to trade with.');
    lines.unshift(...(hooks.notices?.() ?? []));
    hintsOut.textContent = lines.join('\n');
  }

  /** Every market in this system, here first, for the price board. */
  function places(at: { id: string; name: string }): { here: BoardPlace; others: BoardPlace[] } {
    return { here: { id: at.id, name: at.name }, others: hooks.peers().filter((p) => p.id !== at.id) };
  }

  function drawBoard(at: { id: string; name: string }) {
    board.style.display = boardGood ? '' : 'none';
    if (!boardGood) return;
    const { here, others } = places(at);
    const b = priceBoard(hooks.econ(), boardGood, here, others, hooks.now(), boardSort);
    boardTitle.innerHTML = `<b>${esc(b.name.toUpperCase())}</b>: where to buy and sell it in this system`;
    boardBody.innerHTML = boardCells(b).map((r) => `<tr class="${r.here ? 'here' : ''}">${r.cells.map((c, i) => {
      const cls = [i === 0 ? 'name' : '', i === 1 ? (c === 'P' ? 'prod' : c === 'C' ? 'cons' : '') : '', i === 2 && r.cheapest ? 'cheap' : '', i === 3 && r.dearest ? 'dear' : ''].filter(Boolean).join(' ');
      return `<td${cls ? ` class="${cls}"` : ''}>${esc(c)}</td>`;
    }).join('')}</tr>`).join('');
    const notes = [];
    if (b.cheapest) notes.push(`Cheapest to buy: ${b.cheapest.name}.`);
    else if (b.ore) notes.push('Only refineries trade ore, and none sells it.');
    if (b.dearest) notes.push(`Dearest to sell: ${b.dearest.name}.`);
    if (b.untraded.length) notes.push(`Not traded at ${b.untraded.join(', ')}.`);
    notes.push('Click a heading to sort.');
    boardNote.textContent = notes.join(' ');
  }

  function refresh() {
    lastRefresh = performance.now();
    const at = station();
    if (!at) return;
    const econ = hooks.econ(), t = hooks.now();
    title.textContent = at.name.toUpperCase();
    where.textContent = `${at.body} · ${at.system}`;
    const sum = accountSummary(econ, t, at.id);
    account.innerHTML = `Credits <b>${fmtCr(sum.credits)}</b>   Hold <b>${fmtTonnes(sum.holdUsed)} / ${fmtTonnes(sum.holdCapacity)} t</b> (${fmtTonnes(sum.holdFree)} t free)` +
      (sum.lots.length ? `   cargo would fetch ${fmtCr(sum.cargoValue ?? 0)} here` : '');

    const prizes = hooks.court?.() ?? [];
    courtBox.style.display = prizes.length ? '' : 'none';
    const courtHtml = prizes.map((p) => `<div class="row"><span class="grow">${esc(p.line)}</span>${p.cargo ? `<button data-court="cargo" data-i="${p.i}">Sell cargo</button>` : ''}<button data-court="sell" data-i="${p.i}">Condemn and sell ${fmtCr(p.value)}</button><button data-court="keep" data-i="${p.i}">Keep her</button></div>`).join('');
    if (courtList.innerHTML !== courtHtml) courtList.innerHTML = courtHtml;
    const traffic = hooks.traffic?.(at.id) ?? [];
    trafficOut.innerHTML = traffic.length ? traffic.map(esc).join('<br>') : 'No other ships due.';

    const v = marketView(econ, at.id, t);
    table.style.display = v ? '' : 'none';
    if (v) {
      for (const r of marketRows(v)) {
        const tr = rows.get(r.good)!;
        const c = tr.cells;
        c[1].textContent = r.perUnit;
        c[2].textContent = r.stock;
        c[3].textContent = r.buy;
        c[4].textContent = r.sell;
        c[5].textContent = r.trend;
        c[5].className = r.trend === '▲' ? 'up' : r.trend === '▼' ? 'down' : '';
        c[6].textContent = r.role;
        c[6].className = r.role === 'P' ? 'prod' : r.role === 'C' ? 'cons' : '';
        c[7].textContent = r.held;
        tr.classList.toggle('off', !r.traded);
        tr.classList.toggle('sel', r.good === selected);
        const ore = !!GOODS.find((g) => g.id === r.good)?.ore; // refineries buy ore, sell none
        for (const b of tr.querySelectorAll<HTMLButtonElement>('button')) b.style.visibility = r.traded && !(ore && b.dataset.side === 'buy') ? '' : 'hidden';
      }
    }

    // Ship services.
    const tk = ship.tanks, dfill = tk ? dualFuel(at.id, false, false) : null;
    const fill = shipFuel(econ, at.id, t, ship, 1, false, hooks.hull?.());
    const wing = hooks.winged?.() ?? null;
    for (const id of ['trade-fuel10', 'trade-fuelfill']) $(id).style.display = wing ? 'none' : '';
    if (wing) {
      // A winged craft: no tanks; her air-breathers heat the air with a few grams of caloric a day (docs/wings.md 3.1).
      fuelOut.innerHTML = `Caloric core: <b>${wing.caloricG < 1 ? wing.caloricG.toFixed(3) : wing.caloricG.toFixed(1)} g</b> burned lately   (about 0.14 g an hour at full power: no charge)`;
    } else if (tk && dfill) {
      const t1 = (kg: number) => fmtTonnes(kg / 1000);
      const full = dfill.tanks.wet.toKg - dfill.tanks.wet.fromKg < 1 && dfill.tanks.torch.toKg - dfill.tanks.torch.fromKg < 1;
      fuelOut.innerHTML = `Hydrogen <b>${t1(tk.wet.kg)} / ${t1(tk.wet.fullKg)} t</b>   water <b>${t1(tk.torch.kg)} / ${t1(tk.torch.fullKg)} t</b>   ` +
        (full ? 'tanks full' : dfill.ok ? `fill both ${fmtCr(dfill.cost)}` : esc(dfill.reason ?? ''));
    } else fuelOut.innerHTML = `Fuel <b>${(ship.propellant * 100).toFixed(1)}%</b>   Δv left ${fmtSpeed(ship.dvLeft)}   ` +
      (fill.to - fill.from < 1e-6 ? 'tanks full' : fill.ok ? `fill ${fmtCr(fill.cost)}` : esc(fill.reason ?? ''));
    const lw = hooks.landerWater?.();
    waterRow.style.display = lw && lw.capacity > 0 ? '' : 'none';
    if (lw && lw.capacity > 0) {
      const wq = hooks.fillLanderWater?.(lw.capacity - lw.level, false);
      waterOut.innerHTML = `Lander water <b>${fmtTonnes(lw.level)} / ${fmtTonnes(lw.capacity)} t</b>   ` +
        (lw.capacity - lw.level < 1e-6 ? 'tanks full' : wq?.ok ? `fill ${fmtCr(wq.cost)}` : esc(wq?.reason ?? ''));
    }
    const bw = hooks.bulkWater?.();
    bulkRow.style.display = bw && bw.capacity > 0 ? '' : 'none';
    if (bw && bw.capacity > 0) {
      const pq = bw.level >= 1 ? hooks.pumpBulkWater?.(false) : null;
      bulkOut.innerHTML = `Water tanks <b>${fmtTonnes(bw.level)} / ${fmtTonnes(bw.capacity)} t</b>   ` +
        (bw.level < 1 ? 'empty' : pq?.ok ? `pump across for ${fmtCr(pq.credits)}` : esc(pq?.reason ?? ''));
    }
    const rep = repairQuote(econ, at.id, t, ship.hull, 1);
    hullOut.innerHTML = `Hull <b>${(ship.hull * 100).toFixed(1)}%</b>   ${fmtCr(rep.perPercent)} per %   ` + (rep.percent > 0 ? `full ${fmtCr(rep.cost)}` : 'sound');
    drawParts(at);
    const fitted = gearById(econ.account.gear), yard = gearSoldAt(econ, at.id);
    gearOut.innerHTML = fitted ? `Mining gear: <b>${esc(fitted.name)}</b> fitted (${fitted.mass} t)` :
      `Mining gear: none${yard ? `   ${esc(MINING_GEAR.name)}, ${MINING_GEAR.mass} t, ${fmtCr(MINING_GEAR.price)}` : '   (no yard here fits it)'}`;
    const fits = hooks.fits?.() ?? { gear: true, grapple: true };
    gearFit.style.display = !fitted && yard && fits.gear ? '' : 'none';
    gearOff.style.display = fitted && yard ? '' : 'none';
    const grap = grappleById(econ.account.grapple);
    grapOut.innerHTML = grap ? `Rock grapple: <b>${esc(grap.name)}</b> fitted (${grap.mass} t)` :
      `Rock grapple: none${yard ? `   ${esc(GRAPPLE.name)}, ${GRAPPLE.mass} t, ${fmtCr(GRAPPLE.price)}` : '   (no yard here fits it)'}`;
    grapFit.style.display = !grap && yard && fits.grapple ? '' : 'none';
    grapOff.style.display = grap && yard ? '' : 'none';
    const hd = hooks.hands?.() ?? null;
    crewRow.style.display = hd ? '' : 'none';
    if (hd) {
      const short = hd.hands < hd.min;
      crewOut.innerHTML = `Hands <b${short ? ' class="bad"' : ''}>${hd.hands}</b>   sails with ${hd.min}, full ${hd.full}   ` +
        (hd.port ? `${fmtCr(hd.fee)} a hand to sign on` : 'none to sign on here') + (short ? `   <span class="bad">short: sign on ${hd.min - hd.hands} to sail</span>` : '');
    }
    drawArms(at);
    const cargo = shipLoad(econ.account);
    if (wing) perfOut.textContent = `Laden with ${fmtTonnes(cargo)} t: she flies on her wings and fans in this world's air (no rocket drive)`;
    else perfOut.textContent = `Laden with ${fmtTonnes(cargo)} t${fitted || grap || Object.keys(armsOf(econ.account)).length ? ' (fittings included)' : ''}: drive ${(ship.accel / 9.80665).toFixed(3)} g, Δv ${fmtSpeed(ship.dvCapacity)} on full tanks` +
      (cargo > 0 ? ` (empty hold: ${fmtSpeed((hooks.hull?.().tank ?? PACKET_TANK).dvCapacity)})` : '');
    if (v?.kind === 'carrier') {
      const kept = v.lines.filter((l) => l.traded).map((l) => l.name).join(', ');
      const pass = hooks.passage();
      carrierOut.textContent = `A carrier's chandlery: only ${kept}; repairs at half again a yard's price.${pass ? `\n${pass}` : ''}`;
    } else carrierOut.textContent = '';

    drawBoard(at);

    if (performance.now() - lastHints > 3000) {
      lastHints = performance.now();
      hints(at);
    }
    showQuote();
    typedQuote();
  }

  const shipServ = $('trade-shipserv');
  function setOpen(on: boolean) {
    shipServ.style.display = hooks.shipServices?.() === false ? 'none' : '';
    open = on && !!station();
    el.style.display = open ? '' : 'none';
    if (!open) tips.hide();
    if (open) {
      last = null;
      boardGood = null;
      lastHints = -Infinity;
      refresh();
    }
  }

  // Pointer over a button: quote it. Click: do it.
  el.addEventListener('mouseover', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (b === hover) return;
    hover = b && (b.dataset.side || b.id.startsWith('trade-fuel') || b.id.startsWith('trade-water') || b.id.startsWith('trade-rep') || b.id.startsWith('trade-arm') || b.id === 'trade-signon' || b.id === 'trade-payoff' || b.id === 'trade-crewfull' || (b.id.startsWith('trade-gear') || b.id.startsWith('trade-grapple'))) ? b : null;
    showQuote();
  });
  el.addEventListener('mouseleave', () => {
    hover = null;
    showQuote();
  });
  el.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const b = target.closest<HTMLButtonElement>('button');
    if (!b) {
      // A price board heading sorts the board.
      const th = target.closest<HTMLElement>('#trade-board th[data-sort]');
      if (th) {
        boardSort = th.dataset.sort as BoardSort;
        return refresh();
      }
      // A row picks the good for the typed quantity.
      const tr = target.closest<HTMLTableRowElement>('#trade-market tbody tr');
      if (tr && !tr.classList.contains('off')) {
        selected = tr.dataset.good as GoodId;
        refresh();
      }
      return;
    }
    b.blur(); // hand the keyboard back to the game
    const d = b.dataset;
    if (d.court && hooks.courtAct) {
      courtOut.textContent = hooks.courtAct(Number(d.i), d.court as 'cargo' | 'sell' | 'keep');
      return refresh();
    }
    if (b.id === 'trade-close') return setOpen(false);
    if (b.id === 'trade-board-close') {
      boardGood = null;
      return refresh();
    }
    if (d.pb) {
      // The ≡ button: open this good's price board, or close it if it is already open.
      boardGood = boardGood === d.pb ? null : (d.pb as GoodId);
      return refresh();
    }
    if (d.side) {
      selected = d.good as GoodId;
      return trade(d.side as Side, d.good as GoodId, unitsFor(d.side as Side, d.good as GoodId, d.n!));
    }
    if (b.id === 'trade-qbuy' || b.id === 'trade-qsell') {
      const n = Math.floor(Number(qty.value));
      if (!(n >= 1)) return show(quoteOut, (last = { ok: false, text: 'Type a whole number of units' }));
      return trade(b.id === 'trade-qbuy' ? 'buy' : 'sell', selected, n);
    }
    if (b.id.startsWith('trade-fuel') || b.id.startsWith('trade-water') || b.id.startsWith('trade-rep') || b.id.startsWith('trade-arm') || b.id === 'trade-signon' || b.id === 'trade-payoff' || b.id === 'trade-crewfull' || (b.id.startsWith('trade-gear') || b.id.startsWith('trade-grapple'))) service(b.id);
  });
  qty.addEventListener('input', typedQuote);
  crewN.addEventListener('input', showQuote);
  crewN.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') crewN.blur();
  });
  qty.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') qty.blur();
  });

  return {
    get open() {
      return open;
    },
    /** Open or close; returns false if there is nothing to open (not docked). */
    toggle(): boolean {
      if (!station()) return false;
      setOpen(!open);
      return true;
    },
    /** Repair everything at the yard she is docked at (as the Full button): what it says. */
    repairAll(): string {
      if (!station()) return 'Not docked';
      service('trade-repfull');
      return last?.text ?? '';
    },
    /** Every frame: opens on docking, closes on undocking, keeps the figures fresh while open. */
    update() {
      const id = station()?.id ?? null;
      if (id !== dockedId) {
        dockedId = id;
        setOpen(!!id);
      }
      if (open && performance.now() - lastRefresh > 500) refresh();
    },
  };
}
