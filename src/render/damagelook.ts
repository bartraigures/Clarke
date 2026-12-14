// Hull damage you can see (docs/damage-visuals.md stage D1): the CPU half.
// Pure, DOM-free, no three.js: the look's tunables in one place, and the
// packing of a ship's marks (sim/hitmarks.ts) into her row of the shared
// damage atlas that render/damageskin.ts feeds to the hull-kit materials.
//
// A row (ROW_TEXELS RGBA float texels):
//   0 .. 255   the marks, 4 texels each (hitmarks.ts packMarkTexels: at+size,
//              n+kind/part, to+extra, glow/weathering/harm/hits); a 'gone'
//              radiator cell is moved onto the model's radiator panels (its
//              place along them by its cell index, its size one cell)
//   256        count, x0 (the buckets' start, m), buckets per metre, structure condition
//   257        radiator panels' x0, x1 (m, her axes), cells, 1 if the model has radiator panels
//   258, 259   spare
//   260 ..     BUCKETS buckets along her length, SLOTS mark indexes each
//              (SLOTS / 4 texels a bucket; -1 an empty slot): a fragment
//              reads only the marks whose reach covers its bucket.
import { MAX_MARKS, MARK_TEXELS, packMarkTexels, type Mark, type MarkKind } from '../sim/hitmarks';
import type { Conditions } from '../sim/damage';

/**
 * Every tunable of the look, in one place (space.damage.tune() reads and
 * sets them live). Colours are linear RGB; lengths in metres; "x R" values
 * are multiples of the mark's radius (half its size).
 */
export const DAMAGE_LOOK = {
  // Burnt paint: a brown-black core with a rusty brown fringe, streaked.
  soot: [0.03, 0.026, 0.022] as [number, number, number],
  burn: [0.16, 0.085, 0.035] as [number, number, number],
  /** Core of a scorch, x R (it fades to the fringe from here). */
  scorchCore: 0.45,
  /** The brown fringe reaches this far, x R. */
  scorchReach: 1.5,
  /** How dark a scorch's core gets, 0..1. */
  scorchStrength: 0.92,
  /** Streak stretch along a seeded direction (1: round). */
  streak: 1.8,
  // Torn metal and holes.
  /** Bright torn aluminium at a hole's lip and in pits' rims. */
  bare: [0.62, 0.62, 0.63] as [number, number, number],
  /** Inside a hole, a slot or a missing panel. */
  void: [0.006, 0.006, 0.007] as [number, number, number],
  /** Petals of torn metal reach this far, x the hole's radius. */
  holeLip: 2.1,
  /** Soot round a hole reaches this far, x the hole's radius. */
  holeScorch: 4.5,
  /** Petal bend (slope, m/m) for the shading. */
  petalSlope: 0.9,
  // Laser cuts.
  /** Half width of the open slot, m. */
  cutWidth: 0.02,
  /** Width of the molten lip each side of the slot (where it glows), m. */
  cutEdge: 0.035,
  /** Half width of the soot band along a cut, m. */
  cutScorch: 0.3,
  /** Beads along a cut's lip, per metre. */
  cutBeads: 9,
  // Dents.
  /** Radial creases' share of a dent's depth. */
  crease: 0.35,
  /** Creases round a dent. */
  creases: 7,
  /** Overall slope gain for dents (1: the dent's true shape). */
  dentGain: 1,
  // Pits (a canister's pellets).
  /** Cell size of the pit pattern, m. */
  pitCell: 0.14,
  /** Share of cells holding a pit at the centre. */
  pitDensity: 0.45,
  /** Pit radius, m. */
  pitRadius: 0.022,
  // Heat in air.
  straw: [0.42, 0.3, 0.13] as [number, number, number],
  blue: [0.16, 0.17, 0.26] as [number, number, number],
  heatStrength: 0.7,
  // Patches (mended spots).
  patch: [0.78, 0.79, 0.8] as [number, number, number],
  /** How much of a patch shows when fully weathered (its seams and fasteners stay). */
  patchFloor: 0.18,
  /** Seam line width, m. */
  patchSeam: 0.012,
  /** Fastener pitch and inset from the edge, m. */
  fastenerPitch: 0.1,
  fastenerInset: 0.035,
  // Structure below this condition goes wavy between frames (oil-canning).
  oilStart: 0.7,
  /** Slope at the worst (structure 0). */
  oilSlope: 0.12,
  /** Waves per metre (radians). */
  oilFreq: 2.4,
  // Glow: skinEmission (render/reentrymath.ts) times this, into the emissive (bloom picks it up).
  glowGain: 1,
  /** Lip width of a hole's glow, x the hole's radius. */
  holeGlow: 0.25,
  // Projection: a mark on a hull sphere is cast down onto the model along its normal.
  /** How far below the mark's point a surface still takes it, m. */
  projectDepth: 12,
  /** How far above, m. */
  projectUp: 3,
  /** Least facing (cos of the angle between the surface and the mark's normal) that takes a mark. */
  facing: 0.12,
};
export type DamageLook = typeof DAMAGE_LOOK;

