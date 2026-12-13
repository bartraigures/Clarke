// Planetary rings, seen from afar (stage R1 of docs/rings.md): the radial
// profile, ring photometry, and the two shadows (the planet's on the rings,
// the rings' on the planet). No rendering here; src/render/rings.ts draws the
// same maths in shaders, and this file is what the tests check.
//
// General: a ring system is a profile of normal optical depth tau every `step`
// from `inner` outwards, plus regions (particle albedo, colour, dust) and named
// gaps. It belongs to a body (BodyDef.rings gives its extent) and lies in that
// body's equatorial plane (sol.ts tilt and node). Filled for Saturn only, from
// public/data/rings_saturn.json (tools/rings/build.mjs: real occultation
// profiles from NASA's PDS Ring-Moon Systems Node).
//
// Frames: "planet axes" below are any axes centred on the planet with z along
// its pole (north); the rings are the plane z = 0. Lengths in metres.
import type { Vec3 } from './kepler';

export interface RingRegion {
  name: string;
  /** km */
  inner: number;
  /** km */
  outer: number;
  /** Particles' single-scattering albedo (visible), as the photometry below uses it. */
  albedo: number;
  /** Colour: multiplies the albedo per channel (red, green, blue). */
  tint: [number, number, number];
  /** Share of the scattering done by micron dust (strongly forward scattering), 0..1. */
  dust: number;
}

export interface RingGap {
  name: string;
  /** km */
  inner: number;
  /** km */
  outer: number;
}

/** The file format of public/data/rings_<planet>.json (radii in km). */
export interface RingFile {
  planet: string;
  about?: string;
  inner: number;
  step: number;
  tau: number[];
  regions: RingRegion[];
  gaps: RingGap[];
}

export interface Rings {
  planet: string;
  /** First sample's radius, m. */
  inner: number;
  /** Last sample's radius, m. */
  outer: number;
  /** Sample spacing, m. */
  step: number;
  /** Normal optical depth per sample. */
  tau: Float32Array;
  regions: RingRegion[];
  gaps: RingGap[];
}

export function ringsFromFile(f: RingFile): Rings {
  const step = f.step * 1e3, inner = f.inner * 1e3;
  return { planet: f.planet, inner, step, outer: inner + (f.tau.length - 1) * step, tau: Float32Array.from(f.tau), regions: f.regions, gaps: f.gaps };
}

/** Normal optical depth at radius r (m), linearly interpolated; 0 outside the profile. */
export function tauAt(R: Rings, r: number): number {
  const x = (r - R.inner) / R.step;
  if (!(x >= 0) || x > R.tau.length - 1) return 0;
  const i = Math.min(R.tau.length - 2, Math.floor(x)), f = x - i;
  return R.tau[i] * (1 - f) + R.tau[i + 1] * f;
}

/** The region holding radius r (m), or null. */
export function regionAt(R: Rings, r: number): RingRegion | null {
  const km = r / 1e3;
  return R.regions.find((g) => km >= g.inner && km < g.outer) ?? null;
}

/** Width over which region properties blend at a boundary, km (they change at the boundaries' own sharp edges). */
const BLEND_KM = 20;

/**
 * Per-sample particle properties for the shader: albedo per channel (tint x
 * albedo) and dust share, blended smoothly across region boundaries.
 */
export function ringChannels(R: Rings): { colour: Float32Array; dust: Float32Array } {
  const n = R.tau.length, colour = new Float32Array(3 * n), dust = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const km = (R.inner + i * R.step) / 1e3;
    let w = 0, cr = 0, cg = 0, cb = 0, d = 0;
    for (const g of R.regions) {
      // Weight 1 inside the region, falling smoothly to 0 over BLEND_KM either side of its edges.
      const a = Math.min(1, Math.max(0, (km - g.inner) / BLEND_KM + 0.5)), b = Math.min(1, Math.max(0, (g.outer - km) / BLEND_KM + 0.5));
      const k = a * b;
      if (k <= 0) continue;
      w += k; cr += k * g.albedo * g.tint[0]; cg += k * g.albedo * g.tint[1]; cb += k * g.albedo * g.tint[2]; d += k * g.dust;
    }
    if (w > 0) { cr /= w; cg /= w; cb /= w; d /= w; }
    colour[3 * i] = cr; colour[3 * i + 1] = cg; colour[3 * i + 2] = cb; dust[i] = d;
  }
  return { colour, dust };
}

/** Ring pieces' colour against the region's: nearly pure water ice, so whiter and slightly creamy (the albedo is kept). */
const ICE_CREAM = [1.03, 1.0, 0.93];
const ICE_WHITEN = 0.6;

/**
 * A ring piece's own albedo per channel from its region's (ringChannels'
 * colour): the same mean albedo, tinted towards clean, faintly cream water
 * ice. The near field's pieces (render/ringfield.ts) and a piece taken out as
 * a body (ringpieces.ts pieceBodyDef) are both coloured so.
 */
