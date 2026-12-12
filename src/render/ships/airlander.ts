// The lighter: the air lander (sim/shipclass.ts LIGHTER, docs/atmospheres.md
// 4.2, art/concepts/airlander.png). A tall slender rocket, 9 m across and 50 m
// from engine exits to docking port: a charcoal tiled heat shield down the
// whole of one side (the windward side on entry, ship -Z), white thermal
// paint on the other; two small fins near the nose and two larger ones near
// the tail on the shield's edges, each on a hinge along the hull so it can
// swing towards the lee to trim and steer; six engines in the skirt (three
// gimballed landing engines inside, three larger bells round them); four legs
// that fold flat along the hull and swing out and down to land; crew windows
// and the docking port at the nose; thruster quads fore and aft. Functional
// markings only.
//
// Axes as for the pinnace: +X is the thrust axis and, standing, local up (the
// engines fire towards -X, the docking port faces +X); +Y "port", +Z the lee
// (windows, cargo door), -Z the heat shield. Like buildPacket the returned
// group is scaled by SCALE; the parts are laid out in metres inside it. The
// origin is LIGHTER.foot (22 m) above the soles of the deployed feet.
//
// Moving parts are named children: 'fin-fore-port', 'fin-fore-stbd',
// 'fin-aft-port', 'fin-aft-stbd' (setFins), 'legs' (setLighterLegs), and the
// hidden 'plume' at the engine exits. Everything else is merged per material.
import * as THREE from 'three/webgpu';
import { bake, bellMaterial, chamferBox, glass, glow, revolve, rodMesh, shieldTile, surface } from '../hullkit';
import { LIGHTER } from '../../sim/shipclass';

/** Metres per design unit (the same as the Packet's). */
export const SCALE = 2.5;

const R = LIGHTER.radius;
/** Tiles stand this proud of the hull skin, m. */
const TILE = 0.05;
/** The engine exits, the skirt's bottom (base plate), the nose cap and the port face, m along x. */
const EXIT = -LIGHTER.bells, BASE = LIGHTER.skirt - 0.3, CAP = 28.8, PORT = LIGHTER.port;
/** The legs' hinge, on the hull, and their feet (m along x, and radius). */
const HINGE_X = -13.5, HINGE_R = 4.85, FOOT_X = -LIGHTER.foot, FOOT_R = LIGHTER.span;
const LEG_LEN = Math.hypot(FOOT_X - HINGE_X, FOOT_R - HINGE_R);
const LEG_OPEN = Math.PI - Math.atan2(FOOT_R - HINGE_R, HINGE_X - FOOT_X);
/** Fin hinge line, m from the axis. */
const FIN_R = 4.8;

/** The hull's radius at x (cylinder, then the ogive nose to the cap). */
export function hullRadius(x: number): number {
  if (x <= LIGHTER.shoulder) return R;
  const t = Math.min(1, (x - LIGHTER.shoulder) / (CAP - LIGHTER.shoulder));
  return 1.25 + (R - 1.25) * Math.pow(1 - Math.pow(t, 1.9), 0.62);
}

