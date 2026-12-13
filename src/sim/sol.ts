// The Sol system. Frame: heliocentric ecliptic J2000 (mean ecliptic and
// equinox of J2000), +z = ecliptic north. Time is seconds since 2000-01-01
// 12:00 UTC, the clock the player sees; the ephemerides take TT from it
// (timescale.ts).
//
// Where things are on a date (src/sim/ephemeris.ts):
//   planets   JPL approximate elements with their rates per century;
//   Earth     the Earth-Moon barycentre's, less the Moon's share;
//   Moon      ELP-2000/82 as truncated by Meeus (lunar.ts);
//   Io, Europa, Ganymede, Callisto: Lieske's E5 theory (Meeus ch. 44);
//   other moons: mean elements at J2000 about their Laplace planes (JPL/SSD
//             planetary satellite mean elements), nodes and periapses turning
//             at the planet's J2 rate. Each is marked with how far it could be
//             checked (MOONS below). Himalia, Hyperion, Iapetus and Nereid keep
//             rough placeholder orbits: not real phases (see there).
// Which way they face (src/sim/orient.ts): the Earth from its rotation angle,
// precession and nutation; the Sun, planets, Moon, Ceres, Vesta and Pluto
// from the IAU WGCCRE models (`rotation`); moons with no model keep longitude
// 0 towards their planet. `tilt`, `node`, `dayHours` and `spin0` are kept
// equal to the models at J2000 (the pole's slow drift aside), for the code
// that wants a fixed pole (rings, spheroids, floating stations).
import type { Elements, Vec3 } from './kepler';
import { MINOR } from './minor';
import { COMETS } from './comets';
import { EARTH_EPH, JPL_TABLE1, MOON_EPH, ephElements, galileanEph, jplPlanet, satEph, satKepler, type SatMean } from './ephemeris';
import type { Rotation } from './orient';
import { IAU, iauFields } from './iau';
export { IAU, iauFields };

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
  /** Mean radius, m. For an oblate body with `polar` set: the equatorial radius. */
  radius: number;
  /** Polar radius, m, for an oblate body (Saturn); absent for a sphere. */
  polar?: number;
  color: number;
  elements?: Elements;
  /**
   * The orbit it had before anything moved it (a rock pushed by a grappled
   * ship, src/sim/grapple.ts moveRock); absent for a body on its own orbit.
   */
  elements0?: Elements;
  /**
   * The parent it had before a push carried it into another's sphere of
   * influence (grapple.ts rehomeRock: a boulder pushed into Mars orbit, say);
   * absent while it is still round its first parent.
   */
  parent0?: string;
  /**
   * A loose boulder's working frame (src/sim/boulderfield.ts): the radius, m,
   * of the frame a ship is counted in round it, in place of its Laplace sphere
   * (metres, for a rock of a thousand tonnes). Entered only on request (the
   * grapple's pilot), never by a ship passing by: ship.ts findEvent and rehome
   * leave such bodies out.
   */
  frame?: number;
  /** Ring system: its extent, m. The profile is public/data/rings_<id>.json; photometry and shadows in src/sim/rings.ts. */
  rings?: { inner: number; outer: number };
  /** For a station: which of the station designs it is built to. Default 'drum'. 'aerostat': a floating station (src/sim/aerostat.ts; `float` holds its figures). */
  design?: 'drum' | 'spine' | 'truss' | 'needle' | 'aerostat';
  /**
   * A floating station (design 'aerostat', src/sim/aerostat.ts): it rides
   * its parent's air, not Kepler rails, so it has no `elements` and is not a
   * System body. lat, lon: where it floats (body-fixed degrees; lon at J2000,
   * advancing with the wind); tonnes: everything it weighs (structure,
   * envelope skins, frame, lines, decks, stores), not the lifting gas;
   * envelopes: `count` spheres of `radius` m, their centres on a ring of
   * radius `ring` m round the station's axis, tied by a truss ring through
   * their centres. Where it floats follows from those and the air.
   * stack: the hanging decks, all the same width: `levels` round decks
   * `thick` m thick, the top one `drop` m below the envelopes' centres,
   * strung on `lines` vertical lines round their rims (bridled up to the
   * truss ring), four landing spots on each. Their spacing, width and spots
   * are not given: they are sized from the landers that may use them
   * (sim/aerostat.ts stackFit): `headroom` times the tallest lander's height
   * and the widest's width at least, and her own size plus the `margins`
   * (m: the autopilot's vertical and lateral errors, the deck's sway, and
   * clear air over her top); the decks at least `minRadius` m. approach: how a
   * lander comes in from the side (sim/aerostat.ts): beside the stack `out`
   * m beyond the decks' rim, sliding in `hover` m (her feet) over her deck,
   * the airbrake ending `above` m over the top deck. keepOut: margins round
   * the envelopes and the lines, m, that the autopilots keep out of.
   */
  float?: {
    lat: number;
    lon: number;
    tonnes: number;
    envelopes: { count: number; radius: number; ring: number };
    stack: { drop: number; levels: number; thick: number; lines: number; headroom: number; minRadius: number; margins: { vertical: number; lateral: number; sway: number; top: number } };
    approach: { out: number; hover: number; above: number };
    keepOut: { envelope: number; tether: number };
    blurb: string;
    /**
     * Who may land (sim/aerostat.ts deckRefusal): ships built for 'thick' air
     * (the default: Venus, Titan) or for a giant's 'deep' air (tenders).
     */
    rating?: 'thick' | 'deep';
    /**
     * Envelopes in clusters (nodes) on a ring instead of one ring of them
     * (docs/jupiter.md 3): `count` nodes, their centres `ring` m from the
     * middle, the envelopes shared out among them (one in the middle of each
     * and the rest round it). Between neighbours a span (a truss boom at
     * `spanDrop` m under the envelopes' centres) with the habitat street hung
     * `streetDrop` m under it. The landing deck stack hangs in the open middle,
     * bridled out to the nodes.
     */
    nodes?: { count: number; ring: number; spanDrop: number; streetDrop: number };
  };
  /** Tilt of the spin axis from the ecliptic pole, degrees. */
  tilt?: number;
  /**
   * Ecliptic longitude of the ascending node of the body's equator on the
   * ecliptic, degrees. Default 0: the axis is tilted about the system x axis,
   * the pole leaning towards -y. Body axes are Rz(node) Rx(tilt) Rz(spin).
   */
  node?: number;
  /**
   * Rotation model (src/sim/orient.ts): 'earth' for the Earth's rotation angle
   * with precession and nutation, or IAU pole and prime-meridian elements.
   * When set it decides which way the body faces; tilt, node, dayHours and
   * spin0 are then its values at J2000, for code that wants a fixed pole.
   */
  rotation?: Rotation;
  /**
   * A frame that turns ahead of the body by this much, rad/s of game time,
   * about its pole (a floating station's deck frame: sim/aerostat.ts
   * deckBody). Absent on real bodies.
   */
  extraTurn?: number;
  /** Sidereal day, hours; negative spins backwards. Moons without one keep the same face to their parent. */
  dayHours?: number;
  /** Which way longitude 0 faced at J2000, degrees. */
  spin0?: number;
  /**
   * What its rock is, for mining (src/sim/mining.ts): C carbon-rich, S stony,
   * M metal, V basaltic (Vesta's kind; mined as stony ore), I water ice (ring pieces). Left out, mining.ts
   * rockOf gives a default from what the body is.
   */
  rock?: 'C' | 'S' | 'M' | 'V' | 'I';
  /**
   * For a small body of loose ice (rock 'I'): which aggregate shape it has
   * (sim/iceshape.ts; a ring piece keeps the shape the field drew it with).
   * Left out, one is picked from the id.
   */
  lump?: number;
  /** A body that spins about a fixed direction in space (a visitor): that direction, a unit vector in system axes. */
  spinAxis?: Vec3;
  /** For a catalogue planet: its kind words (stars.ts classify) and equilibrium temperature, K, for painting its surface. */
  surface?: { kind: string; temp: number | null };
  /**
   * For a star: its bolometric luminosity, Suns (a generated system's, from
   * the catalogue: starsystem.ts estimateStar). Absent: from its mass on the
   * main sequence (heat.ts starLuminosity), which is far too bright for a
   * white dwarf.
   */
  luminosity?: number;
  /**
   * An ocean under an ice shell (docs/oceans.md 2; src/sim/ocean.ts). Sol's
   * moons carry published values, as data points; every other body gets
   * ocean.ts oceanOf's generic rule.
   */
  ocean?: OceanRecord;
}

