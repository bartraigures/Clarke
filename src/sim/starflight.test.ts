import { describe, expect, it } from 'vitest';
import { vec3, type Vec3 } from './kepler';
import { Starship } from './starflight';
import { C, G0, Voyage } from './voyage';

const LY = 9.4607304725808e15, YEAR = 365.25 * 86400;

/** Fly as the game does: big steps far out, small ones close in. Returns home time taken. */
function fly(s: Starship, done: () => boolean, limit = 50 * YEAR): number {
  let t = 0, n = 0;
  while (!done() && t < limit && n++ < 20000) {
    const dt = Math.min(Math.max(0.25 * s.timeToGo(), 0.5), 2e6);
    s.step(Number.isFinite(dt) ? dt : 2e6);
    t += Number.isFinite(dt) ? dt : 2e6;
  }
  return t;
}
const at = (x: number, y = 0, z = 0) => ({ name: 'there', pos: () => vec3(x, y, z), vel: () => vec3(), cruise: 1 });

describe('a carrier flown by forces', () => {
  it('reaches Proxima and stops there, in the time the textbook gives', () => {
    const s = new Starship(vec3(), vec3(), vec3(0, 1, 0)); // bow pointing the wrong way to begin with
    s.setGoal(at(4.2465 * LY));
    const home = fly(s, () => s.arrived);
    const book = new Voyage(vec3(), vec3(4.2465 * LY, 0, 0), G0, 0);
    expect(s.arrived).toBe(true);
    expect(Math.abs(s.pos.x - 4.2465 * LY)).toBeLessThan(2100);
    expect(s.speed).toBeLessThan(2);
    // A shade slower than the ideal: it keeps a little braking in hand and has to turn round.
    expect(home / book.home).toBeGreaterThan(1);
    expect(home / book.home).toBeLessThan(1.02);
    const aboard = home - s.lag;
    expect(aboard / book.ship).toBeGreaterThan(1);
    expect(aboard / book.ship).toBeLessThan(1.03);
    console.log(`Proxima: ${(home / YEAR).toFixed(3)} yr at home (ideal ${(book.home / YEAR).toFixed(3)}), ${(aboard / YEAR).toFixed(3)} aboard (ideal ${(book.ship / YEAR).toFixed(3)})`);
  });

  it('coasts for ever when the drive is cut, and can stop dead between the stars', () => {
    const s = new Starship(vec3(), vec3(), vec3(1, 0, 0));
    s.setGoal(at(10 * LY));
    fly(s, () => s.pos.x > 2 * LY);
    s.coast();
    const v = s.speed, x = s.pos.x;
    expect(v / C).toBeGreaterThan(0.9);
    s.step(YEAR);
    expect(s.speed).toBeCloseTo(v, 3);
    expect((s.pos.x - x) / (v * YEAR)).toBeCloseTo(1, 9);
    expect(s.throttle).toBe(0);
    s.stop();
    fly(s, () => !s.stopping);
    expect(s.speed).toBeLessThan(0.1);
    expect(s.pos.x).toBeGreaterThan(3 * LY);
    expect(s.pos.x).toBeLessThan(10 * LY);
    // And from rest out there, it can be sent on, or somewhere else entirely.
    s.setGoal(at(3 * LY, 4 * LY, 0));
    fly(s, () => s.arrived);
    expect(Math.hypot(s.pos.x - 3 * LY, s.pos.y - 4 * LY, s.pos.z)).toBeLessThan(2000);
  });

  it('can be turned for a new star while at speed', () => {
    const s = new Starship(vec3(), vec3(), vec3(1, 0, 0));
    s.setGoal(at(8 * LY));
    fly(s, () => s.pos.x > 3 * LY);
    s.setGoal(at(5 * LY, 6 * LY, -2 * LY));
    fly(s, () => s.arrived);
    expect(s.arrived).toBe(true);
    expect(s.speed).toBeLessThan(2);
  });

  it('keeps to a cruising speed when asked, and never passes light speed', () => {
    const s = new Starship(vec3(), vec3(), vec3(1, 0, 0));
    s.setGoal({ ...at(6 * LY), cruise: 0.5 });
    let top = 0;
    const home = fly(s, () => (top = Math.max(top, s.speed), s.arrived));
    expect(top / C).toBeGreaterThan(0.499);
    expect(top / C).toBeLessThan(0.5001);
    expect(home / YEAR).toBeGreaterThan(12);
    expect(home / YEAR).toBeLessThan(13.2);
    const fast = new Starship(vec3(), vec3(), vec3(1, 0, 0));
    fast.setGoal(at(400 * LY));
    fly(fast, () => fast.pos.x > 200 * LY, 400 * YEAR);
    expect(fast.speed).toBeLessThan(C);
    expect(fast.gamma).toBeGreaterThan(190);
  });

  it('meets a moving berth: comes to rest against a place that is itself in orbit', () => {
    const w = vec3(2000, 29000, 0);
    let t = 0;
    const s = new Starship(vec3(0.3 * LY, 0, 0), vec3(), vec3(1, 0, 0));
    s.setGoal({ name: 'home', pos: (at) => vec3(w.x * at, w.y * at, 0), vel: () => w, cruise: 1 });
    let n = 0;
    while (!s.arrived && t < 5 * YEAR && n++ < 20000) {
      const dt = Math.min(Math.max(0.25 * s.timeToGo(), 0.5), 2e6);
      s.step(dt);
      t += dt;
    }
    expect(s.arrived).toBe(true);
    expect(Math.hypot(s.u.x - w.x, s.u.y - w.y, s.u.z)).toBeLessThan(2);
  });

  it('a small ship with little propellant still gets there, slowly, and arrives with some left', () => {
    // A packet: 8,000 km/s of propellant in all, so it cruises at under half of that.
    const s = new Starship(vec3(), vec3(), vec3(1, 0, 0));
    s.dvBudget = 8e6;
    s.setGoal({ ...at(4.2465 * LY), cruise: (0.48 * 8e6) / C });
    const home = fly(s, () => s.arrived, 1000 * YEAR);
    expect(s.arrived).toBe(true);
    expect(home / YEAR).toBeGreaterThan(320);
    expect(home / YEAR).toBeLessThan(340);
    expect(s.dvUsed).toBeLessThan(8e6);
    expect(s.dvUsed).toBeGreaterThan(7.6e6);
    expect(s.lag / YEAR).toBeLessThan(0.05); // barely any time dilation at 1% of light speed
    console.log(`Packet to Proxima: ${(home / YEAR).toFixed(0)} years, ${(100 * (1 - s.dvUsed / 8e6)).toFixed(1)}% of propellant left`);
  });

  it('with too little propellant to stop, runs dry and can then only coast', () => {
    const s = new Starship(vec3(), vec3(1e6, 0, 0), vec3(1, 0, 0));
    s.dvBudget = 4e5;
    s.stop();
    fly(s, () => s.dry, 10 * YEAR);
    expect(s.dry).toBe(true);
    const v = s.speed;
    expect(v / 6e5).toBeCloseTo(1, 2);
    s.step(YEAR);
    expect(s.speed).toBeCloseTo(v, 0);
    expect(s.throttle).toBe(0);
  });

  it('with little propellant left, sets off again without spending what it needs to stop', () => {
    const s = new Starship(vec3(4 * LY, 0, 0), vec3(29000, 5000, 0), vec3(1, 0, 0)); // still moving, as after a hurried arrival
    s.dvBudget = 3.1e5;
    s.setGoal(at(0)); // home, flat out
    fly(s, () => false, 200 * YEAR);
    expect(s.dry).toBe(false);
    expect(s.throttle).toBe(0); // cruising
    const left = s.dvBudget - s.dvUsed;
    expect(left).toBeGreaterThan(1.05 * s.speed);
    expect(s.speed).toBeGreaterThan(1.0e5);
    expect(s.u.x).toBeLessThan(0);
  });
});

