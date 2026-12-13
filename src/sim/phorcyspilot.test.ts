import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { systemSites } from './worldground';
import { rideTime, wellOf, type Well } from './well';
import { HULL_POINTS, attitude, wellWater, type WaterEnv } from './hydro';
import { qrotate } from './quat';
import { vec3, type Vec3 } from './kepler';
import { smackFigures } from './smack';
import { Undersea, type SmackUnit } from './undersea';
import { hullReach, type PilotGoal } from './phorcyspilot';
import { icicles } from '../render/watermath';

const sites = systemSites({ defs: SOL });
const wells = new Map<string, Well>();
for (const s of sites.filter((x) => x.kind === 'well')) {
  const d = SOL.find((x) => x.id === s.body)!;
  wells.set(s.id, wellOf(s, d, d.ocean!, SOL));
}
const envs = new Map<string, WaterEnv>();
const envOf = (w: Well) => envs.get(w.id) ?? (envs.set(w.id, wellWater(w, SOL.find((d) => d.id === w.body)!)), envs.get(w.id)!);
const wellOn = (body: string) => [...wells.values()].find((w) => w.body === body)!;

/** Her hull's spheres in the frame. */
function hull(k: SmackUnit): { c: Vec3; r: number }[] {
  const f = smackFigures();
  return HULL_POINTS.map((h) => {
    const r = qrotate(k.s.q, vec3(h.x - f.cgX, 0, h.z - f.cgZ), vec3());
    return { c: vec3(k.s.p.x + r.x, k.s.p.y + r.y, k.s.p.z + r.z), r: h.r };
  });
}
/** Least room between her hull and the sim's solids (ice, floor, shaft, station), m. */
const room = (env: WaterEnv, k: SmackUnit) => Math.min(...hull(k).map((h) => env.free(h.c.x, h.c.y, h.c.z) - h.r));

/**
 * The icicles and brinicles drawn under this well's ice (render/underwater.ts: the same seed and the same
 * keep-out round the shaft and the station), by 40 m cell. Not solid in the sim; the autopilot must keep off them.
 */
function icicleField(w: Well, env: WaterEnv) {
  const seed = [...w.id].reduce((s, ch) => (Math.imul(s, 31) + ch.charCodeAt(0)) | 0, 7);
  const spheres = w.station.spheres.map((p) => ({ east: p.east, north: p.north, r: p.r + w.station.wall }));
  const keep = (x: number, y: number): number => {
    if (Math.hypot(x, y) < w.bore / 2 + 5) return 0;
    for (const q of spheres) if (Math.hypot(x - q.east, y - q.north) < q.r + 10) return 1.2;
    const e0 = Math.min(...spheres.map((q) => q.east)) - 6, e1 = Math.max(...spheres.map((q) => q.east)) + 6;
    if (x > e0 && x < e1 && Math.abs(y - spheres[0].north) < 9) return 1.2;
    return 99;
  };
  const cells = new Map<string, ReturnType<typeof icicles>>();
  const C = 40;
  const at = (i: number, j: number) => {
    const key = `${i},${j}`;
    let l = cells.get(key);
    if (!l) {
      l = icicles((i + 0.5) * C, (j + 0.5) * C, C / 2, seed, env.ceilingAt, 1, keep).filter((c) => Math.floor(c.x / C) === i && Math.floor(c.y / C) === j);
      cells.set(key, l);
    }
    return l;
  };
  /** Least room between her hull and any icicle (an upright segment from its top down its length, of its radius), m. */
  return (k: SmackUnit): number => {
    let m = Infinity;
    const i0 = Math.floor(k.s.p.x / C), j0 = Math.floor(k.s.p.y / C);
    const hs = hull(k);
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      for (let j = j0 - 1; j <= j0 + 1; j++) {
        for (const c of at(i, j)) {
          for (const h of hs) {
            const dz = Math.max(c.top - c.len - h.c.z, 0, h.c.z - c.top);
            m = Math.min(m, Math.hypot(h.c.x - c.x, h.c.y - c.y, dz) - h.r - c.r);
          }
        }
      }
    }
    return m;
  };
}

