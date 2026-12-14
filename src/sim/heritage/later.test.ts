// Apollo 15, 16 and 17 (sim/heritage/apollo15.ts, apollo16.ts, apollo17.ts):
// where the sources put them, beyond the checks heritage.test.ts runs on every
// site: the measured positions kept, the rovers and ALSEPs at their ranges,
// Falcon's lean, Hadley Rille in the ground, the rover ruts.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { groundAdjust, heightMapGround, sitesOn } from '../landings';
import { patchShape } from '../worldground';
import { SOL } from '../sol';
import { System } from '../system';
import { rangeBearing, type HeightMap } from '../surface';
import { LRV_CONTACTS as MODEL_WHEELS } from '../../render/lrv';
import { SITES, parkingSpot, siteById } from './index';
import { LRV_CONTACTS, MOON_R, navPoints } from './geom';
import { channelHeight, seat } from './site';

const sys = new System(SOL);
sys.update(3.1e8);
const moon = sys.get('moon');
const info = JSON.parse(readFileSync(new URL('../../../public/textures/moon_height.json', import.meta.url), 'utf8'));
const bin = readFileSync(new URL('../../../public/textures/moon_height.bin', import.meta.url));
const MAP: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
const GROUND = heightMapGround(moon.def, MAP);

const A15 = siteById('apollo15')!, A16 = siteById('apollo16')!, A17 = siteById('apollo17')!;
type Site = typeof A15;
const dist = (site: Site, id: string, lat: number, lon: number) => {
  const o = site.objectById(id)!, ll = site.latLon(o.x, o.y);
  return rangeBearing(ll.lat, ll.lon, lat, lon, site.R).range;
};
const range = (site: Site, id: string) => { const o = site.objectById(id)!; return Math.hypot(o.x, o.y); };

describe('Apollo 15, 16 and 17', () => {
  it('are listed, their descent stages where LROC puts them, on ground within 60 m of LROC\'s elevation', () => {
    for (const [s, lat, lon, el] of [[A15, 26.13239, 3.6333, -1931], [A16, -8.9734, 15.5011, 8], [A17, 20.1911, 30.7723, -2626]] as const) {
      expect(s).toBeDefined();
      expect(s.lat).toBeCloseTo(lat, 5);
      expect(s.lon).toBeCloseTo(lon, 5);
      // The height map before levelling (about 4 km a sample): Apollo 17 is 40 m out.
      expect(Math.abs(GROUND(s.lat, s.lon) - (MOON_R + el))).toBeLessThan(60);
    }
  });

  it('keep LROC\'s positions for the ALSEPs and the rovers (and Haase et al.\'s at Apollo 17, in its own frame)', () => {
    expect(dist(A15, 'alsep15', 26.13406, 3.62991)).toBeLessThan(0.5);
    expect(dist(A15, 'pse15', 26.13411, 3.6298)).toBeLessThan(0.5);
    expect(dist(A15, 'rover15', 26.13174, 3.63803)).toBeLessThan(0.5);
    expect(dist(A15, 'lrrr15', 26.1334, 3.6285)).toBeLessThan(0.5);
    expect(dist(A16, 'alsep16', -8.9759, 15.4986)).toBeLessThan(0.5);
    expect(dist(A16, 'rover16', -8.9729, 15.5037)).toBeLessThan(0.5);
    // Apollo 17 in Haase et al.'s frame, offset from LROC's by some 18 m: within 3 m of LROC's own figures.
    expect(dist(A17, 'alsep17', 20.1923, 30.7655)).toBeLessThan(3);
    expect(dist(A17, 'rover17', 20.1896, 30.7769)).toBeLessThan(3);
    expect(dist(A17, 'sep17', 20.192, 30.7768)).toBeLessThan(3);
  });

  it('have the rovers and the ALSEPs at the ranges the records give', () => {
    // Apollo 15: LRV about 130 m east; ALSEP "approximately 110 meters ... west-northwest" (MR), LRRR 43 m WSW of it.
    expect(range(A15, 'rover15')).toBeGreaterThan(120);
    expect(range(A15, 'rover15')).toBeLessThan(140);
    expect(range(A15, 'alsep15')).toBeGreaterThan(95);
    expect(range(A15, 'alsep15')).toBeLessThan(125);
    const cs = A15.objectById('alsep15')!, lr = A15.objectById('lrrr15')!;
    expect(Math.hypot(lr.x - cs.x, lr.y - cs.y)).toBeGreaterThan(38);
    expect(Math.hypot(lr.x - cs.x, lr.y - cs.y)).toBeLessThan(50);
    // Apollo 16: LRV "approximately 80 m east"; heading 165.
    expect(range(A16, 'rover16')).toBeGreaterThan(70);
    expect(range(A16, 'rover16')).toBeLessThan(90);
    expect(A16.objectById('rover16')!.heading).toBe(165);
    // Apollo 17: central station 192.4 m W 35.8 m N; the rover 139.5 m at 108; the flag 19 m at 343.
    const c17 = A17.objectById('alsep17')!;
    expect(c17.x).toBeCloseTo(-192.4, 0);
    expect(c17.y).toBeCloseTo(35.8, 0);
    expect(range(A17, 'rover17')).toBeCloseTo(139.5, 0);
    expect(range(A17, 'flag17')).toBeCloseTo(19, 0);
  });

  it('park every rover on its four wheels as the model has them', () => {
    expect(LRV_CONTACTS).toEqual(MODEL_WHEELS);
    for (const s of [A15, A16, A17]) expect(s.objects.filter((o) => o.kind === 'lrv').map((o) => o.contacts)).toEqual([LRV_CONTACTS]);
  });
});

