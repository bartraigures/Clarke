// Parts shared by the armed ships (render/ships/privateer.ts, lugger.ts;
// docs/privateer.md, art/concepts/privateer-hero.png and lugger-hero.png):
// their materials, the building blocks (lattice, rods, thruster quads, foil
// tanks), and the fitted arms (sim/arms.ts) as models of their own.
//
// Hardpoints: each ship model bakes an empty MOUNT for every hardpoint into
// its hull (a turret ring, a saddle row for the coilgun, a bare drone cradle,
// the clamp's ring), and puts each fitted item in a group of its own named
// `arm:<slot>` (ARM_PREFIX), baked by itself, hidden until setArms shows it.
// So an unfitted hardpoint shows its empty mount, and fitting costs no
// rebuild. Each item keeps to one to three materials, so a fully armed
// privateer stays inside the Packet's draw-call budget.
//
// Local frame as for every ship: +X forward (bow), +Y port, +Z up; metres.
// An item is built in its slot's frame: +Z out of the surface it stands on,
// +X along the ship's bow.
import * as THREE from 'three/webgpu';
import { bake, bellMaterial, chamferBox, glass, glow, hazardMaterial, revolve, rodMesh, surface } from '../hullkit';
import { markNozzle } from './nozzles';

/** Name prefix of the groups holding fitted items: `arm:turret1`. */
export const ARM_PREFIX = 'arm:';

