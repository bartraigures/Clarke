// A flyable star system built from one catalogue star: the star, its planets
// (real where known, invented otherwise, see stars.ts systemOf) on Kepler
// rails in the star's own frame, and a station or two to dock at.
//
// Estimation rules (all deterministic):
//  - Luminosity. HYG's `lum` is a VISUAL luminosity (10^(0.4 (4.83 - M_V))),
//    which badly understates red dwarfs. Stars that came from the exoplanet
//    archive carry `teff` and an archive (bolometric) `lum`; those are used as
//    they are. Otherwise a bolometric correction is applied: BC_V from a table
//    against temperature (rounded from Pecaut & Mamajek 2013), and for faint
//    main-sequence stars (M_V > 8) the larger of that and an empirical
//    BC = -1.3 - 0.45 (M_V - 10), fitted to the nearby red dwarfs, because B-V
//    saturates for M dwarfs and says little about their temperature.
//  - Mass. Main sequence: the piecewise mass-luminosity rule
//      L = 0.23 M^2.3 (M < 0.43), M^4 (< 2), 1.4 M^3.5 (< 55), 32000 M,
//    inverted and clamped to 0.08..60 Suns. Giants (luminosity class I-III by
//    describeSpectral): M = (L/100)^(1/3) clamped 0.8..25. White dwarfs
//    (spectral type D and visually fainter than 0.05 Suns): 0.6 Suns.
//    Where the star has real planets with both a and period, Kepler's third law
//    gives the star's mass directly; the median of those is used instead when
//    it lies within a factor of 4 of the photometric estimate.
//  - Radius: Stefan-Boltzmann, R = sqrt(L) (5772 / T)^2 Suns, with T from
//    starTemperature (or a spectral-letter default); white dwarfs clamped to
//    0.008..0.02 Suns.
//  - Planets: Chen & Kipping (2017) mass-radius relation, R = M^0.279
//    (M < 2.04 Earths), R ∝ M^0.589 (to 131.6 Earths), R ∝ M^-0.044 above;
//    a radius above 14.2 Earth radii (the giant branch, which is degenerate)
//    maps to one Jupiter mass.
import type { Elements } from './kepler';
import { AU, DAY, type BodyDef } from './sol';
import { airTopRadius } from './aero';
import { describeSpectral, starLabel, starTemperature, systemOf, temperatureColour, type Catalogue, type Star, type StarPlanet } from './stars';

const GM_SUN = 1.32712440018e20;
const R_SUN = 6.957e8;
const T_SUN = 5772;
const GM_EARTH = 3.986004418e14;
const R_EARTH = 6.371e6;
const EARTH_PER_SUN = GM_SUN / GM_EARTH;
const M_JUP_EARTHS = 317.8;
const D = Math.PI / 180;
const TAU = 2 * Math.PI;
const STATION_COLOR = 0xe4dccb;

/** Sphere of influence exactly as System computes it (0 when it would barely clear the surface). */
/**
 * A station's or parking orbit's radius round `host`, kept above its air
 * (aero.ts: the height where drag stops mattering; the same margin as
 * autopilot.ts parkingRadius) and, if the air reaches that far, no further
 * out than `cap` (half the sphere of influence).
 */
function overAir(host: BodyDef, a: number, cap: number): number {
  const top = airTopRadius(host); // from the centre
  if (!top) return a;
  return Math.min(Math.max(a, top + Math.max(50e3, 0.02 * host.radius) + 100e3), Math.max(a, cap));
}

function soiOf(a: number, mu: number, parentMu: number, radius: number): number {
  const soi = a * Math.pow(mu / parentMu, 0.4);
  return soi > 1.5 * radius ? soi : 0;
}

// ---------------------------------------------------------------- randomness

function hash(...parts: number[]): number {
  let h = 2166136261;
  for (const p of parts) {
    h = Math.imul(h ^ (p | 0), 16777619);
    h ^= h >>> 15;
    h = Math.imul(h, 2246822507);
    h ^= h >>> 13;
  }
  return h >>> 0;
}

