// Heat (docs/privateer.md 3.3 and 8, stage P1). Every ship has one heat store,
// in joules: the structure's own thermal mass (the hull, tanks and coolant
// allowed to warm by 30 K) plus any heat sink fitted (sim/arms.ts: 40 t of
// water, 104 GJ). Heat comes in from:
//   - the drive: a caloric torch dumps almost all its heat in the exhaust; the
//     small share that soaks back into the ship (WASTE below, about 1e-7 of
//     its jet power: ~20 MW on a Packet at 1 g) still dwarfs everything else;
//   - sunlight: SOLAR at 1 AU, inverse square, on her broadside, of which a
//     white hull absorbs a quarter and its insulation passes a tenth inward;
//   - the hotel load: crew, life support and electronics, 50 kW plus 20 kW a head;
//   - later, weapons (an `extra` input; heatAllows('weapon')).
// Radiators reject it: two-sided panels at their loop's temperature,
// 2 eps sigma T^4 a square metre (102 kW/m^2 at 1,000 K), times their
// condition (sim/damage.ts), times extended (or RETRACTED's little, folded).
//
// The store as a buffer: the radiators' pumps run as hard as needed up to
// what the panels can reject, so with the inputs below that the store stays
// empty; above it, it fills at the difference. When it is full the drive is
// throttled to what can be rejected; if even with the drive cut the sun and
// the hotel load are more than the radiators can take (radiators shot away,
// retracted too long, or diving at the Sun), the ship overheats: the
// radiators' loop burns out slowly (OVERHEAT_RADIATORS a hour, down to
// RADIATOR_FLOOR), then the crew decks suffer (OVERHEAT_CREW an hour).
//
// Inputs held for a step, this is piecewise linear in time, solved exactly
// (stepHeat): fill (or drain) at a constant rate to full (or empty), then
// hold there throttled, or overheat at constant damage rates. So the result
// is the same whatever the frame step, at any warp (tested from 1/60 s to a
// day).
//
// The owner's rule (2026-12-12): heat never limits normal flying. Every class's
// radiators are sized (HEAT_CLASSES) so that intact and extended they reject
// her drive at full thrust, her hotel load and the sunlight at 0.3 AU, with
// 15% to spare: full thrust for ever anywhere beyond 0.3 AU (in fact beyond
// about 0.13 to 0.2 AU). Heat bites only with radiators damaged or retracted,
// close in to the Sun, or later with weapons. Pure, DOM-free.
import { stateAt, type Vec3 } from './kepler';
import type { Body } from './system';

/** Stefan-Boltzmann, W/m^2/K^4. */
export const SIGMA = 5.670374419e-8;
/** Radiator coating emissivity. */
export const EMISSIVITY = 0.9;
/** Sunlight at 1 AU, W/m^2. */
export const SOLAR = 1361;
export const AU = 1.495978707e11;
/** Of sunlight on her broadside: absorbed by white thermal paint (0.25), and of that let through the insulation (0.1). */
export const SUN_TAKEN = 0.25 * 0.1;
/** The hotel load: base and per head, W. */
export const HOTEL_BASE = 50e3;
export const HOTEL_PER_CREW = 20e3;
/** The structure's heat capacity: J per kg of dry mass (about 600 J/kg/K over a 30 K swing). */
export const STRUCTURE_J_PER_KG = 600 * 30;
/** Folded radiators still reject this share. */
export const RETRACTED = 0.05;
/** Overheating: the radiators' loop loses this condition an hour, down to RADIATOR_FLOOR; then the crew decks this an hour. */
export const OVERHEAT_RADIATORS = 0.02 / 3600;
export const RADIATOR_FLOOR = 0.25;
export const OVERHEAT_CREW = 0.01 / 3600;
/** The heat bar is shown above this fill (or with radiators damaged or retracted). */
export const HEAT_SHOWN = 0.2;
/** A weapon may fire while the store is below this fill (stage P2). */
export const WEAPON_LIMIT = 0.95;

