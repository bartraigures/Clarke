// Loose boulders in the world: the hoy's (tug's) work (docs/mining.md stage 2).
//
// Where they are. Each of six small asteroids (Bennu, Apophis, Eros, Ida,
// Gaspra, Psyche) trails a field of boulders: debris it has shed (spin-up
// shedding and impacts), each on its own heliocentric Kepler orbit with
// exactly the parent's period. Two orbits with one period come back to the
// same places every period, so a boulder never drifts away from its field: seen
// from the parent it loops on a closed path (the relative motion of the
// two-body problem with equal periods is periodic). The fields lie outside
// the parent's Hill sphere (from twice its radius out), where the Sun's pull
// governs and the parent's own gravity is left out: at those distances it is a
// small perturbation that would only reshape the loops over many orbits.
//
// What they are. Size, density, composition and spin come from tug.ts
// (makeBoulder): sizes 4 to 40 m on a steep power law (cumulative N(>D) ~
// D^-2.2: most are small), the parent's rock type, spins log-normal round 20
// minutes. Every boulder here turns steadily about one fixed axis: the game's
// bodies cannot tumble (tug.ts models tumblers; they are left out of the
// fields, stated simplification).
//
// Cost. The catalogue is plain data (240 boulders). Only those near the
// ship become Bodies in the System (main.ts materialises the nearest dozen,
// the target, the one she is clamped to and any that have been moved), so
// the System, labels and models carry a dozen or so, not hundreds. `near`
// prunes whole fields by their parent's distance before placing any boulder.
//
// Frames. A boulder is a Body with `frame` set (sol.ts): a 5 km working
// frame in place of its Laplace sphere (metres, for a 1,000 t rock), entered
// only on request, when the grapple's pilot takes her in to clamp on, never by
// a coasting or thrusting ship passing by (ship.ts findEvent and rehome skip
// it). Within 5 km the Sun's tide on her, relative to the rock, is under 1e-9
// m/s^2: under a centimetre over the hour a clamping approach takes.
//
// Getting there. `planHop`: a Lambert transfer from where she is to a berth a
// few hundred metres behind the boulder on its own orbit, two burns, the
// flight time chosen for the least Δv plus 10 m/s an hour (the Packet and the
// hoy both have Δv to spare: hours are worth more than metres a second); then
// Ship.holdStation keeps her there, as at a station.
import { elementsFromState, period, stateAt, vec3, type Elements, type Vec3 } from './kepler';
import { lambert } from './lambert';
import { nodeFromDeltaV, type ManeuverNode } from './ship';
import type { BodyDef } from './sol';
import type { Body } from './system';
import { BOULDER_COLOR, DENSITY, makeBoulder, SUN_MU, type Boulder, type BoulderType } from './tug';

const G = 6.674e-11;
const TAU = 2 * Math.PI;
const D2R = Math.PI / 180;

/** Radius of a boulder's working frame, m (see Frames above). */
export const BOULDER_FRAME = 5000;
/** Sizes, m, and the slope of the cumulative size law. */
export const FIELD_SIZES: [number, number] = [4, 40];
export const FIELD_SLOPE = 2.2;

export interface FieldSpec {
  /** The asteroid the field trails. */
  parent: string;
  /** How many boulders. */
  count: number;
  /** Along its orbit, the field spans this far beyond its inner edge, m. */
  span: number;
  /** Most the loops reach out of the orbit (radially) and across it, m. */
  radial: number;
  cross: number;
}

/** The fields. Rock types are the parent's (Vesta-like basalt counts as stony). */
export const FIELDS: FieldSpec[] = [
  { parent: 'bennu', count: 40, span: 600e3, radial: 80e3, cross: 50e3 },
  { parent: 'apophis', count: 40, span: 600e3, radial: 80e3, cross: 50e3 },
  { parent: 'eros', count: 40, span: 800e3, radial: 100e3, cross: 60e3 },
  { parent: 'ida', count: 40, span: 800e3, radial: 100e3, cross: 60e3 },
  { parent: 'gaspra', count: 40, span: 800e3, radial: 100e3, cross: 60e3 },
  { parent: 'psyche', count: 40, span: 2000e3, radial: 200e3, cross: 120e3 },
];

