import { describe, expect, it } from 'vitest';
import { vec3 } from './kepler';
import { C, G0, Voyage } from './voyage';

const LY = 9.4607304725808e15, YEAR = 365.25 * 86400;
const trip = (ly: number) => new Voyage(vec3(), vec3(ly * LY, 0, 0), G0, 0);

describe('a crossing at one gravity', () => {
  // Figures from the standard relativistic rocket formulas (Usenet Physics FAQ).
  it.each([
    [4.24, 3.5, 5.9, 3.2],
    [10, 4.9, 11.8, 6.2],
    [100, 9.0, 101.9, 53],
    [500, 12.1, 501.9, 259],
  ])('%f light-years: %f years aboard, %f at home, gamma %f', (ly, aboard, home, gamma) => {
    const v = trip(ly);
    expect(v.ship / YEAR).toBeCloseTo(aboard, 0);
    expect(Math.abs(v.ship / YEAR - aboard)).toBeLessThan(0.06);
    expect(Math.abs(v.home / YEAR - home)).toBeLessThan(0.06);
    expect(Math.abs(v.peak / gamma - 1)).toBeLessThan(0.02);
  });

  it('starts and ends at rest, never reaches light speed, and turns over halfway', () => {
    const v = trip(10);
    expect(v.at(0).v).toBe(0);
    const mid = v.at(v.home / 2);
    expect(mid.x / v.D).toBeCloseTo(0.5, 9);
    expect(mid.gamma).toBeCloseTo(v.peak, 9);
    expect(mid.tau).toBeCloseTo(v.ship / 2, 3);
    expect(mid.v).toBeLessThan(C);
    expect(mid.v / C).toBeGreaterThan(0.98);
    const end = v.at(v.home - 1);
    expect(end.v).toBeLessThan(10);
    expect(v.at(v.home + 5).phase).toBe('arrived');
  });

  it('keeps the two clocks consistent: ship time is home time divided by gamma, summed', () => {
    const v = trip(4.24);
    let tau = 0;
    const n = 200000, dt = v.home / n;
    for (let i = 0; i < n; i++) tau += dt / v.at((i + 0.5) * dt).gamma;
    expect(tau / v.ship).toBeCloseTo(1, 6);
    // And distance is speed summed over home time.
    let x = 0;
    for (let i = 0; i < n; i++) x += v.at((i + 0.5) * dt).v * dt;
    expect(x / v.D).toBeCloseTo(1, 6);
  });

  it('feels like one gravity aboard at low speed', () => {
    const v = trip(1);
    const s = v.at(1000);
    expect(s.v / 1000).toBeCloseTo(G0, 6);
    expect(s.x).toBeCloseTo(0.5 * G0 * 1e6, 0);
  });
});
