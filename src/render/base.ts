// A permanent base on an airless surface, built in code at true scale for
// 112 m ships (src/sim/surface.ts SurfaceSite). Plain working engineering:
// graded and sintered regolith, ringed landing pads behind blast berms,
// habitat modules buried under regolith mounds and joined by tunnels,
// radiators, solar arrays on masts, a tank farm (the base makes propellant
// from ice) with its pipe rack, a gantry crane over a cargo rail and a short
// mass driver, dishes pointed at the Earth overhead, rover tracks, floodlights
// and beacons that read through the fortnight-long night. Dusty greys with a
// little safety yellow and amber; pad numbers are the only lettering.
// Informed by art/concepts/moonbase-a.png and moonbase-b.png.
//
// Generated bases (sim/worldground.ts) build less by kind and size
// (sim/baseworks.ts worksFor: an outpost is a hut and a few masts; a mine
// has its rail and mass driver; an ice works its tanks and ice hall), and
// stand on graded ground of their own world's colour (groundColour), not the
// Moon's grey, worn by their kind (render/basetex.ts apronPixels). The
// footprint of every part is sim/baseworks.ts BASE_WORKS, which the pad
// layouts keep clear of (checked in render/structures.test.ts).
//
// LOCAL SITE AXES: x = east, y = north, z = up, metres, origin on the site's
// level ground at its centre (sim/surface.ts siteFrame: place the group at
// siteFrame(...).origin and turn it by siteFrame(...).q). Pad tops are at
// z = 0, which is exactly the physics' ground (the apron plane). A marker
// object "pad-<id>" sits at each pad's centre.
//
// Materials and merging as for the stations (render/structkit.ts): PBR with
// procedural maps in metre UVs, one mesh per material. Lamps are per base
// (setBaseNight dims them).
import * as THREE from 'three/webgpu';
import type { SurfaceSite } from '../sim/surface';
import { worksFor, type BaseKind } from '../sim/baseworks';
import { buildLander, LANDER } from './ships/lander';
import {
  Kit, REGOLITH, boxG, cylG, digitsMat, lampG, makeTexture, numberG, plainMat, plateMat, radiatorMat, rodG, setWeather, solarMat,
  sphereG, torusG, windowMat,
} from './structkit';
import { apronPixels, padPixels } from './basetex';

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// ---------- materials ----------
/** The lunar grey Midbay is graded from. */
export const LUNAR_GROUND = 0x77746e;

const lazy = <T>(make: () => T) => {
  let v: T | undefined;
  return () => (v ??= make());
};

/** Regolith-textured material in a colour (the detail picture is mid grey, so the colour is scaled up to come out as given). */
function soilMat(color: THREE.Color, flat = false): THREE.MeshStandardMaterial {
  const t = REGOLITH();
  return setWeather(new THREE.MeshStandardMaterial({
    color: color.clone().multiplyScalar(1 / 0.3), map: t.map, normalMap: t.normalMap, roughness: 1, metalness: 0, flatShading: flat, vertexColors: true,
  }), { amp: 0.25, scale: 30, grime: [0.85, 0.85, 0.85] });
}

/** Ground-coloured materials: graded regolith, mounds and berms (a shade darker), sintered block (darker still). */
interface Soil { REGOLITH: THREE.MeshStandardMaterial; MOUND: THREE.MeshStandardMaterial; BERM: THREE.MeshStandardMaterial; SINTER: THREE.MeshStandardMaterial }
const soils = new Map<number, Soil>();
function soilOf(hex: number): Soil {
  let s = soils.get(hex);
  if (s) return s;
  const c = new THREE.Color(hex);
  const lunar = hex === LUNAR_GROUND; // Midbay's own shades
  const mound = lunar ? new THREE.Color(0x6f6c66) : c.clone().multiplyScalar(0.86);
  const sinter = lunar ? new THREE.Color(0x5c5b58) : c.clone().multiplyScalar(0.62);
  s = { REGOLITH: soilMat(c), MOUND: soilMat(mound, true), BERM: soilMat(mound, true), SINTER: soilMat(sinter) };
  soils.set(hex, s);
  return s;
}

/**
 * The colour a base's graded ground takes on a world painted as `type`
 * (worldground.ts GroundType), drawn a third of the way to the body's own
 * colour so each world's bases look like its ground.
 */
export function groundColour(type: string | null, bodyColour: number): number {
  const tone: Record<string, number> = { airless: 0x77746e, desert: 0x8a6a50, ice: 0xb4bec6, lava: 0x45403c, generic: 0x7a756e };
  const a = new THREE.Color(tone[type ?? ''] ?? 0x77746e), b = new THREE.Color(bodyColour);
  return a.lerp(b, 0.33).getHex();
}

