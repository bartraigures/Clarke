// Small models for the later Apollo sites' hardware (Apollo 15, 16, 17)
// beyond render/heritagemodels.ts: heat flow electronics and probe tops, the
// far-ultraviolet camera, the gravimeter, the dust and atmosphere
// experiments, the electrical-properties transmitter and its wire reels, the
// geophone module, the 300-cube retroreflector, tools, the traverse
// gravimeter, a small figure. Same style as render/apollo11.ts (whose
// materials they share, so they add no draw calls but one): bare metal, foil,
// white paint gone tan, no lettering. Each in its own frame: x along its
// heading, y to its left, z up from its contacts.
import * as THREE from 'three/webgpu';
import { chamferBox, revolve, rodMesh, surface } from './hullkit';
import { materials } from './apollo11';

const D = Math.PI / 180;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

let blue: THREE.Material | null = null;
/** The traverse gravimeter's bright blue paint (ALSJ: "the bright-blue TGE"). */
const tgeBlue = () => (blue ??= surface({ name: 'tge-blue', color: 0x3f6fae, detail: 'plating', roughness: 0.65, metalness: 0.05, grime: 0.45, normalScale: 0.2 }));
let film: THREE.Material | null = null;
/** Thin silvered film seen from both sides (the gravimeter's sunshade). */
const shadeFilm = () => (film ??= surface({ name: 'shade-film', color: 0xbdbcb6, detail: 'foil', roughness: 0.4, metalness: 0.3, grime: 0.3, side: THREE.DoubleSide }));

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}
const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.01) =>
  add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
const rod = (g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6) => {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
};
const cyl = (g: THREE.Object3D, mat: THREE.Material, r0: number, r1: number, z0: number, z1: number, x = 0, y = 0, sides = 14) =>
  add(g, new THREE.CylinderGeometry(r1, r0, z1 - z0, sides).rotateX(Math.PI / 2), mat, x, y, (z0 + z1) / 2);
/** Three legs from a head at height h to feet on a circle of radius r. */
function tripod(g: THREE.Object3D, mat: THREE.Material, h: number, r: number, rr = 0.01) {
  for (const a of [0, 120, 240]) {
    const f = V(r * Math.cos(a * D), r * Math.sin(a * D), 0.01);
    rod(g, mat, V(0, 0, h), f, rr, 5);
    cyl(g, mat, 0.025, 0.025, 0, 0.012, f.x, f.y, 8);
  }
}

/** Heat flow experiment electronics box: a white box on its feet, the radiator on top, the cables out of one end. */
export function buildHFE(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'hfe';
  for (const [x, y] of [[0.2, 0.12], [-0.2, 0.12], [0.2, -0.12], [-0.2, -0.12]]) cyl(g, k.alu, 0.015, 0.015, 0, 0.06, x, y, 6);
  box(g, k.beta, 0.46, 0.3, 0.2, 0, 0, 0.16, 0.02);
  box(g, k.silver, 0.42, 0.26, 0.012, 0, 0, 0.266, 0.004);
  rod(g, k.dark, V(-0.23, 0.05, 0.1), V(-0.4, 0.05, 0.01), 0.01, 5);
  rod(g, k.dark, V(-0.23, -0.05, 0.1), V(-0.4, -0.08, 0.01), 0.01, 5);
  return g;
}

/** A heat flow probe's hole: the top of the borestem and the coiled cable lying round it. */
export function buildHFEProbe(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'hfe-probe';
  cyl(g, k.alu, 0.016, 0.016, -0.05, 0.03, 0, 0, 8);
  add(g, new THREE.TorusGeometry(0.15, 0.006, 4, 18), k.dark, 0.02, 0, 0.006);
  add(g, new THREE.TorusGeometry(0.11, 0.006, 4, 16), k.dark, -0.02, 0.01, 0.006);
  rod(g, k.dark, V(0.16, 0, 0.006), V(0.5, 0, 0.006), 0.006, 4);
  return g;
}

/**
 * The Far Ultraviolet Camera/Spectrograph: the gold-plated electronographic
 * Schmidt camera on its tripod, its barrel tilted up at the sky (own +x), the
 * film cassette gone home.
 */
