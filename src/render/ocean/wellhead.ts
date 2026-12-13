// The well head (docs/oceans.md 3.4 and 12.4, stage O6), from
// art/concepts/ocean-wellhead.png: the white collar drum over the shaft with
// its round pressure hatch, an enclosed headframe tower over it (the bell has
// no rope: linear motors, so no hoist drum and no open frame; the tower
// covers the dry shaft's airlock) braced by four lattice legs, its lit control
// cab, catwalks with yellow rails, foil-wrapped insulated water mains with
// gold bands on stands (raised on a pipe bridge over the habitat tunnel) to a
// pump house, white pressurised tunnels to the buried habitats, and two
// floodlight masts. Drawn into the base's own kit (render/base.ts) in its
// y-up work frame, the shaft's axis at the base's centre (sim/well.ts: the
// well is under the base). The base keeps its mounds, pads, radiators and
// tank farm; a well head has no solar arrays (sim/baseworks.ts).
import * as THREE from 'three/webgpu';
import { Kit, boxG, cylG, foilMat, lampG, plainMat, rodG, torusG } from '../structkit';

export interface WellHeadMats {
  HULL: THREE.Material; STEEL: THREE.Material; DARK: THREE.Material; YELLOW: THREE.Material; CONCRETE: THREE.Material;
  WIN: THREE.Material; MOUND: THREE.Material; WHITE_LAMP: THREE.Material; DOOR: THREE.Material; RED_LAMP: THREE.Material;
}

const lazy = <T>(make: () => T) => {
  let v: T | undefined;
  return () => (v ??= make());
};
const FOIL = lazy(() => ({ SILVER: foilMat(0xd9d7d0), GOLD: plainMat(0xb08838, 0.45, 0.8) }));

// Work frame (y up, -z north), as render/base.ts.
const at = (e: number, n: number, u: number) => new THREE.Vector3(e, u, -n);
const T = (e: number, n: number, u: number, turn = 0) => new THREE.Matrix4().makeRotationY(turn).setPosition(at(e, n, u));
const box = (k: Kit, mat: THREE.Material, sx: number, sy: number, sz: number, e: number, n: number, u: number, turn = 0) =>
  k.add(mat, boxG(sx, sz, sy, 40), T(e, n, u, turn));
const post = (k: Kit, mat: THREE.Material, r: number, h: number, e: number, n: number, u = 0, sides = 10) =>
  k.add(mat, cylG(r, r, h, sides, false, 40), T(e, n, u + h / 2));
const line = (k: Kit, mat: THREE.Material, r: number, a: [number, number, number], b: [number, number, number], sides = 12) =>
  k.add(mat, rodG(at(...a), at(...b), r, sides));

/** Where the well head's parts stand (m, east and north of the shaft's axis): for checks and the base's layout. */
export const WELLHEAD = { drum: 7.6, tower: 9, cabTop: 27, pumpHouse: [-34, -80] as [number, number], mains: -5, mainsX: -34 };

