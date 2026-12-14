// The hoy's clamp legs closing onto a rock: where each foot goes and how the
// leg bends to put it there. Pure maths, ship axes (x forward, y port, z up),
// metres from her origin; render/ships/tug.ts draws the result.
//
// Each of her six legs hangs from the grapple ring on a shoulder hinge, has an
// elbow hinge, a three-stage telescoping forearm and a pad on a ball wrist. The
// two hinges turn about the ring's tangent, so a leg moves in its own plane
// (her axis and the leg's radial direction). A central probe runs out of the
// docking port along her axis to the rock.
//
// The rock is any star-shaped body given by its centre and a surface radius
// per direction (for a lumpy rock: sim/rockground.ts, the drawn mesh itself).
// For each leg we walk along the rock's outline in the leg's plane, out from
// where the probe touches, until either
// - the outline is RHO_PREF out from her axis (a big rock, nearly flat under
//   her: the feet press down just outside the ring), or
// - the surface there faces WRAP past side-on (a small rock: the feet reach
//   round below its widest point, like a hand round a ball).
// Then, from there back towards the probe, the first point the leg can reach
// with its pad flat on the surface and no part of it inside the rock is its
// foot. The pad's face centre is put exactly on the surface; the leg is solved
// for the wrist (two-link with a telescoping second link, both knee choices,
// the one that turns the wrist least wins).
import type { Vec3 } from './kepler';
import { TUG_LAYOUT } from './tug';

/** A clamp rig's figures, metres (see HOY_LEGS). */
export interface LegRig {
  shoulderX: number; ringRadius: number; upper: number; fore: number; extMax: number;
  padFace: number; padHalf: readonly [number, number]; azimuths: readonly number[]; probeX: number; probeMax: number;
}

/** The hoy's clamp gear, metres. */
export const HOY_LEGS: LegRig = {
  /** Shoulder hinges: x along her axis, distance out from it. */
  shoulderX: 15.75,
  ringRadius: TUG_LAYOUT.ringRadius,
  /** Upper arm (shoulder to elbow) and forearm sleeve (elbow to wrist, stages in), m. */
  upper: 3.4,
  fore: 3.0,
  /** Most the three forearm stages run out together, m (each up to a third of it). */
  extMax: 7.5,
  /** Wrist pivot to the pad's face, m; the pad's half-sizes across its face (along the leg plane, along the ring). */
  padFace: 0.32,
  padHalf: [0.55, 0.62],
  /** Bearing of each leg round her axis from +y towards +z, rad. */
  azimuths: Array.from({ length: 6 }, (_, n) => (n * Math.PI) / 3 + Math.PI / 6),
  /** The probe: its plate's face when in, x m; how far it runs out. */
  probeX: TUG_LAYOUT.port.pos.x + 0.15,
  probeMax: 6.5,
};

/** A rock in ship axes: its centre, its surface radius along a unit direction from the centre, and a radius nothing of it lies beyond. */
export interface RockSurface {
  centre: Vec3;
  radiusAt(dir: Vec3): number;
  bound: number;
}

/** One leg's pose, everything resolved: shoulder, elbow, the forearm's end, the wrist pivot and the pad's axes (x into the face's push, y across in the leg plane, z along the ring). */
export interface LegPoints {
  shoulder: number;
  elbow: number;
  ext: number;
  S: Vec3;
  E: Vec3;
  W: Vec3;
  wrist: Vec3;
  padX: Vec3;
  padY: Vec3;
  padZ: Vec3;
}

export interface LegSolve {
  /** Pad on the surface; null if no foothold was found (the leg closes to a fist in front of the rock). */
  contact: LegPoints | null;
  /** The same foothold with the pad held HOVER off it (the leg's last move is straight in). */
  hover: LegPoints | null;
  foot: Vec3 | null;
  normal: Vec3 | null;
  /** Whether the foot is round past the rock's widest point (wrapped), or pressing down (flat). */
  kind: 'wrap' | 'flat' | 'side' | null;
}

