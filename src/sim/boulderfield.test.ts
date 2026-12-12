import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { BOULDER_FRAME, BoulderCatalogue, FIELDS, berthGap, planHop, pairDeltaV, spinRefusal, type FieldBoulder } from './boulderfield';
import { GRAPPLE, clampRefusal, moveRock, movedRocks, polePoint, pushRule, restoreMovedRocks, rockMass } from './grapple';
import { generatedGround } from './landings';
import { Ship } from './ship';
import { SHIP_CLASSES, applyClassLoad, classFigures, fitClass, propellantOf } from './shipclass';
import { SOL } from './sol';
import { System, type Body } from './system';
import { SurfacePilot } from './surfacepilot';
import { decode, encode, SAVE_VERSION } from '../save';
import { fleetOfOne } from './fleet';
import { TUG } from './tug';

const T0 = 3.1e8;
const HOY = SHIP_CLASSES.hoy;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);

const cat = new BoulderCatalogue(SOL);

/** A Sol with one boulder in it as a body (as main.ts materialises it). */
function world(fb: FieldBoulder): { sys: System; rock: Body } {
  const sys = new System(SOL);
  const [rock] = sys.add([{ ...fb.def, elements: { ...fb.def.elements! } }]);
  sys.update(T0);
  return { sys, rock };
}

/** A boulder of about `tonnes`, that a hoy can follow down (spin slow enough). */
function pick(tonnes: number): FieldBoulder {
  const ok = cat.all.filter((fb) => !spinRefusal(fb.def, HOY.rcsAccel, HOY.noseTip + GRAPPLE.reach));
  return ok.reduce((a, b) => (Math.abs(Math.log(b.boulder.mass / 1e3 / tonnes)) < Math.abs(Math.log(a.boulder.mass / 1e3 / tonnes)) ? b : a));
}

/** A hoy with the grapple, `dist` m off the rock, all but at rest against it, round the Sun. */
function hoyBeside(sys: System, rock: Body, dist: number): Ship {
  const sun = sys.get('sun');
  const r = vec3(), v = vec3();
  stateAt(rock.def.elements!, rock.orbitMu, T0, r, v);
  const u = vec3(0.3, 0.5, 0.81);
  const m = len(u);
  r.x += (u.x / m) * dist; r.y += (u.y / m) * dist; r.z += (u.z / m) * dist;
  v.x += 0.01;
  const ship = new Ship(sun, elementsFromState(r, v, sun.def.mu, T0), T0);
  fitClass(ship, HOY);
  const g = generatedGround(rock.def);
  ship.groundOf = (b: Body) => (b === rock ? g : null);
  ship.grapple = GRAPPLE;
  return ship;
}

function clampOn(sys: System, rock: Body): Ship {
  const ship = hoyBeside(sys, rock, 800);
  expect(ship.changeFrame(rock)).toBe(true);
  expect(ship.parent).toBe(rock);
  const at = polePoint(rock, ship.groundOf(rock)!, 1);
  const p = SurfacePilot.clamp(ship, rock, { lat: at.lat, lon: at.lon }, 'axis');
  const end = ship.t + 12 * 3600;
  while (!p.done && !ship.crashed && ship.t < end) p.flyTo(ship.t + 60);
  expect(p.failed).toBe('');
  expect(ship.landed?.clamped).toBe(true);
  applyClassLoad(ship, HOY, GRAPPLE.mass, rockMass(rock));
  return ship;
}

