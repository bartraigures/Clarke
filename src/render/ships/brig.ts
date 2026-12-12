// Brig: the general trader of the inner system (sim/npcclass.ts: 170 m,
// 2,600 t dry, two holds of 2,000 t in all, 0.5 g). After
// art/concepts/brig-ortho.png, without its livery: a boxy five-deck
// habitat forward (people live aboard for months), a docking collar on the
// bow, a long hold section of cargo pods clamped to a square spine, four
// foil propellant tanks, radiator wings sized to her drive (about two thirds
// of the Packet's power: 0.5 g on a heavier ship), a shadow shield and a
// cluster of bells aft. Thruster quads at the four corners of each end.
//
// Variants (BrigOptions, or brigVariant(seed)): hold layout (eight pods, two
// long holds, or an open frame of containers), bells (one, two or three),
// radiator wings (two or four, one or two panels each), a dish or not.
import * as THREE from 'three/webgpu';
import { rng } from '../hullkit';
import {
  Portholes, V, block, box, dish, dockingPort, drive, far, finish, handrail, npcKit, pick, quad, radiatorWing, rod,
  runningLights, tank, whip,
} from './npckit';

export const BRIG_LENGTH = 170;

export interface BrigOptions {
  hold?: 'pods' | 'twin' | 'frame';
  bells?: 1 | 2 | 3;
  /** Radiator wings: 2 (to port and starboard) or 4 (also up and down). */
  wings?: 2 | 4;
  panels?: 1 | 2;
  seed?: number;
}

export function brigVariant(seed: number): Required<BrigOptions> {
  return {
    hold: (['pods', 'twin', 'frame'] as const)[pick(seed, 1, 3)],
    bells: ([1, 2, 3] as const)[pick(seed, 2, 3)],
    wings: ([2, 4] as const)[pick(seed, 3, 2)],
    panels: ([1, 2] as const)[pick(seed, 4, 2)],
    seed,
  };
}

const HAB = { x0: 40, x1: 81, w: 18, h: 16 };
const SPINE = 8;

