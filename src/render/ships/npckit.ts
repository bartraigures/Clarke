// Shared parts for the NPC-only ship models (brig, transport, sloop, cutter;
// docs/npcs.md stage N2): one set of hull-kit materials for all four classes,
// so ten ships near the camera still use the same few shaders, and the
// working hardware every ship of the family carries: open lattice truss,
// foil-wrapped propellant tanks, radiator wings on pylons, shadow shield and
// bells, thruster quads, docking collars, portholes (instanced), running
// lights. Plain engineering hardware: white thermal paint, foil, bare metal,
// functional markings only (hazard frames on hatches and ports).
//
// Local frame as for every ship model: +X forward (bow), +Y port, +Z up, in
// metres. Each model is a group holding a detailed 'npc-near' group (merged
// per material by bake()), a cheap 'npc-far' group (a few hundred triangles)
// and the hidden placeholder 'plume' cone at the nozzle that
// render/plume.ts attachExhaust() replaces with a real exhaust.
import * as THREE from 'three/webgpu';
import { bake, bellMaterial, chamferBox, glass, glow, hazardMaterial, revolve, rng, surface } from '../hullkit';

export interface NpcKit {
  white: THREE.Material;
  cream: THREE.Material;
  grey: THREE.Material;
  truss: THREE.Material;
  metal: THREE.Material;
  dark: THREE.Material;
  gold: THREE.Material;
  silver: THREE.Material;
  radiator: THREE.Material;
  shield: THREE.Material;
  bellOut: THREE.Material;
  bellIn: THREE.Material;
  rail: THREE.Material;
  hazard: THREE.Material;
  oxide: THREE.Material;
  glass: THREE.Material;
  lit: THREE.Material;
  lamp: THREE.Material;
  red: THREE.Material;
  green: THREE.Material;
  /** Far LOD: plain, untextured. */
  farLight: THREE.Material;
  farDark: THREE.Material;
}
let kit: NpcKit | null = null;

