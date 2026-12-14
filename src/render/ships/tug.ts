// Asteroid tug: a compact working boat (41 m, crew of two to four) that
// catches a small asteroid at its bow and pushes it home. Plain working
// hardware: a bare lattice truss, foil-wrapped water tanks, dull radiators, a
// shadow-shielded drive cluster aft, a small white crew module, heavy
// thruster quads on booms at both ends, and at the bow a ring of six grapple
// arms round a docking port, the widest part of the ship when the arms are
// spread. No livery; hazard banding on the grapple and yellow walkway rails.
// Informed by art/concepts/tug-a.png and tug-b.png (drawn larger than this;
// the layout is theirs, the size is not).
//
// Local frame as for the Packet: +X forward (bow), +Y port, +Z up. The group
// is scaled by SCALE like buildPacket's, so children are in design units
// (metres / SCALE) and the group as a whole is in metres. Everything is laid
// out from sim/tug.ts TUG_LAYOUT, in metres; the exported constants below are
// the same points in design units.
//
// Surfaces come from render/hullkit.ts. To keep draw calls down the fixed
// parts are merged into one mesh per material once built; the grapple's
// moving pieces are instanced (one draw per piece and material for all six
// legs), the probe's two stages and the plume stay separate.
import * as THREE from 'three/webgpu';
import { markNozzle } from './nozzles';
import { releaseGeometryAfterUpload } from '../release';
import { TUG_LAYOUT } from '../../sim/tug';
import type { Vec3 } from '../../sim/kepler';
import { HOY_LEGS, legAxes, resolveLeg, type ClampSolve, type LegPoints } from '../../sim/clamplegs';
import { bake, bellMaterial, chamferBox, glass, glow, hazardMaterial, revolve, rodMesh, surface } from '../hullkit';

/** Metres per design unit (the same as the Packet's, so main.ts scales both alike). */
export const SCALE = 2.5;

const du = (v: { x: number; y: number; z: number }) => [v.x / SCALE, v.y / SCALE, v.z / SCALE] as const;

/** Docking port, design units: position of the port face and the direction it faces. */
export const TUG_PORT = { pos: du(TUG_LAYOUT.port.pos), axis: [1, 0, 0] as const };
/** Centre of the grapple contact plane (where a clamped rock's surface sits), design units. */
export const TUG_GRAPPLE = du(TUG_LAYOUT.grapple);
/** Centre of the main engines' exit plane, design units. Thrust acts along +X. */
export const TUG_ENGINE = du(TUG_LAYOUT.engine);
/** Thruster quads, design units, as [x, y, z, outY, outZ] like packet.ts RCS_QUADS (out: the outboard direction). */
export const TUG_RCS_QUADS: readonly (readonly [number, number, number, number, number])[] = TUG_LAYOUT.rcsQuads.map((q) => {
  const r = Math.hypot(q.y, q.z);
  return [q.x / SCALE, q.y / SCALE, q.z / SCALE, q.y / r, q.z / r] as const;
});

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
    truss: surface({ name: 'tug-truss', color: 0xa9adb2, detail: 'machinery', roughness: 0.42, metalness: 0.85, wear: 0.1, grime: 0.4 }),
    gold: surface({ name: 'tug-foil-gold', color: 0xd2a640, detail: 'foil', roughness: 0.28, metalness: 1, grime: 0.15 }),
    silver: surface({ name: 'tug-foil-silver', color: 0xd4d7db, detail: 'foil', roughness: 0.24, metalness: 1, grime: 0.15 }),
    white: surface({ name: 'tug-white', color: 0xd9d9d4, detail: 'plating', roughness: 0.6, metalness: 0.05, wear: 0.35, grime: 0.45 }),
    metal: surface({ name: 'tug-metal', color: 0x9a9ea3, detail: 'machinery', roughness: 0.4, metalness: 0.8, wear: 0.15, grime: 0.35 }),
    dark: surface({ name: 'tug-dark', color: 0x2f3033, detail: 'machinery', roughness: 0.6, metalness: 0.5, wear: 0.35, grime: 0.3 }),
    rail: surface({ name: 'tug-rail', color: 0xd9a520, detail: 'machinery', roughness: 0.55, metalness: 0.2, wear: 0.4, grime: 0.3 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    shield: surface({ name: 'tug-shield', color: 0x6d6f72, detail: 'machinery', roughness: 0.85, metalness: 0.35, wear: 0.2, grime: 0.6 }),
    radiator: surface({ name: 'tug-radiator', color: 0x2c2e31, detail: 'radiator', roughness: 0.65, metalness: 0.35, grime: 0.15, emissive: [0xff5a28, 0.25], side: THREE.DoubleSide }),
    glass: glass('tug-glass'),
    lit: glow(0xd9b47a, 'tug-window-lit'),
    lamp: glow(0xfff4dd, 'tug-floodlight'),
    hazard: hazardMaterial(),
    red: glow(0xff3020, 'tug-light-port'),
    green: glow(0x30ff60, 'tug-light-stbd'),
  });
}

