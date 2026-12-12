// Tranquility Base drawn (sim/apollo11.ts has the facts and the sources):
//
//  * The hardware, as photographed engineering: Eagle's descent stage (its
//    octagonal body in amber Kapton and black and silver blankets, four legs
//    with footpads, the bent surface probes on three of them, the ladder on
//    the forward leg with its blank plate, the porch, the lowered MESA, the
//    open SEQ bay, the descent engine's bell, the top deck scorched by the
//    ascent engine), the flag lying bleached white, the seismometer, the
//    retroreflector, the television camera on its tripod with its cable, and
//    what was thrown out before lift-off. No lettering anywhere. Built once,
//    merged per material (hullkit bake): two groups, the large pieces seen to
//    a few km, the small ones only from near by.
//
//  * The ground: a disc SITE_DISC m round DISC_CENTRE drawn at 1 m from the
//    physics' own ground (the 20 m lattice cannot show Little West), in the
//    terrain patch's own material (render/grounddetail.ts) so its colours and
//    detail are the patch's, with the blast zone's and the trodden ground's
//    albedo; the patch leaves a hole for it (GroundMaterial.hole). Its rim
//    eases into whatever patch is drawn round it (fit), so the two meet on a
//    circle. The boot prints are quads of the same ground lifted a centimetre,
//    shaded from the print texture.
//
// Frames: the hardware in the descent stage's local frame (x east, y north,
// z up; sim/apollo11.ts siteFrameOn), placed by main.ts with surface.ts
// pointFrame at the descent stage; the ground disc in its own frame at
// DISC_CENTRE, a child of the terrain patch.
import * as THREE from 'three/webgpu';
import {
  CRATERS, DISC_CENTRE, LM, OBJECTS, SITE_DISC, SOLE, blast, bootPrints, localIn, rotate, seat, siteLatLon, siteXY, trodden,
  type LocalFrame, type Pose, type Print, type SiteObject,
} from '../sim/apollo11';
import type { Ground } from '../sim/surface';
import type { PatchShape } from '../sim/worldground';
import { bake, bellMaterial, chamferBox, glass, revolve, rodMesh, surface } from './hullkit';
import { solarMat } from './structkit';
import { PRINT_TEX } from './grounddetail';

const D = Math.PI / 180;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// =====================================================================
// Materials (shared, made on first use)
// =====================================================================

interface Mats {
  kapton: THREE.Material;
  gold: THREE.Material;
  black: THREE.Material;
  silver: THREE.Material;
  soot: THREE.Material;
  alu: THREE.Material;
  dark: THREE.Material;
  steel: THREE.Material;
  bellOut: THREE.Material;
  bellIn: THREE.Material;
  cloth: THREE.Material;
  beta: THREE.Material;
  rubber: THREE.Material;
  solar: THREE.Material;
  cube: THREE.Material;
  lens: THREE.Material;
  cable: THREE.Material;
}
let mats: Mats | null = null;
/**
 * Foil and metal kept mostly diffuse (metalness well under 1): with nothing
 * round about to mirror, a fully metallic blanket renders black with one
 * glint (render/structkit.ts foilMat found the same).
 */
export function materials(): Mats {
  return (mats ??= {
    kapton: surface({ name: 'eagle-kapton', color: 0xb98a3a, detail: 'foil', roughness: 0.42, metalness: 0.35, grime: 0.25 }),
    gold: surface({ name: 'eagle-gold', color: 0xcfa552, detail: 'foil', roughness: 0.38, metalness: 0.35, grime: 0.3 }),
    black: surface({ name: 'eagle-black', color: 0x232220, detail: 'foil', roughness: 0.55, metalness: 0.2, grime: 0.2 }),
    silver: surface({ name: 'eagle-silver', color: 0xb9b8b3, detail: 'foil', roughness: 0.4, metalness: 0.3, grime: 0.35 }),
    soot: surface({ name: 'eagle-soot', color: 0x3a332c, detail: 'foil', roughness: 0.8, metalness: 0.1, grime: 0.6 }),
    alu: surface({ name: 'eagle-alu', color: 0xa9aaa8, detail: 'machinery', roughness: 0.45, metalness: 0.35, wear: 0.1, grime: 0.4 }),
    dark: surface({ name: 'eagle-dark', color: 0x3b3b3d, detail: 'machinery', roughness: 0.6, metalness: 0.25, grime: 0.3 }),
    steel: surface({ name: 'eagle-plate', color: 0xcfcdc8, detail: 'machinery', roughness: 0.22, metalness: 0.45, grime: 0.15, normalScale: 0.3 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    cloth: Object.assign(new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }), { name: 'flag-cloth' }),
    beta: surface({ name: 'beta-cloth', color: 0xd9d6ce, detail: 'plating', roughness: 0.85, metalness: 0, grime: 0.5, normalScale: 0.25 }),
    rubber: surface({ name: 'sole', color: 0x6e6f70, detail: 'machinery', roughness: 0.9, metalness: 0, grime: 0.6 }),
    solar: solarMat(),
    cube: glass('lrrr-cube'),
    lens: glass('tv-lens'),
    cable: Object.assign(new THREE.MeshStandardMaterial({ color: 0x8f8b82, roughness: 0.8, metalness: 0 }), { name: 'tv-cable' }),
  });
}

// =====================================================================
// Small helpers
// =====================================================================

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}
const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.01) =>
  add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
const rod = (g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 8) => {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
};

/** A flat polygon (counter-clockwise seen from +z) extruded from z0 to z1, flat shaded. */
function prism(pts: [number, number][], z0: number, z1: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false });
  g.translate(0, 0, z0);
  const n = g.index ? g.toNonIndexed() : g;
  n.computeVertexNormals();
  return n;
}

/** The descent stage's outline: axis faces at ±a across ±h, diagonal faces between (own frame). */
const BODY_A = LM.bodyAcross / 2, BODY_H = 1.3;
function outline(inset = 0): [number, number][] {
  const a = BODY_A - inset, h = BODY_H - inset * 0.4;
  return [[a, -h], [a, h], [h, a], [-h, a], [-a, h], [-a, -h], [-h, -a], [h, -a]];
}

