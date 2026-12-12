import { afterEach, describe, expect, it } from 'vitest';
import { stateAt, vec3, type Vec3 } from './kepler';
import { collide } from './collision';
import { RAMA_FLOOR, RAMA_HALF, RAMA_CAP_WALL, RAMA_OMEGA, RAMA_TOP, fromBody, makeRama, spinVector, toBody, visitorBasis } from './rama';
import { AIR, ENTER, airDensity, airVelocity, apparentG, axial, habReadout, habStep, hoverState, within } from './spinhab';
import { NOSE_TIP, Ship } from './ship';
import { qFromAxes, qrotate } from './quat';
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
/** A ship inside, hovering at rest in the air, feet `height` m over the floor, legs down. */
const inside = (sys: System, rama: B, along: number, height: number, t = T0) => {
  const ship = new Ship(sys.get('sun'), { ...rama.def.elements! }, t);
  const h = hoverState(rama.def, centre(rama, t), along, height, PACKET_GEAR.foot, t);
  ship.place(sys.get('sun'), h.r, h.v, t);
  ship.q = h.q;
  Object.assign(ship.w, qrotate([-h.q[0], -h.q[1], -h.q[2], h.q[3]], h.spin, vec3()));
  ship.gear = true;
  ship.controls.hold = true;
  ship.matchSpin = spinVector(rama.def);
  ship.setFree(true);
  ship.enterHabitat(rama);
  return ship;
};
const rel = (ship: Ship, rama: B) => {
  const c = centre(rama, ship.t);
  return { p: vec3(ship.r.x - c.r.x, ship.r.y - c.r.y, ship.r.z - c.r.z), v: vec3(ship.v.x - c.v.x, ship.v.y - c.v.y, ship.v.z - c.v.z) };
};
const rho0 = AIR.rhoFloor;
afterEach(() => void (AIR.rhoFloor = rho0));

describe('Rama’s air', () => {
  it('is 1 kg/m^3 on the floor and thinner toward the axis, turning with it', () => {
    const { rama } = world();
    expect(airDensity(RAMA_FLOOR)).toBeCloseTo(1, 12);
    expect(airDensity(0)).toBeGreaterThan(0.7);
    expect(airDensity(0)).toBeLessThan(0.8);
    const p = fromBody(rama.def, 7000, 0, 0, T0);
    expect(len(airVelocity(rama.def, p))).toBeCloseTo(RAMA_OMEGA * 7000, 9);
    expect(apparentG(RAMA_FLOOR)).toBeCloseTo(5.48, 2);
  });

  it('is inside the cavity and the passage, and not outside the hull', () => {
    const { rama } = world();
    const at = (x: number, z: number) => within(rama.def, fromBody(rama.def, x, 0, z, T0));
    expect(at(5000, 0)).toBe(true);
    expect(at(RAMA_FLOOR - 10, 20000)).toBe(true);
    expect(at(50, RAMA_TOP + 100)).toBe(true);
    expect(at(50, RAMA_TOP + 1000)).toBe(false);
    expect(at(RAMA_FLOOR + 50, 0)).toBe(false);
    expect(at(1000, RAMA_HALF)).toBe(false);
  });
});

describe('Falling inside', () => {
  it('without air a body dropped at rest in the turning frame flies a straight chord and lands antispinward', () => {
    const { rama } = world();
    AIR.rhoFloor = 0;
    const h = 2000, r0 = RAMA_FLOOR - h;
    const p = fromBody(rama.def, r0, 0, 0, T0), v = airVelocity(rama.def, p);
    const nose = vec3(1, 0, 0);
    let t = T0;
    while (axial(rama.def, p).r < RAMA_FLOOR) { habStep(rama.def, p, v, vec3(), nose, 1e6, 0.01); t += 0.01; }
    const b = toBody(rama.def, p.x, p.y, p.z, t);
    const landed = Math.atan2(b.y, b.x); // body angle where it met the floor (released at 0)
    const s = Math.sqrt(RAMA_FLOOR ** 2 - r0 ** 2), T = s / (RAMA_OMEGA * r0);
    const analytic = Math.atan(RAMA_OMEGA * T) - RAMA_OMEGA * T;
    expect(t - T0).toBeCloseTo(T, 1);
    expect(landed).toBeLessThan(0); // antispinward
    expect(landed * RAMA_FLOOR).toBeCloseTo(analytic * RAMA_FLOOR, -1); // metres along the floor, within ~5 m
  });

  it('a body pushed toward the axis at omega^2 r hovers; with no push it falls', () => {
    const { sys, rama } = world();
    const ship = inside(sys, rama, 0, 1500);
    const r0 = axial(rama.def, rel(ship, rama).p).r;
    // Hover: the main drive pointing at the axis gives omega^2 r.
    for (let k = 0; k < 400; k++) {
      const r = axial(rama.def, rel(ship, rama).p).r;
      ship.controls.main = apparentG(r) / ship.accel;
      ship.advance(ship.t + 0.25);
    }
    expect(Math.abs(axial(rama.def, rel(ship, rama).p).r - r0)).toBeLessThan(2);
    ship.controls.main = 0;
    ship.advance(ship.t + 10);
    expect(axial(rama.def, rel(ship, rama).p).r - r0).toBeGreaterThan(150); // about g t^2 / 2 = 230 m less drag
  });

  it('the turning air brings a body moving through it round to move with it', () => {
    const { rama } = world();
    const p = fromBody(rama.def, 6000, 0, 0, T0), v = airVelocity(rama.def, p);
    const { ez } = visitorBasis(rama.def);
    v.x += 20 * ez.x; v.y += 20 * ez.y; v.z += 20 * ez.z; // 20 m/s along the axis through the air
    const nose = fromBody(rama.def, -1, 0, 0, T0); // nose toward the axis: broadside to that wind
    const u = vec3(nose.x / len(nose), nose.y / len(nose), nose.z / len(nose));
    for (let k = 0; k < 12000; k++) {
      const a = axial(rama.def, p), g = apparentG(a.r);
      habStep(rama.def, p, v, vec3(-a.out.x * g, -a.out.y * g, -a.out.z * g), u, 1.8e6, 0.25);
    }
    const air = airVelocity(rama.def, p);
    expect(len(vec3(v.x - air.x, v.y - air.y, v.z - air.z))).toBeLessThan(1);
  });
});

