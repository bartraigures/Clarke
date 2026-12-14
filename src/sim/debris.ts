// Pieces off, sparks and venting (docs/damage-visuals.md D2 and D3): the
// physics, pure and DOM-free (render/damagefx.ts draws it).
//
// Every loose thing is a closed-form function of game time from the moment
// it was made, so nothing piles up or is skipped under time warp:
//   - a piece (a radiator panel cut away, a shard of plate or frame, a spark,
//     a paint flake) flies straight relative to an anchor (the ship's own
//     coasting path at the moment of the blow, an exact Kepler orbit worked
//     out by the caller), p(t) = at + v (t - t0) (+ 1/2 g dt^2 on the ground),
//     turning at a steady rate, and cooling by exact radiation, T(t) =
//     (T0^-3 + 3 k dt)^(-1/3) (docs 4.2);
//   - venting follows the tanks' real leak (sim/damage.ts leakRate) and the
//     crew deck's pressure falling through its breaches by choked flow
//     (docs 4.3), both closed forms of time, and its push on the ship is a
//     closed-form impulse between any two times (applied each game hour:
//     docs Q6).
// Seeded: the same blow throws the same pieces (hitmarks.ts markRoll).
import { vec3, type Vec3 } from './kepler';
import { GLOW_ON, coolRate, markRoll, onSphere, sphereAt, type Mark } from './hitmarks';
import { leakRate, type Conditions, type PartLayout } from './damage';
import type { HullSphere } from './hulls';

// ------------------------------------------------------------------ pieces

export type PieceKind = 'panel' | 'shard' | 'spark' | 'flake';
/** The generic shard shapes (render/damagefx.ts builds one of each). */
export const SHARD_SHAPES = ['plate', 'beam', 'tube', 'corner', 'tank', 'cable'] as const;
export type ShardShape = (typeof SHARD_SHAPES)[number];

export interface Piece {
  kind: PieceKind;
  /** Index in SHARD_SHAPES (shards); 0 otherwise. */
  shape: number;
  /** Made at, s (game time). */
  t0: number;
  /** Where at t0, from the anchor (system axes, m), and its velocity relative to the anchor, m/s. */
  at: Vec3;
  v: Vec3;
  /** A steady acceleration relative to the anchor (sparks on the ground: gravity), m/s^2; none in space. */
  acc?: Vec3;
  /** Spin axis (unit, system axes), rate (rad/s), and the attitude at t0 (a quaternion x, y, z, w, system axes). */
  axis: Vec3;
  spin: number;
  q0: [number, number, number, number];
  /** Dimensions, m (x along, y across, z thickness; sparks and flakes: x their diameter). */
  size: Vec3;
  /** Temperature at t0, K, and its cooling constant (hitmarks.ts coolRate), 1/(K^3 s). */
  T0: number;
  k: number;
  /** Gone after this long, s. */
  life: number;
  /** Paint or bare (shards: 0 painted white, 1 bare metal, 2 dark machinery); flakes: their shade. */
  tone: number;
}

/** What a piece is at a moment. */
export interface PieceNow {
  pos: Vec3;
  /** Turned this far about its axis since t0, rad. */
  angle: number;
  T: number;
  /** 1, falling to 0 over the last tenth of its life (drawn smaller, or fainter). */
  fade: number;
}

/** Temperature after dt of radiating from T0 with constant k (exact; docs 4.2). */
export const cooled = (T0: number, k: number, dt: number): number => (T0 > 0 ? (T0 ** -3 + 3 * k * Math.max(0, dt)) ** (-1 / 3) : 0);
/** How long from T0 to T1 (T1 < T0), s. */
export const coolTime = (T0: number, k: number, T1: number): number => (T1 >= T0 || !(k > 0) ? 0 : (T1 ** -3 - T0 ** -3) / (3 * k));
/** Cooling constant of a droplet of radius r (m): k = 3 eps sigma / (rho c r) (a sphere: area 3/r of its volume). */
export const dropCool = (r: number, eps = 0.3, rho = 7800, c = 500): number => (3 * eps * 5.670374419e-8) / (rho * c * Math.max(1e-6, r));

/** Where a piece is at t (relative to its anchor at t), or false if it is not alive then. */
export function pieceAt(p: Piece, t: number, out: PieceNow): boolean {
  const dt = t - p.t0;
  if (!(dt >= 0) || dt > p.life) return false;
  const a = p.acc, h = 0.5 * dt * dt;
  out.pos.x = p.at.x + p.v.x * dt + (a ? a.x * h : 0);
  out.pos.y = p.at.y + p.v.y * dt + (a ? a.y * h : 0);
  out.pos.z = p.at.z + p.v.z * dt + (a ? a.z * h : 0);
  out.angle = p.spin * dt;
  out.T = cooled(p.T0, p.k, dt);
  out.fade = Math.max(0, Math.min(1, (p.life - dt) / (0.1 * p.life)));
  return true;
}

// ------------------------------------------------------------------ caps and tunables