interface Kit {
  white: THREE.Material;
  tiles: THREE.Material;
  grey: THREE.Material;
  dark: THREE.Material;
  bright: THREE.Material;
  dust: THREE.Material;
  bellOut: THREE.Material;
  bellIn: THREE.Material;
  glass: THREE.Material;
  lit: THREE.Material;
  amber: THREE.Material;
  red: THREE.Material;
  green: THREE.Material;
}
let kit: Kit | null = null;
/** The shared materials (made on first use, so importing this module needs no GPU or DOM). */
function materials(): Kit {
  return (kit ??= {
    white: surface({ name: 'lighter-white', color: 0xdddbd5, detail: 'plating', roughness: 0.5, metalness: 0.05, wear: 0.12, grime: 0.35 }),
    tiles: surface({ name: 'lighter-tiles', color: 0x3d3e41, detail: 'tiles', roughness: 0.78, metalness: 0, wear: 0.3, grime: 0.3, bare: 0xcdc8be }),
    grey: surface({ name: 'lighter-grey', color: 0x8e9196, detail: 'machinery', roughness: 0.45, metalness: 0.7, wear: 0.15, grime: 0.35 }),
    dark: surface({ name: 'lighter-dark', color: 0x2f3033, detail: 'machinery', roughness: 0.6, metalness: 0.45, wear: 0.25, grime: 0.3 }),
    bright: surface({ name: 'lighter-bright', color: 0xb9bcc0, detail: 'machinery', roughness: 0.3, metalness: 0.85, grime: 0.3 }),
    dust: surface({ name: 'lighter-dust', color: 0x8f877c, detail: 'machinery', roughness: 0.9, metalness: 0.25, grime: 0.8 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    glass: glass('lighter-glass'),
    lit: glow(0xd9b47a, 'lighter-window-lit'),
    amber: glow(0xffb347, 'lighter-beacon'),
    red: glow(0xff3020, 'lighter-light-port'),
    green: glow(0x30ff60, 'lighter-light-stbd'),
  });
}

/**
 * For the software previews (preview.test.ts) only: give the tile material a
 * flat albedo map of its tile pattern, so the hexagons show without a GPU.
 */
export function previewTiles(): void {
  const m = materials().tiles;
  if (m.userData.previewMap) return;
  const t = shieldTile();
  const S = t.size, data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const a = Math.min(1, t.mask[i * 4] * 2 * (0.3 + 0.7 * t.mask[i * 4 + 2]) * 0.8);
    const c = t.mask[i * 4 + 3] > 0.8 ? 255 : Math.round(255 * Math.pow(a, 1 / 2.2));
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = c;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, S, S);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  m.userData.previewMap = tex;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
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
 * A part of the hull's skin from a revolve, with its detail uvs set to metres
 * over the tile: round the hull at the full radius (so the pattern is not
 * stretched on the cylinder and closes up gently over the nose), and along it
 * by length of profile.
 */
function skin(profile: [number, number][], sides: number, arc: number, a0: number, tile: number): THREE.BufferGeometry {
  const geo = revolve(profile, sides, false, arc, a0);
  let L = 0;
  for (let k = 1; k < profile.length; k++) L += Math.hypot(profile[k][0] - profile[k - 1][0], profile[k][1] - profile[k - 1][1]);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * arc * R) / tile, (uv.getY(i) * L) / tile);
  return geo;
}

/**
 * The step where the tiles end at an edge of the shield (angle 0 or pi): a
 * strip standing TILE high out of the skin along the profile, facing the lee.
 */
