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

// ---------------------------------------------------------------- the shock layer's shape
//
// The bow shock stands a short way ahead of whatever part of her meets the
// flow, so its shell is built from her own outline, not from a fixed cap:
// - her outline is a convex solid of revolution about her axis (+X): a
//   frustum (radius rTail at her stern, rNose at her bow) whose ends are
//   shallow spherical dishes (a heat shield's), each the intersection with a
//   "half-capsule" (a ball, and beyond its centre a cylinder of the same
//   radius); a signed distance F (negative inside) says where a point is;
// - the stagnation point S is where her surface faces the flow squarely (her
//   support point along u): on a dish while the flow is within the dish's
//   cap, at the leading rim beyond that, along the windward generator when
//   side-on;
// - the shell is a lathe about the flow direction u through S: its apex at
//   S + D u (D the stand-off), its cap rows the windward surface offset along
//   its normals by the stand-off (growing toward the shoulder), its rim at her
//   silhouette seen along the flow, then a thin sheath running back
//   downstream (-u) from that rim. All of it in her own axes, so it turns
//   with her; bank about her axis turns it with her exactly.

export type Vec3 = [number, number, number];

/** Her outline for the shock layer, in her axes (m). */
export interface ShockBody {
  x0: number; x1: number; cy: number; cz: number;
  /** Frustum radii at her stern (x0) and bow (x1). */
  rTail: number; rNose: number;
  /** Sphere radii of her end dishes (at least twice the end's radius: shallow). */
  dishTail: number; dishNose: number;
  /** Where each dish meets the frustum, and the radius there (worked out by shockBody). */
  xRimT: number; rRimT: number; xRimN: number; rRimN: number;
}

/**
 * Her outline from the model's measured extent (x0..x1 along her axis, centre
 * (cy, cz), radius r) and, if known, aero.ts's shape: the face radii set the
 * dishes, and `shadow` (a body narrowing from a wide tail at that half-angle,
 * the lighter's cone) the bow radius.
 */
export function shockBody(
  s: { x0: number; x1: number; cy: number; cz: number; r: number },
  aero?: { rn?: Partial<Record<'tail' | 'nose' | 'belly' | 'side', number>>; shadow?: number },
): ShockBody {
  const L = Math.max(1e-3, s.x1 - s.x0);
  const rTail = Math.max(0.1, s.r);
  const narrow = aero?.shadow && aero.shadow > 0 ? rTail - L * Math.tan(aero.shadow) : rTail;
  const rNose = Math.min(rTail, Math.max(0.05 * rTail, narrow, aero?.shadow ? aero.rn?.nose ?? 0 : 0));
  const dishTail = Math.max(aero?.rn?.tail ?? 0, 2 * rTail);
  const dishNose = Math.max(aero?.rn?.nose ?? 0, 2 * rNose);
  const b: ShockBody = { x0: s.x0, x1: s.x1, cy: s.cy, cz: s.cz, rTail, rNose, dishTail, dishNose, xRimT: s.x0, rRimT: rTail, xRimN: s.x1, rRimN: rNose };
  const cone = (x: number) => rTail + ((rNose - rTail) * (x - s.x0)) / L;
  // Each dish meets the frustum where the ball's section equals the cone's radius.
  const rim = (end: number, R: number, dir: number): number => {
    let a = 0, z = Math.min(R, L); // distance in from the end
    for (let i = 0; i < 50; i++) {
      const m = (a + z) / 2, d = R - m;
      const ball = Math.sqrt(Math.max(0, R * R - d * d));
      if (ball < cone(end + dir * m)) a = m;
      else z = m;
    }
    return end + dir * z;
  };
  b.xRimT = rim(s.x0, dishTail, 1);
  b.rRimT = cone(b.xRimT);
  b.xRimN = rim(s.x1, dishNose, -1);
  b.rRimN = cone(b.xRimN);
  return b;
}

/**
 * A signed distance bound for her outline (negative inside; never more than
 * the true distance outside, so a ray may step by it), and the outward normal
 * of the face that sets it. Each end is a half-space beyond the dish's rim
 * plane joined to the dish's ball on the near side of it.
 */
