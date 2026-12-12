// The Packet's rock grapple (src/sim/grapple.ts GRAPPLE), shown only when
// fitted: four lattice arms hinged on doubler blocks round the forward hull,
// reaching past the docking collar to four round thrust pads with a ground
// screw in each, braced to one another by a square frame of tubes. Plain
// working hardware: grey machinery, white-painted arms, a keep-out band at
// each hinge. The pads' faces stand GRAPPLE.reach (6 m) forward of the nose
// tip (57 m, sim/ship.ts NOSE_TIP), on a circle GRAPPLE.padRadius (8 m) round
// the docking port's axis, as the sim has them.
// Design units, like the hull (render/ships/packet.ts SCALE metres a unit);
// +X nose, +Z up.
import * as THREE from 'three/webgpu';
import { bake, chamferBox, hazardMaterial, rodMesh, surface } from '../hullkit';
import { SCALE } from './packet';
import { GRAPPLE, PACKET_AXIS } from '../../sim/grapple';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** The pads' face, the circle they stand on and its centre (the docking port's axis, packet.ts PZ). */
export const PAD_X = (PACKET_AXIS.noseTip + GRAPPLE.reach) / SCALE;
const RING = GRAPPLE.padRadius / SCALE, PZ = -1.76;
const PAD_R = 2 / SCALE; // 4 m plates
const PAD_T = 0.14;

let kit: { grey: THREE.Material; dark: THREE.Material; white: THREE.Material; steel: THREE.Material; hazard: THREE.Material } | null = null;
const materials = () =>
  (kit ??= {
    grey: surface({ name: 'grapple-grey', color: 0x8e9196, detail: 'machinery', roughness: 0.45, metalness: 0.7, wear: 0.2, grime: 0.4 }),
    dark: surface({ name: 'grapple-dark', color: 0x34353a, detail: 'machinery', roughness: 0.6, metalness: 0.5, wear: 0.3, grime: 0.5 }),
    white: surface({ name: 'grapple-white', color: 0xd8d6d0, detail: 'plating', roughness: 0.55, metalness: 0.05, wear: 0.25, grime: 0.45 }),
    steel: surface({ name: 'grapple-steel', color: 0xb5b8bc, detail: 'machinery', roughness: 0.3, metalness: 0.9, wear: 0.4, grime: 0.6 }),
    hazard: hazardMaterial(),
  });

function box(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04): THREE.Mesh {
  const m = new THREE.Mesh(chamferBox(sx, sy, sz, b), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

/** A cylinder along +X from x0 to x1, radius r, centred at (y, z). */
function drumX(g: THREE.Object3D, mat: THREE.Material, x0: number, x1: number, r: number, y: number, z: number, sides = 20): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, x1 - x0, sides), mat);
  m.rotation.z = -Math.PI / 2;
  m.position.set((x0 + x1) / 2, y, z);
  g.add(m);
  return m;
}

/** A triangular lattice arm from a to b: three chords and zig-zag lacing. */
function arm(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, w: number): void {
  const d = b.clone().sub(a);
  const L = d.length();
  const u = d.clone().normalize();
  const s = Math.abs(u.z) < 0.9 ? new THREE.Vector3(0, 0, 1).cross(u).normalize() : new THREE.Vector3(0, 1, 0).cross(u).normalize();
  const t = u.clone().cross(s).normalize();
  const corner = (k: number, at: THREE.Vector3) => {
    const ang = (k * 2 * Math.PI) / 3;
    return at.clone().addScaledVector(s, Math.cos(ang) * w).addScaledVector(t, Math.sin(ang) * w);
  };
  for (let k = 0; k < 3; k++) g.add(rodMesh(mat, corner(k, a), corner(k, b), 0.06, 6));
  const bays = Math.max(3, Math.round(L / 0.9));
  for (let i = 0; i < bays; i++) {
    const p0 = a.clone().addScaledVector(d, i / bays), p1 = a.clone().addScaledVector(d, (i + 1) / bays);
    for (let k = 0; k < 3; k++) g.add(rodMesh(mat, corner(k, p0), corner((k + 1) % 3, p1), 0.028, 5));
  }
}

/** The grapple: a group to add to the ship's object (hidden until fitted). */
export function buildGrapple(): THREE.Group {
  const k = materials();
  const root = new THREE.Group();
  root.name = 'grapple';
  const g = new THREE.Group();
  // Hinge blocks on the forward hull (where it is still nearly full width), two on the roof's shoulders, two on the keel's.
  const roots: [number, number, number][] = [[15, 2.85, 0.75], [15, -2.85, 0.75], [15, 2.35, -2.95], [15, -2.35, -2.95]];
  const pads: THREE.Vector3[] = [];
  for (const [x, y, z] of roots) {
    const sy = Math.sign(y), up = z > -1;
    const pad = V(PAD_X - PAD_T, (sy * RING) / Math.SQRT2, PZ + ((up ? 1 : -1) * RING) / Math.SQRT2);
    pads.push(pad);
    // Doubler plate and hinge block, with a keep-out band.
    box(g, k.steel, 1.5, 0.9, 0.08, x, y, z + (up ? -0.2 : 0.2), 0.02).rotation.x = sy * (up ? 0.5 : -0.5);
    box(g, k.dark, 0.9, 0.6, 0.6, x + 0.3, y, z, 0.06);
    box(g, k.hazard, 0.16, 0.64, 0.64, x - 0.2, y, z, 0.02);
    // The arm, white-painted lattice, out to the pad's back.
    const a = V(x + 0.7, y, z), b = pad.clone().add(V(-0.5, 0, 0));
    arm(g, k.white, a, b, 0.24);
    // Hydraulic strut from the hull a little aft, to a third of the way out (it swings the arm in and out).
    const s0 = V(x - 2.2, y * 0.92, z * 0.9), s1 = a.clone().lerp(b, 0.35);
    g.add(rodMesh(k.dark, s0, s0.clone().lerp(s1, 0.55), 0.11, 8));
    g.add(rodMesh(k.steel, s0.clone().lerp(s1, 0.5), s1, 0.065, 8));
    // Wrist: an actuator housing behind the pad.
    box(g, k.dark, 0.5, 0.55, 0.55, b.x + 0.05, b.y, b.z, 0.05);
    // The pad: a thick round plate with a stiffening rim, and its ground screw.
    drumX(g, k.grey, pad.x, pad.x + PAD_T, PAD_R, pad.y, pad.z, 28);
    drumX(g, k.dark, pad.x - 0.12, pad.x, PAD_R * 0.55, pad.y, pad.z, 20);
    drumX(g, k.steel, pad.x - 0.3, pad.x + 0.04, 0.16, pad.y, pad.z, 12); // screw drive
    for (let i = 0; i < 3; i++) drumX(g, k.steel, pad.x + PAD_T + 0.02 + i * 0.09, pad.x + PAD_T + 0.05 + i * 0.09, 0.14 - i * 0.03, pad.y, pad.z, 12); // flights
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 8), k.steel);
    tip.rotation.z = -Math.PI / 2;
    tip.position.set(pad.x + PAD_T + 0.3, pad.y, pad.z);
    g.add(tip);
  }
  // The square frame tying the four wrists together.
  const order = [0, 2, 3, 1];
  for (let i = 0; i < 4; i++) {
    const p = pads[order[i]], q = pads[order[(i + 1) % 4]];
    g.add(rodMesh(k.grey, V(p.x - 0.5, p.y, p.z), V(q.x - 0.5, q.y, q.z), 0.07, 8));
  }
  bake(g, SCALE);
  root.add(g);
  root.visible = false;
  return root;
}
