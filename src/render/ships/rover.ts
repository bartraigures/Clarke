// The rover (src/sim/rover.ts ROVER_CLASSES.rover; art/concepts/rover-concept.png):
// a pressurised six-wheeler for two, built in code on the shared hull kit.
// Working hardware, no livery: a white cab with a wide front window band
// and lamps, a long machinery body behind it wrapped in gold foil with
// gas bottles, boxes and a radiator panel, the round suitport hatch on
// the back face, a roof of solar panels, a mast with a dish, a camera mast
// on the cab, a manipulator arm at the right front; six wire-mesh wheels
// on independent arms, the front and rear pairs steering.
//
// Axes: +X forward, +Y left, +Z up; the origin is on the ground under her
// middle (where sim/rover.ts's r is). In metres (scale 1).
//
// poseRover turns and steers the wheels and moves each one on its arm to the
// ground under it; setRoverDetail switches the far model in for the near.
import * as THREE from 'three/webgpu';
import { releaseGeometryAfterUpload } from '../release';
import { bake, chamferBox, glass, glow, revolve, rodMesh, surface } from '../hullkit';
import { ROVER_CLASSES } from '../../sim/rover';

const C = ROVER_CLASSES.rover;
/** The wheels' places (x forward, y left), front left first, and which pairs steer (+1 front, -1 rear, 0 middle). */
export const ROVER_WHEELS: readonly { x: number; y: number; steer: number }[] = [
  { x: C.wheelbase / 2, y: C.track / 2, steer: 1 }, { x: C.wheelbase / 2, y: -C.track / 2, steer: 1 },
  { x: 0, y: C.track / 2, steer: 0 }, { x: 0, y: -C.track / 2, steer: 0 },
  { x: -C.wheelbase / 2, y: C.track / 2, steer: -1 }, { x: -C.wheelbase / 2, y: -C.track / 2, steer: -1 },
];
/** The arms' pivots on the chassis: this far in from the wheel centres, and at this height, m. */
const PIVOT_IN = 0.95, PIVOT_Z = 1.15;
const ARM = Math.hypot(PIVOT_IN, PIVOT_Z - C.wheelRadius);

interface Kit {
  white: THREE.Material; foil: THREE.Material; grey: THREE.Material; dark: THREE.Material; tank: THREE.Material;
  radiator: THREE.Material; solar: THREE.Material; mesh: THREE.Material; glass: THREE.Material; lamp: THREE.Material;
  amber: THREE.Material; dish: THREE.Material;
}
let kit: Kit | null = null;
function materials(): Kit {
  return (kit ??= {
    white: surface({ name: 'rover-white', color: 0xdedbd3, detail: 'plating', roughness: 0.6, metalness: 0.05, wear: 0.25, grime: 0.55 }),
    foil: surface({ name: 'rover-foil', color: 0xc9a24a, detail: 'foil', roughness: 0.3, metalness: 1, grime: 0.25 }),
    grey: surface({ name: 'rover-grey', color: 0x9a9da2, detail: 'machinery', roughness: 0.45, metalness: 0.75, wear: 0.2, grime: 0.45 }),
    dark: surface({ name: 'rover-dark', color: 0x34363a, detail: 'machinery', roughness: 0.6, metalness: 0.45, wear: 0.25, grime: 0.4 }),
    tank: surface({ name: 'rover-tank', color: 0xc4c6c9, detail: 'machinery', roughness: 0.3, metalness: 0.85, grime: 0.35 }),
    radiator: surface({ name: 'rover-radiator', color: 0xb8bbbf, detail: 'radiator', roughness: 0.5, metalness: 0.3, grime: 0.3 }),
    solar: surface({ name: 'rover-solar', color: 0x1c2333, detail: 'tiles', roughness: 0.25, metalness: 0.5, grime: 0.35 }),
    mesh: surface({ name: 'rover-wheel', color: 0xa9a49a, detail: 'machinery', roughness: 0.55, metalness: 0.8, grime: 0.7 }),
    glass: glass('rover-glass'),
    lamp: glow(0xfff1d8, 'rover-lamp'),
    amber: glow(0xffb347, 'rover-beacon'),
    dish: surface({ name: 'rover-dish', color: 0xe6e4de, detail: 'plating', roughness: 0.7, metalness: 0.05, grime: 0.3 }),
  });
}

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

