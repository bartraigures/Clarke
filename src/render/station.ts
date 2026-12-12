// The wheel stations, in metres, to the shapes the collision code uses
// (sim/collision.ts layout): everything solid stays inside those shapes, and
// what stands proud of them (rails, lamps, clamps, sign boards, containers on
// an apron) is a few metres at most.
//
// Plain working hardware: painted plating with seams and fasteners, windows in
// rows at deck spacing (4 m), recessed radiator troughs, service tracks,
// clamps and lamps, restrained markings. The still parts (core, axle, hub,
// spine) are a warm grey; the turning rings and spokes a cooler white with
// darker sleeves, and a yellow and black collar marks every place where a
// turning part meets a still one.
//
// Detail is in two tiers. What reads from tens of kilometres (the masses, the
// window bands, the targets, numbers and lamps) is always drawn, merged into
// one mesh per material. What only reads close in (collars, clamps, rails,
// containers, handrails, service arms) is drawn within a few kilometres of
// each docking face (structkit nearOnly).
import * as THREE from 'three/webgpu';
import { releaseGeometryAfterUpload } from './release';
import { layout, toStation, wheelAngle } from '../sim/collision';
import { stationPorts } from '../sim/docking';
import { isCarrier } from '../sim/carrier';
import type { Body } from '../sim/system';
import { buildCarrier } from './carrier';
import {
  Kit, lampG, bandStack, inside, blinkMat, boxG, cylG, digitsMat, frame, hazardMat, lampMat, nearOnly, numberG, place, plainMat,
  plateMat, polyFace, polyRing, radiatorMat, rodG, targetTextures, torusG, windowMat, annulusG, type Band,
} from './structkit';

/** Detail near the docking faces is drawn within this distance of each face's middle, m. */
export const NEAR_RANGE = 3500;

const lazy = <T>(make: () => T) => {
  let v: T | undefined;
  return () => (v ??= make());
};

/** The stations' materials, shared by all of them. */
const MAT = lazy(() => {
  const strobe = blinkMat(0xffffff, 9);
  return {
    still: plateMat(0xd0cabd),
    stillDark: plateMat(0x7a7873),
    rot: plateMat(0xdcdfe1),
    rotDark: plateMat(0x646a72),
    stillWin: windowMat(0xc6c0b3),
    rotWin: windowMat(0xd4d7d9),
    radiator: radiatorMat(0xd2d4d6, 0),
    machine: plainMat(0x55585d, 0.55, 0.5),
    rail: plainMat(0x8b8e93, 0.45, 0.65),
    paintYellow: plainMat(0x8f7420, 0.7, 0.15),
    board: plainMat(0x262729, 0.85, 0.1),
    cargo: plainMat(0xffffff, 0.75, 0.2),
    hazard: hazardMat(),
    digits: digitsMat(1.5),
    lampWhite: lampMat(0xfff1d6, 5),
    lampRed: lampMat(0xff3020, 4),
    lampGreen: lampMat(0x30ff60, 4),
    lampAmber: lampMat(0xffb347, 3),
    strobe,
  };
});

/** Muted container paints. */
const CARGO = [0x7a3b2e, 0x2f4a5e, 0x8a8d90, 0xb8b2a2, 0x5a6b45, 0x9a6a2a, 0x4b4e52];

/** A ranging target's material, for a target of this radius. Matte, so the ship's floodlights do not wash it out; the lamps glow. */
const targetMats = new Map<number, THREE.MeshStandardMaterial>();
function targetMat(radius: number): THREE.MeshStandardMaterial {
  let m = targetMats.get(radius);
  if (!m) {
    const t = targetTextures(radius);
    m = new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.glow, emissive: 0xffffff, emissiveIntensity: 3, roughness: 0.92, metalness: 0 });
    targetMats.set(radius, m);
  }
  return m;
}

const seedOf = (body: Body) => [...body.def.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** A disc facing +z with UVs 0..1 across it, v running down the picture (row 0 at the top, +y). */
function pictureDiscG(r: number, sides = 96): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(r, sides);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - uv.getY(k));
  return g;
}

/**
 * A flat rectangle: corner o, edges along eu (lenU m) and ev (lenV m), facing
 * n; cut into cells of about `cell` m. UVs are metres along eu and ev, plus
 * the offsets.
 */
