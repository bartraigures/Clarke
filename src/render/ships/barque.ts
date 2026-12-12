// Barque: the exploration mother ship (sim/barque.ts for her layout and the
// reasoning, docs/barque.md), modelled from art/concepts/barque-ortho.png and
// barque-hero.png, with the owner's changes: radiator wings sized to a torch
// drive where the concept had solar panels, and the real pinnace and Lighter
// models riding her cradles (the game draws those as ships of their own; the
// previews put them on here).
//
// Plain working hardware, as photographed: an open lattice spine; four
// foil-wrapped propellant tanks round it; three torch bells, a drive block
// and a shadow shield aft; dull radiator wings on lattice booms; a still hub
// carrying a spoked habitat ring that turns (the group named 'ring', the
// only moving part: main.ts sets its rotation.x); three cradle frames on her
// back, each a collar on four posts inside an open bed frame; and the white
// bow module with the survey kit: a radar dish on a mast, a telescope barrel
// on a fork mount and a probe launcher rack, her docking port at the bow tip.
// Thruster quads at the stern, under the spine and at the bow. Functional
// markings only: hazard bands round the collars, yellow rails, running lights.
// No streamlining: she never lands.
//
// Local frame as for every ship: +X forward (bow), +Y port, +Z up (her
// cradles' side). The group is scaled by SCALE like buildPacket's, so its
// children are in design units and the group as a whole is in metres; the
// parts are laid out in metres inside it.
import * as THREE from 'three/webgpu';
import { BARQUE } from '../../sim/barque';
import { bake, bellMaterial, chamferBox, glass, glow, hazardMaterial, revolve, rodMesh, surface } from '../hullkit';
import { markNozzle } from './nozzles';

/** Metres per design unit (the same as the Packet's, so main.ts scales all ships alike). */
export const SCALE = 2.5;
/** Beyond this distance, m, the far model (a few hundred triangles) is drawn instead. */
export const BARQUE_FAR = 4000;

export interface BarqueOptions {
  /** Propellant tanks: four long ones, or eight shorter ones in two rings (the same volume). Default 'four'. */
  tanks?: 'four' | 'eight';
  /** Radiator wings: two broad ones in her waist plane, or four narrower ones in a cross. Default 'twin'. */
  radiators?: 'twin' | 'cross';
  /** Spokes in the habitat ring. Default 6. */
  spokes?: 4 | 6 | 8;
  /** Survey kit at the bow: dish, telescope and probe rack; or the dish only; or the telescope only. Default 'full'. */
  survey?: 'full' | 'radar' | 'optical';
  /** Swap to a far model beyond BARQUE_FAR (a THREE.LOD). Default true; previews and checks pass false. */
  lod?: boolean;
}

// ---------- materials (made on first use, so importing this needs no GPU or DOM) ----------
interface Kit {
  truss: THREE.Material;
  gold: THREE.Material;
  silver: THREE.Material;
  white: THREE.Material;
  metal: THREE.Material;
  dark: THREE.Material;
  rail: THREE.Material;
  bellOut: THREE.Material;
  bellIn: THREE.Material;
  shield: THREE.Material;
  radiator: THREE.Material;
  glass: THREE.Material;
  lit: THREE.Material;
  lamp: THREE.Material;
  hazard: THREE.Material;
  red: THREE.Material;
  green: THREE.Material;
}
let kit: Kit | null = null;

function materials(): Kit {
  return (kit ??= {
    truss: surface({ name: 'barque-truss', color: 0xa9adb2, detail: 'machinery', roughness: 0.42, metalness: 0.85, wear: 0.1, grime: 0.4 }),
    gold: surface({ name: 'barque-foil-gold', color: 0xd2a640, detail: 'foil', roughness: 0.28, metalness: 1, grime: 0.15 }),
    silver: surface({ name: 'barque-foil-silver', color: 0xd4d7db, detail: 'foil', roughness: 0.24, metalness: 1, grime: 0.15 }),
    white: surface({ name: 'barque-white', color: 0xd9d9d4, detail: 'plating', roughness: 0.6, metalness: 0.05, wear: 0.3, grime: 0.4 }),
    metal: surface({ name: 'barque-metal', color: 0x9a9ea3, detail: 'machinery', roughness: 0.4, metalness: 0.8, wear: 0.15, grime: 0.35 }),
    dark: surface({ name: 'barque-dark', color: 0x2f3033, detail: 'machinery', roughness: 0.6, metalness: 0.5, wear: 0.35, grime: 0.3 }),
    rail: surface({ name: 'barque-rail', color: 0xd9a520, detail: 'machinery', roughness: 0.55, metalness: 0.2, wear: 0.4, grime: 0.3 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    shield: surface({ name: 'barque-shield', color: 0x6d6f72, detail: 'machinery', roughness: 0.85, metalness: 0.35, wear: 0.2, grime: 0.6 }),
    radiator: surface({ name: 'barque-radiator', color: 0x2c2e31, detail: 'radiator', roughness: 0.65, metalness: 0.35, grime: 0.15, emissive: [0xff5a28, 0.25], side: THREE.DoubleSide }),
    glass: glass('barque-glass'),
    lit: glow(0xd9b47a, 'barque-window-lit'),
    lamp: glow(0xfff4dd, 'barque-floodlight'),
    hazard: hazardMaterial(),
    red: glow(0xff3020, 'barque-light-port'),
    green: glow(0x30ff60, 'barque-light-stbd'),
  });
}

// ---------- building blocks (metres) ----------
const V = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V(1);

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}
const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04) =>
  add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
