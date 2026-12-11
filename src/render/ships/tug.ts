// Asteroid tug: catches a small asteroid at its bow and pushes it home.
// Plain working hardware in the manner of render/carrier.ts: bare lattice
// truss, foil-wrapped water tanks, dull radiators, a shadow-shielded drive
// cluster aft, a small white crew module, heavy thruster quads on booms at both
// ends, and at the bow a ring of six grapple arms round a docking port.
// No livery, no markings. Informed by art/concepts/tug-a.png and tug-b.png.
//
// Local frame as for the Packet: +X forward (bow), +Y port, +Z up. The group
// is scaled by SCALE like buildPacket's, so children are in design units
// (metres / SCALE) and the group as a whole is in metres. Everything is laid
// out from sim/tug.ts TUG_LAYOUT, which is in metres; the exported constants
// below are the same points in design units.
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

// ---------- textures (made on first use, so importing this needs no DOM) ----------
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
  truss: THREE.CanvasTexture;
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
  crinkle.repeat.set(3, 2);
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
  panels.repeat.set(2, 2);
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
  fins.repeat.set(1, 6);
  kit = {
    truss,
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
function lattice(g: THREE.Object3D, k: Kit, a: THREE.Vector3, b: THREE.Vector3, w: number): THREE.Group {
  const beam = new THREE.Group();
  const d = b.clone().sub(a);
  const L = d.length();
  beam.position.copy(a).add(b).multiplyScalar(0.5);
  beam.quaternion.setFromUnitVectors(X, d.normalize());
  const map = k.truss.clone();
  map.repeat.set(Math.max(1, Math.round(L / w)), 1);
  map.needsUpdate = true;
  const face = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.6 });
  for (let n = 0; n < 4; n++) {
    const turn = new THREE.Group();
    turn.rotation.x = (n * Math.PI) / 2;
    const p = new THREE.Mesh(new THREE.PlaneGeometry(L, w), face);
    p.position.z = w / 2;
    turn.add(p);
    beam.add(turn);
  }
  // Longerons stay visible edge-on, where the alpha-tested faces vanish.
  for (const [sy, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    box(beam, k.metal, L, w * 0.07, w * 0.07, 0, (sy * w) / 2, (sz * w) / 2);
  }
  g.add(beam);
  return beam;
}

/** A heavy thruster quad, local +Z outboard: housing and five nozzles (fore, aft, both ways across, out). */
function quad(g: THREE.Object3D, k: Kit, x: number, y: number, z: number, outY: number, outZ: number): void {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  q.rotation.x = Math.atan2(outZ, outY) - Math.PI / 2;
  box(q, k.dark, 2.4, 2.4, 1.4, 0, 0, 0.5);
  box(q, k.metal, 2.0, 2.0, 0.3, 0, 0, 1.35);
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]]) {
    const n = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.22, 1.0, 12, 1, true), k.bell);
    n.position.set(dx * 1.6, dy * 1.6, 0.6 + dz * 1.2);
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
    const strap = new THREE.Mesh(new THREE.TorusGeometry(r * 1.01, 0.12, 6, 28), k.metal);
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

