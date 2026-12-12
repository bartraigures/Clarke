// Comet activity: sublimation, gas and dust production, coma, tails, mass
// loss and brightness. Simulation only (no rendering, no game wiring); stage
// C1 of docs/comets.md.
//
// Everything here is a pure, deterministic function of its inputs (and so of
// game time), so time warp gives exactly the same comet as real time. SI units
// (m, s, kg, K) in float64 throughout, except where a name says AU.
//
// What is cheap (fine per frame) and what is not:
//   cheap   production() (table lookup after the first call per comet),
//           gasSpeed, haserDensity, gasDensity, dustBins, dustAt, afrho,
//           ionTail, beta, grainSpeed, grainPosition (one Kepler solve),
//           jplMagnitude, modelMagnitude, cometElements, cometState.
//   medium  sampleDustTail: 2,000 grains ~ 3-5 ms. Call it when the comet has
//           moved appreciably (game minutes to hours), not every frame.
//   slow    productionExact (~0.3 ms, energy balance on 3 ices x 24 patches),
//           comaRadius (~0.4 ms), massLossPerOrbit (~3 ms). The very first
//           production() call builds a table shared by all comets (~0.1 s):
//           make that call at load time.
//
// Physics references (standard textbook values; no new data was downloaded):
//   - Sublimation energy balance and vapour pressures: Fanale & Salvail (1984,
//     Icarus 60, 476; 1990, Icarus 84, 403); Cowan & A'Hearn (1979, Moon &
//     Planets 21, 155).
//   - Haser model and photo lifetimes: Haser (1957); Huebner, Keady & Lyon
//     (1992, Ap&SS 195, 1), quiet-Sun rates at 1 AU.
//   - Gas outflow speed 0.85 r^-0.5 km/s: Biver et al. (1997, EM&P 78, 5;
//     2002, EM&P 90, 323), from radio line widths.
//   - Radiation pressure beta = 5.77e-4 Qpr / (rho s) (SI, s = radius):
//     Burns, Lamy & Soter (1979, Icarus 40, 1).
//   - Dust drag and ejection speed: Whipple (1951, ApJ 113, 464), derived
//     below in the same form.
//   - Afrho: A'Hearn et al. (1984, AJ 89, 579).
//   - Syndynes and synchrones: Finson & Probstein (1968, ApJ 154, 327).

import { elementsFromState, stateAt as keplerStateAt, vec3, type Elements, type Vec3 } from './kepler';
import { COMET_DATA, type CometData } from './cometdata';

// ---------------------------------------------------------------------------
// Constants

export const AU = 1.495978707e11; // m (IAU 2012)
export const MU_SUN = 1.32712440018e20; // m^3/s^2 (IAU)
/** Solar constant at 1 AU, W/m^2 (Kopp & Lean 2011: 1360.8). */
export const S0 = 1361;
const SIGMA = 5.670374419e-8; // Stefan-Boltzmann, W/m^2/K^4
const K_B = 1.380649e-23; // J/K
const AMU = 1.66053906660e-27; // kg
const G = 6.6743e-11;
/** Thermal emissivity of the ice/dust surface; 0.9 is the usual choice in comet thermal models. */
const EMISSIVITY = 0.9;
/** Solar wind speed, m/s (slow wind, typical in the ecliptic). */
export const SOLAR_WIND = 4.0e5;
/** Sun's apparent V magnitude at 1 AU (Willmer 2018: -26.76). */
const M_SUN_V = -26.76;
const DAY = 86400;

// ---------------------------------------------------------------------------
// Ices

export type IceId = 'H2O' | 'CO2' | 'CO';
export const ICE_IDS: IceId[] = ['H2O', 'CO2', 'CO'];

export interface Ice {
  id: IceId;
  /** Molecular mass, kg. */
  m: number;
  /** Vapour pressure P_v = A exp(-B / T): A in Pa, B in K. */
  A: number;
  B: number;
  /** Latent heat of sublimation, J/kg. Taken as L = B k / m (Clausius-Clapeyron),
   *  so it is consistent with the vapour-pressure law. Water: 2.83 MJ/kg (the
   *  measured value is 2.84), CO2: 0.60 MJ/kg (measured 0.57), CO: 0.23 MJ/kg
   *  (measured 0.29 incl. the solid's heat; fine for this purpose). */
  L: number;
  /** Photodissociation lifetime at 1 AU, s (quiet Sun, Huebner et al. 1992; about +-50%). */
  tauDis: number;
  /** Ionisation lifetime at 1 AU, s (photo-ionisation plus solar-wind charge exchange; about a factor 2). */
  tauIon: number;
}

function ice(id: IceId, amu: number, A: number, B: number, tauDis: number, tauIon: number): Ice {
  const m = amu * AMU;
  return { id, m, A, B, L: (B * K_B) / m, tauDis, tauIon };
}

/**
 * Vapour-pressure laws (Fanale & Salvail 1984, 1990):
 *   H2O 3.56e12 Pa exp(-6141.7/T)  (gives 611 Pa at the 273 K triple point)
 *   CO2 1.23e12 Pa exp(-3167.8/T)  (gives 1.0 atm at 194.7 K, the sublimation point)
 *   CO  1.2632e9 Pa exp(-764.16/T) (gives 15 kPa at the 68 K triple point)
 * Lifetimes: water's 8.3e4 s total is the classic Haser value (Huebner 1992,
 * quiet Sun); CO2 ~ 5e5 s dissociation; CO ~ 2.9e6 s dissociation; ion
 * lifetimes ~1-3e6 s.
 */
export const ICES: Record<IceId, Ice> = {
  H2O: ice('H2O', 18.015, 3.56e12, 6141.7, 8.6e4, 2.4e6),
  CO2: ice('CO2', 44.01, 1.23e12, 3167.8, 5.0e5, 2.0e6),
  CO: ice('CO', 28.01, 1.2632e9, 764.16, 2.9e6, 2.6e6),
};

/** Total destruction lifetime of a parent molecule at heliocentric distance rAU, s (scales as r^2). */
export function lifetime(iceId: IceId, rAU: number): number {
  const s = ICES[iceId];
  return (rAU * rAU) / (1 / s.tauDis + 1 / s.tauIon);
}

