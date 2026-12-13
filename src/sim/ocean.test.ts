import { describe, expect, it } from 'vitest';
import { SOL, type BodyDef } from './sol';
import {
  BAR, RHO_ICE, boreCost, columnDepth, columnPressure, freezingPoint, gravityOf, icePressure, oceanOf, oceanRule, pressures,
  shellAt, surfaceDensity, waterDensity, waterline, wellHeatLoss, wellRefusal, wellSpot, surfaceTemp,
} from './ocean';

const by = (id: string) => SOL.find((d) => d.id === id)!;
/** Sol without its published records: what the generic rule makes of it. */
const bare: BodyDef[] = SOL.map((d) => ({ ...d, ocean: undefined }));
const rule = (id: string) => oceanRule(bare.find((d) => d.id === id)!, bare);

describe('ocean records and pressure (O0)', () => {
  it("Europa: 241 bar under 20 km of ice, 13.6 bar a km, about 1,200 bar at the floor", () => {
    const p = pressures(by('europa'), by('europa').ocean!);
    expect(p.ceiling / BAR).toBeCloseTo(241, 0);
    expect(p.perKm / BAR).toBeGreaterThan(13.4);
    expect(p.perKm / BAR).toBeLessThan(13.9);
    expect(p.floor / BAR).toBeGreaterThan(1150);
    expect(p.floor / BAR).toBeLessThan(1260);
  });

  it("Enceladus: 3 km of ice and 3 bar at the south polar terrain, 25 km and 26 bar elsewhere", () => {
    const e = by('enceladus'), rec = e.ocean!;
    expect(shellAt(rec, e.radius, -80, 30)).toBeCloseTo(3000, -1);
    expect(shellAt(rec, e.radius, 0, 0)).toBe(25e3);
    const s = pressures(e, rec, -80, 30);
    expect(s.ceiling / BAR).toBeCloseTo(3.1, 1);
    expect(s.perKm / BAR).toBeCloseTo(1.15, 1);
    expect(pressures(e, rec).ceiling / BAR).toBeCloseTo(26, 0);
  });

  it('the water column: pressure and depth are inverses, and near rho g z for a short one', () => {
    const rec = { salinity: 35 };
    const g = 1.315, P0 = 241e5;
    for (const z of [1, 100, 10e3, 70e3]) expect(columnDepth(rec, g, P0, columnPressure(rec, g, P0, z))).toBeCloseTo(z, 4);
    expect(columnPressure(rec, g, P0, 10) - P0).toBeCloseTo(waterDensity(rec, P0) * g * 10, 0);
    expect(surfaceDensity(rec)).toBeCloseTo(1027.3, 1);
    // Compressed by about 1% per 230 bar.
    expect(waterDensity(rec, 231e5) / surfaceDensity(rec)).toBeCloseTo(1.0102, 3);
  });

  it('the waterline: 2.3 km down on Europa, 1.15 km on Enceladus with a 1 bar hall (gravity is weak there)', () => {
    const eu = by('europa'), en = by('enceladus');
    const zE = waterline(eu.ocean!, gravityOf(eu), 20e3, BAR);
    expect(zE).toBeGreaterThan(2250);
    expect(zE).toBeLessThan(2380);
    const zN = waterline(en.ocean!, gravityOf(en), 3000, BAR);
    expect(zN).toBeGreaterThan(1100);
    expect(zN).toBeLessThan(1200);
    // Without the hall's air the ice term alone: about h (1 - rho_ice / rho_water).
    const z0 = waterline(en.ocean!, gravityOf(en), 3000, 0);
    expect(z0).toBeCloseTo(3000 * (1 - RHO_ICE / surfaceDensity(en.ocean!)), -1);
    // The column from the waterline weighs what the ice weighs.
    expect(columnPressure(eu.ocean!, gravityOf(eu), BAR, 20e3 - zE)).toBeCloseTo(icePressure(gravityOf(eu), 20e3), -2);
  });

  it('freezing point: about -3.7 C under Europa (pressure and salt)', () => {
    expect(freezingPoint(241e5, 35)).toBeCloseTo(269.5, 1);
    expect(freezingPoint(BAR, 0)).toBe(273.15);
  });
});

