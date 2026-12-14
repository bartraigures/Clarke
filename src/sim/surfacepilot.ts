// The landing autopilot. Like the docking autopilot (dockpilot.ts) it flies
// the ship through her own controls, a few times a second: the main drive's
// throttle, and the attitude thrusters to swing the nose (the drive's axis)
// where the guidance asks. The guidance itself is src/sim/surface.ts
// (guideDescent, guideAscent); this file only drives the ship with it.
//
// Landing, from a low, roughly circular orbit:
//   align     a plane-change burn flown on rails as an ordinary planned burn:
//             for a site on the equator, when the orbit is not equatorial, at
//             the next equator crossing, so the ground track passes over the
//             site on every orbit; for a site off the equator (generated
//             bases lie within 3 deg of it), when the ground track will miss
//             it at the braking start, the least plane change that puts the
//             site in the orbit's plane at that moment (the body turns
//             beneath, so the moment is found with the descent's own timing);
//   deorbit .. terminal   guideDescent in free flight;
//   down      the ship's own touchdown rule (ship.ts checkGround) has her.
// A ship already low and slow (hovering) starts straight in `terminal`.
//
// Lifting off to orbit: guideAscent from where she stands (or from where she
// is, as an abort from a descent), east, to a round orbit above the peaks;
// the ship is handed back on rails.
//
// Any body (src/sim/landings.ts): the Moon with its height map and Midbay,
// and every other body a ship can land on, with generated ground and bases.
// The orbit heights, the descent orbit's low point and the braking share come
// from landings.ts descentFor (the Moon's as tuned; others sized to their
// peaks). Bodies the guidance cannot fly are refused with the reason:
// atmospheres (entry is not modelled), no surface, or gravity too strong for
// the autopilot's margin (worldground.ts landability: those may still be
// flown down by hand where they are landable).
import { elementsFromState, apoapsis, periapsis, period, stateAt, vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import { nodeFromDeltaV, type Ship } from './ship';
import type { Body } from './system';
import {
  aimAt, aimAtPad, bodyFrame, deorbitTiming, guideAscent, guideDescent, inertialToFixed, latLon, minSafeOrbitHeight,
  groundRangeTo, guideHoverTo, hoverNeed, noseOf, padLatLon, planAscent, pointFrame, rangeBearing, surfaceReadout, toLocal,
  type Aim, type AscentPhase, type AscentPlan, type DescentPhase, type DescentPlan, type Ground, type Pad, type SurfaceSite, type TerrainRange,
} from './surface';
import { airFloorAt, airLimits, anchorsHold, descentFor, landingRule, siteById, sitesOn, terrainOf as terrainOfDef } from './landings';
import { guideHover, type HoverPhase, type HoverPlan } from './rockpilot';
import { clampRefusal } from './grapple';
import { hullFor, hullReach } from './hulls';
import { AIR_RULES, G0, MATERIALS, SUTTON_GRAVES, airOf, density } from './aero';
import { baseOf, deckOf, deckRefusal, levelOfSite, sideApproach, type DeckLevel, type Float } from './aerostat';

const STEFAN = 5.670374e-8;
import { airSeverity, type AirRating } from './worldground';
import {
  ASCENT_AIR, DEEP, ENTRY, airAscentAxial, ascentFloor, ascentSpeedCap, deepAir, deepClimbNeed, entryCheck, glideSteer, heightOfDensity, trackAt, brakeHeight, entryNeed, guideAirAscent, guideAirBrake, liftTrim, newBank, planDeorbit, rollBank, solveBank, trimAlpha,
  type AirAscentPhase, type AirAscentPlan, type BankState, type EntryPhase, type EntryVehicle,
  modelAir, scaledAir,
} from './entry';

/**
 * Her nose's heating limit on a climb through this body's air (entry.ts
 * ASCENT_AIR.heat, or her nose skin's own radiative limit if lower), for
 * heatFloor and ascentFloor. Null for airless bodies.
 */
function climbHeat(ship: Ship, body: Body): { air: ReturnType<typeof airOf> & object; k: number; rn: number; qMax: number } | null {
  const air = airOf(body.def);
  if (!air) return null;
  const mat = MATERIALS[ship.skinOf('nose')];
  const skin = ENTRY.climbHeat * mat.eps * STEFAN * Math.pow(Math.min(mat.Tmax, 1800), 4);
  return { air, k: SUTTON_GRAVES[air.gas], rn: ship.aero.rn.nose, qMax: Math.min(skin, ASCENT_AIR.heat) };
}

/** The climb's keep-out of the air for guideAscent (thin air: AscentPlan.airKeep), or undefined for airless bodies. */
function ascentKeep(ship: Ship, body: Body): AscentPlan['airKeep'] {
  const heat = climbHeat(ship, body);
  if (!heat) return undefined;
  return {
    floor: (V: number) => ascentFloor(heat, ASCENT_AIR.q, V),
    speedCap: (h: number) => ascentSpeedCap(heat, ASCENT_AIR.q, h),
  };
}

/** Why the landing autopilot will not take down a ship whose legs the air tore off (Ship.legsLost). */
export const LEGLESS = 'Her landing legs were torn off in the air: the landing autopilot will not set her down without them (a yard\'s full repair fits new ones). By hand she comes down on her base, and it costs hull';

// ---------- what stands where ----------

/** Highest and lowest ground of a body (for safe orbit heights): the Moon's measured; others' generated (landings.ts). */
export const terrainOf = (b: Body): TerrainRange => terrainOfDef(b.def);

/**
 * May the landing (or climbing) autopilot fly at this body? Null if so, else
 * why not, for the pilot: no ground, an atmosphere, or gravity too strong
 * for the guidance's margin (then she can still be flown by hand).
 */
/** A pull in g, readable from a pebble's to a giant's (0.00009 g, 0.17 g, 2.5 g). */
export const gees = (a: number): string => {
  const g = a / 9.81;
  return `${g >= 0.1 ? g.toFixed(2) : g.toPrecision(2)} g`;
};

export function autopilotRefusal(body: Body, accel: number, rating: AirRating = 'thin'): string | null {
  const rule = landingRule(body.def, accel, rating);
  const name = body.def.name;
  if (rule.needsAtmosphere) return `${name} has a thick atmosphere, and she is not rated for it: ${rule.reason.replace(/^[a-z]+ air: /, '')}`;
  if (!rule.landable) return `No landing on ${name}: ${rule.reason}`;
  if (!rule.autopilot) {
    // No thrust at all (drive out, tanks dry, or not known): that, not the world's pull, is the reason.
    if (!(accel > 0)) return `She has no thrust to land with${accel === 0 ? '' : ' (her drive figures are unknown)'}: the landing autopilot needs her drive (repair it, or refuel)`;
    return `${name} pulls ${gees(rule.gravity)}, more than half her thrust (${gees(accel)}), too much for the landing autopilot: fly her down by hand (r)`;
  }
  // Air she is rated for, fast or deep and slow (Titan): whether this ship can come down through it
  // now is the physics' to say (entry.ts entryCheck, when the landing is asked for).
  return null;
}

/**
 * Why the landing or climbing autopilot will not fly a ship with another on
 * her cradle (Ship.carrying): the cradle holds a pinnace for spaceflight, not
 * through a tail-first landing with her hanging sideways off the keel.
 */
export const cradleRefusal = (carried: string, what: 'a landing' | 'a lift-off'): string =>
  `Launch ${carried} first (6: fleet, launch), or dock at a station and stow her there (6: stow): the cradle can't carry her through ${what}`;

/**
 * Delta-v the autopilot wants in hand before it starts down from an orbit of
 * radius r (the orbit's speed, gravity and steering losses, the last hover:
 * about 8% and 150 m/s), and before it lifts off for an orbit `height` up
 * (12% and 100 m/s), m/s. The landers' 10 km/s tanks hold a few km/s, so
 * these are real limits (the torch ships never meet them).
 */
export const descentNeed = (body: Body, r: number): number => 1.08 * Math.sqrt(body.def.mu / r) + 150;
export const ascentNeed = (body: Body, height: number): number => 1.12 * Math.sqrt(body.def.mu / (body.def.radius + height)) + 100;
const kms = (v: number) => `${(v / 1e3).toFixed(1)} km/s`;

/**
 * Pads with a surface shuttle parked on them (drawn by main.ts): the
 * autopilot never picks them, and coming down on one is a crash.
 */
export const PARKED: Record<string, Record<string, string>> = { midbay: { '4': 'the shuttle parked on pad 4' } };

/**
 * What stands on a pad, if anything: a parked shuttle (PARKED), or whatever else the game knows of (main.ts sets
 * `PAD_USE.others`: the player's own ships standing there). The autopilot never picks a taken pad.
 */
export const PAD_USE: {
  others: (site: SurfaceSite, pad: Pad) => string | null;
  /** How long until a taken pad comes free, s, if known (main.ts: NPC ships' stays, nearfield.ts padFreeAt). */
  freeIn: (site: SurfaceSite, pad: Pad) => number | null;
} = { others: () => null, freeIn: () => null };
export const padTaken = (site: SurfaceSite, pad: Pad): string | null => PARKED[site.id]?.[pad.id] ?? PAD_USE.others(site, pad);

/** A site's pads with nothing standing on them. */
export const freePads = (site: SurfaceSite): Pad[] => site.pads.filter((p) => !padTaken(site, p));

/** What is parked at (lat, lon), if anything: for Ship.obstacle. Anything within 30 m of a parked shuttle's centre. */
export function parkedAt(bodyId: string, lat: number, lon: number): string | null {
  for (const site of sitesOn(bodyId)) {
    const parked = PARKED[site.id];
    if (!parked) continue;
    for (const pad of site.pads) {
      if (!parked[pad.id]) continue;
      const p = padLatLon(site, pad);
      if (rangeBearing(p.lat, p.lon, lat, lon, site.groundRadius).range < 30) return parked[pad.id];
    }
  }
  return null;
}

// ---------- the autopilot ----------

export type SurfaceTarget = { kind: 'pad'; site: string; pad: string } | { kind: 'point'; lat: number; lon: number };
/** slide: hovering along a path of points (a floating station's decks: Aim.side). */
export type SurfacePhase = 'align' | DescentPhase | AscentPhase | HoverPhase | EntryPhase | AirAscentPhase | 'slide';

/** A hover path (SurfacePilot, Aim.side): points in the aim's local axes (m east, north; z her feet's height over the aim's ground), each with its tolerance, m; then the terminal descent, or the climb's rise. */
export interface HoverPath {
  pts: { x: number; y: number; z: number; tol: number }[];
  i: number;
  then: 'terminal' | 'rise';
}

/**
 * Does a landing here fly an entry (entry.ts) rather than a powered descent
 * from orbit? Air thicker than thin, for a ship with a lifting entry (rated
 * 'thick': the lighter), fast (Earth) or deep and slow (Titan: entry.ts
 * DEEP). A ship rated 'mild' (the Packet) comes down through deep, slow air
 * on her drive (guideDescent, the air's drag fed in), and climbs out of it
 * as the lighter does (climbsThroughAir).
 */
export const fliesEntry = (body: Body, ship: Ship): boolean => {
  const sev = airSeverity(body.def);
  return (sev === 'thick' || sev === 'mild') && ship.airRating === 'thick' && !!airOf(body.def);
};

/**
 * Does a climb from here fly the air ascent (entry.ts guideAirAscent)? For
 * a ship that flies entries there, and for any ship rated for the air on a
 * world with deep air (DEEP): through Titan's 1.5 bar a vacuum-style climb
 * meets 100 kPa and burns her nose.
 */
export const climbsThroughAir = (body: Body, ship: Ship): boolean =>
  fliesEntry(body, ship) || (deepAir(body) && ship.airRating !== 'thin' && !!airOf(body.def));

/** The autopilot's progress as plain data, for the save. */
export interface SurfacePilotSnap {
  /** clamp: coming down nose first to clamp on with the rock grapple (src/sim/grapple.ts). */
  mode: 'land' | 'ascend' | 'clamp';
  /** For a clamp: the line she comes down along (rockpilot.ts HoverPlan.line). */
  line?: 'radial' | 'axis' | 'normal';
  body: string;
  phase: SurfacePhase;
  tf: number | null;
  target: SurfaceTarget | null;
  aim: Aim | null;
  periapsis: number | null;
  ascent: { normal: Vec3; radius: number; groundRadius: number; accel: number } | null;
  aligns: number;
  /** A landing through air (entry.ts): her trim angle, the bank guidance, and the airbrake's arrival time. */
  entry?: { alpha: number; bank: BankState; planned: boolean; tf: number | null; k?: number; glide?: number };
  /** A climb through air (entry.ts guideAirAscent). */
  airAscent?: Omit<AirAscentPlan, 'body'>;
  /** A hover path being flown (a floating station's decks). */
  path?: HoverPath;
}

/** The climb flown ahead (climbAhead): how it ended, what it took, and how high she got. */
export interface ClimbAhead {
  ok: boolean;
  /** Delta-v used, and left at the end, m/s. */
  used: number;
  left: number;
  /** Her tanks ran dry on the way. */
  dry: boolean;
  /** How it ended: 'orbit', or why not. */
  end: string;
  /** The highest she got over the mean radius, m. */
  top: number;
}

/** A climb flown ahead stops after this long, s (an air climb takes minutes; a deep one an hour or two). */
const AHEAD_MAX = 6 * 3600;
/** A climb is flown only with this share of what it takes to spare, at least (and CLIMB_SPARE_MIN m/s). */
export const CLIMB_SPARE = 0.01;
const CLIMB_SPARE_MIN = 30;

/**
 * Fly the climb to orbit through a world's air ahead of time on a copy of her
 * (Ship.twin), with the guidance and physics the real one will have: what it
 * takes from her tanks and whether she gets there (`full`: on full tanks). No
 * formula has to guess at an air it was not made for.
 */
export function climbAhead(ship: Ship, body: Body, height = ASCENT_HEIGHT, full = false): ClimbAhead {
  const twin = ship.twin();
  if (full) twin.refuel();
  const dv0 = twin.dvLeft, R = body.def.radius;
  let p: SurfacePilot;
  try {
    p = SurfacePilot.ascend(twin, body, height, false);
  } catch (e) {
    return { ok: false, used: 0, left: dv0, dry: false, end: (e as Error).message, top: 0 };
  }
  const t0 = twin.t;
  let top = 0;
  while (!p.done && !twin.crashed && twin.t - t0 < AHEAD_MAX) {
    p.flyTo(twin.t + 30);
    top = Math.max(top, len(twin.r) - R);
  }
  const ok = p.done && !p.failed && !twin.crashed;
  const dry = !ok && twin.dvLeft <= 1;
  const end = ok ? 'orbit' : twin.crashed ? (twin.wreckedOn ?? twin.touchdown?.reason ?? 'lost') : p.done ? p.failed || p.status : 'still not in orbit after hours';
  return { ok, used: dv0 - twin.dvLeft, left: twin.dvLeft, dry, end, top };
}

/**
 * Why the climb through air should not start (climbAhead flown first), with
 * the figures; null: go. `deep`: say it is the world's deep air.
 */
export function climbRefusal(ship: Ship, body: Body, height = ASCENT_HEIGHT, deep = false): string | null {
  const name = body.def.name;
  const air = deep ? ` (${name}'s deep air: a slow climb through it, drag and gravity both)` : ` through ${name}'s air`;
  const refuel = 'Refuel here first (b), if there is a base';
  const a = climbAhead(ship, body, height);
  const km = (m: number) => `${(m / 1e3).toFixed(m < 10e3 ? 1 : 0)} km`;
  if (a.ok) {
    if (a.left >= Math.max(CLIMB_SPARE * a.used, CLIMB_SPARE_MIN)) return null;
    return `Not enough propellant to reach orbit with any to spare: flown ahead, the climb${air} takes ${(a.used / 1e3).toFixed(2)} km/s, she has ${(ship.dvLeft / 1e3).toFixed(2)} km/s. ${refuel}`;
  }
  if (a.dry) {
    const f = ship.dvLeft < ship.dvCapacity - 1 ? climbAhead(ship, body, height, true) : a;
    if (f.ok) return `Not enough propellant to reach orbit: the climb${air} takes about ${kms(f.used)}, she has ${kms(ship.dvLeft)}. ${refuel}`;
    return `Not enough propellant to reach orbit, even on full tanks: flown ahead, the climb${air} runs her dry ${km(f.top)} up (she holds ${kms(ship.dvCapacity)}${ship.loadKg > 0 ? `, laden ${(ship.loadKg / 1e3).toFixed(0)} t: lighter, she might` : ''}). Fly her up by hand (r) at your own risk`;
  }
  return `The climbing autopilot cannot take her up${air}: flown ahead, it ends ${km(a.top)} up (${a.end}). Fly her up by hand (r) at your own risk`;
}

/** An orbit to climb to must lie inside this share of the body's sphere of influence. */
const SOI_SHARE = 0.8;

/** Seconds between control decisions under power. */
export const SURFACE_TICK = 0.1;
/** Fastest the nose is swung, rad/s (as the docking autopilot, and as surface.test.ts assumes). */
const MAX_TURN = 0.05;
/** An orbit counts as equatorial within this, rad. */
const EQUATORIAL = 0.2 * Math.PI / 180;
/** A site off the equator: the ground track may pass this far from it at the braking start, m (the braking takes out the rest). */
export const TRACK_MISS = 2000;
/** Starting a landing from inside a world's air (below its top), the most her track may miss the site at the deorbit's end, m: the entry's bank steers out that much, no plane change is flown. */
export const IN_AIR_REACH = 20e3;
/** Not lined up by the autopilot (SurfacePilot.lineUp): a later orbit over the site is waited for only within this many orbits or this long, s, whichever is longer. */
export const LATER_PASS_WAIT = { orbits: 2, time: 3 * 3600 };
/** The largest plane change the autopilot will plan to bring a ground track over a point (not a base: any for those), rad. */
const MAX_PLANE_CHANGE = 10 * Math.PI / 180;
/**
 * From a floating station's deck (sim/aerostat.ts) the climb's pitch schedule
 * runs this far over the deck before the burn takes over, m (from the ground,
 * ENTRY.turnTop's 10 km): she starts in air as thick as a low Earth sky but
 * slow, and must be well up and over before the burn's steering can take her.
 */
export const DECK_TURN_TOP = 35e3;
/** Default height of the orbit the ascent makes for, m above the mean radius (at least 10 km above the safe height). */
export const ASCENT_HEIGHT = 50e3;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const D = Math.PI / 180;
/** The climb through air pitches over until her motion is this far off the vertical, rad (entry.ts guideAirAscent). */
const AIR_KICK = 4 * D;
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => { const m = len(a) || 1; return vec3(a.x / m, a.y / m, a.z / m); };
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * The way out from a floating station's deck where she stands (Aim.side):
 * up to her hover height, across to the nearest landing spot (inside the
 * rim, clear of the lines), out from under the deck above to the point
 * beside the stack; the aim is that spot, with its side approach.
 */
export function deckExit(f: Float, lv: DeckLevel, lat: number, lon: number): { aim: Aim; path: HoverPath } {
  const site = lv.site;
  const rb = rangeBearing(site.lat, site.lon, lat, lon, site.groundRadius);
  const e0 = rb.range * Math.sin(rb.bearing * D), n0 = rb.range * Math.cos(rb.bearing * D);
  let pad = site.pads[0];
  for (const p of site.pads) if (Math.hypot(p.east - e0, p.north - n0) < Math.hypot(pad.east - e0, pad.north - n0)) pad = p;
  const sa = sideApproach(f, lv, pad);
  const aim: Aim = { ...aimAtPad(site, pad), gate: sa.gate, side: { via: sa.via, hover: sa.hover, climb: sa.climb } };
  const path: HoverPath = {
    pts: [{ x: e0 - pad.east, y: n0 - pad.north, z: sa.hover, tol: 4 }, { x: 0, y: 0, z: sa.hover, tol: 6 }, { ...sa.via, z: sa.hover, tol: 8 }],
    i: 0, then: 'rise',
  };
  return { aim, path };
}

/** Where a target is, and what to call it. */
export function resolveTarget(target: SurfaceTarget, body: Body, ship: Ship): { aim: Aim; name: string } {
  if (target.kind === 'pad') {
    // A floating station's deck (sim/aerostat.ts): its site, in the deck frame `body` turns with.
    const deck = deckOf(body);
    const lv = deck ? levelOfSite(deck, target.site) : null;
    const s0 = lv ? lv.site : siteById(target.site);
    const site = s0 && s0.body === body.def.id ? s0 : undefined;
    const pad = site?.pads.find((p) => p.id === target.pad);
    if (!site || !pad) throw new Error(`No pad ${target.pad} at ${target.site} on ${body.def.name}`);
    const aim = aimAtPad(site, pad);
    // A deck: in from the side (Aim.side), the airbrake ending beside the stack, over the top deck.
    if (deck && lv) {
      const sa = sideApproach(deck, lv, pad);
      return { aim: { ...aim, gate: sa.gate, side: { via: sa.via, hover: sa.hover, climb: sa.climb } }, name: `${site.name} spot ${pad.id}` };
    }
    return { aim, name: `${site.name} pad ${pad.id}` };
  }
  const ground = ship.groundOf(body);
  const aim = ground ? aimAt(target.lat, target.lon, ground) : { lat: target.lat, lon: target.lon, groundRadius: body.def.radius };
  return { aim, name: `${Math.abs(target.lat).toFixed(2)}°${target.lat >= 0 ? 'N' : 'S'} ${Math.abs(target.lon).toFixed(2)}°${target.lon >= 0 ? 'E' : 'W'}` };
}

/** The free pad a ship in this orbit comes to first: the westernmost for an eastward orbit, the easternmost for a westward one. */
export function choosePad(site: SurfaceSite, ship: Ship, body: Body): Pad | null {
  const pads = freePads(site);
  if (!pads.length) return null;
  const east = dot(cross(ship.r, ship.v), bodyFrame(body, ship.t).z) >= 0;
  return [...pads].sort((a, b) => (east ? a.east - b.east : b.east - a.east) || a.id.localeCompare(b.id))[0];
}

/** Why no pad will do at a site: what stands on (or is due at) each. */
export function noFreePad(site: SurfaceSite): string {
  const why = site.pads.map((p) => `pad ${p.id}: ${padTaken(site, p) ?? 'free'}`).join('; ');
  const soon = Math.min(...site.pads.map((p) => PAD_USE.freeIn(site, p) ?? Infinity));
  const wait = Number.isFinite(soon) ? `, or wait: a pad frees in about ${soon < 5400 ? `${Math.max(1, Math.round(soon / 60))} min` : `${Math.round(soon / 3600)} h`}` : ', or wait';
  return `No free pad at ${site.name} (${why}). Land beside the base instead (2: land here)${wait}`;
}

/**
 * The pad to land on at a site: the one asked for if it is free, else the
 * free one choosePad gives (with a note saying why the asked one was passed
 * over), or a refusal when every pad is taken.
 */
export function padFor(site: SurfaceSite, ship: Ship, body: Body, askedId?: string): { pad: Pad; note: string | null } | { refusal: string } {
  const asked = askedId ? site.pads.find((p) => p.id === askedId) ?? null : null;
  const taken = asked ? padTaken(site, asked) : null;
  if (asked && !taken) return { pad: asked, note: null };
  const pad = choosePad(site, ship, body);
  if (!pad) return { refusal: noFreePad(site) };
  return { pad, note: taken ? `Pad ${asked!.id} has ${taken} on it: landing on pad ${pad.id} instead` : null };
}

/**
 * "Land here": from orbit, the ground point the orbit will be over three
 * quarters of a turn from now (the soonest a descent can be flown down to
 * it); from low, slow flight, the point below, plus the distance it takes to
 * stop the drift.
 */
export function landHereTarget(ship: Ship, body: Body): SurfaceTarget {
  const mu = body.def.mu;
  const ground = ship.groundOf(body);
  const read = ground ? surfaceReadout(body, ship.t, ship.r, ship.v, ship.q, ground, { accel: ship.accel }) : null;
  if (read && read.altitude < 15e3 && read.vHoriz < 60) {
    const ahead = read.stopDistance;
    const R = body.def.radius;
    const d = ahead / R, b = (read.track * Math.PI) / 180, la = (read.lat * Math.PI) / 180, lo = (read.lon * Math.PI) / 180;
    const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
    const lon2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2));
    return { kind: 'point', lat: (lat2 * 180) / Math.PI, lon: ((((lon2 * 180) / Math.PI) + 540) % 360) - 180 };
  }
  const el = elementsFromState(ship.r, ship.v, mu, ship.t);
  const tAhead = ship.t + 0.75 * (el.e < 1 ? period(el.a, mu) : 3600);
  const r = vec3();
  stateAt(el, mu, tAhead, r);
  const ll = latLon(inertialToFixed(body, tAhead, r).r);
  return { kind: 'point', lat: ll.lat, lon: ll.lon };
}