/** An ocean under ice (docs/oceans.md 2.1). Depths and thicknesses in m. */
export interface OceanRecord {
  /** Ice shell thickness, mean, m. */
  shell: number;
  /** Thinnest place (Enceladus's south pole), m, and where it is (degrees; radius m of arc over which it is thinnest, easing to the mean over as far again). */
  shellMin?: number;
  thinAt?: { lat: number; lon: number; radius: number };
  /** Liquid depth under the mean shell, m (the floor is at one radius everywhere: deeper water under a thin spot). */
  depth: number;
  /** Silicate floor, or high-pressure ice (III, V, VI). */
  floor: 'rock' | 'ice';
  /** Salinity, g/kg. */
  salinity: number;
  /** Density at 1 bar, kg/m^3, where salt alone does not give it (Titan's dense brine). */
  rho?: number;
  /** Temperature at the ice-water boundary, K. */
  Tb: number;
  /** Light attenuation length, m (unknown everywhere: a game choice). */
  clarity: number;
  /** How active the floor is, 0..1 (rock floors only). */
  vents: number;
  confidence: 'measured' | 'likely' | 'possible';
  /** Made by the generic rule (ocean.ts oceanOf), not published. */
  rule?: boolean;
}

const D = Math.PI / 180;

/** A station's orbit (or a rough moon's) with a in km, mean anomaly at J2000 in deg. */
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

