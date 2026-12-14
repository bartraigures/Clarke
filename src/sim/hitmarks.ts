// Hit records (docs/damage-visuals.md stage D0): the marks a ship carries, as
// data. Every blow that costs her something leaves a mark at a place on her
// hull, in her own axes (+X the bow), so stage D1 can draw it on any class's
// model: a dent where she struck a station, a slug's hole, a laser's slot and
// the radiator panels it cut away, a canister's pits, the face that ran too
// hot in air, and the fresh plates a yard leaves where it mended her.
//
// Places come from the class's hull spheres (sim/hulls.ts), never from a
// model: the struck sphere's centre pushed out along the blow's normal to the
// sphere's surface (a flat radiator wing, a sphere off her axis, is a plane:
// the mark lies in it). So every class has marks, the NPC classes and the
// hulk included.
//
// Kinds:
//   scorch  a scuff or a burn, no shape change (a touch under a few cm of crush)
//   dent    a blow's crush: depth = energy / CRUSH_FORCE (docs 4.4)
//   hole    a coilgun slug through the plate (2-3 slug diameters, molten lip)
//   cut     a laser's slot: `at` to `to`, glowing as it cuts, cooling after
//   pits    a drone canister's pellets over a part's face
//   heat    a face over its skin limit in air (`face`: tail, nose, belly, side)
//   gone    a cell of a part cut or shot away (`cell`: radiator panels in order)
//   patch   a mended spot (`was` what it mended): fresh plate, weathering back
//
// Each ship keeps at most MAX_MARKS: nearby small ones of a kind on a part
// merge (their energy and harm add up), then old patches go, then the least
// harmful. Glow cools by the exact radiative law (docs 4.2) and patches
// weather on a time constant, both functions of the time since the mark,
// so they look the same at any warp. Pure, DOM-free.
//
// For stage D1 (packMarkTexels): 4 RGBA float texels a mark, MAX_MARKS marks
// (64 x 4 = 256 texels, 4 kB):
//   texel 0  at.x, at.y, at.z, size (m)
//   texel 1  n.x, n.y, n.z, kind index + 16 * part index (MARK_KINDS, SUBSYSTEMS)
//   texel 2  to.x, to.y, to.z (a cut's far end; else at), depth (dent, m) or cell index (gone) or face index (heat)
//   texel 3  glow now (K, 0 when dark), weathering (patch, 0 fresh .. 1 weathered), harm (hull figure), hits merged
// Positions in ship axes, metres; a slot with kind index 15 is empty.
import { vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import type { HullSphere } from './hulls';
import { PLACED, SUBSYSTEMS, WEIGHTS, nearestParts, isSubId, type Conditions, type HitReport, type PartLayout, type SubId } from './damage';
import type { Face } from './aero';

export const MARK_KINDS = ['scorch', 'dent', 'hole', 'cut', 'pits', 'heat', 'gone', 'patch'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];
const FACE_LIST: readonly Face[] = ['tail', 'nose', 'belly', 'side'];

export interface Mark {
  kind: MarkKind;
  /** The part it is on (the HitReport's worst placed part; 'structure' for a face of the whole hull). */
  part: SubId;
  /** Where, ship axes, m; and the hull's outward normal there (unit). */
  at: Vec3;
  n: Vec3;
  /** Across, m. */
  size: number;
  /** Energy delivered, J (0 where not known: heat in air is J/m^2 summed instead). */
  energy: number;
  /** When it was made (or last grew: a cut being cut, a merged scuff), s. */
  t: number;
  /** The hull figure it stands for (its severity: the worst are kept). */
  harm: number;
  /** Hot at t: its temperature then, K, and its cooling constant (k in T = (T0^-3 + 3 k dt)^(-1/3)), 1/(K^3 s). */
  glow?: number;
  cool?: number;
  /** A cut's far end (ship axes). */
  to?: Vec3;
  /** A dent's depth, m. */
  depth?: number;
  /** The cell of its part that is gone (radiator panels in order along the wing). */
  cell?: number;
  /** The face that ran hot (heat). */
  face?: Face;
  /** A patch: what it mended. */
  was?: MarkKind;
  /** Marks merged into it (1 if none). */
  hits?: number;
}

/** Most marks a ship keeps. */
export const MAX_MARKS = 64;
/** A stiffened hull frame crushing over the struck area, N (docs 4.4: about 1 MPa over 20 m^2, check). */
export const CRUSH_FORCE = 20e6;
/** Below this crush depth a blow leaves a scuff, not a dent, m. */
export const DENT_MIN = 0.02;
/** A slug's entry hole, m (2.5 diameters of a 13.5 cm, 10 kg steel slug). */
export const HOLE_SIZE = 0.35;
/** Temperatures at the moment of the mark, K: aluminium boiling (a laser cut), molten spray (a slug), a canister's pellets. */
export const GLOW = { cut: 2743, hole: 2000, pits: 1400 } as const;
/** A patch weathers back to the hull's look on this time constant, s (months: docs Q9). */
export const PATCH_WEATHER = 120 * 86400;
/** A cut run: the beam is still on the same slot if it was cutting there within this, s. */
export const CUT_RUN = 5;
/** Plate thickness by part, mm (the same as combat.ts ARMOUR: the cooling of what is cut there). */
export const SKIN_MM: Readonly<Record<SubId, number>> = {
  radiators: 1.5, sensors: 1, rcsFore: 4, rcsAft: 4, drive: 100, tanks: 8, hold: 10, crew: 20, port: 6, structure: 40,
};
/** Hull plate where a part's own armour is not what is struck (heat on a face), mm. */
export const HULL_MM = 5;

const SIGMA = 5.670374419e-8;
/** Painted plate, both faces radiating. */
const EPS = 0.85;

/** Cooling constant of a plate `mm` thick of aluminium radiating from both faces: k = 2 eps sigma / (rho c d). */
export const coolRate = (mm: number, eps = EPS): number => (2 * eps * SIGMA) / (2700 * 900 * Math.max(1e-4, mm / 1000));

/** Its temperature at `now`, K (exact radiative cooling from glow at t; 0 if it never glowed). */
export function glowAt(m: Mark, now: number): number {
  if (!(m.glow && m.glow > 0)) return 0;
  const dt = Math.max(0, now - m.t);
  return (m.glow ** -3 + 3 * (m.cool ?? coolRate(HULL_MM)) * dt) ** (-1 / 3);
}
/** Glow shows from here, K (reentrymath.ts GLOW_ON). */
export const GLOW_ON = 650;

/** How far a patch has weathered at `now`: 0 fresh, toward 1. */
export const weathered = (m: Mark, now: number): number => (m.kind !== 'patch' ? 0 : 1 - Math.exp(-Math.max(0, now - m.t) / PATCH_WEATHER));

// ------------------------------------------------------------------ seeded rolls

/** A seeded roll in [0, 1) from integers (no Math.random: the same blow leaves the same mark). */
export function markRoll(a: number, b: number, c = 0, d = 0): number {
  let h = 0x811c9dc5;
  for (const x of [a, b, c, d]) {
    h = Math.imul(h ^ (x >>> 0), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    h = Math.imul(h ^ (Math.floor(x / 4294967296) >>> 0), 0x27d4eb2f) >>> 0;
  }
  return h / 4294967296;
}

// ------------------------------------------------------------------ where on the hull

const norm = (v: Vec3): Vec3 => {
  const m = Math.hypot(v.x, v.y, v.z);
  return m > 0 ? vec3(v.x / m, v.y / m, v.z / m) : vec3(0, 0, 1);
};
const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** A sphere off her axis (a radiator wing, a tank on a diagonal): its marks lie in or on it, not out along her axis. */
const offAxis = (s: HullSphere) => Math.hypot(s.at.y, s.at.z) > Math.max(2 * s.r, 5);
/** A flat wing sphere (in her XY plane, off her axis sideways): a plane, its marks in that plane. */
const isWing = (s: HullSphere) => offAxis(s) && Math.abs(s.at.z) < 0.5 * s.r;

/** A direction in ship axes from one in system axes, at attitude q (ship to system). */
export function toShipAxes(v: Vec3, q: Quat | null | undefined): Vec3 {
  if (!q) return vec3(v.x, v.y, v.z);
  return qrotate([-q[0], -q[1], -q[2], q[3]], v, vec3());
}

/** The hull sphere with this centre (a blow names the sphere that struck by its centre), or the nearest. */
export function sphereAt(hull: readonly HullSphere[], c: Vec3): HullSphere {
  let best: HullSphere | null = null, bd = Infinity;
  for (const s of hull) {
    const d = dist(s.at, c);
    if (d < bd) { bd = d; best = s; }
  }
  return best ?? { at: vec3(c.x, c.y, c.z), r: 2 };
}

/** The point on a sphere facing n (outward, ship axes): on a wing, in its plane (n then ±Z); on her body, out at its radius. */
export function onSphere(s: HullSphere, n: Vec3, hull: readonly HullSphere[], jitter = 0): { at: Vec3; n: Vec3 } {
  if (isWing(s)) {
    const nz = n.z >= 0 ? 1 : -1;
    return { at: vec3(s.at.x + jitter * 0.8 * s.r, s.at.y, s.at.z), n: vec3(0, 0, nz) };
  }
  // A sphere between others along her hull is a slice of a long body: its surface faces out from her axis.
  let lo = Infinity, hi = -Infinity;
  for (const h of hull) if (!offAxis(h)) { lo = Math.min(lo, h.at.x); hi = Math.max(hi, h.at.x); }
  const end = s.at.x <= lo + 1e-9 ? -1 : s.at.x >= hi - 1e-9 ? 1 : 0;
  let m = vec3(n.x, n.y, n.z);
  if (!offAxis(s) && (end === 0 || Math.sign(n.x) !== end)) m.x *= 0.3;
  m = norm(m);
  return { at: vec3(s.at.x + m.x * s.r, s.at.y + m.y * s.r, s.at.z + m.z * s.r), n: m };
}

/** A seeded outward direction off her axis (no shooter's direction known). */
function seededNormal(u: number, v: number): Vec3 {
  const a = 2 * Math.PI * u;
  return norm(vec3((v - 0.5) * 0.4, Math.cos(a), Math.sin(a)));
}

/**
 * A point on her hull at a part: the hull sphere nearest the part's place in
 * her layout (offset `along` m along her axis; radiators prefer a wing if she
 * has wings), on the side facing `face` (unit, ship axes: toward what struck)
 * spread a little by the rolls, or a seeded side if no face is known. The
 * structure is everywhere: a seeded sphere.
 */
export function hullPoint(hull: readonly HullSphere[], layout: PartLayout, part: SubId, face: Vec3 | null, u: readonly [number, number, number], along = 0): { at: Vec3; n: Vec3; r: number } {
  let s: HullSphere;
  if (part === 'structure' || !hull.length) {
    const body = hull.filter((h) => !offAxis(h));
    const pool = body.length ? body : hull;
    s = pool.length ? pool[Math.min(pool.length - 1, Math.floor(u[0] * pool.length))] : { at: vec3(), r: 5 };
  } else {
    const p = layout[part as Exclude<SubId, 'structure'>];
    const want = vec3(p.x + along, p.y, p.z);
    const wings = part === 'radiators' ? hull.filter(offAxis) : [];
    const pool = wings.length ? wings : hull;
    // On wings, the side facing the blow (or the seeded side) first.
    const side = face ? Math.sign(face.y) || 1 : u[1] < 0.5 ? 1 : -1;
    let best = pool[0], bd = Infinity;
    for (const h of pool) {
      const d = wings.length ? Math.abs(h.at.x - want.x) + (Math.sign(h.at.y) === side ? 0 : 1e3) + 0.01 * Math.abs(h.at.y) : dist(h.at, want);
      if (d < bd) { bd = d; best = h; }
    }
    s = best;
  }
  const spread = vec3((u[1] - 0.5) * 0.7, (u[2] - 0.5) * 0.7, (u[0] - 0.5) * 0.7);
  const n = face ? norm(vec3(face.x + spread.x, face.y + spread.y, face.z + spread.z)) : seededNormal(u[1], u[2]);
  const p = onSphere(s, n, hull, u[0] - 0.5);
  return { ...p, r: s.r };
}

/** The part a mark goes on: the placed part that lost the most hull figure in the report, else the nearest to the point. */
export function markPart(rep: HitReport | null, layout: PartLayout, at: Vec3): SubId {
  let best: SubId | null = null, bh = 0;
  if (rep) {
    for (const p of PLACED) {
      const h = (rep.lost[p] ?? 0) * WEIGHTS[p];
      if (h > bh + 1e-15) { bh = h; best = p; }
    }
  }
  return best ?? nearestParts(layout, at)[0];
}

// ------------------------------------------------------------------ the list

const MERGES: ReadonlySet<MarkKind> = new Set(['scorch', 'dent', 'pits', 'heat', 'patch', 'hole']);

function mergeInto(a: Mark, b: Mark): void {
  const ea = a.energy, eb = b.energy;
  const w = ea + eb > 0 ? eb / (ea + eb) : 0.5;
  if (a.kind !== 'heat') {
    a.at = vec3(a.at.x + (b.at.x - a.at.x) * w, a.at.y + (b.at.y - a.at.y) * w, a.at.z + (b.at.z - a.at.z) * w);
    a.n = norm(vec3(a.n.x * (1 - w) + b.n.x * w, a.n.y * (1 - w) + b.n.y * w, a.n.z * (1 - w) + b.n.z * w));
    a.size = Math.max(a.size, b.size, Math.hypot(a.size, b.size));
  } else a.size = Math.max(a.size, b.size);
  a.energy = ea + eb;
  a.harm += b.harm;
  if (a.depth !== undefined || b.depth !== undefined) a.depth = (a.depth ?? 0) + (b.depth ?? 0);
  // The hotter of the two now (at the later time).
  const t = Math.max(a.t, b.t);
  const ga = glowAt(a, t), gb = glowAt(b, t);
  if (ga > 0 || gb > 0) {
    if (gb >= ga) { a.glow = gb; a.cool = b.cool; } else a.glow = ga;
  }
  a.t = t;
  a.hits = (a.hits ?? 1) + (b.hits ?? 1);
}

/** Two marks that may become one: same kind and part (and face, for heat). */
const mergeable = (a: Mark, b: Mark) => a.kind === b.kind && a.part === b.part && MERGES.has(a.kind) && (a.kind !== 'heat' || (a.face === b.face && a.n.x * b.n.x + a.n.y * b.n.y + a.n.z * b.n.z > 0.5)) && (a.kind !== 'patch' || a.was === b.was);

/**
 * Add a mark: merged into one nearby of its kind on the same part (closer than
 * half their sizes together; heat by face), then the list held to `max`.
 * Returns the mark as kept (the merged one, or m itself).
 */
export function addMark(list: Mark[], m: Mark, max = MAX_MARKS): Mark {
  for (const x of list) {
    if (mergeable(x, m) && (x.kind === 'heat' || dist(x.at, m.at) < 0.5 * (x.size + m.size))) {
      mergeInto(x, m);
      capMarks(list, max);
      return x;
    }
  }
  list.push(m);
  capMarks(list, max);
  return m;
}

/** Hold the list to `max`: old patches go first, then close marks of a kind merge, then the least harmful go. */
export function capMarks(list: Mark[], max = MAX_MARKS): void {
  while (list.length > max) {
    // 1. The oldest patch: history gives way to fresh damage.
    let pi = -1;
    for (let i = 0; i < list.length; i++) if (list[i].kind === 'patch' && (pi < 0 || list[i].t < list[pi].t)) pi = i;
    if (pi >= 0) { list.splice(pi, 1); continue; }
    // 2. The closest pair that may merge, if close (within twice their sizes).
    let bi = -1, bj = -1, bd = Infinity;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (!mergeable(list[i], list[j])) continue;
        const d = dist(list[i].at, list[j].at) / (list[i].size + list[j].size);
        if (d < bd) { bd = d; bi = i; bj = j; }
      }
    }
    if (bi >= 0 && bd < 2) {
      mergeInto(list[bi], list[bj]);
      list.splice(bj, 1);
      continue;
    }
    // 3. The least harmful (cells gone last: each is a panel missing).
    let wi = 0;
    const rank = (m: Mark) => m.harm + (m.kind === 'gone' ? 1 : 0);
    for (let i = 1; i < list.length; i++) if (rank(list[i]) < rank(list[wi]) || (rank(list[i]) === rank(list[wi]) && list[i].t < list[wi].t)) wi = i;
    list.splice(wi, 1);
  }
}

