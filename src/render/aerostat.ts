// A floating station (sim/aerostat.ts), drawn from its figures alone: no
// station is special-cased, so another world's float (other counts, sizes,
// levels, lines) is drawn by the same code. Everything the landing code uses
// is taken from Float: the envelopes' centres and radius, the decks' heights,
// thickness and radius, the spots, the lines (vertical down the stack and the
// bridles up to the ring). The drawn shape stays inside the sim's: every
// envelope inside its sphere, every deck inside its slab (equipment stands on
// the deck's top, clear of the spots and the side approaches to them).
//
// Local axes as the bases': x east, y north, z up; the origin on the
// station's axis at its level (the envelopes' centres).
//
// What is drawn (realistic hardware, functional markings only):
// - Envelopes: natural-shape lifting-gas envelopes, a little flattened, of
//   gores bulging between meridian load tapes; a coated fabric in a pale
//   acid-proof finish (render/aerotex.ts fabricSet) with a slight clear-coat
//   sheen; an equatorial load belt tied to the frame either side; a crown
//   fitting with a valve housing and an obstruction light; a fan of catenary
//   lines from load patches low on the envelope down to a fitting on the
//   frame below. Streaks run down from the shoulders, yellowing low down, in
//   vertex colours; each envelope is turned and tinted a little differently.
// - The frame: a triangular-section ring girder under the envelopes, and a
//   triangular column up every gap between two envelopes to the node the
//   bridles hang from.
// - Lines: wire-rope bundles (four down the stack, two in each bridle) with
//   clamps at every deck; also drawn as one-pixel lines so they never vanish
//   at range.
// - Decks: a deep edge girder (open truss in front of a plated web), plated
//   underside with radial and ring girders and downlights for the deck below,
//   a non-skid planked top (aerotex.ts deckSet) with green perimeter lights,
//   a safety line, worn spot markings with soot (spotPixels), small plain
//   spot and deck numbers; near only: rails, floodlight masts at the line
//   clamps, and the deck's working gear placed from the figures clear of the
//   spots and approach lanes: a deck crane, equipment houses, a pressurised
//   module, tanks, gas bottle racks, hose reels and containers.
//
// Cheap: one merged mesh per material (structkit Kit), the envelopes one
// instanced mesh (with a coarser level beyond ENVELOPE_NEAR), the deck gear
// only within NEAR_RANGE, three small tiling textures made once and shared
// by every floating station. Vertex arrays are let go after upload
// (render/release.ts).
import * as THREE from 'three/webgpu';
import type { Float } from '../sim/aerostat';
import {
  DIGITS, Kit, blinkMat, boxG, cylG, frame, inside, lampG, lampMat, makeTexture, nearOnly, noise3, numberG, plainMat, plateMat, pnoise, polyRing, rng,
  rodG, setTextures, setWeather, sphereG, torusG, type SetTextures,
} from './structkit';
import { deckSet, fabricSet, spotPixels } from './aerotex';
import { releaseGeometryAfterUpload } from './release';

/** The deck gear (rails, masts, equipment) is drawn within this many metres of the stack's middle. */
export const NEAR_RANGE = 4500;
/** The envelopes' finer mesh within this many metres of the station's centre. */
export const ENVELOPE_NEAR = 15000;
/** A station in nodes: a node's envelopes at the fine level within this many metres of its middle. */
export const NODE_NEAR = 2500;
/** Envelopes are drawn this much flatter than round (a natural-shape envelope under load), inside the sim's sphere. */
export const ENVELOPE_FLAT = 0.94;

