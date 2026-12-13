// Standing on the ground. Everything here is pure maths on plain numbers, so
// the game, the HUD and the tests all agree on where the ground is.
//
//   * Body-fixed frames that turn exactly as the globes are drawn (main.ts).
//   * The ground's true radius anywhere, from a height map sampled exactly as
//     the drawn relief mesh is built (or the mean radius where there is none).
//   * Surface sites (bases) with landing pads: somewhere nice to land, never
//     the only place. A ship may come down on any point of an airless body.
//   * Touchdown rules, the landed state (carried round by the turning body),
//     lift-off.
//   * A manual-landing readout for any point over any body.
//   * Optional powered descent and ascent guidance that flies the real main
//     drive (thrust along the nose only, turning at a limited rate).
//
// Airless bodies only. The guidance and touchdown rules ignore any atmosphere
// (Mars's thin air would add drag and heating; see the notes at the bottom).
//
// Units: metres, seconds, radians for rates; latitude and longitude in
// DEGREES (east positive), as people write them.
import { elementsFromState, meanMotion, stateAt, vec3, type Vec3 } from './kepler';
import { qFromAxes, qmul, qrotate, type Quat } from './quat';
import type { Body } from './system';

const D = Math.PI / 180;
const TAU = 2 * Math.PI;

// ---------- small vector helpers ----------
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / (len(a) || 1));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const wrap360 = (x: number) => ((x % 360) + 540) % 360 - 180;

// =====================================================================
// 1. Body-fixed frames
// =====================================================================
//
// The renderer (main.ts makeView and the per-frame loop) draws a globe as
//
//   object.rotation.x = tilt                      (group, system axes)
//   sphere.rotation.x = PI/2                      (poles along +z)
//   sphere.rotation.y = spin                      (turn about the axis)
//   spin = dayHours ? spin0 + t / (dayHours h) * 2PI
//                   : atan2(-relPos.y, -relPos.x)   (moons: tidally locked)
//
// and three.js's SphereGeometry, with the map's u = (lon + 180) / 360, puts
// (lat, lon) at sphere-local (cos lat cos lon, sin lat, -cos lat sin lon).
// Working that through, a body-fixed point (cos lat cos lon, cos lat sin lon,
// sin lat) lands in system axes at  Rx(tilt) . Rz(spin)  times it. So the
// body-fixed frame is: x towards (lat 0, lon 0), y towards (0, 90 E), z north
// pole, and it is the frame Rx(tilt) Rz(spin) of the system axes.
//
// For a tidally locked moon (no dayHours) spin points body x along -relPos,
// so LONGITUDE 0 FACES THE PARENT (projected into the body's equator), just as
// the real Moon's prime meridian faces Earth.

/** The body's spin angle about its axis at time t: exactly the renderer's sphere.rotation.y, rad. */
export function spinAngle(body: Body, t: number): number {
  const d = body.def;
  if (d.dayHours) return ((d.spin0 ?? 0) * D + (t / (d.dayHours * 3600)) * TAU) % TAU;
  if (!body.parent || !d.elements) return 0;
  const r = vec3();
  stateAt(d.elements, body.orbitMu, t, r);
  return Math.atan2(-r.y, -r.x);
}

/** How fast the body turns about its own axis, rad/s (positive: eastward ground motion, as for nearly everything). */
export function spinRate(body: Body, t: number): number {
  const d = body.def;
  if (d.dayHours) return TAU / (d.dayHours * 3600);
  if (!body.parent || !d.elements) return 0;
  const r = vec3(), v = vec3();
  stateAt(d.elements, body.orbitMu, t, r, v);
  // d/dt atan2(-ry, -rx)
  return (r.x * v.y - r.y * v.x) / (r.x * r.x + r.y * r.y);
}

/** A body's own axes at an instant, in system axes, and its angular velocity. */
export interface BodyFrame {
  /** Towards latitude 0, longitude 0. */
  x: Vec3;
  /** Towards latitude 0, longitude 90 E. */
  y: Vec3;
  /** Towards the north pole (the spin axis). */
  z: Vec3;
  /** Angular velocity of the surface, system axes, rad/s. */
  w: Vec3;
  /** The spin angle used, rad. */
  spin: number;
}

export function bodyFrame(body: Body, t: number): BodyFrame {
  const tilt = (body.def.tilt ?? 0) * D;
  const s = spinAngle(body, t), rate = spinRate(body, t);
  const ct = Math.cos(tilt), st = Math.sin(tilt), cs = Math.cos(s), ss = Math.sin(s);
  // Columns of Rx(tilt) Rz(spin)...
  let x = vec3(cs, ct * ss, st * ss);
  let y = vec3(-ss, ct * cs, st * cs);
  let z = vec3(0, -st, ct);
  const node = (body.def.node ?? 0) * D;
  if (node) {
    // ...then Rz(node) for a pole that does not lean along -y (sol.ts `node`; Saturn's real pole).
    const cn = Math.cos(node), sn = Math.sin(node);
    const turn = (a: Vec3) => vec3(cn * a.x - sn * a.y, sn * a.x + cn * a.y, a.z);
    x = turn(x); y = turn(y); z = turn(z);
  }
  return { x, y, z, w: mul(z, rate), spin: s };
}

/** System-axes vector to body-fixed axes (no translation). */
export const toFixedAxes = (f: BodyFrame, a: Vec3): Vec3 => vec3(dot(a, f.x), dot(a, f.y), dot(a, f.z));
/** Body-fixed vector to system axes. */
export const fromFixedAxes = (f: BodyFrame, a: Vec3): Vec3 =>
  vec3(f.x.x * a.x + f.y.x * a.y + f.z.x * a.z, f.x.y * a.x + f.y.y * a.y + f.z.y * a.z, f.x.z * a.x + f.y.z * a.y + f.z.z * a.z);

/**
 * A state relative to the body's centre in system axes (as Ship.r, Ship.v
 * are when the body is the ship's parent) into body-fixed axes. The velocity
 * comes out relative to the turning ground: v_fixed = R^T (v - w x r).
 */
export function inertialToFixed(body: Body, t: number, r: Vec3, v: Vec3 = vec3()): { r: Vec3; v: Vec3 } {
  const f = bodyFrame(body, t);
  return { r: toFixedAxes(f, r), v: toFixedAxes(f, sub(v, cross(f.w, r))) };
}

/** The reverse of inertialToFixed: v = R v_fixed + w x r. */
export function fixedToInertial(body: Body, t: number, r: Vec3, v: Vec3 = vec3()): { r: Vec3; v: Vec3 } {
  const f = bodyFrame(body, t);
  const ri = fromFixedAxes(f, r);
  return { r: ri, v: add(fromFixedAxes(f, v), cross(f.w, ri)) };
}

/** Unit body-fixed direction of (lat, lon), degrees. */
export function fixedDir(lat: number, lon: number): Vec3 {
  const cl = Math.cos(lat * D);
  return vec3(cl * Math.cos(lon * D), cl * Math.sin(lon * D), Math.sin(lat * D));
}

/** Latitude, longitude (degrees) and distance from the centre of a body-fixed point. */
export function latLon(rFixed: Vec3): { lat: number; lon: number; radius: number } {
  const radius = len(rFixed);
  return { lat: Math.asin(clamp(rFixed.z / (radius || 1), -1, 1)) / D, lon: Math.atan2(rFixed.y, rFixed.x) / D, radius };
}

/** Local east, north, up unit vectors (body-fixed axes) at (lat, lon). At a pole east is taken along +y-ish so it stays defined. */
export function enu(lat: number, lon: number): { east: Vec3; north: Vec3; up: Vec3 } {
  const la = lat * D, lo = lon * D;
  const up = fixedDir(lat, lon);
  const east = vec3(-Math.sin(lo), Math.cos(lo), 0);
  const north = vec3(-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la));
  return { east, north, up };
}

/** Great-circle ground distance between two points on a sphere of radius R, m, and the initial bearing from the first (deg from north, clockwise). */
export function rangeBearing(lat1: number, lon1: number, lat2: number, lon2: number, R: number): { range: number; bearing: number } {
  const p1 = lat1 * D, p2 = lat2 * D, dl = (lon2 - lon1) * D;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const range = 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return { range, bearing: ((Math.atan2(y, x) / D) + 360) % 360 };
}

/** The point at local (east, north) metres from (lat, lon) on a sphere of radius R. Good to centimetres over a few km. */
export function offsetLatLon(lat: number, lon: number, east: number, north: number, R: number): { lat: number; lon: number } {
  const { east: e, north: n, up } = enu(lat, lon);
  const p = add(mul(up, R), add(mul(e, east), mul(n, north)));
  const ll = latLon(p);
  return { lat: ll.lat, lon: ll.lon };
}

// =====================================================================
// 2. The ground: height maps and the drawn relief mesh
// =====================================================================

/** Ground radius (distance from the body's centre to the surface, m) at a latitude and longitude in degrees. */
/**
 * The ground's radius at (lat, lon), m. r, if given, is the radius of the
 * point asking (her feet, say): ground that is layered (a floating station's
 * stacked decks, sim/aerostat.ts deckGround) answers with the layer under
 * that point; all other ground ignores it.
 */
export type Ground = (lat: number, lon: number, r?: number) => number;

/** No height data: the smooth sphere the physics has always used. */
export const meanGround = (body: Body): Ground => () => body.def.radius;

/**
 * The outward normal of the ground at (lat, lon), body-fixed axes: from the
 * ground's own radii a quarter degree either way (about a third of a drawn
 * rock's triangle; on a big world far finer than its relief).
 */
export function groundNormal(ground: Ground, lat: number, lon: number, step = 0.25, r?: number): Vec3 {
  const P = (la: number, lo: number) => mul(fixedDir(la, lo), ground(la, lo, r));
  const la = Math.max(-90 + step, Math.min(90 - step, lat));
  const de = sub(P(la, lon + step), P(la, lon - step)), dn = sub(P(la + step, lon), P(la - step, lon));
  let n = unit(cross(de, dn));
  if (!Number.isFinite(n.x) || len(n) < 0.5) return fixedDir(lat, lon);
  if (dot(n, fixedDir(lat, lon)) < 0) n = mul(n, -1);
  return n;
}

