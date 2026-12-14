// The whaler (sim/whaler.ts, sim/shipclass.ts; docs/harvester.md stage H0):
// her figures against the plan's, the yards that build her (and that she is
// not for hire), her water tanks as real mass, saves, her refusal to land,
// her hull at a station's port and in the Indiamen's great berths, the
// docking autopilot, and the autopilot flying her laden.
import { describe, expect, it } from 'vitest';
import { vec3, stateAt, type Vec3 } from './kepler';
import { qrotate } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { createEconomy, type Economy } from './trade';
import { Fleet, type FleetSnap } from './fleet';
import { SHIP_CLASSES, classFigures, fitClass, heatOf, partLayoutOf, propellantOf } from './shipclass';
import { WHALER, WHALER_ENVELOPE, WHALER_LAYOUT, WHALER_PORT, gapeAt } from './whaler';
import { GREAT_ROOM, carrier, carrierClearance } from './carrier';
import { approach, stationPorts } from './docking';
import { DockPilot } from './dockpilot';
import { fromStation, stationClearance } from './collision';
import { SurfacePilot } from './surfacepilot';
import { meanGround } from './surface';
import { HULLS, hullFor, hullReach } from './hulls';
import { fullRejection, hotelLoad, sunLoad } from './heat';
import { planLeg } from './autopilot';
import { decode, encode, placesOf, resolveSnapshot, takeSnapshot, SectionRegistry } from '../save';

const T0 = 8.1e8;
const G = 9.81;
const W = SHIP_CLASSES.whaler;

describe('the whaler\'s figures', () => {
  it('are the plan\'s (her head lengthened: 280 m), 9,700 t dry, 5,000 t of propellant, 30,000 t of water tanks, 60 MN, 30 crew, 6 Mcr', () => {
    expect(W.name).toBe('Whaler');
    expect(W.length).toBe(280);
    expect(W.dryTonnes).toBe(9700);
    expect(propellantOf(W)).toBeCloseTo(5000, 6);
    expect(W.waterTanks).toBe(30000);
    expect(W.holdTonnes).toBe(100);
    expect(W.crew).toBe(30);
    expect(W.price).toBe(6_000_000);
    expect(W.hirePerDay).toBeNull();
    expect(W.rcsAccel).toBe(0.05);
    expect(W.rcsAngular).toBe(0.006);
    expect(W.armour).toBe(5);
    // 4,160 km/s and 0.42 g empty; 60 MN.
    expect(W.tank.exhaustVelocity).toBe(1e7);
    expect(W.tank.dvCapacity / 1e3).toBeCloseTo(4157, 0);
    expect(W.accel / G).toBeCloseTo(0.416, 3);
    expect(classFigures(W, 0).push).toBeCloseTo(60e6, 0);
    // Tanks full of water: 1,190 km/s and 0.14 g.
    const laden = classFigures(W, W.waterTanks!);
    expect(laden.dvCapacity / 1e3).toBeCloseTo(1186, 0);
    expect(laden.accel / G).toBeCloseTo(0.137, 3);
    // Never lands, no legs; grapple yes, mining gear no; thin air only; a great berth; the big stations' yards.
    expect(W.legs).toBeNull();
    expect(W.landRefusal).toMatch(/never lands/);
    expect(W.fits).toEqual({ gear: false, grapple: true });
    expect(W.airRating).toBe('thin');
    expect(W.greatBerth).toBe(true);
    expect(W.yardMinRadius).toBe(1500);
    expect(W.cradles).toEqual([]);
    expect(W.cradleRefusal).toMatch(/no cradle takes her/);
    // Her port at the tip of the boom over her head: the foremost thing she has.
    expect(W.port).toBe(WHALER_PORT);
    expect(W.noseTip).toBe(WHALER.boom.x1);
    expect(Math.max(...hullFor('whaler').map((s) => s.at.x + s.r))).toBeLessThan(WHALER_PORT.pos.x + 0.5);
  });

  it('has her own parts\' places, hull and radiators; full thrust never fills her heat store, even near the Sun', () => {
    expect(partLayoutOf(W)).toBe(WHALER_LAYOUT);
    expect(WHALER_LAYOUT.drive.x).toBeLessThan(WHALER_LAYOUT.crew.x);
    expect(WHALER_LAYOUT.rcsFore.x).toBeGreaterThan(WHALER.head.x0);
    expect(HULLS.whaler).toBe(hullFor('whaler'));
    expect(hullReach(HULLS.whaler)).toBeGreaterThan(WHALER.length / 2);
    const h = heatOf(W);
    expect(h.drive).toBeCloseTo(1e-7 * 0.5 * 60e6 * 1e7, 0); // 30 MW at full thrust
    for (const d of [1, 0.3]) expect(fullRejection(h)).toBeGreaterThan(1.15 * (h.drive + hotelLoad(h) + sunLoad(h, d * 1.495978707e11)));
    const s = new Ship(new System(SOL).get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    fitClass(s, W);
    expect(s.hullSpheres).toBe(HULLS.whaler);
    expect(s.noLanding).toMatch(/never lands/);
    expect(s.greatBerth).toBe(true);
    expect(s.crew).toBe(30);
    expect(s.dryKg).toBe(9.7e6);
    expect(s.propKg).toBeCloseTo(5e6, 0);
    expect(s.rcsAccel).toBe(0.05);
  });

  it('her mouth: about 20 m between the lips wide open, and the bars reach her jaw\'s floor, shut or open', () => {
    expect(WHALER.mouth.width).toBe(56);
    expect(gapeAt(WHALER.bars.x1, 0)).toBeCloseTo(WHALER.mouth.lip - WHALER.jaw.floor, 9);
    expect(gapeAt(WHALER.bars.x1, 1)).toBeGreaterThan(gapeAt(WHALER.bars.x2, 1)); // the floor drops furthest at the front
    expect(gapeAt(WHALER.bars.x1, 1)).toBeGreaterThan(18);
    expect(WHALER.head.x1 - WHALER.head.x0).toBe(120);
    expect(2 * WHALER.head.half).toBe(64);
  });
});

/** A Packet docked at a station with 7 Mcr; she buys a whaler there and goes aboard. */
function setup(at = 'highdock') {
  const sys = new System(SOL);
  sys.update(T0);
  const econ: { e: Economy } = { e: createEconomy({ credits: 7e6 }) };
  const earth = sys.get('earth'), moon = sys.get('moon'), station = sys.get(at);
  const ship = new Ship(station.parent!, { ...station.def.elements! }, T0);
  const ground = meanGround(moon);
  ship.groundOf = (b) => (b === moon ? ground : null);
  const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id));
  Fleet.dockAt(ship, station, fleet.freePort(station)!);
  const q = fleet.buy('whaler', station, T0, true);
  expect(q.ok, q.reason).toBe(true);
  expect(fleet.switchTo(q.index!)).toBeNull();
  return { sys, econ, ship, fleet, earth, moon, station, whaler: fleet.current };
}