/** Cloth or foil that drapes: a grid of nx x ny over (w x l), heights by `z(u, v)` (u along w, v along l), double sided. */
function sheet(w: number, l: number, nx: number, ny: number, z: (x: number, y: number) => number, x0 = 0, y0 = 0): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, l, nx, ny);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + w / 2 + x0, y = p.getY(i) + l / 2 + y0;
    p.setXYZ(i, x, y, z(x, y));
  }
  g.computeVertexNormals();
  return g;
}

// =====================================================================
// The descent stage
// =====================================================================

/**
 * Eagle's descent stage in its own frame: x along +Z (forward, the ladder),
 * y to its left (-Y), z up from the soles of the footpads. `groundOwn(x, y)`
 * is the ground's height in that frame (for the bent probes lying on it).
 */
export function buildDescentStage(groundOwn: (x: number, y: number) => number = () => 0): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'descent-stage';
  const zb = LM.bodyBottom, zt = LM.deck;
  // Body: a black lower band (the base heat shield's blankets), amber Kapton above, a silver rim at the deck.
  add(g, prism(outline(), zb, zb + 0.38), k.black);
  add(g, prism(outline(0.01), zb + 0.38, zt - 0.1), k.kapton);
  add(g, prism(outline(), zt - 0.1, zt), k.silver);
  // The bottom: black, with the engine's skirt.
  add(g, prism(outline(0.05), zb - 0.04, zb), k.black);
  // The blankets bulge a little between their seams: a few panels proud of each face.
  const o = outline();
  for (let f = 0; f < 8; f++) {
    const [x0, y0] = o[f], [x1, y1] = o[(f + 1) % 8];
    const len = Math.hypot(x1 - x0, y1 - y0), nx = (y1 - y0) / len, ny = -(x1 - x0) / len;
    const panels = len > 2 ? 3 : 2;
    for (let p = 0; p < panels; p++) {
      for (let r = 0; r < 2; r++) {
        const t = (p + 0.5) / panels, w = len / panels - 0.06;
        const cx = x0 + (x1 - x0) * t + nx * 0.025, cy = y0 + (y1 - y0) * t + ny * 0.025;
        const zc = zb + 0.38 + 0.03 + (r + 0.5) * ((zt - zb - 0.52) / 2);
        const m = box(g, (f + p + r) % 5 === 0 ? k.gold : k.kapton, w, 0.035, (zt - zb - 0.6) / 2, cx, cy, zc, 0.012);
        m.rotation.z = Math.atan2(ny, nx) - Math.PI / 2;
        m.rotation.x = ((f * 7 + p * 3 + r) % 5 - 2) * 0.012;
      }
    }
  }
  // Top deck, where the ascent stage stood: sooted by its engine, the four attach fittings, cut umbilicals, the blast's bare patches.
  add(g, prism(outline(0.12), zt, zt + 0.02), k.soot);
  add(g, new THREE.CircleGeometry(0.9, 24).translate(0, 0, zt + 0.025), k.black);
  for (const [x, y] of [[1.75, 0], [-1.75, 0], [0, 1.75], [0, -1.75]]) {
    box(g, k.dark, 0.26, 0.26, 0.16, x, y, zt + 0.08, 0.02);
    add(g, new THREE.CylinderGeometry(0.06, 0.07, 0.08, 10).rotateX(Math.PI / 2), k.alu, x, y, zt + 0.2);
  }
  for (const [a, b] of [[V(0.6, 0.5, zt + 0.02), V(0.75, 0.7, zt + 0.3)], [V(-0.4, 0.7, zt + 0.02), V(-0.55, 0.85, zt + 0.22)], [V(0.3, -0.8, zt + 0.02), V(0.42, -0.95, zt + 0.25)]]) rod(g, k.dark, a, b, 0.025, 6);
  // Torn insulation hanging from the deck edge (the ascent exhaust).
  for (const [f, t, drop] of [[1, 0.3, 0.5], [4, 0.6, 0.35], [6, 0.45, 0.6]] as const) {
    const [x0, y0] = o[f], [x1, y1] = o[(f + 1) % 8];
    const cx = x0 + (x1 - x0) * t, cy = y0 + (y1 - y0) * t;
    const flap = sheet(0.4, drop, 3, 4, (x, y) => 0.03 * Math.sin(y * 9 + x * 4));
    const m = add(g, flap, f % 2 ? k.gold : k.black);
    m.position.set(cx * 1.01, cy * 1.01, zt - drop);
    m.rotation.set(Math.PI / 2, 0, Math.atan2(cy, cx) + Math.PI / 2);
  }

  // The descent engine: bell from inside the body to its exit, gimbal ring and skirt.
  const zx = LM.nozzleExit, re = LM.nozzleDiameter / 2;
  const prof: [number, number][] = [];
  for (let i = 0; i <= 10; i++) {
    const s = i / 10;
    prof.push([-(zb + 0.05 - (zb + 0.05 - zx) * s), 0.42 + (re - 0.42) * Math.pow(s, 0.75)]);
  }
  const bell = new THREE.Group();
  bell.rotation.y = Math.PI / 2; // revolve's axis (+x) to -z: profile x is -height
  add(bell, revolve(prof, 32, true), k.bellIn, 0, 0, 0, true);
  add(bell, revolve(prof.map(([x, r]) => [x, r + 0.02] as [number, number]), 32), k.bellOut, 0, 0, 0, true);
  add(bell, revolve([[-zx - 0.03, re], [-zx - 0.03, re + 0.035], [-zx + 0.03, re + 0.035], [-zx + 0.03, re]], 32), k.dark);
  g.add(bell);
  add(g, new THREE.CylinderGeometry(0.75, 0.62, 0.12, 24).rotateX(Math.PI / 2), k.black, 0, 0, zb - 0.1);

  // Legs: primary strut from the outrigger at the top of an axis face to the footpad; two secondary struts to the
  // lower body; the deployment truss; the footpad; and, on -Z, +Y and -Y, the surface probe, bent and lying.
  const legs: { name: string; dir: THREE.Vector2; probe: boolean }[] = [
    { name: '+Z', dir: new THREE.Vector2(1, 0), probe: false },
    { name: '-Y', dir: new THREE.Vector2(0, 1), probe: true },
    { name: '-Z', dir: new THREE.Vector2(-1, 0), probe: true },
    { name: '+Y', dir: new THREE.Vector2(0, -1), probe: true },
  ];
  const padR = LM.padRadius, padD = LM.padDiameter;
  const padProf: [number, number][] = [[0.0, 0.0], [0.0, 0.3], [0.05, 0.4], [0.13, 0.455], [0.2, padD / 2], [0.23, padD / 2], [0.23, 0]];
  for (const leg of legs) {
    const d = leg.dir, p = new THREE.Vector2(-d.y, d.x);
    const at = (r: number, s: number, z: number) => V(d.x * r + p.x * s, d.y * r + p.y * s, z);
    const A = at(BODY_A + 0.18, 0, zt - 0.35), P = at(padR, 0, 0.28);
    // Outrigger.
    const ob = box(g, k.alu, 0.36, 0.42, 0.3, A.x, A.y, A.z + 0.05, 0.03);
    ob.rotation.z = Math.atan2(d.y, d.x);
    // Primary strut: the upper cylinder wrapped in gold foil, the bright inner one below it.
    const Mid = A.clone().lerp(P, 0.62);
    rod(g, k.gold, A, Mid, 0.095, 12);
    rod(g, k.alu, Mid.clone().lerp(A, 0.05), P, 0.07, 12);
    // Secondary struts to the lower corners of the axis face, and the deployment truss to its middle.
    const L = A.clone().lerp(P, 0.86);
    for (const s of [-1, 1]) {
      rod(g, k.gold, L, at(BODY_A, s * (BODY_H - 0.15), zb + 0.12), 0.05, 8);
      const T = A.clone().lerp(P, 0.42);
      rod(g, k.alu, T, at(BODY_A, s * 0.55, zb + 0.55), 0.03, 6);
    }
    // Footpad: a shallow dish, foil-covered, with its ball joint; dust on it.
    const pad = new THREE.Group();
    pad.rotation.y = -Math.PI / 2; // revolve's +x to +z
    add(pad, revolve(padProf, 28), k.silver, 0, 0, 0, true);
    pad.position.set(d.x * padR, d.y * padR, 0);
    g.add(pad);
    add(g, new THREE.SphereGeometry(0.09, 12, 8), k.alu, P.x, P.y, P.z);
    if (leg.probe) {
      // The probe hung 1.73 m below the pad; at touchdown it folded back and now lies bent, along the ground, outwards.
      const s0 = at(padR + 0.3, 0.12, 0.12);
      const pts = [s0];
      const steps = [[0.35, 0.02], [0.8, 0.05], [1.15, 0.12], [1.42, 0.22]] as const;
      for (const [r, side] of steps) {
        const x = d.x * (padR + 0.3 + r) + p.x * (0.12 + side), y = d.y * (padR + 0.3 + r) + p.y * (0.12 + side);
        pts.push(V(x, y, groundOwn(x, y) + 0.016));
      }
      for (let i = 0; i + 1 < pts.length; i++) rod(g, k.alu, pts[i], pts[i + 1], 0.016, 6);
      // Its switch at the end.
      add(g, new THREE.CylinderGeometry(0.035, 0.035, 0.08, 8), k.dark, pts[pts.length - 1].x, pts[pts.length - 1].y, pts[pts.length - 1].z + 0.02);
    }
  }

  // The ladder on the forward (+Z) strut: two rails, nine rungs, from the porch down to a good jump above the pad.
  {
    const A = V(BODY_A + 0.18, 0, zt - 0.35), P = V(padR, 0, 0.28);
    const dir = P.clone().sub(A).normalize();
    const outN = V(dir.z, 0, -dir.x).multiplyScalar(-1); // forward of the strut, square to it
    const top = A.clone().addScaledVector(outN, 0.16).addScaledVector(dir, -0.05), bot = A.clone().lerp(P, 0.8).addScaledVector(outN, 0.16);
    for (const s of [-0.24, 0.24]) rod(g, k.alu, top.clone().setY(s), bot.clone().setY(s), 0.02, 6);
    const rungs = 9;
    for (let i = 0; i < rungs; i++) {
      const q = top.clone().lerp(bot, (i + 0.5) / rungs);
      rod(g, k.alu, q.clone().setY(-0.24), q.clone().setY(0.24), 0.016, 6);
    }
    // The plate on the strut, behind the rungs, its cover gone: plain metal, no lettering.
    const plate = A.clone().lerp(P, 0.45).addScaledVector(outN, 0.1);
    const pl = box(g, k.steel, 0.012, 0.23, 0.19, plate.x, plate.y, plate.z, 0.003);
    pl.rotation.y = Math.atan2(-dir.x, -dir.z); // its face square to the strut, looking forward and up
    // Its mounting frame.
    for (const s of [-0.125, 0.125]) rod(g, k.alu, plate.clone().setY(s).addScaledVector(dir, -0.1), plate.clone().setY(s).addScaledVector(dir, 0.1), 0.008, 5);
    // The porch: a platform before the old hatch, with handrails.
    const pz = zt - 0.08;
    box(g, k.alu, 0.8, 0.95, 0.05, BODY_A + 0.38, 0, pz, 0.01);
    box(g, k.gold, 0.74, 0.9, 0.02, BODY_A + 0.38, 0, pz - 0.04, 0.005);
    for (const s of [-1, 1]) {
      const r0 = V(BODY_A + 0.05, s * 0.46, pz), r1 = V(BODY_A + 0.72, s * 0.46, pz);
      rod(g, k.alu, r0, r0.clone().setZ(pz + 0.55), 0.016, 6);
      rod(g, k.alu, r1, r1.clone().setZ(pz + 0.45), 0.016, 6);
      rod(g, k.alu, r0.clone().setZ(pz + 0.55), r1.clone().setZ(pz + 0.45), 0.016, 6);
    }
  }

  // MESA (quadrant 4: the face between +Z and +Y, own (+x, -y)): its bay open, the table let down on its hinge.
  {
    const n = new THREE.Vector2(1, -1).normalize(), along = new THREE.Vector2(1, 1).normalize();
    const c = new THREE.Vector2((BODY_A + BODY_H) / 2, -(BODY_A + BODY_H) / 2);
    const mesa = new THREE.Group();
    mesa.position.set(c.x, c.y, 0);
    mesa.rotation.z = Math.atan2(n.y, n.x); // its +x outwards
    g.add(mesa);
    // The empty bay: a dark recess in the face.
    box(mesa, k.dark, 0.06, 0.95, 1.15, 0.005, 0, zb + 1.0, 0.01);
    // The table: hinged at the bay's foot, lowered about 120 degrees, so it hangs out and down.
    const hinge = V(0.05, 0, zb + 0.42);
    const tray = new THREE.Group();
    tray.position.copy(hinge);
    tray.rotation.y = -60 * D; // 30 deg below level, outwards
    mesa.add(tray);
    box(tray, k.silver, 0.04, 0.98, 1.25, 0.03, 0, -0.62, 0.01);
    box(tray, k.alu, 0.18, 0.9, 0.04, 0.12, 0, -1.2, 0.01);
    for (const s of [-0.42, 0.42]) box(tray, k.alu, 0.18, 0.04, 1.15, 0.12, s, -0.6, 0.008);
    box(tray, k.alu, 0.16, 0.8, 0.03, 0.1, 0, -0.35, 0.008);
    box(tray, k.dark, 0.14, 0.3, 0.22, 0.12, 0.2, -0.85, 0.01); // the TV's empty bracket
    void along;
  }

  // SEQ bay (quadrant 2: between -Z and -Y, own (-x, +y)): empty, its door raised.
  {
    const n = new THREE.Vector2(-1, 1).normalize();
    const c = new THREE.Vector2(-(BODY_A + BODY_H) / 2, (BODY_A + BODY_H) / 2);
    const seq = new THREE.Group();
    seq.position.set(c.x, c.y, 0);
    seq.rotation.z = Math.atan2(n.y, n.x);
    g.add(seq);
    box(seq, k.dark, 0.08, 1.0, 0.95, 0.0, 0, zb + 0.95, 0.01);
    box(seq, k.alu, 0.04, 0.95, 0.04, 0.03, 0, zb + 0.6, 0.005);
    box(seq, k.alu, 0.04, 0.95, 0.04, 0.03, 0, zb + 1.05, 0.005);
    const door = new THREE.Group();
    door.position.set(0.05, 0, zb + 1.45);
    door.rotation.y = -2.0; // swung up past level
    seq.add(door);
    box(door, k.kapton, 0.04, 1.02, 0.98, 0.02, 0, -0.49, 0.01);
  }

  // Quadrant 3 (own -x, -y): the landing radar's antenna under the body.
  box(g, k.dark, 0.6, 0.5, 0.18, -1.15, -1.05, zb - 0.12, 0.02);
  box(g, k.silver, 0.55, 0.45, 0.02, -1.15, -1.05, zb - 0.22, 0.005);
  return g;
}

