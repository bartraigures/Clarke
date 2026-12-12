// Ship against ship (sim/shiphit.ts), the hulls (sim/hulls.ts), ports with
// room for a ship's hull (Fleet.freePort, harbour.ts berthsClash), and the
// barque's hull against a station (collision.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import type { Quat } from './quat';
import { qFromAxes } from './quat';
import { SOL } from './sol';
import { System } from './system';
import { Ship } from './ship';
import { HULL, SCRAPE, WRECK, collide, fromStation, layout } from './collision';
import { HULLS, hullFor, hullReach } from './hulls';
import { RESTITUTION, aimAt, dockedAttitude, dockedOrigin, hullGap, portClear, resolveShips, sweepShips, type HullBody, type RelMotion } from './shiphit';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { NPC_CLASSES, npcMassKg } from './npcclass';
import { stationPorts } from './docking';
import { Fleet } from './fleet';
import { createEconomy, addSites } from './trade';
import { berthsClash, PLAYER } from './harbour';
import { stationGeo, type StationGeo } from './porttrack';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { Traffic, solPorts, type NpcShip } from './traffic';
import { LooseShips, RAM_DISABLE, lookAlong } from './npcloose';
import { NearField } from './nearfield';
import { npcSegAt, npcStateIn } from './npcmeet';
import { hullOf } from './damage';
import { BARQUE, ringRate } from './barque';

const I: Quat = [0, 0, 0, 1];
const PACKET_KG = 2_700_000;
const motion = (t0: number, t1: number, r0: Vec3, v0: Vec3, r1: Vec3, v1: Vec3): RelMotion => ({ t0, t1, r0, v0, r1, v1 });
/** Straight-line relative motion from r at t0 with velocity v, over [t0, t1]. */
const straight = (r: Vec3, v: Vec3, t0: number, t1: number): RelMotion =>
  motion(t0, t1, vec3(r.x + v.x * t0, r.y + v.y * t0, r.z + v.z * t0), v, vec3(r.x + v.x * t1, r.y + v.y * t1, r.z + v.z * t1), v);

describe('the hulls', () => {
  it('has one for every class, each ending at her port face (within a station collar of it)', () => {
    for (const id of [...Object.keys(SHIP_CLASSES), 'brig', 'transport', 'sloop', 'cutter', 'hulk']) expect(HULLS[id]?.length, id).toBeGreaterThan(4);
    const ports: Record<string, number> = Object.fromEntries(Object.values(SHIP_CLASSES).map((c) => [c.id, c.port.pos.x]));
    for (const id of ['brig', 'transport', 'sloop', 'cutter'] as const) ports[id] = NPC_CLASSES[id].nose;
    for (const [id, px] of Object.entries(ports)) {
      const tip = Math.max(...hullFor(id).map((s) => s.at.x + s.r));
      expect(tip, id).toBeLessThan(px + 3.5);
      expect(tip, id).toBeGreaterThan(px - 1);
    }
    expect(hullFor('packet')).toBe(HULL);
    // The barque's ring turns: its spheres carry the spin.
    const ring = hullFor('barque').filter((s) => s.spin);
    expect(ring.length).toBe(30);
    expect(ring[0].spin).toBeCloseTo(ringRate(), 9);
    expect(hullReach(hullFor('barque'))).toBeGreaterThan(90);
  });

  it('gives each class her own on fitting, the Packet the same spheres as ever', () => {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const s = new Ship(dock.parent!, { ...dock.def.elements! }, 8.5e8);
    fitClass(s, SHIP_CLASSES.packet);
    expect(s.hullSpheres).toBe(HULL);
    fitClass(s, SHIP_CLASSES.barque);
    expect(s.hullSpheres).toBe(HULLS.barque);
    fitClass(s, SHIP_CLASSES.lander);
    expect(s.hullSpheres).toBe(HULLS.lander);
  });
});

