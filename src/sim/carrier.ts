// Interstellar carriers ("Indiamen"): very long ships that system ships berth
// on for the crossing between stars. Parked in orbit they behave as stations.
// Each is described once, as a list of simple solids in metres, and that list
// is used both to draw the ship and to decide what a ship can hit.
//
// Axes are the station's own: z runs along the carrier, bow at +z.
import { vec3, type Vec3 } from './kepler';
import type { Body } from './system';
import { BARQUE_ENVELOPE } from './barque';

export type Material = 'truss' | 'foil' | 'silver' | 'white' | 'shield' | 'radiator' | 'dark' | 'metal';

export interface Part {
  shape: 'cyl' | 'box' | 'ball' | 'hoop';
  /** Centre. */
  at: Vec3;
  /** cyl, ball, hoop: radius. A cyl may taper to r2 at its +z end. */
  r?: number;
  r2?: number;
  /** cyl: half its length along z. */
  len?: number;
  /** box: half its size each way. */
  half?: Vec3;
  mat: Material;
  /** Drawn, but not something a ship can hit (thin or turning parts, covered by another solid). */
  ghost?: boolean;
  /** Solid, but not drawn (the space a turning part sweeps through). */
  unseen?: boolean;
  /** Part of the habitat that turns about z. */
  turns?: boolean;
}

export interface Bay {
  pos: Vec3;
  axis: Vec3;
  /** A great berth: far enough out from the truss, and clear enough fore and aft, for a barque with her landers (sim/barque.ts BARQUE_ENVELOPE). */
  great?: boolean;
}

export interface Carrier {
  parts: Part[];
  bays: Bay[];
  /** Furthest any part reaches from the centre, m. */
  half: number;
  /** Stay this far from the long axis until level with a berth, m. */
  outside: number;
  /** Half-width of the truss, m. */
  truss: number;
  /** Turn rate of the habitat, rad/s (0 if it does not turn). */
  spin: number;
}

/**
 * How far out from the truss's face a great berth's port stands, m: a
 * barque's reach from her own axis (her Lighter on the middle cradle) and
 * a margin, so whichever way she lies rolled, nothing of hers or her
 * landers' touches the truss. Four to a frame, the next berth round is
 * (truss + GREAT_ROOM) * sqrt 2 away, more than two barques' reach.
 */
export const GREAT_ROOM = BARQUE_ENVELOPE + 12;

export const isCarrier = (b: Body) => b.def.design === 'truss' || b.def.design === 'needle';

const cache = new WeakMap<Body, Carrier>();

/**
 * Berths: four to a frame, one on each side of the truss, on brackets. Each
 * port faces aft, so a ship comes up from astern and lies alongside the
 * truss, nose forward, in the shadow of the bow shield.
 */
function berths(parts: Part[], truss: number, rho: number, zs: number[], great = false): Bay[] {
  const bays: Bay[] = [];
  for (const z of zs) {
    for (const [nx, ny] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      bays.push({ pos: vec3(nx * rho, ny * rho, z), axis: vec3(0, 0, -1), ...(great ? { great } : {}) });
      // The bracket that carries the port, just forward of it.
      const mid = (truss + rho + 8) / 2, reach = (rho + 8 - truss) / 2;
      parts.push({ shape: 'box', at: vec3(nx * mid, ny * mid, z + 10), half: vec3(nx ? reach : 5, ny ? reach : 5, 6), mat: 'metal' });
    }
  }
  return bays;
}

