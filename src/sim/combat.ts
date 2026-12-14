// Weapons with real physics (docs/privateer.md section 4, stage P2): lasers,
// coilgun slugs, drones on hydrogen, and point defence, fired by the player at
// a derelict hulk or at other ships near her. Pure, DOM-free.
//
// Lasers (4.2). A diffraction-limited spot, 2.44 lambda R / D across (a 3 m
// mirror at 1.06 um: 8.6 cm at 100 km, 86 cm at 1,000 km), smeared a little
// by pointing jitter; the beam's power spread over it. Above CUT_MIN the
// metal under the spot boils away at I / 35 GJ/m^3 (aluminium); below it the
// target re-radiates what it takes: the beam heats and blinds but does not
// cut. Each part has a thickness to cut and a number of cells (radiator
// loops, thruster quads, sensor heads): each hole put through one cell takes
// that share of the part, and the beam needs SLEW seconds to settle on the
// next one. So a 10 MW beam cuts a ship's radiators away in about 13 s at
// 10 to 100 km, 1.5 min at 1,000 km, 5.5 min at 2,000 km, and not at all
// beyond about 2,900 km. Light-time: the gunner sees her a light-time ago and
// the beam reaches her a light-time on, so it is aimed at where she will be,
// predicted from her motion as seen (aimLead): exact for a ship coasting or
// under steady thrust; a jinking ship strays 0.5 a (2R/c)^2 (10 m at 1 g
// and 210,000 km), nothing inside the beam's own reach.
//
// Coilgun slugs (4.1). 10 kg at 5 km/s from the muzzle, one every 10 s: a
// flight time of R over her speed plus the closing speed (20 s to 100 km). A
// ship that jinks at lateral acceleration a strays 0.5 a T^2 from where the
// slug was aimed: the odds of a hit are (her size / that)^2, at most 1, with
// the gun's own dispersion added (slugHitOdds): sure inside about 9 km
// against 1 g, one in 17,000 at 100 km. Against a ship that does not jink (a
// hulk, a drifting derelict, a ship that has not seen it coming) slugs hit.
// A slug's harm is its energy at the closing speed (125 MJ at 5 km/s).
//
// Drones (4.3): 3 t wet, 1.8 t of hydrogen heated to 10 km/s (no caloric
// torch: 9.2 km/s), 20 g. Guided by pursuit on the zero-effort miss (lead
// pursuit with a closing term); a shot canister that shreds the part aimed at
// and its neighbours. Point defence (4.4): a 1 MW laser on a 1 m mirror
// boils a drone's skin (1 MJ/m^2) in a fraction of a second at 100 km and
// about 1.3 s at 500 km, after a second to lock on; each turret has its
// chance each tick of killing the nearest drone in reach. Both sides' point
// defence engage the other side's drones (no NPC carries any until P5).
//
// Hits land on parts (sim/damage.ts): the beam or the slug is aimed at the
// part chosen, and lands along her hull about it with a spread from range and
// accuracy (pointing jitter, her unpredicted motion, the slug's miss); the
// nearest part there takes it. The structure absorbs ABSORB of every hit.
//
// The fight runs on fixed ticks of TICK s from its start, with seeded rolls
// (no Math.random): the same fight gives the same result at any frame step
// (combat.test.ts). Each weapon's heat goes to the shooter's heat store
// (sim/heat.ts) through a HeatPort, and a weapon fires only while the store
// has room (heatAllows('weapon')).
import { vec3, type Vec3 } from './kepler';
import { applyShares, nearestParts, SUB_NAMES, WEIGHTS, type Conditions, type HitReport, type PartLayout, type SubId } from './damage';
import { toShipAxes, weaponMarks, type MarkHolder, type WeaponHit } from './hitmarks';
import { armById, type Fitted } from './arms';

export const C_LIGHT = 299_792_458;
/** The fight's fixed step, s. */
export const TICK = 0.25;
const G0 = 9.80665;

// ------------------------------------------------------------------ lasers

/** A laser turret (sim/arms.ts laser): 10 MW in the beam from a 3 m mirror at 1.06 um; 20 MW of heat while firing. */
export const LASER = { beam: 10e6, mirror: 3, wavelength: 1.06e-6, heat: 20e6, power: 30e6, range: 10_000e3 } as const;
/** A point-defence turret: 1 MW in the beam from a 1 m mirror; 2 MW of heat while engaging. */
export const PD = { beam: 1e6, mirror: 1, wavelength: 1.06e-6, heat: 2e6, power: 3e6, range: 1_000e3, acquire: 1 } as const;
/** Pointing jitter, rad (1 sigma). */
export const JITTER = 1e-7;
/** Energy to boil away a cubic metre of aluminium, J. */
export const AL_J_PER_M3 = 35e9;
/** Below this intensity the target re-radiates what she takes: no cutting, W/m^2. */
export const CUT_MIN = 2e6;
/** Seconds for the beam to move on to the next cell and settle. */
export const SLEW = 0.5;
/** Above this a sensor's optics suffer, W/m^2; it is blinded at DAZZLE_RATE a second at 1 MW/m^2 and above. */
export const DAZZLE = 1e4;
export const DAZZLE_RATE = 0.004;

/** The ideal (diffraction-limited) spot's diameter at range R, m: 2.44 lambda R / D. */
export const spotDiameter = (R: number, mirror: number = LASER.mirror, wavelength: number = LASER.wavelength): number => (2.44 * wavelength * R) / mirror;
/** The spot as it lands: diffraction and pointing jitter together, m. */
export const spotOnTarget = (R: number, mirror: number = LASER.mirror, wavelength: number = LASER.wavelength): number =>
  Math.hypot(spotDiameter(R, mirror, wavelength), 2 * JITTER * R);
/** Mean intensity over a spot of diameter d, W/m^2. */
export const intensityOver = (power: number, d: number): number => power / (Math.PI * (d / 2) ** 2);
/** A laser's intensity on a target at R, W/m^2. */
export const laserIntensity = (R: number, power: number = LASER.beam, mirror: number = LASER.mirror): number => intensityOver(power, spotOnTarget(R, mirror));
/** How fast the beam cuts into metal, m/s (none below CUT_MIN). */
export const cutRate = (I: number): number => (I < CUT_MIN ? 0 : I / AL_J_PER_M3);

