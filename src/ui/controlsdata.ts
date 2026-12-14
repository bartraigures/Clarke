// The game's controls, in one table: the single source of truth for the
// controls popup (ui/controls.ts) and the touch button bar (ui/touch.ts).
// controlsdata.test.ts reads main.ts's key handler and fails if a key it
// handles is missing here.
//
// No DOM here: plain data and pure functions, so the choices are testable.

export type GroupId = 'camera' | 'time' | 'nav' | 'dock' | 'hand' | 'land' | 'wing' | 'rover' | 'phorcys' | 'mine' | 'fleet' | 'save' | 'map';

export interface ControlEntry {
  /** The keys, as `KeyboardEvent.key.toLowerCase()` (' ' is space). Empty for mouse or touch gestures. */
  keys: string[];
  /** What the key caps show, when not simply the keys (e.g. 'Shift+P', 'drag'). */
  caps?: string[];
  text: string;
}

export interface ControlGroup {
  id: GroupId;
  title: string;
  entries: ControlEntry[];
}

export const CONTROL_GROUPS: ControlGroup[] = [
  {
    id: 'camera',
    title: 'Camera and view',
    entries: [
      { keys: [], caps: ['drag'], text: 'look round (touch: one finger)' },
      { keys: [], caps: ['wheel'], text: 'zoom (touch: pinch)' },
      { keys: [], caps: ['click'], text: 'a label: focus on it; a star: its facts' },
      { keys: ['[', ']'], text: 'focus on the previous / next body' },
      { keys: ['c'], text: 'back to the ship' },
      { keys: ['o'], text: 'orbits on / off' },
      { keys: ['l'], text: 'star names: cycle' },
      { keys: ['v'], text: 'port view (out of the docking port)' },
      { keys: ['f'], text: 'floodlights' },
      { keys: ['f'], caps: ['Shift+F'], text: 'full screen on / off (iPhone: Share, Add to Home Screen)' },
      { keys: ['escape'], text: 'clear the selected star; close this panel' },
      { keys: ['?', '/'], text: 'this controls panel' },
    ],
  },
  {
    id: 'time',
    title: 'Time',
    entries: [
      { keys: [',', '.'], text: 'time warp down / up (also during burns)' },
      { keys: [' '], text: 'pause' },
    ],
  },
  {
    id: 'nav',
    title: 'Navigation and autopilot',
    entries: [
      { keys: [], caps: ['Go to'], text: 'autopilot panel (top right): pick a destination, then Go' },
      { keys: ['n'], text: 'new manoeuvre node (while clamped: a push along her axis)' },
    ],
  },
  {
    id: 'dock',
    title: 'Docking and stations',
    entries: [
      { keys: ['g'], text: 'dock automatically (within 20 km; a pinnace: her cradle first; a ship within 5 km nearer than any station: her port); again to cancel' },
      { keys: ['u'], text: 'undock (from a station, or from another ship)' },
      { keys: ['b'], text: 'station services: market, fuel, repairs, yard (docked or on a pad)' },
    ],
  },
  {
    id: 'hand',
    title: 'Hand flying',
    entries: [
      { keys: ['r'], text: 'hand control on / off (takes over from any autopilot)' },
      { keys: ['w', 's'], text: 'nose down / up' },
      { keys: ['a', 'd'], text: 'nose left / right' },
      { keys: ['q', 'e'], text: 'roll left / right' },
      { keys: ['i', 'k'], text: 'slide up / down' },
      { keys: ['j', 'l'], text: 'slide left / right' },
      { keys: ['h', 'n'], text: 'thrusters forward / back' },
      { keys: ['shift'], text: 'hold for fine control' },
      { keys: ['t'], text: 'attitude hold' },
      { keys: [';'], text: 'a tender: drive mode, torch or wet (hydrogen; the torch is held within 30 km of any station)' },
    ],
  },
  {
    id: 'land',
    title: 'Landing and surface',
    entries: [
      { keys: ['1'], text: 'land at a free pad (any of 1 2 3 again: autopilot off)' },
      { keys: ['2'], text: 'land here' },
      { keys: ['3'], text: 'climb to orbit' },
      { keys: ['=', '-', '+', '_'], caps: ['=', '-'], text: 'main drive throttle up / down (hand control; shift: fine)' },
      { keys: ['z'], text: 'main drive full' },
      { keys: ['x'], text: 'main drive cut' },
      { keys: ['y'], text: 'landing legs up / down' },
      { keys: ['u'], text: 'lift off (landed)' },
    ],
  },
  {
    id: 'wing',
    title: 'Flying a gig (winged craft, worlds with air)',
    entries: [
      { keys: ['w', 's'], caps: ['W', 'S'], text: 'gig: nose down / up (elevons); Shift: gently. Hovering: slide the hover point ahead / back' },
      { keys: ['a', 'd'], caps: ['A', 'D'], text: 'gig: rudder and nose wheel, left / right. Hovering: slide left / right' },
      { keys: ['q', 'e'], caps: ['Q', 'E'], text: 'gig: roll left / right' },
      { keys: ['=', '-'], caps: ['=', '-'], text: 'gig: throttle up / down a tenth (Shift: a fiftieth); from parked she starts to roll' },
      { keys: ['z', 'x'], caps: ['Z', 'X'], text: 'gig: full throttle / throttle closed' },
      { keys: ['h', 'n'], caps: ['H', 'N'], text: 'gig: nacelles forward / up, 15 degrees a press (Shift: 5); up, the lift fans hold her' },
      { keys: ['i', 'k'], caps: ['I', 'K'], text: 'gig: pitch trim nose up / down. Hovering: hover point up / down 5 m' },
      { keys: ['j', 'l'], caps: ['J', 'L'], text: 'gig: slats in / out a notch (out for take-off and landing)' },
      { keys: ['y'], caps: ['Y'], text: 'gig: gear up / down (it stays down with weight on the wheels)' },
      { keys: ['g'], caps: ['G'], text: 'gig: wheel brakes on / off (stopped, throttle closed: she parks)' },
      { keys: ['t'], caps: ['T'], text: 'gig: hold this height, speed and heading (cruise at high warp); again to let go. Any stick key takes her back' },
      { keys: ['2'], caps: ['2'], text: 'gig: hover on the fans (at speed: first slows to a hover over a point ahead); again: land straight down' },
      { keys: ['u'], caps: ['U'], text: 'gig, parked: lift off on her fans to 30 m' },
      { keys: ['c'], caps: ['C'], text: 'gig: chase camera behind her on / off' },
    ],
  },
  {
    id: 'rover',
    title: 'Rovers',
    entries: [
      { keys: ['0'], text: 'rover: drive one off the landed ship (or take the wheel of one out); driving: leave her, or drive aboard within 25 m' },
      { keys: ['w', 's'], caps: ['W', 'S'], text: 'driving: ahead / back (against her motion: brakes); Shift: gently' },
      { keys: ['a', 'd'], caps: ['A', 'D'], text: 'driving: steer left / right' },
      { keys: ['x'], caps: ['X'], text: 'driving: brakes' },
      { keys: ['g'], caps: ['G'], text: 'driving: drive back to the ship by herself; again to stop' },
      { keys: ['c'], caps: ['C'], text: 'driving: chase camera behind her' },
    ],
  },
  {
    id: 'phorcys',
    title: 'Under the ice: the bell and the Phorcys',
    entries: [
      { keys: [], caps: ['panel'], text: 'at a well head, the bell, the hall or the station: the under-the-ice panel (bell, yard, launch)' },
      { keys: ['u'], caps: ['U'], text: 'at the station or the moon-pool hall: launch your phorcys berthed there and take her helm' },
      { keys: ['w', 's'], caps: ['W', 'S'], text: 'at the helm: planes, dive / rise (at low speed the vertical thrusters pitch her)' },
      { keys: ['a', 'd'], caps: ['A', 'D'], text: 'at the helm: rudder, left / right (at low speed the tunnel thrusters turn her)' },
      { keys: ['=', '-'], caps: ['=', '-'], text: 'at the helm: throttle ahead / astern by a tenth (Shift: a fiftieth)' },
      { keys: ['x'], caps: ['X'], text: 'at the helm: all stop' },
      { keys: ['x'], caps: ['Shift+X'], text: 'at the helm: let go the drop weights (she rises; new ones at a yard)' },
      { keys: ['i', 'k'], caps: ['I', 'K'], text: 'at the helm: vertical thrusters, up / down' },
      { keys: ['j', 'l'], caps: ['J', 'L'], text: 'at the helm: tunnel thrusters, left / right' },
      { keys: ['q', 'e'], caps: ['Q', 'E'], text: 'at the helm: ballast, flood (heavier) / pump out (lighter)' },
      { keys: ['y'], caps: ['Y'], text: 'at the helm: trim to neutral here (the pump holds it)' },
      { keys: ['f'], caps: ['F'], text: 'at the helm: lamps, off / dim / full' },
      { keys: ['g'], caps: ['G'], text: 'at the helm: dock at the collar above her, or moor in the moon pool (within reach and slow)' },
      { keys: ['h'], caps: ['H'], text: 'at the helm: autopilot, return and dock (nearest free collar, else the moon pool); again to stop' },
      { keys: ['h'], caps: ['Shift+H'], text: 'at the helm: autopilot, home to the moon pool (up the shaft, nose first)' },
      { keys: ['t'], caps: ['T'], text: 'at the helm: autopilot, hold this depth, heading and speed; again to stop. Any helm key takes her back' },
      { keys: ['c'], caps: ['C'], text: 'at the helm: the camera behind her' },
      { keys: ['shift'], caps: ['Shift'], text: 'at the helm: hold for fine planes, rudder, thrusters and pump' },
    ],
  },
  {
    id: 'mine',
    title: 'Mining, grapple and rocks',
    entries: [
      { keys: ['4'], text: 'dig ore (landed, mining gear fitted); again to stop. A boulder: mine it away. A whaler in a ring\'s layer, mouth open: harvest ice' },
      { keys: ['5'], text: 'clamp nose-first at the nearer pole of a small rock (grapple fitted: it runs out first); ring pieces: take one; again to cancel' },
      { keys: ['5'], caps: ['Shift+5'], text: 'run the grapple out, or stow it along her shoulders (10 s; she docks only with it stowed)' },
      { keys: ['u'], text: 'let go of a clamped rock (the grapple then stows), or of a ship on the boarding clamp' },
      { keys: ['8'], text: 'deliver a clamped rock to the station beside it (within 5 km and 5 m/s)' },
    ],
  },
  {
    id: 'fleet',
    title: 'Fleet, contacts and weapons',
    entries: [
      { keys: ['6'], text: 'fleet panel: switch ship, buy, sell, hire, launch; rovers' },
      { keys: ['7'], text: 'contacts: other ships, as seen at light speed' },
      { keys: ['9'], text: 'weapons: target, part to aim at, fire (arms fitted); hail, clamp on, board' },
    ],
  },
  {
    id: 'save',
    title: 'Saving',
    entries: [
      { keys: ['p'], text: 'quick-save' },
      { keys: ['p'], caps: ['Shift+P'], text: 'quick-load' },
    ],
  },
  {
    id: 'map',
    title: 'Star map',
    entries: [
      { keys: ['m'], text: 'star map open / close (Esc closes too)' },
      { keys: [], caps: ['drag', 'wheel'], text: 'turn / zoom the map' },
      { keys: [], caps: ['click'], text: 'a star: select it; double-click: centre on it' },
      { keys: ['c'], text: 'centre on the selected star (map open)' },
      { keys: ['z'], text: 'centre on the ship (map open)' },
    ],
  },
];

