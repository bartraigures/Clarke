// Models for the heritage sites beyond Tranquility Base's own pieces
// (render/apollo11.ts): Surveyor 3, the ALSEP's instruments, the MET handcart,
// the erectable S-band antenna, a standing flag, a golf ball. Photographed
// engineering, as render/apollo11.ts: bare tube, foil, white paint gone tan
// with dust, no lettering. Each in its own frame: x along its heading, y to
// its left, z up from its contacts (sim/heritage/types.ts SiteObjectData).
// Registered by kind in render/heritage.ts.
import * as THREE from 'three/webgpu';
import { dot, float, max, normalWorld, normalize, positionWorld, texture, uniform } from 'three/tsl';
import { bellMaterial, chamferBox, revolve, rodMesh, surface } from './hullkit';
import { materials } from './apollo11';

const D = Math.PI / 180;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

interface More {
  paint: THREE.Material;
  dusty: THREE.Material;
  fins: THREE.Material;
  mesh: THREE.Material;
  ball: THREE.Material;
  mylar: THREE.Material;
}
let more: More | null = null;
function mats2(): More {
  return (more ??= {
    // Surveyor 3's white paint, turned tan by two and a half years of sun and by Intrepid's dust (the crew: "brown").
    paint: surface({ name: 'surveyor-paint', color: 0xb8a684, detail: 'plating', roughness: 0.8, metalness: 0.05, grime: 0.55, normalScale: 0.2 }),
    dusty: surface({ name: 'surveyor-tube', color: 0x9c9382, detail: 'machinery', roughness: 0.6, metalness: 0.3, wear: 0.05, grime: 0.5 }),
    fins: surface({ name: 'rtg-fins', color: 0x3a3a3a, detail: 'machinery', roughness: 0.55, metalness: 0.4, grime: 0.3 }),
    // The antenna's gold-plated wire mesh: seen through, lit on both faces, light (metal kept low: with nothing round about to mirror, a metallic surface renders dark).
    mesh: (() => {
      const m = new THREE.MeshStandardMaterial({ color: 0xe6c47a, roughness: 0.5, metalness: 0.15, side: THREE.DoubleSide, transparent: true, opacity: 0.32, depthWrite: false });
      m.name = 'sband-mesh';
      m.userData.noShadow = true;
      return m;
    })(),
    ball: Object.assign(new THREE.MeshStandardMaterial({ color: 0xe8e6df, roughness: 0.7, metalness: 0 }), { name: 'golf-ball' }),
    mylar: Object.assign(new THREE.MeshStandardMaterial({ color: 0xbdbcb6, roughness: 0.35, metalness: 0.35, side: THREE.DoubleSide }), { name: 'pse-skirt' }),
  });
}

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}
const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.01) =>
  add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
const rod = (g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 8) => {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
};
/** An upright cylinder (axis z) from z0 to z1. */
const cyl = (g: THREE.Object3D, mat: THREE.Material, r0: number, r1: number, z0: number, z1: number, x = 0, y = 0, sides = 16) =>
  add(g, new THREE.CylinderGeometry(r1, r0, z1 - z0, sides).rotateX(Math.PI / 2), mat, x, y, (z0 + z1) / 2);
const ball = (g: THREE.Object3D, mat: THREE.Material, r: number, x: number, y: number, z: number) => add(g, new THREE.SphereGeometry(r, 14, 10), mat, x, y, z);

// =====================================================================
// Surveyor 3
// =====================================================================

/**
 * Surveyor 3 as Apollo 12 left it: the triangular tubular frame about 3 m
 * tall, three legs with shock struts and crushable footpads (on a circle of
 * about 2.1 m radius, the first along +x), the mast with the planar array
 * antenna and the solar panel, the two thermal compartments, the three
 * vernier tanks pairs, the omni antenna booms; the television camera's mount
 * empty and the surface sampler's arm cut short (both went home).
 */
