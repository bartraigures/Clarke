// The rovers (src/sim/rover.ts ROVER_CLASSES; art/concepts/rover-concept.png),
// built in code on the shared hull kit. Working hardware, no livery.
//
// - Heavy rover ('heavy'): the concept's pressurised rover. A faceted cab in
//   white quilted insulation with framed windows, a machinery section behind
//   it (gold-foil boxes, gas bottles, pipes and cable runs, a radiator), a
//   pressurised drum at the back with a docking hatch ring on its aft face, a
//   tilted solar array on the roof, a high-gain dish on a mast, a camera mast,
//   lamp clusters front and back, and a manipulator arm at the right front.
// - Light rover ('rover'): the small one. A compact cab for two with a wrap
//   windscreen and two suitports on its back face over a little porch, an
//   open flatbed behind with a rack, sample crates, a bottle pack, batteries
//   and a radiator; a flat solar panel on the cab roof, a small dish mast,
//   a camera head and a short arm.
// Both stand on six open woven-wire wheels (chevron tread plates, hub and
// spokes seen through the weave) on articulated arms: an upper and a lower
// arm to an upright, and a damper up to a bracket on the chassis.
//
// Axes: +X forward, +Y left, +Z up; the origin is on the ground under her
// middle (where sim/rover.ts's r is). Each model is built in its own units:
// the class's metres over its modelScale (main.ts scales the model by
// modelScale), so both share the light rover's wheel layout in model units.
//
// poseRover turns and steers the wheels and moves each one on its arm to the
// ground under it; setRoverDetail switches the far model in for the near.
import * as THREE from 'three/webgpu';
import { abs, float, fract, fwidth, max, mix, smoothstep, step, uv, vec3, vec4 } from 'three/tsl';
import { releaseGeometryAfterUpload } from '../release';
import { bake, chamferBox, glass, glow, revolve, rodMesh, surface } from '../hullkit';
import { ROVER_CLASSES, type RoverClassId } from '../../sim/rover';

type F = THREE.Node<'float'>;

/** A class's figures in its model's own units (metres over modelScale), and where her arms pivot. */
interface Dims {
  length: number; width: number; wheelbase: number; track: number; wheelRadius: number; wheelWidth: number;
  clearance: number; travel: number; steerMax: number;
  /** The arms' pivots on the chassis: this far in from the wheel centres, and at this height. */
  pivotIn: number; pivotZ: number; arm: number;
}
const dimsCache = new Map<RoverClassId, Dims>();
function dims(cls: RoverClassId): Dims {
  let d = dimsCache.get(cls);
  if (d) return d;
  const c = ROVER_CLASSES[cls], k = c.modelScale;
  const wheelRadius = c.wheelRadius / k, track = c.track / k;
  const pivotIn = track * 0.245, pivotZ = wheelRadius + 0.4;
  d = {
    length: c.length / k, width: c.width / k, wheelbase: c.wheelbase / k, track, wheelRadius, wheelWidth: c.wheelWidth / k,
    clearance: c.clearance / k, travel: c.travel / k, steerMax: c.steerMax,
    pivotIn, pivotZ, arm: Math.hypot(pivotIn, pivotZ - wheelRadius),
  };
  dimsCache.set(cls, d);
  return d;
}

export interface RoverWheel { x: number; y: number; steer: number }
const layouts = new Map<RoverClassId, readonly RoverWheel[]>();
/** A class's wheels (x forward, y left, in model units), front left first, and which pairs steer (+1 front, -1 rear, 0 middle). */
export function roverWheels(cls: RoverClassId = 'rover'): readonly RoverWheel[] {
  let l = layouts.get(cls);
  if (l) return l;
  const d = dims(cls), x = d.wheelbase / 2, y = d.track / 2;
  l = [
    { x, y, steer: 1 }, { x, y: -y, steer: 1 },
    { x: 0, y, steer: 0 }, { x: 0, y: -y, steer: 0 },
    { x: -x, y, steer: -1 }, { x: -x, y: -y, steer: -1 },
  ];
  layouts.set(cls, l);
  return l;
}
/** The light rover's wheels (the heavy rover's are the same in her model's units). */
export const ROVER_WHEELS = roverWheels('rover');

// ---------------------------------------------------------------- materials