// =====================================================================
// The other hardware (each in its own frame: x along its heading, y to its left, z up from its contacts)
// =====================================================================

/** The flag lying on the ground: staff along +x from its foot, the crossbar at the top along +y, the cloth between. */
export function buildFlag(groundOwn: (x: number, y: number) => number = () => 0): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'flag';
  const staff = 2.35, bar = 1.52, hoist = 0.91;
  const on = (x: number, y: number, h: number) => V(x, y, groundOwn(x, y) + h);
  // The staff in two pieces (lower 1 in, upper a little less), lying; the crossbar at its head, the cloth's hem round it.
  for (let i = 0; i < 6; i++) {
    const x0 = (i / 6) * staff, x1 = ((i + 1) / 6) * staff, r = x1 < 1.2 ? 0.0127 : 0.0105;
    rod(g, k.alu, on(x0, 0, r), on(x1, 0, r), r, 8);
  }
  for (let i = 0; i < 4; i++) rod(g, k.alu, on(staff - 0.05, (i / 4) * bar, 0.009), on(staff - 0.05, ((i + 1) / 4) * bar, 0.009), 0.009, 6);
  // The cloth: 3 x 5 ft, lying in soft folds, never below the ground.
  const fold = (x: number, y: number) => 0.004 + 0.016 * Math.abs(Math.sin(y * 7.3 + 0.6 * Math.sin(x * 5))) * Math.min(1, (staff - 0.05 - x) * 3 + 0.2);
  const cl = sheet(hoist, bar - 0.04, 12, 20, (x, y) => groundOwn(x, y) + fold(x, y), staff - 0.05 - hoist, 0.03);
  add(g, cl, k.cloth, 0, 0, 0, true);
  // The hem sleeve round the crossbar and down the staff.
  for (let i = 0; i < 4; i++) rod(g, k.cloth, on(staff - 0.05, 0.03 + (i / 4) * (bar - 0.04), 0.014), on(staff - 0.05, 0.03 + ((i + 1) / 4) * (bar - 0.04), 0.014), 0.014, 6);
  for (let i = 0; i < 3; i++) rod(g, k.cloth, on(staff - 0.05 - (i / 3) * hoist, 0.0, 0.016), on(staff - 0.05 - ((i + 1) / 3) * hoist, 0, 0.016), 0.016, 6);
  return g;
}

