// Drawing the ground of the worlds a ship can land on (sim/worldground.ts),
// two ways, from the same field the physics uses:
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
//    same surface (ray-cast in worldground.test.ts and, for the Moon, in
//    moonground.test.ts). The Moon too: its physics ground near the surface
//    is its height map made smooth with fine detail on the same lattice
//    (worldground.ts attachHeightMap), so it gets the same patch.
//    Each level's outer band geomorphs into the next one's triangles (no
//    cracks), the normals come from the lattice itself (no shading lines
//    along the level boundaries or skirts), and the heights ease, by true
//    distance from the centre, to the drawn globe's own surface, which they
//    meet on a circle: the mask radius.
//
// Keeping drawn and physical ground identical, in use:
//   1. groundFor(def, sites) for the physics, with the SAME `sites` that are
//      passed to displaceGlobe and buildTerrainPatch (levelling and aprons).
//   2. Show the patch whenever the ship is within ~patchRadius / 2 of the
//      ground; rebuild it when patchCentre() changes (every ~640 m of travel
//      with the defaults), so the ship is always over level 0.
//   3. Cut the two along the mask circle: globeMask discards the globe's
//      fragments inside the cone of the mask radius round the patch centre
//      (its chords can lie hundreds of metres off the fine ground there), and
//      the patch's material (render/grounddetail.ts) discards its own outside.
//   4. Place the patch with surface.ts pointFrame(body, patch.lat, patch.lon,
//      patch.r0, t): position = origin, quaternion = q, in the body's turning
//      frame, exactly as the base model is placed.
//
// As wired in main.ts: the globe is rebuilt by globeJob (a generator, a few
// milliseconds a frame, with the sphere's own normals so the painted normal
// map is not doubled) and swapped in when done; the patch is built by
// patchJob (also a generator) ahead of need and swapped in whole; the
// globe's mask is a TSL maskNode on its own material, set once, so no shader
// is rebuilt as the patch moves; the patch is drawn with
// render/grounddetail.ts groundMaterial (the globe's own map with close-range
// detail), and render/rockfield.ts puts rocks on it. patchMaterial below is
// the plain version (the globe's map only).
import * as THREE from 'three/webgpu';
import { cross, dot, float, fract, length, normalize, positionGeometry, texture, uniform, uv, vec2, vec4 } from 'three/tsl';
import type { BodyDef } from '../sim/sol';
import type { SurfaceSite } from '../sim/surface';
import { globeFactors, latticePatch, latticePatchJob, worldOf, type PatchData, type PatchOptions, type PatchShape } from '../sim/worldground';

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
 * THREE.SphereGeometry(1, segW, segH), each vertex pushed out by
 * `factor(u, uvY)` (its own uv, as float32), built straight into typed arrays.
 * Bit for bit what making the sphere and then scaling its positions gives,
 * without the sphere's plain JavaScript arrays: for the Moon's relief
 * (1536 x 768, 1.2 million vertices) those were well over 100 MB of garbage.
 */
