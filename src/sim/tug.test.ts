import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Elements } from './kepler';
import { qFromAxes } from './quat';
import { SOL } from './sol';
import {
  BoulderField, CLAMP, TUG, TUG_LAYOUT, boulderOmega, boulderState, clampCheck, deliver, deltaVAvailable,
  despin, destinationFor, ellipsoidInertia, generateBoulders, hazardCheck, makeBoulder, pairComX,
  pairPitchInertia, planDelivery, poleStation, propellantFor, propellantFromShip, rollTorque, teamPlan, thrustTrim,
  towAccel, towShipParams, tugMassModel, tugTeam, type Boulder,
} from './tug';

const AU = 1.495978707e11;
const DAY = 86400;
const T0 = 8.5e8;
const D = Math.PI / 180;

/** A near-Earth orbit typical of low-delta-v targets: a = 1.1 AU, e = 0.1, i = 2 deg. */
const NEAR: Elements = { a: 1.1 * AU, e: 0.1, i: 2 * D, lan: 40 * D, argp: 60 * D, M0: 1.0, epoch: 0 };

describe('boulder population', () => {
  const all = generateBoulders(7, 4000);

  it('is deterministic, and each boulder depends only on seed and index', () => {
    expect(generateBoulders(7, 300)).toEqual(all.slice(0, 300));
    expect(new Set(all.map((b) => b.id)).size).toBe(all.length);
    expect(generateBoulders(8, 5)[0]).not.toEqual(all[0]);
  });

  it('has sizes, masses, types and spins in sane ranges', () => {
    const ds = all.map((b) => b.diameter).sort((a, b) => a - b);
    expect(ds[0]).toBeGreaterThanOrEqual(3);
    expect(ds[ds.length - 1]).toBeLessThanOrEqual(60);
    const median = ds[ds.length >> 1];
    expect(median).toBeGreaterThan(3.3);
    expect(median).toBeLessThan(5); // many small...
    const big = ds.filter((d) => d > 30).length;
    expect(big).toBeGreaterThan(2);
    expect(big).toBeLessThan(80); // ...few large
    for (const b of all) {
      const v = (4 / 3) * Math.PI * b.axes.x * b.axes.y * b.axes.z;
      expect(b.mass).toBeCloseTo(b.density * v, -1);
      expect(b.axes.x).toBeGreaterThanOrEqual(b.axes.y);
      expect(b.axes.y).toBeGreaterThanOrEqual(b.axes.z);
      expect(b.density).toBeGreaterThan(1000);
      expect(b.density).toBeLessThan(6500);
      expect(b.spin.period).toBeGreaterThanOrEqual(30);
      expect(b.spin.period).toBeLessThanOrEqual(30 * 3600);
      const r = b.resources;
      expect(r.volatiles + r.silicates + r.ironNickel + r.platinumGroup).toBeCloseTo(b.mass / 1000, 3);
    }
    const share = (t: string) => all.filter((b) => b.type === t).length / all.length;
    expect(share('C')).toBeGreaterThan(0.25);
    expect(share('C')).toBeLessThan(0.5);
    expect(share('S')).toBeGreaterThan(0.4);
    expect(share('M')).toBeGreaterThan(0.05);
    expect(share('M')).toBeLessThan(0.15);
    const periods = all.map((b) => b.spin.period).sort((a, b) => a - b);
    const pm = periods[periods.length >> 1];
    expect(pm).toBeGreaterThan(5 * 60);
    expect(pm).toBeLessThan(2 * 3600);
    const tumbling = all.filter((b) => b.spin.tumbling).length / all.length;
    expect(tumbling).toBeGreaterThan(0.03);
    expect(tumbling).toBeLessThan(0.25);
    // Slow rotators tumble more often.
    const slowT = all.filter((b) => b.spin.period > 4 * 3600);
    expect(slowT.filter((b) => b.spin.tumbling).length / slowT.length).toBeGreaterThan(tumbling);
  });

  it('puts each orbit class where it belongs', () => {
    for (const b of all) {
      const { a, e } = b.elements, q = a * (1 - e) / AU, Q = a * (1 + e) / AU, aa = a / AU;
      if (b.orbit === 'aten') { expect(aa).toBeLessThan(1); expect(Q).toBeGreaterThan(0.983); }
      if (b.orbit === 'apollo') { expect(aa).toBeGreaterThanOrEqual(1); expect(q).toBeLessThan(1.017); }
      if (b.orbit === 'amor') { expect(q).toBeGreaterThan(1.0); expect(q).toBeLessThan(1.31); }
      if (b.orbit === 'arjuna') { expect(Math.abs(aa - 1)).toBeLessThan(0.05); expect(e).toBeLessThan(0.11); }
      if (b.orbit === 'belt') { expect(aa).toBeGreaterThan(2.0); expect(aa).toBeLessThan(3.4); }
      expect(e).toBeLessThan(1);
    }
  });

  it('gives each type its own riches', () => {
    const frac = (t: string, k: 'volatiles' | 'ironNickel' | 'platinumGroup') => {
      const bs = all.filter((b) => b.type === t);
      return bs.reduce((s, b) => s + b.resources[k], 0) / bs.reduce((s, b) => s + b.mass / 1000, 0);
    };
    expect(frac('C', 'volatiles')).toBeGreaterThan(0.1);
    expect(frac('S', 'volatiles')).toBeLessThan(0.01);
    expect(frac('M', 'ironNickel')).toBeGreaterThan(0.8);
    expect(frac('M', 'platinumGroup')).toBeGreaterThan(5 * frac('S', 'platinumGroup'));
  });

  it('finds the boulders near a point without placing them all', () => {
    const field = new BoulderField(all);
    const t = T0;
    const p = vec3();
    // Round a known boulder, and the same answer as checking every one.
    const b0 = all[123];
    boulderState(b0, t, p);
    const near = field.near(p, t, 0.05 * AU);
    expect(near[0].boulder.id).toBe(b0.id);
    expect(near[0].distance).toBeLessThan(1e-3);
    const brute = all.filter((b) => {
      const q = vec3();
      boulderState(b, t, q);
      return Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) <= 0.05 * AU;
    }).map((b) => b.id).sort();
    expect(near.map((n) => n.boulder.id).sort()).toEqual(brute);
    // A little later the cached snapshot is reused and still exact.
    boulderState(b0, t + 3 * DAY, p);
    expect(field.near(p, t + 3 * DAY, 1e6)[0].boulder.id).toBe(b0.id);
    expect(field.get(b0.id)).toBe(b0);
  });
});

