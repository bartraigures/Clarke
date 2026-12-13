import { describe, expect, it } from 'vitest';
import {
  DT, GRIP, ROVER_CLASSES, RockCache, advanceRover, brakingDistance, climbLimit, crestSpeed, driveTo, levelRange, newRover, roverMass, speedOf, stepRover,
  tipSlope, tripSpeed, type RoverEnv, type RoverInput, type RoverRock, type RoverState,
} from './rover';

const D = Math.PI / 180;
const MOON = { R: 1737.4e3, mu: 4.9048695e12 };
const C = ROVER_CLASSES.rover;
const gOf = (w: { R: number; mu: number }) => w.mu / (w.R * w.R);
/** A world of radius R whose ground is R + h(east, north) about (0, 0). */
function world(w: { R: number; mu: number }, h: (e: number, n: number) => number = () => 0, more: Partial<RoverEnv> = {}): RoverEnv {
  return { mu: w.mu, ground: (lat, lon) => w.R + h(lon * D * w.R * Math.cos(lat * D), lat * D * w.R), ...more };
}
/** East and north of her, m. */
const where = (s: RoverState, R: number) => ({ e: s.lon * D * R * Math.cos(s.lat * D), n: s.lat * D * R });
const drive = (throttle: number, steer = 0, brake = 0): RoverInput => ({ throttle, steer, brake, crewed: true });
/** Step her n times with a fixed input. */
function run(s: RoverState, env: RoverEnv, inp: RoverInput, seconds: number, cache = new RockCache()): string[] {
  const news: string[] = [];
  for (let k = 0; k < Math.round(seconds / DT); k++) news.push(...stepRover(s, inp, env, cache));
  return news;
}
const rover = (env: RoverEnv, heading = 0) => newRover('rover', 'moon', 0, 0, heading, env.ground, 0);

describe('rover figures', () => {
  it('are plausible for a two-crew pressurised rover', () => {
    expect(roverMass(C)).toBeCloseTo(7400, 0);
    const g = gOf(MOON);
    // The Moon: about 50 m to stop from cruising speed, a 2 m/s trip speed, climbs about 26 deg.
    expect(brakingDistance(8, g, GRIP.regolith!.mu)).toBeCloseTo(32.9, 0);
    expect(tripSpeed(C, g)).toBeGreaterThan(1.5);
    expect(tripSpeed(C, g)).toBeLessThan(2.5);
    expect(tripSpeed(C, 9.81)).toBeGreaterThan(4);
    expect(climbLimit(C, g, GRIP.regolith!) / D).toBeCloseTo(26.6, 0);
    expect(tipSlope(C) / D).toBeGreaterThan(50);
    // Leaves a 20 m crest above about 5.7 m/s on the Moon, 14 m/s at 1 g.
    expect(crestSpeed(20, g)).toBeCloseTo(5.69, 1);
    // Range at cruise on the Moon, no sun: several hundred km.
    const km = levelRange(C, 8, g, GRIP.regolith!.crr) / 1000;
    expect(km).toBeGreaterThan(400);
    expect(km).toBeLessThan(1500);
  });
});

describe('traction', () => {
  it('on the Moon her grip limits her pull; near 1 g her motors do', () => {
    const moon = world(MOON);
    const s = rover(moon);
    run(s, moon, drive(1), 2);
    const aMoon = s.vf / 2;
    const g = gOf(MOON), grip = GRIP.regolith!;
    expect(aMoon).toBeCloseTo((grip.mu - grip.crr) * g, 1);
    const earth = world({ R: 6.371e6, mu: 3.986e14 });
    const e = newRover('rover', 'x', 0, 0, 0, earth.ground, 0);
    run(e, earth, drive(1), 2);
    const aEarth = e.vf / 2;
    // Motor-limited: stall force over mass, less rolling resistance (below the grip's 0.5 g).
    expect(aEarth).toBeCloseTo(C.motorForce / roverMass(C) - grip.crr * 9.82, 1);
    expect(aEarth).toBeLessThan((grip.mu - grip.crr) * 9.82);
  });

  it('reaches her top wheel speed on the flat and no more', () => {
    const moon = world(MOON);
    const s = rover(moon);
    run(s, moon, drive(1), 40);
    expect(s.vf).toBeGreaterThan(C.vmax - 0.8);
    expect(s.vf).toBeLessThanOrEqual(C.vmax + 1e-6);
  });

  it('stops within the grip-limited distance', () => {
    const moon = world(MOON);
    const s = rover(moon);
    s.vf = 8;
    const e0 = where(s, MOON.R).n;
    run(s, moon, drive(0, 0, 1), 20);
    const d = where(s, MOON.R).n - e0;
    expect(s.vf).toBe(0);
    const g = gOf(MOON), grip = GRIP.regolith!;
    expect(d).toBeLessThan(brakingDistance(8, g, grip.mu) * 1.02);
    expect(d).toBeGreaterThan(brakingDistance(8, g, grip.mu + grip.crr) * 0.95);
  });

  it('full throttle from rest on Mars: traction control, no SLIDING on level ground (seen 2026-12-13 at Fairlead Strand)', () => {
    const mars = world({ R: 3389.5e3, mu: 4.2828e13 });
    const s = rover(mars);
    let slid = false;
    for (let i = 0; i < 600; i++) {
      run(s, mars, drive(1, -0.05), 1 / 60);
      slid ||= s.sliding;
    }
    expect(slid).toBe(false);
    expect(s.vf).toBeGreaterThan(5);
  });

  it('slides in a turn too tight for her speed, not in one she can hold', () => {
    const moon = world(MOON);
    const slow = rover(moon);
    slow.vf = 2;
    run(slow, moon, drive(0.2, 0.5), 1);
    expect(slow.sliding).toBe(false);
    const fast = rover(moon);
    fast.vf = 9;
    const h0 = fast.heading;
    run(fast, moon, drive(0.2, 1), 1);
    expect(fast.sliding).toBe(true);
    // She turned, but less than her wheels asked (understeer): lateral acceleration held to her grip.
    const turned = Math.abs(fast.heading - h0);
    const asked = (9 * Math.tan(C.steerMax)) / (C.wheelbase / 2);
    expect(turned).toBeLessThan(asked * 0.5);
    expect(turned).toBeGreaterThan(0);
  });
});

