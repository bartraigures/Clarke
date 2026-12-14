// Air: the atmospheres of bodies, and what flying through them does to a
// ship: drag and lift for her attitude and speed, heating of her faces,
// their temperatures, the loads she feels, and the damage when any of these
// is past what she was built for. Pure functions; SI units, float64.
// docs/atmospheres.md, stage A. The stepping of a ship through air (on and
// off her Kepler rails) is src/sim/airflight.ts; Ship (ship.ts) uses it.
//
// Sources, by part (numbers typed in from memory of the published tables;
// marked CHECK where they should be compared against the source when it is
// to hand):
//   Earth     US Standard Atmosphere 1976: density and temperature, 0-1000 km
//             (mean solar activity above 120 km is a choice: the real upper
//             air swings by factors of several with the solar cycle).
//   Mars      NASA Mars fact sheet (6.36 mbar at the mean radius, about
//             210 K, CO2 95%, M 43.34 g/mol); a mean temperature profile
//             shaped like the Viking entry profiles and Mars-GRAM's
//             low-latitude mean (cooling to about 135 K near 90-100 km, a
//             warm thermosphere above 120 km), integrated hydrostatically.
//             Gives 4.2e-5 kg/m^3 at 60 km, 2.4e-5 at 65, 2.8e-7 at 100 and
//             1.7e-8 at 120, against 1e-7 to 3e-7 at 100 km seen by entry
//             probes and orbiters aerobraking (the upper air changes by
//             factors of 2 to 3 from day to day). The atmospheres plan's
//             worked passes imply about 2.9e-5 at 65 km. CHECK.
//   Venus     NASA Venus fact sheet (92 bar, 737 K, 65 kg/m^3, CO2 96.5%,
//             M 43.45); temperatures after the Venus International
//             Reference Atmosphere (VIRA): 1 bar near 50 km. CHECK above 100 km
//             (day and night thermospheres differ greatly; a mean is taken).
//   Titan     Huygens HASI profile (1.467 bar, 93.6 K at the ground,
//             tropopause 70 K near 44 km, stratopause about 186 K near
//             250 km), Cassini INMS for the upper air (about 150 K, a few
//             1e-10 kg/m^3 near 1,000 km). CHECK.
//   Pluto, Triton  New Horizons and Voyager 2 occultations: 11.5 and 14
//             microbar at the ground, near 40 K, warmer aloft (about 100 K
//             on Pluto at 20-30 km, cooling to 70 K high up). CHECK.
//   Giants    NASA fact sheets at the 1 bar level (the body's radius):
//             temperature, molar mass; a dry adiabat below it, a cold
//             tropopause near 0.1 bar, hot thermospheres (500-1,000 K)
//             high up. Rough above the stratosphere. CHECK.
//   Generated worlds  docs/atmospheres.md 1.1: class from worldground.ts
//             airClassOf, surface pressure rolled from the body's seed,
//             composition from the painted type, a profile shaped like
//             Earth's and Titan's in units of the bottom scale height.
//   Heating   Sutton and Graves (1971), convective at the stagnation point:
//             q = k sqrt(rho / r_n) v^3, k per gas (Earth air 1.7415e-4,
//             CO2/N2 1.9027e-4, H2/He 0.6556e-4). Tauber and Sutton (1991),
//             radiative from the shock layer: q = C r_n^a rho^b f(v), Earth
//             and Mars constants and f(v) tables (W/cm^2). CHECK the f(v)
//             tables. Free-molecular cap: q <= rho v^3 / 2.
//   Shapes    modified Newtonian flow for the hypersonic force areas
//             (docs/atmospheres.md 1.2), spinhab.ts's subsonic ones.
import { vec3, type Vec3 } from './kepler';
import type { BodyDef } from './sol';
import { rng, seedOf } from './paintcore';
import { airClassOf, paintedTypeOf } from './worldground';
import { GIANT_MIX, SOLAR_MIX, condenseDecks, seededMix } from './condense';

const R_GAS = 8.314462618;
const SIGMA = 5.670374419e-8;
const BOLTZMANN = 1.380649e-23;
export const G0 = 9.80665;

// =====================================================================
// 1. Atmospheres
// =====================================================================

/** What the air is made of, for the heating constants. */
export type Gas = 'air' | 'co2' | 'n2' | 'h2he';

/** Sutton–Graves constants, SI (kg^0.5 m^-1 ... giving W/m^2 with rho kg/m^3, r_n m, v m/s). */
export const SUTTON_GRAVES: Record<Gas, number> = { air: 1.7415e-4, co2: 1.9027e-4, n2: 1.7407e-4, h2he: 0.6556e-4 };

export interface Air {
  id: string;
  gas: Gas;
  /** Mean molar mass, kg/mol. */
  M: number;
  /** Ratio of specific heats. */
  gamma: number;
  /** Height of the first table entry over the mean radius, m (negative for the giants: below the 1 bar level). */
  h0: number;
  /** Table spacing, m. */
  dh: number;
  /** ln(density, kg/m^3) and temperature (K) at h0 + i dh. */
  lnRho: Float64Array;
  T: Float64Array;
  /** Air top, m over the mean radius: above it the air is ignored and she rides her rails. */
  top: number;
  /** Mean radius and GM of the body it was made for. */
  R: number;
  mu: number;
  source: string;
  /**
   * Zonal wind (docs/atmospheres.md 1.6), as data: the air's speed along the
   * parallels over and above the body's own turning, m/s at the equator,
   * positive WITH the body's spin (a super-rotation, as Venus's, is
   * positive), against height over the mean radius (km rows). Away from the
   * equator it falls as cos(latitude) (the air turns as a solid shell at
   * each height: Venus's cloud deck nearly does, to about 50 deg). Absent:
   * still air turning with the ground (every world but Venus so far).
   */
  wind?: { h: number[]; u: number[]; source: string };
  /**
   * Cloud decks and haze layers (sim/clouds.ts does their optics), lowest
   * first; absent or empty: no clouds as data (a world whose clouds are only
   * in its picture, as Earth's, or none at all). Each is a slab of uniform
   * extinction between two heights over the mean radius.
   */
  clouds?: CloudLayer[];
  /**
   * No surface beneath (the giants: docs/jupiter.md J0): the 1 bar level is
   * only where the table is anchored, and below it the hydrogen thickens
   * smoothly into hot fluid. A ship there is lost to the crush (sim/giant.ts
   * crushOf), not to the ground; below the table's end she is crushed anyway.
   */
  bottomless?: boolean;
}

/**
 * A cloud deck or haze layer as data: a slab of uniform extinction between
 * `base` and `top` (m over the mean radius), its vertical optical depth
 * `tau` at 550 nm, the extinction's colour (r, g, b at 680, 550, 440 nm, g =
 * 1), the single-scattering albedo per channel, and the asymmetry factor g
 * of its phase function.
 */
export interface CloudLayer {
  name: string;
  base: number;
  top: number;
  tau: number;
  ext: [number, number, number];
  albedo: [number, number, number];
  g: number;
}

