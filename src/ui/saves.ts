// Small save controls beside the star-map button, and the panel offered when
// the ship is wrecked. With other sound ships in the fleet a wreck is not the
// end: the panel offers one button per ship to fly instead (nearest first).
// Nothing here uses the browser's own dialogs: a choice that throws work away
// asks to be clicked a second time.

import { SaveError, type Slot, type Snapshot } from '../save';
import {
  defaultName, exportText, fileBytesToText, fileName, fmtSize, gameDate, importText, describeSnapshot,
  type NamedMeta, type NamedSaves,
} from '../savefile';

export interface SaveUiHooks {
  quickSave(): void;
  quickLoad(): void;
  /** The game as it is now, to save; or a reason it cannot be saved (wrecked). */
  snapshot(): Snapshot | string;
  /** A body's name from its id. */
  nameOf(id: string): string;
  /** Put the game back as a save has it; `what` names it in the message. Returns whether it loaded. */
  load(s: Snapshot, what: string): boolean;
  /** Load the autosave or quick-save slot. */
  loadSlot(slot: Slot): void;
  /** The raw text of the autosave or quick-save slot, or null. */
  slotText(slot: Slot): string | null;
  /** A message in the HUD. */
  say(text: string, ms?: number): void;
  /** The named save slots (IndexedDB, or local storage if the browser has none). */
  named: NamedSaves;
  /** Load the newest save there is. */
  loadLast(): void;
  /** Clear every save and start again. */
  newGame(): void;
  /** Whether there is any save to load. */
  canLoad(): boolean;
  /** Fly fleet ship i instead of the wreck. */
  switchTo(i: number): void;
  /** Open the fleet panel. */
  fleet(): void;
}

/** A ship the wreck panel offers to fly instead. */
export interface RescueChoice { i: number; name: string; where: string }

const CONFIRM_MS = 4000;

/** A button that must be clicked twice, within a few seconds, to act. */
function twoClick(label: string, sure: string, act: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  let timer = 0;
  const reset = () => {
    clearTimeout(timer);
    b.textContent = label;
    b.classList.remove('confirm');
  };
  b.addEventListener('click', () => {
    if (b.classList.contains('confirm')) {
      reset();
      act();
      return;
    }
    b.textContent = sure;
    b.classList.add('confirm');
    timer = window.setTimeout(reset, CONFIRM_MS);
  });
  b.addEventListener('blur', () => setTimeout(() => b.matches(':hover') || reset(), 150));
  return b;
}

function button(label: string, title: string, act: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  b.title = title;
  b.addEventListener('click', act);
  return b;
}

export function createSaveUi(hooks: SaveUiHooks) {
  // The bar: Save, Load, New game.
  const bar = document.createElement('div');
  bar.id = 'savebar';
  const savesPanel = createSavesPanel(hooks);
  const load = button('Load', 'Saved games: load, download, load from a file (shift+P quick-loads)', () => savesPanel.toggle());
  bar.append(
    button('Save', 'Saved games: save under a name, download (p quick-saves)', () => savesPanel.toggle()),
    load,
    twoClick('New game', 'Start over? Click again', hooks.newGame),
  );
  // Buttons hand the keyboard back to the game once used.
  bar.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b && !b.classList.contains('confirm')) b.blur();
  });
  document.body.append(bar);

  // The wreck panel.
  const panel = document.createElement('div');
  panel.id = 'wreck';
  panel.style.display = 'none';
  const title = document.createElement('div');
  title.className = 'title';
  title.textContent = 'SHIP WRECKED';
  const text = document.createElement('div');
  text.className = 'text';
  // Other ships to fly: one button each, nearest first.
  const ships = document.createElement('div');
  ships.className = 'ships';
  const row = document.createElement('div');
  row.className = 'row';
  const last = button('Load last save', 'The newest save made before the wreck', hooks.loadLast);
  const fleet = button('Fleet (6)', 'The fleet panel', hooks.fleet);
  const fresh = twoClick('New game', 'Start over? Click again', hooks.newGame);
  const others = button('Saved games', 'Named saves, and loading from a file', () => savesPanel.open());
  row.append(last, others, fleet, fresh);
  panel.append(title, text, ships, row);
  document.body.append(panel);

  let shown = false;
  let shipsKey = '';
  return {
    /** The saved-games panel. */
    panel: savesPanel,
    /** Call each frame (cheap): shows or hides the wreck panel; `others` are the ships she could fly instead (none: the game is over). */
    update(wrecked: boolean, what: string, others: readonly RescueChoice[] = []) {
      if (wrecked !== shown) {
        shown = wrecked;
        panel.style.display = wrecked ? '' : 'none';
      }
      if (!wrecked) return;
      const can = hooks.canLoad(), go = others.length > 0;
      last.disabled = !can;
      fleet.style.display = go ? '' : 'none';
      fresh.style.display = go ? 'none' : '';
      const t = go
        ? `${what}. She stays in your fleet where she lies. Take command of another ship:`
        : `${what}. ${can ? 'The last save before the wreck has been kept.' : 'There is no save to go back to.'}`;
      if (text.textContent !== t) text.textContent = t;
      // Rebuilt only when the choices change (not every frame: a tap must find its button still there).
      const key = others.map((o) => `${o.i}|${o.name}|${o.where}`).join('\n');
      if (key === shipsKey) return;
      shipsKey = key;
      ships.replaceChildren(...others.map((o) => {
        const b = button(`Fly ${o.name}`, `Switch to ${o.name}`, () => hooks.switchTo(o.i));
        const w = document.createElement('span');
        w.className = 'where';
        w.textContent = o.where;
        b.append(w);
        return b;
      }));
    },
  };
}

