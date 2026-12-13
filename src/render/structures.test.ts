// Headless checks of the big built models (stations, carriers, bases): they
// are built here exactly as the game builds them, then measured: size,
// triangle, mesh and material counts, broken triangles, how far anything
// stands outside the shape the collision code uses, and whether every port,
// berth and pad marker is where the sim says. Run with --silent=false to see
// the table.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { System, type Body } from '../sim/system';
import { SOL } from '../sim/sol';
import { stationClearance } from '../sim/collision';
import { stationPorts } from '../sim/docking';
import { carrier } from '../sim/carrier';
import { MIDBAY, type SurfaceSite } from '../sim/surface';
import { BASE_WORKS } from '../sim/baseworks';
import { buildStation, spinStation } from './station';
import { basePads, buildBase } from './base';
import { kitTextureBytes } from './structkit';

const sys = new System(SOL);
/** A station like one of the generated ones: a copy of High Dock's definition with another size and design. */
function variant(radius: number, design: 'drum' | 'spine'): Body {
  const base = sys.get('highdock');
  return { ...base, def: { ...base.def, id: `test-${design}-${radius}`, radius, design } };
}

interface Stats { meshes: number; drawn: number; near: number; tris: number; nearTris: number; materials: number; degenerate: number; nan: number; inverted: number; invertedAt: string; size: THREE.Vector3 }

/** Counts, with the near-only detail (LOD level 0 of each "near-detail") counted apart. */
function stats(root: THREE.Object3D): Stats {
  root.updateMatrixWorld(true);
  const mats = new Set<THREE.Material>();
  const box = new THREE.Box3();
  let meshes = 0, near = 0, tris = 0, nearTris = 0, degenerate = 0, nan = 0, inverted = 0, invertedAt = '';
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    let inNear = false;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.name === 'near-detail') inNear = true;
    const g = m.geometry, pos = g.attributes.position;
    const n = (g.index ? g.index.count : pos.count) / 3, inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
    if (inNear) { near++; nearTris += n * inst; } else { meshes++; tris += n * inst; }
    (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => mats.add(x));
    for (let k = 0; k < pos.count; k++) if (!Number.isFinite(pos.getX(k) + pos.getY(k) + pos.getZ(k))) nan++;
    for (let t = 0; t < n; t++) {
      const i = g.index ? g.index.getX(3 * t) : 3 * t, j = g.index ? g.index.getX(3 * t + 1) : 3 * t + 1, k = g.index ? g.index.getX(3 * t + 2) : 3 * t + 2;
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, j); c.fromBufferAttribute(pos, k);
      const f = b.clone().sub(a).cross(c.clone().sub(a));
      if (f.length() < 1e-8) { degenerate++; continue; }
      // The winding must agree with the normals, or a one-sided face is culled from the side it should show.
      const nrm = g.attributes.normal;
      if (nrm && (m.material as THREE.Material).side !== THREE.DoubleSide) {
        const vn = new THREE.Vector3().fromBufferAttribute(nrm, i).add(new THREE.Vector3().fromBufferAttribute(nrm, j)).add(new THREE.Vector3().fromBufferAttribute(nrm, k));
        if (vn.lengthSq() > 1e-6 && f.dot(vn) < 0) { inverted++; invertedAt ||= `${m.name}/${(m.material as THREE.MeshStandardMaterial).color?.getHexString?.()} near ${a.toArray().map((q) => q.toFixed(0))}`; }
      }
    }
    g.computeBoundingBox();
    box.union(g.boundingBox!.clone().applyMatrix4(m.matrixWorld));
  });
  return { meshes, drawn: meshes, near, tris: Math.round(tris), nearTris: Math.round(nearTris), materials: mats.size, degenerate, nan, inverted, invertedAt, size: box.getSize(new THREE.Vector3()) };
}

/** Worst protrusion of any drawn vertex (and triangle middle) beyond the collision shape at time t, m, and where. Meshes under an object with userData.thin are skipped (thin struts drawn for looks). */
function protrusion(root: THREE.Object3D, body: Body, t: number): { worst: number; at: THREE.Vector3; mesh: string } {
  spinStation(root, body, t);
  root.updateMatrixWorld(true);
  let worst = -Infinity, at = new THREE.Vector3(), mesh = '';
  const v = new THREE.Vector3(), w = new THREE.Vector3(), u = new THREE.Vector3();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.userData.thin) return;
    const g = m.geometry, pos = g.attributes.position, ix = g.index!;
    const check = (p: THREE.Vector3) => {
      const d = stationClearance(body, p.x, p.y, p.z, t);
      if (d > worst) { worst = d; at = p.clone(); mesh = `${m.name}/${(m.material as THREE.MeshStandardMaterial).color?.getHexString?.()}`; }
    };
    for (let k = 0; k < pos.count; k++) check(v.fromBufferAttribute(pos, k).applyMatrix4(m.matrixWorld));
    for (let k = 0; k < ix.count; k += 3) {
      v.fromBufferAttribute(pos, ix.getX(k)); w.fromBufferAttribute(pos, ix.getX(k + 1)); u.fromBufferAttribute(pos, ix.getX(k + 2));
      check(v.add(w).add(u).multiplyScalar(1 / 3).applyMatrix4(m.matrixWorld));
    }
  });
  return { worst, at, mesh };
}

