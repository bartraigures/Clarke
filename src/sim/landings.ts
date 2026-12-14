// Where a ship can come down, and on what: one place that knows, for every
// body, which ground the physics uses, which surface bases stand on it, how
// a touchdown there is judged, how high the peaks reach and what the landing
// guidance needs. Pure and DOM-free, like surface.ts and worldground.ts,
// which it joins:
//
//   * bodies with a measured height map (surface.ts HEIGHT_MAP_TERRAIN: the
//     Moon, Mars) have it as their ground (heightMapGround, built by main.ts
//     once the map is fetched) and bases placed by hand (Midbay Hard,
//     worldground.ts SOL_BASES);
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
  HEIGHT_MAP_TERRAIN, MIDBAY, PACKET_GEAR, TOUCHDOWN, classifyTouchdown, minSafeOrbitHeight,
  type Contact, type Gear, type Ground, type HeightMap, type SurfaceSite, type TerrainRange, type Touchdown,
} from './surface';
import type { Body } from './system';
import { rockGround, rockRange } from './rockground';
import { rockMake } from './rockshape';
import { heritageAdjuster } from './heritage';
import { deckOf, judgeDeck } from './aerostat';
import { SUTTON_GRAVES, airOf, density, steadyLimit, suttonGraves } from './aero';
import { attachHeightMap, attachUnitMap, descentOptions, groundFor, isLumpy, judgeTouchdown, landability, surfaceAt, terrainRangeOf, worldOf, type AirRating, type Landability, type SurfaceInfo, type World } from './worldground';
import type { UnitMap } from './liquid';

/** Bodies whose ground is a measured height map (main.ts fetches it; surface.ts HEIGHT_MAP_TERRAIN): their bases are set by hand, their range is measured. */
export const HEIGHT_MAP_BODIES: ReadonlySet<string> = new Set(HEIGHT_MAP_TERRAIN.keys());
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

/** Can a ship land here, and may the autopilot fly it? (worldground.ts landability at the ship's thrust and air rating.) */
export const landingRule = (def: BodyDef, accel = 9.81, rating?: AirRating): Landability => landability(def, { accel, rating });

/** Highest and lowest ground, m from the mean radius. */
export function terrainOf(def: BodyDef): TerrainRange {
  const measured = HEIGHT_MAP_TERRAIN.get(def.id);
  if (measured) return measured;
  if (isLumpy(def)) return rockRange(def.id, def.radius, rockMake(def));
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
    g = HEIGHT_MAP_BODIES.has(def.id) || !landability(def).ground ? null
      : isLumpy(def) ? rockGround(def.id, def.radius, rockMake(def))
      : groundFor(def, sitesOn(def.id));
    grounds.set(def.id, g);
  }
  return g;
}

const mapGrounds = new Map<string, { map: HeightMap; sites: SurfaceSite[]; units?: UnitMap; ground: Ground; adjust: ((lat: number, lon: number, g: number) => number) | null }>();
/**
 * The physics' ground of a height-map body (the Moon) once its map is in:
 * the map interpolated smoothly plus seeded small craters and roughness, on
 * the 20 m lattice (worldground.ts attachHeightMap), levelled under its sites
 * exactly as the drawn globe is, each site's apron its plane. It replaces the
 * relief mesh's 7 km triangles (surface.ts terrainGround, still what the
 * globe is drawn with far off), so the close-up terrain patch can be drawn
 * from it as on every other world. Memoised per body, map and site list.
 */
export function heightMapGround(def: BodyDef, map: HeightMap, units?: UnitMap): Ground {
  const sites = sitesOn(def.id);
  const hit = mapGrounds.get(def.id);
  if (hit && hit.map === map && hit.sites === sites && hit.units === units) return hit.ground;
  // Its seas and lakes first (sim/liquid.ts: the ground is their flat surface where they lie).
  if (units) attachUnitMap(def.id, units);
  attachHeightMap(def.id, map);
  // The heritage sites' craters (Tranquility Base's Little West, Surveyor crater, ...), pressed in (sim/heritage/index.ts).
  const plain = groundFor(def, sites), adjust = heritageAdjuster(def.id, plain);
  const ground: Ground = adjust ? (lat, lon) => adjust(lat, lon, plain(lat, lon)) : plain;
  mapGrounds.set(def.id, { map, sites, units, ground, adjust });
  return ground;
}

/**
 * What heightMapGround lays over the lattice (the heritage sites' levels,
 * craters and channels), for the drawn terrain patch (PatchOptions.adjust):
 * undefined until the body's map is in, or for a body without any.
 */