/** mulberry32: a small seeded generator, uniform in [0, 1). */
function seeded(...parts: number[]): () => number {
  let s = hash(...parts);
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- the star

const BC_TABLE: [number, number][] = [
  [2500, -5.0], [3000, -3.0], [3300, -2.2], [3600, -1.6], [3850, -1.2], [4100, -0.85], [4400, -0.6],
  [4700, -0.42], [5000, -0.28], [5400, -0.16], [5772, -0.08], [6200, -0.03], [6700, 0], [7300, 0],
  [8000, -0.05], [9000, -0.15], [10000, -0.3], [12000, -0.65], [15000, -1.15], [20000, -1.9],
  [30000, -2.85], [40000, -3.6],
];
const BC_SUN = -0.08;

function bcFromTemperature(T: number): number {
  const t = BC_TABLE;
  if (T <= t[0][0]) return t[0][1];
  for (let k = 1; k < t.length; k++) {
    if (T <= t[k][0]) {
      const f = (T - t[k - 1][0]) / (t[k][0] - t[k - 1][0]);
      return t[k - 1][1] + f * (t[k][1] - t[k - 1][1]);
    }
  }
  return t[t.length - 1][1];
}

const LETTER_T: Record<string, number> = { O: 35000, B: 15000, A: 8500, F: 6500, G: 5600, K: 4400, M: 3200, L: 2000, T: 1200, D: 10000, C: 3000, S: 3200, W: 50000 };

/** Inverse of the piecewise main-sequence mass-luminosity rule. */
export function mainSequenceMass(L: number): number {
  const m =
    L < 0.23 * Math.pow(0.43, 2.3) ? Math.pow(L / 0.23, 1 / 2.3) :
    L < 16 ? Math.pow(L, 0.25) :
    L < 1.4 * Math.pow(55, 3.5) ? Math.pow(L / 1.4, 1 / 3.5) :
    L / 32000;
  return Math.min(60, Math.max(0.08, m));
}

export interface StarEstimate {
  /** Bolometric luminosity, Suns. */
  lum: number;
  /** The catalogue's luminosity (visual, except for archive stars), Suns. */
  visualLum: number;
  /** Surface temperature, K. */
  temp: number;
  /** Mass from luminosity alone, Suns. */
  photometricMass: number;
  /** Mass used, Suns (dynamical where real planets allow). */
  mass: number;
  radius: number;
  kind: 'main' | 'giant' | 'whiteDwarf';
}

/** Physical estimates for a star from its catalogue entry (no planets considered). */
export function estimateStar(star: Star): StarEstimate {
  const Lv = star.lum ?? (star.abs !== null ? Math.pow(10, 0.4 * (4.83 - star.abs)) : 1);
  const type = describeSpectral(star.sp);
  // A lower-case 'd' prefix ("dM5.5e") is the old notation for a dwarf, not a
  // white dwarf, though describeSpectral reads it as one; only 'D' counts here.
  const sp = star.sp.trim();
  const remnant = type.dwarfRemnant && sp[0] === 'D';
  const letter = (remnant ? 'D' : sp.replace(/^[dsg]+/, '')[0] ?? '').toUpperCase();
  const kind: StarEstimate['kind'] = remnant && Lv < 0.05 ? 'whiteDwarf' : type.giant ? 'giant' : 'main';
  let temp = starTemperature(star) ?? LETTER_T[letter] ?? (Lv < 0.01 ? 3100 : 5500);
  temp = Math.min(50000, Math.max(1500, temp));

  let lum: number;
  if (star.teff) {
    lum = Lv; // archive luminosity, already bolometric
  } else {
    let bc = bcFromTemperature(temp);
    const Mv = 4.83 - 2.5 * Math.log10(Math.max(Lv, 1e-9));
    if (kind === 'main' && Mv > 8) bc = Math.max(-5.5, Math.min(bc, -1.3 - 0.45 * (Mv - 10)));
    lum = Lv * Math.pow(10, -0.4 * (bc - BC_SUN));
  }
  lum = Math.max(lum, 1e-6);

  let mass: number;
  let radius = Math.sqrt(lum) * (T_SUN / temp) ** 2;
  if (kind === 'whiteDwarf') {
    mass = 0.6;
    radius = Math.min(0.02, Math.max(0.008, radius));
  } else if (kind === 'giant') {
    mass = Math.min(25, Math.max(0.8, Math.cbrt(lum / 100)));
  } else {
    mass = mainSequenceMass(lum);
  }
  return { lum, visualLum: Lv, temp, photometricMass: mass, mass, radius: radius * R_SUN, kind };
}

function rgbNumber([r, g, b]: [number, number, number]): number {
  return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
}

// ---------------------------------------------------------------- planets

/** Chen & Kipping (2017), Earth radii from Earth masses. */
export function radiusFromMass(m: number): number {
  if (m < 2.04) return Math.pow(m, 0.279);
  if (m < 131.6) return 1.22 * Math.pow(m / 2.04, 0.589);
  return 14.2 * Math.pow(m / 131.6, -0.044);
}

/** Inverse of radiusFromMass on its rising branches; giants get one Jupiter mass. */
export function massFromRadius(r: number): number {
  if (r < 1.22) return Math.pow(r, 1 / 0.279);
  if (r < 14.2) return 2.04 * Math.pow(r / 1.22, 1 / 0.589);
  return M_JUP_EARTHS;
}

const rockyish = (kind: string) => /rocky|super-Earth/.test(kind);
const giantish = (kind: string) => /giant|Neptune/.test(kind);

function planetColour(kind: string, temp: number | null, r: () => number): number {
  const T = temp ?? 200;
  let base: number;
  if (/molten/.test(kind)) base = 0xb5502a;
  else if (rockyish(kind)) base = T > 400 ? 0xa88a6a : T > 320 ? 0xb89a72 : T > 200 ? 0x4a78a8 : T > 110 ? 0x9aa0a6 : 0xd8dde2;
  else if (/sub-Neptune/.test(kind)) base = T > 400 ? 0xb0a080 : 0x7fb3c8;
  else if (/ice giant/.test(kind)) base = T > 400 ? 0x8fa0a8 : 0x6f9fd8;
  else if (/gas giant/.test(kind)) base = T > 1000 ? 0x8a5a3c : T > 400 ? 0xc9905c : T > 200 ? 0xd8c08f : T > 110 ? 0xc9a77c : 0xb8c4d0;
  else base = 0x9a8f86;
  // A slight seeded tint so neighbouring planets of one kind differ.
  const k = 0.9 + 0.2 * r();
  const ch = (s: number) => Math.min(255, Math.round(((base >> s) & 255) * k));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

interface Built {
  def: BodyDef;
  src: StarPlanet;
  massE: number;
  radiusE: number;
}

// ---------------------------------------------------------------- stations

const STATION_WORDS = [
  'Fathom', 'Lantern', 'Halyard', 'Bowline', 'Capstan', 'Mizzen', 'Lodestar', 'Tiller', 'Spindrift',
  'Gannet', 'Petrel', 'Kestrel', 'Cormorant', 'Fortitude', 'Clemency', 'Constancy', 'Forbearance',
  'Steadfast', 'Windward', 'Leeward', 'Sextant', 'Mainstay', 'Bosun', 'Galleon', 'Sounding', 'Fairhaven',
  'Gimbal', 'Starboard', 'Larboard', 'Weatherly', 'Covenant', 'Tidewater',
];
const STATION_PATTERNS = [(w: string) => `Port ${w}`, (w: string) => `${w} Roads`, (w: string) => `${w} Anchorage`, (w: string) => `${w} Haven`];

function stationName(seed: number, n: number, avoid: string[]): string {
  const r = seeded(seed, 7001, n);
  for (;;) {
    const word = STATION_WORDS[Math.floor(r() * STATION_WORDS.length)];
    if (avoid.some((x) => x.includes(word))) continue;
    return STATION_PATTERNS[Math.floor(r() * STATION_PATTERNS.length)](word);
  }
}

/** Smallest SOI, in planet radii, for a planet to take a station (and a parked carrier). */
const MIN_SOI_RADII = 6;

// ---------------------------------------------------------------- builder

/**
 * The star and everything round it as body definitions for System, parents
 * first. Planets are skipped when they cannot be made physical:
 *  - neither a nor period known (or not positive);
 *  - neither mass nor radius known;
 *  - mass over 0.08 Suns or over a fifth of the star's (a stellar companion);
 *  - a < 2 star radii (inside or grazing the star); otherwise e is cut so the
 *    periapsis stays at least 2 star radii out;
 *  - a within 3% of a planet already kept (a duplicate or co-orbital entry).
 * Neighbouring orbits that would cross have both eccentricities scaled down
 * until the inner apoapsis clears the outer periapsis by 2%.
 */
export function buildStarSystem(cat: Catalogue, star: Star): BodyDef[] {
  const est = estimateStar(star);
  const sys = systemOf(cat, star);
  const starId = `s${star.index}`;

  // Dynamical mass from real planets that give both a and period.
  const dyn: number[] = [];
  for (const p of sys.planets) {
    if (!p.real || !(p.a! > 0) || !(p.period! > 0)) continue;
    const a = p.a! * AU, P = p.period! * DAY;
    const planetMu = ((p.mass ?? (p.radius ? massFromRadius(p.radius) : 0)) || 0) * GM_EARTH;
    dyn.push((4 * Math.PI * Math.PI * a * a * a) / (P * P) - planetMu);
  }
  let starMu = est.mass * GM_SUN;
  if (dyn.length) {
    dyn.sort((x, y) => x - y);
    const mid = dyn.length >> 1;
    const median = dyn.length % 2 ? dyn[mid] : (dyn[mid - 1] + dyn[mid]) / 2;
    if (median > starMu / 4 && median < starMu * 4) starMu = median;
  }
  const starMass = starMu / GM_SUN;

  const starDef: BodyDef = {
    id: starId,
    name: starLabel(star),
    kind: 'star',
    mu: starMu,
    radius: est.radius,
    color: rgbNumber(temperatureColour(est.temp)),
    // The heat its ships take from it (heat.ts sunlightAt): its own light, not a main-sequence star's of its mass.
    luminosity: est.lum,
  };

  // Planets, sorted outward.
  const kept: Built[] = [];
  sys.planets.forEach((p, k) => {
    const n = k + 1;
    let massE = p.mass !== null && p.mass > 0 ? p.mass : null;
    let radiusE = p.radius !== null && p.radius > 0 ? p.radius : null;
    if (massE === null && radiusE === null) return;
    if (massE === null) massE = massFromRadius(radiusE!);
    if (radiusE === null) radiusE = radiusFromMass(massE);
    if (massE / EARTH_PER_SUN > 0.08 || massE / EARTH_PER_SUN > 0.2 * starMass) return;
    const mu = massE * GM_EARTH;

    let a: number;
    // systemOf laid invented planets out by temperature using the visual
    // luminosity; keep their temperatures (and so their kinds) under the
    // bolometric one by moving them out by sqrt(L_bol / L_V).
    if (p.a !== null && p.a > 0) a = p.a * AU * (p.real ? 1 : Math.sqrt(est.lum / Math.max(est.visualLum, 1e-9)));
    else if (p.period !== null && p.period > 0) {
      const P = p.period * DAY;
      a = Math.cbrt(((starMu + mu) * P * P) / (4 * Math.PI * Math.PI));
    } else return;
    if (!Number.isFinite(a) || a < 2 * est.radius) return;
    let e = p.e !== null && p.e >= 0 && p.e < 1 ? p.e : 0;
    e = Math.min(e, 0.95, 1 - (2 * est.radius) / a);

    const r = seeded(star.index, n, 101);
    const elements: Elements = {
      a,
      e,
      i: r() * 3 * D,
      lan: r() * TAU,
      argp: r() * TAU,
      M0: r() * TAU,
      epoch: 0,
    };
    const periodS = TAU * Math.sqrt((a * a * a) / (starMu + mu));
    // Tidal locking: within roughly 0.4 AU (M/Msun)^(1/3), after Kasting et al. (1993).
    const locked = a < 0.4 * AU * Math.cbrt(starMass);
    let dayHours: number;
    if (locked) dayHours = periodS / 3600;
    else if (giantish(p.kind) && massE > 5) dayHours = 9 + r() * 9;
    else dayHours = (r() < 0.1 ? -1 : 1) * (12 + r() * 36);
    const def: BodyDef = {
      id: `${starId}-p${n}`,
      name: p.name,
      kind: 'planet',
      parent: starId,
      mu,
      radius: radiusE * R_EARTH,
      color: planetColour(p.kind, p.temp, r),
      elements,
      tilt: locked ? 0 : r() * 30,
      dayHours,
      spin0: r() * 360,
      surface: { kind: p.kind, temp: p.temp },
    };
    kept.push({ def, src: p, massE, radiusE });
  });
  kept.sort((x, y) => x.def.elements!.a - y.def.elements!.a);
  const planets: Built[] = [];
  for (const b of kept) {
    const prev = planets[planets.length - 1];
    if (prev) {
      const ep = prev.def.elements!, en = b.def.elements!;
      if (en.a < ep.a * 1.03) continue;
      const m = 1.02;
      if (ep.a * (1 + ep.e) * m > en.a * (1 - en.e)) {
        const k = (en.a - m * ep.a) / (m * ep.a * ep.e + en.a * en.e);
        ep.e *= k;
        en.e *= k;
      }
    }
    planets.push(b);
  }

  const defs: BodyDef[] = [starDef, ...planets.map((b) => b.def)];

  // Stations.
  const soiRadii = (b: Built) => soiOf(b.def.elements!.a, b.def.mu, starMu, b.def.radius) / b.def.radius;
  const eligible = planets.filter((b) => soiRadii(b) >= MIN_SOI_RADII);
  const temperate = eligible.filter((b) => rockyish(b.src.kind) && /temperate/.test(b.src.kind));
  const rocky = eligible.filter((b) => rockyish(b.src.kind));
  const first =
    temperate.length ? temperate.reduce((x, y) => (Math.abs((y.src.temp ?? 0) - 280) < Math.abs((x.src.temp ?? 0) - 280) ? y : x)) :
    rocky.length ? rocky.reduce((x, y) => (y.radiusE > x.radiusE ? y : x)) :
    eligible[0];
  const names: string[] = [];
  const station = (host: Built | null, n: number): BodyDef => {
    const r = seeded(star.index, 9000 + n);
    const name = stationName(star.index, n, names);
    names.push(name);
    let elements: Elements;
    if (host) {
      const pe = host.def.elements!;
      const a0 = host.def.radius * (1.15 + 0.15 * r());
      const a = overAir(host.def, a0, 0.5 * soiOf(pe.a, host.def.mu, starMu, host.def.radius));
      elements = { a, e: 0.001, i: pe.i, lan: pe.lan, argp: 0, M0: r() * TAU, epoch: 0 };
    } else {
      elements = { a: AU * Math.sqrt(est.lum), e: 0.001, i: 0, lan: 0, argp: 0, M0: r() * TAU, epoch: 0 };
    }
    return {
      id: `${starId}-st${n}`,
      name,
      kind: 'station',
      parent: host ? host.def.id : starId,
      mu: 0,
      radius: Math.round(1000 + 1400 * r()),
      design: r() < 0.5 ? 'drum' : 'spine',
      color: STATION_COLOR,
      elements,
    };
  };
  if (first) {
    defs.push(station(first, 1));
    const others = eligible.filter((b) => b !== first);
    if (others.length) defs.push(station(others.reduce((x, y) => (y.massE > x.massE ? y : x)), 2));
  } else {
    defs.push(station(null, 1));
  }
  return defs;
}

/**
 * Where an arriving interstellar carrier parks: a circular orbit round the
 * planet the first station orbits, at 10 planetary radii but no further out
 * than half that planet's sphere of influence; or, with the first station round
 * the star, at the station's own distance (1 AU sqrt(L)).
 */
export function parkingOrbit(defs: BodyDef[]): { parentId: string; a: number } {
  const star = defs[0];
  const st = defs.find((d) => d.kind === 'station');
  if (!st || st.parent === star.id || !st.parent) {
    return { parentId: star.id, a: st?.elements?.a ?? AU };
  }
  const host = defs.find((d) => d.id === st.parent)!;
  const soi = soiOf(host.elements!.a, host.mu, star.mu, host.radius);
  return { parentId: host.id, a: overAir(host, Math.min(10 * host.radius, 0.5 * soi), 0.5 * soi) };
}
