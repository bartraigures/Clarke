// Small save controls beside the star-map button, and the panel offered when
// the ship is wrecked. Nothing here uses the browser's own dialogs: a choice
// that throws work away asks to be clicked a second time.

export interface SaveUiHooks {
  quickSave(): void;
  quickLoad(): void;
  /** Load the newest save there is. */
  loadLast(): void;
  /** Clear every save and start again. */
  newGame(): void;
  /** Whether there is any save to load. */
  canLoad(): boolean;
}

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
  const row = document.createElement('div');
  row.className = 'row';
  const last = button('Load last save', 'The newest save made before the wreck', hooks.loadLast);
  row.append(last, twoClick('New game', 'Start over? Click again', hooks.newGame));
  panel.append(title, text, row);
  document.body.append(panel);

  let shown = false;
  return {
    /** Call each frame (cheap): shows or hides the wreck panel. */
    update(wrecked: boolean, what: string) {
      if (wrecked !== shown) {
        shown = wrecked;
        panel.style.display = wrecked ? '' : 'none';
      }
      if (!wrecked) return;
      const can = hooks.canLoad();
      last.disabled = !can;
      const t = `${what}. ${can ? 'The last save before the wreck has been kept.' : 'There is no save to go back to.'}`;
      if (text.textContent !== t) text.textContent = t;
    },
  };
}
