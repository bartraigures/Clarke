// Rama, the visitor (sim/rama.ts): a 50 km cylinder, 20 km across, turning
// once in 200 s. Not human work, so none of the hull kit's foil, paint or
// markings: a smooth, dull grey hull with faint seams (rings round it every
// 5 km, lengthwise every 15 degrees), flat end caps with fine radial and
// circular lines, a still-looking hub at the north end with three low domes
// round it, and a low boss on the south cap.
//
// Built in its own body axes (z along the spin axis, north cap at +z), the
// same axes the collision shape uses; spinRama turns the whole model to where
// it is at time t (from t modulo the period, so any time warp is exact).
//
// Detail: seams are drawn in the shader, filtered by their size on screen
// (fwidth), so they neither shimmer far off nor blur close in; two small
// tiling noise textures carry large-scale mottling (6 km repeat) and fine
// grain (64 m repeat, mipmapped away at a distance).
//
// The inside (visual only for now; nothing reaches it yet) is made on demand
// by buildRamaInterior: three land bands and three light troughs running the
// length, unlit by the Sun, lit (as drawn) by the troughs.
import * as THREE from 'three/webgpu';
import { abs, atan, clamp, dot, float, floor, fract, fwidth, length, mix, positionLocal, sin, texture, uv, vec2, vec4 } from 'three/tsl';
import { fbm, rng } from './hullkit';
import {
  RAMA_CAP_WALL, RAMA_COLLAR_H, RAMA_COLLAR_R, RAMA_DOME_A0, RAMA_DOME_R, RAMA_DOME_RHO, RAMA_FLOOR, RAMA_HALF, RAMA_HUB_H, RAMA_HUB_R, RAMA_HULL, RAMA_LENGTH,
  RAMA_FLANGE_IN, RAMA_FLANGE_T, RAMA_OPENING, RAMA_PORTS, RAMA_RIDGE_H, RAMA_RIDGE_W, RAMA_SOUTH_H, RAMA_SOUTH_R, RAMA_TERRACES, RAMA_TERRACE_STEP, RAMA_TOP,
  spinAngle, visitorBasis,
} from '../sim/rama';
import type { BodyDef } from '../sim/sol';

const TAU = Math.PI * 2;
const CIRC = TAU * RAMA_HULL;
/** Seam spacing: rings along the length, lengthwise lines round it. */
const RING_STEP = 5000, LENGTH_SEAMS = 24;
/** Repeats of the two noise textures, m. */
const MOTTLE_M = 6000, GRAIN_M = 64;

const lazy = <T>(make: () => T) => {
  let v: T | undefined;
  return () => (v ??= make());
};