function sheet(o: THREE.Vector3, eu: THREE.Vector3, ev: THREE.Vector3, lenU: number, lenV: number, n: THREE.Vector3, cell = 80, u0 = 0, v0 = 0): THREE.BufferGeometry {
  const nu = Math.max(1, Math.min(96, Math.ceil(lenU / cell))), nv = Math.max(1, Math.min(96, Math.ceil(lenV / cell)));
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const u = (lenU * i) / nu, v = (lenV * j) / nv;
      pos.push(o.x + eu.x * u + ev.x * v, o.y + eu.y * u + ev.y * v, o.z + eu.z * u + ev.z * v);
      nrm.push(n.x, n.y, n.z);
      uv.push(u0 + u, v0 + v);
    }
  }
  const flip = new THREE.Vector3().crossVectors(eu, ev).dot(n) < 0;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      if (flip) idx.push(a, d, b, a, c, d);
      else idx.push(a, b, d, a, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Where a docking bay is: its port, the face's outward normal, which way is "up" on its target, its number and target radius. */
interface Bay { port: THREE.Vector3; n: THREE.Vector3; up: THREE.Vector3; name: string; tR: number }

/** A marker at each port (not drawn) so the model can be checked against the sim: "port-01" etc. */
function portMarker(out: THREE.Object3D, b: Bay): void {
  const m = new THREE.Object3D();
  m.name = `port-${b.name}`;
  m.position.copy(b.port);
  m.userData.axis = b.n.clone();
  out.add(m);
}

/**
 * A docking bay on a flat face: a ranging target on a 0.3 m plinth, the
 * bay's number on a lit board beside it on the "up" side, floodlight posts
 * either side; close in, the port's collar and neck, four latches, a folded
 * service arm, handrails at the board, containers and a service pod on the
 * apron.
 */
function addBay(far: Kit, near: Kit, b: Bay, rnd: () => number): void {
  const M = MAT();
  const n = b.n.clone().normalize(), up = b.up.clone().normalize(), side = new THREE.Vector3().crossVectors(up, n);
  const o = b.port.clone().addScaledVector(n, -4); // the face under the port
  const at = (s: number, u: number, h: number) => o.clone().addScaledVector(side, s).addScaledVector(up, u).addScaledVector(n, h);
  const F = (p: THREE.Vector3) => frame(p, side, up, n);
  const tR = b.tR;
  // Target on its plinth.
  far.add(targetMat(tR), pictureDiscG(tR), F(at(0, 0, 0.3)));
  far.add(M.stillDark, cylG(tR, tR, 0.3, 64, true, 999), frame(at(0, 0, 0.15), side, n, up.clone().negate()));
  // The number, on a lit board.
  const hN = Math.max(6, Math.min(12, tR * 0.2)), bw = hN * 0.62 * b.name.length + 0.5 * hN, bh = hN * 1.3;
  const sb = at(0, tR + bh / 2 + 4, 0);
  far.add(M.board, boxG(bw, bh, 0.8), F(sb.clone().addScaledVector(n, 0.45)));
  far.add(M.digits, numberG(b.name, hN), F(sb.clone().addScaledVector(n, 0.97)));
  // Floodlight posts either side of the target, heads angled in.
  for (const s of [-1, 1]) {
    const p = at(s * (tR + 4), 0, 0);
    far.add(M.machine, boxG(0.6, 0.6, 3), F(p.clone().addScaledVector(n, 1.5)));
    far.add(M.lampWhite, boxG(1.8, 1.2, 0.5), F(p.clone().addScaledVector(n, 3.1)));
    // Red and green either side, as a ship's running lights.
    far.add(s < 0 ? M.lampRed : M.lampGreen, lampG(0.6), F(at(s * (tR + 4), tR * 0.5, 0.6)));
  }
  // ---- close in
  near.add(M.rail, torusG(3.2, 0.5, 8, 32), F(b.port));
  near.add(M.machine, cylG(3, 3, 4, 24, true), place(o.x + n.x * 2, o.y + n.y * 2, o.z + n.z * 2, n));
  near.add(M.hazard, annulusG(tR, tR + 1.6, 96), F(at(0, 0, 0.06)));
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    near.add(M.paintYellow, boxG(0.8, 0.8, 1.6), F(at(4.4 * Math.cos(a), 4.4 * Math.sin(a), 0.3 + 3.2)));
  }
  // Service arm, folded along the diagonal between two arms of the cross.
  const d = side.clone().add(up).normalize();
  const a0 = at(0, 0, 1.2).addScaledVector(d, 12), a1 = at(0, 0, 1.2).addScaledVector(d, tR - 6);
  near.add(M.machine, rodG(a0, a1, 0.5, 6));
  near.add(M.machine, boxG(2, 2, 1.2), F(a1.clone().addScaledVector(n, -0.3)));
  // Handrails along the board's foot, posts every 2 m (a person's height for scale).
  const rail0 = sb.clone().addScaledVector(up, -bh / 2 - 1.5);
  for (let x = -bw / 2; x <= bw / 2 + 0.01; x += 2) near.add(M.rail, cylG(0.04, 0.04, 1.1, 5, true), place(rail0.x + side.x * x + n.x * 0.55, rail0.y + side.y * x + n.y * 0.55, rail0.z + side.z * x + n.z * 0.55, n));
  near.add(M.rail, rodG(rail0.clone().addScaledVector(side, -bw / 2).addScaledVector(n, 1.1), rail0.clone().addScaledVector(side, bw / 2).addScaledVector(n, 1.1), 0.05, 5));
  // Containers and a service pod on the apron beside the board.
  for (const s of [-1, 1]) {
    const n2 = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < n2; k++) {
      const c = at(s * (bw / 2 + 9 + k * 2.9), tR + 6, 1.3);
      near.add(M.cargo, boxG(2.6, 12.2, 2.6), F(c), CARGO[Math.floor(rnd() * CARGO.length)]);
    }
  }
  const pod = at(-(tR * 0.75), tR * 0.75, 1.3);
  near.add(M.stillDark, boxG(4, 2.6, 2.6), F(pod));
  near.add(M.lampAmber, boxG(2.2, 0.08, 0.5), F(pod.clone().addScaledVector(up, -1.32).addScaledVector(n, 0.3)));
}