/** One class's heat figures. */
export interface HeatClass {
  /** Radiator panel area (each panel radiates from both faces), m^2, and its loop's temperature, K. */
  radArea: number;
  radTemp: number;
  /** Drive heat that soaks back into the ship at full thrust, W. */
  drive: number;
  /** Broadside facing the Sun, m^2. */
  sunArea: number;
  /** Crew aboard (for the hotel load). */
  crew: number;
  /** The structure's heat capacity, J. */
  structure: number;
}

/** Rejection of one square metre of two-sided panel at T, W. */
export const perSquareMetre = (T: number): number => 2 * EMISSIVITY * SIGMA * T ** 4;
/** Radiators at full condition, extended, W. */
export const fullRejection = (h: HeatClass): number => h.radArea * perSquareMetre(h.radTemp);
/** The hotel load, W. */
export const hotelLoad = (h: HeatClass): number => HOTEL_BASE + HOTEL_PER_CREW * h.crew;
/** Sunlight taken in at distance d (m) from a star of luminosity L (Suns), W. */
export const sunLoad = (h: HeatClass, d: number, L = 1): number => (d > 0 && L > 0 ? (h.sunArea * SUN_TAKEN * SOLAR * L * AU * AU) / (d * d) : 0);

/**
 * Drive waste as a share of jet power (half thrust times exhaust speed): the
 * caloric torch (10,000 km/s) 1e-7; the hoy's wet drive (water at 120 km/s)
 * 2e-5; the landers' hydrogen heated to 10 km/s 4e-4.
 */
export const WASTE = { torch: 1e-7, wet: 2e-5, hydrogen: 4e-4 } as const;

/** The figures a class's heat is sized from: thrust at full, N, and exhaust speed, m/s. */
export interface HeatSizing { thrust: number; exhaust: number; dryTonnes: number; crew: number }

/**
 * Each class's radiators and broadside (the drive's heat and the hotel load
 * follow from her figures: heatClassOf). Sized for full thrust at 0.3 AU with
 * 15% to spare; the figures at full thrust, intact and extended:
 *
 *   class      panels         drive   hotel   sun 1 AU  sun 0.3 AU  rejects
 *   Packet     240 m^2 1000 K 19.6 MW 0.29 MW 0.08 MW   0.85 MW     24.5 MW
 *   Hoy        140 m^2  800 K  4.8    0.11    0.01      0.16         5.9
 *   Pinnace     60 m^2  900 K  3.0    0.09    0.01      0.13         4.0
 *   Lighter    140 m^2  900 K  7.6    0.09    0.02      0.26         9.4
 *   Barque     280 m^2  900 K 12.8    0.85    0.18      2.04        18.7
 *   Privateer  250 m^2 1100 K 30.0    0.85    0.06      0.62        37.3
 *   Lugger     100 m^2 1000 K  7.9    0.35    0.03      0.32        10.2
 *   Whaler    2128 m^2  720 K 30.0    0.65    0.35      3.93        58.3
 *
 * The whaler's wings are big and run cool (two of 38 m by 28 m): she folds
 * them while harvesting, when the melt plant takes up more heat than she makes.
 */
