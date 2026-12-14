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
// Spin: pulsed pushing. The game's bodies turn about a fixed axis (z tilted
// about x by def.tilt); despinning is not done (tug.ts despin is ready when a
// body's attitude can change). Clamped, her axis turns with the rock: her
// nose sweeps a cone about the spin axis, of half-angle `cone` (0 at a pole,
// 90 deg at the equator, where the cone is the equatorial plane). A push has a
// fixed inertial target direction d, and the drive fires only while her nose,
// seen along the spin axis, is within a window of +-theta of d's bearing (the
// "phase" of the turn: at the equator that is the angle between her thrust and
// d itself). Over a window the push along d while firing is
//   efficiency = n_k d_k + sin(cone) d_p sin(theta) / theta
// (n_k, d_k: her nose's and d's parts along the axis; d_p: d's part across
// it), sin(theta)/theta = 0.955 at 30 deg in the plane, and the drive fires a
// share theta / pi of the time (1/6 at 30 deg). The sideways part of each
// pulse is really delivered: the flight integrates the actual thrust vector,
// exactly over each step (gatedThrust: the integral of her turning nose over
// the part of the step inside the window, in closed form), so the result does
// not depend on the step or the time warp. Within PUSH_AXIS of the spin axis (a
// pole), or for a d with no part across the axis, there is no window: the
// drive fires all the time, as before, and the push averages to the axis.
// Propellant is spent only while firing.
import type { Elements, Vec3 } from './kepler';
import { vec3, wrapPi } from './kepler';
import type { Body } from './system';
import { sphereOfInfluence } from './system';
import { ANCHOR, anchorsHold, sitesOn, surfaceGravity } from './landings';
import { bodyFrame, fixedDir, groundNormal, landedState, noseOf, spinRate, type Ground, type Landed, type Touchdown } from './surface';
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

/** Classes whose grapple is built in, not a fitting: the hoy (asteroid tug). main.ts keeps one fitted and the yard will not take it off. */
export const GRAPPLE_BUILT_IN: ReadonlySet<string> = new Set(['hoy']);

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
  if (a.grappleBuiltIn && !a.grapple) a.grapple = g.id; // a tug's own, put back free
  if (a.grapple) return no(`${grappleById(a.grapple)?.name ?? 'A grapple'} is already fitted`);
  if (Object.values(a.arms ?? {}).includes('clamp')) return no('The nose takes the rock grapple or the boarding clamp, not both: take the clamp off first');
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
  if (a.grappleBuiltIn) return { ok: false, reason: 'Her grapple is built in: a tug is made round it', credits: 0, balance: a.credits };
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

// ------------------------------------------------------------------ stowing and deploying
//
// The grapple stows (owner, 2026-12-13: it stood out in front of her nose all
// the time and in the way of the docking port). Each of the four arms is a
// three-stage telescopic box boom on a slewing pedestal: a turntable on her
// forward shoulders (two on the roof's, two on the keel's) GRAPPLE_RIG.rootX
// from her origin, 34 m aft of the docking collar, with a hydraulic luffing
// ram. Stowed, the boom is run in to GRAPPLE_RIG.retracted and lies aft along
// its shoulder in saddles, its pad folded face-down into a nest on the hull:
// nothing of it stands forward of about 25 m, so the port's approach and its
// collar are clear. Deploying (fraction 0 to 1 of GRAPPLE_RIG.seconds):
//   0 to 0.5   the boom luffs up off its saddles (to about 30 deg) and slews
//              out through the outboard side and round to point forward;
//   0.45-0.85  the two inner stages run out (to about 40 m);
//   0.8 to 1   the wrist turns the pad from face-down to facing forward.
// Stowing is the same backwards. Deployed, the pads' faces stand
// GRAPPLE.reach forward of her nose tip on the circle GRAPPLE.padRadius round
// the port's axis, as every clamp rule has them (judgeClamp, polePoint,
// settleNose through Ship.noseReach). She clamps on only fully deployed, and
// docks only fully stowed. The poses are the model's (render/ships/grapple.ts
// draws exactly these), in metres, ship axes: +x nose, +y port, +z up.

export const GRAPPLE_RIG = {
  /** Time to deploy or stow, s. */
  seconds: 10,
  /** The pedestals' station along her axis, m (design x 9: the hull nearly full width, aft of the bridge glazing). */
  rootX: 22.5,
  /** The boom run in, hinge to wrist pivot, m. */
  retracted: 15.5,
  /** Wrist pivot to the pad's mid-plane, m. */
  wrist: 0.9,
  /** Pad plate: thickness and radius, m (4 m plates). */
  padThick: 0.35,
  padRadius: 2,
  /** How far the boom luffs up while it slews round, rad. */
  lift: 30 * D,
  /** The docking port's axis: height in ship axes, m (docking.ts SHIP_PORT.pos.z; the pads stand round it). */
  portZ: -4.4,
};

