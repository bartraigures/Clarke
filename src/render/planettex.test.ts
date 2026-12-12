import { describe, expect, test } from 'vitest';
import { paintSurfaceNow, seedOf, surfaceFor, surfaceTypeFor, SURFACE_TYPES, type SurfaceImages, type SurfaceType } from './planettex';
import { SOL } from '../sim/sol';

const W = 256;
const TEMP: Record<SurfaceType, number> = { airless: 200, desert: 210, temperate: 255, ocean: 260, ice: 60, lava: 1500, gas: 150, icegiant: 70, generic: 200 };
const paint = (type: SurfaceType, seed = 7, width = W) => paintSurfaceNow({ seed, type, color: 0x808080, tint: 0, temp: TEMP[type] }, width);

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (v: number, k: number) => v === b[k]);
const px = (img: SurfaceImages, i: number, j: number, c: number) => img.map[(j * img.width + i) * 4 + c];
function rowSpread(img: SurfaceImages, j: number): number {
  let worst = 0;
  for (let c = 0; c < 3; c++) {
    let lo = 255, hi = 0;
    for (let i = 0; i < img.width; i++) {
      lo = Math.min(lo, px(img, i, j, c));
      hi = Math.max(hi, px(img, i, j, c));
    }
    worst = Math.max(worst, hi - lo);
  }
  return worst;
}
/** The most any `n` neighbouring texels of row j differ. */
function windowSpread(img: SurfaceImages, j: number, n: number): number {
  let worst = 0;
  for (let i = 0; i < img.width; i++) {
    for (let c = 0; c < 3; c++) {
      let lo = 255, hi = 0;
      for (let d = 0; d < n; d++) {
        const v = px(img, (i + d) % img.width, j, c);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      worst = Math.max(worst, hi - lo);
    }
  }
  return worst;
}
/** Mean absolute difference between two columns, over all rows and channels. */
function columnDiff(img: SurfaceImages, a: number, b: number): number {
  let s = 0;
  for (let j = 0; j < img.height; j++) for (let c = 0; c < 3; c++) s += Math.abs(px(img, a, j, c) - px(img, b, j, c));
  return s / (img.height * 3);
}
function stats(img: SurfaceImages) {
  const n = img.width * img.height, mean = [0, 0, 0];
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) mean[c] += img.map[k * 4 + c] / n;
  let v = 0;
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) v += (img.map[k * 4 + c] - mean[c]) ** 2;
  return { mean, sd: Math.sqrt(v / (3 * n)) };
}