/** The Passive Seismic Experiment Package: the instrument in its foil, two solar panels leaning in, its antenna. */
export function buildPSEP(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'psep';
  box(g, k.silver, 0.56, 0.56, 0.08, 0, 0, 0.04, 0.01);
  box(g, k.gold, 0.42, 0.36, 0.34, 0, 0, 0.25, 0.02);
  box(g, k.silver, 0.46, 0.4, 0.03, 0, 0, 0.435, 0.01);
  // The thermal skirt round the sensor.
  add(g, new THREE.CylinderGeometry(0.2, 0.32, 0.06, 16).rotateX(Math.PI / 2), k.silver, 0, 0.0, 0.03);
  // Solar panels: 1.866 x 0.328 m, 30 deg from the vertical, their tops 1.463 m apart, bottoms 1.793 m (ALSJ photogrammetry).
  for (const s of [-1, 1]) {
    const pan = new THREE.Group();
    pan.position.set(s * (1.793 + 1.463) / 4, 0, 0.3 + 0.142);
    pan.rotation.y = -s * 30 * D; // leaning in: tops closer than bottoms
    g.add(pan);
    box(pan, k.solar, 0.01, 1.866, 0.328, 0, 0, 0, 0.002);
    box(pan, k.alu, 0.02, 1.88, 0.02, 0, 0, 0.17, 0.003);
    box(pan, k.alu, 0.02, 1.88, 0.02, 0, 0, -0.17, 0.003);
    for (const y of [-0.6, 0.6]) rod(g, k.alu, V(s * 0.2, y * 0.3, 0.3), V(s * 0.8, y, 0.32), 0.008, 5);
    for (const y of [-0.85, 0.85]) rod(g, k.alu, V(s * 0.9, y, 0.28), V(s * 0.9, y, 0.0), 0.01, 5);
  }
  // The antenna mast and its small dish, turned towards the Earth (westward and high).
  const top = V(-0.05, 0.12, 0.85);
  rod(g, k.alu, V(-0.05, 0.12, 0.45), top, 0.012, 6);
  const dish = new THREE.Group();
  dish.position.copy(top);
  dish.rotation.y = Math.PI + 66 * D; // opening westward and up (own +x is east)
  g.add(dish);
  const dprof: [number, number][] = [[0, 0.0], [0.02, 0.06], [0.05, 0.11], [0.08, 0.15]];
  add(dish, revolve(dprof, 16), k.silver, 0, 0, 0, true);
  add(dish, revolve(dprof.map(([x, r]) => [x + 0.004, r] as [number, number]), 16, true), k.silver, 0, 0, 0, true);
  return g;
}