/** The materials, made on first use (importing this needs no GPU or DOM). */
// Space has no environment light to reflect, so a bare-metal (metalness ~0.9)
// part shows black but for its highlights; seen from a few hundred metres a
// ship built of them reads as a dark silhouette. Structure and fittings are
// therefore painted or anodised (low metalness, light albedo); only the foil,
// the bells and the glass are true mirrors.
export function npcKit(): NpcKit {
  if (kit) return kit;
  const structure = surface({ name: 'npc-structure', color: 0xb4b7bb, detail: 'machinery', roughness: 0.55, metalness: 0.3, wear: 0.15, grime: 0.35 });
  return (kit = {
    white: surface({ name: 'npc-white', color: 0xdcdcd6, detail: 'plating', roughness: 0.6, metalness: 0.05, wear: 0.3, grime: 0.45 }),
    cream: surface({ name: 'npc-cream', color: 0xcbc4b3, detail: 'plating', roughness: 0.65, metalness: 0.05, wear: 0.35, grime: 0.55 }),
    grey: surface({ name: 'npc-grey', color: 0xa3a7ab, detail: 'plating', roughness: 0.6, metalness: 0.05, wear: 0.3, grime: 0.45 }),
    truss: structure,
    metal: structure,
    dark: surface({ name: 'npc-dark', color: 0x45474b, detail: 'machinery', roughness: 0.65, metalness: 0.2, wear: 0.35, grime: 0.3 }),
    gold: surface({ name: 'npc-foil-gold', color: 0xd2a640, detail: 'foil', roughness: 0.28, metalness: 1, grime: 0.15 }),
    silver: surface({ name: 'npc-foil-silver', color: 0xd4d7db, detail: 'foil', roughness: 0.24, metalness: 1, grime: 0.15 }),
    radiator: surface({ name: 'npc-radiator', color: 0x2c2d30, detail: 'radiator', roughness: 0.7, metalness: 0.35, grime: 0.15, side: THREE.DoubleSide }), // no glow: radiatorHeat follows the flown ship's drive
    shield: surface({ name: 'npc-shield', color: 0x85878a, detail: 'machinery', roughness: 0.85, metalness: 0.2, wear: 0.2, grime: 0.6 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    rail: surface({ name: 'npc-rail', color: 0xd9a520, detail: 'machinery', roughness: 0.55, metalness: 0.2, wear: 0.4, grime: 0.3 }),
    hazard: hazardMaterial(),
    oxide: surface({ name: 'npc-oxide', color: 0x8c5a48, detail: 'plating', roughness: 0.7, metalness: 0.1, wear: 0.35, grime: 0.5 }),
    glass: glass('npc-glass'),
    lit: glow(0xd9b47a, 'npc-window-lit'),
    lamp: glow(0xfff4dd, 'npc-lamp'),
    red: glow(0xff3020, 'npc-light-port'),
    green: glow(0x30ff60, 'npc-light-stbd'),
    farLight: Object.assign(new THREE.MeshStandardNodeMaterial({ color: 0xc8c8c2, roughness: 0.65, metalness: 0.1 }), { name: 'npc-far-light' }),
    farDark: Object.assign(new THREE.MeshStandardNodeMaterial({ color: 0x3a3b3e, roughness: 0.7, metalness: 0.4, side: THREE.DoubleSide }), { name: 'npc-far-dark' }),
  });
}

// ---------- seeds ----------
/** A stable 32-bit seed from a ship id ('n12') or any string. */
export function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** One of `n` choices, from a seed and a salt so that the choices are independent. */
export function pick(seed: number, salt: number, n: number): number {
  return Math.floor(rng((seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0)() * n) % n;
}

// ---------- building blocks (metres) ----------
export const V = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V(1), Y = V(0, 1), Z = V(0, 0, 1);

export function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}

/** Chamfered box centred at (x, y, z). */
export function box(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.05): THREE.Mesh {
  return add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
}

/** Plain box (12 triangles), for the many small or far things. */
export function block(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number): THREE.Mesh {
  return add(g, new THREE.BoxGeometry(sx, sy, sz), mat, x, y, z);
}

/**
 * A plain box with only some faces: `keep` in BoxGeometry's order (+X, -X,
 * +Y, -Y, +Z, -Z). For stacks, where a face against a neighbour is never seen.
 */
export function crate(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, keep: boolean[]): THREE.Mesh | null {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  const idx = geo.index!, out: number[] = [];
  geo.groups.forEach((gr, i) => { if (keep[i]) for (let j = gr.start; j < gr.start + gr.count; j++) out.push(idx.getX(j)); });
  if (!out.length) return null;
  geo.setIndex(out);
  geo.clearGroups();
  return add(g, geo, mat, x, y, z);
}

/** Revolved part along X, centred on (y, z). Profiles run aft to fore, outside on the left. */
export function lathe(g: THREE.Object3D, mat: THREE.Material, profile: [number, number][], sides: number, y = 0, z = 0, keepUV = false): THREE.Mesh {
  return add(g, revolve(profile, sides, false), mat, 0, y, z, keepUV);
}

/** Flat-faced revolved part (an n-sided prism or pyramid), a flat face up. */
export function facets(g: THREE.Object3D, mat: THREE.Material, profile: [number, number][], sides: number, y = 0, z = 0): THREE.Mesh {
  const geo = revolve(profile, sides, false, Math.PI * 2, Math.PI / sides);
  geo.computeVertexNormals(); // non-indexed: one normal per face
  return add(g, geo, mat, 0, y, z);
}

/** A round bar from a to b. Open ends (no caps) when `open`. */
export function rod(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6, open = false): THREE.Mesh {
  const d = b.clone().sub(a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), sides, 1, open), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(Y, d.normalize());
  g.add(m);
  return m;
}

/**
 * Open lattice beam of square section `w` from a to b: four corner longerons,
 * a batten frame every bay (one bay per `w` of length, or `bay`) and one
 * diagonal across each face of each bay.
 */
export function lattice(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, w: number, bay = w): void {
  const d = b.clone().sub(a);
  const L = d.length();
  const up = Math.abs(d.clone().normalize().z) > 0.9 ? X : Z;
  // Keep the beam's faces square to the ship (no twist about the beam's axis).
  const side = d.clone().normalize().cross(up).normalize(), top = side.clone().cross(d.clone().normalize()).normalize();
  const at = (s: number, cy: number, cz: number) => a.clone().addScaledVector(d, s / L).addScaledVector(side, (cy * w) / 2).addScaledVector(top, (cz * w) / 2);
  const bays = Math.max(1, Math.round(L / bay));
  const rl = Math.max(0.04, w * 0.045), rb = Math.max(0.025, w * 0.025);
  const C: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (const [cy, cz] of C) rod(g, mat, at(0, cy, cz), at(L, cy, cz), rl, 6);
  for (let i = 0; i <= bays; i++) {
    const s = (i / bays) * L;
    for (let k = 0; k < 4; k++) rod(g, mat, at(s, ...C[k]), at(s, ...C[(k + 1) % 4]), rb, 4, true);
    if (i === bays) break;
    const s1 = ((i + 1) / bays) * L;
    for (let k = 0; k < 4; k++) {
      const [p, n] = (i + k) % 2 ? [C[k], C[(k + 1) % 4]] : [C[(k + 1) % 4], C[k]];
      rod(g, mat, at(s, ...p), at(s1, ...n), rb, 4, true);
    }
  }
}

/** A thruster quad, `size` metres across its housing, facing outboard along (0, outY, outZ): housing, foil cap, four bells across and one out. */
export function quad(g: THREE.Object3D, k: NpcKit, x: number, y: number, z: number, outY: number, outZ: number, size = 1.3): void {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  q.rotation.x = Math.atan2(outZ, outY) - Math.PI / 2; // local +Z outboard
  q.scale.setScalar(size / 1.3);
  box(q, k.dark, 0.9, 0.9, 0.55, 0, 0, 0.2, 0.08);
  box(q, k.gold, 0.6, 0.6, 0.05, 0, 0, 0.49, 0.02);
  box(q, k.metal, 0.5, 0.5, 0.45, 0, 0, -0.25, 0.04); // pedestal
  const prof: [number, number][] = [[-0.18, 0.08], [-0.04, 0.14], [0.18, 0.2]];
  const outer = revolve(prof.map(([px, r]) => [px, r + 0.012] as [number, number]), 8);
  const inner = revolve(prof, 8, true);
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]]) {
    const n = new THREE.Group();
    n.position.set(dx * 0.6, dy * 0.6, 0.25 + dz * 0.45);
    n.quaternion.setFromUnitVectors(X, V(dx, dy, dz));
    add(n, outer, k.bellOut, 0, 0, 0, true);
    add(n, inner, k.bellIn, 0, 0, 0, true);
    q.add(n);
  }
  g.add(q);
}

