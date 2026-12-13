// Surface rovers, stage 1 (docs/rovers.md): what a rover is, and how one
// drives on real ground. Pure, DOM-free; main.ts feeds it the ground, the
// rocks, the air and the sunlight of whatever world she is on (generic: no
// world is a special case), and draws her (render/ships/rover.ts).
//
// THE MODEL
//   A rigid six-wheeled body on the body-fixed ground (lat, lon, the radius
//   of her wheels' contact), moving in the local level plane with a heading.
//   Her velocity is kept in her own axes: vf forward, vs to her right, vu
//   straight up (radial). Each step (DT, on a fixed grid of the sim clock, so
//   the result is the same at any time warp and however frames divide time):
//   - the ground under her wheels: slope along and across her, from the
//     ground's radius half a wheelbase fore and aft and half a track each side;
//   - normal force N = m g cos(slope), g = GM / r^2 of the world she is on;
//   - the tyres' grip, a friction circle of radius mu N (mu from what the
//     ground is made of: GRIP), shared between drive or braking along her
//     and the side force that turns her and holds her on a side slope. Ask
//     for more and she slides: the steering saturates (she understeers) and
//     the longitudinal force is cut in proportion;
//   - drive force from her motors: their stall force, then power over speed,
//     then nothing past her top wheel speed; rolling resistance crr N; air
//     drag 0.5 rho CdA v^2 where there is air (Titan's matters; Mars's barely);
//   - gravity along the slope, so she slows going up, runs away going down,
//     and on ground steeper than atan(mu) slides even with the brakes on;
//   - vertically, she follows the ground while it pushes up on her; where it
//     falls away faster than gravity can pull her down (a crest taken faster
//     than sqrt(g R_crest)) she leaves it and flies ballistically, and lands
//     with an impact the suspension takes up to SAFE_IMPACT;
//   - rocks (sim/rockfield.ts, the same ones drawn): too big to climb, a
//     collision (damage by speed); smaller ones, a jolt and, fast in low
//     gravity, a hop; sliding sideways into one faster than the trip speed
//     sqrt(2 g (sqrt(h^2 + (T/2)^2) - h)) rolls her over;
//   - power: a store of batteries and fuel cells, drawn by the motors (power
//     over efficiency) and by life support and heaters (crewed) or a standby
//     trickle, and fed by the solar panels on her roof in sunlight.
// At rest (on the ground, still, nothing asked of her, the slope held by
// her brakes) time skips ahead in one step: only her power changes.
//
// Units: metres, seconds, kilograms, joules; latitude and longitude in
// degrees; heading in radians from north towards east (clockwise seen from above).
import type { Ground } from './surface';
import { rangeBearing } from './surface';
import type { Material } from './worldground';

const D = Math.PI / 180;

/** Fixed time step, s, on the grid t = k DT. */
export const DT = 1 / 50;
/** Most steps one advance may take (a minute and a half of driving); past that she is moved on without them. */
export const MAX_STEPS = 4500;

/** 'rover' is the light rover (its id kept for saves); 'heavy' the heavy one. */
export type RoverClassId = 'rover' | 'heavy';

/**
 * A kind of rover (data like sim/shipclass.ts; one kind for now). Lengths m,
 * masses tonnes, forces N, powers W, energy kWh.
 */
export interface RoverClass {
  id: RoverClassId;
  name: string;
  blurb: string;
  /** Overall length, width and height to the cab roof, m. */
  length: number;
  width: number;
  height: number;
  /** Front axle to rear axle (the middle pair half way), and wheel centre to wheel centre across, m. */
  wheelbase: number;
  track: number;
  wheelRadius: number;
  wheelWidth: number;
  /** Belly over the ground, m (rocks taller than this between the wheels strike it). */
  clearance: number;
  /** Centre of mass over the ground, m. */
  cgHeight: number;
  /** Suspension travel each way, m (drawn; and how much rough ground the wheels soak up). */
  travel: number;
  /** Tallest step her wheels climb, m (about a wheel radius on a rocker-arm six-wheeler). */
  climb: number;
  /** Dry mass, crew (with suits and stores), and payload she can carry, tonnes. */
  dryTonnes: number;
  crew: number;
  crewTonnes: number;
  payloadTonnes: number;
  /** All six hub motors at stall, N; their power together, W; the wheels' top speed, m/s; her cruising speed, m/s. */
  motorForce: number;
  motorPower: number;
  vmax: number;
  cruise: number;
  /** Motor and drive-train efficiency. */
  driveEff: number;
  /** Brakes, all wheels, N. */
  brakeForce: number;
  /** Wheel steering lock, rad (front and rear pairs steer, opposite ways). */
  steerMax: number;
  /** How fast the steering moves lock to lock, share of full lock per second. */
  steerRate: number;
  /** Batteries and fuel cells together, kWh. */
  energyKWh: number;
  /** Life support, heaters, avionics: crewed, and asleep (parked with nobody aboard), W. */
  hotelW: number;
  standbyW: number;
  /** Roof solar panels: area, m^2, and efficiency. */
  solarM2: number;
  solarEff: number;
  /** Drag coefficient times frontal area, m^2. */
  cdA: number;
  /** Price new, credits. */
  price: number;
  /** Her model is built in her metres over this and drawn scaled up by it (render/ships/rover.ts: each class has its own design; both share the light rover's wheel layout in model units). */
  modelScale: number;
}

