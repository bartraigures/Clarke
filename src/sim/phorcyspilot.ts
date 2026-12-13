// The Phorcys's autopilot (docs/oceans.md stage O5): she flies herself through
// her own controls (pump-jet throttle, planes, rudder, tunnel and vertical
// thrusters, the ballast pump) on hydro.ts's physics, one grid step at a time,
// so a trip is the same at any warp. Pure and DOM-free; undersea.ts runs it
// for the smack at the helm, main.ts wires the keys and the panel.
//
//   Goals:
//     home    return and dock: back to the nearest free collar of the well's
//             station (or the moon pool if none is free, or if asked), keeping
//             clear of the ice and what hangs from it, the station's hardware
//             and the floor; up under the collar slow and level; then the
//             collar's guides (undersea.ts dock, the same as the g key)
//     hold    depth, heading and speed
//     goto    a point (east, north, at a depth or her own), stopping there
//     follow  the ice ceiling or the sea floor at a set height, on a heading
//     shaft   up the well's 12 m shaft to the moon pool (nose up), or down it
//
//   Layers: `steer` turns a wanted nose direction and body velocity into her
//   controls (rate loops with integrators; the planes and rudder also drive
//   the thrusters at low speed, hydro.ts loads); `holdAt` makes a body
//   velocity from a place to keep; each goal picks the nose, the place or the
//   velocity, phase by phase.
//
//   Icicles and brinicles hang from the ice up to about 22 m (render/
//   watermath.ts icicles; they are not solid in hydro.ts), so in open water
//   she keeps her top PILOT.iceClear under the ice; only under the station's
//   row, where they are cut short, does she come close (to dock).
import { vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import { HULL_POINTS, neutralBallast, type SmackControls, type SmackState, type WaterEnv } from './hydro';
import { SMACK, smackFigures } from './smack';
import { WELL, type Collar, type Well } from './well';

/** The autopilot's figures. */
export const PILOT = {
  /** Cruising speed, m/s (docs/oceans.md 5.2: 5 m/s at about 40% throttle). */
  cruise: 5,
  /** Water kept between her top and the ice in open water, m (icicles hang up to about 22 m). */
  iceClear: 30,
  /** And over the floor, m. */
  floorClear: 40,
  /** At the approach point her axis is this far under where it will be docked, m. */
  approachBelow: 18,
  /** Further than this from the approach point she cruises to a point on the station's row first, m. */
  lineUp: 80,
  /** Braking planned at, m/s^2. */
  decel: 0.05,
  /** Up under a collar, m/s. */
  rise: 0.25,
  /** The guides are asked for her when her docking skirt is within this of the collar's mouth (below, across, m) and she is this slow (m/s) and level (deg). */
  dockAt: { below: 2.6, across: 0.7, speed: 0.25, tilt: 4 },
  /** Climbing or diving the shaft, m/s (nose up or down). */
  shaftSpeed: 1.2,
  /** Her axis this far under the shaft's mouth when she pitches up into it (or comes level out of it), m. */
  shaftBelow: 45,
};

export type PilotGoal =
  | { kind: 'home'; to: 'auto' | 'pool' }
  | { kind: 'hold'; depth: number; heading: number; speed: number }
  | { kind: 'goto'; x: number; y: number; depth: number | null; speed: number }
  | { kind: 'follow'; surface: 'ceiling' | 'floor'; height: number; heading: number; speed: number }
  | { kind: 'shaft'; dir: 'up' | 'down' };

export type PilotBerth = { kind: 'collar'; id: string } | { kind: 'pool' };

export interface PilotState {
  goal: PilotGoal;
  phase: string;
  /** Home time the phase began, s. */
  since: number;
  /** Where she is going in this phase (frame m), and a heading kept there (deg). */
  at: Vec3 | null;
  heading: number;
  /** Home: the berth chosen. */
  berth: PilotBerth | null;
  /** Integrators: attitude (body y, z) and velocity (body x, y, z). */
  i: { ay: number; az: number; vx: number; vy: number; vz: number };
  /** What she is doing, for the HUD. */
  note: string;
}

export const newPilot = (goal: PilotGoal, t: number, heading: number): PilotState => ({
  goal, phase: 'start', since: t, at: null, heading, berth: null, i: { ay: 0, az: 0, vx: 0, vy: 0, vz: 0 }, note: '',
});

/** What the pilot wants of her keeper this step: nothing, the collar's guides (dock), or to hand back (done, with why). */
export type PilotAct = null | { dock: true } | { done: string };

/** What the pilot needs to know of the well beyond her own water. */
export interface PilotWorld {
  well: Well;
  env: WaterEnv;
  /** Collars free for her (not taken by another smack). */
  freeCollars: Collar[];
  /** The moon pool has a free mooring. */
  poolFree: boolean;
}

// ---------------------------------------------------------------- small vector help

const D = Math.PI / 180;
const cl = (x: number, a: number) => Math.max(-a, Math.min(a, x));
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const crossV = (a: Vec3, b: Vec3): Vec3 => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const toBody = (q: Quat, v: Vec3) => qrotate(conj(q), v, vec3());
const toWorld = (q: Quat, v: Vec3) => qrotate(q, v, vec3());
const wrap = (d: number) => ((d % 360) + 540) % 360 - 180;
/** A unit nose direction from heading and pitch, deg. */
export const noseOf = (heading: number, pitch = 0): Vec3 => vec3(Math.sin(heading * D) * Math.cos(pitch * D), Math.cos(heading * D) * Math.cos(pitch * D), Math.sin(pitch * D));
export const headingOf = (q: Quat): number => {
  const f = toWorld(q, vec3(1, 0, 0));
  return ((Math.atan2(f.x, f.y) / D) + 360) % 360;
};
const tiltOf = (q: Quat): number => Math.acos(Math.max(-1, Math.min(1, toWorld(q, vec3(0, 0, 1)).z))) / D;
const speedOf = (s: SmackState) => Math.hypot(s.v.x, s.v.y, s.v.z);

/** Her hull's reach above and below her centre of gravity (body z), and its middle, m. */
let reach: { top: number; bottom: number; mid: number; side: number; fore: number; aft: number } | null = null;
export function hullReach() {
  if (reach) return reach;
  const f = smackFigures();
  const top = Math.max(...HULL_POINTS.map((h) => h.z + h.r)) - f.cgZ, bottom = Math.min(...HULL_POINTS.map((h) => h.z - h.r)) - f.cgZ;
  const fore = Math.max(...HULL_POINTS.map((h) => h.x + h.r)) - f.cgX, aft = Math.min(...HULL_POINTS.map((h) => h.x - h.r)) - f.cgX;
  reach = { top, bottom, mid: (top + bottom) / 2, side: Math.max(...HULL_POINTS.map((h) => h.r)), fore, aft };
  return reach;
}

// ---------------------------------------------------------------- the inner loops

/**
 * Her controls for a wanted nose direction (world, unit) and a wanted
 * velocity in her own axes (m/s). Rate loops on the attitude (the turn
 * rate wanted grows with the error, the planes and rudder drive it, which at
 * low speed are the thrusters) with a slow integrator for steady loads (her
 * own righting moment when nose up in the shaft); the pump-jet for along
 * her, the tunnel thrusters across, the vertical thrusters up, each with a
 * feed-forward for her drag and an integrator; the ballast pump holding her
 * neutral.
 */
export function steer(env: WaterEnv, s: SmackState, P: PilotState, nose: Vec3, vb: Vec3, c: SmackControls, dt: number, o: { rate?: number } = {}): void {
  const fwd = toWorld(s.q, vec3(1, 0, 0));
  const ax = crossV(fwd, nose), sn = Math.hypot(ax.x, ax.y, ax.z), cs = dot(fwd, nose);
  const ang = Math.atan2(sn, cs);
  const e = sn > 1e-9 ? toBody(s.q, vec3((ax.x / sn) * ang, (ax.y / sn) * ang, (ax.z / sn) * ang)) : vec3();
  const u = Math.abs(s.v.x);
  // Fins add authority with speed: the loop gains come down to keep the loops alike.
  const sched = 1 / (1 + (u / 2.5) ** 2);
  const rmax = (o.rate ?? 3) * D;
  const wdy = cl(0.25 * e.y, rmax), wdz = cl(0.25 * e.z, rmax);
  const I = P.i;
  if (ang < 0.15) {
    // (only near: a big turn would wind it up)
    I.ay = cl(I.ay + e.y * dt, 8);
    I.az = cl(I.az + e.z * dt, 8);
  }
  const K = 40 * sched, Ki = 0.02;
  // planes + noses her up (a turn about -y); rudder + turns her to starboard (about -z).
  c.planes = cl(-K * (wdy - s.w.y) - Ki * I.ay * 8, 1);
  c.rudder = cl(-K * (wdz - s.w.z) - Ki * I.az * 8, 1);
  // Along: feed-forward against her drag, then a proportional and a slow integral.
  const drag = (x: number) => 0.5 * 1030 * SMACK.cdAxial * SMACK.areaAxial * Math.abs(x) * x;
  const ff = vb.x >= 0 ? drag(vb.x) / SMACK.thrustAhead : drag(vb.x) / SMACK.thrustAstern;
  I.vx = cl(I.vx + (vb.x - s.v.x) * dt, 20);
  c.throttle = cl(ff + 0.6 * (vb.x - s.v.x) + 0.01 * I.vx, 1);
  // Across (+ sway pushes her to starboard, -y) and up.
  I.vy = cl(I.vy + (vb.y - s.v.y) * dt, 20);
  I.vz = cl(I.vz + (vb.z - s.v.z) * dt, 20);
  c.sway = cl(-(1.6 * (vb.y - s.v.y) + 0.04 * I.vy), 1);
  c.heave = cl(2.5 * (vb.z - s.v.z) + 0.06 * I.vz, 1);
  // The pump holds her neutral where she is.
  c.pump = 0;
  c.trimTo = Math.max(0, Math.min(SMACK.ballastCap, neutralBallast(env, s)));
}

/**
 * A velocity in her own axes that brings her centre of gravity to `at` and
 * keeps it there: proportional to the distance, limited along (vAlong),
 * across and up (vSide), less what she is already doing.
 */
export function holdAt(s: SmackState, at: Vec3, vAlong = 0.8, vSide = 0.4, k = 0.06): Vec3 {
  const e = toBody(s.q, vec3(at.x - s.p.x, at.y - s.p.y, at.z - s.p.z));
  // Braking-distance limit: no faster than she can stop in the distance left.
  const lim = (d: number, vmax: number, a: number) => Math.sign(d) * Math.min(vmax, k * Math.abs(d), Math.sqrt(2 * a * Math.abs(d)));
  return vec3(lim(e.x, vAlong, 0.08), lim(e.y, vSide, 0.05), lim(e.z, vSide, 0.04));
}

// ---------------------------------------------------------------- where it is safe

/** The ice's lowest point within r m of (x, y) (the sim's ice: keels, the melt dome), m. */
function ceilingNear(env: WaterEnv, x: number, y: number, r = 25): number {
  let m = env.ceilingAt(x, y);
  for (let k = 0; k < 8; k++) m = Math.min(m, env.ceilingAt(x + r * Math.cos((k * Math.PI) / 4), y + r * Math.sin((k * Math.PI) / 4)));
  return m;
}

/** The highest her centre may cruise at over a line from a to b (both ends and between, every 20 m): clear of the ice's hanging ice, m. */
export function cruiseCeiling(env: WaterEnv, a: Vec3, b: Vec3): number {
  const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.min(40, Math.ceil(d / 20));
  let m = Infinity;
  for (let i = 0; i <= n; i++) {
    const k = n ? i / n : 0;
    m = Math.min(m, ceilingNear(env, a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k));
  }
  return m - PILOT.iceClear - hullReach().top;
}

/** The lowest she may cruise at over (x, y): clear of the floor, m. */
const floorLimit = (env: WaterEnv, x: number, y: number) => env.floorAt(x, y) + PILOT.floorClear - hullReach().bottom;

// ---------------------------------------------------------------- places at the station

/** Her centre of gravity docked at a collar on a heading (her docking skirt's rim at the mouth, level). */
export function dockedAt(w: Well, c: Collar, heading: number): Vec3 {
  const f = smackFigures();
  const q = attitudeOf(heading);
  const o = toWorld(q, vec3(-4.8 - f.cgX, 0, 3.5 - f.cgZ));
  return vec3(c.east - o.x, c.north - o.y, w.shell - c.depth - o.z);
}
function attitudeOf(heading: number): Quat {
  const yaw = (90 - heading) * D;
  return [0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2)];
}
/** Her docking skirt's rim in the frame. */
export function rimOf(s: SmackState): Vec3 {
  const f = smackFigures();
  const o = toWorld(s.q, vec3(-4.8 - f.cgX, 0, 3.5 - f.cgZ));
  return vec3(s.p.x + o.x, s.p.y + o.y, s.p.z + o.z);
}

