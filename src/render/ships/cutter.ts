// Cutter: the revenue service's patrol ship (sim/npcclass.ts: 58 m, 380 t
// dry, a small hold, 2 g on deep tanks). After art/concepts/cutter-ortho.png,
// without its livery. Her long pointed bow is not streamlining (she never
// flies in air) but a layered debris shield, with her docking port at its tip: she closes on other ships at
// speed, so her crew sit behind a faceted cone of spaced plates. Behind it a
// faceted crew hull with a raised bridge, sensor masts, a searchlight and a
// boarding hatch either side; deep foil tanks round the drive section; radiator
// wings sized to her drive (about 0.6 of the Packet's power: a light ship at
// 2 g); a shadow shield ring and one big bell. Thruster quads fore and aft.
//
// Variants (CutterOptions, or cutterVariant(seed)): radiators (a dorsal V or
// level wings), tanks (four or six), a dish or a sensor ball.
import * as THREE from 'three/webgpu';
import { rng } from '../hullkit';
import {
  Portholes, V, add, block, box, dish, dockingPort, drive, facets, far, finish, handrail, npcKit, pick, quad, radiatorWing, rod,
  runningLights, tank, whip,
} from './npckit';

export const CUTTER_LENGTH = 58;

export interface CutterOptions {
  radiators?: 'vee' | 'level';
  tanks?: 4 | 6;
  sensor?: 'dish' | 'ball';
  seed?: number;
}

export function cutterVariant(seed: number): Required<CutterOptions> {
  return {
    radiators: (['vee', 'level'] as const)[pick(seed, 1, 2)],
    tanks: ([4, 6] as const)[pick(seed, 2, 2)],
    sensor: (['dish', 'ball'] as const)[pick(seed, 3, 2)],
    seed,
  };
}

const R = 4.4; // hull's half-width to the flats

