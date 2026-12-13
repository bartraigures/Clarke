// Wings, stage W0 (docs/wings.md): the gig's coefficients and trimmed polar,
// stall and best-glide speeds on each world against the plan's figures, the
// envelope of any world from its data (never NaN), refusals with numbers.
import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { SOL, type BodyDef } from './sol';
import { airOf, density, heightOfPressure, soundSpeed } from './aero';
import { GIG, bestGlideSpeed, fullFlap, liftSlope, localG, polarOf, section, stallSpeed, trimFor, liftDragAt, wingEnvelope, type Section } from './wing';
import { airClassOf } from './worldground';
import './airbreather'; // the envelope's engine figures (hover, top speed)

const def = (id: string) => SOL.find((d) => d.id === id)!;
/** A level: height over the mean radius (km), or for a giant a pressure (bar). */
function at(id: string, km: number | null, bar?: number) {
  const d = def(id), a = airOf(d)!;
  const h = bar !== undefined ? heightOfPressure(a, bar * 1e5) : km! * 1e3;
  const rho = density(a, h), W = GIG.mass * localG(d, h);
  return { d, a, h, rho, W, sound: soundSpeed(a, h) };
}

describe('wings W0: coefficients', () => {
  it('lift slope: Helmbold below Mach 0.9 (2 pi at infinite aspect, Prandtl-Glauert), Ackeret above 1.2, no NaN anywhere', () => {
    expect(liftSlope(1e6, 0, 0) / (2 * Math.PI)).toBeCloseTo(1, 3);
    // A = 9.66 at Mach 0: 2 pi A / (2 + sqrt(A^2 + 4)) = 5.12.
    expect(liftSlope(9.66, 0, 0)).toBeCloseTo(5.116, 2);
    expect(liftSlope(9.66, 0, 0.6)).toBeGreaterThan(liftSlope(9.66, 0, 0));
    expect(liftSlope(9.66, 0, 2)).toBeCloseTo(4 / Math.sqrt(3), 6);
    for (let M = 0; M < 6; M += 0.01) expect(Number.isFinite(liftSlope(9.66, 0.3, M))).toBe(true);
  });

  it('a section: linear, rounded to CLmax, then down to the flat plate; any angle, never NaN', () => {
    const s: Section = { CL: 0, CD: 0, sep: 0 };
    let peak = 0;
    for (let d = -200; d <= 200; d += 0.25) {
      section((d * Math.PI) / 180, 5.1, 1.34, 0.008, 0.041, s);
      expect(Number.isFinite(s.CL) && Number.isFinite(s.CD)).toBe(true);
      expect(s.CD).toBeGreaterThan(0);
      peak = Math.max(peak, s.CL);
    }
    expect(peak).toBeCloseTo(1.34, 3);
    section(Math.PI / 2, 5.1, 1.34, 0.008, 0.041, s);
    expect(s.CD).toBeCloseTo(1.2 + 0.008, 6); // broadside: the flat plate
  });

  it('the gig (a flying wing): trimmed CLmax 1.04 clean and 1.2 with full slats, best L/D 15.1 (docs/wings.md 2.1), a 4-7% static margin, elevons near neutral in cruise', () => {
    const clean = polarOf(GIG, 0, 0.2), flaps = polarOf(GIG, fullFlap(GIG), 0.2);
    console.log(`gig: CLmax clean ${clean.clMax.toFixed(3)} (alpha ${(clean.alphaMax * 57.3).toFixed(1)} deg), flaps ${flaps.clMax.toFixed(3)}; L/D max ${polarOf(GIG, 0, 0.3).ldMax.toFixed(2)} at CL ${polarOf(GIG, 0, 0.3).clBest.toFixed(3)}`);
    expect(clean.clMax).toBeGreaterThan(1.0);
    expect(clean.clMax).toBeLessThan(1.08);
    expect(flaps.clMax).toBeGreaterThan(1.15);
    expect(flaps.clMax).toBeLessThan(1.25);
    expect(Math.abs(polarOf(GIG, 0, 0.3).ldMax / 15.1 - 1)).toBeLessThan(0.03);
    // A tailless wing: no tail surfaces at all.
    expect(GIG.surfaces.some((s) => s.kind === 'htail')).toBe(false);
    // Static margin: -dCm/dCL at a trimmed cruise (Earth 3 km, 150 m/s).
    const rho = 0.909, a = 328, V = 150, W = GIG.mass * 9.79;
    const t = trimFor(GIG, rho, a, V, W, 0);
    expect(t.ok).toBe(true);
    const q = 0.5 * rho * V * V;
    const hi = liftDragAt(GIG, rho, a, V, t.alpha + 0.01, t.elev, 0), lo = liftDragAt(GIG, rho, a, V, t.alpha - 0.01, t.elev, 0);
    const sm = ((hi.My - lo.My) / (q * GIG.sref * GIG.cref)) / ((hi.L - lo.L) / (q * GIG.sref));
    console.log(`static margin ${(sm * 100).toFixed(1)}% of the mean chord; trim alpha ${(t.alpha * 57.3).toFixed(2)} deg, elevator ${t.elev.toFixed(3)}`);
    expect(sm).toBeGreaterThan(0.04);
    expect(sm).toBeLessThan(0.07);
    expect(Math.abs(t.elev)).toBeLessThan(0.3);
  });
});

