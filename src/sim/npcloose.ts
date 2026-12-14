// Ships off their timetables (docs/privateer.md stage P2). A ship fired on
// flees: she burns straight away from whoever fired, at her class's full
// acceleration (less what her damaged drive and radiators allow), for
// FLEE_BURN, then coasts; she never goes back to her timetable
// (Traffic.strike drops her events: her cargo never arrives, so her voyage's
// market effect stops there). With her drive or radiators gone she is
// disabled: a drifting derelict on her orbit, a stand-in Body ('npc:<id>',
// sim/npcmeet.ts) the autopilot can go to. Ready for stage P3 (boarding) by
// her `disabled` flag; nothing boards yet.
//
// Her flight is worked out on a fixed grid of TICK s from the moment she was
// struck (RK4 with her frame body's gravity and her thrust), then on Kepler
// rails from the end of the burn: so where she is at any time is the same
// whatever the frame step or warp, and a save needs only how it began and
// when her drive was cut (`changes`). Her gravity frame is the body her
// sphere is in (a station's parent: stations pull nothing). Pure, DOM-free.
import { elementsFromState, stateAt, vec3, type Elements, type Vec3 } from './kepler';
import type { Quat } from './quat';
import type { Body } from './system';
import { cleanParts, driveFactor, hitAt, hullOf, layoutForHull, soundParts, type Conditions, type HitReport, type PartLayout } from './damage';
import { NPC_CLASSES } from './npcclass';
import { markBlow, packMarks, unpackMarks, type Mark, type MarkHolder, type PackedMark } from './hitmarks';
import { hullFor } from './hulls';
import { TICK } from './combat';
import { NPC_BODY_PREFIX, npcReach } from './npcmeet';
import type { LooseHook, NpcShip, NpcWhere, Traffic } from './traffic';

/** How long she burns away, s. */
export const FLEE_BURN = 600;
/** Below this share of her drive she is disabled (with the drive's own cut-off, damage.ts DRIVE_OUT). */
export const DISABLED_SHARE = 0.02;
/** Her radiators below this: she cannot run her drive at all (no heat store to speak of on a merchantman). */
export const RADIATORS_OUT = 0.1;
/** A single blow taking this much of her hull disables her (a ram: sim/shiphit.ts). */
export const RAM_DISABLE = 0.25;
/** Checkpoints along her burn, every so many grid steps. */
const CHECK = 64;

/** The share of her drive her parts allow: the drive's own (damage.ts), times her radiators' (full down to half, then in proportion, none below RADIATORS_OUT). */
export function npcDriveShare(c: Conditions): number {
  if (c.radiators < RADIATORS_OUT) return 0;
  const share = driveFactor(c) * Math.min(1, c.radiators / 0.5);
  return share < DISABLED_SHARE ? 0 : share;
}

/** Her parts' layout along her hull (damage.ts layoutForHull, her class's length and nose). */
export const npcLayout = (s: NpcShip): PartLayout => layoutForHull(NPC_CLASSES[s.cls].length, NPC_CLASSES[s.cls].nose);

/** What is saved of a loose ship. */
export interface LooseRecord {
  id: string;
  /** When she was struck, and her gravity frame's id; her place and velocity then, relative to it (system axes). */
  t0: number;
  frame: string;
  r: [number, number, number];
  v: [number, number, number];
  /** Her burn's direction (unit, system axes), her full acceleration, m/s^2, and the burn's end. */
  dir: [number, number, number];
  accel: number;
  burnEnd: number;
  /** Her drive share from each time on (grid times): [t, share]. */
  changes: [number, number][];
  parts: Partial<Conditions>;
  casualties: number;
  disabled: boolean;
  /** Who struck her and why (for the log). */
  why: string;
  /** Stage P3 (sim/boarding.ts): when she struck her colours (drive cut, port open), if she has. */
  struckAt?: number;
  /** Hails answered so far, and the last hail's time. */
  hails?: number;
  lastHail?: number;
  /** Her attitude since she went adrift or hove to: held still (no thrusters at work on a derelict). */
  q?: Quat;
  /** She blew her own drive rather than be taken: a hulk, not to be boarded. */
  scuttled?: boolean;
  /** The disabled ship's own choice to strike was rolled (once). */
  rolled?: boolean;
  /** The marks on her hull (sim/hitmarks.ts; save version 15, absent before: none). */
  marks?: PackedMark[];
}

