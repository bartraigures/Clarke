// Atmosphere stage D: the Lighter from low Earth orbit to a pad through the
// air (entry guidance, airbrake, touchdown), the same with the guidance's air
// 20 % wrong, back up to orbit, the landability matrix, and the sky's sums.
import { afterEach, describe, expect, it } from 'vitest';
import { elementsFromState, periapsis, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { SHIP_CLASSES, applyClassLoad, fitClass, type ShipClass } from './shipclass';
import { SurfacePilot, autopilotRefusal, choosePad, landHereTarget } from './surfacepilot';
import { generatedGround, landingRule, registerSites, sitesOn } from './landings';
import { airSeverity, systemSites } from './worldground';
import { ENTRY, entryInterface, heatFloor } from './entry';
import { AIR_RULES, MATERIALS, airOf } from './aero';
import { bodyFrame, pointFrame, rangeBearing } from './surface';
import { SKIES, skyRadiance } from '../render/airsky';

const T0 = 4.2e8;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/** A ship of class `cls` on a round orbit `height` up over (lat, lon) shifted `ahead` rad along it, nose prograde. */
function shipOver(body: Body, lat: number, lon: number, height: number, ahead: number, t: number, cls: ShipClass = SHIP_CLASSES.lighter): Ship {
  const up = pointFrame(body, lat, lon, 0, t).up, z = bodyFrame(body, t).z;
  const e = cross(z, up), em = len(e);
  e.x /= em; e.y /= em; e.z /= em;
  const ro = body.def.radius + height, vc = Math.sqrt(body.def.mu / ro);
  const c = Math.cos(ahead), s = Math.sin(ahead);
  const r = vec3((up.x * c + e.x * s) * ro, (up.y * c + e.y * s) * ro, (up.z * c + e.z * s) * ro);
  const v = vec3((-up.x * s + e.x * c) * vc, (-up.y * s + e.y * c) * vc, (-up.z * s + e.z * c) * vc);
  const ship = new Ship(body, elementsFromState(r, v, body.def.mu, t), t);
  fitClass(ship, cls);
  const n = vec3(v.x / vc, v.y / vc, v.z / vc), ru = vec3(r.x / ro, r.y / ro, r.z / ro), side = cross(ru, n);
  ship.q = qFromAxes(n, side, cross(n, side));
  const ground = generatedGround(body.def);
  ship.groundOf = (b) => (b === body ? ground : null);
  return ship;
}

interface Flight { pilot: SurfacePilot; peakG: number; maxBaseT: number; maxNoseT: number; ms: number }
function fly(ship: Ship, pilot: SurfacePilot, tMax: number): Flight {
  const t0 = ship.t, w0 = performance.now();
  let maxBaseT = 0, maxNoseT = 0;
  while (!pilot.done && ship.t - t0 < tMax) {
    pilot.flyTo(ship.t + 1);
    maxBaseT = Math.max(maxBaseT, ship.skin.T.tail, ship.skin.T.belly);
    maxNoseT = Math.max(maxNoseT, ship.skin.T.nose);
  }
  return { pilot, peakG: ship.airPeak.g, maxBaseT, maxNoseT, ms: performance.now() - w0 };
}

function setup() {
  const sys = new System(SOL);
  sys.update(T0);
  registerSites(systemSites({ defs: SOL }));
  const earth = sys.get('earth');
  const site = sitesOn('earth')[0];
  return { sys, earth, site };
}

/** From a 400 km orbit (the site 57 deg behind her) to the site's first free pad. */
function landOnEarth(densityModel = 1) {
  ENTRY.modelDensity = densityModel;
  const { earth, site } = setup();
  const ship = shipOver(earth, site.lat, site.lon, 400e3, -1.0, T0);
  applyClassLoad(ship, SHIP_CLASSES.lighter, 20);
  const pad = choosePad(site, ship, earth)!;
  const dv0 = ship.dvLeft;
  const f = fly(ship, SurfacePilot.land(ship, earth, { kind: 'pad', site: site.id, pad: pad.id }), 6 * 3600);
  const L = ship.landed;
  const off = L ? rangeBearing(L.lat, L.lon, f.pilot.aim!.lat, f.pilot.aim!.lon, earth.def.radius).range : Infinity;
  return { ship, earth, site, f, off, dvUsed: dv0 - ship.dvLeft };
}

afterEach(() => {
  ENTRY.modelDensity = 1;
});

describe('the Lighter through Earth\'s air (entry guidance)', () => {
  it('comes down from a 400 km orbit onto the pad, under 4 g, her shield within its limit and her hull whole', () => {
    const { ship, f, off, dvUsed } = landOnEarth();
    console.log(`Earth entry: ${off.toFixed(1)} m off the pad, peak ${f.peakG.toFixed(2)} g, peak heating ${(ship.airPeak.heat / 1e3).toFixed(0)} kW/m², base skin ${f.maxBaseT.toFixed(0)} K, ${dvUsed.toFixed(0)} m/s used, ${f.ms.toFixed(0)} ms`);
    expect(f.pilot.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(ship.touchdown?.kind).toBe('pad');
    expect(off).toBeLessThan(100);
    expect(f.peakG).toBeLessThan(AIR_RULES.gAxial);
    // Her base's ablator never reaches its char point (no ablator lost), and the hull is untouched.
    expect(f.maxBaseT).toBeLessThan(MATERIALS.ablator.Tchar!);
    expect(ship.hull).toBe(1);
    expect(ship.legsLost).toBe(false);
    expect(dvUsed).toBeLessThan(1500);
  }, 60000);

  for (const k of [1.2, 1 / 1.2]) {
    it(`lands safely within about a kilometre with the guidance's air ${k > 1 ? '20 % too thick' : '20 % too thin'}`, () => {
      const { ship, f, off } = landOnEarth(k);
      console.log(`density model x${k.toFixed(2)}: ${off.toFixed(1)} m off, peak ${f.peakG.toFixed(2)} g`);
      expect(ship.crashed).toBe(false);
      expect(ship.landed).toBeTruthy();
      expect(off).toBeLessThan(1000);
      expect(f.peakG).toBeLessThan(AIR_RULES.gAxial);
      expect(ship.hull).toBe(1);
    }, 60000);
  }

  it('climbs back to orbit with 20 t aboard, with little to spare (heat-limited climb, nose under its limit)', () => {
    const { ship, earth } = landOnEarth();
    ship.refuel();
    const dv0 = ship.dvLeft;
    const f = fly(ship, SurfacePilot.ascend(ship, earth), 3 * 3600);
    const used = dv0 - ship.dvLeft;
    console.log(`Earth climb, 20 t: ${used.toFixed(0)} of ${dv0.toFixed(0)} m/s, ${ship.dvLeft.toFixed(0)} m/s left; nose skin ${f.maxNoseT.toFixed(0)} K; peak ${f.peakG.toFixed(2)} g`);
    expect(f.pilot.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(periapsis(ship.el) - earth.def.radius).toBeGreaterThan(airOf(earth.def)!.top);
    expect(f.maxNoseT).toBeLessThan(MATERIALS.hull.Tmax);
    expect(ship.hull).toBe(1);
    expect(used).toBeGreaterThan(9000);
    expect(ship.dvLeft).toBeLessThan(600); // laden, the margin is thin: honest figures for the report
  }, 60000);

  it('lands where she is going ("land here", 2) through the air', () => {
    const { earth, site } = setup();
    const ship = shipOver(earth, site.lat, site.lon, 400e3, -2.0, T0);
    applyClassLoad(ship, SHIP_CLASSES.lighter, 0);
    const target = landHereTarget(ship, earth);
    const f = fly(ship, SurfacePilot.land(ship, earth, target), 6 * 3600);
    expect(ship.crashed).toBe(false);
    expect(ship.landed).toBeTruthy();
    expect(f.peakG).toBeLessThan(AIR_RULES.gAxial);
    const L = ship.landed!;
    expect(rangeBearing(L.lat, L.lon, f.pilot.aim!.lat, f.pilot.aim!.lon, earth.def.radius).range).toBeLessThan(100);
  }, 60000);

  it('puts the entry interface near 120 km on Earth and keeps the climb above its heating floor', () => {
    const air = airOf(setup().earth.def)!;
    expect(entryInterface(air) / 1e3).toBeGreaterThan(110);
    expect(entryInterface(air) / 1e3).toBeLessThan(130);
    const h = { air, k: 1.7415e-4, rn: 1.6, qMax: 2e4 };
    expect(heatFloor(h, 2000)).toBeLessThan(heatFloor(h, 6000));
  });
});

describe('landability by air rating', () => {
  const sys = new System(SOL);
  sys.update(T0);
  const g = (id: string) => sys.get(id);
  const cases: [string, keyof typeof SHIP_CLASSES, boolean, RegExp | null][] = [
    ['earth', 'lighter', true, null],
    ['earth', 'packet', false, /thick atmosphere/],
    ['earth', 'lander', false, /thick atmosphere/],
    ['venus', 'lighter', false, /too hot/],
    ['venus', 'packet', false, /./],
    ['titan', 'lighter', false, /not tuned/],
    ['titan', 'packet', false, /not tuned/],
    ['titan', 'lander', false, /thick atmosphere/],
    ['mars', 'packet', true, null],
    ['mars', 'lighter', true, null],
    ['mars', 'lander', true, null],
    ['moon', 'lander', true, null],
    ['jupiter', 'lighter', false, /./],
  ];
  for (const [id, cls, ok, why] of cases) {
    it(`${id}, ${cls}: ${ok ? 'the autopilot flies it' : 'refused'}`, () => {
      const c = SHIP_CLASSES[cls];
      const refusal = autopilotRefusal(g(id), 9.81 * 3, c.airRating);
      if (ok) expect(refusal).toBeNull();
      else expect(refusal).toMatch(why!);
    });
  }
  it('rates Earth thick, Titan mild, Mars thin; ground on Titan and Earth, none on Venus or the giants', () => {
    expect(airSeverity(g('earth').def)).toBe('thick');
    expect(airSeverity(g('titan').def)).toBe('mild');
    expect(airSeverity(g('mars').def)).toBe('thin');
    expect(landingRule(g('earth').def).ground).toBe(true);
    expect(landingRule(g('titan').def).ground).toBe(true);
    expect(landingRule(g('venus').def, 9.81, 'thick').landable).toBe(false);
    expect(landingRule(g('jupiter').def, 9.81, 'thick').landable).toBe(false);
  });
});

describe('the sky from inside the air (render/airsky.ts)', () => {
  const R = 6.371e6, s = SKIES.earth;
  it('is blue at the zenith at noon on Earth', () => {
    const [r, gg, b] = skyRadiance(s, R, 0, 1, 1, 1);
    expect(b).toBeGreaterThan(gg);
    expect(gg).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(0.1);
  });
  it('darkens with height and is black above the air', () => {
    const lum = (h: number) => skyRadiance(s, R, h, 1, 0.8, 0.8).reduce((a, x) => a + x, 0);
    expect(lum(10e3)).toBeLessThan(lum(0));
    expect(lum(30e3)).toBeLessThan(0.2 * lum(0));
    expect(lum(120e3)).toBeLessThan(1e-4 * lum(0));
  });
  it('reddens toward the sun at sunset, and goes dark once the sun is well below the horizon', () => {
    const [r, , b] = skyRadiance(s, R, 0, 0.05, 0.0, 0.99);
    expect(r).toBeGreaterThan(b);
    const night = skyRadiance(s, R, 0, 1, -0.3, -0.3).reduce((a, x) => a + x, 0);
    expect(night).toBeLessThan(1e-3);
  });
  it('is butterscotch on Mars, orange under Titan\'s haze and yellow-white on Venus', () => {
    const mars = skyRadiance(SKIES.mars, 3.3895e6, 0, 1, 0.8, 0.8);
    expect(mars[0]).toBeGreaterThan(mars[1]);
    expect(mars[1]).toBeGreaterThan(mars[2]);
    const titan = skyRadiance(SKIES.titan, 2.5747e6, 0, 1, 0.8, 0.8);
    expect(titan[0]).toBeGreaterThan(titan[2]);
    const venus = skyRadiance(SKIES.venus, 6.0518e6, 50e3, 1, 0.8, 0.8);
    expect(venus[0]).toBeGreaterThan(0.9 * venus[1]);
    expect(venus[2]).toBeLessThan(venus[0]);
  });
});