export interface FieldBoulder {
  /** As a body: kind 'asteroid', parent 'sun', with `frame` set. */
  def: BodyDef;
  /** Its physical make-up (tug.ts): mass, composition, spin. */
  boulder: Boulder;
  /** The asteroid whose field it is in. */
  field: string;
  /** Index in the catalogue. */
  index: number;
}

export interface Field {
  spec: FieldSpec;
  parentDef: BodyDef;
  /** Hill radius of the parent at perihelion, m. */
  hill: number;
  /** Farthest any of its boulders gets from the parent, m. */
  extent: number;
  boulders: FieldBoulder[];
}

/** Small seeded generator (mulberry32) on a string. */
function rngOf(seed: string): () => number {
  let s = 2166136261;
  for (let k = 0; k < seed.length; k++) s = Math.imul(s ^ seed.charCodeAt(k), 16777619) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(TAU * r());

const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / (len(a) || 1));
const crossV = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/** The body definition of a boulder: spin axis as tilt and node (surface.ts bodyFrame), its working frame, its rock. */
export function boulderBodyDef(b: Boulder, rock: BoulderType, elements: Elements): BodyDef {
  const ax = b.spin.axis;
  return {
    id: b.id, name: b.name, kind: 'asteroid', parent: 'sun',
    mu: G * b.mass, radius: b.diameter / 2, color: BOULDER_COLOR[rock], rock,
    elements: { ...elements },
    tilt: Math.acos(Math.max(-1, Math.min(1, ax.z))) / D2R,
    node: Math.atan2(ax.x, -ax.y) / D2R,
    dayHours: b.spin.period / 3600,
    spin0: (b.spin.psi0 / D2R) % 360,
    frame: BOULDER_FRAME,
  };
}

/**
 * Build one field from its parent's definition (its own orbit, never a moved
 * one: the field is where the rock shed it). Deterministic: the same parent
 * and spec always give the same boulders.
 */
export function buildField(spec: FieldSpec, parentDef: BodyDef, first = 0): Field {
  const pe = parentDef.elements0 ?? parentDef.elements!;
  const muP = SUN_MU + parentDef.mu;
  const mP = parentDef.mu / G;
  const hill = pe.a * (1 - pe.e) * Math.cbrt(mP / (3 * (SUN_MU / G)));
  const inner = Math.max(2 * hill, 30e3);
  const t0 = pe.epoch;
  const rp = vec3(), vp = vec3();
  stateAt(pe, muP, t0, rp, vp);
  // The parent's local axes: radial out, along-track, orbit normal.
  const R = unit(rp), N = unit(crossV(rp, vp)), T = crossV(N, R);
  const n = TAU / period(pe.a, muP);
  const r = rngOf(`field:${spec.parent}`);
  const rock: BoulderType = parentDef.rock === 'C' ? 'C' : parentDef.rock === 'M' ? 'M' : 'S';
  const [d0, d1] = FIELD_SIZES, k = 1 - (d0 / d1) ** FIELD_SLOPE;
  const out: FieldBoulder[] = [];
  for (let j = 0; j < spec.count; j++) {
    const along = (r() < 0.5 ? -1 : 1) * (inner + spec.span * r());
    const x = spec.radial * (2 * r() - 1), z = spec.cross * (2 * r() - 1);
    // Ahead or behind on the parent's own path (its state that much earlier or later), then out of it and across.
    const ra = vec3(), va = vec3();
    stateAt(pe, muP, t0 + along / len(vp), ra, va);
    const Ra = unit(ra), Na = unit(crossV(ra, va));
    const pos = add(add(ra, mul(Ra, x)), mul(Na, z));
    // A small velocity offset of the size of the loops (n x distance), then the speed set for the parent's period.
    const dv = add(add(mul(R, n * spec.radial * 0.5 * (2 * r() - 1)), mul(T, n * spec.radial * 0.3 * (2 * r() - 1))), mul(N, n * spec.cross * 0.5 * (2 * r() - 1)));
    let vel = add(va, dv);
    const diameter = d0 * (1 - r() * k) ** (-1 / FIELD_SLOPE);
    let per = 1200 * 10 ** (0.55 * gauss(r));
    per = Math.min(30 * 3600, Math.max(60, per));
    const az = TAU * r(), cz = 2 * r() - 1, sz = Math.sqrt(1 - cz * cz);
    const tag = String(j + 1).padStart(2, '0');
    const proto = makeBoulder({
      id: `bd-${spec.parent}-${tag}`, name: `${parentDef.name} b${tag}`,
      orbit: 'belt', type: rock, diameter, period: per, tumbling: false,
      ratios: [0.65 + 0.3 * r(), 0.65 + 0.3 * r()],
      density: DENSITY[rock][0] + DENSITY[rock][1] * Math.max(-2, Math.min(2, gauss(r))),
      axis: vec3(sz * Math.cos(az), sz * Math.sin(az), cz),
      richness: [0.7 + 0.6 * r(), 0.85 + 0.3 * r(), 0.7 + 0.6 * r(), 0.5 + r()],
      elements: pe, // replaced below
    });
    // Exactly the parent's period: a = a_p (mu_b / mu_p)^(1/3); speed from vis-viva at this radius.
    const muB = SUN_MU + G * proto.mass;
    const aB = pe.a * Math.cbrt(muB / muP);
    const rm = len(pos);
    vel = mul(unit(vel), Math.sqrt(muB * (2 / rm - 1 / aB)));
    const el = elementsFromState(pos, vel, muB, t0);
    el.a = aB; // remove the last rounding from the period
    const boulder: Boulder = { ...proto, elements: el };
    out.push({ def: boulderBodyDef(boulder, rock, el), boulder, field: spec.parent, index: first + j });
  }
  // The field's reach from its parent, sampled over one period.
  let extent = 0;
  const a = vec3(), b = vec3();
  for (let s = 0; s < 16; s++) {
    const t = t0 + (s / 16) * TAU / n;
    stateAt(pe, muP, t, a);
    for (const fb of out) {
      stateAt(fb.def.elements!, SUN_MU + fb.def.mu, t, b);
      extent = Math.max(extent, len(sub(a, b)));
    }
  }
  return { spec, parentDef, hill, extent: extent * 1.1, boulders: out };
}

