import { describe, expect, it } from 'vitest';
import { apoapsis, elementsFromState, periapsis, period, solveKepler, stateAt, timeAtRadius, vec3 } from './kepler';
import { Ship, predict, predictFrom } from './ship';
import { lambert } from './lambert';
import { parkingRadius, planLeg } from './autopilot';
import { AU, DAY, SOL } from './sol';
import { System } from './system';

const def = (id: string) => SOL.find((b) => b.id === id)!;
/** A body's mean elements as a plain ellipse (no ephemeris): these tests are of the Kepler maths, and real bodies now ride theories (sim/ephemeris.ts). */
const plain = (id: string) => ({ ...def(id).elements!, eph: undefined });
const MU_SUN = def('sun').mu;

describe('solveKepler', () => {
  it('satisfies M = E - e sin E across eccentricities', () => {
    for (const e of [0, 0.0167, 0.2, 0.6, 0.9, 0.99]) {
      for (let M = -3.1; M <= 3.1; M += 0.1) {
        const E = solveKepler(M, e);
        expect(E - e * Math.sin(E)).toBeCloseTo(M, 11);
      }
    }
  });
});

describe('known orbits', () => {
  it('Earth year is 365.256 days', () => {
    expect(period(def('earth').elements!.a, MU_SUN + def('earth').mu) / DAY).toBeCloseTo(365.256, 2);
  });

  it('Moon sidereal month is about 27.3 days', () => {
    const T = period(def('moon').elements!.a, def('earth').mu + def('moon').mu) / DAY;
    expect(T).toBeGreaterThan(27.2);
    expect(T).toBeLessThan(27.5);
  });

  it('Earth stays between perihelion and aphelion and returns after one period', () => {
    const el = plain('earth');
    const T = period(el.a, MU_SUN);
    const p = vec3();
    let min = Infinity, max = 0;
    for (let k = 0; k < 1000; k++) {
      stateAt(el, MU_SUN, (k / 1000) * T, p);
      const r = Math.hypot(p.x, p.y, p.z) / AU;
      min = Math.min(min, r);
      max = Math.max(max, r);
    }
    expect(min).toBeCloseTo(0.9833, 3);
    expect(max).toBeCloseTo(1.0167, 3);

    const p0 = vec3(), p1 = vec3();
    stateAt(el, MU_SUN, 0, p0);
    stateAt(el, MU_SUN, T, p1);
    expect(Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z)).toBeLessThan(1); // metres
  });

  it('Earth is at ecliptic longitude ~100 deg at J2000', () => {
    // Sanity check on the element conversion: on 1 Jan the Sun-Earth vector
    // points at ecliptic longitude ~100 deg.
    const p = vec3();
    stateAt(def('earth').elements!, MU_SUN, 0, p);
    const lon = (Math.atan2(p.y, p.x) * 180) / Math.PI;
    expect(lon).toBeGreaterThan(99);
    expect(lon).toBeLessThan(102);
  });
});

describe('conservation on rails', () => {
  it('specific energy and angular momentum are constant (Mercury, e = 0.2)', () => {
    const el = plain('mercury');
    const p = vec3(), v = vec3();
    const sample = (t: number) => {
      stateAt(el, MU_SUN, t, p, v);
      const energy = (v.x * v.x + v.y * v.y + v.z * v.z) / 2 - MU_SUN / Math.hypot(p.x, p.y, p.z);
      const h = Math.hypot(p.y * v.z - p.z * v.y, p.z * v.x - p.x * v.z, p.x * v.y - p.y * v.x);
      return { energy, h };
    };
    const ref = sample(0);
    expect(ref.energy).toBeCloseTo(-MU_SUN / (2 * el.a), 0);
    for (let k = 1; k < 200; k++) {
      const s = sample(k * 1e6);
      expect(Math.abs(s.energy / ref.energy - 1)).toBeLessThan(1e-12);
      expect(Math.abs(s.h / ref.h - 1)).toBeLessThan(1e-12);
    }
  });

  it('velocity matches a finite difference of position', () => {
    const el = def('mars').elements!;
    const p0 = vec3(), p1 = vec3(), v = vec3();
    const t = 1.234e8, dt = 1;
    stateAt(el, MU_SUN, t - dt, p0);
    stateAt(el, MU_SUN, t + dt, p1);
    stateAt(el, MU_SUN, t, vec3(), v);
    expect((p1.x - p0.x) / (2 * dt)).toBeCloseTo(v.x, 2);
    expect((p1.y - p0.y) / (2 * dt)).toBeCloseTo(v.y, 2);
    expect((p1.z - p0.z) / (2 * dt)).toBeCloseTo(v.z, 2);
  });
});

