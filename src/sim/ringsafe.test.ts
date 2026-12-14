// The autopilot keeps out of planetary rings (sim/ringsafe.ts; the owner's
// Packet was "Wrecked in collision with the ice of the A ring" going to Saturn).
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { RING_GUARD, parkingRadius, planLeg, type Arrival, type PlanMode } from './autopilot';
import { apoapsis, elementsFromState, periapsis, vec3, type Elements, type Vec3 } from './kepler';
import { lowestOrbit } from './loworbit';
import { ringBasis } from './ringfield';
import { ringsFromFile, type RingFile } from './rings';
import { PLAN_LOSS, patchCrossings, registerRings, ringDip, ringHazard, type RingHazard } from './ringsafe';
import { Ship } from './ship';
import { SHIP_CLASSES, applyClassLoad, fitClass } from './shipclass';
import { SOL } from './sol';
import { System } from './system';
import { lowestNote } from '../ui/plan';

registerRings('saturn', ringsFromFile(JSON.parse(readFileSync('public/data/rings_saturn.json', 'utf8')) as RingFile));
const SAT = SOL.find((b) => b.id === 'saturn')!;
const H = ringHazard(SAT)!;
const T0 = 850369708;
const km = (m: number) => Math.round(m / 1e3);

/** The Packet in a round orbit of radius a round `from` (inclination i, node lan), or the owner's 400 km Earth orbit. */
function packet(sys: System, from: string, a?: number, i = 0.3, lan = 1) {
  const home = sys.get(from);
  const el: Elements = from === 'earth' && a === undefined
    ? { a: 6771e3, e: 0.0005, i: 0.0898, lan: 2.183, argp: 0, M0: 0, epoch: T0 }
    : { a: a ?? parkingRadius(home), e: 0.001, i, lan, argp: 0, M0: 0, epoch: T0 };
  const ship = new Ship(home, el, T0);
  fitClass(ship, SHIP_CLASSES.packet);
  applyClassLoad(ship, SHIP_CLASSES.packet, 0);
  return ship;
}

/**
 * Fly the autopilot's legs as main.ts does, watching every ring-plane crossing
 * of every world on the way (exactly on the coasts between steps, linearly
 * through the burns' short steps): the worst hull loss any one would cost.
 */
function fly(ship: Ship, goal: string, mode: PlanMode, arrival?: Arrival, legs = 20) {
  const log: string[] = [];
  let m = mode, status = '', worst = { loss: 0, where: '' };
  const watch = (P: typeof ship.parent, el: Elements, t0: number, t1: number) => {
    const Hz = ringHazard(P.def);
    if (!Hz || !(t1 > t0)) return;
    for (const c of patchCrossings({ parent: P, el, t0, t1, end: 'orbit', next: null, planned: true }, Hz)) {
      const loss = Hz.lossAt(c.rho, c.w, c.wz, ship.airMass, 1500);
      if (loss > worst.loss) worst = { loss, where: `${Hz.nameAt(c.rho)} ${km(c.rho)} km at ${c.w.toFixed(0)} m/s` };
    }
  };
  const target = SYS.get(goal);
  for (let leg = 0; leg < legs; leg++) {
    const plan = planLeg(ship, target, m, arrival);
    if (m === 'cheapest' && !plan.prelude) m = 'now';
    log.push(`${ship.parent.def.id}: ${plan.message}`);
    status = plan.status;
    if (plan.status !== 'planned') break;
    ship.nodes = plan.nodes;
    ship.armed = true;
    while ((ship.nodes.length || ship.burn) && !ship.crashed) {
      const P = ship.parent, t0 = ship.t, r0 = { ...ship.r }, burning = !!ship.burn;
      ship.advance(ship.t + (ship.burn ? 5 : 600));
      if (ship.parent !== P) continue;
      if (burning || ship.burn) {
        const Hz = ringHazard(P.def);
        if (Hz) {
          const za = dotz(Hz, r0), zb = dotz(Hz, ship.r);
          if (za * zb <= 0 && za !== zb) {
            const s = Hz.ringState(ship.r, ship.v);
            const loss = Hz.lossAt(s.rho, s.w, s.wz, ship.airMass, 1500);
            if (loss > worst.loss) worst = { loss, where: `${Hz.nameAt(s.rho)} ${km(s.rho)} km at ${s.w.toFixed(0)} m/s (burning)` };
          }
        }
      } else watch(P, ship.el, t0, ship.t);
    }
    if (ship.crashed) break;
  }
  // And a whole orbit in what she is left in.
  if (ship.el.e < 1) watch(ship.parent, ship.el, ship.t, ship.t + 2 * 2 * Math.PI * Math.sqrt(ship.el.a ** 3 / ship.parent.def.mu));
  if (LOG) LOG.push(`${goal} ${mode}: ${status} worst ${worst.loss.toExponential(2)} ${worst.where} dv ${(ship.dvSpent / 1e3).toFixed(2)} km/s days ${((ship.t - T0) / 86400).toFixed(0)} rp ${km(periapsis(ship.el))} ra ${km(apoapsis(ship.el))}\n  ${log.join('\n  ')}`);
  return { status, log: log.join(' | '), worst, ship };
}
const dotz = (Hz: RingHazard, r: Vec3) => r.x * Hz.B.z.x + r.y * Hz.B.z.y + r.z * Hz.B.z.z;
let SYS: System;
// @ts-expect-error Node's own global (no Node types in this project).
const LOG: string[] | null = typeof process !== 'undefined' && process.env.RINGLOG ? [] : null;
// @ts-expect-error Node's own module.
import { appendFileSync } from 'node:fs';
// @ts-expect-error Node's own global.
afterAll(() => { if (LOG) appendFileSync(process.env.RINGLOG, LOG.join('\n') + '\n'); });
function world() {
  SYS = new System(SOL);
  SYS.update(T0);
  return SYS;
}