/**
 * A pole given as J2000 equatorial right ascension and declination (degrees,
 * as in the IAU reports) to the game's ecliptic `tilt` and `node` (degrees),
 * and the pole as a unit vector in ecliptic J2000 axes.
 */
export function poleFromRaDec(raDeg: number, decDeg: number): { tilt: number; node: number; pole: Vec3 } {
  const eps = 23.4392911 * D; // obliquity of the ecliptic at J2000 (IAU 1980; the frame the planets' elements use)
  const a = raDeg * D, d = decDeg * D;
  const x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d);
  // Equatorial to ecliptic: a turn of -eps about x.
  const pole = { x, y: Math.cos(eps) * y + Math.sin(eps) * z, z: -Math.sin(eps) * y + Math.cos(eps) * z };
  // Rz(node) Rx(tilt) z = (sin node sin tilt, -cos node sin tilt, cos tilt).
  const tilt = Math.acos(pole.z) / D;
  const node = Math.atan2(pole.x, -pole.y) / D;
  return { tilt, node: (node + 360) % 360, pole };
}

/**
 * Saturn's pole, IAU (Archinal et al. 2018): right ascension 40.589 deg,
 * declination 83.537 deg at J2000. Its drift (-0.036 and -0.004 deg a
 * century) is in Saturn's rotation model (IAU.saturn) but not in this fixed
 * pole, which the rings and the spheroid use: they part by 0.01 deg by 2030.
 * About 28.05 deg from the ecliptic pole (26.73 deg from the pole of Saturn's
 * own orbit).
 */
export const SATURN_POLE = poleFromRaDec(40.589, 83.537);
/** Saturn's 1-bar radii, m: equatorial 60,268 km, polar 54,364 km (flattening 0.098). */
export const SATURN_RADII = { equatorial: 6.0268e7, polar: 5.4364e7 };

/** A moon in its planet's equatorial plane for a planet with a real pole: tilt and node as the planet's (deg). */
function satPole(tilt: number, node: number, aKm: number, e: number, M0: number): Elements {
  return { ...sat(tilt, aKm, e, M0), lan: node * D };
}

const km = 1e3;

const JUP_POLE = poleFromRaDec(268.056595, 64.495303);
const MARS_POLE: [number, number] = [317.68143, 52.8865], JUP_P: [number, number] = [268.056595, 64.495303], SAT_P: [number, number] = [40.589, 83.537];
const NEP_P: [number, number] = [299.36, 43.46], PLU_P: [number, number] = [132.993, -6.163];
/** Uranus's moons go round with its spin: the pole their orbits are counted about is the one opposite the IAU north pole (257.311, -15.175). */
const URA_P: [number, number] = [77.311, 15.175];
/** J2 and its reference radius, m: Mars (MGS), Jupiter (Juno), Saturn (Cassini), Uranus and Neptune (Voyager; Jacobson). CHECK. */
const J2 = {
  mars: [1.96045e-3, 3.3962e6] as [number, number], jupiter: [1.46965e-2, 7.1492e7] as [number, number], saturn: [1.62907e-2, 6.033e7] as [number, number],
  uranus: [3.51068e-3, 2.5559e7] as [number, number], neptune: [3.4084e-3, 2.5225e7] as [number, number],
};

/**
 * Moons' mean elements at J2000 (TDB) about their Laplace planes, as JPL/SSD
 * tabulates them ("Planetary Satellite Mean Elements",
 * https://ssd.jpl.nasa.gov/sats/elem/): a km, e, argument of periapsis w,
 * mean anomaly M, inclination i, node (deg; node counted from the Laplace
 * plane's ascending node on the ICRF equator), n deg/day (of the mean
 * longitude). These were written down from memory: CHECK every row against
 * the table. How far each could be checked here (mean longitude node + w + M
 * against the IAU prime meridian, which for these moons points at the planet
 * on average): agree within a few degrees for Tethys (0.5), Dione (0.6),
 * Charon (1.4), Rhea (2.7), Enceladus (4), Titan (5), Deimos (9); disagree
 * for Phobos, Amalthea, Mimas (whose real 71-year libration of 44 deg is not
 * modelled), Proteus; not checkable for the Uranian moons (pole convention)
 * and Triton. The Galilean moons (E5 theory) agree with their table rows to
 * 0.3 deg or better, which supports the table as recalled.
 */
