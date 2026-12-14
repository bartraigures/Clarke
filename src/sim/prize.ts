// Prizes (docs/privateer.md stage P3): a ship taken by boarding becomes one of
// the player's fleet, marked as a prize until a prize court condemns her (she
// is sold) or the player keeps her. Here: what is kept about a prize, the tow
// (a prize riding the clamping ship's bow), a prize crew sailing her by
// herself to a station on the traffic's own voyage machinery
// (sim/legestimate.ts: a fast torch leg between moving ends, exactly as the
// NPCs' are reckoned), and the prize court's figures. Pure, DOM-free.
//
// Crew: every fleet ship has `hands` aboard (unset: her full complement, her
// class's crew and any prize-crew berths). A prize has none of her own (her
// crew are put off at the next port: `prisoners`, a number), only the prize
// crew sent across from the ship that took her. A ship with fewer than her
// class's minCrew (sim/boarding.ts) aboard cannot sail: not by herself, and
// not flown by switching to her. When the court condemns a prize, her prize
// crew go back to the ship that sent them.
//
// Law (stage P4, not built): every capture is lawful prize for now; the court
// is any station with a market. P4 hooks in at courtRuling: letters of marque,
// a neutral victim, a black market, outlaw status.
import { elementsFromState, vec3, type Elements, type Vec3 } from './kepler';
import type { Quat } from './quat';
import type { Body } from './system';
import { segPos, voyagePath, voyageTiming, type Port, type Seg, type Timing } from './legestimate';
import { minCrew, prizeValue } from './boarding';
import type { NpcShip, Voyage } from './traffic';

/** What is kept about a prize (on her fleet entry, saved with the fleet). */
export interface PrizeInfo {
  /** The traffic ship she was ('n12'), her name and owner (line) then, her class's model seed. */
  npc: string;
  was: string;
  line: string;
  seed: number;
  /** When and where she was taken, and whether she had struck (taken without a fight). */
  t: number;
  where: string;
  struck: boolean;
  /** Her own crew put off at the next port, as a number. */
  prisoners: number;
  /** The fleet ship that sent her prize crew (they go back to her when the prize is condemned). */
  crewFrom: string | null;
}

/** A prize in tow: riding the bow of the fleet ship `by`, her origin and attitude in that ship's axes. */
export interface TowAttach {
  by: string;
  pos: [number, number, number];
  q: Quat;
  /** Her centre off the tower's axis, m (the thrust line's miss: sim/boarding.ts towPush). */
  lateral: number;
  /** Docked port to port (one of your ships docked with another), not on the clamp. */
  port?: boolean;
}

/** A prize crew sailing her to a station: the voyage (a fast leg, legestimate.ts), from her orbit at the start. */
export interface SailOrder {
  /** The station, by id; and its name for the list. */
  to: string;
  toName: string;
  /** Her orbit when she sailed: the frame's id and elements (the voyage's start point moves on it). */
  frame: string;
  el: Elements;
  timing: Timing;
}

/** Every fleet ship's people: the figures shown and checked. */
export const fullComplement = (c: { crew: number; prizeCrew?: number }): number => c.crew + (c.prizeCrew ?? 0);

/** Hands aboard a ship (her set number, or her full complement), less lives lost (sim/ship.ts casualties). */
export function handsAboard(hands: number | null | undefined, c: { crew: number; prizeCrew?: number }, casualties = 0): number {
  return Math.max(0, Math.floor((hands ?? fullComplement(c)) - casualties + 1e-9));
}

/**
 * Why a ship with these hands cannot sail, or null. `port`: the station or
 * base with a market where she lies (hands can be signed on there, sim/fleet.ts
 * signOn); without one, a prize crew from another of your ships.
 */
export function crewRefusal(name: string, aboard: number, c: { crew: number; name: string }, port?: string | null): string | null {
  const need = minCrew(c.crew);
  if (aboard >= need) return null;
  const more = need - aboard;
  const fix = port
    ? `sign on ${more} more at ${port}'s station services (b, or the fleet panel, 6)`
    : 'put a prize crew aboard, or bring her to a station and sign on hands there';
  return `${name} has ${aboard} hand${aboard === 1 ? '' : 's'} aboard; a ${c.name.toLowerCase()} needs ${need} to sail: ${fix}`;
}

/** A stand-in body moving on an orbit round `parent` (a prize's start point, as a Port's body). */
export function standInBody(id: string, name: string, parent: Body, el: Elements): Body {
  return {
    def: { id, name, kind: 'ship', parent: parent.def.id, mu: 0, radius: 50, color: 0xffffff, elements: el },
    parent, children: [], orbitMu: parent.def.mu, soi: 0, pos: vec3(), vel: vec3(), relPos: vec3(), relVel: vec3(),
  } as unknown as Body;
}

/** A Port at a stand-in body (a station-kind port: the voyage starts at the body's place). */
export const standInPort = (b: Body): Port => ({ id: b.def.id, name: b.def.name, kind: 'station', body: b, lat: 0, lon: 0, ground: 0, market: null });

/**
 * A prize crew's voyage from where she is (r, v round `frame` at t) to a
 * station's port: a fast torch leg at her drive's acceleration now (`accel`),
 * flip at the midpoint, between the moving ends (legestimate.ts fastTiming).
 * Null with a reason if she cannot make it on her tanks (`dvLeft`).
 */