export const HEAT_PANELS: Record<string, { radArea: number; radTemp: number; sunArea: number; waste: number }> = {
  packet: { radArea: 240, radTemp: 1000, sunArea: 112 * 20, waste: WASTE.torch },
  hoy: { radArea: 140, radTemp: 800, sunArea: 41 * 10, waste: WASTE.wet },
  lander: { radArea: 60, radTemp: 900, sunArea: 28 * 12, waste: WASTE.hydrogen },
  lighter: { radArea: 140, radTemp: 900, sunArea: 43.5 * 16, waste: WASTE.hydrogen },
  barque: { radArea: 280, radTemp: 900, sunArea: 180 * 30, waste: WASTE.torch },
  privateer: { radArea: 250, radTemp: 1100, sunArea: 96 * 17, waste: WASTE.torch },
  lugger: { radArea: 100, radTemp: 1000, sunArea: 60 * 14, waste: WASTE.torch },
  whaler: { radArea: 2128, radTemp: 720, sunArea: 260 * 40, waste: WASTE.torch },
  // The tender: torch-class radiators (her torch is the Packet's power); the drive's waste is set per mode (ship.ts retank).
  tender: { radArea: 240, radTemp: 1000, sunArea: 44 * 30, waste: WASTE.torch },
  // The merchant and revenue hulls (sim/merchants.ts; flown by the player only as prizes): torch-class panels, sized as above.
  brig: { radArea: 240, radTemp: 1000, sunArea: 170 * 25, waste: WASTE.torch },
  transport: { radArea: 300, radTemp: 950, sunArea: 280 * 30, waste: WASTE.torch },
  sloop: { radArea: 120, radTemp: 1000, sunArea: 64 * 12, waste: WASTE.torch },
  cutter: { radArea: 240, radTemp: 1000, sunArea: 58 * 12, waste: WASTE.torch },
  // The gig: no rocket; her fans' heat goes out with the air through them (sim/airbreather.ts). Token panels.
  gig: { radArea: 100, radTemp: 800, sunArea: 64, waste: WASTE.wet },
};

/** A class's heat figures from her panels and her drive. Unknown classes get the Packet's panels. */
export function heatClassOf(id: string, s: HeatSizing): HeatClass {
  const p = HEAT_PANELS[id] ?? HEAT_PANELS.packet;
  return {
    radArea: p.radArea, radTemp: p.radTemp, sunArea: p.sunArea, crew: s.crew,
    drive: p.waste * 0.5 * s.thrust * s.exhaust,
    structure: s.dryTonnes * 1000 * STRUCTURE_J_PER_KG,
  };
}

/** The Packet's, as a default (a Ship before her class is fitted: 39.3 MN at 10,000 km/s, 1,800 t, 12 crew). */
export const PACKET_HEAT: HeatClass = heatClassOf('packet', { thrust: 39.3e6, exhaust: 1e7, dryTonnes: 1800, crew: 12 });

// ------------------------------------------------------------ the store

/** A ship's heat now: the store, J; radiators out or folded; when it was last brought up to date. */
export interface HeatState { H: number; extended: boolean; t: number }

export const coldHeat = (t: number): HeatState => ({ H: 0, extended: true, t });

/** What goes in and out over a step, all held constant through it. */
export interface HeatInputs {
  /** Drive heat at the throttle asked for (before any heat limit), W. */
  drive: number;
  /** Everything else coming in: sunlight, hotel load, weapons, W. */
  other: number;
  /** What the radiators can reject now (condition and extension counted), W. */
  reject: number;
  /** The store's capacity, J. */
  capacity: number;
}

export interface HeatStep {
  /** The store after the step, J. */
  H: number;
  /** Mean share of the asked-for drive allowed over the step, and the share allowed at its end. */
  throttle: number;
  throttleEnd: number;
  /** Time spent full, s, and of it overheating (more coming in than goes out even with the drive cut). */
  fullTime: number;
  overTime: number;
  /** Condition lost by the radiators and the crew decks to overheating. */
  radiatorLoss: number;
  crewLoss: number;
}

/**
 * The store over dt seconds, exactly, from H0 (radiators at condition `rad`,
 * for overheating damage). Piecewise linear; see the notes at the top.
 */
