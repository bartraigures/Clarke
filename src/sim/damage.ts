// Subsystems and damage (docs/privateer.md 4.6 and 8, stage P1). A ship is no
// longer one hull figure but ten parts, each with a condition from 1 (sound)
// to 0 (gone), and each with an effect on how she flies:
//
//   drive      main drive thrust: full down to 75%, then in proportion; 0: no burn
//   radiators  heat rejection, in proportion (sim/heat.ts)
//   sensors    how far she sees other ships (sim/contacts.ts)
//   rcsFore,   thruster push and turn rate, hand and autopilot alike: full
//   rcsAft     down to 60% (the mean of the two clusters), then in proportion
//   tanks      below 50% the propellant leaks, faster the worse they are
//   hold       a hit to it spills that share of the cargo
//   crew       crew decks: a hit costs lives, as a number (her class's crew)
//   port       below 40% the docking latches will not hold: no docking
//   structure  the frame and pressure hull: no effect of its own
//
// `ship.hull` stays the one overall figure the rest of the game knows: the
// weighted mean of the parts (WEIGHTS sum to 1). So the yard's price, resale,
// the HUD and the wreck rule (hull 0) all keep working, and code that sets
// hull directly (a hard landing, heating in air, a full repair) spreads the
// change over the parts in proportion (setHull).
//
// A hit lands somewhere: a collision maps it onto the parts nearest the hull
// sphere that struck (hitAt): the structure takes STRUCTURE_SHARE of it, the
// nearest part two thirds of the rest, the next nearest one third. A part
// that has nothing left passes the rest on (to the structure, then to every
// part still standing, by weight), so the hull falls by exactly the damage
// dealt, as it did before there were parts. Pure, DOM-free.
import { vec3, type Vec3 } from './kepler';

export const SUBSYSTEMS = ['drive', 'radiators', 'sensors', 'rcsFore', 'rcsAft', 'tanks', 'hold', 'crew', 'port', 'structure'] as const;
export type SubId = (typeof SUBSYSTEMS)[number];
/** The parts with a place in the ship (the structure is everywhere). */
export type PlacedId = Exclude<SubId, 'structure'>;
export const PLACED: readonly PlacedId[] = SUBSYSTEMS.filter((s): s is PlacedId => s !== 'structure');

export type Conditions = Record<SubId, number>;

/** Each part's share of the hull figure (they sum to 1). */
export const WEIGHTS: Readonly<Conditions> = {
  structure: 0.3, drive: 0.12, tanks: 0.12, crew: 0.1, radiators: 0.08, hold: 0.08,
  rcsFore: 0.04, rcsAft: 0.04, sensors: 0.06, port: 0.06,
};

/** The parts' names as shown. */
export const SUB_NAMES: Readonly<Record<SubId, string>> = {
  drive: 'Drive', radiators: 'Radiators', sensors: 'Sensors', rcsFore: 'Thrusters fore', rcsAft: 'Thrusters aft',
  tanks: 'Tanks', hold: 'Hold', crew: 'Crew decks', port: 'Docking port', structure: 'Structure',
};

export const isSubId = (x: unknown): x is SubId => typeof x === 'string' && (SUBSYSTEMS as readonly string[]).includes(x);

/** Everything sound. */
export const soundParts = (): Conditions => uniformParts(1);
/** Every part at one condition (an old save's hull figure, spread evenly). */
export function uniformParts(c: number): Conditions {
  const v = clamp01(c);
  return Object.fromEntries(SUBSYSTEMS.map((s) => [s, v])) as Conditions;
}

/** A saved set of conditions, cleaned: unknown keys dropped, missing ones sound, values held to 0..1. */
export function cleanParts(raw: unknown, fallback = 1): Conditions {
  const out = uniformParts(fallback);
  if (raw && typeof raw === 'object') {
    for (const s of SUBSYSTEMS) {
      const v = (raw as Record<string, unknown>)[s];
      if (typeof v === 'number' && Number.isFinite(v)) out[s] = clamp01(v);
    }
  }
  return out;
}

/** The overall hull figure: the weighted mean of the parts. */
export function hullOf(c: Conditions): number {
  let h = 0;
  for (const s of SUBSYSTEMS) h += WEIGHTS[s] * c[s];
  return clamp01(h);
}

