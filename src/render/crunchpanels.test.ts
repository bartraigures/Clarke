// D2/D3 second pass, on the real Packet model: a radiator cell gone is one panel of its wing (the loose
// panel the cell's size, where it hung, and the cut-out exactly that cell), and a crunch changes nothing
// of the hull farther than dentReach from the dent (no vertex moves, no look reaches).
import { describe, expect, it } from 'vitest';
/* eslint-disable @typescript-eslint/no-explicit-any */
(globalThis as any).document ??= { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self ??= globalThis;
import * as THREE from 'three/webgpu';
import { buildPacket } from './ships/packet';
import { createDamageFx } from './damagefx';
import { crumplePush, dentReach, dentTouches, panelCut, DAMAGE_LOOK } from './damagelook';
import { MarkWatch, panelCell, panelPlace, piecesFor, radiatorWings, type FxShip, type RadiatorSpan } from '../sim/debris';
import { coolRate, dentDepth, dentSize, type Mark } from '../sim/hitmarks';
import { hullFor } from '../sim/hulls';
import { flankPoint } from './damageshow';
import { vec3 } from '../sim/kepler';

const packet = buildPacket();
packet.updateMatrixWorld(true);
const radPts = packet.userData.radPts as number[];
const pts = Array.from({ length: radPts.length / 3 }, (_, i) => vec3(radPts[i * 3], radPts[i * 3 + 1], radPts[i * 3 + 2]));
const RAD: RadiatorSpan = { x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), cells: 24, wings: radiatorWings(pts) };
const gone = (cell: number): Mark => ({ kind: 'gone', part: 'radiators', at: vec3(0, 0, 8), n: vec3(0, 0, 1), size: 1, cell, t: 10, energy: 0, harm: 0.01, hits: 1, glow: 2743, cool: coolRate(1.5) });

describe("the Packet's radiator cells", () => {
  it('her two wings are found from the model: 14 m along her, 11 m out, 12 cells each of 3.5 m by 3.67 m', () => {
    expect(RAD.wings).toHaveLength(2);
    for (const w of RAD.wings) {
      expect(w.x1 - w.x0).toBeCloseTo(14, 1);
      expect(w.h).toBeCloseTo(11, 0);
      expect(w.thick).toBeLessThan(0.5);
    }
    for (let c = 0; c < 24; c++) {
      const p = panelCell(RAD, c)!;
      expect(p.cw).toBeCloseTo(3.5, 1);
      expect(p.ch).toBeCloseTo(11 / 3, 0);
    }
  });

  it('a cell gone cuts out just that cell of its wing', () => {
    for (const cell of [0, 5, 13, 23]) {
      const m = gone(cell), c = panelCell(RAD, cell)!, w = RAD.wings[c.wing];
      const cut = pts.filter((p) => panelCut(p, m, RAD) > 0.5);
      expect(cut.length).toBeGreaterThan(20);
      for (const p of cut) {
        expect(Math.abs(p.x - c.xc)).toBeLessThanOrEqual(c.cw / 2 + 1e-6);
        const sv = (p.y - w.ry) * w.dy + (p.z - w.rz) * w.dz;
        expect(Math.abs(sv - c.sc)).toBeLessThanOrEqual(c.ch / 2 + 1e-6);
      }
      // About a twelfth of its wing's points (a cell of twelve), none of the other wing's.
      const onWing = pts.filter((p) => Math.sign(p.y) === Math.sign(w.ry)).length;
      expect(cut.length / onWing).toBeGreaterThan(1 / 24);
      expect(cut.length / onWing).toBeLessThan(1 / 6);
      expect(cut.every((p) => Math.sign(p.y) === Math.sign(w.ry))).toBe(true);
    }
  });

  it("the loose panel's instance is the cell's size, where the cell hung, lying in the wing", () => {
    const scene = new THREE.Scene();
    const fx = createDamageFx(scene, false);
    const fs: FxShip = { q: [0, 0, 0, 1], rad: RAD, mass: 3e6 };
    const w = new MarkWatch();
    const [e] = w.look([gone(7)], 10);
    const panel = piecesFor(e, fs, w, 3).filter((p) => p.kind === 'panel');
    expect(panel).toHaveLength(1);
    fx.spawn((_t, out) => { out.x = 0; out.y = 0; out.z = 0; }, panel);
    fx.update(10, vec3(), 1e-3, 1, [], []);
    const mesh = scene.getObjectByName('damage-panels') as THREE.InstancedMesh;
    expect(mesh.count).toBe(1);
    const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
    mesh.getMatrixAt(0, M);
    M.decompose(P, Q, S);
    const c = panelCell(RAD, 7)!, at = panelPlace(RAD, 7)!;
    expect(S.x).toBeCloseTo(c.cw * 0.97, 3);
    expect(S.y).toBeCloseTo(c.ch * 0.97, 3);
    expect(S.z).toBeLessThan(0.1);
    expect(P.distanceTo(new THREE.Vector3(at.at.x, at.at.y, at.at.z))).toBeLessThan(1e-6);
    // Its X along her, its Y out along the wing (the box's long sides where the cell's are).
    const X = new THREE.Vector3(1, 0, 0).applyQuaternion(Q), Y = new THREE.Vector3(0, 1, 0).applyQuaternion(Q);
    expect(X.x).toBeCloseTo(1, 6);
    expect(Y.y * at.out.y + Y.z * at.out.z).toBeCloseTo(1, 6);
    // The world box's corners all within the cell's rectangle on the wing (grown by the plate's thickness).
    const wg = RAD.wings[c.wing];
    for (let k = 0; k < 8; k++) {
      const v = new THREE.Vector3(k & 1 ? 0.5 : -0.5, k & 2 ? 0.5 : -0.5, k & 4 ? 0.5 : -0.5).applyMatrix4(M);
      expect(Math.abs(v.x - c.xc)).toBeLessThanOrEqual(c.cw / 2);
      const sv = (v.y - wg.ry) * wg.dy + (v.z - wg.rz) * wg.dz;
      expect(Math.abs(sv - c.sc)).toBeLessThanOrEqual(c.ch / 2);
    }
  });
});

