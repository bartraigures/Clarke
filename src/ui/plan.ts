// The manoeuvre plan panel: place a node on the orbit, dial in a delta-v, read
// off where it takes you, then arm it and let the ship fly the burn.
import { apoapsis, periapsis, period, timeAtMeanAnomaly } from '../sim/kepler';
import { nodeMagnitude, type ManeuverNode, type Patch, type Ship } from '../sim/ship';
import { fmtDist, fmtDuration, fmtSpeed } from './format';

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
    const R = p.parent.def.radius;
    const shape = p.el.e < 1
      ? `Pe ${fmtDist(periapsis(p.el) - R)}  Ap ${fmtDist(apoapsis(p.el) - R)}  ${fmtDuration(period(p.el.a, p.parent.def.mu))}`
      : `Pe ${fmtDist(periapsis(p.el) - R)}  escape`;
    lines.push(`<b>${p.parent.def.name}</b>  ${shape}`);
    const eta = fmtDuration(p.t1 - now);
    if (p.end === 'enter') lines.push(`  → ${p.next!.def.name} encounter in ${eta}`);
    else if (p.end === 'exit') lines.push(`  → leaves ${p.parent.def.name} in ${eta}`);
    else if (p.end === 'impact') lines.push(`  <span class="warn">→ hits ${p.parent.def.name} in ${eta}</span>`);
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
}