/** Foil-wrapped propellant tank along X: domed ends, blanket bands alternating gold and silver, strap rings. */
export function tank(g: THREE.Object3D, k: NpcKit, x: number, y: number, z: number, r: number, len: number, startGold: boolean, sides = 20): void {
  const segs = Math.max(2, Math.round(len / (2.2 * r)));
  for (let i = 0; i < segs; i++) {
    const x0 = x - len / 2 + (i * len) / segs, x1 = x0 + len / segs;
    lathe(g, (i % 2 === 0) === startGold ? k.gold : k.silver, [[x0, r], [x1, r]], sides, y, z);
  }
  const dome = (xc: number, dir: number, mat: THREE.Material) => {
    const prof: [number, number][] = [];
    for (let i = 0; i <= 4; i++) { const a = (i / 4) * (Math.PI / 2); prof.push([xc + dir * Math.sin(a) * r * 0.7, Math.max(0.02 * r, Math.cos(a) * r)]); }
    if (dir < 0) prof.reverse();
    lathe(g, mat, prof, sides, y, z);
  };
  dome(x + len / 2, 1, ((segs - 1) % 2 === 0) === startGold ? k.gold : k.silver);
  dome(x - len / 2, -1, startGold ? k.gold : k.silver);
  for (let i = 1; i < segs; i++) {
    const xs = x - len / 2 + (i * len) / segs, t = Math.max(0.08, r * 0.03);
    lathe(g, k.metal, [[xs - t, r], [xs - t, r * 1.025], [xs + t, r * 1.025], [xs + t, r]], sides, y, z);
  }
}