/**
 * Set the overall figure to h, spreading the change over the parts in
 * proportion: a loss scales every part down by h / now (each keeps its share
 * of what is left); a repair closes every part's damage by the same share.
 * Exact: hullOf(c) is h afterwards.
 */
export function setHull(c: Conditions, h: number): void {
  h = clamp01(h);
  const m = hullOf(c);
  if (Math.abs(h - m) < 1e-15) return;
  if (h <= 0) {
    for (const s of SUBSYSTEMS) c[s] = 0;
  } else if (h >= 1) {
    for (const s of SUBSYSTEMS) c[s] = 1;
  } else if (h < m) {
    const k = h / m;
    for (const s of SUBSYSTEMS) c[s] *= k;
  } else {
    const k = (1 - h) / (1 - m);
    for (const s of SUBSYSTEMS) c[s] = 1 - (1 - c[s]) * k;
  }
}

// ------------------------------------------------------------ where the parts are

/** Where each placed part is, in ship axes (+X the bow), m. */
export type PartLayout = Readonly<Record<PlacedId, Vec3>>;

/**
 * A layout from a hull's length and bow alone, for any class (the NPC classes
 * too): the parts strung along her axis from the stern, as fractions of her
 * length, the way every ship in the game is built (drive aft, tanks ahead of
 * it, radiators amidships, hold, then crew forward, sensors at the bow), and
 * her docking port where it really is.
 */
export function layoutForHull(length: number, bow: number, port?: Vec3): PartLayout {
  const stern = bow - length;
  const at = (f: number) => vec3(stern + f * length, 0, 0);
  return {
    drive: at(0.03), rcsAft: at(0.12), tanks: at(0.3), radiators: at(0.45), hold: at(0.55),
    crew: at(0.72), rcsFore: at(0.86), sensors: at(0.94),
    port: port ? vec3(port.x, port.y, port.z) : at(1),
  };
}

/**
 * The Packet's, from her model (sim/collision.ts HULL runs from her bell at
 * -56 m to her collar at +56 m; her keel is a metre or so below her axis):
 * drive and shield aft, the aft thruster clusters, tanks, radiators on their
 * booms amidships, hold, the five crew decks, the forward clusters, the
 * sensor mast at the nose, the collar.
 */
export const PACKET_LAYOUT: PartLayout = {
  drive: vec3(-48, 0, -1), rcsAft: vec3(-38, 0, -1), tanks: vec3(-27, 0, -1), radiators: vec3(-9, 0, -1), hold: vec3(9, 0, -1),
  crew: vec3(27, 0, -1.5), rcsFore: vec3(40, 0, -3), sensors: vec3(50, 0, -4), port: vec3(57, 0, -4.4),
};

// ------------------------------------------------------------ hits

/** Of a collision's damage, what the structure takes; the rest goes to the parts nearest the blow. */
export const STRUCTURE_SHARE = 0.4;

export interface HitReport {
  /** Condition each part lost (0..1 of that part). */
  lost: Partial<Record<SubId, number>>;
  /** Hull figure lost, 0..1. */
  hull: number;
  /** Share of the cargo spilled (the hold's condition lost). */
  cargo: number;
}

const emptyReport = (): HitReport => ({ lost: {}, hull: 0, cargo: 0 });

/**
 * Take damage given as hull figure per part (hull units: a part of weight w
 * losing condition d is w d of hull). A part that runs out passes the rest to
 * the structure, then to every part still standing by weight, so the hull
 * falls by the whole amount (until nothing is left).
 */
export function applyShares(c: Conditions, shares: Partial<Record<SubId, number>>): HitReport {
  const rep = emptyReport();
  let spill = 0;
  const take = (s: SubId, h: number): number => {
    if (!(h > 0)) return 0;
    const can = WEIGHTS[s] * c[s];
    const got = Math.min(can, h);
    const d = got / WEIGHTS[s];
    c[s] = Math.max(0, c[s] - d);
    rep.lost[s] = (rep.lost[s] ?? 0) + d;
    rep.hull += got;
    return h - got;
  };
  for (const s of SUBSYSTEMS) spill += take(s, shares[s] ?? 0);
  spill = take('structure', spill);
  // Still more: spread over what stands, by weight, until it is all taken or nothing is left.
  for (let k = 0; k < 12 && spill > 1e-15; k++) {
    let w = 0;
    for (const s of SUBSYSTEMS) if (c[s] > 0) w += WEIGHTS[s];
    if (!(w > 0)) break;
    let next = 0;
    for (const s of SUBSYSTEMS) if (c[s] > 0) next += take(s, (spill * WEIGHTS[s]) / w);
    spill = next;
  }
  rep.cargo = Math.min(1, rep.lost.hold ?? 0);
  return rep;
}