/** Row layout. */
export const MARK_COLS = MAX_MARKS * MARK_TEXELS; // 256
export const EXTRA_COL = MARK_COLS; // 256
export const BUCKETS = 32;
export const SLOTS = 12;
export const BUCKET_COL = MARK_COLS + 4; // 260
export const ROW_TEXELS = BUCKET_COL + (BUCKETS * SLOTS) / 4; // 356
/** Rows in the atlas: ships drawn with damage at once (flown, fleet, promoted NPCs, hulks). */
export const ATLAS_ROWS = 48;

export const KIND_INDEX: Readonly<Record<MarkKind, number>> = { scorch: 0, dent: 1, hole: 2, cut: 3, pits: 4, heat: 5, gone: 6, patch: 7 };
/** Index of the radiators in SUBSYSTEMS (sim/damage.ts). */
export const RADIATORS = 1;

/** What a ship's row is made from. */
export interface DamageSource {
  marks: readonly Mark[];
  parts?: Readonly<Conditions> | null;
}

/** Her radiator panels' extent along her axis (from the model), and how many cells they hold. */
export interface RadiatorSpan { x0: number; x1: number; cells: number }

/** How far round a mark (in the plane of the hull) its look reaches, m. */
export function reach(kind: MarkKind, size: number, L: DamageLook = DAMAGE_LOOK): number {
  const R = Math.max(0.01, size / 2);
  switch (kind) {
    case 'scorch': return R * L.scorchReach * L.streak + 0.05;
    case 'dent': return R * 1.02;
    case 'hole': return R * Math.max(L.holeScorch, L.holeLip) + 0.05;
    case 'cut': return Math.max(L.cutScorch * 2.2, L.cutWidth + L.cutEdge) + 0.05;
    case 'pits': return R * 1.05;
    case 'heat': return R * 1.02;
    case 'gone': return R * L.holeScorch * 0.5 + 0.3;
    case 'patch': return R * 1.42 + 0.05;
  }
}

/** Which marks win a bucket's slots when more than SLOTS reach it. */
const RANK: Readonly<Record<MarkKind, number>> = { gone: 7, hole: 6, cut: 6, patch: 5, dent: 4, pits: 3, scorch: 2, heat: 1 };

/** Whether a mark is on radiator panels the shader draws by cell (moved onto the model's panels). */
export const onPanels = (m: Mark, rad: RadiatorSpan | null): boolean => !!rad && m.kind === 'gone' && m.part === 'radiators';

export interface Packed {
  /** Marks written. */
  count: number;
  /** A mark glows now: the row must be packed again next frame (it cools). */
  hot: boolean;
  /** A patch is weathering (packed again now and then). */
  patches: boolean;
}

/**
 * A ship's row: her marks at `now` (glow and weathering), her structure's
 * condition, the radiator panels' span (null: the model has none), and the
 * buckets. `out` is ROW_TEXELS * 4 floats.
 */