describe('the final approach', () => {
  it('only ever pushes off the bow axis with the weak thrusters', () => {
    // Come in from 20,000 km, moving sideways, bow pointing the wrong way.
    const s = new Starship(vec3(2e7, 0, 0), vec3(0, 300, 50), vec3(0, 1, 0));
    s.setGoal(at(0));
    let mainSteps = 0, pureMain = 0, rcsSteps = 0, n = 0;
    while (!(s.miss < 20 && s.closing < 0.2) && n++ < 200000) {
      // One sub-step at a time, so the bow does not move between the push and the check.
      // (step() keeps its sub-steps under 0.02 timeToGo + 0.2 s, and under 1 s near the mark.)
      const dt = Math.min(Math.max(0.25 * s.timeToGo(), 0.5), 0.02 * s.timeToGo() + 0.2, s.miss < 45e3 ? 1 : Infinity);
      const u0 = vec3(s.u.x, s.u.y, s.u.z);
      s.step(dt);
      const dx = s.u.x - u0.x, dy = s.u.y - u0.y, dz = s.u.z - u0.z;
      const b = s.bow, along = dx * b.x + dy * b.y + dz * b.z;
      const off = Math.hypot(dx - along * b.x, dy - along * b.y, dz - along * b.z);
      // Whatever is not along the bow is the thrusters' doing, and they are weak. (Seen from home a
      // push across the motion is weaker by gamma, so allow (gamma - 1) of the change, ~1e-9 here.)
      const slack = 2 * (s.gamma - 1) * Math.hypot(dx, dy, dz) + 1e-12 * Math.hypot(s.u.x, s.u.y, s.u.z);
      expect(off).toBeLessThanOrEqual(s.rcsAccel * s.rcs * dt * (1 + 1e-9) + slack);
      if (s.throttle > 0) {
        mainSteps++;
        expect(along).toBeGreaterThan(0); // the drive pushes the bow forward, never back
        if (s.rcs === 0) {
          pureMain++;
          expect(off).toBeLessThanOrEqual(slack);
        }
      }
      if (s.rcs > 0) rcsSteps++;
      expect(s.rcs).toBeLessThanOrEqual(1);
    }
    expect(s.miss).toBeLessThan(20);
    expect(mainSteps).toBeGreaterThan(10);
    expect(pureMain).toBeGreaterThan(10);
    expect(rcsSteps).toBeGreaterThan(10);
  });

  it('settles on the mark at a resting goal, and leaves the bow as asked', () => {
    const s = new Starship(vec3(), vec3(), vec3(1, 0, 0));
    s.setGoal({ ...at(0.05 * LY, 0.01 * LY, 0), bow: vec3(0, 0, 1) });
    fly(s, () => s.arrived);
    expect(s.arrived).toBe(true);
    let lastMain = 0;
    fly(s, () => (s.throttle > 0 && (lastMain = s.miss), s.miss < 20 && s.closing < 0.2 && s.bow.z > 0.9999), YEAR);
    expect(s.miss).toBeLessThan(50);
    expect(s.closing).toBeLessThan(0.5);
    expect(s.bow.z).toBeGreaterThan(0.9999);
    expect(s.arrived).toBe(true);
    expect(lastMain).toBe(0); // the main drive was done with before the end; the thrusters settled her
  });

  it('settles on the mark against a goal moving at tens of km/s', () => {
    const w = vec3(-20000, 29000, 3000);
    const s = new Starship(vec3(0.05 * LY, 0, 0), vec3(), vec3(1, 0, 0));
    s.setGoal({ name: 'berth', pos: (t) => vec3(w.x * t, w.y * t, w.z * t), vel: () => w, cruise: 1 });
    fly(s, () => s.miss < 20 && s.closing < 0.2, 5 * YEAR);
    expect(s.miss).toBeLessThan(50);
    expect(s.closing).toBeLessThan(0.5);
    expect(Math.hypot(s.u.x - w.x, s.u.y - w.y, s.u.z - w.z)).toBeLessThan(0.5);
    // And she stays there.
    for (let i = 0; i < 100; i++) s.step(30);
    expect(s.miss).toBeLessThan(50);
  });

  it('settles from a standing start a few km off, on thrusters and drive', () => {
    for (const x of [1500, 8000, 25000]) {
      const s = new Starship(vec3(), vec3(), vec3(0, -1, 0));
      s.setGoal(at(x, 0, 0));
      const t = fly(s, () => s.miss < 20 && s.closing < 0.2, YEAR);
      expect(s.miss).toBeLessThan(50);
      expect(t).toBeLessThan(3600);
    }
  });
});

