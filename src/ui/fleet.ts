// The fleet panel (key 6): every ship owned or hired, where each one is, her
// fuel, cargo and hull, with buttons to fly her, look at her, rename her, and
// launch a lander off a cradle; and, docked at a yard, ships to buy, a lander
// to hire, and ships there to sell or hand back. The figures come from
// src/sim/fleet.ts through main.ts; fleetHtml makes the HTML with no DOM, so
// it can be tested on its own.
//
// Element ids, for driving it from a script:
//   #fleet (the panel), #fleet-close, #fleet-note (the last result)
//   buttons carry data-act (fly, view, rename, launch, refuel, stow, abandon, buy, hire, sell, scrap, settle) and data-i or data-cls (buy and hire).
//   Hands, for a ship lying at a station or base with a market: data-act sign (one), signsail (enough to sail),
//   signfull (to her full complement), payoff (one; no refund).
//   Rovers (sim/rovers.ts): data-act rdrive, rdeploy, rstow, rleave, rview, rsell (data-i: the rover's index) and rbuy (data-cls).
import { fmtCr } from './tradeview';

export interface FleetRow {
  i: number;
  name: string;
  cls: string;
  where: string;
  /** Tanks, fraction by mass. */
  fuel: number;
  cargo: number;
  hold: number;
  hull: number;
  active: boolean;
  /** The host's id, when riding a cradle. */
  carried: string | null;
  hired: boolean;
  /** A lander on a cradle: offer "launch" (refused with a reason if her host is docked or landed). */
  launch?: boolean;
  /** A lander on a cradle whose host has water in her hold: offer "refuel" from it. */
  refuel?: boolean;
  /** A lander on a docked host's cradle: offer "stow" at a free port there. */
  stow?: boolean;
  /** A wreck: offer "abandon" (unless she is flown, or her hire is owed). */
  wreck?: boolean;
  /** A wrecked hired ship's damage charge, still owed (settle it at a yard). */
  owed?: number | null;
  /** Stage P3: a prize (not yet condemned or kept): her hands aboard and the fewest she sails with. */
  prize?: boolean;
  hands?: number;
  needs?: number;
  /** Her full complement (crew and prize-crew berths). */
  full?: number;
  /** The station or base with a market where she lies (hands can be signed on there), and the fee per hand. */
  port?: string | null;
  fee?: number;
  /** A prize in tow of the flown ship: offer "hand over" (at a station) and "let go". */
  towed?: boolean;
  /** A prize that could sail for a station (offer "sail" with a station chosen in the hook). */
  sail?: boolean;
}

export interface YardView {
  station: string;
  /** Each class for sale: her crew as a number (and berths for prize crews) shown with her name. */
  buy: { cls: string; name: string; price: number; blurb: string; ok: boolean; reason?: string; crew?: number; prizeCrew?: number }[];
  /** Landers for hire here, one row each (data-cls on the button). */
  hire: { cls: string; name: string; rate: number; ok: boolean; reason?: string }[];
  sell: { i: number; name: string; credits: number; ok: boolean; reason?: string; hired: boolean }[];
  /** Wrecks the yard will fetch and scrap: her scrap value, its fee for fetching her, and the difference (credits, negative: you pay). */
  scrap?: { i: number; name: string; value: number; fee: number; credits: number; ok: boolean; reason?: string }[];
  /** Wrecked hired ships whose hire can be settled here. */
  settle?: { i: number; name: string; charge: number; ok: boolean; reason?: string }[];
}

/** A rover's line (sim/rovers.ts): where she is, her power and condition, and what can be done with her now. */
export interface RoverRow {
  i: number;
  name: string;
  cls: string;
  where: string;
  /** Power store, share of full. */
  power: number;
  hull: number;
  driven: boolean;
  acts: { act: string; label: string; tip: string }[];
}

/** Rovers for sale where the flown ship is (a yard, or a base's), and why not, each. */
export interface RoverShop {
  where: string;
  items: { cls: string; name: string; price: number; blurb: string; ok: boolean; reason?: string }[];
}

export interface FleetHooks {
  rows(): FleetRow[];
  /** Docked at a yard: what it offers; else null. */
  yard(): YardView | null;
  /** Rovers owned, and rovers for sale here. */
  rovers?(): RoverRow[];
  roverShop?(): RoverShop | null;
  act(act: string, i: number, cls: string): string;
}