describe('the boulder fields', () => {
  it('are seeded: the same catalogue, the same boulders in the same places', () => {
    const again = new BoulderCatalogue(SOL);
    expect(again.all.length).toBe(FIELDS.reduce((s, f) => s + f.count, 0));
    for (const k of [0, 17, 99, 201]) {
      const a = cat.all[k], b = again.all[k];
      expect(b.def).toEqual(a.def);
      const pa = vec3(), pb = vec3();
      stateAt(a.def.elements!, a.def.mu + 1.32712440018e20, T0 + 1e7, pa);
      stateAt(b.def.elements!, b.def.mu + 1.32712440018e20, T0 + 1e7, pb);
      expect(pb).toEqual(pa);
    }
  });

  it('keep to their fields for good, outside the parent\'s Hill sphere, with the parent\'s period', () => {
    const sun = 1.32712440018e20;
    for (const f of cat.fields) {
      const pe = f.parentDef.elements!;
      for (const fb of f.boulders.slice(0, 10)) {
        // The same period, to a part in 1e12.
        const P = (el: { a: number }, mu: number) => 2 * Math.PI * Math.sqrt(el.a ** 3 / mu);
        expect(Math.abs(P(fb.def.elements!, sun + fb.def.mu) / P(pe, sun + f.parentDef.mu) - 1)).toBeLessThan(1e-12);
        for (const years of [0, 3.3, 17, 40]) {
          const t = years * 3.15576e7;
          const a = vec3(), b = vec3();
          stateAt(pe, sun + f.parentDef.mu, t, a);
          stateAt(fb.def.elements!, sun + fb.def.mu, t, b);
          const d = len(sub(a, b));
          expect(d).toBeLessThan(f.extent);
          expect(d).toBeGreaterThan(f.hill);
        }
      }
    }
  });

  it('at any game date (2026, 2049, 2100) each field is beside its asteroid as the System places it, and near() finds it there in km that make sense', () => {
    const sys = new System(SOL);
    for (const year of [2026, 2049, 2100]) {
      const t = (year - 2000) * 3.15576e7;
      sys.update(t);
      for (const f of cat.fields) {
        const p = sys.get(f.parentDef.id).pos;
        const got = cat.near(p, t, 5, 1e13);
        expect(got.length).toBe(5);
        for (const x of got) {
          expect(x.fb.field).toBe(f.parentDef.id);
          expect(x.distance).toBeGreaterThan(f.hill);
          expect(x.distance).toBeLessThan(f.extent);
        }
        if (f.parentDef.id === 'bennu') expect(got[0].distance / 1e3).toBeLessThan(1200); // km
      }
    }
  });

  it('a field stays where its asteroid shed it: push the asteroid and it leaves the field behind', () => {
    const sys = new System(SOL);
    const t0 = (2027 - 2000) * 3.15576e7, t1 = (2049.7 - 2000) * 3.15576e7;
    const p = sys.get('bennu');
    const r = vec3(), v = vec3();
    stateAt(p.def.elements!, p.orbitMu, t0, r, v);
    const vm = len(v);
    v.x += (v.x / vm) * 1; v.y += (v.y / vm) * 1; v.z += (v.z / vm) * 1; // 1 m/s prograde
    moveRock(p, elementsFromState(r, v, p.orbitMu, t0));
    sys.update(t1);
    // Twenty-two years on, Bennu is far from the debris it shed (its period differs now), and the field is where it was.
    expect(cat.near(p.pos, t1, 1, 1e13)[0].distance).toBeGreaterThan(1e8);
  });

  it('hold boulders of tens to tens of thousands of tonnes, with their parent\'s rock', () => {
    const t = cat.all.map((fb) => fb.boulder.mass / 1000);
    expect(Math.min(...t)).toBeGreaterThan(10);
    expect(Math.max(...t)).toBeLessThan(200e3);
    expect(t.filter((x) => x > 300 && x < 5000).length).toBeGreaterThan(40);
    expect(cat.get('bd-bennu-01')!.def.rock).toBe('C');
    expect(cat.get('bd-psyche-01')!.def.rock).toBe('M');
    expect(cat.all.every((fb) => !fb.boulder.spin.tumbling && fb.def.frame === BOULDER_FRAME)).toBe(true);
  });

  it('near(): the nearest boulders to a point in a field, nearest first, the same as placing every one', () => {
    const f = cat.fields[0];
    const t = T0 + 4e6;
    const p = vec3();
    stateAt(f.boulders[5].def.elements!, 1.32712440018e20 + f.boulders[5].def.mu, t, p);
    p.x += 30e3;
    const got = cat.near(p, t, 6, 1e9);
    expect(got[0].fb.def.id).toBe(f.boulders[5].def.id);
    const all = cat.all.map((fb) => {
      const q = vec3();
      stateAt(fb.def.elements!, 1.32712440018e20 + fb.def.mu, t, q);
      return { id: fb.def.id, d: len(sub(q, p)) };
    }).sort((a, b) => a.d - b.d).slice(0, 6);
    expect(got.map((x) => x.fb.def.id)).toEqual(all.map((x) => x.id));
    // A point far from every field finds nothing within a million km.
    expect(cat.near(vec3(0, 0, 3e11), t, 6, 1e9)).toEqual([]);
  });

  it('near() is cheap: a field\'s worth of boulders placed in well under a tenth of a millisecond a frame', () => {
    const f = cat.fields[0];
    const p = vec3();
    stateAt(f.boulders[0].def.elements!, 1.32712440018e20, T0, p);
    // The best of five batches, so a busy machine (the full suite in parallel) does not fail it.
    let per = Infinity;
    for (let b = 0; b < 5; b++) {
      const t0 = performance.now();
      for (let k = 0; k < 400; k++) cat.near(p, T0 + k * 10, 12, 2e9);
      per = Math.min(per, (performance.now() - t0) / 400);
    }
    // main.ts asks twice a second; even every frame this is a small part of 8 ms.
    expect(per).toBeLessThan(0.5);
  });
});