const MAT = lazy(() => ({
  CONCRETE: plateMat(0x8f8c85),
  HULL: plateMat(0xc4c2bb),
  STEEL: plainMat(0x8c8f94, 0.5, 0.7),
  DARK: plainMat(0x2c2d30, 0.75, 0.4),
  YELLOW: plateMat(0x9c7f22),
  RADIATOR: radiatorMat(0x2a2c2f, 0.25, 0x6a1806),
  SOLAR: solarMat(),
  DISH: plateMat(0xcfcdc7, { side: THREE.DoubleSide }),
  TANK: plateMat(0xcfcdc6),
  CARGO: plainMat(0xffffff, 0.75, 0.2),
  WIN: windowMat(0xb8b5ad, 1.8),
  DIGITS: digitsMat(0.35),
}));

const CARGO = [0x7a3b2e, 0x2f4a5e, 0x8a8d90, 0xb8b2a2, 0x5a6b45, 0x9a6a2a];

/** Things that shine by their own light; dimmed by setBaseNight. [material, full intensity] */
type Glow = [THREE.MeshStandardMaterial, number];
const lampMat = (color: number, intensity: number): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: intensity, roughness: 0.4, metalness: 0 });

/** A pad face's picture, by radius (shared by every pad of that size). */
const padTextures = new Map<number, THREE.DataTexture>();
function padMat(R: number): THREE.MeshStandardMaterial {
  let map = padTextures.get(R);
  if (!map) {
    map = makeTexture(padPixels(R), [2 * (R + 1), 2 * (R + 1)], true, false);
    map.offset.set(0.5, 0.5);
    padTextures.set(R, map);
  }
  const t = REGOLITH();
  return new THREE.MeshStandardMaterial({ map, normalMap: t.normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.95, metalness: 0.02 });
}

// ---------- helpers (build in a y-up work frame; the group turns it to z-up) ----------
/** Work-frame position of local (east, north, up). */
const at = (e: number, n: number, u: number) => new THREE.Vector3(e, u, -n);
const T = (e: number, n: number, u: number, turn = 0) =>
  new THREE.Matrix4().makeRotationY(turn).setPosition(at(e, n, u));

/** A box sx east, sy north, sz up, centred at (e, n, u), turned by `turn` about up. */
const box = (k: Kit, mat: THREE.Material, sx: number, sy: number, sz: number, e: number, n: number, u: number, turn = 0, tint?: number) =>
  k.add(mat, boxG(sx, sz, sy, 40), T(e, n, u, turn), tint);
/** Upright cylinder, base at height u. */
const post = (k: Kit, mat: THREE.Material, r: number, h: number, e: number, n: number, u = 0, sides = 10) =>
  k.add(mat, cylG(r, r, h, sides, false, 40), T(e, n, u + h / 2));
/** Level cylinder from (e0, n0) to (e1, n1) at axis height u. */
const pipe = (k: Kit, mat: THREE.Material, r: number, e0: number, n0: number, e1: number, n1: number, u: number, sides = 16) =>
  k.add(mat, rodG(at(e0, n0, u), at(e1, n1, u), r, sides));

// ---------- pads ----------
/** A ring of blast berm: steep inside, sloping outside; a gap faces the base for rovers. UVs in metres. */
function bermG(inner: number, gapAt: number): THREE.BufferGeometry {
  const prof = [
    new THREE.Vector2(inner + 18, 0), new THREE.Vector2(inner + 9, 2.6), new THREE.Vector2(inner + 4, 4.2),
    new THREE.Vector2(inner + 1.5, 3.6), new THREE.Vector2(inner, 0),
  ];
  const gap = 0.32;
  // LatheGeometry sweeps from +z towards +x in the work frame: phi measured from work +z (= south).
  const start = gapAt + gap / 2, arc = Math.PI * 2 - gap;
  const geo = new THREE.LatheGeometry(prof, 64, start, arc);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * arc * (inner + 9), uv.getY(k) * 20);
  return geo;
}