/** How many of each are drawn at once (desktop; phones half): instanced, so a cap is a buffer size. */
export const FX_CAPS = {
  desktop: { shards: 512, panels: 64, sparks: 1024, flakes: 256, jets: 16, stationMarks: 32 },
  phone: { shards: 256, panels: 32, sparks: 512, flakes: 128, jets: 8, stationMarks: 16 },
} as const;
export type FxCaps = { [K in keyof (typeof FX_CAPS)['desktop']]: number };

/** Every tunable of the pieces and jets (space.damage.fxTune reads and sets them). */
export const DEBRIS = {
  /** A shard for each this much blow energy, J (docs 4.4: 6 MJ, a 2 m/s Packet, throws about 3). */
  shardEnergy: 2e6,
  /** Most shards one blow throws. */
  shardMax: 24,
  /** Shards fly at this share of the closing speed, plus a little (m/s). */
  shardSpeed: 0.6,
  shardKick: 0.3,
  /** Shards and panels go after this long, s (D4 takes them on to Kepler; here they are km off by then). */
  pieceLife: 900,
  /** A cut-away panel flies off at least this fast, m/s (the loop's pressure, the frame's spring), and at most. */
  panelMin: 0.4,
  panelMax: 40,
  /** Share of a slug's energy that goes into the pieces it knocks off (the rest: heat, vapour). */
  slugShare: 1e-3,
  /** Grinding sparks: how many for a 1 MJ blow (more by the log of energy), and their droplets' radius, m. */
  grindSparks: 6,
  grindDrop: 4e-5,
  /** A slug's spray of molten droplets: how many, their radius (m), and speeds (m/s). */
  slugSparks: 60,
  slugDrop: 3e-4,
  slugSpeed: [200, 2200] as [number, number],
  /** A laser cut throws a few droplets of melt where the beam is, each time the cut grows. */
  laserSparks: 4,
  /** Sparks are gone after at most this long, s (most cool sooner). */
  sparkLife: 6,
  /**
   * How long a spark of each kind is seen at most, s: a slug's spray is gone in a blink (out of sight at a
   * km/s, its drops broken up); grinding sparks a moment; a laser's beads of melt and loop coolant a little longer.
   */
  sparkSeen: { grind: 0.7, slug: 0.3, laser: 0.6, coolant: 1.5 } as Record<SparkKind, number>,
  /** Paint flakes a blow knocks loose: for a 1 MJ blow, and how long they hang about, s. */
  flakes: 8,
  flakeLife: 40,
};
export type DebrisTune = typeof DEBRIS;

// ------------------------------------------------------------------ seeded directions

const norm = (v: Vec3): Vec3 => { const l = Math.hypot(v.x, v.y, v.z) || 1; return vec3(v.x / l, v.y / l, v.z / l); };

/** Two unit vectors square to n and to each other. */
export function basis(n: Vec3): [Vec3, Vec3] {
  const a = Math.abs(n.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0);
  const u = norm(vec3(n.y * a.z - n.z * a.y, n.z * a.x - n.x * a.z, n.x * a.y - n.y * a.x));
  return [u, vec3(n.y * u.z - n.z * u.y, n.z * u.x - n.x * u.z, n.x * u.y - n.y * u.x)];
}

/** A seeded direction within `half` rad of n (uniform over the cap). */
export function inCone(n: Vec3, half: number, r1: number, r2: number): Vec3 {
  const [u, w] = basis(n);
  const c = 1 - r1 * (1 - Math.cos(half)), s = Math.sqrt(Math.max(0, 1 - c * c)), a = 2 * Math.PI * r2;
  return vec3(n.x * c + (u.x * Math.cos(a) + w.x * Math.sin(a)) * s, n.y * c + (u.y * Math.cos(a) + w.y * Math.sin(a)) * s, n.z * c + (u.z * Math.cos(a) + w.z * Math.sin(a)) * s);
}

/** A seeded unit quaternion (x, y, z, w). */
function seededQuat(r1: number, r2: number, r3: number): [number, number, number, number] {
  const a = Math.sqrt(1 - r1), b = Math.sqrt(r1);
  return [a * Math.sin(2 * Math.PI * r2), a * Math.cos(2 * Math.PI * r2), b * Math.sin(2 * Math.PI * r3), b * Math.cos(2 * Math.PI * r3)];
}

const lerp = (a: number, b: number, x: number) => a + (b - a) * x;

// ------------------------------------------------------------------ what a blow throws

/** A blow's place, as the spawners take it: system axes, from the anchor. */
export interface Blow {
  /** Where, from the anchor at t (m), and the hull's outward normal there (unit). */
  at: Vec3;
  n: Vec3;
  t: number;
  /** Energy of the blow, J. */
  energy: number;
  /** Seed (the same blow throws the same pieces). */
  seed: number;
  /** Closing speed of a collision, m/s (shards and sparks fly at about this). */
  closing?: number;
  /** Gravity at the place (on the ground), system axes, m/s^2. */
  g?: Vec3 | null;
}

/** How many shards a blow of `energy` J knocks off (docs 4.4: 1.5 MJ none or one; 24 MJ about ten; 54 MJ about twenty). */
export const shardCount = (energy: number, D: DebrisTune = DEBRIS): number => Math.max(0, Math.min(D.shardMax, Math.floor(energy / D.shardEnergy + 0.35)));

