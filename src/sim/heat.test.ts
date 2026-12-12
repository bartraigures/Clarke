// Heat (docs/privateer.md P1): the closed-form store is the same at any frame
// step; no class ever overheats in normal flight (full thrust for 30 days at
// 1 AU and at 0.4 AU, intact and extended); a cut radiator throttles the
// drive; a heat sink with the radiators folded lasts as long as it should.
import { describe, expect, it } from 'vitest';
import { SHIP_CLASSES, CLASS_IDS, heatOf } from './shipclass';
import {
  AU, HEAT_PANELS, OVERHEAT_CREW, OVERHEAT_RADIATORS, RADIATOR_FLOOR, RETRACTED, coldHeat, fullRejection, heatAllows, heatInputs, hotelLoad,
  starLuminosity, stepHeat, sunLoad, sunlightAt, timeToFull, MU_SUN, type HeatInputs,
} from './heat';
import { ARMS } from './arms';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { fitClass } from './shipclass';

const DAY = 86400;

/** Run the store over `total` seconds in steps of `dt` (the last one short), inputs held. */
function run(H0: number, inp: HeatInputs, total: number, dt: number, rad = 1) {
  let H = H0, r = rad, crew = 0, thr = 0, full = 0, over = 0;
  for (let t = 0; t < total - 1e-9; ) {
    const h = Math.min(dt, total - t);
    const s = stepHeat(H, inp, h, r);
    H = s.H;
    r -= s.radiatorLoss;
    crew += s.crewLoss;
    thr += s.throttle * h;
    full += s.fullTime;
    over += s.overTime;
    t += h;
  }
  return { H, rad: r, crew, throttle: thr / total, full, over };
}

describe('the heat store, closed form', () => {
  const C = 32e9;
  const cases: [string, HeatInputs, number][] = [
    ['draining', { drive: 0, other: 0.3e6, reject: 24e6, capacity: C }, 20e9],
    ['filling, then the drive held', { drive: 20e6, other: 1e6, reject: 12e6, capacity: C }, 1e9],
    ['overheating: radiators then crew', { drive: 5e6, other: 6e6, reject: 4e6, capacity: C }, 30e9],
  ];
  for (const [name, inp, H0] of cases) {
    it(`gives the same result at any frame step: ${name}`, () => {
      const total = 40 * DAY;
      const ref = run(H0, inp, total, total, 0.9);
      for (const dt of [1 / 60, 1, 60, 3600, DAY]) {
        // 1/60 s over 40 days is 200 million steps: run that one over the first 2 hours and compare against a single step of 2 hours.
        const span = dt < 1 ? 7200 : total;
        const one = dt < 1 ? run(H0, inp, span, span, 0.9) : ref;
        const many = run(H0, inp, span, dt, 0.9);
        // Equal but for rounding (millions of steps summed): a part in ten million at worst.
        const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-7 * Math.max(1, Math.abs(b)));
        expect(Math.abs(many.H - one.H) / C).toBeLessThan(1e-9);
        near(many.throttle, one.throttle);
        near(many.rad, one.rad);
        near(many.crew, one.crew);
        near(many.full, one.full);
        near(many.over, one.over);
      }
    });
  }

  it('fills at the difference, then holds the drive to what the radiators take', () => {
    const inp = { drive: 20e6, other: 1e6, reject: 12e6, capacity: C };
    expect(timeToFull(0, inp)).toBeCloseTo(C / 9e6, 6);
    const s = stepHeat(0, inp, 2 * C / 9e6);
    expect(s.H).toBe(C);
    expect(s.throttleEnd).toBeCloseTo(11 / 20, 12);
    expect(s.throttle).toBeCloseTo((1 + 11 / 20) / 2, 12);
    expect(s.overTime).toBe(0);
  });

  it('overheats only when even a cut drive leaves more coming in than going out: radiators burn out to a floor, then the crew', () => {
    const inp = { drive: 0, other: 5e6, reject: 4e6, capacity: 1e9 };
    const tFill = 1e9 / 1e6;
    const s = stepHeat(0, inp, tFill + 10 * 3600, 1);
    expect(s.overTime).toBeCloseTo(10 * 3600, 6);
    expect(s.radiatorLoss).toBeCloseTo(10 * 3600 * OVERHEAT_RADIATORS, 9);
    expect(s.crewLoss).toBe(0);
    const t2 = stepHeat(1e9, inp, 100 * 3600, RADIATOR_FLOOR + 0.01);
    expect(t2.radiatorLoss).toBeCloseTo(0.01, 9);
    expect(t2.crewLoss).toBeCloseTo((100 * 3600 - 0.01 / OVERHEAT_RADIATORS) * OVERHEAT_CREW, 9);
  });

  it('Sol is one Sun; sunlight falls as the inverse square', () => {
    expect(starLuminosity(MU_SUN)).toBe(1);
    const h = heatOf(SHIP_CLASSES.packet);
    expect(sunLoad(h, 0.5 * AU)).toBeCloseTo(4 * sunLoad(h, AU), 6);
    const sys = new System(SOL);
    const s = sunlightAt(sys.get('earth'), { x: 7e6, y: 0, z: 0 }, 8.1e8);
    expect(s.L).toBe(1);
    expect(s.d / AU).toBeGreaterThan(0.98);
    expect(s.d / AU).toBeLessThan(1.02);
  });
});