// ---------------------------------------------------------------- the goals

/** Change phase (and say what she is doing). */
function go(P: PilotState, phase: string, t: number, note?: string): void {
  if (P.phase !== phase) {
    P.phase = phase;
    P.since = t;
    P.at = null;
  }
  if (note) P.note = note;
}

/** Choose where home is for her: the nearest free collar, else the moon pool; or the pool if asked. Null: nowhere free. */
export function chooseBerth(W: PilotWorld, s: SmackState, to: 'auto' | 'pool'): PilotBerth | null {
  if (to === 'auto' && W.freeCollars.length) {
    const c = W.freeCollars.reduce((b, k) => (Math.hypot(k.east - s.p.x, k.north - s.p.y) < Math.hypot(b.east - s.p.x, b.north - s.p.y) ? k : b));
    return { kind: 'collar', id: c.id };
  }
  return W.poolFree ? { kind: 'pool' } : null;
}

/** In the well (the shaft, the basin or the hall), not the open ocean. */
const inWell = (s: SmackState) => s.p.z > -1 && Math.hypot(s.p.x, s.p.y) < WELL.basin.radius + 2;

/**
 * One grid step of the autopilot: sets her controls, and says whether the
 * keeper should call the guides (dock) or hand her back (done).
 */
export function pilotStep(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number): PilotAct {
  const g = P.goal;
  if (s.lost) return { done: 'she is lost' };
  switch (g.kind) {
    case 'home': return home(W, s, P, c, dt, g.to);
    case 'hold': return hold(W, s, P, c, dt, g);
    case 'goto': return gotoPoint(W, s, P, c, dt, g);
    case 'follow': return follow(W, s, P, c, dt, g);
    case 'shaft': return shaft(W, s, P, c, dt, g.dir);
  }
}