export function bodyField(b: ShockBody, p: Vec3, n?: Vec3): number {
  const L = Math.max(1e-3, b.x1 - b.x0);
  const y = p[1] - b.cy, z = p[2] - b.cz, rho = Math.sqrt(y * y + z * z);
  const ry = rho > 1e-9 ? y / rho : 1, rz = rho > 1e-9 ? z / rho : 0;
  // The frustum's side: (rho - r(x)) cos(half-angle).
  const slope = (b.rNose - b.rTail) / L, cs = 1 / Math.sqrt(1 + slope * slope);
  let best = (rho - (b.rTail + slope * (p[0] - b.x0))) * cs;
  let nx = -slope * cs, ny = ry * cs, nz = rz * cs;
  // An end: inside if on her side of the rim plane, or inside the dish's ball beyond it.
  const end = (cx: number, R: number, xRim: number, dir: number) => {
    const plane = dir * (p[0] - xRim); // > 0 beyond the rim plane
    const dx = p[0] - cx, d = Math.sqrt(dx * dx + rho * rho);
    const ball = d - R;
    // Beyond the plane: the ball (cut by the plane); on her side: the plane's bound.
    let f: number, gx: number, gy: number, gz: number;
    if (ball > -plane) { f = ball; gx = dx / (d || 1); gy = (rho / (d || 1)) * ry; gz = (rho / (d || 1)) * rz; }
    else { f = -plane; gx = -dir; gy = 0; gz = 0; }
    // Union with the half-space on her side of the plane.
    if (plane < f) { f = plane; gx = dir; gy = 0; gz = 0; }
    if (f > best) { best = f; nx = gx; ny = gy; nz = gz; }
  };
  end(b.x0 + b.dishTail, b.dishTail, b.xRimT, -1);
  end(b.x1 - b.dishNose, b.dishNose, b.xRimN, 1);
  if (n) { n[0] = nx; n[1] = ny; n[2] = nz; }
  return best;
}

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Her lateral direction toward u (unit, across her axis); +Y if u is along her axis. */
function across(u: Vec3): Vec3 {
  const l = Math.hypot(u[1], u[2]);
  return l > 1e-9 ? [0, u[1] / l, u[2] / l] : [0, 1, 0];
}

/**
 * The stagnation point for motion along u (unit, her axes): her support point
 * along u (the part of her furthest upstream), with her surface normal there.
 * Side-on, where her whole windward generator ties, its middle.
 */
export function stagnationPoint(b: ShockBody, u: Vec3): { p: Vec3; n: Vec3 } {
  // On a dish while the flow is within the dish's cap.
  const cosT = (b.x0 + b.dishTail - b.xRimT) / b.dishTail;
  if (-u[0] >= cosT) {
    const R = b.dishTail;
    return { p: [b.x0 + R + R * u[0], b.cy + R * u[1], b.cz + R * u[2]], n: [u[0], u[1], u[2]] };
  }
  const cosN = (b.xRimN - (b.x1 - b.dishNose)) / b.dishNose;
  if (u[0] >= cosN) {
    const R = b.dishNose;
    return { p: [b.x1 - R + R * u[0], b.cy + R * u[1], b.cz + R * u[2]], n: [u[0], u[1], u[2]] };
  }
  // Else on a rim, or between the two along her side.
  const a = across(u);
  const pT: Vec3 = [b.xRimT, b.cy + b.rRimT * a[1], b.cz + b.rRimT * a[2]];
  const pN: Vec3 = [b.xRimN, b.cy + b.rRimN * a[1], b.cz + b.rRimN * a[2]];
  const sT = dot3(pT, u), sN = dot3(pN, u), sMax = Math.max(sT, sN);
  const eps = 0.25 * Math.max(b.rTail, b.rNose);
  const wT = Math.exp(-(sMax - sT) / eps), wN = Math.exp(-(sMax - sN) / eps);
  const k = wN / (wT + wN);
  const p: Vec3 = [pT[0] + (pN[0] - pT[0]) * k, pT[1] + (pN[1] - pT[1]) * k, pT[2] + (pN[2] - pT[2]) * k];
  // A point on the chord between the rims lies a little inside a narrowing body: put it back on the support plane.
  const lift = sMax - dot3(p, u);
  return { p: [p[0] + lift * u[0], p[1] + lift * u[1], p[2] + lift * u[2]], n: [u[0], u[1], u[2]] };
}

