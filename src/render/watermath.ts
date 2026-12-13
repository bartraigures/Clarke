// Light under the ice (docs/oceans.md stage O3): the figures and the CPU
// side of render/underwater.ts. Pure functions, no three.js, so the tests and
// the software preview (underwater.test.ts) use the same rules as the shaders.
//
//   Water: Beer-Lambert per colour channel. Absorption by pure water (red
//   about 0.35 /m, green 0.06, blue 0.02; CHECK, after Pope and Fry's
//   measurements, averaged over each channel) plus scattering b set by the
//   world's ocean record: b = 1 / clarity (docs/oceans.md 7: "scattering haze
//   set by clarity"; clarity is unknown everywhere, a game choice). Light that
//   is scattered forward is not lost, so a lamp's light on a surface falls off
//   with a + LIT_LOSS b and a surface seen through the water with
//   a + VIEW_LOSS b.
//
//   Lamps: spot lights with soft edges (a cone between an inner and an outer
//   angle). Every lit pixel has a lamp the game knows about: the smack's six
//   floods, the station's flood arrays, the well foot's arrays, the shaft's
//   lamps, the bell's, the moon-pool hall's, and the camera's own lamp (the
//   observer's, a lamp on the viewpoint, switchable). No sunlight reaches the
//   water: there is none.
//
//   In-scattering (the visible beams): single scattering along each view ray,
//   clipped analytically to each lamp's cone, its reach and the water, then
//   integrated with equi-angular samples (Kulla and Fajardo 2012), whose
//   density cancels the lamp's 1 / r^2: a handful of samples give a smooth
//   beam. Phase: a forward-peaked Henyey-Greenstein lobe plus an even part
//   (water's particles, CHECK), so a beam is brightest seen along it and
//   still shows from the side.
import type { OceanRecord } from '../sim/sol';

export type V3 = { x: number; y: number; z: number };
export type RGB = [number, number, number];

/**
 * Absorption of pure water per channel, /m: Pope and Fry 1997 averaged over
 * each channel's band (red 590-680 nm about 0.3, green 500-580 about 0.055,
 * blue 440-490 about 0.012; CHECK). docs/oceans.md 7 had 0.35, 0.06, 0.02.
 */
export const ABSORB: RGB = [0.3, 0.055, 0.012];
/**
 * The camera under water: white balance and exposure set, as an underwater
 * camera's auto white balance sets them, for its subject `d` m off (lamp light
 * to the subject, a few metres, and on to the lens: about d + WB.lamp of
 * water): each channel scaled by what that much water took from it, against
 * green (blue brought down, red lifted by at most WB.redMax, as far as a
 * sensor's noise allows); and the exposure opened by part of what green lost.
 * Lit things at the subject's distance read near their own colour, nearer
 * ones warm, further ones blue-green and then nothing.
 */
export const WB = { redMax: 2, blueMin: 0.12, open: 0.6, lamp: 8, pathMin: 4, pathMax: 60 };
/**
 * A camera's colour channels overlap (a sensor's filters pass some of their
 * neighbours' light): after the white balance each channel takes this share
 * of the luminance, so a scene lit through metres of water reads as pale
 * blue-green rather than as pure green and blue.
 */
export const CROSSTALK = 0.5;
export const LUMA: RGB = [0.3, 0.55, 0.15];
/** The camera's colour from what reaches it (already white-balanced). */
export function crosstalk(c: RGB): RGB {
  const y = c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];
  return [c[0] + (y - c[0]) * CROSSTALK, c[1] + (y - c[1]) * CROSSTALK, c[2] + (y - c[2]) * CROSSTALK];
}
/** Base exposure under the ice (scene units to the tone mapper). */
export const WATER_EXPOSURE = 1.4;
export function cameraFor(o: Optics, d: number): { gain: RGB; exposure: number } {
  const P = Math.min(WB.pathMax, Math.max(WB.pathMin, d + WB.lamp));
  const k = [0, 1, 2].map((c) => (o.lit[c] + o.view[c]) / 2);
  const lift = k.map((kc) => Math.exp((kc - k[1]) * P));
  return { gain: [Math.min(WB.redMax, lift[0]), 1, Math.max(WB.blueMin, lift[2])], exposure: WATER_EXPOSURE * Math.exp(k[1] * P * WB.open) };
}

/**
 * Fill: light a lamp spreads round itself by scattering more than once in the
 * water and off the ice (single scattering, the beams, leaves it out), on
 * anything near it whichever way the lamp faces, as a share of the light on
 * its axis at the same range. A soft, physical ambient: every bit of it comes
 * from a lamp.
 */
export const FILL = 0.035;
/** Share of the scattering that dims a lamp's light on a surface (forward scattering keeps most of it going), and a surface's image. */
export const LIT_LOSS = 0.3;
export const VIEW_LOSS = 0.6;
/** Scattering at least this, /m (even the clearest water scatters), and at most. */
export const B_MIN = 0.01, B_MAX = 0.2;
/** The phase function: a forward lobe (Henyey-Greenstein g) and the share that scatters evenly. */
export const PHASE = { g: 0.85, iso: 0.3 };
/** Lamp intensity on the axis at 1 m per kW of lamp, in the scene's linear units (exposure 1: a white surface 10 m from a 20 kW flood shows mid-bright). */
export const LAMP_GAIN = 13;
/** Cool white LED floods (about 6,500 K), linear RGB; the hall's and portholes' warm light (about 3,000 K). */
export const LED: RGB = [0.92, 0.97, 1];
export const WARM: RGB = [1, 0.72, 0.45];