/** The Laser Ranging Retroreflector: a hundred fused-silica corner cubes in an aluminium panel, tilted to face the Earth. */
export function buildLRRR(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'lrrr';
  box(g, k.alu, 0.66, 0.66, 0.06, 0, 0, 0.03, 0.01);
  box(g, k.silver, 0.5, 0.5, 0.12, 0.02, 0, 0.12, 0.01);
  // The array: 46 cm square, tilted 23.5 deg from level towards the Earth (its own +x: west, as the site is 23.5 deg east).
  const arr = new THREE.Group();
  arr.position.set(0.0, 0, 0.36);
  arr.rotation.y = 23.5 * D;
  g.add(arr);
  box(arr, k.alu, 0.46, 0.46, 0.05, 0, 0, 0, 0.006);
  const cube = new THREE.CylinderGeometry(0.0185, 0.0185, 0.01, 10).rotateX(Math.PI / 2);
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) add(arr, cube.clone(), k.cube, -0.2025 + i * 0.045, -0.2025 + j * 0.045, 0.024);
  // Its rear leg and the side supports down to the pallet.
  // (The panel rises away from the Earth: its -x edge is the high one.)
  rod(g, k.alu, V(-0.2, 0, 0.44), V(-0.24, 0, 0.18), 0.015, 6);
  for (const s of [-0.22, 0.22]) rod(g, k.alu, V(-0.18, s, 0.42), V(-0.2, s, 0.18), 0.012, 6);
  for (const s of [-0.22, 0.22]) rod(g, k.alu, V(0.18, s, 0.27), V(0.2, s, 0.18), 0.012, 6);
  return g;
}

/** The black-and-white television camera on its tripod; its lens along +x. */
export function buildTV(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'tv';
  const head = V(0, 0, 1.12);
  for (const [x, y] of [[0.45, 0], [-0.225, 0.39], [-0.225, -0.39]]) {
    rod(g, k.alu, head, V(x * 0.55, y * 0.55, 0.45), 0.012, 6);
    rod(g, k.alu, V(x * 0.55, y * 0.55, 0.45), V(x, y, 0.015), 0.01, 6);
    add(g, new THREE.CylinderGeometry(0.03, 0.03, 0.015, 8).rotateX(Math.PI / 2), k.alu, x, y, 0.0075);
  }
  box(g, k.dark, 0.08, 0.08, 0.05, 0, 0, 1.12, 0.008);
  box(g, k.dark, 0.27, 0.165, 0.1, 0.0, 0, 1.2, 0.012);
  box(g, k.silver, 0.25, 0.15, 0.01, 0.0, 0, 1.255, 0.003);
  add(g, new THREE.CylinderGeometry(0.04, 0.04, 0.11, 14).rotateZ(Math.PI / 2), k.dark, 0.19, 0, 1.2);
  add(g, new THREE.CircleGeometry(0.032, 14).rotateY(Math.PI / 2), k.lens, 0.246, 0, 1.2);
  // The cable's plug at the back.
  add(g, new THREE.CylinderGeometry(0.015, 0.015, 0.05, 8).rotateZ(Math.PI / 2), k.dark, -0.16, 0, 1.18);
  return g;
}

/** A PLSS backpack lying on its back: 66 x 46 x 25 cm, white cover, its fittings. */
export function buildPLSS(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'plss';
  box(g, k.beta, 0.66, 0.46, 0.22, 0, 0, 0.11, 0.05);
  box(g, k.beta, 0.2, 0.42, 0.06, 0.25, 0, 0.25, 0.02);
  for (const y of [-0.12, -0.04, 0.04, 0.12]) add(g, new THREE.CylinderGeometry(0.018, 0.018, 0.05, 8), k.alu, 0.08, y, 0.235);
  box(g, k.dark, 0.08, 0.3, 0.03, -0.22, 0, 0.235, 0.008);
  for (const s of [-1, 1]) box(g, k.dark, 0.5, 0.03, 0.012, 0, s * 0.2, 0.226, 0.004);
  return g;
}

/** A lunar overshoe lying on its side: a grey ribbed sole, the white upper. */
export function buildOvershoe(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'overshoe';
  // On its side: the sole stands on edge along +y.
  box(g, k.rubber, 0.33, 0.035, 0.14, 0, 0.055, 0.07, 0.015);
  for (let i = 0; i < 9; i++) box(g, k.rubber, 0.012, 0.012, 0.13, -0.14 + i * 0.035, 0.078, 0.07, 0.003);
  box(g, k.beta, 0.3, 0.1, 0.13, 0.0, -0.015, 0.065, 0.04);
  box(g, k.beta, 0.14, 0.18, 0.12, -0.08, -0.1, 0.065, 0.04);
  return g;
}

/** A white jettison bag, squashed. */
export function buildBag(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'bag';
  const geo = chamferBox(0.5, 0.3, 0.16, 0.06);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const zz = z > 0 ? z * (0.75 + 0.25 * Math.cos(x * 9) * Math.cos(y * 7)) : z;
    p.setXYZ(i, x, y, zz + 0.08);
  }
  geo.computeVertexNormals();
  add(g, geo, k.beta);
  rod(g, k.dark, V(0.25, -0.05, 0.08), V(0.33, 0.04, 0.012), 0.005, 4);
  return g;
}

