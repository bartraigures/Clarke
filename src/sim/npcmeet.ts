// Going to another (NPC) ship: the autopilot to one of Sol's traffic
// (docs/npcs.md). Pure, DOM-free. The pattern is sim/rendezvous.ts's for your
// own ships: the autopilot (sim/autopilot.ts planLeg) plans to a Body, so a
// ship coasting on an arc of her voyage is given a stand-in Body on that arc,
// with no mass and no sphere of influence. planLeg treats her as a station: a
// Lambert transfer to a berth a little behind her on her own path, a match of
// velocity there, and Ship.holdStation keeps the two together.
//
// The autopilot plans on her true timetable (timetables are public), not on
// where she is seen a light-time ago.
//
// Her path's arcs are Kepler conics with a small linear correction (an arc's
// end is nudged onto the next waypoint, sim/legestimate.ts). The stand-in's
// orbit is fitted to her exact state at the time asked, so it matches her
// path there; it is refreshed at every leg and while holding station.
//
// A rendezvous is planned only while she coasts in the same sphere as the
// ship going to her (round the same body): there the planner's Lambert
// transfers reach her within her arc. A ship out between the planets, seen
// from a planet's orbit, would need a months-long chase costing tens of km/s
// (tried: 150-240 day flights, 14-42 km/s), longer than her arc lasts; so
// then, as in the other cases, the goal is a port:
//  - in port: the station or base she lies at (or the workings she digs at);
//  - on a torch leg (burning all the way), a local hop over the ground, the
//    last hours of an arc, or coasting round another body: her destination,
//    to meet her on arrival. Chasing a ship under thrust is left to the hand.
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { segPos, stateIn, type Port, type Seg } from './legestimate';
import { NPC_CLASSES } from './npcclass';
import type { Body } from './system';
import type { NpcShip, Traffic } from './traffic';

/** The id a stand-in Body carries: `npc:` and the ship's id ('npc:n12'). */
export const NPC_BODY_PREFIX = 'npc:';
export const isNpcBody = (b: Body | null | undefined): boolean => !!b && b.def.kind === 'ship' && b.def.id.startsWith(NPC_BODY_PREFIX);
export const npcIdOf = (b: Body): string | null => (isNpcBody(b) ? b.def.id.slice(NPC_BODY_PREFIX.length) : null);

/** How far her hull reaches from her centre, m. */
export const npcReach = (s: NpcShip) => NPC_CLASSES[s.cls].length / 2 + 4;

/** The default stand-off from her hull, m. */
export const NPC_STANDOFF = 300;

/** An arc with less than this left is not worth starting a rendezvous on: meet her at the far end instead, s. */
export const MIN_ARC_LEFT = 3 * 3600;
/** A chase under way carries on until this long before her arc ends, s. */
export const CHASE_ARC_LEFT = 10 * 60;
/** Plan to reach her this long before her arc ends at the latest (Arrival.by), s. */
export const ARRIVE_BEFORE = 2 * 3600;

/** Her path segment at t, if under way (null in port). */
export function npcSegAt(traffic: Traffic, s: NpcShip, t: number): Seg | null {
  const w = traffic.where(s, t);
  if (w.state !== 'under way' || !w.voyage) return null;
  const segs = traffic.path(w.voyage);
  for (const x of segs) if (t < x.t1) return x;
  return segs[segs.length - 1] ?? null;
}

/** Her position and velocity in the segment's frame at t: exactly segPos, with the velocity to match. */
export function npcStateIn(seg: Seg, t: number, r = vec3(), v = vec3()): { r: Vec3; v: Vec3 } {
  if (seg.k === 'arc') {
    const span = seg.t1 - seg.t0;
    const tt = Math.min(seg.t1, Math.max(seg.t0, t));
    stateAt(seg.el, seg.mu, tt, vec3(), v);
    if (span > 0) { v.x += seg.cor.x / span; v.y += seg.cor.y / span; v.z += seg.cor.z / span; }
    segPos(seg, t, r);
    return { r, v };
  }
  const a = vec3(), b = vec3(), h = 1;
  segPos(seg, t - h, a);
  segPos(seg, t + h, b);
  segPos(seg, t, r);
  v.x = (b.x - a.x) / (2 * h); v.y = (b.y - a.y) / (2 * h); v.z = (b.z - a.z) / (2 * h);
  return { r, v };
}

const standIns = new WeakMap<NpcShip, Body>();
const rootOf = (b: Body) => { let r = b; while (r.parent) r = r.parent; return r; };

/**
 * The stand-in Body for a ship on an arc of her voyage at t: her orbit fitted
 * to her state then, round the arc's frame. The same object each time for the
 * same ship, so the planner remembers which side of her it berths on.
 */