// ---------- materials (made on first use, so importing this needs no GPU or DOM) ----------
export interface RaiderKit {
  truss: THREE.Material;
  gold: THREE.Material;
  silver: THREE.Material;
  white: THREE.Material;
  patch: THREE.Material;
  metal: THREE.Material;
  dark: THREE.Material;
  copper: THREE.Material;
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
let kit: RaiderKit | null = null;

export function raiderMaterials(): RaiderKit {
  return (kit ??= {
    truss: surface({ name: 'raider-truss', color: 0xa9adb2, detail: 'machinery', roughness: 0.42, metalness: 0.85, wear: 0.15, grime: 0.45 }),
    gold: surface({ name: 'raider-foil-gold', color: 0xd2a640, detail: 'foil', roughness: 0.28, metalness: 1, grime: 0.25 }),
    silver: surface({ name: 'raider-foil-silver', color: 0xd4d7db, detail: 'foil', roughness: 0.24, metalness: 1, grime: 0.25 }),
    white: surface({ name: 'raider-white', color: 0xd6d5cf, detail: 'plating', roughness: 0.62, metalness: 0.05, wear: 0.45, grime: 0.6 }),
    // Replacement plates on a worn hull: a greyer white, newer, less dirty.
    patch: surface({ name: 'raider-patch', color: 0x9fa3a7, detail: 'plating', roughness: 0.5, metalness: 0.2, wear: 0.2, grime: 0.3 }),
    metal: surface({ name: 'raider-metal', color: 0x9a9ea3, detail: 'machinery', roughness: 0.4, metalness: 0.8, wear: 0.2, grime: 0.4 }),
    dark: surface({ name: 'raider-dark', color: 0x2f3033, detail: 'machinery', roughness: 0.6, metalness: 0.5, wear: 0.35, grime: 0.3 }),
    copper: surface({ name: 'raider-copper', color: 0xb8673a, detail: 'machinery', roughness: 0.38, metalness: 1, wear: 0.05, grime: 0.35 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    shield: surface({ name: 'raider-shield', color: 0x6d6f72, detail: 'machinery', roughness: 0.85, metalness: 0.35, wear: 0.25, grime: 0.6 }),
    // The hull kit's radiator: neutral dark grey, its coolant tubes glowing only when hot.
    radiator: surface({ name: 'raider-radiator', color: 0x2c2e31, detail: 'radiator', roughness: 0.65, metalness: 0.35, grime: 0.15, emissive: [0xff5a28, 0.25], side: THREE.DoubleSide }),
    glass: glass('raider-glass'),
    lit: glow(0xd9b47a, 'raider-window-lit'),
    lamp: glow(0xfff4dd, 'raider-floodlight'),
    hazard: hazardMaterial(),
    red: glow(0xff3020, 'raider-light-port'),
    green: glow(0x30ff60, 'raider-light-stbd'),
  });
}

// ---------- building blocks (metres) ----------
export const V = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V(1);

export function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}
export const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04) =>
  add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
/** Revolved part along X, centred on (y, z). */
export const lathe = (g: THREE.Object3D, mat: THREE.Material, profile: [number, number][], sides: number, y = 0, z = 0, keepUV = false, a0 = 0) =>
  add(g, revolve(profile, sides, false, Math.PI * 2, a0), mat, 0, y, z, keepUV);
export function rod(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): THREE.Mesh {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
}
export function sphere(g: THREE.Object3D, mat: THREE.Material, r: number, x: number, y: number, z: number, w = 20, h = 14): THREE.Mesh {
  return add(g, new THREE.SphereGeometry(r, w, h), mat, x, y, z);
}

/**
 * Open lattice beam from a to b, of rectangular section w across and h deep
 * (`up` sets which way is deep; default +Z): four longerons, a batten frame
 * every bay, one diagonal per face per bay.
 */
export function lattice(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, w: number, h = w, bay = Math.min(w, h) * 1.2, up = V(0, 0, 1)): void {
  const d = b.clone().sub(a);
  const L = d.length();
  const ax = d.clone().normalize();
  let side = up.clone().cross(ax);
  if (side.lengthSq() < 1e-6) side = V(0, 1, 0).cross(ax);
  side.normalize();
  const upv = ax.clone().cross(side).normalize();
  const at = (s: number, cy: number, cz: number) => a.clone().addScaledVector(ax, s).addScaledVector(side, (cy * w) / 2).addScaledVector(upv, (cz * h) / 2);
  const bays = Math.max(1, Math.round(L / bay));
  const m = Math.min(w, h), rl = Math.max(0.05, m * 0.04), rb = Math.max(0.035, m * 0.022);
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

/**
 * A thruster quad, its +Z outboard along (outY, outZ): housing, blanketed cap,
 * five bells (fore, aft, both ways across, out), each mouth marked for the
 * puffs (nozzles.ts). About 1.3 m across at scale 1.
 */
export function thrusterQuad(g: THREE.Object3D, k: RaiderKit, x: number, y: number, z: number, outY: number, outZ: number, scale = 1.6, puff = 0.8): void {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  q.rotation.x = Math.atan2(outZ, outY) - Math.PI / 2;
  q.scale.setScalar(scale);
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
    markNozzle(n, 0.18, puff);
    q.add(n);
  }
  g.add(q);
}

/** A spherical tank in foil: bands of gold and silver alternating (a patchwork when `bands` is odd), with a metal girth strap. */
export function foilSphere(g: THREE.Object3D, k: RaiderKit, r: number, x: number, y: number, z: number, bands = 4, startGold = true, sides = 20): void {
  const n = 12;
  const prof: [number, number][] = [];
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI; prof.push([x + r * Math.sin(a), r * Math.cos(a)]); }
  // Split the profile into bands (by points along it), each its own material.
  const per = Math.max(1, Math.round(n / bands));
  for (let b = 0; b * per < n; b++) {
    const part = prof.slice(b * per, Math.min(n, (b + 1) * per) + 1);
    lathe(g, (b % 2 === 0) === startGold ? k.gold : k.silver, part, sides, y, z);
  }
  lathe(g, k.metal, [[x - 0.12, r * 1.0], [x - 0.12, r + 0.08], [x + 0.12, r + 0.08], [x + 0.12, r * 1.0]], sides, y, z);
}

/**
 * A spherical tank in a patchwork of blanket: silver all over, with gold
 * patches laid on at seeded places (each a piece of a sphere a little
 * proud of it), and a girth strap.
 */
export function quiltSphere(g: THREE.Object3D, k: RaiderKit, r: number, x: number, y: number, z: number, seed: number, patches = 6): void {
  sphere(g, k.silver, r, x, y, z, 22, 16);
  let s = (seed * 2654435761) >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < patches; i++) {
    const phi = rnd() * Math.PI * 2, theta = 0.35 + rnd() * (Math.PI - 0.7);
    const dp = 0.6 + rnd() * 0.7, dt = 0.45 + rnd() * 0.45;
    add(g, new THREE.SphereGeometry(r * 1.02, 6, 4, phi, dp, theta - dt / 2, dt), k.gold, x, y, z);
  }
  lathe(g, k.metal, [[x - 0.12, r * 1.0], [x - 0.12, r + 0.08], [x + 0.12, r + 0.08], [x + 0.12, r * 1.0]], 22, y, z);
}

