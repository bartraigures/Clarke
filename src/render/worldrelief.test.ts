import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { SOL } from '../sim/sol';
import { globeFactors, systemSites } from '../sim/worldground';
import { buildTerrainPatch, globeJob, patchJob } from './worldrelief';

const drain = <T>(g: Generator<void, T, void>): { value: T; yields: number } => {
  let s = g.next(), yields = 0;
  while (!s.done) { yields++; s = g.next(); }
  return { value: s.value, yields };
};

describe('the relief globe and the terrain patch, built a little at a time', () => {
  const ceres = SOL.find((d) => d.id === 'ceres')!;
  const sites = systemSites({ defs: SOL }).filter((s) => s.body === 'ceres');

  it('globeJob is three.js SphereGeometry, vertex for vertex, pushed out by the coarse field, with the sphere\'s normals', () => {
    const { value: geo, yields } = drain(globeJob(ceres, sites, 48, 24, 4));
    expect(yields).toBeGreaterThan(24);
    const ref = new THREE.SphereGeometry(1, 48, 24);
    const f = drain(globeFactors(ceres, 48, 24, sites)).value;
    const p = geo.getAttribute('position'), q = ref.getAttribute('position');
    expect(p.count).toBe(q.count);
    for (let n = 0; n < q.count; n++) {
      expect(p.getX(n)).toBeCloseTo(q.getX(n) * f[n], 6);
      expect(p.getY(n)).toBeCloseTo(q.getY(n) * f[n], 6);
      expect(p.getZ(n)).toBeCloseTo(q.getZ(n) * f[n], 6);
      expect(geo.getAttribute('uv').getX(n)).toBeCloseTo(ref.getAttribute('uv').getX(n), 7);
      expect(geo.getAttribute('uv').getY(n)).toBeCloseTo(ref.getAttribute('uv').getY(n), 7);
      expect(geo.getAttribute('normal').getX(n)).toBeCloseTo(ref.getAttribute('normal').getX(n), 6);
    }
    expect(Array.from(geo.index!.array)).toEqual(Array.from(ref.index!.array));
    expect(geo.boundingSphere!.radius).toBeGreaterThan(1);
  });

  it('patchJob gives the same patch as buildTerrainPatch, in many small steps', () => {
    const site = sites[0];
    const mat = new THREE.MeshStandardMaterial();
    const { value: a, yields } = drain(patchJob(ceres, site.lat, site.lon + 0.3, mat, { sites }));
    const b = buildTerrainPatch(ceres, site.lat, site.lon + 0.3, { sites });
    expect(yields).toBeGreaterThan(50);
    expect([a.lat, a.lon, a.r0, a.radius]).toEqual([b.lat, b.lon, b.r0, b.radius]);
    expect(Array.from(a.mesh.geometry.getAttribute('position').array)).toEqual(Array.from(b.mesh.geometry.getAttribute('position').array));
  });
});