/** What a key cap shows. */
export function capLabel(key: string): string {
  if (key === ' ') return 'Space';
  if (key === 'escape') return 'Esc';
  if (key === 'shift') return 'Shift';
  return key.length === 1 ? key.toUpperCase() : key;
}

/** The caps of an entry: its own, or one per key. */
export function entryCaps(e: ControlEntry): string[] {
  return e.caps ?? e.keys.map(capLabel);
}

/** Every key the table covers. */
export function tableKeys(): Set<string> {
  const s = new Set<string>();
  for (const g of CONTROL_GROUPS) for (const e of g.entries) for (const k of e.keys) s.add(k);
  return s;
}

/** What the ship is doing, for picking the groups and buttons that matter now. */
export interface ControlContext {
  mapOpen: boolean;
  docked: boolean;
  landed: boolean;
  /** Within 100 km of a landable surface (the landing readout is up). */
  nearSurface: boolean;
  /** A landing, climbing or clamping autopilot has her. */
  surfacePilot: boolean;
  /** A station within 20 km, same parent. */
  nearStation: boolean;
  /** The docking autopilot has her. */
  docking: boolean;
  handFlying: boolean;
  clamped: boolean;
  grapple: boolean;
  miningGear: boolean;
  /** A whaler at a ringed planet (her harvest, key 4). */
  harvest?: boolean;
  /** Flying between stars. */
  starFlight: boolean;
  fleetSize: number;
  /** Weapons fitted (sim/arms.ts: a laser, the coilgun, drones or point defence). */
  armed?: boolean;
  /** Driving a rover (sim/rovers.ts). */
  driving?: boolean;
  /** The flown ship is a gig (src/gigflight.ts); `gigFlying`: under way (not parked). */
  gig?: boolean;
  gigFlying?: boolean;
  /** A rover she can drive now: one in the landed ship's hold, or one out on this world. */
  rover?: boolean;
  /** At a phorcys's helm, under the ice (sim/undersea.ts). */
  phorcys?: boolean;
  /** Under the ice, not at a helm: in the bell, at the moon-pool hall or the under-ice station. */
  under?: boolean;
}

