// The barque (sim/barque.ts, sim/shipclass.ts, sim/cradles.ts, sim/fleet.ts):
// her figures against the Packet's, her ring's spin, her three cradle slots
// (which classes each takes, launch and recovery per slot, refuelling per
// slot, old single-cradle saves), the yards that build her, her refusal to
// land, and her fit in the Indiamen's great berths.
import { describe, expect, it } from 'vitest';
import { vec3, stateAt, type Vec3 } from './kepler';
import { qmul, qrotate } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { createEconomy, dvSpentAt, type Economy } from './trade';
import { Fleet, type FleetSnap } from './fleet';
import { SHIP_CLASSES, classFigures, propellantOf } from './shipclass';
import { BARQUE, BARQUE_ENVELOPE, RING_G, ringAngle, ringRate, ringRpm } from './barque';
import { BARQUE_CRADLES, CRADLE, barqueShape, slotOrigin } from './cradles';
import { GREAT_ROOM, carrier, carrierClearance } from './carrier';
import { approach, stationPorts } from './docking';
import { DockPilot } from './dockpilot';
import { fromStation, toStation } from './collision';
import { SurfacePilot } from './surfacepilot';
import { meanGround } from './surface';
import { CradlePilot } from './cradlepilot';
import { decode, encode, placesOf, resolveSnapshot, takeSnapshot, SectionRegistry } from '../save';

