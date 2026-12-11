// Close-range ground detail (render/grounddetail.ts) and the rocks drawn on
// the patch (render/rockfield.ts), headless: the atlas's fields, the anchor,
// the families, the material's graph, and rocks seated on the drawn ground.
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { SOL } from '../sim/sol';
import { latticePatch, systemSites } from '../sim/worldground';
import { rangeBearing } from '../sim/surface';
import {
  ANCHOR_GRID, DETAIL_LAYERS, DETAIL_PERIOD, detailAnchor, detailAtlasBytes, detailAtlasJob, detailFieldsJob, groundMaterial, groundStyle, mipChain,
} from './grounddetail';
import { RockLayer, rockGeometry, toLatLon } from './rockfield';

declare const process: { env: Record<string, string | undefined> };
const say = (...a: unknown[]) => { if (process.env.TRACE) console.log(...a); };
const def = (id: string) => SOL.find((d) => d.id === id)!;

function run<T>(g: Generator<void, T, void>): { value: T; steps: number; worstSlice: number; ms: number } {
  let steps = 0, worst = 0;
  const t0 = performance.now();
  for (;;) {
    const t = performance.now();
    const s = g.next();
    worst = Math.max(worst, performance.now() - t);
    if (s.done) return { value: s.value, steps, worstSlice: worst, ms: performance.now() - t0 };
    steps++;
  }
}

describe('the detail atlas', () => {
  const S = 128; // small for speed: the same code as the 512 the game makes
  const a = run(detailFieldsJob(S, 77)).value;

  it('is deterministic, made in slices, and its tiles divide the detail period', () => {
    const b = run(detailFieldsJob(S, 77)).value;
    for (let t = 0; t < 3; t++) expect(Array.from(b.tex[t])).toEqual(Array.from(a.tex[t]));
    const c = run(detailFieldsJob(S, 78)).value;
    expect(Array.from(c.tex[0].slice(0, 400))).not.toEqual(Array.from(a.tex[0].slice(0, 400)));
    for (const L of DETAIL_LAYERS) expect(DETAIL_PERIOD % L.T).toBe(0);
    const full = run(detailFieldsJob());
    const gpu = run(detailAtlasJob());
    say(`atlas textures (fields, mips, half floats): ${gpu.ms.toFixed(0)} ms in all, worst slice ${gpu.worstSlice.toFixed(1)} ms`);
    expect(gpu.value.length).toBe(3);
    expect(gpu.value[0].mipmaps.length).toBe(10);
    say(`atlas 512: ${full.ms.toFixed(0)} ms in all, ${full.steps} slices, worst slice ${full.worstSlice.toFixed(1)} ms; GPU ${(detailAtlasBytes() / 2 ** 20).toFixed(1)} MB with mips`);
    expect(full.worstSlice).toBeLessThan(40);
  });

  it('tiles without a seam: slopes across the wrap like slopes inside, every channel near zero mean', () => {
    for (let t = 0; t < 3; t++) {
      const f = a.tex[t];
      for (let ch = 0; ch < 4; ch++) {
        if (t === 2 && ch === 3) continue; // the crater height, in tile units: not a slope
        let mean = 0, inner = 0, edge = 0, sd = 0;
        for (let k = 0; k < S * S; k++) mean += f[4 * k + ch];
        mean /= S * S;
        for (let k = 0; k < S * S; k++) sd += (f[4 * k + ch] - mean) ** 2;
        sd = Math.sqrt(sd / (S * S)) || 1;
        // Mean absolute jump between neighbours: inside the tile, and across its edges.
        for (let y = 0; y < S; y++) {
          for (let x = 0; x < S - 1; x++) inner += Math.abs(f[4 * (y * S + x + 1) + ch] - f[4 * (y * S + x) + ch]);
          edge += Math.abs(f[4 * (y * S) + ch] - f[4 * (y * S + S - 1) + ch]);
        }
        inner /= S * (S - 1);
        edge /= S;
        expect(Math.abs(mean) / sd).toBeLessThan(0.15);
        expect(edge).toBeLessThan(2.5 * inner + 1e-6);
      }
    }
  });

  it('keeps averages through its mip chain (slopes filter to the slope of the filtered ground)', () => {
    const chain = mipChain(a.tex[0], S);
    expect(chain.length).toBe(Math.log2(S) + 1);
    const last = chain[chain.length - 1].data;
    let m = 0;
    for (let k = 0; k < S * S; k++) m += a.tex[0][4 * k];
    expect(last[0]).toBeCloseTo(m / (S * S), 5);
  });
});

