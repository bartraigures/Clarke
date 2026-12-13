import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { SOL, type BodyDef, type OceanRecord } from './sol';
import { MINOR } from './minor';
import { oceanOf } from './ocean';
import {
  LIFE, RARITY, budgetOf, giantShy, glowRange, lifeField, lifeNear, lifeOf, lightResponse, readLifeSave, simulateDive, sonarRange,
  speciesCount, wakeFlash, worldSeed, type Biosphere,
} from './oceanlife';

const by = (id: string) => SOL.find((d) => d.id === id)!;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const europa = by('europa'), enceladus = by('enceladus');
const WELL_E = { lat: 0, lon: -71.9 };

describe('ocean life L0: the budget', () => {
  it('calibration: the small active moon makes 3e9 mol H2 a year; the big one gets 3e10 mol O2', () => {
    const e = budgetOf(enceladus, enceladus.ocean!, SOL, 1);
    expect(e.h2 / 3e9).toBeGreaterThan(0.9);
    expect(e.h2 / 3e9).toBeLessThan(1.1);
    const u = budgetOf(europa, europa.ocean!, SOL, 1);
    expect(u.o2 / 3e10).toBeGreaterThan(0.9);
    expect(u.o2 / 3e10).toBeLessThan(1.1);
    // Mostly aerobic-like there, mostly methanogens at the small one.
    expect(u.oxShare).toBeGreaterThan(0.8);
    expect(e.oxShare).toBeLessThan(0.5);
  });

  it('budgets fall in the published ranges: tonnes of carbon (under 10 at the median) and 10^2-10^4 t', () => {
    const bE: number[] = [], bU: number[] = [];
    for (let s = 0; s < 300; s++) {
      bE.push(budgetOf(enceladus, enceladus.ocean!, SOL, worldSeed(s, 'x')).B / 1000);
      bU.push(budgetOf(europa, europa.ocean!, SOL, worldSeed(s, 'x')).B / 1000);
    }
    expect(median(bE)).toBeGreaterThan(1);
    expect(median(bE)).toBeLessThan(10);
    expect(Math.min(...bE)).toBeGreaterThan(0.2);
    expect(Math.max(...bE)).toBeLessThan(100);
    expect(median(bU)).toBeGreaterThan(300);
    expect(median(bU)).toBeLessThan(3000);
    expect(Math.min(...bU)).toBeGreaterThan(50);
    expect(Math.max(...bU)).toBeLessThan(2e4);
  });

  it('gates: ice floors, uncertain oceans and strong brines are barren', () => {
    for (const id of ['ganymede', 'titan', 'callisto', 'triton']) {
      const d = by(id), b = lifeOf(d, oceanOf(d, SOL), SOL, 7, { force: true })!;
      expect(b.habitable, id).toBe(false);
      expect(b.alive).toBe(false);
      expect(b.species.length).toBe(0);
    }
    const brine: OceanRecord = { ...europa.ocean!, salinity: 200 };
    expect(lifeOf(europa, brine, SOL, 7, { force: true })!.alive).toBe(false);
    expect(lifeOf(by('earth'), oceanOf(by('earth'), SOL), SOL, 7)).toBeNull();
  });

  it('the spark: about half the habitable oceans live; the same game seed gives the same answer', () => {
    let alive = 0;
    for (let s = 0; s < 400; s++) if (lifeOf(europa, europa.ocean!, SOL, s)!.alive) alive++;
    expect(alive / 400).toBeGreaterThan(0.42);
    expect(alive / 400).toBeLessThan(0.58);
    const a = lifeOf(europa, europa.ocean!, SOL, 99, { force: true })!, b = lifeOf(europa, europa.ocean!, SOL, 99, { force: true })!;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = lifeOf(europa, europa.ocean!, SOL, 100, { force: true })!;
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(c));
  });

  it('multicellular life never holds more than its share of the budget; the giant only on a rich budget', () => {
    let giants = 0;
    for (let s = 0; s < 60; s++) {
      for (const d of [europa, enceladus]) {
        const b = lifeOf(d, d.ocean!, SOL, s, { force: true })!;
        expect(b.carbonC).toBeLessThanOrEqual(LIFE.multicellular * b.budget.B * 1.000001);
        const g = b.species.find((x) => x.cls === 'giant');
        if (g) {
          giants++;
          expect(b.budget.B).toBeGreaterThanOrEqual(LIFE.giantMinC);
          expect(g.plan).toBe('veil');
        }
        expect(b.species.length).toBe(speciesCount(b.budget.B));
        expect(new Set(b.species.map((x) => x.plan)).size).toBe(b.species.length);
      }
    }
    expect(giants).toBeGreaterThan(5);
  });

  it('no world is special: the module names no body', () => {
    const src = readFileSync(new URL('./oceanlife.ts', import.meta.url), 'utf8').toLowerCase();
    const generic = new Set(['sun', 'moon', 'earth']);
    for (const d of [...SOL, ...MINOR]) {
      for (const w of [d.id, d.name.toLowerCase()]) {
        if (generic.has(w) || w.length < 3) continue;
        expect(new RegExp(`\\b${w.replace(/[^a-z0-9]/g, '.')}\\b`).test(src), `${w} named in oceanlife.ts`).toBe(false);
      }
    }
  });
});