export interface Optics {
  /** Absorption, scattering (/m), and the attenuation of lamp light on a surface and of a surface's image, per channel. */
  a: RGB;
  b: number;
  lit: RGB;
  view: RGB;
  /** Distance at which the clearest channel's image is down to 2% (nothing further need be drawn), m. */
  reach: number;
}

/** The water's optics from a world's ocean record (generic: only `clarity` is read). */
export function opticsOf(rec: Pick<OceanRecord, 'clarity'>, tweak: { b?: number } = {}): Optics {
  const b = tweak.b ?? Math.min(B_MAX, Math.max(B_MIN, 1 / Math.max(1, rec.clarity)));
  const lit = ABSORB.map((a) => a + LIT_LOSS * b) as RGB;
  const view = ABSORB.map((a) => a + VIEW_LOSS * b) as RGB;
  const kMin = Math.min(...view);
  return { a: [...ABSORB], b, lit, view, reach: Math.log(50) / kMin };
}

/** What is left of light after `d` m of water at attenuation k (per channel). */
export const transmit = (k: RGB, d: number): RGB => [Math.exp(-k[0] * d), Math.exp(-k[1] * d), Math.exp(-k[2] * d)];

/** Henyey-Greenstein, normalised over the sphere (1/sr). */
export const hg = (g: number, cos: number): number => (1 - g * g) / (4 * Math.PI * Math.pow(1 + g * g - 2 * g * cos, 1.5));
/** The water's phase function at the scattering angle's cosine (1: straight on). */
export const phase = (cos: number, p = PHASE): number => (1 - p.iso) * hg(p.g, cos) + p.iso / (4 * Math.PI);

const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const sm = (e0: number, e1: number, x: number) => {
  const u = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return u * u * (3 - 2 * u);
};

export interface Lamp {
  /** Where, and the way it points (unit), in whatever frame the caller uses. */
  p: V3;
  d: V3;
  /** Cone: full light inside `inner` deg of the axis, none beyond `outer`. */
  inner: number;
  outer: number;
  /** kW (drawn as kW x LAMP_GAIN on the axis at 1 m), colour, and how far its light is worth drawing (m). */
  kW: number;
  colour: RGB;
  range: number;
  /** Who it belongs to (for switching groups on and off). */
  group: 'smack' | 'station' | 'foot' | 'shaft' | 'bell' | 'hall' | 'eye';
}

/** The soft spot factor of a lamp towards a unit direction from it. */
export function spot(l: Pick<Lamp, 'd' | 'inner' | 'outer'>, dir: V3): number {
  const c = dot(l.d, dir);
  return sm(Math.cos((l.outer * Math.PI) / 180), Math.cos((l.inner * Math.PI) / 180), c);
}

/**
 * Where a ray o + t v (v unit) is inside a lamp's cone (apex a, axis d unit,
 * half-angle with cosine cosA, forward nappe only), as [t0, t1] (t0 > t1:
 * nowhere). The shader's clip, case for case.
 */
export function coneInterval(o: V3, v: V3, a: V3, d: V3, cosA: number): [number, number] {
  const co = { x: o.x - a.x, y: o.y - a.y, z: o.z - a.z };
  const k = cosA * cosA;
  const vd = dot(v, d), cd = dot(co, d), vc = dot(v, co), cc = dot(co, co);
  const A = vd * vd - k, B = vd * cd - vc * k, C = cd * cd - cc * k;
  const disc = B * B - A * C;
  const sq = Math.sqrt(Math.max(disc, 0));
  const As = Math.abs(A) < 1e-9 ? (A < 0 ? -1e-9 : 1e-9) : A;
  const r1 = (-B - sq) / As, r2 = (-B + sq) / As;
  const lo = Math.min(r1, r2), hi = Math.max(r1, r2);
  let t0 = -Infinity, t1 = Infinity;
  if (A < 0) {
    // Crosses the double cone: in for [lo, hi], on one nappe; is it the forward one?
    if (disc <= 0) return [1, 0];
    const m = 0.5 * (lo + hi);
    if (cd + m * vd < 0) return [1, 0];
    t0 = lo; t1 = hi;
  } else if (disc > 0) {
    // Runs along within the cone's angle: in for t <= lo on one nappe and t >= hi on the other.
    if (vd > 0) t0 = hi; else t1 = lo;
  }
  // The forward half-space of the apex.
  if (Math.abs(vd) > 1e-12) {
    const tp = -cd / vd;
    if (vd > 0) t0 = Math.max(t0, tp); else t1 = Math.min(t1, tp);
  } else if (cd < 0) return [1, 0];
  return [t0, t1];
}