export function vapourPressure(s: Ice, T: number): number {
  return s.A * Math.exp(-s.B / T);
}

/** Free sublimation mass flux into vacuum (Hertz-Knudsen), kg/m^2/s: Z = P_v sqrt(m / 2 pi k T). */
export function sublimationFlux(s: Ice, T: number): number {
  return vapourPressure(s, T) * Math.sqrt(s.m / (2 * Math.PI * K_B * T));
}

export interface SurfaceBalance {
  /** Surface temperature, K. */
  T: number;
  /** Sublimation mass flux, kg/m^2/s. */
  Z: number;
  /** Fraction of the absorbed power that goes into sublimation (0..1). */
  fSub: number;
}

/**
 * Energy balance on a patch of pure ice absorbing `absorbed` W/m^2:
 *   absorbed = eps sigma T^4 + Z(T) L.
 * Heat conduction into the interior is neglected: comet nuclei have very low
 * thermal inertia (67P: 10-50 SI, Rosetta/MIRO, VIRTIS), so the surface is
 * close to instantaneous equilibrium. The right side increases monotonically
 * with T, so bisection on ln T always converges; 48 steps give ~1e-14 relative.
 */
export function surfaceBalance(s: Ice, absorbed: number, emissivity = EMISSIVITY): SurfaceBalance {
  if (!(absorbed > 0)) return { T: 0, Z: 0, fSub: 0 };
  let lo = Math.log(3), hi = Math.log(1000);
  for (let k = 0; k < 48; k++) {
    const mid = 0.5 * (lo + hi);
    const T = Math.exp(mid);
    const out = emissivity * SIGMA * T * T * T * T + sublimationFlux(s, T) * s.L;
    if (out > absorbed) hi = mid;
    else lo = mid;
  }
  const T = Math.exp(0.5 * (lo + hi));
  const Z = sublimationFlux(s, T);
  return { T, Z, fSub: Math.min(1, (Z * s.L) / absorbed) };
}

/** Surface balance for a patch at rAU with the Sun at zenith angle z (cosZ = cos z), Bond albedo A. */
export function surfaceAt(s: Ice, rAU: number, cosZ: number, albedo = 0.04): SurfaceBalance {
  return surfaceBalance(s, ((1 - albedo) * S0 * Math.max(0, cosZ)) / (rAU * rAU));
}

// 24-point Gauss-Legendre nodes on [0, 1] for the integral over cos z.
const GL_N = 24;
const GL_X: number[] = [];
const GL_W: number[] = [];
(function gaussLegendre() {
  // Newton iteration on the Legendre polynomial roots, mapped to [0, 1].
  const n = GL_N;
  for (let i = 1; i <= n; i++) {
    let x = Math.cos((Math.PI * (i - 0.25)) / (n + 0.5));
    let dp = 0;
    for (let it = 0; it < 100; it++) {
      let p0 = 1, p1 = x;
      for (let k = 2; k <= n; k++) {
        const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
        p0 = p1;
        p1 = p2;
      }
      dp = (n * (x * p1 - p0)) / (x * x - 1);
      const dx = p1 / dp;
      x -= dx;
      if (Math.abs(dx) < 1e-15) break;
    }
    GL_X.push(0.5 * (x + 1));
    GL_W.push(1 / ((1 - x * x) * dp * dp));
  }
})();

/**
 * Sublimation of one ice averaged over the sunlit hemisphere of a sphere,
 * kg/s per m^2 of TOTAL surface:
 *   Zbar = (1 / 4 pi R^2) * integral over the day side of Z(cos z) dA
 *        = (1/2) * integral_0^1 Z(mu) dmu      (dA = 2 pi R^2 dmu on a sphere).
 * Approximation: a slow rotator in instantaneous equilibrium (no night-side
 * sublimation, no thermal lag), the usual "standard model" for low-inertia
 * nuclei; a non-spherical nucleus is treated as a sphere of the same area.
 */
export function meanSublimation(s: Ice, rAU: number, albedo = 0.04): number {
  let sum = 0;
  for (let k = 0; k < GL_N; k++) sum += GL_W[k] * surfaceAt(s, rAU, GL_X[k], albedo).Z;
  return 0.5 * sum;
}

// ---------------------------------------------------------------------------
// Per-comet activity parameters

export interface CometActivity {
  /**
   * Effective active fraction of the total surface for each ice: the area of
   * exposed ice that would give the observed production in the model above.
   * For water this is close to the real active area; for CO2 and CO, which
   * sublimate from below a dust mantle, it is an effective area that stands
   * for gas diffusing up through the crust (it comes out far below 1%).
   * Values over 1 mean extra sources such as icy grains in the coma.
   */
  active: Record<IceId, number>;
  /**
   * Optional extra fall-off of water activity beyond rRef: the water active
   * fraction is multiplied by (r / rRef)^-steepness for r > rRef. It stands for
   * seasons and dust mantling, which make some comets' water production fall
   * much faster with distance than free sublimation does (67P: Q ~ r^-5.1
   * inbound, Hansen et al. 2016, against ~r^-2.5 from the energy balance alone).
   */
  steepness?: number;
  rRef?: number;
  /** Escaping dust-to-gas mass ratio. */
  dustToGas: number;
  /** Bulk density of dust grains, kg/m^3. */
  grainDensity: number;
  /** Differential size distribution slope q: dN/ds ~ s^-q. */
  sizeSlope: number;
  /** What the numbers were calibrated to (shown in tests and docs). */
  calibration: string;
}

/**
 * Calibration. The active fractions below were fitted (by running this model)
 * to the observed production rates listed in `calibration`; dust-to-gas ratios
 * are the published values. Observed numbers I am confident of are marked
 * "(firm)"; others are order-of-magnitude literature values "(approx)" or
 * nothing measured "(generic)", where typical Jupiter-family values are used.
 */
