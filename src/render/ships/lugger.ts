// The lugger: the small, cheap privateer (docs/privateer.md 3.7; sim/raiders.ts
// LUGGER for her figures and layout), modelled from art/concepts/lugger-hero.png.
//
// Plain working hardware, worn and patched: from the stern, a small drive bell
// and an eight-sided solid shadow shield; an open truss box round four foil
// tanks in a patchwork of gold and silver blanket; a white crew module with
// square windows, patched with greyer plates and scraps of foil, a domed laser
// turret on its back and a point-defence turret under its belly; dark grey
// radiator panels on booms above and below; bumper plates by the nose; and at
// the nose the same boarding clamp as the privateer's round a docking collar
// and a short tube, whose end is her docking port. Thruster quads at both ends.
//
// Fitted items (sim/arms.ts) are separate groups named arm:<slot>, hidden
// until setArms (render/ships/raiderkit.ts) shows them; their empty mounts
// are part of the hull.
//
// Builder options (docs 3.7, kept modest): radiator booms above and below
// (default) or both to port, and the module's patching heavy or light.
import * as THREE from 'three/webgpu';
import { LUGGER } from '../../sim/raiders';
import { bake } from '../hullkit';
import {
  V, box, clampArms, drive, quiltSphere, lathe, laserTurret, lattice, pdMount, pdTurret, raiderMaterials, rod, slotGroup, sphere,
  thrusterQuad, turretMount, windowPane,
} from './raiderkit';

/** Metres per design unit (the same as the Packet's, so main.ts scales all ships alike). */
export const SCALE = 2.5;
/** Beyond this distance, m, the far model is drawn instead. */
export const LUGGER_FAR = 2000;

export interface LuggerOptions {
  /** Radiator panels on booms: one above and one below (default), or both out to port. */
  radiators?: 'split' | 'port';
  /** Patches on the crew module: many (default, as the render) or few. */
  patches?: 'heavy' | 'light';
  /** Swap to a far model beyond LUGGER_FAR (a THREE.LOD). Default true; previews and checks pass false. */
  lod?: boolean;
}

/** Where each hardpoint's item sits: position and the outward normal of the surface it stands on (metres, ship axes). */
export const LUGGER_SLOTS: Record<string, { p: THREE.Vector3; n: THREE.Vector3 }> = {
  turret1: { p: V(13.5, 0, LUGGER.module.hz), n: V(0, 0, 1) },
  pd1: { p: V(11, 0, -LUGGER.module.hz), n: V(0, 0, -1) },
  clamp1: { p: V(0, 0, 0), n: V(0, 0, 1) },
  bay1: { p: V(-2, 0, 0), n: V(0, 0, 1) },
};

/** The lugger in metres, origin amidships. Scaled by SCALE like the other ships. */
export function buildLugger(opts: LuggerOptions = {}): THREE.Group {
  const g = new THREE.Group();
  g.name = 'lugger';
  g.scale.setScalar(SCALE);
  const m = new THREE.Group();
  m.scale.setScalar(1 / SCALE);
  g.add(m);
  const near = buildNear(opts, m);
  if (opts.lod === false) m.add(near);
  else {
    const lod = new THREE.LOD();
    lod.name = 'lugger-lod';
    lod.addLevel(near, 0);
    lod.addLevel(buildLuggerFar(), LUGGER_FAR);
    m.add(lod);
  }
  return g;
}