/** Her hull's least clearance from a station's structure, docked (m; negative: inside it). */
function dockedClearance(ship: Ship, st: ReturnType<System['get']>): number {
  const c = vec3(), cv = vec3();
  stateAt(st.def.elements!, st.orbitMu, ship.t, c, cv);
  let worst = Infinity;
  for (const s of ship.hullSpheres ?? []) {
    const p = qrotate(ship.q, s.at, vec3());
    worst = Math.min(worst, stationClearance(st, ship.r.x - c.x + p.x, ship.r.y - c.y + p.y, ship.r.z - c.z + p.z, ship.t) - s.r);
  }
  return worst;
}

describe('buying a whaler', () => {
  it('only the big stations\' yards build her; nobody hires her out', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const econ = createEconomy({ credits: 7e6 });
    const roads = sys.get('marsroads'), tranquil = sys.get('tranquil');
    const ship = new Ship(roads.parent!, { ...roads.def.elements! }, T0);
    const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id));
    Fleet.dockAt(ship, roads, fleet.freePort(roads)!);
    const no = fleet.buy('whaler', roads, T0, true, false);
    expect(no.ok).toBe(false);
    expect(no.reason).toMatch(/too small to build a whaler/);
    expect(Fleet.yardRefusal('whaler', tranquil)).toBeNull();
    expect(fleet.hire(roads, T0, true, false, 'whaler').reason).toMatch(/No Whaler for hire/);
    const poor = setup();
    poor.econ.e.account.credits = 1e6;
    expect(poor.fleet.buy('whaler', poor.station, T0, true, false).reason).toMatch(/costs 6,000,000 cr/);
  });

  it('at High Dock: docked at a port her hull clears, her hold and figures hers once aboard', () => {
    const f = setup();
    expect(f.econ.e.account.credits).toBe(7e6 - 6e6);
    expect(f.whaler.cls).toBe('whaler');
    expect(f.ship.docked?.station).toBe(f.station);
    expect(f.econ.e.account.holdCapacity).toBe(100);
    expect(f.ship.accel).toBeCloseTo(W.accel, 9);
    expect(f.ship.hullSpheres).toBe(HULLS.whaler);
    expect(dockedClearance(f.ship, f.station)).toBeGreaterThan(0);
    expect(f.fleet.list()[f.fleet.active].cradles).toMatch(/water tanks 0\/30,000 t/);
  });

  it('at Port Tranquil too', () => {
    const f = setup('tranquil');
    expect(f.ship.docked?.station).toBe(f.station);
    expect(dockedClearance(f.ship, f.station)).toBeGreaterThan(0);
  });

  it('cannot land: the autopilots refuse with the reason', () => {
    const f = setup();
    const r = f.moon.def.radius + 1e5;
    f.ship.place(f.moon, vec3(r, 0, 0), vec3(0, Math.sqrt(f.moon.def.mu / r), 0), T0);
    expect(() => SurfacePilot.land(f.ship, f.moon, { kind: 'point', lat: 0, lon: 30 })).toThrow(/A whaler never lands/);
  });
});

