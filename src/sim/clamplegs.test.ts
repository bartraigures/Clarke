// The hoy's clamp legs closing on a rock (sim/clamplegs.ts): feet on the surface, legs clear of it.
import { describe, expect, test } from 'vitest';
import { HOY_LEGS, armClearance, gapOf, padGaps, solveClamp, type RockSurface } from './clamplegs';
import { rockGround } from './rockground';
import { latLon } from './surface';

/** The clamp point the sim puts her at: nose tip (port) plus the grapple's reach. */
const CONTACT_X = 17 + 6;

const sphere = (r: number, dy = 0): RockSurface => ({ centre: { x: CONTACT_X + r, y: dy, z: 0 }, radiusAt: () => r, bound: r });

function lumpy(id: string, radius: number): RockSurface {
  const g = rockGround(id, radius);
  const radiusAt = (d: { x: number; y: number; z: number }) => { const ll = latLon(d); return g(ll.lat, ll.lon, radius); };
  const back = radiusAt({ x: -1, y: 0, z: 0 });
  return { centre: { x: CONTACT_X + back, y: 0, z: 0 }, radiusAt, bound: radius * 2 };
}

function check(rock: RockSurface, minFeet: number) {
  const s = solveClamp(HOY_LEGS, rock);
  expect(s.tip).not.toBeNull();
  expect(Math.abs(gapOf(rock, s.tip!))).toBeLessThan(0.02);
  let feet = 0;
  for (const l of s.legs) {
    if (!l.contact) continue;
    feet++;
    const p = padGaps(HOY_LEGS, rock, l.contact);
    expect(Math.abs(p.centre)).toBeLessThan(0.03);
    expect(p.low).toBeGreaterThan(-0.11);
    expect(armClearance(HOY_LEGS, rock, l.contact)).toBeGreaterThan(0.25);
    expect(armClearance(HOY_LEGS, rock, l.hover!)).toBeGreaterThan(0.25);
    expect(l.contact.ext).toBeGreaterThanOrEqual(0);
    expect(l.contact.ext).toBeLessThanOrEqual(HOY_LEGS.extMax);
  }
  expect(feet).toBeGreaterThanOrEqual(minFeet);
  return s;
}

describe('hoy clamp legs', () => {
  test('a small round rock: every foot on it, round past its widest point where it reaches', () => {
    const s = check(sphere(3), 6);
    expect(s.legs.filter((l) => l.kind === 'wrap').length).toBeGreaterThanOrEqual(4);
    for (const l of s.legs) if (l.kind === 'wrap') expect(l.foot!.x).toBeGreaterThan(CONTACT_X + 3);
  });

  test('the smallest boulders (2 m) and a mid-sized one (8 m)', () => {
    check(sphere(2), 6);
    check(sphere(8), 6);
  });

  test('a rock far bigger than her span: feet pressed down round the probe', () => {
    const s = check(sphere(400), 6);
    for (const l of s.legs) {
      expect(l.kind).toBe('flat');
      expect(l.foot!.x).toBeLessThan(CONTACT_X + 0.2);
    }
  });

  test('a rock off her axis a little still takes all six feet', () => {
    check(sphere(5, 0.8), 6);
  });

  test('lumpy rocks: feet on the drawn surface, legs clear of it', () => {
    check(lumpy('test-boulder-a', 4), 5);
    check(lumpy('test-boulder-b', 15), 5);
    check(lumpy('test-boulder-c', 120), 5);
  });
});