/** Cruise towards a point at a depth: nose on it (pitched for the depth), speed by the distance left; slowing to turn. */
function cruise(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number, to: Vec3, z: number, vTop: number, vEnd: number): number {
  const dx = to.x - s.p.x, dy = to.y - s.p.y, d = Math.hypot(dx, dy);
  const want = d > 1 ? ((Math.atan2(dx, dy) / D) + 360) % 360 : headingOf(s.q);
  const err = Math.abs(wrap(want - headingOf(s.q)));
  let u = Math.min(vTop, Math.sqrt(vEnd * vEnd + 2 * PILOT.decel * Math.max(0, d - 5)));
  if (err > 25) u = Math.min(u, Math.max(0.6, vTop * Math.cos(Math.min(90, err) * D) ** 2));
  if (err > 75) u = 0.4;
  // Depth: climb or dive at up to 15 deg of pitch when under way, the vertical thrusters always.
  const dz = z - s.p.z;
  const vz = cl(0.04 * dz, Math.max(0.6, u * Math.sin(15 * D)));
  const pitch = Math.abs(s.v.x) > 1 ? cl(Math.asin(cl(vz / Math.max(1, Math.abs(s.v.x)), 0.26)) / D, 15) : 0;
  const hd = headingOf(s.q);
  steer(W.env, s, P, noseOf(want, pitch), toBody(s.q, vec3(Math.sin(hd * D) * u, Math.cos(hd * D) * u, vz)), c, dt);
  return d;
}

