// Hull damage you can see (docs/damage-visuals.md stage D1): the CPU half.
// Pure, DOM-free, no three.js: the look's tunables in one place, and the
// packing of a ship's marks (sim/hitmarks.ts) into her row of the shared
// damage atlas that render/damageskin.ts feeds to the hull-kit materials.
//
// A row (ROW_TEXELS RGBA float texels):
//   0 .. 255   the marks, 4 texels each (hitmarks.ts packMarkTexels: at+size,
//              n+kind/part, to+extra, glow/weathering/harm/hits); a 'gone'
//              radiator cell is moved onto the model's radiator wings (D2: its
//              panel by its cell index, sim/debris.ts panelCell: x its middle
//              along her, y its wing, z its middle out along the wing, size
//              its width; to.x its middle again, to.y its height, to.z the
//              wing's half thickness)
//   256        count, x0 (the buckets' start, m), buckets per metre, structure condition
//   257        radiator panels' x0, x1 (m, her axes), cells, 1 if the model has radiator panels
//   258        deep dents (crumpled: depth over crumpleFrom, D3), wings, 0, 0
//   259, 260   the radiator wings (D2): root y, root z, direction y, direction z
//   261 .. 263 spare
//   264 ..     BUCKETS buckets along her length, SLOTS mark indexes each
//              (SLOTS / 4 texels a bucket; -1 an empty slot): a fragment
//              reads only the marks whose reach covers its bucket.
import { MAX_MARKS, MARK_TEXELS, packMarkTexels, type Mark, type MarkKind } from '../sim/hitmarks';
import { panelCell, type RadiatorSpan } from '../sim/debris';
import type { Conditions } from '../sim/damage';

/**
 * Every tunable of the look, in one place (space.damage.tune() reads and
 * sets them live). Colours are linear RGB; lengths in metres; "x R" values
 * are multiples of the mark's radius (half its size).
 */