export const COMET_ACTIVITY: Record<string, CometActivity> = {
  halley: {
    active: { H2O: 0.5, CO2: 0.01, CO: 0.002 },
    dustToGas: 1.5,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration:
      'H2O 6.9e29 /s at 0.89 AU (Giotto NMS, 13 Mar 1986; firm). CO2 ~3% and CO ~4% of water (Giotto; approx). Dust/gas ~1-2 (Giotto DIDSY/PIA; approx).',
  },
  encke: {
    active: { H2O: 0.015, CO2: 0.0003, CO: 0.0001 },
    dustToGas: 10,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration:
      'H2O a few 1e28 /s near the 0.34 AU perihelion (approx; Encke is famously ~1% active). Dust/gas 10-30 by mass, dominated by big grains (Reach et al. 2000; approx).',
  },
  tempel1: {
    active: { H2O: 0.035, CO2: 0.001, CO: 0.0002 },
    dustToGas: 1,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration: 'H2O ~5e27 /s at 1.5 AU (Deep Impact, July 2005; approx). CO2/H2O ~7% (approx).',
  },
  borrelly: {
    active: { H2O: 0.1, CO2: 0.002, CO: 0.0005 },
    dustToGas: 1,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration: 'H2O ~3e28 /s at 1.36 AU (Deep Space 1 flyby 2001; approx).',
  },
  sw1: {
    active: { H2O: 0, CO2: 0, CO: 0.002 },
    dustToGas: 1,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration:
      'CO ~2e28 /s at ~6 AU, continuously (Senay & Jewitt 1994; later radio surveys give 1-5e28; approx). Water cannot sublimate at 6 AU; set to zero.',
  },
  tempeltuttle: {
    active: { H2O: 0.05, CO2: 0.002, CO: 0.0005 },
    dustToGas: 1,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration: 'No firm measurement (generic Jupiter-family-like values).',
  },
  cg67p: {
    active: { H2O: 0.2, CO2: 0.005, CO: 0.0005 },
    steepness: 2.5,
    rRef: 1.24,
    dustToGas: 1,
    grainDensity: 800,
    sizeSlope: 3.5,
    calibration:
      'H2O peak 1-3e28 /s near the 1.24 AU perihelion of Aug 2015 (Rosetta ROSINA/MIRO/VIRTIS; firm to a factor ~2); ~1e25 /s at 3.9 AU in mid-2014 (MIRO, Gulkis et al. 2015; approx); Q ~ r^-5 inbound (Hansen et al. 2016), hence steepness 2.5. CO2 ~5-10% of water at perihelion (approx). Escaping dust/gas ~1: Rotundi et al. 2015 give 4+-2 for all dust leaving the surface, but much of the large debris falls back (airfall), and the measured mass change (~1e10 kg, Patzold et al. 2016) against ~6e9 kg of gas (Hansen et al. 2016) leaves room for about as much dust as gas. Grain density 800 kg/m^3 (Fulle 2016). Mass lost in 2015 ~1e10 kg, 0.1% (Patzold 2016; firm).',
  },
  wild2: {
    active: { H2O: 0.12, CO2: 0.003, CO: 0.0005 },
    dustToGas: 1,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration: 'H2O ~1e28 /s near 1.6-1.9 AU (Stardust era; approx).',
  },
  hartley2: {
    active: { H2O: 0.6, CO2: 0.04, CO: 0.001 },
    dustToGas: 1,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration:
      'H2O ~1e28 /s at 1.06 AU (EPOXI 2010, A\'Hearn et al. 2011; firm to a factor 2) from a 2.3 km nucleus: hyperactive, much of the water comes from icy grains lifted by CO2. CO2 ~1e27 /s (approx).',
  },
  swifttuttle: {
    active: { H2O: 0.05, CO2: 0.002, CO: 0.0005 },
    dustToGas: 1,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration: 'No firm measurement (generic values; 1992 apparition H2O of order 1e29-1e30 /s).',
  },
  halebopp: {
    active: { H2O: 0.25, CO2: 0.003, CO: 0.006 },
    dustToGas: 5,
    grainDensity: 1000,
    sizeSlope: 3.5,
    calibration:
      'H2O ~1e31 /s and CO ~2e30 /s at the 0.91 AU perihelion of April 1997 (Biver et al. 1997, 2002; firm to a factor 2); CO-driven activity already at 6-7 AU. Very dusty: dust/gas ~5 (approx).',
  },
};

/** Typical values for a comet that has no row above. */
export const DEFAULT_ACTIVITY: CometActivity = {
  active: { H2O: 0.05, CO2: 0.002, CO: 0.0005 },
  dustToGas: 1,
  grainDensity: 1000,
  sizeSlope: 3.5,
  calibration: 'generic',
};

export function activityParams(id: string): CometActivity {
  return COMET_ACTIVITY[id] ?? DEFAULT_ACTIVITY;
}

const byId = new Map(COMET_DATA.map((x) => [x.id, x]));

function cometData(c: CometData | string): CometData {
  if (typeof c !== 'string') return c;
  const d = byId.get(c);
  if (!d) throw new Error(`unknown comet ${c}`);
  return d;
}

/** Surface area of a triaxial ellipsoid (Knud Thomsen's formula, error < 1.1%); full axes in m. */
function ellipsoidArea(ax: number, by: number, cz: number): number {
  const p = 1.6075;
  const a = (ax / 2) ** p, b = (by / 2) ** p, c = (cz / 2) ** p;
  return 4 * Math.PI * ((a * b + a * c + b * c) / 3) ** (1 / p);
}

/** Nucleus surface area, m^2 (sum of both lobes for a two-lobed nucleus; the neck is ignored). */
export function nucleusArea(c: CometData | string): number {
  const d = cometData(c);
  const [x, y, z] = d.axesKm;
  let A = ellipsoidArea(x * 1e3, y * 1e3, z * 1e3);
  if (d.smallLobeKm) {
    const [u, v, w] = d.smallLobeKm;
    A += ellipsoidArea(u * 1e3, v * 1e3, w * 1e3);
  }
  return A;
}

/** Radius of the sphere with the nucleus's volume, m (for gravity and the drag model). */
export function nucleusRadius(c: CometData | string): number {
  const d = cometData(c);
  const vol = (s: number[]) => (s[0] * s[1] * s[2]) / 8;
  let V = vol(d.axesKm);
  if (d.smallLobeKm) V += vol(d.smallLobeKm);
  return Math.cbrt(V) * 1e3;
}

// ---------------------------------------------------------------------------
// Production rates

/** Gas outflow speed, m/s: 0.85 r^-0.5 km/s (Biver et al. 1997). */
export function gasSpeed(rAU: number): number {
  return 850 / Math.sqrt(rAU);
}