/** One wire-mesh wheel about its own axle (along Y), centred on its origin: hub, spokes, rims, tread bars and chevrons. */
function makeWheel(k: Kit): THREE.Group {
  const g = new THREE.Group();
  const r = C.wheelRadius, w = C.wheelWidth;
  // Hub and its motor.
  const hub = add(g, revolve([[-w * 0.35, 0], [-w * 0.35, 0.2], [w * 0.35, 0.2], [w * 0.35, 0]], 16), k.dark);
  hub.rotation.z = Math.PI / 2;
  // Two rims and a middle hoop.
  for (const y of [-w / 2, 0, w / 2]) {
    const rim = add(g, new THREE.TorusGeometry(r - 0.02, y === 0 ? 0.015 : 0.03, 5, 40), k.mesh, 0, y, 0);
    rim.rotation.x = Math.PI / 2;
  }
  // Spokes on both faces.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    for (const y of [-w * 0.45, w * 0.45]) rod(g, k.grey, V(0.18 * Math.cos(a), y * 0.7, 0.18 * Math.sin(a)), V((r - 0.04) * Math.cos(a), y, (r - 0.04) * Math.sin(a)), 0.018, 4);
  }
  // The tread: bars across, and chevrons (two bars in a V) between them.
  const n = 28;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 0.5) / n) * Math.PI * 2;
    rod(g, k.mesh, V(r * Math.cos(a), -w / 2, r * Math.sin(a)), V(r * Math.cos(a), w / 2, r * Math.sin(a)), 0.012, 3);
    const tip = V((r + 0.02) * Math.cos(b), 0, (r + 0.02) * Math.sin(b));
    rod(g, k.dark, V(r * Math.cos(a), -w / 2, r * Math.sin(a)), tip, 0.014, 3);
    rod(g, k.dark, V(r * Math.cos(a), w / 2, r * Math.sin(a)), tip, 0.014, 3);
  }
  bake(g, 1);
  return g;
}

