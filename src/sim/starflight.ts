// A carrier under way between stars, flown by forces. Its state is a place
// and a velocity; each step applies the drive's thrust (as felt aboard) and
// gravity, with special relativity. Nothing is on rails: cut the drive and it
// coasts for ever at whatever speed it has; ask it to stop and it burns
// against its motion until it is at rest among the stars.
//
// The main drive only ever pushes along the bow, and the bow swings slowly.
// Small manoeuvring thrusters can push any way without turning the ship, but
// only weakly: they settle the last couple of kilometres of an arrival.
//
// Positions are metres from the Sun, in the same axes as the planets. Time is
// "home" time, as kept by the stars. Velocity is held as u = gamma * v, which
// has no upper limit, so v itself can never reach light speed.
import { vec3, type Vec3 } from './kepler';
import { C, G0 } from './voyage';

export interface Goal {
  name: string;
  /** Where to come to rest, and how that place is itself moving (it may be a parked orbit). */
  pos: (t: number) => Vec3;
  vel: (t: number) => Vec3;
  /** Fastest cruising speed, as a fraction of light speed (1 for no limit). */
  cruise: number;
  /** Which way to leave the bow pointing once there, if it matters. */
  bow?: Vec3;
}

/** A Starship's state as plain data (see Starship.snapshot). Infinite numbers are held as null. */
export interface StarshipSnapshot {
  base: number[];
  fine: number[];
  u: number[];
  bow: number[];
  accel: number;
  rcsAccel: number;
  turnRate: number;
  throttle: number;
  rcs: number;
  lag: number;
  dvBudget: number | null;
  dvUsed: number;
  burnLeft: number;
  burnDir: number[];
  miss: number | null;
  closing: number;
  time: number;
  stopping: boolean;
  arrived: boolean;
  rcsOnly: boolean;
  settled: boolean;
  gRel: number;
}

const DEG = Math.PI / 180;

// Making for a goal, she follows a speed law towards the mark: on the main drive,
// braking at FAR_BETA of full thrust far out and BETA of it within NEAR metres,
// down to HANDOVER_V at the hand-over distance; from there on thrusters alone,
// at v = min(d / SETTLE_T, sqrt(2 * RCS_SHARE * rcsAccel * d)), which asks no more
// than RCS_SHARE of the thrusters' push and leaves the rest for steering.
const NEAR = 30e3, NEAR_REL = 900;
const BETA = 0.85, FAR_BETA = 0.97;
const HANDOVER_V = 25;
const SETTLE_T = 20, RCS_SHARE = 0.5;
/** Holding station once there: creep back at no more than HOLD_V (m/s), and ignore pushes under HOLD_DEADBAND (m/s^2). */
const HOLD_V = 0.2, HOLD_DEADBAND = 0.003;
/** Longest she reckons on falling under the gravity she feels now, when leading a goal, s. */
const LEAD_FALL = 86400;
/** Time constant of the approach controller, s. */
const TAU = 2;

/** c^2 (gamma - 1) for a speed held as gamma * v: the kinetic energy per unit mass, exact at low speed too. */
const kinetic = (x: number): number => (x * x) / (Math.sqrt(1 + (x * x) / (C * C)) + 1);

export class Starship {
  readonly pos: Vec3;
  // Light-years in metres leave a float only a few metres of precision, too coarse
  // to creep up on a mark. So the place is kept as a coarse base plus a small
  // exact offset; `pos` is their sum, for anyone who only needs to know roughly.
  private base: Vec3;
  private fine = vec3();
  /** gamma * v, m/s. */
  readonly u: Vec3;
  /** Unit vector along the ship, bow first. The drive pushes this way. */
  readonly bow: Vec3;
  /** Thrust as felt aboard at full throttle, m/s^2. */
  accel = G0;
  /** Manoeuvring thrusters: a weak push any way at all, without turning the ship, m/s^2. */
  rcsAccel = 0.25;
  /** How fast the ship can swing round, rad per second of its own time. */
  turnRate = 0.5 * DEG;
  /** 0 to 1: how hard the main drive is firing right now. */
  throttle = 0;
  /** 0 to 1: how hard the manoeuvring thrusters are firing right now. */
  rcs = 0;
  /** How far the ship's clock has fallen behind home clocks, s. */
  lag = 0;
  /** Propellant, as the total change of speed the drive can give (m/s, summed as felt aboard); Infinity for none kept. */
  dvBudget = Infinity;
  dvUsed = 0;
  /** What is left of a point-and-burn order, m/s as felt aboard; 0 when none. */
  burnLeft = 0;
  /** How far from the goal she is, and how fast against it (m, m/s), as of the last step. */
  miss = Infinity;
  closing = 0;
  /** Home time now, s: moved on by every step. */
  time = 0;
  goal: Goal | null = null;
  /** With no goal: true to burn against the motion until at rest. */
  stopping = false;
  /** Set when a goal has been reached and the ship has settled. */
  arrived = false;
  /** Gravity at a place (m/s^2), added into `out`. */
  gravity: (p: Vec3, out: Vec3) => void = () => {};

