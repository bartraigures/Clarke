// Any heritage site drawn (sim/heritage: the data and the maths):
//
//  * The hardware: every object's model (modelBuilders(), by kind) set on the
//    measured ground (seat), its cables, all merged per material into two
//    groups, the large pieces and the small ones (drawn only from near by).
//    Built a piece at a time (siteHardwareJob) the first time the camera comes
//    near that site; a site far away costs nothing.
//
//  * The ground: each of the site's discs drawn at 1 m from the physics' own
//    ground (siteGroundJob), in the terrain patch's own material, with the
//    blast zone's, the trodden ground's and the trails' albedo, and the boot
//    prints inside it. Only the disc nearest the camera is shown (the patch
//    has one hole: GroundMaterial.hole), so the shader is the same whatever
//    the number of sites.
//
// Tranquility Base's own pieces are in render/apollo11.ts (with its old entry
// points, which call these); the other models in render/heritagemodels.ts.
import * as THREE from 'three/webgpu';
import type { Ground } from '../sim/surface';
import type { PatchShape } from '../sim/worldground';
import { HeritageSite, blast, localIn, seat, trodden, type LocalFrame, type Pose, type Print } from '../sim/heritage/site';
import type { SiteObjectData } from '../sim/heritage/types';
import { bake } from './hullkit';
import { PRINT_TEX } from './grounddetail';
import {
  buildALSCC, buildArmrest, buildBag, buildCable, buildDescentStage, buildFlag, buildLRRR, buildOvershoe, buildPLSS, buildPSEP, buildPacket, buildSWCStaff,
  buildScrap, buildTV, groundOwnOf, pose,
} from './apollo11';
import {
  buildAlsepCentral, buildCCIG, buildCPLEE, buildGeophoneFlag, buildGolfBall, buildLSM, buildMET, buildMortar, buildPSE, buildPlaceholder, buildRTG, buildSIDE,
  buildSWS, buildSband, buildStandingFlag, buildSubpallet, buildSurveyor,
} from './heritagemodels';
import {
  buildBattery, buildFigurine, buildGeophoneModule, buildHFE, buildHFEProbe, buildLACE, buildLEAM, buildLRRR300, buildLSG, buildSEPReel, buildSEPTransmitter,
  buildTGE, buildTool, buildUVC,
} from './alsepmodels';
import { buildLRV } from './lrv';

const D = Math.PI / 180;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Builds an object's model in its own frame; `groundOwn(x, y)` the ground's height in that frame (for parts laid along it). */
export type ModelBuilder = (obj: SiteObjectData, groundOwn: (x: number, y: number) => number) => THREE.Group;

let builders: Map<string, ModelBuilder> | null = null;
/** The model builders by kind (made on first use; registerModel adds more). */
export function modelBuilders(): Map<string, ModelBuilder> {
  if (builders) return builders;
  const b = new Map<string, ModelBuilder>([
    ['descent-stage', (_o, g) => buildDescentStage(g)],
    ['flag', (_o, g) => buildFlag(g)],
    ['psep', () => buildPSEP()],
    ['lrrr', () => buildLRRR()],
    ['tv', () => buildTV()],
    ['plss', () => buildPLSS()],
    ['overshoe', () => buildOvershoe()],
    ['bag', () => buildBag()],
    ['armrest', () => buildArmrest()],
    ['packet', () => buildPacket()],
    ['alscc', () => buildALSCC()],
    ['swc-staff', (o) => {
      const m = buildSWCStaff();
      // Lying (a thrown javelin): along its own x, on the ground.
      if (o.lying) { m.rotation.y = Math.PI / 2; m.position.set(0.12, 0, 0.012); return new THREE.Group().add(m); }
      return m;
    }],
    ['scrap', (o) => buildScrap(o.x * 7 + o.y)],
    ['surveyor', () => buildSurveyor()],
    ['alsep-central', () => buildAlsepCentral()],
    ['rtg', () => buildRTG()],
    ['pse', () => buildPSE()],
    ['lsm', () => buildLSM()],
    ['sws', () => buildSWS()],
    ['side', () => buildSIDE()],
    ['ccig', () => buildCCIG()],
    ['cplee', () => buildCPLEE()],
    ['mortar', () => buildMortar()],
    ['subpallet', () => buildSubpallet()],
    ['geophone-flag', () => buildGeophoneFlag()],
    ['met', () => buildMET()],
    ['sband', () => buildSband()],
    ['flag-standing', () => buildStandingFlag()],
    ['golf-ball', () => buildGolfBall()],
    // Apollo 15-17 (render/lrv.ts, render/alsepmodels.ts).
    ['lrv', () => buildLRV({ hgaElevation: 60 })],
    ['hfe', () => buildHFE()],
    ['hfe-probe', () => buildHFEProbe()],
    ['uvc', () => buildUVC()],
    ['battery', () => buildBattery()],
    ['lsg', () => buildLSG()],
    ['leam', () => buildLEAM()],
    ['lace', () => buildLACE()],
    ['sep-transmitter', () => buildSEPTransmitter()],
    ['sep-reel', () => buildSEPReel()],
    ['geophone-module', () => buildGeophoneModule()],
    ['lrrr-300', () => buildLRRR300()],
    ['tool', () => buildTool()],
    ['figurine', () => buildFigurine()],
    ['tge', () => buildTGE()],
  ]);
  return (builders = b);
}

