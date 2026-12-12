// The armed classes and their fittings (docs/privateer.md stage P0): the
// privateer's and the lugger's figures, arms as fitted items (mass carried
// like cargo, fit and unfit only at yards, only into hardpoints of their kind,
// paid for), the yards that build them, crew numbers, and arms through a save
// (and a version 5 save loading with none fitted).
import { describe, expect, it } from 'vitest';
import { vec3, type Vec3 } from './kepler';
import { qFromAxes, qrotate } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { createEconomy, type Economy } from './trade';
import { Fleet, type FleetSnap } from './fleet';
import { SHIP_CLASSES, classFigures, propellantOf } from './shipclass';
import { ARMS, armById, armsMass, armsState, cleanArms, fitArm, fitRefusal, hardpointsOf, removeArm } from './arms';
import { fittedMass, shipLoad } from './mining';
import { fitGrapple } from './grapple';
import { SHIP_PORT } from './docking';
import { HULL } from './collision';
import { PRIVATEER, LUGGER } from './raiders';
import { DockPilot } from './dockpilot';
import { collide } from './collision';
import { decode, encode, migrate, placesOf, resolveSnapshot, takeSnapshot, SectionRegistry, SAVE_VERSION } from '../save';

const T0 = 8.1e8;
const G = 9.81;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);

function setup(credits = 3e6) {
  const sys = new System(SOL);
  sys.update(T0);
  const econ: { e: Economy } = { e: createEconomy({ credits }) };
  const ship = new Ship(sys.get('earth'), { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
  const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id));
  return { sys, econ, ship, fleet };
}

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

describe('the armed classes', () => {
  it("the privateer: 96 m, 900 t dry, 10,000 km/s, 2.5 g full, 2.35 g with her 150 t hold full", () => {
    const P = SHIP_CLASSES.privateer;
    expect(P.length).toBe(96);
    expect(P.dryTonnes).toBe(900);
    expect(P.holdTonnes).toBe(150);
    expect(propellantOf(P)).toBeCloseTo(900 * (Math.E - 1), 6); // 1,546 t: 10,000 km/s on the empty hull
    expect(classFigures(P, 0).accel / G).toBeCloseTo(2.5, 9);
    expect(classFigures(P, 0).dvCapacity).toBe(1e7);
    expect(classFigures(P, 150).accel / G).toBeCloseTo(2.356, 3);
    expect(classFigures(P, 0).mass / 1000).toBeCloseTo(2446, 0);
    // 60 MN of thrust.
    expect(classFigures(P, 0).push / 1e6).toBeCloseTo(60, 0);
    expect(P.crew).toBe(40);
    expect(P.prizeCrew).toBe(20);
    expect(P.price).toBe(900_000);
    expect(P.legs).toBeNull();
    expect(P.landRefusal).toBeTruthy();
    expect(P.port.pos.x).toBe(PRIVATEER.bow);
  });

  it('the lugger: 60 m, 2 g, a crew of 15; cheaper and smaller than the privateer', () => {
    const L = SHIP_CLASSES.lugger;
    expect(L.length).toBe(60);
    expect(classFigures(L, 0).accel / G).toBeCloseTo(2, 9);
    expect(L.crew).toBe(15);
    expect(L.dryTonnes).toBeLessThan(SHIP_CLASSES.privateer.dryTonnes);
    expect(L.price).toBeLessThan(SHIP_CLASSES.privateer.price);
    expect(L.port.pos.x).toBe(LUGGER.bow);
  });

  it('every class has a crew; their station collision hulls are their own, reaching to their port faces', () => {
    for (const c of Object.values(SHIP_CLASSES)) expect(c.crew).toBeGreaterThan(0);
    for (const c of [SHIP_CLASSES.privateer, SHIP_CLASSES.lugger]) {
      expect(c.hull).toBeTruthy();
      expect(c.hull).not.toBe(HULL);
      const ends = c.hull!.map((s) => [s.at.x - s.r, s.at.x + s.r]).flat();
      // (As the Packet's: the last sphere is the collar, standing a little proud of the port face.)
      expect(Math.max(...ends)).toBeGreaterThan(c.port.pos.x - 0.5);
      expect(Math.max(...ends)).toBeLessThan(c.port.pos.x + 1);
      expect(Math.min(...ends)).toBeLessThanOrEqual(-c.length / 2 + 0.5);
    }
  });

  it('are built only at High Dock and Mars Roads (until letters of marque, stage P4)', () => {
    const f = setup();
    for (const cls of ['privateer', 'lugger'] as const) {
      expect(Fleet.yardRefusal(cls, f.sys.get('highdock'))).toBeNull();
      expect(Fleet.yardRefusal(cls, f.sys.get('marsroads'))).toBeNull();
      expect(Fleet.yardRefusal(cls, f.sys.get('tranquil'))).toMatch(/High Dock and Mars Roads/);
    }
    expect(Fleet.yardRefusal('hoy', f.sys.get('tranquil'))).toBeNull();
  });

  it('a privateer bought at High Dock is docked there, flies with her own build, and her hull spheres are hers', () => {
    const f = setup();
    dockFlown(f, f.sys.get('highdock'));
    const q = f.fleet.buy('privateer', f.sys.get('highdock'), T0, true);
    expect(q.ok).toBe(true);
    expect(f.econ.e.account.credits).toBe(3e6 - 900_000);
    const fs = f.fleet.ships[q.index!];
    expect(fs.ship.docked?.station.def.id).toBe('highdock');
    expect(f.fleet.switchTo(q.index!)).toBeNull();
    expect(f.ship.accel / G).toBeCloseTo(2.5, 9);
    expect(f.ship.hullSpheres).toBe(SHIP_CLASSES.privateer.hull);
    expect(f.ship.port?.pos.x).toBe(48);
    expect(f.ship.noLanding).toBeTruthy();
    expect(f.fleet.switchTo(0)).toBeNull();
    expect(f.ship.hullSpheres).toBe(HULL); // the Packet's again
  });
});

