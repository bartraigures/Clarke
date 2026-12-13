// Rovers owned (sim/rovers.ts): bought into a hold, driven off beside a
// landed ship, back aboard within reach, their mass in the host's load, and
// kept in saves (version 9; a version 8 save has none).
import { describe, expect, it } from 'vitest';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { createEconomy, type Economy } from './trade';
import { Fleet, type FleetShip } from './fleet';
import { DEPLOY_OFF, Motorpool, STOW_REACH, footOf } from './rovers';
import { ROVER_CLASSES, advanceRover, roverTonnes, type RoverEnv } from './rover';
import { offsetLatLon, rangeBearing, type Landed } from './surface';
import { decode, encode, migrate, takeSnapshot, SectionRegistry, SAVE_VERSION } from '../save';

const T0 = 8.1e8;
const MOON_R = 1737.4e3;
const flat = () => MOON_R;
const C = ROVER_CLASSES.rover;

/** A fleet ship as the pool sees her: landed (or not) on the Moon. */
function host(id: string, cls: FleetShip['cls'], landed: Partial<Landed> | null, name = id): FleetShip {
  const L = landed ? { body: 'moon', lat: 0, lon: 0, groundRadius: MOON_R, height: 11, q: [1, 0, 0, 0], ...landed } : null;
  return { id, name, cls, ship: { landed: L, crashed: false } } as unknown as FleetShip;
}

describe('buying and carrying', () => {
  it('a lander takes one into her hold if it has room; a ship that never lands does not', () => {
    const pool = new Motorpool();
    const pin = host('s1', 'lander', null, 'Pinnace');
    const r = pool.buy('rover', pin, 0, 1e6);
    expect(typeof r).not.toBe('string');
    expect(pool.tonnesAboard('s1')).toBeCloseTo(roverTonnes(C), 6);
    // A pinnace's 20 t hold takes two rovers (14.8 t), not three.
    expect(typeof pool.buy('rover', pin, 0, 1e6)).not.toBe('string');
    expect(pool.buy('rover', pin, 0, 1e6)).toMatch(/hold has 5.2 t free/);
    // With 15 t of cargo, none fit.
    expect(new Motorpool().carryRefusal(pin, 'rover', 15)).toMatch(/hold has 5.0 t free/);
    expect(pool.carryRefusal(host('b', 'barque', null), 'rover', 0)).toMatch(/never lands/);
    expect(new Motorpool().buy('rover', pin, 0, 100)).toMatch(/costs 18,000 cr/);
  });

  it('her mass rides in her host\'s load, and slows her', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const econ: { e: Economy } = { e: createEconomy({ credits: 1e6 }) };
    const ship = new Ship(sys.get('moon'), { a: 1.8e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id), 'lander', 'Pinnace');
    const pool = new Motorpool();
    fleet.extraLoad = (fs) => pool.tonnesAboard(fs.id);
    const before = { load: fleet.loadOf(fleet.current), accel: ship.accel, dv: ship.dvCapacity };
    pool.add('rover', fleet.current.id);
    fleet.reload(fleet.current);
    expect(fleet.loadOf(fleet.current) - before.load).toBeCloseTo(roverTonnes(C), 6);
    expect(ship.accel).toBeLessThan(before.accel);
    expect(ship.dvCapacity).toBeLessThan(before.dv);
  });
});

