// Light under the ice (render/watermath.ts, docs/oceans.md O3): the water's
// optics from the ocean record, the beams' integral against brute force, the
// lamps' layouts and choice, the views' framings. With UNDERWATER_PREVIEW set
// to a folder, also writes software-traced previews of the views (the same
// light model as the shaders; no textures): e.g.
//   UNDERWATER_PREVIEW=/tmp/uw npx vitest run src/render/watermath.test.ts
import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { mkdirSync, writeFileSync } from 'node:fs';
import { SOL } from '../sim/sol';
import { systemSites } from '../sim/worldground';
import { wellOf, type Well } from '../sim/well';
import { attitude, wellWater, type WaterEnv } from '../sim/hydro';
import { qrotate } from '../sim/quat';
import { vec3 } from '../sim/kepler';
import { encodePNG } from './ships/softraster';
import {
  ABSORB, FLOODS, LAMP_GAIN, LED, OCEAN_VIEWS, SMACK_LAMPS, chooseLamps, coneInterval, inscatter, inscatterBrute, lampAt, oceanShot, opticsOf, shaftLamps,
  stationLamps, transmit, WATER_EXPOSURE, whiteBalance, fillAt, waterShare, type Lamp, type LampSite, type Optics, type RGB, type V3,
} from './watermath';

declare const process: { env: Record<string, string | undefined> };
const sites = systemSites({ defs: SOL });
const wellAt = (body: string): { w: Well; env: WaterEnv } => {
  const s = sites.find((x) => x.body === body && x.kind === 'well')!;
  const d = SOL.find((x) => x.id === body)!;
  const w = wellOf(s, d, d.ocean!, SOL);
  return { w, env: wellWater(w, d) };
};
export const lampSiteOf = (w: Well, env: WaterEnv): LampSite => ({
  spheres: w.station.spheres.map((p) => ({ east: p.east, north: p.north, z: w.shell - p.depth, r: p.r + w.station.wall })),
  collars: w.station.collars.map((c) => ({ east: c.east, north: c.north, z: w.shell - c.depth })),
  bore: w.bore, topZ: env.topZ, roof: env.topZ + 20,
});

