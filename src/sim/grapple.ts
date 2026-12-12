// The rock grapple: the Packet clamps on to a small asteroid nose-first and
// pushes the whole rock with her drive (mining stage 1d, docs/mining.md). Pure
// and DOM-free: the fitted item, which bodies may be clamped, the capture rule,
// the rule for when the drive may push, the pair's mass and drive, and the
// record of rocks that have been moved off their own orbits.
//
// ------------------------------------------------------------------ the physics
//
// Why nose-first. The Packet lands tail-down on her legs. Thrusting from
// there points the drive into the rock: the exhaust pushes the rock back about
// as hard as the anchors pull it forward, and blasts the ground. So she clamps
// on with a grapple at her nose and pushes with the drive pointing out into
// space. A legs-down Packet never moves a rock (ship.ts: opening the throttle
// there lifts her off, as on any world).
//
// The grapple. Four lattice arms carry four pads 6 m beyond her nose, on a
// circle 8 m round her axis. Each pad is a 4 m plate with a ground screw
// driven through the loose surface layer; the screws hold her on (200 kN of
// pull-out, against weights of a few kN at most on the rocks where it may be
// used), the plates take the push. The push is limited by what the ground
// bears: 50 m2 of plate at 200 kPa, 10 MN, a quarter of her drive's 39 MN. So
// she pushes at a quarter throttle. (200 kPa is compacted regolith below the
// loose top layer; a real rubble pile such as Bennu may be weaker still.
// The rule is one figure for every rock: not modelled per rock.)
//
// The pair. Clamped, ship and rock are one body: mass = her dry mass + what
// she carries + propellant + the rock (from its GM: mu / G). The drive's push
// (10 MN) over that mass is the pair's acceleration; the rocket equation on
// that mass is the pair's delta-v (pairFigures). The rock is carried exactly
// as cargo is (loading.ts applyCargo): the propellant aboard is unchanged by
// clamping or letting go, only what it is worth. The pair's orbit is taken to
// be the rock's centre: her own mass moves the pair's centre of mass by
// m_ship / (m_ship + m_rock) of her distance from it, 1 cm on Bennu, and that
// is not counted (stated simplification).
//
// Torque. The push must pass through the pair's centre of mass, or it turns
// the pair. The rock's centre stands for that centre (uniform density; the
// lumpy shape's own centroid is not computed). A line of thrust `miss` metres
// off it makes a torque F miss, which her attitude thrusters must cancel: 1 MN
// of thruster push (0.25 m/s2 on her full 4,006 t) at the tail, `lever`
// metres from the centre. So the push is allowed only while F miss <= F_rcs
// lever, and the thrusters' propellant for that, miss / lever of the main
// drive's, is spent with it (pushRule's overhead). The thrusters' small push
// sideways on the pair is not counted.
//
// Spin. Clamped away from a pole, her axis turns with the rock and the push is
// swept round with it, averaging to its part along the spin axis. The drive is
// allowed only within PUSH_AXIS of the spin axis (a pole); within that, the
// flight follows her real, turning nose (ship.ts), so the small part across
// the axis really is wasted. Despinning (tug.ts despin) is not done: the
// game's bodies turn about a fixed axis set by their tilt, which cannot be
// stopped or turned yet. Planned pushes are along the mean (the spin axis).
import type { Elements, Vec3 } from './kepler';
import { vec3 } from './kepler';
import type { Body } from './system';
import { sphereOfInfluence } from './system';
import { ANCHOR, anchorsHold, sitesOn, surfaceGravity } from './landings';
import { bodyFrame, groundNormal, landedState, noseOf, spinRate, type Ground, type Landed, type Touchdown } from './surface';
import { applyCargo, setLoaded, type Loadable } from './loading';
import { PACKET_DRY_MASS, PACKET_TANK, fullPropellant, stationProfile, type Account, type Economy } from './trade';
import { CLAMP } from './tug';
import { isLumpy } from './worldground';

