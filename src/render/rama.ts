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
import { abs, atan, clamp, float, fract, fwidth, length, mix, positionLocal, texture, uv, vec2, vec4 } from 'three/tsl';
import { fbm, rng } from './hullkit';
import {
  RAMA_CAP_WALL, RAMA_COLLAR_H, RAMA_COLLAR_R, RAMA_DOME_A0, RAMA_DOME_R, RAMA_DOME_RHO, RAMA_FLOOR, RAMA_HALF, RAMA_HUB_H, RAMA_HUB_R, RAMA_HULL, RAMA_LENGTH,
  RAMA_OPENING, RAMA_RIDGE_H, RAMA_RIDGE_W, RAMA_SOUTH_H, RAMA_SOUTH_R, spinAngle, visitorBasis,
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

/** The hull's long side: uv runs round (x) and along (y) the cylinder. */
function hullMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.86, metalness: 0 });
  const s = uv().x.mul(CIRC), z = uv().y.mul(RAMA_LENGTH);
  const mottle = texture(MOTTLE(), vec2(s.div(MOTTLE_M), z.div(MOTTLE_M))).r;
  const grain = texture(GRAIN(), vec2(s.div(GRAIN_M), z.div(GRAIN_M))).r;
  const ring = lineCover(toGrid(z, RING_STEP), 1.5);
  const lengthwise = lineCover(toGrid(s, CIRC / LENGTH_SEAMS), 1.2);
  const seam = ring.max(lengthwise);
  const tone = mix(float(0.84), float(1.14), mottle).mul(mix(float(0.93), float(1.07), grain)).mul(float(1).sub(seam.mul(0.35)));
  m.colorNode = grey(0x8c8a86).mul(tone);
  m.roughnessNode = float(0.86).add(grain.sub(0.5).mul(0.1));
  return m;
}

/** The end caps (and the inside faces of them): fine radial lines every 10 degrees, rings every 2 km, from the model's own x, y. */
function capMaterial(base: number, unlit = false): THREE.MeshStandardNodeMaterial | THREE.MeshBasicNodeMaterial {
  const m = unlit ? new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }) : new THREE.MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0 });
  const p = positionLocal;
  const rho = length(vec2(p.x, p.y));
  const step = TAU / 36;
  const ang = atan(p.y, p.x);
  const radial = lineCover(abs(fract(ang.div(step).add(0.5)).sub(0.5)).mul(step).mul(rho), 1.2);
  const rings = lineCover(toGrid(rho, 2000), 1.5);
  const mottle = texture(MOTTLE(), vec2(p.x.div(MOTTLE_M), p.y.div(MOTTLE_M))).r;
  const grain = texture(GRAIN(), vec2(p.x.div(GRAIN_M), p.y.div(GRAIN_M))).r;
  const tone = mix(float(0.86), float(1.12), mottle).mul(mix(float(0.93), float(1.07), grain)).mul(float(1).sub(radial.max(rings).mul(0.3)));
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

/** Length of the cavity's floor from the middle to each end, and half the width of the ring sea's picture, m. */
const IN_HALF = RAMA_HALF - RAMA_CAP_WALL;
const SEA_HALF = 9500;
/** The floor's six strips round the circumference: land, light, land, light, land, light. */
const STRIP = TAU / 6;

/** A strip of the inner floor: angles a0..a0+da round the axis, z0..z1 along it; uv 0..1 across both. */
function floorG(a0: number, da: number, z0: number, z1: number, rows = 12): THREE.BufferGeometry {
  // CylinderGeometry's angle runs from +z toward +x; after turning its axis to z, angle 0 lies along -y.
  const g = new THREE.CylinderGeometry(RAMA_FLOOR, RAMA_FLOOR, z1 - z0, 48, rows, true, a0 + Math.PI / 2, da);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, (z0 + z1) / 2);
  return g;
}
/** Remap a geometry's uvs: u into [u0, u1], v times vRep (for a mirrored repeat along the length). */
function remapUv(g: THREE.BufferGeometry, u0: number, u1: number, vRep: number, flipV = false): THREE.BufferGeometry {
  const uvA = g.attributes.uv as THREE.BufferAttribute;
  for (let k = 0; k < uvA.count; k++) {
    const v = flipV ? 1 - uvA.getY(k) : uvA.getY(k);
    uvA.setXY(k, u0 + uvA.getX(k) * (u1 - u0), v * vRep);
  }
  uvA.needsUpdate = true;
  return g;
}

/** Glass panels in their frames, for the light troughs: bright panes, darker bars. */
const TROUGH = lazy(() => {
  const w = 64, h = 256, data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const bar = y % 32 < 3 || x < 3 || x >= w - 3 || Math.abs(x - w / 2) < 1;
      const v = bar ? 60 : 255 - ((x * 7 + y * 3) % 11);
      const k = (y * w + x) * 4;
      data[k] = v; data[k + 1] = Math.round(v * 0.97); data[k + 2] = Math.round(v * 0.9); data[k + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
});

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
  const floor = (name: string, light: number) =>
    new THREE.MeshBasicMaterial({ map: load(name), color: new THREE.Color(light, light, light), side: THREE.BackSide });
  const north = floor('floor-north', 0.95), sea = floor('floor-sea', 0.95), south = floor('floor-south', 0.9);
  const trough = new THREE.MeshBasicMaterial({ map: TROUGH(), color: new THREE.Color(6, 5.8, 5.2), side: THREE.BackSide });

  // A picture spans one band across (10.5 km) and two-thirds of that along; the sea's spans the sea and both shores (19 km).
  const band = STRIP * RAMA_FLOOR, tileLong = band * (1024 / 1536);
  const plain = IN_HALF - SEA_HALF;
  // Where across the sea picture each band looks: the walled island in one band only, open water and shores in the others.
  const seaU: [number, number][] = [[0.22, 0.78], [0, 0.27], [0.73, 1]];
  for (let k = 0; k < 3; k++) {
    const a = k * 2 * STRIP;
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => inside.add(new THREE.Mesh(g, m));
    mesh(remapUv(floorG(a, STRIP, SEA_HALF, IN_HALF), 0, 1, plain / tileLong, true), north);
    mesh(remapUv(floorG(a, STRIP, -SEA_HALF, SEA_HALF, 8), seaU[k][0], seaU[k][1], 1), sea);
    mesh(remapUv(floorG(a, STRIP, -IN_HALF, -SEA_HALF), 0, 1, plain / tileLong), south);
    // The light trough beside it, panes every ~250 m along.
    mesh(remapUv(floorG(a + STRIP, STRIP, -IN_HALF, IN_HALF, 50), 0, 1, (2 * IN_HALF) / 2000), trough);
  }
  // The inner faces of the end caps, dim (lit only by the troughs' spill).
  const capIn = capMaterial(0x4a4844, true);
  inside.add(new THREE.Mesh(annulusAt(RAMA_OPENING, RAMA_FLOOR, IN_HALF, false, 192, 16), capIn));
  inside.add(new THREE.Mesh(annulusAt(0, RAMA_FLOOR, -IN_HALF, true, 192, 16), capIn));
  model.add(inside);
  return inside;
}

/** The body-axes angle of the middle of the first land band (the one with the island), rad. */
export const FIRST_BAND_MID = STRIP / 2;
