// The Lunar Roving Vehicle (Apollo 15, 16, 17) as it stands parked at the
// sites today: photographed engineering, no lettering, dusty. Same build as
// render/apollo11.ts: hullkit materials (foil, machinery, plating) kept
// mostly diffuse, parts built from boxes, rods and revolved profiles, then
// merged per material (bake), so the whole rover is a handful of draw calls.
//
// FIGURES (LRV Operations Handbook, LS006-002-2H, 1971; Boeing LRV fact sheet)
//   Length 3.10 m (10 ft 2 in); wheelbase 2.29 m (7.5 ft); tread 1.83 m (6 ft);
//   height 1.14 m to the top of the seats and console (antennas higher);
//   ground clearance 0.36 m (14 in) laden. Wheels 81.8 cm (32.2 in) across,
//   23 cm (9 in) wide: zinc-coated woven piano-wire mesh, titanium chevron
//   treads over half the contact area, a spun-aluminium hub disc, each wheel
//   driven by its own motor in the hub (harmonic drive). Fibreglass fenders
//   over each wheel. Three-part aluminium tube chassis; two folding tube-frame
//   seats with nylon webbing, footrests, a T-handle hand controller between
//   them, the control and display console in front; forward: the batteries
//   and electronics under white thermal blankets and dust covers with their
//   radiator mirrors, the LCRU (communications relay unit) at the front, its
//   umbrella high-gain dish (0.91 m) on a mast and the helical low-gain
//   antenna, the GCTA television camera on its own mast; aft: the tool and
//   sample pallet.
//
// FRAME
//   As every object of a site (sim/apollo11.ts SiteObject): own x forward
//   (along its heading), own y to its left, z up from the bottoms of the
//   wheels (z = 0 is the ground under them). LRV_CONTACTS are the four wheel
//   contact points for `seat`.
import * as THREE from 'three/webgpu';
import { bake, chamferBox, glass, revolve, rodMesh, surface } from './hullkit';

const D = Math.PI / 180;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** The LRV's figures, m. */
export const LRV = {
  length: 3.1,
  wheelbase: 2.29,
  track: 1.83,
  height: 1.14,
  clearance: 0.36,
  wheelDiameter: 0.818,
  wheelWidth: 0.23,
  /** High-gain antenna dish diameter (36 in). */
  hgaDiameter: 0.91,
  /** Mass empty on the Moon's surface, kg (210 kg; 490 kg payload). */
  mass: 210,
} as const;

const WR = LRV.wheelDiameter / 2;
const HX = LRV.wheelbase / 2, HY = LRV.track / 2;

/** The four wheel contact points in the rover's own frame (front left, front right, rear right, rear left). */
export const LRV_CONTACTS: [number, number][] = [[HX, HY], [HX, -HY], [-HX, -HY], [-HX, HY]];

/** Options: how the rover was left. */
export interface LrvOptions {
  /** Front wheels' steer, deg (positive: turning left). The rear steered the other way. Parked: about straight. */
  steer?: number;
  /** High-gain dish pointing: azimuth from the rover's forward (deg, positive to its left) and elevation (deg). Default straight up-ish. */
  hgaAzimuth?: number;
  hgaElevation?: number;
  /** TV camera pointing: pan from forward (deg, to its left) and tilt (deg, up). */
  tvPan?: number;
  tvTilt?: number;
  /** 0..1 how dusty (grime on every surface): the crews' rovers came home grey. */
  dust?: number;
}

// =====================================================================
// Materials (made on first use, one set per dust level)
// =====================================================================

