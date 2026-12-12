// The arithmetic behind re-entry glow (render/reentry.ts), with no three.js so
// it is easy to test: blackbody colour and brightness of a hot skin, the shock
// layer's brightness and colour from the sim's heat rate and gas, its stand-off
// distance, the wake's length, and the per-face weights the hull shader uses
// (mirrored here so the mask can be checked against a model's normals).
//
// Brightness is in the renderer's HDR units, where a sunlit white hull is
// about 1 and bloom starts at about 1.25 (fx.ts). A photograph of a re-entry
// is exposed for the glow, so these are not absolute luminances (a 900 K
// skin is really about 10^-5 of a sunlit hull; see blackbodyLuminance): the
// skin's brightness follows sigma T^4 relative to 1,600 K, which keeps the
// colour sequence (dull red, orange, yellow-white) readable in one picture.

// ---------------------------------------------------------------- blackbody

const H = 6.62607015e-34, C = 299792458, KB = 1.380649e-23;

/** Planck spectral radiance, W / (m^2 sr m), at wavelength lambda (m) and temperature T (K). */
export function planck(lambda: number, T: number): number {
  const x = (H * C) / (lambda * KB * T);
  if (x > 700) return 0;
  return (2 * H * C * C) / Math.pow(lambda, 5) / Math.expm1(x);
}

/** A piecewise Gaussian (Wyman, Sloan and Shirley 2013, the CIE 1931 multi-lobe fit), lambda in nm. */
const g = (l: number, mu: number, s1: number, s2: number) => {
  const t = (l - mu) / (l < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
};
/** CIE 1931 2-degree colour matching functions, analytic fit; lambda in nm. */
export function cie(l: number): [number, number, number] {
  return [
    1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2),
    0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1),
    1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8),
  ];
}

/** CIE XYZ of a blackbody at T (K): the integral of Planck times the matching functions, 360..830 nm (units: W/(m^2 sr) per unit of the functions). */
export function blackbodyXYZ(T: number): [number, number, number] {
  let X = 0, Y = 0, Z = 0;
  const step = 5;
  for (let l = 360; l <= 830; l += step) {
    const b = planck(l * 1e-9, T) * step * 1e-9;
    const [x, y, z] = cie(l);
    X += x * b; Y += y * b; Z += z * b;
  }
  return [X, Y, Z];
}

/** Chromaticity (x, y) of a blackbody at T. */
export function blackbodyXY(T: number): [number, number] {
  const [X, Y, Z] = blackbodyXYZ(T);
  const s = X + Y + Z;
  return s > 0 ? [X / s, Y / s] : [0.333, 0.333];
}

/** Luminance of a blackbody (emissivity 1) at T, cd/m^2. */
export function blackbodyLuminance(T: number): number {
  return 683 * blackbodyXYZ(T)[1];
}

/**
 * Chromaticity (x, y) of the Planckian locus at T, by Krystek's rational
 * approximation in CIE 1960 (u, v) (1985; within 1e-4 of the exact locus
 * from 1,000 to 15,000 K, and smooth a little below). The colour used for
 * glows: the analytic matching functions above drift by about 0.01 in x in
 * the deep red, where a 1,000 K glow puts its light.
 */
export function planckianXY(T: number): [number, number] {
  const t = Math.min(15000, Math.max(600, T));
  const u = (0.860117757 + 1.54118254e-4 * t + 1.28641212e-7 * t * t) / (1 + 8.42420235e-4 * t + 7.08145163e-7 * t * t);
  const v = (0.317398726 + 4.22806245e-5 * t + 4.20481691e-8 * t * t) / (1 - 2.89741816e-5 * t + 1.61456053e-7 * t * t);
  const d = 2 * u - 8 * v + 4;
  return [(3 * u) / d, (2 * v) / d];
}

/** Linear sRGB of a colour XYZ (may be negative: out of gamut). */
export function xyzToLinearSrgb(X: number, Y: number, Z: number): [number, number, number] {
  return [
    3.2406 * X - 1.5372 * Y - 0.4986 * Z,
    -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
    0.0557 * X - 0.204 * Y + 1.057 * Z,
  ];
}