describe('capture', () => {
  const rock = makeBoulder({ id: 'test-rock', type: 'S', diameter: 7, elements: NEAR, period: 600, axis: vec3(0, 0.6, 0.8) });

  it('allows a clamp only when the tug rolls with the rock at its pole', () => {
    const bPos = vec3(1e11, 2e10, 0), bVel = vec3(-5000, 28000, 100);
    const st = poleStation(rock, T0, bPos, bVel, 0.5);
    // Tug attitude: nose along st.nose; its origin sits the grapple's distance behind the grapple point.
    const nose = st.nose;
    const ref = Math.abs(nose.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0);
    const y0 = vec3(ref.y * nose.z - ref.z * nose.y, ref.z * nose.x - ref.x * nose.z, ref.x * nose.y - ref.y * nose.x);
    const ym = Math.hypot(y0.x, y0.y, y0.z);
    const y = vec3(y0.x / ym, y0.y / ym, y0.z / ym);
    const z = vec3(nose.y * y.z - nose.z * y.y, nose.z * y.x - nose.x * y.z, nose.x * y.y - nose.y * y.x);
    const q = qFromAxes(nose, y, z);
    const g = TUG_LAYOUT.grapple.x;
    const tugPos = vec3(st.grapplePos.x - nose.x * g, st.grapplePos.y - nose.y * g, st.grapplePos.z - nose.z * g);
    const ok = clampCheck(tugPos, st.grappleVel, q, vec3(st.rollRate, 0, 0), rock, T0, bPos, bVel);
    expect(ok.reason).toBe('');
    expect(ok.ok).toBe(true);
    expect(ok.gap).toBeCloseTo(0.5, 3);
    expect(ok.angle).toBeLessThan(1);
    // Not rolling with it: the pads would twist off.
    const still = clampCheck(tugPos, st.grappleVel, q, vec3(0, 0, 0), rock, T0, bPos, bVel);
    expect(still.ok).toBe(false);
    expect(still.rateMismatch).toBeCloseTo((2 * Math.PI) / 600, 6);
    // Too far out.
    const far = clampCheck(vec3(tugPos.x - nose.x * 5, tugPos.y - nose.y * 5, tugPos.z - nose.z * 5), st.grappleVel, q, vec3(st.rollRate, 0, 0), rock, T0, bPos, bVel);
    expect(far.ok).toBe(false);
    expect(far.gap).toBeCloseTo(5.5, 3);
    // Closing too fast.
    const fast = clampCheck(tugPos, vec3(st.grappleVel.x + nose.x * 0.3, st.grappleVel.y + nose.y * 0.3, st.grappleVel.z + nose.z * 0.3), q, vec3(st.rollRate, 0, 0), rock, T0, bPos, bVel);
    expect(fast.ok).toBe(false);
    expect(fast.speed).toBeGreaterThan(CLAMP.speed);
  });

  it('refuses rocks that spin or tumble too fast to match', () => {
    const spinner = makeBoulder({ id: 'fast', type: 'S', diameter: 5, elements: NEAR, period: 40 });
    expect(planDelivery(spinner, destinationFor(SOL, 'highdock'), T0).verdict).toBe('cannot-clamp');
    const tumbler = makeBoulder({ id: 'tumble', type: 'S', diameter: 5, elements: NEAR, period: 200, tumbling: true });
    expect(planDelivery(tumbler, destinationFor(SOL, 'highdock'), T0).verdict).toBe('cannot-clamp');
    // A tumbler's spin vector wanders; a principal-axis spinner's does not.
    const w1 = boulderOmega(tumbler, 0), w2 = boulderOmega(tumbler, 37);
    expect(Math.hypot(w1.x - w2.x, w1.y - w2.y, w1.z - w2.z)).toBeGreaterThan(1e-4);
    const s1 = boulderOmega(rock, 0), s2 = boulderOmega(rock, 37);
    expect(Math.hypot(s1.x - s2.x, s1.y - s2.y, s1.z - s2.z)).toBeLessThan(1e-12);
  });
});

