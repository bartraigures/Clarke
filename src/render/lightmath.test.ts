// The light on the ground as arithmetic (render/lightmath.ts): regolith's
// reflection with its opposition surge, the bounce from the ground round
// about, planetshine.
import { describe, expect, it } from 'vitest';
import { SOL, type BodyDef } from '../sim/sol';
import {
  BOUNCE_MAX, BOUNCE_MIN, LAMBERT, NORM_SUN, PHOTOMETRY, bondAlbedo, bounceFill, lambertPhase, meanOverViews, photometryNorm, planetshine, regolithFactor, surge,
} from './lightmath';

const def = (id: string) => SOL.find((d) => d.id === id)!;
const sin = (deg: number) => Math.sin((deg * Math.PI) / 180);

describe('regolith', () => {
  it('Lambert figures give exactly Lambert', () => {
    for (const [mu0, mu, g] of [[0.3, 0.1, 0.2], [1, 1, 1], [0.05, 0.9, -0.5]]) expect(regolithFactor(mu0, mu, g, LAMBERT)).toBe(1);
  });
  it('averaged over every view of level ground at the normalising sun, as bright as Lambert; near that at other suns', () => {
    for (const p of Object.values(PHOTOMETRY)) {
      expect(meanOverViews(NORM_SUN, p)).toBeCloseTo(1, 3);
      // Higher and lower suns: the Lommel-Seeliger share brightens low suns (capped) and dims high ones, against Lambert.
      for (const e of [4, 40, 70]) {
        const m = meanOverViews(e, p);
        expect(m).toBeGreaterThan(0.6);
        expect(m).toBeLessThan(1.6);
      }
    }
  });
  it('the opposition surge: looking straight down-sun the regolith about twice as bright as 20 deg off it', () => {
    const p = PHOTOMETRY.regolith, mu0 = sin(30);
    // Same facet, same mu: phase 0 against phase 20 deg.
    const at0 = regolithFactor(mu0, mu0, 1, p), at20 = regolithFactor(mu0, mu0, Math.cos((20 * Math.PI) / 180), p);
    expect(at0 / at20).toBeGreaterThan(1.5);
    expect(at0 / at20).toBeLessThan(2.2);
    // Half its height at tan(g / 2) = h.
    const gh = 2 * Math.atan(p.h);
    expect(surge(Math.cos(gh), p)).toBeCloseTo(p.B0 / 2, 6);
    // Ice and soil: weaker.
    expect(surge(1, PHOTOMETRY.ice)).toBeLessThan(surge(1, p));
    expect(surge(1, PHOTOMETRY.soil)).toBeLessThan(surge(1, PHOTOMETRY.ice));
  });
  it('flattens a full disc: the limb near the centre\'s brightness, not Lambert\'s cosine', () => {
    const p = PHOTOMETRY.regolith;
    // Full phase: sun behind the eye, mu0 = mu.
    const centre = 1 * regolithFactor(1, 1, 1, p), limb = 0.2 * regolithFactor(0.2, 0.2, 1, p);
    expect(limb / centre).toBeGreaterThan(0.45); // Lambert: 0.2
    expect(limb / centre).toBeLessThan(1.05);
  });
  it('normalisation is cached and finite', () => {
    const n = photometryNorm(PHOTOMETRY.regolith);
    expect(Number.isFinite(n.c) && n.c > 0).toBe(true);
    expect(Number.isFinite(n.K) && n.K > 0).toBe(true);
    expect(photometryNorm(PHOTOMETRY.regolith)).toBe(n);
  });
});

describe('ground bounce', () => {
  it('from the local albedo: dark basalt little, bright ice much, clamped', () => {
    expect(bounceFill(0.07)).toBeLessThan(bounceFill(0.6));
    expect(bounceFill(0)).toBe(BOUNCE_MIN);
    expect(bounceFill(5)).toBe(BOUNCE_MAX);
    // Lunar regolith's map near the old constant (0.15).
    expect(bounceFill(0.17)).toBeGreaterThan(0.1);
    expect(bounceFill(0.17)).toBeLessThan(0.2);
  });
});

describe('planetshine', () => {
  const AU = 1.496e11;
  it('the phase function: 1 full, 1/pi at quarter, 0 new', () => {
    expect(lambertPhase(0)).toBeCloseTo(1, 9);
    expect(lambertPhase(Math.PI / 2)).toBeCloseTo(1 / Math.PI, 9);
    expect(lambertPhase(Math.PI)).toBeCloseTo(0, 9);
  });
  it('full Earth on the Moon: about 5e-5 of the sunlight; less at quarter; none with Earth below the horizon', () => {
    const earth = { pos: { x: 0, y: 0, z: 0 }, radius: 6.371e6, albedo: bondAlbedo(def('earth')) };
    const moon = { pos: { x: 3.844e8, y: 0, z: 0 }, radius: 1.7374e6 };
    // Sun beyond the Moon (Earth full as seen from the Moon's near side).
    const sun = { x: AU, y: 0, z: 0 };
    const eyeNear = { x: moon.pos.x - moon.radius - 2, y: 0, z: 0 }; // sub-Earth point
    const full = planetshine(eyeNear, sun, earth, moon);
    expect(full.share).toBeGreaterThan(3e-5);
    expect(full.share).toBeLessThan(8e-5);
    expect(full.dir.x).toBeCloseTo(-1, 6);
    const quarter = planetshine(eyeNear, { x: moon.pos.x, y: AU, z: 0 }, earth, moon);
    expect(quarter.share).toBeLessThan(full.share * 0.5);
    // The far side: Earth behind the Moon.
    const far = planetshine({ x: moon.pos.x + moon.radius + 2, y: 0, z: 0 }, sun, earth, moon);
    expect(far.share).toBe(0);
    // On the limb as seen from Earth (Earth on the horizon): about half its disc up.
    const limbEye = { x: moon.pos.x, y: moon.radius + 2, z: 0 };
    const limb = planetshine(limbEye, sun, earth, moon);
    expect(limb.share).toBeGreaterThan(0);
    expect(limb.share).toBeLessThan(full.share);
  });
  it('Bond albedos near the measured ones, from type and air alone', () => {
    expect(bondAlbedo(def('moon'))).toBeCloseTo(0.12, 2);
    expect(bondAlbedo(def('earth'))).toBeCloseTo(0.3, 2);
    expect(bondAlbedo(def('venus'))).toBeGreaterThan(0.6);
    expect(bondAlbedo(def('europa'))).toBeGreaterThan(0.45);
    expect(bondAlbedo(def('titan'))).toBeLessThan(0.3);
    const gen = { id: 'gen-x', name: 'x', kind: 'planet', parent: 'x', mu: 1e17, radius: 7e7, color: 0xffffff } as BodyDef;
    expect(bondAlbedo(gen)).toBeCloseTo(0.34, 2);
    expect(bondAlbedo(def('jupiter'))).toBeCloseTo(0.34, 2);
  });
});
