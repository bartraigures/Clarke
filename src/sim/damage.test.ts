// Subsystems (docs/privateer.md P1): the hull figure is the weighted mean of
// the parts; a collision lands on the parts nearest the hull sphere that
// struck, with the same total damage as before; each part's effect reaches
// the real code: the drive in the autopilot's plan, the thrusters in hand
// control and the docking autopilot, the port in docking, the tanks' leak,
// the sensors' reach; repairs part by part at a yard; a save round trip, and
// old saves loading sound and cold.
import { describe, expect, it } from 'vitest';
import { stateAt, vec3 } from './kepler';
import { qFromAxes, qrotate } from './quat';
import { SOL } from './sol';
import { System } from './system';
import { Ship } from './ship';
import { SHIP_CLASSES, fitClass, partLayoutOf } from './shipclass';
import {
  DRIVE_KNEE, PACKET_LAYOUT, SUBSYSTEMS, WEIGHTS, applyShares, dockRefusal, driveFactor, hitAt, hullOf, leakRate, nearestParts, partRepairCost,
  rcsFactor, sensorFactor, setHull, soundParts, spillCargo, uniformParts,
} from './damage';
import { HULL, WRECK, collide, fromStation, layout } from './collision';
import { SHIP_PORT, contact, stationPorts } from './docking';
import { DockPilot } from './dockpilot';
import { planLeg } from './autopilot';
import { nodeMagnitude } from './ship';
import { buyPartRepair, createEconomy, partRepairQuote, repairQuote } from './trade';
import { Fleet } from './fleet';
import { SENSOR_RANGE, inReach, sensorRange } from './contacts';
import { decode, encode, migrate, placesOf, resolveSnapshot, takeSnapshot, SectionRegistry, SAVE_VERSION } from '../save';

const T0 = 8.5e8;