export interface ClampSolve {
  legs: LegSolve[];
  /** How far the probe runs out, m, and where its plate touches (null if the rock is not on her axis within reach). */
  probe: number;
  tip: Vec3 | null;
}

const RHO_PREF = 6.2, RHO_MIN = 1.2, WRAP = (35 * Math.PI) / 180, STEP = 0.15;
const HOVER = 1.2, ARM_CLEAR = 0.28, PAD_SINK = 0.1, WRIST_MAX = (75 * Math.PI) / 180;
const SHOULDER_LIM = [-1.1, 2.0], ELBOW_LIM = [-2.7, 0.9];

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => v(a.x + b.x * k, a.y + b.y * k, a.z + b.z * k);
const sub = (a: Vec3, b: Vec3): Vec3 => v(a.x - b.x, a.y - b.y, a.z - b.z);
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3): Vec3 => { const l = len(a) || 1; return v(a.x / l, a.y / l, a.z / l); };
const E1 = v(1, 0, 0);

/** The leg's plane: e2 its radial direction, t the ring's tangent (the hinges' axis). */
export function legAxes(rig: LegRig, i: number): { e2: Vec3; t: Vec3 } {
  const a = rig.azimuths[i];
  return { e2: v(0, Math.cos(a), Math.sin(a)), t: v(0, -Math.sin(a), Math.cos(a)) };
}

/** A leg at hinge angles (rad: 0 straight forward, + outward) and forearm run-out, its pad straight on the forearm. */
export function resolveLeg(rig: LegRig, i: number, shoulder: number, elbow: number, ext: number): LegPoints {
  const { e2, t } = legAxes(rig, i);
  const S = add(v(rig.shoulderX, 0, 0), e2, rig.ringRadius);
  const at = (th: number) => add(v(Math.cos(th), 0, 0), e2, Math.sin(th));
  const E = add(S, at(shoulder), rig.upper);
  const u = at(shoulder + elbow);
  const W = add(E, u, rig.fore + ext);
  const y = add(v(-Math.sin(shoulder + elbow), 0, 0), e2, Math.cos(shoulder + elbow));
  return { shoulder, elbow, ext, S, E, W, wrist: W, padX: u, padY: y, padZ: t };
}

/** Height of a point over the rock's surface along the line from its centre, m (negative inside). */
export function gapOf(rock: RockSurface, p: Vec3): number {
  const d = sub(p, rock.centre), l = len(d);
  if (l < 1e-9) return -rock.radiusAt(v(1, 0, 0));
  return l - rock.radiusAt(v(d.x / l, d.y / l, d.z / l));
}

/** The outward normal of the surface at a surface point, from the radius function over a ~0.25 m baseline. */
export function normalAt(rock: RockSurface, p: Vec3): Vec3 {
  const d = unit(sub(p, rock.centre));
  let t1 = cross(d, Math.abs(d.x) < 0.9 ? E1 : v(0, 1, 0));
  t1 = unit(t1);
  const t2 = cross(d, t1);
  const r0 = Math.max(0.5, len(sub(p, rock.centre)));
  const h = 0.25 / r0;
  const P = (k1: number, k2: number) => {
    const dd = unit(add(add(d, t1, k1), t2, k2));
    return add(rock.centre, dd, rock.radiusAt(dd));
  };
  const a = sub(P(h, 0), P(-h, 0)), b = sub(P(0, h), P(0, -h));
  let n = unit(cross(a, b));
  if (!Number.isFinite(n.x)) return d;
  if (dot(n, d) < 0) n = v(-n.x, -n.y, -n.z);
  return n;
}

