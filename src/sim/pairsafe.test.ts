// A clamped ship-and-rock pair against the worlds it goes round (the owner's
// browser run, 2026-12-13): a Packet clamped to a 541 t piece of A-ring ice at
// Saturn, sent Fast to Earth, was left by its autopilot on a Saturn orbit with
// periapsis 2,152 km from the centre (60,268 km radius), passed it several
// times without harm, and the autopilot vanished without a word.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { airTopRadius } from './aero';
import { elementsFromState, periapsis, timeAtRadius, vec3, type Vec3 } from './kepler';
import { GRAPPLE, moveRock, polePoint, rockMass } from './grapple';
import { generatedGround } from './landings';
import { PairPilot, pairFloor, planPair } from './pairpilot';
import { ringBasis } from './ringfield';
import { ringsFromFile, type RingFile } from './rings';
import { registerRings, ringHazard } from './ringsafe';
import { Ship, predict } from './ship';
import { SHIP_CLASSES, applyClassLoad, fitClass } from './shipclass';
import { SOL, type BodyDef } from './sol';
import { bodyFrame, fixedDir, fromFixedAxes } from './surface';
import { SurfacePilot } from './surfacepilot';
import { System, type Body } from './system';

registerRings('saturn', ringsFromFile(JSON.parse(readFileSync('public/data/rings_saturn.json', 'utf8')) as RingFile));

const PACKET = SHIP_CLASSES.packet;
/** Porous ring ice, kg/m3 (ringpieces.ts ICE_DENSITY). */
const ICE = 500;
/** About the owner's game date (December 2026), a month on: the Fast plan from here is about the owner's 1,151 days. */
const T0 = 850369708 + 30 * 86400;

/** A Packet clamped at the pole of a `tonnes` ring-ice piece on a circular A-ring orbit at `km` round Saturn (as ringpieces.ts makes them). */
function ringPair(km = 130000, tonnes = 541): { sys: System; ship: Ship; rock: Body; sat: Body } {
  const sys = new System(SOL);
  sys.update(T0);
  const sat = sys.get('saturn');
  const B = ringBasis(sat.def);
  const toSys = (a: Vec3) => vec3(a.x * B.x.x + a.y * B.y.x + a.z * B.z.x, a.x * B.x.y + a.y * B.y.y + a.z * B.z.y, a.x * B.x.z + a.y * B.y.z + a.z * B.z.z);
  const rho = km * 1e3, lam = 0.4, vc = Math.sqrt(sat.def.mu / rho);
  const m = tonnes * 1000, s = Math.cbrt(m / ICE / ((4 / 3) * Math.PI));
  const def: BodyDef = {
    id: 'rp:test', name: `Ring ice ${(2 * s).toFixed(1)} m`, kind: 'asteroid', parent: 'saturn', mu: 6.674e-11 * m, radius: s, color: 0xe9e3d6, rock: 'I',
    elements: elementsFromState(toSys(vec3(rho * Math.cos(lam), rho * Math.sin(lam), 0)), toSys(vec3(-vc * Math.sin(lam), vc * Math.cos(lam), 0)), sat.def.mu, T0),
    tilt: sat.def.tilt ?? 0, node: sat.def.node ?? 0, dayHours: (2 * Math.PI * Math.sqrt(rho ** 3 / sat.def.mu)) / 3600, spin0: 30, frame: 2000,
  };
  const [rock] = sys.add([def]);
  sys.update(T0);
  const u = fromFixedAxes(bodyFrame(rock, T0), fixedDir(60, 0));
  const ship = new Ship(rock, elementsFromState(vec3(u.x * 1500, u.y * 1500, u.z * 1500), vec3(0, 0, 0.001), rock.def.mu, T0), T0);
  fitClass(ship, PACKET);
  const g = generatedGround(rock.def)!;
  ship.groundOf = (b: Body) => (b === rock ? g : null);
  ship.grapple = GRAPPLE;
  const at = polePoint(rock, g, 1);
  const p = SurfacePilot.clamp(ship, rock, { lat: at.lat, lon: at.lon }, 'axis');
  while (!p.done && !ship.crashed && ship.t < T0 + 24 * 3600) p.flyTo(ship.t + 120);
  expect(ship.landed?.clamped).toBe(true);
  applyClassLoad(ship, PACKET, GRAPPLE.mass, rockMass(rock));
  return { sys, ship, rock, sat };
}