/** Arm angles (rad) for open = 0 (closed on the axis), 0.5 (reaching, ready) and 1 (folded wide and back, clear for docking). */
const SHOULDER = [-0.35, 0.65, 1.75];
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
 * Pose the grapple arms: 0 closed (pads together on the axis, as when clamped
 * to a small rock), 0.5 reaching forward ready to receive, 1 folded wide and
 * back, clear of the docking port. Pass the tug's group (or the grapple itself).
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
  const ringX = 61;
  // Hub, with the docking port at its nose.
  tube(g, k.dark, 54, 63, 3.8, 3.8, 16);
  tube(g, k.metal, 63, 65, 3.0, 2.6, 16);
  tube(g, k.white, 65, TUG_LAYOUT.port.pos.x, 2.2, 2.2, 20);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(2.0, 0.28, 8, 28), k.metal);
  collar.rotation.y = Math.PI / 2;
  collar.position.x = TUG_LAYOUT.port.pos.x;
  g.add(collar);
  // Ring frame: two hoops braced together, six spokes to the hub.
  for (const [x, r] of [[ringX, 0.55], [ringX - 3, 0.4]] as const) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(R, r, 8, 64), k.metal);
    hoop.rotation.y = Math.PI / 2;
    hoop.position.x = x;
    g.add(hoop);
  }
  for (let n = 0; n < 12; n++) {
    const a = (n * Math.PI) / 6, c = Math.cos(a), s = Math.sin(a);
    const b = (n + 1) * Math.PI / 6;
    rod(g, k.metal, new THREE.Vector3(ringX, R * c, R * s), new THREE.Vector3(ringX - 3, R * Math.cos(b), R * Math.sin(b)), 0.18);
    if (n % 2 === 0) {
      rod(g, k.dark, new THREE.Vector3(ringX - 1, 3.6 * c, 3.6 * s), new THREE.Vector3(ringX - 1, R * c, R * s), 0.35, 8);
      rod(g, k.metal, new THREE.Vector3(56, 3.6 * c, 3.6 * s), new THREE.Vector3(ringX - 3, R * c, R * s), 0.2);
    }
  }
  // Six arms, between the spokes. Each: shoulder on the ring, upper arm 8 m, elbow, forearm 7 m, clamp pad.
  const arms: Arm[] = [];
  for (let n = 0; n < 6; n++) {
    const az = (n * Math.PI) / 3 + Math.PI / 6;
    const root = new THREE.Group();
    root.position.set(ringX + 0.6, R * Math.cos(az), R * Math.sin(az));
    root.rotation.x = az; // local +Y points radially outward, +Z along the ring
    box(root, k.dark, 1.6, 1.4, 1.8, 0, 0, 0); // shoulder housing
    const shoulder = new THREE.Group();
    root.add(shoulder);
    box(shoulder, k.metal, 8, 0.9, 1.0, 4, 0, 0);
    rod(shoulder, k.bell, new THREE.Vector3(0.6, -0.7, 0.35), new THREE.Vector3(6, -0.55, 0.35), 0.16); // hydraulic ram
    const elbow = new THREE.Group();
    elbow.position.x = 8;
    shoulder.add(elbow);
    tube(elbow, k.dark, -0.5, 0.5, 0.7, 0.7, 10).rotation.set(Math.PI / 2, 0, 0); // elbow pin, across the arm
    box(elbow, k.metal, 7, 0.75, 0.85, 3.5, 0, 0);
    // Pad: a broad, slightly cupped plate with anchor teeth, facing along the forearm.
    const pad = new THREE.Group();
    pad.position.x = 7.2;
    box(pad, k.dark, 0.6, 2.6, 3.0, 0, 0, 0);
    box(pad, k.metal, 0.25, 2.2, 2.6, 0.4, 0, 0);
    for (const [py, pz] of [[0.8, 0.9], [-0.8, 0.9], [0.8, -0.9], [-0.8, -0.9]]) {
      const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.6, 6), k.bell);
      tooth.rotation.z = -Math.PI / 2;
      tooth.position.set(0.8, py, pz);
      pad.add(tooth);
    }
    elbow.add(pad);
    g.add(root);
    arms.push({ shoulder, elbow });
  }
  // Floodlights on the ring, for working a rock in its own shadow.
  for (let n = 0; n < 6; n++) {
    const a = (n * Math.PI) / 3;
    box(g, k.lamp, 0.4, 0.8, 0.8, ringX + 0.8, (R - 1.4) * Math.cos(a), (R - 1.4) * Math.sin(a));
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
  const v = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);

  // Spine: a 6 m lattice truss the length of the ship.
  lattice(m, k, v(-63), v(58), 6);

  // Water tanks: two rings of four, gold foil forward, silver aft.
  for (const [x, foil] of [[-8, k.gold], [-35, k.silver]] as const) {
    for (const [y, z] of [[6.8, 0], [-6.8, 0], [0, 6.8], [0, -6.8]]) {
      tank(m, k, foil, x, y, z, 3.6, 16);
      for (const dx of [-6, 6]) rod(m, k.metal, v(x + dx, Math.sign(y) * 3, Math.sign(z) * 3), v(x + dx, y * 0.55, z * 0.55), 0.25);
    }
    // Feed lines along the spine.
    tube(m, k.dark, x - 13, x + 13, 0.35, 0.35, 6, 2.2, 2.2);
  }

  // Radiators: a lattice pylon each side between the tank rings, carrying two long dull-red panels.
  for (const side of [1, -1]) {
    lattice(m, k, v(-21.5, side * 3, 0), v(-21.5, side * 13, 0), 2);
    lattice(m, k, v(-40, side * 13, 0), v(-3, side * 13, 0), 1.2);
    for (const [y0, y1] of [[13.6, 24.8], [25.6, 37]]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(37, y1 - y0, 0.25), k.radiator);
      p.position.set(-21.5, side * (y0 + y1) / 2, 0);
      m.add(p);
      box(m, k.dark, 37.4, 0.3, 0.4, -21.5, side * y1, 0); // edge spar
    }
  }

  // Crew module: three decks in a white box round the spine, forward of the tanks, a few small windows.
  box(m, k.white, 18, 10, 10, 17, 0, 0);
  box(m, k.metal, 18.4, 10.4, 0.4, 17, 0, -5.1);
  for (const side of [1, -1]) {
    for (const z of [-2.8, 0, 2.8]) {
      for (const x of [11, 14, 20, 23]) if ((x * 7 + z * 3 + side) % 5 > 1.2) box(m, k.glass, 0.7, 0.1, 0.7, x, side * 5.03, z);
    }
    box(m, k.dark, 2.2, 0.3, 2.2, 25, side * 5.1, -2.5); // hatch
  }
  box(m, k.dark, 4, 4, 1.2, 12, 0, 5.6); // airlock / equipment bay on the roof
  rod(m, k.metal, v(21, 2, 5), v(21, 2, 10), 0.12); // antenna mast
  const dish = new THREE.Mesh(new THREE.SphereGeometry(1.6, 16, 8, 0, Math.PI * 2, 0, Math.PI / 3), k.white);
  dish.position.set(21, 2, 9.2);
  m.add(dish);
  for (const x of [8.5, 25.5]) {
    for (const [y, z] of [[5.3, 0], [-5.3, 0], [0, 5.3]]) rod(m, k.metal, v(x, y, z - 4), v(x, y, z + 4), 0.06, 4); // handrails
  }

  // Bow: thruster booms out to the four forward quads.
  for (const [x, quads] of [[52, TUG_LAYOUT.rcsQuads.slice(0, 4)], [-58, TUG_LAYOUT.rcsQuads.slice(4)]] as const) {
    for (const q of quads) {
      const r = Math.hypot(q.y, q.z), oy = q.y / r, oz = q.z / r;
      const foot = v(x, oy * 4.2, oz * 4.2);
      const tip = v(x, q.y - oy * 1.2, q.z - oz * 1.2);
      lattice(m, k, foot, tip, 1.1);
      rod(m, k.metal, v(x - Math.sign(x) * 8, oy * 4.2, oz * 4.2), tip, 0.18); // brace back to the spine
      quad(m, k, q.x, q.y, q.z, oy, oz);
    }
  }

  m.add(buildGrapple(k));

  // Aft: shadow shield, reactor, thrust frame and three engines.
  const E = TUG_LAYOUT.engine.x;
  tube(m, k.dark, -62, -56, 4.5, 4.5, 16); // reactor
  const shield = new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 1.2, 48), k.shield);
  shield.rotation.z = -Math.PI / 2;
  shield.position.x = -62.6;
  m.add(shield);
  tube(m, k.metal, -63.4, -61.8, 13.3, 13.3, 48); // shield rim
  tube(m, k.dark, -70, -63.2, 4.0, 6.5, 12); // thrust frame
  const profile: THREE.Vector2[] = [];
  for (let n = 0; n <= 16; n++) {
    const s = n / 16;
    profile.push(new THREE.Vector2(0.9 + 2.8 * Math.pow(s, 0.6), s * 11));
  }
  const bellGeo = new THREE.LatheGeometry(profile, 32);
  for (let n = 0; n < 3; n++) {
    const a = Math.PI / 2 + (n * 2 * Math.PI) / 3;
    const y = 4.3 * Math.cos(a), z = 4.3 * Math.sin(a);
    tube(m, k.dark, -72, -70, 1.2, 1.6, 12, y, z); // turbopump / chamber
    const bell = new THREE.Mesh(bellGeo, k.bell);
    bell.rotation.z = Math.PI / 2; // opens aft
    bell.position.set(E + 11, y, z);
    m.add(bell);
  }

  // Drive plume, shown only while the main engine fires.
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(9, 70, 32, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x9fd4ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }),
  );
  plume.name = 'plume';
  plume.rotation.z = Math.PI / 2; // wide end at the nozzle exits, apex trailing aft (as the Packet's)
  plume.position.x = E - 35;
  plume.visible = false;
  m.add(plume);

  if (opts.grapple !== undefined) setGrapple(g, opts.grapple);
  return g;
}
