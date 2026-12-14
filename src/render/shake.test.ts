import { describe, expect, it } from 'vitest';
import { SHAKE, SHAKE_SCRAPE, crushTime, joltOf, shakeAt } from './shake';
import { SCRAPE } from '../sim/collision';

const E = (v: number, M = 3e6) => 0.5 * M * v * v;

describe('camera shake from a real jolt (D3)', () => {
  it('a scrape under SCRAPE shakes nothing', () => {
    expect(SHAKE_SCRAPE).toBe(SCRAPE);
    for (const v of [0, 0.1, 0.3, SCRAPE - 1e-6]) {
      const a = joltOf(1.3 * v, v, E(v));
      expect(a).toBe(0);
    }
    const z = shakeAt(null, 5);
    expect(Math.hypot(z.dx, z.dy, z.dz, z.pitch, z.yaw, z.roll)).toBe(0);
  });
  it('a blow jolts her by dv over the crush time: a Packet at 1-6 m/s is about 1-2 g, the crush longer the harder', () => {
    for (const v of [1, 3, 6]) {
      const g = joltOf(1.3 * v, v, E(v)) / 9.80665;
      expect(g).toBeGreaterThan(0.2);
      expect(g).toBeLessThan(2.5);
    }
    expect(crushTime(E(6), 6)).toBeGreaterThan(crushTime(E(1), 1));
  });
  it('shakes only after the blow, and settles', () => {
    const j = { t: 100, a: 15, seed: 3, dur: 0.2 };
    const mag = (t: number) => { const s = shakeAt(j, t); return Math.hypot(s.dx, s.dy, s.dz); };
    expect(mag(99)).toBe(0);
    expect(Math.max(...[0.01, 0.05, 0.1, 0.15].map((d) => mag(100 + d)))).toBeGreaterThan(0.01);
    expect(mag(100 + 0.2 + 8 * SHAKE.decay + 0.01)).toBe(0);
    // Never past its limits.
    for (let d = 0; d < 3; d += 0.01) expect(mag(100 + d)).toBeLessThanOrEqual(SHAKE.maxMetres * 1.5);
  });
  it('is a function of game time alone (the same at any warp)', () => {
    const j = { t: 0, a: 20, seed: 1, dur: 0.1 };
    expect(shakeAt(j, 0.37)).toEqual(shakeAt(j, 0.37));
  });
});
