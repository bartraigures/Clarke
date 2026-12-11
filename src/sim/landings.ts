// Where a ship can come down, and on what: one place that knows, for every
// body, which ground the physics uses, which surface bases stand on it, how
// a touchdown there is judged, how high the peaks reach and what the landing
// guidance needs. Pure and DOM-free, like surface.ts and worldground.ts,
// which it joins:
//
//   * the Moon keeps its measured height map (surface.ts terrainGround, built
//     by main.ts once the map is fetched) and Midbay Hard;
//   * every other body a ship can land on (worldground.ts landability) gets
//     worldground's generated ground, levelled under its generated bases;
//   * bodies that cannot be landed on yet (atmospheres, giants, the lumpy
//     small bodies) have no ground here: the old mean-radius impact rule holds.
//
// Surface bases are derived, never saved: main.ts registers each system's
// (worldground.ts systemSites) when the system is made, Midbay is here from
// the start. Registering a body's bases again with the same list changes
// nothing; the grounds are memoised per body and site list.
import type { BodyDef } from './sol';
import {
  MIDBAY, MOON_TERRAIN, PACKET_GEAR, classifyTouchdown, minSafeOrbitHeight,
  type Contact, type Gear, type Ground, type HeightMap, type SurfaceSite, type TerrainRange, type Touchdown,
} from './surface';
import type { Body } from './system';
import { attachHeightMap, descentOptions, groundFor, judgeTouchdown, landability, surfaceAt, terrainRangeOf, type Landability, type SurfaceInfo } from './worldground';

/** Bodies whose ground is a measured height map (main.ts fetches it): their bases and terrain are set here by hand. */
export const HEIGHT_MAP_BODIES = new Set(['moon']);
export const usesHeightMap = (def: BodyDef) => HEIGHT_MAP_BODIES.has(def.id);

const sites = new Map<string, SurfaceSite>([[MIDBAY.id, MIDBAY]]);
const onBody = new Map<string, SurfaceSite[]>();

/** Make bases known (the Sol set at start, a generated system's when it is made). Idempotent. */
export function registerSites(list: readonly SurfaceSite[]): void {
  for (const s of list) {
    if (sites.get(s.id) === s) continue;
    sites.set(s.id, s);
    onBody.delete(s.body);
    grounds.delete(s.body);
    infos.delete(s.body);
  }
}

/** Every base known, in the order they were made known (Midbay first). */
export const knownSites = (): SurfaceSite[] => [...sites.values()];

/** The bases on one body. */
export function sitesOn(bodyId: string): SurfaceSite[] {
  let l = onBody.get(bodyId);
  if (!l) onBody.set(bodyId, (l = [...sites.values()].filter((s) => s.body === bodyId)));
  return l;
}

export const siteById = (id: string): SurfaceSite | undefined => sites.get(id);

/** Can a ship land here, and may the autopilot fly it? (worldground.ts landability at the ship's thrust.) */
export const landingRule = (def: BodyDef, accel = 9.81): Landability => landability(def, { accel });

/** Highest and lowest ground, m from the mean radius. */
export function terrainOf(def: BodyDef): TerrainRange {
  if (def.id === 'moon') return MOON_TERRAIN;
  if (HEIGHT_MAP_BODIES.has(def.id)) return { min: 0, max: 0 };
  return terrainRangeOf(def);
}

const grounds = new Map<string, Ground | null>();
/**
 * The generated ground of a landable body without a height map (memoised), or
 * null: a height-map body (main.ts builds that one), or one that cannot be
 * landed on (no ground: the mean-radius rule).
 */
export function generatedGround(def: BodyDef): Ground | null {
  let g = grounds.get(def.id);
  if (g === undefined) {
    g = HEIGHT_MAP_BODIES.has(def.id) || !landability(def).landable ? null : groundFor(def, sitesOn(def.id));
    grounds.set(def.id, g);
  }
  return g;
}

const mapGrounds = new Map<string, { map: HeightMap; sites: SurfaceSite[]; ground: Ground }>();
/**
 * The physics' ground of a height-map body (the Moon) once its map is in:
 * the map interpolated smoothly plus seeded small craters and roughness, on
 * the 20 m lattice (worldground.ts attachHeightMap), levelled under its sites
 * exactly as the drawn globe is, each site's apron its plane. It replaces the
 * relief mesh's 7 km triangles (surface.ts terrainGround, still what the
 * globe is drawn with far off), so the close-up terrain patch can be drawn
 * from it as on every other world. Memoised per body, map and site list.
 */
export function heightMapGround(def: BodyDef, map: HeightMap): Ground {
  const sites = sitesOn(def.id);
  const hit = mapGrounds.get(def.id);
  if (hit && hit.map === map && hit.sites === sites) return hit.ground;
  attachHeightMap(def.id, map);
  const ground = groundFor(def, sites);
  mapGrounds.set(def.id, { map, sites, ground });
  return ground;
}

const infos = new Map<string, (lat: number, lon: number) => SurfaceInfo>();
/** What the ground is at a point (material, slope), for touchdown and the HUD; null for height-map bodies. */
export function surfaceInfo(def: BodyDef): ((lat: number, lon: number) => SurfaceInfo) | null {
  if (HEIGHT_MAP_BODIES.has(def.id)) return null;
  let f = infos.get(def.id);
  if (!f) infos.set(def.id, (f = surfaceAt(def, sitesOn(def.id))));
  return f;
}

/**
 * Judge a touchdown on any body: the Moon by surface.ts's rules as before
 * (its pads); generated ground by worldground.ts judgeTouchdown, which adds
 * the ground's nature (the sea and molten rock are lost, steep slopes topple).
 */
export function judgeLanding(c: Contact, body: Body, gear: Gear = PACKET_GEAR): Touchdown {
  const def = body.def;
  const info = surfaceInfo(def);
  if (!info) return classifyTouchdown(c, def.id, gear, sitesOn(def.id));
  return judgeTouchdown(c, def.id, info(c.lat, c.lon), gear, sitesOn(def.id));
}

/**
 * What the landing guidance needs on a body: the parking orbit's height over
 * the mean radius, the descent orbit's low point over the aim's ground, and
 * the share of thrust the braking is planned at. The Moon keeps the figures
 * it was tuned with (50 km, 15 km or 3 km over the peaks, 0.6); every other
 * body worldground.ts descentOptions (sized to its peaks, gentler on small
 * slow worlds).
 */
export function descentFor(body: Body, aimGroundRadius: number, accel: number): { orbit: number; periapsis: number; share: number } {
  const def = body.def;
  if (HEIGHT_MAP_BODIES.has(def.id)) {
    const terrain = terrainOf(def);
    return {
      orbit: Math.max(50e3, minSafeOrbitHeight(body, terrain) + 10e3),
      periapsis: Math.max(15000, def.radius + terrain.max + 3000 - aimGroundRadius),
      share: 0.6,
    };
  }
  return descentOptions(def, aimGroundRadius, accel);
}
