import { describe, expect, it } from 'vitest';
import { hyperbolaSpan, periapsis, periapsisTime, stateAt, vec3 } from './kepler';
import { collide, stationClearance } from './collision';
import { planLeg } from './autopilot';
import {
  fromBody, makeRama, orbitNormal, ramaBodyClearance, RAMA_CAP_WALL, RAMA_FLOOR, RAMA_HALF, RAMA_HULL, RAMA_HUB_H, RAMA_OMEGA,
  RAMA_PERIOD, RAMA_VINF, spinAngle, toBody,
} from './rama';
import { Ship } from './ship';
import { AU, DAY, SOL } from './sol';
import { System } from './system';

const T0 = 8.5e8;
const withRama = (days = 120) => {
  const sys = new System([...SOL, makeRama(T0, { daysToPerihelion: days })]);
  sys.update(T0);
  return { sys, rama: sys.get('rama') };
};
const state = (b: ReturnType<System['get']>, t: number) => {
  const r = vec3(), v = vec3();
  stateAt(b.def.elements!, b.orbitMu, t, r, v);
  return { r, v };
};
const len = (a: { x: number; y: number; z: number }) => Math.hypot(a.x, a.y, a.z);

describe('Rama on a hyperbolic orbit', () => {
  it('has the asked-for perihelion, date and speed far out', () => {
    const { rama } = withRama(120);
    const el = rama.def.elements!;
    expect(el.a).toBeLessThan(0);
    expect(el.e).toBeGreaterThan(1);
    expect(periapsis(el) / AU).toBeCloseTo(0.25, 6);
    expect((periapsisTime(el, rama.orbitMu, T0) - T0) / DAY).toBeCloseTo(120, 6);
    // Energy matches v-infinity everywhere along the path.
    for (const days of [-300, -120, -30, 0, 0.5, 40, 400]) {
      const { r, v } = state(rama, T0 + 120 * DAY + days * DAY);
      const energy = (len(v) ** 2) / 2 - rama.orbitMu / len(r);
      expect(Math.sqrt(2 * energy) / RAMA_VINF, `${days} d`).toBeCloseTo(1, 9);
    }
    // At perihelion: 0.25 AU from the Sun, at about 91 km/s.
    const p = state(rama, T0 + 120 * DAY);
    expect(len(p.r) / AU).toBeCloseTo(0.25, 6);
    expect(len(p.v) / 1e3).toBeGreaterThan(88);
    expect(len(p.v) / 1e3).toBeLessThan(94);
  });

  it('moves smoothly through perihelion: position continuous, velocity its rate of change', () => {
    const { rama } = withRama(120);
    const tp = T0 + 120 * DAY;
    for (const dt of [-3600, -1, 0, 1, 3600]) {
      const h = 0.5;
      const a = state(rama, tp + dt - h), b = state(rama, tp + dt + h), c = state(rama, tp + dt);
      const fd = vec3((b.r.x - a.r.x) / (2 * h), (b.r.y - a.r.y) / (2 * h), (b.r.z - a.r.z) / (2 * h));
      expect(len(vec3(fd.x - c.v.x, fd.y - c.v.y, fd.z - c.v.z)), `${dt}`).toBeLessThan(0.05);
      expect(len(vec3(b.r.x - a.r.x, b.r.y - a.r.y, b.r.z - a.r.z))).toBeLessThan(2 * h * 95e3);
    }
  });

  it('comes in across the Earth’s orbit, inclined, and is far out at the start', () => {
    const { rama } = withRama(120);
    const el = rama.def.elements!;
    expect(el.i * 180 / Math.PI).toBeCloseTo(15, 6);
    const start = len(state(rama, T0).r) / AU;
    expect(start).toBeGreaterThan(2.5);
    expect(start).toBeLessThan(4.5);
    // Crossing 1 AU on the way in: in the ecliptic, and not far from the Earth.
    const span = hyperbolaSpan(el, rama.orbitMu, AU)!;
    const at = state(rama, span[0]).r;
    expect(Math.abs(at.z) / AU).toBeLessThan(1e-6);
    const earth = vec3();
    stateAt(SOL.find((d) => d.id === 'earth')!.elements!, rama.orbitMu, span[0], earth);
    const gap = len(vec3(at.x - earth.x, at.y - earth.y, at.z - earth.z)) / AU;
    expect(gap).toBeGreaterThan(0.1);
    expect(gap).toBeLessThan(0.25);
    expect((T0 + 120 * DAY - span[0]) / DAY).toBeGreaterThan(20);
    expect((T0 + 120 * DAY - span[0]) / DAY).toBeLessThan(35);
  });

  it('has no sphere of influence, and the system places it without fault', () => {
    const { sys, rama } = withRama();
    expect(rama.soi).toBe(0);
    for (const t of [T0, T0 + 120 * DAY, T0 + 2000 * DAY]) {
      sys.update(t);
      expect(Number.isFinite(rama.pos.x + rama.pos.y + rama.pos.z)).toBe(true);
    }
    sys.remove('rama');
    expect(sys.has('rama')).toBe(false);
    expect(sys.get('sun').children.includes(rama)).toBe(false);
  });

  it('gives a drawable stretch of its orbit within 40 AU', () => {
    const { rama } = withRama();
    const [t0, t1] = hyperbolaSpan(rama.def.elements!, rama.orbitMu, 40 * AU)!;
    expect(len(state(rama, t0).r) / AU).toBeCloseTo(40, 4);
    expect(len(state(rama, t1).r) / AU).toBeCloseTo(40, 4);
    expect(t0).toBeLessThan(T0);
    expect(hyperbolaSpan({ ...rama.def.elements!, e: 0.5, a: AU }, rama.orbitMu, 40 * AU)).toBeNull();
  });
});