/** Revolved part along X, centred on (y, z). */
const lathe = (g: THREE.Object3D, mat: THREE.Material, profile: [number, number][], sides: number, y = 0, z = 0, keepUV = false) =>
  add(g, revolve(profile, sides), mat, 0, y, z, keepUV);
function rod(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): THREE.Mesh {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
}

/** Open lattice beam of square section w from a to b: four longerons, a batten frame every bay, one diagonal per face per bay. */
function lattice(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, w: number, bay = w): void {
  const d = b.clone().sub(a);
  const L = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(X, d.clone().normalize());
  const at = (s: number, cy: number, cz: number) => V(s, (cy * w) / 2, (cz * w) / 2).applyQuaternion(q).add(a);
  const bays = Math.max(1, Math.round(L / bay));
  const rl = Math.max(0.05, w * 0.04), rb = Math.max(0.035, w * 0.022);
  const C: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (const [cy, cz] of C) rod(g, mat, at(0, cy, cz), at(L, cy, cz), rl, 6);
  for (let i = 0; i <= bays; i++) {
    const s = (i / bays) * L;
    for (let k = 0; k < 4; k++) rod(g, mat, at(s, ...C[k]), at(s, ...C[(k + 1) % 4]), rb, 4);
    if (i === bays) break;
    const s1 = ((i + 1) / bays) * L;
    for (let k = 0; k < 4; k++) {
      const [p, n] = (i + k) % 2 ? [C[k], C[(k + 1) % 4]] : [C[(k + 1) % 4], C[k]];
      rod(g, mat, at(s, ...p), at(s1, ...n), rb, 4);
    }
  }
}

/** A thruster quad, local +Z outboard: housing on a pedestal, blanketed cap, five bells (fore, aft, both ways across, out). About 2.4 m across. */
function quad(g: THREE.Object3D, k: Kit, x: number, y: number, z: number, outY: number, outZ: number): void {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  q.rotation.x = Math.atan2(outZ, outY) - Math.PI / 2;
  q.scale.setScalar(1.8);
  box(q, k.dark, 0.9, 0.9, 0.55, 0, 0, 0.2, 0.08);
  box(q, k.gold, 0.6, 0.6, 0.05, 0, 0, 0.49, 0.02);
  box(q, k.metal, 0.5, 0.5, 0.6, 0, 0, -0.35, 0.04);
  const prof: [number, number][] = [[-0.18, 0.08], [-0.06, 0.13], [0.06, 0.17], [0.18, 0.2]];
  const inner = revolve(prof, 10, true), outer = revolve(prof.map(([px, r]) => [px, r + 0.012] as [number, number]), 10);
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]]) {
    const n = new THREE.Group();
    n.position.set(dx * 0.6, dy * 0.6, 0.25 + dz * 0.45);
    n.quaternion.setFromUnitVectors(X, V(dx, dy, dz));
    add(n, outer, k.bellOut, 0, 0, 0, true);
    add(n, inner, k.bellIn, 0, 0, 0, true);
    markNozzle(n, 0.18, 1); // her puffs as big as the Packet's: bigger bells, a heavier ship
    q.add(n);
  }
  g.add(q);
}