// ---------- building blocks (all in metres; the metres group is scaled into design units) ----------
const V = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V(1);

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}

function box(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04): THREE.Mesh {
  return add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
}

/** Revolved part along X, centred on (y, z). */
function lathe(g: THREE.Object3D, mat: THREE.Material, profile: [number, number][], sides: number, y = 0, z = 0, keepUV = false): THREE.Mesh {
  return add(g, revolve(profile, sides), mat, 0, y, z, keepUV);
}

function rod(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): THREE.Mesh {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
}

/**
 * Open lattice beam of square section `w` from a to b: four corner longerons,
 * a batten frame every bay (one bay per `w` of length) and a diagonal across
 * each face of each bay, alternating. Real geometry, merged later.
 */
function lattice(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, w: number): void {
  const d = b.clone().sub(a);
  const L = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(X, d.clone().normalize());
  const at = (s: number, cy: number, cz: number) => V(s, (cy * w) / 2, (cz * w) / 2).applyQuaternion(q).add(a);
  const bays = Math.max(1, Math.round(L / w));
  const rl = w * 0.045, rb = w * 0.025;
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

/** A thruster quad, local +Z outboard: housing on a pedestal, blanketed cap, five small bells (fore, aft, both ways across, out). About 1.3 m across. */
function quad(g: THREE.Object3D, k: Kit, x: number, y: number, z: number, outY: number, outZ: number): void {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  q.rotation.x = Math.atan2(outZ, outY) - Math.PI / 2;
  box(q, k.dark, 0.9, 0.9, 0.55, 0, 0, 0.2, 0.08);
  box(q, k.gold, 0.6, 0.6, 0.05, 0, 0, 0.49, 0.02);
  box(q, k.metal, 0.5, 0.5, 0.4, 0, 0, -0.25, 0.04); // pedestal onto the boom
  const prof: [number, number][] = [[-0.18, 0.08], [-0.06, 0.13], [0.06, 0.17], [0.18, 0.2]];
  const inner = revolve(prof, 10, true), outer = revolve(prof.map(([px, r]) => [px, r + 0.012] as [number, number]), 10);
  const lip = revolve([[0.16, 0.2], [0.16, 0.218], [0.18, 0.218], [0.18, 0.2]], 10);
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]]) {
    const n = new THREE.Group();
    n.position.set(dx * 0.6, dy * 0.6, 0.25 + dz * 0.45);
    n.quaternion.setFromUnitVectors(X, V(dx, dy, dz));
    add(n, outer, k.bellOut, 0, 0, 0, true);
    add(n, inner, k.bellIn, 0, 0, 0, true);
    add(n, lip, k.metal);
    box(n, k.metal, 0.12, 0.14, 0.14, -0.24, 0, 0, 0.02); // valve
    markNozzle(n, 0.18, 0.6);
    q.add(n);
  }
  g.add(q);
}

/** A foil-wrapped water tank along X: cylinder with domed ends, blanket bands alternating gold and silver, straps and saddles. */
function tank(g: THREE.Object3D, k: Kit, x: number, y: number, z: number, r: number, len: number, startGold: boolean): void {
  const segs = 3;
  for (let i = 0; i < segs; i++) {
    const x0 = x - len / 2 + (i * len) / segs, x1 = x0 + len / segs;
    const mat = (i % 2 === 0) === startGold ? k.gold : k.silver;
    lathe(g, mat, [[x0, r], [x1, r]], 28, y, z);
  }
  const dome = (xc: number, dir: number, mat: THREE.Material) => {
    const prof: [number, number][] = [];
    for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); prof.push([xc + dir * Math.sin(a) * r * 0.75, Math.cos(a) * r]); }
    if (dir < 0) prof.reverse();
    lathe(g, mat, prof, 28, y, z);
  };
  const lastGold = ((segs - 1) % 2 === 0) === startGold;
  dome(x + len / 2, 1, lastGold ? k.gold : k.silver);
  dome(x - len / 2, -1, startGold ? k.gold : k.silver);
  for (let i = 0; i <= segs; i++) {
    const xs = x - len / 2 + (i * len) / segs;
    lathe(g, k.metal, [[xs - 0.08, r], [xs - 0.08, r + 0.05], [xs + 0.08, r + 0.05], [xs + 0.08, r]], 28, y, z);
  }
}