/** Recess depths along a 12-sided core's side: a band set in by d along the side's normal is at circumradius r - d / cos 15. */
const inset = (r: number, d: number, n: number) => r - d / Math.cos(Math.PI / n);

/**
 * A stack along z of flush plating with recessed bands, from z0 to z1:
 * features are [centre z, height, kind] with kind window or radiator.
 */
function sideBands(z0: number, z1: number, r: number, n: number, features: [number, number, 'win' | 'rad'][], flush: THREE.Material, win: THREE.Material): Band[] {
  const M = MAT();
  const fs = features.map(([c, h, k]) => [Math.max(z0, c - h / 2), Math.min(z1, c + h / 2), k] as const).sort((a, b) => a[0] - b[0]);
  const out: Band[] = [];
  let z = z0;
  for (const [a, b, k] of fs) {
    if (a > z) out.push({ z0: z, z1: a, r, mat: flush });
    out.push({ z0: a, z1: b, r: inset(r, k === 'win' ? 1.6 : 2.4, n), mat: k === 'win' ? win : M.radiator });
    z = b;
  }
  if (z < z1) out.push({ z0: z, z1, r, mat: flush });
  return out;
}

/**
 * Build a station, in metres: a still twelve-sided core with docking bays on
 * its two faces (the station's z axis), and two habitat rings turning on an
 * axle through it (the x axis). The rings are the groups "ring+" and "ring-".
 */