export function buildUVC(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'uvc';
  tripod(g, k.alu, 0.55, 0.4, 0.013);
  box(g, k.dark, 0.14, 0.14, 0.08, 0, 0, 0.58, 0.01);
  const head = new THREE.Group();
  head.position.set(0, 0, 0.72);
  head.rotation.y = -45 * D; // barrel 45 deg above level along +x
  g.add(head);
  // The barrel: a gold cylinder with its sunshade, the electronics box behind.
  add(head, new THREE.CylinderGeometry(0.12, 0.12, 0.6, 18).rotateZ(Math.PI / 2), k.gold, 0.05, 0, 0);
  add(head, new THREE.CylinderGeometry(0.13, 0.13, 0.04, 18).rotateZ(Math.PI / 2), k.dark, 0.37, 0, 0);
  add(head, new THREE.CircleGeometry(0.1, 16).rotateY(Math.PI / 2), k.lens, 0.392, 0, 0);
  box(head, k.gold, 0.22, 0.28, 0.26, -0.3, 0, 0, 0.02);
  return g;
}

/** A battery (or small electronics) box in white thermal blanket. */
export function buildBattery(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'battery';
  box(g, k.beta, 0.36, 0.26, 0.2, 0, 0, 0.1, 0.03);
  rod(g, k.dark, V(0.18, 0, 0.1), V(0.4, 0.05, 0.01), 0.008, 4);
  return g;
}

/** The Lunar Surface Gravimeter: its drum in foil under the conical sunshade, on three levelling feet. */
export function buildLSG(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'lsg';
  for (const a of [0, 120, 240]) cyl(g, k.alu, 0.018, 0.018, 0, 0.06, 0.2 * Math.cos(a * D), 0.2 * Math.sin(a * D), 6);
  cyl(g, k.silver, 0.24, 0.24, 0.05, 0.5, 0, 0, 18);
  // The sunshade: a shallow cone of silver film over the drum (shade side south: own -x when heading 180).
  add(g, revolve([[0, 0.42], [0.18, 0.02]], 20), shadeFilm(), 0, 0, 0.52, true).rotation.y = -Math.PI / 2;
  box(g, k.dark, 0.12, 0.1, 0.06, 0.2, 0, 0.12, 0.01);
  return g;
}

/** The Lunar Ejecta and Meteorites experiment: a box on its legs, its sensor faces east, west and up. */
export function buildLEAM(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'leam';
  for (const [x, y] of [[0.14, 0.12], [-0.14, 0.12], [0.14, -0.12], [-0.14, -0.12]]) rod(g, k.alu, V(x * 0.8, y * 0.8, 0.25), V(x, y, 0), 0.01, 5);
  box(g, k.beta, 0.34, 0.28, 0.2, 0, 0, 0.34, 0.02);
  box(g, k.dark, 0.06, 0.14, 0.12, 0.2, 0, 0.38, 0.01);
  box(g, k.dark, 0.06, 0.14, 0.12, -0.2, 0, 0.38, 0.01);
  box(g, k.dark, 0.14, 0.14, 0.05, 0, 0, 0.465, 0.01);
  return g;
}

/** The Lunar Atmospheric Composition Experiment: the mass spectrometer box, its radiator, the ion source's cylinder looking out along +x. */
export function buildLACE(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'lace';
  for (const [x, y] of [[0.16, 0.14], [-0.16, 0.14], [0.16, -0.14], [-0.16, -0.14]]) cyl(g, k.alu, 0.015, 0.015, 0, 0.05, x, y, 6);
  box(g, k.beta, 0.4, 0.34, 0.26, 0, 0, 0.18, 0.02);
  box(g, k.silver, 0.36, 0.3, 0.012, 0, 0, 0.316, 0.004);
  add(g, new THREE.CylinderGeometry(0.07, 0.07, 0.16, 14).rotateZ(Math.PI / 2), k.alu, 0.27, 0, 0.22);
  add(g, new THREE.CircleGeometry(0.06, 14).rotateY(Math.PI / 2), k.dark, 0.351, 0, 0.22);
  return g;
}

