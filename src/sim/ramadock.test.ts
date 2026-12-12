import { describe, expect, it } from 'vitest';
import { stateAt, vec3, type Vec3 } from './kepler';
import { CAPTURE, SHIP_PORT, approach, contact, portNow, undock } from './docking';
import { DockPilot, canDock } from './dockpilot';
import { RAMA_HALF, RAMA_HULL, RAMA_OMEGA, RAMA_PERIOD, RAMA_PORTS, RAMA_PORT_R, RAMA_TOP, makeRama, spinVector, visitorBasis } from './rama';
import { qFromAxes, qrotate, type Quat } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';

const T0 = 8.5e8;
const world = () => {
  const sys = new System([...SOL, makeRama(T0)]);
  sys.update(T0);
  return { sys, rama: sys.get('rama') };
};
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const centre = (rama: ReturnType<System['get']>, t: number) => {
  const r = vec3(), v = vec3();
  stateAt(rama.def.elements!, rama.orbitMu, t, r, v);
  return { r, v };
};
/** Nose along -axis (pointing at the north end), her up some way across it. */
const noseDown = (rama: ReturnType<System['get']>): Quat => {
  const { ex, ey, ez } = visitorBasis(rama.def);
  return qFromAxes(vec3(-ez.x, -ez.y, -ez.z), ey, ex);
};
/** Her port at `p` (system axes from Rama's centre), moving at `u` relative to Rama's centre. */
const shipAt = (sys: System, rama: ReturnType<System['get']>, p: Vec3, u: Vec3, t = T0) => {
  const c = centre(rama, t);
  const ship = new Ship(sys.get('sun'), { ...rama.def.elements! }, t);
  ship.q = noseDown(rama);
  const tip = qrotate(ship.q, SHIP_PORT.pos, vec3());
  ship.place(sys.get('sun'), vec3(c.r.x + p.x - tip.x, c.r.y + p.y - tip.y, c.r.z + p.z - tip.z), vec3(c.v.x + u.x, c.v.y + u.y, c.v.z + u.z), t);
  ship.q = noseDown(rama);
  ship.setFree(true);
  return ship;
};