describe('slopes', () => {
  const slope = (deg: number) => world(MOON, (_e, n) => n * Math.tan(deg * D));
  it('climbs 20 deg of regolith on the Moon', () => {
    const env = slope(20);
    const s = rover(env); // heading north: uphill
    run(s, env, drive(1), 10);
    expect(s.vf).toBeGreaterThan(1);
    expect(where(s, MOON.R).n).toBeGreaterThan(5);
  });
  it('cannot climb 30 deg (past her grip less her rolling resistance): no headway', () => {
    const env = slope(30);
    const s = rover(env);
    run(s, env, drive(1), 5);
    expect(where(s, MOON.R).n).toBeLessThan(0.05);
  });
  it('holds on her brakes up to atan(mu), slides on steeper', () => {
    const held = slope(28), steep = slope(38);
    const a = rover(held), b = rover(steep);
    run(a, held, drive(0), 5);
    run(b, steep, drive(0), 5);
    expect(Math.abs(where(a, MOON.R).n)).toBeLessThan(0.01);
    expect(where(b, MOON.R).n).toBeLessThan(-1);
  });
  it('rolls over standing across a slope steeper than her tip angle (grip permitting)', () => {
    // Bare rock across the slope, steeper than her tip angle.
    const env = world(MOON, (e) => e * Math.tan(58 * D), { material: () => 'rock' });
    const s = rover(env); // heading north: the slope across her
    const news = run(s, env, drive(0), 0.1);
    expect(s.tipped).toBe(true);
    expect(news.join()).toMatch(/rolled over/);
  });
});

describe('low gravity', () => {
  // A ridge across her path: a crest of radius 20 m, 2 m high, at 30 m north.
  const ridge = (R = 20) => (_e: number, n: number) => {
    const x = n - 30, half = Math.sqrt(2 * R * 2);
    return Math.abs(x) < half ? 2 - (x * x) / (2 * R) : 0;
  };
  const over = (v: number, w = MOON) => {
    const env = world(w, ridge());
    const s = newRover('rover', 'x', 0, 0, 0, env.ground, 0);
    s.vf = v;
    let air = 0;
    for (let k = 0; k < 15 / DT; k++) {
      stepRover(s, drive(0), env);
      if (!s.onGround) air += DT;
    }
    return air;
  };
  it('leaves the ground over a crest faster than sqrt(g R), not slower', () => {
    const g = gOf(MOON);
    expect(over(crestSpeed(20, g) * 0.8)).toBe(0);
    expect(over(crestSpeed(20, g) * 1.5)).toBeGreaterThan(0.3);
    // The same crest at the same speed holds her at 1 g.
    expect(over(crestSpeed(20, g) * 1.5, { R: 6.371e6, mu: 3.986e14 })).toBe(0);
  });
});