describe('Rama spinning', () => {
  it('turns once in 240 s (0.56 g on the floor) about an axis along its orbit normal, exactly at any date', () => {
    const { rama } = withRama();
    const n = orbitNormal(rama.def.elements!);
    expect(len(n)).toBeCloseTo(1, 12);
    expect(rama.def.spinAxis).toEqual(n);
    expect(spinAngle(8.5e8)).toBeCloseTo(spinAngle(8.5e8 + 1000 * RAMA_PERIOD), 6);
    expect(spinAngle(60)).toBeCloseTo(Math.PI / 2, 12);
    expect(RAMA_OMEGA ** 2 * RAMA_FLOOR).toBeCloseTo(5.48, 2);
    // Body axes and system axes go back and forth.
    const t = 8.5e8 + 37.3;
    const p = toBody(rama.def, 1234, -5678, 910, t), q = fromBody(rama.def, p.x, p.y, p.z, t);
    expect(q.x).toBeCloseTo(1234, 6); expect(q.y).toBeCloseTo(-5678, 6); expect(q.z).toBeCloseTo(910, 6);
  });

  it('is a hollow shell with flat caps and an open passage at the north hub', () => {
    expect(ramaBodyClearance(RAMA_HULL + 5000, 0, 0)).toBeCloseTo(5000, 6);
    expect(ramaBodyClearance(0, RAMA_HULL - 50, 1000)).toBeLessThan(0); // in the hull
    expect(ramaBodyClearance(0, RAMA_FLOOR - 1000, 0)).toBeCloseTo(1000, 6); // inside, over the floor
    expect(ramaBodyClearance(0, 0, 0)).toBeGreaterThan(7000); // on the axis, in the middle
    expect(ramaBodyClearance(0, 5000, RAMA_HALF + 1000)).toBeCloseTo(1000, 6); // off the north cap
    expect(ramaBodyClearance(0, 5000, -RAMA_HALF - 1000)).toBeCloseTo(1000, 6); // off the south cap
    expect(ramaBodyClearance(800, 0, RAMA_HALF + 50)).toBeLessThan(0); // in the hub
    // Down the axis through the hub and the cap wall: open all the way.
    for (const z of [RAMA_HALF + RAMA_HUB_H + 300, RAMA_HALF + 60, RAMA_HALF - RAMA_CAP_WALL / 2, RAMA_HALF - RAMA_CAP_WALL - 100]) {
      expect(ramaBodyClearance(0, 0, z), `${z}`).toBeGreaterThan(50);
    }
    // But not through the south cap.
    expect(ramaBodyClearance(0, 0, -RAMA_HALF + RAMA_CAP_WALL / 2)).toBeLessThan(0);
  });

  it('wrecks a ship that touches its hull, which is moving at 317 m/s', () => {
    const { sys, rama } = withRama();
    const t = T0 + 10;
    const g = state(rama, t);
    const ship = new Ship(sys.get('sun'), { ...rama.def.elements! }, t);
    // Just off the hull at the middle of its long side, sharing its centre's velocity, drifting in at 1 m/s.
    const out = fromBody(rama.def, RAMA_HULL + 9.5 + 3, 0, 0, t);
    const inward = vec3(-out.x / len(out), -out.y / len(out), -out.z / len(out));
    ship.r.x = g.r.x + out.x; ship.r.y = g.r.y + out.y; ship.r.z = g.r.z + out.z;
    ship.v.x = g.v.x + inward.x; ship.v.y = g.v.y + inward.y; ship.v.z = g.v.z + inward.z;
    ship.setFree(true);
    expect(stationClearance(rama, out.x, out.y, out.z, t)).toBeGreaterThan(0);
    let hit = null;
    for (let k = 0; k < 400 && !hit; k++) {
      ship.advance(ship.t + 0.05);
      hit = collide(ship, rama);
    }
    expect(hit).not.toBeNull();
    expect(hit!.speed).toBeGreaterThan(30);
    expect(hit!.wrecked).toBe(true);
  });

  it('lets a ship pass down the open axis at the north end', () => {
    const { sys, rama } = withRama();
    const t = T0 + 10;
    const g = state(rama, t);
    const ship = new Ship(sys.get('sun'), { ...rama.def.elements! }, t);
    const n = rama.def.spinAxis!;
    // 1 km out on the axis, coming straight in at 20 m/s (her hull is 20 m across; the passage 600 m).
    const d = RAMA_HALF + 1000;
    ship.r.x = g.r.x + n.x * d; ship.r.y = g.r.y + n.y * d; ship.r.z = g.r.z + n.z * d;
    ship.v.x = g.v.x - n.x * 20; ship.v.y = g.v.y - n.y * 20; ship.v.z = g.v.z - n.z * 20;
    ship.setFree(true);
    for (let k = 0; k < 1000; k++) {
      ship.advance(ship.t + 0.1);
      expect(collide(ship, rama)).toBeNull();
    }
  });
});

