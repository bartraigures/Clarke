// Tranquility Base (sim/apollo11.ts): where it is, the protected zone the
// landing autopilot keeps out of, Little West in the physics' ground, every
// object set on the measured ground, and the boot prints where the record
// puts the walking.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { elementsFromState, vec3 } from './kepler';
import { heightMapGround } from './landings';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { PACKET_GEAR, UPRIGHT, bodyFrame, contactState, pointFrame, rangeBearing, type HeightMap } from './surface';
import { SurfacePilot, parkedAt } from './surfacepilot';
import { groundFor } from './worldground';
import { rocksNear } from './rockfield';
import {
  CRATERS, DISC_CENTRE, EAGLE, FORWARD_BEARING, KEEP_OUT, LITTLE_WEST, LM, OBJECTS, R_SITE, SITE_DISC, bootPrints, craterHeight, footpads,
  fromEagle, heritageNear, heritageObstacle, heritageCaution, inSiteDisc, objectById, seat, siteFrameOn, siteLatLon, siteRelief, siteXY, trodden,
} from './apollo11';

const T0 = 3.1e8;
const sys = new System(SOL);
sys.update(T0);
const moon = sys.get('moon');
const MU = moon.def.mu, R = moon.def.radius;
const info = JSON.parse(readFileSync(new URL('../../public/textures/moon_height.json', import.meta.url), 'utf8'));
const bin = readFileSync(new URL('../../public/textures/moon_height.bin', import.meta.url));
const MAP: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
const GROUND = heightMapGround(moon.def, MAP);
const PLAIN = groundFor(moon.def, []); // the same ground without the site's craters
const { groundZ } = siteFrameOn(GROUND);

describe('where Tranquility Base is', () => {
  it('has the descent stage at the LROC position, on ground at the LROC elevation', () => {
    expect(EAGLE.lat).toBeCloseTo(0.67416, 5);
    expect(EAGLE.lon).toBeCloseTo(23.47314, 5);
    // LROC: -1926 m (GLD100); the game's height map (made smooth, with fine detail) within 15 m of it.
    expect(GROUND(EAGLE.lat, EAGLE.lon) - R).toBeGreaterThan(-1926 - 15);
    expect(GROUND(EAGLE.lat, EAGLE.lon) - R).toBeLessThan(-1926 + 15);
  });

  it('puts the retroreflector and the seismometer where laser ranging and LROC put them', () => {
    const lrrr = objectById('lrrr')!, psep = objectById('psep')!;
    const a = siteLatLon(lrrr.x, lrrr.y), b = siteLatLon(psep.x, psep.y);
    // Laser ranging (ALSJ coordinates page): 0.67337 N, 23.47293 E; LROC: PSEP 0.67322 N, 23.47315 E. Within half a metre.
    expect(rangeBearing(a.lat, a.lon, 0.67337, 23.47293, R_SITE).range).toBeLessThan(0.5);
    expect(rangeBearing(b.lat, b.lon, 0.67322, 23.47315, R_SITE).range).toBeLessThan(0.5);
    // Both south of the descent stage, the LRRR to the south-south-west, some 25 m.
    const rb = fromEagle(a.lat, a.lon);
    expect(rb.range).toBeGreaterThan(22);
    expect(rb.range).toBeLessThan(28);
    expect(rb.bearing).toBeGreaterThan(185);
    expect(rb.bearing).toBeLessThan(205);
  });

  it('turns site offsets into latitude and longitude and back', () => {
    for (const [x, y] of [[0, 0], [60, -3], [-12.5, 19], [-2300, 0], [700, 900]]) {
      const ll = siteLatLon(x, y), p = siteXY(ll.lat, ll.lon);
      expect(p.x).toBeCloseTo(x, 6);
      expect(p.y).toBeCloseTo(y, 6);
    }
  });

  it('faces west: the ladder leg 13.3 deg round towards the south, the flag 10.7 m off', () => {
    expect(FORWARD_BEARING).toBeCloseTo(256.7, 5);
    const lad = footpads().find((p) => p.leg === '+Z')!;
    expect(lad.x).toBeLessThan(-4);
    expect(lad.y).toBeLessThan(0);
    const flag = objectById('flag')!;
    expect(Math.hypot(flag.x, flag.y)).toBeCloseTo(10.7, 1);
    const north = footpads().find((p) => p.leg === '+Y')!;
    expect(Math.hypot(flag.x - north.x, flag.y - north.y)).toBeCloseTo(7.8, 1);
  });
});

