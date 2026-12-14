// space.damage.show()'s marks (render/damageshow.ts) land on every class's model: each mark, cast down its
// normal onto the model as the shader casts it, finds hull-kit skin that passes the shader's gates
// (damagelook.ts markGate, the CPU mirror of damageskin.ts markLook's facing, depth and near tests) and
// whose bucket along her lists the mark. Also: show()'s marks are each kept (none merged into another).
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { SHIP_CLASSES, partLayoutOf, type ClassId } from '../sim/shipclass';
import { hullFor } from '../sim/hulls';
import type { Mark, MarkHolder } from '../sim/hitmarks';
import { vec3, type Vec3 } from '../sim/kepler';
import { buildShipModel } from './ships/fleetmodels';
import { BUCKETS, BUCKET_COL, EXTRA_COL, ROW_TEXELS, SLOTS, markGate, nearGate, onPanels, reach, packDamageRow } from './damagelook';
import { SHOW_KINDS, showMarks } from './damageshow';

const classes = Object.keys(SHIP_CLASSES) as ClassId[];
const FLANKS: Vec3[] = [vec3(0, 1, 0), vec3(0, 0, 1), vec3(0, -0.6, -0.8)];

/** The model's damage-taking meshes (hull-kit surfaces), visible, in her axes (the root at the origin, unturned). */
function skinOf(cls: ClassId): THREE.Object3D[] {
  const g = buildShipModel(cls, 3);
  g.updateMatrixWorld(true);
  const out: THREE.Object3D[] = [];
  g.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return;
    out.push(mesh);
  });
  return out;
}

const takesDamage = (o: THREE.Object3D): boolean => {
  const m = (o as THREE.Mesh).material;
  const mat = (Array.isArray(m) ? m[0] : m) as THREE.Material & { colorNode?: unknown };
  return !!mat?.colorNode && mat.userData?.detail !== undefined;
};

/** Points of a mark to cast: its centre and a ring at half its radius; along a cut, its slot. */
function samples(m: Mark): Vec3[] {
  if (m.kind === 'cut' && m.to) return [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => vec3(m.at.x + (m.to!.x - m.at.x) * f, m.at.y + (m.to!.y - m.at.y) * f, m.at.z + (m.to!.z - m.at.z) * f));
  const R = Math.min(nearGate(m.size) * 0.6, reach(m.kind, m.size) * 0.8, 3);
  const t1 = Math.abs(m.n.x) < 0.9 ? vec3(0, m.n.z, -m.n.y) : vec3(-m.n.z, 0, m.n.x);
  const l = Math.hypot(t1.x, t1.y, t1.z);
  const a = vec3(t1.x / l, t1.y / l, t1.z / l);
  const b = vec3(m.n.y * a.z - m.n.z * a.y, m.n.z * a.x - m.n.x * a.z, m.n.x * a.y - m.n.y * a.x);
  const pts = [vec3(m.at.x, m.at.y, m.at.z)];
  for (let k = 0; k < 12; k++) {
    const f = k < 6 ? 0.4 : 1, c = Math.cos((k * Math.PI) / 3) * f * R, s = Math.sin((k * Math.PI) / 3) * f * R;
    pts.push(vec3(m.at.x + a.x * c + b.x * s, m.at.y + a.y * c + b.y * s, m.at.z + a.z * c + b.z * s));
  }
  return pts;
}

/** Whether the bucket at x along her lists mark i. */
function bucketHas(row: Float32Array, x: number, i: number): boolean {
  const e = EXTRA_COL * 4, x0 = row[e + 1], perM = row[e + 2];
  const b = Math.max(0, Math.min(BUCKETS - 1, Math.floor((x - x0) * perM)));
  for (let k = 0; k < SLOTS; k++) if (row[BUCKET_COL * 4 + b * SLOTS + k] === i) return true;
  return false;
}

describe('show() marks reach the model through the shader gates', () => {
  for (const cls of classes) {
    test(`${cls}: every show() mark lands on skin that takes it`, () => {
      const meshes = skinOf(cls);
      const rc = new THREE.Raycaster();
      const L = SHIP_CLASSES[cls].length;
      const misses: string[] = [];
      for (const F of FLANKS) for (const [kind, n] of [['all', 4], ['heat', 1], ['dent', 3]] as const) {
        const h: MarkHolder = { list: [], hull: hullFor(cls), layout: partLayoutOf(SHIP_CLASSES[cls]), q: null };
        const made = showMarks(h, kind, n, F, 1e6, L);
        expect(Array.isArray(made)).toBe(true);
        // Nothing merged: the set is as laid out.
        expect(h.list.length).toBe((made as Mark[]).length);
        const row = new Float32Array(ROW_TEXELS * 4);
        packDamageRow({ marks: h.list }, 1e6, null, row);
        h.list.forEach((m, i) => {
          if (onPanels(m, { x0: 0, x1: 1, cells: 1, wings: [{ x0: 0, x1: 1, ry: 0, rz: 1, dy: 0, dz: 1, h: 1, thick: 0.1 }] })) return; // a radiator panel gone: drawn by cell on the panels, not cast
          let best = 0;
          const why: string[] = [];
          for (const p of samples(m)) {
            const o = new THREE.Vector3(p.x + m.n.x * 40, p.y + m.n.y * 40, p.z + m.n.z * 40);
            rc.set(o, new THREE.Vector3(-m.n.x, -m.n.y, -m.n.z));
            rc.far = 80;
            const hit = rc.intersectObjects(meshes, false)[0];
            if (!hit || !hit.face || !takesDamage(hit.object)) { why.push(hit ? `on ${(hit.object as THREE.Mesh).name || ((hit.object as THREE.Mesh).material as THREE.Material).name}` : 'no hit'); continue; }
            const N = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
            const w = markGate(hit.point, N, m);
            why.push(`w ${w.toFixed(2)} along ${(hit.point.clone().sub(new THREE.Vector3(m.at.x, m.at.y, m.at.z)).dot(new THREE.Vector3(m.n.x, m.n.y, m.n.z))).toFixed(2)} f ${N.dot(new THREE.Vector3(m.n.x, m.n.y, m.n.z)).toFixed(2)} b ${bucketHas(row, hit.point.x, i)}`);
            if (w > best && bucketHas(row, hit.point.x, i)) best = w;
          }
          if (best < 0.5) misses.push(`${m.kind} at ${m.at.x.toFixed(1)},${m.at.y.toFixed(1)},${m.at.z.toFixed(1)} (${kind}, flank ${F.y},${F.z}): best ${best.toFixed(2)} [${[...new Set(why)].slice(0, 3).join('; ')}]`);
        });
      }
      expect(misses, misses.join('\n')).toEqual([]);
    });
  }

  test('each kind on its own: n marks kept apart', () => {
    for (const kind of SHOW_KINDS) {
      if (kind === 'gone') continue;
      const h: MarkHolder = { list: [], hull: hullFor('packet'), layout: partLayoutOf(SHIP_CLASSES.packet), q: null };
      showMarks(h, kind, 4, vec3(0, 1, 0), 1e6, SHIP_CLASSES.packet.length);
      expect(h.list.length, kind).toBe(4);
    }
    const h: MarkHolder = { list: [], hull: hullFor('packet'), layout: partLayoutOf(SHIP_CLASSES.packet), q: null };
    expect(showMarks(h, 'nonsense', 2, vec3(0, 1, 0), 0, 112)).toMatch(/No kind/);
  });
});