export class SurfacePilot {
  phase: SurfacePhase;
  status = '';
  /** Finished: landed, in orbit, or given up (see failed). */
  done = false;
  /** Why it gave up, if it did. */
  failed = '';
  /** Seconds in which nothing is expected to happen (drive off, nose steady): main.ts may warp up to this. */
  idle = 0;
  /** Where she is to come down (landing). */
  aim: Aim | null = null;
  /** What to call it. */
  name = '';
  private tf: number | undefined;
  private descent: DescentPlan | null = null;
  private ascent: AscentPlan | null = null;
  private aligns = 0;
  /**
   * Waiting on rails (phase 'align') until then for a later orbit whose ground
   * track passes over the site at the braking start (laterPass): no plane
   * change. Not saved: a restored pilot looks again.
   */
  private holdUntil = -Infinity;
  /** A hold has been used: on to the ordinary plane change if the pass did not line up after all. */
  private held = false;
  /**
   * The orbit was lined up over the site (the autopilot's Pass over,
   * sim/overfly.ts): the pass it was lined up for is waited for, however far
   * off (laterPass). Otherwise a later orbit is waited for only within
   * LATER_PASS_WAIT.
   */
  private lineUp = false;
  /** dvSpent when the last plane change over the site was planned (null: none yet), and how many in a row went unflown. */
  private alignDv: number | null = null;
  private unflown = 0;
  /** On a small rock (landings.ts anchorsHold): the hover guidance's plan (rockpilot.ts) instead of a descent orbit. */
  private hover: HoverPlan | null = null;
  /** A hover path (Aim.side: in under a floating station's deck, or out from it). */
  private path: HoverPath | null = null;
  /** For a clamp: the line she comes down along. */
  private line: 'radial' | 'axis' | 'normal' = 'radial';
  /** A landing through air (entry.ts): trim angle, bank guidance, deorbit planned yet, airbrake arrival time. */
  /** k: the density filter, measured over modelled (her accelerometers read the air's push; the predictions scale by it). */
  /** glide: deep air, slow: the trim angle flown now (entry.ts glideSteer), rad. */
  private entry: { alpha: number; bank: BankState; planned: boolean; tf: number | undefined; k?: number; glide?: number } | null = null;
  /** A climb through air (entry.ts). */
  private airAscent: AirAscentPlan | null = null;
  /** The landing's safeguard (neverIntoGround): pulling up now, how many times it has, and the hover throttle it leaves her on if it gave up. */
  private pulling = false;
  pullUps = 0;
  private hoverOnGiveUp = 0;
  /**
   * Deep air (entry.ts DEEP): the next time the guidance acts in the powered
   * phases (airbrake, terminal). Between, she holds her commands; so the
   * guidance acts at the same moments whatever the frames (the time warp)
   * cut the flight into.
   */
  private nextAct = -Infinity;
  /** The hover path being flown has been checked against her tanks (tooFar); not saved, so a restored one is checked again. */
  private pathChecked = false;

