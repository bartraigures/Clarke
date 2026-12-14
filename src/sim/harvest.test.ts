// The whaler's harvest (sim/harvest.ts, docs/harvester.md H2): intake from
// the ring's surface density, the layer share, the plant's limit, the tanks,
// the screens; the plan's figures in the A, B and C rings; exact under warp.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { vec3, type Vec3 } from './kepler';
import type { Quat } from './quat';
import { ringsFromFile, type RingFile } from './rings';
import { SOL } from './sol';
import { RingField, ringBasis } from './ringfield';
import { bulkWaterSale, createEconomy } from './trade';
import {
  MOUTH_HEIGHT, MOUTH_WIDTH, PLANT_RATE, SCREEN_FULL, SCREEN_MIN, SCREEN_WEAR, columnShare, conditions, fullSweep,
  harvestFor, harvestRefusal, layerSigma, newHarvest, perMetre, restoreHarvest, ringSigma, snapshotHarvest,
} from './harvest';

const R = ringsFromFile(JSON.parse(readFileSync('public/data/rings_saturn.json', 'utf8')) as RingFile);
const sat = SOL.find((b) => b.id === 'saturn')!;
const F = new RingField(R, sat.mu);
const B = ringBasis(sat);
const toSys = (a: Vec3) => vec3(a.x * B.x.x + a.y * B.y.x + a.z * B.z.x, a.x * B.x.y + a.y * B.y.y + a.z * B.z.y, a.x * B.x.z + a.y * B.y.z + a.z * B.z.z);
const TANKS = 30000e3;

/** Her attitude with the nose along ring-axis direction d (unit). */
function noseAlong(d: Vec3): Quat {
  const s = toSys(d), x = vec3(1, 0, 0);
  const c = x.x * s.x + x.y * s.y + x.z * s.z;
  const ax = vec3(x.y * s.z - x.z * s.y, x.z * s.x - x.x * s.z, x.x * s.y - x.y * s.x), n = Math.hypot(ax.x, ax.y, ax.z);
  if (n < 1e-12) return c > 0 ? [0, 0, 0, 1] : [0, 0, 1, 0];
  const h = Math.acos(Math.max(-1, Math.min(1, c))) / 2;
  return [(ax.x / n) * Math.sin(h), (ax.y / n) * Math.sin(h), (ax.z / n) * Math.sin(h), Math.cos(h)];
}
/** At radius rho (ring axes, on the x axis), height z, moving with the flow plus `sweep` m/s along it; nose along the flow. */
function at(rho: number, z: number, sweep: number) {
  const vc = Math.sqrt(sat.mu / rho);
  return { r: toSys(vec3(rho, 0, z)), v: toSys(vec3(0, vc + sweep, 0)), q: noseAlong(vec3(0, 1, 0)) };
}