const D = Math.PI / 180;
/** Newton's constant, m^3 kg^-1 s^-2. */
export const G = 6.674e-11;

// ------------------------------------------------------------------ the item

export interface Grapple {
  id: string;
  name: string;
  /** Price fitted at a yard, credits. */
  price: number;
  /** Share of the price a yard pays to take it off again. */
  resale: number;
  /** Mass, tonnes: carried like cargo (mining.ts shipLoad). */
  mass: number;
  /** How far the pads stand forward of her nose tip, m. */
  reach: number;
  /** Radius of the circle the four pads stand on, m. */
  padRadius: number;
  /** Bearing area of the four pads, m^2. */
  padArea: number;
  /** Pressure the ground under the pads is taken to bear, Pa. */
  bearing: number;
  /** Pull-out strength of the four ground screws together, N. */
  hold: number;
  blurb: string;
}

export const GRAPPLE: Grapple = {
  id: 'grapple',
  name: 'Rock grapple',
  price: 6000,
  resale: 0.5,
  mass: 60,
  reach: 6,
  padRadius: 8,
  padArea: 50,
  bearing: 200e3,
  hold: 200e3,
  blurb: 'Four lattice arms at the nose with 4 m thrust pads and ground screws: clamps nose-first on a small rock to push it. 60 t.',
};

const GRAPPLES = new Map([[GRAPPLE.id, GRAPPLE]]);
export const grappleById = (id: string | null | undefined): Grapple | null => (id ? GRAPPLES.get(id) ?? null : null);

/** The most the pads can push on the ground, N: 10 MN. */
export const grapplePush = (g: Grapple = GRAPPLE): number => g.padArea * g.bearing;

/** Where things are along the Packet's axis, m from her origin (ship.ts NOSE_TIP and BELLY_GEAR.foot). */
export const PACKET_AXIS = { noseTip: 57, tail: 56.25 };
/** Her drive's acceleration on full tanks, empty hold (ship.ts Ship.accel's start). */
export const PACKET_BASE_ACCEL = 9.81;
/** Her full mass, kg: dry plus full tanks. */
export const PACKET_FULL_KG = (PACKET_DRY_MASS + fullPropellant(PACKET_TANK)) * 1000;
/** Her drive's thrust, N: 1 g on her full mass, 39 MN. */
export const PACKET_THRUST = PACKET_BASE_ACCEL * PACKET_FULL_KG;
/** Her attitude thrusters' push along any axis, N: 0.25 m/s^2 (ship.ts rcsAccel) on her full mass, 1 MN. */
export const PACKET_RCS_FORCE = 0.25 * PACKET_FULL_KG;

/** Yards that fit the grapple: the same as fit mining gear (developed stations; not carriers or surface fields). */
export function grappleSoldAt(econ: Economy, stationId: string): boolean {
  const p = stationProfile(econ, stationId);
  if (!p || p.kind === 'carrier') return false;
  return p.kind === 'sol' ? p.dev >= 0.5 : p.dev >= 0.4;
}

export interface GrappleDeal { ok: boolean; reason?: string; credits: number; balance: number }

/**
 * Fit the grapple at a yard (commit false: just quote). It goes on the nose,
 * the mining gear under the keel aft: both may be fitted together. Their
 * masses add.
 */
export function fitGrapple(econ: Economy, stationId: string, commit = true, g: Grapple = GRAPPLE): GrappleDeal {
  const a = econ.account;
  const no = (reason: string): GrappleDeal => ({ ok: false, reason, credits: 0, balance: a.credits });
  if (!grappleSoldAt(econ, stationId)) return no('No yard here fits a grapple');
  if (a.grapple) return no(`${grappleById(a.grapple)?.name ?? 'A grapple'} is already fitted`);
  if (g.price > a.credits) return no(`${g.name} costs ${g.price.toLocaleString('en-GB')} cr; you have ${Math.round(a.credits).toLocaleString('en-GB')} cr`);
  if (commit) {
    a.credits -= g.price;
    a.grapple = g.id;
  }
  return { ok: true, credits: g.price, balance: a.credits - (commit ? 0 : g.price) };
}