describe('her water tanks', () => {
  it('are real mass: full, 0.14 g and about 1,190 km/s; held to their 30,000 t; apart from the hold', () => {
    const f = setup();
    expect(f.fleet.bulkWater().capacity).toBe(30000);
    expect(f.fleet.setBulk(f.whaler, 45000)).toBe(30000);
    expect(f.ship.accel / G).toBeCloseTo(0.137, 3);
    expect(f.ship.dvCapacity / 1e3).toBeCloseTo(1186, 0);
    expect(f.ship.dvLeft).toBeCloseTo(f.ship.dvCapacity, 3); // her tanks are as full as they were
    expect(f.econ.e.account.hold).toEqual([]);
    expect(f.fleet.setBulk(f.whaler, -5)).toBe(0);
    expect(f.ship.accel).toBeCloseTo(W.accel, 9);
    // Classes without them hold none.
    const packet = f.fleet.ships[0];
    expect(f.fleet.setBulk(packet, 100)).toBe(0);
  });

  it('are kept in a save, and an older save (none) loads with them empty', () => {
    const f = setup();
    f.fleet.setBulk(f.whaler, 12345);
    const g = roundTrip(f.ship, f.fleet);
    expect(g.current.cls).toBe('whaler');
    expect(g.bulkWater(g.current).level).toBe(12345);
    expect(g.current.ship.accel).toBeCloseTo(f.ship.accel, 9);
    const old = roundTrip(f.ship, f.fleet, (s) => { for (const x of s.ships) delete x.bulk; });
    expect(old.bulkWater(old.current).level).toBe(0);
  });
});

