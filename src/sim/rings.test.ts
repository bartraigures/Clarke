// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stateAt, vec3, type Vec3 } from './kepler';
import { planetShadow, planetShine, regionAt, ringChannels, ringReflectance, ringsFromFile, ringShadow, ringViewDirection, sunElevation, tauAt, type RingFile } from './rings';
import { J2000_UNIX, SATURN_POLE, SATURN_RADII, SOL } from './sol';
import { bodyFrame } from './surface';
import { System } from './system';

const R = ringsFromFile(JSON.parse(readFileSync('public/data/rings_saturn.json', 'utf8')) as RingFile);
const D = Math.PI / 180;
const km = 1e3;
const saturn = SOL.find((b) => b.id === 'saturn')!;
const sunMu = SOL.find((b) => b.id === 'sun')!.mu;
const at = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 1000 - J2000_UNIX;
const angle = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, Math.max(-1, a.x * b.x + a.y * b.y + a.z * b.z))) / D;
const orbitNormal = (i: number, lan: number) => vec3(Math.sin(lan) * Math.sin(i), -Math.cos(lan) * Math.sin(i), Math.cos(i));

/** First radius (km) in [lo, hi] where tau crosses `level`, scanning outwards, going `way` ('down' into a gap or 'up' out of it). */
function crossing(lo: number, hi: number, level: number, way: 'up' | 'down'): number {
  for (let r = lo; r < hi; r += 0.5) {
    const a = tauAt(R, r * km), b = tauAt(R, (r + 0.5) * km);
    if (way === 'down' ? a >= level && b < level : a < level && b >= level) return r + 0.25;
  }
  return NaN;
}

describe('ring profile (public/data/rings_saturn.json, from PDS occultations)', () => {
  it('is compact and covers the D ring to the F ring', () => {
    expect(readFileSync('public/data/rings_saturn.json').length).toBeLessThan(100_000);
    expect(R.inner / km).toBeLessThanOrEqual(67000);
    expect(R.outer / km).toBeGreaterThanOrEqual(141000);
  });

  it('puts edges and gaps where they are measured (within 50 km)', () => {
    // Published radii (Colwell et al. 2009; French et al. 2016; NSSDCA ring fact sheet).
    const cInner = crossing(73000, 76000, 0.01, 'up');
    const bOuter = crossing(117300, 118000, 0.1, 'down'); // = the Cassini Division's inner edge
    const enckeIn = crossing(133000, 133600, 0.1, 'down'), enckeOut = crossing(133590, 134000, 0.1, 'up');
    const keelerIn = crossing(136300, 136510, 0.1, 'down'), keelerOut = crossing(136495, 136700, 0.1, 'up');
    const aOuter = crossing(136600, 137000, 0.1, 'down');
    expect(Math.abs(cInner - 74490)).toBeLessThan(50);
    // The B ring's outer edge is not round: the Mimas 2:1 resonance makes it a two-lobed shape, radius 117,570 km
    // +- about 75 km with longitude (Spitale & Porco 2010). This occultation cut it at about 117,515 km.
    expect(Math.abs(bOuter - 117580)).toBeLessThan(80);
    expect(Math.abs((enckeIn + enckeOut) / 2 - 133590)).toBeLessThan(50);
    expect(Math.abs(enckeOut - enckeIn - 325)).toBeLessThan(30);
    expect(Math.abs((keelerIn + keelerOut) / 2 - 136505)).toBeLessThan(50);
    expect(Math.abs(keelerOut - 136530)).toBeLessThan(50);
    expect(Math.abs(aOuter - 136770)).toBeLessThan(50);
  });

  it('has the regions\' optical depths: thin C ring, opaque B ring core, thin Cassini Division, middling A ring', () => {
    const mean = (a: number, b: number) => { let s = 0, n = 0; for (let r = a; r < b; r += 10) { s += tauAt(R, r * km); n++; } return s / n; };
    expect(mean(76000, 90000)).toBeGreaterThan(0.03);
    expect(mean(76000, 90000)).toBeLessThan(0.2);
    expect(mean(104000, 110000)).toBeGreaterThan(1.3);
    expect(mean(118400, 121000)).toBeLessThan(0.2);
    expect(mean(123000, 133000)).toBeGreaterThan(0.25);
    expect(mean(123000, 133000)).toBeLessThan(1);
    expect(tauAt(R, 133590 * km)).toBeLessThan(0.02); // Encke Gap
    expect(tauAt(R, 200000 * km)).toBe(0);
    expect(regionAt(R, 105000 * km)?.name).toBe('B ring');
  });

  it('colours the C ring and Cassini Division darker and greyer than the A and B rings', () => {
    const { colour } = ringChannels(R);
    const c = (rKm: number) => { const i = Math.round((rKm * km - R.inner) / R.step); return [colour[3 * i], colour[3 * i + 1], colour[3 * i + 2]]; };
    const [cr, , cb] = c(85000), [br, , bb] = c(105000), [ar] = c(128000);
    expect(br).toBeGreaterThan(2 * cr);
    expect(ar).toBeGreaterThan(cr);
    expect(br / bb).toBeGreaterThan(cr / cb); // redder
  });
});