/** A small seeded random, so the patches fall the same way every build. */
function rand(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function buildNear(opts: LuggerOptions, plumeHost: THREE.Object3D): THREE.Group {
  const k = raiderMaterials();
  const L = LUGGER, T = L.truss, M = L.module;
  const root = new THREE.Group();
  root.name = 'lugger-near';
  const hull = new THREE.Group();
  root.add(hull);
  const arms: THREE.Group[] = [];
  const slot = (id: string) => {
    const s = LUGGER_SLOTS[id];
    const grp = slotGroup(root, id, s.p, s.n);
    arms.push(grp);
    return grp;
  };

  // ---- drive and an eight-sided solid shadow shield, ribbed on its aft face.
  drive(hull, plumeHost, k, -26, L.stern, 0.7, 2.6);
  lathe(hull, k.dark, [[-26.3, 0], [-26.3, 1.3], [-25.4, 1.7], [-25.4, 0]], 16);
  lathe(hull, k.shield, [[-25.4, 0], [-25.4, L.shield.r], [-24.8, L.shield.r - 0.2], [-24.8, 0]], 8, 0, 0, false, Math.PI / 8);
  lathe(hull, k.metal, [[-25.5, L.shield.r - 0.15], [-25.5, L.shield.r + 0.12], [-24.9, L.shield.r + 0.12], [-24.9, L.shield.r - 0.15], [-25.5, L.shield.r - 0.15]], 8, 0, 0, false, Math.PI / 8);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    rod(hull, k.metal, V(-25.5, 1.3 * Math.cos(a), 1.3 * Math.sin(a)), V(-25.5, (L.shield.r - 0.4) * Math.cos(a), (L.shield.r - 0.4) * Math.sin(a)), 0.1, 5);
  }

  // ---- the open truss box round the tanks: longerons at its corners, frames, diagonals on each face.
  const corners: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const frames = [T.x0, -19.5, -11.75, -2.8, T.x1];
  const at = (x: number, cy: number, cz: number) => V(x, cy * T.hy, cz * T.hz);
  for (const [cy, cz] of corners) rod(hull, k.truss, at(T.x0, cy, cz), at(T.x1, cy, cz), 0.16, 6);
  for (let f = 0; f < frames.length; f++) {
    const x = frames[f];
    for (let c = 0; c < 4; c++) rod(hull, k.truss, at(x, ...corners[c]), at(x, ...corners[(c + 1) % 4]), 0.12, 5);
    if (f === frames.length - 1) break;
    const x1 = frames[f + 1];
    for (let c = 0; c < 4; c++) {
      const [p, n] = (f + c) % 2 ? [corners[c], corners[(c + 1) % 4]] : [corners[(c + 1) % 4], corners[c]];
      rod(hull, k.truss, at(x, ...p), at(x1, ...n), 0.09, 4);
    }
    // A mid-height rail along each flank, for the tank straps.
    for (const s of [1, -1]) rod(hull, k.truss, V(x, s * T.hy, 0), V(x1, s * T.hy, 0), 0.1, 5);
  }
  // A short frame from the shield to the truss, and the thrust tube down its middle.
  for (const [cy, cz] of corners) rod(hull, k.truss, V(-24.8, cy * 2.2, cz * 2.6), at(T.x0, cy, cz), 0.14, 6);
  lathe(hull, k.metal, [[-24.8, 0.9], [T.x1, 0.9]], 12);

  // ---- four foil tanks, patchwork blanket, strapped to the truss; feed pipes aft.
  const K = L.tanks;
  K.xs.forEach((x, i) => {
    for (const s of [1, -1]) {
      quiltSphere(hull, k, K.r, x, 0, s * K.z, 11 + i * 2 + (s > 0 ? 0 : 1), 7);
      for (const y of [1, -1]) rod(hull, k.metal, V(x, y * T.hy, s * K.z), V(x, y * K.r * 0.75, s * K.z), 0.1, 5);
      rod(hull, k.metal, V(x, 0, s * T.hz), V(x, 0, s * (K.z + K.r * 0.8)), 0.1, 5);
      rod(hull, k.copper, V(x - K.r * 0.6, 0.6, s * (K.z - K.r * 0.7)), V(-24.8, 0.6, s * 1.0), 0.09, 5);
    }
  });

  // ---- the crew module: white, chamfered, a tapered nose; windows; patches and foil scraps; rails.
  box(hull, k.white, M.x1 - M.x0, 2 * M.hy, 2 * M.hz, (M.x0 + M.x1) / 2, 0, 0, 0.8);
  const nose = 2.2, cr = Math.hypot(M.hy, M.hz) - 0.5;
  lathe(hull, k.white, [[M.x1 - 0.05, cr], [M.x1 + nose, cr * 0.62], [M.x1 + nose, 0]], 4, 0, 0, false, Math.atan2(M.hz, M.hy));
  for (const s of [1, -1]) for (let i = 0; i < 5; i++) windowPane(hull, k, 6 + i * 2.6, s * (M.hy + 0.01), 1.0, V(0, s, 0), 0.85, (i + (s > 0 ? 0 : 1)) % 3 !== 0);
  const r = rand(opts.patches === 'light' ? 3 : 7);
  const nPatch = opts.patches === 'light' ? 5 : 14;
  for (let i = 0; i < nPatch; i++) {
    const face = i % 4, w = 1.6 + r() * 2.6, h = 1.2 + r() * 1.8, x = M.x0 + 1.5 + r() * (M.x1 - M.x0 - 3);
    const mat = i % 5 === 3 ? k.gold : k.patch;
    if (face < 2) {
      const s = face === 0 ? 1 : -1, z = -M.hz + 1.2 + r() * (2 * M.hz - 2.4);
      if (z - h / 2 < 1.65 && z + h / 2 > 0.35 && x + w / 2 > 5 && x - w / 2 < 17.5) continue; // not over the windows
      box(hull, mat, w, 0.08, h, x, s * (M.hy + 0.03), z, 0.02);
    } else {
      const s = face === 2 ? 1 : -1, y = -M.hy + 1.2 + r() * (2 * M.hy - 2.4);
      box(hull, mat, w, h, 0.08, x, y, s * (M.hz + 0.03), 0.02);
    }
  }
  for (const s of [1, -1]) rod(hull, k.metal, V(M.x0 + 1, s * (M.hy - 0.6), M.hz + 0.35), V(M.x1 - 2, s * (M.hy - 0.6), M.hz + 0.35), 0.035, 5);
  // Running lights and a whip antenna.
  for (const s of [1, -1]) sphere(hull, s > 0 ? k.red : k.green, 0.16, M.x1 - 1, s * (M.hy - 0.4), M.hz + 0.05, 8, 6);
  rod(hull, k.metal, V(M.x0 + 3, -2, M.hz), V(M.x0 + 3, -2, M.hz + 3), 0.04, 4);
  // Bumper plates stood off the nose, above and below, on posts.
  for (const s of [1, -1]) {
    const pl = box(hull, k.patch, 4.2, 3.0, 0.14, M.x1 - 2.6, 0, s * (M.hz + 1.4), 0.04);
    pl.rotation.y = s * 0.3;
    for (const x of [M.x1 - 4, M.x1 - 1.2]) rod(hull, k.metal, V(x, 0, s * M.hz), V(x, 0, s * (M.hz + 1.1 + (x - M.x1 + 2.6) * 0.3 * -1)), 0.07, 5);
  }

  // ---- radiators: two dark grey panels on lattice booms, above and below (or both out to port).
  const panel = (x0: number, x1: number, y: number, z: number, faceY: boolean, root0: THREE.Vector3) => {
    const p = box(hull, k.radiator, x1 - x0, faceY ? 0.1 : 3.2, faceY ? 3.2 : 0.1, (x0 + x1) / 2, y, z, 0.02);
    p.userData.radiator = true;
    rod(hull, k.metal, V(x0, y, z), V(x1, y, z), 0.09, 5); // header
    lattice(hull, k.truss, root0, V((x0 + x1) / 2 + 2, y * 0.98, z * 0.98), 0.45, 0.45, 0.8);
  };
  if (opts.radiators === 'port') {
    panel(-12, 3, 10.5, 2, false, V(-2.8, T.hy, 2));
    panel(-15, 0, 10.5, -2.5, false, V(-11.75, T.hy, -2.5));
  } else {
    panel(-13, 3, 0, 11.5, true, V(-2.8, 0, T.hz));
    panel(-16, 0, 0, -11.5, true, V(-11.75, 0, -T.hz));
  }

  // ---- hardpoints: the turret on her back, point defence under her belly, the bay inside.
  turretMount(hull, k, LUGGER_SLOTS.turret1.p, LUGGER_SLOTS.turret1.n, 1.75);
  laserTurret(slot('turret1'), k, 1.6);
  pdMount(hull, k, LUGGER_SLOTS.pd1.p, LUGGER_SLOTS.pd1.n, 0.6);
  pdTurret(slot('pd1'), k, 0.45);
  slot('bay1');

  // ---- nose: clamp ring (its mount), docking collar and a short tube to the port face; the arms are the fitted clamp.
  const C = L.clamp;
  lathe(hull, k.metal, [[M.x1 + nose - 0.1, 0], [M.x1 + nose - 0.1, 2.1], [C.x + 0.3, 2.1], [C.x + 0.3, 1.6], [C.x + 1.2, 1.4], [C.x + 1.2, 0]], 28);
  lathe(hull, k.metal, [[C.x + 1.2, 1.0], [L.bow - 1.0, 1.0]], 20);
  lathe(hull, k.hazard, [[L.bow - 1.0, 1.15], [L.bow - 0.12, 1.15]], 20);
  lathe(hull, k.metal, [[L.bow - 1.0, 1.0], [L.bow - 1.0, 1.15]], 20);
  lathe(hull, k.metal, [[L.bow - 0.12, 1.15], [L.bow - 0.12, 1.25], [L.bow, 1.25], [L.bow, 0]], 20);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    box(hull, k.dark, 0.7, 0.7, 0.6, C.x, 2.1 * Math.cos(a), 2.1 * Math.sin(a), 0.06); // the arms' hinge seats
    box(hull, k.dark, 0.4, 0.3, 0.3, L.bow - 0.3, 1.05 * Math.cos(a + Math.PI / 4), 1.05 * Math.sin(a + Math.PI / 4), 0.04); // latches
  }
  clampArms(slot('clamp1'), k, C.x, C.reach, 0, 2.1, 4.0, 2.0, 0.42, 0);

  // ---- thruster quads: four round the module's forward corners, four at the truss's after corners.
  const q = 1 / Math.hypot(M.hy, M.hz);
  for (const [y, z] of corners) {
    thrusterQuad(hull, k, M.x1 - 3.2, y * (M.hy + 0.55), z * (M.hz + 0.55), y * M.hy * q, z * M.hz * q, 1.3, 0.7);
    const t = 1 / Math.hypot(T.hy, T.hz);
    thrusterQuad(hull, k, T.x0 + 1.2, y * (T.hy + 0.5), z * (T.hz + 0.5), y * T.hy * t, z * T.hz * t, 1.3, 0.7);
  }
  sphere(hull, k.lamp, 0.18, -24.8, 0, L.shield.r + 0.25, 8, 6);

  bake(hull, 1);
  for (const a of arms) a.visible = false;
  return root;
}

