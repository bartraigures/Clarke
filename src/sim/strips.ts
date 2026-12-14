// Strips at bases (docs/wings.md 4.6, stage W3): a levelled runway at every
// base on a world where a winged class can fly, generated from data, never by
// name. Pure, DOM-free.
//
// Length from the class's own figures at the base's height (sim/wing.ts,
// sim/airbreather.ts): the take-off roll at full power to her lift-off speed
// (a tailless wing rotates late: LIFT_OFF times the slats' stall, measured
// in groundroll.test.ts), the landing roll from 1.3 times the stall on the
// brakes after the nose comes down, each with its air distance over 15 m;
// the longer, half again, rounded up to 100 m (at least 600 m).
//
// Placement: on the base's apron (surface.ts Levelled.apron), whose ground
// the physics and the drawn lattice both take as the site's flat plane: so
// the strip is flat in both, and needs no levelling of its own. A search
// over bearings and offsets keeps the strip and its overruns inside the
// apron with a margin, clear of every part of the base's works
// (baseworks.ts BASE_KEEPOUT) and every pad; the nearest fit to the base's
// middle wins. No fit: no strip (vertical landings only), and why.
//
// Floats' decks are vertical only (a deck is 340 m across): no strip there.
import { airHere, airOf } from './aero';
import './airbreather';
import { fanThrust } from './airbreather';
import { BASE_KEEPOUT } from './baseworks';
import { offsetLatLon, rangeBearing, type SurfaceSite } from './surface';
import type { BodyDef } from './sol';
import { GIG, fullFlap, levelAt, localG, stallSpeed, wingEnvelope, type WingClass } from './wing';

const D = Math.PI / 180;

/** Lift-off over the slats' stall speed for a rolling take-off (the gig, rotating on her mains as soon as the elevons can lift her nose: groundroll.test.ts). */
export const LIFT_OFF = 2.1;
/** Touchdown over the slats' stall; the brakes' deceleration in g's of local gravity (after the nose is down); the seconds to lower the nose first. */
export const TOUCHDOWN_V = 1.3;
export const BRAKING = 0.35;
export const DEROTATE = 2;
/** Air distances over a 15 m screen: climb-out and a 3 deg approach, m. */
export const AIR = { takeOff: 200, landing: 15 / Math.tan(3 * D) };
/** Width, the overrun at each end, the margin inside the apron and round the base's works and pads, m. */
export const STRIP = { width: 30, overrun: 60, apronMargin: 60, clear: 40, min: 600 };

/** A strip's runs on a world at a height. */
export interface StripFigures {
  takeOffRoll: number;
  landingRoll: number;
  /** Lift-off and touchdown speeds, m/s. */
  liftOff: number;
  touchdown: number;
  length: number;
}

/** The figures that set a strip's length for a class at height h over a world's mean radius. */
export function stripFigures(def: BodyDef, h: number, cls: WingClass = GIG): StripFigures | null {
  const air = airOf(def);
  if (!air) return null;
  const here = airHere(air, h);
  const g = Math.max(0.01, localG(def, h)), W = cls.mass * g;
  const vs = stallSpeed(cls, fullFlap(cls), here.rho, W);
  const vLo = LIFT_OFF * vs, vTd = TOUCHDOWN_V * vs;
  // Mean thrust over the roll: at 0.7 of lift-off speed (the usual approximation), full power, fans forward.
  const T = fanThrust(cls.engine, air.gamma, here.rho, here.T, here.a, 0.7 * vLo, here.a > 0 ? (0.7 * vLo) / here.a : 0, 1).thrust;
  const a = Math.max(0.05 * g, T / cls.mass - 0.03 * g);
  const takeOffRoll = (vLo * vLo) / (2 * a);
  const landingRoll = vTd * DEROTATE + (vTd * vTd) / (2 * BRAKING * g);
  const need = 1.5 * Math.max(takeOffRoll + AIR.takeOff, landingRoll + AIR.landing);
  return { takeOffRoll, landingRoll, liftOff: vLo, touchdown: vTd, length: Math.max(STRIP.min, Math.ceil(need / 100) * 100) };
}

/** A strip at a base: its middle (m east and north of the site's centre), bearing (deg clockwise from north), length and width, m. */
export interface Strip {
  site: string;
  body: string;
  east: number;
  north: number;
  bearing: number;
  length: number;
  width: number;
  /** Its two ends' thresholds (lat, lon, deg), on the site's plane. */
  ends: [{ lat: number; lon: number }, { lat: number; lon: number }];
  figures: StripFigures;
}

/** Can a winged class fly at a site's height on its world? null if so, else why (with the number). */
export function wingSiteRefusal(def: BodyDef, groundRadius: number, cls: WingClass = GIG): string | null {
  const e = wingEnvelope(def, cls);
  if (!e.flyable) return e.refusal;
  const h = groundRadius - def.radius;
  const lv = levelAt(e, h);
  // Below the band's foot is the ground's own side of the envelope (denser air: only easier); above its top, too thin.
  if (!e.band || h > e.band[1] + 1 || (h >= e.band[0] && !lv?.ok)) {
    return `${def.name} at ${(h / 1e3).toFixed(1)} km: outside her flying band (${(e.band![0] / 1e3).toFixed(1)}-${(e.band![1] / 1e3).toFixed(1)} km)`;
  }
  return null;
}

