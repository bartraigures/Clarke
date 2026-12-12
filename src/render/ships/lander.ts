// Surface shuttle: a squat four-legged lander that works between a surface
// base and low orbit (ferry and set dressing for now). Plain working
// hardware: a foil-wrapped descent stage with four spherical tanks and four
// engine bells under it, a white pressurised crew and cargo module on top
// with a docking port at its crown, thruster quads round the shoulders, and
// four splayed legs on round feet. Informed by art/concepts/moonbase-b.png
// (the shuttle parked beside the base). No livery; a stencilled hazard band
// at the hatch, running lights and a beacon.
//
// Axes as for the Packet: +X is the THRUST AXIS and, landed, LOCAL UP (the
// engines fire towards -X, the docking port faces +X); +Y and +Z are the two
// level directions (Y "port", Z the side with the hatch and ladder). Like
// buildPacket the returned group is scaled by SCALE, so main.ts can treat
// both alike; the parts are laid out in metres inside it.
//
// The origin is the middle of the crew module's floor, LANDER.foot above
// the ground when standing on its legs.
//
// Surfaces come from render/hullkit.ts and are shared by every lander (and
// by the Packet's landing legs below); each lander is the same few merged
// meshes, built once and cloned.
import * as THREE from 'three/webgpu';
import { markNozzle } from './nozzles';
import { releaseGeometryAfterUpload } from '../release';
import { bake, bellMaterial, chamferBox, glass, glow, hazardMaterial, revolve, rodMesh, surface } from '../hullkit';

/** Metres per design unit (the same as the Packet's). */
export const SCALE = 2.5;

/** Shape figures, metres. */
export const LANDER = {
  /** Thrust axis and, standing, local up: ship +X. */
  thrustAxis: [1, 0, 0] as const,
  upAxis: [1, 0, 0] as const,
  /** From the origin back along -X to the soles of the feet. */
  foot: 11,
  /** Radius of the circle the feet stand on. */
  span: 10.5,
  /** Overall height, feet to the top of the docking port. */
  height: 28.4,
  /** Docking port face, from the origin along +X. */
  port: 17.4,
};