// ------------------------------------------------------------ the saved-games panel

/** A save as a file to download, through a link (no server; on an iPhone Safari offers it to keep or share). */
export function download(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(name);
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

const realTime = (ms: number) => new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

/** Save under a name, the list of saves (named, autosave, quick-save) with Load, Download and the rest, and Load from file. */
function createSavesPanel(hooks: SaveUiHooks) {
  const SLOT_LABEL: Record<Slot, string> = { auto: 'Autosave', quick: 'Quick-save' };
  const root = el('div');
  root.id = 'savepanel';
  root.style.display = 'none';
  const head = el('div', 'head');
  head.append(el('span', 'title', 'SAVED GAMES'), button('Close', 'Close the panel', () => hide()));
  // Save under a name.
  const form = el('form', 'new');
  const name = el('input');
  name.type = 'text';
  name.maxLength = 120;
  name.placeholder = 'Name of the save';
  name.setAttribute('aria-label', 'Name of the save');
  const saveBtn = el('button', '', 'Save');
  saveBtn.type = 'submit';
  form.append(name, saveBtn);
  const status = el('div', 'status');
  const list = el('div', 'list');
  // Load from a file.
  const fileRow = el('div', 'filerow');
  const picker = el('input');
  picker.type = 'file';
  picker.accept = '.json,.gz,application/json,application/gzip';
  picker.style.display = 'none';
  const fromFile = button('Load from file', 'Open a save file downloaded before (.clarke.json)', () => picker.click());
  const store = el('div', 'store');
  fileRow.append(fromFile, picker, store);
  const pending = el('div', 'pending');
  pending.style.display = 'none';
  root.append(head, form, status, pending, list, fileRow);
  document.body.append(root);
  // Keys typed in the panel are not the game's (its handler skips inputs; Escape closes).
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { hide(); e.stopPropagation(); }
  });

  let shown = false;
  const tell = (t: string, bad = false) => {
    status.textContent = t;
    status.classList.toggle('bad', bad);
  };

  async function refresh() {
    const rows: HTMLElement[] = [];
    const metas = await hooks.named.list();
    for (const m of metas) rows.push(namedRow(m));
    for (const slot of ['auto', 'quick'] as Slot[]) {
      const r = slotRow(slot);
      if (r) rows.push(r);
    }
    if (!rows.length) rows.push(el('div', 'empty', 'No saves yet.'));
    list.replaceChildren(...rows);
    const total = metas.reduce((a, m) => a + m.size, 0);
    store.textContent = `${metas.length} named save${metas.length === 1 ? '' : 's'}, ${fmtSize(total)}, in the ${hooks.named.backend.kind}`;
  }

  function info(row: HTMLElement, title: string, t: number, ship: string, place: string, savedAt: number, size: number) {
    row.append(el('div', 'name', title), el('div', 'meta', `${gameDate(t)} · ${ship} ${place}`), el('div', 'meta', `saved ${realTime(savedAt)} · ${fmtSize(size)}`));
  }

  function slotRow(slot: Slot): HTMLElement | null {
    const text = hooks.slotText(slot);
    if (text === null) return null;
    const row = el('div', 'save slot');
    let s: Snapshot | null = null;
    try {
      s = JSON.parse(text) as Snapshot;
      const d = describeSnapshot(s, hooks.nameOf);
      info(row, SLOT_LABEL[slot], s.t, d.ship, d.place, s.savedAt, text.length);
    } catch {
      row.append(el('div', 'name', SLOT_LABEL[slot]), el('div', 'meta', 'unreadable'));
    }
    const acts = el('div', 'acts');
    acts.append(
      button('Load', `Load the ${SLOT_LABEL[slot].toLowerCase()}`, () => { hide(); hooks.loadSlot(slot); }),
      button('Download', 'Keep it as a file', () => {
        const n = s ? `${SLOT_LABEL[slot]} ${defaultName(s, hooks.nameOf)}` : SLOT_LABEL[slot];
        download(s ? exportText(s, n, hooks.nameOf) : text, n);
      }),
    );
    row.append(acts);
    return row;
  }

  function namedRow(m: NamedMeta): HTMLElement {
    const row = el('div', 'save');
    info(row, m.name, m.t, m.ship, m.place, m.savedAt, m.size);
    const acts = el('div', 'acts');
    const renameBtn = button('Rename', 'Give it another name', () => {
      const box = el('form', 'rename');
      const inp = el('input');
      inp.type = 'text';
      inp.maxLength = 120;
      inp.value = m.name;
      const ok = el('button', '', 'OK');
      ok.type = 'submit';
      const cancel = button('Cancel', 'Keep the name', () => void refresh());
      cancel.type = 'button';
      box.append(inp, ok, cancel);
      box.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = await hooks.named.rename(m.id, inp.value);
        if (err) tell(`Not renamed: ${err}`, true);
        else tell('Renamed');
        void refresh();
      });
      row.querySelector('.name')!.replaceWith(box);
      acts.style.display = 'none';
      inp.focus();
      inp.select();
    });
    acts.append(
      button('Load', 'Load this save', async () => {
        try {
          const s = await hooks.named.read(m.id);
          hide();
          hooks.load(s, `"${m.name}"`);
        } catch (e) {
          tell(`Would not load: ${e instanceof SaveError ? e.message : (e as Error).message}`, true);
        }
      }),
      button('Download', 'Keep it as a file', async () => {
        const text = await hooks.named.text(m.id);
        if (text === null) return tell('That save is gone', true);
        try {
          download(exportText(JSON.parse(text) as Snapshot, m.name, hooks.nameOf), m.name);
        } catch {
          download(text, m.name);
        }
      }),
      twoClick('Overwrite', 'Save over it?', async () => {
        const s = hooks.snapshot();
        if (typeof s === 'string') return tell(s, true);
        const err = await hooks.named.overwrite(m.id, s, hooks.nameOf);
        tell(err ? `Not saved: ${err}` : `Saved over "${m.name}"`, !!err);
        void refresh();
      }),
      renameBtn,
      twoClick('Delete', 'Delete it?', async () => {
        const err = await hooks.named.remove(m.id);
        tell(err ? `Not deleted: ${err}` : `Deleted "${m.name}"`, !!err);
        void refresh();
      }),
    );
    row.append(acts);
    return row;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const s = hooks.snapshot();
    if (typeof s === 'string') return tell(s, true);
    const r = await hooks.named.add(name.value || defaultName(s, hooks.nameOf), s, hooks.nameOf);
    if (typeof r === 'string') return tell(`Not saved: ${r}`, true);
    tell(`Saved as "${r.name}"`);
    hooks.say(`Saved as "${r.name}"`);
    name.value = '';
    name.blur();
    void refresh();
  });

  picker.addEventListener('change', async () => {
    const f = picker.files?.[0];
    picker.value = ''; // the same file can be picked again
    if (!f) return;
    pending.style.display = 'none';
    let got: { save: Snapshot; name: string | null };
    try {
      if (f.size > 64 * 1024 * 1024) throw new SaveError('the file is far too big to be a save');
      got = importText(await fileBytesToText(new Uint8Array(await f.arrayBuffer())));
    } catch (e) {
      return tell(`${f.name} cannot be loaded: ${e instanceof SaveError ? e.message : (e as Error).message}`, true);
    }
    tell('');
    const s = got.save, d = describeSnapshot(s, hooks.nameOf);
    const label = got.name || f.name.replace(/\.clarke\.json$|\.json(\.gz)?$|\.gz$/i, '');
    pending.replaceChildren();
    info(pending, `From file: ${label}`, s.t, d.ship, d.place, s.savedAt, f.size);
    const acts = el('div', 'acts');
    const keep = async () => {
      const r = await hooks.named.add(label, s, hooks.nameOf);
      if (typeof r === 'string') { tell(`Not kept: ${r}`, true); return false; }
      tell(`Kept as "${r.name}"`);
      void refresh();
      return true;
    };
    acts.append(
      button('Load', 'Load it now', () => { pending.style.display = 'none'; hide(); hooks.load(s, `"${label}" from file`); }),
      button('Keep', 'Keep it as a named save, to load later', async () => { if (await keep()) pending.style.display = 'none'; }),
      button('Keep and load', 'Keep it as a named save and load it', async () => { await keep(); pending.style.display = 'none'; hide(); hooks.load(s, `"${label}" from file`); }),
      button('Cancel', 'Forget the file', () => { pending.style.display = 'none'; }),
    );
    pending.append(acts);
    pending.style.display = '';
  });

  // Buttons hand the keyboard back to the game once used (but not the name boxes).
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b && !b.classList.contains('confirm') && b.type !== 'submit') b.blur();
  });

  function show() {
    shown = true;
    root.style.display = '';
    const s = hooks.snapshot();
    name.placeholder = typeof s === 'string' ? 'Name of the save' : defaultName(s, hooks.nameOf);
    tell(typeof s === 'string' ? s : 'Type a name, or leave it blank for the one shown.');
    void refresh();
  }
  function hide() {
    shown = false;
    root.style.display = 'none';
    pending.style.display = 'none';
    (document.activeElement as HTMLElement | null)?.blur?.();
  }
  return {
    toggle: () => (shown ? hide() : show()),
    open: show,
    close: hide,
    isOpen: () => shown,
  };
}