/**
 * A height map as installed in public/textures (<name>_height.json + .bin):
 * an equirectangular grid of 16-bit samples, row 0 at the north pole, column
 * 0 at longitude -180; radius = base + scale * sample.
 */
export interface HeightMap {
  width: number;
  height: number;
  base: number;
  scale: number;
  data: ArrayLike<number>;
}

/** Radius at a texture coordinate, nearest sample, exactly as main.ts loadTerrain reads it (u along longitude, uvY = 1 at the north pole). */
export function heightMapRadius(map: HeightMap, u: number, uvY: number): number {
  const W = map.width, H = map.height;
  const x = Math.min(W - 1, Math.floor(u * W)) % W;
  const y = Math.min(H - 1, Math.floor((1 - uvY) * H));
  return map.base + map.scale * map.data[y * W + x];
}

/** The radius given to a relief-mesh vertex by its texture coordinate. */
export type VertexRadius = (u: number, uvY: number) => number;

/** Segments of the relief sphere main.ts builds (THREE.SphereGeometry(1, 1536, 768)). */
export const RELIEF_SEGMENTS = { w: 1536, h: 768 };

/** Sphere-local direction of a SphereGeometry vertex (three.js's own formula). */
function sphereVertex(ix: number, iy: number, segW: number, segH: number): { dir: Vec3; u: number; uvY: number } {
  const u = ix / segW, v = iy / segH;
  const uOff = iy === 0 ? 0.5 / segW : iy === segH ? -0.5 / segW : 0;
  const phi = u * TAU, th = v * Math.PI;
  return { dir: vec3(-Math.cos(phi) * Math.sin(th), Math.cos(th), Math.sin(phi) * Math.sin(th)), u: u + uOff, uvY: 1 - v };
}

/**
 * The radius of the DRAWN ground at (lat, lon): where the ray from the
 * centre meets the flat triangle of the relief mesh, built just as main.ts
 * builds it (same segments, same triangle split, same vertex sampling).
 * Between vertices (7 km apart on the Moon) this is what the eye sees and
 * what a landing ship should stand on.
 */
export function meshGroundRadius(lat: number, lon: number, vertexRadius: VertexRadius, segW = RELIEF_SEGMENTS.w, segH = RELIEF_SEGMENTS.h): number {
  const cl = Math.cos(lat * D);
  const s = vec3(cl * Math.cos(lon * D), Math.sin(lat * D), -cl * Math.sin(lon * D)); // sphere-local
  const uu = (((lon + 180) / 360) % 1 + 1) % 1, vv = clamp((90 - lat) / 180, 0, 1);
  const ix = Math.min(segW - 1, Math.floor(uu * segW)), iy = Math.min(segH - 1, Math.floor(vv * segH));
  const P = (i: number, j: number) => {
    const p = sphereVertex(i, j, segW, segH);
    return mul(p.dir, vertexRadius(p.u, p.uvY));
  };
  const a = P(ix + 1, iy), b = P(ix, iy), c = P(ix, iy + 1), d = P(ix + 1, iy + 1);
  const tris: Vec3[][] = [];
  if (iy !== 0) tris.push([a, b, d]);
  if (iy !== segH - 1) tris.push([b, c, d]);
  let best = NaN, bestMiss = Infinity;
  for (const [p0, p1, p2] of tris) {
    const n = cross(sub(p1, p0), sub(p2, p0));
    const den = dot(n, s);
    if (Math.abs(den) < 1e-12) continue;
    const r = dot(n, p0) / den;
    const q = mul(s, r);
    // Barycentric inside test.
    const v0 = sub(p1, p0), v1 = sub(p2, p0), v2 = sub(q, p0);
    const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1);
    const den2 = d00 * d11 - d01 * d01;
    const bv = (d11 * d20 - d01 * d21) / den2, bw = (d00 * d21 - d01 * d20) / den2, bu = 1 - bv - bw;
    const miss = Math.max(0, -bu, -bv, -bw);
    if (miss < bestMiss) [best, bestMiss] = [r, miss];
  }
  return best;
}

/**
 * A place where the drawn relief is levelled: every mesh vertex within
 * `reach` of the centre is set to `radius`, blending back to the real heights
 * by `fade`. A base sits on graded ground; this is how the drawn Moon and
 * the physics agree on it. Apply the same list in main.ts and in the sim.
 */
export interface Levelled {
  lat: number;
  lon: number;
  radius: number;
  reach: number;
  fade: number;
  /**
   * Within this distance, m, the physics' ground is the flat plane of the
   * site (its tangent plane at `radius`), which is what the base model is
   * built on. The drawn mesh, made of 7 km chords, lies up to 2.5 m under
   * it there; the base model's apron and pad plinths cover the gap.
   */
  apron?: number;
}

/** A VertexRadius with levelled patches pressed in. bodyRadius converts ground distance to angle. */
export function levelled(vertexRadius: VertexRadius, patches: readonly Levelled[], bodyRadius: number): VertexRadius {
  if (!patches.length) return vertexRadius;
  return (u, uvY) => {
    const r0 = vertexRadius(u, uvY);
    const lat = 90 - (1 - uvY) * 180, lon = u * 360 - 180;
    let r = r0;
    for (const p of patches) {
      const dist = rangeBearing(p.lat, p.lon, lat, lon, bodyRadius).range;
      if (dist >= p.fade) continue;
      const k = dist <= p.reach ? 1 : 1 - smooth((dist - p.reach) / (p.fade - p.reach));
      r = r + (p.radius - r) * k;
    }
    return r;
  };
}
const smooth = (x: number) => x * x * (3 - 2 * x);

/**
 * A Ground that reads the drawn relief mesh, optionally levelled under sites,
 * with each site's apron as a true plane. Use the same `patches` (levelledFor)
 * as main.ts uses for the mesh.
 */
export function terrainGround(map: HeightMap, bodyRadius: number, patches: readonly Levelled[] = [], segW = RELIEF_SEGMENTS.w, segH = RELIEF_SEGMENTS.h): Ground {
  const vr = levelled((u, y) => heightMapRadius(map, u, y), patches, bodyRadius);
  return (lat, lon) => apronGround(lat, lon, patches, bodyRadius) ?? meshGroundRadius(lat, lon, vr, segW, segH);
}

/** The ground radius on a site's flat apron, or null if (lat, lon) is on none. */
export function apronGround(lat: number, lon: number, patches: readonly Levelled[], bodyRadius: number): number | null {
  for (const p of patches) {
    if (!p.apron) continue;
    const { range } = rangeBearing(p.lat, p.lon, lat, lon, bodyRadius);
    if (range > p.apron) continue;
    // The ray from the centre meets the tangent plane at radius / cos(angle).
    const c = dot(fixedDir(p.lat, p.lon), fixedDir(lat, lon));
    return p.radius / c;
  }
  return null;
}

/** Ground from the mean radius plus any site aprons (for a body with no height data). */
export function smoothGround(body: Body, patches: readonly Levelled[] = []): Ground {
  return (lat, lon) => apronGround(lat, lon, patches, body.def.radius) ?? body.def.radius;
}

/** The highest and lowest ground of a body, m relative to its mean radius. */
export interface TerrainRange {
  min: number;
  max: number;
}

/** Range of a height map (relative to bodyRadius). */
export function terrainRange(map: HeightMap, bodyRadius: number): TerrainRange {
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < map.data.length; k++) {
    const h = map.data[k];
    if (h < lo) lo = h;
    if (h > hi) hi = h;
  }
  return { min: map.base + map.scale * lo - bodyRadius, max: map.base + map.scale * hi - bodyRadius };
}

/** The Moon's relief as installed (moon_height.bin), measured: lowest -8593 m (South Pole-Aitken), highest +10448 m. */
export const MOON_TERRAIN: TerrainRange = { min: -8593, max: 10448 };

/**
 * Mars's relief as installed (mars_height.bin, built by tools/mola/build.mjs
 * from the MOLA global topography, heights over the areoid put on the mean
 * radius), measured: lowest -8135 m (Hellas), highest +21159.5 m (Olympus Mons).
 */
export const MARS_TERRAIN: TerrainRange = { min: -8135, max: 21159.5 };

/**
 * Every body with a measured height map installed (public/textures/<id>_height.json
 * + .bin, read by main.ts), with the range of its samples over the mean
 * radius: the one list. Such a body's ground is the map (sim/landings.ts
 * heightMapGround), its globe is drawn from the map (main.ts loadTerrain, lit
 * by <id>_normal.jpg), and its bases are placed by hand (worldground.ts
 * SOL_BASES `at` with a groundRadius; Midbay Hard here), since they must not
 * depend on whether the map has arrived yet. The range is known before the
 * map is fetched, so the safe orbits and the landing guidance never wait for it.
 */
/**
 * Titan's relief as installed (titan_height.bin, built by tools/titan/build.mjs
 * from Corlies et al. 2017's global topography: measured by Cassini over 14% of
 * the surface, interpolated between), with its seas held flat at their levels,
 * measured: lowest -1693 m, highest +754 m. Kraken, Ligeia and Punga Maria stand
 * at -1090 m. Its seas and lakes: sim/liquid.ts (the unit map).
 */
export const TITAN_TERRAIN: TerrainRange = { min: -1693.05, max: 754.45 };

export const HEIGHT_MAP_TERRAIN: ReadonlyMap<string, TerrainRange> = new Map([['moon', MOON_TERRAIN], ['mars', MARS_TERRAIN], ['titan', TITAN_TERRAIN]]);

/**
 * Lowest safe circular-orbit height above the MEAN radius for a body whose
 * ground reaches terrain.max: the peaks plus a margin (5 km, or 0.5% of the
 * radius if more). The ship's physics treats the body as a smooth ball; this
 * is what keeps an autopilot out of the mountains. Moon: 19.1 km.
 * (Airless half of sim/loworbit.ts lowestOrbit, which adds the air.)
 */