/** Cap rows (apex to rim), and the sheath's rows downstream of the rim: distance behind the rim in units of W. */
export const SHELL_CAP = 6;
export const SHELL_TRAIL = [0.03, 0.08, 0.15, 0.26, 0.4, 0.6, 0.9, 1.3, 1.8, 2.4];
export const SHELL_ROWS = SHELL_CAP + 1 + SHELL_TRAIL.length;

export interface ShockShell {
  rows: number; cols: number;
  /** Vertex positions, her axes, m: row-major (row 0 the apex, row SHELL_CAP the rim). */
  pos: Float32Array;
  /** Per vertex: incidence of the flow on the face beneath (cap rows; 0 elsewhere), lateral distance from S / W, distance behind the rim / W. */
  shade: Float32Array;
  /** The apex (S + D u), the stagnation point, the shell's axis (u), the silhouette's centre (in the plane through S across the flow). */
  apex: Vec3; stag: Vec3; axis: Vec3; centre: Vec3;
  /** Size across the flow: radius of a disc of the silhouette's area, m. */
  W: number;
}

/**
 * First crossing of her outline along q - t u, t in [0, tMax], with the normal there; else the closest
 * approach. Over-relaxed sphere tracing on bodyField (fast where the ray meets a face at a slant), with a
 * bisection when a step lands inside.
 */
function castDown(b: ShockBody, q: Vec3, u: Vec3, tMax: number, n: Vec3): Vec3 {
  const p: Vec3 = [q[0], q[1], q[2]];
  const F = (t: number) => {
    p[0] = q[0] - t * u[0]; p[1] = q[1] - t * u[1]; p[2] = q[2] - t * u[2];
    return bodyField(b, p);
  };
  let t = 0, f = F(0), tBest = 0, fBest = f, hit = f < 1e-3;
  for (let i = 0; i < 64 && !hit && t <= tMax; i++) {
    const tn = t + 1.8 * Math.max(f, 1e-3), fn = F(tn);
    if (fn < 0) {
      // Overshot: the crossing is between t and tn.
      let lo = t, hi = tn;
      for (let k = 0; k < 11; k++) {
        const m = (lo + hi) / 2;
        if (F(m) > 0) lo = m;
        else hi = m;
      }
      t = hi;
      hit = true;
      break;
    }
    t = tn; f = fn;
    if (f < fBest) { fBest = f; tBest = t; }
    if (f < 1e-3) hit = true;
  }
  F(hit ? t : tBest);
  bodyField(b, p, n);
  return [p[0], p[1], p[2]];
}

/** Convex hull of 2D points (monotone chain), counter-clockwise; indices into pts. */
function hull2(pts: [number, number][]): number[] {
  const idx = pts.map((_, i) => i).sort((i, j) => pts[i][0] - pts[j][0] || pts[i][1] - pts[j][1]);
  const cross = (o: number, a: number, c: number) =>
    (pts[a][0] - pts[o][0]) * (pts[c][1] - pts[o][1]) - (pts[a][1] - pts[o][1]) * (pts[c][0] - pts[o][0]);
  const lower: number[] = [], upper: number[] = [];
  for (const i of idx) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], i) <= 0) lower.pop();
    lower.push(i);
  }
  for (let k = idx.length - 1; k >= 0; k--) {
    const i = idx[k];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], i) <= 0) upper.pop();
    upper.push(i);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * The shock layer's shell for motion along u (unit, her axes) with stand-off
 * D (m), as a grid of `cols` vertices round the flow axis by SHELL_ROWS rows.
 * Pass `out` to reuse its arrays.
 */