function shieldEdge(profile: [number, number][], a: number): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  const c = Math.cos(a), s = Math.sin(a);
  const P = (x: number, r: number) => [x, r * c, r * s];
  for (let k = 0; k + 1 < profile.length; k++) {
    const [x0, r0] = profile[k], [x1, r1] = profile[k + 1];
    const q = [P(x0, r0), P(x1, r1), P(x1, r1 + TILE), P(x0, r0 + TILE)];
    for (const t of [[0, 1, 2], [0, 2, 3]]) {
      let [A, B, C] = t.map((i) => q[i]);
      const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      if (e1[0] * e2[1] - e1[1] * e2[0] < 0) [B, C] = [C, B]; // wind to face +Z
      for (const v of [A, B, C]) { pos.push(...v); nor.push(0, 0, 1); uv.push(0, 0); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Where a point on the hull's skin is, and its outward normal, at x and angle a (from +Y towards +Z). */
function onHull(x: number, a: number, lift = 0): { p: THREE.Vector3; n: THREE.Vector3 } {
  const r = hullRadius(x), dr = (hullRadius(x + 0.05) - hullRadius(x - 0.05)) / 0.1;
  const n = V(-dr, Math.cos(a), Math.sin(a)).normalize();
  return { p: V(x, r * Math.cos(a), r * Math.sin(a)).addScaledVector(n, lift), n };
}
/** A group sitting on the hull at x, angle a: its +Z out of the skin, its +X along the hull towards the nose. */
function onSkin(g: THREE.Object3D, x: number, a: number, lift = 0): THREE.Group {
  const { p, n } = onHull(x, a, lift);
  const along = V(1, 0, 0).addScaledVector(n, -n.x).normalize();
  const side = n.clone().cross(along);
  const s = new THREE.Group();
  s.position.copy(p);
  s.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, side, n));
  g.add(s);
  return s;
}

/** A bell along -X from its throat at x0: heat-tinted outside, sooted inside, a lip ring; chamber and gimbal ring above. */
function bell(g: THREE.Object3D, k: Kit, x0: number, y: number, z: number, throat: number, exit: number, len: number, sides: number) {
  const prof: [number, number][] = [];
  for (let i = 0; i <= 8; i++) { const s = i / 8; prof.push([x0 - s * len, throat + (exit - throat) * Math.pow(s, 0.6)]); }
  add(g, revolve(prof, sides), k.bellIn, 0, y, z, true);
  add(g, revolve(prof.map(([x, r]) => [x, r + 0.04] as [number, number]), sides, true), k.bellOut, 0, y, z, true);
  const xe = x0 - len;
  add(g, revolve([[xe - 0.08, exit], [xe - 0.08, exit + 0.1], [xe + 0.08, exit + 0.1], [xe + 0.08, exit], [xe - 0.08, exit]], sides), k.grey, 0, y, z);
  add(g, revolve([[x0, 0], [x0, throat + 0.25], [x0 + 0.5, throat + 0.15], [x0 + 0.5, 0]], 14), k.dark, 0, y, z); // chamber
  add(g, revolve([[x0 + 0.05, throat + 0.25], [x0 + 0.05, throat + 0.42], [x0 + 0.22, throat + 0.42], [x0 + 0.22, throat + 0.25], [x0 + 0.05, throat + 0.25]], 16), k.grey, 0, y, z);
}

/** A thruster quad, local +Z outboard: housing, cap, four small bells (fore, aft, both ways round). */
function quad(g: THREE.Object3D, k: Kit) {
  box(g, k.dark, 0.9, 0.9, 0.7, 0, 0, 0.15, 0.08);
  box(g, k.grey, 0.6, 0.6, 0.06, 0, 0, 0.5, 0.02);
  const prof: [number, number][] = [[-0.2, 0.1], [-0.07, 0.15], [0.06, 0.19], [0.2, 0.23]];
  const inner = revolve(prof, 10, true), outer = revolve(prof.map(([x, r]) => [x, r + 0.015] as [number, number]), 10);
  const lip = revolve([[0.18, 0.23], [0.18, 0.255], [0.2, 0.255], [0.2, 0.23]], 10);
  for (const d of [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0)]) {
    const n = new THREE.Group();
    n.position.copy(d).multiplyScalar(0.62).add(V(0, 0, 0.2));
    n.quaternion.setFromUnitVectors(V(1, 0, 0), d);
    add(n, outer, k.bellOut, 0, 0, 0, true);
    add(n, inner, k.bellIn, 0, 0, 0, true);
    add(n, lip, k.grey);
    g.add(n);
  }
}

/** A fin: a thick tiled plate on its hinge, in the pivot's frame (+X along the hull, +Y out from it, the hinge line the X axis). */
function finPlate(k: Kit, f: { root: readonly number[]; tip: readonly number[]; span: number }, xMid: number): THREE.Mesh {
  const s = new THREE.Shape();
  s.moveTo(f.root[0] - xMid, 0.15);
  s.lineTo(f.root[1] - xMid, 0.15);
  s.lineTo(f.tip[1] - xMid, f.span);
  s.lineTo(f.tip[0] - xMid, f.span);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 1, curveSegments: 1 });
  geo.translate(0, 0, -0.11);
  return new THREE.Mesh(geo.toNonIndexed(), k.tiles);
}

let template: THREE.Group | null = null;