export function minSafeOrbitHeight(body: Pick<Body, 'def'>, terrain: TerrainRange = { min: 0, max: 0 }): number {
  return Math.max(0, terrain.max) + Math.max(5000, 0.005 * body.def.radius);
}

// =====================================================================
// 3. Sites and pads
// =====================================================================

export interface Pad {
  /** Painted number. */
  id: string;
  /** Centre, metres east and north of the site's origin, on the site's level ground. */
  east: number;
  north: number;
  /** Radius of the flat, marked landing surface, m (the blast berm stands just outside it). */
  radius: number;
}

export interface SurfaceSite {
  id: string;
  name: string;
  /** Id of the body it stands on. */
  body: string;
  lat: number;
  lon: number;
  /** Distance from the body's centre to the site's levelled ground, m. */
  groundRadius: number;
  pads: Pad[];
  /** The ground is levelled to groundRadius out to `reach`, m, blending back by `fade`; within `apron` it is the site's flat plane. */
  level: { reach: number; fade: number; apron: number };
  /** One line for the trade screen and the HUD. */
  blurb: string;
}

/**
 * Midbay Hard. A "hard" is a firm beach where boats are run up and worked
 * on; this one lies in Sinus Medii, the Bay of the Centre, on the lunar
 * equator just east of the prime meridian.
 *
 * Why here and not at the south pole: the game's lunar traffic (Port
 * Tranquil, and the autopilot's arrival) circles over the Moon's equator, so
 * an equatorial site is passed on every orbit and can be reached with no
 * plane change and no wait; a polar site needs a polar orbit and a costly
 * plane change (about 1.6 km/s at low orbit) or a dedicated transfer. Sinus
 * Medii is also flat mare, under 100 m of relief within 10 km, and sits
 * under the Earth: the Earth stands always near the zenith, so the base is
 * never out of touch. Ice for the tank farm is hauled from the polar
 * traps, which is good business for later.
 *
 * The site centre is placed exactly on a vertex of the drawn relief mesh
 * (lat 0, lon 1.40625 = column 774, row 384 of 1536 x 768) so the drawn
 * ground at the centre is the vertex's own height. groundRadius is that
 * vertex's height from moon_height.bin (-680.5 m; checked by the tests).
 * The four pads stand 750 m out, clear of each other's blast and of the
 * habitat; ships come in from the west along the equator.
 */
export const MIDBAY: SurfaceSite = {
  id: 'midbay',
  name: 'Midbay Hard',
  body: 'moon',
  lat: 0,
  lon: 1.40625,
  groundRadius: 1737400 - 680.5,
  pads: [
    { id: '1', east: -650, north: 380, radius: 85 },
    { id: '2', east: -650, north: -380, radius: 85 },
    { id: '3', east: 650, north: 380, radius: 85 },
    { id: '4', east: 650, north: -380, radius: 85 },
  ],
  level: { reach: 12000, fade: 30000, apron: 1500 },
  blurb: 'Landing ground and fuel works on the lunar equator, under the Earth. Ice, oxygen, propellant.',
};

export const SITES: SurfaceSite[] = [MIDBAY];

/** The levelled patches for a body's sites, for terrainGround and for main.ts's relief mesh. */
export const levelledFor = (bodyId: string, sites: readonly SurfaceSite[] = SITES): Levelled[] =>
  sites.filter((s) => s.body === bodyId).map((s) => ({ lat: s.lat, lon: s.lon, radius: s.groundRadius, reach: s.level.reach, fade: s.level.fade, apron: s.level.apron }));

/** Where a site's local frame is at time t, relative to the body's centre in system axes. */
export interface SiteFrame {
  /** The ground point at (east 0, north 0). */
  origin: Vec3;
  /** Its velocity (the turning ground), m/s. */
  vel: Vec3;
  east: Vec3;
  north: Vec3;
  up: Vec3;
  /** Turns local axes (x east, y north, z up) into system axes; for placing the base model. */
  q: Quat;
  /** Angular velocity of the ground, system axes. */
  w: Vec3;
}

/** A local frame at any surface point (a site, a pad or anywhere). */
export function pointFrame(body: Body, lat: number, lon: number, groundRadius: number, t: number): SiteFrame {
  const f = bodyFrame(body, t);
  const l = enu(lat, lon);
  const east = fromFixedAxes(f, l.east), north = fromFixedAxes(f, l.north), up = fromFixedAxes(f, l.up);
  const origin = mul(up, groundRadius);
  return { origin, vel: cross(f.w, origin), east, north, up, q: qFromAxes(east, north, up), w: f.w };
}

export const siteFrame = (body: Body, site: SurfaceSite, t: number): SiteFrame => pointFrame(body, site.lat, site.lon, site.groundRadius, t);

/** A state (relative to the body's centre, system axes) in a local frame: position east/north/up from the frame's origin, velocity relative to the ground. */
export function toLocal(fr: SiteFrame, r: Vec3, v: Vec3): { p: Vec3; u: Vec3 } {
  const d = sub(r, fr.origin), dv = sub(v, cross(fr.w, r));
  return { p: vec3(dot(d, fr.east), dot(d, fr.north), dot(d, fr.up)), u: vec3(dot(dv, fr.east), dot(dv, fr.north), dot(dv, fr.up)) };
}

/** The reverse of toLocal. */
export function fromLocal(fr: SiteFrame, p: Vec3, u: Vec3): { r: Vec3; v: Vec3 } {
  const along = (a: Vec3) => add(add(mul(fr.east, a.x), mul(fr.north, a.y)), mul(fr.up, a.z));
  const r = add(fr.origin, along(p));
  return { r, v: add(along(u), cross(fr.w, r)) };
}

/** A pad's latitude and longitude. */
export function padLatLon(site: SurfaceSite, pad: Pad, bodyRadius = site.groundRadius): { lat: number; lon: number } {
  return offsetLatLon(site.lat, site.lon, pad.east, pad.north, bodyRadius);
}

// =====================================================================
// 4. Touchdown
// =====================================================================

/** The ship's landing gear, as the touchdown rules see it. */
export interface Gear {
  /** Distance from the ship's origin back along its nose axis to the feet, m. */
  foot: number;
  /** Radius of the circle the feet stand on, m. */
  span: number;
}

/**
 * The Packet standing tail-down on its legs: the drive bell's rim is 56.25 m
 * behind her origin; the feet reach 2.25 m past it (src/render/ships/lander.ts
 * buildLandingLegs) on a 16 m radius.
 */
export const PACKET_GEAR: Gear = { foot: 58.5, span: 16 };

/**
 * Touchdown limits for a 112 m ship landing on her tail.
 *   Gentle:  down <= 2 m/s, sideways <= 1 m/s, within 5 deg of upright,
 *            turning under 1 deg/s. The legs take it.
 *   Hard:    the legs bottom out; damage rises as the square of the speed
 *            past the 2 m/s the legs absorb, (s - 2)^2 / (6 - 2)^2, where s
 *            folds in half the sideways speed as the station collision rule
 *            does. At 6 m/s an undamaged ship is lost (collision.ts WRECK).
 *   Crash:   down past 6 m/s, sideways past 3 m/s, more than 12 deg from
 *            upright, or turning faster than 4 deg/s: a ship this tall
 *            falls over.
 */
export const TOUCHDOWN = {
  down: 2, side: 1, tilt: 5 * D, rate: 1 * D,
  wreck: 6, sideCrash: 3, tiltCrash: 12 * D, rateCrash: 4 * D,
};

/** The ship's motion at the moment the feet meet the ground. */
export interface Contact {
  /** Speed into the ground, m/s, positive downward. */
  down: number;
  /** Speed across the ground, m/s. */
  side: number;
  /** Angle between the ship's nose and local up, rad. */
  tilt: number;
  /** Rate of turn, rad/s. */
  rate: number;
  /** Where the ship's centre line meets the ground. */
  lat: number;
  lon: number;
  /** Slope of the ground there: its normal against the vertical from the centre, rad (contactState fills it). */
  slope?: number;
  /** Angle between the ship's nose and the ground's normal, rad: how squarely her legs meet it (contactState fills it). */
  normalTilt?: number;
}

export interface Touchdown {
  /** 'pad' gentle on a pad; 'ground' gentle on open ground; 'hard' damaged but standing; 'crash' lost. */
  kind: 'pad' | 'ground' | 'hard' | 'crash';
  /** The pad she stands on, if her whole footprint is on one. */
  site: SurfaceSite | null;
  pad: Pad | null;
  /** Hull lost, 0..1 (1 = destroyed). */
  damage: number;
  /** The blow, m/s. */
  impact: number;
  reason: string;
  /** Held by her anchors on a small rock: she stands square to the ground (settleSquare). */
  anchored?: boolean;
  /** Too fast for the anchors to bite on a small rock: she rebounds instead of standing (ship.ts). */
  bounce?: boolean;
  /** Held nose-first by her rock grapple (src/sim/grapple.ts): she stands as settleNose has her. */
  clamped?: boolean;
}

/** Which pad (if any) a point is on, with the whole gear footprint inside the pad's flat. */
export function padAt(lat: number, lon: number, bodyId: string, span: number, sites: readonly SurfaceSite[] = SITES): { site: SurfaceSite; pad: Pad; offset: number } | null {
  for (const site of sites) {
    if (site.body !== bodyId) continue;
    const { range } = rangeBearing(site.lat, site.lon, lat, lon, site.groundRadius);
    if (range > 5000) continue;
    for (const pad of site.pads) {
      const p = padLatLon(site, pad);
      const off = rangeBearing(p.lat, p.lon, lat, lon, site.groundRadius).range;
      if (off + span <= pad.radius) return { site, pad, offset: off };
    }
  }
  return null;
}

/** Radius of a base's first ring of hard standing round its pads, m (sim/porttrack.ts groundSpot). */
export const hardStandingR0 = (pads: readonly { east: number; north: number }[]): number =>
  Math.max(300, ...pads.map((p) => Math.hypot(p.east, p.north) + 250));
