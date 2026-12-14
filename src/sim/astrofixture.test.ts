// The sky against JPL: a sample of JPL Horizons state vectors (fixtures/horizons.csv,
// made by tools/astro/fixture.py from the full tables) and the errors the game
// may have against them. The full tables: astrocompare.test.ts.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { System } from './system';
import { SOL } from './sol';
import { TABLES, compareRows, type Row } from './astrocheck';

const text: string = readFileSync(new URL('./fixtures/horizons.csv', import.meta.url), 'utf8');
const byTable = new Map<string, Row[]>();
for (const line of text.split('\n')) {
  if (!line || line.startsWith('#') || line.startsWith('table,')) continue;
  const [t, jd, x, y, z] = line.split(',');
  if (!byTable.has(t)) byTable.set(t, []);
  byTable.get(t)!.push({ jd: +jd, x: +x, y: +y, z: +z });
}

/**
 * Largest error allowed on these rows: position (km) and, for the Moon and
 * the planets, direction as seen from the Sun or the Earth (arcsec). About
 * 1.5 times what the game reached (2026-12-14), so a change that makes any
 * body worse shows here. What the numbers come from:
 *   Moon       Meeus's truncated ELP-2000/82 (about 10").
 *   planets    JPL Table 1 plus fitted corrections; the Earth, Jupiter and Saturn Table 1
 *              alone (its great-inequality error, 400-600"); Pluto a mean orbit.
 *   moons      fitted orbits (ephemeris.ts satEph), except the four too small to
 *              orbit (Phobos, Deimos, Amalthea, Mimas), which ride a frozen
 *              Kepler ellipse exact at 2027-07-02 (ephemeris.ts satKepler).
 */
const LIMITS: Record<string, { km: number; as?: number }> = {
  moon: { km: 30, as: 15 },
  earth: { km: 25000, as: 34 }, mercury: { km: 2800, as: 9 }, venus: { km: 4600, as: 8.5 }, mars: { km: 14000, as: 12 },
  jupiter: { km: 1.9e6, as: 490 }, saturn: { km: 5.6e6, as: 830 }, uranus: { km: 1.25e6, as: 80 }, neptune: { km: 1.1e6, as: 17 },
  pluto: { km: 1.8e6, as: 70 },
  phobos: { km: 750 }, deimos: { km: 320 }, amalthea: { km: 5400 }, mimas: { km: 28000 },
  io: { km: 11 }, europa: { km: 450 }, ganymede: { km: 135 }, callisto: { km: 36 }, himalia: { km: 8500 },
  enceladus: { km: 105 }, tethys: { km: 13 }, dione: { km: 95 }, rhea: { km: 77 }, titan: { km: 22 },
  hyperion: { km: 4800 }, iapetus: { km: 190 },
  ariel: { km: 95 }, umbriel: { km: 20 }, titania: { km: 185 }, oberon: { km: 66 }, miranda: { km: 6 },
  triton: { km: 2 }, nereid: { km: 12700 }, proteus: { km: 45 }, charon: { km: 1 },
};

describe('the sky against JPL Horizons (committed sample)', () => {
  const sys = new System(SOL);
  for (const tb of TABLES) {
    it(`${tb.body}: within ${LIMITS[tb.body]?.km ?? '?'} km${LIMITS[tb.body]?.as ? ` and ${LIMITS[tb.body].as}"` : ''}`, () => {
      const rows = byTable.get(tb.file);
      expect(rows && rows.length).toBeGreaterThan(5);
      const s = compareRows(sys, tb.body, tb.kind, rows!);
      const lim = LIMITS[tb.body];
      expect(lim).toBeDefined();
      expect(s.maxKm).toBeLessThan(lim.km);
      if (lim.as) expect(s.maxAs).toBeLessThan(lim.as);
    });
  }
});