/** Where a ray o + t v (v unit) is within r of a point c. */
export function sphereInterval(o: V3, v: V3, c: V3, r: number): [number, number] {
  const co = { x: c.x - o.x, y: c.y - o.y, z: c.z - o.z };
  const tc = dot(v, co);
  const h2 = dot(co, co) - tc * tc;
  if (h2 > r * r) return [1, 0];
  const half = Math.sqrt(r * r - h2);
  return [tc - half, tc + half];
}

/**
 * Length of water along the segment p0-p1 under a flat surface (heights h0,
 * h1 of its ends over the surface; under is negative): all of it under, none
 * over, the part under when it crosses.
 */
export const waterShare = (h0: number, h1: number): number => (Math.max(-h0, 0) + Math.max(-h1, 0)) / (Math.abs(h0) + Math.abs(h1) + 1e-6);

/** The light (per channel, scene units) a lamp throws on a point, before the surface's response: kW x gain x spot / r^2 x the water's toll. */
export function lampAt(l: Lamp, p: V3, o: Optics, water = 1): RGB {
  const w = { x: p.x - l.p.x, y: p.y - l.p.y, z: p.z - l.p.z };
  const r = Math.max(0.05, Math.hypot(w.x, w.y, w.z));
  const s = spot(l, { x: w.x / r, y: w.y / r, z: w.z / r });
  const I = (l.kW * LAMP_GAIN * s) / (r * r);
  const T = transmit(o.lit, r * water);
  return [I * T[0] * l.colour[0], I * T[1] * l.colour[1], I * T[2] * l.colour[2]];
}

/**
 * Light scattered towards the eye at o along the ray o + t v, t in [0, tMax],
 * from one lamp (all of the ray in water): clipped to the lamp's cone and
 * reach, then n equi-angular samples (jitter 0..1 shifts them; 0.5 is the
 * midpoint rule). The shaders' integral.
 */
export function inscatter(l: Lamp, o: V3, v: V3, tMax: number, opt: Optics, n = 6, jitter = 0.5, p = PHASE): RGB {
  const cosO = Math.cos((l.outer * Math.PI) / 180);
  const [c0, c1] = coneInterval(o, v, l.p, l.d, cosO);
  const [s0, s1] = sphereInterval(o, v, l.p, l.range);
  const t0 = Math.max(0, c0, s0), t1 = Math.min(tMax, c1, s1);
  if (!(t1 > t0)) return [0, 0, 0];
  const co = { x: l.p.x - o.x, y: l.p.y - o.y, z: l.p.z - o.z };
  const D = dot(v, co);
  const h = Math.max(0.05, Math.sqrt(Math.max(dot(co, co) - D * D, 0)));
  const ta = Math.atan((t0 - D) / h), tb = Math.atan((t1 - D) / h);
  const acc: RGB = [0, 0, 0];
  for (let j = 0; j < n; j++) {
    const th = ta + (tb - ta) * ((j + jitter) / n);
    const t = D + h * Math.tan(th);
    const q = { x: o.x + v.x * t, y: o.y + v.y * t, z: o.z + v.z * t };
    const w = { x: q.x - l.p.x, y: q.y - l.p.y, z: q.z - l.p.z };
    const r = Math.max(1e-3, Math.hypot(w.x, w.y, w.z));
    const u = { x: w.x / r, y: w.y / r, z: w.z / r };
    const f = spot(l, u) * phase(-dot(u, v), p);
    for (let c = 0; c < 3; c++) acc[c] += f * Math.exp(-opt.lit[c] * r - opt.view[c] * t);
  }
  const k = (opt.b * l.kW * LAMP_GAIN * (tb - ta)) / (h * n);
  return [acc[0] * k * l.colour[0], acc[1] * k * l.colour[1], acc[2] * k * l.colour[2]];
}

/** The same integral by brute force (many even steps): the test's reference. */
export function inscatterBrute(l: Lamp, o: V3, v: V3, tMax: number, opt: Optics, steps = 20000, p = PHASE): RGB {
  const acc: RGB = [0, 0, 0];
  const end = Math.min(tMax, dot(v, { x: l.p.x - o.x, y: l.p.y - o.y, z: l.p.z - o.z }) + l.range);
  const dt = Math.max(0, end) / steps;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * dt;
    const q = { x: o.x + v.x * t, y: o.y + v.y * t, z: o.z + v.z * t };
    const w = { x: q.x - l.p.x, y: q.y - l.p.y, z: q.z - l.p.z };
    const r = Math.max(1e-3, Math.hypot(w.x, w.y, w.z));
    if (r > l.range) continue;
    const u = { x: w.x / r, y: w.y / r, z: w.z / r };
    const f = (spot(l, u) * phase(-dot(u, v), p)) / (r * r);
    for (let c = 0; c < 3; c++) acc[c] += f * Math.exp(-opt.lit[c] * r - opt.view[c] * t) * dt;
  }
  const k = opt.b * l.kW * LAMP_GAIN;
  return [acc[0] * k * l.colour[0], acc[1] * k * l.colour[1], acc[2] * k * l.colour[2]];
}