/** What it takes to destroy each part: thickness to cut (mm of aluminium), cells, its size across (share of her length), and the energy that wrecks it whole (J). */
export interface PartArmour { mm: number; cells: number; size: number; joules: number }
export const ARMOUR: Readonly<Record<SubId, PartArmour>> = {
  radiators: { mm: 1.5, cells: 24, size: 0.2, joules: 300e6 },
  sensors: { mm: 1, cells: 6, size: 0.03, joules: 150e6 },
  rcsFore: { mm: 4, cells: 8, size: 0.04, joules: 200e6 },
  rcsAft: { mm: 4, cells: 8, size: 0.04, joules: 200e6 },
  drive: { mm: 100, cells: 12, size: 0.08, joules: 1.5e9 },
  tanks: { mm: 8, cells: 10, size: 0.12, joules: 1e9 },
  hold: { mm: 10, cells: 10, size: 0.15, joules: 1e9 },
  crew: { mm: 20, cells: 8, size: 0.12, joules: 1e9 },
  port: { mm: 6, cells: 3, size: 0.03, joules: 300e6 },
  structure: { mm: 40, cells: 20, size: 0.3, joules: 5e9 },
};
/** Of every hit, the share the structure takes. */
export const ABSORB = 0.15;

/** Seconds for `n` lasers to cut a sound part away at range R (Infinity: they cannot cut there). */
export function laserKillTime(part: SubId, R: number, n = 1): number {
  const cut = cutRate(laserIntensity(R));
  if (!(cut > 0) || !(n > 0)) return Infinity;
  const a = ARMOUR[part];
  return (a.cells * (a.mm / 1000 / cut + SLEW)) / n;
}

/** The furthest a laser cuts, m (where its intensity falls to CUT_MIN). */
export function laserCutRange(): number {
  let lo = 1e3, hi = LASER.range * 10;
  for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2; if (laserIntensity(m) >= CUT_MIN) lo = m; else hi = m; }
  return lo;
}

/**
 * Light-time aim. Seen now, she is where she was R/c ago (pos, vel, acc as
 * seen); the beam reaches her R/c from now. The aim point: her seen state
 * carried on 2R/c. Returns it, and the time of flight one way.
 */
export function aimLead(seen: { pos: Vec3; vel: Vec3; acc?: Vec3 }, from: Vec3, out = vec3()): { aim: Vec3; lightTime: number } {
  const R = Math.hypot(seen.pos.x - from.x, seen.pos.y - from.y, seen.pos.z - from.z);
  let T = 2 * (R / C_LIGHT);
  // The light reaching her travels a little further or less as she moves: settle the round trip.
  for (let k = 0; k < 4; k++) {
    const p = carry(seen, T, out);
    T = R / C_LIGHT + Math.hypot(p.x - from.x, p.y - from.y, p.z - from.z) / C_LIGHT;
  }
  carry(seen, T, out);
  return { aim: out, lightTime: Math.hypot(out.x - from.x, out.y - from.y, out.z - from.z) / C_LIGHT };
}
function carry(s: { pos: Vec3; vel: Vec3; acc?: Vec3 }, T: number, out: Vec3): Vec3 {
  const a = s.acc ?? ZERO;
  out.x = s.pos.x + s.vel.x * T + 0.5 * a.x * T * T;
  out.y = s.pos.y + s.vel.y * T + 0.5 * a.y * T * T;
  out.z = s.pos.z + s.vel.z * T + 0.5 * a.z * T * T;
  return out;
}
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

/** How far a jinking ship strays from the beam's aim at range R: 0.5 a (2R/c)^2, m. */
export const laserStray = (R: number, jink: number): number => 0.5 * jink * (2 * R / C_LIGHT) ** 2;

// ------------------------------------------------------------------ slugs

/** The spinal coilgun (sim/arms.ts coilgun): 10 kg at 5 km/s, one every 10 s, 400 aboard, 31 MJ of heat a shot; dispersion, rad (1 sigma). */
export const SLUG = { mass: 10, speed: 5000, every: 10, magazine: 400, heat: 31e6, power: 15.6e6, dispersion: 2e-5, range: 2_000e3 } as const;

/** Where a ship strays in time T jinking at lateral acceleration a: 0.5 a T^2, m. */
export const jinkMiss = (a: number, T: number): number => 0.5 * a * T * T;

/** The odds a slug hits a ship of half-size s (m) jinking at a (m/s^2), after a flight of T s from range R. */
export function slugHitOdds(R: number, T: number, a: number, s: number, extra = 0): number {
  const d2 = jinkMiss(a, T) ** 2 + (SLUG.dispersion * R) ** 2 + extra * extra;
  return d2 <= s * s ? 1 : (s * s) / d2;
}

/**
 * Time of flight for a slug at `speed` from the shooter to meet her: her
 * position relative to the shooter r, velocity w, acceleration a (as seen,
 * relative). Null if the slug cannot catch her.
 */
export function slugIntercept(r: Vec3, w: Vec3, a: Vec3 = ZERO, speed: number = SLUG.speed): number | null {
  let T = Math.hypot(r.x, r.y, r.z) / speed;
  for (let k = 0; k < 40; k++) {
    const x = r.x + w.x * T + 0.5 * a.x * T * T, y = r.y + w.y * T + 0.5 * a.y * T * T, z = r.z + w.z * T + 0.5 * a.z * T * T;
    const next = Math.hypot(x, y, z) / speed;
    if (!Number.isFinite(next) || next > 3600) return null;
    if (Math.abs(next - T) < 1e-9) return next;
    T = next;
  }
  // Slow to settle: check the answer stands.
  const x = r.x + w.x * T + 0.5 * a.x * T * T, y = r.y + w.y * T + 0.5 * a.y * T * T, z = r.z + w.z * T + 0.5 * a.z * T * T;
  return Math.abs(Math.hypot(x, y, z) / speed - T) < 1e-3 * T ? T : null;
}

// ------------------------------------------------------------------ drones

/** A drone on hydrogen: 3 t wet, 1.8 t of it, 10 km/s exhaust (no torch), 20 g; lives 20 minutes; a shot canister. */
export const DRONE = {
  wet: 3000, propellant: 1800, exhaust: 10_000, accel: 20 * G0, life: 1200, radius: 1.5,
  /** Skin fluence that bursts the tank, J/m^2. */
  fluence: 1e6,
  /** The canister: condition taken from the part aimed at, and from each of the next two. */
  warhead: 0.5, splash: 0.15,
  /** Guidance: navigation constant, closing speed sought (m/s), and how fast it is sought (1/s). */
  nav: 3, closing: 3000, k: 0.2,
  range: 5_000e3, price: 6_000,
} as const;
/** A drone's delta-v: 10 km/s ln(3 / 1.2) = 9.16 km/s. */
export const droneDv = (): number => DRONE.exhaust * Math.log(DRONE.wet / (DRONE.wet - DRONE.propellant));