/** One entry of the "Go to" menu. `label` is its full name; in the menu it shows as `text` under the heading `group`. */
export interface Destination {
  label: string; station: boolean; ports: boolean; defaultAltitudeKm: number; star?: boolean; surface?: boolean;
  /** Menu heading, the order of that heading among the others, and the order within it. */
  group?: string; rank?: number; pos?: number;
  /** What to show in the menu (the heading already says where it is). */
  text?: string;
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
  landing?: (what: 'pad' | 'here' | 'climb') => void;
  /** Near a small rock with the grapple fitted: offer to clamp on ('clamp'), or let go ('release'); null for neither. */
  grapple?: () => 'clamp' | 'release' | null;
  /** Clamp on at the nearer pole (the clamping autopilot), or let go. */
  grappleAct?: (what: 'clamp' | 'release') => void;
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
      <select id="plan-shape"><option value="c">Circular</option><option value="e">Elliptical</option></select>
      <input id="plan-alt" type="number" min="0" step="10" title="Height above the surface (the low point, if elliptical)"> km
    </div>
    <div class="row" data-for="ellipse"><label>High point</label>
      <input id="plan-ap" type="number" min="0" step="100" title="Height of the orbit's high point above the surface"> km
    </div>
    <div class="row" data-for="station"><label>On arrival</label>
      <select id="plan-hold" title="Dock: arrive this far off, then dock automatically. Hold: sit beside it, sharing its orbit. Circle: loop round it once per orbit, coming this close at the nearest and twice as far at the farthest">
        <option value="d">Dock, from</option><option value="h">Hold at</option><option value="c">Circle at</option></select>
      <input id="plan-standoff" type="number" min="0.2" step="0.5" value="2" title="Distance from its surface"> km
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
      <button data-act="climb" id="plan-climb" title="Lift off and climb to a round orbit above the peaks (3)">Climb to orbit</button>
    </div>
    <div class="row" data-for="grapple"><label>Rock</label>
      <button data-act="clampgo" id="plan-clamp" title="Come down nose first beside the nearer pole and clamp on with the grapple, to push the rock along its spin axis (5)">Clamp at pole</button>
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
      <div class="row" id="plan-push" title="Clamped to a rock, the pair can only be pushed one way: along her axis, which at a pole is the rock's spin axis. Set the Δv here; the buttons step by a share of the Δv the pair has left"><label>Push</label>
        <button data-push="-0.1">−10%</button><button data-push="-0.01">−1%</button>
        <input type="number" min="0" step="any" id="plan-pushdv" value="0"> m/s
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
  const standoffIn = el.querySelector<HTMLInputElement>('#plan-standoff')!;
  const holdSel = el.querySelector<HTMLSelectElement>('#plan-hold')!;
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
  /** Show the arrival options that suit the chosen destination. */
  const syncArrival = (reset: boolean) => {
    const d = hooks.destinations[Number(dest.value)];
    if (reset && !d.station) {
      altIn.value = String(d.defaultAltitudeKm);
      apIn.value = String(d.defaultAltitudeKm * 10);
    }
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
  };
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
    const altitude = Math.max(0, Number(altIn.value) || 0) * 1e3;
    return shape.value === 'e' ? { altitude, apoapsis: Math.max(altitude, (Number(apIn.value) || 0) * 1e3) } : { altitude };
  };
  const statusOut = el.querySelector<HTMLElement>('#plan-status')!;
  el.querySelector<HTMLButtonElement>('#plan-burn')!.addEventListener('click', () => {
    const way = el.querySelector<HTMLSelectElement>('#plan-way')!.value as 'ahead' | 'astern' | 'bow' | 'star';
    hooks.burn(Number(dest.value), way, Math.max(0, Number(el.querySelector<HTMLInputElement>('#plan-burndv')!.value) || 0));
  });

  const pushRow = el.querySelector<HTMLElement>('#plan-push')!;
  const pushIn = el.querySelector<HTMLInputElement>('#plan-pushdv')!;
  const axRows = [...el.querySelectorAll<HTMLElement>('[data-axrow]')];
  /** A push node's Δv: along the pair's push axis (src/sim/grapple.ts pushRule), never negative. */
  const setPush = (node: ManeuverNode, dv: number) => {
    const a = ship.pushReport()?.axis;
    if (!a) return;
    const m = Math.max(0, dv);
    node.inertial = { x: a.x * m, y: a.y * m, z: a.z * m };
  };
  const newNode = () => {
    if (ship.burn || ship.crashed || (ship.landed && !ship.clampedTo)) return;
    // Clamped to a rock: a push along her axis, all that the pair can do.
    ship.nodes = [ship.clampedTo ? { t: now() + 600, prograde: 0, normal: 0, radial: 0, inertial: { x: 0, y: 0, z: 0 }, push: true } : { t: now() + 600, prograde: 0, normal: 0, radial: 0 }];
    // A push starts at 1 m/s rather than nothing, so there is something to arm (a 0 m/s push cannot be armed).
    if (ship.clampedTo) setPush(ship.nodes[0], 1);
    ship.armed = false;
  };

  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b || ship.burn) return;
    const d = b.dataset;
    if (d.act === 'clampgo' || d.act === 'clamprel') return hooks.grappleAct?.(d.act === 'clampgo' ? 'clamp' : 'release');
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
      setPush(node, nodeMagnitude(node) + Number(d.push) * ship.dvLeft);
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

  let lastResult = 0;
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
      syncStar();
      const g = hooks.grapple?.() ?? null;
      show('landing', !!hooks.nearSurface?.() && g !== 'release');
      show('grapple', !!g);
      (el.querySelector('#plan-clamp') as HTMLElement).style.display = g === 'clamp' ? '' : 'none';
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
      pushRow.style.display = node.push ? '' : 'none';
      for (const r of axRows) r.style.display = node.push ? 'none' : '';
      if (node.push && document.activeElement !== pushIn) pushIn.value = String(+nodeMagnitude(node).toPrecision(4));
      const dv = ship.burn ? ship.burn.remaining : nodeMagnitude(node);
      const why = node.push && !ship.burn ? ship.pushRefusal() : null;
      dvOut.textContent = (node.push ? `Push on the rock along her axis; the pair has ${fmtSpeed(ship.dvLeft)} left${why ? `\nCannot push: ${why}` : ''}\n` : '') + (ship.burn
        ? `Δv remaining ${fmtSpeed(dv)}`
        : `Δv ${fmtSpeed(dv)}   burn ${fmtDuration(ship.burnDuration())}   ignition in ${fmtDuration(ship.burnStart() - t)}` +
          (ship.nodes.length > 1 ? `\nthen ${ship.nodes.length - 1} more burn${ship.nodes.length > 2 ? 's' : ''}, ${fmtSpeed(ship.nodes.slice(1).reduce((a, n) => a + nodeMagnitude(n), 0))}` : ''));
      // The readout is rewritten a few times a second, not every frame, and
      // sits in a fixed-height box, so nothing jumps about during a burn.
      const wall = performance.now();
      if (wall - lastResult > 250) {
        lastResult = wall;
        const planned = patches.filter((p) => p.planned);
        resultOut.innerHTML = planned.length ? describePatches(planned, t) : '';
      }
      armBtn.textContent = ship.armed ? 'Disarm' : 'Arm auto-burn';
      armBtn.classList.toggle('on', ship.armed);
    },
  };
}