/**
 * Venus's clouds (all CHECK: typed in from memory of the published
 * figures, approximate). Heights and optical depths after the Pioneer
 * Venus cloud-particle spectrometer (Knollenberg and Hunten 1980) and the
 * VIRA cloud model (Ragent et al. 1985): lower haze 31-47.5 km (tau about
 * 0.5), lower cloud 47.5-50.5 km (about 9: the largest droplets), middle
 * cloud 50.5-56.5 km (about 8), upper cloud 56.5-70 km (about 9), upper
 * haze 70-90 km (about 0.4): some 27 in all (25-40 quoted at visible
 * wavelengths). Concentrated sulphuric-acid droplets: nearly grey
 * extinction, single-scattering albedo about 0.999 in the red and green;
 * the unknown ultraviolet absorber in the upper cloud takes some blue
 * (albedo about 0.985 at 440 nm there), which is what makes the planet and
 * the light under its clouds yellowish. Chosen so that the whole column
 * reflects about 0.9, 0.85 and 0.65 of red, green and blue light (Venus's
 * spherical albedo, roughly) and lets about 3 % down to the ground (the
 * Venera and Pioneer Venus flux measurements: 2-3 %). Asymmetry factor 0.7-0.8 (Mie, 1-4
 * micron droplets).
 */
const VENUS_CLOUDS: CloudLayer[] = [
  { name: 'lower haze', base: 31e3, top: 47.5e3, tau: 0.5, ext: [0.97, 1, 1.04], albedo: [0.999, 0.999, 0.998], g: 0.72 },
  { name: 'lower cloud', base: 47.5e3, top: 50.5e3, tau: 9, ext: [0.99, 1, 1.01], albedo: [0.9995, 0.999, 0.997], g: 0.82 },
  { name: 'middle cloud', base: 50.5e3, top: 56.5e3, tau: 8, ext: [0.98, 1, 1.02], albedo: [0.9995, 0.999, 0.996], g: 0.78 },
  { name: 'upper cloud', base: 56.5e3, top: 70e3, tau: 9, ext: [0.97, 1, 1.03], albedo: [0.9993, 0.998, 0.985], g: 0.74 },
  { name: 'upper haze', base: 70e3, top: 90e3, tau: 0.4, ext: [0.9, 1, 1.15], albedo: [0.999, 0.998, 0.99], g: 0.7 },
];

/** The height (m over the mean radius) where an air's pressure falls to p, or NaN if it never does within the table. */
export function heightOfPressure(a: Air, p: number): number {
  let lo = a.h0, hi = a.h0 + (a.lnRho.length - 1) * a.dh;
  if (pressure(a, lo) < p || pressure(a, hi) > p) return NaN;
  for (let i = 0; i < 60; i++) {
    const m = 0.5 * (lo + hi);
    if (pressure(a, m) > p) lo = m;
    else hi = m;
  }
  return 0.5 * (lo + hi);
}

/**
 * A generated world's cloud deck, from its air alone: a hot crushing CO2
 * air (ground over 500 K and 10 bar, the rule render/airsky.ts hazeOf uses)
 * carries a sulphuric deck placed by pressure as Venus's is (base near
 * 1.3 bar, top near 0.04 bar), its optical depth scaled from Venus's 27 by
 * the square root of the ground pressure over Venus's 92 bar (no more than
 * 27), with a thin haze above. Other worlds: none (their haze is the sky's
 * exponential haze, render/airsky.ts; water clouds on temperate worlds are
 * not modelled as data).
 */
export function generatedClouds(a: Air, groundTemp: number): CloudLayer[] {
  const p0 = pressure(a, 0);
  if (!(groundTemp > 500 && p0 > 1e6 && a.gas === 'co2')) return [];
  const base = heightOfPressure(a, 1.3e5), top = heightOfPressure(a, 4e3), hazeTop = heightOfPressure(a, 3e2);
  if (!(top > base && base > 0)) return [];
  const k = Math.min(1, Math.sqrt(p0 / 9.2e6));
  const deck: CloudLayer = { name: 'cloud deck', base, top, tau: 26 * k, ext: [0.98, 1, 1.02], albedo: [0.9995, 0.9985, 0.995], g: 0.77 };
  const out = [deck];
  if (hazeTop > top) out.push({ name: 'upper haze', base: top, top: hazeTop, tau: 0.4 * k, ext: [0.9, 1, 1.15], albedo: [0.999, 0.998, 0.99], g: 0.7 });
  return out;
}

/**
 * The air top's density, kg/m^3: where the drag at circular speed on the
 * lightest likely ship (ballistic coefficient 100 kg/m^2) is 1e-6 m/s^2
 * (a Packet loses well under a metre a second a week up there). Above it
 * she rides her rails; below it she is flown through the air.
 */
export const topDensity = (mu: number, R: number) => (2 * 100 * 1e-6) / (mu / R);

const interp = (xs: readonly number[], ys: readonly number[], x: number): number => {
  if (x <= xs[0]) return ys[0];
  const n = xs.length;
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 1;
  while (xs[i] < x) i++;
  const f = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
  return ys[i - 1] + f * (ys[i] - ys[i - 1]);
};

/** Pressure p0 (Pa) at height hBase, a temperature profile T(h): density by hydrostatic integration up and down. */
function hydrostatic(o: {
  id: string; gas: Gas; M: number; gamma: number; R: number; mu: number; p0: number; hBase: number; hLo: number;
  T: (h: number) => number; dh: number; source: string;
}): Air {
  const { M, R, mu, dh } = o;
  const g = (h: number) => mu / ((R + h) * (R + h));
  const rhoTop = topDensity(mu, R);
  // Up from the base: integrate d ln p / dh = -M g / (R_gas T) by the trapezoid rule.
  const up: number[] = [Math.log(o.p0)];
  const Tup: number[] = [o.T(o.hBase)];
  for (let i = 1; i < 200000; i++) {
    const ha = o.hBase + (i - 1) * dh, hb = ha + dh;
    const Ta = o.T(ha), Tb = o.T(hb);
    up.push(up[i - 1] - 0.5 * dh * ((M * g(ha)) / (R_GAS * Ta) + (M * g(hb)) / (R_GAS * Tb)));
    Tup.push(Tb);
    const rho = Math.exp(up[i]) * M / (R_GAS * Tb);
    if (rho < rhoTop * 1e-4 && hb > 0) break;
  }
  const down: number[] = [], Tdown: number[] = [];
  let lnp = Math.log(o.p0);
  for (let h = o.hBase; h - dh >= o.hLo - 1e-6; h -= dh) {
    const Ta = o.T(h), Tb = o.T(h - dh);
    lnp += 0.5 * dh * ((M * g(h)) / (R_GAS * Ta) + (M * g(h - dh)) / (R_GAS * Tb));
    down.push(lnp);
    Tdown.push(Tb);
  }
  const lnP = [...down.reverse(), ...up], Ts = [...Tdown.reverse(), ...Tup];
  const h0 = o.hBase - down.length * dh;
  const lnRho = new Float64Array(lnP.length), T = new Float64Array(lnP.length);
  for (let i = 0; i < lnP.length; i++) {
    T[i] = Ts[i];
    lnRho[i] = lnP[i] + Math.log(M / (R_GAS * Ts[i]));
  }
  return finish({ id: o.id, gas: o.gas, M, gamma: o.gamma, h0, dh, lnRho, T, top: 0, R, mu, source: o.source });
}

/** Set the air top: the lowest height above which the density stays under topDensity. */
function finish(a: Air): Air {
  const lim = Math.log(topDensity(a.mu, a.R));
  let i = a.lnRho.length - 1;
  while (i > 0 && a.lnRho[i] < lim) i--;
  a.top = a.h0 + (i + 1) * a.dh;
  return a;
}