export const DAMAGE_LOOK = {
  // Burnt paint: a brown-black core going brown at its fringe, ragged, in long streaks, blistered.
  soot: [0.035, 0.024, 0.016] as [number, number, number],
  burn: [0.2, 0.105, 0.04] as [number, number, number],
  /** Core of a scorch, x R (the black runs to here, a sharp ragged edge). */
  scorchCore: 0.55,
  /** Width of a scorch's edge, x R (small: a sharp edge). */
  scorchEdge: 0.1,
  /** The brown fringe reaches this far, x R. */
  scorchReach: 1.25,
  /** How dark a scorch's core gets, 0..1. */
  scorchStrength: 0.95,
  /** Streak stretch along her length (1: round). */
  streak: 3,
  /** How far the streaks run the edge in and out, x R. */
  streakDepth: 0.45,
  /** Blisters in the scorch's fringe: cell size, m, and share of cells holding one. */
  blisterCell: 0.09,
  blisters: 0.55,
  // Torn metal and holes.
  /** Bright torn aluminium at a hole's lip and in pits' rims. */
  bare: [0.7, 0.7, 0.71] as [number, number, number],
  /** Torn metal's metalness and roughness (rough, so it shows lit, not only the black sky's reflection). */
  bareMetal: 0.35,
  bareRough: 0.42,
  /** Inside a hole, a slot or a missing panel. */
  void: [0.006, 0.006, 0.007] as [number, number, number],
  /** A hole is drawn this many times its true size (the slug's hole and the plate torn round it). */
  holeScale: 1.6,
  /** Petals of torn metal reach this far, x the hole's radius. */
  holeLip: 2.4,
  /** Soot round a hole reaches this far, x the hole's radius. */
  holeScorch: 4.5,
  /** Petal bend (slope, m/m) for the shading. */
  petalSlope: 1.1,
  // Laser cuts.
  /** Half width of the open slot, m (a cut's size over 0.1 m widens it). */
  cutWidth: 0.045,
  /** Width of the molten lip each side of the slot (where it glows), m. */
  cutEdge: 0.05,
  /** Half width of the soot band along a cut, m. */
  cutScorch: 0.4,
  /** Beads along a cut's lip, per metre. */
  cutBeads: 6,
  // Dents.
  /** Creases' share of a dent's depth. */
  crease: 0.3,
  /** Creases (folds) round a dent: a few. */
  creases: 3,
  /** Overall slope gain for dents (1: the dent's true shape). */
  dentGain: 4,
  /** How far a dent's outline wanders, x R. */
  dentIrregular: 0.3,
  /** Darkening at a dent's deepest (the light reaches into it less); its look is mostly the normal's tilt. */
  dentShade: 0.3,
  /** Paint chipped to bare metal at a dent's deepest point, 0..1. */
  dentChips: 0.85,
  // Pits (a canister's pellets).
  /** Cell size of the pit pattern, m. */
  pitCell: 0.3,
  /** Share of cells holding a pit at the centre. */
  pitDensity: 0.55,
  /** Pit radius, m. */
  pitRadius: 0.045,
  // Heat: on bare metal, temper colours multiplying it (thin oxide), straw to blue.
  straw: [1, 0.8, 0.5] as [number, number, number],
  blue: [0.55, 0.62, 0.95] as [number, number, number],
  heatStrength: 0.45,
  // On paint: yellowed through the middle, a darker straw-to-brown ring at the edge, blistered.
  heatYellow: [0.62, 0.5, 0.27] as [number, number, number],
  heatBrown: [0.3, 0.18, 0.075] as [number, number, number],
  /** How far paint yellows in the middle, and how dark its ring goes, 0..1. */
  heatPaint: 0.6,
  heatRing: 0.8,
  // Patches (mended spots): a slightly different white plate, a fine seam, rivet heads.
  patch: [0.84, 0.845, 0.85] as [number, number, number],
  /** How much of a patch shows when fully weathered (its seam and rivets stay). */
  patchFloor: 0.25,
  /** Seam line width, m. */
  patchSeam: 0.018,
  /** Rivet pitch, inset from the edge, and head radius, m. */
  fastenerPitch: 0.15,
  fastenerInset: 0.05,
  fastenerRadius: 0.014,
  // Structure below this condition goes wavy between frames (oil-canning).
  oilStart: 0.7,
  /** 1: the waves only round dents (within dentReach of each, D3 second pass: a crunch stays local); 0: all over her (D1). */
  oilLocal: 1,
  /** Slope at the worst (structure 0). */
  oilSlope: 0.12,
  /** Waves per metre (radians). */
  oilFreq: 2.4,
  // Glow: skinEmission (render/reentrymath.ts) times this, into the emissive (bloom picks it up).
  glowGain: 1,
  /** Lip width of a hole's glow, x the hole's radius. */
  holeGlow: 0.25,
  // Projection: a mark on a hull sphere is cast down onto the model along its normal (markGate below).
  /** How far below the mark's point a surface still takes it, m. */
  projectDepth: 12,
  /** How far above, m (a model's skin stands up to a few metres proud of its hull spheres). */
  projectUp: 8,
  /** Least facing (cos of the angle between the surface and the mark's normal) that takes a mark. */
  facing: 0.12,
  // D2: a radiator cell gone is cut out of the panels (discarded), not drawn black (1; 0: the D1 black strip).
  panelsCut: 1,
  // D3: crumpling. A dent deeper than this (m) pushes the hull's vertices in round it (docs 4.4: 4 m/s on a Packet, 1.2 m).
  crumpleFrom: 0.5,
  /** Share of a deep dent's depth the vertices go in (0: off). */
  crumpleGain: 1,
  /** How far round the dent the push reaches, x its radius (at least 0.3 m): nothing a dent does, its look, peel, waves or push, goes farther (dentReach). */
  crumpleReach: 1.3,
  /** Most a vertex goes in, m (a deeper push folds a coarse hull's long triangles through the layers above them). */
  crumpleMax: 0.4,
  /** Folds across the push (ripples), and their share of the depth. */
  crumpleFolds: 3,
  crumpleFold: 0.25,
  /** Below this structure condition the plating round a crumpled dent peels. */
  peelBelow: 0.4,
  /** Peeled strips' width, m. */
  peelStrip: 0.7,
};
export type DamageLook = typeof DAMAGE_LOOK;

/** Row layout. */
export const MARK_COLS = MAX_MARKS * MARK_TEXELS; // 256
export const EXTRA_COL = MARK_COLS; // 256
export const BUCKETS = 32;
export const SLOTS = 12;
export const BUCKET_COL = MARK_COLS + 8; // 264
export const ROW_TEXELS = BUCKET_COL + (BUCKETS * SLOTS) / 4; // 360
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

/**
 * Her radiator panels' extent along her axis (from the model), and how many cells they hold; D2: a panel's
 * height (out from her axis, m) and its middle's distance from her axis (for the loose panel thrown).
 */
export type { RadiatorSpan } from '../sim/debris';

