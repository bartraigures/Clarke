// Cargo and the ship's tanks: how a laden hold changes the Packet's drive and
// delta-v, and fuel bought for a laden ship. Pure, DOM-free.
//
// The tanks hold a fixed mass of propellant. ship.ts keeps them as delta-v
// (dvCapacity on full tanks, dvSpent since they were filled), which for a ship
// of fixed dry mass is the same thing. Cargo changes the dry mass, so when it
// comes aboard or goes ashore the capacity changes and dvSpent is recomputed so
// that the propellant aboard, a fraction of full tanks by mass, is unchanged:
// nothing is created or destroyed, and ship.propellant (the gauge) reads the
// same before and after.
import { PACKET_DRY_MASS, PACKET_TANK, buyFuel, dvSpentAt, fuelQuote, loadedPerformance, tankFraction, type Economy, type FuelQuote, type Tank } from './trade';

/** The fields of a Ship that cargo changes. */
export interface Loadable extends Tank {
  accel: number;
}

/** Drive acceleration and full-tank delta-v with this much cargo aboard. Exactly the unladen figures for an empty hold. */
export function loadedFigures(cargoTonnes: number, baseAccel: number): { dvCapacity: number; accel: number } {
  if (!(cargoTonnes > 0)) return { dvCapacity: PACKET_TANK.dvCapacity, accel: baseAccel };
  const p = loadedPerformance(cargoTonnes);
  return { dvCapacity: p.dvCapacity, accel: baseAccel * p.accelFactor };
}

/** Cargo has come aboard or gone ashore: new capacity and drive, the same propellant. */
export function applyCargo(s: Loadable, cargoTonnes: number, baseAccel: number): void {
  const f = tankFraction(s);
  const L = loadedFigures(cargoTonnes, baseAccel);
  s.accel = L.accel;
  if (L.dvCapacity === s.dvCapacity) return;
  s.dvCapacity = L.dvCapacity;
  s.dvSpent = f >= 1 ? 0 : dvSpentAt(s, f);
}

/**
 * Set capacity and drive for the cargo without touching dvSpent: for a ship
 * just restored from a save, whose dvSpent was saved with this cargo aboard.
 */
export function setLoaded(s: Loadable, cargoTonnes: number, baseAccel: number): void {
  const L = loadedFigures(cargoTonnes, baseAccel);
  s.accel = L.accel;
  s.dvCapacity = L.dvCapacity;
}

/** A hull's unladen tanks and dry mass, tonnes (the Packet's unless given: src/sim/shipclass.ts). */
export interface HullTanks { tank: Tank; dryMass: number }
const PACKET_HULL: HullTanks = { tank: PACKET_TANK, dryMass: PACKET_DRY_MASS };

/**
 * fuelQuote / buyFuel for a ship that may be laden. The model prices fuel by
 * propellant mass for the hull's unladen tanks, so the ship's tanks are put
 * to it as the unladen tanks at the same fraction by mass, and the answer is
 * turned back into the laden ship's dvSpent (and delta-v restored).
 */
export function shipFuel(econ: Economy, stationId: string, t: number, s: Tank, fill = 1, commit = false, hull: HullTanks = PACKET_HULL): FuelQuote {
  const laden = s.dvCapacity !== hull.tank.dvCapacity || s.exhaustVelocity !== hull.tank.exhaustVelocity;
  const go = commit ? buyFuel : fuelQuote;
  if (!laden) return go(econ, stationId, t, { dvCapacity: s.dvCapacity, dvSpent: s.dvSpent, exhaustVelocity: s.exhaustVelocity }, fill, hull.dryMass);
  const f = tankFraction(s);
  const unladen: Tank = { ...hull.tank, dvSpent: f >= 1 ? 0 : dvSpentAt(hull.tank, f) };
  const q = go(econ, stationId, t, unladen, fill, hull.dryMass);
  const dvSpent = q.to >= 1 ? 0 : Math.min(s.dvSpent, dvSpentAt(s, q.to));
  const dvRestored = Math.max(0, s.dvSpent - dvSpent);
  return { ...q, dvSpent, dvRestored, perKms: dvRestored > 0 ? q.cost / (dvRestored / 1000) : 0 };
}