const sm = (a: number, e: number, w: number, M: number, i: number, node: number, n: number, pole: [number, number], j2?: [number, number]): SatMean =>
  ({ a, e, w, M, i, node, n, pole, j2 });
export const MOONS: Record<string, SatMean> = {
  phobos: sm(9376, 0.0151, 150.057, 91.059, 1.075, 207.784, 1128.8447569, MARS_POLE, J2.mars),
  deimos: sm(23458, 0.0002, 260.729, 325.329, 1.788, 24.525, 285.161879, MARS_POLE, J2.mars),
  amalthea: sm(181366, 0.0032, 155.873, 185.194, 0.38, 108.946, 722.631456, JUP_P, J2.jupiter),
  mimas: sm(185539, 0.0196, 332.499, 14.848, 1.574, 173.027, 381.9944948, SAT_P, J2.saturn),
  enceladus: sm(238042, 0.0047, 0.076, 199.686, 0.003, 342.507, 262.7318978, SAT_P, J2.saturn),
  tethys: sm(294672, 0.0001, 45.202, 243.367, 1.091, 259.842, 190.6979109, SAT_P, J2.saturn),
  dione: sm(377415, 0.0022, 284.315, 322.232, 0.028, 290.415, 131.5349307, SAT_P, J2.saturn),
  rhea: sm(527068, 0.0002, 241.619, 179.781, 0.333, 351.042, 79.6900459, SAT_P, J2.saturn),
  // Titan's Laplace plane leans about 0.6 deg from Saturn's equator (towards its orbit); taken as the equator here.
  titan: sm(1221865, 0.0288, 180.532, 163.31, 0.306, 28.06, 22.5769756, SAT_P, J2.saturn),
  miranda: sm(129846, 0.0013, 68.312, 311.33, 4.338, 326.438, 254.6906576, URA_P, J2.uranus),
  ariel: sm(190929, 0.0012, 115.349, 39.481, 0.041, 22.394, 142.8356579, URA_P, J2.uranus),
  umbriel: sm(265986, 0.0039, 84.709, 12.469, 0.128, 33.485, 86.8688879, URA_P, J2.uranus),
  titania: sm(436298, 0.0011, 284.4, 24.614, 0.079, 99.771, 41.3514246, URA_P, J2.uranus),
  oberon: sm(583511, 0.0014, 104.4, 283.088, 0.068, 279.771, 26.7394888, URA_P, J2.uranus),
  proteus: sm(117647, 0.0005, 301.706, 117.05, 0.075, 315.766, 320.7654175, NEP_P, J2.neptune),
  // Triton goes round backwards (inclination over 90 deg).
  triton: sm(354759, 0.00002, 0, 264.775, 156.865, 177.608, 61.2572637, NEP_P, J2.neptune),
  charon: sm(19591, 0.0002, 146.106, 131.07, 0.08, 26.928, 56.362521, PLU_P),
};

/** Mass of the moon and its planet together (the mu its orbit is reckoned with), as System gives orbitMu. */
/** A moon's elements: on its ephemeris if it can be orbited, else a plain ellipse (ephemeris.ts satKepler says why); the same rule as system.ts sphereOfInfluence. */
function moonEl(id: string, planetMu: number, mu: number): Elements {
  const s = MOONS[id], radius = SOL_RADII[id] ?? 0;
  const soi = s.a * 1e3 * Math.pow(mu / planetMu, 0.4);
  return soi > 1.5 * radius ? ephElements(satEph(s), planetMu + mu) : satKepler(s, planetMu + mu);
}
const SOL_RADII: Record<string, number> = { phobos: 11.27e3, deimos: 6.2e3, amalthea: 83.5e3, mimas: 198.2e3 };

const MU = { earth: 3.986004418e14, moon: 4.9048695e12, jupiter: 1.26686534e17, saturn: 3.7931187e16, uranus: 5.793939e15, neptune: 6.836529e15, mars: 4.282837e13, pluto: 8.696e11 };

/** Placeholder orbits (not real phases: no data to hand that could be checked). Rough planes as before. */
const SAT = SATURN_POLE.tilt, SATN = SATURN_POLE.node, NEP = 28.32;

/**
 * Oceans under the ice (docs/oceans.md 2.2): published values as data points
 * (ocean.ts reads them; every other body gets its generic rule). Most are
 * uncertain: CHECK marks the ones I could not check. Tb: the freezing point
 * under the ice (ocean.ts freezingPoint). clarity is a game choice (nobody
 * knows); vents a guess from the evidence.
 */