describe('a blow between two ships', () => {
  it('conserves momentum, by real masses, whatever the angle', () => {
    for (const [ma, mb] of [[1e6, 1e6], [5e4, 4e6], [2.7e6, 4.7e6]]) {
      const n = vec3(0.6, 0, 0.8), w = vec3(-3, 1.5, -2.4);
      const b = resolveShips({ mass: ma }, { mass: mb }, n, w)!;
      for (const k of ['x', 'y', 'z'] as const) expect(ma * b.dvA[k] + mb * b.dvB[k]).toBeCloseTo(0, 6);
      // Along the normal they part at RESTITUTION of the speed they met at.
      const wAfter = vec3(w.x + b.dvB.x - b.dvA.x, w.y + b.dvB.y - b.dvA.y, w.z + b.dvB.z - b.dvA.z);
      expect(wAfter.x * n.x + wAfter.y * n.y + wAfter.z * n.z).toBeCloseTo(RESTITUTION * b.closing, 9);
    }
    // Moving apart already: no blow.
    expect(resolveShips({ mass: 1 }, { mass: 1 }, vec3(1, 0, 0), vec3(0.5, 0, 0))).toBeNull();
  });

  it('splits the energy by each ship\'s motion against the pair\'s centre of mass: the light one takes the most', () => {
    // Two alike, head on at 4 m/s: each stopped from 2 m/s, a ninth of her hull each.
    const e = resolveShips({ mass: 2e6 }, { mass: 2e6 }, vec3(1, 0, 0), vec3(-4, 0, 0))!;
    expect(e.energy).toBeCloseTo(0.5 * 1e6 * 16, 0);
    expect(e.energyA + e.energyB).toBeCloseTo(e.energy, 0);
    expect(e.damageA).toBeCloseTo((2 / WRECK) ** 2, 9);
    expect(e.damageB).toBeCloseTo(e.damageA, 12);
    // A 50 t pinnace into a 4,000 t brig at 3 m/s: she takes nearly what a station would give her; the brig is untouched.
    const p = resolveShips({ mass: 5e4 }, { mass: 4e6 }, vec3(1, 0, 0), vec3(-3, 0, 0))!;
    expect(p.damageA).toBeCloseTo((3 * 4e6 / 4.05e6 / WRECK) ** 2, 9);
    expect(p.speedB).toBeLessThan(SCRAPE);
    expect(p.damageB).toBe(0);
    expect(Math.abs(p.dvB.x)).toBeLessThan(0.1);
    // Into a ship bolted to a station: she is not moved, and the other takes the wall's blow.
    const d = resolveShips({ mass: 2.7e6 }, { mass: 4e6, fixed: true }, vec3(1, 0, 0), vec3(-2, 0, 0))!;
    expect(d.dvB.x).toBe(0);
    expect(d.dvA.x).toBeCloseTo(-(1 + RESTITUTION) * 2, 9);
    expect(d.speedA).toBeCloseTo(2, 9);
    expect(d.damageB).toBeGreaterThan(0);
  });
});