/** Shards of plate and frame knocked off by a blow (a collision, a slug). */
export function shards(b: Blow, opts: { slug?: boolean; count?: number } = {}, D: DebrisTune = DEBRIS): Piece[] {
  const n = opts.count ?? (opts.slug ? 3 + Math.floor(markRoll(b.seed, 7) * 4) : shardCount(b.energy, D));
  const out: Piece[] = [];
  for (let i = 0; i < n; i++) {
    const r = (j: number) => markRoll(b.seed, 101 + i, j);
    // Slug petals: small, hot, fast, out of the hole; a collision's: bigger, cold, slow, mostly off the struck face.
    const slug = !!opts.slug;
    const sz = slug ? lerp(0.05, 0.25, r(1)) : lerp(0.15, 0.6, r(1)) * Math.min(2, Math.max(0.6, (b.energy / 1e7) ** (1 / 6)));
    const dir = inCone(b.n, slug ? 0.9 : 1.2, r(2), r(3));
    const sp = slug ? lerp(15, 150, r(4)) : (b.closing ?? 1) * D.shardSpeed * lerp(0.4, 1.6, r(4)) + D.shardKick * r(5);
    const shape = slug ? (r(6) < 0.7 ? 0 : 3) : Math.min(SHARD_SHAPES.length - 1, Math.floor(r(6) * SHARD_SHAPES.length));
    const mm = shape === 0 ? 3 : shape === 5 ? 10 : 6;
    out.push({
      kind: 'shard', shape, t0: b.t, at: { ...b.at }, v: vec3(dir.x * sp, dir.y * sp, dir.z * sp), acc: b.g ? { ...b.g } : undefined,
      axis: norm(vec3(r(7) - 0.5, r(8) - 0.5, r(9) - 0.5)), spin: (slug ? lerp(2, 12, r(10)) : lerp(0.15, 2.5, r(10))) * (r(11) < 0.5 ? -1 : 1),
      q0: seededQuat(r(12), r(13), r(14)), size: vec3(sz, sz * lerp(0.4, 0.9, r(15)), sz * lerp(0.15, 0.4, r(16))),
      T0: slug ? lerp(900, 1500, r(17)) : 0, k: coolRate(mm), life: D.pieceLife * lerp(0.8, 1.2, r(18)), tone: slug ? 1 : r(19) < 0.6 ? 0 : r(19) < 0.85 ? 1 : 2,
    });
  }
  return out;
}

export type SparkKind = 'grind' | 'slug' | 'laser' | 'coolant';

/**
 * Sparks: hot droplets of metal flying straight (docs 4.4: no oxygen, so no
 * burning; bits heated by the blow, glowing as they cool). Grinding (a
 * collision): a few small orange ones; a slug: a bright spray of molten
 * droplets; a laser: a few beads of melt thrown off the cut; a broken
 * radiator loop: its hot coolant as a spray of glowing drops.
 */
export function sparks(kind: SparkKind, b: Blow, count?: number, D: DebrisTune = DEBRIS): Piece[] {
  const n = count ?? (kind === 'grind' ? Math.max(2, Math.min(24, Math.round(D.grindSparks + 4 * Math.log10(Math.max(1e4, b.energy) / 1e6))))
    : kind === 'slug' ? D.slugSparks : kind === 'laser' ? D.laserSparks : 12);
  const out: Piece[] = [];
  for (let i = 0; i < n; i++) {
    const r = (j: number) => markRoll(b.seed, 501 + i, j);
    let dir: Vec3, sp: number, T0: number, rad: number;
    switch (kind) {
      case 'grind':
        dir = inCone(b.n, 1.3, r(1), r(2)); sp = (b.closing ?? 1) * lerp(0.5, 2.5, r(3)) + lerp(0.5, 3, r(4)); T0 = lerp(1300, 1750, r(5)); rad = D.grindDrop * lerp(0.5, 1.5, r(6)); break;
      case 'slug':
        dir = inCone(b.n, 1.1, r(1), r(2)); sp = lerp(D.slugSpeed[0], D.slugSpeed[1], r(3) ** 2); T0 = lerp(2400, 3000, r(5)); rad = D.slugDrop * lerp(0.4, 1.6, r(6)); break;
      case 'laser':
        dir = inCone(b.n, 0.9, r(1), r(2)); sp = lerp(4, 30, r(3)); T0 = lerp(2600, 2900, r(5)); rad = 2e-4 * lerp(0.5, 1.5, r(6)); break;
      default: // coolant: hot loop fluid, slower, cooler, bigger drops
        dir = inCone(b.n, 0.7, r(1), r(2)); sp = lerp(2, 12, r(3)); T0 = lerp(800, 1000, r(5)); rad = 1e-3 * lerp(0.5, 1.5, r(6)); break;
    }
    const k = dropCool(rad, kind === 'coolant' ? 0.6 : 0.3, kind === 'coolant' ? 1000 : 7800, kind === 'coolant' ? 1500 : 500);
    const life = Math.min(D.sparkLife, D.sparkSeen[kind]) * lerp(0.6, 1, r(7)) * Math.min(1, coolTime(T0, k, GLOW_ON) / Math.max(1e-3, D.sparkSeen[kind]));
    out.push({
      kind: 'spark', shape: 0, t0: b.t, at: { ...b.at }, v: vec3(dir.x * sp, dir.y * sp, dir.z * sp), acc: b.g ? { ...b.g } : undefined,
      axis: vec3(0, 0, 1), spin: 0, q0: [0, 0, 0, 1], size: vec3(2 * rad, 0, 0), T0, k, life, tone: 0,
    });
  }
  return out;
}

