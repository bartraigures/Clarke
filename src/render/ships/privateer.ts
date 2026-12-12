// The privateer (docs/privateer.md 3.1 and 3.6; sim/raiders.ts PRIVATEER for
// her figures and layout), modelled from art/concepts/privateer-hero.png, with
// one change the owner asked for: the shadow shield is solid plate, not the
// render's sail-like fabric.
//
// Plain working hardware, as photographed: from the stern, a drive bell and a
// solid shadow shield; a cluster of foil-wrapped spherical tanks (gold above,
// silver below); the white crew drum with square windows and antenna masts;
// the long open truss spine with the coilgun's copper coil stack down its
// core, dark grey radiator panels folded flat along its top and flanks, and an
// open drone bay slung under it at the waist; the white forward block with
// stand-off bumper plates on its flanks and belly; two domed laser turrets on
// top; and at the bow the boarding clamp's four lattice arms round a docking
// collar and a telescoping tube, whose end is her docking port. Thruster quads
// at the bow and the stern. Functional markings only: hazard bands at the
// tube's end, the clamp pads and the muzzle.
//
// Fitted items (sim/arms.ts) are separate groups named arm:<slot>, hidden
// until setArms (render/ships/raiderkit.ts) shows them; their empty mounts
// are part of the hull.
//
// Builder options (docs 3.7, kept modest): radiators long or short, and the
// drone bay open or plated over (a hunter's build, no cradles).
import * as THREE from 'three/webgpu';
import { PRIVATEER } from '../../sim/raiders';
import { bake } from '../hullkit';
import {
  V, add, box, clampArms, coilgun, drive, drone, foilSphere, handrail, lathe, laserTurret, lattice, pdMount, pdTurret, raiderMaterials, rod,
  slotGroup, sphere, thrusterQuad, turretMount, windowPane,
} from './raiderkit';

/** Metres per design unit (the same as the Packet's, so main.ts scales all ships alike). */
export const SCALE = 2.5;
/** Beyond this distance, m, the far model is drawn instead. */
export const PRIVATEER_FAR = 3000;

export interface PrivateerOptions {
  /** Radiator panels folded along the spine: the full length, or a short set forward of the drum. Default 'long'. */
  radiators?: 'long' | 'short';
  /** The drone bay: open cradles (default) or plated over (no drones carried; the cradles still take them when fitted). */
  bay?: 'open' | 'plated';
  /** Swap to a far model beyond PRIVATEER_FAR (a THREE.LOD). Default true; previews and checks pass false. */
  lod?: boolean;
}

/** Where each hardpoint's item sits: position and the outward normal of the surface it stands on (metres, ship axes). */
export const PRIVATEER_SLOTS: Record<string, { p: THREE.Vector3; n: THREE.Vector3 }> = (() => {
  const P = PRIVATEER, S = P.spine.half, B = P.block.half;
  const out: Record<string, { p: THREE.Vector3; n: THREE.Vector3 }> = {
    spinal1: { p: V(0, 0, P.coil.z), n: V(0, 0, 1) },
    turret1: { p: V(10, 0, S + 0.9), n: V(0, 0, 1) },
    turret2: { p: V(28, 0, B), n: V(0, 0, 1) },
    clamp1: { p: V(0, 0, 0), n: V(0, 0, 1) },
    bay1: { p: V(-17, 0, 0), n: V(0, 0, 1) },
  };
  const r = Math.SQRT1_2;
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([y, z], i) => {
    out[`pd${i + 1}`] = { p: V(31, y * (B - 0.55), z * (B - 0.55)), n: V(0, y * r, z * r) };
  });
  // Six drones in the bay under the spine: three across, two deep.
  let i = 0;
  for (const z of [-5.3, -7.2]) for (const y of [2.15, 0, -2.15]) out[`drone${++i}`] = { p: V(0, y, z), n: V(0, 0, 1) };
  return out;
})();

