import { describe, expect, it } from 'vitest';
import { elementsFromState, vec3 } from './kepler';
import { planLeg } from './autopilot';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';

describe('capture when already past the closest point', () => {
  it('brakes now into an orbit instead of giving up (seen at Charon)', () => {
    const T0 = 3.1e8;
    const sys = new System(SOL);
    sys.update(T0);
    const charon = sys.get('charon');
    // 3,000 km out, climbing away at 600 m/s on a passing (hyperbolic) path, past the low point.
    const r = vec3(3.0e6, 0, 0), v = vec3(400, 450, 0);
    const ship = new Ship(charon, elementsFromState(r, v, charon.def.mu, T0), T0);
    expect(ship.el.e).toBeGreaterThan(1);
    const plan = planLeg(ship, charon, 'now', { altitude: 160e3 } as never);
    expect(plan.status, plan.message).toBe('planned');
    expect(plan.message).toMatch(/Capturing/);
  });
});

describe('arriving at a station from ahead of it', () => {
  it('waits on the near side instead of flying through it (seen at High Dock)', async () => {
    const { stateAt } = await import('./kepler');
    const { reachOf } = await import('./carrier');
    const { berthBehind } = await import('./autopilot');
    // From low lunar orbit: this departure arrives from ahead of High Dock; aimed at the berth
    // behind it, the path ran 1 km from its centre, inside its 2.4 km rings.
    const T0 = 8.5e8 + 7 * 86400 * 2.3;
    const sys = new System(SOL);
    sys.update(T0);
    const moon = sys.get('moon'), dock = sys.get('highdock');
    const ship = new Ship(moon, { a: moon.def.radius + 100e3, e: 0.001, i: 1.7, lan: 7, argp: 0, M0: 3.5, epoch: T0 }, T0);
    const d = vec3(), dv = vec3();
    let closest = Infinity, plan = planLeg(ship, dock, "now", { standoff: 2000 });
    const log = [plan.message];
    for (let leg = 0; leg < 10 && plan.status === 'planned'; leg++) {
      ship.nodes = plan.nodes;
      ship.armed = true;
      while ((ship.nodes.length || ship.burn) && !ship.crashed) {
        ship.advance(ship.t + (ship.burn ? 2 : 60));
        if (ship.parent !== dock.parent) continue;
        stateAt(dock.def.elements!, dock.orbitMu, ship.t, d, dv);
        closest = Math.min(closest, Math.hypot(ship.r.x - d.x, ship.r.y - d.y, ship.r.z - d.z));
      }
      plan = planLeg(ship, dock, 'now', { standoff: 2000 });
      log.push(plan.message);
    }
    expect(plan.status, log.join(" | ")).toBe("arrived");
    expect(closest).toBeGreaterThan(reachOf(dock) + 1000);
    expect(Math.abs(berthBehind(dock, 1))).toBe(1);
  }, 120000);
});