/** How far round a mark (in the plane of the hull) its look reaches, m. */
export function reach(kind: MarkKind, size: number, L: DamageLook = DAMAGE_LOOK): number {
  const R = Math.max(0.01, size / 2);
  switch (kind) {
    case 'scorch': return R * (L.scorchReach + L.streakDepth) * L.streak + 0.05;
    case 'dent': return Math.max(R * (1 + L.dentIrregular), dentReach(size, L)) + 0.05;
    case 'hole': return R * L.holeScale * Math.max(L.holeScorch * 1.3, L.holeLip) + 0.05;
    case 'cut': return Math.max(L.cutScorch * 2.2, cutHalfWidth(size, L) + L.cutEdge) + 0.05;
    case 'pits': return R * 1.05;
    case 'heat': return R * 1.02;
    case 'gone': return Math.max(R * L.holeScorch * 0.5, R) + 0.3;
    case 'patch': return R * 1.42 + 0.05;
  }
}

/** A cut's open slot, half width, m: the look's, widened by a cut's size over 0.1 m. */
export const cutHalfWidth = (size: number, L: DamageLook = DAMAGE_LOOK): number => L.cutWidth * Math.max(1, Math.min(3, size / 0.1));

/** How far from a mark's point (in its plane) the shader looks at it at all, m (its cheap gate; cuts and heat are not held to it). */
export const nearGate = (size: number): number => Math.max(size / 2, 0.005) * 8 + 0.5;

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How far round a dent of `size` (m across) anything it does reaches, m (in the plane square to its normal). */
export function dentReach(size: number, L: DamageLook = DAMAGE_LOOK): number {
  return Math.max(size / 2, 0.3) * L.crumpleReach;
}

type V3 = { x: number; y: number; z: number };
/** A point's distance from a mark's centre in the plane square to its normal, and its height along the normal. */
function planeOf(P: V3, m: Pick<Mark, 'at' | 'n'>): { r: number; along: number; n: V3 } {
  const nl = Math.hypot(m.n.x, m.n.y, m.n.z) || 1, n = { x: m.n.x / nl, y: m.n.y / nl, z: m.n.z / nl };
  const rx = P.x - m.at.x, ry = P.y - m.at.y, rz = P.z - m.at.z;
  const along = rx * n.x + ry * n.y + rz * n.z;
  return { r: Math.sqrt(Math.max(0, rx * rx + ry * ry + rz * rz - along * along)), along, n };
}

/**
 * D3: how far a hull vertex at P (her axes, m; surface normal Ns) is pushed in by her marks (the CPU mirror of
 * render/damageskin.ts crumplePosition; keep the two the same). Only dents deeper than crumpleFrom push; nothing
 * moves farther than dentReach from a dent. Returns the push, m (her axes).
 */
export function crumplePush(P: V3, Ns: V3, marks: readonly Pick<Mark, 'kind' | 'at' | 'n' | 'size' | 'depth'>[], L: DamageLook = DAMAGE_LOOK): V3 {
  const out = { x: 0, y: 0, z: 0 };
  for (const m of marks) {
    const d = m.depth ?? 0;
    if (m.kind !== 'dent' || !(d > L.crumpleFrom) || !(L.crumpleGain > 0)) continue;
    const { r, along, n } = planeOf(P, m);
    const x = r / dentReach(m.size, L);
    if (x >= 1) continue;
    const facing = smooth(L.facing, L.facing + 0.25, Ns.x * n.x + Ns.y * n.y + Ns.z * n.z);
    const depthW = smooth(-L.projectDepth, -0.7 * L.projectDepth, along) * (1 - smooth(0.6 * L.projectUp, L.projectUp, along));
    const bowl = (1 - x * x) ** 2;
    // The folds (a ripple of crumpleFold either way) as the shader has them, at their deepest.
    const k = Math.min(d * L.crumpleGain, L.crumpleMax) * bowl * (1 + L.crumpleFold) * facing * depthW;
    out.x -= n.x * k; out.y -= n.y * k; out.z -= n.z * k;
  }
  return out;
}

/**
 * D3: whether any mark of a dent's could change the look at P (its dish, creases, chips, the peel round a
 * crumpled one, the waves of a failing structure with oilLocal): only within dentReach of the dent in its plane.
 * The shader's gate (render/damageskin.ts markLook's `inReach` and the local waves); keep the two the same.
 */
export function dentTouches(P: V3, m: Pick<Mark, 'kind' | 'at' | 'n' | 'size'>, L: DamageLook = DAMAGE_LOOK): boolean {
  return m.kind === 'dent' && planeOf(P, m).r < dentReach(m.size, L);
}

/**
 * The shader's gates for a mark at a fragment (render/damageskin.ts markLook: keep the two the same): the
 * fragment at P (her axes, m) with surface normal Ns takes a mark at `at` with normal n by this weight,
 * 0..1 (facing the mark, within the projection's depth below or above its point, near enough in its plane).
 */
