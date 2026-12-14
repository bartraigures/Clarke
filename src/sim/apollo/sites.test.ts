// Draft data for the Apollo 15, 16 and 17 sites (a15.ts, a16.ts, a17.ts):
// where they are, everything within its site, the positions measured from
// orbit (LROC) kept exactly, and every item with a source.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { heightMapGround } from '../landings';
import { SOL } from '../sol';
import { System } from '../system';
import { rangeBearing, type HeightMap } from '../surface';
import { LRV_CONTACTS } from '../../render/lrv';
import { A15 } from './a15';
import { A16 } from './a16';
import { A17 } from './a17';
import { LRV_WHEELS, MOON_R, navPoints, siteRadius, xyFrom, type SiteDataDraft } from './draft';

const sys = new System(SOL);
sys.update(3.1e8);
const moon = sys.get('moon');
const info = JSON.parse(readFileSync(new URL('../../../public/textures/moon_height.json', import.meta.url), 'utf8'));
const bin = readFileSync(new URL('../../../public/textures/moon_height.bin', import.meta.url));
const MAP: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
const GROUND = heightMapGround(moon.def, MAP);

/** The sites' regions (latitude, longitude boxes round the published landing points), and the LRV's measured range from the LM, m. */
const REGION: Record<string, { lat: [number, number]; lon: [number, number]; lrv: [number, number]; alsep: [number, number] }> = {
  // Hadley-Apennine: 26.13 N 3.63 E. LRV about 130 m E; ALSEP about 110 m WNW (Mission Report).
  a15: { lat: [26.0, 26.3], lon: [3.5, 3.8], lrv: [110, 150], alsep: [90, 125] },
  // Descartes: 8.97 S 15.50 E. LRV about 80 m E (PP1048); ALSEP about 105 m SW.
  a16: { lat: [-9.1, -8.85], lon: [15.4, 15.6], lrv: [65, 95], alsep: [90, 120] },
  // Taurus-Littrow: 20.19 N 30.77 E. LRV about 140 m E; ALSEP about 185-195 m W.
  a17: { lat: [20.1, 20.3], lon: [30.65, 30.9], lrv: [115, 160], alsep: [170, 215] },
};

