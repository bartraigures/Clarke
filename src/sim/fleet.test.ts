// Ship ownership (fleet.ts) and the ship classes (shipclass.ts): ships not
// flown keep their true state, switching keeps both states, money moves right
// at a yard, a fleet survives a save (and a version 4 save becomes a fleet of
// one), a carried pinnace's mass is the host's, and launch and recovery work.
import { describe, expect, it } from 'vitest';
import { elementsFromState, periapsis, stateAt, vec3, type Vec3 } from './kepler';
import { qFromAxes, qmul, qrotate } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { createEconomy, type Economy } from './trade';
import { CRADLE, Fleet, cradleOrigin, fleetOfOne, type FleetSnap } from './fleet';
import { SHIP_CLASSES, classFigures, propellantOf, resaleOf } from './shipclass';
import { applyPairLoad } from './grapple';
import { SHIP_PORT } from './docking';
import { decode, encode, migrate, placesOf, resolveSnapshot, takeSnapshot, SectionRegistry, SAVE_VERSION } from '../save';
import { SurfacePilot, ascentNeed, choosePad, descentNeed } from './surfacepilot';
import { heightMapGround, registerSites, sitesOn, descentFor, terrainOf } from './landings';
import { installedHeightMap } from './testmaps';
import { systemSites, type GeneratedSite } from './worldground';
import { bodyFrame, pointFrame, TOUCHDOWN } from './surface';

const T0 = 8.1e8;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Sol, an economy with a fat purse, and a Packet in a 400 km Earth orbit, flown. */
function setup(credits = 3e6) {
  const sys = new System(SOL);
  sys.update(T0);
  const econ: { e: Economy } = { e: createEconomy({ credits }) };
  const earth = sys.get('earth');
  const ship = new Ship(earth, { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
  const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id));
  return { sys, econ, ship, fleet, earth, highdock: sys.get('highdock') };
}