/** A table given as (height, density, temperature) rows, resampled at dh. */
function tabulated(o: { id: string; gas: Gas; M: number; gamma: number; R: number; mu: number; rows: [number, number, number][]; dh: number; source: string }): Air {
  const hs = o.rows.map((r) => r[0] * 1e3), lr = o.rows.map((r) => Math.log(r[1])), ts = o.rows.map((r) => r[2]);
  const hMax = hs[hs.length - 1];
  const n = Math.floor(hMax / o.dh) + 1;
  const lnRho = new Float64Array(n), T = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    lnRho[i] = interp(hs, lr, i * o.dh);
    T[i] = interp(hs, ts, i * o.dh);
  }
  return finish({ id: o.id, gas: o.gas, M: o.M, gamma: o.gamma, h0: 0, dh: o.dh, lnRho, T, top: 0, R: o.R, mu: o.mu, source: o.source });
}

/** A temperature profile from (km, K) rows. */
const profile = (rows: [number, number][]) => {
  const xs = rows.map((r) => r[0] * 1e3), ys = rows.map((r) => r[1]);
  return (h: number) => interp(xs, ys, h);
};

/** US Standard Atmosphere 1976: geometric height (km), density (kg/m^3), temperature (K). */
const US76: [number, number, number][] = [
  [0, 1.225, 288.15], [5, 0.7364, 255.68], [10, 0.4135, 223.25], [15, 0.1948, 216.65], [20, 0.08891, 216.65],
  [25, 0.04008, 221.55], [30, 0.01841, 226.51], [35, 0.008463, 236.51], [40, 0.003996, 250.35], [45, 0.001966, 264.16],
  [50, 0.001027, 270.65], [55, 5.681e-4, 260.77], [60, 3.097e-4, 247.02], [65, 1.632e-4, 233.29], [70, 8.283e-5, 219.59],
  [75, 3.992e-5, 208.4], [80, 1.846e-5, 198.64], [85, 8.208e-6, 188.89], [90, 3.416e-6, 186.87], [95, 1.393e-6, 188.42],
  [100, 5.604e-7, 195.08], [110, 9.708e-8, 240.0], [120, 2.222e-8, 360.0], [130, 8.152e-9, 469.27], [140, 3.831e-9, 559.63],
  [150, 2.076e-9, 634.39], [160, 1.233e-9, 696.29], [180, 5.194e-10, 790.07], [200, 2.541e-10, 854.56], [250, 6.073e-11, 941.33],
  [300, 1.916e-11, 976.01], [350, 7.014e-12, 990.06], [400, 2.803e-12, 995.83], [450, 1.184e-12, 998.22], [500, 5.215e-13, 999.24],
  [600, 1.137e-13, 999.85], [700, 3.07e-14, 999.99], [800, 1.136e-14, 1000], [900, 5.759e-15, 1000], [1000, 3.561e-15, 1000],
];

type SolAir = (def: BodyDef) => Air;

/**
 * Venus's zonal wind, m/s at the equator by height (km): the super-rotation,
 * westward with the planet's own slow retrograde turn (so positive here).
 * Below the clouds from the Pioneer Venus probes and the VIRA composite
 * (Schubert 1983): about 1 m/s at the ground, 30 at 20 km, 50 by 30 km;
 * 66 to 69 m/s at 53 to 54 km, the mean drift of the two Vega balloons
 * (1985) floating there; about 100 m/s at the cloud tops (65 to 70 km,
 * cloud tracking); falling off above 80 km, where the day-to-night flow
 * takes over (taken as 0 by 110 km). CHECK: the levels above 70 km are a
 * rough mean of varying measurements.
 */
const VENUS_WIND = {
  h: [0, 10, 20, 30, 40, 45, 50, 54, 60, 65, 70, 80, 90, 100, 110],
  u: [1, 8, 30, 47, 56, 60, 64, 68, 86, 96, 100, 75, 35, 10, 0],
  source: 'Pioneer Venus probes and VIRA (Schubert 1983); Vega balloons (Sagdeev et al. 1986); cloud tracking',
};

/**
 * Jupiter's equatorial zonal wind, m/s by height over the 1 bar level (km),
 * eastward (with the spin) against System III: about 100 m/s at 1 bar from
 * cloud tracking (Voyager, Cassini, Juno), rising with depth to about 170 m/s
 * near 4 bar and steady below, as the 1995 probe's Doppler record found
 * (Atkinson et al. 1998); dying away in the stratosphere above (taken as 0 by
 * 150 km). Away from the equator it falls as cos(latitude) (aero.ts's solid
 * shell), which misses Jupiter's alternating jets. CHECK all of it.
 */
const JUPITER_WIND = {
  h: [-250, -40, -20, 0, 20, 50, 100, 150],
  u: [170, 170, 140, 100, 90, 60, 20, 0],
  source: 'Galileo probe Doppler winds (Atkinson et al. 1998); cloud tracking',
};

/** An air with a zonal wind table (VENUS_WIND's form: km rows) attached. */
const withWind = (a: Air, w: { h: number[]; u: number[]; source: string }, clouds?: CloudLayer[]): Air => ({
  ...a, wind: { h: w.h.map((x) => x * 1e3), u: [...w.u], source: w.source }, ...(clouds ? { clouds: clouds.map((c) => ({ ...c })) } : {}),
});
const SOL_AIRS: Record<string, SolAir> = {
  earth: (d) => tabulated({ id: 'earth', gas: 'air', M: 0.0289644, gamma: 1.4, R: d.radius, mu: d.mu, rows: US76, dh: 250, source: 'US Standard Atmosphere 1976' }),
  mars: (d) => hydrostatic({
    id: 'mars', gas: 'co2', M: 0.04334, gamma: 1.3, R: d.radius, mu: d.mu, p0: 636, hBase: 0, hLo: -10e3, dh: 250,
    T: profile([[-10, 222], [0, 214], [10, 205], [20, 196], [30, 186], [40, 176], [50, 166], [60, 157], [70, 149], [80, 142], [90, 136], [100, 132], [110, 135], [120, 150], [130, 170], [140, 185], [160, 200], [200, 210], [2000, 210]]),
    source: 'NASA Mars fact sheet; Mars-GRAM-like mean profile',
  }),
  venus: (d) => withWind(hydrostatic({
    id: 'venus', gas: 'co2', M: 0.04345, gamma: 1.25, R: d.radius, mu: d.mu, p0: 9.21e6, hBase: 0, hLo: -3e3, dh: 250,
    T: profile([[-3, 760], [0, 737], [10, 658], [20, 580], [30, 496], [40, 417], [50, 350], [55, 302], [60, 263], [65, 243], [70, 230], [80, 197], [90, 172], [100, 170], [120, 170], [140, 200], [160, 230], [200, 250], [3000, 250]]),
    source: 'NASA Venus fact sheet; VIRA',
  }), VENUS_WIND, VENUS_CLOUDS),
  titan: (d) => hydrostatic({
    id: 'titan', gas: 'n2', M: 0.0278, gamma: 1.4, R: d.radius, mu: d.mu, p0: 146700, hBase: 0, hLo: -2e3, dh: 500,
    T: profile([[-2, 95], [0, 93.6], [10, 86], [20, 79], [30, 74], [44, 70.4], [60, 76], [80, 100], [100, 125], [150, 155], [200, 172], [250, 186], [300, 180], [400, 170], [500, 160], [600, 150], [5000, 150]]),
    source: 'Huygens HASI; Cassini INMS',
  }),
  pluto: (d) => hydrostatic({
    id: 'pluto', gas: 'n2', M: 0.028, gamma: 1.4, R: d.radius, mu: d.mu, p0: 1.15, hBase: 0, hLo: -4e3, dh: 500,
    T: profile([[-4, 40], [0, 40], [5, 60], [10, 85], [20, 105], [30, 107], [50, 103], [100, 95], [200, 83], [400, 72], [5000, 70]]),
    source: 'New Horizons occultations',
  }),
  triton: (d) => hydrostatic({
    id: 'triton', gas: 'n2', M: 0.028, gamma: 1.4, R: d.radius, mu: d.mu, p0: 1.4, hBase: 0, hLo: -4e3, dh: 500,
    T: profile([[-4, 38], [0, 38], [10, 45], [50, 60], [100, 75], [200, 90], [400, 100], [5000, 100]]),
    source: 'Voyager 2 occultations',
  }),
  jupiter: (d) => withWind(giant(d, 'jupiter', 0.00222, 1.44, [[-250, 665], [-100, 365], [0, 165], [8, 152], [18, 139], [30, 124], [50, 112], [100, 125], [200, 165], [300, 250], [400, 500], [600, 850], [1000, 950], [30000, 950]], 'NASA Jupiter fact sheet'), JUPITER_WIND),
  saturn: (d) => giant(d, 'saturn', 0.00207, 1.44, [[-250, 346], [0, 134], [40, 95], [100, 85], [200, 140], [400, 150], [600, 300], [1000, 420], [30000, 420]], 'NASA Saturn fact sheet'),
  uranus: (d) => giant(d, 'uranus', 0.00264, 1.44, [[-250, 301], [0, 76], [50, 53], [100, 55], [200, 110], [400, 300], [1000, 700], [30000, 700]], 'NASA Uranus fact sheet'),
  neptune: (d) => giant(d, 'neptune', 0.0026, 1.44, [[-250, 322], [0, 72], [50, 52], [100, 55], [200, 150], [500, 400], [1000, 600], [30000, 600]], 'NASA Neptune fact sheet'),
};

