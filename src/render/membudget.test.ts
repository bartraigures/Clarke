import { describe, expect, it } from 'vitest';
import {
  DESKTOP_MB, MB, MemBudget, SMALL_MB, budgetBytes, geometryBytes, memOverride, objectBytes, pixelsSoon, poolCaps, sphereBytes, textureBytes, type MemEntry,
} from './membudget';
import { slotsFor } from './planettiles';

declare const process: { env: Record<string, string | undefined>; stderr: { write(s: string): void } };

function clock() {
  const c = { t: 0, now: () => c.t };
  return c;
}

/** An entry with a priority that can be set, and a record of being evicted. */
function entry(name: string, mb: number, pri: number, loadAt = 90, resident = true) {
  const e = {
    name, owner: name, kind: 'map', bytes: mb * MB, resident, loadAt, p: pri, evicted: 0,
    priority: () => e.p,
    evict: () => { e.evicted++; },
  } as MemEntry & { p: number; evicted: number };
  return e;
}

describe('budget', () => {
  it('desktop 1.5 GB, phones 450 MB, device memory caps it, ?mem= overrides', () => {
    expect(budgetBytes({ small: false })).toBe(DESKTOP_MB * MB);
    expect(budgetBytes({ small: true })).toBe(SMALL_MB * MB);
    expect(budgetBytes({ small: false, deviceMemoryGB: 8 })).toBe(DESKTOP_MB * MB);
    expect(budgetBytes({ small: false, deviceMemoryGB: 2 }) / MB).toBeCloseTo(614.4, 0);
    expect(budgetBytes({ small: true, deviceMemoryGB: 0.5 }) / MB).toBe(256);
    expect(budgetBytes({ small: false, overrideMB: 450 })).toBe(450 * MB);
    expect(memOverride('?mem=450')).toBe(450);
    expect(memOverride('?fx=off&mem=300')).toBe(300);
    expect(memOverride('?credits=100')).toBeUndefined();
  });

  it('texture and sphere sizes', () => {
    expect(textureBytes(16384, 8192) / MB).toBeCloseTo(682.7, 0); // 714 million bytes
    expect(textureBytes(8192, 4096) / MB).toBeCloseTo(170.7, 0);
    expect(textureBytes(2048, 1024) / MB).toBeCloseTo(10.7, 0);
    expect(sphereBytes(1536, 768) / MB).toBeCloseTo(63.1, 0);
  });

  it('an approaching globe counts as big before it is', () => {
    const R = 6371e3, px = 1072;
    const now = pixelsSoon(R, 7e7, undefined, 1, px);
    expect(now).toBeCloseTo((R / 7e7) * px, 6);
    // Closing at 1e7 m per real second (warp): in 4 s it is 3e7 m off.
    expect(pixelsSoon(R, 7e7, 8e7, 1, px)).toBeCloseTo((R / 3e7) * px, 6);
    // Going away: only now.
    expect(pixelsSoon(R, 7e7, 6e7, 1, px)).toBeCloseTo(now, 6);
    // Never nearer than the surface.
    expect(pixelsSoon(R, 7e7, 1e9, 1, px)).toBeCloseTo((1 / 1.02) * px, 3);
  });
});

