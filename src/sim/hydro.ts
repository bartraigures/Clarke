// The smack in the water (docs/oceans.md stage O2): six degrees of freedom
// under an ice shell, headless. Pure functions and plain state; SI units.
//
//   Frame: a well's water frame, flat (curvature is a few metres over the
//   kilometres she works in): x east, y north, z up, metres from the shaft's
//   axis at the ice's underside (the well's foot). Her attitude q turns her
//   own axes (x forward, y to port, z up) into the frame's; v and w are her
//   velocity and turn rate in her own axes. The water is still.
//
//   Forces: weight at her centre of gravity; buoyancy rho(P) g V(P) shared
//   over her hull points, which sit BG over it (so she rights herself, and
//   less hard in weak gravity), each counting only what of it is under the
//   water's surface (in the moon-pool hall); drag along and across;
//   rotational drag; fins (bow planes, stern planes, rudders) whose lift
//   grows with the square of her speed; the pump-jet; tunnel and vertical
//   thrusters, weaker as she gathers way; added mass (Kirchhoff's equations
//   with a diagonal added mass, and a share of the Munk moment).
//
//   Ballast is pumped between grid steps (flooding in, or out against the
//   sea's pressure with the pump's power); hull compression differs from the
//   water's, so the neutral trim drifts with depth (neutralBallast).
//
//   Steps: RK4 on a fixed grid of STEP seconds of home time (multiples of
//   it), only whole steps: her state is the same at any warp for the same
//   controls (poseAt extrapolates to the frame's time for drawing). Warp in
//   water is capped at WATER_WARP_MAX.
//
//   Collisions: her hull as a string of spheres against the free water's
//   distance field (ice ceiling with keels and the station's melt dome, sea
//   floor, the shaft and its turning basin, the hall, the station's spheres):
//   pushed out, an impulse with little bounce, friction; damage by the
//   speed into the surface (1 m/s harmless, 3 m/s a few %, full speed wrecks).
import { vec3, type Vec3 } from './kepler';
import { qnormalize, qrotate, type Quat } from './quat';
import type { BodyDef, OceanRecord } from './sol';
import { BAR, columnPressure, floorRadius, waterDensity } from './ocean';
import { SMACK, smackFigures, waterCrush, waterCrushDamage, type WaterCrush } from './smack';
import { STATION, WELL, type Well } from './well';

/** Integration step, s (a power of two: grid times are exact in binary). */
export const STEP = 1 / 32;
/** Warp in water is capped here (docs/oceans.md 10.9). */
export const WATER_WARP_MAX = 100;

// ---------------------------------------------------------------- the water she is in

export interface WaterEnv {
  g: number;
  rec: Pick<OceanRecord, 'salinity' | 'rho'>;
  /** Height of the open water's surface (the moon-pool hall's), m, and the pressure on it, Pa. */
  topZ: number;
  topPa: number;
  /** Distance into free water from a point (east, north, up), m: positive in water or the hall's air, negative inside ice, rock or a station sphere. */
  free(x: number, y: number, z: number): number;
  ceilingAt(x: number, y: number): number;
  floorAt(x: number, y: number): number;
}

/** Pressure at height z in the frame, Pa (above the open water's surface: the hall's air). */
export const pressureAt = (env: WaterEnv, z: number): number => (z >= env.topZ ? env.topPa : columnPressure(env.rec, env.g, env.topPa, env.topZ - z));

