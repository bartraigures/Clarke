// The light on the ground, as arithmetic (docs/surfacegfx.md S1): how
// regolith reflects (render/regolith.ts puts this in the shaders), the light
// bounced onto the ground from the ground round about, and the light of a
// nearby world (planetshine: Earthshine on the Moon). Pure and tested; every
// figure from the world's data, never a world by name.
//
// REGOLITH
//   Dusty ground does not reflect like a matte card (Lambert, brightness by
//   the cosine of the sun's incidence mu0 alone). Light enters a porous layer
//   and comes back out the way it came: a Lommel-Seeliger share, brightness
//   by mu0 / (mu0 + mu) (mu: cosine of the view's angle to the normal), which
//   flattens a full Moon (its limb nearly as bright as its centre); and the
//   opposition surge, the brightening seen looking straight down-sun (shadows
//   hidden behind the grains that cast them, and coherent backscatter):
//   B(g) = B0 / (1 + tan(g / 2) / h), g the phase angle (between the
//   directions to the sun and to the eye). Hapke's figures for the Moon are
//   about B0 1, h 0.06; ice, sand and soil less and wider (PHOTOMETRY, by
//   ground family). The factor on Lambert:
//     f = [(1 - w) + w min(LS_CAP, c / (mu0 + mu))] (1 + B(g)) / K
//   with c and K worked out once per figures (photometryNorm) so that the
//   Lommel-Seeliger share and the whole factor each average 1 over every view
//   of level ground at a 19 deg sun (the test's sun in render/grounddetail.test.ts):
//   averaged over the views, the ground is as bright as before.
//
// GROUND BOUNCE
//   A facet turned from the sun (a pebble's shaded side, a crater's inner wall
//   in shadow) still sees the sunlit ground round it. The light it gets is
//   that ground's albedo times the sunlight on it, times the share of its
//   view the ground fills (about BOUNCE_VIEW in a hollow). The ground shader
//   used a constant (FILL 0.15); now it is the local albedo times BOUNCE_VIEW
//   (bright ice basins fill more than dark basalt), clamped.
//
// PLANETSHINE
//   A world lit by the sun is a lamp for its neighbours: as a Lambert sphere
//   of Bond albedo A (geometric albedo 2A/3) and radius R, at distance d and
//   phase angle alpha, it puts E = E_sun (2A / 3) Phi(alpha) (R / d)^2 on what
//   faces it, Phi(alpha) = (sin alpha + (pi - alpha) cos alpha) / pi. Full
//   Earth on the Moon: about 5e-5 of the sunlight (some 7 lux).

import type { BodyDef } from '../sim/sol';
import { airClassOf, worldOf } from '../sim/worldground';

// ---------------------------------------------------------------------
// Regolith photometry
// ---------------------------------------------------------------------

/** How a ground reflects: Lommel-Seeliger share w, opposition surge amplitude B0 and width h. */
export interface Photometry {
  w: number;
  B0: number;
  h: number;
}
/** Lambert: none of it (the factor is exactly 1). */
export const LAMBERT: Photometry = { w: 0, B0: 0, h: 0.1 };

/** By ground family (render/grounddetail.ts GroundFamily). */
export const PHOTOMETRY: Record<string, Photometry> = {
  regolith: { w: 0.7, B0: 1.0, h: 0.06 },
  rock: { w: 0.5, B0: 0.6, h: 0.08 },
  basalt: { w: 0.6, B0: 0.8, h: 0.07 },
  ice: { w: 0.3, B0: 0.5, h: 0.1 },
  snow: { w: 0.2, B0: 0.3, h: 0.15 },
  dust: { w: 0.6, B0: 0.6, h: 0.08 },
  sand: { w: 0.4, B0: 0.6, h: 0.08 },
  soil: { w: 0.2, B0: 0.2, h: 0.2 },
  scrub: { w: 0.1, B0: 0.2, h: 0.2 },
};
/** Most the Lommel-Seeliger share brightens a grazing view (over Lambert, before normalising). */
export const LS_CAP = 2.5;
/** The sun the factor is normalised at (deg over level ground). */
export const NORM_SUN = 19;

/** The surge at phase angle g (from cos g): B0 / (1 + tan(g / 2) / h). */
export function surge(cosg: number, p: Photometry): number {
  const c = Math.max(-0.999, Math.min(1, cosg));
  const t = Math.sqrt((1 - c) / (1 + c));
  return p.B0 / (1 + t / p.h);
}

/** The factor before normalising (c the Lommel-Seeliger scale). */
function raw(mu0: number, mu: number, cosg: number, p: Photometry, c: number): number {
  const ls = Math.min(LS_CAP, c / Math.max(0.05, mu0 + mu));
  return (1 - p.w + p.w * ls) * (1 + surge(cosg, p));
}

/** Views of level ground over the hemisphere, uniform in solid angle, with the sun at elevation e (deg): f(mu, cosg). */
function overViews(e: number, f: (mu: number, cosg: number) => number, n = 96): number {
  const se = Math.sin((e * Math.PI) / 180), ce = Math.cos((e * Math.PI) / 180);
  let sum = 0, wsum = 0;
  for (let i = 0; i < n; i++) {
    const mu = (i + 0.5) / n; // uniform in mu is uniform in solid angle
    const s = Math.sqrt(1 - mu * mu);
    for (let j = 0; j < 2 * n; j++) {
      const phi = ((j + 0.5) / (2 * n)) * 2 * Math.PI;
      // Sun (ce, 0, se); view (s cos phi, s sin phi, mu).
      const cosg = ce * s * Math.cos(phi) + se * mu;
      sum += f(mu, cosg);
      wsum++;
    }
  }
  return sum / wsum;
}