describe('holding station beside Rama', () => {
  it('waits beside its long side, never nearer than asked, through perihelion', () => {
    const { sys, rama } = withRama(20);
    const ship = new Ship(sys.get('sun'), { ...rama.def.elements! }, T0);
    const behind = RAMA_HULL + 6000;
    ship.holdStation(rama, behind);
    let near = Infinity;
    for (let k = 0; k <= 80; k++) {
      ship.advance(T0 + k * DAY);
      const g = state(rama, ship.t);
      const off = vec3(ship.r.x - g.r.x, ship.r.y - g.r.y, ship.r.z - g.r.z);
      const c = stationClearance(rama, off.x, off.y, off.z, ship.t);
      near = Math.min(near, len(off));
      expect(c, `day ${k}`).toBeGreaterThan(5000);
      // Beside the middle of its side: the offset lies across the spin axis.
      const n = rama.def.spinAxis!;
      expect(Math.abs(off.x * n.x + off.y * n.y + off.z * n.z), `day ${k}`).toBeLessThan(10);
    }
    expect(near).toBeGreaterThan(behind - 1);
  });
});

describe('autopilot to Rama', () => {
  const parked = (sys: System) => {
    const m = sys.get('moon').def.elements!;
    return new Ship(sys.get('earth'), { a: 6.771e6, e: 0.0005, i: m.i, lan: m.lan, argp: 0, M0: 0, epoch: T0 }, T0);
  };
  const fly = (ship: Ship, target: ReturnType<System['get']>, mode: 'fast' | 'now', tLimit: number) => {
    const log: string[] = [];
    for (let leg = 0; leg < 10; leg++) {
      const plan = planLeg(ship, target, mode);
      log.push(`${plan.status}: ${plan.message}`);
      if (plan.status !== 'planned') return { last: plan, log };
      ship.nodes = plan.nodes;
      ship.armed = true;
      for (let k = 0; ship.nodes.length && ship.t < tLimit && !ship.crashed && k < 1e6; k++) ship.advance(ship.t + 500 + (k % 7) * 311);
    }
    return { last: null, log };
  };
  const gapToHull = (ship: Ship, rama: ReturnType<System['get']>) => {
    const g = state(rama, ship.t);
    const off = vec3(ship.r.x - g.r.x, ship.r.y - g.r.y, ship.r.z - g.r.z);
    return { clear: stationClearance(rama, off.x, off.y, off.z, ship.t), rel: len(vec3(ship.v.x - g.v.x, ship.v.y - g.v.y, ship.v.z - g.v.z)) };
  };

  it('torches from Earth orbit to Rama and holds station 5 to 10 km off its hull', () => {
    const { sys, rama } = withRama(120);
    const ship = parked(sys);
    const { last, log } = fly(ship, rama, 'fast', T0 + 60 * DAY);
    console.log(log.join('\n'));
    expect(log[0]).toMatch(/^planned: Fast to Rama/);
    expect(last?.status, log.join(' | ')).toBe('arrived');
    expect(ship.parent).toBe(sys.get('sun'));
    expect(ship.crashed).toBe(false);
    const { clear, rel } = gapToHull(ship, rama);
    expect(clear).toBeGreaterThan(3000);
    expect(clear).toBeLessThan(30000);
    expect(rel).toBeLessThan(2);
    // Holding station (as the game does on arrival) settles her at the berth, 5 km behind it at its speed far out.
    ship.holdStation(rama, RAMA_HULL + 5000);
    expect(gapToHull(ship, rama).clear).toBeGreaterThan(5000);
    expect(gapToHull(ship, rama).clear).toBeLessThan(10000);
    expect(planLeg(ship, rama, 'fast').status).toBe('arrived');
  });

  it('finds an economy course from Earth orbit that ends beside Rama', () => {
    const { sys, rama } = withRama(120);
    const ship = parked(sys);
    const { last, log } = fly(ship, rama, 'now', T0 + 300 * DAY);
    console.log(log.join('\n'));
    expect(last?.status, log.join(' | ')).toBe('arrived');
    expect(ship.crashed).toBe(false);
    const { clear, rel } = gapToHull(ship, rama);
    expect(clear).toBeGreaterThan(3000);
    expect(clear).toBeLessThan(30000);
    expect(rel).toBeLessThan(2);
  });
});