describe('finding the touch', () => {
  const packet: HullBody = { q: I, hull: HULL, mass: PACKET_KG };
  const brig: HullBody = { q: I, hull: hullFor('brig'), mass: npcMassKg('brig') };

  it('a 5 m/s glancing blow against a moored brig', () => {
    // The Packet passes the brig on a parallel line 35 m off, turning in at 20 deg: 4.7 m/s along her, 1.7 m/s in.
    const a = (20 * Math.PI) / 180;
    const vRel = vec3(-5 * Math.cos(a), 5 * Math.sin(a), 0); // the brig against her
    const m = straight(vec3(60, -45, 0), vRel, 0, 30);
    const c = sweepShips(packet, brig, m)!;
    expect(c).not.toBeNull();
    expect(c.t).toBeGreaterThan(0);
    expect(c.t).toBeLessThan(30);
    expect(c.n.y).toBeLessThan(-0.5); // the brig is to her side
    const b = resolveShips(packet, brig, c.n, c.w)!;
    // Glancing: she meets her at well under the full 5 m/s, and slides along.
    // (Her midships, x -9, on the brig's radiator wing: 1.1 m/s in, 4.9 m/s along; she loses 4.7%, the brig 1.6%.)
    expect(b.closing).toBeGreaterThan(0.5);
    expect(b.closing).toBeLessThan(2);
    expect(b.slide).toBeGreaterThan(4);
    expect(b.damageA).toBeGreaterThan(0.02);
    expect(b.damageA).toBeLessThan(0.1);
    expect(b.damageB).toBeGreaterThan(0);
    expect(b.damageB).toBeLessThan(b.damageA); // the heavier brig takes less
    for (const k of ['x', 'y', 'z'] as const) expect(PACKET_KG * b.dvA[k] + brig.mass * b.dvB[k]).toBeCloseTo(0, 3);
  });

  it('finds the same touch at 1/60 s a frame as in one long frame, or ten', () => {
    const v = vec3(-3, 0.2, 0.1);
    const r = vec3(200, 8, -3);
    const run = (frame: number) => {
      for (let t = 0; t < 120; t += frame) {
        const c = sweepShips(packet, brig, straight(r, v, t, Math.min(120, t + frame)));
        if (c) return { c, b: resolveShips(packet, brig, c.n, c.w)! };
      }
      return null;
    };
    const fine = run(1 / 60)!, one = run(120)!, ten = run(12)!;
    expect(fine).not.toBeNull();
    for (const x of [one, ten]) {
      expect(x.c.t).toBeCloseTo(fine.c.t, 6);
      expect([x.c.ia, x.c.ib]).toEqual([fine.c.ia, fine.c.ib]);
      expect(x.b.closing).toBeCloseTo(fine.b.closing, 9);
      expect(x.b.damageA).toBeCloseTo(fine.b.damageA, 9);
    }
  });

  it('is warp-safe on real orbits: two ships in low Earth orbit drifting together, at 1 s frames and 200 s frames', () => {
    const mu = SOL.find((d) => d.id === 'earth')!.mu;
    // Hers: a circular orbit at 7,000 km. The other: 100 m ahead, 0.8 m/s slower: she drops and drifts back past her, 13 m apart at closest.
    const R = 7e6, V = Math.sqrt(mu / R);
    const me = elementsFromState(vec3(R, 0, 0), vec3(0, V, 0), mu, 0);
    const th = 100 / R;
    const you = elementsFromState(vec3(R * Math.cos(th), R * Math.sin(th), 0), vec3(-(V - 0.8) * Math.sin(th), (V - 0.8) * Math.cos(th), 0), mu, 0);
    const rel = (t0: number, t1: number) => {
      const a0 = vec3(), av0 = vec3(), b0 = vec3(), bv0 = vec3(), a1 = vec3(), av1 = vec3(), b1 = vec3(), bv1 = vec3();
      stateAt(me, mu, t0, a0, av0); stateAt(you, mu, t0, b0, bv0); stateAt(me, mu, t1, a1, av1); stateAt(you, mu, t1, b1, bv1);
      const d = (x: Vec3, y: Vec3) => vec3(y.x - x.x, y.y - x.y, y.z - x.z);
      return motion(t0, t1, d(a0, b0), d(av0, bv0), d(a1, b1), d(av1, bv1));
    };
    // Both lie with their noses out from Earth, side by side along the orbit.
    const A = packet, B = brig;
    const run = (frame: number) => {
      for (let t = 0; t < 2000; t += frame) {
        const c = sweepShips(A, B, rel(t, t + frame));
        if (c) return { c, b: resolveShips(A, B, c.n, c.w)! };
      }
      return null;
    };
    const fine = run(1)!, big = run(200)!;
    expect(fine).not.toBeNull();
    expect(big.c.t).toBeCloseTo(fine.c.t, 1);
    expect(big.b.closing).toBeCloseTo(fine.b.closing, 2); // within 0.2%: the cubic through 200 s of the tide
    expect(fine.b.closing).toBeGreaterThan(0.3);
  });

  it('finds nothing for a ship passing at a safe distance, or between the spheres\' reach', () => {
    const v = vec3(-5, 0, 0);
    const R = hullReach(HULL) + hullReach(brig.hull);
    expect(sweepShips(packet, brig, straight(vec3(300, R + 5, 0), v, 0, 120))).toBeNull();
    // Well inside the bounding spheres (25 m abeam of 85 m and 57 m reaches) but clear of every hull sphere: 40 m abeam.
    expect(sweepShips(packet, brig, straight(vec3(300, 40, 0), v, 0, 120))).toBeNull();
    expect(sweepShips(packet, brig, straight(vec3(300, 20, 0), v, 0, 120))).not.toBeNull();
  });
});