export function markGate(P: { x: number; y: number; z: number }, Ns: { x: number; y: number; z: number }, m: Pick<Mark, 'kind' | 'at' | 'n' | 'size'>, L: DamageLook = DAMAGE_LOOK): number {
  const nl = Math.hypot(m.n.x, m.n.y, m.n.z) || 1, n = { x: m.n.x / nl, y: m.n.y / nl, z: m.n.z / nl };
  const rx = P.x - m.at.x, ry = P.y - m.at.y, rz = P.z - m.at.z;
  const along = rx * n.x + ry * n.y + rz * n.z;
  const r = Math.sqrt(Math.max(0, rx * rx + ry * ry + rz * rz - along * along));
  const facing = smooth(L.facing, L.facing + 0.25, Ns.x * n.x + Ns.y * n.y + Ns.z * n.z);
  const depthW = smooth(-L.projectDepth, -0.7 * L.projectDepth, along) * (1 - smooth(0.6 * L.projectUp, L.projectUp, along));
  const near = m.kind === 'cut' || m.kind === 'heat' || r < nearGate(m.size);
  return near ? facing * depthW : 0;
}

/** Which marks win a bucket's slots when more than SLOTS reach it. */
const RANK: Readonly<Record<MarkKind, number>> = { gone: 7, hole: 6, cut: 6, patch: 5, dent: 4, pits: 3, scorch: 2, heat: 1 };

/** Whether a mark is on radiator panels the shader draws by cell (moved onto the model's panels). */
export const onPanels = (m: Mark, rad: RadiatorSpan | null): boolean => !!rad && rad.wings.length > 0 && m.kind === 'gone' && m.part === 'radiators';

export interface Packed {
  /** Marks written. */
  count: number;
  /** A mark glows now: the row must be packed again next frame (it cools). */
  hot: boolean;
  /** A patch is weathering (packed again now and then). */
  patches: boolean;
  /** Dents deep enough to crumple the hull (D3). */
  deep: number;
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
  let hot = false, patches = false, deep = 0;
  // Each mark's reach along her axis.
  const lo = new Float64Array(count), hi = new Float64Array(count);
  let x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < count; i++) {
    const m = list[i], o = i * MARK_TEXELS * 4;
    if (out[o + 12] > 0) hot = true;
    if (m.kind === 'patch') patches = true;
    if (m.kind === 'dent' && (m.depth ?? 0) > L.crumpleFrom) deep++;
    if (onPanels(m, rad)) {
      // A missing panel: its cell on its wing (sim/debris.ts panelCell).
      const p = panelCell(rad!, m.cell ?? 0)!;
      out[o] = p.xc; out[o + 1] = p.wing; out[o + 2] = p.sc; out[o + 3] = p.cw;
      out[o + 8] = p.xc; out[o + 9] = p.ch; out[o + 10] = rad!.wings[p.wing].thick;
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
  const panels = !!rad && rad.wings.length > 0;
  out[e + 4] = rad ? rad.x0 : 0; out[e + 5] = rad ? rad.x1 : 0; out[e + 6] = rad ? rad.cells : 0; out[e + 7] = panels ? 1 : 0;
  out[e + 8] = deep; out[e + 9] = rad ? Math.min(2, rad.wings.length) : 0;
  for (let k = 0; k < 2; k++) {
    const w = rad?.wings[k];
    if (w) out.set([w.ry, w.rz, w.dy, w.dz], e + 12 + 4 * k);
  }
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
  return { count, hot, patches, deep };
}

/**
 * D2: how much of a radiator surface at P (her axes, m) is cut away by a 'gone' radiator mark: the cell's
 * panel on its wing (sim/debris.ts panelCell), within the wing's thickness of its plane. The shader's test
 * (render/damageskin.ts panelRect, used by the mask and the D1 look; keep them the same). The shader discards over 0.5.
 */
export function panelCut(P: { x: number; y: number; z: number }, m: Pick<Mark, 'kind' | 'part' | 'cell'>, rad: RadiatorSpan | null): number {
  if (!rad || m.kind !== 'gone' || m.part !== 'radiators') return 0;
  const c = panelCell(rad, m.cell ?? 0);
  if (!c) return 0;
  const w = rad.wings[c.wing];
  const dy = P.y - w.ry, dz = P.z - w.rz;
  const sv = dy * w.dy + dz * w.dz, across = Math.abs(dy * w.dz - dz * w.dy);
  const inX = 1 - smooth(0.49 * c.cw, 0.5 * c.cw, Math.abs(P.x - c.xc));
  const inS = 1 - smooth(0.49 * c.ch, 0.5 * c.ch, Math.abs(sv - c.sc));
  return inX * inS * (across < w.thick ? 1 : 0);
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
