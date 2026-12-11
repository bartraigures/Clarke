// Asteroid tug: a compact working boat (41 m, crew of two to four) that
// catches a small asteroid at its bow and pushes it home. Plain working
// hardware in the manner of render/carrier.ts: bare lattice truss,
// foil-wrapped water tanks, dull radiators, a shadow-shielded drive cluster
// aft, a small white crew module, heavy thruster quads on booms at both ends,
// and at the bow a ring of six grapple arms round a docking port, the widest
// part of the ship when the arms are spread. No livery, no markings. Informed
// by art/concepts/tug-a.png and tug-b.png (drawn larger than this; the layout
// is theirs, the size is not).
//
// Local frame as for the Packet: +X forward (bow), +Y port, +Z up. The group
// is scaled by SCALE like buildPacket's, so children are in design units
// (metres / SCALE) and the group as a whole is in metres. Everything is laid
// out from sim/tug.ts TUG_LAYOUT, in metres; the exported constants below are
// the same points in design units.
//
// To keep draw calls down, the fixed parts are merged into one mesh per
// material once built; only the grapple arms (two pieces each) and the plume
// stay separate.
import * as THREE from 'three/webgpu';
import { TUG_LAYOUT } from '../../sim/tug';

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

// ---------- textures and materials (made on first use, so importing this needs no DOM) ----------
function paint(w: number, h: number, draw: (g: CanvasRenderingContext2D, rnd: () => number) => void, seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  let s = seed;
  draw(c.getContext('2d')!, () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

interface Kit {
  truss: THREE.Material;
  gold: THREE.Material;
  silver: THREE.Material;
  white: THREE.Material;
  metal: THREE.Material;
  dark: THREE.Material;
  bell: THREE.Material;
  shield: THREE.Material;
  radiator: THREE.Material;
  glass: THREE.Material;
  lamp: THREE.Material;
}
let kit: Kit | null = null;

function materials(): Kit {
  if (kit) return kit;
  const truss = paint(256, 256, (g) => {
    g.strokeStyle = '#b9bcc0';
    g.lineCap = 'square';
    g.lineWidth = 22;
    for (const y of [11, 245]) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); }
    g.lineWidth = 14;
    g.beginPath(); g.moveTo(7, 0); g.lineTo(7, 256); g.stroke();
    g.lineWidth = 10;
    g.strokeStyle = '#9da1a6';
    g.beginPath(); g.moveTo(0, 0); g.lineTo(256, 256); g.moveTo(0, 256); g.lineTo(256, 0); g.stroke();
  }, 1);
  const crinkle = paint(256, 256, (g, rnd) => {
    g.fillStyle = '#888';
    g.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 900; k++) {
      const v = Math.floor(70 + rnd() * 185);
      g.fillStyle = `rgb(${v},${v},${v})`;
      const x = rnd() * 256, y = rnd() * 256;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (rnd() - 0.5) * 50, y + (rnd() - 0.5) * 50);
      g.lineTo(x + (rnd() - 0.5) * 50, y + (rnd() - 0.5) * 50);
      g.fill();
    }
  }, 3);
  const panels = paint(256, 256, (g, rnd) => {
    g.fillStyle = '#d6d7d4';
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 64) {
      for (let x = 0; x < 256; x += 64) {
        g.fillStyle = `rgba(0,0,0,${rnd() * 0.08})`;
        g.fillRect(x, y, 64, 64);
      }
    }
    g.strokeStyle = 'rgba(60,60,60,0.55)';
    g.lineWidth = 1.5;
    for (let p = 0; p <= 256; p += 64) { g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 256); g.moveTo(0, p); g.lineTo(256, p); g.stroke(); }
  }, 5);
  const pits = paint(256, 256, (g, rnd) => {
    g.fillStyle = '#6d6f72';
    g.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 260; k++) {
      const x = rnd() * 256, y = rnd() * 256, r = 1 + rnd() * rnd() * 8;
      g.fillStyle = `rgba(20,18,16,${0.3 + rnd() * 0.5})`;
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
  }, 7);
  const fins = paint(256, 256, (g) => {
    g.fillStyle = '#4a2620';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = 'rgba(0,0,0,0.4)';
    for (let y = 0; y < 256; y += 16) g.fillRect(0, y, 256, 5);
    g.fillStyle = '#3a3b3e';
    g.fillRect(0, 0, 8, 256);
    g.fillRect(0, 0, 256, 6);
  }, 9);
  fins.repeat.set(1, 2);
  kit = {
    truss: new THREE.MeshStandardMaterial({ map: truss, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.6 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd9a93c, map: crinkle, roughness: 0.38, metalness: 0.85 }),
    silver: new THREE.MeshStandardMaterial({ color: 0xd8dadd, map: crinkle, roughness: 0.35, metalness: 0.9 }),
    white: new THREE.MeshStandardMaterial({ map: panels, roughness: 0.7, metalness: 0.05, flatShading: true }),
    metal: new THREE.MeshStandardMaterial({ color: 0x9a9ea3, roughness: 0.5, metalness: 0.7, flatShading: true }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2f3033, roughness: 0.7, metalness: 0.5, flatShading: true }),
    bell: new THREE.MeshStandardMaterial({ color: 0x2c2826, roughness: 0.45, metalness: 0.85, side: THREE.DoubleSide }),
    shield: new THREE.MeshStandardMaterial({ map: pits, roughness: 0.9, metalness: 0.3 }),
    radiator: new THREE.MeshStandardMaterial({ map: fins, emissiveMap: fins, emissive: 0xff4020, emissiveIntensity: 0.35, roughness: 0.9, metalness: 0.1, side: THREE.DoubleSide }),
    glass: new THREE.MeshStandardMaterial({ color: 0x10161d, emissive: 0xffd98a, emissiveIntensity: 0.6, roughness: 0.2, metalness: 0.3 }),
    lamp: new THREE.MeshBasicMaterial({ color: 0xfff4dd }),
  };
  return kit;
}