// ------------------------------------------------------------------ makers

/** Crush depth of a blow, m (docs 4.4: d = E / F). */
export const dentDepth = (energy: number): number => Math.max(0, energy) / CRUSH_FORCE;

/** Across a dent `depth` deep on a hull sphere of radius r: the chord of that cap, m (at least 0.3). */
export function dentSize(depth: number, r: number): number {
  const across = depth >= r ? 2 * r : 2 * Math.sqrt(Math.max(0, 2 * r * depth - depth * depth));
  return Math.max(0.3, across);
}

/**
 * A blow (a station, another ship, a ring piece, a hard landing): on the hull
 * sphere centred at `centre` (ship axes), on its side facing `n` (her outward
 * normal at the touch, ship axes), `energy` J, costing `harm` of hull. A
 * dent, or a scuff under DENT_MIN of crush.
 */
export function blowMark(hull: readonly HullSphere[], layout: PartLayout, o: { centre: Vec3; n: Vec3; energy: number; harm: number; t: number; rep?: HitReport | null; part?: SubId }): Mark {
  const s = sphereAt(hull, o.centre);
  const p = onSphere(s, norm(o.n), hull);
  const depth = dentDepth(o.energy);
  const part = o.part ?? markPart(o.rep ?? null, layout, s.at);
  const base = { part, at: p.at, n: p.n, energy: o.energy, t: o.t, harm: Math.max(0, o.harm), hits: 1 };
  if (depth < DENT_MIN) return { kind: 'scorch', ...base, size: Math.max(0.5, Math.min(2, 0.2 * s.r)) };
  return { kind: 'dent', ...base, size: dentSize(depth, s.r), depth };
}