/** The surface electrical properties transmitter: its box under a sunshade-and-solar-panel lid, on short legs. */
export function buildSEPTransmitter(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'sep-transmitter';
  for (const [x, y] of [[0.2, 0.2], [-0.2, 0.2], [0.2, -0.2], [-0.2, -0.2]]) cyl(g, k.alu, 0.015, 0.015, 0, 0.1, x, y, 6);
  box(g, k.beta, 0.5, 0.5, 0.25, 0, 0, 0.22, 0.02);
  const lid = box(g, k.solar, 0.52, 0.52, 0.015, 0, 0, 0.36, 0.004);
  lid.rotation.y = 6 * D;
  // Its four reel stubs, one per arm, at the corners.
  for (const [x, y] of [[0.27, 0], [-0.27, 0], [0, 0.27], [0, -0.27]]) cyl(g, k.dark, 0.035, 0.035, 0.12, 0.2, x, y, 8);
  return g;
}

/** The end of an electrical-properties antenna arm: its emptied reel lying in the dust. */
export function buildSEPReel(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'sep-reel';
  add(g, new THREE.CylinderGeometry(0.06, 0.06, 0.05, 12), k.dark, 0, 0, 0.06).rotation.x = 0;
  rod(g, k.dark, V(-0.12, 0, 0.012), V(0.12, 0, 0.012), 0.012, 5);
  return g;
}

/** The seismic profiling experiment's geophone module: a small box with its antenna stub (the ALSEP's cables go out of it). */
export function buildGeophoneModule(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'geophone-module';
  box(g, k.beta, 0.26, 0.2, 0.14, 0, 0, 0.07, 0.02);
  rod(g, k.alu, V(0, 0, 0.14), V(0, 0, 0.32), 0.006, 4);
  return g;
}

/**
 * The Apollo 15 Laser Ranging Retroreflector: 300 fused-silica corner cubes
 * in a 105 x 65 cm array (two panels), tilted towards the Earth on its rear
 * leg (own +x the low side).
 */
export function buildLRRR300(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'lrrr-300';
  box(g, k.alu, 1.1, 0.7, 0.05, 0, 0, 0.025, 0.01);
  const arr = new THREE.Group();
  arr.position.set(0, 0, 0.3);
  arr.rotation.y = 25 * D;
  g.add(arr);
  box(arr, k.alu, 1.05, 0.65, 0.05, 0, 0, 0, 0.008);
  // The cubes as rows of glass strips (300 cubes would be thousands of triangles).
  for (let i = 0; i < 12; i++) box(arr, k.cube, 0.075, 0.6, 0.012, -0.47 + i * 0.0855, 0, 0.027, 0.003);
  rod(g, k.alu, V(-0.48, 0, 0.42), V(-0.5, 0, 0.05), 0.018, 6);
  for (const s of [-0.3, 0.3]) rod(g, k.alu, V(0.45, s, 0.11), V(0.45, s, 0.05), 0.014, 6);
  return g;
}

/** A long-handled tool (hammer, thumper, drill string, scoop) lying along its own x. */
export function buildTool(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'tool';
  rod(g, k.alu, V(-0.55, 0, 0.018), V(0.45, 0, 0.018), 0.016, 6);
  box(g, k.dark, 0.16, 0.08, 0.05, 0.52, 0, 0.025, 0.01);
  box(g, k.dark, 0.12, 0.05, 0.035, -0.58, 0, 0.018, 0.008);
  return g;
}

/** A small aluminium figure (8.5 cm), lying on its back. */
export function buildFigurine(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'figurine';
  box(g, k.steel, 0.085, 0.03, 0.01, 0, 0, 0.005, 0.003);
  box(g, k.steel, 0.02, 0.06, 0.01, 0.02, 0, 0.005, 0.003);
  return g;
}

/** The traverse gravimeter, thrown down: a bright blue box on its side, its handle. */
export function buildTGE(): THREE.Group {
  const k = materials(), g = new THREE.Group();
  g.name = 'tge';
  box(g, tgeBlue(), 0.5, 0.3, 0.28, 0, 0, 0.14, 0.03);
  rod(g, k.alu, V(-0.15, 0, 0.28), V(0.15, 0, 0.28), 0.012, 6);
  return g;
}
