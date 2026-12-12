import { describe, expect, it } from 'vitest';
import { vec3 } from './kepler';
import { SOL } from './sol';
import { System } from './system';
import {
  AIR_RULES, MATERIALS, PACKET_AERO, SUTTON_GRAVES, aeroForce, airHere, airOf, density, expAir, newForce, pressure, soundSpeed, steadyLimit,
  suttonGraves, tauberSutton, temperature, trimAxes, type AeroShape,
} from './aero';
import { NO_PUSH, coldSkin, flyAir, newSample, sampleAt, type AirCtx } from './airflight';

const sol = new System(SOL);
const def = (id: string) => sol.get(id).def;

describe('atmospheres', () => {
  it('Sol airs reproduce their reference values at the ground (or 1 bar)', () => {
    const cases: [string, number, number, number][] = [
      // body, density kg/m^3, temperature K, pressure Pa (fact sheets)
      ['earth', 1.225, 288.15, 101325],
      ['mars', 0.0153, 214, 636],
      ['venus', 65, 737, 9.2e6],
      ['titan', 5.24, 93.6, 146700],
      ['jupiter', 0.16, 165, 1e5],
      ['saturn', 0.19, 134, 1e5],
      ['uranus', 0.42, 76, 1e5],
      ['neptune', 0.45, 72, 1e5],
      ['pluto', 9.7e-5, 40, 1.15],
      ['triton', 1.24e-4, 38, 1.4],
    ];
    for (const [id, rho, T, p] of cases) {
      const a = airOf(def(id))!;
      expect(a, id).not.toBeNull();
      expect(density(a, 0) / rho, id).toBeCloseTo(1, 1);
      expect(temperature(a, 0), id).toBeCloseTo(T, 0);
      expect(pressure(a, 0) / p, id).toBeCloseTo(1, 1);
    }
    // Earth at the US 1976 table's own heights.
    const e = airOf(def('earth'))!;
    expect(density(e, 50e3)).toBeCloseTo(1.027e-3, 6);
    expect(density(e, 100e3) / 5.604e-7).toBeCloseTo(1, 6);
    expect(soundSpeed(e, 0)).toBeCloseTo(340.3, 0);
    // Venus: about 1 bar near 50 km (VIRA); Titan about 1 mbar at 200 km, 0.1 mbar at 300 (HASI).
    expect(pressure(airOf(def('venus'))!, 50e3) / 1e5).toBeGreaterThan(0.8);
    expect(pressure(airOf(def('venus'))!, 50e3) / 1e5).toBeLessThan(1.3);
    const ti = airOf(def('titan'))!;
    expect(pressure(ti, 200e3)).toBeGreaterThan(40);
    expect(pressure(ti, 200e3)).toBeLessThan(150);
    expect(pressure(ti, 300e3)).toBeGreaterThan(4);
    expect(pressure(ti, 300e3)).toBeLessThan(15);
  });

  it('air tops: where drag is negligible; no air on airless bodies', () => {
    const top = (id: string) => airOf(def(id))!.top / 1e3;
    console.log('air tops (km):', ['earth', 'mars', 'venus', 'titan', 'pluto', 'triton', 'jupiter', 'saturn', 'uranus', 'neptune'].map((id) => `${id} ${top(id).toFixed(0)}`).join(', '));
    expect(top('earth')).toBeGreaterThan(300);
    expect(top('earth')).toBeLessThan(500);
    expect(top('mars')).toBeGreaterThan(150);
    expect(top('mars')).toBeLessThan(260);
    expect(top('titan')).toBeGreaterThan(900);
    expect(top('titan')).toBeLessThan(1500);
    for (const id of ['moon', 'mercury', 'ceres', 'callisto', 'europa', 'phobos', 'sun', 'highdock']) expect(airOf(def(id)), id).toBeNull();
  });

  it('generated worlds: deterministic, pressure scale height R T / (M g) at the ground', () => {
    // Any catalogue planet painted with air.
    const d = { id: 'test-b', name: 'b', kind: 'planet' as const, parent: 'x', mu: 4e14, radius: 6.5e6, color: 0, surface: { kind: 'temperate rocky planet', temp: 280 } };
    const a1 = airOf(d), a2 = airOf({ ...d });
    if (!a1) return; // its roll painted it airless: nothing to check
    expect(a2!.lnRho[10]).toBe(a1.lnRho[10]);
    const g = d.mu / d.radius ** 2;
    const H = (8.314462618 * temperature(a1, 0)) / (a1.M * g);
    // Pressure falls by e in one scale height (density more slowly, as it cools with height).
    expect(100 / Math.log(pressure(a1, 0) / pressure(a1, 100)) / H).toBeCloseTo(1, 2);
  });
});