describe('the barque at a station', () => {
  it('her turning ring meets station structure as a surface rushing past', () => {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const T0 = 8.5e8;
    const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    fitClass(ship, SHIP_CLASSES.barque);
    ship.holdStation(dock, 0);
    const s = vec3(), sv = vec3();
    stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
    const L = layout(dock);
    // Lying along the core's side, her ring towards it, 3 m clear, closing at 1 m/s.
    ship.q = qFromAxes(vec3(1, 0, 0), vec3(0, 0, 1), vec3(0, -1, 0));
    const ringOut = BARQUE.ring.r + 3.6;
    const at = fromStation(vec3(0.5 * L.coreR, Math.sqrt(0.98 ** 2 - 0.25) * L.coreR + ringOut + 3, 0));
    ship.r.x = s.x + at.x; ship.r.y = s.y + at.y; ship.r.z = s.z + at.z;
    ship.v.x = sv.x; ship.v.y = sv.y - 1; ship.v.z = sv.z;
    ship.setFree(true);
    let hit = null;
    for (let t = 0; t < 30 && !hit; t += 0.05) {
      ship.advance(ship.t + 0.05);
      hit = collide(ship, dock);
    }
    expect(hit).not.toBeNull();
    expect(hit!.sphere!.x).toBe(BARQUE.ring.x); // the ring struck first
    // 1 m/s in, and the ring's floor sweeping past at about 9 m/s: a fifth of that counts.
    const rim = ringRate() * BARQUE.ring.r;
    expect(hit!.speed).toBeGreaterThan(1 + 0.15 * rim);
    expect(hit!.speed).toBeLessThan(1.4 + 0.2 * rim);
    expect(hit!.damage).toBeGreaterThan((1 / WRECK) ** 2);
  });

  it('a Packet at a station meets it exactly as before', () => {
    const run = (fit: boolean) => {
      const sys = new System(SOL);
      const dock = sys.get('highdock');
      const T0 = 8.5e8;
      const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
      if (fit) fitClass(ship, SHIP_CLASSES.packet);
      ship.holdStation(dock, 0);
      const s = vec3(), sv = vec3();
      stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
      const L = layout(dock);
      ship.q = qFromAxes(vec3(1, 0, 0), vec3(0, 0, 1), vec3(0, -1, 0));
      const at = fromStation(vec3(0.5 * L.coreR, Math.sqrt(0.98 ** 2 - 0.25) * L.coreR + 9.5 + 1 + 5, 0));
      ship.r.x = s.x + at.x; ship.r.y = s.y + at.y; ship.r.z = s.z + at.z;
      ship.v.x = sv.x; ship.v.y = sv.y - 3; ship.v.z = sv.z;
      ship.setFree(true);
      for (let t = 0; t < 30; t += 0.05) {
        ship.advance(ship.t + 0.05);
        const hit = collide(ship, dock);
        if (hit) return { speed: hit.speed, damage: hit.damage, sphere: hit.sphere, v: { ...ship.v } };
      }
      return null;
    };
    const before = run(false)!, after = run(true)!;
    expect(before).not.toBeNull();
    expect(after).toEqual(before);
    expect(before.damage).toBeCloseTo(0.25, 1);
  });
});