/** Faces on the collision shape's surface whose normals point into it (they would show their back): count, and the first. */
function inwardFaces(root: THREE.Object3D, body: Body, t: number): { count: number; first: string } {
  spinStation(root, body, t);
  root.updateMatrixWorld(true);
  let count = 0, first = '';
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m.material as THREE.Material).side === THREE.DoubleSide) return;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.userData.thin) return;
    const g = m.geometry, pos = g.attributes.position, ix = g.index!;
    nm.getNormalMatrix(m.matrixWorld);
    for (let k = 0; k < ix.count; k += 3) {
      a.fromBufferAttribute(pos, ix.getX(k)).applyMatrix4(m.matrixWorld);
      b.fromBufferAttribute(pos, ix.getX(k + 1)).applyMatrix4(m.matrixWorld);
      c.fromBufferAttribute(pos, ix.getX(k + 2)).applyMatrix4(m.matrixWorld);
      n.subVectors(b, a).cross(c.clone().sub(a));
      if (n.lengthSq() < 1e-6) continue;
      // Only broad faces: the narrow faces where a small part (a rail, a rib) rests on the hull face inward and are hidden.
      const longest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      if (n.length() / longest < 4) continue;
      n.normalize();
      const p = a.add(b).add(c).multiplyScalar(1 / 3);
      // Hull faces lie on the outline or just inside it (chords of curves); fittings stand on it, a little outside.
      const here = stationClearance(body, p.x, p.y, p.z, t);
      if (here < -0.3 || here > 0.02) continue;
      const out = stationClearance(body, p.x + n.x, p.y + n.y, p.z + n.z, t), inn = stationClearance(body, p.x - n.x, p.y - n.y, p.z - n.z, t);
      if (out < inn - 0.5) { count++; first ||= `${m.name}/${(m.material as THREE.MeshStandardMaterial).color?.getHexString?.()} at ${p.toArray().map((q) => q.toFixed(0))}`; }
    }
  });
  return { count, first };
}

const table: string[] = [];
const show = (name: string, s: Stats, extra = '') =>
  table.push(`${name.padEnd(22)} ${String(s.meshes).padStart(4)} meshes ${String(s.tris).padStart(7)} tris | near: ${String(s.near).padStart(3)} meshes ${String(s.nearTris).padStart(7)} tris | ${s.materials} mats | ${s.size.toArray().map((x) => Math.round(x)).join(' x ')} m ${extra}`);

describe.each([
  ['High Dock (drum, 2400)', () => sys.get('highdock')],
  ['Port Tranquil (drum, 1500)', () => sys.get('tranquil')],
  ['drum 1000', () => variant(1000, 'drum')],
  ['Mars Roads (spine, 1100)', () => sys.get('marsroads')],
  ['spine 1000', () => variant(1000, 'spine')],
  ['spine 2400', () => variant(2400, 'spine')],
  ['Meridian (carrier)', () => sys.get('meridian')],
  ['Halcyon (carrier)', () => sys.get('halcyon')],
])('%s', (name, get) => {
  const body = get();
  const model = buildStation(body);
  test('builds clean: no broken triangles or bad numbers', () => {
    const s = stats(model);
    const pr = protrusion(model, body, 0);
    show(name, s, `| worst protrusion ${pr.worst.toFixed(2)} m (${pr.mesh})`);
    expect(s.nan).toBe(0);
    expect(s.degenerate).toBe(0);
    expect(s.inverted, s.invertedAt).toBe(0);
    // Stations are in view a lot: keep the always-drawn part modest.
    expect(s.meshes).toBeLessThan(60);
    expect(s.tris).toBeLessThan(400_000);
  });
  test('nothing solid stands outside the collision shape (fine detail at most 4.6 m), rings turned or not', () => {
    for (const t of [0, 37, 1234.5]) {
      const pr = protrusion(model, body, t);
      expect(pr.worst, `${pr.mesh} at ${pr.at.toArray().map((x) => x.toFixed(1))}, t=${t}`).toBeLessThan(4.6);
    }
  });
  test('faces on the outline face outward', () => {
    const r = inwardFaces(model, body, 11);
    expect(r.count, r.first).toBe(0);
  });
  test('every port marker is where the sim says, facing the same way', () => {
    model.updateMatrixWorld(true);
    const ports = stationPorts(body);
    for (const p of ports) {
      const m = model.getObjectByName(`port-${p.name}`);
      expect(m, `port-${p.name}`).toBeTruthy();
      const w = m!.getWorldPosition(new THREE.Vector3());
      expect(w.distanceTo(new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z))).toBeLessThan(1e-3);
      const ax = (m!.userData.axis as THREE.Vector3).clone().transformDirection(m!.parent!.matrixWorld);
      expect(ax.dot(new THREE.Vector3(p.axis.x, p.axis.y, p.axis.z))).toBeGreaterThan(0.9999);
    }
  });
  test('turning parts are where spinStation expects them', () => {
    const rings = ['ring+', 'ring-'].map((n) => model.getObjectByName(n)).filter(Boolean);
    expect(rings.length).toBeGreaterThan(0);
    for (const r of rings) expect(['x', 'z']).toContain(r!.userData.axis);
  });
});