const OCEANS: Record<string, OceanRecord> = {
  // Induced magnetic field, young chaos terrain. Shell 15-25 km (estimates from under 10 to over 30), ocean 60-150 km,
  // salinity unknown (sea-like taken, CHECK), rock floor.
  europa: { shell: 20e3, depth: 70e3, floor: 'rock', salinity: 35, Tb: 269.5, clarity: 40, vents: 0.5, confidence: 'likely' },
  // Plumes of about 200 kg/s from the south polar terrain's four fractures; silica grains and H2 point to vents over 90 C.
  // Shell 20-25 km mean, 2-5 km at the south pole (CHECK); ocean 26-31 km; NaCl 5-20 g/kg.
  enceladus: { shell: 25e3, shellMin: 3e3, thinAt: { lat: -90, lon: 0, radius: 90e3 }, depth: 26e3, floor: 'rock', salinity: 15, Tb: 272.3, clarity: 25, vents: 0.8, confidence: 'measured' },
  // Auroral rocking; an ocean between ice layers, floor ice VI (CHECK figures).
  ganymede: { shell: 150e3, depth: 100e3, floor: 'ice', salinity: 20, Tb: 257.5, clarity: 40, vents: 0, confidence: 'likely' },
  // Tides (k2 about 0.6): a dense brine, 1.27-1.35 t/m^3 (CHECK), over high-pressure ice.
  titan: { shell: 80e3, depth: 200e3, floor: 'ice', salinity: 100, rho: 1300, Tb: 260, clarity: 30, vents: 0, confidence: 'likely' },
  // Induced field, doubtful: thin or none.
  callisto: { shell: 150e3, depth: 20e3, floor: 'ice', salinity: 20, Tb: 259, clarity: 40, vents: 0, confidence: 'possible' },
  // Orbital libration: a young ocean (CHECK figures).
  mimas: { shell: 25e3, depth: 40e3, floor: 'rock', salinity: 10, Tb: 272.6, clarity: 40, vents: 0.1, confidence: 'likely' },
  // Tides and libration (CHECK figures).
  dione: { shell: 100e3, depth: 65e3, floor: 'rock', salinity: 10, Tb: 271, clarity: 40, vents: 0.2, confidence: 'likely' },
  // Possible oceans: shown in the fact sheet, no well.
  triton: { shell: 150e3, depth: 50e3, floor: 'rock', salinity: 10, Tb: 255, clarity: 40, vents: 0, confidence: 'possible' },
};