const smooth = (a: number, b: number, x: number) => {
  const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** A seed from a string. */
function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * The water under a well: the ice's underside at z = 0 with keels a few
 * metres deep (seeded, smooth, level round the shaft's mouth) and the
 * station's melt dome over its spheres; the floor far below; the shaft
 * (WELL.bore) up to the turning basin, the basin up to the hall's water
 * surface, the hall's air above it; the station's spheres as solid.
 */
export function wellWater(w: Well, def: BodyDef): WaterEnv {
  const rec = w.record;
  const topZ = w.shell - w.waterline;
  const basinBottom = topZ - WELL.basin.depth;
  const roof = topZ + WELL.hall.headroom;
  const quayZ = topZ + WELL.quay;
  const rb = w.bore / 2, rBasin = WELL.basin.radius;
  const depth = def.radius - w.shell - floorRadius(rec, def.radius);
  const s = seedOf(w.id), ph = [0, 1, 2, 3, 4, 5].map((k) => (((s >>> (k * 5)) & 1023) / 1024) * 2 * Math.PI);
  const sc = w.station.spheres[(w.station.spheres.length - 1) >> 1];
  const solid = w.station.spheres.map((p) => ({ x: p.east, y: p.north, z: -(p.depth - w.shell), r: p.r + w.station.wall }));
  const dome = STATION.dome;
  let parts: ReturnType<typeof stationSolids> | null = null;
  const ceilingAt = (x: number, y: number): number => {
    const r = Math.hypot(x, y);
    // Keels hanging down (negative), eased to level ground within 60 m of the shaft.
    const keel = -Math.max(0, 4 * Math.sin(x / 37 + ph[0]) * Math.sin(y / 53 + ph[1]) + 2.5 * Math.sin((x + y) / 19 + ph[2]) + 1.5 * Math.sin((x - 2 * y) / 11 + ph[3]));
    const dr = Math.hypot(x - sc.east, y - sc.north);
    const melt = dr < dome.radius ? dome.height * (1 - (dr / dome.radius) ** 2) : 0;
    return keel * smooth(20, 60, r) * smooth(dome.radius * 0.6, dome.radius * 1.2, dr) + melt;
  };
  const floorAt = (x: number, y: number): number => -depth + 30 * Math.sin(x / 210 + ph[4]) * Math.sin(y / 170 + ph[5]);
  const free = (x: number, y: number, z: number): number => {
    const r = Math.hypot(x, y);
    const ocean = Math.min(ceilingAt(x, y) - z, z - floorAt(x, y));
    // (The shaft runs on up inside the basin: capped at the basin's floor, max() would put a false lid where they meet.)
    const shaft = Math.min(rb - r, roof - z);
    const basin = Math.min(rBasin - r, roof - z, z - basinBottom);
    const hall = Math.min(WELL.hall.length / 2 - Math.abs(x), WELL.hall.width / 2 - Math.abs(y), roof - z, z - quayZ);
    let f = Math.max(ocean, shaft, basin, hall);
    for (const p of solid) f = Math.min(f, Math.hypot(x - p.x, y - p.y, z - p.z) - p.r);
    parts ??= stationSolids(
      solid.map((p) => ({ east: p.x, north: p.y, z: p.z, r: p.r })),
      w.station.collars.map((c) => ({ east: c.east, north: c.north, z: -(c.depth - w.shell) })),
      ceilingAt,
    );
    return Math.min(f, parts(x, y, z, f));
  };
  return { g: w.g, rec, topZ, topPa: w.hallPa, free, ceilingAt, floorAt };
}

// ---------------------------------------------------------------- what hangs on the station's spheres

const segDist = (x: number, y: number, z: number, a: Vec3, b: Vec3): number => {
  const bx = b.x - a.x, by = b.y - a.y, bz = b.z - a.z, px = x - a.x, py = y - a.y, pz = z - a.z;
  const t = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz || 1)));
  return Math.hypot(px - bx * t, py - by * t, pz - bz * t);
};
/** Signed distance to an axis-aligned box (centre, half sizes). */
const boxDist = (x: number, y: number, z: number, c: Vec3, h: Vec3): number => {
  const qx = Math.abs(x - c.x) - h.x, qy = Math.abs(y - c.y) - h.y, qz = Math.abs(z - c.z) - h.z;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);
};
/** Signed distance to an upright cylinder (axis at x, y; radius r; z0..z1). */
const cylDist = (x: number, y: number, z: number, cx: number, cy: number, r: number, z0: number, z1: number): number => {
  const dr = Math.hypot(x - cx, y - cy) - r, dz = Math.max(z0 - z, z - z1);
  return Math.hypot(Math.max(dr, 0), Math.max(dz, 0)) + Math.min(Math.max(dr, dz), 0);
};

/**
 * The station's hardware outside its spheres as simple solids (STATION.shape;
 * render/ocean/station.ts draws the same figures): the modules between the
 * spheres (capsules centre to centre), the tanks and bottle racks under them,
 * the ring catwalks and south walks, the legs up into the ice, the flood
 * arrays under the spheres, the collars (trunk, flange, the throat left open
 * so her lock can rise into it) and the hub's trunk. Returns the distance
 * from a point to the nearest (m, negative inside); `skip` lets a caller who
 * already has something nearer pass (a bound round all of them first).
 */