  /**
   * About to hover to the aim (the terminal descent, or a floating station's
   * side approach) from where she is, changing height by dz m: the reason it
   * cannot be done, or null. Generic (any world, any aim): the ground
   * distance to the aim against what her tanks have left (surface.ts
   * hoverNeed). An entry that ends far from its aim, or a pilot started low
   * and far off, is refused here rather than hovering thousands of km.
   */
  private tooFar(dz: number): string | null {
    const ship = this.ship;
    const across = groundRangeTo(this.body, this.aim!, ship.t, ship.r);
    const need = hoverNeed(this.body.def.mu / dot(ship.r, ship.r), across, dz);
    if (need <= ship.dvLeft) return null;
    const where = across < 10e3 ? `${(across / 1e3).toFixed(1)} km` : `${Math.round(across / 1e3).toLocaleString('en')} km`;
    return `${where} from ${this.name}: too far to hover there on what is left in her tanks (about ${kms(need)}; she has ${kms(ship.dvLeft)}). Climb to orbit first (3)`;
  }

  /** Give up with the reason (main.ts says it; the pilot has her). */
  private giveUp(why: string): void {
    this.done = true;
    this.failed = why;
    this.status = why;
    this.idle = 0;
  }

  /** Deep air, powered and between the guidance's moments: carry on to the next (or the frame's end). True if it did. */
  private holdDeep(t: number): boolean {
    if (!this.entry || !deepAir(this.body) || this.ship.t >= this.nextAct - 1e-6) return false;
    this.ship.advance(Math.min(t, this.nextAct));
    if (this.ship.landed && this.mode === 'land') {
      this.phase = 'down';
      this.finish(this.ship.touchdown ? `Down: ${this.ship.touchdown.reason}` : `Down at ${this.name}`);
    }
    return true;
  }

  /** Advance by one guidance tick (deep air: and mark the next moment the guidance acts). */
  private tickTo(t: number, tick: number): void {
    if (this.entry && deepAir(this.body)) this.nextAct = this.ship.t + tick;
    this.ship.advance(Math.min(t, this.ship.t + tick));
  }

  private constructor(
    readonly ship: Ship,
    readonly body: Body,
    readonly mode: 'land' | 'ascend' | 'clamp',
    readonly target: SurfaceTarget | null,
    phase: SurfacePhase,
  ) {
    this.phase = phase;
  }

  /**
   * Take the ship down to a target. Throws an Error with a message for the
   * pilot if it cannot be done from where she is.
   */
  static land(ship: Ship, body: Body, target: SurfaceTarget, lineUp = false): SurfacePilot {
    if (ship.crashed) throw new Error('Ship lost');
    if (ship.parent !== baseOf(body)) throw new Error(`Not near ${body.def.name}`);
    if (ship.landed) throw new Error('Already down: lift off first');
    if (ship.docked) throw new Error('Undock first');
    if (ship.noLanding) throw new Error(ship.noLanding);
    if (ship.carrying) throw new Error(cradleRefusal(ship.carrying, 'a landing'));
    if (ship.legs && ship.legsLost) throw new Error(LEGLESS);
    const deck = deckOf(body);
    const refused = deck ? deckRefusal(ship, deck) : autopilotRefusal(body, ship.accel, ship.airRating);
    if (refused) throw new Error(refused);
    const ground = ship.groundOf(body);
    if (!ground) throw new Error(`No ground model for ${body.def.name}`);
    const { aim, name } = resolveTarget(target, body, ship);
    if (fliesEntry(body, ship)) return SurfacePilot.landThroughAir(ship, body, target, aim, name, lineUp);
    // A heritage site (Tranquility Base, Apollo 12, 14): an aim within 2 km of it is flown, with a warning (main.ts startSurface, sim/heritage heritageCaution).
    if (anchorsHold(body.def)) {
      // A small rock: hover down to it on the thrusters (rockpilot.ts), from anywhere near it.
      const p = new SurfacePilot(ship, body, 'land', target, 'approach');
      p.aim = aim;
      p.name = name;
      p.hover = hoverPlan(ship, body, aim, ground, false);
      p.begin();
      return p;
    }
    const mu = body.def.mu, R = body.def.radius, terrain = terrainOf(body);
    const read = surfaceReadout(body, ship.t, ship.r, ship.v, ship.q, ground, { accel: ship.accel });
    let phase: SurfacePhase;
    let hold: number | null = null;
    if (read.altitude < 15e3 && read.vHoriz < 60) {
      // Low and slow: straight down to it.
      const off = rangeBearing(read.lat, read.lon, aim.lat, aim.lon, R).range;
      if (off > 3000) throw new Error(`${name} is ${(off / 1e3).toFixed(1)} km away: too far to hover across; climb to orbit first`);
      const need = hoverNeed(mu / dot(ship.r, ship.r), off, read.altitude);
      if (need > ship.dvLeft) throw new Error(`${name} is ${(off / 1e3).toFixed(1)} km away: too far to hover there on what is left in her tanks (about ${kms(need)}; she has ${kms(ship.dvLeft)}); climb to orbit first`);
      phase = 'terminal';
    } else {
      const el = elementsFromState(ship.r, ship.v, mu, ship.t);
      const safe = R + terrain.max + 2000;
      // Low: within 600 km, or (a world with deep air: Titan's reaches 1,100 km) within 600 km of its parking orbit.
      const top = Math.max(600e3, (airLimits(body.def)?.orbit ?? 0) + 600e3);
      if (!(el.e < 0.1 && periapsis(el) > safe && apoapsis(el) < R + top)) {
        throw new Error(`Needs a low, round orbit round ${body.def.name} (above ${((safe - R) / 1e3).toFixed(0)} km, below ${(top / 1e3).toFixed(0)} km)`);
      }
      // Air (a ship coming down on her drive): from an orbit clear of it. Waiting inside it, drag pulls her down
      // off the descent's timing (from 100 km over Mars she came down nose first at 560 m/s); the descent's own
      // coast meets the air only at its low point, where she holds her height until the braking (surface.ts).
      const air = airOf(body.def);
      if (air && periapsis(el) < R + air.top) {
        const lim = airLimits(body.def)!;
        throw new Error(`Her orbit dips into ${body.def.name}'s air (down to ${((periapsis(el) - R) / 1e3).toFixed(0)} km; it reaches ${(air.top / 1e3).toFixed(0)} km), and drag would take her off the descent's plan: raise her orbit to ${(lim.orbit / 1e3).toFixed(0)} km first`);
      }
      const need = descentNeed(body, len(ship.r));
      if (ship.dvLeft < need) throw new Error(`Not enough propellant to land on ${body.def.name}: the descent takes about ${kms(need)}, she has ${kms(ship.dvLeft)}`);
      const n = unit(cross(ship.r, ship.v)), z = bodyFrame(body, ship.t).z;
      const equatorial = Math.abs(aim.lat) < 0.05;
      // Where will the site be when the braking starts, and how far off the ground track? Now, or on a later orbit
      // she is already lined up for (sim/overfly.ts: an orbit lined up over the site by the autopilot).
      const probe = new SurfacePilot(ship, body, 'land', target, 'deorbit');
      probe.aim = aim;
      probe.name = name;
      probe.lineUp = lineUp;
      probe.makeDescent(null);
      const off = probe.offTrack(ship.t, ship.r, ship.v);
      const tilted = Math.acos(Math.min(1, Math.abs(dot(n, z)))) > EQUATORIAL;
      if (off.miss <= TRACK_MISS && (!equatorial || tilted)) phase = 'deorbit';
      else if (equatorial && !tilted) phase = 'deorbit';
      else if ((hold = probe.laterPass(ship.t, ship.r, ship.v, off.angle)) !== null) phase = 'align';
      else if (equatorial) phase = 'align';
      else if (off.angle <= MAX_PLANE_CHANGE || target.kind === 'pad') phase = 'align'; // a base: whatever it takes
      else throw new Error(`${name} is ${(off.miss / 1e3).toFixed(0)} km off the ground track: it needs a plane change first`);
    }
    const p = new SurfacePilot(ship, body, 'land', target, phase);
    p.aim = aim;
    p.name = name;
    p.holdUntil = hold ?? -Infinity;
    p.lineUp = lineUp;
    p.makeDescent(null);
    p.begin();
    return p;
  }