/** Keep her at a point on a heading (deg), level. */
function keep(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number, at: Vec3, heading: number, vAlong = 0.8, vSide = 0.4): void {
  steer(W.env, s, P, noseOf(heading, 0), holdAt(s, at, vAlong, vSide), c, dt, { rate: 2 });
}

/** The safe cruising depth from here to a point (under the ice's hanging ice, over the floor, within her rating). */
function cruiseDepth(W: PilotWorld, a: Vec3, b: Vec3, want: number): number {
  return Math.max(floorLimit(W.env, b.x, b.y), Math.min(want, cruiseCeiling(W.env, a, b)));
}

function home(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number, to: 'auto' | 'pool'): PilotAct {
  const w = W.well, env = W.env, t = s.t;
  if (P.phase === 'start') {
    P.berth = chooseBerth(W, s, inWell(s) ? 'pool' : to);
    if (!P.berth) return { done: 'no free collar or mooring' };
    go(P, P.berth.kind === 'pool' ? 'pool' : 'clear', t);
  }
  if (P.berth?.kind === 'pool') return poolHome(W, s, P, c, dt);
  const b = P.berth!;
  const collar = w.station.collars.find((k) => k.id === b.id)!;
  if (!W.freeCollars.some((k) => k.id === collar.id)) {
    // Taken meanwhile: choose again.
    P.phase = 'start';
    return null;
  }
  // The docking heading: along the station's row (east or west), from the side she comes from.
  if (P.phase === 'clear' && P.at === null) P.heading = s.p.x > collar.east + 5 ? 270 : s.p.x < collar.east - 5 ? 90 : (Math.abs(wrap(headingOf(s.q) - 90)) < 90 ? 90 : 270);
  const docked = dockedAt(w, collar, P.heading);
  const ap = vec3(docked.x, docked.y, docked.z - PILOT.approachBelow);
  const side = P.heading === 90 ? -1 : 1;
  const line = vec3(ap.x + side * PILOT.lineUp, ap.y, ap.z);
  const R = hullReach();
  switch (P.phase) {
    case 'clear': {
      // Under the ice's hanging ice (straight down: icicles hang straight) and below the station's hardware.
      const zc = Math.min(ceilingNear(env, s.p.x, s.p.y, 30) - PILOT.iceClear - R.top, ap.z);
      if (!P.at) P.at = vec3(s.p.x, s.p.y, Math.max(zc, floorLimit(env, s.p.x, s.p.y)));
      if (s.p.z < P.at.z + 6) P.at.z = Math.min(P.at.z, s.p.z); // deep already: no need to rise here
      keep(W, s, P, c, dt, P.at, headingOf(s.q), 0.5, 0.6);
      P.note = s.p.z > P.at.z + 3 ? 'down clear of the ice' : 'clear';
      if (Math.abs(s.p.z - P.at.z) < 3 || s.p.z < P.at.z) {
        go(P, Math.hypot(s.p.x - ap.x, s.p.y - ap.y) > PILOT.lineUp + 20 ? 'transit' : 'approach', t);
      }
      return null;
    }
    case 'transit': {
      const z = cruiseDepth(W, s.p, line, ap.z);
      const d = cruise(W, s, P, c, dt, line, z, PILOT.cruise, 1.2);
      P.note = `to ${w.station.name}, ${Math.round(d + PILOT.lineUp)} m`;
      if (d < 20 && Math.abs(s.p.z - z) < 10) go(P, 'approach', t);
      return null;
    }
    case 'approach': {
      // Along the row to the approach point under the collar, slowing; she ends held there.
      const d = Math.hypot(ap.x - s.p.x, ap.y - s.p.y);
      if (d > 25) {
        cruise(W, s, P, c, dt, ap, ap.z, 2.5, 0.6);
      } else keep(W, s, P, c, dt, ap, P.heading, 0.6, 0.4);
      P.note = `under collar ${collar.id}, ${Math.round(d)} m`;
      const e = Math.hypot(ap.x - s.p.x, ap.y - s.p.y, ap.z - s.p.z);
      const herr = Math.abs(wrap(P.heading - headingOf(s.q)));
      if (e < 0.5 && speedOf(s) < 0.08 && herr < 2 && tiltOf(s.q) < 2) go(P, 'rise', t);
      return null;
    }
    case 'rise': {
      // Straight up under the collar, slow and level.
      if (!P.at) P.at = vec3(ap.x, ap.y, s.p.z);
      P.at.z = Math.min(docked.z - 1.5, P.at.z + PILOT.rise * dt);
      keep(W, s, P, c, dt, vec3(docked.x, docked.y, P.at.z), P.heading, 0.3, 0.3);
      const rim = rimOf(s), m = vec3(collar.east, collar.north, w.shell - collar.depth);
      const below = m.z - rim.z, across = Math.hypot(rim.x - m.x, rim.y - m.y);
      P.note = `rising under collar ${collar.id}: ${below.toFixed(1)} m`;
      const A = PILOT.dockAt;
      if (below < A.below && across < A.across && speedOf(s) < A.speed && tiltOf(s.q) < A.tilt) return { dock: true };
      return null;
    }
  }
  P.phase = 'clear';
  return null;
}

