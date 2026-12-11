// A crossing between stars: constant acceleration (as felt aboard) to the
// midpoint, turn over, the same deceleration to rest at the far end. Special
// relativity throughout: the ship's speed never reaches light speed, and its
// own clock runs slow against the clocks at home.
//
// Times here are "home" time: the time kept by the stars, taken as at rest.
import { vec3, type Vec3 } from './kepler';

export const C = 299792458; // m/s
export const G0 = 9.80665; // m/s^2

export interface VoyageState {
  /** Distance run, m. */
  x: number;
  /** Speed against the stars, m/s. */
  v: number;
  /** Lorentz factor: home seconds that pass for each second aboard. */
  gamma: number;
  /** Time that has passed aboard since departure, s. */
  tau: number;
  phase: 'boost' | 'brake' | 'arrived';
}

export class Voyage {
  /** Length of the crossing, m. */
  readonly D: number;
  /** Unit vector along it. */
  readonly dir: Vec3;
  /** How long it takes by home clocks, and by the ship's, s. */
  readonly home: number;
  readonly ship: number;
  /** Lorentz factor at turnover. */
  readonly peak: number;

  constructor(readonly from: Vec3, readonly to: Vec3, readonly accel: number, readonly t0: number) {
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    this.D = Math.hypot(dx, dy, dz);
    this.dir = vec3(dx / this.D, dy / this.D, dz / this.D);
    const h = this.D / 2;
    this.home = 2 * Math.sqrt((h / C) ** 2 + (2 * h) / accel);
    this.peak = 1 + (accel * h) / (C * C);
    this.ship = ((2 * C) / accel) * Math.acosh(this.peak);
  }

  /** Where the ship has got to at home time t. */
  at(t: number): VoyageState {
    const s = t - this.t0;
    if (s >= this.home) return { x: this.D, v: 0, gamma: 1, tau: this.ship, phase: 'arrived' };
    const first = s < this.home / 2;
    // Time from the nearer end, where the ship is (or will be) at rest.
    const u = Math.max(0, first ? s : this.home - s);
    const k = (this.accel * u) / C;
    const gamma = Math.sqrt(1 + k * k);
    // (gamma - 1) written so as to keep its precision at low speed.
    const x = ((C * C) / this.accel) * ((k * k) / (gamma + 1));
    const tau = (C / this.accel) * Math.asinh(k);
    return {
      x: first ? x : this.D - x,
      v: (this.accel * u) / gamma,
      gamma,
      tau: first ? tau : this.ship - tau,
      phase: first ? 'boost' : 'brake',
    };
  }

  position(x: number, out: Vec3): Vec3 {
    out.x = this.from.x + this.dir.x * x;
    out.y = this.from.y + this.dir.y * x;
    out.z = this.from.z + this.dir.z * x;
    return out;
  }
}
