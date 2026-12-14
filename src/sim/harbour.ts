// Harbours (docs/npcs.md stage N2): who lies where at a port, and the port
// tracks (porttrack.ts) every ship there flies. Pure but for the allocation
// ledger, DOM-free.
//
// The timetable (traffic.ts) stays the truth: a ship is "in port" from her
// arrival to her sailing, and the markets move at those times whatever
// happens here. A harbour only decides where in the port she is meanwhile:
//  - Stations: which docking port she works cargo at, and for how long
//    (WORK by class), and which mooring in the roads she lies at otherwise.
//    First come, first served, in order of arrival: a port is given only if
//    it is free for the whole of her time at it (her approach from the zone's
//    edge, lining up, the work, backing out and clearing the line). If none
//    is free when she comes in, she goes to her mooring and is called in when
//    one frees; if none frees in time, she lies at her mooring until she
//    sails. Ports the player holds (docked, or the docking autopilot bound
//    for one) are never given; a claim that clashes moves the ship that had
//    it.
//  - Bases and workings: a pad if one is free for her whole stay, else a spot
//    on the hard standing beside the pads (ships land anywhere, not only on
//    pads). Pads and spots near where the player stands are not given.
// Only ports near the player are "active" (main.ts via nearfield.ts): ships
// at other ports are placed as before (at the station, or on the ground at
// the port's point). An active harbour looks a day ahead: by the time a ship
// is a few hours out her port is known, so her join to it (the drive's brake
// to the zone's edge, porttrack.ts joinRecord) is fixed.
import { vec3, type Vec3 } from './kepler';
import { qmul, type Quat } from './quat';
import type { Body } from './system';
import { homeOf, segPos, stateIn, type Port, type Seg } from './legestimate';
import { pointFrame } from './surface';
import { NPC_CLASSES, type NpcClassId } from './npcclass';
import type { NpcShip, NpcWhere, Traffic, Voyage } from './traffic';
import { SHIP_CLASSES } from './shipclass';
import { hullFor, type HullSphere } from './hulls';
import { DOCK_CLEAR, dockedAttitude, dockedOrigin, hullGap, rollSwept, type Lying } from './shiphit';
import {
  PAD_HOVER, TURN_TIME, UPRIGHT, ZONE, berthPoints, descentTime, groundPlan, groundSpot, hopTime, joinAt, joinAttitude, joinThrust, joinRecord, lookAlong, mooring,
  stationGeo, stationLegs, stationPlan, stepAt, stepIndex,
  type Join, type ShipGeo, type StationAlloc, type StationGeo, type Step,
} from './porttrack';

const HOUR = 3600, DAY = 86400;
/** How far ahead an active harbour decides, s. */
export const LOOK = DAY;
/** Time at a docking port working cargo, by class, s. */
export const WORK: Record<NpcClassId, number> = {
  transport: 14 * HOUR, brig: 10 * HOUR, packet: 5 * HOUR, hoy: 4 * HOUR, sloop: 3 * HOUR, cutter: 2 * HOUR, lander: 2 * HOUR, lighter: 2 * HOUR,
};
/** Longest join between record and port, s. */
export const JOIN_MOST = 8 * HOUR;
/** Shortest worthwhile spell at a port, s. */
const MIN_WORK = HOUR;
/** Kept clear round the player's ship when giving out pads and spots, m. */
export const PLAYER_CLEAR = 300;
/**
 * Ground: pads never given to NPC ships, kept for the player (the last ones
 * by index): a third of them, at least one. So a landing autopilot always
 * finds a pad, unless her own fleet stands on them.
 */
export const padReserve = (pads: number): number => (pads > 0 ? Math.max(1, Math.ceil(pads / 3)) : 0);
/** Ground: a stay this much longer than her landing and work on a pad goes to the hard standing for the rest, s. */
export const HOP_AFTER = HOUR;
/** Ground: kept clear round a pad the player has claimed (her landing footprint and blast), m. */
export const CLAIM_CLEAR = 150;

/** One ship's time at one port: from her arrival (the timetable's) to her sailing. */
export interface Stay {
  ship: NpcShip;
  port: Port;
  A: number;
  D: number;
  vin: Voyage | null;
  vout: Voyage | null;
  /** Station: port and mooring indexes (-1 none), when she is called in from her mooring (null: straight in), time at the port. */
  alloc: StationAlloc | null;
  /** Ground: the pad or spot index she lands on. */
  spot: number;
  /** Ground: the hard standing spot she hops to off her pad when her work there is done (-1: none, she stays put). */
  rest: number;
  /** Ground: when she lifts off her pad for the hard standing (NaN: never), and until when her first spot is hers. */
  hop: number;
  spotUntil: number;
  /** Built when first asked for. */
  plan: Step[] | null;
  arr: Join | null;
  dep: Join | null;
  /** Joins worked out (even if there were none to make). */
  joined: boolean;
}

interface Use { t0: number; t1: number; stay: Stay | null }

const sgOf = (cls: NpcClassId): ShipGeo => {
  const c = NPC_CLASSES[cls];
  return { nose: c.nose, length: c.length, rcs: c.rcsAccel };
};

const mix = (a: number, b: number) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b | 0, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return h >>> 0;
};

// ------------------------------------------------------------------ neighbours at the ports