describe('painted planet surfaces', () => {
  for (const type of SURFACE_TYPES) {
    describe(type, () => {
      const a = paint(type);

      test('same seed paints the same bytes', () => {
        const b = paint(type);
        expect(same(b.map, a.map)).toBe(true);
        if (a.normal) expect(same(b.normal!, a.normal)).toBe(true);
      });

      test('a different seed paints a different planet', () => {
        const b = paint(type, 8);
        expect(same(b.map, a.map)).toBe(false);
        let diff = 0;
        for (let k = 0; k < a.map.length; k += 4) diff += Math.abs(a.map[k] - b.map[k]) + Math.abs(a.map[k + 1] - b.map[k + 1]);
        expect(diff / (a.map.length / 4)).toBeGreaterThan(2);
      });

      test('no seam at longitude 0', () => {
        // The first and last columns are neighbours on the globe: no further apart than neighbours elsewhere.
        const seam = columnDiff(a, 0, a.width - 1);
        const typical = (columnDiff(a, 63, 64) + columnDiff(a, 127, 128) + columnDiff(a, 191, 192)) / 3;
        expect(seam).toBeLessThan(typical * 2 + 1.5);
      });

      test('poles are a point, not a smear', () => {
        // The first and last rows are each a ring round the pole about as long as
        // three texels at the equator; they should vary no more than any four
        // neighbouring equator texels do.
        const equator = windowSpread(a, a.height >> 1, 4);
        for (const j of [0, a.height - 1]) expect(rowSpread(a, j)).toBeLessThanOrEqual(Math.max(6, equator));
      });

      test('not flat, and a plausible colour', () => {
        const { mean, sd } = stats(a);
        expect(sd).toBeGreaterThan(3);
        const lum = (mean[0] + mean[1] + mean[2]) / 3;
        expect(lum).toBeGreaterThan(25);
        expect(lum).toBeLessThan(240);
        if (type === 'ocean') expect(mean[2]).toBeGreaterThan(mean[0]);
        if (type === 'ice') expect(lum).toBeGreaterThan(150);
        if (type === 'lava') {
          expect(lum).toBeLessThan(130);
          expect(a.emissive).toBeDefined();
          expect(a.emissive!.reduce((m, v) => Math.max(m, v), 0)).toBeGreaterThan(150);
        }
        if (type === 'temperate' || type === 'ocean') {
          expect(a.clouds).toBeDefined();
          expect(a.roughness).toBeDefined();
        }
        if (type === 'gas' || type === 'icegiant') expect(a.normal).toBeUndefined();
        else expect(a.normal).toBeDefined();
      });
    });
  }

  test('gas giant palettes follow temperature', () => {
    const cold = stats(paintSurfaceNow({ seed: 3, type: 'gas', color: 0, tint: 0, temp: 70 }, 128)).mean;
    const mild = stats(paintSurfaceNow({ seed: 3, type: 'gas', color: 0, tint: 0, temp: 150 }, 128)).mean;
    const hot = stats(paintSurfaceNow({ seed: 3, type: 'gas', color: 0, tint: 0, temp: 1500 }, 128)).mean;
    expect(cold[2]).toBeGreaterThan(cold[0]); // blue methane giant
    expect(mild[0]).toBeGreaterThan(mild[2]); // creams and browns
    expect(hot[0] + hot[1] + hot[2]).toBeLessThan(mild[0] + mild[1] + mild[2]); // dark
  });

  test('tint pulls the mean colour towards the body colour', () => {
    const red = stats(paintSurfaceNow({ seed: 5, type: 'airless', color: 0xc05030, tint: 0.9, temp: 200 }, 128)).mean;
    expect(red[0]).toBeGreaterThan(red[1] + 30);
  });

  test('timing', () => {
    for (const type of SURFACE_TYPES) {
      const t0 = performance.now();
      paint(type, 1, 1024);
      console.log(`${type} 1024x512: ${Math.round(performance.now() - t0)} ms`);
    }
    const t0 = performance.now();
    paint('temperate', 1, 2048);
    console.log(`temperate 2048x1024: ${Math.round(performance.now() - t0)} ms`);
  });
});

describe('which surface a body gets', () => {
  test('every catalogue kind word maps to a type', () => {
    const heats = ['', 'molten', 'scorching', 'hot', 'warm', 'temperate', 'cold', 'frozen'];
    const sizes = ['rocky', 'super-Earth', 'sub-Neptune', 'ice giant', 'gas giant', 'planet'];
    for (const h of heats) for (const s of sizes) for (const roll of [0, 0.3, 0.6, 0.99]) {
      const kind = `${h} ${s}`.trim();
      expect(SURFACE_TYPES).toContain(surfaceTypeFor(kind, 300, 1, roll));
    }
    expect(surfaceTypeFor('molten rocky', 1500, 1, 0.5)).toBe('lava');
    expect(surfaceTypeFor('scorching gas giant', 1500, 11, 0.5)).toBe('gas');
    expect(surfaceTypeFor('cold ice giant', 150, 5, 0.5)).toBe('icegiant');
    expect(surfaceTypeFor('frozen sub-Neptune', 80, 3, 0.1)).toBe('icegiant');
    expect(surfaceTypeFor('planet', null, 1, 0.5)).toBe('generic');
    expect(surfaceTypeFor('temperate rocky', 260, 1, 0.1)).toBe('temperate');
  });

  test('Sol bodies with photographs are left alone; the rest get a painted surface', () => {
    const byId = (id: string) => SOL.find((d) => d.id === id)!;
    for (const id of ['sun', 'mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'io', 'europa', 'ganymede', 'callisto', 'titan', 'pluto', 'charon']) {
      expect(surfaceFor(byId(id))).toBeNull();
    }
    expect(surfaceFor(byId('eris'))!.type).toBe('ice');
    expect(surfaceFor(byId('ceres'))!.type).toBe('airless');
    expect(surfaceFor(byId('titania'))!.color).toBe(byId('titania').color);
  });

  test('a catalogue planet always gets the same surface', () => {
    const def = { id: 's42-p3', name: 'x', kind: 'planet' as const, mu: 1, radius: 6.4e6, color: 0x4a78a8, surface: { kind: 'temperate rocky', temp: 260 } };
    expect(surfaceFor(def)).toEqual(surfaceFor({ ...def }));
    expect(surfaceFor(def)!.seed).toBe(seedOf('s42-p3'));
    expect(seedOf('s42-p3')).not.toBe(seedOf('s42-p4'));
  });
});