export function buildSurveyor(): THREE.Group {
  const k = materials(), s = mats2();
  const g = new THREE.Group();
  g.name = 'surveyor';
  const R = 2.1, base = 0.55, top = 1.55;
  const ang = [0, 120, 240].map((a) => a * D);
  const corner = (a: number, r: number, z: number) => V(r * Math.cos(a), r * Math.sin(a), z);
  // The frame: a triangle at the base and a smaller one higher up, braced.
  for (let i = 0; i < 3; i++) {
    const a = ang[i], b = ang[(i + 1) % 3];
    rod(g, s.dusty, corner(a, 0.75, base), corner(b, 0.75, base), 0.025, 6);
    rod(g, s.dusty, corner(a, 0.42, top), corner(b, 0.42, top), 0.022, 6);
    rod(g, s.dusty, corner(a, 0.75, base), corner(a, 0.42, top), 0.025, 6);
    rod(g, s.dusty, corner(a, 0.75, base), corner(b, 0.42, top), 0.018, 6);
    // Leg: hinged at the base corner, down and out to the footpad; the shock strut from the upper frame.
    const pad = corner(a, R, 0.12);
    rod(g, s.dusty, corner(a, 0.75, base), pad.clone().setZ(0.2), 0.035, 8);
    rod(g, s.dusty, corner(a, 0.42, top), corner(a, 1.45, 0.42), 0.03, 8);
    // Footpad: a shallow dish of crushable honeycomb, dug in a little.
    add(g, revolve([[0, 0], [0, 0.15], [0.06, 0.16], [0.12, 0.14], [0.12, 0]], 18).rotateY(-Math.PI / 2), s.paint, pad.x, pad.y, -0.02, true);
    // Crushable block under the frame corner.
    box(g, s.paint, 0.22, 0.22, 0.18, corner(a, 0.85, 0).x, corner(a, 0.85, 0).y, 0.32, 0.02);
    // Vernier engine on the corner.
    add(g, revolve([[0, 0.03], [0.1, 0.05], [0.18, 0.09]], 12).rotateY(Math.PI / 2), bellMaterial(false), corner(a, 0.6, 0).x, corner(a, 0.6, 0).y, 0.5, true);
    // Its propellant tanks, a pair of spheres on the frame side.
    const m = a + 60 * D;
    ball(g, s.paint, 0.13, Math.cos(m) * 0.42 + Math.cos(m + 1.2) * 0.12, Math.sin(m) * 0.42 + Math.sin(m + 1.2) * 0.12, 0.85);
    ball(g, s.paint, 0.13, Math.cos(m) * 0.42 - Math.cos(m + 1.2) * 0.12, Math.sin(m) * 0.42 - Math.sin(m + 1.2) * 0.12, 0.85);
  }
  // The hole where the main retro-rocket sat (jettisoned in flight): the ring of its mount.
  add(g, new THREE.TorusGeometry(0.42, 0.02, 6, 24), s.dusty, 0, 0, base + 0.02);
  // Thermal compartments A and B: white boxes on two sides, their tops mirrored radiators.
  for (const [a, w] of [[60, 0.62], [180, 0.5]] as const) {
    const c = corner(a * D, 0.62, 0.95);
    const m = box(g, s.paint, w, 0.36, 0.42, c.x, c.y, c.z, 0.02);
    m.rotation.z = a * D + Math.PI / 2;
    const t = box(g, k.silver, w - 0.04, 0.32, 0.02, c.x, c.y, c.z + 0.22, 0.005);
    t.rotation.z = m.rotation.z;
  }
  // The mast, the planar array antenna and the solar panel at its head.
  const mastTop = V(0, 0, 3.0);
  rod(g, s.dusty, V(0, 0, top), mastTop, 0.03, 8);
  const head = new THREE.Group();
  head.position.copy(mastTop);
  g.add(head);
  const panel = new THREE.Group();
  panel.position.set(0.15, 0, 0.05);
  panel.rotation.y = -35 * D;
  head.add(panel);
  box(panel, k.solar, 0.85, 1.15, 0.02, 0.4, 0, 0, 0.004);
  box(panel, s.dusty, 0.88, 0.04, 0.03, 0.4, 0.57, -0.01, 0.005);
  const arr = new THREE.Group();
  arr.position.set(-0.15, 0, -0.1);
  arr.rotation.y = 60 * D;
  head.add(arr);
  box(arr, s.paint, 0.95, 0.95, 0.05, -0.45, 0, 0, 0.01);
  rod(g, s.dusty, V(0, 0, 2.4), V(-0.35, 0.1, 2.75), 0.015, 6);
  // Omni antennas on their booms.
  for (const [a, z] of [[110, 1.5], [250, 1.5]] as const) {
    const e = corner(a * D, 1.3, z + 0.6);
    rod(g, s.dusty, corner(a * D, 0.42, z), e, 0.012, 6);
    add(g, new THREE.ConeGeometry(0.05, 0.18, 10).rotateX(Math.PI / 2), s.paint, e.x, e.y, e.z + 0.09);
  }
  // The television camera's mount, empty (the camera, its mirror and hood went home).
  const cam = corner(300 * D, 0.55, 1.2);
  box(g, s.dusty, 0.2, 0.2, 0.05, cam.x, cam.y, cam.z, 0.01);
  rod(g, s.dusty, cam, cam.clone().setZ(cam.z + 0.35), 0.02, 6);
  // The surface sampler's arm: its base and the stub the crew left after cutting the scoop off.
  const sb = corner(15 * D, 0.7, 0.75);
  box(g, s.dusty, 0.2, 0.14, 0.12, sb.x, sb.y, sb.z, 0.01);
  rod(g, s.dusty, sb, corner(15 * D, 1.35, 0.55), 0.022, 6);
  return g;
}

