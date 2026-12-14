// What a ship "in port" is doing there (docs/npcs.md): one source of truth
// for every description of her (contacts, info, the Go button) and for where
// the autopilot meets her. Pure but for bringing a harbour up to date.
//
// The timetable (traffic.ts) says only that she is in port from her arrival
// to her sailing. At a station, the harbour (harbour.ts) decides where she is
// meanwhile, and her port track (porttrack.ts) flies it: straight in to a
// docking port, or out to a mooring in the roads to wait for one, or to lie
// there for her whole stay when none comes free. This reads the same
// allocation and track step that the near field draws (nearfield.ts), at any
// time: an active harbour as it stands (the near field keeps it up to date);
// any other brought up to that time (as portForPlayer does).
//
// Bases and workings: a pad or the hard standing; described as before.
import { LOOK, type Harbour, type Harbours, type Stay } from './harbour';
import { stepIndex, type Phase, type Step } from './porttrack';
import type { Port } from './legestimate';
import type { NpcShip, NpcWhere, Traffic } from './traffic';
import { vec3 } from './kepler';

export type InPortKind =
  /** At her docking port. */
  | 'docked'
  /** Lying at her mooring in the roads. */
  | 'moored'
  /** From the zone's edge (or her mooring) to her port: approach, lining up, final approach. */
  | 'approaching'
  /** Backing off her port. */
  | 'undocking'
  /** Out to her mooring (on arrival, or after working cargo). */
  | 'to moorings'
  /** Turning at the zone's edge on arrival. */
  | 'arriving'
  /** Out of the roads to the zone's edge, turning for her burn. */
  | 'leaving'
  /** A base or the workings (pads and hard standing). */
  | 'ground'
  /** Her harbour has no stay for her (should not happen): as the timetable says. */
  | 'unknown';

/** Why she lies at her mooring. */
export type MooredWhy = 'waiting' | 'no berth' | 'done';

export interface InPort {
  port: Port;
  kind: InPortKind;
  /** The port track's step ('moored', 'final approach', ...). */
  phase: Phase | '';
  /** Her docking port's name and index (given or to be given), or null. */
  berth: string | null;
  berthIdx: number;
  /** Her mooring (1-based), or null. */
  mooring: number | null;
  /** When she leaves her mooring for her port (waiting for a berth), or null. */
  callIn: number | null;
  /** Moored: waiting for a berth, no berth free for her stay, or cargo worked and waiting to sail. */
  why: MooredWhy | null;
  /** When she sails (the timetable's), s. */
  sails: number;
  /** Where she is bound when she sails, or null. */
  to: Port | null;
  /** The harbour and stay (stations), for the autopilot. */
  harbour: Harbour | null;
  stay: Stay | null;
  /** Her step index on the plan. */
  step: number;
}

/** The near field's harbours, if the near field is wired (nearfield.ts sets traffic.tracks to itself). */
export function harboursOf(traffic: Traffic): Harbours | null {
  const h = (traffic.tracks as { harbours?: Harbours } | null)?.harbours;
  return h ?? null;
}

/**
 * Port `id`'s harbour, decided as far as t: an active one as the near field
 * keeps it; any other brought up to t (not thrown away for a time a little
 * before its start, as light-time sightings ask for).
 */
export function harbourAt(hb: Harbours, id: string, t: number): Harbour {
  const h = hb.harbour(id);
  if (hb.active.has(id)) return h;
  if (!(h.start > -Infinity) || t > h.horizon + LOOK) h.restart(t);
  else if (t >= h.start) h.advance(t);
  return h;
}

const scratch = (traffic: Traffic): NpcWhere =>
  ({ frame: traffic.ports[0].body, r: vec3(), state: 'port', at: null, from: null, to: null, next: 0, burning: false, voyage: null });

/** Has the plan a docked step before step i? */
const dockedBefore = (plan: Step[], i: number) => plan.slice(0, i).some((s) => s.what === 'docked');

