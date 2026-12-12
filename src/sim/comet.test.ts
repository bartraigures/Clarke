import { describe, expect, it } from 'vitest';
import * as C from './comet';
import { COMET_DATA } from './cometdata';
import { stateAt as keplerState, vec3 } from './kepler';

const { AU, ICES } = C;
const DAY = 86400;

/** Within a factor f of the target. */
function within(x: number, target: number, f: number) {
  expect(x).toBeGreaterThan(target / f);
  expect(x).toBeLessThan(target * f);
}

describe('sublimation energy balance', () => {
  it('vapour-pressure laws hit their anchor points', () => {
    within(C.vapourPressure(ICES.H2O, 273.16), 611.7, 1.05); // triple point
    within(C.vapourPressure(ICES.CO2, 194.7), 101325, 1.1); // sublimation point at 1 atm
    within(C.vapourPressure(ICES.CO, 68.1), 15400, 1.2); // triple point
  });

  it('water under the overhead Sun at 1 AU sublimates about 0.4 g/m^2/s', () => {
    const b = C.surfaceAt(ICES.H2O, 1, 1);
    expect(b.Z).toBeGreaterThan(0.35e-3);
    expect(b.Z).toBeLessThan(0.5e-3);
    expect(b.T).toBeGreaterThan(195);
    expect(b.T).toBeLessThan(215);
    // Nearly all the sunlight goes into sublimation (near-free sublimation).
    expect(b.fSub).toBeGreaterThan(0.85);
  });

  it('balances the energy exactly', () => {
    for (const id of C.ICE_IDS) {
      for (const absorbed of [0.5, 30, 1300, 12000]) {
        const b = C.surfaceBalance(ICES[id], absorbed);
        const out = 0.9 * 5.670374419e-8 * b.T ** 4 + b.Z * ICES[id].L;
        expect(Math.abs(out - absorbed) / absorbed).toBeLessThan(1e-9);
      }
    }
  });

  it('water switches on inside ~3 AU and is off far out', () => {
    const f = (r: number) => C.surfaceAt(ICES.H2O, r, 1).fSub;
    expect(f(2)).toBeGreaterThan(0.7);
    // Sublimation takes half the sunlight somewhere between 2.5 and 4 AU.
    expect(f(2.5)).toBeGreaterThan(0.5);
    expect(f(4)).toBeLessThan(0.5);
    expect(f(6)).toBeLessThan(0.05);
    expect(C.surfaceAt(ICES.H2O, 10, 1).Z).toBeLessThan(1e-11);
    expect(C.meanSublimation(ICES.H2O, 6) / C.meanSublimation(ICES.H2O, 1)).toBeLessThan(1e-3);
  });

  it('CO2 and CO keep sublimating far out', () => {
    expect(C.surfaceAt(ICES.CO2, 6, 1).fSub).toBeGreaterThan(0.5);
    expect(C.surfaceAt(ICES.CO, 30, 1).fSub).toBeGreaterThan(0.5);
  });

  it('no light, no sublimation', () => {
    expect(C.surfaceAt(ICES.H2O, 1, 0).Z).toBe(0);
    expect(C.surfaceAt(ICES.H2O, 1, -0.5).Z).toBe(0);
  });
});

