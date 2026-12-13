// Whether a point is under a moon's ice, for drawing (main.ts wellAround): the
// underwater scene (render/underwater.ts) is drawn in place of the space scene
// whenever the eye is in a well's shaft or hall, or anywhere in the ocean
// under the ice shell, at any distance from the well (docs/oceans.md 13).
// Generic for any ocean world: only the well's figures and its water's
// ceiling and floor (sim/hydro.ts), in the well's frame (x east, y north,
// z up from the shaft's axis at the ice's underside).
import type { Well } from './well';
import type { WaterEnv } from './hydro';

type V3 = { x: number; y: number; z: number };

/** Within this (m, across) of the shaft's axis, anything under the ice's top counts: the shaft, the hall, the water round the station. */
export const NEAR_WELL = 5000;
/** How far over the ice's underside a point still counts as under it (m): the drawn ice's melt hollows reach up a few metres. */
export const ICE_SLACK = 30;
/** How far into the floor a point still counts (m): the drawn floor's relief. */
export const FLOOR_SLACK = 60;

/**
 * Whether a point (p in the well's frame; `radial` its distance from the
 * world's centre, m) is in the well's shaft or hall, or in the ocean under the
 * ice shell. Far from the well the point must also be below the world's
 * surface (the frame is a flat tangent plane: far off it, z alone would count
 * points over the curving ground).
 */
export function underIce(w: Well, env: WaterEnv, p: V3, radial: number): boolean {
  if (!(p.z < w.shell - 0.5)) return false; // over the ice's top at the well
  if (Math.hypot(p.x, p.y) < NEAR_WELL) return true;
  if (!(radial < w.groundRadius - 1)) return false;
  return p.z < env.ceilingAt(p.x, p.y) + ICE_SLACK && p.z > env.floorAt(p.x, p.y) - FLOOR_SLACK;
}