export function packDamageRow(src: DamageSource, now: number, rad: RadiatorSpan | null, out: Float32Array, L: DamageLook = DAMAGE_LOOK): Packed {
  out.fill(0);
  const list = src.marks.length > MAX_MARKS ? src.marks.slice(0, MAX_MARKS) : src.marks;
  const count = packMarkTexels(list, now, out.subarray(0, MARK_COLS * 4));
  let hot = false, patches = false;
  // Each mark's reach along her axis.
  const lo = new Float64Array(count), hi = new Float64Array(count);
  let x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < count; i++) {
    const m = list[i], o = i * MARK_TEXELS * 4;
    if (out[o + 12] > 0) hot = true;
    if (m.kind === 'patch') patches = true;
    if (onPanels(m, rad)) {
      // A missing panel: its place along the panels by its cell, one cell wide.
      const cells = Math.max(1, rad!.cells), w = (rad!.x1 - rad!.x0) / cells;
      const c = Math.min(cells - 1, Math.max(0, m.cell ?? 0));
      const x = rad!.x0 + (c + 0.5) * w;
      out[o] = x; out[o + 8] = x;
      out[o + 3] = w;
    }
    const r = reach(m.kind, out[o + 3], L);
    const ax = out[o], bx = out[o + 8];
    lo[i] = Math.min(ax, bx) - r;
    hi[i] = Math.max(ax, bx) + r;
    x0 = Math.min(x0, lo[i]);
    x1 = Math.max(x1, hi[i]);
  }
  const sc = src.parts?.structure ?? 1;
  const e = EXTRA_COL * 4;
  if (!(x1 > x0)) { x0 = -1; x1 = 1; }
  const perM = BUCKETS / (x1 - x0);
  out[e] = count; out[e + 1] = x0; out[e + 2] = perM; out[e + 3] = sc;
  out[e + 4] = rad ? rad.x0 : 0; out[e + 5] = rad ? rad.x1 : 0; out[e + 6] = rad ? rad.cells : 0; out[e + 7] = rad ? 1 : 0;
  // Buckets: the marks reaching each, best first.
  const b0 = BUCKET_COL * 4;
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => RANK[list[b].kind] - RANK[list[a].kind] || list[b].harm - list[a].harm || a - b);
  for (let b = 0; b < BUCKETS; b++) {
    const bx0 = x0 + b / perM, bx1 = x0 + (b + 1) / perM;
    let k = 0;
    for (const i of order) {
      if (k >= SLOTS) break;
      if (hi[i] < bx0 || lo[i] > bx1) continue;
      out[b0 + b * SLOTS + k++] = i;
    }
    for (; k < SLOTS; k++) out[b0 + b * SLOTS + k] = -1;
  }
  return { count, hot, patches };
}

/** Whether a ship needs a row at all: marks, or a structure weak enough to show. */
export const needsRow = (src: DamageSource | null | undefined, L: DamageLook = DAMAGE_LOOK): boolean =>
  !!src && (src.marks.length > 0 || (src.parts?.structure ?? 1) < L.oilStart);

/**
 * A cheap fingerprint of what the row is made from (marks and structure), so
 * a row is packed again only when something changed (or a mark glows).
 */
export function damageSignature(src: DamageSource): number {
  let h = src.marks.length * 7919 + (src.parts?.structure ?? 1) * 104729;
  for (let i = 0; i < src.marks.length; i++) {
    const m = src.marks[i];
    h += (i + 1) * (m.t * 1e-3 + m.at.x * 7.1 + m.at.y * 3.3 + m.at.z * 5.7 + m.size * 13.1 + KIND_INDEX[m.kind] * 17.3 + (m.to ? m.to.x * 19.7 + m.to.y * 2.9 : 0)
      + (m.depth ?? 0) * 23.9 + (m.cell ?? 0) * 29.3 + (m.glow ?? 0) * 0.031 + m.harm * 101.7 + (m.hits ?? 1) * 0.37);
  }
  return h;
}