/**
 * The ROVER: a pressurised six-wheeler for two (art/concepts/rover-concept.png):
 * mesh wheels on independent arms, a cab with a rear suitport hatch, a roof
 * of solar panels, a radiator, a mast with a dish, a manipulator arm.
 * Figures, checked against the real rovers they resemble:
 * - 8.6 m long, 4.4 m wide, 3.6 m to the cab roof; wheelbase 6.2 m (three
 *   axles), track 3.9 m; mesh wheels 1.5 m across (LRV-style wire mesh with
 *   chevrons, which grip loose regolith), 0.75 m of clearance.
 * - Mass 6.8 t dry: cab and pressure hull 2.2, chassis and suspension 1.2,
 *   wheels and hub motors 0.9, power (batteries 0.6, fuel cells and their
 *   tanks 0.5), life support 0.5, arm, mast and science 0.5, radiator and
 *   panels 0.4. Crew two with suits and a week's stores 0.6 t; 1.5 t payload.
 *   (A two-crew pressurised rover studied for the Moon is 4-10 t.)
 * - Drive: six 15 kW hub motors, 90 kW together; 18 kN at stall. On the Moon
 *   her grip, not her motors, limits her (0.6 x 7.4 t x 1.62 = 7.2 kN); on
 *   Mars or anywhere near 1 g, her motors do.
 * - Top wheel speed 11 m/s (40 km/h); cruising 8 m/s. Faster than the
 *   Apollo rover (about 5 m/s) because she is bigger and sprung for it; the
 *   ground, not the motors, sets how fast she can go in low gravity.
 * - Power: 500 kWh (batteries 120 kWh, fuel cells with 380 kWh of hydrogen
 *   and oxygen). Driving on the Moon at 8 m/s takes about 12 kW (rolling
 *   resistance in regolith), with 2.5 kW for life support: about 0.5 kWh a
 *   kilometre, so some 1,000 km on a full store; and in the long lunar night,
 *   parked crewed, about eight days. Panels 9 m^2 at 30%: 3.7 kW in full sun
 *   at 1 AU, overhead; enough to keep her alive by day, not to drive far on.
 * - Drag: Cd about 1 on 12 m^2 of front. On Mars at 8 m/s, 7 N; on Titan
 *   (5.4 kg/m^3) 2 kN, as much as climbing a 10 degree slope there.
 */
export const ROVER_CLASSES: Record<RoverClassId, RoverClass> = {
  rover: {
    id: 'rover', name: 'Light rover',
    blurb: 'Pressurised six-wheeled rover for two: 8.6 m, 6.8 t, mesh wheels on independent arms, 90 kW hub motors, 500 kWh of batteries and fuel cells, ' +
      'a suitport hatch, a manipulator arm and a mast. Rides in a lander\'s hold (7.4 t with her crew) and drives off beside her once landed.',
    length: 8.6, width: 4.4, height: 3.6,
    wheelbase: 6.2, track: 3.9, wheelRadius: 0.75, wheelWidth: 0.55,
    clearance: 0.75, cgHeight: 1.45, travel: 0.35, climb: 0.7,
    dryTonnes: 6.8, crew: 2, crewTonnes: 0.6, payloadTonnes: 1.5,
    motorForce: 18e3, motorPower: 90e3, vmax: 11, cruise: 8, driveEff: 0.82, brakeForce: 30e3,
    steerMax: 30 * D, steerRate: 1.2,
    energyKWh: 500, hotelW: 2500, standbyW: 400, solarM2: 9, solarEff: 0.3,
    cdA: 12,
    price: 18_000,
    modelScale: 1,
  },
  /**
   * The HEAVY ROVER (owner, 2026-12-13: "heavy rover and light rover"): the same design half as big again, for
   * worlds near 1 g, where the light rover's motors give out on a 9 degree slope.
   * - 12.9 m x 6.6 m x 5.4 m; wheels 2.25 m across; wheelbase 9.3 m, track 5.85 m; 1.1 m of clearance.
   * - 22 t dry (scaled up by area and stiffened), four crew with stores 1.2 t, 6 t payload: 23.2 t with crew.
   *   Too heavy for a pinnace's or the Lighter's 20 t hold: she rides in a Packet's or a barque's.
   * - Drive: six 70 kW hub motors, 420 kW, 115 kN at stall: at 1 g on dry rock she climbs about 25 degrees
   *   (115 kN against 23.2 t x 9.81 x sin 25 = 96 kN plus rolling), at Mars's 0.38 g grip limits her first.
   * - 2,000 kWh of batteries and fuel cells; driving at 6 m/s at 1 g on regolith (crr about 0.1) takes about
   *   140 kW, so some 80 km at 1 g; on the Moon several hundred.
   */
  heavy: {
    id: 'heavy', name: 'Heavy rover',
    blurb: 'Pressurised six-wheeled rover for four, built for worlds near 1 g: 12.9 m, 22 t, 420 kW hub motors that climb 25 degrees at 1 g, ' +
      '2,000 kWh of batteries and fuel cells. 23 t with her crew: she rides in a Packet\'s or a barque\'s hold, not a pinnace\'s or the Lighter\'s.',
    length: 12.9, width: 6.6, height: 5.4,
    wheelbase: 9.3, track: 5.85, wheelRadius: 1.125, wheelWidth: 0.83,
    clearance: 1.1, cgHeight: 2.2, travel: 0.5, climb: 1.05,
    dryTonnes: 22, crew: 4, crewTonnes: 1.2, payloadTonnes: 6,
    motorForce: 115e3, motorPower: 420e3, vmax: 9, cruise: 6, driveEff: 0.85, brakeForce: 200e3,
    steerMax: 30 * D, steerRate: 1,
    energyKWh: 2000, hotelW: 5000, standbyW: 800, solarM2: 20, solarEff: 0.3,
    cdA: 30,
    price: 60_000,
    modelScale: 1.5,
  },
};