// =====================================================================
// The ALSEP
// =====================================================================

/** The central station: the electronics under a silver sunshade with side curtains, the helical antenna on its mast, the connectors on its south face. */
export function buildAlsepCentral(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'alsep-central';
  box(g, k.alu, 0.7, 0.6, 0.06, 0, 0, 0.03, 0.01);
  box(g, k.gold, 0.6, 0.42, 0.3, 0, 0, 0.21, 0.02);
  // Sunshade raised on its four posts, curtains down two sides.
  for (const [x, y] of [[-0.32, -0.26], [0.32, -0.26], [0.32, 0.26], [-0.32, 0.26]]) rod(g, k.alu, V(x, y, 0.36), V(x, y, 0.62), 0.008, 5);
  box(g, k.silver, 0.72, 0.6, 0.012, 0, 0, 0.63, 0.004);
  for (const s of [-1, 1]) box(g, k.silver, 0.72, 0.008, 0.26, 0, s * 0.3, 0.5, 0.002);
  // The antenna: a slender helix in a tube, on a mast tilted towards the Earth.
  const a0 = V(0.12, 0.1, 0.64), a1 = V(0.2, 0.12, 1.25);
  rod(g, k.alu, a0, a1, 0.015, 6);
  rod(g, k.dark, a1, a1.clone().add(V(0.05, 0.0, 0.55)), 0.03, 10);
  // The connectors and the cables leaving the south face (own -y... the heading faces south: own +x).
  box(g, k.dark, 0.06, 0.36, 0.1, 0.3, 0, 0.12, 0.01);
  for (let i = 0; i < 4; i++) rod(g, k.dark, V(0.33, -0.12 + i * 0.08, 0.1), V(0.6 + i * 0.05, -0.2 + i * 0.13, 0.01), 0.006, 4);
  return g;
}

/** SNAP-27: the dark finned generator on its stand. */
export function buildRTG(): THREE.Group {
  const k = materials(), s = mats2();
  const g = new THREE.Group();
  g.name = 'rtg';
  cyl(g, k.alu, 0.18, 0.18, 0, 0.12, 0, 0, 12);
  cyl(g, s.fins, 0.2, 0.2, 0.12, 0.58, 0, 0, 16);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const f = box(g, s.fins, 0.2, 0.012, 0.44, Math.cos(a) * 0.29, Math.sin(a) * 0.29, 0.35, 0.003);
    f.rotation.z = a;
  }
  cyl(g, s.fins, 0.21, 0.12, 0.58, 0.62, 0, 0, 16);
  return g;
}