export function carrier(b: Body): Carrier {
  let c = cache.get(b);
  if (c) return c;
  const parts: Part[] = [];
  let bays: Bay[], truss: number, outside: number, spin = 0;
  if (b.def.design === 'truss') {
    truss = 30;
    // Bow dust shield, on struts ahead of everything.
    parts.push({ shape: 'cyl', at: vec3(0, 0, 4415), r: 420, len: 15, mat: 'shield' });
    // Habitat: two crew cylinders on a boom that turns for weight while the drive is off.
    spin = Math.sqrt(9.81 / 300);
    parts.push({ shape: 'cyl', at: vec3(0, 0, 4100), r: 350, len: 70, mat: 'dark', unseen: true });
    parts.push({ shape: 'box', at: vec3(0, 0, 4100), half: vec3(280, 7, 7), mat: 'truss', ghost: true, turns: true });
    for (const s of [1, -1]) parts.push({ shape: 'cyl', at: vec3(s * 300, 0, 4100), r: 38, len: 62, mat: 'white', ghost: true, turns: true });
    parts.push({ shape: 'cyl', at: vec3(0, 0, 4100), r: 45, len: 40, mat: 'metal' });
    // The truss everything hangs on.
    parts.push({ shape: 'box', at: vec3(0, 0, 550), half: vec3(truss, truss, 3850), mat: 'truss' });
    bays = berths(parts, truss, 62, [2200, 2520, 2840, 3160, 3480, 3800]);
    // Great berths, one frame of four, for barques: GREAT_ROOM out from the truss's face, the frame aft of
    // the ordinary ones by more than a barque's length (her 180 m lie aft of her port) and clear of the tanks.
    bays.push(...berths(parts, truss, truss + GREAT_ROOM, [2000], true));
    // Propellant.
    for (const z of [1300, 880, 460]) parts.push({ shape: 'ball', at: vec3(0, 0, z), r: 200, mat: z === 880 ? 'silver' : 'foil' });
    // Radiators, edge-on to the way the ship flies.
    parts.push({ shape: 'box', at: vec3(0, 0, -1000), half: vec3(3, 560, 1100), mat: 'radiator' });
    // A long way aft: shadow shield, then the drive's magnetic nozzle.
    parts.push({ shape: 'cyl', at: vec3(0, 0, -3315), r: 300, len: 15, mat: 'shield' });
    parts.push({ shape: 'cyl', at: vec3(0, 0, -3800), r: 130, r2: 290, len: 470, mat: 'dark', unseen: true });
    parts.push({ shape: 'cyl', at: vec3(0, 0, -3440), r: 60, len: 110, mat: 'metal', ghost: true });
    for (let k = 0; k < 7; k++) parts.push({ shape: 'hoop', at: vec3(0, 0, -3420 - k * 140), r: 270 - k * 24, mat: 'metal', ghost: true });
    outside = 900;
  } else {
    truss = 22;
    // Erosion cone, and the crew section tucked behind it.
    parts.push({ shape: 'cyl', at: vec3(0, 0, 3700), r: 95, r2: 3, len: 300, mat: 'shield' });
    parts.push({ shape: 'cyl', at: vec3(0, 0, 3200), r: 80, len: 200, mat: 'white' });
    parts.push({ shape: 'box', at: vec3(0, 0, -200), half: vec3(truss, truss, 3200), mat: 'truss' });
    bays = berths(parts, truss, 52, [700, 1100, 1500, 1900, 2300, 2700]);
    bays.push(...berths(parts, truss, truss + GREAT_ROOM, [520], true)); // (its brackets clear of the water astern of the first ordinary frame)
    // Propellant in four slim tanks round the truss.
    for (const [x, y] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      parts.push({ shape: 'cyl', at: vec3(x * 40, y * 40, -400), r: 34, len: 400, mat: x * y > 0 ? 'foil' : 'silver' });
    }
    // Radiator strips lying along the truss.
    parts.push({ shape: 'box', at: vec3(0, 0, -1700), half: vec3(2, 92, 700), mat: 'radiator' });
    parts.push({ shape: 'cyl', at: vec3(0, 0, -3412), r: 90, len: 12, mat: 'shield' });
    parts.push({ shape: 'cyl', at: vec3(0, 0, -3700), r: 50, r2: 92, len: 280, mat: 'dark', unseen: true });
    parts.push({ shape: 'cyl', at: vec3(0, 0, -3480), r: 30, len: 60, mat: 'metal', ghost: true });
    for (let k = 0; k < 6; k++) parts.push({ shape: 'hoop', at: vec3(0, 0, -3460 - k * 100), r: 86 - k * 8, mat: 'metal', ghost: true });
    outside = 420;
  }
  let half = 0;
  for (const p of parts) half = Math.max(half, Math.abs(p.at.z) + (p.len ?? p.half?.z ?? p.r ?? 0));
  c = { parts, bays, half, outside, truss, spin };
  cache.set(b, c);
  return c;
}

/** Distance from a point (the carrier's own axes, m) to its nearest solid surface; negative inside. */
export function carrierClearance(b: Body, x: number, y: number, z: number): number {
  let d = Infinity;
  for (const p of carrier(b).parts) {
    if (p.ghost || p.shape === 'hoop') continue;
    const dx = x - p.at.x, dy = y - p.at.y, dz = z - p.at.z;
    let e: number;
    if (p.shape === 'ball') {
      e = Math.hypot(dx, dy, dz) - p.r!;
    } else if (p.shape === 'box') {
      e = Math.max(Math.abs(dx) - p.half!.x, Math.abs(dy) - p.half!.y, Math.abs(dz) - p.half!.z);
    } else {
      const f = Math.min(1, Math.max(0, dz / (2 * p.len!) + 0.5));
      const r = p.r2 === undefined ? p.r! : p.r! + (p.r2 - p.r!) * f;
      e = Math.max(Math.hypot(dx, dy) - r, Math.abs(dz) - p.len!);
    }
    if (e < d) d = e;
  }
  return d;
}

/** How far from a station's centre its structure reaches, m. */
export const reachOf = (b: Body) => (isCarrier(b) ? carrier(b).half : b.def.radius);
