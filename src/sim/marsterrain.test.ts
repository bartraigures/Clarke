// Mars's measured ground (public/textures/mars_height.*, tools/mola/build.mjs
// from MOLA's global topography): the map laid out as the Moon's is (row 0
// at the north pole, column 0 at -180, east positive), the great features
// where they are and as high or deep as they are, Fairlead Strand graded
// level on a quiet plain, and the safe orbits and the landing guidance over
// Olympus Mons.
import { describe, expect, it } from 'vitest';
import { HEIGHT_MAP_BODIES, descentFor, heightMapGround, landingRule, registerSites, sitesOn, terrainOf } from './landings';
import { lowestOrbit } from './loworbit';
import { SOL } from './sol';
import { System } from './system';
import {
  HEIGHT_MAP_TERRAIN, MARS_TERRAIN, heightMapRadius, levelled, levelledFor, meshGroundRadius, minSafeOrbitHeight, offsetLatLon, padLatLon, terrainRange,
} from './surface';
import { installedHeightMap } from './testmaps';
import { heightMapSmooth, patchShape, systemSites, type GeneratedSite } from './worldground';

declare const process: { env: Record<string, string | undefined> };
const say = (...a: unknown[]) => { if (process.env.TRACE) console.log(...a); };

const sys = new System(SOL);
sys.update(4.2e8);
const mars = sys.get('mars');
const R = mars.def.radius;
const MAP = installedHeightMap('mars');
const smooth = heightMapSmooth(MAP);
const h = (lat: number, lon: number) => smooth(lat, lon) - R;
registerSites(systemSites({ defs: SOL }));
const SITE = sitesOn('mars')[0] as GeneratedSite;
const GROUND = heightMapGround(mars.def, MAP);

/** Highest (sign 1) or lowest (sign -1) height in a box of lat/lon, sampled every `step` degrees. */
function extreme(lat0: number, lat1: number, lon0: number, lon1: number, sign: 1 | -1, step = 0.0625) {
  let best = -Infinity, at = { lat: 0, lon: 0 };
  for (let la = lat0; la <= lat1; la += step) for (let lo = lon0; lo <= lon1; lo += step) {
    const v = sign * h(la, lo);
    if (v > best) [best, at] = [v, { lat: la, lon: lo }];
  }
  return { h: sign * best, ...at };
}

