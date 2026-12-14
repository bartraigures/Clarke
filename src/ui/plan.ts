// The manoeuvre plan panel: place a node on the orbit, dial in a delta-v, read
// off where it takes you, then arm it and let the ship fly the burn.
import { apoapsis, periapsis, period, timeAtMeanAnomaly } from '../sim/kepler';
import { nodeMagnitude, type ManeuverNode, type Patch, type Ship } from '../sim/ship';
import { PUSH_DIRS, PUSH_WINDOW, isPushDirName, pushWindow, type PushDirName } from '../sim/grapple';
import { PACKET_TANK, fullPropellant } from '../sim/trade';
import { fmtDist, fmtDuration, fmtSpeed } from './format';
import { airDip, airDipText } from '../sim/airsafe';
import { ringDip, ringDipText } from '../sim/ringsafe';
import { landerDv } from '../sim/loworbit';

type Axis = 'prograde' | 'normal' | 'radial';
const AXES: [Axis, string][] = [['prograde', 'Prograde'], ['normal', 'Normal'], ['radial', 'Radial']];

/** One line per leg: where it goes and what ends it. */
export function describePatches(patches: Patch[], now: number): string {
  const lines: string[] = [];
  for (const p of patches) {
    if (p.end === 'burn') {
      lines.push(`<b>${p.parent.def.name}</b>  under thrust for ${fmtDuration(p.t1 - p.t0)}`);
      continue;
    }
    if (p.end === 'aero') {
      lines.push(`<b>${p.parent.def.name}</b>  through the air for ${fmtDuration(p.t1 - p.t0)}`);
      continue;
    }
    const R = p.parent.def.radius;
    const shape = p.el.e < 1
      ? `Pe ${fmtDist(periapsis(p.el) - R)}  Ap ${fmtDist(apoapsis(p.el) - R)}  ${fmtDuration(period(p.el.a, p.parent.def.mu))}`
      : `Pe ${fmtDist(periapsis(p.el) - R)}  escape`;
    lines.push(`<b>${p.parent.def.name}</b>  ${shape}`);
    const eta = fmtDuration(p.t1 - now);
    if (p.end === 'enter') lines.push(`  → ${p.next!.def.name} encounter in ${eta}`);
    else if (p.end === 'exit') lines.push(`  → leaves ${p.parent.def.name} in ${eta}`);
    else if (p.end === 'impact') lines.push(`  <span class="warn">→ ${p.t1 === p.t0 ? 'down (or lost) on' : 'hits'} ${p.parent.def.name} in ${eta}</span>`);
    else if (p.end === 'air') lines.push(`  → into the air of ${p.parent.def.name} in ${eta}`);
  }
  return lines.join('\n');
}

/** How to finish: an orbit (heights in m; apoapsis omitted for circular) or a distance from a station, m. */
export interface ArrivalChoice {
  altitude?: number;
  apoapsis?: number;
  standoff?: number;
  /** At a station or small body: loop round it at that distance instead of sitting beside it. */
  circle?: boolean;
  /** Go on to dock, where the destination has ports. */
  dock?: boolean;
  /** Go on down to a free pad of this surface site (src/sim/surface.ts SITES), from the orbit asked for. */
  land?: string;
  /** Going to one of your own ships: her fleet id (src/sim/rendezvous.ts). The destination is where she is. */
  ship?: string;
  /** Go on down to this point, degrees (beside one of your ships standing on the ground), from the orbit asked for. */
  landAt?: { lat: number; lon: number };
  /** Arrive by then at the latest, s (another ship, whose path leaves her orbit then: src/sim/npcmeet.ts). */
  by?: number;
  /** At a ringed planet: a circular orbit in the ring plane, moving with the ring, this far from its centre, m (src/sim/ringorbit.ts). */
  ring?: number;
  /**
   * At a planet or moon: line the orbit up so its ground track passes over
   * this point (src/sim/overfly.ts), degrees. `incl` 'polar' asks for a polar
   * orbit; `landing` times it for a lander's descent (src/main.ts works out whose).
   */
  overfly?: { name: string; lat: number; lon: number; incl: 'match' | 'polar'; pick?: 'auto' | 'cheapest' | 'soonest'; landing: boolean; site?: string; aimEarly?: (ship: Ship) => number };
}

/** One entry of the "Go to" menu. `label` is its full name; in the menu it shows as `text` under the heading `group`. */
export interface Destination {
  label: string; station: boolean; ports: boolean; defaultAltitudeKm: number; star?: boolean; surface?: boolean;
  /** Menu heading, the order of that heading among the others, and the order within it. */
  group?: string; rank?: number; pos?: number;
  /** What to show in the menu (the heading already says where it is). */
  text?: string;
  /** One of your own ships: the stand-off offered (km), in place of a station's 2. */
  standoffKm?: number;
  /** A ringed planet: the named places in its rings (radius from its centre, km), for the ring orbit. */
  rings?: { name: string; km: number }[];
  /** A planet or moon: its lowest safe orbit (sim/loworbit.ts), the floor the autopilot keeps. Asked for only when shown (the first ask samples the world's relief). */
  low?: () => LowestChoice;
  /** A planet or moon: the bases and other places on it to pass over (src/sim/overfly.ts), degrees. */
  sites?: () => { id: string; name: string; lat: number; lon: number }[];
}

/** The lowest safe orbit at a destination, as the panel shows it. */
export interface LowestChoice {
  /** Lowest safe height, whole km rounded up (sim/loworbit.ts lowestOrbitKm). */
  km: number;
  /** What sets it: the air (its top plus margin) or the ground (highest peaks plus margin). */
  by: 'air' | 'peaks';
  /** The world's mu (m^3/s^2) and radius (m), for a lander's delta-v. */
  mu: number;
  radius: number;
  /** In plain words, where an orbit that low meets the world's rings (none: no rings). */
  rings?: string;
  /** A ringed world: the lowest orbit outside its rings, whole km (sim/ringsafe.ts; the autopilot's default parking orbit there). */
  ringClearKm?: number;
  /** A ringed world: the heights its rings are kept clear between, whole km (sim/ringsafe.ts keep-out band). */
  ringBandKm?: [number, number];
}

/** Ideal delta-v (m/s) for a lander from a circular orbit at height h (m) down to rest on the ground; the climb back is the same. */
const landerDvAt = (low: LowestChoice, h: number) => landerDv(low.mu, low.radius, low.radius + h);