describe('MemBudget', () => {
  it('admits what fits; makes room only from entries worth less than half, old enough, lowest first', () => {
    const c = clock();
    const m = new MemBudget(500 * MB, { now: c.now, minResident: 8 });
    const far = m.register(entry('far', 100, 10)) as ReturnType<typeof entry>;
    const mid = m.register(entry('mid', 100, 60)) as ReturnType<typeof entry>;
    const near = m.register(entry('near', 200, 200)) as ReturnType<typeof entry>;
    const hi = m.register(entry('hi', 200, 150, 90, false)) as ReturnType<typeof entry>;
    expect(m.used()).toBe(400 * MB);
    // 200 MB wanted, 100 free: 'far' (10 < 75) can go, but not before 8 s in.
    expect(m.admit('hi')).toBe(false);
    c.t = 10;
    expect(m.admit('hi')).toBe(true);
    expect(far.evicted).toBe(1);
    expect(mid.evicted + near.evicted).toBe(0);
    m.loaded('hi');
    expect(m.used()).toBe(500 * MB);
    // Something worth 100 wants 200 MB: only entries under 50 may go; none are: refused, nothing evicted.
    m.register(entry('other', 200, 100, 90, false));
    c.t = 30;
    expect(m.admit('other')).toBe(false);
    expect(mid.evicted + near.evicted + hi.evicted).toBe(0);
  });

  it('over budget: cold entries go first, then the lowest priority, until under', () => {
    const c = clock();
    const m = new MemBudget(1000 * MB, { now: c.now, minResident: 8 });
    const cold = m.register(entry('cold', 100, 40, 90)) as ReturnType<typeof entry>; // 40 < 45: cold
    const warm = m.register(entry('warm', 300, 30, 50)) as ReturnType<typeof entry>; // 30 > 25: not cold, though lower
    const top = m.register(entry('top', 500, 900)) as ReturnType<typeof entry>;
    m.register({ name: 'fixed', owner: 'x', kind: 'model', bytes: 250 * MB, resident: true, loadAt: 0 }); // counted, never evicted
    c.t = 10;
    expect(m.used()).toBe(1150 * MB);
    expect(m.tick()).toEqual(['cold', 'warm']); // cold first (100 not enough), then the lowest
    expect(top.evicted).toBe(0);
    expect(cold.evicted).toBe(1);
    expect(warm.evicted).toBe(1);
    expect(m.used()).toBe(750 * MB);
    expect(m.tick()).toEqual([]);
  });

  it('the safety valve takes young entries when it must', () => {
    const c = clock();
    const m = new MemBudget(300 * MB, { now: c.now, minResident: 8 });
    m.register(entry('a', 200, 500));
    const b = m.register(entry('b', 200, 900)) as ReturnType<typeof entry>;
    c.t = 1;
    expect(m.tick()).toEqual(['a']);
    expect(b.evicted).toBe(0);
  });

  it('hysteresis: an evicted entry comes back at twice its priority, or with room to spare after the wait', () => {
    const c = clock();
    const m = new MemBudget(400 * MB, { now: c.now, minResident: 8 });
    const a = m.register(entry('a', 200, 100)) as ReturnType<typeof entry>;
    const b = m.register(entry('b', 250, 300)) as ReturnType<typeof entry>;
    c.t = 10;
    expect(m.tick()).toEqual(['a']); // 450 > 400
    // Same importance: refused (no thrash), even after the wait (no room).
    c.t = 30;
    expect(m.admit('a')).toBe(false);
    a.p = 199;
    expect(m.admit('a')).toBe(false);
    // Twice as important: it may push out 'b'? Only if b < a/2: 300 < 100 is false, so still no.
    a.p = 200;
    expect(m.admit('a')).toBe(false);
    // b goes away by itself (its owner dropped it): room, and the wait is over: back in.
    m.dropped('b');
    a.p = 100;
    expect(m.admit('a')).toBe(true);
    expect(a.evicted).toBe(1);
    expect(b.evicted).toBe(0);
  });

  it('hysteresis: room alone does not bring it back before the wait', () => {
    const c = clock();
    const m = new MemBudget(400 * MB, { now: c.now, minResident: 8 });
    const a = m.register(entry('a', 200, 100)) as ReturnType<typeof entry>;
    const b = m.register(entry('b', 250, 300)) as ReturnType<typeof entry>;
    c.t = 10;
    m.tick();
    m.dropped(b.name);
    c.t = 12;
    expect(m.admit('a')).toBe(false); // 2 s after it went
    a.p = 250; // worth more than twice what it was: at once
    expect(m.admit('a')).toBe(true);
  });

  it('a priority that sinks below P/2 is not thrashed: load at P, cold below P/2', () => {
    const c = clock();
    const m = new MemBudget(300 * MB, { now: c.now, minResident: 8 });
    const a = m.register(entry('a', 200, 100, 90)) as ReturnType<typeof entry>;
    const b = m.register(entry('b', 50, 60, 90)) as ReturnType<typeof entry>; // between P/2 and P: kept
    c.t = 20;
    a.p = 50;
    expect(m.tick()).toEqual([]); // under budget: nothing goes
    m.register(entry('c', 100, 200, 90, false));
    expect(m.admit('c')).toBe(true); // b (60 < 100) is the cheapest way: lowest first
    expect(a.evicted + b.evicted).toBe(1);
    expect(a.evicted).toBe(1); // a (50) is lower than b (60)
  });

  it('report lists resident and evicted entries in MB', () => {
    const c = clock();
    const m = new MemBudget(100 * MB, { now: c.now, minResident: 0 });
    m.register(entry('a', 80, 10));
    m.register(entry('b', 40, 500));
    m.tick();
    const r = m.report();
    expect(r.budgetMB).toBe(100);
    expect(r.usedMB).toBe(40);
    expect(r.resident).toEqual([{ name: 'b', MB: 40, priority: 500 }]);
    expect(r.evicted.map((e) => e.name)).toEqual(['a']);
    expect(r.evictions).toBe(1);
  });

  it('measured memory counts things outside the entries', () => {
    const c = clock();
    const m = new MemBudget(500 * MB, { now: c.now, minResident: 0, measured: () => 450 * MB });
    m.register(entry('a', 100, 10));
    m.register(entry('b', 100, 900, 90, false));
    expect(m.admit('b')).toBe(true); // 50 free, 'a' (10 < 450) makes room
    expect(m.report().evicted.map((e) => e.name)).toEqual(['a']);
  });
});

