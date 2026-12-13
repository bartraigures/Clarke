// The lowest safe orbit round a world: one rule for the plan panel's
// "lowest" figure and for the autopilot's floor on the arrival orbit, so
// what the panel offers is exactly what the autopilot accepts.
//
//   airless   over the highest ground plus a margin (surface.ts
//             minSafeOrbitHeight over landings.ts terrainOf: the Moon's
//             height map, the generated relief of any other world, a rock's
//             long ends), the rule the landing guidance already keeps;
//   with air  over the air top plus a tenth of its depth, at least 10 km
//             (airsafe.ts airSafeRadius, the rule every autopilot leg keeps);
//   both      whichever is higher.
//
// Heights are over the mean radius, or for an oblate world (BodyDef.polar,
// spheroid.ts) over its equatorial radius, `radius`: the air top is taken
// over the equator too (aero.ts airTopRadius), so it is safe at any
// inclination. Generic: every world, Sol's or generated, by its own data.
import { airSafeRadius } from './airsafe';
import { ringHazard } from './ringsafe';
import { terrainOf } from './landings';
import type { RingRegion } from './rings';
import type { BodyDef } from './sol';
import { minSafeOrbitHeight } from './surface';

export interface LowestOrbit {
  /** Lowest safe circular-orbit height over the (equatorial) radius, m. */
  height: number;
  /** What sets it: the air (top plus margin) or the ground (peaks plus margin). */
  by: 'air' | 'peaks';
  /** The ground's own figure, m: highest ground plus the margin. */
  peaks: number;
  /** The air's own figure, m (0 without air). */
  air: number;
  /**
   * A ringed world (ringsafe.ts): the keep-out band of its rings, as heights
   * over the radius, m, and the height of the lowest orbit outside them (the
   * autopilot's default parking orbit there). An orbit whose low or high
   * point lies in the band crosses the rings twice an orbit, at speed.
   */
  rings?: { inner: number; outer: number; clear: number };
}

const cache = new Map<BodyDef, LowestOrbit>();

/** The lowest safe orbit round a world (memoised per body definition). */
export function lowestOrbit(def: BodyDef): LowestOrbit {
  let o = cache.get(def);
  if (!o) {
    const peaks = minSafeOrbitHeight({ def } as { def: BodyDef }, terrainOf(def));
    const safe = airSafeRadius(def);
    const air = safe > 0 ? safe - def.radius : 0;
    o = { height: Math.max(peaks, air), by: air > peaks ? 'air' : 'peaks', peaks, air };
    cache.set(def, o);
  }
  const H = ringHazard(def);
  if (H && H.outer > 0) return { ...o, rings: { inner: H.inner - def.radius, outer: H.outer - def.radius, clear: H.clear - def.radius } };
  return o;
}

/** The lowest safe orbit's radius from the centre, m. */
export const lowestOrbitRadius = (def: BodyDef): number => def.radius + lowestOrbit(def).height;

/** The lowest safe height as the panel shows it: whole km, rounded up (so the figure typed back is never below the floor). */
export const lowestOrbitKm = (def: BodyDef): number => Math.ceil(lowestOrbit(def).height / 1e3 - 1e-9);

/**
 * Where a circular orbit of radius r (m) meets a world's rings (span: inner
 * and outer radius, m; regions: the ring profile's named regions, km, if
 * loaded): 'inside' below the innermost ring, 'outside' past the outermost,
 * or 'in' among them (an inclined orbit then passes through the ring plane
 * there twice an orbit), with the region's name. Null with no rings.
 */
export function ringCrossing(span: { inner: number; outer: number } | null | undefined, r: number, regions?: readonly Pick<RingRegion, 'name' | 'inner' | 'outer'>[]): { where: 'inside' | 'outside' | 'in'; region?: string; inner: number; outer: number } | null {
  if (!span) return null;
  let inner = span.inner, outer = span.outer;
  if (regions?.length) {
    inner = Math.min(...regions.map((g) => g.inner)) * 1e3;
    outer = Math.max(...regions.map((g) => g.outer)) * 1e3;
  }
  if (r < inner) return { where: 'inside', inner, outer };
  if (r > outer) return { where: 'outside', inner, outer };
  const region = regions?.find((g) => r >= g.inner * 1e3 && r <= g.outer * 1e3)?.name;
  return { where: 'in', region, inner, outer };
}

/**
 * Ideal (impulsive, rotation ignored) delta-v for a lander from a circular
 * orbit of radius r down to rest on the ground at radius R: the burn onto an
 * ellipse grazing the ground, then killing the speed there. The climb back is
 * the same in reverse. Through air the descent is mostly braked by the air,
 * so there only the climb counts.
 */
export function landerDv(mu: number, R: number, r: number): number {
  if (!(r > R)) return 0;
  const a = (r + R) / 2;
  return Math.sqrt(mu / r) - Math.sqrt(mu * (2 / r - 1 / a)) + Math.sqrt(mu * (2 / R - 1 / a));
}