/** The body (everything but the wheels and their arms), baked into a few meshes. */
function makeBody(k: Kit): THREE.Group {
  const g = new THREE.Group();
  const L = C.length;
  // Chassis rails and cross members, belly at the clearance.
  const zc = C.clearance + 0.25;
  for (const y of [0.85, -0.85]) box(g, k.grey, L - 0.6, 0.25, 0.4, 0, y, zc, 0.03);
  for (const x of [-3.4, -1.6, 0, 1.6, 3.4]) box(g, k.grey, 0.22, 1.95, 0.3, x, 0, zc, 0.03);
  box(g, k.dark, L - 1.2, 2.0, 0.18, -0.1, 0, zc + 0.25, 0.03); // deck plate

  // The cab: white, x 0.6 .. 4.1, a pressure hull with sloped nose and a window band.
  const cab = box(g, k.white, 3.3, 3.2, 2.1, 2.35, 0, 2.45, 0.45);
  cab.name = 'cab';
  // Window band round the nose and the front corners.
  box(g, k.glass, 0.12, 2.5, 0.7, 4.02, 0, 2.7, 0.03);
  for (const s of [1, -1]) {
    const side = box(g, k.glass, 1.5, 0.08, 0.62, 3.0, s * 1.61, 2.75, 0.03);
    side.rotation.z = 0;
  }
  // Insulation blanket seams and a grab rail on the cab.
  for (const x of [1.3, 2.4, 3.4]) box(g, k.grey, 0.06, 3.24, 0.06, x, 0, 3.52, 0.01);
  for (const s of [1, -1]) rod(g, k.grey, V(1.0, s * 1.66, 2.0), V(3.6, s * 1.66, 2.0), 0.03, 6);
  // Lamps: a bar across the nose under the windows, and two roof lamps.
  for (const y of [-1.1, -0.4, 0.4, 1.1]) {
    box(g, k.dark, 0.12, 0.36, 0.2, 4.04, y, 1.95, 0.02);
    box(g, k.lamp, 0.02, 0.28, 0.13, 4.11, y, 1.95, 0.005);
  }
  for (const y of [-1.2, 1.2]) {
    box(g, k.dark, 0.3, 0.3, 0.2, 3.7, y, 3.6, 0.02);
    box(g, k.lamp, 0.02, 0.24, 0.14, 3.86, y, 3.6, 0.005);
  }
  // Camera mast on the cab roof.
  rod(g, k.grey, V(3.2, -0.6, 3.5), V(3.2, -0.6, 4.3), 0.05, 8);
  box(g, k.white, 0.25, 0.4, 0.22, 3.2, -0.6, 4.4, 0.03);
  for (const y of [-0.72, -0.48]) box(g, k.glass, 0.04, 0.1, 0.1, 3.33, y, 4.42, 0.01);

  // The machinery body behind the cab: x -4.0 .. 0.6, foil-wrapped boxes on the deck.
  box(g, k.foil, 4.4, 2.9, 1.5, -1.7, 0, 2.2, 0.12);
  box(g, k.white, 4.5, 3.0, 0.12, -1.7, 0, 2.98, 0.03); // the roof deck
  // Equipment boxes and gas bottles along the sides.
  for (const s of [1, -1]) {
    box(g, k.grey, 1.3, 0.35, 0.9, -0.3, s * 1.62, 2.0, 0.05);
    box(g, k.white, 0.9, 0.3, 0.7, -2.4, s * 1.6, 1.85, 0.05);
    for (let i = 0; i < 4; i++) {
      const b = add(g, new THREE.CylinderGeometry(0.16, 0.16, 0.9, 12), k.tank, -1.2 + i * 0.36, s * 1.62, 1.95);
      b.rotation.x = 0;
      add(g, new THREE.SphereGeometry(0.16, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), k.tank, -1.2 + i * 0.36, s * 1.62, 2.4);
    }
    // Plumbing along the side.
    rod(g, k.grey, V(-3.6, s * 1.5, 1.45), V(0.4, s * 1.5, 1.45), 0.035, 6);
  }
  // The radiator: a vertical panel on the left of the machinery body, standing off it.
  box(g, k.radiator, 2.4, 0.06, 1.0, -1.9, 1.78, 2.35, 0.01);
  for (const x of [-3.0, -0.8]) rod(g, k.grey, V(x, 1.5, 2.35), V(x, 1.76, 2.35), 0.03, 6);

  // The back: a pressurised drum with the suitport hatch, round, on the rear face.
  const drum = add(g, revolve([[-4.3, 0], [-4.3, 1.05], [-4.2, 1.12], [-3.8, 1.15], [-3.8, 0]], 32), k.white, 0, 0, 2.2);
  drum.name = 'drum';
  add(g, revolve([[-4.36, 0], [-4.36, 0.75], [-4.3, 0.8], [-4.3, 0]], 32), k.grey, 0, 0, 2.2); // hatch
  add(g, new THREE.TorusGeometry(0.82, 0.05, 6, 32), k.dark, -4.34, 0, 2.2).rotation.y = Math.PI / 2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    box(g, k.dark, 0.06, 0.12, 0.12, -4.38, 0.9 * Math.cos(a), 2.2 + 0.9 * Math.sin(a), 0.01); // latches
  }
  box(g, k.dark, 0.5, 1.6, 0.12, -4.35, 0, 0.98, 0.02); // step under the hatch

  // Solar panels on the roof: two wings on a low frame, 9 m^2.
  for (const [x, w] of [[-1.7, 4.2], [1.9, 2.0]] as const) {
    const z = x < 0 ? 3.18 : 3.62;
    box(g, k.grey, w + 0.1, 2.35, 0.06, x, 0, z - 0.06, 0.01);
    box(g, k.solar, w, 2.25, 0.03, x, 0, z, 0.005);
    for (const y of [-0.8, 0.8]) rod(g, k.grey, V(x, y, z - 0.08), V(x, y, x < 0 ? 3.04 : 3.5), 0.03, 6);
  }
  // The mast and its dish, at the back left.
  rod(g, k.grey, V(-3.3, 1.0, 3.0), V(-3.3, 1.0, 5.4), 0.07, 8);
  box(g, k.white, 0.35, 0.35, 0.3, -3.3, 1.0, 4.6, 0.04);
  const dish = new THREE.Group();
  dish.position.set(-3.3, 1.0, 5.6);
  dish.rotation.set(0, -0.6, 0.5);
  add(dish, revolve([[0, 0], [0.08, 0.3], [0.25, 0.6], [0.45, 0.85], [0.45, 0.9]], 24), k.dish).rotation.y = -Math.PI / 2;
  rod(dish, k.grey, V(0, 0, 0.05), V(0, 0, 0.75), 0.02, 6);
  g.add(dish);
  rod(g, k.grey, V(-2.5, -1.0, 3.0), V(-2.5, -1.0, 4.4), 0.025, 6); // whip aerial
  box(g, k.amber, 0.12, 0.12, 0.12, -2.5, -1.0, 4.45, 0.02); // beacon

  // The manipulator arm, folded at the right front: shoulder, upper arm, forearm, a two-finger gripper.
  const sh = V(3.9, -1.45, 1.45), el = V(4.7, -1.75, 1.8), wr = V(5.0, -1.55, 1.25);
  box(g, k.dark, 0.35, 0.35, 0.35, sh.x, sh.y, sh.z, 0.04);
  rod(g, k.white, sh, el, 0.09, 10);
  rod(g, k.white, el, wr, 0.07, 10);
  add(g, new THREE.SphereGeometry(0.12, 12, 8), k.dark, el.x, el.y, el.z);
  box(g, k.dark, 0.18, 0.18, 0.2, wr.x, wr.y, wr.z - 0.05, 0.02);
  for (const s of [1, -1]) rod(g, k.grey, V(wr.x, wr.y + s * 0.06, wr.z - 0.15), V(wr.x + 0.05, wr.y + s * 0.1, wr.z - 0.42), 0.02, 4);

  // Bumper and tow eyes, front and back.
  box(g, k.dark, 0.2, 2.2, 0.18, 4.2, 0, 1.2, 0.02);
  box(g, k.dark, 0.2, 2.2, 0.18, -4.25, 0, 1.2, 0.02);
  bake(g, 1);
  return g;
}