describe('NPC pool caps', () => {
  const full = { moving: 10, still: 30 };
  it('full under 80%, halved over 92% and kept halved until under 80%, a quarter over budget', () => {
    let c = poolCaps(0.5, full, full);
    expect(c).toEqual(full);
    c = poolCaps(0.95, c, full);
    expect(c).toEqual({ moving: 5, still: 15 });
    c = poolCaps(0.85, c, full);
    expect(c).toEqual({ moving: 5, still: 15 });
    c = poolCaps(1.1, c, full);
    expect(c).toEqual({ moving: 3, still: 8 });
    c = poolCaps(0.95, c, full);
    expect(c).toEqual({ moving: 3, still: 8 });
    c = poolCaps(0.7, c, full);
    expect(c).toEqual(full);
  });
});

describe('objectBytes', () => {
  it('counts shared geometry and textures once, by count even when the arrays are emptied', () => {
    const geo = { attributes: { position: { count: 100, itemSize: 3, array: new Float32Array(0) }, uv: { count: 100, itemSize: 2, array: new Float32Array(200) } }, index: { count: 300, itemSize: 1, array: new Uint16Array(0) } };
    const tex = { isTexture: true, image: { width: 256, height: 128 } };
    const mat = { map: tex, normalMap: tex };
    const kids = [{ geometry: geo, material: mat }, { geometry: geo, material: [mat] }];
    const root = { traverse: (f: (o: unknown) => void) => kids.forEach(f) };
    expect(geometryBytes(geo)).toBe(100 * 12 + 100 * 8 + 300 * 2);
    expect(objectBytes(root)).toBe(100 * 12 + 100 * 8 + 300 * 2 + textureBytes(256, 128));
  });
});

// ---------------------------------------------------------------- scenarios
// The game's globes as the budget sees them (main.ts addSkin, wantFull), placed
// for four views, desktop and phone. `base` is what is not an entry: geometry
// (about 100 MB measured at High Dock), stations, render targets, ring and
// generated textures: an estimate, 140 MB. Sizes are the real files'.
const SKINS: { name: string; R: number; full: [number, number]; has16k?: boolean; normal?: boolean; relief?: boolean }[] = [
  { name: 'earth', R: 6371e3, full: [8192, 4096], has16k: true },
  { name: 'earth_clouds', R: 6371e3, full: [8192, 4096] },
  { name: 'moon', R: 1737e3, full: [8192, 4096], has16k: true, normal: true, relief: true },
  { name: 'mercury', R: 2440e3, full: [8192, 4096] },
  { name: 'venus', R: 6052e3, full: [4096, 2048] },
  { name: 'mars', R: 3390e3, full: [8192, 4096] },
  { name: 'jupiter', R: 69911e3, full: [4096, 2048] },
  { name: 'saturn', R: 58232e3, full: [4096, 2048] },
  { name: 'uranus', R: 25362e3, full: [2048, 1024] },
  { name: 'neptune', R: 24622e3, full: [2048, 1024] },
  { name: 'io', R: 1822e3, full: [8192, 4096] },
  { name: 'europa', R: 1561e3, full: [8192, 4096] },
  { name: 'ganymede', R: 2634e3, full: [8192, 4096] },
  { name: 'callisto', R: 2410e3, full: [8192, 4096] },
  { name: 'titan', R: 2575e3, full: [4040, 2020] },
  { name: 'pluto', R: 1188e3, full: [8192, 4096], has16k: true },
  { name: 'charon', R: 606e3, full: [8192, 4096] },
  { name: 'sun', R: 696000e3, full: [4096, 2048] },
];
const AU = 1.496e11;
/** Camera distance to each globe, m (default: about 1 AU or more: a dot). */
const SCENES: Record<string, Record<string, number>> = {
  'High Dock': { earth: 7571e3, earth_clouds: 7571e3, moon: 384e6, sun: AU },
  "Earth's low orbit": { earth: 6771e3, earth_clouds: 6771e3, moon: 384e6, sun: AU },
  'Moon, Midbay': { moon: 1737.2e3, earth: 384e6, earth_clouds: 384e6, sun: AU },
  Saturn: { saturn: 100000e3, titan: 1.22e9, sun: 9.5 * AU },
};
const BASE = 140 * MB;