const T0 = 8.1e8;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('the barque\'s figures', () => {
  const B = SHIP_CLASSES.barque, P = SHIP_CLASSES.packet;

  it('are in the Packet\'s league: delta-v and acceleration, a torch on caloric, a modest hold, dearer', () => {
    expect(B.tank.exhaustVelocity).toBe(P.tank.exhaustVelocity);
    expect(B.tank.dvCapacity / P.tank.dvCapacity).toBeGreaterThan(0.6);
    expect(B.tank.dvCapacity / P.tank.dvCapacity).toBeLessThan(1.2);
    expect(B.accel / P.accel).toBeGreaterThan(0.3);
    expect(B.accel / P.accel).toBeLessThan(1);
    expect(B.dryTonnes).toBeGreaterThan(P.dryTonnes);
    expect(B.holdTonnes).toBe(150);
    expect(B.price).toBeGreaterThan(P.price);
    expect(B.hirePerDay).toBeNull();
    expect(propellantOf(B)).toBeCloseTo(2636, -1);
    // Fully laden: both pinnaces and the lighter aboard, fuelled, and a full hold: still over 6,000 km/s, and 0.4 g.
    const L = SHIP_CLASSES.lighter, N = SHIP_CLASSES.lander;
    const load = 2 * (N.dryTonnes + propellantOf(N)) + L.dryTonnes + propellantOf(L) + B.holdTonnes;
    const f = classFigures(B, load);
    expect(f.dvCapacity).toBeGreaterThan(6e6);
    expect(f.accel / 9.81).toBeGreaterThan(0.4);
    // 180 m, her port at the bow tip.
    expect(B.length).toBe(180);
    expect(B.port.pos.x).toBe(BARQUE.bow);
    expect(B.noseTip).toBe(BARQUE.bow);
    expect(B.legs).toBeNull();
    expect(B.cradles).toBe(BARQUE_CRADLES);
  });

  it('her ring turns at a few rpm for about a third of a g at its floor, and only the ring turns', () => {
    const rpm = ringRpm();
    expect(rpm).toBeGreaterThan(3);
    expect(rpm).toBeLessThan(4); // under 4 rpm: comfortable for a crew living aboard
    const w = ringRate();
    expect(w * w * BARQUE.ring.floor / 9.81).toBeCloseTo(RING_G, 9);
    expect(RING_G).toBeGreaterThanOrEqual(0.3);
    expect(RING_G).toBeLessThanOrEqual(0.5);
    // 50 to 55 m across.
    const across = 2 * (BARQUE.ring.r + BARQUE.ring.tube);
    expect(across).toBeGreaterThan(50);
    expect(across).toBeLessThan(55);
    expect(BARQUE.ring.floor).toBeLessThanOrEqual(BARQUE.ring.r + BARQUE.ring.tube);
    // The angle: continuous, in [0, 2 pi), and exact at the large times of a long game.
    expect(ringAngle(1)).toBeCloseTo(w, 9);
    const a = ringAngle(T0), b = ringAngle(T0 + 0.5);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(2 * Math.PI);
    expect((b - a + 2 * Math.PI) % (2 * Math.PI)).toBeCloseTo(0.5 * w, 6);
    // The ship herself does not turn: the class has no spin of its own (the ring is the model's, and the crew's).
    const s = new Ship(new System(SOL).get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    const fleet = new Fleet(s, () => createEconomy().account, () => { throw new Error(); }, 'barque');
    expect(fleet.current.cls).toBe('barque');
    expect(len(s.w)).toBe(0);
  });
});

/** A Packet docked at High Dock with 5 Mcr; she buys a barque there and is flown in her. */
function setup() {
  const sys = new System(SOL);
  sys.update(T0);
  const econ: { e: Economy } = { e: createEconomy({ credits: 5e6 }) };
  const earth = sys.get('earth'), highdock = sys.get('highdock'), moon = sys.get('moon');
  const ship = new Ship(earth, { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
  const ground = meanGround(moon);
  ship.groundOf = (b) => (b === moon ? ground : null);
  const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id));
  Fleet.dockAt(ship, highdock, fleet.freePort(highdock)!);
  const q = fleet.buy('barque', highdock, T0, true);
  expect(q.ok).toBe(true);
  expect(fleet.switchTo(q.index!)).toBeNull();
  return { sys, econ, ship, fleet, earth, moon, highdock, barque: fleet.current, index: q.index! };
}

/** Out of the station into a 400 km circular Earth orbit. */
function toOrbit(f: ReturnType<typeof setup>) {
  const r = vec3(f.earth.def.radius + 4e5, 0, 0), v = vec3(0, Math.sqrt(f.earth.def.mu / len(r)), 0);
  f.ship.place(f.earth, r, v, f.ship.t);
  f.fleet.advance(f.ship.t);
  f.fleet.reload(f.barque);
}

describe('buying a barque', () => {
  it('only the big stations\' yards build her; she comes with empty cradles', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const econ = createEconomy({ credits: 5e6 });
    const roads = sys.get('marsroads'), tranquil = sys.get('tranquil');
    const ship = new Ship(roads.parent!, { ...roads.def.elements! }, T0);
    const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id));
    Fleet.dockAt(ship, roads, fleet.freePort(roads)!);
    const no = fleet.buy('barque', roads, T0, true, false);
    expect(no.ok).toBe(false);
    expect(no.reason).toMatch(/too small to build a barque/);
    expect(Fleet.yardRefusal('barque', tranquil)).toBeNull();
    expect(Fleet.yardRefusal('packet', roads)).toBeNull();
    const f = setup();
    expect(f.fleet.carried(f.barque)).toEqual([]);
    expect(f.fleet.cradleLine(f.barque)).toBe('1 free (pinnace), 2 free (lighter), 3 free (pinnace)');
    expect(f.econ.e.account.credits).toBe(5e6 - SHIP_CLASSES.barque.price);
    expect(f.ship.docked?.station).toBe(f.highdock);
    expect(f.econ.e.account.holdCapacity).toBe(150);
  });

  it('cannot land: the autopilots refuse with the reason, and a touchdown by hand wrecks her', () => {
    const f = setup();
    const r = f.moon.def.radius + 1e5;
    f.ship.place(f.moon, vec3(r, 0, 0), vec3(0, Math.sqrt(f.moon.def.mu / r), 0), T0);
    expect(f.ship.noLanding).toMatch(/never lands/);
    expect(() => SurfacePilot.land(f.ship, f.moon, { kind: 'point', lat: 0, lon: 30 })).toThrow(/A barque never lands/);
    expect(f.fleet.cradleApproach()).toBeNull(); // (she rides no cradle herself)
    expect(SHIP_CLASSES.barque.cradleRefusal).toMatch(/no cradle takes her/);
  });
});