describe('despin', () => {
  it('costs impulse in proportion to the spin', () => {
    const slow = makeBoulder({ id: 'a', type: 'S', diameter: 20, elements: NEAR, period: 1200 });
    const fast = makeBoulder({ id: 'a', type: 'S', diameter: 20, elements: NEAR, period: 600 });
    const s = despin(slow), f = despin(fast);
    expect(f.impulse / s.impulse).toBeCloseTo(2, 9);
    expect(f.matchImpulse / s.matchImpulse).toBeCloseTo(2, 9);
    expect(f.time / s.time).toBeCloseTo(2, 9);
    expect(f.propellant / s.propellant).toBeCloseTo(2, 9);
  });

  it('matches a hand calculation', () => {
    // A 500 t rock, semi-axes 4 x 4 x 3 m, turning once in 10 minutes.
    //   I_rock = m (a^2 + b^2) / 5 = 5e5 x 32 / 5 = 3.2e6 kg m^2
    //   w = 2 pi / 600 = 0.0104720 rad/s
    // The tug, full tanks, rolling with it: I_tug,roll from its parts list (~4.7e6 kg m^2,
    // as much as the rock: a small tug's own spin is a real share of the cost).
    // Roll lever: four bow quads at 5.0 m, four stern at 4.0 m: mean 4.5 m;
    // torque 10 kN x (4 x 5.0 + 4 x 4.0) = 3.6e5 N m, capped at the clamp's 2e5 N m.
    //   L = (3.2e6 + I_tug) w = ~8.2e4 N m s;  time = L / 2e5 = ~0.41 s;
    //   impulse = L / 4.5 = ~1.8e4 N s;  plus the tug's spin-up I_tug w / 4.5 = ~1.1e4 N s;
    //   propellant = (1.8e4 + 1.1e4) / 4000 = ~7 kg of water.
    const rock = makeBoulder({ id: 'hand', type: 'S', diameter: 2 * Math.cbrt(48), ratios: [1, 0.75], density: 5e5 / ((4 / 3) * Math.PI * 48), elements: NEAR, period: 600 });
    expect(rock.mass).toBeCloseTo(5e5, 0);
    expect(rock.axes.x).toBeCloseTo(4, 9);
    expect(rock.axes.z).toBeCloseTo(3, 9);
    expect(ellipsoidInertia(rock.mass, rock.axes).z).toBeCloseTo(3.2e6, 0);
    const Itug = tugMassModel(TUG.propellantMass).roll;
    expect(Itug).toBeGreaterThan(4e6);
    expect(Itug).toBeLessThan(5.5e6);
    const w = (2 * Math.PI) / 600;
    const L = (3.2e6 + Itug) * w;
    const lever = (4 * Math.hypot(3.54, 3.54) + 4 * Math.hypot(2.83, 2.83)) / 8;
    expect(lever).toBeCloseTo(4.5, 2);
    expect(rollTorque()).toBeCloseTo(10e3 * 8 * lever, 0);
    const r = despin(rock);
    expect(r.angularMomentum).toBeCloseTo(L, 3);
    expect(r.torque).toBe(2e5);
    expect(r.time).toBeCloseTo(L / 2e5, 6);
    expect(r.impulse).toBeCloseTo(L / lever, 3);
    expect(r.propellant).toBeCloseTo((L / lever + (Itug * w) / lever) / 4000, 3);
    expect(r.time).toBeGreaterThan(0.35);
    expect(r.time).toBeLessThan(0.5);
    expect(r.propellant).toBeGreaterThan(5);
    expect(r.propellant).toBeLessThan(10);
  });

  it('charges a tumbler half as much again', () => {
    const plain = makeBoulder({ id: 'p', type: 'C', diameter: 15, elements: NEAR, period: 3600 });
    const tumbling = makeBoulder({ id: 'p', type: 'C', diameter: 15, elements: NEAR, period: 3600, tumbling: true });
    const a = despin(plain), b = despin(tumbling);
    expect(b.penalty).toBe(CLAMP.tumblePenalty);
    expect(b.impulse).toBeGreaterThan(a.impulse * 1.5);
  });
});