  /**
   * Down through air (entry.ts): from a low, round orbit, a planned deorbit
   * burn, a lifting entry steered by bank, the airbrake and the terminal
   * descent; or, already low and slow, the airbrake and terminal descent
   * from where she is.
   */
  private static landThroughAir(ship: Ship, body: Body, target: SurfaceTarget, aim: Aim, name: string, lineUp = false): SurfacePilot {
    const mu = body.def.mu, R = body.def.radius, terrain = terrainOf(body);
    const read = surfaceReadout(body, ship.t, ship.r, ship.v, ship.q, ship.groundOf(body)!, { accel: ship.accel });
    const alpha = trimAlpha(0.3);
    let phase: SurfacePhase;
    if (read.altitude < 40e3 && Math.hypot(read.vHoriz, read.vVert) < ENTRY.vLate) {
      // Low and slow in the air: steer down to it by bank, or brake straight away.
      const off = rangeBearing(read.lat, read.lon, aim.lat, aim.lon, R).range;
      if (off > Math.max(3000, 0.4 * read.altitude)) throw new Error(`${name} is ${(off / 1e3).toFixed(1)} km away: too far to glide to; climb to orbit first`);
      phase = 'entry';
    } else {
      const el = elementsFromState(ship.r, ship.v, mu, ship.t);
      const safe = R + terrain.max + 2000;
      // Low: within 600 km, or (a world with deep air: Titan's reaches 1,100 km) within 600 km of its parking orbit.
      const top = Math.max(600e3, (airLimits(body.def)?.orbit ?? 0) + 600e3);
      if (!(el.e < 0.1 && periapsis(el) > safe && apoapsis(el) < R + top)) {
        throw new Error(`Needs a low, round orbit round ${body.def.name} (above ${((safe - R) / 1e3).toFixed(0)} km, below ${(top / 1e3).toFixed(0)} km)`);
      }
      const need = entryNeed(body, ship);
      if (ship.dvLeft < need) throw new Error(`Not enough propellant to land on ${body.def.name}: the deorbit and the landing burn take about ${kms(need)}, she has ${kms(ship.dvLeft)}`);
      // Can she come down through this air at all (heat, load, a skip, too thin to slow her)? The whole flight flown ahead.
      const check = entryCheck(body, ship.airCtx(), alpha, ship.skin, { t: ship.t, r: ship.r, v: ship.v }, ship.accelNow);
      if (check.refusal) throw new Error(check.refusal);
      phase = 'entry-plan';
    }
    const p = new SurfacePilot(ship, body, 'land', target, phase);
    p.aim = aim;
    p.name = name;
    p.entry = { alpha, bank: newBank(), planned: false, tf: undefined };
    p.makeDescent(null);
    if (phase === 'entry-plan') {
      const n = unit(cross(ship.r, ship.v)), z = bodyFrame(body, ship.t).z;
      const equatorial = Math.abs(aim.lat) < 0.05, tilted = Math.acos(Math.min(1, Math.abs(dot(n, z)))) > EQUATORIAL;
      if (!equatorial || tilted) {
        const off = p.offTrack(ship.t, ship.r, ship.v);
        // Already in the air (below its top): no orbit to turn on rails; drag would carry her down meanwhile.
        // The entry's bank takes out a little; more, and she must climb out first.
        if (len(ship.r) < R + (airOf(body.def)?.top ?? 0)) {
          if (off.miss > IN_AIR_REACH) throw new Error(`${name} is ${Math.round(off.miss / 1e3).toLocaleString('en')} km off her track: too far to reach through the air. Climb to orbit first (3)`);
        } else if (off.miss > TRACK_MISS) {
          // Lined up for a later orbit (sim/overfly.ts)? Wait for it; else a plane change.
          p.lineUp = lineUp;
          const hold = p.laterPass(ship.t, ship.r, ship.v, off.angle, 16);
          if (hold !== null) { p.phase = 'align'; p.holdUntil = hold; }
          else if (equatorial || off.angle <= MAX_PLANE_CHANGE || target.kind === 'pad') p.phase = 'align';
          else throw new Error(`${name} is ${(off.miss / 1e3).toFixed(0)} km off the ground track: it needs a plane change first`);
        }
      }
    }
    p.begin();
    return p;
  }

  /** The vehicle for the entry guidance, as she is now. */
  private entryVehicle(): EntryVehicle {
    const ship = this.ship;
    const ctx = ship.airCtx();
    ctx.air = scaledAir(modelAir(ctx.air), this.entry!.k ?? 1);
    return { ctx, alpha: this.entry!.alpha, brakeAccel: ship.accelNow, feet: ship.landingGear.foot };
  }

  /**
   * Come down nose first on a small rock and clamp on with the grapple
   * (src/sim/grapple.ts), at (lat, lon): along the radial line through it, or
   * along the rock's spin axis (line 'axis': for a clamp at a pole, so the
   * push will pass through the centre along the axis), or square to the face
   * there (line 'normal': the pair autopilot's choice where that line passes
   * near enough the centre, pairpilot.ts gripPoint).
   */
  /**
   * Clamp on at (lat, lon), nose first along `line`. `hop`: a change of grip by the rock's autopilot (pairpilot.ts),
   * starting from the rock's face: a short hop round it, clear of the rock by about her own length, not the
   * 500 m an approach from afar goes round at (that took a hoy 400 m off a 5 m boulder at 5 m/s, and looked
   * to the owner, 2026-12-14, exactly like the rock falling off).
   */
  static clamp(ship: Ship, body: Body, target: { lat: number; lon: number }, line: 'radial' | 'axis' | 'normal' = 'radial', hop = false): SurfacePilot {
    if (ship.crashed) throw new Error('Ship lost');
    if (ship.parent !== baseOf(body)) throw new Error(`Not near ${body.def.name}`);
    if (ship.landed?.clamped) throw new Error('Already clamped on: let go first (u)');
    if (ship.landed) throw new Error('Standing on her legs: lift off first, then come down nose first');
    if (ship.docked) throw new Error('Undock first');
    if (!ship.grapple) throw new Error('No grapple fitted (b: station services at a yard)');
    const no = clampRefusal(body);
    if (no) throw new Error(no);
    const ground = ship.groundOf(body);
    if (!ground) throw new Error(`No ground model for ${body.def.name}`);
    // The grapple runs out first (grapple.ts GRAPPLE_RIG: seconds, against the minutes of the approach); she clamps on only with it fully out.
    const out = ship.deployGrapple();
    if (out) throw new Error(out);
    const t: SurfaceTarget = { kind: 'point', lat: target.lat, lon: target.lon };
    const p = new SurfacePilot(ship, body, 'clamp', t, 'approach');
    p.aim = aimAt(target.lat, target.lon, ground);
    p.name = resolveTarget(t, body, ship).name;
    p.line = line;
    p.hover = clampPlan(ship, body, p.aim, ground, line, hop);
    p.begin();
    return p;
  }