/** A lamp's fill on a point (per channel, scene units) facing it by n.l (any sign): FILL x its axial light at that range, softened near it. */
export function fillAt(l: Lamp, p: V3, nl: number, o: Optics): RGB {
  const r2 = (p.x - l.p.x) ** 2 + (p.y - l.p.y) ** 2 + (p.z - l.p.z) ** 2;
  const T = transmit(o.lit, Math.sqrt(r2));
  const k = (FILL * l.kW * LAMP_GAIN * (0.6 + 0.4 * nl)) / (r2 + 4);
  return [k * T[0] * l.colour[0], k * T[1] * l.colour[1], k * T[2] * l.colour[2]];
}

/** How much a lamp matters to an eye at e: its light at the eye's distance, through the clearest channel's water (for choosing the nearest few). */
export function importance(l: Lamp, e: V3, o: Optics): number {
  const d = Math.hypot(l.p.x - e.x, l.p.y - e.y, l.p.z - e.z);
  if (d > l.range + 30) return 0;
  return (l.kW / Math.max(4, d * d)) * Math.exp(-Math.min(...o.lit) * d) * (l.group === 'eye' ? 4 : 1);
}

/**
 * The `k` lamps that light a set of points most (the points a view looks at:
 * a few along the view, or on the ice over it), most first: each lamp's light
 * on them (its spot cone and the water's toll), plus a little of its fill.
 */
export function chooseFor(lamps: readonly Lamp[], pts: readonly V3[], o: Optics, k: number, filter?: (l: Lamp) => boolean): Lamp[] {
  const score = (l: Lamp) => {
    let s = 0;
    for (const q of pts) {
      const L = lampAt(l, q, o), F = fillAt(l, q, 1, o);
      s += 0.3 * L[0] + L[1] + 0.6 * L[2] + 0.3 * (F[1] + F[2]);
    }
    return s;
  };
  return lamps.filter((l) => !filter || filter(l)).map((l) => ({ l, w: score(l) })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w).slice(0, k).map((x) => x.l);
}

/** The `k` lamps that matter most to an eye at e, most first. */
export function chooseLamps(lamps: readonly Lamp[], e: V3, o: Optics, k: number): Lamp[] {
  return lamps.map((l) => ({ l, w: importance(l, e, o) })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w).slice(0, k).map((x) => x.l);
}

// ---------------------------------------------------------------- the lamps' layouts

const unit = (x: number, y: number, z: number): V3 => {
  const m = Math.hypot(x, y, z) || 1;
  return { x: x / m, y: y / m, z: z / m };
};
const deg = Math.PI / 180;

/**
 * The smack's six floods (docs/oceans.md 5.5: six 20 kW lamps), in her own
 * axes (x forward, y to port, z up; m from her middle): a pair at the bow
 * looking ahead, a pair under the chin lighting the work area under the bow,
 * a pair on the top looking up and ahead at the ice she follows.
 */
export const SMACK_LAMPS: Omit<Lamp, 'group' | 'colour' | 'range'>[] = [
  { p: { x: 15.2, y: 1.5, z: 0.9 }, d: unit(1, 0.06, -Math.tan(8 * deg)), inner: 9, outer: 20, kW: 20 },
  { p: { x: 15.2, y: -1.5, z: 0.9 }, d: unit(1, -0.06, -Math.tan(8 * deg)), inner: 9, outer: 20, kW: 20 },
  { p: { x: 13.6, y: 1.3, z: -2.3 }, d: unit(1, 0.1, -1.1), inner: 16, outer: 34, kW: 20 },
  { p: { x: 13.6, y: -1.3, z: -2.3 }, d: unit(1, -0.1, -1.1), inner: 16, outer: 34, kW: 20 },
  { p: { x: 6, y: 1.2, z: 3.4 }, d: unit(0.7, 0.25, 1), inner: 14, outer: 32, kW: 20 },
  { p: { x: 6, y: -1.2, z: 3.4 }, d: unit(0.7, -0.25, 1), inner: 14, outer: 32, kW: 20 },
];

/** Big floods: the station's arrays under each sphere and at its ends lighting the ice, the well foot's round the shaft's mouth (kW). */
export const FLOODS = { sphere: 60, anchor: 40, ice: 50, hull: 40, collar: 15, wash: 64, foot: 50, shaft: 3, bell: 8, hall: 12, eye: 4, smack: 20 };

/** A well's figures the lamp layout needs (frame: x east, y north, z up, m from the shaft's axis at the ice's underside). */
export interface LampSite {
  spheres: { east: number; north: number; z: number; r: number }[];
  collars: { east: number; north: number; z: number }[];
  bore: number;
  /** The hall's water (z), and its roof. */
  topZ: number;
  roof: number;
}