export function buildBrig(opts: BrigOptions = {}): THREE.Group {
  const o = { ...brigVariant(opts.seed ?? 1), ...opts };
  const k = npcKit();
  const rnd = rng(o.seed * 7 + 3);
  const root = new THREE.Group();
  const g = new THREE.Group();
  const f = new THREE.Group();
  root.add(g, f);
  const ports = new Portholes(0.38, rnd, 0.35);

  // ---- habitat forward: five decks, bridge windows across the bow face
  const hx = (HAB.x0 + HAB.x1) / 2, hl = HAB.x1 - HAB.x0;
  box(g, k.white, hl, HAB.w, HAB.h, hx, 0, 0, 2.2);
  dockingPort(g, k, 85, 2.3, 4.2);
  for (const z of [-5.4, -2.4, 0.6, 3.6]) {
    for (const s of [1, -1]) ports.row(HAB.x0 + 4, HAB.x1 - 5, 2.6, s * (HAB.w / 2), z, V(0, s, 0));
  }
  for (const z of [-4.4, -1.4]) {
    ports.rowY(-6.5, -3.6, 2.4, HAB.x1, z, V(1));
    ports.rowY(3.6, 6.5, 2.4, HAB.x1, z, V(1));
  }
  // Bridge: a window band across the bow face high up, in a dark frame.
  box(g, k.dark, 0.3, 13, 1.9, HAB.x1 + 0.05, 0, 5.4, 0.08);
  box(g, k.glass, 0.3, 12.2, 1.2, HAB.x1 + 0.12, 0, 5.4, 0.04);
  for (let i = -2; i <= 2; i++) block(g, k.dark, 0.32, 0.18, 1.3, HAB.x1 + 0.14, i * 2.45, 5.4);
  // Roof: equipment deck, louvred boxes, rails, masts.
  box(g, k.dark, 14, 9, 1.6, hx - 4, 0, HAB.h / 2 + 0.7, 0.2);
  for (let i = 0; i < 6; i++) block(g, k.metal, 1.4, 7.5, 0.12, hx - 9.5 + i * 2.2, 0, HAB.h / 2 + 1.56);
  for (const s of [1, -1]) handrail(g, k.rail, V(HAB.x0 + 2, s * 7.6, HAB.h / 2), V(HAB.x1 - 3, s * 7.6, HAB.h / 2), V(0, 0, 1), 0.6);
  whip(g, k, V(HAB.x1 - 6, 3, HAB.h / 2), 7);
  whip(g, k, V(HAB.x1 - 7, -3, HAB.h / 2), 5);
  if (pick(o.seed, 5, 3) > 0) dish(g, k, V(hx + 4, -4.5, HAB.h / 2), 2.2, 3);
  // Hatches on the flanks: hazard frame, door, a lamp.
  for (const s of [1, -1]) {
    const x = HAB.x0 + 6;
    box(g, k.hazard, 2.8, 0.12, 3.4, x, s * (HAB.w / 2 + 0.02), -1.5, 0.03);
    box(g, k.white, 2.2, 0.2, 2.8, x, s * (HAB.w / 2 + 0.05), -1.5, 0.05);
    box(g, k.dark, 0.5, 0.25, 0.25, x, s * (HAB.w / 2 + 0.05), 0.6, 0.04);
    // Ventral louvres for the life-support plant.
    for (let i = 0; i < 5; i++) block(g, k.dark, 3, 0.1, 0.18, HAB.x0 + 18, s * (HAB.w / 2 + 0.03), -6.2 + i * 0.4);
  }
  runningLights(g, k, HAB.x1 - 2, HAB.w / 2, HAB.h / 2 - 1);
  // Belly: a service keel.
  box(g, k.dark, hl - 8, 8, 1.2, hx, 0, -HAB.h / 2 - 0.5, 0.2);

  // ---- neck: an airlock and machinery block between the habitat and the hold
  box(g, k.grey, 6, 11, 11, 37, 0, 0, 0.6);

  // ---- spine through the hold, with a walkway along its top
  const SX0 = 34, SX1 = -36;
  box(g, k.dark, SX0 - SX1, SPINE, SPINE, (SX0 + SX1) / 2, 0, 0, 0.4);
  for (let x = SX1 + 4; x < SX0; x += 8) box(g, k.metal, 0.8, SPINE + 0.5, SPINE + 0.5, x, 0, 0, 0.1); // frame rings
  rod(g, k.metal, V(SX1, 1.2, SPINE / 2 + 0.3), V(SX0, 1.2, SPINE / 2 + 0.3), 0.25, 8); // pipe run
  rod(g, k.metal, V(SX1, -1.2, SPINE / 2 + 0.3), V(SX0, -1.2, SPINE / 2 + 0.3), 0.18, 8);

  // ---- holds
  const holdMat = [k.cream, k.white, k.grey][pick(o.seed, 6, 3)];
  if (o.hold === 'pods') {
    // Eight pods, two along and two high on each side, each clamped to the spine.
    for (const s of [1, -1]) for (const zs of [1, -1]) for (const xc of [17, -17]) {
      const y = s * (SPINE / 2 + 4.2), z = zs * 3.9;
      box(g, holdMat, 31, 8, 7.4, xc, y, z, 1.0);
      for (const dx of [-11, 0, 11]) box(g, k.dark, 1.2, 1.4, 2.4, xc + dx, s * (SPINE / 2 + 0.3), z, 0.1); // clamps
      for (let i = 0; i < 4; i++) block(g, k.dark, 3, 0.1, 0.2, xc + 9, y + s * 4.02, z + zs * 1.6 - 0.6 + i * 0.4); // vents
      box(g, k.metal, 0.35, 8.3, 7.7, xc - 15.6, y, z, 0.06); // end frames
      box(g, k.metal, 0.35, 8.3, 7.7, xc + 15.6, y, z, 0.06);
    }
  } else if (o.hold === 'twin') {
    // Two long holds, one each side, with cargo doors along the outer face.
    for (const s of [1, -1]) {
      const y = s * (SPINE / 2 + 5.2);
      box(g, holdMat, 66, 10, 15, -1, y, 0, 1.4);
      for (const xc of [-17, 15]) {
        box(g, k.dark, 26, 0.12, 11, xc, y + s * 5.02, 0, 0.03); // door seam
        box(g, holdMat, 25.4, 0.2, 10.4, xc, y + s * 5.05, 0, 0.06);
        box(g, k.hazard, 0.5, 0.22, 10.4, xc + 12.7, y + s * 5.06, 0, 0.02);
      }
      for (const dx of [-26, -9, 8, 25]) box(g, k.metal, 0.5, 10.3, 15.3, dx, y, 0, 0.08); // frames
      for (const dx of [-20, 0, 20]) box(g, k.dark, 1.6, 1.4, 3, dx, s * (SPINE / 2 + 0.3), 0, 0.1);
    }
  } else {
    // An open frame of 12 m containers, three high and two deep each side.
    const frameY = SPINE / 2 + 5.6;
    for (const s of [1, -1]) {
      for (const xb of [30, 15, 0, -15, -30]) {
        // A frame of box beams at each bay end: top, bottom and outer post, braced to the spine.
        const y0 = SPINE / 2, y1 = frameY + 3.4, ym = (y0 + y1) / 2;
        for (const z of [5.2, -5.2]) block(g, k.truss, 0.6, y1 - y0, 0.6, xb, s * ym, z);
        block(g, k.truss, 0.6, 0.6, 11, xb, s * y1, 0);
        rod(g, k.truss, V(xb, s * y0, -5.2), V(xb, s * y1, 5.2), 0.15, 4, true);
      }
      for (let bay = 0; bay < 4; bay++) {
        const xc = 22.5 - bay * 15;
        for (let col = 0; col < 2; col++) for (let row = 0; row < 3; row++) {
          if (rnd() < 0.15) continue;
          const mats = [k.cream, k.grey, k.oxide, k.white, k.silver];
          box(g, mats[Math.floor(rnd() * mats.length)], 12.2, 2.44, 2.6, xc, s * (SPINE / 2 + 1.6 + col * 2.6 + 1.22), -2.8 + row * 2.8, 0.08);
        }
      }
    }
  }

  // ---- propellant: four foil tanks round the spine, with saddles
  const TX = -48, TL = 22;
  box(g, k.dark, TL + 4, SPINE, SPINE, TX, 0, 0, 0.4);
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    tank(g, k, TX, y * 5.6, z * 5.6, 3.7, TL, (y + z) % 4 === 0);
    for (const dx of [-7, 7]) rod(g, k.metal, V(TX + dx, y * 3.6, z * 3.6), V(TX + dx, y * 4.6, z * 4.6), 0.35, 8);
  }
  // ---- radiators: sized to her drive
  const panelLen = o.panels === 1 ? 22 : 18, panelW = o.panels === 1 ? 8 : 6.5;
  const dirs = o.wings === 4 ? [V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)] : [V(0, 1, 0), V(0, -1, 0)];
  const wingR = 10;
  for (const d of dirs) radiatorWing(g, k, TX, d, wingR, panelLen, panelW, o.panels, 1.0);

  // ---- thruster quads: four round the habitat's bow corners, four on booms aft
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const r = Math.SQRT1_2;
    quad(g, k, HAB.x1 - 4, y * (HAB.w / 2 - 0.4), z * (HAB.h / 2 - 0.4), y * r, z * r, 3.4);
    quad(g, k, -62.8, y * 8.2, z * 8.2, y * r, z * r, 3.4); // on the shield's aft face, in its shadow
  }

  // ---- drive
  const re = o.bells === 1 ? 5.0 : o.bells === 2 ? 3.6 : 3.0;
  drive(g, root, k, { xs: -61, shieldR: 11.5, n: o.bells, re, exit: -85, ring: o.bells === 1 ? 0 : o.bells === 2 ? 3.9 : 4.2 });
  // Stern light on the shield rim.
  box(g, k.dark, 0.5, 0.5, 0.5, -60.6, 0, 11.9, 0.05);
  rod(g, k.lamp, V(-60.6, 0, 12.1), V(-60.6, 0, 12.4), 0.18, 8);

  ports.build(g, k);

  // ---- far LOD
  far.box(f, true, hl, HAB.w, HAB.h, hx);
  far.box(f, true, 70, o.hold === 'twin' ? 28 : 25, o.hold === 'twin' ? 15 : 15, -1);
  far.box(f, false, 26, 21, 21, TX);
  for (const d of dirs) far.panel(f, panelLen, (panelW + 0.3) * o.panels, TX, d, wingR + 1.7 + ((panelW + 0.3) * o.panels) / 2);
  far.prism(f, false, -61.6, 11.5, -61, 11.5, 12);
  far.prism(f, false, -85, re * Math.sqrt(o.bells), -63, re * 0.6, 8);
  far.prism(f, false, 81, 2.8, 85, 2.3, 8);
  return finish(root, g, f, 'brig', `${o.hold}-${o.bells}-${o.wings}-${o.panels}`, BRIG_LENGTH);
}