/** A puff of paint flakes knocked loose by a blow: slow, pale, lit by the Sun, drifting off. */
export function flakes(b: Blow, count?: number, D: DebrisTune = DEBRIS): Piece[] {
  const n = count ?? Math.max(3, Math.min(40, Math.round(D.flakes * (1 + Math.log10(Math.max(1e4, b.energy) / 1e6)))));
  const out: Piece[] = [];
  for (let i = 0; i < n; i++) {
    const r = (j: number) => markRoll(b.seed, 901 + i, j);
    const dir = inCone(b.n, 1.4, r(1), r(2)), sp = lerp(0.2, 1.5, r(3)) + 0.3 * (b.closing ?? 0) * r(4);
    out.push({
      kind: 'flake', shape: 0, t0: b.t, at: { ...b.at }, v: vec3(dir.x * sp, dir.y * sp, dir.z * sp), acc: b.g ? { ...b.g } : undefined,
      axis: vec3(0, 0, 1), spin: lerp(1, 6, r(5)), q0: [0, 0, 0, 1], size: vec3(lerp(0.02, 0.08, r(6)), 0, 0), T0: 0, k: 0,
      life: D.flakeLife * lerp(0.5, 1, r(7)), tone: lerp(0.55, 0.9, r(8)),
    });
  }
  return out;
}

/**
 * A radiator panel cut away (a 'gone' cell): a thin plate the size of one
 * cell, as it hung (its long side along her axis turned into system axes by
 * `q`), flying off with the blow's momentum and turning slowly; hot if the
 * cut was (the mark's glow), cooling as a 1.5 mm panel does.
 */
export function panelPiece(o: { at: Vec3; n: Vec3; along: Vec3; out: Vec3; w: number; h: number; t: number; energy: number; seed: number; T0: number; laser: boolean }, D: DebrisTune = DEBRIS): Piece {
  const r = (j: number) => markRoll(o.seed, 1301, j);
  const mass = Math.max(5, o.w * o.h * 0.0015 * 2700 * 2); // two skins and the tubes
  const fromBlow = o.laser ? 0 : Math.sqrt((2 * D.slugShare * Math.max(0, o.energy)) / mass);
  const sp = Math.min(D.panelMax, Math.max(D.panelMin * lerp(1, 2.5, r(1)), fromBlow));
  // Off along her side (out from her axis) and the blow's normal, a little scattered.
  const d = norm(vec3(o.n.x + 0.8 * o.out.x + (r(2) - 0.5) * 0.4, o.n.y + 0.8 * o.out.y + (r(3) - 0.5) * 0.4, o.n.z + 0.8 * o.out.z + (r(4) - 0.5) * 0.4));
  // As it hung: x along her, y out from her axis, z its face (x cross y).
  const X = norm(o.along), Y = norm(o.out);
  const Z = norm(vec3(X.y * Y.z - X.z * Y.y, X.z * Y.x - X.x * Y.z, X.x * Y.y - X.y * Y.x));
  return {
    kind: 'panel', shape: 0, t0: o.t, at: { ...o.at }, v: vec3(d.x * sp, d.y * sp, d.z * sp),
    axis: norm(vec3(r(5) - 0.5, r(6) - 0.5, r(7) - 0.5)), spin: lerp(0.03, 0.2, r(8)) * (r(9) < 0.5 ? -1 : 1) * (o.laser ? 1 : 1.5),
    q0: quatFromAxes(X, Y, Z), size: vec3(o.w, o.h, 0.05), T0: o.T0, k: coolRate(1.5), life: D.pieceLife * lerp(1, 1.3, r(10)), tone: 0,
  };
}

/** The quaternion (x, y, z, w) turning the unit axes onto X, Y, Z (a right-handed set). */
export function quatFromAxes(X: Vec3, Y: Vec3, Z: Vec3): [number, number, number, number] {
  const m00 = X.x, m11 = Y.y, m22 = Z.z, tr = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    w = 0.25 / s; x = (Y.z - Z.y) * s; y = (Z.x - X.z) * s; z = (X.y - Y.x) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (Y.z - Z.y) / s; x = 0.25 * s; y = (Y.x + X.y) / s; z = (Z.x + X.z) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (Z.x - X.z) / s; x = (Y.x + X.y) / s; y = 0.25 * s; z = (Z.y + Y.z) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (X.y - Y.x) / s; x = (Z.x + X.z) / s; y = (Z.y + Y.z) / s; z = 0.25 * s;
  }
  const l = Math.hypot(x, y, z, w) || 1;
  return [x / l, y / l, z / l, w / l];
}

// ------------------------------------------------------------------ new marks: what to throw, once