export const IDLE_CONTEXT: ControlContext = {
  mapOpen: false, docked: false, landed: false, nearSurface: false, surfacePilot: false, nearStation: false,
  docking: false, handFlying: false, clamped: false, grapple: false, miningGear: false, starFlight: false, fleetSize: 1,
};

const DEFAULT_ORDER: GroupId[] = ['camera', 'time', 'nav', 'dock', 'hand', 'land', 'wing', 'rover', 'phorcys', 'mine', 'fleet', 'save', 'map'];

/** The groups that matter most now, most relevant first (may be empty). */
export function relevantGroups(c: ControlContext): GroupId[] {
  const out: GroupId[] = [];
  const add = (...ids: GroupId[]) => { for (const id of ids) if (!out.includes(id)) out.push(id); };
  if (c.mapOpen) add('map');
  if (c.phorcys || c.under) add('phorcys');
  if (c.driving) add('rover');
  if (c.gig) add('wing', 'fleet');
  if (c.clamped) add('mine');
  if (c.landed) add('land', ...(c.miningGear ? (['mine'] as GroupId[]) : []), ...(c.rover ? (['rover'] as GroupId[]) : []));
  if (c.docked) add('dock', 'fleet');
  if (c.docking || (c.nearStation && !c.docked)) add('dock');
  if (c.handFlying) add('hand');
  if (c.nearSurface || c.surfacePilot) add('land');
  if (c.nearSurface && c.grapple) add('mine');
  if (c.handFlying && c.nearSurface) add('land');
  return out;
}