export function groundAdjust(bodyId: string): ((lat: number, lon: number, g: number) => number) | undefined {
  return mapGrounds.get(bodyId)?.adjust ?? undefined;
}

const infos = new Map<string, { w: World | null; f: (lat: number, lon: number) => SurfaceInfo }>();
/**
 * What the ground is at a point (material, slope), for touchdown and the HUD;
 * null for height-map bodies, unless they have seas and lakes (a unit map,
 * sim/liquid.ts: then once both maps are in, as for any world).
 */
export function surfaceInfo(def: BodyDef): ((lat: number, lon: number) => SurfaceInfo) | null {
  const w = worldOf(def);
  if (HEIGHT_MAP_BODIES.has(def.id) && !(w?.heightMap && w.unitsAt)) return null;
  let e = infos.get(def.id);
  if (!e || e.w !== w) infos.set(def.id, (e = { w, f: surfaceAt(def, sitesOn(def.id)) }));
  return e.f;
}

/**
 * Judge a touchdown on any body: the Moon by surface.ts's rules as before
 * (its pads); generated ground by worldground.ts judgeTouchdown, which adds
 * the ground's nature (the sea and molten rock are lost, steep slopes topple).
 */
export function judgeLanding(c: Contact, body: Body, gear: Gear = PACKET_GEAR): Touchdown {
  if (deckOf(body)) return judgeDeck(c, body, gear); // a floating station's deck frame (sim/aerostat.ts)
  const def = body.def;
  if (isLumpy(def)) return judgeRock(c, body, gear);
  const info = surfaceInfo(def);
  if (!info) return classifyTouchdown(c, def.id, gear, sitesOn(def.id));
  return judgeTouchdown(c, def.id, info(c.lat, c.lon), gear, sitesOn(def.id));
}

/**
 * What the landing guidance needs on a body: the parking orbit's height over
 * the mean radius, the descent orbit's low point over the aim's ground, and
 * the share of thrust the braking is planned at. Height-map bodies keep the
 * Moon's figures as tuned (50 km, 15 km or 3 km over the peaks, 0.6); every other
 * body worldground.ts descentOptions (sized to its peaks, gentler on small
 * slow worlds).
 */
export function descentFor(body: Body, aimGroundRadius: number, accel: number): { orbit: number; periapsis: number; share: number } {
  const def = body.def;
  if (isLumpy(def)) {
    // A big rock (Psyche, Vesta): as any world, but over the rock's own peaks (its long ends).
    const range = rockRange(def.id, def.radius, rockMake(def)), R = def.radius;
    const safe = Math.max(0, range.max) + Math.max(5000, 0.005 * R);
    const periapsis = Math.max(15000, range.max - (aimGroundRadius - R) + 5000);
    const vp = Math.sqrt(def.mu / (aimGroundRadius + periapsis));
    return { orbit: Math.max(50e3, safe + 10e3), periapsis, share: Math.max(0.03, Math.min(0.6, (vp * vp) / (2 * accel * 4 * periapsis))) };
  }
  // Over the measured peaks on a height-map body (the Moon's figures as tuned; at Mars over Olympus Mons, 21 km).
  const measured = HEIGHT_MAP_TERRAIN.get(def.id);
  const o = measured ? {
    orbit: Math.max(50e3, minSafeOrbitHeight(body, measured) + 10e3),
    periapsis: Math.max(15000, def.radius + measured.max + 3000 - aimGroundRadius),
    share: 0.6,
  } : descentOptions(def, aimGroundRadius, accel);
  const air = airLimits(def);
  return air ? { ...o, orbit: Math.max(o.orbit, air.orbit), periapsis: Math.max(o.periapsis, air.periapsis + def.radius - aimGroundRadius) } : o;
}

/**
 * A body with air (aero.ts): the landing's waiting orbit goes above its air
 * top (30 km over it, so drag on the way up leaves her above it), and the descent orbit's low point no lower than where
 * a bare tail (10 m nose radius) passing at circular speed heats at 80% of
 * what bare hull takes steadily, so the braking burn, whose plume then
 * shields her tail, starts high (docs/atmospheres.md 2.5: at Mars about
 * 60 km, against 15 km when the air was ignored). Null for airless bodies;
 * at Pluto and Triton (slow, thin) only the waiting orbit moves.
 */