/** The privateer in metres, origin amidships. Scaled by SCALE like the other ships. */
export function buildPrivateer(opts: PrivateerOptions = {}): THREE.Group {
  const g = new THREE.Group();
  g.name = 'privateer';
  g.scale.setScalar(SCALE);
  const m = new THREE.Group(); // everything below is in metres
  m.scale.setScalar(1 / SCALE);
  g.add(m);
  const near = buildNear(opts, m);
  if (opts.lod === false) m.add(near);
  else {
    const lod = new THREE.LOD();
    lod.name = 'privateer-lod';
    lod.addLevel(near, 0);
    lod.addLevel(buildPrivateerFar(), PRIVATEER_FAR);
    m.add(lod);
  }
  return g;
}

function buildNear(opts: PrivateerOptions, plumeHost: THREE.Object3D): THREE.Group {
  const k = raiderMaterials();
  const P = PRIVATEER, S = P.spine.half, B = P.block.half;
  const root = new THREE.Group();
  root.name = 'privateer-near';
  const hull = new THREE.Group();
  root.add(hull);
  const arms: THREE.Group[] = [];
  const slot = (id: string) => {
    const s = PRIVATEER_SLOTS[id];
    const grp = slotGroup(root, id, s.p, s.n);
    arms.push(grp);
    return grp;
  };

  // ---- drive and the solid shadow shield.
  drive(hull, plumeHost, k, -41.2, P.stern, 1.0, 3.6);
  lathe(hull, k.dark, [[-41.6, 0], [-41.6, 1.8], [-40.6, 2.4], [-40.6, 0]], 16); // chamber
  lathe(hull, k.shield, [[-40.5, 0], [-40.5, P.shield.r], [-39.7, P.shield.r - 0.3], [-39.7, 0]], 48);
  lathe(hull, k.metal, [[-40.6, P.shield.r - 0.2], [-40.6, P.shield.r + 0.15], [-39.9, P.shield.r + 0.15], [-39.9, P.shield.r - 0.2], [-40.6, P.shield.r - 0.2]], 48);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    rod(hull, k.metal, V(-40.6, 1.5 * Math.cos(a), 1.5 * Math.sin(a)), V(-40.6, (P.shield.r - 0.3) * Math.cos(a), (P.shield.r - 0.3) * Math.sin(a)), 0.14, 6); // ribs on the aft face
    rod(hull, k.truss, V(-39.6, 3 * Math.cos(a), 3 * Math.sin(a)), V(-37, 2.2 * Math.cos(a), 2.2 * Math.sin(a)), 0.13, 6); // thrust frame struts
  }
  lathe(hull, k.dark, [[-39.7, 0], [-39.7, 3.2], [-37, 2.6], [-37, 0]], 16); // thrust frame collar onto the spine

  // ---- tanks: eight foil spheres on the diagonals in two rings, gold above, silver below, strapped to a thrust tube
  // that runs from the shield to the crew drum (the open spine starts at the drum).
  lathe(hull, k.metal, [[-39.7, 1.6], [P.spine.x0 + 0.5, 1.6]], 16);
  for (const x of [-37, -31, P.spine.x0 - 0.6]) lathe(hull, k.dark, [[x - 0.3, 1.6], [x - 0.3, 2.0], [x + 0.3, 2.0], [x + 0.3, 1.6]], 16);
  const tr = 2.9, td = 3.6;
  for (const x of [-34, -27.4]) {
    for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const ty = td * y, tz = td * z;
      foilSphere(hull, k, tr, x, ty, tz, 1, z > 0, 22); // gold above, silver below, as the render
      // Two straps from the tube to each tank, either side of its girth.
      for (const dx of [-1.1, 1.1]) rod(hull, k.truss, V(x + dx, 1.4 * y, 1.4 * z), V(x + dx * 0.8, ty - 0.55 * tr * y, tz - 0.55 * tr * z), 0.13, 6);
    }
  }
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) rod(hull, k.dark, V(-36.6, y * 2.4, z * 2.4), V(-39.7, y * 1.2, z * 1.2), 0.2, 6); // feeds

  // ---- the spine: an open lattice from the shield to the forward block.
  lattice(hull, k.truss, V(P.spine.x0, 0, 0), V(P.spine.x1, 0, 0), 2 * S, 2 * S, 3.2);
  for (const [y, z, r] of [[S - 0.5, S - 0.5, 0.16], [-(S - 0.5), S - 0.5, 0.13]] as const) rod(hull, k.dark, V(P.spine.x0, y, z), V(P.block.x0, y, z), r, 8); // pipe runs
  for (const s of [1, -1]) handrail(hull, k.metal, V(-10, s * S, -S), V(17, s * S, -S), V(0, s, 0), 0.4);

  // ---- the crew drum: a white drum with rounded ends round the spine, square windows, antenna masts on top.
  const D = P.drum, dr = D.r;
  const drum: [number, number][] = [[D.x0, 1.6]]; // (from the thrust tube: the aft face closes round it)
  for (let i = 0; i <= 5; i++) { const a = (i / 5) * (Math.PI / 2); drum.push([D.x0 + 2 - 2 * Math.cos(a), dr * 0.55 + dr * 0.45 * Math.sin(a)]); }
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); drum.push([D.x1 - 3.5 + 3.5 * Math.sin(a), i === 6 ? 0 : dr * Math.cos(a)]); }
  lathe(hull, k.white, drum, 40);
  for (const x of [D.x0 + 3, D.x0 + 6.5, D.x1 - 3.5]) lathe(hull, k.metal, [[x - 0.15, dr], [x - 0.15, dr + 0.08], [x + 0.15, dr + 0.08], [x + 0.15, dr]], 40); // frames
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.3, c = Math.cos(a), s = Math.sin(a);
    if (s < -0.5) continue; // none on her belly
    for (const x of [D.x0 + 4.7, D.x0 + 8.2]) {
      const n = V(0, c, s);
      const w = add(hull, new THREE.PlaneGeometry(0.9, 0.9), (i + (x > -16 ? 1 : 0)) % 3 ? k.glass : k.lit, x, c * (dr + 0.03), s * (dr + 0.03));
      w.quaternion.setFromUnitVectors(V(0, 0, 1), n);
    }
  }
  rod(hull, k.metal, V(D.x0 + 6, 0.8, dr), V(D.x0 + 6, 0.8, dr + 4.5), 0.07, 5);
  rod(hull, k.metal, V(D.x0 + 8, -1.4, dr - 0.1), V(D.x0 + 8, -1.4, dr + 2.6), 0.05, 4);
  sphere(hull, k.white, 0.5, D.x0 + 6, 0.8, dr + 4.6, 10, 8);
  box(hull, k.dark, 1.6, 1.2, 0.8, D.x0 + 10, 2.4, dr - 0.5, 0.1);
  // Hatch with its hazard surround on the port side.
  box(hull, k.hazard, 1.9, 0.1, 2.3, D.x0 + 10.4, dr * 0.72, -dr * 0.68, 0.02).rotation.x = -0.76;

  // ---- radiators: dark grey panels folded flat along the spine's top and its upper flanks, on hinge spars.
  const rx0 = opts.radiators === 'short' ? -2 : -10.5, rx1 = 7.4;
  const top = (x0: number, x1: number) => {
    box(hull, k.radiator, x1 - x0, 2 * S - 0.4, 0.1, (x0 + x1) / 2, 0, S + 0.25, 0.02);
    rod(hull, k.metal, V(x0, S - 0.1, S + 0.25), V(x1, S - 0.1, S + 0.25), 0.1, 6);
  };
  const flank = (x0: number, x1: number, s: number) => {
    box(hull, k.radiator, x1 - x0, 0.1, S * 0.9, (x0 + x1) / 2, s * (S + 0.25), S * 0.45 - 0.2, 0.02);
    rod(hull, k.metal, V(x0, s * (S + 0.25), S - 0.05), V(x1, s * (S + 0.25), S - 0.05), 0.09, 6); // hinge
    rod(hull, k.metal, V(x0, s * (S + 0.3), -0.25), V(x1, s * (S + 0.3), -0.25), 0.07, 5); // coolant header
  };
  const mid = (rx0 + rx1) / 2;
  for (const [a, b] of [[rx0, mid - 0.2], [mid + 0.2, rx1]]) {
    top(a, b);
    for (const s of [1, -1]) flank(a, b, s);
  }

  // ---- the spinal mount, empty: saddles along the spine's core that the coils sit in, and the muzzle's port in the block's face.
  const C = P.coil;
  for (let x = C.x0 + 1; x < P.block.x0; x += 5.2) {
    box(hull, k.dark, 0.5, 2.6, 0.35, x, 0, C.z - C.r - 0.25, 0.05);
    for (const s of [1, -1]) rod(hull, k.truss, V(x, s * 1.2, C.z - C.r - 0.2), V(x, s * (S - 0.05), -S + 0.05), 0.1, 5);
  }
  lathe(hull, k.dark, [[P.block.x1 + 0.05, C.r + 0.05], [P.block.x1 + 0.05, C.r * 0.6]], 20, 0, C.z);
  lathe(hull, k.hazard, [[P.block.x1 - 0.02, C.r + 0.25], [P.block.x1 + 0.04, C.r + 0.25], [P.block.x1 + 0.04, C.r + 0.05]], 20, 0, C.z);
  coilgun(slot('spinal1'), k, C.x0, C.x1 + 0.1, C.r, C.x0 + 2.4, P.block.x0 - 0.5);

  // ---- drone bay under the spine at the waist: an open frame, its cradles, and the drones (fitted items).
  const DB = { x0: -6, x1: 6, z0: -S, z1: -8.6, hy: S - 0.6 };
  for (const [y, z] of [[1, DB.z1], [-1, DB.z1]]) rod(hull, k.truss, V(DB.x0, y * DB.hy, z), V(DB.x1, y * DB.hy, z), 0.14, 6);
  for (const x of [DB.x0, 0, DB.x1]) {
    for (const s of [1, -1]) rod(hull, k.truss, V(x, s * DB.hy, DB.z0), V(x, s * DB.hy, DB.z1), 0.14, 6);
    rod(hull, k.truss, V(x, DB.hy, DB.z1), V(x, -DB.hy, DB.z1), 0.12, 6);
  }
  for (const s of [1, -1]) rod(hull, k.truss, V(DB.x0, s * DB.hy, DB.z0), V(DB.x1, s * DB.hy, DB.z1), 0.09, 4);
  if (opts.bay === 'plated') box(hull, k.white, DB.x1 - DB.x0, 2 * DB.hy, 0.12, 0, 0, DB.z1 - 0.1, 0.03);
  for (let i = 1; i <= 6; i++) {
    const p = PRIVATEER_SLOTS[`drone${i}`].p;
    for (const x of [-3, 3]) box(hull, k.dark, 0.35, 1.4, 0.25, x, p.y, p.z - 0.95, 0.04); // the cradle's saddles
    drone(slot(`drone${i}`), k, 9, 0.8);
  }
  box(hull, k.hazard, 0.25, 2 * DB.hy, 0.6, DB.x1 + 0.2, 0, DB.z1 + 0.3, 0.02);

  // ---- the forward block: white, armoured, tapered to the bow; bumper plates stood off its flanks and belly.
  const F = P.block;
  box(hull, k.white, F.x1 - 4 - F.x0, 2 * B, 2 * B, (F.x0 + F.x1 - 4) / 2, 0, 0, 0.9);
  const cr = B * Math.SQRT2 - 0.35;
  lathe(hull, k.white, [[F.x1 - 4.05, cr], [F.x1, cr * 0.85], [F.x1, 0]], 4, 0, 0, false, Math.PI / 4);
  box(hull, k.dark, F.x1 - 4 - F.x0 + 0.2, 2 * B + 0.2, 0.7, (F.x0 + F.x1 - 4) / 2, 0, -1.2, 0.1); // equipment belt
  for (const s of [1, -1]) {
    // Bumpers: two plates a side on stand-off posts, and one under her belly.
    for (const [x0, x1] of [[15, 21.4], [21.8, 27.2], [27.6, 33]]) {
      const pl = box(hull, k.patch, x1 - x0, 0.15, 2 * B - 2.5, (x0 + x1) / 2, s * (B + 1.0), -0.75, 0.04);
      pl.rotation.x = s * 0.04;
      for (const x of [x0 + 0.8, x1 - 0.8]) for (const z of [-B + 1.6, 1.8]) rod(hull, k.metal, V(x, s * B, z), V(x, s * (B + 0.95), z), 0.08, 5);
    }
    // Windows: the bridge, forward on each flank above the bumpers.
    for (let i = 0; i < 4; i++) windowPane(hull, k, 30.5 - i * 1.5, s * (B + 0.01), B - 1.0, V(0, s, 0), 0.7, i % 2 === 0);
    // Running lights: red to port, green to starboard.
    sphere(hull, s > 0 ? k.red : k.green, 0.18, F.x1 - 4.6, s * (B - 0.3), B + 0.05, 8, 6);
  }
  box(hull, k.patch, 16, 2 * B - 1.8, 0.15, 25, 0, -B - 1.0, 0.04);
  for (const x of [18, 25, 32]) for (const y of [-2, 2]) rod(hull, k.metal, V(x, y, -B), V(x, y, -B - 0.95), 0.08, 5);
  handrail(hull, k.metal, V(F.x0 + 1, B - 0.6, B), V(F.x1 - 5, B - 0.6, B), V(0, 0, 1), 0.35);
  // Sensor turret and a whip antenna on the block's top, aft of the forward turret.
  box(hull, k.dark, 1.4, 1.4, 0.9, 22.5, -2.6, B + 0.45, 0.1);
  sphere(hull, k.white, 0.6, 22.5, -2.6, B + 1.3, 12, 8);
  rod(hull, k.metal, V(21, 2.6, B), V(21, 2.6, B + 3.2), 0.05, 4);
  // Radiator panels laid flat on the block's top, aft of the sensor turret (the hot loop's forward set).
  for (const s of [1, -1]) box(hull, k.radiator, 6.5, B - 0.9, 0.1, 16.6, s * (B / 2 + 0.25), B + 0.06, 0.02);

  // ---- the turret mounts (empty rings) and the turrets.
  const tm = (id: string, r: number) => turretMount(hull, k, PRIVATEER_SLOTS[id].p, PRIVATEER_SLOTS[id].n, r);
  // The forward spine turret stands on a pedestal of plate on the spine's top.
  box(hull, k.white, 4.4, 4.4, 0.9, PRIVATEER_SLOTS.turret1.p.x, 0, S + 0.45, 0.2);
  tm('turret1', 2.1);
  tm('turret2', 2.1);
  laserTurret(slot('turret1'), k, 2.0);
  laserTurret(slot('turret2'), k, 2.0);
  for (let i = 1; i <= 4; i++) {
    const s = PRIVATEER_SLOTS[`pd${i}`];
    // A small pad on the block's chamfered corner, and the turret.
    const pad = box(hull, k.dark, 1.6, 1.6, 0.4, s.p.x, s.p.y - s.n.y * 0.2, s.p.z - s.n.z * 0.2, 0.06);
    pad.quaternion.setFromUnitVectors(V(0, 0, 1), s.n);
    pdMount(hull, k, s.p, s.n, 0.65);
    pdTurret(slot(`pd${i}`), k, 0.5);
  }

  // ---- bow: the clamp's ring (its mount), the docking collar and the telescoping boarding tube; the arms are the fitted clamp.
  const K = P.clamp, zc = K.z;
  lathe(hull, k.metal, [[F.x1 - 0.1, 0], [F.x1 - 0.1, 2.4], [K.x + 0.4, 2.4], [K.x + 0.4, 2.0], [K.x + 1.6, 1.75], [K.x + 1.6, 0]], 32, 0, zc); // clamp ring and collar base
  lathe(hull, k.dark, [[K.x - 0.2, 2.45], [K.x + 0.4, 2.45]], 32, 0, zc);
  // Tube: three nested sections out to the port face, the last with its hazard band and capture ring.
  lathe(hull, k.metal, [[K.x + 1.6, 1.35], [K.x + 4.2, 1.35], [K.x + 4.2, 1.2]], 24, 0, zc);
  lathe(hull, k.metal, [[K.x + 4.2, 1.2], [K.x + 6.6, 1.2], [K.x + 6.6, 1.05]], 24, 0, zc);
  lathe(hull, k.metal, [[K.x + 6.6, 1.05], [P.bow - 1.2, 1.05]], 24, 0, zc);
  lathe(hull, k.hazard, [[P.bow - 1.2, 1.25], [P.bow - 0.15, 1.25]], 24, 0, zc);
  lathe(hull, k.metal, [[P.bow - 1.2, 1.05], [P.bow - 1.2, 1.25]], 24, 0, zc);
  lathe(hull, k.metal, [[P.bow - 0.15, 1.25], [P.bow - 0.15, 1.35], [P.bow, 1.35], [P.bow, 0]], 24, 0, zc);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    box(hull, k.dark, 0.5, 0.35, 0.35, P.bow - 0.35, 1.2 * Math.cos(a), zc + 1.2 * Math.sin(a), 0.04); // latches
    box(hull, k.dark, 0.9, 0.9, 0.7, K.x + 0.1, 2.4 * Math.cos(a), zc + 2.4 * Math.sin(a), 0.08); // the arms' hinge seats, empty
  }
  // Floodlights on the ring, aimed forward.
  for (const a of [0, Math.PI]) add(hull, new THREE.PlaneGeometry(0.4, 0.4), k.lamp, K.x + 0.45, 2.1 * Math.cos(a), zc + 2.1 * Math.sin(a)).rotation.y = Math.PI / 2;
  // The arms on the diagonals, so the coilgun's line (below the tube) passes between the lower two.
  clampArms(slot('clamp1'), k, K.x + 0.1, K.reach, zc, 2.4, 5.4, 2.6, 0.55, Math.PI / 4);
  // (bay1, the heat sink, is inside her: nothing to show.)
  slot('bay1');

  // ---- thruster quads: four at the bow, on short arms at the diagonals; four at the stern between the tanks and the shield.
  const r = Math.SQRT1_2;
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    rod(hull, k.truss, V(F.x1 - 3.5, y * (B - 0.8), z * (B - 0.8)), V(F.x1 - 1.6, y * (B + 0.5), z * (B + 0.5)), 0.22, 6);
    thrusterQuad(hull, k, F.x1 - 1.6, y * (B + 0.8), z * (B + 0.8), y * r, z * r, 1.6, 0.9);
    rod(hull, k.truss, V(-38.4, y * 1.2, z * 1.2), V(-38.4, y * 4.9, z * 4.9), 0.22, 6);
    thrusterQuad(hull, k, -38.4, y * 5.3, z * 5.3, y * r, z * r, 1.6, 0.9);
  }
  // Stern light, white.
  sphere(hull, k.lamp, 0.22, -39.6, 0, P.shield.r + 0.3, 8, 6);

  bake(hull, 1);
  for (const a of arms) a.visible = false;
  return root;
}

