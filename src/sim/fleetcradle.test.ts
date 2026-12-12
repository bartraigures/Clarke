// The cradle and the ground, and refuelling a carried pinnace from her
// host's hold (src/sim/fleet.ts): the surface autopilots refuse a host with a
// ship on her cradle; a touchdown by hand tears it off and wrecks it; an old
// save in that state is mended on load; water in the hold fills her tanks.
import { describe, expect, it } from 'vitest';
import { vec3, type Vec3 } from './kepler';
import { qmul } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { createEconomy, dvSpentAt, type Economy } from './trade';
import { CRADLE_TEAR_DAMAGE, Fleet, SET_DOWN_OFF, type FleetSnap } from './fleet';
import { SHIP_CLASSES, propellantOf } from './shipclass';
import { decode, encode, placesOf, resolveSnapshot, takeSnapshot, SectionRegistry } from '../save';
import { SurfacePilot } from './surfacepilot';
import { UPRIGHT, fromLocal, meanGround, pointFrame, settle } from './surface';

const T0 = 8.1e8;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** A Packet bought a pinnace at High Dock (on her cradle), then put in a 100 km lunar orbit. */
function setup(water = 0) {
  const sys = new System(SOL);
  sys.update(T0);
  const econ: { e: Economy } = { e: createEconomy({ credits: 3e6 }) };
  const earth = sys.get('earth'), moon = sys.get('moon'), highdock = sys.get('highdock');
  const ship = new Ship(earth, { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
  const ground = meanGround(moon);
  ship.groundOf = (b) => (b === moon ? ground : null);
  const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id));
  Fleet.dockAt(ship, highdock, fleet.freePort(highdock)!);
  const q = fleet.buy('lander', highdock, T0, true);
  expect(q.ok).toBe(true);
  if (water > 0) econ.e.account.hold.push({ good: 'water', units: water, paid: 14 * water });
  const host = fleet.current, pin = fleet.ships[q.index!];
  fleet.reload(host);
  // Into a low, round, equatorial lunar orbit.
  const r = moon.def.radius + 1e5;
  ship.undock(vec3());
  ship.place(moon, vec3(r, 0, 0), vec3(0, Math.sqrt(moon.def.mu / r), 0), T0);
  fleet.advance(T0);
  return { sys, econ, ship, fleet, moon, earth, highdock, host, pin, ground, index: q.index! };
}

/** The host's total mass, tonnes: dry, hold, fittings, the ship on her cradle, and her propellant. */
const hostMass = (f: ReturnType<typeof setup>) => SHIP_CLASSES.packet.dryTonnes + f.fleet.loadOf(f.host) + propellantOf(SHIP_CLASSES.packet) * f.ship.propellant;