const NORMS = new Map<string, { c: number; K: number }>();
/** The figures' normalisation: c (Lommel-Seeliger scale) and K (the whole factor), at a NORM_SUN sun. */
export function photometryNorm(p: Photometry): { c: number; K: number } {
  const key = `${p.w}/${p.B0}/${p.h}`;
  const hit = NORMS.get(key);
  if (hit) return hit;
  const mu0 = Math.sin((NORM_SUN * Math.PI) / 180);
  let out: { c: number; K: number };
  if (p.w === 0 && p.B0 === 0) out = { c: 1, K: 1 };
  else {
    // c: the Lommel-Seeliger share alone averages 1 (uncapped mean of 1 / (mu0 + mu)).
    const c = 1 / overViews(NORM_SUN, (mu) => 1 / (mu0 + mu));
    const K = overViews(NORM_SUN, (mu, cosg) => raw(mu0, mu, cosg, p, c));
    out = { c, K };
  }
  NORMS.set(key, out);
  return out;
}

/** The factor on Lambert's light for a facet: mu0, mu its cosines to the sun and the eye, cosg the phase angle's cosine. */
export function regolithFactor(mu0: number, mu: number, cosg: number, p: Photometry): number {
  const { c, K } = photometryNorm(p);
  return raw(Math.max(0, mu0), Math.max(0, mu), cosg, p, c) / K;
}

/** Mean of the factor over every view of level ground, the sun at e deg. */
export function meanOverViews(e: number, p: Photometry): number {
  const mu0 = Math.sin((e * Math.PI) / 180);
  return overViews(e, (mu, cosg) => regolithFactor(mu0, mu, cosg, p));
}

// ---------------------------------------------------------------------
// Ground bounce
// ---------------------------------------------------------------------

/** Share of a shaded facet's view the sunlit ground round it fills (a hollow, a pebble's flank). */
export const BOUNCE_VIEW = 0.85;
export const BOUNCE_MIN = 0.03, BOUNCE_MAX = 0.5;
/** The fill on shaded ground, as a share of the flat ground's own sunlit light, from the local albedo (linear luminance). */
export const bounceFill = (albedo: number): number => Math.min(BOUNCE_MAX, Math.max(BOUNCE_MIN, albedo * BOUNCE_VIEW));

// ---------------------------------------------------------------------
// Planetshine
// ---------------------------------------------------------------------

/** Lambert sphere's phase function, 1 at full phase (alpha 0), 0 at new (alpha pi). */
export function lambertPhase(alpha: number): number {
  const a = Math.max(0, Math.min(Math.PI, alpha));
  return (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI;
}

/**
 * A world's Bond albedo, from what the game knows of it (its type and air):
 * cloud-wrapped hot worlds 0.75, gas giants 0.34, temperate or ocean worlds
 * under thick air 0.3, icy airless 0.55, icy under thick air 0.22, deserts
 * 0.25, sulphur-coated (generic) 0.5, lava 0.1, airless rock 0.12. Sol's
 * worlds come out near their measured figures (Moon 0.11, Earth 0.30, Venus
 * 0.76, Europa 0.68, Titan 0.22, Jupiter 0.34).
 */
export function bondAlbedo(def: BodyDef): number {
  // Giants (no ground: cloud tops).
  if (def.radius > 1.5e7) return 0.34;
  const w = worldOf(def);
  if (!w || !w.type) return 0.12;
  const air = airClassOf(def);
  switch (w.type) {
    case 'desert': return air === 'thick' && w.temp > 500 ? 0.75 : 0.25;
    case 'temperate': case 'ocean': return air === 'thick' ? 0.3 : 0.2;
    case 'ice': return air === 'thick' ? 0.22 : 0.55;
    case 'lava': return 0.1;
    case 'generic': return 0.5;
    default: return 0.12;
  }
}

type V = { x: number; y: number; z: number };
const sub = (a: V, b: V) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (a: V) => Math.hypot(a.x, a.y, a.z);
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * Planetshine at an eye: the irradiance from a world, as a share of the
 * sunlight at the eye, on a surface facing it, and the direction to it (unit).
 * `occluder`: a body the eye stands on or near, which may hide the world
 * (its disc against the occluder's, smoothly over the world's own width).
 */
export function planetshine(eye: V, sun: V, planet: { pos: V; radius: number; albedo: number }, occluder?: { pos: V; radius: number }): { share: number; dir: V } {
  const toP = sub(planet.pos, eye), d = len(toP);
  const dir = { x: toP.x / d, y: toP.y / d, z: toP.z / d };
  if (!(d > planet.radius)) return { share: 0, dir };
  const pSun = sub(sun, planet.pos), pEye = sub(eye, planet.pos);
  const alpha = Math.acos(Math.max(-1, Math.min(1, dot(pSun, pEye) / (len(pSun) * len(pEye)))));
  // Sunlight at the world against at the eye: inverse square.
  const inv = (len(sub(sun, eye)) / len(pSun)) ** 2;
  let share = inv * ((2 * planet.albedo) / 3) * lambertPhase(alpha) * (planet.radius / d) ** 2;
  if (occluder) {
    const toO = sub(occluder.pos, eye), dO = len(toO);
    if (dO > occluder.radius) {
      const sep = Math.acos(Math.max(-1, Math.min(1, dot(toO, toP) / (dO * d))));
      const thO = Math.asin(Math.min(1, occluder.radius / dO)), thP = Math.asin(Math.min(1, planet.radius / d));
      // The world's disc goes behind the occluder's limb.
      share *= Math.max(0, Math.min(1, (sep - thO + thP) / (2 * thP)));
    } else share = 0;
  }
  return { share, dir };
}