/** A plain few-box stand-in, for far off. */
function makeFar(k: Kit): THREE.Group {
  const g = new THREE.Group();
  box(g, k.white, 3.3, 3.2, 2.1, 2.35, 0, 2.45, 0.3);
  box(g, k.foil, 4.6, 2.9, 1.6, -1.7, 0, 2.2, 0.1);
  box(g, k.solar, 4.2, 2.25, 0.05, -1.7, 0, 3.15, 0.01);
  for (const w of ROVER_WHEELS) {
    const t = add(g, new THREE.CylinderGeometry(C.wheelRadius, C.wheelRadius, C.wheelWidth, 12), k.mesh, w.x, w.y, C.wheelRadius);
    t.rotation.x = 0;
  }
  bake(g, 1);
  return g;
}

let template: THREE.Group | null = null;

function makeRover(): THREE.Group {
  const k = materials();
  const root = new THREE.Group();
  root.name = 'rover';
  const near = new THREE.Group();
  near.name = 'near';
  near.add(makeBody(k));
  const wheel = makeWheel(k);
  ROVER_WHEELS.forEach((w, i) => {
    const side = Math.sign(w.y);
    // The arm: from its pivot on the chassis out to the hub; a pivot group turned about x moves the hub up and down.
    const pivot = new THREE.Group();
    pivot.name = `arm${i}`;
    pivot.position.set(w.x, w.y - side * PIVOT_IN, PIVOT_Z);
    const armMesh = rodMesh(materials().grey, V(0, 0, 0), V(0, side * PIVOT_IN, C.wheelRadius - PIVOT_Z), 0.07, 8);
    pivot.add(armMesh);
    // A damper from the chassis to the arm.
    pivot.add(rodMesh(materials().dark, V(0, side * 0.1, 0.45), V(0, side * PIVOT_IN * 0.7, (C.wheelRadius - PIVOT_Z) * 0.7), 0.05, 8));
    near.add(pivot);
    // The wheel: a steer group at the hub, and inside it the spinning wheel.
    const steer = new THREE.Group();
    steer.name = `wheel${i}`;
    steer.position.set(w.x, w.y, C.wheelRadius);
    const spin = wheel.clone();
    spin.name = 'spin';
    steer.add(spin);
    near.add(steer);
  });
  root.add(near);
  const far = makeFar(k);
  far.name = 'far';
  far.visible = false;
  root.add(far);
  return root;
}

/** A rover, in metres, +X forward, +Z up, origin on the ground under her middle. */
export function buildRover(): THREE.Group {
  template ??= releaseGeometryAfterUpload(makeRover());
  return template.clone();
}

/** How she stands now: wheel steering (-1..1 of full lock, right positive), wheel turn (rad), each wheel's rise over her standing height (m, ROVER_WHEELS order). */
export interface RoverPose {
  steer: number;
  spin: number;
  rise: readonly number[];
}

/** Turn and steer her wheels, and move each on its arm (rise clamped to the suspension's travel). */
export function poseRover(model: THREE.Object3D, p: RoverPose): void {
  const near = model.getObjectByName('near');
  if (!near || !near.visible) return;
  const d = p.steer * C.steerMax;
  ROVER_WHEELS.forEach((w, i) => {
    const side = Math.sign(w.y);
    const rise = Math.max(-C.travel, Math.min(C.travel, p.rise[i] ?? 0));
    const hubZ = C.wheelRadius + rise;
    // The arm keeps its length: its outboard reach shortens a little as it swings.
    const dz = hubZ - PIVOT_Z, out = Math.sqrt(Math.max(0, ARM * ARM - dz * dz));
    const arm = near.getObjectByName(`arm${i}`);
    if (arm) arm.rotation.x = side * (Math.atan2(dz, out) - Math.atan2(C.wheelRadius - PIVOT_Z, PIVOT_IN));
    const wheel = near.getObjectByName(`wheel${i}`);
    if (!wheel) return;
    wheel.position.set(w.x, w.y - side * (PIVOT_IN - out), hubZ);
    wheel.rotation.z = -w.steer * d; // right steer (heading clockwise from above) is a turn about -z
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