interface Kit {
  blanket: THREE.Material; white: THREE.Material; foil: THREE.Material; grey: THREE.Material; dark: THREE.Material;
  tank: THREE.Material; radiator: THREE.Material; solar: THREE.Material; glass: THREE.Material; lamp: THREE.Material;
  amber: THREE.Material; weave: THREE.Material; wheel: THREE.Material; far: THREE.Material;
}
let kit: Kit | null = null;
function materials(): Kit {
  return (kit ??= {
    // White beta-cloth over insulation: the foil's crinkle and taped seams read as a quilted blanket.
    blanket: surface({ name: 'rover-blanket', color: 0xe2dfd7, detail: 'foil', roughness: 0.78, metalness: 0, grime: 0.5, normalScale: 1.4 }),
    white: surface({ name: 'rover-white', color: 0xd9d6cf, detail: 'plating', roughness: 0.6, metalness: 0.05, wear: 0.3, grime: 0.55 }),
    foil: surface({ name: 'rover-foil', color: 0xc9a24a, detail: 'foil', roughness: 0.3, metalness: 1, grime: 0.25 }),
    grey: surface({ name: 'rover-grey', color: 0x9a9da2, detail: 'machinery', roughness: 0.45, metalness: 0.75, wear: 0.2, grime: 0.45 }),
    dark: surface({ name: 'rover-dark', color: 0x34363a, detail: 'machinery', roughness: 0.6, metalness: 0.45, wear: 0.25, grime: 0.4 }),
    tank: surface({ name: 'rover-tank', color: 0xc4c6c9, detail: 'machinery', roughness: 0.3, metalness: 0.85, grime: 0.35 }),
    radiator: surface({ name: 'rover-radiator', color: 0xb8bbbf, detail: 'radiator', roughness: 0.5, metalness: 0.3, grime: 0.3 }),
    solar: surface({ name: 'rover-solar', color: 0x1c2333, detail: 'tiles', roughness: 0.25, metalness: 0.5, grime: 0.35 }),
    glass: glass('rover-glass'),
    lamp: glow(0xfff1d8, 'rover-lamp'),
    amber: glow(0xffb347, 'rover-beacon'),
    weave: weaveMaterial(),
    wheel: surface({ name: 'rover-wheel', color: 0xaaa69e, detail: 'machinery', roughness: 0.45, metalness: 0.8, grime: 0.7 }),
    far: surface({ name: 'rover-far-wheel', color: 0x6e6b66, detail: 'machinery', roughness: 0.6, metalness: 0.6, grime: 0.5 }),
  });
}

/** Weave cells round the tyre and across it, the wires' half-width (of a cell), chevron plates round it and how deep their V is. */
const WEAVE_AROUND = 110, WEAVE_ACROSS = 8, WIRE = 0.11, CHEVRONS = 20, CHEVRON_V = 1.3;
/**
 * The tyre: woven wire seen through (cut by alpha test), with chevron tread
 * plates riveted over it. uv: u round the tyre, v across it. Far off, where
 * the weave would be finer than a pixel, the holes close into a solid dull
 * band instead of shimmering.
 */
function weaveMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.5, metalness: 0.8 });
  m.name = 'rover-weave';
  const t = uv();
  const ax = t.x.mul(WEAVE_AROUND), ac = t.y.mul(WEAVE_ACROSS);
  const wire = (s: F): F => {
    const dd = abs(fract(s.add(0.5)).sub(0.5));
    const fw = max(fwidth(s), float(1e-4));
    return float(1).sub(smoothstep(float(WIRE).sub(fw.mul(0.5)), float(WIRE).add(fw.mul(0.5)), dd));
  };
  const wires = max(wire(ax.add(ac)), wire(ax.sub(ac)));
  // Chevrons: bands round the tyre bent into a V across it, kept off the rims.
  const across = abs(t.y.sub(0.5));
  const plate = step(fract(t.x.mul(CHEVRONS).add(across.mul(CHEVRON_V))), float(0.3)).mul(step(across, float(0.43)));
  const rims = step(float(0.47), across);
  const cover = smoothstep(float(0.35), float(0.8), fwidth(ax));
  const solid = max(max(wires, plate), max(rims, cover));
  const wireCol = vec3(0.6, 0.58, 0.54), plateCol = vec3(0.4, 0.41, 0.42), fillCol = vec3(0.3, 0.29, 0.27);
  m.colorNode = vec4(mix(mix(wireCol, plateCol, plate), fillCol, cover.mul(float(1).sub(plate))), 1);
  m.opacityNode = solid;
  m.alphaTest = 0.5;
  m.userData.previewColor = 0x9a968e;
  return m;
}

// ---------------------------------------------------------------- shapes

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}
const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04) =>
  add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
const rod = (g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 8) => {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
};
/**
 * A body seen from the side as the convex outline `core` ([x, z]), as wide as
 * `width` (along y), every edge chamfered by `bevel` (the outline grows by
 * it): a faceted pressure cabin.
 */
function prism(core: [number, number][], width: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(core.map(([x, z]) => new THREE.Vector2(x, z)));
  const depth = Math.max(0.01, width - 2 * bevel);
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 1 });
  g.translate(0, 0, -depth / 2);
  g.rotateX(Math.PI / 2); // the outline's y up, the extrusion across her
  return g;
}
/** A gas bottle standing on its base at (x, y, z): radius r, height h, domed top. */
function bottle(g: THREE.Object3D, mat: THREE.Material, x: number, y: number, z: number, r: number, h: number, upright = true): THREE.Mesh {
  const m = add(g, revolve([[0, 0], [0, r], [h - r * 0.55, r], [h - r * 0.2, r * 0.7], [h, r * 0.3], [h, 0]], 12), mat, x, y, z);
  if (upright) m.rotation.y = -Math.PI / 2; // the revolve's +x up
  return m;
}
/** A window: a dark frame with a glass pane just proud of it, square to `normal`. */
function windowPane(g: THREE.Object3D, k: Kit, at: THREE.Vector3, normal: 'x' | 'y' | 'slope', w: number, h: number, s = 1) {
  const p = new THREE.Group();
  p.position.copy(at);
  if (normal === 'y') p.rotation.z = s * Math.PI / 2;
  if (normal === 'slope') p.rotation.y = -Math.PI / 4;
  box(p, k.dark, 0.06, w + 0.12, h + 0.12, 0, 0, 0, 0.025);
  box(p, k.glass, 0.04, w, h, 0.02, 0, 0, 0.02);
  g.add(p);
}
/** A lamp: dark housing with a lit lens facing +x (turned by `yaw`). */
function lamp(g: THREE.Object3D, k: Kit, x: number, y: number, z: number, w = 0.26, h = 0.16, yaw = 0) {
  const p = new THREE.Group();
  p.position.set(x, y, z);
  p.rotation.z = yaw;
  box(p, k.dark, 0.14, w + 0.08, h + 0.08, 0, 0, 0, 0.02);
  box(p, k.lamp, 0.02, w, h, 0.075, 0, 0, 0.005);
  g.add(p);
}

