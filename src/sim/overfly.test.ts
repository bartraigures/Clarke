// Lining an orbit up over a point on the ground (overfly.ts), through the
// autopilot (autopilot.ts Arrival.overfly) and the landing autopilot.
import { describe, expect, it } from 'vitest';
import { vec3, type Vec3 } from './kepler';
import { planLeg } from './autopilot';
import { flyAuto, shipAround } from './testorbits';
import { nextPass, passesOver, planOverfly, siteDir } from './overfly';
import { SOL } from './sol';
import { System } from './system';
import { bodyFrame } from './surface';
import { registerSites, sitesOn } from './landings';
import { systemSites } from './worldground';

const D = Math.PI / 180;
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => { const m = len(a); return vec3(a.x / m, a.y / m, a.z / m); };

describe('overfly: the plane through a point', () => {
  const sys = new System(SOL);
  const T0 = 4.2e8;
  sys.update(T0);
  registerSites(systemSites({ defs: SOL }));
  const mars = sys.get('mars');

  it('Mars, a typed point at 25 N from an equatorial orbit: one plane change, then the track passes within a few km', () => {
    const ship = shipAround(mars, 300e3, 0, 0, 0, T0);
    const site = { name: 'Here', lat: 25, lon: -40 };
    const p = planOverfly(mars, ship.el, ship.t, site);
    expect(p.ok).toBe(true);
    expect(p.incl).toBeCloseTo(25, 3);
    // 25 deg at 3.4 km/s: 2 v sin(12.5 deg).
    expect(p.dv).toBeGreaterThan(1300);
    expect(p.dv).toBeLessThan(1600);
    expect(p.tPass - T0).toBeLessThan(86400);
    const r = flyAuto(ship, mars, { altitude: 300e3, overfly: site });
    console.log('Mars 25N:', JSON.stringify({ planDv: p.dv.toFixed(0), flownDv: r.dv.toFixed(0), passH: ((p.tPass - T0) / 3600).toFixed(2), log: r.log }));
    expect(r.status, r.log).toBe('arrived');
    const pass = nextPass(mars, ship.el, ship.t, site)!;
    expect(pass.miss).toBeLessThan(3000);
    expect(Math.abs(pass.t - p.tPass)).toBeLessThan(1800);
    expect(r.dv).toBeLessThan(p.dv * 1.05 + 10);
  });

  it('Mars, Fairlead Strand (1.5 N) from an equatorial orbit: a small plane change, the next pass', () => {
    const site = sitesOn('mars').find((s) => /Fairlead/.test(s.name))!;
    expect(Math.abs(site.lat)).toBeLessThan(2);
    const ship = shipAround(mars, 300e3, 0, 0, 0, T0);
    const o = { name: site.name, lat: site.lat, lon: site.lon };
    const p = planOverfly(mars, ship.el, ship.t, o);
    expect(p.incl).toBeCloseTo(Math.max(Math.abs(site.lat), 0.01), 3);
    expect(p.dv).toBeLessThan(2 * 3420 * Math.sin((Math.abs(site.lat) + 0.05) * D / 2));
    expect(p.tPass - T0).toBeLessThan(5 * 3600);
    const r = flyAuto(ship, mars, { altitude: 300e3, overfly: o });
    console.log('Mars Fairlead:', JSON.stringify({ lat: site.lat, planDv: p.dv.toFixed(1), flownDv: r.dv.toFixed(1), passH: ((p.tPass - T0) / 3600).toFixed(2), log: r.log }));
    expect(r.status, r.log).toBe('arrived');
    expect(r.log).toMatch(/passes over Fairlead Strand in/);
    expect(nextPass(mars, ship.el, ship.t, o)!.miss).toBeLessThan(3000);
  });

  it('Mars, from an inclined orbit, a point at 10 S: keeps the inclination, turns the node, the first pass within a day', () => {
    const ship = shipAround(mars, 400e3, 30, 70, 10, T0);
    const site = { name: 'Here', lat: -10, lon: 120 };
    const p = planOverfly(mars, ship.el, ship.t, site);
    expect(p.incl).toBeCloseTo(30, 1);
    const r = flyAuto(ship, mars, { altitude: 400e3, overfly: site });
    console.log('Mars 30 deg orbit, 10S:', JSON.stringify({ planDv: p.dv.toFixed(0), turn: p.turn.toFixed(1), flownDv: r.dv.toFixed(0), passH: ((p.tPass - T0) / 3600).toFixed(2), log: r.log }));
    expect(r.status, r.log).toBe('arrived');
    const pass = nextPass(mars, ship.el, ship.t, site)!;
    expect(pass.miss).toBeLessThan(3000);
    // Inclination kept.
    const h = unit(cross(ship.r, ship.v)), z = bodyFrame(mars, ship.t).z;
    expect(Math.acos(dot(h, z)) / D).toBeCloseTo(30, 0);
    // Cheaper than a full turn into a fresh plane: a node turn, priced with the wait.
    expect(r.dv).toBeLessThan(2 * 3400 * Math.sin(30 * D));
  });

  it('a polar orbit when asked', () => {
    const ship = shipAround(mars, 300e3, 0, 0, 0, T0);
    const p = planOverfly(mars, ship.el, ship.t, { name: 'Here', lat: 5, lon: 0 }, { incl: 'polar' });
    expect(p.incl).toBeCloseTo(90, 6);
    expect(p.turn).toBeCloseTo(90, 0);
    expect(p.highOrbit).toBeDefined(); // 90 deg is cheaper by a dog-leg through a high orbit (reported)
    expect(p.highOrbit!.dv).toBeLessThan(p.dv);
  });

  it('Titan, Foreshore Staithe at 74 N, from an equatorial orbit above the air', () => {
    const titan = sys.get('titan');
    const site = sitesOn('titan').find((s) => /Foreshore/.test(s.name))!;
    expect(site.lat).toBeGreaterThan(70);
    const alt = 1500e3;
    const ship = shipAround(titan, alt, 0, 0, 0, T0);
    const o = { name: site.name, lat: site.lat, lon: site.lon };
    const p = planOverfly(titan, ship.el, ship.t, o);
    expect(p.incl).toBeCloseTo(site.lat, 3);
    const r = flyAuto(ship, titan, { altitude: alt, overfly: o });
    console.log('Titan Foreshore:', JSON.stringify({ planDv: p.dv.toFixed(0), high: p.highOrbit ? { dv: p.highOrbit.dv.toFixed(0), apKm: ((p.highOrbit.apoapsis - titan.def.radius) / 1e3).toFixed(0) } : null, flownDv: r.dv.toFixed(0), passH: ((p.tPass - T0) / 3600).toFixed(2), log: r.log }));
    expect(r.status, r.log).toBe('arrived');
    const pass = nextPass(titan, ship.el, ship.t, o)!;
    expect(pass.miss).toBeLessThan(3000);
  });

  it('the Moon, a point at 60 N (a slow turner: the wait and the plane change are weighed)', () => {
    const moon = sys.get('moon');
    const ship = shipAround(moon, 100e3, 0, 0, 0, T0);
    const o = { name: 'Here', lat: 60, lon: 20 };
    const r = flyAuto(ship, moon, { altitude: 100e3, overfly: o });
    console.log('Moon 60N:', JSON.stringify({ flownDv: r.dv.toFixed(0), log: r.log }));
    expect(r.status, r.log).toBe('arrived');
    const pass = nextPass(moon, ship.el, ship.t, o)!;
    expect(pass.miss).toBeLessThan(3000);
  });

  it('Saturn, outside the rings: the plane change passes the ring guard', () => {
    const saturn = sys.get('saturn');
    const ship = shipAround(saturn, 150000e3, 0, 0, 0, T0);
    const o = { name: 'Here', lat: 20, lon: 0 };
    const plan = planLeg(ship, saturn, 'now', { altitude: 150000e3, overfly: o });
    expect(plan.status, plan.message).toBe('planned');
    expect(plan.message).toMatch(/Lining up over Here/);
  });

  it('site directions turn with the body', () => {
    const a = siteDir(mars, T0, 0, 0), b = siteDir(mars, T0 + 3600, 0, 0);
    expect(Math.acos(dot(a, b)) / D).toBeCloseTo(360 / 24.6229, 1);
    expect(passesOver(mars, shipAround(mars, 300e3, 0, 0, 0, T0).el, T0, { name: 'x', lat: 0, lon: 0 }, 86400).length).toBeGreaterThan(5);
  });
});
