// The optics of cloud decks and haze layers (the data: sim/aero.ts
// CloudLayer, in each world's air record). Pure functions, SI units,
// float64; the renderer (render/airsky.ts, groundcover.ts, sky.ts) draws
// from these sums, and the tests check them.
//
// A layer is a slab of uniform extinction between two heights. Along any
// ray the optical depth is the extinction times the ray's length inside the
// slab's spherical shell (exact chords, so a ray from inside a deck, from
// below it, from above it or grazing its top all come out right), stopped
// at the ground. Starlight, the Sun's disc and anything else seen through
// the air is dimmed by exp(-tau) (Beer-Lambert).
//
// The light inside and under a thick deck is diffuse: the classic two-stream
// (Eddington) reflectance and transmittance of a homogeneous slab (Meador
// and Weaver 1980, the Eddington coefficients); the column is cut into
// slabs at the layers' edges and the eye, the slabs above the eye and those
// below it (down to the ground's albedo) added up in order (adding method),
// and the light bouncing between the two columns summed. The
// sun's beam entering the top at cos(zenith) mu0 is spread by the escape
// function K(mu0) = 3/7 (1 + 2 mu0) (which averages to 1 over diffuse light).
// The radiance at the eye is then Eddington's I(mu) = J + a mu, J the mean
// intensity, a set by the net flux.
import type { CloudLayer } from './aero';

export type RGB = [number, number, number];

/** Length of the part of a ray from radius r0 (cos zenith mu) inside a sphere of radius s, for path lengths 0..tMax. */
export function insideLength(r0: number, mu: number, s: number, tMax = Infinity): number {
  const b = r0 * mu, D = b * b - r0 * r0 + s * s;
  if (!(D > 0)) return 0;
  const q = Math.sqrt(D);
  const t1 = Math.max(0, -b - q), t2 = Math.min(tMax, -b + q);
  return Math.max(0, t2 - t1);
}

/** Distance along a ray from radius r0 (cos zenith mu) to a sphere of radius Rg below it, or Infinity if it misses (r0 >= Rg). */
export function groundDistance(r0: number, mu: number, Rg: number): number {
  if (mu >= 0) return Infinity;
  const b = r0 * mu, D = b * b - r0 * r0 + Rg * Rg;
  if (D < 0) return Infinity;
  return Math.max(0, -b - Math.sqrt(D));
}

/** Cos(zenith) of the geometric horizon seen from height h over a sphere of radius R (0 on the ground, negative above it). */
export const horizonMu = (R: number, h: number): number => {
  const k = R / (R + Math.max(0, h));
  return -Math.sqrt(Math.max(0, 1 - k * k));
};

/** A layer's extinction, /m, in channel c. */
const sigma = (l: CloudLayer, c: number) => (l.tau * l.ext[c]) / Math.max(1, l.top - l.base);

/**
 * Optical depth of the layers along a ray from height h over a sphere of
 * radius R, at cos(zenith) mu, out to space or to the ground (r, g, b).
 */
export function slantDepth(layers: readonly CloudLayer[], R: number, h: number, mu: number, out: RGB = [0, 0, 0]): RGB {
  out[0] = out[1] = out[2] = 0;
  if (!layers.length) return out;
  const r0 = R + Math.max(0, h);
  const tMax = groundDistance(r0, mu, R);
  for (const l of layers) {
    const L = insideLength(r0, mu, R + l.top, tMax) - insideLength(r0, mu, R + l.base, tMax);
    if (L <= 0) continue;
    for (let c = 0; c < 3; c++) out[c] += sigma(l, c) * L;
  }
  return out;
}

/** Vertical optical depth of the layers between heights h0 and h1 (h0 < h1), (r, g, b). */
export function verticalDepth(layers: readonly CloudLayer[], h0: number, h1: number, out: RGB = [0, 0, 0]): RGB {
  out[0] = out[1] = out[2] = 0;
  for (const l of layers) {
    const L = Math.min(h1, l.top) - Math.max(h0, l.base);
    if (L <= 0) continue;
    for (let c = 0; c < 3; c++) out[c] += sigma(l, c) * L;
  }
  return out;
}

/** The layers' extinction at height h, /m (r, g, b): the fog round an eye there. */
export function extinctionAt(layers: readonly CloudLayer[], h: number, out: RGB = [0, 0, 0]): RGB {
  out[0] = out[1] = out[2] = 0;
  for (const l of layers) {
    if (h < l.base || h > l.top) continue;
    for (let c = 0; c < 3; c++) out[c] += sigma(l, c);
  }
  return out;
}

/** The top of the highest layer with any real optical depth (vertical tau of 1 or more), or 0 for none. */
export function deckTop(layers: readonly CloudLayer[]): number {
  let t = 0;
  for (const l of layers) if (l.tau >= 1) t = Math.max(t, l.top);
  return t;
}

/** A homogeneous scattering layer: optical depth, single-scattering albedo, asymmetry factor. */
export interface Part { tau: number; omega: number; g: number }