export const isRoverClass = (x: unknown): x is RoverClassId => typeof x === 'string' && x in ROVER_CLASSES;

/** Grip and rolling resistance of mesh wheels by what the ground is made of (null: she cannot drive on it). */
export const GRIP: Record<Material, { mu: number; crr: number } | null> = {
  // Loose fine dust over packed soil: the Apollo rovers' wheels saw about 0.6 of grip and 0.1 of motion resistance.
  regolith: { mu: 0.6, crr: 0.1 },
  rock: { mu: 0.8, crr: 0.04 },
  // Cold ice is hard and, at 100 K, far less slippery than ice near melting; the mesh's chevrons bite a little.
  ice: { mu: 0.3, crr: 0.03 },
  lava: { mu: 0.8, crr: 0.05 },
  water: null,
  soil: { mu: 0.65, crr: 0.08 },
  snow: { mu: 0.35, crr: 0.15 },
  // Dune sand (Titan's is organic grains): wheels sink and slide; less grip, much more rolling resistance.
  sand: { mu: 0.45, crr: 0.2 },
  sea: null,
};

/** Landing from a hop: what the suspension takes without harm, and what breaks her outright, m/s. */
export const SAFE_IMPACT = 3;
export const WRECK_IMPACT = 9;
/** Running into a rock she cannot climb: harmless below, wrecked at, m/s. */
export const SAFE_HIT = 0.8;
export const WRECK_HIT = 7;
/** Ground clearance a bump must exceed to jolt her (smaller ones the suspension soaks up), m. */
export const BUMP_MIN = 0.3;
/** Vertical gap (m) before she counts as off the ground: any (the gap grows as (v^2 / R - g) dt^2 / 2 a step over a crest). */
const LIFT_OFF = 1e-6;

/** Mass, kg, with her crew aboard and a payload, tonnes. */
export const roverMass = (c: RoverClass, payload = 0) => (c.dryTonnes + c.crewTonnes + payload) * 1000;
/** Tonnes she takes in a hold, crew and kit included. */
export const roverTonnes = (c: RoverClass) => c.dryTonnes + c.crewTonnes;

// ---------------------------------------------------------------- figures

/** Stopping distance on the level from speed v, braking at the grip's limit, m. */
export const brakingDistance = (v: number, g: number, mu: number) => (v * v) / (2 * mu * g);
/** The steepest slope she can climb, rad: grip less rolling resistance (her motors permitting). */
export function climbLimit(c: RoverClass, g: number, grip: { mu: number; crr: number }): number {
  // Along the slope: mu N >= m g sin + crr N, N = m g cos  =>  tan <= mu - crr; motors: F >= m g (sin + crr cos).
  const byGrip = Math.atan(Math.max(0, grip.mu - grip.crr));
  const m = roverMass(c), s = c.motorForce / (m * g);
  // sin a + crr cos a = s  =>  a = asin(s / sqrt(1 + crr^2)) - atan(crr)
  const byMotor = s >= Math.hypot(1, grip.crr) ? Math.PI / 2 : Math.asin(s / Math.hypot(1, grip.crr)) - Math.atan(grip.crr);
  return Math.min(byGrip, byMotor);
}
/** The slope she slides down with the brakes on, rad. */
export const slideSlope = (mu: number) => Math.atan(mu);
/** The side slope that rolls her over standing still, rad. */
export const tipSlope = (c: RoverClass) => Math.atan(c.track / 2 / c.cgHeight);
/** Sliding sideways into an obstacle faster than this trips her over, m/s: the energy to lift her centre of mass over her wheels. */
export const tripSpeed = (c: RoverClass, g: number) => Math.sqrt(2 * g * (Math.hypot(c.cgHeight, c.track / 2) - c.cgHeight));
/** Leaving the ground over a crest of radius R at more than this, m/s. */
export const crestSpeed = (R: number, g: number) => Math.sqrt(g * R);
/** Tightest turn at speed v before she slides, m. */
export const turnRadius = (v: number, g: number, mu: number) => (v * v) / (mu * g);
/** Driving power on the level at speed v, W (at the wheels, before the motors' losses). */
export const levelPower = (c: RoverClass, v: number, g: number, crr: number, rho = 0) => (crr * roverMass(c) * g + 0.5 * rho * c.cdA * v * v) * v;
/** Range on the level at speed v on a full store, crewed, no sun, m. */
export function levelRange(c: RoverClass, v: number, g: number, crr: number, rho = 0): number {
  const P = levelPower(c, v, g, crr, rho) / c.driveEff + c.hotelW;
  return (c.energyKWh * 3.6e6 / P) * v;
}