describe('wings W0: stall and best-glide speeds per world (docs/wings.md 3.3)', () => {
  // [world, km or null, bar, stall clean, stall flaps, best L/D speed]
  const cases: [string, number | null, number | undefined, number, number, number | null][] = [
    ['earth', 0, undefined, 44.5, 41.4, 86],
    ['earth', 8, undefined, 68, 63, 132],
    ['venus', 54, undefined, 46, 43, 89],
    ['titan', 0, undefined, 8, 7.4, 15.5],
    ['titan', 40, undefined, 21, 19.6, 41],
    ['mars', 0, undefined, 244, 227, null],
    ['uranus', null, 3, 49, 46, 96],
    ['saturn', null, 5, 63, 59, 123],
    ['jupiter', null, 1, 186, 173, 361],
  ];
  for (const [id, km, bar, sc, sf, ld] of cases) {
    it(`${id} ${km !== null ? `${km} km` : `${bar} bar`}: stall ${sc} / ${sf} m/s${ld ? `, best L/D ${ld}` : ''} (within 4%)`, () => {
      const L = at(id, km, bar);
      const c = stallSpeed(GIG, 0, L.rho, L.W), f = stallSpeed(GIG, fullFlap(GIG), L.rho, L.W), b = bestGlideSpeed(GIG, L.rho, L.W);
      console.log(`${id} ${km ?? `${bar} bar`}: stall ${c.toFixed(1)} / ${f.toFixed(1)}, best L/D ${b.toFixed(1)} m/s (plan ${sc} / ${sf} / ${ld})`);
      // The plan's figures are rounded to the m/s: allow 4% (and 1 m/s for Titan's slow ones).
      const near = (x: number, want: number) => expect(Math.abs(x - want)).toBeLessThan(Math.max(1, 0.04 * want));
      near(c, sc);
      near(f, sf);
      if (ld) near(b, ld);
    });
  }
});

describe('wings W0: the envelope of any world', () => {
  it('Sol: flyable on Earth, Venus\'s cloud level, Titan, Uranus and Saturn; not on Mars or Jupiter, with the number', () => {
    for (const id of ['earth', 'venus', 'titan', 'uranus', 'neptune', 'saturn']) expect(wingEnvelope(def(id)).flyable, id).toBe(true);
    for (const id of ['mars', 'jupiter', 'pluto', 'triton']) {
      const e = wingEnvelope(def(id));
      expect(e.flyable, id).toBe(false);
      expect(e.refusal, id).toMatch(/\d/);
    }
    expect(wingEnvelope(def('mars')).refusal).toMatch(/air too thin, stall 2[23]\d m\/s \(Mach 1\.0\)/);
    expect(wingEnvelope(def('moon')).flyable).toBe(false);
    // Venus: flyable only well up (the ground is too hot and crushing): from her 5 bar rating, about 37 km, up.
    const v = wingEnvelope(def('venus'));
    expect(v.band![0]).toBeGreaterThan(30e3);
    expect(v.levels.find((l) => l.h === v.band![0])!.p).toBeLessThanOrEqual(5e5 * (1 + 1e-9));
    // Earth: from the ground up to about 13 km (slats stall 90 m/s).
    const e = wingEnvelope(def('earth'));
    expect(e.band![0]).toBe(0);
    expect(e.band![1]).toBeGreaterThan(11e3);
    expect(e.band![1]).toBeLessThan(15e3);
    for (const id of ['earth', 'venus', 'titan', 'saturn', 'uranus', 'mars', 'jupiter']) {
      const w = wingEnvelope(def(id));
      console.log(`${id}: ${w.flyable ? `flyable ${(w.band![0] / 1e3).toFixed(1)}-${(w.band![1] / 1e3).toFixed(1)} km` : w.refusal}; ref ${(w.ref!.h / 1e3).toFixed(1)} km ${(w.ref!.p / 1e5).toFixed(2)} bar, hover T/W ${w.hoverTW.toFixed(2)}, ceiling ${(w.ceiling / 1e3).toFixed(1)} km`);
    }
  });

  it('200 generated thick-air worlds: never NaN; most flyable; refusals give numbers', () => {
    let thick = 0, flyable = 0, hover = 0;
    for (let i = 0; i < 600 && thick < 200; i++) {
      const T = 180 + ((i * 37) % 300);
      const R = 3.0e6 + ((i * 7919) % 6000) * 1e3, g = 4 + ((i * 104729) % 90) / 10;
      const d: BodyDef = { id: `wingworld-${i}`, name: `Wingworld ${i}`, kind: 'planet', parent: 'x', mu: g * R * R, radius: R, dayHours: 20 + (i % 30), color: 0, surface: { kind: i % 3 ? 'temperate rocky planet' : 'ocean world', temp: T } };
      if (airClassOf(d) !== 'thick' || !airOf(d)) continue;
      thick++;
      const e = wingEnvelope(d);
      for (const l of e.levels) for (const v of [l.stallClean, l.stallFlaps, l.bestLD, l.hoverTW, l.top]) expect(Number.isFinite(v)).toBe(true);
      if (e.flyable) flyable++;
      else expect(e.refusal).toMatch(/\d/);
      if (e.hover) hover++;
    }
    console.log(`generated thick-air worlds: ${thick}, flyable ${((100 * flyable) / thick).toFixed(0)}%, hover (T/W >= 1.3 at the reference level) ${((100 * hover) / thick).toFixed(0)}%`);
    expect(thick).toBeGreaterThan(60);
    expect(flyable / thick).toBeGreaterThan(0.8);
  });

  it('no world is named in the wing code', () => {
    for (const f of ['wing.ts', 'wingflight.ts', 'airbreather.ts']) {
      let src = '';
      try { src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'); } catch { continue; }
      for (const w of ['earth', 'venus', 'titan', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'triton', 'moon']) expect(src.toLowerCase().includes(`'${w}'`), `${f}: ${w}`).toBe(false);
    }
  });
});
