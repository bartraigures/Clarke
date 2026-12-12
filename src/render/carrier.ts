// Draws an interstellar carrier from the same list of solids the collision
// code uses (sim/carrier.ts), each solid dressed as working hardware inside
// its own outline: a real lattice truss (longerons, battens, diagonals) with
// a pressurised trunk, pipe runs and cable trays inside it; propellant tanks
// in insulation blankets with girth straps; a dust shield built of spaced
// plates whose layers show at the rim, ribbed behind; a radiator of tubed
// panels in frames with headers along the truss, glowing dull red; crew
// sections with rows of windows; the drive's field coils on longitudinal
// spars; berths with brackets, transfer tunnels, collars, clamp rails,
// ranging boards with their numbers, and lamps.
//
// All merged per material (structkit Kit): the carrier is a few dozen draw
// calls. The six long struts that hold the bow shield are drawn for looks and
// are not solid (userData.thin), as before.
import * as THREE from 'three/webgpu';
import { carrier, type Part } from '../sim/carrier';
import { toStation } from '../sim/collision';
import { stationPorts } from '../sim/docking';
import type { Body } from '../sim/system';
import {
  Kit, lampG, bandStack, blinkMat, boxG, cylG, digitsMat, foilMat, hazardMat, lampMat, numberG, place, plainMat, plateMat,
  planeG, polyFace, polyRing, radiatorMat, rodG, sphereG, targetTextures, torusG, windowMat, type Band,
} from './structkit';

const lazy = <T>(make: () => T) => {
  let v: T | undefined;
  return () => (v ??= make());
};

const MAT = lazy(() => ({
  gold: foilMat(0xd9a640),
  silver: foilMat(0xd2d5d9),
  white: plateMat(0xd8dad6),
  whiteWin: windowMat(0xd0d2ce, 2.2),
  shield: plateMat(0x74767a, { normal: 1.6 }),
  shieldDark: plateMat(0x4a4c50),
  radiator: radiatorMat(0x4a3a34, 0.14, 0xc8401c), // a dull glow: brighter read as a red slab
  dark: plateMat(0x3c3d40),
  metal: plainMat(0x9a9ea3, 0.45, 0.7),
  member: plainMat(0xaeb1b5, 0.5, 0.6),
  pipe: plainMat(0x8a8478, 0.55, 0.5),
  cable: plainMat(0x2e2f31, 0.8, 0.2),
  coil: plainMat(0xa0704a, 0.4, 0.8), // copper-coloured windings
  hazard: hazardMat(),
  digits: digitsMat(1.4),
  lampWhite: lampMat(0xfff4dd, 5),
  lampRed: lampMat(0xff3020, 4),
  lampGreen: lampMat(0x30ff60, 4),
  strobe: blinkMat(0xffffff, 9),
}));