/** One arm's fixed figures: its pedestal (on the hull's facet, `n` out of it), and how far its stowed boom tips up to follow the hull aft. */
interface ArmDef { root: Vec3; n: Vec3; stowLift: number; side: 1 | -1; upper: boolean }
const unit3 = (x: number, y: number, z: number): Vec3 => { const m = Math.hypot(x, y, z); return vec3(x / m, y / m, z / m); };
/** Port roof, starboard roof, port keel, starboard keel. Roots 1.5 m out from the shoulder facets (render/ships/packet.ts STATIONS at design x 9). */
const ARM_DEFS: ArmDef[] = ([1, -1] as const).flatMap((s) => [
  { root: vec3(GRAPPLE_RIG.rootX, 9.39 * s, 6.27), n: unit3(0, 0.625 * s, 0.781), stowLift: 3.4 * D, side: s, upper: true },
  { root: vec3(GRAPPLE_RIG.rootX, 10.32 * s, -8.47), n: unit3(0, 0.581 * s, -0.814), stowLift: 0.6 * D, side: s, upper: false },
]).sort((p, q) => Number(q.upper) - Number(p.upper));

const dot3 = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross3 = (a: Vec3, b: Vec3): Vec3 => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const add3 = (a: Vec3, b: Vec3, k = 1): Vec3 => vec3(a.x + b.x * k, a.y + b.y * k, a.z + b.z * k);
const norm3 = (a: Vec3): Vec3 => unit3(a.x, a.y, a.z);
const smooth01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Each arm's working figures, from where its pad must stand deployed. */
const ARMS = ARM_DEFS.map((a) => {
  const g = GRAPPLE, R = g.padRadius / Math.SQRT2;
  const face = vec3(PACKET_AXIS.noseTip + g.reach, a.side * R, GRAPPLE_RIG.portZ + (a.upper ? R : -R));
  const wrist = add3(face, vec3(1, 0, 0), -(GRAPPLE_RIG.wrist + GRAPPLE_RIG.padThick / 2));
  const D3 = vec3(wrist.x - a.root.x, wrist.y - a.root.y, wrist.z - a.root.z);
  const length = Math.hypot(D3.x, D3.y, D3.z), u = norm3(D3);
  const aft = vec3(-1, 0, 0);
  // Slewing out through the outboard side: b, the pedestal's sideways axis, points outboard.
  let b = norm3(cross3(a.n, aft));
  if (b.y * a.side < 0) b = vec3(-b.x, -b.y, -b.z);
  let psi = Math.atan2(dot3(u, b), dot3(u, aft));
  if (psi < 0) psi += 2 * Math.PI;
  return { ...a, aft, b, face, length, psi, eps: Math.asin(dot3(u, a.n)) };
});

/** One arm's pose: every point and axis the model needs, ship axes, m. */
export interface ArmPose {
  /** The turntable: its centre (the luffing hinge) and axis out of the hull. */
  root: Vec3;
  n: Vec3;
  /** The turntable's heading now: the boom's direction flattened onto it. */
  heading: Vec3;
  /** The boom's frame: x along it, z its back (away from the hull when stowed), y = z cross x. */
  x: Vec3; y: Vec3; z: Vec3;
  /** Hinge to wrist pivot, m; and how far the inner stages are run out, 0..1. */
  length: number;
  extend: number;
  /** The wrist pivot at the boom's end. */
  wrist: Vec3;
  /** The pad's frame: p the face's normal (the way it pushes), q and r across it; how far the wrist has turned it out, 0..1. */
  p: Vec3; q: Vec3; r: Vec3;
  unfold: number;
  /** The pad's mid-plane centre and its face's centre. */
  centre: Vec3;
  face: Vec3;
  /** Whether the arm is on her roof's shoulder (else her keel's), and on her port side (+y). */
  upper: boolean;
  port: boolean;
}

