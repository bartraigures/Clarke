import { describe, expect, it } from 'vitest';
import { apoapsis, elementsFromState, periapsis, stateAt, vec3 } from './kepler';
import { BoulderCatalogue, spinRefusal } from './boulderfield';
import { DELIVER } from './capture';
import { GRAPPLE, polePoint, rockMass } from './grapple';
import { generatedGround } from './landings';
import { PairPilot, planPair, pairRefusal } from './pairpilot';
import { Ship } from './ship';
import { SHIP_CLASSES, applyClassLoad, fitClass } from './shipclass';
import { SOL } from './sol';
import { SurfacePilot } from './surfacepilot';
import { System, type Body } from './system';

const T0 = 3.1e8;
const HOY = SHIP_CLASSES.hoy;
const cat = new BoulderCatalogue(SOL);

/** A Hoy clamped at the pole of the boulder near 1,000 t trailing Bennu (one she can hold against its spin). */
function clamped(): { sys: System; ship: Ship; rock: Body } {
  const ok = cat.all.filter((fb) => fb.field === 'bennu' && !spinRefusal(fb.def, HOY.rcsAccel, HOY.noseTip + GRAPPLE.reach));
  const fb = ok.reduce((a, b) => (Math.abs(Math.log(b.boulder.mass / 1e6)) < Math.abs(Math.log(a.boulder.mass / 1e6)) ? b : a));
  const sys = new System(SOL);
  const [rock] = sys.add([{ ...fb.def, elements: { ...fb.def.elements! } }]);
  sys.update(T0);
  const sun = sys.get('sun');
  const r = vec3(), v = vec3();
  stateAt(rock.def.elements!, rock.orbitMu, T0, r, v);
  r.x += 300; r.y += 500; r.z += 700;
  const ship = new Ship(sun, elementsFromState(r, v, sun.def.mu, T0), T0);
  fitClass(ship, HOY);
  const g = generatedGround(rock.def)!;
  ship.groundOf = (b: Body) => (b === rock ? g : null);
  ship.grapple = GRAPPLE;
  ship.changeFrame(rock);
  const at = polePoint(rock, g, 1);
  const p = SurfacePilot.clamp(ship, rock, { lat: at.lat, lon: at.lon }, 'axis');
  while (!p.done && !ship.crashed && ship.t < T0 + 12 * 3600) p.flyTo(ship.t + 60);
  expect(ship.landed?.clamped).toBe(true);
  applyClassLoad(ship, HOY, GRAPPLE.mass, rockMass(rock));
  return { sys, ship, rock };
}

/** The same rock made heavier (kg), and the pair's figures with it. */
function heavier(ship: Ship, rock: Body, kg: number): void {
  (rock.def as { mu: number }).mu *= kg / rockMass(rock);
  applyClassLoad(ship, HOY, GRAPPLE.mass, rockMass(rock));
}

/** Fly the pilot on in steps of `chunk` seconds of game time (a warp's frame), to the end. */
function fly(pilot: PairPilot, chunk: number): void {
  const ship = pilot.ship, end = ship.t + 4 * 365 * 86400;
  while (!pilot.done && ship.t < end) pilot.flyTo(ship.t + chunk);
}

/** Gap to the station and speed against it, now. */
function against(ship: Ship, st: Body): { gap: number; speed: number } {
  const o = ship.flightOrbit();
  const r = vec3(), v = vec3(), g = vec3(), gv = vec3();
  stateAt(o.el, o.parent.def.mu, ship.t, r, v);
  stateAt(st.def.elements!, st.orbitMu, ship.t, g, gv);
  expect(o.parent).toBe(st.parent);
  return { gap: Math.hypot(r.x - g.x, r.y - g.y, r.z - g.z), speed: Math.hypot(v.x - gv.x, v.y - gv.y, v.z - gv.z) };
}