/** A foil-wrapped propellant tank along X from x0 to x1 (domes included): blanket bands, alternating gold and silver, and straps. */
function tank(g: THREE.Object3D, k: Kit, x0: number, x1: number, y: number, z: number, r: number, startGold: boolean): void {
  const dome = 0.7 * r, b0 = x0 + dome, b1 = x1 - dome;
  const segs = Math.max(2, Math.round((b1 - b0) / 8));
  const matAt = (i: number) => ((i % 2 === 0) === startGold ? k.gold : k.silver);
  for (let i = 0; i < segs; i++) lathe(g, matAt(i), [[b0 + ((b1 - b0) * i) / segs, r], [b0 + ((b1 - b0) * (i + 1)) / segs, r]], 28, y, z);
  const end = (xc: number, dir: number, mat: THREE.Material) => {
    const prof: [number, number][] = [];
    for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); prof.push([xc + dir * Math.sin(a) * dome, Math.cos(a) * r]); }
    if (dir < 0) prof.reverse();
    lathe(g, mat, prof, 28, y, z);
  };
  end(b1, 1, matAt(segs - 1));
  end(b0, -1, matAt(0));
  for (let i = 0; i <= segs; i++) {
    const xs = b0 + ((b1 - b0) * i) / segs;
    lathe(g, k.metal, [[xs - 0.12, r], [xs - 0.12, r + 0.07], [xs + 0.12, r + 0.07], [xs + 0.12, r]], 28, y, z);
  }
}

/** A grab rail on stanchions, standing h off a surface whose outward normal is n. */
function handrail(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, n: THREE.Vector3, h = 0.6): void {
  const off = n.clone().multiplyScalar(h);
  rod(g, mat, a.clone().add(off), b.clone().add(off), 0.035, 5);
  const L = a.distanceTo(b), c = Math.max(2, Math.round(L / 1.5) + 1);
  for (let i = 0; i < c; i++) {
    const p = a.clone().lerp(b, i / (c - 1));
    rod(g, mat, p, p.clone().add(off), 0.03, 4);
  }
}

/** A circle as a revolve profile (x along, r out), the outside on the left: a torus about X when revolved. */
function circle(xc: number, rc: number, t: number, n = 14): [number, number][] {
  const p: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const f = -Math.PI + (2 * Math.PI * i) / n;
    p.push([xc + t * Math.sin(f), rc + t * Math.cos(f)]);
  }
  return p;
}

/** A parabolic dish of radius r and depth d, facing +X from the origin, with its back, rim and feed. */
function dish(g: THREE.Object3D, k: Kit, r: number, d: number): void {
  const prof: [number, number][] = [];
  for (let i = 0; i <= 8; i++) { const s = (i / 8) * r; prof.push([d * (s / r) ** 2, s]); }
  add(g, revolve(prof, 32, true), k.white);
  add(g, revolve(prof.map(([x, s]) => [x - 0.08, s] as [number, number]).reverse(), 32, true), k.metal);
  add(g, revolve(circle(d, r, 0.1, 6), 32), k.metal);
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * Math.PI) / 3;
    rod(g, k.metal, V(d, r * 0.95 * Math.cos(a), r * 0.95 * Math.sin(a)), V(d + 0.55 * r, 0, 0), 0.06, 5);
  }
  box(g, k.dark, 0.5, 0.5, 0.5, d + 0.55 * r, 0, 0, 0.05); // feed
}

// ---------- the habitat ring ----------