export interface Production {
  rAU: number;
  /** Molecules per second, per ice. */
  Q: Record<IceId, number>;
  /** kg/s, per ice. */
  gasKg: Record<IceId, number>;
  /** Total gas, molecules/s and kg/s. */
  Qtotal: number;
  gasTotal: number;
  /** Escaping dust, kg/s (dust-to-gas ratio times gas, limited to grains the gas can lift; see dustBins). */
  dust: number;
  /** Gas outflow speed, m/s. */
  vGas: number;
}

function makeProduction(d: CometData, rAU: number, gasKg: Record<IceId, number>): Production {
  const p = activityParams(d.id);
  const Q = { H2O: gasKg.H2O / ICES.H2O.m, CO2: gasKg.CO2 / ICES.CO2.m, CO: gasKg.CO / ICES.CO.m };
  const gasTotal = gasKg.H2O + gasKg.CO2 + gasKg.CO;
  return {
    rAU,
    Q,
    gasKg,
    Qtotal: Q.H2O + Q.CO2 + Q.CO,
    gasTotal,
    dust: gasTotal * p.dustToGas,
    vGas: gasSpeed(rAU),
  };
}

/** Effective active fraction of one ice at rAU (water's optional seasonal fall-off applied). */
function activeFraction(p: CometActivity, id: IceId, rAU: number): number {
  let f = p.active[id];
  if (id === 'H2O' && p.steepness && p.rRef && rAU > p.rRef) f *= (rAU / p.rRef) ** -p.steepness;
  return f;
}

/**
 * Production rates at heliocentric distance rAU, solved from the energy
 * balance (slow: ~0.3 ms). Q_i = active_i * area * Zbar_i(r).
 */
export function productionExact(c: CometData | string, rAU: number): Production {
  const d = cometData(c);
  const p = activityParams(d.id);
  const area = nucleusArea(d);
  const gasKg = { H2O: 0, CO2: 0, CO: 0 } as Record<IceId, number>;
  for (const id of ICE_IDS) {
    const f = activeFraction(p, id, rAU);
    if (f > 0) gasKg[id] = f * area * meanSublimation(ICES[id], rAU, d.albedo);
  }
  return makeProduction(d, rAU, gasKg);
}

// Zbar depends on r and the albedo only through the absorbed flux, x = (1 - A) / r^2
// (in units of S0), so one table per ice in ln x serves every comet. 240 points
// from x = 1e-6 (r ~ 1000 AU) to 1e3 (r ~ 0.03 AU); built once (~0.1 s) on the
// first production() call.
const TAB_X0 = 1e-6, TAB_X1 = 1e3, TAB_N = 240;
const TAB_L0 = Math.log(TAB_X0), TAB_DL = (Math.log(TAB_X1) - TAB_L0) / (TAB_N - 1);
let zTable: Float64Array | null = null;
const areas = new WeakMap<CometData, number>();

function zbarTable(): Float64Array {
  if (zTable) return zTable;
  const t = new Float64Array(TAB_N * 3);
  for (let k = 0; k < TAB_N; k++) {
    const x = Math.exp(TAB_L0 + k * TAB_DL);
    // r with albedo 0 giving this x.
    for (let j = 0; j < 3; j++) t[k * 3 + j] = Math.log(meanSublimation(ICES[ICE_IDS[j]], 1 / Math.sqrt(x), 0) + 1e-300);
  }
  return (zTable = t);
}

/** Zbar (kg/s per m^2 of total surface) for ice j at absorbed-flux parameter x, from the table. */
function zbarAt(j: number, x: number): number {
  const t = zbarTable();
  // Beyond the ends: sublimation is energy-limited near the Sun and negligible far
  // out, so scale the end values in proportion to x.
  if (x >= TAB_X1) return Math.exp(t[(TAB_N - 1) * 3 + j]) * (x / TAB_X1);
  if (x <= TAB_X0) return Math.exp(t[j]) * (x / TAB_X0);
  const u = (Math.log(x) - TAB_L0) / TAB_DL;
  const k = Math.min(TAB_N - 2, Math.floor(u));
  const f = u - k;
  const v = t[k * 3 + j] * (1 - f) + t[(k + 1) * 3 + j] * f;
  return v > -650 ? Math.exp(v) : 0;
}

/**
 * Production rates at rAU (cheap, ~2 µs: log-log interpolation in a table
 * shared by all comets; agrees with productionExact to ~1%).
 */
export function production(c: CometData | string, rAU: number): Production {
  const d = cometData(c);
  const p = activityParams(d.id);
  let area = areas.get(d);
  if (area === undefined) areas.set(d, (area = nucleusArea(d)));
  const x = (1 - d.albedo) / (rAU * rAU);
  const gasKg = { H2O: 0, CO2: 0, CO: 0 } as Record<IceId, number>;
  for (let j = 0; j < 3; j++) {
    const id = ICE_IDS[j];
    const f = activeFraction(p, id, rAU);
    if (f > 0) gasKg[id] = f * area * zbarAt(j, x);
  }
  return makeProduction(d, rAU, gasKg);
}

// ---------------------------------------------------------------------------
// Gas coma (Haser)

/** Parent scale length ℓ = v tau, m. */
export function scaleLength(iceId: IceId, rAU: number): number {
  return gasSpeed(rAU) * lifetime(iceId, rAU);
}

/** Haser parent density, molecules/m^3, at distance d (m): n = Q / (4 pi v d^2) exp(-d / ℓ). */
export function haserDensity(Q: number, v: number, l: number, d: number): number {
  return (Q / (4 * Math.PI * v * d * d)) * Math.exp(-d / l);
}

/**
 * Haser column density, molecules/m^2, at projected distance p from the
 * nucleus: N(p) = Q / (4 pi v p) * integral_{-pi/2}^{pi/2} exp(-p / (ℓ cos θ)) dθ
 * (substituting z = p tan θ along the line of sight); 24-point Gauss-Legendre.
 * For p << ℓ this is Q / (4 v p).
 */
