// Rocks on the ground (sim/rockfield.ts) and the patch's detail coordinates
// (sim/worldground.ts PatchData.detail): deterministic, kept off bases, seated
// on the drawn ground, and continuous across patch rebuilds and the 180 deg
// seam.
import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { rangeBearing, type SurfaceSite } from './surface';
import { latticePatch, systemSites, worldOf } from './worldground';
import { HAZARD_SIZE, ROCK_CLASSES, ROCK_MIN, RockField, rockField, rockReach, rocksNear } from './rockfield';
import { BASE_KEEPOUT } from './baseworks';

declare const process: { env: Record<string, string | undefined> };
const say = (...a: unknown[]) => { if (process.env.TRACE) console.log(...a); };
const D = Math.PI / 180;
const ALL = systemSites({ defs: SOL });
const sitesOf = (id: string): SurfaceSite[] => ALL.filter((s) => s.body === id);
const def = (id: string) => SOL.find((d) => d.id === id)!;

describe('rocks on the ground', () => {
  it('are the same rocks every time, whoever asks first and in whatever order', () => {
    const ceres = def('ceres'), sites = sitesOf('ceres');
    const lat = sites[0].lat + 0.4, lon = sites[0].lon - 0.3;
    const a = rocksNear(ceres, sites, lat, lon, 900);
    // A fresh field, its cells made in another order, and a nearby centre.
    const f = new RockField(ceres, sites);
    for (const k of f.cellsNear(lat + 0.01, lon, 1500).reverse()) for (let c = ROCK_CLASSES - 1; c >= 0; c--) f.rocks(k, c);
    const b = f.near(lat, lon, 900);
    expect(a.length).toBeGreaterThan(50);
    expect(b.map((r) => [r.id, r.lat, r.lon, r.size])).toEqual(a.map((r) => [r.id, r.lat, r.lon, r.size]));
    // A smaller circle, or bigger rocks only: exactly the matching subset.
    const near = rocksNear(ceres, sites, lat, lon, 300), big = rocksNear(ceres, sites, lat, lon, 900, 1);
    expect(near.map((r) => r.id)).toEqual(a.filter((r) => r.range! <= 300).map((r) => r.id));
    expect(big.map((r) => r.id)).toEqual(a.filter((r) => r.size >= 1).map((r) => r.id));
    // Ids are unique.
    expect(new Set(a.map((r) => r.id)).size).toBe(a.length);
  });

  it('follow a power law from 0.3 m to house-sized, rarely, and more on rims and slopes than on plains', () => {
    const report: string[] = [];
    for (const id of ['moon', 'ceres', 'mercury', 'callisto', 'mars', 'pluto', 'io']) {
      if (id === 'moon' && !worldOf(def(id))) continue;
      const sites = sitesOf(id);
      const lat = (sites[0]?.lat ?? 5) + 0.6, lon = (sites[0]?.lon ?? 10) + 0.6;
      const f = rockField(def(id), sites);
      const t = performance.now();
      const keys = f.cellsNear(lat, lon, 2000);
      for (const k of keys) f.cell(k);
      const tc = performance.now() - t;
      const t2 = performance.now();
      let n = 0, visible = 0, biggest = 0, over2 = 0;
      for (const k of keys) for (let c = 0; c < ROCK_CLASSES; c++) for (const r of f.rocks(k, c)) {
        n++;
        biggest = Math.max(biggest, r.size);
        if (r.size >= HAZARD_SIZE) over2++;
        if (rangeBearing(lat, lon, r.lat, r.lon, worldOf(def(id))!.R).range < rockReach(r.size)) visible++;
        expect(r.size).toBeGreaterThanOrEqual(ROCK_MIN);
      }
      const tr = performance.now() - t2;
      report.push(`${id}: ${keys.length} cells (${tc.toFixed(0)} ms), ${n} rocks (${tr.toFixed(0)} ms), ${visible} within reach of the middle, ${over2} of 2 m+, biggest ${biggest.toFixed(1)} m`);
    }
    say(report.join('\n'));
    // Rims and slopes: the densest cells are the rocky ones.
    const f = rockField(def('mercury'), []);
    const ctx = f.cellsNear(10, 40, 30e3).slice(0, 400).map((k) => f.cell(k).context);
    const by = (p: (c: (typeof ctx)[number]) => boolean) => {
      const s = ctx.filter(p);
      return s.length ? s.reduce((a, c) => a + c.density, 0) / s.length : NaN;
    };
    const rims = by((c) => c.rim > 0.4), flat = by((c) => c.rim < 0.05 && c.slope < 5);
    say(`mercury: mean density on rims ${rims.toExponential(2)}, on flat ground ${flat.toExponential(2)} /m^2`);
    if (Number.isFinite(rims) && Number.isFinite(flat)) expect(rims).toBeGreaterThan(flat);
  });

  it('keep off aprons, pads, base works and their margins', () => {
    let checked = 0;
    for (const s of ALL.slice(0, 12)) {
      const d = def(s.body);
      if (!worldOf(d)) continue;
      const R = worldOf(d)!.R;
      for (const r of rocksNear(d, sitesOf(s.body), s.lat, s.lon, 3000)) {
        const { range, bearing } = rangeBearing(s.lat, s.lon, r.lat, r.lon, R);
        expect(range).toBeGreaterThan(s.level.apron + 150);
        const e = range * Math.sin(bearing * D), n = range * Math.cos(bearing * D);
        for (const p of s.pads) expect(Math.hypot(e - p.east, n - p.north)).toBeGreaterThan(p.radius + 150);
        for (const b of BASE_KEEPOUT) expect(e > b[0] - 30 && e < b[2] + 30 && n > b[1] - 30 && n < b[3] + 30).toBe(false);
        checked++;
      }
    }
    say('rocks checked near bases:', checked);
    expect(checked).toBeGreaterThan(100);
  });

  it('lie on the drawn ground: the patch under them is the physics\' ground', () => {
    const ceres = def('ceres'), sites = sitesOf('ceres');
    const lat = sites[0].lat + 0.5, lon = sites[0].lon + 0.5;
    const p = latticePatch(ceres, lat, lon, { sites });
    // Level 0 (20 m cells) out to 640 m, its outer 80 m morphing into level 1's: inside that, exactly the lattice.
    const rocks = rocksNear(ceres, sites, p.lat, p.lon, 540);
    let worst = 0;
    for (const r of rocks) worst = Math.max(worst, Math.abs(p.shape.radiusAt(r.lat, r.lon) - r.ground));
    say(`ceres: ${rocks.length} rocks within 540 m; drawn vs physics ground under them: worst ${worst.toExponential(2)} m`);
    expect(rocks.length).toBeGreaterThan(20);
    expect(worst).toBeLessThan(0.05);
  });
});