export function stepHeat(H0: number, inp: HeatInputs, dt: number, rad = 1): HeatStep {
  const C = Math.max(0, inp.capacity), R = Math.max(0, inp.reject), D = Math.max(0, inp.drive), O = Math.max(0, inp.other);
  let H = Math.min(Math.max(0, H0), C);
  const out: HeatStep = { H, throttle: 1, throttleEnd: 1, fullTime: 0, overTime: 0, radiatorLoss: 0, crewLoss: 0 };
  if (!(dt > 0)) {
    out.throttle = out.throttleEnd = H >= C ? held(D, O, R) : 1;
    return out;
  }
  const net = D + O - R;
  let tFill = Infinity; // when the store is full
  if (net > 0) tFill = H >= C ? 0 : (C - H) / net;
  if (tFill >= dt) {
    // Filling or draining the whole step (draining stops at empty: the radiators take only what comes in).
    out.H = Math.min(C, Math.max(0, H + net * dt));
    return out;
  }
  // Full from tFill on: the drive held to what can be rejected.
  const u = held(D, O, R);
  const tFull = dt - tFill;
  out.H = C;
  out.fullTime = tFull;
  out.throttleEnd = u;
  out.throttle = (tFill + u * tFull) / dt;
  if (O > R) {
    // Overheating even with the drive cut: the radiators' loop burns out, then the crew suffer.
    out.overTime = tFull;
    const radRoom = Math.max(0, rad - RADIATOR_FLOOR);
    const tRad = Math.min(tFull, radRoom / OVERHEAT_RADIATORS);
    out.radiatorLoss = tRad * OVERHEAT_RADIATORS;
    out.crewLoss = (tFull - tRad) * OVERHEAT_CREW;
  }
  return out;
}

/** The drive's allowed share when the store is full: what the radiators can take beyond everything else. */
function held(D: number, O: number, R: number): number {
  if (!(D > 0)) return 1;
  return Math.min(1, Math.max(0, (R - O) / D));
}

/** Seconds until the store is full at these inputs (Infinity if it never fills). */
export function timeToFull(H0: number, inp: HeatInputs): number {
  const net = inp.drive + inp.other - inp.reject;
  if (!(net > 0)) return Infinity;
  return Math.max(0, (inp.capacity - H0) / net);
}

// ------------------------------------------------------------ sunlight where she is

/** A star's luminosity in Suns from its mass (main sequence, L ~ M^3.5); Sol exactly 1. */
export const MU_SUN = 1.32712440018e20;
export const starLuminosity = (mu: number): number => (mu > 0 ? Math.pow(mu / MU_SUN, 3.5) : 0);

/**
 * Distance from her (at r about parent, at t) to the star at the root of her
 * parent's chain, m, and that star's luminosity. Parents are placed on their
 * rails here (not from the system's last update), so it works anywhere.
 */
export function sunlightAt(parent: Body, r: Vec3, t: number): { d: number; L: number } {
  let x = r.x, y = r.y, z = r.z;
  let b: Body = parent;
  while (b.parent && b.def.elements) {
    stateAt(b.def.elements, b.orbitMu, t, tmp);
    x += tmp.x; y += tmp.y; z += tmp.z;
    b = b.parent;
  }
  return { d: Math.hypot(x, y, z), L: b.def.kind === 'star' ? b.def.luminosity ?? starLuminosity(b.def.mu) : 0 };
}
const tmp = { x: 0, y: 0, z: 0 };

/** Her heat inputs now. `throttle`: the drive share asked for (0..1, before heat); `driveShare`: what the drive's condition allows. */
export function heatInputs(h: HeatClass, o: {
  throttle: number; driveShare: number; radiators: number; extended: boolean; sink: number; sunD: number; sunL: number; extra?: number;
}): HeatInputs {
  return {
    drive: h.drive * Math.min(1, Math.max(0, o.throttle)) * Math.max(0, o.driveShare),
    other: sunLoad(h, o.sunD, o.sunL) + hotelLoad(h) + (o.extra ?? 0),
    reject: fullRejection(h) * Math.max(0, Math.min(1, o.radiators)) * (o.extended ? 1 : RETRACTED),
    capacity: h.structure + Math.max(0, o.sink),
  };
}

/** May this use heat now? A weapon while the store has room; the drive always (it is throttled instead). */
export function heatAllows(what: 'weapon' | 'drive', H: number, capacity: number): boolean {
  if (what === 'drive') return true;
  return capacity > 0 && H < WEAPON_LIMIT * capacity;
}
