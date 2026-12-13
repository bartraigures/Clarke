// Small save controls beside the star-map button, and the panel offered when
// the ship is wrecked. With other sound ships in the fleet a wreck is not the
// end: the panel offers one button per ship to fly instead (nearest first).
// Nothing here uses the browser's own dialogs: a choice that throws work away
// asks to be clicked a second time.

export interface SaveUiHooks {
  quickSave(): void;
  quickLoad(): void;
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
  const load = button('Load', 'Quick-load (shift+P)', hooks.quickLoad);
  bar.append(
    button('Save', 'Quick-save (p)', hooks.quickSave),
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
  row.append(last, fleet, fresh);
  panel.append(title, text, ships, row);
  document.body.append(panel);

  let shown = false;
  let shipsKey = '';
  return {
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