/** Every field, from the solar system's definitions. */
export class BoulderCatalogue {
  readonly fields: Field[] = [];
  readonly all: FieldBoulder[] = [];
  private readonly byId = new Map<string, FieldBoulder>();

  constructor(defs: readonly BodyDef[], specs: readonly FieldSpec[] = FIELDS) {
    for (const spec of specs) {
      const p = defs.find((d) => d.id === spec.parent);
      if (!p?.elements) continue;
      const f = buildField(spec, p, this.all.length);
      this.fields.push(f);
      for (const fb of f.boulders) {
        this.all.push(fb);
        this.byId.set(fb.def.id, fb);
      }
    }
  }

  get(id: string): FieldBoulder | undefined {
    return this.byId.get(id);
  }

  /**
   * The `n` boulders nearest heliocentric point `pos` at time t, within
   * `radius`, nearest first. `orbitOf` gives a boulder's orbit now (a moved
   * one's new heliocentric orbit, or where it is, heliocentric, if a push
   * has carried it round another body; null: its own; false: gone from the
   * world, sold or mined away). Whole fields are skipped by their parent's
   * distance; moved boulders are always looked at.
   */
  near(pos: Vec3, t: number, n: number, radius: number, orbitOf: (fb: FieldBoulder) => Elements | { pos: Vec3; vel: Vec3 } | null | false = () => null): { fb: FieldBoulder; pos: Vec3; vel: Vec3; distance: number }[] {
    const out: { fb: FieldBoulder; pos: Vec3; vel: Vec3; distance: number }[] = [];
    const pp = vec3();
    for (const f of this.fields) {
      const pe = f.parentDef.elements0 ?? f.parentDef.elements!;
      stateAt(pe, SUN_MU + f.parentDef.mu, t, pp);
      const skip = len(sub(pp, pos)) > f.extent + radius;
      for (const fb of f.boulders) {
        const moved = orbitOf(fb);
        if (moved === false || (skip && !moved)) continue;
        let p = vec3(), v = vec3();
        if (moved && 'pos' in moved) (p = { ...moved.pos }), (v = { ...moved.vel });
        else stateAt(moved ?? fb.def.elements!, SUN_MU + fb.def.mu, t, p, v);
        const d = len(sub(p, pos));
        if (d <= radius) out.push({ fb, pos: p, vel: v, distance: d });
      }
    }
    out.sort((a, b) => a.distance - b.distance);
    return out.slice(0, n);
  }
}