export function shockShell(b: ShockBody, uIn: Vec3, D: number, cols = 48, out?: ShockShell): ShockShell {
  const u = norm3(uIn);
  const rows = SHELL_ROWS;
  const shell: ShockShell = out && out.cols === cols ? out : {
    rows, cols, pos: new Float32Array(rows * cols * 3), shade: new Float32Array(rows * cols * 3),
    apex: [0, 0, 0], stag: [0, 0, 0], axis: [0, 0, 0], centre: [0, 0, 0], W: 1,
  };
  const { pos, shade } = shell;
  const S = stagnationPoint(b, u).p;
  // The frame across the flow: e1 toward her bow's side (turns with her about her axis), e2 = u x e1.
  const a = across(u);
  let e1: Vec3 = [1 - u[0] * u[0], -u[0] * u[1], -u[0] * u[2]];
  if (Math.hypot(...e1) < 1e-6) e1 = [a[0] - u[0] * dot3(a, u), a[1] - u[1] * dot3(a, u), a[2] - u[2] * dot3(a, u)];
  e1 = norm3(e1);
  const e2: Vec3 = [u[1] * e1[2] - u[2] * e1[1], u[2] * e1[0] - u[0] * e1[2], u[0] * e1[1] - u[1] * e1[0]];
  // Her silhouette seen along the flow: the hull of her two rims, sampled from the side toward u (so it turns with her).
  const c2: Vec3 = [0, -a[2], a[1]]; // X x a
  const NS = 32;
  const pts3: Vec3[] = [], pts: [number, number][] = [];
  // (and of the dishes inside them, which bulge past the rims seen nearly side-on)
  const rings: [number, number][] = [[b.xRimT, b.rRimT], [b.xRimN, b.rRimN]];
  for (const [x0, R, xr, dir] of [[b.x0, b.dishTail, b.xRimT, 1], [b.x1, b.dishNose, b.xRimN, -1]]) {
    const th = Math.acos(Math.min(1, (R - Math.abs(xr - x0)) / R));
    for (const f of [0.3, 0.55, 0.8]) rings.push([x0 + dir * R * (1 - Math.cos(f * th)), R * Math.sin(f * th)]);
  }
  for (const [x, r] of rings) {
    for (let k = 0; k < NS; k++) {
      const t = (2 * Math.PI * k) / NS, cs = Math.cos(t), sn = Math.sin(t);
      const p: Vec3 = [x, b.cy + r * (cs * a[1] + sn * c2[1]), b.cz + r * (cs * a[2] + sn * c2[2])];
      const d: Vec3 = [p[0] - S[0], p[1] - S[1], p[2] - S[2]];
      pts3.push(p);
      pts.push([dot3(d, e1), dot3(d, e2)]);
    }
  }
  const H = hull2(pts);
  // Area and centroid of the silhouette.
  let area = 0, gx = 0, gy = 0;
  for (let k = 0; k < H.length; k++) {
    const p = pts[H[k]], q = pts[H[(k + 1) % H.length]];
    const cr = p[0] * q[1] - q[0] * p[1];
    area += cr / 2; gx += ((p[0] + q[0]) * cr) / 6; gy += ((p[1] + q[1]) * cr) / 6;
  }
  const W = Math.max(0.5, Math.sqrt(Math.abs(area) / Math.PI));
  if (Math.abs(area) > 1e-9) { gx /= area; gy /= area; }
  shell.W = W;
  shell.stag = S;
  shell.axis = u;
  shell.apex = [S[0] + D * u[0], S[1] + D * u[1], S[2] + D * u[2]];
  shell.centre = [S[0] + gx * e1[0] + gy * e2[0], S[1] + gx * e1[1] + gy * e2[1], S[2] + gx * e1[2] + gy * e2[2]];
  const tMax = (b.x1 - b.x0) + 2 * Math.max(b.rTail, b.rNose) + 1;
  const n: Vec3 = [0, 0, 0];
  const put = (row: number, col: number, p: Vec3, inc: number, q: number, back: number) => {
    const i = 3 * (row * cols + col);
    pos[i] = p[0]; pos[i + 1] = p[1]; pos[i + 2] = p[2];
    shade[i] = inc; shade[i + 1] = q; shade[i + 2] = back;
  };
  for (let j = 0; j < cols; j++) {
    const phi = (2 * Math.PI * j) / cols, dx = Math.cos(phi), dy = Math.sin(phi);
    // Where a ray from S's foot in direction phi leaves the silhouette: the rim point, in 3D, and the edge's outward normal.
    let rhoSil = 0, rim: Vec3 = [S[0], S[1], S[2]], ox = dx, oy = dy;
    for (let k = 0; k < H.length; k++) {
      const ia = H[k], ib = H[(k + 1) % H.length];
      const A = pts[ia], B = pts[ib], ex = B[0] - A[0], ey = B[1] - A[1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const rr = (A[0] * ey - A[1] * ex) / den, s = (A[0] * dy - A[1] * dx) / den;
      if (s < -1e-9 || s > 1 + 1e-9 || rr < 0) continue;
      const el = Math.sqrt(ex * ex + ey * ey) || 1;
      if (Math.abs(rr - rhoSil) < 1e-7 * (1 + rr)) {
        // Through a corner of the hull: the two edges' outward normals, averaged.
        ox += ey / el; oy -= ex / el;
      } else if (rr > rhoSil) {
        rhoSil = rr;
        const P = pts3[ia], Q = pts3[ib], sc = Math.min(1, Math.max(0, s));
        rim = [P[0] + (Q[0] - P[0]) * sc, P[1] + (Q[1] - P[1]) * sc, P[2] + (Q[2] - P[2]) * sc];
        ox = ey / el; oy = -ex / el; // outward for a counter-clockwise hull
      }
    }
    { const ol = Math.hypot(ox, oy) || 1; ox /= ol; oy /= ol; }
    const out3: Vec3 = [ox * e1[0] + oy * e2[0], ox * e1[1] + oy * e2[1], ox * e1[2] + oy * e2[2]];
    const dir: Vec3 = [dx * e1[0] + dy * e2[0], dx * e1[1] + dy * e2[1], dx * e1[2] + dy * e2[2]];
    put(0, j, shell.apex, 1, 0, 0);
    // The cap: her windward surface offset along its normal, the stand-off growing toward the shoulder and on faces met at a slant.
    let last: Vec3 = [u[0], u[1], u[2]];
    for (let k = 1; k < SHELL_CAP; k++) {
      const f = Math.sin((Math.PI / 2) * (k / SHELL_CAP)), rho = f * rhoSil;
      const q: Vec3 = [S[0] + rho * dir[0], S[1] + rho * dir[1], S[2] + rho * dir[2]];
      const hit = castDown(b, q, u, tMax, n);
      const inc = Math.max(0, dot3(n, u));
      const off = D * (1 + 0.6 * f * f) * (1 + 0.5 * (1 - inc));
      const p: Vec3 = [hit[0] + off * n[0], hit[1] + off * n[1], hit[2] + off * n[2]];
      // The apex is the shell's nose: nothing of it further upstream.
      const over = dot3(p, u) - dot3(shell.apex, u);
      if (over > 0) { p[0] -= over * u[0]; p[1] -= over * u[1]; p[2] -= over * u[2]; }
      put(k, j, p, inc, rho / W, 0);
      last = [n[0], n[1], n[2]];
    }
    // The rim: round the shoulder, out across the flow.
    const dRim = D * 1.6 * (1 + 0.5 * (1 - Math.max(0, dot3(last, u))));
    const wrap = norm3([last[0] + 2 * out3[0], last[1] + 2 * out3[1], last[2] + 2 * out3[2]]);
    put(SHELL_CAP, j, [rim[0] + dRim * wrap[0], rim[1] + dRim * wrap[1], rim[2] + dRim * wrap[2]], 0, rhoSil / W, 0);
    // The sheath: back downstream from the rim, a little further out as it goes.
    for (let k = 0; k < SHELL_TRAIL.length; k++) {
      const back = SHELL_TRAIL[k] * W, side = dRim + 0.05 * W * Math.sqrt(SHELL_TRAIL[k] / 2.4);
      put(SHELL_CAP + 1 + k, j, [
        rim[0] + side * out3[0] - back * u[0], rim[1] + side * out3[1] - back * u[1], rim[2] + side * out3[2] - back * u[2],
      ], 0, rhoSil / W, SHELL_TRAIL[k]);
    }
  }
  return shell;
}
