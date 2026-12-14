// Strips at bases (docs/wings.md 4.6, W3): every base on a world where the
// gig flies has one, from data; on the apron's flat plane, clear of the
// base's works and pads; none where she cannot fly; never NaN on generated
// worlds.
import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { SOL } from './sol';
import { systemSites, groundFor } from './worldground';
import { BASE_KEEPOUT } from './baseworks';
import { offsetLatLon } from './surface';
import { onStrip, stripFigures, stripFor, wingSiteRefusal, lineUp, STRIP } from './strips';
import { buildStarSystem } from './starsystem';
import type { Catalogue } from './stars';

const sites = systemSites({ defs: SOL });
const def = (id: string) => SOL.find((d) => d.id === id)!;

describe('wings W3: strips at bases', () => {
  it('Earth\'s and Titan\'s bases each have a strip; airless and thin-air worlds none', () => {
    const lines: string[] = [];
    for (const s of sites) {
      const d = def(s.body), st = stripFor(s, d);
      lines.push(`${s.name} (${d.name}): ${st ? `${st.length} m at ${st.bearing} deg, ${Math.hypot(st.east, st.north).toFixed(0)} m from the middle (roll ${st.figures.takeOffRoll.toFixed(0)} / ${st.figures.landingRoll.toFixed(0)} m)` : `none: ${wingSiteRefusal(d, s.groundRadius) ?? 'no room'}`}`);
      const flies = !wingSiteRefusal(d, s.groundRadius);
      if (flies) expect(st).not.toBeNull();
      else expect(st).toBeNull();
    }
    console.log(lines.join('\n'));
    for (const id of ['earth', 'titan']) expect(sites.filter((s) => s.body === id).every((s) => stripFor(s, def(id)))).toBe(true);
    for (const id of ['moon', 'mars', 'ceres', 'callisto']) expect(sites.filter((s) => s.body === id).some((s) => stripFor(s, def(id)))).toBe(false);
    expect(wingSiteRefusal(def('mars'), def('mars').radius)).toMatch(/stall \d+ m\/s/);
  });

  it('a strip lies on the apron\'s plane, clear of the works and pads, its ends on it', () => {
    for (const s of sites) {
      const d = def(s.body), st = stripFor(s, d);
      if (!st) continue;
      const ground = groundFor(d, sites);
      const half = st.length / 2 + STRIP.overrun;
      const ue = Math.sin((st.bearing * Math.PI) / 180), un = Math.cos((st.bearing * Math.PI) / 180);
      let lo = Infinity, hi = -Infinity;
      for (let k = -half; k <= half; k += half / 10) {
        const e = st.east + ue * k, n = st.north + un * k;
        expect(Math.hypot(e, n)).toBeLessThan(s.level.apron);
        for (const b of BASE_KEEPOUT) expect(e >= b[0] && e <= b[2] && n >= b[1] && n <= b[3]).toBe(false);
        for (const p of s.pads) expect(Math.hypot(e - p.east, n - p.north)).toBeGreaterThan(p.radius);
        const q = offsetLatLon(s.lat, s.lon, e, n, s.groundRadius);
        const g = ground(q.lat, q.lon);
        lo = Math.min(lo, g); hi = Math.max(hi, g);
        expect(onStrip(st, s, q.lat, q.lon)).toBe(true);
      }
      expect(hi - lo).toBeLessThan(0.2); // flat to the tangent plane's own rise (d^2 / 2R)
      const q = offsetLatLon(s.lat, s.lon, st.east + un * 100, st.north - ue * 100, s.groundRadius);
      expect(onStrip(st, s, q.lat, q.lon)).toBe(false);
      const l = lineUp(st, (st.bearing + 170) % 360);
      expect(Math.abs(((l.heading - st.bearing + 540) % 360) - 180)).toBeCloseTo(180, 5);
    }
  });

  it('lengths from her figures: Earth about a kilometre, Titan under one', () => {
    const e = stripFigures(def('earth'), 0)!, t = stripFigures(def('titan'), 0)!;
    console.log(`Earth: roll ${e.takeOffRoll.toFixed(0)} / ${e.landingRoll.toFixed(0)} m, lift-off ${e.liftOff.toFixed(0)}, touchdown ${e.touchdown.toFixed(0)} m/s, strip ${e.length} m; Titan ${t.takeOffRoll.toFixed(0)} / ${t.landingRoll.toFixed(0)} m, strip ${t.length} m`);
    expect(e.length).toBeGreaterThanOrEqual(800);
    expect(e.length).toBeLessThanOrEqual(1600);
    expect(t.length).toBeLessThanOrEqual(800);
  });

  it('generated systems: a strip wherever she flies at a base, never NaN, always on its apron', () => {
    const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
    cat.stars.forEach((s, i) => (s.index = i));
    let bases = 0, strips = 0;
    for (const star of cat.stars.filter((s) => s.pc !== null).sort((a, b) => a.pc! - b.pc!).slice(1, 40)) {
      const defs = buildStarSystem(cat, star);
      for (const s of systemSites({ defs, star: { index: star.index, pc: star.pc } })) {
        const d = defs.find((x) => x.id === s.body);
        if (!d) throw new Error(`${s.name} on ${s.body}: not among ${defs.map((x) => x.id).join(' ')}`);
        bases++;
        const st = stripFor(s, d);
        if (!st) continue;
        strips++;
        expect(Number.isFinite(st.length) && Number.isFinite(st.east) && Number.isFinite(st.north)).toBe(true);
        expect(Math.hypot(st.east, st.north) + st.length / 2).toBeLessThan(s.level.apron);
      }
    }
    console.log(`${bases} generated bases, ${strips} with strips`);
    expect(bases).toBeGreaterThan(10);
  });

  it('decided from data: no world named in the code', () => {
    const src = readFileSync('src/sim/strips.ts', 'utf8');
    for (const w of ['earth', 'titan', 'venus', 'mars', 'Holdfast', 'Marline']) expect(src.toLowerCase().includes(`'${w.toLowerCase()}'`)).toBe(false);
  });
});