// ---------- merging ----------
/**
 * Replace every mesh under `root` (but not under any of `skip`) with one merged
 * mesh per material, in root's own coordinates. Geometries must carry
 * position, normal and uv, which all of three's built-in shapes do.
 */
function bake(root: THREE.Object3D, skip: THREE.Object3D[] = []): void {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const found: THREE.Mesh[] = [];
  const walk = (o: THREE.Object3D) => {
    if (skip.includes(o)) return;
    if ((o as THREE.Mesh).isMesh) found.push(o as THREE.Mesh);
    for (const c of o.children) walk(c);
  };
  for (const c of root.children) walk(c);
  for (const m of found) {
    const geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone());
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    const mat = m.material as THREE.Material;
    if (!groups.has(mat)) groups.set(mat, []);
    groups.get(mat)!.push(geo);
    m.removeFromParent();
  }
  // Drop the now-empty groups left behind.
  const prune = (o: THREE.Object3D) => {
    for (const c of [...o.children]) {
      if (skip.includes(c)) continue;
      prune(c);
      if (!(c as THREE.Mesh).isMesh && c.children.length === 0 && c.type === 'Group' && !c.name) c.removeFromParent();
    }
  };
  prune(root);
  for (const [mat, geos] of groups) {
    let n = 0;
    for (const g of geos) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    let at = 0;
    for (const g of geos) {
      const c = g.attributes.position.count;
      pos.set(g.attributes.position.array as Float32Array, at * 3);
      nor.set(g.attributes.normal.array as Float32Array, at * 3);
      if (g.attributes.uv) uv.set(g.attributes.uv.array as Float32Array, at * 2);
      at += c;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    merged.computeBoundingSphere();
    root.add(new THREE.Mesh(merged, mat));
  }
}

// ---------- building blocks (all in metres; the metres group is scaled into design units) ----------
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);

function box(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

/** Cylinder or frustum along X from x0 (radius r0) to x1 (radius r1), centred on (y, z). */
function tube(g: THREE.Object3D, mat: THREE.Material, x0: number, x1: number, r0: number, r1: number, sides: number, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, x1 - x0, sides), mat);
  m.rotation.z = -Math.PI / 2;
  m.position.set((x0 + x1) / 2, y, z);
  g.add(m);
  return m;
}

/** A round bar from a to b. */
function rod(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): THREE.Mesh {
  const d = b.clone().sub(a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), sides), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(Y, d.normalize());
  g.add(m);
  return m;
}

/** Open lattice beam of square section `w` from a to b: four see-through faces and four solid corner longerons. */
function lattice(g: THREE.Object3D, k: Kit, a: THREE.Vector3, b: THREE.Vector3, w: number): void {
  const beam = new THREE.Group();
  const d = b.clone().sub(a);
  const L = d.length();
  beam.position.copy(a).add(b).multiplyScalar(0.5);
  beam.quaternion.setFromUnitVectors(X, d.normalize());
  // One bay of the truss pattern per `w` of length: stretch the uvs, so every beam shares one material.
  const bays = Math.max(1, Math.round(L / w));
  for (let n = 0; n < 4; n++) {
    const turn = new THREE.Group();
    turn.rotation.x = (n * Math.PI) / 2;
    const geo = new THREE.PlaneGeometry(L, w);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * bays);
    const p = new THREE.Mesh(geo, k.truss);
    p.position.z = w / 2;
    turn.add(p);
    beam.add(turn);
  }
  // Longerons stay visible edge-on, where the alpha-tested faces vanish.
  for (const [sy, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    box(beam, k.metal, L, w * 0.08, w * 0.08, 0, (sy * w) / 2, (sz * w) / 2);
  }
  g.add(beam);
}