export function buildCutter(opts: CutterOptions = {}): THREE.Group {
  const o = { ...cutterVariant(opts.seed ?? 1), ...opts };
  const k = npcKit();
  const rnd = rng(o.seed * 17 + 9);
  const root = new THREE.Group();
  const g = new THREE.Group();
  const f = new THREE.Group();
  root.add(g, f);
  const ports = new Portholes(0.28, rnd, 0.3);
  const rc = R / Math.cos(Math.PI / 8);

  // ---- debris shield: a faceted cone of spaced plates, darker bare metal at the tip
  facets(g, k.white, [[12, 0], [12, rc * 1.02], [26.5, rc * 0.2], [26.5, 0]], 8);
  dockingPort(g, k, 29, 0.76, 2.5); // her port at the cone's tip (sim/npcclass.ts nose: 29 m)
  for (const x of [16, 20.5]) {
    const rr = rc * 1.02 * (1 - ((x - 12) / 14.5) * 0.8);
    facets(g, k.metal, [[x - 0.15, rr + 0.02], [x + 0.15, rr * 0.985 + 0.02]], 8); // standoff frames between the plates
  }
  // ---- crew hull: an eight-sided prism
  facets(g, k.white, [[-6, 0], [-6, rc], [12, rc], [12, 0]], 8);
  for (const s of [1, -1]) {
    ports.row(-3, 9, 1.8, s * R, 0.6, V(0, s, 0));
    ports.row(-1, 7, 1.8, s * R, -1.6, V(0, s, 0));
    // Boarding hatch: hazard frame, door, rails, a lamp.
    box(g, k.hazard, 1.9, 0.12, 2.5, -4.2, s * (R + 0.02), -0.4, 0.03);
    box(g, k.white, 1.4, 0.2, 2.0, -4.2, s * (R + 0.05), -0.4, 0.05);
    box(g, k.dark, 0.4, 0.2, 0.2, -4.2, s * (R + 0.05), 1.1, 0.03);
    for (const x of [-5.6, -2.8]) handrail(g, k.rail, V(x, s * R, -1.6), V(x, s * R, 0.8), V(0, s, 0), 0.2);
    // Louvres on the lower flank.
    for (let i = 0; i < 4; i++) block(g, k.dark, 3, 0.1, 0.16, 4, s * (R + 0.02), -2.8 + i * 0.35);
  }
  // Raised bridge: a faceted house on the spine with a window band facing forward and out.
  box(g, k.white, 9, 5.2, 2.4, 6.5, 0, R + 0.9, 0.6);
  box(g, k.dark, 0.2, 4.4, 0.9, 11.05, 0, R + 1.1, 0.04);
  box(g, k.glass, 0.2, 4.0, 0.6, 11.12, 0, R + 1.1, 0.03);
  for (const s of [1, -1]) {
    box(g, k.dark, 5, 0.2, 0.9, 7.5, s * 2.62, R + 1.1, 0.04);
    box(g, k.glass, 4.6, 0.2, 0.6, 7.5, s * 2.68, R + 1.1, 0.03);
  }
  handrail(g, k.rail, V(-4, 1.8, R), V(1.5, 1.8, R), V(0, 0, 1), 0.3);
  handrail(g, k.rail, V(-4, -1.8, R), V(1.5, -1.8, R), V(0, 0, 1), 0.3);
  // Sensors: masts on the bridge roof, a dish or a radome, a searchlight forward.
  whip(g, k, V(5, 1.2, R + 2.1), 3.5);
  whip(g, k, V(4, -1.2, R + 2.1), 2.4);
  if (o.sensor === 'dish') dish(g, k, V(8, 0, R + 2.1), 1.0, 0.9, 0.2);
  else {
    rod(g, k.metal, V(8, 0, R + 2.1), V(8, 0, R + 3), 0.12, 6);
    add(g, new THREE.SphereGeometry(0.8, 12, 8), k.white, 8, 0, R + 3.6);
  }
  box(g, k.dark, 0.9, 0.9, 0.8, 10.6, 0, R + 2.5, 0.1); // searchlight housing
  add(g, new THREE.CircleGeometry(0.32, 12).rotateY(Math.PI / 2), k.lamp, 11.07, 0, R + 2.5);
  runningLights(g, k, 10, R + 0.1, 1.5);
  // Belly: a service keel with a small cargo hatch (her hold is 20 t).
  box(g, k.grey, 14, 3.6, 0.8, 3, 0, -R - 0.3, 0.2);
  box(g, k.dark, 2.6, 2.2, 0.2, 1, 0, -R - 0.75, 0.04);

  // ---- drive section: a core with deep tanks round it
  facets(g, k.dark, [[-21, 0], [-21, 2.6], [-6, 2.6], [-6, 0]], 8);
  const TX = -13.2, TL = 12.6;
  const n = o.tanks, tr = n === 4 ? 2.5 : 1.85, tR = n === 4 ? 3.75 : 4.1;
  for (let i = 0; i < n; i++) {
    const a = Math.PI / n + (i * 2 * Math.PI) / n;
    const y = tR * Math.cos(a), z = tR * Math.sin(a);
    tank(g, k, TX, y, z, tr, TL, i % 2 === 0, 16);
    for (const dx of [-4.5, 4.5]) rod(g, k.metal, V(TX + dx, y * 0.5, z * 0.5), V(TX + dx, y * 0.7, z * 0.7), 0.14, 6);
  }
  // ---- radiators
  const wings = o.radiators === 'vee'
    ? [V(0, Math.sin(0.6), Math.cos(0.6)), V(0, -Math.sin(0.6), Math.cos(0.6))]
    : [V(0, 1, 0), V(0, -1, 0)];
  for (const d of wings) radiatorWing(g, k, TX, d, tR + tr + 0.2, 11, 4.6, 2, 0.55);

  // ---- thruster quads: four on the hull's shoulders forward, four on the shield ring aft
  const r = Math.SQRT1_2;
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    quad(g, k, 9.5, y * (R * 0.75), z * (R * 0.75), y * r, z * r, 1.2);
    quad(g, k, -20.3, y * 4.9, z * 4.9, y * r, z * r, 1.2);
  }
  // ---- drive
  drive(g, root, k, { xs: -21.5, shieldR: 6.2, n: 1, re: 3.1, exit: -29, ring: 0 });
  box(g, k.dark, 0.3, 0.3, 0.3, -21.2, 0, 6.4, 0.03);
  rod(g, k.lamp, V(-21.2, 0, 6.55), V(-21.2, 0, 6.75), 0.1, 8);

  ports.build(g, k);

  // ---- far LOD
  far.prism(f, true, 12, rc, 29, 0.9, 8);
  far.prism(f, true, -6, rc, 12, rc, 8);
  far.box(f, true, 9, 5.2, 2.4, 6.5, 0, R + 0.9);
  far.box(f, false, TL, 2 * (tR + tr) * 0.85, 2 * (tR + tr) * 0.85, TX);
  for (const d of wings) far.panel(f, 11, 9.5, TX, d, tR + tr + 1.9 + 4.75);
  far.prism(f, false, -22.1, 6.2, -21.5, 6.2, 10);
  far.prism(f, false, -29, 3.1, -23, 1.4, 8);
  return finish(root, g, f, 'cutter', `${o.radiators}-${o.tanks}-${o.sensor}`, CUTTER_LENGTH);
}