describe('docking', () => {
  for (const cls of ['privateer', 'lugger'] as const) {
    it(`the docking autopilot brings a ${cls} in to High Dock without a bump, on her own hull spheres`, () => {
      const sys = new System(SOL);
      const dock = sys.get('highdock');
      const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
      const fleet = new Fleet(ship, () => createEconomy().account, (x) => sys.get(x), cls);
      expect(fleet.current.cls).toBe(cls);
      expect(ship.hullSpheres).toBe(SHIP_CLASSES[cls].hull);
      ship.holdStation(dock, dock.def.radius + 1500);
      ship.q = qFromAxes(vec3(0.6, 0.8, 0), vec3(-0.8, 0.6, 0), vec3(0, 0, 1));
      const pilot = new DockPilot(ship, dock);
      let done = false;
      for (let k = 0; k < 900 && !done && !ship.crashed; k++) {
        done = pilot.flyTo(ship.t + 5);
        if (!done) expect(collide(ship, dock)).toBeNull();
      }
      expect(done).toBe(true);
      expect(pilot.bumps).toBe(0);
      expect(ship.docked?.station).toBe(dock);
    });
  }
});

describe('arms as fitted items', () => {
  it('each item has its mount, mass, price, power and heat; the plan\'s hardpoints per class', () => {
    expect(ARMS.map((a) => a.id)).toEqual(['coilgun', 'laser', 'pd', 'drone', 'clamp', 'heatsink']);
    for (const a of ARMS) {
      expect(a.mass).toBeGreaterThan(0);
      expect(a.price).toBeGreaterThan(0);
      expect(a.power).toBeGreaterThanOrEqual(0);
    }
    expect(armById('coilgun')!.heatPerShot).toBeCloseTo(125e6 / 0.8 - 125e6, -6); // 31 MJ a shot
    expect(armById('laser')!.heatRate).toBe(20e6); // 30 MW drawn for 10 MW in the beam
    expect(armById('heatsink')!.sink).toBeCloseTo(40e3 * 2.6e6, -6); // 104 GJ
    const count = (cls: 'privateer' | 'lugger' | 'packet', k: string) => hardpointsOf(cls).filter((h) => h.kind === k).length;
    expect([count('privateer', 'spinal'), count('privateer', 'turret'), count('privateer', 'pd'), count('privateer', 'drone'), count('privateer', 'clamp')]).toEqual([1, 2, 4, 6, 1]);
    expect([count('lugger', 'turret'), count('lugger', 'clamp'), count('lugger', 'pd'), count('lugger', 'spinal')]).toEqual([1, 1, 1, 0]);
    expect(hardpointsOf('packet').map((h) => h.kind)).toEqual(['turret', 'clamp']);
    expect(hardpointsOf('hoy')).toEqual([]);
  });

  it('fitted mass is carried like cargo: lower acceleration and delta-v', () => {
    const f = setup();
    dockFlown(f, f.sys.get('highdock'));
    const q = f.fleet.buy('privateer', f.sys.get('highdock'), T0, true);
    f.fleet.switchTo(q.index!);
    const a0 = f.ship.accel, dv0 = f.ship.dvCapacity;
    const econ = f.econ.e;
    for (const [item, n] of [['coilgun', 1], ['laser', 2], ['pd', 4], ['drone', 6], ['clamp', 1], ['heatsink', 1]] as const) {
      for (let i = 0; i < n; i++) expect(fitArm(econ, 'highdock', 'privateer', item).ok).toBe(true);
    }
    const m = armsMass(econ.account);
    expect(m).toBeCloseTo(34 + 2 * 12 + 4 * 2.5 + 6 * 3.5 + 20 + 40, 9);
    expect(fittedMass(econ.account)).toBeCloseTo(m, 9);
    expect(shipLoad(econ.account)).toBeCloseTo(m, 9);
    f.fleet.reload(f.fleet.current);
    expect(f.ship.accel).toBeLessThan(a0);
    expect(f.ship.dvCapacity).toBeLessThan(dv0);
    expect(f.ship.accel).toBeCloseTo(classFigures(SHIP_CLASSES.privateer, m).accel, 9);
    // Fully armed she still makes about 2.35 g: the arms weigh about as much as a full hold.
    expect(f.ship.accel / G).toBeGreaterThan(2.3);
    const st = armsState('privateer', econ.account.arms!);
    expect(st.slots.every((s) => s.item)).toBe(true);
    expect(st.mass).toBeCloseTo(m, 9);
    expect(st.sink).toBe(104e9);
  });

  it('fit and unfit: only at a yard, only into a hardpoint of its kind, only with the credits; a yard pays half back', () => {
    const econ = createEconomy({ credits: 50_000 });
    // No yard on a carrier or a surface field (the mining gear's rule).
    expect(fitArm(econ, 'fairlead', 'lugger', 'laser').ok).toBe(false);
    expect(fitArm(econ, 'fairlead', 'lugger', 'laser').reason).toMatch(/yard/);
    // A hull without hardpoints.
    expect(fitArm(econ, 'highdock', 'hoy', 'laser').reason).toMatch(/no hardpoints/);
    // The wrong kind of hardpoint, named or not.
    expect(fitArm(econ, 'highdock', 'lugger', 'coilgun').reason).toMatch(/no spinal mount/);
    expect(fitArm(econ, 'highdock', 'lugger', 'pd', 'turret1').reason).toMatch(/turret mount/);
    expect(fitArm(econ, 'highdock', 'lugger', 'laser', 'nowhere').reason).toMatch(/no hardpoint nowhere/);
    // A quote changes nothing.
    const quote = fitArm(econ, 'highdock', 'lugger', 'laser', undefined, false);
    expect(quote).toMatchObject({ ok: true, credits: 45_000, slot: 'turret1', balance: 5_000 });
    expect(econ.account.credits).toBe(50_000);
    expect(econ.account.arms).toEqual({});
    // Fitted: paid, in its slot; the slot is then full.
    expect(fitArm(econ, 'highdock', 'lugger', 'laser').ok).toBe(true);
    expect(econ.account.arms).toEqual({ turret1: 'laser' });
    expect(econ.account.credits).toBe(5_000);
    expect(fitRefusal('lugger', econ.account, 'laser').reason).toMatch(/full/);
    expect(fitArm(econ, 'highdock', 'lugger', 'laser', 'turret1').reason).toMatch(/already holds/);
    // Not enough credits.
    expect(fitArm(econ, 'highdock', 'lugger', 'clamp').reason).toMatch(/costs 15,000 cr/);
    // Off again: only at a yard; half the price back.
    expect(removeArm(econ, 'fairlead', 'turret1').ok).toBe(false);
    expect(removeArm(econ, 'highdock', 'pd1').reason).toMatch(/Nothing fitted/);
    const off = removeArm(econ, 'highdock', 'turret1');
    expect(off).toMatchObject({ ok: true, credits: 22_500 });
    expect(econ.account.credits).toBe(27_500);
    expect(econ.account.arms).toEqual({});
  });

  it("a Packet takes a turret and a clamp, but her nose takes the grapple or the clamp, not both", () => {
    const econ = createEconomy({ credits: 200_000 });
    expect(fitArm(econ, 'highdock', 'packet', 'laser').ok).toBe(true);
    expect(fitArm(econ, 'highdock', 'packet', 'pd').reason).toMatch(/no point-defence mount/);
    expect(fitGrapple(econ, 'highdock').ok).toBe(true);
    expect(fitArm(econ, 'highdock', 'packet', 'clamp').reason).toMatch(/grapple or the boarding clamp/);
    econ.account.grapple = null;
    expect(fitArm(econ, 'highdock', 'packet', 'clamp').ok).toBe(true);
    expect(fitGrapple(econ, 'highdock').reason).toMatch(/grapple or the boarding clamp/);
  });

  it('arms travel with their ship when switching, and are sold with her', () => {
    const f = setup();
    dockFlown(f, f.sys.get('highdock'));
    const q = f.fleet.buy('lugger', f.sys.get('highdock'), T0, true);
    f.fleet.switchTo(q.index!);
    fitArm(f.econ.e, 'highdock', 'lugger', 'laser');
    fitArm(f.econ.e, 'highdock', 'lugger', 'clamp');
    f.fleet.reload(f.fleet.current);
    const armed = f.ship.accel;
    f.fleet.switchTo(0);
    expect(f.econ.e.account.arms).toEqual({}); // the Packet's: none
    expect(f.fleet.ships[q.index!].stores.arms).toEqual({ turret1: 'laser', clamp1: 'clamp' });
    expect(f.fleet.ships[q.index!].ship.accel).toBeCloseTo(armed, 12);
    expect(f.fleet.loadOf(f.fleet.ships[q.index!])).toBeCloseTo(32, 9);
    const before = f.econ.e.account.credits;
    const sale = f.fleet.sell(q.index!, f.sys.get('highdock'), T0, true);
    expect(sale.ok).toBe(true);
    expect(sale.credits).toBe(Math.round(0.7 * 300_000) + 22_500 + 7_500);
    expect(f.econ.e.account.credits).toBe(before + sale.credits);
  });

  it('cleanArms keeps only known items in her own hardpoints of their kind', () => {
    expect(cleanArms('lugger', { turret1: 'laser', pd1: 'laser', spinal1: 'coilgun', clamp1: 'clamp', bay1: 'nonsense' })).toEqual({ turret1: 'laser', clamp1: 'clamp' });
    expect(cleanArms('hoy', { turret1: 'laser' })).toEqual({});
    expect(cleanArms('privateer', null)).toEqual({});
  });
});