  constructor(pos: Vec3, vel: Vec3, bow: Vec3) {
    this.pos = vec3(pos.x, pos.y, pos.z);
    this.base = vec3(pos.x, pos.y, pos.z);
    const g = 1 / Math.sqrt(1 - (vel.x * vel.x + vel.y * vel.y + vel.z * vel.z) / (C * C));
    this.u = vec3(vel.x * g, vel.y * g, vel.z * g);
    this.bow = vec3(bow.x, bow.y, bow.z);
  }

  /** True once the propellant is gone. */
  get dry(): boolean {
    return this.dvUsed >= this.dvBudget - 1e-6;
  }
  get gamma(): number {
    const u = this.u;
    return Math.sqrt(1 + (u.x * u.x + u.y * u.y + u.z * u.z) / (C * C));
  }
  /** Speed against the stars, m/s. */
  get speed(): number {
    const u = this.u;
    return Math.hypot(u.x, u.y, u.z) / this.gamma;
  }

  setGoal(goal: Goal | null): void {
    this.goal = goal;
    this.stopping = false;
    this.arrived = false;
    this.rcsOnly = false;
    this.settled = false;
    this.burnLeft = 0;
  }
  /** Cut the drive and coast. */
  coast(): void {
    this.goal = null;
    this.stopping = false;
    this.burnLeft = 0;
    this.throttle = 0;
    this.rcs = 0;
  }
  /** Burn against the motion until at rest. */
  stop(): void {
    this.goal = null;
    this.stopping = true;
    this.arrived = false;
    this.burnLeft = 0;
  }
  /**
   * Point and burn: swing the bow to `dir` (a unit vector, universe axes) and fire
   * the main drive flat out until it has given `dv` m/s as felt aboard, then coast.
   */
  burn(dir: Vec3, dv: number): void {
    const l = Math.hypot(dir.x, dir.y, dir.z);
    this.goal = null;
    this.stopping = false;
    this.arrived = false;
    if (!(l > 0) || !(dv > 0)) { this.burnLeft = 0; return; }
    const d = this.burnDir;
    d.x = dir.x / l; d.y = dir.y / l; d.z = dir.z / l;
    this.burnLeft = dv;
  }

  // --- The final approach's speed law -------------------------------------------