/** A lighter, legs stowed and fins neutral. Copies share geometry and materials. */
export function buildAirLander(): THREE.Group {
  template ??= makeAirLander();
  const g = template.clone();
  setLighterLegs(g, 0);
  setFins(g, 0, 0);
  return g;
}

function makeAirLander(): THREE.Group {
  const k = materials();
  const outer = new THREE.Group();
  outer.scale.setScalar(SCALE);
  const g = new THREE.Group();
  g.name = 'lighter';
  g.scale.setScalar(1 / SCALE);
  outer.add(g);

  // ---- the hull: white on the lee half (+Z), tiles on the windward half (-Z), skirt to nose cap
  const prof: [number, number][] = [[LIGHTER.skirt, R], [LIGHTER.shoulder, R]];
  for (let i = 1; i <= 14; i++) { const x = LIGHTER.shoulder + ((CAP - LIGHTER.shoulder) * i) / 14; prof.push([x, hullRadius(x)]); }
  add(g, skin(prof, 40, Math.PI, 0, 5), k.white, 0, 0, 0, true);
  add(g, skin(prof.map(([x, r]) => [x, r + TILE] as [number, number]), 40, Math.PI, Math.PI, 6), k.tiles, 0, 0, 0, true);
  for (const a of [0, Math.PI]) add(g, shieldEdge(prof, a), k.dark);
  // The skirt: a ring frame at the bottom, the dark base plate the engines hang from.
  add(g, revolve([[BASE, R - 0.4], [BASE, R + 0.12], [LIGHTER.skirt + 0.9, R + 0.12], [LIGHTER.skirt + 0.9, R + TILE]], 48), k.grey);
  add(g, revolve([[BASE + 0.02, 0], [BASE + 0.02, R - 0.35]], 48), k.dark);
  // Nose cap and docking port: a collar on the cap, the guide ring and hatch face, three guide petals, latches.
  add(g, revolve([[CAP - 0.02, 0], [CAP - 0.02, 1.32], [CAP + 0.1, 1.32], [CAP + 0.1, 0]], 32), k.grey);
  add(g, revolve([[CAP + 0.1, 0], [CAP + 0.1, 1.1], [PORT - 0.35, 1.1], [PORT - 0.35, 0]], 28), k.dark);
  add(g, revolve([[PORT - 0.35, 0.75], [PORT - 0.35, 1.0], [PORT - 0.2, 1.0], [PORT, 0.85], [PORT, 0.6], [PORT, 0]], 28), k.grey);
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Group();
    p.rotation.x = (i * Math.PI * 2) / 3 + 0.3;
    const petal = box(p, k.grey, 0.4, 0.05, 0.36, PORT + 0.12, 0, 0.85, 0.012);
    petal.rotation.y = 0.45;
    g.add(p);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    box(g, k.grey, 0.16, 0.14, 0.14, PORT - 0.25, 1.12 * Math.cos(a), 1.12 * Math.sin(a), 0.02);
  }
  // Amber beacon on the cap, lee side; running lights, red to port (+Y) and green to starboard, on the shoulder.
  box(g, k.dark, 0.3, 0.25, 0.3, CAP, 0, 1.2, 0.03);
  add(g, new THREE.SphereGeometry(0.16, 10, 6), k.amber, CAP + 0.05, 0, 1.38);
  for (const [s, mat] of [[1, k.red], [-1, k.green]] as const) {
    const at = onSkin(g, 22, s > 0 ? 0 : Math.PI, 0.05);
    box(at, k.dark, 0.35, 0.3, 0.2, 0, 0, 0.05, 0.03);
    add(at, new THREE.SphereGeometry(0.11, 8, 6), mat, 0, 0, 0.2);
  }

  // ---- chines: a closeout strip down each edge of the shield, and the fins' hinge fairings over it
  for (const s of [1, -1]) {
    box(g, k.dark, LIGHTER.shoulder - LIGHTER.skirt - 0.4, 0.3, 0.36, (LIGHTER.shoulder + LIGHTER.skirt) / 2, s * (R + 0.04), 0, 0.06);
    for (const f of [LIGHTER.foreFin, LIGHTER.aftFin]) {
      const len = f.root[1] - f.root[0] + 0.6;
      box(g, k.grey, len, 0.6, 0.62, (f.root[0] + f.root[1]) / 2, s * (FIN_R - 0.2), 0, 0.12);
      // The hinge barrel, on the hinge line (so it stays put as the fin swings), and actuator blisters on the lee side.
      rod(g, k.grey, V(f.root[0] + 0.2, s * FIN_R, 0), V(f.root[1] - 0.2, s * FIN_R, 0), 0.24, 10);
      box(g, k.grey, 1.6, 0.5, 0.5, f.root[1] - 1.2, s * (R - 0.05), 0.55, 0.12);
    }
  }
  // The fore fins' fairing follows the nose in: the ogive starts at 20 m, so the fairing is kept below it and the fin's root rides a stub.

  // ---- windows and lee-side fittings
  for (let i = -2; i <= 2; i++) {
    const w = onSkin(g, 24.3, Math.PI / 2 + i * 0.2, 0);
    box(w, k.dark, 0.9, 0.72, 0.12, 0, 0, 0.02, 0.03);
    add(w, new THREE.PlaneGeometry(0.72, 0.54), i === 0 || i === 1 ? k.lit : k.glass, 0, 0, 0.085);
  }
  // A second row of small cabin ports lower down, over the crew deck.
  for (let i = -1; i <= 1; i++) {
    const w = onSkin(g, 19.2, Math.PI / 2 + i * 0.35, 0);
    box(w, k.dark, 0.6, 0.6, 0.1, 0, 0, 0.02, 0.03);
    add(w, new THREE.CircleGeometry(0.22, 16), i === 0 ? k.lit : k.glass, 0, 0, 0.075);
  }
  // Crew hatch and cargo door on the lee side: seams (dark frames standing just proud of the paint), hinges and a handle.
  const door = (x0: number, x1: number, half: number, a = Math.PI / 2) => {
    // A door panel 3 cm proud of the skin, inside a dark seam 6 cm wide.
    const r0 = R + 0.03, r1 = R + 0.06;
    add(g, revolve([[x0 - 0.06, r0], [x1 + 0.06, r0]], 12, false, 2 * (half + 0.06 / R), a - half - 0.06 / R), k.dark);
    add(g, skin([[x0, r1], [x1, r1]], 12, 2 * half, a - half, 5), k.white, 0, 0, 0, true);
    // Its edges, so it does not show as a paper sheet edge-on.
    add(g, revolve([[x0, r0], [x0, r1]], 12, false, 2 * half, a - half), k.white);
    add(g, revolve([[x1, r1], [x1, r0]], 12, false, 2 * half, a - half), k.white);
  };
  door(9, 14, 0.36); // cargo door, 5 m by 3.2 m
  door(15.6, 17.6, 0.13, Math.PI / 2 + 0.75); // crew hatch, 2 m by 1.2 m, beside it
  {
    const h = onSkin(g, 16.6, Math.PI / 2 + 0.75, 0.06);
    box(h, k.grey, 0.12, 0.35, 0.06, 0.1, 0.4, 0.03, 0.02); // handle
    for (const x of [-0.7, 0.7]) box(h, k.grey, 0.22, 0.12, 0.08, x, -0.62, 0.02, 0.02); // hinges
  }
  for (const x of [9.6, 13.4]) for (const s of [-1, 1]) {
    const h = onSkin(g, x, Math.PI / 2 + s * 0.38, 0.06);
    box(h, k.grey, 0.4, 0.16, 0.1, 0, 0, 0.02, 0.02); // the cargo door's hinge and latch blocks
  }
  // Umbilical plates and access panels near the skirt, lee side; lifting points at the shoulder.
  for (const [x, a, sx, sy] of [[-15.6, Math.PI / 2 - 0.25, 1.4, 0.9], [-15.6, Math.PI / 2 + 0.25, 0.9, 0.9], [-4, Math.PI / 2, 0.8, 0.6], [4, Math.PI / 2 + 0.5, 0.6, 0.6], [2, Math.PI / 2 - 0.6, 1.0, 0.5]] as const) {
    const p = onSkin(g, x, a, 0);
    box(p, k.dark, sx, sy, 0.12, 0, 0, 0.03, 0.03);
    box(p, k.grey, sx * 0.5, sy * 0.4, 0.14, 0, 0, 0.06, 0.02);
  }
  for (const a of [Math.PI / 2 - 0.9, Math.PI / 2 + 0.9]) {
    const p = onSkin(g, 19.4, a, 0);
    box(p, k.grey, 0.5, 0.5, 0.18, 0, 0, 0.05, 0.05);
  }

  // ---- thruster quads: three round the nose and three round the waist, all on the lee half (nothing stands proud of
  // the shield): one at the top and one just inside each chine, whose nozzles fire fore, aft and both ways round.
  for (const x of [17.4, 1.2]) for (const a of [0.3, Math.PI / 2, Math.PI - 0.3]) quad(onSkin(g, x, a, 0), k);

  // ---- engines: three gimballed landing engines inside, three larger bells round them
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + (i * 2 * Math.PI) / 3, b = a + Math.PI / 3;
    bell(g, k, BASE - 0.05, 1.5 * Math.cos(a), 1.5 * Math.sin(a), 0.4, 1.05, BASE - 0.05 - EXIT, 24);
    bell(g, k, BASE - 0.05, 3.0 * Math.cos(b), 3.0 * Math.sin(b), 0.45, 1.35, BASE - 0.05 - EXIT, 28);
  }
  // Thrust frame struts round the outer bells' tops, and feed lines.
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    rod(g, k.grey, V(BASE, 3.9 * Math.cos(a), 3.9 * Math.sin(a)), V(BASE - 0.6, 2.2 * Math.cos(a + 0.4), 2.2 * Math.sin(a + 0.4)), 0.08, 6);
  }

  // ---- fixed leg parts: hinge housings on the hull, on the diagonals
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const h = onSkin(g, HINGE_X - 0.3, a, a > Math.PI ? TILE : 0);
    box(h, k.dark, 2.0, 2.8, 0.6, 0, 0, 0.2, 0.1);
  }

  bake(g, 1);

  // ---- fins on their hinges (each its own mesh, to swing)
  for (const [name, f] of [['fore', LIGHTER.foreFin], ['aft', LIGHTER.aftFin]] as const) {
    for (const [side, s] of [['port', 1], ['stbd', -1]] as const) {
      const xMid = (f.root[0] + f.root[1]) / 2;
      const pivot = new THREE.Group();
      pivot.name = `fin-${name}-${side}`;
      pivot.position.set(xMid, s * FIN_R, 0);
      pivot.userData.base = s > 0 ? 0 : Math.PI;
      pivot.userData.sign = s;
      const plate = finPlate(k, f, xMid);
      pivot.add(plate);
      bake(pivot, 1);
      g.add(pivot);
    }
  }

  // ---- legs: four on the diagonals, swinging out and aft from hinges on the hull (as the Packet's)
  const legs = new THREE.Group();
  legs.name = 'legs';
  const L = LEG_LEN;
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const r = V(0, Math.cos(a), Math.sin(a));
    const pivot = new THREE.Group();
    pivot.position.set(HINGE_X, r.y * HINGE_R, r.z * HINGE_R);
    pivot.userData.axis = V(1, 0, 0).cross(r).normalize().toArray(); // (plain numbers: userData is copied through JSON by clone)
    const beam = new THREE.Group();
    const across = V(1, 0, 0).cross(r).normalize();
    beam.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(1, 0, 0), r, across));
    beam.add(rodMesh(k.grey, V(0, 0, -1.15), V(0, 0, 1.15), 0.3, 12)); // hinge pin and knuckles, the width of the A-frame
    box(beam, k.grey, L * 0.55, 0.72, 0.66, L * 0.3, 0, 0, 0.1);
    beam.add(rodMesh(k.grey, V(L * 0.5, 0, 0), V(L * 0.82, 0, 0), 0.42, 12)); // absorber
    beam.add(rodMesh(k.bright, V(L * 0.8, 0, 0), V(L - 0.3, 0, 0), 0.23, 10)); // piston
    box(beam, k.grey, 0.36, 0.95, 0.9, L * 0.52, 0, 0, 0.06); // absorber clamp
    for (const z of [-1, 1]) beam.add(rodMesh(k.grey, V(0.1, 0, z * 1.05), V(L * 0.52, 0, z * 0.3), 0.15, 8)); // the A-frame's side struts
    beam.add(rodMesh(k.grey, V(0.6, 0.4, 0.18), V(L * 0.78, 0.4, 0.18), 0.05, 5)); // hydraulic line
    pivot.add(beam);
    const foot = new THREE.Group();
    foot.name = 'foot';
    foot.position.x = L;
    const fm = new THREE.Group(); // the sole is the foot's x = 0 plane, facing -X
    add(fm, new THREE.SphereGeometry(0.32, 10, 8), k.dust, 0.4, 0, 0);
    add(fm, revolve([[0, 0], [0, 1.2], [0.1, 1.26], [0.3, 1.1], [0.4, 0.4], [0.4, 0]], 20), k.dust);
    for (let j = 0; j < 6; j++) {
      const b = (j * Math.PI) / 3;
      const rib = box(fm, k.dust, 0.24, 0.05, 0.6, 0.27, 0.55 * Math.cos(b), 0.55 * Math.sin(b), 0.01);
      rib.rotation.x = b + Math.PI / 2;
    }
    foot.add(fm);
    pivot.add(foot);
    pivot.userData.flush = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), r).toArray();
    bake(beam, 1);
    bake(fm, 1);
    legs.add(pivot);
  }
  g.add(legs);

  // Plume, shown only while the engines fire (the name main.ts and plume.ts look for): a cone, apex at the exits.
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(4.2, 16, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  plume.name = 'plume';
  plume.rotation.z = -Math.PI / 2;
  plume.position.x = EXIT - 8;
  plume.visible = false;
  g.add(plume);

  return outer;
}