/** Take the grapple off at a yard, which pays its resale share (commit false: just quote). */
export function removeGrapple(econ: Economy, stationId: string, commit = true): GrappleDeal {
  const a = econ.account, g = grappleById(a.grapple);
  if (!g) return { ok: false, reason: 'No grapple fitted', credits: 0, balance: a.credits };
  if (!grappleSoldAt(econ, stationId)) return { ok: false, reason: 'No yard here takes a grapple', credits: 0, balance: a.credits };
  const pay = Math.round(g.price * g.resale);
  if (commit) {
    a.credits += pay;
    a.grapple = null;
  }
  return { ok: true, credits: pay, balance: a.credits + (commit ? 0 : pay) };
}

/** The grapple's mass if fitted, tonnes. */
export const grappleMass = (account: Account): number => grappleById(account.grapple)?.mass ?? 0;

// ------------------------------------------------------------------ which rocks

/** A body's mass, kg, from its GM. */
export const rockMass = (body: Body | { def: { mu: number } }): number => body.def.mu / G;

/** Moons that may be clamped and moved: Mars's two small ones (no other planet's). */
const MOVABLE_MOONS = new Set(['phobos', 'deimos']);

/**
 * Why this body cannot be clamped to (null: it can). Small lumpy bodies
 * where the anchors' rule holds (landings.ts anchorsHold: gravity under
 * 0.04 m/s^2); not the moons of the major planets, bar Phobos and Deimos; and
 * never a body with a station or a base on or round it.
 */
export function clampRefusal(body: Body): string | null {
  const d = body.def;
  if (d.kind === 'star' || d.kind === 'station' || d.kind === 'ship' || d.kind === 'visitor') return `${d.name} is not a rock`;
  if (!isLumpy(d)) return `${d.name} is a world, not a small rock`;
  if (d.kind === 'moon' && !MOVABLE_MOONS.has(d.id)) return `${d.name} is a moon of a major planet: not to be moved`;
  if (!anchorsHold(d)) return `${d.name} pulls too hard (${surfaceGravity(d).toFixed(3)} m/s2): the grapple is for rocks under ${(ANCHOR.hold / ANCHOR.refMass).toFixed(2)} m/s2`;
  if (sitesOn(d.id).length) return `${d.name} has a base on it`;
  if (body.children.some((c) => c.def.kind === 'station')) return `${d.name} has a station`;
  return null;
}

// ------------------------------------------------------------------ capture

/** How the pads met the ground (ship.ts measures it at the pads). */
export interface NoseContact {
  /** Speed of the pads into the ground along its normal, m/s (positive in). */
  down: number;
  /** Speed of the pads across the ground, m/s. */
  side: number;
  /** Between her nose and the ground's inward normal, rad. */
  angle: number;
  /** Slope of the ground: its normal against the vertical from the centre, rad. */
  slope: number;
  /** Her rate of turn against the rock's, rad/s. */
  rate: number;
  lat: number;
  lon: number;
}

/**
 * The capture rule, the grapple's like the anchors' (landings.ts judgeRock)
 * and the tug's (tug.ts CLAMP):
 *   clamps:   pads in at most 0.3 m/s, across at most 0.1 m/s, within 15 deg
 *             of square to the face, turning within 0.01 rad/s of the rock,
 *             on a face no steeper than 40 deg (the screws find no purchase
 *             beyond, as for the feet);
 *   rebounds: anything else up to 1 m/s (folded speed: down plus half across,
 *             as touchdowns are judged), no harm done; the pads spring her off;
 *   hard:     1 to 3 m/s, the arms and collar damaged as the square of the
 *             speed past 1 m/s, (s - 1)^2 / (3 - 1)^2, and she rebounds;
 *   crash:    past 3 m/s: she has driven her nose into the rock.
 */
