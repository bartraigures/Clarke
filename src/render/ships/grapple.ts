// The Packet's rock grapple (src/sim/grapple.ts GRAPPLE, GRAPPLE_RIG), shown
// only when fitted, and retractable: four three-stage telescopic box booms on
// slewing pedestals on her forward shoulders (two on the roof's, two on the
// keel's), each with a hydraulic luffing ram, a wrist with its own ram, and a
// 4 m thrust pad with a ground screw. Stowed, each boom is run in and lies aft
// along its shoulder in two saddles, its pad folded face-down into a nest
// (a doubler plate with a low rim and latches) on the hull: well aft of the
// docking collar, which stays clear. Deployed (setGrappleDeploy 1) the pads'
// faces stand GRAPPLE.reach (6 m) forward of the nose tip on the circle
// GRAPPLE.padRadius (8 m) round the port's axis. Every pose is the sim's own
// (grapple.ts grapplePose), so the model and the clamp rules agree.
// Plain working hardware: white-painted booms, grey machinery, dark rams with
// bright rods; no markings.
// The group sits in the Packet's design units (render/ships/packet.ts SCALE);
// inside it everything is in metres, ship axes (+X nose, +Y port, +Z up).
import * as THREE from 'three/webgpu';
import { bake, chamferBox, surface } from '../hullkit';
import { SCALE } from './packet';
import { GRAPPLE_RIG, grapplePose, type ArmPose } from '../../sim/grapple';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const v3 = (p: { x: number; y: number; z: number }) => V(p.x, p.y, p.z);

type Kit = { grey: THREE.Material; dark: THREE.Material; white: THREE.Material; steel: THREE.Material };
let kit: Kit | null = null;
const materials = (): Kit =>
  (kit ??= {
    grey: surface({ name: 'grapple-grey', color: 0x8e9196, detail: 'machinery', roughness: 0.45, metalness: 0.7, wear: 0.2, grime: 0.4 }),
    dark: surface({ name: 'grapple-dark', color: 0x34353a, detail: 'machinery', roughness: 0.6, metalness: 0.5, wear: 0.3, grime: 0.5 }),
    white: surface({ name: 'grapple-white', color: 0xd8d6d0, detail: 'plating', roughness: 0.55, metalness: 0.05, wear: 0.25, grime: 0.45 }),
    steel: surface({ name: 'grapple-steel', color: 0xb5b8bc, detail: 'machinery', roughness: 0.3, metalness: 0.9, wear: 0.4, grime: 0.6 }),
  });

/** A box, sizes along the part's own x, y, z, centred at (x, y, z). */
function box(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04): THREE.Mesh {
  const m = new THREE.Mesh(chamferBox(sx, sy, sz, b), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}
/** A cylinder along the part's x from x0 to x1, radius r, centred at (y, z). */
function drumX(g: THREE.Object3D, mat: THREE.Material, x0: number, x1: number, r: number, y = 0, z = 0, sides = 20): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, x1 - x0, sides), mat);
  m.rotation.z = -Math.PI / 2;
  m.position.set((x0 + x1) / 2, y, z);
  g.add(m);
  return m;
}
/** The same along z. */
function drumZ(g: THREE.Object3D, mat: THREE.Material, z0: number, z1: number, r: number, x = 0, y = 0, sides = 20): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, z1 - z0, sides), mat);
  m.rotation.x = Math.PI / 2;
  m.position.set(x, y, (z0 + z1) / 2);
  g.add(m);
  return m;
}
/** A part: a group whose meshes are merged per material once built (bake), posed as a whole. */
function part(parent: THREE.Object3D, name: string, build: (g: THREE.Group) => void): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  build(g);
  bake(g, 1);
  parent.add(g);
  return g;
}
/** Put a part at `at` with its axes (x, y, z) as given (unit and square). */
const basis = new THREE.Matrix4();
function place(o: THREE.Object3D, at: THREE.Vector3, x: THREE.Vector3, y: THREE.Vector3, z: THREE.Vector3): void {
  o.position.copy(at);
  o.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, z));
}