/** A grab rail on stanchions, standing h off a surface whose outward normal is n. */
export function handrail(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, n: THREE.Vector3, h = 0.5): void {
  const off = n.clone().multiplyScalar(h);
  rod(g, mat, a.clone().add(off), b.clone().add(off), 0.035, 5);
  const L = a.distanceTo(b), c = Math.max(2, Math.round(L / 1.5) + 1);
  for (let i = 0; i < c; i++) {
    const p = a.clone().lerp(b, i / (c - 1));
    rod(g, mat, p, p.clone().add(off), 0.03, 4);
  }
}

/** A square window pane facing n (unit, along an axis), lit or dark, with its dark surround. */
export function windowPane(g: THREE.Object3D, k: RaiderKit, x: number, y: number, z: number, n: THREE.Vector3, size: number, lit: boolean): void {
  const pane = add(g, new THREE.PlaneGeometry(size, size), lit ? k.lit : k.glass, x + n.x * 0.04, y + n.y * 0.04, z + n.z * 0.04);
  pane.quaternion.setFromUnitVectors(V(0, 0, 1), n);
  const frame = add(g, chamferBox(size + 0.3, size + 0.3, 0.1, 0.02), k.dark, x, y, z);
  frame.quaternion.setFromUnitVectors(V(0, 0, 1), n);
}

/** A drive: chamber, bell from x0 (throat) to x1 (lip, aft), exit radius re; and a hidden 'plume' at the lip for render/plume.ts. */
export function drive(g: THREE.Object3D, plumeHost: THREE.Object3D, k: RaiderKit, x0: number, x1: number, rt: number, re: number): void {
  const prof: [number, number][] = [];
  for (let i = 0; i <= 10; i++) { const s = i / 10; prof.push([x0 + s * (x1 - x0), rt + (re - rt) * Math.pow(s, 0.6)]); }
  prof.reverse(); // aft (x1) to fore (x0): the outside on the left
  add(g, revolve(prof, 32, true), k.bellIn, 0, 0, 0, true);
  add(g, revolve(prof.map(([x, r]) => [x, r + 0.06] as [number, number]), 32), k.bellOut, 0, 0, 0, true);
  lathe(g, k.metal, [[x1 - 0.12, re - 0.05], [x1 - 0.12, re + 0.15], [x1 + 0.12, re + 0.15], [x1 + 0.12, re - 0.05], [x1 - 0.12, re - 0.05]], 32);
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(re * 1.7, 20, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  plume.name = 'plume';
  plume.rotation.z = Math.PI / 2; // wide end (base, -y) to +x: at the bell
  plume.position.x = x1 - 10;
  plume.visible = false;
  plumeHost.add(plume);
}

// ---------- hardpoints and fitted items ----------

/** A slot's group: at p, its +Z along n (out of the surface), its +X as near the bow as n allows. Named for setArms. */
export function slotGroup(parent: THREE.Object3D, slot: string, p: THREE.Vector3, n: THREE.Vector3): THREE.Group {
  const g = new THREE.Group();
  g.name = ARM_PREFIX + slot;
  g.position.copy(p);
  const z = n.clone().normalize();
  let x = X.clone().addScaledVector(z, -X.dot(z));
  if (x.lengthSq() < 1e-6) x = V(0, 0, 1).addScaledVector(z, -z.z);
  x.normalize();
  const y = z.clone().cross(x);
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  g.visible = false;
  parent.add(g);
  return g;
}

/** Into the frame of a slot group: a part placed by local position. */
const local = (frame: THREE.Group) => {
  const g = new THREE.Group();
  frame.add(g);
  return g;
};

/** Empty turret mount, in a slot's frame: a bolted ring plate and the hatch the turret drops into. Bake it with the hull. */
export function turretMount(hull: THREE.Object3D, k: RaiderKit, p: THREE.Vector3, n: THREE.Vector3, r: number): void {
  const f = slotGroup(hull, 'mount', p, n);
  f.name = '';
  f.visible = true;
  const g = local(f);
  g.rotation.y = -Math.PI / 2; // lathe +x to +z
  lathe(g, k.metal, [[0, 0], [0, r * 1.1], [0.25, r * 1.1], [0.25, r * 0.8], [0.3, r * 0.8], [0.3, 0]], 24);
  lathe(g, k.dark, [[0.3, r * 0.75], [0.32, r * 0.75], [0.32, 0]], 16);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    box(f, k.dark, 0.12, 0.12, 0.08, r * 0.95 * Math.cos(a), r * 0.95 * Math.sin(a), 0.28, 0.02);
  }
}