/** What a holder of marks needs: the list, the hull to place them on, the layout, her attitude (to turn a blow's direction into her axes). */
export interface MarkHolder {
  list: Mark[];
  hull: readonly HullSphere[];
  layout: PartLayout;
  q?: Quat | null;
}

/** A blow in system axes on a holder: `nSys` her outward normal at the touch (from her toward what struck her). */
export function markBlow(h: MarkHolder, centre: Vec3, nSys: Vec3, energy: number, harm: number, t: number, rep?: HitReport | null): Mark {
  return addMark(h.list, blowMark(h.hull, h.layout, { centre, n: toShipAxes(nSys, h.q), energy, harm, t, rep }));
}

/** What a weapon hit gives a mark maker (sim/combat.ts Fight). */
export interface WeaponHit {
  by: 'laser' | 'coilgun' | 'drone' | 'pd' | 'splash';
  part: SubId;
  /** The part's condition before and after. */
  before: number;
  after: number;
  /** Hull figure it cost (the report's), and the energy delivered, J. */
  harm: number;
  energy: number;
  t: number;
  /** Toward the shooter, ship axes (unit), or null (unknown: a seeded side). */
  face: Vec3 | null;
  /** Seeds: the fight's and the shot's (tick, slug, drone). */
  seed: number;
  key: number;
  /** The part's cells and its size along her hull, m (combat.ts ARMOUR: cells, size times her length). */
  cells: number;
  span: number;
}