export function haserColumn(Q: number, v: number, l: number, p: number): number {
  let sum = 0;
  for (let k = 0; k < GL_N; k++) {
    const th = GL_X[k] * (Math.PI / 2); // symmetric: integrate 0..pi/2 and double
    sum += GL_W[k] * Math.exp(-p / (l * Math.cos(th)));
  }
  return (Q / (4 * Math.PI * v * p)) * sum * Math.PI; // 2 halves x (pi/2) Jacobian
}

/** Number density of one gas, molecules/m^3, at distance d (m) from the nucleus. */
export function gasDensity(pr: Production, iceId: IceId, d: number): number {
  return haserDensity(pr.Q[iceId], pr.vGas, scaleLength(iceId, pr.rAU), d);
}

/**
 * A size for the gas coma: the projected radius, m, where the column of all
 * parent gases falls to `threshold` molecules/m^2 (default 1e17 m^-2 =
 * 1e13 cm^-2, roughly where a bright comet's coma fades into the sky in
 * long-exposure images). Zero if the column never reaches it.
 */
export function comaRadius(pr: Production, threshold = 1e17): number {
  const col = (p: number) => {
    let s = 0;
    for (const id of ICE_IDS) if (pr.Q[id] > 0) s += haserColumn(pr.Q[id], pr.vGas, scaleLength(id, pr.rAU), p);
    return s;
  };
  let lo = Math.log(1e3), hi = Math.log(1e11);
  if (col(1e3) < threshold) return 0;
  for (let k = 0; k < 50; k++) {
    const mid = 0.5 * (lo + hi);
    if (col(Math.exp(mid)) > threshold) lo = mid;
    else hi = mid;
  }
  return Math.exp(0.5 * (lo + hi));
}

// ---------------------------------------------------------------------------
// Dust

/** Smallest and largest grain radius modelled, m (1 µm to 1 cm). */
export const GRAIN_MIN = 1e-6;
export const GRAIN_MAX = 1e-2;
/** Size bins: 8 half-decade bins in radius, edges 1, 3.16, 10, ... 10,000 µm. */
export const DUST_BIN_EDGES: number[] = Array.from({ length: 9 }, (_, k) => GRAIN_MIN * 10 ** (k / 2));
/** Drag coefficient of a grain in free-molecular flow (~2 for a sphere). */
const C_DRAG = 2;
/** Geometric albedo of dust grains (dark, like the nucleus; ~0.04-0.05 measured). */
export const DUST_ALBEDO = 0.04;
/** Largest beta used when propagating grains: beyond ~1 the Sun repels them (only sub-µm grains, outside the model). */
const BETA_MAX = 0.95;

/**
 * Radiation-pressure to gravity ratio for a grain of radius s (m) and density
 * rho (kg/m^3): beta = 5.77e-4 Qpr / (rho s) (Burns et al. 1979; the constant
 * is 3 L_sun / (16 pi G M_sun c)). Qpr ~ 1 for grains much larger than the
 * wavelength of sunlight, which holds from 1 µm up.
 */
export function beta(s: number, rho: number, Qpr = 1): number {
  return (5.77e-4 * Qpr) / (rho * s);
}

/**
 * Terminal ejection speed of a grain of radius s, m/s.
 *
 * Gas drag on a grain: F = (1/2) C_D pi s^2 rho_g v_g^2 with the outflowing gas
 * density rho_g(R) = Qm / (4 pi R^2 v_g) (Qm in kg/s). The grain's acceleration
 * is a = 3 C_D Qm v_g / (32 pi rho_d s R^2). Integrating from the surface R_n
 * outwards (grain speed << gas speed) gives
 *   v_drag^2 = 3 C_D Qm v_g / (16 pi rho_d s R_n),
 * Whipple's (1951) law v ~ (Qm / (s R_n))^(1/2), i.e. v ~ sqrt(beta) at a given
 * comet and distance. Gravity takes off the escape speed:
 *   v_inf^2 = v_drag^2 - 2 G M / R_n,
 * which is zero at the largest liftable grain
 *   s_max = 3 C_D Qm v_g / (32 pi rho_d G M)   (drag = gravity at the surface).
 * Small grains cannot outrun the gas, so the result is softly capped at v_g:
 *   v = v_inf / sqrt(1 + (v_inf / v_g)^2).
 * The gas flux is taken as spread evenly over the whole nucleus; real dust
 * leaves faster from active spots (a factor ~2).
 */
export function grainSpeed(s: number, rho: number, gasKg: number, vGas: number, Rn: number, M: number): number {
  const vd2 = (3 * C_DRAG * gasKg * vGas) / (16 * Math.PI * rho * s * Rn);
  const v2 = vd2 - (2 * G * M) / Rn;
  if (!(v2 > 0)) return 0;
  const v = Math.sqrt(v2);
  return v / Math.sqrt(1 + (v / vGas) ** 2);
}

/** Largest grain radius the gas can lift off the nucleus, m. */
export function largestGrain(gasKg: number, vGas: number, rho: number, M: number): number {
  return (3 * C_DRAG * gasKg * vGas) / (32 * Math.PI * rho * G * M);
}

/** integral_a^b s^p ds */
function powInt(p: number, a: number, b: number): number {
  if (b <= a) return 0;
  if (Math.abs(p + 1) < 1e-12) return Math.log(b / a);
  return (b ** (p + 1) - a ** (p + 1)) / (p + 1);
}

export interface DustBin {
  /** Radius range and representative (geometric mean) radius, m. */
  sMin: number;
  sMax: number;
  s: number;
  beta: number;
  /** Ejection speed of the representative grain, m/s. */
  speed: number;
  /** Escaping mass and number rate, kg/s and grains/s. */
  massRate: number;
  numberRate: number;
  /** Geometric cross-section production, m^2/s. */
  areaRate: number;
  /** Apex distance on the sunward side, m: v^2 / (2 beta g_sun). Grains turn back into the tail here. */
  apex: number;
}

/**
 * The escaping dust split into the 8 size bins: differential size distribution
 * dN/ds ~ s^-q from 1 µm up to the smaller of 1 cm and the largest liftable
 * grain, normalised to the dust mass rate. With q = 3.5 (Dohnanyi's collisional
 * value; 67P's dust gave 3-4, Fulle et al. 2016) the mass sits in the big
 * grains and the cross-section, which makes the light, in the small ones.
 */