/** The player's ship as the harbours see her at a port: her hull (with any ships on her cradles) and her own port; set by main.ts. */
export const playerAtPort: { hull: readonly HullSphere[]; port: Vec3; key: string } = { hull: hullFor('packet'), port: SHIP_CLASSES.packet.port.pos, key: 'packet' };
/** Stands for the player's ship in a berth clash. */
export const PLAYER = 'player';
type BerthShip = NpcClassId | typeof PLAYER;

const clashCache = new WeakMap<StationGeo, Map<string, boolean>>();
/**
 * A ship lying at berth j would leave too little room (sim/shiphit.ts
 * DOCK_CLEAR) for one at berth k? NPCs lie as their port tracks put them
 * (origin at the berth's B, nose in); the player at any roll. Cached.
 */
export function berthsClash(geo: StationGeo, k: number, a: BerthShip, j: number, b: BerthShip): boolean {
  if (k === j) return false;
  let m = clashCache.get(geo);
  if (!m) clashCache.set(geo, (m = new Map()));
  const ka = a === PLAYER ? `p:${playerAtPort.key}` : a, kb = b === PLAYER ? `p:${playerAtPort.key}` : b;
  const key = k < j ? `${k}|${ka}|${j}|${kb}` : `${j}|${kb}|${k}|${ka}`;
  let c = m.get(key);
  if (c === undefined) {
    const lie = (i: number, x: BerthShip): Lying => {
      const br = geo.berths[i];
      if (x === PLAYER) {
        const q = dockedAttitude(br.n);
        return { origin: dockedOrigin(br.P, q, playerAtPort.port), q, hull: rollSwept(playerAtPort.hull) };
      }
      return { origin: berthPoints(br, sgOf(x)).B, q: lookAlong(vec3(-br.n.x, -br.n.y, -br.n.z)), hull: hullFor(x) };
    };
    c = hullGap(lie(k, a), lie(j, b)) < DOCK_CLEAR;
    m.set(key, c);
  }
  return c;
}

const free = (list: Use[] | undefined, t0: number, t1: number, skip?: Stay) => !list || list.every((u) => u.stay === skip || u.t1 <= t0 || u.t0 >= t1);

// ------------------------------------------------------------------ where a port's frame is

const rootOf = (b: Body) => { let r = b; while (r.parent) r = r.parent; return r; };
const pa = vec3(), pb = vec3();

/** A record segment's position at t, in frame F. */
function segIn(seg: Seg, t: number, F: Body, out: Vec3): Vec3 {
  segPos(seg, t, out);
  if (seg.frame === F) return out;
  const root = rootOf(F);
  stateIn(seg.frame, root, t, pa);
  stateIn(F, root, t, pb);
  out.x += pa.x - pb.x; out.y += pa.y - pb.y; out.z += pa.z - pb.z;
  return out;
}

/** Her record's position on voyage v at t (clamped to the voyage), in frame F. */
function recordPos(tr: Traffic, v: Voyage, t: number, F: Body, out: Vec3): Vec3 {
  const segs = tr.path(v);
  t = Math.min(v.timing.arrive, Math.max(v.timing.depart, t));
  let seg = segs[segs.length - 1];
  for (const x of segs) if (t < x.t1) { seg = x; break; }
  return segIn(seg, t, F, out);
}

// ------------------------------------------------------------------ one port

export class Harbour {
  readonly frame: Body;
  readonly geo: StationGeo | null;
  readonly ships: NpcShip[];
  stays: Stay[] = [];
  readonly byShip = new Map<number, Stay[]>();
  /** Per docking port (stations) or pad and spot (ground): who uses it when. */
  readonly uses: Use[][] = [];
  readonly moorings: Use[][] = [];
  start = -Infinity;
  horizon = -Infinity;
  /** The player's claims: a station's port index (or a ground spot), and since when. */
  claims: { berth: number; t0: number }[] = [];
  /** Ground: where the player stands (east, north), to keep pads and spots clear. */
  avoid: { east: number; north: number } | null = null;
  private cursor = new Map<number, number>();

  constructor(readonly traffic: Traffic, readonly port: Port, readonly pi: number) {
    this.frame = homeOf(port);
    this.geo = port.kind === 'station' ? stationGeo(port.body) : null;
    this.ships = traffic.ships.filter((s) => s.ports.includes(pi));
  }

  get isStation() { return this.port.kind === 'station'; }

  /** Throw everything away and decide afresh from t: stays under way at t and those beginning within LOOK. */
  restart(t: number): void {
    this.stays = [];
    this.byShip.clear();
    this.uses.length = 0;
    this.moorings.length = 0;
    this.cursor.clear();
    this.start = t;
    this.horizon = t;
    for (const s of this.ships) this.cursor.set(s.idx, t);
    this.extend(t + LOOK);
    // Claims still in force carry over.
    for (const c of this.claims) this.useFor(c.berth).push({ t0: c.t0, t1: Infinity, stay: null });
  }

  /** Bring the harbour up to the live time t. */
  advance(t: number): void {
    if (!(t >= this.start) || t > this.horizon + LOOK) return this.restart(t);
    if (t + LOOK / 2 > this.horizon) this.extend(t + LOOK);
    // Forget stays long over (their joins out are done after a few hours).
    if (this.stays.some((x) => x.D < t - JOIN_MOST - HOUR)) {
      const keep = this.stays.filter((x) => x.D >= t - JOIN_MOST - HOUR);
      for (const x of this.stays) if (x.D < t - JOIN_MOST - HOUR) {
        const l = this.byShip.get(x.ship.idx)!;
        l.splice(l.indexOf(x), 1);
      }
      this.stays = keep;
      for (const l of [...this.uses, ...this.moorings]) if (l) for (let i = l.length - 1; i >= 0; i--) if (l[i].t1 < t - DAY) l.splice(i, 1);
    }
  }