/** A tiling grey noise texture, 0..255 around a mean of 128, mipmapped. */
function noiseTexture(px: number, cells: number, octaves: number, seed: number, contrast: number, speckle = 0): THREE.DataTexture {
  const f = fbm(cells, octaves, seed), r = rng(seed + 1);
  const data = new Uint8Array(px * px * 4);
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const n = (f(x / px, y / px) - 0.5) * contrast + (r() - 0.5) * speckle;
      const v = Math.max(0, Math.min(255, Math.round(128 + n * 255)));
      const k = (y * px + x) * 4;
      data[k] = data[k + 1] = data[k + 2] = v;
      data[k + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, px, px, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
const MOTTLE = lazy(() => noiseTexture(256, 4, 5, 901, 0.9));
const GRAIN = lazy(() => noiseTexture(256, 16, 3, 907, 0.5, 0.25));

/** A grey from a hex colour, as a linear shader constant. */
const grey = (hex: number) => {
  const c = new THREE.Color(hex);
  return vec4(c.r, c.g, c.b, 1);
};

/**
 * How much of a pixel a line `hw` metres either side of d = 0 covers, given d
 * (metres from the line) and how fast d changes across the pixel. Thin lines
 * fade to a faint average far off instead of breaking up.
 */
type N = THREE.Node<'float'>;
function lineCover(d: N, hw: number): N {
  const w = fwidth(d).max(1e-4);
  return clamp(float(hw).add(w.mul(0.5)).sub(d).div(w), 0, 1).mul(clamp(float(2 * hw).div(w), 0, 1));
}

/** Distance (m) from x to the nearest multiple of step. */
const toGrid = (x: N, step: number): N => abs(fract(x.div(step).add(0.5)).sub(0.5)).mul(step);

/** A steady random 0..1 for each cell of a grid (cell indices a, b). */
const cellRandom = (a: N, b: N): N => fract(sin(dot(vec2(a, b), vec2(12.9898, 78.233))).mul(43758.5453));

/**
 * Tonal panels: each cell of a (sa x sb m) grid a few per cent lighter or
 * darker than its neighbours, with a faint seam along its edges. Big plates of
 * an unknown make, not paint: no stripes, nothing that repeats as a pattern.
 */
function panels(a: N, b: N, sa: number, sb: number, seed: number, amp: number, seam: number, hw: number): N {
  const r = cellRandom(floor(a.div(sa)).add(seed), floor(b.div(sb)).sub(seed * 0.37));
  const edge = lineCover(toGrid(a, sa), hw).max(lineCover(toGrid(b, sb), hw));
  return float(1).add(r.sub(0.5).mul(2 * amp)).mul(float(1).sub(edge.mul(seam)));
}

/** The hull's long side: uv runs round (x) and along (y) the cylinder. */
function hullMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.86, metalness: 0 });
  const s = uv().x.mul(CIRC), z = uv().y.mul(RAMA_LENGTH);
  const mottle = texture(MOTTLE(), vec2(s.div(MOTTLE_M), z.div(MOTTLE_M))).r;
  const grain = texture(GRAIN(), vec2(s.div(GRAIN_M), z.div(GRAIN_M))).r;
  const ring = lineCover(toGrid(z, RING_STEP), 2.5);
  const lengthwise = lineCover(toGrid(s, CIRC / LENGTH_SEAMS), 2);
  const seam = ring.max(lengthwise);
  // Plates of about a kilometre, each subdivided into faint ones of about 250 m.
  const big = panels(s, z, CIRC / 72, 1000, 3, 0.05, 0.3, 1.5);
  const small = panels(s, z, CIRC / 288, 250, 11, 0.025, 0.14, 0.8);
  const tone = mix(float(0.84), float(1.14), mottle).mul(mix(float(0.93), float(1.07), grain)).mul(big).mul(small)
    .mul(float(1).sub(seam.mul(0.5)));
  m.colorNode = grey(0x8c8a86).mul(tone);
  m.roughnessNode = float(0.86).add(grain.sub(0.5).mul(0.1));
  return m;
}

/**
 * The end caps (and the inside faces of them): radial lines every 10 degrees,
 * rings every 2 km, tonal plates between them, from the model's own x, y.
 * `bold` widens the lines (m) for the inner caps, which are seen from 25-50 km.
 */
function capMaterial(base: number, unlit = false, bold = 1): THREE.MeshStandardNodeMaterial | THREE.MeshBasicNodeMaterial {
  const m = unlit ? new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }) : new THREE.MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0 });
  const p = positionLocal;
  const rho = length(vec2(p.x, p.y));
  const step = TAU / 36;
  const ang = atan(p.y, p.x);
  const along = abs(fract(ang.div(step).add(0.5)).sub(0.5)).mul(step).mul(rho);
  const radial = lineCover(along, 2 * bold);
  const rings = lineCover(toGrid(rho, 2000), 2.5 * bold);
  const plates = panels(ang.mul(5000), rho, step * 5000 / 3, 700, 5, 0.045, 0.15, 1);
  const mottle = texture(MOTTLE(), vec2(p.x.div(MOTTLE_M), p.y.div(MOTTLE_M))).r;
  const grain = texture(GRAIN(), vec2(p.x.div(GRAIN_M), p.y.div(GRAIN_M))).r;
  const tone = mix(float(0.86), float(1.12), mottle).mul(mix(float(0.93), float(1.07), grain)).mul(plates)
    .mul(float(1).sub(radial.max(rings).mul(unlit ? 0.45 : 0.4)));
  m.colorNode = grey(base).mul(tone);
  return m;
}