/** How far from a base's point she still counts as at the base (pads, apron and three rings of hard standing), m. */
export const baseReach = (site: SurfaceSite): number => hardStandingR0(site.pads) + 500;

/** The base whose ground (pads or hard standing) (lat, lon) is on, if any. */
export function baseAt(lat: number, lon: number, bodyId: string, sites: readonly SurfaceSite[] = SITES): SurfaceSite | null {
  let best: SurfaceSite | null = null, bd = Infinity;
  for (const site of sites) {
    if (site.body !== bodyId) continue;
    const { range } = rangeBearing(site.lat, site.lon, lat, lon, site.groundRadius);
    if (range <= baseReach(site) && range < bd) { bd = range; best = site; }
  }
  return best;
}

/** Judge a touchdown anywhere. Pads are a bonus: the same rules hold on open ground. */
export function classifyTouchdown(c: Contact, bodyId: string, gear: Gear = PACKET_GEAR, sites: readonly SurfaceSite[] = SITES): Touchdown {
  const T = TOUCHDOWN;
  const on = padAt(c.lat, c.lon, bodyId, gear.span, sites);
  const site = on?.site ?? null, pad = on?.pad ?? null;
  const impact = Math.hypot(Math.max(0, c.down), 0.5 * c.side);
  const fmt = (x: number) => x.toFixed(1);
  if (c.down > T.wreck || c.side > T.sideCrash || c.tilt > T.tiltCrash || c.rate > T.rateCrash) {
    const why = c.down > T.wreck ? `struck at ${fmt(c.down)} m/s` : c.side > T.sideCrash ? `skidded at ${fmt(c.side)} m/s and toppled`
      : c.tilt > T.tiltCrash ? `came down ${fmt(c.tilt / D)} deg off upright and toppled` : `came down turning and toppled`;
    return { kind: 'crash', site, pad, damage: 1, impact, reason: why };
  }
  const gentle = c.down <= T.down && c.side <= T.side && c.tilt <= T.tilt && c.rate <= T.rate;
  if (gentle) {
    return { kind: pad ? 'pad' : 'ground', site, pad, damage: 0, impact, reason: pad ? `down on ${site!.name} pad ${pad.id}` : 'down on open ground' };
  }
  // Legs bottomed out, or she rocked on them.
  const speedPart = ((Math.max(T.down, impact) - T.down) / (T.wreck - T.down)) ** 2;
  const rockPart = 0.15 * Math.max(0, (c.tilt - T.tilt) / (T.tiltCrash - T.tilt)) + 0.15 * Math.max(0, (c.rate - T.rate) / (T.rateCrash - T.rate))
    + 0.15 * Math.max(0, (c.side - T.side) / (T.sideCrash - T.side));
  const damage = Math.min(1, speedPart + rockPart);
  if (damage >= 1) return { kind: 'crash', site, pad, damage: 1, impact, reason: `struck at ${fmt(impact)} m/s` };
  return { kind: 'hard', site, pad, damage, impact, reason: `hard landing at ${fmt(c.down)} m/s` };
}

/** The ship's nose (+x) in system axes. */
export const noseOf = (q: Quat): Vec3 => qrotate(q, vec3(1, 0, 0), vec3());

/**
 * Where the ship's feet are over the actual ground, and how she is moving
 * against it. r, v relative to the body's centre in system axes; q, w the
 * ship's attitude and turn rate (ship axes, as Ship.q, Ship.w).
 */
export function contactState(body: Body, t: number, r: Vec3, v: Vec3, q: Quat, w: Vec3, ground: Ground, gear: Gear = PACKET_GEAR): Contact & { height: number; ground: number } {
  const nose = noseOf(q);
  const feet = sub(r, mul(nose, gear.foot));
  const f = bodyFrame(body, t);
  const rf = toFixedAxes(f, feet);
  const ll = latLon(rf);
  const up = unit(feet);
  const rel = sub(v, cross(f.w, r));
  const vUp = dot(rel, up);
  const side = len(sub(rel, mul(up, vUp)));
  const n = fromFixedAxes(f, groundNormal(ground, ll.lat, ll.lon, 0.25, ll.radius));
  const g = ground(ll.lat, ll.lon, ll.radius);
  return {
    ground: g,
    height: ll.radius - g,
    down: -vUp, side, tilt: Math.acos(clamp(dot(nose, up), -1, 1)), rate: len(w), lat: ll.lat, lon: ll.lon,
    slope: Math.acos(clamp(dot(n, up), -1, 1)), normalTilt: Math.acos(clamp(dot(nose, n), -1, 1)),
  };
}

// =====================================================================
// 5. Landed and lifting off
// =====================================================================

/**
 * A ship standing on the ground. Plain data: save it as it is. The ship is
 * carried round by the turning body, as a docked ship is carried by its
 * station. Nothing snaps: she stays where her feet touched.
 */
export interface Landed {
  body: string;
  lat: number;
  lon: number;
  /** Ground radius where she stands, m. */
  groundRadius: number;
  /** Height of the ship's origin above that ground, along local up (gear.foot when upright). */
  height: number;
  /** Attitude in local axes (x east, y north, z up). */
  q: Quat;
  /**
   * The axis she stands along, local axes, when it is not straight up: on a
   * small rock, anchored square to sloping ground (settleSquare). Her origin
   * is `height` along it from the ground point.
   */
  up?: Vec3;
  /**
   * Held nose-first by a rock grapple (src/sim/grapple.ts; settleNose), not
   * standing on her legs: `up` is then her axis reversed (from the pads back
   * to her origin) and `height` the distance from the pads to her origin.
   */
  clamped?: boolean;
  /**
   * On a floating station's deck (sim/aerostat.ts): its id. lat and lon are
   * then in the deck frame (aerostat.ts deckBody), which carries her round
   * with the station.
   */
  deck?: string;
}

/** Ship axes for standing upright: nose (x) up, port (y) east, roof (z) north. */
export const UPRIGHT: Quat = qFromAxes(vec3(0, 0, 1), vec3(1, 0, 0), vec3(0, 1, 0));

/**
 * Settle a ship that has just touched down gently (or hard): she stands
 * upright on her legs where she touched, keeping her heading (which way her
 * roof faced).
 */
export function settle(body: Body, t: number, r: Vec3, q: Quat, ground: Ground, gear: Gear = PACKET_GEAR): Landed {
  const nose = noseOf(q);
  const feet = sub(r, mul(nose, gear.foot));
  const f = bodyFrame(body, t);
  const ll = latLon(toFixedAxes(f, feet));
  const fr = pointFrame(body, ll.lat, ll.lon, 0, t);
  // Heading: the roof (+z ship) projected onto the local level.
  const roof = qrotate(q, vec3(0, 0, 1), vec3());
  let hx = dot(roof, fr.east), hy = dot(roof, fr.north);
  if (Math.hypot(hx, hy) < 1e-6) {
    const port = qrotate(q, vec3(0, 1, 0), vec3());
    [hx, hy] = [-dot(port, fr.north), dot(port, fr.east)];
  }
  const hd = Math.atan2(hx, hy); // from north towards east
  const roofL = vec3(Math.sin(hd), Math.cos(hd), 0), noseL = vec3(0, 0, 1);
  const portL = cross(roofL, noseL);
  return { body: body.def.id, lat: ll.lat, lon: ll.lon, groundRadius: ground(ll.lat, ll.lon, ll.radius), height: gear.foot, q: qFromAxes(noseL, portL, roofL) };
}

/**
 * Settle square to the ground: as settle, but standing on her four feet where
 * they meet the ground instead of on the vertical. For a small rock, where
 * anchors hold her feet and her weight is far too small to tip her
 * (landings.ts anchorsHold). The ground under each foot (legs at 45, 135, 225
 * and 315 degrees round her, `span` out) sets the tilt: the plane through the
 * two diagonals; she rides high enough that no foot is below the ground, so on
 * uneven rock she rocks onto three and the fourth hangs a little.
 */
export function settleSquare(body: Body, t: number, r: Vec3, q: Quat, ground: Ground, gear: Gear = PACKET_GEAR): Landed {
  const base = settle(body, t, r, q, ground, gear);
  const l = enu(base.lat, base.lon);
  const toF = (v: Vec3) => add(add(mul(l.east, v.x), mul(l.north, v.y)), mul(l.up, v.z)); // local -> fixed
  const toL = (v: Vec3) => vec3(dot(v, l.east), dot(v, l.north), dot(v, l.up)); // fixed -> local
  const centre = mul(fixedDir(base.lat, base.lon), base.groundRadius);
  const onGround = (pF: Vec3) => { const ll = latLon(pF); return mul(fixedDir(ll.lat, ll.lon), ground(ll.lat, ll.lon, base.groundRadius + 1)); };
  const roof0 = qrotate(base.q, vec3(0, 0, 1), vec3());
  // Start from the slope over the feet's own spread, then refine on the feet themselves.
  const step = Math.max(1e-4, (gear.span / base.groundRadius) / D);
  let nL = toL(groundNormal(ground, base.lat, base.lon, step));
  let roofL = vec3(0, 1, 0), portL = vec3(1, 0, 0), lift = 0;
  for (let k = 0; k < 4; k++) {
    roofL = sub(roof0, mul(nL, dot(roof0, nL)));
    if (len(roofL) < 1e-6) roofL = sub(vec3(0, 1, 0), mul(nL, nL.y));
    roofL = unit(roofL);
    portL = cross(roofL, nL);
    const feet = [0, 1, 2, 3].map((i) => {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const off = add(mul(portL, Math.cos(a) * gear.span), mul(roofL, Math.sin(a) * gear.span));
      return toL(sub(onGround(add(centre, toF(off))), centre)); // the ground under that foot, local, from the centre point
    });
    let n = unit(cross(sub(feet[2], feet[0]), sub(feet[3], feet[1])));
    if (!Number.isFinite(n.x)) break;
    if (n.z < 0) n = mul(n, -1);
    nL = n;
    lift = Math.max(...feet.map((g) => dot(g, nL)));
  }
  roofL = sub(roof0, mul(nL, dot(roof0, nL)));
  if (len(roofL) < 1e-6) roofL = sub(vec3(0, 1, 0), mul(nL, nL.y));
  roofL = unit(roofL);
  portL = cross(roofL, nL);
  // Over a hump the feet may stand lower than the ground under her middle, as far as the drive bell allows
  // (its rim is 2.25 m above the feet: PACKET_GEAR); keep it 0.25 m clear.
  return { ...base, height: gear.foot + Math.max(-2, lift), q: qFromAxes(nL, portL, roofL), up: nL };
}