/** A thruster quad, local +Z outboard: housing and five nozzles (fore, aft, both ways across, out). About 1.3 m across. */
function quad(g: THREE.Object3D, k: Kit, x: number, y: number, z: number, outY: number, outZ: number): void {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  q.rotation.x = Math.atan2(outZ, outY) - Math.PI / 2;
  box(q, k.dark, 0.9, 0.9, 0.55, 0, 0, 0.2);
  box(q, k.metal, 0.75, 0.75, 0.12, 0, 0, 0.53);
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]]) {
    const n = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.08, 0.36, 10, 1, true), k.bell);
    n.position.set(dx * 0.6, dy * 0.6, 0.25 + dz * 0.45);
    n.quaternion.setFromUnitVectors(Y, new THREE.Vector3(dx, dy, dz));
    q.add(n);
  }
  g.add(q);
}

/** A foil-wrapped water tank along X: a cylinder with domed ends, three straps. */
function tank(g: THREE.Object3D, k: Kit, foil: THREE.Material, x: number, y: number, z: number, r: number, len: number): void {
  const t = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 20), foil);
  t.rotation.z = -Math.PI / 2;
  t.position.set(x, y, z);
  g.add(t);
  for (const dx of [-len / 2, 0, len / 2]) {
    const strap = new THREE.Mesh(new THREE.TorusGeometry(r * 1.01, 0.05, 6, 24), k.metal);
    strap.rotation.y = Math.PI / 2;
    strap.position.set(x + dx, y, z);
    g.add(strap);
  }
}

// ---------- the grapple ----------
interface Arm {
  shoulder: THREE.Group;
  elbow: THREE.Group;
}

const RING_X = 15.5, UPPER = 3.4, FORE = 3.0;
/** Arm angles (rad) for open = 0 (pads together near the axis), 0.5 (reaching, ready) and 1 (folded wide and back, clear for docking). */
const SHOULDER = [-0.25, 0.65, 1.75];
const ELBOW = [-0.65, -0.13, 0.35];
const lerp3 = (v: number[], t: number) => (t < 0.5 ? v[0] + (v[1] - v[0]) * t * 2 : v[1] + (v[2] - v[1]) * (t - 0.5) * 2);

function poseArms(arms: Arm[], open: number): void {
  const t = Math.min(1, Math.max(0, open));
  for (const a of arms) {
    a.shoulder.rotation.z = lerp3(SHOULDER, t);
    a.elbow.rotation.z = lerp3(ELBOW, t);
  }
}

/**
 * Pose the grapple arms: 0 closed (pads together about 1.8 m off the axis, as
 * when clamped to a small rock), 0.5 reaching forward ready to receive (pads
 * ~8.7 m out), 1 folded wide and back (11 m out, behind the docking port).
 * Pass the tug's group (or the grapple itself).
 */
export function setGrapple(tug: THREE.Object3D, open: number): void {
  const g = tug.name === 'grapple' ? tug : tug.getObjectByName('grapple');
  const arms = g?.userData.arms as Arm[] | undefined;
  if (arms) {
    poseArms(arms, open);
    g!.userData.open = open;
  }
}