describe("heat never limits normal flying (the owner's rule)", () => {
  for (const id of CLASS_IDS) {
    it(`${SHIP_CLASSES[id].name}: full thrust for 30 days at 1 AU and at 0.4 AU, radiators intact and out, never fills`, () => {
      const h = heatOf(SHIP_CLASSES[id]);
      for (const d of [1, 0.4, 0.3]) {
        const inp = heatInputs(h, { throttle: 1, driveShare: 1, radiators: 1, extended: true, sink: 0, sunD: d * AU, sunL: 1 });
        // Sized with 15% to spare at 0.3 AU.
        expect(inp.reject).toBeGreaterThan(1.1 * (inp.drive + inp.other));
        const r = run(0, inp, 30 * DAY, 3600);
        expect(r.H).toBe(0);
        expect(r.throttle).toBe(1);
        expect(r.over).toBe(0);
      }
      // The figures in heat.ts's table.
      const at1 = heatInputs(h, { throttle: 1, driveShare: 1, radiators: 1, extended: true, sink: 0, sunD: AU, sunL: 1 });
      console.log(`${id.padEnd(9)} panels ${HEAT_PANELS[id].radArea} m^2 at ${HEAT_PANELS[id].radTemp} K: rejects ${(fullRejection(h) / 1e6).toFixed(1)} MW; ` +
        `full thrust at 1 AU: drive ${(h.drive / 1e6).toFixed(2)} MW + hotel ${(hotelLoad(h) / 1e6).toFixed(2)} + sun ${(sunLoad(h, AU) / 1e6).toFixed(3)} = ${((at1.drive + at1.other) / 1e6).toFixed(2)} MW ` +
        `(${Math.round((100 * (at1.drive + at1.other)) / at1.reject)}% of the radiators), store 0`);
    });
  }

  it('a Packet flying a real full-thrust burn round the Sun at 1 AU for a day keeps a cold store and her full drive', () => {
    const sys = new System(SOL);
    const sun = sys.get('sun');
    const ship = new Ship(sun, { a: AU, e: 0.01, i: 0, lan: 0, argp: 0, M0: 0, epoch: 8.1e8 }, 8.1e8);
    fitClass(ship, SHIP_CLASSES.packet);
    ship.burn = { dir: { x: 0, y: 1, z: 0 }, remaining: 9.81 * DAY };
    for (let k = 0; k < 24; k++) ship.advance(ship.t + 3600);
    expect(ship.heat.H).toBe(0);
    expect(ship.heatThrottle).toBe(1);
    expect(ship.dvSpent).toBeGreaterThan(9.81 * 23 * 3600);
  });
});

