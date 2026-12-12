// Ring orbit (sim/ringorbit.ts): into a planet's ring plane at a chosen radius,
// matched to the ice, never crossing the rings at speed.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PlanMode } from './autopilot';
import { RING_DONE_H, RingPilot, planRingOrbit, ringFlow, ringPresets, ringState } from './ringorbit';
import { ringsFromFile, tauAt } from './rings';
import { Ship } from './ship';
import { SHIP_CLASSES, applyClassLoad, fitClass } from './shipclass';
import { SOL } from './sol';
import { poleOf } from './spheroid';
import { System, type Body } from './system';
import type { Elements, Vec3 } from './kepler';

const T0 = 850369708;
const R = ringsFromFile(JSON.parse(readFileSync(new URL('../../public/data/rings_saturn.json', import.meta.url), 'utf8')));

function packet(sys: System, parent: string, el: Elements): Ship {
  const s = new Ship(sys.get(parent), el, T0);
  fitClass(s, SHIP_CLASSES.packet);
  applyClassLoad(s, SHIP_CLASSES.packet, 0);
  return s;
}
/** The Packet in a circular orbit 200,000 km out, in the ecliptic (27 deg to the rings). */
const saturnOrbit = (sys: System) => packet(sys, 'saturn', { a: 2.0e8, e: 0.001, i: 0.05, lan: 1, argp: 0, M0: 0, epoch: T0 });
/** The owner's start: 400 km round Earth. */
const earthOrbit = (sys: System) => packet(sys, 'earth', { a: 6771e3, e: 0.0005, i: 0.0898, lan: 2.183, argp: 0, M0: 0, epoch: T0 });

/**
 * Fly the pilot in frames of `frame` seconds (inside the planet's sphere; a day outside), watching the ring:
 * every crossing of the ring plane over material (and every frame within 100 m of it there), the speed
 * against the ice.
 */
function flyWatching(ship: Ship, P: Body, rT: number, mode: PlanMode, frame: number) {
  const pilot = new RingPilot(ship, P, rT, mode);
  const z = poleOf(P.def);
  const h = (r: Vec3) => r.x * z.x + r.y * z.y + r.z * z.z;
  let worst = 0, crossings = 0;
  let prev: { r: Vec3; v: Vec3 } | null = null;
  for (let k = 0; k < 2e6; k++) {
    const inside = ship.parent === P;
    if (pilot.flyTo(ship.t + (inside ? frame : 86400))) break;
    if (ship.parent !== P) { prev = null; continue; }
    const now = { r: { ...ship.r }, v: { ...ship.v } };
    const meet = (r: Vec3, v: Vec3) => {
      const rho = Math.sqrt(Math.max(0, r.x * r.x + r.y * r.y + r.z * r.z - h(r) ** 2));
      if (!(tauAt(R, rho) > 0)) return;
      const f = ringFlow(P, r);
      worst = Math.max(worst, Math.hypot(v.x - f.x, v.y - f.y, v.z - f.z));
    };
    if (prev && (h(prev.r) > 0) !== (h(now.r) > 0)) {
      crossings++;
      const a = Math.abs(h(prev.r)) / (Math.abs(h(prev.r)) + Math.abs(h(now.r)));
      const lerp = (p: Vec3, q: Vec3) => ({ x: p.x + a * (q.x - p.x), y: p.y + a * (q.y - p.y), z: p.z + a * (q.z - p.z) });
      meet(lerp(prev.r, now.r), lerp(prev.v, now.v));
    }
    if (Math.abs(h(now.r)) < 100) meet(now.r, now.v);
    prev = now;
  }
  return { pilot, worst, crossings };
}

function expectInRing(ship: Ship, P: Body, rT: number) {
  const rs = ringState(P, ship.r, ship.v);
  expect(rs.bob).toBeLessThanOrEqual(RING_DONE_H);
  expect(Math.abs(rs.height)).toBeLessThan(50);
  expect(rs.rel).toBeLessThan(1);
  expect(Math.abs(rs.rho - rT)).toBeLessThan(2e3);
  return rs;
}

