// Contacts (docs/npcs.md stage N3, the list part; no hailing yet): other
// ships as the flown ship sees them. Light is not instant: a ship 2 AU off is
// seen where she was 16 minutes ago. A sighting is her position at the
// retarded time t - tau, where tau is the light time from that position to
// the observer now:  |P(t - tau) - O(t)| = c tau,  solved by fixed-point
// iteration, which converges by a factor of v/c a step (three steps leave an
// error far under a metre). Her velocity, what she is doing, and whether her
// drive is burning are all as of that moment too.
//
// The whole fleet's present positions are cheap enough for a pre-pass a few
// times a second; only the ships that will be listed get the light-time
// solution (`contactList`).
import { vec3, type Vec3 } from './kepler';
import { stateIn } from './legestimate';
import type { Body } from './system';
import type { NpcShip, NpcWhere, Traffic } from './traffic';
import { harboursOf, inPort, type InPort } from './inport';

/** Speed of light, m/s. */
export const LIGHT = 299_792_458;

export interface Observer {
  /** System-frame position and velocity of the flown ship now. */
  p: Vec3;
  v: Vec3;
  /**
   * How far her sensors reach, m (sensorRange: a sound suite sees all of Sol;
   * a damaged one less, sim/damage.ts sensorFactor). A ship under drive is
   * seen BURN_SEEN times as far. Unset: no limit.
   */
  range?: number;
}

/** A sound sensor suite sees a coasting hull this far, m (all of Sol: no stealth in space). */
export const SENSOR_RANGE = 60 * 1.495978707e11;
/** A torch burning is seen this many times farther than a hull coasting. */
export const BURN_SEEN = 4;
/** Her sensors' reach for coasting ships, m, from their share left (damage.ts sensorFactor). */
export const sensorRange = (share: number): number => SENSOR_RANGE * Math.max(0, share);
/** Is a ship at distance d (burning or not) within the observer's reach? */
export const inReach = (obs: Observer, d: number, burning: boolean): boolean =>
  obs.range === undefined || d <= obs.range * (burning ? BURN_SEEN : 1);

export interface Sighting {
  ship: NpcShip;
  /** Where she was when the light now arriving left her (system frame). */
  seen: Vec3;
  /** Her velocity then. */
  vel: Vec3;
  /** Distance to that position now, m. */
  dist: number;
  /** Range rate: positive when the range is shrinking, m/s. */
  closing: number;
  /** How old the sighting is (the light time), s. */
  age: number;
  /** What she was doing then (a copy of traffic.where at t - age). */
  state: NpcWhere['state'];
  at: NpcWhere['at'];
  from: NpcWhere['from'];
  to: NpcWhere['to'];
  next: number;
  burning: boolean;
  voyage: NpcWhere['voyage'];
  /** In port at a station: what she was doing there (sim/inport.ts: docked, at moorings, approaching, ...). */
  inport?: InPort | null;
}

const rootOf = (b: Body) => { let r = b; while (r.parent) r = r.parent; return r; };
const w0 = (traffic: Traffic): NpcWhere =>
  ({ frame: traffic.ports[0].body, r: vec3(), state: 'port', at: null, from: null, to: null, next: 0, burning: false, voyage: null });

/** Her system-frame position at t, into out; returns the where record (reused). */
function absAt(traffic: Traffic, s: NpcShip, t: number, w: NpcWhere, out: Vec3): NpcWhere {
  traffic.where(s, t, w);
  stateIn(w.frame, rootOf(w.frame), t, out);
  out.x += w.r.x; out.y += w.r.y; out.z += w.r.z;
  return w;
}

const tmp = vec3(), tmp2 = vec3();