// ---------------------------------------------------------------- state

/** A rock as the rover sees it: place (degrees), diameter and how far it stands out of the ground, m. */
export interface RoverRock {
  id: number;
  lat: number;
  lon: number;
  size: number;
  /** Height above the ground, m. */
  stands: number;
}

/** Where she is driving to on her own. */
export interface RoverAuto {
  lat: number;
  lon: number;
  /** Close enough, m. */
  arrive: number;
  /** What to call it in the news. */
  name: string;
  /** Nearest she has come, m, and when she last came 1 m nearer (sim clock, s). */
  best: number;
  since: number;
}

export interface RoverState {
  cls: RoverClassId;
  body: string;
  lat: number;
  lon: number;
  /** Radius of her wheels' contact patch, m (on the ground: the ground's radius there). */
  r: number;
  /** Heading, rad from north towards east. */
  heading: number;
  /** Speed forward and to her right over the ground, and up, m/s. */
  vf: number;
  vs: number;
  vu: number;
  /** Sim clock, s: she has been stepped to here (a multiple of DT once driven). */
  t: number;
  onGround: boolean;
  /** Energy in store, J. */
  energy: number;
  /** Condition, 0 (wrecked) .. 1. */
  hull: number;
  /** Rolled over: she cannot drive until righted. */
  tipped: boolean;
  /** Distance driven, m. */
  odometer: number;
  /** The wheels' steering now, -1 .. 1 of full lock (positive: to the right). */
  steer: number;
  /** For drawing: body pitch (nose up) and roll (right side up) from the ground under her wheels, rad; wheel turn, rad. */
  pitch: number;
  roll: number;
  spin: number;
  /** Sliding: the tyres at the limit of their grip. */
  sliding: boolean;
  auto: RoverAuto | null;
}

/** What the driver (or the autopilot) asks for. */
export interface RoverInput {
  /** Drive, -1 (full reverse) .. 1 (full ahead); against her motion it brakes. */
  throttle: number;
  /** Steering, -1 (full left) .. 1 (full right). */
  steer: number;
  /** Brakes, 0 .. 1. */
  brake: number;
  /** Someone aboard (life support on). */
  crewed: boolean;
}

export const IDLE: RoverInput = { throttle: 0, steer: 0, brake: 0, crewed: false };

/** The world she drives on, from main.ts (or a test). */
export interface RoverEnv {
  /** The ground's radius at (lat, lon), m: the same ground ships land on and the patch draws. */
  ground: Ground;
  /** The body's GM, m^3/s^2. */
  mu: number;
  /** What the ground is made of there (default regolith). */
  material?: (lat: number, lon: number) => Material;
  /** Air density at a radius, kg/m^3 (none: airless). */
  rho?: (r: number) => number;
  /** Rocks within a radius (m) of a point, with how far they stand out (none: no rocks). */
  rocks?: (lat: number, lon: number, radius: number) => RoverRock[];
  /** Sunlight on a level panel now, W/m^2 (0 at night). Held for one advance. */
  sun?: number;
}

/** A new rover standing still on the ground at (lat, lon), heading `heading` rad, full of power. */
export function newRover(cls: RoverClassId, body: string, lat: number, lon: number, heading: number, ground: Ground, t: number): RoverState {
  const c = ROVER_CLASSES[cls];
  return {
    cls, body, lat, lon, r: ground(lat, lon), heading: wrap(heading), vf: 0, vs: 0, vu: 0, t, onGround: true,
    energy: c.energyKWh * 3.6e6, hull: 1, tipped: false, odometer: 0, steer: 0, pitch: 0, roll: 0, spin: 0, sliding: false, auto: null,
  };
}

const wrap = (a: number) => {
  a %= 2 * Math.PI;
  return a > Math.PI ? a - 2 * Math.PI : a <= -Math.PI ? a + 2 * Math.PI : a;
};
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
/** Her speed over the ground, m/s. */
export const speedOf = (s: RoverState) => Math.hypot(s.vf, s.vs);
export const energyShare = (s: RoverState) => s.energy / (ROVER_CLASSES[s.cls].energyKWh * 3.6e6);
/** She can be driven: not wrecked, not on her side. (A flat store still lets her steer and brake.) */
export const drivable = (s: RoverState) => s.hull > 0 && !s.tipped;

