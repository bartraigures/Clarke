import { describe, expect, it } from 'vitest';
import { planLeg } from './autopilot';
import { airSafeRadius } from './airsafe';
import { apoapsis, periapsis } from './kepler';
import { landerDv, lowestOrbit, lowestOrbitKm, lowestOrbitRadius, ringCrossing } from './loworbit';
import { predictFrom, Ship } from './ship';
import { SOL } from './sol';
import { MOON_TERRAIN } from './surface';
import { System } from './system';
import { lowestNote } from '../ui/plan';

const sys = new System(SOL);
const T0 = 0;

describe('the lowest safe orbit', () => {
  it('is over the peaks on an airless world: the Moon, by its height map', () => {
    const moon = sys.get('moon').def;
    const lo = lowestOrbit(moon);
    expect(lo.by).toBe('peaks');
    expect(lo.air).toBe(0);
    expect(lo.height).toBeCloseTo(MOON_TERRAIN.max + 0.005 * moon.radius, 0);
    expect(lowestOrbitKm(moon)).toBe(20);
  });

  it('is over the air top plus the margin on a world with air (airsafe.ts), the same for every such world', () => {
    for (const id of ['earth', 'venus', 'mars', 'titan', 'pluto']) {
      const d = sys.get(id).def;
      const lo = lowestOrbit(d);
      expect(lo.by).toBe('air');
      expect(lowestOrbitRadius(d)).toBeCloseTo(airSafeRadius(d), 3);
      expect(lowestOrbitKm(d) * 1e3).toBeGreaterThanOrEqual(lo.height);
      expect(lowestOrbitKm(d) * 1e3 - lo.height).toBeLessThan(1000);
    }
  });

  it('works for small lumpy rocks: over their long ends', () => {
    const phobos = sys.get('phobos').def;
    expect(lowestOrbit(phobos).height).toBeGreaterThan(5000);
  });

  it("is taken over Saturn's equator, below its rings", () => {
    const saturn = sys.get('saturn');
    const r = lowestOrbitRadius(saturn.def);
    expect(r).toBeGreaterThan(saturn.def.radius); // equatorial radius
    const c = ringCrossing(saturn.def.rings, r);
    expect(c?.where).toBe('inside');
    expect(ringCrossing(saturn.def.rings, 1e8)?.where).toBe('in');
    expect(ringCrossing(undefined, r)).toBeNull();
  });

  it('is accepted exactly by the autopilot, and anything lower is raised to it', () => {
    for (const id of ['moon', 'earth', 'mars']) {
      const P = sys.get(id), R = P.def.radius;
      const km = lowestOrbitKm(P.def);
      const ship = new Ship(P, { a: lowestOrbitRadius(P.def) + 200e3, e: 0.001, i: 0.2, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
      ship.accel = 5;
      for (const [ask, want] of [[km, km * 1e3], [0.3 * km, lowestOrbit(P.def).height]]) {
        let el = ship.el, t = T0;
        // Two burns (lower the far side, then round it off), each planned from where the last left her.
        for (let k = 0; k < 3; k++) {
          const s = new Ship(P, el, t);
          s.accel = 5;
          const plan = planLeg(s, P, 'now', { altitude: ask * 1e3 });
          if (plan.status !== 'planned') break;
          const legs = predictFrom({ parent: P, el, t }, plan.nodes, 5);
          const last = legs[legs.length - 1];
          el = last.el;
          t = last.t0 + 1;
        }
        expect(periapsis(el) - R).toBeGreaterThan(want - 3e3);
        expect(apoapsis(el) - R).toBeLessThan(want + 3e3);
      }
    }
  });

  it("a lander's delta-v grows with the orbit's height", () => {
    const moon = sys.get('moon').def;
    const low = landerDv(moon.mu, moon.radius, moon.radius + 20e3);
    const high = landerDv(moon.mu, moon.radius, moon.radius + 100e3);
    expect(high - low).toBeGreaterThan(20);
    expect(low).toBeGreaterThan(1600); // about the Moon's orbital speed at the ground
  });

  it('the panel warns below the lowest, and says what a lander saves above it', () => {
    const moon = sys.get('moon').def;
    const low = { km: lowestOrbitKm(moon), by: 'peaks' as const, mu: moon.mu, radius: moon.radius };
    const below = lowestNote(low, 5);
    expect(below.warn).toBe(true);
    expect(below.text).toContain('20 km');
    const above = lowestNote(low, 100);
    expect(above.warn).toBe(false);
    expect(above.text).toMatch(/\d+ m\/s less each way/);
  });
});