/** A mark seen new or grown since the last look: what it is, and the energy it gained. */
export interface MarkEvent {
  mark: Mark;
  /** First seen now (else it grew: merged into, or a cut run on). */
  fresh: boolean;
  /** Energy it gained, J (all of it if fresh). */
  energy: number;
}

/**
 * Watches one ship's marks between frames: which are new, and which grew.
 * Old marks are not events when first seen (a load, a ship coming into view)
 * unless they are younger than `young` s; a mark is a new event only once.
 */
export class MarkWatch {
  private seen = new WeakMap<Mark, { hits: number; energy: number; t: number }>();
  /** Marks whose pieces have been thrown (a 'gone' cell's panel goes once, ever). */
  readonly spawned = new WeakSet<Mark>();
  look(list: readonly Mark[], now: number, young = 1800): MarkEvent[] {
    const out: MarkEvent[] = [];
    for (const m of list) {
      const s = this.seen.get(m);
      if (!s) {
        this.seen.set(m, { hits: m.hits ?? 1, energy: m.energy, t: m.t });
        if (now - m.t <= young) out.push({ mark: m, fresh: true, energy: m.energy });
        continue;
      }
      const hits = m.hits ?? 1;
      if (hits !== s.hits || m.energy > s.energy + 1 || m.t > s.t + 1e-6) {
        out.push({ mark: m, fresh: false, energy: Math.max(0, m.energy - s.energy) });
        s.hits = hits; s.energy = m.energy; s.t = m.t;
      }
    }
    return out;
  }
  /** True the first time it is asked for this mark (then false): a panel is thrown once. */
  once(m: Mark): boolean {
    if (this.spawned.has(m)) return false;
    this.spawned.add(m);
    return true;
  }
}

// ------------------------------------------------------------------ radiator wings and their cells

/**
 * A radiator wing as the model has it (her axes, m): along her from x0 to x1, out from `root` (its edge
 * nearest her axis, in her YZ plane) along `dir` (unit, YZ) for `h`; `thick` the half thickness of its plane.
 */
export interface RadWing { x0: number; x1: number; ry: number; rz: number; dy: number; dz: number; h: number; thick: number }
/** Her radiator panels: their whole span along her, the cells they hold (ARMOUR), and the wings found in the model. */
export interface RadiatorSpan { x0: number; x1: number; cells: number; wings: RadWing[] }

/**
 * The wings in a cloud of radiator points (her axes, m): grouped by their bearing round her axis (up to two,
 * the most points first), each a plane fitted across (the main direction of its points in YZ, pointing out).
 */
export function radiatorWings(pts: readonly Vec3[]): RadWing[] {
  const BINS = 48, bins: Vec3[][] = Array.from({ length: BINS }, () => []);
  for (const p of pts) {
    if (Math.hypot(p.y, p.z) < 0.05) continue;
    const a = Math.atan2(p.z, p.y);
    bins[Math.min(BINS - 1, Math.floor(((a + Math.PI) / (2 * Math.PI)) * BINS))].push(p);
  }
  // Runs of occupied bins round the circle are wings.
  const start = bins.findIndex((b) => b.length === 0);
  if (start < 0) return []; // all round her: a band, not wings
  const groups: Vec3[][] = [];
  let cur: Vec3[] | null = null;
  for (let k = 1; k <= BINS; k++) {
    const b = bins[(start + k) % BINS];
    if (b.length) { if (!cur) groups.push((cur = [])); cur.push(...b); } else cur = null;
  }
  groups.sort((a, b) => b.length - a.length);
  const out: RadWing[] = [];
  for (const g of groups.slice(0, 2)) {
    let cy = 0, cz = 0, x0 = Infinity, x1 = -Infinity;
    for (const p of g) { cy += p.y; cz += p.z; x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); }
    cy /= g.length; cz /= g.length;
    let syy = 0, szz = 0, syz = 0;
    for (const p of g) { const y = p.y - cy, z = p.z - cz; syy += y * y; szz += z * z; syz += y * z; }
    const ang = 0.5 * Math.atan2(2 * syz, syy - szz);
    let dy = Math.cos(ang), dz = Math.sin(ang);
    if (dy * cy + dz * cz < 0) { dy = -dy; dz = -dz; }
    let s0 = Infinity, s1 = -Infinity, across = 0;
    for (const p of g) {
      const y = p.y - cy, z = p.z - cz, sv = y * dy + z * dz;
      s0 = Math.min(s0, sv); s1 = Math.max(s1, sv);
      across = Math.max(across, Math.abs(y * dz - z * dy));
    }
    const h = s1 - s0;
    if (h < 0.3 || !(x1 - x0 > 0.3)) continue;
    out.push({ x0, x1, ry: cy + dy * s0, rz: cz + dz * s0, dy, dz, h, thick: Math.max(0.15, across + 0.1) });
  }
  return out;
}

/** A cell of the radiators: which wing, its middle along her (xc) and out along the wing (sc), its size (cw along her, ch out). */
export interface PanelCell { wing: number; xc: number; sc: number; cw: number; ch: number }

