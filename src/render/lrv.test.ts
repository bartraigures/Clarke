// Headless checks on the Lunar Roving Vehicle model (render/lrv.ts): whole,
// its real size, standing on its wheels, cheap to draw. Set LRV_PREVIEW to a
// folder to also write software-rendered previews.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { LRV, LRV_CONTACTS, buildLRV } from './lrv';
import { inspect, strays, summary } from './ships/shipcheck';
import { encodePNG, rasterise, type Shot } from './ships/softraster';

declare const process: { env: Record<string, string | undefined> };
const OUT = process.env.LRV_PREVIEW;

describe('the Lunar Roving Vehicle', () => {
  const g = buildLRV({ hgaAzimuth: 30, hgaElevation: 60 });
  const r = inspect(new THREE.Group().add(g));
  const size = r.box.getSize(new THREE.Vector3());

  it('is whole: no NaN, no degenerate faces, no stray parts', () => {
    expect(r.nan).toBe(0);
    expect(r.degenerate).toBe(0);
    expect(strays(r, r.box, 0.5)).toEqual([]);
  });
  it('is her real size: 3.1 m long, 1.83 m tread plus the wheels, about 1.1 m to the seats', () => {
    // Wheel to wheel 2.29 + 0.818 = 3.11 m; the fenders, the pallet and the camera's hood a little past that.
    expect(size.x).toBeGreaterThan(LRV.length - 0.05);
    expect(size.x).toBeLessThan(LRV.length + 0.45);
    // Across the wheels' outer faces: 1.83 + 0.23 (and the fenders a little wider).
    expect(size.y).toBeGreaterThan(LRV.track + LRV.wheelWidth - 0.05);
    expect(size.y).toBeLessThan(LRV.track + LRV.wheelWidth + 0.2);
    // The dish on its mast stands highest; under 2.2 m.
    expect(size.z).toBeGreaterThan(LRV.height);
    expect(size.z).toBeLessThan(2.2);
  });
  it('stands on its four wheels at z = 0, nothing below', () => {
    expect(r.box.min.z).toBeGreaterThan(-0.01);
    expect(r.box.min.z).toBeLessThan(0.02);
    expect(LRV_CONTACTS.length).toBe(4);
    expect(LRV_CONTACTS[0][0] - LRV_CONTACTS[2][0]).toBeCloseTo(LRV.wheelbase, 6);
    expect(LRV_CONTACTS[0][1] - LRV_CONTACTS[1][1]).toBeCloseTo(LRV.track, 6);
    // Ground clearance: nothing but the wheels, fenders' stays and suspension below 0.3 m in the middle of the chassis.
    let low = Infinity;
    const v = new THREE.Vector3();
    g.updateMatrixWorld(true);
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
        if (Math.abs(v.x) < 0.5 && Math.abs(v.y) < 0.5) low = Math.min(low, v.z);
      }
    });
    expect(low).toBeGreaterThan(0.3);
  });
  it('merges to a few draw calls and a modest triangle count', () => {
    expect(r.drawCalls).toBeLessThanOrEqual(14);
    expect(r.triangles).toBeLessThan(16000);
  });
});

const shot = (eye: [number, number, number], target: [number, number, number], fov = 35): Shot => ({ eye, target, fov, up: [0, 0, 1] });
describe.skipIf(!OUT)('previews', () => {
  it('writes them', () => {
    mkdirSync(OUT!, { recursive: true });
    const g = new THREE.Group().add(buildLRV({ hgaAzimuth: 30, hgaElevation: 60, steer: 8 }));
    writeFileSync(`${OUT}/lrv.txt`, summary(inspect(g)) + '\n');
    const views: Record<string, Shot> = {
      quarter: shot([4.5, -4, 2.6], [0, 0, 0.6]),
      side: shot([0, -6, 1.2], [0, 0, 0.7]),
      front: shot([6, 0.5, 1.5], [0, 0, 0.7]),
      rear: shot([-4.5, 3.5, 2.2], [0, 0, 0.6]),
      top: shot([0.2, 0.2, 7], [0, 0, 0], 45),
      wheel: shot([1.2, 2.2, 0.6], [1.15, 0.9, 0.4], 30),
    };
    for (const [v, s] of Object.entries(views)) writeFileSync(`${OUT}/lrv-${v}.png`, encodePNG(960, 600, rasterise(g, s, 960, 600)));
  });
});
