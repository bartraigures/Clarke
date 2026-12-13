// The ground of a lumpy small body: the drawn rock (rockshape.ts, built by
// render/rocks.ts) read as the physics' ground, triangle for triangle
// (surface.ts meshGroundRadius), so a landed ship's feet are on what the eye
// sees. Vertex radii are memoised per body: a ground query costs four shape
// samples the first time and a lookup after.
import { ROCK_SEGMENTS, rockShape, type RockMake } from './rockshape';
import { meshGroundRadius, type Ground, type TerrainRange } from './surface';

const TAU = Math.PI * 2;

/** Radius (m) of the drawn rock's vertex at texture coordinate (u, uvY), as SphereGeometry places it. */
function vertexRadiusOf(id: string, radius: number, make: RockMake): (u: number, uvY: number) => number {
  const shape = rockShape(id, radius, make);
  const out = { r: 0, dug: 0 };
  const memo = new Map<number, number>();
  return (u, uvY) => {
    const key = Math.round(u * ROCK_SEGMENTS.w * 4) * 100000 + Math.round(uvY * ROCK_SEGMENTS.h);
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const phi = u * TAU, th = (1 - uvY) * Math.PI;
    const s = Math.sin(th);
    shape.surface(-Math.cos(phi) * s, Math.cos(th), Math.sin(phi) * s, out);
    const r = out.r * radius;
    memo.set(key, r);
    return r;
  };
}

const grounds = new Map<string, Ground>();

/** The ground of rock `id` (mean radius `radius`, m): radius of the drawn surface at (lat, lon), m. */
export function rockGround(id: string, radius: number, make: RockMake = {}): Ground {
  const key = `${id}|${radius}|${make.ice ? `ice${make.lump ?? ''}` : ''}`;
  let g = grounds.get(key);
  if (!g) {
    const vr = vertexRadiusOf(id, radius, make);
    g = (lat, lon) => meshGroundRadius(lat, lon, vr, ROCK_SEGMENTS.w, ROCK_SEGMENTS.h);
    grounds.set(key, g);
  }
  return g;
}

const ranges = new Map<string, TerrainRange>();

/** Lowest and highest ground of the rock, m from its mean radius (every vertex looked at once). */
export function rockRange(id: string, radius: number, make: RockMake = {}): TerrainRange {
  const key = `${id}|${radius}|${make.ice ? `ice${make.lump ?? ''}` : ''}`;
  let r = ranges.get(key);
  if (!r) {
    const vr = vertexRadiusOf(id, radius, make);
    let min = Infinity, max = -Infinity;
    for (let iy = 0; iy <= ROCK_SEGMENTS.h; iy++)
      for (let ix = 0; ix <= ROCK_SEGMENTS.w; ix++) {
        const v = vr(ix / ROCK_SEGMENTS.w, 1 - iy / ROCK_SEGMENTS.h) - radius;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    r = { min, max };
    ranges.set(key, r);
  }
  return r;
}