describe('refuelling a pinnace from her host\'s hold', () => {
  it('fills her tanks from the water aboard, tonne for tonne, the host\'s mass unchanged but for the caloric', () => {
    const f = setup(50);
    const L = SHIP_CLASSES.lander, P = propellantOf(L);
    f.pin.ship.dvSpent = dvSpentAt(f.pin.ship, 0.2);
    f.fleet.reload(f.host);
    expect(f.pin.ship.propellant).toBeCloseTo(0.2, 12);
    const m0 = hostMass(f), dv0 = f.pin.ship.dvLeft, hostDv0 = f.ship.dvLeft, hostCap0 = f.ship.dvCapacity, accel0 = f.ship.accel;
    expect(f.fleet.waterAboard(f.host)).toBe(50);
    const quote = f.fleet.refuelFromHost(f.index, Infinity, false);
    expect(quote.ok).toBe(true);
    expect(f.fleet.waterAboard(f.host)).toBe(50); // a quote moves nothing
    const r = f.fleet.refuelFromHost(f.index);
    expect(r.ok).toBe(true);
    // Full, and the hold has lost exactly what went in.
    expect(f.pin.ship.propellant).toBeCloseTo(1, 12);
    expect(r.tonnes).toBeCloseTo(0.8 * P, 9);
    expect(f.fleet.waterAboard(f.host)).toBeCloseTo(50 - 0.8 * P, 9);
    expect(f.econ.e.account.hold[0].paid).toBeCloseTo(14 * (50 - 0.8 * P), 6);
    // Caloric at 10 km/s: (1e4 / 1e7)^2 of the torch's 2%, a gram or so for the fill, out of the host's tanks.
    expect(r.caloricTonnes).toBeGreaterThan(0);
    expect(r.caloricTonnes).toBeLessThan(1e-5);
    expect(m0 - hostMass(f)).toBeCloseTo(r.caloricTonnes, 9);
    // Delta-v: hers up to the full-tank figure; the host's the same, her capacity and drive unchanged.
    expect(f.pin.ship.dvLeft).toBeGreaterThan(dv0 + 3000);
    expect(f.pin.ship.dvLeft).toBeCloseTo(f.pin.ship.dvCapacity, 6);
    expect(f.ship.dvCapacity).toBeCloseTo(hostCap0, 3);
    expect(f.ship.accel).toBeCloseTo(accel0, 9);
    expect(hostDv0 - f.ship.dvLeft).toBeLessThan(1);
    // Full now: refused.
    expect(f.fleet.refuelFromHost(f.index).reason).toMatch(/full/);
  });

  it('takes what water there is, or as much as asked for', () => {
    const f = setup(5);
    f.pin.ship.dvSpent = dvSpentAt(f.pin.ship, 0);
    f.fleet.reload(f.host);
    expect(f.fleet.refuelFromHost(f.index, 2).tonnes).toBeCloseTo(2, 9);
    const r = f.fleet.refuelFromHost(f.index);
    expect(r.tonnes).toBeCloseTo(3, 9);
    expect(f.econ.e.account.hold).toEqual([]);
    expect(f.pin.ship.propellant).toBeCloseTo(5 / propellantOf(SHIP_CLASSES.lander), 9);
    expect(f.fleet.refuelFromHost(f.index).reason).toMatch(/No water/);
  });

  it('is refused off the cradle', () => {
    const f = setup(50);
    f.pin.ship.dvSpent = dvSpentAt(f.pin.ship, 0.2);
    f.fleet.reload(f.host);
    expect(f.fleet.launch(f.index)).toBe(f.index);
    const r = f.fleet.refuelFromHost(f.index);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not on a cradle/);
    expect(f.fleet.waterAboard(f.host)).toBe(50);
  });
});