export function stationSolids(
  spheres: { east: number; north: number; z: number; r: number }[],
  collars: { east: number; north: number; z: number }[],
  ceilingAt: (x: number, y: number) => number,
): (x: number, y: number, z: number, skip?: number) => number {
  const S = STATION.shape;
  const fns: ((x: number, y: number, z: number) => number)[] = [];
  if (!spheres.length) return () => Infinity;
  const hub = spheres.reduce((b, s, i) => (Math.abs(s.east) < Math.abs(spheres[b].east) ? i : b), 0);
  let lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  const grow = (p: Vec3, m: number) => {
    lo = { x: Math.min(lo.x, p.x - m), y: Math.min(lo.y, p.y - m), z: Math.min(lo.z, p.z - m) };
    hi = { x: Math.max(hi.x, p.x + m), y: Math.max(hi.y, p.y + m), z: Math.max(hi.z, p.z + m) };
  };
  const capsule = (a: Vec3, b: Vec3, R: number) => { grow(a, R); grow(b, R); fns.push((x, y, z) => segDist(x, y, z, a, b) - R); };
  const block = (c: Vec3, h: Vec3) => { grow(c, Math.max(h.x, h.y, h.z) * 1.8); fns.push((x, y, z) => boxDist(x, y, z, c, h)); };
  spheres.forEach((s, i) => {
    const c = vec3(s.east, s.north, s.z), r = s.r, next = spheres[i + 1];
    const dz = S.deck * r, zc = c.z + dz, ro = Math.sqrt(r * r - dz * dz) - 0.1 + S.deckW;
    grow(c, ro + 1);
    fns.push((x, y, z) => cylDist(x, y, z, c.x, c.y, ro, zc - 0.2, zc + 1.1)); // the ring catwalk
    block(vec3(c.x, c.y - 2.2, c.z - r - 1.6), vec3(1.4, 0.8, 0.45)); // the flood array
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const n = Math.hypot(0.55, 0.55, 0.63), a = vec3(c.x + (dx * 0.55 * (r + 0.1)) / n, c.y + (dy * 0.55 * (r + 0.1)) / n, c.z + (0.63 * (r + 0.1)) / n);
      const tx = c.x + dx * S.legOut[0], ty = c.y + dy * S.legOut[1];
      capsule(a, vec3(tx, ty, ceilingAt(tx, ty) + 1.2), S.legR);
    }
    if (next) {
      const L = next.east - c.x;
      capsule(c, vec3(next.east, next.north, next.z), S.module);
      const xa = c.x + ro - 0.4, xb = c.x + L - ro + 0.4;
      block(vec3((xa + xb) / 2, c.y - S.module - S.walkOut, zc + 0.45), vec3((xb - xa) / 2, 0.65, 0.65)); // the south walk
      const tx = c.x + L / 2;
      if (i % 2 === 0) {
        const tL = Math.min(8, L - 2 * r - 6), tz = c.z - S.module - 1.7;
        capsule(vec3(tx - tL / 2 + 1.2, c.y + 0.6, tz), vec3(tx + tL / 2 - 1.2, c.y + 0.6, tz), 1.2); // the tank
      } else {
        const tz = c.z - S.module - 0.4;
        block(vec3(tx, c.y, tz - 1.35), vec3(2.1, 0.95, 1.45)); // the bottle rack
      }
    }
    if (i === 0) capsule(c, vec3(c.x - r - 1.75, c.y, c.z), 0.95); // end booms
    if (i === spheres.length - 1) capsule(c, vec3(c.x + r + 1.75, c.y, c.z), 0.95);
    if (i === hub) capsule(c, vec3(c.x, c.y, ceilingAt(c.x, c.y) + 3), 2.0); // the hub's trunk up into the ice
  });
  for (const k of collars) {
    const m = k.z, at = spheres.find((s) => Math.hypot(s.east - k.east, s.north - k.north) < 1);
    const top = at ? at.z : m + S.collarH + 1;
    grow(vec3(k.east, k.north, m), S.collarR + 1);
    grow(vec3(k.east, k.north, top), S.collarR + 1);
    fns.push((x, y, z) => cylDist(x, y, z, k.east, k.north, S.trunk, m + S.throatH, top)); // the trunk
    // The flange, its throat open from below up to the hatch.
    fns.push((x, y, z) => Math.max(cylDist(x, y, z, k.east, k.north, S.collarR, m, m + S.collarH), -cylDist(x, y, z, k.east, k.north, S.throatR, m - 1, m + S.throatH)));
  }
  const bc = vec3((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2), bh = vec3((hi.x - lo.x) / 2, (hi.y - lo.y) / 2, (hi.z - lo.z) / 2);
  return (x, y, z, skip = Infinity) => {
    let f = boxDist(x, y, z, bc, bh);
    if (f >= skip) return f;
    f = Infinity;
    for (const g of fns) f = Math.min(f, g(x, y, z));
    return f;
  };
}

// ---------------------------------------------------------------- her state

export type HullPart = 'bow' | 'hull' | 'planes' | 'pumpjet' | 'thrusters' | 'mast';
/** Each part's share of her hull figure. */
export const PART_SHARE: Record<HullPart, number> = { bow: 0.25, hull: 0.35, planes: 0.12, pumpjet: 0.12, thrusters: 0.08, mast: 0.08 };

