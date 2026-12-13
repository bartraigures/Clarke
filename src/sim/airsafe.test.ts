import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AIR_GUARD, RING_GUARD, parkingRadius, planLeg, type PlanMode } from './autopilot';
import { airTopRadius } from './aero';
import { airDip, airSafeRadius } from './airsafe';
import { periapsis } from './kepler';
import { nodeMagnitude, predictFrom, Ship } from './ship';
import { SHIP_CLASSES, applyClassLoad, fitClass } from './shipclass';
import { SOL } from './sol';
import { System } from './system';

describe('the path-against-air checker', () => {
  const sys = new System(SOL);
  const earth = sys.get('earth');
  const top = airTopRadius(earth.def);
  it('finds a planned burn that lowers the far side into the air, and passes one that does not', () => {
    const t = 0;
    const start = { parent: earth, el: { a: 7000e3, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: t }, t };
    const down = predictFrom(start, [{ t: 600, prograde: -150, normal: 0, radial: 0 }], 9.81);
    const d = airDip(down);
    expect(d?.body).toBe(earth);
    expect(d!.inside).toBe(true);
    expect(d!.over).toBeLessThan(0);
    const up = predictFrom(start, [{ t: 600, prograde: 150, normal: 0, radial: 0 }], 9.81);
    expect(airDip(up)).toBeNull();
    // Above the top but inside the margin: only when a margin is asked.
    const rp = top + 0.3 * (airSafeRadius(earth.def) - top);
    const a = (7000e3 + rp) / 2, e = (7000e3 - rp) / (7000e3 + rp);
    const near = [{ parent: earth, el: { a, e, i: 0, lan: 0, argp: 0, M0: Math.PI, epoch: 0 }, t0: 0, t1: 1e5, end: 'orbit' as const, next: null, planned: true }];
    expect(airDip(near)).toBeNull();
    expect(airDip(near, { margin: 1 })?.inside).toBe(false);
    // Legs before the first burn are her own orbit, not the plan's.
    expect(airDip(near.map((p) => ({ ...p, planned: false })), { margin: 1 })).toBeNull();
  });
});

// The owner's autosave before "Burnt up in the air of Saturn" (2026-12-12): the Packet in a 400 km Earth orbit.
const T0 = 850369708;

/** The Packet in orbit round `from`: the owner's 400 km Earth orbit, or a parking orbit tilted i (rad) with node lan. */
function packet(sys: System, from = 'earth', i = 0, lan = 0) {
  const home = sys.get(from);
  const ship = from === 'earth'
    ? new Ship(home, { a: 6771e3, e: 0.0005, i: 0.0898, lan: 2.183, argp: 0, M0: 0, epoch: T0 }, T0)
    : new Ship(home, { a: parkingRadius(home), e: 0.001, i, lan, argp: 0, M0: 0, epoch: T0 }, T0);
  fitClass(ship, SHIP_CLASSES.packet);
  applyClassLoad(ship, SHIP_CLASSES.packet, 0);
  return ship;
}

/**
 * The autopilot's loop as main.ts runs it, watching for air all the way.
 * `steer` false: as before steered departures (a climb first instead).
 * Returns the delta-v of the first departure (everything flown until she
 * first leaves her home world's sphere, a climb first included) and in all.
 */
function fly(target: string, mode: PlanMode, o: { from?: string; i?: number; lan?: number; steer?: boolean } = {}) {
  const sys = new System(SOL);
  sys.update(T0);
  const goal = sys.get(target);
  const ship = packet(sys, o.from, o.i, o.lan);
  const home = ship.parent;
  const log: string[] = [];
  let m = mode, airs = '', status = '', departure = NaN, steered = false, prelude = false;
  AIR_GUARD.steer = o.steer ?? true;
  try {
    for (let leg = 0; leg < 16; leg++) {
      const plan = planLeg(ship, goal, m, { altitude: 300e3 });
      if (m === 'cheapest' && !plan.prelude) m = 'now';
      log.push(`${ship.parent.def.id}: ${plan.message}`);
      status = plan.status;
      if (plan.status !== 'planned') break;
      if (ship.parent === home) {
        steered ||= plan.nodes.some((n) => n.steer);
        prelude ||= !!plan.prelude;
      }
      ship.nodes = plan.nodes;
      ship.armed = true;
      while ((ship.nodes.length || ship.burn) && !ship.crashed) {
        ship.advance(ship.t + (ship.burn ? 5 : 600));
        if (ship.airNow && !airs) airs = ship.parent.def.id;
        if (ship.parent !== home && Number.isNaN(departure)) departure = ship.dvSpent;
      }
      if (ship.crashed) break;
    }
  } finally {
    AIR_GUARD.steer = true;
  }
  return { ship, goal, log: log.join(' | '), airs, status, departure, total: ship.dvSpent, arrive: ship.t, steered, prelude };
}

describe('Saturn and Jupiter arrivals keep out of the air (the owner lost a Packet in Saturn\'s air going to Titan)', () => {
  for (const [target, mode] of [['titan', 'now'], ['titan', 'cheapest'], ['titan', 'fast'], ['io', 'now'], ['europa', 'fast']] as const) {
    it(`Earth to ${target}, ${mode}`, () => {
      const f = fly(target, mode);
      expect(f.airs, f.log).toBe('');
      expect(f.ship.crashed, f.log).toBe(false);
      expect(f.status, f.log).toBe('arrived');
      expect(f.ship.parent).toBe(f.goal);
      expect(periapsis(f.ship.el)).toBeGreaterThan(Math.max(airTopRadius(f.goal.def), f.goal.def.radius));
    }, 300000);
  }
});