export const GRIP = { speed: 0.3, side: CLAMP.speed, angle: CLAMP.angle * D, rate: CLAMP.rate, slope: ANCHOR.slope, bounce: 1, wreck: 3 };

export function judgeClamp(c: NoseContact): Touchdown {
  const impact = Math.hypot(Math.max(0, c.down), 0.5 * c.side);
  const base = { site: null, pad: null, impact };
  if (impact > GRIP.wreck) return { ...base, kind: 'crash', damage: 1, reason: `struck nose-first at ${impact.toFixed(1)} m/s` };
  if (impact > GRIP.bounce) {
    const damage = Math.min(1, ((impact - GRIP.bounce) / (GRIP.wreck - GRIP.bounce)) ** 2);
    if (damage >= 1) return { ...base, kind: 'crash', damage: 1, reason: `struck nose-first at ${impact.toFixed(1)} m/s` };
    return { ...base, kind: 'hard', damage, bounce: true, reason: `struck nose-first at ${impact.toFixed(1)} m/s: grapple and collar damaged, she rebounds` };
  }
  const why: string[] = [];
  if (c.down > GRIP.speed) why.push(`too fast in (${c.down.toFixed(2)} m/s; the screws bite under ${GRIP.speed})`);
  if (c.side > GRIP.side) why.push(`sliding across at ${c.side.toFixed(2)} m/s`);
  if (c.angle > GRIP.angle) why.push(`${(c.angle / D).toFixed(0)} deg off square to the face`);
  if (c.rate > GRIP.rate) why.push(`turning ${(c.rate / D).toFixed(2)} deg/s against the rock`);
  if (c.slope > GRIP.slope) why.push(`a ${(c.slope / D).toFixed(0)} deg face: the screws find no purchase`);
  if (why.length) return { ...base, kind: 'ground', damage: 0, bounce: true, reason: `the grapple could not bite: ${why.join('; ')}; the pads spring her off` };
  return { ...base, kind: 'ground', damage: 0, clamped: true, reason: `clamped nose-first at ${c.down.toFixed(2)} m/s` };
}

// ------------------------------------------------------------------ pushing

/** Greatest angle between her axis and the rock's spin axis for the drive to push, rad. */
export const PUSH_AXIS = 5 * D;

export interface PushReport {
  ok: boolean;
  /** Why not, for the pilot; empty when ok. */
  reason: string;
  /** Distance from the rock's centre to her line of thrust, m. */
  miss: number;
  /** The most `miss` may be for her thrusters to hold the turn, m. */
  missMax: number;
  /** Her axis against the rock's spin axis, rad (0 for a rock that does not turn). */
  offAxis: number;
  /** Thruster propellant spent holding the torque, as a share of the main drive's. */
  overhead: number;
  /** Which way the pair goes on average, unit, system axes: along the spin axis, or her nose on a rock that does not turn. */
  axis: Vec3;
  /** Her nose now, unit, system axes. */
  nose: Vec3;
}