/** The ring: rim, hub drum, spokes, windows. Turns about her X axis; in metres from its centre. */
function buildRing(k: Kit, spokes: number): THREE.Group {
  const R = BARQUE.ring, g = new THREE.Group();
  g.name = 'ring';
  g.position.x = R.x;
  const parts = new THREE.Group();
  g.add(parts);
  lathe(parts, k.white, circle(0, R.r, R.tube, 16), 96);
  // Stiffening bands round the rim, and an outer walkway band on its rim's equator.
  for (const dx of [-R.tube * 0.7, R.tube * 0.7]) lathe(parts, k.metal, circle(dx, R.r + R.tube * 0.7, 0.12, 6), 96);
  for (let i = 0; i < 24; i++) {
    // Frames every 15 degrees: a band right round the tube.
    const a = (i * Math.PI) / 12, ring = new THREE.Group();
    ring.rotation.x = a;
    lathe(ring, k.metal, [[-0.2, R.tube + 0.06], [0.2, R.tube + 0.06]], 16, R.r, 0);
    parts.add(ring);
  }
  // Windows on both faces of the rim: lit and dark, a row of small panes between each pair of frames.
  for (let i = 0; i < 24; i++) {
    for (const side of [1, -1]) {
      const a = ((i + 0.5) * Math.PI) / 12, w = new THREE.Group();
      w.rotation.x = a;
      const pane = add(w, new THREE.PlaneGeometry(1.6, 0.7), (i * 7 + (side > 0 ? 1 : 4)) % 5 < 3 ? k.lit : k.glass, side * (R.tube + 0.03), R.r + 0.6, 0);
      pane.quaternion.setFromUnitVectors(V(0, 0, 1), V(side, 0, 0));
      box(w, k.dark, 0.1, 2.0, 1.0, side * (R.tube - 0.02), R.r + 0.6, 0, 0.02);
      parts.add(w);
    }
  }
  // Hub drum (turning) and the spokes out to the rim: pressurised tubes with a lift in each.
  lathe(parts, k.white, [[-2.6, 4.4], [2.6, 4.4]], 40);
  lathe(parts, k.metal, [[-2.7, 4.2], [-2.7, 4.55], [-2.5, 4.55]], 40);
  lathe(parts, k.metal, [[2.5, 4.55], [2.7, 4.55], [2.7, 4.2]], 40);
  for (let i = 0; i < spokes; i++) {
    const a = (i * 2 * Math.PI) / spokes, c = Math.cos(a), s = Math.sin(a);
    rod(parts, k.white, V(0, 4.3 * c, 4.3 * s), V(0, (R.r - R.tube + 0.2) * c, (R.r - R.tube + 0.2) * s), 0.85, 12);
    for (const f of [0.3, 0.55, 0.8]) {
      const rr = 4.3 + f * (R.r - R.tube - 4.3);
      const band = new THREE.Group();
      band.rotation.x = a;
      box(band, k.metal, 0.3, 2.0, 2.0, 0, rr, 0, 0.05);
      parts.add(band);
    }
  }
  bake(parts, 1);
  return g;
}

// ---------- the model ----------

