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
//
// As wired in main.ts: the globe is rebuilt by globeJob (a generator, a few
// milliseconds a frame, with the sphere's own normals so the painted normal
// map is not doubled) and swapped in when done; the patch is built by
// patchJob (also a generator) ahead of need and swapped in whole; the globe's
// fragments under the patch are discarded by globeMask (a TSL maskNode on
// the globe's own material, set once, so no shader is rebuilt as the patch
// moves); the patch is coloured by patchMaterial from the globe's own map.
import * as THREE from 'three/webgpu';
import { dot, float, fract, normalize, positionGeometry, texture, uniform, uv, vec2, vec4 } from 'three/tsl';
import type { BodyDef } from '../sim/sol';
import type { SurfaceSite } from '../sim/surface';
import { globeFactors, latticePatch, latticePatchJob, worldOf, type PatchData } from '../sim/worldground';

/**
 * A relief globe for a body: SphereGeometry(1, segW, segH) displaced by the
 * coarse field (radius factor per vertex), like the Moon's 1536 x 768. Yields
 * after each row; returns the geometry. Use it as main.ts uses the Moon's
 * k.relief (scale the mesh by def.radius).
 */
export function* displaceGlobe(def: BodyDef, sites: readonly SurfaceSite[] = [], segW = 1536, segH = 768): Generator<void, THREE.BufferGeometry, void> {
  return yield* globeJob(def, sites, segW, segH);
}

/**
 * The relief globe as a generator, spread over frames end to end: the
 * displacement factors row by row (globeFactors), then the vertex, uv and
 * index arrays in slices, in three.js SphereGeometry's own vertex order and
 * uv (so the globe's map and the physics' globeVertexRadius agree with it).
 * Normals are the sphere's (as the Moon's relief keeps them): the lighting of
 * the relief comes from the painted normal map, which would otherwise be
 * counted twice. `rows` rows per yield for the arrays.
 */
export function* globeJob(def: BodyDef, sites: readonly SurfaceSite[] = [], segW = 1536, segH = 768, rows = 24): Generator<void, THREE.BufferGeometry, void> {
  const factors = globeFactors(def, segW, segH, sites);
  let step = factors.next();
  while (!step.done) {
    yield;
    step = factors.next();
  }
  const f = step.value;
  const nv = (segW + 1) * (segH + 1);
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uvs = new Float32Array(nv * 2);
  let n = 0, top = 0;
  for (let iy = 0; iy <= segH; iy++) {
    const v = iy / segH, th = v * Math.PI, st = Math.sin(th), ct = Math.cos(th);
    const uOff = iy === 0 ? 0.5 / segW : iy === segH ? -0.5 / segW : 0;
    for (let ix = 0; ix <= segW; ix++, n++) {
      const u = ix / segW, ph = u * 2 * Math.PI;
      const x = -Math.cos(ph) * st, y = ct, z = Math.sin(ph) * st, k = f[n];
      pos[3 * n] = x * k; pos[3 * n + 1] = y * k; pos[3 * n + 2] = z * k;
      nrm[3 * n] = x; nrm[3 * n + 1] = y; nrm[3 * n + 2] = z;
      uvs[2 * n] = u + uOff; uvs[2 * n + 1] = 1 - v;
      if (k > top) top = k;
    }
    if (iy % rows === rows - 1) yield;
  }
  const idx = new Uint32Array(segW * (segH - 1) * 6);
  let m = 0;
  const W = segW + 1;
  for (let iy = 0; iy < segH; iy++) {
    for (let ix = 0; ix < segW; ix++) {
      const a = iy * W + ix + 1, b = iy * W + ix, c = (iy + 1) * W + ix, d = (iy + 1) * W + ix + 1;
      if (iy !== 0) { idx[m++] = a; idx[m++] = b; idx[m++] = d; }
      if (iy !== segH - 1) { idx[m++] = b; idx[m++] = c; idx[m++] = d; }
    }
    if (iy % (rows * 4) === rows * 4 - 1) yield;
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), top);
  return geo;
}

/**
 * Discard a globe's fragments within an angle of a direction (sphere-local,
 * as the globe's geometry has it): where the terrain patch lies, so the
 * globe's chords, which can stand above the true ground, never poke through
 * it. Set once on the globe's material (it compiles once); `show` moves the
 * hole each frame by uniforms only; `hide` closes it.
 */
export function globeMask(material: THREE.MeshStandardMaterial) {
  const dir = uniform(new THREE.Vector3(1, 0, 0));
  const cosAngle = uniform(2); // > 1: nothing is discarded
  material.maskNode = dot(normalize(positionGeometry), dir).lessThan(cosAngle);
  return {
    /** Hole round (lat, lon), degrees, of `angle` rad. */
    show(lat: number, lon: number, angle: number) {
      const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180, cl = Math.cos(la);
      dir.value.set(cl * Math.cos(lo), Math.sin(la), -cl * Math.sin(lo)); // sphere-local (surface.ts)
      cosAngle.value = Math.cos(angle);
    },
    hide() {
      cosAngle.value = 2;
    },
  };
}

/**
 * The patch's material: the globe's own map (u wrapped, so a patch across the
 * 180 deg seam reads the map's other edge) times the globe's colour, lit by
 * the patch's own normals (the true ground's shape at 20 m). `set` follows
 * the globe as its map is painted, swapped or tinted.
 */
export function patchMaterial() {
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blank.colorSpace = THREE.SRGBColorSpace; // as every globe map is: the shader is built once, with the conversion
  blank.needsUpdate = true;
  const map = texture(blank, vec2(fract(uv().x), uv().y));
  const tint = uniform(new THREE.Color(0xffffff));
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  material.colorNode = vec4(map.rgb.mul(tint), float(1));
  return {
    material,
    set(tex: THREE.Texture | null, colour: THREE.Color) {
      map.value = tex ?? blank;
      tint.value.copy(colour);
    },
  };
}

/**
 * The terrain patch as a generator (the lattice rows a few at a time), for
 * building ahead of need without a hitch: returns the patch, its mesh made
 * with `material`.
 */
export function* patchJob(def: BodyDef, lat: number, lon: number, material: THREE.Material, opts: { sites?: readonly SurfaceSite[]; cells?: number; levels?: number; skirt?: number } = {}): Generator<void, TerrainPatch, void> {
  const cells = opts.cells ?? PATCH.cells, levels = opts.levels ?? PATCH.levels;
  const data: PatchData = yield* latticePatchJob(def, lat, lon, { sites: opts.sites, cells, levels, skirt: opts.skirt ?? PATCH.skirt });
  return patchFrom(def, data, material, cells, levels);
}

function patchFrom(def: BodyDef, data: PatchData, material: THREE.Material, cells: number, levels: number): TerrainPatch {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `terrain-${def.id}`;
  const w = worldOf(def)!;
  return { mesh, lat: data.lat, lon: data.lon, r0: data.r0, radius: (cells / 2) * 2 ** (levels - 1) * w.lattice.spacing };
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
  const material = opts.material ?? new THREE.MeshStandardMaterial({ color: opts.map ? 0xffffff : def.color, map: opts.map ?? null, roughness: 1, metalness: 0 });
  return patchFrom(def, data, material, cells, levels);
}