  /** Where the thrusters take over, m. */
  private handover(): number {
    return (HANDOVER_V * HANDOVER_V) / (2 * RCS_SHARE * Math.max(this.rcsAccel, 1e-6));
  }
  /** Speed to close at on thrusters alone, d metres out. Sets `slope` to dv/dd. */
  private rcsLaw(d: number): number {
    const rho = Math.max(this.rcsAccel, 1e-6);
    const lin = d / SETTLE_T, root = Math.sqrt(2 * RCS_SHARE * rho * Math.max(d, 0));
    if (lin <= root) { this.slope = 1 / SETTLE_T; return lin; }
    this.slope = (RCS_SHARE * rho) / root;
    return root;
  }
  private slope = 0;
  /**
   * Speed to close at (as gamma * v), d metres out, when it will take `tf` seconds to bring
   * the bow round to brake: the speed from which she could coast on while turning and then
   * still stop on the mark, braking at FAR_BETA of full thrust down to NEAR metres out, then
   * at BETA down to the hand-over, then on thrusters. Sets `slope` to its rate of change with d.
   */
  private approachLaw(d: number, tf: number): number {
    const Dh = this.handover();
    if (d <= Dh) return this.rcsLaw(d);
    const vh = this.rcsLaw(Dh), B = BETA * this.accel, s = d - Dh;
    // Within NEAR: v tf + (v^2 - vh^2) / 2B = s.
    this.slope = 0;
    if (s <= vh * tf) return vh;
    const r = Math.sqrt(B * B * tf * tf + vh * vh + 2 * B * s);
    const v1 = Math.sqrt(vh * vh + 2 * B * Math.max(0, NEAR - Dh));
    if (r - B * tf <= v1) {
      this.slope = B / r;
      return r - B * tf;
    }
    // Further out: v(U) tf + NEAR + (c^2 (gamma(U) - 1) - K1) / B2 = d, solved for U (in step with relativity).
    const B2 = Math.max(0.5 * this.accel, FAR_BETA * this.accel - this.gRel), K1 = kinetic(v1);
    const reach = (U: number): number => (U / Math.sqrt(1 + (U * U) / (C * C))) * tf + NEAR + (kinetic(U) - K1) / B2;
    const Kmax = K1 + B2 * Math.max(0, d - NEAR);
    let lo = v1, hi = Math.sqrt(Kmax * (2 + Kmax / (C * C))); // without the turn: an upper bound
    if (tf > 0) for (let i = 0; i < 50 && hi - lo > 1e-9 * hi; i++) { const mid = 0.5 * (lo + hi); if (reach(mid) > d) hi = mid; else lo = mid; }
    const U = tf > 0 ? lo : hi, gm = Math.sqrt(1 + (U * U) / (C * C));
    this.slope = 1 / (tf / (gm * gm * gm) + U / gm / B2);
    return U;
  }
  /** Rough home time to reach the mark from d metres out, closing at va now, on the speed law. */
  private leadTime(d: number, va: number, big: number): number {
    if (d <= NEAR) return this.approachTime(d);
    const V = Math.min(this.approachLaw(d, 0), big), v = V / Math.sqrt(1 + (V * V) / (C * C));
    return (d - NEAR) / Math.max(v, 1) + Math.max(0, v - Math.max(va, 0)) / (2 * this.accel) + this.approachTime(NEAR);
  }
  private probe = vec3();
  private pull = vec3();
  /**
   * Roughly how much faster she will be going by the time she has fallen (or climbed) the straight
   * way r to the mark, m/s, from the work gravity does along it; never less than nothing.
   */
  private fallGain(rx: number, ry: number, rz: number): number {
    const P = this.probe, g = this.pull, N = 4;
    let work = 0;
    for (let i = 0; i < N; i++) {
      const f = (i + 0.5) / N;
      P.x = this.pos.x + f * rx; P.y = this.pos.y + f * ry; P.z = this.pos.z + f * rz;
      g.x = g.y = g.z = 0;
      this.gravity(P, g);
      work += (g.x * rx + g.y * ry + g.z * rz) / N;
    }
    if (!(work > 0)) return 0;
    const v = this.speed;
    return Math.sqrt(v * v + 2 * work) - v;
  }
  /** Size of the goal's own acceleration against the gravity she feels, m/s^2, as of the last step. */
  private gRel = 0;
  /** Rough home time to settle from d metres out, on the speed law with the bow already round. */
  private approachTime(d: number): number {
    const Dh = this.handover(), rho = Math.max(this.rcsAccel, 1e-6);
    let t = 0;
    if (d > Dh) {
      const v = this.approachLaw(d, 0), vh = this.rcsLaw(Dh);
      t += (2 * (d - Dh)) / (v + vh); // steady deceleration from v to vh
      d = Dh;
    }
    const x1 = 2 * RCS_SHARE * rho * SETTLE_T * SETTLE_T; // where the two halves of the thruster law meet
    if (d > x1) {
      t += (2 * (Math.sqrt(d) - Math.sqrt(x1))) / Math.sqrt(2 * RCS_SHARE * rho);
      d = x1;
    }
    return t + SETTLE_T * Math.log(Math.max(d, 4) / 4) + SETTLE_T;
  }