/** A lattice leg from a to b (work frame): three chords and zigzag lacing. */
function lattice(k: Kit, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, w: number) {
  const d = b.clone().sub(a), L = d.length(), ax = d.clone().normalize();
  const p = Math.abs(ax.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = p.clone().cross(ax).normalize(), v = ax.clone().cross(u).normalize();
  const cs = [0, 1, 2].map((q) => u.clone().multiplyScalar(Math.cos((q * 2 * Math.PI) / 3) * w).add(v.clone().multiplyScalar(Math.sin((q * 2 * Math.PI) / 3) * w)));
  for (const c of cs) k.add(mat, rodG(a.clone().add(c), b.clone().add(c), 0.16, 6));
  const n = Math.max(2, Math.round(L / 1.8));
  for (let i = 0; i < n; i++) {
    for (let q = 0; q < 3; q++) {
      const p0 = a.clone().addScaledVector(ax, (i / n) * L).add(cs[q]), p1 = a.clone().addScaledVector(ax, ((i + 1) / n) * L).add(cs[(q + 1) % 3]);
      k.add(mat, rodG(p0, p1, 0.07, 4));
    }
  }
}

/** Yellow hand rails round a rectangle at height u (two rails and posts). */
function rails(k: Kit, mat: THREE.Material, e0: number, n0: number, e1: number, n1: number, u: number) {
  const cs: [number, number][] = [[e0, n0], [e1, n0], [e1, n1], [e0, n1]];
  for (let q = 0; q < 4; q++) {
    const [ea, na] = cs[q], [eb, nb] = cs[(q + 1) % 4];
    for (const h of [0.55, 1.1]) line(k, mat, 0.045, [ea, na, u + h], [eb, nb, u + h], 5);
    const L = Math.hypot(eb - ea, nb - na), m = Math.max(1, Math.round(L / 1.8));
    for (let i = 0; i < m; i++) line(k, mat, 0.04, [ea + ((eb - ea) * i) / m, na + ((nb - na) * i) / m, u], [ea + ((eb - ea) * i) / m, na + ((nb - na) * i) / m, u + 1.1], 4);
  }
}

/** A round deck with yellow rails (radius r at height u). */
function roundDeck(k: Kit, M: WellHeadMats, r0: number, r1: number, u: number) {
  const g = new THREE.RingGeometry(r0, r1, 48);
  g.rotateX(-Math.PI / 2);
  k.add(M.STEEL, g, T(0, 0, u + 0.02));
  k.add(M.DARK, cylG(r1, r1, 0.3, 48, true), T(0, 0, u - 0.13));
  for (const h of [0.55, 1.1]) k.add(M.YELLOW, torusG(r1 - 0.05, 0.045, 4, 64).rotateX(Math.PI / 2), T(0, 0, u + h));
  for (let q = 0; q < 24; q++) {
    const a = (q / 24) * Math.PI * 2;
    line(k, M.YELLOW, 0.04, [(r1 - 0.05) * Math.cos(a), (r1 - 0.05) * Math.sin(a), u], [(r1 - 0.05) * Math.cos(a), (r1 - 0.05) * Math.sin(a), u + 1.1], 4);
  }
}

/** Build the well head into k (the base's kit). */
export function buildWellHead(k: Kit, M: WellHeadMats): void {
  const F = FOIL();
  const R = WELLHEAD.drum;
  // ---- the shaft collar and the drum over it (the lock house), plated white, a ring of ice rubble banked round its foot
  k.add(M.CONCRETE, cylG(R + 2.2, R + 3.2, 1.6, 48, false), T(0, 0, 0.2));
  k.add(M.HULL, cylG(R, R, 9, 48, true), T(0, 0, 5.4));
  for (const u of [1.2, 4.6, 8.0]) k.add(M.STEEL, torusG(R + 0.05, 0.16, 6, 64).rotateX(Math.PI / 2), T(0, 0, u));
  k.add(M.DARK, cylG(R + 0.3, R + 0.3, 0.5, 48, false), T(0, 0, 10.0));
  // The pressure hatch on the collar's south step (the shaft's maintenance hatch), bolted, hinged.
  const he = (R + 1.9) * Math.SQRT1_2, hn = -(R + 1.9) * Math.SQRT1_2;
  k.add(M.STEEL, cylG(2.6, 2.6, 0.45, 32), T(he, hn, 1.2));
  for (let q = 0; q < 20; q++) {
    const a = (q / 20) * Math.PI * 2;
    post(k, M.DARK, 0.06, 0.15, he + 2.4 * Math.cos(a), hn + 2.4 * Math.sin(a), 1.42, 5);
  }
  box(k, M.DARK, 1.2, 0.5, 0.5, he - 1.8, hn + 1.8, 1.5, Math.PI / 4);
  // Door (north-east) and lit windows in the drum; a ladder up its east side.
  const da = 0.75;
  box(k, M.DOOR, 2.4, 0.3, 3.2, (R + 0.05) * Math.sin(da), (R + 0.05) * Math.cos(da), 2.6, -da);
  box(k, M.YELLOW, 2.8, 0.35, 0.3, (R + 0.1) * Math.sin(da), (R + 0.1) * Math.cos(da), 4.3, -da);
  for (const a of [-1.0, -0.6, 0.6, 1.0, 2.4, 3.6]) {
    const e = (R + 0.02) * Math.sin(a), n = -(R + 0.02) * Math.cos(a);
    box(k, M.WIN, 1.4, 0.1, 0.9, e, n, 6.6, -a);
  }
  for (let u = 1.5; u < 10; u += 0.4) line(k, M.STEEL, 0.03, [R + 0.35, -0.4, u], [R + 0.35, 0.4, u], 4);
  for (const s of [-0.4, 0.4]) line(k, M.STEEL, 0.05, [R + 0.35, s, 1.0], [R + 0.35, s, 10.5], 4);
  roundDeck(k, M, R - 0.2, R + 1.6, 10.25);

  // ---- the enclosed headframe tower over the lock, and its control cab
  const W = WELLHEAD.tower, top = 22;
  box(k, M.HULL, W, W, top - 10.5, 0, 0, (10.5 + top) / 2);
  for (const u of [13.5, 16.5, 19.5]) box(k, M.STEEL, W + 0.25, W + 0.25, 0.25, 0, 0, u);
  for (const [e, n] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) box(k, M.STEEL, 0.5, 0.5, top - 10.5, (e * W) / 2, (n * W) / 2, (10.5 + top) / 2);
  box(k, M.DARK, 3.2, 0.3, 4.2, 0, -W / 2 - 0.1, 13.2); // the tower's equipment door
  // Cab: wider than the tower, windows all round (lit), a dark roof with aerials and a beacon.
  box(k, M.HULL, W + 3, W + 1, 4.2, 0, -0.5, top + 2.1);
  for (const [sx, sy, e, n] of [[W + 2.4, 0.1, 0, -0.5 - (W + 1) / 2 - 0.02], [W + 2.4, 0.1, 0, -0.5 + (W + 1) / 2 + 0.02], [0.1, W, (W + 3) / 2 + 0.02, -0.5], [0.1, W, -(W + 3) / 2 - 0.02, -0.5]] as const) {
    box(k, M.WIN, sx, sy, 1.5, e, n, top + 2.6);
  }
  box(k, M.DARK, W + 3.6, W + 1.6, 0.5, 0, -0.5, top + 4.45);
  rails(k, M.YELLOW, -(W + 3) / 2 - 1, -0.5 - (W + 1) / 2 - 1, (W + 3) / 2 + 1, -0.5 + (W + 1) / 2 + 1, top);
  box(k, M.STEEL, W + 5, W + 3, 0.2, 0, -0.5, top - 0.1);
  post(k, M.STEEL, 0.12, 5, 3, 2, top + 4.7, 6);
  post(k, M.STEEL, 0.08, 7, -3.5, 1, top + 4.7, 6);
  k.add(M.RED_LAMP, lampG(0.35), T(-3.5, 1, top + 11.9));
  k.add(M.DARK, cylG(0.9, 0.9, 1.2, 16), T(3, 2, top + 10.2));
  // Lamps under the cab's eaves lighting the deck and the drum.
  for (const [e, n] of [[-4, -5.6], [4, -5.6]]) box(k, M.WHITE_LAMP, 1.2, 0.4, 0.2, e, n, top - 0.3);
  // Four lattice legs from the ground to the tower's top corners (the headframe's look; they also carry the cab).
  for (const [e, n] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const foot = at(e * 15, n * 13, 0), head = at((e * W) / 2, (n * W) / 2, top - 1);
    lattice(k, M.STEEL, foot, head, 0.55);
    k.add(M.CONCRETE, boxG(2.4, 1.2, 2.4), new THREE.Matrix4().setPosition(at(e * 15, n * 13, 0.4)));
  }
  // Stairs up the drum's west side: a flight of steps and a stringer.
  for (let q = 0; q < 16; q++) box(k, M.STEEL, 0.3, 1.2, 0.08, 5 - q * 0.6, R + 1.4, 0.6 + q * 0.6);
  line(k, M.YELLOW, 0.05, [5, R + 2.0, 1.6], [-4.6, R + 2.0, 11.2], 5);

  // ---- the water mains: two foil-wrapped pipes with gold bands on stands, west from the drum, over the habitat
  // tunnel on a pipe bridge (17-31 m west), then south to the pump house
  const [px, py] = WELLHEAD.pumpHouse, y0 = WELLHEAD.mains, x1 = WELLHEAD.mainsX;
  const B0 = -17, B1 = -30, BU = 6.6, U = 1.5;
  for (const off of [-1.2, 1.2]) {
    const n = y0 + off, turn = x1 - off; // the outer pipe turns wider
    const e0 = -Math.sqrt(R * R - n * n) + 0.3;
    const pts: [number, number][] = [[e0, U], [B0, U], [B0 - 2.5, BU], [B1 + 2.5, BU], [B1, U], [turn, U]];
    for (let q = 0; q < pts.length - 1; q++) line(k, F.SILVER, 0.65, [pts[q][0], n, pts[q][1]], [pts[q + 1][0], n, pts[q + 1][1]], 16);
    k.add(F.SILVER, new THREE.SphereGeometry(0.66, 14, 8), T(turn, n, U)); // the bend
    line(k, F.SILVER, 0.65, [turn, n, U], [turn, py + 4, U], 16);
    for (let e = e0 - 2.5; e > turn; e -= 6) if (e > B0 || e < B1) k.add(F.GOLD, torusG(0.68, 0.08, 6, 20).rotateY(Math.PI / 2), T(e, n, U));
    for (let m = n - 4; m > py + 4; m -= 6) k.add(F.GOLD, torusG(0.68, 0.08, 6, 20), T(turn, m, U));
    for (const e of [B0 - 2.5, B1 + 2.5]) k.add(F.GOLD, torusG(0.68, 0.08, 6, 20).rotateY(Math.PI / 2), T(e, n, BU));
  }
  // Stands under the level runs; the bridge's portal frames.
  for (let e = -R; e > x1; e -= 6) {
    if (e < B0 + 1 && e > B1 - 1) continue;
    box(k, M.STEEL, 0.3, 3.6, 0.2, e, y0, 0.75);
    for (const sg of [-1.6, 1.6]) box(k, M.STEEL, 0.25, 0.25, 0.8, e, y0 + sg, 0.4);
  }
  for (const e of [B0 - 2.5, B1 + 2.5]) {
    for (const sg of [-2.0, 2.0]) post(k, M.STEEL, 0.22, BU - 0.7, e, y0 + sg, 0, 8);
    box(k, M.STEEL, 0.4, 4.6, 0.4, e, y0, BU - 0.7);
    line(k, M.STEEL, 0.12, [e, y0 - 2, 0.5], [e, y0 + 2, BU - 0.8], 6);
  }
  for (let m = y0 - 5; m > py + 4; m -= 6) {
    box(k, M.STEEL, 3.6, 0.3, 0.2, x1, m, 0.75);
    for (const sg of [-1.6, 1.6]) box(k, M.STEEL, 0.25, 0.25, 0.8, x1 + sg, m, 0.4);
  }
  // Big flanged valves where the mains leave the drum.
  for (const off of [-1.2, 1.2]) {
    const ev = -Math.sqrt(R * R - (y0 + off) ** 2) - 1.0;
    k.add(F.GOLD, cylG(0.95, 0.95, 0.5, 20).rotateZ(Math.PI / 2), T(ev, y0 + off, U));
    k.add(M.DARK, cylG(0.4, 0.4, 1.4, 12), T(ev, y0 + off, U + 1.1));
  }
  // The pump house: a low box half buried in rubble, its door and a vent.
  box(k, M.HULL, 12, 8, 5, px, py, 2.5);
  box(k, M.DARK, 12.4, 8.4, 0.4, px, py, 5.2);
  box(k, M.DOOR, 2.4, 0.3, 3, px + 3, py + 4.05, 1.5);
  post(k, M.STEEL, 0.5, 3, px - 3, py, 5.4, 10);
  k.add(M.MOUND, boxG(14, 2.6, 10), new THREE.Matrix4().setPosition(at(px, py, 0.9)));

  // ---- white pressurised tunnels from the drum to the south and east habitats (they run into their mounds)
  for (const [e1, n1] of [[0, -40], [33, 7.5]] as const) {
    const len = Math.hypot(e1, n1), dir = { e: e1 / len, n: n1 / len };
    const dw = at(dir.e, dir.n, 0).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dw);
    line(k, M.HULL, 2.3, [dir.e * (R - 0.3), dir.n * (R - 0.3), 2.3], [e1, n1, 2.3], 24);
    for (let d = R + 3; d < len - 2; d += 4) k.add(M.STEEL, torusG(2.38, 0.14, 4, 24), new THREE.Matrix4().compose(at(dir.e * d, dir.n * d, 2.3), q, new THREE.Vector3(1, 1, 1)));
    for (let d = R + 1; d < len - 2; d += 5) box(k, M.STEEL, 1.2, 1.2, 0.3, dir.e * d, dir.n * d, 0.15);
  }

  // ---- floodlight masts beside the tower
  for (const [e, n] of [[15, 11], [-15, 13]] as const) {
    post(k, M.STEEL, 0.3, 18, e, n, 0, 8);
    post(k, M.CONCRETE, 0.9, 0.8, e, n, 0, 8);
    box(k, M.STEEL, 3.2, 0.3, 0.3, e, n, 18.2);
    for (const s of [-1, 1]) {
      box(k, M.DARK, 1.3, 0.9, 1.0, e + s * 0.8, n, 18.9);
      box(k, M.WHITE_LAMP, 1.1, 0.15, 0.8, e + s * 0.8, n - 0.5, 18.9);
    }
  }
}
