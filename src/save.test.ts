// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { vec3, type Elements, type Vec3 } from './sim/kepler';
import { Ship } from './sim/ship';
import { makeRama, ramaDef, ramaElements } from './sim/rama';
import { SOL } from './sim/sol';
import { Starship, type Goal } from './sim/starflight';
import { buildStarSystem, parkingOrbit } from './sim/starsystem';
import type { Catalogue } from './sim/stars';
import { System } from './sim/system';
import { C } from './sim/voyage';
import { fleetOfOne } from './sim/fleet';
import {
  applyCore, decode, encode, memoryStore, migrate, placesOf, resolveSnapshot, SaveError, SaveStore, SAVE_VERSION,
  SectionRegistry, takeSnapshot, type Snapshot, type VisitorSnap,
} from './save';

const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
cat.stars.forEach((s, i) => (s.index = i));
const near = cat.stars.filter((s) => s.pc !== null && s.pc > 0).sort((a, b) => a.pc! - b.pc!)[3];

const T0 = 8e8;
const LY = 9.4607304725808e15;

/** A world as main.ts has it: Sol, plus star systems made on demand by catalogue index. */
function world() {
  const sys = new System(SOL);
  const made: number[] = [];
  const ensureStar = (i: number) => {
    if (made.includes(i)) return;
    const s = cat.stars[i];
    if (!s || s.pc === null) throw new Error('no such star');
    sys.add(buildStarSystem(cat, s));
    made.push(i);
  };
  const find = (id: string) => {
    try {
      return sys.get(id);
    } catch {
      return undefined;
    }
  };
  // As main.ts does: the visitors become exactly those the save lists.
  const setVisitors = (list: VisitorSnap[]) => {
    for (const b of sys.bodies.filter((b) => b.def.kind === 'visitor')) sys.remove(b.def.id);
    for (const v of list) sys.add([{ ...ramaDef(v.el, v.name), id: v.id, spinAxis: { ...v.axis } }]);
  };
  sys.update(T0);
  return { sys, made, ensureStar, find, setVisitors };
}

function snap(w: ReturnType<typeof world>, ship: Ship, extra: Partial<Snapshot> = {}, registry = new SectionRegistry()): Snapshot {
  return takeSnapshot({
    t: ship.t, clockLag: 12.5, systems: [...w.made], ship: ship.snapshot(),
    carriers: placesOf(w.sys.bodies.filter((b) => b.def.design === 'truss' || b.def.design === 'needle')),
    berths: [], cross: null, auto: null, docking: null, visitors: [], moved: [], fleet: fleetOfOne(),
    view: { focus: null, dist: 190, yaw: 0.3, pitch: 0.1, orbits: true },
    ...extra,
  }, registry, 1234);
}