/**
 * Put the clamped pair (the rock's orbit) on the owner's orbit: a = 81,242 km,
 * e = 0.9735 in the ring plane, at radius `km` on the way out (or in).
 */
function deadly(ship: Ship, rock: Body, sat: Body, km: number, outbound = true): void {
  const mu = sat.def.mu, a = 81242e3, e = 0.9735, r = km * 1e3;
  const B = ringBasis(sat.def);
  const toSys = (q: Vec3) => vec3(q.x * B.x.x + q.y * B.y.x + q.z * B.z.x, q.x * B.x.y + q.y * B.y.y + q.z * B.z.y, q.x * B.x.z + q.y * B.y.z + q.z * B.z.z);
  const p = a * (1 - e * e), nu = Math.acos((p / r - 1) / e) * (outbound ? 1 : -1);
  const vr = Math.sqrt(mu / p) * e * Math.sin(nu), vt = Math.sqrt(mu / p) * (1 + e * Math.cos(nu));
  const el = elementsFromState(toSys(vec3(r, 0, 0)), toSys(vec3(vr, vt, 0)), mu, ship.t);
  moveRock(rock, el);
  ship.advance(ship.t); // (the pair takes up the rock's rails)
}

describe('a clamped pair meets the worlds it goes round', () => {
  for (const frame of [600, 86400]) {
    it(`on rails, is lost where its path meets Saturn's air, at any frame size (frames of ${frame} s), and the path drawn ends there`, () => {
      const { ship, rock, sat } = ringPair();
      deadly(ship, rock, sat, 150000);
      const el = ship.flightOrbit().el;
      expect(periapsis(el)).toBeLessThan(sat.def.radius);
      // Where it should end: the air top, on the way in (a pair has no flight through air).
      const tTop = timeAtRadius(el, sat.def.mu, airTopRadius(sat.def), ship.t, true)!;
      expect(tTop).toBeGreaterThan(ship.t);
      const drawn = predict(ship);
      expect(drawn[drawn.length - 1].end).toBe('impact');
      expect(Math.abs(drawn[drawn.length - 1].t1 - tTop)).toBeLessThan(1);
      const t0 = ship.t;
      while (!ship.crashed && ship.t < t0 + 3 * 86400) ship.advance(ship.t + frame);
      expect(ship.crashed).toBe(true);
      expect(ship.pairLost).toMatchObject({ rock: rock.def.id, body: 'saturn', how: 'air' });
      expect(Math.abs(ship.pairLost!.t - tTop)).toBeLessThan(1);
      expect(ship.wreckedOn).toMatch(/^broke up in the air of Saturn, clamped to Ring ice/);
      // No longer clamped: a wreck round Saturn, where the pair met the air.
      expect(ship.landed).toBeNull();
      expect(ship.parent).toBe(sat);
      expect(Math.abs(Math.hypot(ship.r.x, ship.r.y, ship.r.z) - airTopRadius(sat.def))).toBeLessThan(100);
    });
  }

  it('pushed into a world, is lost there too (the push is no way through)', () => {
    const { ship, rock, sat } = ringPair();
    deadly(ship, rock, sat, 150000, false);
    // A push along her axis (out of the ring plane, harmless in itself), flown while the pair falls in.
    const rep = ship.pushReport()!;
    ship.nodes = [{ t: ship.t + 60, prograde: 0, normal: 0, radial: 0, inertial: vec3(rep.axis.x * 50, rep.axis.y * 50, rep.axis.z * 50), push: true }];
    ship.armed = true;
    const t0 = ship.t;
    while (!ship.crashed && ship.t < t0 + 86400) ship.advance(ship.t + 600);
    expect(ship.crashed).toBe(true);
    expect(ship.pairLost?.body).toBe('saturn');
  });
});

