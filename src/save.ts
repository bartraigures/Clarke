// Saved games. Everything here is plain logic with no page in sight, so it can
// be tested on its own: the shape of a saved game and its version, checking and
// migrating what comes back from storage, turning body ids back into bodies,
// the two save slots (and a place to set a bad save aside), and a registry of
// extra sections that other parts of the game can add to every save.
//
// main.ts gathers the game's state into a Snapshot (takeSnapshot) and puts it
// back (resolveSnapshot, then applyCore, then its own view and star flight).
import type { Elements, Vec3 } from './sim/kepler';
import type { Ship, ShipSnapshot } from './sim/ship';
import type { StarshipSnapshot } from './sim/starflight';
import type { Body, System } from './sim/system';
import type { PlanMode } from './sim/autopilot';
import type { ArrivalChoice } from './ui/plan';
import type { SurfacePilotSnap } from './sim/surfacepilot';
import { restoreMovedRocks } from './sim/grapple';
import { fleetOfOne, type FleetSnap } from './sim/fleet';
import { isClassId } from './sim/shipclass';
import { isRoverClass } from './sim/rover';
import type { RoverParkSnap } from './sim/rovers';
import { emptyUnderSave } from './sim/undersea';

/**
 * Bump when the shape changes, and add a migration from the old number below.
 *   2: surface landing. ship.landed (standing on the ground, or null), ship.gear
 *      (legs out), and `surface`, the landing autopilot's progress (or null).
 *   3: visitors. `visitors`, bodies passing through on unbound orbits (Rama, from
 *      ?rama): each one's id, name, orbit and spin axis. Older saves have none.
 *   4: moved rocks. `moved`, small bodies pushed off their own orbits by a
 *      grappled ship (src/sim/grapple.ts): id, parent and the new orbit. Older
 *      saves have none; the surface autopilot may be in mode 'clamp'.
 *   5: the fleet. `fleet`: every ship owned or hired (src/sim/fleet.ts), which one
 *      is flown (she is `ship`, her hold the economy's), and each other one's
 *      state, class, name, hold and fittings, cradle and hire. Older saves are a
 *      fleet of one, the Packet. Since the barque each carried ship has a
 *      `slot` (which of her host's cradles); saves without one are read as
 *      slot 0, the Packet's one cradle (sim/fleet.ts settleSlots), so the
 *      version stays 5.
 *   6: arms (src/sim/arms.ts, docs/privateer.md P0). Each stored ship's `stores`
 *      gains `arms` (hardpoint id to item id); the flown ship's are in the
 *      `arms` section (main.ts). Older saves have none fitted.
 *   7: subsystems and heat (src/sim/damage.ts, src/sim/heat.ts, docs/privateer.md
 *      P1). Every stored ship (the flown one and the fleet's) gains `damage`
 *      (each part's condition, and lives lost) and `heat` (the heat store, J,
 *      radiators out or folded, and its clock). Older saves have neither: their
 *      ships load cold, radiators out, and their hull figure spread evenly over
 *      the parts (a sound ship is sound in every part).
 *   8: lander water (src/sim/shipclass.ts landerWater; the barque's 500 t, the
 *      Packet's 40 t). Every fleet ship (the flown one too) gains `water`, the
 *      tonnes in her lander tanks. Older saves have empty tanks.
 *   9: rovers (src/sim/rovers.ts, docs/rovers.md stage 1). `rovers`: each rover
 *      owned, in a fleet ship's hold (`aboard`, her id) or out on the ground
 *      (`st`, her state: place, heading, speeds, power, condition, any drive-to
 *      order). Older saves have none.
 *  10: two-mode drives (the tender: src/sim/ship.ts DualDrive, docs/jupiter.md
 *      J2). A stored ship with one gains `dual`: the mode flown ('wet' or
 *      'torch') and the idle tank's propellant, kg (the active tank's is her
 *      dvSpent as before). Older saves have no tenders: nothing to add.
 *      (Within version 10, a ship whose rock grapple is out or moving gains
 *      `grapple`: how far out, 0..1, and which way it is driven; absent, it is
 *      stowed, or out if she is clamped. src/sim/grapple.ts GRAPPLE_RIG.)
 *  11: under the ice (src/sim/undersea.ts, docs/oceans.md O4). The section
 *      `oceans`: where the player is (aboard the ship, in a well's bell, at
 *      its moon-pool hall or under-ice station, or at a smack's helm), her
 *      smacks (each one's well, berth or state in the water, controls,
 *      lamps, hire) and the bells. Older saves gain an empty one: the
 *      player aboard her ship, no smacks.
 *  12: the real sky (src/sim/ephemeris.ts, lunar.ts, orient.ts). Nothing new
 *      is stored: the Moon, planets and moons are where theories put them on
 *      the date, not on fixed J2000 elements, so older saves' worlds have
 *      moved (the Moon by up to half its orbit). An older save whose
 *      autopilot was flying loses its planned burns (and any burn under way)
 *      and the autopilot plans again from where she is; nodes laid by hand
 *      are kept (the player sees them against the new sky). Landed ships
 *      stand where they stood (body-fixed), orbits are kept as they were.
 *  13: the gig (src/gigflight.ts, docs/wings.md W4): fleet ships of class
 *      `gig` (parked, they are ordinary landed ships), and the section
 *      `wing`: the flown gig's craft while she is under way (null parked;
 *      sim/wingflight.ts WingSnap). Older saves have no gigs: nothing to add.
 *  14: boarding and prizes (docs/privateer.md P3, sim/boarding.ts,
 *      sim/prize.ts): fleet ships may carry `prize`, `hands`, `tow` and
 *      `sail`; fleet ships of the NPC classes (brig, transport, sloop,
 *      cutter); the section `prizes` (a clamp holding and a boarding under
 *      way, the incidents kept for P4); the `npcs` section's loose ships
 *      gain hails and when they struck. Older saves have none of these:
 *      nothing to add (an absent section starts empty).
 *  15: hit records (docs/damage-visuals.md D0, src/sim/hitmarks.ts): a
 *      ship's `damage` may carry `marks` (dents, holes, cuts, panels gone,
 *      heat, patches; packed rows, at most 64), and so may the `npcs`
 *      section's loose ships. Older saves have none: their ships load
 *      clean (whatever their parts' conditions).
 */