/** The cells of a part gone between two conditions (by a hit taking it from `before` to `after`): their indexes. */
export function cellsLost(before: number, after: number, cells: number): number[] {
  if (!(cells > 0) || !(after < before)) return [];
  const a = Math.floor((1 - before) * cells + 1e-9), b = Math.floor((1 - after) * cells + 1e-9);
  const out: number[] = [];
  for (let i = a; i < Math.min(b, cells); i++) out.push(i);
  return out;
}

/** Where cell i of a part lies along her axis, m from the part's place (the cells in order along it). */
const cellAlong = (i: number, cells: number, span: number) => ((i + 0.5) / cells - 0.5) * span;

/**
 * A weapon's hit on a part: a laser's slot (cut) that grows as the beam keeps
 * on it, a slug's hole, a canister's pits (a splash: smaller pits on a
 * neighbour); and a `gone` mark for each of the part's cells it destroyed.
 * Returns the marks made or grown.
 */
export function weaponMarks(h: MarkHolder, w: WeaponHit): Mark[] {
  const out: Mark[] = [];
  const pi = SUBSYSTEMS.indexOf(w.part);
  const u = (k: number): [number, number, number] => [markRoll(w.seed, w.key, pi, k), markRoll(w.seed, w.key, pi, k + 1), markRoll(w.seed, w.key, pi, k + 2)];
  const mm = SKIN_MM[w.part];
  if (w.by === 'laser' || w.by === 'pd') {
    // The run on this part: the slot grows by the cells' share cut, along the part.
    const run = [...h.list].reverse().find((m) => m.kind === 'cut' && m.part === w.part && w.t - m.t <= CUT_RUN + 1e-9);
    const cellSize = w.span / Math.max(1, w.cells);
    const grow = Math.max(0, w.before - w.after) * w.cells * cellSize;
    if (run && run.to) {
      const dx = run.to.x - run.at.x, dy = run.to.y - run.at.y, dz = run.to.z - run.at.z;
      const L = Math.hypot(dx, dy, dz) || 1;
      const len = Math.min(Math.max(w.span, 0.1), L + grow);
      run.to = vec3(run.at.x + (dx / L) * len, run.at.y + (dy / L) * len, run.at.z + (dz / L) * len);
      run.energy += w.energy;
      run.harm += w.harm;
      run.glow = GLOW.cut;
      run.t = w.t;
      run.hits = (run.hits ?? 1) + 1;
      out.push(run);
    } else {
      const p = hullPoint(h.hull, h.layout, w.part, w.face, u(0), (u(3)[0] - 0.5) * w.span * 0.5);
      // Along the hull, across the beam: a tangent to the surface, seeded.
      const a = 2 * Math.PI * u(6)[0];
      const t1 = norm(Math.abs(p.n.x) < 0.9 ? cross(p.n, vec3(1, 0, 0)) : cross(p.n, vec3(0, 1, 0)));
      const t2 = cross(p.n, t1);
      const dir = norm(vec3(t1.x * Math.cos(a) + t2.x * Math.sin(a), t1.y * Math.cos(a) + t2.y * Math.sin(a), t1.z * Math.cos(a) + t2.z * Math.sin(a)));
      const len = Math.max(0.05, Math.min(Math.max(w.span, 0.1), grow));
      out.push(addMark(h.list, {
        kind: 'cut', part: w.part, at: p.at, n: p.n, to: vec3(p.at.x + dir.x * len, p.at.y + dir.y * len, p.at.z + dir.z * len),
        size: 0.1, energy: w.energy, t: w.t, harm: w.harm, glow: GLOW.cut, cool: coolRate(Math.min(mm, 20)), hits: 1,
      }));
    }
  } else if (w.by === 'coilgun') {
    const p = hullPoint(h.hull, h.layout, w.part, w.face, u(0), (u(3)[0] - 0.5) * w.span);
    out.push(addMark(h.list, { kind: 'hole', part: w.part, at: p.at, n: p.n, size: HOLE_SIZE, energy: w.energy, t: w.t, harm: w.harm, glow: GLOW.hole, cool: coolRate(Math.min(mm, 20)), hits: 1 }));
  } else {
    // A canister: pellets over the part's face (a splash: a neighbour's, smaller).
    const p = hullPoint(h.hull, h.layout, w.part, w.face, u(0), (u(3)[0] - 0.5) * w.span * 0.5);
    const size = w.by === 'splash' ? Math.max(1.5, 0.6 * p.r) : Math.max(3, 1.2 * p.r);
    out.push(addMark(h.list, { kind: 'pits', part: w.part, at: p.at, n: p.n, size, energy: w.energy, t: w.t, harm: w.harm, glow: GLOW.pits, cool: coolRate(Math.min(mm, 20)), hits: 1 }));
  }
  // The cells it destroyed (never the structure's: the frame is not lost panel by panel).
  if (w.part !== 'structure') {
    for (const i of cellsLost(w.before, w.after, w.cells)) {
      const p = hullPoint(h.hull, h.layout, w.part, w.face, [markRoll(w.seed, pi, i, 7), 0.5, 0.5], cellAlong(i, w.cells, w.span));
      out.push(addMark(h.list, { kind: 'gone', part: w.part, at: p.at, n: p.n, size: w.span / Math.max(1, w.cells), energy: 0, t: w.t, harm: WEIGHTS[w.part] / w.cells, cell: i, hits: 1 }));
    }
  }
  return out;
}