/** Home to the moon pool: below the shaft's mouth, nose up, up the shaft, level in the basin, up to the surface. */
function poolHome(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number): PilotAct {
  const env = W.env, t = s.t;
  const under = vec3(0, 0, -PILOT.shaftBelow);
  if (P.phase === 'pool') {
    if (inWell(s)) go(P, s.p.z > env.topZ - WELL.basin.depth ? 'surface' : 'climb', t);
    else go(P, 'clear', t);
  }
  const R = hullReach();
  switch (P.phase) {
    case 'clear': {
      const zc = Math.min(ceilingNear(env, s.p.x, s.p.y, 30) - PILOT.iceClear - R.top, under.z);
      if (!P.at) P.at = vec3(s.p.x, s.p.y, Math.max(zc, floorLimit(env, s.p.x, s.p.y)));
      if (s.p.z < P.at.z) P.at.z = s.p.z;
      keep(W, s, P, c, dt, P.at, headingOf(s.q), 0.5, 0.6);
      P.note = 'down clear of the ice';
      if (Math.abs(s.p.z - P.at.z) < 3) {
        P.at = null;
        go(P, Math.hypot(s.p.x, s.p.y) > 60 ? 'transit' : 'below', t);
      }
      return null;
    }
    case 'transit': {
      const d = cruise(W, s, P, c, dt, under, cruiseDepth(W, s.p, under, under.z), PILOT.cruise, 0.8);
      P.note = `to the shaft's mouth, ${Math.round(d)} m`;
      if (d < 40) go(P, 'below', t);
      return null;
    }
    case 'below': {
      if (P.at === null) P.heading = headingOf(s.q);
      P.at = under;
      keep(W, s, P, c, dt, under, P.heading, 0.6, 0.4);
      P.note = 'under the shaft\'s mouth';
      if (Math.hypot(s.p.x - under.x, s.p.y - under.y, s.p.z - under.z) < 0.6 && speedOf(s) < 0.08 && tiltOf(s.q) < 3) go(P, 'pitchup', t);
      return null;
    }
    case 'pitchup': {
      // Nose up by stages, held under the mouth.
      const k = Math.min(1, (t - P.since) / 90);
      const pitch = 89.5 * k;
      const off = axisOffset(s);
      steer(env, s, P, noseOf(P.heading, pitch), holdAt(s, vec3(under.x - off.x, under.y - off.y, under.z), 0.4, 0.3), c, dt, { rate: 1.5 });
      P.note = `nose up for the shaft: ${Math.max(0, Math.round(90 - noseTilt(s)))}°`;
      if (k >= 1 && noseTilt(s) < 2 && speedOf(s) < 0.15) go(P, 'climb', t);
      return null;
    }
    case 'climb': {
      // Up the shaft nose first, centred (her section is not round: the skirt and fin stand off her top).
      const top = env.topZ - 20;
      const off = axisOffset(s);
      const left = top - s.p.z;
      const up = Math.min(PILOT.shaftSpeed, Math.sqrt(0.04 + 2 * 0.02 * Math.max(0, left)));
      const along = toBody(s.q, vec3(0, 0, up));
      const hz = holdAt(s, vec3(-off.x, -off.y, s.p.z), 0.3, 0.3, 0.15);
      steer(env, s, P, vec3(0, 0, 1), vec3(along.x + hz.x, along.y + hz.y, along.z + hz.z), c, dt, { rate: 1.5 });
      P.note = `up the shaft: ${Math.max(0, Math.round(env.topZ - s.p.z))} m to the moon pool`;
      if (left < 0.5) go(P, 'level', t);
      return null;
    }
    case 'level': {
      // Pitch level in the turning basin, centred.
      const k = Math.min(1, (t - P.since) / 90);
      const at = vec3(0, 0, env.topZ - 20);
      steer(env, s, P, noseOf(P.heading, 89.5 * (1 - k)), holdAt(s, at, 0.3, 0.3), c, dt, { rate: 1.5 });
      P.note = 'levelling in the basin';
      if (k >= 1 && tiltOf(s.q) < 3 && speedOf(s) < 0.15) go(P, 'surface', t);
      return null;
    }
    case 'surface': {
      if (P.phase === 'surface' && P.at === null) P.at = vec3(0, 0, s.p.z);
      P.at = vec3(0, 0, Math.min(env.topZ - 5, (P.at?.z ?? s.p.z) + 0.3 * dt));
      keep(W, s, P, c, dt, P.at, P.heading, 0.3, 0.3);
      P.note = `surfacing in the moon pool: ${Math.max(0, env.topZ - s.p.z).toFixed(0)} m`;
      if (env.topZ - s.p.z < 7 && speedOf(s) < 0.3 && tiltOf(s.q) < 6) return { dock: true };
      return null;
    }
  }
  P.phase = 'clear';
  return null;
}