describe.each([A15, A16, A17].map((s) => [s.id, s] as [string, SiteDataDraft]))('%s', (id, s) => {
  const reg = REGION[id];
  const R = siteRadius(s);
  const byId = (i: string) => s.objects.find((o) => o.id === i);

  it('has its descent stage in the right region, on the game\'s Moon within 60 m of the LROC elevation', () => {
    expect(s.lm.lat).toBeGreaterThan(reg.lat[0]);
    expect(s.lm.lat).toBeLessThan(reg.lat[1]);
    expect(s.lm.lon).toBeGreaterThan(reg.lon[0]);
    expect(s.lm.lon).toBeLessThan(reg.lon[1]);
    // The height map is about 3.8 km a pixel: within tens of metres is all it can do (Apollo 11: 10 m).
    expect(Math.abs(GROUND(s.lm.lat, s.lm.lon) - MOON_R - s.lm.elevation)).toBeLessThan(60);
    expect(s.forwardBearing).toBeGreaterThanOrEqual(0);
    expect(s.forwardBearing).toBeLessThan(360);
    const lm = byId('descent-stage')!;
    expect(lm.x).toBe(0);
    expect(lm.y).toBe(0);
    expect(lm.heading).toBe(s.forwardBearing);
  });

  it('keeps every published position exactly: offsets agree with the latitude and longitude in their frame to 2 cm', () => {
    const measured = s.objects.filter((o) => o.fix);
    expect(measured.length).toBeGreaterThanOrEqual(3);
    for (const o of measured) {
      const f = s.frames[o.fix!.frame];
      expect(f).toBeTruthy();
      const p = xyFrom(f.lat, f.lon, R, o.fix!.lat, o.fix!.lon);
      expect(Math.abs(p.x - o.x)).toBeLessThan(0.02);
      expect(Math.abs(p.y - o.y)).toBeLessThan(0.02);
      expect(o.basis).toBe('measured');
    }
    // The LM is at the site's own position in every frame used for it.
    expect(s.objects.find((o) => o.kind === 'descent-stage')!.fix).toBeTruthy();
  });

  it('has the rover parked where LROC sees it, with a heading and its four wheels', () => {
    const lrv = s.objects.find((o) => o.kind === 'lrv')!;
    expect(lrv).toBeTruthy();
    const range = Math.hypot(lrv.x, lrv.y);
    expect(range).toBeGreaterThan(reg.lrv[0]);
    expect(range).toBeLessThan(reg.lrv[1]);
    expect(lrv.heading).toBeGreaterThanOrEqual(0);
    expect(lrv.heading).toBeLessThan(360);
    expect(lrv.contacts).toEqual(LRV_WHEELS);
    expect(LRV_WHEELS).toEqual(LRV_CONTACTS);
  });

  it('has the ALSEP central station where the records put it', () => {
    const cs = s.objects.find((o) => o.kind === 'alsep-central')!;
    const range = Math.hypot(cs.x, cs.y);
    expect(range).toBeGreaterThan(reg.alsep[0]);
    expect(range).toBeLessThan(reg.alsep[1]);
  });

  it('keeps its hardware within a few hundred metres, every id unique, every item sourced', () => {
    const ids = new Set<string>();
    for (const o of s.objects) {
      expect(ids.has(o.id)).toBe(false);
      ids.add(o.id);
      expect(Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.heading)).toBe(true);
      expect(Math.hypot(o.x, o.y)).toBeLessThan(400);
      expect(o.contacts.length).toBeGreaterThan(0);
      expect(o.source.length).toBeGreaterThan(10);
      expect(['measured', 'derived', 'estimated']).toContain(o.basis);
    }
    // The descent stage, the rover, the flag, the ALSEP's central station and its generator at least.
    for (const k of ['descent-stage', 'lrv', 'flag', 'alsep-central', 'rtg'] as const) expect(s.objects.some((o) => o.kind === k)).toBe(true);
    expect(s.sources.length).toBeGreaterThan(2);
    expect(s.terrain.length).toBeGreaterThan(2);
  });

  it('has its craters near by, with sensible figures and sources', () => {
    expect(s.craters.length).toBeGreaterThan(2);
    for (const c of s.craters) {
      expect(Math.hypot(c.x, c.y)).toBeLessThan(2600);
      expect(c.radius).toBeGreaterThan(0.5);
      expect(c.depth).toBeGreaterThan(0);
      // No deeper than a fresh crater (depth/diameter about 0.2), rims under the depth.
      expect(c.depth / (2 * c.radius)).toBeLessThan(0.26);
      expect(c.rim).toBeLessThan(c.depth);
      expect(c.source.length).toBeGreaterThan(10);
    }
    // None under the descent stage's footpads (a crater under it would tip it over): the LM may sit on a big crater's wall only.
    for (const c of s.craters) {
      const d = Math.hypot(c.x, c.y);
      if (c.radius < 30 && !c.underLm) expect(d - c.radius).toBeGreaterThan(5);
    }
  });

  it('has the rover traverses as polylines within the site\'s few km, the walks near the LM', () => {
    expect(s.drives.length).toBeGreaterThanOrEqual(3);
    for (const d of s.drives) {
      expect(d.path.length).toBeGreaterThanOrEqual(2);
      for (const [x, y] of d.path) {
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
        expect(Math.hypot(x, y)).toBeLessThan(10000);
      }
      expect(d.source.length).toBeGreaterThan(10);
    }
    for (const w of s.walks) for (const [x, y] of w.path) expect(Math.hypot(x, y)).toBeLessThan(400);
    for (const t of s.trampled) expect(Math.hypot(t.x, t.y)).toBeLessThan(400);
    // The fine disc holds the descent stage.
    expect(Math.hypot(s.disc.x, s.disc.y)).toBeLessThan(s.disc.r);
  });

  it('turns offsets from the LM into latitude and longitude consistently', () => {
    for (const o of s.objects.filter((q) => q.fix)) {
      const f = s.frames[o.fix!.frame];
      const rb = rangeBearing(f.lat, f.lon, o.fix!.lat, o.fix!.lon, R);
      expect(Math.abs(rb.range - Math.hypot(o.x, o.y))).toBeLessThan(0.05);
    }
  });
});

describe('navigation readouts', () => {
  it('put a point opposite the bearing to the LM', () => {
    // 090 to the LM at 1 km: 1 km west of it.
    const [[x, y]] = navPoints([[90, 1]]);
    expect(x).toBe(-1000);
    expect(Math.abs(y)).toBeLessThanOrEqual(0);
  });
});
