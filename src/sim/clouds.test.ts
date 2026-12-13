// Cloud decks' optics (sim/clouds.ts) and Venus's and generated worlds' decks as data (sim/aero.ts).
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { buildStarSystem } from './starsystem';
import type { Catalogue } from './stars';
import { airOf, generatedClouds, pressure, type CloudLayer } from './aero';
import {
  columnField, deckTop, diffuseRadiance, extinctionAt, groundDistance, horizonMu, insideLength, slantDepth, stackAbove, stackBelow, twoStream, verticalDepth,
} from './clouds';

const sol = (id: string) => SOL.find((d) => d.id === id)!;
const slab = (base: number, top: number, tau: number): CloudLayer => ({ name: 't', base, top, tau, ext: [1, 1, 1], albedo: [1, 1, 1], g: 0.8 });

/** Optical depth along a ray by brute force: small steps, stopping at the ground. */
function marched(layers: CloudLayer[], R: number, h: number, mu: number): number {
  const r0 = R + h, s = Math.sqrt(1 - mu * mu);
  let tau = 0;
  const step = 20;
  for (let t = step / 2; t < 3e6; t += step) {
    // In the ray's plane: from (0, r0), heading (s, mu).
    const r = Math.hypot(t * s, r0 + t * mu), hz = r - R;
    if (hz < 0) break;
    for (const l of layers) if (hz >= l.base && hz <= l.top) tau += (l.tau / (l.top - l.base)) * step;
    if (hz > 200e3) break;
  }
  return tau;
}

describe('cloud optics', () => {
  const R = 6.05e6, deck = [slab(48e3, 70e3, 22)];

  it('measures paths through a deck exactly: straight up and down from inside it, slanting, grazing, and into the ground', () => {
    const sg = 22 / 22e3;
    expect(slantDepth(deck, R, 54e3, 1)[1]).toBeCloseTo(sg * 16e3, 6);
    expect(slantDepth(deck, R, 54e3, -1)[1]).toBeCloseTo(sg * 6e3, 6);
    expect(slantDepth(deck, R, 30e3, 1)[1]).toBeCloseTo(22, 6);
    expect(slantDepth(deck, R, 90e3, -1)[1]).toBeCloseTo(22, 6);
    expect(slantDepth(deck, R, 90e3, 1)[1]).toBe(0);
    for (const [h, mu] of [[54e3, 0.3], [54e3, 0], [54e3, -0.05], [30e3, 0.02], [90e3, -0.1], [90e3, -0.2], [75e3, -0.15], [10e3, -0.01]] as const) {
      const want = marched(deck, R, h, mu), got = slantDepth(deck, R, h, mu)[1];
      expect(Math.abs(got - want)).toBeLessThan(0.01 * want + 0.05);
    }
    expect(groundDistance(R + 10e3, -1, R)).toBeCloseTo(10e3, 6);
    expect(groundDistance(R + 10e3, 0.1, R)).toBe(Infinity);
    expect(insideLength(R, 1, R + 5e3)).toBeCloseTo(5e3, 6);
    expect(horizonMu(R, 0)).toBe(-0);
    expect(horizonMu(R, 54e3)).toBeCloseTo(-Math.sqrt(1 - (R / (R + 54e3)) ** 2), 12);
    expect(verticalDepth(deck, 0, 54e3)[1]).toBeCloseTo(6, 6);
    expect(extinctionAt(deck, 54e3)[1]).toBeCloseTo(sg, 12);
    expect(extinctionAt(deck, 80e3)[1]).toBe(0);
  });

  it('two-stream: conserves light without absorption, loses it with, thick layers reflect, thin ones pass', () => {
    for (const tau of [0.1, 1, 10, 40]) {
      const c = twoStream({ tau, omega: 1, g: 0.75 });
      expect(c.R + c.T).toBeCloseTo(1, 12);
      const a = twoStream({ tau, omega: 0.99, g: 0.75 });
      expect(a.R + a.T).toBeLessThan(1);
      expect(a.R).toBeGreaterThan(0);
      // Continuous into the conservative limit.
      const n = twoStream({ tau, omega: 1 - 1e-8, g: 0.75 });
      expect(Math.abs(n.T - c.T)).toBeLessThan(1e-4);
    }
    expect(twoStream({ tau: 30, omega: 1, g: 0.75 }).T).toBeCloseTo(1 / (1 + (Math.sqrt(3) / 2) * 0.25 * 30), 12);
    expect(twoStream({ tau: 1e-12, omega: 1, g: 0 }).T).toBe(1);
    // Adding: two halves make the whole.
    const half = { tau: 5, omega: 0.999, g: 0.8 };
    const whole = twoStream({ tau: 10, omega: 0.999, g: 0.8 });
    const added = stackAbove([half, half]);
    expect(added.T).toBeCloseTo(whole.T, 2);
    expect(added.R).toBeCloseTo(whole.R, 2);
    expect(stackBelow([], 0.3)).toBe(0.3);
  });

  it('the light inside a deck is diffuse, follows the sun, and is gone at night; nothing made from nothing', () => {
    const above = [{ tau: 15, omega: 0.999, g: 0.78 }], below = [{ tau: 15, omega: 0.999, g: 0.78 }];
    const day = columnField(above, below, 0.9, 0.15), low = columnField(above, below, 0.2, 0.15), night = columnField(above, below, -0.3, 0.15);
    expect(day.direct).toBeLessThan(1e-6);
    expect(day.down).toBeGreaterThan(0.1);
    expect(day.down).toBeLessThan(0.9);
    expect(day.up).toBeLessThan(day.down + 1e-9);
    expect(low.down).toBeLessThan(day.down);
    expect(night.down + night.up).toBe(0);
    // Looking up and looking down inside it: much the same (overcast all round).
    expect(diffuseRadiance(day, 1) / diffuseRadiance(day, -1)).toBeLessThan(2);
    // Above all of it: the cloud tops below reflect what came in, never more.
    const top = columnField([], [{ tau: 30, omega: 0.999, g: 0.78 }], 0.7, 0.15);
    expect(top.up).toBeLessThan(0.7);
    expect(top.up).toBeGreaterThan(0.4);
  });
});