export const SAVE_VERSION = 15;

/** Something passing through the home system on an unbound orbit (src/sim/rama.ts). */
export interface VisitorSnap { id: string; name: string; el: Elements; axis: Vec3 }

/** Where a body that can move between stars (a carrier) is: its parent and orbit. */
export interface BodyPlace { id: string; parent: string; el: Elements }
/** An orbit a carrier has kept in a system (star: catalogue index, null for Sol). */
export interface BerthSnap { carrier: string; star: number | null; parent: string; el: Elements }

/** The goal of a star flight: the edge of the destination system (phase 1), or her berth there (phase 2). */
export type GoalSnap =
  | { kind: 'edge'; name: string; mark: Vec3; cruise: number }
  | { kind: 'berth'; name: string; parent: string; el: Elements; cruise: number };

/** A flight between stars in progress. Stars are catalogue indexes; null means Sol. */
export interface CrossSnap {
  ship: StarshipSnapshot;
  /** The carrier she flies as, or null for the packet under her own drive. */
  carrier: string | null;
  /** The star her position is counted from. */
  frame: number | null;
  /** The system being made for (phase 1 or 2). */
  dest: number | null;
  phase: number;
  cruise: number;
  bow0: Vec3;
  wasArrived: boolean;
  /** The goal; null when stopping, burning or coasting (those live in `ship`). */
  goal: GoalSnap | null;
}

export interface ViewSnap {
  /** Body id the camera centres on; null for the ship. */
  focus: string | null;
  dist: number;
  yaw: number;
  pitch: number;
  orbits: boolean;
}

export interface AutoSnap { target: string; mode: PlanMode; legs: number; arrival: ArrivalChoice }

export interface Snapshot {
  version: number;
  /** Real time it was saved, ms since 1970. */
  savedAt: number;
  /** Sim time, s since J2000. */
  t: number;
  /** How far the ship's clock is behind home, s. */
  clockLag: number;
  /** Star systems brought into being, by catalogue index, in the order they were made. */
  systems: number[];
  ship: ShipSnapshot;
  carriers: BodyPlace[];
  berths: BerthSnap[];
  cross: CrossSnap | null;
  auto: AutoSnap | null;
  /** Station the docking autopilot was taking her in to; it starts its approach again on load. */
  docking: string | null;
  /** The landing (or lift-off) autopilot's progress; it carries on from there on load. Version 2 on. */
  surface?: SurfacePilotSnap | null;
  view: ViewSnap;
  /** Visitors on unbound orbits round Sol. Version 3 on. */
  visitors: VisitorSnap[];
  /** Rocks pushed off their own orbits (src/sim/grapple.ts movedRocks). Version 4 on. */
  moved: BodyPlace[];
  /** The fleet: the flown ship is `ship`; the others are here. Version 5 on. */
  fleet: FleetSnap;
  /** Rovers, aboard ships of the fleet or out on the ground. Version 9 on. */
  rovers: RoverParkSnap;
  /** Extra sections, by name (see registerSaveSection). */
  sections?: Record<string, unknown>;
}

