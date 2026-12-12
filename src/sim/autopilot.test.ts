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
