// On-screen buttons for touch screens (iPhone, iPad; ?touch=1 forces them on a
// desktop). The buttons press the same keys as the keyboard, through main.ts's
// key handler, so a key and its button share one code path. Which buttons show
// comes from ui/controlsdata.ts (touchButtons, touchFlightPad).

import { touchButtons, touchFlightPad, type ControlContext, type TouchButton } from './controlsdata';

const CSS = `
html, body { overscroll-behavior: none; touch-action: manipulation; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
.touchbar { position: fixed; z-index: 20; display: flex; flex-wrap: wrap-reverse; gap: 6px; pointer-events: none; }
#touchbar { left: calc(8px + env(safe-area-inset-left)); bottom: calc(8px + env(safe-area-inset-bottom));
  max-width: min(62vw, 640px); }
#touchpad { left: calc(8px + env(safe-area-inset-left)); top: 50%; transform: translateY(-50%);
  display: grid; grid-template-columns: repeat(3, 58px); gap: 6px; }
.touchbar button { pointer-events: auto; touch-action: manipulation; min-width: 44px; min-height: 44px; padding: 4px 10px;
  font: inherit; font-size: 13px; color: #cfe6da; background: rgba(18, 33, 31, 0.82); border: 1px solid #2c4a45;
  border-radius: 6px; -webkit-tap-highlight-color: transparent; }
.touchbar button.on, .touchbar button:active { background: #1c3632; color: #fff; border-color: #58c8ff; }
#touchpad button { min-width: 58px; min-height: 48px; padding: 2px; font-size: 11px; }
body.planhidden #plan { display: none !important; }
body.mapopen #touchpad { display: none; }
/* On touch the bar has its own Save, Star map and ? buttons: the save bar keeps only Load, New game and
   Credits, stacked at the right edge halfway down, clear of the touch bar and the autopilot panel. */
#mapbtn { display: none !important; }
#savebar { top: 42% !important; bottom: auto !important;
  right: calc(8px + env(safe-area-inset-right)) !important; flex-direction: column; align-items: stretch; z-index: 21; }
#savebar button { min-height: 36px; padding: 2px 8px; font-size: 11px; }
#savebar button:first-child, #savebar button:nth-child(2) { display: none; } /* Controls and Save: on the touch bar */
/* The star fact sheet: fit the screen, sit above the touch bar, and a big close button that stays in view. */
#starinfo { max-width: calc(100vw - 16px); box-sizing: border-box; left: calc(8px + env(safe-area-inset-left)) !important;
  bottom: calc(120px + env(safe-area-inset-bottom)) !important; max-height: 50vh; z-index: 22; }
#starinfo .close { position: sticky; top: 0; float: right; min-width: 44px; min-height: 44px; font-size: 22px;
  background: rgba(18, 33, 31, 0.95); border: 1px solid #2c4a45; border-radius: 6px; color: #fff; z-index: 1; }
/* Touch screens in any orientation: long HUD lines wrap instead of running off the edge. */
#hud { white-space: pre-wrap; max-width: calc(100vw - 24px - env(safe-area-inset-left) - env(safe-area-inset-right)); }
/* Phones (narrow): a smaller HUD and smaller buttons so it all fits. */
@media (max-width: 600px) {
  #hud { font-size: 9px; line-height: 1.35; top: calc(4px + env(safe-area-inset-top)) !important; left: 6px !important; white-space: pre-wrap; max-width: calc(100vw - 12px); }
  .touchbar button { font-size: 11px; padding: 2px 7px; min-height: 40px; min-width: 40px; }
  #touchbar { max-width: calc(100vw - 16px); gap: 4px; }
  #touchpad { grid-template-columns: repeat(3, 50px); gap: 4px; }
  #touchpad button { min-width: 50px; min-height: 42px; font-size: 10px; }
  #savebar button { min-height: 30px; font-size: 10px; }
  #plan, #trade, #fleet, #contacts { font-size: 10px; max-width: calc(100vw - 12px); }
  .label { font-size: 10px; }
}
`;

export interface TouchHooks {
  /** A press of a key, as from the keyboard. */
  press(key: string, shift: boolean): void;
  /** A held key (hand-flying thrusters) going down or up. */
  hold(key: string, down: boolean): void;
  /** A button with no key (the autopilot panel's show/hide). */
  action(id: string): void;
}

export interface TouchUi {
  /** Each frame (cheap): rebuilds the bar when the buttons for now change. */
  update(ctx: ControlContext): void;
}

/** The page set up for touch: no zooming or scrolling the page, safe-area insets. */
function setUpPage() {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
  if (meta) meta.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
  // Safari's own pinch-zoom of the page (it ignores user-scalable=no).
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
}

export function createTouchUi(hooks: TouchHooks): TouchUi {
  setUpPage();
  const bar = document.createElement('div');
  bar.id = 'touchbar';
  bar.className = 'touchbar';
  const pad = document.createElement('div');
  pad.id = 'touchpad';
  pad.className = 'touchbar';
  document.body.append(bar, pad);

  const byId = new Map<string, TouchButton>();
  const render = (host: HTMLElement, list: TouchButton[]) => {
    host.replaceChildren(...list.map((b) => {
      byId.set(b.id, b);
      const el = document.createElement('button');
      el.dataset.id = b.id;
      el.textContent = b.label;
      if (b.key) el.title = b.key === ' ' ? 'Space' : b.key;
      return el;
    }));
    host.style.display = list.length ? '' : 'none';
  };

  // Single presses.
  bar.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('button');
    const b = el && byId.get(el.dataset.id!);
    if (!b) return;
    el.blur();
    if (b.key) hooks.press(b.key, !!b.shift);
    else hooks.action(b.id);
  });
  // Held buttons: down while the finger is on them.
  const down = new Map<number, string>();
  const release = (id: number) => {
    const key = down.get(id);
    if (key === undefined) return;
    down.delete(id);
    hooks.hold(key, false);
    pad.querySelectorAll('button.on').forEach((b) => b.classList.remove('on'));
  };
  pad.addEventListener('pointerdown', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('button');
    const b = el && byId.get(el.dataset.id!);
    if (!el || !b?.key) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.classList.add('on');
    down.set(e.pointerId, b.key);
    hooks.hold(b.key, true);
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(t, (e) => release((e as PointerEvent).pointerId));
  pad.addEventListener('contextmenu', (e) => e.preventDefault());

  let barKey = '', padKey = '';
  return {
    update(ctx) {
      const list = touchButtons(ctx), keys = list.map((b) => `${b.id}:${b.label}`).join('|');
      if (keys !== barKey) {
        barKey = keys;
        render(bar, list);
      }
      const p = touchFlightPad(ctx), pk = p.map((b) => b.id).join('|');
      if (pk !== padKey) {
        for (const id of [...down.keys()]) release(id);
        padKey = pk;
        render(pad, p);
      }
    },
  };
}