/**
 * The line under the orbit height: below the lowest safe orbit, what the
 * autopilot will do instead; above it, roughly what a lander would save
 * each way from the lowest; and whether that low an orbit meets the rings.
 */
export function lowestNote(low: LowestChoice, typedKm: number): { text: string; warn: boolean } {
  const parts: string[] = [];
  let warn = false;
  const why = low.by === 'air' ? 'above the air' : 'above the highest peaks';
  if (typedKm < low.km) {
    warn = true;
    parts.push(`Below the lowest safe orbit (${low.km.toLocaleString('en')} km, ${why}): the autopilot will stop at ${low.km.toLocaleString('en')} km.`);
  } else {
    const save = landerDvAt(low, typedKm * 1e3) - landerDvAt(low, low.km * 1e3);
    if (save >= 5) {
      const each = low.by === 'air' ? 'on each climb back up' : 'each way';
      parts.push(`Lowest safe ${low.km.toLocaleString('en')} km (${why}): from there a lander needs about ${Math.round(save).toLocaleString('en')} m/s less ${each}.`);
    } else parts.push(`Lowest safe orbit (${why}).`);
  }
  if (low.rings) parts.push(low.rings);
  if (low.ringBandKm && low.ringClearKm !== undefined) {
    const [a, b] = low.ringBandKm, c = low.ringClearKm, k = (x: number) => `${x.toLocaleString('en')} km`;
    const h = Math.max(typedKm, low.km);
    if (h >= a && h <= b) {
      warn = true;
      parts.push(`Among the rings (kept clear from ${k(a)} to ${k(b)}): an orbit there crosses them twice a revolution at speed, so the autopilot will stop outside them, at ${k(c)}. (Ring orbit puts her in their plane, moving with the ice.)`);
    } else if (h < a) {
      parts.push(`Below the rings (kept clear from ${k(a)} to ${k(b)}): the autopilot parks outside them first (lowest safe outside the rings: ${k(c)}), then comes down burning where she crosses their plane, clear of the ice.`);
    } else parts.push(`Lowest safe outside the rings: ${k(c)}.`);
  }
  return { text: parts.join(' '), warn };
}

/** The Go to menu's entries for your own ships (sim/rendezvous.ts shipsToMeet), under their own heading. */
export function shipDestinations(ships: { name: string; cls: string; where: string; cradle: boolean }[]): Destination[] {
  return ships.map((s, k) => ({
    label: `${s.name} (your ${s.cls})`, station: true, ports: s.cradle, defaultAltitudeKm: 0, star: false, surface: false,
    group: 'Your ships', rank: 0.5, pos: k, text: `◆ ${s.name}, ${s.cls}: ${s.where}`, standoffKm: 0.3,
  }));
}
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** The menu's options, gathered under headings. Each option's value is still its place in the list. */
export function menuHtml(list: Destination[]): string {
  const order = list.map((_, i) => i).sort((a, b) => (list[a].rank ?? 0) - (list[b].rank ?? 0) || (list[a].pos ?? a) - (list[b].pos ?? b) || a - b);
  let html = '', open = '';
  for (const i of order) {
    const d = list[i], g = d.group ?? '';
    if (g !== open) {
      if (open) html += '</optgroup>';
      if (g) html += `<optgroup label="${esc(g).replace(/"/g, '&quot;')}">`;
      open = g;
    }
    html += `<option value="${i}">${esc(d.text ?? d.label)}</option>`;
  }
  return html + (open ? '</optgroup>' : '');
}

export interface PlanPanelHooks {
  now: () => number;
  /** Run time warp up to the next burn. */
  warpToBurn: () => void;
  /** The places the autopilot can be sent, in menu order. */
  destinations: Destination[];
  /** Engage the autopilot for destinations[index]. */
  setCourse: (index: number, mode: 'fast' | 'now' | 'cheapest', arrival: ArrivalChoice) => void;
  cancelCourse: () => void;
  /** Between stars: point one way and burn so many km/s. `index` is the menu entry chosen, for 'toward it'. */
  burn: (index: number, way: 'ahead' | 'astern' | 'bow' | 'star', dvKms: number) => void;
  /** For a star, Sol or Stop entry: what choosing it means right now, in plain words (HTML), and whether to offer the manual burn. */
  starAdvice?: (index: number) => { html: string; burn: boolean; canGo: boolean };
  /** Autopilot status line. */
  status: () => string;
  /** Low over a body with known ground, or standing on it: show the landing buttons. */
  nearSurface?: () => boolean;
  /** Landing autopilot: down on the nearest free pad, down below (on the ground track), or back up to orbit. */
  landing?: (what: 'pad' | 'here' | 'climb' | 'point', at?: { index: number; lat: number; lon: number; name: string }) => void;
  /** At a giant (deep air, no ground), in a ship built for it: offer the way down ('down', from orbit), the way up ('up', in its air), or both. Null: neither. */
  giant?: () => { down: boolean; up: boolean; station: string | null } | null;
  /** The free-air autopilot (src/sim/giantpilot.ts): down to `bar` on the torch or by aero entry, onto the giant's cloud station's deck, or back up to orbit. */
  giantAct?: (what: 'down' | 'up' | 'station', bar: number, way: 'torch' | 'aero') => void;
  /** Near a small rock with the grapple fitted: offer to clamp on ('clamp'), or let go ('release'); null for neither. */
  grapple?: () => 'clamp' | 'release' | null;
  /** Clamp on at the nearer pole or near the equator (the clamping autopilot), or let go. */
  grappleAct?: (what: 'clamp' | 'clampeq' | 'release') => void;
  /** Near a boulder field (src/sim/boulderfield.ts): the nearest boulders, as id and menu text; null or empty for none. */
  boulders?: () => { id: string; text: string }[] | null;
  /** Fly to that boulder and hold station beside it. */
  boulderGo?: (id: string) => void;
  /** What lining up over a point would take from where she is now (src/sim/overfly.ts), in plain words; '' when she is not round that body. */
  overflyPreview?: (index: number, arrival: ArrivalChoice) => string;
  /**
   * A station or carrier with ports (sim/portchoice.ts): the Port menu's lines (value: the port's index, text, choosable),
   * which one is chosen ('auto' for nearest free), and the auto line's text; null where there is no choice of port.
   */
  ports?: (index: number) => PortMenu | null;
  /** The Port menu was set: book that port (its index as a string) or go back to 'auto'. */
  choosePort?: (index: number, value: string) => void;
}