export class SaveError extends Error {}

// ---------------------------------------------------------------- migration

/**
 * Migrations, keyed by the version they upgrade FROM. Each takes the raw object
 * of that version and returns one of the next version. For example, when
 * SAVE_VERSION becomes 2:
 *   1: (s) => ({ ...s, version: 2, newField: defaultValue }),
 */
export const MIGRATIONS: Record<number, (s: any) => any> = {
  // Version 1 had no landing: nobody was on the ground, legs stowed, no landing autopilot.
  1: (s) => ({ ...s, version: 2, ship: { ...s.ship, landed: null, gear: false }, surface: null }),
  // Version 2 had no visitors.
  2: (s) => ({ ...s, version: 3, visitors: [] }),
  // Version 3 had no rocks moved off their orbits.
  3: (s) => ({ ...s, version: 4, moved: [] }),
  // Version 4 had one ship, the Packet: a fleet of one.
  4: (s) => ({ ...s, version: 5, fleet: fleetOfOne() }),
  // Version 5 had no arms: every stored ship's fittings gain an empty set.
  5: (s) => ({
    ...s, version: 6,
    fleet: s.fleet && Array.isArray(s.fleet.ships)
      ? { ...s.fleet, ships: s.fleet.ships.map((x: any) => (x && x.stores ? { ...x, stores: { ...x.stores, arms: {} } } : x)) }
      : s.fleet,
  }),
  // Version 6 had no parts or heat: absent, they load sound (the hull figure spread evenly) and cold (ship.ts restore).
  6: (s) => ({ ...s, version: 7 }),
  // Version 7 had no lander water tanks: every fleet ship's are empty.
  7: (s) => ({
    ...s, version: 8,
    fleet: s.fleet && Array.isArray(s.fleet.ships)
      ? { ...s.fleet, ships: s.fleet.ships.map((x: any) => (x && typeof x === 'object' ? { ...x, water: 0 } : x)) }
      : s.fleet,
  }),
  // Version 8 had no rovers.
  8: (s) => ({ ...s, version: 9, rovers: { seq: 1, rovers: [] } }),
  // Version 9 had no two-mode drives (no tenders).
  9: (s) => ({ ...s, version: 10 }),
  // Version 10 had nothing under the ice: aboard the ship, no smacks, the bells at their heads.
  10: (s) => ({ ...s, version: 11, sections: { ...(s.sections && typeof s.sections === 'object' ? s.sections : {}), oceans: emptyUnderSave() } }),
  // Version 11 had the Moon and planets on fixed elements: a course the autopilot planned then aims where they are not
  // now. Its planned burns (and one under way) go; it plans again from where she is. Hand-made nodes are kept.
  11: (s) => ({ ...s, version: 12, ship: s.auto && s.ship && typeof s.ship === 'object' ? { ...s.ship, nodes: [], burn: null } : s.ship }),
  // Version 12 had no gigs: no winged craft in the fleet, none under way.
  12: (s) => ({ ...s, version: 13 }),
  // Version 13 had no prizes, no boarding, no NPC classes in the fleet.
  13: (s) => ({ ...s, version: 14 }),
  // Version 14 had no marks on any hull: they load clean.
  14: (s) => ({ ...s, version: 15 }),
};

/** Bring a parsed save up to the present version and check its shape. Throws SaveError. */
export function migrate(raw: unknown, migrations = MIGRATIONS, current = SAVE_VERSION): Snapshot {
  if (!raw || typeof raw !== 'object') throw new SaveError('save is not an object');
  let s = raw as any;
  if (typeof s.version !== 'number') throw new SaveError('save has no version');
  if (s.version > current) throw new SaveError(`save is from a newer version (${s.version}; this game reads ${current})`);
  while (s.version < current) {
    const m = migrations[s.version];
    if (!m) throw new SaveError(`no way to upgrade a version ${s.version} save`);
    const from = s.version;
    s = m(s);
    if (!s || typeof s.version !== 'number' || s.version <= from) throw new SaveError(`upgrade from version ${from} failed`);
  }
  check(s);
  return s as Snapshot;
}