/** The station's and the well foot's lamps in the well's frame (fixed). */
export function stationLamps(s: LampSite): Lamp[] {
  const out: Lamp[] = [];
  const add = (p: V3, d: V3, inner: number, outer: number, kW: number, group: Lamp['group'], colour = LED, range = 160) =>
    out.push({ p, d, inner, outer, kW, colour, range, group });
  // A flood array under each sphere, looking down and a little out.
  const mid = s.spheres.reduce((m, q) => m + q.east, 0) / Math.max(1, s.spheres.length);
  for (const q of s.spheres) add({ x: q.east, y: q.north - 2.2, z: q.z - q.r - 1.4 }, unit((q.east - mid) * 0.006, -0.25, -1), 18, 42, FLOODS.sphere, 'station', LED, 110);
  // An anchor lamp on top of each sphere, up and out at the legs frozen into the ice over it (and the ice itself).
  for (const q of s.spheres) add({ x: q.east, y: q.north - q.r * 0.75, z: q.z + q.r * 0.7 }, unit((q.east - mid) * 0.004, -0.7, 1), 30, 66, FLOODS.anchor, 'station', LED, 80);
  // Ice-wash floods on each sphere's legs, splayed east and west and up: the ice over the station lit wide.
  for (const q of s.spheres) {
    for (const side of [-1, 1]) add({ x: q.east + side * (q.r + 0.8), y: q.north + 1, z: q.z + q.r * 0.4 }, unit(side * 0.75, 0.25, 1), 34, 72, FLOODS.ice, 'station', LED, 70);
  }
  // Hull-wash floods: two per sphere on outriggers from its south legs' shoulders, aimed back down onto the
  // modules either side and the sphere's own flank (the white paint pale from below, as in ocean-under.png).
  for (const q of s.spheres) {
    for (const side of [-1, 1]) {
      const p = { x: q.east + side * (q.r * 0.7), y: q.north - q.r * 1.4, z: q.z + q.r * 0.6 };
      const t = { x: q.east + side * (q.r + 4.5), y: q.north - 2, z: q.z - 1.2 };
      add(p, unit(t.x - p.x, t.y - p.y, t.z - p.z), 35, 72, FLOODS.hull, 'station', LED, 60);
    }
  }
  // Each collar's approach light: on the throat's hatch, down its axis.
  for (const c of s.collars) add({ x: c.east, y: c.north, z: c.z + 0.86 }, { x: 0, y: 0, z: -1 }, 10, 26, FLOODS.collar, 'station', LED, 80);
  // Ice wash at the station's ends: out and up along the ceiling (inspection of the ice it is frozen into).
  if (s.spheres.length) {
    const a = s.spheres[0], b = s.spheres[s.spheres.length - 1];
    add({ x: a.east - a.r - 1, y: a.north, z: a.z + 1 }, unit(-1, -0.3, 0.5), 24, 55, FLOODS.wash, 'station', LED, 110);
    add({ x: b.east + b.r + 1, y: b.north, z: b.z + 1 }, unit(1, -0.3, 0.5), 24, 55, FLOODS.wash, 'station', LED, 110);
  }
  // The well foot: four arrays on the mouth's ring, looking down and out.
  const R = s.bore / 2 + 2.5;
  for (let i = 0; i < 4; i++) {
    const a = (i + 0.5) * (Math.PI / 2);
    add({ x: R * Math.cos(a), y: R * Math.sin(a), z: -1.2 }, unit(Math.cos(a) * 0.55, Math.sin(a) * 0.55, -1), 20, 46, FLOODS.foot, 'foot', LED, 110);
  }
  // The hall's lamps over the pool, looking down into it.
  for (const [x, y] of [[-12, -6], [12, -6], [-12, 6], [12, 6]]) add({ x, y, z: s.roof - 0.6 }, { x: 0, y: 0, z: -1 }, 35, 70, FLOODS.hall, 'hall', WARM, 80);
  return out;
}

/** Shaft lamps every 25 m (docs/oceans.md 7), on the wall, looking down and in: those within `span` m of height z. */
export function shaftLamps(s: Pick<LampSite, 'bore'>, z: number, zMin: number, zMax: number, span = 160, every = 25): Lamp[] {
  const out: Lamp[] = [];
  const r = s.bore / 2 - 0.35;
  for (let k = Math.ceil((z - span) / every); k * every <= z + span; k++) {
    const zz = k * every;
    if (zz < zMin || zz > zMax) continue;
    const a = (((k % 3) + 3) % 3) * ((2 * Math.PI) / 3) + 0.5;
    out.push({ p: { x: r * Math.cos(a), y: r * Math.sin(a), z: zz }, d: unit(-Math.cos(a) * 0.45, -Math.sin(a) * 0.45, -1), inner: 30, outer: 62, kW: FLOODS.shaft, colour: LED, range: 60, group: 'shaft' });
  }
  return out;
}

// ---------------------------------------------------------------- textures' figures (CPU twins of the shaders' fields)

