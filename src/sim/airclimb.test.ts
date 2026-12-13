// The climb to orbit through generated worlds' air (the owner's report: the
// Lighter's climb gave up about 900 m up on an exoplanet, half her tanks
// left). Four causes, each fixed generically and pinned here on real
// catalogue worlds:
//  - a white dwarf's planets: the heat model took the star's light from its
//    mass on the main sequence (about 500 times too bright), so the heat store
//    filled within seconds of lift-off and held the drive to nothing;
//  - thick, heavy air: a gravity turn begun while slow falls over (dragBound:
//    straight up until the air thins);
//  - the hand-over to the burn in air still too thick to hold her: the
//    throttle was cut while the nose swung, and unlit she swung tail first;
//  - tanks too small for the world's air: now found by flying the climb ahead
//    (climbAhead) and refused before lift-off with the figures.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { SHIP_CLASSES, applyClassLoad, fitClass } from './shipclass';
import { SurfacePilot, climbAhead } from './surfacepilot';
import { generatedGround } from './landings';
import { AIR_RULES, airOf } from './aero';
import { UPRIGHT } from './surface';
import { buildStarSystem, estimateStar } from './starsystem';
import { sunlightAt } from './heat';
import { dragBound } from './entry';
import type { Catalogue } from './stars';

const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
cat.stars.forEach((s, i) => (s.index = i));
const T0 = 5e8;
const report = (line: string) => (globalThis as { process?: { stdout?: { write(s: string): void } } }).process?.stdout?.write(`${line}\n`);

/** A generated world (catalogue star index, body id), its system on the clock at T0. */
function world(star: number, id: string): { sys: System; body: Body } {
  const defs = buildStarSystem(cat, cat.stars[star]);
  const sys = new System(SOL);
  sys.add(defs);
  sys.update(T0);
  return { sys, body: sys.get(id) };
}