describe('the generic rule against Sol (docs/oceans.md 2.3)', () => {
  it('Europa calibrates at 20 km; Enceladus, Ganymede, Titan, Dione, Callisto within 0.6-1.6 of the published middle', () => {
    expect(rule('europa').shell).toBeCloseTo(20e3, -2);
    const published: Record<string, number> = { enceladus: 22.5e3, ganymede: 150e3, titan: 75e3, dione: 100e3, callisto: 165e3 };
    for (const [id, mid] of Object.entries(published)) {
      const r = rule(id).shell / mid;
      expect(r, id).toBeGreaterThan(0.58);
      expect(r, id).toBeLessThan(1.6);
    }
  });

  it('floors: rock under Europa, Enceladus, Dione; high-pressure ice under Ganymede, Titan, Callisto', () => {
    for (const id of ['europa', 'enceladus', 'dione']) expect(rule(id).floor, id).toBe('rock');
    for (const id of ['ganymede', 'titan', 'callisto']) expect(rule(id).floor, id).toBe('ice');
  });

  it("misses Mimas (a young ocean, not settled) and freezes Triton and Pluto solid (no tides now)", () => {
    expect(rule('mimas').shell).toBeLessThan(10e3);
    expect(Number.isNaN(rule('triton').shell)).toBe(true);
    expect(Number.isNaN(rule('pluto').shell)).toBe(true);
    // The Moon and Mercury: too warm or no water.
    expect(oceanOf(by('moon'), SOL)).toBeNull();
    expect(oceanOf(by('mercury'), SOL)).toBeNull();
  });

  it('Sol keeps its published records; a body without one gets the rule (a Europa twin: tidal, so a thin spot)', () => {
    expect(oceanOf(by('europa'), SOL)).toBe(by('europa').ocean);
    const twin: BodyDef = { ...by('europa'), id: 'twin', name: 'Twin', ocean: undefined };
    const rec = oceanOf(twin, [...SOL, twin])!;
    expect(rec.rule).toBe(true);
    expect(rec.shell).toBeCloseTo(20e3, -3); // (its surface temperature is sunlight's, not the photograph's)
    expect(rec.thinAt).toBeDefined();
    expect(rec.shellMin).toBeCloseTo(rec.shell / 6, 0);
    expect(wellSpot(rec)!.lat).toBe(rec.thinAt!.lat > 0 ? 80 : -80);
    expect(wellRefusal(twin, rec)).toBeNull();
  });

  it('surface temperatures: photographs, then sunlight on ice', () => {
    expect(surfaceTemp(by('europa'), SOL)).toBe(102);
    const t = surfaceTemp(by('enceladus'), SOL);
    expect(t).toBeGreaterThan(65);
    expect(t).toBeLessThan(85);
  });
});

describe('where wells go, and what one costs', () => {
  it('Europa and Enceladus take wells; Mimas could (next); Ganymede, Titan, Dione are too deep; Callisto and Triton not certain', () => {
    for (const id of ['europa', 'enceladus', 'mimas']) expect(wellRefusal(by(id), oceanOf(by(id), SOL)), id).toBeNull();
    for (const id of ['ganymede', 'titan', 'dione', 'callisto', 'triton', 'moon']) expect(wellRefusal(by(id), oceanOf(by(id), SOL)), id).not.toBeNull();
  });

  it("Europa's 20 km bore: about 12 days and 0.4 kg of caloric with a 1 GW probe; 10-30 MW to keep it open", () => {
    const eu = by('europa'), rec = eu.ocean!;
    const c = boreCost(20e3, 12, 102, rec.Tb);
    expect(c.days).toBeGreaterThan(10);
    expect(c.days).toBeLessThan(14);
    expect(c.caloric).toBeGreaterThan(0.35);
    expect(c.caloric).toBeLessThan(0.45);
    expect(c.rate).toBeCloseTo(0.02, 2);
    const W = wellHeatLoss(20e3, waterline(rec, gravityOf(eu), 20e3, BAR), 12, 102, rec.Tb, 1);
    expect(W).toBeGreaterThan(10e6);
    expect(W).toBeLessThan(30e6);
    // Older wells lose less (the ice round them has warmed).
    expect(wellHeatLoss(20e3, 2300, 12, 102, rec.Tb, 10)).toBeLessThan(W);
  });
});