describe("Saturn's real pole and shape", () => {
  it('is the IAU pole: 26.73 deg from the pole of its orbit', () => {
    const el = saturn.elements!;
    expect(Math.abs(angle(SATURN_POLE.pole, orbitNormal(el.i, el.lan)) - 26.73)).toBeLessThan(0.05);
    expect(SATURN_POLE.tilt).toBeCloseTo(28.05, 1); // from the ecliptic pole
    expect(saturn.tilt).toBeCloseTo(SATURN_POLE.tilt, 9);
    expect(saturn.node).toBeCloseTo(SATURN_POLE.node, 9);
  });

  it('turns the body frame onto that pole', () => {
    const sys = new System(SOL);
    const f = bodyFrame(sys.get('saturn'), 1e8);
    expect(angle(f.z, SATURN_POLE.pole)).toBeLessThan(0.01); // degrees: the IAU pole drifts 0.036 deg a century (SATURN_POLE is J2000's)
    expect(Math.abs(f.x.x * f.z.x + f.x.y * f.z.y + f.x.z * f.z.z)).toBeLessThan(1e-12);
    // The Earth's pole leans towards ecliptic longitude 90 deg (+y), as the real one does (it had been mirrored).
    const e = bodyFrame(sys.get('earth'), 0);
    expect(e.z.x).toBeCloseTo(0, 4);
    expect(e.z.y).toBeCloseTo(Math.sin(23.4392911 * D), 4);
  });

  it('is oblate: equatorial 60,268 km, polar 54,364 km', () => {
    expect(saturn.radius).toBe(SATURN_RADII.equatorial);
    expect(saturn.polar).toBe(SATURN_RADII.polar);
    expect(1 - saturn.polar! / saturn.radius).toBeCloseTo(0.098, 3);
  });

  it("keeps Titan's orbit within a degree of Saturn's equator (real: 0.35 deg), and all the big moons", () => {
    for (const id of ['mimas', 'enceladus', 'tethys', 'dione', 'rhea', 'titan', 'hyperion']) {
      const el = SOL.find((b) => b.id === id)!.elements!;
      expect(angle(orbitNormal(el.i, el.lan), SATURN_POLE.pole), id).toBeLessThan(id === 'mimas' ? 1.7 : id === 'tethys' ? 1.3 : id === 'hyperion' ? 1.4 : 1); // (real inclinations now: Mimas 1.57 deg, Tethys 1.09, Hyperion 0.96-1.01 over 2024-2031 in JPL Horizons)
    }
    const ia = SOL.find((b) => b.id === 'iapetus')!.elements!;
    expect(Math.abs(angle(orbitNormal(ia.i, ia.lan), SATURN_POLE.pole) - 15.5)).toBeLessThan(0.5); // its orbit's real tilt to the equator
  });

  const elevation = (t: number) => {
    const p = vec3();
    stateAt(saturn.elements!, sunMu, t, p);
    return sunElevation(p, SATURN_POLE.pole);
  };
  /** The day (seconds from J2000) the Sun crosses the ring plane within a year either side of t. */
  const equinox = (t: number) => {
    let a = t - 365 * 86400, b = t + 365 * 86400;
    expect(Math.sign(elevation(a))).not.toBe(Math.sign(elevation(b)));
    for (let k = 0; k < 60; k++) { const m = (a + b) / 2; if (Math.sign(elevation(m)) === Math.sign(elevation(a))) a = m; else b = m; }
    return a;
  };

  it('puts the ring-plane crossings of the Sun on the real equinoxes (2009-08-11, 2025-05-06)', () => {
    const days = (x: number, y: number) => Math.abs(x - y) / 86400;
    expect(days(equinox(at(2009, 8, 11)), at(2009, 8, 11))).toBeLessThan(20);
    expect(days(equinox(at(2025, 5, 6)), at(2025, 5, 6))).toBeLessThan(20);
    expect(elevation(at(2017, 5, 24))).toBeGreaterThan(26 * D); // northern summer solstice: the north face lit at about 26.7 deg
    const now = elevation(at(2026, 12, 12)) / D; // the south face lit, the Sun about 9 deg below the plane
    expect(now).toBeLessThan(-6);
    expect(now).toBeGreaterThan(-12);
  });
});