// ---------------------------------------------------------------- wheels and arms

/** One woven wheel about its own axle (along Y), centred on its origin: tyre, rims, spokes and hub. */
function makeWheel(k: Kit, d: Dims): THREE.Group {
  const g = new THREE.Group();
  const r = d.wheelRadius, w = d.wheelWidth;
  // The tyre: a crowned band of weave.
  const tyre = add(g, new THREE.LatheGeometry([
    new THREE.Vector2(r - 0.04, -w / 2), new THREE.Vector2(r, -w / 6), new THREE.Vector2(r, w / 6), new THREE.Vector2(r - 0.04, w / 2),
  ], 48), k.weave);
  tyre.userData.uv = 'keep';
  // Rims at both edges.
  for (const y of [-w / 2, w / 2]) add(g, new THREE.TorusGeometry(r - 0.045, 0.03, 4, 36), k.wheel, 0, y, 0).rotation.x = Math.PI / 2;
  // Spokes on both faces, from the hub out to the rims.
  for (const s of [-1, 1]) for (let i = 0; i < 8; i++) {
    const a = ((i + (s > 0 ? 0 : 0.5)) / 8) * Math.PI * 2;
    rod(g, k.wheel, V(0.17 * Math.cos(a), s * w * 0.3, 0.17 * Math.sin(a)), V((r - 0.06) * Math.cos(a), s * w * 0.47, (r - 0.06) * Math.sin(a)), 0.022, 4);
  }
  // The hub with its motor, and a cap on each face.
  const hub = add(g, revolve([[-w * 0.36, 0], [-w * 0.36, 0.12], [-w * 0.3, 0.2], [w * 0.3, 0.2], [w * 0.36, 0.12], [w * 0.36, 0]], 14), k.wheel);
  hub.rotation.z = Math.PI / 2;
  bake(g, 1);
  return g;
}

/**
 * One side's arms (side +1 left, -1 right) about their pivot (the origin): a
 * lower A-arm and an upper arm out to an upright beside the wheel, a stub
 * axle into the hub, and a damper up to the chassis. One mesh.
 */
function makeArms(k: Kit, d: Dims, side: number): THREE.Group {
  const g = new THREE.Group();
  const hub = V(0, side * d.pivotIn, d.wheelRadius - d.pivotZ);
  // The upright stands just inboard of the wheel's inner face.
  const f = (d.pivotIn - d.wheelWidth / 2 - 0.1) / d.pivotIn;
  const low = hub.clone().multiplyScalar(f), up = low.clone().add(V(0, 0, 0.42));
  for (const x of [-0.36, 0.36]) {
    rod(g, k.tank, V(x, 0, 0), low, 0.045, 6);
    rod(g, k.tank, V(x * 0.8, 0, 0.42), up, 0.035, 6);
  }
  box(g, k.tank, 0.18, 0.1, 0.6, low.x, low.y, (low.z + up.z) / 2, 0.02); // upright
  rod(g, k.tank, low.clone().add(V(0, 0, 0.12)), hub, 0.06, 8); // stub axle
  // Damper: body above, rod below, from a bracket on the chassis down to the lower arm.
  const top = V(0, -side * 0.05, 0.62), foot = low.clone().multiplyScalar(0.62), mid = top.clone().lerp(foot, 0.5);
  rod(g, k.tank, top, mid, 0.065, 8);
  rod(g, k.tank, mid, foot, 0.03, 6);
  bake(g, 1);
  return g;
}

/** The chassis both share: rails, cross members, the arms' brackets and damper towers, battery boxes, bumpers. */
function chassis(g: THREE.Group, k: Kit, d: Dims, cls: RoverClassId) {
  const L = d.length, zc = d.clearance + 0.22;
  for (const y of [0.85, -0.85]) box(g, k.grey, L - 1.0, 0.24, 0.44, -0.05, y, zc, 0.03);
  for (const w of roverWheels(cls)) {
    const s = Math.sign(w.y), py = w.y - s * d.pivotIn;
    box(g, k.grey, 0.95, Math.abs(py) - 0.85 + 0.12, 0.28, w.x, s * (0.85 + Math.abs(py)) / 2, d.pivotZ, 0.03); // pivot bracket
    box(g, k.dark, 0.9, 0.08, d.pivotZ + 0.72 - zc, w.x, py - s * 0.08, (zc + d.pivotZ + 0.72) / 2, 0.02); // damper tower
  }
  for (const x of [-3.6, -d.wheelbase / 2, 0, d.wheelbase / 2, 3.6]) box(g, k.grey, 0.2, 1.9, 0.26, x, 0, zc, 0.03);
  // Batteries slung between the rails, between the wheels.
  for (const x of [-1.55, 1.55]) {
    box(g, k.dark, 1.3, 1.4, 0.36, x, 0, d.clearance + 0.2, 0.04);
    for (const y of [-0.45, 0, 0.45]) box(g, k.grey, 1.32, 0.05, 0.38, x, y, d.clearance + 0.2, 0.01);
  }
  // Bumpers with tow eyes.
  for (const s of [1, -1]) {
    box(g, k.dark, 0.2, 2.3, 0.22, s * (L / 2 - 0.15), 0, zc + 0.2, 0.03);
    for (const y of [-0.7, 0.7]) add(g, new THREE.TorusGeometry(0.09, 0.03, 4, 10), k.grey, s * (L / 2 - 0.02), y, zc + 0.2).rotation.y = Math.PI / 2;
  }
}

