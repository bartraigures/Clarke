// Small craters by each world's data (sim/worldground.ts craterSurvival), in the
// ground and in the close detail (render/grounddetail.ts premix); and the sky's
// rows under the horizon (render/airsky.ts fillSkyLut): no dark line at the seam.
import { describe, expect, it } from 'vitest';
import { SOL } from '../sim/sol';
import { craterSurvival } from '../sim/worldground';
import { detailFieldsJob, groundStyle, premix } from './grounddetail';
import { LUT_H, LUT_W, fillSkyLut, lutMu, skyOf } from './airsky';
import { horizonMu } from '../sim/clouds';

const def = (id: string) => SOL.find((d) => d.id === id)!;
function run<T>(g: Generator<void, T, void>): T {
  for (;;) { const s = g.next(); if (s.done) return s.value; }
}

describe('small craters by the world', () => {
  it('full on airless bodies, about half on Mars, none under a thick air or with seas', () => {
    for (const id of ['moon', 'mercury', 'ceres', 'callisto', 'phobos', 'europa']) expect(craterSurvival(def(id))).toBe(1);
    const mars = craterSurvival(def('mars'));
    expect(mars).toBeGreaterThan(0.3);
    expect(mars).toBeLessThan(0.7);
    for (const id of ['earth', 'titan', 'venus']) expect(craterSurvival(def(id))).toBe(0);
    expect(groundStyle(def('earth')).craters).toBe(0);
    expect(groundStyle(def('moon')).craters).toBe(1);
  });

  it('the close detail: airless unchanged bit for bit; none of the crater field or its halos where none last', () => {
    const F = run(detailFieldsJob(128, 77));
    const n = 128 * 128;
    // Airless (1): exactly the old mix (the default argument).
    expect(Array.from(premix(F, 'regolith', 1))).toEqual(Array.from(premix(F, 'regolith')));
    const none = premix(F, 'regolith', 0);
    let h = 0, halo = 0, plainSd = 0;
    for (let k = 0; k < n; k++) {
      h = Math.max(h, Math.abs(none[4 * k + 3]));
      halo = Math.max(halo, Math.abs(none[4 * k + 2] - F.albPlain![k] * 0.12));
      plainSd += F.albPlain![k] ** 2;
    }
    expect(h).toBe(0); // no crater heights (no crater shadows)
    expect(halo).toBeLessThan(1e-6); // the albedo without the bright halos
    expect(Math.sqrt(plainSd / n)).toBeCloseTo(1, 3); // still unit spread, zero mean
  });
});

describe('the sky under the horizon', () => {
  it('clear air over ground: the rows below the dip carry the dip\'s light, not dark (no dark line at the seam)', () => {
    for (const [id, h, muSun] of [['earth', 3e3, 0.6], ['earth', 50, 0.3], ['mars', 3e3, 0.5], ['titan', 2e3, 0.6]] as const) {
      const s = skyOf(def(id))!, R = def(id).radius;
      const t = new Float32Array(LUT_W * LUT_H * 4);
      fillSkyLut(s, R, h, muSun, t);
      const muH = horizonMu(R, h);
      const lum = (j: number, i: number) => { const k = 4 * (j * LUT_W + i); return 0.2126 * t[k] + 0.7152 * t[k + 1] + 0.0722 * t[k + 2]; };
      // The first row at or below the dip against the last above it: never much darker (the table blends between them).
      let jb = 0;
      for (let j = 0; j < LUT_H; j++) if (lutMu(j / (LUT_H - 1)) <= muH) jb = j;
      for (let i = 0; i < LUT_W; i += 7) expect(lum(jb, i)).toBeGreaterThan(0.6 * lum(jb + 1, i));
    }
  });
});