// ------------------------------------------------------------------ catching

/** The clamping pilot hovers this high over the site before coming down (surfacepilot.ts hoverPlan). */
const HOVER = 200;

/**
 * Can a ship with thrusters giving `rcs` m/s^2 and her pads `reach` m forward
 * of her origin follow this rock's turn down to it? Hovering over a site she
 * goes round with it: the centripetal push w^2 r at the hover point must be
 * within half her thrusters (the other half steers). Null if she can.
 */
export function spinRefusal(def: BodyDef, rcs: number, reach: number): string | null {
  if (!def.dayHours) return null;
  const w = TAU / (Math.abs(def.dayHours) * 3600);
  const r = def.radius * 1.3 + reach + HOVER;
  const need = w * w * r;
  if (need <= 0.5 * rcs) return null;
  const fastest = TAU / Math.sqrt((0.5 * rcs) / r);
  return `${def.name} turns once in ${fmtTime(TAU / w)}: hovering over it she would need ${need.toFixed(2)} m/s² from her thrusters just to go round with it (she has ${rcs.toFixed(2)}); she can follow a turn of ${fmtTime(fastest)} or slower`;
}

function fmtTime(s: number): string {
  return s < 120 ? `${s.toFixed(0)} s` : s < 7200 ? `${(s / 60).toFixed(0)} min` : `${(s / 3600).toFixed(1)} h`;
}

// ------------------------------------------------------------------ getting there

/** Where a ship holds beside a boulder: `behind` metres back along its own orbit (as Ship.holdStation). */
export function berthOf(target: Body, behind: number, t: number): { r: Vec3; v: Vec3 } {
  const e = target.def.elements!;
  const r = vec3(), v = vec3();
  stateAt({ ...e, M0: e.M0 - behind / e.a }, target.orbitMu, t, r, v);
  return { r, v };
}

/** Flight times tried for a hop, s. */
const HOP_TOFS = [600, 1200, 1800, 3600, 2, 3, 4, 6, 8, 12, 16, 24, 36, 48, 72, 120, 240, 480].map((x) => (x < 600 ? x * 3600 : x));
/** What an hour is worth against Δv, m/s. */
export const HOP_HOUR = 10;

export interface Hop {
  ok: boolean;
  reason: string;
  nodes: ManeuverNode[];
  /** Flight time, s, and the two burns' Δv, m/s. */
  tof: number;
  dv: number;
}

/**
 * Two burns from her orbit to a berth `behind` metres back along the target
 * boulder's orbit. The ship is round the target's parent (the Sun), or round
 * a small body that goes round it (an asteroid whose field it is): its own
 * gravity is left out of the transfer (a later hop puts right what it does).
 * `maxDv` caps the two burns together. The first burn is at t0 + lead.
 */