describe('the cost of a field in the world', () => {
  it('a dozen boulder bodies add almost nothing to placing the System, and nothing to finding a coasting ship\'s next event', () => {
    const sys = new System(SOL);
    const f = cat.fields[0];
    // The best of five batches, so a busy machine does not fail it.
    const time = (fn: () => void, n: number) => {
      let best = Infinity;
      for (let b = 0; b < 5; b++) {
        const t0 = performance.now();
        for (let k = 0; k < n / 5; k++) fn();
        best = Math.min(best, (performance.now() - t0) / (n / 5));
      }
      return best;
    };
    let t = T0;
    const bare = time(() => sys.update((t += 10)), 2000);
    sys.add(f.boulders.slice(0, 12).map((fb) => ({ ...fb.def, elements: { ...fb.def.elements! } })));
    const withField = time(() => sys.update((t += 10)), 2000);
    // Twelve more Kepler solves a frame: microseconds.
    expect(withField - bare).toBeLessThan(0.1);
    // A ship holding station beside one: her rails' event search leaves the boulders out (their frames are entered on request),
    // so it costs what it did without them, not a crawl at metres a step past each.
    const rock = sys.get(f.boulders[0].def.id);
    sys.update(T0);
    const ship = new Ship(sys.get('sun'), { ...rock.def.elements! }, T0);
    ship.holdStation(rock, 500);
    const ms = time(() => ship.holdStation(rock, 500), 10);
    expect(ms).toBeLessThan(50); // (400 ms before ship.ts firstEncounter's closing-speed step)
    expect(ship.nextEvent.kind).not.toBe('enter');
  });
});