/** A fresh player at a well's station with a smack bought and launched, then put at a start point. */
function atHelm(body: string, start: { p: Vec3; heading: number }) {
  const w = wellOn(body);
  const u = new Undersea((id) => wells.get(id), envOf);
  let t = 1000;
  u.ride(w, 'under', t, true);
  t += rideTime(w, 'head', 'under') + 1;
  u.tick(t);
  const k = u.buy(t, 1e7) as SmackUnit;
  u.launch(k.id, t);
  k.s.p = { ...start.p };
  k.s.q = attitude(start.heading);
  return { w, u, k, t };
}

interface Run { docked: boolean; berth: string; secs: number; room: number; ice: number; hull: number; at: Vec3; news: string[] }

/** Fly her home by autopilot in frames of `frame` s of home time (x1 at 60 fps: 1/60; x100: 100/60). */
function homeRun(body: string, start: { p: Vec3; heading: number }, frame: number, goal: PilotGoal = { kind: 'home', to: 'auto' }, limit = 3 * 3600, prep?: (u: Undersea, k: SmackUnit) => void): Run {
  const { w, u, k, t: t0 } = atHelm(body, start);
  prep?.(u, k);
  const env = envOf(w), ice = icicleField(w, env);
  const news = [u.autopilot(goal, t0)];
  let t = t0, minRoom = Infinity, minIce = Infinity, at = vec3();
  for (let n = 0; t < t0 + limit; n++) {
    t = t0 + (n + 1) * frame;
    news.push(...u.advance(k, t));
    if (k.haul && !at.x) at = { ...k.haul.from.p };
    news.push(...u.tick(t));
    if (!k.haul && !k.berth) {
      minRoom = Math.min(minRoom, room(env, k));
      if (n % 4 === 0 || frame > 0.1) minIce = Math.min(minIce, ice(k));
    }
    if (k.berth) break;
  }
  return { docked: !!k.berth, berth: k.berth ? (k.berth.kind === 'collar' ? k.berth.id : 'pool') : '', secs: t - t0, room: minRoom, ice: minIce, hull: k.s.hull, at, news };
}

const starts: Record<string, { p: Vec3; heading: number }> = {
  far: { p: vec3(1400, -1100, -70), heading: 200 },
  near: { p: vec3(70, -40, -40), heading: 0 },
  under: { p: vec3(4, 24, -24), heading: 90 },
  deep: { p: vec3(-300, 250, -600), heading: 45 },
};

/** A start up among the icicle curtains: her top a few metres under the ice, icicles within a few metres of her, the station behind them. */
function amongIcicles(body: string): { p: Vec3; heading: number } {
  const w = wellOn(body), env = envOf(w), ice = icicleField(w, env);
  for (let r = 200; r < 600; r += 7) {
    for (let a = 0; a < 360; a += 11) {
      const x = r * Math.sin(a * Math.PI / 180), y = 24 + r * Math.cos(a * Math.PI / 180);
      const start = { p: vec3(x, y, env.ceilingAt(x, y) - hullReach().top - 4), heading: (a + 180) % 360 };
      const { k } = atHelm(body, start);
      const g = ice(k);
      if (g > 0.8 && g < 3 && room(envOf(w), k) > 1) return start;
    }
  }
  throw new Error('no start among icicles');
}

describe('the Phorcys autopilot (O5): return and dock', () => {
  for (const body of ['enceladus', 'europa']) {
    for (const [name, start] of Object.entries({ ...starts, icicles: null })) for (const frame of [1 / 60, 100 / 60]) {
      it(`${body}: home from ${name} to a collar, clear of everything (x${Math.round(frame * 60)})`, () => {
        const r = homeRun(body, start ?? amongIcicles(body), frame);
        expect(r.docked, r.news.join('\n')).toBe(true);
        expect(r.berth).toMatch(/^C/);
        expect(r.room).toBeGreaterThan(0.3); // never touched ice, floor or station
        expect(r.ice).toBeGreaterThan(0.3); // nor an icicle
        expect(r.hull).toBe(1);
      }, 120_000);
    }
  }
});