/** Several layers taken as one: their depths summed, albedo weighted by depth, asymmetry by the scattering. */
export function combine(parts: readonly Part[]): Part {
  let tau = 0, sc = 0, sg = 0;
  for (const p of parts) {
    tau += p.tau;
    sc += p.tau * p.omega;
    sg += p.tau * p.omega * p.g;
  }
  return { tau, omega: tau > 0 ? sc / tau : 1, g: sc > 0 ? sg / sc : 0 };
}

/**
 * Diffuse reflectance and transmittance of a homogeneous layer, two-stream
 * (Eddington): conservative T = 1 / (1 + (sqrt 3 / 2)(1 - g) tau);
 * absorbing, with k = sqrt(3 (1 - w)(1 - w g)) and u = sqrt((1 - w) / (1 - w g)),
 * T = 4u e^-k tau / ((1+u)^2 - (1-u)^2 e^-2k tau), R = (1 - u^2)(1 - e^-2k tau) / (same).
 */
export function twoStream(p: Part): { R: number; T: number } {
  const tau = Math.max(0, p.tau), w = Math.min(1, Math.max(0, p.omega)), g = p.g;
  if (tau < 1e-9) return { R: 0, T: 1 };
  if (1 - w < 1e-9) {
    const T = 1 / (1 + (Math.sqrt(3) / 2) * (1 - g) * tau);
    return { R: 1 - T, T };
  }
  const k = Math.sqrt(3 * (1 - w) * (1 - w * g)), u = Math.sqrt((1 - w) / (1 - w * g));
  const e = Math.exp(-k * tau), e2 = e * e;
  const den = (1 + u) * (1 + u) - (1 - u) * (1 - u) * e2;
  return { R: ((1 - u * u) * (1 - e2)) / den, T: (4 * u * e) / den };
}

/** The escape function: how a beam at cos(zenith) mu0 spreads through a thick layer against diffuse light (3/7 (1 + 2 mu0)). */
export const escape = (mu0: number) => (3 / 7) * (1 + 2 * Math.max(0, Math.min(1, mu0)));

/**
 * The sun's cos(zenith) as the diffuse light under a deck feels it: itself
 * by day, easing to nothing 5.7 deg below the horizon (the cloud tops stay
 * lit a little after sunset).
 */
export function twilightMu(mu0: number): number {
  if (mu0 >= 0.05) return mu0;
  if (mu0 <= -0.1) return 0;
  const x = (mu0 + 0.1) / 0.15;
  return 0.05 * x * x;
}

/** The light at the eye from one column: downward and upward diffuse flux and the direct beam's share, per unit sunlight (flux on a surface facing the sun). */
export interface Field { down: number; up: number; direct: number }

/**
 * The column above the eye, its slabs given top first: its diffuse
 * reflectance seen from below, diffuse transmittance, and optical depth
 * (adding method: R = Rk + Tk^2 R' / (1 - Rk R'), T = T' Tk / (1 - Rk R')).
 */
export function stackAbove(slabs: readonly Part[]): { R: number; T: number; tau: number } {
  let R = 0, T = 1, tau = 0;
  for (const p of slabs) {
    const k = twoStream(p), d = 1 / Math.max(1e-12, 1 - k.R * R);
    R = k.R + k.T * k.T * R * d;
    T = T * k.T * d;
    tau += p.tau;
  }
  return { R, T, tau };
}

/** The column below the eye over ground of albedo A, its slabs given bottom first: its diffuse reflectance seen from above. */
export function stackBelow(slabs: readonly Part[], A: number): number {
  let R = A;
  for (const p of slabs) {
    const k = twoStream(p);
    R = k.R + (k.T * k.T * R) / Math.max(1e-12, 1 - k.R * R);
  }
  return R;
}

/**
 * The diffuse light at the eye, one channel: `above` the slabs between the
 * eye and space (top first), `below` those between the eye and the ground
 * (bottom first; ground albedo A), the sun at cos(zenith) mu0. Light
 * bounces between the two columns.
 */
export function columnField(above: readonly Part[], below: readonly Part[], mu0: number, A: number): Field {
  const a = stackAbove(above), Rb = stackBelow(below, A);
  const me = twilightMu(mu0);
  // The direct beam at the eye's level, and the part of it the column above has turned into diffuse light.
  const direct = mu0 > 0 ? Math.exp(-a.tau / mu0) : 0;
  const S = mu0 > 0 ? mu0 * direct : 0;
  const diffuse = Math.min(escape(mu0) * a.T, Math.max(0, 1 - Math.exp(-a.tau / Math.max(me, 0.01))), 1 - a.R);
  const Fd0 = me * diffuse;
  const k = 1 / Math.max(1e-6, 1 - a.R * Rb);
  const down = (Fd0 + a.R * Rb * S) * k;
  const up = Rb * (S + down);
  return { down, up, direct };
}

/** The diffuse radiance looking at cos(zenith) mu, from a column's fluxes (Eddington: J + a mu, never negative). */
export function diffuseRadiance(f: Field, mu: number): number {
  const J = (f.down + f.up) / (2 * Math.PI), a = (3 * (f.down - f.up)) / (4 * Math.PI);
  return Math.max(0, J + a * mu);
}