/** A grab rail on stanchions, standing h off a surface whose outward normal is n. */
function handrail(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, n: THREE.Vector3, h = 0.15): void {
  const off = n.clone().multiplyScalar(h);
  rod(g, mat, a.clone().add(off), b.clone().add(off), 0.025, 5);
  const L = a.distanceTo(b), c = Math.max(2, Math.round(L / 0.8) + 1);
  for (let i = 0; i < c; i++) {
    const p = a.clone().lerp(b, i / (c - 1));
    rod(g, mat, p, p.clone().add(off), 0.02, 4);
  }
}

// ---------- the grapple ----------
// Six clamp legs on the ring, each a shoulder hinge, an upper arm, an elbow
// hinge, a sleeve with three telescoping stages, and a pad on a ball wrist;
// and a two-stage probe out of the docking port. The legs' moving parts are
// instanced (one draw per piece and material for all six), posed from
// sim/clamplegs.ts: stowed, reaching, or closed onto a rock's real surface.

const RING_X = 15.5, UPPER = HOY_LEGS.upper, FORE = HOY_LEGS.fore;
/** Arm angles (rad) for open = 0 (pads together near the axis), 0.5 (reaching, ready) and 1 (folded wide and back, clear for docking). */
const SHOULDER = [-0.25, 0.65, 1.75];
const ELBOW = [-0.65, -0.13, 0.35];
const lerp3 = (v: number[], t: number) => (t < 0.5 ? v[0] + (v[1] - v[0]) * t * 2 : v[1] + (v[2] - v[1]) * (t - 0.5) * 2);
/** Telescoping stages: lengths, m; each runs out a third of the extension more than the one round it. */
const STAGES = [2.9, 2.8, 2.7];
const PROBE_ROD = 3.6;

interface LegParts {
  upper: THREE.InstancedMesh[];
  sleeve: THREE.InstancedMesh[];
  stages: THREE.InstancedMesh[][];
  pad: THREE.InstancedMesh[];
  probe: THREE.Object3D[];
}

/** One leg as drawn: hinge angles, run-out, and where its wrist and pad are (ship axes, m). */
export type HoyLegPose = LegPoints;
/** A whole clamp pose: the six legs and the probe's run-out, m. */
export interface HoyClampPose {
  legs: HoyLegPose[];
  probe: number;
}

/** The pose at an open value (0 fist, 0.5 reaching, 1 folded back), pads straight on the forearms, probe in. */
export function openPose(open: number): HoyClampPose {
  const t = Math.min(1, Math.max(0, open));
  return { legs: HOY_LEGS.azimuths.map((_, i) => resolveLeg(HOY_LEGS, i, lerp3(SHOULDER, t), lerp3(ELBOW, t), 0)), probe: 0 };
}

const tv = new THREE.Vector3(), tq = new THREE.Quaternion(), tq2 = new THREE.Quaternion(), tm = new THREE.Matrix4();
const ta = new THREE.Vector3(), tb = new THREE.Vector3(), tc = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const V3 = (p: Vec3, out = new THREE.Vector3()) => out.set(p.x, p.y, p.z);
const fromV = (p: THREE.Vector3): Vec3 => ({ x: p.x, y: p.y, z: p.z });

/** The pad's turn as a quaternion. */
function padQuat(p: HoyLegPose, out: THREE.Quaternion): THREE.Quaternion {
  return out.setFromRotationMatrix(tm.makeBasis(V3(p.padX, ta), V3(p.padY, tb), V3(p.padZ, tc)));
}

/** Blend two poses (k 0..1): hinges and run-outs straight, the pad's turn by slerp, the wrist's offset off the forearm's end linearly. */
export function blendPose(a: HoyClampPose, b: HoyClampPose, k: number): HoyClampPose {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const legs = a.legs.map((la, i) => {
    const lb = b.legs[i];
    const p = resolveLeg(HOY_LEGS, i, la.shoulder + (lb.shoulder - la.shoulder) * k, la.elbow + (lb.elbow - la.elbow) * k, la.ext + (lb.ext - la.ext) * k);
    const q = padQuat(la, new THREE.Quaternion()).slerp(padQuat(lb, tq2), k);
    const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
    const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
    m.extractBasis(x, y, z);
    const offA = V3(la.wrist).sub(V3(la.W, ta)), offB = V3(lb.wrist).sub(V3(lb.W, tb));
    const wrist = V3(p.W).add(offA.lerp(offB, k));
    return { ...p, wrist: fromV(wrist), padX: fromV(x), padY: fromV(y), padZ: fromV(z) };
  });
  return { legs, probe: a.probe + (b.probe - a.probe) * k };
}