interface Kit {
  white: THREE.Material;
  foil: THREE.Material;
  tank: THREE.Material;
  grey: THREE.Material;
  dark: THREE.Material;
  dust: THREE.Material;
  bellOut: THREE.Material;
  bellIn: THREE.Material;
  glass: THREE.Material;
  lit: THREE.Material;
  lens: THREE.Material;
  amber: THREE.Material;
  red: THREE.Material;
  green: THREE.Material;
  hazard: THREE.Material;
}
let kit: Kit | null = null;
/** The shared materials (made on first use, so importing this module needs no GPU or DOM). */
function materials(): Kit {
  return (kit ??= {
    white: surface({ name: 'lander-white', color: 0xdcdad4, detail: 'plating', roughness: 0.55, metalness: 0.05, wear: 0.2, grime: 0.4 }),
    foil: surface({ name: 'lander-foil', color: 0xc9a24a, detail: 'foil', roughness: 0.3, metalness: 1, grime: 0.15 }),
    tank: surface({ name: 'lander-tank', color: 0xb9bcc0, detail: 'machinery', roughness: 0.3, metalness: 0.85, grime: 0.3 }),
    grey: surface({ name: 'lander-grey', color: 0x8e9196, detail: 'machinery', roughness: 0.45, metalness: 0.7, wear: 0.15, grime: 0.35 }),
    dark: surface({ name: 'lander-dark', color: 0x2f3033, detail: 'machinery', roughness: 0.6, metalness: 0.45, wear: 0.25, grime: 0.3 }),
    dust: surface({ name: 'lander-dust', color: 0x8f877c, detail: 'machinery', roughness: 0.9, metalness: 0.25, grime: 0.8 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    glass: glass('lander-glass'),
    lit: glow(0xd9b47a, 'lander-window-lit'),
    lens: glass('lander-lens'),
    amber: glow(0xffb347, 'lander-beacon'),
    red: glow(0xff3020, 'lander-light-port'),
    green: glow(0x30ff60, 'lander-light-stbd'),
    hazard: hazardMaterial(),
  });
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}
const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04) =>
  add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
const rod = (g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 8) => {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
};
/** Flat-shaded copy of a three.js shape (its own normals are smoothed round). */
function flat(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  return g;
}

/** A bell along -X from its throat at x0: heat-tinted outside, sooted inside, a lip ring. */
function bell(g: THREE.Object3D, k: Kit, x0: number, y: number, z: number, throat: number, exit: number, len: number, sides: number) {
  const prof: [number, number][] = [];
  for (let i = 0; i <= 8; i++) { const s = i / 8; prof.push([x0 - s * len, throat + (exit - throat) * Math.pow(s, 0.6)]); }
  add(g, revolve(prof, sides), k.bellIn, 0, y, z, true);
  add(g, revolve(prof.map(([x, r]) => [x, r + 0.03] as [number, number]), sides, true), k.bellOut, 0, y, z, true);
  const xe = x0 - len;
  add(g, revolve([[xe - 0.06, exit], [xe - 0.06, exit + 0.08], [xe + 0.06, exit + 0.08], [xe + 0.06, exit], [xe - 0.06, exit]], sides), k.grey, 0, y, z);
}

/** A thruster quad, local +Z outboard: housing, cap, four small bells (fore, aft, both ways round). */
function quad(g: THREE.Object3D, k: Kit, at: THREE.Vector3, out: THREE.Vector3) {
  const q = new THREE.Group();
  q.position.copy(at);
  q.quaternion.setFromUnitVectors(V(0, 0, 1), out);
  box(q, k.dark, 0.9, 0.9, 0.9, 0, 0, 0, 0.08);
  box(q, k.foil, 0.6, 0.6, 0.05, 0, 0, 0.46, 0.02);
  const prof: [number, number][] = [[-0.2, 0.1], [-0.07, 0.15], [0.06, 0.19], [0.2, 0.23]];
  const inner = revolve(prof, 10, true), outer = revolve(prof.map(([x, r]) => [x, r + 0.015] as [number, number]), 10);
  const lip = revolve([[0.18, 0.23], [0.18, 0.255], [0.2, 0.255], [0.2, 0.23]], 10);
  for (const d of [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0)]) {
    const n = new THREE.Group();
    n.position.copy(d).multiplyScalar(0.62);
    n.quaternion.setFromUnitVectors(V(1, 0, 0), d);
    add(n, outer, k.bellOut, 0, 0, 0, true);
    add(n, inner, k.bellIn, 0, 0, 0, true);
    add(n, lip, k.grey);
    markNozzle(n, 0.2, 0.6);
    q.add(n);
  }
  g.add(q);
}

let template: THREE.Group | null = null;

export function buildLander(): THREE.Group {
  template ??= releaseGeometryAfterUpload(makeLander()); // clones share its geometry: arrays let go once drawn (render/release.ts)
  return template.clone();
}