// Boom sections: [x0, x1 (in the boom's frame when run in), width (y), depth (z)].
const OUTER = [-0.45, 15.0, 0.8, 0.7] as const;
const MID = [1.0, 14.8, 0.6, 0.52] as const;
const INNER = [1.6, GRAPPLE_RIG.retracted, 0.44, 0.38] as const;
/** The luffing ram's ends: on the turntable (along its heading, out of the hull) and under the boom (along it, below it), m. */
const RAM_BASE = { along: 2.6, out: -0.55 }, RAM_HEAD = { along: 6.0, out: -0.42 };
/** The wrist ram's ends: under the inner stage, back from its end; and on the pad's back, behind and below its centre. */
const WRIST_BASE = { back: 1.8, out: -0.22 }, WRIST_HEAD = { p: 0.55, r: -0.9 };

interface ArmParts {
  turntable: THREE.Group;
  boom: THREE.Group;
  mid: THREE.Group;
  inner: THREE.Group;
  pad: THREE.Group;
  ram: { barrel: THREE.Mesh; rod: THREE.Mesh };
  wristRam: { barrel: THREE.Mesh; rod: THREE.Mesh };
}

/** A boom section: a box with a collar at its mouth and wear strips. */
function section(g: THREE.Group, k: Kit, [x0, x1, w, h]: readonly [number, number, number, number], collar: boolean): void {
  box(g, k.white, x1 - x0, w, h, (x0 + x1) / 2, 0, 0, 0.05);
  if (collar) {
    box(g, k.grey, 0.4, w + 0.1, h + 0.1, x1 - 0.2, 0, 0, 0.04);
    // Slide pads at the mouth, top and bottom.
    for (const s of [1, -1]) box(g, k.dark, 0.3, w * 0.6, 0.04, x1 - 0.2, 0, s * (h / 2 + 0.07), 0.01);
  }
}