describe('the detail frame and the ground families', () => {
  it('anchors on a 40 km grid and keeps its anchor while the ship is near it', () => {
    const R = def('ceres').radius;
    const a = detailAnchor(R, 10, 20);
    expect(rangeBearing(a.lat, a.lon, 10, 20, R).range).toBeLessThan(ANCHOR_GRID);
    expect(detailAnchor(R, 10.001, 20.001)).toEqual(a);
    // Kept 20 km off; replaced 40 km off.
    const q20 = { lat: a.lat + (20e3 / R) * (180 / Math.PI), lon: a.lon };
    expect(detailAnchor(R, q20.lat, q20.lon, a)).toBe(a);
    const q40 = { lat: a.lat + (40e3 / R) * (180 / Math.PI), lon: a.lon };
    expect(detailAnchor(R, q40.lat, q40.lon, a)).not.toBe(a);
    // At the pole and across the seam it is still a point near the ship.
    for (const [la, lo] of [[89.99, 10], [-89.9, -170], [0, 179.999], [0, -179.999]]) {
      const b = detailAnchor(R, la, lo);
      expect(rangeBearing(b.lat, b.lon, la, lo, R).range).toBeLessThan(ANCHOR_GRID);
    }
  });

  it('gives each body its ground', () => {
    const got = Object.fromEntries(['moon', 'mercury', 'ceres', 'mars', 'io', 'europa', 'callisto', 'pluto'].map((id) => [id, groundStyle(def(id)).primary]));
    say('families:', JSON.stringify(got));
    expect(got.moon).toBe('regolith');
    expect(got.mercury).toBe('regolith');
    expect(got.io).toBe('basalt');
    expect(got.mars).toBe('dust');
  });

  it('builds the material\'s node graph without a GPU', () => {
    const m = groundMaterial();
    m.style(groundStyle(def('europa')));
    m.patch({ r0: 1e6, maskRadius: 18e3, R: 1e6, detailAxes: [1, 0, 0, 1] });
    m.sun(0.3, 0.2, 0.93);
    m.detail(false);
    m.grey(true);
    expect(m.material.colorNode).toBeTruthy();
    expect(m.material.normalNode).toBeTruthy();
    expect(m.material.maskNode).toBeTruthy();
  });
});