describe('rocks', () => {
  const at = (n: number, size: number, stands: number, id = 1): RoverRock => ({ id, lat: n / (D * MOON.R), lon: 0, size, stands });
  it('a boulder too big to climb stops her, harder the faster', () => {
    const rocks = [at(20, 2.5, 1.6)];
    const env = world(MOON, () => 0, { rocks: () => rocks });
    const slow = rover(env), fast = rover(env);
    slow.vf = 0.5;
    fast.vf = 5;
    run(slow, env, drive(0), 30);
    const news = run(fast, env, drive(0), 10);
    expect(where(fast, MOON.R).n).toBeLessThan(20);
    expect(fast.hull).toBeLessThan(1);
    expect(news.join()).toMatch(/Hit a 2.5 m rock/);
    expect(slow.hull).toBe(1);
    expect(where(slow, MOON.R).n).toBeLessThan(20);
  });
  it('a small rock jolts her, and fast in low gravity she hops', () => {
    const rocks = [at(20, 1.2, 0.65)];
    const env = world(MOON, () => 0, { rocks: () => rocks });
    const s = rover(env);
    s.vf = 8;
    let air = 0;
    for (let k = 0; k < 8 / DT; k++) {
      stepRover(s, drive(0.2), env);
      if (!s.onGround) air += DT;
    }
    expect(air).toBeGreaterThan(0.2);
    expect(where(s, MOON.R).n).toBeGreaterThan(40);
  });
  it('sliding sideways into a rock faster than the trip speed rolls her over', () => {
    const rocks = [{ id: 1, lat: 0, lon: 4 / (D * MOON.R), size: 1.6, stands: 1.0 }];
    const env = world(MOON, () => 0, { rocks: () => rocks });
    const s = rover(env); // heading north; the rock 4 m east of her middle, she slides east
    s.vs = 4;
    const news = run(s, env, drive(0), 2);
    expect(s.tipped).toBe(true);
    expect(news.join()).toMatch(/rolled over/);
  });
});

describe('power', () => {
  it('drains by motors and life support, skips time at rest, and charges in sunlight', () => {
    const env = world(MOON);
    const s = rover(env);
    const full = s.energy;
    advanceRover(s, 3600, drive(0), env);
    expect(s.t).toBeCloseTo(3600, 6);
    expect(full - s.energy).toBeCloseTo(C.hotelW * 3600, -3);
    const sunny = world(MOON, () => 0, { sun: 1361 });
    const e0 = s.energy;
    advanceRover(s, 7200, { ...drive(0), crewed: false }, sunny);
    expect(s.energy).toBeGreaterThan(e0);
  });
});

describe('warp invariance', () => {
  it('the drive-to autopilot ends the same however time is cut up', () => {
    const rocks: RoverRock[] = [{ id: 7, lat: 120 / (D * MOON.R), lon: 0.5 / (D * MOON.R), size: 3, stands: 1.8 }];
    const bumpy = (e: number, n: number) => 3 * Math.sin(e / 40) * Math.cos(n / 55) + 0.02 * n;
    const env = world(MOON, bumpy, { rocks: () => rocks });
    const goal = { lat: 400 / (D * MOON.R), lon: 60 / (D * MOON.R) };
    const go = () => {
      const s = newRover('rover', 'moon', 0, 0, 0.3, env.ground, 0.0137);
      driveTo(s, goal.lat, goal.lon, 10, 'the mark');
      return s;
    };
    const a = go(), b = go();
    const newsA = advanceRover(a, 400, drive(0), env);
    let t = 0, k = 0;
    const newsB: string[] = [];
    while (t < 400) {
      t = Math.min(400, t + [0.016, 0.7, 0.033, 5.1, 0.0005][k++ % 5]);
      newsB.push(...advanceRover(b, t, drive(0), env));
    }
    expect(newsA).toContain('Arrived at the mark');
    expect(newsB).toEqual(newsA);
    expect(b.lat).toBe(a.lat);
    expect(b.lon).toBe(a.lon);
    expect(b.energy).toBeCloseTo(a.energy, 0);
    expect(b.odometer).toBe(a.odometer);
    const end = where(a, MOON.R);
    expect(Math.hypot(end.e - 60, end.n - 400)).toBeLessThan(10);
    expect(speedOf(a)).toBeLessThan(0.2);
  });
});

describe('heavy and light rovers (owner 2026-12-13)', () => {
  it('the heavy rover climbs at 1 g what the light one cannot, and is too big for a 20 t hold', async () => {
    const R = await import('./rover');
    const rock = R.GRIP.rock!, H = R.ROVER_CLASSES.heavy, L = R.ROVER_CLASSES.rover;
    const deg = (a: number) => (a * 180) / Math.PI;
    expect(deg(R.climbLimit(L, 9.81, rock))).toBeLessThan(13);
    expect(deg(R.climbLimit(H, 9.81, rock))).toBeGreaterThan(22);
    expect(R.roverTonnes(H)).toBeGreaterThan(20);
    expect(L.name).toBe('Light rover');
    expect(H.name).toBe('Heavy rover');
    expect(deg(R.tipSlope(H))).toBeGreaterThan(45);
    expect(R.levelRange(H, 6, 9.81, 0.1) / 1000).toBeGreaterThan(40);
  });
});