export function npcBody(s: NpcShip, seg: Seg & { k: 'arc' }, t: number): Body {
  const P = seg.frame;
  const { r, v } = npcStateIn(seg, t);
  const def = {
    id: NPC_BODY_PREFIX + s.id, name: s.name, kind: 'ship' as const, parent: P.def.id,
    mu: 0, radius: npcReach(s), color: 0xffffff, elements: elementsFromState(r, v, P.def.mu, t),
  };
  let b = standIns.get(s);
  if (!b) {
    b = { def, parent: P, children: [], orbitMu: P.def.mu, soi: 0, pos: vec3(), vel: vec3(), relPos: vec3(), relVel: vec3() };
    standIns.set(s, b);
  }
  b.def = def;
  b.parent = P;
  b.orbitMu = P.def.mu;
  Object.assign(b.relPos, r);
  Object.assign(b.relVel, v);
  const fp = vec3(), fv = vec3();
  if (P.parent) stateIn(P, rootOf(P), t, fp, fv);
  b.pos.x = fp.x + r.x; b.pos.y = fp.y + r.y; b.pos.z = fp.z + r.z;
  b.vel.x = fv.x + v.x; b.vel.y = fv.y + v.y; b.vel.z = fv.z + v.z;
  return b;
}

/**
 * The stand-off to ask the autopilot for so that the berth lies about `want`
 * metres off her hull at time t. The autopilot and Ship.holdStation put the
 * berth a fixed step of mean anomaly behind (gap / a); on a lopsided orbit
 * the distance that step spans is her speed over the mean speed n a times the
 * gap (three times wider near perigee, a third near apogee).
 */
export function npcStandoff(b: Body, t: number, want = NPC_STANDOFF): number {
  const el = b.def.elements!;
  if (!(el.e < 1)) return want;
  const r = vec3(), v = vec3();
  stateAt(el, b.orbitMu, t, r, v);
  const k = Math.hypot(v.x, v.y, v.z) / (Math.sqrt(b.orbitMu / el.a ** 3) * el.a);
  const reach = b.def.radius;
  return Math.max(0, (reach + want) / k - reach);
}

/** Where to go to meet NPC ship s at t. */
export type NpcGoal =
  /** Coasting on an arc until `until`: her stand-in Body. */
  | { kind: 'orbit'; ship: NpcShip; body: Body; until: number; to: Port | null; arrive: number }
  /** In port: the port; she sails at `sails` (Infinity: not on her timetable) for `to`. */
  | { kind: 'port'; ship: NpcShip; port: Port; sails: number; to: Port | null }
  /** Under thrust or on a short hop: meet her at her destination when she arrives. */
  | { kind: 'arrival'; ship: NpcShip; port: Port; arrive: number; from: Port; why: 'burning' | 'hop' | 'short' | 'elsewhere' | 'failed'; round?: string };

/**
 * Where to meet her: `from` is the body the ship going to her is round (null:
 * any, as for a test of the stand-in); `chasing`, a rendezvous with her is
 * already under way (it carries on nearer the end of her arc).
 */
export function npcGoal(traffic: Traffic, s: NpcShip, t: number, from: Body | null = null, chasing = false): NpcGoal {
  // Off her timetable (fled, or drifting disabled: sim/npcloose.ts): her own orbit, round her own body.
  if (traffic.loose && traffic.isStruck(s, t)) {
    const b = traffic.loose.body(s, t);
    if (b) return { kind: 'orbit', ship: s, body: b, until: t + LOOSE_HORIZON, to: null, arrive: Infinity };
  }
  const w = traffic.where(s, t);
  if (w.state === 'port' || !w.voyage) return { kind: 'port', ship: s, port: w.at!, sails: w.next, to: w.to };
  const seg = npcSegAt(traffic, s, t)!;
  const minLeft = chasing ? CHASE_ARC_LEFT : MIN_ARC_LEFT;
  if (seg.k === 'arc' && seg.t1 - t > minLeft && (!from || from === seg.frame)) {
    return { kind: 'orbit', ship: s, body: npcBody(s, seg, t), until: seg.t1, to: w.to!, arrive: w.next };
  }
  const why = seg.k === 'arc' ? (seg.t1 - t > minLeft ? 'elsewhere' : 'short') : w.voyage.timing.mode === 'fast' ? 'burning' : 'hop';
  return { kind: 'arrival', ship: s, port: w.to!, arrive: w.next, from: w.from!, why, round: seg.frame.def.name };
}

/** Why she is to be met on arrival, in words. */
export function arrivalWhy(g: NpcGoal & { kind: 'arrival' }): string {
  switch (g.why) {
    case 'burning': return 'she is under thrust all the way';
    case 'hop': return 'she is on a short hop';
    case 'short': return 'she is near the end of her coast';
    case 'elsewhere': return `she is coasting round ${g.round === 'Sun' ? 'the Sun, between the planets' : g.round ?? 'another body'}, not in your sphere`;
    default: return 'no rendezvous could be planned';
  }
}

/** How far ahead a rendezvous with a ship off her timetable is planned, s (she keeps her orbit: re-fitted each leg). */
export const LOOSE_HORIZON = 30 * 86400;

/** How far from the workings' diggings the landing autopilot sets down, m. */
export const BESIDE_PORT = 400;