describe('Rama’s ports', () => {
  it('turn with it: 100 m off the axis, moving at omega r, facing out along the axis', () => {
    const { rama } = world();
    expect(canDock(rama)).toBe(true);
    const { ez } = visitorBasis(rama.def);
    for (const port of RAMA_PORTS) {
      const a = portNow(rama, port, T0), b = portNow(rama, port, T0 + RAMA_PERIOD / 4);
      const along = a.pos.x * ez.x + a.pos.y * ez.y + a.pos.z * ez.z;
      expect(along).toBeCloseTo(RAMA_TOP + 4, 6);
      expect(Math.hypot(len(a.pos), 0) ** 2 - along ** 2).toBeCloseTo(RAMA_PORT_R ** 2, 3);
      expect(len(a.vel)).toBeCloseTo(RAMA_OMEGA * RAMA_PORT_R, 9);
      expect(a.axis.x * ez.x + a.axis.y * ez.y + a.axis.z * ez.z).toBeCloseTo(1, 12);
      // A quarter turn in a quarter period.
      const da = vec3(a.pos.x - along * ez.x, a.pos.y - along * ez.y, a.pos.z - along * ez.z);
      const db = vec3(b.pos.x - along * ez.x, b.pos.y - along * ez.y, b.pos.z - along * ez.z);
      expect(da.x * db.x + da.y * db.y + da.z * db.z).toBeCloseTo(0, 3);
      // Its velocity is its rate of change.
      const c = portNow(rama, port, T0 + 0.01);
      expect((c.pos.x - a.pos.x) / 0.01).toBeCloseTo(a.vel.x, 2);
    }
  });

  it('take a ship only moving with the port and turning with it', () => {
    const { sys, rama } = world();
    const port = RAMA_PORTS[0];
    const { ez } = visitorBasis(rama.def);
    const now = portNow(rama, port, T0);
    const at = vec3(now.pos.x + ez.x * 0.6, now.pos.y + ez.y * 0.6, now.pos.z + ez.z * 0.6);
    const inward = (k: number) => vec3(now.vel.x - ez.x * k, now.vel.y - ez.y * k, now.vel.z - ez.z * k);
    // Matched in motion and roll: latched.
    const good = shipAt(sys, rama, at, inward(0.2));
    Object.assign(good.w, qrotate([-good.q[0], -good.q[1], -good.q[2], good.q[3]], spinVector(rama.def), vec3()));
    expect(approach(good, rama, port).speed).toBeLessThan(CAPTURE.speed);
    expect(contact(good, rama, port)).toBe('docked');
    // Still against the centre, so the port sweeps past at 2.6 m/s: no.
    const still = shipAt(sys, rama, at, vec3(-ez.x * 0.2, -ez.y * 0.2, -ez.z * 0.2));
    expect(approach(still, rama, port).speed).toBeGreaterThan(2.5);
    expect(contact(still, rama, port)).toBe('bumped');
    // Moving with it but not turning with it: the latches cannot take the twist.
    const twist = shipAt(sys, rama, at, inward(0.2));
    expect(approach(twist, rama, port).turnError).toBeCloseTo(1.5, 6);
    expect(contact(twist, rama, port)).toBe('bumped');
  });

  it('attitude hold matching its roll brings her turn to its spin, and keeps her lined up with a port', () => {
    const { sys, rama } = world();
    const ship = shipAt(sys, rama, vec3(0, 0, 0), vec3());
    ship.controls.hold = true;
    ship.matchSpin = spinVector(rama.def);
    ship.advance(ship.t + 5); // 0.06 rad/s^2: the 0.031 rad/s roll is matched within a second
    const w = qrotate(ship.q, ship.w, vec3()), s = spinVector(rama.def);
    expect(len(vec3(w.x - s.x, w.y - s.y, w.z - s.z))).toBeLessThan(1e-9);
    const before = approach(ship, rama, RAMA_PORTS[0]).turnError;
    ship.advance(ship.t + 120);
    expect(before).toBeLessThan(1e-6);
    expect(approach(ship, rama, RAMA_PORTS[0]).turnError).toBeLessThan(1e-6);
  });

  it('the docking autopilot brings her round from 5 km off its side to a port', () => {
    const { sys, rama } = world();
    const { ex, ez } = visitorBasis(rama.def);
    const z = RAMA_HALF - 3000, r = RAMA_HULL + 5000;
    const ship = shipAt(sys, rama, vec3(ez.x * z + ex.x * r, ez.y * z + ex.y * r, ez.z * z + ex.z * r), vec3());
    const pilot = new DockPilot(ship, rama);
    let done = false;
    for (let k = 0; k < 6 * 3600 && !done && !ship.crashed; k += 10) done = pilot.flyTo(T0 + k + 10);
    expect(ship.crashed).toBe(false);
    expect(pilot.bumps).toBe(0);
    expect(done).toBe(true);
    expect((ship.t - T0) / 60).toBeLessThan(90);
  });

  it('the docking autopilot brings her in from 5 km above the hub, and she turns with it docked', () => {
    const { sys, rama } = world();
    const { ex, ez } = visitorBasis(rama.def);
    const h = RAMA_TOP + 5000;
    const ship = shipAt(sys, rama, vec3(ez.x * h + ex.x * 800, ez.y * h + ex.y * 800, ez.z * h + ex.z * 800), vec3());
    const pilot = new DockPilot(ship, rama);
    let done = false;
    for (let k = 0; k < 6 * 3600 && !done && !ship.crashed; k += 10) done = pilot.flyTo(T0 + k + 10);
    expect(ship.crashed).toBe(false);
    expect(done).toBe(true);
    expect(ship.docked?.station).toBe(rama);
    // Carried round with it: her port stays on its port.
    for (const dt of [10, 50, 137]) {
      ship.advance(ship.t + dt);
      const now = portNow(rama, pilot.port, ship.t), c = centre(rama, ship.t);
      const tip = qrotate(ship.q, SHIP_PORT.pos, vec3());
      const gap = vec3(ship.r.x + tip.x - c.r.x - now.pos.x, ship.r.y + tip.y - c.r.y - now.pos.y, ship.r.z + tip.z - c.r.z - now.pos.z);
      expect(len(gap)).toBeLessThan(1.5);
      // Her velocity is the port's.
      expect(len(vec3(ship.v.x - c.v.x - now.vel.x, ship.v.y - c.v.y - now.vel.y, ship.v.z - c.v.z - now.vel.z))).toBeLessThan(0.5);
    }
    // Saved and loaded docked: the same place and attitude.
    const snap = JSON.parse(JSON.stringify(ship.snapshot()));
    const copy = new Ship(sys.get('sun'), { ...rama.def.elements! }, T0);
    copy.restore(snap, (id) => sys.get(id));
    expect(copy.docked?.q).toBeDefined();
    expect(len(vec3(copy.r.x - ship.r.x, copy.r.y - ship.r.y, copy.r.z - ship.r.z))).toBeLessThan(1e-3);
    copy.advance(ship.t + 30);
    ship.advance(ship.t + 30);
    expect(len(vec3(copy.r.x - ship.r.x, copy.r.y - ship.r.y, copy.r.z - ship.r.z))).toBeLessThan(1e-3);
    // Undocked, she keeps the port's motion and its roll.
    const c = centre(rama, ship.t), now = portNow(rama, pilot.port, ship.t);
    undock(ship);
    expect(ship.free).toBe(true);
    const w = qrotate(ship.q, ship.w, vec3()), s = spinVector(rama.def);
    expect(len(vec3(w.x - s.x, w.y - s.y, w.z - s.z))).toBeLessThan(1e-9);
    expect(len(vec3(ship.v.x - c.v.x - now.vel.x, ship.v.y - c.v.y - now.vel.y, ship.v.z - c.v.z - now.vel.z))).toBeLessThan(1);
  });
});