export function planSail(o: { id: string; name: string; frame: Body; r: Vec3; v: Vec3; t: number; accel: number; dvLeft: number; to: Port }):
  { order: SailOrder } | { reason: string } {
  if (!(o.accel > 0)) return { reason: `${o.name}'s drive gives nothing: take her in tow (Clamp on, 9: weapons)` };
  if (o.to.kind !== 'station') return { reason: 'A prize crew sails her to a station' };
  const el = elementsFromState(o.r, o.v, o.frame.def.mu, o.t);
  const a = standInPort(standInBody(`sail:${o.id}`, o.name, o.frame, el));
  let timing: Timing;
  try {
    timing = voyageTiming(a, o.to, o.t, { mode: 'fast', accel: o.accel, maxTof: Infinity });
  } catch (e) {
    return { reason: `No way to ${o.to.name} from here (${(e as Error).message})` };
  }
  if (!(timing.dv <= o.dvLeft)) return { reason: `She needs ${(timing.dv / 1e3).toFixed(0)} km/s to reach ${o.to.name}; her tanks hold ${(o.dvLeft / 1e3).toFixed(0)} km/s` };
  return { order: { to: o.to.body.def.id, toName: o.to.name, frame: o.frame.def.id, el, timing } };
}

const segCache = new WeakMap<SailOrder, Seg[]>();

/**
 * Where a sailing prize is at t: her frame and her place and velocity in it
 * (velocity by a short central difference of the path), or null once she has
 * arrived (t at or past the timing's arrival). `body(id)` finds the bodies;
 * `to` is the station's port.
 */
export function sailState(order: SailOrder, to: Port, t: number, body: (id: string) => Body): { frame: Body; r: Vec3; v: Vec3 } | null {
  if (t >= order.timing.arrive) return null;
  let segs = segCache.get(order);
  if (!segs) {
    const a = standInPort(standInBody(`sail:${order.to}`, 'prize', body(order.frame), order.el));
    segs = voyagePath(a, to, order.timing);
    segCache.set(order, segs);
  }
  const tt = Math.max(order.timing.depart, t);
  let seg = segs[segs.length - 1];
  for (const x of segs) if (tt < x.t1) { seg = x; break; }
  const r = segPos(seg, tt, vec3());
  const h = 0.5;
  const a = segPos(seg, Math.max(seg.t0, tt - h), vec3()), b = segPos(seg, Math.min(seg.t1, tt + h), vec3());
  const dt = Math.min(seg.t1, tt + h) - Math.max(seg.t0, tt - h);
  const v = dt > 0 ? vec3((b.x - a.x) / dt, (b.y - a.y) / dt, (b.z - a.z) / dt) : vec3();
  return { frame: seg.frame, r, v };
}

/** The prize court's ruling on a prize (stage P4 adds letters, neutrals, black markets): until then every capture is lawful prize. */
export function courtRuling(_p: PrizeInfo): { lawful: true; note: string } {
  return { lawful: true, note: 'Condemned as lawful prize (no law of prize yet: stage P4)' };
}

/** What the court pays for a prize ship: her class's value new, times PRIZE_SHARE, times her hull. Her cargo is sold through the market. */
export const courtValue = (price: number, hull: number): number => prizeValue(price, hull);

/** Sanity of a saved prize record (null: not one). */
export function cleanPrize(x: unknown): PrizeInfo | null {
  const p = x as Partial<PrizeInfo> | null;
  if (!p || typeof p !== 'object' || typeof p.npc !== 'string' || typeof p.t !== 'number') return null;
  const n = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return {
    npc: p.npc, was: typeof p.was === 'string' ? p.was : p.npc, line: typeof p.line === 'string' ? p.line : '', seed: n(p.seed, 1),
    t: p.t, where: typeof p.where === 'string' ? p.where : '', struck: !!p.struck, prisoners: Math.max(0, n(p.prisoners)),
    crewFrom: typeof p.crewFrom === 'string' ? p.crewFrom : null,
  };
}

/** Sanity of a saved tow (null: none). */
export function cleanTow(x: unknown): TowAttach | null {
  const t = x as Partial<TowAttach> | null;
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!t || typeof t.by !== 'string' || !Array.isArray(t.pos) || t.pos.length !== 3 || !t.pos.every(num) || !Array.isArray(t.q) || t.q.length !== 4 || !t.q.every(num)) return null;
  return { by: t.by, pos: [t.pos[0], t.pos[1], t.pos[2]], q: [t.q[0], t.q[1], t.q[2], t.q[3]], lateral: num(t.lateral) ? t.lateral : 0, ...(t.port ? { port: true } : {}) };
}

/** Sanity of a saved sailing order (null: none). */
export function cleanSail(x: unknown): SailOrder | null {
  const s = x as Partial<SailOrder> | null;
  if (!s || typeof s.to !== 'string' || typeof s.frame !== 'string' || !s.el || !s.timing || typeof s.timing.arrive !== 'number' || s.timing.mode !== 'fast') return null;
  return { to: s.to, toName: typeof s.toName === 'string' ? s.toName : s.to, frame: s.frame, el: { ...s.el }, timing: { ...s.timing } };
}

/**
 * What she had aboard when she left her timetable at t (struck): the cargo
 * of the voyage she was on, or, in port, of the voyage she was loading for
 * (the next). Units as the traffic carries them (CargoLot.units).
 */
export function cargoAboard(traffic: { slotAt(s: NpcShip, t: number): number; voyage(s: NpcShip, n: number): Voyage | null }, s: NpcShip, t: number): { good: string; units: number }[] {
  const n = traffic.slotAt(s, t);
  for (const k of [n, n - 1, n + 1]) {
    const v = traffic.voyage(s, k);
    if (v && t >= v.timing.depart && t < v.timing.arrive) return v.cargo.map((l) => ({ good: l.good, units: l.units }));
  }
  const next = [n, n + 1].map((k) => traffic.voyage(s, k)).find((v) => v && v.timing.depart > t);
  return next ? next.cargo.map((l) => ({ good: l.good, units: l.units })) : [];
}