describe('towing', () => {
  const { dryMass: DRY, propellantMass: PROP, thrust: F } = TUG;

  it('is a small boat', () => {
    expect(TUG_LAYOUT.length).toBeGreaterThan(35);
    expect(TUG_LAYOUT.length).toBeLessThan(45);
    expect(DRY).toBeGreaterThanOrEqual(100e3);
    expect(DRY).toBeLessThanOrEqual(250e3);
    expect(tugMassModel(0).mass).toBeCloseTo(DRY, 3); // the parts list adds up
  });

  it('accelerates the pair at thrust over total mass', () => {
    expect(towAccel(5e5)).toBeCloseTo(F / (DRY + PROP + 5e5), 9);
    expect(towAccel(3e8)).toBeCloseTo(F / (DRY + PROP + 3e8), 9);
    expect(towAccel(0)).toBeCloseTo(F / (DRY + PROP), 9);
    expect(towAccel(0, 0)).toBe(TUG.maxAccel); // alone and light it throttles to 1 g
  });

  it('obeys the rocket equation', () => {
    const rock = 5e5, dv = 5000;
    const used = propellantFor(dv, rock);
    // m0 / m1 = exp(dv / ve)
    const m0 = DRY + PROP + rock;
    expect(m0 / (m0 - used)).toBeCloseTo(Math.exp(dv / 120e3), 12);
    expect(deltaVAvailable(rock, PROP - used) + dv).toBeCloseTo(deltaVAvailable(rock), 6);
    // Ship settings round-trip the propellant aboard.
    const p = towShipParams(rock, PROP / 2);
    expect(propellantFromShip(p.dvCapacity, p.dvSpent, rock)).toBeCloseTo(PROP / 2, 0);
    expect(p.accel).toBeCloseTo(F / (DRY + PROP / 2 + rock), 9);
    expect(towShipParams(0, 0).accel).toBe(TUG.maxAccel);
  });

  it('adds up a team of tugs', () => {
    const t3 = tugTeam(3);
    expect(t3.count).toBe(3);
    expect(t3.dryMass).toBe(3 * DRY);
    expect(t3.propellantMass).toBe(3 * PROP);
    expect(t3.thrust).toBe(3 * F);
    expect(t3.exhaustVelocity).toBe(TUG.exhaustVelocity);
    expect(tugTeam(2, tugTeam(2)).count).toBe(4);
    // Three tugs push a heavy rock three times as hard.
    expect(towAccel(1e7, t3.propellantMass, t3) / towAccel(1e7)).toBeCloseTo(3 * (DRY + PROP + 1e7) / (3 * (DRY + PROP) + 1e7), 9);
  });

  it('turns when the thrust line misses the centre of mass', () => {
    const rock = makeBoulder({ id: 'off', type: 'S', diameter: 10, elements: NEAR });
    const offset = 2; // rock's centre 2 m off the tug's axis
    const tr = thrustTrim(rock.mass, offset, TUG.propellantMass, TUG, rock);
    const M = tugMassModel(TUG.propellantMass).mass + rock.mass;
    // Torque from first principles: r x F about the pair's centre of mass, engine on the axis.
    const yc = (rock.mass * offset) / M;
    const xc = pairComX(rock.mass, TUG.propellantMass, TUG, rock);
    const r = vec3(TUG_LAYOUT.engine.x - xc, -yc, 0), F = vec3(TUG.thrust, 0, 0);
    const tauZ = r.x * F.y - r.y * F.x;
    expect(tr.torque).toBeCloseTo(tauZ, 3);
    const I = pairPitchInertia(rock.mass, TUG.propellantMass, TUG, rock);
    expect(tr.angularAccel).toBeCloseTo(tauZ / I, 12);
    // Integrate the turn for 60 s and compare.
    let w = 0, th = 0;
    for (let k = 0; k < 6000; k++) { th += (w + tr.angularAccel * 0.005) * 0.01; w += tr.angularAccel * 0.01; }
    expect(th).toBeCloseTo(tr.turnAfter(60), 6);
    // The trim angle puts the thrust line through the centre of mass.
    expect(Math.tan(tr.gimbal) * (xc - TUG_LAYOUT.engine.x)).toBeCloseTo(yc, 9);
    expect(tr.withinGimbal).toBe(true);
    // No offset, no turn.
    expect(thrustTrim(rock.mass, 0).torque).toBe(0);
  });
});

