import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { generatedGround } from './landings';
import { loadedFigures } from './loading';
import { MINING_GEAR, fitGear, fittedMass } from './mining';
import { BELLY_GEAR, NOSE_TIP, Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { bodyFrame, fixedDir, fromFixedAxes } from './surface';
import { SurfacePilot } from './surfacepilot';
import { PACKET_DRY_MASS, PACKET_TANK, createEconomy, fullPropellant, restore as restoreEconomy, snapshot as snapshotEconomy } from './trade';
import {
  GRAPPLE, GRIP, PACKET_AXIS, PACKET_THRUST, PUSH_AXIS, PUSH_WINDOW, applyPairLoad, clampRefusal, equatorPoint, fitGrapple, gatedThrust, grapplePush,
  judgeClamp, movedRocks, pairFigures, polePoint, pushGate, pushPhase, pushRule, removeGrapple, restoreMovedRocks, rockMass, setPairLoaded, type NoseContact,
} from './grapple';
import { qFromAxes } from './quat';
import { MIGRATIONS, decode, encode, migrate, SAVE_VERSION } from '../save';
import { fleetOfOne } from './fleet';

const D = Math.PI / 180;
const crossV = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const unitV = (a: Vec3) => { const m = Math.hypot(a.x, a.y, a.z); return vec3(a.x / m, a.y / m, a.z / m); };
const T0 = 3.1e8;
const VE = PACKET_TANK.exhaustVelocity;
const P_FULL = fullPropellant(PACKET_TANK); // t

/** A fresh Sol, so a pushed rock in one test does not move another test's. */
function world(): System {
  const sys = new System(SOL);
  sys.update(T0);
  return sys;
}

/** A Packet with the grapple fitted, `dist` m from a rock's centre towards body-fixed (lat, lon), all but at rest. */
function packetNear(sys: System, id: string, dist: number, lat: number, lon: number): { ship: Ship; body: Body } {
  const body = sys.get(id);
  const f = bodyFrame(body, T0);
  const u = fromFixedAxes(f, fixedDir(lat, lon));
  const r = vec3(u.x * dist, u.y * dist, u.z * dist);
  // All but at rest: a centimetre a second across (an orbit's elements need some motion).
  const side = unitV(Math.abs(u.z) < 0.9 ? vec3(-u.y, u.x, 0) : vec3(1, 0, 0));
  const ship = new Ship(body, elementsFromState(r, vec3(side.x * 0.01, side.y * 0.01, side.z * 0.01), body.def.mu, T0), T0);
  const g = generatedGround(body.def);
  ship.groundOf = (b: Body) => (b === body ? g : null);
  ship.grapple = GRAPPLE;
  return { ship, body };
}

function fly(p: SurfacePilot, ship: Ship, hours: number): void {
  const end = ship.t + hours * 3600;
  while (!p.done && !ship.crashed && ship.t < end) p.flyTo(ship.t + 120);
}

/** Clamp on at a pole of a rock by the autopilot, and count the rock in her drive and tanks. */
function clampAtPole(sys: System, id: string, pole: 1 | -1 = 1): { ship: Ship; body: Body } {
  const { ship, body } = packetNear(sys, id, body0Radius(sys, id) * 3 + 1500, 60 * pole, 0);
  const at = polePoint(body, ship.groundOf(body)!, pole);
  const p = SurfacePilot.clamp(ship, body, { lat: at.lat, lon: at.lon }, 'axis');
  fly(p, ship, 24);
  expect(p.failed).toBe('');
  expect(ship.landed?.clamped).toBe(true);
  applyPairLoad(ship, GRAPPLE.mass, rockMass(body));
  return { ship, body };
}
const body0Radius = (sys: System, id: string) => sys.get(id).def.radius;

/** Clamp on near the equator (equatorPoint, down the radial line) by the autopilot, and count the rock in. */
function clampAtEquator(sys: System, id: string): { ship: Ship; body: Body } {
  // (Well inside its sphere of influence: Apophis's reaches only about 2 km.)
  const { ship, body } = packetNear(sys, id, Math.min(body0Radius(sys, id) * 3 + 1500, 0.5 * sys.get(id).soi), 0, 20);
  const at = equatorPoint(ship.groundOf(body)!, 20);
  const p = SurfacePilot.clamp(ship, body, { lat: at.lat, lon: at.lon }, 'radial');
  fly(p, ship, 24);
  expect(p.failed).toBe('');
  expect(ship.landed?.clamped).toBe(true);
  applyPairLoad(ship, GRAPPLE.mass, rockMass(body));
  return { ship, body };
}

/** Independently: a body on `el` pushed at `a` along `dir` from tStart for `dur`, then coasting to tEnd (RK4, 30 s steps). */
function refPush(el: import('./kepler').Elements, mu: number, tStart: number, dur: number, a: number, dir: Vec3, tEnd: number): { r: Vec3; v: Vec3 } {
  const r = vec3(), v = vec3();
  stateAt(el, mu, tStart, r, v);
  const f = (x: Vec3) => { const m = Math.hypot(x.x, x.y, x.z); const k = -mu / (m * m * m); return vec3(k * x.x + a * dir.x, k * x.y + a * dir.y, k * x.z + a * dir.z); };
  for (let t = 0; t < dur - 1e-9; ) {
    const h = Math.min(30, dur - t);
    const add = (p: Vec3, q: Vec3, k: number) => vec3(p.x + q.x * k, p.y + q.y * k, p.z + q.z * k);
    const a1 = f(r), v1 = v;
    const a2 = f(add(r, v1, h / 2)), v2 = add(v, a1, h / 2);
    const a3 = f(add(r, v2, h / 2)), v3 = add(v, a2, h / 2);
    const a4 = f(add(r, v3, h)), v4 = add(v, a3, h);
    r.x += (h / 6) * (v1.x + 2 * v2.x + 2 * v3.x + v4.x); r.y += (h / 6) * (v1.y + 2 * v2.y + 2 * v3.y + v4.y); r.z += (h / 6) * (v1.z + 2 * v2.z + 2 * v3.z + v4.z);
    v.x += (h / 6) * (a1.x + 2 * a2.x + 2 * a3.x + a4.x); v.y += (h / 6) * (a1.y + 2 * a2.y + 2 * a3.y + a4.y); v.z += (h / 6) * (a1.z + 2 * a2.z + 2 * a3.z + a4.z);
    t += h;
  }
  const out = { r: vec3(), v: vec3() };
  stateAt(elementsFromState(r, v, mu, tStart + dur), mu, tEnd, out.r, out.v);
  return out;
}

/** The rock's state round its parent at t, from its rails. */
function rockState(body: Body, t: number): { r: Vec3; v: Vec3 } {
  const r = vec3(), v = vec3();
  stateAt(body.def.elements!, body.orbitMu, t, r, v);
  return { r, v };
}

const contact = (o: Partial<NoseContact> = {}): NoseContact => ({ down: 0.15, side: 0.02, angle: 3 * D, slope: 10 * D, rate: 0.0005, lat: 89, lon: 0, ...o });

describe('the rock grapple as a fitted item', () => {
  it('is fitted and taken off at yards like the mining gear, and goes with it', () => {
    const econ = createEconomy({ credits: 20_000 });
    expect(fitGrapple(econ, 'meridian').ok).toBe(false); // a carrier has no yard
    expect(fitGrapple(econ, 'highdock').ok).toBe(true);
    expect(fitGrapple(econ, 'highdock').ok).toBe(false); // already fitted
    expect(fitGear(econ, 'highdock').ok).toBe(true); // nose and keel: both at once
    expect(econ.account.credits).toBe(20_000 - GRAPPLE.price - MINING_GEAR.price);
    expect(fittedMass(econ.account)).toBe(GRAPPLE.mass + MINING_GEAR.mass);
    // Saved and loaded with the economy.
    const back = restoreEconomy(JSON.parse(JSON.stringify(snapshotEconomy(econ))));
    expect(back.account.grapple).toBe(GRAPPLE.id);
    const r = removeGrapple(econ, 'highdock');
    expect(r.ok).toBe(true);
    expect(r.credits).toBe(GRAPPLE.price * GRAPPLE.resale);
    expect(fittedMass(econ.account)).toBe(MINING_GEAR.mass);
    // Older economies have no grapple.
    const old = snapshotEconomy(createEconomy());
    expect(restoreEconomy(old).account.grapple).toBeNull();
  });

  it('pushes no harder than its pads can bear: 10 MN, a quarter of the drive', () => {
    expect(grapplePush()).toBe(10e6);
    expect(PACKET_THRUST / 1e6).toBeCloseTo(39.3, 1);
    expect(PACKET_AXIS.noseTip).toBe(NOSE_TIP);
    expect(PACKET_AXIS.tail).toBe(BELLY_GEAR.foot);
  });
});

describe('which bodies may be clamped', () => {
  const sys = world();
  it('small rocks and Mars\'s two moons, nothing else', () => {
    for (const id of ['bennu', 'apophis', 'eros', 'ida', 'gaspra', 'phobos', 'deimos']) expect(clampRefusal(sys.get(id)), id).toBeNull();
    for (const id of ['moon', 'ceres', 'psyche', 'vesta', 'earth', 'sun', 'highdock']) expect(clampRefusal(sys.get(id)), id).not.toBeNull();
    // Small lumpy moons of the giants are not to be moved.
    const giantsMoon = sys.bodies.find((b) => b.def.kind === 'moon' && b.parent?.def.id === 'jupiter' && b.def.radius < 220e3)!;
    expect(clampRefusal(giantsMoon)).toMatch(/moon of a major planet/);
  });
});

describe('the clamp capture rule', () => {
  it('clamps slow and square; springs off fast or askew; damages or wrecks harder', () => {
    expect(judgeClamp(contact()).clamped).toBe(true);
    expect(judgeClamp(contact({ down: GRIP.speed - 0.01 })).clamped).toBe(true);
    const fast = judgeClamp(contact({ down: 0.5 }));
    expect(fast.clamped).toBeFalsy();
    expect(fast.bounce).toBe(true);
    expect(fast.damage).toBe(0);
    for (const o of [{ angle: 20 * D }, { slope: 45 * D }, { side: 0.3 }, { rate: 0.02 }]) {
      const td = judgeClamp(contact(o));
      expect(td.bounce, JSON.stringify(o)).toBe(true);
      expect(td.clamped).toBeFalsy();
    }
    const hard = judgeClamp(contact({ down: 2 }));
    expect(hard.kind).toBe('hard');
    expect(hard.damage).toBeCloseTo(0.25, 4);
    expect(judgeClamp(contact({ down: 3.5 })).kind).toBe('crash');
  });

  it('a nose-first touch with no grapple, or with it stowed, is still a crash; with one out, by hand, slow and square, she clamps', () => {
    for (const [fitted, out] of [[false, false], [true, false], [true, true]] as const) {
      const sys = world();
      const body = sys.get('bennu');
      const g = generatedGround(body.def)!;
      const f = bodyFrame(body, T0);
      // Over the squarest face beside the north pole, nose down the axis, pads 1 m up, closing at 0.2 m/s.
      const at = polePoint(body, g, 1);
      const up = fromFixedAxes(f, fixedDir(90, 0));
      const P = fromFixedAxes(f, fixedDir(at.lat, at.lon));
      const gr = g(at.lat, at.lon);
      const reach = NOSE_TIP + (out ? GRAPPLE.reach : 0);
      const o = vec3(P.x * gr + up.x * (reach + 1), P.y * gr + up.y * (reach + 1), P.z * gr + up.z * (reach + 1));
      const ship = new Ship(body, elementsFromState(o, vec3(-up.x * 0.2 + 0.002, -up.y * 0.2, -up.z * 0.2), body.def.mu, T0), T0); // (a little across: a purely radial path has no orbit's elements)
      ship.groundOf = (b: Body) => (b === body ? g : null);
      if (fitted) ship.grapple = GRAPPLE;
      if (out) ship.grappleDeployed = ship.grappleWant = 1;
      // Nose (+x) down the axis.
      const n = vec3(-up.x, -up.y, -up.z);
      const yv = unitV(crossV(n, Math.abs(n.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0)));
      ship.q = qFromAxes(n, yv, crossV(n, yv));
      ship.w.x = ship.w.y = ship.w.z = 0;
      ship.setFree(true);
      ship.controls.hold = true;
      // Spin the ship with the rock is not needed: Bennu turns 0.023 deg/s, inside the rule.
      ship.advance(T0 + 20);
      if (!out) {
        expect(ship.crashed).toBe(true);
        expect(ship.touchdown!.reason).toMatch(fitted ? /nose first with the grapple not out/ : /nose first/);
      } else {
        expect(ship.crashed, JSON.stringify(ship.touchdown)).toBe(false);
        expect(ship.landed?.clamped, JSON.stringify([ship.touchdown, ship.r, ship.free, ship.landed])).toBe(true);
      }
    }
  });
});

describe('the pair: combined mass and drive', () => {
  it('is cargo-like: no rock gives exactly the unladen figures; a rock adds its mass and caps the push', () => {
    const none = pairFigures(45, 0);
    const L = loadedFigures(45, 9.81);
    expect(none.accel).toBeCloseTo(L.accel, 12);
    expect(none.dvCapacity).toBeCloseTo(L.dvCapacity, 6);
    const sys = world();
    const M = rockMass(sys.get('bennu'));
    expect(M / 1e9).toBeCloseTo(73.3, 0); // 73 million tonnes
    const pair = pairFigures(GRAPPLE.mass, M / 1000);
    // The pads' 10 MN over rock + ship + propellant.
    expect(pair.accel).toBeCloseTo(10e6 / (M + (PACKET_DRY_MASS + GRAPPLE.mass + P_FULL) * 1000), 12);
    // Rocket equation on the whole pair: about 300 m/s (docs/mining.md).
    expect(pair.dvCapacity).toBeGreaterThan(295);
    expect(pair.dvCapacity).toBeLessThan(305);
    // A 20 m boulder (8,000 t, not in the world yet): about 2,000 km/s (not 2 km/s), the tanks being a fifth of the pair.
    const boulder = pairFigures(0, 8000);
    expect(boulder.dvCapacity / 1e3).toBeCloseTo(2030, -1);
  });

  it('applyPairLoad keeps the propellant aboard: the gauge reads the same before and after', () => {
    const sys = world();
    const { ship, body } = packetNear(sys, 'bennu', 1000, 0, 0);
    applyPairLoad(ship, GRAPPLE.mass, 0);
    ship.dvSpent = 2e6;
    const before = ship.propellant;
    applyPairLoad(ship, GRAPPLE.mass, rockMass(body));
    expect(ship.propellant).toBeCloseTo(before, 10);
    expect(ship.dvLeft).toBeLessThan(300);
    applyPairLoad(ship, GRAPPLE.mass, 0);
    expect(ship.propellant).toBeCloseTo(before, 10);
    expect(ship.dvSpent).toBeCloseTo(2e6, 3);
  });
});

describe('clamping on and pushing a rock', () => {
  it('the autopilot brings her down nose first at Bennu\'s north pole and clamps on; the push is allowed', () => {
    const sys = world();
    const { ship, body } = clampAtPole(sys, 'bennu');
    expect(ship.touchdown!.clamped).toBe(true);
    expect(ship.touchdown!.down).toBeLessThan(GRIP.speed);
    const rep = pushRule(body, ship.landed!, ship.t);
    expect(rep.ok).toBe(true);
    expect(rep.offAxis).toBeLessThan(PUSH_AXIS);
    expect(rep.miss).toBeLessThan(rep.missMax);
    // At the north pole her nose points south down the axis: that is the way she pushes.
    expect(rep.axis.z).toBeLessThan(-0.99);
    // She hangs on the pads, her drive pointing out into space.
    expect(ship.r.z).toBeGreaterThan(body.def.radius);
  }, 60000);

  it('a short push changes the rock\'s velocity by the Δv asked, along the axis, for the propellant the rocket equation says', () => {
    const sys = world();
    const { ship, body } = clampAtPole(sys, 'bennu');
    const t1 = ship.t + 600;
    const rep = pushRule(body, ship.landed!, ship.t);
    const dvAsk = 1;
    ship.nodes = [{ t: t1, prograde: 0, normal: 0, radial: 0, inertial: vec3(rep.axis.x * dvAsk, rep.axis.y * dvAsk, rep.axis.z * dvAsk), push: true }];
    ship.armed = true;
    const M = rockMass(body), m0 = ship.propellant;
    const burn = dvAsk / ship.accel;
    // The burn takes about two hours at 0.14 mm/s2.
    expect(burn / 3600).toBeGreaterThan(1.8);
    expect(burn / 3600).toBeLessThan(2.3);
    // What the rock would have done untouched (its old rails), against what it does.
    const old = { ...body.def.elements! };
    const tEnd = t1 + burn + 100;
    for (let t = ship.t; t < tEnd; t = Math.min(tEnd, t + 300)) ship.advance(Math.min(tEnd, t + 300));
    expect(ship.burn).toBeNull();
    expect(ship.landed?.clamped).toBe(true);
    expect(body.def.elements0).toBeDefined();
    const a = vec3(), b = vec3(), va = vec3(), vb = vec3();
    stateAt(old, body.orbitMu, tEnd, a, va);
    stateAt(body.def.elements!, body.orbitMu, tEnd, b, vb);
    const dv = vec3(vb.x - va.x, vb.y - va.y, vb.z - va.z);
    const dvm = Math.hypot(dv.x, dv.y, dv.z);
    expect(dvm).toBeGreaterThan(dvAsk * 0.999);
    expect(dvm).toBeLessThan(dvAsk * 1.001);
    expect((dv.x * rep.axis.x + dv.y * rep.axis.y + dv.z * rep.axis.z) / dvm).toBeGreaterThan(Math.cos(0.1 * D));
    // Moved about half a(burn)^2 plus the coast after: a few hundred metres.
    const moved = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    expect(moved).toBeGreaterThan(0.5 * ship.accel * burn * burn * 0.9);
    // Propellant: the rocket equation on the whole pair, 7.3 t for 1 m/s.
    const used = (m0 - ship.propellant) * P_FULL; // t
    // (plus the thrusters' share, holding the torque of a line of thrust `miss` off the centre)
    const want = (M / 1000 + PACKET_DRY_MASS + GRAPPLE.mass + P_FULL * m0) * -Math.expm1(-dvAsk / VE) * (1 + rep.overhead);
    expect(used).toBeCloseTo(want, 2);
    expect(used).toBeGreaterThan(7);
    expect(used).toBeLessThan(7.8);
  }, 60000);

  it('the whole tanks into Bennu: about 300 m/s over three and a half weeks', () => {
    const sys = world();
    const { ship, body } = clampAtPole(sys, 'bennu');
    const old = { ...body.def.elements! };
    const t0 = ship.t;
    const rep = pushRule(body, ship.landed!, ship.t);
    ship.nodes = [{ t: t0 + 60, prograde: 0, normal: 0, radial: 0, inertial: vec3(rep.axis.x * 1000, rep.axis.y * 1000, rep.axis.z * 1000), push: true }];
    ship.armed = true;
    const dvAvail = ship.dvLeft;
    let t = t0;
    while ((ship.burn || ship.nodes.length) && t < t0 + 60 * 86400) ship.advance((t += 6 * 3600));
    expect(ship.dvLeft).toBeLessThan(1e-6);
    expect(ship.propellant).toBeLessThan(1e-9);
    // All of it, less the thrusters' share for holding the torque.
    expect(dvAvail).toBeGreaterThan(295);
    const dv = dvAvail / (1 + rep.overhead);
    const burn = dv / ship.accel, days = burn / 86400;
    // The rock goes where an independent integration of the Sun's pull and that push puts it.
    // (Over weeks the old and new orbits part by 300,000 km, so their velocities differ by more than the push.)
    const ref = refPush(old, body.orbitMu, t0 + 60, burn, ship.accel, rep.axis, ship.t);
    const b = vec3(), vb = vec3();
    stateAt(body.def.elements!, body.orbitMu, ship.t, b, vb);
    const a = vec3();
    stateAt(old, body.orbitMu, ship.t, a);
    const shift = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    expect(shift).toBeGreaterThan(1e8);
    expect(Math.hypot(b.x - ref.r.x, b.y - ref.r.y, b.z - ref.r.z)).toBeLessThan(shift * 1e-4);
    expect(Math.hypot(vb.x - ref.v.x, vb.y - ref.v.y, vb.z - ref.v.z)).toBeLessThan(0.05);
    expect(days).toBeGreaterThan(20);
    expect(days).toBeLessThan(30);
    // Δv per tonne of propellant: about 0.137 m/s.
    expect(dv / P_FULL).toBeGreaterThan(0.125);
    expect(dv / P_FULL).toBeLessThan(0.145);
  }, 120000);

  it('the rock rejoins its rails where the push left it, and letting go leaves it there and her beside it', () => {
    const sys = world();
    const { ship, body } = clampAtPole(sys, 'bennu');
    const rep = pushRule(body, ship.landed!, ship.t);
    const t1 = ship.t + 60, dvAsk = 0.5;
    ship.nodes = [{ t: t1, prograde: 0, normal: 0, radial: 0, inertial: vec3(rep.axis.x * dvAsk, rep.axis.y * dvAsk, rep.axis.z * dvAsk), push: true }];
    ship.armed = true;
    const tEnd = t1 + dvAsk / ship.accel;
    // Mid-push: the elements written are the osculating orbit there and then.
    ship.advance(tEnd - 30);
    expect(ship.burn).not.toBeNull();
    const s1 = rockState(body, ship.t), ta = ship.t;
    // Past the end: thrust stopped, the rock on its new rails.
    ship.advance(tEnd + 30);
    expect(ship.burn).toBeNull();
    const s2 = rockState(body, ship.t), tb = ship.t;
    const dt = tb - ta;
    // Position: no jump beyond what gravity and the push give in a minute (well under a metre).
    const jump = Math.hypot(s2.r.x - s1.r.x - s1.v.x * dt, s2.r.y - s1.r.y - s1.v.y * dt, s2.r.z - s1.r.z - s1.v.z * dt);
    const gSun = 1.327e20 / Math.hypot(s1.r.x, s1.r.y, s1.r.z) ** 2;
    expect(jump).toBeLessThan(0.5 * (gSun + ship.accel) * dt * dt * 1.01);
    // Velocity: changed by the last 30 s of push (and the Sun's pull), nothing more.
    const dvJump = Math.hypot(s2.v.x - s1.v.x, s2.v.y - s1.v.y, s2.v.z - s1.v.z);
    expect(dvJump).toBeLessThan((gSun + ship.accel) * dt * 1.01);
    // Let go: the rock's orbit is untouched; she leaves from where she stood, at the ground's motion plus 0.25 m/s.
    const el = { ...body.def.elements! };
    const before = { r: { ...ship.r }, v: { ...ship.v } };
    ship.release();
    expect(ship.landed).toBeNull();
    expect(body.def.elements).toEqual(el);
    expect(Math.hypot(ship.r.x - before.r.x, ship.r.y - before.r.y, ship.r.z - before.r.z)).toBeLessThan(1e-6);
    expect(Math.hypot(ship.v.x - before.v.x, ship.v.y - before.v.y, ship.v.z - before.v.z)).toBeCloseTo(0.25, 6);
    // She drifts clear (the escape speed is 0.2 m/s), and the rock goes on along its new orbit.
    ship.advance(ship.t + 120);
    expect(ship.crashed).toBe(false);
    expect(ship.landed).toBeNull();
  }, 60000);

  it('plans show the pair\'s orbit round the Sun through the push', async () => {
    const { predict } = await import('./ship');
    const sys = world();
    const { ship, body } = clampAtPole(sys, 'bennu');
    const rep = pushRule(body, ship.landed!, ship.t);
    ship.nodes = [{ t: ship.t + 3600, prograde: 0, normal: 0, radial: 0, inertial: vec3(rep.axis.x * 2, rep.axis.y * 2, rep.axis.z * 2), push: true }];
    const patches = predict(ship);
    expect(patches.map((p) => p.end)).toEqual(['node', 'burn', 'orbit']);
    for (const p of patches) expect(p.parent.def.id).toBe('sun');
    // Flown, the push ends where the plan said (within a few km after an orbit's worth of... a few hours).
    const planned = patches[2];
    ship.armed = true;
    const tEnd = planned.t0 + 600;
    for (let t = ship.t; t < tEnd; ) ship.advance((t = Math.min(tEnd, t + 600)));
    const a = vec3(), b = vec3();
    stateAt(planned.el, sys.get('sun').def.mu, tEnd, a);
    stateAt(body.def.elements!, body.orbitMu, tEnd, b);
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(50);
  }, 60000);
});

describe('pushes the physics refuses', () => {
  it('never from a legs-down landing: opening the throttle lifts her off and the rock stays on its rails', () => {
    const sys = world();
    const { ship, body } = packetNear(sys, 'bennu', 1500, 30, 0);
    const p = SurfacePilot.land(ship, body, { kind: 'point', lat: 40, lon: 10 });
    fly(p, ship, 12);
    expect(ship.landed).not.toBeNull();
    expect(ship.landed!.clamped).toBeFalsy();
    expect(pushRule(body, ship.landed!, ship.t).ok).toBe(false);
    applyPairLoad(ship, GRAPPLE.mass, rockMass(body)); // even with the rock's mass counted
    const el = { ...body.def.elements! };
    ship.controls.main = 1;
    ship.advance(ship.t + 30);
    expect(body.def.elements).toEqual(el);
    expect(body.def.elements0).toBeUndefined();
    expect(ship.landed).toBeNull(); // she lifted off instead
  }, 60000);

  it('clamped at a pole, a push across the axis is refused; at the equator, one along it', () => {
    const sys = world();
    const { ship, body } = clampAtPole(sys, 'bennu');
    const pro = pushGate(body, ship.landed!, ship.t, ship.pushTarget('prograde')!);
    expect(pro.ok).toBe(false);
    expect(pro.reason).toMatch(/at a pole/);
    expect(pro.reason).toMatch(/nearer the equator/);
    // By hand, aimed prograde: the drive refuses and the rock stays on its rails.
    ship.pushAim = { dir: 'prograde', window: PUSH_WINDOW.def };
    const el = { ...body.def.elements! };
    ship.controls.main = 1;
    ship.advance(ship.t + 60);
    expect(body.def.elements).toEqual(el);
    expect(ship.controls.main).toBe(0);
    expect(ship.pushNote?.reason).toMatch(/at a pole/);
    // An armed push the same way is refused at ignition.
    const d = ship.pushTarget('prograde')!;
    ship.nodes = [{ t: ship.t + 60, prograde: 0, normal: 0, radial: 0, inertial: d, push: true }];
    ship.armed = true;
    ship.advance(ship.t + 120);
    expect(ship.burn).toBeNull();
    expect(ship.nodes).toEqual([]);
    expect(body.def.elements).toEqual(el);

    const sys2 = world();
    const eq = clampAtEquator(sys2, 'bennu');
    const ax = pushGate(eq.body, eq.ship.landed!, eq.ship.t, eq.ship.pushTarget('axis')!);
    expect(ax.ok).toBe(false);
    expect(ax.reason).toMatch(/equator/);
    expect(ax.reason).toMatch(/clamp at a pole/);
  }, 60000);

  it('with the rock\'s mass not counted, the drive refuses rather than push it at the ship\'s own acceleration', () => {
    const sys = world();
    const { ship, body } = clampAtPole(sys, 'bennu');
    applyPairLoad(ship, GRAPPLE.mass, 0);
    expect(ship.pushRefusal()).toMatch(/mass/);
    void body;
  }, 60000);
});

describe('pulsed pushing: clamped off the pole, the drive fires only in a window of the turn', () => {
  it('equatorPoint finds a square face near the equator; clamped there she sweeps the equatorial plane', () => {
    for (const id of ['bennu', 'apophis']) {
      const sys = world();
      const { ship, body } = clampAtEquator(sys, id);
      const rep = pushRule(body, ship.landed!, ship.t);
      expect(rep.ok).toBe(true);
      expect(rep.polar).toBe(false);
      // Within the 6 deg band searched, plus how far off square she met the face.
      expect(rep.offAxis / D).toBeGreaterThan(75);
      expect(rep.miss).toBeLessThan(0.5 * rep.missMax);
    }
  }, 60000);

  it('efficiency sin(θ)/θ and duty θ/π at the equator, for a direction in the plane', () => {
    const sys = world();
    const { ship, body } = clampAtEquator(sys, 'bennu');
    const f = bodyFrame(body, ship.t);
    const d = unitV(crossV(f.z, vec3(1, 0, 0))); // in the equatorial plane
    for (const deg of [10, 30, 60]) {
      const th = deg * D;
      const g = pushGate(body, ship.landed!, ship.t, d, th);
      expect(g.ok).toBe(true);
      expect(g.always).toBe(false);
      expect(g.duty).toBeCloseTo(th / Math.PI, 12);
      // Her nose sweeps a cone of half-angle `cone`: in the plane, sin(cone) of her thrust.
      expect(g.efficiency / Math.sin(g.cone)).toBeCloseTo(Math.sin(th) / th, 9);
      expect(g.share).toBeCloseTo(g.duty * g.efficiency, 12);
    }
    const g30 = pushGate(body, ship.landed!, ship.t, d);
    expect(g30.window).toBeCloseTo(30 * D, 12);
    expect(g30.duty).toBeCloseTo(1 / 6, 12);
    expect(g30.efficiency).toBeGreaterThan(0.95 * Math.sin(g30.cone));
    expect(g30.efficiency).toBeLessThan(0.955);
    // The HUD's cue: when the window opens and closes, as the rock turns.
    for (let i = 0; i < 8; i++) {
      const t = ship.t + i * 1234;
      const ph = pushPhase(body, ship.landed!, t, d, 30 * D);
      if (ph.open) {
        expect(pushPhase(body, ship.landed!, t + ph.closes - 5, d, 30 * D).open).toBe(true);
        expect(pushPhase(body, ship.landed!, t + ph.closes + 5, d, 30 * D).open).toBe(false);
      } else {
        expect(pushPhase(body, ship.landed!, t + ph.opens - 5, d, 30 * D).open).toBe(false);
        expect(pushPhase(body, ship.landed!, t + ph.opens + 5, d, 30 * D).open).toBe(true);
      }
    }
    // The window is held to its range.
    expect(pushGate(body, ship.landed!, ship.t, d, 1 * D).window).toBeCloseTo(PUSH_WINDOW.min, 12);
    expect(pushGate(body, ship.landed!, ship.t, d, 90 * D).window).toBeCloseTo(PUSH_WINDOW.max, 12);
  }, 60000);

  it('the gated impulse over one long step is the sum of many short ones', () => {
    const sys = world();
    const { ship, body } = clampAtEquator(sys, 'bennu');
    const d = ship.pushTarget('prograde')!;
    const turn = (2 * Math.PI) / (2 * Math.PI / (body.def.dayHours! * 3600));
    const span = 2.7 * turn, n = 2000, h = span / n;
    const big = vec3();
    const onBig = gatedThrust(body, ship.landed!, ship.t, span, d, 30 * D, big);
    const sum = vec3(), one = vec3();
    let on = 0;
    for (let i = 0; i < n; i++) {
      on += gatedThrust(body, ship.landed!, ship.t + i * h, h, d, 30 * D, one) / n;
      sum.x += one.x / n; sum.y += one.y / n; sum.z += one.z / n;
    }
    expect(onBig).toBeCloseTo(on, 9);
    expect(Math.hypot(big.x - sum.x, big.y - sum.y, big.z - sum.z)).toBeLessThan(1e-9);
    // Over whole turns: a sixth of the time, and sin(30)/(pi/6) of the thrust along d while firing.
    const whole = vec3();
    const onWhole = gatedThrust(body, ship.landed!, ship.t, 5 * turn, d, 30 * D, whole);
    const g = pushGate(body, ship.landed!, ship.t, d);
    expect(onWhole).toBeCloseTo(1 / 6, 9);
    expect((whole.x * d.x + whole.y * d.y + whole.z * d.z) / onWhole).toBeCloseTo(g.efficiency, 9);
  }, 60000);

  for (const id of ['bennu', 'apophis']) {
    it(`${id}: a planned 1 m/s prograde push from the equator gives the pair 1 m/s prograde, for the propellant the rocket equation says`, () => {
      const sys = world();
      const { ship, body } = clampAtEquator(sys, id);
      const t1 = ship.t + 600;
      const d = ship.pushTarget('prograde', t1)!;
      const g = pushGate(body, ship.landed!, ship.t, d);
      expect(g.ok).toBe(true);
      const rep = pushRule(body, ship.landed!, ship.t);
      ship.nodes = [{ t: t1, prograde: 0, normal: 0, radial: 0, inertial: d, push: true, window: 30 * D, aim: 'prograde' }];
      ship.armed = true;
      const planned = ship.burnDuration();
      const cost = ship.pushCost(ship.node!)!;
      expect(planned).toBe(cost.span);
      // The stretched figure dv / (accel efficiency duty), for whole windows; a short push is flown in fewer, the last trimmed.
      const stretched = 1 / (ship.accel * g.share);
      const M = rockMass(body), m0 = ship.propellant;
      const old = { ...body.def.elements! };
      const turn = body.def.dayHours! * 3600;
      // Flown in 5-minute frames until done.
      let t = ship.t, tEnd = Infinity;
      while ((ship.burn || ship.nodes.length) && t < t1 + planned + 2 * turn) {
        ship.advance((t += 300));
        if (!ship.burn && !ship.nodes.length) tEnd = ship.t;
      }
      expect(ship.burn).toBeNull();
      expect(ship.landed?.clamped).toBe(true);
      // The burn takes its span, after waiting up to a turn for the first whole window (and up to a 5-minute frame to notice the end).
      expect(tEnd - t1).toBeGreaterThan(planned - 1);
      expect(tEnd - t1).toBeLessThan(planned + turn + 300);
      const tc = ship.t + 60;
      ship.advance(tc);
      const a = vec3(), b = vec3(), va = vec3(), vb = vec3();
      stateAt(old, body.orbitMu, tc, a, va);
      stateAt(body.def.elements!, body.orbitMu, tc, b, vb);
      const dv = vec3(vb.x - va.x, vb.y - va.y, vb.z - va.z);
      const along = dv.x * d.x + dv.y * d.y + dv.z * d.z;
      const across = Math.hypot(dv.x - along * d.x, dv.y - along * d.y, dv.z - along * d.z);
      expect(along).toBeGreaterThan(0.98);
      expect(along).toBeLessThan(1.02);
      // The sideways part of the pulses is real. In the spin plane it nearly cancels, each window being centred on d. Out of it:
      // prograde leans out of the rock's equatorial plane by up to the orbit's tilt to it (Bennu 6 deg, Apophis 3), and from the
      // equator she pushes only in that plane, so the push misses d by that much, as pushGate's `side` says.
      const k = bodyFrame(body, tc).z, kd = unitV(crossV(k, d));
      expect(Math.abs(dv.x * kd.x + dv.y * kd.y + dv.z * kd.z)).toBeLessThan(0.02);
      expect(across).toBeLessThan(along * (g.side / g.efficiency) + 0.02);
      // Propellant: the rocket equation on the whole pair for the thrust actually fired, which is the 1 m/s over the efficiency
      // (and the thrusters' share for the torque). Duty costs time, not propellant.
      const used = (m0 - ship.propellant) * P_FULL; // t
      const fired = cost.firing * (1 + rep.overhead);
      expect(cost.efficiency).toBeGreaterThanOrEqual(g.efficiency * 0.999);
      const want = (M / 1000 + PACKET_DRY_MASS + GRAPPLE.mass + P_FULL * m0) * -Math.expm1(-fired / VE);
      expect(used / want).toBeGreaterThan(0.98);
      expect(used / want).toBeLessThan(1.02);
      console.log(`${id}: 1 m/s prograde from (${ship.landed!.lat.toFixed(1)}, ${ship.landed!.lon.toFixed(1)}): cone ${(g.cone / D).toFixed(1)} deg, window efficiency ${g.efficiency.toFixed(4)}, duty ${g.duty.toFixed(4)}, stretched ${(stretched / 3600).toFixed(2)} h; as flown ${cost.windows} windows, efficiency ${cost.efficiency.toFixed(4)}, duty ${cost.duty.toFixed(4)}, span ${(planned / 3600).toFixed(2)} h, flown ${((tEnd - t1) / 3600).toFixed(2)} h, delivered ${along.toFixed(4)} m/s along, ${across.toFixed(4)} across, propellant ${used.toFixed(2)} t (rocket equation ${want.toFixed(2)} t)`);
    }, 120000);
  }

  it('the same push gives the same result at small steps and at big warp steps', () => {
    const run = (frame: number) => {
      const sys = world();
      const { ship, body } = clampAtEquator(sys, 'bennu');
      // The same start for both: clamping takes the same path either way, so align the push to a fixed time.
      const t1 = Math.ceil(ship.t / 3600) * 3600 + 3600;
      const d = ship.pushTarget('prograde', t1)!;
      ship.nodes = [{ t: t1, prograde: 0, normal: 0, radial: 0, inertial: d, push: true, window: 30 * D }];
      ship.armed = true;
      const tEnd = t1 + 2 * 86400;
      for (let t = ship.t; t < tEnd; ) ship.advance((t = Math.min(tEnd, t + frame)));
      const r = vec3(), v = vec3();
      stateAt(body.def.elements!, body.orbitMu, tEnd, r, v);
      return { r, v, prop: ship.propellant, done: !ship.burn && !ship.nodes.length };
    };
    const fine = run(20), warp = run(86400);
    expect(fine.done && warp.done).toBe(true);
    console.log(`warp: 20 s frames vs 1-day frames: rock ${Math.hypot(fine.r.x - warp.r.x, fine.r.y - warp.r.y, fine.r.z - warp.r.z).toExponential(2)} m, ${Math.hypot(fine.v.x - warp.v.x, fine.v.y - warp.v.y, fine.v.z - warp.v.z).toExponential(2)} m/s apart; propellant ${Math.abs(fine.prop - warp.prop).toExponential(2)} of the tanks`);
    expect(Math.hypot(fine.r.x - warp.r.x, fine.r.y - warp.r.y, fine.r.z - warp.r.z)).toBeLessThan(1);
    expect(Math.hypot(fine.v.x - warp.v.x, fine.v.y - warp.v.y, fine.v.z - warp.v.z)).toBeLessThan(1e-5);
    expect(Math.abs(fine.prop - warp.prop)).toBeLessThan(1e-9);
  }, 120000);

  it('the hand throttle fires only in the window of its aim, and says so', () => {
    const sys = world();
    const { ship, body } = clampAtEquator(sys, 'bennu');
    ship.pushAim = { dir: 'prograde', window: 30 * D };
    const turn = body.def.dayHours! * 3600;
    const m0 = ship.dvSpent;
    let fired = 0, steps = 0;
    ship.controls.main = 1;
    for (let i = 0; i < 360; i++) {
      ship.advance(ship.t + turn / 360);
      steps++;
      if (ship.pushFiring) fired++;
    }
    ship.controls.main = 0;
    ship.advance(ship.t + 1);
    // A sixth of a turn spent firing (a step on each edge counts as firing).
    expect(fired / steps).toBeGreaterThan(1 / 6 - 0.01);
    expect(fired / steps).toBeLessThan(1 / 6 + 0.02);
    const k = 1 + pushRule(body, ship.landed!, ship.t).overhead;
    expect((ship.dvSpent - m0) / (ship.accel * turn * k)).toBeCloseTo(1 / 6, 3);
    expect(body.def.elements0).toBeDefined();
  }, 60000);

  it('plans draw the gated push where the flight goes', async () => {
    const { predict } = await import('./ship');
    const sys = world();
    const { ship, body } = clampAtEquator(sys, 'bennu');
    const t1 = ship.t + 3600;
    const d = ship.pushTarget('prograde', t1)!;
    ship.nodes = [{ t: t1, prograde: 0, normal: 0, radial: 0, inertial: vec3(d.x * 0.5, d.y * 0.5, d.z * 0.5), push: true, window: 30 * D }];
    const patches = predict(ship);
    expect(patches.map((p) => p.end)).toEqual(['node', 'burn', 'orbit']);
    // The planned burn takes the stretched time, give or take a turn.
    // From ignition: up to a turn's wait for the first whole window, then the span.
    const burnT = patches[1].t1 - patches[1].t0;
    expect(burnT).toBeGreaterThan(ship.burnDuration() - 1);
    expect(burnT).toBeLessThan(ship.burnDuration() + body.def.dayHours! * 3600);
    ship.armed = true;
    const tEnd = patches[2].t0 + 600;
    for (let t = ship.t; t < tEnd; ) ship.advance((t = Math.min(tEnd, t + 600)));
    expect(ship.burn).toBeNull();
    const a = vec3(), b = vec3();
    stateAt(patches[2].el, sys.get('sun').def.mu, tEnd, a);
    stateAt(body.def.elements!, body.orbitMu, tEnd, b);
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(50);
  }, 60000);

  it('a push in progress goes on after save and load as if never stopped', () => {
    const go = (save: boolean) => {
      const sys = world();
      const { ship, body } = clampAtEquator(sys, 'bennu');
      const t1 = Math.ceil(ship.t / 3600) * 3600 + 600;
      const d = ship.pushTarget('prograde', t1)!;
      ship.nodes = [{ t: t1, prograde: 0, normal: 0, radial: 0, inertial: d, push: true, window: 30 * D, aim: 'prograde' }];
      ship.armed = true;
      const tMid = t1 + 5 * 3600, tEnd = t1 + 2 * 86400;
      for (let t = ship.t; t < tMid; ) ship.advance((t = Math.min(tMid, t + 300)));
      expect(ship.burn).not.toBeNull();
      expect(ship.burn!.window).toBeCloseTo(30 * D, 12);
      let s = ship, rock = body;
      if (save) {
        const moved = movedRocks(sys.bodies);
        const snap = { version: SAVE_VERSION, savedAt: 0, t: ship.t, clockLag: 0, systems: [], ship: ship.snapshot(), carriers: [], berths: [], cross: null, auto: null, docking: null, surface: null,
          view: { focus: null, dist: 1, yaw: 0, pitch: 0, orbits: true }, visitors: [], moved, fleet: fleetOfOne() };
        const back = decode(encode(snap as never));
        const sys2 = world();
        restoreMovedRocks(sys2.bodies, back.moved, (id) => (sys2.has(id) ? sys2.get(id) : undefined));
        rock = sys2.get('bennu');
        s = new Ship(rock, { ...back.ship.el }, back.ship.t);
        s.restore(back.ship, (id) => sys2.get(id));
        s.grapple = GRAPPLE;
        setPairLoaded(s, GRAPPLE.mass, rockMass(rock));
        expect(s.burn).not.toBeNull();
        expect(s.burn!.window).toBeCloseTo(30 * D, 12);
        expect(s.dvLeft).toBeCloseTo(ship.dvLeft, 9);
      }
      for (let t = s.t; t < tEnd; ) s.advance((t = Math.min(tEnd, t + 300)));
      const r = vec3(), v = vec3();
      stateAt(rock.def.elements!, rock.orbitMu, tEnd, r, v);
      return { r, v, prop: s.propellant, done: !s.burn };
    };
    const a = go(false), b = go(true);
    expect(a.done && b.done).toBe(true);
    expect(Math.hypot(a.r.x - b.r.x, a.r.y - b.r.y, a.r.z - b.r.z)).toBeLessThan(1);
    expect(Math.hypot(a.v.x - b.v.x, a.v.y - b.v.y, a.v.z - b.v.z)).toBeLessThan(1e-5);
    expect(Math.abs(a.prop - b.prop)).toBeLessThan(1e-9);
  }, 120000);
});

describe('a moved rock in the save', () => {
  it('keeps its new orbit through save and load, and older saves move nothing', () => {
    const sys = world();
    const bennu = sys.get('bennu');
    const el0 = { ...bennu.def.elements! };
    const { ship } = clampAtPole(sys, 'bennu');
    const rep = pushRule(bennu, ship.landed!, ship.t);
    ship.nodes = [{ t: ship.t + 60, prograde: 0, normal: 0, radial: 0, inertial: vec3(rep.axis.x * 0.3, rep.axis.y * 0.3, rep.axis.z * 0.3), push: true }];
    ship.armed = true;
    ship.advance(ship.t + 3 * 3600);
    const moved = movedRocks(sys.bodies);
    expect(moved.map((m) => m.id)).toEqual(['bennu']);
    const el1 = { ...bennu.def.elements! };
    expect(el1).not.toEqual(el0);
    // Through the save's text.
    const snap = { version: SAVE_VERSION, savedAt: 0, t: ship.t, clockLag: 0, systems: [], ship: ship.snapshot(), carriers: [], berths: [], cross: null, auto: null, docking: null, surface: null,
      view: { focus: null, dist: 1, yaw: 0, pitch: 0, orbits: true }, visitors: [], moved, fleet: fleetOfOne() };
    const back = decode(encode(snap as never));
    expect(back.moved).toEqual(moved);
    // Into a fresh world, where Bennu is on its own orbit, and back again.
    const sys2 = world();
    const changed = restoreMovedRocks(sys2.bodies, back.moved, (id) => (sys2.has(id) ? sys2.get(id) : undefined));
    expect(changed.map((b) => b.def.id)).toEqual(['bennu']);
    expect(sys2.get('bennu').def.elements).toEqual(el1);
    expect(sys2.get('bennu').def.elements0).toEqual(el0);
    sys2.update(ship.t);
    sys.update(ship.t);
    expect(sys2.get('bennu').pos.x).toBe(sys.get('bennu').pos.x);
    // A save with nothing moved puts a moved rock back on its own orbit.
    restoreMovedRocks(sys2.bodies, [], (id) => (sys2.has(id) ? sys2.get(id) : undefined));
    expect(sys2.get('bennu').def.elements).toEqual(el0);
    expect(sys2.get('bennu').def.elements0).toBeUndefined();
    // A version-3 save (before rocks could move) migrates to none moved.
    expect(MIGRATIONS[3]).toBeDefined();
    const v3 = { ...snap, version: 3 } as Record<string, unknown>;
    delete v3.moved;
    expect(migrate(v3).moved).toEqual([]);
  }, 60000);
});
