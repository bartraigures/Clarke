// The Sol system. Frame: heliocentric ecliptic J2000, +z = ecliptic north.
// Time is seconds since J2000 (2000-01-01 12:00 UTC).
//
// Planet elements: JPL "approximate positions of the planets", J2000 values,
// held fixed (no secular drift). Moons use mean sizes and shapes of orbit and
// circle in their planet's equatorial plane (as drawn, tilted about the x
// axis), except the Moon, which has its real plane. Where a moon is along its
// orbit at any date is NOT real, again except for the Moon.
import type { Elements, Vec3 } from './kepler';
import { MINOR } from './minor';
import { COMETS } from './comets';

export const AU = 1.495978707e11;
export const DAY = 86400;
export const J2000_UNIX = 946728000;

/**
 * visitor: something passing through on an unbound (hyperbolic) orbit, such as Rama (src/sim/rama.ts).
 * comet: one of the real comets (src/sim/comets.ts), moved along JPL's integrated path, not fixed elements.
 */
export type BodyKind = 'star' | 'planet' | 'dwarf' | 'asteroid' | 'comet' | 'moon' | 'station' | 'ship' | 'visitor';

export interface BodyDef {
  id: string;
  name: string;
  kind: BodyKind;
  parent?: string;
  /** GM, m^3/s^2 */
  mu: number;
  /** Mean radius, m */
  radius: number;
  color: number;
  elements?: Elements;
  /**
   * The orbit it had before anything moved it (a rock pushed by a grappled
   * ship, src/sim/grapple.ts moveRock); absent for a body on its own orbit.
   */
  elements0?: Elements;
  rings?: { inner: number; outer: number; color: number };
  /** For a station: which of the station designs it is built to. Default 'drum'. */
  design?: 'drum' | 'spine' | 'truss' | 'needle';
  /** Tilt of the spin axis from the ecliptic pole, degrees. */
  tilt?: number;
  /** Sidereal day, hours; negative spins backwards. Moons without one keep the same face to their parent. */
  dayHours?: number;
  /** Which way longitude 0 faced at J2000, degrees. */
  spin0?: number;
  /**
   * What its rock is, for mining (src/sim/mining.ts): C carbon-rich, S stony,
   * M metal, V basaltic (Vesta's kind; mined as stony ore). Left out, mining.ts
   * rockOf gives a default from what the body is.
   */
  rock?: 'C' | 'S' | 'M' | 'V';
  /** A body that spins about a fixed direction in space (a visitor): that direction, a unit vector in system axes. */
  spinAxis?: Vec3;
  /** For a catalogue planet: its kind words (stars.ts classify) and equilibrium temperature, K, for painting its surface. */
  surface?: { kind: string; temp: number | null };
}

const D = Math.PI / 180;

/** From JPL-style a (AU), e, I, mean longitude L, longitude of perihelion, node (deg). */
function planet(aAU: number, e: number, I: number, L: number, peri: number, node: number): Elements {
  return { a: aAU * AU, e, i: I * D, lan: node * D, argp: (peri - node) * D, M0: (L - peri) * D, epoch: 0 };
}

/** Moon with a in km, mean anomaly at J2000 in deg. */
function moon(aKm: number, e: number, I: number, M0: number, argp = 0, node = 0): Elements {
  return { a: aKm * 1e3, e, i: I * D, lan: node * D, argp: argp * D, M0: M0 * D, epoch: 0 };
}

/**
 * A moon circling in its planet's equatorial plane. tilt is the planet's axial
 * tilt (deg), plus any inclination of the moon's own; a in km; M0 in deg.
 */
function sat(tilt: number, aKm: number, e: number, M0: number): Elements {
  return { a: aKm * 1e3, e, i: tilt * D, lan: 0, argp: 0, M0: M0 * D, epoch: 0 };
}

const km = 1e3;
const MARS = 25.19, JUP = 3.13, SAT = 26.73, URA = 97.77, NEP = 28.32, PLU = 122.53;