/** The Passive Seismic Experiment: the instrument under its foil shroud, the shroud's skirt spread flat on the ground round it. */
export function buildPSE(): THREE.Group {
  const k = materials(), s = mats2();
  const g = new THREE.Group();
  g.name = 'pse';
  // The skirt: 1.5 m across, lying in creases.
  const sk = new THREE.CircleGeometry(0.78, 28, 0, Math.PI * 2);
  const p = sk.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), r = Math.hypot(x, y);
    p.setXYZ(i, x, y, 0.006 + 0.012 * Math.max(0, Math.sin(Math.atan2(y, x) * 9)) * Math.min(1, r * 2));
  }
  sk.computeVertexNormals();
  add(g, sk, s.mylar, 0, 0, 0, true);
  cyl(g, k.silver, 0.17, 0.14, 0, 0.38, 0, 0, 18);
  add(g, new THREE.SphereGeometry(0.14, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), k.silver, 0, 0, 0.38);
  return g;
}

/** The Lunar Surface Magnetometer: three booms from a central body on a tripod, a sensor at each boom's end. */
export function buildLSM(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'lsm';
  for (const a of [0, 120, 240]) {
    const t = V(0.4 * Math.cos(a * D), 0.4 * Math.sin(a * D), 0);
    rod(g, k.alu, t, V(0, 0, 0.55), 0.01, 5);
    const e = V(Math.cos((a + 60) * D), Math.sin((a + 60) * D), 0.75);
    rod(g, k.alu, V(0, 0, 0.75), e, 0.012, 6);
    box(g, k.gold, 0.1, 0.1, 0.12, e.x, e.y, e.z, 0.01);
  }
  box(g, k.gold, 0.26, 0.22, 0.24, 0, 0, 0.66, 0.02);
  box(g, k.silver, 0.3, 0.26, 0.012, 0, 0, 0.79, 0.003);
  return g;
}

/** The Solar Wind Spectrometer: its box on three legs, the seven cups' openings on top. */
export function buildSWS(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'sws';
  for (const a of [0, 120, 240]) rod(g, k.alu, V(0.35 * Math.cos(a * D), 0.35 * Math.sin(a * D), 0), V(0.1 * Math.cos(a * D), 0.1 * Math.sin(a * D), 0.42), 0.01, 5);
  box(g, k.gold, 0.32, 0.3, 0.24, 0, 0, 0.54, 0.02);
  box(g, k.silver, 0.34, 0.32, 0.01, 0, 0, 0.665, 0.003);
  for (let i = 0; i < 7; i++) {
    const a = (i / 6) * Math.PI * 2, r = i === 6 ? 0 : 0.09;
    cyl(g, k.dark, 0.03, 0.03, 0.665, 0.69, r * Math.cos(a), r * Math.sin(a), 10);
  }
  return g;
}

/** A small experiment box on legs (SIDE, CPLEE). */
function legBox(name: string, w: number, d: number, h: number, legH: number, mat: THREE.Material): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = name;
  for (const a of [0, 120, 240]) rod(g, k.alu, V(0.25 * Math.cos(a * D), 0.25 * Math.sin(a * D), 0), V(0.08 * Math.cos(a * D), 0.08 * Math.sin(a * D), legH), 0.009, 5);
  box(g, mat, w, d, h, 0, 0, legH + h / 2, 0.015);
  box(g, k.silver, w + 0.02, d + 0.02, 0.01, 0, 0, legH + h + 0.005, 0.003);
  return g;
}
export const buildSIDE = () => legBox('side', 0.34, 0.28, 0.3, 0.32, materials().gold);
export const buildCPLEE = () => legBox('cplee', 0.2, 0.16, 0.18, 0.2, materials().gold);

/** The Cold Cathode Ion Gauge: a small cylinder on a stub stand, its opening along +x. */
export function buildCCIG(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'ccig';
  box(g, k.alu, 0.18, 0.12, 0.02, 0, 0, 0.01, 0.004);
  rod(g, k.alu, V(0, 0, 0.02), V(0, 0, 0.12), 0.012, 6);
  add(g, new THREE.CylinderGeometry(0.045, 0.045, 0.22, 12).rotateZ(Math.PI / 2), k.gold, 0, 0, 0.16);
  add(g, new THREE.CircleGeometry(0.035, 12).rotateY(Math.PI / 2), k.dark, 0.111, 0, 0.16);
  return g;
}