/** May the drive push the rock she is clamped to, at time t? (thrust: the push, N.) */
export function pushRule(body: Body, landed: Landed, t: number, thrust = Math.min(PACKET_THRUST, grapplePush())): PushReport {
  const s = landedState(body, landed, t);
  const nose = noseOf(s.q);
  const r = s.r;
  // Distance from the centre to the line through her origin along her nose.
  const cx = r.y * nose.z - r.z * nose.y, cy = r.z * nose.x - r.x * nose.z, cz = r.x * nose.y - r.y * nose.x;
  const miss = Math.hypot(cx, cy, cz);
  const lever = Math.hypot(r.x, r.y, r.z) + PACKET_AXIS.tail;
  const missMax = (PACKET_RCS_FORCE * lever) / thrust;
  const f = bodyFrame(body, t);
  const spins = Math.abs(spinRate(body, t)) > 1e-9;
  const along = nose.x * f.z.x + nose.y * f.z.y + nose.z * f.z.z;
  const offAxis = spins ? Math.acos(Math.min(1, Math.abs(along))) : 0;
  const axis = spins ? vec3(f.z.x * Math.sign(along || 1), f.z.y * Math.sign(along || 1), f.z.z * Math.sign(along || 1)) : nose;
  const report = { miss, missMax, offAxis, overhead: miss / lever, axis, nose };
  if (!landed.clamped) return { ...report, ok: false, reason: 'not clamped nose-first: a ship on her legs cannot push a rock (her drive would blast it)' };
  const inward = -(r.x * nose.x + r.y * nose.y + r.z * nose.z);
  if (inward <= 0) return { ...report, ok: false, reason: 'her nose points away from the rock' };
  if (offAxis > PUSH_AXIS) {
    const hours = (2 * Math.PI) / Math.abs(spinRate(body, t)) / 3600;
    return { ...report, ok: false, reason: `${body.def.name} turns once in ${hours.toFixed(1)} h: a push ${(offAxis / D).toFixed(0)} deg off its spin axis would be swept round with it (clamp within ${(PUSH_AXIS / D).toFixed(0)} deg of a pole)` };
  }
  if (miss > missMax) return { ...report, ok: false, reason: `her line of thrust passes ${miss.toFixed(0)} m from ${body.def.name}'s centre: her thrusters can hold the turn only within ${missMax.toFixed(0)} m` };
  return { ...report, ok: true, reason: '' };
}

/**
 * The pair's drive and tanks: her dry mass, `loadTonnes` carried (cargo and
 * fitted gear) and `rockTonnes` clamped. The push is the drive's, capped by
 * what the pads bear when a rock is clamped; the acceleration is that over the
 * mass with full tanks (the drive throttles down as they empty, as ship.ts
 * holds it); delta-v on full tanks by the rocket equation on the whole mass.
 * With no rock: exactly loading.ts loadedFigures.
 */
export function pairFigures(loadTonnes: number, rockTonnes: number, baseAccel = PACKET_BASE_ACCEL): { dvCapacity: number; accel: number; push: number; mass: number } {
  const P = fullPropellant(PACKET_TANK);
  const m = PACKET_DRY_MASS + Math.max(0, loadTonnes) + Math.max(0, rockTonnes);
  const thrust = baseAccel * (PACKET_DRY_MASS + P) * 1000;
  const push = rockTonnes > 0 ? Math.min(thrust, grapplePush()) : thrust;
  return { dvCapacity: PACKET_TANK.exhaustVelocity * Math.log((m + P) / m), accel: push / ((m + P) * 1000), push, mass: (m + P) * 1000 };
}

/** A ship that may carry a rock: as loading.ts Loadable, plus the rock's mass counted in (kg, 0 for none). */
export interface PairLoadable extends Loadable {
  clampMass: number;
}

/**
 * The ship's load or rock has changed: new capacity and drive, the same
 * propellant aboard (as loading.ts applyCargo, with the rock as cargo).
 */
export function applyPairLoad(s: PairLoadable, loadTonnes: number, rockKg: number, baseAccel = PACKET_BASE_ACCEL): void {
  applyCargo(s, loadTonnes + rockKg / 1000, baseAccel);
  s.accel = pairFigures(loadTonnes, rockKg / 1000, baseAccel).accel;
  s.clampMass = rockKg;
}

/** For a ship just restored from a save (its dvSpent saved with this load): figures only (loading.ts setLoaded). */
export function setPairLoaded(s: PairLoadable, loadTonnes: number, rockKg: number, baseAccel = PACKET_BASE_ACCEL): void {
  setLoaded(s, loadTonnes + rockKg / 1000, baseAccel);
  s.accel = pairFigures(loadTonnes, rockKg / 1000, baseAccel).accel;
  s.clampMass = rockKg;
}