// ---------------------------------------------------------------- the rock cache

/** Rocks near her, refreshed as she moves (asking the field is too slow to do each step). */
export class RockCache {
  rocks: RoverRock[] = [];
  private lat = NaN;
  private lon = NaN;
  /** Rocks already jolting her (by id), so one rock jolts once per crossing. */
  readonly under = new Set<number>();
  constructor(readonly radius = 60, readonly refresh = 20) {}
  near(s: RoverState, env: RoverEnv, R: number): RoverRock[] {
    if (!env.rocks) return this.rocks;
    const moved = Number.isNaN(this.lat) ? Infinity : Math.hypot((s.lat - this.lat) * D * R, (s.lon - this.lon) * D * R * Math.cos(s.lat * D));
    if (moved > this.refresh) {
      this.rocks = env.rocks(s.lat, s.lon, this.radius).filter((r) => r.stands >= BUMP_MIN);
      this.lat = s.lat;
      this.lon = s.lon;
    }
    return this.rocks;
  }
  clear(): void {
    this.lat = this.lon = NaN;
    this.rocks = [];
    this.under.clear();
  }
}

// ---------------------------------------------------------------- the step

/** One step of DT. Returns news (a crash, a tip, a flat store), if any. */
export function stepRover(s: RoverState, inp: RoverInput, env: RoverEnv, cache: RockCache = cacheFor(s), dt = DT): string[] {
  const c = ROVER_CLASSES[s.cls];
  const news: string[] = [];
  const m = roverMass(c);
  const g = env.mu / (s.r * s.r);
  const R = s.r;
  const kN = 1 / (D * R), kE = 1 / (D * R * Math.max(1e-6, Math.cos(s.lat * D)));
  const sh = Math.sin(s.heading), ch = Math.cos(s.heading);
  // The ground at a point (east, north) metres from her.
  const G = (e: number, n: number) => env.ground(s.lat + n * kN, s.lon + e * kE, s.r + 2);
  const a = c.wheelbase / 2, w = c.track / 2;
  const g0 = G(0, 0);
  const grade = (G(sh * a, ch * a) - G(-sh * a, -ch * a)) / (2 * a);
  const cross = (G(ch * w, -sh * w) - G(-ch * w, sh * w)) / (2 * w);
  s.pitch = Math.atan(grade);
  s.roll = Math.atan(cross);
  const mat = env.material?.(s.lat, s.lon) ?? 'regolith';
  const grip = GRIP[mat] ?? { mu: 0.05, crr: 0.5 }; // (water: she is not meant to be there; she wallows)
  const ok = drivable(s);
  const powered = ok && s.energy > 0;

  // The wheels turn towards what is asked, at the rack's speed.
  const want = ok ? clamp(inp.steer, -1, 1) : s.steer;
  const ds = c.steerRate * dt;
  s.steer += clamp(want - s.steer, -ds, ds);

  const rho = env.rho ? env.rho(s.r + c.height / 2) : 0;
  const v2 = s.vf * s.vf + s.vs * s.vs, v = Math.sqrt(v2);
  const drag = v > 0 ? (0.5 * rho * c.cdA * v2) / m : 0;
  const dragF = v > 0 ? (drag * s.vf) / v : 0, dragS = v > 0 ? (drag * s.vs) / v : 0;

  let wheelPower = 0;
  let omega = 0;
  s.sliding = false;
  if (s.onGround) {
    const cp = 1 / Math.sqrt(1 + grade * grade + cross * cross);
    const N = m * g * cp;
    const lim = (grip.mu * N) / m; // the tyres' most, m/s^2
    const agF = (-g * grade) / Math.sqrt(1 + grade * grade);
    const agS = (-g * cross) / Math.sqrt(1 + cross * cross);
    // Drive or brake along her.
    const thr = powered ? clamp(inp.throttle, -1, 1) : 0;
    let brake = clamp(inp.brake, 0, 1) * c.brakeForce;
    let drive = 0;
    if (!ok) brake = c.brakeForce; // wrecked or on her side: she does not roll
    else if (thr !== 0 && s.vf * thr < -0.05) brake = Math.max(brake, Math.abs(thr) * c.brakeForce); // against her motion: brakes first
    else if (thr !== 0) {
      const sp = Math.abs(s.vf);
      drive = thr * Math.min(c.motorForce, c.motorPower / Math.max(sp, 0.1)) * clamp((c.vmax - sp) / 0.5, 0, 1);
    } else if (Math.abs(s.vf) < 0.1 && brake === 0) brake = c.brakeForce; // stopped and nothing asked: the parking brake holds her
    // Rolling resistance (wheels turning), never past a stop; none with the brakes on (their grip is the tyres').
    const braking = brake > 0 && drive === 0;
    const rr = (grip.crr * N) / m;
    const rrF = !braking && Math.abs(s.vf) > 1e-6 ? Math.sign(s.vf) * Math.min(rr, Math.abs(s.vf) / dt) : 0;
    let aF: number;
    if (braking) {
      // Braking: whatever stops her this step (and holds her on a slope), up to the brakes' force.
      const b = brake / m;
      aF = clamp(-s.vf / dt - agF + dragF, -b, b);
    } else aF = drive / m;
    // Steering: all-wheel (front and rear pairs opposite), so the turn's centre is level with her middle axle.
    const delta = s.steer * c.steerMax;
    const wCmd = (s.vf * Math.tan(delta)) / a;
    // The side force that turns her, holds her against a side slope and kills any sideways slip.
    let aS = wCmd * s.vf - agS + dragS - s.vs / dt;
    // Traction control: the motors give no more than the grip left over from the turn (her controller, as any
    // electric drive's, stops the wheels spinning up). Full throttle on the Light rover asks 2.4 m/s^2, more than
    // Mars's regolith holds (0.6 x 3.7): before 2026-12-13 that read SLIDING at 2 km/h on level ground.
    if (!braking && aF !== 0) {
      const room = Math.sqrt(Math.max(0, lim * lim - aS * aS));
      if (Math.abs(aF) > room) aF = Math.sign(aF) * room;
    }
    // The friction circle.
    const need = Math.hypot(aF, aS);
    let k = 1;
    if (need > lim) {
      k = lim / need;
      aF *= k;
      aS *= k;
      s.sliding = Math.abs(s.vs) > 0.05 || need > lim * 1.01;
      if (!braking && Math.abs(aS) <= lim) s.sliding = false; // only the drive's ask clipped: no slip sideways
    }
    omega = wCmd * k;
    const vf0 = s.vf, vs0 = s.vs;
    s.vf += (aF + agF + omega * vs0 - rrF - dragF) * dt;
    s.vs += (aS + agS - omega * vf0 - dragS) * dt;
    // Sliding sideways, rolling resistance (ploughing) on the side too.
    if (Math.abs(s.vs) > 1e-6 && s.sliding) s.vs -= Math.sign(s.vs) * Math.min((grip.mu * N) / m * 0.1 * dt, Math.abs(s.vs));
    if (drive !== 0) wheelPower = Math.max(0, drive * vf0);
    s.heading = wrap(s.heading + omega * dt);
    // Standing too steep across, or nose up or down, she goes over.
    if (ok && (Math.abs(s.roll) > tipSlope(c) || Math.abs(s.pitch) > Math.atan(a / c.cgHeight))) {
      s.tipped = true;
      news.push('She has rolled over on the slope');
    }
  } else {
    s.vf -= dragF * dt;
    s.vs -= dragS * dt;
  }

  // Where she goes over the ground this step (east, north, m).
  const flat = s.onGround ? 1 / Math.sqrt(1 + grade * grade) : 1;
  let de = (s.vf * sh + s.vs * ch) * flat * dt, dn = (s.vf * ch - s.vs * sh) * flat * dt;

  // Rocks.
  if (env.rocks && (de !== 0 || dn !== 0)) {
    const rocks = cache.near(s, env, R);
    const hl = c.length / 2, hw = c.width / 2;
    const still: number[] = [];
    for (const rk of rocks) {
      // The rock from where she will be, in her axes (forward, right).
      const re = (rk.lon - s.lon) / kE - de, rn = (rk.lat - s.lat) / kN - dn;
      const f = re * sh + rn * ch, rt = re * ch - rn * sh, rr = rk.size / 2;
      if (Math.abs(f) > hl + rr || Math.abs(rt) > hw + rr) continue;
      still.push(rk.id);
      // Towards it, in her axes, and how fast she closes on it.
      const nl = Math.hypot(f, rt) || 1, nf = f / nl, ns = rt / nl;
      const closing = s.vf * nf + s.vs * ns;
      if (rk.stands > c.climb) {
        if (closing <= 0) continue;
        // A rock she cannot climb: she stops against it. Sideways into it faster than the trip speed, she goes over.
        const lateral = Math.abs(s.vs), sideways = Math.abs(ns) > 0.7 && lateral > tripSpeed(c, g);
        s.vf -= 1.1 * closing * nf;
        s.vs -= 1.1 * closing * ns;
        de = dn = 0;
        const harm = clamp((closing - SAFE_HIT) / (WRECK_HIT - SAFE_HIT), 0, 1);
        if (harm > 0) {
          s.hull = Math.max(0, s.hull - harm);
          news.push(s.hull <= 0 ? `Wrecked against a ${rk.size.toFixed(1)} m rock at ${closing.toFixed(1)} m/s` : `Hit a ${rk.size.toFixed(1)} m rock at ${closing.toFixed(1)} m/s: condition ${Math.round(s.hull * 100)}%`);
        }
        if (sideways && s.hull > 0 && !s.tipped) {
          s.tipped = true;
          news.push(`Sliding sideways into a rock at ${lateral.toFixed(1)} m/s she has rolled over`);
        }
      } else if (!cache.under.has(rk.id) && s.onGround) {
        // A rock she drives over: a jolt, lost speed, and, fast in low gravity, a hop.
        cache.under.add(rk.id);
        const sp = Math.abs(closing);
        // The wheel rides up the rock's face (its height over its radius) by what the suspension's travel does not soak up; one wheel of six lifts the body by about half.
        const kick = Math.min(0.5 * sp * Math.max(0, rk.stands - c.travel) / Math.max(rr, 0.3), 3);
        s.vu += kick;
        s.vf *= 0.97;
        if (kick > 0.05) s.onGround = false;
      }
    }
    for (const id of [...cache.under]) if (!still.includes(id)) cache.under.delete(id);
  }

  // Move, and the ground under her new place.
  const lat1 = clamp(s.lat + dn * kN, -89.999, 89.999);
  let lon1 = s.lon + de * kE;
  if (lon1 > 180) lon1 -= 360;
  else if (lon1 < -180) lon1 += 360;
  const step = Math.hypot(de, dn);
  s.lat = lat1;
  s.lon = lon1;
  s.odometer += step;
  s.spin = (s.spin + (Math.sign(s.vf) * step) / c.wheelRadius) % (2 * Math.PI);
  const g1 = env.ground(s.lat, s.lon, s.r + 2);

  // Vertically: on the ground while it holds her up; off it where it falls away faster than she falls.
  const rBall = s.r + s.vu * dt - 0.5 * g * dt * dt;
  const vBall = s.vu - g * dt;
  const vGround = (g1 - g0) / dt;
  if (s.onGround) {
    // She leaves it where the ground's vertical speed under her falls faster than gravity can follow (s.vu: last step's).
    if ((vGround - s.vu) / dt < -g && rBall > g1 + LIFT_OFF) {
      s.onGround = false;
      s.r = rBall;
      s.vu = vBall;
    } else {
      s.r = g1;
      s.vu = vGround;
    }
  } else if (rBall <= g1) {
    const impact = vGround - vBall;
    s.r = g1;
    s.vu = vGround;
    s.onGround = true;
    const harm = clamp((impact - SAFE_IMPACT) / (WRECK_IMPACT - SAFE_IMPACT), 0, 1);
    if (harm > 0 && s.hull > 0) {
      s.hull = Math.max(0, s.hull - harm);
      news.push(s.hull <= 0 ? `Wrecked coming down at ${impact.toFixed(1)} m/s` : `Came down hard (${impact.toFixed(1)} m/s): condition ${Math.round(s.hull * 100)}%`);
    }
  } else {
    s.r = rBall;
    s.vu = vBall;
  }
  if (s.hull <= 0 && !news.some((n) => n.startsWith('Wrecked'))) news.push('Wrecked');

  // Power.
  const out = wheelPower / c.driveEff + (inp.crewed ? c.hotelW : c.standbyW);
  const was = s.energy;
  s.energy = clamp(s.energy + (solarIn(c, env) - out) * dt, 0, c.energyKWh * 3.6e6);
  if (was > 0 && s.energy <= 0) news.push('Her power store is flat: she stops until the sun charges her or she is stowed');
  s.t += dt;
  return news;
}