describe('planning', () => {
  const highdock = destinationFor(SOL, 'highdock');
  const tranquil = destinationFor(SOL, 'tranquil');

  it('builds destinations down the chain of bodies', () => {
    expect(highdock.planet.id).toBe('earth');
    expect(highdock.chain.map((c) => c.bodyId)).toEqual(['earth']);
    expect(tranquil.chain.map((c) => c.bodyId)).toEqual(['earth', 'moon']);
    expect(Math.abs(tranquil.chain[0].r - 384750e3)).toBeLessThan(1e6); // the Moon's mean a now gives the sidereal month under GM(Earth + Moon): 384,748 km
  });

  it('can bring home a 7 m rock but not a 60 m one', () => {
    const small = makeBoulder({ id: 'small', type: 'S', diameter: 7, elements: NEAR, period: 900 });
    expect(small.mass / 1000).toBeGreaterThan(450);
    expect(small.mass / 1000).toBeLessThan(550);
    const p = planDelivery(small, highdock, T0);
    expect(p.verdict).toBe('feasible');
    expect(p.feasible).toBe(true);
    expect(p.dvTotal).toBeGreaterThan(3000); // capture into High Dock's low orbit alone is ~3 km/s
    expect(p.dvTotal).toBeLessThan(15000);
    expect(p.propellant).toBeLessThan(TUG.propellantMass);
    expect(p.tripTime).toBeLessThan(4 * 365 * DAY);

    const big = makeBoulder({ id: 'big', type: 'S', diameter: 60, elements: NEAR, period: 3600 });
    const q = planDelivery(big, highdock, T0);
    expect(q.feasible).toBe(false);
    expect(q.verdict).toBe('needs-more-propellant');
    expect(q.tugLoads).toBeGreaterThan(10);
    // Towing so slowly, the capture cannot use a quick burn low down: the low-thrust penalty shows.
    expect(q.dvTotal).toBeGreaterThan(q.dvImpulsive * 1.2);
  });

  it('needs a team for a big rock, and none can bring a 60 m one', () => {
    const mid = makeBoulder({ id: 'mid', type: 'S', diameter: 22, elements: NEAR, period: 1800 });
    expect(planDelivery(mid, tranquil, T0).feasible).toBe(false);
    const team = teamPlan(mid, tranquil, T0);
    expect(team.feasible).toBe(true);
    expect(team.tugs).toBeGreaterThan(1);
    expect(team.tugsNeeded).toBe(team.tugs);
    // One fewer is not enough.
    const fewer = planDelivery(mid, tranquil, T0, { tug: tugTeam(team.tugs - 1) });
    expect(fewer.feasible).toBe(false);
    const big = makeBoulder({ id: 'big', type: 'S', diameter: 60, elements: NEAR, period: 3600 });
    const t60 = teamPlan(big, highdock, T0);
    expect(t60.feasible).toBe(false);
    expect(t60.tugsNeeded).toBeGreaterThan(12);
  });

  it('finds the largest rock one tug can bring in', () => {
    // Stony rocks on the same easy near-Earth orbit, delivered to each station.
    const largest = (dest: typeof highdock) => {
      let lo = 3, hi = 60;
      while (hi - lo > 0.25) {
        const d = (lo + hi) / 2;
        const ok = planDelivery(makeBoulder({ id: 'L', type: 'S', diameter: d, elements: NEAR, period: 1800 }), dest, T0).feasible;
        if (ok) lo = d; else hi = d;
      }
      return lo;
    };
    const hd = largest(highdock), tq = largest(tranquil);
    const t = (d: number) => Math.round(makeBoulder({ id: 'L', type: 'S', diameter: d, elements: NEAR }).mass / 1000);
    console.log(`\nLargest stony rock one tug can deliver from a = 1.1 AU, e = 0.1, i = 2 deg: High Dock ${hd.toFixed(1)} m (${t(hd)} t), Port Tranquil ${tq.toFixed(1)} m (${t(tq)} t)`);
    expect(hd).toBeGreaterThan(8);
    expect(hd).toBeLessThan(16);
    expect(tq).toBeGreaterThan(hd);
    expect(tq).toBeLessThan(20);
  });

  it('reports what a delivery yields', () => {
    const b = makeBoulder({ id: 'yield', type: 'C', diameter: 10, elements: NEAR });
    const d = deliver(b, 'highdock');
    expect(d.stationId).toBe('highdock');
    expect(d.mass).toBeCloseTo(b.mass / 1000, 9);
    expect(d.resources.volatiles / d.mass).toBeCloseTo(0.15, 5);
  });

  it('logs ten sample boulders for judging playability', () => {
    const all = generateBoulders(1, 4000);
    // Ten spread across sizes and orbit families, deterministic.
    const pickOne = (f: (b: Boulder) => boolean) => all.find(f)!;
    const sample = [
      pickOne((b) => b.orbit === 'arjuna' && b.diameter < 5),
      pickOne((b) => b.orbit === 'arjuna' && b.diameter > 6 && b.diameter < 12),
      pickOne((b) => b.orbit === 'apollo' && b.type === 'C' && b.diameter < 5),
      pickOne((b) => b.orbit === 'apollo' && b.type === 'M' && b.diameter > 5 && b.diameter < 15),
      pickOne((b) => b.orbit === 'aten' && b.diameter > 4),
      pickOne((b) => b.orbit === 'amor' && b.diameter > 10 && b.diameter < 25),
      pickOne((b) => b.orbit === 'amor' && b.spin.tumbling),
      pickOne((b) => b.orbit !== 'belt' && b.diameter > 30),
      pickOne((b) => b.orbit === 'belt' && b.type === 'C' && b.diameter < 8),
      pickOne((b) => b.orbit === 'belt' && b.type === 'M' && b.diameter > 8),
    ];
    const rows = sample.map((b) => {
      const p = planDelivery(b, highdock, T0);
      const l = planDelivery(b, tranquil, T0);
      const team = p.feasible ? null : teamPlan(b, highdock, T0);
      const tugs = p.feasible ? 1 : team!.tugsNeeded;
      return {
        id: b.id, orbit: b.orbit, type: b.type,
        'a AU': +(b.elements.a / AU).toFixed(2), e: +b.elements.e.toFixed(2), 'i deg': +(b.elements.i / D).toFixed(1),
        'D m': +b.diameter.toFixed(1), 't': Math.round(b.mass / 1000),
        spin: b.spin.period < 3600 ? `${(b.spin.period / 60).toFixed(1)} min` : `${(b.spin.period / 3600).toFixed(1)} h`,
        tumble: b.spin.tumbling ? 'yes' : '',
        'dv HighDock km/s': Number.isFinite(p.dvTotal) ? +(p.dvTotal / 1000).toFixed(2) : '-',
        'prop t': Number.isFinite(p.propellant) ? Math.round(p.propellant / 1000) : '-',
        'trip d': Number.isFinite(p.tripTime) ? Math.round(p.tripTime / DAY) : '-',
        verdict: p.verdict + (p.tugLoads > 1 && Number.isFinite(p.tugLoads) ? ` (${p.tugLoads} loads)` : ''),
        'tugs': Number.isFinite(tugs) ? (tugs > 12 ? `>12 (~${tugs})` : tugs) : '-',
        'team trip d': team?.feasible ? Math.round(team.tripTime / DAY) : '',
        'dv Tranquil km/s': Number.isFinite(l.dvTotal) ? +(l.dvTotal / 1000).toFixed(2) : '-',
        'Tranquil 1 tug': l.feasible ? 'yes' : 'no',
        'water t': Math.round(b.resources.volatiles), 'PGM kg': +(b.resources.platinumGroup * 1000).toFixed(1),
      };
    });
    console.log('\nTen sample boulders (seed 1), tug full, from', new Date((T0 + 946728000) * 1000).toISOString().slice(0, 10));
    console.table(rows);
    expect(rows.length).toBe(10);
  });
});