/**
 * Clamped nose-first (a rock grapple, src/sim/grapple.ts): she is held as she
 * met the ground, at the attitude she had; nothing turns her square. The
 * grapple's pads, `reach` metres forward of her origin along her nose, sit on
 * the ground where her axis meets it; she hangs off them, her drive pointing
 * out into space. A pure function of her state, like settle.
 */
export function settleNose(body: Body, t: number, r: Vec3, q: Quat, ground: Ground, reach: number): Landed {
  const nose = noseOf(q);
  const f = bodyFrame(body, t);
  const ll = latLon(toFixedAxes(f, add(r, mul(nose, reach))));
  const fr = pointFrame(body, ll.lat, ll.lon, 0, t);
  const back = mul(nose, -1);
  const up = unit(vec3(dot(back, fr.east), dot(back, fr.north), dot(back, fr.up)));
  const inv: Quat = [-fr.q[0], -fr.q[1], -fr.q[2], fr.q[3]];
  return { body: body.def.id, lat: ll.lat, lon: ll.lon, groundRadius: ground(ll.lat, ll.lon, ll.radius), height: reach, q: qmul(inv, q), up, clamped: true };
}

/** Where a landed ship is at time t: position and velocity relative to the body's centre (system axes) and attitude. */
export function landedState(body: Body, landed: Landed, t: number): { r: Vec3; v: Vec3; q: Quat; frame: SiteFrame } {
  const fr = pointFrame(body, landed.lat, landed.lon, landed.groundRadius, t);
  const a = landed.up ?? vec3(0, 0, 1);
  const { r, v } = fromLocal(fr, mul(a, landed.height), vec3());
  return { r, v, q: qmul(fr.q, landed.q), frame: fr };
}

/**
 * Lift-off: the free-flight state to hand back to the ship. She leaves with
 * the ground's own motion plus `rise` m/s up her local vertical (the first
 * push of the drive; 0 to hand over at rest and let the drive do it).
 */
export function liftOff(body: Body, landed: Landed, t: number, rise = 0): { r: Vec3; v: Vec3; q: Quat } {
  const s = landedState(body, landed, t);
  const a = landed.up ?? vec3(0, 0, 1);
  const dir = add(add(mul(s.frame.east, a.x), mul(s.frame.north, a.y)), mul(s.frame.up, a.z));
  return { r: s.r, v: add(s.v, mul(dir, rise)), q: s.q };
}

// =====================================================================
// 6. The manual-landing readout
// =====================================================================

export interface SurfaceReadout {
  lat: number;
  lon: number;
  /** Ground radius below, m. */
  ground: number;
  /** Feet above the actual ground below, m (radar altitude). */
  altitude: number;
  /** Ship's origin above the mean radius, m. */
  altitudeMean: number;
  /** Up positive, m/s, relative to the ground. */
  vVert: number;
  /** Across the ground, m/s. */
  vHoriz: number;
  /** Direction of travel across the ground, degrees from north towards east. */
  track: number;
  /** Angle of the nose from local up, degrees. */
  tilt: number;
  /** Local gravity (less the centrifugal relief of sideways speed), m/s^2. */
  gravity: number;
  /** Seconds to hitting the ground at present rates, drive off. Infinity if not falling. */
  timeToImpact: number;
  /**
   * The suicide-burn cue: the altitude at which full thrust straight up must
   * start to arrive at the ground with no downward speed, m. Compare with
   * altitude; burnIn is the time left before that height is reached.
   */
  burnHeight: number;
  burnIn: number;
  /** Distance to stop the sideways speed at full thrust, m. */
  stopDistance: number;
  /** The nearest pad (or site) within `reach`, if any. */
  nearest: { site: SurfaceSite; pad: Pad | null; range: number; bearing: number } | null;
  /** What the ground below is (worldground.ts Material: 'sea' over open liquid), where the game knows it. */
  material?: string;
}

/**
 * Everything a pilot needs to put a ship down by hand anywhere: works over any
 * body, with or without height data, with or without a site in reach.
 */
export function surfaceReadout(
  body: Body, t: number, r: Vec3, v: Vec3, q: Quat, ground: Ground,
  opts: { accel: number; gear?: Gear; sites?: readonly SurfaceSite[]; reach?: number } ,
): SurfaceReadout {
  const gear = opts.gear ?? PACKET_GEAR;
  const f = bodyFrame(body, t);
  const nose = noseOf(q);
  const rf = toFixedAxes(f, r);
  const ll = latLon(rf);
  const g0 = ground(ll.lat, ll.lon, ll.radius);
  const up = unit(r);
  const rel = sub(v, cross(f.w, r));
  const vVert = dot(rel, up);
  const horiz = sub(rel, mul(up, vVert));
  const vHoriz = len(horiz);
  const l = enu(ll.lat, ll.lon);
  const hf = toFixedAxes(f, horiz);
  const track = ((Math.atan2(dot(hf, l.east), dot(hf, l.north)) / D) + 360) % 360;
  const tiltR = Math.acos(clamp(dot(nose, up), -1, 1));
  // Lowest point of the ship: her feet when tail-down; at worst her other end.
  const footDrop = gear.foot * Math.max(Math.cos(tiltR), -1);
  const altitude = ll.radius - g0 - Math.max(footDrop, 0) - Math.max(0, -footDrop);
  const rm = ll.radius;
  const gravity = body.def.mu / (rm * rm) - (vHoriz * vHoriz) / rm;
  // Time to impact: h + vz t - g t^2 / 2 = 0.
  let timeToImpact = Infinity;
  if (altitude <= 0) timeToImpact = 0;
  else if (gravity > 1e-9) timeToImpact = (vVert + Math.sqrt(vVert * vVert + 2 * gravity * altitude)) / gravity;
  else if (vVert < 0) timeToImpact = altitude / -vVert;
  // Suicide burn: falling at speed s now, after time tau the speed is s + g tau and the
  // height h - s tau - g tau^2 / 2; full thrust then stops it in (s + g tau)^2 / (2 (a - g)).
  const a = opts.accel, net = a - Math.max(gravity, 0);
  const fall = Math.max(0, -vVert);
  const burnHeight = net > 0 ? (fall * fall) / (2 * net) : Infinity;
  let burnIn = Infinity;
  if (net > 0 && altitude > 0) {
    // Solve h - s tau - g tau^2/2 = (s + g tau)^2 / (2 net) for tau >= 0.
    const g = Math.max(gravity, 0), s = -vVert;
    const A = g / 2 + (g * g) / (2 * net), B = s + (s * g) / net, C = (s * s) / (2 * net) - altitude;
    if (C >= 0) burnIn = 0;
    else if (A > 1e-12) burnIn = (-B + Math.sqrt(B * B - 4 * A * C)) / (2 * A);
    else if (B > 0) burnIn = -C / B;
  }
  const stopDistance = (vHoriz * vHoriz) / (2 * a);
  // Nearest place to land.
  let nearest: SurfaceReadout['nearest'] = null;
  const reach = opts.reach ?? 300e3;
  for (const site of opts.sites ?? SITES) {
    if (site.body !== body.def.id) continue;
    const s = rangeBearing(ll.lat, ll.lon, site.lat, site.lon, site.groundRadius);
    if (s.range > reach) continue;
    let pick: { pad: Pad | null; range: number; bearing: number } = { pad: null, ...s };
    if (s.range < 20e3) {
      for (const pad of site.pads) {
        const p = padLatLon(site, pad);
        const pr = rangeBearing(ll.lat, ll.lon, p.lat, p.lon, site.groundRadius);
        if (pick.pad === null || pr.range < pick.range) pick = { pad, ...pr };
      }
    }
    if (!nearest || pick.range < nearest.range) nearest = { site, ...pick };
  }
  return {
    lat: ll.lat, lon: ll.lon, ground: g0, altitude, altitudeMean: ll.radius - body.def.radius,
    vVert, vHoriz, track, tilt: tiltR / D, gravity, timeToImpact, burnHeight, burnIn, stopDistance, nearest,
  };
}

// =====================================================================
// 7. Guidance (an optional autopilot over the hand controls)
// =====================================================================

/** Where to land: any point. */
export interface Aim {
  lat: number;
  lon: number;
  groundRadius: number;
  /**
   * Through air (entry.ts): the airbrake's gate over the aim, m (default
   * ENTRY.gate); with `side`, over the side point `via`.
   */
  gate?: number;
  /**
   * A side approach (a floating station's lower decks, sim/aerostat.ts
   * sideApproach): the airbrake ends over `via` (m east and north of the
   * aim, beside the stack); she comes down there to `hover` m (her feet)
   * over the aim's height, slides in level to over the aim, and comes
   * straight down; lifting off, the same backwards, then straight up to
   * `climb` m over the aim before she pitches over (SurfacePilot).
   */
  side?: { via: { x: number; y: number }; hover: number; climb: number };
}

export const aimAt = (lat: number, lon: number, ground: Ground): Aim => ({ lat, lon, groundRadius: ground(lat, lon) });
/** Aim at a pad's centre, on the site's flat apron. */
export function aimAtPad(site: SurfaceSite, pad: Pad): Aim {
  const p = padLatLon(site, pad);
  const c = dot(fixedDir(site.lat, site.lon), fixedDir(p.lat, p.lon));
  return { lat: p.lat, lon: p.lon, groundRadius: site.groundRadius / c };
}