/**
 * Where radiator cell `cell` is: cells go round the wings in turn (cell % wings), and on each wing in a grid
 * of near-square panels (columns along her, rows out along the wing), so a cell is a panel's worth of wing.
 */
export function panelCell(rad: RadiatorSpan, cell: number): PanelCell | null {
  const nw = rad.wings.length;
  if (!nw) return null;
  const c = Math.max(0, Math.floor(cell));
  const wing = c % nw, w = rad.wings[wing];
  const per = Math.max(1, Math.ceil(Math.max(1, rad.cells) / nw));
  const L = w.x1 - w.x0;
  const cols = Math.max(1, Math.min(per, Math.round(Math.sqrt((per * L) / Math.max(0.1, w.h)))));
  const rows = Math.ceil(per / cols);
  const k = Math.floor(c / nw) % (cols * rows);
  const col = k % cols, row = Math.floor(k / cols);
  const cw = L / cols, ch = w.h / rows;
  return { wing, xc: w.x0 + (col + 0.5) * cw, sc: (row + 0.5) * ch, cw, ch };
}

/** Where a cell's panel hangs (ship axes): its middle, the wing's direction out (unit), its size. */
export function panelPlace(rad: RadiatorSpan, cell: number): { at: Vec3; out: Vec3; w: number; h: number } | null {
  const p = panelCell(rad, cell);
  if (!p) return null;
  const w = rad.wings[p.wing];
  return { at: vec3(p.xc, w.ry + w.dy * p.sc, w.rz + w.dz * p.sc), out: vec3(0, w.dy, w.dz), w: p.cw, h: p.ch };
}

/** Where the ship is, for turning her marks into pieces: her attitude and her hull, and her radiator panels as drawn. */
export interface FxShip {
  /** Ship axes to system axes (x, y, z, w; her model's turn). */
  q: [number, number, number, number];
  /** Her radiator panels as the model has them (render/damageskin.ts), or null. */
  rad: RadiatorSpan | null;
  /** Gravity where she is (on the ground; null in space), system axes. */
  g?: Vec3 | null;
  /** Her mass, kg (a blow's closing speed from its energy: v = sqrt(2 E / M)). */
  mass?: number;
}

/** Rotate v (ship axes) by q into system axes. */
export function rot(q: readonly [number, number, number, number], v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const ix = w * v.x + y * v.z - z * v.y, iy = w * v.y + z * v.x - x * v.z, iz = w * v.z + x * v.y - y * v.x, iw = -x * v.x - y * v.y - z * v.z;
  return vec3(ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x);
}

/**
 * What a new or grown mark throws (system axes, from the ship's centre at the
 * event): a panel for a radiator cell cut away (once), a sensor head or a
 * thruster's bits for theirs, a slug's molten spray and petals, a laser's
 * beads of melt, a collision's grinding sparks, shards and paint flakes.
 * Heat and patches throw nothing.
 */
export function piecesFor(e: MarkEvent, s: FxShip, watch: MarkWatch, seed: number, D: DebrisTune = DEBRIS): Piece[] {
  const m = e.mark;
  const n = rot(s.q, m.n);
  const blow = (at: Vec3, energy: number, closing?: number): Blow => ({ at: rot(s.q, at), n, t: m.t, energy, seed, closing, g: s.g ?? null });
  const hot = (m.glow ?? 0) > 0;
  switch (m.kind) {
    case 'gone': {
      if (!e.fresh || !watch.once(m)) return [];
      const p = m.part === 'radiators' && s.rad ? panelPlace(s.rad, m.cell ?? 0) : null;
      if (p) {
        const along = rot(s.q, vec3(1, 0, 0)), out = rot(s.q, p.out);
        // Off the wing's face on the blow's side (the wing's own normal, signed toward the mark's).
        const face = vec3(0, -p.out.z, p.out.y), sgn = face.y * m.n.y + face.z * m.n.z < 0 ? -1 : 1;
        const fn = rot(s.q, vec3(0, face.y * sgn, face.z * sgn));
        const panel = panelPiece({ at: rot(s.q, p.at), n: fn, along, out, w: p.w * 0.97, h: p.h * 0.97, t: m.t, energy: m.energy, seed, T0: hot ? Math.min(1100, m.glow!) : 0, laser: hot }, D);
        // The loop broken: its hot coolant sprays out as glowing drops.
        return [panel, ...sparks('coolant', { ...blow(p.at, m.energy), n: fn }, 10, D)];
      }
      // A sensor head or aerial, a thruster quad's bits, a cell of plate: a few shards.
      const shape = m.part === 'sensors' ? 2 : m.part === 'rcsFore' || m.part === 'rcsAft' ? 3 : 0;
      return [...shards(blow(m.at, m.energy, 2), { count: m.part === 'sensors' ? 2 : 3 }, D).map((p) => ({ ...p, shape })), ...(hot ? sparks('laser', blow(m.at, 0), 3, D) : [])];
    }
    case 'hole':
    case 'pits': {
      const E = e.energy || m.energy;
      const spray = sparks('slug', blow(m.at, E), m.kind === 'pits' ? Math.round(D.slugSparks / 3) : undefined, D);
      return m.kind === 'hole' ? [...spray, ...shards(blow(m.at, E), { slug: true }, D)] : spray;
    }
    case 'cut':
      // Where the beam is now: the cut's far end.
      return hot || e.fresh ? sparks('laser', blow(m.to ?? m.at, 0), undefined, D) : [];
    case 'dent':
    case 'scorch': {
      const E = e.energy;
      if (!(E > 0)) return [];
      // A blow: its closing speed from the energy on her mass (or from the dent's depth over a crush of about 0.2 s).
      const closing = Math.max(0.3, Math.min(12, s.mass ? Math.sqrt((2 * E) / s.mass) : m.depth ? m.depth / 0.2 : 0.8));
      const b = blow(m.at, E, closing);
      return [...sparks('grind', b, undefined, D), ...shards(b, {}, D), ...flakes(b, undefined, D)];
    }
    default:
      return [];
  }
}