/** Her far model (beyond LUGGER_FAR): the same outline in a few hundred triangles. */
export function buildLuggerFar(): THREE.Group {
  const k = raiderMaterials();
  const L = LUGGER, T = L.truss, M = L.module;
  const g = new THREE.Group();
  g.name = 'lugger-far';
  const hull = new THREE.Group();
  g.add(hull);
  lathe(hull, k.bellOut, [[L.stern, 2.6], [-26, 0.9]], 8);
  lathe(hull, k.shield, [[-25.4, 0], [-25.4, L.shield.r], [-24.8, L.shield.r], [-24.8, 0]], 8, 0, 0, false, Math.PI / 8);
  for (const x of L.tanks.xs) for (const s of [1, -1]) lathe(hull, s > 0 ? k.gold : k.silver, [[x - L.tanks.r, 0], [x - 1, L.tanks.r], [x + 1, L.tanks.r], [x + L.tanks.r, 0]], 6, 0, s * L.tanks.z);
  box(hull, k.truss, T.x1 - T.x0, 0.3, 2 * T.hz, (T.x0 + T.x1) / 2, T.hy, 0, 0.05);
  box(hull, k.truss, T.x1 - T.x0, 0.3, 2 * T.hz, (T.x0 + T.x1) / 2, -T.hy, 0, 0.05);
  box(hull, k.white, M.x1 - M.x0 + 2, 2 * M.hy, 2 * M.hz, (M.x0 + M.x1) / 2 + 1, 0, 0, 0.5);
  for (const s of [1, -1]) box(hull, k.radiator, 16, 0.2, 3.2, -5, 0, s * 11.5, 0.05);
  lathe(hull, k.metal, [[M.x1 + 2, 2.1], [L.clamp.x + 1, 2.1], [L.clamp.x + 1, 1], [L.bow, 1], [L.bow, 0]], 8);
  bake(hull, 1);
  return g;
}