/** Plain grey for the hub, domes and boss: matte, with the same mottling as the caps. */
function fittingMaterial(base: number): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, metalness: 0.05 });
  const p = positionLocal;
  const mottle = texture(MOTTLE(), vec2(p.x.add(p.z).div(900), p.y.div(900))).r;
  m.colorNode = grey(base).mul(mix(float(0.9), float(1.08), mottle));
  return m;
}

/** A round wall about the z axis: radius r, from z0 to z1, open at the ends. */
function wallG(r: number, z0: number, z1: number, radial = 256, rows = 1): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, z1 - z0, radial, rows, true);
  g.rotateX(Math.PI / 2); // axis from y to z; the top (y+) becomes z+
  g.translate(0, 0, (z0 + z1) / 2);
  return g;
}
/** A flat ring at height z, facing +z (up) or -z. */
function annulusAt(ri: number, ro: number, z: number, up: boolean, sides = 256, rings = 8): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(Math.max(ri, 0.5), ro, sides, rings);
  if (!up) g.rotateX(Math.PI);
  g.translate(0, 0, z);
  return g;
}

/** The model, in metres, in Rama's body axes. */
export function buildRama(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'rama';
  const mats = {
    hull: hullMaterial(),
    cap: capMaterial(0x908e8a),
    hub: fittingMaterial(0x9c9a96),
    dome: fittingMaterial(0xa3a19c),
    dark: new THREE.MeshStandardMaterial({ color: 0x1c1c1e, roughness: 1, metalness: 0, side: THREE.BackSide }),
  };
  const add = (g: THREE.BufferGeometry, m: THREE.Material, name = '') => {
    const mesh = new THREE.Mesh(g, m);
    mesh.name = name;
    group.add(mesh);
    return mesh;
  };

  // The long side: 1 km rows keep the vertices close together for precision.
  add(wallG(RAMA_HULL, -RAMA_HALF, RAMA_HALF, 256, 50), mats.hull, 'hull');
  // End caps, and a low rim round each edge.
  add(annulusAt(RAMA_OPENING, RAMA_HULL, RAMA_HALF, true, 256, 24), mats.cap, 'cap-north');
  add(annulusAt(0, RAMA_HULL, -RAMA_HALF, false, 256, 24), mats.cap, 'cap-south');
  for (const end of [1, -1]) {
    const z0 = end * RAMA_HALF, z1 = end * (RAMA_HALF - 70);
    add(wallG(RAMA_HULL + 14, Math.min(z0, z1), Math.max(z0, z1), 256), mats.hub);
    add(annulusAt(RAMA_HULL, RAMA_HULL + 14, z0, end > 0, 256, 1), mats.hub);
  }

  // North hub round the open passage: a broad step and a narrower collar.
  const top = RAMA_HALF + RAMA_HUB_H, collar = RAMA_COLLAR_R, collarH = RAMA_COLLAR_H;
  add(wallG(RAMA_HUB_R, RAMA_HALF, top, 128), mats.hub, 'hub');
  add(annulusAt(collar, RAMA_HUB_R, top, true, 128, 4), mats.hub);
  add(wallG(collar, top, top + collarH, 96), mats.hub);
  add(annulusAt(RAMA_OPENING, collar, top + collarH, true, 96, 3), mats.hub);
  // The passage itself, seen from outside as a dark well down the axis.
  add(wallG(RAMA_OPENING, RAMA_HALF - RAMA_CAP_WALL, top + collarH, 64), mats.dark, 'passage');
  // The docking flange across the passage mouth, with its three port collars (sim/rama.ts RAMA_PORTS).
  add(annulusAt(RAMA_FLANGE_IN, RAMA_OPENING, RAMA_TOP, true, 96, 3), mats.hub, 'flange');
  add(annulusAt(RAMA_FLANGE_IN, RAMA_OPENING, RAMA_TOP - RAMA_FLANGE_T, false, 96, 3), mats.hub);
  add(wallG(RAMA_FLANGE_IN, RAMA_TOP - RAMA_FLANGE_T, RAMA_TOP, 48), mats.hub);
  for (const port of RAMA_PORTS) {
    const collar = wallG(3.2, RAMA_TOP, port.pos.z, 24);
    collar.translate(port.pos.x, port.pos.y, 0);
    add(collar, mats.dome, `port-${port.name}`);
    const face = annulusAt(2, 3.2, port.pos.z, true, 24, 1);
    face.translate(port.pos.x, port.pos.y, 0);
    add(face, mats.dome);
  }

  // Three low domes at 120 degrees, joined to the hub by ridges.
  for (let k = 0; k < 3; k++) {
    const a = RAMA_DOME_A0 + (k * TAU) / 3, c = Math.cos(a), s = Math.sin(a);
    const dome = new THREE.SphereGeometry(RAMA_DOME_R, 48, 16, 0, TAU, 0, Math.PI / 2);
    dome.rotateX(Math.PI / 2);
    dome.translate(RAMA_DOME_RHO * c, RAMA_DOME_RHO * s, RAMA_HALF);
    add(dome, mats.dome, 'dome');
    const ring = wallG(RAMA_DOME_R + 25, RAMA_HALF, RAMA_HALF + 12, 48);
    ring.translate(RAMA_DOME_RHO * c, RAMA_DOME_RHO * s, 0);
    add(ring, mats.hub);
    const len = RAMA_DOME_RHO - RAMA_DOME_R - RAMA_HUB_R;
    const ridge = new THREE.BoxGeometry(len, 2 * RAMA_RIDGE_W, RAMA_RIDGE_H);
    ridge.translate(RAMA_HUB_R + len / 2, 0, RAMA_HALF + RAMA_RIDGE_H / 2);
    ridge.rotateZ(a);
    add(ridge, mats.hub);
  }

  // South: a low, broad boss, barely proud of the cap.
  add(wallG(RAMA_SOUTH_R, -RAMA_HALF - RAMA_SOUTH_H, -RAMA_HALF, 128), mats.hub);
  add(annulusAt(0, RAMA_SOUTH_R, -RAMA_HALF - RAMA_SOUTH_H, false, 128, 4), mats.cap);

  return group;
}