/** Add (or replace) the model for a kind of object (for new sites' hardware: a rover, a laser reflector of another design, ...). */
export function registerModel(kind: string, build: ModelBuilder): void {
  modelBuilders().set(kind, build);
}

/** The model for an object of a site, in its own frame (a grey block for a kind not yet modelled). */
export function buildSiteObject(obj: SiteObjectData, groundOwn: (x: number, y: number) => number = () => 0): THREE.Group {
  const b = modelBuilders().get(obj.kind);
  return b ? b(obj, groundOwn) : buildPlaceholder(obj.contacts);
}

export interface SiteHardware {
  /** The large pieces (hardware frame), merged per material. */
  large: THREE.Group;
  /** The small pieces, merged per material: drawn only from near by. */
  small: THREE.Group;
  /** Each object's pose, by id. */
  poses: Map<string, Pose>;
}

/** A site's hardware as a generator, a piece at a time: spread it over frames. `groundZ`: HeritageSite.frameOn's. */
export function* siteHardwareJob(site: HeritageSite, groundZ: (x: number, y: number) => number): Generator<void, SiteHardware, void> {
  const large = new THREE.Group(), small = new THREE.Group();
  large.name = `heritage-${site.id}`;
  small.name = `heritage-${site.id}-small`;
  const poses = new Map<string, Pose>();
  for (const obj of site.objects) {
    const p = seat(obj, groundZ, obj.sink ?? 0);
    poses.set(obj.id, p);
    const m = buildSiteObject(obj, groundOwnOf(p, groundZ));
    pose(m, p);
    (obj.small ? small : large).add(m);
    yield;
  }
  // The cables: from a point of one object (its own frame) to another's plug.
  for (const c of site.data.cables ?? []) {
    const fp = poses.get(c.from.object), to = site.objectById(c.to.object);
    if (!fp || !to) continue;
    const holder = new THREE.Object3D();
    pose(holder, fp);
    holder.updateMatrixWorld();
    const from = V(...c.from.own).applyMatrix4(holder.matrixWorld);
    const back = c.to.back ?? 0;
    large.add(buildCable(groundZ, from, { x: to.x - back * Math.sin(to.heading * D), y: to.y - back * Math.cos(to.heading * D) }, c.meander, c.loop));
  }
  yield;
  bake(large, 1);
  yield;
  bake(small, 1);
  return { large, small, poses };
}

/** siteHardwareJob all at once. */
export function buildSiteHardware(site: HeritageSite, groundZ: (x: number, y: number) => number): SiteHardware {
  const job = siteHardwareJob(site, groundZ);
  let s = job.next();
  while (!s.done) s = job.next();
  return s.value;
}

// =====================================================================
// The ground discs and the boot prints
// =====================================================================

export interface SiteGround {
  /** The ground disc (its own frame at the disc's centre), drawn with the terrain patch's material; the prints are its child. */
  mesh: THREE.Mesh;
  prints: THREE.Mesh;
  /** Its frame. */
  frame: LocalFrame;
  /** The disc's radius, m (the patch's hole). */
  radius: number;
  /** Fit to a patch: its rim to the patch's drawn ground, its detail coordinates to the patch's detail frame. */
  fit(shape: PatchShape, detail: { lat: number; lon: number; period: number }, R: number): void;
}

/** How far inside a disc's edge its rim begins to ease into the drawn patch, m. */
export const RIM_BAND = 12;
/** Ground spacing of a disc, m. */
export const DISC_STEP = 1;

/**
 * A site's ground disc (index into its discs) and its prints, as a generator
 * (the ground function is asked for some 35,000 points for a 100 m disc: a
 * few rows a frame). `ground` is the physics' ground (with the craters).
 */