export function airLimits(def: BodyDef): { orbit: number; periapsis: number } | null {
  const air = airOf(def);
  if (!air) return null;
  const v = Math.sqrt(def.mu / def.radius), lim = 0.8 * steadyLimit('hull');
  let h = air.top;
  while (h > 0 && suttonGraves(SUTTON_GRAVES[air.gas], density(air, h - 1000), 10, v) < lim) h -= 1000;
  return { orbit: air.top + 30e3, periapsis: h };
}

const floors = new Map<string, (v: number) => number>();
/**
 * airLimits' floor at any speed: the lowest height (m over the mean radius)
 * where a bare tail (10 m nose radius) moving at v m/s heats at no more than
 * 80% of what bare hull takes steadily; 0 where even the ground is cool
 * enough. At circular speed it is airLimits' periapsis; as the braking takes
 * her speed off, it comes down (Mars: 62 km at 3.4 km/s, about 30 km at
 * 1.5 km/s), so the powered descent (surface.ts) brakes high and sinks only
 * as it slows. Tabulated per body (50 m/s apart). Null for airless bodies.
 */
export function airFloorAt(def: BodyDef): ((v: number) => number) | null {
  const air = airOf(def);
  if (!air) return null;
  let f = floors.get(def.id);
  if (f) return f;
  const lim = 0.8 * steadyLimit('hull'), k = SUTTON_GRAVES[air.gas], dv = 50;
  const vTop = 1.2 * Math.sqrt(def.mu / def.radius);
  const table: number[] = [];
  let h = air.top;
  for (let i = Math.ceil(vTop / dv); i >= 0; i--) {
    // Slower is never higher: carry the height down from the faster speed's.
    while (h > 0 && suttonGraves(k, density(air, h - 1000), 10, i * dv) < lim) h -= 1000;
    table[i] = h;
  }
  f = (v: number) => {
    const x = Math.max(0, v) / dv, i = Math.min(table.length - 2, Math.floor(x)), u = Math.min(1, x - i);
    return table[i] + u * (table[i + 1] - table[i]);
  };
  floors.set(def.id, f);
  return f;
}

// ---------- small rocks ----------

/**
 * Anchors: four ground screws in the feet, driven on contact, each holding
 * 25 kN in loose regolith; 100 kN in all. They hold a laden Packet (taken at
 * 2,500 t) wherever her weight is less than that: gravity under 0.04 m/s^2
 * (Eros, Ida, Bennu, Phobos...; not Psyche or Vesta). Held, she cannot tip,
 * so she stands square to the ground whatever its slope, up to ANCHOR.slope,
 * where the feet no longer find purchase.
 */
export const ANCHOR = { hold: 100e3, refMass: 2.5e6, capture: 0.5, slope: 40 * (Math.PI / 180) };

/** Surface gravity of a body at its mean radius, m/s^2. */
export const surfaceGravity = (def: BodyDef): number => def.mu / (def.radius * def.radius);

/** Do the anchors hold a ship on this body? */
export const anchorsHold = (def: BodyDef): boolean => surfaceGravity(def) * ANCHOR.refMass <= ANCHOR.hold;

/**
 * A touchdown on a lumpy rock. Where anchors hold: judged square to the
 * ground (how her legs meet it, not the vertical), anchored if she comes in
 * slowly enough for the screws to bite, otherwise a rebound; where they do
 * not (a big rock such as Psyche): as on any world, upright, toppling on a
 * slope past the legs' 12 degrees.
 */
export function judgeRock(c: Contact, body: Body, gear: Gear = PACKET_GEAR): Touchdown {
  const slope = c.slope ?? 0;
  if (!anchorsHold(body.def)) {
    if (slope > TOUCHDOWN.tiltCrash) return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: `toppled on a ${(slope * 180 / Math.PI).toFixed(0)} deg slope` };
    return classifyTouchdown({ ...c, tilt: Math.max(c.tilt, slope) }, body.def.id, gear, []);
  }
  if (slope > ANCHOR.slope) return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: `the feet found no purchase on a ${(slope * 180 / Math.PI).toFixed(0)} deg face and she toppled` };
  const td = classifyTouchdown({ ...c, tilt: c.normalTilt ?? c.tilt }, body.def.id, gear, []);
  if (td.kind === 'crash') return td;
  if (c.down > ANCHOR.capture) return { ...td, bounce: true, reason: `${td.reason}: too fast for the anchors (${c.down.toFixed(2)} m/s, they bite under ${ANCHOR.capture} m/s), she rebounds` };
  return { ...td, anchored: true, reason: `${td.reason}, anchored` };
}