const cross = (a: Vec3, b: Vec3): Vec3 => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/**
 * A face over its limit in air (sim/airflight.ts skinStepAll perFace): one
 * mark a face, growing (`harm`, the heat load) and as hot as the skin got.
 * Tail at her stern, nose at her bow, belly under her (-Z), sides both ways.
 */
export function heatMarks(h: MarkHolder, face: Face, harm: number, T: number, t: number): Mark[] {
  if (!(harm > 0) || !h.hull.length) return [];
  const body = h.hull.filter((s) => !offAxis(s));
  const pool = body.length ? body : h.hull;
  let lo = pool[0], hi = pool[0], big = pool[0];
  for (const s of pool) {
    if (s.at.x - s.r < lo.at.x - lo.r) lo = s;
    if (s.at.x + s.r > hi.at.x + hi.r) hi = s;
    if (s.r > big.r) big = s;
  }
  const len = hi.at.x + hi.r - (lo.at.x - lo.r), mid = 0.5 * (hi.at.x + hi.r + lo.at.x - lo.r);
  const make = (at: Vec3, n: Vec3, size: number, part: SubId, share: number): Mark =>
    addMark(h.list, { kind: 'heat', part, at, n, size, energy: 0, t, harm: harm * share, glow: T, cool: coolRate(HULL_MM), face, hits: 1 });
  switch (face) {
    case 'tail': { const at = vec3(lo.at.x - lo.r, lo.at.y, lo.at.z); return [make(at, vec3(-1, 0, 0), 2 * lo.r, nearestParts(h.layout, at)[0], 1)]; }
    case 'nose': { const at = vec3(hi.at.x + hi.r, hi.at.y, hi.at.z); return [make(at, vec3(1, 0, 0), 2 * hi.r, nearestParts(h.layout, at)[0], 1)]; }
    case 'belly': return [make(vec3(mid, 0, -big.r), vec3(0, 0, -1), 0.8 * len, 'structure', 1)];
    case 'side': return [make(vec3(mid, big.r, 0), vec3(0, 1, 0), 0.8 * len, 'structure', 0.5), make(vec3(mid, -big.r, 0), vec3(0, -1, 0), 0.8 * len, 'structure', 0.5)];
  }
}

