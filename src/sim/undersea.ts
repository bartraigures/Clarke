// The smack in play (docs/oceans.md stage O4): where the player is under the
// ice, the bells she rides, the smacks she owns or hires at under-ice
// stations, berths at the station's collars and in the moon pool, the helm's
// keys and readouts, and the saved state. Pure and DOM-free; main.ts wires it
// to the keys, the panel, the camera and the drawing. Generic: every well on
// every ocean world works the same way (well.ts makes them from the records).
//
//   The player's place:
//     ship   aboard the flown ship (anywhere; at a well head she can go down)
//     bell   riding a well's bell (or waiting for it to come to her stop)
//     stop   at the moon-pool hall's quay ('hall') or in the under-ice
//            station ('under'): the station's market and smack yard
//     helm   at the helm of one of her smacks, in the water
//   The flown ship stays landed at the well head while the player is below.
//
//   A smack is either berthed (at one of the station's collars, facing down,
//   or moored in the moon pool) or in the water with the player at her helm:
//   one smack in the water at a time, and she is left only berthed. Berthed,
//   she is held (not stepped). Docking: within a funnel under a collar (or
//   at the surface of the moon pool's basin) the collar's guides draw her in
//   over a few seconds (`haul`); the capture itself is the station's
//   (well.ts COLLAR_CAPTURE), so by hand she must only be brought near.
import { vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import { BAR } from './ocean';
import { STEP, WATER_WARP_MAX, advanceSmack, attitude, neutralBallast, newSmack, noControls, pressureAt, smackReadout, stepSmack, type SmackControls, type SmackState, type WaterEnv } from './hydro';
import { newPilot, pilotStep, type PilotGoal, type PilotState, type PilotWorld } from './phorcyspilot';
import { SMACK, smackFigures } from './smack';
import { WELL, bellGo, bellNow, newBell, rideTime, type Bell, type Collar, type Well } from './well';

/** The smack as a class: bought, hired and sold only at under-ice stations' yards (docs/oceans.md 10.7). */
export const PHORCYS_CLASS = {
  id: 'phorcys' as const,
  name: 'Phorcys',
  /** New, credits (docs/oceans.md 5.2: about 600,000). */
  price: 600_000,
  /** Hired by the day, credits; the yard wants to see three days' hire first. */
  hirePerDay: 2_500,
  /** Resale at a yard: share of new, less her damage. */
  resale: 0.7,
  /** A hired smack lost: the yard's charge, share of new. */
  lostShare: 0.5,
  /** Stores for her crew of 4, days (restocked at any berth). */
  storesDays: 30,
  blurb: '32 m research submarine for the oceans under the ice: crew of 4, rated 500 bar (collapse 700), 8 m/s top, six 20 kW floods, a docking skirt on top for the stations\' collars.',
};

export type LampSetting = 'off' | 'dim' | 'full';
export const LAMP_SETTINGS: readonly LampSetting[] = ['off', 'dim', 'full'];
/** How bright her floods are drawn at each setting (dim: work lights, a twentieth). */
export const LAMP_GAIN: Record<LampSetting, number> = { off: 0, dim: 0.05, full: 1 };

export type Stop = 'head' | 'hall' | 'under';

export type Berth = { kind: 'collar'; id: string } | { kind: 'pool'; slot: number };

export interface Hire { rate: number; since: number }

export interface Haul {
  berth: Berth;
  from: { p: Vec3; q: Quat };
  to: { p: Vec3; q: Quat };
  t0: number;
  T: number;
}

export interface SmackUnit {
  /** Unique, kept in saves ('k1', 'k2', ...). */
  id: string;
  name: string;
  /** The well (its head's site id) whose station or pool she belongs to now. */
  well: string;
  /** Where she is berthed; null: in the water. */
  berth: Berth | null;
  s: SmackState;
  c: SmackControls;
  /** The throttle set by the keys (-1..1); the planes, rudder and thrusters follow the keys held. */
  throttle: number;
  lamps: LampSetting;
  hire: Hire | null;
  /** Home time she last left a berth (her stores run down from then). */
  out: number;
  /** Being drawn into a berth. */
  haul: Haul | null;
  /** Her autopilot (phorcyspilot.ts), or null: flown by hand. */
  pilot: PilotState | null;
}

export type Place =
  | { at: 'ship' }
  | { at: 'bell'; well: string; to: Stop; /** The bell is coming to the player's stop first (she boards when it arrives). */ calling: Stop | null }
  | { at: 'stop'; well: string; stop: 'hall' | 'under' }
  | { at: 'helm'; well: string; smack: string };

/** Docking funnels: how near, how slow and how level she must be for the guides to take her (m, m/s, deg). */
export const DOCK_FUNNEL = {
  collar: { across: 4, below: 6, above: 1, speed: 0.5, tilt: 10 },
  pool: { margin: 2, depth: 8, speed: 0.6, tilt: 15 },
  /** Guides draw her in at this speed, m/s (at least `minT` s). */
  haulSpeed: 0.3,
  minT: 6,
};

/** Her docking skirt's rim, body axes from her midships axis (x forward, z up), m (smack.ts: the skirt at x -4.8, z 3.1). */
export const SKIRT = { x: -4.8, z: 3.5 };

const cr = (n: number) => `${Math.round(n).toLocaleString('en-GB')} cr`;
const D = Math.PI / 180;

/** The skirt's rim relative to her centre of gravity, body axes. */
export function skirtOffset(): Vec3 {
  const f = smackFigures();
  return vec3(SKIRT.x - f.cgX, 0, SKIRT.z - f.cgZ);
}

/** A collar's mouth in the well's water frame (x east, y north, z up from the shaft's axis at the ice's underside). */
export const collarMouth = (w: Well, c: Collar): Vec3 => vec3(c.east, c.north, w.shell - c.depth);

/** Her pose docked at a collar on a heading (deg): the skirt's rim at the mouth, level. */
export function collarPose(w: Well, c: Collar, heading: number): { p: Vec3; q: Quat } {
  const q = attitude(heading), m = collarMouth(w, c), o = qrotate(q, skirtOffset(), vec3());
  return { p: vec3(m.x - o.x, m.y - o.y, m.z - o.z), q };
}

/** Her pose moored in the moon pool's basin, slot 0 or 1 (side by side, along east-west), at the surface. */
export function poolPose(env: WaterEnv, slot: number, heading = 90): { p: Vec3; q: Quat } {
  const y = slot === 0 ? 4.5 : -4.5;
  return { p: vec3(0, y, env.topZ - 2), q: attitude(heading) };
}

/** Pitch and roll off level, deg. */
function tilt(q: Quat): number {
  const up = qrotate(q, vec3(0, 0, 1), vec3());
  return Math.acos(Math.max(-1, Math.min(1, up.z))) / D;
}
/** Heading, deg (clockwise from north). */
function headingOf(q: Quat): number {
  const f = qrotate(q, vec3(1, 0, 0), vec3());
  return ((Math.atan2(f.x, f.y) / D) + 360) % 360;
}
/** Speed through the water, m/s. */
const speedOf = (s: SmackState) => Math.hypot(s.v.x, s.v.y, s.v.z);

function slerp(a: Quat, b: Quat, k: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const bb: Quat = d < 0 ? [-b[0], -b[1], -b[2], -b[3]] : b;
  d = Math.abs(d);
  if (d > 0.9995) {
    const r: Quat = [a[0] + (bb[0] - a[0]) * k, a[1] + (bb[1] - a[1]) * k, a[2] + (bb[2] - a[2]) * k, a[3] + (bb[3] - a[3]) * k];
    const n = Math.hypot(...r);
    return [r[0] / n, r[1] / n, r[2] / n, r[3] / n];
  }
  const th = Math.acos(d), s = Math.sin(th), wa = Math.sin((1 - k) * th) / s, wb = Math.sin(k * th) / s;
  return [a[0] * wa + bb[0] * wb, a[1] * wa + bb[1] * wb, a[2] * wa + bb[2] * wb, a[3] * wa + bb[3] * wb];
}

/** A berth's place in words. */
export function berthName(w: Well, b: Berth): string {
  return b.kind === 'collar' ? `collar ${b.id} of ${w.station.name}` : `the moon pool of ${w.name}`;
}

/** Where a berth leaves the player when she docks there. */
const stopOf = (b: Berth): 'hall' | 'under' => (b.kind === 'collar' ? 'under' : 'hall');

/** The keys held at the helm, as her controls (planes and rudder full while held; shift: fine). */
export function helmControls(u: SmackUnit, held: ReadonlySet<string>): void {
  const k = (key: string) => (held.has(key) ? 1 : 0);
  const fine = held.has('shift') ? 0.3 : 1;
  const c = u.c;
  c.throttle = u.throttle;
  c.planes = (k('s') - k('w')) * fine; // s: nose up (rise); w: nose down (dive)
  c.rudder = (k('d') - k('a')) * fine;
  c.heave = (k('i') - k('k')) * fine;
  c.sway = (k('l') - k('j')) * fine;
  const pump = k('q') - k('e'); // q: flood (heavier); e: pump out (lighter)
  c.pump = pump * fine;
  if (pump !== 0) c.trimTo = null; // the hand pump takes over from a trim
}

export interface UnderSnap {
  seq: number;
  place: Place;
  smacks: (Omit<SmackUnit, 'haul' | 'pilot'> & { pilot?: PilotState | null })[];
  /** Each well's bell: where it is, m below the head, and the stop it was riding to (null: at rest). */
  bells: { well: string; z: number; to: Stop | null }[];
}

/** What the player does under the ice. */
export class Undersea {
  place: Place = { at: 'ship' };
  smacks: SmackUnit[] = [];
  bells = new Map<string, Bell>();
  /** Charges for hired smacks lost, credits, for the caller to take from the purse (then zero it). */
  owed = 0;
  private seq = 1;

  constructor(
    /** A well by id. */
    readonly wellOf: (id: string) => Well | undefined,
    /** A well's water (hydro.ts wellWater, cached by the caller). */
    private envOf: (w: Well) => WaterEnv,
  ) {}

  bellFor(w: Well): Bell {
    let b = this.bells.get(w.id);
    if (!b) this.bells.set(w.id, (b = newBell(w)));
    return b;
  }

  byId(id: string): SmackUnit | undefined {
    return this.smacks.find((u) => u.id === id);
  }

  /** The well the player is at (null: aboard the ship). */
  well(): Well | null {
    return this.place.at === 'ship' ? null : this.wellOf(this.place.well) ?? null;
  }

  /** The smack at the helm, if any. */
  helm(): SmackUnit | null {
    return this.place.at === 'helm' ? this.byId(this.place.smack) ?? null : null;
  }

  /** Smacks berthed at a well (its collars and its pool). */
  berthedAt(wellId: string): SmackUnit[] {
    return this.smacks.filter((u) => u.well === wellId && u.berth);
  }

  /** The smack to draw at a well: the one at the helm, else one being hauled in, else the first berthed there. */
  shown(wellId: string): SmackUnit | null {
    const h = this.helm();
    if (h && h.well === wellId) return h;
    return this.smacks.find((u) => u.well === wellId && u.haul) ?? this.berthedAt(wellId)[0] ?? null;
  }

  /** Under the ice (not aboard the ship). */
  get below(): boolean {
    return this.place.at !== 'ship';
  }

  /** Warp is held to the water's cap while riding the bell or at the helm. */
  warpCap(): number {
    return this.place.at === 'bell' || this.place.at === 'helm' ? WATER_WARP_MAX : Infinity;
  }

  // ------------------------------------------------------------ the bell

  /**
   * Ride the bell to a stop. From the ship she must be landed at this well's
   * head (`atHead`); else she must be at one of its stops. If the bell is not
   * at her stop it is called there first. Returns why not, or null.
   */
  ride(w: Well, to: Stop, t: number, atHead: boolean): string | null {
    const p = this.place;
    let from: Stop;
    if (p.at === 'ship') {
      if (!atHead) return `Land at ${w.name}'s pads first: the bell runs from its head`;
      from = 'head';
    } else if (p.at === 'stop' && p.well === w.id) from = p.stop;
    else if (p.at === 'bell' && p.well === w.id) from = 'head'; // (a change of mind on the way: it carries on from where it is)
    else if (p.at === 'helm') return 'Dock her first: at a collar or in the moon pool (g)';
    else return `Not at ${w.name}`;
    const b = this.bellFor(w);
    if (p.at === 'bell') {
      if (p.calling) return 'Wait for the bell';
      bellGo(w, b, to, t);
      this.place = { at: 'bell', well: w.id, to, calling: null };
      return null;
    }
    if (from === to) return `Already at the ${to === 'head' ? 'head' : to === 'hall' ? 'moon-pool hall' : 'station'}`;
    const now = bellNow(w, b, t);
    if (Math.abs(now.z - w.stops[from]) > 0.5 || now.moving) {
      bellGo(w, b, from, t);
      this.place = { at: 'bell', well: w.id, to, calling: from };
      return null;
    }
    bellGo(w, b, to, t);
    this.place = { at: 'bell', well: w.id, to, calling: null };
    return null;
  }

  /** Stop the bell where it is (riding): it brakes to a stand; the player stays aboard. */
  stopBell(t: number): string | null {
    const p = this.place;
    if (p.at !== 'bell' || p.calling) return 'Not riding the bell';
    const w = this.wellOf(p.well)!;
    const b = this.bellFor(w), now = bellNow(w, b, t);
    if (!now.moving) return null;
    const stopAt = now.z + Math.sign(now.v) * (now.v * now.v) / 2;
    bellGo(w, b, Math.max(0, Math.min(w.stops.under, stopAt)), t);
    return null;
  }

  /** The bell now at the player's well (null: no well). */
  bellNow(t: number) {
    const w = this.well();
    return w ? { well: w, ...bellNow(w, this.bellFor(w), t) } : null;
  }

  // ------------------------------------------------------------ the yard

  /** Why the yard here will not sell or hire (null: it will). */
  yardRefusal(): string | null {
    const p = this.place;
    if (p.at !== 'stop' || p.stop !== 'under') return 'Phorcyses are built, sold and hired at the under-ice stations: ride the bell down to one';
    const w = this.wellOf(p.well);
    if (!w?.station.yard.includes('phorcys')) return `${w?.station.name ?? 'This station'} has no phorcys yard`;
    return null;
  }

  /** A free berth at a well: a collar first, then the moon pool. */
  freeBerth(w: Well): Berth | null {
    const taken = this.smacks.filter((u) => u.well === w.id).map((u) => u.berth ?? u.haul?.berth).filter((b): b is Berth => !!b);
    for (const c of w.station.collars) if (!taken.some((b) => b.kind === 'collar' && b.id === c.id)) return { kind: 'collar', id: c.id };
    for (let slot = 0; slot < WELL.hall.moorings; slot++) if (!taken.some((b) => b.kind === 'pool' && b.slot === slot)) return { kind: 'pool', slot };
    return null;
  }

  private place_(w: Well, u: SmackUnit, b: Berth, heading?: number): void {
    const env = this.envOf(w);
    const pose = b.kind === 'collar' ? collarPose(w, w.station.collars.find((c) => c.id === b.id)!, heading ?? 90) : poolPose(env, b.slot, heading ?? 90);
    u.s.p = pose.p;
    u.s.q = pose.q;
    u.s.v = vec3();
    u.s.w = vec3();
    u.berth = b;
    u.well = w.id;
    u.haul = null;
  }

  private add(w: Well, t: number, hire: Hire | null): SmackUnit | string {
    const b = this.freeBerth(w);
    if (!b) return `No free berth at ${w.station.name}: its collars and moon pool are full`;
    const env = this.envOf(w);
    const n = this.smacks.length + 1;
    const s = newSmack(env, vec3(), t);
    const u: SmackUnit = { id: `k${this.seq++}`, name: `Phorcys ${n}`, well: w.id, berth: b, s, c: noControls(), throttle: 0, lamps: 'full', hire, out: t, haul: null, pilot: null };
    this.place_(w, u, b);
    u.s.ballast = neutralBallast(env, u.s);
    this.smacks.push(u);
    return u;
  }

  /** Buy a smack at the yard here (the purse is the caller's): her, or why not. */
  buy(t: number, credits: number): SmackUnit | string {
    const no = this.yardRefusal();
    if (no) return no;
    if (credits < PHORCYS_CLASS.price) return `A phorcys costs ${cr(PHORCYS_CLASS.price)}; you have ${cr(credits)}`;
    return this.add(this.well()!, t, null);
  }

  /** Hire a smack here by the day, settled when she is handed back. */
  hire(t: number, credits: number): SmackUnit | string {
    const no = this.yardRefusal();
    if (no) return no;
    const rate = PHORCYS_CLASS.hirePerDay;
    if (credits < 3 * rate) return `Hire is ${cr(rate)} a day, settled on return; the yard wants to see ${cr(3 * rate)}`;
    return this.add(this.well()!, t, { rate, since: t });
  }

  /** The hire owed so far: whole days, one at least. */
  static hireBill(h: Hire, t: number): number {
    return Math.max(1, Math.ceil((t - h.since) / 86400 - 1e-9)) * h.rate;
  }

  /** Resale: 70% of new, less her damage. */
  static resale(u: SmackUnit): number {
    return Math.round(PHORCYS_CLASS.resale * PHORCYS_CLASS.price * Math.max(0, Math.min(1, u.s.hull)));
  }

  /** Sell her (or hand her back, hired) at the yard here: credits to the purse (negative: the hire owed), or why not. */
  sell(id: string, t: number): number | string {
    const no = this.yardRefusal();
    if (no) return no;
    const u = this.byId(id);
    if (!u) return 'No such phorcys';
    if (!u.berth || u.well !== this.well()!.id) return `${u.name} must be berthed here`;
    this.smacks = this.smacks.filter((x) => x !== u);
    return u.hire ? -Undersea.hireBill(u.hire, t) : Undersea.resale(u);
  }

  /** Repair her at the yard here: the price (credits), or why not. Commit false: just quote. */
  repair(id: string, credits: number, commit = true): number | string {
    const no = this.yardRefusal();
    if (no) return no;
    const u = this.byId(id);
    if (!u?.berth || u.well !== this.well()!.id) return 'Berth her here first';
    const price = Math.round((1 - u.s.hull) * 0.25 * PHORCYS_CLASS.price);
    if (price <= 0) return 0;
    if (price > credits) return `Repairs cost ${cr(price)}; you have ${cr(credits)}`;
    if (commit) {
      u.s.hull = 1;
      for (const k of Object.keys(u.s.parts) as (keyof SmackState['parts'])[]) u.s.parts[k] = 1;
      u.s.lastHit = null;
      if (u.s.dropped) u.s.dropped = false; // new drop weights fitted
    }
    return price;
  }

  // ------------------------------------------------------------ the helm

  /** Board a berthed smack at the player's stop and cast off: the player takes her helm. */
  launch(id: string | undefined, t: number): SmackUnit | string {
    const p = this.place;
    if (p.at !== 'stop') return p.at === 'helm' ? 'At the helm already' : 'Be at the station or the moon-pool hall first';
    const here = this.berthedAt(p.well).filter((u) => stopOf(u.berth!) === p.stop);
    const u = id ? here.find((x) => x.id === id) : here[0];
    if (!u) {
      const elsewhere = id ? this.byId(id) : this.berthedAt(p.well)[0];
      if (elsewhere?.berth) return `${elsewhere.name} is at ${p.stop === 'under' ? 'the moon pool: ride the bell to the hall' : "the station: ride the bell down"}`;
      return this.smacks.length ? 'No phorcys of yours berthed here' : 'No phorcys: buy or hire one at an under-ice station\'s yard';
    }
    if (u.s.lost) return `${u.name} is lost`;
    const w = this.wellOf(u.well)!, env = this.envOf(w);
    // Cast off: the guides let go; from a collar a touch heavy, so she sinks clear.
    const fromCollar = u.berth!.kind === 'collar';
    u.berth = null;
    u.haul = null;
    u.s.t = Math.ceil(t / STEP) * STEP;
    u.s.v = vec3();
    u.s.w = vec3();
    u.s.ballast = Math.min(SMACK.ballastCap, neutralBallast(env, u.s) + (fromCollar ? 200 : 0));
    u.c = noControls();
    u.throttle = 0;
    u.pilot = null;
    u.out = t;
    this.place = { at: 'helm', well: w.id, smack: u.id };
    return u;
  }

  /** The berth she could be drawn into now, and how far she is from it; or why not. */
  dockCheck(u: SmackUnit): { berth: Berth; dist: number } | string {
    const w = this.wellOf(u.well)!, env = this.envOf(w), s = u.s;
    const F = DOCK_FUNNEL;
    const spd = speedOf(s), tl = tilt(s.q);
    // The collars: her skirt's rim under a free collar's mouth.
    const sk = qrotate(s.q, skirtOffset(), vec3());
    const rim = vec3(s.p.x + sk.x, s.p.y + sk.y, s.p.z + sk.z);
    const taken = (b: Berth) => this.smacks.some((x) => x !== u && x.well === w.id && ((x.berth && same(x.berth, b)) || (x.haul && same(x.haul.berth, b))));
    let best: { berth: Berth; dist: number; why: string | null } | null = null;
    for (const c of w.station.collars) {
      const m = collarMouth(w, c), across = Math.hypot(rim.x - m.x, rim.y - m.y), below = m.z - rim.z;
      const dist = Math.hypot(across, below);
      const b: Berth = { kind: 'collar', id: c.id };
      let why: string | null = null;
      if (taken(b)) why = `collar ${c.id} is taken`;
      else if (across > F.collar.across || below > F.collar.below || below < -F.collar.above) why = `bring her docking skirt within ${F.collar.across} m under collar ${c.id} (now ${across.toFixed(1)} m across, ${below.toFixed(1)} m below)`;
      else if (spd > F.collar.speed) why = `slow to ${F.collar.speed} m/s (${spd.toFixed(2)})`;
      else if (tl > F.collar.tilt) why = `level her within ${F.collar.tilt}° (${tl.toFixed(0)}° off)`;
      if (!best || (best.why && !why) || (!!best.why === !!why && dist < best.dist)) best = { berth: b, dist, why };
    }
    // The moon pool: at the surface of the basin under the hall.
    const r = Math.hypot(s.p.x, s.p.y);
    if (r < WELL.basin.radius && s.p.z > env.topZ - WELL.basin.depth) {
      const slot = [0, 1].slice(0, WELL.hall.moorings).find((k) => !taken({ kind: 'pool', slot: k }));
      let why: string | null = null;
      if (slot === undefined) why = 'the moon pool\'s moorings are taken';
      else if (env.topZ - s.p.z > F.pool.depth) why = `surface first: ${(env.topZ - s.p.z).toFixed(0)} m under the pool (pump out, e)`;
      else if (r > WELL.basin.radius - F.pool.margin) why = 'come into the middle of the pool';
      else if (spd > F.pool.speed) why = `slow to ${F.pool.speed} m/s (${spd.toFixed(2)})`;
      else if (tl > F.pool.tilt) why = `level her within ${F.pool.tilt}° (${tl.toFixed(0)}° off)`;
      const dist = env.topZ - s.p.z;
      if (slot !== undefined && (!why || !best || best.why)) best = { berth: { kind: 'pool', slot }, dist, why };
    }
    if (!best) return 'No collar or moon pool here';
    return best.why ? `Not yet: ${best.why}` : { berth: best.berth, dist: best.dist };
  }

  /** Dock (g): the guides draw her into the berth in reach. Returns what happens, or why not. */
  dock(t: number): string {
    const u = this.helm();
    if (!u) return 'Not at a phorcys\'s helm';
    return this.dockUnit(u, t);
  }

  /** The guides draw a smack in the water into the berth in reach (the helm's g, or her autopilot). */
  dockUnit(u: SmackUnit, t: number): string {
    if (u.haul) return 'The guides have her';
    if (u.berth) return `${u.name} is berthed`;
    if (u.s.lost) return `${u.name} is lost`;
    const ck = this.dockCheck(u);
    if (typeof ck === 'string') return ck;
    const w = this.wellOf(u.well)!, env = this.envOf(w), b = ck.berth;
    const heading = headingOf(u.s.q);
    const to = b.kind === 'collar' ? collarPose(w, w.station.collars.find((c) => c.id === b.id)!, heading)
      : poolPose(env, b.slot, Math.abs(((heading - 90 + 540) % 360) - 180) < 90 ? 90 : 270);
    const d = Math.hypot(to.p.x - u.s.p.x, to.p.y - u.s.p.y, to.p.z - u.s.p.z);
    u.haul = { berth: b, from: { p: { ...u.s.p }, q: [...u.s.q] as Quat }, to, t0: t, T: Math.max(DOCK_FUNNEL.minT, d / DOCK_FUNNEL.haulSpeed) };
    u.throttle = 0;
    u.c = noControls();
    u.pilot = null;
    return `The guides have her: into ${berthName(w, b)} in ${Math.round(u.haul.T)} s`;
  }

  // ------------------------------------------------------------ the autopilot (phorcyspilot.ts)

  /** Engage her autopilot on a goal (the smack at the helm). Returns what she will do, or why not. */
  autopilot(goal: PilotGoal, t: number): string {
    const u = this.helm();
    if (!u) return 'Not at a phorcys\'s helm';
    if (u.haul) return 'The guides have her';
    if (u.s.lost) return `${u.name} is lost`;
    u.pilot = newPilot(goal, t, headingOf(u.s.q));
    const w = this.wellOf(u.well)!;
    if (goal.kind === 'home') {
      const W = this.pilotWorld(u, w);
      const free = goal.to === 'auto' && W.freeCollars.length;
      if (!free && !W.poolFree) {
        u.pilot = null;
        return `No free collar at ${w.station.name} and no free mooring in the moon pool`;
      }
      return goal.to === 'pool' || !free ? `Autopilot: home to the moon pool of ${w.name} (up the shaft)` : `Autopilot: home to ${w.station.name}, to dock`;
    }
    return `Autopilot: ${goal.kind}`;
  }

  /** Hand her back to the helm (the player's keys take over): what the pilot left on is kept steady. */
  manual(u: SmackUnit | null = this.helm()): boolean {
    if (!u?.pilot) return false;
    u.pilot = null;
    u.throttle = Math.max(-1, Math.min(1, Math.round(u.c.throttle * 50) / 50));
    Object.assign(u.c, { planes: 0, rudder: 0, heave: 0, sway: 0, pump: 0 });
    return true;
  }

  /** What her autopilot needs to know of the well: free collars and moorings (others' berths and hauls). */
  pilotWorld(u: SmackUnit, w: Well = this.wellOf(u.well)!): PilotWorld {
    const taken = this.smacks.filter((x) => x !== u && x.well === w.id).map((x) => x.berth ?? x.haul?.berth).filter((b): b is Berth => !!b);
    const freeCollars = w.station.collars.filter((c) => !taken.some((b) => b.kind === 'collar' && b.id === c.id));
    let poolFree = false;
    for (let slot = 0; slot < WELL.hall.moorings; slot++) if (!taken.some((b) => b.kind === 'pool' && b.slot === slot)) poolFree = true;
    return { well: w, env: this.envOf(w), freeCollars, poolFree };
  }

  /**
   * Step a smack in the water to home time tEnd (whole grid steps; not past
   * maxSteps): her autopilot, if engaged, sets her controls before every
   * step (the same at any warp), and calls the guides when she is in reach.
   * Returns news (docking, the autopilot done).
   */
  advance(u: SmackUnit, tEnd: number, maxSteps = 40000): string[] {
    if (u.berth || u.haul) return [];
    const w = this.wellOf(u.well)!, env = this.envOf(w);
    if (!u.pilot) {
      advanceSmack(env, u.s, u.c, tEnd, maxSteps);
      return [];
    }
    const news: string[] = [];
    const W = this.pilotWorld(u, w);
    let n = 0;
    while (u.pilot && u.s.t + STEP <= tEnd + 1e-9 && n < maxSteps) {
      const act = pilotStep(W, u.s, u.pilot, u.c, STEP);
      if (act && 'done' in act) {
        news.push(`Autopilot off: ${act.done}`);
        this.manual(u);
        u.throttle = 0;
        u.c.throttle = 0;
        break;
      }
      if (act && 'dock' in act) {
        const r = this.dockUnit(u, u.s.t);
        if (u.haul) {
          news.push(r);
          return news;
        }
      }
      stepSmack(env, u.s, u.c);
      n++;
    }
    if (!u.pilot && !u.haul) advanceSmack(env, u.s, u.c, tEnd, maxSteps - n);
    return news;
  }

  /** Lamps: off, dim, full, and round again (or set). */
  lamps(set?: LampSetting): LampSetting | string {
    const u = this.helm();
    if (!u) return 'Not at a phorcys\'s helm';
    u.lamps = set ?? LAMP_SETTINGS[(LAMP_SETTINGS.indexOf(u.lamps) + 1) % LAMP_SETTINGS.length];
    return u.lamps;
  }

  /** Throttle by a step (+ ahead), or all stop (null). */
  throttle(step: number | null): number {
    const u = this.helm();
    if (!u) return 0;
    u.throttle = step === null ? 0 : Math.max(-1, Math.min(1, Math.round((u.throttle + step) * 100) / 100));
    if (step === null) Object.assign(u.c, { heave: 0, sway: 0, pump: 0, planes: 0, rudder: 0 });
    return u.throttle;
  }

  /** Trim to neutral where she is (the pump holds it until the hand pump is used). */
  trim(): number | null {
    const u = this.helm();
    if (!u) return null;
    const w = this.wellOf(u.well)!;
    u.c.trimTo = Math.max(0, Math.min(SMACK.ballastCap, neutralBallast(this.envOf(w), u.s)));
    return u.c.trimTo;
  }

  // ------------------------------------------------------------ each frame

  /**
   * Settle what time has done: bells arrived (the player steps out, or boards
   * a bell she called), hauls finished (she is berthed; the player steps into
   * the station or the hall), a smack lost at the helm. Returns news.
   */
  tick(t: number): string[] {
    const news: string[] = [];
    const p = this.place;
    if (p.at === 'bell') {
      const w = this.wellOf(p.well);
      if (!w) this.place = { at: 'ship' };
      else {
        const b = this.bellFor(w), now = bellNow(w, b, t);
        if (!now.moving) {
          if (p.calling) {
            if (Math.abs(now.z - w.stops[p.calling]) < 0.5) {
              bellGo(w, b, p.to, t);
              this.place = { ...p, calling: null };
              news.push(`The bell is here: down to ${p.to === 'under' ? w.station.name : p.to === 'hall' ? 'the moon-pool hall' : 'the head'}`);
            } else bellGo(w, b, p.calling, t);
          } else if (Math.abs(now.z - w.stops[p.to]) < 0.5) {
            if (p.to === 'head') {
              this.place = { at: 'ship' };
              news.push(`Up at ${w.name}'s head: back aboard`);
            } else {
              this.place = { at: 'stop', well: w.id, stop: p.to };
              news.push(p.to === 'under' ? `At ${w.station.name}: its market (b) and phorcys yard` : `At the moon-pool hall of ${w.name}`);
            }
          }
        }
      }
    }
    for (const u of this.smacks) {
      if (u.haul) {
        const h = u.haul, k = Math.max(0, Math.min(1, (t - h.t0) / h.T)), e = k * k * (3 - 2 * k);
        u.s.p = vec3(h.from.p.x + (h.to.p.x - h.from.p.x) * e, h.from.p.y + (h.to.p.y - h.from.p.y) * e, h.from.p.z + (h.to.p.z - h.from.p.z) * e);
        u.s.q = slerp(h.from.q, h.to.q, e);
        u.s.v = vec3();
        u.s.w = vec3();
        u.s.t = Math.floor(t / STEP) * STEP;
        if (k >= 1) {
          const w = this.wellOf(u.well)!;
          u.berth = h.berth;
          u.haul = null;
          u.s.p = h.to.p;
          u.s.q = h.to.q;
          u.out = t; // stores made up
          const here = this.place;
          if (here.at === 'helm' && here.smack === u.id) this.place = { at: 'stop', well: w.id, stop: stopOf(h.berth) };
          news.push(`${u.name} is berthed at ${berthName(w, h.berth)}`);
        }
      } else if (u.berth) {
        u.s.t = Math.floor(t / STEP) * STEP;
      }
    }
    const h = this.helm();
    if (h?.s.lost) {
      const w = this.wellOf(h.well)!;
      this.smacks = this.smacks.filter((x) => x !== h);
      this.place = { at: 'stop', well: w.id, stop: 'under' };
      news.push(`${h.name} is lost (${h.s.lost}). ${w.station.name}'s boats bring her crew in`);
      if (h.hire) {
        this.owed += Undersea.lostCharge();
        news.push(`hire: ${cr(Undersea.lostCharge())} owed to the yard for her`);
      }
    }
    return news;
  }

  /** The charge for a hired smack lost (the caller takes it from the purse when tick reports one). */
  static lostCharge(): number {
    return PHORCYS_CLASS.lostShare * PHORCYS_CLASS.price;
  }

  // ------------------------------------------------------------ saving

  snapshot(t: number): UnderSnap {
    // A haul in progress is saved as done.
    const smacks = this.smacks.map((u) => {
      const s = u.haul ? { ...u.s, p: { ...u.haul.to.p }, q: [...u.haul.to.q] as Quat } : u.s;
      return {
        id: u.id, name: u.name, well: u.well, berth: u.haul ? u.haul.berth : u.berth,
        s: { ...s, p: { ...s.p }, q: [...s.q] as Quat, v: { ...s.v }, w: { ...s.w }, parts: { ...s.parts }, lastHit: s.lastHit ? { ...s.lastHit } : null },
        c: { ...u.c }, throttle: u.throttle, lamps: u.lamps, hire: u.hire ? { ...u.hire } : null, out: u.out,
        pilot: u.pilot && !u.haul ? (JSON.parse(JSON.stringify(u.pilot)) as PilotState) : null,
      };
    });
    let place: Place = { ...this.place };
    const hp = this.helm();
    if (hp?.haul) place = { at: 'stop', well: hp.well, stop: stopOf(hp.haul.berth) };
    const bells = [...this.bells.entries()].map(([id, b]) => {
      const w = this.wellOf(id);
      const now = w ? bellNow(w, b, t) : { z: b.z, moving: false };
      return { well: id, z: now.z, to: b.ride && now.moving ? (w ? stopNear(w, b.ride.to) : null) : null };
    });
    return { seq: this.seq, place, smacks, bells };
  }

  restore(snap: unknown, t: number): void {
    this.place = { at: 'ship' };
    this.smacks = [];
    this.bells.clear();
    this.seq = 1;
    const d = readUnderSave(snap);
    if (!d) return;
    this.seq = d.seq;
    for (const x of d.smacks) {
      if (!this.wellOf(x.well)) continue;
      this.smacks.push({ ...x, haul: null, pilot: x.pilot ?? null });
    }
    for (const b of d.bells) {
      const w = this.wellOf(b.well);
      if (!w) continue;
      const bell: Bell = { z: Math.max(0, Math.min(w.stops.under, b.z)), ride: null };
      this.bells.set(w.id, bell);
      if (b.to) bellGo(w, bell, b.to, t);
    }
    const p = d.place;
    const w = p.at === 'ship' ? null : this.wellOf(p.well);
    if (p.at !== 'ship' && !w) return;
    if (p.at === 'helm' && !this.smacks.some((u) => u.id === p.smack && !u.berth)) {
      this.place = { at: 'stop', well: p.well, stop: 'under' };
      return;
    }
    this.place = p;
    if (p.at === 'bell' && w) {
      const b = this.bellFor(w);
      if (!b.ride) bellGo(w, b, p.calling ?? p.to, t);
    }
  }
}

const same = (a: Berth, b: Berth) => (a.kind === 'collar' ? b.kind === 'collar' && a.id === b.id : b.kind === 'pool' && a.slot === b.slot);

/** The stop at depth z (a ride's end), or null if it is not one. */
function stopNear(w: Well, z: number): Stop | null {
  for (const k of ['head', 'hall', 'under'] as Stop[]) if (Math.abs(w.stops[k] - z) < 0.5) return k;
  return null;
}

// ---------------------------------------------------------------- the save

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const isVec = (x: any): x is Vec3 => !!x && isNum(x.x) && isNum(x.y) && isNum(x.z);
const isStop = (x: unknown): x is Stop => x === 'head' || x === 'hall' || x === 'under';

function readBerth(b: any): Berth | null | undefined {
  if (b === null) return null;
  if (b?.kind === 'collar' && isStr(b.id)) return { kind: 'collar', id: b.id };
  if (b?.kind === 'pool' && Number.isInteger(b.slot) && b.slot >= 0) return { kind: 'pool', slot: b.slot };
  return undefined;
}

function readPlace(p: any): Place {
  if (p?.at === 'bell' && isStr(p.well) && isStop(p.to)) return { at: 'bell', well: p.well, to: p.to, calling: isStop(p.calling) ? p.calling : null };
  if (p?.at === 'stop' && isStr(p.well) && (p.stop === 'hall' || p.stop === 'under')) return { at: 'stop', well: p.well, stop: p.stop };
  if (p?.at === 'helm' && isStr(p.well) && isStr(p.smack)) return { at: 'helm', well: p.well, smack: p.smack };
  return { at: 'ship' };
}

/** Check and clean a saved `oceans` section (null: nothing usable). Anything malformed is dropped, not thrown. */
export function readUnderSave(d: unknown): UnderSnap | null {
  if (!d || typeof d !== 'object') return null;
  const o = d as any;
  const smacks: UnderSnap['smacks'] = [];
  const ids = new Set<string>();
  for (const x of Array.isArray(o.smacks) ? o.smacks : []) {
    const s = x?.s;
    if (!isStr(x?.id) || ids.has(x.id) || !isStr(x.well) || !s || !isVec(s.p) || !isVec(s.v) || !isVec(s.w) || !Array.isArray(s.q) || s.q.length !== 4 || !s.q.every(isNum)) continue;
    if (!isNum(s.t) || !isNum(s.ballast) || !isNum(s.hull)) continue;
    const berth = readBerth(x.berth);
    if (berth === undefined) continue;
    ids.add(x.id);
    const parts = { bow: 1, hull: 1, planes: 1, pumpjet: 1, thrusters: 1, mast: 1 };
    for (const k of Object.keys(parts) as (keyof typeof parts)[]) if (isNum(s.parts?.[k])) parts[k] = Math.max(0, Math.min(1, s.parts[k]));
    const c = { ...noControls(), ...(x.c && typeof x.c === 'object' ? x.c : {}) };
    for (const k of ['throttle', 'planes', 'rudder', 'heave', 'sway', 'pump'] as const) if (!isNum(c[k])) c[k] = 0;
    if (c.trimTo !== null && !isNum(c.trimTo)) c.trimTo = null;
    smacks.push({
      id: x.id, name: isStr(x.name) ? x.name : x.id, well: x.well, berth,
      s: {
        t: s.t, p: { x: s.p.x, y: s.p.y, z: s.p.z }, q: [s.q[0], s.q[1], s.q[2], s.q[3]], v: { x: s.v.x, y: s.v.y, z: s.v.z }, w: { x: s.w.x, y: s.w.y, z: s.w.z },
        ballast: Math.max(0, Math.min(SMACK.ballastCap, s.ballast)), dropped: !!s.dropped, hull: Math.max(0, Math.min(1, s.hull)), parts,
        lost: isStr(s.lost) ? s.lost : null, lastHit: null,
      },
      c, throttle: isNum(x.throttle) ? Math.max(-1, Math.min(1, x.throttle)) : 0,
      lamps: LAMP_SETTINGS.includes(x.lamps) ? x.lamps : 'full',
      hire: x.hire && isNum(x.hire.rate) && isNum(x.hire.since) ? { rate: x.hire.rate, since: x.hire.since } : null,
      out: isNum(x.out) ? x.out : s.t,
      pilot: berth ? null : readPilot(x.pilot),
    });
  }
  const bells: UnderSnap['bells'] = [];
  for (const b of Array.isArray(o.bells) ? o.bells : []) if (isStr(b?.well) && isNum(b.z)) bells.push({ well: b.well, z: b.z, to: isStop(b.to) ? b.to : null });
  const seq = Number.isInteger(o.seq) && o.seq > 0 ? o.seq : smacks.length + 1;
  return { seq: Math.max(seq, smacks.length + 1), place: readPlace(o.place), smacks, bells };
}

/** A saved autopilot, checked (null: none, or not usable). */
function readPilot(p: any): PilotState | null {
  const g = p?.goal;
  if (!g || typeof p.phase !== 'string' || !isNum(p.since) || !isNum(p.heading)) return null;
  const ok = (g.kind === 'home' && (g.to === 'auto' || g.to === 'pool'))
    || (g.kind === 'hold' && isNum(g.depth) && isNum(g.heading) && isNum(g.speed))
    || (g.kind === 'goto' && isNum(g.x) && isNum(g.y) && (g.depth === null || isNum(g.depth)) && isNum(g.speed))
    || (g.kind === 'follow' && (g.surface === 'ceiling' || g.surface === 'floor') && isNum(g.height) && isNum(g.heading) && isNum(g.speed))
    || (g.kind === 'shaft' && (g.dir === 'up' || g.dir === 'down'));
  if (!ok) return null;
  const i = p.i && typeof p.i === 'object' ? p.i : {};
  const berth = p.berth?.kind === 'pool' ? { kind: 'pool' as const } : p.berth?.kind === 'collar' && isStr(p.berth.id) ? { kind: 'collar' as const, id: p.berth.id } : null;
  return {
    goal: { ...g }, phase: p.phase, since: p.since, heading: p.heading, at: isVec(p.at) ? { x: p.at.x, y: p.at.y, z: p.at.z } : null, berth,
    i: { ay: isNum(i.ay) ? i.ay : 0, az: isNum(i.az) ? i.az : 0, vx: isNum(i.vx) ? i.vx : 0, vy: isNum(i.vy) ? i.vy : 0, vz: isNum(i.vz) ? i.vz : 0 },
    note: isStr(p.note) ? p.note : '',
  };
}

/** An empty section (the save migration from version 10 adds it). */
export const emptyUnderSave = (): UnderSnap => ({ seq: 1, place: { at: 'ship' }, smacks: [], bells: [] });

/** Her moving parts for drawing (render/ocean/smack.ts SmackPose) from her controls: planes, rudders, the propeller's angle (rad). */
export function drawPose(c: SmackControls, spin: number, maxDeflection = SMACK.fins.max) {
  const cl = (x: number) => Math.max(-1, Math.min(1, x));
  return { spin, bow: cl(c.planes) * maxDeflection, stern: -cl(c.planes) * maxDeflection, rudder: -cl(c.rudder) * maxDeflection };
}
/** The propeller's turn rate at a throttle, rad/s (about 3 turns a second at full). */
export const propRate = (throttle: number): number => throttle * 2 * Math.PI * 3;

// ---------------------------------------------------------------- the readout

/** Range and bearing (deg) from her to a point, and how far up it is, m. */
function toward(s: SmackState, p: Vec3): { range: number; bearing: number; up: number } {
  const dx = p.x - s.p.x, dy = p.y - s.p.y;
  return { range: Math.hypot(dx, dy, p.z - s.p.z), bearing: ((Math.atan2(dx, dy) / D) + 360) % 360, up: p.z - s.p.z };
}

const f0 = (x: number) => Math.round(x).toLocaleString('en-GB');
const deg3 = (x: number) => String(Math.round(x) % 360).padStart(3, '0');

/** Her HUD lines at the helm (HTML-safe text with <b> marks). */
export function helmLines(env: WaterEnv, w: Well, u: SmackUnit, t: number): string[] {
  const s = u.s, r = smackReadout(env, s), lines: string[] = [];
  const bar = pressureAt(env, s.p.z) / BAR;
  const inPool = s.p.z > env.topZ - WELL.basin.depth;
  const where = inPool ? `${Math.max(0, env.topZ - s.p.z).toFixed(1)} m under the moon pool's surface` : s.p.z > 0 ? `in the well, ${f0(s.p.z)} m above its foot` : `${f0(r.depth)} m under the ice at the well's foot`;
  lines.push(`<b>PHORCYS</b> ${u.name}${u.hire ? ' (hired)' : ''}   ${where}   <b>${bar.toFixed(bar < 10 ? 1 : 0)} bar</b>${u.haul ? '   <b>DOCKING</b>: the guides have her' : ''}`);
  if (u.pilot) lines.push(`        <b>AUTOPILOT</b> ${pilotName(u.pilot)}: ${u.pilot.note || 'starting'}   (any helm key takes her back)`);
  lines.push(`        crush <b>${r.ratingPct.toFixed(0)}%</b> of her ${SMACK.workingBar} bar rating (collapse ${SMACK.collapseBar})${r.warn ? '   <b>CREAKING: rise</b>' : ''}   hull <b>${Math.round(s.hull * 100)}%</b>${s.lastHit && t - s.lastHit.t < 6 ? `   struck at ${s.lastHit.speed.toFixed(1)} m/s` : ''}`);
  lines.push(`        speed <b>${r.speed.toFixed(2)} m/s</b>   heading ${deg3(r.heading)}°   pitch ${r.pitch.toFixed(0)}°   roll ${r.roll.toFixed(0)}°   ${r.vUp >= 0 ? 'rising' : 'sinking'} ${Math.abs(r.vUp).toFixed(2)} m/s   throttle <b>${Math.round(Math.abs(u.throttle) * 100)}% ${u.throttle < 0 ? 'astern' : 'ahead'}</b>`);
  const off = s.ballast - r.neutral;
  const trimNote = Math.abs(off) < 50 ? 'neutral' : `${(Math.abs(off) / 1000).toFixed(2)} t ${off > 0 ? 'heavy' : 'light'}`;
  const pump = u.c.trimTo !== null ? `pump trimming to ${(u.c.trimTo / 1000).toFixed(1)} t` : u.c.pump > 0 ? 'flooding' : u.c.pump < 0 ? 'pumping out' : 'pump idle';
  const storesLeft = PHORCYS_CLASS.storesDays - (t - u.out) / 86400;
  lines.push(`        ballast <b>${(s.ballast / 1000).toFixed(1)} t</b> of ${SMACK.ballastCap / 1000} (${trimNote})   ${pump}${s.dropped ? '   drop weights gone' : ''}   lamps <b>${u.lamps}</b>   power caloric (no limit)   stores ${storesLeft > 0 ? `${storesLeft.toFixed(storesLeft < 2 ? 1 : 0)} days` : '<b>out</b>'}`);
  // The way home: the nearest collar and the moon pool.
  const sk = qrotate(s.q, skirtOffset(), vec3());
  let near: { name: string; range: number; bearing: number; up: number } | null = null;
  for (const c of w.station.collars) {
    const m = collarMouth(w, c), d = toward(s, m);
    const rim = vec3(s.p.x + sk.x, s.p.y + sk.y, s.p.z + sk.z);
    const dd = { ...d, up: m.z - rim.z };
    if (!near || d.range < near.range) near = { name: `collar ${c.id}`, ...dd };
  }
  const pool = toward(s, vec3(0, 0, env.topZ));
  const parts = [] as string[];
  if (near) parts.push(`${w.station.name} ${near.name} <b>${f0(near.range)} m</b> at ${deg3(near.bearing)}°, ${near.up >= 0 ? `${near.up.toFixed(1)} m up` : `${(-near.up).toFixed(1)} m down`}`);
  parts.push(`moon pool ${f0(pool.range)} m${Math.hypot(s.p.x, s.p.y) > WELL.bore / 2 + 1 && s.p.z < 0 ? ` (the shaft's mouth at ${deg3(toward(s, vec3(0, 0, 0)).bearing)}°)` : ''}`);
  lines.push(`        ${parts.join('   ')}   under the ice ${r.underIce.toFixed(0)} m   over the floor ${r.overFloor > 5000 ? `${(r.overFloor / 1000).toFixed(1)} km` : `${f0(r.overFloor)} m`}`);
  if (r.lost) lines.push(`        <b>LOST</b>: ${r.lost}`);
  return lines;
}

/** Ride lines while in the bell. */
export function bellLines(w: Well, b: Bell, place: Extract<Place, { at: 'bell' }>, t: number): string[] {
  const n = bellNow(w, b, t);
  const zone = n.zone === 'dry' ? 'dry shaft' : n.zone === 'hall' ? 'moon-pool hall' : n.zone === 'wet' ? 'wet shaft (sea water)' : 'under the ice';
  const dest = place.to === 'under' ? w.station.name : place.to === 'hall' ? 'the moon-pool hall' : `${w.name}'s head`;
  const lines = [`<b>BELL</b> ${w.name}   ${f0(n.z)} m down, ${zone}   ${Math.abs(n.v).toFixed(1)} m/s ${n.v >= 0 ? 'down' : 'up'}   outside ${n.outsideBar.toFixed(n.outsideBar < 10 ? 1 : 0)} bar`];
  lines.push(place.calling ? `        waiting at the ${place.calling === 'head' ? 'head' : place.calling} for the bell: ${Math.round(n.eta)} s` : `        to ${dest}: ${n.moving ? `${Math.ceil(n.eta / 60)} min` : 'stopped (panel: carry on)'}`);
  return lines;
}


// ---------------------------------------------------------------- the panel

/** What her autopilot is doing, in words. */
export function pilotName(p: PilotState): string {
  const g = p.goal;
  switch (g.kind) {
    case 'home': return g.to === 'pool' ? 'home to the moon pool' : p.berth?.kind === 'pool' ? 'home (the moon pool: no collar free)' : `home to collar ${p.berth?.kind === 'collar' ? p.berth.id : ''}`.trim();
    case 'hold': return 'holding';
    case 'goto': return 'going to a point';
    case 'follow': return `following the ${g.surface === 'ceiling' ? 'ice' : 'floor'}`;
    case 'shaft': return g.dir === 'up' ? 'up the shaft' : 'down the shaft';
  }
}

export interface PanelButton {
  act: 'bell' | 'stopbell' | 'buy' | 'hire' | 'launch' | 'sell' | 'repair' | 'dock' | 'lamps' | 'trim' | 'allstop' | 'services' | 'pilot';
  arg?: string;
  label: string;
  ok: boolean;
  /** Why not (shown as its tip), or what it does. */
  tip?: string;
}
export interface PanelView {
  title: string;
  lines: string[];
  buttons: PanelButton[];
}

const mins = (s: number) => (s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);
const stopName = (w: Well, s: Stop) => (s === 'head' ? `${w.name}'s head` : s === 'hall' ? 'the moon-pool hall' : w.station.name);

/**
 * The under-the-ice panel for now (null: nothing to show): at a well head,
 * the bell down; in the bell, where it is going; at the hall or the station,
 * the bell and the smacks berthed there, and at the station its yard; at the
 * helm, the docking and lamp buttons (for touch screens too).
 */
export function panelView(u: Undersea, o: { t: number; credits: number; atHead: Well | null; bodyName: (id: string) => string; bar: (w: Well) => number }): PanelView | null {
  const p = u.place;
  if (p.at === 'ship') {
    const w = o.atHead;
    if (!w) return null;
    const bar = o.bar(w);
    return {
      title: `${w.name}: WELL HEAD`,
      lines: [
        `A well through ${(w.shell / 1000).toFixed(w.shell < 10e3 ? 1 : 0)} km of ice on ${o.bodyName(w.body)}. The moon-pool hall is ${Math.round(w.waterline).toLocaleString('en-GB')} m down; ${w.station.name} at its foot, ${bar.toFixed(bar < 10 ? 1 : 0)} bar outside.`,
        `The bell: ${mins(rideTime(w, 'head', 'under'))} down to the station, ${mins(rideTime(w, 'head', 'hall'))} to the hall. Your ship waits here.`,
      ],
      buttons: [
        { act: 'bell', arg: 'under', label: `Bell down to ${w.station.name}`, ok: true },
        { act: 'bell', arg: 'hall', label: 'Bell to the moon-pool hall', ok: true },
      ],
    };
  }
  const w = u.well();
  if (!w) return null;
  if (p.at === 'bell') {
    const b = u.bellFor(w), n = bellNow(w, b, o.t);
    const lines = bellLines(w, b, p, o.t).map((l) => l.replace(/^\s+/, ''));
    const buttons: PanelButton[] = [];
    if (!p.calling && n.moving) buttons.push({ act: 'stopbell', label: 'Stop here', ok: true });
    if (!p.calling) for (const s of ['head', 'hall', 'under'] as Stop[]) if (s !== p.to || !n.moving) buttons.push({ act: 'bell', arg: s, label: `To ${stopName(w, s)}`, ok: true });
    return { title: `THE BELL, ${w.name.toUpperCase()}`, lines, buttons };
  }
  if (p.at === 'helm') {
    const k = u.helm()!;
    const ck = k.haul ? 'the guides have her' : (() => { const c = u.dockCheck(k); return typeof c === 'string' ? c : `in reach of ${berthName(w, c.berth)}: g to dock`; })();
    const W = u.pilotWorld(k, w);
    const inShaft = k.s.p.z > -1 && Math.hypot(k.s.p.x, k.s.p.y) < WELL.basin.radius + 2;
    const pl = k.pilot;
    const on = (kind: string, to?: string) => !!pl && pl.goal.kind === kind && (to === undefined || (pl.goal as { to?: string; dir?: string; surface?: string }).to === to || (pl.goal as { dir?: string }).dir === to || (pl.goal as { surface?: string }).surface === to);
    const buttons: PanelButton[] = [
      { act: 'pilot', arg: 'home', label: on('home', 'auto') ? 'Returning… (h: off)' : 'Return and dock (h)', ok: !k.haul && (W.freeCollars.length > 0 || W.poolFree), tip: 'the autopilot takes her to the nearest free collar (or the moon pool) and docks' },
      { act: 'pilot', arg: 'pool', label: on('home', 'pool') ? 'To the moon pool… (off)' : 'Home to the moon pool (Shift+H)', ok: !k.haul && W.poolFree, tip: 'up the shaft, nose first, to moor in the moon pool' },
      { act: 'pilot', arg: 'hold', label: on('hold') ? 'Holding (t: off)' : 'Hold depth and heading (t)', ok: !k.haul },
      { act: 'pilot', arg: 'ceiling', label: on('follow', 'ceiling') ? 'Following the ice (off)' : 'Follow the ice, 40 m', ok: !k.haul && !inShaft },
      { act: 'pilot', arg: 'floor', label: on('follow', 'floor') ? 'Following the floor (off)' : 'Follow the floor, 20 m', ok: !k.haul && !inShaft },
    ];
    if (inShaft) buttons.push({ act: 'pilot', arg: 'down', label: on('shaft', 'down') ? 'Down the shaft… (off)' : 'Down the shaft', ok: !k.haul });
    else buttons.push({ act: 'pilot', arg: 'up', label: on('shaft', 'up') ? 'Up the shaft… (off)' : 'Up the shaft to the pool', ok: !k.haul });
    if (pl) buttons.push({ act: 'pilot', arg: 'off', label: 'Autopilot off', ok: true });
    buttons.push(
      { act: 'dock', label: 'Dock (g)', ok: !k.haul },
      { act: 'lamps', label: `Lamps: ${k.lamps} (f)`, ok: true },
      { act: 'trim', label: 'Trim (y)', ok: true },
      { act: 'allstop', label: 'All stop (x)', ok: true },
    );
    return {
      title: `${k.name.toUpperCase()}${k.hire ? ' (HIRED)' : ''}`,
      lines: [
        'W S planes (dive, rise)  A D rudder  = - throttle  X all stop  I K up, down  J L sideways  Q E flood, pump out  Y trim  F lamps  G dock  C behind her  H home  T hold',
        pl ? `Autopilot: ${pilotName(pl)}: ${pl.note || 'starting'}` : `Docking: ${ck}`,
      ],
      buttons,
    };
  }
  // At a stop.
  const here = u.berthedAt(w.id).filter((k) => stopOf(k.berth!) === p.stop);
  const lines: string[] = [];
  const buttons: PanelButton[] = [];
  const bar = o.bar(w);
  if (p.stop === 'under') {
    lines.push(`Under ${(w.shell / 1000).toFixed(w.shell < 10e3 ? 1 : 0)} km of ice, ${bar.toFixed(bar < 10 ? 1 : 0)} bar outside. Five spheres ${w.station.mode === 'floats' ? 'float up against the ice on their legs' : 'hang from the ice'}; collars ${w.station.collars.map((c) => c.id).join(' and ')} face down.`);
    buttons.push({ act: 'services', label: 'Market (b)', ok: true });
  } else lines.push(`The moon-pool hall of ${w.name}: 1 bar, the water's surface ${Math.round(w.waterline).toLocaleString('en-GB')} m down the well. Phorcyses moor in its pool.`);
  for (const s of ['head', p.stop === 'under' ? 'hall' : 'under'] as Stop[]) buttons.push({ act: 'bell', arg: s, label: `Bell to ${stopName(w, s)} (${mins(rideTime(w, p.stop, s))})`, ok: true });
  for (const k of here) {
    const sell = k.hire ? `hand back (${cr(Undersea.hireBill(k.hire, o.t))} owed)` : `sell (${cr(Undersea.resale(k))})`;
    lines.push(`${k.name}${k.hire ? ' (hired)' : ''}: at ${berthName(w, k.berth!)}, hull ${Math.round(k.s.hull * 100)}%`);
    buttons.push({ act: 'launch', arg: k.id, label: `Launch ${k.name} (u)`, ok: true });
    if (p.stop === 'under') {
      buttons.push({ act: 'sell', arg: k.id, label: sell.replace(/^./, (c) => c.toUpperCase()), ok: true });
      if (k.s.hull < 0.999 || k.s.dropped) {
        const q = u.repair(k.id, o.credits, false);
        buttons.push({ act: 'repair', arg: k.id, label: typeof q === 'number' ? `Repair (${cr(q)})` : 'Repair', ok: typeof q === 'number', tip: typeof q === 'string' ? q : undefined });
      }
    }
  }
  const elsewhere = u.smacks.filter((k) => !here.includes(k));
  if (elsewhere.length) lines.push(`Elsewhere: ${elsewhere.map((k) => `${k.name} at ${k.berth ? berthName(u.wellOf(k.well) ?? w, k.berth) : 'sea'}`).join('; ')}`);
  if (p.stop === 'under') {
    const yard = u.yardRefusal();
    const free = u.freeBerth(w);
    lines.push(`Phorcys yard: ${PHORCYS_CLASS.blurb}`);
    const nb = free ? '' : 'no free berth';
    buttons.push({ act: 'buy', label: `Buy a phorcys (${cr(PHORCYS_CLASS.price)})`, ok: !yard && !!free && o.credits >= PHORCYS_CLASS.price, tip: yard ?? (nb || (o.credits < PHORCYS_CLASS.price ? `you have ${cr(o.credits)}` : undefined)) });
    buttons.push({ act: 'hire', label: `Hire one (${cr(PHORCYS_CLASS.hirePerDay)} a day)`, ok: !yard && !!free && o.credits >= 3 * PHORCYS_CLASS.hirePerDay, tip: yard ?? (nb || (o.credits < 3 * PHORCYS_CLASS.hirePerDay ? `the yard wants to see ${cr(3 * PHORCYS_CLASS.hirePerDay)}` : 'settled when you hand her back')) });
  }
  return { title: p.stop === 'under' ? w.station.name.toUpperCase() : `MOON-POOL HALL, ${w.name.toUpperCase()}`, lines, buttons };
}