const qa = new THREE.Quaternion(), qf = new THREE.Quaternion(), ax = new THREE.Vector3();
/** Swing the legs: 0 folded along the hull, 1 standing (soles LIGHTER.foot below the origin on a LIGHTER.span circle). */
export function setLighterLegs(model: THREE.Object3D, deploy: number): void {
  const legs = model.getObjectByName('legs');
  if (!legs) return;
  const d = Math.min(1, Math.max(0, deploy));
  if (legs.userData.deploy === d) return;
  legs.userData.deploy = d;
  const s = Math.min(1, d / 0.6);
  const level = s * s * (3 - 2 * s);
  for (const pivot of legs.children) {
    pivot.quaternion.setFromAxisAngle(ax.fromArray(pivot.userData.axis as number[]), d * LEG_OPEN);
    const foot = pivot.getObjectByName('foot')!;
    qa.copy(pivot.quaternion).invert();
    foot.quaternion.copy(qf.fromArray(pivot.userData.flush as number[])).slerp(qa, level);
  }
}

/** The fins' greatest swing towards the lee, rad. */
export const FIN_MAX = (75 * Math.PI) / 180;
/**
 * Set the fins: each pair's swing from flat out sideways (0) towards the lee
 * (positive, up to FIN_MAX), both fins of a pair alike, or each fin by name
 * with setFin.
 */
export function setFins(model: THREE.Object3D, fore: number, aft: number): void {
  for (const side of ['port', 'stbd']) {
    setFin(model, `fin-fore-${side}`, fore);
    setFin(model, `fin-aft-${side}`, aft);
  }
}
export function setFin(model: THREE.Object3D, name: string, swing: number): void {
  const p = model.getObjectByName(name);
  if (!p) return;
  const a = Math.min(FIN_MAX, Math.max(-0.1, swing));
  p.rotation.set((p.userData.base as number) + (p.userData.sign as number) * a, 0, 0);
}