describe('production rates against observations', () => {
  it('has activity parameters for every comet in the data', () => {
    for (const d of COMET_DATA) expect(C.COMET_ACTIVITY[d.id], d.id).toBeDefined();
  });

  it('Halley: 6.9e29 water /s at 0.89 AU (Giotto, March 1986)', () => {
    within(C.production('halley', 0.89).Q.H2O, 6.9e29, 2);
  });

  it('67P: water 1-3e28 /s at its 1.24 AU perihelion, ~1e25 at 3.9 AU (Rosetta)', () => {
    within(C.production('cg67p', 1.24).Q.H2O, 2e28, 3);
    within(C.production('cg67p', 3.9).Q.H2O, 1e25, 5);
    const p = C.production('cg67p', 1.24);
    // CO2 a few to ten per cent of water near perihelion.
    expect(p.Q.CO2 / p.Q.H2O).toBeGreaterThan(0.02);
    expect(p.Q.CO2 / p.Q.H2O).toBeLessThan(0.2);
  });

  it('Hartley 2: ~1e28 water /s from a 2.3 km nucleus (hyperactive)', () => {
    within(C.production('hartley2', 1.06).Q.H2O, 1e28, 2);
    // Water per square metre of nucleus far above any other Jupiter-family comet.
    const perArea = (id: string, r: number) => C.production(id, r).Q.H2O / C.nucleusArea(id);
    for (const id of ['cg67p', 'tempel1', 'wild2', 'borrelly', 'encke'])
      expect(perArea('hartley2', 1.2)).toBeGreaterThan(perArea(id, 1.2));
  });

  it('29P: CO-driven and active at 6 AU, no water', () => {
    const p = C.production('sw1', 6);
    expect(p.Q.H2O).toBe(0);
    within(p.Q.CO, 2e28, 4);
    expect(p.dust).toBeGreaterThan(100);
  });

  it('Hale-Bopp: 1e31 water and 2e30 CO /s at perihelion, still very active at 6.5 AU', () => {
    const p = C.production('halebopp', 0.914);
    within(p.Q.H2O, 1e31, 2);
    within(p.Q.CO, 2e30, 2);
    const far = C.production('halebopp', 6.5);
    expect(far.Q.CO).toBeGreaterThan(1e28);
    expect(far.Q.CO).toBeGreaterThan(10 * far.Q.H2O);
  });

  it('the cached table agrees with the exact solution', () => {
    for (const id of ['halley', 'cg67p', 'sw1'])
      for (const r of [0.3, 0.89, 1.24, 2.7, 5.9, 33]) {
        const a = C.production(id, r), b = C.productionExact(id, r);
        for (const ice of C.ICE_IDS) {
          if (b.Q[ice] < 1e10) continue;
          expect(Math.abs(a.Q[ice] / b.Q[ice] - 1), `${id} ${r} ${ice}`).toBeLessThan(0.02);
        }
      }
  });

  it('activity rises toward the Sun', () => {
    let last = Infinity;
    for (const r of [0.5, 1, 1.5, 2, 3, 5, 10, 30]) {
      const q = C.production('halley', r).Qtotal;
      expect(q).toBeLessThan(last);
      last = q;
    }
  });
});

describe('dust', () => {
  it('beta of a 1 µm grain at 1 g/cm3 is ~0.57', () => {
    expect(C.beta(1e-6, 1000)).toBeCloseTo(0.577, 2);
    expect(C.beta(1e-4, 1000)).toBeCloseTo(0.00577, 4);
  });

  it('grain speeds fall with size, stay below the gas speed, and stop at the largest liftable grain', () => {
    const pr = C.production('cg67p', 1.24);
    const d = COMET_DATA.find((x) => x.id === 'cg67p')!;
    const R = C.nucleusRadius(d);
    let last = Infinity;
    for (const s of [1e-6, 1e-5, 1e-4, 1e-3, 1e-2]) {
      const v = C.grainSpeed(s, 800, pr.gasTotal, pr.vGas, R, d.mass);
      expect(v).toBeLessThan(last);
      expect(v).toBeLessThan(pr.vGas);
      last = v;
    }
    // 67P near perihelion: ~100-200 m/s for µm grains, a few m/s for mm grains (Rosetta GIADA/OSIRIS).
    within(C.grainSpeed(1e-6, 800, pr.gasTotal, pr.vGas, R, d.mass), 150, 3);
    within(C.grainSpeed(1e-3, 800, pr.gasTotal, pr.vGas, R, d.mass), 4, 3);
    const sMax = C.largestGrain(pr.gasTotal, pr.vGas, 800, d.mass);
    expect(C.grainSpeed(sMax * 1.01, 800, pr.gasTotal, pr.vGas, R, d.mass)).toBe(0);
  });

  it('size bins carry the whole dust production', () => {
    const pr = C.production('halley', 0.89);
    const bins = C.dustBins('halley', pr);
    expect(bins.length).toBe(8);
    const sum = bins.reduce((a, b) => a + b.massRate, 0);
    expect(Math.abs(sum / pr.dust - 1)).toBeLessThan(1e-9);
    // q = 3.5: mass in the big grains, cross-section in the small.
    expect(bins[7].massRate).toBeGreaterThan(bins[0].massRate);
    expect(bins[0].areaRate).toBeGreaterThan(bins[7].areaRate);
  });

  it('dust near the nucleus thins as 1/d^2 and carries the production rate', () => {
    const pr = C.production('halley', 0.89);
    const near = C.dustAt('halley', 0.89, 1e5);
    expect(Math.abs((near.massFlux * 4 * Math.PI * 1e10) / pr.dust - 1)).toBeLessThan(0.01);
    const far = C.dustAt('halley', 0.89, 1e6);
    within(near.massDensity / far.massDensity, 100, 1.2);
    expect(near.bins[0].numberDensity).toBeGreaterThan(near.bins[7].numberDensity);
  });

  it('Afrho of 67P near perihelion is of order 1,000 cm', () => {
    within(C.afrho('cg67p', 1.24) * 100, 1500, 3);
  });

  it('Afrho grows with activity', () => {
    expect(C.afrho('halebopp', 1)).toBeGreaterThan(C.afrho('halley', 1));
    expect(C.afrho('halley', 1)).toBeGreaterThan(C.afrho('cg67p', 1));
  });
});

