// The sky and the ground style for any world with air, from its data alone
// (render/airsky.ts skyOf, render/grounddetail.ts groundStyle): Sol's worlds
// and generated exoplanets alike, nothing made by hand.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SOL, type BodyDef } from '../sim/sol';
import { buildStarSystem, estimateStar } from '../sim/starsystem';
import type { Catalogue } from '../sim/stars';
import { airSeverity, landability, seaAt, seaColour, worldOf } from '../sim/worldground';
import { airOf } from '../sim/aero';
import { LUT_H, LUT_W, fillSkyLut, lutRow, skyOf, skyRadiance, starTint, type SkyGas } from './airsky';
import { GROUND_FLOOR, groundStyle, liftGround } from './grounddetail';

const sol = (id: string) => SOL.find((d) => d.id === id)!;
const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const zenith = (s: SkyGas, R: number, h: number, muSun = 0.9) => skyRadiance(s, R, h, 1, muSun, muSun);

describe('the sky from any air', () => {
  it('Earth: blue at noon, darker with height, black above the air; red near the sun at sunset; still blue overhead at dusk; dark at night', () => {
    const s = skyOf(sol('earth'))!, R = sol('earth').radius;
    expect(s.kind).toBe('aerosol');
    const [r, g, b] = zenith(s, R, 0, 0.8); // the sun 37 deg from the zenith
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
    expect(lum(zenith(s, R, 10e3))).toBeLessThan(lum(zenith(s, R, 0)));
    expect(lum(zenith(s, R, 30e3))).toBeLessThan(0.2 * lum(zenith(s, R, 0)));
    expect(lum(zenith(s, R, 120e3))).toBeLessThan(1e-4 * lum(zenith(s, R, 0)));
    const sunset = skyRadiance(s, R, 0, 0.05, 0.0, 0.99);
    expect(sunset[0]).toBeGreaterThan(sunset[2]);
    const dusk = skyRadiance(s, R, 0, 1, -0.02, -0.02);
    expect(dusk[2]).toBeGreaterThan(dusk[0]); // the blue hour (ozone's Chappuis band), not olive
    expect(lum(skyRadiance(s, R, 0, 1, -0.3, -0.3))).toBeLessThan(1e-3);
  });

  it('Mars dusty butterscotch, Titan orange haze, Venus yellow-white cloud: from their air records', () => {
    const mars = skyOf(sol('mars'))!, titan = skyOf(sol('titan'))!, venus = skyOf(sol('venus'))!;
    expect([mars.kind, titan.kind, venus.kind]).toEqual(['dust', 'organic', 'cloud']);
    const m = zenith(mars, sol('mars').radius, 0);
    expect(m[0]).toBeGreaterThan(m[1]);
    expect(m[1]).toBeGreaterThan(m[2]);
    const t = zenith(titan, sol('titan').radius, 0);
    expect(t[0]).toBeGreaterThan(t[2]);
    const v = zenith(venus, sol('venus').radius, 50e3);
    expect(v[0]).toBeGreaterThan(0.9 * v[1]);
    expect(v[2]).toBeLessThan(v[0]);
  });

  it('a red dwarf\'s light is red, a hot star\'s blue-white (luminance 1)', () => {
    const m = starTint(3200), f = starTint(7500);
    expect(m[0]).toBeGreaterThan(m[2]);
    expect(f[2]).toBeGreaterThan(f[0]);
    expect(lum(m)).toBeCloseTo(1, 5);
    const s = skyOf(sol('earth'), 3200)!;
    expect(s.sun[0]).toBeGreaterThan(s.sun[2]);
  });
});

