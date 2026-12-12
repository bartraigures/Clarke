import { describe, expect, it } from 'vitest';
import { stateAt, vec3, type Vec3 } from './kepler';
import { collide } from './collision';
import { HabPilot } from './habpilot';
import { RAMA_TOP, makeRama, spinVector, visitorBasis } from './rama';
import { ENTER, axial, habReadout, hoverState, within } from './spinhab';
import { NOSE_TIP, Ship } from './ship';
import { qrotate } from './quat';
import { PACKET_GEAR } from './surface';
import { SOL } from './sol';
import { System } from './system';

const T0 = 8.5e8;
const world = () => {
  const sys = new System([...SOL, makeRama(T0)]);
  sys.update(T0);
  return { sys, rama: sys.get('rama') };
};
type B = ReturnType<System['get']>;
const centre = (rama: B, t: number) => {
  const r = vec3(), v = vec3();
  stateAt(rama.def.elements!, rama.orbitMu, t, r, v);
  return { r, v };
};
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const inside = (sys: System, rama: B, along: number, height: number) => {
  const ship = new Ship(sys.get('sun'), { ...rama.def.elements! }, T0);
  const h = hoverState(rama.def, centre(rama, T0), along, height, PACKET_GEAR.foot, T0);
  ship.place(sys.get('sun'), h.r, h.v, T0);
  ship.q = h.q;
  Object.assign(ship.w, qrotate([-h.q[0], -h.q[1], -h.q[2], h.q[3]], h.spin, vec3()));
  ship.gear = true;
  ship.controls.hold = true;
  ship.matchSpin = spinVector(rama.def);
  ship.setFree(true);
  ship.enterHabitat(rama);
  return ship;
};
const read = (ship: Ship, rama: B) => {
  const c = centre(rama, ship.t);
  return habReadout(rama.def, vec3(ship.r.x - c.r.x, ship.r.y - c.r.y, ship.r.z - c.r.z), vec3(ship.v.x - c.v.x, ship.v.y - c.v.y, ship.v.z - c.v.z), ship.q, ship.w, PACKET_GEAR, NOSE_TIP);
};
/** Hold her height with the drive, as a pilot on the throttle would. */
const holdHeight = (ship: Ship, rama: B) => {
  const r = read(ship, rama);
  ship.controls.main = Math.max(0, (r.g - 0.5 * r.vertical) / ship.accel);
};

describe('Hovering inside under attitude hold', () => {
  it('stays upright and does not drift across for 300 s', () => {
    const { sys, rama } = world();
    const ship = inside(sys, rama, -5000, 300);
    // A small upset to start: hold must bring her back upright.
    ship.w.y += 0.004;
    for (let k = 0; k < 1200; k++) {
      holdHeight(ship, rama);
      ship.advance(ship.t + 0.25);
    }
    const r = read(ship, rama);
    expect(r.tilt).toBeLessThan(0.2);
    expect(r.across).toBeLessThan(0.5);
    expect(Math.abs(r.height - 300)).toBeLessThan(30);
  });

  it('the side thrusters null 5 m/s across, steered by the readout in her own axes', () => {
    const { sys, rama } = world();
    const ship = inside(sys, rama, -5000, 300);
    const { ez } = visitorBasis(rama.def);
    ship.v.x += 3 * ez.x; ship.v.y += 3 * ez.y; ship.v.z += 3 * ez.z;
    const c = centre(rama, ship.t), out = axial(rama.def, vec3(ship.r.x - c.r.x, ship.r.y - c.r.y, ship.r.z - c.r.z)).out;
    const tw = vec3(ez.y * out.z - ez.z * out.y, ez.z * out.x - ez.x * out.z, ez.x * out.y - ez.y * out.x);
    ship.v.x += 4 * tw.x; ship.v.y += 4 * tw.y; ship.v.z += 4 * tw.z;
    expect(read(ship, rama).across).toBeCloseTo(5, 1);
    for (let k = 0; k < 400; k++) {
      holdHeight(ship, rama);
      const s = read(ship, rama).acrossShip;
      // j/l and i/k against it: thrust.y, thrust.z opposite her across speed in her axes.
      ship.controls.thrust.y = Math.max(-1, Math.min(1, -s.y));
      ship.controls.thrust.z = Math.max(-1, Math.min(1, -s.z));
      ship.advance(ship.t + 0.25);
    }
    expect(read(ship, rama).across).toBeLessThan(0.2);
  });
});

describe('The landing autopilot inside', () => {
  it('lands her cleanly from 300 m', () => {
    const { sys, rama } = world();
    const ship = inside(sys, rama, -5000, 300);
    const pilot = new HabPilot(ship, rama, 'land');
    let done = false;
    for (let k = 0; k < 900 && !done; k++) done = pilot.flyTo(ship.t + 1);
    expect(done).toBe(true);
    expect(pilot.result).toBe('landed');
    expect(ship.touchdown?.kind).toBe('ground');
    expect(ship.hull).toBe(1);
  });

  it('lands her cleanly when she starts drifting 5 m/s across and sinking', () => {
    const { sys, rama } = world();
    const ship = inside(sys, rama, 3000, 800);
    const { ez } = visitorBasis(rama.def);
    ship.v.x += 5 * ez.x; ship.v.y += 5 * ez.y; ship.v.z += 5 * ez.z;
    const c = centre(rama, ship.t), out = axial(rama.def, vec3(ship.r.x - c.r.x, ship.r.y - c.r.y, ship.r.z - c.r.z)).out;
    ship.v.x += 4 * out.x; ship.v.y += 4 * out.y; ship.v.z += 4 * out.z;
    const pilot = new HabPilot(ship, rama, 'land');
    let done = false;
    for (let k = 0; k < 1200 && !done; k++) done = pilot.flyTo(ship.t + 1);
    expect(pilot.result).toBe('landed');
    expect(ship.touchdown?.kind).toBe('ground');
  });

  it('climbs to the axis and flies out up the passage without touching anything', () => {
    const { sys, rama } = world();
    const ship = inside(sys, rama, -5000, 300);
    const pilot = new HabPilot(ship, rama, 'climb');
    let done = false, hits = 0;
    for (let k = 0; k < 4 * 3600 && !done; k++) {
      done = pilot.flyTo(ship.t + 1);
      if (collide(ship, rama)) hits++;
    }
    expect(hits).toBe(0);
    expect(done).toBe(true);
    expect(pilot.result).toBe('out');
    expect(ship.t - T0).toBeLessThan(2400); // 24 min: about 2.5 min at x10
    expect(ship.habitat).toBeNull();
    const c = centre(rama, ship.t), p = vec3(ship.r.x - c.r.x, ship.r.y - c.r.y, ship.r.z - c.r.z);
    const a = axial(rama.def, p);
    expect(a.z).toBeGreaterThan(RAMA_TOP + 300);
    expect(a.r).toBeLessThan(50);
    expect(len(vec3(ship.v.x - c.v.x, ship.v.y - c.v.y, ship.v.z - c.v.z))).toBeLessThan(1);
  });
});

describe('Docked on the flange', () => {
  it('is outside: her middle is over the flange, not in the passage', () => {
    const { rama } = world();
    const { ez } = visitorBasis(rama.def);
    const h = RAMA_TOP + 4 + 57;
    expect(within(rama.def, vec3(ez.x * h, ez.y * h, ez.z * h), ENTER)).toBe(false);
    const below = RAMA_TOP - 30;
    expect(within(rama.def, vec3(ez.x * below, ez.y * below, ez.z * below), ENTER)).toBe(true);
  });
});
