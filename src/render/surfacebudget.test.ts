// The surface's budgets, headless (docs/surfacegfx.md 9.4): per tier, texture
// fetches per ground pixel, draws, texture bytes and the rocks' instance
// counts against the table in render/surfacebudget.ts; the frame governor;
// the bench's arithmetic. A change that adds a fetch, a draw or a texture, or
// doubles a band, fails here until the table is raised on purpose.
import { describe, expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { FETCHES, QUALITY, detailAtlasBytes } from './grounddetail';
import { SHADOW_SIZE } from './shadows';
import { TERRAIN_CASCADES } from './terrainshadow';
import { CASTER_MAP } from './castershadows';
import { LODS, NEAR_LOD, RockLayer } from './rockfield';
import { rockReach, ROCK_SHAPES } from '../sim/rockfield';
import {
  FrameGovernor, GPU_OVER, HOLD_DOWN, HOLD_UP, LAYER_NAMES, SCALE_LADDER, SURFACE_TIERS, TIERS, benchRows, benchStat, defaultTier, expectedRocks,
} from './surfacebudget';

declare const process: { env: Record<string, string | undefined> };

/** Texture bytes a tier holds for the close-up ground: the detail atlases, the ship's map, the terrain's grids, the casters' map. */
function tierBytes(t: keyof typeof TIERS): number {
  const T = TIERS[t];
  const ship = SHADOW_SIZE[T.ship] ** 2 * 4; // R32F
  const terrain = TERRAIN_CASCADES[T.terrain].reduce((a, c) => a + c.size * c.size * 8, 0); // RG32F
  const cm = CASTER_MAP[T.casters];
  return detailAtlasBytes() + ship + terrain + (cm ? cm.size * cm.size * 4 : 0);
}

/** Draws the close-up ground adds: the patch, and each mesh of the rock layer (since S1: 3 levels of detail and the contact shadows). */
function groundDraws(): number {
  const rocks = new RockLayer();
  return 1 + rocks.group.children.filter((c) => (c as THREE.Mesh).isMesh).length;
}

describe('tiers', () => {
  it('every tier is in the table; phones 60 fps at a render scale of 0.75, desktops 120 at medium', () => {
    for (const t of SURFACE_TIERS) expect(TIERS[t], t).toBeTruthy();
    expect(TIERS.phone.fps).toBe(60);
    expect(TIERS.phone.scale).toBe(0.75);
    expect(TIERS.medium.fps).toBe(120);
    expect(TIERS.high.fps).toBeGreaterThanOrEqual(90);
    expect(defaultTier(true)).toBe('phone');
    expect(defaultTier(false)).toBe('medium');
    for (const t of SURFACE_TIERS) expect(QUALITY[TIERS[t].detail], t).toBeTruthy();
    // The phone's detail: one copy (no anti-tiling), one shadow layer (the 32 m one, near the eye).
    expect(QUALITY.phone.copies(0)).toBe(0);
    expect(QUALITY.phone.shadowLayers).toEqual([2]);
    expect(CASTER_MAP[TIERS.phone.casters]).toBeNull();
  });

  for (const t of SURFACE_TIERS) {
    it(`${t}: fetches, draws and texture bytes within its budget`, () => {
      const T = TIERS[t], f = FETCHES[T.detail];
      expect(f.worst, 'worst fetches').toBeLessThanOrEqual(T.budget.fetchesWorst);
      expect(f.typical, 'typical fetches').toBeLessThanOrEqual(T.budget.fetchesTypical);
      expect(groundDraws(), 'draws').toBeLessThanOrEqual(T.budget.draws);
      const mb = tierBytes(t) / 1e6;
      if (process.env.TRACE) console.log(t, 'fetches', f, 'draws', groundDraws(), 'texture MB', mb.toFixed(1));
      expect(mb, 'texture MB').toBeLessThanOrEqual(T.budget.textureMB);
    });
  }
  it('the cheaper tier never costs more', () => {
    expect(FETCHES[TIERS.phone.detail].worst).toBeLessThanOrEqual(FETCHES[TIERS.medium.detail].worst);
    expect(tierBytes('phone')).toBeLessThan(tierBytes('medium'));
    expect(tierBytes('medium')).toBeLessThan(tierBytes('high'));
  });
});

describe('rock instances (expected, by the size law) fit the levels of detail', () => {
  // Reference grounds: lunar regolith (plain x0.4, open x1, rim x3.5), a stony thin-air desert (Mars) open and at a rim, an icy plain.
  const grounds = { 'regolith plain': 0.02 * 0.4, regolith: 0.02, 'regolith rim': 0.02 * 3.5, 'stony desert': 0.02, 'stony rim': 0.02 * 3.5, ice: 0.003 };
  // A level's mesh holds every shape (render/rockfield.ts: one draw a level).
  const capacity = LODS.map((l) => l.max * ROCK_SHAPES);
  for (const [name, density] of Object.entries(grounds)) {
    for (const h of [1.7, 30, 300]) {
      it(`${name} at ${h} m`, () => {
        const n = expectedRocks(density, h, rockReach, NEAR_LOD);
        if (process.env.TRACE) console.log(name, h, Object.fromEntries(Object.entries(n).map(([k, v]) => [k, Math.round(v)])));
        // Room for 1.5 times the expected (one shape may get more than its share; clumping at rims).
        expect(1.5 * n.near).toBeLessThan(capacity[0]);
        expect(1.5 * n.mid).toBeLessThan(capacity[1]);
        expect(1.5 * n.far).toBeLessThan(capacity[2]);
        expect(n.total).toBeGreaterThan(0);
      });
    }
  }
  it('about the measured count on lunar regolith (5,640 rocks within reach at the eye, docs/surfacegfx.md 1)', () => {
    const n = expectedRocks(0.02, 1.7, rockReach, NEAR_LOD);
    expect(n.total).toBeGreaterThan(5640 / 3);
    expect(n.total).toBeLessThan(5640 * 3);
  });
});

describe('the frame governor', () => {
  const run = (g: FrameGovernor, seconds: number, inp: { dtMs: number; gpuMs: number | null; surface: boolean }) => {
    const steps: number[] = [];
    for (let k = 0; k < (seconds * 1000) / inp.dtMs; k++) {
      const s = g.step(inp);
      if (s) steps.push(s);
    }
    return steps;
  };
  it('steps down after HOLD_DOWN s over the GPU budget near the ground, not before, not away from it', () => {
    const g = new FrameGovernor(1000 / 120);
    const over = { dtMs: 1000 / 120, gpuMs: 1000 / 120, surface: true };
    expect(over.gpuMs).toBeGreaterThan(GPU_OVER * g.targetMs);
    expect(run(g, HOLD_DOWN - 0.5, over)).toEqual([]);
    expect(run(g, 1, over)).toEqual([-1]);
    expect(g.factor).toBe(SCALE_LADDER[1]);
    const g2 = new FrameGovernor(1000 / 120);
    expect(run(g2, 20, { ...over, surface: false })).toEqual([]);
  });
  it('never below the last rung; back up after HOLD_UP s of headroom', () => {
    const g = new FrameGovernor(1000 / 120);
    run(g, 30, { dtMs: 10, gpuMs: 12, surface: true });
    expect(g.rung).toBe(SCALE_LADDER.length - 1);
    expect(run(g, HOLD_UP - 1, { dtMs: 1000 / 120, gpuMs: 3, surface: true })).toEqual([]);
    expect(run(g, 2, { dtMs: 1000 / 120, gpuMs: 3, surface: true })).toEqual([1]);
  });
  it('without timer queries: a 60 Hz screen is not the ground\'s fault (no step at 16.7 ms frames)', () => {
    const g = new FrameGovernor(1000 / 120);
    expect(run(g, 30, { dtMs: 1000 / 60, gpuMs: null, surface: true })).toEqual([]);
    // But frames well over the screen's interval are.
    const slow: number[] = [];
    for (let k = 0; k < 2000; k++) {
      const s = g.step({ dtMs: k % 2 ? 1000 / 60 : 1000 / 30, gpuMs: null, surface: true });
      if (s) slow.push(s);
    }
    expect(slow[0]).toBe(-1);
  });
  it('off: nothing', () => {
    const g = new FrameGovernor(1000 / 120);
    g.on = false;
    expect(run(g, 30, { dtMs: 20, gpuMs: 20, surface: true })).toEqual([]);
  });
});

describe('the bench', () => {
  it('medians, percentiles, GPU means, and each layer\'s cost against all on', () => {
    const s = (dt: number, gpu: number | null) => Array.from({ length: 100 }, (_, k) => ({ dt: dt + (k % 3) * 0.01, gpu, cpu: 0.5 }));
    const all = benchStat(s(8.33, 7)), off = benchStat(s(8.33, 6.2)), noGpu = benchStat(s(9, null));
    expect(all.fps).toBeGreaterThan(119);
    expect(all.gpuMs).toBe(7);
    expect(noGpu.gpuMs).toBeNull();
    const rows = benchRows(all, [{ layer: 'rocks', stat: off }]);
    expect(rows[0].layer).toBe('all');
    expect(rows[1].costMs).toBeCloseTo(0.8, 6);
    // No timer queries: frame time is the measure.
    expect(benchRows(benchStat(s(10, null)), [{ layer: 'x', stat: benchStat(s(9, null)) }])[1].costMs).toBeCloseTo(1, 6);
    expect(LAYER_NAMES.length).toBeGreaterThan(8);
  });
});