describe('the Phorcys autopilot (O5): the same at any warp, the moon pool, the helm taking over', () => {
  it('home from far is the same trip at x1 (1/60 s frames) and x100 (100/60 s frames), bit for bit', () => {
    const a = homeRun('enceladus', starts.far, 1 / 60);
    const b = homeRun('enceladus', starts.far, 100 / 60);
    expect(a.docked && b.docked).toBe(true);
    expect(b.at).toEqual(a.at); // where the guides took her
    expect(b.berth).toBe(a.berth);
    expect(Math.abs(b.secs - a.secs)).toBeLessThan(100 / 60 + 1e-6);
    expect(b.room).toBeGreaterThan(0.3);
  }, 120_000);

  it('both collars taken: home is the moon pool, up the shaft nose first (Enceladus, x1)', () => {
    const r = homeRun('enceladus', starts.near, 1 / 60, { kind: 'home', to: 'auto' }, 3 * 3600, (u, k) => {
      for (const id of ['C1', 'C2']) u.smacks.push({ ...k, id: `x${id}`, berth: { kind: 'collar', id }, s: { ...k.s }, pilot: null });
    });
    expect(r.docked, r.news.join('\n')).toBe(true);
    expect(r.berth).toBe('pool');
    expect(r.room).toBeGreaterThan(0.3);
    expect(r.ice).toBeGreaterThan(0.3);
    expect(r.hull).toBe(1);
  }, 120_000);

  it('asked for the moon pool: Europa\'s 17.7 km shaft at x100', () => {
    const r = homeRun('europa', starts.near, 100 / 60, { kind: 'home', to: 'pool' }, 6 * 3600);
    expect(r.docked, r.news.join('\n')).toBe(true);
    expect(r.berth).toBe('pool');
    expect(r.room).toBeGreaterThan(0.3);
    expect(r.hull).toBe(1);
    expect(r.secs).toBeLessThan(5 * 3600);
  }, 120_000);

  it('the helm\'s keys take over: the autopilot lets go, her throttle kept', () => {
    const { u, k, t } = atHelm('enceladus', starts.far);
    expect(u.autopilot({ kind: 'home', to: 'auto' }, t)).toMatch(/home to/);
    u.advance(k, t + 120);
    expect(k.pilot?.phase).toBe('transit');
    const thr = k.c.throttle;
    expect(u.manual()).toBe(true);
    expect(k.pilot).toBeNull();
    expect(k.throttle).toBeCloseTo(thr, 1);
    expect(u.manual()).toBe(false);
  });

  it('saves with the autopilot engaged and carries on the same', () => {
    const { u, k, t } = atHelm('enceladus', starts.near);
    u.autopilot({ kind: 'home', to: 'auto' }, t);
    u.advance(k, t + 60);
    const snap = JSON.parse(JSON.stringify(u.snapshot(t + 60)));
    const u2 = new Undersea((id) => wells.get(id), envOf);
    u2.restore(snap, t + 60);
    const k2 = u2.helm()!;
    expect(k2.pilot).toEqual(k.pilot);
    u.advance(k, t + 200);
    u2.advance(k2, t + 200);
    expect(k2.s.p).toEqual(k.s.p);
  });
});