/** Where the ray from `o` along unit `d` first meets the surface, as distance (o must be inside); null if not within `max`. */
function rayOut(rock: RockSurface, o: Vec3, d: Vec3, max: number): number | null {
  if (gapOf(rock, add(o, d, max)) < 0) return null;
  let lo = 0, hi = max;
  for (let k = 0; k < 44; k++) {
    const m = (lo + hi) / 2;
    if (gapOf(rock, add(o, d, m)) < 0) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

/** The probe: from its plate's rest point along her axis to the surface. */
function probeOf(rig: LegRig, rock: RockSurface): { e: number; tip: Vec3 | null } {
  const o = v(rig.probeX, 0, 0);
  if (gapOf(rock, o) <= 0) return { e: 0, tip: o };
  let lo = 0, hi = rig.probeMax;
  if (gapOf(rock, add(o, E1, hi)) > 0) return { e: 0, tip: null };
  for (let k = 0; k < 44; k++) {
    const m = (lo + hi) / 2;
    if (gapOf(rock, add(o, E1, m)) > 0) lo = m; else hi = m;
  }
  const e = (lo + hi) / 2;
  return { e, tip: add(o, E1, e) };
}

/** Pad axes pressing flat on a surface whose outward normal is n, its z kept along the ring's tangent t. */
function padOn(n: Vec3, t: Vec3): { x: Vec3; y: Vec3; z: Vec3 } {
  const x = v(-n.x, -n.y, -n.z);
  let z = add(t, x, -dot(t, x));
  if (len(z) < 1e-6) z = cross(x, v(0, 1, 0));
  z = unit(z);
  return { x, y: cross(z, x), z };
}

/** The lowest height over the surface of anything of the leg (arm sampled every 0.2 m; the forearm's last 0.4 m, by the wrist, is left to the pad check). */
export function armClearance(rig: LegRig, rock: RockSurface, p: LegPoints): number {
  let lo = Infinity;
  const seg = (a: Vec3, b: Vec3, trim: number) => {
    const L = len(sub(b, a)), n = Math.max(2, Math.ceil(L / 0.2));
    for (let k = 0; k <= n; k++) {
      const s = (k / n) * Math.max(0, L - trim);
      lo = Math.min(lo, gapOf(rock, add(a, unit(sub(b, a)), s)));
    }
  };
  seg(p.S, p.E, 0);
  seg(p.E, p.W, rig.padFace + 0.08);
  return lo;
}

/** The pad's face: height of its centre over the surface, and the lowest and highest of its four corners. */
export function padGaps(rig: LegRig, rock: RockSurface, p: LegPoints): { centre: number; low: number; high: number } {
  const c = add(p.wrist, p.padX, rig.padFace);
  let low = Infinity, high = -Infinity;
  for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const q = add(add(c, p.padY, a * rig.padHalf[0]), p.padZ, b * rig.padHalf[1]);
    const g = gapOf(rock, q);
    low = Math.min(low, g);
    high = Math.max(high, g);
  }
  return { centre: gapOf(rock, c), low, high };
}

/**
 * Solve leg i to put its wrist at `wrist` (pad axes given), if it can: every run-out, both knees, within the hinge
 * limits and the wrist's turn, no part of the leg within ARM_CLEAR of the rock. The least wrist turn wins.
 */
function reachFor(rig: LegRig, i: number, rock: RockSurface, wrist: Vec3, pad: { x: Vec3; y: Vec3; z: Vec3 }, checkPad: boolean): LegPoints | null {
  const { e2 } = legAxes(rig, i);
  const Sa = rig.shoulderX, Sb = rig.ringRadius;
  const wa = wrist.x, wb = dot(wrist, e2);
  const dx = wa - Sa, dy = wb - Sb, d = Math.hypot(dx, dy);
  let best: LegPoints | null = null, bestCost = Infinity;
  const steps = 25;
  for (let k = 0; k <= steps; k++) {
    const ext = (k / steps) * rig.extMax, L = rig.fore + ext;
    if (d > L + rig.upper - 1e-6 || d < Math.abs(L - rig.upper) + 1e-6) continue;
    const a = (rig.upper * rig.upper - L * L + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, rig.upper * rig.upper - a * a));
    for (const side of [1, -1]) {
      const ea = Sa + (a * dx) / d - (side * h * dy) / d, eb = Sb + (a * dy) / d + (side * h * dx) / d;
      if (eb < 0.5) continue;
      const shoulder = Math.atan2(eb - Sb, ea - Sa);
      let elbow = Math.atan2(wb - eb, wa - ea) - shoulder;
      while (elbow > Math.PI) elbow -= 2 * Math.PI;
      while (elbow < -Math.PI) elbow += 2 * Math.PI;
      if (shoulder < SHOULDER_LIM[0] || shoulder > SHOULDER_LIM[1] || elbow < ELBOW_LIM[0] || elbow > ELBOW_LIM[1]) continue;
      const p = resolveLeg(rig, i, shoulder, elbow, ext);
      const turn = Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(p.W, p.E)), pad.x))));
      if (turn > WRIST_MAX) continue;
      const cost = turn + (0.15 * ext) / rig.extMax;
      if (cost >= bestCost) continue;
      const q: LegPoints = { ...p, wrist, padX: pad.x, padY: pad.y, padZ: pad.z };
      if (armClearance(rig, rock, q) < ARM_CLEAR) continue;
      if (checkPad && padGaps(rig, rock, q).low < -PAD_SINK) continue;
      best = q;
      bestCost = cost;
    }
  }
  return best;
}

