// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIGHT_YEAR, PARSEC, describeSpectral, relativisticTrip, starTemperature, systemOf, type Catalogue } from './stars';

const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
cat.stars.forEach((s, i) => (s.index = i));
const star = (name: string) => cat.stars.find((s) => s.name === name)!;

describe('star catalogue', () => {
  it('puts well-known stars at their real distances and directions', () => {
    expect((star('Sirius').pc! * PARSEC) / LIGHT_YEAR).toBeCloseTo(8.6, 1);
    expect((star('Proxima Centauri').pc! * PARSEC) / LIGHT_YEAR).toBeCloseTo(4.23, 1);
    // Polaris sits about 66 degrees above the ecliptic; unit vectors throughout.
    const p = star('Polaris').dir;
    expect(Math.hypot(...p)).toBeCloseTo(1, 4);
    expect((Math.asin(p[2]) * 180) / Math.PI).toBeCloseTo(66.1, 0);
    expect(cat.stars.length).toBeGreaterThan(9000);
  });

  it('lists real planets where they are known and invents repeatable ones elsewhere', () => {
    const proxima = systemOf(cat, star('Proxima Centauri'));
    expect(proxima.real).toBe(true);
    expect(proxima.planets.map((p) => p.name)).toContain('Proxima Cen b');
    const vega = systemOf(cat, star('Vega'));
    expect(vega.real).toBe(false);
    expect(vega.planets.every((p) => !p.real)).toBe(true);
    expect(systemOf(cat, star('Vega'))).toEqual(vega);
    for (let k = 1; k < vega.planets.length; k++) expect(vega.planets[k].a!).toBeGreaterThan(vega.planets[k - 1].a!);
  });

  it('describes stars and relativistic trips sensibly', () => {
    expect(describeSpectral('M2Ib').text).toBe('red supergiant');
    expect(describeSpectral('G2V').text).toMatch(/yellow.*main-sequence/);
    expect(starTemperature(star('Sirius'))!).toBeGreaterThan(8000);
    // The textbook figure: Alpha Centauri at 1 g is about 3.6 years aboard, 6 at home.
    const trip = relativisticTrip(4.37 * LIGHT_YEAR, 9.80665);
    expect(trip.ship / (365.25 * 86400)).toBeCloseTo(3.6, 1);
    expect(trip.home / (365.25 * 86400)).toBeCloseTo(6.0, 0);
    expect(trip.peak).toBeGreaterThan(0.9);
    expect(trip.peak).toBeLessThan(1);
  });
});