  /** Roughly how long (home time) until the present order is carried out; Infinity when coasting. */
  timeToGo(): number {
    const a = this.accel, u = this.u;
    if (this.burnLeft > 0) {
      const b = this.bow, e = this.burnDir;
      const ang = Math.acos(Math.min(1, Math.max(-1, b.x * e.x + b.y * e.y + b.z * e.z)));
      return this.gamma * (this.burnLeft / a + ang / this.turnRate) + 1;
    }
    if (this.goal) {
      const p = this.goal.pos(this.time), w = this.goal.vel(this.time);
      const d = Math.hypot(p.x - this.base.x - this.fine.x, p.y - this.base.y - this.fine.y, p.z - this.base.z - this.fine.z);
      const rel = Math.hypot(u.x - w.x, u.y - w.y, u.z - w.z);
      if (d < NEAR && rel < NEAR_REL) {
        // On the speed law: its time, plus a while to match it.
        const v = this.approachLaw(d, 0);
        const off = Math.abs(rel - v) / (d > this.handover() || rel > v + 15 ? a : Math.max(this.rcsAccel, 1e-6));
        return this.approachTime(d) + off;
      }
      const direct = Math.sqrt((d / C) ** 2 + (4 * d) / a);
      const cruising = this.goal.cruise < 1 ? d / (this.goal.cruise * C) : 0;
      return Math.max(rel / a, direct, cruising) + this.approachTime(Math.min(d, NEAR));
    }
    return this.stopping ? Math.hypot(u.x, u.y, u.z) / a : Infinity;
  }

  /** Move on by dt of home time. */
  step(dt: number): void {
    let left = dt, n = 0;
    while (left > 1e-9) {
      const tgo = this.timeToGo();
      let h = left;
      if (Number.isFinite(tgo) && n < 4000) {
        h = Math.min(left, 0.02 * tgo + 0.2);
        // The final approach is a tight little loop: keep its steps short.
        if (this.goal && this.miss < 1.5 * NEAR) h = Math.min(h, 1);
      }
      this.advance(h);
      left -= h;
      n++;
    }
  }

  private want = vec3();
  private aim = vec3();
  private burnDir = vec3(1, 0, 0);
  private g = vec3();
  /** Latched once the final approach is down to the thrusters alone. */
  private rcsOnly = false;
  /** Latched once on the mark (within 5 m, 0.05 m/s); cleared if pushed beyond 50 m or 0.5 m/s. */
  private settled = false;
  /**
   * 'drive': swing to `want` and push along the bow with the main drive.
   * 'near': the final approach: `want` is the acceleration asked for (felt aboard);
   * the main drive gives what it can along the bow, the thrusters the rest.
   */
  private mode: 'coast' | 'drive' | 'near' = 'coast';
  private level = 0;
  /** In 'near': whether to swing the bow to `aim`, and whether the main drive may fire. */
  private aimSet = false;
  private mainOk = false;
  /** In 'drive': fire only with the bow exactly on `want` (a burn order), not merely within 2 degrees. */
  private exact = false;

  /**
   * Decide what to do this step: sets mode, the direction to push (want, a unit
   * vector, or for 'near' an acceleration) and the throttle level.
   */
  private steer(h: number): void {
    const u = this.u, e = this.want, goal = this.goal, a = this.accel;
    this.mode = 'coast';
    this.level = 0;
    this.exact = false;
    if (this.burnLeft > 0) {
      const d = this.burnDir;
      e.x = d.x; e.y = d.y; e.z = d.z;
      this.mode = 'drive';
      this.exact = true;
      // Felt aboard, the drive gives accel * throttle per second of ship time.
      this.level = Math.min(1, (this.burnLeft * this.gamma) / (a * h));
      return;
    }
    if (!goal) {
        if (!this.stopping) return;
      const m = Math.hypot(u.x, u.y, u.z);
      if (m < 0.05) return void (this.stopping = false);
      e.x = -u.x / m; e.y = -u.y / m; e.z = -u.z / m;
      this.mode = 'drive';
      this.level = Math.min(1, m / (a * h));
      return;
    }
    this.goalIn(h);
  }

