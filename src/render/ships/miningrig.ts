// The Packet's mining gear (src/sim/mining.ts MINING_GEAR), shown only when
// fitted: a lattice boom slung under the keel, hinged on a pylon amidships,
// with a toothed cutter drum at its aft end, a hydraulic ram, and the ore
// conveyor's covered belt running back up to a hatch in the hull. She lands
// tail first, so aft is down: stowed, the boom lies along the keel; working,
// it swings out a few degrees so the drum bites the ground just beyond the
// stern, level with the landing feet.
// Design units, like the hull (render/ships/packet.ts SCALE metres a unit);
// +X nose, +Z up (the keel is -Z).
import * as THREE from 'three/webgpu';
import { bake, chamferBox, hazardMaterial, rodMesh, surface } from '../hullkit';
import { SCALE } from './packet';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * The hinge (on its pylon under the keel), the boom's length, its swing
 * (radians) and how far it runs out aft on its rails when working. Stowed,
 * the drum's teeth stay just clear of the ground plane under the feet
 * (x = -23.4, lander.ts FOOT_X); working, the drum's foot reaches it.
 */
const HINGE = V(-10.5, 0, -4.1);
const BOOM = 12;
const WORKING = 0.25, SLIDE = 0.65;

let kit: { grey: THREE.Material; dark: THREE.Material; white: THREE.Material; steel: THREE.Material; hazard: THREE.Material } | null = null;
const materials = () =>
  (kit ??= {
    grey: surface({ name: 'rig-grey', color: 0x8e9196, detail: 'machinery', roughness: 0.45, metalness: 0.7, wear: 0.2, grime: 0.45 }),
    dark: surface({ name: 'rig-dark', color: 0x34353a, detail: 'machinery', roughness: 0.6, metalness: 0.5, wear: 0.3, grime: 0.5 }),
    white: surface({ name: 'rig-white', color: 0xd8d6d0, detail: 'plating', roughness: 0.55, metalness: 0.05, wear: 0.25, grime: 0.5 }),
    steel: surface({ name: 'rig-steel', color: 0xb5b8bc, detail: 'machinery', roughness: 0.3, metalness: 0.9, wear: 0.4, grime: 0.6 }),
    hazard: hazardMaterial(),
  });

function box(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04): THREE.Mesh {
  const m = new THREE.Mesh(chamferBox(sx, sy, sz, b), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

/** The rig: a group to add to the ship's object; its child 'boom' swings (setRigDeploy). */
export function buildMiningRig(): THREE.Group {
  const k = materials();
  const rig = new THREE.Group();
  rig.name = 'mining-rig';

  // Fixed parts: the pylon and the conveyor housing along the keel up to the hold hatch.
  const fixed = new THREE.Group();
  box(fixed, k.white, 1.6, 1.4, 0.8, HINGE.x, 0, -3.65, 0.08); // pylon
  box(fixed, k.dark, 0.5, 1.8, 0.5, HINGE.x, 0, HINGE.z, 0.05); // hinge block
  box(fixed, k.white, 9, 0.7, 0.45, HINGE.x + 5, 0.9, -3.55, 0.06); // conveyor housing to the hatch
  box(fixed, k.dark, 1.2, 1.0, 0.25, HINGE.x + 9.8, 0.9, -3.45, 0.04); // hatch frame
  box(fixed, k.hazard, 0.2, 1.45, 0.82, HINGE.x - 0.85, 0, -3.65, 0.02); // keep-out band on the pylon
  bake(fixed, SCALE);
  rig.add(fixed);

  // The boom: in its own frame it runs along -X from the hinge.
  const pivot = new THREE.Group();
  pivot.name = 'boom';
  pivot.position.copy(HINGE);
  const boom = new THREE.Group();
  const w = 0.45, h = 0.35;
  for (const y of [-w, w]) for (const z of [-h, h]) boom.add(rodMesh(k.grey, V(0, y, z), V(-BOOM + 0.9, y * 0.8, z * 0.8), 0.07, 6)); // four chords
  for (let i = 0; i < 7; i++) {
    const x0 = -0.6 - i * 1.45, x1 = x0 - 1.45;
    for (const [a, b] of [[V(x0, -w, h), V(x1, w, h)], [V(x0, w, -h), V(x1, -w, -h)], [V(x0, -w, -h), V(x1, -w, h)], [V(x0, w, h), V(x1, w, -h)]]) {
      boom.add(rodMesh(k.grey, a, b, 0.035, 5)); // lacing
    }
  }
  // The belt, under its cover, along the boom's top.
  box(boom, k.white, BOOM - 1.6, 0.55, 0.16, -BOOM / 2, 0, h + 0.14, 0.03);
  // Hydraulic ram from the pylon to a third of the way down.
  boom.add(rodMesh(k.dark, V(-0.4, 0, h + 0.6), V(-4.5, 0, h + 0.15), 0.16, 8));
  boom.add(rodMesh(k.steel, V(-4.5, 0, h + 0.15), V(-6.2, 0, h - 0.05), 0.09, 8));
  // The head: gearbox and a toothed cutter drum across the boom's end.
  box(boom, k.dark, 1.2, 1.3, 1.0, -BOOM + 0.6, 0, 0, 0.08);
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 1.9, 18), k.steel);
  drum.position.set(-BOOM, 0, -0.1);
  boom.add(drum);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2, y = -0.8 + ((i * 7) % 12) * 0.145;
    const tooth = box(boom, k.dark, 0.16, 0.12, 0.28, -BOOM + 0.68 * Math.cos(a), y, -0.1 + 0.68 * Math.sin(a), 0.02);
    tooth.rotation.y = -a;
  }
  bake(boom, SCALE);
  pivot.add(boom);
  rig.add(pivot);
  setRigDeploy(rig, 0);
  return rig;
}

/** Swing the boom: 0 stowed along the keel, 1 out with the drum on the ground. */
export function setRigDeploy(rig: THREE.Object3D, deploy: number): void {
  const boom = rig.getObjectByName('boom');
  if (!boom) return;
  const d = Math.min(1, Math.max(0, deploy));
  // A turn of -angle about +Y tips the aft end (-X) towards the keel side (-Z).
  boom.rotation.y = -WORKING * d;
  boom.position.x = HINGE.x - SLIDE * d;
}