/** The grapple's four arms at deployed fraction d (0 stowed, 1 out). Pure. */
export function grapplePose(d: number): ArmPose[] {
  const us = smooth01(d / 0.5), ue = smooth01((d - 0.45) / 0.4), up = smooth01((d - 0.8) / 0.2);
  return ARMS.map((a) => {
    const psi = a.psi * us;
    const eps = a.stowLift + (a.eps - a.stowLift) * us + GRAPPLE_RIG.lift * Math.sin(Math.PI * us);
    const heading = add3(vec3(a.aft.x * Math.cos(psi), a.aft.y * Math.cos(psi), a.aft.z * Math.cos(psi)), a.b, Math.sin(psi));
    const x = add3(vec3(heading.x * Math.cos(eps), heading.y * Math.cos(eps), heading.z * Math.cos(eps)), a.n, Math.sin(eps));
    const z = add3(vec3(-heading.x * Math.sin(eps), -heading.y * Math.sin(eps), -heading.z * Math.sin(eps)), a.n, Math.cos(eps));
    const y = cross3(z, x);
    const length = GRAPPLE_RIG.retracted + (a.length - GRAPPLE_RIG.retracted) * ue;
    const wrist = add3(a.root, x, length);
    // The pad turns from face-down (against the hull's nest) to facing straight forward.
    const down = vec3(-z.x, -z.y, -z.z), fwd = vec3(1, 0, 0);
    const om = Math.acos(Math.max(-1, Math.min(1, dot3(down, fwd))));
    const k0 = Math.sin((1 - up) * om) / Math.sin(om), k1 = Math.sin(up * om) / Math.sin(om);
    const p = norm3(add3(vec3(down.x * k0, down.y * k0, down.z * k0), fwd, k1));
    const q = norm3(add3(y, p, -dot3(y, p)));
    const r = cross3(p, q);
    const centre = add3(wrist, p, GRAPPLE_RIG.wrist);
    const face = add3(centre, p, GRAPPLE_RIG.padThick / 2);
    return { root: { ...a.root }, n: { ...a.n }, heading, x, y, z, length, extend: ue, wrist, p, q, r, unfold: up, centre, face, upper: a.upper, port: a.side > 0 };
  });
}

/**
 * How far out the pads stand, as a share of GRAPPLE.reach forward of her
 * nose tip (0 while they are aft of it, as stowed; 1 deployed): her foremost
 * point is her nose tip plus that share of her grapple's reach (Ship.noseReach).
 */
let outMemo = { d: NaN, out: 0 };
export function grappleOut(d: number): number {
  if (d >= 1) return 1;
  if (d <= 0) return 0;
  if (d !== outMemo.d) {
    const front = Math.max(...grapplePose(d).map((a) => a.face.x + GRAPPLE_RIG.padRadius * Math.sqrt(Math.max(0, 1 - a.p.x * a.p.x))));
    outMemo = { d, out: Math.max(0, Math.min(1, (front - PACKET_AXIS.noseTip) / GRAPPLE.reach)) };
  }
  return outMemo.out;
}

/** The deployed fraction after dt seconds of driving towards `want` (1 out, 0 stowed): linear in time, so a long step (time warp) lands exactly on the end. */
export function stepDeploy(d: number, want: 0 | 1, dt: number, seconds = GRAPPLE_RIG.seconds): number {
  if (!(dt > 0)) return d;
  return want ? Math.min(1, d + dt / seconds) : Math.max(0, d - dt / seconds);
}

/** What the grapple rules need of a ship. */
export interface GrappleHolder {
  grapple: Grapple | null;
  grappleDeployed: number;
  crashed: boolean;
  docked: unknown;
  landed: { clamped?: boolean } | null;
}

/** Why the grapple cannot be run out now (null: it can). Not in port: docked, it stays stowed. */
export function deployRefusal(s: GrappleHolder): string | null {
  if (!s.grapple) return 'No rock grapple fitted (b: station services at a yard)';
  if (s.crashed) return 'Ship lost';
  if (s.docked) return 'Docked: the grapple stays stowed in port (u: undock first)';
  return null;
}

/** Why the grapple cannot be stowed now (null: it can): not while it holds a rock. */
export function stowRefusal(s: GrappleHolder): string | null {
  if (!s.grapple) return 'No rock grapple fitted';
  if (s.landed?.clamped) return 'Clamped to a rock: let go first (u)';
  return null;
}

/** Why she cannot clamp on now for want of the grapple being out (null: it is fully out). */
export function clampNotReady(s: GrappleHolder): string | null {
  if (!s.grapple) return 'No rock grapple fitted (b: station services at a yard)';
  if (s.grappleDeployed < 1) return `The grapple is not out (${Math.round(s.grappleDeployed * 100)}%)`;
  return null;
}

/** Why she cannot dock now for the grapple (null: stowed, or none): its pads stand 6 m beyond her port. */
export function grappleDockRefusal(s: GrappleHolder): string | null {
  if (!s.grapple || s.grappleDeployed <= 0) return null;
  return `The grapple is ${s.grappleDeployed >= 1 ? 'out' : `${Math.round(s.grappleDeployed * 100)}% out`}: its pads stand beyond her docking port. Stow it first (5 menu or space.grapple.stow())`;
}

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