describe('elementsFromState', () => {
  it('round-trips every orbit in the system', () => {
    for (const b0 of SOL) {
      if (!b0.elements) continue;
      const b = { ...b0, elements: { ...b0.elements, eph: undefined } }; // (the Kepler maths: a plain ellipse)
      const mu = def(b.parent!).mu + b.mu;
      const t0 = 5e7;
      const r = vec3(), v = vec3();
      stateAt(b.elements, mu, t0, r, v);
      const el = elementsFromState(r, v, mu, t0);
      expect(el.a / b.elements.a).toBeCloseTo(1, 9);
      expect(el.e).toBeCloseTo(b.elements.e, 9);

      // The recovered orbit must predict the same future position.
      const t1 = t0 + 0.37 * period(b.elements.a, mu);
      const want = vec3(), got = vec3();
      stateAt(b.elements, mu, t1, want);
      stateAt(el, mu, t1, got);
      const err = Math.hypot(got.x - want.x, got.y - want.y, got.z - want.z);
      expect(err / b.elements.a).toBeLessThan(1e-9);
    }
  });

  it('round-trips a hyperbolic escape and conserves energy along it', () => {
    const mu = 3.986004418e14;
    const r0 = vec3(7e6, 1e5, -2e5), v0 = vec3(500, 12000, 1000);
    const el = elementsFromState(r0, v0, mu, 100);
    expect(el.e).toBeGreaterThan(1);
    expect(el.a).toBeLessThan(0);
    const r = vec3(), v = vec3();
    stateAt(el, mu, 100, r, v);
    expect(Math.hypot(r.x - r0.x, r.y - r0.y, r.z - r0.z)).toBeLessThan(1e-3);
    expect(Math.hypot(v.x - v0.x, v.y - v0.y, v.z - v0.z)).toBeLessThan(1e-6);
    const energy0 = (v0.x ** 2 + v0.y ** 2 + v0.z ** 2) / 2 - mu / Math.hypot(r0.x, r0.y, r0.z);
    for (const t of [-5000, 2000, 50000, 4e5]) {
      stateAt(el, mu, t, r, v);
      const energy = (v.x ** 2 + v.y ** 2 + v.z ** 2) / 2 - mu / Math.hypot(r.x, r.y, r.z);
      expect(Math.abs(energy / energy0 - 1)).toBeLessThan(1e-10);
    }
  });
});

describe('timeAtRadius', () => {
  it('finds outbound and inbound crossings on an ellipse and a hyperbola', () => {
    const mu = 3.986004418e14;
    const cases = [
      elementsFromState(vec3(7e6, 0, 0), vec3(0, 9000, 500), mu, 0),
      elementsFromState(vec3(7e6, 0, 0), vec3(0, 12000, 500), mu, 0),
    ];
    for (const el of cases) {
      for (const inbound of [false, true]) {
        const t = timeAtRadius(el, mu, 1.2e7, 10, inbound);
        if (el.e > 1 && inbound) {
          expect(t).toBeNull(); // already past periapsis, never comes back
          continue;
        }
        expect(t).not.toBeNull();
        expect(t!).toBeGreaterThan(10);
        const r = vec3(), v = vec3();
        stateAt(el, mu, t!, r, v);
        expect(Math.hypot(r.x, r.y, r.z) / 1.2e7).toBeCloseTo(1, 9);
        expect(Math.sign(r.x * v.x + r.y * v.y + r.z * v.z)).toBe(inbound ? -1 : 1);
      }
    }
  });
});