describe('the barque\'s cradles', () => {
  it('slots 1 and 3 take pinnaces, slot 2 the lighter; the Packet\'s takes a pinnace only', () => {
    expect(BARQUE_CRADLES.map((s) => s.accepts)).toEqual([['lander'], ['lighter'], ['lander']]);
    expect(CRADLE.accepts).toEqual(['lander']);
    const f = setup();
    // Hire two pinnaces and a lighter: they go on the frames that take them, in order.
    const a = f.fleet.hire(f.highdock, T0, true, true, 'lander'), b = f.fleet.hire(f.highdock, T0, true, true, 'lander');
    const c = f.fleet.hire(f.highdock, T0, true, true, 'lighter');
    const [pa, pb, li] = [a, b, c].map((q) => f.fleet.ships[q.index!]);
    expect([pa.slot, pb.slot, li.slot]).toEqual([0, 2, 1]);
    for (const s of [pa, pb, li]) expect(s.carriedBy).toBe(f.barque.id);
    expect(f.fleet.where(li)).toBe(`on ${f.barque.name}'s cradle 2`);
    expect(f.fleet.cradleLine(f.barque)).toBe(`1 ${pa.name}, 2 ${li.name}, 3 ${pb.name}`);
    // A third pinnace has nowhere to go but a port.
    const d = f.fleet.hire(f.highdock, T0, true, true, 'lander');
    expect(f.fleet.ships[d.index!].carriedBy).toBeNull();
    // Each rides her own frame, port face on its collar, her base out (+z, up off the spine).
    for (const s of [pa, li, pb]) {
      const slot = BARQUE_CRADLES[s.slot!];
      const tip = qrotate(s.ship.q, SHIP_CLASSES[s.cls].port.pos, vec3()), c0 = qrotate(f.ship.q, slot.pos, vec3());
      expect(gap(vec3(s.ship.r.x + tip.x, s.ship.r.y + tip.y, s.ship.r.z + tip.z), vec3(f.ship.r.x + c0.x, f.ship.r.y + c0.y, f.ship.r.z + c0.z))).toBeLessThan(1e-6);
      const out = qrotate(s.ship.q, vec3(-1, 0, 0), vec3()), up = qrotate(f.ship.q, vec3(0, 0, 1), vec3());
      expect(out.x * up.x + out.y * up.y + out.z * up.z).toBeCloseTo(1, 9);
    }
    // The lighter's shield face stands 47 m up off her axis: within the envelope a great berth leaves.
    expect(slotOrigin(BARQUE_CRADLES[1], SHIP_CLASSES.lighter.port.pos).z + 12).toBeLessThanOrEqual(BARQUE_ENVELOPE);
    // Their mass is hers now.
    expect(f.fleet.carriedMass(f.barque)).toBeGreaterThan(2 * 82 + 236 - 1);
    expect(f.ship.accel).toBeLessThan(SHIP_CLASSES.barque.accel);
  });

  it('refuses the wrong class on a slot, with the slot\'s reason', () => {
    const f = setup();
    const pin = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lander').index!];
    const li = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lighter').index!];
    expect(f.fleet.mountRefusal(pin, f.barque, 1)).toMatch(/Cradle 2 is the lighter's/);
    expect(f.fleet.mountRefusal(li, f.barque, 0)).toMatch(/Cradle 1 is a pinnace's/);
    expect(f.fleet.mountRefusal(li, f.barque, 2)).toMatch(/Cradle 3 is a pinnace's/);
    expect(f.fleet.mountRefusal(pin, f.barque, 7)).toMatch(/no cradle 8/);
    // A second lighter: the only frame for her is taken.
    const li2 = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lighter').index!];
    expect(li2.carriedBy).toBeNull();
    expect(f.fleet.mountRefusal(li2, f.barque)).toMatch(/no free cradle for a lighter/);
    expect(f.fleet.mountRefusal(li2, f.barque, 1)).toMatch(/taken/);
    // The Packet's cradle refuses a lighter, saying why.
    const packet = f.fleet.ships[0];
    expect(f.fleet.mountRefusal(li2, packet)).toMatch(/Packet's cradle takes a pinnace/);
    // A hoy, a Packet or a barque rides nothing.
    expect(f.fleet.mountRefusal(packet, f.barque)).toMatch(/does not ride on a cradle/);
  });

  it('launch and recovery per slot: the lighter off cradle 2 and back on it, a pinnace onto cradle 3', () => {
    const f = setup();
    const li = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lighter').index!];
    const pin = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lander').index!];
    expect(f.fleet.launch(f.fleet.ships.indexOf(li))).toMatch(/docked/);
    toOrbit(f);
    const laden = f.ship.accel, host = f.barque;
    const i = f.fleet.ships.indexOf(li);
    expect(f.fleet.launch(i)).toBe(i);
    expect(li.carriedBy).toBeNull();
    expect(li.slot).toBeNull();
    // She drifts off straight up out of her frame.
    const out = qrotate(f.ship.q, BARQUE_CRADLES[1].axis, vec3());
    const dv = vec3(li.ship.v.x - f.ship.v.x, li.ship.v.y - f.ship.v.y, li.ship.v.z - f.ship.v.z);
    expect(dv.x * out.x + dv.y * out.y + dv.z * out.z).toBeCloseTo(0.3, 6);
    expect(f.ship.accel).toBeGreaterThan(laden);
    // Fly her; the nearest free frame that takes her is cradle 2 again (the pinnace's frames don't).
    expect(f.fleet.switchTo(i)).toBeNull();
    f.ship.advance(f.ship.t + 30);
    f.fleet.advance(f.ship.t);
    const ap = f.fleet.cradleApproach()!;
    expect(ap.host).toBe(host);
    expect(ap.slot).toBe(1);
    const hostShip = host.ship, slot = BARQUE_CRADLES[1];
    const put = (closing: number) => {
      const c = qrotate(hostShip.q, slot.pos, vec3()), ax = qrotate(hostShip.q, slot.axis, vec3());
      const q = qmul(hostShip.q, slot.q);
      const tip = qrotate(q, SHIP_CLASSES.lighter.port.pos, vec3());
      const at = vec3(hostShip.r.x + c.x + 0.5 * ax.x - tip.x, hostShip.r.y + c.y + 0.5 * ax.y - tip.y, hostShip.r.z + c.z + 0.5 * ax.z - tip.z);
      f.ship.place(hostShip.parent, at, vec3(hostShip.v.x - closing * ax.x, hostShip.v.y - closing * ax.y, hostShip.v.z - closing * ax.z), hostShip.t);
      f.ship.q = q;
      f.ship.setFree(true);
    };
    put(1.5);
    expect(f.fleet.cradleContact()).toBe('bumped');
    put(0.1);
    expect(f.fleet.cradleContact()).toBe('recovered');
    expect(f.fleet.current).toBe(host);
    expect(li.carriedBy).toBe(host.id);
    expect(li.slot).toBe(1);
    expect(f.ship.accel).toBeCloseTo(laden, 9);
    // The pinnace on cradle 1 off, and the cradle autopilot takes her onto a free pinnace frame.
    const k = f.fleet.ships.indexOf(pin);
    expect(pin.slot).toBe(0);
    expect(f.fleet.launch(k)).toBe(k);
    expect(f.fleet.switchTo(k)).toBeNull();
    f.ship.advance(f.ship.t + 20);
    f.fleet.advance(f.ship.t);
    const a2 = f.fleet.cradleApproach(5000)!;
    expect(a2.slot === 0 || a2.slot === 2).toBe(true);
    // (Switching exchanges the ships' states: the host is in another Ship object now.)
    const pilot = new CradlePilot(f.ship, host.ship, host.name, () => f.fleet.cradleContact(), a2.cradle, a2.slot, barqueShape);
    let done = false;
    for (let n = 0; n < 600 && !done && !f.ship.crashed; n++) {
      done = pilot.flyTo(f.ship.t + 5);
      f.fleet.advance(f.ship.t);
    }
    expect(done).toBe(true);
    expect(pin.carriedBy).toBe(host.id);
    expect(pin.slot).toBe(a2.slot);
    expect(f.fleet.current).toBe(host);
  });

  it('refuels each lander from the water in her hold, slot by slot', () => {
    const f = setup();
    const li = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lighter').index!];
    const pin = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lander').index!];
    f.econ.e.account.hold.push({ good: 'water', units: 150, paid: 14 * 150 });
    toOrbit(f);
    li.ship.dvSpent = dvSpentAt(li.ship, 0.5);
    pin.ship.dvSpent = dvSpentAt(pin.ship, 0.25);
    f.fleet.reload(f.barque);
    const r1 = f.fleet.refuelFromHost(f.fleet.ships.indexOf(li));
    expect(r1.ok).toBe(true);
    expect(r1.tonnes).toBeCloseTo(0.5 * propellantOf(SHIP_CLASSES.lighter), 6); // 80 t of her 160 t
    expect(li.ship.propellant).toBeCloseTo(1, 9);
    const r2 = f.fleet.refuelFromHost(f.fleet.ships.indexOf(pin));
    expect(r2.ok).toBe(true);
    expect(r2.tonnes).toBeCloseTo(0.75 * propellantOf(SHIP_CLASSES.lander), 6);
    expect(f.fleet.waterAboard(f.barque)).toBeCloseTo(150 - r1.tonnes - r2.tonnes, 6);
    expect(f.fleet.refuelFromHost(f.fleet.ships.indexOf(li)).reason).toMatch(/full/);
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

describe('saving the cradles', () => {
  it('keeps each lander on her own slot', () => {
    const f = setup();
    const ids = ['lander', 'lighter', 'lander'].map((c) => f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, c as 'lander').index!].id);
    const g = roundTrip(f.ship, f.fleet);
    expect(ids.map((id) => g.byId(id)!.slot)).toEqual([0, 1, 2]);
    expect(g.cradleLine(g.current)).toBe(f.fleet.cradleLine(f.barque));
  });

  it('an old save (one cradle, the Packet\'s, no slots) loads unchanged: her pinnace on slot 0', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const econ = createEconomy({ credits: 1e6 });
    const highdock = sys.get('highdock');
    const ship = new Ship(highdock.parent!, { ...highdock.def.elements! }, T0);
    const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id));
    Fleet.dockAt(ship, highdock, fleet.freePort(highdock)!);
    const q = fleet.buy('lander', highdock, T0, true);
    const pin = fleet.ships[q.index!];
    expect(pin.slot).toBe(0);
    const g = roundTrip(ship, fleet, (s) => { for (const x of s.ships) delete x.slot; });
    const back = g.byId(pin.id)!;
    expect(back.carriedBy).toBe(g.current.id);
    expect(back.slot).toBe(0);
    expect(g.where(back)).toBe('on Packet\'s cradle');
    expect(g.current.ship.carrying).toBe(pin.name);
  });

  it('a slot that no longer fits is mended on load: to a free one that takes her, else she is set free', () => {
    const f = setup();
    const a = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lander').index!];
    const b = f.fleet.ships[f.fleet.hire(f.highdock, T0, true, true, 'lander').index!];
    const g = roundTrip(f.ship, f.fleet, (s) => { for (const x of s.ships) if (x.id === a.id || x.id === b.id) x.slot = 1; });
    expect([g.byId(a.id)!.slot, g.byId(b.id)!.slot].sort()).toEqual([0, 2]);
  });
});

describe('the Indiamen\'s great berths', () => {
  const sys = new System(SOL);
  sys.update(T0);

  for (const id of ['meridian', 'halcyon']) {
    it(`${id}: a barque with her landers fits each great berth, whichever way she is rolled, and not an ordinary one`, () => {
      const st = sys.get(id), C = carrier(st);
      const great = C.bays.filter((b) => b.great);
      expect(great.length).toBe(4);
      expect(Math.hypot(great[0].pos.x, great[0].pos.y)).toBe(C.truss + GREAT_ROOM);
      // Her envelope: a cylinder BARQUE_ENVELOPE round her axis, from her port (on the berth) 180 m aft.
      const fits = (bay: { pos: Vec3 }) => {
        let worst = Infinity;
        for (let s = 0; s <= BARQUE.length; s += 10) {
          for (let k = 0; k < 16; k++) {
            const a = (k * Math.PI) / 8;
            const p = vec3(bay.pos.x + BARQUE_ENVELOPE * Math.cos(a), bay.pos.y + BARQUE_ENVELOPE * Math.sin(a), bay.pos.z - s);
            worst = Math.min(worst, carrierClearance(st, p.x, p.y, p.z));
          }
        }
        return worst;
      };
      for (const bay of great) expect(fits(bay)).toBeGreaterThan(0);
      // (The brackets carrying the berths are part of the carrier: the clearance counts them, and she clears her own.)
      // The next berth round is more than two barques' reach away.
      expect(Math.hypot(great[0].pos.x - great[1].pos.x, great[0].pos.y - great[1].pos.y)).toBeGreaterThan(2 * BARQUE_ENVELOPE);
      // And she would not fit an ordinary berth: the truss is in her way.
      const ordinary = C.bays.find((b) => !b.great)!;
      expect(fits(ordinary)).toBeLessThan(0);
      // Nor, at a great berth, does she reach the ordinary berths' ships (112 m aft of their ports, 15 m round).
      const zs = C.bays.filter((b) => !b.great).map((b) => b.pos.z);
      expect(Math.min(...zs) - 112).toBeGreaterThan(great[0].pos.z + 10);
    });

    it(`${id}: the docking autopilot takes a barque to a great berth only`, () => {
      const st = sys.get(id);
      const ship = new Ship(st.parent!, { ...st.def.elements! }, T0);
      const fleet = new Fleet(ship, () => createEconomy().account, (x) => sys.get(x), 'barque');
      expect(fleet.current.cls).toBe('barque');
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
      for (let k = 0; k < 1500 && !done && !ship.crashed; k++) done = pilot.flyTo(ship.t + 5);
      expect(ship.crashed).toBe(false);
      expect(done).toBe(true);
      // An ordinary ship near the same spot is offered the nearest berth of any kind.
      expect(stationPorts(st).some((p) => p.great === false)).toBe(true);
      // Docked, her port is on the great berth's: 90 m (or 82 m) out from the truss's axis.
      const tip = qrotate(ship.q, ship.port!.pos, vec3());
      const at = toStation(vec3(ship.docked!.offset.x + tip.x, ship.docked!.offset.y + tip.y, ship.docked!.offset.z + tip.z));
      expect(Math.hypot(at.x, at.y)).toBeCloseTo(carrier(st).truss + GREAT_ROOM, 0);
    });
  }

  it('Fleet.freePort gives a barque a great berth at a carrier', () => {
    const st = sys.get('meridian');
    const ship = new Ship(st.parent!, { ...st.def.elements! }, T0);
    const fleet = new Fleet(ship, () => createEconomy().account, (x) => sys.get(x), 'barque');
    const p = fleet.freePort(st, true)!;
    expect(stationPorts(st).find((q) => q.pos === p.pos)?.great).toBe(true);
    Fleet.dockAt(ship, st, p);
    expect(ship.docked?.station).toBe(st);
  });
});