// ------------------------------------------------------------------ venting

/** Venting's figures (docs 4.3). */
export const VENT = {
  /** Water leaves a breach at about 3 bar: sqrt(2 dp / rho), m/s. */
  waterExit: 25,
  /** Choked flow of air at 1 bar and 293 K, kg/s per m^2 of hole. */
  chokedFlux: 236,
  /** Thrust of a choked hole into vacuum, over p0 A: (1 + gamma) (2 / (gamma + 1))^(gamma / (gamma - 1)) for air. */
  cF: 1.268,
  p0: 1e5,
  /** Crew-deck volume per crew member, m^3 (the Packet: 40 crew, 5,000 m^3), at least `deckMin`; air 1.2 kg/m^3. */
  deckPerCrew: 125,
  deckMin: 60,
  airDensity: 1.2,
  /** A deck under this share of its pressure has nothing left to vent. */
  empty: 0.002,
};

/** A jet: where (ship axes), which way out (unit), what, how much. */
export interface Jet {
  kind: 'water' | 'air';
  at: Vec3;
  n: Vec3;
  /** Mass flow, kg/s, and its thrust on her, N (along -n). */
  mdot: number;
  thrust: number;
  /** The hole's area, m^2. */
  area: number;
}

/** Her crew deck's air, kg. */
export const deckAir = (crew: number): number => Math.max(VENT.deckMin, crew * VENT.deckPerCrew) * VENT.airDensity;

/** A breach's open area, m^2 (a slug hole is 2.5 slug diameters; a laser slot its length by a few cm; pellets small; a cell gone a fair hole). */
export function breachArea(m: Mark): number {
  switch (m.kind) {
    case 'hole': return Math.PI * (m.size / 2) ** 2;
    case 'cut': { const L = m.to ? Math.hypot(m.to.x - m.at.x, m.to.y - m.at.y, m.to.z - m.at.z) : m.size; return Math.max(0.002, L * 0.02); }
    case 'pits': return 0.0126 * Math.min(4, m.hits ?? 1);
    case 'gone': return 0.04;
    default: return 0;
  }
}
const isBreach = (m: Mark) => m.kind === 'hole' || m.kind === 'cut' || m.kind === 'pits' || m.kind === 'gone';

/** The crew deck's pressure as a share of 1 bar at t: exp(-c sum A_i max(0, t - t_i)), c = choked flux / deck air (exact: piecewise exponential). */
export function deckPressure(breaches: readonly { t: number; area: number }[], air: number, t: number): number {
  let s = 0;
  for (const b of breaches) s += b.area * Math.max(0, t - b.t);
  return Math.exp((-VENT.chokedFlux / Math.max(1, air)) * s);
}

/** Breaches in her crew deck (marks on 'crew' that open it). */
export const crewBreaches = (marks: readonly Mark[]): { t: number; area: number; m: Mark }[] =>
  marks.filter((m) => m.part === 'crew' && isBreach(m)).map((m) => ({ t: m.t, area: breachArea(m), m }));

/**
 * Her jets at t: water from the tanks (their whole leak, sim/damage.ts
 * leakRate times the propellant aboard, shared among the tanks' breaches by
 * area, or from one seeded place at the tanks if no mark shows where), and air
 * from each breach in the crew deck while it holds any.
 */
export function ventJets(o: { marks: readonly Mark[]; parts: Readonly<Conditions>; layout: PartLayout; hull: readonly HullSphere[]; crew: number; propellantKg: number; t: number; seed?: number }): Jet[] {
  const out: Jet[] = [];
  const k = leakRate(o.parts);
  if (k > 0 && o.propellantKg > 0) {
    const total = k * o.propellantKg;
    const tank = o.marks.filter((m) => m.part === 'tanks' && isBreach(m) && m.t <= o.t);
    if (tank.length) {
      const A = tank.reduce((s, m) => s + breachArea(m), 0) || 1;
      for (const m of tank) {
        const mdot = (total * breachArea(m)) / A;
        out.push({ kind: 'water', at: { ...m.at }, n: norm(m.n), mdot, thrust: mdot * VENT.waterExit, area: breachArea(m) });
      }
    } else {
      const sd = o.seed ?? 7;
      const a = 2 * Math.PI * markRoll(sd, 77, 1);
      const nn = vec3(0, Math.cos(a), Math.sin(a));
      const p = onSphere(sphereAt(o.hull, o.layout.tanks), nn, o.hull);
      out.push({ kind: 'water', at: p.at, n: p.n, mdot: total, thrust: total * VENT.waterExit, area: 0.01 });
    }
  }
  const br = crewBreaches(o.marks).filter((b) => b.t <= o.t);
  if (br.length) {
    const air = deckAir(o.crew), p = deckPressure(br, air, o.t);
    if (p > VENT.empty) {
      for (const b of br) {
        const mdot = VENT.chokedFlux * b.area * p;
        out.push({ kind: 'air', at: { ...b.m.at }, n: norm(b.m.n), mdot, thrust: VENT.cF * VENT.p0 * p * b.area, area: b.area });
      }
    }
  }
  return out;
}