describe('arriving at a planet round another star', () => {
  // As the game sends her to Proxima b: from rest 0.3 AU out from the star, to a point on a circular
  // orbit 7.3e9 m out (47 km/s, 11 days round), optionally itself circling a small planet; the star's
  // (and planet's) gravity acting on her throughout.
  const MU = 1.6e19, R = 7.3e9, MUP = 5e14, RP = 3e7, DAY = 86400;
  const W = Math.sqrt(MU / R ** 3), WP = Math.sqrt(MUP / RP ** 3);
  function proximaB(planet: boolean, small: boolean): Starship {
    const s = new Starship(vec3(4.5e10, 0, 0), vec3(), vec3(0, 1, 0));
    s.accel = 9.81;
    s.dvBudget = small ? 3e5 : 12 * C;
    const pp = (t: number) => vec3(R * Math.cos(W * t), R * Math.sin(W * t), 0);
    s.gravity = (p: Vec3, o: Vec3) => {
      let r = Math.hypot(p.x, p.y, p.z), k = -MU / r ** 3;
      o.x += k * p.x; o.y += k * p.y; o.z += k * p.z;
      if (!planet) return;
      const q = pp(s.time), dx = p.x - q.x, dy = p.y - q.y, dz = p.z - q.z;
      r = Math.hypot(dx, dy, dz); k = -MUP / r ** 3;
      o.x += k * dx; o.y += k * dy; o.z += k * dz;
    };
    s.setGoal({
      name: 'b', cruise: small ? (0.4 * 3e5) / C : 0.02,
      pos: (t) => { const a = pp(t); if (planet) { a.x += RP * Math.cos(WP * t); a.y += RP * Math.sin(WP * t); } return a; },
      vel: (t) => {
        const a = vec3(-R * W * Math.sin(W * t), R * W * Math.cos(W * t), 0);
        if (planet) { a.x -= RP * WP * Math.sin(WP * t); a.y += RP * WP * Math.cos(WP * t); }
        return a;
      },
    });
    return s;
  }
  /** Fly until on the mark; then check she stays there. Returns the time taken, s. */
  function settle(s: Starship, fixed: number, most: number): number {
    let t = 0, n = 0;
    const there = () => s.miss < 50 && s.closing < 0.5;
    while (!there() && t < most && n++ < 100000) {
      const dt = fixed || Math.min(Math.max(0.25 * s.timeToGo(), 0.5), 2e6);
      s.step(dt);
      t += dt;
    }
    expect(there()).toBe(true);
    for (let i = 0; i < 6 * 3600; i += 200) { s.step(200); expect(there()).toBe(true); }
    return t;
  }
  for (const planet of [false, true]) {
    for (const fixed of [0, 200]) {
      it(`a big ship gets there in under 2 days and stays (${planet ? 'round a planet' : 'plain orbit'}, ${fixed ? '200 s steps' : 'stepped by timeToGo'})`, () => {
        const s = proximaB(planet, false);
        const t = settle(s, fixed, 4 * DAY);
        expect(t / DAY).toBeLessThan(2);
        expect(s.dry).toBe(false);
      });
      it(`a small ship with 300 km/s of propellant gets there too (${planet ? 'round a planet' : 'plain orbit'}, ${fixed ? '200 s steps' : 'stepped by timeToGo'})`, () => {
        // Cruising at 120 km/s, it can be no quicker than 3.6 days.
        const s = proximaB(planet, true);
        const t = settle(s, fixed, 8 * DAY);
        expect(t / DAY).toBeLessThan(4.5);
        expect(s.dry).toBe(false);
      });
    }
  }
});