export function dustBins(c: CometData | string, pr: Production): DustBin[] {
  const d = cometData(c);
  const p = activityParams(d.id);
  const rho = p.grainDensity, q = p.sizeSlope;
  const Rn = nucleusRadius(d);
  const sTop = Math.min(GRAIN_MAX, largestGrain(pr.gasTotal, pr.vGas, rho, d.mass));
  const out: DustBin[] = [];
  const massNorm = sTop > GRAIN_MIN ? (4 / 3) * Math.PI * rho * powInt(3 - q, GRAIN_MIN, sTop) : 0;
  const C = massNorm > 0 ? pr.dust / massNorm : 0; // dN/ds = C s^-q per second
  const gSun = MU_SUN / (pr.rAU * AU) ** 2;
  for (let k = 0; k < DUST_BIN_EDGES.length - 1; k++) {
    const a = DUST_BIN_EDGES[k], b0 = DUST_BIN_EDGES[k + 1];
    const b = Math.min(b0, sTop);
    const s = Math.sqrt(a * b0);
    const be = beta(s, rho);
    const speed = b > a ? grainSpeed(Math.sqrt(a * b), rho, pr.gasTotal, pr.vGas, Rn, d.mass) : 0;
    const numberRate = C * powInt(-q, a, b);
    out.push({
      sMin: a,
      sMax: b0,
      s,
      beta: be,
      speed,
      massRate: C * (4 / 3) * Math.PI * rho * powInt(3 - q, a, b),
      numberRate,
      areaRate: C * Math.PI * powInt(2 - q, a, b),
      apex: speed > 0 ? (speed * speed) / (2 * be * gSun) : 0,
    });
  }
  return out;
}

export interface DustField {
  /** Outward dust mass flux through a sphere at that distance, kg/m^2/s. */
  massFlux: number;
  /** Dust mass density, kg/m^3 (impact rate on a ship = density x relative speed x area). */
  massDensity: number;
  /** Grain number density per bin, grains/m^3, with each bin's size and speed. */
  bins: { sMin: number; sMax: number; s: number; speed: number; numberDensity: number }[];
}

/**
 * Dust at distance d (m) from the nucleus, for hazards (C5). Steady radial
 * outflow per bin: n_k = Ndot_k / (4 pi d^2 v_k). Beyond a bin's apex distance
 * the grains have been turned back by radiation pressure into the tail; that is
 * modelled crudely by a factor exp(-d / apex). Good within ~1,000s of km of the
 * nucleus (where the hazard is); the tail is sampled by sampleDustTail. Grains
 * too slow to escape (bound debris) are not included.
 */
export function dustAt(c: CometData | string, rAU: number, d: number): DustField {
  const pr = production(c, rAU);
  const bins = dustBins(c, pr);
  const sph = 4 * Math.PI * d * d;
  let massFlux = 0, massDensity = 0;
  const out: DustField['bins'] = [];
  for (const b of bins) {
    const cut = b.apex > 0 ? Math.exp(-d / b.apex) : 0;
    const n = b.speed > 0 ? (b.numberRate / (sph * b.speed)) * cut : 0;
    massFlux += (b.massRate / sph) * cut;
    if (b.speed > 0) massDensity += (b.massRate / (sph * b.speed)) * cut;
    out.push({ sMin: b.sMin, sMax: b.sMax, s: b.s, speed: b.speed, numberDensity: n });
  }
  return { massFlux, massDensity, bins: out };
}

/**
 * A'Hearn's Afrho, m (multiply by 100 for the usual cm): albedo x filling
 * factor x aperture radius. For a steady 1/d^2 dust coma the number of grains
 * inside a cylinder of radius ρ is Ndot pi ρ / (2 v), so
 *   Afρ = A * sum_k areaRate_k / (2 v_k),
 * independent of ρ (ρ well inside the apex distance). A = 4 p at zero phase,
 * with p the grains' geometric albedo.
 */
export function afrho(c: CometData | string, rAU: number): number {
  const pr = production(c, rAU);
  let s = 0;
  for (const b of dustBins(c, pr)) if (b.speed > 0) s += b.areaRate / (2 * b.speed);
  return 4 * DUST_ALBEDO * s;
}

// ---------------------------------------------------------------------------
// Brightness

/**
 * JPL's total-magnitude law m = M1 + 5 log10(delta) + K1 log10(r) (AU); null
 * where JPL has no M1/K1. Caution: for most Jupiter-family comets JPL's M1/K1
 * are fits to small-aperture CCD magnitudes and come out 2-5 mag fainter than
 * the whole coma (Encke reaches naked-eye brightness near perihelion; its law
 * says 13th magnitude), and Hale-Bopp's law (K1 = 4) fits distant data and
 * misses its perihelion brightness (about -0.8) by six magnitudes. Halley's
 * law (ICQ handbook) is a true total-magnitude law and the model matches it.
 */
export function jplMagnitude(c: CometData | string, rAU: number, deltaAU: number): number | null {
  const d = cometData(c);
  if (d.M1 == null || d.K1 == null) return null;
  return d.M1 + 5 * Math.log10(deltaAU) + d.K1 * Math.log10(rAU);
}

/**
 * Physical total visual magnitude at zero phase: sunlight scattered by the
 * nucleus and by the whole dust coma. The coma's cross-section is the area of
 * grains inside their apex distance, sum_k areaRate_k * apex_k / v_k (each
 * grain spends apex / v there; for v << v_gas the apex distance is the same for
 * all sizes, so this is a well-defined coma). Gas emission (C2, CN bands) is
 * left out, so gas-rich comets come out fainter than visual estimates.
 *   m = m_sun - 2.5 log10( p C / (r^2 Δ^2) ),  r in AU, Δ in m.
 */
export function modelMagnitude(c: CometData | string, rAU: number, deltaAU: number): number {
  const d = cometData(c);
  const pr = production(d, rAU);
  let C = 0;
  for (const b of dustBins(d, pr)) if (b.speed > 0) C += (b.areaRate * b.apex) / b.speed;
  const Rn = Math.sqrt(nucleusArea(d) / (4 * Math.PI));
  const flux = (DUST_ALBEDO * C + d.albedo * Math.PI * Rn * Rn) / (rAU * rAU * (deltaAU * AU) ** 2);
  return M_SUN_V - 2.5 * Math.log10(flux);
}

