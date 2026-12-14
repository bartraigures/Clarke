// Small shared figures and helpers for heritage-site data and maths (pure,
// DOM-free). Site data modules may import from here and from ./types only.
import type { CraterData } from './types';

export const D = Math.PI / 180;
/** The Moon's mean radius as the game has it (sol.ts), m. */
export const MOON_R = 1737400;

/** Figures of the Apollo lunar module's descent stage (LM-5 to LM-8), m. Apollo news reference / LM fact sheets: 4.22 m across the body, 3.23 m tall, 9.45 m over the footpads. */
export const LM = {
  /** Footpad centres from the vertical axis. */
  padRadius: 4.25,
  /** Footpad diameter (37 in). */
  padDiameter: 0.94,
  /** How far the pads pressed into the regolith (Apollo 11: 1 to 3 in). */
  padSink: 0.03,
  /** Body: across the flats, its bottom and top deck above the ground. */
  bodyAcross: 4.22,
  bodyBottom: 1.45,
  deck: 3.15,
  /** Descent engine nozzle exit: height above ground and diameter (54 in). */
  nozzleExit: 0.55,
  nozzleDiameter: 1.37,
  /** Lunar-surface sensing probes (68 in) on the -Z, +Y and -Y legs; none on +Z, so the crew could not trip on it. */
  probeLength: 1.73,
  probeLegs: ['-Z', '+Y', '-Y'] as const,
};

/** The descent stage's contacts (its four pads) in its own frame (x along +Z, y to its left = -Y). */
export const LM_CONTACTS: [number, number][] = [[LM.padRadius, 0], [0, -LM.padRadius], [-LM.padRadius, 0], [0, LM.padRadius]];

/** The foot of the MESA table in the descent stage's own frame (where the TV cable leaves it). */
export const MESA_FOOT: [number, number, number] = [(LM.bodyAcross / 2 + 1.3) / 2 + 0.75, -(LM.bodyAcross / 2 + 1.3) / 2 - 0.75, 0.95];

/** A point `range` m out at `bearing` from (x, y). */
export function out(bearing: number, range: number, x = 0, y = 0): { x: number; y: number } {
  return { x: x + range * Math.sin(bearing * D), y: y + range * Math.cos(bearing * D) };
}

/** Four contacts at the corners of a 2a x 2b rectangle. */
export const box4 = (a: number, b: number): [number, number][] => [[-a, -b], [a, -b], [a, b], [-a, b]];

/** Three contacts on a circle of radius r (a tripod), the first along +x. */
export const tri3 = (r: number): [number, number][] => [[r, 0], [-r / 2, r * 0.866], [-r / 2, -r * 0.866]];

/** A contact's offset in local (east, north) for an object's heading. */
export function rotate(heading: number, cx: number, cy: number): [number, number] {
  // Own x along the heading (east sin h, north cos h); own y to its left.
  const s = Math.sin(heading * D), c = Math.cos(heading * D);
  return [cx * s - cy * c, cx * c + cy * s];
}

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Height of a crater's relief at distance r from its centre, m: a parabolic bowl to a sharp rim, the ejecta falling away outside, nothing past 2.6 radii. */
export function craterHeight(c: CraterData, r: number): number {
  const x = r / c.radius;
  if (x < 1) return -c.depth + (c.depth + c.rim) * x * x;
  if (x >= 2.6) return 0;
  return c.rim * Math.exp(-2.2 * (x - 1)) * (1 - smoothstep(1.8, 2.6, x));
}

/** A small seeded random number generator (mulberry32). */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A latitude, longitude pair as m east, north of another on a sphere of radius R (small offsets: the tangent plane). For data written from published coordinates. */
export function offsetOf(lat0: number, lon0: number, lat: number, lon: number, R: number): { x: number; y: number } {
  return { x: (lon - lon0) * D * R * Math.cos(lat0 * D), y: (lat - lat0) * D * R };
}

/**
 * Points from a rover's navigation readouts: each (bearing TO the descent
 * stage, deg; range to it, km), as the crews read them out (the Apollo 15-17
 * LRV navigation system). The point lies the opposite way; m east, north.
 */
export function navPoints(readings: readonly (readonly [number, number])[]): [number, number][] {
  return readings.map(([b, km]) => {
    const p = out((b + 180) % 360, km * 1000);
    return [Math.round(p.x), Math.round(p.y)];
  });
}

/** The wheel contacts of the Lunar Roving Vehicle (wheelbase 2.29 m, tread 1.83 m; render/lrv.ts LRV_CONTACTS). */
export const LRV_CONTACTS: [number, number][] = [[1.145, 0.915], [1.145, -0.915], [-1.145, -0.915], [-1.145, 0.915]];

/** A rover's wheel ruts as a trail (types.ts TrailData.ruts): 1.83 m gauge, each rut drawn some 0.35 m wide. */
export const LRV_RUTS = { gauge: 1.83, width: 0.35 } as const;