interface Pt { r: Vec3; v: Vec3 }

export class LooseShip {
  readonly frame: Body;
  readonly mu: number;
  parts: Conditions;
  readonly layout: PartLayout;
  /** The marks on her hull (sim/hitmarks.ts), her axes. */
  marks: Mark[];
  /** Grid states every CHECK steps, from the strike on (k = 0, CHECK, 2 CHECK...). */
  private checks: Pt[] = [];
  private cache: { k: number; p: Pt } | null = null;
  private coastEl: Elements | null = null;
  private readonly kEnd: number;

  constructor(readonly ship: NpcShip, readonly rec: LooseRecord, frame: Body) {
    this.frame = frame;
    this.mu = frame.def.mu;
    this.parts = cleanParts(rec.parts);
    this.layout = npcLayout(ship);
    this.marks = unpackMarks(rec.marks);
    this.kEnd = Math.max(0, Math.round((rec.burnEnd - rec.t0) / TICK));
    this.checks.push({ r: vec3(...rec.r), v: vec3(...rec.v) });
  }

  /** Her drive share at grid time t. */
  shareAt(t: number): number {
    let s = 1;
    for (const [tc, sh] of this.rec.changes) if (t >= tc - 1e-9) s = sh;
    return t < this.rec.burnEnd ? s : 0;
  }

  /** Burning at t? */
  burning(t: number): boolean {
    return t >= this.rec.t0 && t < this.rec.burnEnd && this.shareAt(t) > 0 && this.rec.accel > 0;
  }

  /** Her drive's share changes from t on (a hit): t is put on the grid; the path after it is worked out again. */
  setShare(t: number, share: number): void {
    const k = Math.max(0, Math.ceil((t - this.rec.t0) / TICK - 1e-9));
    const tg = this.rec.t0 + k * TICK;
    if (Math.abs(this.shareAt(tg) - share) < 1e-12) return;
    this.rec.changes = this.rec.changes.filter(([tc]) => tc < tg - 1e-9);
    this.rec.changes.push([tg, share]);
    // Forget what was worked out past it.
    this.checks.length = Math.min(this.checks.length, Math.floor(k / CHECK) + 1);
    this.cache = null;
    this.coastEl = null;
  }

  private accel(r: Vec3, t: number, out: Vec3): Vec3 {
    const d = Math.hypot(r.x, r.y, r.z);
    const g = d > 0 ? -this.mu / (d * d * d) : 0;
    out.x = g * r.x; out.y = g * r.y; out.z = g * r.z;
    if (t < this.rec.burnEnd) {
      const a = this.rec.accel * this.shareAt(t);
      out.x += a * this.rec.dir[0]; out.y += a * this.rec.dir[1]; out.z += a * this.rec.dir[2];
    }
    return out;
  }

  /** One RK4 step of h from p at time t (thrust held as at the step's start). */
  private step(p: Pt, t: number, h: number): Pt {
    const a1 = this.accel(p.r, t, vec3());
    const r2 = vec3(p.r.x + 0.5 * h * p.v.x, p.r.y + 0.5 * h * p.v.y, p.r.z + 0.5 * h * p.v.z);
    const v2 = vec3(p.v.x + 0.5 * h * a1.x, p.v.y + 0.5 * h * a1.y, p.v.z + 0.5 * h * a1.z);
    const a2 = this.accel(r2, t, vec3());
    const r3 = vec3(p.r.x + 0.5 * h * v2.x, p.r.y + 0.5 * h * v2.y, p.r.z + 0.5 * h * v2.z);
    const v3 = vec3(p.v.x + 0.5 * h * a2.x, p.v.y + 0.5 * h * a2.y, p.v.z + 0.5 * h * a2.z);
    const a3 = this.accel(r3, t, vec3());
    const r4 = vec3(p.r.x + h * v3.x, p.r.y + h * v3.y, p.r.z + h * v3.z);
    const v4 = vec3(p.v.x + h * a3.x, p.v.y + h * a3.y, p.v.z + h * a3.z);
    const a4 = this.accel(r4, t, vec3());
    return {
      r: vec3(p.r.x + (h / 6) * (p.v.x + 2 * v2.x + 2 * v3.x + v4.x), p.r.y + (h / 6) * (p.v.y + 2 * v2.y + 2 * v3.y + v4.y), p.r.z + (h / 6) * (p.v.z + 2 * v2.z + 2 * v3.z + v4.z)),
      v: vec3(p.v.x + (h / 6) * (a1.x + 2 * a2.x + 2 * a3.x + a4.x), p.v.y + (h / 6) * (a1.y + 2 * a2.y + 2 * a3.y + a4.y), p.v.z + (h / 6) * (a1.z + 2 * a2.z + 2 * a3.z + a4.z)),
    };
  }