// ---------------------------------------------------------------------------
// Orbit helpers

export interface HelioState {
  pos: Vec3;
  vel: Vec3;
}

/**
 * Kepler elements of a comet at time t (s since J2000), from the yearly JPL
 * Horizons row nearest to t (heliocentric, ecliptic J2000). The game's own
 * rails (C0) may hold the comet differently; this is for the activity model,
 * tests and tail sampling.
 */
export function cometElements(c: CometData | string, t: number): Elements {
  const d = cometData(c);
  const rows = d.elements;
  let best = rows[0];
  for (const r of rows) if (Math.abs(r[0] - t) < Math.abs(best[0] - t)) best = r;
  return rowElements(best);
}

function rowElements(row: CometData['elements'][number]): Elements {
  const [epoch, e, q, iDeg, nodeDeg, argpDeg, tp] = row;
  const a = q / (1 - e);
  const n = Math.sqrt(MU_SUN / Math.abs(a) ** 3);
  const rad = Math.PI / 180;
  return { a, e, i: iDeg * rad, lan: nodeDeg * rad, argp: argpDeg * rad, M0: n * (epoch - tp), epoch };
}

/**
 * Heliocentric position and velocity of a comet at t. Between two yearly rows
 * the states from both rows' Kepler orbits are blended linearly in time, so the
 * path is continuous (switching rows outright jumps by up to ~1e4 km where the
 * planets have bent the orbit); outside the 2020-2070 span the end row is used.
 */
export function cometState(c: CometData | string, t: number): HelioState {
  const rows = cometData(c).elements;
  const pos = vec3(), vel = vec3();
  let k = 0;
  while (k < rows.length - 1 && rows[k + 1][0] <= t) k++;
  if (t <= rows[0][0] || k >= rows.length - 1) {
    keplerStateAt(rowElements(rows[k]), MU_SUN, t, pos, vel);
    return { pos, vel };
  }
  const p2 = vec3(), v2 = vec3();
  keplerStateAt(rowElements(rows[k]), MU_SUN, t, pos, vel);
  keplerStateAt(rowElements(rows[k + 1]), MU_SUN, t, p2, v2);
  // Blend, and give the velocity the time derivative of the blend (so a grain
  // launched from this state follows the comet's path closely).
  const span = rows[k + 1][0] - rows[k][0];
  const w = (t - rows[k][0]) / span;
  const dx = p2.x - pos.x, dy = p2.y - pos.y, dz = p2.z - pos.z;
  vel.x += (v2.x - vel.x) * w + dx / span;
  vel.y += (v2.y - vel.y) * w + dy / span;
  vel.z += (v2.z - vel.z) * w + dz / span;
  pos.x += dx * w; pos.y += dy * w; pos.z += dz * w;
  return { pos, vel };
}

// ---------------------------------------------------------------------------
// Dust tail (syndynes and synchrones)

/**
 * Present position of a grain released at tRelease, heliocentric, m.
 * The grain leaves the nucleus with the comet's velocity plus its ejection
 * speed `vEj` straight toward the Sun: dust comes off the day side, and the
 * sunward direction is the mean of a dayside cosine-weighted outflow. (The
 * spread of directions widens the tail; the renderer can add that as a blur
 * of order vEj * age.) It then flies a Kepler orbit about the Sun with gravity
 * reduced by radiation pressure, mu' = mu (1 - beta) (Finson & Probstein 1968).
 */
export function grainPosition(
  stateAt: (t: number) => HelioState,
  b: number,
  tRelease: number,
  tNow: number,
  vEj = 0,
  out: Vec3 = vec3(),
): Vec3 {
  return launchGrain(stateAt(tRelease), b, tRelease, tNow, vEj, out);
}

/** grainPosition from the comet's state at release. */
export function launchGrain(s: HelioState, b: number, tRelease: number, tNow: number, vEj = 0, out: Vec3 = vec3()): Vec3 {
  if (tNow === tRelease) {
    out.x = s.pos.x; out.y = s.pos.y; out.z = s.pos.z;
    return out;
  }
  const r = Math.hypot(s.pos.x, s.pos.y, s.pos.z);
  const v = vec3(s.vel.x - (s.pos.x / r) * vEj, s.vel.y - (s.pos.y / r) * vEj, s.vel.z - (s.pos.z / r) * vEj);
  const mu = MU_SUN * (1 - Math.min(BETA_MAX, b));
  keplerStateAt(elementsFromState(s.pos, v, mu, tRelease), mu, tNow, out);
  return out;
}

export interface TailGrain {
  /** Heliocentric position now, m. */
  pos: Vec3;
  /** Grain radius, m, and its beta. */
  s: number;
  beta: number;
  /** Release time, s. */
  tRelease: number;
  /**
   * Geometric cross-section of all the grains this sample stands for, m^2.
   * Brightness = weight * DUST_ALBEDO * phase function * (S0 / r_grain^2 in AU).
   */
  weight: number;
}