/**
 * A hard landing (or a crash) on her `end` (the stern: her drive skirt and
 * legs, tail-first; the bow, set down nose-first): a dent at that end's rim,
 * from the energy of her speed into the ground.
 */
export function landingMark(h: MarkHolder, end: 'stern' | 'bow', energy: number, harm: number, t: number, seed: number): Mark | null {
  if (!(harm > 0) || !h.hull.length) return null;
  const body = h.hull.filter((s) => !offAxis(s));
  const pool = body.length ? body : h.hull;
  let s = pool[0];
  for (const x of pool) if (end === 'stern' ? x.at.x - x.r < s.at.x - s.r : x.at.x + x.r > s.at.x + x.r) s = x;
  const a = 2 * Math.PI * markRoll(seed, 3, Math.floor(t));
  const sx = end === 'stern' ? -1 : 1;
  const n = norm(vec3(sx, 0.8 * Math.cos(a), 0.8 * Math.sin(a)));
  const at = vec3(s.at.x + sx * 0.7 * s.r, s.at.y + 0.7 * s.r * Math.cos(a), s.at.z + 0.7 * s.r * Math.sin(a));
  const depth = dentDepth(energy);
  const part = nearestParts(h.layout, at)[0];
  const base = { part, at, n, energy, t, harm, hits: 1 };
  return addMark(h.list, depth < DENT_MIN
    ? { kind: 'scorch', ...base, size: Math.max(1, 0.5 * s.r) }
    : { kind: 'dent', ...base, size: dentSize(depth, s.r), depth });
}