/** The Barque in metres, origin amidships, as described in the file comment. Scaled by SCALE like the other ships. */
export function buildBarque(opts: BarqueOptions = {}): THREE.Group {
  const g = new THREE.Group();
  g.name = 'barque';
  g.scale.setScalar(SCALE);
  const m = new THREE.Group(); // everything below is in metres
  m.scale.setScalar(1 / SCALE);
  g.add(m);
  const near = buildNear(opts);
  if (opts.lod === false) m.add(near);
  else {
    const lod = new THREE.LOD();
    lod.name = 'barque-lod';
    lod.addLevel(near, 0);
    lod.addLevel(buildBarqueFar(), BARQUE_FAR);
    m.add(lod);
  }
  // Drive plume, shown only while the main drive fires (render/plume.ts takes its place): the wide end at the bells.
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(6, 40, 32, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  plume.name = 'plume';
  plume.rotation.z = Math.PI / 2;
  plume.position.x = BARQUE.stern - 20;
  plume.visible = false;
  m.add(plume);
  return g;
}

function buildNear(opts: BarqueOptions): THREE.Group {
  const k = materials();
  const B = BARQUE;
  const root = new THREE.Group();
  root.name = 'barque-near';
  const hull = new THREE.Group();
  root.add(hull);
  const S = B.spine.half;

  // ---- spine: a 4 m lattice from the shadow shield to the bow module, with pipe runs and walkway rails along it.
  lattice(hull, k.truss, V(B.spine.x0), V(B.spine.x1), 2 * S);
  for (const [y, z, r] of [[1.2, -1.2, 0.16], [-1.2, -1.2, 0.12], [0, -1.4, 0.09]] as const) {
    rod(hull, k.dark, V(B.spine.x0 + 1, y, z), V(B.spine.x1 - 1, y, z), r, 8);
    for (let x = B.spine.x0 + 3; x < B.spine.x1; x += 6) box(hull, k.metal, 0.2, 0.45, 0.45, x, y, z, 0.03); // pipe clamps
  }
  for (const s of [1, -1]) for (const [x0, x1] of [[-28, -20], [-8, 66]]) handrail(hull, k.rail, V(x0, s * S, S), V(x1, s * S, S), V(0, 0, 1), 0.8);

  // ---- drive: three torch bells in a triangle, the drive block, thrust frame and shadow shield.
  const E = B.stern;
  box(hull, k.white, 13, 11, 11, -75, 0, 0, 1.2); // drive block: chamber, feed and power
  box(hull, k.dark, 13.4, 11.4, 1.2, -75, 0, 0, 0.2); // equipment belt
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) box(hull, k.metal, 2, 1.6, 1.6, -71, y * 5.2, z * 5.2, 0.2); // pumps at the corners
  for (const x of [-79.5, -76.5, -73.5, -70.5]) for (const s of [1, -1]) box(hull, k.dark, 1.6, 0.15, 3.2, x, s * 5.55, 2.4, 0.03); // access panels
  lathe(hull, k.dark, [[-82.6, 0], [-82.6, 5], [-81.5, 5.4], [-81.5, 0]], 24); // thrust frame
  lathe(hull, k.shield, [[-68.4, 0], [-68.4, 9.5], [-67.4, 9.5], [-67.4, 0]], 48); // shadow shield
  lathe(hull, k.metal, [[-68.5, 9.4], [-68.5, 9.7], [-67.3, 9.7], [-67.3, 9.4], [-68.5, 9.4]], 48);
  lathe(hull, k.dark, [[-67.4, 0], [-67.4, 3.2], [-66, 2.8], [-66, 0]], 16); // collar onto the spine
  for (let n = 0; n < 3; n++) {
    const a = Math.PI / 2 + (n * 2 * Math.PI) / 3, y = 3.5 * Math.cos(a), z = 3.5 * Math.sin(a);
    lathe(hull, k.dark, [[-84.2, 0], [-84.2, 1.1], [-82.6, 1.4], [-82.6, 0]], 16, y, z); // chamber
    const prof: [number, number][] = [];
    for (let i = 0; i <= 10; i++) { const s = i / 10; prof.push([-84.2 + s * (E + 84.2), 0.7 + 2.1 * Math.pow(s, 0.6)]); }
    lathe(hull, k.bellIn, prof, 32, y, z, true);
    add(hull, revolve(prof.map(([x, r]) => [x, r + 0.06] as [number, number]), 32, true), k.bellOut, 0, y, z, true);
    lathe(hull, k.metal, [[E - 0.1, 2.75], [E - 0.1, 2.95], [E + 0.15, 2.95], [E + 0.15, 2.75], [E - 0.1, 2.75]], 32, y, z); // exit lip
    rod(hull, k.metal, V(-82.6, y * 0.4, z * 0.4), V(-84, y * 1.25, z * 1.25), 0.15, 6); // feed
  }
  box(hull, k.dark, 0.5, 0.5, 0.5, -67.9, 0, 10.0, 0.05);
  add(hull, new THREE.SphereGeometry(0.22, 8, 6), k.lamp, -67.9, 0, 10.35); // stern light, white

  // ---- propellant: four tanks on the diagonals (or eight, in two rings), strapped to the spine.
  const T = B.tanks;
  const runs: [number, number][] = opts.tanks === 'eight' ? [[T.x0, (T.x0 + T.x1) / 2 - 0.8], [(T.x0 + T.x1) / 2 + 0.8, T.x1]] : [[T.x0, T.x1]];
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const ty = T.off * y, tz = T.off * z;
    runs.forEach(([a, b], i) => tank(hull, k, a, b, ty, tz, T.r, (y + z + i * 2) % 4 === 0));
    for (let x = T.x0 + 4; x <= T.x1 - 4; x += 8) {
      rod(hull, k.metal, V(x, S * y, S * z), V(x, ty - 0.68 * T.r * y, tz - 0.68 * T.r * z), 0.18);
      box(hull, k.dark, 0.6, 0.8, 0.8, x, S * y, S * z, 0.06); // strut foot on the longeron
    }
    rod(hull, k.dark, V(T.x0 - 1, ty * 0.5, tz * 0.5), V(-66, ty * 0.3, tz * 0.3), 0.22, 8); // feed to the drive
  }

  // ---- radiators: lattice booms out between the tanks to a root spar, and dark grey panels with coolant headers.
  const R = B.radiators;
  const wings: [number, number][] = opts.radiators === 'cross' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[1, 0], [-1, 0]];
  const reach = opts.radiators === 'cross' ? R.y0 + 0.6 * (R.y1 - R.y0) : R.y1;
  for (const [wy, wz] of wings) {
    const out = (r: number, x: number) => V(x, wy * r, wz * r);
    for (const x of [-60, -36]) lattice(hull, k.truss, out(S, x), out(R.y0, x), 1.2);
    lattice(hull, k.truss, out(R.y0, R.x0), out(R.y0, R.x1), 0.9);
    const mid = (R.y0 + reach) / 2, bays = [[R.y0 + 0.4, mid - 0.15], [mid + 0.15, reach]];
    for (const [r0, r1] of bays) {
      const panel = box(hull, k.radiator, R.x1 - R.x0, r1 - r0, 0.1, (R.x0 + R.x1) / 2, 0, 0, 0.02);
      panel.position.copy(out((r0 + r1) / 2, (R.x0 + R.x1) / 2));
      if (wz) panel.rotation.x = Math.PI / 2;
      for (const x of [R.x0 - 0.1, R.x1 + 0.1]) rod(hull, k.metal, out(r0, x), out(r1, x), 0.16, 8); // headers
      rod(hull, k.dark, out(r1 + 0.1, R.x0), out(r1 + 0.1, R.x1), 0.14, 6); // edge spar
      for (let x = R.x0 + 6; x < R.x1; x += 6) rod(hull, k.dark, out(r0, x), out(r1, x), 0.05, 4); // ribs
    }
    rod(hull, k.metal, out(S, R.x0 + 0.5), out(R.y0, R.x0 + 0.5), 0.14, 6); // supply line back to the spine
  }

  // ---- the still hub, on the spine, carrying the ring's bearing; the ring itself turns (a group of its own).
  const H = B.ring;
  lathe(hull, k.white, [[H.x - 7, 0], [H.x - 7, 2.9], [H.x - 4, 3.4], [H.x + 4, 3.4], [H.x + 7, 2.9], [H.x + 7, 0]], 32);
  for (const x of [H.x - 3, H.x + 3]) lathe(hull, k.metal, [[x - 0.3, 3.4], [x - 0.3, 4.05], [x + 0.3, 4.05], [x + 0.3, 3.4]], 40); // bearing races
  for (const x of [H.x - 6, H.x + 6]) lathe(hull, k.hazard, [[x - 0.25, 3.0], [x - 0.25, 3.2], [x + 0.25, 3.2], [x + 0.25, 3.0]], 32);
  root.add(buildRing(k, opts.spokes ?? 6));

  // ---- cradle frames: a bed frame round each slot, four posts up to a collar facing +z, latches and a hazard band.
  const C = B.cradle;
  for (const x of C.xs) {
    const top = C.top;
    for (const [px, py] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      rod(hull, k.truss, V(x + px * 3, py * 3, S), V(x + px * 1.4, py * 1.4, top - 0.6), 0.22, 6); // posts
      rod(hull, k.truss, V(x + px * 3, py * 3, S), V(x + px * 9.5, py * 9.5, S + 0.2), 0.18, 6); // bed arms
    }
    // The bed: an open frame 19 m square, level with the spine's top, rails along it.
    for (const [a, b] of [[[1, 1], [-1, 1]], [[-1, 1], [-1, -1]], [[-1, -1], [1, -1]], [[1, -1], [1, 1]]] as const) {
      lattice(hull, k.truss, V(x + a[0] * 9.5, a[1] * 9.5, S + 0.2), V(x + b[0] * 9.5, b[1] * 9.5, S + 0.2), 0.6, 1.2);
    }
    for (const s of [1, -1]) handrail(hull, k.rail, V(x - 9, s * 9.5, S + 0.5), V(x + 9, s * 9.5, S + 0.5), V(0, 0, 1), 0.7);
    // The collar: a short drum, a capture ring and four latch blocks; a hazard band round its base.
    const c = new THREE.Group();
    c.position.set(x, 0, top);
    c.rotation.y = -Math.PI / 2; // lathe's +x to +z
    lathe(c, k.metal, [[-1.6, 0], [-1.6, 1.9], [-0.25, 1.9], [-0.25, 1.65], [0, 1.65], [0, 0]], 32);
    lathe(c, k.hazard, [[-1.5, 1.92], [-0.9, 1.92]], 32);
    add(c, revolve(circle(-0.05, 1.75, 0.09, 8), 40), k.metal);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      box(c, k.dark, 0.5, 0.35, 0.35, -0.2, 2.05 * Math.cos(a), 2.05 * Math.sin(a), 0.05);
    }
    box(hull, k.dark, 4, 4, 0.6, x, 0, top - 1.9, 0.1); // the posts' head plate
    hull.add(c);
    // Floodlights on two posts, aimed up the slot.
    for (const s of [1, -1]) {
      box(hull, k.dark, 0.5, 0.5, 0.35, x + s * 2.2, -s * 2.2, top - 1.0, 0.05);
      add(hull, new THREE.PlaneGeometry(0.35, 0.35), k.lamp, x + s * 2.2, -s * 2.2, top - 0.81);
    }
  }

  // ---- bow module: a white pressure hull (bridge, labs, stores), the nose and docking port; the survey kit on top and on its side.
  const M = B.module;
  const mx = (M.x0 + M.x1) / 2;
  box(hull, k.white, M.x1 - M.x0, 2 * M.half, 2 * M.half, mx, 0, 0, 1.6);
  box(hull, k.dark, M.x1 - M.x0 + 0.3, 2 * M.half + 0.3, 0.8, mx, 0, -2.2, 0.15); // equipment belt
  lathe(hull, k.white, [[M.x1 - 0.5, 5.2], [M.x1 + 1.2, 4.6], [B.bow - 1.2, 2.4], [B.bow - 1.2, 0]], 32); // nose
  lathe(hull, k.metal, [[B.bow - 1.3, 2.3], [B.bow - 1.3, 2.55], [B.bow - 0.15, 2.55], [B.bow - 0.15, 1.6], [B.bow, 1.6], [B.bow, 0]], 32); // docking collar
  add(hull, revolve(circle(B.bow - 0.1, 2.1, 0.12, 8), 40), k.metal); // capture ring
  rod(hull, k.metal, V(M.x1 - 1, 3, M.half), V(M.x1 + 1, 3, M.half + 5), 0.05, 4); // whip antenna (behind the port face: nothing may stand ahead of it)
  for (const s of [1, -1]) {
    // Bridge windows round the forward end, a hatch with its hazard surround and rails, running lights (red to port, green to starboard).
    for (let i = 0; i < 5; i++) {
      const pane = add(hull, new THREE.PlaneGeometry(1.0, 0.7), i % 2 ? k.glass : k.lit, M.x1 - 2 - i * 1.4, s * (M.half + 0.02), 2.6);
      pane.quaternion.setFromUnitVectors(V(0, 0, 1), V(0, s, 0));
    }
    box(hull, k.hazard, 2.0, 0.12, 2.6, M.x0 + 4, s * (M.half - 0.02), 0.6, 0.03);
    box(hull, k.white, 1.6, 0.2, 2.2, M.x0 + 4, s * (M.half + 0.02), 0.6, 0.05);
    handrail(hull, k.rail, V(M.x0 + 2, s * M.half, 2), V(M.x1 - 3, s * M.half, 2), V(0, s, 0), 0.3);
    box(hull, k.dark, 0.4, 0.4, 0.4, M.x1 - 1, s * (M.half - 0.6), M.half - 0.2, 0.05);
    add(hull, new THREE.SphereGeometry(0.2, 8, 6), s > 0 ? k.red : k.green, M.x1 - 1, s * (M.half - 0.6), M.half + 0.1);
  }
  const survey = opts.survey ?? 'full';
  if (survey !== 'optical') {
    // Radar dish: a lattice mast up off the roof, a turntable, an 11 m dish looking up and ahead.
    lattice(hull, k.truss, V(M.x0 + 5, 0, M.half), V(M.x0 + 5, 0, M.half + 7), 1.0);
    const turntable = lathe(hull, k.metal, [[0, 1.3], [0.6, 1.3]], 24);
    turntable.rotation.y = -Math.PI / 2;
    turntable.position.set(M.x0 + 5, 0, M.half + 7);
    const d = new THREE.Group();
    d.position.set(M.x0 + 5, 0, M.half + 8.2);
    d.rotation.y = -Math.PI / 2 + 0.6;
    dish(d, k, 5.5, 1.6);
    hull.add(d);
  }
  if (survey !== 'radar') {
    // Telescope: a 3.6 m barrel with a sunshade, on a fork mount over the forward roof, looking ahead and up.
    const t = new THREE.Group();
    t.position.set(M.x1 - 4, -2.2, M.half + 3.2);
    t.rotation.y = -0.25;
    lathe(t, k.white, [[-6, 1.6], [-6, 1.8], [3, 1.8], [3, 1.6]], 32);
    lathe(t, k.dark, [[3, 1.75], [6.5, 1.95]], 32);
    add(t, revolve([[-1, 1.65], [6.5, 1.85]], 32, true), k.dark); // the shade's inside
    lathe(t, k.dark, [[-1, 1.65], [-1, 0]], 24); // the objective's cell, seen down the barrel
    lathe(t, k.dark, [[6.5, 1.95], [6.5, 1.85]], 32); // the shade's lip
    lathe(t, k.metal, [[-6.6, 0], [-6.6, 1.5], [-6, 1.5]], 24); // camera end
    for (const x of [-3, 0]) lathe(t, k.metal, [[x - 0.2, 1.8], [x - 0.2, 1.95], [x + 0.2, 1.95], [x + 0.2, 1.8]], 32);
    hull.add(t);
    for (const s of [1, -1]) rod(hull, k.metal, V(M.x1 - 4, -2.2 + s * 2.1, M.half), V(M.x1 - 4, -2.2 + s * 2.1, M.half + 3.2), 0.25, 8); // fork
    box(hull, k.dark, 2, 5, 0.6, M.x1 - 4, -2.2, M.half + 0.3, 0.1); // turntable base
  }
  if (survey === 'full') {
    // Probe launcher rack on the starboard side: eight tubes in two rows, with their breech blocks.
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < 4; i++) lathe(hull, k.metal, [[M.x0 + 3, 0.7], [M.x0 + 12, 0.7]], 16, -(M.half + 0.8 + i * 1.55), -3.4 + row * 1.6);
      box(hull, k.dark, 1.2, 6.6, 3.2, M.x0 + 2.4, -(M.half + 3.1), -2.6, 0.1); // breech block
    }
    box(hull, k.metal, 9.4, 6.8, 0.3, M.x0 + 7.5, -(M.half + 3.1), -1.0, 0.05); // rack top plate
    box(hull, k.hazard, 0.3, 6.6, 3.2, M.x0 + 12.15, -(M.half + 3.1), -2.6, 0.03); // muzzle band
  }

  // ---- thruster quads: four at the drive block's corners, four round the bow module, and pairs under the spine.
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const r = Math.SQRT1_2;
    box(hull, k.metal, 1.4, 1.4, 1.4, -75, y * 6.1, z * 6.1, 0.1);
    quad(hull, k, -75, y * 7.1, z * 7.1, y * r, z * r);
    box(hull, k.metal, 1.4, 1.4, 1.4, M.x0 + 2, y * 6.3, z * 6.3, 0.1);
    quad(hull, k, M.x0 + 2, y * 7.3, z * 7.3, y * r, z * r);
  }
  for (const x of [-4, 44]) {
    for (const s of [1, -1]) {
      lattice(hull, k.truss, V(x, s * 1.2, -S), V(x, s * 4.5, -4.8), 0.6);
      quad(hull, k, x, s * 5.2, -5.4, s * 0.55, -0.83);
    }
  }

  bake(hull, 1);
  return root;
}

