import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { systemSites } from './worldground';
import { wellOf } from './well';
import { SMACK, smackFigures, sphereCollapse, waterCrush } from './smack';
import {
  STEP, WATER_WARP_MAX, advanceSmack, attitude, blow, hitDamage, neutralBallast, newSmack, noControls, pressureAt, smackReadout, wellWater,
  type SmackState, type WaterEnv,
} from './hydro';
import { vec3 } from './kepler';
import { qrotate } from './quat';
import { BAR } from './ocean';

const sites = systemSites({ defs: SOL });
const waterOf = (body: string): WaterEnv => {
  const s = sites.find((x) => x.body === body && x.kind === 'well')!;
  const d = SOL.find((x) => x.id === body)!;
  return wellWater(wellOf(s, d, d.ocean!, SOL), d);
};
const europa = waterOf('europa'), enceladus = waterOf('enceladus');
/** Clear water south of the shaft, away from the station. */
const open = (z: number) => vec3(0, -150, z);

describe('the smack from her parts (O2)', () => {
  it('spheres good for about 730 bar; she floats level and rights herself (BG over 0.3 m); about 350 t', () => {
    expect(sphereCollapse() / BAR).toBeGreaterThan(SMACK.collapseBar);
    const f = smackFigures();
    expect(f.BG).toBeGreaterThan(0.3);
    expect(f.BG).toBeLessThan(1);
    expect(Math.abs(f.cgX - f.cbX)).toBeLessThan(0.01);
    expect(f.keelKg).toBeGreaterThan(0);
    expect(f.dryKg / 1000).toBeGreaterThan(300);
    expect(f.dryKg / 1000).toBeLessThan(420);
    // Her displacement fits her fairing (32 m by 6.4 m, about three quarters full).
    expect(f.V0).toBeLessThan(0.75 * Math.PI * 3.2 ** 2 * 32);
  });

  it('can trim neutral under both ices with her tanks; neutral trim drifts with depth (water compresses more than she does)', () => {
    for (const env of [europa, enceladus]) {
      const s = newSmack(env, open(-100), 0);
      expect(s.ballast).toBeGreaterThan(0);
      expect(s.ballast).toBeLessThan(SMACK.ballastCap);
    }
    const shallow = newSmack(europa, open(-100), 0), deep = newSmack(europa, open(-15000), 0);
    // 15 km deeper under Europa: the water is 0.9% denser, she only about 0.45% smaller: a tonne or more to flood in.
    expect(deep.ballast - shallow.ballast).toBeGreaterThan(1000);
    expect(deep.ballast).toBeLessThan(SMACK.ballastCap);
  });

  it('trimmed neutral, she holds her depth for ten minutes on Europa and on Enceladus', () => {
    for (const env of [europa, enceladus]) {
      const s = newSmack(env, open(-200), 0);
      advanceSmack(env, s, noControls(), 600);
      expect(Math.abs(s.p.z + 200)).toBeLessThan(0.5);
      expect(s.hull).toBe(1);
    }
  });

  it('a tonne out of trim: she sinks several times faster on Europa than on Enceladus (the same trim, a hundredth of the weight)', () => {
    const sink = (env: WaterEnv) => {
      const s = newSmack(env, open(-300), 0);
      s.ballast += 1000;
      advanceSmack(env, s, noControls(), 120);
      return -s.p.z - 300;
    };
    const e = sink(europa), n = sink(enceladus);
    // 1 t is 1.3 kN on Europa (the plan's 13 kN was a slip), 0.11 kN on Enceladus; terminal speed goes as the square root.
    expect(e).toBeGreaterThan(5);
    expect(e / n).toBeGreaterThan(2.5);
  });

  it('rights herself from a 10 deg heel, slowly in weak gravity (a roll period several times longer on Enceladus)', () => {
    const firstUpright = (env: WaterEnv) => {
      const s = newSmack(env, open(-300), 0);
      s.q = attitude(0, 0, 10);
      for (let t = STEP; t < 400; t += STEP) {
        advanceSmack(env, s, noControls(), t);
        if (smackReadout(env, s).roll <= 0) return t;
      }
      return Infinity;
    };
    const e = firstUpright(europa), n = firstUpright(enceladus);
    expect(e).toBeLessThan(15);
    expect(n / e).toBeGreaterThan(2.5);
  });

  it('speeds: about 5 m/s at 40% throttle, 8 m/s at full', () => {
    const run = (thr: number) => {
      const s = newSmack(europa, open(-300), 0);
      const c = { ...noControls(), throttle: thr };
      advanceSmack(europa, s, c, 300);
      return s.v.x;
    };
    expect(run(0.4)).toBeGreaterThan(4.5);
    expect(run(0.4)).toBeLessThan(5.5);
    expect(run(1)).toBeGreaterThan(7.6);
    expect(run(1)).toBeLessThan(8.6);
  });

  it('steers with her rudder under way and with her thrusters when stopped; the planes pitch her', () => {
    const s = newSmack(europa, open(-300), 0);
    const c = { ...noControls(), throttle: 0.4 };
    advanceSmack(europa, s, c, 120);
    c.rudder = 1;
    advanceSmack(europa, s, c, 160);
    const h = smackReadout(europa, s).heading;
    expect(h).toBeGreaterThan(30); // to starboard: heading grows
    expect(h).toBeLessThan(180);
    // Stopped: the tunnel thrusters turn her on the spot.
    const t = newSmack(europa, open(-300), 0);
    advanceSmack(europa, t, { ...noControls(), rudder: 1 }, 60);
    expect(smackReadout(europa, t).heading).toBeGreaterThan(5);
    expect(Math.hypot(t.p.x, t.p.y + 150)).toBeLessThan(15); // (her stern's fins resist the turn more than her bow: she drifts a little)
    // Planes up under way: she climbs.
    const p = newSmack(europa, open(-300), 0);
    advanceSmack(europa, p, { ...noControls(), throttle: 0.4, planes: 0.5 }, 90);
    expect(p.p.z).toBeGreaterThan(-290);
  });

  it('the crush: a warning past 90% of her working rating, damage beyond it, lost at the collapse rating', () => {
    expect(waterCrush(460 * BAR).warn).toBe(true);
    expect(waterCrush(400 * BAR).warn).toBe(false);
    // 19 km under Europa's ice is about her working rating.
    expect(pressureAt(europa, -19000) / BAR).toBeGreaterThan(470);
    expect(pressureAt(europa, -19000) / BAR).toBeLessThan(520);
    const over = newSmack(europa, open(-25000), 0);
    advanceSmack(europa, over, noControls(), 60);
    expect(over.hull).toBeLessThan(1);
    expect(over.lost).toBeNull();
    const deep = newSmack(europa, open(-35000), 0);
    advanceSmack(europa, deep, noControls(), STEP);
    expect(deep.lost).toMatch(/crushed/);
    // Enceladus's whole ocean is well within her rating.
    expect(pressureAt(enceladus, enceladus.floorAt(0, 0)) / BAR).toBeLessThan(0.2 * SMACK.workingBar);
  });

  it('hitting the ice: 1 m/s harmless, 3 m/s a few %, full speed wrecks her', () => {
    expect(hitDamage(1)).toBe(0);
    expect(hitDamage(3)).toBeGreaterThan(0.02);
    expect(hitDamage(3)).toBeLessThan(0.08);
    expect(hitDamage(8)).toBeGreaterThan(1);
    const ram = (speed: number): SmackState => {
      // Nose straight up, 10 m under the ice (bow 13 m ahead of her centre), rising.
      const s = newSmack(europa, open(-30), 0);
      s.q = attitude(0, 90, 0);
      s.v.x = speed;
      advanceSmack(europa, s, noControls(), 10);
      return s;
    };
    expect(ram(0.8).hull).toBe(1);
    const a = ram(3);
    expect(1 - a.hull).toBeGreaterThan(0.01);
    expect(1 - a.hull).toBeLessThan(0.1);
    expect(a.lastHit!.part).toBe('bow');
    // Never through the ice.
    expect(a.p.z).toBeLessThan(0);
    expect(ram(8).lost).toMatch(/wrecked/);
  });

  it('settles gently onto the sea floor and stays on it; stays inside the shaft when pushed into its wall', () => {
    const env = enceladus;
    const f = env.floorAt(0, -150);
    const s = newSmack(env, open(f + 15), 0);
    s.ballast += 2000;
    advanceSmack(env, s, noControls(), 300);
    expect(s.p.z - f).toBeGreaterThan(2);
    expect(s.p.z - f).toBeLessThan(5);
    expect(s.hull).toBe(1);
    // In the shaft, nose up, pushed sideways into the wall by her tunnel thrusters.
    const t = newSmack(env, vec3(0, 0, 300), 0);
    t.q = attitude(0, 90, 0);
    advanceSmack(env, t, { ...noControls(), sway: 1 }, 120);
    expect(Math.hypot(t.p.x, t.p.y)).toBeLessThan(6 - 3);
    expect(t.hull).toBe(1);
  });

  it('the station is solid: modules, collars (throat open from below), catwalks, legs; she stops against a module', () => {
    const w = wellOf(sites.find((x) => x.body === 'europa' && x.kind === 'well')!, SOL.find((x) => x.id === 'europa')!, SOL.find((x) => x.id === 'europa')!.ocean!, SOL);
    const sp = w.station.spheres.map((p) => ({ x: p.east, y: p.north, z: w.shell - p.depth }));
    const col = w.station.collars.map((c) => ({ x: c.east, y: c.north, z: w.shell - c.depth }));
    const mid = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => vec3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    const m = mid(sp[0], sp[1]);
    expect(europa.free(m.x, m.y, m.z)).toBeLessThan(-2); // inside a module
    expect(europa.free(m.x, m.y - 3.6, m.z - 1.2)).toBeLessThan(0); // on the south walk
    const c = col[0];
    expect(europa.free(c.x, c.y, c.z + 4)).toBeLessThan(0); // the collar's trunk
    expect(europa.free(c.x + 2.4, c.y, c.z + 0.5)).toBeLessThan(0); // its flange
    expect(europa.free(c.x, c.y, c.z + 0.5)).toBeGreaterThan(0.3); // its throat, open from below
    expect(europa.free(c.x, c.y, c.z - 1)).toBeGreaterThan(0.9); // clear water under the mouth
    // Heading north at 1 m/s at the modules' depth, she stops against them, unharmed.
    const s = newSmack(europa, vec3(m.x, m.y - 28, m.z), 0);
    s.v.x = 1;
    advanceSmack(europa, s, noControls(), 40);
    // Her bow's collision sphere (12.2 m ahead of the hull's middle, 2.6 m) against the module, the walk under it.
    const f = smackFigures(), b = qrotate(s.q, vec3(12.2 - f.cgX, 0, -f.cgZ), vec3());
    expect(s.p.y + b.y).toBeLessThan(m.y);
    expect(europa.free(s.p.x + b.x, s.p.y + b.y, s.p.z + b.z) - 2.6).toBeGreaterThan(-0.1);
    expect(s.lastHit?.part).toBe('bow');
    expect(s.hull).toBe(1);
  });

  it('let go of her drop weights and she rises; light in the turning basin, she surfaces in the moon-pool hall and floats there', () => {
    const s = newSmack(europa, open(-300), 0);
    blow(s);
    expect(neutralBallast(europa, s)).toBeGreaterThan(s.ballast);
    advanceSmack(europa, s, noControls(), 120);
    expect(s.p.z).toBeGreaterThan(-290);
    const env = enceladus;
    const b = newSmack(env, vec3(0, 0, env.topZ - 15), 0);
    b.ballast = 0;
    advanceSmack(env, b, noControls(), 600);
    // Only her hard tanks: emptied, she is a few tonnes light, so she floats low, her fin and skirt out of the water.
    expect(b.p.z).toBeGreaterThan(env.topZ - 4.5);
    expect(b.p.z).toBeLessThan(env.topZ);
    expect(b.p.z + 3.4 + 3.2).toBeGreaterThan(env.topZ);
    expect(Math.abs(b.v.z) + Math.abs(b.v.x)).toBeLessThan(0.05);
    expect(pressureAt(env, b.p.z + 5) / BAR).toBeCloseTo(1, 6);
  });

  it(`the same dive at x1 and x${WATER_WARP_MAX}: whole steps on a fixed grid of home time`, () => {
    const run = (frame: number) => {
      const s = newSmack(europa, open(-100), 0.01);
      const c = { ...noControls(), throttle: 0.6, planes: -0.3, rudder: 0.4 };
      for (let t = 0.01; t < 200; t += frame) advanceSmack(europa, s, c, t);
      advanceSmack(europa, s, c, 200);
      return s;
    };
    const a = run(1 / 60), b = run(WATER_WARP_MAX / 60);
    expect(a.t).toBe(b.t);
    expect(a.p.x).toBe(b.p.x);
    expect(a.p.y).toBe(b.p.y);
    expect(a.p.z).toBe(b.p.z);
    expect(a.q).toEqual(b.q);
  });
});