describe('ocean life L0: placement and behaviour', () => {
  const live = (seed: number): Biosphere => lifeOf(europa, europa.ocean!, SOL, seed, { wells: [WELL_E], force: true })!;

  it('a brine-field haunt within 5-20 km of each well', () => {
    const b = live(3), f = lifeField(b, europa, europa.ocean!, WELL_E);
    const d = Math.min(...f.haunts.filter((h) => h.h.kind === 'ceiling').map((h) => Math.hypot(h.x, h.y)));
    expect(d).toBeGreaterThan(4.9e3);
    expect(d).toBeLessThan(20.1e3);
  });

  it('warp invariance: where they are depends only on the time', () => {
    const b = live(5), f = lifeField(b, europa, europa.ocean!, WELL_E);
    const h = f.haunts.find((x) => x.h.kind === 'ceiling')!;
    const p: [number, number, number] = [h.x, h.y, -40];
    const t = 4e8;
    for (let k = 0; k < 10; k++) lifeNear(f, p, t - 100 + k * 10); // a run at x1
    const a = lifeNear(f, p, t), c = lifeNear(f, p, t); // and a jump
    expect(a.length).toBeGreaterThan(0);
    expect(JSON.stringify(a)).toBe(JSON.stringify(c));
    // An individual moves smoothly: a second later it is within its speed of where it was.
    const later = new Map(lifeNear(f, p, t + 1, 400).map((x) => [x.id, x.pos]));
    for (const x of a.filter((x) => !x.sessile)) {
      const q = later.get(x.id);
      if (q) expect(Math.hypot(q[0] - x.pos[0], q[1] - x.pos[1], q[2] - x.pos[2])).toBeLessThan(0.5);
    }
  });

  it('rarity: patient dives (lamps dim, still) meet the plan targets within a factor of two', () => {
    let n = 0, small = 0, med = 0, nm = 0, tufts = 0, mats = 0, gd = 0, g = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const b = live(seed);
      if (b.scale < 1) continue; // a poor budget thins them out on purpose
      const f = lifeField(b, europa, europa.ocean!, WELL_E);
      const hs = f.haunts.filter((x) => x.h.kind === 'ceiling'), h = hs[seed % hs.length];
      const a = seed * 2.1, rr = 2000 * Math.sqrt((seed * 0.37) % 1);
      const p: [number, number, number] = [h.x + rr * Math.cos(a), h.y + rr * Math.sin(a), -60];
      const r = simulateDive(f, p, 1e8 + seed * 1e5, RARITY.diveHours, 'dim', 15);
      const s = simulateDive(f, [p[0], p[1], -10], 1e8, 0, 'dim');
      n++;
      small += r.small;
      if (b.species.some((x) => x.cls === 'medium' && !x.sessile)) { med += r.medium; nm++; }
      if (b.species.some((x) => x.plan === 'tuft')) tufts += s.tufts > 0 ? 1 : 0;
      mats += s.mats ? 1 : 0;
      const gh = f.haunts.find((x) => x.h.giants);
      if (gh) for (let k = 0; k < 6; k++) {
        g += simulateDive(f, [gh.x + 1500 * Math.cos(k), gh.y + 1500 * Math.sin(k * 1.7), -60], 3e8 + k * 5e4 + seed * 1e6, RARITY.diveHours, 'dim', 30).giant;
        gd++;
      }
    }
    expect(n).toBeGreaterThan(8);
    const perHour = small / n / RARITY.diveHours;
    expect(perHour).toBeGreaterThan(RARITY.smallPerHour / 2);
    expect(perHour).toBeLessThan(RARITY.smallPerHour * 2);
    expect(med / nm).toBeGreaterThan(RARITY.mediumPerDive / 2);
    expect(med / nm).toBeLessThan(RARITY.mediumPerDive * 2);
    expect(tufts / n).toBeGreaterThan(0.5);
    expect(mats / n).toBeGreaterThan(0.3);
    expect(gd).toBeGreaterThan(30);
    expect(g / gd).toBeGreaterThan(RARITY.giantPerDive / 2.5);
    expect(g / gd).toBeLessThan(RARITY.giantPerDive * 2.5);
  }, 60e3);

  it('empty water far from the haunts and deep in the column', () => {
    const b = live(2), f = lifeField(b, europa, europa.ocean!, WELL_E);
    // The haunt near the well is the last brine field; go to a place far from every haunt, mid-depth.
    const far: [number, number, number] = [5e5, -7e5, -30e3];
    expect(f.haunts.every((h) => Math.hypot(h.x - far[0], h.y - far[1]) > 1e4)).toBe(true);
    expect(lifeNear(f, far, 1e8, 300).length).toBeLessThan(3);
  });

  it('light-shy: over its threshold it goes dark within its dimming time and leaves; floods drown the glow', () => {
    const sp = live(4).species.find((s) => !s.sessile)!;
    const lit = lightResponse(sp, sp.threshold * 2, sp.dimTime);
    expect(lit.glow).toBeLessThan(0.06);
    expect(lit.flee).toBeGreaterThanOrEqual(0.05);
    expect(lightResponse(sp, sp.threshold / 2, -1e3).glow).toBeGreaterThan(0.9);
    expect(lightResponse(sp, 0, Number.NEGATIVE_INFINITY).glow).toBe(1);
    // Glow seen at tens of metres in the dark; under the floods a small drifter is all but invisible.
    expect(glowRange(0.02, 40, 'off')).toBeGreaterThan(15);
    expect(glowRange(0.02, 40, 'off')).toBeLessThan(60);
    expect(glowRange(0.02, 40, 'full')).toBeLessThan(2);
    // The wake sets off flashes close to her track only when she moves or pumps.
    expect(wakeFlash(2, 0, false)).toBe(0);
    expect(wakeFlash(2, 1)).toBeGreaterThan(0.1);
    expect(wakeFlash(30, 1)).toBeLessThan(0.01);
    expect(giantShy('full', 0)).toBeGreaterThan(100);
    expect(giantShy('dim', 0)).toBe(0);
  });

  it('sonar: small jellies give no echo; giants a faint one at 100-800 m', () => {
    expect(sonarRange(0.3)).toBe(0);
    expect(sonarRange(0.5, true)).toBeGreaterThan(50);
    expect(sonarRange(5)).toBeGreaterThanOrEqual(100);
    expect(sonarRange(20)).toBeLessThanOrEqual(800);
  });

  it('generic: a generated icy world gets a biosphere from its record alone', () => {
    const star: BodyDef = { id: 'gx', name: 'Gx', kind: 'star', mu: 1.3e20, radius: 7e8, color: 0xffffff, tilt: 0, dayHours: 600, spin0: 0 } as BodyDef;
    const planet: BodyDef = {
      id: 'gx-b', name: 'Gx b', kind: 'planet', parent: 'gx', mu: 2e13, radius: 2.4e6, color: 0xffffff, tilt: 0, dayHours: 30, spin0: 0,
      elements: { a: 4e11, e: 0.01, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 },
      ocean: { shell: 30e3, depth: 80e3, floor: 'rock', salinity: 10, Tb: 271, clarity: 40, vents: 0.4, confidence: 'likely', rule: true },
    } as BodyDef;
    const b = lifeOf(planet, planet.ocean!, [star, planet], 5, { force: true })!;
    expect(b.habitable).toBe(true);
    expect(b.budget.oxShare).toBeLessThan(0.01); // a planet's own star makes next to no oxidant
    expect(b.species.length).toBeGreaterThan(0);
  });

  it('the save keeps only the seed', () => {
    expect(readLifeSave({ seed: 123 })).toEqual({ seed: 123 });
    expect(() => readLifeSave({})).toThrow();
  });
});