/** Dock the flown ship at a station's free port, as a capture would. */
function dockFlown(f: ReturnType<typeof setup>, station: Body) {
  const port = f.fleet.freePort(station)!;
  const nose = vec3(-port.axis.x, -port.axis.y, -port.axis.z);
  const ref = Math.abs(nose.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
  const side = vec3(ref.y * nose.z - ref.z * nose.y, ref.z * nose.x - ref.x * nose.z, ref.x * nose.y - ref.y * nose.x);
  const m = len(side); side.x /= m; side.y /= m; side.z /= m;
  const up = vec3(nose.y * side.z - nose.z * side.y, nose.z * side.x - nose.x * side.z, nose.x * side.y - nose.y * side.x);
  const s = f.ship;
  s.parent = station.parent!;
  s.q = qFromAxes(nose, side, up);
  const tip = qrotate(s.q, (s.port ?? SHIP_PORT).pos, vec3());
  s.dock(station, vec3(port.pos.x - tip.x, port.pos.y - tip.y, port.pos.z - tip.z));
}

describe('ship classes', () => {
  it('the Packet\'s figures are exactly what loading.ts and grapple.ts gave her, laden or not', () => {
    const P = SHIP_CLASSES.packet;
    const a = { accel: 9.81, dvCapacity: P.tank.dvCapacity, dvSpent: 1.2e6, exhaustVelocity: 1e7, clampMass: 0 };
    applyPairLoad(a, 140, 3e8);
    const f = classFigures(P, 140, 3e5);
    expect(f.accel).toBeCloseTo(a.accel, 12);
    expect(f.dvCapacity).toBeCloseTo(a.dvCapacity, 6);
    expect(classFigures(P, 0).dvCapacity).toBe(P.tank.dvCapacity);
    expect(classFigures(P, 0).accel).toBe(9.81);
  });

  it('the hoy is sim/tug.ts\'s tug; the pinnace makes laden round trips to the Moon and Ceres, and lands on Mars only to refuel', () => {
    const H = SHIP_CLASSES.hoy, L = SHIP_CLASSES.lander;
    expect(H.dryTonnes).toBe(150);
    expect(propellantOf(H)).toBeCloseTo(300, 6);
    expect(H.accel).toBeCloseTo(4e6 / 450e3, 9);
    expect(H.tank.dvCapacity / 1000).toBeCloseTo(131.8, 1);
    expect(H.fits.grapple).toBe(true);
    expect(L.dryTonnes).toBe(45);
    expect(L.holdTonnes).toBe(20);
    // The reaction-mass drive: 37 t of hydrogen at 10 km/s, 4.5 km/s laden, fixed thrust.
    expect(L.tank.exhaustVelocity).toBe(1e4);
    expect(propellantOf(L)).toBeCloseTo(37, 6);
    expect(L.fixedThrust).toBe(true);
    const laden = classFigures(L, L.holdTonnes);
    expect(laden.dvCapacity).toBeGreaterThan(4500);
    expect(laden.dvCapacity).toBeLessThan(4600);
    const sys = new System(SOL);
    const round = (id: string) => {
      const b = sys.get(id);
      return descentNeed(b, b.def.radius + 50e3) + ascentNeed(b, 50e3);
    };
    for (const id of ['moon', 'mars', 'ceres']) {
      const b = sys.get(id).def, g = b.mu / b.radius ** 2;
      // Fully fuelled and laden (20 t aboard), she lifts at over three times her weight.
      expect(laden.accel / g).toBeGreaterThan(3);
      // ...and has the propellant to come down from orbit.
      expect(laden.dvCapacity).toBeGreaterThan(descentNeed(sys.get(id), b.radius + 50e3));
    }
    // Down and back up laden on one fill: the Moon and Ceres yes; Mars (powered both ways, no air yet) no.
    expect(laden.dvCapacity).toBeGreaterThan(round('moon'));
    expect(laden.dvCapacity).toBeGreaterThan(3 * round('ceres'));
    expect(laden.dvCapacity).toBeLessThan(round('mars'));
    // Prices: the Packet is the dearest; resale 70% less hull damage.
    expect(SHIP_CLASSES.packet.price).toBeGreaterThan(H.price);
    expect(H.price).toBeGreaterThan(L.price);
    expect(resaleOf(H, 1)).toBe(126000);
    expect(resaleOf(H, 0.5)).toBe(63000);
  });
});

describe('the fleet', () => {
  it('buying and selling move money right; a bought ship starts docked at the station', () => {
    const f = setup(500_000);
    dockFlown(f, f.highdock);
    const a = f.econ.e.account;
    expect(f.fleet.buy('packet', f.highdock, T0, true, false).ok).toBe(false); // 1.5 M: too dear
    expect(f.fleet.buy('hoy', f.highdock, T0, false).ok).toBe(false); // no yard
    const q = f.fleet.buy('hoy', f.highdock, T0, true);
    expect(q.ok).toBe(true);
    expect(a.credits).toBe(500_000 - 180_000);
    const hoy = f.fleet.ships[q.index!];
    expect(hoy.ship.docked?.station).toBe(f.highdock);
    expect(hoy.ship.propellant).toBeCloseTo(1, 12);
    expect(hoy.stores.holdCapacity).toBe(10);
    // Not on the flown ship's port.
    expect(gap(hoy.ship.docked!.offset, f.ship.docked!.offset)).toBeGreaterThan(20);
    // Selling: 70%, less hull damage.
    hoy.ship.hull = 0.8;
    expect(f.fleet.sell(q.index!, f.highdock, T0, true).ok).toBe(true);
    expect(a.credits).toBe(500_000 - 180_000 + Math.round(0.7 * 180_000 * 0.8));
    expect(f.fleet.ships.length).toBe(1);
    // The flown ship cannot be sold.
    expect(f.fleet.sell(0, f.highdock, T0, true).ok).toBe(false);
  });

  it('ships not flown keep their Kepler orbits, docked ones stay with their station, and switching keeps both states', () => {
    const f = setup();
    const el0 = { ...f.ship.el };
    // Buy a hoy at High Dock, with the Packet away in her own orbit (as if bought while she was docked there, then undocked).
    const packetState = f.ship.snapshot();
    dockFlown(f, f.highdock);
    const q = f.fleet.buy('hoy', f.highdock, T0, true);
    f.ship.restore(packetState, (id) => f.sys.get(id));
    const H = SHIP_CLASSES.hoy;
    // Fly the hoy: the cockpit becomes her, the Packet goes on her rails.
    expect(f.fleet.switchTo(q.index!)).toBeNull();
    expect(f.fleet.cockpit).toBe(f.ship);
    expect(f.ship.docked?.station).toBe(f.highdock);
    expect(f.ship.accel).toBeCloseTo(H.accel, 12);
    expect(f.ship.port?.pos.x).toBe(17);
    expect(f.ship.legs).toBeNull();
    expect(f.econ.e.account.holdCapacity).toBe(10);
    const packet = f.fleet.ships[0];
    expect(packet.ship).not.toBe(f.ship);
    expect(packet.ship.accel).toBe(9.81);
    expect(packet.stores.holdCapacity).toBe(300);
    // Ten days on: the Packet exactly where Kepler puts her; the hoy still on her port.
    const t1 = T0 + 10 * 86400;
    f.sys.update(t1);
    f.ship.advance(t1);
    f.fleet.advance(t1);
    const r = vec3(), v = vec3();
    stateAt(el0, f.earth.def.mu, t1, r, v);
    expect(gap(packet.ship.r, r)).toBeLessThan(1e-3 * len(r));
    expect(gap(packet.ship.v, v)).toBeLessThan(1e-3 * len(v));
    expect(packet.ship.t).toBe(t1);
    const hd = vec3();
    stateAt(f.highdock.def.elements!, f.highdock.orbitMu, t1, hd);
    const off = f.ship.docked!.offset;
    expect(gap(f.ship.r, vec3(hd.x + off.x, hd.y + off.y, hd.z + off.z))).toBeLessThan(1e-3);
    // Back to the Packet: she is as she was, and the hoy left docked.
    const before = packet.ship.snapshot();
    expect(f.fleet.switchTo(0)).toBeNull();
    expect(gap(f.ship.r, before.r)).toBe(0);
    expect(f.ship.accel).toBe(9.81);
    expect(f.ship.port).toBe(SHIP_PORT);
    expect(f.fleet.ships[1].ship.docked?.station).toBe(f.highdock);
    expect(f.econ.e.account.holdCapacity).toBe(300);
  });

  it('switching is refused under power; a ship in free flight goes on her rails', () => {
    const f = setup();
    dockFlown(f, f.highdock);
    const q = f.fleet.buy('lander', f.highdock, T0, true);
    // (bought docked to the Packet's cradle? No: buy puts a pinnace on the flown ship's cradle when it is free.)
    expect(f.fleet.ships[q.index!].carriedBy).toBe('s1');
    expect(f.fleet.switchTo(q.index!)).toMatch(/cradle/);
    f.ship.undock(vec3(0, 0, 0.2));
    f.ship.controls.main = 0.5;
    const h = f.fleet.buy('hoy', f.highdock, T0, true);
    expect(h.ok).toBe(true);
    expect(f.fleet.switchTo(h.index!)).toMatch(/throttle/);
    f.ship.controls.main = 0;
    expect(f.ship.free).toBe(true);
    expect(f.fleet.switchTo(h.index!)).toBeNull();
    expect(f.fleet.ships[0].ship.free).toBe(false);
  });

  it('a carried pinnace\'s mass is in her host\'s drive and tanks, with the same propellant', () => {
    const f = setup();
    dockFlown(f, f.highdock);
    f.ship.dvSpent = 3e6;
    const fill = f.ship.propellant;
    const P = SHIP_CLASSES.packet, L = SHIP_CLASSES.lander;
    const q = f.fleet.hire(f.highdock, T0, true);
    expect(q.ok).toBe(true);
    const pin = f.fleet.ships[q.index!];
    expect(pin.carriedBy).toBe(f.fleet.current.id);
    expect(pin.hire?.rate).toBe(150);
    const m = L.dryTonnes + propellantOf(L);
    expect(f.fleet.carriedMass(f.fleet.current)).toBeCloseTo(m, 9);
    const fig = classFigures(P, m);
    expect(f.ship.accel).toBeCloseTo(fig.accel, 12);
    expect(f.ship.dvCapacity).toBeCloseTo(fig.dvCapacity, 3);
    expect(f.ship.accel).toBeLessThan(9.81);
    expect(f.ship.propellant).toBeCloseTo(fill, 12);
    // She rides the cradle: her port face on it, upside down under the keel.
    const tip = qrotate(pin.ship.q, L.port.pos, vec3());
    const c = qrotate(f.ship.q, CRADLE.pos, vec3());
    expect(gap(vec3(pin.ship.r.x + tip.x, pin.ship.r.y + tip.y, pin.ship.r.z + tip.z), vec3(f.ship.r.x + c.x, f.ship.r.y + c.y, f.ship.r.z + c.z))).toBeLessThan(1e-6);
    expect(cradleOrigin('lander').z).toBeCloseTo(-11.5 - 17.4, 9);
    // Handing her back after two and a half days costs three days.
    const credits = f.econ.e.account.credits;
    expect(f.fleet.sell(q.index!, f.highdock, T0 + 2.5 * 86400, true).credits).toBe(-450);
    expect(f.econ.e.account.credits).toBe(credits - 450);
    expect(f.ship.accel).toBe(9.81);
  });

  it('launch off the cradle in orbit, and recovery by docking back onto it', () => {
    const f = setup();
    dockFlown(f, f.highdock);
    const q = f.fleet.buy('lander', f.highdock, T0, true);
    const host = f.fleet.current, pin = f.fleet.ships[q.index!];
    // Not while docked.
    expect(f.fleet.launch(q.index!)).toMatch(/docked/);
    // Out in open orbit.
    const r = vec3(f.earth.def.radius + 4e5, 0, 0), v = vec3(0, Math.sqrt(f.earth.def.mu / len(r)), 0);
    f.ship.place(f.earth, r, v, T0);
    f.fleet.reload(host);
    const laden = f.ship.accel;
    expect(f.fleet.launch(q.index!)).toBe(q.index!);
    expect(pin.carriedBy).toBeNull();
    expect(f.ship.accel).toBe(9.81);
    expect(laden).toBeLessThan(9.81);
    // She drifts off at 0.3 m/s straight out of the cradle (down from the keel).
    const out = qrotate(f.ship.q, CRADLE.axis, vec3());
    const dv = vec3(pin.ship.v.x - f.ship.v.x, pin.ship.v.y - f.ship.v.y, pin.ship.v.z - f.ship.v.z);
    expect(dv.x * out.x + dv.y * out.y + dv.z * out.z).toBeCloseTo(0.3, 6);
    // Fly her; a minute on she is 18 m clear and coasting on her own rails.
    expect(f.fleet.switchTo(q.index!)).toBeNull();
    const t1 = T0 + 60;
    f.ship.advance(t1);
    f.fleet.advance(t1);
    const hostShip = host.ship;
    const ap = f.fleet.cradleApproach()!;
    expect(ap.host).toBe(host);
    expect(ap.range).toBeGreaterThan(15);
    expect(ap.range).toBeLessThan(21);
    // Too fast: she bounces.
    const put = (closing: number) => {
      const c = qrotate(hostShip.q, CRADLE.pos, vec3()), ax = qrotate(hostShip.q, CRADLE.axis, vec3());
      f.ship.q = qmul(hostShip.q, CRADLE.q);
      const tip = qrotate(f.ship.q, SHIP_CLASSES.lander.port.pos, vec3());
      const at = vec3(hostShip.r.x + c.x + 0.5 * ax.x - tip.x, hostShip.r.y + c.y + 0.5 * ax.y - tip.y, hostShip.r.z + c.z + 0.5 * ax.z - tip.z);
      const vv = vec3(hostShip.v.x - closing * ax.x, hostShip.v.y - closing * ax.y, hostShip.v.z - closing * ax.z);
      f.ship.place(hostShip.parent, at, vv, hostShip.t);
      f.ship.q = qmul(hostShip.q, CRADLE.q);
      f.ship.setFree(true);
    };
    put(1.5);
    expect(f.fleet.cradleContact()).toBe('bumped');
    expect(f.fleet.current).toBe(pin);
    // Slow and straight: she latches, and her host is flown again with her mass aboard.
    put(0.1);
    expect(f.fleet.cradleContact()).toBe('recovered');
    expect(f.fleet.current).toBe(host);
    expect(pin.carriedBy).toBe(host.id);
    expect(f.ship.accel).toBeCloseTo(laden, 9);
    expect(f.fleet.switchTo(f.fleet.ships.indexOf(pin))).toMatch(/cradle/);
  });

  it('a fleet goes through a save and back, and a version 4 save is a fleet of one', () => {
    const f = setup();
    dockFlown(f, f.highdock);
    const h = f.fleet.buy('hoy', f.highdock, T0, true);
    f.fleet.buy('lander', f.highdock, T0, true); // on the Packet's cradle
    f.fleet.rename(h.index!, 'Patience');
    f.fleet.switchTo(h.index!); // fly the hoy; her (empty) hold is the account's
    f.econ.e.account.hold.push({ good: 'water', units: 4, paid: 50 });
    f.fleet.switchTo(0);
    const snap = takeSnapshot({
      t: T0, clockLag: 0, systems: [], ship: f.ship.snapshot(), carriers: placesOf([]), berths: [], cross: null, auto: null, docking: null,
      visitors: [], moved: [], fleet: f.fleet.snapshot(), view: { focus: null, dist: 190, yaw: 0, pitch: 0, orbits: true },
    }, new SectionRegistry(), 1);
    expect(snap.version).toBe(SAVE_VERSION);
    const back = decode(encode(snap));
    const sys = new System(SOL);
    sys.update(T0);
    const find = (id: string) => { try { return sys.get(id); } catch { return undefined; } };
    const get = resolveSnapshot(back, { ensureStar: () => undefined, find });
    const cockpit = new Ship(sys.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
    cockpit.restore(back.ship, get);
    const econ = createEconomy({ credits: 1 });
    const g = new Fleet(cockpit, () => econ.account, get);
    g.restore(back.fleet as FleetSnap, cockpit);
    expect(g.ships.map((s) => [s.name, s.cls, s.carriedBy])).toEqual([['Packet', 'packet', null], ['Patience', 'hoy', null], ['Pinnace 1', 'lander', 's1']]);
    expect(g.ships[1].ship.docked?.station.def.id).toBe('highdock');
    expect(gap(g.ships[1].ship.r, f.fleet.ships[1].ship.r)).toBeLessThan(1e-6);
    expect(g.ships[1].stores.hold).toEqual([{ good: 'water', units: 4, paid: 50 }]);
    expect(g.ships[1].ship.accel).toBeLessThan(SHIP_CLASSES.hoy.accel); // 4 t of water aboard
    expect(g.ships[2].ship.port?.pos.x).toBe(17.4);
    // A version 4 save: the fleet is the one Packet.
    const v4 = JSON.parse(encode(snap));
    delete v4.fleet;
    v4.version = 4;
    const m = migrate(v4);
    expect(m.fleet).toEqual(fleetOfOne());
    // A damaged fleet is refused.
    expect(() => migrate({ ...JSON.parse(encode(snap)), fleet: { ...snap.fleet, active: 7 } })).toThrow(/fleet/);
  });
});

describe('the pinnace on Mars, flown by the landing autopilot', () => {
  it('down from orbit onto Fairlead Strand\'s pad and back up', () => {
    const sys = new System(SOL);
    const t = 4.2e8;
    sys.update(t);
    registerSites(systemSites({ defs: SOL }));
    const body = sys.get('mars');
    const site = sitesOn('mars')[0] as GeneratedSite;
    const ground = heightMapGround(body.def, installedHeightMap('mars')); // MOLA's Mars, as main.ts builds it
    const L = SHIP_CLASSES.lander;
    // A pinnace in a circular equatorial orbit over the site, nose prograde.
    const f = bodyFrame(body, t), up = pointFrame(body, site.lat, site.lon, 0, t).up, z = f.z;
    const e = vec3(z.y * up.z - z.z * up.y, z.z * up.x - z.x * up.z, z.x * up.y - z.y * up.x);
    const em = len(e); e.x /= em; e.y /= em; e.z /= em;
    const ro = body.def.radius + descentFor(body, site.groundRadius, L.accel).orbit, vc = Math.sqrt(body.def.mu / ro), a = -2.4;
    const r = vec3((up.x * Math.cos(a) + e.x * Math.sin(a)) * ro, (up.y * Math.cos(a) + e.y * Math.sin(a)) * ro, (up.z * Math.cos(a) + e.z * Math.sin(a)) * ro);
    const v = vec3((-up.x * Math.sin(a) + e.x * Math.cos(a)) * vc, (-up.y * Math.sin(a) + e.y * Math.cos(a)) * vc, (-up.z * Math.sin(a) + e.z * Math.cos(a)) * vc);
    const ship = new Ship(body, elementsFromState(r, v, body.def.mu, t), t);
    ship.groundOf = (b) => (b === body ? ground : null);
    const econ = createEconomy();
    const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id), 'lander');
    expect(fleet.current.cls).toBe('lander');
    expect(ship.accel).toBeCloseTo(L.accel, 12);
    const n = vec3(v.x / vc, v.y / vc, v.z / vc), ru = vec3(r.x / ro, r.y / ro, r.z / ro);
    const side = vec3(ru.y * n.z - ru.z * n.y, ru.z * n.x - ru.x * n.z, ru.x * n.y - ru.y * n.x);
    ship.q = qFromAxes(n, side, vec3(n.y * side.z - n.z * side.y, n.z * side.x - n.x * side.z, n.x * side.y - n.y * side.x));
    const fly = (p: SurfacePilot, tMax: number) => {
      const t0 = ship.t;
      while (!p.done && ship.t - t0 < tMax) p.flyTo(ship.t + (ship.groundClearance(ground) < 3000 ? 1 : 60));
    };
    const pad = choosePad(site, ship, body)!;
    const p = SurfacePilot.land(ship, body, { kind: 'pad', site: site.id, pad: pad.id });
    fly(p, 12 * 3600);
    const td = ship.touchdown;
    expect(p.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(td?.kind).toBe('pad');
    expect(td!.down).toBeLessThanOrEqual(TOUCHDOWN.down);
    // Standing on her own legs: her origin 11 m over the ground.
    expect(ship.landed?.height).toBeCloseTo(L.legs!.foot, 0);
    // Not enough left to climb back: refused, with the reason. Refuelled at the base, she goes.
    expect(() => SurfacePilot.ascend(ship, body)).toThrow(/Not enough propellant to reach orbit/);
    expect(ship.propellant).toBeLessThan(0.5);
    ship.refuel();
    const a2 = SurfacePilot.ascend(ship, body);
    fly(a2, 4 * 3600);
    expect(a2.done && !a2.failed).toBe(true);
    expect(periapsis(ship.el) - body.def.radius).toBeGreaterThan(terrainOf(body.def).max + 5000);
    expect(ship.propellant).toBeGreaterThan(0.1);
  }, 240000);
});
