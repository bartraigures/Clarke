// Minimal quaternion maths for ship attitude. A quaternion [x, y, z, w] here
// turns a vector in the ship's own axes into the system's axes.
import type { Vec3 } from './kepler';

export type Quat = [number, number, number, number];

export function qmul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function qnormalize(q: Quat): Quat {
  const m = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / m, q[1] / m, q[2] / m, q[3] / m];
}

/** Rotate v by q. */
export function qrotate(q: Quat, v: Vec3, out: Vec3): Vec3 {
  const [x, y, z, w] = q;
  // t = 2 q_vec x v;  v' = v + w t + q_vec x t
  const tx = 2 * (y * v.z - z * v.y), ty = 2 * (z * v.x - x * v.z), tz = 2 * (x * v.y - y * v.x);
  const ox = v.x + w * tx + (y * tz - z * ty);
  const oy = v.y + w * ty + (z * tx - x * tz);
  const oz = v.z + w * tz + (x * ty - y * tx);
  out.x = ox; out.y = oy; out.z = oz;
  return out;
}

/** Turn by a small rotation vector (rad) given in the ship's own axes. */
export function qturn(q: Quat, wx: number, wy: number, wz: number): Quat {
  const angle = Math.hypot(wx, wy, wz);
  if (angle < 1e-14) return q;
  const s = Math.sin(angle / 2) / angle;
  return qnormalize(qmul(q, [wx * s, wy * s, wz * s, Math.cos(angle / 2)]));
}

/** The attitude whose x, y and z axes are the given (orthonormal, right-handed) system-frame vectors. */
export function qFromAxes(x: Vec3, y: Vec3, z: Vec3): Quat {
  const m00 = x.x, m10 = x.y, m20 = x.z, m01 = y.x, m11 = y.y, m21 = y.z, m02 = z.x, m12 = z.y, m22 = z.z;
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return qnormalize(q);
}

/** Part-way from a to b along the shortest turn; t from 0 to 1. */
export function qslerp(a: Quat, b: Quat, t: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d = Math.abs(d);
  if (d > 0.9995) return qnormalize([a[0] + t * (s * b[0] - a[0]), a[1] + t * (s * b[1] - a[1]), a[2] + t * (s * b[2] - a[2]), a[3] + t * (s * b[3] - a[3])]);
  const th = Math.acos(d), k0 = Math.sin((1 - t) * th) / Math.sin(th), k1 = (s * Math.sin(t * th)) / Math.sin(th);
  return [a[0] * k0 + b[0] * k1, a[1] * k0 + b[1] * k1, a[2] * k0 + b[2] * k1, a[3] * k0 + b[3] * k1];
}