describe('gas coma', () => {
  it('gas speed is 0.85 km/s at 1 AU', () => {
    expect(C.gasSpeed(1)).toBeCloseTo(850, 6);
    expect(C.gasSpeed(4)).toBeCloseTo(425, 6);
  });

  it('water scale length is ~7e4 km at 1 AU, growing as r^2', () => {
    within(C.scaleLength('H2O', 1), 7.2e7, 1.2);
    within(C.scaleLength('H2O', 2) / C.scaleLength('H2O', 1), 2 ** 1.5, 1.001);
  });

  it('Haser column tends to Q / (4 v p) close in', () => {
    const Q = 1e29, v = 800, l = 1e8, p = 1e4;
    within(C.haserColumn(Q, v, l, p), Q / (4 * v * p), 1.001);
    // and falls off faster beyond the scale length
    expect(C.haserColumn(Q, v, l, 3 * l)).toBeLessThan(Q / (4 * v * 3 * l) * 0.2);
  });

  it('coma radius grows with activity', () => {
    const halley = C.comaRadius(C.production('halley', 0.89));
    const p67 = C.comaRadius(C.production('cg67p', 1.24));
    expect(halley).toBeGreaterThan(p67);
    expect(halley).toBeGreaterThan(5e7); // 50,000 km
    expect(halley).toBeLessThan(1e9);
    expect(C.comaRadius(C.production('cg67p', 6))).toBeLessThan(p67);
  });
});