describe('drag, lift and heating', () => {
  it('the Packet: force areas tail-first, broadside and belly-first as docs/atmospheres.md 1.2', () => {
    const h = airHere(airOf(def('earth'))!, 70e3);
    const v = vec3(7000, 0, 0), up = vec3(0, 0, 1), u = vec3(1, 0, 0);
    const area = (mode: 'tail' | 'broadside' | 'belly') => {
      const nose = vec3(), z = vec3(), F = vec3();
      trimAxes({ mode, bank: 0 }, u, up, nose, z);
      const f = aeroForce(PACKET_AERO, h, v, nose, z, F, newForce());
      return { ...f, F };
    };
    const t = area('tail'), b = area('broadside'), l = area('belly');
    expect(t.dragArea).toBeCloseTo(470 + PACKET_AERO.friction, 0);
    expect(b.dragArea).toBeCloseTo(2700 + PACKET_AERO.friction, 0);
    expect(l.dragArea).toBeGreaterThan(1300);
    expect(l.dragArea).toBeLessThan(1400);
    expect(l.ld).toBeGreaterThan(0.6);
    expect(l.ld).toBeLessThan(0.7);
    expect(l.F.z).toBeGreaterThan(0); // lift up at bank 0
    expect(t.wind.tail).toBeCloseTo(1, 6);
    expect(b.wind.belly).toBeCloseTo(1, 6);
    expect(l.wind.belly).toBeGreaterThan(0.7);
  });

  it('Sutton–Graves spot check, Tauber–Sutton above 9 km/s, skins\' steady limits', () => {
    // 7 km/s at 1e-4 kg/m^3 on a 1 m nose in Earth air: 1.7415e-4 x 0.01 x 3.43e11 = 597 kW/m^2.
    expect(suttonGraves(SUTTON_GRAVES.air, 1e-4, 1, 7000)).toBeCloseTo(597.3e3, -2);
    expect(tauberSutton('air', 1e-4, 1, 8500)).toBe(0);
    expect(tauberSutton('air', 1e-4, 1, 11000)).toBeGreaterThan(1e5);
    expect(steadyLimit('hull') / 1e3).toBeCloseTo(19.7, 0);
    expect(steadyLimit('tiles') / 1e3).toBeCloseTo(357, -1);
    expect(MATERIALS.hull.Tmax).toBe(800);
  });
});

describe('ballistic entry against Allen–Eggers', () => {
  // Gravity off, a flat world (huge radius), exponential air: a straight path at constant angle.
  const H = 7000, rho0 = 1.225, A = 100, m = 1e5, beta = m / A, vE = 7000, gam = (30 * Math.PI) / 180;
  const shape: AeroShape = {
    length: 10, diameter: 10, tail: A, nose: A, cross: A, tailSub: A, noseSub: A, crossSub: A, tailFM: A, noseFM: A, crossFM: A, friction: 0,
    rn: { tail: 1, nose: 1, belly: 1, side: 1 },
  };
  const R = 1e12;
  const ctx: AirCtx = { mu: 0, R, air: expAir({ rho0, H, R, mu: 1, hMax: 200e3 }), w: vec3(), shape, mass: m, skin: { tail: 'ablator', nose: 'ablator', belly: 'ablator', side: 'ablator' } };

  it('peak deceleration, its altitude and speed, and the heating peak, within 0.5%', () => {
    const h0 = 120e3;
    const r = vec3(0, 0, R + h0), v = vec3(vE * Math.cos(gam), 0, -vE * Math.sin(gam));
    const att = { trim: { mode: 'tail' as const, bank: 0 }, q: [0, 0, 0, 1] as [number, number, number, number] };
    // Fly and record.
    let aMax = 0, hAt = 0, vAt = 0, qMax = 0, hQ = 0, vQ = 0;
    const s = newSample();
    const pass = { r: { ...r }, v: { ...v }, t: 0 };
    for (let i = 0; i < 200000 && pass.r.z - R > 0; i++) {
      const dt = 0.01;
      const res = flyAir(ctx, att, pass.r, pass.v, pass.t, { tMax: pass.t + dt, skin: coldSkin(0, 1e9) });
      Object.assign(pass.r, res.r); Object.assign(pass.v, res.v); pass.t = res.t;
      sampleAt(ctx, att, NO_PUSH, pass.r, pass.v, s);
      const a = Math.hypot(s.accel.x, s.accel.y, s.accel.z);
      if (a > aMax) { aMax = a; hAt = s.h; vAt = s.V; }
      const q = Math.sqrt(s.rho) * s.V ** 3;
      if (q > qMax) { qMax = q; hQ = s.h; vQ = s.V; }
      if (s.V < 0.2 * vE) break;
    }
    const sg = Math.sin(gam);
    const aAE = (vE * vE * sg) / (2 * Math.E * H), hAE = H * Math.log((rho0 * H) / (beta * sg));
    const hQAE = H * Math.log((3 * rho0 * H) / (beta * sg));
    console.log(`Allen–Eggers: peak ${(aMax / 9.80665).toFixed(2)} g at ${(hAt / 1e3).toFixed(2)} km (analytic ${(aAE / 9.80665).toFixed(2)} g at ${(hAE / 1e3).toFixed(2)} km); heating peak ${(hQ / 1e3).toFixed(2)} km (analytic ${(hQAE / 1e3).toFixed(2)})`);
    expect(aMax / aAE).toBeCloseTo(1, 2);
    expect(Math.abs(hAt - hAE)).toBeLessThan(0.005 * hAE + 50);
    expect(vAt / (vE * Math.exp(-0.5))).toBeCloseTo(1, 2);
    expect(Math.abs(hQ - hQAE)).toBeLessThan(0.005 * hQAE + 50);
    expect(vQ / (vE * Math.exp(-1 / 6))).toBeCloseTo(1, 2);
    expect(AIR_RULES.wreck).toBe(true);
  });
});