export function buildArmrest(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'armrest';
  box(g, k.dark, 0.3, 0.06, 0.05, 0, 0, 0.025, 0.012);
  box(g, k.alu, 0.06, 0.05, 0.08, -0.13, 0, 0.04, 0.008);
  return g;
}

export function buildPacket(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'packet';
  box(g, k.beta, 0.16, 0.1, 0.03, 0, 0, 0.015, 0.012);
  return g;
}

/** The stereo close-up camera, standing on its hood, its handle up. */
export function buildALSCC(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'alscc';
  box(g, k.dark, 0.26, 0.22, 0.08, 0, 0, 0.04, 0.01);
  box(g, k.silver, 0.22, 0.18, 0.24, 0, 0, 0.2, 0.02);
  rod(g, k.alu, V(0, 0, 0.32), V(0.02, 0, 0.95), 0.012, 6);
  rod(g, k.dark, V(-0.05, 0, 0.95), V(0.09, 0, 0.95), 0.016, 6);
  return g;
}

/** The solar wind experiment's staff: the sheet and its roller went home. */
export function buildSWCStaff(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'swc-staff';
  rod(g, k.alu, V(0, 0, -0.12), V(0, 0, 1.48), 0.012, 8);
  rod(g, k.alu, V(0, -0.16, 1.45), V(0, 0.16, 1.45), 0.008, 6);
  return g;
}

/** A crumpled scrap of blanket. */
export function buildScrap(seed: number): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'scrap';
  const geo = sheet(0.3, 0.2, 5, 4, (x, y) => 0.003 + 0.018 * Math.abs(Math.sin(x * 23 + seed) * Math.cos(y * 19 - seed)), -0.15, -0.1);
  add(g, geo, seed % 2 ? k.gold : k.black);
  return g;
}

/** The model for an object of the site, in its own frame. */
export function buildObject(obj: SiteObject, groundOwn: (x: number, y: number) => number = () => 0): THREE.Group {
  switch (obj.kind) {
    case 'descent-stage': return buildDescentStage(groundOwn);
    case 'flag': return buildFlag(groundOwn);
    case 'psep': return buildPSEP();
    case 'lrrr': return buildLRRR();
    case 'tv': return buildTV();
    case 'plss': return buildPLSS();
    case 'overshoe': return buildOvershoe();
    case 'bag': return buildBag();
    case 'armrest': return buildArmrest();
    case 'packet': return buildPacket();
    case 'alscc': return buildALSCC();
    case 'swc-staff': return buildSWCStaff();
    case 'scrap': return buildScrap(obj.x * 7 + obj.y);
  }
}

/** Put an object's model where its pose is (hardware frame). */
export function pose(o: THREE.Object3D, p: Pose): void {
  o.position.set(p.x, p.y, p.z);
  const yaw = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), (90 - p.heading) * D);
  const tilt = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), V(p.up[0], p.up[1], p.up[2]));
  o.quaternion.copy(tilt).multiply(yaw);
}

/** The ground's height in an object's own frame (as posed) at its own (x, y): for parts laid along the ground. */
export function groundOwnOf(p: Pose, groundZ: (x: number, y: number) => number): (x: number, y: number) => number {
  return (x, y) => {
    const [dx, dy] = rotate(p.heading, x, y);
    const gx = p.x + dx, gy = p.y + dy;
    // Height over the posed plane (the tilt is a few degrees at most: its own z is that height to a part in a thousand).
    const plane = p.z + (-p.up[0] / p.up[2]) * dx + (-p.up[1] / p.up[2]) * dy;
    return groundZ(gx, gy) - plane;
  };
}

/** The TV cable: from the MESA's foot to the camera, 30 m in loose loops on the ground (hardware frame). */
export function buildCable(groundZ: (x: number, y: number) => number, from: THREE.Vector3, to: { x: number; y: number }): THREE.Mesh {
  const k = materials();
  const pts: THREE.Vector3[] = [from.clone()];
  const start = { x: from.x + (to.x - from.x) * 0.04, y: from.y + (to.y - from.y) * 0.04 };
  const dx = to.x - start.x, dy = to.y - start.y, L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L;
  const n = 120;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    // Meanders, and a loop near the LM where it caught a boot.
    let off = 1.2 * Math.sin(t * Math.PI * 3.2) * Math.sin(t * Math.PI) + 0.5 * Math.sin(t * 23);
    let along = 0;
    if (t > 0.12 && t < 0.22) {
      const a = ((t - 0.12) / 0.1) * 2 * Math.PI;
      off += 0.6 * Math.sin(a);
      along = -0.6 * (1 - Math.cos(a)) / L;
    }
    const x = start.x + dx * (t + along) + nx * off * Math.sin(t * Math.PI), y = start.y + dy * (t + along) + ny * off * Math.sin(t * Math.PI);
    pts.push(V(x, y, groundZ(x, y) + 0.007));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 240, 0.006, 5, false), k.cable);
  m.name = 'tv-cable';
  m.userData.uv = 'keep';
  return m;
}

export interface Tranquility {
  /** The large pieces (hardware frame), merged per material. */
  large: THREE.Group;
  /** The small pieces, merged per material: drawn only from near by. */
  small: THREE.Group;
  /** Each object's pose, by id. */
  poses: Map<string, Pose>;
}

/** Build the site's hardware on its ground (sim/apollo11.ts siteFrameOn's groundZ). */
export function buildTranquility(groundZ: (x: number, y: number) => number): Tranquility {
  const job = tranquilityJob(groundZ);
  let s = job.next();
  while (!s.done) s = job.next();
  return s.value;
}