describe('carriers', () => {
  test('the drive flame is a hidden group named "drive"', () => {
    for (const id of ['meridian', 'halcyon']) {
      const m = buildStation(sys.get(id));
      const d = m.getObjectByName('drive');
      expect(d).toBeTruthy();
      expect(d!.visible).toBe(false);
      expect(carrier(sys.get(id)).bays.length).toBe(28); // 24 berths and 4 great berths (barques)
    }
  });
});

/** A point (base local east, north, up) is somewhere the base may build: a works box, a pad and its berm, or flat on the apron. */
function allowed(site: SurfaceSite, x: number, y: number, z: number): boolean {
  if (z < 0.6) return true;
  for (const w of BASE_WORKS) if (x >= w.box[0] - 2 && x <= w.box[2] + 2 && y >= w.box[1] - 2 && y <= w.box[3] + 2) return true;
  for (const p of site.pads) if (Math.hypot(x - p.east, y - p.north) < p.radius + 26) return true;
  return false;
}

describe.each([
  ['Midbay Hard', {}],
  ['outpost, small', { kind: 'outpost' as const, size: 1 as const, ground: 0x8a6a50 }],
  ['mine, middling', { kind: 'mine' as const, size: 2 as const, ground: 0xb4bec6 }],
  ['port, big', { kind: 'port' as const, size: 3 as const, ground: 0x45403c }],
  ['well head, middling', { kind: 'well' as const, size: 2 as const, ground: 0xb4bec6 }],
])('base: %s', (name, opts) => {
  const base = buildBase(MIDBAY, { lights: true, ...opts });
  test('builds clean and keeps to its footprint', () => {
    const s = stats(base);
    base.updateMatrixWorld(true);
    let outside = 0, first = '';
    const v = new THREE.Vector3();
    base.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.attributes.position;
      const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh) : null;
      const mat = new THREE.Matrix4();
      for (let i = 0; i < (inst ? inst.count : 1); i++) {
        if (inst) inst.getMatrixAt(i, mat);
        for (let k = 0; k < pos.count; k++) {
          v.fromBufferAttribute(pos, k);
          if (inst) v.applyMatrix4(mat);
          v.applyMatrix4(m.matrixWorld);
          if (!allowed(MIDBAY, v.x, v.y, v.z)) { outside++; first ||= `${m.name} ${v.toArray().map((q) => q.toFixed(0))}`; }
        }
      }
    });
    show(`base: ${name}`, s, `| outside footprint ${outside}${first ? ` (${first})` : ''}`);
    expect(s.nan).toBe(0);
    expect(s.degenerate).toBe(0);
    expect(s.inverted, s.invertedAt).toBe(0);
    expect(outside, first).toBe(0);
  });
  test('pad markers are at the pads, and nothing stands on a pad', () => {
    base.updateMatrixWorld(true);
    for (const p of basePads(MIDBAY)) {
      const m = base.getObjectByName(`pad-${p.id}`);
      expect(m, `pad-${p.id}`).toBeTruthy();
      const w = m!.getWorldPosition(new THREE.Vector3());
      expect(Math.hypot(w.x - p.x, w.y - p.y, w.z - p.z)).toBeLessThan(1e-3);
    }
    const v = new THREE.Vector3();
    base.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh) return;
      const pos = m.geometry.attributes.position;
      for (let k = 0; k < pos.count; k++) {
        v.fromBufferAttribute(pos, k).applyMatrix4(m.matrixWorld);
        for (const p of MIDBAY.pads) {
          // Inside the flat (5 m in from its edge), nothing stands above the pad's top by more than a coat of paint.
          if (Math.hypot(v.x - p.east, v.y - p.north) < p.radius - 5) expect(v.z, `${m.name} on pad ${p.id}`).toBeLessThan(0.1);
        }
      }
    });
  });
  test('night and day still work', async () => {
    const { setBaseNight, aimBaseSolar } = await import('./base');
    setBaseNight(base, 1);
    setBaseNight(base, 0);
    aimBaseSolar(base, { x: 1, y: 0.2 });
    expect(Array.isArray(base.userData.glow)).toBe(true);
  });
});

test('texture memory', () => {
  table.push(`textures made: ${(kitTextureBytes() / 1048576).toFixed(1)} MB (with mipmaps)`);
  console.log(`\n${table.join('\n')}`);
});