  private useFor(k: number): Use[] {
    return (this.uses[k] ??= []);
  }

  /** Stays from the cursors up to H, in order of arrival, each given its place. */
  private extend(H: number): void {
    const fresh: Stay[] = [];
    for (const s of this.ships) {
      if (this.traffic.struck.has(s.idx)) continue; // off her timetable (fled, or adrift): no more stays
      let c = this.cursor.get(s.idx)!;
      for (let k = 0; k < 64; k++) {
        const st = stayFrom(this.traffic, s, c);
        if (!st || st.A > H) break;
        if (st.pi === this.pi && st.D > this.start) {
          fresh.push({ ship: s, port: this.port, A: st.A, D: st.D, vin: st.vin, vout: st.vout, alloc: null, spot: -1, rest: -1, hop: NaN, spotUntil: -Infinity, plan: null, arr: null, dep: null, joined: false });
        }
        if (!Number.isFinite(st.D)) { c = Infinity; break; }
        c = st.D + 1;
      }
      this.cursor.set(s.idx, c);
    }
    fresh.sort((a, b) => a.A - b.A || a.ship.idx - b.ship.idx);
    for (const st of fresh) {
      this.stays.push(st);
      let l = this.byShip.get(st.ship.idx);
      if (!l) this.byShip.set(st.ship.idx, (l = []));
      l.push(st);
      this.allocate(st);
    }
    this.horizon = H;
  }

  /** Give a stay its place (first come, first served). */
  allocate(st: Stay): void {
    st.plan = null; st.joined = false; st.arr = st.dep = null;
    if (this.isStation) this.allocStation(st);
    else this.allocGround(st);
  }

  private claimed(k: number, t1: number) {
    if (this.isStation) return this.claims.some((c) => c.berth === k && t1 > c.t0);
    // On the ground: the claimed spot, and any spot inside the footprint round it.
    return this.claims.some((c) => t1 > c.t0 && (c.berth === k || this.near(c.berth, k)));
  }

  /** Ground: are spots j and k within CLAIM_CLEAR of each other (and not the same)? */
  private near(j: number, k: number): boolean {
    if (j === k) return false;
    const a = groundSpot(this.port.pads, j), b = groundSpot(this.port.pads, k);
    return Math.hypot(a.east - b.east, a.north - b.north) < CLAIM_CLEAR;
  }

  /**
   * Ground: the NPC stay using spot (pad) k at any time from t0 to t1, if any
   * (its whole use: hover, descent, standing and climb). The player's own
   * claims are not counted.
   */
  usedBy(k: number, t0: number, t1: number): Stay | null {
    for (const u of this.uses[k] ?? []) if (u.stay && u.t1 > t0 && u.t0 < t1) return u.stay;
    return null;
  }

  /** Ground: the first time from t at which spot k has no NPC on it from `before` s earlier to `span` s later (as far as allocated). */
  freeFrom(k: number, t: number, before: number, span: number): number {
    for (let i = 0; i < 64; i++) {
      let end = -Infinity;
      for (const u of this.uses[k] ?? []) if (u.stay && u.t1 > t - before && u.t0 < t + span) end = Math.max(end, u.t1);
      if (end === -Infinity) return t;
      t = end + before;
    }
    return t;
  }

  private allocStation(st: Stay): void {
    const geo = this.geo!, sg = sgOf(st.ship.cls);
    const P = geo.berths.length;
    const span = st.D - st.A;
    const work = WORK[st.ship.cls];
    const order = (salt: number) => {
      const k0 = mix(st.ship.idx, Math.floor(st.A) + salt) % Math.max(1, P);
      return Array.from({ length: P }, (_, i) => (k0 + i) % P);
    };
    // Her mooring: the lowest free over her stay (unlimited: further rings out).
    let m = 0;
    while (!free(this.moorings[m], st.A, st.D + 60)) m++;
    const ok = (k: number, t0: number, t1: number) => !this.claimed(k, t1) && free(this.uses[k], t0, t1) && !this.crowded(k, st.ship.cls, t0, t1);
    // Straight in from the zone's edge.
    for (const k of order(1)) {
      const L = stationLegs(geo, sg, k, m);
      const tIn = st.A + TURN_TIME;
      const fixedMoor = TURN_TIME + L.inZone + L.creepIn + L.creepOut + L.toMoor + L.fromMoor + TURN_TIME;
      const fixedSail = TURN_TIME + L.inZone + L.creepIn + L.creepOut + L.berthOut + TURN_TIME;
      let w = Math.min(work, span - fixedMoor - 600), moor = m;
      if (w < MIN_WORK) { w = Math.min(work, span - fixedSail); moor = -1; }
      if (w < MIN_WORK) break; // too short a stay for a port at all
      const t1 = tIn + L.inZone + L.creepIn + w + L.creepOut + 120 + (moor >= 0 ? 0 : L.berthOut);
      if (!ok(k, tIn, t1)) continue;
      st.alloc = { berth: k, mooring: moor, callIn: null, work: w };
      this.useFor(k).push({ t0: tIn, t1, stay: st });
      if (moor >= 0) (this.moorings[moor] ??= []).push({ t0: st.A, t1: st.D + 60, stay: st });
      return;
    }
    // No port: to her mooring; called in to the first port to come free in time.
    (this.moorings[m] ??= []).push({ t0: st.A, t1: st.D + 60, stay: st });
    const mo = mooring(geo, m);
    const atMoor = st.A + TURN_TIME + stationLegs(geo, sg, -1, m).fromMoor; // Z to M: the same line as M to Z
    let best: { k: number; t: number; w: number; t1: number } | null = null;
    for (const k of order(2)) {
      const L = stationLegs(geo, sg, k, m);
      const w = Math.min(work, span - (atMoor - st.A) - L.moorToBerth - L.creepIn - L.creepOut - L.toMoor - L.fromMoor - TURN_TIME - 600);
      if (w < MIN_WORK) continue;
      const need = L.moorToBerth + L.creepIn + w + L.creepOut + 120;
      // Earliest start at or after she is moored: then, or when a use ends.
      const starts = [atMoor, ...(this.uses[k] ?? []).map((u) => u.t1).filter((x) => x > atMoor)].sort((a, b) => a - b);
      for (const t0 of starts) {
        if (t0 + need + L.toMoor + L.fromMoor + TURN_TIME > st.D) break;
        if (ok(k, t0, t0 + need)) { if (!best || t0 < best.t) best = { k, t: t0, w, t1: t0 + need }; break; }
      }
    }
    void mo;
    if (best) {
      st.alloc = { berth: best.k, mooring: m, callIn: best.t, work: best.w };
      this.useFor(best.k).push({ t0: best.t, t1: best.t1, stay: st });
    } else st.alloc = { berth: -1, mooring: m, callIn: null, work: 0 };
  }