  /**
   * Make for the goal. One rule from the start of the trip to the mark: close
   * at the speed from which she can still stop in the distance left (braking at
   * FAR_BETA of full thrust far out, BETA within NEAR, then on thrusters), and
   * push to correct any difference from that, sideways drift included. `want`
   * is the acceleration asked for (felt aboard); the main drive gives what it
   * can along the bow, the thrusters the rest.
   */
  private goalIn(h: number): void {
    const u = this.u, A = this.want, b = this.bow, goal = this.goal!, a = this.accel, t = this.time;
    const rho = Math.max(this.rcsAccel, 1e-6), Dh = this.handover();
    const p = goal.pos(t), w = goal.vel(t), gam = this.gamma;
    // How the goal is itself accelerating (say round an orbit), against the pull she feels here.
    const w1 = goal.vel(t + 1), w0 = goal.vel(t - 1), gs = this.g;
    const rax = 0.5 * (w1.x - w0.x) - gs.x, ray = 0.5 * (w1.y - w0.y) - gs.y, raz = 0.5 * (w1.z - w0.z) - gs.z;
    this.gRel = Math.hypot(rax, ray, raz);
    const B = this.base, F = this.fine;
    let rx = p.x - B.x - F.x, ry = p.y - B.y - F.y, rz = p.z - B.z - F.z;
    let d = Math.hypot(rx, ry, rz);
    // Motion relative to the goal, as gamma * v.
    let qx = u.x - w.x * gam, qy = u.y - w.y * gam, qz = u.z - w.z * gam;
    let ql = Math.hypot(qx, qy, qz), rel = ql / gam;
    this.arrived = d < 2000 && rel < 2;
    this.miss = d;
    this.closing = rel;
    this.mode = 'near';
    this.aimSet = false;
    this.mainOk = false;
    // There: hold station on the mark, gently, on thrusters (see below).
    if (d > 50 || rel > 0.5) this.settled = false;
    else if (d < 5 && rel < 0.05) this.settled = true;
    const big = goal.cruise < 1 ? (goal.cruise * C) / Math.sqrt(1 - goal.cruise * goal.cruise) : Infinity;
    // Lead the goal. What matters is not how it moves now but where it will be, and how fast, when she
    // gets there, T from now; and she will fall meanwhile under the same gravity she feels now. So
    // steer for a stand-in that moves steadily, seen from a frame falling with her, and meets the
    // goal's place and velocity at T. As T runs down it becomes the goal itself.
    let T = d > 0 ? this.leadTime(d, (qx * rx + qy * ry + qz * rz) / (d * gam), big) : 0;
    for (let i = 0; i < 2 && T > 1; i++) {
      const pT = goal.pos(t + T), wT = goal.vel(t + T);
      // (Her fall is taken at today's pull for no more than LEAD_FALL: further on it will have changed.)
      const Tg = Math.min(T, LEAD_FALL), fall = Tg * (T - 0.5 * Tg);
      const wx = wT.x - gs.x * Tg, wy = wT.y - gs.y * Tg, wz = wT.z - gs.z * Tg;
      rx = pT.x - gs.x * fall - wx * T - B.x - F.x;
      ry = pT.y - gs.y * fall - wy * T - B.y - F.y;
      rz = pT.z - gs.z * fall - wz * T - B.z - F.z;
      d = Math.hypot(rx, ry, rz);
      qx = u.x - wx * gam; qy = u.y - wy * gam; qz = u.z - wz * gam;
      if (i === 0 && d > 0) T = this.leadTime(d, (qx * rx + qy * ry + qz * rz) / (d * gam), big);
    }
    ql = Math.hypot(qx, qy, qz); rel = ql / gam;
    // Match the goal's own acceleration only near the end: far out the lead takes care of it.
    const lam = d < NEAR ? 1 : 1 / (1 + (T / 300) ** 2);
    const nx = d > 0 ? rx / d : 0, ny = d > 0 ? ry / d : 0, nz = d > 0 ? rz / d : 0;
    const va = (qx * nx + qy * ny + qz * nz) / gam; // closing speed
    // How long to bring the bow round against the approach, should she need the main drive to brake.
    const cb = Math.min(1, Math.max(-1, -(b.x * nx + b.y * ny + b.z * nz)));
    const tf = (Math.max(0, Math.acos(cb) - 2 * DEG) / this.turnRate) * gam;
    let V = this.approachLaw(d, tf);
    if (V > big) { V = big; this.slope = 0; }
    if (this.settled && V > HOLD_V) { V = HOLD_V; this.slope = 0; }
    const ex = nx * V - qx, ey = ny * V - qy, ez = nz * V - qz;
    const em = Math.hypot(ex, ey, ez) / gam;
    // Correct the error over tau, lead the law's own slowing as she closes, and keep up with the goal's own swing.
    const tau = Math.max(h, TAU), ff = -this.slope * va;
    A.x = ex / tau + nx * ff + lam * rax; A.y = ey / tau + ny * ff + lam * ray; A.z = ez / tau + nz * ff + lam * raz;
    if (d > 1.5 * Dh || em > 15) this.rcsOnly = false;
    else if (d <= 1.02 * Dh && em < 8) this.rcsOnly = true;
    if (this.rcsOnly || this.settled) {
      if (goal.bow) this.aimAt(goal.bow.x, goal.bow.y, goal.bow.z);
      // Holding station: let small errors ride rather than puff at every one.
      if (this.settled && Math.hypot(A.x, A.y, A.z) < HOLD_DEADBAND) A.x = A.y = A.z = 0;
      return;
    }
    if (Number.isFinite(this.dvBudget) && ql > 0) {
      // Never spend on speed what will be needed to stop. Judge by where this step leaves her: no faster
      // than now, or with propellant enough to kill the speed she will have, plus what falling the rest
      // of the way will add, and a bit. (A long step may brake her right through rest and away again.)
      let am = Math.hypot(A.x, A.y, A.z);
      if (am > a) { A.x *= a / am; A.y *= a / am; A.z *= a / am; am = a; }
      const left = this.dvBudget - this.dvUsed, gain = this.fallGain(rx, ry, rz);
      const fits = (k: number): boolean => {
        const sp = Math.hypot(qx + k * A.x * h, qy + k * A.y * h, qz + k * A.z * h);
        return sp <= ql || left - k * am * h - 1.08 * (sp + gain) - 2e3 >= 0;
      };
      if (!fits(1)) {
        let lo = 0, hi = 1;
        for (let i = 0; i < 30; i++) { const mid = 0.5 * (lo + hi); if (fits(mid)) lo = mid; else hi = mid; }
        A.x *= lo; A.y *= lo; A.z *= lo;
        // But she must still be able to steer: allow, from the reserve, a little push across the motion to
        // turn it onto the line at the speed she has, up to 2% of that speed a step.
        const hx = qx / ql, hy = qy / ql, hz = qz / ql;
        let px = (nx * ql - qx) / tau, py = (ny * ql - qy) / tau, pz = (nz * ql - qz) / tau;
        const pu = px * hx + py * hy + pz * hz;
        px -= pu * hx; py -= pu * hy; pz -= pu * hz;
        const ap = A.x * hx + A.y * hy + A.z * hz;
        const have = Math.hypot(A.x - ap * hx, A.y - ap * hy, A.z - ap * hz);
        const pl = Math.hypot(px, py, pz), room = Math.max(0, (0.02 * ql) / h - have);
        const k = pl > room ? room / pl : 1;
        A.x += k * px; A.y += k * py; A.z += k * pz;
      }
    }
    this.mainOk = true;
    const am = Math.hypot(A.x, A.y, A.z);
    if (am > rho) this.aimAt(A.x / am, A.y / am, A.z / am); // more than the thrusters can give: bring the drive to bear
  }
  private aimAt(x: number, y: number, z: number): void {
    this.aim.x = x; this.aim.y = y; this.aim.z = z;
    this.aimSet = true;
  }