describe('tails', () => {
  // 67P around its 2028 perihelion (t = 8.9e8 s is mid-2028), from the JPL rows.
  const el = C.cometElements('cg67p', 8.9e8);
  const q = el.a * (1 - el.e);
  const n = Math.sqrt(C.MU_SUN / el.a ** 3);
  const tPeri = el.epoch - el.M0 / n;
  const stateAt = (t: number) => C.cometState('cg67p', t);
  const tNow = tPeri + 10 * DAY;

  it('the comet is at its perihelion distance at perihelion', () => {
    const s = stateAt(tPeri);
    within(Math.hypot(s.pos.x, s.pos.y, s.pos.z), q, 1.002);
    within(q / AU, 1.25, 1.1);
  });

  it('a grain with beta = 0 and no ejection stays with the comet', () => {
    const g = C.grainPosition(stateAt, 0, tNow - 5 * DAY, tNow);
    const c = stateAt(tNow).pos;
    // Kepler about the Sun alone vs the planet-perturbed JPL path: tens of km in 5 days, tiny next to a tail (1e7 km).
    expect(Math.hypot(g.x - c.x, g.y - c.y, g.z - c.z)).toBeLessThan(1e5);
  });

  it('dust grains lag behind, away from the Sun, in the orbital plane', () => {
    // A pure Kepler comet here (one row's elements), so its orbital plane is fixed;
    // the JPL path itself wobbles by ~1e-4 rad under the planets' pull.
    const stateAt = (t: number) => {
      const pos = vec3(), vel = vec3();
      keplerState(el, C.MU_SUN, t, pos, vel);
      return { pos, vel };
    };
    const c = stateAt(tNow);
    const r = Math.hypot(c.pos.x, c.pos.y, c.pos.z);
    // Orbit normal h = r x v.
    const h = {
      x: c.pos.y * c.vel.z - c.pos.z * c.vel.y,
      y: c.pos.z * c.vel.x - c.pos.x * c.vel.z,
      z: c.pos.x * c.vel.y - c.pos.y * c.vel.x,
    };
    const hm = Math.hypot(h.x, h.y, h.z);
    // Transverse unit vector (direction of orbital motion, perpendicular to the Sun line).
    const tx = (h.y * c.pos.z - h.z * c.pos.y) / (hm * r);
    const ty = (h.z * c.pos.x - h.x * c.pos.z) / (hm * r);
    const tz = (h.x * c.pos.y - h.y * c.pos.x) / (hm * r);
    expect(tx * c.vel.x + ty * c.vel.y + tz * c.vel.z).toBeGreaterThan(0);
    for (const b of [0.01, 0.1, 0.5]) {
      for (const age of [2, 10, 30]) {
        // No ejection speed for the direction checks: a grain thrown sunward at
        // 50 m/s takes v / (beta g) (15 days at beta 0.01) to turn back, and
        // lies in the sunward fan until then, as it should.
        const g = C.grainPosition(stateAt, b, tNow - age * DAY, tNow);
        const dx = g.x - c.pos.x, dy = g.y - c.pos.y, dz = g.z - c.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        expect(dist).toBeGreaterThan(1e5); // beta g t^2 / 2 ~ 550 km for beta 0.01 after 2 days
        // Behind the comet (transverse direction h x r) and anti-sunward.
        expect(dx * tx + dy * ty + dz * tz).toBeLessThan(0);
        expect((dx * c.pos.x + dy * c.pos.y + dz * c.pos.z) / r).toBeGreaterThan(0);
        // In the orbital plane, with or without the sunward ejection speed.
        expect(Math.abs((dx * h.x + dy * h.y + dz * h.z) / hm) / dist).toBeLessThan(1e-6);
        const e = C.grainPosition(stateAt, b, tNow - age * DAY, tNow, 50);
        const ex = e.x - c.pos.x, ey = e.y - c.pos.y, ez = e.z - c.pos.z;
        expect(Math.abs((ex * h.x + ey * h.y + ez * h.z) / hm) / Math.hypot(ex, ey, ez)).toBeLessThan(1e-6);
      }
    }
    // Stronger radiation pressure pushes grains further.
    const d = (b: number) => {
      const g = C.grainPosition(stateAt, b, tNow - 10 * DAY, tNow);
      return Math.hypot(g.x - c.pos.x, g.y - c.pos.y, g.z - c.pos.z);
    };
    expect(d(0.5)).toBeGreaterThan(d(0.1));
    expect(d(0.1)).toBeGreaterThan(d(0.01));
  });

  it('samples the dust tail deterministically with sensible weights', () => {
    const a = C.sampleDustTail('cg67p', stateAt, tNow, { n: 500 });
    const b = C.sampleDustTail('cg67p', stateAt, tNow, { n: 500 });
    expect(a.length).toBe(500);
    for (let i = 0; i < a.length; i++) {
      expect(a[i].pos).toEqual(b[i].pos);
      expect(a[i].weight).toBe(b[i].weight);
      expect(a[i].weight).toBeGreaterThanOrEqual(0);
      expect(a[i].tRelease).toBeLessThanOrEqual(tNow);
    }
    // Small grains carry most of the light.
    const small = a.filter((g) => g.s < 1e-5).reduce((s, g) => s + g.weight, 0);
    const big = a.filter((g) => g.s > 1e-3).reduce((s, g) => s + g.weight, 0);
    expect(small).toBeGreaterThan(big);
    // Total cross-section ~ sum over sizes of areaRate x age span: same order as the bins say.
    const total = a.reduce((s, g) => s + g.weight, 0);
    const pr = C.production('cg67p', 1.25);
    const areaRate = C.dustBins('cg67p', pr).reduce((s, x) => s + x.areaRate, 0);
    within(total, areaRate * 60 * DAY, 3);
  });

  it('ion tail points within a few degrees of anti-sunward', () => {
    const c = stateAt(tNow);
    const pr = C.production('cg67p', Math.hypot(c.pos.x, c.pos.y, c.pos.z) / AU);
    const t = C.ionTail(c.pos, c.vel, pr);
    expect(t.aberrationDeg).toBeGreaterThan(1);
    expect(t.aberrationDeg).toBeLessThan(8);
    expect(Math.hypot(t.dir.x, t.dir.y, t.dir.z)).toBeCloseTo(1, 12);
    // tan α = v_perp / (v_wind - v_radial)
    const r = Math.hypot(c.pos.x, c.pos.y, c.pos.z);
    const vr = (c.vel.x * c.pos.x + c.vel.y * c.pos.y + c.vel.z * c.pos.z) / r;
    const vp = Math.sqrt(Math.hypot(c.vel.x, c.vel.y, c.vel.z) ** 2 - vr * vr);
    expect(t.aberrationDeg).toBeCloseTo((Math.atan2(vp, C.SOLAR_WIND - vr) * 180) / Math.PI, 6);
    // Tens of millions of km.
    expect(t.length).toBeGreaterThan(1e10);
    expect(t.length).toBeLessThan(1e11);
    expect(t.ionRate).toBeGreaterThan(0);
  });
});