const qBasis = new THREE.Quaternion(), qSpin = new THREE.Quaternion(), mBasis = new THREE.Matrix4(), zAxis = new THREE.Vector3(0, 0, 1);
const vx = new THREE.Vector3(), vy = new THREE.Vector3(), vz = new THREE.Vector3();
/** Turn the model to Rama's attitude at time t: its fixed axis, and how far it has spun about it. */
export function spinRama(object: THREE.Object3D, def: BodyDef, t: number): void {
  const { ex, ey, ez } = visitorBasis(def);
  mBasis.makeBasis(vx.set(ex.x, ex.y, ex.z), vy.set(ey.x, ey.y, ey.z), vz.set(ez.x, ez.y, ez.z));
  qBasis.setFromRotationMatrix(mBasis);
  qSpin.setFromAxisAngle(zAxis, spinAngle(t));
  object.quaternion.copy(qBasis).multiply(qSpin);
}

// ---------------------------------------------------------------- inside

/** Length of the cavity's floor from the middle to each end, and half the length given to the ring sea's picture, m. */
const IN_HALF = RAMA_HALF - RAMA_CAP_WALL;
const SEA_HALF = 8000;
/** The floor's six strips round the circumference: land, light, land, light, land, light. */
const STRIP = TAU / 6;
const BAND = STRIP * RAMA_FLOOR;
/**
 * Brightness of the floor and of the troughs' glazing, as drawn (unlit). Both
 * stay under the bloom threshold (fx bloomThreshold 1.25), so neither floods
 * the view: the troughs read as long strips of bright overcast sky.
 */
const FLOOR_LIGHT = 0.82, GLASS = vec4(0.98, 0.96, 0.9, 1);
/** Repeats of the floor's fine detail layers, m. */
const FLOOR_GRAIN_M = 40, FLOOR_MOTTLE_M = 900;