  // --- Saving and restoring -------------------------------------------------------

  /**
   * Everything needed to carry on exactly where she is, as plain JSON-safe data:
   * place (coarse base and fine offset kept apart, so no precision is lost), velocity,
   * bow, drive, propellant, clocks, and the order in hand (stop, or a burn with what is
   * left of it) with the latches of a final approach. A goal and the gravity are
   * functions and are not included: give them again after `fromSnapshot`, the goal by
   * `resumeGoal` so that an approach already settling is not started afresh.
   */
  snapshot(): StarshipSnapshot {
    const v = (p: Vec3): [number, number, number] => [p.x, p.y, p.z];
    const fin = (x: number) => (Number.isFinite(x) ? x : null);
    return {
      base: v(this.base), fine: v(this.fine), u: v(this.u), bow: v(this.bow),
      accel: this.accel, rcsAccel: this.rcsAccel, turnRate: this.turnRate,
      throttle: this.throttle, rcs: this.rcs, lag: this.lag,
      dvBudget: fin(this.dvBudget), dvUsed: this.dvUsed,
      burnLeft: this.burnLeft, burnDir: v(this.burnDir),
      miss: fin(this.miss), closing: this.closing, time: this.time,
      stopping: this.stopping, arrived: this.arrived, rcsOnly: this.rcsOnly, settled: this.settled, gRel: this.gRel,
    };
  }