interface Mats {
  frame: THREE.Material;
  hub: THREE.Material;
  dark: THREE.Material;
  blanket: THREE.Material;
  mirror: THREE.Material;
  fender: THREE.Material;
  mesh: THREE.Material;
  chevron: THREE.Material;
  webbing: THREE.Material;
  hga: THREE.Material;
  gold: THREE.Material;
  lens: THREE.Material;
  camera: THREE.Material;
}
const cache = new Map<number, Mats>();
/** Materials for a dust level (rounded to tenths so the merged meshes share them). */
export function lrvMaterials(dust = 0.6): Mats {
  const d = Math.round(Math.min(1, Math.max(0, dust)) * 10) / 10;
  let m = cache.get(d);
  if (m) return m;
  const g = (base: number) => Math.min(1, base + 0.45 * d);
  m = {
    frame: surface({ name: `lrv-frame-${d}`, color: 0xb4b5b2, detail: 'machinery', roughness: 0.5, metalness: 0.3, wear: 0.1, grime: g(0.3) }),
    hub: surface({ name: `lrv-hub-${d}`, color: 0xa3a4a2, detail: 'machinery', roughness: 0.5, metalness: 0.3, grime: g(0.45), side: THREE.DoubleSide }),
    dark: surface({ name: `lrv-dark-${d}`, color: 0x3e3e3f, detail: 'machinery', roughness: 0.65, metalness: 0.2, grime: g(0.25) }),
    blanket: surface({ name: `lrv-blanket-${d}`, color: 0xd8d6cf, detail: 'plating', roughness: 0.82, metalness: 0, grime: g(0.35), normalScale: 0.25 }),
    mirror: surface({ name: `lrv-mirror-${d}`, color: 0xc9cbcc, detail: 'machinery', roughness: 0.25, metalness: 0.4, grime: g(0.4), normalScale: 0.2 }),
    fender: surface({ name: `lrv-fender-${d}`, color: 0xa7a29a, detail: 'plating', roughness: 0.7, metalness: 0, grime: g(0.4), normalScale: 0.2, side: THREE.DoubleSide }),
    mesh: surface({ name: `lrv-wire-${d}`, color: 0x8a8984, detail: 'foil', roughness: 0.75, metalness: 0.25, grime: g(0.45), normalScale: 0.6, side: THREE.DoubleSide }),
    chevron: surface({ name: `lrv-chevron-${d}`, color: 0x9d9d99, detail: 'machinery', roughness: 0.55, metalness: 0.35, grime: g(0.5) }),
    webbing: surface({ name: `lrv-webbing-${d}`, color: 0x8e9298, detail: 'plating', roughness: 0.9, metalness: 0, grime: g(0.4), normalScale: 0.3, side: THREE.DoubleSide }),
    hga: surface({ name: `lrv-hga-${d}`, color: 0xc7c4bc, detail: 'foil', roughness: 0.6, metalness: 0.25, grime: g(0.2), side: THREE.DoubleSide }),
    gold: surface({ name: `lrv-gold-${d}`, color: 0xc49a4c, detail: 'foil', roughness: 0.42, metalness: 0.35, grime: g(0.3) }),
    lens: glass('lrv-lens'),
    camera: surface({ name: `lrv-camera-${d}`, color: 0xdcdad4, detail: 'plating', roughness: 0.6, metalness: 0.05, grime: g(0.3), normalScale: 0.2 }),
  };
  cache.set(d, m);
  return m;
}

// =====================================================================
// Helpers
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
const rod = (g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6) => {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
};

// =====================================================================
// A wheel: wire-mesh tyre, chevrons, hub disc and motor (axis along own y)
// =====================================================================