  /** Would a ship of class cls at port k, from t0 to t1, lie too close to anyone given a neighbouring port then (or the player's)? */
  crowded(k: number, cls: BerthShip, t0: number, t1: number): boolean {
    const geo = this.geo!;
    for (let j = 0; j < this.uses.length; j++) {
      const list = this.uses[j];
      if (j === k || !list) continue;
      for (const u of list) {
        if (u.t1 <= t0 || u.t0 >= t1 || (!u.stay && cls === PLAYER)) continue;
        if (berthsClash(geo, k, cls, j, u.stay ? u.stay.ship.cls : PLAYER)) return true;
      }
    }
    return false;
  }

  /**
   * Ground: a pad (not one of the player's reserve, padReserve) for her
   * landing and her work (WORK by class), then a hop to a spot on the hard
   * standing for the rest of a long stay, where she lifts off from when she
   * sails; a short stay keeps the pad throughout. No pad free: straight down
   * on the hard standing.
   */
  private allocGround(st: Stay): void {
    st.rest = -1; st.hop = NaN; st.spot = -1; st.spotUntil = -Infinity;
    const pads = this.port.pads ?? [];
    const P = pads.length, npcPads = P - padReserve(P);
    const ok = (k: number, t0: number, t1: number) => {
      const sp = groundSpot(pads, k);
      if (this.avoid && Math.hypot(sp.east - this.avoid.east, sp.north - this.avoid.north) < PLAYER_CLEAR + 60) return false;
      return !this.claimed(k, t1) && free(this.uses[k], t0, t1);
    };
    const standing = (t0: number, t1: number) => {
      for (let j = P; j < P + 4096; j++) if (ok(j, t0, t1)) return j;
      return -1;
    };
    const workEnd = st.A + Math.min(30, 0.25 * (st.D - st.A)) + descentTime() + WORK[st.ship.cls];
    const long = st.D > workEnd + HOP_AFTER;
    const j = long ? standing(workEnd, st.D + 60) : -1;
    for (let k = 0; k < npcPads; k++) {
      if (j >= 0) {
        const until = workEnd + hopTime(groundSpot(pads, k), groundSpot(pads, j)) + 60;
        if (!ok(k, st.A, until)) continue;
        st.spot = k; st.rest = j; st.hop = workEnd; st.spotUntil = until;
        this.useFor(k).push({ t0: st.A, t1: until, stay: st });
        this.useFor(j).push({ t0: workEnd, t1: st.D + 60, stay: st });
        return;
      }
      if (!ok(k, st.A, st.D + 60)) continue;
      st.spot = k; st.spotUntil = st.D + 60;
      this.useFor(k).push({ t0: st.A, t1: st.D + 60, stay: st });
      return;
    }
    const k = standing(st.A, st.D + 60);
    if (k < 0) return;
    st.spot = k; st.spotUntil = st.D + 60;
    this.useFor(k).push({ t0: st.A, t1: st.D + 60, stay: st });
  }

  /** Ground: the spot she is on (or bound for) at t. */
  spotAt(st: Stay, t: number): number {
    return st.rest >= 0 && t >= st.hop ? st.rest : st.spot;
  }

  /** Ground: does the stay hold spot k, or a spot within CLAIM_CLEAR (or `clear` m) of it, at any time after t? */
  private holdsNear(st: Stay, t: number, at: { east: number; north: number }, clear: number): boolean {
    const pads = this.port.pads;
    const hit = (j: number) => { const sp = groundSpot(pads, j); return Math.hypot(sp.east - at.east, sp.north - at.north) < clear; };
    return (st.spot >= 0 && st.spotUntil > t && hit(st.spot)) || (st.rest >= 0 && hit(st.rest));
  }

