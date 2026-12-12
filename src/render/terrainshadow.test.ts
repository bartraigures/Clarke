// Stage 2 shadows: the terrain's ceilings against a brute-force march, a
// synthetic crater's shadow length (rim height / tan(elevation)), the
// cascades handing over, and the casters' frustum.
import { describe, expect, it } from 'vitest';
import {
  NO_GROUND, TERRAIN_CASCADES, TerrainShadows, marchCeiling, rasterHeights, sweepCeilings, sampleCeiling, toGrid, type Grid,
} from './terrainshadow';
import { CASTER_MAP, CASTER_TALL, casterLight, fitCasterFrustum } from './castershadows';

const deg = Math.PI / 180;

/** A crater: a bowl of radius R and depth d, its rim `rim` m above the plain, falling off outside over R/2. */
function crater(R: number, depth: number, rim: number) {
  return (x: number, y: number) => {
    const r = Math.hypot(x, y) / R;
    if (r < 1) return rim - depth * (1 - r * r) + (rim * r ** 4 - rim) * 0 ; // bowl: rim at r = 1, floor at rim - depth
    return rim * Math.max(0, 1 - (r - 1) * 2);
  };
}

/** A grid mesh over [-L, L]^2 sampling h, in the patch's axes. */
function meshOf(h: (x: number, y: number) => number, L: number, n: number) {
  const pos: number[] = [], idx: number[] = [];
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = -L + (2 * L * i) / n, y = -L + (2 * L * j) / n;
      pos.push(x, y, h(x, y));
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      idx.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

describe('the rasteriser', () => {
  it('takes the highest surface in each texel, nothing outside', () => {
    const m = meshOf((x, y) => 0.01 * x + 0.02 * y, 100, 20);
    const g: Grid = { size: 64, cell: 2, cu: 0, cv: 0, ca: 1, sa: 0 };
    const h = rasterHeights(m.positions, m.indices, g);
    for (const [i, j] of [[0, 0], [10, 40], [63, 63], [32, 5]]) {
      const x = (i + 0.5 - 32) * 2, y = (j + 0.5 - 32) * 2;
      expect(h[j * 64 + i]).toBeCloseTo(0.01 * x + 0.02 * y, 4);
    }
    const far: Grid = { ...g, cu: 1000 };
    expect(rasterHeights(m.positions, m.indices, far)[0]).toBe(NO_GROUND);
  });
  it('turns the grid with the sun\'s azimuth', () => {
    const a = 30 * deg, g: Grid = { size: 16, cell: 1, cu: 0, cv: 0, ca: Math.cos(a), sa: Math.sin(a) };
    const [gx, gy] = toGrid(g, Math.cos(a) * 3, Math.sin(a) * 3); // 3 m towards the sun
    expect(gx).toBeCloseTo(11, 9);
    expect(gy).toBeCloseTo(8, 9);
  });
});

describe('ceilings', () => {
  it('match a brute-force march over random hills', () => {
    const hills = (x: number, y: number) => 30 * Math.sin(x / 137) * Math.cos(y / 153) + 6 * Math.sin((x + y) / 41); // slopes to ~0.4
    const az = 57 * deg, el = 4 * deg, ca = Math.cos(az), sa = Math.sin(az);
    const m = meshOf(hills, 1200, 600);
    const g: Grid = { size: 256, cell: 4, cu: 0, cv: 0, ca, sa };
    const h = rasterHeights(m.positions, m.indices, g);
    const rg = sweepCeilings(h, g, Math.tan(el), new Float32Array(2 * 256 * 256));
    let worst = 0, worstStep = 0;
    for (let k = 0; k < 200; k++) {
      const i = 20 + ((k * 37) % 200), j = 20 + ((k * 91) % 200);
      // Texel centre in the patch's axes.
      const u = (i + 0.5 - 128) * 4, v = (j + 0.5 - 128) * 4;
      const x = u * ca - v * sa, y = u * sa + v * ca;
      const reach = (256 - i - 0.5) * 4; // as far as the grid holds towards the sun
      const H = marchCeiling(hills, x, y, ca, sa, Math.tan(el), 0.5, reach - 2);
      const [Hg] = sampleCeiling(rg, 256, i + 0.5, j + 0.5);
      worst = Math.max(worst, Math.abs(H - Hg));
      // Marched in texel steps along the same row: the sweep's own sampling, so only the mesh's facets differ.
      worstStep = Math.max(worstStep, Math.abs(marchCeiling(hills, x, y, ca, sa, Math.tan(el), 4, reach - 2) - Hg));
    }
    expect(worstStep).toBeLessThan(0.3);
    // Continuously: the ground between texel centres is missed by at most its slope over a texel.
    expect(worst).toBeLessThan(0.4 * 4);
  });

  it('a crater rim casts a shadow rim height / tan(elevation) long', () => {
    // Plain at 0, a 2 km crater with its rim 60 m up; sun from the east (+x) at 4 deg.
    const R = 1000, rim = 60, h = crater(R, 300, rim);
    const el = 4 * deg, tanE = Math.tan(el);
    const m = meshOf(h, 3000, 1500);
    const g: Grid = { size: 1024, cell: 5, cu: 0, cv: 0, ca: 1, sa: 0 };
    const hh = rasterHeights(m.positions, m.indices, g);
    const rg = sweepCeilings(hh, g, tanE, new Float32Array(2 * 1024 * 1024));
    // West of the crater, on the plain beyond its outer slope (it falls to 0 at 1.5 R): shadowed out to where the rim's ray lands.
    const lit = (x: number) => {
      const [gx, gy] = toGrid(g, x, 0);
      const [H] = sampleCeiling(rg, 1024, gx, gy);
      return h(x, 0) > H;
    };
    // The western rim's own shadow runs from it; the rim at x = -R, so the shadow ends near x = -R - rim/tanE.
    const end = -R - rim / tanE;
    expect(lit(end + 40)).toBe(false);
    expect(lit(end - 40)).toBe(true);
    // Inside: the eastern rim shades the floor; with a 300 m deep bowl at 4 deg the floor near the eastern wall is dark.
    expect(lit(R * 0.8)).toBe(false);
    // East of the crater, facing the sun, lit.
    expect(lit(R * 1.2)).toBe(true);
  });

  it('the fine cascade takes its sunward edge from the coarse', () => {
    // A ridge 6 km sunward of a fine grid only 2 km wide still shades the ground in it.
    const ridge = (x: number) => (Math.abs(x - 6000) < 100 ? 400 : 0);
    const m = meshOf((x) => ridge(x), 20000, 2000);
    const t = new TerrainShadows('medium');
    const inp = {
      patch: { id: 'a', positions: m.positions, indices: m.indices, lat: 0, lon: 0, r0: 1 },
      sun: [Math.cos(3 * deg), 0, Math.sin(3 * deg)] as [number, number, number],
      eye: [0, 0, 50] as [number, number, number], sunAngle: 0.0093, fill: 0.04,
    };
    for (let k = 0; k < 400 && t.info().builds === 0; k++) t.update(inp, 50);
    expect(t.active).toBe(true);
    const fine = TERRAIN_CASCADES.medium[0];
    expect(fine.size * fine.cell).toBeLessThan(6000);
    // 400 m at 3 deg reaches 7.6 km: the eye's ground (6 km from the ridge) is dark, the far side of the shadow lit.
    expect(t.litAt(0, 0, 0)).toBeLessThan(0.1);
    expect(t.litAt(-3000, 0, 0)).toBeGreaterThan(0.95);
    // Points high above it are in the sun.
    expect(t.litAt(0, 0, 400)).toBeGreaterThan(0.95);
  });

  it('is off with the sun down, and remade when the sun moves', () => {
    const m = meshOf(() => 0, 2000, 10);
    const t = new TerrainShadows('low');
    const base = { patch: { id: 'a', positions: m.positions, indices: m.indices, lat: 0, lon: 0, r0: 1 }, eye: [0, 0, 10] as [number, number, number], sunAngle: 0.0093, fill: 0.04 };
    t.update({ ...base, sun: [0, Math.cos(0.2), -Math.sin(0.2)] }, 50);
    expect(t.active).toBe(false);
    for (let k = 0; k < 100 && t.info().builds < 1; k++) t.update({ ...base, sun: [Math.cos(0.1), 0, Math.sin(0.1)] }, 50);
    expect(t.info().builds).toBe(1);
    for (let k = 0; k < 100; k++) t.update({ ...base, sun: [Math.cos(0.1), 0, Math.sin(0.1)] }, 50);
    expect(t.info().builds).toBe(1); // nothing changed: not remade
    for (let k = 0; k < 100 && t.info().builds < 2; k++) t.update({ ...base, sun: [Math.cos(0.11), 0, Math.sin(0.11)] }, 50);
    expect(t.info().builds).toBe(2);
  });
});

describe('the casters\' map', () => {
  it('holds every caster whose shadow can reach the square', () => {
    for (const elDeg of [2, 5, 30, 89]) {
      const el = elDeg * deg, sun: [number, number, number] = [Math.cos(el), 0, Math.sin(el)];
      const half = CASTER_MAP.medium!.half;
      const f = fitCasterFrustum([0, 0, 0], half, sun, [0, 0, 1], 2048);
      // A mast CASTER_TALL high whose shadow tip lands at the square's far corner (towards the sun, the near side).
      const tipX = half, base = tipX + CASTER_TALL / Math.tan(el);
      for (const p of [[base, half, CASTER_TALL], [base, -half, 0], [-half, -half, 0], [half, half, 0]] as [number, number, number][]) {
        const [x, y, d] = casterLight(f, p);
        if (p[2] === 0 && p[0] === base) continue;
        expect(Math.abs(x), `${elDeg} x`).toBeLessThanOrEqual(f.half + 1e-6);
        expect(Math.abs(y), `${elDeg} y`).toBeLessThanOrEqual(f.half + CASTER_TALL + 1e-6);
        expect(d, `${elDeg} near`).toBeGreaterThan(f.near);
        expect(d, `${elDeg} far`).toBeLessThan(f.far);
      }
      expect(f.texel).toBeCloseTo((2 * half) / 2048, 9);
    }
  });
});