/** Laser turret, in its slot's frame: a domed shutter over the mirror on a turning base (r: the dome's radius). Two materials. */
export function laserTurret(slot: THREE.Group, k: RaiderKit, r = 2): void {
  const g = local(slot);
  g.rotation.y = -Math.PI / 2;
  // Base drum and the dome above it (the lathe's +x is the slot's +z).
  lathe(g, k.metal, [[0.25, r * 1.02], [0.8, r * 1.02], [0.8, r]], 32);
  const dome: [number, number][] = [];
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * (Math.PI / 2); dome.push([0.8 + Math.sin(a) * r * 0.95, Math.cos(a) * r]); }
  lathe(g, k.metal, dome, 32);
  // The shutter: a dark slot across the dome's crown, facing forward; a seam ring; a sensor box at the back.
  const s = new THREE.Group();
  slot.add(s);
  box(s, k.dark, r * 0.5, r * 1.3, 0.12, r * 0.55, 0, 0.8 + r * 0.82, 0.03).rotation.y = -0.6;
  lathe(g, k.dark, [[0.79, r * 1.03], [0.85, r * 1.03], [0.85, r * 0.99]], 32);
  box(s, k.dark, 0.6, 0.8, 0.5, -r * 0.95, 0, 1.1, 0.06);
  bake(slot, 1);
}

/** Point-defence turret: a small ball on a yoke with a short lens barrel (r: the ball's radius). One material. */
export function pdTurret(slot: THREE.Group, k: RaiderKit, r = 0.55): void {
  lathe(slot, k.metal, [[0, 0.01], [0, r * 1.2], [0.35, r * 1.2], [0.35, 0.01]], 16, 0, 0).rotation.y = -Math.PI / 2;
  sphere(slot, k.metal, r, 0, 0, 0.35 + r, 14, 10);
  rod(slot, k.metal, V(0, 0, 0.35 + r), V(r * 2.6, 0, 0.35 + r * 1.6), r * 0.32, 8);
  for (const s of [1, -1]) box(slot, k.metal, r * 0.9, 0.12, r * 1.4, 0, s * (r + 0.08), 0.35 + r * 0.6, 0.02);
  bake(slot, 1);
}

/** Empty point-defence mount: a ring plate. */
export function pdMount(hull: THREE.Object3D, k: RaiderKit, p: THREE.Vector3, n: THREE.Vector3, r = 0.7): void {
  const f = slotGroup(hull, 'mount', p, n);
  f.name = '';
  f.visible = true;
  const g = local(f);
  g.rotation.y = -Math.PI / 2;
  lathe(g, k.dark, [[-0.05, 0], [-0.05, r], [0.06, r], [0.06, 0]], 12);
}

/** A drone lying along +X in its cradle's frame: hydrogen tank in white, a small bell aft, a dark sensor nose. length L, radius r. */
export function drone(slot: THREE.Group, k: RaiderKit, L = 9, r = 0.85): void {
  const x0 = -L / 2, x1 = L / 2;
  lathe(slot, k.white, [[x0, 0], [x0 + 0.2, r * 0.7], [x0 + 0.8, r], [x1 - 1.6, r], [x1 - 0.4, r * 0.55], [x1, 0]], 16);
  lathe(slot, k.white, [[x0 - 0.9, r * 0.5], [x0 - 0.1, r * 0.25]], 12); // bell (white-painted shroud)
  for (const a of [0, 1, 2, 3]) {
    const t = (a * Math.PI) / 2 + Math.PI / 4;
    box(slot, k.white, 1.1, 0.08, 0.5, x0 + 0.7, Math.cos(t) * (r + 0.2), Math.sin(t) * (r + 0.2), 0.02).rotation.x = t + Math.PI / 2;
  }
  bake(slot, 1);
}