/** A small hash on integers, 0..1 (the CPU's for placing icicles and rocks; seeded per well). */
export function hash01(i: number, j: number, s: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(s, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in 2D (CPU), -1..1. */
export function vnoise(x: number, y: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash01(ix, iy, s), b = hash01(ix + 1, iy, s), c = hash01(ix, iy + 1, s), d = hash01(ix + 1, iy + 1, s);
  return 2 * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) - 1;
}

/**
 * The ice's underside's relief over the sim's ceiling (m, upward: never
 * hanging lower than the sim's ice, so what she hits is what she sees or a
 * little short of it). Deep melt hollows (up to ICE_RELIEF m) between hanging
 * lobes and pendants whose tips reach the sim's ice; the hollows' shapes
 * warped so they are not cells; ridged keels between them; frozen layering
 * as faint terraces on their walls; small smooth melt dishes.
 */
export const ICE_RELIEF = 7;
const fbm2 = (x: number, y: number, s: number, oct: number) => {
  let sum = 0, amp = 0.5, f = 1, n = 0;
  for (let o = 0; o < oct; o++) { sum += amp * vnoise(x * f, y * f, s + o * 13); n += amp; amp *= 0.5; f *= 2.03; }
  return sum / n;
};
export function iceRelief(x: number, y: number, seed: number): number {
  const wx = x + 7 * vnoise(x / 29, y / 29, seed + 21), wy = y + 7 * vnoise(x / 29 + 5, y / 29, seed + 22);
  const n = fbm2(wx / 21, wy / 21, seed, 3) * 0.5 + 0.5; // 0..1: high where the ice hangs
  const hang = Math.min(1, Math.max(0, (n - 0.34) / 0.36));
  let r = ICE_RELIEF * Math.pow(1 - hang * hang * (3 - 2 * hang), 1.25);
  const k = 1 - Math.abs(vnoise(wx / 8.5, wy / 8.5, seed + 3)); // ridged keels
  r -= 1.6 * k * k * k * Math.min(1, r / 2);
  r += 0.22 * Math.sin(r * 2.6 + vnoise(x / 13, y / 13, seed + 4) * 2); // frozen layers on the walls
  const d = vnoise(x / 4.1 + 11, y / 4.1, seed + 1) * 0.5 + 0.5;
  r += 0.35 * d * d;
  return Math.max(0, r);
}

/** The sea floor's relief over the sim's floor (m, either way): sediment swells, rock outcrops. */
export function floorRelief(x: number, y: number, seed: number): number {
  const a = vnoise(x / 31, y / 31, seed + 5), b = vnoise(x / 9, y / 9, seed + 6), c = vnoise(x / 2.7, y / 2.7, seed + 7);
  const rock = Math.max(0, a) ** 2;
  return 2.2 * a + 0.8 * b * (0.4 + rock) + 0.25 * c * rock * 2;
}

/**
 * Icicles and brinicles hanging from the ice within a square (m): curtains of
 * them along the hanging lobes, seeded per 22 m cell (anchored in the ice),
 * each a curved row of 6-22 with lengths up to 15 m, longest mid-row; and
 * scattered small ones per 5 m cell. `keep(x, y)`: the longest an icicle may
 * hang there (m; 0: none), so they keep clear of the station and the shaft.
 */
export function icicles(cx: number, cy: number, half: number, seed: number, ceilingAt: (x: number, y: number) => number, density = 1, keep: (x: number, y: number) => number = (x, y) => (Math.hypot(x, y) < 9 ? 0 : 99)): { x: number; y: number; top: number; len: number; r: number }[] {
  const out: { x: number; y: number; top: number; len: number; r: number }[] = [];
  const put = (x: number, y: number, len: number, r: number) => {
    const lim = keep(x, y);
    if (lim <= 0.3) return;
    const rel = iceRelief(x, y, seed);
    out.push({ x, y, top: ceilingAt(x, y) + rel + 0.3, len: Math.min(len, lim) + rel * 0.7, r });
  };
  const CC = 22;
  for (let i = Math.floor((cx - half) / CC); i <= Math.floor((cx + half) / CC); i++) {
    for (let j = Math.floor((cy - half) / CC); j <= Math.floor((cy + half) / CC); j++) {
      if (hash01(i, j, seed + 30) > 0.62 * Math.min(1, density * 1.5)) continue;
      const x0 = (i + hash01(i, j, seed + 31)) * CC, y0 = (j + hash01(i, j, seed + 32)) * CC;
      const a = hash01(i, j, seed + 33) * Math.PI * 2, bend = (hash01(i, j, seed + 34) - 0.5) * 0.12;
      const n = Math.round((6 + 16 * hash01(i, j, seed + 35)) * Math.max(0.4, density));
      const big = 0.5 + hash01(i, j, seed + 36);
      for (let k = 0; k < n; k++) {
        const u = k / Math.max(1, n - 1) - 0.5, s = u * n * 0.9;
        const ang = a + bend * s;
        const x = x0 + Math.cos(ang) * s + (hash01(i * 31 + k, j, seed + 37) - 0.5) * 0.8;
        const y = y0 + Math.sin(ang) * s + (hash01(i, j * 31 + k, seed + 38) - 0.5) * 0.8;
        const h = hash01(i * 17 + k, j * 13 - k, seed + 39);
        const len = (1.5 + 11 * (1 - 4 * u * u) * h * h + 2 * h) * big;
        put(x, y, len, 0.1 + 0.05 * len * (0.5 + h));
      }
    }
  }
  const C = 5;
  for (let i = Math.floor((cx - half) / C); i <= Math.floor((cx + half) / C); i++) {
    for (let j = Math.floor((cy - half) / C); j <= Math.floor((cy + half) / C); j++) {
      if (hash01(i, j, seed + 2) > 0.3 * density) continue;
      const x = (i + hash01(i, j, seed)) * C, y = (j + hash01(i, j, seed + 1)) * C;
      const big = hash01(i, j, seed + 3);
      put(x, y, 0.4 + 3 * big ** 3, 0.06 + 0.25 * big ** 2);
    }
  }
  return out;
}

// ---------------------------------------------------------------- framed views (space.ocean.view)

/** A framed view in a well's water frame: the eye, what it looks at, where the smack is put (if anywhere), whether the eye follows the bell. */
export interface OceanShot {
  eye: V3;
  look: V3;
  smack?: { p: V3; heading: number; pitch?: number };
  /** The bell set riding down from this far above the frame's 0 (m), the eye riding under it. */
  bell?: number;
  note: string;
}

export const OCEAN_VIEWS = ['station', 'under', 'ceiling', 'lamps', 'well', 'mouth', 'floor', 'hall'] as const;
export type OceanViewName = (typeof OCEAN_VIEWS)[number];

/** A view's framing, from the well's own figures (any well: nothing here is a world's). */
export function oceanShot(name: OceanViewName, w: { spheres: { east: number; north: number; z: number; r: number }[]; collars: { east: number; north: number; z: number }[]; topZ: number; floorAt: (x: number, y: number) => number }): OceanShot {
  const c = w.collars[0] ?? { east: -26, north: 24, z: -21 };
  const s0 = w.spheres[0] ?? { east: -52, north: 24, z: -14, r: 4 };
  switch (name) {
    case 'station':
      // The station from below and to the south-west, its floods on, the smack rising under a collar (ocean-under.png).
      return { eye: { x: c.east - 20, y: c.north - 36, z: c.z - 14 }, look: { x: c.east + 4, y: c.north, z: c.z + 9 }, smack: { p: { x: c.east - 13, y: c.north - 5, z: c.z - 11 }, heading: 90, pitch: 5 }, note: 'the station under the ice, the smack rising under a collar' };
    case 'under':
      // The concept's own framing (ocean-under.png): level with the smack, looking a little up at the station's
      // underside and the ice over it; she lower left, nearer, heading across the view, her floods ahead and down.
      return { eye: { x: c.east + 2, y: c.north - 50, z: c.z - 6 }, look: { x: c.east + 8, y: c.north, z: c.z + 12 }, smack: { p: { x: c.east - 10, y: c.north - 24, z: c.z - 10 }, heading: 80, pitch: 6 }, note: 'showcase: ocean-under.png framing' };
    case 'ceiling':
      // Under the ice at the station's west end, looking up along it: the ice-wash floods on the scallops, keels and icicles.
      return { eye: { x: s0.east - 30, y: s0.north - 30, z: s0.z - 4 }, look: { x: s0.east + 10, y: s0.north, z: s0.z + 20 }, smack: { p: { x: s0.east - 22, y: s0.north - 10, z: s0.z - 2 }, heading: 60, pitch: 4 }, note: 'the ice ceiling over the station in its floods' };
    case 'lamps':
      // Beside and behind her, her six floods reaching ahead into the dark.
      return { eye: { x: -15, y: -108, z: -38 }, look: { x: 2, y: -160, z: -46 }, smack: { p: { x: 0, y: -126, z: -42 }, heading: 180, pitch: -3 }, note: 'her floods in the water' };
    case 'well':
      // In the wet shaft under the bell as it comes down, looking up into its lamps and the shaft's.
      return { eye: { x: 2.2, y: -1.5, z: -34 }, look: { x: 0, y: 0, z: 10 }, bell: 260, note: 'up the well shaft into the bell, riding with it' };
    case 'mouth':
      // Showcase: the shaft's mouth from below, the foot's flood arrays, the station's floods beyond.
      return { eye: { x: -16, y: -26, z: -30 }, look: { x: 0, y: 4, z: -2 }, smack: { p: { x: 22, y: -16, z: -26 }, heading: 320, pitch: 12 }, note: 'showcase: the well foot from below' };
    case 'floor': {
      const f = (x: number, y: number) => w.floorAt(x, y);
      return { eye: { x: -24, y: -88, z: f(-24, -88) + 7 }, look: { x: 4, y: -60, z: f(4, -60) + 3 }, smack: { p: { x: 0, y: -66, z: f(0, -66) + 12 }, heading: 80, pitch: -8 }, note: 'the sea floor in her chin floods' };
    }
    case 'hall':
      return { eye: { x: -24, y: -11, z: w.topZ + 10 }, look: { x: 0, y: 0, z: w.topZ - 2 }, note: 'the moon-pool hall over the water' };
  }
}

// ---------------------------------------------------------------- baked tiling textures (the shaders sample these; cheaper than noise per pixel)

const wrapI = (i: number, n: number) => ((i % n) + n) % n;
/** Value noise that tiles every `per` lattice cells, 0..1. */
function tileNoise(x: number, y: number, per: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number) => hash01(wrapI(i, per), wrapI(j, per), s);
  const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function tileFbm(x: number, y: number, per: number, s: number, oct: number): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let o = 0; o < oct; o++) {
    sum += amp * tileNoise(x * f, y * f, per * f, s + o * 17);
    norm += amp; amp *= 0.5; f *= 2;
  }
  return sum / norm;
}
/** Cellular noise that tiles every `per` cells: the nearest and second-nearest feature distances (in cells). */
function tileWorley(x: number, y: number, per: number, s: number): [number, number] {
  const ix = Math.floor(x), iy = Math.floor(y);
  let f1 = 9, f2 = 9;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = ix + i, cy = iy + j, wx = wrapI(cx, per), wy = wrapI(cy, per);
      const px = cx + 0.15 + 0.7 * hash01(wx, wy, s), py = cy + 0.15 + 0.7 * hash01(wx, wy, s + 1);
      const d = Math.hypot(px - x, py - y);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
  }
  return [f1, f2];
}