/** A ring sweep (sim/ringhit.ts): each piece hit a dent at the sphere it struck; the fine ice a pitting of her windward face. */
export function ringMarks(h: MarkHolder, sweep: { energy: number; damage: number; face?: Vec3; hits: readonly { energy: number; sphere?: number; n?: Vec3 }[] }, t: number): Mark[] {
  if (!(sweep.energy > 0) || !h.hull.length) return [];
  const out: Mark[] = [];
  const perJ = sweep.damage / sweep.energy;
  let pieces = 0;
  for (const x of sweep.hits) {
    pieces += x.energy;
    const s = h.hull[x.sphere ?? 0] ?? h.hull[0];
    out.push(markBlow(h, s.at, x.n ?? sweep.face ?? vec3(1, 0, 0), x.energy, x.energy * perJ, t));
  }
  const fine = sweep.energy - pieces;
  if (fine > 0 && sweep.face) {
    const n = toShipAxes(sweep.face, h.q);
    // The sphere most toward the flow: the one whose surface reaches furthest along it.
    let best = h.hull[0], bd = -Infinity;
    for (const s of h.hull) { const d = s.at.x * n.x + s.at.y * n.y + s.at.z * n.z + s.r; if (d > bd) { bd = d; best = s; } }
    const p = onSphere(best, n, h.hull);
    out.push(addMark(h.list, { kind: 'pits', part: nearestParts(h.layout, best.at)[0], at: p.at, n: p.n, size: Math.max(2, 1.5 * best.r), energy: fine, t, harm: fine * perJ, hits: 1 }));
  }
  return out;
}

/** A mark made by hand (space.damage.mark): `kind` on `part`, seeded side. */
export function testMark(h: MarkHolder, kind: MarkKind, part: SubId, t: number, harm = 0.01): Mark {
  const seed = h.list.length + 1;
  const u: [number, number, number] = [markRoll(seed, 1), markRoll(seed, 2), markRoll(seed, 3)];
  const p = hullPoint(h.hull, h.layout, part, null, u);
  const m: Mark = { kind, part, at: p.at, n: p.n, size: 1, energy: harm * 1e8, t, harm, hits: 1 };
  if (kind === 'dent') { m.depth = 0.3; m.size = dentSize(0.3, p.r); }
  if (kind === 'hole') m.size = HOLE_SIZE;
  if (kind === 'cut') { m.to = vec3(p.at.x + 2, p.at.y, p.at.z); m.size = 0.1; m.glow = GLOW.cut; m.cool = coolRate(SKIN_MM[part]); }
  if (kind === 'pits') m.size = 4;
  if (kind === 'heat') { m.face = 'side'; m.size = 10; m.glow = 1200; m.cool = coolRate(HULL_MM); }
  if (kind === 'gone') m.cell = h.list.filter((x) => x.kind === 'gone' && x.part === part).length;
  if (kind === 'patch') m.was = 'dent';
  return addMark(h.list, m);
}

// ------------------------------------------------------------------ repairs

/** A mark mended: a patch where it was, the same size (a cut's patch spans its slot). */
function patchOf(m: Mark, t: number): Mark {
  const at = m.to ? vec3((m.at.x + m.to.x) / 2, (m.at.y + m.to.y) / 2, (m.at.z + m.to.z) / 2) : vec3(m.at.x, m.at.y, m.at.z);
  const size = m.to ? Math.max(m.size, dist(m.at, m.to)) + 0.3 : m.size + 0.2;
  return { kind: 'patch', part: m.part, at, n: vec3(m.n.x, m.n.y, m.n.z), size, energy: 0, t, harm: 0, was: m.kind, hits: 1 };
}

/**
 * A yard's work, from her parts as they were to as they are: a part made
 * whole has all its marks mended (each a patch); a part partly repaired has
 * its oldest marks mended in proportion (the share of its damage made good).
 * Heat on her belly and sides is on the structure. Returns the patches made.
 */
export function repairMarks(list: Mark[], before: Conditions, after: Conditions, t: number): Mark[] {
  const fixed = new Set<Mark>();
  for (const p of SUBSYSTEMS) {
    const b = before[p], a = after[p];
    if (!(a > b + 1e-12)) continue;
    const mine = list.filter((m) => m.part === p && m.kind !== 'patch').sort((x, y) => x.t - y.t);
    const share = a >= 1 - 1e-9 ? 1 : (a - b) / Math.max(1e-12, 1 - b);
    const n = share >= 1 ? mine.length : Math.round(share * mine.length);
    for (let i = 0; i < n; i++) fixed.add(mine[i]);
  }
  if (!fixed.size) return [];
  const patches = [...fixed].map((m) => patchOf(m, t));
  for (let i = list.length - 1; i >= 0; i--) if (fixed.has(list[i])) list.splice(i, 1);
  return patches.map((m) => addMark(list, m));
}

// ------------------------------------------------------------------ saving

const r2 = (x: number) => Math.round(x * 100) / 100 + 0; // (+0: no -0 in a save)
const r3 = (x: number) => Math.round(x * 1000) / 1000 + 0;
const sig = (x: number) => (x === 0 ? 0 : Number(x.toPrecision(4)));

