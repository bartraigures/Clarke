// The crash surface of an oblate body (sim/spheroid.ts): Saturn's 1 bar level is a spheroid,
// 60,268 km at the equator and 54,364 km at the poles. Crashing, the "below the surface"
// tests, the orbit planners' checks and the air's heights all use it.
import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { SOL } from './sol';
import { System } from './system';
import { Ship, findEvent } from './ship';
import { belowSurface, heightOver, lowestHeight, poleOf, surfaceImpact, surfaceRadius } from './spheroid';
import { airHeight, type AirCtx } from './airflight';
import { bodyFrame } from './surface';

const T0 = 9.3e8;
const sys = new System(SOL);
sys.update(T0);
const saturn = sys.get('saturn');
const def = saturn.def;
const pole = poleOf(def);
const f = bodyFrame(saturn, T0);
const eqDir = f.x; // a direction in the equator
const along = (d: Vec3, r: number): Vec3 => vec3(d.x * r, d.y * r, d.z * r);

/** An orbit with periapsis rp (m) in direction `at`, apoapsis ra, moving along `dir` there. */
function orbit(at: Vec3, dir: Vec3, rp: number, ra: number) {
  const a = (rp + ra) / 2, vp = Math.sqrt(def.mu * (2 / rp - 1 / a));
  return elementsFromState(along(at, rp), along(dir, vp), def.mu, T0);
}

describe('Saturn as a spheroid', () => {
  it('has its 1 bar radii at the poles and the equator, and the pole of its frame', () => {
    expect(def.polar).toBe(5.4364e7);
    expect(surfaceRadius(def, along(pole, 1e8))).toBeCloseTo(5.4364e7, -1);
    expect(surfaceRadius(def, along(eqDir, 1e8))).toBeCloseTo(6.0268e7, -1);
    expect(Math.hypot(pole.x - f.z.x, pole.y - f.z.y, pole.z - f.z.z)).toBeLessThan(4e-4); // the frame's IAU pole drifts 0.036 deg a century from the fixed J2000 one
  });

  it('is below the surface over the pole only under 54,364 km, over the equator under 60,268 km', () => {
    expect(belowSurface(def, along(pole, 55000e3))).toBe(false);
    expect(belowSurface(def, along(pole, 54000e3))).toBe(true);
    expect(belowSurface(def, along(eqDir, 59000e3))).toBe(true);
    expect(belowSurface(def, along(eqDir, 61000e3))).toBe(false);
    expect(heightOver(def, along(pole, 57000e3))).toBeCloseTo(57000e3 - 54364e3, -1);
  });

  it('a polar orbit passing 57,000 km from the centre over the pole does not hit; the same orbit over the equator does', () => {
    const polar = orbit(pole, eqDir, 57000e3, 400000e3);
    const equatorial = orbit(eqDir, f.y, 57000e3, 400000e3);
    // From six hours before periapsis, coming in.
    const ePolar = findEvent(saturn, polar, T0 - 6 * 3600);
    const eEq = findEvent(saturn, equatorial, T0 - 6 * 3600);
    expect(ePolar.kind).not.toBe('impact');
    expect(eEq.kind).toBe('impact');
    expect(lowestHeight(def, polar, def.mu)).toBeGreaterThan(1000e3);
    expect(lowestHeight(def, equatorial, def.mu)).toBeLessThan(0);
    // The impact is where the path meets the spheroid (to a metre), before periapsis.
    const p = vec3();
    stateAt(equatorial, def.mu, eEq.t, p);
    expect(Math.abs(heightOver(def, p))).toBeLessThan(1);
  });

  it('a slanting orbit dipping to 57,500 km at 50 degrees north meets the spheroid where a brute-force search does', () => {
    const lat = (50 * Math.PI) / 180;
    const at = vec3(Math.cos(lat) * eqDir.x + Math.sin(lat) * pole.x, Math.cos(lat) * eqDir.y + Math.sin(lat) * pole.y, Math.cos(lat) * eqDir.z + Math.sin(lat) * pole.z);
    const el = orbit(at, f.y, 57500e3, 300000e3);
    const t = surfaceImpact(def, el, def.mu, T0);
    // Brute force: step the orbit a second at a time from well before.
    let tb: number | null = null;
    const p = vec3();
    const tp = t === null ? T0 : t;
    for (let s = tp - 4000; s < tp + 4000; s += 1) {
      stateAt(el, def.mu, s, p);
      if (belowSurface(def, p)) { tb = s; break; }
    }
    if (t === null) expect(tb).toBeNull();
    else expect(Math.abs(t - tb!)).toBeLessThan(1.5);
  });

  it('loses a ship falling at the pole near the polar 1 bar level, not at the equatorial radius', () => {
    const r0 = (d: Vec3, rp: number) => along(d, rp);
    // Straight down, 1 km/s: free flight stepping meets the surface by the spheroid test.
    for (const [dir, side, r] of [[pole, eqDir, 55000e3], [eqDir, pole, 61000e3]] as const) {
      const s = new Ship(saturn, elementsFromState(r0(dir, r), vec3(-dir.x * 1000 + side.x * 50, -dir.y * 1000 + side.y * 50, -dir.z * 1000 + side.z * 50), def.mu, T0), T0);
      let t = T0;
      while (!s.crashed && t < T0 + 3600) { t += 5; s.advance(t); }
      expect(s.crashed).toBe(true);
      const h = Math.hypot(s.r.x, s.r.y, s.r.z);
      // She went down to (or burnt up just above) the 1 bar level of that latitude, not the equatorial sphere.
      expect(h).toBeLessThan(dir === pole ? 54600e3 : 60800e3);
      expect(h).toBeGreaterThan(dir === pole ? 54000e3 : 60000e3);
    }
  });

  it('measures heights in the air over the spheroid', () => {
    const ctx = { R: def.radius, oblate: def } as unknown as AirCtx;
    expect(airHeight(ctx, along(pole, 55364e3), 55364e3)).toBeCloseTo(1000e3, -1);
    expect(airHeight({ ...ctx, oblate: undefined }, along(pole, 55364e3), 55364e3)).toBeCloseTo(55364e3 - 60268e3, -1);
  });
});
