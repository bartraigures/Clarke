// Choosing a docking port (owner, 2026-12-14: "an interface where you choose a
// free docking port from a menu that shows them all"). DOM-free.
//
// Every port of a station (or carrier) as the Port menu lists it: its name,
// whether it is free or who holds it (an NPC ship from the harbour,
// sim/harbour.ts via nearfield.ts portStates; one of your own ships; held for
// you), where on the station it is (face or end), whether it faces her now
// (near side) or away (far side), how far off it is, and whether it fits her
// class (a barque takes only a carrier's great berths). Choosing one books it
// through the harbour (NearField.bookPort) so NPC traffic is not given it; the
// docking autopilot (DockPilot's port) and the Go to arrival then fly to it.
import type { Vec3 } from './kepler';
import type { Body } from './system';
import { stationPorts } from './docking';
import { layout, toStation } from './collision';
import { isCarrier } from './carrier';
import type { PortState } from './nearfield';

/** Which way a port faces from where she is: toward her, away, or edge-on. */
export type PortSide = 'near' | 'far' | 'side-on';

/** One line of the Port menu. */
export interface PortRow {
  /** Index into stationPorts(station). */
  index: number;
  /** The station's name for it, such as 07 (a carrier's great berths G25...). */
  name: string;
  state: 'free' | 'taken' | 'reserved' | 'cramped' | 'yours' | 'booked' | 'docked' | 'too small';
  /** Who holds it: an NPC ship ("brig Marigold") or one of your ships by name. */
  by: string | null;
  /** NPC: from when and until when she holds it, s (game time). */
  from: number;
  until: number;
  /** Face or end of the station. */
  where: string;
  side: PortSide;
  /** From her centre to the port, m. */
  range: number;
  /** Her class may use it (size rules: a carrier's ordinary berths are too small for a barque). */
  fits: boolean;
  /** Can be chosen now. */
  ok: boolean;
}

const clock = (x: number, y: number) => {
  const h = Math.round((Math.atan2(x, y) * 6) / Math.PI);
  return `${((h + 11) % 12) + 1} o'clock`;
};

/** Where port k is on the station: a drum's face and clock position, a spine's end, side and bay, a carrier's frame along the truss. */
export function portPlace(station: Body, k: number): string {
  const ports = stationPorts(station);
  const p = ports[k];
  if (!p) return '';
  const L = toStation(p.pos);
  if (isCarrier(station)) return `${p.great ? 'great berth, ' : ''}${Math.round(Math.abs(L.z)).toLocaleString('en')} m along the truss, ${clock(L.x, L.y)}`;
  if (layout(station).design === 'drum') return `face ${L.z > 0 ? 'A' : 'B'}, ${clock(L.x, L.y)}`;
  // Spine: five bays down each of the four sides at each end (sim/docking.ts stationPorts).
  const end = L.z > 0 ? 'A' : 'B';
  const A = toStation(p.axis);
  const side = Math.abs(A.x) > Math.abs(A.y) ? (A.x > 0 ? 1 : 3) : (A.y > 0 ? 2 : 4);
  const bay = (Math.floor(k / 4) % 5) + 1;
  return `end ${end}, side ${side}, bay ${bay} of 5 from the middle`;
}

/**
 * Which side of the station port k is on from her: near (it faces her), far
 * (it faces away: she must go round) or side-on. `rel`: her position from the
 * station's centre, system axes, m.
 */
export function portSide(station: Body, k: number, rel: Vec3): PortSide {
  const p = stationPorts(station)[k];
  if (!p) return 'side-on';
  const dx = rel.x - p.pos.x, dy = rel.y - p.pos.y, dz = rel.z - p.pos.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  const c = (dx * p.axis.x + dy * p.axis.y + dz * p.axis.z) / d;
  return c > 0.25 ? 'near' : c < -0.25 ? 'far' : 'side-on';
}

export interface PortRowsInput {
  station: Body;
  /** Her position from the station's centre, system axes, m. */
  rel: Vec3;
  /** The harbour's view of each port (NearField.portStates), or null where there is no harbour (carriers, other stars). */
  states: readonly PortState[] | null;
  /** Ports where your own ships lie docked: port index to ship name. */
  own: ReadonlyMap<number, string>;
  /** Her class takes only great berths (a barque at a carrier). */
  greatOnly: boolean;
  /** The port booked for her here, if any; the port she is docked at here, if any. */
  booked: number | null;
  docked: number | null;
}

