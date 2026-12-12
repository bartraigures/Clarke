// Popup tips: hover (or keyboard-focus) any element with a `data-tip`
// attribute and a small panel explains it. One delegated set of listeners on
// the document serves every panel; nothing is attached per element.
//
// The attribute holds a key, not the text. Sources registered with
// addTipSource turn a key into text (src/ui/tradetips.ts has the station
// services panel's); a key no source knows is shown as it stands if it reads
// as words. The text is looked up when the tip opens and again every quarter
// second while it is open, so a cell whose figures change every frame keeps a
// steady tip that stays current. The first line of a tip is its heading.
//
// Timing: about 300 ms of hovering opens a tip; moving straight on to another
// tipped element opens the next at once. Mouse-out, a click, Escape, any
// scroll, or the element disappearing (its panel closed) hides it.

/** Turns a tip key into text, or returns nothing to let the next source try. */
export type TipSource = (key: string, el: Element | null) => string | null | undefined;

const sources: TipSource[] = [];

/** Add a source of tip text. Later sources are asked first. */
export function addTipSource(src: TipSource): void {
  if (!sources.includes(src)) sources.unshift(src);
}

/** The text for a key: the first source that knows it, else the key itself if it is plain words. */
export function resolveTip(key: string | undefined | null, el: Element | null = null, from: readonly TipSource[] = sources): string | null {
  if (!key) return null;
  for (const s of from) {
    const t = s(key, el);
    if (t) return t;
  }
  return /\s/.test(key.trim()) ? key.trim() : null;
}

export interface TipRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where to put a tip of size w × h for an element at `a`, in a window vw × vh:
 * just below the element, its left edge with the element's, unless it would
 * run off the bottom and there is more room above. Always kept `margin` inside the window.
 */
export function placeTip(a: TipRect, w: number, h: number, vw: number, vh: number, gap = 6, margin = 4): { x: number; y: number; below: boolean } {
  const roomBelow = vh - margin - (a.bottom + gap);
  const roomAbove = a.top - gap - margin;
  const below = h <= roomBelow || roomBelow >= roomAbove;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));
  const y = clamp(below ? a.bottom + gap : a.top - gap - h, margin, vh - margin - h);
  const x = clamp(a.left, margin, vw - margin - w);
  return { x, y, below };
}

/** Hover delay, ms. */
export const TIP_DELAY = 300;
/** A tip closed less than this long ago, ms, lets the next one open at once. */
const WARM = 400;
/** How often an open tip re-reads its text and position, ms. */
const REREAD = 250;

const CSS = `
#tip {
  position: fixed; left: 0; top: 0; z-index: 1000; display: none; pointer-events: none;
  max-width: 340px; padding: 6px 9px; white-space: pre-wrap;
  font: 12px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #b9d7c8;
  background: rgba(6, 12, 15, 0.96); border: 1px solid #2c4a45; border-radius: 3px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.6);
}
#tip::first-line { color: #ffcf8a; font-weight: 600; }`;

let installed = false;

/** Start the tips (once; later calls do nothing). Returns a way to hide the open tip. */
export function installTips(): { hide(): void } {
  const ctl = { hide: () => hide(true) };
  if (installed || typeof document === 'undefined') return ctl;
  installed = true;

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const box = document.createElement('div');
  box.id = 'tip';
  box.setAttribute('role', 'tooltip');
  document.body.append(box);

  let anchor: HTMLElement | null = null;
  let visible = false;
  let timer = 0;
  let hiddenAt = -Infinity;
  let lastRead = 0;
  /** An element whose tip was dismissed (click, Escape, scroll): stays quiet until the pointer leaves it. */
  let quiet: HTMLElement | null = null;
  let mx = -1, my = -1;
  let pressedAt = -Infinity;

  const tipped = (n: EventTarget | null): HTMLElement | null =>
    n instanceof Element ? n.closest<HTMLElement>('[data-tip]') : null;

  function hide(forced = false) {
    clearTimeout(timer);
    if (visible && !forced) hiddenAt = performance.now();
    if (forced) {
      hiddenAt = -Infinity;
      quiet = anchor;
    }
    visible = false;
    anchor = null;
    box.style.display = 'none';
  }

  function position() {
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    const p = placeTip(r, box.offsetWidth, box.offsetHeight, innerWidth, innerHeight);
    box.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
  }

  /** Read the anchor's text into the box; false if it has none. */
  function read(): boolean {
    const text = resolveTip(anchor?.dataset.tip, anchor);
    if (!text) return false;
    if (box.textContent !== text) box.textContent = text;
    lastRead = performance.now();
    return true;
  }

  function show() {
    clearTimeout(timer);
    if (!anchor || !anchor.isConnected || !read()) return hide();
    box.style.display = 'block';
    position();
    if (!visible) {
      visible = true;
      requestAnimationFrame(tick);
    }
  }

  /** While open: follow re-rendered content, close with the panel, keep the text fresh. */
  function tick() {
    if (!visible || !anchor) return;
    if (!anchor.isConnected) {
      // Re-rendered under the pointer (innerHTML): carry on with its replacement if it has the same key.
      const key = anchor.dataset.tip;
      const next = mx >= 0 ? tipped(document.elementFromPoint(mx, my)) : null;
      if (!next || next.dataset.tip !== key) return hide();
      anchor = next;
    }
    if (anchor.getClientRects().length === 0) return hide();
    if (performance.now() - lastRead > REREAD) {
      if (!read()) return hide();
      position();
    }
    requestAnimationFrame(tick);
  }

  function arm(el: HTMLElement) {
    anchor = el;
    clearTimeout(timer);
    if (visible || performance.now() - hiddenAt < WARM) show();
    else timer = window.setTimeout(show, TIP_DELAY);
  }

  document.addEventListener('mouseover', (e) => {
    mx = e.clientX;
    my = e.clientY;
    const el = tipped(e.target);
    if (el === anchor) return;
    if (quiet && el === quiet) return;
    quiet = null;
    if (!el) return hide();
    arm(el);
  });
  document.addEventListener('mouseout', (e) => {
    const to = e.relatedTarget as Node | null;
    const from = tipped(e.target);
    if (quiet && from === quiet && !(to && quiet.contains(to))) quiet = null;
    if (!anchor || (to && anchor.contains(to))) return;
    // Moving to another tipped element: its mouseover takes over (and opens it at once).
    if (!tipped(to)) hide();
  });
  document.addEventListener('mousemove', (e) => {
    mx = e.clientX;
    my = e.clientY;
  }, { passive: true });
  document.addEventListener('pointerdown', () => {
    pressedAt = performance.now();
    if (anchor) hide(true);
  }, true);
  document.addEventListener('scroll', () => {
    if (anchor) hide(true);
  }, true);
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && anchor) hide(true);
  });
  addEventListener('blur', () => hide());

  // Keyboard focus (tabbing) opens the tip at once; a mouse click's focus does not.
  document.addEventListener('focusin', (e) => {
    const el = tipped(e.target);
    if (!el || performance.now() - pressedAt < 200 || !(e.target as Element).matches(':focus-visible')) return;
    anchor = el;
    show();
  });
  document.addEventListener('focusout', (e) => {
    if (anchor && tipped(e.target) === anchor) hide();
  });

  return ctl;
}