/** Place every moving piece for this pose. Pass the tug's group (or the grapple itself). */
export function setClampPose(tug: THREE.Object3D, pose: HoyClampPose): void {
  const g = tug.name === 'grapple' ? tug : tug.getObjectByName('grapple');
  const parts = g?.userData.legs as LegParts | undefined;
  if (!parts) return;
  const put = (list: THREE.InstancedMesh[], i: number) => { for (const m of list) m.setMatrixAt(i, tm); };
  pose.legs.forEach((p, i) => {
    const { e2, t: tan } = legAxes(HOY_LEGS, i);
    const t = V3(tan, tc);
    const along = (th: number, origin: Vec3, shift: number) => {
      ta.set(Math.cos(th), 0, 0).addScaledVector(V3(e2, tv), Math.sin(th));
      tb.set(-Math.sin(th), 0, 0).addScaledVector(tv, Math.cos(th));
      tm.makeBasis(ta, tb, t).setPosition(V3(origin, tv).addScaledVector(ta, shift));
    };
    along(p.shoulder, p.S, 0);
    put(parts.upper, i);
    along(p.shoulder + p.elbow, p.E, 0);
    put(parts.sleeve, i);
    parts.stages.forEach((st, s) => {
      along(p.shoulder + p.elbow, p.E, (p.ext * (s + 1)) / STAGES.length);
      put(st, i);
    });
    tm.compose(V3(p.wrist, tv), padQuat(p, tq), ONE);
    put(parts.pad, i);
  });
  for (const m of [...parts.upper, ...parts.sleeve, ...parts.stages.flat(), ...parts.pad]) m.instanceMatrix.needsUpdate = true;
  parts.probe[0].position.x = pose.probe / 2;
  parts.probe[1].position.x = pose.probe;
  g!.userData.pose = pose;
}

/** The pose last set (for the console's foot report). */
export const clampPoseOf = (tug: THREE.Object3D): HoyClampPose | null =>
  ((tug.name === 'grapple' ? tug : tug.getObjectByName('grapple'))?.userData.pose as HoyClampPose | undefined) ?? null;

/**
 * Pose the grapple arms: 0 closed (pads together about 1.8 m off the axis),
 * 0.5 reaching forward ready to receive (pads ~8.7 m out), 1 folded wide and
 * back (11 m out, behind the docking port). Pass the tug's group (or the
 * grapple itself).
 */
export function setGrapple(tug: THREE.Object3D, open: number): void {
  const g = tug.name === 'grapple' ? tug : tug.getObjectByName('grapple');
  if (!g?.userData.legs) return;
  setClampPose(g, openPose(open));
  g.userData.open = open;
}

const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/**
 * The hoy's clamp gear for the moment: `deployed` (the sim's grapple, 0 stowed
 * folded back .. 1 reaching), `close` (0 open .. 1 shut on the rock: driven in
 * real time by the caller), and the solve for the rock (sim/clamplegs.ts).
 * Closing runs the probe out first, swings each leg to hover over its foothold
 * by 0.6, and presses the pad home over the rest. Legs with no foothold close
 * to a fist in front of the rock.
 */
export function poseHoyClamp(tug: THREE.Object3D, deployed: number, close: number, solve: ClampSolve | null): HoyClampPose {
  const base = openPose(1 - 0.5 * Math.min(1, Math.max(0, deployed)));
  let pose = base;
  if (solve && close > 0) {
    const fist = openPose(0);
    const k1 = smooth(close / 0.6), k2 = smooth((close - 0.6) / 0.4);
    const pick = (which: 'hover' | 'contact') => ({ legs: solve.legs.map((l, i) => l[which] ?? fist.legs[i]), probe: solve.probe });
    pose = blendPose(blendPose(base, pick('hover'), k1), pick('contact'), k2);
    pose = { ...pose, probe: solve.probe * smooth(close / 0.5) };
  }
  setClampPose(tug, pose);
  return pose;
}

/** Build one moving piece (made in `make`, in its own frame), merged per material and instanced six times. */
function instanced(make: (p: THREE.Group) => void, name: string, count: number): THREE.InstancedMesh[] {
  const tmp = new THREE.Group();
  make(tmp);
  return bake(tmp, 1).map((m, j) => {
    const im = new THREE.InstancedMesh(m.geometry, m.material as THREE.Material, count);
    im.name = `${name}-${j}`;
    im.frustumCulled = false; // its pieces move; the ship is small
    return im;
  });
}