export function planHop(ship: { parent: Body; el: Elements }, target: Body, behind: number, t0: number, maxDv = Infinity, lead = 60): Hop {
  const S = target.parent!;
  const P = ship.parent;
  const no = (reason: string): Hop => ({ ok: false, reason, nodes: [], tof: 0, dv: 0 });
  if (P !== S && P.parent !== S) return no(`Too far: get clear of ${P.def.name} first (to ${S.def.name}'s neighbourhood)`);
  const mu = S.def.mu;
  const t1 = t0 + lead;
  const r1 = vec3(), v1 = vec3();
  stateAt(ship.el, P.def.mu, t1, r1, v1);
  const rRel = { ...r1 }, vRel = { ...v1 };
  if (P !== S) {
    const pr = vec3(), pv = vec3();
    stateAt(P.def.elements!, P.orbitMu, t1, pr, pv);
    r1.x += pr.x; r1.y += pr.y; r1.z += pr.z;
    v1.x += pv.x; v1.y += pv.y; v1.z += pv.z;
  }
  const h = unit(crossV(r1, v1));
  let best: { score: number; tof: number; dv1: Vec3; dv2: Vec3; t2: number; r2: Vec3; v2: Vec3 } | null = null;
  for (const tof of HOP_TOFS) {
    const t2 = t1 + tof;
    const g = berthOf(target, behind, t2);
    const L0 = lambert(r1, g.r, tof, mu, h);
    if (!L0) continue;
    const L = shoot(r1, L0.v1, g.r, t1, tof, mu);
    const dv1 = sub(L.v1, v1), dv2 = sub(g.v, L.v2);
    const dv = len(dv1) + len(dv2);
    if (!(dv <= maxDv)) continue;
    const score = dv + (HOP_HOUR * tof) / 3600;
    if (!best || score < best.score) best = { score, tof, dv1, dv2, t2, r2: g.r, v2: L.v2 };
  }
  if (!best) return no(maxDv < Infinity ? `No hop to ${target.def.name} within ${maxDv.toFixed(0)} m/s` : `No hop to ${target.def.name} found`);
  const nodes: ManeuverNode[] = [];
  if (len(best.dv1) > 1e-4) nodes.push(nodeFromDeltaV(rRel, vRel, best.dv1, t1));
  if (len(best.dv2) > 1e-4) nodes.push(nodeFromDeltaV(best.r2, best.v2, best.dv2, best.t2));
  return { ok: true, reason: '', nodes, tof: best.tof, dv: len(best.dv1) + len(best.dv2) };
}

/**
 * Lambert's answer polished by shooting: over a hop of hours against an orbit
 * of a year the universal-variable solution loses metres a second to
 * cancellation (f = 1 - y/r1 with y tiny against r1), hundreds of metres at
 * the far end. Newton steps on the start velocity, each flight flown on Kepler
 * rails, the Jacobian by differences, bring the miss under a centimetre.
 */
function shoot(r1: Vec3, v1: Vec3, r2: Vec3, t1: number, tof: number, mu: number): { v1: Vec3; v2: Vec3 } {
  const at = (v: Vec3) => {
    const p = vec3(), q = vec3();
    stateAt(elementsFromState(r1, v, mu, t1), mu, t1 + tof, p, q);
    return { p, q };
  };
  let v = { ...v1 };
  let s = at(v);
  for (let it = 0; it < 6; it++) {
    const miss = sub(r2, s.p);
    if (len(miss) < 0.005) break;
    const h = 1e-3;
    const cols = [vec3(h, 0, 0), vec3(0, h, 0), vec3(0, 0, h)].map((d) => mul(sub(at(add(v, d)).p, s.p), 1 / h));
    const dv = solve3(cols, miss);
    if (!dv) break;
    v = add(v, dv);
    s = at(v);
  }
  return { v1: v, v2: s.q };
}

/** Solve [c0 c1 c2] x = b (columns), or null if singular. */
function solve3(c: Vec3[], b: Vec3): Vec3 | null {
  const det = dot3(c[0], crossV(c[1], c[2]));
  if (!(Math.abs(det) > 1e-30)) return null;
  return vec3(dot3(b, crossV(c[1], c[2])) / det, dot3(c[0], crossV(b, c[2])) / det, dot3(c[0], crossV(c[1], b)) / det);
}
const dot3 = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

/** Her gap to the berth and speed against it, from her heliocentric state. */
export function berthGap(r: Vec3, v: Vec3, target: Body, behind: number, t: number): { gap: number; closing: number } {
  const g = berthOf(target, behind, t);
  return { gap: len(sub(r, g.r)), closing: len(sub(v, g.v)) };
}

// ------------------------------------------------------------------ figures

/** The ore in a boulder at the ore goods' base prices (trade.ts), credits: what a refinery might one day pay for it whole. */
export function oreValue(fb: FieldBoulder, basePrice: Record<'C' | 'S' | 'M', number>): number {
  return (fb.boulder.mass / 1000) * basePrice[fb.def.rock === 'C' ? 'C' : fb.def.rock === 'M' ? 'M' : 'S'];
}

/** The Δv a ship of `dryT` t (with what she carries), `propT` t of propellant at `ve` gets with a rock of `rockT` t clamped: the rocket equation. */
export const pairDeltaV = (dryT: number, propT: number, rockT: number, ve: number): number =>
  ve * Math.log((dryT + rockT + propT) / (dryT + rockT));