function buildPad(k: Kit, soil: Soil, id: string, R: number, towardBase: number, lampWhite: THREE.Material, lampRed: THREE.Material, lampAmber: THREE.Material): void {
  const M = MAT();
  // Sintered plinth, top at z = 0, with a skirt to bury its edge in uneven ground.
  k.add(soil.SINTER, cylG(R + 2.5, R + 4, 4, 64, true), T(0, 0, -2));
  const face = new THREE.CircleGeometry(R + 1, 96);
  const uv = face.attributes.uv as THREE.BufferAttribute, p = face.attributes.position as THREE.BufferAttribute;
  for (let q = 0; q < uv.count; q++) uv.setXY(q, p.getX(q), p.getY(q)); // metres; the picture's own repeat fits it
  k.add(padMat(R), face, new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(at(0, 0, 0.02)));
  // The number, 14 m tall, at the south edge, reading with north up; faintly luminous paint.
  k.add(M.DIGITS, numberG(id, 14), new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(at(0, -0.86 * R, 0.08)));
  // A low kerb round the flat, and the berm with its gap towards the base.
  k.add(soil.SINTER, torusG(R + 1.8, 0.6, 6, 96).rotateX(Math.PI / 2), T(0, 0, 0));
  k.add(soil.BERM, bermG(R + 3, Math.PI - towardBase));
  // A sintered road out through the gap.
  box(k, soil.SINTER, 10, 40, 0.3, (R + 18) * Math.sin(towardBase), (R + 18) * Math.cos(towardBase), -0.1, -towardBase);
  // Edge lights: 24 round the flat, set flush; amber lead-in lights along the road.
  for (let q = 0; q < 24; q++) {
    const a = (q / 24) * Math.PI * 2;
    k.add(lampWhite, boxG(0.8, 0.3, 0.8), T((R - 0.5) * Math.sin(a), (R - 0.5) * Math.cos(a), 0.15, -a));
  }
  for (let d = R + 6; d < R + 40; d += 6) {
    for (const s of [-1, 1]) {
      const e = d * Math.sin(towardBase) + s * 5.5 * Math.cos(towardBase), n = d * Math.cos(towardBase) - s * 5.5 * Math.sin(towardBase);
      k.add(lampAmber, boxG(0.6, 0.3, 0.6), T(e, n, 0.15));
    }
  }
  // Two floodlight masts with lamp heads and four red beacons on the berm.
  for (const a of [towardBase + 2.2, towardBase - 2.2]) {
    const e = (R + 6) * Math.sin(a), n = (R + 6) * Math.cos(a);
    post(k, M.STEEL, 0.4, 18, e, n, 0, 8);
    for (const h of [6, 12]) box(k, M.STEEL, 1.2, 0.1, 0.1, e, n, h); // ladder rungs, for scale
    box(k, M.DARK, 3, 1, 1.4, e, n, 18.4, -a);
    box(k, lampWhite, 2.6, 1.2, 0.2, e, n, 17.6, -a); // lamp face, shining down
  }
  for (let q = 0; q < 4; q++) {
    const a = towardBase + Math.PI / 4 + (q * Math.PI) / 2;
    post(k, M.STEEL, 0.15, 4, (R + 7) * Math.sin(a), (R + 7) * Math.cos(a), 0, 6);
    k.add(lampRed, lampG(0.6), T((R + 7) * Math.sin(a), (R + 7) * Math.cos(a), 4.6));
  }
}

// ---------- the habitat and works ----------
function mound(k: Kit, mat: THREE.Material, r: number, h: number, e: number, n: number, rnd: () => number) {
  const geo = new THREE.SphereGeometry(1, 24, 9, 0, Math.PI * 2, 0, Math.PI / 2);
  // Lumpy: nudge the vertices a little so it reads as piled regolith, not a dome.
  const p = geo.attributes.position, uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let q = 0; q < p.count; q++) {
    const y = p.getY(q);
    const f = 1 + (rnd() - 0.5) * 0.08 * (1 - y);
    p.setXYZ(q, p.getX(q) * f * r, y * (1 + (rnd() - 0.5) * 0.05) * h, p.getZ(q) * f * r);
    uv.setXY(q, uv.getX(q) * 2 * Math.PI * r, uv.getY(q) * (r + h));
  }
  geo.computeVertexNormals();
  k.add(mat, geo, T(e, n, -0.5));
}

/** A buried module's entrance: a concrete portal with a lit door, a lamp over it, hazard edging. */
function portal(k: Kit, e: number, n: number, facing: number, door: THREE.Material, lamp: THREE.Material) {
  const M = MAT();
  const m = new THREE.Matrix4().makeRotationY(-facing).setPosition(at(e, n, 0)); // facing: bearing from north, east positive
  const add = (mat: THREE.Material, g: THREE.BufferGeometry, x: number, y: number, z: number) => k.add(mat, g.translate(x, z, -y), m.clone());
  add(M.CONCRETE, boxG(8, 6, 6), 0, 3, 3);
  add(door, boxG(3, 3.6, 0.3), 0, 6.05, 1.8);
  add(M.DARK, boxG(9, 0.6, 7), 0, 3, 6.3);
  add(M.YELLOW, boxG(0.3, 3.8, 0.35), -1.75, 6.1, 1.9);
  add(M.YELLOW, boxG(0.3, 3.8, 0.35), 1.75, 6.1, 1.9);
  add(lamp, boxG(1.2, 0.3, 0.4), 0, 6.3, 4.4);
}

