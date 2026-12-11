// The stars: a real catalogue (HYG, built from Hipparcos, Yale and Gliese) with
// real exoplanets from the NASA Exoplanet Archive attached, and invented planets
// for the stars that have none on record. Directions are unit vectors in the
// game's frame (ecliptic J2000, centred on the Sun); distances are in parsecs.

export const PARSEC = 3.0856775814913673e16; // m
export const LIGHT_YEAR = 9.4607304725808e15; // m
const C = 299792458;

export interface Star {
  index: number;
  /** Traditional name, if it has one ("Sirius"). */
  name: string;
  /** Catalogue designation ("Alpha CMa", "Gliese 551", "HD 7199"). */
  des: string;
  ids: string[];
  /** Constellation it appears in from Earth. */
  con: string;
  dir: [number, number, number];
  /** Distance from the Sun, parsecs; null where it has not been measured. */
  pc: number | null;
  /** Brightness as seen from the Sun (lower is brighter). */
  mag: number;
  abs: number | null;
  /** B-V colour index. */
  ci: number | null;
  sp: string;
  /** Luminosity, Suns. */
  lum: number | null;
  teff?: number | null;
}

export interface StarPlanet {
  name: string;
  /** Orbit radius, AU. */
  a: number | null;
  /** Year length, days. */
  period: number | null;
  /** Earth masses. */
  mass: number | null;
  /** Earth radii. */
  radius: number | null;
  e: number | null;
  /** Equilibrium temperature, K. */
  temp: number | null;
  year?: number | null;
  method?: string;
  kind: string;
  /** True for a planet astronomers have actually found; false for one made up for the game. */
  real: boolean;
}

export interface Catalogue {
  stars: Star[];
  planets: Record<string, { host: string; planets: Omit<StarPlanet, 'kind' | 'real'>[] }>;
}

export async function loadCatalogue(url: string): Promise<Catalogue> {
  const data = (await (await fetch(url)).json()) as Catalogue;
  data.stars.forEach((s, i) => (s.index = i));
  return data;
}

export const starLabel = (s: Star) => s.name || s.des;

/** Surface temperature, K, from the star's colour (Ballesteros' formula). */
export function starTemperature(s: Star): number | null {
  if (s.teff) return s.teff;
  if (s.ci === null) return null;
  return 4600 * (1 / (0.92 * s.ci + 1.7) + 1 / (0.92 * s.ci + 0.62));
}

/** Approximate colour of a black body at temperature T, as linear-ish RGB 0..1. */
export function temperatureColour(T: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, T)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v: number) => Math.min(1, Math.max(0, v / 255));
  return [c(r), c(g), c(b)];
}

const CLASS: Record<string, string> = {
  O: 'blue, extremely hot and massive',
  B: 'blue-white, very hot',
  A: 'white',
  F: 'yellow-white',
  G: 'yellow, like the Sun',
  K: 'orange',
  M: 'red',
  L: 'brown dwarf',
  T: 'brown dwarf',
  W: 'Wolf-Rayet, shedding its outer layers',
  C: 'carbon star, deep red',
  S: 'cool giant rich in zirconium',
  D: 'white dwarf, the burnt-out core of a dead star',
};

/** What kind of star a spectral type such as "K1 IV" or "M5Ve" describes. */
export function describeSpectral(sp: string): { text: string; giant: boolean; dwarfRemnant: boolean } {
  const t = sp.trim();
  if (!t) return { text: 'Type not recorded', giant: false, dwarfRemnant: false };
  const letter = t[0].toUpperCase();
  const dwarfRemnant = letter === 'D';
  const lumClass = /(Ia|Ib|II(?!I)|III|IV|V(?!I)|VI)/.exec(t.slice(1))?.[1] ?? '';
  const size =
    dwarfRemnant ? '' :
    lumClass.startsWith('I') && !lumClass.startsWith('II') && lumClass !== 'IV' ? 'supergiant' :
    lumClass === 'II' ? 'bright giant' :
    lumClass === 'III' ? 'giant' :
    lumClass === 'IV' ? 'subgiant' :
    lumClass === 'VI' ? 'subdwarf' :
    letter === 'M' || letter === 'K' ? 'dwarf' : 'main-sequence star';
  const giant = /giant/.test(size) && size !== 'subgiant';
  const colour = CLASS[letter] ?? 'unusual type';
  return { text: dwarfRemnant ? colour : `${colour} ${size}`.trim(), giant, dwarfRemnant };
}

