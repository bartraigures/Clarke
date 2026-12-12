// Transport: the bulk freighter (sim/npcclass.ts: 280 m, 6,000 t dry,
// 8,000 t of hold, 0.25 g, station to station only). After
// art/concepts/transport-ortho.png, without its livery: a broad six-deck
// habitat block forward, a long open lattice spine carrying racks of 12 m
// containers (some 300 of them, about 27 t each when she is full), four foil
// tanks and an engine block aft behind big radiator wings on lattice booms
// (her drive power is about the Packet's: a heavy ship at a quarter g), a
// shadow shield and a cluster of large bells. Thruster quads at the corners.
//
// Variants (TransportOptions, or transportVariant(seed)): rack section (wide,
// tall or cross), how full the racks are, bells (two, three or four),
// radiator panels (one or two per wing, two or four wings).
import * as THREE from 'three/webgpu';
import { rng } from '../hullkit';
import {
  Portholes, V, block, box, crate, dish, dockingPort, drive, far, finish, handrail, lattice, npcKit, pick, quad, radiatorWing, rod,
  runningLights, tank, whip,
} from './npckit';

export const TRANSPORT_LENGTH = 280;

export interface TransportOptions {
  racks?: 'wide' | 'tall' | 'cross';
  /** Share of container slots filled, 0..1. */
  load?: number;
  bells?: 2 | 3 | 4;
  wings?: 2 | 4;
  panels?: 1 | 2;
  seed?: number;
}

export function transportVariant(seed: number): Required<TransportOptions> {
  return {
    racks: (['wide', 'tall', 'cross'] as const)[pick(seed, 1, 3)],
    load: [1, 0.85, 0.6][pick(seed, 2, 3)],
    bells: ([2, 3, 4] as const)[pick(seed, 3, 3)],
    wings: ([2, 4] as const)[pick(seed, 4, 2)],
    panels: ([1, 2] as const)[pick(seed, 5, 2)],
    seed,
  };
}

const HAB = { x0: 106, x1: 136, w: 32, h: 22 };
/** Container: ISO 40 ft. */
const CL = 12.2, CW = 2.44, CH = 2.59;
const BAY = 13;
const BAYS = 14;
const SPINE = 6;

/** Rack cells (y, z centres) round the spine for each layout. */
function cells(racks: 'wide' | 'tall' | 'cross'): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const [ny, nz] = racks === 'wide' ? [6, 4] : racks === 'tall' ? [4, 6] : [6, 6];
  const py = CW, pz = CH; // stacked tight, so the faces between them are never seen
  for (let iy = 0; iy < ny; iy++) for (let iz = 0; iz < nz; iz++) {
    const y = (iy - (ny - 1) / 2) * py, z = (iz - (nz - 1) / 2) * pz;
    if (Math.abs(y) < SPINE / 2 + 0.6 && Math.abs(z) < SPINE / 2 + 0.6) continue; // the spine
    if (racks === 'cross' && Math.abs(y) > 2 * py && Math.abs(z) > 2 * pz) continue; // the corners
    out.push([y, z, iy, iz]);
  }
  return out;
}

