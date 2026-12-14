// The weapons panel (key 9; docs/privateer.md stage P2): the target (cycled
// through the hulk and the ships near you), range and closing speed, the part
// to aim at, each fitted weapon (ready, odds, time, ammunition), Fire, Hold,
// Cease fire and Auto, the heat bar, and the target's damage as your sensors
// make it out. combatHtml makes it with no DOM, so it can be tested.
//
// Element ids, for driving it from a script:
//   #combat (the panel), #combat-close, #combat-prev, #combat-next,
//   #combat-aim (select), #combat-fire, #combat-hold, #combat-cease,
//   #combat-auto (checkbox), #combat-drone, #combat-body.
// Boarding (stage P3): #combat-hail, #combat-clamp, #combat-board,
//   #combat-release, and the BOARDING lines in #combat-body.
import { SUB_NAMES, SUBSYSTEMS, type SubId } from '../sim/damage';
import type { WeaponLine } from '../sim/combat';
import { fmtDist, fmtDuration } from './format';

export interface CombatTargetLine { id: string; name: string; range: number; closing: number; what: string }

export interface CombatView {
  armed: boolean;
  targets: CombatTargetLine[];
  target: string | null;
  range: number;
  closing: number;
  aim: SubId;
  weapons: WeaponLine[];
  heat: { fill: number; limit: number; radiators: number; folded: boolean };
  /** Her parts as your sensors make them out (each rounded to what they can tell), or null with no target. */
  seen: { id: SubId; est: number; step: number }[] | null;
  firing: boolean;
  auto: boolean;
  engaged: boolean;
  log: string[];
  note: string;
  /** Stage P3: boarding, or null with no ship targeted (a hulk cannot be boarded). */
  board?: BoardView | null;
}

/** The boarding lines: her state, the surrender odds with their reasons, the clamp, the fight. */
export interface BoardView {
  /** 'running', 'struck', 'disabled', 'scuttled', or 'on her timetable'. */
  state: string;
  /** Odds she strikes if hailed now, and why; when the next hail can go (s from now, 0 now). */
  odds: number;
  reasons: string[];
  hailIn: number;
  hails: number;
  /** The clamp: fitted, the spot ('her port', 'her hull'), the approach or contact in words, latched. */
  clampFitted: boolean;
  spot: string;
  clamp: string;
  latched: boolean;
  /** Before going in: the odds and your expected losses; boarders and defenders. */
  forecast: { taken: number; repelled: number; scuttled: number; lost: number; boarders: number; defenders: number } | null;
  /** The fight going on: your boarders and her defenders standing, seconds left at most, its last line. */
  fight: { att: number; def: number; left: number; line: string } | null;
  /** One of your own ships adrift (a prize let go of, a wrecked port or drive): her name; no hail, no boarding. */
  own?: string;
}

export interface CombatHooks {
  view(): CombatView;
  cycle(dir: 1 | -1): void;
  select(id: string): void;
  aim(part: SubId): void;
  fire(): void;
  hold(): void;
  cease(): void;
  auto(on: boolean): void;
  drone(): string;
  /** Fly to the target (the autopilot meets her): what it says. */
  goTo(id: string): string;
  /** Stage P3: hail her (strike!), clamp on (the autopilot), board, let go. Each returns what happened. */
  hail?(): string;
  clamp?(): string;
  board?(): string;
  release?(): string;
}