describe('long departures from a low orbit are steered, not preceded by a climb (it cost about 2.2 km/s at Earth)', () => {
  // The owner's 400 km Earth orbit is 7 km over the top of Earth's air (393 km): a long burn fixed in
  // direction sags into it. Steered (never thrusting down at Earth) she holds her height instead.
  const cases = [
    ['mars', 'now'], ['mars', 'cheapest'], ['mars', 'fast'],
    ['jupiter', 'now'], ['jupiter', 'cheapest'], ['jupiter', 'fast'],
    ['titan', 'now'], ['titan', 'cheapest'], ['titan', 'fast'],
  ] as const;
  for (const [target, mode] of cases) {
    it(`Earth to ${target}, ${mode}: never in the air, no dearer than climbing first, arriving as it would have`, () => {
      const f = fly(target, mode);
      expect(f.airs, f.log).toBe('');
      expect(f.status, f.log).toBe('arrived');
      expect(f.ship.parent).toBe(f.goal);
      if (!f.steered && !f.prelude) return; // (this one never came near the air)
      const c = fly(target, mode, { steer: false });
      expect(c.prelude, c.log).toBe(true);
      expect(c.airs, c.log).toBe('');
      const note = `steered ${f.log}\nclimb first ${c.log}`;
      if (f.steered) {
        // The departure itself: dearer by the climb than steering.
        expect(f.departure, note).toBeLessThan(c.departure - 1000);
        // Arriving within 1% of the trip (or a day) of when it would have.
        // (Titan 3%: with the real sky the two Saturn legs pick trips 2,601 and 2,547 days long, as the Titan leg's day shifts.)
        expect(Math.abs(f.arrive - c.arrive), note).toBeLessThan(Math.max(86400, (target === 'titan' ? 0.03 : 0.01) * (c.arrive - T0)));
        // And all told no dearer (Titan: what is met at Saturn depends on the day she gets there).
        if (target !== 'titan') expect(f.total, note).toBeLessThan(c.total - 1000);
      } else {
        // Climbing first was the cheaper all told, so that is what it did (airGuard prices both).
        expect(f.total, note).toBeCloseTo(c.total, -2);
      }
    }, 600000);
  }

  it('the steered burn flies the same at any warp (frame sizes from 5 s to uneven half-hours)', () => {
    const sys = new System(SOL);
    sys.update(T0);
    // (Jupiter: with the real sky no burn to Mars from T0 comes near the air, so none is steered.)
    const plan = planLeg(packet(sys), sys.get('jupiter'), 'now');
    expect(plan.nodes[0].steer, plan.message).toBe(true);
    const ends = [5, 60, 0].map((step) => {
      const ship = packet(sys);
      ship.nodes = plan.nodes.map((n) => ({ ...n }));
      ship.armed = true;
      for (let k = 0; ship.nodes.length === plan.nodes.length || ship.burn; k++) {
        const h = ship.burn ? (step || 500 + (k % 7) * 311) : Math.min(86400, Math.max(1, ship.burnStart() - ship.t));
        ship.advance(ship.t + h);
      }
      // Where she is a day after the burn.
      ship.advance(ship.t + 86400 - (ship.t % 86400));
      return { r: { ...ship.r }, t: ship.t, low: periapsis(ship.el) };
    });
    for (const e of ends.slice(1)) {
      expect(e.t).toBe(ends[0].t);
      expect(Math.hypot(e.r.x - ends[0].r.x, e.r.y - ends[0].r.y, e.r.z - ends[0].r.z)).toBeLessThan(2e3);
    }
    expect(ends[0].low).toBeGreaterThan(airTopRadius(sys.get('earth').def));
  });

  it('the plan shows the delta-v the drive will spend (steered burns deliver their full size)', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const ship = packet(sys);
    const plan = planLeg(ship, sys.get('jupiter'), 'now');
    expect(plan.nodes[0].steer, plan.message).toBe(true);
    const shown = Number(/([\d.]+) km\/s$/.exec(plan.message)![1]) * 1e3;
    expect(Math.abs(shown - plan.nodes.reduce((a, n) => a + nodeMagnitude(n), 0))).toBeLessThan(10);
    const first = nodeMagnitude(plan.nodes[0]), n = plan.nodes.length;
    ship.nodes = [...plan.nodes];
    ship.armed = true;
    while (ship.nodes.length === n) ship.advance(ship.t + (ship.burn ? 5 : 600));
    expect(Math.abs(ship.dvSpent - first)).toBeLessThan(1);
  });
});

describe('leaving a low Saturn orbit (where the owner burnt up going to Titan)', () => {
  // Low over Saturn its pull is 0.88 g against the Packet's 1 g: holding height costs dearly
  // when the burn wants to point down, and a plane change is cheaper high up, so there the
  // climb first is sometimes the cheaper all told; airGuard prices both and takes the cheaper.
  // (The air alone: the rings' guard, which parks outside Saturn's rings and climbs clear of them
  // first from below, is off here, so she starts in the old low parking orbit. ringsafe.test.ts.)
  beforeAll(() => { RING_GUARD.on = false; });
  afterAll(() => { RING_GUARD.on = true; });
  for (const [i, lan] of [[0.5, 1], [0.5, 2], [0.25, 2], [0, 0]] as const) {
    it(`parked ${(i * 180 / Math.PI).toFixed(0)} deg off the ecliptic, node ${lan} rad: to Titan, never in the air, no dearer than climbing first`, () => {
      const f = fly('titan', 'now', { from: 'saturn', i, lan });
      expect(f.airs, f.log).toBe('');
      expect(f.status, f.log).toBe('arrived');
      const c = fly('titan', 'now', { from: 'saturn', i, lan, steer: false });
      expect(c.airs, c.log).toBe('');
      expect(f.total, `${f.log}\n${c.log}`).toBeLessThanOrEqual(c.total + 50);
    }, 600000);
  }
});