describe('Mars\'s measured ground', () => {
  it('is installed as a height map, in the Moon\'s format, and its range is the one the safety rules use', () => {
    expect(HEIGHT_MAP_BODIES.has('mars')).toBe(true);
    expect(MAP.width).toBe(2880);
    expect(MAP.height).toBe(1440);
    const r = terrainRange(MAP, R);
    expect(r.min).toBeCloseTo(MARS_TERRAIN.min, 6);
    expect(r.max).toBeCloseTo(MARS_TERRAIN.max, 6);
    expect(terrainOf(mars.def)).toBe(MARS_TERRAIN);
    expect(HEIGHT_MAP_TERRAIN.get('mars')).toBe(MARS_TERRAIN);
    expect(landingRule(mars.def).reason).toBe('thin air; real height map');
    expect(landingRule(sys.get('moon').def).reason).toBe('airless; real height map');
  });

  it('has Olympus Mons 21 km above the mean radius, at 18.65 N 133.8 W (its highest point on the caldera\'s south rim)', () => {
    const top = extreme(17, 20.5, -136, -132, 1, 0.03);
    say('Olympus Mons', top);
    expect(top.h).toBeGreaterThan(20.5e3);
    expect(top.h).toBeLessThan(21.3e3);
    expect(Math.abs(top.lat - 18.65)).toBeLessThan(1.5);
    expect(Math.abs(top.lon + 133.8)).toBeLessThan(1.5);
    // The drawn globe reads the same samples (heightMapRadius: u along longitude from -180, uvY 1 at the north pole).
    const u = (top.lon + 180) / 360, y = 1 - (90 - top.lat) / 180;
    expect(heightMapRadius(MAP, u, y) - R).toBeGreaterThan(20e3);
    // And the plains round it are low: Amazonis, 1,000 km west, is under 0.
    expect(h(18, -160)).toBeLessThan(0);
  });

  it('has the Tharsis volcanoes and the Hellas floor 7 to 8 km below the mean', () => {
    for (const [name, lat, lon] of [['Arsia Mons', -8.3, -120.1], ['Pavonis Mons', 0.8, -113.4], ['Ascraeus Mons', 11.8, -104.5]] as const) {
      const top = extreme(lat - 1, lat + 1, lon - 1, lon + 1, 1, 0.05);
      say(name, top);
      expect(top.h).toBeGreaterThan(13e3);
    }
    const floor = extreme(-48, -36, 62, 80, -1, 0.1);
    say('Hellas floor', floor);
    expect(floor.h).toBeLessThan(-7000);
    expect(floor.h).toBeGreaterThan(-8300);
  });

  it('has Valles Marineris several km deep below its plateau', () => {
    // Coprates and Melas Chasmata, and the plateau just north of them.
    const floor = extreme(-15, -8, -75, -55, -1, 0.05);
    const rim = extreme(-6, -3, -75, -55, 1, 0.1);
    say('Valles floor', floor, 'plateau to the north', rim);
    expect(floor.h).toBeLessThan(-4000);
    expect(rim.h - floor.h).toBeGreaterThan(7000);
  });

  it('puts Fairlead Strand level on a quiet plain, graded to the map\'s own mean height there', () => {
    say('Fairlead', SITE.name, SITE.lat, SITE.lon, SITE.groundRadius - R, SITE.level);
    expect(SITE.name).toBe('Fairlead Strand');
    // Graded to the mean of the real ground under the levelled disc, within 10 m.
    const rad = SITE.level.reach;
    let lo = Infinity, hi = -Infinity, sum = 0, n = 0;
    for (let e = -rad; e <= rad; e += rad / 30) for (let nn = -rad; nn <= rad; nn += rad / 30) {
      if (Math.hypot(e, nn) > rad) continue;
      const q = offsetLatLon(SITE.lat, SITE.lon, e, nn, R);
      const v = h(q.lat, q.lon);
      [lo, hi, sum, n] = [Math.min(lo, v), Math.max(hi, v), sum + v, n + 1];
    }
    expect(Math.abs(sum / n - (SITE.groundRadius - R))).toBeLessThan(10);
    // Quiet ground: no cliff or crater wall under the levelled disc (the real ground spans under 100 m there).
    expect(hi - lo).toBeLessThan(100);
    // Every pad flat: its centre and rim on the apron's plane, under a quarter of a degree of slope.
    for (const pad of SITE.pads) {
      const c = padLatLon(SITE, pad, R);
      const g0 = GROUND(c.lat, c.lon);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * 2 * Math.PI;
        const q = offsetLatLon(c.lat, c.lon, pad.radius * Math.sin(a), pad.radius * Math.cos(a), R);
        expect(Math.abs(GROUND(q.lat, q.lon) - g0)).toBeLessThan(pad.radius * Math.tan((0.25 * Math.PI) / 180));
      }
      expect(Math.abs(g0 - SITE.groundRadius)).toBeLessThan(1.5); // the apron's plane rises d^2/2R over 750 m: 0.1 m
    }
  });

  it('meets the drawn globe at the terrain patch\'s rim, at Fairlead and on Olympus Mons\'s flank', () => {
    const drawnGlobe = (la: number, lo: number) => meshGroundRadius(la, lo, levelled((u, y) => heightMapRadius(MAP, u, y), levelledFor('mars', sitesOn('mars')), R));
    for (const [lat, lon] of [[SITE.lat, SITE.lon + 0.3], [17.5, -131.5]]) {
      const shape = patchShape(mars.def, lat, lon, { sites: sitesOn('mars') });
      let worst = 0, sum = 0;
      for (let k = 0; k < 72; k++) {
        const a = (k / 72) * 2 * Math.PI;
        const q = offsetLatLon(shape.lat, shape.lon, shape.maskRadius * Math.sin(a), shape.maskRadius * Math.cos(a), R);
        const step = Math.abs(shape.radiusAt(q.lat, q.lon) - drawnGlobe(q.lat, q.lon));
        worst = Math.max(worst, step);
        sum += step;
      }
      say(`Mars rim at ${lat},${lon}: mask radius ${shape.maskRadius.toFixed(0)} m, step mean ${(sum / 72).toFixed(2)} m, worst ${worst.toFixed(2)} m`);
      expect(sum / 72).toBeLessThan(5);
      expect(worst).toBeLessThan(40);
    }
  });

  it('keeps the lowest safe orbit and the landing guidance above Olympus Mons', () => {
    const o = lowestOrbit(mars.def);
    say('lowest orbit', o, 'descent', descentFor(mars, SITE.groundRadius, 9.81));
    expect(o.peaks).toBe(minSafeOrbitHeight(mars, MARS_TERRAIN));
    expect(o.peaks).toBeGreaterThan(MARS_TERRAIN.max + 5000);
    expect(o.height).toBeGreaterThanOrEqual(o.peaks);
    const d = descentFor(mars, SITE.groundRadius, 9.81);
    // The descent orbit's low point: over the air's heating floor (62 km), so far over the volcano.
    expect(d.periapsis + SITE.groundRadius - R).toBeGreaterThan(MARS_TERRAIN.max + 3000);
    expect(d.periapsis + SITE.groundRadius - R).toBeGreaterThan(55e3);
    expect(d.orbit).toBeGreaterThan(o.peaks);
  });
});