/** The Lighter standing on the world's ground at (10, 30), laden `tonnes`, her tanks `fill` full (by mass). */
function standing(body: Body, tonnes = 0, fill = 1): Ship {
  const ground = generatedGround(body.def)!;
  const ship = new Ship(body, { a: body.def.radius * 1.5, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
  fitClass(ship, SHIP_CLASSES.lighter);
  applyClassLoad(ship, SHIP_CLASSES.lighter, tonnes);
  ship.groundOf = (b) => (b === body ? ground : null);
  ship.dvSpent = 0;
  if (fill < 1) {
    let lo = 0, hi = ship.dvCapacity;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; ship.dvSpent = m; if (ship.propellant > fill) lo = m; else hi = m; }
  }
  ship.gear = true;
  ship.land({ body: body.def.id, lat: 10, lon: 30, groundRadius: ground(10, 30), height: ship.gearNow.foot, q: UPRIGHT });
  return ship;
}

/** Fly the climb in steps of `step` s (the game's frames: a sixth of a second at x10, 1.67 s at x100, 10 s at x1000). */
function climb(ship: Ship, body: Body, step: number) {
  const dv0 = ship.dvLeft, t0 = ship.t, R = body.def.radius;
  const p = SurfacePilot.ascend(ship, body);
  let top = 0, low = Infinity, lowAfter = false, minMain = 1;
  while (!p.done && ship.t - t0 < 3 * 3600) {
    p.flyTo(ship.t + step);
    const h = Math.hypot(ship.r.x, ship.r.y, ship.r.z) - R;
    top = Math.max(top, h);
    // Once a kilometre up, she never comes back down below it.
    if (top > 1000) { lowAfter = true; low = Math.min(low, h); }
    if ((ship.airNow?.q ?? 0) > AIR_RULES.holdQ && !ship.landed) minMain = Math.min(minMain, ship.controls.main);
  }
  return { p, used: dv0 - ship.dvLeft, top, low: lowAfter ? low : 0, minMain };
}

const pe = (ship: Ship, body: Body) => {
  const el = ship.el;
  return el.a * (1 - el.e) - body.def.radius;
};

describe('a white dwarf\'s planets: the heat its ships take from it', () => {
  it('comes from the star\'s own light, not a main-sequence star\'s of its mass', () => {
    const star = cat.stars[10698]; // GJ 1087, a white dwarf (DAP9)
    expect(star.sp).toMatch(/^D/);
    const { body } = world(10698, 's10698-p2');
    const sun = sunlightAt(body, { x: body.def.radius, y: 0, z: 0 }, T0);
    expect(sun.L).toBeCloseTo(estimateStar(star).lum, 9);
    expect(sun.L).toBeLessThan(0.01); // the mass rule gave 0.17 Suns
    // Sol's Sun as before.
    const sol = new System(SOL);
    sol.update(T0);
    expect(sunlightAt(sol.get('earth'), { x: 7e6, y: 0, z: 0 }, T0).L).toBeCloseTo(1, 6);
  });

  it('lifting off one under full thrust, her drive is never held back by the heat', () => {
    const { body } = world(10698, 's10698-p2');
    const ship = standing(body);
    ship.controls.main = 1;
    ship.liftOffNow();
    const t0 = ship.t;
    while (ship.t - t0 < 60 && !ship.crashed) {
      ship.advance(ship.t + 0.5);
      expect(ship.heatThrottle).toBe(1);
    }
    expect(Math.hypot(ship.r.x, ship.r.y, ship.r.z) - body.def.radius).toBeGreaterThan(1500);
  }, 120000);

  it('no orbit round it lies inside its sphere of influence: the climb is refused before lift-off, saying why', () => {
    const { body } = world(10698, 's10698-p2');
    const ship = standing(body);
    expect(() => SurfacePilot.ascend(ship, body)).toThrow(/No orbit round GJ 1087 c to climb to/);
    expect(ship.landed).toBeTruthy();
  });
});

describe('the Lighter\'s climb through thick air on generated worlds', () => {
  // Each was lost before: [star, world, what happened].
  const cases: [number, string, string][] = [
    [11885, 's11885-p1', '1.05 g, 3.1 kg/m^3: the gravity turn fell over 7 km up'],
    [9129, 's9129-p3', '0.97 g, 9.1 kg/m^3: the gravity turn fell over 5 km up'],
    [11885, 's11885-p2', '1.01 g, Earth-like air, a slow turner: unlit at the hand-over to the burn 10 km up, she swung tail first and fell'],
  ];
  for (const [star, id, was] of cases) {
    for (const step of [1 / 6, 1.67, 10]) {
      it(`${id} (${was}): up to orbit, at ${step.toFixed(2)} s steps`, () => {
        const { body } = world(star, id);
        const ship = standing(body);
        const f = climb(ship, body, step);
        report(`${id} climb at ${step.toFixed(2)} s: ${f.used.toFixed(0)} m/s used, ${ship.dvLeft.toFixed(0)} left, peak ${(f.top / 1e3).toFixed(0)} km`);
        expect(f.p.failed).toBe('');
        expect(ship.crashed).toBe(false);
        expect(f.p.done).toBe(true);
        expect(pe(ship, body)).toBeGreaterThan(airOf(body.def)!.top);
        // Never back down once a kilometre up; the drive never cut in air too thick to hold her.
        expect(f.low).toBeGreaterThan(900);
        expect(f.minMain).toBeGreaterThan(0);
      }, 240000);
    }
  }

  it('a world whose air is drag-bound for her is climbed straight up at first; Earth\'s is not', () => {
    const { body } = world(9129, 's9129-p3');
    const ship = standing(body);
    const k = ship.aero.noseSub / (2 * ship.airMass);
    const plan = { body, normal: { x: 0, y: 0, z: 1 }, radius: 0, groundRadius: 0, rise: 400, kick: 0, gMax: 3.6, drag: k };
    const g = body.def.mu / body.def.radius ** 2;
    expect(dragBound(plan, 0, g)).toBe(true);
    const sol = new System(SOL);
    const earth = sol.get('earth');
    expect(dragBound({ ...plan, body: earth }, 0, 9.81)).toBe(false);
  });

  it('when her tanks cannot do it, says so before lift-off with the figures flown ahead, and she stays on the ground', () => {
    const { body } = world(9129, 's9129-p3');
    const ship = standing(body, 0, 0.6);
    const full = climbAhead(ship, body, undefined, true);
    expect(full.ok).toBe(true);
    expect(() => SurfacePilot.ascend(ship, body)).toThrow(/Not enough propellant to reach orbit: the climb through .* takes about [\d.]+ km\/s, she has [\d.]+ km\/s/);
    expect(ship.landed).toBeTruthy();
    expect(ship.dvSpent).toBeGreaterThan(0);
  }, 240000);

  it('flown ahead on a copy, the climb leaves her untouched', () => {
    const { body } = world(11885, 's11885-p1');
    const ship = standing(body);
    const before = JSON.stringify(ship.snapshot());
    const a = climbAhead(ship, body);
    expect(a.ok).toBe(true);
    expect(JSON.stringify(ship.snapshot())).toBe(before);
  }, 240000);

  it('let go part way up through thick air, she is handed back with the drive still lit', () => {
    const { body } = world(9129, 's9129-p3');
    const ship = standing(body);
    const p = SurfacePilot.ascend(ship, body);
    const t0 = ship.t;
    while (ship.t - t0 < 30) p.flyTo(ship.t + 0.5);
    expect((ship.airNow?.q ?? 0)).toBeGreaterThan(AIR_RULES.holdQ);
    expect(p.drivingUp()).toBe(true);
    p.letGo();
    expect(ship.controls.main).toBeGreaterThan(0);
    // Hand-flown on at that throttle, she keeps climbing rather than swinging tail first.
    const h0 = Math.hypot(ship.r.x, ship.r.y, ship.r.z);
    ship.advance(ship.t + 10);
    expect(ship.airNow?.swung).toBe(false);
    expect(Math.hypot(ship.r.x, ship.r.y, ship.r.z)).toBeGreaterThan(h0);
  }, 120000);
});

describe('the laden Lighter on a world her tanks cannot climb from at all', () => {
  it('is refused before lift-off: even full, the climb would run her dry, and how far up', () => {
    const { body } = world(9129, 's9129-p3');
    const ship = standing(body, 20);
    expect(() => SurfacePilot.ascend(ship, body)).toThrow(/even on full tanks: flown ahead, the climb through .* runs her dry [\d.]+ km up \(she holds [\d.]+ km\/s, laden 20 t/);
    expect(ship.landed).toBeTruthy();
  }, 240000);
});