/** Within this angle of the spin axis she is at a pole: her nose barely turns, so the drive fires all the time (no window), rad. */
export const PUSH_AXIS = 5 * D;
/** The firing window's half-angle, rad: 30 deg unless set, between 10 and 60. */
export const PUSH_WINDOW = { def: 30 * D, min: 10 * D, max: 60 * D };
/** A push sending less than this share of her thrust along the way asked, while firing, is refused as useless. */
export const PUSH_MIN_EFFICIENCY = 0.2;
/** The window clamped to its range, rad. */
export const pushWindow = (w: number | undefined): number =>
  Math.min(PUSH_WINDOW.max, Math.max(PUSH_WINDOW.min, Number.isFinite(w) ? (w as number) : PUSH_WINDOW.def));

export interface PushReport {
  ok: boolean;
  /** Why not, for the pilot; empty when ok. */
  reason: string;
  /** Distance from the rock's centre to her line of thrust, m. */
  miss: number;
  /** The most `miss` may be for her thrusters to hold the turn, m. */
  missMax: number;
  /**
   * Her axis against the rock's spin axis, rad (0 for a rock that does not
   * turn): the half-angle of the cone her nose sweeps as the rock turns, the
   * directions she can reach. 0 at a pole, 90 deg at the equator.
   */
  offAxis: number;
  /** Within PUSH_AXIS of the spin axis: the drive fires all the time, the push averaging to the axis. */
  polar: boolean;
  /** Thruster propellant spent holding the torque, as a share of the main drive's. */
  overhead: number;
  /** The spin axis, unit, system axes, the way her nose points along it (her nose itself on a rock that does not turn): where a push with no window goes on average. */
  axis: Vec3;
  /** Her nose now, unit, system axes. */
  nose: Vec3;
}

/**
 * May the drive push the rock she is clamped to, at time t? (thrust: the
 * push, N.) Only clamped nose-first, nose into the rock, with her line of
 * thrust near enough the centre for her thrusters to hold the torque. Where
 * on the rock she is clamped decides only which ways she can push and how
 * well (pushGate), not whether.
 */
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
  const spins = Math.abs(spinRate(body, t)) > 1e-12;
  const along = nose.x * f.z.x + nose.y * f.z.y + nose.z * f.z.z;
  const offAxis = spins ? Math.acos(Math.min(1, Math.abs(along))) : 0;
  const sg = Math.sign(along || 1);
  const axis = spins ? vec3(f.z.x * sg, f.z.y * sg, f.z.z * sg) : nose;
  const report = { miss, missMax, offAxis, polar: offAxis <= PUSH_AXIS, overhead: miss / lever, axis, nose };
  if (!landed.clamped) return { ...report, ok: false, reason: 'not clamped nose-first: a ship on her legs cannot push a rock (her drive would blast it)' };
  const inward = -(r.x * nose.x + r.y * nose.y + r.z * nose.z);
  if (inward <= 0) return { ...report, ok: false, reason: 'her nose points away from the rock' };
  if (miss > missMax) return { ...report, ok: false, reason: `her line of thrust passes ${miss.toFixed(0)} m from ${body.def.name}'s centre: her thrusters can hold the turn only within ${missMax.toFixed(0)} m` };
  return { ...report, ok: true, reason: '' };
}

// ------------------------------------------------------------------ pulsed pushing

/** The ways a push may be asked for: along the pair's orbit, or along the spin axis. */
export type PushDirName = 'prograde' | 'retrograde' | 'radial' | 'antiradial' | 'normal' | 'antinormal' | 'axis';
export const PUSH_DIRS: readonly [PushDirName, string][] = [
  ['prograde', 'Prograde'], ['retrograde', 'Retrograde'], ['radial', 'Radial out'], ['antiradial', 'Radial in'],
  ['normal', 'Normal'], ['antinormal', 'Antinormal'], ['axis', 'Along the spin axis'],
];
export const isPushDirName = (x: unknown): x is PushDirName => typeof x === 'string' && PUSH_DIRS.some(([k]) => k === x);

/**
 * A named push direction, unit, system axes: from the pair's state (r, v)
 * round the rock's parent, as ship.ts orbitFrame has prograde, normal and
 * radial; 'axis' is the report's axis.
 */