const boardMats = new Map<number, THREE.MeshStandardMaterial>();
/** A berth's ranging board, matte (floodlights at a few metres must not wash it out), its lamps glowing. */
function boardMat(r: number): THREE.MeshStandardMaterial {
  let m = boardMats.get(r);
  if (!m) {
    const t = targetTextures(r);
    m = new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.glow, emissive: 0xffffff, emissiveIntensity: 3, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    boardMats.set(r, m);
  }
  return m;
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/**
 * A lattice beam filling a box (half sizes h, its length along its longest
 * axis): four longerons at the corners, a square frame of battens every bay
 * (a bay as long as the beam is wide), one diagonal per face per bay,
 * alternating. Members stay inside the box.
 */
function lattice(k: Kit, at: THREE.Vector3, h: THREE.Vector3, rl: number): void {
  const M = MAT();
  const axis = h.x >= h.y && h.x >= h.z ? 'x' : h.y >= h.z ? 'y' : 'z';
  // Work in (a, b, l): l along the length, a and b across.
  const [ha, hb, hl] = axis === 'z' ? [h.x, h.y, h.z] : axis === 'x' ? [h.y, h.z, h.x] : [h.z, h.x, h.y];
  const P = (a: number, b: number, l: number) =>
    axis === 'z' ? V(at.x + a, at.y + b, at.z + l) : axis === 'x' ? V(at.x + l, at.y + a, at.z + b) : V(at.x + b, at.y + l, at.z + a);
  const ia = ha - rl, ib = hb - rl;
  const corners: [number, number][] = [[ia, ib], [-ia, ib], [-ia, -ib], [ia, -ib]];
  for (const [a, b] of corners) {
    const g = cylG(rl, rl, 2 * hl, 8, true, 80);
    k.add(M.member, g, place(P(a, b, 0).x, P(a, b, 0).y, P(a, b, 0).z, P(a, b, 1).sub(P(a, b, 0))));
  }
  const bay = 2 * Math.max(ha, hb), n = Math.max(1, Math.round((2 * hl) / bay)), step = (2 * hl) / n;
  for (let i = 0; i <= n; i++) {
    const l = -hl + i * step;
    for (let c = 0; c < 4; c++) {
      const [a0, b0] = corners[c], [a1, b1] = corners[(c + 1) % 4];
      k.add(M.member, rodG(P(a0, b0, l), P(a1, b1, l), rl * 0.6, 6));
      if (i < n) {
        const flip = (i + c) % 2 === 0;
        k.add(M.member, rodG(P(a0, b0, flip ? l : l + step), P(a1, b1, flip ? l + step : l), rl * 0.5, 6));
      }
    }
  }
}

/** A cylinder part's dressing, by what it is made of. Built round z at the origin, then placed. */
function cylinder(k: Kit, p: Part, rnd: () => number): void {
  const M = MAT();
  const r = p.r!, len = p.len!, m = new THREE.Matrix4().makeTranslation(p.at.x, p.at.y, p.at.z);
  if (p.r2 !== undefined) {
    // A cone (the erosion cone, the drive's swept volume): plated, with frames every so often.
    const g = cylG(p.r2, r, 2 * len, 64, false, 60).rotateX(Math.PI / 2);
    k.add(p.mat === 'shield' ? M.shield : M.dark, g, m);
    for (let z = -len + 40; z < len - 20; z += 60) {
      const rz = r + ((p.r2 - r) * (z + len)) / (2 * len);
      k.add(M.shieldDark, torusG(Math.max(1, rz - 0.4), 0.8, 6, 64).translate(0, 0, z), m);
    }
    return;
  }
  const bands: Band[] = [];
  const cap = (z: number, dir: number, mat: THREE.Material, hole = 0) => {
    const f = hole > 0 ? polyRing(64, hole, r, 0, 1, 2) : polyFace(64, r, Math.min(3, r * 0.05), 0, 3, 1);
    if (dir < 0) f.rotateX(Math.PI);
    k.add(mat, f.translate(0, 0, z), m);
  };
  if (p.mat === 'shield') {
    // Spaced plates: three layers 6 m thick, a recessed gap between, all inside the outline.
    const t = (2 * len) / 5;
    for (let i = 0; i < 5; i++) bands.push({ z0: -len + i * t, z1: -len + (i + 1) * t, r: i % 2 ? r - 5 : r, mat: i % 2 ? M.shieldDark : M.shield });
    bandStack(k, bands, 96, 0, false, M.shieldDark, m);
    cap(len, 1, M.shield);
    cap(-len, -1, M.shieldDark);
    // Ribs behind (on the -z face), radial, 3 m deep; a ring frame part way out.
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      k.add(M.shieldDark, boxG(r * 0.8, 3, 2.8).translate(r * 0.5, 0, -len - 1.4).applyMatrix4(new THREE.Matrix4().makeRotationZ(a)), m);
    }
    k.add(M.shieldDark, torusG(r * 0.55, 1.4, 6, 96).translate(0, 0, -len - 1.4), m);
    // Rim lamps.
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      k.add(i % 2 ? M.lampRed : M.strobe, lampG(1.6), place(p.at.x + (r - 0.5) * Math.cos(a), p.at.y + (r - 0.5) * Math.sin(a), p.at.z - len - 1));
    }
    return;
  }
  if (p.mat === 'white') {
    // Crew section: windows in courses round it, frames between, plain ends.
    const n = Math.max(2, Math.floor((2 * len) / 24));
    const step = (2 * len) / n;
    for (let i = 0; i < n; i++) {
      const z0 = -len + i * step;
      bands.push({ z0, z1: z0 + 4, r, mat: M.white });
      bands.push({ z0: z0 + 4, z1: z0 + step - 4, r: r - 1.2, mat: M.whiteWin });
      bands.push({ z0: z0 + step - 4, z1: z0 + step, r, mat: M.white });
    }
    bandStack(k, bands, 96, 0, false, M.dark, m);
    cap(len, 1, M.white);
    cap(-len, -1, M.white);
    // Docking and hatch fittings on the ends.
    for (const s of [1, -1]) k.add(M.dark, cylG(r * 0.2, r * 0.2, 2, 32).rotateX(Math.PI / 2).translate(0, 0, s * (len + 1)), m);
    return;
  }
  if (p.mat === 'foil' || p.mat === 'silver') {
    // A slim tank in its blanket, girth straps every 50 m, dark end caps.
    bandStack(k, [{ z0: -len, z1: len, r, mat: p.mat === 'foil' ? M.gold : M.silver }], 64, 0, false, undefined, m);
    for (let z = -len + 25; z < len; z += 50) k.add(M.metal, torusG(r + 0.3, 0.7, 6, 64).translate(0, 0, z), m);
    cap(len, 1, M.dark);
    cap(-len, -1, M.dark);
    return;
  }
  // Metal drums (the habitat's bearing hub, the drive's chamber): frames every 15 m, yellow and black collars at the ends.
  const ends = Math.min(6, len / 4);
  bands.push({ z0: -len, z1: -len + ends, r, mat: M.hazard });
  bands.push({ z0: -len + ends, z1: len - ends, r, mat: M.metal });
  bands.push({ z0: len - ends, z1: len, r, mat: M.hazard });
  bandStack(k, bands, 64, 0, false, undefined, m);
  for (let z = -len + ends + 10; z < len - ends - 5; z += 15) k.add(M.dark, torusG(r + 0.2, 0.6, 6, 64).translate(0, 0, z), m);
  cap(len, 1, M.dark);
  cap(-len, -1, M.dark);
  void rnd;
}