/** The manipulator arm, folded at the right front: shoulder, upper arm, forearm, wrist and two-finger gripper. */
function manipulator(g: THREE.Group, k: Kit, sh: THREE.Vector3, size: number) {
  const el = sh.clone().add(V(0.8, -0.2, 0.45).multiplyScalar(size)), wr = el.clone().add(V(0.35, 0.15, -0.6).multiplyScalar(size));
  box(g, k.dark, 0.38 * size, 0.38 * size, 0.38 * size, sh.x, sh.y, sh.z, 0.04);
  rod(g, k.white, sh, el, 0.09 * size, 10);
  rod(g, k.white, el, wr, 0.07 * size, 10);
  add(g, new THREE.SphereGeometry(0.13 * size, 12, 8), k.dark, el.x, el.y, el.z);
  rod(g, k.dark, sh.clone().add(V(0.15, 0.12, 0.1).multiplyScalar(size)), el.clone().add(V(-0.1, 0.12, 0).multiplyScalar(size)), 0.02 * size, 4); // cable
  box(g, k.dark, 0.2 * size, 0.2 * size, 0.24 * size, wr.x, wr.y, wr.z - 0.05 * size, 0.02);
  for (const s of [1, -1]) {
    const a = V(wr.x, wr.y + s * 0.07 * size, wr.z - 0.16 * size);
    const b = a.clone().add(V(0.08, s * 0.08, -0.18).multiplyScalar(size));
    rod(g, k.grey, a, b, 0.022 * size, 4);
    rod(g, k.grey, b, b.clone().add(V(0.04, -s * 0.06, -0.12).multiplyScalar(size)), 0.02 * size, 4);
  }
}

/** A camera head on a mast: pan box, two lenses facing forward. */
function cameraMast(g: THREE.Group, k: Kit, x: number, y: number, z0: number, z1: number) {
  rod(g, k.grey, V(x, y, z0), V(x, y, z1), 0.05, 8);
  box(g, k.dark, 0.18, 0.18, 0.12, x, y, z1 + 0.02, 0.02);
  box(g, k.white, 0.28, 0.46, 0.24, x, y, z1 + 0.2, 0.03);
  for (const s of [-1, 1]) {
    add(g, new THREE.CylinderGeometry(0.06, 0.06, 0.08, 10), k.dark, x + 0.17, y + s * 0.13, z1 + 0.2).rotation.z = Math.PI / 2;
    box(g, k.glass, 0.02, 0.08, 0.08, x + 0.21, y + s * 0.13, z1 + 0.2, 0.01);
  }
}

/** A parabolic dish facing +x, rim radius r, with a feed on a tripod, as a group to aim. */
function dish(k: Kit, r: number): THREE.Group {
  const g = new THREE.Group();
  add(g, revolve([[0, 0.02], [0.04 * r, 0.35 * r], [0.16 * r, 0.7 * r], [0.3 * r, r], [0.32 * r, r]], 24, true), k.white); // the reflector's face
  add(g, revolve([[0.3 * r, r], [0.14 * r, 0.7 * r], [0.02 * r, 0.35 * r], [-0.05 * r, 0.15 * r], [-0.05 * r, 0]], 24, true), k.grey); // its back (just behind the face), and the boss
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    rod(g, k.grey, V(0.29 * r, 0.95 * r * Math.cos(a), 0.95 * r * Math.sin(a)), V(0.85 * r, 0, 0), 0.012, 4);
  }
  box(g, k.dark, 0.12 * r, 0.12 * r, 0.12 * r, 0.88 * r, 0, 0, 0.01);
  return g;
}

// ---------------------------------------------------------------- the heavy rover

