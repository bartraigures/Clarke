// "I clamp a rock, then I set a destination, and the rock falls off" (owner, 2026-12-14).
//
// Go to while clamped flies the pair with the rock's autopilot (pairpilot.ts). Its first act on committing
// was a change of grip for the first push, though that push was 500 days off: she let go at once, and the
// clamping autopilot took her round the rock at its 500 m going-round radius, 400 m out at 5 m/s, which
// looked exactly like the rock falling off. Her autosave (made when she left the "ground") then held her
// free beside the rock with no autopilot (the rock's autopilot is not saved), so a reload lost the rock.
// The owner's save is that: a hoy 300 m from Bennu b33 at 5 m/s, grapple out, not clamped.
//
// Now: she keeps the rock until shortly before the push that needs the new grip (GRIP_AHEAD), and a change
// of grip is a short hop round the rock (SurfacePilot.clamp hop: her own reach clear, not 500 m).
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3 } from './kepler';
import { BoulderCatalogue } from './boulderfield';
import { GRAPPLE, polePoint, rockMass } from './grapple';
import { generatedGround } from './landings';
import { GRIP_AHEAD, PairPilot, planPair } from './pairpilot';
import { Ship } from './ship';
import { SHIP_CLASSES, applyClassLoad, fitClass } from './shipclass';
import { SOL } from './sol';
import { SurfacePilot } from './surfacepilot';
import { System, type Body } from './system';

/** The owner's: the date, the rock, and the hoy's propellant spent (rock-fell-off.clarke.json). */
const OWNER = { t: 1085656603.7178504, rock: 'bd-bennu-33', dvSpent: 46994.90781665424 };
const SAVE = '/private/tmp/claude-501/s/401593977521/scratchpad/rock-fell-off.clarke.json';
const HOY = SHIP_CLASSES.hoy;
const cat = new BoulderCatalogue(SOL);

/** A hoy clamped at the pole of the boulder `id` at t, as she would be after key 5 (the hoy's grapple is built in). */
function clampedHoy(id: string, t: number, dvSpent: number): { sys: System; ship: Ship; rock: Body } {
  const fb = cat.get(id)!;
  const sys = new System(SOL);
  const [rock] = sys.add([{ ...fb.def, elements: { ...fb.def.elements! } }]);
  sys.update(t);
  const sun = sys.get('sun');
  const r = vec3(), v = vec3();
  stateAt(rock.def.elements!, rock.orbitMu, t, r, v);
  r.x += 300; r.y += 500; r.z += 700;
  const ship = new Ship(sun, elementsFromState(r, v, sun.def.mu, t), t);
  fitClass(ship, HOY);
  ship.dvSpent = dvSpent;
  const g = generatedGround(rock.def)!;
  ship.groundOf = (b: Body) => (b === rock ? g : null);
  ship.grapple = GRAPPLE;
  ship.changeFrame(rock);
  const at = polePoint(rock, g, 1);
  const p = SurfacePilot.clamp(ship, rock, { lat: at.lat, lon: at.lon }, 'axis');
  while (!p.done && !ship.crashed && ship.t < t + 12 * 3600) p.flyTo(ship.t + 60);
  expect(ship.landed?.clamped).toBe(true);
  applyClassLoad(ship, HOY, GRAPPLE.mass, rockMass(rock));
  return { sys, ship, rock };
}

/**
 * Commit Go to `target` and fly on, `chunk` s a call (a frame at warp), to the end of the first push: when she
 * first let go, how far from the rock's centre and how fast against it she went while off it, and whether she
 * is clamped again.
 */
function firstPush(id: string, t: number, dvSpent: number, target: string, chunk: number) {
  const { sys, ship } = clampedHoy(id, t, dvSpent);
  const plan = planPair(ship, sys.get(target), { mode: 'now' });
  expect(plan.ok, plan.reason).toBe(true);
  const pilot = new PairPilot(ship, sys.get(target), { mode: 'now' }, plan);
  let letGo = -1, far = 0, fast = 0, afterDay = '';
  while (!pilot.done && pilot.pushes < 1 && ship.t < t + 800 * 86400) {
    pilot.flyTo(ship.t + chunk);
    if (!afterDay && ship.t > t + 86400) afterDay = ship.clampedTo ? 'clamped' : 'free';
    if (!ship.clampedTo) {
      if (letGo < 0) letGo = ship.t;
      far = Math.max(far, Math.hypot(ship.r.x, ship.r.y, ship.r.z));
      fast = Math.max(fast, Math.hypot(ship.v.x, ship.v.y, ship.v.z)); // (the rock's pull is nothing: against its centre)
    }
  }
  return { pilot, ship, plan, letGo, far, fast, afterDay };
}

describe('Go to while clamped never drops the rock (owner, 2026-12-14)', () => {
  it('a hoy clamped to Bennu b33 keeps it until shortly before the first push, then changes grip in a short hop', () => {
    const o = firstPush(OWNER.rock, OWNER.t, OWNER.dvSpent, 'tranquil', 10);
    expect(o.pilot.failed).toBe('');
    expect(o.afterDay).toBe('clamped'); // (was let go 11 minutes after committing)
    expect(o.pilot.pushes).toBe(1);
    expect(o.ship.clampedTo?.def.id).toBe(OWNER.rock);
    // The change of grip came within GRIP_AHEAD and a bit of the push (the first push is 500 days off).
    const firstPushAt = OWNER.t + 400 * 86400;
    expect(o.letGo).toBeGreaterThan(firstPushAt);
    // A hop round a 5 m rock, not a trip 400 m out at 5 m/s.
    expect(o.far).toBeLessThan(120);
    expect(o.fast).toBeLessThan(3);
    expect(GRIP_AHEAD).toBeLessThanOrEqual(3 * 3600);
    
  });

  it('the same at warp (a long frame): she is clamped again before the push', () => {
    const o = firstPush(OWNER.rock, OWNER.t, OWNER.dvSpent, 'highdock', 1000);
    expect(o.pilot.failed).toBe('');
    expect(o.pilot.pushes).toBe(1);
    expect(o.ship.clampedTo?.def.id).toBe(OWNER.rock);
  });

  it.skipIf(!existsSync(SAVE))('the owner\'s save is the change of grip in flight: the hoy free beside b33, grapple out', () => {
    const f = JSON.parse(readFileSync(SAVE, 'utf8'));
    const s = f.save.ship;
    expect(s.parent).toBe(OWNER.rock);
    expect(s.landed).toBeNull(); // not clamped
    expect(s.grapple?.out).toBe(1);
    const d = Math.hypot(s.r.x, s.r.y, s.r.z), v = Math.hypot(s.v.x, s.v.y, s.v.z);
    expect(d).toBeGreaterThan(150); // out at the old going-round radius...
    expect(d).toBeLessThan(520);
    expect(v).toBeGreaterThan(3); // ...at its speed
    expect(f.save.fleet.ships[f.save.fleet.active].cls).toBe('hoy');
    // And from her date and tanks, the trip now keeps the rock till the push, and hops close.
    const o = firstPush(s.parent, f.save.t, s.dvSpent, 'tranquil', 10);
    expect(o.afterDay).toBe('clamped');
    expect(o.far).toBeLessThan(120);
  });
});