  /**
   * She is taken out of the world at t (a prize, stage P3): stays of hers
   * from t on go, with every port, mooring and pad they held; a stay she is
   * in now ends at t (its berth is free from then). Returns how many changed.
   */
  drop(s: NpcShip, t: number): number {
    const l = this.byShip.get(s.idx);
    if (!l) return 0;
    let n = 0;
    for (const st of [...l]) {
      if (st.D <= t) continue;
      n++;
      if (st.A >= t) {
        this.release(st);
        this.stays = this.stays.filter((x) => x !== st);
        l.splice(l.indexOf(st), 1);
        continue;
      }
      st.D = t;
      for (const u of [...this.uses, ...this.moorings]) if (u) for (const x of u) if (x.stay === st && x.t1 > t) x.t1 = t;
    }
    return n;
  }

  /** Take back everything a stay holds. */
  private release(st: Stay): void {
    for (const l of [...this.uses, ...this.moorings]) if (l) for (let i = l.length - 1; i >= 0; i--) if (l[i].stay === st) l.splice(i, 1);
  }

  /** The player holds port (or spot) k from t0: anyone given it is moved. */
  claim(k: number, t0: number): void {
    if (this.claims.some((c) => c.berth === k)) return;
    this.claims.push({ berth: k, t0 });
    this.useFor(k).push({ t0, t1: Infinity, stay: null });
    // Anyone given it moves, and at a station anyone given a port too close to her for the time she holds it.
    // On the ground: anyone given it, or a spot inside her footprint round it.
    this.reshuffle((st) => st.alloc ? st.alloc.berth === k || (st.alloc.berth >= 0 && !!this.geo && berthsClash(this.geo, k, PLAYER, st.alloc.berth, st.ship.cls)) : this.holdsNear(st, t0, groundSpot(this.port.pads, k), CLAIM_CLEAR), t0);
  }

  /** The player has let go of her claims (all, or only that on port or spot k), at t. */
  unclaim(t: number, k?: number): void {
    for (const c of this.claims) {
      if (k !== undefined && c.berth !== k) continue;
      const l = this.uses[c.berth];
      if (l) for (const u of l) if (!u.stay && u.t1 === Infinity) u.t1 = t;
    }
    this.claims = k === undefined ? [] : this.claims.filter((c) => c.berth !== k);
  }

  /** The player stands at (east, north) on this port's ground, or nowhere (null). */
  setAvoid(p: { east: number; north: number } | null, t: number): void {
    const same = (a: typeof p, b: typeof p) => (!a && !b) || (!!a && !!b && Math.hypot(a.east - b.east, a.north - b.north) < 50);
    if (same(p, this.avoid)) return;
    this.avoid = p;
    if (!p) return;
    this.reshuffle((st) => this.holdsNear(st, t, p, PLAYER_CLEAR + 60), t);
  }

  private reshuffle(hit: (st: Stay) => boolean, t: number): void {
    const moved = this.stays.filter((st) => st.D > t && hit(st));
    for (const st of moved) this.release(st);
    for (const st of moved) this.allocate(st);
    this.onMove?.(moved);
  }

  /** Told of ships whose places changed (nearfield.ts smooths what it shows). */
  onMove: ((moved: Stay[]) => void) | null = null;

  /** Her stay here holding t (A <= t < D, or within the joins either side), or null. */
  stayOf(s: NpcShip, t: number): Stay | null {
    const l = this.byShip.get(s.idx);
    if (!l) return null;
    for (const st of l) if (t >= st.A && t < st.D) return st;
    return null;
  }

  stayArriving(s: NpcShip, A: number): Stay | null {
    return this.byShip.get(s.idx)?.find((x) => x.A === A) ?? null;
  }

  stayLeaving(s: NpcShip, D: number): Stay | null {
    return this.byShip.get(s.idx)?.find((x) => x.D === D) ?? null;
  }

  // -------------------------------------------------------------- tracks

  /** The point her plan starts and ends at, in the plan's frame. */
  private ends(st: Stay): { zin: Vec3; zout: Vec3 } {
    const sg = sgOf(st.ship.cls);
    if (this.isStation) {
      const al = st.alloc!, geo = this.geo!;
      const L = stationLegs(geo, sg, al.berth, al.mooring);
      const mo = al.mooring >= 0 ? mooring(geo, al.mooring) : null;
      const zin = al.berth >= 0 && al.callIn === null ? L.zIn! : mo!.Z;
      const zout = mo ? mo.Z : L.zIn!;
      return { zin, zout };
    }
    const foot = NPC_CLASSES[st.ship.cls].foot;
    const a = groundSpot(this.port.pads, Math.max(0, st.spot)), b = st.rest >= 0 ? groundSpot(this.port.pads, st.rest) : a;
    return { zin: vec3(a.east, a.north, PAD_HOVER + foot), zout: vec3(b.east, b.north, PAD_HOVER + foot) };
  }

