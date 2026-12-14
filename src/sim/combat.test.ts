// Stage P2 (docs/privateer.md section 4): weapons with real physics.
import { describe, expect, it } from 'vitest';
import {
  aimLead, C_LIGHT, cutRate, droneDv, Fight, intensityOver, jinkMiss, LASER, laserCutRange, laserIntensity, laserKillTime, laserStray,
  pdKillTime, presentedSize, slugHitOdds, slugIntercept, spotDiameter, TICK, type CombatTarget, type HeatPort, type StateFn,
} from './combat';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { hullOf, layoutForHull, soundParts, SUBSYSTEMS, type SubId } from './damage';
import { NPC_CLASSES } from './npcclass';
import { stepHeat, heatAllows } from './heat';
import { makeHulk, hulkState } from './hulk';
import type { Body } from './system';

const MU = 3.986004418e14, R0 = 6.771e6;

/** A ship on a circular orbit round Earth, `ahead` m further along than the shooter (pure in t). */
function orbiter(ahead: number, dz = 0): StateFn {
  const v = Math.sqrt(MU / R0);
  const el = elementsFromState(vec3(R0, 0, dz), vec3(0, v, 0), MU, 0);
  return (t, p, q) => stateAt(el, MU, t + ahead / v, p, q);
}
const shooterState = orbiter(0);
const gravity = (p: Vec3, out: Vec3) => {
  const d = Math.hypot(p.x, p.y, p.z), k = -MU / (d * d * d);
  out.x = k * p.x; out.y = k * p.y; out.z = k * p.z;
  return out;
};

/** A heat store stepped exactly at the weapons' ticks (heat.ts stepHeat), radiators rejecting `reject` W. */
function heatPort(capacity: number, reject: number): HeatPort & { H: number; t: number } {
  const port = {
    H: 0, t: 0,
    bring(t: number) { if (t > port.t) { port.H = stepHeat(port.H, { drive: 0, other: 0, reject, capacity }, t - port.t).H; port.t = t; } },
    allows(t: number) { port.bring(t); return heatAllows('weapon', port.H, capacity); },
    add(J: number, t: number) { port.bring(t); port.H = Math.min(capacity, port.H + J); },
  };
  return port;
}

function brigTarget(id: string, state: StateFn, jink = 0, pd = 0): CombatTarget {
  const b = NPC_CLASSES.brig;
  return { id, name: id, state, parts: soundParts(), layout: layoutForHull(b.length, b.nose), length: b.length, size: presentedSize(b.length), jink: () => jink, pd };
}

const ARMED = { spinal1: 'coilgun', turret1: 'laser', turret2: 'laser', pd1: 'pd', drone1: 'drone', drone2: 'drone' };

describe('lasers', () => {
  it('spot size from diffraction matches the plan (2.44 lambda R / D)', () => {
    expect(spotDiameter(100e3, 2)).toBeCloseTo(0.129, 3);
    expect(spotDiameter(100e3, 4)).toBeCloseTo(0.0647, 3);
    expect(spotDiameter(1000e3, 2)).toBeCloseTo(1.29, 2);
    expect(spotDiameter(10_000e3, 4)).toBeCloseTo(6.47, 2);
    // 10 MW in the 4 m mirror's spot: 3,000 MW/m^2 at 100 km, 30 at 1,000 km, 0.3 at 10,000 km.
    expect(intensityOver(10e6, spotDiameter(100e3, 4)) / 1e6).toBeCloseTo(3040, -2);
    expect(intensityOver(10e6, spotDiameter(1000e3, 4)) / 1e6).toBeCloseTo(30.4, 0);
    expect(intensityOver(10e6, spotDiameter(10_000e3, 4)) / 1e6).toBeCloseTo(0.304, 2);
    // and cuts aluminium at 87 mm/s there, 0.9 mm/s at 1,000 km.
    expect(cutRate(intensityOver(10e6, spotDiameter(100e3, 4))) * 1000).toBeCloseTo(87, 0);
    expect(cutRate(intensityOver(10e6, spotDiameter(1000e3, 4))) * 1000).toBeCloseTo(0.87, 1);
  });

  it('intensity falls as the inverse square of range, and cutting stops at about 2,900 km', () => {
    const a = laserIntensity(200e3), b = laserIntensity(400e3);
    expect(a / b).toBeCloseTo(4, 1);
    const cut = laserCutRange();
    expect(cut).toBeGreaterThan(2_000e3);
    expect(cut).toBeLessThan(3_500e3);
    expect(laserKillTime('radiators', 5_000e3)).toBe(Infinity);
  });

  it('cuts a radiator array away in seconds close in, a minute and a half at 1,000 km', () => {
    const k10 = laserKillTime('radiators', 10e3), k100 = laserKillTime('radiators', 100e3), k1000 = laserKillTime('radiators', 1000e3);
    expect(k10).toBeGreaterThan(11);
    expect(k10).toBeLessThan(14);
    expect(k100).toBeLessThan(14);
    expect(k1000).toBeGreaterThan(60);
    expect(k1000).toBeLessThan(120);
    // A drive's shadow shield takes far longer.
    expect(laserKillTime('drive', 1000e3)).toBeGreaterThan(10 * k1000);
  });

  it('aims at where she will be: light-time there and back', () => {
    const from = vec3(0, 0, 0);
    const R = 2.1e8;
    // Seen now, coasting at 3 km/s across the line of sight.
    const seen = { pos: vec3(R, 0, 0), vel: vec3(0, 3000, 0) };
    const { aim, lightTime } = aimLead(seen, from);
    expect(lightTime).toBeCloseTo(R / C_LIGHT, 3);
    // She moves 2R/c x 3 km/s = 4.2 km while the light goes out and back.
    expect(aim.y).toBeCloseTo((2 * R / C_LIGHT) * 3000, 0);
    // A ship jinking at 1 g strays about 10 m at 210,000 km (the plan's figure).
    expect(laserStray(R, 9.81)).toBeGreaterThan(9);
    expect(laserStray(R, 9.81)).toBeLessThan(11);
    // Inside the beam's reach it is nothing.
    expect(laserStray(LASER.range, 9.81)).toBeLessThan(0.05);
  });
});