/** What the guidance asks of the ship: point the nose (the drive's axis) along dir and fire at throttle. */
export interface Command<P extends string> {
  /** Unit, system axes. */
  dir: Vec3;
  /** 0..1 of the main drive. */
  throttle: number;
  phase: P;
  status: string;
  /** Nothing will change for this long, s: the caller may step (or warp) up to it. */
  wait: number;
  /** Descent only: the braking phase's fixed arrival time at the gate. Pass it back in with the phase. */
  tf?: number;
}

export type DescentPhase = 'deorbit' | 'deorbit-burn' | 'coast' | 'braking' | 'terminal' | 'down';

export interface DescentPlan {
  body: Body;
  aim: Aim;
  /** Main drive at full throttle, m/s^2. */
  accel: number;
  gear: Gear;
  /** Periapsis of the descent orbit above the aim point's ground, m. Default 15 km (keep it above the terrain on the way in: minSafeOrbitHeight). */
  periapsis?: number;
  /** Braking ends here: this high over the aim point (feet above ground), m. Default 800. */
  gate?: number;
  /** ...descending at this speed, m/s. Default 12. */
  gateSpeed?: number;
  /** Braking is planned at this share of full thrust on average, leaving the rest for the profile's peak and corrections. Default 0.6. */
  share?: number;
  /**
   * A body with air: height over the mean radius below which she must not
   * coast (landings.ts airLimits; heating). Drag takes her below the
   * vacuum path; falling under it she holds her height on the drive
   * (guideDescent's coast: only gravity less what her speed carries, and the
   * air's push, at near-orbital speed a few percent of her weight) until the
   * braking would start anyway. Starting the braking there instead, often
   * thousands of km short, flew a long gentle burn that sagged deep into the
   * air at km/s (Mars: down to 17 km at 1.9 km/s) and crashed when drag was
   * a little more than the guidance allowed for.
   */
  airFloor?: number;
  /**
   * The same floor at any speed (landings.ts airFloorAt): through the
   * braking she is kept above the floor for her speed then, so she sinks
   * into the air only as she slows.
   */
  airFloorAt?: (v: number) => number;
}

/** The ship's state as the guidance needs it: relative to the body's centre, system axes. */
export interface GuideState {
  t: number;
  r: Vec3;
  v: Vec3;
  /** The drive's present axis, if known: throttle is held back until the nose is near the asked direction. */
  nose?: Vec3;
  /** In air: the air's push on her now, m/s^2, system axes (the terminal descent feeds it forward). */
  drag?: Vec3;
}

/** Throttle held back while the nose is off the asked direction: full within 5 deg, none past 25. */
function aligned(throttle: number, dir: Vec3, nose?: Vec3): number {
  if (!nose) return throttle;
  const c = dot(dir, nose);
  return throttle * clamp((c - Math.cos(25 * D)) / (Math.cos(5 * D) - Math.cos(25 * D)), 0, 1);
}

const gravityAt = (mu: number, r: Vec3) => mul(r, -mu / len(r) ** 3);

function aimPoint(p: DescentPlan, t: number, above: number) {
  const fr = pointFrame(p.body, p.aim.lat, p.aim.lon, p.aim.groundRadius, t);
  return { fr, r: add(fr.origin, mul(fr.up, above)) };
}

/** The hold's push back along her track, as a share of its push up (holdOverAir): the nose 73 deg up from retrograde. */
const HOLD_BACK = 0.3;

/**
 * Coasting down to a world's air floor (DescentPlan.airFloor), before the
 * braking is due: below it, the push that holds her height (null above it,
 * where she coasts on). Up: gravity less what her speed across carries (at
 * near-orbital speed little), the air's push taken off, and the sink rate
 * eased to a slow climb back to the floor; tilted back a little
 * (HOLD_BACK), so the nose is part of the way to the braking's direction and
 * the small push along it takes a little of the speed the braking must take
 * anyway. Mars, the pinnace from 220 km: about 8 min and 440 m/s.
 */
function holdOverAir(p: DescentPlan, s: GuideState, floor: number): { dir: Vec3; need: number } | null {
  const R = p.body.def.radius, rm = len(s.r), h = rm - R;
  const up = mul(s.r, 1 / rm);
  const vUp = dot(s.v, up);
  if (h > floor) return null;
  const vAcross = sub(s.v, mul(up, vUp));
  const vh = len(vAcross);
  const geff = p.body.def.mu / (rm * rm) - (vh * vh) / rm;
  const vWant = clamp((floor - h) / 60, 0, 20);
  const dUp = s.drag ? dot(s.drag, up) : 0;
  const aUp = Math.max(0, geff + (vWant - vUp) / 15 - dUp);
  if (aUp <= 0) return null;
  const back = vh > 1 ? mul(vAcross, -1 / vh) : vec3();
  const a = add(mul(up, aUp), mul(back, HOLD_BACK * aUp));
  return { dir: unit(a), need: len(a) };
}

/**
 * The braking's acceleration `a` (system axes, the air's push included),
 * with its upward part raised where needed to keep her over the air's floor
 * for her present speed (DescentPlan.airFloorAt): sinking toward it no faster
 * than a 30 s approach, and climbing back to it if under it. The guidance's
 * fixed arrival time then has her make up the difference on the way.
 */
function keepOverFloor(p: DescentPlan, s: GuideState, a: Vec3, floorAt: (v: number) => number): Vec3 {
  const R = p.body.def.radius, rm = len(s.r), h = rm - R;
  const up = mul(s.r, 1 / rm);
  const vUp = dot(s.v, up), vm = len(s.v);
  const f = floorAt(vm);
  if (f <= 0 || h > f + 30 * Math.max(0, -vUp) + 2000) return a;
  const vh2 = Math.max(0, vm * vm - vUp * vUp);
  const geff = p.body.def.mu / (rm * rm) - vh2 / rm;
  const vWant = clamp((f - h) / 30, -200, 20);
  const need = geff + (vWant - vUp) / 10;
  const aUp = dot(a, up);
  return aUp >= need ? a : add(a, mul(up, need - aUp));
}

/**
 * The braking command: the thrust acceleration, quadratic in time, that
 * reaches the gate's position and velocity at time tf AND arrives there
 * thrusting straight up at hover (so the nose is already upright for the
 * terminal descent). With x = r_T - r - v T - (a_T + g) T^2 / 2 and
 * w = v_T - v - (a_T + g) T, the command now is a_T + 12 x / T^2 - 6 w / T
 * (T = time to go, g the mean of gravity here and at the gate).
 * With no tf (still coasting), T = 2 R / V, the constant-deceleration time;
 * the burn lights when that deceleration, V^2 / 2R, reaches `share` of full
 * thrust, and that T fixes tf. The quadratic profile then peaks at about 1.5
 * times the mean, so `share` is kept to 0.6.
 */
function brakingCommand(p: DescentPlan, s: GuideState, tf?: number) {
  const gate = p.gate ?? 800, gs = p.gateSpeed ?? 12;
  const mu = p.body.def.mu;
  let tgo = tf !== undefined ? Math.max(0.5, tf - s.t) : 300;
  let a = vec3(), R = 0, V = 0;
  for (let k = 0; k < (tf !== undefined ? 1 : 3); k++) {
    const { fr, r: rg } = aimPoint(p, s.t + tgo, gate + p.gear.foot);
    const vg = sub(fr.vel, mul(fr.up, gs));
    const dr = sub(rg, s.r), dv = sub(s.v, vg);
    R = len(dr); V = len(dv);
    if (tf === undefined) tgo = Math.max(1, (2 * R) / Math.max(V, 1e-3));
    const gGate = gravityAt(mu, rg);
    const aT = mul(gGate, -1);
    const g = mul(add(gravityAt(mu, s.r), gGate), 0.5);
    const ag = add(aT, g);
    const x = sub(rg, add(add(s.r, mul(s.v, tgo)), mul(ag, 0.5 * tgo * tgo)));
    const w = sub(vg, add(s.v, mul(ag, tgo)));
    a = add(aT, sub(mul(x, 12 / (tgo * tgo)), mul(w, 6 / tgo)));
  }
  return { a, tgo, R, V };
}

/**
 * Powered descent to any point, from a roughly circular orbit whose ground
 * track passes near it. The scheme:
 *
 *   deorbit       wait for the point half an orbit before the braking start;
 *   deorbit-burn  burn retrograde until periapsis is `periapsis` above the aim;
 *   coast         coast down; light the drive when stopping at the gate at
 *                 constant deceleration would need `share` of full thrust;
 *   braking       explicit guidance with a quadratic thrust profile (as
 *                 flown to the Moon in the 1960s) to a gate `gate` m over
 *                 the aim, descending at `gateSpeed`, arriving at a fixed
 *                 time tf set at ignition (tf = t + 1.5 R / V; carry tf from
 *                 the command back into the next call) and thrusting
 *                 straight up there, so no turn is needed for the descent;
 *   terminal      near-vertical descent: down at min(h / 6 s, sqrt(2 * 1.2 h),
 *                 40 m/s), never slower than 0.8 m/s, eased while still off
 *                 the aim or sliding; across, no faster than can be stopped
 *                 at half the lean allowed (40 deg high up, 15 deg at 40 m,
 *                 3 deg at the ground). The drive is never cut by the
 *                 guidance: the CALLER sets 'down' when its contact test
 *                 (contactState height <= 0) fires, so ground a little off
 *                 the aim's height is met at 0.8 m/s, not dropped onto.
 *   down          on the ground (set by the caller): drive off.
 *
 * Measured (surface.test.ts, the Packet at 9.81 m/s^2, nose turning at
 * 0.05 rad/s): from 50 km, 1.93 km/s against an ideal 1.70; braking 284 s,
 * terminal 80 s; touchdown 0.7-0.8 m/s down, under 0.5 m/s across, under
 * 3.2 deg, within 2 m of the aim.
 */