const insideBox = (e: number, n: number, b: readonly number[], m: number) => e >= b[0] - m && e <= b[2] + m && n >= b[1] - m && n <= b[3] + m;

/** Where a strip of this length fits on a site's apron (see the head of the file), or null. */
export function placeStrip(site: SurfaceSite, length: number): { east: number; north: number; bearing: number } | null {
  const half = length / 2 + STRIP.overrun, w = STRIP.width / 2;
  const reach = site.level.apron - STRIP.apronMargin;
  if (half > reach) return null;
  const fits = (e0: number, n0: number, brg: number): boolean => {
    const ue = Math.sin(brg * D), un = Math.cos(brg * D); // along
    const ve = un, vn = -ue; // across
    // Sample the strip (and overruns) every 20 m along, at the middle and both edges.
    for (let s = -half; s <= half + 1e-6; s += Math.min(20, half)) {
      for (const k of [-w, 0, w]) {
        const e = e0 + ue * s + ve * k, n = n0 + un * s + vn * k;
        if (Math.hypot(e, n) > reach) return false;
        for (const b of BASE_KEEPOUT) if (insideBox(e, n, b, STRIP.clear)) return false;
        for (const p of site.pads) if (Math.hypot(e - p.east, n - p.north) < p.radius + STRIP.clear) return false;
      }
    }
    return true;
  };
  type Fit = { east: number; north: number; bearing: number; d: number };
  let best = null as Fit | null;
  const step = 50, max = reach - half;
  for (let r = 0; r <= max + 1e-6; r += step) {
    const around = r === 0 ? 1 : Math.max(8, Math.ceil((2 * Math.PI * r) / step));
    for (let k = 0; k < around; k++) {
      const a = (2 * Math.PI * k) / around, e0 = r * Math.sin(a), n0 = r * Math.cos(a);
      for (let brg = 0; brg < 180; brg += 15) {
        if (fits(e0, n0, brg) && (!best || r < best.d)) best = { east: e0, north: n0, bearing: brg, d: r };
      }
    }
    if (best) break;
  }
  const b = best as Fit | null;
  return b && { east: Math.round(b.east), north: Math.round(b.north), bearing: b.bearing };
}

const cache = new Map<string, Strip | null>();

/** The strip at a base on a world where she flies (null: none: she cannot fly there, or no room on its apron). */
export function stripFor(site: SurfaceSite, def: BodyDef, cls: WingClass = GIG): Strip | null {
  const key = `${site.id}|${def.id}|${site.lat}|${site.lon}|${site.groundRadius}|${cls.id}`;
  if (cache.has(key)) return cache.get(key)!;
  let out: Strip | null = null;
  if (!wingSiteRefusal(def, site.groundRadius, cls)) {
    const fig = stripFigures(def, site.groundRadius - def.radius, cls);
    const at = fig && placeStrip(site, fig.length);
    if (fig && at) {
      const ue = Math.sin(at.bearing * D), un = Math.cos(at.bearing * D), h = fig.length / 2;
      const end = (s: number) => offsetLatLon(site.lat, site.lon, at.east + ue * s, at.north + un * s, site.groundRadius);
      out = { site: site.id, body: def.id, ...at, length: fig.length, width: STRIP.width, ends: [end(-h), end(h)], figures: fig };
    }
  }
  cache.set(key, out);
  return out;
}

/** Is a point (lat, lon) on a strip (within its length and width; overruns too), or within `margin` m of it? */
export function onStrip(s: Strip, site: SurfaceSite, lat: number, lon: number, margin = 0): boolean {
  const { range, bearing } = rangeBearing(site.lat, site.lon, lat, lon, site.groundRadius);
  const e = range * Math.sin(bearing * D) - s.east, n = range * Math.cos(bearing * D) - s.north;
  const ue = Math.sin(s.bearing * D), un = Math.cos(s.bearing * D);
  const along = e * ue + n * un, across = e * un - n * ue;
  return Math.abs(along) <= s.length / 2 + STRIP.overrun + margin && Math.abs(across) <= s.width / 2 + margin;
}

/** A strip's threshold to roll from: the end facing into a bearing's opposite (lat, lon of the end, and the heading down the strip, deg). */
export function lineUp(s: Strip, heading?: number): { lat: number; lon: number; heading: number } {
  // Start from the end that gives the heading nearer the one asked (default: the strip's own bearing).
  const want = heading ?? s.bearing;
  const dHd = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  const fwd = dHd(s.bearing, want) <= 90;
  const e = fwd ? s.ends[0] : s.ends[1];
  return { lat: e.lat, lon: e.lon, heading: fwd ? s.bearing : (s.bearing + 180) % 360 };
}