describe('mass loss and brightness', () => {
  it('67P loses ~0.1% of its mass per orbit', () => {
    const { q, e } = C.orbitShape('cg67p', 8.9e8);
    const loss = C.massLossPerOrbit('cg67p', q, e);
    within(loss.fraction, 1e-3, 3);
    // Water ~6e9 kg in the 2015 apparition (Hansen et al. 2016).
    within(loss.water, 6e9, 2);
  });

  it("Halley's model brightness matches its total-magnitude law", () => {
    for (const r of [0.9, 1.5, 3]) {
      const m = C.modelMagnitude('halley', r, 1);
      expect(Math.abs(m - C.jplMagnitude('halley', r, 1)!), `r=${r}`).toBeLessThan(1.5);
    }
  });

  it('Hale-Bopp at perihelion is about magnitude -0.8', () => {
    expect(Math.abs(C.modelMagnitude('halebopp', 0.914, 1.315) - -0.8)).toBeLessThan(1.5);
  });

  it('jplMagnitude follows the law', () => {
    expect(C.jplMagnitude('halley', 1, 1)).toBeCloseTo(5.5, 9);
    expect(C.jplMagnitude('halley', 10, 10)).toBeCloseTo(5.5 + 5 + 8, 9);
  });
});

describe('determinism', () => {
  it('the same inputs give the same results', () => {
    const a = C.production('halley', 1.37), b = C.production('halley', 1.37);
    expect(a).toEqual(b);
    expect(C.productionExact('cg67p', 2.1)).toEqual(C.productionExact('cg67p', 2.1));
  });

  it('grain positions depend only on the times, not on how the clock got there', () => {
    const stateAt = (t: number) => C.cometState('halley', t);
    const t0 = -440575454 + 5 * DAY;
    const direct = C.grainPosition(stateAt, 0.2, t0, t0 + 20 * DAY, 100);
    let p = direct;
    for (let k = 0; k < 20; k++) p = C.grainPosition(stateAt, 0.2, t0, t0 + 20 * DAY, 100);
    expect(p).toEqual(direct);
  });
});