function giant(d: BodyDef, id: string, M: number, gamma: number, rows: [number, number][], source: string): Air {
  const H = (R_GAS * rows.find((r) => r[0] === 0)![1]) / (M * (d.mu / (d.radius * d.radius)));
  const a = hydrostatic({ id, gas: 'h2he', M, gamma, R: d.radius, mu: d.mu, p0: 1e5, hBase: 0, hLo: rows[0][0] * 1e3, dh: Math.max(250, Math.min(2000, H / 40)), T: profile(rows), source });
  a.bottomless = true;
  // Cloud decks from the condensation rule (sim/condense.ts; docs/jupiter.md J1).
  a.clouds = condenseDecks(a, GIANT_MIX[id] ?? SOLAR_MIX);
  return a;
}

/**
 * A generated world's air (docs/atmospheres.md 1.1), from its seed: surface
 * pressure rolled per class (thin 0.1-20 mbar; thick 0.5-5 bar; a hot thick
 * desert or lava world 10-100 bar), composition from the painted type, and a
 * profile in units of the bottom scale height H0: the troposphere cooling to
 * 0.72 T0 by 2.3 H0, a cool middle layer to 9 H0, warming to 2 T0 by 11 H0
 * (so the upper air of a big warm world reaches realistically far). Giants:
 * 1 bar at the radius, a thermosphere of up to 800 K (Sol's are 420-950 K).
 */
function generatedAir(def: BodyDef): Air | null {
  const painted = paintedTypeOf(def);
  if (!painted) return null;
  const R = def.radius, g = def.mu / (R * R);
  const r = rng(seedOf(def.id) ^ 0x2c1b3c6d);
  r();
  const roll = r();
  const logu = (lo: number, hi: number) => lo * Math.pow(hi / lo, roll);
  if (painted.type === 'gas' || painted.type === 'icegiant') {
    const T0 = Math.max(60, painted.temp), M = painted.type === 'gas' ? 0.0023 : 0.0026;
    const H0 = (R_GAS * T0) / (M * g), k = H0 / 1e3;
    // Thermosphere as Sol's giants (420-950 K over 76-165 K tops): up to 800 K, at least 1.5 T0. Hotter, a
    // light low-gravity world's upper air is barely bound (its scale height grows faster than the radius).
    const Tx = Math.max(1.5 * T0, Math.min(5 * T0, 800));
    const T = profile([[-10 * k, 4 * T0], [0, T0], [2 * k, 0.7 * T0], [4 * k, 0.8 * T0], [8 * k, T0], [15 * k, Tx], [1e6, Tx]]);
    const a = hydrostatic({ id: def.id, gas: 'h2he', M, gamma: 1.44, R, mu: def.mu, p0: 1e5, hBase: 0, hLo: -10 * H0, dh: Math.max(250, Math.min(2000, H0 / 40)), T, source: 'generated (giant)' });
    a.bottomless = true;
    // Cloud decks from the condensation rule (sim/condense.ts): 1-5 times solar for a gas giant, 30-80 for an ice giant.
    const ice = painted.type === 'icegiant';
    a.clouds = condenseDecks(a, seededMix(ice ? 30 + 50 * roll : 1 + 4 * roll, ice));
    return a;
  }
  const cls = airClassOf(def);
  if (cls === 'none') return null;
  const T0 = painted.temp;
  const hot = cls === 'thick' && T0 > 600 && (painted.type === 'desert' || painted.type === 'lava');
  const p0 = cls === 'thin' ? logu(10, 2000) : hot ? logu(1e6, 1e7) : logu(5e4, 5e5);
  const M = painted.type === 'temperate' ? 0.029 : painted.type === 'ocean' ? 0.030 : painted.type === 'ice' ? 0.028 : painted.type === 'generic' ? 0.029 : 0.044;
  const gas: Gas = M > 0.04 ? 'co2' : painted.type === 'ice' ? 'n2' : 'air';
  const H0 = (R_GAS * T0) / (M * g), k = H0 / 1e3;
  const T = profile([[-2 * k, 1.1 * T0], [0, T0], [2.3 * k, 0.72 * T0], [9 * k, 0.72 * T0], [11 * k, 2 * T0], [1e6, 2 * T0]]);
  const air = hydrostatic({ id: def.id, gas, M, gamma: M > 0.04 ? 1.28 : 1.4, R, mu: def.mu, p0, hBase: 0, hLo: -0.5 * H0, dh: Math.max(100, Math.min(1000, H0 / 40)), T, source: 'generated' });
  const clouds = generatedClouds(air, T0);
  if (clouds.length) air.clouds = clouds;
  return air;
}

const AIRS = new Map<string, { def: BodyDef; air: Air | null }>();

/** The air of a body, or null if it has none (memoised by id; stars, stations, ships and lumpy rocks have none). */
export function airOf(def: BodyDef): Air | null {
  const hit = AIRS.get(def.id);
  if (hit && (hit.def === def || (hit.def.radius === def.radius && hit.def.mu === def.mu))) return hit.air;
  let air: Air | null = null;
  if (def.kind !== 'star' && def.kind !== 'station' && def.kind !== 'ship' && def.kind !== 'visitor' && def.kind !== 'comet' && def.kind !== 'asteroid') {
    const sol = SOL_AIRS[def.id];
    air = sol ? sol(def) : generatedAir(def);
  }
  AIRS.set(def.id, { def, air });
  return air;
}