/** One tile of the ice texture's figures (RGBA 0..255; n x n). Tile size in the world: ICE_TILE m. */
export const ICE_TILE = 24, FLOOR_TILE = 32;
/**
 * The ice's underside, baked: R the melt scallops' ridges at about 1.6 m (1 at
 * a ridge, 0 in a dish), G the small scallops at about 0.5 m, B brine
 * channels (dendrites at two scales), A frozen bubbles.
 */
export function bakeIce(n: number, seed = 7): Uint8Array {
  const out = new Uint8Array(n * n * 4);
  const C1 = 15, C2 = 48;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n, v = y / n;
      const w = tileFbm(u * 4, v * 4, 4, seed + 40, 2) - 0.5;
      const [a1, b1] = tileWorley(u * C1 + w * 0.9, v * C1 - w * 0.9, C1, seed);
      const [a2, b2] = tileWorley(u * C2, v * C2, C2, seed + 3);
      // Melt dishes (smooth, deepest mid-cell) with only a faint sharp ridge between: scallops, not paving.
      const dish = Math.min(1, a1 * 1.5), edge = 1 - Math.sqrt(Math.min(1, (b1 - a1) * 2.4));
      const r1 = 0.65 * dish * dish + 0.35 * edge;
      const r2 = 1 - Math.sqrt(Math.min(1, (b2 - a2) * 2.6));
      const wx = (tileFbm(u * 3, v * 3, 3, seed + 50, 2) - 0.5) * 0.25, wy = (tileFbm(u * 3, v * 3, 3, seed + 60, 2) - 0.5) * 0.25;
      const c1 = Math.abs(tileFbm((u + wx) * 5, (v + wy) * 5, 5, seed + 70, 3) - 0.5);
      const c2 = Math.abs(tileFbm((u - wy) * 16, (v + wx) * 16, 16, seed + 80, 2) - 0.5);
      const chan = Math.max(1 - sm(0.006, 0.028, c1), 0.6 * (1 - sm(0.01, 0.035, c2)));
      const [bf] = tileWorley(u * 140, v * 140, 140, seed + 9);
      const bubble = hash01(Math.floor(u * 140), Math.floor(v * 140), seed + 11) > 0.82 ? 1 - sm(0.08, 0.2, bf) : 0;
      const k = (y * n + x) * 4;
      out[k] = Math.round(255 * r1); out[k + 1] = Math.round(255 * r2); out[k + 2] = Math.round(255 * chan); out[k + 3] = Math.round(255 * bubble);
    }
  }
  return out;
}
/** The sea floor, baked: R cobbles' height, G sediment (fBm), B stain patches, A fine grain. Tile FLOOR_TILE m. */
export function bakeFloor(n: number, seed = 11): Uint8Array {
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n, v = y / n;
      const [a] = tileWorley(u * 40, v * 40, 40, seed);
      const [a2] = tileWorley(u * 13, v * 13, 13, seed + 5);
      const cob = Math.max(1 - a * a * 2.2, 0) * 0.6 + Math.max(1 - a2 * a2 * 2, 0) * 0.4;
      const k = (y * n + x) * 4;
      out[k] = Math.round(255 * Math.min(1, cob));
      out[k + 1] = Math.round(255 * tileFbm(u * 6, v * 6, 6, seed + 20, 4));
      out[k + 2] = Math.round(255 * tileFbm(u * 2, v * 2, 2, seed + 30, 3));
      out[k + 3] = Math.round(255 * tileNoise(u * 128, v * 128, 128, seed + 40));
    }
  }
  return out;
}
/** Bilinear sample of a baked tile (repeat), channel c, 0..1. */
export function sampleTile(t: Uint8Array, n: number, u: number, v: number, c: number): number {
  const x = (u - Math.floor(u)) * n - 0.5, y = (v - Math.floor(v)) * n - 0.5;
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const g = (i: number, j: number) => t[(wrapI(j, n) * n + wrapI(i, n)) * 4 + c] / 255;
  return (g(ix, iy) * (1 - fx) + g(ix + 1, iy) * fx) * (1 - fy) + (g(ix, iy + 1) * (1 - fx) + g(ix + 1, iy + 1) * fx) * fy;
}