/** Every group, the relevant ones first, then the rest in the usual order. */
export function groupOrder(c: ControlContext): GroupId[] {
  const first = relevantGroups(c);
  return [...first, ...DEFAULT_ORDER.filter((id) => !first.includes(id))];
}

// ---------- touch buttons ----------

export interface TouchButton {
  /** Stable id (also the DOM data-id). */
  id: string;
  label: string;
  /** The key it presses (handled by main.ts exactly as from the keyboard). */
  key?: string;
  shift?: boolean;
  /** Held down while touched (hand-flying thrusters), not a single press. */
  hold?: boolean;
}

const B = (id: string, label: string, key?: string, more: Partial<TouchButton> = {}): TouchButton => ({ id, label, key, ...more });

/** The buttons for now: the common ones always, the rest by context. */
export function touchButtons(c: ControlContext): TouchButton[] {
  const time = [B('slower', '«', ','), B('pause', 'II', ' '), B('faster', '»', '.')];
  if (c.mapOpen) {
    return [...time, B('mapc', 'Centre', 'c'), B('mapz', 'Ship', 'z'), B('map', 'Close map', 'm'), B('help', '?', '?')];
  }
  if (c.phorcys) {
    // At a phorcys's helm: the pad (touchFlightPad) flies her; these set the throttle, dock, trim, lamps and the camera.
    return [...time, B('thr+', 'Thr +', '='), B('thr-', 'Thr -', '-'), B('allstop', 'Stop', 'x'), B('dock', 'Dock', 'g'), B('home', 'Home', 'h'), B('hold', 'Hold', 't'), B('trim', 'Trim', 'y'), B('lamps', 'Lamps', 'f'), B('chase', 'Behind', 'c'), B('save', 'Save', 'p'), B('help', '?', '?')];
  }
  if (c.under) {
    // In the bell, at the hall or the station: the panel has the bell and the yard; these launch and open the market.
    return [...time, B('launch', 'Launch', 'u'), B('services', 'Market', 'b'), B('save', 'Save', 'p'), B('help', '?', '?')];
  }
  if (c.driving) {
    // Driving a rover: the pad (touchFlightPad) drives her; these leave her, send her home, and put the camera behind her.
    return [...time, B('rover', 'Leave rover', '0'), B('home', 'Drive home', 'g'), B('chase', 'Behind', 'c'), B('fleet', 'Fleet', '6'), B('save', 'Save', 'p'), B('help', '?', '?')];
  }
  if (c.gig) {
    // A gig: the pad (touchFlightPad) flies her; these set the throttle, nacelles, slats, gear, brakes and holds.
    const g = [...time, B('thr+', 'Thr +', '='), B('thr-', 'Thr -', '-'), B('full', 'Full', 'z'), B('cut', 'Cut', 'x'),
      B('tilt-f', 'Fans fwd', 'h'), B('tilt-u', 'Fans up', 'n'), B('slats', 'Slats +', 'l'), B('slats-', 'Slats -', 'j'),
      B('gear', 'Gear', 'y'), B('brakes', 'Brakes', 'g'), B('hold', 'Hold', 't'), B('hover', c.gigFlying ? 'Hover / land' : 'Lift off', c.gigFlying ? '2' : 'u'),
      B('chase', 'Behind', 'c')];
    if (c.landed) g.push(B('services', 'Services', 'b'));
    return dedupe([...g, B('fleet', 'Fleet', '6'), B('map', 'Star map', 'm'), B('save', 'Save', 'p'), B('help', '?', '?')]);
  }
  const out: TouchButton[] = [...time, B('ship', 'Ship', 'c'), B('prev', '[', '['), B('next', ']', ']'), B('orbits', 'Orbits', 'o'), B('plan', 'Autopilot')];
  // Docking and stations.
  if (c.docked) out.push(B('services', 'Services', 'b'), B('undock', 'Undock', 'u'));
  else if (c.docking) out.push(B('dock', 'Stop dock', 'g'));
  else if (c.nearStation && !c.landed && !c.starFlight) out.push(B('dock', 'Dock', 'g'));
  // Landing and surface.
  if (c.landed) {
    out.push(B('liftoff', c.clamped ? 'Let go' : 'Lift off', 'u'));
    if (!c.clamped) out.push(B('services', 'Services', 'b'));
    if (c.miningGear || c.clamped) out.push(B('dig', 'Dig', '4'));
    if (c.rover && !c.clamped) out.push(B('rover', 'Rover', '0'));
    out.push(B('climb', 'To orbit', '3'));
  } else if (c.surfacePilot) {
    out.push(B('stopland', 'Autopilot off', '2'));
  } else if (c.nearSurface && !c.docked) {
    out.push(B('pad', 'Land pad', '1'), B('here', 'Land here', '2'), B('climb', 'To orbit', '3'), B('legs', 'Legs', 'y'));
    if (c.grapple) out.push(B('clamp', 'Clamp', '5'));
  }
  if (c.grapple && !c.docked && !c.clamped && !c.starFlight) out.push(B('grapple', 'Grapple', '5', { shift: true })); // out or stowed
  if (c.clamped && !c.landed) out.push(B('letgo', 'Let go', 'u'));
  if (c.clamped) out.push(B('deliver', 'Deliver', '8'));
  if (c.harvest && !c.landed && !c.docked) out.push(B('harvest', 'Harvest', '4')); // a whaler at a ringed planet
  // Hand flying: the switch always; the throttle while flying by hand.
  if (!c.docked && !c.starFlight) out.push(B('hand', c.handFlying ? 'Hand off' : 'Hand', 'r'));
  if (c.handFlying) out.push(B('full', 'Drive full', 'z'), B('cut', 'Cut', 'x'), B('thr+', 'Thr +', '='), B('thr-', 'Thr -', '-'), B('hold', 'Att hold', 't'));
  out.push(B('map', 'Star map', 'm'), B('contacts', 'Contacts', '7'));
  if (c.armed && !c.mapOpen) out.push(B('weapons', 'Weapons', '9'));
  if (c.fleetSize > 1 || c.docked) out.push(B('fleet', 'Fleet', '6'));
  out.push(B('save', 'Save', 'p'), B('full', '⛶', 'f', { shift: true }), B('help', '?', '?'));
  return dedupe(out);
}