describe('the ring hazard (ringhit.ts rules, on average)', () => {
  it('keeps out the D ring to the F ring, and parks outside it', () => {
    expect(km(H.inner)).toBeGreaterThan(66000);
    expect(km(H.inner)).toBeLessThan(67500);
    expect(km(H.outer)).toBeGreaterThan(140000);
    expect(km(H.outer)).toBeLessThanOrEqual(141400);
    const sys = world();
    expect(parkingRadius(sys.get('saturn'))).toBeCloseTo(H.clear, -3);
    expect(H.clear).toBeGreaterThan(H.outer);
    expect(H.clear).toBeLessThan(185539e3 - 20e6); // well inside Mimas's orbit
  });
  it('a crossing at speed through the A ring wrecks her; at walking pace it is harmless; the D ring at a pass speed costs some', () => {
    const M = 2.7e6;
    expect(H.lossAt(130000e3, 50, 50, M, 1500)).toBeGreaterThan(1);
    expect(H.lossAt(130000e3, 0.9, 0.9, M, 1500)).toBe(0);
    const d = H.lossAt(70000e3, 25000, 25000, M, 1500);
    expect(d).toBeGreaterThan(0.02);
    expect(d).toBeLessThan(0.5);
    // Outside the rings, nothing.
    expect(H.lossAt(150000e3, 20000, 20000, M, 1500)).toBe(0);
    expect(H.lossAt(64000e3, 20000, 20000, M, 1500)).toBe(0);
  });
  it('finds the crossings of an orbit exactly at its nodes', () => {
    const B = ringBasis(SAT);
    const toSys = (a: Vec3) => vec3(a.x * B.x.x + a.y * B.y.x + a.z * B.z.x, a.x * B.x.y + a.y * B.y.y + a.z * B.z.y, a.x * B.x.z + a.y * B.y.z + a.z * B.z.z);
    const sys = world();
    const sat = sys.get('saturn');
    // An inclined circle at 125,000 km (the A ring) crosses at 120,000 km twice an orbit.
    const r = 125000e3, vc = Math.sqrt(SAT.mu / r);
    const el = elementsFromState(toSys(vec3(r, 0, 0)), toSys(vec3(0, vc * Math.cos(0.3), vc * Math.sin(0.3))), SAT.mu, T0);
    const T = 2 * Math.PI * Math.sqrt(r ** 3 / SAT.mu);
    const c = patchCrossings({ parent: sat, el, t0: T0 - 1, t1: T0 + T - 2, end: 'orbit', next: null, planned: true }, H);
    expect(c.length).toBe(2);
    for (const x of c) {
      expect(Math.abs(x.rho / r - 1)).toBeLessThan(1e-6);
      expect(Math.abs(x.w - 2 * vc * Math.sin(0.15))).toBeLessThan(1);
    }
    expect(Math.abs(c[0].t - T0)).toBeLessThan(1);
    // And the plan check flags it.
    expect(ringDip([{ parent: sat, el, t0: T0 + 10, t1: T0 + T, end: 'orbit', next: null, planned: true }])?.ring).toBe('A ring');
  });
});