  /** Climb to a round orbit `height` above the mean radius (from the ground, or as an abort from low flight). */
  static ascend(ship: Ship, body: Body, height = ASCENT_HEIGHT, ahead = true): SurfacePilot {
    if (ship.crashed) throw new Error('Ship lost');
    if (ship.parent !== baseOf(body)) throw new Error(`Not near ${body.def.name}`);
    if (ship.docked) throw new Error('Undock first');
    if (ship.carrying) throw new Error(cradleRefusal(ship.carrying, 'a lift-off'));
    const deck = deckOf(body);
    const refused = deck ? deckRefusal(ship, deck) : autopilotRefusal(body, ship.accel, ship.airRating);
    if (refused) throw new Error(refused.replace('fly her down by hand', 'fly her up by hand'));
    if (anchorsHold(body.def)) {
      // A small rock: up her own axis clear of its long ends, then round into an orbit (rockpilot.ts).
      const ground = ship.groundOf(body);
      if (!ground) throw new Error(`No ground model for ${body.def.name}`);
      let aim: Aim;
      if (ship.landed) aim = { lat: ship.landed.lat, lon: ship.landed.lon, groundRadius: ship.landed.groundRadius };
      else {
        const ll = latLon(inertialToFixed(body, ship.t, ship.r).r);
        aim = aimAt(ll.lat, ll.lon, ground);
      }
      const p = new SurfacePilot(ship, body, 'ascend', null, 'rise');
      p.aim = aim;
      p.hover = hoverPlan(ship, body, aim, ground, true);
      p.name = `orbit ${fmtKm(p.hover.hover)} up`;
      if (ship.landed) ship.liftOffNow(0.05);
      else ship.setFree(true);
      p.begin();
      return p;
    }
    // Up above the peaks, and above any air (landings.ts airLimits: an orbit inside it decays).
    const h = Math.max(height, minSafeOrbitHeight(body, terrainOf(body)) + 10e3, airLimits(body.def)?.orbit ?? 0);
    // No orbit to climb to where the parent's pull rules (a world hugging its star): said before lift-off.
    const soi = body.soi;
    if (Number.isFinite(soi) && body.def.radius + h > SOI_SHARE * soi) {
      const by = body.parent?.def.name ?? 'its star';
      throw new Error(soi > 0
        ? `No orbit round ${body.def.name} to climb to: ${by}'s pull takes over ${fmtKm(Math.max(0, soi - body.def.radius))} up, below the ${fmtKm(h)} an orbit there needs (above its peaks and air)`
        : `No orbit round ${body.def.name} to climb to: it lies so close to ${by} that ${by}'s pull rules right down to its ground`);
    }
    let lat: number, lon: number, groundRadius: number, azimuth = 90, phase: SurfacePhase = 'rise';
    if (ship.landed) {
      ({ lat, lon, groundRadius } = ship.landed);
      // Through thick air the heat-limited climb costs more (Earth: 9.5-9.6 km/s measured, entry.test.ts);
      // through deep air, the slow climb at her terminal speed (Titan, the lighter: about 5.5 km/s; deepair.test.ts).
      const deep = deepAir(body) && climbsThroughAir(body, ship);
      // From a floating station's deck, the way out from under the deck above first: hovering, at about 10 m/s, plus 20 s.
      const lvl = deck ? deck.levels.find((l) => Math.abs(l.site.groundRadius - groundRadius) < 0.5) : undefined;
      const exit = deck && lvl ? (body.def.mu / groundRadius ** 2) * ((deck.deckRadius + deck.approach.out) / 10 + 20) : 0;
      const need = exit + (deep ? deepClimbNeed(body, ship.aero.noseSub / (2 * ship.airMass), body.def.radius + h)
        : fliesEntry(body, ship) ? 1.25 * Math.sqrt(body.def.mu / (body.def.radius + h)) + 100 : ascentNeed(body, h));
      // Two places when one would show the same figure twice (9.6 against 9.6 at Venus's deck).
      const fine = kms(need) === kms(ship.dvLeft) ? (v: number) => `${(v / 1e3).toFixed(2)} km/s` : kms;
      // Through air, the climb is flown ahead on a copy of her (climbAhead): what it takes on this world's air,
      // and whether she gets there, said now rather than part way up.
      if (climbsThroughAir(body, ship)) {
        if (ahead) {
          const why = climbRefusal(ship, body, height, deep);
          if (why) throw new Error(why);
        }
      } else if (ship.dvLeft < need) throw new Error(`Not enough propellant to reach orbit: the climb takes about ${fine(need)}${deep ? ` (${body.def.name}'s deep air: a slow climb through it, drag and gravity both)` : ''}, she has ${fine(ship.dvLeft)}. Refuel here first (b), if there is a base`);
    } else {
      const ground = ship.groundOf(body);
      const R = body.def.radius;
      const read = ground ? surfaceReadout(body, ship.t, ship.r, ship.v, ship.q, ground, { accel: ship.accel }) : null;
      const ll = latLon(inertialToFixed(body, ship.t, ship.r).r);
      lat = ll.lat; lon = ll.lon;
      groundRadius = read ? read.ground : R;
      // Already moving across the ground: carry on that way, rather than turning.
      if (read && read.vHoriz > 20) azimuth = read.track;
      if (!read || read.altitude > 150) phase = 'burn';
      ship.setFree(true);
      // Out of an entry (the owner, at Foreshore Staithe, pressed climb part way down): the entry's trim let go,
      // or the air goes on holding her to it, the drive waits for a nose that never comes round, and she hangs.
      ship.setTrim(null);
    }
    if (climbsThroughAir(body, ship)) {
      // Up through thick air (entry.ts guideAirAscent): a gravity turn, throttled to her load limit.
      const pa = planAscent(body, lat, lon, groundRadius, ship.t, azimuth, h, ship.accel);
      const p = new SurfacePilot(ship, body, 'ascend', null, ship.landed ? 'rise' : 'turn');
      const air = airOf(body.def)!;
      const heat = climbHeat(ship, body)!;
      p.airAscent = { body, normal: pa.normal, radius: pa.radius, groundRadius, rise: 400, kick: AIR_KICK, gMax: ENTRY.gLimit, heat, drag: ship.aero.noseSub / (2 * ship.airMass) };
      // From a floating station's deck: out from under the deck above to beside the stack (a hover path), then
      // straight up clear above the envelopes, before pitching over.
      const lv = deck && ship.landed ? deck.levels.find((l) => Math.abs(l.site.groundRadius - groundRadius) < 0.5) : undefined;
      if (deck && lv && ship.landed) {
        const ex = deckExit(deck, lv, ship.landed.lat, ship.landed.lon);
        p.aim = ex.aim;
        p.path = ex.path;
        p.airAscent.rise = ex.aim.side!.climb;
      }
      // Deep air (Titan): up through the thick of it no faster than her terminal speed, nose first.
      if (deepAir(body)) p.airAscent.deep = { k: ship.aero.noseSub / (2 * ship.airMass), cap: DEEP.climbCap, top: heightOfDensity(air, DEEP.climbRho) };
      if (deck) p.airAscent.turnTop = DECK_TURN_TOP;
      p.name = `orbit ${(h / 1e3).toFixed(0)} km`;
      if (ship.landed) {
        ship.controls.main = 1;
        ship.liftOffNow();
      }
      p.begin();
      return p;
    }
    const p = new SurfacePilot(ship, body, 'ascend', null, phase);
    p.ascent = { ...planAscent(body, lat, lon, groundRadius, ship.t, azimuth, h, ship.accel), airKeep: ascentKeep(ship, body) };
    p.name = `orbit ${(h / 1e3).toFixed(0)} km`;
    if (ship.landed) {
      ship.controls.main = 1;
      ship.liftOffNow();
    }
    p.begin();
    return p;
  }

  /** Carry on from a save. */
  static restore(ship: Ship, body: Body, s: SurfacePilotSnap): SurfacePilot {
    const p = new SurfacePilot(ship, body, s.mode, s.target, s.phase);
    p.tf = s.tf ?? undefined;
    p.aligns = s.aligns;
    if (s.path) p.path = { ...s.path, pts: s.path.pts.map((q) => ({ ...q })) };
    const ground = ship.groundOf(body);
    if (s.mode === 'clamp') {
      if (!s.aim || !ground) throw new Error('clamp with no aim');
      p.aim = { ...s.aim };
      p.name = s.target ? resolveTarget(s.target, body, ship).name : '';
      p.line = s.line ?? 'radial';
      p.hover = clampPlan(ship, body, p.aim, ground, p.line);
      p.begin();
      return p;
    }
    if (anchorsHold(body.def) && s.aim && ground) {
      p.aim = { ...s.aim };
      p.name = s.target ? resolveTarget(s.target, body, ship).name : '';
      p.hover = hoverPlan(ship, body, p.aim, ground, s.mode === 'ascend');
      if (s.mode === 'ascend') p.name = `orbit ${fmtKm(p.hover.hover)} up`;
      p.begin();
      return p;
    }
    if (s.mode === 'land') {
      if (!s.aim) throw new Error('landing with no aim');
      p.aim = { ...s.aim };
      p.name = s.target ? resolveTarget(s.target, body, ship).name : '';
      p.makeDescent(s.periapsis);
      if (s.entry) p.entry = { alpha: s.entry.alpha, bank: { ...s.entry.bank }, planned: s.entry.planned, tf: s.entry.tf ?? undefined, k: s.entry.k, glide: s.entry.glide };
    } else if (s.airAscent) {
      p.airAscent = { body, ...s.airAscent, normal: { ...s.airAscent.normal } };
      if (s.aim) p.aim = { ...s.aim };
      p.name = `orbit ${((s.airAscent.radius - body.def.radius) / 1e3).toFixed(0)} km`;
    } else {
      if (!s.ascent) throw new Error('ascent with no plan');
      p.ascent = { body, normal: { ...s.ascent.normal }, radius: s.ascent.radius, accel: s.ascent.accel, groundRadius: s.ascent.groundRadius, airKeep: ascentKeep(ship, body) };
      p.name = `orbit ${((s.ascent.radius - body.def.radius) / 1e3).toFixed(0)} km`;
    }
    p.begin();
    return p;
  }

  snapshot(): SurfacePilotSnap {
    const a = this.ascent;
    return {
      mode: this.mode, body: this.body.def.id, phase: this.phase, tf: this.tf ?? null,
      target: this.target ? { ...this.target } : null, aim: this.aim ? { ...this.aim } : null,
      periapsis: this.descent?.periapsis ?? null,
      ascent: a ? { normal: { ...a.normal }, radius: a.radius, groundRadius: a.groundRadius, accel: a.accel } : null,
      aligns: this.aligns,
      ...(this.mode === 'clamp' ? { line: this.line } : {}),
      ...(this.entry ? { entry: { alpha: this.entry.alpha, bank: { ...this.entry.bank }, planned: this.entry.planned, tf: this.entry.tf ?? null, k: this.entry.k ?? 1, ...(this.entry.glide !== undefined ? { glide: this.entry.glide } : {}) } } : {}),
      ...(this.airAscent ? { airAscent: (({ body: _b, ...rest }) => ({ ...rest, normal: { ...rest.normal } }))(this.airAscent) } : {}),
      ...(this.path ? { path: { ...this.path, pts: this.path.pts.map((q) => ({ ...q })) } } : {}),
    };
  }

  /**
   * One step along a hover path (Aim.side; surface.ts guideHoverTo): the main
   * drive holds her up and leans her along, the attitude thrusters idle. At
   * the last point the terminal descent (landing) or the climb's rise
   * (lift-off) takes over.
   */
  private pathStep(t: number): void {
    const ship = this.ship, c = ship.controls, P = this.path!, aim = this.aim!;
    const pt = P.pts[P.i];
    if (!this.pathChecked) {
      this.pathChecked = true;
      if (this.mode === 'land') {
        const fr = pointFrame(this.body, aim.lat, aim.lon, aim.groundRadius, ship.t);
        const h = dot(sub(ship.r, fr.origin), fr.up) - ship.gearNow.foot;
        const why = this.tooFar(h - Math.min(...P.pts.slice(P.i).map((q) => q.z)));
        if (why) return this.giveUp(why);
      }
    }
    const s = { t: ship.t, r: { ...ship.r }, v: { ...ship.v }, nose: noseOf(ship.q), drag: ship.airNow ? { ...ship.airNow.accel } : undefined };
    const cmd = guideHoverTo(this.body, aim, vec3(pt.x, pt.y, pt.z), ship.gearNow, ship.accelNow, s, pt.tol);
    if (cmd.done && !ship.landed) {
      P.i++;
      if (P.i >= P.pts.length) {
        this.path = null;
        this.phase = P.then;
      }
      return;
    }
    this.phase = 'slide';
    this.steer(cmd.dir);
    c.main = cmd.throttle;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    if (this.mode === 'ascend') {
      // Leaving: legs in once clear of the deck (ASCENT_AIR.gearUp) or the air pressing at all.
      const fr = pointFrame(this.body, aim.lat, aim.lon, aim.groundRadius, ship.t);
      const h = dot(sub(ship.r, fr.origin), fr.up) - ship.gearNow.foot;
      if (!ship.landed && (h > ASCENT_AIR.gearUp || (ship.airNow?.q ?? 0) > ASCENT_AIR.gearQ * AIR_RULES.tearQ)) ship.gear = false;
    } else {
      // Legs out, once the air's push is low enough not to tear them off (aero.ts AIR_RULES.tearQ).
      ship.gear = !((ship.airNow?.q ?? 0) > 0.5 * AIR_RULES.tearQ);
    }
    this.idle = 0;
    const leg = P.then === 'terminal' ? ['down beside the stack', 'down to the deck\'s height', 'in under the deck above'] : ['up off the deck', 'across the deck', 'out from under the deck above'];
    this.status = `${this.mode === 'ascend' ? 'Lift-off' : this.name}: ${leg[Math.min(P.i, leg.length - 1)]}, ${cmd.off.toFixed(0)} m to go`;
    this.tickTo(t, SURFACE_TICK);
    if (ship.landed && this.mode === 'land') {
      this.phase = 'down';
      this.finish(ship.touchdown ? `Down: ${ship.touchdown.reason}` : `Down at ${this.name}`);
    }
  }

  /**
   * The descent plan (landings.ts descentFor): over low ground the descent
   * orbit's low point is raised to clear the highest peaks; on small slow
   * worlds the braking is planned at a smaller share of thrust.
   */
  private makeDescent(periapsis: number | null): void {
    const aim = this.aim!;
    const opt = descentFor(this.body, aim.groundRadius, this.ship.accel);
    // The guidance measures the descent to the legs' feet: the legs go down on the way.
    this.descent = { body: this.body, aim, accel: this.ship.accel, gear: this.ship.landingGear, periapsis: periapsis ?? opt.periapsis, share: opt.share, airFloor: airLimits(this.body.def)?.periapsis, airFloorAt: airFloorAt(this.body.def) ?? undefined };
  }

  /**
   * From a state on a round orbit (r, v at t), when the descent's braking would
   * start (guideDescent's own de-orbit timing) and how far the aim will then be
   * from the orbit's plane: `miss` m along the ground, `angle` rad.
   */
  offTrack(t: number, r: Vec3, v: Vec3): { tb: number; miss: number; angle: number } {
    let tb: number;
    if (this.entry) {
      // Through air: where the aim is when the flight ahead (deorbit, entry) comes down.
      tb = planDeorbit(this.body, this.aim!, this.entryVehicle(), { t, r, v }, t + 120).end.t;
    } else {
      const { wait, half } = deorbitTiming(this.descent!, { t, r, v });
      tb = t + wait + half;
    }
    const a = fixedToSystemDir(this.body, tb, this.aim!.lat, this.aim!.lon);
    const angle = Math.abs(Math.asin(clamp(dot(unit(cross(r, v)), a), -1, 1)));
    return { tb, miss: angle * this.body.def.radius, angle };
  }

  /**
   * A later orbit on which, with no burn, the ground track passes over the
   * aim at the braking start: lined up (lineUp), within `orbits` and 30 days;
   * otherwise within LATER_PASS_WAIT and only while worth the wait (an hour
   * against 1 m/s of the plane change of `angle` rad it saves): the time to start on the descent for it (deorbit timing
   * from then picks that orbit's chance). Null if none.
   */
  laterPass(t: number, r: Vec3, v: Vec3, angle: number, orbits = 400): number | null {
    const mu = this.body.def.mu, el = elementsFromState(r, v, mu, t);
    if (!(el.e < 1)) return null;
    const P = period(el.a, mu), saves = 2 * len(v) * Math.sin(angle / 2);
    const most = this.lineUp ? 30 * 86400 : Math.max(LATER_PASS_WAIT.orbits * P, LATER_PASS_WAIT.time);
    const rk = vec3(), vk = vec3();
    for (let k = 1; k <= orbits && k * P <= most && (this.lineUp || (k * P) / 3600 < saves); k++) {
      stateAt(el, mu, t + k * P, rk, vk);
      if (this.offTrack(t + k * P, rk, vk).miss <= TRACK_MISS) return t + k * P;
    }
    return null;
  }

  /**
   * Lining an orbit up for a landing (sim/overfly.ts OverflyOptions.aimEarly):
   * from where she is on a round orbit, how long before she passes over the
   * site's direction on that orbit her descent's braking starts (the deorbit
   * timing of the pilot that would fly her: vacuum or entry), s. Negative: after.
   * 0 if she cannot land there.
   */
  static landingLead(ship: Ship, body: Body, target: SurfaceTarget): number {
    try {
      if (!ship.groundOf(body)) return 0;
      const { aim, name } = resolveTarget(target, body, ship);
      const probe = new SurfacePilot(ship, body, 'land', target, 'deorbit');
      probe.aim = aim;
      probe.name = name;
      if (fliesEntry(body, ship)) probe.entry = { alpha: trimAlpha(0.3), bank: newBank(), planned: false, tf: undefined };
      probe.makeDescent(null);
      const off = probe.offTrack(ship.t, ship.r, ship.v);
      const mu = body.def.mu, el = elementsFromState(ship.r, ship.v, mu, ship.t);
      if (!(el.e < 1)) return 0;
      const r = vec3();
      stateAt(el, mu, off.tb, r);
      const n = unit(cross(ship.r, ship.v)), a = fixedToSystemDir(body, off.tb, aim.lat, aim.lon);
      const ap = sub(a, mul(n, dot(a, n))), ru = unit(r);
      const psi = Math.atan2(dot(cross(ru, ap), n), dot(ru, ap));
      return psi / (2 * Math.PI / period(el.a, mu));
    } catch {
      return 0;
    }
  }

  private begin(): void {
    const ship = this.ship;
    ship.controls.hold = true;
    ship.controls.fine = false;
    ship.controls.thrust.x = ship.controls.thrust.y = ship.controls.thrust.z = 0;
    if (this.phase === 'align' || this.phase === 'entry-plan') ship.setFree(false);
    else if (!ship.landed) ship.setFree(true);
    this.status = this.mode === 'land' ? `Landing at ${this.name}` : this.mode === 'clamp' ? `Clamping on at ${this.name}` : `Climbing to ${this.name}`;
  }

  /** Fly the ship up to time t. Returns true once finished (landed, in orbit, or given up). */
  flyTo(t: number): boolean {
    const ship = this.ship;
    for (let guard = 0; ship.t < t && !this.done && guard < 200000; guard++) {
      if (ship.crashed) break;
      if (this.phase === 'align') {
        this.alignStep(t);
        continue;
      }
      if (this.hover) {
        this.hoverStep(t);
        continue;
      }
      if (this.path) {
        this.pathStep(t);
        continue;
      }
      if (this.entry && (this.phase === 'entry-plan' || this.phase === 'entry' || this.phase === 'airbrake')) {
        this.entryStep(t);
        continue;
      }
      if (this.airAscent) {
        this.airAscentStep(t);
        continue;
      }
      if (this.holdDeep(t)) continue;
      const s = { t: ship.t, r: { ...ship.r }, v: { ...ship.v }, nose: noseOf(ship.q) };
      // A fixed-thrust drive pushes harder as her tanks empty: guide with what she has now.
      if (this.descent) this.descent.accel = ship.accelNow;
      if (this.ascent) this.ascent.accel = ship.accelNow;
      let cmd;
      if (this.mode === 'land') {
        cmd = guideDescent(this.descent!, this.phase as DescentPhase, ship.airNow ? { ...s, drag: { ...ship.airNow.accel } } : s, this.tf);
        this.tf = cmd.tf;
        // Legs out for the braking burn; they must be down before the ground is. In air, kept in
        // while the air presses on her hard enough to tear them off (aero.ts AIR_RULES.tearQ).
        if (cmd.phase === 'braking' || cmd.phase === 'terminal') ship.gear = !ship.legsLost && !((ship.airNow?.q ?? 0) > 0.5 * AIR_RULES.tearQ);
        cmd = this.neverIntoGround(cmd);
      } else {
        cmd = guideAscent(this.ascent!, this.phase as AscentPhase, s);
        if (cmd.phase === 'coast' || cmd.phase === 'circularise') ship.gear = false;
        // In air: legs in once clear of the ground, before the air's push can tear them off (AIR_RULES.tearQ).
        else if (this.ascent!.airKeep && !ship.landed && len(ship.r) - this.ascent!.groundRadius > ASCENT_AIR.gearUp) ship.gear = false;
      }
      this.phase = cmd.phase;
      this.status = `${this.mode === 'land' ? this.name : 'Lift-off'}: ${cmd.status}`;
      if (this.phase === 'orbit') {
        ship.controls.main = 0;
        ship.setFree(false);
        this.finish(`In orbit round ${this.body.def.name}, ${this.name.replace(/^orbit /, '')}`);
        break;
      }
      const err = Math.acos(clamp(dot(s.nose, cmd.dir), -1, 1));
      this.steer(cmd.dir);
      ship.controls.main = cmd.throttle;
      this.trim(cmd.phase === 'terminal');
      const turning = err > 0.5 * Math.PI / 180 || len(ship.w) > 0.002;
      const tick = cmd.throttle > 0 ? SURFACE_TICK : turning ? 0.25 : clamp(cmd.wait, 0.25, 20);
      this.idle = cmd.throttle > 0 || turning ? 0 : cmd.wait;
      this.tickTo(t, tick);
      if (ship.landed && this.mode === 'land') {
        this.phase = 'down';
        this.finish(ship.touchdown ? `Down: ${ship.touchdown.reason}` : `Down at ${this.name}`);
      }
    }
    if (ship.crashed && !this.done) {
      this.done = true;
      this.failed = ship.touchdown?.reason ?? 'ship lost';
      this.status = `Lost: ${this.failed}`;
    }
    if (this.done) this.letGo();
    return this.done;
  }

  /**
   * The landing's last safeguard, whatever the guidance asks and however
   * long the frames (time warp): measured against the real ground under her
   * (not the aim's), if her sink is more than her drive can still stop in
   * the height left, she pulls up at full thrust against her motion; and a
   * wait on rails is cut short so she is never carried past the point of no
   * return between two looks. The guidance takes her back once she is safe.
   */
  private neverIntoGround<C extends { dir: Vec3; throttle: number; status: string; wait: number }>(cmd: C): C {
    const ship = this.ship, ground = ship.groundOf(this.body);
    if (!ground || ship.landed) return cmd;
    const h = ship.groundClearance(ground);
    const up = unit(ship.r);
    const rel = sub(ship.v, cross(bodyFrame(this.body, ship.t).w, ship.r));
    const sink = -dot(rel, up);
    if (!(sink > 1)) return cmd;
    const g = this.body.def.mu / dot(ship.r, ship.r);
    const margin = 0.9 * ship.accelNow - g;
    const stop = margin > 0 ? (sink * sink) / (2 * margin) : Infinity;
    if (sink > 4 && stop + sink + 5 > 0.9 * h) {
      const dir = unit(add(mul(unit(mul(rel, -1)), 1), mul(up, 0.5)));
      if (!this.pulling) {
        this.pulling = true;
        this.pullUps++;
        // Her plan's ground not the real ground under the aim (a ground model come in since, say): aimed again.
        const aim = this.aim, real = aim ? ground(aim.lat, aim.lon) : NaN;
        if (aim && Number.isFinite(real) && Math.abs(real - aim.groundRadius) > 5) {
          aim.groundRadius = real;
          this.tf = undefined; // the braking's time to go worked out afresh
        }
      }
      return { ...cmd, dir, throttle: 1, wait: 0, status: `Pulling up: sinking ${sink.toFixed(0)} m/s, ${h.toFixed(0)} m over the ground` };
    }
    if (this.pulling && sink < 2) {
      this.pulling = false;
      if (this.pullUps >= 3) {
        // The guidance keeps taking her at the ground: hovering on her drive, the pilot has her.
        this.giveUp(`Landing autopilot off: it kept bringing her down too fast, so she pulled up ${this.pullUps} times; she is hovering ${h.toFixed(0)} m up on her drive. You have control`);
        this.hoverOnGiveUp = Math.min(1, g / Math.max(1e-6, ship.accelNow));
        return { ...cmd, dir: up, throttle: this.hoverOnGiveUp, wait: 0 };
      }
    }
    const room = Number.isFinite(stop) ? Math.max(0.25, (0.3 * (h - stop)) / sink) : 0.25;
    return cmd.wait > room ? { ...cmd, wait: room } : cmd;
  }

  /**
   * One step down through air (entry.ts): the deorbit burn planned and
   * flown on rails, then the lifting entry (the trim held, the bank solved
   * every few seconds and rolled toward), then the airbrake; from its gate
   * guideDescent's terminal descent (flyTo) has her.
   */
  private entryStep(t: number): void {
    const ship = this.ship, run = this.entry!, body = this.body, aim = this.aim!;
    const c = ship.controls;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    if (this.phase === 'entry-plan') {
      c.main = 0;
      c.torque.x = c.torque.y = c.torque.z = 0;
      if (ship.free) ship.setFree(false);
      if (!ship.burn && !ship.nodes.length) {
        if (run.planned) {
          // The burn is done: into the entry, the trim held from now on.
          this.phase = 'entry';
          ship.setTrim(liftTrim(run.alpha, run.bank.now));
          return;
        }
        const p = planDeorbit(body, aim, this.entryVehicle(), { t: ship.t, r: ship.r, v: ship.v }, ship.t + 120);
        const r = vec3(), v = vec3();
        stateAt(ship.el, body.def.mu, p.t, r, v);
        ship.nodes = [nodeFromDeltaV(r, v, p.dv, p.t)];
        ship.armed = true;
        run.planned = true;
      }
      this.idle = ship.burn ? 0 : Math.max(0, ship.burnStart() - ship.t - 30);
      this.status = `${this.name}: ${ship.burn ? 'deorbit burn' : `deorbit burn in ${Math.round(Math.max(0, ship.burnStart() - ship.t))} s`}`;
      ship.advance(Math.min(t, ship.burn ? ship.t + 1 : Math.max(ship.t + 0.01, ship.burnStart())));
      return;
    }
    const fr = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, ship.t);
    const rel = vec3(ship.v.x - (fr.w.y * ship.r.z - fr.w.z * ship.r.y), ship.v.y - (fr.w.z * ship.r.x - fr.w.x * ship.r.z), ship.v.z - (fr.w.x * ship.r.y - fr.w.y * ship.r.x));
    const V = len(rel);
    const rm = len(ship.r);
    const gear = ship.landingGear;
    const hFeet = rm - aim.groundRadius - gear.foot;
    const s = { t: ship.t, r: { ...ship.r }, v: { ...ship.v }, nose: noseOf(ship.q) };
    if (this.phase === 'entry') {
      const air = ship.airNow;
      const inAir = !!air || rm - body.def.radius < (airOf(body.def)?.top ?? 0);
      const deep = deepAir(body);
      const quiet = deep && !(air && len(air.accel) >= DEEP.quietG * G0);
      if (deep) {
        // Deep air: the guidance acts only on its own time grid (whole ticks), so a flight of
        // hours comes out the same whatever the time warp; between grid points she holds her trim.
        const tick = !inAir || quiet ? 8 : V < ENTRY.vLate ? 0.5 : 1;
        const k = ship.t / tick;
        if (Math.abs(k - Math.round(k)) > 1e-6) {
          // On to the next grid point itself (not gridEnd, which skips a point closer than a 64th of a tick:
          // in frames shorter than that, x1 at 60 a second, every point was skipped and the guidance never
          // acted again; the owner's Lighter fell onto Titan from her entry, the airbrake never lit).
          ship.advance(Math.min(t, Math.ceil(k) * tick));
          return;
        }
      }
      // The bank: solved every few seconds (in the air), rolled toward at a finite rate.
      let every = V < ENTRY.vLate ? ENTRY.everyLate : ENTRY.every;
      if (deep) {
        // Hours to go: no need to solve every few seconds (a share of the time left), nor while the air barely touches her.
        const tgo = Number.isFinite(run.bank.tEnd) ? Math.max(0, run.bank.tEnd! - ship.t) : 0;
        every = Math.max(every, tgo * (V < ENTRY.vLate ? DEEP.everyShareLate : DEEP.everyShare));
        if (quiet) every = Math.max(every, DEEP.quietEvery);
      }
      // The density filter: the air's push as felt, over the model's, smoothed (from 50 Pa, where the reading is good).
      if (air && air.q > 50) {
        const model = density(modelAir(airOf(body.def)!), air.h);
        const k0 = run.k ?? 1;
        run.k = k0 + (air.rho / model - k0) * Math.min(1, 1 / 10);
      }
      // Deep air, slow: the glide law every tick (entry.ts glideSteer), in place of the predictor.
      const glide = deep && !!air && V < ENTRY.vLate;
      if (glide) {
        const stop = gear.foot + brakeHeight(Math.max(0, -air!.vUp), Math.min(len(air!.accel), 3 * (body.def.mu / (rm * rm))), ENTRY.brakeShare * ship.accelNow - body.def.mu / (rm * rm), aim.gate);
        const gl = glideSteer(body, aim, this.entryVehicle().ctx.air, s, air!.accel, Math.min(stop, 2000));
        run.bank.cmd = gl.sigma;
        run.bank.solved = ship.t;
        run.bank.tEnd = ship.t + gl.tgo;
        run.bank.end = 'low';
        const tr = trackAt(body, aim, ship.t, ship.r, ship.v);
        const e = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, ship.t);
        const m = add(mul(e.east, gl.missE), mul(e.north, gl.missN));
        run.bank.down = dot(m, tr);
        run.bank.cross = dot(m, cross(tr, e.up));
        // The trim angle eased toward the one wanted (the thrusters swing her), 5 deg a second.
        const g0 = run.glide ?? run.alpha, step = 5 * D * (V < ENTRY.vLate ? 0.5 : 1);
        run.glide = g0 + clamp(gl.alpha - g0, -step, step);
      } else if (ship.t - run.bank.solved >= (inAir ? every : 60)) solveBank(body, aim, this.entryVehicle(), s, run.bank);
      // The airbrake: lit where a full burn, the air still helping, stops her over the aim.
      const g = body.def.mu / (rm * rm);
      const aD = air ? len(air.accel) : 0;
      if (air && (aD <= 1.05 * g || hFeet < 3000)) {
        const fall = Math.max(0, -air.vUp);
        if (hFeet <= brakeHeight(fall, Math.min(aD, 3 * g), ENTRY.brakeShare * ship.accelNow - g, aim.gate)) {
          this.phase = 'airbrake';
          ship.setTrim(null);
          ship.setFree(true);
          run.tf = undefined;
          this.status = `${this.name}: airbrake`;
          return;
        }
      }
      const tick = deep ? (!inAir || quiet ? 8 : V < ENTRY.vLate ? 0.5 : 1) : inAir ? (V < ENTRY.vLate ? 0.5 : 1) : 10;
      const dt = deep ? tick : Math.min(tick, Math.max(0.01, t - ship.t));
      rollBank(run.bank, dt);
      ship.setTrim(liftTrim(glide ? run.glide! : run.alpha, run.bank.now));
      c.main = 0;
      this.idle = 0;
      ship.gear = false;
      const miss = Number.isFinite(run.bank.down) ? `, ${(Math.hypot(run.bank.down, run.bank.cross) / 1e3).toFixed(1)} km off` : '';
      this.status = `${this.name}: ${inAir ? `entry, bank ${(run.bank.now / D).toFixed(0)}°${miss}` : `coasting to the air${miss}`}`;
      ship.advance(deep ? Math.min(t, ship.t + dt) : ship.t + dt);
      return;
    }
    // The airbrake.
    if (this.holdDeep(t)) return;
    const drag = ship.airNow ? { ...ship.airNow.accel } : vec3();
    const cmd = guideAirBrake(body, aim, gear, ship.accelNow, s, drag);
    if (cmd.hGate < 2) {
      // From the side (a floating station's decks): hold over the point beside the stack, down to her deck's height, in under the deck above, then down.
      const sd = aim.side;
      if (sd) {
        const hNow = Math.max(sd.hover, dot(sub(ship.r, pointFrame(body, aim.lat, aim.lon, aim.groundRadius, ship.t).origin), unit(ship.r)) - gear.foot);
        this.path = { pts: [{ ...sd.via, z: hNow, tol: 40 }, { ...sd.via, z: sd.hover, tol: 8 }, { x: 0, y: 0, z: sd.hover, tol: 3 }], i: 0, then: 'terminal' };
        this.pathChecked = false; // pathStep checks it against her tanks first
        this.phase = 'slide';
        return;
      }
      const why = this.tooFar(Math.max(0, hFeet));
      if (why) return this.giveUp(why);
      this.phase = 'terminal';
      return;
    }
    this.steer(cmd.dir);
    c.main = cmd.throttle;
    ship.gear = !((ship.airNow?.q ?? 0) > 0.5 * AIR_RULES.tearQ);
    this.idle = 0;
    this.status = `${this.name}: airbrake, ${hFeet.toFixed(0)} m, ${(-(ship.airNow?.vUp ?? 0)).toFixed(0)} m/s down`;
    this.tickTo(t, SURFACE_TICK);
    if (ship.landed) {
      this.phase = 'down';
      this.finish(ship.touchdown ? `Down: ${ship.touchdown.reason}` : `Down at ${this.name}`);
    }
  }