/**
 * Her far model (beyond BARQUE_FAR): the same outline in a few hundred
 * triangles, plain colours, for a ship a few pixels long. The ring is named
 * 'ring' here too, so it turns with the near one.
 */
export function buildBarqueFar(): THREE.Group {
  const k = materials();
  const B = BARQUE;
  const g = new THREE.Group();
  g.name = 'barque-far';
  const hull = new THREE.Group();
  g.add(hull);
  box(hull, k.truss, B.spine.x1 - B.spine.x0, 4, 4, (B.spine.x0 + B.spine.x1) / 2, 0, 0, 0.2);
  box(hull, k.white, 13, 11, 11, -75, 0, 0, 0.5);
  lathe(hull, k.bellOut, [[B.stern, 6.5], [-83, 3]], 8);
  lathe(hull, k.shield, [[-68.4, 0], [-68.4, 9.5], [-67.4, 9.5], [-67.4, 0]], 12);
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    lathe(hull, (y + z) % 4 === 0 ? k.gold : k.silver, [[B.tanks.x0, 0], [B.tanks.x0 + 3, B.tanks.r], [B.tanks.x1 - 3, B.tanks.r], [B.tanks.x1, 0]], 8, y * B.tanks.off, z * B.tanks.off);
  }
  const R = B.radiators;
  for (const s of [1, -1]) box(hull, k.radiator, R.x1 - R.x0, R.y1 - R.y0, 0.2, (R.x0 + R.x1) / 2, (s * (R.y0 + R.y1)) / 2, 0, 0.05);
  lathe(hull, k.white, [[B.ring.x - 7, 3], [B.ring.x + 7, 3]], 12);
  for (const x of B.cradle.xs) box(hull, k.truss, 19, 19, 0.6, x, 0, B.spine.half + 0.2, 0.1);
  box(hull, k.white, B.module.x1 - B.module.x0, 2 * B.module.half, 2 * B.module.half, (B.module.x0 + B.module.x1) / 2, 0, 0, 0.6);
  lathe(hull, k.white, [[B.module.x1, 5], [B.bow, 2], [B.bow, 0]], 12);
  bake(hull, 1);
  const ring = new THREE.Group();
  ring.name = 'ring';
  ring.position.x = B.ring.x;
  const rp = new THREE.Group();
  ring.add(rp);
  lathe(rp, k.white, circle(0, B.ring.r, B.ring.tube, 6), 32);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    rod(rp, k.white, V(0, -B.ring.r * Math.cos(a), -B.ring.r * Math.sin(a)), V(0, B.ring.r * Math.cos(a), B.ring.r * Math.sin(a)), 0.9, 4);
  }
  bake(rp, 1);
  g.add(ring);
  return g;
}