/** Save, write as text, read back, and restore into a brand-new world. */
function roundTrip(s: Snapshot) {
  const back = decode(encode(s));
  const w = world();
  const get = resolveSnapshot(back, w);
  const ship = new Ship(w.sys.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
  applyCore(back, w.sys, ship, get);
  return { back, w, ship };
}

const close = (a: Vec3, b: Vec3, tol: number) => expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(tol);

describe('ship snapshots', () => {
  it('a ship on rails round the Earth comes back on the same orbit', () => {
    const w = world();
    const ship = new Ship(w.sys.get('earth'), { a: 7.2e6, e: 0.01, i: 0.3, lan: 1, argp: 2, M0: 0.5, epoch: T0 }, T0);
    ship.dvSpent = 1234.5;
    ship.hull = 0.8;
    ship.q = [0.1, 0.2, 0.3, Math.sqrt(1 - 0.14)];
    ship.nodes = [{ t: T0 + 4000, prograde: 50, normal: 0, radial: 1 }];
    ship.armed = true;
    ship.advance(T0 + 1000);
    const { back, ship: copy } = roundTrip(snap(w, ship));
    expect(back.clockLag).toBe(12.5);
    expect(copy.parent.def.id).toBe('earth');
    expect(copy.el).toEqual(ship.el);
    expect(copy.dvSpent).toBe(1234.5);
    expect(copy.hull).toBe(0.8);
    expect(copy.q).toEqual(ship.q);
    expect(copy.nodes).toEqual(ship.nodes);
    // Both fly the planned burn and carry on the same.
    for (const s of [ship, copy]) s.advance(T0 + 20000);
    expect(copy.parent).not.toBe(ship.parent); // different worlds...
    expect(copy.parent.def.id).toBe(ship.parent.def.id); // ...same body
    close(copy.r, ship.r, 1e-3);
    close(copy.v, ship.v, 1e-6);
    expect(copy.dvSpent).toBeCloseTo(ship.dvSpent, 6);
  });

  it('a ship docked at a station stays docked there', () => {
    const w = world();
    const st = w.sys.get('highdock');
    const ship = new Ship(w.sys.get('earth'), { ...st.def.elements!, epoch: st.def.elements!.epoch }, T0);
    ship.dock(st, vec3(30, -5, 2));
    ship.advance(T0 + 50);
    const { ship: copy, w: w2 } = roundTrip(snap(w, ship));
    expect(copy.docked?.station).toBe(w2.sys.get('highdock'));
    expect(copy.docked?.offset).toEqual({ x: 30, y: -5, z: 2 });
    for (const s of [ship, copy]) s.advance(T0 + 5000);
    close(copy.r, ship.r, 1e-6);
  });

  it('a ship round a planet of another star: the system is rebuilt from its index and the ids resolve', () => {
    const w = world();
    w.ensureStar(near.index);
    const defs = buildStarSystem(cat, near), park = parkingOrbit(defs);
    const ship = new Ship(w.sys.get(park.parentId), { a: park.a, e: 0, i: 0, lan: 0, argp: 0, M0: 1, epoch: T0 }, T0);
    const s = snap(w, ship);
    expect(s.systems).toEqual([near.index]);
    const { ship: copy, w: w2 } = roundTrip(s);
    expect(w2.made).toEqual([near.index]);
    expect(copy.parent).toBe(w2.sys.get(park.parentId));
    for (const x of [ship, copy]) x.advance(T0 + 1e5);
    close(copy.r, ship.r, 1e-3);
  });

  it('a carrier moved to another star is put back there', () => {
    const w = world();
    w.ensureStar(near.index);
    const park = parkingOrbit(buildStarSystem(cat, near));
    const el: Elements = { a: park.a * 1.1, e: 0, i: 0, lan: 0, argp: 0, M0: 2, epoch: T0 };
    w.sys.reparent(w.sys.get('meridian'), w.sys.get(park.parentId), el);
    w.sys.update(T0);
    const ship = new Ship(w.sys.get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    ship.dock(w.sys.get('meridian'), vec3(0, 0, 100));
    const { back, w: w2, ship: copy } = roundTrip(snap(w, ship));
    const m = w2.sys.get('meridian');
    expect(back.carriers.find((c) => c.id === 'meridian')!.parent).toBe(park.parentId);
    expect(m.parent).toBe(w2.sys.get(park.parentId));
    expect(m.def.elements).toEqual(el);
    expect(w2.sys.get('halcyon').parent!.def.id).toBe('earth');
    expect(copy.docked!.station).toBe(m);
    w2.sys.update(T0 + 1e4);
    w.sys.update(T0 + 1e4);
    close(m.pos, w.sys.get('meridian').pos, 1e-3);
  });
});

describe('star flight snapshots', () => {
  const still = (x: number, y = 0, z = 0): Goal => ({ name: 'mark', pos: () => vec3(x, y, z), vel: () => vec3(), cruise: 0.5 });
  // A mark going round in a circle, like a berth in a parking orbit.
  const orbiting = (cx: number): Goal => {
    const R = 2e8, w = 2e-5;
    return {
      name: 'berth', cruise: 0.02, bow: vec3(-1, 0, 0),
      pos: (t) => vec3(cx + R * Math.cos(w * t), R * Math.sin(w * t), 0),
      vel: (t) => vec3(-R * w * Math.sin(w * t), R * w * Math.cos(w * t), 0),
    };
  };
  const pull = (p: Vec3, out: Vec3) => {
    const r2 = p.x * p.x + p.y * p.y + p.z * p.z, k = -1.3e20 / (r2 * Math.sqrt(r2));
    out.x += p.x * k; out.y += p.y * k; out.z += p.z * k;
  };

  /** Fly a while, save, restore (through JSON), and fly both on: they must agree. */
  function check(setup: (s: Starship) => Goal | null, before: number, after: number, steps = 40) {
    const s = new Starship(vec3(3e11, 1e10, 0), vec3(1e4, -2e3, 50), vec3(0, 1, 0));
    s.accel = 9.81; s.dvBudget = 0.3 * C; s.time = T0;
    s.gravity = pull;
    const goal = setup(s);
    for (let i = 0; i < steps; i++) s.step(before / steps);
    const data = JSON.parse(JSON.stringify(s.snapshot()));
    const r = Starship.fromSnapshot(data);
    r.gravity = pull;
    if (goal) r.resumeGoal(goal);
    expect(r.pos).toEqual(s.pos);
    for (let i = 0; i < steps; i++) {
      s.step(after / steps);
      r.step(after / steps);
    }
    expect(r.time).toBe(s.time);
    close(r.pos, s.pos, 1e-6 * Math.max(1, Math.hypot(s.pos.x, s.pos.y, s.pos.z) * 1e-12));
    close(r.u, s.u, 1e-9);
    close(r.bow, s.bow, 1e-12);
    expect(r.dvUsed).toBe(s.dvUsed);
    expect(r.lag).toBe(s.lag);
    expect(r.arrived).toBe(s.arrived);
    expect(r.burnLeft).toBe(s.burnLeft);
    expect(r.stopping).toBe(s.stopping);
    return { s, r };
  }

  it('making for a far mark (phase 1)', () => {
    const g = still(0.05 * LY, 0.01 * LY);
    check((s) => (s.setGoal(g), g), 3e6, 3e6);
  });
  it('coming in to a moving berth, right through the settle on thrusters (phase 2)', () => {
    // Saved on the way in, and restored ships fly the hand-over to thrusters the same.
    const g = orbiting(3.02e11);
    const mid = check((s) => (s.setGoal(g), g), 5e4, 1e5, 100);
    expect(mid.s.arrived).toBe(true);
    // Saved once settled on thrusters: the latch is kept (setGoal would have cleared it).
    const { s, r } = check((s) => (s.setGoal(g), g), 4e5, 2e5, 400);
    expect(s.arrived).toBe(true);
    expect((r as unknown as { rcsOnly: boolean }).rcsOnly).toBe(true);
  });
  it('stopping', () => {
    check((s) => (s.u.x = 3e6, s.stop(), null), 2e5, 5e5);
  });
  it('a point-and-burn order half done', () => {
    const { s } = check((s) => (s.burn(vec3(0, 0, 1), 4e6), null), 2e5, 2e5);
    expect(s.dvUsed).toBeGreaterThan(0);
  });
  it('coasting, with infinite propellant kept as null in the JSON', () => {
    const s = new Starship(vec3(1e17, 2e16, 3), vec3(1e7, 0, 0), vec3(1, 0, 0));
    s.step(1e7);
    const data = JSON.parse(JSON.stringify(s.snapshot()));
    expect(data.dvBudget).toBeNull();
    const r = Starship.fromSnapshot(data);
    expect(r.dvBudget).toBe(Infinity);
    expect(r.miss).toBe(Infinity);
    s.step(1e8); r.step(1e8);
    expect(r.pos).toEqual(s.pos);
  });
  it('keeps the fine offset apart from the base, so far from home nothing is lost', () => {
    const s = new Starship(vec3(4 * LY, 0, 0), vec3(), vec3(1, 0, 0));
    s.step(10); // fine moves a little
    (s.u as Vec3).x = 0.001;
    s.step(1000);
    const r = Starship.fromSnapshot(JSON.parse(JSON.stringify(s.snapshot())));
    const a = s.to(vec3(4 * LY, 0, 0), vec3()), b = r.to(vec3(4 * LY, 0, 0), vec3());
    expect(b).toEqual(a);
    expect(Math.abs(a.x)).toBeGreaterThan(0.5);
  });
});

describe('versions and damage', () => {
  const w = world();
  const ship = new Ship(w.sys.get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
  const good = () => JSON.parse(encode(snap(w, ship)));

  it('carries a version', () => {
    expect(good().version).toBe(SAVE_VERSION);
  });
  it('refuses a save from a newer version', () => {
    expect(() => migrate({ ...good(), version: SAVE_VERSION + 1 })).toThrow(/newer/);
  });
  it('upgrades an older save through the migrations, step by step', () => {
    const old = { ...good(), version: 0, clockLagHours: 2 };
    delete (old as any).clockLag;
    const m = migrate(old, { 0: (s) => ({ ...s, version: 1, clockLag: s.clockLagHours * 3600 }) }, 1);
    expect(m.clockLag).toBe(7200);
    expect(() => migrate({ ...good(), version: 0 }, {}, 1)).toThrow(/upgrade/);
  });
  it('rejects corrupt text and damaged fields', () => {
    expect(() => decode('{"version":1,')).toThrow(SaveError);
    expect(() => decode('null')).toThrow(SaveError);
    const bad = good();
    bad.ship.r.x = 'x';
    expect(() => migrate(bad)).toThrow(/ship\.r/);
    const nan = good();
    nan.t = null;
    expect(() => migrate(nan)).toThrow(SaveError);
  });
  it('rejects a save naming a body or star that does not exist, before changing anything', () => {
    const s = migrate(good());
    s.ship.parent = 'vulcan';
    const fresh = world();
    expect(() => resolveSnapshot(s, fresh)).toThrow(/vulcan/);
    const t = migrate(good());
    t.systems = [cat.stars.length + 5];
    expect(() => resolveSnapshot(t, world())).toThrow(SaveError);
  });
});

describe('storage', () => {
  const w = world();
  const ship = new Ship(w.sys.get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);

  it('keeps two slots, finds the newest, and sets a bad save aside', () => {
    const kv = memoryStore(), store = new SaveStore(kv);
    expect(store.newest()).toEqual([]);
    store.write('auto', { ...snap(w, ship), savedAt: 100 });
    store.write('quick', { ...snap(w, ship), savedAt: 200 });
    expect(store.newest()).toEqual(['quick', 'auto']);
    expect(store.read('auto')!.savedAt).toBe(100);
    kv.setItem(store.key('quick'), '{"version":1, broken');
    expect(() => store.read('quick')).toThrow(SaveError);
    store.setAside('quick', 'not JSON');
    expect(store.has('quick')).toBe(false);
    const bad = JSON.parse(kv.getItem(store.key('bad'))!);
    expect(bad.text).toBe('{"version":1, broken');
    expect(bad.why).toBe('not JSON');
    store.clear();
    expect(store.newest()).toEqual([]);
    expect(kv.getItem(store.key('bad'))).not.toBeNull();
  });

  it('reports a full store rather than throwing', () => {
    const kv = { ...memoryStore(), setItem: () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); } };
    expect(new SaveStore(kv).write('auto', snap(w, ship))).toMatch(/QuotaExceeded/);
  });
});

describe('extra sections', () => {
  const w = world();
  const ship = new Ship(w.sys.get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);

  it('saves and loads registered sections, and passes unknown ones through', () => {
    const reg = new SectionRegistry();
    let money = 500;
    reg.register('trade', { save: () => ({ money }), load: (d) => void (money = (d as { money: number }).money), reset: () => void (money = 0) });
    const s = decode(encode(snap(w, ship, {}, reg)));
    expect(s.sections).toEqual({ trade: { money: 500 } });
    money = 1;
    expect(reg.load(s.sections)).toEqual([]);
    expect(money).toBe(500);
    // An old save without the section: it starts afresh.
    reg.load(undefined);
    expect(money).toBe(0);
    // A section nobody has registered yet is kept, saved again, and handed over on registration.
    const reg2 = new SectionRegistry();
    reg2.load({ trade: { money: 77 } });
    expect(reg2.save()).toEqual({ trade: { money: 77 } });
    let got: unknown = null;
    reg2.register('trade', { save: () => got, load: (d) => void (got = d) });
    expect(got).toEqual({ money: 77 });
  });

  it('reports a section that fails to load without stopping the rest', () => {
    const reg = new SectionRegistry();
    let ok = false;
    reg.register('broken', { save: () => 1, load: () => { throw new Error('bad cargo'); } });
    reg.register('fine', { save: () => 2, load: () => void (ok = true) });
    expect(reg.load({ broken: 1, fine: 2 })).toEqual(['broken: bad cargo']);
    expect(ok).toBe(true);
  });
});

describe('landing (save version 2)', () => {
  it('a version 1 save loads: nobody on the ground, legs stowed, no landing autopilot', () => {
    const w = world();
    const ship = new Ship(w.sys.get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    const v1 = JSON.parse(encode(snap(w, ship)));
    v1.version = 1;
    delete v1.ship.landed;
    delete v1.ship.gear;
    delete v1.surface;
    const s = migrate(v1);
    expect(s.version).toBe(SAVE_VERSION);
    expect(s.ship.landed).toBeNull();
    expect(s.ship.gear).toBe(false);
    expect(s.surface).toBeNull();
    const { ship: copy } = roundTrip(s);
    expect(copy.landed).toBeNull();
    expect(copy.gear).toBe(false);
  });

  it('a ship standing on the Moon stays there, and a landing autopilot in progress is kept', () => {
    const w = world();
    const moon = w.sys.get('moon');
    const ship = new Ship(moon, { a: 1.8e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    ship.gear = true;
    ship.land({ body: 'moon', lat: 0.01, lon: 1.39, groundRadius: 1737400 - 680.3, height: 58.5, q: [0, 0, 0, 1] });
    const surface = {
      mode: 'ascend' as const, body: 'moon', phase: 'rise' as const, tf: null, target: null, aim: null, periapsis: null,
      ascent: { normal: vec3(0, 0, 1), radius: 1787400, groundRadius: 1736719.7, accel: 9.81 }, aligns: 0,
    };
    const { back, ship: copy } = roundTrip(snap(w, ship, { surface }));
    expect(copy.landed).toEqual(ship.landed);
    expect(copy.gear).toBe(true);
    expect(back.surface).toEqual(surface);
    for (const x of [ship, copy]) x.advance(T0 + 86400);
    close(copy.r, ship.r, 1e-6);
    // Damaged landing data is refused.
    const bad = JSON.parse(encode(snap(w, ship)));
    bad.ship.landed.lat = 'x';
    expect(() => migrate(bad)).toThrow(/ship\.landed/);
  });
});

describe('visitors (save version 3)', () => {
  it('a version 2 save loads with no visitors, and takes away one the game has', () => {
    const w = world();
    const ship = new Ship(w.sys.get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    const v2 = JSON.parse(encode(snap(w, ship)));
    v2.version = 2;
    delete v2.visitors;
    const s = migrate(v2);
    expect(s.version).toBe(SAVE_VERSION);
    expect(s.visitors).toEqual([]);
    w.setVisitors([{ id: 'rama', name: 'Rama', el: ramaElements(T0), axis: { x: 0, y: 0, z: 1 } }]);
    expect(w.find('rama')).toBeDefined();
    resolveSnapshot(s, w);
    expect(w.find('rama')).toBeUndefined();
  });

  it('keeps Rama on its orbit, and a course set for it', () => {
    const w = world();
    const def = makeRama(T0);
    w.sys.add([def]);
    const rama = w.sys.get('rama');
    const ship = new Ship(w.sys.get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    const s = snap(w, ship, {
      visitors: [{ id: 'rama', name: 'Rama', el: { ...def.elements! }, axis: { ...def.spinAxis! } }],
      auto: { target: 'rama', mode: 'fast', legs: 0, arrival: {} as never },
    });
    const back = decode(encode(s));
    const w2 = world();
    const get = resolveSnapshot(back, w2);
    const copy = get('rama');
    expect(copy.def.kind).toBe('visitor');
    expect(copy.def.elements).toEqual(rama.def.elements);
    expect(copy.def.spinAxis).toEqual(rama.def.spinAxis);
    expect(copy.soi).toBe(0);
    expect(() => migrate({ ...back, visitors: [{ id: 'rama', name: 'Rama', el: { a: 1 }, axis: { x: 0, y: 0, z: 1 } }] })).toThrow(SaveError);
  });
});