export const SOL: BodyDef[] = [
  { tilt: 7.25, dayHours: 609.12, spin0: 0, id: 'sun', name: 'Sun', kind: 'star', mu: 1.32712440018e20, radius: 6.957e8, color: 0xfff2d0 },

  { tilt: 0.03, dayHours: 1407.6, spin0: 0, id: 'mercury', rock: 'S', name: 'Mercury', kind: 'planet', parent: 'sun', mu: 2.2032e13, radius: 2.4397e6, color: 0x9a8f86,
    elements: planet(0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593) },
  { tilt: 2.64, dayHours: -5832.5, spin0: 0, id: 'venus', rock: 'S', name: 'Venus', kind: 'planet', parent: 'sun', mu: 3.24859e14, radius: 6.0518e6, color: 0xe3c98f,
    elements: planet(0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255) },
  { tilt: 23.44, dayHours: 23.9345, spin0: 280.46, id: 'earth', name: 'Earth', kind: 'planet', parent: 'sun', mu: 3.986004418e14, radius: 6.371e6, color: 0x3d6fb8,
    elements: planet(1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0) },
  { tilt: 25.19, dayHours: 24.6229, spin0: 176.6, id: 'mars', rock: 'S', name: 'Mars', kind: 'planet', parent: 'sun', mu: 4.282837e13, radius: 3.3895e6, color: 0xc1552f,
    elements: planet(1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891) },
  { tilt: 3.13, dayHours: 9.925, spin0: 0, id: 'jupiter', name: 'Jupiter', kind: 'planet', parent: 'sun', mu: 1.26686534e17, radius: 6.9911e7, color: 0xc9a77c,
    elements: planet(5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909) },
  { tilt: 26.73, dayHours: 10.656, spin0: 0, id: 'saturn', name: 'Saturn', kind: 'planet', parent: 'sun', mu: 3.7931187e16, radius: 5.8232e7, color: 0xdcc793,
    elements: planet(9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448),
    rings: { inner: 7.45e7, outer: 1.4022e8, color: 0xbfae86 } },
  { tilt: 97.77, dayHours: 17.24, spin0: 0, id: 'uranus', name: 'Uranus', kind: 'planet', parent: 'sun', mu: 5.793939e15, radius: 2.5362e7, color: 0x9fd6dc,
    elements: planet(19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503) },
  { tilt: 28.32, dayHours: 16.11, spin0: 0, id: 'neptune', name: 'Neptune', kind: 'planet', parent: 'sun', mu: 6.836529e15, radius: 2.4622e7, color: 0x4a6fd8,
    elements: planet(30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574) },

  { id: 'moon', rock: 'S', name: 'Moon', kind: 'moon', parent: 'earth', mu: 4.9048695e12, radius: 1.7374e6, color: 0xa9a7a2,
    elements: moon(384400, 0.0549, 5.145, 134.96, 318.15, 125.08) },
  { id: 'phobos', rock: 'C', name: 'Phobos', kind: 'moon', parent: 'mars', mu: 7.087e5, radius: 11.27 * km, color: 0x8a7d72, elements: sat(MARS, 9376, 0.0151, 200) },
  { id: 'deimos', rock: 'C', name: 'Deimos', kind: 'moon', parent: 'mars', mu: 9.62e4, radius: 6.2 * km, color: 0x9a8f82, elements: sat(MARS, 23463, 0.0003, 320) },

  { id: 'amalthea', name: 'Amalthea', kind: 'moon', parent: 'jupiter', mu: 1.38e8, radius: 83.5 * km, color: 0xa8553a, elements: sat(JUP, 181400, 0.003, 130) },
  { id: 'io', rock: 'S', name: 'Io', kind: 'moon', parent: 'jupiter', mu: 5.9599e12, radius: 1.8216e6, color: 0xe0cf6a, elements: sat(JUP, 421800, 0.0041, 0) },
  { id: 'europa', name: 'Europa', kind: 'moon', parent: 'jupiter', mu: 3.2027e12, radius: 1.5608e6, color: 0xcdbfa4, elements: sat(JUP, 671100, 0.009, 90) },
  { id: 'ganymede', name: 'Ganymede', kind: 'moon', parent: 'jupiter', mu: 9.8878e12, radius: 2.6341e6, color: 0x9c8f80, elements: sat(JUP, 1070400, 0.0013, 180) },
  { id: 'callisto', name: 'Callisto', kind: 'moon', parent: 'jupiter', mu: 7.1793e12, radius: 2.4103e6, color: 0x6e645a, elements: sat(JUP, 1882700, 0.0074, 270) },
  { id: 'himalia', name: 'Himalia', kind: 'moon', parent: 'jupiter', mu: 2.8e8, radius: 70 * km, color: 0x8c8780, elements: sat(28, 11461000, 0.16, 40) },

  { id: 'mimas', name: 'Mimas', kind: 'moon', parent: 'saturn', mu: 2.5026e9, radius: 198.2 * km, color: 0xc8c8c8, elements: sat(SAT, 185539, 0.0196, 20) },
  { id: 'enceladus', name: 'Enceladus', kind: 'moon', parent: 'saturn', mu: 7.2103e9, radius: 252.1 * km, color: 0xf2f4f6, elements: sat(SAT, 238042, 0.0047, 110) },
  { id: 'tethys', name: 'Tethys', kind: 'moon', parent: 'saturn', mu: 4.1209e10, radius: 531.1 * km, color: 0xdcdcda, elements: sat(SAT, 294672, 0.0001, 200) },
  { id: 'dione', name: 'Dione', kind: 'moon', parent: 'saturn', mu: 7.3111e10, radius: 561.4 * km, color: 0xd0d0cc, elements: sat(SAT, 377415, 0.0022, 290) },
  { id: 'rhea', name: 'Rhea', kind: 'moon', parent: 'saturn', mu: 1.5394e11, radius: 763.8 * km, color: 0xc6c4be, elements: sat(SAT, 527068, 0.001, 60) },
  { id: 'titan', name: 'Titan', kind: 'moon', parent: 'saturn', mu: 8.9781e12, radius: 2.5747e6, color: 0xd9a54a, elements: sat(SAT, 1221870, 0.0288, 0) },
  { id: 'hyperion', name: 'Hyperion', kind: 'moon', parent: 'saturn', mu: 3.7e8, radius: 135 * km, color: 0xb0a48c, elements: sat(SAT, 1481009, 0.123, 150) },
  { id: 'iapetus', name: 'Iapetus', kind: 'moon', parent: 'saturn', mu: 1.205e11, radius: 734.5 * km, color: 0x8a7a66, elements: sat(SAT - 15.5, 3560820, 0.0283, 240) },

  { id: 'miranda', name: 'Miranda', kind: 'moon', parent: 'uranus', mu: 4.3e9, radius: 235.8 * km, color: 0xb8b8b8, elements: sat(URA, 129900, 0.0013, 30) },
  { id: 'ariel', name: 'Ariel', kind: 'moon', parent: 'uranus', mu: 8.35e10, radius: 578.9 * km, color: 0xc4c2be, elements: sat(URA, 190900, 0.0012, 120) },
  { id: 'umbriel', name: 'Umbriel', kind: 'moon', parent: 'uranus', mu: 8.51e10, radius: 584.7 * km, color: 0x7c7a78, elements: sat(URA, 266000, 0.0039, 210) },
  { id: 'titania', name: 'Titania', kind: 'moon', parent: 'uranus', mu: 2.269e11, radius: 788.4 * km, color: 0xb0aaa2, elements: sat(URA, 436300, 0.0011, 300) },
  { id: 'oberon', name: 'Oberon', kind: 'moon', parent: 'uranus', mu: 2.053e11, radius: 761.4 * km, color: 0x9c948c, elements: sat(URA, 583500, 0.0014, 75) },

  { id: 'proteus', name: 'Proteus', kind: 'moon', parent: 'neptune', mu: 2.9e9, radius: 210 * km, color: 0x8a8a8a, elements: sat(NEP, 117647, 0.0005, 160) },
  // Triton goes round backwards.
  { id: 'triton', name: 'Triton', kind: 'moon', parent: 'neptune', mu: 1.4276e12, radius: 1353.4 * km, color: 0xd6c8c0, elements: sat(NEP + 157, 354759, 0.00002, 250) },
  { id: 'nereid', name: 'Nereid', kind: 'moon', parent: 'neptune', mu: 2.06e9, radius: 170 * km, color: 0x9a9a9a, elements: sat(NEP + 7, 5513800, 0.7507, 340) },

  ...MINOR,
  ...COMETS,
  { id: 'charon', name: 'Charon', kind: 'moon', parent: 'pluto', mu: 1.058e11, radius: 606 * km, color: 0x9a938c, elements: sat(PLU, 19591, 0.0002, 0) },

  // Stations: no gravity of their own, just somewhere to go.
  // High Dock shares the Moon's orbital plane, as does the ship's starting orbit.
  { id: 'highdock', name: 'High Dock', kind: 'station', parent: 'earth', mu: 0, radius: 2400, color: 0xe4dccb,
    elements: moon(7571, 0.001, 5.145, 40, 0, 125.08) },
  { id: 'tranquil', name: 'Port Tranquil', kind: 'station', parent: 'moon', mu: 0, radius: 1500, color: 0xe4dccb,
    elements: moon(2037.4, 0.001, 0, 0) },
  { id: 'marsroads', name: 'Mars Roads', kind: 'station', parent: 'mars', mu: 0, radius: 1100, design: 'spine', color: 0xe4dccb,
    elements: moon(3889.5, 0.001, 0, 0) },
  // Interstellar carriers, parked well out from Earth between crossings.
  { id: 'meridian', name: 'Indiaman Meridian', kind: 'station', parent: 'earth', mu: 0, radius: 600, design: 'truss', color: 0xc8ccd0,
    elements: moon(60000, 0.001, 5.145, 150, 0, 125.08) },
  { id: 'halcyon', name: 'Indiaman Halcyon', kind: 'station', parent: 'earth', mu: 0, radius: 150, design: 'needle', color: 0xc8ccd0,
    elements: moon(90000, 0.001, 5.145, 260, 0, 125.08) },
];