/** Her hull as spheres along her (x along, z up from the midships axis, radius, the part it stands for). */
export const HULL_POINTS: { x: number; z: number; r: number; part: HullPart }[] = [
  { x: -14.2, z: 0, r: 2.2, part: 'pumpjet' },
  { x: -10, z: 0, r: 2.9, part: 'planes' },
  { x: -5.6, z: 0, r: 3.2, part: 'hull' },
  { x: -1.2, z: 0, r: 3.2, part: 'hull' },
  { x: 3.2, z: 0, r: 3.2, part: 'thrusters' },
  { x: 7.6, z: 0, r: 3.1, part: 'hull' },
  { x: 12.2, z: 0, r: 2.6, part: 'bow' },
  { x: -8.5, z: 3.4, r: 0.8, part: 'mast' },
  { x: -4.8, z: 3.4, r: 1.6, part: 'hull' },
];

export interface SmackControls {
  /** Pump-jet, -1 (full astern) .. 1 (full ahead). */
  throttle: number;
  /** Planes, + nose up; rudder, + turn to starboard (-1..1). At low speed the thrusters do it. */
  planes: number;
  rudder: number;
  /** Vertical thrusters + up; tunnel thrusters + to starboard (-1..1). */
  heave: number;
  sway: number;
  /** Ballast pump by hand, -1 (out: lighter) .. 1 (flood: heavier). */
  pump: number;
  /** Ballast wanted, kg (the trim key: neutral); overrides the hand pump while set. */
  trimTo: number | null;
}

export const noControls = (): SmackControls => ({ throttle: 0, planes: 0, rudder: 0, heave: 0, sway: 0, pump: 0, trimTo: null });

export interface SmackState {
  /** Home time, s (always on the STEP grid). */
  t: number;
  /** Centre of gravity in the water frame, m; attitude; velocity and turn rate in her own axes. */
  p: Vec3;
  q: Quat;
  v: Vec3;
  w: Vec3;
  /** Water in her hard ballast tanks, kg; drop weights let go. */
  ballast: number;
  dropped: boolean;
  /** 1 sound .. 0 lost; each part's soundness. */
  hull: number;
  parts: Record<HullPart, number>;
  /** Why she was lost (null: afloat). */
  lost: string | null;
  /** The last hit: speed into the surface (m/s), part, hull lost, time. */
  lastHit: { speed: number; part: HullPart; damage: number; t: number } | null;
}