function buildArm(root: THREE.Group, k: Kit, a0: ArmPose): ArmParts {
  // --- fixed to the hull: pedestal, saddles under the stowed boom, the pad's nest
  part(root, 'grapple-fixed', (g) => {
    const R = v3(a0.root), n = v3(a0.n);
    const foot = R.clone().addScaledVector(n, -1.5);
    // Pedestal: a doubler disc on the hull and a drum up to the slewing ring.
    const ped = new THREE.Group();
    place(ped, foot, V(1, 0, 0), n.clone().cross(V(1, 0, 0)), n);
    drumZ(ped, k.steel, -0.1, 0.06, 1.25, 0, 0, 28);
    drumZ(ped, k.grey, 0.0, 1.0, 0.72, 0, 0, 24);
    for (let i = 0; i < 8; i++) { // gussets
      const a = (i * Math.PI) / 4;
      box(ped, k.grey, 0.5, 0.06, 0.55, 0.95 * Math.cos(a), 0.95 * Math.sin(a), 0.3, 0.01).rotation.z = a;
    }
    g.add(ped);
    // Saddles: V-blocks the stowed outer boom rests in, on stub frames from the hull.
    const x0 = v3(a0.x), y0 = v3(a0.y), z0 = v3(a0.z);
    for (const s of [5.0, 11.5]) {
      const sd = new THREE.Group();
      place(sd, R.clone().addScaledVector(x0, s), x0, y0, z0);
      box(sd, k.grey, 0.45, 1.3, 1.2, 0, 0, -0.35 - 0.6, 0.05); // the frame, boom underside to the hull
      for (const sy of [1, -1]) box(sd, k.dark, 0.4, 0.12, 0.45, 0, sy * 0.48, -0.2, 0.02).rotation.x = -sy * 0.35; // cheeks
      box(sd, k.steel, 0.6, 1.5, 0.06, 0, 0, -1.5, 0.01); // foot plate
      g.add(sd);
    }
    // The nest: under the stowed pad, a doubler with a low rim and two latch hooks.
    const C = v3(a0.centre), p = v3(a0.p), q = v3(a0.q), r = v3(a0.r);
    const nest = new THREE.Group();
    // Its frame: x = p (into the hull), so the hull is GRAPPLE_RIG's pad centre height (0.6 m) along it.
    place(nest, C.clone().addScaledVector(p, 0.6), p, q, r);
    box(nest, k.steel, 0.05, 4.8, 4.8, 0, 0, 0, 0.01);
    for (const s of [1, -1]) {
      box(nest, k.grey, 0.28, 0.14, 4.6, -0.14, s * 2.3, 0, 0.03);
      box(nest, k.grey, 0.28, 4.6, 0.14, -0.14, 0, s * 2.3, 0.03);
    }
    for (const s of [1, -1]) {
      box(nest, k.dark, 0.32, 0.5, 0.3, -0.18, 0, s * 2.5, 0.04); // latch housing, outside the rim
      box(nest, k.steel, 0.12, 0.3, 0.3, -0.42, 0, s * 2.28, 0.02); // its hook, over the pad's rim
    }
    g.add(nest);
  });

  // --- slewing: the turntable, its clevis and the luffing ram's lug (x = heading, z = out of the hull)
  const turntable = part(root, 'grapple-turntable', (g) => {
    drumZ(g, k.grey, -0.5, -0.22, 0.88, 0, 0, 28);
    drumZ(g, k.dark, -0.56, -0.48, 0.92, 0, 0, 28); // the slewing ring's gear rim
    for (const s of [1, -1]) box(g, k.grey, 1.1, 0.12, 0.62, 0, s * 0.56, 0.05, 0.03); // clevis cheeks
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 1.36, 16), k.steel); // hinge pin along y
    g.add(pin);
    box(g, k.grey, 0.5, 0.5, 0.4, RAM_BASE.along, 0, RAM_BASE.out + 0.08, 0.04); // ram lug
    box(g, k.grey, RAM_BASE.along, 0.4, 0.22, RAM_BASE.along / 2, 0, -0.38, 0.03); // its web to the ring
    box(g, k.dark, 0.5, 0.7, 0.35, -0.6, 0, -0.3, 0.04); // slewing drive
  });

  // --- the boom: outer sleeve (with its hinge boss and the ram's lug), then the two stages that run out
  const boom = part(root, 'grapple-boom', (g) => {
    section(g, k, OUTER, true);
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.98, 16), k.grey)); // hinge boss, along y
    box(g, k.grey, 0.6, 0.36, 0.3, RAM_HEAD.along, 0, RAM_HEAD.out + 0.05, 0.03); // ram lug under it
    // A cable and hose carrier along its back.
    box(g, k.dark, 12.5, 0.3, 0.1, 7.5, 0, OUTER[3] / 2 + 0.05, 0.02);
  });
  const mid = part(boom, 'grapple-mid', (g) => section(g, k, MID, true));
  const inner = part(boom, 'grapple-inner', (g) => {
    section(g, k, INNER, false);
    // The wrist's clevis at its end and the wrist ram's lug under it.
    for (const s of [1, -1]) box(g, k.grey, 0.5, 0.08, 0.5, INNER[1] - 0.05, s * 0.27, 0, 0.02);
    box(g, k.grey, 0.4, 0.3, 0.2, INNER[1] - WRIST_BASE.back, 0, WRIST_BASE.out - 0.02, 0.03);
  });

  // --- the pad (x = its face's normal): wrist block, ribbed back, plate with a rim, the ground screw
  const t = GRAPPLE_RIG.padThick, c = GRAPPLE_RIG.wrist, PR = GRAPPLE_RIG.padRadius;
  const pad = part(root, 'grapple-pad', (g) => {
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.62, 12), k.steel);
    g.add(pin); // wrist pin along y
    box(g, k.dark, c - t / 2 - 0.1, 0.42, 0.5, (c - t / 2) / 2 + 0.05, 0, 0, 0.05); // wrist block
    box(g, k.grey, 0.3, 0.3, 0.3, WRIST_HEAD.p, 0, WRIST_HEAD.r + 0.05, 0.03); // the wrist ram's lug
    for (let i = 0; i < 4; i++) { // ribs on the plate's back
      const rib = box(g, k.grey, 0.22, 0.08, 2 * PR * 0.9, c - t / 2 - 0.11, 0, 0, 0.02);
      rib.rotation.x = (i * Math.PI) / 4;
    }
    drumX(g, k.grey, c - t / 2, c + t / 2, PR, 0, 0, 32);
    drumX(g, k.dark, c - t / 2 - 0.02, c + t / 2 - 0.04, PR + 0.06, 0, 0, 32); // rim
    drumX(g, k.steel, c - 0.1, c + t / 2 + 0.05, 0.22, 0, 0, 12); // screw drive boss
    for (let i = 0; i < 3; i++) drumX(g, k.steel, c + t / 2 + 0.04 + i * 0.07, c + t / 2 + 0.07 + i * 0.07, 0.15 - i * 0.03, 0, 0, 12); // flights
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.1, 8), k.steel);
    tip.rotation.z = -Math.PI / 2;
    tip.position.set(c + t / 2 + 0.3, 0, 0);
    g.add(tip);
  });

  // --- the rams: a barrel from one end and a rod from the other, set each pose (unit cylinders along y, scaled)
  const unit = new THREE.CylinderGeometry(1, 1, 1, 12);
  const ram = (rb: number, rr: number) => {
    const barrel = new THREE.Mesh(unit, k.dark), rod = new THREE.Mesh(unit, k.steel);
    barrel.scale.set(rb, 1, rb);
    rod.scale.set(rr, 1, rr);
    root.add(barrel, rod);
    return { barrel, rod };
  };
  return { turntable, boom, mid, inner, pad, ram: ram(0.17, 0.09), wristRam: ram(0.09, 0.05) };
}