describe('cloud decks as data', () => {
  it('Venus: sulphuric decks between 47.5 and 70 km, some 27 deep, hazes above and below; no other Sol world with ground has any (the giants\' come from the condensation rule: sim/condense.test.ts)', () => {
    const v = airOf(sol('venus'))!;
    expect(v.clouds!.length).toBeGreaterThanOrEqual(3);
    const total = v.clouds!.reduce((a, l) => a + l.tau, 0);
    expect(total).toBeGreaterThan(20);
    expect(total).toBeLessThan(40);
    expect(deckTop(v.clouds!)).toBe(70e3);
    expect(Math.min(...v.clouds!.filter((l) => l.tau >= 1).map((l) => l.base))).toBe(47.5e3);
    for (const id of ['earth', 'mars', 'titan', 'pluto']) expect(airOf(sol(id))!.clouds ?? []).toEqual([]);
  });

  it('a hot crushing CO2 world gets a deck placed by pressure as Venus\'s; a temperate or cold one none', () => {
    const v = airOf(sol('venus'))!;
    const deck = generatedClouds(v, 737);
    expect(deck.length).toBeGreaterThan(0);
    expect(pressure(v, deck[0].base)).toBeCloseTo(1.3e5, -3);
    expect(deck[0].base / 1e3).toBeGreaterThan(40);
    expect(deck[0].top / 1e3).toBeLessThan(80);
    expect(deck[0].tau).toBeGreaterThan(20);
    expect(generatedClouds(v, 300)).toEqual([]);
    expect(generatedClouds(airOf(sol('earth'))!, 737)).toEqual([]); // not CO2, not crushing
  });

  it('generated worlds: hot rocky worlds with thick CO2 air carry decks from their own air, none elsewhere (giants aside: sim/condense.ts)', () => {
    const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
    const near = cat.stars.filter((s) => s.pc !== null).sort((a, b) => a.pc! - b.pc!);
    let decks = 0, others = 0;
    for (const star of near.slice(0, 200)) {
      for (const def of buildStarSystem(cat, star)) {
        const a = def.kind === 'star' ? null : airOf(def);
        if (!a || a.bottomless) continue;
        if (a.clouds?.length) {
          decks++;
          expect(a.gas).toBe('co2');
          expect(pressure(a, 0)).toBeGreaterThan(1e6);
          for (const l of a.clouds) expect(l.top).toBeGreaterThan(l.base);
          expect(a.clouds[0].base).toBeGreaterThan(0);
        } else others++;
      }
    }
    expect(decks).toBeGreaterThan(0);
    expect(others).toBeGreaterThan(0);
  });
});