/** A grab rail on stanchions, standing h off a surface whose outward normal is n. */
export function handrail(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, n: THREE.Vector3, h = 0.3): void {
  const off = n.clone().multiplyScalar(h);
  rod(g, mat, a.clone().add(off), b.clone().add(off), 0.03, 4, true);
  const L = a.distanceTo(b), c = Math.max(2, Math.round(L / 2.5) + 1);
  for (let i = 0; i < c; i++) {
    const p = a.clone().lerp(b, i / (c - 1));
    rod(g, mat, p, p.clone().add(off), 0.025, 4, true);
  }
}

/**
 * A radiator wing in a plane containing the ship's axis: a lattice pylon from
 * the hull at radius r0 out to r1 along the direction `dir` (in the YZ plane),
 * carrying `panels` panels of length `len` (along X) and width `w` each, end
 * to end outward, with an edge spar and coolant headers. Centred at x.
 */
export function radiatorWing(g: THREE.Object3D, k: NpcKit, x: number, dir: THREE.Vector3, r0: number, len: number, w: number, panels: number, pylon = 0.9): void {
  const d = dir.clone().normalize();
  const n = X.clone().cross(d).normalize(); // panel normal
  const at = (r: number, dx = 0) => V(x + dx, d.y * r, d.z * r);
  const r1 = r0 + 1.5;
  lattice(g, k.truss, at(r0 - 0.5), at(r1), pylon);
  lattice(g, k.truss, at(r1, -len / 2), at(r1, len / 2), pylon * 0.7);
  let r = r1 + 0.2;
  for (let i = 0; i < panels; i++) {
    const m = box(g, k.radiator, len, w, 0.1, x, 0, 0, 0.015);
    m.position.copy(at(r + w / 2));
    m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, d, n));
    const spar = box(g, k.dark, len + 0.2, 0.16, 0.18, x, 0, 0, 0.03);
    spar.position.copy(at(r + w));
    spar.quaternion.copy(m.quaternion);
    for (const dx of [-len / 2 - 0.05, len / 2 + 0.05]) rod(g, k.metal, at(r, dx), at(r + w, dx), 0.09, 6);
    r += w + 0.3;
  }
}

/** Docking collar at the bow, its face at x facing +X: collar, capture ring, hatch face, latches, a hazard frame. */
export function dockingPort(g: THREE.Object3D, k: NpcKit, x: number, r: number, depth = 2): void {
  lathe(g, k.dark, [[x - depth, 0], [x - depth, r * 1.25], [x - depth * 0.6, r * 1.15], [x - depth * 0.6, r], [x - 0.2, r], [x - 0.2, 0]], 20);
  lathe(g, k.metal, [[x - 0.2, r * 0.7], [x - 0.2, r * 1.05], [x, r * 1.02], [x, r * 0.7], [x - 0.2, r * 0.7]], 20);
  lathe(g, k.hazard, [[x - depth * 0.6 + 0.01, r * 1.25], [x - depth * 0.6 + 0.01, r * 1.152]], 20); // facing forward
  lathe(g, k.dark, [[x - 0.1, r * 0.7], [x - 0.1, 0]], 20);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    box(g, k.metal, 0.3, 0.25, 0.25, x - 0.3, r * 1.05 * Math.cos(a), r * 1.05 * Math.sin(a), 0.03);
  }
}

/** A dish on a short mast, the mast foot at p, dish facing up and forward by `tilt`. */
export function dish(g: THREE.Object3D, k: NpcKit, p: THREE.Vector3, r: number, mast: number, tilt = 0.5): void {
  rod(g, k.metal, p, p.clone().add(V(0, 0, mast)), Math.max(0.05, r * 0.06), 6);
  const d = new THREE.Group();
  d.position.copy(p).add(V(0, 0, mast + 0.05));
  d.rotation.y = -Math.PI / 2 + tilt;
  const prof: [number, number][] = [];
  for (let i = 0; i <= 4; i++) { const rr = (i / 4) * r; prof.push([0.25 * r * (rr / r) ** 2, Math.max(0.01, rr)]); }
  add(d, revolve(prof, 16, true), k.white);
  add(d, revolve(prof.map(([x, rr]) => [x - 0.03 * r, rr] as [number, number]), 16, false), k.metal); // back, facing aft
  rod(d, k.metal, V(0), V(0.7 * r), Math.max(0.015, r * 0.025), 4);
  g.add(d);
}