describe("Falcon's lean", () => {
  it('stands 11 deg over, down towards the south-east, no pad in the ground', () => {
    const lm = A15.objectById('falcon')!;
    const { groundZ } = A15.frameOn(GROUND);
    const p = seat(lm, groundZ, lm.sink);
    expect((Math.acos(p.up[2]) * 180) / Math.PI).toBeCloseTo(11, 3);
    // Down towards bearing 141: the up vector leans that way.
    expect((((Math.atan2(p.up[0], p.up[1]) * 180) / Math.PI) + 360) % 360).toBeCloseTo(141, 3);
    const gap = p.contacts.map((c) => c[2] + (lm.sink ?? 0) - groundZ(c[0], c[1]));
    expect(Math.min(...gap)).toBeCloseTo(0, 6);
    // The pad crater takes the rear and south pads: none of them stands more than 30 cm clear.
    expect(Math.max(...gap)).toBeLessThan(0.3);
  });
});

describe('Hadley Rille', () => {
  const ch = A15.data.channels![0];
  it('is pressed into the ground 350 m deep along its line, nothing beyond its rims, eased out at its ends', () => {
    const [x0, y0] = ch.path[1], [x1, y1] = ch.path[2];
    const mid = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    expect(channelHeight(ch, mid.x, mid.y)).toBeCloseTo(-350, 0);
    expect(channelHeight(ch, mid.x + 650, mid.y)).toBe(0);
    expect(channelHeight(ch, ...ch.path[0])).toBeCloseTo(0, 6);
    // In the physics' ground: the floor some 350 m under the plain beside it.
    const a = A15.latLon(mid.x, mid.y), b = A15.latLon(mid.x + 900, mid.y);
    expect(GROUND(b.lat, b.lon) - GROUND(a.lat, a.lon)).toBeGreaterThan(300);
  });
  it('has Station 10, on its east rim, at its edge and the LM well clear of it', () => {
    const [s10] = navPoints([[93, 2.0]]);
    expect(Math.abs(channelHeight(ch, s10[0] + 5, s10[1]))).toBeLessThan(1);
    expect(channelHeight(ch, 0, 0)).toBe(0);
    expect(A15.channelsAt(-200, 50)).toBe(0);
  });
});

describe('rover ruts', () => {
  it('darken two lines 1.83 m apart along the rover\'s path, not the ground between', () => {
    const t = A17.data.trails!.find((q) => q.ruts)!;
    const [x0, y0] = t.path[0], [x1, y1] = t.path[1];
    const L = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / L, uy = (y1 - y0) / L;
    const at = (s: number, side: number) => A17.trailAlbedo(x0 + ux * s - uy * side, y0 + uy * s + ux * side);
    expect(at(10, 0.915)).toBeLessThan(0.93);
    expect(at(10, -0.915)).toBeLessThan(0.93);
    expect(at(10, 0)).toBe(1);
    expect(at(10, 3)).toBe(1);
  });
});

describe('Hadley Rille drawn, and parking clear of it', () => {
  it('the drawn terrain patch has the rille the physics has (PatchOptions.adjust), easing to the globe at its rim', () => {
    const adjust = groundAdjust('moon');
    expect(adjust).toBeDefined();
    const ch = A15.data.channels![0];
    const mid = { x: ch.path[1][0], y: ch.path[1][1] + 300 };
    const ll = A15.latLon(mid.x, mid.y);
    const plain = patchShape(moon.def, ll.lat, ll.lon, { sites: sitesOn('moon') });
    const shape = patchShape(moon.def, ll.lat, ll.lon, { sites: sitesOn('moon'), adjust });
    for (const [dx, dy] of [[0, 0], [0, 2000], [0, -1500], [600, 0]]) {
      const p = A15.latLon(mid.x + dx, mid.y + dy);
      // Drawn as the physics has it, to a few metres (the drawn triangles are 20-320 m here).
      const drawn = shape.radiusAt(p.lat, p.lon), phys = GROUND(p.lat, p.lon);
      expect(Math.abs(drawn - phys), `${dx},${dy}`).toBeLessThan(dx || dy ? 40 : 3);
    }
    // The floor ~350 m under the plain ground; the plain patch (no adjust) has no rille.
    const f = A15.latLon(mid.x, mid.y), rim = A15.latLon(mid.x + 900, mid.y);
    expect(shape.radiusAt(rim.lat, rim.lon) - shape.radiusAt(f.lat, f.lon)).toBeGreaterThan(250);
    expect(Math.abs(plain.radiusAt(rim.lat, rim.lon) - plain.radiusAt(f.lat, f.lon))).toBeLessThan(100);
  });

  it('every site finds a parking spot: outside every zone, clear of channels, on gentle ground', () => {
    for (const site of SITES.filter((s) => s.data.body === 'moon')) {
      const p = parkingSpot(site, GROUND);
      expect(p, site.id).not.toBeNull();
      const r = Math.hypot(p!.x, p!.y);
      expect(r).toBeGreaterThan(site.keepOut);
      expect(r).toBeLessThan(5e3);
      for (const s of SITES) if (s.data.body === 'moon') expect(s.fromCentre(p!.lat, p!.lon).range).toBeGreaterThan(s.keepOut);
      expect(A15.channelsAt(A15.xy(p!.lat, p!.lon).x, A15.xy(p!.lat, p!.lon).y)).toBeGreaterThan(-0.5);
    }
    // At Apollo 15, 2.3 km west is the rille's floor: she goes elsewhere.
    expect(A15.channelsAt(-2300, 0)).toBeLessThan(-100);
    const p15 = parkingSpot(A15, GROUND)!;
    expect(Math.hypot(p15.x + 2300, p15.y)).toBeGreaterThan(100);
  });
});