describe('intake from the ring (docs section 1)', () => {
  it('the mouth spans 97% of the A ring\'s layer wide open and centred; less off the plane; none shut', () => {
    const sig = layerSigma(sat.mu, 130e6);
    expect(sig).toBeGreaterThan(4.3);
    expect(sig).toBeLessThan(4.8); // FWHM about 10.8 m
    expect(columnShare(0, MOUTH_HEIGHT, sig)).toBeCloseTo(0.97, 2);
    expect(columnShare(8, MOUTH_HEIGHT, sig)).toBeLessThan(0.75);
    expect(columnShare(40, MOUTH_HEIGHT, sig)).toBeLessThan(1e-6);
    expect(columnShare(0, 0, sig)).toBe(0);
  });

  it('A ring (130,000 km): Sigma about 235 kg/m2, 12.8 t per metre swept, 0.11 m/s fills the plant, 30,000 t in about 6 h', () => {
    const r = 130e6;
    expect(ringSigma(F, r)).toBeGreaterThan(220);
    expect(ringSigma(F, r)).toBeLessThan(250);
    expect(perMetre(F, r)).toBeCloseTo(12.8, 0);
    expect(fullSweep(F, r)).toBeCloseTo(0.11, 2);
    // Fill from empty at the plant's sweep: 30,000 t of water at 97% ice.
    const h = newHarvest();
    h.on = true;
    const step = harvestFor(h, PLANT_RATE, 0.97, 7 * 3600, TANKS);
    expect(step.full).toBe(true);
    expect(step.water).toBeCloseTo(TANKS, 0);
    const hours = step.processed / PLANT_RATE / 3600;
    expect(hours).toBeGreaterThan(6);
    expect(hours).toBeLessThan(6.4);
    expect(step.rejects).toBeCloseTo(step.processed * 0.03, -3);
  });

  it('B ring core: dense, a creep of 2-3 cm/s fills the plant; per metre swept is Sigma x 56 m x the share', () => {
    const r = 105e6, S = ringSigma(F, r);
    expect(S).toBeGreaterThan(400); // the plan: 400-1,500
    expect(S).toBeLessThan(1500);
    expect(perMetre(F, r) * 1e3).toBeCloseTo(S * MOUTH_WIDTH * columnShare(0, MOUTH_HEIGHT, layerSigma(sat.mu, r)), 3);
    expect(perMetre(F, r)).toBeGreaterThan(40);
    expect(fullSweep(F, r)).toBeGreaterThan(0.015);
    expect(fullSweep(F, r)).toBeLessThan(0.035);
  });

  it('C ring (80,000 km): Sigma about 20 kg/m2, 1.1 t per metre, about 1.3 m/s to fill the plant', () => {
    const r = 80e6;
    expect(ringSigma(F, r)).toBeGreaterThan(10);
    expect(ringSigma(F, r)).toBeLessThan(50);
    expect(perMetre(F, r)).toBeCloseTo(1.1, 0);
    expect(fullSweep(F, r)).toBeGreaterThan(1.1);
    expect(fullSweep(F, r)).toBeLessThan(1.5);
  });

  it('conditions(): sweeping forward at 0.1 m/s through the A ring gives the per-metre figure times the speed', () => {
    const p = at(130e6, 0, 0.1);
    const c = conditions(F, sat, p.r, p.v, p.q, 1);
    expect(c.region).toBe('A ring');
    expect(c.forward).toBeCloseTo(0.1, 6);
    expect(c.speed).toBeCloseTo(0.1, 6);
    expect(c.intake).toBeCloseTo(perMetre(F, 130e6) * 1e3 * 0.1, 3);
    expect(harvestRefusal(c, 1, 1)).toBeNull();
    // Backing: nothing comes in. Mouth shut: refused. Out of the plane: refused.
    const b = at(130e6, 0, -0.1);
    expect(conditions(F, sat, b.r, b.v, b.q, 1).intake).toBe(0);
    expect(harvestRefusal(conditions(F, sat, p.r, p.v, p.q, 0), 0, 1)).toMatch(/Open her mouth/);
    const hi = at(130e6, 60, 0.1);
    expect(harvestRefusal(conditions(F, sat, hi.r, hi.v, hi.q, 1), 1, 1)).toMatch(/Out of the ring's layer/);
    // A gap holds dust only; outside the rings, nothing.
    const out = at(150e6, 0, 0.1);
    expect(harvestRefusal(conditions(F, sat, out.r, out.v, out.q, 1), 1, 1)).toMatch(/Not in a ring/);
  });
});

describe('the plant, the tanks and the screens', () => {
  it('a faster sweep does not raise the rate: the plant takes 5,000 t/h', () => {
    const h = newHarvest();
    h.on = true;
    const s = harvestFor(h, 10 * PLANT_RATE, 0.97, 3600, TANKS);
    expect(s.processed).toBeCloseTo(5e6, -2);
    expect(h.rate).toBeCloseTo(PLANT_RATE, 6);
  });

  it('stops when the tanks are full, with exactly the room filled', () => {
    const h = newHarvest();
    h.on = true;
    const s = harvestFor(h, PLANT_RATE, 0.9, 1e6, 1234e3);
    expect(s.full).toBe(true);
    expect(s.water).toBeCloseTo(1234e3, 3);
    expect(h.on).toBe(false);
    expect(harvestFor(h, PLANT_RATE, 0.9, 100, 0).processed).toBe(0);
  });

  it('screens wear 1% per 20,000 t; below half the rate falls with them; worn through, the harvest stops', () => {
    const h = newHarvest();
    h.on = true;
    harvestFor(h, PLANT_RATE, 0.97, 4 * 3600, 1e12);
    expect(h.screens).toBeCloseTo(1 - 0.01, 6); // 20,000 t processed
    const w = newHarvest(SCREEN_FULL);
    w.on = true;
    expect(w.rate).toBe(0);
    harvestFor(w, PLANT_RATE, 0.97, 1, 1e12);
    expect(w.rate).toBeLessThan(PLANT_RATE);
    const gone = newHarvest(0.03);
    gone.on = true;
    const s = harvestFor(gone, PLANT_RATE, 0.97, 1e9, 1e12);
    expect(s.worn).toBe(true);
    expect(gone.screens).toBe(SCREEN_MIN);
    expect(gone.on).toBe(false);
    // (What was processed on the way down: (0.03 - 0.02) of the screens' life at the slowed rate.)
    expect(s.processed).toBeCloseTo((0.03 * (1 - SCREEN_MIN / 0.03)) / SCREEN_WEAR, -3);
  });

  it('is exact under warp: one long step and many short ones give the same tonnes and screens', () => {
    for (const [s0, room] of [[1, TANKS], [0.52, 1e12], [0.3, 5000e3]] as const) {
      const a = newHarvest(s0), b = newHarvest(s0);
      a.on = b.on = true;
      const T = 40 * 3600;
      const one = harvestFor(a, PLANT_RATE, 0.95, T, room);
      let water = 0, left = room;
      for (let t = 0; t < T; t += 37) {
        const s = harvestFor(b, PLANT_RATE, 0.95, Math.min(37, T - t), left);
        water += s.water;
        left -= s.water;
        if (!b.on) break;
      }
      expect(water).toBeCloseTo(one.water, 0);
      expect(b.screens).toBeCloseTo(a.screens, 9);
      expect(b.processed).toBeCloseTo(a.processed, 0);
    }
  });

  it('is saved and restored', () => {
    const h = newHarvest(0.8);
    h.on = true;
    harvestFor(h, PLANT_RATE, 0.97, 600, TANKS);
    const back = restoreHarvest(JSON.parse(JSON.stringify(snapshotHarvest(h))));
    expect(back.on).toBe(true);
    expect(back.screens).toBeCloseTo(h.screens, 12);
    expect(back.water).toBeCloseTo(h.water, 6);
    expect(restoreHarvest(undefined)).toEqual(newHarvest());
  });
});

describe('selling the water (until the bulk price of H6)', () => {
  it('pumps her tanks into a station\'s Water & Volatiles at its sell price, flooding it', () => {
    const econ = createEconomy({ credits: 0 });
    const small = bulkWaterSale(econ, 'highdock', 1e9, 100);
    const big = bulkWaterSale(econ, 'highdock', 1e9, 30000);
    expect(small.ok).toBe(true);
    expect(big.ok).toBe(true);
    expect(big.credits / big.tonnes).toBeLessThan(small.credits / small.tonnes); // a big load brings the price down
    expect(econ.account.credits).toBe(0); // quotes only
    const done = bulkWaterSale(econ, 'highdock', 1e9, 30000, true);
    expect(econ.account.credits).toBe(done.credits);
    expect(bulkWaterSale(econ, 'highdock', 1e9, 0).ok).toBe(false);
    expect(bulkWaterSale(econ, 'nowhere', 1e9, 10).ok).toBe(false);
  });
});