/** A whip antenna. */
export function whip(g: THREE.Object3D, k: NpcKit, p: THREE.Vector3, h: number): void {
  rod(g, k.metal, p, p.clone().add(V(0, 0, h)), Math.max(0.03, h * 0.01), 4);
}

/** Running lights: red to port (+Y), green to starboard (-Y), at x on a hull of half-width w, height z. */
export function runningLights(g: THREE.Object3D, k: NpcKit, x: number, w: number, z: number): void {
  for (const s of [1, -1]) {
    box(g, k.dark, 0.4, 0.3, 0.3, x, s * w, z, 0.04);
    add(g, new THREE.SphereGeometry(0.16, 8, 6), s > 0 ? k.red : k.green, x, s * (w + 0.18), z);
  }
}

/**
 * The drive: shield face at xs (aft of everything crewed), thrust frame,
 * `n` bells of exit radius `re` ending at the exit plane `exit`,
 * set round the axis at radius `ring` (0 for one bell). Adds the hidden
 * 'plume' cone (one for the cluster, of the bells' combined exit area) to
 * `plumeHost`. Returns the exit plane's x.
 */
export function drive(g: THREE.Object3D, plumeHost: THREE.Object3D, k: NpcKit, o: { xs: number; shieldR: number; n: number; re: number; exit: number; ring: number; sides?: number }): number {
  const { xs, shieldR, n, re, exit, ring } = o;
  const sides = o.sides ?? 24;
  const t = Math.max(0.4, shieldR * 0.05);
  lathe(g, k.shield, [[xs - t, 0], [xs - t, shieldR], [xs, shieldR], [xs, 0]], 40);
  lathe(g, k.metal, [[xs - t - 0.1, shieldR * 0.97], [xs - t - 0.1, shieldR * 1.02], [xs + 0.1, shieldR * 1.02], [xs + 0.1, shieldR * 0.97], [xs - t - 0.1, shieldR * 0.97]], 40);
  const frameR = ring + re * 0.7;
  const x0 = xs - t, xf = x0 - Math.max(1, re * 0.5);
  lathe(g, k.dark, [[xf, 0], [xf, frameR * 0.8], [x0, frameR + re * 0.3], [x0, 0]], 16); // thrust frame
  const len = xf - exit;
  for (let i = 0; i < n; i++) {
    const a = Math.PI / 2 + (i * 2 * Math.PI) / n;
    const y = n > 1 ? ring * Math.cos(a) : 0, z = n > 1 ? ring * Math.sin(a) : 0;
    lathe(g, k.dark, [[xf - re * 0.5, 0], [xf - re * 0.5, re * 0.35], [xf, re * 0.45], [xf, 0]], 12, y, z); // chamber
    const prof: [number, number][] = [];
    for (let j = 0; j <= 8; j++) { const s = j / 8; prof.push([xf - re * 0.5 - s * (len - re * 0.5), re * (0.25 + 0.75 * Math.pow(s, 0.6))]); }
    prof.reverse(); // aft to fore
    add(g, revolve(prof, sides, true), k.bellIn, 0, y, z, true);
    add(g, revolve(prof.map(([x, r]) => [x, r + re * 0.03] as [number, number]), sides), k.bellOut, 0, y, z, true);
    lathe(g, k.metal, [[exit, re * 0.98], [exit, re * 1.06], [exit + re * 0.08, re * 1.06], [exit + re * 0.08, re * 0.98], [exit, re * 0.98]], sides, y, z);
  }
  const rp = re * Math.sqrt(n) * (n > 1 ? 1.1 : 1);
  const L = Math.max(20, rp * 9);
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(rp, L, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  plume.name = 'plume';
  plume.rotation.z = Math.PI / 2; // wide end at the exit plane, apex trailing aft
  plume.position.x = exit - L / 2;
  plume.visible = false;
  plume.userData.noBake = true;
  plumeHost.add(plume);
  return exit;
}

/**
 * Portholes, gathered while building and drawn as two instanced meshes (dark
 * glass and lit), one draw call each.
 */
export class Portholes {
  private dark: THREE.Matrix4[] = [];
  private lit: THREE.Matrix4[] = [];
  constructor(private r = 0.35, private rnd: () => number = Math.random, private litShare = 0.35) {}
  /** A porthole at p on a face whose outward normal is n. */
  add(p: THREE.Vector3, n: THREE.Vector3): void {
    const m = new THREE.Matrix4().compose(p.clone().addScaledVector(n, 0.03), new THREE.Quaternion().setFromUnitVectors(Z, n.clone().normalize()), V(1, 1, 1));
    (this.rnd() < this.litShare ? this.lit : this.dark).push(m);
  }
  /** A row along x from x0 to x1 every `step`, on a face at (y, z) with normal n. */
  row(x0: number, x1: number, step: number, y: number, z: number, n: THREE.Vector3): void {
    const c = Math.max(1, Math.floor((x1 - x0) / step) + 1);
    const s0 = (x0 + x1) / 2 - ((c - 1) * step) / 2;
    for (let i = 0; i < c; i++) this.add(V(s0 + i * step, y, z), n);
  }
  /** A row across y on a face of constant x (bow or stern face), normal n. */
  rowY(y0: number, y1: number, step: number, x: number, z: number, n: THREE.Vector3): void {
    const c = Math.max(1, Math.floor((y1 - y0) / step) + 1);
    const s0 = (y0 + y1) / 2 - ((c - 1) * step) / 2;
    for (let i = 0; i < c; i++) this.add(V(x, s0 + i * step, z), n);
  }
  build(g: THREE.Object3D, k: NpcKit): void {
    const geo = new THREE.CircleGeometry(this.r, 8);
    for (const [list, mat, name] of [[this.dark, k.glass, 'portholes'], [this.lit, k.lit, 'portholes-lit']] as const) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      im.name = name;
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      g.add(im);
    }
  }
}