  /** Her state at grid step k (0..kEnd). */
  private gridState(k: number): Pt {
    if (this.cache && this.cache.k === k) return this.cache.p;
    const c = Math.floor(k / CHECK);
    while (this.checks.length <= c) {
      // Carry the last checkpoint on to the next.
      const i = this.checks.length - 1;
      let p = this.checks[i];
      for (let j = i * CHECK; j < (i + 1) * CHECK; j++) p = this.step(p, this.rec.t0 + j * TICK, TICK);
      this.checks.push(p);
    }
    let p = this.checks[c];
    for (let j = c * CHECK; j < k; j++) p = this.step(p, this.rec.t0 + j * TICK, TICK);
    this.cache = { k, p };
    return p;
  }

  /** Her place and velocity relative to her frame at t (t at or after her strike). */
  stateAt(t: number, r = vec3(), v = vec3()): { r: Vec3; v: Vec3 } {
    const t0 = this.rec.t0;
    if (t >= this.rec.burnEnd) {
      if (!this.coastEl) {
        const e = this.gridState(this.kEnd);
        this.coastEl = elementsFromState(e.r, e.v, this.mu, this.rec.burnEnd);
      }
      stateAt(this.coastEl, this.mu, t, r, v);
      return { r, v };
    }
    const k = Math.max(0, Math.min(this.kEnd, Math.floor((t - t0) / TICK)));
    const p = this.gridState(k);
    const h = t - (t0 + k * TICK);
    const q = h > 1e-12 ? this.step(p, t0 + k * TICK, h) : p;
    Object.assign(r, q.r);
    Object.assign(v, q.v);
    return { r, v };
  }

  /** Her coasting orbit now (after the burn; during it, her osculating orbit). */
  elements(t: number): Elements {
    if (t >= this.rec.burnEnd && this.coastEl) return this.coastEl;
    const s = this.stateAt(t);
    return t >= this.rec.burnEnd ? this.coastEl! : elementsFromState(s.r, s.v, this.mu, t);
  }

  /**
   * Her attitude: nose away along her burn while burning (her drive towards
   * the shooter), else along her motion; held still once adrift or hove to.
   */
  attitude(t: number): { q: Quat; drive: boolean; throttle: number; phase: string } {
    const on = this.burning(t);
    const phase = this.rec.scuttled ? 'scuttled, a hulk' : this.rec.struckAt !== undefined && t >= this.rec.struckAt ? 'struck, hove to' : this.rec.disabled ? 'disabled, adrift' : on ? 'fleeing under power' : 'fled, coasting';
    if (this.rec.q && !on) return { q: this.rec.q, drive: false, throttle: 0, phase };
    const d = on ? vec3(...this.rec.dir) : this.stateAt(t).v;
    return { q: lookAlong(d), drive: on, throttle: on ? this.shareAt(t) : 0, phase };
  }

  /** Has she struck (by t)? */
  struck(t = Infinity): boolean {
    return this.rec.struckAt !== undefined && t >= this.rec.struckAt;
  }

  /** Her marks with what places them (her class's hull spheres, her layout, her attitude at t). */
  marksOn(t: number): MarkHolder {
    return { list: this.marks, hull: hullFor(this.ship.cls), layout: this.layout, q: t >= this.rec.t0 ? this.attitude(t).q : null };
  }

  /** Hold her attitude still from now (adrift, or hove to). */
  hold(t: number): void {
    if (!this.rec.q) this.rec.q = this.attitude(t).q;
  }
}

/** The ships off their timetables, by index; Traffic's `loose` hook. */
export class LooseShips implements LooseHook {
  readonly map = new Map<number, LooseShip>();
  constructor(readonly traffic: Traffic, readonly bodyById: (id: string) => Body | null) {
    traffic.loose = this;
  }

