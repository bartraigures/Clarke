// Titan's measured ground and its seas (public/textures/titan_height.*,
// public/data/titan_units.*, tools/titan/build.mjs from Corlies et al. 2017
// and Lopes et al. 2020): the maps laid out as the Moon's (row 0 at the north
// pole, column 0 at -180, east positive), Kraken, Ligeia, Punga and Ontario
// liquid where they are, Belet's dunes and Xanadu's mountains, the seas flat,
// a touchdown on liquid lost and the landing autopilot refusing it, both bases
// graded level on dry ground (Foreshore Staithe beside Ligeia Mare), and the
// safe orbits.
import { describe, expect, it } from 'vitest';
import { HEIGHT_MAP_BODIES, descentFor, heightMapGround, judgeLanding, landingRule, registerSites, sitesOn, surfaceInfo, terrainOf } from './landings';
import { lowestOrbit } from './loworbit';
import { SOL } from './sol';
import { System } from './system';
import { HEIGHT_MAP_TERRAIN, TITAN_TERRAIN, minSafeOrbitHeight, offsetLatLon, padLatLon, terrainRange, type Contact } from './surface';
import { installedHeightMap, installedUnitMap } from './testmaps';
import { LIQUIDS, SHORE_W, UNIT_MAP_BODIES, liquidFor, unitAt } from './liquid';
import { heightMapSmooth, latticePatch, seaAt, systemSites, worldOf, SITE_MOVES, type GeneratedSite } from './worldground';
import { airOf } from './aero';

const sys = new System(SOL);
sys.update(4.2e8);
const titan = sys.get('titan');
const R = titan.def.radius;
const MAP = installedHeightMap('titan');
const UNITS = installedUnitMap('titan');
const smooth = heightMapSmooth(MAP);
const h = (lat: number, lon: number) => smooth(lat, lon) - R;
registerSites(systemSites({ defs: SOL }));
const GROUND = heightMapGround(titan.def, MAP, UNITS);
const SEA = -1090;