/** One wheel, its axle along y, centred at the origin; `outward` +1 on the left side, -1 on the right. */
export function buildWheel(k: Mats, outward: 1 | -1): THREE.Group {
  const g = new THREE.Group();
  g.name = 'lrv-wheel';
  const w = LRV.wheelWidth / 2;
  // The mesh tyre: crowned, open (the mesh is seen through to the bump stop frame inside), double sided.
  const prof: [number, number][] = [];
  for (let i = 0; i <= 6; i++) {
    const s = -1 + (2 * i) / 6;
    prof.push([s * w, WR - 0.012 - 0.014 * s * s]);
  }
  const tyre = new THREE.Group();
  tyre.rotation.z = Math.PI / 2; // revolve's axis +x to +y
  add(tyre, revolve(prof, 28), k.mesh, 0, 0, 0, true);
  // The inner bump-stop frame: a smaller, darker ring seen through the mesh.
  add(tyre, revolve([[-w * 0.6, WR * 0.62], [w * 0.6, WR * 0.62]], 16), k.hub, 0, 0, 0, true);
  // Rims where the mesh meets the hub's flanges.
  for (const s of [-1, 1]) add(tyre, revolve([[s * w, WR - 0.03], [s * w, WR * 0.55]], 20), k.hub, 0, 0, 0, true);
  g.add(tyre);
  // Chevron treads: titanium strips, a V across the tread, 16 round the wheel (drawn as two strips each).
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    for (const s of [-1, 1]) {
      const strip = box(g, k.chevron, 0.03, w * 1.05, 0.006, 0, 0, 0, 0.002);
      strip.position.set(Math.cos(a) * (WR - 0.012) + Math.sin(a) * s * 0.015, s * w * 0.48, Math.sin(a) * (WR - 0.012) - Math.cos(a) * s * 0.015);
      strip.rotation.set(0, Math.PI / 2 - a, 0);
      strip.rotateZ(s * 22 * D); // the two strips of a chevron make a V across the tread
    }
  }
  // The outer hub disc (spun aluminium, dished) and the drive motor inboard.
  const hub = new THREE.Group();
  hub.rotation.z = Math.PI / 2;
  add(hub, revolve([[outward * w * 0.7, 0.001], [outward * w * 0.95, 0.12], [outward * w * 0.75, WR * 0.56]], 20), k.hub, 0, 0, 0, true);
  add(hub, revolve([[-outward * 0.02, 0.13], [-outward * 0.2, 0.13]], 14), k.hub, 0, 0, 0, true);
  add(hub, revolve([[-outward * 0.2, 0.13], [-outward * 0.2, 0.001]], 14), k.hub, 0, 0, 0, true);
  g.add(hub);
  return g;
}

/** A fender over a wheel: fibreglass, a quarter-plus arc each over the front and rear halves (the crews' famous repairs aside). */
function fender(k: Mats, g: THREE.Object3D, x: number, y: number): void {
  const r = WR + 0.04, wide = LRV.wheelWidth + 0.08;
  // Cylinder segment, axis along y: from 20 deg above horizontal at the front, over the top, to 20 deg at the back.
  const geo = new THREE.CylinderGeometry(r, r, wide, 14, 1, true, -70 * D, 140 * D);
  // CylinderGeometry's axis is y (the axle) and theta = 0 is +z: the arc runs over the top, front to back.
  add(g, geo, k.fender, x, y, WR);
  // The fender's stay to the chassis.
  rod(g, k.frame, V(x, y - Math.sign(y) * wide / 2, WR + r * 0.95), V(x, Math.sign(y) * 0.56, 0.55), 0.01, 5);
}

// =====================================================================
// The rover
// =====================================================================