function buildGrapple(k: Kit): THREE.Group {
  const g = new THREE.Group();
  g.name = 'grapple';
  const R = TUG_LAYOUT.ringRadius;
  const P = TUG_LAYOUT.port.pos.x;
  // Hub, with the docking port at its nose.
  tube(g, k.dark, 12.5, 15.6, 1.4, 1.4, 16);
  tube(g, k.metal, 15.6, 16.3, 1.15, 1.0, 16);
  tube(g, k.white, 16.3, P, 0.85, 0.85, 20);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.12, 8, 24), k.metal);
  collar.rotation.y = Math.PI / 2;
  collar.position.x = P;
  g.add(collar);
  // Ring frame: two hoops braced together, six spokes to the hub.
  for (const [x, r] of [[RING_X, 0.22], [RING_X - 1.2, 0.16]] as const) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(R, r, 8, 48), k.metal);
    hoop.rotation.y = Math.PI / 2;
    hoop.position.x = x;
    g.add(hoop);
  }
  for (let n = 0; n < 12; n++) {
    const a = (n * Math.PI) / 6, c = Math.cos(a), s = Math.sin(a);
    const b = ((n + 1) * Math.PI) / 6;
    rod(g, k.metal, new THREE.Vector3(RING_X, R * c, R * s), new THREE.Vector3(RING_X - 1.2, R * Math.cos(b), R * Math.sin(b)), 0.07);
    if (n % 2 === 0) {
      rod(g, k.dark, new THREE.Vector3(RING_X - 0.5, 1.4 * c, 1.4 * s), new THREE.Vector3(RING_X - 0.5, R * c, R * s), 0.14, 8);
      rod(g, k.metal, new THREE.Vector3(12.8, 1.4 * c, 1.4 * s), new THREE.Vector3(RING_X - 1.2, R * c, R * s), 0.08);
    }
  }
  // Floodlights on the ring, for working a rock in its own shadow.
  for (let n = 0; n < 6; n++) {
    const a = (n * Math.PI) / 3;
    box(g, k.lamp, 0.18, 0.35, 0.35, RING_X + 0.3, (R - 0.6) * Math.cos(a), (R - 0.6) * Math.sin(a));
  }
  // Six arms between the spokes: shoulder on the ring, upper arm, elbow, forearm, clamp pad.
  const arms: Arm[] = [];
  const moving: THREE.Object3D[] = [];
  for (let n = 0; n < 6; n++) {
    const az = (n * Math.PI) / 3 + Math.PI / 6;
    const root = new THREE.Group();
    root.position.set(RING_X + 0.25, R * Math.cos(az), R * Math.sin(az));
    root.rotation.x = az; // local +Y points radially outward, +Z along the ring
    box(root, k.dark, 0.65, 0.6, 0.75, 0, 0, 0); // shoulder housing (fixed, merged with the ring)
    const shoulder = new THREE.Group();
    root.add(shoulder);
    box(shoulder, k.metal, UPPER, 0.38, 0.42, UPPER / 2, 0, 0);
    rod(shoulder, k.bell, new THREE.Vector3(0.25, -0.3, 0.15), new THREE.Vector3(UPPER * 0.75, -0.24, 0.15), 0.07); // hydraulic ram
    const elbow = new THREE.Group();
    elbow.position.x = UPPER;
    shoulder.add(elbow);
    tube(elbow, k.dark, -0.22, 0.22, 0.3, 0.3, 10).rotation.set(Math.PI / 2, 0, 0); // elbow pin, across the arm
    box(elbow, k.metal, FORE, 0.32, 0.36, FORE / 2, 0, 0);
    // Pad: a broad plate with anchor teeth, facing along the forearm.
    box(elbow, k.dark, 0.25, 1.1, 1.25, FORE + 0.1, 0, 0);
    box(elbow, k.metal, 0.1, 0.9, 1.05, FORE + 0.27, 0, 0);
    for (const [py, pz] of [[0.32, 0.38], [-0.32, 0.38], [0.32, -0.38], [-0.32, -0.38]]) {
      const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.25, 6), k.bell);
      tooth.rotation.z = -Math.PI / 2;
      tooth.position.set(FORE + 0.43, py, pz);
      elbow.add(tooth);
    }
    g.add(root);
    arms.push({ shoulder, elbow });
    moving.push(shoulder);
  }
  // Merge: the fixed frame into one mesh per material; each arm into an upper and a lower piece.
  bake(g, moving);
  for (const a of arms) {
    bake(a.shoulder, [a.elbow]);
    bake(a.elbow);
  }
  g.userData.arms = arms;
  poseArms(arms, 0.5);
  g.userData.open = 0.5;
  return g;
}

export interface TugOptions {
  /** Grapple pose to start with, 0..1 (see setGrapple). Default 0.5. */
  grapple?: number;
}