describe('Little West in the ground', () => {
  it('is pressed into the physics ground: a bowl 4 m deep, a rim, nothing beyond', () => {
    const at = (x: number, y: number) => {
      const ll = siteLatLon(x, y);
      return GROUND(ll.lat, ll.lon) - PLAIN(ll.lat, ll.lon);
    };
    expect(at(LITTLE_WEST.x, LITTLE_WEST.y)).toBeCloseTo(-LITTLE_WEST.depth, 3);
    expect(at(LITTLE_WEST.x + LITTLE_WEST.radius, LITTLE_WEST.y)).toBeCloseTo(LITTLE_WEST.rim, 3);
    expect(at(LITTLE_WEST.x, LITTLE_WEST.y + 3 * LITTLE_WEST.radius)).toBe(0);
    expect(at(0, 0)).toBe(0); // the descent stage stands on its own ground
    expect(siteRelief(10, 10)).toBe(0); // far away (degrees): nothing
    // Continuous everywhere: no step at the rim or the edge of the ejecta.
    for (const c of CRATERS) for (const r of [c.radius, 2.6 * c.radius]) expect(Math.abs(craterHeight(c, r - 1e-6) - craterHeight(c, r + 1e-6))).toBeLessThan(1e-4);
  });

  it('is met by a ship flown into it by hand: her feet touch the crater floor, not the plain above it', () => {
    const ll = siteLatLon(LITTLE_WEST.x, LITTLE_WEST.y);
    const fr = pointFrame(moon, ll.lat, ll.lon, PLAIN(ll.lat, ll.lon), T0);
    // Standing upright, her feet 1 m under the plain's level: over the crater floor she is still 3 m up.
    const r = vec3(fr.origin.x + fr.up.x * (PACKET_GEAR.foot - 1), fr.origin.y + fr.up.y * (PACKET_GEAR.foot - 1), fr.origin.z + fr.up.z * (PACKET_GEAR.foot - 1));
    const q = qLocal(fr.q);
    const c = contactState(moon, T0, r, fr.vel, q, vec3(), GROUND);
    expect(c.height).toBeGreaterThan(2.5);
    expect(c.height).toBeLessThan(3.5);
  });
});