/** The mortar package: its launch box tilted up towards +x on a pallet. */
export function buildMortar(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'mortar';
  box(g, k.alu, 0.55, 0.42, 0.05, 0, 0, 0.025, 0.01);
  const b = new THREE.Group();
  b.position.set(0, 0, 0.18);
  b.rotation.y = -45 * D;
  g.add(b);
  box(b, k.gold, 0.42, 0.3, 0.24, 0, 0, 0, 0.02);
  for (let i = 0; i < 4; i++) cyl(b, k.dark, 0.035, 0.035, 0.12, 0.14, -0.12 + i * 0.08, 0, 10);
  rod(g, k.alu, V(-0.2, 0, 0.05), V(-0.12, 0, 0.2), 0.012, 5);
  return g;
}

/** The subpallet: an empty aluminium tray on short feet. */
export function buildSubpallet(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'subpallet';
  for (const [x, y] of [[-0.3, -0.25], [0.3, -0.25], [0.3, 0.25], [-0.3, 0.25]]) rod(g, k.alu, V(x, y, 0), V(x, y, 0.12), 0.012, 5);
  box(g, k.alu, 0.72, 0.62, 0.025, 0, 0, 0.135, 0.005);
  box(g, k.silver, 0.6, 0.5, 0.01, 0, 0, 0.152, 0.003);
  return g;
}

/** A geophone: the small sensor pressed into the ground, its marker flag on a wire staff, bleached. */
export function buildGeophoneFlag(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'geophone-flag';
  cyl(g, k.dark, 0.035, 0.03, -0.02, 0.04, 0, 0, 10);
  rod(g, k.alu, V(0.08, 0, -0.08), V(0.08, 0, 0.55), 0.003, 4);
  const f = add(g, new THREE.PlaneGeometry(0.1, 0.07), k.cloth, 0.13, 0, 0.51);
  f.rotation.x = Math.PI / 2;
  return g;
}

// =====================================================================
// The MET, the S-band antenna, the standing flag, a golf ball
// =====================================================================

/**
 * The MET (modular equipment transporter): a two-wheeled handcart on tyres,
 * its tubular frame and tool rack, parked on its front leg; the wheels at the
 * origin (axle along y), the leg 1.2 m behind (own -x), the handle above it.
 */
export function buildMET(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'met';
  const r = 0.2, w = 0.1;
  for (const s of [-1, 1]) {
    const tyre = add(g, new THREE.TorusGeometry(r - 0.045, 0.045, 10, 24), k.rubber, 0, s * 0.36, r);
    tyre.rotation.x = Math.PI / 2;
    add(g, new THREE.CylinderGeometry(r - 0.07, r - 0.07, w * 0.6, 16), k.alu, 0, s * 0.36, r);
  }
  rod(g, k.alu, V(0, -0.36, r), V(0, 0.36, r), 0.015, 6);
  // The frame: two rails from the axle back to the leg, rising a little; the tray on them.
  const z0 = 0.42, z1 = 0.62;
  for (const s of [-0.26, 0.26]) {
    rod(g, k.alu, V(0.1, s, z0), V(-1.15, s, z1), 0.016, 6);
    rod(g, k.alu, V(0, s * 1.3, r), V(0.05, s, z0), 0.014, 6);
  }
  box(g, k.alu, 0.85, 0.5, 0.02, -0.5, 0, (z0 + z1) / 2 + 0.01, 0.005);
  rod(g, k.alu, V(-1.2, 0, 0), V(-1.15, 0, z1), 0.016, 6);
  // The tool rack and the hand-tool carrier's empty frame.
  for (const x of [-0.2, -0.55, -0.9]) rod(g, k.alu, V(x, -0.26, 0.55 + x * -0.12), V(x, -0.26, 0.85 + x * -0.12), 0.01, 5);
  rod(g, k.alu, V(-0.2, -0.26, 0.86), V(-0.9, -0.26, 0.96), 0.01, 5);
  // The handle: up from the leg end.
  rod(g, k.alu, V(-1.15, 0, z1), V(-1.45, 0, 0.95), 0.016, 6);
  rod(g, k.alu, V(-1.45, -0.15, 0.95), V(-1.45, 0.15, 0.95), 0.016, 6);
  return g;
}

