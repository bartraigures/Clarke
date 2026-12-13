// The sky on known dates: phases, eclipses, oppositions, the Earth's turning,
// the light at Tranquility Base. Each CHECK names where its number comes from.
import { describe, expect, it } from 'vitest';
import { System } from './system';
import { SOL } from './sol';
import { utc, ttMinusUtc } from './timescale';
import { gmst } from './astro';
import { moonSpherical } from './lunar';
import { bodyFrame, fixedDir, fromFixedAxes } from './surface';
import { galileanEph } from './ephemeris';
import type { Vec3 } from './kepler';

const sys = new System(SOL);
const D = Math.PI / 180;
const earth = sys.get('earth'), moon = sys.get('moon'), sun = sys.get('sun');

const lon = (v: Vec3) => Math.atan2(v.y, v.x);
const wrap = (a: number) => (((a % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);

/** Moon minus Sun apparent geocentric ecliptic longitude, rad (the Sun's annual aberration, -20.5", put in). */
function elongation(t: number): number {
  sys.update(t);
  const s = sub(sun.pos, earth.pos), m = moon.relPos;
  return wrap(lon(m) - (lon(s) - 20.4955 / 3600 * D));
}

/** The time near t0 (within a few days) at which f crosses zero going up, by bisection. */
function crossing(f: (t: number) => number, t0: number, span = 3 * 86400): number {
  let a = t0 - span, b = t0 + span;
  expect(f(a) < 0 && f(b) > 0).toBe(true);
  for (let k = 0; k < 60; k++) { const m = (a + b) / 2; if (f(m) < 0) a = m; else b = m; }
  return (a + b) / 2;
}

/** Minimum of f near t0 (golden section). */
function minimum(f: (t: number) => number, t0: number, span: number): { t: number; v: number } {
  let a = t0 - span, b = t0 + span;
  const g = (Math.sqrt(5) - 1) / 2;
  for (let k = 0; k < 80; k++) {
    const c = b - g * (b - a), d = a + g * (b - a);
    if (f(c) < f(d)) b = d; else a = c;
  }
  const t = (a + b) / 2;
  return { t, v: f(t) };
}

/** Distance (Earth radii, 6,378.137 km) from the Earth's centre to the line from the Sun through the Moon: the eclipse's gamma when the Moon is between. */
function gamma(t: number): number {
  sys.update(t);
  const m = moon.pos, e = earth.pos; // the Sun is the origin
  const u = { x: m.x / len(m), y: m.y / len(m), z: m.z / len(m) };
  const along = dot(e, u);
  const p = { x: e.x - along * u.x, y: e.y - along * u.y, z: e.z - along * u.z };
  return len(p) / 6378137;
}

const minutes = (a: number, b: number) => Math.abs(a - b) / 60;

describe('time scales', () => {
  it('TT - UTC is 64.184 s in 2000 and 69.184 s since 2017 (CHECK: IERS Bulletin C)', () => {
    expect(ttMinusUtc(0)).toBeCloseTo(64.184, 6);
    expect(ttMinusUtc(utc(2026, 12, 13))).toBeCloseTo(69.184, 6);
    expect(ttMinusUtc(utc(1969, 7, 20))).toBeGreaterThan(39);
    expect(ttMinusUtc(utc(1969, 7, 20))).toBeLessThan(41);
  });
});

describe('the Moon', () => {
  it('matches Meeus example 47.a: 1992-04-12 0h TD, longitude 133.162655, latitude -3.229126 deg, 368,409.7 km (CHECK: Meeus 1998 p. 342)', () => {
    const s = moonSpherical((2448724.5 - 2451545) / 36525);
    expect(wrap(s.lon - 133.162655 * D) / D).toBeCloseTo(0, 5);
    expect(s.lat / D).toBeCloseTo(-3.229126, 5);
    expect(s.dist).toBeCloseTo(368409.7, 0);
  });

  it('velocity is the derivative of position', () => {
    const t = utc(2026, 12, 13), h = 30;
    const p0 = { x: 0, y: 0, z: 0 }, p1 = { x: 0, y: 0, z: 0 }, v = { x: 0, y: 0, z: 0 };
    moon.def.elements!.eph!.state(t - h, p0);
    moon.def.elements!.eph!.state(t + h, p1);
    moon.def.elements!.eph!.state(t, { x: 0, y: 0, z: 0 }, v);
    const fd = { x: (p1.x - p0.x) / (2 * h), y: (p1.y - p0.y) / (2 * h), z: (p1.z - p0.z) / (2 * h) };
    expect(len(sub(fd, v))).toBeLessThan(1e-3);
    expect(len(v)).toBeGreaterThan(950);
    expect(len(v)).toBeLessThan(1090);
  });

  // CHECK: new and full moons from the USNO / Espenak phase tables (UTC, to the minute).
  const phases: [string, number, number][] = [
    ['new 2024-04-08 18:21', utc(2024, 4, 8, 18, 21), 0],
    ['new 2024-10-02 18:49', utc(2024, 10, 2, 18, 49), 0],
    ['full 2025-03-14 06:55', utc(2025, 3, 14, 6, 55), Math.PI],
    ['full 2025-09-07 18:09', utc(2025, 9, 7, 18, 9), Math.PI],
    ['new 2026-08-12 17:37', utc(2026, 8, 12, 17, 37), 0],
    ['new 2027-08-02 10:05', utc(2027, 8, 2, 10, 5), 0],
  ];
  for (const [name, t, at] of phases) {
    it(`${name} UTC, within 3 minutes`, () => {
      const tc = crossing((x) => wrap(elongation(x) - at), t, 2 * 86400);
      expect(minutes(tc, t)).toBeLessThan(3);
    });
  }

  // CHECK: NASA eclipse pages (Espenak): greatest eclipse (TD converted to UTC) and gamma.
  const eclipses: [string, number, number][] = [
    ['2024-04-08 18:17:16', utc(2024, 4, 8, 18, 17, 16), 0.3431],
    ['2026-08-12 17:46:06', utc(2026, 8, 12, 17, 46, 6), 0.8977],
    ['2027-08-02 10:07:50', utc(2027, 8, 2, 10, 7, 50), 0.1421],
  ];
  for (const [name, t, g] of eclipses) {
    it(`total solar eclipse ${name} UTC: the shadow's axis passes nearest the Earth's centre then, at gamma ${g}`, () => {
      const m = minimum(gamma, t, 3 * 3600);
      expect(minutes(m.t, t)).toBeLessThan(2);
      expect(m.v).toBeLessThan(1);
      expect(Math.abs(m.v - g)).toBeLessThan(0.003);
    });
  }

  it('perigee of 2016-11-14 near 11:23 UTC at 356,509 km, the closest since 1948 (CHECK: Espenak, lunar perigee and apogee tables)', () => {
    const t0 = utc(2016, 11, 14, 11, 23);
    const m = minimum((t) => { sys.update(t); return len(moon.relPos); }, t0, 12 * 3600);
    expect(minutes(m.t, t0)).toBeLessThan(30);
    expect(Math.abs(m.v / 1e3 - 356509)).toBeLessThan(10);
  });

  it('its node regresses once in 18.6 years and its perigee advances once in 8.85', () => {
    const el0 = moon.def.elements!.eph!.mean(0, moon.orbitMu), el1 = moon.def.elements!.eph!.mean(365.25 * 86400, moon.orbitMu);
    expect(wrap(el1.lan - el0.lan) / D).toBeCloseTo(-19.34, 1);
    expect(wrap(el1.lan + el1.argp - el0.lan - el0.argp) / D).toBeCloseTo(40.69, 0);
  });

  it('Apollo 11 landing, 1969-07-20 20:17:40 UTC: the Sun about 10.8 deg up at 0.674 N, 23.473 E (CHECK: Apollo 11 Mission Report)', () => {
    const t = utc(1969, 7, 20, 20, 17, 40);
    sys.update(t);
    const f = bodyFrame(moon, t);
    const up = fromFixedAxes(f, fixedDir(0.674, 23.473));
    const s = sub(sun.pos, moon.pos);
    const el = Math.asin(dot(up, s) / len(s)) / D;
    expect(el).toBeGreaterThan(10.3);
    expect(el).toBeLessThan(11.3);
  });

  it('keeps the same face to the Earth: the sub-Earth point stays within the librations (8 deg longitude, 7 latitude)', () => {
    for (let k = 0; k < 40; k++) {
      const t = utc(2026, 1, 1) + k * 2.3 * 86400;
      sys.update(t);
      const f = bodyFrame(moon, t);
      const e = { x: -moon.relPos.x, y: -moon.relPos.y, z: -moon.relPos.z };
      const r = len(e);
      const lat = Math.asin(dot(e, f.z) / r) / D, lo = Math.atan2(dot(e, f.y), dot(e, f.x)) / D;
      expect(Math.abs(lo)).toBeLessThan(8.5);
      expect(Math.abs(lat)).toBeLessThan(7.5);
    }
  });
});

describe('the Earth', () => {
  it('Greenwich mean sidereal time, 1987-04-10 19:21:00 UT: 8h 34m 57.0896s (CHECK: Meeus 1998 example 12.b)', () => {
    const h = (gmst(utc(1987, 4, 10, 19, 21, 0)) / D) / 15;
    expect(Math.abs(h - (8 + 34 / 60 + 57.0896 / 3600)) * 3600).toBeLessThan(0.05);
  });

  it('northern summer in June: the Sun overhead at 23.44 N at the solstice, 2024-06-20 20:51 UTC (CHECK: USNO)', () => {
    const t = utc(2024, 6, 20, 20, 51);
    sys.update(t);
    const f = bodyFrame(earth, t), s = sub(sun.pos, earth.pos);
    expect(Math.asin(dot(s, f.z) / len(s)) / D).toBeCloseTo(23.44, 1);
  });

  it('the Sun crosses Greenwich at 12:14 UTC on 2025-02-11 (equation of time -14 min 14 s; CHECK: almanac)', () => {
    const t = utc(2025, 2, 11, 12, 14, 14);
    sys.update(t);
    const f = bodyFrame(earth, t), s = sub(sun.pos, earth.pos);
    const lonSun = Math.atan2(dot(s, f.y), dot(s, f.x)) / D;
    expect(Math.abs(lonSun)).toBeLessThan(0.1); // 24 s of time
  });

  it('turns once in a sidereal day, 23 h 56 m 4.0989 s', () => {
    const t = utc(2026, 12, 13), f0 = bodyFrame(earth, t), f1 = bodyFrame(earth, t + 86164.0989);
    expect(Math.acos(Math.min(1, dot(f0.x, f1.x))) / D).toBeLessThan(0.002);
  });
});

describe('the planets', () => {
  /** Heliocentric longitude of a planet minus the Earth's, rad: zero at opposition. */
  const opp = (id: string) => (t: number) => { sys.update(t); return wrap(lon(earth.pos) - lon(sys.get(id).pos)); };
  // CHECK: oppositions from the USNO / Sky & Telescope almanacs (to the day; Table 1's Saturn is good to about 600").
  it('Mars at opposition 2025-01-16', () => expect(Math.abs(crossing(opp('mars'), utc(2025, 1, 16, 2, 32), 5 * 86400) - utc(2025, 1, 16, 2, 32)) / 3600).toBeLessThan(12));
  it('Jupiter at opposition 2026-01-10', () => expect(Math.abs(crossing(opp('jupiter'), utc(2026, 1, 10, 8), 5 * 86400) - utc(2026, 1, 10, 8)) / 3600).toBeLessThan(18));
  it('Saturn at opposition 2025-09-21', () => expect(Math.abs(crossing(opp('saturn'), utc(2025, 9, 21, 4), 5 * 86400) - utc(2025, 9, 21, 4)) / 3600).toBeLessThan(24));

  it('the Earth sits 4,671 km from the Earth-Moon barycentre, on the far side from the Moon', () => {
    const t = utc(2026, 12, 13);
    sys.update(t);
    const b = { x: 0, y: 0, z: 0 };
    const k = moon.def.mu / (earth.def.mu + moon.def.mu);
    b.x = earth.pos.x + k * moon.relPos.x; b.y = earth.pos.y + k * moon.relPos.y; b.z = earth.pos.z + k * moon.relPos.z;
    expect(len(sub(b, earth.pos)) / 1e3).toBeGreaterThan(4300);
    expect(len(sub(b, earth.pos)) / 1e3).toBeLessThan(5000);
  });
});

describe('the Galilean moons', () => {
  it("keep the Laplace resonance: Io - 3 Europa + 2 Ganymede = 180 deg (mean longitudes; true ones swing a few deg)", () => {
    const t = utc(2026, 12, 13), J = sys.get('jupiter');
    sys.update(t);
    const L = [0, 1, 2].map((k) => { const p = { x: 0, y: 0, z: 0 }; galileanEph(k).state(t, p); return lon(p); });
    expect(Math.abs(wrap(L[0] - 3 * L[1] + 2 * L[2] - Math.PI)) / D).toBeLessThan(5);
    expect(J.children.some((c) => c.def.id === 'io')).toBe(true);
  });
});

describe('saves from before the real sky', () => {
  it('an autopilot course loses its planned burns (it plans again); nodes laid by hand stay', async () => {
    const { MIGRATIONS } = await import('../save');
    const flying = MIGRATIONS[11]({ version: 11, auto: { target: 'moon' }, ship: { nodes: [{ t: 1 }], burn: { dir: { x: 1, y: 0, z: 0 }, remaining: 5 } } });
    expect(flying.version).toBe(12);
    expect(flying.ship.nodes).toEqual([]);
    expect(flying.ship.burn).toBeNull();
    const byHand = MIGRATIONS[11]({ version: 11, auto: null, ship: { nodes: [{ t: 1 }], burn: null } });
    expect(byHand.ship.nodes).toEqual([{ t: 1 }]);
  });
});

describe('fixed-pole fields kept in step with the rotation models', () => {
  for (const id of ['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'ceres', 'vesta', 'pluto']) {
    it(`${id}: tilt, node, dayHours and spin0 give the model's axes at game time 0 (within 0.05 deg)`, () => {
      const b = sys.get(id), t = 0;
      const real = bodyFrame(b, t), fixed = bodyFrame({ ...b, def: { ...b.def, rotation: undefined } }, t);
      for (const k of ['x', 'y', 'z'] as const) expect(Math.acos(Math.min(1, dot(real[k], fixed[k]))) / D).toBeLessThan(0.05);
    });
  }
});