describe('point and burn', () => {
  it('swings to the direction given and burns the dv asked for', () => {
    const s = new Starship(vec3(), vec3(), vec3(1, 0, 0));
    const dir = vec3(0, 0.6, 0.8);
    s.burn(dir, 1000);
    expect(s.burnLeft).toBe(1000);
    const tgo = s.timeToGo();
    expect(tgo).toBeGreaterThan(1000 / G0 + 0.5 * Math.PI / s.turnRate - 1); // includes the swing
    fly(s, () => s.burnLeft === 0);
    expect(s.burnLeft).toBe(0);
    expect(s.throttle).toBe(0);
    const v = s.u.x * 0 + s.u.y * dir.y + s.u.z * dir.z;
    expect(v / 1000).toBeCloseTo(1, 3);
    expect(Math.abs(s.speed - 1000)).toBeLessThan(1);
    expect(Math.abs(s.u.x)).toBeLessThan(1e-9);
    expect(s.dvUsed).toBeCloseTo(1000, 6);
    expect(s.bow.y).toBeCloseTo(0.6, 9);
    expect(s.bow.z).toBeCloseTo(0.8, 9);
    // Then she coasts.
    const x = s.speed;
    s.step(1e4);
    expect(s.speed).toBe(x);
    expect(s.timeToGo()).toBe(Infinity);
  });

  it('at high speed adds rapidity, not speed', () => {
    const s = new Starship(vec3(), vec3(0.8 * C, 0, 0), vec3(1, 0, 0));
    s.burn(vec3(1, 0, 0), 0.1 * C);
    fly(s, () => s.burnLeft === 0, 10 * YEAR);
    expect(Math.atanh(s.speed / C)).toBeCloseTo(Math.atanh(0.8) + 0.1, 5);
    expect(s.dvUsed / (0.1 * C)).toBeCloseTo(1, 9);
  });

  it('stops early when the tanks run dry', () => {
    const s = new Starship(vec3(), vec3(), vec3(1, 0, 0));
    s.dvBudget = 400;
    s.burn(vec3(1, 0, 0), 1000);
    fly(s, () => s.burnLeft === 0);
    expect(s.dry).toBe(true);
    expect(s.burnLeft).toBe(0);
    expect(s.speed).toBeCloseTo(400, 6);
    s.step(100);
    expect(s.throttle).toBe(0);
    expect(s.speed).toBeCloseTo(400, 6);
  });

  it('can be called off, and replaces any other order', () => {
    const s = new Starship(vec3(), vec3(), vec3(1, 0, 0));
    s.setGoal(at(LY));
    s.burn(vec3(-1, 0, 0), 1000);
    expect(s.goal).toBe(null);
    s.step(50); // still swinging round
    expect(s.dvUsed).toBe(0);
    for (let i = 0; i < 40; i++) s.step(10);
    const left = s.burnLeft, v = s.speed;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(1000);
    expect(s.u.x).toBeLessThan(0);
    s.coast();
    expect(s.burnLeft).toBe(0);
    s.step(100);
    expect(s.throttle).toBe(0);
    expect(s.speed).toBe(v);
    s.burn(vec3(1, 0, 0), 10);
    s.stop();
    expect(s.burnLeft).toBe(0);
    s.burn(vec3(1, 0, 0), 10);
    s.setGoal(at(0));
    expect(s.burnLeft).toBe(0);
  });
});
