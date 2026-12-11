// Rocks and boulders drawn on the terrain patch (sim/rockfield.ts says where
// they lie; this draws them). ROCK_SHAPES seeded shapes at two levels of
// detail, one InstancedMesh each (12 draws), tinted by the globe's own map at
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
import { attribute, float, fract, texture, uniform, vec2, vec4 } from 'three/tsl';
import { rockField, rockReach, ROCK_CLASSES, ROCK_MIN, ROCK_SHAPES, type Rock, type RockField } from '../sim/rockfield';
import type { BodyDef } from '../sim/sol';
import type { SurfaceSite } from '../sim/surface';
import type { PatchShape } from '../sim/worldground';
import { rng } from '../sim/paintcore';

/** Instances each mesh can hold. */
const NEAR_MAX = 2048, FAR_MAX = 6144;
/** Beyond this distance (m, scaled by the rock's size) the coarse shape is used. */
const NEAR_LOD = (size: number) => 30 + 25 * size;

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
    const ao = 0.5 + 0.5 * Math.min(1, Math.max(0, (z + 0.5) / 0.7));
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
  /** Its place in those axes. */
  p?: [number, number, number];
}

export interface RockLayerStats {
  /** Rocks drawn, near and far shapes. */
  near: number;
  far: number;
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
  private field: RockField | null = null;
  private shape: PatchShape | null = null;
  private seats = new Map<number, Seat>();
  private eye: [number, number, number] | null = null;
  private keys: number[] = [];
  private keysAt: [number, number] | null = null;
  private dirty = true;
  private reseat: number[] = [];
  /** Per cell and size class, its rocks' rough places in the present patch's axes (for culling before seating). */
  private where = new Map<number, Float32Array>();
  enabled = true;
  readonly stats: RockLayerStats = { near: 0, far: 0, scanned: 0, cells: 0, pending: 0, rebuildMs: 0, worstMs: 0 };