/**
 * A flip-and-burn trip at constant acceleration, with relativity: how long it
 * takes as measured at home and aboard, and the peak speed as a fraction of c.
 */
export function relativisticTrip(distance: number, accel: number): { home: number; ship: number; peak: number } {
  const x = distance / 2;
  const home = 2 * Math.sqrt((x / C) ** 2 + (2 * x) / accel);
  const ship = ((2 * C) / accel) * Math.acosh(1 + (accel * x) / (C * C));
  const g = 1 + (accel * x) / (C * C);
  return { home, ship, peak: Math.sqrt(1 - 1 / (g * g)) };
}

function classify(radius: number | null, mass: number | null, temp: number | null): string {
  const size =
    radius !== null ? (radius < 1.6 ? 'rocky' : radius < 4 ? 'sub-Neptune' : radius < 7 ? 'ice giant' : 'gas giant') :
    mass !== null ? (mass < 2.5 ? 'rocky' : mass < 10 ? 'super-Earth' : mass < 60 ? 'ice giant' : 'gas giant') :
    'planet';
  const rockyish = size === 'rocky' || size === 'super-Earth';
  const heat =
    temp === null ? '' :
    temp > 1000 ? (rockyish ? 'molten' : 'scorching') :
    temp > 400 ? 'hot' :
    temp > 320 ? 'warm' :
    temp > 200 ? 'temperate' :
    temp > 110 ? 'cold' : 'frozen';
  return `${heat} ${size}`.trim();
}

function rng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** The planets of a star: the real ones if any are known, otherwise an invented but repeatable set. */
export function systemOf(cat: Catalogue, star: Star): { real: boolean; planets: StarPlanet[] } {
  const lum = star.lum ?? (star.abs !== null ? Math.pow(10, 0.4 * (4.83 - star.abs)) : 1);
  const known = cat.planets[String(star.index)];
  if (known) {
    return {
      real: true,
      planets: known.planets.map((p) => {
        const temp = p.temp ?? (p.a ? 255 * Math.pow(lum / (p.a * p.a), 0.25) : null);
        return { ...p, temp, kind: classify(p.radius, p.mass, temp), real: true };
      }),
    };
  }

  const r = rng(star.des + star.index);
  const type = describeSpectral(star.sp);
  const letter = (star.sp.trim()[0] ?? 'K').toUpperCase();
  const [lo, hi] =
    type.dwarfRemnant ? [0, 2] :
    type.giant ? [0, 3] :
    'OB'.includes(letter) ? [0, 3] :
    letter === 'A' ? [1, 5] :
    letter === 'M' ? [1, 6] : [2, 8];
  const count = lo + Math.floor(r() * (hi - lo + 1));
  const starMass = Math.max(0.08, Math.pow(Math.max(lum, 1e-4), 1 / 3.5));
  const frost = 2.7 * Math.sqrt(lum);
  const planets: StarPlanet[] = [];
  // Giants have swallowed anything that was close in.
  let a = (type.giant ? 1.2 + r() * 2 : 0.05 + r() * 0.3) * Math.sqrt(lum);
  for (let k = 0; k < count; k++) {
    const temp = 255 * Math.pow(lum / (a * a), 0.25);
    let radius: number, mass: number;
    if (a > frost) {
      if (r() < 0.6) {
        radius = 6 + r() * 6;
        mass = 40 + r() * r() * 900;
      } else {
        radius = 3.4 + r() * 1.6;
        mass = 10 + r() * 15;
      }
    } else if (r() < 0.25) {
      radius = 1.9 + r() * 1.6;
      mass = 4 + r() * 8;
    } else {
      radius = 0.4 + r() * 1.3;
      mass = Math.pow(radius, 3.6);
    }
    const round = (v: number, d: number) => Number(v.toPrecision(d));
    planets.push({
      name: `${starLabel(star)} ${String.fromCharCode(98 + k)}`,
      a: round(a, 3),
      period: round(365.25 * Math.sqrt((a * a * a) / starMass), 3),
      mass: round(mass, 2),
      radius: round(radius, 2),
      e: round(r() * r() * 0.3, 2),
      temp: Math.round(temp),
      kind: classify(radius, mass, temp),
      real: false,
    });
    a *= 1.4 + r() * 0.9;
  }
  return { real: false, planets };
}