/** Through an encoded save and back, as a load does; `edit` may change the saved fleet first. */
function roundTrip(ship: Ship, fleet: Fleet, edit: (s: FleetSnap) => void = () => undefined) {
  const fs = fleet.snapshot();
  edit(fs);
  const snap = takeSnapshot({
    t: ship.t, clockLag: 0, systems: [], ship: ship.snapshot(), carriers: placesOf([]), berths: [], cross: null, auto: null, docking: null,
    visitors: [], moved: [], fleet: fs, view: { focus: null, dist: 190, yaw: 0, pitch: 0, orbits: true },
  }, new SectionRegistry(), 1);
  const back = decode(encode(snap));
  const sys = new System(SOL);
  sys.update(ship.t);
  const find = (id: string) => { try { return sys.get(id); } catch { return undefined; } };
  const get = resolveSnapshot(back, { ensureStar: () => undefined, find });
  const cockpit = new Ship(sys.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
  cockpit.restore(back.ship, get);
  const econ = createEconomy({ credits: 1 });
  const g = new Fleet(cockpit, () => econ.account, get);
  g.restore(back.fleet as FleetSnap, cockpit);
  return g;
}

describe('the Indiamen\'s great berths', () => {
  const sys = new System(SOL);
  sys.update(T0);
  for (const id of ['meridian', 'halcyon']) {
    it(`${id}: her hull fits each great berth, whichever way she is rolled, mouth shut`, () => {
      const st = sys.get(id), C = carrier(st);
      const great = C.bays.filter((b) => b.great);
      expect(great.length).toBe(4);
      // Her hull, docked at a berth (port on the berth's, nose along the carrier's +z), rolled k/16 of a turn about the port's axis.
      const P = WHALER_PORT.pos;
      for (const bay of great) {
        let worst = Infinity;
        for (let k = 0; k < 16; k++) {
          const a = (k * Math.PI) / 8, c = Math.cos(a), s = Math.sin(a);
          for (const h of HULLS.whaler) {
            // Her axes: +x along the carrier's +z (away from the berth's aft-facing port); y, z off the port's axis turned by a.
            const dy = h.at.y - P.y, dz = h.at.z - P.z;
            const off = vec3(dy * c - dz * s, dy * s + dz * c, 0);
            const p: Vec3 = vec3(bay.pos.x + off.x, bay.pos.y + off.y, bay.pos.z + (h.at.x - P.x));
            worst = Math.min(worst, carrierClearance(st, p.x, p.y, p.z) - h.r);
            expect(Math.hypot(dy, dz) + h.r, 'her envelope').toBeLessThanOrEqual(WHALER_ENVELOPE + 6);
          }
        }
        expect(worst).toBeGreaterThan(0);
      }
      expect(WHALER_ENVELOPE).toBeLessThan(GREAT_ROOM);
    });
  }

  it('the docking autopilot takes her to a great berth only', () => {
    const st = sys.get('meridian');
    const ship = new Ship(st.parent!, { ...st.def.elements! }, T0);
    const fleet = new Fleet(ship, () => createEconomy().account, (x) => sys.get(x), 'whaler');
    expect(fleet.current.cls).toBe('whaler');
    expect(ship.greatBerth).toBe(true);
    ship.holdStation(st, 0);
    const s = vec3(), sv = vec3();
    stateAt(st.def.elements!, st.orbitMu, T0, s, sv);
    const { x, y, z } = fromStation(vec3(300, 200, 2500));
    ship.r.x = s.x + x; ship.r.y = s.y + y; ship.r.z = s.z + z;
    ship.v.x = sv.x; ship.v.y = sv.y; ship.v.z = sv.z;
    ship.setFree(true);
    expect(approach(ship, st).port.great).toBe(true);
    const pilot = new DockPilot(ship, st);
    expect(pilot.port.great).toBe(true);
    let done = false;
    for (let k = 0; k < 3000 && !done && !ship.crashed; k++) done = pilot.flyTo(ship.t + 5);
    expect(ship.crashed).toBe(false);
    expect(done).toBe(true);
    expect(stationPorts(st).some((p) => p.great === false)).toBe(true);
  }, 120000);
});

describe('the docking autopilot at High Dock', () => {
  it('brings her in from 2 km to a port, slowly, without touching the station', () => {
    const f = setup();
    // Out of her berth and 2 km off, holding station; then the docking autopilot.
    f.ship.undock(vec3());
    const st = f.station;
    f.ship.holdStation(st, 0);
    const s = vec3(), sv = vec3();
    stateAt(st.def.elements!, st.orbitMu, f.ship.t, s, sv);
    const { x, y, z } = fromStation(vec3(1500, 600, 1200));
    f.ship.r.x = s.x + x; f.ship.r.y = s.y + y; f.ship.r.z = s.z + z;
    f.ship.v.x = sv.x; f.ship.v.y = sv.y; f.ship.v.z = sv.z;
    f.ship.setFree(true);
    const hull0 = f.ship.hull;
    const pilot = new DockPilot(f.ship, st);
    let done = false;
    for (let k = 0; k < 4000 && !done && !f.ship.crashed; k++) done = pilot.flyTo(f.ship.t + 5);
    expect(f.ship.crashed).toBe(false);
    expect(done, pilot.status).toBe(true);
    expect(f.ship.docked?.station).toBe(st);
    expect(f.ship.hull).toBe(hull0);
  }, 120000);
});

describe('the autopilot flies her laden', () => {
  for (const [target, mode] of [['moon', 'now'], ['mars', 'now'], ['mars', 'fast']] as const) {
    it(`Earth orbit to ${target} (${mode}) with 30,000 t of water aboard`, () => {
      const f = setup();
      f.fleet.setBulk(f.whaler, 30000);
      const r = f.earth.def.radius + 2000e3;
      f.ship.place(f.earth, vec3(r, 0, 0), vec3(0, Math.sqrt(f.earth.def.mu / r), 0), T0);
      f.fleet.reload(f.whaler);
      const goal = f.sys.get(target);
      let status = '';
      const log: string[] = [];
      for (let leg = 0; leg < 12; leg++) {
        const plan = planLeg(f.ship, goal, mode, { altitude: 500e3 });
        log.push(`${f.ship.parent.def.id}: ${plan.message}`);
        status = plan.status;
        if (plan.status !== 'planned') break;
        f.ship.nodes = plan.nodes;
        f.ship.armed = true;
        while ((f.ship.nodes.length || f.ship.burn) && !f.ship.crashed) f.ship.advance(f.ship.t + (f.ship.burn ? 20 : 1800));
        if (f.ship.crashed) break;
      }
      expect(f.ship.crashed, log.join(' | ')).toBe(false);
      expect(status, log.join(' | ')).toBe('arrived');
      expect(f.ship.parent, log.join(' | ')).toBe(goal);
      expect(f.ship.dvSpent).toBeLessThan(f.ship.dvCapacity);
    }, 300000);
  }
});