/** buildTranquility as a generator, a piece at a time (some 70 ms in all): spread it over frames. */
export function* tranquilityJob(groundZ: (x: number, y: number) => number): Generator<void, Tranquility, void> {
  const large = new THREE.Group(), small = new THREE.Group();
  large.name = 'tranquility-base';
  small.name = 'tranquility-small';
  const poses = new Map<string, Pose>();
  let lmPose: Pose | null = null;
  for (const obj of OBJECTS) {
    const p = seat(obj, groundZ, obj.kind === 'descent-stage' ? LM.padSink : 0);
    poses.set(obj.id, p);
    const m = buildObject(obj, groundOwnOf(p, groundZ));
    pose(m, p);
    (obj.small ? small : large).add(m);
    if (obj.kind === 'descent-stage') lmPose = p;
    yield;
  }
  // The cable, from the foot of the MESA table (own frame of the stage) to the TV tripod.
  if (lmPose) {
    const foot = V((BODY_A + BODY_H) / 2 + 0.75, -(BODY_A + BODY_H) / 2 - 0.75, 0.95);
    const holder = new THREE.Object3D();
    pose(holder, lmPose);
    holder.updateMatrixWorld();
    const from = foot.applyMatrix4(holder.matrixWorld);
    const tv = OBJECTS.find((o) => o.kind === 'tv')!;
    large.add(buildCable(groundZ, from, { x: tv.x - 0.15 * Math.sin(tv.heading * D), y: tv.y - 0.15 * Math.cos(tv.heading * D) }));
  }
  yield;
  bake(large, 1);
  yield;
  bake(small, 1);
  return { large, small, poses };
}

// =====================================================================
// The ground disc and the boot prints
// =====================================================================

export interface SiteGround {
  /** The ground disc (its own frame at DISC_CENTRE), drawn with the terrain patch's material; the prints are its child. */
  mesh: THREE.Mesh;
  prints: THREE.Mesh;
  /** Its frame. */
  frame: LocalFrame;
  /** Fit to a patch: its rim to the patch's drawn ground, its detail coordinates to the patch's detail frame. */
  fit(shape: PatchShape, detail: { lat: number; lon: number; period: number }, R: number): void;
}

/** Where the disc's rim begins to ease into the drawn patch, m from its centre. */
export const RIM_EASE = 88;
/** Ground spacing of the disc, m. */
export const DISC_STEP = 1;

/**
 * The ground disc and its prints, as a generator (the ground function is
 * asked for some 35,000 points: a few rows a frame). `ground` is the physics'
 * ground (with the craters).
 */