export function buildTug(opts: TugOptions = {}): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.scale.setScalar(SCALE);
  const m = new THREE.Group(); // everything below is in metres
  m.scale.setScalar(1 / SCALE);
  g.add(m);
  const hull = new THREE.Group(); // the fixed structure, merged at the end
  m.add(hull);
  const v = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);

  // Spine: a 1.8 m lattice truss from the shield to the grapple hub.
  lattice(hull, k, v(-15.2), v(12.6), 1.8);

  // Water tanks: four on the diagonals round the spine, 300 m^3 in all; foil gold above, silver below.
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const ty = 2.12 * y, tz = 2.12 * z;
    tank(hull, k, z > 0 ? k.gold : k.silver, -6, ty, tz, 1.6, 8);
    for (const dx of [-3, 3]) rod(hull, k.metal, v(-6 + dx, 0.85 * y, 0.85 * z), v(-6 + dx, ty * 0.6, tz * 0.6), 0.09);
  }
  tube(hull, k.dark, -11, 0, 0.14, 0.14, 6, 0.6, 0.6); // feed line

  // Radiators: a lattice pylon each side between the tanks, carrying a dull-red panel 4.6 to 10 m out.
  for (const side of [1, -1]) {
    lattice(hull, k, v(-6, side * 0.9, 0), v(-6, side * 4.6, 0), 0.5);
    lattice(hull, k, v(-11, side * 4.6, 0), v(-1, side * 4.6, 0), 0.35);
    for (const [y0, y1] of [[4.8, 7.3], [7.5, 10]]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(10, y1 - y0, 0.08), k.radiator);
      p.position.set(-6, (side * (y0 + y1)) / 2, 0);
      hull.add(p);
      box(hull, k.dark, 10.2, 0.12, 0.14, -6, side * y1, 0); // edge spar
    }
  }

  // Crew module: one pressurised deck for two to four, forward of the tanks, a few small windows.
  box(hull, k.white, 5.5, 4, 4, 3.5, 0, 0);
  box(hull, k.metal, 5.7, 4.15, 0.15, 3.5, 0, -2.05);
  for (const side of [1, -1]) {
    for (const x of [1.6, 2.5, 4.6]) box(hull, k.glass, 0.4, 0.06, 0.4, x, side * 2.01, 0.6);
    box(hull, k.dark, 1.0, 0.12, 1.4, 5.4, side * 2.04, -0.4); // hatch
  }
  box(hull, k.dark, 1.6, 1.6, 0.5, 2.0, 0, 2.25); // equipment bay on the roof
  rod(hull, k.metal, v(5, 0.8, 2), v(5, 0.8, 3.8), 0.05); // antenna mast
  const dish = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 6, 0, Math.PI * 2, 0, Math.PI / 3), k.white);
  dish.position.set(5, 0.8, 3.6);
  hull.add(dish);
  for (const [y, z] of [[2.1, 0], [-2.1, 0], [0, 2.1]]) rod(hull, k.metal, v(0.9, y, z - 1.5), v(0.9, y, z + 1.5), 0.03, 4); // handrails

  // Thruster booms out to the four bow quads and the four stern quads.
  for (const [x, quads] of [[11, TUG_LAYOUT.rcsQuads.slice(0, 4)], [-14, TUG_LAYOUT.rcsQuads.slice(4)]] as const) {
    for (const q of quads) {
      const r = Math.hypot(q.y, q.z), oy = q.y / r, oz = q.z / r;
      const tip = v(x, q.y - oy * 0.45, q.z - oz * 0.45);
      lattice(hull, k, v(x, oy * 1.2, oz * 1.2), tip, 0.4);
      rod(hull, k.metal, v(x - Math.sign(x) * 2.5, oy * 1.2, oz * 1.2), tip, 0.06); // brace back to the spine
      quad(hull, k, q.x, q.y, q.z, oy, oz);
    }
  }

  // Aft: reactor, shadow shield, thrust frame and a cluster of three small engines.
  const E = TUG_LAYOUT.engine.x;
  tube(hull, k.dark, -15, -12.6, 1.4, 1.2, 14); // reactor
  tube(hull, k.shield, -15.7, -15.2, 3.6, 3.6, 40);
  tube(hull, k.metal, -15.8, -15.1, 3.7, 3.7, 40); // shield rim
  tube(hull, k.dark, -16.8, -15.7, 1.0, 1.7, 12); // thrust frame
  const profile: THREE.Vector2[] = [];
  for (let n = 0; n <= 12; n++) {
    const s = n / 12;
    profile.push(new THREE.Vector2(0.22 + 0.73 * Math.pow(s, 0.6), s * 2.9));
  }
  const bellGeo = new THREE.LatheGeometry(profile, 24);
  for (let n = 0; n < 3; n++) {
    const a = Math.PI / 2 + (n * 2 * Math.PI) / 3;
    const y = 1.05 * Math.cos(a), z = 1.05 * Math.sin(a);
    tube(hull, k.dark, -17.3, -16.8, 0.32, 0.42, 10, y, z); // chamber
    const bell = new THREE.Mesh(bellGeo, k.bell);
    bell.rotation.z = Math.PI / 2; // opens aft
    bell.position.set(E + 2.9, y, z);
    hull.add(bell);
  }
  bake(hull);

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