export interface BaseOptions {
  /** Park surface shuttles on their stand beside the pads. Default true. */
  shuttles?: boolean;
  /** Real lights (one per pad, one over the habitat) as well as glowing lamps. Default true. */
  lights?: boolean;
  seed?: number;
  /** A generated base's kind and size: how much it builds (sim/baseworks.ts worksFor). Leave out for Midbay Hard: everything. */
  kind?: BaseKind;
  size?: 1 | 2 | 3;
  /** Colour of the graded ground (groundColour). Default the lunar grey. */
  ground?: number;
}

/** Pad centres in the base's local axes (east, north, up = 0) — the site's own pad list, unchanged. */
export function basePads(site: SurfaceSite): { id: string; x: number; y: number; z: number; radius: number }[] {
  return site.pads.map((p) => ({ id: p.id, x: p.east, y: p.north, z: 0, radius: p.radius }));
}

export function buildBase(site: SurfaceSite, opts: BaseOptions = {}): THREE.Group {
  const seed0 = opts.seed ?? 1871;
  const rnd = rng(seed0);
  const works = worksFor(opts.kind, opts.size ?? 3);
  const has = (p: Parameters<typeof works.parts.has>[0]) => works.parts.has(p);
  const groundHex = opts.ground ?? LUNAR_GROUND;
  const soil = soilOf(groundHex);
  const { MOUND } = soil;
  const M = MAT();
  const root = new THREE.Group();
  root.name = `base-${site.id}`;
  const g = new THREE.Group();
  g.rotation.x = Math.PI / 2; // work y (up) -> local z; work -z (north) -> local y
  root.add(g);
  const k = new Kit(seed0);

  const glow: Glow[] = [];
  const lamp = (color: number, intensity: number) => {
    const m = lampMat(color, intensity);
    glow.push([m, intensity]);
    return m;
  };
  const WHITE_LAMP = lamp(0xfff1d6, 2.2), RED_LAMP = lamp(0xff3020, 2.5), AMBER_LAMP = lamp(0xffb347, 2.0), DOOR = lamp(0xffd9a0, 1.2);
  // Windows glow by night as the lamps do.
  const WIN = M.WIN.clone();
  glow.push([WIN, 1.8]);
  const lights: [THREE.PointLight, number][] = [];

  // ---- the apron: graded regolith, flat, with rover tracks; a skirt hides its edge
  const A = site.level.apron;
  {
    const tracks: [number, number][][] = [];
    const r = rng(seed0 + 5);
    for (const p of site.pads) tracks.push([[0, 0], [p.east * 0.5 + (r() - 0.5) * 60, p.north * 0.5 + (r() - 0.5) * 60], [p.east * 0.85, p.north * 0.85]]);
    for (let q = 0; q < (opts.kind === 'outpost' ? 5 : 14); q++) {
      const a0 = r() * Math.PI * 2, rr = 120 + r() * 900;
      const pts: [number, number][] = [];
      for (let s = 0; s < 6; s++) pts.push([rr * Math.cos(a0 + s * 0.25) + (r() - 0.5) * 30, rr * Math.sin(a0 + s * 0.25) + (r() - 0.5) * 30]);
      tracks.push(pts);
    }
    const srgb: [number, number, number] = [((groundHex >> 16) & 255) / 255, ((groundHex >> 8) & 255) / 255, (groundHex & 255) / 255];
    const map = makeTexture(apronPixels({ apron: A, ground: srgb, pads: site.pads, tracks, kind: opts.kind, seed: seed0 }), [2 * A, 2 * A], true, false);
    map.offset.set(0.5, 0.5);
    const t = REGOLITH();
    const apronMat = new THREE.MeshStandardMaterial({ map, normalMap: t.normalMap, roughness: 1, metalness: 0 });
    const disc = new THREE.CircleGeometry(A, 128);
    const uv = disc.attributes.uv as THREE.BufferAttribute, p = disc.attributes.position as THREE.BufferAttribute;
    for (let q = 0; q < uv.count; q++) uv.setXY(q, p.getX(q), p.getY(q));
    k.add(apronMat, disc, new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(at(0, 0, -0.15)));
    k.add(soil.REGOLITH, cylG(A, A + 6, 5, 128, true, 40), T(0, 0, -2.65));
  }

  // ---- landing pads
  site.pads.forEach((p) => {
    const toward = Math.atan2(-p.east, -p.north); // bearing from the pad back to the base centre
    k.within(new THREE.Matrix4().makeTranslation(at(p.east, p.north, 0)), () => buildPad(k, soil, p.id, p.radius, toward, WHITE_LAMP, RED_LAMP, AMBER_LAMP));
    const marker = new THREE.Object3D();
    marker.name = `pad-${p.id}`;
    marker.position.set(p.east, p.north, 0);
    root.add(marker);
    if (opts.lights !== false) {
      const l = new THREE.PointLight(0xffe6c0, 0, 420, 2);
      l.position.copy(at(p.east, p.north, 40));
      g.add(l);
      lights.push([l, 3.5e4]);
    }
  });

  // ---- habitat: modules under regolith mounds, tunnels between, a surface lock and garage
  const hab = [
    { e: -40, n: 30, r: 34, h: 13 },
    { e: 45, n: 10, r: 30, h: 12 },
    { e: 0, n: -55, r: 26, h: 11 },
  ].slice(0, works.habitat === 1 ? 1 : 3);
  for (const m of hab) {
    mound(k, MOUND, m.r, m.h, m.e, m.n, rnd);
    portal(k, m.e + (m.r - 2) * Math.sin(2.6), m.n + (m.r - 2) * Math.cos(2.6), 2.6, DOOR, WHITE_LAMP);
    // A vent stack and a small lamp mast on top of the mound.
    post(k, M.STEEL, 0.5, 4, m.e + 4, m.n, m.h - 1.5, 8);
    post(k, M.STEEL, 0.12, 6, m.e - 5, m.n + 3, m.h - 1.5, 6);
    k.add(RED_LAMP, lampG(0.35), T(m.e - 5, m.n + 3, m.h + 4.6));
  }
  for (const [a, b] of (hab.length === 3 ? [[0, 1], [1, 2], [2, 0]] as const : [])) {
    // Pressurised tunnels, half buried, with ring frames every 6 m.
    pipe(k, M.HULL, 2.6, hab[a].e, hab[a].n, hab[b].e, hab[b].n, 1.8, 16);
    pipe(k, MOUND, 3.4, hab[a].e * 0.6 + hab[b].e * 0.4, hab[a].n * 0.6 + hab[b].n * 0.4, hab[a].e * 0.4 + hab[b].e * 0.6, hab[a].n * 0.4 + hab[b].n * 0.6, 0.6, 12);
    const len = Math.hypot(hab[b].e - hab[a].e, hab[b].n - hab[a].n);
    for (let d = 6; d < len - 6; d += 6) {
      const f = d / len, e = hab[a].e + (hab[b].e - hab[a].e) * f, n = hab[a].n + (hab[b].n - hab[a].n) * f;
      const dir = at(hab[b].e - hab[a].e, hab[b].n - hab[a].n, 0).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      k.add(M.STEEL, torusG(2.65, 0.18, 4, 24), new THREE.Matrix4().compose(at(e, n, 1.8), q, new THREE.Vector3(1, 1, 1)));
    }
  }
  // Exposed working modules: airlock, workshop and garage on the south side.
  pipe(k, M.HULL, 4.5, -15, -100, 25, -100, 4.5, 24);
  pipe(k, M.HULL, 4.5, 40, -95, 40, -125, 4.5, 24);
  for (const e of [-15, -5, 5, 15, 25]) k.add(M.DARK, torusG(4.55, 0.25, 4, 32).rotateY(Math.PI / 2), T(e, -100, 4.5));
  for (const e of [-15, 25]) k.add(M.DARK, cylG(4.7, 4.7, 0.6, 24), new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(at(e, -100, 4.5)));
  for (const e of [-10, 0, 10, 20]) box(k, M.STEEL, 0.6, 6, 0.6, e, -100, 0.3); // cradles
  box(k, M.CONCRETE, 26, 16, 8, -40, -110, 4);
  box(k, DOOR, 10, 0.3, 6, -40, -118.2, 3);
  box(k, M.YELLOW, 10.6, 0.35, 0.35, -40, -118.3, 6.2);
  pipe(k, M.HULL, 2.2, 0, -66, 0, -95, 2.2, 14);
  // A row of windows down each side of the workshop module.
  for (const s of [-1, 1]) box(k, WIN, 30, 0.12, 3.2, 5, -100 + s * 4.62, 4.3);
  // Hand rails and steps at the airlock end, for scale.
  for (let q = 0; q < 6; q++) post(k, M.STEEL, 0.04, 1.1, -21 + q * 0.9, -104.5, 0, 4);
  pipe(k, M.STEEL, 0.05, -21, -104.5, -16.5, -104.5, 1.1, 4);

  // ---- radiators: dark vertical panels north of the habitat, on frames, with their coolant header
  for (let q = 0; q < works.radiators; q++) {
    const e = -80 + q * 28, n = 115;
    box(k, M.RADIATOR, 24, 0.4, 10, e, n, 7);
    box(k, M.STEEL, 25, 0.8, 0.6, e, n, 12.2);
    box(k, M.STEEL, 25, 0.8, 0.6, e, n, 1.9);
    post(k, M.STEEL, 0.4, 12, e - 12, n);
    post(k, M.STEEL, 0.4, 12, e + 12, n);
    pipe(k, M.STEEL, 0.25, e - 11, n - 0.6, e - 11, n - 7, 1.2, 6);
  }
  pipe(k, M.STEEL, 0.5, -80, 108, -80 + 28 * works.radiators, 108, 1.2, 8); // coolant header

  // ---- solar arrays on masts, west of the habitat; panels stand vertical and turn to follow the low sun
  const solar: THREE.Object3D[] = [];
  for (let q = 0; q < (has('solar') ? works.solar : 0); q++) {
    const e = -230 - (q % 3) * 55, n = 80 - Math.floor(q / 3) * 90;
    post(k, M.STEEL, 0.9, 42, e, n, 0, 10);
    post(k, M.CONCRETE, 2.4, 1.2, e, n, 0, 12);
    k.add(RED_LAMP, lampG(0.4), T(e, n, 42.5));
    const wk = new Kit(seed0 + q);
    wk.add(M.SOLAR, boxG(0.25, 30, 14, 40));
    wk.add(M.STEEL, boxG(0.4, 0.4, 14.4).translate(0, 15.2, 0));
    wk.add(M.STEEL, boxG(0.4, 0.4, 14.4).translate(0, -15.2, 0));
    wk.add(M.STEEL, boxG(0.4, 30, 0.4));
    const wing = wk.build('solar-wing');
    wing.position.copy(at(e, n, 24));
    g.add(wing);
    solar.push(wing);
  }
  root.userData.solar = solar;

  // ---- tank farm, south-west: spheres for oxygen and water on legs, cylinders for propellant on saddles, a pipe rack to the hall
  for (let q = 0; q < works.spheres; q++) {
    const e = -150 - (q % 3) * 20, n = -150 - Math.floor(q / 3) * 22;
    k.add(M.TANK, sphereG(7.5, 28, 18), T(e, n, 10));
    k.add(M.STEEL, torusG(7.6, 0.25, 4, 48).rotateX(Math.PI / 2), T(e, n, 10));
    for (const [de, dn] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) post(k, M.STEEL, 0.35, 6, e + de, n + dn, 0, 6);
    post(k, M.STEEL, 0.15, 3, e, n, 17, 6);
    pipe(k, M.STEEL, 0.3, e, n, e, n + 11, 1.2, 6);
  }
  for (let q = 0; q < works.cylinders; q++) {
    const n = -150 - q * 12;
    pipe(k, M.TANK, 4.2, -100, n, -70, n, 5, 24);
    for (const e of [-96, -74]) box(k, M.STEEL, 1, 8, 1.2, e, n, 0.6);
    for (const e of [-92, -85, -78]) k.add(M.STEEL, torusG(4.25, 0.15, 4, 32).rotateY(Math.PI / 2), T(e, n, 5));
  }
  // Pipe rack: bents every 8 m carrying three lines from the farm to the hall.
  for (const [e0, n0, e1, n1] of [[-70, -150, -20, -150], [-20, -150, -20, -110]] as const) {
    const len = Math.hypot(e1 - e0, n1 - n0);
    for (const [off, r] of [[-0.8, 0.6], [0, 0.4], [0.8, 0.3]] as const) {
      const ox = n1 === n0 ? 0 : off, oy = n1 === n0 ? off : 0;
      pipe(k, r > 0.5 ? M.STEEL : M.HULL, r, e0 + ox, n0 + oy, e1 + ox, n1 + oy, 2.5, 8);
    }
    for (let d = 0; d <= len; d += 8) {
      const f = d / len, e = e0 + (e1 - e0) * f, n = n0 + (n1 - n0) * f;
      const across = n1 === n0 ? [0, 1] : [1, 0];
      for (const s of [-1.5, 1.5]) post(k, M.STEEL, 0.15, 2.4, e + across[0] * s, n + across[1] * s, 0, 4);
      box(k, M.STEEL, across[0] ? 3.4 : 0.3, across[1] ? 3.4 : 0.3, 0.25, e, n, 1.9);
    }
  }
  if (works.iceHall) {
    // The ice works: a low processing hall with a hopper and a conveyor.
    box(k, M.CONCRETE, 30, 20, 10, -110, -95, 5);
    box(k, M.DARK, 30.4, 20.4, 0.6, -110, -95, 10.2);
    k.add(M.STEEL, cylG(7, 0.8, 9, 14, true).rotateX(Math.PI), T(-128, -95, 14.5));
    pipe(k, M.YELLOW, 0.5, -128, -95, -140, -95, 10, 6);
    box(k, DOOR, 6, 0.3, 4, -110, -84.8, 2.5);
  }

  // ---- cargo: a rail line east, a portal gantry crane over it, containers, and a short mass driver
  if (has('cargo')) {
    for (const off of [-2, 2]) box(k, M.STEEL, 360, 0.5, 0.5, 220, -170 + off, 0.25);
    for (let e = 42; e < 400; e += 1.5) box(k, M.DARK, 0.3, 6, 0.2, e, -170, 0.05); // sleepers
    for (const de of [-22, 22]) {
      for (const dn of [-6, 6]) post(k, M.YELLOW, 0.8, 30, 180 + de, -170 + dn, 0, 8);
      box(k, M.YELLOW, 1.6, 14, 1.6, 180 + de, -170, 30);
      for (const h of [8, 16, 24]) box(k, M.YELLOW, 0.3, 12, 0.3, 180 + de, -170, h);
    }
    box(k, M.YELLOW, 46, 2.2, 2.6, 180, -175, 31.5);
    box(k, M.YELLOW, 46, 2.2, 2.6, 180, -165, 31.5);
    box(k, M.DARK, 6, 12, 2, 184, -170, 29);
    post(k, M.STEEL, 0.12, 14, 184, -170, 15, 4);
    box(k, M.HULL, 6, 3, 3, 184, -170, 13.5);
    k.add(AMBER_LAMP, lampG(0.6), T(180, -170, 33.5));
    for (let q = 0; q < 10; q++) box(k, M.CARGO, 12, 3, 3, 150 + (q % 5) * 14, -150 + Math.floor(q / 5) * 5, 1.5 + (q % 2) * 3, 0, CARGO[q % CARGO.length]);
    if (works.heaps) {
      // A mine's ore heaps along the rail, waiting for the cars.
      for (let q = 0; q < 4; q++) {
        const heap = new THREE.ConeGeometry(14 + 4 * rnd(), 9 + 3 * rnd(), 11);
        const uv = heap.attributes.uv as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 80, uv.getY(i) * 15);
        k.add(MOUND, heap, T(262 + q * 34, -148, 4.5));
      }
    }
  }
  // Mass driver: an elevated rail 900 m long running east, coil rings every 30 m.
  if (has('massdriver')) {
    const MD0 = 420, MD1 = 1320, MDN = -240;
    box(k, M.STEEL, MD1 - MD0, 3, 1.2, (MD0 + MD1) / 2, MDN, 6);
    for (let q = 0; q < 31; q++) {
      const e = MD0 + q * 30;
      k.add(M.DARK, torusG(3.2, 0.5, 6, 16).rotateY(Math.PI / 2), T(e, MDN, 7.5));
      box(k, M.CONCRETE, 1.2, 4, 6, e, MDN, 3);
      if (q % 5 === 0) k.add(AMBER_LAMP, lampG(0.35), T(e, MDN, 11.2));
    }
    box(k, M.CONCRETE, 40, 16, 9, MD0 - 25, MDN, 4.5); // loader house
    box(k, DOOR, 0.3, 6, 3, MD0 - 45.2, MDN, 3);
  }

  // ---- comms: two dishes pointed near the zenith (the Earth stands overhead at Midbay), feed legs, a mast
  for (const [e, n, size] of [[90, 90, 9], [120, 70, 5]] as const) {
    post(k, M.CONCRETE, 2.2, 3, e, n, 0, 12);
    post(k, M.STEEL, 0.6, 6, e, n, 3, 8);
    const cap = 0.55, sag = size * (1 - Math.cos(cap));
    const dish = new THREE.SphereGeometry(size, 32, 6, 0, Math.PI * 2, 0, cap);
    const uv = dish.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2 * Math.PI * size, uv.getY(i) * size);
    dish.rotateX(Math.PI).rotateZ(0.12); // concave side up
    k.add(M.DISH, dish, T(e, n, 9 + size));
    // Three feed legs from the rim to the focus.
    const focus = at(e, n, 9 + size * 0.5);
    for (let q = 0; q < 3; q++) {
      const a = (q * 2 * Math.PI) / 3, rim = size * Math.sin(cap);
      k.add(M.STEEL, rodG(at(e + rim * Math.cos(a), n + rim * Math.sin(a), 9 + sag), focus, 0.08, 4));
    }
    k.add(M.DARK, boxG(0.8, 0.8, 0.8), new THREE.Matrix4().setPosition(focus));
  }
  post(k, M.STEEL, 0.25, 30, 70, 60, 0, 6);
  for (let h = 5; h < 30; h += 5) k.add(M.STEEL, rodG(at(70.2, 60, h), at(71.4, 60, h + 1), 0.05, 4)); // aerials
  k.add(RED_LAMP, lampG(0.7), T(70, 60, 30.5));

  // ---- floodlight masts round the works
  for (const [e, n] of [[-120, 40], [120, -60], [-60, -140], [60, 120], [200, -130], [-200, -110]] as const) {
    post(k, M.STEEL, 0.35, 16, e, n, 0, 8);
    post(k, M.CONCRETE, 1, 0.8, e, n, 0, 8);
    box(k, M.DARK, 2.4, 1.2, 1, e, n, 16.4);
    box(k, WHITE_LAMP, 2.2, 1.3, 0.2, e, n, 15.9);
  }
  if (opts.lights !== false) {
    const l = new THREE.PointLight(0xffe0b0, 0, 600, 2);
    l.position.copy(at(0, -40, 60));
    g.add(l);
    lights.push([l, 6e4]);
  }

  // ---- rovers parked by the garage and out on the tracks
  for (const [e, n, a] of ([[-52, -125, 0.2], [-30, -126, -0.1], [300, 140, 1.2], [-420, 210, 2.3]] as const).slice(0, works.habitat === 1 ? 2 : 4)) {
    const m = new THREE.Matrix4().makeRotationY(a).setPosition(at(e, n, 0));
    const part = (mat: THREE.Material, geo: THREE.BufferGeometry, x: number, y: number, z: number) => k.add(mat, geo.translate(x, z, -y), m.clone());
    part(M.HULL, boxG(7, 2.2, 3.2), 0, 0, 1.9);
    part(M.DARK, boxG(2, 1.4, 3), 2.4, 0, 3.4);
    part(M.YELLOW, boxG(7.2, 0.3, 3.3), 0, 0, 1.0);
    part(AMBER_LAMP, boxG(0.3, 0.3, 0.3), -1, 0, 3.2);
    for (const de of [-2.5, 2.5]) for (const dn of [-1.8, 1.8]) part(M.DARK, cylG(0.8, 0.8, 0.5, 12).rotateX(Math.PI / 2), de, dn, 0.8);
  }

  // ---- surface shuttles on their stand, between the north pads
  if (opts.shuttles !== false && has('shuttles')) {
    for (const e of [-90, 90]) {
      k.add(soil.SINTER, cylG(26, 27, 1.2, 48), T(e, 420, -0.6));
      const l = buildLander();
      l.rotation.z = Math.PI / 2; // lander +X (its up) -> work +y (local up)
      l.position.copy(at(e, 420, LANDER.foot));
      g.add(l);
    }
  }

  g.add(k.build('base-works'));
  root.userData.glow = glow;
  root.userData.lights = lights;
  setBaseNight(root, 0);
  return root;
}

/**
 * How dark it is at the base, 0 (lunar day) to 1 (night). The lamps and
 * beacons always show; at night they are at full strength and the pad and
 * yard floodlights light the ground.
 */
export function setBaseNight(base: THREE.Object3D, level: number): void {
  const k = Math.min(1, Math.max(0, level));
  for (const [m, full] of (base.userData.glow as Glow[]) ?? []) m.emissiveIntensity = full * (0.35 + 0.65 * k);
  for (const [l, full] of (base.userData.lights as [THREE.PointLight, number][]) ?? []) {
    l.intensity = full * k;
    l.visible = k > 0.01;
  }
}

/** Turn the solar wings to face the sun: sunDir in the base's local axes (x east, y north, z up). */
export function aimBaseSolar(base: THREE.Object3D, sunDir: { x: number; y: number }): void {
  const a = Math.atan2(sunDir.y, sunDir.x);
  for (const w of (base.userData.solar as THREE.Object3D[]) ?? []) w.rotation.y = a; // panel normal starts along east
}