/** The ship's upright attitude in the site frame's axes. */
function qLocal(frameQ: [number, number, number, number]): [number, number, number, number] {
  const [ax, ay, az, aw] = frameQ, [bx, by, bz, bw] = UPRIGHT;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

describe('the protected zone', () => {
  function inOrbit(): Ship {
    const t = T0, f = bodyFrame(moon, t), site = pointFrame(moon, EAGLE.lat, EAGLE.lon, R, t);
    const x = { ...site.up }, y0 = f.z;
    const e = { x: y0.y * x.z - y0.z * x.y, y: y0.z * x.x - y0.x * x.z, z: y0.x * x.y - y0.y * x.x };
    const ro = R + 50e3, vc = Math.sqrt(MU / ro), a = -2.2, c = Math.cos(a), s = Math.sin(a);
    const r = vec3((x.x * c + e.x * s) * ro, (x.y * c + e.y * s) * ro, (x.z * c + e.z * s) * ro);
    const v = vec3((-x.x * s + e.x * c) * vc, (-x.y * s + e.y * c) * vc, (-x.z * s + e.z * c) * vc);
    const ship = new Ship(moon, elementsFromState(r, v, MU, t), t);
    ship.groundOf = (b: Body) => (b === moon ? GROUND : null);
    ship.obstacle = (b, la, lo) => parkedAt(b, la, lo) ?? heritageObstacle(b, la, lo);
    return ship;
  }

  it('lets the landing autopilot aim within 2 km of the descent stage, with a warning', () => {
    for (const [x, y] of [[0, 0], [60, -3], [-1200, 800], [0, -1990]]) {
      const ll = siteLatLon(x, y);
      expect(() => SurfacePilot.land(inOrbit(), moon, { kind: 'point', lat: ll.lat, lon: ll.lon })).not.toThrow();
      expect(heritageCaution('moon', ll.lat, ll.lon)).toMatch(/Warning.*heritage zone/);
    }
    expect(heritageCaution('moon', EAGLE.lat, EAGLE.lon)).toMatch(/Tranquility Base/);
  });

  it('gives no warning outside the zone, or on other bodies', () => {
    const ll = siteLatLon(-2300, 0);
    expect(() => SurfacePilot.land(inOrbit(), moon, { kind: 'point', lat: ll.lat, lon: ll.lon })).not.toThrow();
    expect(heritageCaution('moon', ll.lat, ll.lon)).toBeNull();
    expect(heritageCaution('mars', EAGLE.lat, EAGLE.lon)).toBeNull();
  });

  it('warns a pilot flying by hand inside it, and only there', () => {
    const inside = siteLatLon(500, 500), outside = siteLatLon(KEEP_OUT + 50, 0);
    const n = heritageNear('moon', inside.lat, inside.lon)!;
    expect(n.range).toBeCloseTo(Math.hypot(500, 500), -1);
    expect(n.bearing).toBeCloseTo(225, 0); // the site lies south-west of her
    expect(heritageNear('moon', outside.lat, outside.lon)).toBeNull();
  });

  it('counts coming down on the descent stage itself as a crash', () => {
    expect(heritageObstacle('moon', EAGLE.lat, EAGLE.lon)).toMatch(/descent stage/);
    const ll = siteLatLon(30, 0);
    expect(heritageObstacle('moon', ll.lat, ll.lon)).toBeNull();
  });
});

describe('the objects', () => {
  it('each sit on the measured ground: every contact within 2 cm (the footpads pressed 3 cm in)', () => {
    for (const obj of OBJECTS) {
      const sink = obj.kind === 'descent-stage' ? LM.padSink : 0;
      const p = seat(obj, groundZ, sink);
      for (const c of p.contacts) expect(Math.abs(c[2] + sink - groundZ(c[0], c[1]))).toBeLessThan(0.02);
      // Upright to within a few degrees (the mare is nearly level here).
      expect(p.up[2]).toBeGreaterThan(Math.cos((6 * Math.PI) / 180));
    }
  });

  it('keeps the record\'s order: the TV north-west, the experiments south, the jettisoned things before the ladder', () => {
    const tv = fromEagle(siteLatLon(objectById('tv')!.x, objectById('tv')!.y).lat, siteLatLon(objectById('tv')!.x, objectById('tv')!.y).lon);
    expect(tv.bearing).toBeGreaterThan(300);
    expect(tv.bearing).toBeLessThan(340);
    expect(tv.range).toBeGreaterThan(17);
    expect(tv.range).toBeLessThan(25);
    for (const o of OBJECTS.filter((q) => q.kind === 'plss' || q.kind === 'overshoe' || q.kind === 'bag')) {
      expect(o.x).toBeLessThan(-4.5);
      expect(Math.hypot(o.x, o.y)).toBeLessThan(11);
    }
    // Nothing left in Little West.
    for (const o of OBJECTS) expect(Math.hypot(o.x - LITTLE_WEST.x, o.y - LITTLE_WEST.y)).toBeGreaterThan(LITTLE_WEST.radius);
  });
});

describe('the boot prints', () => {
  const prints = bootPrints();
  it('are many, deterministic, and densest at the ladder and the experiments', () => {
    expect(prints.length).toBeGreaterThan(900);
    expect(bootPrints()).toBe(prints);
    const within = (x: number, y: number, r: number) => prints.filter((p) => Math.hypot(p.x - x, p.y - y) < r).length / (Math.PI * r * r);
    const ladder = within(-5.4, -1.0, 2), psep = within(0.3, -28.5, 2.5), open = within(-30, 30, 10);
    expect(ladder).toBeGreaterThan(6);
    expect(psep).toBeGreaterThan(3);
    expect(open).toBe(0);
    expect(trodden(-5.4, -1.0)).toBeGreaterThan(trodden(-30, 30));
  });

  it("follow Armstrong's run to Little West's west rim, and none go into it", () => {
    const run = prints.filter((p) => p.x > 15 && p.x < 40 && p.y > -16 && p.y < -4);
    expect(run.length).toBeGreaterThan(20);
    const farthest = Math.max(...prints.map((p) => p.x));
    expect(farthest).toBeGreaterThan(LITTLE_WEST.x - LITTLE_WEST.radius - 3);
    for (const p of prints) expect(Math.hypot(p.x - LITTLE_WEST.x, p.y - LITTLE_WEST.y)).toBeGreaterThan(LITTLE_WEST.radius - 1.5);
    // All inside the finely drawn disc.
    for (const p of prints) expect(Math.hypot(p.x - DISC_CENTRE.x, p.y - DISC_CENTRE.y)).toBeLessThan(SITE_DISC - 15);
  });
});

describe('generated rocks', () => {
  it('are kept out of the finely drawn disc (they sit on the lattice, which has no Little West)', () => {
    expect(inSiteDisc('moon', EAGLE.lat, EAGLE.lon)).toBe(true);
    const c = siteLatLon(DISC_CENTRE.x, DISC_CENTRE.y);
    expect(rocksNear(moon.def, [], c.lat, c.lon, SITE_DISC).length).toBe(0);
  });
});