const esc = (s: string) => s.replace(/[<&>"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
const t = (n: number) => (n >= 10 ? n.toFixed(0) : n.toFixed(1));

/** The panel's HTML (no DOM). */
export function fleetHtml(rows: FleetRow[], yard: YardView | null, rovers: RoverRow[] = [], shop: RoverShop | null = null): string {
  const out: string[] = [];
  out.push('<table><thead><tr><th class="name">Ship</th><th>Class</th><th class="name">Where</th><th>Fuel</th><th>Cargo</th><th>Hull</th><th></th></tr></thead><tbody>');
  for (const r of rows) {
    const btn = (act: string, label: string, tip: string) => `<button data-act="${act}" data-i="${r.i}" title="${esc(tip)}">${label}</button>`;
    const acts = [
      r.active ? '<b>flown</b>' : r.carried || r.wreck ? '' : btn('fly', 'fly', 'Fly her: she gets the camera and the helm'),
      btn('view', 'view', 'Put the camera on her'),
      btn('rename', 'rename', 'Give her a new name'),
      r.launch ? btn('launch', 'launch', 'Cast her off the cradle and fly her (her host must be in open space, not docked or landed)') : '',
      r.refuel ? btn('refuel', 'refuel', 'Fill her tanks from the water (Water & Volatiles) in her host\'s hold') : '',
      r.stow ? btn('stow', 'stow', 'Berth her at a free port of this station, off the cradle') : '',
      r.wreck && !r.active && !r.owed ? btn('abandon', 'abandon', 'Leave the wreck where she lies: off your list, for nothing') : '',
      r.prize && !r.active ? btn('crew+', '+hand', 'Send a hand from the flown ship to her prize crew') + btn('crew-', '-hand', 'Bring a hand of her prize crew back to the flown ship') : '',
      r.towed ? btn('handover', 'hand over', 'At a station (within 5 km, 5 m/s, or docked): berth her there') + btn('letgo', 'let go', 'Let go of her: she drifts on her own orbit') : '',
      r.port && !r.wreck && r.full !== undefined && r.hands !== undefined ? [
        r.hands < r.full ? btn('sign', '+hand', `Sign on a hand at ${r.port}: ${fmtCr(r.fee ?? 0)}`) : '',
        r.needs !== undefined && r.hands < r.needs ? btn('signsail', 'crew to sail', `Sign on ${r.needs - r.hands} hands at ${r.port}, enough to sail: ${fmtCr((r.fee ?? 0) * (r.needs - r.hands))}`) : '',
        r.hands < r.full ? btn('signfull', 'crew to full', `Sign on ${r.full - r.hands} hands at ${r.port}, her full complement: ${fmtCr((r.fee ?? 0) * (r.full - r.hands))}`) : '',
        r.hands > 0 ? btn('payoff', 'pay off', 'Pay off a hand (no refund of the fee)') : '',
      ].filter(Boolean).join(' ') : '',
      r.sail ? btn('sail', 'sail', 'Her prize crew sails her to the nearest station with a market (a fast leg on her own tanks)') : '',
    ].filter(Boolean).join(' ');
    const short = r.hands !== undefined && r.needs !== undefined && r.hands < r.needs && !r.wreck;
    const crew = r.hands !== undefined ? `<br><span class="${short ? 'bad' : 'dim'}">${r.prize ? 'PRIZE: ' : ''}${r.hands}${r.full ? `/${r.full}` : ''} hands${r.needs ? ` (sails with ${r.needs})` : ''}${short ? ': short' : ''}${r.port && r.fee ? `; ${fmtCr(r.fee)} a hand here` : ''}</span>` : '';
    out.push(`<tr${r.active ? ' class="on"' : ''}><td class="name">${esc(r.name)}${r.hired ? ' (hired)' : ''}${crew}</td><td>${esc(r.cls)}</td><td class="name">${esc(r.where)}</td>` +
      `<td>${(r.fuel * 100).toFixed(0)}%</td><td>${t(r.cargo)}/${t(r.hold)} t</td><td>${(r.hull * 100).toFixed(0)}%</td><td>${acts}</td></tr>`);
  }
  out.push('</tbody></table>');
  if (rovers.length) {
    out.push('<div class="sub">ROVERS</div><table><tbody>');
    for (const r of rovers) {
      const acts = r.acts.map((a) => `<button data-act="${a.act}" data-i="${r.i}" title="${esc(a.tip)}">${a.label}</button>`).join(' ');
      out.push(`<tr${r.driven ? ' class="on"' : ''}><td class="name">${esc(r.name)}${r.driven ? ' (driven)' : ''}</td><td>${esc(r.cls)}</td><td class="name">${esc(r.where)}</td>` +
        `<td>power ${(r.power * 100).toFixed(0)}%</td><td>${(r.hull * 100).toFixed(0)}%</td><td>${acts}</td></tr>`);
    }
    out.push('</tbody></table>');
  }
  if (shop) {
    out.push(`<div class="sub">ROVERS FOR SALE  ${esc(shop.where)}</div><table><tbody>`);
    for (const b of shop.items) {
      out.push(`<tr><td class="name" title="${esc(b.blurb)}">${esc(b.name)}</td><td>${fmtCr(b.price)}</td><td><button data-act="rbuy" data-cls="${b.cls}"${b.ok ? '' : ` disabled title="${esc(b.reason ?? '')}"`}>buy</button></td><td class="name dim">${b.ok ? 'into the flown ship\'s hold' : esc(b.reason ?? '')}</td></tr>`);
    }
    out.push('</tbody></table>');
  }
  if (yard) {
    out.push(`<div class="sub">SHIPYARD  ${esc(yard.station)}</div><table><tbody>`);
    for (const b of yard.buy) {
      const crew = b.crew ? ` <span class="dim">crew ${b.crew}${b.prizeCrew ? ` + ${b.prizeCrew} prize` : ''}</span>` : '';
      out.push(`<tr><td class="name" title="${esc(b.blurb)}">${esc(b.name)}${crew}</td><td>${fmtCr(b.price)}</td><td><button data-act="buy" data-cls="${b.cls}"${b.ok ? '' : ` disabled title="${esc(b.reason ?? '')}"`}>buy</button></td><td class="name dim">${b.ok ? '' : esc(b.reason ?? '')}</td></tr>`);
    }
    for (const h of yard.hire) {
      out.push(`<tr><td class="name">${esc(h.name)} for hire</td><td>${fmtCr(h.rate)} a day</td><td><button data-act="hire" data-cls="${h.cls}"${h.ok ? '' : ' disabled'}>hire</button></td><td class="name dim">${h.ok ? 'settled when you hand her back at any yard' : esc(h.reason ?? '')}</td></tr>`);
    }
    for (const s of yard.sell) {
      out.push(`<tr><td class="name">${esc(s.name)}</td><td>${s.hired ? `owes ${fmtCr(-s.credits)}` : fmtCr(s.credits)}</td><td><button data-act="sell" data-i="${s.i}"${s.ok ? '' : ' disabled'}>${s.hired ? 'hand back' : 'sell'}</button></td><td class="name dim">${s.ok ? '' : esc(s.reason ?? '')}</td></tr>`);
    }
    for (const w of yard.scrap ?? []) {
      const net = w.credits >= 0 ? `you get ${fmtCr(w.credits)}` : `you pay ${fmtCr(-w.credits)}`;
      out.push(`<tr><td class="name">${esc(w.name)} (wreck)</td><td>${net}</td><td><button data-act="scrap" data-i="${w.i}"${w.ok ? '' : ' disabled'}>scrap</button></td>` +
        `<td class="name dim">${w.ok ? `scrap ${fmtCr(w.value)} less the yard's salvage fee ${fmtCr(w.fee)}` : esc(w.reason ?? '')}</td></tr>`);
    }
    for (const w of yard.settle ?? []) {
      out.push(`<tr><td class="name">${esc(w.name)} (wrecked, hired)</td><td>owes ${fmtCr(w.charge)}</td><td><button data-act="settle" data-i="${w.i}"${w.ok ? '' : ' disabled'}>settle</button></td><td class="name dim">${w.ok ? 'the damage charge settles her hire' : esc(w.reason ?? '')}</td></tr>`);
    }
    out.push('</tbody></table>');
  }
  return out.join('');
}

export function createFleetPanel(hooks: FleetHooks) {
  const el = document.createElement('div');
  el.id = 'fleet';
  el.style.display = 'none';
  el.innerHTML = '<div class="row"><span class="title">FLEET</span><span class="grow"></span><span class="dim">6: close</span><button class="close" id="fleet-close">×</button></div><div id="fleet-body"></div><div id="fleet-note"></div>';
  document.body.append(el);
  const body = el.querySelector('#fleet-body') as HTMLDivElement;
  const note = el.querySelector('#fleet-note') as HTMLDivElement;
  let shown = '', down = false, last = 0;
  el.addEventListener('pointerdown', () => (down = true));
  addEventListener('pointerup', () => (down = false));
  el.querySelector('#fleet-close')!.addEventListener('click', () => setOpen(false));
  body.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!b || b.disabled) return;
    note.textContent = hooks.act(b.dataset.act ?? '', Number(b.dataset.i ?? -1), b.dataset.cls ?? '');
    refresh(true);
  });
  function refresh(force = false) {
    const html = fleetHtml(hooks.rows(), hooks.yard(), hooks.rovers?.() ?? [], hooks.roverShop?.() ?? null);
    if (html !== shown && (force || !down)) {
      shown = html;
      body.innerHTML = html;
    }
  }
  function setOpen(on: boolean) {
    el.style.display = on ? '' : 'none';
    if (on) refresh(true);
  }
  return {
    get open() {
      return el.style.display !== 'none';
    },
    toggle() {
      setOpen(!this.open);
    },
    setOpen,
    say(text: string) {
      note.textContent = text;
    },
    /** Each frame: redraw a few times a second while open. */
    update() {
      const now = performance.now();
      if (!this.open || now - last < 250) return;
      last = now;
      refresh();
    },
  };
}
