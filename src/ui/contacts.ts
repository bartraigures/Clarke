// The contacts panel (key 7; docs/npcs.md stage N3, no hailing yet): other
// ships in Sol as the flown ship sees them, nearest first, from
// src/sim/contacts.ts (positions where each ship was when her light left
// her). Filters: all, near me (a range), burning, by port. Clicking a row
// puts the camera on her (c brings it back). Below the list, the arrivals
// and departures board of any port, picked from a list. A switch labels
// every ship under way within a chosen range of the flown ship.
// contactsHtml makes the table with no DOM, so it can be tested.
//
// Element ids, for driving it from a script:
//   #contacts (the panel), #contacts-close, #contacts-filter, #contacts-range,
//   #contacts-port, #contacts-labels (checkbox), #contacts-label-range,
//   #contacts-body (the table; rows carry data-id), #contacts-board.
import type { CargoLot } from '../sim/traffic';
import type { ContactFilter, Sighting } from '../sim/contacts';
import { GOODS } from '../sim/trade';
import { NPC_CLASSES } from '../sim/npcclass';
import { LINES } from '../sim/traffic';
import { fmtDist, fmtDuration } from './format';
import { inPortShort } from '../sim/inport';

export interface ContactsHooks {
  /** The list for a filter, or null outside Sol. */
  list(filter: ContactFilter): Sighting[] | null;
  /** Ports to pick from, and the one to start on (docked there, or the nearest). */
  ports(): { id: string; name: string }[];
  homePort(): string | null;
  board(portId: string): string[];
  pick(shipId: string): void;
  /** The autopilot to her (sim/npcmeet.ts); returns what it says. */
  go(shipId: string): string;
  /** Label every ship under way within this range of the flown ship (0: off, only near the camera's focus). */
  labels(range: number): void;
  now(): number;
}