  /** A point of the plan's frame, at t, in the frame of the port's world (where the joins are made): position and velocity. */
  toFrame(local: Vec3, t: number, r: Vec3, v: Vec3, lv?: Vec3): void {
    const p = this.port;
    stateIn(p.body, this.frame, t, r, v);
    if (p.kind === 'station') {
      r.x += local.x; r.y += local.y; r.z += local.z;
      if (lv) { v.x += lv.x; v.y += lv.y; v.z += lv.z; }
      return;
    }
    const f = pointFrame(p.body, p.lat, p.lon, p.ground, t);
    const ox = f.origin.x + f.east.x * local.x + f.north.x * local.y + f.up.x * local.z;
    const oy = f.origin.y + f.east.y * local.x + f.north.y * local.y + f.up.y * local.z;
    const oz = f.origin.z + f.east.z * local.x + f.north.z * local.y + f.up.z * local.z;
    r.x += ox; r.y += oy; r.z += oz;
    // Turning with the ground: w x r, plus her own motion over it.
    v.x += f.w.y * oz - f.w.z * oy; v.y += f.w.z * ox - f.w.x * oz; v.z += f.w.x * oy - f.w.y * ox;
    if (lv) {
      v.x += f.east.x * lv.x + f.north.x * lv.y + f.up.x * lv.z;
      v.y += f.east.y * lv.x + f.north.y * lv.y + f.up.y * lv.z;
      v.z += f.east.z * lv.x + f.north.z * lv.y + f.up.z * lv.z;
    }
  }

  /** The joins to her records either side (made once). */
  joins(st: Stay): void {
    if (st.joined) return;
    st.joined = true;
    const { zin, zout } = this.ends(st);
    const accel = NPC_CLASSES[st.ship.cls].accel;
    const mu = this.frame.def.mu;
    const v = st.vin;
    const tv = vec3();
    const ref = (z: Vec3) => (t: number, out: Vec3) => { this.toFrame(z, t, out, tv); return out; };
    try {
      if (v && v.timing.arrive === st.A && v.timing.arrive > v.timing.depart) {
        const dur = v.timing.arrive - v.timing.depart;
        st.arr = joinRecord({
          rec: (t, out) => recordPos(this.traffic, v, t, this.frame, out), ref: ref(zin), tFixed: st.A, arrive: true,
          mu, accel, least: Math.min(300, 0.2 * dur), most: Math.min(JOIN_MOST, 0.45 * dur),
        });
      }
      const u = st.vout;
      if (u && u.timing.depart === st.D && u.timing.arrive > u.timing.depart) {
        const dur = u.timing.arrive - u.timing.depart;
        st.dep = joinRecord({
          rec: (t, out) => recordPos(this.traffic, u, t, this.frame, out), ref: ref(zout), tFixed: st.D, arrive: false,
          mu, accel, least: Math.min(300, 0.2 * dur), most: Math.min(JOIN_MOST, 0.45 * dur),
        });
      }
    } catch {
      // A record that cannot be followed (a path that failed): no join, she is placed on the record as before.
    }
  }

  /** Her steps here (made once). Attitudes in the plan's frame. */
  planOf(st: Stay): Step[] {
    if (st.plan) return st.plan;
    this.joins(st);
    const { zin, zout } = this.ends(st);
    // Attitudes at the ends: along the drive's push on the joins, else facing in (or nose up on the ground).
    let qIn: Quat, qOut: Quat;
    const toLocal = (q: Quat, t: number): Quat => {
      if (this.isStation) return q;
      const f = pointFrame(this.port.body, this.port.lat, this.port.lon, this.port.ground, t);
      return qmul([-f.q[0], -f.q[1], -f.q[2], f.q[3]], q);
    };
    if (this.isStation) {
      qIn = st.arr ? joinAttitude(st.arr, st.A) : lookAlong(vec3(-zin.x, -zin.y, -zin.z));
      qOut = st.dep ? joinAttitude(st.dep, st.D) : lookAlong(zout);
    } else {
      qIn = st.arr ? toLocal(joinAttitude(st.arr, st.A), st.A) : UPRIGHT;
      qOut = st.dep ? toLocal(joinAttitude(st.dep, st.D), st.D) : UPRIGHT;
    }
    st.plan = this.isStation
      ? stationPlan(this.geo!, sgOf(st.ship.cls), st.alloc!, st.A, st.D, qIn, qOut)
      : groundPlan(groundSpot(this.port.pads, Math.max(0, st.spot)), NPC_CLASSES[st.ship.cls].foot, st.A, st.D, qIn, qOut,
        st.rest >= 0 ? { spot: groundSpot(this.port.pads, st.rest), t: st.hop } : undefined);
    return st.plan;
  }
}

/** The stay holding time c, or the next one after it (she is under way at c). */
export function stayFrom(tr: Traffic, s: NpcShip, c: number): { pi: number; A: number; D: number; vin: Voyage | null; vout: Voyage | null } | null {
  const n = tr.slotAt(s, c);
  const v = tr.voyage(s, n);
  const nextSailing = (from: number) => {
    for (let k = from; k < from + 16; k++) { const u = tr.voyage(s, k); if (u) return u; }
    return null;
  };
  if (v && c >= v.timing.depart && c < v.timing.arrive) {
    const u = nextSailing(n + 1);
    return { pi: v.to, A: v.timing.arrive, D: u ? u.timing.depart : Infinity, vin: v, vout: u };
  }
  if (v && c >= v.timing.arrive) {
    const u = nextSailing(n + 1);
    return { pi: v.to, A: v.timing.arrive, D: u ? u.timing.depart : Infinity, vin: v, vout: u };
  }
  // Before this slot's sailing (or lying over): she came in on an earlier voyage.
  let vin: Voyage | null = null;
  for (let k = n - 1; k > n - 8; k--) { const u = tr.voyage(s, k); if (u) { vin = u; break; } }
  const u = v ?? nextSailing(n + 1);
  const A = vin ? vin.timing.arrive : s.phase + n * s.slot;
  return { pi: tr.portAt(s, n), A, D: u ? u.timing.depart : Infinity, vin, vout: u };
}