/**
 * Hover and move to a point `to` (m east, north of the aim, and her feet's
 * height over the aim's ground), on the main drive: the across loop soft
 * (0.1 of the distance a second, at most 20 m/s, eased over 5 s; her nose
 * turns slowly, and a stiffer loop sets her swinging), the height held
 * against gravity and the air's push (s.drag, system axes) at up to 30 m/s.
 * For the side approach to a floating station's decks (Aim.side) and the
 * way back out. `done` when within `tol` m of it, at rest to within 1 m/s.
 */
export function guideHoverTo(body: Body, aim: Aim, to: Vec3, gear: Gear, A: number, s: { t: number; r: Vec3; v: Vec3; nose?: Vec3; drag?: Vec3 }, tol = 4): { dir: Vec3; throttle: number; off: number; dz: number; done: boolean } {
  const fr = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, s.t);
  const { p: x, u } = toLocal(fr, s.r, s.v);
  const g0 = body.def.mu / dot(s.r, s.r);
  const dx = to.x - x.x, dy = to.y - x.y, dz = to.z - (x.z - gear.foot);
  const off = Math.hypot(dx, dy);
  const aSide = g0 * Math.tan(15 * D);
  const vAcross = Math.min(0.1 * off, Math.sqrt(0.5 * aSide * off), 20);
  const wantE = off > 1e-6 ? (dx / off) * vAcross : 0, wantN = off > 1e-6 ? (dy / off) * vAcross : 0;
  const vz = Math.sign(dz) * Math.min(Math.abs(dz) / 4, Math.sqrt(3 * Math.abs(dz)), 30);
  let aE = (wantE - u.x) / 5, aN = (wantN - u.y) / 5;
  const aH = Math.hypot(aE, aN);
  if (aH > aSide) { aE *= aSide / aH; aN *= aSide / aH; }
  const aZ = g0 + (vz - u.z) / 1.5;
  const dr = s.drag ? vec3(dot(s.drag, fr.east), dot(s.drag, fr.north), dot(s.drag, fr.up)) : vec3();
  const aL = vec3(aE - dr.x, aN - dr.y, Math.max(aZ - dr.z, 0.05));
  const dir = unit(add(add(mul(fr.east, aL.x), mul(fr.north, aL.y)), mul(fr.up, aL.z)));
  const lift = s.nose ? Math.max(0.5, dot(s.nose, fr.up)) : aL.z / len(aL);
  const done = Math.hypot(off, dz) < tol && len(u) < 1;
  return { dir, throttle: clamp(aL.z / lift / A, 0, 1), off, dz, done };
}

/**
 * Rough delta-v (m/s) to hover `across` m over the ground and `dz` m up or
 * down on the main drive, as guideHoverTo and the terminal descent fly it:
 * gravity held all the way across at guideHoverTo's top speed (20 m/s), the
 * height changed at least at the cost of a fall from it (sqrt(2 g dz)),
 * starting and stopping, and a minute's settling at the end. Generous on
 * purpose: it is the bar a landing autopilot must clear before it commits to
 * a hover, so that one started far from its aim (5,858 km off a floating
 * station once) is refused instead of draining her tanks on the way.
 * Generic: any world, from its gravity g (m/s^2) where she is.
 */
export function hoverNeed(g: number, across: number, dz = 0): number {
  return g * (Math.max(0, across) / 20 + 60) + Math.sqrt(2 * g * Math.abs(dz)) + 40;
}

/** Ground distance (m, along the surface at the aim's ground radius) from where she is over the body to the aim. */
export function groundRangeTo(body: Body, aim: Aim, t: number, r: Vec3): number {
  const ll = latLon(inertialToFixed(body, t, r).r);
  return rangeBearing(ll.lat, ll.lon, aim.lat, aim.lon, aim.groundRadius).range;
}

/**
 * When guideDescent's de-orbit burn falls due, from a state on a roughly
 * round orbit: `wait` s from s.t, then `half` s down the transfer orbit to
 * the braking start (so braking starts at about s.t + wait + half). Half a
 * transfer orbit before the braking start, which lies a braking distance
 * short of where the aim point will be by then. (Exported for the landing
 * autopilot's plane change, which must know where the aim will be then.)
 */
export function deorbitTiming(p: DescentPlan, s: GuideState): { wait: number; half: number } {
  const mu = p.body.def.mu, A = p.accel;
  const share = p.share ?? 0.6;
  const rm = len(s.r);
  const rp = p.aim.groundRadius + (p.periapsis ?? 15000);
  const at = (rm + rp) / 2;
  const h = cross(s.r, s.v), n = unit(h);
  const e1 = unit(s.r), e2 = cross(n, e1);
  const w0 = len(h) / (rm * rm);
  const half = Math.PI * Math.sqrt(at ** 3 / mu);
  const vp = Math.sqrt(mu * (2 / rp - 1 / at));
  const lead = (vp * vp) / (2 * share * A) / rp;
  let wait = 0;
  for (let k = 0; k < 4; k++) {
    const { r: ra } = aimPoint(p, s.t + wait + half, 0);
    const th = Math.atan2(dot(ra, e2), dot(ra, e1));
    wait = ((((th - Math.PI - lead) % TAU) + TAU) % TAU) / w0;
  }
  return { wait, half };
}

export function guideDescent(p: DescentPlan, phase: DescentPhase, s: GuideState, tf?: number): Command<DescentPhase> {
  const mu = p.body.def.mu, A = p.accel;
  const share = p.share ?? 0.6;
  const rm = len(s.r), vm = len(s.v);
  const retro = mul(s.v, -1 / vm);
  const rp = p.aim.groundRadius + (p.periapsis ?? 15000);

  if (phase === 'deorbit' || phase === 'deorbit-burn') {
    const at = (rm + rp) / 2;
    const vWant = Math.sqrt(mu * (2 / rm - 1 / at));
    const el = elementsFromState(s.r, s.v, mu, s.t);
    const peri = el.a * (1 - el.e);
    if (peri <= rp + 50 || vm - vWant < 0.05) return guideDescent(p, 'coast', s);
    if (phase === 'deorbit-burn') {
      const dvLeft = vm - vWant;
      return { dir: retro, throttle: aligned(Math.min(1, dvLeft / (A * 0.5)), retro, s.nose), phase, status: `De-orbit burn, ${dvLeft.toFixed(0)} m/s to go`, wait: 0 };
    }
    const { wait } = deorbitTiming(p, s);
    if (wait < 1) return guideDescent(p, 'deorbit-burn', s);
    return { dir: retro, throttle: 0, phase, status: `De-orbit burn in ${fmtTime(wait)}`, wait: Math.max(0, wait - 60) };
  }

  if (phase === 'coast' || phase === 'braking') {
    const b = brakingCommand(p, s, phase === 'braking' ? tf : undefined);
    const dir = unit(b.a);
    if (phase === 'coast') {
      if ((b.V * b.V) / (2 * b.R) >= share * A) return guideDescent(p, 'braking', s, s.t + b.tgo);
      // Roughly when the braking will start: when V^2 / 2R grows to share * A.
      const due = Math.max(0, (b.R - (b.V * b.V) / (2 * share * A)) / Math.max(b.V, 1));
      const hold = p.airFloor !== undefined ? holdOverAir(p, s, p.airFloor) : null;
      // Held at the floor, the air may slow her faster than the braking would (a draggy ship, deep air):
      // then the braking starts (with three times her drag, held on, she slowed to 450 m/s far short and fell).
      if (hold && s.drag && -dot(s.drag, s.v) / vm >= (b.V * b.V) / (2 * b.R)) return guideDescent(p, 'braking', s, s.t + b.tgo);
      if (hold) {
        return {
          dir: hold.dir, throttle: Math.min(1, hold.need / A) * (s.nose ? clamp(dot(hold.dir, s.nose), 0, 1) ** 2 : 1), phase,
          status: `Holding ${(p.airFloor! / 1e3).toFixed(0)} km over the air, braking in ${fmtTime(due)}`, wait: 0,
        };
      }
      return { dir, throttle: 0, phase, status: `Coasting, braking in ${fmtTime(due)}`, wait: Math.max(0, 0.5 * due - 30) };
    }
    if (tf === undefined || b.tgo < 1.5) return guideDescent(p, 'terminal', s);
    // Kept over the air's floor for her speed: she sinks into it only as she slows. The air's push is not fed
    // forward here (unlike the terminal descent): the guidance, solved afresh each tick for its fixed arrival
    // time, takes up what the air has done; fed forward, deep air (Titan) swung her nose about with it.
    const aDrive = p.airFloorAt ? keepOverFloor(p, s, b.a, p.airFloorAt) : b.a;
    const needD = len(aDrive), dirD = unit(aDrive);
    return {
      dir: dirD, throttle: Math.min(1, needD / A) * (s.nose ? clamp(dot(dirD, s.nose), 0, 1) ** 2 : 1), phase, tf,
      status: `Braking, ${(b.R / 1e3).toFixed(1)} km to the gate, ${fmtTime(b.tgo)}`, wait: 0,
    };
  }

  if (phase === 'terminal') {
    const fr = pointFrame(p.body, p.aim.lat, p.aim.lon, p.aim.groundRadius, s.t);
    const { p: x, u } = toLocal(fr, s.r, s.v);
    // Height of the feet over the aim point's ground. The drive is never cut
    // here: the descent goes on at 0.8 m/s until the caller feels contact,
    // so a ground a little higher or lower than the aim's is met gently.
    const hgt = Math.max(0, x.z - p.gear.foot);
    const g0 = mu / len(s.r) ** 2;
    // The lean allowed: 40 deg up high, 15 deg at 40 m, closing to 3 deg at the ground.
    const tiltMax = (3 + clamp(hgt / 40, 0, 1) * 12 + clamp((hgt - 40) / 160, 0, 1) * 10 + clamp((hgt - 200) / 300, 0, 1) * 15) * D;
    const aSide = g0 * Math.tan(tiltMax);
    // Across: fly to the aim no faster than can be stopped, at half the side
    // push available, in the distance left; then hold over it.
    const off = Math.hypot(x.x, x.y);
    const vAcross = Math.min(0.15 * off, Math.sqrt(2 * 0.5 * aSide * off), 30);
    const wantE = off > 1e-6 ? (-x.x / off) * vAcross : 0, wantN = off > 1e-6 ? (-x.y / off) * vAcross : 0;
    const herr = Math.hypot(wantE - u.x, wantN - u.y);
    // Down: quick high up, gentle low down, never slower than 0.8 m/s; low
    // down, the sink is eased while the ship is still off the aim or sliding,
    // so she arrives over the spot before she arrives on the ground.
    const law = Math.max(0.8, Math.min(hgt / 6, Math.sqrt(2 * 1.2 * hgt), 40));
    const slack = Math.max(0, off - (3 + 0.3 * hgt)) / 10 + Math.max(0, herr - (0.3 + 0.05 * hgt)) / 1;
    const vz = -law * (hgt > 150 ? 1 : 1 / (1 + 3 * slack));
    const aZ = g0 + (vz - u.z) / 1.5;
    let aE = (wantE - u.x) / 3, aN = (wantN - u.y) / 3;
    const aH = Math.hypot(aE, aN);
    if (aH > aSide) { aE *= aSide / aH; aN *= aSide / aH; }
    // In air: what the air already pushes is taken off what the drive must give.
    const dr = s.drag ? vec3(dot(s.drag, fr.east), dot(s.drag, fr.north), dot(s.drag, fr.up)) : vec3();
    const aL = vec3(aE - dr.x, aN - dr.y, Math.max(aZ - dr.z, 0.05));
    const dir = unit(add(add(mul(fr.east, aL.x), mul(fr.north, aL.y)), mul(fr.up, aL.z)));
    // The throttle is set for the vertical need along the nose as it actually
    // points, so a nose still swinging never lets the ship drop.
    const lift = s.nose ? Math.max(0.5, dot(s.nose, fr.up)) : aL.z / len(aL);
    return {
      dir, throttle: clamp(aL.z / lift / A, 0, 1), phase,
      status: `Descending, ${hgt.toFixed(0)} m, ${(-u.z).toFixed(1)} m/s down, ${off.toFixed(0)} m off`, wait: 0,
    };
  }

  return { dir: unit(s.r), throttle: 0, phase: 'down', status: 'Down', wait: Infinity };
}

