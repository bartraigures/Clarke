// Going to one of your own ships. Pure, DOM-free.
//
// The autopilot (sim/autopilot.ts planLeg) plans to a Body. A ship of the
// fleet coasting on her Kepler rails is given one: a stand-in Body on her
// orbit, with no mass and no sphere of influence, so planLeg treats her as it
// treats a station: a transfer to a berth a little behind (or ahead of) her on
// her own orbit, the side chosen so the path keeps clear of her, then a match
// of velocity there, and Ship.holdStation keeps the two together.
//
// Where she is not coasting, the goal is where she is: the station she is
// docked at, the ground she stands on (the landing autopilot sets down beside
// her), the host whose cradle she rides, the rock she is clamped to.
import { vec3 } from './kepler';
import type { Body } from './system';
import type { Fleet, FleetShip } from './fleet';
import { SHIP_CLASSES } from './shipclass';

/** How far a ship's hull reaches from her centre, m: half her length and a little (the Packet's: 60 m). */
export const shipReach = (fs: FleetShip) => SHIP_CLASSES[fs.cls].length / 2 + 4;

/** The default stand-off from one of your ships, m from her hull: a few hundred metres. */
export const SHIP_STANDOFF = 300;

/** The id a stand-in Body carries: `fleet:` and the ship's fleet id. */
export const SHIP_BODY_PREFIX = 'fleet:';
export const isShipBody = (b: Body): boolean => b.def.kind === 'ship' && b.def.id.startsWith(SHIP_BODY_PREFIX);
export const shipIdOf = (b: Body): string | null => (isShipBody(b) ? b.def.id.slice(SHIP_BODY_PREFIX.length) : null);

const standIns = new WeakMap<FleetShip, Body>();

/**
 * The stand-in Body for a ship coasting on her rails, brought up to date with
 * her orbit now. The same object each time for the same ship, so the planner
 * remembers which side of her it berths on.
 */
export function shipBody(fs: FleetShip): Body {
  const s = fs.ship, P = s.parent;
  const def = {
    id: SHIP_BODY_PREFIX + fs.id, name: fs.name, kind: 'ship' as const, parent: P.def.id,
    mu: 0, radius: shipReach(fs), color: 0xffffff, elements: { ...s.el },
  };
  let b = standIns.get(fs);
  if (!b) {
    b = { def, parent: P, children: [], orbitMu: P.def.mu, soi: 0, pos: vec3(), vel: vec3(), relPos: vec3(), relVel: vec3() };
    standIns.set(fs, b);
  }
  b.def = def;
  b.parent = P;
  b.orbitMu = P.def.mu; // she feels her parent's pull alone, as the ship meeting her does
  Object.assign(b.relPos, s.r);
  Object.assign(b.relVel, s.v);
  b.pos.x = P.pos.x + s.r.x; b.pos.y = P.pos.y + s.r.y; b.pos.z = P.pos.z + s.r.z;
  b.vel.x = P.vel.x + s.v.x; b.vel.y = P.vel.y + s.v.y; b.vel.z = P.vel.z + s.v.z;
  return b;
}

/** Where to go to meet a ship of the fleet. `ship` is the one to meet in the end (a carried ship's host). */
export type ShipGoal =
  /** Coasting: her stand-in Body. */
  | { kind: 'orbit'; ship: FleetShip; body: Body }
  /** Docked: the station. */
  | { kind: 'station'; ship: FleetShip; body: Body }
  /** Standing on the ground: a low orbit round it, then down beside her (degrees). */
  | { kind: 'ground'; ship: FleetShip; body: Body; lat: number; lon: number }
  /** Clamped to a rock, or inside a habitat: the body itself. */
  | { kind: 'body'; ship: FleetShip; body: Body }
  | { kind: 'none'; ship: FleetShip; reason: string };

/** How far from a landed ship the landing autopilot sets down, m: clear of her legs and her blast. */
export const BESIDE = 400;

/** Where to go to meet ship fs (not the flown one). */
export function shipGoal(fleet: Fleet, fs: FleetShip, depth = 0): ShipGoal {
  if (fs.carriedBy) {
    const host = fleet.byId(fs.carriedBy);
    if (!host || depth > 4) return { kind: 'none', ship: fs, reason: `${fs.name}'s host is not to be found` };
    return shipGoal(fleet, host, depth + 1);
  }
  const s = fs.ship;
  if (s.crashed) return { kind: 'none', ship: fs, reason: `${fs.name} is a wreck` };
  if (s.docked) return { kind: 'station', ship: fs, body: s.docked.station };
  if (s.habitat) return { kind: 'body', ship: fs, body: s.habitat };
  if (s.landed?.clamped) return { kind: 'body', ship: fs, body: s.parent };
  if (s.landed) {
    // A little north of her (south, near the north pole), on the same ground.
    const R = s.landed.groundRadius || s.parent.def.radius;
    const dLat = ((BESIDE / R) * 180) / Math.PI;
    const lat = s.landed.lat + (s.landed.lat + dLat > 89 ? -dLat : dLat);
    return { kind: 'ground', ship: fs, body: s.parent, lat, lon: s.landed.lon };
  }
  return { kind: 'orbit', ship: fs, body: shipBody(fs) };
}

/** A ship the flown one can be sent to, for the Go to menu. */
export interface ShipToMeet {
  /** Her place in the fleet. */
  i: number;
  id: string;
  name: string;
  /** Her class's name. */
  cls: string;
  /** Where she is, in words (Fleet.where). */
  where: string;
  /** On arrival the flown pinnace can go on to dock on this ship's cradle (hers, or her host's). */
  cradle: boolean;
}

/**
 * The fleet's other ships that the flown one can be sent to: all but herself
 * and any riding her own cradle, in this star system (`inSystem` says which
 * bodies are), and not wrecked.
 */
export function shipsToMeet(fleet: Fleet, inSystem: (b: Body) => boolean): ShipToMeet[] {
  const me = fleet.current;
  const out: ShipToMeet[] = [];
  fleet.ships.forEach((fs, i) => {
    if (fs === me || fs.carriedBy === me.id) return;
    const g = shipGoal(fleet, fs);
    if (g.kind === 'none' || !inSystem(fs.ship.parent)) return;
    const host = g.ship;
    const cradle = SHIP_CLASSES[me.cls].cradleRefusal === null && g.kind !== 'ground' && g.kind !== 'body'
      && fleet.freeSlot(host, me.cls) !== null;
    out.push({ i, id: fs.id, name: fs.name, cls: SHIP_CLASSES[fs.cls].name, where: fleet.where(fs), cradle });
  });
  return out;
}