describe('Titan\'s measured ground and its seas', () => {
  it('is installed as a height map with a unit map, and its range is the one the safety rules use', () => {
    expect(HEIGHT_MAP_BODIES.has('titan')).toBe(true);
    expect(UNIT_MAP_BODIES.has('titan')).toBe(true);
    expect([MAP.width, MAP.height]).toEqual([2880, 1440]);
    expect([UNITS.width, UNITS.height]).toEqual([5760, 2880]);
    const r = terrainRange(MAP, R);
    expect(r.min).toBeCloseTo(TITAN_TERRAIN.min, 6);
    expect(r.max).toBeCloseTo(TITAN_TERRAIN.max, 6);
    expect(terrainOf(titan.def)).toBe(TITAN_TERRAIN);
    expect(HEIGHT_MAP_TERRAIN.get('titan')).toBe(TITAN_TERRAIN);
    // Relief of a few km at most, as measured.
    expect(TITAN_TERRAIN.max - TITAN_TERRAIN.min).toBeLessThan(3000);
    expect(landingRule(titan.def, 9.81, 'mild').reason).toBe('thick air, entry flown (slow); real height map');
  });

  it('has its seas where they are, east longitudes positive: Kraken, Ligeia and Punga Maria, Ontario Lacus', () => {
    // Kraken 68 N 310 W, Ligeia 79 N 248 W, Punga 85 N 339 W, Ontario 72 S 183 W (planetographic west) in east longitudes.
    for (const [name, lat, lon, level] of [['Kraken', 68, 50, SEA], ['Ligeia', 79, 112, SEA], ['Punga', 85, 21, SEA], ['Ontario', -72, 177, -960]] as const) {
      const u = unitAt(UNITS, lat, lon);
      expect(u.wet, name).toBe(1);
      expect(u.level, name).toBe(level);
      expect(seaAt(titan.def, lat, lon), name).toBe(true);
      // Not mirrored: the same latitude at the west longitude is not the sea.
      if (name !== 'Punga') expect(unitAt(UNITS, lat, -lon).wet, `${name} mirrored`).toBe(0);
    }
    // Dry: Belet's dune sea (5 S 100 E), Xanadu's mountains (10 S 100 W), Hotei's dry basin (25 S 78 W), Shangri-La's plains.
    expect(unitAt(UNITS, -5, 100).unit).toBe('dunes');
    expect(unitAt(UNITS, -10, -100).unit).toBe('mountains');
    const hotei = unitAt(UNITS, -25, -78);
    expect([hotei.unit, hotei.wet]).toEqual(['basin', 0]);
    expect(unitAt(UNITS, -10, 165).unit).toBe('plains');
    // Liquid covers about 1.1% of Titan, nearly all of it in the north.
    let wet = 0, north = 0, all = 0;
    for (let la = -89.5; la < 90; la += 0.5) for (let lo = -179.5; lo < 180; lo += 0.5) {
      const w = Math.cos((la * Math.PI) / 180), u = unitAt(UNITS, la, lo);
      all += w;
      if (u.wet >= 0.5) { wet += w; if (la > 0) north += w; }
    }
    expect(wet / all).toBeGreaterThan(0.008);
    expect(wet / all).toBeLessThan(0.015);
    expect(north / wet).toBeGreaterThan(0.95);
  });

  it('heights stay within a couple of km, and the liquid is of the world\'s temperature: methane and ethane', () => {
    for (let la = -80; la <= 80; la += 10) for (let lo = -180; lo < 180; lo += 15) {
      expect(h(la, lo)).toBeGreaterThan(-1800);
      expect(h(la, lo)).toBeLessThan(800);
    }
    expect(liquidFor(94)).toBe('hydrocarbon');
    expect(worldOf(titan.def)!.liquid).toBe(LIQUIDS.hydrocarbon);
  });

  it('holds the sea surface flat at its level, the physics\' ground and the drawn map alike, and the shore above it', () => {
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < 400; k++) {
      const la = 66 + (k % 20) * 0.2, ln = 40 + Math.floor(k / 20) * 1.2; // the middle of Kraken Mare
      if (unitAt(UNITS, la, ln).wet < 1) continue; // clear of the shore (where the ground meets the land between lattice points)
      const g = GROUND(la, ln) - R;
      lo = Math.min(lo, g); hi = Math.max(hi, g);
    }
    expect(hi - lo).toBeLessThan(0.01);
    expect(lo).toBeCloseTo(SEA, 3);
    // The drawn relief over the open sea is the level too (the build flattened it).
    expect(h(70, 50)).toBeCloseTo(SEA, 0);
    // A walk east across Foreshore Staithe's levelled ground to an arm of Ligeia Mare: the liquid at its level, the
    // land by it (within a unit cell of the shore, where the map says partly wet) never below it.
    let shore = 0;
    for (let lon = 89.5; lon <= 92; lon += 0.005) {
      const u = unitAt(UNITS, 74.4, lon), g = GROUND(74.4, lon) - R;
      if (u.wet >= 0.85) { expect(g).toBeCloseTo(SEA, 3); shore++; } // (between 0.5 and 0.85: the lattice triangles at the shore line)
      else if (u.wet > 0 && u.wet < 0.4) expect(g).toBeGreaterThanOrEqual(SEA + 0.4);
    }
    expect(shore).toBeGreaterThan(5);
    // The readout's material: sea on the liquid, the units' materials on land.
    const info = surfaceInfo(titan.def)!;
    expect(info).not.toBeNull();
    expect(info(68, 50).material).toBe('sea');
    expect(info(-5, 100).material).toBe('sand');
    expect(info(-10, -100).material).toBe('ice');
    // The drawn patch carries the distance to the shore (sim/liquid.ts SHORE_W) for render/grounddetail.ts: some vertices on the
    // liquid side, some on land, the values the physics' own.
    const p = latticePatch(titan.def, 74.4, 91.5, { cells: 64, levels: 4 }); // on the shore of the arm east of Foreshore Staithe
    let marked = 0, land = 0;
    for (let i = 0; i < p.count; i++) {
      const w = p.ground[4 * i + 3];
      if (w < SHORE_W.base + SHORE_W.reach / 1000 + 0.5) (w < SHORE_W.base ? marked++ : land++);
    }
    expect(marked).toBeGreaterThan(0);
    expect(land).toBeGreaterThan(0);
  });

  it('has its shores smooth: the shore field puts them between the cells, where the map\'s polygons have them', () => {
    expect(UNITS.shore).toBeDefined();
    // Along a row across Ligeia's southern shore by Foreshore Staithe: the distance changes smoothly (no step of a cell's size),
    // and the shore (distance 0) falls between cell middles, not on a cell's edge.
    const cellLon = 360 / UNITS.width;
    let prev = NaN, crossings = 0;
    for (let lon = 89.5; lon <= 92; lon += cellLon / 16) {
      const d = unitAt(UNITS, 74.4, lon).shore;
      if (prev === prev && Math.abs(d) < 3000 && Math.abs(prev) < 3000) {
        // At 74.4 N a 16th of a cell east-west is 47 m: the distance can't change by much more.
        expect(Math.abs(d - prev)).toBeLessThan(80);
        if (Math.sign(d) !== Math.sign(prev)) crossings++;
      }
      prev = d;
    }
    expect(crossings).toBeGreaterThan(0);
    // The field agrees with the cells: deep in a liquid cell's middle negative, in a dry one's positive (away from shores).
    expect(unitAt(UNITS, 68, 50).shore).toBeLessThan(0);
    expect(unitAt(UNITS, -5, 100).shore).toBeGreaterThan(0);
    expect(unitAt(UNITS, 68, 50).wet).toBe(1);
    expect(unitAt(UNITS, -5, 100).wet).toBe(0);
  });

  it('loses a ship that touches down on the sea, however gently', () => {
    const c = (lat: number, lon: number): Contact => ({ lat, lon, down: 0.5, side: 0.1, tilt: 0.01, rate: 0 });
    const wet = judgeLanding(c(68, 50), titan);
    expect(wet.kind).toBe('crash');
    expect(wet.reason).toMatch(/sea \(liquid methane and ethane\)/);
    expect(judgeLanding(c(-5, 100), titan).kind).not.toBe('crash');
  });

  it('puts both bases graded level on dry ground: Marline Hard on the equatorial plains, Foreshore Staithe by Ligeia Mare', () => {
    const sites = sitesOn('titan') as GeneratedSite[];
    expect(sites.map((s) => s.id)).toEqual(['titan-b1', 'titan-b2']);
    expect(sites.map((s) => s.name)).toEqual(['Marline Hard', 'Foreshore Staithe']);
    for (const site of sites) {
      // Graded to the mean of the dry ground under the levelled disc, within 10 m.
      const rad = site.level.reach;
      let lo = Infinity, hi = -Infinity, sum = 0, n = 0;
      for (let e = -rad; e <= rad; e += rad / 30) for (let nn = -rad; nn <= rad; nn += rad / 30) {
        if (Math.hypot(e, nn) > rad) continue;
        const q = offsetLatLon(site.lat, site.lon, e, nn, R);
        if (unitAt(UNITS, q.lat, q.lon).wet > 0) continue;
        const v = h(q.lat, q.lon);
        [lo, hi, sum, n] = [Math.min(lo, v), Math.max(hi, v), sum + v, n + 1];
      }
      expect(Math.abs(sum / n - (site.groundRadius - R)), site.name).toBeLessThan(10);
      expect(hi - lo, site.name).toBeLessThan(30);
      // Every pad dry, flat and on the base's level.
      for (const pad of site.pads) {
        const c = padLatLon(site, pad, R);
        const g0 = GROUND(c.lat, c.lon);
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * 2 * Math.PI;
          const q = offsetLatLon(c.lat, c.lon, (pad.radius + 200) * Math.sin(a), (pad.radius + 200) * Math.cos(a), R);
          expect(unitAt(UNITS, q.lat, q.lon).wet, `${site.name} pad ${pad.id}`).toBe(0);
          const r = offsetLatLon(c.lat, c.lon, pad.radius * Math.sin(a), pad.radius * Math.cos(a), R);
          expect(Math.abs(GROUND(r.lat, r.lon) - g0)).toBeLessThan(pad.radius * Math.tan((0.25 * Math.PI) / 180));
        }
        expect(Math.abs(g0 - site.groundRadius)).toBeLessThan(1.5);
      }
    }
    // The lake port: open liquid within a few km (in view), its level kept inside the levelled disc, the base on a bank above it.
    const port = sites[1];
    expect(port.lat).toBeGreaterThan(70);
    let nearest = Infinity;
    for (let d = 500; d <= 12e3 && nearest === Infinity; d += 250) for (let k = 0; k < 72; k++) {
      const q = offsetLatLon(port.lat, port.lon, d * Math.sin((k * Math.PI) / 36), d * Math.cos((k * Math.PI) / 36), R);
      if (unitAt(UNITS, q.lat, q.lon).wet >= 0.5) {
        nearest = d;
        expect(GROUND(q.lat, q.lon) - R).toBeCloseTo(SEA, 3);
      }
    }
    expect(nearest).toBeGreaterThan(2500);
    expect(nearest).toBeLessThan(6000);
    expect(port.groundRadius - R - SEA).toBeGreaterThan(2);
    expect(port.groundRadius - R - SEA).toBeLessThan(10);
    expect(port.blurb).toMatch(/by the shore, in the far north of Titan/);
    // Marline Hard moved from its generated spot: old saves standing there follow it.
    expect(SITE_MOVES.some((m) => m.site === 'titan-b1' && m.body === 'titan')).toBe(true);
  });

  it('keeps the lowest safe orbit (above the air, which reaches far higher than the peaks) and the landing guidance', () => {
    const o = lowestOrbit(titan.def);
    expect(o.peaks).toBe(minSafeOrbitHeight(titan, TITAN_TERRAIN));
    expect(o.height).toBeGreaterThan(airOf(titan.def)!.top);
    const site = sitesOn('titan')[1] as GeneratedSite;
    const d = descentFor(titan, site.groundRadius, 9.81);
    expect(d.orbit).toBeGreaterThan(airOf(titan.def)!.top);
    expect(d.periapsis + site.groundRadius - R).toBeGreaterThan(TITAN_TERRAIN.max);
  });
});