/**
 * The push of her venting from t0 to t1 on a ship of `mass` kg, ship axes,
 * m/s (docs Q6): closed form, so an hour at a time sums to the same as a day
 * at once. Water at its rate at t0 (the leak changes by a millionth an hour);
 * air integrated exactly through the deck's falling pressure, breach by
 * breach as each opens.
 */
export function ventImpulse(o: { marks: readonly Mark[]; parts: Readonly<Conditions>; layout: PartLayout; hull: readonly HullSphere[]; crew: number; propellantKg: number; seed?: number }, t0: number, t1: number, mass: number): Vec3 {
  const dv = vec3();
  if (!(t1 > t0) || !(mass > 0)) return dv;
  // Water: thrust times time (rate taken at t0).
  for (const j of ventJets({ ...o, t: t0 })) {
    if (j.kind !== 'water') continue;
    const I = j.thrust * (t1 - t0);
    dv.x -= (j.n.x * I) / mass; dv.y -= (j.n.y * I) / mass; dv.z -= (j.n.z * I) / mass;
  }
  // Air: on each stretch between breach openings the pressure is p_a e^(-c A (t - a)); each open breach's impulse is cF p0 A_i times its integral.
  const br = crewBreaches(o.marks);
  if (br.length) {
    const air = deckAir(o.crew), c = VENT.chokedFlux / Math.max(1, air);
    const cuts = [t0, ...br.map((b) => b.t).filter((x) => x > t0 && x < t1).sort((a, b) => a - b), t1];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i], b = cuts[i + 1];
      const open = br.filter((x) => x.t <= a);
      if (!open.length) continue;
      const A = open.reduce((s, x) => s + x.area, 0);
      const pa = deckPressure(br, air, a);
      const integral = (pa * (1 - Math.exp(-c * A * (b - a)))) / (c * A); // of p(t)/p0 dt
      for (const x of open) {
        const I = VENT.cF * VENT.p0 * x.area * integral;
        const n = norm(x.m.n);
        dv.x -= (n.x * I) / mass; dv.y -= (n.y * I) / mass; dv.z -= (n.z * I) / mass;
      }
    }
  }
  return dv;
}

// ------------------------------------------------------------------ the Sun seen past a body

/**
 * How much of the Sun is seen from P (0 in a body's umbra, 1 clear; a soft
 * edge over the penumbra's width): every body given that could stand in the
 * way (her parent, its parent). Positions in one frame, m.
 */
export function sunSeen(P: Vec3, sun: Vec3, sunRadius: number, bodies: readonly { pos: Vec3; radius: number }[]): number {
  const dx = sun.x - P.x, dy = sun.y - P.y, dz = sun.z - P.z, D = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / D, uy = dy / D, uz = dz / D;
  const sunAng = Math.asin(Math.min(1, sunRadius / D));
  let seen = 1;
  for (const b of bodies) {
    const bx = b.pos.x - P.x, by = b.pos.y - P.y, bz = b.pos.z - P.z;
    const along = bx * ux + by * uy + bz * uz;
    if (along <= 0) continue; // behind her
    const d = Math.hypot(bx, by, bz);
    if (d >= D) continue; // beyond the Sun
    const bodyAng = Math.asin(Math.min(1, b.radius / d));
    const sep = Math.acos(Math.max(-1, Math.min(1, along / d)));
    // The Sun's disc against the body's: fully hidden below |bodyAng - sunAng|, clear above their sum.
    const lo = bodyAng - sunAng, hi = bodyAng + sunAng;
    const f = sep >= hi ? 1 : sep <= lo ? 0 : (sep - lo) / (hi - lo);
    seen = Math.min(seen, f);
  }
  return seen;
}

/**
 * Pieces thrown on the ground (the anchor is the ground under her, gravity `g`
 * m/s^2 down `up`'s opposite): each falls on its arc and is gone when it is
 * back down to where it started (no bouncing, nothing through the ground).
 */
export function groundPieces(pieces: Piece[], up: Vec3, g: number): Piece[] {
  const acc = vec3(-up.x * g, -up.y * g, -up.z * g);
  return pieces.map((p) => {
    const vu = p.v.x * up.x + p.v.y * up.y + p.v.z * up.z;
    const fall = vu > 0 && g > 0 ? (2 * vu) / g : 0.15;
    return { ...p, acc, life: Math.max(0.1, Math.min(p.life, fall)) };
  });
}