function makeLander(): THREE.Group {
  const k = materials();
  const outer = new THREE.Group();
  outer.scale.setScalar(SCALE);
  const g = new THREE.Group();
  g.scale.setScalar(1 / SCALE);
  outer.add(g);

  // ---- descent stage: an eight-sided foil-wrapped box, x -7 .. -1.5, with a frame at every corner
  const deck = add(g, flat(new THREE.CylinderGeometry(6.2, 6.2, 5.5, 8)), k.foil, -4.25);
  deck.rotation.z = -Math.PI / 2;
  deck.rotation.x = Math.PI / 8;
  for (const [x0, x1, r, mat] of [[-1.6, -1.2, 6.3, k.grey], [-7.3, -7.0, 6.3, k.dark], [-4.35, -4.15, 6.25, k.grey]] as const) {
    const ring = add(g, flat(new THREE.CylinderGeometry(r, r, x1 - x0, 8)), mat, (x0 + x1) / 2);
    ring.rotation.z = -Math.PI / 2;
    ring.rotation.x = Math.PI / 8;
  }
  // Corner posts of the octagon (corners at multiples of 45 degrees once turned by 22.5).
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const r = 6.2 + 0.02;
    rod(g, k.grey, V(-7.0, r * Math.cos(a), r * Math.sin(a)), V(-1.6, r * Math.cos(a), r * Math.sin(a)), 0.12, 6);
  }
  // Four spherical propellant tanks standing proud in the bays between the legs, each on a girth ring.
  for (let i = 0; i < 4; i++) {
    const a = (i + 0.5) * (Math.PI / 2);
    const c = V(-4.2, 5.3 * Math.cos(a), 5.3 * Math.sin(a));
    add(g, new THREE.SphereGeometry(2.3, 24, 14), k.tank, c.x, c.y, c.z);
    const girth = add(g, new THREE.TorusGeometry(2.32, 0.07, 6, 32), k.grey, c.x, c.y, c.z);
    girth.rotation.y = Math.PI / 2;
    // Feed line from the bottom of the tank to the engine bay.
    rod(g, k.grey, V(-6.2, c.y * 0.8, c.z * 0.8), V(-7.2, c.y * 0.35, c.z * 0.35), 0.1, 6);
  }
  // Four engines under the stage, each on a gimbal ring.
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const y = 2.0 * Math.cos(a), z = 2.0 * Math.sin(a);
    bell(g, k, -7.3, y, z, 0.45, 1.2, 1.9, 24);
    add(g, revolve([[-7.3, 0], [-7.3, 0.6], [-7.0, 0.5], [-7.0, 0]], 12), k.dark, 0, y, z); // chamber
    add(g, revolve([[-7.55, 0.5], [-7.55, 0.66], [-7.4, 0.66], [-7.4, 0.5], [-7.55, 0.5]], 16), k.grey, 0, y, z); // gimbal ring
  }

  // ---- crew and cargo module: white, x -1.2 .. 9, a cone to 13.5, the tunnel and port
  add(g, revolve([[-1.2, 0], [-1.2, 4.3], [-1.1, 4.4], [9, 4.4], [13.5, 2.0], [13.5, 0]], 40), k.white);
  add(g, revolve([[13.5, 0], [13.5, 1.7], [15.6, 1.7], [15.6, 0]], 24), k.grey); // tunnel
  add(g, revolve([[15.6, 0], [15.6, 2.1], [16.6, 2.1], [16.6, 0]], 24), k.dark); // docking collar
  add(g, revolve([[16.6, 1.6], [16.6, 1.9], [16.9, 1.9], [17.4, 1.6], [17.4, 1.2], [17.4, 0]], 24), k.grey); // guide ring and hatch face
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 + 0.3;
    const p = new THREE.Group();
    p.rotation.x = a;
    const petal = box(p, k.white, 0.6, 0.06, 0.55, 17.55, 0, 1.6, 0.015);
    petal.rotation.y = 0.45; // leaning in over the port
    g.add(p);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    box(g, k.grey, 0.2, 0.18, 0.18, 16.7, 2.05 * Math.cos(a), 2.05 * Math.sin(a), 0.03);
  }
  // Hull ribs.
  for (const x of [1.5, 5.5]) add(g, revolve([[x - 0.15, 4.4], [x - 0.15, 4.5], [x + 0.15, 4.5], [x + 0.15, 4.4]], 40), k.grey);
  // Windows on the hatch side (+Z): framed panes, two lit.
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.28;
    const w = new THREE.Group();
    w.position.set(7.2, 4.4 * Math.sin(a), 4.4 * Math.cos(a));
    w.rotation.x = -a;
    box(w, k.dark, 1.15, 1.05, 0.1, 0, 0, 0.0, 0.03);
    add(w, new THREE.PlaneGeometry(0.95, 0.85), i === 0 || i === 1 ? k.lit : k.glass, 0, 0, 0.055);
    g.add(w);
  }
  // Hatch, with a hazard band round it, a light over it, grab rails; the porch and a ladder down the +Z leg.
  {
    const h = new THREE.Group();
    h.position.set(0.6, 0, 4.4);
    box(h, k.dark, 2.5, 1.9, 0.12, 0, 0, 0.0, 0.03);
    box(h, k.hazard, 2.4, 1.8, 0.1, 0, 0, 0.02, 0.02);
    box(h, k.white, 2.2, 1.6, 0.2, 0, 0, 0.05, 0.05);
    box(h, k.grey, 0.12, 0.4, 0.06, 0.2, 0.55, 0.17, 0.02); // handle
    box(h, k.dark, 0.25, 0.4, 0.2, 1.45, 0, 0.1, 0.04); // lamp housing
    add(h, new THREE.PlaneGeometry(0.15, 0.3), k.lit, 1.45, 0, 0.21).rotation.y = 0;
    for (const y of [-1.15, 1.15]) {
      rod(h, k.grey, V(-0.9, y, 0.25), V(0.9, y, 0.25), 0.03, 6);
      for (const x of [-0.9, 0.9]) rod(h, k.grey, V(x, y, 0), V(x, y, 0.25), 0.025, 6);
    }
    g.add(h);
    // Porch: a grated platform on the deck top, rails round its outer edges.
    box(g, k.grey, 0.15, 2.4, 2.2, -1.1, 0, 5.4, 0.03);
    for (const y of [-1.2, 1.2]) {
      rod(g, k.grey, V(-1.05, y, 4.4), V(0.05, y, 6.45), 0.04, 6);
      rod(g, k.grey, V(-1.05, y, 6.45), V(0.05, y, 6.45), 0.04, 6);
      rod(g, k.grey, V(0.05, y, 4.4), V(0.05, y, 6.45), 0.04, 6);
    }
    rod(g, k.grey, V(0.05, -1.2, 6.45), V(0.05, 1.2, 6.45), 0.04, 6);
  }
  // Thruster quads at the shoulders.
  for (let i = 0; i < 4; i++) {
    const a = (i + 0.5) * (Math.PI / 2);
    quad(g, k, V(8.2, 4.6 * Math.cos(a), 4.6 * Math.sin(a)), V(0, Math.cos(a), Math.sin(a)));
  }
  // Antennae: a whip and a small dish on a boom; an amber beacon on the tunnel; running lights on the deck rim.
  rod(g, k.grey, V(11, 0, 3.2), V(14.5, 0, 4.8), 0.06, 6);
  {
    const boom = new THREE.Group();
    boom.position.set(11.5, -2.9, 0);
    rod(boom, k.grey, V(0, 0, 0), V(0, -1.4, 0), 0.06, 6);
    const dish = new THREE.Group();
    dish.position.set(0, -1.5, 0);
    dish.rotation.z = -0.6;
    const prof: [number, number][] = [];
    for (let i = 0; i <= 6; i++) { const r = (i / 6) * 0.55; prof.push([0.15 * (r / 0.55) ** 2, r]); }
    add(dish, revolve(prof, 18, true), k.white);
    add(dish, revolve(prof.map(([x, r]) => [x - 0.02, r] as [number, number]).reverse(), 18, true), k.grey);
    add(dish, revolve([[0.13, 0.55], [0.15, 0.55]], 18), k.grey); // rim
    rod(dish, k.grey, V(0, 0, 0), V(0.4, 0, 0), 0.02, 4);
    boom.add(dish);
    g.add(boom);
  }
  add(g, new THREE.SphereGeometry(0.25, 10, 6), k.amber, 13.6, 1.88, 0);
  box(g, k.dark, 0.3, 0.2, 0.3, 13.6, 1.72, 0, 0.03);
  for (const [y, mat] of [[6.45, k.red], [-6.45, k.green]] as const) {
    box(g, k.dark, 0.3, 0.2, 0.3, -1.4, y * 0.985, 0, 0.03);
    add(g, new THREE.SphereGeometry(0.12, 8, 6), mat, -1.4, y, 0);
  }
  // Floodlights under the module's rim, aimed down over the porch and the feet.
  for (const a of [Math.PI / 2, 0, Math.PI, -Math.PI / 2]) {
    const f = new THREE.Group();
    f.position.set(-0.9, 4.55 * Math.cos(a), 4.55 * Math.sin(a));
    f.rotation.x = a - Math.PI / 2;
    box(f, k.dark, 0.35, 0.35, 0.3, 0, 0, 0, 0.04);
    add(f, new THREE.PlaneGeometry(0.28, 0.28).rotateY(-Math.PI / 2), k.lens, -0.18, 0, 0);
    g.add(f);
  }

  // ---- legs: four, between the tanks' bays (on the Y and Z axes)
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const r = V(0, Math.cos(a), Math.sin(a));
    const at = (x: number, rad: number) => V(x, r.y * rad, r.z * rad);
    const foot = at(-LANDER.foot + 0.45, LANDER.span);
    const top = at(-2.2, 5.8);
    // Main strut: an upper tube, the absorber cylinder, and a bright piston where it slides.
    const d = foot.clone().sub(top);
    rod(g, k.grey, top, top.clone().addScaledVector(d, 0.3), 0.32, 10);
    rod(g, k.dark, top.clone().addScaledVector(d, 0.28), top.clone().addScaledVector(d, 0.7), 0.42, 10);
    rod(g, k.tank, top.clone().addScaledVector(d, 0.68), foot, 0.22, 10);
    rod(g, k.dark, top, top.clone().addScaledVector(d, 0.05), 0.45, 10); // trunnion
    rod(g, k.grey, at(-6.8, 5.6), foot.clone().addScaledVector(d, -0.08), 0.18, 8); // lower brace
    for (const side of [-1, 1]) {
      const t = V(0, -r.z, r.y).multiplyScalar(side * 3.2);
      rod(g, k.grey, at(-6.8, 5.4).add(t), at(-8.6, 8.4), 0.12, 6); // side braces
    }
    // Foot: a ball joint and a shallow dished pad, dusty.
    add(g, new THREE.SphereGeometry(0.3, 10, 8), k.dark, foot.x, foot.y, foot.z);
    const pad = new THREE.Group();
    pad.position.copy(at(-LANDER.foot, LANDER.span));
    add(pad, revolve([[0, 0], [0, 1.25], [0.12, 1.3], [0.32, 1.1], [0.42, 0.35], [0.42, 0]], 24), k.dust);
    for (let j = 0; j < 6; j++) {
      const b = (j * Math.PI) / 3;
      const rib = box(pad, k.dust, 0.3, 0.06, 0.75, 0.52, 0, 0, 0.01);
      rib.position.set(0.5, 0.65 * Math.cos(b), 0.65 * Math.sin(b));
      rib.rotation.x = b + Math.PI / 2;
    }
    g.add(pad);
    // Ladder down the +Z leg, from the porch to the foot.
    if (i === 1) {
      const p0 = V(-1.3, 0, 6.3), p1 = at(-LANDER.foot + 1.0, LANDER.span - 0.6);
      for (const s of [-0.35, 0.35]) rod(g, k.grey, p0.clone().setY(s), p1.clone().setY(s), 0.04, 6);
      const n = Math.round(p0.distanceTo(p1) / 0.35);
      for (let j = 1; j < n; j++) {
        const p = p0.clone().lerp(p1, j / n);
        rod(g, k.grey, p.clone().setY(-0.35), p.clone().setY(0.35), 0.025, 5);
      }
    }
  }

  bake(g, 1);

  // Plume, shown only while the engines fire (name matches the Packet's).
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(4, 16, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  plume.name = 'plume';
  plume.rotation.z = -Math.PI / 2; // apex up, widening downward
  plume.position.x = -9.2 - 8;
  plume.visible = false;
  g.add(plume);

  return outer;
}