export function reliefSphere(segW: number, segH: number, factor: (u: number, uvY: number) => number = () => 1): THREE.BufferGeometry {
  const nv = (segW + 1) * (segH + 1);
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uvs = new Float32Array(nv * 2);
  let n = 0;
  for (let iy = 0; iy <= segH; iy++) {
    const v = iy / segH, theta = v * Math.PI;
    const y = Math.cos(theta), ring = Math.sqrt(1 - y * y);
    const uOff = iy === 0 ? 0.5 / segW : iy === segH ? -0.5 / segW : 0;
    for (let ix = 0; ix <= segW; ix++, n++) {
      const u = ix / segW, phi = u * 2 * Math.PI;
      const x = -ring * Math.cos(phi), z = ring * Math.sin(phi);
      const inv = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      nrm[3 * n] = x * inv; nrm[3 * n + 1] = y * inv; nrm[3 * n + 2] = z * inv;
      uvs[2 * n] = u + uOff; uvs[2 * n + 1] = 1 - v;
      const f = factor(uvs[2 * n], uvs[2 * n + 1]);
      pos[3 * n] = Math.fround(x) * f; pos[3 * n + 1] = Math.fround(y) * f; pos[3 * n + 2] = Math.fround(z) * f;
    }
  }
  const W = segW + 1, big = nv > 65535;
  const idx = big ? new Uint32Array(segW * (segH - 1) * 6) : new Uint16Array(segW * (segH - 1) * 6);
  let m = 0;
  for (let iy = 0; iy < segH; iy++) {
    for (let ix = 0; ix < segW; ix++) {
      const a = iy * W + ix + 1, b = iy * W + ix, c = (iy + 1) * W + ix, d = (iy + 1) * W + ix + 1;
      if (iy !== 0) { idx[m++] = a; idx[m++] = b; idx[m++] = d; }
      if (iy !== segH - 1) { idx[m++] = b; idx[m++] = c; idx[m++] = d; }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Discard a globe's fragments within an angle of a direction (sphere-local,
 * as the globe's geometry has it): where the terrain patch lies, so the
 * globe's chords, which can stand above the true ground, never poke through
 * it. Set once on the globe's material (it compiles once); `show` moves the
 * hole each frame by uniforms only; `hide` closes it. The test is on the
 * tangent of the angle (sideways over along, both small numbers well
 * resolved in float32), the very test the patch's own material makes the
 * other way round (render/grounddetail.ts), so the two meet on one circle.
 */
export function globeMask(material: THREE.MeshStandardMaterial, mesh?: THREE.Mesh) {
  const dir = uniform(new THREE.Vector3(1, 0, 0));
  const tanAngle = uniform(-1); // < 0: nothing is discarded
  const p = normalize(positionGeometry);
  const along = dot(p, dir), across = length(cross(p, dir));
  material.maskNode = along.lessThanEqual(0).or(across.greaterThanEqual(along.mul(tanAngle)));
  const hole = new GlobeHole();
  let shown = '';
  return {
    /** Hole round (lat, lon), degrees, of `angle` rad. */
    show(lat: number, lon: number, angle: number) {
      const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180, cl = Math.cos(la);
      dir.value.set(cl * Math.cos(lo), Math.sin(la), -cl * Math.sin(lo)); // sphere-local (surface.ts)
      tanAngle.value = Math.tan(angle);
      // The triangles wholly inside the hole are not drawn at all (a discard still shades the fragment: with a
      // logarithmic depth buffer nothing is rejected early).
      const key = `${lat}|${lon}|${angle}`;
      if (mesh && (key !== shown || hole.geometry !== mesh.geometry)) {
        hole.cut(mesh.geometry, lat, lon, angle);
        shown = key;
      }
    },
    hide() {
      tanAngle.value = -1;
      hole.restore();
      shown = '';
    },
    /** Triangles not drawn now. */
    cut: () => hole.count,
  };
}

/** Rows and columns of an indexed THREE.SphereGeometry (full sphere), from its vertex and index counts, or null. */
export function sphereSegments(geo: THREE.BufferGeometry): { w: number; h: number } | null {
  const V = geo.getAttribute('position')?.count ?? 0, I = geo.index?.count ?? 0;
  for (let h = 2; h <= 8192; h++) {
    const w = V / (h + 1) - 1;
    if (Number.isInteger(w) && w >= 3 && I === 3 * w * (2 * h - 2)) return { w, h };
  }
  return null;
}

/**
 * Takes the triangles of a globe's SphereGeometry that lie wholly inside a
 * cone out of its index buffer (made degenerate: no fragments), uploading
 * only the rows it touches, and puts them back. Works on three.js
 * SphereGeometry's own index order (checked; otherwise it does nothing).
 */
export class GlobeHole {
  geometry: THREE.BufferGeometry | null = null;
  /** Index offsets and their original three entries. */
  private saved: [number, number, number, number][] = [];
  get count(): number {
    return this.saved.length;
  }

  cut(geo: THREE.BufferGeometry, lat: number, lon: number, angle: number): void {
    this.restore();
    const seg = sphereSegments(geo), index = geo.index;
    if (!seg || !index) return;
    const { w, h } = seg, idx = index.array as Uint32Array | Uint16Array;
    const off = (ix: number, iy: number) => (iy === 0 ? 3 * ix : 3 * (w + 2 * w * (iy - 1)) + (iy === h - 1 ? 3 : 6) * ix);
    const vtx = (ix: number, iy: number) => iy * (w + 1) + ix;
    // Check the layout where it matters (a middle row).
    const ty = Math.min(h - 2, Math.max(1, Math.floor(h / 2)));
    if (idx[off(1, ty)] !== vtx(2, ty) || idx[off(1, ty) + 1] !== vtx(1, ty) || idx[off(1, ty) + 2] !== vtx(2, ty + 1)) return;
    this.geometry = geo;
    const D = Math.PI / 180, cosA = Math.cos(angle);
    const c = [Math.cos(lat * D) * Math.cos(lon * D), Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D)];
    const inside = (ix: number, iy: number) => {
      const la = (90 - (iy / h) * 180) * D, lo = ((ix / w) * 360 - 180) * D;
      return Math.cos(la) * Math.cos(lo) * c[0] + Math.cos(la) * Math.sin(lo) * c[1] + Math.sin(la) * c[2] > cosA;
    };
    const aDeg = angle / D;
    const iy0 = Math.max(0, Math.floor(((90 - (lat + aDeg)) / 180) * h) - 1), iy1 = Math.min(h - 1, Math.ceil(((90 - (lat - aDeg)) / 180) * h) + 1);
    const cl = Math.cos(Math.min(89.9, Math.abs(lat) + aDeg) * D);
    const span = Math.min(w, Math.ceil(((aDeg / Math.max(1e-3, cl)) / 360) * w) + 2);
    const ic = Math.floor(((lon + 180) / 360) * w);
    for (let iy = iy0; iy <= iy1; iy++) {
      let runStart = -1, runEnd = -1;
      for (let d = -span; d <= span; d++) {
        if (2 * span + 1 > w && (d < 0 || d >= w)) continue;
        const ix = (((ic + d) % w) + w) % w;
        // A cell's triangles are inside if all four corners are (both triangles then are).
        if (!(inside(ix, iy) && inside(ix + 1, iy) && inside(ix, iy + 1) && inside(ix + 1, iy + 1))) continue;
        const o = off(ix, iy), n = iy === 0 || iy === h - 1 ? 3 : 6;
        for (let t = o; t < o + n; t += 3) {
          this.saved.push([t, idx[t], idx[t + 1], idx[t + 2]]);
          idx[t + 1] = idx[t + 2] = idx[t];
        }
        if (runStart < 0 || o !== runEnd) {
          if (runStart >= 0) index.addUpdateRange(runStart, runEnd - runStart);
          runStart = o;
        }
        runEnd = o + n;
      }
      if (runStart >= 0) index.addUpdateRange(runStart, runEnd - runStart);
    }
    if (this.saved.length) index.needsUpdate = true;
  }

  restore(): void {
    const geo = this.geometry, index = geo?.index;
    if (index && this.saved.length) {
      const idx = index.array as Uint32Array | Uint16Array;
      let start = -1, end = -1;
      for (const [t, a, b, c] of this.saved) {
        idx[t] = a; idx[t + 1] = b; idx[t + 2] = c;
        if (t !== end) {
          if (start >= 0) index.addUpdateRange(start, end - start);
          start = t;
        }
        end = t + 3;
      }
      if (start >= 0) index.addUpdateRange(start, end - start);
      index.needsUpdate = true;
    }
    this.saved = [];
    this.geometry = null;
  }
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
export function* patchJob(def: BodyDef, lat: number, lon: number, material: THREE.Material, opts: PatchOptions = {}): Generator<void, TerrainPatch, void> {
  const cells = opts.cells ?? PATCH.cells, levels = opts.levels ?? PATCH.levels;
  const data: PatchData = yield* latticePatchJob(def, lat, lon, { ...opts, cells, levels, skirt: opts.skirt ?? PATCH.skirt });
  return patchFrom(def, data, material, cells, levels);
}

function patchFrom(def: BodyDef, data: PatchData, material: THREE.Material, cells: number, levels: number): TerrainPatch {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  geo.setAttribute('ground', new THREE.BufferAttribute(data.ground, 4));
  geo.setAttribute('detail', new THREE.BufferAttribute(data.detail.length ? data.detail : new Float32Array(data.count * 2), 2));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `terrain-${def.id}`;
  const w = worldOf(def)!;
  return {
    mesh, lat: data.lat, lon: data.lon, r0: data.r0, radius: (cells / 2) * 2 ** (levels - 1) * w.lattice.spacing,
    maskRadius: data.shape.maskRadius, shape: data.shape, detailOffset: data.detailOffset, detailAxes: data.detailAxes,
  };
}

export interface TerrainPatch {
  mesh: THREE.Mesh;
  /** Where to place it: surface.ts pointFrame(body, lat, lon, r0, t). */
  lat: number;
  lon: number;
  r0: number;
  /** Half-width of the whole patch north to south, m (the outermost level's reach). */
  radius: number;
  /** Radius along the ground of the circle where the patch hands over to the globe, m (globeMask and the patch's own mask). */
  maskRadius: number;
  /** Its drawn shape, for seating rocks on it. */
  shape: PatchShape;
  /** See PatchData. */
  detailOffset: [number, number];
  detailAxes: [number, number, number, number];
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
  opts: PatchOptions & { map?: THREE.Texture | null; material?: THREE.Material } = {},
): TerrainPatch {
  const cells = opts.cells ?? PATCH.cells, levels = opts.levels ?? PATCH.levels;
  const data: PatchData = latticePatch(def, lat, lon, { ...opts, cells, levels, skirt: opts.skirt ?? PATCH.skirt });
  const material = opts.material ?? new THREE.MeshStandardMaterial({ color: opts.map ? 0xffffff : def.color, map: opts.map ?? null, roughness: 1, metalness: 0 });
  return patchFrom(def, data, material, cells, levels);
}