export function buildStation(body: Body): THREE.Group {
  // Its vertex arrays are let go once it is drawn (render/release.ts: never changed or read back).
  return releaseGeometryAfterUpload(buildStationModel(body));
}
function buildStationModel(body: Body): THREE.Group {
  if (isCarrier(body)) return buildCarrier(body);
  const L = layout(body);
  if (L.design === 'spine') return buildSpine(body);
  const M = MAT();
  const seed = seedOf(body), rnd = rng(seed);
  // Modelled in the station's own axes, then turned to its fixed attitude (axle to the north).
  const whole = new THREE.Group();
  whole.name = `station-${body.def.id}`;
  const out = new THREE.Group();
  out.rotation.y = -Math.PI / 2;
  whole.add(out);
  const far = new Kit(seed);
  const H = L.coreHalf, Rc = 0.98 * L.coreR, rin = Rc * Math.cos(Math.PI / 12);
  const lamp = (mat: THREE.Material, p: THREE.Vector3, r = 1.2) => far.add(mat, lampG(r), place(p.x, p.y, p.z));

  // ---- the still core: twelve sides with window bands and radiator troughs, corners at multiples of 30 degrees
  const fH = (f: number) => f * H;
  const feats: [number, number, 'win' | 'rad'][] = [
    [0, 16, 'win'], [fH(0.3), 16, 'win'], [-fH(0.3), 16, 'win'], [fH(0.82), 16, 'win'], [-fH(0.82), 16, 'win'],
    [fH(0.56), fH(0.18), 'rad'], [-fH(0.56), fH(0.18), 'rad'],
  ];
  bandStack(far, [
    { z0: -H, z1: -H + 6, r: Rc, mat: M.stillDark },
    ...sideBands(-H + 6, H - 6, Rc, 12, feats, M.still, M.stillWin),
    { z0: H - 6, z1: H, r: Rc, mat: M.stillDark },
  ], 12, 0, false, M.stillDark);
  // Running lights round the core's rims and strobes at its corners.
  for (let k = 0; k < 12; k++) {
    const a = (k * Math.PI) / 6;
    for (const s of [1, -1]) {
      lamp(M.strobe, V(Rc * Math.cos(a), Rc * Math.sin(a), s * (H - 1)), 1.6);
      const b = a + Math.PI / 12;
      lamp(s > 0 ? M.lampGreen : M.lampRed, V(rin * Math.cos(b), rin * Math.sin(b), s * (H - 3)), 1.2);
    }
  }

  // ---- the faces: plating, a machinery well at the middle, a dark frame at the rim, and twelve bays
  const ports = stationPorts(body).map((p) => ({ ...p, pos: toStation(p.pos), axis: toStation(p.axis) }));
  const ring = 0.62 * L.coreR, spacing = 2 * ring * Math.sin(Math.PI / 12);
  const tR = [60, 50, 40, 30, 25].find((r) => 2 * r <= 0.95 * spacing && ring + r + 30 < rin) ?? 20;
  const rWell = Math.min(0.17 * L.coreR, ring - tR - 20);
  const nears: Kit[] = [];
  for (const sign of [1, -1]) {
    const near = new Kit(seed + (sign > 0 ? 1 : 2));
    nears.push(near);
    // The face is built facing +z and turned over for the south face (which flips y).
    const turn = sign > 0 ? new THREE.Matrix4().makeTranslation(0, 0, H) : new THREE.Matrix4().makeRotationX(Math.PI).premultiply(new THREE.Matrix4().makeTranslation(0, 0, -H));
    far.add(M.still, polyFace(12, Rc - 10, rWell + 4, 0, 10, 4), turn);
    far.add(M.stillDark, polyRing(12, Rc - 10, Rc, 0, 1, 1), turn);
    far.add(M.hazard, annulusG(rWell, rWell + 4, 64), turn);
    // Machinery well: 6 m deep, ribbed floor, a hatch in the middle.
    bandStack(far, [{ z0: -6, z1: 0, r: rWell, mat: M.stillDark }], 64, 0, true, undefined, turn);
    const floor = polyFace(64, rWell, rWell * 0.18, 0, 3, 1);
    floor.translate(0, 0, -6);
    far.add(M.machine, floor, turn);
    far.add(M.stillDark, cylG(rWell * 0.18, rWell * 0.18, 1.5, 32).rotateX(Math.PI / 2).translate(0, 0, -5.25), turn);
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6 + Math.PI / 12;
      const rib = boxG(rWell * 0.8, 3, 2.5).translate(rWell * 0.58, 0, -4.75).applyMatrix4(new THREE.Matrix4().makeRotationZ(a));
      far.add(M.machine, rib, turn);
    }
    // Service tracks between the bays: two kerbs and a line of amber lamps, out along each corner line.
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6, c = Math.cos(a), s = Math.sin(a);
      const r0 = rWell + 10, r1 = rin - 14;
      for (const off of [-4, 4]) {
        near.add(M.rail, boxG(r1 - r0, 0.6, 0.5).translate((r0 + r1) / 2, off, 0.25).applyMatrix4(new THREE.Matrix4().makeRotationZ(a)), turn);
      }
      for (let r = r0; r <= r1; r += 25) {
        const p = V(r * c, r * s, 0.2).applyMatrix4(turn);
        far.add(M.lampAmber, boxG(0.8, 0.8, 0.4), place(p.x, p.y, p.z));
      }
    }
    for (const p of ports.filter((q) => Math.sign(q.pos.z) === sign)) {
      const port = V(p.pos.x, p.pos.y, p.pos.z), n = V(0, 0, sign);
      const outward = V(p.pos.x, p.pos.y, 0).normalize();
      const bay: Bay = { port, n, up: outward, name: p.name ?? '', tR };
      addBay(far, near, bay, rnd);
      portMarker(out, bay);
    }
  }

  // ---- the axle (still), from each side of the core to the ends of the rings, with pipe runs, frames and collars
  const X = L.ringX + L.ringWide / 2, xa = rin - 20;
  const alongX = (g: THREE.BufferGeometry) => g.rotateZ(-Math.PI / 2); // a part built along y, laid along x
  for (const s of [1, -1]) {
    const x0 = s * xa, x1 = s * X, mid = (x0 + x1) / 2, len = Math.abs(x1 - x0);
    far.add(M.still, alongX(cylG(L.axleR, L.axleR, len, 48, true)).translate(mid, 0, 0));
    // Frames every 48 m.
    for (let x = xa + 24; x < X - 10; x += 48) far.add(M.stillDark, alongX(torusG(L.axleR, 0.9, 6, 48).rotateX(Math.PI / 2)).translate(s * x, 0, 0));
    // Four pipe runs along it.
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2, rr = L.axleR + 1.3;
      far.add(M.rail, alongX(cylG(1.1, 1.1, len, 8, true)).translate(mid, rr * Math.cos(a), rr * Math.sin(a)));
    }
    // Where it leaves the core: a housing collar.
    far.add(M.stillDark, alongX(cylG(L.axleR + 3, L.axleR + 3, 40, 48)).translate(s * (rin + 10), 0, 0));
    // Still collars, yellow and black, either side of the ring's turning sleeve.
    const sleeve = L.spoke + 5;
    for (const e of [-1, 1]) {
      far.add(M.hazard, alongX(cylG(L.axleR + 3, L.axleR + 3, 6, 48, true)).translate(s * (L.ringX + e * (sleeve + 4)), 0, 0));
      far.add(M.stillDark, alongX(cylG(L.axleR + 2.6, L.axleR + 2.6, 6.4, 48)).translate(s * (L.ringX + e * (sleeve + 4)), 0, 0));
    }
    // End cap: a dark disc, an antenna stub, a strobe.
    far.add(M.stillDark, polyFace(48, L.axleR, 4, 0, 2, 1).rotateY((s * Math.PI) / 2).translate(x1, 0, 0));
    far.add(M.rail, alongX(cylG(0.4, 0.4, 3, 6)).translate(x1 + s * 1.5, 0, 0));
    lamp(M.strobe, V(x1 + s * 3, 0, 0), 1.4);
  }

  const turning = addRings(out, body, L.axleR, seed);
  out.add(far.build('station-far'));
  for (const [k, near] of nears.entries()) {
    const sign = k === 0 ? 1 : -1;
    out.add(nearOnly(near.build('station-near'), V(0, 0, sign * H), NEAR_RANGE + L.coreR));
  }
  whole.userData.turning = turning;
  return whole;
}

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/**
 * The two turning habitat rings, as groups named "ring+" and "ring-": the
 * band with recessed window and radiator courses round its outside, decks of
 * windows on its side walls and inner face, three spokes (six arms) with
 * windows down their sides and lift rails, a turning sleeve where they meet
 * the still axle or hub (radius `hub0`), and lamps round both rims.
 */