describe('hazard', () => {
  const earthMu = 3.986004418e14;
  const dock = SOL.find((d) => d.id === 'highdock')!;
  const earth = { id: 'earth', mu: earthMu, radius: 6.371e6 };
  const station = { id: 'highdock', elements: dock.elements!, mu: earthMu, radius: 2400, clearance: 50e3 };

  it('sees a boulder on course through the station', () => {
    // Put the boulder on an orbit through the point where the station will be at tc, crossing its path.
    const tc = T0 + 5000;
    const r = vec3(), v = vec3();
    stateAt(dock.elements!, earthMu, tc, r, v);
    const rm = Math.hypot(r.x, r.y, r.z);
    v.x += (r.x / rm) * 300; v.y += (r.y / rm) * 300; v.z += (r.z / rm) * 300 + 200;
    const el = elementsFromState(r, v, earthMu, tc);
    const hz = hazardCheck(el, earth, [station], T0, 2 * 3600);
    const h = hz.find((x) => x.id === 'highdock')!;
    expect(h).toBeDefined();
    expect(h.kind).toBe('impact'); // passes right through it
    expect(h.t).toBeLessThan(tc);
    expect(h.t).toBeGreaterThan(tc - 400);
    expect(h.distance).toBeLessThan(2400);
  });

  it('sees a boulder about to strike the planet, and lets a safe one be', () => {
    // From 20,000 km out, falling almost straight in.
    const el = elementsFromState(vec3(2e7, 0, 0), vec3(-3000, 500, 0), earthMu, T0);
    const hz = hazardCheck(el, earth, [station], T0, DAY);
    expect(hz.some((h) => h.kind === 'impact' && h.id === 'earth')).toBe(true);
    // A circular orbit at 30,000 km: nothing to fear.
    const safe: Elements = { a: 3e7, e: 0.001, i: 0.3, lan: 0, argp: 0, M0: 0, epoch: T0 };
    expect(hazardCheck(safe, earth, [station], T0, 10 * DAY)).toEqual([]);
  });
});