/** Power from her panels now, W. */
const solarIn = (c: RoverClass, env: RoverEnv) => Math.max(0, env.sun ?? 0) * c.solarM2 * c.solarEff;

/** Standing still and asked for nothing: time can skip. Her brakes hold her unless the ground is steeper than her grip. */
export function atRest(s: RoverState, inp: RoverInput, env: RoverEnv): boolean {
  if (!s.onGround || s.auto || Math.abs(s.vf) > 1e-3 || Math.abs(s.vs) > 1e-3 || Math.abs(s.vu) > 1e-3) return false;
  if (drivable(s) && s.energy > 0 && inp.throttle !== 0) return false;
  if (Math.abs(inp.steer - s.steer) > 1e-9 && drivable(s)) return false;
  const mat = env.material?.(s.lat, s.lon) ?? 'regolith';
  const mu = GRIP[mat]?.mu ?? 0.05;
  return Math.hypot(Math.tan(s.pitch), Math.tan(s.roll)) <= mu;
}

/**
 * Drive her on to sim time t: fixed steps on the grid t = k DT (her own
 * autopilot, if set, steering), or one skip while she rests. Returns news.
 */
export function advanceRover(s: RoverState, t: number, inp: RoverInput, env: RoverEnv, cache: RockCache = cacheFor(s)): string[] {
  const news: string[] = [];
  if (!(t > s.t)) return news;
  // A new rover's clock may sit off the grid: put it on.
  const onGrid = Math.round(s.t / DT) * DT;
  if (Math.abs(onGrid - s.t) > 1e-9) s.t = Math.ceil(s.t / DT - 1e-9) * DT;
  const end = Math.floor(t / DT + 1e-9) * DT;
  let n = 0;
  while (s.t + DT <= end + 1e-9) {
    const i = s.auto ? autoInput(s, env, news, inp.crewed) : inp;
    if (atRest(s, i, env)) {
      // Nothing moves till t but her power.
      const c = ROVER_CLASSES[s.cls];
      const dt = end - s.t;
      s.energy = clamp(s.energy + (solarIn(c, env) - (i.crewed ? c.hotelW : c.standbyW)) * dt, 0, c.energyKWh * 3.6e6);
      s.t = end;
      break;
    }
    for (const x of stepRover(s, i, env, cache)) news.push(x);
    if (++n >= MAX_STEPS) {
      s.t = end; // (main.ts caps the warp so this does not happen while she moves)
      break;
    }
  }
  return news;
}