function addRings(out: THREE.Group, body: Body, hub0: number, seed: number): THREE.Group[] {
  const L = layout(body), M = MAT();
  const ro = L.R + L.ringThick / 2, ri = L.R - L.ringThick / 2, W = L.ringWide, S = 256;
  const groups: THREE.Group[] = [];
  for (const sign of [1, -1]) {
    const spin = new THREE.Group();
    spin.name = sign > 0 ? 'ring+' : 'ring-';
    spin.userData = { axis: L.ringAxis, sign };
    spin.position[L.ringAxis] = sign * L.ringX;
    // Built round the y axis, then laid over so that axis is the one the ring turns about.
    const g = new THREE.Group();
    if (L.ringAxis === 'x') g.rotation.z = Math.PI / 2;
    else g.rotation.x = Math.PI / 2;
    spin.add(g);
    const k = new Kit(seed + (sign > 0 ? 11 : 12));
    // Kit parts are built round z, so lay z onto y.
    const zy = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    // Outside: plating, two radiator courses and a window course, each recessed.
    const h = W / 2;
    const outer: Band[] = [
      { z0: -h, z1: -0.86 * h, r: ro, mat: M.rotDark },
      { z0: -0.86 * h, z1: -0.62 * h, r: ro, mat: M.rot },
      { z0: -0.62 * h, z1: -0.3 * h, r: ro - 2.4, mat: M.radiator },
      { z0: -0.3 * h, z1: -0.1 * h, r: ro, mat: M.rot },
      { z0: -0.1 * h, z1: 0.1 * h, r: ro - 1.4, mat: M.rotWin },
      { z0: 0.1 * h, z1: 0.3 * h, r: ro, mat: M.rot },
      { z0: 0.3 * h, z1: 0.62 * h, r: ro - 2.4, mat: M.radiator },
      { z0: 0.62 * h, z1: 0.86 * h, r: ro, mat: M.rot },
      { z0: 0.86 * h, z1: h, r: ro, mat: M.rotDark },
    ];
    bandStack(k, outer, S, 0, false, M.rotDark, zy);
    // Inside face (towards the axis): windows, with plain courses at the edges.
    bandStack(k, [
      { z0: -h, z1: -0.7 * h, r: ri, mat: M.rot },
      { z0: -0.7 * h, z1: 0.7 * h, r: ri + 1.2, mat: M.rotWin },
      { z0: 0.7 * h, z1: h, r: ri, mat: M.rot },
    ], S, 0, true, M.rotDark, zy);
    // Side walls: decks of windows following the circles, a dark frame course at the rims.
    for (const s of [1, -1]) {
      const wall = annulusG(ri + 4, ro - 4, S, Math.max(1, Math.round((ro - ri) / 24)));
      const rim = (r0: number, r1: number) => annulusG(r0, r1, S, 1);
      const m = new THREE.Matrix4().makeTranslation(0, 0, s * h).premultiply(zy);
      if (s < 0) m.multiply(new THREE.Matrix4().makeRotationX(Math.PI));
      k.add(M.rotWin, wall, m);
      k.add(M.rotDark, rim(ri, ri + 4), m.clone());
      k.add(M.rotDark, rim(ro - 4, ro), m.clone());
    }
    // Spokes: six arms from the sleeve to the ring, windows on their sides, plain on their faces, lift rails down each face.
    const sp = L.spoke, len = ri - (hub0 + 3);
    for (let a = 0; a < 6; a++) {
      const th = (a * Math.PI) / 3, c = Math.cos(th), sn = Math.sin(th);
      const mid = hub0 + 3 + len / 2;
      // Built along y, then laid along local x and turned to angle th: windows on its +-x sides (which face along the axis, seen as
      // the wheel is seen face on), plain plating and lift rails on its +-z faces (round the wheel).
      const turn = new THREE.Matrix4().makeRotationY(-th).multiply(new THREE.Matrix4().makeRotationZ(-Math.PI / 2));
      const shift = new THREE.Matrix4().makeTranslation(mid * c, 0, mid * sn);
      const arm = (geo: THREE.BufferGeometry) => geo.applyMatrix4(turn).applyMatrix4(shift);
      k.add(M.rotWin, arm(sheet(V(sp, -len / 2, -sp), V(0, 1, 0), V(0, 0, 1), len, 2 * sp, V(1, 0, 0))));
      k.add(M.rotWin, arm(sheet(V(-sp, -len / 2, -sp), V(0, 1, 0), V(0, 0, 1), len, 2 * sp, V(-1, 0, 0))));
      for (const z of [-1, 1]) {
        k.add(M.rot, arm(sheet(V(-sp, -len / 2, z * sp), V(0, 1, 0), V(1, 0, 0), len, 2 * sp, V(0, 0, z))));
        for (const x of [-0.35, 0.35]) k.add(M.rail, arm(boxG(1.2, len - 8, 1.2).translate(x * sp, 0, z * (sp + 0.6))));
      }
      // Root collars where the arm meets the sleeve and the ring.
      k.add(M.rotDark, arm(boxG(2 * sp + 3, 8, 2 * sp + 3).translate(0, -len / 2 + 4, 0)));
      k.add(M.rotDark, arm(boxG(2 * sp + 3, 8, 2 * sp + 3).translate(0, len / 2 - 4, 0)));
    }
    // The turning sleeve on the still axle or hub, with dark blocks to show it turning.
    k.add(M.rotDark, cylG(hub0 + 2.5, hub0 + 2.5, 2 * sp + 10, 64, true));
    for (let q = 0; q < 8; q++) {
      const a = (q * Math.PI) / 4;
      k.add(M.machine, boxG(6, 2 * sp + 10, 1.5), place((hub0 + 3) * Math.cos(a), 0, (hub0 + 3) * Math.sin(a), undefined, -a + Math.PI / 2));
    }
    // Lamps round both rims: red steady every 10 degrees, white strobes at the spoke ends.
    for (let q = 0; q < 36; q++) {
      const a = (q * Math.PI) / 18;
      for (const s of [1, -1]) {
        const p = V(ro * Math.cos(a), s * (h + 0.6), ro * Math.sin(a));
        k.add(q % 6 === 0 ? M.strobe : M.lampRed, lampG(q % 6 === 0 ? 2.2 : 1.6), place(p.x, p.y, p.z));
      }
    }
    g.add(k.build('ring-hull'));
    out.add(spin);
    groups.push(spin);
  }
  return groups;
}