/** Every port of the station, in its own order, with how it stands for her. */
export function portRows(i: PortRowsInput): PortRow[] {
  const ports = stationPorts(i.station);
  return ports.map((p, k) => {
    const s = i.states?.[k];
    const fits = !(i.greatOnly && p.great === false);
    const dx = i.rel.x - p.pos.x, dy = i.rel.y - p.pos.y, dz = i.rel.z - p.pos.z;
    let state: PortRow['state'] = 'free', by: string | null = null;
    if (k === i.docked) state = 'docked';
    else if (k === i.booked) state = 'booked';
    else if (i.own.has(k)) { state = 'yours'; by = i.own.get(k)!; }
    else if (s && s.state === 'held') state = 'booked'; // (held for her by the autopilot)
    else if (s && s.state !== 'free') { state = s.state as 'taken' | 'reserved' | 'cramped'; by = s.by; }
    else if (!fits) state = 'too small';
    return {
      index: k, name: p.name ?? String(k + 1).padStart(2, '0'), state, by,
      from: s?.from ?? -Infinity, until: s?.until ?? Infinity,
      where: portPlace(i.station, k), side: portSide(i.station, k, i.rel), range: Math.hypot(dx, dy, dz),
      fits, ok: (state === 'free' || state === 'booked') && fits,
    };
  });
}

/** The nearest free port that fits (what "Nearest free (auto)" would pick, before the harbour's own room checks). */
export function nearestFree(rows: readonly PortRow[]): PortRow | null {
  let best: PortRow | null = null;
  for (const r of rows) if (r.state === 'free' && r.fits && (!best || r.range < best.range)) best = r;
  return best;
}

const dist = (m: number) => (m < 1e4 ? `${Math.round(m).toLocaleString('en')} m` : `${(m / 1e3).toLocaleString('en', { maximumFractionDigits: 0 })} km`);
const mins = (s: number) => (s < 5400 ? `${Math.max(1, Math.round(s / 60))} min` : `${(s / 3600).toFixed(1)} h`);

/** In words, as a menu line: "port 07: free, face A, 2 o'clock, near side, 3.2 km". */
export function portRowText(r: PortRow, t: number): string {
  const what = r.state === 'free' ? 'free'
    : r.state === 'booked' ? 'booked for you'
    : r.state === 'docked' ? 'you are docked here'
    : r.state === 'yours' ? `your ${r.by}`
    : r.state === 'taken' ? `taken: ${r.by}${Number.isFinite(r.until) ? `, ${mins(r.until - t)} more` : ''}`
    : r.state === 'reserved' ? `reserved: ${r.by}, due in ${mins(r.from - t)}`
    : r.state === 'cramped' ? 'no room beside the ships next to it'
    : 'too small for her';
  // (near or far side only means something close by: from another world it changes long before she gets there)
  const side = r.range > 1e6 ? '' : r.side === 'side-on' ? ', side-on' : `, ${r.side} side`;
  return `port ${r.name}: ${what}, ${r.where}${side}, ${dist(r.range)}`;
}

/** A port by its name ("07", "G25") or number (7), or its index given as a number with `index`; null if none. */
export function findPort(station: Body, v: string | number): number | null {
  const ports = stationPorts(station);
  const want = String(v).trim().toUpperCase().replace(/^PORT\s*/, '');
  let k = ports.findIndex((p) => (p.name ?? '').toUpperCase() === want);
  if (k < 0 && /^\d+$/.test(want)) k = ports.findIndex((p) => Number((p.name ?? '').replace(/^G/, '')) === Number(want));
  return k >= 0 ? k : null;
}

/** What may end a booking: undocking from a station, a new Go to destination (docking on arrival or not), docking somewhere. */
export type BookingEvent<S> = { kind: 'undock'; from: S } | { kind: 'destination'; to: S | null; dock: boolean } | { kind: 'docked'; at: S };

/**
 * Does a port booked at station `booked` stand after this? Undocking from that
 * station, choosing another destination (or the same one without docking on
 * arrival), or docking there (it has done its work) let it go. Undocking from
 * another station keeps it: book the port at the next stop before leaving.
 */
export function bookingKept<S>(booked: S, e: BookingEvent<S>): boolean {
  if (e.kind === 'undock') return e.from !== booked;
  if (e.kind === 'docked') return e.at !== booked;
  return e.to === booked && e.dock;
}

/** The port the docking autopilot (DockPilot) is given at `station`: the one booked there, else what `auto` picks (the harbour's nearest free). */
export function dockPortFor<S>(booked: { station: S; port: number } | null, station: S, auto: () => number | null): number | null {
  return booked && booked.station === station ? booked.port : auto();
}