describe('the pair autopilot keeps clear of worlds', () => {
  it('Fast to Earth from the A ring: never into Saturn, and into the 2,000 km orbit asked at Earth', () => {
    const { sys, ship, sat } = ringPair();
    // Her drive a half again as strong as at full load (lighter tanks or hold): at 2.2 m/s2 with the rock the
    // planner finds no transfer from here ("Could not converge"); the owner's Packet found one of 1,151 days.
    ship.accel *= 1.5;
    const earth = sys.get('earth');
    const pilot = new PairPilot(ship, earth, { mode: 'fast', arrival: { altitude: 2000e3 } });
    expect(pilot.plan.ok, pilot.plan.reason).toBe(true);
    // No push of the plan leaves a pair in Saturn's sphere with its low point below Saturn's floor.
    const end = ship.t + 6 * 365 * 86400;
    let lowest = Infinity;
    while (!pilot.done && ship.t < end) {
      pilot.flyTo(ship.t + 3600);
      const o = ship.flightOrbit();
      if (o.parent === sat && ship.landed?.clamped && !ship.burn) lowest = Math.min(lowest, periapsis(o.el));
    }
    expect(pilot.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(lowest).toBeGreaterThan(pairFloor(sat.def));
    const o = ship.flightOrbit();
    expect(o.parent).toBe(earth);
    const R = earth.def.radius;
    expect(Math.abs(periapsis(o.el) - R - 2000e3)).toBeLessThan(300e3);
    // As planned, near enough (the plan is flown again from the real pushes).
    expect(Math.abs((ship.t - pilot.plan.arrive) / 86400)).toBeLessThan(60);
  }, 120000);

  it('from a path into Saturn, plans first a push that keeps the pair clear, flies it, and goes on', () => {
    const { sys, ship, rock, sat } = ringPair();
    ship.accel *= 1.5;
    deadly(ship, rock, sat, 70000);
    const earth = sys.get('earth');
    const plan = planPair(ship, earth, { mode: 'fast', arrival: { altitude: 2000e3 } });
    expect(plan.ok, plan.reason).toBe(true);
    expect(plan.burns[0].label).toMatch(/^keeping clear of Saturn \(its path was into Saturn in [\d.]+ h\): low point up to [\d,]+ km from its centre, outside its rings/);
    const pilot = new PairPilot(ship, earth, { mode: 'fast', arrival: { altitude: 2000e3 } }, plan);
    const t0 = ship.t;
    while (!pilot.done && pilot.pushes < 1 && ship.t < t0 + 86400) pilot.flyTo(ship.t + 600);
    // The push made (as a real push, from a new grip): the low point is outside the rings now.
    expect(pilot.failed).toBe('');
    expect(pilot.pushes).toBe(1);
    // (The rock's orbit: she may be changing grip already, off it for an hour.)
    expect(rock.parent).toBe(sat);
    expect(periapsis(rock.def.elements!)).toBeGreaterThan(ringHazard(sat.def)!.clear);
    // And on: three days later, well past the periapsis it would have struck at, the pair is on its way.
    while (!pilot.done && ship.t < t0 + 3 * 86400) pilot.flyTo(ship.t + 600);
    expect(pilot.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(ship.landed?.clamped).toBe(true);
  }, 60000);

  it('says what to do when no push can keep the pair clear in time (and the pilot stops with that message)', () => {
    const { sys, ship, rock, sat } = ringPair();
    // Falling in, an hour or so from Saturn's air.
    deadly(ship, rock, sat, 75000, false);
    const earth = sys.get('earth');
    const plan = planPair(ship, earth, { mode: 'now' });
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/is on a path into Saturn in \d+ min, and no push the pair can make in time keeps it clear\. Let go \(u\)/);
    expect(() => new PairPilot(ship, earth, { mode: 'now' })).toThrow(/no push the pair can make in time/);
  });

  it('an autopilot that stops leaves why: failed and status, in its state', () => {
    const { sys, ship, rock, sat } = ringPair();
    ship.accel *= 1.5;
    const pilot = new PairPilot(ship, sys.get('earth'), { mode: 'fast', arrival: { altitude: 2000e3 } });
    pilot.flyTo(ship.t + 600);
    // The pair is thrown (by hand, say) on to a path into Saturn's air too soon to be saved.
    deadly(ship, rock, sat, 75000, false);
    for (let i = 0; i < 200 && !pilot.done; i++) pilot.flyTo(ship.t + 600);
    expect(pilot.done).toBe(true);
    expect(pilot.failed).not.toBe('');
    expect(pilot.status).toContain(pilot.failed);
    const st = pilot.state();
    expect(st.failed).toBe(pilot.failed);
    expect(String(st.status)).toMatch(/^Fast to Earth: /);
  });
});