// ---------------------------------------------------------------- the drive-to autopilot

/** Send her to (lat, lon), stopping within `arrive` m. */
export function driveTo(s: RoverState, lat: number, lon: number, arrive: number, name: string): void {
  s.auto = { lat, lon, arrive, name, best: Infinity, since: s.t };
}

/** Give up after this long without getting 1 m nearer, s. */
export const STUCK_AFTER = 90;

/**
 * The autopilot's controls for this step: turn towards the goal, at a speed
 * she can stop from and turn at within her grip, round rocks too big to
 * cross. A pure function of her state, so stepping stays warp-invariant.
 */
export function autoInput(s: RoverState, env: RoverEnv, news: string[], crewed: boolean): RoverInput {
  const A = s.auto!;
  const c = ROVER_CLASSES[s.cls];
  const R = s.r;
  const { range, bearing } = rangeBearing(s.lat, s.lon, A.lat, A.lon, R);
  const g = env.mu / (R * R);
  const mu = GRIP[env.material?.(s.lat, s.lon) ?? 'regolith']?.mu ?? 0.05;
  const stop = (why: string): RoverInput => {
    s.auto = null;
    news.push(why);
    return { throttle: 0, steer: 0, brake: 1, crewed };
  };
  if (!drivable(s)) return stop(`Drive to ${A.name} given up: she cannot drive`);
  if (s.energy <= 0) return stop(`Drive to ${A.name} given up: her power store is flat`);
  if (range < A.best - 1) {
    A.best = range;
    A.since = s.t;
  } else if (s.t - A.since > STUCK_AFTER) return stop(`Drive to ${A.name} given up: stuck ${Math.round(range)} m short`);
  if (range <= A.arrive) {
    if (Math.abs(s.vf) < 0.2 && Math.abs(s.vs) < 0.2) return stop(`Arrived at ${A.name}`);
    return { throttle: 0, steer: 0, brake: 1, crewed };
  }
  let err = wrap(bearing * D - s.heading);
  // A rock too big to climb ahead: steer round it.
  let slow = Infinity;
  if (env.rocks) {
    const kN = 1 / (D * R), kE = 1 / (D * R * Math.max(1e-6, Math.cos(s.lat * D)));
    const sh = Math.sin(s.heading), ch = Math.cos(s.heading);
    let worst: { f: number; rt: number } | null = null;
    for (const rk of cacheFor(s).near(s, env, R)) {
      if (rk.stands <= c.climb * 0.8) continue;
      const re = (rk.lon - s.lon) / kE, rn = (rk.lat - s.lat) / kN;
      const f = re * sh + rn * ch, rt = re * ch - rn * sh;
      if (f < 0 || f > 30 || Math.abs(rt) > c.width / 2 + rk.size / 2 + 1.5) continue;
      if (f > range) continue;
      if (!worst || f < worst.f) worst = { f, rt };
    }
    if (worst) {
      err += (worst.rt >= 0 ? -1 : 1) * 0.7;
      slow = 3;
    }
  }
  const steer = clamp((err / c.steerMax) * 1.2, -1, 1);
  // Speeds she can stop from (half her grip) and turn at (half her grip on the turn she is making).
  const brakeA = 0.5 * mu * g;
  let target = Math.min(c.cruise, Math.sqrt(2 * brakeA * Math.max(0, range - A.arrive * 0.5)), slow);
  const lock = Math.abs(steer) * c.steerMax;
  if (lock > 0.01) target = Math.min(target, Math.sqrt(0.5 * mu * g * (c.wheelbase / 2) / Math.tan(lock)));
  // Facing away: crawl round.
  if (Math.abs(err) > Math.PI / 2) target = Math.min(target, 1.5);
  target = Math.max(target, 0.5);
  const dv = target - s.vf;
  return { throttle: dv > 0 ? clamp(dv * 0.6, 0, 1) : 0, steer, brake: dv < -0.5 ? clamp(-dv * 0.3, 0, 1) : 0, crewed };
}

// The autopilot looks at the same rocks as the step; one cache per rover, kept beside her state (not saved).
const caches = new WeakMap<RoverState, RockCache>();
/** The rock cache kept for a rover (made on first use). */
export function cacheFor(s: RoverState): RockCache {
  let k = caches.get(s);
  if (!k) caches.set(s, (k = new RockCache()));
  return k;
}