describe('coilgun slugs', () => {
  it('a jinking target strays 0.5 a T^2: the plan\'s table', () => {
    expect(jinkMiss(9.81, 1.75)).toBeCloseTo(15, 0);
    expect(jinkMiss(9.81, 200) / 1e3).toBeCloseTo(196, 0);
    // Flight times at 5 km/s: 100 km in 20 s, 1,000 km in 200 s.
    expect(slugIntercept(vec3(100e3, 0, 0), vec3(), vec3())).toBeCloseTo(20, 6);
    expect(slugIntercept(vec3(1000e3, 0, 0), vec3(), vec3())).toBeCloseTo(200, 6);
    // She runs at 6 km/s: the slug never catches her.
    expect(slugIntercept(vec3(100e3, 0, 0), vec3(6000, 0, 0), vec3())).toBeNull();
  });

  it('hit odds against jink: sure inside about 9 km at 1 g, hopeless at 100 km; sure against a hulk', () => {
    const s = 15;
    expect(slugHitOdds(8e3, 8e3 / 5000, 9.81, s)).toBe(1);
    expect(slugHitOdds(20e3, 4, 9.81, s)).toBeLessThan(0.25);
    expect(slugHitOdds(100e3, 20, 9.81, s)).toBeLessThan(1e-4);
    expect(slugHitOdds(1000e3, 200, 9.81, s)).toBeLessThan(1e-8);
    expect(slugHitOdds(100e3, 20, 0, s)).toBe(1);
    // The gun's own dispersion counts at long range even against a hulk.
    expect(slugHitOdds(2000e3, 400, 0, 4)).toBeLessThan(1);
  });
});

describe('drones and point defence', () => {
  it('a drone has 9.2 km/s on hydrogen; point defence kills one in about a second at 100 km, two at 500', () => {
    expect(droneDv()).toBeCloseTo(9163, -1);
    expect(pdKillTime(100e3)).toBeLessThan(1.2);
    expect(pdKillTime(500e3)).toBeGreaterThan(1.5);
    expect(pdKillTime(500e3)).toBeLessThan(3);
  });

  it('pursues and strikes a coasting ship; her point defence shoots it down', () => {
    for (const pd of [0, 4]) {
      const f = new Fight({ t: 0, seed: 3, shooter: { state: shooterState, heat: heatPort(1e12, 1e9), arms: ARMED }, gravity });
      const tg = brigTarget('t', orbiter(300e3, 2000), 0, pd);
      f.add(tg);
      f.target = 't';
      f.aim = 'drive';
      f.launch(0);
      f.advance(1200);
      const d = f.drones[0] ?? null;
      if (pd === 0) {
        expect(f.stats.droneHits).toBe(1);
        expect(tg.parts.drive).toBeLessThan(0.7);
      } else {
        expect(f.stats.dronesKilled).toBe(1);
        expect(f.stats.droneHits).toBe(0);
        expect(hullOf(tg.parts)).toBe(1);
      }
      void d;
    }
  });

  it('her drone at the player is met by the player\'s point defence', () => {
    const f = new Fight({ t: 0, seed: 5, shooter: { state: shooterState, heat: heatPort(1e12, 1e9), arms: { pd1: 'pd', pd2: 'pd', pd3: 'pd', pd4: 'pd' }, size: 15 }, gravity });
    const tg = brigTarget('t', orbiter(300e3));
    f.add(tg);
    f.launchAt(tg, 0);
    f.advance(600);
    expect(f.stats.dronesKilled).toBe(1);
    expect(f.stats.heatJ).toBeGreaterThan(0);
  });
});