/** The parts nearest a point in ship axes, nearest first. */
export function nearestParts(layout: PartLayout, at: Vec3): PlacedId[] {
  const d = (p: PlacedId) => Math.hypot(layout[p].x - at.x, layout[p].y - at.y, layout[p].z - at.z);
  return [...PLACED].sort((a, b) => d(a) - d(b) || PLACED.indexOf(a) - PLACED.indexOf(b));
}

/**
 * A blow of `amount` (hull figure, 0..1) struck at `at` (ship axes: the hull
 * sphere that touched): the structure takes STRUCTURE_SHARE, the nearest part
 * two thirds of the rest and the next one third.
 */
export function hitAt(c: Conditions, layout: PartLayout, at: Vec3, amount: number): HitReport {
  if (!(amount > 0)) return emptyReport();
  const [a, b] = nearestParts(layout, at);
  const rest = amount * (1 - STRUCTURE_SHARE);
  return applyShares(c, { structure: amount * STRUCTURE_SHARE, [a]: (rest * 2) / 3, [b]: rest / 3 });
}

/** A blow to one part: it loses `amount` of its own condition (0..1); any it cannot take goes on as in applyShares. */
export function hitPart(c: Conditions, part: SubId, amount: number): HitReport {
  if (!(amount > 0)) return emptyReport();
  return applyShares(c, { [part]: amount * WEIGHTS[part] });
}

// ------------------------------------------------------------ effects

/** Drive: full thrust down to this condition, then in proportion; below DRIVE_OUT none at all. */
export const DRIVE_KNEE = 0.75;
export const DRIVE_OUT = 0.02;
/** Thrusters: full down to this (the mean of fore and aft), then in proportion, never below RCS_FLOOR (a cold-gas reserve). */
export const RCS_KNEE = 0.6;
export const RCS_FLOOR = 0.05;
/** Tanks leak below this condition. */
export const LEAK_BELOW = 0.5;
/** At condition 0 the tanks lose this share of what is in them a day (exponentially: leaking goes with the pressure). */
export const LEAK_PER_DAY = 0.1;
/** Below this the port's latches will not hold. */
export const PORT_MIN = 0.4;
/** Of the crew, the share lost for each unit of crew-deck condition lost. */
export const CASUALTY_RATE = 0.5;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Share of full thrust the drive gives. */
export function driveFactor(c: Conditions): number {
  const d = c.drive;
  if (d < DRIVE_OUT) return 0;
  return d >= DRIVE_KNEE ? 1 : d / DRIVE_KNEE;
}

/** Share of the thrusters' push and turning authority left. */
export function rcsFactor(c: Conditions): number {
  const m = (c.rcsFore + c.rcsAft) / 2;
  return m >= RCS_KNEE ? 1 : Math.max(RCS_FLOOR, m / RCS_KNEE);
}

/** Share of the radiators' rejection left (sim/heat.ts). */
export const radiatorFactor = (c: Conditions): number => clamp01(c.radiators);

/** Sensor reach as a share of a sound suite's: the cube of the condition (a damaged array loses aperture and signal both). */
export const sensorFactor = (c: Conditions): number => clamp01(c.sensors) ** 3;

/** The tanks' leak, as a rate, 1/s (propellant fraction f goes as f e^(-k t)); 0 when sound enough. */
export function leakRate(c: Conditions): number {
  if (c.tanks >= LEAK_BELOW) return 0;
  return (LEAK_PER_DAY / 86400) * ((LEAK_BELOW - c.tanks) / LEAK_BELOW);
}

/** Why she cannot dock now, or null. */
export function dockRefusal(c: Conditions): string | null {
  return c.port < PORT_MIN ? `Docking port damaged (${Math.round(c.port * 100)}%): the latches will not hold. A yard can repair it` : null;
}