/**
 * The spine station: a long square spine with bays down its four sides at
 * both ends, cargo wells between them, a control block at each tip, and the
 * two rings turning round a hub at its middle.
 */
function buildSpine(body: Body): THREE.Group {
  const L = layout(body), M = MAT();
  const seed = seedOf(body), rnd = rng(seed);
  const whole = new THREE.Group();
  whole.name = `station-${body.def.id}`;
  const out = new THREE.Group();
  out.rotation.y = -Math.PI / 2;
  whole.add(out);
  const far = new Kit(seed);
  const a = L.spineWide, S = L.spineHalf;
  const Zh = L.ringX + L.ringWide / 2 + 0.03 * L.R;
  const tR = Math.min(60, Math.floor((a - 18) / 5) * 5);
  const block = 0.9 * a; // the control block at each tip
  const winW = 10, depthWin = 1.2;
  const lamp = (mat: THREE.Material, p: THREE.Vector3, r = 1.2) => far.add(mat, lampG(r), place(p.x, p.y, p.z));
  const Z = V(0, 0, 1);
  const portZ = [0.7, 1.05, 1.4, 1.75, 2.1].map((f) => f * L.R);
  const wellHalf = (0.35 * L.R - 2 * (tR + 28)) / 2;
  const wells = [0.875, 1.225, 1.575, 1.925].map((f) => f * L.R);
  const wd = Math.min(16, 0.25 * a), wu = a - winW - 8; // well depth, and half its width across
  const nears = new Map<string, Kit>();

  for (const [nx, ny] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
    const n = V(nx, ny, 0), t = V(-ny, nx, 0); // outward normal, and across the face
    const P = (u: number, z: number, h = 0) => n.clone().multiplyScalar(a + h).addScaledVector(t, u).addScaledVector(Z, z);
    for (const end of [1, -1]) {
      const near = new Kit(seed + 100 + nears.size);
      nears.set(`${nx},${ny},${end}`, near);
      // Along this half of the face, from the hub to the control block (z measured outward from the middle).
      const z0 = Zh - 2, z1 = S - block;
      const Zs = (z: number) => end * z;
      // A run of face from za to zb (outward distances), across u from ua to ub, at height h.
      const flat = (mat: THREE.Material, ua: number, ub: number, za: number, zb: number, h = 0) => {
        const lo = Math.min(Zs(za), Zs(zb));
        far.add(mat, sheet(P(ua, lo, h), t, Z, ub - ua, Math.abs(zb - za), n, 80, ua, lo));
      };
      // Walls of a recess: along z at u (facing +t or -t), and across u at z (facing along z).
      const wallZ = (mat: THREE.Material, u: number, facing: number, za: number, zb: number, d: number) => {
        const lo = Math.min(Zs(za), Zs(zb));
        far.add(mat, sheet(P(u, lo, -d), Z, n, Math.abs(zb - za), d, t.clone().multiplyScalar(facing), 80, lo, 0));
      };
      const wallU = (mat: THREE.Material, z: number, facing: number, ua: number, ub: number, d: number) => {
        far.add(mat, sheet(P(ua, Zs(z), -d), t, n, ub - ua, d, Z.clone().multiplyScalar(facing * end), 80, ua, 0));
      };
      // Corner frames and the recessed window courses along both edges.
      for (const e of [-1, 1]) {
        const ua = e > 0 ? a - 2 : -a, ub = e > 0 ? a : -a + 2;
        flat(M.stillDark, ua, ub, z0, S);
        const wa = e > 0 ? a - 2 - winW : -a + 2, wb = wa + winW;
        flat(M.stillWin, wa, wb, z0, z1, -depthWin);
        wallZ(M.stillDark, wa, 1, z0, z1, depthWin);
        wallZ(M.stillDark, wb, -1, z0, z1, depthWin);
        wallU(M.stillDark, z1, -1, wa, wb, depthWin);
      }
      // The middle of the face: plating, with cargo wells between the bays.
      const mu0 = -a + 2 + winW, mu1 = a - 2 - winW;
      let z = z0;
      const wellsHere = [...wells, (Zh + portZ[0] - tR - 30) / 2].filter((c) => c - wellHalf > z0 + 10).sort((p, q) => p - q);
      for (const c of wellsHere) {
        const half = c < portZ[0] ? Math.min(wellHalf, (portZ[0] - tR - 30 - Zh) / 2) : wellHalf;
        if (half < 30) continue;
        const wa = c - half, wb = c + half;
        flat(M.still, mu0, mu1, z, wa);
        // Margins either side of the well, its floor and walls.
        flat(M.still, mu0, -wu, wa, wb);
        flat(M.still, wu, mu1, wa, wb);
        flat(M.machine, -wu, wu, wa, wb, -wd);
        wallZ(M.stillDark, -wu, 1, wa, wb, wd);
        wallZ(M.stillDark, wu, -1, wa, wb, wd);
        wallU(M.stillDark, wa, 1, -wu, wu, wd);
        wallU(M.stillDark, wb, -1, -wu, wu, wd);
        // Gantry bridges across the well (on rails flush with the face), yellow.
        for (const f of [0.3, 0.7]) {
          const zc = Zs(wa + (wb - wa) * f);
          far.add(M.paintYellow, boxG(4, 2 * wu + 6, 2.2), frame(P(0, zc, 1.1), Z, t, n));
          far.add(M.machine, boxG(5, 6, 2), frame(P(wu * (f - 0.5), zc, -1), Z, t, n));
        }
        for (const u of [-wu - 2, wu + 2]) near.add(M.rail, boxG(0.6, 2 * half, 0.4), frame(P(u, Zs(c), 0.2), t, Z, n));
        // Containers racked in the well, three tiers at most, colours muted.
        // About 250 containers a well whatever its size (a big station's wells are fuller looking from afar, not more costly).
        const across = Math.floor((2 * wu - 4) / 2.9), along = Math.floor((2 * half - 8) / 12.8);
        const fill = Math.min(0.4, 125 / (across * along));
        for (let i = 0; i < along; i++) {
          for (let j = 0; j < across; j++) {
            const tiers = rnd() < fill ? 1 + Math.floor(rnd() * 3) : 0;
            for (let q = 0; q < tiers; q++) {
              const p = P(-wu + 2 + 1.45 + j * 2.9, Zs(wa + 4 + 6.4 + i * 12.8), -wd + 1.3 + q * 2.65);
              near.add(M.cargo, boxG(2.6, 12.2, 2.6), frame(p, t, Z, n), CARGO[Math.floor(rnd() * CARGO.length)]);
            }
          }
        }
        z = wb;
      }
      flat(M.still, mu0, mu1, z, z1);
      // The control block at the tip: windows all across, a frame course, beacons.
      flat(M.stillWin, -a + 2, a - 2, z1, S - 4);
      flat(M.stillDark, -a + 2, a - 2, S - 4, S);
      // Bays.
      for (const zc of portZ) {
        const port = n.clone().multiplyScalar(a + 4).addScaledVector(Z, end * zc);
        const name = stationPorts(body).find((p) => {
          const q = toStation(p.pos);
          return Math.abs(q.x - port.x) < 0.5 && Math.abs(q.y - port.y) < 0.5 && Math.abs(q.z - port.z) < 0.5;
        })?.name ?? '';
        const bay: Bay = { port, n, up: V(0, 0, -end), name, tR };
        addBay(far, near, bay, rnd);
        portMarker(out, bay);
      }
      // Lamps along the edges every 50 m.
      for (let zz = z0 + 25; zz < S; zz += 50) for (const e of [-1, 1]) lamp(M.lampAmber, P(e * (a - 1), Zs(zz), 0.4), 0.8);
    }
  }
  // Tips: end faces with windows, a dish and an antenna, strobes at the corners.
  for (const end of [1, -1]) {
    const m = new THREE.Matrix4().makeTranslation(0, 0, end * S);
    if (end < 0) m.multiply(new THREE.Matrix4().makeRotationX(Math.PI));
    far.add(M.stillWin, sheet(V(-a, -a, 0), V(1, 0, 0), V(0, 1, 0), 2 * a, 2 * a, V(0, 0, 1)), m);
    // A dish lying in the face, its bowl open outward: a cap of a sphere whose centre is out beyond the face.
    const rd = Math.min(0.3 * a, 28), dd = Math.min(3, 0.25 * rd), rho = (rd * rd + dd * dd) / (2 * dd);
    const dish = inside(new THREE.SphereGeometry(rho, 32, 6, 0, Math.PI * 2, 0, Math.asin(rd / rho)));
    dish.rotateX(-Math.PI / 2).translate(0, 0, rho + 0.4);
    far.add(M.rot, dish, m);
    far.add(M.rail, cylG(0.5, 0.8, 3, 8).rotateX(Math.PI / 2).translate(0, 0, 1.5), m);
    for (const [x, y] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) lamp(M.strobe, V(x * (a - 1), y * (a - 1), end * (S + 1)), 1.6);
  }
  // The hub: windows round its middle, hazard collars beside the rings' sleeves, plain plating between, end faces.
  const sl = L.spoke + 5;
  const hubBands: Band[] = [];
  const marks = [-Zh, -L.ringX - sl - 8, -L.ringX - sl - 2, -L.ringX + sl + 2, -L.ringX + sl + 8, L.ringX - sl - 8, L.ringX - sl - 2, L.ringX + sl + 2, L.ringX + sl + 8, Zh];
  const mats = [M.still, M.hazard, M.stillDark, M.hazard, M.stillWin, M.hazard, M.stillDark, M.hazard, M.still];
  for (let k = 0; k < mats.length; k++) {
    if (marks[k + 1] > marks[k]) hubBands.push({ z0: marks[k], z1: marks[k + 1], r: mats[k] === M.stillWin ? L.hubR - 1.4 : L.hubR, mat: mats[k] });
  }
  bandStack(far, hubBands, 96, 0, false, M.stillDark);
  for (const end of [1, -1]) {
    const m = new THREE.Matrix4().makeTranslation(0, 0, end * Zh);
    if (end < 0) m.multiply(new THREE.Matrix4().makeRotationX(Math.PI));
    far.add(M.stillDark, polyRing(96, a, L.hubR, 0, 1, 2), m);
    for (let k = 0; k < 12; k++) {
      const q = (k * Math.PI) / 6;
      lamp(k % 3 ? M.lampRed : M.strobe, V((L.hubR - 2) * Math.cos(q), (L.hubR - 2) * Math.sin(q), end * (Zh + 0.8)), 1.4);
    }
  }

  const turning = addRings(out, body, L.hubR, seed);
  out.add(far.build('station-far'));
  for (const [key, near] of nears) {
    const [nx, ny, end] = key.split(',').map(Number);
    out.add(nearOnly(near.build('station-near'), V(nx * a, ny * a, end * 1.4 * L.R), NEAR_RANGE + 0.8 * L.R));
  }
  whole.userData.turning = turning;
  return whole;
}

/** Turn a built station's rings (or a carrier's habitat) to where they are at time t. */
export function spinStation(object: THREE.Object3D, body: Body, t: number): void {
  const a = wheelAngle(body, t);
  for (const name of ['ring+', 'ring-']) {
    const ring = object.getObjectByName(name);
    if (!ring) continue;
    const rate = ring.userData.rate as number | undefined;
    ring.rotation[ring.userData.axis as 'x' | 'z'] = rate === undefined ? ring.userData.sign * a : (rate * t) % (2 * Math.PI);
  }
}