describe('On the floor', () => {
  const drop = (down: number) => {
    const { sys, rama } = world();
    const ship = inside(sys, rama, -5000, 0.01);
    const { p } = rel(ship, rama);
    const a = axial(rama.def, p);
    ship.v.x += a.out.x * down; ship.v.y += a.out.y * down; ship.v.z += a.out.z * down;
    for (let k = 0; k < 40 && !ship.habLanded; k++) ship.advance(ship.t + 0.05);
    return { ship, rama, sys };
  };

  it('is judged by the landing rules against the turning floor', () => {
    const td = drop(1).ship.touchdown;
    expect(td?.kind, JSON.stringify(td)).toBe('ground');
    const hard = drop(4).ship;
    expect(hard.touchdown?.kind).toBe('hard');
    expect(hard.hull).toBeLessThan(1);
    expect(drop(8).ship.crashed).toBe(true);
  });

  it('carries her round standing; she lifts off moving with the floor; and saves and loads standing', () => {
    const { ship, rama, sys } = drop(1);
    expect(ship.habLanded).not.toBeNull();
    const at = { ...ship.habLanded!.pos };
    ship.advance(ship.t + 137);
    const { p, v } = rel(ship, rama);
    const b = toBody(rama.def, p.x, p.y, p.z, ship.t);
    expect(len(vec3(b.x - at.x, b.y - at.y, b.z - at.z))).toBeLessThan(1e-3);
    expect(RAMA_FLOOR - axial(rama.def, p).r).toBeCloseTo(PACKET_GEAR.foot, 3);
    const air = airVelocity(rama.def, p);
    expect(len(vec3(v.x - air.x, v.y - air.y, v.z - air.z))).toBeLessThan(1e-3);
    const rd = habReadout(rama.def, p, v, ship.q, ship.w, PACKET_GEAR, NOSE_TIP);
    expect(rd.height).toBeCloseTo(0, 3);
    expect(rd.tilt).toBeLessThan(0.01);

    const snap = JSON.parse(JSON.stringify(ship.snapshot()));
    const copy = new Ship(sys.get('sun'), { ...rama.def.elements! }, T0);
    copy.restore(snap, (id) => sys.get(id));
    expect(copy.habitat).toBe(rama);
    expect(len(vec3(copy.r.x - ship.r.x, copy.r.y - ship.r.y, copy.r.z - ship.r.z))).toBeLessThan(1e-3);

    // A laden ship whose drive is short of the floor's 0.56 g stays down; the Packet's lifts her at 60%.
    const full = ship.accel;
    ship.accel = 5;
    ship.controls.main = 1;
    ship.advance(ship.t + 1);
    expect(ship.habLanded).not.toBeNull();
    ship.accel = full;
    ship.controls.main = 0.6;
    ship.advance(ship.t + 0.1);
    expect(ship.habLanded).toBeNull();
    expect(ship.free).toBe(true);
    ship.advance(ship.t + 20);
    const after = habReadout(rama.def, rel(ship, rama).p, rel(ship, rama).v, ship.q, ship.w, PACKET_GEAR, NOSE_TIP);
    expect(after.height).toBeGreaterThan(0.5);
    // Rising toward the axis she keeps her speed round it while the air there moves slower: Coriolis, from no added force.
    expect(after.across).toBeGreaterThan(0.5);
    expect(after.across).toBeLessThan(10);
    expect(ship.crashed).toBe(false);
  });
});

describe('The passage', () => {
  it('lets a ship down the axis into the cavity without touching anything', () => {
    const { sys, rama } = world();
    const { ex, ey, ez } = visitorBasis(rama.def);
    const c = centre(rama, T0), h = RAMA_TOP + 400;
    const ship = new Ship(sys.get('sun'), { ...rama.def.elements! }, T0);
    ship.place(sys.get('sun'), vec3(c.r.x + ez.x * h, c.r.y + ez.y * h, c.r.z + ez.z * h), vec3(c.v.x - ez.x * 8, c.v.y - ez.y * 8, c.v.z - ez.z * 8), T0);
    ship.q = qFromAxes(vec3(-ez.x, -ez.y, -ez.z), ey, ex);
    Object.assign(ship.w, qrotate([-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]], spinVector(rama.def), vec3()));
    ship.matchSpin = spinVector(rama.def);
    ship.controls.hold = true;
    ship.setFree(true);
    let entered = false;
    for (let k = 0; k < 600; k++) {
      const { p } = rel(ship, rama);
      if (!ship.habitat && within(rama.def, p, ENTER)) { ship.enterHabitat(rama); entered = true; }
      ship.advance(ship.t + 0.5);
      expect(collide(ship, rama)).toBeNull();
    }
    const { p } = rel(ship, rama);
    expect(entered).toBe(true);
    expect(ship.habitat).toBe(rama);
    expect(axial(rama.def, p).z).toBeLessThan(RAMA_HALF - RAMA_CAP_WALL - 1000);
    expect(ship.crashed).toBe(false);
  });
});