/** Has this body a bottomless air (a giant: no surface under the 1 bar level)? */
export const isBottomless = (def: BodyDef): boolean => !!airOf(def)?.bottomless;

/** Radius (from the body's centre) of its air top, m; 0 for a body without air. */
export const airTopRadius = (def: BodyDef): number => {
  const a = airOf(def);
  return a ? def.radius + a.top : 0;
};

const at = (a: Air, h: number): { i: number; f: number } => {
  const x = (h - a.h0) / a.dh;
  const n = a.lnRho.length;
  let i = Math.floor(x);
  if (i < 0) i = 0;
  else if (i > n - 2) i = n - 2;
  return { i, f: x - i };
};

/** Density at height h over the mean radius, kg/m^3 (log-linear; extrapolated past the ends of the table). */
export function density(a: Air, h: number): number {
  const { i, f } = at(a, h);
  return Math.exp(a.lnRho[i] + f * (a.lnRho[i + 1] - a.lnRho[i]));
}

/** Temperature at h, K (held at the end values past the table). */
export function temperature(a: Air, h: number): number {
  const { i, f } = at(a, h);
  const g = Math.max(0, Math.min(1, f));
  return a.T[i] + g * (a.T[i + 1] - a.T[i]);
}

/** Pressure at h, Pa (ideal gas). */
export const pressure = (a: Air, h: number) => (density(a, h) * R_GAS * temperature(a, h)) / a.M;

/** Speed of sound at h, m/s. */
export const soundSpeed = (a: Air, h: number) => Math.sqrt((a.gamma * R_GAS * temperature(a, h)) / a.M);

/** Local density scale height at h, m. */
export function scaleHeight(a: Air, h: number): number {
  const { i } = at(a, h);
  const d = a.lnRho[i] - a.lnRho[i + 1];
  return d > 1e-12 ? a.dh / d : 1e9;
}

/** Mean free path at h, m (hard spheres of 3.7e-10 m, about N2's). */
export const freePath = (a: Air, h: number) => (BOLTZMANN * temperature(a, h)) / (Math.SQRT2 * Math.PI * 3.7e-10 * 3.7e-10 * Math.max(1e-30, pressure(a, h)));

/** A plain exponential air, for tests and estimates: rho0 e^(-h/H), at temperature T. */
export function expAir(o: { rho0: number; H: number; T?: number; M?: number; gas?: Gas; R?: number; mu?: number; hMax?: number }): Air {
  const dh = o.H / 50, n = Math.ceil((o.hMax ?? 40 * o.H) / dh) + 1;
  const lnRho = new Float64Array(n), T = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    lnRho[i] = Math.log(o.rho0) - (i * dh) / o.H;
    T[i] = o.T ?? 250;
  }
  return finish({ id: 'exp', gas: o.gas ?? 'air', M: o.M ?? 0.029, gamma: 1.4, h0: 0, dh, lnRho, T, top: 0, R: o.R ?? 6.371e6, mu: o.mu ?? 3.986e14, source: 'exponential' });
}

/** The zonal wind at height h over the mean radius, m/s at the equator, positive with the body's spin (0: no wind table). */
export function zonalWind(a: Air, h: number): number {
  return a.wind ? interp(a.wind.h, a.wind.u, h) : 0;
}

/**
 * The air's own velocity at r (relative to the body's centre, system axes):
 * co-rotating with the body (w its angular velocity), plus the zonal wind
 * of its air record (if any) along the parallels, u(h) cos(lat), in the
 * sense of the body's spin.
 */
export function airVelocity(w: Vec3, r: Vec3, out: Vec3 = vec3(), air?: Air | null): Vec3 {
  out.x = w.y * r.z - w.z * r.y;
  out.y = w.z * r.x - w.x * r.z;
  out.z = w.x * r.y - w.y * r.x;
  if (air?.wind) addWind(air, w, r, out);
  return out;
}

/**
 * Add the zonal wind at r to `out` (an air velocity, system axes). The wind
 * blows along w x r (the ground's own motion), at u(h) cos(lat) = u(h) |w x r| / (|w| |r|).
 */
export function addWind(air: Air, w: Vec3, r: Vec3, out: Vec3): void {
  const ex = w.y * r.z - w.z * r.y, ey = w.z * r.x - w.x * r.z, ez = w.x * r.y - w.y * r.x;
  const wm = Math.hypot(w.x, w.y, w.z), rm = Math.hypot(r.x, r.y, r.z);
  if (!(wm > 0) || !(rm > 0)) return;
  const u = zonalWind(air, rm - air.R);
  if (u === 0) return;
  // |w x r| / (|w| |r|) is cos(lat); dividing the vector by |w| |r| gives the direction times cos(lat).
  const k = u / (wm * rm);
  out.x += ex * k; out.y += ey * k; out.z += ez * k;
}

// =====================================================================
// 2. Ship shapes: drag and lift
// =====================================================================

/** Her faces, for heating: the tail (drive end), the nose, the belly (keel, -z) and the other sides. */
export type Face = 'tail' | 'nose' | 'belly' | 'side';
export const FACES: readonly Face[] = ['tail', 'nose', 'belly', 'side'];

/**
 * A ship's aerodynamic figures. Force areas are C·A, m^2: the axial force on
 * her tail or nose end-on, and the normal force on her flank broadside. In
 * between, at an angle alpha off tail-first, the axial force goes as
 * cos^2(alpha) and the normal force as sin^2(alpha) (Newtonian flow), which
 * gives lift whenever she flies at an angle (docs/atmospheres.md 1.2).
 */
export interface AeroShape {
  length: number;
  diameter: number;
  /** Her structure's axial load rating, g (absent: AIR_RULES.gAxial, built for a Packet's push). */
  gAxial?: number;
  /** Hypersonic continuum (Mach over 5). */
  tail: number; nose: number; cross: number;
  /** Subsonic (Mach under 0.8). */
  tailSub: number; noseSub: number; crossSub: number;
  /** Free-molecular (very thin air). */
  tailFM: number; noseFM: number; crossFM: number;
  /** Skin friction, C_f times wetted area, m^2, along the flow. */
  friction: number;
  /** Effective nose radius of each face for heating, m. */
  rn: Record<Face, number>;
  /** Faces built with a better skin than bare hull (an air lander's shield). */
  built?: Partial<Record<Face, Material>>;
  /**
   * A body narrowing away from a wide tail (a cone entering base first):
   * leading with the tail, her flanks lie in its lee until alpha passes this
   * (rad, the cone's half-angle), and then meet the flow at alpha minus it.
   */
  shadow?: number;
}

/** Defaults from length and diameter: a blunt-ended cylinder. */
export function cylinderShape(length: number, diameter: number): AeroShape {
  const end = (Math.PI * diameter * diameter) / 4, side = length * diameter;
  return {
    length, diameter,
    tail: 1.5 * end, nose: 1.0 * end, cross: 1.2 * side,
    tailSub: 0.8 * end, noseSub: 0.7 * end, crossSub: 1.0 * side,
    tailFM: 2.0 * end, noseFM: 2.0 * end, crossFM: 2.2 * side,
    friction: 0.002 * Math.PI * diameter * length,
    rn: { tail: diameter / 2, nose: 0.4 * diameter, belly: diameter / 2, side: diameter / 2 },
  };
}