describe('when heat bites', () => {
  it('a cut radiator fills the store and then throttles the drive (a Packet with radiators at 40%, full thrust at 1 AU)', () => {
    const sys = new System(SOL);
    const ship = new Ship(sys.get('sun'), { a: AU, e: 0.01, i: 0, lan: 0, argp: 0, M0: 0, epoch: 8.1e8 }, 8.1e8);
    fitClass(ship, SHIP_CLASSES.packet);
    const a0 = ship.accel;
    ship.hitPart('radiators', 0.6);
    ship.burn = { dir: { x: 0, y: 1, z: 0 }, remaining: 1e9 };
    const inp = ship.heatNow();
    const tFull = timeToFull(0, inp);
    expect(tFull).toBeGreaterThan(1800); // the structure soaks it up for a while (32 GJ)
    expect(tFull).toBeLessThan(6 * 3600);
    for (let t = 0; t < tFull + 3600; t += 60) ship.advance(ship.t + 60);
    const C = ship.heatClass.structure + ship.heatSink;
    expect(ship.heat.H).toBeCloseTo(C, -3);
    const want = (inp.reject - inp.other) / inp.drive;
    expect(want).toBeGreaterThan(0.2);
    expect(want).toBeLessThan(0.6);
    expect(ship.heatThrottle).toBeCloseTo(want, 6);
    expect(ship.accel).toBeCloseTo(a0 * want, 6);
    expect(heatAllows('weapon', ship.heat.H, C)).toBe(false);
  });

  it('a privateer with a heat sink and her radiators folded lasts the expected time against a laser (20 MW)', () => {
    const h = heatOf(SHIP_CLASSES.privateer);
    const sink = ARMS.find((a) => a.id === 'heatsink')!.sink!;
    const inp = heatInputs(h, { throttle: 0, driveShare: 1, radiators: 1, extended: false, sink, sunD: AU, sunL: 1, extra: 20e6 });
    expect(inp.reject).toBeCloseTo(RETRACTED * fullRejection(h), 6);
    const C = h.structure + sink;
    const expected = C / (20e6 + hotelLoad(h) + sunLoad(h, AU) - RETRACTED * fullRejection(h));
    expect(timeToFull(0, inp)).toBeCloseTo(expected, 6);
    // About an hour of one laser, a little more with her own structure's capacity (docs 3.3).
    expect(expected / 3600).toBeGreaterThan(1);
    expect(expected / 3600).toBeLessThan(2.5);
    // Stepped a minute at a time: full within one step of that time.
    const sys = new System(SOL);
    const ship = new Ship(sys.get('sun'), { a: AU, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 8.1e8 }, 8.1e8);
    fitClass(ship, SHIP_CLASSES.privateer);
    ship.heatSink = sink;
    ship.heat.extended = false;
    ship.heatExtra = 20e6;
    let t = 0;
    while (ship.heat.H < C * 0.999999 && t < 10 * 3600) { ship.advance(ship.t + 60); t += 60; }
    expect(Math.abs(t - expected)).toBeLessThan(120); // (her distance from the Sun is refreshed every ten minutes)
    // Radiators out again: the store drains.
    ship.heat.extended = true;
    ship.heatExtra = 0;
    ship.advance(ship.t + 3600);
    expect(ship.heat.H).toBeLessThan(C - 3600 * 30e6);
  });

  it('a ship dived at the Sun with no drive overheats: the radiators burn out first', () => {
    const h = heatOf(SHIP_CLASSES.packet);
    const inp = heatInputs(h, { throttle: 0, driveShare: 1, radiators: 1, extended: true, sink: 0, sunD: 0.03 * AU, sunL: 1 });
    expect(inp.other).toBeGreaterThan(inp.reject);
    const s = stepHeat(0, inp, 10 * DAY);
    expect(s.radiatorLoss).toBeCloseTo(1 - RADIATOR_FLOOR, 9);
    expect(s.crewLoss).toBeGreaterThan(0);
    expect(coldHeat(5).H).toBe(0);
  });
});