  /** A ship in exactly the state a snapshot was taken in (with no goal and no gravity yet). */
  static fromSnapshot(s: StarshipSnapshot): Starship {
    const vv = (a: readonly number[]) => vec3(a[0], a[1], a[2]);
    const ss = new Starship(vv(s.base), vec3(), vv(s.bow));
    ss.base = vv(s.base);
    ss.fine = vv(s.fine);
    ss.pos.x = ss.base.x + ss.fine.x; ss.pos.y = ss.base.y + ss.fine.y; ss.pos.z = ss.base.z + ss.fine.z;
    ss.u.x = s.u[0]; ss.u.y = s.u[1]; ss.u.z = s.u[2];
    ss.accel = s.accel; ss.rcsAccel = s.rcsAccel; ss.turnRate = s.turnRate;
    ss.throttle = s.throttle; ss.rcs = s.rcs; ss.lag = s.lag;
    ss.dvBudget = s.dvBudget ?? Infinity; ss.dvUsed = s.dvUsed;
    ss.burnLeft = s.burnLeft;
    ss.burnDir.x = s.burnDir[0]; ss.burnDir.y = s.burnDir[1]; ss.burnDir.z = s.burnDir[2];
    ss.miss = s.miss ?? Infinity; ss.closing = s.closing; ss.time = s.time;
    ss.stopping = s.stopping; ss.arrived = s.arrived; ss.rcsOnly = s.rcsOnly; ss.settled = s.settled; ss.gRel = s.gRel;
    return ss;
  }

  /** Give back the goal she was making for when saved, keeping how far along the approach she is (unlike setGoal). */
  resumeGoal(goal: Goal): void {
    this.goal = goal;
  }

  /** The exact vector from here to a place, m: good to millimetres however far from the Sun. */
  to(p: Vec3, out: Vec3): Vec3 {
    out.x = p.x - this.base.x - this.fine.x; out.y = p.y - this.base.y - this.fine.y; out.z = p.z - this.base.z - this.fine.z;
    return out;
  }

  /** Swing the bow towards a direction by at most `most` radians; returns the angle still to go. */
  private swing(tx: number, ty: number, tz: number, most: number): number {
    const b = this.bow;
    const cos = Math.min(1, Math.max(-1, b.x * tx + b.y * ty + b.z * tz));
    const ang = Math.acos(cos);
    if (ang <= most) {
      b.x = tx; b.y = ty; b.z = tz;
      return 0;
    }
    // Part of the way round the great circle from bow to target.
    let px = tx - cos * b.x, py = ty - cos * b.y, pz = tz - cos * b.z;
    let pl = Math.hypot(px, py, pz);
    if (pl < 1e-9) {
      // Dead astern: any way round will do.
      const ax = Math.abs(b.x) < 0.9 ? 1 : 0, ay = ax ? 0 : 1;
      px = b.y * 0 - b.z * ay; py = b.z * ax - b.x * 0; pz = b.x * ay - b.y * ax;
      pl = Math.hypot(px, py, pz);
    }
    const c = Math.cos(most), s = Math.sin(most) / pl;
    b.x = b.x * c + px * s; b.y = b.y * c + py * s; b.z = b.z * c + pz * s;
    const bl = Math.hypot(b.x, b.y, b.z);
    b.x /= bl; b.y /= bl; b.z /= bl;
    return ang - most;
  }