describe('arms in a save', () => {
  it('a stored ship\'s arms go through a save and back; a version 5 save loads with none fitted', () => {
    const f = setup();
    dockFlown(f, f.sys.get('highdock'));
    const q = f.fleet.buy('privateer', f.sys.get('highdock'), T0, true);
    f.fleet.switchTo(q.index!);
    fitArm(f.econ.e, 'highdock', 'privateer', 'coilgun');
    fitArm(f.econ.e, 'highdock', 'privateer', 'laser', 'turret2');
    f.fleet.switchTo(0);
    const snap = takeSnapshot({
      t: T0, clockLag: 0, systems: [], ship: f.ship.snapshot(), carriers: placesOf([]), berths: [], cross: null, auto: null, docking: null,
      visitors: [], moved: [], fleet: f.fleet.snapshot(), view: { focus: null, dist: 190, yaw: 0, pitch: 0, orbits: true },
    }, new SectionRegistry(), 1);
    expect(snap.version).toBe(SAVE_VERSION);
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(6);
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
    expect(g.ships[1].cls).toBe('privateer');
    expect(g.ships[1].stores.arms).toEqual({ spinal1: 'coilgun', turret2: 'laser' });
    expect(g.ships[1].ship.accel).toBeCloseTo(classFigures(SHIP_CLASSES.privateer, 46).accel, 9);
    // Version 5: no arms anywhere; it migrates, and loads with none fitted.
    const v5 = JSON.parse(encode(snap));
    v5.version = 5;
    for (const s of v5.fleet.ships) if (s.stores) delete s.stores.arms;
    const m = migrate(v5);
    expect(m.version).toBe(SAVE_VERSION);
    expect(m.fleet.ships[1].stores!.arms).toEqual({});
    const h = new Fleet(cockpit, () => econ.account, get);
    h.restore(m.fleet, cockpit);
    expect(h.ships[1].stores.arms).toEqual({});
    // A bad arms entry is refused.
    const bad = JSON.parse(encode(snap));
    bad.fleet.ships[1].stores.arms = { turret1: 7 };
    expect(() => migrate(bad)).toThrow(/arms/);
  });
});