describe('the water (O3)', () => {
  it('reds die first: after 10 m of any ocean almost no red is left, blue most', () => {
    for (const id of ['europa', 'enceladus', 'titan', 'ganymede']) {
      const o = opticsOf(SOL.find((d) => d.id === id)!.ocean!);
      const T = transmit(o.view, 10);
      expect(T[0]).toBeLessThan(0.05);
      expect(T[2]).toBeGreaterThan(T[1]);
      expect(T[1]).toBeGreaterThan(T[0]);
      // Nothing worth drawing beyond about 4-6 attenuation lengths: 60-150 m.
      expect(o.reach).toBeGreaterThan(50);
      expect(o.reach).toBeLessThan(160);
    }
  });

  it('scattering from the record alone: murkier water (Enceladus, clarity 25 m) scatters more than Europa (40 m); a generated record works the same', () => {
    const eu = opticsOf({ clarity: 40 }), en = opticsOf({ clarity: 25 }), murky = opticsOf({ clarity: 3 }), clear = opticsOf({ clarity: 1e4 });
    expect(en.b).toBeGreaterThan(eu.b);
    expect(eu.b).toBeCloseTo(0.025, 6);
    expect(murky.b).toBeLessThanOrEqual(0.2);
    expect(clear.b).toBeGreaterThanOrEqual(0.01);
    expect(eu.a).toEqual(ABSORB);
  });

  it('water along a segment under a flat surface: all, none, or the part under', () => {
    expect(waterShare(-3, -5)).toBeCloseTo(1, 5);
    expect(waterShare(3, 5)).toBeCloseTo(0, 5);
    expect(waterShare(-1, 3)).toBeCloseTo(0.25, 5);
  });

  it('a cone clips a ray where it is in the forward cone (against sampling)', () => {
    const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
    const un = (v: V3) => { const m = Math.hypot(v.x, v.y, v.z); return { x: v.x / m, y: v.y / m, z: v.z / m }; };
    for (let n = 0; n < 300; n++) {
      const o = { x: rnd() * 40 - 20, y: rnd() * 40 - 20, z: rnd() * 40 - 20 };
      const v = un({ x: rnd() - 0.5, y: rnd() - 0.5, z: rnd() - 0.5 });
      const a = { x: rnd() * 10 - 5, y: rnd() * 10 - 5, z: rnd() * 10 - 5 };
      const d = un({ x: rnd() - 0.5, y: rnd() - 0.5, z: rnd() - 0.5 });
      const cosA = Math.cos((5 + rnd() * 60) * Math.PI / 180);
      const [t0, t1] = coneInterval(o, v, a, d, cosA);
      for (let t = -60; t <= 60; t += 0.37) {
        const p = { x: o.x + v.x * t - a.x, y: o.y + v.y * t - a.y, z: o.z + v.z * t - a.z };
        const r = Math.hypot(p.x, p.y, p.z);
        const c = (p.x * d.x + p.y * d.y + p.z * d.z) / r;
        const inside = c > cosA + 1e-6, outside = c < cosA - 1e-6;
        if (inside) expect(t >= t0 - 1e-6 && t <= t1 + 1e-6, `inside at ${t}: [${t0}, ${t1}]`).toBe(true);
        if (outside && r > 1e-3) expect(t > t0 + 1e-6 && t < t1 - 1e-6, `outside at ${t}: [${t0}, ${t1}]`).toBe(false);
      }
    }
  });

  it('six equi-angular samples give the beam within a few % of brute force, across, along and into it', () => {
    const o = opticsOf({ clarity: 40 });
    const lamp: Lamp = { p: { x: 0, y: 0, z: 0 }, d: { x: 1, y: 0, z: 0 }, inner: 10, outer: 24, kW: 20, colour: LED, range: 150, group: 'smack' };
    const cases: [V3, V3][] = [
      [{ x: 20, y: -15, z: 0 }, { x: 0, y: 1, z: 0 }], // across, 20 m out
      [{ x: -6, y: 3, z: 1 }, { x: 0.99, y: -0.1, z: 0.0 }], // along it from behind the lamp
      [{ x: 40, y: 2, z: 0 }, { x: -1, y: 0, z: 0 }], // looking into the lamp
      [{ x: 8, y: -10, z: 4 }, { x: 0.3, y: 0.95, z: -0.1 }],
    ];
    for (const [e, v0] of cases) {
      const m = Math.hypot(v0.x, v0.y, v0.z), v = { x: v0.x / m, y: v0.y / m, z: v0.z / m };
      const a = inscatter(lamp, e, v, 200, o, 6), b = inscatterBrute(lamp, e, v, 200, o, 40000);
      for (let c = 1; c < 3; c++) expect(Math.abs(a[c] - b[c]) / Math.max(b[c], 1e-6)).toBeLessThan(0.08);
      expect(b[2]).toBeGreaterThan(0);
    }
  });

  it('beams are brighter seen along them than across; blue-green, red gone within metres', () => {
    const o = opticsOf({ clarity: 40 });
    const lamp: Lamp = { p: { x: 0, y: 0, z: 0 }, d: { x: 1, y: 0, z: 0 }, inner: 10, outer: 24, kW: 20, colour: LED, range: 150, group: 'smack' };
    const across = inscatter(lamp, { x: 15, y: -12, z: 0 }, { x: 0, y: 1, z: 0 }, 100, o);
    const along = inscatter(lamp, { x: -3, y: 1.5, z: 0 }, { x: 0.995, y: -0.0998, z: 0 }, 100, o);
    expect(along[2]).toBeGreaterThan(3 * across[2]);
    expect(across[2]).toBeGreaterThan(across[0] * 5);
    const at = lampAt(lamp, { x: 10, y: 0, z: 0 }, o);
    expect(at[2]).toBeGreaterThan(at[1]);
    expect(at[0]).toBeLessThan(at[2] * 0.1);
    // Exposure 1: a white surface 10 m down a smack flood is mid-bright in the blue (0.2-1.5 after its albedo / pi).
    expect((0.8 / Math.PI) * at[2]).toBeGreaterThan(0.2);
    expect((0.8 / Math.PI) * at[2]).toBeLessThan(1.5);
    expect(LAMP_GAIN).toBeGreaterThan(0);
  });

  it('lamp layouts: the station floods under its spheres, the foot round the mouth, shaft lamps every 25 m on the wall; the nearest chosen', () => {
    for (const id of ['europa', 'enceladus']) {
      const { w, env } = wellAt(id);
      const site = lampSiteOf(w, env);
      const L = stationLamps(site);
      const st = L.filter((l) => l.group === 'station' && l.kW === FLOODS.sphere);
      expect(st.length).toBe(w.station.spheres.length);
      for (const l of st) expect(l.d.z).toBeLessThan(-0.8);
      const foot = L.filter((l) => l.group === 'foot');
      expect(foot.length).toBe(4);
      for (const l of foot) expect(Math.hypot(l.p.x, l.p.y)).toBeGreaterThan(w.bore / 2);
      const hall = L.filter((l) => l.group === 'hall');
      for (const l of hall) expect(l.p.z).toBeGreaterThan(env.topZ);
      const sh = shaftLamps(site, 500, 0, env.topZ - 40);
      expect(sh.length).toBeGreaterThan(8);
      for (const l of sh) {
        expect(Math.hypot(l.p.x, l.p.y)).toBeLessThan(w.bore / 2);
        expect(l.p.z % 25).toBe(0);
      }
      const o = opticsOf(w.record);
      const near = chooseLamps([...L, ...sh], { x: 0, y: 0, z: 480 }, o, 6);
      expect(near.every((l) => l.group === 'shaft')).toBe(true);
      const under = chooseLamps([...L, ...sh], { x: -26, y: 10, z: -30 }, o, 6);
      expect(under.some((l) => l.group === 'station')).toBe(true);
    }
  });

  it('every view is framed in free water (eye and smack clear of ice and station) at both wells', () => {
    for (const id of ['europa', 'enceladus']) {
      const { w, env } = wellAt(id);
      const site = lampSiteOf(w, env);
      for (const v of OCEAN_VIEWS) {
        const s = oceanShot(v, { ...site, topZ: env.topZ, floorAt: env.floorAt });
        if (v !== 'well') expect(env.free(s.eye.x, s.eye.y, s.eye.z), `${id} ${v} eye`).toBeGreaterThan(0.5);
        if (s.smack) expect(env.free(s.smack.p.x, s.smack.p.y, s.smack.p.z), `${id} ${v} smack`).toBeGreaterThan(3.2);
      }
    }
  });
});