/** A strip of the inner floor: angles a0..a0+da round the axis, z0..z1 along it; uv 0..1 across both, uv1 in metres (round, along). */
function floorG(a0: number, da: number, z0: number, z1: number, rows = 12): THREE.BufferGeometry {
  // CylinderGeometry's angle runs from +z toward +x; after turning its axis to z, angle 0 lies along -y.
  const g = new THREE.CylinderGeometry(RAMA_FLOOR, RAMA_FLOOR, z1 - z0, 48, rows, true, a0 + Math.PI / 2, da);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, (z0 + z1) / 2);
  const uvA = g.attributes.uv as THREE.BufferAttribute, m = new Float32Array(uvA.count * 2);
  for (let k = 0; k < uvA.count; k++) {
    m[2 * k] = uvA.getX(k) * da * RAMA_FLOOR;
    m[2 * k + 1] = z0 + uvA.getY(k) * (z1 - z0);
  }
  g.setAttribute('uv1', new THREE.BufferAttribute(m, 2));
  return g;
}
/** Remap a geometry's uvs: u into [u0, u1], v into [v0, v1] (the textures repeat mirrored outside 0..1). */
function remapUv(g: THREE.BufferGeometry, u0: number, u1: number, v0: number, v1: number): THREE.BufferGeometry {
  const uvA = g.attributes.uv as THREE.BufferAttribute;
  for (let k = 0; k < uvA.count; k++) uvA.setXY(k, u0 + uvA.getX(k) * (u1 - u0), v0 + uvA.getY(k) * (v1 - v0));
  uvA.needsUpdate = true;
  return g;
}

/**
 * Ground from a survey picture, unlit, with two tiling detail layers in metres
 * (uv1) so that close views keep a grain of their own and the large picture's
 * pixels do not show as smears.
 */
function floorMaterial(map: THREE.Texture, light: number): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
  const q = uv(1);
  const grain = texture(GRAIN(), q.div(FLOOR_GRAIN_M)).r;
  const fine = texture(GRAIN(), q.div(FLOOR_GRAIN_M / 7.3)).r;
  const mottle = texture(MOTTLE(), q.div(FLOOR_MOTTLE_M)).r;
  const detail = mix(float(0.86), float(1.14), grain).mul(mix(float(0.92), float(1.08), fine)).mul(mix(float(0.9), float(1.1), mottle));
  m.colorNode = vec4(texture(map, uv()).rgb.mul(detail).mul(light), 1);
  return m;
}

/**
 * A light trough: long glazing in a dark frame along both edges, a mullion
 * down the middle and transverse bars every 150 m, from uv1 (metres round, along).
 */
function troughMaterial(): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
  const q = uv(1);
  const across = q.x, along = q.y;
  const bars = lineCover(toGrid(along, 150), 4);
  const minor = lineCover(toGrid(along, 37.5), 1);
  const mullion = lineCover(abs(across.sub(BAND / 2)), 6).max(lineCover(abs(across.sub(BAND / 4)), 3)).max(lineCover(abs(across.sub((3 * BAND) / 4)), 3));
  // The frame: dark for 6% of the width at each edge, with a lit step inside it.
  const edge = clamp(abs(across.sub(BAND / 2)).sub(BAND * 0.44).div(BAND * 0.01), 0, 1);
  const frameTone = mix(float(1), float(0.22), edge);
  const glassTone = float(1).sub(bars.mul(0.8)).sub(minor.mul(0.25)).sub(mullion.mul(0.7));
  const shimmer = mix(float(0.93), float(1.04), texture(MOTTLE(), q.div(2500)).r);
  m.colorNode = GLASS.mul(clamp(glassTone, 0.12, 1).mul(frameTone).mul(shimmer));
  return m;
}

/**
 * One inner end cap: stepped terraces (a broad ring every ~2 km, each 120 m
 * nearer the middle than the one inside it), each with radial lines, and a dark
 * hub at the centre (the open passage at the north end, a closed boss at the south).
 */
