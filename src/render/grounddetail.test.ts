// Close-range ground detail (render/grounddetail.ts) and the rocks drawn on
// the patch (render/rockfield.ts), headless: the atlas's fields, the anchor,
// the families, the material's graph, and rocks seated on the drawn ground.
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { SOL } from '../sim/sol';
import { latticePatch, systemSites } from '../sim/worldground';
import { rangeBearing } from '../sim/surface';
import {
  ANCHOR_GRID, DETAIL_LAYERS, DETAIL_PERIOD, FETCHES, GROUND_FAMILIES, SLOPE_SOFT, cpuDetail, detailAnchor, detailAtlasBytes, detailFieldsJob,
  groundMaterial, groundStyle, halfMips, mipChain, premix, type DetailQuality,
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
    // A body's mix: premixed, mipped, half floats (what the material's step() does on a change of body).
    const t = performance.now();
    const P = premix(full.value, 'regolith');
    const premixMs = performance.now() - t;
    const gpu = run(halfMips(P, full.value.size));
    say(`a body's mix: premix ${premixMs.toFixed(0)} ms, mips and half floats ${gpu.ms.toFixed(0)} ms in all, worst slice ${gpu.worstSlice.toFixed(1)} ms`);
    expect(gpu.value.length).toBe(10);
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

describe('the look of the detail (CPU model of the shader)', () => {
  const F = run(detailFieldsJob()).value;
  const mixes = new Map<string, Float32Array>();
  const mixOf = (fam: keyof typeof GROUND_FAMILIES) => {
    let m = mixes.get(fam);
    if (!m) mixes.set(fam, (m = premix(F, fam)));
    return m;
  };
  const D = Math.PI / 180;
  const sunAt = (elev: number, az = 90): [number, number, number] => [Math.cos(elev * D) * Math.sin(az * D), Math.cos(elev * D) * Math.cos(az * D), Math.sin(elev * D)];
  const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))];
  const stats = (fam: keyof typeof GROUND_FAMILIES, fp: number, elev: number, apron = 0, quality: DetailQuality = 'medium') => {
    const P = mixOf(fam);
    const vals: number[] = [], slopes: number[] = [];
    let fetches = 0, worstFetches = 0;
    for (let k = 0; k < 3000; k++) {
      const x = 1000 * ((k * 0.7548776) % 1) + 0.37 * k, y = 1000 * ((k * 0.5698403) % 1) - 0.21 * k;
      const d = cpuDetail(P, F.size, x, y, fp, sunAt(elev), apron, quality);
      vals.push(d.light * d.albedo);
      slopes.push(Math.hypot(d.gx, d.gy));
      fetches += d.fetches;
      worstFetches = Math.max(worstFetches, d.fetches);
    }
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    return {
      mean, sd, p01: pct(vals, 0.01), p99: pct(vals, 0.99), min: Math.min(...vals), slope50: pct(slopes, 0.5), slope99: pct(slopes, 0.99),
      fetches: fetches / vals.length, worstFetches,
    };
  };

  it('keeps flat ground at a low sun an even mid-tone: as bright as the globe on average, never black, never glaring', () => {
    for (const [fam, quality] of [['regolith', 'medium'], ['regolith', 'high'], ['regolith', 'low'], ['rock', 'medium'], ['ice', 'medium'], ['basalt', 'medium'], ['dust', 'medium']] as const) {
      for (const [fp, what] of [[0.01, 'at the feet'], [0.3, 'tens of metres off'], [3, 'a few hundred metres off'], [30, 'from km up']] as const) {
        const st = stats(fam, fp, 19, 0, quality);
        say(`${fam} ${quality} ${what} (sun 19 deg): light x albedo over the flat globe's: mean ${st.mean.toFixed(2)}, sd ${st.sd.toFixed(2)}, 1% ${st.p01.toFixed(2)}, 99% ${st.p99.toFixed(2)}, min ${st.min.toFixed(2)}; slope median ${st.slope50.toFixed(3)}, 99% ${st.slope99.toFixed(3)}; fetches ${st.fetches.toFixed(1)} (worst ${st.worstFetches})`);
        expect(st.worstFetches).toBeLessThanOrEqual(FETCHES[quality].worst);
        expect(st.mean).toBeGreaterThan(0.9);
        expect(st.mean).toBeLessThan(1.12);
        expect(st.p01).toBeGreaterThan(0.35);
        expect(st.min).toBeGreaterThan(0.15);
        expect(st.p99).toBeLessThan(1.9);
        expect(st.sd).toBeLessThan(0.32);
        expect(st.slope99).toBeLessThan(SLOPE_SOFT);
      }
    }
    // A higher sun: flatter still.
    const hi = stats('regolith', 0.3, 45);
    expect(hi.sd).toBeLessThan(0.15);
  });

  it('is quieter on an apron (compacted) but not blank', () => {
    const open = stats('regolith', 0.3, 19), apron = stats('regolith', 0.3, 19, 1);
    say(`apron: sd ${apron.sd.toFixed(3)} against open ground ${open.sd.toFixed(3)}`);
    expect(apron.sd).toBeLessThan(open.sd);
    expect(apron.sd).toBeGreaterThan(0.02);
    expect(Math.abs(apron.mean - 1)).toBeLessThan(0.08);
  });

  it('keeps each layer\'s slopes within bounds', () => {
    for (let n = 0; n < DETAIL_LAYERS.length; n++) {
      const L = DETAIL_LAYERS[n];
      // A footprint that leaves this layer on and the finer ones off.
      const fp = n === 3 ? 0.001 : (2 * DETAIL_LAYERS[n + 1].T) / 24;
      const st = stats('regolith', fp, 19);
      say(`layer ${L.T} m (with the coarser): slope median ${st.slope50.toFixed(3)}, 99% ${st.slope99.toFixed(3)}`);
      expect(st.slope50).toBeGreaterThan(0.01);
      expect(st.slope99).toBeLessThan(SLOPE_SOFT);
    }
  });

  it('medium looks like high: the same brightness and nearly the same contrast', () => {
    for (const fp of [0.01, 0.3, 3]) {
      const m = stats('regolith', fp, 19, 0, 'medium'), h = stats('regolith', fp, 19, 0, 'high');
      say(`fp ${fp}: medium mean ${m.mean.toFixed(3)} sd ${m.sd.toFixed(3)} (${m.fetches.toFixed(1)} fetches), high mean ${h.mean.toFixed(3)} sd ${h.sd.toFixed(3)} (${h.fetches.toFixed(1)} fetches)`);
      expect(Math.abs(m.mean - h.mean)).toBeLessThan(0.03);
      expect(Math.abs(m.sd - h.sd)).toBeLessThan(0.04);
    }
  });

  it('does not repeat: the 256 m layer is not correlated with itself a tile on (stochastic tiling)', () => {
    const P = mixOf('regolith');
    // Footprint 3 m: the 4 m and 32 m layers are off, the 256 m and 2048 m on.
    let sig: number[] = [];
    const line = (variants: boolean) => Array.from({ length: 9000 }, (_, k) => cpuDetail(P, F.size, 2 * k, 731, 3, sunAt(19), 0, 'medium', variants).gx);
    const corr = (lag: number) => {
      const n = sig.length - lag;
      let ma = 0, mb = 0;
      for (let k = 0; k < n; k++) { ma += sig[k]; mb += sig[k + lag]; }
      ma /= n; mb /= n;
      let ab = 0, aa = 0, bb = 0;
      for (let k = 0; k < n; k++) { const a = sig[k] - ma, b = sig[k + lag] - mb; ab += a * b; aa += a * a; bb += b * b; }
      return ab / Math.sqrt(aa * bb);
    };
    sig = line(false);
    const plain = corr(128);
    sig = line(true);
    const tile = corr(128), two = corr(256), other = corr(68);
    const worstLag = Math.max(...[1, 2, 3, 4, 5, 6, 7, 8].map((t) => Math.abs(corr(128 * t))));
    say(`autocorrelation of the slope along 18 km: a 256 m tile on ${tile.toFixed(2)} (plain tiling: ${plain.toFixed(2)}), two tiles ${two.toFixed(2)}, worst of 1-8 tiles ${worstLag.toFixed(2)}, 137 m on ${other.toFixed(2)}`);
    expect(plain).toBeGreaterThan(0.45); // the test can see repetition
    expect(Math.abs(tile)).toBeLessThan(0.35);
    expect(Math.abs(two)).toBeLessThan(0.35);
    expect(worstLag).toBeLessThan(0.35);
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

  it('becomes ready on a frame budget with its style set every frame (as main.ts does), and switches worlds', () => {
    // Until 2026-12-13 each call restarted the mix: never ready (Mars: 45 s of making in the browser, no detail).
    const m = groundMaterial();
    const run = (id: string) => {
      let f = 0;
      for (; f < 3000 && !m.info().ready; f++) {
        m.style(groundStyle(def(id)));
        m.step(3);
      }
      return f;
    };
    expect(run('moon')).toBeLessThan(3000);
    m.style(groundStyle(def('mars')));
    m.step(0.01);
    expect(m.info().ready).toBe(false);
    expect(run('mars')).toBeLessThan(400);
    // Back to Mars's style while it is made: nothing to do.
    m.style(groundStyle(def('mars')));
    expect(m.info().ready).toBe(true);
  }, 120000);

  it('builds the material\'s node graph without a GPU', () => {
    const m = groundMaterial();
    m.style(groundStyle(def('europa')));
    for (const q of ['low', 'medium', 'high'] as const) {
      m.quality(q);
      expect(m.material.colorNode).toBeTruthy();
    }
    m.detail(false);
    expect(m.material.normalNode).toBeTruthy(); // the plain material: no detail, but the rim's hand-over to the globe's normals
    expect(m.material.maskNode).toBeTruthy();
    m.detail(true);
    m.quality('medium');
    m.patch({ r0: 1e6, maskRadius: 18e3, R: 1e6, detailAxes: [1, 0, 0, 1] });
    m.sun(0.3, 0.2, 0.93);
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
    // Still: no rebuild, no upload, next to no time (the bug was a rebuild every frame for ever, 20-30 ms).
    const uploads = layer.stats.uploads;
    t = performance.now();
    for (let k = 0; k < 100; k++) layer.update(mercury, [], p.shape, [100, 0, z + 3]);
    const still = (performance.now() - t) / 100;
    say(`mercury rocks, eye still: ${still.toFixed(3)} ms a frame, ${layer.stats.uploads - uploads} uploads in 100 frames`);
    expect(layer.stats.uploads).toBe(uploads);
    expect(still).toBeLessThan(0.2);
    t = performance.now();
    layer.update(mercury, [], p.shape, [100, 0, z + 1500]);
    const high = performance.now() - t;
    say(`mercury rocks, eye 3 m up: ${low.near} near + ${low.far} far (of ${low.scanned} looked at), ${low.tris} triangles; first fill ${first.toFixed(0)} ms, a 10 m move ${Math.min(...moves).toFixed(1)}-${Math.max(...moves).toFixed(1)} ms, from 1.5 km up ${high.toFixed(1)} ms (${layer.stats.far} rocks)`);
    expect(low.near + low.far).toBeGreaterThan(500);
    expect(Math.min(...moves)).toBeLessThan(20);
  });
});