const TAU = Math.PI * 2;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const T = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);
const smooth = (e0: number, e1: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------- textures and materials (made once, shared)

let texBytes = 0;
/** GPU memory taken by the floating stations' own textures so far (with mipmaps), bytes. */
export const aerostatTextureBytes = () => texBytes;

const fabricTex = new Map<string, SetTextures>();
function fabric(G: number): SetTextures {
  const key = G.toFixed(3);
  let t = fabricTex.get(key);
  if (!t) {
    t = setTextures(fabricSet(G, 512), { normal: true });
    texBytes += t.bytes;
    fabricTex.set(key, t);
  }
  return t;
}
let deckTex: SetTextures | null = null;
function deckTextures(): SetTextures {
  if (!deckTex) {
    deckTex = setTextures(deckSet(1024), { normal: true });
    texBytes += deckTex.bytes;
  }
  return deckTex;
}
const spotTex = new Map<number, THREE.DataTexture>();
function spotTexture(R: number): THREE.DataTexture {
  let t = spotTex.get(R);
  if (!t) {
    const p = spotPixels(R, 1024);
    texBytes += p.data.length * (4 / 3);
    t = makeTexture(p, [1, 1], true, false);
    spotTex.set(R, t);
  }
  return t;
}

interface Mats {
  STRUCT: THREE.MeshStandardMaterial; UNDER: THREE.MeshStandardMaterial; WEB: THREE.MeshStandardMaterial; DECK: THREE.MeshStandardMaterial;
  CABLE: THREE.MeshStandardMaterial; FIT: THREE.MeshStandardMaterial; RAIL: THREE.MeshStandardMaterial; TAPE: THREE.MeshStandardMaterial;
  CRANE: THREE.MeshStandardMaterial; HOUSE: THREE.MeshStandardMaterial; TANK: THREE.MeshStandardMaterial; DARK: THREE.MeshStandardMaterial;
  GLASS: THREE.MeshStandardMaterial; WARM: THREE.MeshStandardMaterial; PAINT: THREE.MeshStandardMaterial; NUM: THREE.MeshStandardMaterial;
  WHITE: THREE.MeshStandardMaterial; GREEN: THREE.MeshStandardMaterial; AMBER: THREE.MeshStandardMaterial; RED: THREE.MeshStandardMaterial;
  LINE: THREE.LineBasicMaterial;
}
let mats: Mats | null = null;
function M(): Mats {
  if (mats) return mats;
  const d = deckTextures();
  mats = {
    // Acid-proof white paint on the steelwork: matte, well short of white.
    STRUCT: plateMat(0xd0cdc5),
    UNDER: plateMat(0xb4b1aa),
    WEB: plateMat(0x9c9993),
    DECK: setWeather(new THREE.MeshStandardMaterial({
      color: 0xffffff, map: d.map, normalMap: d.normalMap, roughnessMap: d.orm, metalnessMap: d.orm, roughness: 1, metalness: 1, vertexColors: true,
    }), { amp: 0.2, scale: 45, grime: [0.85, 0.82, 0.76] }),
    CABLE: plainMat(0x6d6b67, 0.45, 0.75),
    FIT: plainMat(0x9a9892, 0.45, 0.65),
    RAIL: plainMat(0xa9a69e, 0.55, 0.5),
    TAPE: setWeather(new THREE.MeshStandardMaterial({ color: 0xb5ae9c, roughness: 0.8, metalness: 0, vertexColors: true }), { amp: 0.12, scale: 60 }),
    CRANE: plateMat(0xa48e45),
    HOUSE: plateMat(0xd6d3cb),
    TANK: plateMat(0xdcd9d1),
    DARK: plainMat(0x3a3a3b, 0.7, 0.4),
    GLASS: new THREE.MeshStandardMaterial({ color: 0x1c2126, roughness: 0.15, metalness: 0.3 }),
    WARM: lampMat(0xffd9a0, 0.9),
    PAINT: new THREE.MeshStandardMaterial({ color: 0x8f8c85, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    NUM: new THREE.MeshStandardMaterial({
      color: 0x9b978d, map: DIGITS(), roughness: 0.85, metalness: 0, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }),
    WHITE: lampMat(0xfff1d6, 2.2),
    GREEN: lampMat(0x48ff80, 1.6),
    AMBER: lampMat(0xffb347, 1.6),
    RED: blinkMat(0xff3020, 5),
    LINE: new THREE.LineBasicMaterial({ color: 0x6a6864 }),
  };
  return mats;
}

const fabricMats = new Map<string, THREE.MeshPhysicalMaterial>();
function fabricMat(G: number): THREE.MeshPhysicalMaterial {
  const key = G.toFixed(3);
  let m = fabricMats.get(key);
  if (!m) {
    const t = fabric(G);
    // A coated fabric: matte weave under a thin clear coat that gives a soft sheen in the light.
    m = new THREE.MeshPhysicalMaterial({
      color: 0xe8e3d6, map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), roughnessMap: t.orm, roughness: 1, metalness: 0,
      clearcoat: 0.3, clearcoatRoughness: 0.35, vertexColors: true,
    });
    fabricMats.set(key, m);
  }
  return m;
}
/**
 * The night's light on the floating stations' own structure (every float
 * shares these materials): `fill` the floodlights' and windows' light thrown
 * on the frame, the envelopes' undersides and the decks (emitted, in drawn
 * units: main.ts scales it to the day's light), `flash` a lightning flash
 * below (bluish, on everything). 0, 0: by day, as built.
 */
export function setAerostatNight(fill: number, flash: number): void {
  const mt = M();
  const set = (m: THREE.MeshStandardMaterial, k: number) => {
    m.emissive.setRGB(1 * fill * k + 0.78 * flash, 0.86 * fill * k + 0.84 * flash, 0.68 * fill * k + 1 * flash, THREE.LinearSRGBColorSpace);
    m.emissiveIntensity = 1;
  };
  for (const m of [mt.STRUCT, mt.UNDER, mt.WEB, mt.HOUSE, mt.TAPE, mt.FIT, mt.RAIL]) set(m, 1);
  set(mt.DECK, 1.6); // the deck itself under its floodlights
  for (const m of fabricMats.values()) set(m, 0.6);
}

const spotMats = new Map<number, THREE.MeshStandardMaterial>();
function spotMat(R: number): THREE.MeshStandardMaterial {
  let m = spotMats.get(R);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      map: spotTexture(R), transparent: true, depthWrite: false, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    spotMats.set(R, m);
  }
  return m;
}

// ---------------------------------------------------------------- the envelope's shape

/** An envelope's drawn shape: radius R (the sim's), its gores, flattening and the dip of the fabric at each load tape. */
export interface EnvelopeShape { R: number; gores: number; flat: number; dip: number }

export function envelopeShape(R: number): EnvelopeShape {
  // Gores about 50 m wide at the equator, a multiple of four; the fabric dips between them by 0.6 % of the radius.
  const gores = Math.max(12, Math.round((TAU * R) / 50 / 4) * 4);
  return { R, gores, flat: ENVELOPE_FLAT, dip: 0.006 };
}

/** A point on the envelope's skin (envelope axes, centre at the origin), longitude lon, latitude lat (rad), `out` metres off it. */
export function envelopePoint(s: EnvelopeShape, lon: number, lat: number, out = 0): THREE.Vector3 {
  const t = (((lon / TAU) * s.gores) % 1 + 1) % 1;
  const c = Math.cos(lat);
  const r = s.R * (1 - s.dip * (1 - Math.sin(Math.PI * t)) * Math.sqrt(Math.max(0, c)));
  const p = V(r * c * Math.cos(lon), r * c * Math.sin(lon), s.flat * r * Math.sin(lat));
  if (out) p.addScaledVector(envelopeNormal(s, lon, lat), out);
  return p;
}

function envelopeNormal(s: EnvelopeShape, lon: number, lat: number): THREE.Vector3 {
  if (Math.abs(lat) > Math.PI / 2 - 1e-4) return V(0, 0, Math.sign(lat));
  const e = 1e-4;
  const du = envelopePoint(s, lon + e, lat).sub(envelopePoint(s, lon - e, lat));
  const dv = envelopePoint(s, lon, lat + e).sub(envelopePoint(s, lon, lat - e));
  return du.cross(dv).normalize();
}

/**
 * The envelope as one geometry (for an instanced mesh): `per` columns a gore,
 * `rows` from pole to pole. UVs in metres (u along the equator, v along the
 * meridian), so the fabric tile is one gore square. Vertex colours: streaks
 * running down from the shoulders, yellowing low down, the crown a little
 * cleaner.
 */
export function envelopeGeometry(s: EnvelopeShape, per: number, rows: number, seed = 7): THREE.BufferGeometry {
  const N = s.gores * per;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  // Arc length along the meridian, for v.
  const arc: number[] = [0];
  for (let j = 1; j <= rows; j++) {
    const a = envelopePoint(s, Math.PI / s.gores, -Math.PI / 2 + (Math.PI * (j - 1)) / rows), b = envelopePoint(s, Math.PI / s.gores, -Math.PI / 2 + (Math.PI * j) / rows);
    arc.push(arc[j - 1] + a.distanceTo(b));
  }
  for (let j = 0; j <= rows; j++) {
    const lat = -Math.PI / 2 + (Math.PI * j) / rows, sl = Math.sin(lat);
    for (let i = 0; i <= N; i++) {
      const lon = (TAU * i) / N;
      const p = envelopePoint(s, lon, lat), n = envelopeNormal(s, lon, lat);
      pos.push(p.x, p.y, p.z);
      nrm.push(n.x, n.y, n.z);
      uv.push(lon * s.R, arc[j]);
      // Streaks: narrow, broken, strongest below the shoulder; periodic round the envelope.
      const g = (lon / TAU) * s.gores * 3;
      const streak = pnoise(g, sl * 6, s.gores * 3, 1000, seed) * (0.6 + 0.4 * pnoise(g * 0.25, sl * 2, s.gores * 0.75 || 1, 1000, seed + 1));
      const w = smooth(0.75, -0.2, sl);
      const dirt = 0.12 * w * smooth(0.35, 0.75, streak) + 0.05 * (1 - smooth(-0.95, -0.4, sl));
      const yl = smooth(0.1, -0.9, sl), crown = smooth(0.6, 1, sl);
      const big = noise3(p.x / 120, p.y / 120, p.z / 120, seed + 2);
      const v = (1 - dirt) * (0.96 + 0.05 * big + 0.03 * crown);
      col.push(v, v * (0.99 - 0.025 * yl), v * (0.97 - 0.09 * yl));
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
      if (j > 0) idx.push(a, b, d);
      if (j < rows - 1) idx.push(a, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/** A band of the envelope's skin between two latitudes, `out` metres proud of it (the equatorial load belt). UVs in metres. */
function envelopeBand(s: EnvelopeShape, lat0: number, lat1: number, out: number, per = 2): THREE.BufferGeometry {
  const N = s.gores * per, pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  for (const lat of [lat0, lat1]) {
    for (let i = 0; i <= N; i++) {
      const lon = (TAU * i) / N, p = envelopePoint(s, lon, lat, out), n = envelopeNormal(s, lon, lat);
      pos.push(p.x, p.y, p.z);
      nrm.push(n.x, n.y, n.z);
      uv.push(lon * s.R, lat * s.R);
    }
  }
  for (let i = 0; i < N; i++) idx.push(i, i + 1, i + N + 2, i, i + N + 2, i + N + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Is a point (envelope axes) outside the envelope's drawn skin by at least `margin` metres (about)? */
function outsideEnvelope(s: EnvelopeShape, p: THREE.Vector3, margin: number): boolean {
  const a = s.R + margin, c = s.flat * s.R + margin;
  return (p.x * p.x + p.y * p.y) / (a * a) + (p.z * p.z) / (c * c) >= 1;
}

// ---------------------------------------------------------------- small geometry helpers

/** A flat disc facing +z (or -z), radius R, cut in rings for the vertex-colour wear; UVs are x and y in metres. */
export function flatDisc(R: number, sides: number, rings: number, down = false): THREE.BufferGeometry {
  const pos: number[] = [0, 0, 0], nrm: number[] = [0, 0, down ? -1 : 1], uv: number[] = [0, 0], idx: number[] = [];
  for (let j = 1; j <= rings; j++) {
    const r = (R * j) / rings;
    for (let i = 0; i < sides; i++) {
      const a = (TAU * i) / sides, x = r * Math.cos(a), y = r * Math.sin(a);
      pos.push(x, y, 0);
      nrm.push(0, 0, down ? -1 : 1);
      uv.push(x, y);
    }
  }
  const at = (j: number, i: number) => (j === 0 ? 0 : 1 + (j - 1) * sides + (i % sides));
  const tri = (a: number, b: number, c: number) => (down ? idx.push(a, c, b) : idx.push(a, b, c));
  for (let i = 0; i < sides; i++) tri(0, at(1, i), at(1, i + 1));
  for (let j = 1; j < rings; j++) {
    for (let i = 0; i < sides; i++) {
      const a = at(j, i), b = at(j, i + 1), c = at(j + 1, i), d = at(j + 1, i + 1);
      tri(a, c, d);
      tri(a, d, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** An upright open band (cylinder wall about z) at radius r from z0 to z1, facing out (or in). */
function wall(r: number, z0: number, z1: number, sides: number, inward = false): THREE.BufferGeometry {
  const g = cylG(r, r, z1 - z0, sides, true).rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2);
  return inward ? inside(g) : g;
}

const box = (k: Kit, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, tint?: number) => k.add(mat, boxG(sx, sy, sz, 20), T(x, y, z), tint);
/** Upright cylinder, base at z0. */
const vcyl = (k: Kit, mat: THREE.Material, r: number, h: number, x: number, y: number, z0: number, sides = 12, tint?: number) =>
  k.add(mat, cylG(r, r, h, sides, false, 20).rotateX(Math.PI / 2), T(x, y, z0 + h / 2), tint);
/** Lying cylinder along y, centre (x, y, z). */
const ycyl = (k: Kit, mat: THREE.Material, r: number, len: number, x: number, y: number, z: number, sides = 16, open = false) =>
  k.add(mat, cylG(r, r, len, sides, open, 20), T(x, y, z));
const rod = (k: Kit, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6) => {
  if (a.distanceToSquared(b) > 1e-6) k.add(mat, rodG(a, b, r, sides));
};

/** A triangular-section truss from a to b: chords on a triangle of circumradius c round the line, `up` gives the triangle's roll; diagonals and battens every `panel` m. */
function truss(k: Kit, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, c: number, up: THREE.Vector3, panel: number, chordR: number, laceR: number): void {
  const d = b.clone().sub(a), L = d.length();
  if (L < 1e-3) return;
  const ax = d.clone().divideScalar(L);
  const e1 = up.clone().addScaledVector(ax, -up.dot(ax)).normalize(), e2 = ax.clone().cross(e1);
  const corner = (q: number) => e1.clone().multiplyScalar(c * Math.cos((q * TAU) / 3)).addScaledVector(e2, c * Math.sin((q * TAU) / 3));
  const C = [corner(0), corner(1), corner(2)];
  for (const o of C) rod(k, mat, a.clone().add(o), b.clone().add(o), chordR, 6);
  const n = Math.max(1, Math.round(L / panel));
  for (let p = 0; p < n; p++) {
    const s0 = a.clone().addScaledVector(d, p / n), s1 = a.clone().addScaledVector(d, (p + 1) / n);
    for (let q = 0; q < 3; q++) {
      const o0 = C[q], o1 = C[(q + 1) % 3];
      // Diagonals zig-zag on each face; a batten across each face at every panel point.
      if (p % 2 === 0) rod(k, mat, s0.clone().add(o0), s1.clone().add(o1), laceR, 4);
      else rod(k, mat, s0.clone().add(o1), s1.clone().add(o0), laceR, 4);
      rod(k, mat, s1.clone().add(o0), s1.clone().add(o1), laceR, 4);
    }
  }
}

// ---------------------------------------------------------------- the model

/** Where the frame's ring girder runs (z) and the fitting each envelope's catenary lines meet (z), from the envelope's size. */
export function frameLevels(R: number): { ring: number; fitting: number; depth: number } {
  const ring = -ENVELOPE_FLAT * R - Math.max(12, 0.07 * R);
  return { ring, fitting: ring + 3, depth: Math.max(5, 0.04 * R) };
}

/** A light on the model, for a glow (render/fx.ts addGlow, from main.ts) and the night's lighting: where (local axes), colour, size (m), blinking or not. */
export interface AerostatLamp { at: THREE.Vector3; colour: number; size: number; blink: boolean; kind: 'obstruction' | 'window' | 'flood' | 'end' }
let LAMPS: AerostatLamp[] = [];
const lampAt = (at: THREE.Vector3, kind: AerostatLamp['kind']) =>
  LAMPS.push({ at: at.clone(), kind, colour: kind === 'obstruction' ? 0xff3020 : kind === 'window' ? 0xffc98a : 0xfff1d6, size: kind === 'window' ? 26 : kind === 'flood' ? 10 : 7, blink: kind === 'obstruction' });

/** The model: envelopes, frame, lines, decks; deck gear within NEAR_RANGE. Its lamps in root.userData.lamps (AerostatLamp[]). */
export function buildAerostat(f: Float): THREE.Group {
  LAMPS = [];
  const root = new THREE.Group();
  root.name = `aerostat:${f.def.id}`;
  const seed = [...f.def.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 17);
  const far = new Kit(seed), near = new Kit(seed + 1);
  const lines: number[] = [];
  const line = (a: THREE.Vector3, b: THREE.Vector3) => lines.push(a.x, a.y, a.z, b.x, b.y, b.z);
  buildCluster(f, root, far, line, seed);
  buildStackLines(f, far, line);
  buildDecks(f, root, far, near, seed);
  root.add(far.build(`aerostat-${f.def.id}`));
  const sh = f.shape, mid = (sh.decks[0] + sh.decks[sh.decks.length - 1]) / 2;
  if (!near.empty) root.add(nearOnly(near.build(`aerostat-${f.def.id}-gear`), V(0, 0, mid), NEAR_RANGE));
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  const ls = new THREE.LineSegments(lg, M().LINE);
  ls.name = 'aerostat-lines';
  root.add(ls);
  root.userData.lamps = LAMPS;
  return releaseGeometryAfterUpload(root);
}

/** The envelopes, their belts, fittings and catenary lines, and the frame under them. */
function buildCluster(f: Float, root: THREE.Group, k: Kit, line: (a: THREE.Vector3, b: THREE.Vector3) => void, seed: number): void {
  const mt = M(), sh = f.shape, n = sh.envelopes.length;
  if (!n) return;
  const s = envelopeShape(f.envelope), R = f.envelope;
  const G = (TAU * R) / s.gores;
  const rnd = rng(seed + 3);
  const fl = frameLevels(R);
  // The envelopes: one instanced mesh, finer near, each turned by whole gores and tinted a little apart.
  const mats: THREE.Matrix4[] = sh.envelopes.map((e) => T(e.x, e.y, e.z).multiply(new THREE.Matrix4().makeRotationZ((Math.floor(rnd() * s.gores) * TAU) / s.gores)));
  const tints = sh.envelopes.map(() => new THREE.Color().setRGB(0.95 + 0.05 * rnd(), 0.95 + 0.05 * rnd(), 0.93 + 0.06 * rnd()));
  const inst = (geo: THREE.BufferGeometry, name: string, which: number[] = mats.map((_, i) => i), at = V(0, 0, 0)) => {
    const m = new THREE.InstancedMesh(geo, fabricMat(G), which.length);
    m.name = name;
    which.forEach((i, j) => { m.setMatrixAt(j, mats[i].clone().premultiply(T(-at.x, -at.y, -at.z))); m.setColorAt(j, tints[i]); });
    m.computeBoundingSphere();
    m.computeBoundingBox();
    return m;
  };
  if (f.nodes) {
    // A station in nodes: one LOD per node, about its own middle (from the deck in the ring's middle every node is a
    // ring's radius off: the middle level; the fine one only near a node). The test's worst case is beside one node:
    // the levels it would not draw then are marked (userData.notWorst).
    const fine = envelopeGeometry(s, 3, 48, seed), mid = envelopeGeometry(s, 2, 30, seed), coarse = envelopeGeometry(s, 1, 20, seed);
    f.nodes.centres.forEach((c, k) => {
      const which = sh.envelopes.map((e, i) => ({ e, i })).filter(({ e }) => f.nodes!.centres.every((o) => Math.hypot(e.x - c.x, e.y - c.y) <= Math.hypot(e.x - o.x, e.y - o.y) + 1e-6)).map(({ i }) => i);
      const at = V(c.x, c.y, 0);
      const lod = new THREE.LOD();
      lod.name = `aerostat-envelopes-${k}`;
      lod.position.copy(at);
      const a = inst(fine, 'envelopes-near', which, at), b = inst(mid, 'envelopes-mid', which, at), z = inst(coarse, 'envelopes-far', which, at);
      if (k > 0) a.userData.notWorst = true;
      else b.userData.notWorst = true;
      lod.addLevel(a, 0);
      lod.addLevel(b, NODE_NEAR);
      lod.addLevel(z, ENVELOPE_NEAR);
      root.add(lod);
    });
  } else {
    const lod = new THREE.LOD();
    lod.name = 'aerostat-envelopes';
    lod.addLevel(inst(envelopeGeometry(s, 3, 48, seed), 'envelopes-near'), 0);
    lod.addLevel(inst(envelopeGeometry(s, 1, 20, seed), 'envelopes-far'), ENVELOPE_NEAR);
    root.add(lod);
  }

  // Where a catenary line may leave the skin: the highest latitude from which a straight line to the fitting below stays outside the skin.
  const fit = V(0, 0, fl.fitting + 1);
  let latC = -1.4;
  for (let lat = -0.6; lat > -1.4; lat -= 0.03) {
    const p = envelopePoint(s, 0, lat, 0.3);
    let ok = true;
    for (let q = 1; q < 20 && ok; q++) ok = outsideEnvelope(s, p.clone().lerp(fit, q / 20), 0.5);
    if (ok) { latC = lat; break; }
  }
  const belt = envelopeBand(s, -2.5 / R, 2.5 / R, 0.25);
  const ring = Math.hypot(sh.envelopes[0].x, sh.envelopes[0].y);
  const node = ring * Math.cos(Math.PI / n);
  sh.envelopes.forEach((e, i) => {
    const m = mats[i];
    const at = (p: THREE.Vector3) => p.clone().applyMatrix4(m);
    // Equatorial load belt and its ties to the frame either side.
    k.add(mt.TAPE, belt.clone(), m);
    // Crown: the fitting, a valve housing and an obstruction light; the foot fitting below.
    const top = s.flat * R;
    k.add(mt.FIT, cylG(0.02 * R, 0.024 * R, 2, 16).rotateX(Math.PI / 2), T(e.x, e.y, e.z + top + 0.5));
    box(k, mt.STRUCT, 3, 2, 1.6, e.x + 1.5, e.y, e.z + top + 2.2);
    k.add(mt.RED, lampG(0.6), T(e.x, e.y, e.z + top + 3.2));
    lampAt(V(e.x, e.y, e.z + top + 3.2), 'obstruction');
    k.add(mt.FIT, cylG(0.012 * R, 0.016 * R, 3, 12).rotateX(Math.PI / 2), T(e.x, e.y, e.z - top - 1));
    // Catenary: from load patches on every other tape, down to the fitting on the frame below.
    const F = V(e.x, e.y, fl.fitting + 1);
    for (let q = 0; q < s.gores; q += 2) {
      const lon = (q * TAU) / s.gores, p = envelopePoint(s, lon, latC, 0.3);
      const nrm = envelopeNormal(s, lon, latC), east = V(-Math.sin(lon), Math.cos(lon), 0), merid = nrm.clone().cross(east);
      k.add(mt.TAPE, boxG(2.4, 4, 0.3, 10), frame(p, east, merid, nrm).premultiply(m));
      const a = at(p);
      rod(k, mt.CABLE, a, F, 0.12, 4);
      line(a, F);
    }
    rod(k, mt.CABLE, V(e.x, e.y, e.z - top - 2.5), F, 0.3, 6);
    box(k, mt.FIT, 4, 4, 4, F.x, F.y, F.z - 2);
    // Ties to the two nodes either side, at the belt (one ring of envelopes; a station in nodes has its platforms, buildNodes).
    if (!f.nodes) for (const side of [-1, 1]) {
      const a0 = Math.atan2(e.y, e.x) + (side * Math.PI) / n;
      const N = V(node * Math.cos(a0), node * Math.sin(a0), 0);
      const dir = N.clone().sub(V(e.x, e.y, e.z)).setZ(0).normalize();
      const p = V(e.x, e.y, e.z).addScaledVector(dir, R + 0.25);
      if (p.distanceTo(V(e.x, e.y, e.z)) < N.distanceTo(V(e.x, e.y, e.z))) {
        for (const dz of [-1.5, 1.5]) rod(k, mt.CABLE, p.clone().setZ(e.z + dz), N.clone().setZ(dz), 0.15, 4);
        line(p, N);
      }
    }
  });
  if (f.nodes) return buildNodes(f, k, line);
  // The frame: a triangular ring girder under the envelopes (corners under each envelope and at each gap), and a column up each gap to its node.
  const D = fl.depth, up = V(0, 0, 1);
  const corners: THREE.Vector3[] = [];
  for (let q = 0; q < 2 * n; q++) {
    const a = Math.atan2(sh.envelopes[0].y, sh.envelopes[0].x) + (q * Math.PI) / n, r = q % 2 ? node : ring;
    corners.push(V(r * Math.cos(a), r * Math.sin(a), fl.ring - D / 2));
  }
  for (let q = 0; q < corners.length; q++) truss(k, mt.STRUCT, corners[q], corners[(q + 1) % corners.length], D / 2, up, D * 1.5, 0.035 * D, 0.018 * D);
  const halfGap = ring * Math.sin(Math.PI / n) - R;
  const col = Math.min(D / 2, 0.25 * halfGap);
  for (let q = 1; q < corners.length; q += 2) {
    const c = corners[q], top = V(c.x, c.y, 0);
    if (col >= 1) truss(k, mt.STRUCT, V(c.x, c.y, fl.ring), top, col, V(c.x, c.y, 0).normalize(), col * 3, 0.05 * col + 0.1, 0.025 * col + 0.05);
    // The node: a cast fitting the bridles and ties hang from, with an obstruction light.
    box(k, mt.FIT, 2.6 * Math.max(col, 1), 2.6 * Math.max(col, 1), 5, c.x, c.y, -0.5);
    k.add(mt.RED, lampG(0.5), T(c.x, c.y, 2.6));
    lampAt(V(c.x, c.y, 2.6), 'obstruction');
  }
}

/**
 * A station in nodes (sim/aerostat.ts Float.nodes; Jupiter's Weather Float):
 * under each node's cluster a hexagonal platform of triangular truss (a
 * corner under every outer envelope, spokes to the middle one), a column
 * down from it to the span joint; the spans, deep triangular girders from
 * node to node; and under each span a habitat street: a chain of pressure
 * hulls with lit windows down both sides, end collars, a walkway on top, hung
 * from the span by pairs of hangers. All from the figures (counts, ring,
 * drops, the street's radius); no markings beyond lights.
 */
function buildNodes(f: Float, k: Kit, line: (a: THREE.Vector3, b: THREE.Vector3) => void): void {
  const mt = M(), nd = f.nodes!, R = f.envelope, fl = frameLevels(R), D = fl.depth, up = V(0, 0, 1);
  const env = f.shape.envelopes;
  const spanZ = nd.spans.length ? nd.spans[0][0].z : fl.ring - 40;
  const platZ = fl.ring - D / 2;
  for (const c of nd.centres) {
    const C = V(c.x, c.y, platZ);
    // This node's envelopes: those nearer its centre than any other's.
    const mine = env.filter((e) => nd.centres.every((o) => Math.hypot(e.x - c.x, e.y - c.y) <= Math.hypot(e.x - o.x, e.y - o.y) + 1e-6));
    const outer = mine.filter((e) => Math.hypot(e.x - c.x, e.y - c.y) > 1).map((e) => V(e.x, e.y, platZ)).sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
    for (let q = 0; q < outer.length; q++) {
      truss(k, mt.STRUCT, outer[q], outer[(q + 1) % outer.length], D / 2, up, D * 2.5, 0.035 * D, 0.018 * D);
      truss(k, mt.STRUCT, C, outer[q], D / 2, up, D * 2.5, 0.035 * D, 0.018 * D);
    }
    // Down to the span joint: a square column, its node fitting, an obstruction light under it.
    const J = V(c.x, c.y, spanZ);
    const col = Math.max(3, 0.5 * D);
    if (platZ - D / 2 - spanZ > 2) truss(k, mt.STRUCT, V(c.x, c.y, platZ - D / 2), J, col, V(c.x, c.y, 0).normalize(), col * 3, 0.06 * col + 0.1, 0.03 * col + 0.05);
    box(k, mt.FIT, 3 * col, 3 * col, 3 * col, J.x, J.y, J.z);
    k.add(mt.RED, lampG(0.8), T(J.x, J.y, J.z - 1.5 * col - 1));
    lampAt(V(J.x, J.y, J.z - 1.5 * col - 1), 'obstruction');
  }
  // The spans: deep girders, apex up, node to node (corners of 14 m: a 4.5 km span of a few thousand tonnes in 1 g-equivalent of load).
  const S = Math.max(6, 0.035 * R);
  for (const [a, b] of nd.spans) {
    const A = V(a.x, a.y, a.z), B = V(b.x, b.y, b.z);
    truss(k, mt.STRUCT, A, B, S, up, 3 * S, 0.05 * S, 0.025 * S);
    line(A, B);
    // Obstruction lights along it.
    const L = A.distanceTo(B), n = Math.max(1, Math.round(L / 600));
    for (let q = 1; q < n; q++) {
      const P = A.clone().lerp(B, q / n).add(V(0, 0, S + 1));
      k.add(mt.RED, lampG(0.6), T(P.x, P.y, P.z));
      lampAt(P, 'obstruction');
    }
  }
  // The streets: pressure hulls along the span's line, under it.
  const r = nd.street, hullL = 5 * r, gap = 0.4 * r;
  nd.streets.forEach(([a, b], si) => {
    const A = V(a.x, a.y, a.z), B = V(b.x, b.y, b.z), L = A.distanceTo(B);
    const ax = B.clone().sub(A).normalize(), side = V(-ax.y, ax.x, 0);
    const n = Math.max(1, Math.floor((L + gap) / (hullL + gap)));
    const pitch = L / n, len = pitch - gap;
    // Its frame: y along the street, x across it, z up.
    const basis = new THREE.Matrix4().makeBasis(side, ax, up);
    const at = (u: number, x: number, z: number) => A.clone().addScaledVector(ax, u).addScaledVector(side, x).add(V(0, 0, z));
    for (let q = 0; q < n; q++) {
      const u = (q + 0.5) * pitch, Cq = at(u, 0, 0);
      const m = basis.clone().setPosition(Cq);
      k.add(mt.HOUSE, cylG(r, r, len, 32, true, 20), m);
      // End collars (the joints between hulls) and the flexible bellows over the gap.
      for (const s of [-1, 1]) k.add(mt.FIT, torusG(r + 0.3, 0.7, 6, 32).rotateX(Math.PI / 2), m.clone().multiply(T(0, (s * len) / 2, 0)));
      if (q < n - 1) k.add(mt.DARK, cylG(r * 0.8, r * 0.8, gap + 0.4, 24, true, 20), basis.clone().setPosition(at(u + pitch / 2, 0, 0)));
      // Windows: a row of tall panes down each side at deck height, lit warm from within, set a little proud of the hull.
      // (Single quads facing out, just proud of the skin: 2 triangles a pane.)
      const panes = Math.max(2, Math.floor(len / 5));
      // (One glow every other hull, sides alternating: each glow is a draw call.)
      if (q % 2 === 0) lampAt(at(u, (q % 4 === 0 ? 1 : -1) * (r + 3), 0.1 * r), 'window');
      for (const sx of [-1, 1]) {
        const pane = (w: number, h: number) => new THREE.PlaneGeometry(h, w).rotateY((sx * Math.PI) / 2);
        for (let w = 0; w < panes; w++) {
          const y = -len / 2 + (w + 0.5) * (len / panes);
          k.add(si % 2 === 0 && (q + w) % 7 === 3 ? mt.GLASS : mt.WARM, pane(2.6, 2.2), m.clone().multiply(T(sx * (r * 0.995 + 0.15), y, 0.1 * r)));
        }
        // A lower row of small ones (the deck below), on the hull where it curves in.
        for (let w = 0; w < panes; w += 2) {
          const y = -len / 2 + (w + 0.5) * (len / panes);
          k.add(mt.WARM, pane(1.2, 0.9), m.clone().multiply(T(sx * (r * Math.cos(0.58) + 0.15), y, -r * Math.sin(0.58))));
        }
      }
      // A walkway and its rails on top, and two hangers up to the span.
      k.add(mt.STRUCT, boxG(3, len, 0.4, 20), m.clone().multiply(T(0, 0, r + 0.6)));
      for (const sy of [-0.3, 0.3]) {
        const foot = at(u + sy * len, 0, r + 1), top = foot.clone().setZ(spanZ - S / 2);
        for (const sx of [-1.5, 1.5]) rod(k, mt.CABLE, foot.clone().addScaledVector(side, sx), top.clone().addScaledVector(side, sx), 0.25, 6);
        line(foot, top);
      }
    }
    // The street's ends: domed bulkheads, and a lamp at each.
    for (const [P, s] of [[A, -1], [B, 1]] as const) {
      const end = P.clone().addScaledVector(ax, (-s * gap) / 2);
      k.add(mt.HOUSE, sphereG(r, 32, 12).scale(1, 0.45, 1), basis.clone().setPosition(end));
      k.add(mt.WHITE, lampG(0.6), T(end.x, end.y, end.z + r + 2));
      lampAt(V(end.x, end.y, end.z + r + 2), 'end');
    }
  });
}

/** The lines: wire-rope bundles down the stack (four ropes) and up the bridles (two), clamped at every deck. */
function buildStackLines(f: Float, k: Kit, line: (a: THREE.Vector3, b: THREE.Vector3) => void): void {
  const mt = M(), sh = f.shape;
  const own = new Set(f.nodes ? [...f.nodes.spans, ...f.nodes.streets] : []);
  for (const tb of sh.tethers) {
    if (own.has(tb)) continue; // (a station in nodes: its spans and streets are drawn by buildNodes)
    const [a, b] = tb;
    const A = V(a.x, a.y, a.z), B = V(b.x, b.y, b.z);
    line(A, B);
    const vertical = Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
    if (vertical) {
      const ang = Math.atan2(a.y, a.x), c = Math.cos(ang), s = Math.sin(ang);
      const z0 = Math.max(a.z, b.z) + 1.5, z1 = Math.min(a.z, b.z) - 1.5;
      for (const [u, v] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) {
        const x = a.x + u * c - v * s, y = a.y + u * s + v * c;
        rod(k, mt.CABLE, V(x, y, z0), V(x, y, z1), 0.2, 6);
      }
      // Clamps at every deck the line passes, and a socket at its foot.
      for (const z of sh.decks) {
        if (z > z0 || z - sh.thick < z1) continue;
        k.add(mt.FIT, boxG(3.2, 3.2, sh.thick + 3, 10), new THREE.Matrix4().makeRotationZ(ang).setPosition(a.x, a.y, z - sh.thick / 2));
      }
      k.add(mt.FIT, cylG(1.2, 0.6, 4, 8).rotateX(Math.PI / 2), T(a.x, a.y, z1 - 1));
    } else {
      // Bridle: two ropes a little apart, a socket at each end.
      const d = B.clone().sub(A), side = V(-d.y, d.x, 0).normalize().multiplyScalar(0.7);
      for (const sg of [-1, 1]) rod(k, mt.CABLE, A.clone().addScaledVector(side, sg).setZ(A.z + 1.5), B.clone().addScaledVector(side, sg), 0.22, 6);
      const dir = d.clone().normalize();
      k.add(mt.FIT, cylG(0.9, 1.3, 3, 8), new THREE.Matrix4().compose(A.clone().addScaledVector(dir, 3.5), new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir), V(1, 1, 1)));
    }
  }
}

/** The decks: structure, top, markings and lights for every level; the gear on them near only. */
function buildDecks(f: Float, root: THREE.Group, k: Kit, nk: Kit, seed: number): void {
  const mt = M(), sh = f.shape, Rd = f.deckRadius, Th = sh.thick, pads = f.site.pads;
  const sides = Math.max(64, Math.round((TAU * Rd) / 8 / 8) * 8);
  const lineAngles = sh.tethers.filter(([a, b]) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6).map(([a]) => ({ ang: Math.atan2(a.y, a.x), r: Math.hypot(a.x, a.y) }));
  const nearLine = (a: number, within: number) => lineAngles.some((l) => Math.abs(Math.atan2(Math.sin(a - l.ang), Math.cos(a - l.ang))) * Rd < within);
  // The spot decals: one instanced mesh for every spot on every deck.
  const padR = pads.length ? pads[0].radius : 0;
  if (pads.length) {
    const decal = new THREE.InstancedMesh(new THREE.CircleGeometry(padR + 1, 64), spotMat(padR), pads.length * sh.decks.length);
    decal.name = 'aerostat-spots';
    let q = 0;
    for (const z of sh.decks) for (const p of pads) decal.setMatrixAt(q++, T(p.east, p.north, z + 0.06));
    decal.computeBoundingSphere();
    decal.computeBoundingBox();
    root.add(decal);
  }
  sh.decks.forEach((z, lv) => {
    const at = (m: THREE.Matrix4) => new THREE.Matrix4().makeTranslation(0, 0, z).multiply(m);
    // Top: planked deck plating to the rim.
    k.add(mt.DECK, flatDisc(Rd, sides, 8), T(0, 0, z));
    // Edge girder: top and bottom chords, an open truss in front of a plated web.
    k.add(mt.STRUCT, wall(Rd, -1, 0, sides), at(new THREE.Matrix4()));
    k.add(mt.STRUCT, polyRing(sides, Rd - 1.2, Rd, 0, -1), T(0, 0, z - 1));
    k.add(mt.STRUCT, wall(Rd, -Th, -Th + 1, sides), at(new THREE.Matrix4()));
    k.add(mt.STRUCT, polyRing(sides, Rd - 1.2, Rd, 0, 1), T(0, 0, z - Th + 1));
    k.add(mt.STRUCT, polyRing(sides, Rd - 1.2, Rd, 0, -1), T(0, 0, z - Th));
    k.add(mt.WEB, wall(Rd - 2.5, -Th + 1, -1, sides), at(new THREE.Matrix4()));
    const posts = sides * 2;
    for (let i = 0; i < posts; i++) {
      const a0 = (TAU * i) / posts, a1 = (TAU * (i + 1)) / posts, r = Rd - 0.5;
      const p0b = V(r * Math.cos(a0), r * Math.sin(a0), z - Th + 1), p0t = V(r * Math.cos(a0), r * Math.sin(a0), z - 1);
      const p1b = V(r * Math.cos(a1), r * Math.sin(a1), z - Th + 1), p1t = V(r * Math.cos(a1), r * Math.sin(a1), z - 1);
      rod(k, mt.STRUCT, p0b, p0t, 0.2, 4);
      rod(k, mt.STRUCT, i % 2 ? p0b : p0t, i % 2 ? p1t : p1b, 0.14, 4);
    }
    // Underside: the plate's soffit, radial and ring girders, downlights for the deck below.
    k.add(mt.UNDER, flatDisc(Rd - 1.2, sides, 6, true), T(0, 0, z - 0.4));
    const radial = Math.max(8, lineAngles.length * 2);
    for (let i = 0; i < radial; i++) {
      const a = (TAU * (i + 0.5)) / radial, L = Rd - 3;
      const m = new THREE.Matrix4().makeRotationZ(a);
      k.add(mt.UNDER, boxG(L, 0.5, Th - 1.4, 20).translate(L / 2, 0, -0.4 - (Th - 1.4) / 2), at(m));
      k.add(mt.UNDER, boxG(L, 1.0, 0.3, 20).translate(L / 2, 0, -Th + 0.15), at(m));
      // Downlights hung from the soffit between the girders.
      for (const fr of [0.3, 0.55, 0.8]) k.add(mt.WHITE, boxG(2.2, 0.7, 0.12).translate(fr * L, 0, -0.46), at(new THREE.Matrix4().makeRotationZ(a + Math.PI / radial)));
    }
    for (const fr of [0.35, 0.65]) {
      const r = fr * Rd;
      k.add(mt.UNDER, wall(r + 0.25, -Th + 0.3, -0.4, sides), at(new THREE.Matrix4()));
      k.add(mt.UNDER, wall(r - 0.25, -Th + 0.3, -0.4, sides, true), at(new THREE.Matrix4()));
      k.add(mt.UNDER, polyRing(sides, r - 0.6, r + 0.6, 0, -1), T(0, 0, z - Th + 0.3));
    }
    // Markings: a safety line inside the rim, spot numbers, the deck's number by each line clamp.
    k.add(mt.PAINT, polyRing(sides, Rd - 3.6, Rd - 3.3, 0, 1), T(0, 0, z + 0.04));
    for (const p of pads) {
      const d = Math.hypot(p.east, p.north), ux = d > 1e-6 ? p.east / d : 1, uy = d > 1e-6 ? p.north / d : 0;
      const h = Math.max(2, Math.min(4, 0.09 * p.radius));
      const m = new THREE.Matrix4().makeRotationZ(Math.atan2(-uy, -ux) - Math.PI / 2).setPosition(p.east - ux * 0.78 * p.radius, p.north - uy * 0.78 * p.radius, z + 0.08);
      k.add(mt.NUM, numberG(p.id.replace(/\D/g, '') || '0', h), m);
      const marker = new THREE.Object3D();
      marker.name = `pad-${lv + 1}-${p.id}`;
      marker.position.set(p.east, p.north, z);
      root.add(marker);
    }
    for (const l of lineAngles) {
      const r = Rd - 7, m = new THREE.Matrix4().makeRotationZ(l.ang - Math.PI / 2).setPosition(r * Math.cos(l.ang), r * Math.sin(l.ang), z + 0.08);
      k.add(mt.NUM, numberG(String(lv + 1), 2), m);
    }
    // Perimeter lights round the rim (green), skipping the line clamps.
    const nl = Math.max(16, Math.round((TAU * Rd) / 30));
    for (let i = 0; i < nl; i++) {
      const a = (TAU * (i + 0.5)) / nl;
      if (nearLine(a, 4)) continue;
      k.add(mt.GREEN, lampG(0.22), T((Rd - 0.4) * Math.cos(a), (Rd - 0.4) * Math.sin(a), z + 0.25));
    }
    buildDeckGear(f, nk, z, lv, seed + 101 * lv, lineAngles);
  });
}

// ---------------------------------------------------------------- the deck's gear

type Piece = (k: Kit, mt: Mats, rnd: () => number) => void;
interface Gear { name: string; foot: number; build: Piece; rim?: boolean }

/** The deck's working gear, each in its own axes: x out from the stack's axis, y along the rim, z up from the deck's top. */
const GEAR: Record<string, Gear> = {
  crane: {
    name: 'crane', foot: 5, rim: true,
    build: (k, mt) => {
      vcyl(k, mt.CRANE, 1.3, 5, 0, 0, 0, 16);
      box(k, mt.HOUSE, 4.6, 3.4, 3, -0.6, 0, 6.5);
      box(k, mt.GLASS, 1.4, 1.5, 1.8, 1.2, 1.9, 6.6); // cab
      box(k, mt.DARK, 0.4, 2.6, 1.2, -2.9, 0, 6.4); // louvres on the machinery house
      // Lattice boom out over the rim, 30 deg up; hoist rope and hook block.
      const p0 = V(1.5, 0, 7.5), L = 22, el = 0.5, dir = V(Math.cos(el), 0, Math.sin(el)), tip = p0.clone().addScaledVector(dir, L);
      const side = V(0, 1, 0), upn = V(-Math.sin(el), 0, Math.cos(el));
      const chord = (u: number, v: number) => [p0.clone().addScaledVector(side, u).addScaledVector(upn, v), tip.clone().addScaledVector(side, u * 0.4).addScaledVector(upn, v * 0.4)] as const;
      const C = [chord(-0.6, -0.6), chord(0.6, -0.6), chord(0.6, 0.6), chord(-0.6, 0.6)];
      for (const [a, b] of C) rod(k, mt.CRANE, a, b, 0.09, 4);
      for (let q = 0; q < 10; q++) {
        const t0 = q / 10, t1 = (q + 1) / 10;
        for (let c = 0; c < 4; c++) rod(k, mt.CRANE, C[c][0].clone().lerp(C[c][1], t0), C[(c + 1) % 4][0].clone().lerp(C[(c + 1) % 4][1], t1), 0.04, 3);
      }
      box(k, mt.FIT, 0.8, 0.8, 0.8, tip.x, tip.y, tip.z);
      rod(k, mt.CABLE, tip, V(tip.x, tip.y, 4), 0.04, 3);
      box(k, mt.CRANE, 0.8, 0.6, 1.2, tip.x, tip.y, 3.4);
      rod(k, mt.CABLE, V(-2.6, 0, 8), tip, 0.04, 3); // luffing rope over the A-frame
      rod(k, mt.STRUCT, V(-2.6, -1, 6.5), V(-2.6, 0, 9.5), 0.12, 4);
      rod(k, mt.STRUCT, V(-2.6, 1, 6.5), V(-2.6, 0, 9.5), 0.12, 4);
    },
  },
  house: {
    name: 'equipment house', foot: 5.5,
    build: (k, mt, rnd) => {
      const w = 7 + 2 * rnd(), d = 4.5 + rnd(), h = 3.2;
      box(k, mt.HOUSE, d, w, h, 0, 0, h / 2);
      box(k, mt.STRUCT, d + 0.3, w + 0.3, 0.25, 0, 0, h + 0.12);
      box(k, mt.DARK, 0.1, 1.1, 2.1, -d / 2 - 0.05, -w / 4, 1.05); // door
      k.add(mt.AMBER, lampG(0.15), T(-d / 2 - 0.2, -w / 4, 2.4));
      box(k, mt.DARK, 0.1, 2.4, 1, -d / 2 - 0.05, w / 5, 1.8); // louvred vent
      for (let q = 0; q < 2; q++) box(k, mt.FIT, 1.4, 1.4, 0.9, (q - 0.5) * 1.8, w / 4, h + 0.7); // roof units
      vcyl(k, mt.FIT, 0.08, 2.5, d / 4, -w / 3, h, 6);
    },
  },
  module: {
    name: 'pressurised module', foot: 9.5,
    build: (k, mt) => {
      const r = 3, L = 15, zc = r + 0.8;
      ycyl(k, mt.TANK, r, L, 0, 0, zc, 24);
      // A row of small windows down each side, lit from within.
      for (const sx of [-1, 1]) for (let q = -3; q <= 3; q++) {
        box(k, mt.WARM, 0.1, 0.7, 0.5, sx * r, q * 1.8, zc + 0.6);
      }
      for (const s of [-1, 1]) {
        k.add(mt.TANK, sphereG(r, 24, 12).scale(1, 0.35, 1), T(0, s * L / 2, zc));
        box(k, mt.STRUCT, 2 * r + 0.6, 0.8, 1, 0, s * (L / 2 - 2), 0.5); // saddles
      }
      for (let q = -2; q <= 2; q++) k.add(mt.FIT, torusG(r + 0.05, 0.08, 4, 24).rotateX(Math.PI / 2), T(0, q * 3, zc));
      box(k, mt.HOUSE, 3, 3, 3, -r - 1.4, -L / 2 + 2, 1.5); // airlock
      box(k, mt.DARK, 0.1, 1, 2, -r - 2.95, -L / 2 + 2, 1);
      k.add(mt.WHITE, lampG(0.15), T(-r - 3.1, -L / 2 + 2, 2.4));
    },
  },
  tanks: {
    name: 'tanks', foot: 8,
    build: (k, mt) => {
      const r = 2, L = 11;
      for (const x of [-2.6, 2.6]) {
        ycyl(k, mt.TANK, r, L, x, 0, r + 0.6, 20);
        for (const s of [-1, 1]) {
          k.add(mt.TANK, sphereG(r, 20, 10).scale(1, 0.4, 1), T(x, s * L / 2, r + 0.6));
          box(k, mt.STRUCT, 2 * r + 0.2, 0.6, 0.8, x, s * (L / 2 - 1.5), 0.4);
        }
        rod(k, mt.FIT, V(x, L / 2 + 0.6, r + 0.6), V(x, L / 2 + 2, 0.6), 0.12, 6);
      }
      rod(k, mt.FIT, V(-2.6, L / 2 + 2, 0.6), V(2.6, L / 2 + 2, 0.6), 0.15, 6);
      box(k, mt.FIT, 1, 0.8, 1, 0, L / 2 + 2, 0.5); // manifold
    },
  },
  bottles: {
    name: 'gas bottles', foot: 2.6,
    build: (k, mt, rnd) => {
      box(k, mt.STRUCT, 3.2, 1.4, 0.15, 0, 0, 0.08);
      for (const y of [-0.7, 0.7]) rod(k, mt.RAIL, V(-1.6, y, 1.3), V(1.6, y, 1.3), 0.03, 4);
      for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) vcyl(k, mt.TANK, 0.22, 1.7, -1.3 + i * 0.52, -0.3 + j * 0.6, 0.15, 8, rnd() < 0.3 ? 0x8a9a88 : 0xffffff);
    },
  },
  reels: {
    name: 'hose reels', foot: 3,
    build: (k, mt, rnd) => {
      box(k, mt.STRUCT, 2.2, 4, 0.2, 0, 0, 0.1);
      for (const y of [-1, 1]) {
        const zc = 1.2;
        k.add(mt.FIT, cylG(0.5, 0.5, 1.3, 12), T(0, y, zc).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2)));
        for (const s of [-0.7, 0.7]) k.add(mt.STRUCT, cylG(1.1, 1.1, 0.08, 16), T(s, y, zc).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2)));
        k.add(mt.DARK, torusG(0.75, 0.25, 6, 16).rotateY(Math.PI / 2), T(0, y, zc), rnd() < 0.5 ? 0xffffff : 0x9a8a50);
      }
    },
  },
  containers: {
    name: 'containers', foot: 4.5,
    build: (k, mt, rnd) => {
      const tints = [0x8a8f94, 0x9a8c74, 0x7d8a7f, 0xa39a8c, 0xc8c4bc];
      const n = 2 + Math.floor(rnd() * 3);
      for (let q = 0; q < n; q++) {
        const x = q % 2 ? 1.3 : -1.3, z = q >= 2 ? 3.9 : 1.3;
        box(k, mt.HOUSE, 2.44, 6.06, 2.59, x, 0, z, tints[Math.floor(rnd() * tints.length)]);
      }
    },
  },
};

/** Place the deck's gear: generic, from the figures. Every piece clear of the spots, of the lanes in to them from the rim, of the lines and of each other. */
export function gearPlaces(f: Float, seed: number): { gear: string; x: number; y: number; ang: number; foot: number }[] {
  const Rd = f.deckRadius, pads = f.site.pads, rnd = rng(seed);
  const lines = f.shape.tethers.filter(([a, b]) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6).map(([a]) => a);
  const out: { gear: string; x: number; y: number; ang: number; foot: number }[] = [];
  const free = (x: number, y: number, foot: number): boolean => {
    const r = Math.hypot(x, y);
    if (r > Rd - foot - 4) return false;
    for (const p of pads) {
      if (Math.hypot(x - p.east, y - p.north) < p.radius + foot + 4) return false;
      // The lane in from the rim: she slides in along the spot's direction from the stack's axis.
      const d = Math.hypot(p.east, p.north), ux = d > 1e-6 ? p.east / d : 1, uy = d > 1e-6 ? p.north / d : 0;
      const along = (x - p.east) * ux + (y - p.north) * uy, across = Math.abs(-(x - p.east) * uy + (y - p.north) * ux);
      if (along > 0 && across < p.radius + foot + 2) return false;
    }
    for (const l of lines) if (Math.hypot(x - l.x, y - l.y) < foot + 8) return false;
    for (const o of out) if (Math.hypot(x - o.x, y - o.y) < foot + o.foot + 3) return false;
    return true;
  };
  const want: string[] = ['crane', 'module', 'house', 'tanks', 'house', 'containers', 'containers', 'reels', 'reels', 'bottles', 'bottles'];
  for (const name of want) {
    const g = GEAR[name];
    const cands: { x: number; y: number; ang: number }[] = [];
    for (let r = g.rim ? Rd - g.foot - 4 : 20; r <= Rd - g.foot - 4; r += 3) {
      const na = Math.max(8, Math.round((TAU * r) / 6));
      for (let i = 0; i < na; i++) {
        const a = (TAU * i) / na, x = r * Math.cos(a), y = r * Math.sin(a);
        if (free(x, y, g.foot)) cands.push({ x, y, ang: a });
      }
    }
    if (!cands.length) continue;
    const c = cands[Math.floor(rnd() * cands.length)];
    out.push({ gear: name, x: c.x, y: c.y, ang: c.ang, foot: g.foot });
  }
  return out;
}

function buildDeckGear(f: Float, k: Kit, z: number, lv: number, seed: number, lineAngles: { ang: number; r: number }[]): void {
  const mt = M(), Rd = f.deckRadius, rnd = rng(seed + 7);
  // Rails round the rim (stanchions every 2.5 m, top and middle rails, a toe board), open at the line clamps.
  const rr = Rd - 0.7, np = Math.round((TAU * rr) / 2.5);
  for (let i = 0; i < np; i++) {
    const a = (TAU * i) / np;
    if (lineAngles.some((l) => Math.abs(Math.atan2(Math.sin(a - l.ang), Math.cos(a - l.ang))) * Rd < 3)) continue;
    box(k, mt.RAIL, 0.07, 0.07, 1.1, rr * Math.cos(a), rr * Math.sin(a), z + 0.55);
  }
  const railSides = Math.max(96, Math.round((TAU * rr) / 4));
  k.add(mt.RAIL, torusG(rr, 0.035, 4, railSides), T(0, 0, z + 1.1));
  k.add(mt.RAIL, torusG(rr, 0.025, 4, railSides), T(0, 0, z + 0.55));
  k.add(mt.RAIL, wall(rr, 0, 0.15, railSides), T(0, 0, z));
  // Floodlight masts by each line clamp, their lamps turned in over the deck.
  for (const l of lineAngles) {
    for (const s of [-1, 1]) {
      const a = l.ang + (s * 5) / Rd, r = Rd - 2.5, x = r * Math.cos(a), y = r * Math.sin(a);
      vcyl(k, mt.FIT, 0.16, 10, x, y, z, 8);
      const m = new THREE.Matrix4().makeRotationZ(l.ang).setPosition(x, y, z + 10);
      lampAt(V(x, y, z + 10), 'flood');
      k.add(mt.DARK, boxG(0.5, 1.6, 0.8), m);
      k.add(mt.WHITE, boxG(0.08, 1.4, 0.6).translate(-0.3, 0, 0), m.clone());
    }
  }
  // The gear.
  for (const p of gearPlaces(f, seed)) {
    const m = new THREE.Matrix4().makeRotationZ(p.ang).setPosition(p.x, p.y, z);
    k.within(m, () => GEAR[p.gear].build(k, mt, rnd));
  }
  void lv;
}
