// How a lumpy small body is drawn (render/rocks.ts) from its data: loose ice
// (rock 'I': a ring piece taken out of the field) is bright and uncratered,
// the same aggregate the ring field draws (render/ringfield.ts iceGeometry);
// stony and carbon-rich rocks keep their craters and mottle.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import { vec3 } from '../sim/kepler';
import { ringsFromFile, type RingFile } from '../sim/rings';
import { SOL } from '../sim/sol';
import { RingField } from '../sim/ringfield';
import { CAPTURE_MIN, pieceBodyDef } from '../sim/ringpieces';
import { rockMake, rockShape } from '../sim/rockshape';
import { FIELDS, buildField } from '../sim/boulderfield';
import { MINOR } from '../sim/minor';
import { buildRock } from './rocks';
import { iceGeometry } from './ringfield';

const R = ringsFromFile(JSON.parse(readFileSync('public/data/rings_saturn.json', 'utf8')) as RingFile);
const sat = SOL.find((b) => b.id === 'saturn')!;
const T0 = 1e9;
/** sRGB hex to linear 0..1, per channel. */
const linear = (hex: number) => [16, 8, 0].map((k) => {
  const c = ((hex >> k) & 255) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});

function pieceIn(km: number) {
  const F = new RingField(R, sat.mu);
  const p = vec3(km * 1e3 * Math.cos(0.7), km * 1e3 * Math.sin(0.7), 0);
  const pc = F.piecesNear(T0, p, 400, CAPTURE_MIN, 5)[0].piece;
  return { pc, def: pieceBodyDef(F, sat, pc, T0) };
}

function colours(g: { getAttribute(n: string): { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } }) {
  const c = g.getAttribute('color');
  let min = Infinity, sum = 0;
  for (let i = 0; i < c.count; i++) {
    const v = (c.getX(i) + c.getY(i) + c.getZ(i)) / 3;
    min = Math.min(min, v);
    sum += v;
  }
  return { min, mean: sum / c.count };
}

describe('ring ice taken as a body', () => {
  it('is coloured from the ring data: bright, faintly cream water ice (A and B rings)', () => {
    for (const km of [130000, 105000]) {
      const { pc, def } = pieceIn(km);
      expect(def.rock).toBe('I');
      expect(def.lump).toBe(pc.shape);
      const [r, g, b] = linear(def.color);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      expect(lum).toBeGreaterThan(0.55); // particle albedo ~0.64 (A) and ~0.7 (B), whitened towards clean ice
      expect(lum).toBeLessThan(0.85);
      expect(r).toBeGreaterThanOrEqual(b); // cream, not blue-white
      expect(r - b).toBeLessThan(0.15);
    }
  });

  it('is an uncratered aggregate, bright all over, and the same lump the field drew', () => {
    const { pc, def } = pieceIn(130000);
    const make = rockMake(def);
    expect(make.ice).toBe(true);
    const rock = buildRock(def.id, def.radius, make);
    expect(rock.ice).toBe(true);
    expect(rock.craters).toBe(0);
    const c = colours(rock.geometry);
    expect(c.min).toBeGreaterThan(0.65); // only crease shading: no dark crater floors
    expect(c.mean).toBeGreaterThan(0.85);
    // Its surface along each of the field's mesh corners is where the field drew it: the same shape (the ratio the same
    // everywhere to a fraction of a per cent), at the same size (the two means, over directions and over corners, 1-2% apart).
    const shape = rockShape(def.id, def.radius, make), out = { r: 0, dug: 0 };
    const g = iceGeometry(pc.shape, 2), p = g.getAttribute('position');
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, y, z);
      shape.surface(x / r, z / r, y / r, out); // (sphere-local y is the pole: the field's z)
      lo = Math.min(lo, out.r / r);
      hi = Math.max(hi, out.r / r);
    }
    expect(hi - lo).toBeLessThan(0.002);
    expect(Math.abs(lo - 1)).toBeLessThan(0.02);
  });
});

describe('rocky boulders are unchanged', () => {
  it('a carbon-rich boulder and Bennu keep their craters and mottle, whatever is passed for their make', () => {
    const bennu = MINOR.find((b) => b.id === 'bennu')!;
    const field = buildField(FIELDS.find((f) => f.parent === 'bennu')!, bennu);
    const fb = field.boulders.find((b) => b.def.rock === 'C')!;
    expect(fb).toBeDefined();
    for (const def of [fb.def, bennu]) {
      expect(rockMake(def)).toEqual({});
      const a = buildRock(def.id, def.radius), b = buildRock(def.id, def.radius, rockMake(def));
      expect(a.ice).toBe(false);
      expect(a.craters).toBeGreaterThan(100);
      expect(Array.from(b.geometry.getAttribute('position').array)).toEqual(Array.from(a.geometry.getAttribute('position').array));
      expect(Array.from(b.geometry.getAttribute('color').array)).toEqual(Array.from(a.geometry.getAttribute('color').array));
      expect(colours(a.geometry).min).toBeLessThan(0.6); // dark crater floors and mottle
    }
  });
});