/** Text to snapshot: parse, migrate, check. Throws SaveError. */
export function decode(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SaveError('save is not valid JSON');
  }
  return migrate(raw);
}

export const encode = (s: Snapshot): string => JSON.stringify(s);

// ---------------------------------------------------------------- shape checks

const fail = (where: string): never => {
  throw new SaveError(`save is damaged (${where})`);
};
const num = (x: unknown, where: string) => (typeof x === 'number' && Number.isFinite(x) ? x : fail(where));
const numOrNull = (x: unknown, where: string) => (x === null ? x : num(x, where));
const str = (x: unknown, where: string) => (typeof x === 'string' && x ? x : fail(where));
const bool = (x: unknown, where: string) => (typeof x === 'boolean' ? x : fail(where));
const obj = (x: unknown, where: string): any => (x && typeof x === 'object' && !Array.isArray(x) ? x : fail(where));
const arr = (x: unknown, where: string): any[] => (Array.isArray(x) ? x : fail(where));
const vec = (x: unknown, where: string) => {
  const v = obj(x, where);
  num(v.x, where); num(v.y, where); num(v.z, where);
};
const triple = (x: unknown, where: string) => {
  const a = arr(x, where);
  if (a.length !== 3) fail(where);
  a.forEach((k) => num(k, where));
};
const elements = (x: unknown, where: string) => {
  const e = obj(x, where);
  for (const k of ['a', 'e', 'i', 'lan', 'argp', 'M0', 'epoch']) num(e[k], `${where}.${k}`);
};
const starRef = (x: unknown, where: string) => (x === null ? null : Number.isInteger(x) && (x as number) >= 0 ? x : fail(where));

function checkShip(sh: any, w: string): void {
  str(sh.parent, `${w}.parent`);
  elements(sh.el, `${w}.el`);
  num(sh.t, `${w}.t`);
  vec(sh.r, `${w}.r`); vec(sh.v, `${w}.v`); vec(sh.w, `${w}.w`);
  const q = arr(sh.q, `${w}.q`);
  if (q.length !== 4) fail(`${w}.q`);
  q.forEach((k) => num(k, `${w}.q`));
  num(sh.dvSpent, `${w}.dvSpent`); num(sh.hull, `${w}.hull`);
  bool(sh.crashed, `${w}.crashed`); bool(sh.free, `${w}.free`); bool(sh.armed, `${w}.armed`);
  bool(sh.hold, `${w}.hold`); bool(sh.fine, `${w}.fine`);
  if (sh.wreckedOn !== null && typeof sh.wreckedOn !== 'string') fail(`${w}.wreckedOn`);
  if (sh.docked !== null) {
    str(obj(sh.docked, `${w}.docked`).station, `${w}.docked.station`);
    vec(sh.docked.offset, `${w}.docked.offset`);
  }
  for (const n of arr(sh.nodes, `${w}.nodes`)) {
    obj(n, `${w}.nodes`);
    for (const k of ['t', 'prograde', 'normal', 'radial']) num(n[k], `${w}.nodes`);
    if (n.inertial !== undefined) vec(n.inertial, `${w}.nodes`);
    if (n.window !== undefined) num(n.window, `${w}.nodes`);
    if (n.aim !== undefined) str(n.aim, `${w}.nodes`);
  }
  if (sh.burn !== null) {
    vec(obj(sh.burn, `${w}.burn`).dir, `${w}.burn`);
    num(sh.burn.remaining, `${w}.burn`);
    if (sh.burn.window !== undefined) num(sh.burn.window, `${w}.burn`);
    if (sh.burn.from !== undefined) num(sh.burn.from, `${w}.burn`);
    if (sh.burn.last !== undefined && typeof sh.burn.last !== 'boolean') fail(`${w}.burn`);
  }
  if (sh.landed !== undefined && sh.landed !== null) {
    const L = obj(sh.landed, `${w}.landed`);
    str(L.body, `${w}.landed.body`);
    for (const k of ['lat', 'lon', 'groundRadius', 'height']) num(L[k], `${w}.landed.${k}`);
    const lq = arr(L.q, `${w}.landed.q`);
    if (lq.length !== 4) fail(`${w}.landed.q`);
    lq.forEach((k) => num(k, `${w}.landed.q`));
    if (L.body !== sh.parent) fail(`${w}.landed.body`);
  }
  if (sh.gear !== undefined) bool(sh.gear, `${w}.gear`);
  if (sh.damage !== undefined) {
    const d = obj(sh.damage, `${w}.damage`);
    for (const v of Object.values(obj(d.parts, `${w}.damage.parts`))) num(v, `${w}.damage.parts`);
    num(d.casualties, `${w}.damage.casualties`);
  }
  if (sh.heat !== undefined) {
    const h = obj(sh.heat, `${w}.heat`);
    num(h.H, `${w}.heat.H`); num(h.t, `${w}.heat.t`); bool(h.extended, `${w}.heat.extended`);
  }
}