// ---------------------------------------------------------------------
// Landing legs for the Packet (src/render/ships/packet.ts)
// ---------------------------------------------------------------------
//
// The Packet lands on her tail. Her drive bell's rim is 22.5 design units
// (56.25 m) aft of her origin and nothing else can take her weight, so she
// needs legs: four, hinged round the rim of her shield plate at 45 degrees
// between her thruster quads. Stowed they lie forward along the hull;
// deployed they swing out and aft, umbrella-fashion, until their feet are
// 23.4 units (58.5 m, sim/surface.ts PACKET_GEAR.foot) aft of her origin on a
// 6.4 unit (16 m, PACKET_GEAR.span) radius: 2.25 m below the bell's rim.
//
// buildLandingLegs() returns a group in the Packet's DESIGN UNITS: add it to
// the group buildPacket returns (which is scaled by SCALE). setLegDeploy(legs,
// 0..1) swings them; the feet fold flat against the legs when stowed and
// turn level as the legs come out.

const HINGE_X = -16.5, HINGE_R = 4.6, FOOT_X = -23.4, FOOT_R = 6.4;
const LEG_LEN = Math.hypot(FOOT_X - HINGE_X, FOOT_R - HINGE_R);
const LEG_OPEN = Math.PI - Math.atan2(FOOT_R - HINGE_R, HINGE_X - FOOT_X);