  /** One step of the climb through air (entry.ts guideAirAscent). */
  private airAscentStep(t: number): void {
    const ship = this.ship, p = this.airAscent!;
    const s = { t: ship.t, r: { ...ship.r }, v: { ...ship.v }, nose: noseOf(ship.q) };
    const a = ship.airNow;
    const cmd = guideAirAscent(p, this.phase as AirAscentPhase, s, ship.accelNow, a?.q ?? 0, a ? airAscentAxial(a.accel, s.nose) : 0);
    this.phase = cmd.phase;
    this.status = `Lift-off: ${cmd.status}`;
    if (cmd.phase === 'orbit') {
      ship.controls.main = 0;
      ship.setFree(false);
      this.finish(`In orbit round ${this.body.def.name}, ${this.name.replace(/^orbit /, '')}`);
      return;
    }
    // Legs in before the air's push can tear them off (AIR_RULES.tearQ; the climb leads nose first, so the drive does not shelter them).
    // Clear of the ground (ASCENT_AIR.gearUp) or the air pressing at all, whichever first.
    if (!ship.landed && (cmd.phase !== 'rise' || len(ship.r) - p.groundRadius > ASCENT_AIR.gearUp || (ship.airNow?.q ?? 0) > ASCENT_AIR.gearQ * AIR_RULES.tearQ)) ship.gear = false;
    const err = Math.acos(clamp(dot(s.nose, cmd.dir), -1, 1));
    this.steer(cmd.dir);
    ship.controls.main = cmd.throttle;
    ship.controls.thrust.x = ship.controls.thrust.y = ship.controls.thrust.z = 0;
    const turning = err > 0.5 * Math.PI / 180 || len(ship.w) > 0.002;
    const tick = cmd.throttle > 0 ? SURFACE_TICK : turning ? 0.25 : clamp(cmd.wait, 0.25, 20);
    this.idle = cmd.throttle > 0 || turning ? 0 : cmd.wait;
    ship.advance(Math.min(t, ship.t + tick));
  }

