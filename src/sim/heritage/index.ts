// Every heritage site in the game (sim/heritage/types.ts: how to add one),
// and the questions the physics, the autopilot and the displays ask of them
// all: the ground with their craters, the drawn discs, the warnings, the
// obstacles. A site costs nothing away from it (quick latitude/longitude
// rejection first).
import type { Body } from '../system';
import { pointFrame, type Ground } from '../surface';
import { APOLLO11, TRANQUILITY } from '../apollo11';
import { APOLLO12 } from './apollo12';
import { APOLLO14 } from './apollo14';
import { APOLLO15 } from './apollo15';
import { APOLLO16 } from './apollo16';
import { APOLLO17 } from './apollo17';
import { HeritageSite } from './site';
import type { SiteData, ViewData } from './types';

export { HeritageSite };
export type { SiteData };

/** The data of every site, in order (Apollo 11 first: its bare view names win). */
export const SITE_DATA: readonly SiteData[] = [APOLLO11, APOLLO12, APOLLO14, APOLLO15, APOLLO16, APOLLO17];

/** Every site, worked out. */
export const SITES: readonly HeritageSite[] = SITE_DATA.map((d) => (d === APOLLO11 ? TRANQUILITY : new HeritageSite(d)));

export const siteById = (id: string): HeritageSite | undefined => SITES.find((s) => s.id === id);

/** The sites on a body. */
export const heritageOn = (bodyId: string): readonly HeritageSite[] => SITES.filter((s) => s.data.body === bodyId);

/** The site whose zone (keep-out) holds (lat, lon), the nearest if several; else null. */
export function siteAt(bodyId: string, lat: number, lon: number): HeritageSite | null {
  let best: HeritageSite | null = null, br = Infinity;
  for (const s of SITES) {
    if (s.data.body !== bodyId || Math.abs(lat - s.lat) > 1 || Math.abs(lon - s.lon) > 1) continue;
    const r = s.fromCentre(lat, lon).range;
    if (r < s.keepOut && r < br) { best = s; br = r; }
  }
  return best;
}

/** The nearest site on a body to (lat, lon), with its range, m (any distance). */
export function nearestSite(bodyId: string, lat: number, lon: number): { site: HeritageSite; range: number } | null {
  let best: { site: HeritageSite; range: number } | null = null;
  for (const s of SITES) {
    if (s.data.body !== bodyId) continue;
    const r = s.fromCentre(lat, lon).range;
    if (!best || r < best.range) best = { site: s, range: r };
  }
  return best;
}

/** All the sites' craters at (lat, lon), m to add to the ground radius. */
export function heritageRelief(bodyId: string, lat: number, lon: number): number {
  let h = 0;
  for (const s of SITES) if (s.data.body === bodyId) h += s.relief(lat, lon);
  return h;
}

/**
 * Every site's level (SiteData.level), craters and channels on that body laid
 * over a ground: `(lat, lon, g)` with g the plain ground's radius there gives
 * the radius as the sites make it (null: a body without sites). `base` is the
 * plain ground (asked once per site, under its descent stage). The physics'
 * ground (withHeritage) and the drawn terrain patch (PatchOptions.adjust) both
 * use it, so what is drawn is what is landed on.
 */
export function heritageAdjuster(bodyId: string, base: Ground): ((lat: number, lon: number, g: number) => number) | null {
  const on = heritageOn(bodyId);
  if (!on.length) return null;
  const g0 = new Map<HeritageSite, number>();
  return (lat, lon, g) => {
    for (const s of on) {
      if (!s.close(lat, lon)) continue;
      let b = 0;
      if (s.data.level) {
        const c = g0.get(s);
        if (c === undefined) g0.set(s, (b = base(s.lat, s.lon)));
        else b = c;
      }
      g = s.adjust(lat, lon, g, b);
    }
    return g;
  };
}

/** A ground with every site's level (SiteData.level), craters and channels on that body (a body with none: returned as it is). */
export function withHeritage(bodyId: string, ground: Ground): Ground {
  const adj = heritageAdjuster(bodyId, ground);
  return adj ? (lat, lon) => adj(lat, lon, ground(lat, lon)) : ground;
}

/** Inside any site's finely drawn disc (generated rocks are kept out: they would sit on the lattice, not on the craters). */
export function inHeritageDisc(bodyId: string, lat: number, lon: number, margin = 0): boolean {
  for (const s of SITES) if (s.data.body === bodyId && s.discAt(lat, lon, margin) >= 0) return true;
  return false;
}

/** The warning for a landing aimed inside a heritage zone (the autopilot still flies it), or null. */
export function heritageCaution(bodyId: string, lat: number, lon: number): string | null {
  return siteAt(bodyId, lat, lon)?.caution(lat, lon) ?? null;
}

/** Inside a zone: the site, and range and bearing from her to its descent stage (the landing display). */
export function heritageNear(bodyId: string, lat: number, lon: number): { site: HeritageSite; range: number; bearing: number } | null {
  const s = siteAt(bodyId, lat, lon);
  const n = s?.near(lat, lon);
  return s && n ? { site: s, ...n } : null;
}

/** Touching down on a site's hardware: its name, or null. */
export function heritageObstacle(bodyId: string, lat: number, lon: number): string | null {
  for (const s of SITES) {
    if (s.data.body !== bodyId) continue;
    const o = s.obstacle(lat, lon);
    if (o) return o;
  }
  return null;
}

