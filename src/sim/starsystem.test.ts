// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { periapsis } from './kepler';
import type { BodyDef } from './sol';
import { AU, DAY } from './sol';
import { buildStarSystem, estimateStar, parkingOrbit } from './starsystem';
import { describeSpectral, systemOf, type Catalogue, type Star } from './stars';
import { System } from './system';

const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
cat.stars.forEach((s, i) => (s.index = i));
const byName = (name: string) => cat.stars.find((s) => s.name === name || s.des === name)!;

const nearest = cat.stars
  .filter((s) => s.pc !== null)
  .sort((a, b) => a.pc! - b.pc!)
  .slice(0, 60);

const noPlanets = nearest.find((s) => systemOf(cat, s).planets.length === 0) ?? cat.stars.find((s) => systemOf(cat, s).planets.length === 0);
const giant = byName('Arcturus') ?? cat.stars.find((s) => describeSpectral(s.sp).giant);
const whiteDwarf = byName('Gliese 244B') ?? cat.stars.find((s) => describeSpectral(s.sp).dwarfRemnant && (s.lum ?? 1) < 0.05);
const invented = byName('Vega');

/** Checks every system must pass; returns the System for further checks. */
function checkSystem(star: Star): { defs: BodyDef[]; sys: System } {
  const defs = buildStarSystem(cat, star);
  const sys = new System(defs);
  for (const t of [0, 1e6, 3.15e7, 1e9]) {
    sys.update(t);
    for (const b of sys.bodies) {
      expect(Number.isFinite(b.pos.x) && Number.isFinite(b.pos.y) && Number.isFinite(b.pos.z), `${b.def.id} at ${t}`).toBe(true);
    }
  }
  const ids = defs.map((d) => d.id);
  expect(new Set(ids).size).toBe(ids.length);
  const starDef = defs[0];
  expect(starDef.kind).toBe('star');
  expect(starDef.parent).toBeUndefined();
  expect(starDef.id).toBe(`s${star.index}`);
  expect(Number.isFinite(starDef.mu) && starDef.mu > 0).toBe(true);
  expect(Number.isFinite(starDef.radius) && starDef.radius > 0).toBe(true);

  const planets = defs.filter((d) => d.kind === 'planet');
  for (const p of planets) {
    expect(p.parent).toBe(starDef.id);
    expect(periapsis(p.elements!)).toBeGreaterThan(starDef.radius);
    expect(p.mu).toBeGreaterThan(0);
    expect(p.radius).toBeGreaterThan(0);
    expect(Number.isFinite(p.dayHours!)).toBe(true);
  }
  // Neighbouring orbits do not cross.
  const sorted = [...planets].sort((a, b) => a.elements!.a - b.elements!.a);
  for (let k = 1; k < sorted.length; k++) {
    const i = sorted[k - 1].elements!, o = sorted[k].elements!;
    expect(i.a * (1 + i.e)).toBeLessThan(o.a * (1 - o.e));
  }

  const stations = defs.filter((d) => d.kind === 'station');
  expect(stations.length).toBeGreaterThanOrEqual(1);
  expect(stations.length).toBeLessThanOrEqual(2);
  for (const s of stations) {
    expect(s.mu).toBe(0);
    expect(['drum', 'spine']).toContain(s.design);
    const host = sys.get(s.parent!);
    if (host.parent) expect(host.soi).toBeGreaterThan(0);
    expect(periapsis(s.elements!)).toBeGreaterThan(host.def.radius);
    expect(s.elements!.a * (1 + s.elements!.e)).toBeLessThan(host.soi);
  }

  const park = parkingOrbit(defs);
  const host = sys.get(park.parentId);
  expect(park.parentId).toBe(stations[0].parent);
  expect(park.a).toBeGreaterThan(1.5 * host.def.radius);
  expect(park.a).toBeLessThanOrEqual(0.5 * host.soi);
  if (host.parent) expect(park.a).toBeGreaterThan(stations[0].elements!.a);
  return { defs, sys };
}

/** Ratio of the catalogue period to the one the star's mu gives, for real planets with both. */
function periodRatios(star: Star, defs: BodyDef[]): number[] {
  const real = systemOf(cat, star).planets.filter((p) => p.real && p.a && p.period);
  const out: number[] = [];
  for (const p of real) {
    const d = defs.find((x) => x.name === p.name);
    if (!d) continue;
    const mu = defs[0].mu + d.mu;
    const a = p.a! * AU;
    out.push(p.period! / ((2 * Math.PI * Math.sqrt((a * a * a) / mu)) / DAY));
  }
  return out;
}