/** The spinal coilgun along X from x0 (breech) to x1 (muzzle), at (0, 0) of its frame: copper coils between metal rings. Two materials. */
export function coilgun(slot: THREE.Group, k: RaiderKit, x0: number, x1: number, r: number, coilFrom: number, coilTo: number): void {
  const pitch = 2.6, n = Math.max(2, Math.round((coilTo - coilFrom) / pitch));
  const step = (coilTo - coilFrom) / n;
  for (let i = 0; i < n; i++) {
    const a = coilFrom + i * step;
    lathe(slot, k.copper, [[a + 0.25, r * 0.9], [a + 0.35, r], [a + step - 0.35, r], [a + step - 0.25, r * 0.9]], 20);
    // Winding grooves: three thin rings in each coil.
    for (const f of [0.3, 0.5, 0.7]) lathe(slot, k.copper, [[a + step * f - 0.04, r * 1.01], [a + step * f - 0.04, r * 1.05], [a + step * f + 0.04, r * 1.05], [a + step * f + 0.04, r * 1.01]], 20);
  }
  for (let i = 0; i <= n; i++) {
    const a = coilFrom + i * step;
    lathe(slot, k.metal, [[a - 0.25, r * 0.6], [a - 0.25, r * 1.18], [a + 0.25, r * 1.18], [a + 0.25, r * 0.6]], 20);
  }
  // Breech block and the barrel on to the muzzle; the muzzle ring.
  box(slot, k.metal, 2.2, r * 2.4, r * 2.4, x0 + 1.1, 0, 0, 0.15);
  lathe(slot, k.metal, [[coilTo, r * 0.55], [x1 - 0.6, r * 0.55]], 16);
  lathe(slot, k.metal, [[x1 - 0.6, r * 0.95], [x1, r * 0.95], [x1, r * 0.45]], 24);
  bake(slot, 1);
}

/**
 * The boarding clamp's four lattice arms round the docking collar, in the
 * ship's frame (not a slot's): hinges on a ring of radius r0 at x0, out to
 * radius r1 at the elbow, in to the pads at radius r2 at x2 (never ahead of
 * the port face). Arms at a0 and every 90 degrees on about the collar's axis
 * at height zc. Three materials: truss, dark pads and hinges, hazard bands.
 */
export function clampArms(slot: THREE.Group, k: RaiderKit, x0: number, x2: number, zc: number, r0: number, r1: number, r2: number, w = 0.55, a0 = 0): void {
  const xe = x0 + 0.55 * (x2 - x0);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + a0;
    const at = (x: number, r: number) => V(x, r * Math.cos(a), zc + r * Math.sin(a));
    box(slot, k.dark, 1.1, 0.9, 0.9, x0, r0 * Math.cos(a), zc + r0 * Math.sin(a), 0.1); // hinge
    lattice(slot, k.truss, at(x0, r0), at(xe, r1), w, w, w * 1.6);
    lattice(slot, k.truss, at(xe, r1), at(x2 - 0.4, r2), w * 0.85, w * 0.85, w * 1.5);
    box(slot, k.dark, 0.9, 0.8, 0.8, xe, r1 * Math.cos(a), zc + r1 * Math.sin(a), 0.08); // elbow
    rod(slot, k.metal, at(x0 + 0.3, r0 * 0.75), at(xe - 0.5, r1 * 0.92), 0.12, 6); // actuator
    // The pad: a dark grip block facing forward and in, with a hazard band behind it.
    const pad = box(slot, k.dark, 0.35, 1.5, 1.5, x2 - 0.2, r2 * Math.cos(a), zc + r2 * Math.sin(a), 0.06);
    pad.rotation.x = a;
    const band = box(slot, k.hazard, 0.25, w * 1.25, w * 1.25, x2 - 0.9, r2 * 1.05 * Math.cos(a), zc + r2 * 1.05 * Math.sin(a), 0.02);
    band.rotation.x = a;
  }
  bake(slot, 1);
}

/** Show the items fitted (hardpoint id to item id), hide the rest. Cheap when nothing changed. */
export function setArms(model: THREE.Object3D, fitted: Record<string, string> | null | undefined): void {
  const key = fitted ? Object.keys(fitted).sort().map((s) => `${s}=${fitted[s]}`).join(',') : '';
  if (model.userData.armsKey === key) return;
  model.userData.armsKey = key;
  model.traverse((o) => {
    if (o.name.startsWith(ARM_PREFIX)) o.visible = !!fitted?.[o.name.slice(ARM_PREFIX.length)];
  });
}
