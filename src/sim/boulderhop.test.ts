import { describe, expect, it } from 'vitest';
import { elementsFromState, vec3 } from './kepler';
import { BoulderCatalogue, berthGap, planHop } from './boulderfield';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { GRAPPLE } from './grapple';

// Go to a boulder from orbit round its field's asteroid, flown as main.ts's boulder pilot (bgoTick) flies it:
// hops until within 2 km of the berth and closing under 0.5 m/s, then station holding; stepped at game frames.
const cat = new BoulderCatalogue(SOL);
const T0 = 8.5e8;

function goTo(field: string, heightKm: number, step: number) {
  const sys = new System(SOL);
  sys.update(T0);
  const a = sys.get(field);
  const near = cat.near(a.pos, T0, 12, 1e10);
  for (const x of near) sys.add([{ ...x.fb.def, elements: { ...x.fb.def.elements! } }]);
  sys.update(T0);
  const rock = sys.get(near[0].fb.def.id);
  const ro = a.def.radius + heightKm * 1e3, vc = Math.sqrt(a.def.mu / ro);
  const ship = new Ship(a, elementsFromState(vec3(0, ro, 0), vec3(-vc, 0, 0.1 * vc), a.def.mu, T0), T0);
  fitClass(ship, SHIP_CLASSES.packet);
  ship.grapple = GRAPPLE;
  const S = rock.parent!, behind = rock.def.radius + 300;
  let hops = 0, t = T0;
  while (t < T0 + 2 * 86400) {
    t += step;
    sys.update(t);
    ship.advance(t);
    if (ship.burn || ship.nodes.length) continue;
    const hp = { ...ship.r }, hv = { ...ship.v };
    if (ship.parent !== S) {
      hp.x += ship.parent.relPos.x; hp.y += ship.parent.relPos.y; hp.z += ship.parent.relPos.z;
      hv.x += ship.parent.relVel.x; hv.y += ship.parent.relVel.y; hv.z += ship.parent.relVel.z;
    }
    const g = berthGap(hp, hv, rock, behind, ship.t);
    if (ship.parent === S && g.gap < 2000 && g.closing < 0.5) return { held: true, hops, gap: g.gap, hours: (t - T0) / 3600 };
    if (hops >= 6) break;
    const hop = planHop(ship, rock, behind, ship.t, Math.max(10, 0.5 * ship.dvLeft));
    expect(hop.ok, hop.reason).toBe(true);
    ship.nodes = hop.nodes;
    ship.armed = true;
    // The first burn lights within the minute's lead (never "never").
    expect(ship.burnStart() - ship.t).toBeGreaterThan(0);
    expect(ship.burnStart() - ship.t).toBeLessThan(120);
    hops++;
  }
  return { held: false, hops, gap: NaN, hours: (t - T0) / 3600 };
}

describe('Go to a boulder from orbit round its asteroid', () => {
  for (const [field, h] of [['apophis', 1], ['apophis', 5], ['bennu', 1], ['eros', 1]] as const) {
    it(`${field}, ${h} km up: hops out and ends holding beside it (warp x1000 frames)`, () => {
      const r = goTo(field, h, 16.7);
      expect(r.held).toBe(true);
      expect(r.hops).toBeLessThanOrEqual(2);
      expect(r.gap).toBeLessThan(50);
    });
  }
  it('the same at x1 frames (1/60 s)', () => {
    const r = goTo('bennu', 1, 1 / 60);
    expect(r.held).toBe(true);
    expect(r.hops).toBe(1);
  });
});