  get(s: NpcShip): LooseShip | null { return this.map.get(s.idx) ?? null; }

  /**
   * She is fired on at t: where she is then (`frame` any body; r, v relative to
   * it), and the way to burn (away from the shooter, unit, system axes).
   * Takes her off her timetable and sets her running.
   */
  strike(s: NpcShip, t: number, frame: Body, r: Vec3, v: Vec3, away: Vec3, why = 'fired on'): LooseShip {
    const had = this.map.get(s.idx);
    if (had) return had;
    const { f, rr, vv } = gravityFrame(frame, r, v, t);
    const n = Math.hypot(away.x, away.y, away.z) || 1;
    const rec: LooseRecord = {
      id: s.id, t0: t, frame: f.def.id, r: [rr.x, rr.y, rr.z], v: [vv.x, vv.y, vv.z], dir: [away.x / n, away.y / n, away.z / n],
      accel: NPC_CLASSES[s.cls].accel, burnEnd: t + FLEE_BURN, changes: [], parts: soundParts(), casualties: 0, disabled: false, why,
    };
    const ls = new LooseShip(s, rec, f);
    this.map.set(s.idx, ls);
    this.traffic.strike(s, t);
    return ls;
  }

  /**
   * She is rammed at t (sim/shiphit.ts): `frame`, r, v her state just after
   * the blow; `away` the way she would run (from the rammer); the blow takes
   * `damage` of her hull on the parts nearest `at` (her axes). Off her
   * timetable from now on, as when fired on: she flees, burning away, unless
   * the blow disables her (her drive or radiators gone, or RAM_DISABLE of
   * her hull in one blow). Already loose, her path starts again from the
   * blow (her burn, if any is left, goes on). Returns what became of her.
   */
  ram(s: NpcShip, t: number, frame: Body, r: Vec3, v: Vec3, away: Vec3, at: Vec3, damage: number, energy?: number): { ship: LooseShip; fresh: boolean; disabled: boolean; lost: HitReport } {
    const had = this.map.get(s.idx);
    let ls: LooseShip;
    if (!had) ls = this.strike(s, t, frame, r, v, away, 'rammed by the player');
    else {
      // A new path from the blow, her parts and her state kept.
      const { f, rr, vv } = gravityFrame(frame, r, v, t);
      const rec: LooseRecord = {
        ...had.rec, t0: t, frame: f.def.id, r: [rr.x, rr.y, rr.z], v: [vv.x, vv.y, vv.z],
        burnEnd: Math.max(t, had.rec.burnEnd), changes: [[t, had.shareAt(t)]], parts: { ...had.parts },
      };
      ls = new LooseShip(s, rec, f);
      ls.parts = had.parts; // the same object: a fight holding her parts sees the blow
      ls.marks = had.marks;
      this.map.set(s.idx, ls);
    }
    const lost = damage > 0 ? hitAt(ls.parts, ls.layout, at, damage) : { lost: {}, hull: 0, cargo: 0 };
    // Her mark: on the sphere struck, on its side toward her rammer (against `away`).
    if (damage > 0) markBlow(ls.marksOn(t), at, vec3(-away.x, -away.y, -away.z), energy ?? damage * 0.5 * NPC_CLASSES[s.cls].dryTonnes * 1000 * 36, lost.hull, t, lost);
    const was = ls.rec.disabled;
    this.damaged(s, t);
    if (!ls.rec.disabled && (damage >= RAM_DISABLE || hullOf(ls.parts) <= 1e-9)) {
      ls.rec.disabled = true;
      ls.rec.parts = { ...ls.parts };
      ls.hold(t);
      ls.setShare(t, 0);
    }
    return { ship: ls, fresh: !had, disabled: ls.rec.disabled && !was, lost };
  }

  /** Her parts were hit at t: her drive share follows them; disabled if it is gone. Returns true if she was disabled now. */
  damaged(s: NpcShip, t: number): boolean {
    const ls = this.map.get(s.idx);
    if (!ls) return false;
    ls.rec.parts = { ...ls.parts };
    const share = ls.struck(t) || ls.rec.disabled ? 0 : npcDriveShare(ls.parts); // struck, or disabled (by a ram as well): her drive stays cut
    if (share <= 0) ls.hold(t);
    ls.setShare(t, share);
    if (npcDriveShare(ls.parts) <= 0 && !ls.rec.disabled) {
      ls.rec.disabled = true;
      return true;
    }
    return false;
  }