  /** What the entry guidance is doing (space.air.entryState): phase, bank, predicted miss, load and heating. */
  entryReport(): { phase: SurfacePhase; bankDeg: number; bankCmdDeg: number; missDownKm: number; missCrossKm: number; predicted: string; reversals: number; g: number; heatKw: number; peakG: number; peakHeatKw: number; predPeakG: number } | null {
    const run = this.entry;
    if (!run) return null;
    const a = this.ship.airNow;
    return {
      phase: this.phase, bankDeg: run.bank.now / D, bankCmdDeg: run.bank.cmd / D,
      missDownKm: run.bank.down / 1e3, missCrossKm: run.bank.cross / 1e3, predicted: run.bank.end, reversals: run.bank.reversals,
      g: a ? Math.hypot(a.gAxial, a.gLateral) : 0, heatKw: a ? Math.max(a.heat.tail, a.heat.nose, a.heat.belly, a.heat.side) / 1e3 : 0,
      peakG: this.ship.airPeak.g, peakHeatKw: this.ship.airPeak.heat / 1e3, predPeakG: run.bank.peakG,
    };
  }

  /** One step of the small-rock guidance: the thrusters push, the nose holds square to the site. */
  private hoverStep(t: number): void {
    const ship = this.ship, c = ship.controls;
    const cmd = guideHover(this.hover!, this.phase as HoverPhase, { t: ship.t, r: { ...ship.r }, v: { ...ship.v } });
    c.main = 0;
    if (cmd.phase === 'orbit') {
      c.thrust.x = c.thrust.y = c.thrust.z = 0;
      ship.setFree(false);
      this.finish(`In orbit round ${this.body.def.name}, ${this.name.replace(/^orbit /, '')}`);
      return;
    }
    this.phase = cmd.phase;
    this.status = `${this.mode === 'ascend' ? 'Lift-off' : this.mode === 'clamp' ? `Clamping at ${this.name}` : this.name}: ${cmd.status}`;
    if (this.mode === 'land' && cmd.height < 300) ship.gear = true;
    if (this.mode === 'ascend' && cmd.height > 50) ship.gear = false;
    this.steer(cmd.nose);
    const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
    qrotate(inv, vec3(cmd.push.x / ship.rcsAccel, cmd.push.y / ship.rcsAccel, cmd.push.z / ship.rcsAccel), c.thrust);
    const near = cmd.height < 60;
    this.idle = near ? 0 : 60;
    ship.advance(Math.min(t, ship.t + (near ? 0.1 : 0.5)));
    if (ship.landed && this.mode === 'land') {
      this.phase = 'down';
      this.finish(ship.touchdown ? `Down: ${ship.touchdown.reason}` : `Down at ${this.name}`);
    } else if (ship.landed && this.mode === 'clamp') {
      this.phase = 'down';
      this.finish(ship.landed.clamped ? `Clamped on ${this.body.def.name}: ${ship.touchdown?.reason ?? this.name}` : `Down on her legs at ${this.name}, not clamped`);
    }
  }

  /**
   * The last hundred metres: the attitude thrusters take out any slide across
   * the ground (and creep her over the aim), which the main drive, leaning on
   * a nose that swings at 3 degrees a second, can only do slowly.
   */
  private trim(on: boolean): void {
    const ship = this.ship, c = ship.controls;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    if (!on || !this.aim) return;
    const fr = pointFrame(this.body, this.aim.lat, this.aim.lon, this.aim.groundRadius, ship.t);
    const { p, u } = toLocal(fr, ship.r, ship.v);
    if (p.z - ship.landingGear.foot > 120) return;
    const off = Math.hypot(p.x, p.y), creep = Math.min(0.5, 0.1 * off) / Math.max(off, 1e-6);
    const ex = -p.x * creep - u.x, ey = -p.y * creep - u.y;
    const m = Math.hypot(ex, ey);
    if (m < 0.01) return;
    const level = Math.min(1, m / ship.rcsAccel);
    const err = vec3(((fr.east.x * ex + fr.north.x * ey) / m) * level, ((fr.east.y * ex + fr.north.y * ey) / m) * level, ((fr.east.z * ex + fr.north.z * ey) / m) * level);
    const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
    qrotate(inv, err, c.thrust);
  }

  private finish(status: string): void {
    this.done = true;
    this.status = status;
    this.idle = 0;
  }

  /**
   * Give up (the pilot takes over): hand the controls back, drive cut; but
   * not part way up a climb through air the thrusters cannot hold her
   * against (AIR_RULES.holdQ): unlit there she would swing tail first and
   * fall, so the drive is left burning as it was (x cuts it).
   */
  letGo(): void {
    const ship = this.ship, c = ship.controls;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    c.torque.x = c.torque.y = c.torque.z = 0;
    if (this.hoverOnGiveUp > 0 && !this.ship.landed && !this.ship.crashed) c.main = this.hoverOnGiveUp; // left hovering (neverIntoGround)
    else if (!this.drivingUp()) c.main = 0;
  }

  /** Part way up through thick air under power: letting go leaves the drive lit (letGo). */
  drivingUp(): boolean {
    const ship = this.ship;
    return this.mode === 'ascend' && !this.done && !ship.crashed && !ship.landed && ship.free && ship.controls.main > 0 && (ship.airNow?.q ?? 0) > AIR_RULES.holdQ;
  }