/** One ship as seen from the observer at t: light-time corrected. */
export function sighting(traffic: Traffic, s: NpcShip, obs: Observer, t: number, steps = 3): Sighting {
  const w = w0(traffic);
  const p = vec3();
  absAt(traffic, s, t, w, p);
  let tau = Math.hypot(p.x - obs.p.x, p.y - obs.p.y, p.z - obs.p.z) / LIGHT;
  for (let k = 0; k < steps; k++) {
    absAt(traffic, s, t - tau, w, p);
    tau = Math.hypot(p.x - obs.p.x, p.y - obs.p.y, p.z - obs.p.z) / LIGHT;
  }
  // The where record and position at the final retarded time.
  const te = t - tau;
  absAt(traffic, s, te, w, p);
  // Velocity by a central difference over two seconds (sub-metre-per-second
  // errors on the tightest curves; exact enough for a range rate).
  const h = 1;
  absAt(traffic, s, te + h, w0(traffic), tmp);
  absAt(traffic, s, te - h, w0(traffic), tmp2);
  const vel = vec3((tmp.x - tmp2.x) / (2 * h), (tmp.y - tmp2.y) / (2 * h), (tmp.z - tmp2.z) / (2 * h));
  const rx = p.x - obs.p.x, ry = p.y - obs.p.y, rz = p.z - obs.p.z;
  const dist = Math.hypot(rx, ry, rz);
  const closing = dist > 0 ? -(rx * (vel.x - obs.v.x) + ry * (vel.y - obs.v.y) + rz * (vel.z - obs.v.z)) / dist : 0;
  return {
    ship: s, seen: p, vel, dist, closing, age: tau,
    state: w.state, at: w.at, from: w.from, to: w.to, next: w.next, burning: w.burning, voyage: w.voyage,
    inport: w.state === 'port' ? inPort(traffic, harboursOf(traffic), s, te) : null,
  };
}

export type ContactFilter =
  | { kind: 'all' }
  | { kind: 'near'; range: number }
  | { kind: 'burning' }
  /** At a port, or sailing to or from it. */
  | { kind: 'port'; port: string };

/**
 * The contacts list: ships passing the filter, nearest (as seen) first, at most
 * `limit`. A pre-pass on present positions picks the candidates; those get
 * the light-time solution and are sorted on what is seen.
 */
export function contactList(
  traffic: Traffic, obs: Observer, t: number, filter: ContactFilter = { kind: 'all' }, limit = 40,
  /** The bodies' `pos` are placed for t already (in the game): the pre-pass uses them, which is cheaper. */
  placed = false,
): Sighting[] {
  const w = w0(traffic);
  const cand: { s: NpcShip; d: number }[] = [];
  const pi = filter.kind === 'port' ? traffic.ports.findIndex((p) => p.id === filter.port) : -1;
  if (filter.kind === 'port' && pi < 0) return [];
  for (const s of traffic.ships) {
    if (filter.kind === 'port' && !s.ports.includes(pi)) continue;
    if (traffic.gone.size && !traffic.present(s, t)) continue; // taken as a prize: no longer in the world
    if (placed) {
      traffic.where(s, t, w);
      const f = w.frame.pos;
      tmp.x = f.x + w.r.x; tmp.y = f.y + w.r.y; tmp.z = f.z + w.r.z;
    } else absAt(traffic, s, t, w, tmp);
    if (filter.kind === 'port') {
      const port = traffic.ports[pi];
      if (w.at !== port && w.from !== port && w.to !== port) continue;
    }
    const d = Math.hypot(tmp.x - obs.p.x, tmp.y - obs.p.y, tmp.z - obs.p.z);
    // Beyond her sensors' reach (with a margin for the light-time correction).
    if (obs.range !== undefined && d > obs.range * BURN_SEEN * 1.05 + 1e5) continue;
    // Margins: light time can move a fast ship's seen position a little, or her drive on or off.
    if (filter.kind === 'near' && d > filter.range * 1.05 + 1e5) continue;
    // (Not burning and not under way now: still seen burning if her light left her before she stopped; she may have
    // arrived since. Only ships within a light-minute are left out on what they do now.)
    if (filter.kind === 'burning' && !w.burning && !(w.state === 'under way') && d < LIGHT * 60) continue;
    cand.push({ s, d });
  }
  cand.sort((a, b) => a.d - b.d || a.s.idx - b.s.idx);
  const extra = filter.kind === 'burning' ? 4 * limit : limit + 8;
  const out: Sighting[] = [];
  for (const c of cand.slice(0, extra)) {
    const x = sighting(traffic, c.s, obs, t);
    if (!inReach(obs, x.dist, x.burning)) continue;
    if (filter.kind === 'near' && x.dist > filter.range) continue;
    if (filter.kind === 'burning' && !x.burning) continue;
    out.push(x);
  }
  out.sort((a, b) => a.dist - b.dist || a.ship.idx - b.ship.idx);
  return out.slice(0, limit);
}