/** Her far model (beyond PRIVATEER_FAR): the same outline in a few hundred triangles, for a ship a few pixels long. */
export function buildPrivateerFar(): THREE.Group {
  const k = raiderMaterials();
  const P = PRIVATEER, S = P.spine.half, B = P.block.half;
  const g = new THREE.Group();
  g.name = 'privateer-far';
  const hull = new THREE.Group();
  g.add(hull);
  lathe(hull, k.bellOut, [[P.stern, 3.6], [-41.2, 1.2]], 8);
  lathe(hull, k.shield, [[-40.5, 0], [-40.5, P.shield.r], [-39.7, P.shield.r], [-39.7, 0]], 12);
  for (const z of [1, -1]) lathe(hull, z > 0 ? k.gold : k.silver, [[-37, 0], [-36, 3.6], [-25, 3.6], [-24, 0]], 8, 0, z * 3);
  lathe(hull, k.white, [[P.drum.x0, 3.5], [P.drum.x0 + 2, P.drum.r], [P.drum.x1 - 2, P.drum.r], [P.drum.x1, 3]], 10);
  box(hull, k.truss, P.spine.x1 - P.drum.x1, 2 * S, 2 * S, (P.spine.x1 + P.drum.x1) / 2, 0, 0, 0.2);
  box(hull, k.radiator, 22, 2 * S + 0.6, 0.3, 1.5, 0, S + 0.2, 0.05);
  box(hull, k.white, P.block.x1 - P.block.x0, 2 * B, 2 * B, (P.block.x0 + P.block.x1) / 2, 0, 0, 0.6);
  for (const x of [10, 28]) add(hull, new THREE.SphereGeometry(2, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), k.metal, x, 0, x < 20 ? S + 0.9 : B).rotation.x = Math.PI / 2;
  lathe(hull, k.metal, [[P.block.x1, 3.4], [P.clamp.x + 1, 3.4], [P.clamp.x + 1, 1.3], [P.bow, 1.2], [P.bow, 0]], 8, 0, P.clamp.z);
  bake(hull, 1);
  return g;
}