/** A propellant sphere in its blanket: girth straps at three latitudes, a strap ring round the poles. */
function ball(k: Kit, p: Part): void {
  const M = MAT(), r = p.r!;
  k.add(p.mat === 'silver' ? M.silver : M.gold, sphereG(r, 64, 32), place(p.at.x, p.at.y, p.at.z));
  for (const lat of [-0.5, 0, 0.5]) {
    const z = r * Math.sin(lat), rr = r * Math.cos(lat);
    k.add(M.metal, torusG(rr + 0.2, 0.9, 6, 96).translate(p.at.x, p.at.y, p.at.z + z));
  }
  // Meridian straps, four, lying on the surface.
  for (let i = 0; i < 4; i++) {
    const g = torusG(r + 0.2, 0.7, 6, 96).rotateX(Math.PI / 2).rotateZ((i * Math.PI) / 4);
    k.add(M.metal, g.translate(p.at.x, p.at.y, p.at.z));
  }
}

/** A radiator: tubed panels on both faces, a frame round them and between, coolant headers along the truss, lamps at the corners. */
function radiator(k: Kit, p: Part, truss: number): void {
  const M = MAT(), h = p.half!;
  // Which way the panel spreads: the two long half-sizes; the thin one is its thickness.
  const thin = h.x <= h.y && h.x <= h.z ? 'x' : 'y';
  const span = thin === 'x' ? h.y : h.x, long = h.z, th = thin === 'x' ? h.x : h.y;
  // Work frame: s across the span, z along, t through the thickness.
  const S = thin === 'x' ? V(0, 1, 0) : V(1, 0, 0), T = thin === 'x' ? V(1, 0, 0) : V(0, 1, 0), Z = V(0, 0, 1);
  const o = V(p.at.x, p.at.y, p.at.z);
  const at = (s: number, z: number, t: number) => o.clone().addScaledVector(S, s).addScaledVector(Z, z).addScaledVector(T, t);
  const basis = (c: THREE.Vector3) => new THREE.Matrix4().makeBasis(Z, S, Z.clone().cross(S)).setPosition(c);
  for (const side of [1, -1]) {
    // Panels: each half of the span (either side of the truss), tubes running outward from the header.
    for (const e of [1, -1]) {
      const s0 = e > 0 ? truss + 8 : -span, s1 = e > 0 ? span : -(truss + 8);
      const g = new THREE.PlaneGeometry(2 * long, s1 - s0, Math.ceil((2 * long) / 80), Math.ceil((s1 - s0) / 80));
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let q = 0; q < uv.count; q++) uv.setXY(q, uv.getX(q) * 2 * long, uv.getY(q) * (s1 - s0));
      // Plane: x along z, y across the span, facing +z; turn it to face +-T.
      const f = new THREE.Matrix4().makeBasis(Z, S, T.clone().multiplyScalar(side));
      if (side < 0) f.makeBasis(Z.clone().negate(), S, T.clone().multiplyScalar(-1));
      f.setPosition(at((s0 + s1) / 2, 0, side * (th - 0.02)));
      k.add(M.radiator, g, f);
    }
    // Frames: along the long edges, across every 100 m.
    for (const e of [1, -1]) k.add(M.dark, boxG(2 * long, 3, 1.2), basis(at(e * (span - 1.5), 0, side * (th - 0.4))));
    for (let z = -long; z <= long + 0.1; z += Math.max(50, (2 * long) / Math.round((2 * long) / 100))) {
      for (const e of [1, -1]) k.add(M.dark, boxG(2.4, span - truss - 8, 1.2), basis(at(e * (truss + 8 + span) / 2, Math.max(-long + 1.2, Math.min(long - 1.2, z)), side * (th - 0.4))));
    }
  }
  // Edges and ends.
  for (const e of [1, -1]) {
    k.add(M.dark, boxG(2 * long, 0.6, 2 * th).applyMatrix4(basis(at(e * (span - 0.3), 0, 0))));
    k.add(M.dark, boxG(2.4, 2 * span, 2 * th).applyMatrix4(basis(at(0, e * (long - 1.2), 0))));
  }
  // Coolant headers along the truss, inside the thickness.
  for (const e of [1, -1]) for (const t of [1, -1]) k.add(M.pipe, cylG(Math.min(2, th * 0.6), Math.min(2, th * 0.6), 2 * long, 12, true).rotateX(Math.PI / 2).translate(0, 0, 0), new THREE.Matrix4().makeTranslation(...at(e * (truss + 4), 0, t * (th - Math.min(2, th * 0.6))).toArray()));
  // Lamps at the outer corners.
  for (const e of [1, -1]) for (const z of [1, -1]) k.add(z > 0 ? M.lampRed : M.strobe, lampG(1.4), place(...at(e * (span - 1.5), z * (long - 1.5), 0).toArray() as [number, number, number]));
}