/**
 * Where to clamp on at a pole (pole +1 north, -1 south): the point nearest
 * the spin axis whose ground faces within 7.5 deg of along it, so she can
 * come down the axis and meet it square; failing that, of the points within
 * half what her thrusters can hold (pushRule's missMax), the squarest. `angle` is that
 * face's tilt from the axis, rad; `miss` the point's distance from the axis, m.
 */
/** A face this near square to the axis is good enough to clamp on at a pole, rad (half GRIP.angle). */
const POLE_FACE = 7.5 * D;

export function polePoint(body: Body, ground: Ground, pole: 1 | -1, g: Grapple = GRAPPLE): { lat: number; lon: number; angle: number; miss: number } {
  const R = body.def.radius;
  const lever = R + PACKET_AXIS.noseTip + g.reach + PACKET_AXIS.tail;
  const rho = Math.min(0.5 * (PACKET_RCS_FORCE * lever) / Math.min(PACKET_THRUST, grapplePush(g)), 0.2 * R);
  let best = { lat: 90 * pole, lon: 0, angle: Infinity, miss: 0 };
  for (let ring = 0; ring <= 8; ring++) {
    const d = (rho * ring) / 8;
    for (let k = 0; k < (ring ? 12 : 1); k++) {
      const lat = pole * (90 - d / R / D), lon = k * 30 - 180;
      const n = groundNormal(ground, lat, lon);
      const angle = Math.acos(Math.max(-1, Math.min(1, n.z * pole)));
      if (angle < best.angle - 1e-4) best = { lat, lon, angle, miss: d };
    }
    // The nearest ring with a face square enough (half the grip's limit) will do: the nearer the axis, the less the thrusters spend.
    if (best.angle <= POLE_FACE) return best;
  }
  return best;
}

// ------------------------------------------------------------------ moved rocks

/** A rock off its own orbit, for the save. */
export interface MovedRock { id: string; parent: string; el: Elements }

/**
 * Put a body on a new orbit round the same parent (a pushed rock): its first
 * orbit kept as elements0, its sphere of influence worked out again.
 */
export function moveRock(body: Body, el: Elements): void {
  const def = body.def;
  body.def = { ...def, elements: { ...el }, elements0: def.elements0 ?? def.elements };
  if (body.parent) body.soi = sphereOfInfluence(body.def, body.parent.def.mu);
}

/** Every body that has been moved, as the save keeps them. */
export const movedRocks = (bodies: readonly Body[]): MovedRock[] =>
  bodies.filter((b) => b.def.elements0 && b.def.elements && b.parent).map((b) => ({ id: b.def.id, parent: b.parent!.def.id, el: { ...b.def.elements! } }));

/** Put a body back on its own orbit. */
export function unmoveRock(body: Body): void {
  const def = body.def;
  if (!def.elements0) return;
  const { elements0, ...rest } = def;
  body.def = { ...rest, elements: elements0 };
  if (body.parent) body.soi = sphereOfInfluence(body.def, body.parent.def.mu);
}

/**
 * After a load: every body moved now goes back to its own orbit, then those
 * the save lists go where it has them. Returns the bodies changed (for their
 * orbit lines). A rock is never moved to another parent.
 */
export function restoreMovedRocks(bodies: readonly Body[], list: readonly MovedRock[], find: (id: string) => Body | undefined): Body[] {
  const changed = new Set<Body>();
  for (const b of bodies) if (b.def.elements0) (unmoveRock(b), changed.add(b));
  for (const m of list) {
    const b = find(m.id);
    if (!b || b.parent?.def.id !== m.parent) continue;
    moveRock(b, m.el);
    changed.add(b);
  }
  return [...changed];
}