function buildGrapple(k: Kit): THREE.Group {
  const g = new THREE.Group();
  g.name = 'grapple';
  const R = TUG_LAYOUT.ringRadius;
  const P = TUG_LAYOUT.port.pos.x;
  // Hub, with the docking port at its nose: collar, capture ring, three guide petals, latches.
  lathe(g, k.dark, [[12.5, 0], [12.5, 1.3], [12.6, 1.4], [15.5, 1.4], [15.6, 1.3], [15.6, 0]], 20);
  lathe(g, k.metal, [[15.6, 0], [15.6, 1.15], [16.3, 1.0], [16.3, 0]], 20);
  lathe(g, k.white, [[16.3, 0], [16.3, 0.85], [P - 0.15, 0.85], [P - 0.15, 0]], 24);
  lathe(g, k.metal, [[P - 0.15, 0.6], [P - 0.15, 0.95], [P, 0.92], [P, 0.6], [P - 0.15, 0.6]], 24); // capture ring
  lathe(g, k.dark, [[P - 0.05, 0.6], [P - 0.05, 0.3], [P - 0.15, 0.3], [P - 0.15, 0]], 24); // hatch face, the probe's sleeve through its middle
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 + Math.PI / 2;
    const p = new THREE.Group();
    p.rotation.x = a;
    const petal = box(p, k.white, 0.4, 0.05, 0.45, P + 0.12, 0, 0.82, 0.015);
    petal.rotation.y = 0.45;
    g.add(p);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    box(g, k.metal, 0.18, 0.14, 0.14, P - 0.25, 0.95 * Math.cos(a), 0.95 * Math.sin(a), 0.02);
  }
  // Ring frame: two hoops (box-section, chamfered) braced together, six spokes to the hub.
  for (const [x, t, h] of [[RING_X, 0.22, 0.5], [RING_X - 1.2, 0.16, 0.36]] as const) {
    lathe(g, k.metal, [[x - t, R - h / 2], [x - t, R + h / 2], [x + t, R + h / 2], [x + t, R - h / 2], [x - t, R - h / 2]], 64);
  }
  for (let n = 0; n < 12; n++) {
    const a = (n * Math.PI) / 6, c = Math.cos(a), s = Math.sin(a);
    const b = ((n + 1) * Math.PI) / 6;
    rod(g, k.metal, V(RING_X, R * c, R * s), V(RING_X - 1.2, R * Math.cos(b), R * Math.sin(b)), 0.07);
    if (n % 2 === 0) {
      rod(g, k.dark, V(RING_X - 0.5, 1.4 * c, 1.4 * s), V(RING_X - 0.5, (R - 0.2) * c, (R - 0.2) * s), 0.14, 8);
      rod(g, k.metal, V(12.8, 1.4 * c, 1.4 * s), V(RING_X - 1.2, (R - 0.15) * c, (R - 0.15) * s), 0.08);
    }
  }
  // Floodlights on the ring, for working a rock in its own shadow: housing and a lit lens, facing forward.
  for (let n = 0; n < 6; n++) {
    const a = (n * Math.PI) / 3;
    const c = Math.cos(a), s = Math.sin(a);
    box(g, k.dark, 0.3, 0.45, 0.45, RING_X + 0.32, (R - 0.6) * c, (R - 0.6) * s, 0.05);
    add(g, new THREE.CircleGeometry(0.17, 12).rotateY(Math.PI / 2), k.lamp, RING_X + 0.48, (R - 0.6) * c, (R - 0.6) * s);
  }
  // Six shoulder housings between the spokes (fixed, merged with the ring).
  for (const az of HOY_LEGS.azimuths) {
    const root = new THREE.Group();
    root.position.set(HOY_LEGS.shoulderX, R * Math.cos(az), R * Math.sin(az));
    root.rotation.x = az; // local +Y points radially outward, +Z along the ring
    box(root, k.dark, 0.65, 0.6, 0.75, 0, 0, 0, 0.08); // shoulder housing
    box(root, k.hazard, 0.5, 0.62, 0.5, 0.1, 0, 0, 0.04); // hazard band on the housing
    for (const z of [-0.4, 0.4]) box(root, k.metal, 0.5, 0.5, 0.06, 0, 0, z, 0.02); // clevis cheeks
    g.add(root);
  }
  // The probe: two stages out of the hatch, a dark contact plate on the inner one (moved by position.x).
  const probe = [new THREE.Group(), new THREE.Group()];
  const tipX = HOY_LEGS.probeX;
  add(probe[0], revolve([[tipX - 0.12 - PROBE_ROD, 0.24], [tipX - 0.12, 0.24], [tipX - 0.12, 0]], 14), k.metal);
  add(probe[1], revolve([[tipX - 0.12 - PROBE_ROD, 0.17], [tipX - 0.12, 0.17]], 12), k.metal);
  add(probe[1], revolve([[tipX - 0.12, 0], [tipX - 0.12, 0.48], [tipX - 0.02, 0.5], [tipX, 0.44], [tipX, 0]], 18), k.dark);
  probe.forEach((p, i) => { p.name = `probe-${i}`; g.add(p); });

  bake(g, 1, probe);
  for (const p of probe) bake(p, 1);

  // The moving pieces, each in its own frame (x along it, y across in the leg's plane, z along the ring).
  const n = HOY_LEGS.azimuths.length;
  const upper = instanced((p) => {
    add(p, revolve([[-0.45, 0], [-0.45, 0.2], [0.45, 0.2], [0.45, 0]], 12), k.metal).rotation.y = Math.PI / 2; // shoulder pin, across the arm
    box(p, k.metal, UPPER, 0.38, 0.42, UPPER / 2, 0, 0, 0.06);
    rod(p, k.metal, V(0.25, -0.3, 0.15), V(UPPER * 0.45, -0.27, 0.15), 0.1, 8); // hydraulic ram: cylinder
    rod(p, k.metal, V(UPPER * 0.42, -0.27, 0.15), V(UPPER * 0.75, -0.24, 0.15), 0.05, 8); // and its rod
  }, 'leg-upper', n);
  const sleeve = instanced((p) => {
    add(p, revolve([[-0.24, 0], [-0.24, 0.3], [0.24, 0.3], [0.24, 0]], 12), k.metal).rotation.y = Math.PI / 2; // elbow pin
    box(p, k.metal, FORE, 0.32, 0.36, FORE / 2, 0, 0, 0.05);
    box(p, k.hazard, 0.18, 0.34, 0.38, FORE - 0.12, 0, 0, 0.03); // band at the sleeve's mouth
  }, 'leg-sleeve', n);
  // Stages: each ends at the forearm's end when fully in (inside the sleeve), a little slimmer than the one round it.
  const stages = STAGES.map((L, s) => instanced((p) => {
    const w = 0.27 - 0.05 * s, h = 0.31 - 0.05 * s;
    box(p, s === STAGES.length - 1 ? k.dark : k.metal, L, w, h, FORE - L / 2 - 0.02 * s, 0, 0, 0.03);
  }, `leg-stage${s}`, n));
  // Pad on its wrist: a knuckle, a broad plate with anchor teeth, facing along +x.
  const pad = instanced((p) => {
    add(p, new THREE.SphereGeometry(0.2, 10, 8), k.metal);
    box(p, k.dark, 0.25, 1.1, 1.25, 0.1, 0, 0, 0.05);
    box(p, k.metal, 0.1, 0.9, 1.05, 0.27, 0, 0, 0.02);
    for (const [py, pz] of [[0.32, 0.38], [-0.32, 0.38], [0.32, -0.38], [-0.32, -0.38]]) {
      const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.25, 6), k.dark);
      tooth.rotation.z = -Math.PI / 2;
      tooth.position.set(0.43, py, pz);
      p.add(tooth);
    }
  }, 'leg-pad', n);
  const parts: LegParts = { upper, sleeve, stages, pad, probe };
  for (const m of [...upper, ...sleeve, ...stages.flat(), ...pad]) g.add(m);
  g.userData.legs = parts;
  setGrapple(g, 0.5);
  return g;
}