describe('detail coordinates on the patch', () => {
  /** Every vertex's true detail coordinates by its (lat, lon), from the uvs. */
  const byPlace = (p: ReturnType<typeof latticePatch>) => {
    const m = new Map<string, [number, number]>();
    for (let k = 0; k < p.count; k++) {
      const u = p.uvs[2 * k], v = p.uvs[2 * k + 1];
      const key = `${(((u % 1) + 1) % 1).toFixed(9)},${v.toFixed(9)}`;
      if (!m.has(key)) m.set(key, [p.detail[2 * k] + p.detailOffset[0], p.detail[2 * k + 1] + p.detailOffset[1]]);
    }
    return m;
  };

  it('are the same at a place whichever patch draws it (no swimming as the patch is rebuilt), and stay small', () => {
    for (const [id, lat, lon] of [['ceres', -20, 40], ['ceres', 0.1, 179.9], ['mercury', 70, -100]] as const) {
      const d = def(id), period = 4096;
      const frame = { lat, lon, period };
      const a = latticePatch(d, lat, lon, { detail: frame, cells: 32, levels: 3 });
      const b = latticePatch(d, lat + 0.02, lon + 0.03, { detail: frame, cells: 32, levels: 3 });
      const A = byPlace(a), B = byPlace(b);
      let shared = 0, worst = 0, small = 0;
      for (const [k, va] of A) {
        const vb = B.get(k);
        if (!vb) continue;
        shared++;
        worst = Math.max(worst, Math.abs(va[0] - vb[0]), Math.abs(va[1] - vb[1]));
      }
      for (const p of [a, b]) {
        expect(Math.abs(p.detailOffset[0] % period)).toBe(0);
        expect(Math.abs(p.detailOffset[1] % period)).toBe(0);
        for (let k = 0; k < p.detail.length; k++) small = Math.max(small, Math.abs(p.detail[k]));
      }
      say(`${id} ${lat},${lon}: ${shared} shared vertices, worst difference ${worst.toExponential(2)} m; largest coordinate on the GPU ${small.toFixed(0)} m`);
      expect(shared).toBeGreaterThan(50);
      expect(worst).toBeLessThan(0.01);
      expect(small).toBeLessThan(40e3); // float32 keeps millimetres
    }
  });

  it('run on smoothly across the 180 deg seam and match the patch\'s own axes', () => {
    const d = def('ceres');
    const p = latticePatch(d, 0.1, 179.99, { detail: { lat: 0, lon: 180, period: 4096 }, cells: 32, levels: 2 });
    // Between any two vertices of a triangle, the detail coordinates move as the positions do (rotated by detailAxes).
    const [a, b, c, e] = p.detailAxes;
    let worst = 0;
    for (let t = 0; t < 32 * 32 * 6; t += 3) {
      const i = p.indices[t], j = p.indices[t + 1];
      const dx = p.positions[3 * j] - p.positions[3 * i], dy = p.positions[3 * j + 1] - p.positions[3 * i + 1];
      const de = p.detail[2 * j] - p.detail[2 * i], dn = p.detail[2 * j + 1] - p.detail[2 * i + 1];
      worst = Math.max(worst, Math.abs(de - (a * dx + b * dy)), Math.abs(dn - (c * dx + e * dy)));
    }
    say(`ceres at the seam: detail vs patch axes, worst ${worst.toFixed(4)} m over a 20 m edge`);
    expect(worst).toBeLessThan(0.05);
  });
});
