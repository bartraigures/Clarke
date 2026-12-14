// Low bushes and scrub clumps near the eye on vegetated ground (worlds whose
// cover, sim/groundcover.ts, has bushes: liquid water under a thick air).
// Nothing is drawn, and nothing is worked out, on any other world.
//
// WHERE: a grid of cells SCRUB_CELL m square in latitude rows (each row's
// longitude step set by its own latitude, so a cell is the same wherever the
// patch is centred: bushes never move when the patch is rebuilt). A cell
// holds a bush with the probability bushDensity x its area (the cover's own
// km- and 330 m-noise on the globe's uv, as the shader, so bushes gather where
// the ground reads as vegetation, and a 40 m clump noise of their own), none
// on a site's pads or works (onWorks; the rest of its apron is graded ground
// that keeps its cover) or its strip (sim/strips.ts, from each base's data,
// with STRIP_CLEAR round it), none on steep ground.
//
// DRAWN: SCRUB_SHAPES low-poly lumpy domes (about 80 triangles), one
// InstancedMesh each, dark olive about the map's own hue, hazed by the air;
// within SCRUB_REACH of the eye, shrinking into the ground over the last 15%
// of it. Cells are judged once (cached); the instance lists are rebuilt when
// the eye has moved SCRUB_MOVE m or the patch has changed.
import * as THREE from 'three/webgpu';
import { attribute, dot, float, fract, max, mix, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { blankMap } from './grounddetail';
import { hazeNodes } from './groundcover';
import { bushDensity, uvCells, wrappedNoise, COVER_SCALES, type GroundCover } from '../sim/groundcover';
import { hash4, remix } from '../sim/paintcore';
import { rangeBearing, type SurfaceSite } from '../sim/surface';
import { BASE_KEEPOUT } from '../sim/baseworks';
import { onStrip, type Strip } from '../sim/strips';
import type { PatchShape } from '../sim/worldground';
import { toLatLon } from './rockfield';

/** Cell size, m; reach, m; rebuild after the eye moves this far, m; shapes; most bushes drawn. */
export const SCRUB_CELL = 5;
export const SCRUB_REACH = 130;
const SCRUB_MOVE = 4;
/** The cells are walked again when the eye has gone this far (m) from where they last were. */
const GATHER_MOVE = 30;
export const SCRUB_SHAPES = 3;
const SCRUB_MAX = 4096;
const D = Math.PI / 180;

/** A bush's shape: a lumpy, flat-bottomed dome in the unit box (z up, -0.5..0.5), darker underneath. */
export function bushGeometry(shape: number): THREE.BufferGeometry {
  let h = hash4(shape, 7, 11, 0x5c2b);
  const r = () => ((h = remix(h + 0x9e3779b9)) / 4294967296);
  const lumps = Array.from({ length: 7 }, () => {
    const z = 0.2 + 0.8 * r(), a = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
    return { d: [q * Math.cos(a), q * Math.sin(a), z], k: 0.15 + 0.2 * r() };
  });
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.getAttribute('position');
  const v = new THREE.Vector3();
  for (let k = 0; k < p.count; k++) {
    v.fromBufferAttribute(p, k).normalize();
    let rad = 0.8;
    for (const l of lumps) rad += l.k * Math.max(0, v.x * l.d[0] + v.y * l.d[1] + v.z * l.d[2]) ** 3;
    v.multiplyScalar(rad);
    if (v.z < -0.2) v.z = -0.2;
    p.setXYZ(k, v.x, v.y, v.z);
  }
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const sx = 1 / Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y), sz = 1 / (bb.max.z - bb.min.z);
  const cx = (bb.max.x + bb.min.x) / 2, cy = (bb.max.y + bb.min.y) / 2, cz = (bb.max.z + bb.min.z) / 2;
  const col = new Float32Array(p.count * 3);
  for (let k = 0; k < p.count; k++) {
    const x = (p.getX(k) - cx) * sx, y = (p.getY(k) - cy) * sx, z = (p.getZ(k) - cz) * sz;
    p.setXYZ(k, x, y, z);
    const ao = 0.45 + 0.55 * Math.min(1, Math.max(0, (z + 0.5) / 0.8));
    col[3 * k] = col[3 * k + 1] = col[3 * k + 2] = ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

interface Bush {
  lat: number;
  lon: number;
  /** Diameter and height, m; turn; shade; stock shape. */
  size: number;
  height: number;
  yaw: number;
  shade: number;
  shape: number;
  /** Its place in the patch's axes (for the shape it was seated on) and matrix at full size. */
  at?: PatchShape;
  p?: [number, number, number];
  mat?: Float32Array;
}

/**
 * The bushes in a cell (row J, column I of the grid at SCRUB_CELL m), for a
 * cover on a body of radius R: pure and deterministic (tested).
 */
export function bushesIn(c: GroundCover, R: number, seed: number, J: number, I: number): Bush[] {
  const dl = SCRUB_CELL / R / D;
  const latRow = (J + 0.5) * dl;
  const dlon = dl / Math.max(1e-3, Math.cos(latRow * D));
  let h = hash4(I, J, 3, seed);
  const r = () => ((h = remix(h + 0x9e3779b9)) / 4294967296);
  const lat = (J + r()) * dl, lon = -180 + (I + r()) * dlon;
  const u = (lon + 180) / 360, v = (lat + 90) / 180;
  const [lu, lv] = uvCells(R, COVER_SCALES.large), [mu, mv] = uvCells(R, COVER_SCALES.mid);
  const n = {
    large: wrappedNoise(u * lu, v * lv, lu, lv),
    mid: wrappedNoise(u * mu + 17, v * mv + 5, mu, mv),
    // Their own clumping, 40 m (metres along the ground).
    clump: wrappedNoise((lat * D * R) / 40, (lon * D * R * Math.cos(lat * D)) / 40 + 0.5, 1e9, 1e9),
  };
  const p = bushDensity(c, n, 0) * SCRUB_CELL * SCRUB_CELL;
  const out: Bush[] = [];
  if (r() < p) {
    const size = 0.6 + 1.6 * r() ** 2;
    out.push({ lat, lon, size, height: size * (0.45 + 0.35 * r()), yaw: 2 * Math.PI * r(), shade: 0.7 + 0.6 * r(), shape: Math.floor(r() * SCRUB_SHAPES) });
  }
  return out;
}

/** Margin kept clear round a base's pads and works, m. */
export const WORKS_CLEAR = 25;
/**
 * Is (lat, lon) on a site's works: a pad (and WORKS_CLEAR round it) or a
 * works box (baseworks.ts BASE_KEEPOUT, and the margin)? The rest of the
 * site's 1.5 km apron is graded ground with its cover, where bushes grow.
 */
export function onWorks(s: SurfaceSite, lat: number, lon: number, R: number): boolean {
  const { range, bearing } = rangeBearing(s.lat, s.lon, lat, lon, R);
  if (range > 3000) return false;
  const e = range * Math.sin(bearing * D), n = range * Math.cos(bearing * D), m = WORKS_CLEAR;
  for (const p of s.pads) if (Math.hypot(e - p.east, n - p.north) < p.radius + m) return true;
  for (const b of BASE_KEEPOUT) if (e > b[0] - m && e < b[2] + m && n > b[1] - m && n < b[3] + m) return true;
  return false;
}

/** Margin kept clear of bushes round a strip (and its overruns), m. */
export const STRIP_CLEAR = 15;

/** Is (lat, lon) on a site's strip, or within STRIP_CLEAR of it? */
export function onStripClear(strip: Strip | null, s: SurfaceSite, lat: number, lon: number): boolean {
  return !!strip && onStrip(strip, s, lat, lon, STRIP_CLEAR);
}

export class ScrubLayer {
  readonly group = new THREE.Group();
  private readonly meshes: { mesh: THREE.InstancedMesh; info: THREE.InstancedBufferAttribute; n: number }[] = [];
  private readonly map: THREE.TextureNode;
  private readonly tint = uniform(new THREE.Color(0xffffff));
  private readonly colour = uniform(new THREE.Vector3(0.05, 0.065, 0.028));
  private readonly blank = blankMap();
  /** Judged cells by row, then column (small integer keys: fast maps). */
  private cells = new Map<number, Map<number, Bush[]>>();
  private nCells = 0;
  private key = '';
  private shape: PatchShape | null = null;
  private eye: [number, number, number] | null = null;
  /** The bushes within GATHER of where they were gathered (the cells are walked only when the eye has gone GATHER_MOVE from there). */
  private nearList: Bush[] = [];
  private nearAt: [number, number, number] | null = null;
  enabled = true;
  readonly stats = { drawn: 0, cells: 0, rebuildMs: 0, worstMs: 0 };

  constructor() {
    const info = attribute('bushInfo', 'vec3');
    this.map = texture(this.blank, vec2(fract(info.x), info.y));
    const material = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, specularIntensity: 0, vertexColors: true });
    // Dark foliage, a quarter of the map's own hue (so it belongs to the ground round it), by its own shade; hazed by the air.
    const c = this.map.rgb.mul(this.tint);
    const hue = c.div(max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-3));
    const { T, add } = hazeNodes();
    material.colorNode = vec4(vec3(this.colour).mul(mix(vec3(1), hue, 0.25)).mul(info.z).mul(T), float(1));
    material.emissiveNode = add;
    for (let s = 0; s < SCRUB_SHAPES; s++) {
      const geo = bushGeometry(s);
      const infoAttr = new THREE.InstancedBufferAttribute(new Float32Array(SCRUB_MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('bushInfo', infoAttr);
      const mesh = new THREE.InstancedMesh(geo, material, SCRUB_MAX);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.name = `scrub-${s}`;
      this.group.add(mesh);
      this.meshes.push({ mesh, info: infoAttr, n: 0 });
    }
    this.group.name = 'scrub';
  }

  /** Follow the globe's map and tint (as the patch does). */
  setMap(tex: THREE.Texture | null, colour: THREE.Color): void {
    this.map.value = tex ?? this.blank;
    this.tint.value.copy(colour);
  }

  private hide(): void {
    for (const m of this.meshes) m.mesh.count = 0;
    this.stats.drawn = 0;
    this.eye = null;
  }

  /**
   * Each frame with a patch: the body (id, radius, seed), its cover (null:
   * nothing drawn), its sites, the patch's shape, the eye in the patch's axes;
   * `stripOf` a site's strip (sim/strips.ts stripFor), kept clear of bushes.
   */
  update(body: { id: string; radius: number; seed: number }, cover: GroundCover | null, sites: readonly SurfaceSite[], shape: PatchShape, eye: [number, number, number], budget = 2, stripOf?: (s: SurfaceSite) => Strip | null): void {
    if (!this.enabled || !cover || cover.bushes <= 0) {
      this.group.visible = false;
      if (this.stats.drawn) this.hide();
      return;
    }
    this.group.visible = true;
    const key = `${body.id}|${body.radius}`;
    if (key !== this.key) {
      this.key = key;
      this.cells.clear();
      this.nCells = 0;
      this.eye = null;
    }
    if (shape !== this.shape) {
      this.shape = shape;
      this.eye = null;
      this.nearAt = null;
      for (const row of this.cells.values()) for (const list of row.values()) for (const b of list) b.at = undefined;
    }
    if (this.eye && Math.hypot(eye[0] - this.eye[0], eye[1] - this.eye[1], eye[2] - this.eye[2]) < SCRUB_MOVE) return;
    const t0 = performance.now();
    if (!this.nearAt || Math.hypot(eye[0] - this.nearAt[0], eye[1] - this.nearAt[1]) > GATHER_MOVE) {
      if (!this.gather(body, cover, sites, shape, eye, t0, budget, stripOf)) {
        this.hide();
        return;
      }
    }
    for (const m of this.meshes) m.n = 0;
    for (const b of this.nearList) this.place(b, shape, eye);
    let drawn = 0;
    for (const m of this.meshes) {
      m.mesh.count = m.n;
      m.mesh.instanceMatrix.clearUpdateRanges();
      m.mesh.instanceMatrix.addUpdateRange(0, 16 * m.n);
      m.mesh.instanceMatrix.needsUpdate = true;
      m.info.clearUpdateRanges();
      m.info.addUpdateRange(0, 3 * m.n);
      m.info.needsUpdate = true;
      drawn += m.n;
    }
    this.stats.drawn = drawn;
    // Cells still to judge: gather again next frame wherever the eye is.
    this.eye = this.nearAt ? eye : null;
    const ms = performance.now() - t0;
    this.stats.rebuildMs = ms;
    this.stats.worstMs = Math.max(this.stats.worstMs, ms);
  }

  /** Walk the cells round the eye (judging new ones within the budget) and keep the bushes near it. False: too high, or off the patch. */
  private gather(body: { id: string; radius: number; seed: number }, cover: GroundCover, sites: readonly SurfaceSite[], shape: PatchShape, eye: [number, number, number], t0: number, budget: number, stripOf?: (s: SurfaceSite) => Strip | null): boolean {
    const R = body.radius;
    const ll = toLatLon(shape, eye);
    const ground = shape.radiusAt(ll.lat, ll.lon);
    const height = ll.radius - (Number.isFinite(ground) ? ground : ll.radius);
    if (!Number.isFinite(ground) || height > SCRUB_REACH) return false;
    const reach = Math.sqrt(Math.max(0, SCRUB_REACH ** 2 - height ** 2)) + GATHER_MOVE + 5;
    const dl = SCRUB_CELL / R / D;
    const J0 = Math.floor((ll.lat - reach / R / D) / dl), J1 = Math.floor((ll.lat + reach / R / D) / dl);
    const near = sites.filter((s) => s.body === body.id && rangeBearing(s.lat, s.lon, ll.lat, ll.lon, R).range < 3000 + reach)
      .map((s) => ({ s, strip: stripOf?.(s) ?? null }));
    const keep: Bush[] = [];
    let incomplete = false;
    for (let J = J0; J <= J1; J++) {
      const latRow = (J + 0.5) * dl;
      const dlon = dl / Math.max(1e-3, Math.cos(latRow * D));
      const span = reach / (R * Math.max(1e-3, Math.cos(latRow * D))) / D;
      const I0 = Math.floor((ll.lon - span + 180) / dlon), I1 = Math.floor((ll.lon + span + 180) / dlon);
      for (let I = I0; I <= I1; I++) {
        let row = this.cells.get(J);
        if (!row) this.cells.set(J, (row = new Map()));
        let list = row.get(I);
        if (!list) {
          if (performance.now() - t0 > budget) { incomplete = true; continue; }
          list = bushesIn(cover, R, body.seed, J, I).filter((b) => !near.some(({ s, strip }) => onWorks(s, b.lat, b.lon, R) || onStripClear(strip, s, b.lat, b.lon)));
          if (this.nCells > 60000) { this.cells.clear(); this.nCells = 0; this.cells.set(J, row); }
          row.set(I, list);
          this.nCells++;
        }
        for (const b of list) keep.push(b);
      }
    }
    this.stats.cells = this.nCells;
    this.nearList = keep;
    this.nearAt = incomplete ? null : [eye[0], eye[1], eye[2]];
    return true;
  }

  private readonly cm = { mat: new THREE.Matrix4(), q: new THREE.Quaternion(), qy: new THREE.Quaternion(), up: new THREE.Vector3(), z: new THREE.Vector3(0, 0, 1), pos: new THREE.Vector3(), scl: new THREE.Vector3() };
  private place(b: Bush, shape: PatchShape, eye: [number, number, number]): void {
    if (b.at !== shape) {
      const rad = shape.radiusAt(b.lat, b.lon);
      if (!Number.isFinite(rad)) return;
      b.at = shape;
      b.p = shape.local(b.lat, b.lon, rad);
      b.mat = undefined;
    }
    const p = b.p!;
    const dist = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
    if (dist > SCRUB_REACH) return;
    const fade = Math.min(1, (SCRUB_REACH - dist) / (0.15 * SCRUB_REACH));
    if (fade < 0.1) return;
    const slot = this.meshes[b.shape];
    if (slot.n >= SCRUB_MAX) return;
    const arr = slot.mesh.instanceMatrix.array as Float32Array;
    if (fade === 1 && b.mat) {
      arr.set(b.mat, 16 * slot.n);
      slot.info.setXYZ(slot.n, (b.lon + 180) / 360, (b.lat + 90) / 180, b.shade);
      slot.n++;
      return;
    }
    const { mat, q, qy, up, z, pos, scl } = this.cm;
    up.set(p[0], p[1], p[2] + shape.r0).normalize();
    q.setFromUnitVectors(z, up);
    qy.setFromAxisAngle(z, b.yaw);
    q.multiply(qy);
    const size = b.size * fade, h = b.height * fade;
    // Its base a little into the ground.
    const lift = 0.5 * h - 0.08 * h;
    pos.set(p[0] + up.x * lift, p[1] + up.y * lift, p[2] + up.z * lift);
    scl.set(size, size, h);
    mat.compose(pos, q, scl);
    arr.set(mat.elements, 16 * slot.n);
    if (fade === 1) b.mat = new Float32Array(mat.elements);
    slot.info.setXYZ(slot.n, (b.lon + 180) / 360, (b.lat + 90) / 180, b.shade);
    slot.n++;
  }
}