describe('generated worlds with air: landability, sky and ground, all from their data', () => {
  const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
  const near = cat.stars.filter((s) => s.pc !== null).sort((a, b) => a.pc! - b.pc!);
  const found: { def: BodyDef; starK: number }[] = [];
  for (const star of near.slice(0, 300)) {
    for (const def of buildStarSystem(cat, star)) {
      if (def.kind === 'star' || !airOf(def) || airSeverity(def) !== 'thick') continue;
      if (!landability(def, { rating: 'thick' }).ground) continue;
      found.push({ def, starK: estimateStar(star).temp });
    }
    if (found.length >= 6) break;
  }

  it('finds thick-air worlds the Lighter may land on, or is told why not', () => {
    expect(found.length).toBeGreaterThanOrEqual(3);
    let open = 0;
    for (const { def } of found) {
      const L = landability(def, { rating: 'thick', accel: 30 });
      if (L.landable) open++;
      else expect(L.reason.length).toBeGreaterThan(5);
      // The thin-rated pinnace is always refused there, saying it is the air.
      expect(landability(def, { rating: 'thin' }).needsAtmosphere || !landability(def, { rating: 'thin' }).landable).toBe(true);
    }
    expect(open).toBeGreaterThan(0);
  });

  it('gives each a finite, sensible sky (blue-ish Rayleigh or a haze colour), black above its air', () => {
    for (const { def, starK } of found) {
      const s = skyOf(def, starK)!;
      expect(s).not.toBeNull();
      const z = zenith(s, def.radius, 0);
      for (const c of z) expect(Number.isFinite(c)).toBe(true);
      expect(lum(z)).toBeGreaterThan(1e-3);
      expect(lum(z)).toBeLessThan(5);
      const top = airOf(def)!.top;
      expect(lum(zenith(s, def.radius, top))).toBeLessThan(1e-3 * lum(z) + 1e-6);
    }
  });

  it('chooses a ground style from type, temperature and air (scrub or soil with snow on wet worlds, sand on thick-air deserts)', () => {
    for (const { def } of found) {
      const w = worldOf(def)!, st = groundStyle(def);
      if (w.type === 'temperate' || w.type === 'ocean') {
        expect(['scrub', 'soil']).toContain(st.primary);
        expect(st.secondaryMaterial).toBe('snow');
      }
      if (w.type === 'desert') expect(st.primary).toBe('sand');
    }
    expect(groundStyle(sol('earth')).primary).toBe('scrub');
    expect(groundStyle(sol('mars')).primary).toBe('dust');
  });

  it('knows open sea on painted wet worlds from their ground, and on photographed ones from the picture\'s colour', () => {
    const wet = found.find(({ def }) => worldOf(def)!.sea && !worldOf(def)!.photo);
    if (wet) {
      let sea = 0, land = 0;
      for (let lat = -60; lat <= 60; lat += 10) for (let lon = -180; lon < 180; lon += 10) (seaAt(wet.def, lat, lon) ? sea++ : land++);
      expect(sea).toBeGreaterThan(0);
      expect(land).toBeGreaterThan(0);
    }
    expect(seaAt(sol('earth'), 0, -30)).toBeNull(); // Earth: from the photograph
    expect(seaAt(sol('mars'), 0, 0)).toBe(false);
    expect(seaColour(30 / 255, 59 / 255, 117 / 255)).toBe(true); // Earth's Atlantic in the map
    expect(seaColour(76 / 255, 92 / 255, 70 / 255)).toBe(false); // the coast at Holdfast Landing
    expect(seaColour(0.95, 0.95, 0.97)).toBe(false); // ice or cloud
  });
});

describe("the sky's lookup table", () => {
  // The shader's lookup on the CPU: bilinear between the table's samples.
  const lookup = (t: Float32Array, mu: number, phi: number): number[] => {
    const x = (phi / Math.PI) * (LUT_W - 1), y = lutRow(mu) * (LUT_H - 1);
    const i = Math.min(LUT_W - 2, Math.floor(x)), j = Math.min(LUT_H - 2, Math.floor(y)), fx = x - i, fy = y - j;
    const at = (a: number, b: number, c: number) => t[4 * (b * LUT_W + a) + c];
    return [0, 1, 2].map((c) => (1 - fy) * ((1 - fx) * at(i, j, c) + fx * at(i + 1, j, c)) + fy * ((1 - fx) * at(i, j + 1, c) + fx * at(i + 1, j + 1, c)));
  };

  it('matches the full sum (Earth at noon, low sun and dusk; Mars; Titan) away from the sun', () => {
    const t = new Float32Array(LUT_W * LUT_H * 4);
    const cases: [string, number, number][] = [['earth', 0, 0.8], ['earth', 0, 0.1], ['earth', 0, -0.03], ['earth', 8e3, 0.4], ['mars', 0, 0.5], ['titan', 0, 0.6]];
    let worst = 0, ms = 0;
    for (const [id, h, muSun] of cases) {
      const s = skyOf(sol(id))!, R = sol(id).radius;
      const t0 = performance.now();
      fillSkyLut(s, R, h, muSun, t);
      ms = Math.max(ms, performance.now() - t0);
      const sinS = Math.sqrt(1 - muSun * muSun);
      for (let k = 0; k < 400; k++) {
        const mu = 0.02 + 0.98 * ((k * 0.618) % 1), phi = Math.PI * ((k * 0.377) % 1);
        const cosT = mu * muSun + Math.sqrt(1 - mu * mu) * sinS * Math.cos(phi);
        if (cosT > 0.9) continue; // the sun's own glare is smoothed by the table's columns
        const want = skyRadiance(s, R, h, mu, muSun, cosT), got = lookup(t, mu, phi);
        const err = Math.abs(lum(got) - lum(want)) / Math.max(lum(want), 1e-6);
        worst = Math.max(worst, err);
      }
    }
    console.log(`sky table: worst ${(100 * worst).toFixed(1)} %, made in ${ms.toFixed(1)} ms`);
    expect(worst).toBeLessThan(0.05);
  });
});

describe('ground under an air', () => {
  const lin = (c: number) => ((c / 255 + 0.055) / 1.055) ** 2.4;
  it("lifts a dark map colour seen from orbit (Earth's land near Holdfast) to land's albedo, leaving bright ground and hue alone", () => {
    const land = liftGround([lin(76), lin(92), lin(70)]);
    expect(lum(land)).toBeGreaterThanOrEqual(GROUND_FLOOR - 1e-9);
    expect(lum(land)).toBeLessThan(0.25);
    expect(land[1]).toBeGreaterThan(land[0]); // still green
    const sand = [lin(200), lin(170), lin(130)] as [number, number, number];
    expect(liftGround(sand)).toEqual(sand);
    // Never more than the cap: black stays dark.
    expect(lum(liftGround([0.005, 0.005, 0.005]))).toBeLessThan(0.02);
  });
});