describe('room at the ports', () => {
  it('two barques lie side by side at High Dock and Port Tranquil; a brig 30 m off a port leaves no room', () => {
    const sys = new System(SOL);
    for (const id of ['highdock', 'tranquil']) {
      const ports = stationPorts(sys.get(id));
      const q = dockedAttitude(ports[0].axis);
      const first = { origin: dockedOrigin(ports[0].pos, q, SHIP_CLASSES.barque.port.pos), q, hull: hullFor('barque') };
      expect(portClear(ports[1], hullFor('barque'), SHIP_CLASSES.barque.port.pos, [first]), id).toBe(true);
    }
    const p = stationPorts(sys.get('highdock'))[0];
    // A brig lying parallel to the port's line, her side 15 m off it: no room for a pinnace there; 40 m off, room.
    const side = vec3(-p.axis.y, p.axis.x, 0);
    const at = (d: number) => vec3(p.pos.x + side.x * d + p.axis.x * 60, p.pos.y + side.y * d + p.axis.y * 60, p.pos.z + p.axis.z * 60);
    const brigAt = (d: number) => ({ origin: at(d), q: dockedAttitude(p.axis), hull: hullFor('brig') });
    expect(portClear(p, hullFor('lander'), SHIP_CLASSES.lander.port.pos, [brigAt(15)])).toBe(false);
    expect(portClear(p, hullFor('lander'), SHIP_CLASSES.lander.port.pos, [brigAt(40)])).toBe(true);
    const brig = brigAt(15);
    expect(hullGap(brig, brig)).toBeLessThan(0);
  });

  it('a fleet ship is given the first port with room for her hull', () => {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const ship = new Ship(dock.parent!, { ...dock.def.elements! }, 8.5e8);
    const econ = createEconomy();
    const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id));
    const ports = stationPorts(dock);
    // Something big lying across port 01's line (a transport, at port 01's own place, turned square to it).
    const q: Quat = qFromAxes(vec3(1, 0, 0), vec3(0, 1, 0), vec3(0, 0, 1));
    const lying = [{ origin: vec3(ports[0].pos.x, ports[0].pos.y, ports[0].pos.z + 40), q, hull: hullFor('transport') }];
    const got = fleet.freePort(dock, false, Fleet.shapeOf('barque'), lying)!;
    expect(got).not.toBe(ports[0]);
    expect(portClear(got, hullFor('barque'), SHIP_CLASSES.barque.port.pos, lying)).toBe(true);
    // Without a hull to fit, the old rule: the first port no fleet ship holds.
    expect(fleet.freePort(dock, false, undefined, lying)).toBe(ports[0]);
  });

  it('the harbour keeps NPC ships out of ports too close to one another for their hulls', () => {
    const sys = new System(SOL);
    const geo = (gap: number): StationGeo => ({
      station: sys.get('highdock'), ext: 500, moorDirs: [],
      berths: [{ P: vec3(0, 0, 0), n: vec3(0, 0, 1), name: '01' }, { P: vec3(gap, 0, 0), n: vec3(0, 0, 1), name: '02' }],
    });
    const wide = geo(150), tight = geo(30);
    expect(berthsClash(wide, 0, 'transport', 1, 'transport')).toBe(false);
    expect(berthsClash(tight, 0, 'transport', 1, 'transport')).toBe(true);
    expect(berthsClash(tight, 0, 'sloop', 1, 'cutter')).toBe(false);
    expect(berthsClash(tight, 0, PLAYER, 1, 'brig')).toBe(true);
    // The real stations: every pair of ports takes two transports, the biggest NPCs, so the harbours give out ports as before.
    for (const id of ['highdock', 'tranquil', 'marsroads']) {
      const g = stationGeo(sys.get(id));
      for (let k = 0; k < g.berths.length; k++) for (let j = 0; j < g.berths.length; j++) expect(berthsClash(g, k, 'transport', j, 'transport'), `${id} ${k} ${j}`).toBe(false);
    }
  });
});

describe('an NPC rammed', () => {
  let bases: ReturnType<typeof systemSites>;
  let markets: ReturnType<typeof siteMarket>[];
  beforeAll(() => {
    bases = systemSites({ defs: SOL });
    markets = bases.map((b) => siteMarket(b, SOL));
  });
  const T0 = 26 * 365.25 * 86400 + 40 * 86400;
  function world() {
    const econ = createEconomy();
    addSites(econ, markets);
    const sys = new System(SOL);
    sys.update(T0);
    const traffic = new Traffic({ sys, ports: solPorts(sys, [MIDBAY, ...bases]), econ: () => econ, t: T0 });
    const loose = new LooseShips(traffic, (id) => sys.get(id));
    return { sys, traffic, loose };
  }
  function coasting(traffic: Traffic): { s: NpcShip; t: number } {
    for (let k = 0; k < 60; k++) {
      const t = T0 + k * 86400;
      for (const s of traffic.ships) {
        const seg = npcSegAt(traffic, s, t);
        if (seg && seg.k === 'arc' && seg.frame.def.id === 'earth' && seg.t1 - t > 2 * 86400) return { s, t };
      }
    }
    throw new Error('none coasting round Earth');
  }

  it('leaves her timetable: her traffic is dropped, she runs; a hard blow disables her', () => {
    const { sys, traffic, loose } = world();
    const { s, t } = coasting(traffic);
    traffic.advance(t);
    sys.update(t);
    expect(traffic.queuedFor(s).length).toBeGreaterThan(0);
    const seg = npcSegAt(traffic, s, t)!;
    const { r, v } = npcStateIn(seg, t);
    const res = loose.ram(s, t, seg.frame, r, vec3(v.x + 0.5, v.y, v.z), vec3(0, 1, 0), vec3(0, 0, 0), 0.08);
    expect(res.fresh).toBe(true);
    expect(traffic.isStruck(s, t)).toBe(true);
    expect(traffic.queuedFor(s)).toEqual([]);
    expect(res.disabled).toBe(false);
    expect(res.ship.burning(t + 10)).toBe(true);
    expect(hullOf(res.ship.parts)).toBeCloseTo(0.92, 6);
    expect(res.ship.rec.why).toBe('rammed by the player');
    // Her velocity after the blow is where her new path starts.
    expect(res.ship.stateAt(t).v.x).toBeCloseTo(v.x + 0.5, 6);
    // Struck again, hard: she is disabled and drifts; her parts are the same object (a fight's view of her follows).
    const parts = res.ship.parts;
    const again = loose.ram(s, t + 60, seg.frame, res.ship.stateAt(t + 60).r, res.ship.stateAt(t + 60).v, vec3(0, 1, 0), vec3(0, 0, 0), RAM_DISABLE);
    expect(again.fresh).toBe(false);
    expect(again.disabled).toBe(true);
    expect(again.ship.parts).toBe(parts);
    expect(again.ship.burning(t + 61)).toBe(false);
    expect(loose.derelicts().map((d) => d.ship.id)).toEqual([s.id]);
  });
});