/** The parked rover in its own frame (x forward, y left, z up from the wheels' bottoms), merged per material. */
export function buildLRV(opts: LrvOptions = {}): THREE.Group {
  const k = lrvMaterials(opts.dust ?? 0.6);
  const g = new THREE.Group();
  g.name = 'lrv';
  const steer = (opts.steer ?? 0) * D;

  // ---- Chassis: two side rails and cross members, front to back, at about the clearance height.
  const zc = LRV.clearance + 0.05, halfW = 0.56, front = 1.42, back = -1.36;
  for (const s of [-1, 1]) {
    rod(g, k.frame, V(back, s * halfW, zc), V(front, s * halfW, zc), 0.025, 8);
    rod(g, k.frame, V(back + 0.1, s * halfW, zc + 0.1), V(front - 0.15, s * halfW, zc + 0.1), 0.016, 6);
  }
  for (const x of [back, -0.95, -0.45, 0.3, 0.9, front]) rod(g, k.frame, V(x, -halfW, zc), V(x, halfW, zc), 0.018, 6);
  // The centre chassis floor (a ribbed aluminium panel) the seats and footrests stand on.
  box(g, k.frame, 1.2, 2 * halfW - 0.04, 0.02, -0.25, 0, zc + 0.03, 0.005);
  for (let i = 0; i < 6; i++) box(g, k.frame, 1.18, 0.012, 0.015, -0.25, -0.45 + i * 0.18, zc + 0.045, 0.003);

  // ---- Suspension: upper and lower arms to each wheel, the steering on front and rear; the wheels; the fenders.
  for (const [wx, wy] of LRV_CONTACTS) {
    const s = Math.sign(wy) as 1 | -1, fwd = Math.sign(wx);
    const hubIn = V(wx, wy - s * 0.2, WR);
    for (const [dz, r] of [[0.1, 0.018], [-0.06, 0.022]] as const) {
      for (const dx of [-0.18, 0.18]) rod(g, k.frame, V(wx + dx, s * halfW, zc + dz + 0.04), hubIn.clone().setZ(WR + dz), r, 6);
    }
    // Damper.
    rod(g, k.dark, V(wx - fwd * 0.25, s * (halfW - 0.02), zc + 0.2), hubIn.clone().setZ(WR + 0.12), 0.025, 8);
    const wheel = buildWheel(k, s);
    wheel.position.set(wx, wy, WR);
    // Steer: the front pair one way, the rear pair the other (double Ackermann), about the vertical.
    wheel.rotation.z = fwd > 0 ? steer : -steer;
    g.add(wheel);
    fender(k, g, wx, wy);
  }
  // Steering linkage bars, front and rear.
  for (const x of [HX - 0.25, -HX + 0.25]) rod(g, k.dark, V(x, -halfW + 0.05, zc + 0.02), V(x, halfW - 0.05, zc + 0.02), 0.012, 5);

  // ---- The two seats: tube frames with webbing, side by side, and their footrests; the seat belts (webbing straps).
  const seatX = -0.3;
  for (const s of [-1, 1]) {
    const y = s * 0.3, w = 0.25;
    // Seat pan: tube rectangle and webbing.
    const z0 = zc + 0.22;
    for (const yy of [y - w, y + w]) {
      rod(g, k.frame, V(seatX - 0.25, yy, z0), V(seatX + 0.2, yy, z0 + 0.04), 0.013, 6);
      // Back: rising and leaning back.
      rod(g, k.frame, V(seatX - 0.25, yy, z0), V(seatX - 0.38, yy, z0 + 0.5), 0.013, 6);
      // Legs to the floor.
      rod(g, k.frame, V(seatX + 0.18, yy, z0 + 0.04), V(seatX + 0.15, yy, zc + 0.04), 0.012, 5);
      rod(g, k.frame, V(seatX - 0.24, yy, z0), V(seatX - 0.22, yy, zc + 0.04), 0.012, 5);
    }
    rod(g, k.frame, V(seatX - 0.38, y - w, z0 + 0.5), V(seatX - 0.38, y + w, z0 + 0.5), 0.013, 6);
    rod(g, k.frame, V(seatX + 0.2, y - w, z0 + 0.04), V(seatX + 0.2, y + w, z0 + 0.04), 0.013, 6);
    const pan = box(g, k.webbing, 0.44, 2 * w - 0.03, 0.008, seatX - 0.03, y, z0 + 0.02, 0.002);
    pan.rotation.y = -5 * D;
    const back = box(g, k.webbing, 0.006, 2 * w - 0.03, 0.46, seatX - 0.315, y, z0 + 0.25, 0.002);
    back.rotation.y = -14 * D;
    // The outboard armrest / handhold.
    rod(g, k.frame, V(seatX - 0.3, s * 0.58, z0 + 0.2), V(seatX + 0.15, s * 0.58, z0 + 0.2), 0.012, 6);
    rod(g, k.frame, V(seatX + 0.15, s * 0.58, z0 + 0.2), V(seatX + 0.15, s * 0.58, zc + 0.05), 0.012, 6);
    // Belt straps lying over the seat.
    box(g, k.webbing, 0.05, 0.4, 0.006, seatX + 0.05, y, z0 + 0.05, 0.002);
    // Footrest: a sloped bar frame ahead of the seat.
    rod(g, k.frame, V(seatX + 0.6, y - 0.18, zc + 0.05), V(seatX + 0.72, y - 0.18, zc + 0.2), 0.012, 5);
    rod(g, k.frame, V(seatX + 0.6, y + 0.18, zc + 0.05), V(seatX + 0.72, y + 0.18, zc + 0.2), 0.012, 5);
    rod(g, k.frame, V(seatX + 0.72, y - 0.18, zc + 0.2), V(seatX + 0.72, y + 0.18, zc + 0.2), 0.012, 5);
  }

  // ---- Hand controller (the T-handle) between the seats, and the console in front of it on its post.
  rod(g, k.frame, V(seatX + 0.1, 0, zc + 0.05), V(seatX + 0.1, 0, zc + 0.42), 0.03, 8);
  rod(g, k.dark, V(seatX + 0.1, 0, zc + 0.42), V(seatX + 0.14, 0, zc + 0.56), 0.012, 6);
  rod(g, k.dark, V(seatX + 0.14, -0.05, zc + 0.56), V(seatX + 0.14, 0.05, zc + 0.56), 0.012, 6);
  rod(g, k.frame, V(0.36, 0, zc + 0.05), V(0.36, 0, zc + 0.55), 0.025, 8);
  const con = new THREE.Group();
  con.position.set(0.36, 0, zc + 0.68);
  con.rotation.y = -25 * D; // face tilted up and back towards the crew
  g.add(con);
  box(con, k.dark, 0.1, 0.42, 0.3, 0, 0, 0, 0.012);
  box(con, k.blanket, 0.11, 0.44, 0.05, 0, 0, 0.17, 0.01);
  // The sun compass on top and a few dials (no lettering).
  add(con, new THREE.CylinderGeometry(0.05, 0.05, 0.015, 12).rotateX(Math.PI / 2), k.frame, 0, 0, 0.2);
  rod(con, k.dark, V(0, 0, 0.2), V(0, 0, 0.26), 0.004, 4);
  for (const [y, z] of [[-0.12, 0.05], [0.12, 0.05], [0, -0.06], [-0.12, -0.08], [0.12, -0.08]]) {
    add(con, new THREE.CylinderGeometry(0.035, 0.035, 0.01, 12).rotateZ(Math.PI / 2), k.frame, -0.055, y, z);
  }

  // ---- Forward chassis: battery boxes and the signal processing unit under their blankets, the radiator mirrors and dust covers.
  const fz = zc + 0.18;
  box(g, k.blanket, 0.5, 0.95, 0.2, 0.74, 0, fz, 0.03);
  for (const s of [-1, 1]) box(g, k.mirror, 0.25, 0.3, 0.012, 0.74, s * 0.24, fz + 0.106, 0.003);
  // Dust covers, open (folded back on their hinges), each a thin panel.
  for (const s of [-1, 1]) {
    const cov = box(g, k.blanket, 0.012, 0.3, 0.26, 0.47, s * 0.24, fz + 0.23, 0.003);
    cov.rotation.y = -20 * D;
  }

  // ---- The LCRU at the front, its antennas, and the TV camera (GCTA) on its mast.
  const lx = 1.16;
  box(g, k.gold, 0.26, 0.44, 0.24, lx, 0, zc + 0.36, 0.02);
  box(g, k.mirror, 0.22, 0.4, 0.012, lx, 0, zc + 0.486, 0.003);
  // High-gain: a mast at the LCRU's left, the umbrella dish of ribbed wire mesh, its sight.
  const hgaFoot = V(lx - 0.05, 0.16, zc + 0.48), hgaTop = V(lx - 0.1, 0.18, zc + 1.12);
  rod(g, k.frame, hgaFoot, hgaTop, 0.017, 8);
  const az = (opts.hgaAzimuth ?? 0) * D, el = (opts.hgaElevation ?? 75) * D;
  const dish = new THREE.Group();
  dish.position.copy(hgaTop);
  // Dish opening along its own +x; turn it to the azimuth, then raise to the elevation.
  dish.rotation.order = 'ZYX';
  dish.rotation.z = az;
  dish.rotation.y = -el;
  g.add(dish);
  const R = LRV.hgaDiameter / 2;
  const dprof: [number, number][] = [];
  for (let i = 0; i <= 5; i++) {
    const r = (i / 5) * R;
    dprof.push([0.06 + (r * r) / (4 * 0.32), r]);
  }
  dprof[0] = [0.06, 0.001];
  add(dish, revolve(dprof, 18), k.hga, 0, 0, 0, true);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const p = dprof[dprof.length - 1];
    rod(dish, k.frame, V(0.06, 0, 0), V(p[0] + 0.004, Math.cos(a) * R, Math.sin(a) * R), 0.005, 4);
  }
  rod(dish, k.dark, V(0, 0, 0), V(0.06, 0, 0), 0.03, 8);
  // The feed on its struts.
  rod(dish, k.frame, V(0.06, 0, 0), V(0.32, 0, 0), 0.008, 5);
  add(dish, new THREE.CylinderGeometry(0.025, 0.025, 0.05, 8).rotateZ(Math.PI / 2), k.dark, 0.33, 0, 0);
  // Low-gain: the helix on its staff at the LCRU's right.
  const lgaFoot = V(lx - 0.02, -0.18, zc + 0.48);
  rod(g, k.frame, lgaFoot, lgaFoot.clone().setZ(zc + 0.95), 0.012, 6);
  add(g, new THREE.CylinderGeometry(0.035, 0.035, 0.6, 10, 1, true).rotateX(Math.PI / 2), k.blanket, lgaFoot.x, lgaFoot.y, zc + 1.25);
  add(g, new THREE.ConeGeometry(0.036, 0.06, 10).rotateX(Math.PI / 2), k.dark, lgaFoot.x, lgaFoot.y, zc + 1.58);
  // TV camera: its mast up from the front of the chassis, the camera on its pan and tilt head with its hood.
  const tvFoot = V(front - 0.04, -0.02, zc), tvHead = V(front - 0.04, -0.02, zc + 0.78);
  rod(g, k.frame, tvFoot, tvHead, 0.016, 8);
  const tv = new THREE.Group();
  tv.position.copy(tvHead);
  tv.rotation.order = 'ZYX';
  tv.rotation.z = (opts.tvPan ?? 0) * D;
  tv.rotation.y = -(opts.tvTilt ?? -5) * D;
  g.add(tv);
  box(tv, k.dark, 0.1, 0.1, 0.06, 0, 0, 0.0, 0.01);
  box(tv, k.camera, 0.34, 0.11, 0.11, 0.05, 0, 0.1, 0.02);
  box(tv, k.mirror, 0.3, 0.11, 0.008, 0.05, 0, 0.16, 0.002);
  add(tv, new THREE.CylinderGeometry(0.05, 0.04, 0.12, 12).rotateZ(Math.PI / 2), k.dark, 0.27, 0, 0.1);
  add(tv, new THREE.CircleGeometry(0.035, 12).rotateY(Math.PI / 2), k.lens, 0.331, 0, 0.1);

  // ---- Aft chassis: the tool and sample pallet (gate frame, sample bag carriers, tool stowage), the hinge of the aft chassis.
  const px = -1.38;
  box(g, k.frame, 0.06, 0.9, 0.6, px, 0, zc + 0.42, 0.01);
  box(g, k.blanket, 0.2, 0.8, 0.32, px + 0.08, 0, zc + 0.24, 0.03);
  for (const s of [-1, 1]) {
    rod(g, k.frame, V(px, s * 0.45, zc), V(px, s * 0.45, zc + 0.75), 0.014, 6);
    box(g, k.webbing, 0.2, 0.2, 0.28, px - 0.12, s * 0.22, zc + 0.5, 0.04); // sample bags
  }
  rod(g, k.frame, V(px, -0.45, zc + 0.75), V(px, 0.45, zc + 0.75), 0.014, 6);
  // Tools standing in the pallet: scoop, rake, tongs, extension handles.
  for (const [y, h] of [[-0.3, 0.75], [-0.18, 0.7], [0.05, 0.82], [0.32, 0.65]] as const) {
    rod(g, k.frame, V(px - 0.06, y, zc + 0.1), V(px - 0.08, y, zc + 0.1 + h), 0.011, 5);
  }
  box(g, k.dark, 0.08, 0.12, 0.08, px - 0.06, 0.05, zc + 0.95, 0.01);

  bake(g, 1);
  return g;
}