function check(s: any): void {
  num(s.savedAt, 'savedAt');
  num(s.t, 't');
  num(s.clockLag, 'clockLag');
  arr(s.systems, 'systems').forEach((i) => starRef(i, 'systems'));
  checkShip(obj(s.ship, 'ship'), 'ship');
  for (const c of arr(s.carriers, 'carriers')) {
    str(obj(c, 'carriers').id, 'carriers'); str(c.parent, 'carriers'); elements(c.el, 'carriers');
  }
  for (const b of arr(s.berths, 'berths')) {
    str(obj(b, 'berths').carrier, 'berths'); starRef(b.star, 'berths'); str(b.parent, 'berths'); elements(b.el, 'berths');
  }
  if (s.cross !== null) {
    const c = obj(s.cross, 'cross');
    const ss = obj(c.ship, 'cross.ship');
    for (const k of ['base', 'fine', 'u', 'bow', 'burnDir']) triple(ss[k], `cross.ship.${k}`);
    for (const k of ['accel', 'rcsAccel', 'turnRate', 'throttle', 'rcs', 'lag', 'dvUsed', 'burnLeft', 'closing', 'time', 'gRel']) num(ss[k], `cross.ship.${k}`);
    numOrNull(ss.dvBudget, 'cross.ship.dvBudget');
    numOrNull(ss.miss, 'cross.ship.miss');
    for (const k of ['stopping', 'arrived', 'rcsOnly', 'settled']) bool(ss[k], `cross.ship.${k}`);
    if (c.carrier !== null) str(c.carrier, 'cross.carrier');
    starRef(c.frame, 'cross.frame');
    starRef(c.dest, 'cross.dest');
    if (![0, 1, 2].includes(c.phase)) fail('cross.phase');
    num(c.cruise, 'cross.cruise');
    vec(c.bow0, 'cross.bow0');
    bool(c.wasArrived, 'cross.wasArrived');
    if (c.goal !== null) {
      const g = obj(c.goal, 'cross.goal');
      str(g.name, 'cross.goal'); num(g.cruise, 'cross.goal');
      if (g.kind === 'edge') vec(g.mark, 'cross.goal.mark');
      else if (g.kind === 'berth') { str(g.parent, 'cross.goal'); elements(g.el, 'cross.goal'); }
      else fail('cross.goal.kind');
    }
  }
  if (s.auto !== null) {
    const a = obj(s.auto, 'auto');
    str(a.target, 'auto.target');
    if (!['fast', 'now', 'cheapest'].includes(a.mode)) fail('auto.mode');
    num(a.legs, 'auto.legs');
    obj(a.arrival, 'auto.arrival');
  }
  if (s.docking !== null) str(s.docking, 'docking');
  if (s.surface !== undefined && s.surface !== null) {
    const p = obj(s.surface, 'surface');
    if (!['land', 'ascend', 'clamp'].includes(p.mode)) fail('surface.mode');
    str(p.body, 'surface.body');
    str(p.phase, 'surface.phase');
    numOrNull(p.tf, 'surface.tf');
    num(p.aligns, 'surface.aligns');
    if (p.mode === 'land' || p.mode === 'clamp') {
      const a = obj(p.aim, 'surface.aim');
      for (const k of ['lat', 'lon', 'groundRadius']) num(a[k], 'surface.aim');
      numOrNull(p.periapsis, 'surface.periapsis');
    } else {
      const a = obj(p.ascent, 'surface.ascent');
      vec(a.normal, 'surface.ascent');
      for (const k of ['radius', 'groundRadius', 'accel']) num(a[k], 'surface.ascent');
    }
  }
  const v = obj(s.view, 'view');
  if (v.focus !== null) str(v.focus, 'view.focus');
  num(v.dist, 'view.dist'); num(v.yaw, 'view.yaw'); num(v.pitch, 'view.pitch'); bool(v.orbits, 'view.orbits');
  for (const x of arr(s.visitors, 'visitors')) {
    str(obj(x, 'visitors').id, 'visitors.id'); str(x.name, 'visitors.name'); elements(x.el, 'visitors.el'); vec(x.axis, 'visitors.axis');
  }
  for (const m of arr(s.moved, 'moved')) {
    str(obj(m, 'moved').id, 'moved.id'); str(m.parent, 'moved.parent'); elements(m.el, 'moved.el');
  }
  const f = obj(s.fleet, 'fleet');
  const ships = arr(f.ships, 'fleet.ships');
  if (!ships.length || !Number.isInteger(f.active) || f.active < 0 || f.active >= ships.length) fail('fleet.active');
  num(f.seq, 'fleet.seq');
  const ids = new Set<string>();
  ships.forEach((x, i) => {
    const w = `fleet.ships[${i}]`;
    str(obj(x, w).id, `${w}.id`); str(x.name, `${w}.name`);
    if (ids.has(x.id)) fail(`${w}.id`);
    ids.add(x.id);
    if (!isClassId(x.cls)) fail(`${w}.cls`);
    if (i === f.active) {
      if (x.ship !== null || x.stores !== null || x.carriedBy !== null) fail(w);
    } else {
      checkShip(obj(x.ship, `${w}.ship`), `${w}.ship`);
      const st = obj(x.stores, `${w}.stores`);
      num(st.holdCapacity, `${w}.stores`);
      for (const l of arr(st.hold, `${w}.stores.hold`)) { str(obj(l, `${w}.stores.hold`).good, `${w}.stores.hold`); num(l.units, `${w}.stores.hold`); num(l.paid, `${w}.stores.hold`); }
      if (st.gear !== null && typeof st.gear !== 'string') fail(`${w}.stores.gear`);
      if (st.grapple !== null && typeof st.grapple !== 'string') fail(`${w}.stores.grapple`);
      if (st.arms !== undefined) for (const v of Object.values(obj(st.arms, `${w}.stores.arms`))) if (typeof v !== 'string') fail(`${w}.stores.arms`);
    }
    if (x.carriedBy !== null) str(x.carriedBy, `${w}.carriedBy`);
    // (A cradle slot, since the barque: missing in older saves, which had the Packet's one cradle.)
    if (x.slot !== undefined && x.slot !== null && !(Number.isInteger(x.slot) && x.slot >= 0)) fail(`${w}.slot`);
    // Lander water, tonnes (version 8).
    if (x.water !== undefined && !(typeof x.water === 'number' && Number.isFinite(x.water) && x.water >= 0)) fail(`${w}.water`);
    if (x.hire !== null) { str(obj(x.hire, `${w}.hire`).station, `${w}.hire`); num(x.hire.rate, `${w}.hire`); num(x.hire.since, `${w}.hire`); }
  });
  for (const x of ships) if (x.carriedBy !== null && (!ids.has(x.carriedBy) || x.carriedBy === x.id)) fail('fleet.carriedBy');
  // (A save of this version written without the section, as tests and tools write them: no rovers.)
  if (s.rovers === undefined) s.rovers = { seq: 1, rovers: [] };
  const rv = obj(s.rovers, 'rovers');
  num(rv.seq, 'rovers.seq');
  const rids = new Set<string>();
  arr(rv.rovers, 'rovers.rovers').forEach((r, i) => {
    const w = `rovers.rovers[${i}]`;
    str(obj(r, w).id, `${w}.id`); str(r.name, `${w}.name`);
    if (rids.has(r.id)) fail(`${w}.id`);
    rids.add(r.id);
    if (!isRoverClass(r.cls)) fail(`${w}.cls`);
    if (r.st === null) {
      if (typeof r.aboard !== 'string' || !ids.has(r.aboard)) fail(`${w}.aboard`);
    } else {
      const st = obj(r.st, `${w}.st`);
      str(st.body, `${w}.st.body`);
      for (const k of ['lat', 'lon', 'r', 'heading', 'vf', 'vs', 'vu', 't', 'energy', 'hull', 'odometer', 'steer']) num(st[k], `${w}.st.${k}`);
      bool(st.onGround, `${w}.st.onGround`); bool(st.tipped, `${w}.st.tipped`);
      if (st.auto !== null && st.auto !== undefined) {
        const a = obj(st.auto, `${w}.st.auto`);
        for (const k of ['lat', 'lon', 'arrive', 'since']) num(a[k], `${w}.st.auto`);
        str(a.name, `${w}.st.auto`);
      }
    }
  });
  if (s.sections !== undefined) obj(s.sections, 'sections');
}