export function buildLandingLegs(): THREE.Group {
  const k = materials();
  const legs = new THREE.Group();
  legs.name = 'landing-legs';
  const L = LEG_LEN;
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const r = V(0, Math.cos(a), Math.sin(a));
    const pivot = new THREE.Group();
    pivot.position.set(HINGE_X, r.y * HINGE_R, r.z * HINGE_R);
    pivot.userData.axis = V(1, 0, 0).cross(r).normalize();
    // In the pivot's frame the leg lies along +X, the hull's outward radial is r (unchanged by the swing).
    const beam = new THREE.Group();
    const across = V(1, 0, 0).cross(r).normalize(); // the hinge axis
    beam.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(1, 0, 0), r, across));
    // Knuckle round the hinge pin, the main beam, the absorber and its bright piston, a hydraulic line
    // (two materials a leg and one a foot, to keep the draw calls as they were).
    beam.add(rodMesh(k.grey, V(0, 0, -0.3), V(0, 0, 0.3), 0.3, 12));
    box(beam, k.grey, L * 0.55, 0.5, 0.42, L * 0.3, 0, 0, 0.07);
    beam.add(rodMesh(k.grey, V(L * 0.5, 0, 0), V(L * 0.82, 0, 0), 0.3, 12));
    beam.add(rodMesh(k.tank, V(L * 0.8, 0, 0), V(L - 0.2, 0, 0), 0.15, 10));
    box(beam, k.grey, 0.3, 0.62, 0.5, L * 0.52, 0, 0, 0.05); // absorber clamp
    beam.add(rodMesh(k.grey, V(0.5, 0.29, 0.12), V(L * 0.78, 0.29, 0.12), 0.035, 5));
    pivot.add(beam);
    // The foot: ball joint, dished pad with ribs, dusty.
    const foot = new THREE.Group();
    foot.position.x = L;
    const fm = new THREE.Group(); // the sole is the foot's x = 0 plane, facing -X; the pad stands on it
    add(fm, new THREE.SphereGeometry(0.22, 10, 8), k.dust, 0.3, 0, 0);
    add(fm, revolve([[0, 0], [0, 0.95], [0.08, 1.0], [0.24, 0.85], [0.32, 0.3], [0.32, 0]], 20), k.dust);
    for (let j = 0; j < 6; j++) {
      const b = (j * Math.PI) / 3;
      const rib = box(fm, k.dust, 0.22, 0.05, 0.55, 0.24, 0.5 * Math.cos(b), 0.5 * Math.sin(b), 0.01);
      rib.rotation.x = b + Math.PI / 2;
    }
    foot.add(fm);
    pivot.add(foot);
    pivot.userData.foot = foot;
    // Stowed, the pad folds flat against the outside of the leg, its sole towards the hull.
    pivot.userData.flush = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), r);
    bake(beam, SCALE);
    bake(fm, SCALE);
    legs.add(pivot);
  }
  setLegDeploy(legs, 0);
  return legs;
}

const qa = new THREE.Quaternion();
/** Swing the legs: 0 stowed along the hull, 1 standing. Feet come level (square to the ship's axis) as the legs open. */
export function setLegDeploy(legs: THREE.Object3D, deploy: number): void {
  const d = Math.min(1, Math.max(0, deploy));
  const s = Math.min(1, d / 0.6);
  const level = s * s * (3 - 2 * s);
  for (const pivot of legs.children) {
    pivot.quaternion.setFromAxisAngle(pivot.userData.axis as THREE.Vector3, d * LEG_OPEN);
    const foot = pivot.userData.foot as THREE.Object3D;
    qa.copy(pivot.quaternion).invert();
    foot.quaternion.copy(pivot.userData.flush as THREE.Quaternion).slerp(qa, level);
  }
}