describe('ring orbit (Go to a ringed planet, "Ring orbit")', () => {
  it('offers the named places of the profile: inner and outer B ring, Cassini Division, A ring, Encke Gap', () => {
    const names = ringPresets(R).map((p) => p.name);
    for (const n of ['B ring, inner', 'B ring, outer', 'Cassini Division', 'A ring, inner', 'Encke Gap']) expect(names).toContain(n);
    expect(names.some((n) => /D ring|F ring|Roche/.test(n))).toBe(false); // dusty: nothing to take
  });

  it('from a Saturn orbit: into the plane at each place, matched to the ice, cheaper than the plain way', () => {
    const sys = new System(SOL);
    const sat = sys.get('saturn');
    for (const p of ringPresets(R)) {
      const ship = saturnOrbit(sys);
      const plan = planRingOrbit(ship, sat, p.km * 1e3);
      expect(plan.ok, `${p.name}: ${plan.reason}`).toBe(true);
      expect(plan.bob).toBeLessThanOrEqual(RING_DONE_H);
      expect(plan.rel).toBeLessThan(1);
      expect(Math.abs(plan.rho - p.km * 1e3)).toBeLessThan(2e3);
      // The plain way: plane changed in the orbit she is in, then down by Hohmann (and through the rings, which it ignores).
      expect(plan.dv).toBeLessThanOrEqual(plan.naive);
      for (const r of plan.routes) expect(plan.dv).toBeLessThanOrEqual(r.dv * 1.02 + 5);
    }
  });

  it('flown in frames of a minute: never meets the ice at more than 5 m/s, and ends in the plane matched', () => {
    const sys = new System(SOL);
    const sat = sys.get('saturn');
    for (const km of [95819, 119810, 133584]) {
      const ship = saturnOrbit(sys);
      const f = flyWatching(ship, sat, km * 1e3, 'now', 60);
      expect(f.pilot.done, f.pilot.failed).toBe(true);
      expect(f.worst, `${km} km`).toBeLessThan(5);
      expectInRing(ship, sat, km * 1e3);
      // Matched: the ice beside her moves with her within a few mm/s.
      expect(ringState(sat, ship.r, ship.v).rel).toBeLessThan(0.05);
    }
  });

  it('is warp-invariant: frames of a minute, an hour or a day fly the same trip', () => {
    const sys = new System(SOL);
    const sat = sys.get('saturn');
    const out = [60, 3600, 86400].map((frame) => {
      const ship = saturnOrbit(sys);
      const pilot = new RingPilot(ship, sat, 124258e3);
      while (!pilot.flyTo(ship.t + frame));
      expect(pilot.done, pilot.failed).toBe(true);
      return { t: ship.t, dv: pilot.dv, rho: ringState(sat, ship.r, ship.v).rho, n: pilot.burns.length };
    });
    for (const o of out.slice(1)) {
      expect(o.n).toBe(out[0].n);
      expect(Math.abs(o.t - out[0].t)).toBeLessThan(1);
      expect(Math.abs(o.dv - out[0].dv)).toBeLessThan(0.05);
      expect(Math.abs(o.rho - out[0].rho)).toBeLessThan(10);
    }
  });

  for (const mode of ['cheapest', 'fast'] as const) {
    it(`from Earth (${mode}): out of the air, across, into the plane without crossing the rings at speed`, () => {
      const sys = new System(SOL);
      const sat = sys.get('saturn');
      const plan = planRingOrbit(earthOrbit(sys), sat, 119810e3, mode);
      expect(plan.ok, plan.reason).toBe(true);
      console.log(`Earth to the Cassini Division (${mode}): ${plan.summary}; at Saturn: ${plan.routes.map((r) => `${r.kind} ${(r.dv / 1e3).toFixed(2)} km/s ${r.days.toFixed(0)} d`).join(', ')}; plain way ${(plan.naive / 1e3).toFixed(2)} km/s`);
      // At the planet the cheaper route was taken, and it beats the plain way.
      const atSaturn = plan.burns.filter((b) => !/^to /.test(b.label)).reduce((a, b) => a + b.dv, 0);
      expect(atSaturn).toBeLessThanOrEqual(plan.naive);
      const ship = earthOrbit(sys);
      const f = flyWatching(ship, sat, 119810e3, mode, 120);
      expect(f.pilot.done, f.pilot.failed).toBe(true);
      expect(f.worst).toBeLessThan(5);
      expectInRing(ship, sat, 119810e3);
    }, 600000);
  }
});