// ---------------------------------------------------------------- ids to bodies

/** What restoring needs from the game. */
export interface SaveWorld {
  /** Bring a star's system into being by catalogue index (a no-op if it exists). Throw if there is no such star. */
  ensureStar(index: number): void;
  /** The body with this id, if there is one. */
  find(id: string): Body | undefined;
  /** Make the visitors exactly those the save has (adding or removing). Called before any id is looked up. */
  setVisitors?(v: VisitorSnap[]): void;
}

/**
 * Make every star system the save mentions, then check that every body it names
 * exists. Returns a lookup that cannot fail. Throws SaveError, having changed
 * nothing but (possibly) generating systems, which is harmless.
 */
export function resolveSnapshot(s: Snapshot, world: SaveWorld): (id: string) => Body {
  const stars = new Set<number>(s.systems);
  for (const b of s.berths) if (b.star !== null) stars.add(b.star);
  if (s.cross) for (const k of [s.cross.frame, s.cross.dest]) if (k !== null) stars.add(k);
  for (const i of stars) {
    try {
      world.ensureStar(i);
    } catch (e) {
      throw new SaveError(`cannot rebuild star system ${i}: ${(e as Error).message}`);
    }
  }
  world.setVisitors?.(s.visitors);
  const ids = new Set<string>([s.ship.parent]);
  if (s.ship.docked) ids.add(s.ship.docked.station);
  for (const c of s.carriers) ids.add(c.id).add(c.parent);
  for (const b of s.berths) ids.add(b.carrier).add(b.parent);
  if (s.cross?.carrier) ids.add(s.cross.carrier);
  if (s.cross?.goal?.kind === 'berth') ids.add(s.cross.goal.parent);
  if (s.auto) ids.add(s.auto.target);
  if (s.docking) ids.add(s.docking);
  if (s.surface) ids.add(s.surface.body);
  if (s.view.focus) ids.add(s.view.focus);
  for (const m of s.moved) ids.add(m.id).add(m.parent);
  for (const f of s.fleet.ships) {
    if (!f.ship) continue;
    ids.add(f.ship.parent);
    if (f.ship.docked) ids.add(f.ship.docked.station);
    if (f.ship.habitat) ids.add(f.ship.habitat);
  }
  if (s.fleet.ships.some((f) => f.hire)) for (const f of s.fleet.ships) if (f.hire) ids.add(f.hire.station);
  for (const r of s.rovers.rovers) if (r.st) ids.add(r.st.body);
  const missing = [...ids].filter((id) => !world.find(id));
  if (missing.length) throw new SaveError(`save names bodies that do not exist: ${missing.join(', ')}`);
  return (id: string) => world.find(id)!;
}