export function buildTransport(opts: TransportOptions = {}): THREE.Group {
  const o = { ...transportVariant(opts.seed ?? 1), ...opts };
  const k = npcKit();
  const rnd = rng(o.seed * 11 + 5);
  const root = new THREE.Group();
  const g = new THREE.Group();
  const f = new THREE.Group();
  root.add(g, f);
  const ports = new Portholes(0.4, rnd, 0.3);

  // ---- habitat block forward
  const hx = (HAB.x0 + HAB.x1) / 2, hl = HAB.x1 - HAB.x0;
  box(g, k.white, hl, HAB.w, HAB.h, hx, 0, 0, 2.4);
  dockingPort(g, k, 140, 2.6, 4);
  for (const z of [-7.5, -4.5, -1.5, 1.5, 4.5]) for (const s of [1, -1]) ports.row(HAB.x0 + 4, HAB.x1 - 4, 2.5, s * (HAB.w / 2), z, V(0, s, 0));
  for (const z of [-6, -3, 0, 3]) { ports.rowY(-13, -4, 2.2, HAB.x1, z, V(1)); ports.rowY(4, 13, 2.2, HAB.x1, z, V(1)); }
  // Bridge band across the bow face, under the roof.
  box(g, k.dark, 0.3, 24, 1.9, HAB.x1 + 0.05, 0, 8.2, 0.08);
  box(g, k.glass, 0.3, 23, 1.2, HAB.x1 + 0.12, 0, 8.2, 0.04);
  for (let i = -4; i <= 4; i++) block(g, k.dark, 0.32, 0.18, 1.3, HAB.x1 + 0.14, i * 2.6, 8.2);
  // Life-support louvres low on the bow face.
  for (const s of [1, -1]) for (let i = 0; i < 6; i++) block(g, k.dark, 0.12, 6, 0.2, HAB.x1 + 0.05, s * 9, -9.2 + i * 0.45);
  // Roof: equipment houses, a mast with whips, a dish, rails.
  box(g, k.grey, 10, 8, 3, hx - 2, 0, HAB.h / 2 + 1.4, 0.3);
  box(g, k.dark, 6, 10, 1.4, hx - 10, 7, HAB.h / 2 + 0.6, 0.2);
  box(g, k.dark, 6, 10, 1.4, hx - 10, -7, HAB.h / 2 + 0.6, 0.2);
  lattice(g, k.truss, V(hx + 1, 0, HAB.h / 2 + 2.9), V(hx + 1, 0, HAB.h / 2 + 11), 0.8);
  whip(g, k, V(hx + 1, 0, HAB.h / 2 + 11), 4);
  rod(g, k.metal, V(hx + 1, -2.5, HAB.h / 2 + 9), V(hx + 1, 2.5, HAB.h / 2 + 9), 0.08, 4);
  dish(g, k, V(hx + 8, 9, HAB.h / 2), 2.4, 2.5);
  for (const s of [1, -1]) handrail(g, k.rail, V(HAB.x0 + 2, s * 15, HAB.h / 2), V(HAB.x1 - 2, s * 15, HAB.h / 2), V(0, 0, 1), 0.6);
  for (const s of [1, -1]) {
    box(g, k.hazard, 2.8, 0.12, 3.4, HAB.x0 + 5, s * (HAB.w / 2 + 0.02), -8, 0.03);
    box(g, k.white, 2.2, 0.2, 2.8, HAB.x0 + 5, s * (HAB.w / 2 + 0.05), -8, 0.05);
  }
  runningLights(g, k, HAB.x1 - 2, HAB.w / 2, HAB.h / 2 - 1);
  box(g, k.grey, 8, 12, 12, HAB.x0 - 3, 0, 0, 0.6); // neck: airlock and machinery

  // ---- spine and container racks
  const SX0 = HAB.x0 - 7, SX1 = SX0 - BAY * BAYS;
  lattice(g, k.truss, V(SX0), V(SX1), SPINE, BAY / 2);
  rod(g, k.metal, V(SX0, 1.6, 1.6), V(SX1, 1.6, 1.6), 0.35, 8); // propellant and power runs in the spine
  rod(g, k.metal, V(SX0, -1.6, -1.6), V(SX1, -1.6, -1.6), 0.3, 8);
  const cs = cells(o.racks);
  let ey = 0, ez = 0;
  for (const [y, z] of cs) { ey = Math.max(ey, Math.abs(y) + CW / 2 + 0.25); ez = Math.max(ez, Math.abs(z) + CH / 2 + 0.25); }
  const cmats = [k.cream, k.grey, k.oxide, k.white, k.cream, k.grey, k.white];
  // Which slots are filled, and in what colour; faces hidden against a neighbour are left out
  // (the stack is solid, and every face drawn is shaded however much of it is hidden).
  const filled = new Map<string, THREE.Material>();
  for (let b = 0; b < BAYS; b++) for (const [, , iy, iz] of cs) {
    if (rnd() > o.load) continue;
    filled.set(`${b}:${iy}:${iz}`, cmats[Math.floor(rnd() * cmats.length)]);
  }
  const has = (b: number, iy: number, iz: number) => filled.has(`${b}:${iy}:${iz}`);
  for (let b = 0; b <= BAYS; b++) {
    const x = SX0 - b * BAY;
    // A rack frame at every bay boundary: a rectangle of box beams, tied to the spine.
    for (const [a, c] of [[[-ey, -ez], [ey, -ez]], [[ey, -ez], [ey, ez]], [[ey, ez], [-ey, ez]], [[-ey, ez], [-ey, -ez]]] as const) {
      const m = box(g, k.metal, 0.5, 0.5, 0.5, x, 0, 0, 0.05);
      const dy = c[0] - a[0], dz = c[1] - a[1];
      m.scale.set(1, Math.abs(dy) > 0 ? Math.abs(dy) / 0.5 + 1 : 1, Math.abs(dz) > 0 ? Math.abs(dz) / 0.5 + 1 : 1);
      m.position.set(x, (a[0] + c[0]) / 2, (a[1] + c[1]) / 2);
    }
    for (const [y, z] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) rod(g, k.truss, V(x, y * SPINE / 2, z * SPINE / 2), V(x, y * ey, z * ez), 0.18, 4);
    if (b === BAYS) break;
    const xc = x - BAY / 2;
    for (const [y, z, iy, iz] of cs) {
      const mat = filled.get(`${b}:${iy}:${iz}`);
      if (!mat) continue;
      // Faces +X, -X (kept: the gap at the frame between bays shows them), +Y, -Y, +Z, -Z.
      crate(g, mat, CL, CW, CH, xc, y, z, [true, true, !has(b, iy + 1, iz), !has(b, iy - 1, iz), !has(b, iy, iz + 1), !has(b, iy, iz - 1)]);
    }
  }
  // Longitudinal rails along the rack's corners.
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) rod(g, k.metal, V(SX0, y * ey, z * ez), V(SX1, y * ey, z * ez), 0.22, 6);
  // A walkway along the top of the racks.
  handrail(g, k.rail, V(SX1 + 2, 0.8, ez), V(SX0 - 2, 0.8, ez), V(0, 0, 1), 0.9);

  // ---- tanks, radiators, engine block
  const TX = SX1 - 12, TL = 20;
  box(g, k.dark, TL + 4, 7, 7, TX, 0, 0, 0.4);
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    tank(g, k, TX, y * 6.4, z * 6.4, 4.8, TL, (y + z) % 4 === 0);
    for (const dx of [-6, 6]) rod(g, k.metal, V(TX + dx, y * 3.2, z * 3.2), V(TX + dx, y * 4.4, z * 4.4), 0.35, 8);
  }
  const EX = TX - TL / 2 - 9; // engine block centre
  box(g, k.white, 14, 22, 22, EX, 0, 0, 1.6);
  for (const s of [1, -1]) for (let i = 0; i < 6; i++) block(g, k.dark, 5, 0.1, 0.22, EX + 1, s * 11.03, -3 + i * 0.5); // louvres
  box(g, k.hazard, 0.4, 22.2, 1.4, EX + 7.05, 0, 10.4, 0.04); // keep-out band at the block's forward edge (walk-out hatch above)
  const panelLen = o.panels === 1 ? 30 : 24, panelW = o.panels === 1 ? 9 : 7;
  const dirs = o.wings === 4 ? [V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)] : [V(0, 1, 0), V(0, -1, 0)];
  for (const d of dirs) {
    radiatorWing(g, k, TX + 4, d, 11.5, panelLen, panelW, o.panels, 1.4);
    // A strut from the engine block out to the boom, as in the concept.
    rod(g, k.truss, V(EX + 7, d.y * 10, d.z * 10), V(TX + 4 - panelLen / 2, d.y * 13, d.z * 13), 0.35, 6);
  }

  // ---- thruster quads
  const r = Math.SQRT1_2;
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    quad(g, k, HAB.x1 - 3, y * (HAB.w / 2 - 0.5), z * (HAB.h / 2 - 0.5), y * r, z * r, 4.2);
    quad(g, k, EX - 3, y * 10.5, z * 10.5, y * r, z * r, 4.2);
  }

  // ---- drive
  const re = o.bells === 2 ? 5 : o.bells === 3 ? 4.4 : 3.9;
  const ring = o.bells === 2 ? 5.6 : o.bells === 3 ? 5.7 : 6.2;
  const xs = EX - 8;
  drive(g, root, k, { xs, shieldR: 15, n: o.bells, re, exit: -140, ring });
  box(g, k.dark, 0.6, 0.6, 0.6, xs + 0.3, 0, 15.4, 0.05);
  rod(g, k.lamp, V(xs + 0.3, 0, 15.7), V(xs + 0.3, 0, 16), 0.22, 8);

  ports.build(g, k);

  // ---- far LOD
  far.box(f, true, hl + 8, HAB.w, HAB.h, hx - 4);
  far.box(f, true, BAY * BAYS, 2 * ey, 2 * ez, (SX0 + SX1) / 2);
  far.box(f, false, TL + 4, 22, 22, TX);
  far.box(f, true, 14, 22, 22, EX);
  for (const d of dirs) far.panel(f, panelLen, (panelW + 0.3) * o.panels, TX + 4, d, 13.2 + ((panelW + 0.3) * o.panels) / 2);
  far.prism(f, false, xs - 0.8, 15, xs, 15, 12);
  far.prism(f, false, -140, re * Math.sqrt(o.bells), xs - 3, re, 8);
  return finish(root, g, f, 'transport', `${o.racks}-${o.load}-${o.bells}-${o.wings}-${o.panels}`, TRANSPORT_LENGTH);
}
