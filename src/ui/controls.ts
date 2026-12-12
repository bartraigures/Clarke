// The controls popup: every key and gesture, grouped by topic, the groups that
// matter now first. Built from ui/controlsdata.ts (the one table). Toggled by
// ? (or /), the Controls button beside Save/Load, or the touch bar's ?; Esc closes it.
// A one-line hint ("? controls") shows for the first few sessions only. A Manual
// link opens the player's manual (public/manual/) in a new tab.

import { CONTROL_GROUPS, entryCaps, groupOrder, hintSession, relevantGroups, type ControlContext } from './controlsdata';

const HINT_KEY = 'space.controls.hint';
/** The player's manual (public/manual/, served beside the game). */
const MANUAL_URL = import.meta.env.BASE_URL + 'manual/';

const CSS = `
#controls { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 30;
  width: min(880px, calc(100vw - 28px)); max-height: calc(100vh - 60px); overflow: auto; padding: 10px 14px 12px;
  background: rgba(8, 14, 18, 0.94); border: 1px solid #24383a; border-radius: 3px; box-sizing: border-box; }
#controls .head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
#controls .head .title { color: #ffcf8a; font-weight: 600; letter-spacing: 0.08em; flex: 1; }
#controls .head i { color: #6f8a7e; font-style: normal; }
#controls button { font: inherit; color: #b9d7c8; background: #12211f; border: 1px solid #2c4a45; border-radius: 2px; padding: 2px 8px; cursor: pointer; }
#controls button:hover { background: #1c3632; color: #fff; }
#controls a.manual { color: #b9d7c8; background: #12211f; border: 1px solid #2c4a45; border-radius: 2px; padding: 2px 8px; text-decoration: none; }
#controls a.manual:hover { background: #1c3632; color: #fff; }
#controls .groups { columns: 270px 3; column-gap: 18px; }
#controls .group { break-inside: avoid; margin: 0 0 10px; }
#controls .group h3 { margin: 0 0 3px; font-size: 12px; font-weight: 600; color: #8fb3a3; letter-spacing: 0.06em;
  border-bottom: 1px solid #24383a; padding-bottom: 2px; }
#controls .group.now h3 { color: #58c8ff; }
#controls .group.now h3::after { content: "  now"; color: #4f8fb0; font-weight: 400; font-size: 11px; }
#controls .row { display: flex; gap: 8px; align-items: baseline; margin: 2px 0; }
#controls .caps { flex: 0 0 92px; display: flex; flex-wrap: wrap; gap: 2px; }
#controls kbd { font: inherit; font-size: 11px; color: #e6f2ec; background: #1a2b28; border: 1px solid #3a5a54;
  border-bottom-width: 2px; border-radius: 3px; padding: 0 5px; min-width: 10px; text-align: center; }
#controls kbd.g { color: #8fb3a3; background: none; border-style: dashed; border-bottom-width: 1px; }
#controls .text { color: #9fbfb0; }
#ctlhint { position: fixed; bottom: 10px; left: 14px; color: #6f8a7e; pointer-events: none; }
body.mapopen #ctlhint { display: none; }
`;

export interface ControlsUi {
  readonly open: boolean;
  toggle(): void;
  close(): void;
  /** Each frame (cheap): redraws the open panel when the context changes. */
  update(ctx: ControlContext): void;
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
const GESTURES = new Set(['drag', 'wheel', 'click', 'Go to']);

export function createControlsUi(opts: { touch: boolean }): ControlsUi {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const el = document.createElement('div');
  el.id = 'controls';
  el.style.display = 'none';
  document.body.append(el);

  // The button beside Save / Load / New game.
  const btn = document.createElement('button');
  btn.textContent = 'Controls';
  btn.title = 'Keys and controls (?)';
  btn.addEventListener('click', () => {
    btn.blur();
    ui.toggle();
  });
  // (The bar is made later than this panel: the button goes in on the first update.)
  const placeButton = () => {
    if (!btn.isConnected) document.getElementById('savebar')?.prepend(btn);
  };
  placeButton();

  // The first few sessions: a one-line hint (not on touch, where the bar has its own ? button).
  let hint: HTMLElement | null = null;
  let store: Storage | null = null;
  try { store = localStorage; } catch { /* private mode */ }
  const h = hintSession(store?.getItem(HINT_KEY) ?? null);
  store?.setItem(HINT_KEY, String(h.count));
  if (h.show && !opts.touch) {
    hint = document.createElement('div');
    hint.id = 'ctlhint';
    hint.textContent = '? controls';
    document.body.append(hint);
  }
  const dropHint = () => {
    hint?.remove();
    hint = null;
    store?.setItem(HINT_KEY, '99'); // opened once: no more hints
  };

  let ctx: ControlContext | null = null;
  let drawnFor = '';
  const draw = () => {
    if (!ctx) return;
    const now = new Set(relevantGroups(ctx));
    const byId = new Map(CONTROL_GROUPS.map((g) => [g.id, g]));
    const groups = groupOrder(ctx).map((id) => byId.get(id)!).map((g) => {
      const rows = g.entries.map((e) => {
        const caps = entryCaps(e).map((c) => `<kbd${GESTURES.has(c) ? ' class="g"' : ''}>${esc(c)}</kbd>`).join('');
        return `<div class="row"><span class="caps">${caps}</span><span class="text">${esc(e.text)}</span></div>`;
      }).join('');
      return `<div class="group${now.has(g.id) ? ' now' : ''}"><h3>${esc(g.title.toUpperCase())}</h3>${rows}</div>`;
    }).join('');
    el.innerHTML = `<div class="head"><span class="title">CONTROLS</span><i>? or Esc to close</i><a class="manual" href="${MANUAL_URL}" target="_blank" rel="noopener" title="The player's manual and quick start, in a new tab">Manual</a><button data-x>Close</button></div><div class="groups">${groups}</div>`;
  };
  el.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-x]')) ui.close();
  });

  const ui: ControlsUi = {
    get open() { return el.style.display !== 'none'; },
    toggle() {
      if (ui.open) return ui.close();
      dropHint();
      drawnFor = '';
      el.style.display = '';
      if (ctx) ui.update(ctx);
    },
    close() { el.style.display = 'none'; },
    update(c) {
      ctx = c;
      placeButton();
      if (!ui.open) return;
      const key = relevantGroups(c).join(',');
      if (key === drawnFor) return;
      drawnFor = key;
      draw();
    },
  };
  return ui;
}