/** Her nose's angle off straight up, deg. */
const noseTilt = (s: SmackState) => Math.acos(Math.max(-1, Math.min(1, toWorld(s.q, vec3(1, 0, 0)).z))) / D;

/** Nose up in the shaft: where her centre of gravity should sit off the shaft's axis so her section is centred in the bore (frame, horizontal). */
function axisOffset(s: SmackState): Vec3 {
  const o = toWorld(s.q, vec3(0, 0, hullReach().mid));
  return vec3(o.x, o.y, 0);
}

function hold(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number, g: Extract<PilotGoal, { kind: 'hold' }>): PilotAct {
  const z = Math.max(floorLimit(W.env, s.p.x, s.p.y), Math.min(-g.depth, ceilingNear(W.env, s.p.x, s.p.y, 40) - PILOT.iceClear - hullReach().top));
  const u = g.speed, dz = z - s.p.z;
  const vz = cl(0.04 * dz, Math.max(0.5, Math.abs(u) * Math.sin(12 * D)));
  if (Math.abs(u) < 0.5) {
    if (!P.at || Math.hypot(P.at.x - s.p.x, P.at.y - s.p.y) > 60) P.at = vec3(s.p.x, s.p.y, z);
    P.at.z = z;
    keep(W, s, P, c, dt, P.at, g.heading, 0.5, 0.4);
  } else {
    P.at = null;
    const pitch = Math.abs(s.v.x) > 1 ? cl(Math.asin(cl(vz / Math.max(1, Math.abs(s.v.x)), 0.21)) / D, 12) : 0;
    steer(W.env, s, P, noseOf(g.heading, pitch * Math.sign(u || 1)), vec3(u, 0, Math.abs(s.v.x) > 1 ? 0 : vz), c, dt);
  }
  P.note = `holding ${Math.round(-z)} m, ${String(Math.round(g.heading) % 360).padStart(3, '0')}°, ${g.speed.toFixed(1)} m/s${z > -g.depth + 1 ? ' (kept under the ice)' : ''}`;
  return null;
}