  /**
   * On rails: fly a plane change, until the orbit lies over the equator (a
   * site on it) or its ground track passes over the site at the braking start
   * (a site off it).
   */
  private alignStep(t: number): void {
    const ship = this.ship;
    const c = ship.controls;
    const overSite = !!this.aim && Math.abs(this.aim.lat) >= 0.05;
    c.torque.x = c.torque.y = c.torque.z = 0;
    c.main = 0;
    if (ship.free) ship.setFree(false);
    if (ship.burn || ship.nodes.length) {
      this.idle = ship.burn ? 0 : Math.max(0, ship.burnStart() - ship.t);
      const what = overSite ? 'to pass over the site' : 'to the equator';
      this.status = `${this.name}: ${ship.burn ? 'plane change burn' : `plane change ${what} in ${Math.round(this.idle)} s`}`;
      ship.advance(t);
      return;
    }
    // Sunk into the air while waiting or turning (a plane change is for an orbit): give up rather than sink on.
    const airTop = airOf(this.body.def)?.top ?? 0;
    if (airTop > 0 && len(ship.r) < this.body.def.radius + airTop && !ship.burn) {
      ship.nodes = [];
      return this.giveUp(`${this.name}: in ${this.body.def.name}'s air, too far off her track to reach it through the air. Climb to orbit first (3)`);
    }
    if (this.holdUntil > -Infinity) {
      // Waiting for the orbit she is lined up for (sim/overfly.ts).
      if (ship.t < this.holdUntil) {
        this.idle = this.holdUntil - ship.t;
        this.status = `${this.name}: lined up for the pass over it; descent starts in about ${this.idle < 5400 ? `${Math.round(this.idle / 60)} min` : `${(this.idle / 3600).toFixed(1)} h`}`;
        ship.advance(Math.min(t, this.holdUntil));
        return;
      }
      this.holdUntil = -Infinity;
      this.held = true;
      if (this.offTrack(ship.t, ship.r, ship.v).miss <= TRACK_MISS) {
        this.phase = this.entry ? 'entry-plan' : 'deorbit';
        ship.setFree(!this.entry);
        return;
      }
    }
    if (overSite) return this.alignOverSite();
    const mu = this.body.def.mu;
    const z = bodyFrame(this.body, ship.t).z;
    const n = unit(cross(ship.r, ship.v));
    if (Math.acos(Math.min(1, Math.abs(dot(n, z)))) <= EQUATORIAL) {
      this.phase = this.entry ? 'entry-plan' : 'deorbit';
      ship.setFree(!this.entry);
      return;
    }
    if (this.aligns >= 3) {
      this.done = true;
      this.failed = 'could not bring the orbit over the equator';
      this.status = `${this.name}: ${this.failed}`;
      return;
    }
    // The next equator crossing at least two minutes ahead (time to turn), found by bisection.
    const el = ship.el, P = period(el.a, mu), r = vec3(), v = vec3();
    const h = (tt: number) => (stateAt(el, mu, tt, r), dot(r, z));
    let a = ship.t + 120, fa = h(a), b = a;
    for (let k = 1; k <= 400; k++) {
      b = ship.t + 120 + (k / 360) * P;
      if (Math.sign(h(b)) !== Math.sign(fa)) break;
      a = b; fa = h(a);
    }
    for (let k = 0; k < 60; k++) {
      const m = (a + b) / 2;
      if (Math.sign(h(m)) === Math.sign(fa)) { a = m; fa = h(m); } else b = m;
    }
    const tn = (a + b) / 2;
    stateAt(el, mu, tn, r, v);
    const ru = unit(r), vr = dot(v, ru);
    const hz = dot(cross(r, v), z) >= 0 ? 1 : -1;
    const vh = Math.sqrt(Math.max(0, len(v) ** 2 - vr * vr));
    const along = unit(cross(z, ru));
    const vNew = vec3(ru.x * vr + along.x * vh * hz, ru.y * vr + along.y * vh * hz, ru.z * vr + along.z * vh * hz);
    const dv = vec3(vNew.x - v.x, vNew.y - v.y, vNew.z - v.z);
    ship.nodes = [nodeFromDeltaV(r, v, dv, tn)];
    ship.armed = true;
    this.aligns++;
    this.status = `${this.name}: plane change to the equator planned, ${len(dv).toFixed(0)} m/s`;
  }

  /**
   * A site off the equator: if the ground track already passes over it when
   * the braking would start, go on down; otherwise plan the least plane change
   * that puts the site in the orbit's plane at that moment. The burn is at
   * the line where the two planes cross; the braking start depends on the new
   * plane (the descent's timing), and the plane on where the turning body has
   * carried the site by then, so the two are found together (a few rounds).
   */
  private alignOverSite(): void {
    const ship = this.ship, body = this.body, mu = body.def.mu;
    const now = this.offTrack(ship.t, ship.r, ship.v);
    if (now.miss <= TRACK_MISS) {
      this.phase = this.entry ? 'entry-plan' : 'deorbit';
      ship.setFree(!this.entry);
      return;
    }
    if (!this.held && this.aligns === 0) {
      const hold = this.laterPass(ship.t, ship.r, ship.v, now.angle, this.entry ? 16 : 400);
      if (hold !== null) {
        this.holdUntil = hold;
        return;
      }
    }
    // A plane change planned but gone without being flown (the drive held off: heat, damage, or the plan dropped):
    // not counted as a try; said plainly after a few.
    if (this.alignDv !== null && ship.dvSpent - this.alignDv < 0.01) this.unflown++;
    else if (this.alignDv !== null) this.unflown = 0;
    if (this.unflown >= 3) return this.giveUp(`${this.name}: the plane-change burn to pass over the site was not flown (${(now.miss / 1e3).toFixed(1)} km off). Try again, or fly it by hand`);
    if (this.aligns >= 3) {
      // Through air the entry's bank takes out a little: go on down if she is that close.
      if (this.entry && now.miss <= IN_AIR_REACH) {
        this.phase = 'entry-plan';
        return;
      }
      this.done = true;
      this.failed = `could not bring the ground track over the site (still ${(now.miss / 1e3).toFixed(1)} km off after ${this.aligns} plane changes)`;
      this.status = `${this.name}: ${this.failed}`;
      return;
    }
    const el = ship.el, P = period(el.a, mu), r = vec3(), v = vec3();
    const n0 = unit(cross(ship.r, ship.v));
    const planeThrough = (tb: number) => {
      const a = fixedToSystemDir(body, tb, this.aim!.lat, this.aim!.lon);
      const k = dot(n0, a);
      return unit(vec3(n0.x - k * a.x, n0.y - k * a.y, n0.z - k * a.z));
    };
    let tb = now.tb, best: { tn: number; r: Vec3; v: Vec3; vNew: Vec3; miss: number } | null = null;
    for (let round = 0; round < 8; round++) {
      const nT = planeThrough(tb);
      // The next crossing of the new plane, at least two minutes ahead (time to turn).
      const f = (tt: number) => (stateAt(el, mu, tt, r), dot(r, nT));
      let a = ship.t + 120, fa = f(a), b = a;
      for (let k = 1; k <= 400; k++) {
        b = ship.t + 120 + (k / 360) * P;
        if (Math.sign(f(b)) !== Math.sign(fa)) break;
        a = b; fa = f(a);
      }
      for (let k = 0; k < 60; k++) {
        const m = (a + b) / 2;
        if (Math.sign(f(m)) === Math.sign(fa)) { a = m; fa = f(m); } else b = m;
      }
      const tn = (a + b) / 2;
      stateAt(el, mu, tn, r, v);
      // Same radial and horizontal speeds, the horizontal turned into the new plane.
      const ru = unit(r), vr = dot(v, ru);
      const vh = Math.sqrt(Math.max(0, len(v) ** 2 - vr * vr));
      const along = unit(cross(nT, ru));
      const vNew = vec3(ru.x * vr + along.x * vh, ru.y * vr + along.y * vh, ru.z * vr + along.z * vh);
      // Where the site will be at the braking start on the new orbit.
      const el2 = elementsFromState(r, vNew, mu, tn), r2 = vec3(), v2 = vec3();
      stateAt(el2, mu, tn + 1, r2, v2);
      const off = this.offTrack(tn + 1, r2, v2);
      if (!best || off.miss < best.miss) best = { tn, r: { ...r }, v: { ...v }, vNew, miss: off.miss };
      const moved = Math.abs(off.tb - tb);
      tb = off.tb;
      if (moved < 1 && off.miss <= TRACK_MISS / 4) break;
    }
    const { tn, r: rn, v: vn, vNew } = best!;
    const dv = vec3(vNew.x - vn.x, vNew.y - vn.y, vNew.z - vn.z);
    ship.nodes = [nodeFromDeltaV(rn, vn, dv, tn)];
    ship.armed = true;
    if (this.unflown === 0) this.aligns++;
    this.alignDv = ship.dvSpent;
    this.status = `${this.name}: plane change to pass over the site planned, ${len(dv).toFixed(0)} m/s`;
  }

  /** Swing the nose towards dir with the attitude thrusters, no faster than MAX_TURN. */
  private steer(dir: Vec3): void {
    const ship = this.ship, c = ship.controls;
    const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
    const want = qrotate(inv, dir, vec3());
    const angle = Math.acos(clamp(want.x, -1, 1));
    const pitch = Math.atan2(-want.z, want.x), yaw = Math.atan2(want.y, want.x);
    const axis = (e: number, rate: number): number => {
      if (Math.abs(e) < 2e-4 && Math.abs(rate) < 2e-4) return 0;
      const wWant = Math.sign(e) * Math.min(MAX_TURN, 0.6 * Math.abs(e), Math.sqrt(1.2 * ship.rcsAngular * Math.abs(e)));
      return clamp((wWant - rate) / (ship.rcsAngular * 0.5), -1, 1);
    };
    const behind = angle > (150 * Math.PI) / 180;
    c.torque.x = 0;
    c.torque.y = behind ? 0 : axis(pitch, ship.w.y);
    c.torque.z = behind ? clamp((MAX_TURN - ship.w.z) / (ship.rcsAngular * 0.5), -1, 1) : axis(yaw, ship.w.z);
  }
}

/** A body-fixed direction (lat, lon) in system axes at time t. */
function fixedToSystemDir(body: Body, t: number, lat: number, lon: number): Vec3 {
  const f = bodyFrame(body, t);
  const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180;
  const x = Math.cos(la) * Math.cos(lo), y = Math.cos(la) * Math.sin(lo), z = Math.sin(la);
  return vec3(f.x.x * x + f.y.x * y + f.z.x * z, f.x.y * x + f.y.y * y + f.z.y * z, f.x.z * x + f.y.z * y + f.z.z * z);
}

/**
 * The small-rock plan: hover 200 m over the site (feet), or climbing, high
 * enough over the site to clear the rock's long ends by 500 m; going round
 * at least 500 m clear of its highest ground.
 */
function hoverPlan(ship: Ship, body: Body, aim: Aim, ground: Ground, climbing: boolean): HoverPlan {
  const top = body.def.radius + terrainOf(body).max;
  const safeRadius = top + 500;
  const hover = climbing ? Math.max(300, safeRadius - aim.groundRadius) : 200;
  return { body, aim, ground, gear: ship.landingGear, rcs: ship.rcsAccel, hover, safeRadius };
}

/**
 * The clamp plan: as the small-rock landing, but nose down, her grapple's pads
 * (Ship.noseReach forward of her origin) brought down to the aim along `line`.
 */
function clampPlan(ship: Ship, body: Body, aim: Aim, ground: Ground, line: 'radial' | 'axis' | 'normal', hop = false): HoverPlan {
  const p = hoverPlan(ship, body, aim, ground, false);
  const gear = { foot: ship.grappleReach, span: ship.grapple?.padRadius ?? ship.landingGear.span };
  if (hop) {
    // A change of grip: round the rock clear of its highest ground by her whole reach from her origin (she may be
    // broadside to it going round) and a margin, and down from that height over the new grip.
    const clear = Math.max(HOP_CLEAR.least, hullReach(ship.hullSpheres ?? hullFor('packet')) + HOP_CLEAR.margin);
    const top = body.def.radius + terrainOf(body).max;
    return { ...p, gear, noseDown: true, line, safeRadius: Math.min(p.safeRadius, top + clear), hover: Math.min(p.hover, clear) };
  }
  return { ...p, gear, noseDown: true, line };
}
/** A change of grip's hop (clampPlan hop): at least this far clear of the rock, and her reach plus this margin, m. */
export const HOP_CLEAR = { least: 40, margin: 25 };

const fmtKm = (m: number) => (m >= 2000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
