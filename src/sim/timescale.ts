// The game's clock and the astronomers' time scales, in one place.
//
// The game's time t is seconds since 2000-01-01 12:00:00 UTC, counted as POSIX
// time does (sol.ts J2000_UNIX): every day 86,400 s, so a leap second is not a
// tick of its own. That is the clock the player sees ("UTC" on the screen).
//
// The ephemerides (the planets' elements, the Moon's theory, the IAU rotation
// models) run on Terrestrial Time (TT; TDB differs from it by under 2 ms, left
// out), whose epoch J2000.0 is 2000-01-01 12:00:00 TT = 11:58:55.816 UTC. TT
// runs ahead of UTC by 32.184 s plus the leap seconds so far (TAI - UTC):
// 64.184 s in 2000, 69.184 s since 2017. Before 1972 (no leap seconds yet)
// the difference TT - UT from the Espenak-Meeus polynomials is used (UTC was
// kept within 0.1 s of UT then).
//
// The Earth's turning follows UT1, which stays within 0.9 s of UTC (IERS); the
// game takes UT1 = UTC (at most 0.0038 deg of Earth's turn, 420 m at the
// equator).
//
// After the last leap second in the table nothing new is assumed (none was
// announced to the end of 2026; the CGPM decided in 2022 to let UTC and UT1
// drift further apart by 2035).

/** TAI - UTC, s, from each date (game seconds since J2000 UTC). Checked 2026-12-14 against IERS Leap_Second.dat (Bulletin C 72, July 2026: no new leap second; file valid to 2027-06-28). */
const LEAPS: [number, number][] = [
  [1972, 1, 10], [1972, 7, 11], [1973, 1, 12], [1974, 1, 13], [1975, 1, 14], [1976, 1, 15], [1977, 1, 16],
  [1978, 1, 17], [1979, 1, 18], [1980, 1, 19], [1981, 7, 20], [1982, 7, 21], [1983, 7, 22], [1985, 7, 23],
  [1988, 1, 24], [1990, 1, 25], [1991, 1, 26], [1992, 7, 27], [1993, 7, 28], [1994, 7, 29], [1996, 1, 30],
  [1997, 7, 31], [1999, 1, 32], [2006, 1, 33], [2009, 1, 34], [2012, 7, 35], [2015, 7, 36], [2017, 1, 37],
].map(([y, m, s]) => [Date.UTC(y, m - 1, 1) / 1000 - 946728000, s] as [number, number]);

const T1972 = LEAPS[0][0];

/** TT - UT before 1972, s (Espenak and Meeus polynomials, as in NASA's eclipse pages). */
function deltaTOld(t: number): number {
  const y = 2000 + t / (365.25 * 86400);
  if (y >= 1961) { const u = y - 1975; return 45.45 + 1.067 * u - (u * u) / 260 - (u * u * u) / 718; }
  if (y >= 1941) { const u = y - 1950; return 29.07 + 0.407 * u - (u * u) / 233 + (u * u * u) / 2547; }
  if (y >= 1920) { const u = y - 1920; return 21.2 + 0.84493 * u - 0.0761 * u * u + 0.0020936 * u * u * u; }
  const u = (y - 1820) / 100;
  return -20 + 32 * u * u;
}

/** TT - UTC at game time t, s. */
export function ttMinusUtc(t: number): number {
  if (t < T1972) return deltaTOld(t);
  let s = 10;
  for (const [at, n] of LEAPS) { if (t >= at) s = n; else break; }
  return s + 32.184;
}

/** Seconds of TT since J2000.0 (TT) at game time t. What the ephemerides take. */
export const ttSeconds = (t: number): number => t + ttMinusUtc(t);

/** Days of TT since J2000.0. */
export const ttDays = (t: number): number => ttSeconds(t) / 86400;

/** Julian centuries of TT since J2000.0. */
export const ttCenturies = (t: number): number => ttSeconds(t) / 3155760000;

/** Days of UT1 (taken as UTC) since JD 2451545.0 UT1, for the Earth's turning. */
export const ut1Days = (t: number): number => t / 86400;

/** Game time of a Julian date in TT (the inverse of ttSeconds). */
export function gameTimeOfTT(jd: number): number {
  const s = (jd - 2451545.0) * 86400;
  let t = s - 69.184;
  for (let k = 0; k < 3; k++) t = s - ttMinusUtc(t);
  return t;
}

/** Julian date (UTC) of a game time. */
export const julianDateUtc = (t: number): number => 2451545.0 + t / 86400;

/** Game time from a calendar date and time in UTC. */
export const utc = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number =>
  Date.UTC(y, mo - 1, d, h, mi, 0) / 1000 + s - 946728000;
