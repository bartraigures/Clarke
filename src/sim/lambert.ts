// Lambert's problem: the orbit that connects two positions in a given time.
// Universal-variable formulation (Curtis, "Orbital Mechanics for Engineering
// Students", algorithm 5.2), single revolution, solved by bisection.
import { vec3, type Vec3 } from './kepler';

function stumpffC(z: number): number {
  if (z > 1e-6) return (1 - Math.cos(Math.sqrt(z))) / z;
  if (z < -1e-6) return (Math.cosh(Math.sqrt(-z)) - 1) / -z;
  return 0.5 - z / 24;
}

function stumpffS(z: number): number {
  if (z > 1e-6) {
    const s = Math.sqrt(z);
    return (s - Math.sin(s)) / (s * s * s);
  }
  if (z < -1e-6) {
    const s = Math.sqrt(-z);
    return (Math.sinh(s) - s) / (s * s * s);
  }
  return 1 / 6 - z / 120;
}

/**
 * Velocities at r1 and r2 for the transfer taking dt seconds. The transfer
 * goes the way round that is prograde with respect to `normal`. Returns null
 * when there is no usable solution (for example the two positions are almost
 * exactly opposite, which leaves the transfer plane undefined).
 */
export function lambert(r1: Vec3, r2: Vec3, dt: number, mu: number, normal: Vec3): { v1: Vec3; v2: Vec3 } | null {
  const R1 = Math.hypot(r1.x, r1.y, r1.z);
  const R2 = Math.hypot(r2.x, r2.y, r2.z);
  const cx = r1.y * r2.z - r1.z * r2.y;
  const cy = r1.z * r2.x - r1.x * r2.z;
  const cz = r1.x * r2.y - r1.y * r2.x;
  const cosT = Math.max(-1, Math.min(1, (r1.x * r2.x + r1.y * r2.y + r1.z * r2.z) / (R1 * R2)));
  let theta = Math.acos(cosT);
  if (cx * normal.x + cy * normal.y + cz * normal.z < 0) theta = 2 * Math.PI - theta;
  if (Math.abs(Math.sin(theta)) < 1e-4) return null;

  const A = Math.sin(theta) * Math.sqrt((R1 * R2) / (1 - Math.cos(theta)));
  const y = (z: number) => R1 + R2 + (A * (z * stumpffS(z) - 1)) / Math.sqrt(stumpffC(z));
  const F = (z: number) => {
    const yy = y(z);
    if (yy < 0) return -Infinity; // below the valid range: push z up
    return Math.pow(yy / stumpffC(z), 1.5) * stumpffS(z) + A * Math.sqrt(yy) - Math.sqrt(mu) * dt;
  };

  // F rises with z. Bracket the root: z < 0 is hyperbolic, z up to (2 pi)^2 is one revolution.
  let hi = 4 * Math.PI * Math.PI - 1e-6;
  if (!(F(hi) > 0)) return null;
  let lo = -4;
  for (let k = 0; k < 60 && F(lo) > 0; k++) lo *= 2;
  if (F(lo) > 0) return null;
  for (let k = 0; k < 100; k++) {
    const mid = (lo + hi) / 2;
    if (F(mid) > 0) hi = mid;
    else lo = mid;
  }
  const yy = y((lo + hi) / 2);
  if (!(yy > 0)) return null;

  const f = 1 - yy / R1;
  const g = A * Math.sqrt(yy / mu);
  const gdot = 1 - yy / R2;
  return {
    v1: vec3((r2.x - f * r1.x) / g, (r2.y - f * r1.y) / g, (r2.z - f * r1.z) / g),
    v2: vec3((gdot * r2.x - r1.x) / g, (gdot * r2.y - r1.y) / g, (gdot * r2.z - r1.z) / g),
  };
}