describe('System', () => {
  it('nests moons under their parents and gives them spheres of influence', () => {
    const sys = new System(SOL);
    sys.update(8.5e8);
    const earth = sys.get('earth'), moon = sys.get('moon');
    const d = Math.hypot(earth.pos.x - moon.pos.x, earth.pos.y - moon.pos.y, earth.pos.z - moon.pos.z);
    expect(d).toBeGreaterThan(3.56e8);
    expect(d).toBeLessThan(4.07e8);
    expect(earth.soi / 1e8).toBeCloseTo(9.25, 1);
    expect(moon.soi / 1e7).toBeCloseTo(6.6, 0);
    expect(sys.get('sun').soi).toBe(Infinity);
  });
});

describe('Ship', () => {
  const T0 = 8.5e8;
  const leo = (sys: System) =>
    new Ship(sys.get('earth'), { a: 6.771e6, e: 0.0005, i: 0.5, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);

  it('coasts on rails: a year at any step size ends in the same place', () => {
    const sys = new System(SOL);
    const a = leo(sys), b = leo(sys);
    a.advance(T0 + 3e7);
    for (let t = T0; t < T0 + 3e7; t += 7e5) b.advance(t);
    b.advance(T0 + 3e7);
    expect(Math.hypot(a.r.x - b.r.x, a.r.y - b.r.y, a.r.z - b.r.z)).toBeLessThan(1);
  });

  it('predicts an escape burn as node, hyperbola out of Earth SOI, then a solar orbit', () => {
    const sys = new System(SOL);
    const ship = leo(sys);
    ship.nodes = [{ t: T0 + 900, prograde: 3400, normal: 0, radial: 0 }];
    const all = predict(ship);
    expect(all[1].end).toBe('burn');
    expect(all[1].path!.length).toBeGreaterThan(6);
    const p = all.filter((q) => q.end !== 'burn');
    expect(p[0].end).toBe('node');
    expect(p[1].planned).toBe(true);
    expect(p[1].el.e).toBeGreaterThan(1);
    expect(p[1].end).toBe('exit');
    expect(p[2].parent).toBe(sys.get('sun'));
    expect(periapsis(p[2].el) / AU).toBeGreaterThan(0.8);
    expect(periapsis(p[2].el) / AU).toBeLessThan(1.05);
  });

  it('flies an armed burn automatically and ends close to the planned orbit', () => {
    const sys = new System(SOL);
    const ship = leo(sys);
    ship.nodes = [{ t: T0 + 1200, prograde: 800, normal: 0, radial: 0 }];
    const planned = predict(ship)[1].el;
    ship.armed = true;
    ship.advance(T0 + 1100);
    expect(ship.burn).toBeNull(); // 82 s burn centred on the node has not started
    ship.advance(T0 + 1200);
    expect(ship.burn).not.toBeNull();
    ship.advance(T0 + 2000);
    expect(ship.burn).toBeNull();
    expect(ship.node).toBeNull();
    // The planner flies the same finite burn, so plan and flight agree closely.
    expect(ship.el.a / planned.a).toBeCloseTo(1, 5);
    expect(apoapsis(ship.el) / apoapsis(planned)).toBeCloseTo(1, 5);
  });

  it('really leaves Earth after an escape burn', () => {
    const sys = new System(SOL);
    const ship = leo(sys);
    ship.nodes = [{ t: T0 + 900, prograde: 3400, normal: 0, radial: 0 }];
    ship.armed = true;
    ship.advance(T0 + 86400 * 30);
    expect(ship.parent).toBe(sys.get('sun'));
    expect(Math.hypot(ship.r.x, ship.r.y, ship.r.z) / AU).toBeGreaterThan(0.8);
  });

  it('is captured by the Moon sphere of influence when it drifts into it', () => {
    const sys = new System(SOL);
    const earth = sys.get('earth'), moon = sys.get('moon');
    const mr = vec3(), mv = vec3();
    stateAt(moon.def.elements!, moon.orbitMu, T0, mr, mv);
    const d = Math.hypot(mr.x, mr.y, mr.z);
    const ux = mr.x / d, uy = mr.y / d, uz = mr.z / d;
    // 1.2 SOI radii beyond the Moon, closing on it at 500 m/s.
    const r = vec3(mr.x + ux * 1.2 * moon.soi, mr.y + uy * 1.2 * moon.soi, mr.z + uz * 1.2 * moon.soi);
    const v = vec3(mv.x - ux * 500, mv.y - uy * 500, mv.z - uz * 500);
    const ship = new Ship(earth, elementsFromState(r, v, earth.def.mu, T0), T0);
    expect(ship.nextEvent.kind).toBe('enter');
    expect(ship.nextEvent.body).toBe(moon);
    const eta = ship.nextEvent.t - T0;
    expect(eta).toBeGreaterThan(0.8 * ((0.2 * moon.soi) / 500));
    expect(eta).toBeLessThan(1.2 * ((0.2 * moon.soi) / 500));
    ship.advance(ship.nextEvent.t + 60);
    expect(ship.parent).toBe(moon);
    expect(Math.hypot(ship.r.x, ship.r.y, ship.r.z)).toBeLessThan(moon.soi);
  });
});

describe('lambert', () => {
  it('recovers the velocity of a known orbit, short way and long way', () => {
    const mu = 3.986004418e14;
    const el = elementsFromState(vec3(8e6, 1e6, 5e5), vec3(-800, 7600, 900), mu, 0);
    const T = period(el.a, mu);
    for (const frac of [0.12, 0.3, 0.45, 0.62, 0.85]) {
      const r1 = vec3(), v1 = vec3(), r2 = vec3(), v2 = vec3();
      stateAt(el, mu, 100, r1, v1);
      stateAt(el, mu, 100 + frac * T, r2, v2);
      const h = vec3(r1.y * v1.z - r1.z * v1.y, r1.z * v1.x - r1.x * v1.z, r1.x * v1.y - r1.y * v1.x);
      const L = lambert(r1, r2, frac * T, mu, h)!;
      expect(L).not.toBeNull();
      expect(Math.hypot(L.v1.x - v1.x, L.v1.y - v1.y, L.v1.z - v1.z)).toBeLessThan(1e-3);
      expect(Math.hypot(L.v2.x - v2.x, L.v2.y - v2.y, L.v2.z - v2.z)).toBeLessThan(1e-3);
    }
  });
});

describe('autopilot', () => {
  const T0 = 8.5e8;
  const parked = (sys: System) => {
    const m = sys.get('moon').def.elements!;
    return new Ship(sys.get('earth'), { a: 6.771e6, e: 0.0005, i: m.i, lan: m.lan, argp: 0, M0: 0, epoch: T0 }, T0);
  };
  /**
   * Parked at 400 km, just over the top of Earth's air (aero.ts, 393 km): a long
   * burn fixed in direction from there sags into it, so the autopilot steers
   * its departures instead (never thrusting down at Earth: ship.ts
   * ManeuverNode.steer, autopilot.ts airGuard; the owner lost a Packet in the
   * air, 2026-12-12). Before steering it climbed to 800 km first.
   */
  const steeredFrom = (sys: System) => {
    const ship = parked(sys);
    const plan = planLeg(ship, sys.get('mercury'), 'now');
    expect(plan.prelude, plan.message).toBeUndefined();
    expect(plan.nodes[0].steer, plan.message).toBe(true);
    return ship;
  };
  /** Fly a destination to the end the way the game does: plan a leg, arm it, repeat. */
  const fly = (ship: Ship, target: ReturnType<System['get']>, tLimit: number) => {
    const log: string[] = [];
    for (let leg = 0; leg < 8; leg++) {
      const plan = planLeg(ship, target);
      log.push(`${plan.status}: ${plan.message}`);
      if (plan.status !== 'planned') return { plan, log };
      ship.nodes = plan.nodes;
      ship.armed = true;
      while (ship.nodes.length && ship.t < tLimit && !ship.crashed) ship.advance(ship.t + 3600);
    }
    return { plan: null, log };
  };

  it('plans a Moon transfer whose predicted result is a low lunar orbit', () => {
    const sys = new System(SOL);
    const ship = parked(sys), moon = sys.get('moon');
    const plan = planLeg(ship, moon);
    expect(plan.status).toBe('planned');
    expect(plan.nodes).toHaveLength(2);
    const last = predictFrom(ship, plan.nodes, ship.accel).at(-1)!;
    expect(last.parent).toBe(moon);
    expect(last.el.e).toBeLessThan(0.1);
    expect(periapsis(last.el) / parkingRadius(moon)).toBeGreaterThan(0.9);
    expect(apoapsis(last.el) / parkingRadius(moon)).toBeLessThan(1.3);
  });

  it('flies to the Moon and ends in orbit around it', () => {
    const sys = new System(SOL);
    const ship = parked(sys), moon = sys.get('moon');
    const { plan, log } = fly(ship, moon, T0 + 20 * DAY);
    expect(plan?.status, log.join(' | ')).toBe('arrived');
    expect(ship.parent).toBe(moon);
    expect(ship.el.e).toBeLessThan(0.25);
    expect(periapsis(ship.el)).toBeGreaterThan(moon.def.radius);
  });

  it('flies to a station in Earth orbit and ends alongside it', () => {
    const sys = new System(SOL);
    const ship = parked(sys), dock = sys.get('highdock');
    const { plan, log } = fly(ship, dock, T0 + 5 * DAY);
    expect(plan?.status, log.join(' | ')).toBe('arrived');
    const d = vec3(), dv = vec3();
    stateAt(dock.def.elements!, dock.orbitMu, ship.t, d, dv);
    const gap = () => {
      stateAt(dock.def.elements!, dock.orbitMu, ship.t, d, dv);
      return Math.hypot(ship.r.x - d.x, ship.r.y - d.y, ship.r.z - d.z);
    };
    // The burns alone bring it to the berth 2 km behind the station, never to the station itself...
    expect(gap()).toBeLessThan(10e3);
    expect(gap()).toBeGreaterThan(1000);
    expect(Math.hypot(ship.v.x - dv.x, ship.v.y - dv.y, ship.v.z - dv.z)).toBeLessThan(6);
    // ...and holding station then keeps it there for good.
    ship.holdStation(dock, dock.def.radius + 2000);
    for (const days of [1, 30, 365]) {
      ship.advance(T0 + 5 * DAY + days * DAY);
      expect(gap(), `${days} d`).toBeLessThan(dock.def.radius + 2100);
      expect(gap(), `${days} d`).toBeGreaterThan(dock.def.radius + 1900);
    }
    expect(planLeg(ship, dock).status).toBe('arrived');
  });

  it('ends in the orbit asked for: a height, circular or elliptical', () => {
    const sys = new System(SOL);
    const moon = sys.get('moon'), earth = sys.get('earth');
    const flyTo = (ship: Ship, target: typeof moon, arrival: { altitude: number; apoapsis?: number; standoff?: number }) => {
      let last = '';
      for (let leg = 0; leg < 12; leg++) {
        const plan = planLeg(ship, target, 'now', arrival);
        last = `${plan.status}: ${plan.message}`;
        console.log(last);
        if (plan.status !== 'planned') break;
        ship.nodes = plan.nodes;
        ship.armed = true;
        while (ship.nodes.length && !ship.crashed) ship.advance(ship.t + 3600);
      }
      return last;
    };
    const ship = parked(sys);
    expect(flyTo(ship, moon, { altitude: 50e3, apoapsis: 3000e3 })).toMatch(/^arrived/);
    expect(ship.parent).toBe(moon);
    expect((periapsis(ship.el) - moon.def.radius) / 1e3).toBeCloseTo(50, -1);
    expect((apoapsis(ship.el) - moon.def.radius) / 1e3).toBeCloseTo(3000, -1.5);
    // Then home, to a high circular orbit.
    expect(flyTo(ship, earth, { altitude: 20000e3 })).toMatch(/^arrived/);
    expect(ship.parent).toBe(earth);
    expect((periapsis(ship.el) - earth.def.radius) / 1e3).toBeGreaterThan(19900);
    expect((apoapsis(ship.el) - earth.def.radius) / 1e3).toBeLessThan(20100);
    // And a chosen stand-off from a station.
    const dock = sys.get('highdock');
    expect(flyTo(ship, dock, { altitude: 0, standoff: 500 })).toMatch(/^arrived/);
    const d = vec3();
    stateAt(dock.def.elements!, dock.orbitMu, ship.t, d);
    const gap = Math.hypot(ship.r.x - d.x, ship.r.y - d.y, ship.r.z - d.z);
    expect(gap).toBeGreaterThan(200);
    expect(gap).toBeLessThan(3000);
  });

  it('reaches small and distant bodies: alongside Phobos, in orbit at Ceres, Vesta and Pluto', () => {
    const sys = new System(SOL);
    const run = (id: string, tLimit: number) => {
      const ship = parked(sys), target = sys.get(id);
      let last = '';
      for (let leg = 0; leg < 12; leg++) {
        const plan = planLeg(ship, target, 'now', target.soi > 0 ? { altitude: parkingRadius(target) - target.def.radius } : { standoff: 3000 });
        last = `${plan.status}: ${plan.message}`;
        console.log(id, last);
        if (plan.status !== 'planned') break;
        ship.nodes = plan.nodes;
        ship.armed = true;
        while (ship.nodes.length && !ship.crashed && ship.t < tLimit) ship.advance(ship.t + 3600);
      }
      return { ship, target, last };
    };
    // Phobos is too small to orbit: the ship stops 3 km off its surface, never inside it.
    const ph = run('phobos', T0 + 3 * 365 * DAY);
    expect(ph.target.soi).toBe(0);
    expect(ph.last).toMatch(/^arrived: Holding station/);
    const d = vec3();
    stateAt(ph.target.def.elements!, ph.target.orbitMu, ph.ship.t, d);
    const gap = Math.hypot(ph.ship.r.x - d.x, ph.ship.r.y - d.y, ph.ship.r.z - d.z);
    expect(gap).toBeGreaterThan(ph.target.def.radius + 1000);
    expect(gap).toBeLessThan(ph.target.def.radius + 12000);
    // Asked to circle instead, it loops round Phobos: never closer than asked, never more than about twice as far.
    const loop = ph.target.def.radius + 10e3;
    ph.ship.holdStation(ph.target, loop, true);
    let near = Infinity, far = 0;
    for (let k = 0; k < 400; k++) {
      ph.ship.advance(ph.ship.t + 120);
      stateAt(ph.target.def.elements!, ph.target.orbitMu, ph.ship.t, d);
      const g = Math.hypot(ph.ship.r.x - d.x, ph.ship.r.y - d.y, ph.ship.r.z - d.z);
      near = Math.min(near, g);
      far = Math.max(far, g);
    }
    expect(near).toBeGreaterThan(0.95 * loop);
    expect(near).toBeLessThan(1.05 * loop);
    expect(far).toBeGreaterThan(1.9 * loop);
    expect(far).toBeLessThan(2.1 * loop);
    expect(sys.get('deimos').soi).toBe(0);
    expect(sys.get('io').soi).toBeGreaterThan(0);
    expect(sys.get('enceladus').soi).toBeGreaterThan(0);
    for (const [id, yearsAllowed] of [['ceres', 6], ['vesta', 6], ['pluto', 80], ['io', 12], ['enceladus', 25]] as const) {
      const r = run(id, T0 + yearsAllowed * 365 * DAY);
      expect(r.last, id).toMatch(/^arrived: In orbit/);
      expect(r.ship.parent, id).toBe(r.target);
      expect(r.ship.crashed, id).toBe(false);
    }
  });

  it('holds station at Mars Roads after a fast run, and rounds off planetary orbits', () => {
    const sys = new System(SOL);
    // Four days on from T0: with the real sky, Fast from T0 itself ends on a last leg through Mars's air, which the planner refuses.
    const ship = parked(sys), roads = sys.get('marsroads'), mars = sys.get('mars');
    ship.advance(T0 + 4 * DAY);
    let last = '';
    for (let leg = 0; leg < 10; leg++) {
      const plan = planLeg(ship, roads, 'fast');
      last = `${plan.status}: ${plan.message}`;
      console.log(last);
      if (plan.status !== 'planned') break;
      ship.nodes = plan.nodes;
      ship.armed = true;
      while (ship.nodes.length && !ship.crashed) ship.advance(ship.t + 3600);
    }
    expect(last).toMatch(/^arrived: Holding station/);
    expect(ship.parent).toBe(mars);
    ship.holdStation(roads);
    const out = fly(ship, mars, ship.t + 5 * DAY);
    expect(out.plan?.status).toBe('arrived');
    expect(ship.el.e).toBeLessThan(0.02);
  });

  it('flies to Mars and ends in orbit around it', () => {
    const sys = new System(SOL);
    const ship = parked(sys), mars = sys.get('mars');
    const { plan, log } = fly(ship, mars, T0 + 3 * 365 * DAY);
    expect(plan?.status, log.join(' | ')).toBe('arrived');
    expect(ship.parent).toBe(mars);
    expect(ship.el.e).toBeLessThan(0.25);
  });

  it('finds a course to every planet, leaving now or waiting for the cheapest window', () => {
    const sys = new System(SOL);
    const ship = steeredFrom(sys);
    for (const id of ['mercury', 'venus', 'mars', 'jupiter', 'saturn']) {
      for (const mode of ['now', 'cheapest'] as const) {
        let from = ship, plan = planLeg(ship, sys.get(id), mode);
        if (plan.prelude) {
          // Climbing first was the cheaper all told (airGuard prices both): climb, then the transfer.
          from = parked(sys);
          from.nodes = plan.nodes;
          from.armed = true;
          while (from.nodes.length || from.burn) from.advance(from.t + (from.burn ? 5 : 600));
          plan = planLeg(from, sys.get(id), mode);
        }
        expect(plan.status, `${id} ${mode}: ${plan.message}`).toBe('planned');
        const last = predictFrom(from, plan.nodes, from.accel).at(-1)!;
        expect(last.parent, `${id} ${mode}`).toBe(sys.get(id));
        // Captured. A long braking burn (20 minutes at Mercury) leaves a lopsided
        // orbit, which the autopilot rounds off with a further burn in flight.
        expect(last.el.e, `${id} ${mode}`).toBeLessThan(0.6);
      }
    }
  });

  it('plans and flies fast torch transfers that end in orbit at the destination', () => {
    const sys = new System(SOL);
    for (const id of ['mars', 'moon', 'jupiter', 'venus']) {
      const ship = steeredFrom(sys), dest = sys.get(id);
      let plan = planLeg(ship, dest, 'fast');
      if (plan.prelude) {
        // No start round the orbit whose torch burn keeps out of the air (the Moon's): she climbs first.
        ship.nodes = plan.nodes;
        ship.armed = true;
        while (ship.nodes.length || ship.burn) ship.advance(ship.t + (ship.burn ? 5 : 600));
        plan = planLeg(ship, dest, 'fast');
      }
      expect(plan.status, `${id}: ${plan.message}`).toBe('planned');
      expect(plan.message, id).toMatch(/^Fast to/);
      const tArrive = plan.nodes[1].t + Math.hypot(plan.nodes[1].inertial!.x, plan.nodes[1].inertial!.y, plan.nodes[1].inertial!.z) / ship.accel;
      ship.nodes = plan.nodes;
      ship.armed = true;
      // Step like the game does at high warp: uneven frames.
      for (let k = 0; ship.t < tArrive + 600 && k < 1e6; k++) ship.advance(ship.t + 500 + (k % 7) * 311);
      expect(ship.nodes, id).toHaveLength(0);
      expect(ship.parent, id).toBe(dest);
      expect(ship.el.e, id).toBeLessThan(0.1);
      expect(planLeg(ship, dest, 'fast').status, id).toBe('arrived');
      console.log(id, plan.message, 'e', ship.el.e.toFixed(4), 'fuel', (ship.propellant * 100).toFixed(1) + '%');
    }
  });

  it('falls back to an economy transfer when the tanks cannot pay for a fast one', () => {
    const sys = new System(SOL);
    const ship = parked(sys);
    ship.dvSpent = ship.dvCapacity - 20e3; // 20 km/s left
    const plan = planLeg(ship, sys.get('mars'), 'fast');
    expect(plan.status).toBe('planned');
    expect(plan.message).toMatch(/needs .* Economy instead/);
    expect(plan.nodes[0].inertial).toBeUndefined();
  });

  it('flies on from Earth orbit to a station around the Moon, then home again', () => {
    const sys = new System(SOL);
    const ship = parked(sys);
    const out = fly(ship, sys.get('tranquil'), T0 + 20 * DAY);
    expect(out.plan?.status, out.log.join(' | ')).toBe('arrived');
    expect(ship.parent).toBe(sys.get('moon'));
    const home = fly(ship, sys.get('earth'), ship.t + 30 * DAY);
    expect(home.plan?.status, home.log.join(' | ')).toBe('arrived');
    expect(ship.parent).toBe(sys.get('earth'));
    expect(periapsis(ship.el)).toBeGreaterThan(sys.get('earth').def.radius);
  });
});