/** What ship s is doing in port at t, or null if she is not in port (or off her timetable). */
export function inPort(traffic: Traffic, hb: Harbours | null, s: NpcShip, t: number): InPort | null {
  if (traffic.loose && traffic.struck.size && traffic.isStruck(s, t)) return null;
  const w = traffic.whereRecord(s, t, scratch(traffic));
  if (w.state !== 'port' || !w.at) return null;
  const base: InPort = {
    port: w.at, kind: 'unknown', phase: '', berth: null, berthIdx: -1, mooring: null, callIn: null, why: null, sails: w.next, to: w.to, harbour: null, stay: null, step: -1,
  };
  if (w.at.kind !== 'station') return { ...base, kind: 'ground' };
  if (!hb) return base;
  let h = harbourAt(hb, w.at.id, t);
  let st = h.stayOf(s, t);
  if (!st && !hb.active.has(w.at.id) && t < h.start) { h.restart(t - 3600); h = hb.harbour(w.at.id); st = h.stayOf(s, t); }
  if (!st || !st.alloc) return base;
  const al = st.alloc, geo = h.geo!;
  const plan = h.planOf(st);
  const i = stepIndex(plan, t);
  const step = plan[i];
  const out: InPort = {
    ...base, harbour: h, stay: st, step: i, phase: step.what,
    berth: al.berth >= 0 ? geo.berths[al.berth].name : null, berthIdx: al.berth,
    mooring: al.mooring >= 0 ? al.mooring + 1 : null, callIn: al.callIn,
  };
  switch (step.what) {
    case 'docked': out.kind = 'docked'; break;
    case 'moored':
      out.kind = 'moored';
      out.why = al.callIn !== null && t < al.callIn ? 'waiting' : al.berth < 0 ? 'no berth' : 'done';
      break;
    case 'approach': case 'lining up': case 'final approach': case 'to a port': out.kind = 'approaching'; break;
    case 'undocking': out.kind = 'undocking'; break;
    case 'backing out': case 'leaving': case 'sailing': out.kind = 'leaving'; break;
    case 'to moorings': out.kind = 'to moorings'; break;
    case 'turning': out.kind = i === 0 ? 'arriving' : i === plan.length - 1 ? 'leaving' : dockedBefore(plan, i) ? 'to moorings' : 'arriving'; break;
    default: out.kind = 'unknown';
  }
  return out;
}

/** What she is doing, in a few words: for the contacts list, the Go button and messages. */
export function inPortShort(ip: InPort): string {
  const n = ip.port.name;
  const pn = ip.berth ? `, port ${ip.berth}` : '';
  switch (ip.kind) {
    case 'docked': return `docked at ${n}${pn}`;
    case 'moored': return `at moorings near ${n}`;
    case 'approaching': return `approaching ${n}${pn}`;
    case 'undocking': return `undocking from ${n}${pn}`;
    case 'to moorings': return `going to moorings near ${n}`;
    case 'arriving': return `arriving at ${n}`;
    case 'leaving': return `leaving ${n}`;
    case 'ground': return ip.port.kind === 'surface' ? `landed at ${n}` : `at the workings, ${n}`;
    default: return `in port at ${n}`;
  }
}

/**
 * The longer line: the mooring, and when she is called in or what she waits
 * for. `fmt` formats a duration from now, s.
 */
export function inPortLong(ip: InPort, now: number, fmt: (s: number) => string): string {
  const short = inPortShort(ip);
  const moor = ip.mooring !== null ? `mooring ${ip.mooring}` : '';
  const callIn = ip.callIn !== null && ip.berth ? `called in to port ${ip.berth} in ${fmt(Math.max(0, ip.callIn - now))}` : '';
  switch (ip.kind) {
    case 'moored':
      if (ip.why === 'waiting') return `${short} (${moor}), waiting for a berth, ${callIn}`;
      if (ip.why === 'no berth') return `${short} (${moor}), no berth free for her stay`;
      return `${short} (${moor}), cargo worked${ip.berth ? ` at port ${ip.berth}` : ''}`;
    case 'to moorings':
      return `${short}${moor ? ` (${moor})` : ''}${ip.callIn !== null && now < ip.callIn ? `, to wait for a berth, ${callIn}` : ''}`;
    case 'arriving':
      return `${short}${ip.berth && ip.callIn === null ? `, for port ${ip.berth}` : moor ? `, for ${moor}` : ''}`;
    default:
      return short;
  }
}

/** Is she in the roads (not at her port), where the autopilot meets her beside her rather than at the station? */
export const inRoads = (ip: InPort | null): boolean =>
  !!ip && (ip.kind === 'moored' || ip.kind === 'to moorings' || ip.kind === 'arriving' || ip.kind === 'undocking') && ip.mooring !== null;

/**
 * Her next spell lying still at her mooring from step i on, lasting past t:
 * when it starts and ends (she is called in, or leaves to sail). Null if none.
 */
export function mooredSpell(ip: InPort, t: number): { t0: number; t1: number } | null {
  if (!ip.harbour || !ip.stay) return null;
  const plan = ip.harbour.planOf(ip.stay);
  for (let k = Math.max(0, ip.step); k < plan.length; k++) {
    const s = plan[k];
    if (s.what === 'moored' && s.t1 > t) return { t0: s.t0, t1: s.t1 };
    // On her way in to a port first: no meeting at the mooring before she works cargo.
    if (s.what === 'docked') return null;
  }
  return null;
}
