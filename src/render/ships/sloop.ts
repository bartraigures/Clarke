// Sloop: a small fast trader and tender (sim/npcclass.ts: 64 m, 420 t dry,
// a 150 t hold, 1.2 g; sets down tail-first on airless worlds up to the
// Moon). No concept sheet: designed in the family of the brig and transport.
// A faceted crew module forward (three decks, a docking collar on the nose),
// a small hold (a closed box with cargo doors, a frame of 6 m containers, or
// a drum), foil propellant tanks round a lattice keel, one pair of radiator
// wings (about a third of the Packet's drive power), a shadow shield and one
// bell, with four landing legs folded flat along the tank section. Nothing
// streamlined: she lands only where there is no air.
//
// Variants (SloopOptions, or sloopVariant(seed)): hold, tanks (two or
// three), radiator wings level or upright, a dish or a second mast.
import * as THREE from 'three/webgpu';
import { rng } from '../hullkit';
import {
  Portholes, V, block, box, dish, dockingPort, drive, facets, far, finish, handrail, lattice, npcKit, pick, quad, radiatorWing, rod,
  runningLights, tank, whip,
} from './npckit';

export const SLOOP_LENGTH = 64;

export interface SloopOptions {
  hold?: 'box' | 'frame' | 'drum';
  tanks?: 2 | 3;
  wings?: 'level' | 'upright';
  dish?: boolean;
  seed?: number;
}

export function sloopVariant(seed: number): Required<SloopOptions> {
  return {
    hold: (['box', 'frame', 'drum'] as const)[pick(seed, 1, 3)],
    tanks: ([2, 3] as const)[pick(seed, 2, 2)],
    wings: (['level', 'upright'] as const)[pick(seed, 3, 2)],
    dish: pick(seed, 4, 2) === 0,
    seed,
  };
}

const R = 4.2; // crew module's radius (to the flats)

