// The orbit camera's axes and the close ground's place, for whatever the view
// is on (main.ts): the flown ship, a rover, or a craft flying in a world's air
// that is not the flown ship (the test gig, src/wingtest.ts). Pure maths, so
// it can be checked headless (viewground.test.ts).
//
// Near a surface (landed, low, in the air) yaw and pitch are taken in the
// ground's east-north-up axes at the thing looked at: pitch 0 is level with
// the horizon and yaw turns about the local vertical. Elsewhere the system's.

type V3 = { x: number; y: number; z: number };
export type Axes3 = { e: V3; n: V3; u: V3 };

/** East, north and up at a place r from a body's centre whose pole (spin axis, system axes) is `pole`. Null at the centre. */
export function enuAxes(r: V3, pole: V3): Axes3 | null {
  const rl = Math.hypot(r.x, r.y, r.z);
  if (!(rl > 0)) return null;
  const u = { x: r.x / rl, y: r.y / rl, z: r.z / rl };
  const p = pole;
  let e = { x: p.y * u.z - p.z * u.y, y: p.z * u.x - p.x * u.z, z: p.x * u.y - p.y * u.x };
  let el = Math.hypot(e.x, e.y, e.z);
  if (el < 1e-6) {
    // At a pole: any level direction will do.
    e = Math.abs(u.x) < 0.9 ? { x: 0, y: u.z, z: -u.y } : { x: -u.z, y: 0, z: u.x };
    el = Math.hypot(e.x, e.y, e.z);
  }
  e = { x: e.x / el, y: e.y / el, z: e.z / el };
  const n = { x: u.y * e.z - u.z * e.y, y: u.z * e.x - u.x * e.z, z: u.x * e.y - u.y * e.x };
  return { e, n, u };
}

/** The unit direction from the focus to the eye for a yaw and pitch, in the given axes (null: the system's). */
export function viewDir(yaw: number, pitch: number, a: Axes3 | null): V3 {
  const cp = Math.cos(pitch), x = cp * Math.cos(yaw), y = cp * Math.sin(yaw), z = Math.sin(pitch);
  if (!a) return { x, y, z };
  return { x: a.e.x * x + a.n.x * y + a.u.x * z, y: a.e.y * x + a.n.y * y + a.u.y * z, z: a.e.z * x + a.n.z * y + a.u.z * z };
}

/** The yaw (in east-north-up axes, from east toward north) that puts the eye behind a craft on a heading (deg, from north toward east). */
export function chaseYaw(headingDeg: number): number {
  const h = (headingDeg * Math.PI) / 180;
  return Math.atan2(-Math.cos(h), -Math.sin(h));
}

/** A point on or over a body's ground that the close ground (terrain patch) may be drawn under. */
export interface GroundPoint<B> {
  body: B;
  lat: number;
  lon: number;
  /** Height over the ground there, m (0 when standing on it). */
  height: number;
}

/**
 * Where the close-up ground goes, if anywhere: under a rover being driven or
 * looked at (always); else under the craft in the air the view is on (a craft
 * not the flown ship: the test gig), while she is below `alt` over the ground;
 * else under the flown ship while she is landed or below `alt`. Null: no patch.
 */
export function patchPoint<B>(o: { rover?: GroundPoint<B> | null; craft?: GroundPoint<B> | null; ship?: GroundPoint<B> | null; landed?: boolean }, alt: number): GroundPoint<B> | null {
  if (o.rover) return o.rover;
  if (o.craft) return o.craft.height < alt ? o.craft : null;
  if (o.ship && (o.landed || o.ship.height < alt)) return o.ship;
  return null;
}