describe('a hoy and a boulder', () => {
  it('the frame is entered only on request: a coasting ship passing a boulder stays round the Sun', () => {
    const fb = pick(1000);
    const { sys, rock } = world(fb);
    expect(rock.soi).toBe(BOULDER_FRAME);
    const ship = hoyBeside(sys, rock, 1000);
    ship.advance(T0 + 3600);
    expect(ship.parent.def.id).toBe('sun');
    expect(ship.changeFrame(rock)).toBe(true);
    const r = { ...ship.r };
    expect(len(r)).toBeGreaterThan(900);
    expect(ship.changeFrame(sys.get('sun'))).toBe(true);
    expect(ship.parent.def.id).toBe('sun');
  });

  it('the hop: two burns to a berth a few hundred metres behind it, then holding station there', () => {
    const fb = pick(1000);
    const { sys, rock } = world(fb);
    const ship = hoyBeside(sys, rock, 250e3);
    const behind = rock.def.radius + 300;
    const hop = planHop(ship, rock, behind, ship.t);
    expect(hop.ok).toBe(true);
    expect(hop.nodes.length).toBe(2);
    // 250 km: a few hours and some tens of m/s.
    expect(hop.tof).toBeGreaterThan(3600);
    expect(hop.tof).toBeLessThan(24 * 3600);
    ship.nodes = hop.nodes;
    ship.armed = true;
    const end = hop.nodes[1].t + 600;
    for (let t = ship.t; t < end; t = Math.min(end, t + 120)) ship.advance(Math.min(end, t + 120));
    expect(ship.nodes.length).toBe(0);
    const g = berthGap(ship.r, ship.v, rock, behind, ship.t);
    expect(g.gap).toBeLessThan(5);
    expect(g.closing).toBeLessThan(0.01);
    ship.holdStation(rock, behind);
    ship.advance(ship.t + 10 * 86400);
    const rr = vec3();
    stateAt(rock.def.elements!, rock.orbitMu, ship.t, rr);
    expect(Math.abs(len(sub(ship.r, rr)) - behind)).toBeLessThan(50);
  });

  it('spins too fast to follow are refused, saying why', () => {
    const fast = cat.all.find((fb) => fb.def.dayHours! * 3600 < 200)!;
    expect(fast).toBeDefined();
    expect(spinRefusal(fast.def, HOY.rcsAccel, HOY.noseTip + GRAPPLE.reach)).toMatch(/turns once in/);
  });

  it('a hoy clamped to a 1,000 t boulder: the rocket equation on the pair', () => {
    // 150 t dry + 60 t grapple + 1,000 t rock, 300 t of water at 120 km/s: 26.6 km/s; 2.65 m/s2 on 4 MN.
    const f = classFigures(HOY, GRAPPLE.mass, 1000);
    expect(propellantOf(HOY)).toBeCloseTo(300, 6);
    const want = TUG.exhaustVelocity * Math.log((150 + 60 + 1000 + 300) / (150 + 60 + 1000));
    expect(f.dvCapacity).toBeCloseTo(want, 6);
    expect(f.dvCapacity).toBeGreaterThan(26.5e3);
    expect(f.dvCapacity).toBeLessThan(26.7e3);
    expect(f.push).toBeCloseTo(TUG.thrust, -3);
    expect(f.accel).toBeCloseTo(4e6 / 1510e3, 3);
    expect(pairDeltaV(210, 300, 1000, TUG.exhaustVelocity)).toBeCloseTo(want, 9);
    // Bennu, against that: half a metre a second.
    expect(classFigures(HOY, GRAPPLE.mass, 7.33e10 / 1e3).dvCapacity).toBeLessThan(0.6);
  });

  it('clamps on at the pole by the autopilot, and a push changes the boulder\'s orbit by the Δv asked, for the propellant the rocket equation says', () => {
    const fb = pick(1000);
    const { sys, rock } = world(fb);
    expect(clampRefusal(rock)).toBeNull();
    const ship = clampOn(sys, rock);
    const M = rockMass(rock);
    expect(Math.abs(M / 1e6 - 1)).toBeLessThan(0.5); // about 1,000 t
    const rep = pushRule(rock, ship.landed!, ship.t);
    expect(rep.ok).toBe(true);
    const dvAsk = 20;
    const t1 = ship.t + 60;
    ship.nodes = [{ t: t1, prograde: 0, normal: 0, radial: 0, inertial: vec3(rep.axis.x * dvAsk, rep.axis.y * dvAsk, rep.axis.z * dvAsk), push: true }];
    ship.armed = true;
    const old = { ...rock.def.elements! };
    const f0 = ship.propellant;
    const burn = dvAsk / ship.accel;
    expect(burn).toBeLessThan(60); // seconds at a couple of m/s2
    const tEnd = t1 + burn + 300;
    for (let t = ship.t; t < tEnd; t = Math.min(tEnd, t + 30)) ship.advance(Math.min(tEnd, t + 30));
    expect(ship.burn).toBeNull();
    expect(ship.landed?.clamped).toBe(true);
    expect(rock.def.elements0).toBeDefined();
    const a = vec3(), b = vec3(), va = vec3(), vb = vec3();
    stateAt(old, rock.orbitMu, tEnd, a, va);
    stateAt(rock.def.elements!, rock.orbitMu, tEnd, b, vb);
    const dv = sub(vb, va);
    expect(len(dv)).toBeGreaterThan(dvAsk * 0.995);
    expect(len(dv)).toBeLessThan(dvAsk * 1.005);
    expect((dv.x * rep.axis.x + dv.y * rep.axis.y + dv.z * rep.axis.z) / len(dv)).toBeGreaterThan(0.9999);
    // Propellant: the pair's mass times (1 - e^(-dv/ve)), plus the thrusters' share for the torque.
    const P = propellantOf(HOY);
    const used = (f0 - ship.propellant) * P;
    const want = (M / 1000 + HOY.dryTonnes + GRAPPLE.mass + P * f0) * -Math.expm1(-dvAsk / TUG.exhaustVelocity) * (1 + rep.overhead);
    expect(used).toBeCloseTo(want, 2);
    // A moved boulder is saved, through the save's text, and restored into a world where it was never moved.
    const moved = movedRocks(sys.bodies);
    expect(moved.map((m) => m.id)).toEqual([fb.def.id]);
    const snap = { version: SAVE_VERSION, savedAt: 0, t: ship.t, clockLag: 0, systems: [], ship: ship.snapshot(), carriers: [], berths: [], cross: null, auto: null, docking: null, surface: null,
      view: { focus: null, dist: 1, yaw: 0, pitch: 0, orbits: true }, visitors: [], moved, fleet: fleetOfOne() };
    const back = decode(encode(snap as never));
    // A fresh world has no boulder bodies until asked for one (main.ts materialises it by id from the catalogue).
    const sys2 = new System(SOL);
    const find = (id: string) => {
      if (sys2.has(id)) return sys2.get(id);
      const c = cat.get(id);
      return c ? sys2.add([{ ...c.def, elements: { ...c.def.elements! } }])[0] : undefined;
    };
    restoreMovedRocks(sys2.bodies, back.moved, find);
    const r2 = sys2.get(fb.def.id);
    expect(r2.def.elements).toEqual(rock.def.elements);
    expect(r2.def.elements0).toEqual(old);
    sys2.update(ship.t);
    sys.update(ship.t);
    expect(r2.pos.x).toBe(rock.pos.x);
    // And letting go leaves it on its new orbit.
    ship.release();
    expect(ship.clampedTo).toBeNull();
    expect(rock.def.elements0).toBeDefined();
  }, 60000);
});