function gotoPoint(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number, g: Extract<PilotGoal, { kind: 'goto' }>): PilotAct {
  const to = vec3(g.x, g.y, 0);
  if (P.phase === 'start') {
    go(P, 'clear', s.t);
    if (g.depth === null) g.depth = Math.round(-s.p.z); // her depth when set
  }
  const zWant = -(g.depth ?? -s.p.z);
  const R = hullReach();
  if (P.phase === 'clear') {
    const zc = ceilingNear(W.env, s.p.x, s.p.y, 30) - PILOT.iceClear - R.top;
    if (!P.at) P.at = vec3(s.p.x, s.p.y, Math.min(zc, s.p.z));
    keep(W, s, P, c, dt, P.at, headingOf(s.q), 0.5, 0.6);
    P.note = 'down clear of the ice';
    if (Math.abs(s.p.z - P.at.z) < 3) { P.at = null; go(P, 'cruise', s.t); }
    return null;
  }
  const z = cruiseDepth(W, s.p, to, zWant);
  const d = Math.hypot(to.x - s.p.x, to.y - s.p.y);
  if (P.phase === 'cruise') {
    cruise(W, s, P, c, dt, to, z, Math.min(PILOT.cruise, g.speed), 0.5);
    P.note = `going to ${Math.round(g.x)} E ${Math.round(g.y)} N: ${Math.round(d)} m, ${Math.round(-z)} m deep`;
    if (d < 25) { go(P, 'there', s.t); P.heading = headingOf(s.q); }
    return null;
  }
  P.at = vec3(to.x, to.y, z);
  keep(W, s, P, c, dt, P.at, P.heading, 0.6, 0.4);
  P.note = `holding at ${Math.round(g.x)} E ${Math.round(g.y)} N, ${Math.round(-z)} m`;
  return null;
}

