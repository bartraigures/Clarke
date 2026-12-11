// Drawing the ground of worlds without height maps (sim/worldground.ts), two
// ways, from the same field the physics uses:
//
//  * The globe: a THREE.SphereGeometry pushed in and out by the COARSE field
//    (the painted features: craters, maria, volcanoes, ice ridges, coasts),
//    levelled under the sites, exactly as main.ts loadTerrain displaces the
//    Moon from its height map. Spread over frames: it is a generator.
//
//  * The local terrain patch: when the ship is low (a few tens of km), a
//    globe with a vertex every several km cannot show the ground the ship
//    stands on. The patch is nested square windows of the physics lattice
//    (sim/worldground.ts latticePatch): level 0 is ~1.3 km of 20 m cells,
//    each further level twice the spacing, ~41 km across in all. Its level-0
//    vertices ARE the physics lattice's vertices and its triangles are split
//    the same way, so under the ship the drawn ground and groundFor() are the
//    same surface (checked in worldground.test.ts by ray-casting the patch's
//    triangles: within 0.2 mm). The outer levels ease to the coarse field so
//    the patch's rim meets the displaced globe.
//
// Keeping drawn and physical ground identical, in use:
//   1. groundFor(def, sites) for the physics, with the SAME `sites` that are
//      passed to displaceGlobe and buildTerrainPatch (levelling and aprons).
//   2. Show the patch whenever the ship is within ~patchRadius / 2 of the
//      ground; rebuild it when patchCentre() changes (every ~640 m of travel
//      with the defaults), so the ship is always over level 0.
//   3. Hide the globe's own triangles under the patch (its chords can lie
//      above the full field): discard globe fragments within the patch's
//      angular radius (a uniform with the patch centre's direction), or push
//      the globe down by a few hundred metres while the patch shows.
//   4. Place the patch with surface.ts pointFrame(body, patch.lat, patch.lon,
//      patch.r0, t): position = origin, quaternion = q, in the body's turning
//      frame, exactly as the base model is placed.
import * as THREE from 'three/webgpu';
import type { BodyDef } from '../sim/sol';
import type { SurfaceSite } from '../sim/surface';
import { globeFactors, latticePatch, worldOf, type PatchData } from '../sim/worldground';

/**
 * A relief globe for a body: SphereGeometry(1, segW, segH) displaced by the
 * coarse field (radius factor per vertex), like the Moon's 1536 x 768. Yields
 * after each row; returns the geometry. Use it as main.ts uses the Moon's
 * k.relief (scale the mesh by def.radius).
 */
export function* displaceGlobe(def: BodyDef, sites: readonly SurfaceSite[] = [], segW = 1536, segH = 768): Generator<void, THREE.BufferGeometry, void> {
  const factors = globeFactors(def, segW, segH, sites);
  let step = factors.next();
  while (!step.done) {
    yield;
    step = factors.next();
  }
  const f = step.value;
  const geo = new THREE.SphereGeometry(1, segW, segH);
  const pos = geo.attributes.position;
  for (let n = 0; n < pos.count; n++) pos.setXYZ(n, pos.getX(n) * f[n], pos.getY(n) * f[n], pos.getZ(n) * f[n]);
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export interface TerrainPatch {
  mesh: THREE.Mesh;
  /** Where to place it: surface.ts pointFrame(body, lat, lon, r0, t). */
  lat: number;
  lon: number;
  r0: number;
  /** Half-width of the whole patch, m (the outermost level's reach). */
  radius: number;
}

/** Patch defaults: 64 cells a level, 6 levels: level 0 is 1.28 km across at 20 m, the whole 41 km. */
export const PATCH = { cells: 64, levels: 6, skirt: 30 };

/** The lattice vertex the patch would be centred on for a ship over (lat, lon): rebuild the patch when this changes. */
export function patchCentre(def: BodyDef, lat: number, lon: number, levels = PATCH.levels): { lat: number; lon: number } | null {
  const w = worldOf(def);
  if (!w) return null;
  const L = w.lattice, top = 2 ** (levels - 1);
  const i = Math.round((lon + 180) / L.dlon / top) * top, j = Math.round((lat + 90) / L.dlat / top) * top;
  return { lat: -90 + j * L.dlat, lon: -180 + i * L.dlon };
}

/**
 * The local terrain patch around (lat, lon), coloured from the globe's own
 * painted texture (uv in the globe's map, so the colours match it exactly;
 * add a detail texture for the close view). `material` defaults to a plain
 * rough standard material with `map`.
 */
export function buildTerrainPatch(
  def: BodyDef, lat: number, lon: number,
  opts: { sites?: readonly SurfaceSite[]; map?: THREE.Texture | null; material?: THREE.Material; cells?: number; levels?: number; skirt?: number } = {},
): TerrainPatch {
  const cells = opts.cells ?? PATCH.cells, levels = opts.levels ?? PATCH.levels;
  const data: PatchData = latticePatch(def, lat, lon, { sites: opts.sites, cells, levels, skirt: opts.skirt ?? PATCH.skirt });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const material = opts.material ?? new THREE.MeshStandardMaterial({ color: opts.map ? 0xffffff : def.color, map: opts.map ?? null, roughness: 1, metalness: 0 });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `terrain-${def.id}`;
  const w = worldOf(def)!;
  return { mesh, lat: data.lat, lon: data.lon, r0: data.r0, radius: (cells / 2) * 2 ** (levels - 1) * w.lattice.spacing };
}
