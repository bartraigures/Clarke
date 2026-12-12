import { describe, expect, test } from 'vitest';
import { digitAtlas, foilSet, glyphCoverage, GLYPH_ASPECT, hazardPixels, platingSet, radiatorSet, regolithSet, solarSet, targetPixels, windowSet, type Pixels, type SurfaceSet } from './structkit';

/**
 * The jump across the picture's wrap (last column to first, last row to
 * first) against the jump across its middle, which for these patterns is the
 * same kind of line (a plate course, a deck, a blanket seam).
 */
function seamJump(p: Pixels): number {
  const { width: w, height: h, data } = p;
  const at = (i: number, j: number, c: number) => data[4 * (j * w + i) + c];
  let edge = 0, inner = 0;
  for (let j = 0; j < h; j++) {
    for (let c = 0; c < 3; c++) {
      edge += Math.abs(at(w - 1, j, c) - at(0, j, c));
      inner += Math.abs(at(w / 2 - 1, j, c) - at(w / 2, j, c));
    }
  }
  for (let i = 0; i < w; i++) {
    for (let c = 0; c < 3; c++) {
      edge += Math.abs(at(i, h - 1, c) - at(i, 0, c));
      inner += Math.abs(at(i, h / 2 - 1, c) - at(i, h / 2, c));
    }
  }
  return edge / Math.max(inner, 2 * (w + h)); // a jump of a level or two per texel is nothing
}
const mean = (p: Pixels, c: number) => { let s = 0; for (let k = c; k < p.data.length; k += 4) s += p.data[k]; return s / (p.width * p.height) / 255; };

describe('surface pictures', () => {
  const sets: [string, () => SurfaceSet][] = [
    ['plating', () => platingSet(256)], ['windows', () => windowSet(512, 128)], ['foil', () => foilSet(256)],
    ['radiator', () => radiatorSet(256)], ['solar', () => solarSet(128)], ['regolith', () => regolithSet(256)],
  ];
  // Radiator and solar panels have their frame only at the tile's edge (one panel per tile), so their middle is not like their edge.
  const framed = new Set(['radiator', 'solar']);
  for (const [name, make] of sets) {
    test(`${name} tiles without a seam and has sane values`, () => {
      const s = make();
      // The jump across the wrap is no worse than across the middle (a seam would make it several times worse).
      if (!framed.has(name)) {
        expect(seamJump(s.albedo)).toBeLessThan(3);
        expect(seamJump(s.normal)).toBeLessThan(3);
      }
      // Paint is never near white: floodlights must not wash it out.
      expect(mean(s.albedo, 0)).toBeLessThan(0.85);
      expect(mean(s.albedo, 0)).toBeGreaterThan(0.05);
      // Normals point out of the surface.
      expect(mean(s.normal, 2)).toBeGreaterThan(0.8);
      for (const v of s.relief) expect(Number.isFinite(v)).toBe(true);
    });
  }
  test('windows: about a tenth of the wall glows, and the glow is mostly warm', () => {
    const s = windowSet(1024, 256);
    const r = mean(s.emissive!, 0), b = mean(s.emissive!, 2);
    expect(r).toBeGreaterThan(0.02);
    expect(r).toBeLessThan(0.15);
    expect(r).toBeGreaterThan(b);
  });
  test('plating has seams every 2 m down and 4 m across (relief dips at them)', () => {
    const s = platingSet(512);
    const at = (x: number, y: number) => s.relief[Math.floor((y / 16) * 512) * 512 + Math.floor((x / 16) * 512)];
    expect(at(1, 2.0)).toBeLessThan(at(1, 2.5));
    expect(at(4.0, 1)).toBeLessThan(at(3.5, 1));
  });
});

describe('lettering', () => {
  test('each digit has ink, and they differ', () => {
    const ink = (ch: string) => {
      const bits: number[] = [];
      for (let j = 0; j < 20; j++) for (let i = 0; i < 12; i++) bits.push(glyphCoverage(ch, ((i + 0.5) / 12) * GLYPH_ASPECT, (j + 0.5) / 20) > 0.5 ? 1 : 0);
      return bits;
    };
    const all = [...'0123456789'].map(ink);
    for (const b of all) {
      const n = b.reduce((a, c) => a + c, 0);
      expect(n).toBeGreaterThan(12);
      expect(n).toBeLessThan(140);
    }
    for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10; b++) expect(all[a].join('')).not.toBe(all[b].join(''));
  });
  test('atlas: ten cells, transparent between strokes', () => {
    const p = digitAtlas(64);
    expect(p.width).toBe(Math.round(64 * GLYPH_ASPECT) * 10);
    expect(mean(p, 3)).toBeGreaterThan(0.08);
    expect(mean(p, 3)).toBeLessThan(0.5);
  });
});

describe('ranging target', () => {
  test('matte: mid-grey markings on a dark ground; lamps glow', () => {
    const { albedo, glow } = targetPixels(512, 60);
    let max = 0;
    for (let k = 0; k < albedo.data.length; k += 4) max = Math.max(max, albedo.data[k]);
    // No paint brighter than 0.8 (lamp lenses), and the ground is dark.
    expect(max / 255).toBeLessThanOrEqual(0.81);
    expect(mean(albedo, 1)).toBeLessThan(0.3);
    expect(mean(glow, 1)).toBeGreaterThan(0.001);
  });
  test('hazard stripes are deep yellow, not white', () => {
    const p = hazardPixels(32);
    let max = 0;
    for (let k = 0; k < p.data.length; k += 4) max = Math.max(max, p.data[k], p.data[k + 1], p.data[k + 2]);
    expect(max / 255).toBeLessThan(0.7);
  });
});