/** The drive's magnetic nozzle hoops: the hoop, coil packs on it, and spars joining them. */
function hoops(k: Kit, list: Part[]): void {
  const M = MAT();
  for (const p of list) {
    k.add(M.metal, torusG(p.r!, 5, 10, 96).translate(p.at.x, p.at.y, p.at.z));
    // Coil packs: thicker windings round the hoop at intervals.
    for (let i = 0; i < 16; i++) {
      const a0 = (i * Math.PI) / 8;
      k.add(M.coil, torusG(p.r!, 6.2, 10, 6, Math.PI / 16).rotateZ(a0).translate(p.at.x, p.at.y, p.at.z));
    }
  }
  for (let s = 0; s < 6; s++) {
    const a = (s * Math.PI) / 3 + Math.PI / 6;
    for (let i = 1; i < list.length; i++) {
      const p = list[i - 1], q = list[i];
      k.add(M.member, rodG(V(p.at.x + p.r! * Math.cos(a), p.at.y + p.r! * Math.sin(a), p.at.z), V(q.at.x + q.r! * Math.cos(a), q.at.y + q.r! * Math.sin(a), q.at.z), 1.6, 6));
    }
  }
}

/** A berth's bracket (a solid part): an open frame round a transfer tunnel, hazard edges on its aft face. */
function bracket(k: Kit, p: Part, truss: number): void {
  const M = MAT(), h = p.half!;
  const radialX = h.x > h.y;
  const R = radialX ? V(Math.sign(p.at.x), 0, 0) : V(0, Math.sign(p.at.y), 0);
  const A = radialX ? V(0, 1, 0) : V(1, 0, 0), Z = V(0, 0, 1);
  const reach = radialX ? h.x : h.y, wide = radialX ? h.y : h.x;
  const o = V(p.at.x, p.at.y, p.at.z);
  const at = (r: number, a: number, z: number) => o.clone().addScaledVector(R, r).addScaledVector(A, a).addScaledVector(Z, z);
  const B = (c: THREE.Vector3) => new THREE.Matrix4().makeBasis(R, A, R.clone().cross(A)).setPosition(c);
  // Four chords along the reach, frames across.
  for (const a of [-1, 1]) for (const z of [-1, 1]) k.add(M.metal, boxG(2 * reach, 1.2, 1.2), B(at(0, a * (wide - 0.6), z * (h.z - 0.6))));
  for (let r = -reach + 0.6; r <= reach; r += Math.max(4, (2 * reach - 1.2) / 4)) {
    for (const a of [-1, 1]) k.add(M.metal, boxG(1, 1, 2 * h.z - 1.2), B(at(r, a * (wide - 0.6), 0)));
    for (const z of [-1, 1]) k.add(M.metal, boxG(1, 2 * wide - 1.2, 1), B(at(r, 0, z * (h.z - 0.6))));
  }
  // Transfer tunnel from the truss out to the berth, inside the frame.
  k.add(M.white, cylG(3, 3, 2 * reach - 2, 24), new THREE.Matrix4().makeBasis(A, R, Z).setPosition(at(0, 0, 0)));
  // Hazard face on its aft end, and a lamp at its tip.
  for (const a of [-1, 1]) k.add(M.hazard, planeG(2 * reach, 1.2), new THREE.Matrix4().makeBasis(R.clone().negate(), A, Z.clone().negate()).setPosition(at(0, a * (wide - 0.6), -h.z - 0.05)));
  void truss;
}