describe('Go to Saturn keeps out of its rings (the owner lost a Packet in the A ring)', () => {
  const cases: [string, PlanMode][] = [['earth', 'now'], ['earth', 'cheapest'], ['earth', 'fast'], ['mars', 'now'], ['mars', 'cheapest'], ['mars', 'fast'], ['titan', 'now'], ['titan', 'fast']];
  for (const [from, mode] of cases) {
    it(`from ${from}, ${mode}, default arrival orbit`, () => {
      const sys = world();
      const sat = sys.get('saturn');
      const ship = packet(sys, from);
      const f = fly(ship, 'saturn', mode, { altitude: parkingRadius(sat) - SAT.radius });
      expect(f.status, f.log).toBe('arrived');
      expect(f.ship.crashed, f.log).toBe(false);
      expect(f.ship.parent).toBe(sat);
      expect(f.worst.loss, `${f.worst.where}\n${f.log}`).toBeLessThan(PLAN_LOSS);
      expect(periapsis(f.ship.el), f.log).toBeGreaterThan(H.outer);
    }, 600000);
  }

  it('asked for an orbit below the rings: gets there, crossing their plane only below and outside them', () => {
    const sys = world();
    const sat = sys.get('saturn');
    const lo = lowestOrbit(SAT).height;
    const f = fly(packet(sys, 'earth'), 'saturn', 'now', { altitude: lo + 1000e3 });
    expect(f.status, f.log).toBe('arrived');
    expect(f.ship.parent).toBe(sat);
    expect(f.worst.loss, `${f.worst.where}\n${f.log}`).toBeLessThan(PLAN_LOSS);
    expect(apoapsis(f.ship.el), f.log).toBeLessThan(H.inner);
    expect(Math.abs(periapsis(f.ship.el) - (SAT.radius + lo + 1000e3)), f.log).toBeLessThan(5e3);
  }, 600000);

  it('asked for an orbit among the rings: stops outside them instead', () => {
    const sys = world();
    const f = fly(packet(sys, 'saturn', H.clear * 1.2), 'saturn', 'now', { altitude: 110000e3 - SAT.radius });
    expect(f.status, f.log).toBe('arrived');
    expect(f.worst.loss, `${f.worst.where}\n${f.log}`).toBeLessThan(PLAN_LOSS);
    expect(Math.abs(periapsis(f.ship.el) / H.clear - 1), f.log).toBeLessThan(0.01);
  }, 600000);
});

describe('as it was before the guard (the bug)', () => {
  it('most trips to Saturn crossed the rings at speed', () => {
    RING_GUARD.on = false;
    try {
      const hit = [['earth', 'now'], ['earth', 'cheapest'], ['earth', 'fast'], ['mars', 'now'], ['titan', 'now']].map(([from, mode]) => {
        const sys = world();
        const sat = sys.get('saturn');
        const f = fly(packet(sys, from), 'saturn', mode as PlanMode, { altitude: parkingRadius(sat) - SAT.radius });
        return f.worst.loss > PLAN_LOSS;
      });
      expect(hit.filter(Boolean).length).toBeGreaterThanOrEqual(3);
    } finally {
      RING_GUARD.on = true;
    }
  }, 900000);
});