/** The erectable S-band antenna: a 3 m umbrella of gold mesh on twelve ribs, on its tripod, the dish turned up towards the Earth along +x. */
export function buildSband(): THREE.Group {
  const k = materials(), s = mats2();
  const g = new THREE.Group();
  g.name = 'sband';
  const hub = V(0, 0, 1.45);
  for (const a of [0, 120, 240]) rod(g, k.alu, V(0.9 * Math.cos(a * D), 0.9 * Math.sin(a * D), 0), hub.clone().setZ(1.2), 0.014, 6);
  rod(g, k.alu, V(0, 0, 1.2), hub, 0.025, 8);
  const dish = new THREE.Group();
  dish.position.copy(hub);
  // Its axis tilted 60 deg up from the horizon, towards +x.
  dish.rotation.y = -30 * D;
  g.add(dish);
  const R = 1.5, depth = 0.45;
  const prof: [number, number][] = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; prof.push([depth * t * t, R * t]); }
  // The dish opens along its +z: revolve about +x, then turn x to z.
  add(dish, revolve(prof, 24).rotateY(-Math.PI / 2), s.mesh, 0, 0, 0, true);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    let p0 = V(0, 0, 0);
    for (let j = 1; j <= 4; j++) {
      const t = j / 4, p1 = V(R * t * Math.cos(a), R * t * Math.sin(a), depth * t * t);
      rod(dish, k.alu, p0, p1, 0.008, 4);
      p0 = p1;
    }
  }
  // The feed on its struts.
  for (const a of [0, 120, 240]) rod(dish, k.alu, V(0.9 * Math.cos(a * D), 0.9 * Math.sin(a * D), 0.16), V(0, 0, 0.75), 0.008, 4);
  cyl(dish, k.dark, 0.06, 0.05, 0.72, 0.88, 0, 0, 10);
  return g;
}

/**
 * The flag's cloth, drawn in code: thirteen stripes, the blue canton seven
 * stripes deep and 0.4 of the fly wide, fifty stars in nine rows; colours as
 * decades of unfiltered sunlight leave them (the dyes fade towards the white
 * of the nylon; LROC has not settled how far). `fade` 0 new, 1 white.
 */
export function flagPixels(w = 256, h = 128, fade = 0.18): Uint8Array {
  const red = [0.70, 0.13, 0.20], white = [0.93, 0.92, 0.88], blue = [0.24, 0.23, 0.43];
  const mixc = (c: number[]) => c.map((v, i) => v + (white[i] - v) * fade);
  const R = mixc(red), Wt = white, B = mixc(blue);
  // A five-pointed star of outer radius 1 at the origin, point up: inside?
  const star = (x: number, y: number) => {
    const r = Math.hypot(x, y);
    if (r > 1) return false;
    const a = Math.atan2(x, y), k = (2 * Math.PI) / 5;
    const t = ((a % k) + k) % k - k / 2;
    // The star's edge: between outer radius 1 at the points and 0.382 between them.
    const inner = 0.382, ang = Math.abs(t) / (k / 2);
    return r < 1 / (1 + ang * (1 / inner - 1)) * (1 + 0.15 * (1 - ang));
  };
  const out = new Uint8Array(w * h * 4);
  const cw = 0.4, ch = 7 / 13;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const u = (i + 0.5) / w, v = (j + 0.5) / h; // u from the hoist, v from the foot
    let c = Math.floor((1 - v) * 13) % 2 === 0 ? R : Wt;
    if (u < cw && v > 1 - ch) {
      c = B;
      // Stars: 9 rows alternately of 6 and 5, on a grid of 12 x 10 across the canton.
      const cu = u / cw, cv = (1 - v) / ch;
      const gx = cu * 12, gy = cv * 10;
      const row = Math.round(gy - 1) , col = Math.round(gx - 1);
      if (row >= 0 && row <= 8) {
        const odd = row % 2 === 1;
        const cc = odd ? Math.round((gx - 2) / 2) * 2 + 2 : Math.round((gx - 1) / 2) * 2 + 1;
        if (cc >= 1 && cc <= 11 && (odd ? cc % 2 === 0 : cc % 2 === 1) && star((gx - cc) / 0.62, -(gy - (row + 1)) / 0.62)) c = Wt;
      }
      void col;
    }
    const k = 4 * (j * w + i);
    // sRGB bytes (the texture is marked sRGB).
    for (let q = 0; q < 3; q++) out[k + q] = Math.round(255 * Math.pow(c[q], 1 / 2.2));
    out[k + 3] = 255;
  }
  return out;
}

