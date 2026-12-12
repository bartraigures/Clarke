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
#savebar { bottom: calc(8px + env(safe-area-inset-bottom)) !important; right: calc(104px + env(safe-area-inset-right)) !important; }
#mapbtn { bottom: calc(8px + env(safe-area-inset-bottom)) !important; right: calc(14px + env(safe-area-inset-right)) !important; }
#savebar button, #mapbtn { min-height: 44px; padding: 2px 10px; }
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