function heavyBody(k: Kit, d: Dims): THREE.Group {
  const g = new THREE.Group();
  chassis(g, k, d, 'heavy');
  const zc = d.clearance + 0.44; // top of the rails
  // The tub over the rails, below the wheels' reach: machinery and tanks in a grey box.
  box(g, k.grey, 6.9, 2.5, 2.0 - zc, 0.55, 0, (zc + 2.0) / 2, 0.05);
  for (const s of [1, -1]) {
    for (const x of [-1.6, 1.6]) box(g, k.dark, 1.0, 0.06, 0.4, x, s * 1.26, 1.72, 0.01); // access panels
    rod(g, k.dark, V(-2.6, s * 1.27, 1.48), V(3.6, s * 1.27, 1.48), 0.03, 5); // cable run
  }

  // The cab: a faceted pressure hull, x 0.75 .. 4.2, in white blanket.
  const cab = add(g, prism([[0.97, 2.1], [3.6, 2.1], [3.98, 2.42], [3.98, 2.9], [3.5, 3.38], [0.97, 3.38]], 3.9, 0.22), k.blanket);
  cab.name = 'cab';
  // Front windows: two on the sloped face, two below them on the nose.
  for (const y of [0.5, -0.5]) {
    windowPane(g, k, V(3.9, y, 3.3), 'slope', 0.82, 0.46);
    windowPane(g, k, V(4.21, y, 2.68), 'x', 0.82, 0.4);
  }
  // Side windows (two a side) and a side hatch.
  for (const s of [1, -1]) {
    for (const x of [3.2, 2.3]) windowPane(g, k, V(x, s * 1.95, 2.95), 'y', 0.78, 0.52, s);
    box(g, k.white, 0.9, 0.06, 1.0, 1.35, s * 1.95, 2.6, 0.03);
    box(g, k.dark, 0.08, 0.08, 0.3, 1.0, s * 1.99, 2.6, 0.01); // handle
    rod(g, k.grey, V(1.0, s * 2.03, 2.15), V(3.7, s * 2.03, 2.15), 0.03, 6); // grab rail
  }
  // Blanket seams over the roof.
  for (const x of [1.6, 2.5, 3.2]) box(g, k.white, 0.05, 3.45, 0.04, x, 0, 3.6, 0.01);
  // Lamps: a cluster on the bumper corners, two on the cab's brow; a camera mast.
  for (const y of [-1.0, -0.65, 0.65, 1.0]) lamp(g, k, d.length / 2 - 0.04, y, d.clearance + 0.6);
  for (const y of [-1.0, 1.0]) lamp(g, k, -d.length / 2 + 0.04, y, d.clearance + 0.6, 0.2, 0.12, Math.PI);
  for (const y of [-1.3, 1.3]) lamp(g, k, 3.45, y, 3.72, 0.3, 0.18);
  for (const y of [-1.2, 1.2]) lamp(g, k, 4.2, y, 2.3, 0.22, 0.14);
  cameraMast(g, k, 3.0, -0.75, 3.6, 4.35);
  rod(g, k.grey, V(1.3, 0.9, 3.6), V(1.3, 0.9, 4.6), 0.02, 6); // whip aerial
  box(g, k.amber, 0.12, 0.12, 0.12, 1.3, 0.9, 4.65, 0.02); // beacon
  box(g, k.dark, 0.5, 0.36, 0.16, 1.4, -0.9, 3.68, 0.03); // air-lock vent box on the roof

  // The machinery section, x -2.95 .. 0.75: a grey core with gold-foil boxes, bottles, plumbing and a radiator.
  box(g, k.grey, 3.75, 3.1, 1.3, -1.1, 0, 2.6, 0.08);
  box(g, k.white, 3.8, 3.2, 0.1, -1.1, 0, 3.27, 0.03); // its roof deck
  for (const s of [1, -1]) {
    const y = s * 1.6;
    box(g, k.foil, 1.0, 0.42, 1.05, 0.15, y + s * 0.05, 2.6, 0.08); // avionics, wrapped
    for (let i = 0; i < 4; i++) {
      bottle(g, k.tank, -0.55 - i * 0.34, y + s * 0.12, 2.0, 0.15, 0.95);
      box(g, k.dark, 0.08, 0.08, 0.1, -0.55 - i * 0.34, y + s * 0.12, 3.0, 0.01); // valve
    }
    rod(g, k.grey, V(-1.75, y + s * 0.12, 2.25), V(-0.4, y + s * 0.12, 2.25), 0.025, 5); // strap
    rod(g, k.grey, V(-1.75, y + s * 0.12, 2.75), V(-0.4, y + s * 0.12, 2.75), 0.025, 5);
    // Plumbing: a manifold along the side, drops to the bottles, a cable run.
    rod(g, k.grey, V(-2.9, y + s * 0.02, 3.1), V(0.7, y + s * 0.02, 3.1), 0.035, 6);
    for (let i = 0; i < 4; i++) rod(g, k.grey, V(-0.55 - i * 0.34, y + s * 0.12, 2.98), V(-0.55 - i * 0.34, y + s * 0.02, 3.1), 0.018, 4);
    rod(g, k.dark, V(-2.9, y - s * 0.02, 2.02), V(0.7, y - s * 0.02, 2.02), 0.04, 6);
    if (s > 0) {
      // Radiator panel standing off the left side, rear half.
      box(g, k.radiator, 0.95, 0.05, 1.0, -2.4, y + 0.22, 2.6, 0.01);
      for (const z of [2.2, 3.0]) rod(g, k.grey, V(-2.4, y - 0.05, z), V(-2.4, y + 0.2, z), 0.025, 5);
    } else {
      box(g, k.white, 0.95, 0.4, 0.95, -2.4, y + s * 0.05, 2.55, 0.05); // equipment box
      box(g, k.foil, 0.9, 0.04, 0.6, -2.4, y + s * 0.27, 2.6, 0.01); // its foil patch
    }
  }

  // The pressurised drum at the back, its docking hatch ring facing aft.
  const R = 1.12, zd = 2.55;
  const drum = add(g, revolve([[-4.22, 0], [-4.22, R - 0.18], [-4.12, R - 0.04], [-3.95, R], [-3.05, R], [-2.92, R - 0.08], [-2.92, 0]], 28), k.blanket, 0, 0, zd);
  drum.name = 'drum';
  for (const x of [-3.7, -3.3]) add(g, new THREE.TorusGeometry(R + 0.01, 0.025, 4, 28), k.white, x, 0, zd).rotation.y = Math.PI / 2; // straps
  add(g, revolve([[-4.36, 0], [-4.36, 0.6], [-4.3, 0.66], [-4.22, 0.66], [-4.22, 0]], 24), k.white, 0, 0, zd); // hatch
  add(g, new THREE.TorusGeometry(0.76, 0.07, 6, 28), k.dark, -4.27, 0, zd).rotation.y = Math.PI / 2; // docking ring
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    box(g, k.grey, 0.08, 0.1, 0.1, -4.33, 0.86 * Math.cos(a), zd + 0.86 * Math.sin(a), 0.01); // latches
  }
  rod(g, k.grey, V(-4.4, -0.25, zd), V(-4.4, 0.25, zd), 0.025, 6); // hatch handle
  for (const y of [-0.12, 0.12]) rod(g, k.grey, V(-4.36, y, zd - 0.05), V(-4.4, y, zd - 0.05), 0.02, 4);
  box(g, k.dark, 0.5, 1.4, 0.1, -4.25, 0, 1.4, 0.02); // step under the hatch

  // The solar array on the roof, tilted on its frame.
  const arr = new THREE.Group();
  const AX = -1.0, AZ = 3.75, TILT = 0.08; // centre, and rise towards the front
  arr.position.set(AX, 0, AZ);
  arr.rotation.y = -TILT;
  box(arr, k.grey, 3.4, 3.1, 0.07, 0, 0, -0.06, 0.01);
  box(arr, k.solar, 3.3, 3.0, 0.04, 0, 0, 0, 0.005);
  for (const x of [-0.82, 0, 0.82]) box(arr, k.grey, 0.03, 3.0, 0.05, x, 0, 0.005, 0.005);
  box(arr, k.grey, 3.3, 0.03, 0.05, 0, 0, 0.005, 0.005);
  g.add(arr);
  const under = (x: number) => AZ + TILT * (x - AX) - 0.09;
  for (const [x, y] of [[-2.4, 1.2], [-2.4, -1.2], [0.4, 1.2], [0.4, -1.2]]) rod(g, k.grey, V(x, y, 3.3), V(x, y, under(x)), 0.04, 6);
  rod(g, k.grey, V(-2.4, 0, 3.3), V(0.4, 0, under(0.4)), 0.03, 6); // a brace

  // The high-gain dish on its mast, on top of the drum.
  rod(g, k.grey, V(-3.55, 0.55, zd + R - 0.1), V(-3.55, 0.55, 5.0), 0.07, 8);
  for (const z of [4.1, 4.75]) box(g, k.white, 0.32, 0.32, 0.22, -3.55, 0.55, z, 0.03); // drive boxes
  rod(g, k.grey, V(-3.55, 0.55, zd + R + 0.4), V(-3.1, 0.55, zd + R - 0.02), 0.03, 5); // stay
  const hg = dish(k, 0.62);
  hg.position.set(-3.55, 0.55, 5.15);
  hg.rotation.set(0, -0.75, 0.55);
  g.add(hg);

  manipulator(g, k, V(4.05, -1.25, d.clearance + 0.95), 1);
  bake(g, 1);
  return g;
}