export function* siteGroundJob(site: HeritageSite, disc: number, ground: Ground, material: THREE.Material, rowsPerYield = 3): Generator<void, SiteGround, void> {
  const dd = site.discs[disc];
  const DISC = dd.radius, CX = dd.x, CY = dd.y, EASE = DISC - RIM_BAND;
  const c = site.latLon(CX, CY);
  const frame: LocalFrame = { lat: c.lat, lon: c.lon, r: ground(c.lat, c.lon) };
  const n = Math.ceil((DISC + 1.5) / DISC_STEP), W = 2 * n + 1;
  const index = new Int32Array(W * W).fill(-1);
  const lat: number[] = [], lon: number[] = [], gr: number[] = [], rr: number[] = [], sx: number[] = [], sy: number[] = [];
  const pos: number[] = [];
  for (let j = 0; j < W; j++) {
    for (let i = 0; i < W; i++) {
      const x = (i - n) * DISC_STEP, y = (j - n) * DISC_STEP;
      const r = Math.hypot(x, y);
      if (r > DISC + 1.5) continue;
      const s = { x: CX + x, y: CY + y };
      const ll = site.latLon(s.x, s.y);
      const g = ground(ll.lat, ll.lon);
      index[j * W + i] = lat.length;
      lat.push(ll.lat); lon.push(ll.lon); gr.push(g); rr.push(r); sx.push(s.x); sy.push(s.y);
      pos.push(...localIn(frame, ll.lat, ll.lon, g));
    }
    if (j % rowsPerYield === rowsPerYield - 1) yield;
  }
  const count = lat.length;
  yield;
  const idx: number[] = [];
  for (let j = 0; j + 1 < W; j++) for (let i = 0; i + 1 < W; i++) {
    const a = index[j * W + i], b = index[j * W + i + 1], cc = index[(j + 1) * W + i], d = index[(j + 1) * W + i + 1];
    if (a < 0 || b < 0 || cc < 0 || d < 0) continue;
    idx.push(a, b, cc, d, cc, b);
  }
  // The ground's look: the blast zone's albedo and smoothing, the trodden ground darker, the trails.
  const prints = site.bootPrints().filter((p) => Math.hypot(p.x - CX, p.y - CY) < DISC);
  const grid = new Map<number, Print[]>();
  const key = (x: number, y: number) => (Math.floor(x) + 4096) * 8192 + Math.floor(y) + 4096;
  for (const p of prints) {
    const kk = key(p.x, p.y);
    let l = grid.get(kk);
    if (!l) grid.set(kk, (l = []));
    l.push(p);
  }
  const trails = !!site.data.trails?.length;
  const gnd = new Float32Array(count * 4);
  for (let v = 0; v < count; v++) {
    const near: Print[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const l = grid.get(key(sx[v] + dx, sy[v] + dy));
      if (l) near.push(...l);
    }
    const trod = near.length ? trodden(sx[v], sy[v], near) : 0;
    const b = blast(sx[v], sy[v]);
    const albedo = trails ? b.albedo * site.trailAlbedo(sx[v], sy[v]) : b.albedo;
    gnd[4 * v] = albedo * (1 - 0.1 * Math.min(1, trod / 2));
    gnd[4 * v + 1] = 0;
    gnd[4 * v + 2] = b.smooth;
    gnd[4 * v + 3] = 2;
    if (v % 1500 === 1499) yield;
  }
  const uvs = new Float32Array(count * 2);
  for (let v = 0; v < count; v++) {
    uvs[2 * v] = (lon[v] + 180) / 360;
    uvs[2 * v + 1] = (lat[v] + 90) / 180;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('ground', new THREE.BufferAttribute(gnd, 4));
  geo.setAttribute('detail', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  yield;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `heritage-${site.id}-ground-${disc}`;
  mesh.frustumCulled = false;
  yield;

  // The prints: a quad each, 1.2 cm over the ground (a little more for each later one, so overlapping prints never fight).
  const pp: number[] = [], pn: number[] = [], pu: number[] = [], pg: number[] = [], pll: number[] = [], pidx: number[] = [];
  const L = PRINT_TEX.length, Wd = PRINT_TEX.width;
  for (let i = 0; i < prints.length; i++) {
    if (i % 100 === 99) yield;
    const p = prints[i];
    const h = p.heading * D, ax = Math.sin(h), ay = Math.cos(h), lx = -Math.cos(h), ly = Math.sin(h);
    const lift = 0.012 + 0.0007 * (i % 12);
    const base = pp.length / 3;
    const head = ((((p.heading % 360) + 360) % 360) / 360) * 0.999;
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const ex = p.x + ax * (a - 0.5) * L + lx * (b - 0.5) * Wd, ey = p.y + ay * (a - 0.5) * L + ly * (b - 0.5) * Wd;
      const ll = site.latLon(ex, ey), g = ground(ll.lat, ll.lon);
      const q = localIn(frame, ll.lat, ll.lon, g + lift);
      pp.push(...q);
      pll.push(ll.lat, ll.lon);
      pu.push((ll.lon + 180) / 360, (ll.lat + 90) / 180);
      pg.push(a, b, 0.6, 3 + head);
    }
    // The ground's normal under it, from its corners' heights.
    const P = (k: number) => V(pp[3 * (base + k)], pp[3 * (base + k) + 1], pp[3 * (base + k) + 2]);
    const nrm = P(1).sub(P(0)).cross(P(3).sub(P(0))).normalize();
    if (nrm.z < 0) nrm.negate();
    for (let k = 0; k < 4; k++) pn.push(nrm.x, nrm.y, nrm.z);
    // Wound counter-clockwise from above: (0,0) (1,0) (1,1) (0,1) run along then to the left.
    pidx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const pgeo = new THREE.BufferGeometry();
  pgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pp), 3));
  pgeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pn), 3));
  pgeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pu), 2));
  pgeo.setAttribute('ground', new THREE.BufferAttribute(new Float32Array(pg), 4));
  pgeo.setAttribute('detail', new THREE.BufferAttribute(new Float32Array((pp.length / 3) * 2), 2));
  pgeo.setIndex(new THREE.BufferAttribute(new Uint32Array(pidx), 1));
  pgeo.computeBoundingSphere();
  const printMesh = new THREE.Mesh(pgeo, material);
  printMesh.name = `heritage-${site.id}-prints-${disc}`;
  printMesh.frustumCulled = false;
  mesh.add(printMesh);
  yield;

  const latA = Float64Array.from(lat), lonA = Float64Array.from(lon), grA = Float64Array.from(gr), rA = Float64Array.from(rr);
  const pLL = Float64Array.from(pll);
  return {
    mesh, prints: printMesh, frame, radius: DISC,
    fit(shape, df, R) {
      // The rim eases from the physics' ground into the patch as drawn (any level of it).
      const P = geo.getAttribute('position') as THREE.BufferAttribute;
      const arr = P.array as Float32Array;
      for (let v = 0; v < count; v++) {
        if (rA[v] <= EASE) continue;
        const drawn = shape.radiusAt(latA[v], lonA[v]);
        const t = Math.min(1, (rA[v] - EASE) / (DISC - EASE));
        const k = t * t * (3 - 2 * t);
        const g = Number.isFinite(drawn) ? grA[v] + (drawn - grA[v]) * k : grA[v];
        const q = localIn(frame, latA[v], lonA[v], g);
        arr[3 * v] = q[0]; arr[3 * v + 1] = q[1]; arr[3 * v + 2] = q[2];
      }
      P.needsUpdate = true;
      geo.computeVertexNormals();
      // Detail coordinates as the patch makes them (worldground.ts latticePatchJob): metres in the detail frame, less whole periods.
      const la = df.lat * D, lo = df.lon * D;
      const Ea = [-Math.sin(lo), Math.cos(lo), 0], Na = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
      const A = [Math.cos(la) * Math.cos(lo) * R, Math.cos(la) * Math.sin(lo) * R, Math.sin(la) * R];
      const cl0 = Math.cos(shape.lat * D);
      const C = [cl0 * Math.cos(shape.lon * D) * R - A[0], cl0 * Math.sin(shape.lon * D) * R - A[1], Math.sin(shape.lat * D) * R - A[2]];
      const off = [
        Math.round((C[0] * Ea[0] + C[1] * Ea[1] + C[2] * Ea[2]) / df.period) * df.period,
        Math.round((C[0] * Na[0] + C[1] * Na[1] + C[2] * Na[2]) / df.period) * df.period,
      ];
      const det = (la2: number, lo2: number, out: Float32Array, o: number) => {
        const c2 = Math.cos(la2 * D);
        const bx = c2 * Math.cos(lo2 * D) * R - A[0], by = c2 * Math.sin(lo2 * D) * R - A[1], bz = Math.sin(la2 * D) * R - A[2];
        out[o] = bx * Ea[0] + by * Ea[1] + bz * Ea[2] - off[0];
        out[o + 1] = bx * Na[0] + by * Na[1] + bz * Na[2] - off[1];
      };
      const dA = geo.getAttribute('detail') as THREE.BufferAttribute, dArr = dA.array as Float32Array;
      for (let v = 0; v < count; v++) det(latA[v], lonA[v], dArr, 2 * v);
      dA.needsUpdate = true;
      const pA = pgeo.getAttribute('detail') as THREE.BufferAttribute, pArr = pA.array as Float32Array;
      for (let v = 0; v < pLL.length / 2; v++) det(pLL[2 * v], pLL[2 * v + 1], pArr, 2 * v);
      pA.needsUpdate = true;
      // The globe uv, unwrapped about the patch's centre as the patch's are.
      const uc = (shape.lon + 180) / 360;
      const uA = geo.getAttribute('uv') as THREE.BufferAttribute, uArr = uA.array as Float32Array;
      for (let v = 0; v < count; v++) { const u = (lonA[v] + 180) / 360; uArr[2 * v] = u - Math.round(u - uc); }
      uA.needsUpdate = true;
    },
  };
}
