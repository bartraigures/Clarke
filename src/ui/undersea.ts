// The under-the-ice panel (docs/oceans.md O4): at a well head, in the bell,
// at the moon-pool hall or the under-ice station, and at a phorcys's helm. What
// it shows and offers comes from sim/undersea.ts panelView; this only draws
// it and hands clicks back. Shown only when there is something to show.
//
// Element ids, for driving it from a script: #under (the panel); buttons carry
// data-act (bell, stopbell, buy, hire, launch, sell, repair, dock, lamps, trim,
// allstop, services) and data-arg (a stop: head, hall, under; or a phorcys's id).
import type { PanelView } from '../sim/undersea';

const esc = (s: string) => s.replace(/[<&>]/g, (c) => (c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&amp;'));
/** Text with the readouts' <b> marks kept and everything else escaped. */
const keepBold = (s: string) => esc(s).replace(/&lt;(\/?)b&gt;/g, '<$1b>');

/** The panel's HTML (no DOM: testable). */
export function underHtml(v: PanelView): string {
  return `<div class="title">${esc(v.title)}</div>${v.lines.map((l) => `<div class="line">${keepBold(l)}</div>`).join('')}<div class="btns">${v.buttons
    .map((b) => `<button data-act="${b.act}"${b.arg ? ` data-arg="${esc(b.arg)}"` : ''}${b.ok ? '' : ' disabled'}${b.tip ? ` title="${esc(b.tip)}"` : ''}>${esc(b.label)}</button>`)
    .join('')}</div>`;
}

export function createUnderPanel(hooks: { view(): PanelView | null; act(act: string, arg?: string): void }) {
  const el = document.createElement('div');
  el.id = 'under';
  el.style.display = 'none';
  document.body.append(el);
  let last = '';
  el.addEventListener('click', (e) => {
    // The title folds the panel to its title and buttons, so it never hides the HUD for long.
    if ((e.target as HTMLElement).closest('.title')) { el.classList.toggle('folded'); return; }
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    b.blur(); // the keyboard back to the game
    hooks.act(b.dataset.act!, b.dataset.arg);
    last = '';
    update();
  });
  function update() {
    const v = hooks.view();
    const html = v ? underHtml(v) : '';
    if (html !== last) {
      last = html;
      el.innerHTML = html;
      el.style.display = v ? '' : 'none';
      // Below the head (bell, hall, station, helm) the ship's autopilot panel has nothing to do: this panel takes its place.
      document.body.classList.toggle('undersea', !!v && !/WELL HEAD/.test(v.title));
    }
  }
  let at = -Infinity;
  return {
    /** Each frame: a few times a second. */
    tick(now: number) {
      if (now - at < 300) return;
      at = now;
      update();
    },
  };
}