const bbCache = new Map<number, [number, number, number]>();
/**
 * A blackbody's colour as linear sRGB, brightest channel 1 (out-of-gamut
 * negatives clipped: below about 1,900 K green and blue go to the gamut's
 * edge, as a camera's would). Cached per 10 K.
 */
export function blackbodyRgb(T: number): [number, number, number] {
  const k = Math.round(Math.min(12000, Math.max(500, T)) / 10) * 10;
  let c = bbCache.get(k);
  if (!c) {
    const [x, y] = planckianXY(k);
    const rgb = xyzToLinearSrgb(x / y, 1, (1 - x - y) / y).map((v) => Math.max(0, v)) as [number, number, number];
    const m = Math.max(...rgb);
    c = [rgb[0] / m, rgb[1] / m, rgb[2] / m];
    bbCache.set(k, c);
  }
  return c;
}

// ---------------------------------------------------------------- hot skin

/** The skin glow: starts to show at GLOW_ON K (a little under the Draper point, 798 K), full sigma T^4 from GLOW_FULL; HDR 1 at GLOW_REF. */
export const GLOW_ON = 650, GLOW_FULL = 900, GLOW_REF = 1600;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * HDR brightness of a skin at T (K) with emissivity eps: (T / 1,600 K)^4,
 * as sigma T^4, faded in from 650 to 900 K; zero below. About 0.06 at
 * 800 K (dull red), 0.32 at 1,200 K (orange), 1 at 1,600 K, 1.6 at 1,800 K
 * (an ablator's char line), so a shield near its limit just blooms.
 */
export function skinGlow(T: number, eps = 0.85): number {
  if (!(T > GLOW_ON)) return 0;
  return (eps / 0.85) * Math.pow(T / GLOW_REF, 4) * smooth(GLOW_ON, GLOW_FULL, T);
}

/** A skin's emitted colour times brightness, linear sRGB HDR. */
export function skinEmission(T: number, eps = 0.85): [number, number, number] {
  const k = skinGlow(T, eps);
  if (k <= 0) return [0, 0, 0];
  const c = blackbodyRgb(T);
  return [c[0] * k, c[1] * k, c[2] * k];
}

// ---------------------------------------------------------------- shock layer

/** Density ratio across a normal shock at Mach M, ratio of specific heats gamma. */
export function shockDensityRatio(M: number, gamma: number): number {
  const m2 = Math.max(1, M) ** 2;
  return ((gamma + 1) * m2) / ((gamma - 1) * m2 + 2);
}

/**
 * Bow-shock stand-off ahead of a blunt face, m: Delta = 0.8 r_n rho_inf / rho_s.
 * Hypersonic air dissociates behind the shock, which acts like a lower gamma:
 * gamma is eased to 1.25 between Mach 4 and 10, so the limit is 0.8 / 9 =
 * 0.089 r_n (about 0.1 r_n, as observed on capsules); at Mach 2, 0.3 r_n.
 */
export function standoff(rn: number, M: number, gamma = 1.4): number {
  const g = gamma > 1.25 ? gamma + (1.25 - gamma) * smooth(4, 10, M) : gamma;
  return (0.8 * rn) / shockDensityRatio(M, g);
}

/** Stagnation temperature behind the shock (ideal gas, frozen), K: T + V^2 / (2 c_p). */
export function stagnationTemp(T: number, V: number, gamma: number, molar: number): number {
  const cp = (gamma / (gamma - 1)) * (8.314462618 / molar);
  return T + (V * V) / (2 * cp);
}

/** The shock layer shows from SHEATH_ON W/m^2 (faded in to SHEATH_FULL) when the gas behind it is hot enough to glow. */
export const SHEATH_ON = 10e3, SHEATH_FULL = 60e3;

/**
 * HDR brightness of the shock layer at its stagnation point, seen face-on:
 * 2.6 (q / 1 MW/m^2)^0.6, faded in from 10 to 60 kW/m^2 (heat) and from
 * 2,500 to 6,000 K (ideal stagnation temperature: slow flight through
 * thick air heats the skin but the gas does not glow). About 0.4 at
 * 50 kW/m^2, 1.0 at 200 kW/m^2, 2.1 at 700 kW/m^2, 5.4 at 4 MW/m^2.
 */
export function sheathLevel(heat: number, T0: number): number {
  if (!(heat > SHEATH_ON) || !(T0 > 2500)) return 0;
  return 2.6 * Math.pow(heat / 1e6, 0.6) * smooth(SHEATH_ON, SHEATH_FULL, heat) * smooth(2500, 6000, T0);
}

/** 0..1: where the heat rate sits between a gentle (30 kW/m^2) and a fierce (3 MW/m^2) shock layer, on a log scale. */
export function sheathHeat(heat: number): number {
  if (!(heat > 30e3)) return 0;
  return Math.min(1, Math.log(heat / 30e3) / Math.log(100));
}

/** The glowing gas's colours (linear sRGB, as hex sRGB): at a gentle heat rate, and at a fierce one. */
export const GAS_LOOK: Record<string, { lo: number; hi: number }> = {
  // N2/O2: N2 first-positive and N2+ bands, pink-violet; hot, a whiter continuum with ablation products.
  air: { lo: 0xd48cff, hi: 0xffd9b8 },
  // Mars CO2: CO bands and hot CO2, orange.
  co2: { lo: 0xff9150, hi: 0xffcf9c },
  // Venus CO2 (dense, fast): orange-white.
  venus: { lo: 0xffb070, hi: 0xfff0dc },
  // Titan N2/CH4: CN violet.
  n2: { lo: 0x7f6cff, hi: 0xc8c0ff },
  // Hydrogen-helium: Balmer pink.
  h2he: { lo: 0xff8fb0, hi: 0xfff0f4 },
};
/** The look for a body's air: its own entry (Venus), else by gas. */
export const gasLook = (airId: string, gas: string) => GAS_LOOK[airId] ?? GAS_LOOK[gas] ?? GAS_LOOK.air;

/** The wake trail's e-folding length, m: none under 100 kW/m^2, 150 m at 300 kW/m^2, 600 m at 2 MW/m^2, at most 1.5 km. */
export function wakeLength(heat: number): number {
  if (!(heat > 100e3)) return 0;
  return Math.min(1500, 150 * Math.pow(heat / 300e3, 0.73) * smooth(100e3, 200e3, heat));
}

// ---------------------------------------------------------------- face weights

/**
 * Which face a surface belongs to, from its outward normal in her own axes
 * (+X her nose, +Z keel-up, so the tail is -X and the belly -Z) and where it
 * is along her (x, between her ends x0 and x1), and how much of that face's
 * heat it shows when moving along u (unit, her axes): the hull shader in
 * reentry.ts does the same sums. An end face is what faces that way within
 * the last END_REACH of her length from that end (a ledge facing aft half
 * way up her is in the wake, not on her tail). On the flanks the glow leans
 * to the windward side (the lumped flank temperature belongs to the part
 * the flow meets).
 */
export const END_REACH = 0.3;
export function faceWeights(
  n: [number, number, number], u: [number, number, number], x?: number, x0 = -1, x1 = 1,
): { tail: number; nose: number; belly: number; side: number } {
  const L = Math.max(1e-6, x1 - x0);
  const cT = -n[0], cB = -n[2];
  // (No position given: the ends by their normals alone.)
  const aft = x === undefined ? 1 : 1 - smooth(0.5 * END_REACH, END_REACH, (x - x0) / L);
  const fore = x === undefined ? 1 : 1 - smooth(0.5 * END_REACH, END_REACH, (x1 - x) / L);
  const tail = smooth(0.35, 0.8, cT) * aft;
  const nose = smooth(0.35, 0.8, -cT) * fore;
  const flank = 1 - Math.max(tail, nose);
  const wind = smooth(-0.1, 0.6, n[0] * u[0] + n[1] * u[1] + n[2] * u[2]);
  const belly = flank * smooth(0.2, 0.7, cB) * wind;
  const side = flank * (1 - smooth(0.2, 0.7, cB)) * wind;
  return { tail, nose, belly, side };
}