export type AscentPhase = 'rise' | 'burn' | 'coast' | 'circularise' | 'orbit';

export interface AscentPlan {
  body: Body;
  /** Unit normal of the orbit plane to reach, system axes (fixed at lift-off). */
  normal: Vec3;
  /** Radius of the circular orbit to reach, m. */
  radius: number;
  accel: number;
  /** Climb straight up this far before pitching over, m. Default 150 (clear of pad furniture). */
  rise?: number;
  /** Ground radius at the lift-off point (for the rise). */
  groundRadius: number;
  /**
   * A body with air: height over the mean radius below which she must not
   * build up speed (landings.ts airLimits; heating). The climb is steered
   * steeply until she is above it.
   */
  airFloor?: number;
  /**
   * A body with air (entry.ts ASCENT_AIR, in place of airFloor): `floor(V)`
   * the lowest height over the mean radius she may be at moving at V m/s
   * through the air (her nose's heating and the air's push both low), and
   * `speedCap(h)` the fastest she may move through the air at height h over
   * the mean radius (the push's limit), m/s. The climb goes up first and
   * gains its speed above the thick of the air, as real launches do.
   */
  airKeep?: { floor: (V: number) => number; speedCap: (h: number) => number };
}

/**
 * Plan an ascent from (lat, lon) towards `azimuth` (deg from north; 90 =
 * east, the cheapest way off a prograde-spinning body) into a circular
 * orbit `height` above the MEAN radius. The orbit plane is fixed at the
 * moment of planning, in system axes.
 */
export function planAscent(body: Body, lat: number, lon: number, groundRadius: number, t: number, azimuth: number, height: number, accel: number): AscentPlan {
  const fr = pointFrame(body, lat, lon, groundRadius, t);
  const d = add(mul(fr.north, Math.cos(azimuth * D)), mul(fr.east, Math.sin(azimuth * D)));
  return { body, normal: unit(cross(fr.up, d)), radius: body.def.radius + height, accel, groundRadius };
}

/**
 * Powered ascent to a circular orbit:
 *   rise         straight up, full thrust, to `rise` m;
 *   burn         full thrust, pitched over along the orbit plane; the climb
 *                rate is steered to 45 m/s falling to 5 m/s as orbital speed
 *                is reached, any drift out of the plane is flown out, and the
 *                drive is cut once the apoapsis reaches the target radius;
 *   coast        up to apoapsis;
 *   circularise  burn to the circular speed there.
 */
export function guideAscent(p: AscentPlan, phase: AscentPhase, s: GuideState): Command<AscentPhase> {
  const mu = p.body.def.mu, A = p.accel;
  const rm = len(s.r), up = unit(s.r);
  const n = p.normal;
  const pro = unit(cross(n, up));
  const vz = dot(s.v, up), vh = dot(s.v, pro), vn = dot(s.v, n);
  const el = elementsFromState(s.r, s.v, mu, s.t);
  const apo = el.e < 1 ? el.a * (1 + el.e) : Infinity;

  if (phase === 'rise') {
    if (rm - p.groundRadius >= (p.rise ?? 150)) return guideAscent(p, 'burn', s);
    return { dir: up, throttle: aligned(1, up, s.nose), phase, status: 'Lift-off', wait: 0 };
  }
  if (phase === 'burn') {
    if (apo >= p.radius) return guideAscent(p, 'coast', s);
    const vc = Math.sqrt(mu / rm);
    let vzWant = 5 + 40 * (1 - clamp(vh / vc, 0, 1));
    const geff = mu / (rm * rm) - (vh * vh) / rm;
    let Ause = A;
    if (p.airKeep) {
      // In air (entry.ts ASCENT_AIR): over the floor for the speed she is coming to, climbing fast enough to
      // stay there, and no faster through the air than its push allows (the throttle eased, gravity still held).
      const hm = rm - p.body.def.radius;
      const V = len(sub(s.v, cross(bodyFrame(p.body, s.t).w, s.r)));
      const floor = p.airKeep.floor(V + 400);
      vzWant = Math.max(vzWant, clamp((floor + 2000 - hm) / 30, 0, 2500));
      const cap = p.airKeep.speedCap(hm);
      if (V > 0.8 * cap) Ause = clamp(A * (1 - (V - 0.8 * cap) / (0.2 * cap)), Math.min(A, 1.05 * Math.max(0, geff)), A);
    } else {
      // In air: climb out of the thick of it before building up speed (up at as much as 400 m/s, easing to the floor).
      const floor = p.airFloor ?? 0;
      if (floor > 0) vzWant = Math.max(vzWant, 400 * clamp((p.body.def.radius + floor - rm) / floor + 0.25, 0, 1));
    }
    // In air, climbing faster than she needs is let go gently (entry.ts guideAirAscent's burn, the same).
    const aZ = p.airKeep
      ? clamp(geff + (vzWant - vz) / (vzWant >= vz ? 4 : 20), Ause * Math.sin(Math.max(0, Math.atan2(vz, Math.max(1, vh)) - 10 * D)), 0.9 * Ause)
      : clamp(geff + (vzWant - vz) / 4, -0.5 * Ause, 0.9 * Ause);
    const aN = clamp(-vn / 4 - dot(s.r, n) / 400, -0.3 * Ause, 0.3 * Ause);
    const aH = Math.sqrt(Math.max(0, Ause * Ause - aZ * aZ - aN * aN));
    const dir = unit(add(add(mul(up, aZ), mul(pro, aH)), mul(n, aN)));
    // Ease off as the apoapsis nears the target: near orbital speed each m/s raises it by kilometres.
    const ease = Math.min(Ause / A, clamp((p.radius - apo) / 20000, 0.02, 1));
    return { dir, throttle: aligned(ease, dir, s.nose), phase, status: `Climbing, apoapsis ${((apo - p.body.def.radius) / 1e3).toFixed(1)} km`, wait: 0 };
  }
  // Coasting up, then circularising.
  const vcHere = Math.sqrt(mu / rm);
  const want = mul(pro, vcHere);
  const dv = sub(want, s.v);
  const dvm = len(dv);
  if (phase === 'coast') {
    const vApo = el.e < 1 ? Math.sqrt(mu * (2 / apo - 1 / el.a)) : 0;
    const burnTime = (Math.sqrt(mu / apo) - vApo) / A;
    const nm = meanMotion(el.a, mu);
    const tApo = ((((Math.PI - el.M0) % TAU) + TAU) % TAU) / nm;
    if (tApo <= burnTime / 2 + 0.5 || vz <= 0) return guideAscent(p, 'circularise', s);
    return { dir: unit(dv), throttle: 0, phase, status: `Coasting to apoapsis, ${fmtTime(tApo)}`, wait: Math.max(0, tApo - burnTime / 2 - 60) };
  }
  if (phase === 'circularise') {
    if (dvm < 0.2) return { dir: pro, throttle: 0, phase: 'orbit', status: 'In orbit', wait: Infinity };
    const dir = unit(dv);
    return { dir, throttle: aligned(Math.min(1, dvm / A), dir, s.nose), phase, status: `Circularising, ${dvm.toFixed(0)} m/s`, wait: 0 };
  }
  return { dir: pro, throttle: 0, phase: 'orbit', status: 'In orbit', wait: Infinity };
}

function fmtTime(s: number): string {
  if (!isFinite(s)) return '--';
  if (s < 90) return `${s.toFixed(0)} s`;
  if (s < 5400) return `${(s / 60).toFixed(0)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

/** Longitude wrapped to (-180, 180]. */
export const wrapLon = wrap360;

// Atmospheres (docs/atmospheres.md stage D): the entry, the airbrake and the
// climb through air are src/sim/entry.ts; guideDescent's terminal descent
// takes the air's push fed forward (GuideState.drag). Still airless here:
// the touchdown rules ignore wind (there is none: the air turns with the
// ground), and surfaceReadout's timeToImpact ignores drag.