// ---------------------------------------------------------------- the light rover

function lightBody(k: Kit, d: Dims): THREE.Group {
  const g = new THREE.Group();
  chassis(g, k, d, 'rover');
  const zc = d.clearance + 0.44;
  const deck = zc + 0.08;
  // The deck: a plate over the rails, the cab's base and the bed.
  box(g, k.grey, 7.8, 2.5, 0.12, -0.1, 0, zc + 0.02, 0.02);
  for (let x = -3.7; x < 0.6; x += 0.55) box(g, k.dark, 0.04, 2.48, 0.03, x, 0, deck, 0.005); // tie-down tracks
  box(g, k.grey, 2.9, 2.5, 1.95 - deck, 2.65, 0, (deck + 1.95) / 2, 0.05); // under the cab

  // The cab for two, x 1.2 .. 4.1: faceted, low, with a wrap windscreen.
  const cab = add(g, prism([[1.42, 2.12], [3.5, 2.12], [3.9, 2.4], [3.9, 2.62], [3.44, 3.08], [1.42, 3.08]], 3.3, 0.2), k.blanket);
  cab.name = 'cab';
  for (const y of [0.55, -0.55]) windowPane(g, k, V(3.82, y, 3.0), 'slope', 0.9, 0.42);
  for (const s of [1, -1]) {
    windowPane(g, k, V(3.0, s * 1.65, 2.72), 'y', 0.9, 0.46, s);
    rod(g, k.grey, V(1.5, s * 1.72, 2.2), V(3.4, s * 1.72, 2.2), 0.028, 6); // grab rail
  }
  for (const x of [2.0, 2.7]) box(g, k.white, 0.05, 3.1, 0.04, x, 0, 3.28, 0.01); // seams
  // Two suitports on the cab's back face, over a little porch with rails.
  for (const y of [0.55, -0.55]) {
    add(g, revolve([[1.16, 0], [1.16, 0.38], [1.2, 0.42], [1.24, 0.42], [1.24, 0]], 20), k.white, 0, y, 2.6);
    add(g, new THREE.TorusGeometry(0.44, 0.045, 5, 20), k.dark, 1.2, y, 2.6).rotation.y = Math.PI / 2;
    rod(g, k.grey, V(1.12, y - 0.18, 2.6), V(1.12, y + 0.18, 2.6), 0.02, 4);
  }
  box(g, k.dark, 0.8, 2.4, 0.06, 0.8, 0, deck + 0.04, 0.01); // porch grating
  for (const s of [1, -1]) {
    rod(g, k.grey, V(0.4, s * 1.2, deck), V(0.4, s * 1.2, deck + 1.0), 0.03, 6);
    rod(g, k.grey, V(0.4, s * 1.2, deck + 1.0), V(1.2, s * 1.2, deck + 1.0), 0.03, 6);
  }
  // Roof: a flat solar panel, two brow lamps and a camera head.
  box(g, k.grey, 2.3, 2.9, 0.06, 2.2, 0, 3.42, 0.01);
  box(g, k.solar, 2.2, 2.8, 0.04, 2.2, 0, 3.47, 0.005);
  box(g, k.grey, 0.03, 2.8, 0.05, 2.2, 0, 3.475, 0.005);
  for (const [x, y] of [[1.3, 1.2], [1.3, -1.2], [3.1, 1.2], [3.1, -1.2]]) rod(g, k.grey, V(x, y, 3.22), V(x, y, 3.4), 0.03, 6);
  for (const y of [-1.15, 1.15]) lamp(g, k, 3.5, y, 3.3, 0.26, 0.12);
  cameraMast(g, k, 3.55, 0.3, 3.2, 3.7);
  // Nose lamps.
  for (const y of [-1.0, -0.65, 0.65, 1.0]) lamp(g, k, d.length / 2 - 0.04, y, d.clearance + 0.6, 0.22, 0.14);
  for (const y of [-1.25, 1.25]) lamp(g, k, 4.1, y, 2.5, 0.2, 0.12);

  // The dish mast behind the cab, left.
  rod(g, k.grey, V(0.55, 1.0, deck), V(0.55, 1.0, 4.2), 0.05, 8);
  box(g, k.white, 0.26, 0.26, 0.2, 0.55, 1.0, 3.9, 0.03);
  const sd = dish(k, 0.38);
  sd.position.set(0.55, 1.0, 4.32);
  sd.rotation.set(0, -0.8, 0.6);
  g.add(sd);

  // The bed, x -4.0 .. 0.4: rails, crates, a bottle pack, a fuel-cell box and a radiator.
  for (const s of [1, -1]) {
    for (const x of [-3.9, -2.5, -1.1, 0.25]) rod(g, k.grey, V(x, s * 1.22, deck), V(x, s * 1.22, deck + 0.55), 0.03, 6);
    rod(g, k.grey, V(-3.9, s * 1.22, deck + 0.55), V(0.25, s * 1.22, deck + 0.55), 0.03, 6);
  }
  box(g, k.white, 0.85, 0.7, 0.7, -0.4, 0.45, deck + 0.35, 0.04); // sample crates, clear of the damper towers
  box(g, k.white, 0.85, 0.7, 0.55, -0.4, -0.45, deck + 0.28, 0.04);
  box(g, k.dark, 0.06, 0.72, 0.06, -0.4, 0.45, deck + 0.5, 0.01); // strap
  box(g, k.foil, 1.3, 1.6, 0.8, -1.7, 0.2, deck + 0.4, 0.08); // fuel cells, wrapped
  box(g, k.grey, 0.4, 0.5, 0.25, -1.7, -0.95, deck + 0.13, 0.03);
  for (let i = 0; i < 3; i++) {
    bottle(g, k.tank, -3.2 + i * 0.3, -0.75, deck, 0.13, 0.85);
    box(g, k.dark, 0.07, 0.07, 0.08, -3.2 + i * 0.3, -0.75, deck + 0.89, 0.01);
  }
  rod(g, k.grey, V(-3.35, -0.75, deck + 0.6), V(-2.45, -0.75, deck + 0.6), 0.02, 4);
  rod(g, k.grey, V(-2.6, -0.75, deck + 0.85), V(-1.75, -0.6, deck + 0.3), 0.02, 4); // feed to the fuel cells
  // Radiator, upright across the back of the bed, on two posts.
  box(g, k.radiator, 0.05, 1.6, 0.9, -3.75, 0.55, deck + 0.9, 0.01);
  for (const y of [-0.15, 1.25]) rod(g, k.grey, V(-3.75, y, deck), V(-3.75, y, deck + 1.35), 0.03, 6);
  rod(g, k.dark, V(-3.7, 0.55, deck + 0.4), V(-1.8, 0.55, deck + 0.4), 0.03, 5);
  // Rear lamps and a beacon post.
  for (const y of [-0.95, 0.95]) lamp(g, k, -d.length / 2 + 0.04, y, d.clearance + 0.6, 0.2, 0.12, Math.PI);
  rod(g, k.grey, V(-3.9, -1.1, deck + 0.55), V(-3.9, -1.1, deck + 1.4), 0.025, 6);
  box(g, k.amber, 0.12, 0.12, 0.12, -3.9, -1.1, deck + 1.46, 0.02);

  manipulator(g, k, V(3.95, -1.15, d.clearance + 0.9), 0.8);
  bake(g, 1);
  return g;
}