const esc = (s: string) => s.replace(/[<&>"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const speed = (v: number) => (Math.abs(v) < 1000 ? `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(1)} m/s` : `${v >= 0 ? '+' : '-'}${(Math.abs(v) / 1e3).toFixed(2)} km/s`);

/** What your sensors make of her parts: each rounded to a step that grows with range and your sensors' damage. */
export function estimateParts(parts: Record<SubId, number>, range: number, sensors: number): { id: SubId; est: number; step: number }[] {
  const step = Math.min(0.5, 0.05 + 0.1 * (range / 1e6) + 0.3 * (1 - Math.max(0, Math.min(1, sensors))));
  return SUBSYSTEMS.map((id) => ({ id, est: Math.max(0, Math.min(1, Math.round(parts[id] / step) * step)), step }));
}

/** The odds as shown. */
export function fmtOdds(p: number): string {
  if (p >= 0.995) return 'sure';
  if (p >= 0.01) return pct(p);
  if (p <= 0) return 'none';
  return `1 in ${Math.round(1 / p).toLocaleString('en-GB')}`;
}

/** The panel's body, from the view. */
export function combatHtml(v: CombatView): string {
  if (!v.armed) return '<div class="dim">No weapons fitted. A yard that fits arms (High Dock, Mars Roads, ...) fits lasers, a coilgun, drones and point defence to a privateer, a lugger, or a Packet (one turret).</div>';
  const out: string[] = [];
  const tl = v.targets.find((x) => x.id === v.target);
  out.push(`<div class="row"><span class="sub">TARGET</span><span class="name">${tl ? esc(tl.name) : 'none in range'}</span>${tl ? `<span class="dim">${esc(tl.what)}</span><span class="grow"></span><span>range <b>${fmtDist(v.range)}</b></span><span>closing <b>${speed(v.closing)}</b></span><a data-go="${esc(tl.id)}" title="Fly to her: the autopilot matches her course and holds a few hundred metres off">go to her</a>` : ''}</div>`);
  if (v.targets.length > 1) out.push(`<div class="dim">${v.targets.length} targets within reach: ${v.targets.slice(0, 8).map((x) => `<a data-tgt="${esc(x.id)}"${x.id === v.target ? ' class="on"' : ''}>${esc(x.name)} ${fmtDist(x.range)}</a>`).join(' · ')}</div>`);
  out.push('<table><thead><tr><th class="name">weapon</th><th>state</th><th>odds</th><th>time</th><th>ammo</th></tr></thead><tbody>');
  for (const w of v.weapons) {
    const state = w.firing && w.ready ? '<b>FIRING</b>' : w.ready ? 'ready' : esc(w.why || 'not ready');
    const time = w.kind === 'laser' ? (Number.isFinite(w.time) ? `cuts it in ${fmtDuration(w.time)}` : '-') : w.kind === 'coilgun' ? (w.time > 0 ? `next in ${w.time.toFixed(0)} s` : '') : w.kind === 'pd' ? `kills a drone in ${w.time.toFixed(1)} s` : '';
    out.push(`<tr><td class="name">${esc(w.name)}</td><td>${state}</td><td>${w.kind === 'pd' ? '-' : fmtOdds(w.odds)}</td><td>${time}</td><td>${w.ammo === null ? '-' : w.ammo}</td></tr>`);
  }
  out.push('</tbody></table>');
  const h = v.heat;
  const bar = Math.max(0, Math.min(1, h.fill));
  out.push(`<div class="row"><span class="sub">HEAT</span><span class="heatbar"><span style="width:${(bar * 100).toFixed(1)}%;background:${bar >= h.limit ? '#ff6a4a' : bar > 0.7 ? '#ffb04a' : '#7fd1a8'}"></span><span class="limit" style="left:${(h.limit * 100).toFixed(0)}%"></span></span><span>${pct(bar)}</span><span class="dim">radiators ${h.folded ? 'folded' : pct(h.radiators)}; weapons stop at ${pct(h.limit)}</span></div>`);
  if (v.seen) {
    out.push(`<div class="row"><span class="sub">HER DAMAGE</span><span class="dim">as your sensors make it out (to about ${pct(v.seen[0]?.step ?? 0)})</span></div><div class="parts">`);
    out.push(v.seen.map((p) => `<span class="${p.est < 0.25 ? 'bad' : p.est < 0.75 ? 'hurt' : ''}${p.id === v.aim ? ' aimed' : ''}">${esc(SUB_NAMES[p.id])} ${pct(p.est)}</span>`).join(''));
    out.push('</div>');
  }
  if (v.board) out.push(boardHtml(v.board));
  if (v.log.length) out.push(`<div class="log">${v.log.slice(-5).map(esc).join('\n')}</div>`);
  return out.join('');
}

/** The boarding lines (stage P3). */
export function boardHtml(b: BoardView): string {
  const out: string[] = [];
  if (b.own) {
    out.push(`<div class="row"><span class="sub">YOUR SHIP</span><span><b>${esc(b.own)}</b> ${esc(b.state)}</span><span class="dim">no boarding: she is yours; Clamp on takes her in tow</span></div>`);
    out.push(`<div class="row"><span class="sub">CLAMP</span>${b.clampFitted ? `<span>${b.latched ? '<b>LATCHED</b>' : 'on'} ${esc(b.spot)}</span><span class="dim">${esc(b.clamp)}</span>` : '<span class="dim">no boarding clamp fitted (a yard that fits arms fits one)</span>'}</div>`);
    return out.join('');
  }
  const hail = b.state === 'struck' || b.state === 'scuttled' ? '' : b.hailIn > 0 ? `next hail in ${Math.ceil(b.hailIn)} s` : 'Hail: she strikes or runs';
  out.push(`<div class="row"><span class="sub">BOARDING</span><span>she is <b>${esc(b.state)}</b></span>${b.state === 'struck' || b.state === 'scuttled' ? '' : `<span>strikes if hailed: <b>${fmtOdds(b.odds)}</b></span>`}<span class="dim">${esc(hail)}${b.hails ? ` (${b.hails} hail${b.hails > 1 ? 's' : ''} so far)` : ''}</span></div>`);
  if (b.reasons.length && b.state !== 'struck') out.push(`<div class="dim">${b.reasons.map(esc).join('; ')}</div>`);
  out.push(`<div class="row"><span class="sub">CLAMP</span>${b.clampFitted ? `<span>${b.latched ? '<b>LATCHED</b>' : 'on'} ${esc(b.spot)}</span><span class="dim">${esc(b.clamp)}</span>` : '<span class="dim">no boarding clamp fitted (a yard that fits arms fits one)</span>'}</div>`);
  if (b.fight) out.push(`<div class="row"><span class="sub">FIGHT</span><span>your boarders <b>${b.fight.att}</b></span><span>her crew <b>${b.fight.def}</b></span><span class="dim">decided within ${fmtDuration(Math.max(0, b.fight.left))}: ${esc(b.fight.line)}</span></div>`);
  else if (b.forecast) {
    const f = b.forecast;
    out.push(`<div class="row"><span class="sub">IF YOU BOARD</span><span>${f.boarders} boarders against ${f.defenders}</span><span>taken <b>${fmtOdds(f.taken)}</b></span><span>repelled ${fmtOdds(f.repelled)}</span><span>scuttled ${fmtOdds(f.scuttled)}</span><span class="dim">your losses about ${f.lost.toFixed(1)}</span></div>`);
  }
  return out.join('');
}

export function createCombatPanel(hooks: CombatHooks) {
  const el = document.createElement('div');
  el.id = 'combat';
  el.style.display = 'none';
  const opts = SUBSYSTEMS.map((s) => `<option value="${s}">${SUB_NAMES[s]}</option>`).join('');
  el.innerHTML =
    '<div class="row"><span class="title">WEAPONS</span><span class="dim">&nbsp;the guns aim themselves at the part you choose</span><span class="grow"></span><span class="dim">9: close</span><button class="close" id="combat-close">×</button></div>' +
    '<div class="row"><button id="combat-prev">◀</button><button id="combat-next">▶ target</button><span>aim at</span><select id="combat-aim">' + opts + '</select><span class="grow"></span>' +
    '<button id="combat-fire">Fire</button><button id="combat-hold">Hold</button><button id="combat-cease">Cease fire</button><label><input type="checkbox" id="combat-auto"> Auto</label><button id="combat-drone">Drone</button></div>' +
    '<div class="row"><span class="dim">boarding</span><button id="combat-hail">Hail</button><button id="combat-clamp">Clamp on</button><button id="combat-board">Board</button><button id="combat-release">Release</button></div>' +
    '<div id="combat-body"></div><div id="combat-note"></div>';
  document.body.append(el);
  const $ = <T extends HTMLElement>(id: string) => el.querySelector(`#${id}`) as T;
  const body = $<HTMLDivElement>('combat-body'), note = $<HTMLDivElement>('combat-note');
  const aimSel = $<HTMLSelectElement>('combat-aim'), autoBox = $<HTMLInputElement>('combat-auto');
  let shown = '', last = 0;
  el.addEventListener('keydown', (e) => { if ((e.target as HTMLElement).tagName === 'SELECT') e.stopPropagation(); });
  $('combat-close').addEventListener('click', () => setOpen(false));
  const btn = (id: string, f: () => void) => $(id).addEventListener('click', (e) => { (e.currentTarget as HTMLElement).blur(); f(); refresh(true); });
  btn('combat-prev', () => hooks.cycle(-1));
  btn('combat-next', () => hooks.cycle(1));
  btn('combat-fire', () => hooks.fire());
  btn('combat-hold', () => hooks.hold());
  btn('combat-cease', () => { hooks.cease(); autoBox.checked = false; });
  btn('combat-drone', () => { note.textContent = hooks.drone(); });
  btn('combat-hail', () => { note.textContent = hooks.hail?.() ?? ''; });
  btn('combat-clamp', () => { note.textContent = hooks.clamp?.() ?? ''; });
  btn('combat-board', () => { note.textContent = hooks.board?.() ?? ''; });
  btn('combat-release', () => { note.textContent = hooks.release?.() ?? ''; });
  aimSel.addEventListener('change', () => { aimSel.blur(); hooks.aim(aimSel.value as SubId); refresh(true); });
  autoBox.addEventListener('change', () => { autoBox.blur(); hooks.auto(autoBox.checked); refresh(true); });
  body.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a[data-tgt]') as HTMLElement | null;
    if (a) { hooks.select(a.dataset.tgt!); refresh(true); }
    const g = (e.target as HTMLElement).closest('a[data-go]') as HTMLElement | null;
    if (g) { note.textContent = hooks.goTo(g.dataset.go!); refresh(true); }
  });

  function refresh(force = false) {
    const v = hooks.view();
    if (aimSel.value !== v.aim) aimSel.value = v.aim;
    if (autoBox.checked !== v.auto) autoBox.checked = v.auto;
    const html = combatHtml(v);
    if (html !== shown || force) { shown = html; body.innerHTML = html; }
    if (v.note && note.textContent !== v.note) note.textContent = v.note;
  }
  function setOpen(on: boolean) {
    el.style.display = on ? '' : 'none';
    if (on) refresh(true);
  }
  return {
    get open() { return el.style.display !== 'none'; },
    setOpen,
    toggle() { setOpen(!this.open); },
    /** Each frame: a few times a second while open. */
    update() {
      if (!this.open) return;
      const now = performance.now();
      if (now - last < 200) return;
      last = now;
      refresh();
    },
  };
}