  /**
   * She strikes at t (stage P3): her drive cut, her port opened, her attitude
   * held. Not yet loose (still on her timetable, a promoted ship near the
   * player), she leaves it now where she is (`frame`, r, v), without a burn.
   */
  heaveTo(s: NpcShip, t: number, frame: Body, r: Vec3, v: Vec3, why = 'hailed by the player'): LooseShip {
    let ls = this.map.get(s.idx);
    if (!ls) {
      const { f, rr, vv } = gravityFrame(frame, r, v, t);
      const rec: LooseRecord = {
        id: s.id, t0: t, frame: f.def.id, r: [rr.x, rr.y, rr.z], v: [vv.x, vv.y, vv.z], dir: [1, 0, 0],
        accel: NPC_CLASSES[s.cls].accel, burnEnd: t, changes: [], parts: soundParts(), casualties: 0, disabled: false, why,
      };
      ls = new LooseShip(s, rec, f);
      this.map.set(s.idx, ls);
      this.traffic.strike(s, t);
    }
    if (ls.rec.struckAt === undefined) ls.rec.struckAt = t;
    ls.hold(t);
    ls.setShare(t, 0);
    return ls;
  }

  /** She blew her own drive at t (a boarding gone wrong for her): a hulk, adrift for good, never to be boarded. */
  scuttle(s: NpcShip, t: number): void {
    const ls = this.map.get(s.idx);
    if (!ls) return;
    ls.parts.drive = 0;
    ls.parts.tanks = Math.min(ls.parts.tanks, 0.1);
    ls.parts.structure *= 0.6;
    ls.rec.scuttled = true;
    ls.rec.disabled = true;
    ls.hold(t);
    ls.setShare(t, 0);
    ls.rec.parts = { ...ls.parts };
  }

  /** She is taken as a prize at t: no longer loose (the player's fleet has her); out of the world for the traffic. Returns her last record. */
  take(s: NpcShip, t: number): LooseShip | null {
    const ls = this.map.get(s.idx) ?? null;
    this.map.delete(s.idx);
    this.traffic.remove(s, t);
    return ls;
  }

  /** LooseHook: her place at t. */
  place(s: NpcShip, t: number, w: NpcWhere): boolean {
    const ls = this.map.get(s.idx);
    if (!ls || t < ls.rec.t0) return false;
    ls.stateAt(t, w.r, tmpV);
    w.frame = ls.frame;
    w.state = 'under way';
    w.at = w.from = w.to = null;
    w.next = Infinity;
    w.burning = ls.burning(t);
    w.voyage = null;
    return true;
  }

  attitude(s: NpcShip, t: number) {
    const ls = this.map.get(s.idx);
    return ls && t >= ls.rec.t0 ? ls.attitude(t) : null;
  }

  /** Her stand-in Body (for the autopilot, and a derelict's place on her orbit): 'npc:<id>', her orbit fitted at t. */
  body(s: NpcShip, t: number): Body | null {
    const ls = this.map.get(s.idx);
    if (!ls) return null;
    const P = ls.frame;
    const { r, v } = ls.stateAt(t);
    const def = {
      id: NPC_BODY_PREFIX + s.id, name: s.name, kind: 'ship' as const, parent: P.def.id,
      mu: 0, radius: npcReach(s), color: 0xffffff, elements: ls.elements(t),
    };
    let b = bodies.get(s);
    if (!b) bodies.set(s, (b = { def, parent: P, children: [], orbitMu: P.def.mu, soi: 0, pos: vec3(), vel: vec3(), relPos: vec3(), relVel: vec3() }));
    b.def = def;
    b.parent = P;
    b.orbitMu = P.def.mu;
    Object.assign(b.relPos, r);
    Object.assign(b.relVel, v);
    b.pos.x = P.pos.x + r.x; b.pos.y = P.pos.y + r.y; b.pos.z = P.pos.z + r.z;
    b.vel.x = P.vel.x + v.x; b.vel.y = P.vel.y + v.y; b.vel.z = P.vel.z + v.z;
    return b;
  }