// ---------------------------------------------------------------- software previews

/** Narkowicz's ACES fit, then sRGB. */
const tone = (x0: number) => {
  const x = x0 * WATER_EXPOSURE;
  const y = Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
  const c = Math.min(1, y);
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
};

function trace(name: string, id: string, W: number, H: number): Uint8Array {
  const { w, env } = wellAt(id);
  const site = lampSiteOf(w, env);
  const shot = oceanShot(name as (typeof OCEAN_VIEWS)[number], { ...site, topZ: env.topZ, floorAt: env.floorAt });
  const o: Optics = opticsOf(w.record);
  const lamps: Lamp[] = [...stationLamps(site), ...shaftLamps(site, shot.eye.z, 0, env.topZ - 40)];
  let smackQ: [number, number, number, number] | null = null, smackP: V3 | null = null;
  if (shot.smack) {
    smackQ = attitude(shot.smack.heading, shot.smack.pitch ?? 0);
    smackP = shot.smack.p;
    for (const l of SMACK_LAMPS) {
      const p = qrotate(smackQ, vec3(l.p.x, l.p.y, l.p.z), vec3()), d = qrotate(smackQ, vec3(l.d.x, l.d.y, l.d.z), vec3());
      lamps.push({ ...l, p: { x: smackP.x + p.x, y: smackP.y + p.y, z: smackP.z + p.z }, d, colour: LED, range: 140, group: 'smack' });
    }
  }
  const e = shot.eye;
  const f0 = { x: shot.look.x - e.x, y: shot.look.y - e.y, z: shot.look.z - e.z };
  const fm = Math.hypot(f0.x, f0.y, f0.z);
  const fw = { x: f0.x / fm, y: f0.y / fm, z: f0.z / fm };
  const rt0 = { x: fw.y, y: -fw.x, z: 0 }, rm = Math.hypot(rt0.x, rt0.y) || 1;
  const rt = { x: rt0.x / rm, y: rt0.y / rm, z: 0 };
  const up = { x: rt.y * fw.z - rt.z * fw.y, y: rt.z * fw.x - rt.x * fw.z, z: rt.x * fw.y - rt.y * fw.x };
  // The eye's own lamp, a little above it, along the view.
  lamps.push({ p: { x: e.x + up.x * 1.5, y: e.y + up.y * 1.5, z: e.z + up.z * 1.5 }, d: fw, inner: 14, outer: 30, kW: FLOODS.eye, colour: LED, range: 100, group: 'eye' });
  const near = chooseLamps(lamps, e, o, 12);
  const WHITE_BALANCE = whiteBalance(o, fm);
  const sdSmack = (x: number, y: number, z: number) => {
    if (!smackP || !smackQ) return 1e9;
    const inv: [number, number, number, number] = [-smackQ[0], -smackQ[1], -smackQ[2], smackQ[3]];
    const q = qrotate(inv, vec3(x - smackP.x, y - smackP.y, z - smackP.z), vec3());
    const cx = Math.max(-13, Math.min(12.5, q.x));
    return Math.hypot(q.x - cx, q.y, q.z) - 3.2;
  };
  const sdf = (x: number, y: number, z: number) => Math.min(env.free(x, y, z), sdSmack(x, y, z));
  const fov = Math.tan((50 * Math.PI) / 360), out = new Uint8Array(W * H * 4);
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const sx = ((px + 0.5) / W * 2 - 1) * fov * (W / H), sy = (1 - (py + 0.5) / H * 2) * fov;
      const d0 = { x: fw.x + rt.x * sx + up.x * sy, y: fw.y + rt.y * sx + up.y * sy, z: fw.z + rt.z * sx + up.z * sy };
      const dm = Math.hypot(d0.x, d0.y, d0.z), v = { x: d0.x / dm, y: d0.y / dm, z: d0.z / dm };
      let t = 0.3, hit = false;
      for (let i = 0; i < 160 && t < 220; i++) {
        const dist = sdf(e.x + v.x * t, e.y + v.y * t, e.z + v.z * t);
        if (dist < 0.02) { hit = true; break; }
        t += Math.max(0.03, dist * 0.6);
      }
      const col: RGB = [0, 0, 0];
      const jit = ((px * 0.06711056 + py * 0.00583715) % 1 * 52.9829189) % 1;
      for (const l of near) {
        const s = inscatter(l, e, v, hit ? t : 220, o, 6, jit);
        col[0] += s[0]; col[1] += s[1]; col[2] += s[2];
      }
      if (hit) {
        const p = { x: e.x + v.x * t, y: e.y + v.y * t, z: e.z + v.z * t };
        const h = 0.05;
        const n0 = { x: sdf(p.x + h, p.y, p.z) - sdf(p.x - h, p.y, p.z), y: sdf(p.x, p.y + h, p.z) - sdf(p.x, p.y - h, p.z), z: sdf(p.x, p.y, p.z + h) - sdf(p.x, p.y, p.z - h) };
        const nm = Math.hypot(n0.x, n0.y, n0.z) || 1, n = { x: n0.x / nm, y: n0.y / nm, z: n0.z / nm };
        const ice = Math.abs(p.z - env.ceilingAt(p.x, p.y)) < 0.6 || (Math.hypot(p.x, p.y) > w.bore / 2 - 0.3 && p.z > -0.5);
        const alb: RGB = ice ? [0.62, 0.8, 0.95] : sdSmack(p.x, p.y, p.z) < 0.1 ? [0.75, 0.75, 0.73] : [0.72, 0.72, 0.7];
        const T = transmit(o.view, t);
        for (const l of near) {
          const L = lampAt(l, p, o);
          const lx = l.p.x - p.x, ly = l.p.y - p.y, lz = l.p.z - p.z, lm = Math.hypot(lx, ly, lz);
          const nl = (n.x * lx + n.y * ly + n.z * lz) / lm;
          const wrap = ice ? Math.max(0, (nl + 0.5) / 1.5) : Math.max(0, nl);
          const F = fillAt(l, p, nl, o);
          for (let c = 0; c < 3; c++) col[c] += (alb[c] / Math.PI) * (L[c] * wrap + F[c]) * T[c] + (ice ? [0.05, 0.3, 0.6][c] * L[c] * 0.12 * T[c] : 0);
        }
      }
      const k = (py * W + px) * 4;
      out[k] = tone(col[0] * WHITE_BALANCE[0]); out[k + 1] = tone(col[1] * WHITE_BALANCE[1]); out[k + 2] = tone(col[2] * WHITE_BALANCE[2]); out[k + 3] = 255;
    }
  }
  return out;
}

const OUT = process.env.UNDERWATER_PREVIEW;
describe.skipIf(!OUT)('underwater previews (software)', () => {
  it('writes the views', () => {
    mkdirSync(OUT!, { recursive: true });
    for (const id of ['europa']) {
      for (const v of (process.env.UNDERWATER_VIEWS ?? 'station,under,ceiling,lamps,mouth,well').split(',')) {
        writeFileSync(`${OUT}/${id}-${v}.png`, encodePNG(480, 300, trace(v, id, 480, 300)));
      }
    }
  }, 600000);
});