/** Photographs in tiles (tools/tiles/build.mjs): a 4096 base, plus an atlas (render/planettiles.ts) when close. */
const TILED = new Set(['earth', 'moon', 'pluto', 'earth_clouds', 'mercury', 'mars', 'io', 'europa', 'ganymede', 'callisto', 'charon']);

/** 'before': whole maps, no budget (desktop 16k, phones 8k); 'budget': whole maps under the budget; 'tiles': the budget and tiled maps. */
/** 4k whole maps with a KTX2 copy (tools/tiles/build.mjs FULL_KTX). */
const FULL_KTX = new Set(['venus', 'jupiter', 'saturn', 'titan', 'sun']);

/**
 * 'before': whole maps, no budget (desktop 16k, phones 8k); 'budget': whole maps under the budget; 'tiles': the
 * budget and tiled maps; 'ktx': that with KTX2 (UASTC to BC7 on a desktop, ASTC 4x4 on a phone: a byte a texel;
 * the small maps ETC1S to BC7 on a desktop, ETC2 on a phone: a byte and half a byte).
 */
function scene(where: string, small: boolean, mode: 'before' | 'budget' | 'tiles' | 'ktxbase' | 'ktx') {
  const budgeted = mode !== 'before';
  const ktx = mode === 'ktx' || mode === 'ktxbase', tiled = mode !== 'before' && mode !== 'budget';
  const loBpp = ktx ? (small ? 0.5 : 1) : 4;
  const c = clock();
  const pxPerRad = small ? 911 : 1072; // screen height / (2 tan 25 deg): 850 and 1000 CSS px
  const max16k = !small;
  const m = new MemBudget(budgeted ? budgetBytes({ small }) : Infinity, { now: c.now, minResident: 8, measured: () => 0 });
  m.register({ name: 'base', owner: 'scene', kind: 'model', bytes: BASE, resident: true, loadAt: 0 });
  const shown = new Map<string, string>();
  const pri = new Map<string, number>();
  for (const s of SKINS) {
    const d = SCENES[where][s.name] ?? 5 * AU;
    const px = (s.R / d) * pxPerRad;
    pri.set(s.name, px);
    const show = (what: string) => shown.set(s.name, what);
    m.register({ name: `lo:${s.name}`, owner: s.name, kind: 'lo', bytes: textureBytes(2048, 1024, true, loBpp), resident: true, loadAt: 2, priority: () => 4 * px, evict: () => show(shown.get(s.name)?.startsWith('full') ? shown.get(s.name)! : 'colour') });
    m.register({ name: `map:${s.name}`, owner: s.name, kind: 'map', bytes: textureBytes(...s.full), resident: false, loadAt: 90, priority: () => px, evict: () => show('lo') });
    if (s.normal) m.register({ name: `normal:${s.name}`, owner: s.name, kind: 'normal', bytes: textureBytes(5760, 2880), resident: false, loadAt: 90, priority: () => px, evict: () => {} });
    if (s.relief) m.register({ name: `relief:${s.name}`, owner: s.name, kind: 'relief', bytes: sphereBytes(1536, 768), resident: false, loadAt: 90, priority: () => px, evict: () => {} });
    show('lo');
  }
  // A few seconds of frames: biggest globes ask first, as they would come into view.
  for (let t = 0; t < 30; t++) {
    c.t = t;
    for (const s of [...SKINS].sort((a, b) => pri.get(b.name)! - pri.get(a.name)!)) {
      const px = pri.get(s.name)!;
      if (px <= 90 || m.entry(`map:${s.name}`)!.resident) continue;
      if (tiled && TILED.has(s.name)) {
        // The base, then the atlas (16 slots of 1032 on a desktop, 9 on a phone; no mips).
        const bpp = ktx ? 1 : 4;
        const atlas = textureBytes(1032 * slotsFor(m.budget), 1032 * slotsFor(m.budget), false, mode === 'ktx' ? 1 : 4);
        if (!m.entry(`tiles:${s.name}`)) m.register({ name: `tiles:${s.name}`, owner: s.name, kind: 'map', bytes: atlas, resident: false, loadAt: 90, priority: () => px, evict: () => shown.set(s.name, 'base') });
        if (m.admit(`map:${s.name}`, textureBytes(4096, 2048, true, bpp))) {
          m.loaded(`map:${s.name}`, textureBytes(4096, 2048, true, bpp));
          shown.set(s.name, 'base');
          if (m.admit(`tiles:${s.name}`)) { m.loaded(`tiles:${s.name}`); shown.set(s.name, 'full tiles'); }
        }
        if (m.entry(`map:${s.name}`)!.resident) for (const k of ['relief', 'normal']) if (m.entry(`${k}:${s.name}`) && m.admit(`${k}:${s.name}`)) m.loaded(`${k}:${s.name}`);
        continue;
      }
      const big = textureBytes(s.full[0] * 2, s.full[1] * 2);
      if (max16k && s.has16k && m.admit(`map:${s.name}`, big)) { m.loaded(`map:${s.name}`, big); shown.set(s.name, 'full 16k'); }
      else {
        const b = textureBytes(...s.full, true, ktx && FULL_KTX.has(s.name) ? 1 : 4);
        if (m.admit(`map:${s.name}`, b)) { m.loaded(`map:${s.name}`, b); shown.set(s.name, 'full 8k'); }
      }
      if (m.entry(`map:${s.name}`)!.resident) {
        for (const k of ['relief', 'normal']) if (m.entry(`${k}:${s.name}`) && m.admit(`${k}:${s.name}`)) m.loaded(`${k}:${s.name}`);
      }
    }
    m.tick();
  }
  return { used: m.used() / MB, budget: m.budget / MB, shown, report: m.report() };
}