/** The Port menu (autopilot panel and docking display). */
export interface PortMenu {
  auto: string;
  rows: { value: string; text: string; ok: boolean }[];
  chosen: string;
}

/** The Port menu's options: auto first, then every port, taken ones disabled. */
export function portMenuHtml(m: PortMenu): string {
  const e = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<option value="auto">${e(m.auto)}</option>` + m.rows.map((r) => `<option value="${r.value}"${r.ok ? '' : ' disabled'}>${e(r.text)}</option>`).join('');
}

export function createPlanPanel(ship: Ship, hooks: PlanPanelHooks) {
  const { now, warpToBurn } = hooks;
  const el = document.getElementById('plan')!;
  const steps = [-100, -10, 10, 100];
  el.innerHTML = `
    <div class="row"><span class="title">AUTOPILOT</span></div>
    <div class="row"><label>Go to</label>
      <select id="plan-dest">${menuHtml(hooks.destinations)}</select>
    </div>
    <div class="row" data-for="orbit"><label>Orbit</label>
      <select id="plan-shape"><option value="c">Circular</option><option value="e">Elliptical</option><option value="r" title="A circular orbit in the ring plane, moving with the ring pieces, a few tens of metres from the plane: drift among them and take them with the grapple (5)">Ring orbit</option></select>
      <span id="plan-altbox"><input id="plan-alt" type="number" min="0" step="10" title="Height above the surface (the low point, if elliptical)"> km
        <button id="plan-low" title="Use the lowest safe orbit: above the highest peaks, or above the air with the margin the autopilot keeps. Park a big ship there and her landers spend less going down and back up"></button></span>
    </div>
    <div class="out" data-for="lownote" id="plan-lownote" style="white-space:normal;line-height:1.4;margin:0 0 4px"></div>
    <div class="row" data-for="overfly"><label>Pass over</label>
      <select id="plan-over" title="Line the orbit up so its ground track passes over this place: a plane change at a node, timed so the turning world brings it under her. Line up a big ship before releasing a lander, so the lander spends nothing turning its own orbit"><option value="">anywhere</option></select>
      <select id="plan-overincl" title="Nearest: the inclination nearest her own that reaches the place's latitude. Polar: over the poles (passes over everything in time, at a higher price)"><option value="match">nearest</option><option value="polar">polar</option></select>
      <select id="plan-overpick" title="Which pass. Best: the cheapest (Δv, plus about 1 m/s for each hour of waiting) if it comes within a day, else the soonest. Cheapest: wait as long as it pays. Soonest: the least Δv among the passes in the next turn of the world plus two orbits (a day at most)"><option value="auto">best</option><option value="cheapest">cheapest</option><option value="soonest">soonest</option></select>
    </div>
    <div class="row" data-for="overpt"><label>Point</label>
      <input id="plan-overlat" type="number" min="-90" max="90" step="0.1" value="0" title="Latitude, degrees north (negative: south)"> °N
      <input id="plan-overlon" type="number" min="-180" max="360" step="0.1" value="0" title="Longitude, degrees east"> °E
    </div>
    <div class="row" data-for="overland"><label></label>
      <label style="width:auto" title="Time the line-up for a landing rather than the overflight: the descent starts braking short of the place while the world turns on, so the plane is set for where the place is then. For the lander on her cradle, or for her own descent"><input type="checkbox" id="plan-overland"> time it for a landing</label>
    </div>
    <div class="out" data-for="overnote" id="plan-overnote" style="white-space:normal;line-height:1.4;margin:0 0 4px"></div>
    <div class="row" data-for="ring"><label>In the rings</label>
      <select id="plan-ringat" title="Where in the rings: the named places of the ring profile (the gaps hold only dust)"></select>
      <input id="plan-ringkm" type="number" min="0" step="10" title="Distance from the planet's centre, km"> km
    </div>
    <div class="row" data-for="ellipse"><label>High point</label>
      <input id="plan-ap" type="number" min="0" step="100" title="Height of the orbit's high point above the surface"> km
    </div>
    <div class="row" data-for="station"><label>On arrival</label>
      <select id="plan-hold" title="Dock: arrive this far off, then dock automatically (at one of your ships: a pinnace onto her cradle). Hold: sit beside it, sharing its orbit. Circle: loop round it once per orbit, coming this close at the nearest and twice as far at the farthest">
        <option value="d">Dock, from</option><option value="h">Hold at</option><option value="c">Circle at</option></select>
      <input id="plan-standoff" type="number" min="0.2" step="0.1" value="2" title="Distance from its surface (from her hull, for one of your ships)"> km
    </div>
    <div class="row" data-for="port"><label>Port</label>
      <select id="plan-port" style="max-width:250px" title="Which docking port to use. Nearest free (auto): the nearest port no ship holds when she comes to dock. Choosing one books it now, so no other ship is given it; taken ports are listed but cannot be chosen"><option value="auto">Nearest free (auto)</option></select>
    </div>
    <div class="row" data-for="surface"><label>On arrival</label>
      <span title="The autopilot flies to a 50 km orbit over the equator, then down on a free pad">50 km orbit, then down on a free pad</span>
    </div>
    <div class="out" data-for="staradvice" id="plan-staradvice" style="white-space:normal;line-height:1.45;margin:4px 0"></div>
    <div class="row" id="plan-go-row"><label id="plan-go-label">Fly there</label>
      <button data-act="fast" id="plan-fast" title="Burn all the way: thrust, flip, brake. Days, but heavy on propellant">Fast</button>
      <button data-act="go" id="plan-econ" title="Coasting transfer leaving now. Months, nearly free">Economy</button>
      <button data-act="cheap" id="plan-cheap" title="Coasting transfer, waiting for the cheapest launch window">Wait for window</button>
    </div>
    <div class="row" data-for="starburn"><label>Manual burn</label>
      <select id="plan-way" title="A manual burn instead of a full course: she turns this way, changes speed by this much, then coasts. No braking at the far end">
        <option value="star">toward the destination</option><option value="ahead">forwards (speed up)</option><option value="astern">backwards (slow down)</option><option value="bow">the way she points now</option></select>
      <input id="plan-burndv" type="number" min="0" step="100" value="1000" title="Change of speed, km/s"> km/s
      <button id="plan-burn">Burn</button>
    </div>
    <div class="row" data-for="landing"><label>Surface</label>
      <button data-act="landpad" id="plan-land-pad" title="Land on the nearest free pad of a base on this body (1)">Land at pad</button>
      <button data-act="landhere" id="plan-land-here" title="Land on the ground track ahead, or below if hovering (2)">Land here</button>
      <button data-act="landpoint" id="plan-land-point" title="Land on the point chosen under Pass over (a base or latitude and longitude), timed from the line-up when she has one">Land at point</button>
      <button data-act="climb" id="plan-climb" title="Lift off and climb to a round orbit above the peaks (3)">Climb to orbit</button>
    </div>
    <div class="row" data-for="giant"><label>Clouds</label>
      <span id="plan-giantdown">
        <input id="plan-giantbar" type="number" min="0.05" max="20" step="0.1" value="1.2" style="width:4em" title="The pressure level to go down to and hover at, bar (a cloud station floats at 1.2). Mind her crush depth"> bar
        <select id="plan-giantway" title="Torch: braked on the drive the whole way down (about 4.5 t of water from the low port, no heating to speak of). Aero: a short burn into the air, then braked by the air on her lift and ablative base (some ablator, under half a tonne of water, loads up to about 6 g), the drive for the last of it"><option value="torch">on the torch</option><option value="aero">aero entry</option></select>
        <button data-act="giantdown" title="Back away from any station, then down to that level ahead of her, and hover there (the drive holds her: water or hydrogen burns all the while). Cancel, or r, stops it">Descend</button>
      </span>
      <button data-act="giantstation" id="plan-giantstation" title="Down onto the cloud station's landing deck (1): she waits on her orbit for the station to come round under her descent, goes down on the torch to a gate 35 km over her landing spot, then falls with the drive off and lands on a wet burn (about 130 t of hydrogen)">Land at station</button>
      <button data-act="giantup" id="plan-giantup" title="Up out of the air to an orbit 600 km under the low port, from which Go to meets the port (3)">Climb to orbit</button>
    </div>
    <div class="row" data-for="boulders"><label>Boulders</label>
      <select id="plan-boulder" title="The nearest loose boulders: type (C carbon-rich, S stony, M metal), mass and distance"></select>
      <button data-act="bgo" id="plan-bgo" title="Hop over to it and hold station a few hundred metres behind it on its orbit; then clamp on with the grapple (Rock row, or 5)">Go</button>
    </div>
    <div class="row" data-for="grapple"><label>Rock</label>
      <button data-act="clampgo" id="plan-clamp" title="Come down nose first beside the nearer pole and clamp on with the grapple, to push the rock along its spin axis (5)">Clamp at pole</button>
      <button data-act="clampeq" id="plan-clampeq" title="Come down nose first near the equator and clamp on, to push the rock across its spin axis (prograde, retrograde, radial) in pulses as it turns">Clamp at equator</button>
      <button data-act="clamprel" id="plan-release" title="Back the screws out and drift off the rock along her axis (u)">Let go</button>
    </div>
    <div class="out" id="plan-status"></div>
    <div class="row" style="margin-top:10px"><span class="title">MANOEUVRE PLAN</span>
      <button data-act="new">New node</button><button data-act="del">Clear</button></div>
    <div id="plan-body">
      <div class="row"><label>Burn</label><span id="plan-time"></span></div>
      <div class="row">
        <button data-t="-600">−10m</button><button data-t="-60">−1m</button><button data-t="-5">−5s</button>
        <button data-t="5">+5s</button><button data-t="60">+1m</button><button data-t="600">+10m</button>
        <button data-act="pe">At Pe</button><button data-act="ap">At Ap</button>
      </div>
      <div class="row" data-pushrow="1" title="Clamped to a rock, her drive pushes along her axis, which turns with the rock: it sweeps a cone round the spin axis (the equatorial plane, clamped at the equator; the axis itself, at a pole). The drive fires only while her nose is within the window of the way chosen. Each way shows the share of her thrust that goes that way while firing, and the share of the time she fires"><label>Push way</label>
        <select id="plan-pushdir"></select>
      </div>
      <div class="row" data-pushrow="1" title="The drive fires while her nose is within this many degrees of the way chosen, as the rock turns: narrower spends less propellant across the way, wider gets there sooner"><label>Window</label>
        ±<input type="number" min="${PUSH_WINDOW.min * 180 / Math.PI}" max="${PUSH_WINDOW.max * 180 / Math.PI}" step="5" id="plan-pushwin" value="${PUSH_WINDOW.def * 180 / Math.PI}"> °
      </div>
      <div class="row" id="plan-push" data-pushrow="1" title="The Δv the pair gets along the way chosen. The buttons step by a share of the Δv the pair has left"><label>Push</label>
        <button data-push="-0.1">−10%</button><button data-push="-0.01">−1%</button>
        <input type="number" min="0" step="any" id="plan-pushdv" value="1"> m/s
        <button data-push="0.01">+1%</button><button data-push="0.1">+10%</button>
      </div>
      ${AXES.map(([ax, name]) => `
        <div class="row" data-axrow="1"><label>${name}</label>
          ${steps.slice(0, 2).map((d) => `<button data-ax="${ax}" data-d="${d}">${d}</button>`).join('')}
          <input type="number" step="1" data-ax="${ax}" value="0">
          ${steps.slice(2).map((d) => `<button data-ax="${ax}" data-d="${d}">+${d}</button>`).join('')}
        </div>`).join('')}
      <div class="out" id="plan-dv"></div>
      <div class="out" id="plan-result"></div>
      <div class="row" style="margin-top:8px">
        <button data-act="arm" id="plan-arm">Arm auto-burn</button>
        <button data-act="warp">Arm and warp to burn</button>
      </div>
    </div>`;

  const body = el.querySelector<HTMLElement>('#plan-body')!;
  const timeOut = el.querySelector<HTMLElement>('#plan-time')!;
  const dvOut = el.querySelector<HTMLElement>('#plan-dv')!;
  const resultOut = el.querySelector<HTMLElement>('#plan-result')!;
  const armBtn = el.querySelector<HTMLButtonElement>('#plan-arm')!;
  const inputs = [...el.querySelectorAll<HTMLInputElement>('input[data-ax]')];
  const dest = el.querySelector<HTMLSelectElement>('#plan-dest')!;
  const shape = el.querySelector<HTMLSelectElement>('#plan-shape')!;
  const altIn = el.querySelector<HTMLInputElement>('#plan-alt')!;
  const apIn = el.querySelector<HTMLInputElement>('#plan-ap')!;
  const lowBtn = el.querySelector<HTMLButtonElement>('#plan-low')!;
  const lowOut = el.querySelector<HTMLElement>('#plan-lownote')!;
  /** The lowest-orbit button and note for the chosen destination (hidden where there is none, or no orbit height to type). */
  const syncLow = () => {
    const d = hooks.destinations[Number(dest.value)];
    const low = d && !d.station && !d.star && !d.surface && shape.value !== 'r' ? d.low?.() : undefined;
    lowBtn.style.display = low ? '' : 'none';
    lowOut.style.display = low ? '' : 'none';
    if (!low) return;
    lowBtn.textContent = `lowest: ${low.km.toLocaleString('en')} km`;
    const n = lowestNote(low, Math.max(0, Number(altIn.value) || 0));
    lowOut.textContent = n.text;
    lowOut.classList.toggle('warn', n.warn);
  };
  lowBtn.addEventListener('click', () => {
    const low = hooks.destinations[Number(dest.value)]?.low?.();
    if (!low) return;
    altIn.value = String(low.km);
    if (shape.value === 'e' && Number(apIn.value) < low.km) apIn.value = String(low.km);
    syncLow();
  });
  altIn.addEventListener('input', syncLow);
  const standoffIn = el.querySelector<HTMLInputElement>('#plan-standoff')!;
  const ringAt = el.querySelector<HTMLSelectElement>('#plan-ringat')!;
  const ringKm = el.querySelector<HTMLInputElement>('#plan-ringkm')!;
  const ringOpt = shape.querySelector<HTMLOptionElement>('option[value="r"]')!;
  ringAt.addEventListener('change', () => { if (ringAt.value) ringKm.value = ringAt.value; });
  ringKm.addEventListener('input', () => {
    const d = hooks.destinations[Number(dest.value)];
    ringAt.value = d?.rings?.some((p) => String(p.km) === ringKm.value) ? ringKm.value : '';
  });
  const holdSel = el.querySelector<HTMLSelectElement>('#plan-hold')!;
  const portSel = el.querySelector<HTMLSelectElement>('#plan-port')!;
  let portKey = '', portAt = 0, portsOn = false, built = false;
  /** The Port row: shown for a station with ports when docking on arrival; its lines kept fresh about once a second (not while open). */
  const syncPorts = (force = false) => {
    const i = Number(dest.value), d = hooks.destinations[i];
    const on = !!d && d.station && d.ports && holdSel.value === 'd' && !!hooks.ports;
    if (!on) { if (portsOn || force) show('port', false); portsOn = false; return; }
    const wall = performance.now();
    if (portsOn && !force && (wall - portAt < 1000 || document.activeElement === portSel)) return;
    portAt = wall;
    const m = hooks.ports!(i);
    show('port', !!m);
    portsOn = !!m;
    if (!m) return;
    const html = portMenuHtml(m);
    if (html !== portKey) { portKey = html; portSel.innerHTML = html; }
    if (portSel.value !== m.chosen) portSel.value = m.chosen;
  };
  portSel.addEventListener('change', () => {
    hooks.choosePort?.(Number(dest.value), portSel.value);
    syncPorts(true);
  });
  const overSel = el.querySelector<HTMLSelectElement>('#plan-over')!;
  const overIncl = el.querySelector<HTMLSelectElement>('#plan-overincl')!;
  const overPick = el.querySelector<HTMLSelectElement>('#plan-overpick')!;
  const overLat = el.querySelector<HTMLInputElement>('#plan-overlat')!;
  const overLon = el.querySelector<HTMLInputElement>('#plan-overlon')!;
  const overLand = el.querySelector<HTMLInputElement>('#plan-overland')!;
  const overNote = el.querySelector<HTMLElement>('#plan-overnote')!;
  let overSites: { id: string; name: string; lat: number; lon: number }[] = [];
  /** The place chosen to pass over, or undefined for none. */
  const overflyChoice = (): ArrivalChoice['overfly'] => {
    const v = overSel.value;
    if (!v) return undefined;
    const incl = overIncl.value === 'polar' ? 'polar' : 'match';
    const pick = overPick.value === 'cheapest' || overPick.value === 'soonest' ? overPick.value : 'auto';
    if (v === 'here') {
      const lat = Math.max(-90, Math.min(90, Number(overLat.value) || 0)), lon = Number(overLon.value) || 0;
      return { name: `${lat.toFixed(1)}°${lat >= 0 ? 'N' : 'S'} ${lon.toFixed(1)}°E`, lat, lon, incl, pick, landing: overLand.checked };
    }
    const st = overSites.find((x) => x.id === v);
    return st ? { name: st.name, lat: st.lat, lon: st.lon, incl, pick, landing: overLand.checked, site: st.id } : undefined;
  };
  let overNoteAt = 0;
  /** The line under the pass-over row: what it would take from here. */
  const syncOverNote = (force = false) => {
    const wall = performance.now();
    if (!force && wall - overNoteAt < 1000) return;
    overNoteAt = wall;
    const o = overflyChoice();
    const on = !!o && el.querySelector<HTMLElement>('[data-for="overfly"]')!.style.display !== 'none';
    const text = on && hooks.overflyPreview ? hooks.overflyPreview(Number(dest.value), arrivalChoice()) : '';
    overNote.style.display = text ? '' : 'none';
    if (overNote.textContent !== text) overNote.textContent = text;
  };
  const syncOver = (reset: boolean) => {
    const d = hooks.destinations[Number(dest.value)];
    const on = !!d && !d.station && !d.star && !d.surface && shape.value !== 'r' && !!d.sites;
    show('overfly', on);
    if (on && reset) {
      overSites = d.sites!();
      overSel.innerHTML = '<option value="">anywhere</option>' + overSites.map((x) => `<option value="${esc(x.id)}">${esc(x.name)} (${Math.abs(x.lat).toFixed(1)}°${x.lat >= 0 ? 'N' : 'S'})</option>`).join('') + '<option value="here">a point: latitude, longitude</option>';
      overSel.value = '';
    }
    show('overpt', on && overSel.value === 'here');
    show('overland', on && !!overSel.value);
    el.querySelector<HTMLElement>('#plan-land-point')!.style.display = on && overSel.value ? '' : 'none';
    syncOverNote(true);
  };
  for (const x of [overSel, overIncl, overPick, overLand]) x.addEventListener('change', () => syncOver(false));
  for (const x of [overLat, overLon]) x.addEventListener('input', () => syncOverNote(true));
  const show = (name: string, on: boolean) =>
    (el.querySelector<HTMLElement>(`[data-for="${name}"]`)!.style.display = on ? '' : 'none');
  /** A star, Sol or Stop is chosen: say in plain words what will happen, and offer only what can be done now. */
  const syncStar = () => {
    const i = Number(dest.value), d = hooks.destinations[i];
    if (!d?.star) return;
    const a = hooks.starAdvice?.(i) ?? { html: '', burn: true, canGo: true };
    const out = el.querySelector<HTMLElement>('#plan-staradvice')!;
    if (out.innerHTML !== a.html) out.innerHTML = a.html;
    el.querySelector<HTMLElement>('#plan-go-row')!.style.display = a.canGo ? '' : 'none';
    show('starburn', a.burn);
  };
  /** The stand-off box was last set for one of your own ships (0.3 km), not a station (2 km). */
  let shipStandoff = false;
  /** Show the arrival options that suit the chosen destination. */
  const syncArrival = (reset: boolean) => {
    const d = hooks.destinations[Number(dest.value)];
    if (reset && (d.standoffKm !== undefined || shipStandoff)) standoffIn.value = String(d.standoffKm ?? 2);
    if (reset) shipStandoff = d.standoffKm !== undefined;
    if (reset && !d.station) {
      altIn.value = String(d.defaultAltitudeKm);
      apIn.value = String(d.defaultAltitudeKm * 10);
    }
    // The ring orbit, offered only at a ringed planet.
    ringOpt.hidden = ringOpt.disabled = !d.rings;
    if (!d.rings && shape.value === 'r') shape.value = 'c';
    if (reset && d.rings) {
      ringAt.innerHTML = d.rings.map((p) => `<option value="${p.km}">${esc(p.name)} (${p.km.toLocaleString('en')} km)</option>`).join('') + '<option value="">as typed</option>';
      const cd = d.rings.find((p) => /Cassini/.test(p.name)) ?? d.rings[Math.floor(d.rings.length / 2)];
      ringAt.value = String(cd.km);
      ringKm.value = String(cd.km);
    }
    const ringOn = !!d.rings && shape.value === 'r' && !d.station && !d.star && !d.surface;
    show('ring', ringOn);
    el.querySelector<HTMLElement>('#plan-altbox')!.style.display = ringOn ? 'none' : '';
    show('orbit', !d.station && !d.star && !d.surface);
    show('surface', !!d.surface);
    show('starburn', false);
    show('staradvice', !!d.star);
    el.querySelector<HTMLElement>('#plan-cheap')!.style.display = d.star ? 'none' : '';
    el.querySelector<HTMLElement>('#plan-go-label')!.textContent = d.star ? 'Depart' : 'Fly there';
    if (d.star) syncStar();
    else el.querySelector<HTMLElement>('#plan-go-row')!.style.display = '';
    show('ellipse', !d.station && !d.star && !d.surface && shape.value === 'e');
    show('station', d.station);
    // Only a station with ports can be docked at.
    const dockOpt = holdSel.querySelector<HTMLOptionElement>('option[value="d"]')!;
    dockOpt.hidden = dockOpt.disabled = !d.ports;
    if (reset) holdSel.value = d.ports ? 'd' : 'h';
    portKey = '';
    if (built) syncPorts(true);
    else show('port', false);
    syncLow();
    syncOver(reset);
  };
  holdSel.addEventListener('change', () => syncArrival(false));
  dest.addEventListener('change', () => syncArrival(true));
  shape.addEventListener('change', () => syncArrival(false));
  syncArrival(true);
  const arrivalChoice = (): ArrivalChoice => {
    if (hooks.destinations[Number(dest.value)].surface) return { altitude: 50e3 };
    if (hooks.destinations[Number(dest.value)].station) {
      return {
        standoff: Math.max(200, (Number(standoffIn.value) || 2) * 1e3),
        circle: holdSel.value === 'c',
        dock: holdSel.value === 'd',
      };
    }
    if (shape.value === 'r') return { ring: Math.max(0, Number(ringKm.value) || 0) * 1e3 };
    const altitude = Math.max(0, Number(altIn.value) || 0) * 1e3;
    const overfly = overflyChoice();
    return { ...(shape.value === 'e' ? { altitude, apoapsis: Math.max(altitude, (Number(apIn.value) || 0) * 1e3) } : { altitude }), ...(overfly ? { overfly } : {}) };
  };
  const statusOut = el.querySelector<HTMLElement>('#plan-status')!;
  el.querySelector<HTMLButtonElement>('#plan-burn')!.addEventListener('click', () => {
    const way = el.querySelector<HTMLSelectElement>('#plan-way')!.value as 'ahead' | 'astern' | 'bow' | 'star';
    hooks.burn(Number(dest.value), way, Math.max(0, Number(el.querySelector<HTMLInputElement>('#plan-burndv')!.value) || 0));
  });

  const pushRows = [...el.querySelectorAll<HTMLElement>('[data-pushrow]')];
  const pushIn = el.querySelector<HTMLInputElement>('#plan-pushdv')!;
  const pushDir = el.querySelector<HTMLSelectElement>('#plan-pushdir')!;
  const pushWin = el.querySelector<HTMLInputElement>('#plan-pushwin')!;
  const axRows = [...el.querySelectorAll<HTMLElement>('[data-axrow]')];
  const DEG = Math.PI / 180;
  /**
   * A push node's Δv: the fixed direction its aim has on the pair's orbit at
   * the node's time (src/sim/grapple.ts pushDirection), times the Δv to give
   * the pair along it, never negative.
   */
  const setPush = (node: ManeuverNode, dv: number) => {
    const d = ship.pushTarget(node.aim ?? 'auto', node.t);
    if (!d) return;
    const m = Math.max(0, dv);
    node.inertial = { x: d.x * m, y: d.y * m, z: d.z * m };
  };
  /** The default way to push from where she is clamped: along the axis at a pole, else prograde. */
  const defaultAim = (): PushDirName => {
    const a = ship.pushAim.dir;
    if (isPushDirName(a)) return a;
    return ship.pushReport()?.polar ? 'axis' : 'prograde';
  };
  const newNode = () => {
    if (ship.burn || ship.crashed || (ship.landed && !ship.clampedTo)) return;
    // Clamped to a rock: a push of 1 m/s the way last chosen (or the natural one from where she is clamped).
    const t = now() + 600;
    if (ship.clampedTo) {
      const node: ManeuverNode = { t, prograde: 0, normal: 0, radial: 0, inertial: { x: 0, y: 0, z: 0 }, push: true, aim: defaultAim(), window: pushWindow(ship.pushAim.window) };
      setPush(node, 1);
      ship.nodes = [node];
    } else ship.nodes = [{ t, prograde: 0, normal: 0, radial: 0 }];
    ship.armed = false;
  };
  /** Propellant for `dvThrust` of thrust from the tanks as they stand, t: the rocket equation on the pair as it is now. */
  const tonnesFor = (dvThrust: number) => {
    const left = ship.propellant * fullPropellant(PACKET_TANK), ve = ship.exhaustVelocity;
    const share = -Math.expm1(-ship.dvLeft / ve);
    return share > 0 ? (left * -Math.expm1(-dvThrust / ve)) / share : Infinity;
  };
  let pushOptions = '';
  /** The way-to-push menu: each way with the share of thrust it gets from where she is clamped (or out of reach). */
  const syncPushDirs = (node: ManeuverNode) => {
    const polar = !!ship.pushReport()?.polar;
    const win = pushWindow(node.window);
    let html = '';
    for (const [key, name] of PUSH_DIRS) {
      if (key === 'axis' && !polar && node.aim !== 'axis') continue;
      const d = ship.pushTarget(key, node.t);
      const g = d ? ship.pushPlan({ ...node, aim: key, window: win, inertial: d }) : null;
      const note = !g ? '' : !g.ok ? ' (out of reach)' : g.always ? `: ${Math.round(g.efficiency * 100)}%, firing throughout` : `: ${Math.round(g.efficiency * 100)}% for ${Math.round(g.duty * 100)}% of the turn`;
      html += `<option value="${key}">${name}${note}</option>`;
    }
    if (html !== pushOptions) {
      pushOptions = html;
      pushDir.innerHTML = html;
    }
    if (document.activeElement !== pushDir) pushDir.value = node.aim ?? defaultAim();
    if (document.activeElement !== pushWin) pushWin.value = String(Math.round(win / DEG));
  };
  pushDir.addEventListener('change', () => {
    const node = ship.node;
    if (!isPushDirName(pushDir.value)) return;
    ship.pushAim = { ...ship.pushAim, dir: pushDir.value }; // the hand throttle follows the row
    if (!node?.push || ship.burn) return;
    node.aim = pushDir.value;
    setPush(node, nodeMagnitude(node));
  });
  pushWin.addEventListener('change', () => {
    const w = pushWindow((Number(pushWin.value) || PUSH_WINDOW.def / DEG) * DEG);
    ship.pushAim = { ...ship.pushAim, window: w };
    const node = ship.node;
    if (node?.push && !ship.burn) node.window = w;
  });

  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b || ship.burn) return;
    const d = b.dataset;
    if (d.act === 'bgo') return void (boulderSel.value && hooks.boulderGo?.(boulderSel.value));
    if (d.act === 'clampgo' || d.act === 'clampeq' || d.act === 'clamprel') return hooks.grappleAct?.(d.act === 'clampgo' ? 'clamp' : d.act === 'clampeq' ? 'clampeq' : 'release');
    if (d.act === 'giantdown' || d.act === 'giantup' || d.act === 'giantstation') {
      const bar = Math.max(0.05, Number(el.querySelector<HTMLInputElement>('#plan-giantbar')!.value) || 1.2);
      return hooks.giantAct?.(d.act === 'giantdown' ? 'down' : d.act === 'giantup' ? 'up' : 'station', bar, el.querySelector<HTMLSelectElement>('#plan-giantway')!.value as 'torch' | 'aero');
    }
    if (d.act === 'landpoint') {
      const o = overflyChoice();
      return o && hooks.landing?.('point', { index: Number(dest.value), lat: o.lat, lon: o.lon, name: o.name });
    }
    if (d.act === 'landpad' || d.act === 'landhere' || d.act === 'climb') {
      return hooks.landing?.(d.act === 'landpad' ? 'pad' : d.act === 'landhere' ? 'here' : 'climb');
    }
    if (d.act === 'fast' || d.act === 'go' || d.act === 'cheap') {
      return hooks.setCourse(Number(dest.value), d.act === 'fast' ? 'fast' : d.act === 'go' ? 'now' : 'cheapest', arrivalChoice());
    }
    if (d.act === 'new') {
      hooks.cancelCourse();
      return newNode();
    }
    if (d.act === 'del') {
      hooks.cancelCourse();
      ship.nodes = [];
      ship.armed = false;
      return;
    }
    const node = ship.node;
    if (!node) return;
    // Fixed-direction torch burns are the autopilot's; they are not hand-editable (a push on a rock is, in size and time).
    if (node.inertial && !node.push && (d.t || d.ax || d.act === 'pe' || d.act === 'ap')) return;
    if (d.push && node.push) {
      // (a share of what the tanks can give along this way: the thrust left times the share that goes along it, less the thrusters')
      const g = ship.pushPlan(node), over = ship.pushReport()?.overhead ?? 0;
      setPush(node, nodeMagnitude(node) + Number(d.push) * ship.dvLeft * Math.max(0, g?.efficiency ?? 1) / (1 + over));
    } else if (d.t) {
      node.t = Math.max(now() + 5, node.t + Number(d.t));
    } else if (d.act === 'pe' || d.act === 'ap') {
      const o = ship.flightOrbit();
      if (o.el.e < 1) node.t = timeAtMeanAnomaly(o.el, o.parent.def.mu, d.act === 'pe' ? 0 : Math.PI, now() + 5);
    } else if (d.ax && !node.push) {
      node[d.ax as Axis] += Number(d.d);
    } else if (d.act === 'arm') {
      ship.armed = !ship.armed && nodeMagnitude(node) > 0;
    } else if (d.act === 'warp' && nodeMagnitude(node) > 0) {
      ship.armed = true;
      warpToBurn();
    }
  });
  el.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    if (input === pushIn && ship.node?.push && !ship.burn) return setPush(ship.node, Number(input.value) || 0);
    if (ship.node && !ship.node.inertial && !ship.burn && input.dataset.ax) ship.node[input.dataset.ax as Axis] = Number(input.value) || 0;
  });
  // Typing in the panel must not trigger the game's keyboard shortcuts.
  el.addEventListener('keydown', (e) => e.stopPropagation());

  const boulderSel = el.querySelector('#plan-boulder') as HTMLSelectElement;
  let boulderKey = '';
  /** The boulders row: shown near a field, its list kept as it is while open. */
  const syncBoulders = () => {
    const list = hooks.boulders?.() ?? null;
    show('boulders', !!list?.length);
    if (!list?.length || document.activeElement === boulderSel) return;
    const key = list.map((b) => b.text).join('|');
    if (key === boulderKey) return;
    boulderKey = key;
    const was = boulderSel.value;
    boulderSel.innerHTML = list.map((b) => `<option value="${esc(b.id)}">${esc(b.text)}</option>`).join('');
    if (list.some((b) => b.id === was)) boulderSel.value = was;
  };
  let lastResult = 0;
  built = true;
  return {
    newNode,
    /** The list of places has changed (a new star system, say): rebuild the menu. */
    setDestinations(list: typeof hooks.destinations) {
      // Keep the same place chosen if it is still on the list.
      const was = hooks.destinations[Number(dest.value)]?.label;
      hooks.destinations = list;
      dest.innerHTML = menuHtml(list);
      const again = list.findIndex((d) => d.label === was);
      if (again >= 0) dest.value = String(again);
      dest.dispatchEvent(new Event('change'));
    },
    /** Call every frame with the current prediction. */
    refresh(patches: Patch[]) {
      statusOut.textContent = hooks.status();
      syncPorts();
      syncStar();
      syncOverNote();
      syncBoulders();
      const g = hooks.grapple?.() ?? null;
      show('landing', !!hooks.nearSurface?.() && g !== 'release');
      show('grapple', !!g);
      const gi = hooks.giant?.() ?? null;
      show('giant', !!gi);
      if (gi) {
        (el.querySelector('#plan-giantdown') as HTMLElement).style.display = gi.down ? '' : 'none';
        (el.querySelector('#plan-giantup') as HTMLElement).style.display = gi.up ? '' : 'none';
        const st = el.querySelector('#plan-giantstation') as HTMLElement;
        st.style.display = gi.station ? '' : 'none';
        if (gi.station) st.textContent = `Land at ${gi.station}`;
      }
      (el.querySelector('#plan-clamp') as HTMLElement).style.display = g === 'clamp' ? '' : 'none';
      (el.querySelector('#plan-clampeq') as HTMLElement).style.display = g === 'clamp' ? '' : 'none';
      (el.querySelector('#plan-release') as HTMLElement).style.display = g === 'release' ? '' : 'none';
      const node: ManeuverNode | null = ship.node;
      body.style.display = node ? '' : 'none';
      if (!node) return;
      const t = now();
      // Count down to ignition, which for a burn centred on its node comes half a burn early.
      const lead = node.t - ship.burnStart();
      timeOut.textContent = ship.burn
        ? 'burning'
        : `starts in ${fmtDuration(Math.max(0, ship.burnStart() - t))}` + (lead > 1 ? `  (node ${fmtDuration(lead)} later)` : '');
      for (const input of inputs) {
        if (document.activeElement !== input) input.value = String(Math.round(node[input.dataset.ax as Axis] * 10) / 10);
      }
      for (const r of pushRows) r.style.display = node.push ? '' : 'none';
      for (const r of axRows) r.style.display = node.push ? 'none' : '';
      let pushLine = '';
      if (node.push) {
        // Its direction follows its aim on the pair's orbit, at the node's time, until it lights.
        if (!ship.burn && node.aim) setPush(node, nodeMagnitude(node));
        syncPushDirs(node);
        if (document.activeElement !== pushIn) pushIn.value = String(+nodeMagnitude(node).toPrecision(4));
        const why = ship.burn ? null : ship.pushRefusal() ?? (() => { const g = ship.pushPlan(node); return g && !g.ok ? g.reason : null; })();
        const cost = why || ship.burn ? null : ship.pushCost(node);
        const over = ship.pushReport()?.overhead ?? 0;
        pushLine = `Push on the rock; the pair has ${fmtSpeed(ship.dvLeft)} left` + (why ? `\nCannot push: ${why}`
          : cost ? `\n${cost.windows ? `${cost.windows} window${cost.windows > 1 ? 's' : ''}, ` : 'firing throughout, '}${Math.round(cost.efficiency * 100)}% of the thrust along it, firing ${Math.round(cost.duty * 100)}% of the time\nburn ${fmtDuration(cost.span)}${cost.windows ? ` (after up to ${fmtDuration(cost.turn)} for a window)` : ''}   propellant ${tonnesFor(cost.firing * (1 + over)).toFixed(1)} t`
          : '') + '\n';
      }
      const dv = ship.burn ? ship.burn.remaining : nodeMagnitude(node);
      dvOut.textContent = pushLine + (ship.burn
        ? `Δv remaining ${fmtSpeed(dv)}`
        : `Δv ${fmtSpeed(dv)}   burn ${fmtDuration(ship.burnDuration())}   ignition in ${fmtDuration(ship.burnStart() - t)}` +
          (ship.nodes.length > 1 ? `\nthen ${ship.nodes.length - 1} more burn${ship.nodes.length > 2 ? 's' : ''}, ${fmtSpeed(ship.nodes.slice(1).reduce((a, n) => a + nodeMagnitude(n), 0))}` : ''));
      // The readout is rewritten a few times a second, not every frame, and
      // sits in a fixed-height box, so nothing jumps about during a burn.
      const wall = performance.now();
      if (wall - lastResult > 250) {
        lastResult = wall;
        const planned = patches.filter((p) => p.planned);
        // Any planned leg (the autopilot's or one dialled in by hand) that dips into a world's air: say so before it is flown.
        const dip = planned.length ? airDip(planned) : null;
        // And any that crosses a world's rings where the ice would harm her (sim/ringsafe.ts).
        const ring = planned.length ? ringDip(planned, { massKg: ship.airMass, hull: ship.hullSpheres }) : null;
        resultOut.innerHTML = (planned.length ? describePatches(planned, t) : '') +
          (dip ? `\n<span class="warn">Warning: ${esc(airDipText(dip))}, in ${fmtDuration(Math.max(0, dip.t - t))}</span>` : '') +
          (ring ? `\n<span class="warn">Warning: ${esc(ringDipText(ring))}, in ${fmtDuration(Math.max(0, ring.t - t))}</span>` : '');
      }
      armBtn.textContent = ship.armed ? 'Disarm' : 'Arm auto-burn';
      armBtn.classList.toggle('on', ship.armed);
    },
  };
}
