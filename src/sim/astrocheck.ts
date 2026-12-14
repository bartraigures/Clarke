// Checking the game's sky against JPL Horizons (src/sim/astrocompare.test.ts
// against the full downloaded tables, src/sim/astrofixture.test.ts against a
// small committed sample of them).
//
// Horizons vector tables: TDB (here taken as TT: they differ by under 2 ms),
// km, mean ecliptic and equinox of J2000 (ICRF-based: the frame bias, 0.02",
// is below what is checked here), the target's centre relative to the centre
// body's. The game's clock is UTC (timescale.ts), so each table time is
// turned into game time first: t = JD(TT) - (TT - UTC).
//
// Earth vs the Earth-Moon barycentre: Horizons' 'emb' rows are the
// barycentre's, which the game does not hold as a body; it is formed here as
// Earth + Moon x m_Moon / (m_Earth + m_Moon), the inverse of ephemeris.ts
// EARTH_EPH.

import type { Vec3 } from './kepler';
import type { System } from './system';
import { MOON_MASS_FRACTION } from './lunar';
import { gameTimeOfTT } from './timescale';

export interface Row { jd: number; x: number; y: number; z: number }

/** Rows of a Horizons CSV vector table (between $$SOE and $$EOE), km. */
export function parseHorizons(text: string): Row[] {
  const a = text.indexOf('$$SOE'), b = text.indexOf('$$EOE');
  const rows: Row[] = [];
  for (const line of text.slice(a + 5, b).split('\n')) {
    const f = line.split(',');
    if (f.length < 5) continue;
    rows.push({ jd: +f[0], x: +f[2], y: +f[3], z: +f[4] });
  }
  return rows;
}

export { gameTimeOfTT };

/** What each table compares with: the target body and how its position is taken. */
export type Kind = 'helio' | 'geo' | 'emb' | 'moon';

/** The game's position (km) of a body as the table gives it. */
export function gamePosition(sys: System, body: string, kind: Kind, t: number): Vec3 {
  sys.update(t);
  const b = sys.get(body);
  if (kind === 'emb') {
    const m = sys.get('moon').relPos;
    return { x: (b.pos.x + MOON_MASS_FRACTION * m.x) / 1e3, y: (b.pos.y + MOON_MASS_FRACTION * m.y) / 1e3, z: (b.pos.z + MOON_MASS_FRACTION * m.z) / 1e3 };
  }
  const sun = sys.get('sun').pos;
  const p = kind === 'helio' ? { x: b.pos.x - sun.x, y: b.pos.y - sun.y, z: b.pos.z - sun.z } : b.relPos;
  return { x: p.x / 1e3, y: p.y / 1e3, z: p.z / 1e3 };
}

export interface ErrorStats {
  n: number;
  /** Position error, km: RMS and largest. */
  rmsKm: number; maxKm: number;
  /** Angle between the two directions as seen from the centre, arcsec: RMS and largest. */
  rmsAs: number; maxAs: number;
  /** Ecliptic longitude and latitude errors, arcsec (largest), and distance error, km (largest). */
  maxLonAs: number; maxLatAs: number; maxDistKm: number;
}

const AS = 180 / Math.PI * 3600;

export function compareRows(sys: System, body: string, kind: Kind, rows: Row[]): ErrorStats {
  let s2 = 0, sa2 = 0, mx = 0, ma = 0, ml = 0, mb = 0, md = 0;
  for (const r of rows) {
    const g = gamePosition(sys, body, kind, gameTimeOfTT(r.jd));
    const d = Math.hypot(g.x - r.x, g.y - r.y, g.z - r.z);
    const rg = Math.hypot(g.x, g.y, g.z), rr = Math.hypot(r.x, r.y, r.z);
    const c = (g.x * r.x + g.y * r.y + g.z * r.z) / (rg * rr);
    const cx = Math.hypot(g.y * r.z - g.z * r.y, g.z * r.x - g.x * r.z, g.x * r.y - g.y * r.x) / (rg * rr);
    const ang = Math.atan2(cx, c) * AS;
    let dl = Math.atan2(g.y, g.x) - Math.atan2(r.y, r.x);
    dl = Math.atan2(Math.sin(dl), Math.cos(dl));
    const db = Math.asin(g.z / rg) - Math.asin(r.z / rr);
    s2 += d * d; sa2 += ang * ang;
    mx = Math.max(mx, d); ma = Math.max(ma, ang);
    ml = Math.max(ml, Math.abs(dl) * AS); mb = Math.max(mb, Math.abs(db) * AS); md = Math.max(md, Math.abs(rg - rr));
  }
  const n = rows.length;
  return { n, rmsKm: Math.sqrt(s2 / n), maxKm: mx, rmsAs: Math.sqrt(sa2 / n), maxAs: ma, maxLonAs: ml, maxLatAs: mb, maxDistKm: md };
}

/** The tables and which game body each checks. */
export const TABLES: { file: string; body: string; kind: Kind }[] = [
  { file: 'moon-geo', body: 'moon', kind: 'geo' },
  { file: 'emb-helio', body: 'earth', kind: 'emb' },
  { file: 'p199-helio', body: 'mercury', kind: 'helio' },
  { file: 'p299-helio', body: 'venus', kind: 'helio' },
  { file: 'p499-helio', body: 'mars', kind: 'helio' },
  { file: 'p599-helio', body: 'jupiter', kind: 'helio' },
  { file: 'p699-helio', body: 'saturn', kind: 'helio' },
  { file: 'p799-helio', body: 'uranus', kind: 'helio' },
  { file: 'p899-helio', body: 'neptune', kind: 'helio' },
  { file: 'p999-helio', body: 'pluto', kind: 'helio' },
  ...([
    ['401', 'phobos'], ['402', 'deimos'], ['501', 'io'], ['502', 'europa'], ['503', 'ganymede'], ['504', 'callisto'], ['505', 'amalthea'], ['506', 'himalia'],
    ['601', 'mimas'], ['602', 'enceladus'], ['603', 'tethys'], ['604', 'dione'], ['605', 'rhea'], ['606', 'titan'], ['607', 'hyperion'], ['608', 'iapetus'],
    ['701', 'ariel'], ['702', 'umbriel'], ['703', 'titania'], ['704', 'oberon'], ['705', 'miranda'], ['801', 'triton'], ['802', 'nereid'], ['808', 'proteus'], ['901', 'charon'],
  ] as const).map(([c, body]) => ({ file: `m${c}`, body, kind: 'moon' as Kind })),
];