/** A few boxes and six drums, for far off. */
function makeFar(k: Kit, d: Dims, cls: RoverClassId): THREE.Group {
  const g = new THREE.Group();
  box(g, k.grey, d.length - 0.6, 2.4, 1.0, 0, 0, d.clearance + 0.5, 0.1);
  if (cls === 'heavy') {
    box(g, k.blanket, 3.4, 3.9, 1.7, 2.5, 0, 2.75, 0.3);
    box(g, k.grey, 3.8, 3.2, 1.3, -1.1, 0, 2.6, 0.1);
    add(g, revolve([[-4.22, 0], [-4.22, 1.0], [-4.0, 1.12], [-2.92, 1.12], [-2.92, 0]], 10), k.blanket, 0, 0, 2.55);
    box(g, k.solar, 3.6, 3.0, 0.05, -1.1, 0, 3.75, 0.01);
  } else {
    box(g, k.blanket, 2.9, 3.3, 1.35, 2.65, 0, 2.6, 0.25);
    box(g, k.foil, 1.3, 1.6, 0.8, -1.7, 0.2, 1.8, 0.08);
    box(g, k.solar, 2.2, 2.8, 0.05, 2.2, 0, 3.45, 0.01);
  }
  for (const w of roverWheels(cls)) add(g, new THREE.CylinderGeometry(d.wheelRadius, d.wheelRadius, d.wheelWidth, 12), k.far, w.x, w.y, d.wheelRadius);
  bake(g, 1);
  return g;
}

