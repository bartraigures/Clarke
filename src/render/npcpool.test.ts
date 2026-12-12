// The near ships' models: pooling (no growth over promote and demote),
// placement at the sim's position and attitude, the near/far choice, and the
// models' port tip and foot against the class figures the sim docks and
// stands them by.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { FREE_MAX, FREE_PER_KEY, ModelPool, placeModel, type PoolItem } from './npcpool';
import { buildNpcModel, NPC_MODEL_CLASSES } from './ships/npcmodels';
import { farFrom, setNpcLod } from './ships/npckit';
import { inspect } from './ships/shipcheck';
import { NPC_CLASSES } from '../sim/npcclass';
import { qnormalize, qrotate, type Quat } from '../sim/quat';

const item = (key: string): PoolItem => ({ key, model: new THREE.Group() });

describe('model pool', () => {
  test('promote and demote over and over: no growth', () => {
    let dropped = 0;
    const pool = new ModelPool(item, () => dropped++);
    const keys = ['a', 'b', 'c', 'd'];
    const cycle = (offset: number) => {
      const keep = new Set<string>();
      for (let i = 0; i < 20; i++) {
        const id = `n${(i + offset) % 60}`;
        pool.take(id, keys[(i + offset) % 60 % 4]);
        keep.add(id);
      }
      pool.keepOnly(keep);
    };
    for (let k = 0; k < 10; k++) cycle(k * 7);
    const made = pool.made;
    for (let k = 0; k < 200; k++) cycle(k * 7);
    expect(pool.made - made).toBeLessThan(60); // a few, as the free lists churn; not 4,000
    expect(pool.lent.size).toBe(20);
    expect(pool.freeCount()).toBeLessThanOrEqual(FREE_MAX);
    for (const l of pool.free.values()) expect(l.length).toBeLessThanOrEqual(FREE_PER_KEY);
    // Steady: the same ships each frame make nothing.
    cycle(0);
    const m0 = pool.made;
    for (let k = 0; k < 100; k++) cycle(0);
    expect(pool.made).toBe(m0);
    // Everyone demoted: all handed back, the rest dropped past the caps.
    pool.keepOnly(new Set());
    expect(pool.lent.size).toBe(0);
    expect(pool.made).toBe(pool.dropped + pool.freeCount() + pool.lent.size);
    expect(dropped).toBe(pool.dropped);
  });
  test('a ship keeps her model while her variant holds', () => {
    const pool = new ModelPool(item, () => {});
    const a = pool.take('n1', 'x');
    expect(pool.take('n1', 'x')).toBe(a);
    pool.give('n1');
    expect(a.model.visible).toBe(false);
    expect(pool.take('n2', 'x')).toBe(a); // reused by the next ship of that variant
  });
});

describe('placement', () => {
  test('at the sim position less the camera, nose along her attitude', () => {
    const m = new THREE.Group();
    const q: Quat = qnormalize([0.2, -0.4, 0.7, 0.5]);
    const pos = { x: 1.496e11 + 1234.5, y: -2.3e9, z: 7.7e6 }, cam = { x: 1.496e11, y: -2.3e9 + 500, z: 7.7e6 - 20 };
    const d = placeModel(m, pos, q, cam);
    expect(m.position.x).toBeCloseTo(1234.5, 3);
    expect(m.position.y).toBeCloseTo(-500, 3);
    expect(m.position.z).toBeCloseTo(20, 3);
    expect(d).toBeCloseTo(Math.hypot(1234.5, 500, 20), 3);
    const nose = new THREE.Vector3(1, 0, 0).applyQuaternion(m.quaternion);
    const want = qrotate(q, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    expect(nose.x).toBeCloseTo(want.x, 6);
    expect(nose.y).toBeCloseTo(want.y, 6);
    expect(nose.z).toBeCloseTo(want.z, 6);
  });
});

describe.each(NPC_MODEL_CLASSES)('%s model against the sim', (cls) => {
  const c = NPC_CLASSES[cls];
  const m = buildNpcModel(cls, 3);
  test('near inside her far distance, far beyond', () => {
    const near = m.getObjectByName('npc-near')!, far = m.getObjectByName('npc-far')!;
    setNpcLod(m, farFrom(c.length) * 0.99);
    expect([near.visible, far.visible]).toEqual([true, false]);
    setNpcLod(m, farFrom(c.length) * 1.01);
    expect([near.visible, far.visible]).toEqual([false, true]);
    setNpcLod(m, 0);
  });
  test('her port tip is at nose (docked flush) and her stern at foot (standing)', () => {
    const r = inspect(new THREE.Group().add(m));
    expect(r.box.max.x).toBeCloseTo(c.nose, 1);
    expect(-r.box.min.x).toBeCloseTo(c.foot, 1);
    // On her axis: the hatch, recessed 0.1 m inside the capture ring's face.
    let tip = -Infinity;
    m.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    m.getObjectByName('npc-near')!.traverse((o) => {
      const g = (o as THREE.Mesh).geometry?.attributes?.position;
      if (!g || (o as THREE.InstancedMesh).isInstancedMesh) return;
      for (let i = 0; i < g.count; i++) { v.fromBufferAttribute(g, i); if (Math.hypot(v.y, v.z) < 0.5 && v.x > tip) tip = v.x; }
    });
    expect(Math.abs(tip - (c.nose - 0.1))).toBeLessThan(0.02);
  });
});