describe('no landing with a ship on the cradle', () => {
  it('the landing and climbing autopilots refuse, until she is launched', () => {
    const f = setup();
    expect(f.ship.carrying).toBe('Pinnace 1');
    expect(() => SurfacePilot.land(f.ship, f.moon, { kind: 'point', lat: 0, lon: 30 })).toThrow(/Launch Pinnace 1 first \(or stow her at a station\): the cradle can't carry her through a landing/);
    expect(() => SurfacePilot.ascend(f.ship, f.moon)).toThrow(/Launch Pinnace 1 first/);
    expect(f.fleet.launch(f.index)).toBe(f.index);
    f.fleet.switchTo(0);
    expect(f.ship.carrying).toBeNull();
    expect(() => SurfacePilot.land(f.ship, f.moon, { kind: 'point', lat: 0, lon: 30 })).not.toThrow(/Launch/);
  });

  it('stowed at a station instead: she is docked at a free port there, off the cradle', () => {
    const f = setup();
    expect(f.fleet.stow(f.index)).toMatch(/not docked/);
    Fleet.dockAt(f.ship, f.highdock, f.fleet.freePort(f.highdock)!);
    expect(f.fleet.stow(f.index)).toBeNull();
    expect(f.pin.carriedBy).toBeNull();
    expect(f.pin.ship.docked?.station).toBe(f.highdock);
    expect(f.ship.carrying).toBeNull();
    expect(f.ship.accel).toBe(9.81);
  });

  it('a touchdown by hand tears the cradle off: the pinnace falls and is wrecked beside her, and the host is damaged', () => {
    const f = setup();
    const foot = SHIP_CLASSES.packet.legs!.foot;
    // Upright, legs down, 1.5 m over the ground and coming down at 1 m/s.
    const t = T0 + 10, fr = pointFrame(f.moon, 0, 30, f.moon.def.radius, t);
    const s = fromLocal(fr, vec3(0, 0, foot + 1.5), vec3(0, 0, -1));
    f.ship.place(f.moon, s.r, s.v, t);
    f.ship.q = qmul(fr.q, UPRIGHT);
    f.ship.gear = true;
    f.ship.setFree(true);
    f.ship.advance(t + 5);
    expect(f.ship.landed).not.toBeNull();
    expect(f.ship.crashed).toBe(false);
    const hull = f.ship.hull;
    const news = f.fleet.advance(f.ship.t);
    expect(news).toHaveLength(1);
    expect(news[0]).toMatch(/tore the cradle's pylon out of her keel/);
    expect(news[0]).toMatch(/Pinnace 1 fell 46 m/);
    expect(f.pin.carriedBy).toBeNull();
    expect(f.pin.ship.crashed).toBe(true);
    expect(f.pin.ship.hull).toBe(0);
    expect(f.pin.ship.landed).not.toBeNull();
    expect(f.fleet.where(f.pin)).toBe('wrecked on Moon');
    expect(f.ship.hull).toBeCloseTo(hull - CRADLE_TEAR_DAMAGE, 12);
    expect(f.ship.accel).toBe(9.81); // her mass is off the host
    expect(f.ship.carrying).toBeNull();
    // Lying on the ground beside her, about SET_DOWN_OFF m from her axis.
    const off = gap(f.pin.ship.r, f.ship.r);
    expect(off).toBeGreaterThan(SET_DOWN_OFF);
    expect(off).toBeLessThan(Math.hypot(SET_DOWN_OFF, foot) + 1);
    expect(len(f.pin.ship.r) - f.moon.def.radius).toBeLessThan(6);
    // She stays put.
    const r0 = { ...f.pin.ship.r };
    f.ship.advance(t + 65);
    expect(f.fleet.advance(f.ship.t)).toEqual([]);
    expect(gap(f.pin.ship.r, f.ship.r)).toBeCloseTo(off, 3);
    expect(gap(f.pin.ship.r, r0)).toBeGreaterThan(0); // carried round by the turning Moon
  });

  it('a save with a landed host and a ship on her cradle loads with the ship set down beside her, sound', () => {
    const f = setup();
    // The state an older game could reach: landed on the Moon with the pinnace still on the cradle.
    f.ship.land(settle(f.moon, f.ship.t, f.ship.r, f.ship.q, f.ground, SHIP_CLASSES.packet.legs!));
    expect(f.pin.carriedBy).toBe(f.host.id);
    const snap = takeSnapshot({
      t: f.ship.t, clockLag: 0, systems: [], ship: f.ship.snapshot(), carriers: placesOf([]), berths: [], cross: null, auto: null, docking: null,
      visitors: [], moved: [], fleet: f.fleet.snapshot(), view: { focus: null, dist: 190, yaw: 0, pitch: 0, orbits: true },
    }, new SectionRegistry(), 1);
    const back = decode(encode(snap));
    const sys = new System(SOL);
    sys.update(f.ship.t);
    const find = (id: string) => { try { return sys.get(id); } catch { return undefined; } };
    const get = resolveSnapshot(back, { ensureStar: () => undefined, find });
    const cockpit = new Ship(sys.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
    cockpit.restore(back.ship, get);
    const econ = createEconomy({ credits: 1 });
    const g = new Fleet(cockpit, () => econ.account, get);
    g.restore(back.fleet as FleetSnap, cockpit);
    const pin = g.ships[1], host = g.ships[0];
    expect(host.ship.landed).not.toBeNull();
    expect(pin.carriedBy).toBeNull();
    expect(pin.ship.crashed).toBe(false);
    expect(pin.ship.hull).toBe(1);
    expect(host.ship.hull).toBe(1);
    expect(pin.ship.landed?.height).toBe(SHIP_CLASSES.lander.legs!.foot);
    expect(g.where(pin)).toBe('landed on Moon');
    expect(host.ship.carrying).toBeNull();
    expect(host.ship.accel).toBe(9.81);
    const off = gap(pin.ship.r, host.ship.r);
    expect(off).toBeGreaterThan(SET_DOWN_OFF - 1);
    expect(off).toBeLessThan(Math.hypot(SET_DOWN_OFF, SHIP_CLASSES.packet.legs!.foot) + 1);
    // Upright: her nose along local up.
    const up = vec3(pin.ship.r.x / len(pin.ship.r), pin.ship.r.y / len(pin.ship.r), pin.ship.r.z / len(pin.ship.r));
    const q = pin.ship.q, nose = vec3(1 - 2 * (q[1] * q[1] + q[2] * q[2]), 2 * (q[0] * q[1] + q[2] * q[3]), 2 * (q[0] * q[2] - q[1] * q[3]));
    expect(nose.x * up.x + nose.y * up.y + nose.z * up.z).toBeGreaterThan(0.999);
    // And the autopilot will fly the host now.
    expect(() => SurfacePilot.ascend(host.ship, host.ship.parent)).not.toThrow(/Launch/);
  });
});