export function pushDirection(name: PushDirName, r: Vec3, v: Vec3, axis: Vec3): Vec3 {
  if (name === 'axis') return { ...axis };
  const vm = Math.hypot(v.x, v.y, v.z);
  const p = vec3(v.x / vm, v.y / vm, v.z / vm);
  const nx = r.y * v.z - r.z * v.y, ny = r.z * v.x - r.x * v.z, nz = r.x * v.y - r.y * v.x, nm = Math.hypot(nx, ny, nz);
  const n = vec3(nx / nm, ny / nm, nz / nm);
  const o = vec3(p.y * n.z - p.z * n.y, p.z * n.x - p.x * n.z, p.x * n.y - p.y * n.x);
  const pick = name === 'prograde' || name === 'retrograde' ? p : name === 'normal' || name === 'antinormal' ? n : o;
  const sg = name === 'retrograde' || name === 'antinormal' || name === 'antiradial' ? -1 : 1;
  return vec3(pick.x * sg, pick.y * sg, pick.z * sg);
}

/** How a push towards d goes from where she is clamped. */
export interface PushGate {
  ok: boolean;
  /** Why it cannot, for the pilot; empty when ok. */
  reason: string;
  /** No window: the drive fires all the time (at a pole, on a rock that does not turn, or for a d along the axis). */
  always: boolean;
  /** The window's half-angle used, rad (pi when always). */
  window: number;
  /** Share of the time the drive fires: window / pi, or 1. */
  duty: number;
  /** Her thrust along d while firing, as a share of the thrust, averaged over the window. */
  efficiency: number;
  /** Her thrust across d while firing, the same way: really delivered, sideways. */
  side: number;
  /** duty x efficiency: the pair's Δv along d per Δv of thrust time (a burn takes Δv / (accel share)). */
  share: number;
  /** The half-angle of the cone her nose sweeps about the spin axis, rad (PushReport.offAxis). */
  cone: number;
}

interface PushGeometry {
  n: Vec3; k: Vec3; nk: number; rho: number;
  /** In the spin plane: e1 towards d's bearing (or her nose's, with no window), e2 = k x e1. */
  e1: Vec3; e2: Vec3;
  /** Her nose's bearing from e1 about k, rad. */
  psi0: number;
  spins: boolean; always: boolean; cone: number;
}

function pushGeometry(body: Body, landed: Landed, t: number, d: Vec3): PushGeometry {
  const n = noseOf(landedState(body, landed, t).q);
  const f = bodyFrame(body, t), k = f.z;
  const spins = Math.abs(spinRate(body, t)) > 1e-12;
  const nk = n.x * k.x + n.y * k.y + n.z * k.z;
  const np = vec3(n.x - nk * k.x, n.y - nk * k.y, n.z - nk * k.z), rho = Math.hypot(np.x, np.y, np.z);
  const dk = d.x * k.x + d.y * k.y + d.z * k.z;
  const dpv = vec3(d.x - dk * k.x, d.y - dk * k.y, d.z - dk * k.z), dp = Math.hypot(dpv.x, dpv.y, dpv.z);
  const cone = spins ? Math.acos(Math.min(1, Math.abs(nk))) : 0;
  const always = !spins || cone <= PUSH_AXIS || dp < Math.sin(PUSH_AXIS);
  let e1: Vec3;
  if (!always) e1 = vec3(dpv.x / dp, dpv.y / dp, dpv.z / dp);
  else if (rho > 1e-12) e1 = vec3(np.x / rho, np.y / rho, np.z / rho);
  else {
    const a = Math.abs(k.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0);
    const c = a.x * k.x + a.y * k.y + a.z * k.z, m = Math.hypot(a.x - c * k.x, a.y - c * k.y, a.z - c * k.z);
    e1 = vec3((a.x - c * k.x) / m, (a.y - c * k.y) / m, (a.z - c * k.z) / m);
  }
  const e2 = vec3(k.y * e1.z - k.z * e1.y, k.z * e1.x - k.x * e1.z, k.x * e1.y - k.y * e1.x);
  const psi0 = Math.atan2(np.x * e2.x + np.y * e2.y + np.z * e2.z, np.x * e1.x + np.y * e1.y + np.z * e1.z);
  return { n, k, nk, rho, e1, e2, psi0, spins, always, cone };
}

/**
 * How a push towards d (unit, system axes) with a firing window of +-window
 * goes from where she is clamped, at time t: the share of the time she fires,
 * the share of her thrust along d and across it while she does, and whether
 * it is worth doing at all (at least PUSH_MIN_EFFICIENCY along d).
 */