/**
 * Least share of the thrusters' authority (rcsFactor) the docking autopilots
 * fly in with. Below it (both clusters nearly gone, the cold-gas reserve
 * only) a stop from the slowest useful closing speed takes hundreds of metres
 * and a turn minutes: the pilots refuse, and stop if it happens on the way in.
 * A hand pilot may still try.
 */
export const AUTO_DOCK_RCS = 0.2;

/**
 * Why no docking autopilot (station port, cradle, another ship's port) may fly
 * her in now, from her parts: the port's latches, or thrusters too weak to
 * fly an approach safely. Null: she may.
 */
export function autoDockRefusal(c: Conditions): string | null {
  return dockRefusal(c) ?? thrustersTooWeak(c);
}

/** Why her thrusters are too weak for an autopilot to fly her close to a station or a ship (AUTO_DOCK_RCS), or null. */
export function thrustersTooWeak(c: Conditions): string | null {
  const f = rcsFactor(c);
  if (f >= AUTO_DOCK_RCS) return null;
  return `Thrusters at ${Math.round(f * 100)}% (fore ${Math.round(c.rcsFore * 100)}%, aft ${Math.round(c.rcsAft * 100)}%): too weak to fly her in by autopilot. She holds off; fly her in by hand (r), or a yard can repair them`;
}

/** Lives lost to crew-deck damage (a condition loss), from a crew of `crew`. Fractions add up across hits. */
export const casualtiesFrom = (crew: number, crewLoss: number): number => Math.max(0, crew * CASUALTY_RATE * crewLoss);

/** Spill a share of the hold's cargo: each lot loses that share of its units (rounded), and its cost in proportion. Returns the units lost. */
export function spillCargo(hold: { units: number; paid: number }[], share: number): number {
  if (!(share > 0)) return 0;
  let lost = 0;
  for (const l of hold) {
    const n = Math.min(l.units, Math.round(l.units * Math.min(1, share)));
    if (n <= 0) continue;
    l.paid = l.units > 0 ? l.paid * (1 - n / l.units) : 0;
    l.units -= n;
    lost += n;
  }
  for (let i = hold.length - 1; i >= 0; i--) if (hold[i].units <= 0) hold.splice(i, 1);
  return lost;
}

// ------------------------------------------------------------ repairs

/** Hull figure a repair of this part to full restores (its weight times its damage). */
export const partRepairHull = (c: Conditions, part: SubId): number => WEIGHTS[part] * (1 - c[part]);

/** A part's repair priced on the yard's rate per percent of hull (trade.ts repairQuote perPercent). */
export function partRepairCost(c: Conditions, part: SubId, perPercent: number): number {
  return Math.ceil(partRepairHull(c, part) * 100 * perPercent);
}

/** Every part with its condition and effect, for panels and hooks. */
export interface PartLine { id: SubId; name: string; condition: number; effect: string }

export function partLines(c: Conditions): PartLine[] {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const eff: Record<SubId, () => string> = {
    drive: () => (driveFactor(c) <= 0 ? 'no thrust' : driveFactor(c) < 1 ? `thrust ${pct(driveFactor(c))}` : 'full thrust'),
    radiators: () => `rejects ${pct(radiatorFactor(c))}`,
    sensors: () => `range ${pct(sensorFactor(c))}`,
    rcsFore: () => (rcsFactor(c) < 1 ? `thrusters ${pct(rcsFactor(c))}` : 'thrusters full'),
    rcsAft: () => (rcsFactor(c) < 1 ? `thrusters ${pct(rcsFactor(c))}` : 'thrusters full'),
    tanks: () => (leakRate(c) > 0 ? `leaking ${(leakRate(c) * 86400 * 100).toFixed(1)}% a day` : 'tight'),
    hold: () => (c.hold < 1 ? 'hits spill cargo' : 'sound'),
    crew: () => (c.crew < 1 ? 'hits cost lives' : 'sound'),
    port: () => (c.port < PORT_MIN ? 'cannot dock' : 'docks'),
    structure: () => 'frame',
  };
  return SUBSYSTEMS.map((s) => ({ id: s, name: SUB_NAMES[s], condition: c[s], effect: eff[s]() }));
}