/** The far LOD's parts: plain boxes, prisms and cones in two flat materials. */
export const far = {
  box(g: THREE.Object3D, light: boolean, sx: number, sy: number, sz: number, x: number, y = 0, z = 0): THREE.Mesh {
    const k = npcKit();
    return block(g, light ? k.farLight : k.farDark, sx, sy, sz, x, y, z);
  },
  /** An n-sided prism or cone along X from x0 (radius r0) to x1 (radius r1). */
  prism(g: THREE.Object3D, light: boolean, x0: number, r0: number, x1: number, r1: number, sides = 6, y = 0, z = 0): THREE.Mesh {
    const k = npcKit();
    const prof: [number, number][] = [[x0, 0], [x0, r0], [x1, r1], [x1, 0]].filter(([, r], i, a) => !(r === 0 && i > 0 && i < a.length - 1)) as [number, number][];
    return add(g, revolve(prof, sides), light ? k.farLight : k.farDark, 0, y, z);
  },
  /** A flat panel (radiator) of size len x w centred at (x, y, z), its width along dir. */
  panel(g: THREE.Object3D, len: number, w: number, x: number, dir: THREE.Vector3, r: number): THREE.Mesh {
    const k = npcKit();
    const d = dir.clone().normalize();
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len, w), k.farDark);
    m.position.set(x, d.y * r, d.z * r);
    m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, d, X.clone().cross(d).normalize()));
    g.add(m);
    return m;
  },
};

/** Distance beyond which the far LOD is drawn, m (scaled by the ship's length). */
export const farFrom = (length: number) => Math.max(2500, 25 * length);

/**
 * Wrap up a model: bake the near group (one mesh per material; instanced
 * portholes stay as they are), hide the far group, and name it all.
 */
export function finish(root: THREE.Group, near: THREE.Group, farG: THREE.Group, cls: string, variant: string, length: number): THREE.Group {
  near.name = 'npc-near';
  farG.name = 'npc-far';
  bake(near, 1);
  bake(farG, 1);
  farG.visible = false;
  root.name = `npc-${cls}`;
  root.userData.npc = { cls, variant, length, far: farFrom(length) };
  return root;
}

/** Show the near or far model for a camera at `distance` metres. */
export function setNpcLod(model: THREE.Object3D, distance: number): void {
  const info = model.userData.npc as { far: number } | undefined;
  const near = model.getObjectByName('npc-near'), farG = model.getObjectByName('npc-far');
  if (!info || !near || !farG) return;
  const isFar = distance > info.far;
  near.visible = !isFar;
  farG.visible = isFar;
}