describe('ramming a moored NPC near High Dock, end to end', () => {
  let bases: ReturnType<typeof systemSites>;
  let markets: ReturnType<typeof siteMarket>[];
  beforeAll(() => {
    bases = systemSites({ defs: SOL });
    markets = bases.map((b) => siteMarket(b, SOL));
  });
  const T0 = 26 * 365.25 * 86400;
  /** The near field round a Packet holding 5 km off High Dock; the nearest moored ship. */
  function setup() {
    const econ = createEconomy();
    addSites(econ, markets);
    const sys = new System(SOL);
    let t = T0;
    sys.update(t);
    const traffic = new Traffic({ sys, ports: solPorts(sys, [MIDBAY, ...bases]), econ: () => econ, t });
    const nf = new NearField(traffic);
    const hd = sys.get('highdock'), P = hd.parent!;
    const ship = new Ship(P, { ...hd.def.elements! }, t);
    fitClass(ship, SHIP_CLASSES.packet);
    ship.holdStation(hd, 5000);
    const me = () => ({ pos: vec3(P.pos.x + ship.r.x, P.pos.y + ship.r.y, P.pos.z + ship.r.z), vel: vec3(P.vel.x + ship.v.x, P.vel.y + ship.v.y, P.vel.z + ship.v.z), parent: P, docked: null, landed: false });
    for (let k = 0; k < 3; k++) { t += 1; sys.update(t); ship.advance(t); nf.update(t, 1, me(), null); }
    const n = nf.ships().filter((x) => x.phase === 'moored').sort((a, b) => a.range - b.range)[0];
    return { sys, nf, hd, P, ship, me, n, t };
  }

  it('the near field gives a ship\'s place and velocity at the same time as the bodies\' (none a frame old)', () => {
    const { sys, nf, hd, ship, me, n, t } = setup();
    const before = { ...n.pos }, st0 = { ...hd.pos }, off0 = vec3(n.pos.x - hd.pos.x, n.pos.y - hd.pos.y, n.pos.z - hd.pos.z);
    sys.update(t + 1); ship.advance(t + 1); nf.update(t + 1, 1, me(), null);
    const m = nf.ships().find((x) => x.id === n.id)!;
    // Moved by her velocity in that second, and still at the same place against the station she is moored off.
    for (const k of ['x', 'y', 'z'] as const) expect(m.pos[k] - before[k]).toBeCloseTo(0.5 * (n.vel[k] + m.vel[k]), 0);
    expect(Math.hypot(m.pos.x - hd.pos.x - off0.x, m.pos.y - hd.pos.y - off0.y, m.pos.z - hd.pos.z - off0.z)).toBeLessThan(0.01);
    expect(hd.pos.x).not.toBe(st0.x);
  });

  it('aimed straight at her from 300 m at 3 m/s she curves 10s of metres aside; aimed through Earth\'s pull, she meets her, at 1/60 s, 0.5 s and 1.7 s frames (x1 to x100)', () => {
    const outcomes: number[] = [];
    let straightMiss = 0;
    for (const dt of [1 / 60, 0.5, 100 / 60]) { // free flight runs at x100 at most
      const { sys, nf, hd, P, ship, me, n, t: tStart } = setup();
      let t = tStart;
      const tr = vec3(n.pos.x - P.pos.x, n.pos.y - P.pos.y, n.pos.z - P.pos.z), tv = vec3(n.vel.x - P.vel.x, n.vel.y - P.vel.y, n.vel.z - P.vel.z);
      let d = vec3(ship.r.x - tr.x, ship.r.y - tr.y, ship.r.z - tr.z);
      const L = Math.hypot(d.x, d.y, d.z);
      d = vec3(d.x / L, d.y / L, d.z / L);
      ship.setFree(true);
      ship.r.x = tr.x + d.x * 300; ship.r.y = tr.y + d.y * 300; ship.r.z = tr.z + d.z * 300;
      ship.q = lookAlong(vec3(-d.x, -d.y, -d.z));
      const mu = P.def.mu, T = 100;
      const target = (tt: number, out: Vec3) => {
        stateAt(hd.def.elements!, hd.orbitMu, tt, out);
        out.x += tr.x - hd.relPos.x; out.y += tr.y - hd.relPos.y; out.z += tr.z - hd.relPos.z;
        return out;
      };
      const straight = vec3(tv.x - d.x * 3, tv.y - d.y * 3, tv.z - d.z * 3);
      const coast = (v: Vec3) => { const p = vec3(); stateAt(elementsFromState(ship.r, v, mu, t), mu, t + T, p); return Math.hypot(...(['x', 'y', 'z'] as const).map((k) => p[k] - target(t + T, vec3())[k])); };
      straightMiss = coast(straight);
      const v = aimAt(mu, ship.r, straight, t, T, target);
      expect(coast(v)).toBeLessThan(0.01);
      Object.assign(ship.v, v);
      // Frame by frame as main.ts does: the bodies, the near field, her step, then the sweep from last frame's places.
      let prev: { pos: Vec3; vel: Vec3; Ppos: Vec3; Pvel: Vec3 } | null = null;
      let hitAt = NaN;
      for (let k = 0; k < 200 / dt && Number.isNaN(hitAt); k++) {
        const t0 = t, r0 = { ...ship.r }, v0 = { ...ship.v };
        t = tStart + (k + 1) * dt;
        sys.update(t); nf.update(t, dt, me(), null); ship.advance(t);
        const m = nf.ships().find((x) => x.id === n.id)!;
        if (!m) throw new Error(`lost ${n.id} at dt ${dt} k ${k}: ${nf.ships().length} ships, range ${Math.hypot(ship.r.x, ship.r.y, ship.r.z)}`);
        if (prev) {
          const rel: RelMotion = {
            t0, t1: t,
            r0: vec3(prev.pos.x - prev.Ppos.x - r0.x, prev.pos.y - prev.Ppos.y - r0.y, prev.pos.z - prev.Ppos.z - r0.z),
            v0: vec3(prev.vel.x - prev.Pvel.x - v0.x, prev.vel.y - prev.Pvel.y - v0.y, prev.vel.z - prev.Pvel.z - v0.z),
            r1: vec3(m.pos.x - P.pos.x - ship.r.x, m.pos.y - P.pos.y - ship.r.y, m.pos.z - P.pos.z - ship.r.z),
            v1: vec3(m.vel.x - P.vel.x - ship.v.x, m.vel.y - P.vel.y - ship.v.y, m.vel.z - P.vel.z - ship.v.z),
          };
          const c = sweepShips({ q: ship.q, hull: ship.hullSpheres!, mass: PACKET_KG }, { q: m.q, hull: hullFor(m.cls), mass: npcMassKg(m.cls) }, rel);
          if (c && resolveShips({ mass: PACKET_KG }, { mass: npcMassKg(m.cls) }, c.n, c.w)) hitAt = c.t - tStart;
        }
        prev = { pos: { ...m.pos }, vel: { ...m.vel }, Ppos: { ...P.pos }, Pvel: { ...P.vel } };
      }
      outcomes.push(hitAt);
    }
    expect(straightMiss).toBeGreaterThan(15);
    // She touches some seconds before her centre would reach the other's: the same moment at every frame length.
    for (const h of outcomes) {
      expect(h).toBeGreaterThan(80);
      expect(h).toBeLessThan(100);
      expect(h).toBeCloseTo(outcomes[0], 0);
    }
  });
});