const esc = (s: string) => s.replace(/[<&>"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

export const RANGES: { label: string; m: number }[] = [
  { label: '1,000 km', m: 1e6 },
  { label: '100,000 km', m: 1e8 },
  { label: '1 million km', m: 1e9 },
  { label: '0.1 AU', m: 1.496e10 },
  { label: '1 AU', m: 1.496e11 },
  { label: '5 AU', m: 7.48e11 },
];

/** "14 min ago", "1.2 s ago", "now". */
export function fmtAge(s: number): string {
  if (s < 0.05) return 'now';
  if (s < 60) return `${s.toFixed(1)} s ago`;
  if (s < 3600) return `${(s / 60).toFixed(s < 600 ? 1 : 0)} min ago`;
  return `${(s / 3600).toFixed(1)} h ago`;
}

/** Range rate, signed: "+3.20 km/s" closing, "-0.4 m/s" opening. */
export function fmtClosing(v: number): string {
  const a = Math.abs(v), sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return a < 1000 ? `${sign}${a.toFixed(1)} m/s` : `${sign}${(a / 1e3).toFixed(2)} km/s`;
}

const where = (kind: string, name: string) => (kind === 'station' ? `docked at ${name}` : kind === 'surface' ? `landed at ${name}` : `at the workings, ${name}`);

/** What she was doing when seen. */
export function doing(c: Sighting, now: number): string {
  if (c.state === 'under way' && c.to) {
    return `bound for ${c.to.name}, arrives in ${fmtDuration(Math.max(0, c.next - now))}${c.burning ? '; burning' : ''}`;
  }
  if (c.at) {
    const sail = c.to && Number.isFinite(c.next) ? `, sails for ${c.to.name} in ${fmtDuration(Math.max(0, c.next - now))}` : '';
    return (c.inport ? inPortShort(c.inport) : where(c.at.kind, c.at.name)) + sail;
  }
  return '';
}

export function cargoText(cargo: CargoLot[] | undefined, n = 2): string {
  if (!cargo || !cargo.length) return '';
  const parts = cargo.slice(0, n).map((l) => {
    const g = GOODS.find((x) => x.id === l.good)!;
    return `${Math.round(l.units * g.unitMass).toLocaleString('en-GB')} t ${g.name.toLowerCase()}`;
  });
  return parts.join(', ') + (cargo.length > n ? ', ...' : '');
}

/** The table (no DOM). */
export function contactsHtml(rows: Sighting[] | null, now: number, focusId: string | null = null): string {
  if (!rows) return '<div class="dim">No traffic records outside Sol.</div>';
  if (!rows.length) return '<div class="dim">No ships match.</div>';
  const out: string[] = [];
  out.push('<table><thead><tr><th class="name">Ship</th><th class="name">Class</th><th class="name">Owner</th><th>Range</th><th>Closing</th><th>Seen</th><th class="name">Doing</th><th class="name">Cargo</th><th></th></tr></thead><tbody>');
  for (const c of rows) {
    const s = c.ship;
    const cargo = c.state === 'under way' ? cargoText(c.voyage?.cargo) : '';
    out.push(`<tr data-id="${s.id}"${s.id === focusId ? ' class="on"' : ''} title="Put the camera on her (c: back to your ship)">` +
      `<td class="name">${esc(s.name)}</td><td class="name">${esc(NPC_CLASSES[s.cls].name)}</td><td class="name dim">${esc(LINES[s.line])}</td>` +
      `<td>${fmtDist(c.dist)}</td><td>${c.state === 'under way' ? fmtClosing(c.closing) : ''}</td><td class="dim">${fmtAge(c.age)}</td>` +
      `<td class="name">${esc(doing(c, now))}</td><td class="name dim">${esc(cargo)}</td>` +
      `<td><button data-go="${s.id}" title="Autopilot to her: beside her if she coasts in your sphere or lies at a mooring in a station's roads, else to the port she lies at or is bound for. Planned on her published timetable">go</button></td></tr>`);
  }
  out.push('</tbody></table>');
  return out.join('');
}

export function createContactsPanel(hooks: ContactsHooks) {
  const el = document.createElement('div');
  el.id = 'contacts';
  el.style.display = 'none';
  const rangeOpts = (sel: number) => RANGES.map((r, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${r.label}</option>`).join('');
  el.innerHTML =
    '<div class="row"><span class="title">CONTACTS</span><span class="dim">&nbsp;positions as seen: where each ship was when her light left her</span><span class="grow"></span><span class="dim">7: close, c: back to your ship</span><button class="close" id="contacts-close">×</button></div>' +
    '<div class="row"><select id="contacts-filter"><option value="all">all ships</option><option value="near">near me</option><option value="burning">burning</option><option value="port">by port</option></select>' +
    `<select id="contacts-range" title="Near me: within">${rangeOpts(2)}</select>` +
    '<select id="contacts-port" title="Port (for the filter and the board)"></select><span class="grow"></span>' +
    `<label><input type="checkbox" id="contacts-labels"> label ships within</label><select id="contacts-label-range">${rangeOpts(2)}</select></div>` +
    '<div id="contacts-body"></div><div id="contacts-note"></div><div class="sub" id="contacts-board-title">BOARD</div><div id="contacts-board"></div>';
  document.body.append(el);
  const $ = <T extends HTMLElement>(id: string) => el.querySelector(`#${id}`) as T;
  const body = $<HTMLDivElement>('contacts-body'), board = $<HTMLDivElement>('contacts-board'), boardTitle = $<HTMLDivElement>('contacts-board-title');
  const filterSel = $<HTMLSelectElement>('contacts-filter'), rangeSel = $<HTMLSelectElement>('contacts-range'), portSel = $<HTMLSelectElement>('contacts-port');
  const labelBox = $<HTMLInputElement>('contacts-labels'), labelRange = $<HTMLSelectElement>('contacts-label-range');
  let shown = '', shownBoard = '', down = false, last = 0, focusId: string | null = null;
  // The panel's own controls must not reach the game's keys (a select takes letters).
  el.addEventListener('keydown', (e) => { if ((e.target as HTMLElement).tagName === 'SELECT') e.stopPropagation(); });
  el.addEventListener('pointerdown', () => (down = true));
  addEventListener('pointerup', () => (down = false));
  $('contacts-close').addEventListener('click', () => setOpen(false));
  for (const s of [filterSel, rangeSel, portSel]) s.addEventListener('change', () => { s.blur(); refresh(true); });
  const setLabels = () => hooks.labels(labelBox.checked ? RANGES[Number(labelRange.value)].m : 0);
  labelBox.addEventListener('change', () => { labelBox.blur(); setLabels(); });
  labelRange.addEventListener('change', () => { labelRange.blur(); setLabels(); });
  const note = $<HTMLDivElement>('contacts-note');
  body.addEventListener('click', (e) => {
    const go = (e.target as HTMLElement).closest('button[data-go]') as HTMLButtonElement | null;
    if (go) { note.textContent = hooks.go(go.dataset.go!); go.blur(); return; }
    const tr = (e.target as HTMLElement).closest('tr[data-id]') as HTMLTableRowElement | null;
    if (!tr) return;
    focusId = tr.dataset.id!;
    hooks.pick(focusId);
    refresh(true);
  });

  function fillPorts() {
    const ports = hooks.ports();
    const keep = portSel.value || hooks.homePort() || ports[0]?.id || '';
    portSel.innerHTML = ports.map((p) => `<option value="${esc(p.id)}"${p.id === keep ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  }
  function filter(): ContactFilter {
    switch (filterSel.value) {
      case 'near': return { kind: 'near', range: RANGES[Number(rangeSel.value)].m };
      case 'burning': return { kind: 'burning' };
      case 'port': return { kind: 'port', port: portSel.value };
      default: return { kind: 'all' };
    }
  }
  function refresh(force = false) {
    rangeSel.style.display = filterSel.value === 'near' ? '' : 'none';
    const now = hooks.now();
    const html = contactsHtml(hooks.list(filter()), now, focusId);
    if (html !== shown && (force || !down)) { shown = html; body.innerHTML = html; }
    const port = portSel.value;
    const lines = port ? hooks.board(port) : [];
    const b = lines.length ? lines.map(esc).join('\n') : 'No other ships due.';
    if (b !== shownBoard) { shownBoard = b; board.textContent = b; }
    boardTitle.textContent = `BOARD  ${portSel.selectedOptions[0]?.textContent ?? ''}`;
  }
  function setOpen(on: boolean) {
    el.style.display = on ? '' : 'none';
    if (on) { fillPorts(); refresh(true); }
  }
  return {
    get open() { return el.style.display !== 'none'; },
    toggle() { setOpen(!this.open); },
    setOpen,
    /** Each frame: refresh at most two or three times a second while open. */
    update() {
      const now = performance.now();
      if (!this.open || now - last < 400) return;
      last = now;
      refresh();
    },
    /** For scripts: set the filter ('all' | 'near' | 'burning' | 'port'), range index and port. */
    set(o: { filter?: string; range?: number; port?: string; labels?: number | false }) {
      if (o.filter) filterSel.value = o.filter;
      if (o.range !== undefined) rangeSel.value = String(o.range);
      if (o.port) portSel.value = o.port;
      if (o.labels !== undefined) { labelBox.checked = o.labels !== false; if (o.labels !== false) labelRange.value = String(o.labels); setLabels(); }
      refresh(true);
    },
  };
}