const templates = new Map<RoverClassId, THREE.Group>();

function makeRover(cls: RoverClassId): THREE.Group {
  const k = materials(), d = dims(cls);
  const root = new THREE.Group();
  root.name = 'rover';
  root.userData.cls = cls;
  const near = new THREE.Group();
  near.name = 'near';
  near.add(cls === 'heavy' ? heavyBody(k, d) : lightBody(k, d));
  const wheel = makeWheel(k, d);
  const arms = new Map([1, -1].map((s) => [s, makeArms(k, d, s)]));
  roverWheels(cls).forEach((w, i) => {
    const side = Math.sign(w.y);
    // The arms turn about x at their pivot on the chassis: the hub rides up and down.
    const pivot = new THREE.Group();
    pivot.name = `arm${i}`;
    pivot.position.set(w.x, w.y - side * d.pivotIn, d.pivotZ);
    for (const m of arms.get(side)!.children) pivot.add(m.clone());
    near.add(pivot);
    // The wheel: a steer group at the hub, and inside it the spinning wheel.
    const steer = new THREE.Group();
    steer.name = `wheel${i}`;
    steer.position.set(w.x, w.y, d.wheelRadius);
    const spin = wheel.clone();
    spin.name = 'spin';
    steer.add(spin);
    near.add(steer);
  });
  root.add(near);
  const far = makeFar(k, d, cls);
  far.name = 'far';
  far.visible = false;
  root.add(far);
  return root;
}

/** A rover of class `cls` in her model's units (scale it by the class's modelScale), +X forward, +Z up, origin on the ground under her middle. */
export function buildRover(cls: RoverClassId = 'rover'): THREE.Group {
  let t = templates.get(cls);
  if (!t) templates.set(cls, (t = releaseGeometryAfterUpload(makeRover(cls))));
  return t.clone();
}
/** The class a model from buildRover was built for. */
export const roverModelClass = (model: THREE.Object3D): RoverClassId => (model.userData.cls as RoverClassId | undefined) ?? 'rover';

/** How she stands now: wheel steering (-1..1 of full lock, right positive), wheel turn (rad), each wheel's rise over her standing height (model units, roverWheels order). */
export interface RoverPose {
  steer: number;
  spin: number;
  rise: readonly number[];
}

/** Turn and steer her wheels, and move each on its arm (rise clamped to the suspension's travel). */
export function poseRover(model: THREE.Object3D, p: RoverPose): void {
  const near = model.getObjectByName('near');
  if (!near || !near.visible) return;
  const cls = roverModelClass(model), d = dims(cls);
  const steer = p.steer * d.steerMax;
  roverWheels(cls).forEach((w, i) => {
    const side = Math.sign(w.y);
    const rise = Math.max(-d.travel, Math.min(d.travel, p.rise[i] ?? 0));
    const hubZ = d.wheelRadius + rise;
    // The arm keeps its length: its outboard reach shortens a little as it swings.
    const dz = hubZ - d.pivotZ, out = Math.sqrt(Math.max(0, d.arm * d.arm - dz * dz));
    const arm = near.getObjectByName(`arm${i}`);
    if (arm) arm.rotation.x = side * (Math.atan2(dz, out) - Math.atan2(d.wheelRadius - d.pivotZ, d.pivotIn));
    const wheel = near.getObjectByName(`wheel${i}`);
    if (!wheel) return;
    wheel.position.set(w.x, w.y - side * (d.pivotIn - out), hubZ);
    wheel.rotation.z = -w.steer * steer; // right steer (heading clockwise from above) is a turn about -z
    const spin = wheel.getObjectByName('spin');
    if (spin) spin.rotation.y = p.spin;
  });
}

/** Near (full) or far (a few boxes) model by the camera's distance, m. */
export function setRoverDetail(model: THREE.Object3D, distance: number): void {
  const nearOn = distance < 600;
  const near = model.getObjectByName('near'), far = model.getObjectByName('far');
  if (near) near.visible = nearOn;
  if (far) far.visible = !nearOn;
}
