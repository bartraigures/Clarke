// Every heritage site in the game (sim/heritage/types.ts: how to add one),
// and the questions the physics, the autopilot and the displays ask of them
// all: the ground with their craters, the drawn discs, the warnings, the
// obstacles. A site costs nothing away from it (quick latitude/longitude
// rejection first).
import type { Ground } from '../surface';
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

/** A ground with every site's level (SiteData.level) and craters on that body (a body with none: returned as it is). */
export function withHeritage(bodyId: string, ground: Ground): Ground {
  const on = heritageOn(bodyId);
  if (!on.length) return ground;
  const levelled = on.filter((s) => s.data.level);
  const g0 = new Map<HeritageSite, number>();
  return (lat, lon) => {
    let g = ground(lat, lon);
    for (const s of levelled) {
      if (!s.close(lat, lon)) continue;
      let b = g0.get(s);
      if (b === undefined) g0.set(s, (b = ground(s.lat, s.lon)));
      g = s.level(lat, lon, g, b);
    }
    let h = 0;
    for (const s of on) h += s.relief(lat, lon);
    return g + h;
  };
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