/**
 * Put the carriers back where they were, moved rocks on their new orbits (and
 * any moved since back on their own), and the ship as she was. Run after
 * resolveSnapshot. Returns the rocks whose orbits changed (for their lines).
 */
export function applyCore(s: Snapshot, sys: System, ship: Ship, get: (id: string) => Body): Body[] {
  for (const c of s.carriers) sys.reparent(get(c.id), get(c.parent), { ...c.el });
  const moved = restoreMovedRocks(sys.bodies, s.moved, (id) => (sys.has(id) ? sys.get(id) : undefined));
  sys.update(s.t);
  ship.restore(s.ship, get);
  return moved;
}

/** The carriers' places, for the save. */
export const placesOf = (bodies: Body[]): BodyPlace[] =>
  bodies.filter((b) => b.parent && b.def.elements).map((b) => ({ id: b.def.id, parent: b.parent!.def.id, el: { ...b.def.elements! } }));

/** Assemble a snapshot: the game's own state plus every registered section. */
export function takeSnapshot(core: Omit<Snapshot, 'version' | 'savedAt' | 'sections' | 'rovers'> & { rovers?: RoverParkSnap }, registry = defaultSections, now = Date.now()): Snapshot {
  const sections = registry.save();
  return { version: SAVE_VERSION, savedAt: now, ...core, rovers: core.rovers ?? { seq: 1, rovers: [] }, ...(Object.keys(sections).length ? { sections } : {}) };
}

// ---------------------------------------------------------------- extra sections

/** A part of the game that keeps its own state in the save (cargo, money, ...). */
export interface SaveSection {
  /** Plain JSON-safe data. */
  save(): unknown;
  /** Take back what `save` gave. May throw: the error is reported and the rest of the load goes on. */
  load(data: unknown): void;
  /** Called on load when the save has no data for this section (an older save, say): start afresh. */
  reset?(): void;
}