function follow(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number, g: Extract<PilotGoal, { kind: 'follow' }>): PilotAct {
  const env = W.env, R = hullReach();
  // Look ahead along her way (she cannot climb or dive steeply): the tightest of the next 150 m.
  const f = noseOf(g.heading);
  let z = g.surface === 'ceiling' ? Infinity : -Infinity;
  for (let d = 0; d <= 150; d += 15) {
    const x = s.p.x + f.x * d, y = s.p.y + f.y * d;
    if (g.surface === 'ceiling') z = Math.min(z, ceilingNear(env, x, y, 12) - Math.max(g.height, 4) - R.top);
    else z = Math.max(z, env.floorAt(x, y) + Math.max(g.height, 6) - R.bottom);
  }
  // Never closer to the ice than its hanging ice allows, never past the floor.
  const iceTop = ceilingNear(env, s.p.x, s.p.y, 20) - Math.max(6, Math.min(PILOT.iceClear, g.height)) - R.top;
  z = Math.max(floorLimit(env, s.p.x, s.p.y) - PILOT.floorClear + 6, Math.min(z, iceTop));
  const dz = z - s.p.z, u = g.speed;
  const vz = cl(0.05 * dz, Math.max(0.5, u * Math.sin(15 * D)));
  const pitch = Math.abs(s.v.x) > 1 ? cl(Math.asin(cl(vz / Math.max(1, Math.abs(s.v.x)), 0.26)) / D, 15) : 0;
  steer(env, s, P, noseOf(g.heading, pitch), vec3(u, 0, Math.abs(s.v.x) > 1 ? 0 : vz), c, dt);
  const r = g.surface === 'ceiling' ? env.ceilingAt(s.p.x, s.p.y) - (s.p.z + R.top) : s.p.z + R.bottom - env.floorAt(s.p.x, s.p.y);
  P.note = `following the ${g.surface === 'ceiling' ? 'ice' : 'floor'} at ${Math.round(g.height)} m (${Math.round(r)} m), ${String(Math.round(g.heading) % 360).padStart(3, '0')}°`;
  return null;
}

function shaft(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number, dir: 'up' | 'down'): PilotAct {
  if (dir === 'up') {
    if (P.phase === 'start') {
      P.berth = { kind: 'pool' };
      go(P, 'pool', s.t);
    }
    const r = poolHome({ ...W, poolFree: true }, s, P, c, dt);
    if (r && 'dock' in r) {
      // Up: at the surface; the guides only if a mooring is free.
      if (W.poolFree) return r;
      return { done: 'at the moon pool\'s surface (its moorings are taken)' };
    }
    return r;
  }
  return shaftDown(W, s, P, c, dt);
}

/** Down the shaft from the basin: nose down, down the bore, out under the mouth, level. */
function shaftDown(W: PilotWorld, s: SmackState, P: PilotState, c: SmackControls, dt: number): PilotAct {
  const env = W.env, t = s.t;
  if (P.phase === 'start') {
    if (!inWell(s)) return { done: 'not in the well' };
    P.heading = headingOf(s.q);
    go(P, s.p.z > env.topZ - WELL.basin.depth + 5 && noseTilt(s) > 30 ? 'tobasin' : 'descend', t);
  }
  switch (P.phase) {
    case 'tobasin': {
      const at = vec3(0, 0, env.topZ - 20);
      keep(W, s, P, c, dt, at, P.heading, 0.3, 0.3);
      P.note = 'to the middle of the basin';
      if (Math.hypot(s.p.x - at.x, s.p.y - at.y, s.p.z - at.z) < 0.6 && speedOf(s) < 0.1) go(P, 'pitchdown', t);
      return null;
    }
    case 'pitchdown': {
      const k = Math.min(1, (t - P.since) / 90);
      steer(env, s, P, noseOf(P.heading, -89.5 * k), holdAt(s, vec3(0, 0, env.topZ - 20), 0.3, 0.3), c, dt, { rate: 1.5 });
      P.note = 'nose down for the shaft';
      if (k >= 1 && 180 - noseTilt(s) < 2 && speedOf(s) < 0.15) go(P, 'descend', t);
      return null;
    }
    case 'descend': {
      const off = axisOffset(s);
      const end = -PILOT.shaftBelow;
      const left = s.p.z - end;
      const dn = Math.min(PILOT.shaftSpeed, Math.sqrt(0.04 + 2 * 0.02 * Math.max(0, left)));
      const along = toBody(s.q, vec3(0, 0, -dn));
      const hz = holdAt(s, vec3(-off.x, -off.y, s.p.z), 0.3, 0.3, 0.15);
      steer(env, s, P, vec3(0, 0, -1), vec3(along.x + hz.x, along.y + hz.y, along.z + hz.z), c, dt, { rate: 1.5 });
      P.note = `down the shaft: ${Math.max(0, Math.round(s.p.z))} m to its foot`;
      if (left < 0.5) go(P, 'levelout', t);
      return null;
    }
    case 'levelout': {
      const k = Math.min(1, (t - P.since) / 90);
      steer(env, s, P, noseOf(P.heading, -89.5 * (1 - k)), holdAt(s, vec3(0, 0, -PILOT.shaftBelow), 0.3, 0.3), c, dt, { rate: 1.5 });
      P.note = 'levelling under the ice';
      if (k >= 1 && tiltOf(s.q) < 3) return { done: 'out under the ice' };
      return null;
    }
  }
  return { done: 'stopped' };
}