export function buildSloop(opts: SloopOptions = {}): THREE.Group {
  const o = { ...sloopVariant(opts.seed ?? 1), ...opts };
  const k = npcKit();
  const rnd = rng(o.seed * 13 + 7);
  const root = new THREE.Group();
  const g = new THREE.Group();
  const f = new THREE.Group();
  root.add(g, f);
  const ports = new Portholes(0.3, rnd, 0.35);

  // ---- crew module: an eight-sided prism, its fore end bevelled to the docking collar
  const rc = R / Math.cos(Math.PI / 8); // to the corners
  facets(g, k.white, [[14.5, 0], [14.5, rc], [26.5, rc], [29.6, rc * 0.62], [29.6, 0]], 8);
  dockingPort(g, k, 32, 1.4, 2.6);
  for (const s of [1, -1]) {
    for (const z of [-1.6, 0.8]) ports.row(17, 25, 1.9, s * R, z, V(0, s, 0));
    // Hatch with a hazard frame, a lamp over it.
    box(g, k.hazard, 1.7, 0.12, 2.3, 16.6, s * (R + 0.02), -0.6, 0.03);
    box(g, k.white, 1.3, 0.2, 1.9, 16.6, s * (R + 0.05), -0.6, 0.05);
    box(g, k.dark, 0.4, 0.2, 0.2, 16.6, s * (R + 0.05), 0.75, 0.03);
    handrail(g, k.rail, V(15.4, s * R, -1.6), V(15.4, s * R, 0.6), V(0, s, 0), 0.2);
  }
  // Bridge windows on the upper bevels, facing forward and up.
  for (const s of [1, 0, -1]) {
    const a = s * (Math.PI / 4) + Math.PI / 2; // upper three facets
    const n = V(0.55, Math.cos(a), Math.sin(a)).normalize();
    const p = V(28.1, Math.cos(a) * rc * 0.8 * Math.cos(Math.PI / 8), Math.sin(a) * rc * 0.8 * Math.cos(Math.PI / 8));
    const w = block(g, k.glass, 0.12, 1.9, 0.8, 0, 0, 0);
    w.position.copy(p.addScaledVector(n, 0.05));
    w.quaternion.setFromUnitVectors(V(1), n);
  }
  box(g, k.dark, 5, 2.8, 0.9, 21, 0, R + 0.35, 0.15); // roof equipment
  whip(g, k, V(23, 1, R), 3.5);
  if (o.dish) dish(g, k, V(19, -1.2, R + 0.8), 1.1, 1.2);
  else whip(g, k, V(19, -1.2, R), 2.5);
  runningLights(g, k, 26, R + 0.1, 1.8);
  box(g, k.grey, 2.5, 6.5, 6.5, 13.4, 0, 0, 0.4); // bulkhead and airlock to the hold

  // ---- keel: a lattice from the hold to the shield
  lattice(g, k.truss, V(12), V(-17.5), 2.4);
  // ---- hold
  const holdMat = [k.cream, k.white, k.grey][pick(o.seed, 5, 3)];
  if (o.hold === 'box') {
    box(g, holdMat, 11, 8.4, 7.6, 6.6, 0, 0, 0.7);
    for (const s of [1, -1]) {
      box(g, k.dark, 9.2, 0.1, 6, 6.6, s * 4.21, 0, 0.02); // cargo door seam
      box(g, holdMat, 8.8, 0.16, 5.6, 6.6, s * 4.24, 0, 0.04);
      box(g, k.hazard, 0.35, 0.18, 5.6, 2.1, s * 4.25, 0, 0.02);
    }
    for (const x of [1.3, 11.9]) box(g, k.metal, 0.4, 8.7, 7.9, x, 0, 0, 0.06);
  } else if (o.hold === 'frame') {
    // Six 20 ft containers (6.1 m) on a frame round the keel: 25 t each.
    for (const x of [9.4, 3.1]) {
      for (const [y, z] of [[1, 1], [-1, 1], [0, -1]] as const) {
        if (rnd() < 0.12) continue;
        const mats = [k.cream, k.grey, k.oxide, k.white];
        block(g, mats[Math.floor(rnd() * mats.length)], 6.06, 2.44, 2.59, x, y * 1.35, z * 2.65);
      }
      box(g, k.metal, 0.35, 6, 8, x + 3.25, 0, 0, 0.05);
    }
    box(g, k.metal, 0.35, 6, 8, -0.15, 0, 0, 0.05);
  } else {
    // A drum hold: a pressurisable cylinder with a hatch on top.
    lathe8(g, holdMat, 1.2, 12, 3.9);
    for (const x of [1.4, 6.6, 11.8]) lathe8(g, k.metal, x - 0.2, x + 0.2, 4.05);
    box(g, k.dark, 3.5, 3.5, 0.4, 6.6, 0, 3.95, 0.08);
    box(g, k.hazard, 3.9, 3.9, 0.3, 6.6, 0, 3.86, 0.05);
  }

  // ---- tanks round the keel
  const TX = -7.5, TL = 15, tr = o.tanks === 2 ? 3.1 : 2.6, tR = o.tanks === 2 ? 3.5 : 3.6;
  for (let i = 0; i < o.tanks; i++) {
    const a = o.tanks === 2 ? (i ? 0 : Math.PI) + Math.PI / 2 : Math.PI / 2 + (i * 2 * Math.PI) / 3;
    const y = tR * Math.cos(a), z = tR * Math.sin(a);
    tank(g, k, TX, y, z, tr, TL, i % 2 === 0, 16);
    for (const dx of [-5, 5]) rod(g, k.metal, V(TX + dx, y * 0.3, z * 0.3), V(TX + dx, y * 0.62, z * 0.62), 0.16, 6);
  }
  // ---- radiators
  const dirs = o.wings === 'level' ? [V(0, 1, 0), V(0, -1, 0)] : [V(0, 0, 1), V(0, 0, -1)];
  // Upright wings clear the tanks above and below; level ones clear them at the sides.
  const wingR = o.tanks === 2 && o.wings === 'upright' ? 7.2 : 6.6;
  for (const d of dirs) radiatorWing(g, k, TX - 1, d, wingR, 11, 4.2, 1, 0.6);
  // ---- landing legs, folded along the tank section between the wings
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const c = Math.cos(a), s = Math.sin(a), rr = 6.2;
    rod(g, k.metal, V(-17, c * 5.2, s * 5.2), V(-3, c * rr, s * rr), 0.32, 8); // leg
    rod(g, k.metal, V(-10, c * 4, s * 4), V(-4.5, c * (rr - 0.1), s * (rr - 0.1)), 0.16, 6); // strut
    box(g, k.dark, 1.8, 1.0, 1.0, -17.1, c * 5.2, s * 5.2, 0.12); // hinge
    const pad = box(g, k.dark, 1.6, 1.6, 0.3, -2.6, c * (rr + 0.2), s * (rr + 0.2), 0.08); // foot, stowed
    pad.rotation.x = a - Math.PI / 2;
  }

  // ---- thruster quads: four round the crew module, four on the shield ring
  const r = Math.SQRT1_2;
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    quad(g, k, 22.5, y * (R * 0.78), z * (R * 0.78), y * r, z * r, 1.3);
    quad(g, k, -18.5, y * 4.4, z * 4.4, y * r, z * r, 1.3);
  }
  // ---- drive
  drive(g, root, k, { xs: -19.6, shieldR: 5.2, n: 1, re: 2.6, exit: -32, ring: 0 });
  box(g, k.dark, 0.3, 0.3, 0.3, -19.3, 0, 5.4, 0.03);
  rod(g, k.lamp, V(-19.3, 0, 5.55), V(-19.3, 0, 5.75), 0.1, 8);

  ports.build(g, k);

  // ---- far LOD
  far.prism(f, true, 14.5, rc, 29.6, rc * 0.7, 8);
  far.prism(f, false, 29.6, 1.6, 32, 1.4, 6);
  far.box(f, true, 11, 8.4, 7.6, 6.6);
  far.box(f, false, 16, 2 * (tR + tr) * 0.9, 2 * (tR + tr) * 0.9, TX);
  for (const d of dirs) far.panel(f, 11, 4.4, TX - 1, d, wingR + 1.7 + 2.2);
  far.prism(f, false, -20.2, 5.2, -19.6, 5.2, 10);
  far.prism(f, false, -32, 2.6, -22, 1.2, 8);
  return finish(root, g, f, 'sloop', `${o.hold}-${o.tanks}-${o.wings}-${o.dish}`, SLOOP_LENGTH);
}

/** A plain cylinder section along X from x0 to x1 of radius r (closed). */
function lathe8(g: THREE.Object3D, mat: THREE.Material, x0: number, x1: number, r: number): void {
  facets(g, mat, [[x0, 0], [x0, r], [x1, r], [x1, 0]], 16);
}