describe('buildStarSystem', () => {
  it('gets the Sun right from luminosity and temperature', () => {
    const sun: Star = { index: 99999, name: 'Test Sun', des: 'Test Sun', ids: [], con: '', dir: [1, 0, 0], pc: 10, mag: 0, abs: 4.83, ci: 0.65, sp: 'G2V', lum: 1, teff: 5772 };
    const defs = buildStarSystem({ stars: [sun], planets: {} }, sun);
    expect(Math.abs(defs[0].mu / 1.32712440018e20 - 1)).toBeLessThan(0.1);
    expect(Math.abs(defs[0].radius / 6.957e8 - 1)).toBeLessThan(0.1);
    // The same through the visual-luminosity path (no teff).
    const v = estimateStar({ ...sun, teff: undefined, ci: null, sp: 'G2V' });
    expect(Math.abs(v.mass - 1)).toBeLessThan(0.1);
  });

  it('builds Proxima Centauri with its real planets', () => {
    const star = byName('Proxima Centauri');
    const { defs } = checkSystem(star);
    expect(defs[0].name).toBe('Proxima Centauri');
    expect(defs.some((d) => d.name === 'Proxima Cen b')).toBe(true);
    const est = estimateStar(star);
    const used = defs[0].mu / 1.32712440018e20;
    console.log(`Proxima: photometric mass ${est.photometricMass.toFixed(3)}, dynamical ${used.toFixed(3)} (${((est.photometricMass / used - 1) * 100).toFixed(1)}%), L_bol ${est.lum.toExponential(2)}`);
    for (const r of periodRatios(star, defs)) expect(Math.abs(r - 1)).toBeLessThan(0.01);
  });

  it('agrees with Kepler for real planets, and reports the photometric mass error', () => {
    const lines: string[] = [];
    for (const name of ['Proxima Centauri', 'Tau Cet', 'Epsilon Ind', 'Gliese 876', "Barnard's Star", 'Lalande 21185', 'Ross 128', "Teegarden's Star"]) {
      const star = byName(name);
      if (!star) continue;
      const defs = buildStarSystem(cat, star);
      const est = estimateStar(star);
      const used = defs[0].mu / 1.32712440018e20;
      const ratios = periodRatios(star, defs);
      // Period error the photometric mass alone would have given: P ∝ M^-1/2.
      lines.push(`${name}: photometric ${est.photometricMass.toFixed(3)} vs dynamical ${used.toFixed(3)} Msun (${((est.photometricMass / used - 1) * 100).toFixed(0)}%, periods off by ~${((Math.sqrt(used / est.photometricMass) - 1) * 100).toFixed(1)}%)`);
      for (const r of ratios) expect(Math.abs(r - 1)).toBeLessThan(0.01);
    }
    console.log(lines.join('\n'));
  });

  it('builds a star with invented planets', () => {
    expect(systemOf(cat, invented).real).toBe(false);
    const { defs } = checkSystem(invented);
    expect(defs.filter((d) => d.kind === 'planet').length).toBeGreaterThan(0);
  });

  it('builds a star with no planets, putting the station round the star', () => {
    expect(noPlanets).toBeDefined();
    const { defs } = checkSystem(noPlanets!);
    const st = defs.find((d) => d.kind === 'station')!;
    expect(st.parent).toBe(defs[0].id);
    const L = estimateStar(noPlanets!).lum;
    expect(st.elements!.a / (AU * Math.sqrt(L))).toBeCloseTo(1, 6);
    expect(parkingOrbit(defs).parentId).toBe(defs[0].id);
  });

  it('builds a giant and a white dwarf', () => {
    expect(describeSpectral(giant.sp).giant).toBe(true);
    const g = checkSystem(giant).defs[0];
    expect(g.radius).toBeGreaterThan(5 * 6.957e8);
    expect(whiteDwarf).toBeDefined();
    const w = checkSystem(whiteDwarf!).defs[0];
    expect(w.mu / 1.32712440018e20).toBeCloseTo(0.6, 2);
    expect(w.radius).toBeLessThan(0.03 * 6.957e8);
  });

  it('builds the 60 nearest stars', () => {
    let empty = 0, starStations = 0;
    for (const s of nearest) {
      const { defs } = checkSystem(s);
      if (!defs.some((d) => d.kind === 'planet')) empty++;
      if (defs.find((d) => d.kind === 'station')!.parent === defs[0].id) starStations++;
    }
    console.log(`60 nearest: ${empty} with no planets, ${starStations} with the station round the star`);
  });

  it('is deterministic', () => {
    for (const s of [byName('Proxima Centauri'), invented, ...nearest.slice(0, 20)]) {
      expect(buildStarSystem(cat, s)).toEqual(buildStarSystem(cat, s));
    }
  });
});