describe('the Phorcys autopilot (O5): hold, go to, follow, the shaft', () => {
  /** Run a goal for `secs`, frames of `frame`; returns the unit and the least room and icicle gap on the way. */
  function run(body: string, start: { p: Vec3; heading: number }, goal: PilotGoal, secs: number, frame = 1, prep?: (u: Undersea, k: SmackUnit) => void) {
    const { w, u, k, t: t0 } = atHelm(body, start);
    prep?.(u, k);
    const env = envOf(w), ice = icicleField(w, env);
    const said = u.autopilot(goal, t0);
    let minRoom = Infinity, minIce = Infinity, t = t0;
    const news: string[] = [];
    for (let n = 0; t < t0 + secs; n++) {
      t = t0 + (n + 1) * frame;
      news.push(...u.advance(k, t), ...u.tick(t));
      if (!k.berth && !k.haul) { minRoom = Math.min(minRoom, room(env, k)); minIce = Math.min(minIce, ice(k)); }
    }
    return { u, k, env, said, room: minRoom, ice: minIce, news };
  }
  const hd = (k: SmackUnit) => { const f = qrotate(k.s.q, vec3(1, 0, 0), vec3()); return ((Math.atan2(f.x, f.y) * 180) / Math.PI + 360) % 360; };

  it('hold depth, heading and speed (Europa)', () => {
    const r = run('europa', { p: vec3(300, 300, -60), heading: 0 }, { kind: 'hold', depth: 150, heading: 135, speed: 3 }, 600);
    expect(r.k.s.p.z).toBeGreaterThan(-153);
    expect(r.k.s.p.z).toBeLessThan(-147);
    expect(Math.abs(hd(r.k) - 135)).toBeLessThan(2);
    expect(r.k.s.v.x).toBeCloseTo(3, 0);
    expect(r.room).toBeGreaterThan(0.3);
  }, 60_000);

  it('hold still at a depth (Enceladus): stays put', () => {
    const r = run('enceladus', { p: vec3(-200, 100, -80), heading: 30 }, { kind: 'hold', depth: 90, heading: 30, speed: 0 }, 400);
    expect(Math.hypot(r.k.s.p.x + 200, r.k.s.p.y - 100)).toBeLessThan(3);
    expect(r.k.s.p.z).toBeCloseTo(-90, 0);
  }, 60_000);

  it('go to a point at a depth, and stop there', () => {
    const r = run('enceladus', { p: vec3(100, -50, -50), heading: 270 }, { kind: 'goto', x: -500, y: 700, depth: 120, speed: 5 }, 900);
    expect(Math.hypot(r.k.s.p.x + 500, r.k.s.p.y - 700)).toBeLessThan(3);
    expect(r.k.s.p.z).toBeCloseTo(-120, 0);
    expect(Math.hypot(r.k.s.v.x, r.k.s.v.y)).toBeLessThan(0.2);
    expect(r.room).toBeGreaterThan(0.3);
  }, 60_000);

  it('follow the ice at 40 m without touching it or its icicles', () => {
    const r = run('europa', { p: vec3(150, -150, -70), heading: 120 }, { kind: 'follow', surface: 'ceiling', height: 40, heading: 120, speed: 4 }, 900);
    const top = r.k.s.p.z + hullReach().top, gap = r.env.ceilingAt(r.k.s.p.x, r.k.s.p.y) - top;
    expect(gap).toBeGreaterThan(30);
    expect(gap).toBeLessThan(50);
    expect(r.ice).toBeGreaterThan(0.5);
    expect(r.room).toBeGreaterThan(0.3);
  }, 60_000);

  it('follow the floor at 20 m (Enceladus, near the floor)', () => {
    const env = envOf(wellOn('enceladus'));
    const z = env.floorAt(0, -2000) + 60;
    const r = run('enceladus', { p: vec3(0, -2000, z), heading: 90 }, { kind: 'follow', surface: 'floor', height: 20, heading: 90, speed: 4 }, 900);
    const gap = r.k.s.p.z + hullReach().bottom - env.floorAt(r.k.s.p.x, r.k.s.p.y);
    expect(gap).toBeGreaterThan(14);
    expect(gap).toBeLessThan(28);
    expect(r.room).toBeGreaterThan(0.3);
  }, 60_000);

  it('down the shaft from the moon pool and out under the ice (Enceladus)', () => {
    const w = wellOn('enceladus'), env = envOf(w);
    // Out of the pool: launched from her mooring, then down.
    const r = run('enceladus', { p: vec3(0, 4.5, env.topZ - 2), heading: 90 }, { kind: 'shaft', dir: 'down' }, 4000, 1);
    expect(r.news.join('\n')).toMatch(/out under the ice/);
    expect(r.k.pilot).toBeNull();
    expect(r.k.s.p.z).toBeLessThan(-30);
    expect(r.room).toBeGreaterThan(0.3);
    expect(r.k.s.hull).toBe(1);
  }, 60_000);
});