export const SOL: BodyDef[] = [
  { ...iauFields(IAU.sun), id: 'sun', name: 'Sun', kind: 'star', mu: 1.32712440018e20, radius: 6.957e8, color: 0xfff2d0 },

  { ...iauFields(IAU.mercury), id: 'mercury', rock: 'S', name: 'Mercury', kind: 'planet', parent: 'sun', mu: 2.2032e13, radius: 2.4397e6, color: 0x9a8f86,
    elements: ephElements(jplPlanet(JPL_TABLE1.mercury), 1.32712440018e20 + 2.2032e13) },
  { ...iauFields(IAU.venus), id: 'venus', rock: 'S', name: 'Venus', kind: 'planet', parent: 'sun', mu: 3.24859e14, radius: 6.0518e6, color: 0xe3c98f,
    elements: ephElements(jplPlanet(JPL_TABLE1.venus), 1.32712440018e20 + 3.24859e14) },
  // The Earth's pole is at ecliptic longitude 90 deg (node 180): northern summer when the Sun is at longitude 90, in June.
  // spin0 is Greenwich's angle at J2000 for that pole (GMST 280.46 + 180). Its real turning: rotation 'earth'.
  { rotation: 'earth', tilt: 23.4392911, node: 180, dayHours: 23.93446959, spin0: 100.46, id: 'earth', name: 'Earth', kind: 'planet', parent: 'sun', mu: MU.earth, radius: 6.371e6, color: 0x3d6fb8,
    elements: ephElements(EARTH_EPH, 1.32712440018e20 + MU.earth) },
  { ...iauFields(IAU.mars), id: 'mars', rock: 'S', name: 'Mars', kind: 'planet', parent: 'sun', mu: MU.mars, radius: 3.3895e6, color: 0xc1552f,
    elements: ephElements(jplPlanet(JPL_TABLE1.mars), 1.32712440018e20 + MU.mars) },
  // The giants (docs/jupiter.md J0): 1-bar equatorial and polar radii (Archinal et al. 2018), as Saturn's: the
  // 1 bar level is where their air tables start (aero.ts), and below it the air goes on (no surface).
  { ...iauFields(IAU.jupiter), id: 'jupiter', name: 'Jupiter', kind: 'planet', parent: 'sun', mu: MU.jupiter, radius: 7.1492e7, polar: 6.6854e7, color: 0xc9a77c,
    elements: ephElements(jplPlanet(JPL_TABLE1.jupiter), 1.32712440018e20 + MU.jupiter) },
  // Saturn: the real pole (SATURN_POLE) and oblate shape; `radius` is the equatorial radius, so nothing flies through
  // the drawn cloud tops (the crash and safety tests in ship.ts and autopilot.ts are spheres of `radius`).
  { ...iauFields(IAU.saturn), id: 'saturn', name: 'Saturn', kind: 'planet', parent: 'sun', mu: MU.saturn,
    radius: SATURN_RADII.equatorial, polar: SATURN_RADII.polar, color: 0xdcc793,
    elements: ephElements(jplPlanet(JPL_TABLE1.saturn), 1.32712440018e20 + MU.saturn),
    rings: { inner: 6.69e7, outer: 1.414e8 } },
  { ...iauFields(IAU.uranus), id: 'uranus', name: 'Uranus', kind: 'planet', parent: 'sun', mu: MU.uranus, radius: 2.5559e7, polar: 2.4973e7, color: 0x9fd6dc,
    elements: ephElements(jplPlanet(JPL_TABLE1.uranus), 1.32712440018e20 + MU.uranus) },
  { ...iauFields(IAU.neptune), id: 'neptune', name: 'Neptune', kind: 'planet', parent: 'sun', mu: MU.neptune, radius: 2.4764e7, polar: 2.4341e7, color: 0x4a6fd8,
    elements: ephElements(jplPlanet(JPL_TABLE1.neptune), 1.32712440018e20 + MU.neptune) },

  { rotation: IAU.moon, id: 'moon', rock: 'S', name: 'Moon', kind: 'moon', parent: 'earth', mu: MU.moon, radius: 1.7374e6, color: 0xa9a7a2,
    elements: ephElements(MOON_EPH, MU.earth + MU.moon) },
  { id: 'phobos', rock: 'C', name: 'Phobos', kind: 'moon', parent: 'mars', mu: 7.087e5, radius: 11.27 * km, color: 0x8a7d72, elements: moonEl('phobos', MU.mars, 7.087e5) },
  { id: 'deimos', rock: 'C', name: 'Deimos', kind: 'moon', parent: 'mars', mu: 9.62e4, radius: 6.2 * km, color: 0x9a8f82, elements: moonEl('deimos', MU.mars, 9.62e4) },

  { id: 'amalthea', name: 'Amalthea', kind: 'moon', parent: 'jupiter', mu: 1.38e8, radius: 83.5 * km, color: 0xa8553a, elements: moonEl('amalthea', MU.jupiter, 1.38e8) },
  { id: 'io', rock: 'S', name: 'Io', kind: 'moon', parent: 'jupiter', mu: 5.9599e12, radius: 1.8216e6, color: 0xe0cf6a, elements: ephElements(galileanEph(0), MU.jupiter + 5.9599e12) },
  { id: 'europa', name: 'Europa', kind: 'moon', parent: 'jupiter', mu: 3.2027e12, radius: 1.5608e6, color: 0xcdbfa4, ocean: OCEANS.europa, elements: ephElements(galileanEph(1), MU.jupiter + 3.2027e12) },
  { id: 'ganymede', name: 'Ganymede', kind: 'moon', parent: 'jupiter', mu: 9.8878e12, radius: 2.6341e6, color: 0x9c8f80, ocean: OCEANS.ganymede, elements: ephElements(galileanEph(2), MU.jupiter + 9.8878e12) },
  { id: 'callisto', name: 'Callisto', kind: 'moon', parent: 'jupiter', mu: 7.1793e12, radius: 2.4103e6, color: 0x6e645a, ocean: OCEANS.callisto, elements: ephElements(galileanEph(3), MU.jupiter + 7.1793e12) },
  // Placeholder: a rough orbit (a, e and inclination about right, phase invented).
  { id: 'himalia', name: 'Himalia', kind: 'moon', parent: 'jupiter', mu: 2.8e8, radius: 70 * km, color: 0x8c8780, elements: sat(28, 11461000, 0.16, 40) },

  { id: 'mimas', name: 'Mimas', kind: 'moon', parent: 'saturn', mu: 2.5026e9, radius: 198.2 * km, color: 0xc8c8c8, ocean: OCEANS.mimas, elements: moonEl('mimas', MU.saturn, 2.5026e9) },
  { id: 'enceladus', name: 'Enceladus', kind: 'moon', parent: 'saturn', mu: 7.2103e9, radius: 252.1 * km, color: 0xf2f4f6, ocean: OCEANS.enceladus, elements: moonEl('enceladus', MU.saturn, 7.2103e9) },
  { id: 'tethys', name: 'Tethys', kind: 'moon', parent: 'saturn', mu: 4.1209e10, radius: 531.1 * km, color: 0xdcdcda, elements: moonEl('tethys', MU.saturn, 4.1209e10) },
  { id: 'dione', name: 'Dione', kind: 'moon', parent: 'saturn', mu: 7.3111e10, radius: 561.4 * km, color: 0xd0d0cc, ocean: OCEANS.dione, elements: moonEl('dione', MU.saturn, 7.3111e10) },
  { id: 'rhea', name: 'Rhea', kind: 'moon', parent: 'saturn', mu: 1.5394e11, radius: 763.8 * km, color: 0xc6c4be, elements: moonEl('rhea', MU.saturn, 1.5394e11) },
  { id: 'titan', name: 'Titan', kind: 'moon', parent: 'saturn', mu: 8.9781e12, radius: 2.5747e6, color: 0xd9a54a, ocean: OCEANS.titan, elements: moonEl('titan', MU.saturn, 8.9781e12) },
  // Placeholders: rough orbits, phases invented (Hyperion's orbit is perturbed by Titan; Iapetus's Laplace plane is
  // some 15 deg from Saturn's equator, taken roughly).
  { id: 'hyperion', name: 'Hyperion', kind: 'moon', parent: 'saturn', mu: 3.7e8, radius: 135 * km, color: 0xb0a48c, elements: satPole(SAT, SATN, 1481009, 0.123, 150) },
  { id: 'iapetus', name: 'Iapetus', kind: 'moon', parent: 'saturn', mu: 1.205e11, radius: 734.5 * km, color: 0x8a7a66, elements: satPole(SAT - 15.5, SATN, 3560820, 0.0283, 240) },

  { id: 'miranda', name: 'Miranda', kind: 'moon', parent: 'uranus', mu: 4.3e9, radius: 235.8 * km, color: 0xb8b8b8, elements: moonEl('miranda', MU.uranus, 4.3e9) },
  { id: 'ariel', name: 'Ariel', kind: 'moon', parent: 'uranus', mu: 8.35e10, radius: 578.9 * km, color: 0xc4c2be, elements: moonEl('ariel', MU.uranus, 8.35e10) },
  { id: 'umbriel', name: 'Umbriel', kind: 'moon', parent: 'uranus', mu: 8.51e10, radius: 584.7 * km, color: 0x7c7a78, elements: moonEl('umbriel', MU.uranus, 8.51e10) },
  { id: 'titania', name: 'Titania', kind: 'moon', parent: 'uranus', mu: 2.269e11, radius: 788.4 * km, color: 0xb0aaa2, elements: moonEl('titania', MU.uranus, 2.269e11) },
  { id: 'oberon', name: 'Oberon', kind: 'moon', parent: 'uranus', mu: 2.053e11, radius: 761.4 * km, color: 0x9c948c, elements: moonEl('oberon', MU.uranus, 2.053e11) },

  { id: 'proteus', name: 'Proteus', kind: 'moon', parent: 'neptune', mu: 2.9e9, radius: 210 * km, color: 0x8a8a8a, elements: moonEl('proteus', MU.neptune, 2.9e9) },
  { id: 'triton', name: 'Triton', kind: 'moon', parent: 'neptune', mu: 1.4276e12, radius: 1353.4 * km, color: 0xd6c8c0, ocean: OCEANS.triton, elements: moonEl('triton', MU.neptune, 1.4276e12) },
  // Placeholder: a rough orbit (phase invented).
  { id: 'nereid', name: 'Nereid', kind: 'moon', parent: 'neptune', mu: 2.06e9, radius: 170 * km, color: 0x9a9a9a, elements: sat(NEP + 7, 5513800, 0.7507, 340) },

  ...MINOR,
  ...COMETS,
  { id: 'charon', name: 'Charon', kind: 'moon', parent: 'pluto', mu: 1.058e11, radius: 606 * km, color: 0x9a938c, elements: moonEl('charon', MU.pluto, 1.058e11) },

  // Stations: no gravity of their own, just somewhere to go.
  // High Dock shares the Moon's orbital plane, as does the ship's starting orbit.
  { id: 'highdock', name: 'High Dock', kind: 'station', parent: 'earth', mu: 0, radius: 2400, color: 0xe4dccb,
    elements: moon(7571, 0.001, 5.145, 40, 0, 125.08) },
  { id: 'tranquil', name: 'Port Tranquil', kind: 'station', parent: 'moon', mu: 0, radius: 1500, color: 0xe4dccb,
    elements: moon(2037.4, 0.001, 0, 0) },
  { id: 'marsroads', name: 'Mars Roads', kind: 'station', parent: 'mars', mu: 0, radius: 1100, design: 'spine', color: 0xe4dccb,
    elements: moon(3889.5, 0.001, 0, 0) },
  // Jove Roads (placeholder name, docs/jupiter.md 3): Jupiter's low port, where Packets dock and tenders are based.
  // Its height is the generic rule (sim/giantpilot.ts lowPortRadius: 1.5 times the autopilot's air-safe height,
  // 3,248 km over the 1-bar equator here; a 3.2 h orbit at 41 km/s), in the equator's plane (IAU pole: 2.2 deg from the ecliptic's).
  { id: 'joveroads', name: 'Jove Roads', kind: 'station', parent: 'jupiter', mu: 0, radius: 1100, design: 'spine', color: 0xe4dccb,
    elements: satPole(JUP_POLE.tilt, JUP_POLE.node, 74740, 0.0005, 0) },
  // Interstellar carriers, parked well out from Earth between crossings.
  { id: 'meridian', name: 'Indiaman Meridian', kind: 'station', parent: 'earth', mu: 0, radius: 600, design: 'truss', color: 0xc8ccd0,
    elements: moon(60000, 0.001, 5.145, 150, 0, 125.08) },
  { id: 'halcyon', name: 'Indiaman Halcyon', kind: 'station', parent: 'earth', mu: 0, radius: 150, design: 'needle', color: 0xc8ccd0,
    elements: moon(90000, 0.001, 5.145, 260, 0, 125.08) },
];