  constructor() {
    this.blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.blank.colorSpace = THREE.SRGBColorSpace;
    this.blank.needsUpdate = true;
    const info = attribute('rockInfo', 'vec3');
    this.map = texture(this.blank, vec2(fract(info.x), info.y));
    const material = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, vertexColors: true });
    // The ground's colour where the rock lies, a little darker rock (it is not dusted over like the ground), by its own shade.
    material.colorNode = vec4(this.map.rgb.mul(this.tint).mul(info.z).mul(0.85), float(1));
    for (const lod of [0, 1]) {
      for (let s = 0; s < ROCK_SHAPES; s++) {
        const geo = rockGeometry(s, lod === 0 ? 2 : 1);
        const max = lod === 0 ? NEAR_MAX : FAR_MAX;
        const infoAttr = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('rockInfo', infoAttr);
        const mesh = new THREE.InstancedMesh(geo, material, max);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.name = `rocks-${lod ? 'far' : 'near'}-${s}`;
        this.group.add(mesh);
        this.meshes.push({ mesh, info: infoAttr, n: 0 });
      }
    }
    this.group.name = 'rocks';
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
    this.eye = null;
    for (const m of this.meshes) m.mesh.count = 0;
    this.stats.near = this.stats.far = 0;
  }

  /**
   * Each frame with a patch: the body, its sites, the patch's shape, and the
   * eye in the patch's axes. Spends up to `budget` ms on new cells.
   */
  update(def: BodyDef, sites: readonly SurfaceSite[], shape: PatchShape, eye: [number, number, number], budget = 3): void {
    this.group.visible = this.enabled;
    if (!this.enabled) return;
    const f = rockField(def, sites);
    if (this.field !== f) {
      this.clear();
      this.field = f;
    }
    if (this.shape !== shape) {
      this.shape = shape;
      this.dirty = true;
      this.reseat = [...this.seats.keys()];
      this.where.clear();
    }
    if (this.seats.size > 150000) this.seats.clear();
    // The eye over the ground.
    const ll = toLatLon(shape, eye);
    const ground = shape.radiusAt(ll.lat, ll.lon);
    const height = ll.radius - (Number.isFinite(ground) ? ground : ll.radius);
    if (!Number.isFinite(ground) || height > 2500) {
      for (const m of this.meshes) m.mesh.count = 0;
      this.stats.near = this.stats.far = 0;
      this.eye = null;
      return;
    }
    const reach = Math.min(2000, Math.sqrt(Math.max(0, 2000 ** 2 - height ** 2)) + 50);
    if (!this.keysAt || Math.hypot(ll.lat - this.keysAt[0], (ll.lon - this.keysAt[1]) * Math.cos((ll.lat * Math.PI) / 180)) * (Math.PI / 180) * shape.r0 > 60) {
      this.keys = f.cellsNear(ll.lat, ll.lon, reach);
      this.keysAt = [ll.lat, ll.lon];
      this.dirty = true;
    }
    const t0 = performance.now();
    // New cells, nearest first, within the budget.
    let pending = 0;
    for (const key of this.keys) {
      if (f.has(key)) continue;
      if (performance.now() - t0 > budget) { pending++; continue; }
      f.cell(key);
      this.dirty = true;
    }
    // Refresh some seats from the present patch.
    for (let n = 0; n < 400 && this.reseat.length; n++) {
      const id = this.reseat.pop()!;
      if (this.seats.has(id)) this.seats.delete(id);
    }
    this.stats.cells = this.keys.length;
    this.stats.pending = pending;
    // Rebuilt when the eye has moved 8 m, or 5% of its height (from high up the rocks are far, their fades broad).
    if (!this.dirty && this.eye && Math.hypot(eye[0] - this.eye[0], eye[1] - this.eye[1], eye[2] - this.eye[2]) < Math.max(8, 0.05 * height)) return;
    pending += this.rebuild(f, shape, eye, ll, height, t0 + 2 * budget);
    this.stats.pending = pending;
    this.eye = eye;
    this.dirty = this.reseat.length > 0 || pending > 0;
    const ms = performance.now() - t0;
    this.stats.rebuildMs = ms;
    this.stats.worstMs = Math.max(this.stats.worstMs, ms);
  }

  private seat(shape: PatchShape, r: Rock): Seat | null {
    let s = this.seats.get(r.id);
    if (s) return s;
    const rad = shape.radiusAt(r.lat, r.lon);
    if (!Number.isFinite(rad)) return null;
    // Slope over the rock's own width (at least 2 m).
    const d = Math.max(1, r.size / 2), m = d / shape.r0 * (180 / Math.PI);
    const cl = Math.max(1e-3, Math.cos((r.lat * Math.PI) / 180));
    const re = shape.radiusAt(r.lat, r.lon + m / cl), rn = shape.radiusAt(r.lat + m, r.lon);
    s = { radius: rad, ge: Number.isFinite(re) ? (re - rad) / d : 0, gn: Number.isFinite(rn) ? (rn - rad) / d : 0 };
    this.seats.set(r.id, s);
    return s;
  }

  /** The instance lists afresh. Rocks not yet made are made until `until` (performance.now()), the rest left for later: returns how many cell classes were left. */
  private rebuild(f: RockField, shape: PatchShape, eye: [number, number, number], ll: { lat: number; lon: number }, height: number, until: number): number {
    let left = 0;
    for (const m of this.meshes) m.n = 0;
    const R = shape.r0, D = Math.PI / 180;
    let scanned = 0;
    for (const key of this.keys) {
      if (!f.has(key)) continue;
      const g = f.geom(key);
      const cellDist = Math.max(0, Math.hypot((g.lat - ll.lat) * D * R, (g.lon - ll.lon) * D * R * Math.cos(ll.lat * D)) - g.reach);
      for (let c = 0; c < ROCK_CLASSES; c++) {
        const top = ROCK_MIN * 2 ** (c + 1);
        if (Math.hypot(cellDist, height) > rockReach(top)) continue;
        if (!f.made(key, c) && performance.now() > until) {
          left++;
          continue;
        }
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
          if (s.shape !== shape) {
            s.shape = shape;
            s.p = shape.local(r.lat, r.lon, s.radius);
            s.mat = this.compose(s, r, 1);
          }
          const p = s.p!;
          const dist = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
          if (dist > L) continue;
          const fade = Math.min(1, (L - dist) / (0.15 * L));
          if (fade < 0.15) continue;
          const lod = dist < NEAR_LOD(r.size) ? 0 : 1;
          const slot = this.meshes[lod * ROCK_SHAPES + r.shape];
          if (slot.n >= (lod === 0 ? NEAR_MAX : FAR_MAX)) continue;
          (slot.mesh.instanceMatrix.array as Float32Array).set(fade === 1 ? s.mat! : this.compose(s, r, fade), 16 * slot.n);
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
    return left;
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