  private advance(h: number): void {
    const u = this.u, b = this.bow, e = this.want;
    const g0 = this.gamma;
    const turn = (this.turnRate * h) / g0; // the crew's clock sets how far she can swing
    this.throttle = 0;
    this.rcs = 0;
    // Push as felt aboard: main drive (along the bow) and thrusters (any way), m/s^2.
    let main = 0, fx = 0, fy = 0, fz = 0;
    const g = this.g;
    g.x = g.y = g.z = 0;
    this.gravity(this.pos, g);
    this.steer(h);
    if (this.mode === 'near') {
      // The main drive only when there is more to do than the thrusters can, and the bow is brought to bear.
      const aligned = this.aimSet && this.swing(this.aim.x, this.aim.y, this.aim.z, turn) < 5 * DEG;
      if (this.mainOk && aligned) main = Math.min(this.accel, Math.max(0, e.x * b.x + e.y * b.y + e.z * b.z));
      // The thrusters make up the rest, as far as they can.
      fx = e.x - main * b.x; fy = e.y - main * b.y; fz = e.z - main * b.z;
      const fm = Math.hypot(fx, fy, fz), rho = this.rcsAccel;
      if (fm > rho) { const k = rho > 0 ? rho / fm : 0; fx *= k; fy *= k; fz *= k; }
      this.rcs = rho > 0 ? Math.min(1, fm / rho) : 0;
    } else if (this.mode === 'drive') {
      const off = this.swing(e.x, e.y, e.z, turn);
      if (this.exact ? off === 0 : off < 2 * DEG) main = this.accel * this.level;
    } else if (this.arrived && this.goal?.bow) {
      this.swing(this.goal.bow.x, this.goal.bow.y, this.goal.bow.z, turn);
    }
    this.throttle = main / this.accel;
    fx += main * b.x; fy += main * b.y; fz += main * b.z;
    // Thrust as felt aboard; seen from home its part across the motion is weaker by gamma.
    let ax = fx, ay = fy, az = fz;
    const ul = Math.hypot(u.x, u.y, u.z);
    if (ul > 1e-6 && g0 > 1) {
      const along = (fx * u.x + fy * u.y + fz * u.z) / ul;
      const lx = (along * u.x) / ul, ly = (along * u.y) / ul, lz = (along * u.z) / ul;
      ax = lx + (fx - lx) / g0; ay = ly + (fy - ly) / g0; az = lz + (fz - lz) / g0;
    }
    let paid = 0;
    if (main > 0 || this.rcs > 0) {
      // Every push costs propellant, felt aboard over the ship's own time (h / gamma, taken
      // across the step); with the tanks dry she can only coast.
      const wx = u.x + (ax + g.x) * h, wy = u.y + (ay + g.y) * h, wz = u.z + (az + g.z) * h;
      const ge = Math.sqrt(1 + (wx * wx + wy * wy + wz * wz) / (C * C));
      const cost = (main + this.rcs * this.rcsAccel) * h * 0.5 * (1 / g0 + 1 / ge), left = this.dvBudget - this.dvUsed;
      if (cost > left) {
        const k = Math.max(0, left / cost);
        ax *= k; ay *= k; az *= k;
        this.throttle *= k; this.rcs *= k;
      }
      paid = Math.min(cost, Math.max(0, left));
      this.dvUsed += paid;
    }
    if (this.burnLeft > 0) {
      this.burnLeft -= paid;
      if (this.burnLeft < 1e-6 || this.dry) this.burnLeft = 0;
    }
    const vx0 = u.x / g0, vy0 = u.y / g0, vz0 = u.z / g0;
    u.x += (ax + g.x) * h; u.y += (ay + g.y) * h; u.z += (az + g.z) * h;
    const g1 = this.gamma;
    const B = this.base, F = this.fine;
    F.x += 0.5 * (vx0 + u.x / g1) * h;
    F.y += 0.5 * (vy0 + u.y / g1) * h;
    F.z += 0.5 * (vz0 + u.z / g1) * h;
    if (Math.abs(F.x) + Math.abs(F.y) + Math.abs(F.z) > 1e9) {
      B.x += F.x; B.y += F.y; B.z += F.z;
      F.x = F.y = F.z = 0;
    }
    this.time += h;
    this.pos.x = B.x + F.x; this.pos.y = B.y + F.y; this.pos.z = B.z + F.z;
    // Seconds lost aboard: h * (1 - 1/gamma), written to stay exact at low speed.
    const gm = 0.5 * (g0 + g1), uu = (gm * gm - 1);
    this.lag += (h * uu) / (gm * (gm + 1));
  }
}
