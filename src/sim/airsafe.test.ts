import { describe, expect, it } from 'vitest';
import { planLeg, type PlanMode } from './autopilot';
import { airTopRadius } from './aero';
import { airDip, airSafeRadius } from './airsafe';
import { periapsis } from './kepler';
import { predictFrom, Ship } from './ship';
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

/** The autopilot's loop as main.ts runs it, watching for air all the way. */
function fly(target: string, mode: PlanMode) {
  // The owner's autosave before "Burnt up in the air of Saturn" (2026-12-12): the Packet in a 400 km Earth orbit.
  const T0 = 850369708;
  const sys = new System(SOL);
  sys.update(T0);
  const goal = sys.get(target);
  const ship = new Ship(sys.get('earth'), { a: 6771e3, e: 0.0005, i: 0.0898, lan: 2.183, argp: 0, M0: 0, epoch: T0 }, T0);
  fitClass(ship, SHIP_CLASSES.packet);
  applyClassLoad(ship, SHIP_CLASSES.packet, 0);
  const log: string[] = [];
  let m = mode, airs = '', status = '';
  for (let leg = 0; leg < 16; leg++) {
    const plan = planLeg(ship, goal, m, { altitude: 300e3 });
    if (m === 'cheapest' && !plan.prelude) m = 'now';
    log.push(`${ship.parent.def.id}: ${plan.message}`);
    status = plan.status;
    if (plan.status !== 'planned') break;
    ship.nodes = plan.nodes;
    ship.armed = true;
    while ((ship.nodes.length || ship.burn) && !ship.crashed) {
      ship.advance(ship.t + (ship.burn ? 5 : 600));
      if (ship.airNow && !airs) airs = ship.parent.def.id;
    }
    if (ship.crashed) break;
  }
  return { ship, goal, log: log.join(' | '), airs, status };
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