describe('a crunch stays where it struck', () => {
  // Every hull vertex of the model with its normal, in her axes.
  const verts: { p: THREE.Vector3; n: THREE.Vector3 }[] = [];
  packet.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const P = mesh.geometry.attributes.position, N = mesh.geometry.attributes.normal;
    if (!P || !N || P.array.length < P.count * 3) return;
    const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < P.count; i += 3) verts.push({ p: new THREE.Vector3().fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld), n: new THREE.Vector3().fromBufferAttribute(N, i).applyMatrix3(nm).normalize() });
  });

  it('a 5 m/s crunch: no vertex farther than dentReach moves, no look reaches past it; near it the hull goes in', () => {
    // As space.damage.crunch(5): her bow quarter, on her flank.
    const hull = hullFor('packet');
    const span = hull.map((s) => s.at.x), x = Math.min(...span) + 0.75 * (Math.max(...span) - Math.min(...span));
    const f = flankPoint(hull, x, vec3(0, 0.6, 0.8), 0);
    const energy = 0.5 * 3.2e6 * 25, depth = dentDepth(energy);
    const m: Mark = { kind: 'dent', part: 'structure', at: f.at, n: f.n, size: dentSize(depth, f.r), depth, t: 0, energy, harm: 0.3, hits: 1 };
    expect(depth).toBeGreaterThan(DAMAGE_LOOK.crumpleFrom);
    const R = dentReach(m.size);
    expect(verts.length).toBeGreaterThan(5000);
    let moved = 0, far = 0;
    for (const v of verts) {
      const push = crumplePush(v.p, v.n, [m]);
      const amt = Math.hypot(push.x, push.y, push.z);
      const rel = v.p.clone().sub(new THREE.Vector3(m.at.x, m.at.y, m.at.z));
      const along = rel.dot(new THREE.Vector3(m.n.x, m.n.y, m.n.z).normalize());
      const r = Math.sqrt(Math.max(0, rel.lengthSq() - along * along));
      if (r >= R) {
        far++;
        expect(amt).toBe(0);
        expect(dentTouches(v.p, m)).toBe(false);
      } else if (amt > 0) moved++;
      expect(amt).toBeLessThanOrEqual(DAMAGE_LOOK.crumpleMax * (1 + DAMAGE_LOOK.crumpleFold) + 1e-9);
    }
    expect(far).toBeGreaterThan(verts.length * 0.75); // a 2 m dent some 10 m across: the rest of her
    expect(moved).toBeGreaterThan(0);
  });
});