export function iceAlbedo(r: number, g: number, b: number): [number, number, number] {
  const w = Math.max(1e-3, (r + g + b) / 3), c = [r, g, b];
  return [0, 1, 2].map((i) => w * ((1 - ICE_WHITEN) * (c[i] / w) + ICE_WHITEN * ICE_CREAM[i])) as [number, number, number];
}

/** The region colour (albedo x tint, blended as ringChannels does) at radius r, m. */
export function ringColourAt(R: Rings, r: number): [number, number, number] {
  const km = r / 1e3;
  let w = 0, cr = 0, cg = 0, cb = 0;
  for (const g of R.regions) {
    const a = Math.min(1, Math.max(0, (km - g.inner) / BLEND_KM + 0.5)), b = Math.min(1, Math.max(0, (g.outer - km) / BLEND_KM + 0.5));
    const k = a * b;
    if (k <= 0) continue;
    w += k; cr += k * g.albedo * g.tint[0]; cg += k * g.albedo * g.tint[1]; cb += k * g.albedo * g.tint[2];
  }
  return w > 0 ? [cr / w, cg / w, cb / w] : [0, 0, 0];
}

// ---------- photometry ----------

/** Henyey-Greenstein phase function (normalised to 1 over the sphere, times 4 pi), as a function of the scattering angle's cosine. */
export const henyeyGreenstein = (g: number, cosScatter: number) => (1 - g * g) / Math.pow(1 + g * g - 2 * g * cosScatter, 1.5);
/** Big ring particles scatter light back towards the Sun (regolith-covered ice); micron dust scatters it forwards. */
export const PHASE_G = { particles: -0.4, dust: 0.7 };
/** Phase function at phase angle alpha (given as its cosine: 1 with the Sun behind the eye). */
export const ringPhase = (cosPhase: number, dust: number) =>
  (1 - dust) * henyeyGreenstein(PHASE_G.particles, -cosPhase) + dust * henyeyGreenstein(PHASE_G.dust, -cosPhase);
/** Chandrasekhar's H function for isotropic scattering, Hapke's approximation: the multiple-scattering boost in a thick layer. */
export const hFunction = (mu: number, albedo: number) => (1 + 2 * mu) / (1 + 2 * mu * Math.sqrt(Math.max(0, 1 - albedo)));

/**
 * Brightness of a ring patch lit by the Sun, as I/F (the planetary scientists'
 * reflectance: 1 for a white Lambert surface lit and seen face on), and its
 * transparency to what lies behind it.
 *
 * The classical many-particle-thick layer (Chandrasekhar; Cuzzi et al. 1984;
 * the photometry used for Voyager and Cassini ring images): single
 * scattering with phase function P, plus Hapke's H-function term for multiple
 * scattering.
 *   lit face:   I/F = w/4 mu0/(mu + mu0) M (1 - exp(-tau (1/mu + 1/mu0)))
 *   unlit face: I/F = w/4 mu0/(mu - mu0) M (exp(-tau/mu) - exp(-tau/mu0))
 *   M = P(alpha) + H(mu) H(mu0) - 1
 * mu0, mu: sines of the Sun's and the eye's elevations above the ring plane,
 * signed (positive on the north side); the face is lit when they share a
 * sign. Transparency to the background: exp(-tau/|mu|).
 */
export function ringReflectance(tau: number, albedo: number, dust: number, mu0Signed: number, muSigned: number, cosPhase: number): { iof: number; transmit: number } {
  const mu0 = Math.max(Math.abs(mu0Signed), 1e-3), mu = Math.max(Math.abs(muSigned), 1e-3);
  const M = ringPhase(cosPhase, dust) + hFunction(mu, albedo) * hFunction(mu0, albedo) - 1;
  let iof: number;
  if (mu0Signed * muSigned > 0) {
    iof = (albedo / 4) * (mu0 / (mu + mu0)) * M * (1 - Math.exp(-tau * (1 / mu + 1 / mu0)));
  } else {
    const d = mu - mu0;
    iof = (albedo / 4) * M * (Math.abs(d) < 1e-5
      ? (tau / mu0) * Math.exp(-tau / mu0) // the limit as mu -> mu0
      : (mu0 / d) * (Math.exp(-tau / mu) - Math.exp(-tau / mu0)));
  }
  return { iof, transmit: Math.exp(-tau / mu) };
}

// ---------- shadows ----------

/**
 * How much of the Sun a point sees past an oblate planet: 1 in full sun, 0 in
 * the umbra, smooth across the penumbra. p: the point in planet axes (m);
 * sun: unit vector towards the Sun; eq, pol: the planet's radii (m);
 * sunRadius: the Sun's angular radius seen from there (rad).
 *
 * The ray towards the Sun is tested against the spheroid by stretching the
 * polar axis by eq/pol, which makes it a sphere of radius eq (good to the
 * planet's flattening squared for the penumbra's width).
 */