describe('the fight', () => {
  it('fires only while the heat store has room', () => {
    // A small store and folded radiators: the lasers fill it, then stand.
    const heat = heatPort(2e9, 1e6);
    const f = new Fight({ t: 0, seed: 1, shooter: { state: shooterState, heat, arms: { turret1: 'laser', turret2: 'laser' } }, gravity });
    f.add(brigTarget('h', orbiter(1000e3)));
    f.target = 'h';
    f.aim = 'drive'; // (a part the beams take minutes over: once the aimed part is gone the automatic cease-fire stops the guns)
    f.firing.laser = true;
    f.advance(300);
    // 40 MW: 95% of 2 GJ in about 48 s; then a few ticks at a time as the radiators drain it.
    expect(f.stats.laserSeconds).toBeLessThan(60);
    expect(f.stats.held).toBeGreaterThan(200);
    expect(heat.H / 2e9).toBeGreaterThan(0.9);
  });

  it('lands mostly on the part chosen; the structure takes its share', () => {
    const f = new Fight({ t: 0, seed: 9, shooter: { state: shooterState, heat: heatPort(1e12, 1e9), arms: ARMED }, gravity });
    const tg = brigTarget('h', orbiter(100e3));
    f.add(tg);
    f.target = 'h';
    f.aim = 'radiators';
    f.firing.laser = true;
    f.advance(8);
    const lost = (p: SubId) => 1 - tg.parts[p];
    expect(lost('radiators')).toBeGreaterThan(0.5);
    for (const p of SUBSYSTEMS) if (p !== 'radiators' && p !== 'structure') expect(lost(p)).toBe(0);
    expect(lost('structure')).toBeGreaterThan(0);
    // Slugs on a hulk at 20 km: they hit, mostly the drive.
    const g = new Fight({ t: 0, seed: 4, shooter: { state: shooterState, heat: heatPort(1e12, 1e9), arms: ARMED }, gravity });
    const h2 = brigTarget('h2', orbiter(20e3));
    g.add(h2);
    g.target = 'h2';
    g.aim = 'drive';
    g.firing.coilgun = true;
    g.advance(60);
    expect(g.stats.slugsFired).toBe(6);
    expect(g.stats.slugHits).toBeGreaterThanOrEqual(5);
    expect(1 - h2.parts.drive).toBeGreaterThan(1 - h2.parts.tanks);
  });

  it('comes out the same at any frame step', () => {
    const run = (dts: number[]) => {
      const heat = heatPort(5e10, 2e7);
      const f = new Fight({ t: 1000, seed: 42, shooter: { state: shooterState, heat, arms: ARMED }, gravity });
      const tg = brigTarget('h', orbiter(60e3, 500), 0.5);
      f.add(tg);
      f.target = 'h';
      f.aim = 'radiators';
      f.auto = true;
      f.autoMin = 0.0;
      let t = 1000, i = 0;
      f.launch(1000);
      while (t < 1300) { t = Math.min(1300, t + dts[i++ % dts.length]); f.advance(t); }
      return { parts: { ...tg.parts }, stats: { ...f.stats }, H: heat.H, k: f.k, drones: f.drones.map((d) => d.result) };
    };
    const a = run([1 / 60]);
    const b = run([7.3, 0.01, 31, 2]);
    const c = run([300]);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(a.stats.laserSeconds).toBeGreaterThan(0);
    expect(a.stats.slugsFired).toBeGreaterThan(0);
  });
});

describe('the hulk', () => {
  it('lies ahead on the player\'s orbit and takes damage', () => {
    const earth = { def: { id: 'earth', mu: MU }, pos: vec3(), vel: vec3() } as unknown as Body;
    const r = vec3(R0, 0, 0), v = vec3(0, Math.sqrt(MU / R0), 0);
    const h = makeHulk(1, earth, r, v, 0, 50e3);
    const s = hulkState(h, 0);
    expect(Math.hypot(s.r.x - r.x, s.r.y - r.y, s.r.z - r.z) / 1e3).toBeCloseTo(50, 0);
    // Still ahead an hour on: the same orbit.
    const s1 = hulkState(h, 3600), p1 = vec3(), v1 = vec3();
    shooterState(3600, p1, v1);
    expect(Math.hypot(s1.r.x - p1.x, s1.r.y - p1.y, s1.r.z - p1.z) / 1e3).toBeCloseTo(50, 0);
    const f = new Fight({ t: 0, seed: 2, shooter: { state: shooterState, heat: heatPort(1e12, 1e9), arms: ARMED }, gravity });
    f.add({ id: h.id, name: h.name, state: (t, p, q) => { hulkState(h, t, p, q); }, parts: h.parts, layout: h.layout, length: h.length, size: presentedSize(h.length), jink: () => 0, pd: 0 });
    f.target = h.id;
    f.firing.laser = true;
    f.advance(30);
    expect(h.parts.radiators).toBe(0);
    expect(hullOf(h.parts)).toBeLessThan(1);
    expect(TICK).toBe(0.25);
  });
});