function innerCap(inside: THREE.Group, north: boolean, mat: THREE.Material, dark: THREE.Material): void {
  const dir = north ? 1 : -1, faceUp = !north; // the face looks back into the cavity
  const hubR = north ? RAMA_OPENING : 1200;
  const edges = [hubR, ...RAMA_TERRACES, RAMA_FLOOR]; // the collision shape has the same steps (sim/rama.ts)
  const zOf = (k: number) => dir * (IN_HALF - k * RAMA_TERRACE_STEP);
  for (let k = 0; k < edges.length - 1; k++) {
    inside.add(new THREE.Mesh(annulusAt(edges[k], edges[k + 1], zOf(k), faceUp, 192, 4), mat));
    if (k > 0) {
      // The riser between this terrace and the one inside it.
      const za = zOf(k - 1), zb = zOf(k);
      inside.add(new THREE.Mesh(wallG(edges[k], Math.min(za, zb), Math.max(za, zb), 192), dark));
    }
  }
  // The dark hub at the centre.
  inside.add(new THREE.Mesh(annulusAt(0, hubR, dir * (IN_HALF + (north ? 1 : 0)), faceUp, 64, 2), dark));
}

/**
 * The inside, added to a model made by buildRama (once). Three land bands each
 * a sixth of the way round, with the ring sea across the middle of the length
 * (the field plain to the north of it, the strange plain to the south), and
 * between them three light troughs as wide. Unlit materials: the Sun does not
 * reach in here, and the troughs light everything (as drawn, not computed).
 */
export function buildRamaInterior(model: THREE.Object3D, base = '/'): THREE.Group {
  const old = model.getObjectByName('interior');
  if (old) return old as THREE.Group;
  const inside = new THREE.Group();
  inside.name = 'interior';
  const loader = new THREE.TextureLoader();
  const load = (name: string) => {
    const t = loader.load(`${base}textures/rama/${name}.jpg`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const north = floorMaterial(load('floor-north'), FLOOR_LIGHT), sea = floorMaterial(load('floor-sea'), FLOOR_LIGHT);
  const south = floorMaterial(load('floor-south'), FLOOR_LIGHT * 0.95);
  const trough = troughMaterial();

  // The plains: two pictures across each band (5.2 km each, 3.5 km along), repeated, mirrored, along the length.
  const tileW = BAND / 2, tileL = tileW * (1024 / 1536);
  const plain = IN_HALF - SEA_HALF;
  // The sea's picture at its own proportions: 1024 px over the 16 km sea segment, so 15.6 m a pixel both ways,
  // which takes 670 of its 1536 px across a band. The walled island in one band; open water and shores in the others.
  const seaSpan = BAND / ((2 * SEA_HALF) / 1024) / 1536;
  const seaU: [number, number][] = [[0.5 - seaSpan / 2, 0.5 + seaSpan / 2], [0.26 - seaSpan, 0.26], [0.74, 0.74 + seaSpan]];
  for (let k = 0; k < 3; k++) {
    const a = k * 2 * STRIP;
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => inside.add(new THREE.Mesh(g, m));
    mesh(remapUv(floorG(a, STRIP, SEA_HALF, IN_HALF, 16), 0, BAND / tileW, 0, plain / tileL), north);
    mesh(remapUv(floorG(a, STRIP, -SEA_HALF, SEA_HALF, 8), seaU[k][0], seaU[k][1], 0, 1), sea);
    mesh(remapUv(floorG(a, STRIP, -IN_HALF, -SEA_HALF, 16), 0, BAND / tileW, plain / tileL, 0), south);
    mesh(floorG(a + STRIP, STRIP, -IN_HALF, IN_HALF, 50), trough);
  }
  // The inner faces of the end caps: terraces, lines and a dark hub. Unlit, a little darker than the floor.
  const capIn = capMaterial(0x77736c, true, 10);
  const dark = new THREE.MeshBasicMaterial({ color: 0x1d1c1b, side: THREE.DoubleSide });
  innerCap(inside, true, capIn, dark);
  innerCap(inside, false, capIn, dark);
  model.add(inside);
  return inside;
}

/** The body-axes angle of the middle of the first land band (the one with the island), rad. */
export const FIRST_BAND_MID = STRIP / 2;