describe('leaving Saturn from below or among the rings', () => {
  it('from below the rings to Titan: climbs clear first at the nodes', () => {
    const sys = world();
    const ship = packet(sys, 'saturn', SAT.radius + lowestOrbit(SAT).height + 500e3);
    const f = fly(ship, 'titan', 'now');
    // The guard acts only where the direct course would cross the rings, which depends on where Titan is (its
    // real orbit since 2026-12-14): if it did not, the course must cross no ring material at all.
    if (!/Climbing clear of the rings/.test(f.log)) expect(f.worst.loss, f.log).toBe(0);
    expect(f.status, f.log).toBe('arrived');
    expect(f.worst.loss, `${f.worst.where}\n${f.log}`).toBeLessThan(PLAN_LOSS);
  }, 600000);

  it('from a ring orbit in the A ring to Titan: a nudge out of the plane, then out past the rings', () => {
    const sys = world();
    const sat = sys.get('saturn');
    const B = ringBasis(SAT);
    const toSys = (a: Vec3) => vec3(a.x * B.x.x + a.y * B.y.x + a.z * B.z.x, a.x * B.x.y + a.y * B.y.y + a.z * B.z.y, a.x * B.x.z + a.y * B.y.z + a.z * B.z.z);
    const r = 130000e3, vc = Math.sqrt(SAT.mu / r);
    const ship = new Ship(sat, elementsFromState(toSys(vec3(r, 0, 20)), toSys(vec3(0, vc, 0.002)), SAT.mu, T0), T0);
    fitClass(ship, SHIP_CLASSES.packet);
    applyClassLoad(ship, SHIP_CLASSES.packet, 0);
    const f = fly(ship, 'titan', 'now');
    // The guard acts only where the direct course would cross the rings, which depends on where Titan is (its
    // real orbit since 2026-12-14): if it did not, the course must cross no ring material at all.
    if (!/Leaving the rings/.test(f.log)) expect(f.worst.loss, f.log).toBe(0);
    expect(f.status, f.log).toBe('arrived');
    expect(f.worst.loss, `${f.worst.where}\n${f.log}`).toBeLessThan(PLAN_LOSS);
  }, 600000);

  it('to something lying in the rings: refused with the reason, or reached without harm', () => {
    const sys = world();
    const B = ringBasis(SAT);
    const toSys = (a: Vec3) => vec3(a.x * B.x.x + a.y * B.y.x + a.z * B.z.x, a.x * B.x.y + a.y * B.y.y + a.z * B.z.y, a.x * B.x.z + a.y * B.y.z + a.z * B.z.z);
    const r = 128000e3, vc = Math.sqrt(SAT.mu / r);
    sys.add([{ id: 'testlet', name: 'Testlet', kind: 'asteroid', parent: 'saturn', mu: 1, radius: 50, color: 0xffffff, elements: elementsFromState(toSys(vec3(r, 0, 0)), toSys(vec3(0, vc, 0)), SAT.mu, T0) }]);
    sys.update(T0);
    const ship = packet(sys, 'saturn');
    const f = fly(ship, 'testlet', 'now');
    expect(f.worst.loss, `${f.worst.where}\n${f.log}`).toBeLessThan(PLAN_LOSS);
    if (f.status !== 'arrived') expect(f.log).toMatch(/Refused: the path crosses the .* of Saturn.*lies in the rings/);
  }, 600000);
});

describe('the lowest safe orbit and the plan panel', () => {
  it('Saturn: the air sets the lowest orbit, which lies below the rings; the rings are given as a band', () => {
    const lo = lowestOrbit(SAT);
    expect(lo.by).toBe('air');
    expect(SAT.radius + lo.height).toBeLessThan(H.inner);
    expect(lo.rings).toBeDefined();
    expect(lo.rings!.inner).toBeCloseTo(H.inner - SAT.radius, -3);
    expect(lo.rings!.clear).toBeCloseTo(H.clear - SAT.radius, -3);
  });
  it('the plan panel: below the rings fine, among them a warning, the figure outside them', () => {
    const lo = lowestOrbit(SAT);
    const low = { km: Math.ceil(lo.height / 1e3), by: lo.by, mu: SAT.mu, radius: SAT.radius, ringBandKm: [Math.floor(lo.rings!.inner / 1e3), Math.ceil(lo.rings!.outer / 1e3)] as [number, number], ringClearKm: Math.ceil(lo.rings!.clear / 1e3) };
    const below = lowestNote(low, low.km);
    expect(below.warn).toBe(false);
    expect(below.text).toMatch(/Below the rings/);
    const among = lowestNote(low, 50000);
    expect(among.warn).toBe(true);
    expect(among.text).toMatch(/stop outside them, at 88,\d{3} km/);
    expect(lowestNote(low, 100000).text).toMatch(/Lowest safe outside the rings: 88,\d{3} km/);
  });
});