describe('autopilot for a clamped pair (sim/pairpilot.ts)', () => {
  it('the boulder is a fair test: about 1,000 t, and the Hoy is clamped to it', () => {
    const { rock, ship } = clamped();
    expect(rockMass(rock)).toBeGreaterThan(5e5);
    expect(rockMass(rock)).toBeLessThan(2e6);
    expect(pairRefusal(ship)).toBeNull();
  });

  it('a dry run to each station gives the days, delta-v and tanks, and fits the tanks', () => {
    for (const id of ['tranquil', 'highdock', 'marsroads']) {
      const { sys, ship } = clamped();
      const plan = planPair(ship, sys.get(id));
      expect(plan.ok, plan.reason).toBe(true);
      expect(plan.days).toBeGreaterThan(300);
      expect(plan.tanksUsed).toBeGreaterThan(0.1);
      expect(plan.tanksAfter).toBeGreaterThan(0.3);
      expect(plan.firing).toBeLessThan(ship.dvLeft);
      expect(plan.summary).toMatch(/days, [\d.]+ km\/s in \d+ pushes, \d+% of the tanks/);
      // Nothing happened to the real pair.
      expect(ship.t).toBe(plan.arrive - plan.days * 86400);
    }
  });

  // Ten-minute frames, then day-long ones (a high warp): the same trip, near enough.
  const delivered: number[] = [];
  for (const chunk of [600, 86400]) {
    it(`delivers a 1,000 t Bennu boulder to Port Tranquil, within delivery range and speed, as planned (frames of ${chunk} s)`, () => {
      const { sys, ship } = clamped();
      const st = sys.get('tranquil');
      const pilot = new PairPilot(ship, st, { mode: 'now' });
      const planned = pilot.plan.tanksAfter;
      fly(pilot, chunk);
      expect(pilot.failed).toBe('');
      expect(pilot.status).toMatch(/^Alongside Port Tranquil/);
      expect(ship.landed?.clamped).toBe(true);
      const at = against(ship, st);
      expect(at.gap).toBeLessThan(DELIVER.range);
      expect(at.speed).toBeLessThan(DELIVER.speed);
      // Within the tank budget the plan gave (a little more for the real windows and grips).
      expect(ship.propellant).toBeGreaterThan(planned - 0.05);
      delivered.push(ship.propellant);
      if (delivered.length === 2) expect(Math.abs(delivered[0] - delivered[1])).toBeLessThan(0.03);
    });
  }

  it('parks the pair in a 20,000 km orbit round the Earth', () => {
    const { sys, ship } = clamped();
    const earth = sys.get('earth');
    const pilot = new PairPilot(ship, earth, { mode: 'now', arrival: { altitude: 20000e3 } });
    fly(pilot, 3600);
    expect(pilot.failed).toBe('');
    const o = ship.flightOrbit();
    expect(o.parent).toBe(earth);
    const R = earth.def.radius;
    expect(Math.abs(periapsis(o.el) - R - 20000e3)).toBeLessThan(1000e3);
    expect(Math.abs(apoapsis(o.el) - R - 20000e3)).toBeLessThan(1000e3);
  });

  it('refuses with reasons and figures: not enough propellant', () => {
    const { sys, ship } = clamped();
    ship.dvSpent = ship.dvCapacity - 3000;
    const plan = planPair(ship, sys.get('highdock'));
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/^Not enough propellant: .* needs [\d.]+ km\/s of firing; the tanks hold [\d.]+ km\/s/);
    expect(() => new PairPilot(ship, sys.get('highdock'))).toThrow(/Not enough propellant/);
  });

  it('refuses with reasons and figures: a rock too massive to push', () => {
    const { ship, rock } = clamped();
    heavier(ship, rock, 7.3e10); // Bennu itself
    expect(pairRefusal(ship)).toMatch(/too massive for her: 73,000,000 t gets .* m\/s² along the way \(\d+ days a km\/s\)/);
  });

  it('refuses with reasons and figures: thrust too low to be caught by a planet', () => {
    const { sys, ship, rock } = clamped();
    // A heavier rock: under a millimetre a second squared along the way, still a km/s a month; and tanks far
    // larger than a Hoy's (with hers, 30 m/s: the propellant runs short long before the thrust does).
    heavier(ship, rock, 1.2e9);
    ship.dvCapacity = 50e3;
    expect(pairRefusal(ship)).toBeNull();
    const plan = planPair(ship, sys.get('highdock'));
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/^The pair pushes too weakly to be caught by Earth: it needs [\d.]+ km\/s at closest approach, [\d.]+ h of pushing, where it passes in about [\d.]+ h/);
  });

  it('warns, but allows, parking at a station that will not buy the rock', () => {
    const { sys, ship } = clamped();
    const plan = planPair(ship, sys.get('highdock'), { buyerNote: (st) => `${st.def.name} has no yard or refinery` });
    expect(plan.ok).toBe(true);
    expect(plan.warnings).toEqual(['High Dock has no yard or refinery: she may park the rock there, but not sell it']);
  });

  it('refuses a star, the rock itself, and a free ship', () => {
    const { sys, ship, rock } = clamped();
    expect(planPair(ship, sys.get('sun')).reason).toMatch(/Choose a world or a station/);
    expect(planPair(ship, rock).reason).toMatch(/Already clamped/);
    ship.release();
    expect(planPair(ship, sys.get('highdock')).reason).toBe('Not clamped to a rock');
  });
});