describe('scenarios: desktop and phone', () => {
  const rows: string[] = [];
  for (const where of Object.keys(SCENES)) {
    it(where, () => {
      const deskBefore = scene(where, false, 'before'), deskBudget = scene(where, false, 'budget'), deskAfter = scene(where, false, 'tiles');
      const phoneBefore = scene(where, true, 'before'), phoneBudget = scene(where, true, 'budget'), phoneAfter = scene(where, true, 'tiles');
      const deskKtx = scene(where, false, 'ktx'), phoneKtx = scene(where, true, 'ktx');
      const deskKb = scene(where, false, 'ktxbase'), phoneKb = scene(where, true, 'ktxbase');
      expect(deskKtx.used).toBeLessThan(deskAfter.used);
      expect(phoneKtx.used).toBeLessThan(phoneAfter.used);
      expect(phoneKtx.shown.get(Object.entries(SCENES[where]).sort((a, b) => a[1] - b[1])[0][0])).toMatch(/^full/);
      for (const r of [deskBudget, deskAfter]) expect(r.used).toBeLessThanOrEqual(DESKTOP_MB);
      for (const r of [phoneBudget, phoneAfter]) expect(r.used).toBeLessThanOrEqual(SMALL_MB);
      // Desktop keeps what it had under the budget alone: the near globe's full map at full size.
      const nearest = Object.entries(SCENES[where]).sort((a, b) => a[1] - b[1])[0][0];
      expect(deskBudget.shown.get(nearest)).toBe(deskBefore.shown.get(nearest));
      // With tiles, both show the near globe in full (tiles at the full map's own resolution), and Earth's clouds too.
      expect(deskAfter.shown.get(nearest)).toMatch(/^full/);
      expect(phoneAfter.shown.get(nearest)).toMatch(/^full/);
      if (nearest === 'earth') expect(phoneAfter.shown.get('earth_clouds')).toBe('full tiles');
      const f = (n: number) => n.toFixed(0).padStart(5);
      const held = (r: ReturnType<typeof scene>) => r.report.resident.filter((x) => !x.name.startsWith('lo:') && x.name !== 'base').map((x) => `${x.name} ${x.MB}`).join(', ');
      rows.push(`${where.padEnd(18)} desktop ${f(deskBefore.used)} / ${f(deskBudget.used)} / ${f(deskAfter.used)} / ${f(deskKb.used)} / ${f(deskKtx.used)} MB   phone ${f(phoneBefore.used)} / ${f(phoneBudget.used)} / ${f(phoneAfter.used)} / ${f(phoneKb.used)} / ${f(phoneKtx.used)} MB` +
        `\n    desktop holds: ${held(deskAfter)}\n    phone holds: ${held(phoneAfter)}; phone evicted: ${phoneAfter.report.evicted.map((e) => e.name).join(' ') || '-'}` +
        `\n    ktx phone holds: ${held(phoneKtx)}; evicted: ${phoneKtx.report.evicted.map((e) => e.name).join(' ') || '-'}`);
      if (rows.length === Object.keys(SCENES).length && process.env.MEM_TABLE) process.stderr.write(rows.join("\n") + "\n");
    });
  }
});