describe('rocks drawn on the patch', () => {
  it('have closed, bounded, seeded shapes', () => {
    for (let s = 0; s < 6; s++) {
      const g = rockGeometry(s, 1), h = rockGeometry(s, 1);
      expect(Array.from(g.getAttribute('position').array)).toEqual(Array.from(h.getAttribute('position').array));
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      expect(bb.min.z).toBeCloseTo(-0.5, 5);
      expect(bb.max.z).toBeCloseTo(0.5, 5);
      expect(Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y)).toBeCloseTo(1, 5);
    }
  });

  it('sit on the drawn ground, partly sunk, none on the apron, within reach, quickly', () => {
    const ceres = def('ceres'), sites = systemSites({ defs: SOL }).filter((s) => s.body === 'ceres');
    const site = sites[0];
    for (const [dlat, dlon] of [[0.02, 0.03], [0.4, -0.3]]) {
      const p = latticePatch(ceres, site.lat + dlat, site.lon + dlon, { sites });
      const layer = new RockLayer();
      // The eye 3 m over the patch's centre.
      const eye: [number, number, number] = [0, 0, p.shape.radiusAt(p.lat, p.lon) - p.r0 + 3];
      let t = performance.now();
      for (let n = 0; n < 200 && (n === 0 || layer.stats.pending > 0); n++) layer.update(ceres, sites, p.shape, eye, 50);
      const first = performance.now() - t;
      t = performance.now();
      layer.update(ceres, sites, p.shape, [eye[0] + 9, eye[1], eye[2]]);
      const move = performance.now() - t;
      let checked = 0, worstBury = -Infinity, worstFloat = -Infinity;
      const m = new THREE.Matrix4(), c = new THREE.Vector3(), bottom = new THREE.Vector3(), top = new THREE.Vector3();
      for (const mesh of layer.group.children as THREE.InstancedMesh[]) {
        for (let k = 0; k < mesh.count; k++) {
          mesh.getMatrixAt(k, m);
          c.set(0, 0, 0).applyMatrix4(m);
          bottom.set(0, 0, -0.5).applyMatrix4(m);
          top.set(0, 0, 0.5).applyMatrix4(m);
          const ll = toLatLon(p.shape, [c.x, c.y, c.z]);
          const g = p.shape.radiusAt(ll.lat, ll.lon);
          const bl = toLatLon(p.shape, [bottom.x, bottom.y, bottom.z]), tl = toLatLon(p.shape, [top.x, top.y, top.z]);
          const h = top.distanceTo(bottom);
          // Its foot is in the ground, its top out of it.
          worstFloat = Math.max(worstFloat, (bl.radius - p.shape.radiusAt(bl.lat, bl.lon)) / h);
          worstBury = Math.max(worstBury, (p.shape.radiusAt(tl.lat, tl.lon) - tl.radius) / h);
          expect(rangeBearing(site.lat, site.lon, ll.lat, ll.lon, ceres.radius).range).toBeGreaterThan(site.level.apron + 150);
          expect(Number.isFinite(g)).toBe(true);
          checked++;
        }
      }
      say(`ceres rocks round ${dlat},${dlon}: ${layer.stats.near} near + ${layer.stats.far} far drawn, ${layer.triangles()} triangles; first fill ${first.toFixed(0)} ms (${layer.stats.cells} cells), an 9 m move ${move.toFixed(1)} ms; foot over ground worst ${worstFloat.toFixed(2)} h, top under ground worst ${worstBury.toFixed(2)} h`);
      expect(worstFloat).toBeLessThan(0);
      expect(worstBury).toBeLessThan(0);
      if (dlat > 0.1) expect(checked).toBeGreaterThan(50);
    }
  });

  it('cost a few milliseconds to update on rocky ground (Mercury, no bases)', () => {
    const mercury = def('mercury');
    const p = latticePatch(mercury, 10, 40, {});
    const layer = new RockLayer();
    const z = p.shape.radiusAt(p.lat, p.lon) - p.r0;
    let t = performance.now();
    for (let n = 0; n < 200 && (n === 0 || layer.stats.pending > 0); n++) layer.update(mercury, [], p.shape, [0, 0, z + 3], 50);
    const first = performance.now() - t;
    const moves: number[] = [];
    for (let k = 1; k <= 10; k++) {
      t = performance.now();
      layer.update(mercury, [], p.shape, [10 * k, 0, z + 3]);
      moves.push(performance.now() - t);
    }
    const low = { ...layer.stats, tris: layer.triangles() };
    t = performance.now();
    layer.update(mercury, [], p.shape, [100, 0, z + 1500]);
    const high = performance.now() - t;
    say(`mercury rocks, eye 3 m up: ${low.near} near + ${low.far} far (of ${low.scanned} looked at), ${low.tris} triangles; first fill ${first.toFixed(0)} ms, a 10 m move ${Math.min(...moves).toFixed(1)}-${Math.max(...moves).toFixed(1)} ms, from 1.5 km up ${high.toFixed(1)} ms (${layer.stats.far} rocks)`);
    expect(low.near + low.far).toBeGreaterThan(500);
    expect(Math.min(...moves)).toBeLessThan(20);
  });
});
