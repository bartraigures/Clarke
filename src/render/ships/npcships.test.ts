// Headless checks on the NPC-only ship models (brig, transport, sloop,
// cutter): whole, sized to their class, within triangle and draw-call
// budgets near and far, a hidden plume at the stern, and variants that differ.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { NPC_CLASSES } from '../../sim/npcclass';
import { buildNpcModel, NPC_MODEL_CLASSES, npcModel, npcVariantKey, seedOf, setNpcLod } from './npcmodels';
import { inspect, strays } from './shipcheck';
import { findAnchor } from '../plume';

/** Budgets per class: triangles near, draw calls near (instanced portholes count one each). */
const BUDGET = { brig: [32000, 24], transport: [42000, 24], sloop: [20000, 24], cutter: [20000, 24] } as const;
const FAR = { triangles: 400, drawCalls: 3 };
const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);

const metres = (o: THREE.Object3D) => new THREE.Group().add(o);

describe.each(NPC_MODEL_CLASSES)('%s', (cls) => {
  const L = NPC_CLASSES[cls].length;
  test('the class table draws her own model', () => {
    expect(NPC_CLASSES[cls].model).toBe(cls);
  });
  test('every variant is whole, her length, and within budget near and far', () => {
    for (const seed of SEEDS) {
      const m = buildNpcModel(cls, seed);
      const r = inspect(metres(m));
      const what = `${cls} seed ${seed} (${m.userData.npc.variant})`;
      expect(r.nan, what).toBe(0);
      expect(r.degenerate, what).toBe(0);
      expect(strays(r, r.box, 1), what).toEqual([]);
      const s = r.box.getSize(new THREE.Vector3());
      expect(Math.abs(s.x - L) / L, what).toBeLessThan(0.05);
      expect(s.y, what).toBeLessThan(0.65 * L); // radiator wings span wide on the small ships
      expect(s.z, what).toBeLessThan(0.65 * L);
      expect(r.triangles, what).toBeLessThan(BUDGET[cls][0]);
      expect(r.drawCalls, what).toBeLessThanOrEqual(BUDGET[cls][1]);
      // Far: a few hundred triangles in one or two calls, the same length.
      setNpcLod(m, 1e9);
      const rf = inspect(metres(m));
      expect(rf.triangles, what).toBeLessThan(FAR.triangles);
      expect(rf.drawCalls, what).toBeLessThanOrEqual(FAR.drawCalls);
      expect(rf.nan).toBe(0);
      expect(Math.abs(rf.box.getSize(new THREE.Vector3()).x - L) / L, what).toBeLessThan(0.05);
      setNpcLod(m, 10);
      expect(inspect(metres(m)).triangles).toBe(r.triangles);
    }
  });
  test('a hidden plume at the stern, pointing aft', () => {
    const m = buildNpcModel(cls, 5);
    const plume = m.getObjectByName('plume')!;
    expect(plume).toBeTruthy();
    expect(plume.visible).toBe(false);
    const a = findAnchor(m, 'plume')!;
    expect(a).toBeTruthy();
    expect(a.pos.x).toBeCloseTo(-L / 2, 0);
    expect(a.dir.x).toBeCloseTo(-1, 5);
    expect(a.radius).toBeGreaterThan(0.02 * L);
  });
  test('variants differ (at least three per class), and a seed always gives the same one', () => {
    const keys = new Set<string>();
    const tris = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) keys.add(npcVariantKey(cls, seed));
    for (const seed of [1, 2, 3, 4, 5, 6]) tris.add(inspect(metres(buildNpcModel(cls, seed))).triangles);
    expect(keys.size).toBeGreaterThanOrEqual(3);
    expect(tris.size).toBeGreaterThanOrEqual(3);
    expect(npcVariantKey(cls, seedOf('n42'))).toBe(npcVariantKey(cls, seedOf('n42')));
  });
});

test('models for ships are clones of one template per variant', () => {
  const a = npcModel('brig', 7), b = npcModel('brig', 7);
  expect(a).not.toBe(b);
  const ma = a.getObjectByName('npc-near')!.children[0] as THREE.Mesh, mb = b.getObjectByName('npc-near')!.children[0] as THREE.Mesh;
  expect(ma.geometry).toBe(mb.geometry); // shared
  expect(a.userData.npc.cls).toBe('brig');
  // The player's classes come from their own builders.
  expect(npcModel('packet', 1).getObjectByName('plume')).toBeTruthy();
});