export function pushGate(body: Body, landed: Landed, t: number, d: Vec3, window = PUSH_WINDOW.def): PushGate {
  const g = pushGeometry(body, landed, t, d);
  const th = g.always ? Math.PI : pushWindow(window);
  // The mean of her thrust direction while firing.
  let m: Vec3;
  if (!g.spins) m = g.n;
  else {
    const sinc = g.always ? 0 : Math.sin(th) / th;
    m = vec3(g.nk * g.k.x + g.rho * sinc * g.e1.x, g.nk * g.k.y + g.rho * sinc * g.e1.y, g.nk * g.k.z + g.rho * sinc * g.e1.z);
  }
  const efficiency = m.x * d.x + m.y * d.y + m.z * d.z;
  const side = Math.hypot(m.x - efficiency * d.x, m.y - efficiency * d.y, m.z - efficiency * d.z);
  const duty = g.always ? 1 : th / Math.PI;
  const out = { always: g.always, window: th, duty, efficiency, side, share: duty * efficiency, cone: g.cone };
  if (efficiency >= PUSH_MIN_EFFICIENCY) return { ...out, ok: true, reason: '' };
  const name = body.def.name, deg = (g.cone / D).toFixed(0);
  const reach = !g.spins
    ? `${name} does not turn: she can push only the way her nose points`
    : g.cone <= PUSH_AXIS
      ? `clamped at a pole, her push goes along ${name}'s spin axis and nowhere else; clamp nearer the equator to push across it`
      : g.cone >= 90 * D - PUSH_AXIS
        ? `clamped at the equator, her nose sweeps ${name}'s equatorial plane as it turns, and cannot push along the spin axis; clamp at a pole for that`
        : `clamped ${deg} deg from ${name}'s spin axis, her nose sweeps a cone of that half-angle as it turns, and that way lies outside it`;
  return { ...out, ok: false, reason: `only ${Math.max(0, efficiency * 100).toFixed(0)}% of her thrust would go that way: ${reach}` };
}

/**
 * Where her turning nose stands against a push's window at time t, for a
 * planned push flown in whole windows (Ship.pushStep): whether the window is
 * open now and, if so, how long until it closes (s), if not, how long until
 * it opens (s); and `yield(th)`, the Δv
 * along d one whole window of half-angle th delivers per m/s2 of push,
 * (n_k d_k 2 th + sin(cone) d_p 2 sin th) / spin rate. `always`: no window
 * (pole, a d along the axis, or a rock that does not turn).
 */
export function pushPhase(body: Body, landed: Landed, t: number, d: Vec3, window: number): { always: boolean; open: boolean; closes: number; opens: number; yield: (th: number) => number } {
  const g = pushGeometry(body, landed, t, d);
  const w = Math.abs(spinRate(body, t));
  if (g.always) return { always: true, open: true, closes: Infinity, opens: 0, yield: () => Infinity };
  const th = Math.min(Math.PI, Math.max(1e-6, window));
  const psi = wrapPi(g.psi0), sg = Math.sign(spinRate(body, t));
  const open = Math.abs(psi) < th;
  // The bearing runs forwards for a rock turning the usual way, backwards for one turning the other.
  const closes = open ? (sg >= 0 ? th - psi : th + psi) / w : 0;
  const TAU = 2 * Math.PI, opens = open ? 0 : ((((sg >= 0 ? -th - psi : psi - th) % TAU) + TAU) % TAU) / w;
  const dk = d.x * g.k.x + d.y * g.k.y + d.z * g.k.z, dp = Math.sqrt(Math.max(0, 1 - dk * dk));
  return { always: false, open, closes, opens, yield: (a: number) => (g.nk * dk * 2 * a + g.rho * dp * 2 * Math.sin(a)) / w };
}

/** What a planned push of `dv` along d costs, flown in whole windows (Ship.pushStep, shapePush). */
export interface PushBudget {
  /** Δv of thrust fired, m/s (the main drive's; the thrusters' share for the torque comes on top). */
  firing: number;
  /** From the first window opening to the last one closing, s (it may first wait up to a turn for a window to open). */
  span: number;
  /** dv / firing: the share of the thrust fired that goes along d. */
  efficiency: number;
  /** Share of the span the drive fires. */
  duty: number;
  /** Windows fired, the last trimmed to what is left (0: no window, firing throughout). */
  windows: number;
  /** One turn of the rock, s (Infinity for one that does not turn). */
  turn: number;
}

/**
 * The budget of a planned push of `dv` m/s along d at `accel` (the pair's
 * push, m/s2): whole windows, each giving accel x yield(window) along d,
 * then the last trimmed about the same centre to give what is left. For a
 * long push the efficiency tends to the window's sin(th)/th figure (pushGate)
 * and the span to dv / (accel x efficiency x duty); a push smaller than one
 * window fires in one narrow pulse, nearly all of it along d.
 */