/**
 * The Packet (docs/atmospheres.md 1.2): tail-first C_D 1.5 on 314 m^2 (470),
 * broadside 1.2 on 112 x 20 m (2,700); her blunt nose about 1.0 on 300;
 * subsonic as spinhab.ts (250 end-on, 2,240 broadside). Effective nose
 * radius 10 m for her tail and flanks, 8 m for the nose.
 */
export const PACKET_AERO: AeroShape = {
  ...cylinderShape(112, 20),
  tail: 470, nose: 300, cross: 2700,
  tailSub: 250, noseSub: 220, crossSub: 2240,
  rn: { tail: 10, nose: 8, belly: 10, side: 10 },
};

/**
 * A class's aerodynamic shape. A class may carry its own figures (the air
 * lander adds them): `diameter` (m), `shieldArea` (m^2, a shield along her
 * belly, entered side-on), `finArea` (m^2, little wings: lift and trim),
 * `shield` ('tiles' | 'carbon' | 'ablator', default tiles). Without them, a
 * cylinder of her length and a diameter of a fifth of it.
 */
export function aeroShapeOf(c: { id: string; length: number } & Record<string, unknown>): AeroShape {
  if (c.id === 'packet') return PACKET_AERO;
  const num = (k: string) => (typeof c[k] === 'number' && Number.isFinite(c[k] as number) ? (c[k] as number) : null);
  const L = c.length, D = num('diameter') ?? (c.id === 'lander' ? 9 : L / 5);
  const s = cylinderShape(L, D);
  const shield = num('shieldArea'), fins = num('finArea');
  if (shield && shield > 0) {
    // A shield along her belly: blunter broadside, and her belly is built for it.
    s.cross = Math.max(s.cross, 1.4 * shield);
    s.crossSub = Math.max(s.crossSub, 1.2 * shield);
    s.rn = { ...s.rn, belly: Math.max(s.rn.belly, D) };
    const m = c.shield;
    s.built = { belly: m === 'carbon' || m === 'ablator' ? m : 'tiles' };
  }
  if (fins && fins > 0) {
    // Fins add normal force (and so lift) at an angle; they are not shielded faces of their own here.
    s.cross += 1.2 * fins;
    s.crossSub += 1.0 * fins;
    s.crossFM += 2.0 * fins;
  }
  return s;
}

/** A force area at Mach M: subsonic, a transonic bump of 15%, blended to the hypersonic value by Mach 5. */
export function machBlend(M: number, sub: number, hyp: number): number {
  if (M <= 0.8) return sub;
  if (M <= 1.2) return sub * (1 + (0.15 * (M - 0.8)) / 0.4);
  if (M < 5) return sub * 1.15 + ((hyp - sub * 1.15) * (M - 1.2)) / 3.8;
  return hyp;
}

/** Share of free-molecular flow by Knudsen number: none below 1e-3, all above 10, smooth between. */
export function rarefied(Kn: number): number {
  const x = (Math.log10(Math.max(Kn, 1e-30)) + 3) / 4;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x * x * (3 - 2 * x);
}

/** Her attitude in the air, as a trim the thrusters (or the drive's gimbal) hold against the flow. */
export interface AirTrim {
  /**
   * tail: tail-first (alpha 0), her natural stable attitude;
   * broadside: hull across the flow, belly leading (alpha 90), no lift;
   * belly: belly-first at `alpha` (default 50 deg), lifting, steered by bank;
   * nose: nose-first.
   */
  mode: 'tail' | 'broadside' | 'belly' | 'nose';
  /** Angle off tail-first for 'belly', rad. */
  alpha?: number;
  /** Bank: the lift vector rolled this far from straight up, rad. */
  bank: number;
}