// ------------------------------------------------------------------ all of them

/** A ship's full state as the near field and the models want it. */
export interface NpcPose {
  /** Frame body and position relative to it (system axes), m; velocity relative to it, m/s. */
  frame: Body;
  r: Vec3;
  v: Vec3;
  /** Attitude: ship axes (nose +x) to system axes. */
  q: Quat;
  /** Main drive lit, and its throttle (0..1 of her drive). */
  drive: boolean;
  throttle: number;
  /** Her thrusters' push, system axes, m/s^2 (zero when the main drive does the work). */
  rcs: Vec3;
  phase: string;
  /** Docked, moored or standing on the ground: nothing moving. */
  still: boolean;
  /** Where in the port: docking port name, mooring, pad or spot. */
  place: string;
  /** Which kind of piece placed her. */
  src: 'record' | 'join' | 'port';
}

export const emptyPose = (frame: Body): NpcPose => ({
  frame, r: vec3(), v: vec3(), q: [0, 0, 0, 1], drive: false, throttle: 0, rcs: vec3(), phase: '', still: false, place: '', src: 'record',
});

const sr = vec3(), sv = vec3(), sa = vec3(), gr = vec3(), gv = vec3();

export class Harbours {
  readonly map = new Map<string, Harbour>();
  /** Port ids whose ships are placed on port tracks. */
  readonly active = new Set<string>();
  /** The live time the harbours were brought up to. */
  t = -Infinity;
  private readonly pw: NpcWhere;
  private readonly scratch: NpcPose;

  constructor(readonly traffic: Traffic) {
    this.pw = { frame: traffic.ports[0].body, r: vec3(), state: 'port', at: null, from: null, to: null, next: 0, burning: false, voyage: null };
    this.scratch = emptyPose(traffic.ports[0].body);
  }

  harbour(id: string): Harbour {
    let h = this.map.get(id);
    if (!h) {
      const pi = this.traffic.ports.findIndex((p) => p.id === id);
      if (pi < 0) throw new Error(`no port ${id}`);
      h = new Harbour(this.traffic, this.traffic.ports[pi], pi);
      this.map.set(id, h);
    }
    return h;
  }

  /** Make these ports active (others not), and bring them up to t. */
  setActive(ids: Iterable<string>, t: number): void {
    const want = new Set(ids);
    for (const id of [...this.active]) if (!want.has(id)) this.active.delete(id);
    for (const id of want) {
      const h = this.harbour(id);
      // Made active again (after a big warp, or coming back to the port's world): carried on where it was
      // decided if that still reaches t, so what a ship was said to be doing there (sim/inport.ts) holds.
      if (!this.active.has(id)) { this.active.add(id); if (h.start > -Infinity && t >= h.start && t <= h.horizon + LOOK) h.advance(t); else h.restart(t); }
      else h.advance(t);
    }
    this.t = t;
  }

  /**
   * She is off her timetable for good from t (taken as a prize, stage P3): her
   * stays from t on are dropped and a stay she is in ends at t, in every
   * harbour known, so her berth is free for others from now.
   */
  release(s: NpcShip, t: number): number {
    let n = 0;
    for (const h of this.map.values()) n += h.drop(s, t);
    return n;
  }

  private activeAt(p: Port | null): Harbour | null {
    return p && this.active.has(p.id) ? this.map.get(p.id)! : null;
  }

  /** Traffic.where's hook: puts her on her port track if she is at (or joining) an active port. */
  adjust(s: NpcShip, t: number, w: NpcWhere): void {
    if (!this.active.size) return;
    const h = this.which(s, t, w);
    if (!h) return;
    const p = this.pose(s, t, this.scratch, w, h);
    w.frame = p.frame;
    w.r.x = p.r.x; w.r.y = p.r.y; w.r.z = p.r.z;
    if (p.src !== 'record') w.burning = p.drive;
  }

  private which(s: NpcShip, t: number, w: NpcWhere): { h: Harbour; st: Stay; kind: 'port' | 'arr' | 'dep' } | null {
    if (w.state === 'port') {
      const h = this.activeAt(w.at);
      const st = h?.stayOf(s, t);
      return h && st ? { h, st, kind: 'port' } : null;
    }
    const v = w.voyage;
    if (!v) return null;
    const hi = this.activeAt(w.to);
    if (hi) {
      const st = t > v.timing.arrive - JOIN_MOST - 60 ? hi.stayArriving(s, v.timing.arrive) : null;
      if (st) { hi.joins(st); if (st.arr && t >= st.arr.t0) return { h: hi, st, kind: 'arr' }; }
    }
    const ho = this.activeAt(w.from);
    if (ho) {
      const st = t < v.timing.depart + JOIN_MOST + 60 ? ho.stayLeaving(s, v.timing.depart) : null;
      if (st) { ho.joins(st); if (st.dep && t <= st.dep.t1) return { h: ho, st, kind: 'dep' }; }
    }
    return null;
  }