export function pushBudget(body: Body, landed: Landed, t: number, d: Vec3, window: number, dv: number, accel: number): PushBudget {
  const g = pushGate(body, landed, t, d, window);
  const ph = pushPhase(body, landed, t, d, g.window);
  const w = Math.abs(spinRate(body, t)), turn = w > 0 ? (2 * Math.PI) / w : Infinity;
  if (ph.always || !(dv > 0)) {
    const firing = g.efficiency > 0 ? dv / g.efficiency : Infinity;
    return { firing, span: firing / accel, efficiency: g.efficiency, duty: 1, windows: 0, turn };
  }
  const th = g.window, per = accel * ph.yield(th);
  let N = Math.floor(dv / per);
  let rest = dv - N * per, firing: number, span: number;
  if (rest <= 1e-9 * dv && N >= 1) {
    firing = (N * accel * 2 * th) / w;
    span = (N - 1) * turn + (2 * th) / w;
    rest = 0;
  } else {
    let lo = 0, hi = th;
    for (let i = 0; i < 60; i++) {
      const mid = 0.5 * (lo + hi);
      if (accel * ph.yield(mid) > rest) hi = mid;
      else lo = mid;
    }
    firing = (accel * 2 * (N * th + hi)) / w;
    span = N * turn + (N ? th + hi : 2 * hi) / w;
    N += 1;
  }
  return { firing, span, efficiency: dv / firing, duty: firing / accel / span, windows: N, turn };
}

/**
 * Her thrust and the firing window over the turning rock's phase, between
 * bearings lo and hi (lo <= hi, rad from d's bearing): the measure of the part
 * inside the windows (centred on 0 mod 2 pi, +-th; th >= pi: always), and the
 * integrals of cos and sin over it. Whole turns in closed form, then the rest.
 */
function gateIntegral(lo: number, hi: number, th: number): { L: number; C: number; S: number } {
  if (th >= Math.PI) return { L: hi - lo, C: Math.sin(hi) - Math.sin(lo), S: Math.cos(lo) - Math.cos(hi) };
  const TAU = 2 * Math.PI, N = Math.floor((hi - lo) / TAU);
  let L = N * 2 * th, C = N * 2 * Math.sin(th), S = 0;
  const a0 = lo + N * TAU;
  for (let m = Math.ceil((a0 - th) / TAU); m * TAU - th < hi; m++) {
    const a = Math.max(a0, m * TAU - th), b = Math.min(hi, m * TAU + th);
    if (b > a) { L += b - a; C += Math.sin(b) - Math.sin(a); S += Math.cos(a) - Math.cos(b); }
  }
  return { L, C, S };
}

/**
 * The gated push over a step from t to t + dt, exactly: `out` is the mean over
 * the step of her thrust direction while the drive fires (zero while it
 * waits), so accel x out is the step's mean push and accel x out x dt its
 * whole impulse, however long the step and however many turns it spans. The
 * return is the share of the step the drive fires (propellant is spent only
 * then). Her nose is taken to turn at the rock's spin rate at mid-step
 * (constant for every rock but a tidally locked moon, whose rate follows its
 * orbit).
 */