describe('shadows', () => {
  const sunAt = (B: number) => vec3(Math.cos(B), 0, Math.sin(B)); // the Sun in planet axes, B above the ring plane
  const sunRadius = 6.957e8 / (9.5 * 1.496e11);
  const eq = SATURN_RADII.equatorial, pol = SATURN_RADII.polar;

  it("Saturn's shadow on the rings reaches sqrt(Req^2 + Rpol^2 cot^2 B) down-Sun", () => {
    for (const B of [5 * D, 10 * D, 27 * D]) {
      const edge = Math.sqrt(eq * eq + (pol / Math.tan(B)) ** 2);
      const s = sunAt(B);
      // The penumbra: the Sun's disc seen from there, stretched across the ring plane by 1/sin B.
      const pen = (1.2 * sunRadius * edge) / Math.sin(B);
      expect(planetShadow(vec3(-(edge - pen), 0, 0), s, eq, pol, sunRadius)).toBe(0);
      expect(planetShadow(vec3(-(edge + pen), 0, 0), s, eq, pol, sunRadius)).toBe(1);
      expect(planetShadow(vec3(-edge, 0, 0), s, eq, pol, sunRadius)).toBeCloseTo(0.5, 1);
    }
    // In late 2026 (B about 9 deg) it crosses all the main rings; at the 2017 solstice (27 deg) it falls short of the A ring.
    expect(planetShadow(vec3(-136000 * km, 0, 0), sunAt(9 * D), eq, pol, sunRadius)).toBe(0);
    expect(planetShadow(vec3(-125000 * km, 0, 0), sunAt(27 * D), eq, pol, sunRadius)).toBe(1);
    // Width across the shadow: a little under one equatorial diameter at this radius.
    expect(planetShadow(vec3(-100000 * km, 0.9 * eq, 0), sunAt(9 * D), eq, pol, sunRadius)).toBe(0);
    expect(planetShadow(vec3(-100000 * km, 1.02 * eq, 0), sunAt(9 * D), eq, pol, sunRadius)).toBe(1);
    // The day side is always lit.
    expect(planetShadow(vec3(100000 * km, 0, 0), sunAt(9 * D), eq, pol, sunRadius)).toBe(1);
  });

  it("the rings' shadow on Saturn: exp(-tau/mu0) where the ray to the Sun crosses the ring plane", () => {
    const B = -20 * D; // Sun south of the plane: the shadow falls on the north
    const s = sunAt(B);
    const from = (crossKm: number, back: number) => vec3(crossKm * km - back * s.x, 0, -back * s.z); // a point on the ray's far side
    const t = (crossKm: number) => ringShadow(R, from(crossKm, 3e7), s);
    expect(t(105000)).toBeLessThan(0.01); // B ring core: black
    const cd = t(119500);
    expect(cd).toBeCloseTo(Math.exp(-tauAt(R, 119500 * km) / Math.sin(20 * D)), 9);
    expect(cd).toBeGreaterThan(0.5); // Cassini Division: a bright line
    expect(t(85000)).toBeGreaterThan(0.5); // C ring: grey
    expect(t(85000)).toBeLessThan(0.99);
    expect(t(133590)).toBeGreaterThan(0.9); // Encke Gap
    expect(t(62000)).toBe(1); // inside the rings
    // The Sun's side of the plane never has the shadow.
    expect(ringShadow(R, vec3(80000 * km, 0, -1000 * km), s)).toBe(1);
    // Near equinox the shadow thins to a line on the equator: a point 2,000 km north of the plane with the Sun 1 deg south sees the ray cross 115,000 km out.
    const s1 = sunAt(-1 * D);
    expect(ringShadow(R, vec3(eq * 0.999, 0, 0.1 * eq), s1)).toBe(1); // well away from the equator: the ray crosses beyond the rings
  });
});