/** Where the six feet go on this rock, and the leg poses that put them there. */
export function solveClamp(rig: LegRig, rock: RockSurface): ClampSolve {
  const probe = probeOf(rig, rock);
  const legs: LegSolve[] = [];
  for (let i = 0; i < rig.azimuths.length; i++) legs.push(solveLeg(rig, rock, i, probe.tip));
  return { legs, probe: probe.e, tip: probe.tip };
}

function solveLeg(rig: LegRig, rock: RockSurface, i: number, tip: Vec3 | null): LegSolve {
  const none: LegSolve = { contact: null, hover: null, foot: null, normal: null, kind: null };
  const { e2, t } = legAxes(rig, i);
  const C = rock.centre;
  const off = dot(C, t);
  const Cp = add(C, t, -off); // the centre brought into the leg's plane
  if (gapOf(rock, Cp) >= 0) return none; // the plane misses the rock
  const dirOf = (phi: number) => add(v(-Math.cos(phi), 0, 0), e2, Math.sin(phi));
  const T = tip ?? add(C, v(-1, 0, 0), rock.radiusAt(v(-1, 0, 0)));
  const rel = sub(T, Cp);
  const phi0 = Math.atan2(dot(rel, e2), -rel.x);
  const max = rock.bound + Math.abs(off) + 1;
  const samples: { p: Vec3; n: Vec3; b: number; kind: 'wrap' | 'flat' | 'side' }[] = [];
  let phi = phi0;
  for (let k = 0; k < 600 && phi - phi0 < Math.PI; k++) {
    const s = rayOut(rock, Cp, dirOf(phi), max);
    if (s === null) break;
    const p = add(Cp, dirOf(phi), s);
    const n = normalAt(rock, p);
    const b = dot(p, e2);
    const kind = dot(n, E1) > 0.05 ? 'wrap' : b >= RHO_PREF - 0.5 ? 'flat' : 'side';
    samples.push({ p, n, b, kind });
    if (b >= RHO_PREF || dot(n, E1) >= Math.sin(WRAP)) break;
    phi += STEP / Math.max(0.5, s);
  }
  // From the goal back towards the probe: the first foothold the leg can take.
  for (let k = samples.length - 1; k >= 0; k--) {
    const f = samples[k];
    if (f.b < RHO_MIN) continue;
    const pad = padOn(f.n, t);
    const contact = reachFor(rig, i, rock, add(f.p, f.n, rig.padFace), pad, true);
    if (!contact) continue;
    const hover = reachFor(rig, i, rock, add(f.p, f.n, rig.padFace + HOVER), pad, false) ?? contact;
    return { contact, hover, foot: f.p, normal: f.n, kind: f.kind };
  }
  return none;
}