/** Radical-inverse (Halton) sequence: deterministic, evenly spread samples. */
function halton(i: number, base: number): number {
  let f = 1, r = 0;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

export interface TailOptions {
  /** Number of grains (default 2000). */
  n?: number;
  /** Oldest release, s before now (default 60 days). */
  maxAge?: number;
  /** Number of release times (synchrones) the grains are spread over (default 64). */
  synchrones?: number;
  /** Grain radius range sampled, m (default 1 µm to 1 cm). */
  sMin?: number;
  sMax?: number;
}

/**
 * Sample the dust tail. Release times are `synchrones` evenly spaced ages
 * (j + 1/2) maxAge / m; grain k is released on synchrone k mod m with a size
 * spread evenly in ln s by a radical-inverse (Halton, base 3) sequence, so the
 * result is deterministic. Each grain is placed by Kepler from the comet's
 * state at release (see grainPosition), with its ejection speed from the
 * production at that time. A sample stands for the grains in its share of
 * d(ln s) x d(age), so its weight is
 *   Mdot_dust(t_rel) * (cross-section per kg per unit ln s at s) * Δln s * maxAge / n.
 * Grains bigger than the comet could lift at release get weight 0. The grains
 * of one size form a syndyne; those of one release time, a synchrone.
 * Cost: one stateAt and one production per synchrone, then ~1-2 µs a grain
 * (2,000 grains ~ 3-5 ms in all): call it when the comet has moved appreciably
 * (game minutes to hours), not every frame.
 */
export function sampleDustTail(
  c: CometData | string,
  stateAt: (t: number) => HelioState,
  tNow: number,
  opts: TailOptions = {},
): TailGrain[] {
  const d = cometData(c);
  const p = activityParams(d.id);
  const n = opts.n ?? 2000, maxAge = opts.maxAge ?? 60 * DAY;
  const m = Math.max(1, Math.min(n, opts.synchrones ?? 64));
  const sMin = opts.sMin ?? GRAIN_MIN, sMax = opts.sMax ?? GRAIN_MAX;
  const rho = p.grainDensity, q = p.sizeSlope;
  const Rn = nucleusRadius(d);
  const lnSpan = Math.log(sMax / sMin);
  // Per synchrone: release time, comet state, production and size cut-off.
  const sync = Array.from({ length: m }, (_, j) => {
    const tRel = tNow - (maxAge * (j + 0.5)) / m;
    const st = stateAt(tRel);
    const pr = production(d, Math.hypot(st.pos.x, st.pos.y, st.pos.z) / AU);
    const sTop = Math.min(GRAIN_MAX, largestGrain(pr.gasTotal, pr.vGas, rho, d.mass));
    const norm = sTop > GRAIN_MIN ? (4 / 3) * Math.PI * rho * powInt(3 - q, GRAIN_MIN, sTop) : 0;
    return { tRel, st, pr, sTop, norm };
  });
  const out: TailGrain[] = [];
  for (let k = 0; k < n; k++) {
    const sy = sync[k % m];
    const s = sMin * Math.exp(lnSpan * halton(k + 1, 3));
    let weight = 0, vEj = 0;
    if (s < sy.sTop && sy.norm > 0) {
      // Cross-section per kg per unit ln s: pi s^2 * C s^-q * s, with C from the mass normalisation.
      const perKg = (Math.PI * s ** (3 - q)) / sy.norm;
      weight = (sy.pr.dust * perKg * lnSpan * maxAge) / n;
      vEj = grainSpeed(s, rho, sy.pr.gasTotal, sy.pr.vGas, Rn, d.mass);
    }
    const b = beta(s, rho);
    out.push({ pos: launchGrain(sy.st, b, sy.tRel, tNow, vEj), s, beta: b, tRelease: sy.tRel, weight });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ion tail

export interface IonTail {
  /** Unit vector the tail points along (heliocentric frame). */
  dir: Vec3;
  /** Angle between the tail and the anti-sunward direction, degrees: tan α ≈ v_comet,perp / v_wind. */
  aberrationDeg: number;
  /** Length scale, m: wind speed in the comet's frame x 1 day. */
  length: number;
  /** Ions made per second (sum over gases of Q x fraction ionised before dissociation). */
  ionRate: number;
}

/**
 * Ion tail: ions are picked up by the solar wind (radial, ~400 km/s) and
 * stream along the wind's velocity as seen from the comet, v_wind r̂ - v_comet,
 * so the tail points away from the Sun, swept back by a few degrees.
 * Length: the ions stay bright (CO+ and H2O+ fluorescence) and bunched for
 * about a day before they disperse; 1 day at 400 km/s is 3.5e7 km, matching
 * the observed 1e7-1e8 km. The ion yield per gas is τ_dis / (τ_dis + τ_ion),
 * the fraction of molecules ionised before they are broken up (both lifetimes
 * scale as r^2, so the yield does not depend on r).
 */
export function ionTail(pos: Vec3, vel: Vec3, pr: Production): IonTail {
  const r = Math.hypot(pos.x, pos.y, pos.z);
  const ux = pos.x / r, uy = pos.y / r, uz = pos.z / r;
  const wx = SOLAR_WIND * ux - vel.x, wy = SOLAR_WIND * uy - vel.y, wz = SOLAR_WIND * uz - vel.z;
  const w = Math.hypot(wx, wy, wz);
  const dir = vec3(wx / w, wy / w, wz / w);
  const cosA = Math.max(-1, Math.min(1, dir.x * ux + dir.y * uy + dir.z * uz));
  let ionRate = 0;
  for (const id of ICE_IDS) {
    const s = ICES[id];
    ionRate += (pr.Q[id] * s.tauDis) / (s.tauDis + s.tauIon);
  }
  return { dir, aberrationDeg: (Math.acos(cosA) * 180) / Math.PI, length: w * DAY, ionRate };
}

// ---------------------------------------------------------------------------
// Mass loss

export interface OrbitLoss {
  /** Gas and escaping dust lost in one orbit, kg. */
  gas: number;
  dust: number;
  total: number;
  /** Fraction of the nucleus's mass. */
  fraction: number;
  /** Water alone, kg. */
  water: number;
}

/**
 * Mass lost in one orbit of perihelion distance q (m) and eccentricity e < 1,
 * integrating production over time in eccentric anomaly (dt = (1 - e cos E) / n dE,
 * 4,000 steps, so the perihelion passage is well resolved).
 */
export function massLossPerOrbit(c: CometData | string, q: number, e: number): OrbitLoss {
  const d = cometData(c);
  if (!(e < 1)) throw new Error('massLossPerOrbit needs a closed orbit');
  const a = q / (1 - e);
  const nMot = Math.sqrt(MU_SUN / (a * a * a));
  const N = 4000, dE = (2 * Math.PI) / N;
  let gas = 0, dust = 0, water = 0;
  for (let k = 0; k < N; k++) {
    const E = -Math.PI + (k + 0.5) * dE;
    const fac = 1 - e * Math.cos(E);
    const dt = (fac / nMot) * dE;
    const pr = production(d, (a * fac) / AU);
    gas += pr.gasTotal * dt;
    dust += pr.dust * dt;
    water += pr.gasKg.H2O * dt;
  }
  return { gas, dust, total: gas + dust, fraction: (gas + dust) / d.mass, water };
}

/** Perihelion distance (m) and eccentricity of a comet's orbit at time t (from the JPL rows). */
export function orbitShape(c: CometData | string, t: number): { q: number; e: number } {
  const el = cometElements(c, t);
  return { q: el.a * (1 - el.e), e: el.e };
}