describe('photometry', () => {
  const B = 20 * D, view = 20 * D, phase = 15 * D;
  const mu0 = Math.sin(B), mu = Math.sin(view);
  const iof = (rKm: number, faceSign = 1) => {
    const tau = tauAt(R, rKm * km), reg = regionAt(R, rKm * km)!;
    return ringReflectance(tau, reg.albedo, reg.dust, mu0, faceSign * mu, Math.cos(phase)).iof;
  };

  it('gives published lit-face brightnesses at low phase: B ring the brightest, C ring dark', () => {
    // Cassini and Voyager ring photometry: I/F about 0.4 - 0.6 for the B ring, 0.3 - 0.4 for the A ring, under 0.1 for the C ring.
    expect(iof(105000)).toBeGreaterThan(0.3);
    expect(iof(105000)).toBeLessThan(0.7);
    expect(iof(128000)).toBeGreaterThan(0.15);
    expect(iof(128000)).toBeLessThan(iof(105000));
    expect(iof(85000)).toBeLessThan(0.1);
    expect(iof(85000)).toBeGreaterThan(0.01);
  });

  it('reverses on the unlit face: the C ring and Cassini Division glow, the B ring core is dark', () => {
    expect(iof(85000, -1)).toBeGreaterThan(iof(107000, -1));
    expect(iof(119500, -1)).toBeGreaterThan(iof(107000, -1));
    expect(iof(107000, -1)).toBeLessThan(0.01);
  });

  it('lets the background through by exp(-tau/mu), and scatters forwards in dusty rings', () => {
    const r = ringReflectance(0.5, 0.5, 0, 0.3, 0.25, 0.5);
    expect(r.transmit).toBeCloseTo(Math.exp(-2), 12);
    const back = ringReflectance(0.01, 0.5, 1, 0.3, 0.3, Math.cos(10 * D)).iof, fwd = ringReflectance(0.01, 0.5, 1, 0.3, -0.3, Math.cos(170 * D)).iof;
    expect(fwd).toBeGreaterThan(5 * back);
    // The unlit-face formula is continuous through mu = mu0.
    const a = ringReflectance(0.3, 0.5, 0, 0.3, -0.3, 0).iof, b = ringReflectance(0.3, 0.5, 0, 0.3, -0.30001, 0).iof;
    expect(Math.abs(a - b) / a).toBeLessThan(1e-3);
  });

  it('Saturnshine is a modest fill: a few percent of sunlight at the B ring, falling off outwards and on the night side', () => {
    const s = vec3(1, 0, 0);
    const day = planetShine(vec3(100000 * km, 0, 0), s, SATURN_RADII.equatorial, 0.47).share;
    const night = planetShine(vec3(-100000 * km, 0, 0), s, SATURN_RADII.equatorial, 0.47).share;
    const far = planetShine(vec3(136000 * km, 0, 0), s, SATURN_RADII.equatorial, 0.47).share;
    expect(day).toBeGreaterThan(0.01);
    expect(day).toBeLessThan(0.1);
    expect(far).toBeLessThan(day);
    expect(night).toBeLessThan(0.01 * day);
  });
});

describe('debug views (space.rings.view)', () => {
  it('puts the eye on the right face and side', () => {
    const pole = SATURN_POLE.pole;
    // A direction in the ring plane (pole x the system x axis), and the Sun 5 deg south of the plane along it.
    const e = vec3(0, pole.z, -pole.y), l = Math.hypot(e.y, e.z);
    const s = vec3(-Math.sin(5 * D) * pole.x, (Math.cos(5 * D) * e.y) / l - Math.sin(5 * D) * pole.y, (Math.cos(5 * D) * e.z) / l - Math.sin(5 * D) * pole.z);
    const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
    const side = Math.sign(dot(s, pole));
    expect(Math.sign(dot(ringViewDirection('lit', pole, s), pole))).toBe(side);
    expect(Math.sign(dot(ringViewDirection('unlit', pole, s), pole))).toBe(-side);
    expect(Math.sign(dot(ringViewDirection('ringshadow', pole, s), pole))).toBe(-side);
    expect(Math.abs(dot(ringViewDirection('edge', pole, s), pole))).toBeLessThan(1e-12);
    expect(dot(ringViewDirection('shadow', pole, s), s)).toBeLessThan(-0.6);
    expect(Math.hypot(...Object.values(ringViewDirection('shadow', pole, s)))).toBeCloseTo(1, 12);
  });
});
