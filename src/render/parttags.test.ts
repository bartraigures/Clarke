// Part tags (render/parttags.ts): every class's model comes out of its builder with every vertex tagged
// with one of her ten parts, radiator surfaces as radiators, her stern as drive and her bow as port or
// sensors; and a tag a builder gives a mesh survives bake().
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { SHIP_CLASSES, type ClassId } from '../sim/shipclass';
import { NPC_CLASSES, type NpcClassId } from '../sim/npcclass';
import { SUBSYSTEMS } from '../sim/damage';
import { buildShipModel } from './ships/fleetmodels';
import { buildNpcModel } from './ships/npcmodels';
import { buildPacket } from './ships/packet';
import { bake, surface } from './hullkit';
import { PART_ATTR, PART_UNKNOWN, partCounts, partIndex, tagParts } from './parttags';
import { PACKET_LAYOUT } from '../sim/damage';

/** Every visible vertex's part and its place in the root's axes (metres), and each mesh's material. */
function tagsOf(root: THREE.Object3D): { part: number; x: number; rad: boolean }[] {
  root.updateMatrixWorld(true);
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  root.matrixWorld.decompose(p, q, s);
  const inv = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)).invert();
  const out: { part: number; x: number; rad: boolean }[] = [];
  const v = new THREE.Vector3(), m = new THREE.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const a = mesh.geometry.getAttribute(PART_ATTR);
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
    m.multiplyMatrices(inv, mesh.matrixWorld);
    const P = mesh.geometry.attributes.position;
    for (let i = 0; i < P.count; i++) out.push({ part: a ? (a.array as Uint8Array)[i] : -1, x: v.fromBufferAttribute(P, i).applyMatrix4(m).x, rad: mat.userData?.detail === 'radiator' });
  });
  return out;
}

const classes = Object.keys(SHIP_CLASSES) as ClassId[];

describe('part tags', () => {
  for (const cls of classes) {
    test(`${cls}: every vertex tagged, radiators as radiators, stern and bow sensible`, () => {
      const g = buildShipModel(cls, 3);
      const c = partCounts(g);
      expect(c.missing, 'vertices without the attribute').toBe(0);
      expect(c.unknown, 'vertices left untagged').toBe(0);
      const tags = tagsOf(g);
      expect(tags.length).toBeGreaterThan(100);
      for (const t of tags) expect(t.part).toBeLessThan(SUBSYSTEMS.length);
      for (const t of tags.filter((t) => t.rad)) expect(t.part).toBe(partIndex('radiators'));
      // Her sternmost and bowmost vertices: drive (or her aft thrusters) at one end, port, sensors or forward thrusters at the other.
      const x0 = tags.reduce((a, t) => Math.min(a, t.x), Infinity), x1 = tags.reduce((a, t) => Math.max(a, t.x), -Infinity), L = x1 - x0;
      const stern = tags.filter((t) => t.x < x0 + 0.03 * L && !t.rad), bow = tags.filter((t) => t.x > x1 - 0.03 * L && !t.rad);
      const share = (ts: typeof tags, parts: string[]) => ts.filter((t) => parts.includes(SUBSYSTEMS[t.part])).length / Math.max(1, ts.length);
      expect(share(stern, ['drive', 'rcsAft', 'tanks']), `${cls} stern`).toBeGreaterThan(0.6);
      expect(share(bow, ['port', 'sensors', 'rcsFore', 'crew']), `${cls} bow`).toBeGreaterThan(0.6);
    });
  }

  for (const cls of ['brig', 'transport', 'sloop', 'cutter'] as NpcClassId[]) {
    test(`NPC ${cls} (${NPC_CLASSES[cls].model}) is tagged throughout`, () => {
      const c = partCounts(buildNpcModel(cls, 11));
      expect(c.missing).toBe(0);
      expect(c.unknown).toBe(0);
      expect(c.byPart.drive).toBeGreaterThan(0);
    });
  }

  test('the Packet: thruster clusters, drive, radiators and crew decks each have vertices', () => {
    const c = partCounts(buildPacket());
    for (const p of ['drive', 'radiators', 'rcsFore', 'rcsAft', 'tanks', 'hold', 'crew', 'port'] as const) expect(c.byPart[p], p).toBeGreaterThan(0);
  });

  test('a builder\'s own tag survives bake(), and tagging fills only what is left', () => {
    const mat = surface({ name: 't', color: 0xffffff, detail: 'plating', roughness: 0.5, metalness: 0 });
    const root = new THREE.Group(), fit = new THREE.Group();
    root.add(fit);
    const mast = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
    mast.userData.part = 'sensors';
    mast.position.set(-50, 0, 0); // at her stern, but the builder says sensors
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
    plate.position.set(-50, 3, 0);
    fit.add(mast, plate);
    bake(fit, 1);
    const merged = fit.children.find((o) => (o as THREE.Mesh).isMesh) as THREE.Mesh;
    const a = merged.geometry.getAttribute(PART_ATTR).array as Uint8Array;
    expect(Array.from(a).filter((v) => v === partIndex('sensors')).length).toBe(36);
    expect(Array.from(a).filter((v) => v === PART_UNKNOWN).length).toBe(36);
    tagParts(root, PACKET_LAYOUT);
    expect(Array.from(a).filter((v) => v === partIndex('sensors')).length).toBe(36);
    expect(Array.from(merged.geometry.getAttribute(PART_ATTR).array as Uint8Array).filter((v) => v === partIndex('drive')).length).toBe(36);
  });
});