describe('parts and the hull figure', () => {
  it('weights sum to one; the hull is their weighted mean; setting it spreads the change in proportion', () => {
    expect(SUBSYSTEMS.reduce((s, p) => s + WEIGHTS[p], 0)).toBeCloseTo(1, 12);
    const c = soundParts();
    expect(hullOf(c)).toBe(1);
    c.drive = 0.5;
    expect(hullOf(c)).toBeCloseTo(1 - 0.5 * WEIGHTS.drive, 12);
    setHull(c, 0.6);
    expect(hullOf(c)).toBeCloseTo(0.6, 12);
    expect(c.drive / c.tanks).toBeCloseTo(0.5, 12); // each keeps its share
    setHull(c, 0.9);
    expect(hullOf(c)).toBeCloseTo(0.9, 12);
    setHull(c, 1);
    expect(c).toEqual(soundParts());
    // On a ship: the old code paths (a hard landing, heating) set hull and keep working.
    const sys = new System(SOL);
    const ship = new Ship(sys.get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    ship.hull = Math.max(0, ship.hull - 0.2);
    expect(ship.hull).toBeCloseTo(0.8, 12);
    expect(ship.parts.drive).toBeCloseTo(0.8, 12);
    ship.hull = 1;
    expect(ship.parts.port).toBe(1);
  });

  it('a blow lands on the structure and the two parts nearest it; the hull falls by exactly the damage, spilling over when a part is gone', () => {
    const c = soundParts();
    const near = nearestParts(PACKET_LAYOUT, vec3(-45, 0, -1)); // the drive end
    expect(near[0]).toBe('drive');
    const r = hitAt(c, PACKET_LAYOUT, vec3(-45, 0, -1), 0.06);
    expect(r.hull).toBeCloseTo(0.06, 12);
    expect(hullOf(c)).toBeCloseTo(0.94, 12);
    expect(r.lost.drive!).toBeCloseTo((0.06 * 0.6 * 2) / 3 / WEIGHTS.drive, 12);
    expect(r.lost[near[1]]!).toBeCloseTo((0.06 * 0.6) / 3 / WEIGHTS[near[1]], 12);
    expect(r.lost.structure!).toBeCloseTo((0.06 * 0.4) / WEIGHTS.structure, 12);
    // A bigger blow than the drive can take: the rest goes on, the total still exact.
    const r2 = hitAt(c, PACKET_LAYOUT, vec3(-45, 0, -1), 0.5);
    expect(c.drive).toBe(0);
    expect(r2.hull).toBeCloseTo(0.5, 12);
    expect(hullOf(c)).toBeCloseTo(0.44, 12);
    // More than is left: everything goes to nothing.
    const r3 = applyShares(c, { port: 5 });
    expect(r3.hull).toBeCloseTo(0.44, 12);
    expect(hullOf(c)).toBeCloseTo(0, 12);
  });

  it('every class has its parts strung along her hull, the port where it is', () => {
    for (const cls of Object.values(SHIP_CLASSES)) {
      const L = partLayoutOf(cls);
      expect(L.drive.x).toBeLessThan(L.crew.x);
      expect(L.port.x).toBeCloseTo(cls.port.pos.x, 9);
      expect(L.sensors.x).toBeLessThanOrEqual(cls.noseTip + 1e-9);
    }
  });
});

describe('a collision hits the nearest parts', () => {
  /** A free ship moving into High Dock's core side at `speed`, along her own z (lying alongside). */
  function atRim(gap: number, speed: number) {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    ship.holdStation(dock, 0);
    const s = vec3(), sv = vec3();
    stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
    const L = layout(dock);
    ship.q = qFromAxes(vec3(1, 0, 0), vec3(0, 0, 1), vec3(0, -1, 0));
    const at = fromStation(vec3(0.5 * L.coreR, Math.sqrt(0.98 ** 2 - 0.25) * L.coreR + 9.5 + 1 + gap, 0));
    ship.r.x = s.x + at.x; ship.r.y = s.y + at.y; ship.r.z = s.z + at.z;
    ship.v.x = sv.x; ship.v.y = sv.y - speed; ship.v.z = sv.z;
    ship.setFree(true);
    return { dock, ship };
  }

  it('a firm knock: the same hull loss as ever, landing mostly on the part nearest the struck sphere', () => {
    const { ship, dock } = atRim(5, 1.5);
    let hit = null;
    for (let t = 0; t < 30 && !hit; t += 0.05) {
      ship.advance(ship.t + 0.05);
      hit = collide(ship, dock);
    }
    expect(hit).toBeTruthy();
    expect(hit!.damage).toBeCloseTo((hit!.speed / WRECK) ** 2, 12);
    expect(1 - ship.hull).toBeCloseTo(hit!.damage, 12);
    expect(HULL.some((s) => s.at === hit!.sphere)).toBe(true);
    const near = nearestParts(ship.partLayout, hit!.sphere!);
    const worst = Object.entries(hit!.parts!).filter(([p]) => p !== 'structure').sort((a, b) => b[1]! - a[1]!)[0][0];
    // The nearest part takes two thirds of the parts' share; lighter parts lose more condition for it, so check the hull shares.
    const share = (p: string) => (hit!.parts as Record<string, number>)[p] * WEIGHTS[p as keyof typeof WEIGHTS];
    expect(share(near[0])).toBeCloseTo(2 * share(near[1]), 9);
    expect([near[0], near[1]]).toContain(worst);
    for (const p of Object.keys(hit!.parts!)) expect(['structure', near[0], near[1]]).toContain(p);
  });
});

describe('the parts\' effects reach the real code', () => {
  const sys = new System(SOL);
  const leo = () => new Ship(sys.get('earth'), { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);

  it('a damaged drive gives less thrust, and the autopilot plans with it; no drive, no plan', () => {
    const a = leo(), b = leo();
    fitClass(a, SHIP_CLASSES.packet);
    fitClass(b, SHIP_CLASSES.packet);
    b.hitPart('drive', 1 - DRIVE_KNEE / 2); // drive at 37.5%: half thrust
    expect(driveFactor(b.parts)).toBeCloseTo(0.5, 12);
    expect(b.accel).toBeCloseTo(a.accel / 2, 12);
    expect(b.accelRated).toBe(a.accelRated);
    // A light knock costs no thrust.
    const c = leo();
    c.hitPart('drive', 0.2);
    expect(c.accel).toBe(a.accel);
    const moon = sys.get('moon');
    const pa = planLeg(a, moon, 'now'), pb = planLeg(b, moon, 'now');
    expect(pa.status).not.toBe('failed');
    expect(pb.status).not.toBe('failed');
    a.nodes = pa.nodes; b.nodes = pb.nodes;
    const dvA = nodeMagnitude(pa.nodes[0]), dvB = nodeMagnitude(pb.nodes[0]);
    // The same kind of burn, flown at half the acceleration: twice as long.
    expect(b.burnDuration() / dvB).toBeCloseTo((2 * a.burnDuration()) / dvA, 9);
    b.hitPart('drive', 1);
    expect(b.accel).toBe(0);
    expect(b.driveOut).toBe(true);
    const none = planLeg(b, moon, 'now');
    expect(none.status).toBe('failed');
    expect(none.message).toMatch(/drive is out/);
    // A burn under way stops; nothing is flown.
    b.nodes = [];
    b.burn = { dir: vec3(1, 0, 0), remaining: 100 };
    const dv0 = b.dvSpent;
    b.advance(b.t + 60);
    expect(b.burn).toBeNull();
    expect(b.dvSpent).toBe(dv0);
  });

  it('damaged thrusters push and turn more slowly, in hand control and so for the docking autopilot', () => {
    const s = leo();
    fitClass(s, SHIP_CLASSES.packet);
    const a0 = s.rcsAccel, w0 = s.rcsAngular;
    s.hitPart('rcsFore', 0.9);
    s.hitPart('rcsAft', 0.5);
    // Mean 0.3: half of the 0.6 knee.
    expect(rcsFactor(s.parts)).toBeCloseTo(0.5, 12);
    expect(s.rcsAccel).toBeCloseTo(a0 / 2, 12);
    expect(s.rcsAngular).toBeCloseTo(w0 / 2, 12);
    // Hand control: a second of full yaw torque gives half the turn rate.
    const fresh = leo();
    fitClass(fresh, SHIP_CLASSES.packet);
    for (const x of [s, fresh]) {
      x.setFree(true);
      x.controls.hold = false;
      x.controls.torque.z = 1;
      x.advance(x.t + 1);
    }
    expect(s.w.z).toBeCloseTo(fresh.w.z / 2, 9);
    // Never quite none: a cold-gas reserve.
    s.hitPart('rcsFore', 1); s.hitPart('rcsAft', 1);
    expect(s.rcsAccel).toBeGreaterThan(0);
  });

  it('a broken port will not latch: docking refused, by hand and by the autopilot', () => {
    const dock = sys.get('highdock');
    const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    ship.holdStation(dock, 0);
    const port = stationPorts(dock)[0], n = port.axis;
    const nose = vec3(-n.x, -n.y, -n.z);
    const ref = Math.abs(n.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
    const d = ref.x * nose.x + ref.y * nose.y + ref.z * nose.z;
    const up = vec3(ref.x - d * nose.x, ref.y - d * nose.y, ref.z - d * nose.z);
    const um = Math.hypot(up.x, up.y, up.z); up.x /= um; up.y /= um; up.z /= um;
    const side = vec3(up.y * nose.z - up.z * nose.y, up.z * nose.x - up.x * nose.z, up.x * nose.y - up.y * nose.x);
    ship.q = qFromAxes(nose, side, up);
    const tip = qrotate(ship.q, SHIP_PORT.pos, vec3());
    const s = vec3(), sv = vec3();
    stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
    ship.r.x = s.x + port.pos.x - tip.x + n.x * 4; ship.r.y = s.y + port.pos.y - tip.y + n.y * 4; ship.r.z = s.z + port.pos.z - tip.z + n.z * 4;
    ship.v.x = sv.x - n.x * 0.2; ship.v.y = sv.y - n.y * 0.2; ship.v.z = sv.z - n.z * 0.2;
    ship.setFree(true);
    ship.hitPart('port', 0.7);
    expect(dockRefusal(ship.parts)).toMatch(/latches will not hold/);
    let result = null;
    for (let k = 0; k < 2000 && !result; k++) {
      ship.advance(ship.t + 0.05);
      result = contact(ship, dock);
    }
    expect(result).toBe('bumped');
    expect(ship.docked).toBeNull();
    expect(() => new DockPilot(ship, dock)).toThrow(/latches/);
    // Repaired, it docks.
    ship.parts.port = 1;
    expect(dockRefusal(ship.parts)).toBeNull();
  });

  it('holed tanks leak, exponentially, the same at any step', () => {
    const a = leo(), b = leo();
    for (const x of [a, b]) {
      fitClass(x, SHIP_CLASSES.packet);
      x.hitPart('tanks', 0.9); // 10%: leaking 8% a day
    }
    expect(leakRate(a.parts) * 86400).toBeCloseTo(0.08, 12);
    const f0 = a.propellant;
    a.advance(a.t + 5 * 86400);
    for (let k = 0; k < 5 * 24; k++) b.advance(b.t + 3600);
    expect(a.propellant).toBeCloseTo(f0 * Math.exp(-0.4), 9);
    expect(b.propellant).toBeCloseTo(a.propellant, 9);
    // Sound tanks hold.
    const c = leo();
    c.hitPart('tanks', 0.4);
    c.advance(c.t + 86400);
    expect(c.propellant).toBe(1);
  });

  it('damaged sensors see less far (contacts)', () => {
    const c = soundParts();
    expect(sensorFactor(c)).toBe(1);
    c.sensors = 0.5;
    expect(sensorRange(sensorFactor(c))).toBeCloseTo(SENSOR_RANGE / 8, 0);
    const obs = { p: vec3(), v: vec3(), range: sensorRange(sensorFactor(c)) };
    expect(inReach(obs, SENSOR_RANGE / 7, false)).toBe(false);
    expect(inReach(obs, SENSOR_RANGE / 7, true)).toBe(true); // a burning torch is seen farther
    expect(inReach({ p: vec3(), v: vec3() }, 1e15, false)).toBe(true); // sound: no limit
  });

  it('hits to the hold spill cargo; to the crew decks cost lives', () => {
    const s = leo();
    fitClass(s, SHIP_CLASSES.packet);
    s.hitPart('hold', 0.25);
    expect(s.cargoSpill).toBeCloseTo(0.25, 12);
    const hold = [{ good: 'water' as const, units: 100, paid: 1000 }, { good: 'alloys' as const, units: 3, paid: 30 }];
    expect(spillCargo(hold, s.cargoSpill)).toBe(26);
    expect(hold[0]).toEqual({ good: 'water', units: 75, paid: 750 });
    s.hitPart('crew', 0.5);
    expect(s.casualties).toBeCloseTo(12 * 0.5 * 0.5, 12);
  });
});

describe('repairs part by part', () => {
  it('a part costs its share of the full repair, at the yard\'s rate; repaired, it is sound', () => {
    const econ = createEconomy({ credits: 1e6 });
    const c = uniformParts(1);
    c.drive = 0.4;
    c.sensors = 0.5;
    const full = repairQuote(econ, 'highdock', T0, hullOf(c), 1);
    const qd = partRepairQuote(econ, 'highdock', T0, c, 'drive');
    const qs = partRepairQuote(econ, 'highdock', T0, c, 'sensors');
    expect(qd.ok).toBe(true);
    expect(qd.cost).toBe(partRepairCost(c, 'drive', full.perPercent));
    expect(qd.cost).toBe(Math.ceil(0.6 * WEIGHTS.drive * 100 * full.perPercent));
    // The two parts together cost what the full repair does (to rounding).
    expect(Math.abs(qd.cost + qs.cost - full.cost)).toBeLessThanOrEqual(2);
    const before = econ.account.credits;
    const done = buyPartRepair(econ, 'highdock', T0, c, 'drive');
    expect(done.ok).toBe(true);
    expect(c.drive).toBe(1);
    expect(c.sensors).toBe(0.5);
    expect(econ.account.credits).toBe(before - qd.cost);
    expect(partRepairQuote(econ, 'highdock', T0, c, 'drive').cost).toBe(0);
    // Not enough money: refused, nothing done.
    const poor = createEconomy({ credits: 1 });
    const no = buyPartRepair(poor, 'highdock', T0, c, 'sensors');
    expect(no.ok).toBe(false);
    expect(c.sensors).toBe(0.5);
  });
});

describe('parts and heat in a save', () => {
  it('go through a save and back for the flown ship and the fleet; old saves load sound and cold', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const econ = createEconomy({ credits: 3e6 });
    const ship = new Ship(sys.get('earth'), { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
    const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id));
    ship.hitPart('radiators', 0.7);
    ship.hitPart('crew', 0.2);
    ship.heat.H = 5e9;
    ship.heat.extended = false;
    const snap = takeSnapshot({
      t: T0, clockLag: 0, systems: [], ship: ship.snapshot(), carriers: placesOf([]), berths: [], cross: null, auto: null, docking: null,
      visitors: [], moved: [], fleet: fleet.snapshot(), view: { focus: null, dist: 190, yaw: 0, pitch: 0, orbits: true },
    }, new SectionRegistry(), 1);
    expect(snap.version).toBe(SAVE_VERSION);
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(7);
    const back = decode(encode(snap));
    const get = resolveSnapshot(back, { ensureStar: () => undefined, find: (id) => { try { return sys.get(id); } catch { return undefined; } } });
    const s2 = new Ship(sys.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
    s2.restore(back.ship, get);
    expect(s2.parts).toEqual(ship.parts);
    expect(s2.hull).toBeCloseTo(ship.hull, 12);
    expect(s2.casualties).toBeCloseTo(ship.casualties, 12);
    expect(s2.heat).toEqual(ship.heat);
    // Version 6: no parts, no heat. A sound ship loads sound and cold; a damaged one keeps its hull figure, spread evenly.
    const v6 = JSON.parse(encode(snap));
    v6.version = 6;
    delete v6.ship.damage; delete v6.ship.heat;
    v6.ship.hull = 1;
    const m = migrate(v6);
    expect(m.version).toBe(SAVE_VERSION);
    const s3 = new Ship(sys.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
    s3.restore(m.ship, get);
    expect(s3.parts).toEqual(soundParts());
    expect(s3.heat).toEqual({ H: 0, extended: true, t: m.ship.t });
    v6.ship.hull = 0.8;
    const s4 = new Ship(sys.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
    s4.restore(migrate(v6).ship, get);
    expect(s4.hull).toBeCloseTo(0.8, 12);
    expect(s4.parts.drive).toBeCloseTo(0.8, 12);
    // A damaged part is refused if it is not a number.
    const bad = JSON.parse(encode(snap));
    bad.ship.damage.parts.drive = 'x';
    expect(() => migrate(bad)).toThrow(/damage/);
  });

  it('switching ships keeps each one\'s drive as rated (no damage counted twice) and her parts', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const econ = createEconomy({ credits: 3e6 });
    const ship = new Ship(sys.get('earth'), { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
    const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id));
    const dock = sys.get('highdock');
    // Dock her and buy a pinnace there.
    const port = stationPorts(dock)[0];
    const nose = vec3(-port.axis.x, -port.axis.y, -port.axis.z);
    const ref = Math.abs(nose.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
    const side = vec3(ref.y * nose.z - ref.z * nose.y, ref.z * nose.x - ref.x * nose.z, ref.x * nose.y - ref.y * nose.x);
    const sm = Math.hypot(side.x, side.y, side.z); side.x /= sm; side.y /= sm; side.z /= sm;
    const up = vec3(nose.y * side.z - nose.z * side.y, nose.z * side.x - nose.x * side.z, nose.x * side.y - nose.y * side.x);
    ship.parent = dock.parent!;
    ship.q = qFromAxes(nose, side, up);
    const tip = qrotate(ship.q, SHIP_PORT.pos, vec3());
    ship.dock(dock, vec3(port.pos.x - tip.x, port.pos.y - tip.y, port.pos.z - tip.z));
    ship.hitPart('drive', 1 - DRIVE_KNEE / 2);
    const rated = ship.accelRated;
    const q = fleet.buy('hoy', dock, T0, true);
    expect(q.ok).toBe(true);
    expect(fleet.switchTo(q.index!)).toBeNull();
    expect(fleet.switchTo(0)).toBeNull();
    expect(ship.accelRated).toBeCloseTo(rated, 12);
    expect(ship.accel).toBeCloseTo(rated / 2, 12);
    expect(ship.parts.drive).toBeCloseTo(DRIVE_KNEE / 2, 12);
  });
});