const UP = V(0, 1, 0);
/** A barrel from a, `lb` long, and a rod from b, `lr` long, both towards the other end (each no longer than the gap). */
function setRam(r: { barrel: THREE.Mesh; rod: THREE.Mesh }, a: THREE.Vector3, b: THREE.Vector3, lb: number, lr: number): void {
  const d = b.clone().sub(a);
  const L = d.length();
  d.divideScalar(L || 1);
  const lB = Math.min(lb, L), lR = Math.min(lr, L);
  r.barrel.position.copy(a).addScaledVector(d, lB / 2);
  r.barrel.quaternion.setFromUnitVectors(UP, d);
  r.barrel.scale.y = lB;
  r.rod.position.copy(b).addScaledVector(d, -lR / 2);
  r.rod.quaternion.setFromUnitVectors(UP, d);
  r.rod.scale.y = lR;
}

function poseArm(p: ArmParts, a: ArmPose): void {
  const R = v3(a.root), n = v3(a.n), h = v3(a.heading).normalize();
  place(p.turntable, R, h, n.clone().cross(h), n);
  const x = v3(a.x), y = v3(a.y), z = v3(a.z);
  place(p.boom, R, x, y, z);
  const e = a.length - GRAPPLE_RIG.retracted;
  p.mid.position.set(e / 2, 0, 0);
  p.inner.position.set(e, 0, 0);
  const W = v3(a.wrist), P = v3(a.p), Q = v3(a.q), Rr = v3(a.r);
  place(p.pad, W, P, Q, Rr);
  // Luffing ram: turntable lug to the boom's.
  const base = R.clone().addScaledVector(h, RAM_BASE.along).addScaledVector(n, RAM_BASE.out);
  const head = R.clone().addScaledVector(x, RAM_HEAD.along).addScaledVector(z, RAM_HEAD.out);
  setRam(p.ram, base, head, 2.3, 2.5);
  // Wrist ram: under the inner stage's end to the pad's back.
  const wb = R.clone().addScaledVector(x, a.length - WRIST_BASE.back).addScaledVector(z, WRIST_BASE.out);
  const wh = W.clone().addScaledVector(P, WRIST_HEAD.p).addScaledVector(Rr, WRIST_HEAD.r);
  setRam(p.wristRam, wb, wh, 1.2, 1.5);
}

/** The grapple: a group to add to the Packet's object (design units; hidden until fitted). Stowed until setGrappleDeploy says otherwise. */
export function buildGrapple(): THREE.Group {
  const k = materials();
  const root = new THREE.Group();
  root.name = 'grapple';
  const m = new THREE.Group(); // metres inside
  m.name = 'grapple-metres';
  m.scale.setScalar(1 / SCALE);
  root.add(m);
  const stowed = grapplePose(0);
  const arms = stowed.map((a) => buildArm(m, k, a));
  root.userData.grapple = { arms, d: -1 };
  setGrappleDeploy(root, 0);
  root.visible = false;
  return root;
}

/** Pose the grapple at deployed fraction d (0 stowed .. 1 out), as the sim has it (grapple.ts grapplePose). Cheap when d is unchanged. */
export function setGrappleDeploy(root: THREE.Object3D, d: number): void {
  const st = root.userData.grapple as { arms: ArmParts[]; d: number } | undefined;
  if (!st || st.d === d) return;
  st.d = d;
  const pose = grapplePose(d);
  pose.forEach((a, i) => poseArm(st.arms[i], a));
}