export interface TugOptions {
  /** Grapple pose to start with, 0..1 (see setGrapple). Default 0.5. */
  grapple?: number;
}

export function buildTug(opts: TugOptions = {}): THREE.Group {
  // Its vertex arrays are let go once it is drawn (render/release.ts: never changed or read back).
  return releaseGeometryAfterUpload(buildTugModel(opts));
}
function buildTugModel(opts: TugOptions = {}): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.scale.setScalar(SCALE);
  const m = new THREE.Group(); // everything below is in metres
  m.scale.setScalar(1 / SCALE);
  g.add(m);
  const hull = new THREE.Group(); // the fixed structure, merged at the end
  m.add(hull);

  // Spine: a 1.8 m lattice truss from the shield to the grapple hub, with a pipe run and a walkway rail along it.
  lattice(hull, k.truss, V(-15.2), V(12.6), 1.8);
  for (const [y, z, r] of [[0.55, 0.55, 0.1], [0.3, 0.55, 0.07], [-0.55, -0.55, 0.1]] as const) {
    rod(hull, k.dark, V(-14.6, y, z), V(12.2, y, z), r, 8);
    for (let x = -14; x < 12; x += 2.2) box(hull, k.metal, 0.12, 0.25, 0.25, x, y, z, 0.02); // pipe clamps
  }
  // Walkway rails along both sides of the truss, broken by the radiator pylons.
  for (const s of [1, -1]) for (const [x0, x1] of [[-12.5, -6.6], [-5.4, 0.5]]) handrail(hull, k.rail, V(x0, s * 0.9, 0), V(x1, s * 0.9, 0), V(0, s, 0), 0.3);

  // Water tanks: four on the diagonals round the spine, 300 m^3 in all, in blanket bands of gold and silver foil.
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const ty = 2.12 * y, tz = 2.12 * z;
    tank(hull, k, -6, ty, tz, 1.6, 8, (y + z) % 4 === 0);
    for (const dx of [-3, 3]) {
      rod(hull, k.metal, V(-6 + dx, 0.85 * y, 0.85 * z), V(-6 + dx, ty * 0.62, tz * 0.62), 0.09);
      box(hull, k.dark, 0.3, 0.45, 0.45, -6 + dx, 0.88 * y, 0.88 * z, 0.04); // strut foot on the truss
    }
  }
  rod(hull, k.dark, V(-11), V(0), 0.14, 8).position.set(-5.5, 0.6, 0.6); // feed line

  // Radiators: a lattice pylon each side between the tanks, carrying a dull-red panel 4.6 to 10 m out, with coolant headers.
  for (const side of [1, -1]) {
    lattice(hull, k.truss, V(-6, side * 0.9, 0), V(-6, side * 4.6, 0), 0.5);
    lattice(hull, k.truss, V(-11, side * 4.6, 0), V(-1, side * 4.6, 0), 0.35);
    for (const [y0, y1] of [[4.8, 7.3], [7.5, 10]]) {
      box(hull, k.radiator, 10, y1 - y0, 0.08, -6, (side * (y0 + y1)) / 2, 0, 0.01);
      box(hull, k.dark, 10.2, 0.12, 0.14, -6, side * y1, 0, 0.03); // edge spar
      for (const x of [-11.05, -0.95]) rod(hull, k.metal, V(x, side * y0, 0), V(x, side * y1, 0), 0.07, 8); // headers
    }
    rod(hull, k.metal, V(-11.05, side * 4.6, 0.1), V(-11.05, side * 0.9, 0.1), 0.06, 6); // supply line back to the spine
  }

  // Crew module: one pressurised deck for two to four, forward of the tanks; chamfered, with framed windows, a hatch, rails.
  box(hull, k.white, 5.5, 4, 4, 3.5, 0, 0, 0.45);
  box(hull, k.metal, 5.7, 4.15, 0.15, 3.5, 0, -2.05, 0.04);
  const winRnd = [true, false, true];
  for (const side of [1, -1]) {
    [1.6, 2.5, 4.6].forEach((x, i) => {
      box(hull, k.dark, 0.6, 0.08, 0.6, x, side * 2.0, 0.6, 0.02);
      const pane = add(hull, new THREE.PlaneGeometry(0.42, 0.42), winRnd[i] === side > 0 ? k.lit : k.glass, x, side * 2.045, 0.6);
      pane.quaternion.setFromUnitVectors(V(0, 0, 1), V(0, side, 0));
    });
    // Hatch: frame, hazard band, door, handle; a lamp over it; rails either side.
    box(hull, k.dark, 1.25, 0.1, 1.65, 5.4, side * 2.0, -0.4, 0.03);
    box(hull, k.hazard, 1.15, 0.11, 1.55, 5.4, side * 2.0, -0.4, 0.02);
    box(hull, k.white, 1.0, 0.14, 1.4, 5.4, side * 2.02, -0.4, 0.04);
    box(hull, k.metal, 0.08, 0.06, 0.3, 5.75, side * 2.1, -0.4, 0.01);
    box(hull, k.dark, 0.3, 0.14, 0.14, 5.4, side * 2.04, 0.55, 0.03);
    add(hull, new THREE.PlaneGeometry(0.2, 0.08), k.lamp, 5.4, side * 2.115, 0.55).quaternion.setFromUnitVectors(V(0, 0, 1), V(0, side, 0));
    for (const x of [4.6, 6.2]) handrail(hull, k.rail, V(x, side * 2.0, -1.1), V(x, side * 2.0, 0.3), V(0, side, 0), 0.12);
    // Running light on the module's outboard top edge: red to port, green to starboard.
    box(hull, k.dark, 0.25, 0.2, 0.2, 6.0, side * 1.95, 1.9, 0.03);
    add(hull, new THREE.SphereGeometry(0.09, 8, 6), side > 0 ? k.red : k.green, 6.0, side * 2.08, 1.9);
  }
  box(hull, k.dark, 1.6, 1.6, 0.5, 2.0, 0, 2.25, 0.08); // equipment bay on the roof
  for (let i = 0; i < 4; i++) box(hull, k.metal, 1.3, 0.06, 0.04, 2.0, -0.45 + i * 0.3, 2.52, 0.01); // louvres
  handrail(hull, k.rail, V(1.0, 1.4, 2.0), V(6.0, 1.4, 2.0), V(0, 0, 1), 0.15);
  handrail(hull, k.rail, V(1.0, -1.4, 2.0), V(6.0, -1.4, 2.0), V(0, 0, 1), 0.15);
  // Antenna mast and dish.
  rod(hull, k.metal, V(5, 0.8, 2), V(5, 0.8, 3.5), 0.05, 6);
  {
    const dish = new THREE.Group();
    dish.position.set(5, 0.8, 3.55);
    dish.rotation.y = -Math.PI / 2 + 0.5; // facing up and a little forward
    const prof: [number, number][] = [];
    for (let i = 0; i <= 6; i++) { const r = (i / 6) * 0.55; prof.push([0.14 * (r / 0.55) ** 2, r]); }
    add(dish, revolve(prof, 18, true), k.white);
    add(dish, revolve(prof.map(([x, r]) => [x - 0.02, r] as [number, number]).reverse(), 18, true), k.metal);
    add(dish, revolve([[0.12, 0.55], [0.14, 0.55]], 18), k.metal);
    rod(dish, k.metal, V(0, 0, 0), V(0.38, 0, 0), 0.015, 4);
    hull.add(dish);
  }

  // Thruster booms out to the four bow quads and the four stern quads.
  for (const [x, quads] of [[11, TUG_LAYOUT.rcsQuads.slice(0, 4)], [-14, TUG_LAYOUT.rcsQuads.slice(4)]] as const) {
    for (const q of quads) {
      const r = Math.hypot(q.y, q.z), oy = q.y / r, oz = q.z / r;
      const tip = V(x, q.y - oy * 0.65, q.z - oz * 0.65);
      lattice(hull, k.truss, V(x, oy * 1.2, oz * 1.2), tip, 0.4);
      rod(hull, k.metal, V(x - Math.sign(x) * 2.5, oy * 1.2, oz * 1.2), tip, 0.06); // brace back to the spine
      quad(hull, k, q.x, q.y, q.z, oy, oz);
    }
  }

  // Aft: reactor, shadow shield, thrust frame and a cluster of three small engines.
  const E = TUG_LAYOUT.engine.x;
  lathe(hull, k.dark, [[-15, 0], [-15, 1.4], [-12.6, 1.2], [-12.6, 0]], 16); // reactor vessel
  for (const x of [-14.4, -13.2]) lathe(hull, k.metal, [[x - 0.1, 1.33], [x - 0.1, 1.45], [x + 0.1, 1.43], [x + 0.1, 1.3]], 16);
  lathe(hull, k.shield, [[-15.7, 0], [-15.7, 3.6], [-15.2, 3.6], [-15.2, 0]], 48);
  lathe(hull, k.metal, [[-15.8, 3.5], [-15.8, 3.7], [-15.1, 3.7], [-15.1, 3.5], [-15.8, 3.5]], 48); // shield rim
  lathe(hull, k.dark, [[-16.8, 0], [-16.8, 1.0], [-15.7, 1.7], [-15.7, 0]], 12); // thrust frame
  for (let n = 0; n < 3; n++) {
    const a = Math.PI / 2 + (n * 2 * Math.PI) / 3;
    const y = 1.05 * Math.cos(a), z = 1.05 * Math.sin(a);
    lathe(hull, k.dark, [[-17.3, 0], [-17.3, 0.32], [-16.8, 0.42], [-16.8, 0]], 12, y, z); // chamber
    const prof: [number, number][] = [];
    for (let i = 0; i <= 8; i++) { const s = i / 8; prof.push([E + 2.9 - s * 2.9, 0.22 + 0.64 * Math.pow(s, 0.6)]); }
    lathe(hull, k.bellIn, prof, 24, y, z, true);
    add(hull, revolve(prof.map(([x, r]) => [x, r + 0.025] as [number, number]), 24, true), k.bellOut, 0, y, z, true);
    lathe(hull, k.metal, [[E - 0.05, 0.85], [E - 0.05, 0.92], [E + 0.07, 0.92], [E + 0.07, 0.85], [E - 0.05, 0.85]], 24, y, z); // exit lip
    rod(hull, k.metal, V(-16.8, y * 0.4, z * 0.4), V(-17.0, y * 1.4, z * 1.4), 0.05, 6); // feed
  }
  // Stern light, white, on the shield rim.
  box(hull, k.dark, 0.25, 0.25, 0.25, -15.45, 0, 3.85, 0.03);
  add(hull, new THREE.SphereGeometry(0.09, 8, 6), k.lamp, -15.45, 0, 4.0);
  bake(hull, 1);

  m.add(buildGrapple(k));

  // Drive plume, shown only while the main engine fires.
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(2.4, 22, 32, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x9fd4ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }),
  );
  plume.name = 'plume';
  plume.rotation.z = Math.PI / 2; // wide end at the nozzle exits, apex trailing aft (as the Packet's)
  plume.position.x = E - 11;
  plume.visible = false;
  m.add(plume);

  if (opts.grapple !== undefined) setGrapple(g, opts.grapple);
  return g;
}