let flagMat: THREE.MeshStandardNodeMaterial | null = null;

/** The share of the light on one face of the nylon that comes through to the other (thin dyed cloth: about 30%). */
export const FLAG_TRANSMIT = 0.3;
/** The sun for the cloth's light through: its position in scene axes and its intensity (flagSunFrom). */
const flagSunPos = uniform(new THREE.Vector3(0, 0, 1e12));
const flagSunI = uniform(0);
/**
 * Light the flag cloth's back face from the sun: `light` is the scene's sun
 * (its position is read by reference, its intensity every frame). Call once.
 */
export function flagSunFrom(light: THREE.Light): void {
  flagSunPos.value = light.position;
  flagSunI.onRenderUpdate(() => light.intensity);
}

/**
 * Matte dyed nylon, one-sided (the flag is two sheets back to back). A
 * backlit sheet glows with the light falling on the other face, a share
 * FLAG_TRANSMIT of it, coloured by the cloth (its emissive: the same
 * Lambert sum the lit side gets, sun intensity over pi), so from the shadow
 * side the flag reads dim but in colour. Out of the shadow maps.
 */
function flagMaterial(): THREE.MeshStandardNodeMaterial {
  if (flagMat) return flagMat;
  const t = new THREE.DataTexture(flagPixels(), 256, 128, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  const m = new THREE.MeshStandardNodeMaterial({ map: t, roughness: 0.95, metalness: 0, side: THREE.FrontSide });
  const toSun = normalize(flagSunPos.sub(positionWorld));
  const behind = max(float(0), dot(normalWorld, toSun).negate());
  m.emissiveNode = texture(t).rgb.mul(behind.mul(flagSunI).mul(FLAG_TRANSMIT / Math.PI));
  m.name = 'flag-nylon';
  m.userData.noShadow = true;
  flagMat = m;
  return flagMat;
}

/**
 * A flag standing: the staff (2.35 m, about 0.2 m of it in the ground), the
 * horizontal crossbar at its head, the 3 x 5 ft cloth (0.91 x 1.52 m) hanging
 * from it in creases (the Apollo 12 crossbar did not quite open: wrinkled),
 * its top 2.1 m up; the cloth along +x. Two sheets back to back, each lit on
 * its own side, the pattern seen reversed from behind.
 */
export function buildStandingFlag(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'flag-standing';
  const top = 2.13, bar = 1.52, hoist = 0.91;
  rod(g, k.alu, V(0, 0, -0.2), V(0, 0, top), 0.0127, 8);
  rod(g, k.alu, V(0, 0, top - 0.03), V(bar, 0, top - 0.03), 0.009, 6);
  const fly = bar - 0.04, nx = 20, nz = 12;
  for (const side of [1, -1]) {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const u = i / nx, v = j / nz;
      const x = 0.02 + u * fly, z = top - 0.05 - (1 - v) * hoist;
      const sag = 1 - v;
      const y = 0.025 * Math.sin(x * 11) * (0.4 + sag) + side * 0.0015;
      pos.push(x, y, z);
      uv.push(u, v);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      // Wound so each sheet's normal points away from the other (side 1: +y).
      if (side > 0) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    add(g, geo, flagMaterial(), 0, 0, 0, true);
  }
  return g;
}

export function buildGolfBall(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'golf-ball';
  ball(g, mats2().ball, 0.0214, 0, 0, 0.016);
  return g;
}

/** Anything not yet modelled: a plain grey block the size of its contacts (so nothing goes missing silently). */
export function buildPlaceholder(contacts: [number, number][]): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'placeholder';
  let x0 = -0.15, x1 = 0.15, y0 = -0.15, y1 = 0.15;
  for (const [x, y] of contacts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  box(g, k.dark, x1 - x0, y1 - y0, 0.3, (x0 + x1) / 2, (y0 + y1) / 2, 0.15, 0.02);
  return g;
}