export function planetShadow(p: Vec3, sun: Vec3, eq: number, pol: number, sunRadius: number): number {
  const k = eq / pol;
  const qx = p.x, qy = p.y, qz = p.z * k;
  let sx = sun.x, sy = sun.y, sz = sun.z * k;
  const sl = Math.hypot(sx, sy, sz);
  sx /= sl; sy /= sl; sz /= sl;
  const tc = -(qx * sx + qy * sy + qz * sz); // along the ray to its closest approach to the centre
  if (tc <= 0) return 1; // the point is on the planet's day side: the ray to the Sun leads away from it
  const d = Math.hypot(qx + tc * sx, qy + tc * sy, qz + tc * sz);
  const w = Math.max(sunRadius * tc, 1); // half-width of the penumbra there
  return smoothstep(eq - w, eq + w, d);
}

/**
 * Sunlight reaching point p (planet axes, m; on or above the planet) after
 * passing through the ring plane: exp(-tau/mu0) where the ray towards the
 * Sun crosses it, 1 if it does not cross or crosses outside the rings.
 */
export function ringShadow(R: Rings, p: Vec3, sun: Vec3): number {
  if (p.z * sun.z >= 0 || sun.z === 0) return 1; // on the Sun's side of the plane: the ray never crosses it
  const t = -p.z / sun.z;
  const r = Math.hypot(p.x + t * sun.x, p.y + t * sun.y);
  return Math.exp(-tauAt(R, r) / Math.max(Math.abs(sun.z), 1e-3));
}

/**
 * The Sun's elevation above a ring plane (rad; positive: the north face lit),
 * from the planet's position relative to the Sun and its pole (both in the
 * same axes).
 */
export function sunElevation(planetFromSun: Vec3, pole: Vec3): number {
  const d = Math.hypot(planetFromSun.x, planetFromSun.y, planetFromSun.z);
  return Math.asin(-(planetFromSun.x * pole.x + planetFromSun.y * pole.y + planetFromSun.z * pole.z) / d);
}

/**
 * Saturnshine on a ring patch: the planet's own reflected sunlight falling on
 * the ring plane, as a share of the sunlight a surface facing the Sun gets.
 * The planet's disc sits on the ring plane, half above it and half below, so
 * each face gets half: irradiance ~ A f / pi * (Omega/2) * (mean sine of its
 * elevation), Omega the disc's solid angle, f the lit fraction of the disc
 * seen from there, A the planet's geometric albedo. Returns that share and
 * the mean elevation sine (for the photometry).
 */
export function planetShine(p: Vec3, sun: Vec3, eq: number, albedo: number): { share: number; mu: number } {
  const d = Math.hypot(p.x, p.y, p.z);
  const sinT = Math.min(1, eq / d), cosT = Math.sqrt(1 - sinT * sinT);
  const omega = 2 * Math.PI * (1 - cosT);
  const f = 0.5 * (1 + (p.x * sun.x + p.y * sun.y + p.z * sun.z) / d);
  const mu = 0.4 * sinT + 0.02;
  return { share: ((albedo * f) / Math.PI) * (omega / 2) * mu, mu };
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Views for checking the rings by eye (window.space.rings.view). */
export type RingView = 'lit' | 'unlit' | 'shadow' | 'ringshadow' | 'edge';

/**
 * Direction from the planet to put the eye for a named view, in the same axes
 * as `pole` and `sun` (unit vectors: the planet's pole, and towards the Sun).
 *   lit: above the sunlit face, 35 deg round from the Sun, 25 deg up (low phase).
 *   unlit: the same from the other face (the rings lit from behind).
 *   shadow: on the sunlit face's side from behind the planet (160 deg round, 35 deg up): the planet's shadow across the rings.
 *   ringshadow: over the hemisphere the rings shade, near the Sun's direction: the bands on the globe.
 *   edge: in the ring plane, 70 deg round from the Sun.
 */
export function ringViewDirection(view: RingView, pole: Vec3, sun: Vec3): Vec3 {
  const sn = sun.x * pole.x + sun.y * pole.y + sun.z * pole.z;
  let e1 = { x: sun.x - sn * pole.x, y: sun.y - sn * pole.y, z: sun.z - sn * pole.z };
  const l = Math.hypot(e1.x, e1.y, e1.z) || 1;
  e1 = { x: e1.x / l, y: e1.y / l, z: e1.z / l };
  const e2 = { x: pole.y * e1.z - pole.z * e1.y, y: pole.z * e1.x - pole.x * e1.z, z: pole.x * e1.y - pole.y * e1.x };
  const side = sn >= 0 ? 1 : -1; // the sunlit face: +1 north
  const D = Math.PI / 180;
  const [az, el] = {
    lit: [35, 25 * side], unlit: [35, -25 * side], shadow: [160, 35 * side], ringshadow: [15, -30 * side], edge: [70, 0],
  }[view].map((x) => x * D);
  const c = Math.cos(el), s = Math.sin(el), ca = Math.cos(az), sa = Math.sin(az);
  return {
    x: c * (ca * e1.x + sa * e2.x) + s * pole.x,
    y: c * (ca * e1.y + sa * e2.y) + s * pole.y,
    z: c * (ca * e1.z + sa * e2.z) + s * pole.z,
  };
}