describe('the globe under the patch', () => {
  it('leaves out the triangles wholly inside the hole (no shading under the patch) and puts them back', async () => {
    const { GlobeHole, sphereSegments } = await import('./worldrelief');
    const geo = new THREE.SphereGeometry(1, 1536, 768);
    expect(sphereSegments(geo)).toEqual({ w: 1536, h: 768 });
    const before = Array.from(geo.index!.array);
    const hole = new GlobeHole();
    const R = 1737400, angle = 18e3 / R;
    let t = performance.now();
    hole.cut(geo, 0.3, 1.4, angle);
    const cutMs = performance.now() - t;
    const idx = geo.index!.array, pos = geo.getAttribute('position'), uvs = geo.getAttribute('uv');
    // Every cut triangle is degenerate and was wholly inside; few wholly inside are kept (a cell goes only if both its triangles are in).
    const D = Math.PI / 180, c = [Math.cos(0.3 * D) * Math.cos(1.4 * D), Math.cos(0.3 * D) * Math.sin(1.4 * D), Math.sin(0.3 * D)];
    const inside = (v: number) => {
      const la = (uvs.getY(v) * 180 - 90) * D, lo = (uvs.getX(v) * 360 - 180) * D;
      return Math.cos(la) * Math.cos(lo) * c[0] + Math.cos(la) * Math.sin(lo) * c[1] + Math.sin(la) * c[2] > Math.cos(angle);
    };
    let cut = 0, missed = 0;
    for (let k = 0; k < idx.length; k += 3) {
      if (idx[k] === idx[k + 1] && idx[k] === idx[k + 2]) {
        cut++;
        for (let j = 0; j < 3; j++) expect(inside(before[k + j])).toBe(true);
      } else if ([0, 1, 2].every((j) => inside(idx[k + j])) && [0, 1, 2].every((j) => inside(before[k + j]))) missed++;
    }
    void pos;
    say(`globe hole on the Moon's 1536 x 768 relief: ${cut} triangles left out (${missed} wholly inside kept: half-cells at the rim), ${cutMs.toFixed(1)} ms`);
    expect(cut).toBe(hole.count);
    expect(cut).toBeGreaterThan(10);
    expect(missed).toBeLessThan(cut * 0.6);
    t = performance.now();
    hole.restore();
    say(`restored in ${(performance.now() - t).toFixed(2)} ms`);
    expect(Array.from(geo.index!.array)).toEqual(before);
  });
});