export function buildCarrier(body: Body): THREE.Group {
  const C = carrier(body), M = MAT();
  const whole = new THREE.Group();
  whole.name = `carrier-${body.def.id}`;
  const out = new THREE.Group();
  out.rotation.y = -Math.PI / 2; // as for the stations: the model's z is the carrier's long axis
  whole.add(out);
  let seed = [...body.def.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const still = new Kit(seed), turning = new Kit(seed + 1), thin = new Kit(seed + 2);

  const spin = new THREE.Group();
  spin.name = 'ring+';
  spin.userData = { axis: 'z', sign: 1, rate: C.spin };
  out.add(spin);

  for (const p of C.parts) {
    if (p.unseen) continue;
    const k = p.turns ? turning : still;
    if (p.shape === 'box' && p.mat === 'truss') {
      lattice(k, V(p.at.x, p.at.y, p.at.z), V(p.half!.x, p.half!.y, p.half!.z), p.turns ? 1.0 : Math.max(1.2, 0.05 * C.truss));
      if (!p.turns) {
        // Inside the truss: a pressurised trunk, three pipe runs and two cable trays, its whole length.
        const len = 2 * p.half!.z, t = C.truss;
        k.add(M.white, cylG(0.22 * t, 0.22 * t, len, 16, true, 80).rotateX(Math.PI / 2).translate(p.at.x, p.at.y, p.at.z));
        for (const [x, y, r] of [[0.55, 0.3, 1.1], [0.55, -0.3, 1.1], [-0.55, 0.4, 0.8]]) {
          k.add(M.pipe, cylG(r, r, len, 8, true, 80).rotateX(Math.PI / 2).translate(p.at.x + x * t, p.at.y + y * t, p.at.z));
        }
        for (const s of [1, -1]) k.add(M.cable, boxG(0.5, 0.4 * t, len, 80).translate(p.at.x + s * (t - 2.5), p.at.y, p.at.z));
        // Lamps down the corners every 200 m, so the truss reads in shadow.
        for (let z = -p.half!.z + 100; z < p.half!.z; z += 200) {
          for (const [x, y] of [[1, 1], [-1, -1]]) k.add(x > 0 ? M.lampGreen : M.lampRed, lampG(0.9), place(p.at.x + x * (t - 0.5), p.at.y + y * (t - 0.5), p.at.z + z));
        }
        // Small dishes and whip antennas on short masts, at intervals along the truss.
        for (let z = -p.half!.z + 300; z < p.half!.z - 100; z += 900) {
          const s = rnd() < 0.5 ? 1 : -1;
          const base = V(p.at.x, p.at.y + s * t, p.at.z + z);
          k.add(M.metal, cylG(0.3, 0.3, 1.2, 6), place(base.x, base.y + s * 0.6, base.z, V(0, s, 0)));
          const dish = sphereG(3.5, 16, 4).scale(1, 0.25, 1);
          k.add(M.white, dish, place(base.x, base.y + s * 1.8, base.z, V(0, s, 0)));
          k.add(M.metal, cylG(0.08, 0.08, 4, 4), place(base.x + 3, base.y + s * 2, base.z, V(0, s, 0)));
        }
      }
    } else if (p.shape === 'box' && p.mat === 'radiator') radiator(k, p, C.truss);
    else if (p.shape === 'box' && p.mat === 'metal') bracket(k, p, C.truss);
    else if (p.shape === 'box') k.add(M.dark, boxG(2 * p.half!.x, 2 * p.half!.y, 2 * p.half!.z), place(p.at.x, p.at.y, p.at.z));
    else if (p.shape === 'ball') ball(k, p);
    else if (p.shape === 'cyl') cylinder(k, p, rnd);
  }
  hoops(still, C.parts.filter((p) => p.shape === 'hoop'));

  // Struts from the truss out to the rim of whatever sits at the bow (thin: drawn, not solid).
  const bow = C.parts[0];
  if (bow.r2 === undefined) {
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      const from = V(0, 0, bow.at.z - 300), to = V(0.85 * bow.r! * Math.cos(a), 0.85 * bow.r! * Math.sin(a), bow.at.z - bow.len!);
      thin.add(M.member, rodG(from, to, 2.5, 8));
    }
  }

  // Berths: collar and neck at the port, a ranging board just forward of it with the berth's number, a clamp rail along the
  // truss behind it, a lamp out beyond it.
  for (const port of stationPorts(body)) {
    const p = toStation(port.pos);
    const rho = Math.hypot(p.x, p.y), ux = p.x / rho, uy = p.y / rho;
    // Board axes as seen from astern (looking forward along +z): up is outward from the truss.
    const up = V(ux, uy, 0), n = V(0, 0, -1), side = up.clone().cross(n);
    const F = (c: THREE.Vector3) => new THREE.Matrix4().makeBasis(side, up, n).setPosition(c);
    const B = 13;
    const disc = new THREE.CircleGeometry(B, 64);
    const uv = disc.attributes.uv as THREE.BufferAttribute;
    for (let q = 0; q < uv.count; q++) uv.setY(q, 1 - uv.getY(q));
    thin.add(boardMat(B), disc, F(V(p.x, p.y, p.z + 3.8)));
    thin.add(M.digits, numberG(port.name ?? '', 3.4), F(V(p.x - ux * 10.2 + side.x * 0, p.y - uy * 10.2, p.z + 3.7)));
    still.add(M.metal, torusG(3.2, 0.5, 8, 32), F(V(p.x, p.y, p.z)));
    still.add(M.dark, cylG(3, 3, 4, 24, true).rotateX(Math.PI / 2).translate(p.x, p.y, p.z + 2));
    for (let q = 0; q < 4; q++) {
      const a = (q * Math.PI) / 2 + Math.PI / 4;
      still.add(M.hazard, boxG(0.8, 0.8, 1.6), F(V(p.x + 4.3 * (side.x * Math.cos(a) + ux * Math.sin(a)), p.y + 4.3 * (side.y * Math.cos(a) + uy * Math.sin(a)), p.z + 1)));
    }
    // A floodlight at the bracket's tip, red and green either side of it.
    still.add(M.lampWhite, boxG(1.6, 1.6, 0.8), F(V(p.x + ux * 7, p.y + uy * 7, p.z + 3.6)));
    for (const s of [-1, 1]) still.add(s < 0 ? M.lampRed : M.lampGreen, lampG(0.7), place(p.x + ux * 7 + side.x * s * 4.2, p.y + uy * 7 + side.y * s * 4.2, p.z + 3.4));
    // The rail a berthed ship is clamped along, close in to the truss, with two clamp carriages.
    const rx = ux * (C.truss + 2.6), ry = uy * (C.truss + 2.6);
    still.add(M.metal, boxG(ux ? 2.6 : 5, uy ? 2.6 : 5, 110), place(rx, ry, p.z - 55));
    for (const z of [-25, -80]) still.add(M.hazard, boxG(ux ? 3 : 6.5, uy ? 3 : 6.5, 5), place(rx + ux * 0.3, ry + uy * 0.3, p.z + z));
    const m = new THREE.Object3D();
    m.name = `port-${port.name}`;
    m.position.set(p.x, p.y, p.z);
    m.userData.axis = V(0, 0, -1);
    out.add(m);
  }

  out.add(still.build('carrier'));
  spin.add(turning.build('carrier-habitat'));
  const thinGroup = thin.build('carrier-thin');
  thinGroup.userData.thin = true;
  out.add(thinGroup);

  // The drive's exhaust: shown only while it fires.
  const hoopParts = C.parts.filter((p) => p.shape === 'hoop');
  const last = hoopParts[hoopParts.length - 1], first = hoopParts[0];
  const long = 14 * first.r!;
  const flame = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25 * last.r!, 0.9 * first.r!, long, 48, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fc4ff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  flame.rotation.x = Math.PI / 2; // narrow end forward, at the nozzle
  flame.position.z = first.at.z - long / 2;
  const core = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08 * last.r!, 0.3 * first.r!, long * 0.7, 32, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  core.rotation.x = Math.PI / 2;
  core.position.z = first.at.z - long * 0.35;
  const drive = new THREE.Group().add(flame, core);
  drive.name = 'drive';
  drive.visible = false;
  drive.userData.thin = true;
  out.add(drive);
  return whole;
}
