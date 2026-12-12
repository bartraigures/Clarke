import { describe, expect, it } from 'vitest';
import { elementsFromState, vec3 } from './kepler';
import { ANCHOR, generatedGround } from './landings';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { bodyFrame, fixedDir, fromFixedAxes } from './surface';
import { SurfacePilot } from './surfacepilot';

const T0 = 3.1e8;
const sys = new System(SOL);
sys.update(T0);

/** A Packet `dist` m from the rock's centre, towards body-fixed (lat, lon), all but at rest against its centre. */
function packetNear(id: string, dist: number, lat: number, lon: number): { ship: Ship; body: Body } {
  const body = sys.get(id);
  const f = bodyFrame(body, T0);
  const u = fromFixedAxes(f, fixedDir(lat, lon));
  const r = vec3(u.x * dist, u.y * dist, u.z * dist);
  const side = Math.abs(u.z) < 0.9 ? vec3(-u.y, u.x, 0) : vec3(1, 0, 0);
  const s = Math.hypot(side.x, side.y, side.z);
  const v = vec3((side.x / s) * 0.01, (side.y / s) * 0.01, (side.z / s) * 0.01);
  const ship = new Ship(body, elementsFromState(r, v, body.def.mu, T0), T0);
  const g = generatedGround(body.def);
  ship.groundOf = (b: Body) => (b === body ? g : null);
  return { ship, body };
}

function fly(p: SurfacePilot, ship: Ship, hours: number): void {
  const end = ship.t + hours * 3600;
  while (!p.done && !ship.crashed && ship.t < end) p.flyTo(ship.t + 120);
}

describe('landing on a small rock', () => {
  it('Bennu: from the far side, round the rock, down slowly enough to anchor', () => {
    const { ship, body } = packetNear('bennu', 2000, -10, 240);
    const p = SurfacePilot.land(ship, body, { kind: 'point', lat: 20, lon: 60 });
    fly(p, ship, 12);
    expect(p.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(ship.landed).not.toBeNull();
    expect(ship.touchdown!.anchored).toBe(true);
    expect(ship.touchdown!.down).toBeLessThan(ANCHOR.capture);
    // Where she was sent (a few metres).
    const R = body.def.radius;
    const off = Math.hypot(ship.landed!.lat - 20, (ship.landed!.lon - 60) * Math.cos(20 * Math.PI / 180)) * (Math.PI / 180) * R;
    expect(off).toBeLessThan(10);
    // Standing square to the ground.
    expect(ship.landed!.up).toBeDefined();
  }, 60000);

  it('Bennu: lifts off and climbs into a round orbit clear of the rock', () => {
    const { ship, body } = packetNear('bennu', 1500, 0, 0);
    const down = SurfacePilot.land(ship, body, { kind: 'point', lat: 0, lon: 10 });
    fly(down, ship, 12);
    expect(ship.landed).not.toBeNull();
    const up = SurfacePilot.ascend(ship, body);
    fly(up, ship, 12);
    expect(up.failed).toBe('');
    expect(ship.landed).toBeNull();
    expect(ship.free).toBe(false);
    const rp = ship.el.a * (1 - ship.el.e);
    expect(rp).toBeGreaterThan(body.def.radius * 1.1);
    expect(ship.el.e).toBeLessThan(0.1);
  }, 60000);

  it('Eros: a 34 km peanut, landing near one end', () => {
    const { ship, body } = packetNear('eros', 40e3, 0, 90);
    const p = SurfacePilot.land(ship, body, { kind: 'point', lat: 5, lon: 3 });
    fly(p, ship, 24);
    expect(p.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(ship.landed).not.toBeNull();
    expect(ship.touchdown!.anchored).toBe(true);
  }, 120000);
});