describe('deploying and stowing', () => {
  it('drives off only a landed host, beside her, and back aboard only near and still', () => {
    const pool = new Motorpool();
    const flying = host('s1', 'lander', null, 'Pinnace');
    const u = pool.add('rover', 's1');
    expect(pool.deploy(u, flying, flat, T0)).toMatch(/must be landed/);
    const landed = host('s1', 'lander', { lat: 1, lon: 2 }, 'Pinnace');
    expect(pool.deployRefusal(u, host('s1', 'lander', { lat: 1, lon: 2, clamped: true }), flat)).toMatch(/clamped/);
    expect(pool.deployRefusal(u, landed, null)).toMatch(/No ground/);
    expect(pool.deploy(u, landed, flat, T0)).toBeNull();
    expect(u.aboard).toBeNull();
    const s = u.st!;
    const d = rangeBearing(1, 2, s.lat, s.lon, MOON_R).range;
    expect(d).toBeCloseTo(footOf(landed) + DEPLOY_OFF + C.length / 2, 1);
    expect(pool.tonnesAboard('s1')).toBe(0);
    // Right beside her and still: back aboard.
    expect(pool.stowRefusal(u, landed, 0)).toBeNull();
    // Moving: no.
    s.vf = 2;
    expect(pool.stowRefusal(u, landed, 0)).toMatch(/Stop/);
    s.vf = 0;
    // Far off: no.
    const far = offsetLatLon(1, 2, 300, 0, MOON_R);
    s.lat = far.lat; s.lon = far.lon;
    expect(pool.stowRefusal(u, landed, 0)).toMatch(new RegExp(`within ${STOW_REACH} m`));
    expect(pool.nearestHost(u, [landed])).toBeNull();
    // Driven back by her own autopilot, then aboard.
    const env: RoverEnv = { ground: flat, mu: 4.9048695e12 };
    s.auto = { lat: 1, lon: 2, arrive: footOf(landed) + C.length / 2 + STOW_REACH * 0.6, name: 'Pinnace', best: Infinity, since: s.t };
    const news = advanceRover(s, s.t + 300, { throttle: 0, steer: 0, brake: 0, crewed: true }, env);
    expect(news).toContain('Arrived at Pinnace');
    expect(pool.nearestHost(u, [landed])).toBe(landed);
    expect(pool.stow(u, landed, 0)).toBeNull();
    expect(u.st).toBeNull();
    expect(u.aboard).toBe('s1');
  });

  it('rovers in the hold of a ship gone from the fleet go with her', () => {
    const pool = new Motorpool();
    pool.add('rover', 's1');
    pool.add('rover', 's2');
    expect(pool.dropOrphans(new Set(['s1']))).toEqual(['Light rover 2']);
    expect(pool.rovers.map((r) => r.aboard)).toEqual(['s1']);
  });
});

describe('saving rovers (version 9)', () => {
  const core = (rovers?: ReturnType<Motorpool['snapshot']>) => ({
    t: T0, clockLag: 0, systems: [], carriers: [], berths: [], cross: null, auto: null, docking: null, visitors: [], moved: [],
    ship: (() => { const sys = new System(SOL); sys.update(T0); return new Ship(sys.get('moon'), { a: 1.8e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0).snapshot(); })(),
    fleet: { active: 0, seq: 1, ships: [{ id: 's1', name: 'Pinnace', cls: 'lander' as const, ship: null, stores: null, carriedBy: null, hire: null, water: 0 }] },
    view: { focus: null, dist: 100, yaw: 0, pitch: 0, orbits: true },
    ...(rovers ? { rovers } : {}),
  });

  it('one aboard and one out driving somewhere come back as they were', () => {
    const pool = new Motorpool();
    pool.add('rover', 's1');
    const out = pool.add('rover', 's1');
    pool.deploy(out, host('s1', 'lander', { lat: 0.5, lon: 23.4 }), flat, T0);
    out.st!.vf = 3.2;
    out.st!.heading = 1.1;
    out.st!.auto = { lat: 0.6, lon: 23.5, arrive: 8, name: 'the mark', best: 120, since: T0 };
    const snap = takeSnapshot(core(pool.snapshot()), new SectionRegistry(), 1);
    expect(snap.version).toBe(SAVE_VERSION);
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(9);
    const back = decode(encode(snap));
    const again = new Motorpool();
    again.restore(back.rovers);
    expect(again.rovers.length).toBe(2);
    expect(again.rovers[0].aboard).toBe('s1');
    expect(again.rovers[1].st).toEqual(out.st);
    // New ones after a load get new ids.
    expect(again.add('rover', 's1').id).toBe('r3');
  });

  it('a version 8 save loads with no rovers; a damaged rover entry is refused', () => {
    const snap = takeSnapshot(core(), new SectionRegistry(), 1);
    const old: Record<string, unknown> = { ...JSON.parse(encode(snap)), version: 8 };
    delete old.rovers;
    const m = migrate(old);
    expect(m.rovers).toEqual({ seq: 1, rovers: [] });
    const bad = JSON.parse(encode(snap));
    bad.rovers = { seq: 2, rovers: [{ id: 'r1', name: 'Rover 1', cls: 'rover', aboard: 'nobody', st: null }] };
    expect(() => migrate(bad)).toThrow(/rovers/);
  });
});