/** Her attitude from heading (deg, clockwise from north), pitch (deg, + nose up) and roll (deg, + starboard down). */
export function attitude(headingDeg: number, pitchDeg = 0, rollDeg = 0): Quat {
  const D = Math.PI / 180;
  const yaw = (90 - headingDeg) * D; // her x to east at heading 90
  const qz: Quat = [0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2)];
  const qy: Quat = [0, Math.sin((-pitchDeg * D) / 2), 0, Math.cos((-pitchDeg * D) / 2)];
  const qx: Quat = [Math.sin((rollDeg * D) / 2), 0, 0, Math.cos((rollDeg * D) / 2)];
  return qnormalize(qmulq(qmulq(qz, qy), qx));
}
function qmulq(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** A smack at rest at p, heading `heading`, with `ballast` kg in her tanks (default: neutral there). */
export function newSmack(env: WaterEnv, p: Vec3, t: number, heading = 0, ballast?: number): SmackState {
  const s: SmackState = {
    t: Math.ceil(t / STEP) * STEP, p: { ...p }, q: attitude(heading), v: vec3(), w: vec3(),
    ballast: 0, dropped: false, hull: 1, parts: { bow: 1, hull: 1, planes: 1, pumpjet: 1, thrusters: 1, mast: 1 }, lost: null, lastHit: null,
  };
  s.ballast = ballast ?? neutralBallast(env, s);
  return s;
}

/** Her mass now, kg. */
export const massOf = (s: SmackState): number => smackFigures().dryKg + s.ballast - (s.dropped ? SMACK.drop : 0);

/** Her displacement at pressure P, m^3 (the hull shrinks a little under pressure). */
export const volumeAt = (s: SmackState, P: number): number =>
  smackFigures().V0 * (1 - SMACK.betaHull * (P - BAR)) - (s.dropped ? SMACK.drop / 7850 : 0);

/** Ballast that makes her neutral where she is (fully under water), kg; may lie outside the tanks' range. */
export function neutralBallast(env: WaterEnv, s: SmackState): number {
  const P = pressureAt(env, s.p.z);
  return waterDensity(env.rec, P) * volumeAt(s, P) - (smackFigures().dryKg - (s.dropped ? SMACK.drop : 0));
}

/** The crush where she is. */
export const crushOfSmack = (env: WaterEnv, s: SmackState): WaterCrush => waterCrush(pressureAt(env, s.p.z));

// ---------------------------------------------------------------- the equations

/** Body-axis points relative to her centre of gravity. */
function points() {
  const f = smackFigures();
  const mean = HULL_POINTS.slice(0, 7).reduce((a, h) => a + h.x, 0) / 7;
  return {
    hull: HULL_POINTS.map((h) => ({ x: h.x - f.cgX, y: 0, z: h.z - f.cgZ, r: h.r, part: h.part })),
    // Buoyancy is carried by the seven main points, shifted so that their middle is her centre of buoyancy.
    buoy: HULL_POINTS.slice(0, 7).map((h) => ({ x: h.x - mean + f.cbX - f.cgX, y: 0, z: f.cbZ - f.cgZ, r: h.r })),
  };
}
let pts: ReturnType<typeof points> | null = null;
const P = () => (pts ??= points());

const cross = (a: Vec3, b: Vec3, o: Vec3): Vec3 => {
  const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x;
  o.x = x; o.y = y; o.z = z;
  return o;
};
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** Share of a sphere of radius r under a surface at height top, its centre at height z. */
function submerged(z: number, top: number, r: number): number {
  const d = Math.max(0, Math.min(2 * r, r - (z - top)));
  return (d * d * (3 * r - d)) / (4 * r * r * r);
}

interface Mass {
  m: number;
  M: Vec3;
  J: Vec3;
}

function massMatrix(env: WaterEnv, s: SmackState, Pz: number): Mass {
  const f = smackFigures(), m = massOf(s);
  const md = waterDensity(env.rec, Pz) * volumeAt(s, Pz);
  const rot = (SMACK.addRot * md * SMACK.length * SMACK.length) / 12;
  return {
    m,
    M: vec3(m + SMACK.addAxial * md, m + SMACK.addCross * md, m + SMACK.addCross * md),
    J: vec3(f.Ixx * (1 + SMACK.addRoll), f.Iyy + rot, f.Izz + rot),
  };
}

const tmpA = vec3(), tmpB = vec3(), tmpC = vec3();

/** Forces and moments on her in her own axes, N and N m. */
function loads(env: WaterEnv, s: SmackState, c: SmackControls, p: Vec3, q: Quat, v: Vec3, w: Vec3, F: Vec3, T: Vec3): { wet: number } {
  const g = env.g, Pz = pressureAt(env, p.z), rho = waterDensity(env.rec, Pz), V = volumeAt(s, Pz);
  const qi = conj(q);
  F.x = F.y = F.z = 0;
  T.x = T.y = T.z = 0;
  const add = (r: Vec3, f: Vec3) => {
    F.x += f.x; F.y += f.y; F.z += f.z;
    cross(r, f, tmpC);
    T.x += tmpC.x; T.y += tmpC.y; T.z += tmpC.z;
  };
  // Weight, at the centre of gravity.
  qrotate(qi, vec3(0, 0, -massOf(s) * g), tmpA);
  F.x += tmpA.x; F.y += tmpA.y; F.z += tmpA.z;
  // Buoyancy, shared over the points, each counting what of it is under the open water's surface.
  const bp = P().buoy, share = (rho * g * V) / bp.length;
  let wet = 0;
  for (const b of bp) {
    qrotate(q, b, tmpB);
    const frac = submerged(p.z + tmpB.z, env.topZ, b.r);
    wet += frac / bp.length;
    if (frac <= 0) continue;
    qrotate(qi, vec3(0, 0, share * frac), tmpA);
    add(b, tmpA);
  }
  const rw = rho * wet; // drag and fins work only in the water
  // Drag along and across, at the centre.
  F.x -= 0.5 * rw * SMACK.cdAxial * SMACK.areaAxial * Math.abs(v.x) * v.x;
  F.y -= 0.5 * rw * SMACK.cdCross * SMACK.areaSide * Math.abs(v.y) * v.y;
  F.z -= 0.5 * rw * SMACK.cdCross * SMACK.areaSide * Math.abs(v.z) * v.z;
  // Rotational drag: the cross-flow a turn makes along her length (quadratic), and a little skin friction (linear).
  const half = SMACK.length / 2;
  const kq = 0.5 * rw * SMACK.cdCross * SMACK.beam * 2 * (half ** 4 / 4);
  T.x -= 1e6 * Math.abs(w.x) * w.x + 5e5 * w.x;
  T.y -= kq * Math.abs(w.y) * w.y + 2e6 * w.y;
  T.z -= kq * Math.abs(w.z) * w.z + 2e6 * w.z;
  // Fins.
  const f = smackFigures(), fin = SMACK.fins;
  const surf = (x: number, area: number, axis: 'y' | 'z', delta: number, health: number) => {
    const r = vec3(x - f.cgX, 0, -f.cgZ);
    cross(w, r, tmpA);
    const ux = v.x + tmpA.x, vn = (axis === 'z' ? v.z + tmpA.z : v.y + tmpA.y);
    const a = Math.max(-fin.stall, Math.min(fin.stall, delta * Math.sign(ux) - Math.atan2(vn, Math.abs(ux))));
    const L = 0.5 * rw * area * health * fin.clAlpha * (ux * ux + vn * vn) * a;
    add(r, axis === 'z' ? vec3(0, 0, L) : vec3(0, L, 0));
  };
  const planes = Math.max(-1, Math.min(1, c.planes)), rudder = Math.max(-1, Math.min(1, c.rudder));
  surf(fin.bowX, fin.bowArea, 'z', planes * fin.max, s.parts.planes > 0 ? 1 : 0);
  surf(fin.sternX, fin.sternArea, 'z', -planes * fin.max, s.parts.planes);
  surf(fin.sternX, fin.rudderArea, 'y', rudder * fin.max, s.parts.planes);
  if (wet <= 0.05) return { wet };
  // The pump-jet at the stern, its thrust line through her centre of gravity (as designed: else it pitches her, hard in weak gravity).
  const thr = Math.max(-1, Math.min(1, c.throttle));
  const Tm = (thr >= 0 ? thr * SMACK.thrustAhead : thr * SMACK.thrustAstern) * s.parts.pumpjet;
  add(vec3(-14.2 - f.cgX, 0, 0), vec3(Tm, 0, 0));
  // Tunnel and vertical thrusters: weaker as she gathers way.
  const eff = s.parts.thrusters / (1 + (v.x / 1.5) ** 2);
  const cl = (x: number) => Math.max(-1, Math.min(1, x));
  const sway = cl(c.sway), heave = cl(c.heave);
  const xf = SMACK.tunnelX - f.cgX, xa = -SMACK.tunnelX - f.cgX;
  add(vec3(xf, 0, -f.cgZ), vec3(0, 2 * SMACK.tunnel * eff * cl(-sway - rudder), 0));
  add(vec3(xa, 0, -f.cgZ), vec3(0, 2 * SMACK.tunnel * eff * cl(-sway + rudder), 0));
  add(vec3(xf, 0, -f.cgZ), vec3(0, 0, SMACK.vertical * eff * cl(heave + planes)));
  add(vec3(xa, 0, -f.cgZ), vec3(0, 0, SMACK.vertical * eff * cl(heave - planes)));
  return { wet };
}

/** Derivatives of (p, q, v, w). */
function deriv(env: WaterEnv, s: SmackState, c: SmackControls, p: Vec3, q: Quat, v: Vec3, w: Vec3, dp: Vec3, dq: number[], dv: Vec3, dw: Vec3): void {
  const F = vec3(), T = vec3();
  loads(env, s, c, p, q, v, w, F, T);
  const { M, J } = massMatrix(env, s, pressureAt(env, p.z));
  // Kirchhoff: M dv/dt = F - w x (M v); J dw/dt = T - w x (J w) - munk v x (M v).
  const Mv = vec3(M.x * v.x, M.y * v.y, M.z * v.z), Jw = vec3(J.x * w.x, J.y * w.y, J.z * w.z);
  const a = cross(w, Mv, vec3()), b = cross(w, Jw, vec3()), mk = cross(v, Mv, vec3());
  dv.x = (F.x - a.x) / M.x; dv.y = (F.y - a.y) / M.y; dv.z = (F.z - a.z) / M.z;
  dw.x = (T.x - b.x - SMACK.munk * mk.x) / J.x;
  dw.y = (T.y - b.y - SMACK.munk * mk.y) / J.y;
  dw.z = (T.z - b.z - SMACK.munk * mk.z) / J.z;
  qrotate(q, v, dp);
  // dq = 1/2 q (w, 0).
  dq[0] = 0.5 * (q[3] * w.x + q[1] * w.z - q[2] * w.y);
  dq[1] = 0.5 * (q[3] * w.y + q[2] * w.x - q[0] * w.z);
  dq[2] = 0.5 * (q[3] * w.z + q[0] * w.y - q[1] * w.x);
  dq[3] = 0.5 * (-q[0] * w.x - q[1] * w.y - q[2] * w.z);
}

/** One RK4 step of dt. */
function rk4(env: WaterEnv, s: SmackState, c: SmackControls, dt: number): void {
  const k = [0, 1, 2, 3].map(() => ({ p: vec3(), q: [0, 0, 0, 0], v: vec3(), w: vec3() }));
  const at = (i: number, h: number) => {
    if (i === 0) return { p: s.p, q: s.q, v: s.v, w: s.w };
    const d = k[i - 1];
    return {
      p: vec3(s.p.x + h * d.p.x, s.p.y + h * d.p.y, s.p.z + h * d.p.z),
      q: qnormalize([s.q[0] + h * d.q[0], s.q[1] + h * d.q[1], s.q[2] + h * d.q[2], s.q[3] + h * d.q[3]]),
      v: vec3(s.v.x + h * d.v.x, s.v.y + h * d.v.y, s.v.z + h * d.v.z),
      w: vec3(s.w.x + h * d.w.x, s.w.y + h * d.w.y, s.w.z + h * d.w.z),
    };
  };
  const hs = [0, dt / 2, dt / 2, dt];
  for (let i = 0; i < 4; i++) {
    const y = at(i, hs[i]);
    deriv(env, s, c, y.p, y.q as Quat, y.v, y.w, k[i].p, k[i].q, k[i].v, k[i].w);
  }
  const sum = (f: (d: (typeof k)[number]) => number) => (dt / 6) * (f(k[0]) + 2 * f(k[1]) + 2 * f(k[2]) + f(k[3]));
  s.p.x += sum((d) => d.p.x); s.p.y += sum((d) => d.p.y); s.p.z += sum((d) => d.p.z);
  s.v.x += sum((d) => d.v.x); s.v.y += sum((d) => d.v.y); s.v.z += sum((d) => d.v.z);
  s.w.x += sum((d) => d.w.x); s.w.y += sum((d) => d.w.y); s.w.z += sum((d) => d.w.z);
  s.q = qnormalize([s.q[0] + sum((d) => d.q[0]), s.q[1] + sum((d) => d.q[1]), s.q[2] + sum((d) => d.q[2]), s.q[3] + sum((d) => d.q[3])]);
}

/** The ballast pump over dt: towards trimTo if set, else by hand. Flooding in is free; pumping out works against the sea. */
function pump(env: WaterEnv, s: SmackState, c: SmackControls, dt: number): void {
  const P = pressureAt(env, s.p.z), rho = waterDensity(env.rec, P);
  const inRate = rho * SMACK.pumpFlow;
  const outRate = rho * Math.min(SMACK.pumpFlow, SMACK.pumpPower / Math.max(P, BAR));
  let want: number;
  if (c.trimTo !== null) want = c.trimTo;
  else if (c.pump > 0) want = s.ballast + c.pump * inRate * dt;
  else if (c.pump < 0) want = s.ballast + c.pump * outRate * dt;
  else return;
  const d = want - s.ballast;
  s.ballast += d > 0 ? Math.min(d, inRate * dt) : Math.max(d, -outRate * dt);
  s.ballast = Math.max(0, Math.min(SMACK.ballastCap, s.ballast));
}

/** Free water's normal at a point (the distance field's gradient). */
function normalAt(env: WaterEnv, x: number, y: number, z: number, out: Vec3): Vec3 {
  const e = 0.05;
  out.x = env.free(x + e, y, z) - env.free(x - e, y, z);
  out.y = env.free(x, y + e, z) - env.free(x, y - e, z);
  out.z = env.free(x, y, z + e) - env.free(x, y, z - e);
  const n = Math.hypot(out.x, out.y, out.z) || 1;
  out.x /= n; out.y /= n; out.z /= n;
  return out;
}

/** Bounce and friction against ice, rock and the station. */
export const CONTACT = { restitution: 0.1, friction: 0.4, harmless: 1, k: 0.005 };

/** Hull lost hitting a surface at `speed` m/s (into it): nothing to 1 m/s, a few % at 3 m/s, wrecked at full speed. */
export const hitDamage = (speed: number): number => CONTACT.k * Math.max(0, speed - CONTACT.harmless) ** 3;

function collide(env: WaterEnv, s: SmackState): void {
  const { M, J } = massMatrix(env, s, pressureAt(env, s.p.z));
  const qi = conj(s.q), n = vec3(), rw = vec3(), nb = vec3(), vp = vec3();
  for (let pass = 0; pass < 3; pass++) {
    let worst = 0, wi = -1;
    const hp = P().hull;
    for (let i = 0; i < hp.length; i++) {
      qrotate(s.q, hp[i], rw);
      const d = env.free(s.p.x + rw.x, s.p.y + rw.y, s.p.z + rw.z) - hp[i].r;
      if (d < worst) { worst = d; wi = i; }
    }
    if (wi < 0) return;
    const h = hp[wi];
    qrotate(s.q, h, rw);
    normalAt(env, s.p.x + rw.x, s.p.y + rw.y, s.p.z + rw.z, n);
    s.p.x -= n.x * worst; s.p.y -= n.y * worst; s.p.z -= n.z * worst;
    // The point's velocity, in her axes, into the surface.
    qrotate(qi, n, nb);
    cross(s.w, h, vp);
    vp.x += s.v.x; vp.y += s.v.y; vp.z += s.v.z;
    const vn = vp.x * nb.x + vp.y * nb.y + vp.z * nb.z;
    if (vn >= 0) continue;
    const rxn = cross(h, nb, vec3());
    const kinv = (nb.x * nb.x) / M.x + (nb.y * nb.y) / M.y + (nb.z * nb.z) / M.z + (rxn.x * rxn.x) / J.x + (rxn.y * rxn.y) / J.y + (rxn.z * rxn.z) / J.z;
    const j = (-(1 + CONTACT.restitution) * vn) / kinv;
    // Friction against the tangential slip, no more than stops it.
    const vt = vec3(vp.x - vn * nb.x, vp.y - vn * nb.y, vp.z - vn * nb.z), st = Math.hypot(vt.x, vt.y, vt.z);
    const imp = vec3(j * nb.x, j * nb.y, j * nb.z);
    if (st > 1e-6) {
      const jt = Math.min(CONTACT.friction * j, st / kinv);
      imp.x -= (jt * vt.x) / st; imp.y -= (jt * vt.y) / st; imp.z -= (jt * vt.z) / st;
    }
    s.v.x += imp.x / M.x; s.v.y += imp.y / M.y; s.v.z += imp.z / M.z;
    const ti = cross(h, imp, vec3());
    s.w.x += ti.x / J.x; s.w.y += ti.y / J.y; s.w.z += ti.z / J.z;
    const dmg = hitDamage(-vn);
    if (dmg > 0) {
      s.parts[h.part] = Math.max(0, s.parts[h.part] - Math.min(1, (2 * dmg) / Math.max(0.1, PART_SHARE[h.part] * 3)));
      s.hull = Math.max(0, s.hull - dmg);
      s.lastHit = { speed: -vn, part: h.part, damage: dmg, t: s.t };
      if (s.hull <= 0) s.lost = `wrecked striking ${h.part === 'mast' ? 'her mast' : 'the ice or rock'} at ${(-vn).toFixed(1)} m/s`;
    } else if (-vn > 0.05) s.lastHit = { speed: -vn, part: h.part, damage: 0, t: s.t };
  }
}

/** One whole grid step. */
export function stepSmack(env: WaterEnv, s: SmackState, c: SmackControls): void {
  if (s.lost) {
    s.t += STEP;
    return;
  }
  pump(env, s, c, STEP);
  rk4(env, s, c, STEP);
  collide(env, s);
  const cr = crushOfSmack(env, s);
  if (cr.crushed) s.lost = `crushed at ${(cr.p / BAR).toFixed(0)} bar`;
  else {
    const d = waterCrushDamage(cr, STEP);
    if (d > 0) {
      s.hull = Math.max(0, s.hull - d);
      s.parts.hull = Math.max(0, s.parts.hull - d);
      if (s.hull <= 0) s.lost = `crushed at ${(cr.p / BAR).toFixed(0)} bar`;
    }
  }
  s.t += STEP;
}

/** Whole grid steps up to home time tEnd (never past it). Returns the steps taken. */
export function advanceSmack(env: WaterEnv, s: SmackState, c: SmackControls, tEnd: number, maxSteps = 1e6): number {
  let n = 0;
  while (s.t + STEP <= tEnd + 1e-9 && n < maxSteps) {
    stepSmack(env, s, c);
    n++;
  }
  return n;
}

/** Let go of the drop weights (an emergency ascent). */
export function blow(s: SmackState): void {
  s.dropped = true;
}

/** Where to draw her at home time t (between grid steps: carried on at her velocity). */
export function poseAt(s: SmackState, t: number): { p: Vec3; q: Quat } {
  const dt = Math.max(0, t - s.t);
  const vw = qrotate(s.q, s.v, vec3());
  return { p: vec3(s.p.x + vw.x * dt, s.p.y + vw.y * dt, s.p.z + vw.z * dt), q: s.q };
}

/** Her instruments. */
export function smackReadout(env: WaterEnv, s: SmackState) {
  const P = pressureAt(env, s.p.z), cr = waterCrush(P);
  const fwd = qrotate(s.q, vec3(1, 0, 0), vec3()), up = qrotate(s.q, vec3(0, 0, 1), vec3()), left = qrotate(s.q, vec3(0, 1, 0), vec3());
  const D = 180 / Math.PI;
  return {
    /** m under the ice's underside at the well's foot (the frame's 0), under the ice here, over the floor here. */
    depth: -s.p.z,
    underIce: env.ceilingAt(s.p.x, s.p.y) - s.p.z,
    overFloor: s.p.z - env.floorAt(s.p.x, s.p.y),
    bar: P / BAR,
    ratingPct: 100 * cr.rating,
    warn: cr.warn,
    speed: s.v.x,
    heading: ((Math.atan2(fwd.x, fwd.y) * D) + 360) % 360,
    pitch: Math.asin(Math.max(-1, Math.min(1, fwd.z))) * D,
    roll: Math.atan2(left.z, up.z) * D,
    vUp: qrotate(s.q, s.v, vec3()).z,
    ballast: s.ballast,
    neutral: neutralBallast(env, s),
    hull: s.hull,
    lost: s.lost,
  };
}