/** Saved form: [kind, part, ax, ay, az, nx, ny, nz, size, energy, t, harm, extras?] (extras only where set). */
export type PackedMark = (number | Record<string, unknown>)[];

export function packMarks(list: readonly Mark[]): PackedMark[] {
  return list.map((m) => {
    const row: PackedMark = [MARK_KINDS.indexOf(m.kind), SUBSYSTEMS.indexOf(m.part), r2(m.at.x), r2(m.at.y), r2(m.at.z), r3(m.n.x), r3(m.n.y), r3(m.n.z), r2(m.size), sig(m.energy), m.t, sig(m.harm)];
    const x: Record<string, unknown> = {};
    if (m.glow !== undefined) { x.g = Math.round(m.glow); x.k = sig(m.cool ?? 0); }
    if (m.to) x.to = [r2(m.to.x), r2(m.to.y), r2(m.to.z)];
    if (m.depth !== undefined) x.d = r3(m.depth);
    if (m.cell !== undefined) x.c = m.cell;
    if (m.face) x.f = m.face;
    if (m.was) x.w = m.was;
    if ((m.hits ?? 1) !== 1) x.h = m.hits;
    if (Object.keys(x).length) row.push(x);
    return row;
  });
}

/** Saved marks back (anything malformed dropped; none if absent: an older save loads clean). */
export function unpackMarks(raw: unknown, max = MAX_MARKS): Mark[] {
  if (!Array.isArray(raw)) return [];
  const out: Mark[] = [];
  const num = (a: unknown): a is number => typeof a === 'number' && Number.isFinite(a);
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 12 || !row.slice(0, 12).every(num)) continue;
    const [k, p, ax, ay, az, nx, ny, nz, size, energy, t, harm] = row as number[];
    const kind = MARK_KINDS[k], part = SUBSYSTEMS[p];
    if (!kind || !isSubId(part)) continue;
    const m: Mark = { kind, part, at: vec3(ax, ay, az), n: norm(vec3(nx, ny, nz)), size: Math.max(0, size), energy: Math.max(0, energy), t, harm: Math.max(0, harm), hits: 1 };
    const x = row[12];
    if (x && typeof x === 'object' && !Array.isArray(x)) {
      const e = x as Record<string, unknown>;
      if (num(e.g)) { m.glow = e.g; m.cool = num(e.k) && e.k > 0 ? e.k : coolRate(HULL_MM); }
      if (Array.isArray(e.to) && e.to.length === 3 && e.to.every(num)) m.to = vec3(e.to[0], e.to[1], e.to[2]);
      if (num(e.d)) m.depth = e.d;
      if (num(e.c)) m.cell = Math.max(0, Math.floor(e.c));
      if (typeof e.f === 'string' && (FACE_LIST as readonly string[]).includes(e.f)) m.face = e.f as Face;
      if (typeof e.w === 'string' && (MARK_KINDS as readonly string[]).includes(e.w)) m.was = e.w as MarkKind;
      if (num(e.h)) m.hits = Math.max(1, Math.floor(e.h));
    }
    out.push(m);
  }
  capMarks(out, max);
  return out;
}

// ------------------------------------------------------------------ for stage D1

/** Texels a mark, and the kind index of an empty slot. */
export const MARK_TEXELS = 4;
export const EMPTY_KIND = 15;

/**
 * The marks as stage D1's per-ship float texture (layout at the top of this
 * file): MAX_MARKS x 4 RGBA texels, glow and weathering worked out for `now`.
 * Returns how many marks were written.
 */
export function packMarkTexels(list: readonly Mark[], now: number, out: Float32Array = new Float32Array(MAX_MARKS * MARK_TEXELS * 4)): number {
  const slots = Math.floor(out.length / (MARK_TEXELS * 4));
  out.fill(0);
  const n = Math.min(slots, list.length);
  for (let i = 0; i < slots; i++) {
    const o = i * MARK_TEXELS * 4;
    if (i >= n) { out[o + 7] = EMPTY_KIND; continue; }
    const m = list[i];
    out[o] = m.at.x; out[o + 1] = m.at.y; out[o + 2] = m.at.z; out[o + 3] = m.size;
    out[o + 4] = m.n.x; out[o + 5] = m.n.y; out[o + 6] = m.n.z; out[o + 7] = MARK_KINDS.indexOf(m.kind) + 16 * SUBSYSTEMS.indexOf(m.part);
    const to = m.to ?? m.at;
    out[o + 8] = to.x; out[o + 9] = to.y; out[o + 10] = to.z;
    out[o + 11] = m.kind === 'gone' ? m.cell ?? 0 : m.kind === 'heat' ? FACE_LIST.indexOf(m.face ?? 'tail') : m.depth ?? 0;
    const g = glowAt(m, now);
    out[o + 12] = g >= GLOW_ON ? g : 0; out[o + 13] = weathered(m, now); out[o + 14] = m.harm; out[o + 15] = m.hits ?? 1;
  }
  return n;
}