/** What parkingSpot asks of a place to set a ship down. */
export const PARKING = {
  /** Ranges tried from the descent stage, m, nearest first (all within the 5 km a view counts as near). */
  ranges: [2300, 2800, 3400, 4000, 4600],
  /** Bearings tried at each range, deg from west: west first, then either side of it in turn. */
  turns: [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180],
  /** Steepest ground under and round her, deg (over 20 m and over 60 m). */
  maxSlope: 8,
  /** Clear of any channel: no deeper than this, m, within `channelClear` m. */
  channelDepth: 1,
  channelClear: 250,
  /** Clear of every site's zone by this much, m. */
  zoneMargin: 200,
};

/**
 * Where to set a ship down near a site to look at it (space.apollo.view):
 * the nearest spot round its descent stage, starting 2.3 km west, outside
 * every site's protected zone on that body, clear of channels (a rille's
 * floor or walls) and on ground less steep than PARKING.maxSlope. Offsets
 * (x east, y north, m) and latitude and longitude; null if nothing fits.
 */
export function parkingSpot(site: HeritageSite, ground: Ground): { x: number; y: number; lat: number; lon: number } | null {
  const body = site.data.body, P = PARKING;
  const others = SITES.filter((s) => s.data.body === body);
  const D = Math.PI / 180;
  const slopeOver = (x: number, y: number, d: number): number => {
    const h = (dx: number, dy: number) => {
      const ll = site.latLon(x + dx, y + dy);
      return ground(ll.lat, ll.lon);
    };
    const gx = (h(d, 0) - h(-d, 0)) / (2 * d), gy = (h(0, d) - h(0, -d)) / (2 * d);
    return Math.atan(Math.hypot(gx, gy)) / D;
  };
  const inChannel = (lat: number, lon: number): boolean => {
    for (const s of others) {
      if (!s.data.channels?.length || !s.close(lat, lon, 1.5)) continue;
      const p = s.xy(lat, lon);
      for (let k = 0; k <= 8; k++) {
        const a = (k * 45) * D, r = k ? P.channelClear : 0;
        if (s.channelsAt(p.x + r * Math.sin(a), p.y + r * Math.cos(a)) < -P.channelDepth) return true;
      }
    }
    return false;
  };
  for (const range of P.ranges) {
    for (const turn of P.turns) {
      const b = (270 + turn) * D, x = range * Math.sin(b), y = range * Math.cos(b);
      const { lat, lon } = site.latLon(x, y);
      if (others.some((s) => s.fromCentre(lat, lon).range < s.keepOut + P.zoneMargin)) continue;
      if (inChannel(lat, lon)) continue;
      if (slopeOver(x, y, 20) > P.maxSlope || slopeOver(x, y, 60) > P.maxSlope) continue;
      return { x, y, lat, lon };
    }
  }
  return null;
}

/**
 * A view by name: 'apollo12:surveyor3' (site:view), 'apollo12' (that site's
 * descent stage), or a bare name looked up in each site in turn (Apollo 11's
 * first, so its old names keep working).
 */
export function findView(name: string): { site: HeritageSite; key: string; view: ViewData } | null {
  const c = name.indexOf(':');
  if (c > 0) {
    const s = siteById(name.slice(0, c)), key = name.slice(c + 1);
    const v = s?.views()[key];
    return s && v ? { site: s, key, view: v } : null;
  }
  for (const s of SITES) {
    const v = s.views()[name];
    if (v) return { site: s, key: name, view: v };
  }
  return null;
}

/** Every view name, prefixed with its site where the bare name belongs to an earlier site. */
export function viewNames(): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const s of SITES) for (const k of Object.keys(s.views())) {
    out.push(seen.has(k) ? `${s.id}:${k}` : k);
    seen.add(k);
  }
  return out;
}

/**
 * The sun's direction over a site at the time the bodies were last updated
 * to (`sys.update(t)` first): east, north, up components of a unit vector,
 * all in the site's frame as it turns with its body at time t. (East and
 * north must be the turning frame's axes, not the body-fixed ones: mixing
 * the two put the sun at a wrong bearing.)
 */
export function siteSun(body: Body, sun: Body, site: HeritageSite, t: number): { east: number; north: number; up: number } {
  const fr = pointFrame(body, site.lat, site.lon, site.R, t);
  let sx = sun.pos.x - body.pos.x - fr.origin.x, sy = sun.pos.y - body.pos.y - fr.origin.y, sz = sun.pos.z - body.pos.z - fr.origin.z;
  const m = Math.hypot(sx, sy, sz) || 1;
  sx /= m; sy /= m; sz /= m;
  const d = (a: { x: number; y: number; z: number }) => sx * a.x + sy * a.y + sz * a.z;
  return { east: d(fr.east), north: d(fr.north), up: d(fr.up) };
}

/**
 * A view's eye, turned round its look point when it would look within 60 deg
 * of the sun's bearing while the sun is up (so the sun is behind the camera).
 * eye and look: m east, north of the site's descent stage.
 */
export function eyeAwayFromSun(
  eye: readonly [number, number], look: readonly [number, number], sun: { east: number; north: number; up: number },
): { eye: [number, number]; turned: boolean } {
  const lx = look[0] - eye[0], ly = look[1] - eye[1], ll = Math.hypot(lx, ly), sh = Math.hypot(sun.east, sun.north);
  if (sun.up > 0.03 && ll > 0.5 && sh > 1e-6 && (lx * sun.east + ly * sun.north) / (ll * sh) > 0.5) {
    return { eye: [look[0] + lx, look[1] + ly], turned: true };
  }
  return { eye: [eye[0], eye[1]], turned: false };
}