export function* siteGroundJob(ground: Ground, material: THREE.Material, rowsPerYield = 3): Generator<void, SiteGround, void> {
  const c = siteLatLon(DISC_CENTRE.x, DISC_CENTRE.y);
  const frame: LocalFrame = { lat: c.lat, lon: c.lon, r: ground(c.lat, c.lon) };
  const n = Math.ceil((SITE_DISC + 1.5) / DISC_STEP), W = 2 * n + 1;
  const index = new Int32Array(W * W).fill(-1);
  const lat: number[] = [], lon: number[] = [], gr: number[] = [], rr: number[] = [], sx: number[] = [], sy: number[] = [];
  const pos: number[] = [];
  for (let j = 0; j < W; j++) {
    for (let i = 0; i < W; i++) {
      const x = (i - n) * DISC_STEP, y = (j - n) * DISC_STEP;
      const r = Math.hypot(x, y);
      if (r > SITE_DISC + 1.5) continue;
      const s = { x: DISC_CENTRE.x + x, y: DISC_CENTRE.y + y };
      const ll = siteLatLon(s.x, s.y);
      const g = ground(ll.lat, ll.lon);
      index[j * W + i] = lat.length;
      lat.push(ll.lat); lon.push(ll.lon); gr.push(g); rr.push(r); sx.push(s.x); sy.push(s.y);
      pos.push(...localIn(frame, ll.lat, ll.lon, g));
    }
    if (j % rowsPerYield === rowsPerYield - 1) yield;
  }
  const count = lat.length;
  yield;
  const idx: number[] = [];
  for (let j = 0; j + 1 < W; j++) for (let i = 0; i + 1 < W; i++) {
    const a = index[j * W + i], b = index[j * W + i + 1], cc = index[(j + 1) * W + i], d = index[(j + 1) * W + i + 1];
    if (a < 0 || b < 0 || cc < 0 || d < 0) continue;
    idx.push(a, b, cc, d, cc, b);
  }
  // The ground's look: the blast zone's albedo and smoothing, the trodden ground darker.
  const prints = bootPrints();
  const grid = new Map<number, Print[]>();
  const key = (x: number, y: number) => (Math.floor(x) + 4096) * 8192 + Math.floor(y) + 4096;
  for (const p of prints) {
    const kk = key(p.x, p.y);
    let l = grid.get(kk);
    if (!l) grid.set(kk, (l = []));
    l.push(p);
  }
  const gnd = new Float32Array(count * 4);
  for (let v = 0; v < count; v++) {
    const near: Print[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const l = grid.get(key(sx[v] + dx, sy[v] + dy));
      if (l) near.push(...l);
    }
    const trod = near.length ? trodden(sx[v], sy[v], near) : 0;
    const b = blast(sx[v], sy[v]);
    gnd[4 * v] = b.albedo * (1 - 0.1 * Math.min(1, trod / 2));
    gnd[4 * v + 1] = 0;
    gnd[4 * v + 2] = b.smooth;
    gnd[4 * v + 3] = 2;
    if (v % 1500 === 1499) yield;
  }
  const uvs = new Float32Array(count * 2);
  for (let v = 0; v < count; v++) {
    uvs[2 * v] = (lon[v] + 180) / 360;
    uvs[2 * v + 1] = (lat[v] + 90) / 180;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('ground', new THREE.BufferAttribute(gnd, 4));
  geo.setAttribute('detail', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  yield;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'tranquility-ground';
  mesh.frustumCulled = false;
  yield;

  // The prints: a quad each, 1.2 cm over the ground (a little more for each later one, so overlapping prints never fight).
  const pp: number[] = [], pn: number[] = [], pu: number[] = [], pg: number[] = [], pll: number[] = [], pidx: number[] = [];
  const L = PRINT_TEX.length, Wd = PRINT_TEX.width;
  for (let i = 0; i < prints.length; i++) {
    if (i % 100 === 99) yield;
    const p = prints[i];
    const h = p.heading * D, ax = Math.sin(h), ay = Math.cos(h), lx = -Math.cos(h), ly = Math.sin(h);
    const lift = 0.012 + 0.0007 * (i % 12);
    const base = pp.length / 3;
    const head = ((((p.heading % 360) + 360) % 360) / 360) * 0.999;
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const ex = p.x + ax * (a - 0.5) * L + lx * (b - 0.5) * Wd, ey = p.y + ay * (a - 0.5) * L + ly * (b - 0.5) * Wd;
      const ll = siteLatLon(ex, ey), g = ground(ll.lat, ll.lon);
      const q = localIn(frame, ll.lat, ll.lon, g + lift);
      pp.push(...q);
      pll.push(ll.lat, ll.lon);
      pu.push((ll.lon + 180) / 360, (ll.lat + 90) / 180);
      pg.push(a, b, 0.6, 3 + head);
    }
    // The ground's normal under it, from its corners' heights.
    const P = (k: number) => V(pp[3 * (base + k)], pp[3 * (base + k) + 1], pp[3 * (base + k) + 2]);
    const nrm = P(1).sub(P(0)).cross(P(3).sub(P(0))).normalize();
    if (nrm.z < 0) nrm.negate();
    for (let k = 0; k < 4; k++) pn.push(nrm.x, nrm.y, nrm.z);
    // Wound counter-clockwise from above: (0,0) (1,0) (1,1) (0,1) run along then to the left.
    pidx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const pgeo = new THREE.BufferGeometry();
  pgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pp), 3));
  pgeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pn), 3));
  pgeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pu), 2));
  pgeo.setAttribute('ground', new THREE.BufferAttribute(new Float32Array(pg), 4));
  pgeo.setAttribute('detail', new THREE.BufferAttribute(new Float32Array((pp.length / 3) * 2), 2));
  pgeo.setIndex(new THREE.BufferAttribute(new Uint32Array(pidx), 1));
  pgeo.computeBoundingSphere();
  const printMesh = new THREE.Mesh(pgeo, material);
  printMesh.name = 'tranquility-prints';
  printMesh.frustumCulled = false;
  mesh.add(printMesh);
  yield;

  const latA = Float64Array.from(lat), lonA = Float64Array.from(lon), grA = Float64Array.from(gr), rA = Float64Array.from(rr);
  const pLL = Float64Array.from(pll);
  return {
    mesh, prints: printMesh, frame,
    fit(shape, df, R) {
      // The rim eases from the physics' ground into the patch as drawn (any level of it).
      const P = geo.getAttribute('position') as THREE.BufferAttribute;
      const arr = P.array as Float32Array;
      for (let v = 0; v < count; v++) {
        if (rA[v] <= RIM_EASE) continue;
        const drawn = shape.radiusAt(latA[v], lonA[v]);
        const t = Math.min(1, (rA[v] - RIM_EASE) / (SITE_DISC - RIM_EASE));
        const k = t * t * (3 - 2 * t);
        const g = Number.isFinite(drawn) ? grA[v] + (drawn - grA[v]) * k : grA[v];
        const q = localIn(frame, latA[v], lonA[v], g);
        arr[3 * v] = q[0]; arr[3 * v + 1] = q[1]; arr[3 * v + 2] = q[2];
      }
      P.needsUpdate = true;
      geo.computeVertexNormals();
      // Detail coordinates as the patch makes them (worldground.ts latticePatchJob): metres in the detail frame, less whole periods.
      const la = df.lat * D, lo = df.lon * D;
      const Ea = [-Math.sin(lo), Math.cos(lo), 0], Na = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
      const A = [Math.cos(la) * Math.cos(lo) * R, Math.cos(la) * Math.sin(lo) * R, Math.sin(la) * R];
      const cl0 = Math.cos(shape.lat * D);
      const C = [cl0 * Math.cos(shape.lon * D) * R - A[0], cl0 * Math.sin(shape.lon * D) * R - A[1], Math.sin(shape.lat * D) * R - A[2]];
      const off = [
        Math.round((C[0] * Ea[0] + C[1] * Ea[1] + C[2] * Ea[2]) / df.period) * df.period,
        Math.round((C[0] * Na[0] + C[1] * Na[1] + C[2] * Na[2]) / df.period) * df.period,
      ];
      const det = (la2: number, lo2: number, out: Float32Array, o: number) => {
        const c2 = Math.cos(la2 * D);
        const bx = c2 * Math.cos(lo2 * D) * R - A[0], by = c2 * Math.sin(lo2 * D) * R - A[1], bz = Math.sin(la2 * D) * R - A[2];
        out[o] = bx * Ea[0] + by * Ea[1] + bz * Ea[2] - off[0];
        out[o + 1] = bx * Na[0] + by * Na[1] + bz * Na[2] - off[1];
      };
      const dA = geo.getAttribute('detail') as THREE.BufferAttribute, dArr = dA.array as Float32Array;
      for (let v = 0; v < count; v++) det(latA[v], lonA[v], dArr, 2 * v);
      dA.needsUpdate = true;
      const pA = pgeo.getAttribute('detail') as THREE.BufferAttribute, pArr = pA.array as Float32Array;
      for (let v = 0; v < pLL.length / 2; v++) det(pLL[2 * v], pLL[2 * v + 1], pArr, 2 * v);
      pA.needsUpdate = true;
      // The globe uv, unwrapped about the patch's centre as the patch's are.
      const uc = (shape.lon + 180) / 360;
      const uA = geo.getAttribute('uv') as THREE.BufferAttribute, uArr = uA.array as Float32Array;
      for (let v = 0; v < count; v++) { const u = (lonA[v] + 180) / 360; uArr[2 * v] = u - Math.round(u - uc); }
      uA.needsUpdate = true;
    },
  };
}

/** Where the site's things are, for space.apollo.info: each object and crater with its offset and latitude, longitude. */
export function siteTable() {
  const rows = OBJECTS.map((o) => {
    const ll = siteLatLon(o.x, o.y);
    return { id: o.id, name: o.name, east: +o.x.toFixed(2), north: +o.y.toFixed(2), range: +Math.hypot(o.x, o.y).toFixed(1), lat: +ll.lat.toFixed(6), lon: +ll.lon.toFixed(6), source: o.source };
  });
  for (const c of CRATERS) {
    const ll = siteLatLon(c.x, c.y);
    rows.push({ id: c.name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, ''), name: `${c.name}, ${(2 * c.radius).toFixed(0)} m across, ${c.depth} m deep`, east: c.x, north: c.y, range: +Math.hypot(c.x, c.y).toFixed(1), lat: +ll.lat.toFixed(6), lon: +ll.lon.toFixed(6), source: 'ALSJ / traverse map (see sim/apollo11.ts)' });
  }
  return rows;
}

export { SOLE, siteXY };