export function gatedThrust(body: Body, landed: Landed, t: number, dt: number, d: Vec3, window: number, out: Vec3): number {
  const g = pushGeometry(body, landed, t, d);
  // (Not held to PUSH_WINDOW's range here: a planned push trims its last window to what is left, pushPhase.)
  const th = g.always ? Math.PI : Math.min(Math.PI, Math.max(1e-6, window));
  const w = spinRate(body, t + dt / 2), span = Math.abs(w) * dt;
  if (!g.spins || span < 1e-9) {
    const on = th >= Math.PI || Math.abs(wrapPi(g.psi0)) <= th ? 1 : 0;
    out.x = g.n.x * on; out.y = g.n.y * on; out.z = g.n.z * on;
    return on;
  }
  const a = g.psi0, b = g.psi0 + w * dt;
  const I = gateIntegral(Math.min(a, b), Math.max(a, b), th);
  const ax = (g.nk * I.L) / span, c = (g.rho * I.C) / span, s = (g.rho * I.S) / span;
  out.x = g.k.x * ax + g.e1.x * c + g.e2.x * s;
  out.y = g.k.y * ax + g.e1.y * c + g.e2.y * s;
  out.z = g.k.z * ax + g.e1.z * c + g.e2.z * s;
  return I.L / span;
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

/** A face this near square to the radial line is good enough to clamp on at the equator, rad. */
const EQUATOR_FACE = 7.5 * D;

/**
 * Where to clamp on near the equator, for pushes across the spin axis
 * (pulsed pushing): coming down the radial line, her thrust passes through
 * the centre (miss 0), so what matters is a face square to that line. Of the
 * points within 6 deg of the equator, every 3 deg of longitude, those whose
 * face is within 7.5 deg of square to the radial line; of them the nearest to
 * longitude `nearLon` (under her), favouring the equator itself; failing any,
 * the squarest. `angle` is the face's tilt from the radial line, rad.
 */
export function equatorPoint(ground: Ground, nearLon = 0): { lat: number; lon: number; angle: number; miss: number } {
  let best: { lat: number; lon: number; angle: number; miss: number; score: number } | null = null;
  let squarest = { lat: 0, lon: nearLon, angle: Infinity, miss: 0 };
  for (const lat of [0, 3, -3, 6, -6]) {
    for (let k = 0; k < 120; k++) {
      const lon = k * 3 - 180;
      const n = groundNormal(ground, lat, lon), u = fixedDir(lat, lon);
      const angle = Math.acos(Math.max(-1, Math.min(1, n.x * u.x + n.y * u.y + n.z * u.z)));
      if (angle < squarest.angle) squarest = { lat, lon, angle, miss: 0 };
      if (angle > EQUATOR_FACE) continue;
      // Degrees of travel over the ground, the equator's latitude counting double.
      const score = Math.abs(wrapPi((lon - nearLon) * D)) / D + 2 * Math.abs(lat);
      if (!best || score < best.score) best = { lat, lon, angle, miss: 0, score };
    }
  }
  if (!best) return squarest;
  const { score: _s, ...at } = best;
  void _s;
  return at;
}

// ------------------------------------------------------------------ moved rocks

/** A rock off its own orbit, for the save: its parent now (another than its first, if a push carried it across a sphere of influence). */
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

/**
 * Put a body on an orbit round another parent: a pushed rock carried across
 * a sphere of influence (ship.ts, a clamped pair coasting or pushing into a
 * planet's sphere, or out of it). Its first orbit and parent are kept
 * (elements0, parent0) so that it can be put back. `el` is round `to`.
 * The System's list of bodies is not reordered: a rock always comes after
 * the planets and moons it can be carried to (they are made first).
 */
export function rehomeRock(body: Body, to: Body, el: Elements): void {
  const def = body.def, from = body.parent;
  if (from && from !== to) {
    const k = from.children.indexOf(body);
    if (k >= 0) from.children.splice(k, 1);
  }
  if (!to.children.includes(body)) to.children.push(body);
  const parent0 = def.parent0 ?? def.parent;
  body.def = { ...def, parent: to.def.id, elements: { ...el }, elements0: def.elements0 ?? def.elements };
  if (parent0 && parent0 !== to.def.id) body.def.parent0 = parent0;
  else delete body.def.parent0;
  body.parent = to;
  body.orbitMu = to.def.mu + body.def.mu;
  body.soi = sphereOfInfluence(body.def, to.def.mu);
}

/** Every body that has been moved, as the save keeps them. */
export const movedRocks = (bodies: readonly Body[]): MovedRock[] =>
  bodies.filter((b) => b.def.elements0 && b.def.elements && b.parent).map((b) => ({ id: b.def.id, parent: b.parent!.def.id, el: { ...b.def.elements! } }));

/** Put a body back on its own orbit (round its own first parent, found by `find`). */
export function unmoveRock(body: Body, find?: (id: string) => Body | undefined): void {
  if (!body.def.elements0) return;
  const home = body.def.parent0 ? find?.(body.def.parent0) : undefined;
  if (home) rehomeRock(body, home, body.def.elements0);
  const { elements0, parent0: _p, ...rest } = body.def;
  void _p;
  body.def = { ...rest, elements: elements0! };
  if (body.parent) body.soi = sphereOfInfluence(body.def, body.parent.def.mu);
}

/**
 * After a load: every body moved now goes back to its own orbit, then those
 * the save lists go where it has them, round the parent it has (a rock
 * carried into a planet's sphere goes back round that planet). Returns the
 * bodies changed (for their orbit lines).
 */
export function restoreMovedRocks(bodies: readonly Body[], list: readonly MovedRock[], find: (id: string) => Body | undefined): Body[] {
  const changed = new Set<Body>();
  for (const b of [...bodies]) if (b.def.elements0) (unmoveRock(b, find), changed.add(b));
  for (const m of list) {
    const b = find(m.id);
    if (!b) continue;
    if (b.parent?.def.id === m.parent) moveRock(b, m.el);
    else {
      const to = find(m.parent);
      if (!to) continue;
      rehomeRock(b, to, m.el);
    }
    changed.add(b);
  }
  return [...changed];
}