/** Seconds for one point-defence turret to kill a drone at range R (lock on, then burst its skin). */
export function pdKillTime(R: number): number {
  const d = spotOnTarget(R, PD.mirror, PD.wavelength);
  const I = intensityOver(PD.beam, d);
  return PD.acquire + DRONE.fluence / I;
}
/** A turret's chance of killing a drone in one tick at range R. */
export const pdTickOdds = (R: number): number => (R > PD.range ? 0 : 1 - Math.exp(-TICK / pdKillTime(R)));

// ------------------------------------------------------------------ rolls

/** A seeded roll in [0, 1) from integers (no Math.random: the fight is reproducible). */
export function roll(seed: number, a: number, b: number, c = 0): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (const x of [a, b, c]) {
    h = Math.imul(h ^ (x >>> 0), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    h = Math.imul(h ^ Math.floor(x / 4294967296), 0x27d4eb2f) >>> 0;
  }
  return h / 4294967296;
}
/** A seeded standard normal (Box-Muller). */
export function gauss(seed: number, a: number, b: number): number {
  const u = Math.max(1e-12, roll(seed, a, b, 1)), v = roll(seed, a, b, 2);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Where a shot aimed at `part` lands: along her hull about the part, offset by
 * a normal draw of `sigma` m; the nearest part there.
 */
export function landsOn(layout: PartLayout, part: SubId, sigma: number, g: number): SubId {
  if (part === 'structure') return 'structure';
  const p = layout[part];
  const at = vec3(p.x + sigma * g, p.y, p.z);
  return nearestParts(layout, at)[0];
}

/** Take `loss` of a part's condition, ABSORB of it on the structure. */
export function strike(c: Conditions, part: SubId, loss: number): HitReport {
  const h = Math.max(0, loss) * WEIGHTS[part];
  return part === 'structure' ? applyShares(c, { structure: h }) : applyShares(c, { [part]: h * (1 - ABSORB), structure: h * ABSORB });
}

// ------------------------------------------------------------------ the fight

export type WeaponKind = 'laser' | 'coilgun' | 'drone' | 'pd';

/** A ship's whereabouts at t, in the fight's frame (any frame with the same axes for both sides). */
export type StateFn = (t: number, pos: Vec3, vel: Vec3) => void;

/** The shooter's heat store, as weapons use it. */
export interface HeatPort {
  allows(t: number): boolean;
  add(joules: number, t: number): void;
}

export interface CombatTarget {
  id: string;
  name: string;
  state: StateFn;
  parts: Conditions;
  layout: PartLayout;
  length: number;
  /** Her half-size as presented, for a slug's or a drone's odds, m. */
  size: number;
  /** Her lateral jinking now, m/s^2 (0: a hulk, a drifting derelict, a ship that has not noticed). */
  jink(t: number): number;
  /** Point-defence turrets (none on any NPC until stage P5). */
  pd: number;
  /** She knows she is under fire (once, at the first tick a weapon is turned on her). `from`: the shooter's position. */
  onFire?(t: number, from: Vec3, at: Vec3): void;
  /** After every hit. */
  onHit?(t: number, part: SubId, rep: HitReport, by: WeaponKind): void;
  /** Her marks (sim/hitmarks.ts) at t, if she keeps them: every hit leaves one (a cut, a hole, pits, panels gone). */
  marks?(t: number): MarkHolder | null;
  /**
   * What has become of her at t (stage P3): 'disabled' (her drive or radiators
   * gone), 'struck' (she has struck her colours: drive cut, port open), or
   * null. A change to either stops the guns (Fight's automatic cease-fire).
   */
  status?(t: number): 'disabled' | 'struck' | null;
}

export interface Shooter {
  state: StateFn;
  heat: HeatPort;
  /** Her fitted arms (sim/arms.ts). */
  arms: Fitted;
  /** Her parts, for hits on her (stage P5); and her half-size. */
  parts?: Conditions;
  layout?: PartLayout;
  size?: number;
  /** Her marks (sim/hitmarks.ts) at t: a drone that strikes her leaves its pits. */
  marks?(t: number): MarkHolder | null;
  /** Her length, m (the parts' spans for marks; 100 if not given). */
  length?: number;
}

export interface Slug { id: number; t0: number; t1: number; from: Vec3; vel: Vec3; aim: Vec3; target: string; part: SubId; done: boolean; hit: boolean | null }
export interface Drone {
  id: number; side: 'player' | 'target'; t0: number; pos: Vec3; vel: Vec3; dvLeft: number; target: string; part: SubId;
  thrust: number; alive: boolean; result: 'flying' | 'hit' | 'killed' | 'spent'; tEnd: number;
}
export interface Beam { from: Vec3; to: Vec3; t: number; n: number }
export interface Flash { at: Vec3; t: number; what: WeaponKind | 'drone-killed' }
export interface LogLine { t: number; text: string }

export interface WeaponLine {
  kind: WeaponKind;
  name: string;
  count: number;
  /** Ready to fire now (heat allows, ammunition, in range, reloaded). */
  ready: boolean;
  /** The odds a shot lands on the part chosen (lasers: on it, cutting; slugs: hit at all). */
  odds: number;
  /** Lasers: seconds to cut the chosen part away from sound; slugs: seconds to the next. */
  time: number;
  ammo: number | null;
  firing: boolean;
  why: string;
}

/** A part at or below this condition is destroyed: the guns stop when the part they aim at gets there. */
export const PART_GONE = 0.02;
/** Held by a full heat store this long (s) with orders standing: the player is told (the orders stand). */
export const HEAT_HOLD_NOTE = 5;
/** Why the guns stopped by themselves (Fight.stop). */
export type StopWhy = 'part' | 'disabled' | 'struck' | 'gone' | 'heat' | 'reach';

/** The heat of every weapon of a kind at work, W (beams) or J a shot (guns). */
export const WEAPON_HEAT = { laser: LASER.heat, pd: PD.heat, coilgun: SLUG.heat } as const;

export interface FightOpts {
  t: number;
  seed?: number;
  shooter: Shooter;
  /** Gravity at a point of the fight's frame (for drones), m/s^2. */
  gravity?: (p: Vec3, out: Vec3) => Vec3;
  slugs?: number;
  drones?: number;
  /** Auto fires while the odds are at least this. */
  autoMin?: number;
}

/** The fight: the player's weapons against the targets in reach. Stepped on a fixed grid from its start. */
export class Fight {
  readonly t0: number;
  /** Ticks done: the fight has been brought up to t0 + k TICK. */
  k = 0;
  readonly seed: number;
  readonly shooter: Shooter;
  readonly targets = new Map<string, CombatTarget>();
  target: string | null = null;
  aim: SubId = 'radiators';
  /** Weapons held on (lasers keep burning, the gun keeps firing) and Auto. */
  firing = { laser: false, coilgun: false };
  auto = false;
  autoMin: number;
  slugsLeft: number;
  dronesLeft: number;
  readonly slugs: Slug[] = [];
  readonly drones: Drone[] = [];
  readonly beams: Beam[] = [];
  readonly flashes: Flash[] = [];
  readonly logLines: LogLine[] = [];
  /**
   * Messages for the player from the automatic cease-fire (and a long hold
   * for heat), oldest first: main.ts shows and clears them. `why` says which.
   */
  readonly notices: (LogLine & { why: StopWhy })[] = [];
  /** Her status (CombatTarget.status) as last seen, by target: a change stops the guns, a standing one does not. */
  private lastStatus = new Map<string, 'disabled' | 'struck' | null>();
  /** The aimed part as last seen ('target|part' and whether it was gone): its going stops the guns. */
  private aimSeen = { key: '', gone: false };
  /** How long the heat store has held standing orders, s. */
  private heldRun = 0;
  /** Totals, for the hooks and tests. */
  stats = { laserSeconds: 0, slugsFired: 0, slugHits: 0, dronesLaunched: 0, droneHits: 0, dronesKilled: 0, heatJ: 0, held: 0 };
  /** The last time any weapon was at work (fired, or something in flight). */
  lastActive = -Infinity;
  private nextSlug = -Infinity;
  private noticed = new Set<string>();
  private serial = 0;
  private readonly gravity: (p: Vec3, out: Vec3) => Vec3;
  private sp = vec3(); private sv = vec3(); private tp = vec3(); private tv = vec3();

  constructor(o: FightOpts) {
    this.t0 = o.t;
    this.seed = (o.seed ?? 1) >>> 0;
    this.shooter = o.shooter;
    this.gravity = o.gravity ?? ((_, out) => ((out.x = out.y = out.z = 0), out));
    this.slugsLeft = o.slugs ?? (this.count('coilgun') ? SLUG.magazine : 0);
    this.dronesLeft = o.drones ?? this.count('drone');
    this.autoMin = o.autoMin ?? 0.3;
  }

  /** The time the fight has been brought up to. */
  get t(): number { return this.t0 + this.k * TICK; }

  /** Fitted items of a kind (lasers, point defence, the coilgun, drone racks). */
  count(kind: 'laser' | 'coilgun' | 'drone' | 'pd'): number {
    let n = 0;
    for (const id of Object.values(this.shooter.arms)) if (armById(id)?.id === kind) n++;
    return n;
  }

  add(t: CombatTarget): void { this.targets.set(t.id, t); }
  /** She is gone from the fight (taken, out of reach for good): if she was the target with orders standing, the guns stop and say so. */
  remove(id: string, why = 'is gone'): void {
    const tg = this.targets.get(id);
    this.targets.delete(id);
    if (this.target !== id) return;
    if (this.ordered) this.stop(this.t, 'gone', `${tg?.name ?? 'The target'} ${why}: cease fire`);
    this.target = null;
  }

  /** Orders standing: a weapon held on, or Auto. */
  get ordered(): boolean { return this.firing.laser || this.firing.coilgun || this.auto; }

  /**
   * Give orders: hold the lasers and/or the gun on, or set Auto. Her status
   * and the aimed part's state are taken as they are now, so a standing
   * state (she struck before, the part already gone) does not undo a
   * deliberate new order: only a change stops the guns again.
   */
  order(o: { laser?: boolean; coilgun?: boolean; auto?: boolean }, t = this.t): void {
    if (o.laser !== undefined) this.firing.laser = o.laser;
    if (o.coilgun !== undefined) this.firing.coilgun = o.coilgun;
    if (o.auto !== undefined) this.auto = o.auto;
    const tg = this.target ? this.targets.get(this.target) : null;
    if (!tg) return;
    this.lastStatus.set(tg.id, tg.status?.(t) ?? null);
    this.aimSeen = { key: `${tg.id}|${this.aim}`, gone: tg.parts[this.aim] <= PART_GONE };
    this.heldRun = 0;
  }

  /** The guns stop by themselves: orders and Auto off, a log line and a message. */
  stop(t: number, why: StopWhy, text: string): void {
    this.cease();
    this.log(t, text);
    this.notices.push({ t, text, why });
    if (this.notices.length > 20) this.notices.splice(0, this.notices.length - 20);
  }

  /**
   * The automatic cease-fire, checked at the start of every tick with orders
   * standing: the aimed part destroyed (the guns do not move on to another
   * part by themselves), the target disabled or struck (firing on after that
   * must be a new order), or the target gone. Returns true if it stopped them.
   */
  private autoCease(tk: number): boolean {
    const id = this.target;
    const tg = id ? this.targets.get(id) : null;
    if (!tg) {
      if (id && this.ordered) { this.stop(tk, 'gone', 'The target is gone: cease fire'); this.target = null; return true; }
      return false;
    }
    const st = tg.status?.(tk) ?? null;
    const was = this.lastStatus.has(tg.id) ? this.lastStatus.get(tg.id)! : null;
    this.lastStatus.set(tg.id, st);
    const key = `${tg.id}|${this.aim}`, gone = tg.parts[this.aim] <= PART_GONE;
    const aimWas = this.aimSeen.key === key ? this.aimSeen.gone : gone; // a new aim: as it is now
    this.aimSeen = { key, gone };
    if (!this.ordered) return false;
    if (st && st !== was) {
      this.stop(tk, st, st === 'struck'
        ? `${tg.name} has struck: cease fire. Firing on her now would be a new order, and an incident`
        : `${tg.name} is disabled: cease fire`);
      return true;
    }
    if (gone && !aimWas) {
      this.stop(tk, 'part', `${tg.name}: her ${SUB_NAMES[this.aim].toLowerCase()} destroyed: cease fire (choose another part, or fire again on it)`);
      return true;
    }
    return false;
  }

  log(t: number, text: string): void {
    this.logLines.push({ t, text });
    if (this.logLines.length > 200) this.logLines.splice(0, this.logLines.length - 200);
  }

  /** Engaged: a target chosen and a weapon held on, Auto on, or something in flight. */
  get engaged(): boolean {
    return (!!this.target && (this.firing.laser || this.firing.coilgun || this.auto)) || this.slugs.some((s) => !s.done) || this.drones.some((d) => d.alive);
  }

  /** Stop everything: lasers off, the gun quiet, Auto off (slugs and drones already away fly on). */
  cease(): void {
    this.firing.laser = this.firing.coilgun = false;
    this.auto = false;
  }

  /** Launch a drone at the target (from a rack); false if none left or no target. */
  launch(t: number): string {
    const tg = this.target ? this.targets.get(this.target) : null;
    if (!tg) return 'No target';
    if (this.dronesLeft <= 0) return 'No drones left: a yard that fits arms restocks the racks';
    this.shooter.state(t, this.sp, this.sv);
    this.dronesLeft--;
    this.stats.dronesLaunched++;
    this.drones.push({
      id: ++this.serial, side: 'player', t0: t, pos: vec3(this.sp.x, this.sp.y, this.sp.z), vel: vec3(this.sv.x, this.sv.y, this.sv.z),
      dvLeft: droneDv(), target: tg.id, part: this.aim, thrust: 0, alive: true, result: 'flying', tEnd: Infinity,
    });
    this.notice(tg, t);
    this.lastActive = t;
    this.log(t, `Drone away at ${tg.name}`);
    return `Drone away: ${this.dronesLeft} left`;
  }

  /** A drone of the target's side (stage P5's NPCs; tests), launched from her at the player. */
  launchAt(tg: CombatTarget, t: number): void {
    tg.state(t, this.tp, this.tv);
    this.drones.push({
      id: ++this.serial, side: 'target', t0: t, pos: vec3(this.tp.x, this.tp.y, this.tp.z), vel: vec3(this.tv.x, this.tv.y, this.tv.z),
      dvLeft: droneDv(), target: 'player', part: 'radiators', thrust: 0, alive: true, result: 'flying', tEnd: Infinity,
    });
  }

  /** Bring the fight up to t, a tick at a time. Returns ticks done. */
  advance(t: number, most = 200_000): number {
    let n = 0;
    while (this.t + TICK <= t + 1e-9 && n < most) {
      this.tick(this.t);
      this.k++;
      n++;
    }
    // Old beams and flashes go.
    const now = this.t;
    for (let i = this.beams.length - 1; i >= 0; i--) if (now - this.beams[i].t > 0.3) this.beams.splice(i, 1);
    for (let i = this.flashes.length - 1; i >= 0; i--) if (now - this.flashes[i].t > 1) this.flashes.splice(i, 1);
    for (let i = this.slugs.length - 1; i >= 0; i--) if (this.slugs[i].done && now - this.slugs[i].t1 > 2) this.slugs.splice(i, 1);
    for (let i = this.drones.length - 1; i >= 0; i--) if (!this.drones[i].alive && now - this.drones[i].tEnd > 2) this.drones.splice(i, 1);
    return n;
  }

  /** Range to a target now (or the chosen one), m. */
  range(id = this.target, t = this.t): number {
    const tg = id ? this.targets.get(id) : null;
    if (!tg) return Infinity;
    this.shooter.state(t, this.sp, this.sv);
    tg.state(t, this.tp, this.tv);
    return Math.hypot(this.tp.x - this.sp.x, this.tp.y - this.sp.y, this.tp.z - this.sp.z);
  }

  /** Range and closing speed to the chosen target (closing positive). */
  geometry(t = this.t): { range: number; closing: number } | null {
    const tg = this.target ? this.targets.get(this.target) : null;
    if (!tg) return null;
    this.shooter.state(t, this.sp, this.sv);
    tg.state(t, this.tp, this.tv);
    const dx = this.tp.x - this.sp.x, dy = this.tp.y - this.sp.y, dz = this.tp.z - this.sp.z;
    const R = Math.hypot(dx, dy, dz);
    const closing = R > 0 ? -((this.tv.x - this.sv.x) * dx + (this.tv.y - this.sv.y) * dy + (this.tv.z - this.sv.z) * dz) / R : 0;
    return { range: R, closing };
  }

  /** The aim spread along her hull for a laser at range R: jitter, and her jinking over the round trip of the light, m. */
  laserSigma(tg: CombatTarget, R: number, t: number): number {
    return Math.hypot(JITTER * R, laserStray(R, tg.jink(t)));
  }

  /** The odds a laser's beam is on the part chosen (and cutting there). */
  laserOdds(tg: CombatTarget, R: number, t: number): number {
    if (R > LASER.range || !(cutRate(laserIntensity(R)) > 0 || this.aim === 'sensors')) return 0;
    const sigma = this.laserSigma(tg, R, t);
    const half = gapToNext(tg.layout, this.aim);
    return sigma <= 0 ? 1 : erf(half / (sigma * Math.SQRT2));
  }

  /** A slug's odds of a hit now, and its flight time. */
  slugOdds(tg: CombatTarget, t: number): { odds: number; T: number } {
    this.shooter.state(t, this.sp, this.sv);
    tg.state(t, this.tp, this.tv);
    const r = vec3(this.tp.x - this.sp.x, this.tp.y - this.sp.y, this.tp.z - this.sp.z);
    const R = Math.hypot(r.x, r.y, r.z);
    if (R > SLUG.range) return { odds: 0, T: Infinity };
    const w = vec3(this.tv.x - this.sv.x, this.tv.y - this.sv.y, this.tv.z - this.sv.z);
    const T = slugIntercept(r, w, ZERO);
    if (T === null) return { odds: 0, T: Infinity };
    return { odds: slugHitOdds(R, T, tg.jink(t), tg.size), T };
  }

  /** Each fitted weapon, with what it can do against the chosen target now. */
  weapons(t = this.t): WeaponLine[] {
    const tg = this.target ? this.targets.get(this.target) : null;
    const R = tg ? this.range(tg.id, t) : Infinity;
    const heatOk = this.shooter.heat.allows(t);
    const out: WeaponLine[] = [];
    const nL = this.count('laser');
    if (nL) {
      const odds = tg ? this.laserOdds(tg, R, t) : 0;
      const kill = tg ? laserKillTime(this.aim, R, nL) : Infinity;
      const why = !tg ? 'no target' : !heatOk ? 'heat store full' : R > LASER.range ? 'out of range' : !(cutRate(laserIntensity(R)) > 0) ? 'too far to cut: heats only' : '';
      out.push({ kind: 'laser', name: nL > 1 ? `Lasers x${nL}` : 'Laser', count: nL, ready: !!tg && heatOk && R <= LASER.range, odds, time: kill, ammo: null, firing: this.firing.laser || (this.auto && odds >= this.autoMin), why });
    }
    if (this.count('coilgun')) {
      const so = tg ? this.slugOdds(tg, t) : { odds: 0, T: Infinity };
      const reload = Math.max(0, this.nextSlug - t);
      const why = !tg ? 'no target' : this.slugsLeft <= 0 ? 'magazine empty' : !heatOk ? 'heat store full' : R > SLUG.range ? 'out of range' : !Number.isFinite(so.T) ? 'cannot catch her' : reload > 0 ? 'reloading' : '';
      out.push({ kind: 'coilgun', name: 'Coilgun', count: 1, ready: why === '', odds: so.odds, time: reload, ammo: this.slugsLeft, firing: this.firing.coilgun || (this.auto && so.odds >= this.autoMin), why });
    }
    const nD = this.count('drone');
    if (nD) {
      const why = !tg ? 'no target' : this.dronesLeft <= 0 ? 'racks empty' : R > DRONE.range ? 'out of range' : '';
      const odds = tg ? Math.pow(1 - pdTickOdds(Math.min(R, PD.range / 2)), tg.pd * 8) : 0;
      out.push({ kind: 'drone', name: 'Drones', count: nD, ready: why === '', odds, time: 0, ammo: this.dronesLeft, firing: false, why });
    }
    const nP = this.count('pd');
    if (nP) out.push({ kind: 'pd', name: `Point defence x${nP}`, count: nP, ready: heatOk, odds: pdTickOdds(PD.range / 2), time: pdKillTime(PD.range / 2), ammo: null, firing: this.drones.some((d) => d.alive && d.side === 'target'), why: heatOk ? 'automatic' : 'heat store full' });
    return out;
  }

  private notice(tg: CombatTarget, t: number): void {
    if (this.noticed.has(tg.id)) return;
    this.noticed.add(tg.id);
    this.shooter.state(t, this.sp, this.sv);
    tg.state(t, this.tp, this.tv);
    tg.onFire?.(t, vec3(this.sp.x, this.sp.y, this.sp.z), vec3(this.tp.x, this.tp.y, this.tp.z));
    // TODO P4 (law): record the incident here: who shot whom (the player, tg.id), where (this.tp, her frame), when (t),
    // and when each port could have seen it (t + distance / c). sim/law.ts takes it from onFire's caller (main.ts combatIncident).
  }

  private hit(tg: CombatTarget, part: SubId, loss: number, by: WeaponKind, t: number, at: Vec3, energy = 0, key = this.k): HitReport {
    const before = tg.parts[part];
    const rep = strike(tg.parts, part, loss);
    this.markHit(tg.marks?.(t) ?? null, tg.length, part, before, tg.parts[part], rep.hull, energy, by, t, at, key);
    tg.onHit?.(t, part, rep, by);
    this.flashes.push({ at: vec3(at.x, at.y, at.z), t, what: by });
    return rep;
  }

  /**
   * A hit's marks on her (sim/hitmarks.ts): on the side facing the shooter
   * (her place `at` to the shooter's at t, in her axes), seeded by the fight's
   * seed and the shot's key, so the same fight leaves the same marks.
   */
  private markHit(h: MarkHolder | null, length: number, part: SubId, before: number, after: number, harm: number, energy: number, by: WeaponKind | 'splash', t: number, at: Vec3, key: number, from?: Vec3): void {
    if (!h || !(harm > 0 || after < before)) return;
    let face: Vec3 | null = null;
    if (h.q) {
      const S = from ?? (this.shooter.state(t, this.sp, this.sv), this.sp);
      const d = vec3(S.x - at.x, S.y - at.y, S.z - at.z), m = Math.hypot(d.x, d.y, d.z);
      if (m > 0) face = toShipAxes(vec3(d.x / m, d.y / m, d.z / m), h.q);
    }
    const a = ARMOUR[part];
    const w: WeaponHit = { by, part, before, after, harm, energy, t, face, seed: this.seed, key, cells: a.cells, span: a.size * length };
    weaponMarks(h, w);
  }

  /** One tick at time tk (its start). */
  private tick(tk: number): void {
    this.autoCease(tk);
    const tg = this.target ? this.targets.get(this.target) : null;
    const heat = this.shooter.heat;
    this.shooter.state(tk, this.sp, this.sv);
    const S = vec3(this.sp.x, this.sp.y, this.sp.z), SV = vec3(this.sv.x, this.sv.y, this.sv.z);
    if (tg) {
      tg.state(tk, this.tp, this.tv);
      const P = vec3(this.tp.x, this.tp.y, this.tp.z), PV = vec3(this.tv.x, this.tv.y, this.tv.z);
      const R = Math.hypot(P.x - S.x, P.y - S.y, P.z - S.z);
      // Lasers.
      const nL = this.count('laser');
      if (nL && R <= LASER.range) {
        const odds = this.laserOdds(tg, R, tk);
        const on = this.firing.laser || (this.auto && odds >= this.autoMin);
        if (on && heat.allows(tk)) {
          heat.add(nL * LASER.heat * TICK, tk);
          this.stats.heatJ += nL * LASER.heat * TICK;
          this.stats.laserSeconds += TICK;
          this.notice(tg, tk);
          this.lastActive = tk;
          // Light-time: aimed at her predicted place; the error is her unpredicted motion over the round trip, plus jitter and jinking.
          const lt = R / C_LIGHT;
          const seenP = vec3(), seenV = vec3(), nowP = vec3(), nowV = vec3();
          tg.state(tk - lt, seenP, seenV);
          tg.state(tk + lt, nowP, nowV);
          const { aim } = aimLead({ pos: seenP, vel: seenV }, S);
          const err = Math.hypot(nowP.x - aim.x, nowP.y - aim.y, nowP.z - aim.z);
          const sigma = Math.hypot(this.laserSigma(tg, R, tk), err);
          const part = landsOn(tg.layout, this.aim, sigma, gauss(this.seed, this.k, 11));
          const I = laserIntensity(R);
          let loss = 0;
          const kill = laserKillTime(part, R, nL);
          if (Number.isFinite(kill)) loss = TICK / kill;
          else if (part === 'sensors' && I > DAZZLE) loss = nL * DAZZLE_RATE * TICK * Math.min(1, I / 1e6);
          if (loss > 0) this.hit(tg, part, loss, 'laser', tk, nowP, nL * LASER.beam * TICK);
          this.beams.push({ from: S, to: nowP, t: tk, n: nL });
          this.heldRun = 0;
        } else if (on) this.held(tk);
      }
      // The coilgun.
      if (this.count('coilgun') && this.slugsLeft > 0 && tk >= this.nextSlug && R <= SLUG.range) {
        const so = this.slugOdds(tg, tk);
        const on = this.firing.coilgun || (this.auto && so.odds >= this.autoMin);
        if (on && Number.isFinite(so.T)) {
          if (heat.allows(tk)) {
            heat.add(SLUG.heat, tk);
            this.stats.heatJ += SLUG.heat;
            this.slugsLeft--;
            this.stats.slugsFired++;
            this.nextSlug = tk + SLUG.every;
            this.notice(tg, tk);
            this.lastActive = tk;
            const T = so.T;
            // Fire control: her path predicted in the same gravity the slug falls through, with any steady thrust she shows
            // (seen over the last second); the slug is sent to meet her there. Only what she does unforeseen makes it miss.
            const Pb = vec3(), PVb = vec3();
            tg.state(tk - 1, Pb, PVb);
            const g0 = this.gravity(P, vec3()), g1 = this.gravity(Pb, vec3());
            const aObs = vec3(PV.x - PVb.x - 0.5 * (g0.x + g1.x), PV.y - PVb.y - 0.5 * (g0.y + g1.y), PV.z - PVb.z - 0.5 * (g0.z + g1.z));
            if (Math.hypot(aObs.x, aObs.y, aObs.z) < 1e-3) aObs.x = aObs.y = aObs.z = 0;
            const aim = this.predict(P, PV, aObs, T);
            const rel = vec3(aim.x - S.x, aim.y - S.y, aim.z - S.z), L = Math.hypot(rel.x, rel.y, rel.z) || 1;
            const vel = vec3(SV.x + (rel.x / L) * SLUG.speed, SV.y + (rel.y / L) * SLUG.speed, SV.z + (rel.z / L) * SLUG.speed);
            this.slugs.push({ id: ++this.serial, t0: tk, t1: tk + T, from: S, vel, aim, target: tg.id, part: this.aim, done: false, hit: null });
            this.heldRun = 0;
          } else this.held(tk);
        }
      }
    }
    // Slugs arriving this tick.
    for (const s of this.slugs) {
      if (s.done || s.t1 > tk + TICK) continue;
      s.done = true;
      const t2 = this.targets.get(s.target);
      if (!t2) continue;
      const P = vec3(), PV = vec3();
      t2.state(s.t1, P, PV);
      const T = s.t1 - s.t0;
      const R = Math.hypot(s.aim.x - s.from.x, s.aim.y - s.from.y, s.aim.z - s.from.z);
      const err = Math.hypot(P.x - s.aim.x, P.y - s.aim.y, P.z - s.aim.z);
      const odds = slugHitOdds(R, T, t2.jink(s.t0), t2.size, err);
      s.hit = roll(this.seed, s.id, 7) < odds;
      if (s.hit) {
        this.stats.slugHits++;
        const vr = Math.hypot(s.vel.x - PV.x, s.vel.y - PV.y, s.vel.z - PV.z);
        const E = 0.5 * SLUG.mass * vr * vr;
        const sigma = Math.min(t2.size, Math.sqrt(jinkMiss(t2.jink(s.t0), T) ** 2 + (SLUG.dispersion * R) ** 2 + err * err) / 2 + 1);
        const part = landsOn(t2.layout, s.part, sigma, gauss(this.seed, s.id, 13));
        this.hit(t2, part, E / ARMOUR[part].joules, 'coilgun', s.t1, P, E, s.id);
        this.log(s.t1, `Slug hit ${t2.name}: ${part} (${(E / 1e6).toFixed(0)} MJ)`);
      } else this.log(s.t1, `Slug missed ${t2.name} (odds ${(odds * 100).toFixed(odds < 0.1 ? 2 : 0)}%)`);
    }
    this.droneTick(tk, S, SV);
  }

  /** A tick held by the heat store with orders standing: after HEAT_HOLD_NOTE s, the player is told (once a hold). */
  private held(tk: number): void {
    this.stats.held += TICK;
    const before = this.heldRun;
    this.heldRun += TICK;
    if (before < HEAT_HOLD_NOTE && this.heldRun >= HEAT_HOLD_NOTE) {
      const text = `Weapons held ${HEAT_HOLD_NOTE} s by the heat store: the orders stand, and the guns fire again as she cools (Cease fire to stand down)`;
      this.log(tk, text);
      this.notices.push({ t: tk, text, why: 'heat' });
    }
  }

  private droneTick(tk: number, S: Vec3, SV: Vec3): void {
    if (!this.drones.some((d) => d.alive)) return;
    const g = vec3(), a = vec3(), P = vec3(), PV = vec3(), P1 = vec3(), PV1 = vec3();
    const heat = this.shooter.heat;
    const myPd = this.count('pd');
    for (const d of this.drones) {
      if (!d.alive) continue;
      this.lastActive = tk;
      const tg = d.side === 'player' ? this.targets.get(d.target) : null;
      if (d.side === 'player' && !tg) { d.alive = false; d.result = 'spent'; d.tEnd = tk; continue; }
      // Her (or the player's) place now and a tick on.
      if (tg) { tg.state(tk, P, PV); tg.state(tk + TICK, P1, PV1); }
      else { P.x = S.x; P.y = S.y; P.z = S.z; PV.x = SV.x; PV.y = SV.y; PV.z = SV.z; this.shooter.state(tk + TICK, P1, PV1); }
      const size = tg ? tg.size : this.shooter.size ?? 15;
      // Point defence on the side attacked, each turret its own roll.
      const nPd = tg ? tg.pd : myPd;
      const Rd = Math.hypot(P.x - d.pos.x, P.y - d.pos.y, P.z - d.pos.z);
      if (nPd > 0 && Rd <= PD.range && (tg || heat.allows(tk))) {
        if (!tg) { heat.add(nPd * PD.heat * TICK, tk); this.stats.heatJ += nPd * PD.heat * TICK; }
        const p = pdTickOdds(Rd);
        for (let j = 0; j < nPd; j++) {
          if (roll(this.seed, d.id, this.k, 100 + j) < p) {
            d.alive = false; d.result = 'killed'; d.tEnd = tk;
            this.stats.dronesKilled++;
            this.flashes.push({ at: vec3(d.pos.x, d.pos.y, d.pos.z), t: tk, what: 'drone-killed' });
            this.log(tk, `Drone ${d.side === 'player' ? 'shot down by her point defence' : 'killed by point defence'} at ${(Rd / 1e3).toFixed(0)} km`);
            break;
          }
        }
        if (!d.alive) continue;
      }
      // Guidance: pursuit on the zero-effort miss, with a closing term.
      const rx = P.x - d.pos.x, ry = P.y - d.pos.y, rz = P.z - d.pos.z;
      const wx = PV.x - d.vel.x, wy = PV.y - d.vel.y, wz = PV.z - d.vel.z;
      const R = Math.hypot(rx, ry, rz) || 1;
      const ux = rx / R, uy = ry / R, uz = rz / R;
      const closing = -(wx * ux + wy * uy + wz * uz);
      const tgo = R / Math.max(closing, 50);
      const zx = rx + wx * tgo, zy = ry + wy * tgo, zz = rz + wz * tgo;
      const zr = zx * ux + zy * uy + zz * uz;
      const k = DRONE.nav / (tgo * tgo), c = DRONE.k * (DRONE.closing - closing);
      a.x = k * (zx - zr * ux) + c * ux; a.y = k * (zy - zr * uy) + c * uy; a.z = k * (zz - zr * uz) + c * uz;
      let am = Math.hypot(a.x, a.y, a.z);
      if (am > DRONE.accel) { const f = DRONE.accel / am; a.x *= f; a.y *= f; a.z *= f; am = DRONE.accel; }
      if (am * TICK > d.dvLeft) { const f = d.dvLeft / (am * TICK); a.x *= f; a.y *= f; a.z *= f; am *= f; }
      d.dvLeft = Math.max(0, d.dvLeft - am * TICK);
      d.thrust = am;
      this.gravity(d.pos, g);
      const p0 = vec3(d.pos.x, d.pos.y, d.pos.z);
      d.vel.x += (a.x + g.x) * TICK; d.vel.y += (a.y + g.y) * TICK; d.vel.z += (a.z + g.z) * TICK;
      d.pos.x += d.vel.x * TICK; d.pos.y += d.vel.y * TICK; d.pos.z += d.vel.z * TICK;
      // Closest approach over the tick (both moving straight through it).
      const ax = P.x - p0.x, ay = P.y - p0.y, az = P.z - p0.z;
      const bx = P1.x - d.pos.x, by = P1.y - d.pos.y, bz = P1.z - d.pos.z;
      const dx = bx - ax, dy = by - ay, dz = bz - az, dd = dx * dx + dy * dy + dz * dz;
      const s = dd > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy + az * dz) / dd)) : 0;
      const miss = Math.hypot(ax + dx * s, ay + dy * s, az + dz * s);
      if (miss <= size + DRONE.radius) {
        d.alive = false; d.result = 'hit'; d.tEnd = tk + s * TICK;
        const at = vec3(P.x + (P1.x - P.x) * s, P.y + (P1.y - P.y) * s, P.z + (P1.z - P.z) * s);
        if (tg) {
          this.stats.droneHits++;
          const part = landsOn(tg.layout, d.part, 3 + miss / 2, gauss(this.seed, d.id, 17));
          this.hit(tg, part, DRONE.warhead, 'drone', d.tEnd, at, 0, d.id);
          if (part !== 'structure') {
            for (const q of nearestParts(tg.layout, tg.layout[part]).slice(1, 3)) {
              const was = tg.parts[q];
              const rep = strike(tg.parts, q, DRONE.splash);
              this.markHit(tg.marks?.(d.tEnd) ?? null, tg.length, q, was, tg.parts[q], rep.hull, 0, 'splash', d.tEnd, at, d.id);
            }
          }
          this.log(d.tEnd, `Drone struck ${tg.name}: ${part}`);
        } else {
          if (this.shooter.parts) {
            const was = this.shooter.parts.radiators;
            const rep = strike(this.shooter.parts, 'radiators', DRONE.warhead);
            // Her own marks: on the side facing the drone as it came (its velocity reversed, from her place).
            const from = vec3(at.x - d.vel.x, at.y - d.vel.y, at.z - d.vel.z);
            this.markHit(this.shooter.marks?.(d.tEnd) ?? null, this.shooter.length ?? 100, 'radiators', was, this.shooter.parts.radiators, rep.hull, 0, 'drone', d.tEnd, at, d.id, from);
          }
          this.flashes.push({ at, t: d.tEnd, what: 'drone' });
          this.log(d.tEnd, 'A drone struck you');
        }
        continue;
      }
      if (tk - d.t0 > DRONE.life || (d.dvLeft <= 0 && closing < 0)) { d.alive = false; d.result = 'spent'; d.tEnd = tk; this.log(tk, 'A drone missed and is spent'); }
    }
  }

  /** Where a body at p with velocity v, pushed by `extra` on top of gravity, will be in T s (RK4). */
  predict(p: Vec3, v: Vec3, extra: Vec3, T: number): Vec3 {
    const n = Math.min(200, Math.max(4, Math.ceil(T / 2))), h = T / n;
    let x = p.x, y = p.y, z = p.z, u = v.x, w = v.y, q = v.z;
    const g = vec3(), at = vec3();
    const acc = (px: number, py: number, pz: number) => {
      at.x = px; at.y = py; at.z = pz;
      this.gravity(at, g);
      return [g.x + extra.x, g.y + extra.y, g.z + extra.z];
    };
    for (let i = 0; i < n; i++) {
      const a1 = acc(x, y, z);
      const a2 = acc(x + 0.5 * h * u, y + 0.5 * h * w, z + 0.5 * h * q);
      const u2 = u + 0.5 * h * a1[0], w2 = w + 0.5 * h * a1[1], q2 = q + 0.5 * h * a1[2];
      const a3 = acc(x + 0.5 * h * u2, y + 0.5 * h * w2, z + 0.5 * h * q2);
      const u3 = u + 0.5 * h * a2[0], w3 = w + 0.5 * h * a2[1], q3 = q + 0.5 * h * a2[2];
      const a4 = acc(x + h * u3, y + h * w3, z + h * q3);
      const u4 = u + h * a3[0], w4 = w + h * a3[1], q4 = q + h * a3[2];
      x += (h / 6) * (u + 2 * u2 + 2 * u3 + u4); y += (h / 6) * (w + 2 * w2 + 2 * w3 + w4); z += (h / 6) * (q + 2 * q2 + 2 * q3 + q4);
      u += (h / 6) * (a1[0] + 2 * a2[0] + 2 * a3[0] + a4[0]); w += (h / 6) * (a1[1] + 2 * a2[1] + 2 * a3[1] + a4[1]); q += (h / 6) * (a1[2] + 2 * a2[2] + 2 * a3[2] + a4[2]);
    }
    return vec3(x, y, z);
  }
}

/** Half the distance to the nearest other part along her hull (how far a shot may stray and still land on this one), m. */
function gapToNext(layout: PartLayout, part: SubId): number {
  if (part === 'structure') return Infinity;
  const p = layout[part];
  let best = Infinity;
  for (const q of Object.keys(layout) as (keyof PartLayout)[]) {
    if (q === part) continue;
    const o = layout[q];
    best = Math.min(best, Math.hypot(o.x - p.x, o.y - p.y, o.z - p.z));
  }
  return best / 2;
}

/** The error function (Abramowitz and Stegun 7.1.26, to 1.5e-7). */
export function erf(x: number): number {
  const s = Math.sign(x), a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

/** A target's half-size as presented to a slug or drone, m (a hull seen at an angle). */
export const presentedSize = (length: number): number => Math.min(60, Math.max(4, 0.13 * length));
