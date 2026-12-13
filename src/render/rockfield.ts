// Rocks and boulders drawn on the terrain patch (sim/rockfield.ts says where
// they lie; this draws them). ROCK_SHAPES seeded shapes at three levels of
// detail, one InstancedMesh each (18 draws, and one for their soft contact shadows), tinted by the globe's own map at
// each rock's place (so they are the ground's colour, a little darker or
// lighter rock by rock), seated on the DRAWN ground (the patch's own
// triangles, PatchShape.radiusAt), tilted half-way to its slope and sunk a
// quarter to two fifths of their height.
//
// Only rocks within their reach of the eye are drawn (sim/rockfield.ts
// rockReach: 220 m for 0.3 m stones, 2 km for the big blocks), shrinking into
// the ground over the last 15% of it, so none pops. Work is spread: the
// cells' ground context is worked out a few milliseconds a frame, the rocks'
// seats are kept (in body-fixed terms) and refreshed round-robin, and the
// instance lists are rebuilt only when the eye has moved 8 m, the patch has
// changed or new rocks have come in.
import * as THREE from 'three/webgpu';
import { attribute, dot, float, fract, length, max, mix, positionWorld, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { blankMap } from './grounddetail';
import { hazeNodes } from './groundcover';
import type { RockType } from '../sim/mining';
import { rockField, rockReach, ROCK_CLASSES, ROCK_MIN, ROCK_SHAPES, type Rock, type RockField } from '../sim/rockfield';
import type { BodyDef } from '../sim/sol';
import type { SurfaceSite } from '../sim/surface';
import type { PatchShape } from '../sim/worldground';
import { rng } from '../sim/paintcore';

/** Instances each mesh can hold. */
/** Levels of detail: icosphere subdivision, most instances a mesh holds. Beyond NEAR_LOD the middle one, beyond 3 x NEAR_LOD the coarsest. */
export const LODS = [{ detail: 2, max: 2048, name: 'near' }, { detail: 1, max: 4096, name: 'mid' }, { detail: 0, max: 8192, name: 'far' }] as const;
/** Beyond this distance (m, scaled by the rock's size) the coarse shape is used. */
export const NEAR_LOD = (size: number) => 30 + 25 * size;
/** Soft contact shadows are laid under rocks within this distance (m, scaled by size), at most SHADOW_MAX_N of them. */
const BLOB_RANGE = (size: number) => 40 + 60 * size;
const SHADOW_MAX_N = 4096;

/**
 * A rock's shape: an icosphere pushed in and out by noise and cut by a few
 * planes (so it has faces and edges, not a blob), with a flat-ish bottom,
 * scaled into the unit box (x, y in -0.5..0.5, z -0.5..0.5, up z), faceted
 * normals, and a vertex colour darkening its underside and hollows. The two
 * levels of detail share the deformation, so a rock keeps its outline when
 * it changes.
 */
export function rockGeometry(shape: number, detail: number): THREE.BufferGeometry {
  const r = rng(0x7a11 + 977 * shape);
  const lumps = Array.from({ length: 6 }, () => {
    const z = 2 * r() - 1, a = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
    return { d: [q * Math.cos(a), q * Math.sin(a), z], k: 0.08 + 0.12 * r() };
  });
  const cuts = Array.from({ length: 4 + Math.floor(r() * 4) }, () => {
    const z = 1.6 * r() - 0.6, a = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
    return { n: [q * Math.cos(a), q * Math.sin(a), z], o: 0.6 + 0.25 * r() };
  });
  const stretch = [1 + 0.35 * r(), 0.8 + 0.25 * r(), 1];
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const p = geo.getAttribute('position');
  const v = new THREE.Vector3();
  for (let k = 0; k < p.count; k++) {
    v.fromBufferAttribute(p, k).normalize();
    let rad = 1;
    for (const l of lumps) rad += l.k * Math.max(0, v.x * l.d[0] + v.y * l.d[1] + v.z * l.d[2]) ** 2;
    v.multiplyScalar(rad);
    for (const c of cuts) {
      const d = v.x * c.n[0] + v.y * c.n[1] + v.z * c.n[2] - c.o;
      if (d > 0) v.set(v.x - c.n[0] * d, v.y - c.n[1] * d, v.z - c.n[2] * d);
    }
    if (v.z < -0.55) v.z = -0.55 - 0.1 * (v.z + 0.55);
    p.setXYZ(k, v.x * stretch[0], v.y * stretch[1], v.z * stretch[2]);
  }
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const sx = 1 / (bb.max.x - bb.min.x), sy = 1 / (bb.max.y - bb.min.y), sz = 1 / (bb.max.z - bb.min.z);
  const s = Math.min(sx, sy);
  const cx = (bb.max.x + bb.min.x) / 2, cy = (bb.max.y + bb.min.y) / 2, cz = (bb.max.z + bb.min.z) / 2;
  const col = new Float32Array(p.count * 3);
  for (let k = 0; k < p.count; k++) {
    const x = (p.getX(k) - cx) * s, y = (p.getY(k) - cy) * s, z = (p.getZ(k) - cz) * sz;
    p.setXYZ(k, x, y, z);
    const ao = 0.65 + 0.35 * Math.min(1, Math.max(0, (z + 0.5) / 0.7));
    col[3 * k] = col[3 * k + 1] = col[3 * k + 2] = ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Where a rock sits, kept in body-fixed terms: its ground radius under its centre and its ground's slope (east, north rise per metre). */
interface Seat {
  radius: number;
  ge: number;
  gn: number;
  /** Its matrix at full size in a patch's axes, and that patch (made when first drawn on it). */
  shape?: PatchShape;
  mat?: Float32Array;
  /** Its place in those axes, and its up (tilted half-way to the slope). */
  p?: [number, number, number];
  up?: [number, number, number];
}

export interface RockLayerStats {
  /** Rocks drawn, near and far shapes. */
  near: number;
  far: number;
  /** Instance-buffer uploads so far (one a non-empty mesh a rebuild), and rebuilds in the last second. */
  uploads: number;
  rebuildsPerSecond: number;
  uploadsPerSecond: number;
  /** Rocks looked at in the last rebuild (in cells near enough for their size class). */
  scanned: number;
  /** Cells known and still to work out. */
  cells: number;
  pending: number;
  /** Last rebuild of the instance lists, ms; worst so far. */
  rebuildMs: number;
  worstMs: number;
}

/** The rocks on the ground near the eye. Add `group` to the terrain patch's mesh (it is placed in the patch's axes). */
export class RockLayer {
  readonly group = new THREE.Group();
  private readonly meshes: { mesh: THREE.InstancedMesh; info: THREE.InstancedBufferAttribute; n: number }[] = [];
  private readonly map: THREE.TextureNode;
  private readonly tint = uniform(new THREE.Color(0xffffff));
  private readonly blank: THREE.Texture;
  /** The rocks' own material, and (built on first use) the one for ground under a thick air (rock-coloured, hazed). */
  private readonly plainMaterial: THREE.Material;
  private coverMaterial: THREE.Material | null = null;
  private readonly rockTone = uniform(new THREE.Vector3(0.2, 0.19, 0.17));
  private covered = false;
  private field: RockField | null = null;
  private shape: PatchShape | null = null;
  private seats = new Map<number, Seat>();
  private eye: [number, number, number] | null = null;
  private keys: number[] = [];
  private keysAt: [number, number] | null = null;
  private dirty = true;
  private readonly uploadTimes: [number, number][] = [];
  /** Every cell and size class in reach of the eye where the instance lists were last built is made. */
  private complete = false;
  /** Uploads and rebuilds in the last second. */
  private rates(): void {
    const now = performance.now();
    while (this.uploadTimes.length && now - this.uploadTimes[0][0] > 1000) this.uploadTimes.shift();
    this.stats.rebuildsPerSecond = this.uploadTimes.length;
    this.stats.uploadsPerSecond = this.uploadTimes.reduce((a, u) => a + u[1], 0);
  }
  /** Per cell and size class, its rocks' rough places in the present patch's axes (for culling before seating). */
  private where = new Map<number, Float32Array>();
  enabled = true;
  /** The sun in the patch's axes (unit; x east, y north, z up), for the contact shadows. */
  sun: [number, number, number] = [0, 0, 1];
  private readonly blobs: THREE.InstancedMesh;
  private readonly blobAt = uniform(new THREE.Vector3());
  private readonly blobR = uniform(1);
  private readonly blobOn = uniform(0);
  /**
   * Real shadows within `radius` m of `at` (scene, camera-relative) this frame:
   * the contact blobs fade out there. Null: blobs everywhere.
   */
  blobFade(at: THREE.Vector3 | null, radius = 0): void {
    this.blobOn.value = at ? 1 : 0;
    if (at) {
      this.blobAt.value.copy(at);
      this.blobR.value = radius;
    }
  }
  private nBlobs = 0;
  /** The soft contact shadows drawn or not (space.surface.layers). */
  get blobsOn(): boolean {
    return this.blobs.visible;
  }
  set blobsOn(v: boolean) {
    this.blobs.visible = v;
  }
  readonly stats: RockLayerStats = { near: 0, far: 0, uploads: 0, rebuildsPerSecond: 0, uploadsPerSecond: 0, scanned: 0, cells: 0, pending: 0, rebuildMs: 0, worstMs: 0 };

  constructor() {
    this.blank = blankMap();
    const info = attribute('rockInfo', 'vec3');
    this.map = texture(this.blank, vec2(fract(info.x), info.y));
    // Matte, as the ground (no specular glint).
    const material = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, specularIntensity: 0, vertexColors: true });
    // The ground's colour where the rock lies, a little brighter (fresh rock, less weathered than the regolith), by its own shade.
    material.colorNode = vec4(this.map.rgb.mul(this.tint).mul(info.z).mul(1.1), float(1));
    this.plainMaterial = material;
    // Soft contact shadows: a dark blur stretched away from the sun under each near rock, so it sits on the ground.
    const blobMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
    const r = length(uv().sub(0.5).mul(vec2(1, 1)));
    // Inside the casters' shadow map (render/castershadows.ts) real shadows replace the blobs: faded out there.
    const inMap = float(1).sub(smoothstep(this.blobR.mul(0.75), this.blobR.mul(0.95), length(positionWorld.sub(this.blobAt))).mul(this.blobOn));
    blobMat.colorNode = vec4(vec3(0), float(1).sub(smoothstep(0.15, 0.5, r)).mul(0.55).mul(inMap));
    this.blobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), blobMat, SHADOW_MAX_N);
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blobs.count = 0;
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    this.blobs.name = 'rock-shadows';
    this.group.add(this.blobs);
    for (let lod = 0; lod < LODS.length; lod++) {
      for (let s = 0; s < ROCK_SHAPES; s++) {
        const geo = rockGeometry(s, LODS[lod].detail);
        const max = LODS[lod].max;
        const infoAttr = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('rockInfo', infoAttr);
        const mesh = new THREE.InstancedMesh(geo, material, max);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.name = `rocks-${LODS[lod].name}-${s}`;
        this.group.add(mesh);
        this.meshes.push({ mesh, info: infoAttr, n: 0 });
      }
    }
    this.group.name = 'rocks';
  }

  /**
   * Ground with a cover (sim/groundcover.ts; a world with thick air) or not:
   * there the rocks are the world's rock (its type: stony grey-brown,
   * carbon-rich near black, metal grey, basalt dark, ice pale), a quarter of the map's own hue, and
   * hazed by the air (render/groundcover.ts). Elsewhere the material is the
   * plain one, unchanged.
   */
  cover(on: boolean, rock: RockType | null = 'S'): void {
    const tone: Record<RockType, [number, number, number]> = { S: [0.21, 0.195, 0.175], C: [0.075, 0.072, 0.07], M: [0.26, 0.26, 0.27], V: [0.11, 0.105, 0.1], I: [0.55, 0.58, 0.62] };
    this.rockTone.value.set(...tone[rock ?? 'S']);
    if (on === this.covered) return;
    this.covered = on;
    if (on && !this.coverMaterial) {
      const info = attribute('rockInfo', 'vec3');
      const m = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, specularIntensity: 0, vertexColors: true });
      const c = this.map.rgb.mul(this.tint);
      const hue = c.div(max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-3));
      const { T, add } = hazeNodes();
      m.colorNode = vec4(vec3(this.rockTone).mul(mix(vec3(1), hue, 0.25)).mul(info.z).mul(T), float(1));
      m.emissiveNode = add;
      this.coverMaterial = m;
    }
    const mat = on ? this.coverMaterial! : this.plainMaterial;
    for (const s of this.meshes) s.mesh.material = mat;
  }

  /** Follow the globe's map and tint (as the patch does). */
  setMap(tex: THREE.Texture | null, colour: THREE.Color): void {
    this.map.value = tex ?? this.blank;
    this.tint.value.copy(colour);
  }

  /** Drop everything (another body, or no patch). */
  clear(): void {
    this.field = null;
    this.shape = null;
    this.seats.clear();
    this.where.clear();
    this.keys = [];
    this.keysAt = null;
    this.complete = false;
    this.eye = null;
    for (const m of this.meshes) m.mesh.count = 0;
    this.blobs.count = 0;
    this.stats.near = this.stats.far = 0;
  }

  /**
   * Each frame with a patch: the body, its sites, the patch's shape, and the
   * eye in the patch's axes. Spends up to `budget` ms on new cells.
   */
  update(def: BodyDef, sites: readonly SurfaceSite[], shape: PatchShape, eye: [number, number, number], budget = 3): void {
    this.group.visible = this.enabled;
    this.rates();
    if (!this.enabled) return;
    const f = rockField(def, sites);
    if (this.field !== f) {
      this.clear();
      this.field = f;
    }
    if (this.shape !== shape) {
      // A new patch: the rocks are seated on it afresh as they are drawn (Seat.shape).
      this.shape = shape;
      this.dirty = true;
      this.complete = false;
      this.where.clear();
    }
    if (this.seats.size > 150000) this.seats.clear();
    // The eye over the ground.
    const ll = toLatLon(shape, eye);
    const ground = shape.radiusAt(ll.lat, ll.lon);
    const height = ll.radius - (Number.isFinite(ground) ? ground : ll.radius);
    if (!Number.isFinite(ground) || height > 2500) {
      for (const m of this.meshes) m.mesh.count = 0;
      this.blobs.count = 0;
      this.stats.near = this.stats.far = 0;
      this.eye = null;
      return;
    }
    const reach = Math.min(2000, Math.sqrt(Math.max(0, 2000 ** 2 - height ** 2)) + 50);
    if (!this.keysAt || Math.hypot(ll.lat - this.keysAt[0], (ll.lon - this.keysAt[1]) * Math.cos((ll.lat * Math.PI) / 180)) * (Math.PI / 180) * shape.r0 > 60) {
      this.keys = f.cellsNear(ll.lat, ll.lon, reach);
      this.keysAt = [ll.lat, ll.lon];
      this.dirty = true;
      this.complete = false;
    }
    const t0 = performance.now();
    const moved = !this.eye || Math.hypot(eye[0] - this.eye[0], eye[1] - this.eye[1], eye[2] - this.eye[2]) >= Math.max(8, 0.05 * height);
    // Still, and everything in reach made: nothing to do (a few microseconds a frame).
    if (this.complete && !this.dirty && !moved) return;
    // New cells, nearest first, within the budget.
    let pending = 0;
    for (const key of this.keys) {
      if (f.has(key)) continue;
      if (performance.now() - t0 > budget) { pending++; continue; }
      f.cell(key);
      this.dirty = true;
    }
    // Their rocks, size class by size class where the class can be seen from here, within the rest of the budget.
    // (Made here, never inside the rebuild: a rebuild that ran out of time with classes still unmade left itself dirty, and
    // so ran every frame, for ever.)
    const D = Math.PI / 180;
    for (const key of this.keys) {
      if (!f.has(key)) continue;
      const g = f.geom(key);
      const cellDist = Math.max(0, Math.hypot((g.lat - ll.lat) * D * shape.r0, (g.lon - ll.lon) * D * shape.r0 * Math.cos(ll.lat * D)) - g.reach);
      for (let c = 0; c < ROCK_CLASSES; c++) {
        if (f.made(key, c) || Math.hypot(cellDist, height) > rockReach(ROCK_MIN * 2 ** (c + 1))) continue;
        if (performance.now() - t0 > budget) { pending++; continue; }
        f.rocks(key, c);
        this.dirty = true;
      }
    }
    this.stats.cells = this.keys.length;
    this.stats.pending = pending;
    this.complete = pending === 0;
    // Rebuilt when something new is in, or the eye has moved 8 m, or 5% of its height (from high up the rocks are far, their fades broad).
    if (!this.dirty && !moved) return;
    this.rebuild(f, shape, eye, ll, height);
    this.eye = eye;
    this.dirty = false;
    const ms = performance.now() - t0;
    this.stats.rebuildMs = ms;
    this.stats.worstMs = Math.max(this.stats.worstMs, ms);
  }

  private seat(shape: PatchShape, r: Rock): Seat | null {
    let s = this.seats.get(r.id);
    if (s && s.shape === shape) return s;
    const rad = shape.radiusAt(r.lat, r.lon);
    if (!Number.isFinite(rad)) return null;
    // Slope over the rock's own width (at least 2 m).
    const d = Math.max(1, r.size / 2), m = d / shape.r0 * (180 / Math.PI);
    const cl = Math.max(1e-3, Math.cos((r.lat * Math.PI) / 180));
    const re = shape.radiusAt(r.lat, r.lon + m / cl), rn = shape.radiusAt(r.lat + m, r.lon);
    s = { radius: rad, ge: Number.isFinite(re) ? (re - rad) / d : 0, gn: Number.isFinite(rn) ? (rn - rad) / d : 0, shape };
    s.p = shape.local(r.lat, r.lon, rad);
    this.seats.set(r.id, s);
    s.mat = this.compose(s, r, 1);
    return s;
  }

  /** The instance lists afresh, from the rocks made so far. */
  private rebuild(f: RockField, shape: PatchShape, eye: [number, number, number], ll: { lat: number; lon: number }, height: number): void {
    for (const m of this.meshes) m.n = 0;
    this.nBlobs = 0;
    const R = shape.r0, D = Math.PI / 180;
    let scanned = 0;
    for (const key of this.keys) {
      if (!f.has(key)) continue;
      const g = f.geom(key);
      const cellDist = Math.max(0, Math.hypot((g.lat - ll.lat) * D * R, (g.lon - ll.lon) * D * R * Math.cos(ll.lat * D)) - g.reach);
      for (let c = 0; c < ROCK_CLASSES; c++) {
        const top = ROCK_MIN * 2 ** (c + 1);
        if (Math.hypot(cellDist, height) > rockReach(top)) continue;
        if (!f.made(key, c)) continue;
        const list = f.rocks(key, c);
        if (!list.length) continue;
        let xyz = this.where.get(key * 8 + c);
        if (!xyz) {
          // Rough places: on the ground's radius at the cell's middle (good to the relief across a cell).
          const gr = shape.radiusAt(g.lat, g.lon), rr = Number.isFinite(gr) ? gr : shape.r0;
          xyz = new Float32Array(list.length * 3);
          list.forEach((r, k) => xyz!.set(shape.local(r.lat, r.lon, rr), 3 * k));
          this.where.set(key * 8 + c, xyz);
        }
        scanned += list.length;
        for (let k = 0; k < list.length; k++) {
          const r = list[k];
          const L = rockReach(r.size);
          if (Math.hypot(xyz[3 * k] - eye[0], xyz[3 * k + 1] - eye[1], xyz[3 * k + 2] - eye[2]) > L + 60) continue;
          const s = this.seat(shape, r);
          if (!s) continue;
          const p = s.p!;
          const dist = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
          if (dist > L) continue;
          const fade = Math.min(1, (L - dist) / (0.15 * L));
          if (fade < 0.15) continue;
          const lod = dist < NEAR_LOD(r.size) ? 0 : dist < 3 * NEAR_LOD(r.size) ? 1 : 2;
          const slot = this.meshes[lod * ROCK_SHAPES + r.shape];
          if (slot.n >= LODS[lod].max) continue;
          (slot.mesh.instanceMatrix.array as Float32Array).set(fade === 1 ? s.mat! : this.compose(s, r, fade), 16 * slot.n);
          if (dist < BLOB_RANGE(r.size) && this.nBlobs < SHADOW_MAX_N) this.blob(s, r, fade);
          const u = (r.lon + 180) / 360, v = (r.lat + 90) / 180;
          slot.info.setXYZ(slot.n, u, v, r.shade);
          slot.n++;
        }
      }
    }
    let near = 0, far = 0;
    this.meshes.forEach((m, k) => {
      m.mesh.count = m.n;
      // Upload only what is drawn.
      m.mesh.instanceMatrix.clearUpdateRanges();
      m.mesh.instanceMatrix.addUpdateRange(0, 16 * m.n);
      m.mesh.instanceMatrix.needsUpdate = true;
      m.info.clearUpdateRanges();
      m.info.addUpdateRange(0, 3 * m.n);
      m.info.needsUpdate = true;
      if (k < ROCK_SHAPES) near += m.n; else far += m.n;
    });
    this.stats.near = near;
    this.stats.far = far;
    this.stats.scanned = scanned;
    this.blobs.count = this.nBlobs;
    this.blobs.instanceMatrix.clearUpdateRanges();
    this.blobs.instanceMatrix.addUpdateRange(0, 16 * this.nBlobs);
    this.blobs.instanceMatrix.needsUpdate = true;
    // Uploads: one a mesh with anything in it, each rebuild (none while the eye is still and nothing new comes in).
    const n = this.meshes.filter((m) => m.n > 0).length + (this.nBlobs > 0 ? 1 : 0);
    this.uploadTimes.push([performance.now(), n]);
    this.stats.uploads += n;
  }

  private readonly cm = { mat: new THREE.Matrix4(), q: new THREE.Quaternion(), qy: new THREE.Quaternion(), up: new THREE.Vector3(), z: new THREE.Vector3(0, 0, 1), pos: new THREE.Vector3(), scl: new THREE.Vector3() };
  /** A rock's matrix, shrunk by `fade`: sat on its ground, tilted half-way to its slope, partly sunk. */
  private compose(s: Seat, r: Rock, fade: number): Float32Array {
    const { mat, q, qy, up, z, pos, scl } = this.cm;
    const p = s.p!, shape = s.shape!;
    // Up: the radial direction here, tilted half-way to the ground's slope.
    up.set(p[0], p[1], p[2] + shape.r0).normalize();
    up.x -= 0.5 * s.ge; up.y -= 0.5 * s.gn;
    up.normalize();
    s.up = [up.x, up.y, up.z];
    q.setFromUnitVectors(z, up);
    qy.setFromAxisAngle(z, r.yaw);
    q.multiply(qy);
    const size = r.size * fade, h = size * r.flat;
    const tilt = Math.hypot(s.ge, s.gn);
    // Centre: up from the ground by half its height less what is buried (more on a slope, so no uphill edge floats).
    const lift = (0.5 - r.sink) * h - 0.25 * tilt * size;
    pos.set(p[0] + up.x * lift, p[1] + up.y * lift, p[2] + up.z * lift);
    scl.set(size, size, h);
    mat.compose(pos, q, scl);
    return new Float32Array(mat.elements);
  }

  private readonly bm = { m: new THREE.Matrix4(), x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3() };
  /** A contact shadow under a rock: on the ground, stretched away from the sun by the rock's height over the sun's. */
  private blob(s: Seat, r: Rock, fade: number): void {
    const [sx, sy, sz] = this.sun;
    if (sz < 0.03) return;
    const { m, x, y, z } = this.bm;
    z.set(s.up![0], s.up![1], s.up![2]);
    // Away from the sun, along the ground.
    x.set(-sx, -sy, -sz).addScaledVector(z, sx * z.x + sy * z.y + sz * z.z);
    if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
    x.normalize();
    y.crossVectors(z, x);
    const size = r.size * fade, h = size * r.flat, tanElev = sz / Math.max(1e-3, Math.hypot(sx, sy));
    const len = size * Math.min(4, Math.max(1, 0.8 + (0.7 * h) / size / tanElev));
    const off = len / 2 - 0.35 * size, lift = 0.02 + 0.03 * len;
    const p = s.p!;
    m.makeBasis(x.clone().multiplyScalar(len), y.clone().multiplyScalar(0.95 * size), z);
    m.setPosition(p[0] + x.x * off + z.x * lift, p[1] + x.y * off + z.y * lift, p[2] + x.z * off + z.z * lift);
    this.blobs.setMatrixAt(this.nBlobs++, m);
  }

  /** Triangles drawn now. */
  triangles(): number {
    let t = 0;
    for (const m of this.meshes) t += m.mesh.count * (m.mesh.geometry.getAttribute('position').count / 3);
    return t;
  }
}

/** A point in the patch's axes to latitude, longitude (degrees) and radius. */
export function toLatLon(shape: PatchShape, p: readonly number[]): { lat: number; lon: number; radius: number } {
  const D = Math.PI / 180;
  const cla = Math.cos(shape.lat * D), sla = Math.sin(shape.lat * D), clo = Math.cos(shape.lon * D), slo = Math.sin(shape.lon * D);
  const E = [-slo, clo, 0], N = [-sla * clo, -sla * slo, cla], U = [cla * clo, cla * slo, sla];
  const x = E[0] * p[0] + N[0] * p[1] + U[0] * (p[2] + shape.r0);
  const y = E[1] * p[0] + N[1] * p[1] + U[1] * (p[2] + shape.r0);
  const zz = E[2] * p[0] + N[2] * p[1] + U[2] * (p[2] + shape.r0);
  const radius = Math.hypot(x, y, zz);
  return { lat: Math.asin(zz / radius) / D, lon: Math.atan2(y, x) / D, radius };
}