/**
 * Floating stations (src/sim/aerostat.ts): they ride the air, not Kepler
 * rails, so they are kept out of SOL (the System's bodies). Venus first
 * (docs/giants.md G5, the owner's order: "Venus first, then the gas giants").
 *
 * Leeway Float. Leeway is the drift a vessel makes sideways before the wind,
 * and a float is a moored landing stage that boats come alongside: this one
 * is a landing stage that makes leeway all the way round Venus. Sixteen
 * envelopes of breathable air (which lifts in Venus's carbon dioxide), each
 * 500 m across, on a ring 2.7 km across, any fifteen of which keep her up;
 * under the open middle of the ring hangs a stack of five decks, all the same
 * width (about 340 m), spaced for three times the tallest lander that may
 * use them (about 150 m apart), the top one a kilometre below the envelopes: about
 * 54 km up, half a bar, 305-320 K, on the equator. Landers come down beside
 * the stack, hover level with their deck and slide in under the deck above.
 */
export const SOL_FLOATS: BodyDef[] = [
  { id: 'leeway', name: 'Leeway Float', kind: 'station', parent: 'venus', mu: 0, radius: 1600, design: 'aerostat', color: 0xe8e4da,
    float: {
      lat: 0, lon: 0, tonnes: 300_000,
      envelopes: { count: 16, radius: 250, ring: 1350 },
      stack: { drop: 1000, levels: 5, thick: 6, lines: 8, headroom: 3, minRadius: 150, margins: { vertical: 10, lateral: 10, sway: 5, top: 20 } },
      approach: { out: 250, hover: 30, above: 150 },
      keepOut: { envelope: 100, tether: 30 },
      blurb: 'Floating station in Venus\'s cloud deck, 54 km up, drifting west with the wind: five decks hung under sixteen envelopes. Nitrogen and oxygen cracked from the air, carbon and sulphur; water is dear.',
    } },
  // Jupiter's cloud station (docs/jupiter.md 3; name a placeholder for the owner): 1,000,000 t on 42 envelopes of hot
  // hydrogen (384 m in radius: aerostat.ts floats it at 1.2 bar, 177 K) in six nodes of seven on a ring 9 km across,
  // over the equator, drifting east at about 110 m/s (once round in about 49 days). The landing deck hangs in the open
  // middle of the ring with its landing rings over open air; tenders only (her plume goes down through the ring).
  { id: 'weatherfloat', name: 'Weather Float', kind: 'station', parent: 'jupiter', mu: 0, radius: 5800, design: 'aerostat', color: 0xe4dccb,
    float: {
      lat: 2, lon: 0, tonnes: 1_000_000, rating: 'deep',
      envelopes: { count: 42, radius: 384, ring: 4500 },
      nodes: { count: 6, ring: 4500, spanDrop: 430, streetDrop: 60 },
      stack: { drop: 700, levels: 1, thick: 8, lines: 8, headroom: 3, minRadius: 180, margins: { vertical: 15, lateral: 12, sway: 5, top: 30 } },
      approach: { out: 400, hover: 40, above: 400 },
      keepOut: { envelope: 150, tether: 40 },
      blurb: 'Cloud station in Jupiter\'s equatorial zone, 1.2 bar and 177 K, between the white ammonia ceiling and the tan floor: six nodes of hot-hydrogen envelopes on a ring 9 km across, habitat streets slung under the spans, and the landing deck in the open middle. Sells hydrogen; buys caloric to keep its envelopes hot.',
    } },
];