/** The hand-flying pad: held while touched (thrusters and turning). Empty unless flying by hand. */
export function touchFlightPad(c: ControlContext): TouchButton[] {
  const H = (id: string, label: string, key: string) => B(id, label, key, { hold: true });
  if (c.phorcys && !c.mapOpen) {
    return [
      H('s-left', 'A left', 'a'), H('s-dive', 'W dive', 'w'), H('s-right', 'D right', 'd'),
      H('s-flood', 'Q flood', 'q'), H('s-rise', 'S rise', 's'), H('s-pump', 'E pump', 'e'),
      H('s-up', 'I up', 'i'), H('s-down', 'K down', 'k'), H('s-fine', 'Fine', 'shift'),
      H('s-port', 'J left', 'j'), H('s-stbd', 'L right', 'l'),
    ];
  }
  if (c.driving && !c.mapOpen) {
    return [H('r-left', 'A left', 'a'), H('r-ahead', 'W ahead', 'w'), H('r-right', 'D right', 'd'), H('r-brake', 'X brake', 'x'), H('r-back', 'S back', 's'), H('r-gentle', 'Gently', 'shift')];
  }
  if (c.gig && !c.mapOpen) {
    return [
      H('g-rolll', 'Q roll', 'q'), H('g-down', 'W nose dn', 'w'), H('g-rollr', 'E roll', 'e'),
      H('g-left', 'A left', 'a'), H('g-up', 'S nose up', 's'), H('g-right', 'D right', 'd'),
      H('g-gentle', 'Gently', 'shift'),
    ];
  }
  if (!c.handFlying || c.mapOpen) return [];
  return [
    H('roll-l', 'Q roll', 'q'), H('pitch-d', 'W nose dn', 'w'), H('roll-r', 'E roll', 'e'),
    H('yaw-l', 'A left', 'a'), H('pitch-u', 'S nose up', 's'), H('yaw-r', 'D right', 'd'),
    H('fwd', 'H fwd', 'h'), H('up', 'I up', 'i'), H('back', 'N back', 'n'),
    H('left', 'J left', 'j'), H('down', 'K down', 'k'), H('right', 'L right', 'l'),
  ];
}

function dedupe(list: TouchButton[]): TouchButton[] {
  const seen = new Set<string>();
  return list.filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true)));
}

// ---------- touch detection ----------

/**
 * Touch controls on or off: `?touch=1` / `?touch=0` force them; otherwise on for
 * iPhone, iPod and iPad (iPadOS reports itself as a Mac: MacIntel with a touch screen).
 */
export function detectTouch(ua: string, platform: string, maxTouchPoints: number, search: string): boolean {
  const q = new URLSearchParams(search).get('touch');
  if (q === '1' || q === 'on' || q === 'true') return true;
  if (q === '0' || q === 'off' || q === 'false') return false;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return platform === 'MacIntel' && maxTouchPoints > 1;
}

// ---------- first-sessions hint ----------

/** Sessions that show the "? controls" hint. */
export const HINT_SESSIONS = 3;

/** One more session: the new count, and whether the hint shows. A count at or past the limit stays put. */
export function hintSession(stored: string | null): { count: number; show: boolean } {
  const n = Math.max(0, Number.parseInt(stored ?? '0', 10) || 0);
  if (n >= HINT_SESSIONS) return { count: n, show: false };
  return { count: n + 1, show: true };
}