  /**
   * Her full pose at t: on a port track or a join if at an active port, else
   * on her record (velocity by difference, nose along her motion).
   */
  pose(s: NpcShip, t: number, out: NpcPose | null = null, w0?: NpcWhere, pick?: { h: Harbour; st: Stay; kind: 'port' | 'arr' | 'dep' } | null): NpcPose {
    const w = w0 ?? this.traffic.whereRecord(s, t, this.pw);
    const sel = pick === undefined ? this.which(s, t, w) : pick;
    const o = out ?? emptyPose(w.frame);
    o.rcs.x = o.rcs.y = o.rcs.z = 0;
    o.still = false;
    o.place = '';
    if (!sel) {
      // On her record.
      o.frame = w.frame;
      o.r.x = w.r.x; o.r.y = w.r.y; o.r.z = w.r.z;
      const f0 = w.frame;
      const r0 = vec3(w.r.x, w.r.y, w.r.z);
      const w2 = this.traffic.whereRecord(s, t + 1, { ...this.pw, r: vec3() });
      if (w2.frame === f0) { o.v.x = w2.r.x - r0.x; o.v.y = w2.r.y - r0.y; o.v.z = w2.r.z - r0.z; }
      else o.v.x = o.v.y = o.v.z = 0;
      const sp = Math.hypot(o.v.x, o.v.y, o.v.z);
      o.q = sp > 1e-3 ? lookAlong(o.v) : o.q;
      o.drive = w.burning;
      o.throttle = w.burning ? 1 : 0;
      o.phase = w.state === 'port' ? 'in port' : w.burning ? 'under power' : 'coasting';
      o.still = w.state === 'port';
      o.src = 'record';
      // Off her timetable (sim/npcloose.ts): her own attitude and drive.
      const lp = this.traffic.loose && this.traffic.isStruck(s, t) ? this.traffic.loose.attitude(s, t) : null;
      if (lp) { o.q = lp.q; o.drive = lp.drive; o.throttle = lp.throttle; o.phase = lp.phase; o.still = false; }
      return o;
    }
    const { h, st, kind } = sel;
    if (kind !== 'port') {
      const j = kind === 'arr' ? st.arr! : st.dep!;
      joinAt(j, t, o.r, o.v);
      o.frame = h.frame;
      const th = joinThrust(j, t, sa);
      const m = Math.hypot(th.x, th.y, th.z);
      o.q = joinAttitude(j, t);
      o.drive = true;
      o.throttle = Math.min(1, m / NPC_CLASSES[s.cls].accel);
      o.phase = kind === 'arr' ? `braking for ${h.port.name}` : `leaving ${h.port.name}`;
      o.src = 'join';
      return o;
    }
    const plan = h.planOf(st);
    const step = plan[stepIndex(plan, t)];
    const q = stepAt(step, Math.min(step.t1, Math.max(step.t0, t)), sr, sv, sa);
    o.phase = step.what;
    o.still = step.still;
    o.drive = step.drive;
    o.src = 'port';
    o.place = this.placeName(h, st, t);
    if (h.isStation) {
      o.frame = h.port.body;
      o.r.x = sr.x; o.r.y = sr.y; o.r.z = sr.z;
      o.v.x = sv.x; o.v.y = sv.y; o.v.z = sv.z;
      o.q = q;
      // Thrusters: her acceleration less the tide (the station's parent's pull here less at the station's centre).
      const P = h.port.body.parent!;
      stateIn(h.port.body, P, t, gr);
      const tide = tideAt(P.def.mu, gr, sr);
      o.rcs.x = sa.x - tide.x; o.rcs.y = sa.y - tide.y; o.rcs.z = sa.z - tide.z;
      o.throttle = 0;
      return o;
    }
    // On the ground's turning frame: into the world's frame.
    const p = h.port;
    const f = pointFrame(p.body, p.lat, p.lon, p.ground, t);
    h.toFrame(sr, t, gr, gv, sv);
    // Express relative to the world itself (the frame body is the world or its parent).
    stateIn(p.body, h.frame, t, pa, pb);
    o.frame = p.body;
    o.r.x = gr.x - pa.x; o.r.y = gr.y - pa.y; o.r.z = gr.z - pa.z;
    o.v.x = gv.x - pb.x; o.v.y = gv.y - pb.y; o.v.z = gv.z - pb.z;
    o.q = qmul(f.q, q);
    if (step.drive) {
      // Her drive holds her up: gravity plus her own acceleration along the up line.
      const g = p.body.def.mu / Math.max(1, Math.hypot(o.r.x, o.r.y, o.r.z)) ** 2;
      o.throttle = Math.min(1, (g + sa.z) / NPC_CLASSES[s.cls].accel);
    } else o.throttle = 0;
    return o;
  }

  private placeName(h: Harbour, st: Stay, t: number): string {
    if (h.isStation) {
      const al = st.alloc!;
      const geo = h.geo!;
      return al.berth >= 0 ? `port ${geo.berths[al.berth].name}${al.mooring >= 0 ? `, mooring ${al.mooring + 1}` : ''}` : `mooring ${al.mooring + 1}`;
    }
    const pads = h.port.pads?.length ?? 0;
    const k = h.spotAt(st, t);
    return k < pads ? `pad ${k + 1}` : `hard standing ${k - pads + 1}`;
  }
}

/** The tide at offset d from a body (mass mu) at R: the pull at R + d less the pull at R. */
export function tideAt(mu: number, R: Vec3, d: Vec3, out = vec3()): Vec3 {
  const x = R.x + d.x, y = R.y + d.y, z = R.z + d.z;
  const r1 = Math.hypot(x, y, z), r0 = Math.hypot(R.x, R.y, R.z);
  const k1 = -mu / (r1 * r1 * r1), k0 = -mu / (r0 * r0 * r0);
  out.x = k1 * x - k0 * R.x; out.y = k1 * y - k0 * R.y; out.z = k1 * z - k0 * R.z;
  return out;
}

export { ZONE };