  /** The disabled ones (drifting derelicts, ready for boarding in P3). */
  derelicts(): LooseShip[] {
    return [...this.map.values()].filter((l) => l.rec.disabled);
  }

  snapshot(): LooseRecord[] {
    return [...this.map.values()].map((l) => ({
      ...l.rec, parts: { ...l.parts }, changes: l.rec.changes.map(([a, b]) => [a, b] as [number, number]),
      ...(l.marks.length ? { marks: packMarks(l.marks) } : { marks: undefined }),
    }));
  }

  /** Take saved records back (before Traffic.load restarts the queue: struck ships are left out of it). */
  load(raw: unknown): void {
    this.clear();
    if (!Array.isArray(raw)) return;
    for (const x of raw as Partial<LooseRecord>[]) {
      const s = x && typeof x.id === 'string' ? this.traffic.byId(x.id) : undefined;
      const f = s && typeof x.frame === 'string' ? this.bodyById(x.frame) : null;
      const num = (a: unknown): a is number => typeof a === 'number' && Number.isFinite(a);
      const v3 = (a: unknown): a is [number, number, number] => Array.isArray(a) && a.length === 3 && a.every(num);
      if (!s || !f || !num(x.t0) || !v3(x.r) || !v3(x.v) || !v3(x.dir) || !num(x.accel) || !num(x.burnEnd)) continue;
      const rec: LooseRecord = {
        id: s.id, t0: x.t0, frame: f.def.id, r: x.r, v: x.v, dir: x.dir, accel: x.accel, burnEnd: x.burnEnd,
        changes: Array.isArray(x.changes) ? x.changes.filter((c): c is [number, number] => Array.isArray(c) && num(c[0]) && num(c[1])) : [],
        parts: cleanParts(x.parts), casualties: num(x.casualties) ? x.casualties : 0, disabled: !!x.disabled, why: typeof x.why === 'string' ? x.why : 'fired on',
        ...(num(x.struckAt) ? { struckAt: x.struckAt } : {}), ...(num(x.hails) ? { hails: x.hails } : {}), ...(num(x.lastHail) ? { lastHail: x.lastHail } : {}),
        ...(Array.isArray(x.q) && x.q.length === 4 && x.q.every(num) ? { q: x.q as Quat } : {}), ...(x.scuttled ? { scuttled: true } : {}), ...(x.rolled ? { rolled: true } : {}),
        ...(Array.isArray(x.marks) ? { marks: x.marks } : {}),
      };
      this.map.set(s.idx, new LooseShip(s, rec, f));
      this.traffic.struck.set(s.idx, rec.t0);
    }
  }

  clear(): void {
    for (const l of this.map.values()) this.traffic.struck.delete(l.ship.idx);
    this.map.clear();
  }
}

const tmpV = vec3();

/** A place relative to `frame`, moved up to her gravity frame: from a station (or a rock too small to pull) to a body with a sphere of its own. */
function gravityFrame(frame: Body, r: Vec3, v: Vec3, t: number): { f: Body; rr: Vec3; vv: Vec3 } {
  let f = frame;
  const rr = vec3(r.x, r.y, r.z), vv = vec3(v.x, v.y, v.z);
  const fp = vec3(), fv = vec3();
  while (f.parent && f.def.elements && !(f.soi > 0) && f.def.kind !== 'star') {
    stateAt(f.def.elements, f.orbitMu, t, fp, fv);
    rr.x += fp.x; rr.y += fp.y; rr.z += fp.z;
    vv.x += fv.x; vv.y += fv.y; vv.z += fv.z;
    f = f.parent;
  }
  return { f, rr, vv };
}
const bodies = new WeakMap<NpcShip, Body>();

/** An attitude with the nose (+x) along d, up as near +z as it goes. */
export function lookAlong(d: Vec3): Quat {
  const n = Math.hypot(d.x, d.y, d.z);
  if (!(n > 0)) return [0, 0, 0, 1];
  const x = { x: d.x / n, y: d.y / n, z: d.z / n };
  // Shortest turn from +x to d.
  const dot = x.x;
  if (dot < -0.999999) return [0, 0, 1, 0];
  const cx = 0, cy = -x.z, cz = x.y; // (1,0,0) x d
  const w = 1 + dot;
  const m = Math.hypot(cx, cy, cz, w);
  return [cx / m, cy / m, cz / m, w / m];
}