export class SectionRegistry {
  private readonly handlers = new Map<string, SaveSection>();
  /** Data loaded for sections nobody has registered (yet): handed over on registration, and kept in later saves. */
  private readonly pending = new Map<string, unknown>();

  /** Add a section. If a save already loaded has data for it, that is loaded into it at once. */
  register(name: string, h: SaveSection): void {
    this.handlers.set(name, h);
    if (this.pending.has(name)) {
      const data = this.pending.get(name);
      this.pending.delete(name);
      h.load(data);
    }
  }

  save(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [name, data] of this.pending) out[name] = data;
    for (const [name, h] of this.handlers) out[name] = h.save();
    return out;
  }

  /** Hand each section its data. Returns problems, one line each. */
  load(sections: Record<string, unknown> | undefined): string[] {
    const problems: string[] = [];
    this.pending.clear();
    const data = sections ?? {};
    for (const [name, h] of this.handlers) {
      try {
        if (name in data) h.load(data[name]);
        else h.reset?.();
      } catch (e) {
        problems.push(`${name}: ${(e as Error).message}`);
      }
    }
    for (const name of Object.keys(data)) if (!this.handlers.has(name)) this.pending.set(name, data[name]);
    return problems;
  }
}

export const defaultSections = new SectionRegistry();
/** Add a section to every save: `registerSaveSection('trade', { save: () => ..., load: (d) => ..., reset: () => ... })`. */
export const registerSaveSection = (name: string, h: SaveSection) => defaultSections.register(name, h);

// ---------------------------------------------------------------- storage

/** The part of localStorage used here. */
export interface KeyValue {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export type Slot = 'auto' | 'quick';
const SLOTS: Slot[] = ['auto', 'quick'];

/** Two save slots and a place to set aside a save that would not load. */
export class SaveStore {
  constructor(private readonly kv: KeyValue, private readonly prefix = 'space.save.') {}

  key(slot: Slot | 'bad'): string {
    return this.prefix + slot;
  }

  /** Write a save. Returns an error message, or null. */
  write(slot: Slot, s: Snapshot): string | null {
    const text = encode(s);
    // A state that would not load back (a NaN somewhere, written as null) never takes the place of a good save.
    try {
      decode(text);
    } catch (e) {
      return `the game's state does not check out (${(e as Error).message})`;
    }
    try {
      this.kv.setItem(this.key(slot), text);
      return null;
    } catch {
      // Out of room: the set-aside bad save is the only thing worth giving up.
      try {
        this.kv.removeItem(this.key('bad'));
        this.kv.setItem(this.key(slot), text);
        return null;
      } catch (e) {
        return `could not save (${(e as Error).name || 'storage refused'})`;
      }
    }
  }

  raw(slot: Slot): string | null {
    try {
      return this.kv.getItem(this.key(slot));
    } catch {
      return null;
    }
  }

  has(slot: Slot): boolean {
    return this.raw(slot) !== null;
  }

  /** When a slot was saved (ms), from a quick look; 0 if it cannot tell. */
  private when(slot: Slot): number {
    const m = /"savedAt":(\d+(?:\.\d+)?)/.exec(this.raw(slot) ?? '');
    return m ? Number(m[1]) : 0;
  }

  /** Slots holding a save, newest first. */
  newest(): Slot[] {
    return SLOTS.filter((s) => this.has(s)).sort((a, b) => this.when(b) - this.when(a));
  }

  /** Read and check a slot. Throws SaveError for a save that is there but bad. Null if empty. */
  read(slot: Slot): Snapshot | null {
    const text = this.raw(slot);
    return text === null ? null : decode(text);
  }

  /** Move a bad save out of its slot, under the 'bad' key, with why it failed, for looking at later. */
  setAside(slot: Slot, why: string): void {
    const text = this.raw(slot);
    try {
      this.kv.removeItem(this.key(slot));
      if (text !== null) this.kv.setItem(this.key('bad'), JSON.stringify({ slot, why, at: Date.now(), text }));
    } catch {
      // nothing more to be done
    }
  }

  clear(): void {
    for (const s of SLOTS) {
      try {
        this.kv.removeItem(this.key(s));
      } catch {
        // ignore
      }
    }
  }
}

/** A KeyValue in memory, for tests or when the browser offers no storage. */
export function memoryStore(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}