export const BELLY_ALPHA = (50 * Math.PI) / 180;

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * Her axes for a trim: nose (ship +x) and keel-up (ship +z), unit, system
 * axes, given her motion through the air u (unit) and the local up (unit,
 * from the body's centre). Lift points along cos(bank) up' + sin(bank) side,
 * up' being up made square to u.
 */
export function trimAxes(trim: AirTrim, u: Vec3, up: Vec3, nose: Vec3, z: Vec3): void {
  let k = dot(up, u);
  let lx = up.x - k * u.x, ly = up.y - k * u.y, lz = up.z - k * u.z;
  let lm = Math.hypot(lx, ly, lz);
  if (lm < 1e-9) {
    // Straight down (or up): any square direction will do.
    const a = Math.abs(u.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0);
    k = dot(a, u);
    lx = a.x - k * u.x; ly = a.y - k * u.y; lz = a.z - k * u.z;
    lm = Math.hypot(lx, ly, lz);
  }
  lx /= lm; ly /= lm; lz /= lm;
  // side = u x l
  const sx = u.y * lz - u.z * ly, sy = u.z * lx - u.x * lz, sz = u.x * ly - u.y * lx;
  const cb = Math.cos(trim.bank), sb = Math.sin(trim.bank);
  const Lx = cb * lx + sb * sx, Ly = cb * ly + sb * sy, Lz = cb * lz + sb * sz;
  switch (trim.mode) {
    case 'tail':
      nose.x = -u.x; nose.y = -u.y; nose.z = -u.z;
      z.x = Lx; z.y = Ly; z.z = Lz;
      return;
    case 'nose':
      nose.x = u.x; nose.y = u.y; nose.z = u.z;
      z.x = Lx; z.y = Ly; z.z = Lz;
      return;
    case 'broadside': {
      // Hull level and across the flow, belly leading.
      nose.x = u.y * Lz - u.z * Ly; nose.y = u.z * Lx - u.x * Lz; nose.z = u.x * Ly - u.y * Lx;
      z.x = -u.x; z.y = -u.y; z.z = -u.z;
      return;
    }
    case 'belly': {
      const a = trim.alpha ?? BELLY_ALPHA, ca = Math.cos(a), sa = Math.sin(a);
      // Tail toward the flow and tilted toward the lift: e = cos a u + sin a L; nose = -e.
      nose.x = -(ca * u.x + sa * Lx); nose.y = -(ca * u.y + sa * Ly); nose.z = -(ca * u.z + sa * Lz);
      z.x = ca * Lx - sa * u.x; z.y = ca * Ly - sa * u.y; z.z = ca * Lz - sa * u.z;
      return;
    }
  }
}

/** The local state of the air around her. */
export interface AirHere {
  rho: number;
  T: number;
  /** Speed of sound, m/s. */
  a: number;
  /** Mean free path, m. */
  lambda: number;
}

export function airHere(air: Air, h: number, out: AirHere = { rho: 0, T: 0, a: 0, lambda: 0 }): AirHere {
  out.rho = density(air, h);
  out.T = temperature(air, h);
  out.a = Math.sqrt((air.gamma * R_GAS * out.T) / air.M);
  out.lambda = (BOLTZMANN * out.T) / (Math.SQRT2 * Math.PI * 3.7e-10 * 3.7e-10 * Math.max(1e-30, (out.rho * R_GAS * out.T) / air.M));
  return out;
}

/** What the air does to her at one instant. */
export interface AeroForce {
  /** Dynamic pressure, Pa. */
  q: number;
  /** Speed through the air, m/s. */
  V: number;
  mach: number;
  /** Angle off tail-first, rad (0 tail-first, pi/2 broadside, pi nose-first). */
  alpha: number;
  /** Drag force area now, m^2 (drag = q times this). */
  dragArea: number;
  /** Lift over drag. */
  ld: number;
  /** How squarely each face meets the flow, 0..1. */
  wind: Record<Face, number>;
}

export const newForce = (): AeroForce => ({ q: 0, V: 0, mach: 0, alpha: 0, dragArea: 0, ld: 0, wind: { tail: 0, nose: 0, belly: 0, side: 0 } });

/**
 * The aerodynamic force on her, N, into `out` (system axes): vrel her
 * velocity through the air, nose and keel-up (z) her axes. Axial force on
 * the leading end ~ cos^2 alpha, normal force on the flank ~ sin^2 alpha
 * (Newtonian), each area blended by Mach and by Knudsen number, and skin
 * friction along the flow.
 */
export function aeroForce(s: AeroShape, h: AirHere, vrel: Vec3, nose: Vec3, z: Vec3, out: Vec3, f: AeroForce = newForce()): AeroForce {
  const V = Math.hypot(vrel.x, vrel.y, vrel.z);
  const w = f.wind;
  out.x = out.y = out.z = 0;
  f.V = V;
  f.q = 0.5 * h.rho * V * V;
  f.mach = h.a > 0 ? V / h.a : 0;
  if (!(V > 1e-9) || !(h.rho > 0)) {
    f.alpha = 0; f.dragArea = 0; f.ld = 0;
    w.tail = w.nose = w.belly = w.side = 0;
    return f;
  }
  const ux = vrel.x / V, uy = vrel.y / V, uz = vrel.z / V;
  // e: the tail's direction (-nose). cos alpha = u.e.
  const ca = -(ux * nose.x + uy * nose.y + uz * nose.z);
  let px = ux + ca * nose.x, py = uy + ca * nose.y, pz = uz + ca * nose.z; // u - (u.e) e, with e = -nose
  const sa = Math.hypot(px, py, pz);
  if (sa > 1e-12) { px /= sa; py /= sa; pz /= sa; } else px = py = pz = 0;
  f.alpha = Math.atan2(sa, ca);
  const Kn = h.lambda / Math.max(1, s.diameter), fm = rarefied(Kn);
  const area = (sub: number, hyp: number, free: number) => (1 - fm) * machBlend(f.mach, sub, hyp) + fm * free;
  const Aax = ca >= 0 ? area(s.tailSub, s.tail, s.tailFM) : area(s.noseSub, s.nose, s.noseFM);
  const Anorm = area(s.crossSub, s.cross, s.crossFM);
  // A cone leading with its base: the flanks meet the flow only past their own slope.
  const sn = s.shadow && ca > 0 ? Math.sin(Math.max(0, f.alpha - s.shadow)) : sa;
  const axial = Aax * ca * ca * Math.sign(ca), normal = Anorm * sn * sn;
  // F = -q [axial e + normal p] - q friction u, with e = -nose.
  const q = f.q;
  out.x = -q * (-axial * nose.x + normal * px + s.friction * ux);
  out.y = -q * (-axial * nose.y + normal * py + s.friction * uy);
  out.z = -q * (-axial * nose.z + normal * pz + s.friction * uz);
  const drag = -(out.x * ux + out.y * uy + out.z * uz);
  f.dragArea = drag / q;
  const lx = out.x + drag * ux, ly = out.y + drag * uy, lz = out.z + drag * uz;
  f.ld = drag > 0 ? Math.hypot(lx, ly, lz) / drag : 0;
  // Faces: the ends by how squarely they lead; the flank by sin alpha, split
  // between the belly (-z) and the other sides by which way the cross-flow leads.
  w.tail = Math.max(0, ca);
  w.nose = Math.max(0, -ca);
  const pz2 = px * z.x + py * z.y + pz * z.z;
  // y axis = z x nose
  const yx = z.y * nose.z - z.z * nose.y, yy = z.z * nose.x - z.x * nose.z, yz = z.x * nose.y - z.y * nose.x;
  const py2 = px * yx + py * yy + pz * yz;
  w.belly = sn * Math.max(0, -pz2);
  w.side = sn * Math.max(Math.abs(py2), Math.max(0, pz2));
  return f;
}

// =====================================================================
// 3. Heating
// =====================================================================

/** Sutton–Graves convective heating at a stagnation point, W/m^2. */
export const suttonGraves = (k: number, rho: number, rn: number, v: number) => k * Math.sqrt(rho / rn) * v * v * v;

/** Tauber–Sutton f(v): (km/s, W/cm^2). */
const TS_EARTH: [number[], number[]] = [
  [9.0, 9.25, 9.5, 9.75, 10.0, 10.25, 10.5, 10.75, 11.0, 11.5, 12.0, 12.5, 13.0, 13.5, 14.0, 14.5, 15.0, 15.5, 16.0],
  [1.5, 4.3, 9.7, 19.5, 35, 55, 81, 115, 151, 238, 359, 495, 660, 850, 1065, 1313, 1550, 1780, 2040],
];
const TS_MARS: [number[], number[]] = [
  [6.0, 6.15, 6.3, 6.5, 6.7, 6.9, 7.0, 7.2, 7.4, 7.6, 7.8, 8.0, 8.2, 8.4, 8.6, 8.8, 9.0],
  [0.2, 1.0, 1.95, 3.42, 5.1, 7.1, 8.1, 10.2, 12.5, 14.8, 17.1, 19.2, 21.4, 24.1, 26.0, 28.9, 31.8],
];

/**
 * Tauber–Sutton radiative heating from the shock layer, W/m^2. Earth-like
 * air (and nitrogen) from 9 km/s, CO2 from 6 km/s; none for hydrogen here.
 * Fitted on probes of a metre or two: for her 10 m faces it is an upper
 * bound (a big shock layer cools itself by radiating), kept as it is.
 */
export function tauberSutton(gas: Gas, rho: number, rn: number, v: number): number {
  const vk = v / 1000;
  if (gas === 'co2') {
    if (vk < TS_MARS[0][0]) return 0;
    const fv = vk > 9 ? TS_MARS[1][16] * Math.pow(vk / 9, 6) : interp(TS_MARS[0], TS_MARS[1], vk);
    return 2.35e4 * Math.pow(rn, 0.526) * Math.pow(rho, 1.19) * fv * 1e4;
  }
  if (gas === 'h2he') return 0;
  if (vk < TS_EARTH[0][0]) return 0;
  const fv = vk > 16 ? TS_EARTH[1][18] * Math.pow(vk / 16, 6) : interp(TS_EARTH[0], TS_EARTH[1], vk);
  const a = Math.min(1, 1.072e6 * Math.pow(v, -1.88) * Math.pow(rho, -0.325));
  return 4.736e4 * Math.pow(rn, a) * Math.pow(rho, 1.22) * fv * 1e4;
}

/**
 * Heating of a face that meets the flow with squareness w (0..1): Sutton–Graves
 * (capped by the free-molecular rate rho v^3 / 2) plus Tauber–Sutton, times w.
 * `shielded`: the drive's plume is pushing the shock off this face (no convective part).
 */
export function faceHeating(gas: Gas, rho: number, rn: number, v: number, w: number, shielded = false): { conv: number; rad: number } {
  if (!(w > 0) || !(rho > 0)) return { conv: 0, rad: 0 };
  const conv = shielded ? 0 : Math.min(suttonGraves(SUTTON_GRAVES[gas], rho, rn, v), 0.5 * rho * v * v * v) * w;
  return { conv, rad: tauberSutton(gas, rho, rn, v) * w };
}

// =====================================================================
// 4. Skins, shields, limits and damage
// =====================================================================

export type Material = 'hull' | 'tiles' | 'carbon' | 'ablator';

/**
 * Skins as a lumped surface layer (docs/atmospheres.md 1.3): areal heat
 * capacity C, J/m^2K; emissivity; temperature limit, K. The steady rate a
 * skin can radiate away at its limit is eps sigma Tmax^4: bare hull 20 kW/m^2,
 * tiles 360, carbon 770. An ablator holds its surface at its char
 * temperature and is eaten instead: 1 kg/m^2 per 40 MJ/m^2.
 */
export const MATERIALS: Record<Material, { name: string; C: number; eps: number; Tmax: number; Tchar?: number; Habl?: number }> = {
  hull: { name: 'bare hull', C: 12e3, eps: 0.85, Tmax: 800 },
  tiles: { name: 'ceramic tiles', C: 8e3, eps: 0.85, Tmax: 1650 },
  carbon: { name: 'carbon composite', C: 10e3, eps: 0.85, Tmax: 2000 },
  ablator: { name: 'ablator', C: 8e3, eps: 0.85, Tmax: Infinity, Tchar: 1800, Habl: 40e6 },
};

/** The steady heating a skin takes at its limit, W/m^2. */
export const steadyLimit = (m: Material) => {
  const x = MATERIALS[m];
  return x.eps * SIGMA * Math.pow(Number.isFinite(x.Tmax) ? x.Tmax : x.Tchar!, 4);
};

/** A heat shield, fitted at a yard like the mining gear and the grapple (docs/atmospheres.md 3). */
export interface HeatShield {
  id: string;
  name: string;
  price: number;
  /** Share of the price a yard pays back. */
  resale: number;
  /** Tonnes. */
  mass: number;
  face: Face;
  material: Material;
  /** Covered area, m^2. */
  area: number;
  /** Ablator: kg/m^2 when new. */
  areal?: number;
  blurb: string;
}

export const HEAT_SHIELDS: readonly HeatShield[] = [
  {
    id: 'tailtiles', name: 'Tail shield', price: 9000, resale: 0.5, mass: 12, face: 'tail', material: 'tiles', area: 400,
    blurb: 'Ceramic tiles round the drive bell\'s shoulder and over the aft 25 m: tail-first passes at Mars, Titan entries, Mars descents. 360 kW/m² steady. 12 t.',
  },
  {
    id: 'tailablator', name: 'Ablative tail ring', price: 6000, resale: 0.3, mass: 15, face: 'tail', material: 'ablator', area: 400, areal: 30,
    blurb: 'A charring ablator over the same ring, 30 kg/m²: short hard passes and emergencies. Eaten as it works (1 kg/m² per 40 MJ/m²). 15 t.',
  },
  {
    id: 'keeltiles', name: 'Keel shield', price: 20000, resale: 0.5, mass: 50, face: 'belly', material: 'tiles', area: 1900,
    blurb: 'Tiles over the whole charcoal belly: belly-first lifting flight, fast aerobraking, an Earth entry from low orbit. Takes the place of the mining gear. 50 t.',
  },
];
// TODO (stage A leaves it here): sell and fit these at yards (trade.ts / ui/trade.ts beside the grapple), count their
// mass in shipLoad, the keel shield excluding the mining gear, tile wear and ablator refurbishment priced by use.

export const shieldById = (id: string | null | undefined): HeatShield | null => (id ? HEAT_SHIELDS.find((s) => s.id === id) ?? null : null);

/**
 * The rules for what heat and load do to her, all in one place, so they can
 * be softened (docs/atmospheres.md Q1, burn-up: realism or forgiveness, is
 * still open with the owner; these are as the physics says).
 */
export const AIR_RULES = {
  /** Over its limit a face takes ((T - Tmax) / heatSpan)^2 of the hull a minute: 200 K over takes it all in a minute. */
  heatSpan: 200,
  heatPer: 60,
  /** Structural limits, g: along her axis (built to push 39 MN that way) and across it. */
  gAxial: 4,
  gLateral: 2.5,
  /** Past the limit, ((g / limit) - 1)^2 of the hull a second; past this many times the limit she breaks up at once. */
  breakUp: 2,
  /** Crew: a warning on the HUD at this, g. */
  gWarn: 3,
  /** Deployed legs, the mining gear under her keel, and the grapple at her nose (when it leads) are torn off above this, Pa. */
  tearQ: 1000,
  /** Legs down by hand, the HUD warns from this share of tearQ (Ship.gearAtRisk). */
  gearWarn: 0.5,
  /** Above this, Pa, the thrusters cannot hold her against the air: untrimmed and with the drive unlit (its gimbal can), she swings tail-first (her stable attitude). */
  holdQ: 2500,
  /** The drive firing into the flow at this share of full thrust or more pushes the shock off her tail: no convective heating there. */
  retroThrottle: 0.25,
  /** At hull 0 in the air she is lost. Set false to keep her at a sliver of hull instead (a forgiving game). */
  wreck: true,
};

/** A wreck said as a whole phrase ("burnt up in the air of ...", "broke up ...", a winged craft's "crashed: her nose struck ..."), not a place she struck. */
export const isAirWreck = (what: string | null) => !!what && /^(burnt up|broke up|crashed)/.test(what);

/** Starting (cold) temperature of her skin, K. */
export const SKIN_COLD = 250;

/**
 * One step of a face's skin temperature, semi-implicit (stable at any step):
 * C dT/dt = q - eps sigma (T^4 - Tenv^4). For an ablator past its char
 * temperature the surplus eats the ablator instead. Returns the new
 * temperature and the ablator eaten, kg/m^2.
 */
export function skinStep(m: Material, T: number, q: number, Tenv: number, dt: number, ablLeft = Infinity): { T: number; eaten: number } {
  const x = MATERIALS[m];
  const k = x.eps * SIGMA;
  const out = q - k * (T ** 4 - Tenv ** 4);
  let Tn = T + (dt * out) / (x.C + 4 * k * T ** 3 * dt);
  if (x.Tchar !== undefined && Tn > x.Tchar && ablLeft > 0) {
    const surplus = Math.max(0, q - k * (x.Tchar ** 4 - Tenv ** 4)) * dt - (x.Tchar - T) * x.C;
    Tn = x.Tchar;
    return { T: Tn, eaten: Math.min(ablLeft, Math.max(0, surplus) / x.Habl!) };
  }
  return { T: Math.max(Tenv > 0 ? Math.min(Tenv, T) : 3, Tn), eaten: 0 };
}

/** Hull lost from a face over its limit in dt, 0..1. */
export const heatDamage = (T: number, Tmax: number, dt: number) =>
  T > Tmax ? ((dt / AIR_RULES.heatPer) * ((T - Tmax) / AIR_RULES.heatSpan) ** 2) : 0;

/** Hull lost to a load in dt, 0..1, and whether it breaks her at once. */
export function loadDamage(gAxial: number, gLateral: number, dt: number, axialLimit = AIR_RULES.gAxial): { damage: number; broken: boolean } {
  const ra = gAxial / axialLimit, rl = gLateral / AIR_RULES.gLateral;
  const r = Math.max(ra, rl);
  return { damage: r > 1 ? dt * (r - 1) ** 2 : 0, broken: r > AIR_RULES.breakUp };
}

/** Cool a skin out of the air for dt seconds toward space's equilibrium (a simple exponential, 10 minutes). */
export const coolSkin = (T: number, dt: number) => SKIN_COLD + (T - SKIN_COLD) * Math.exp(-Math.max(0, dt) / 600);
