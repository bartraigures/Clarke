// Hitting a station. The station's solid parts are described by a distance
// function (how far a point is from the nearest surface), and the ship by a
// string of spheres along its hull. A touch below walking pace is a scrape;
// faster does damage in proportion to the energy; fast enough wrecks the ship.
import { stateAt, vec3, type Vec3 } from './kepler';
import { carrier, carrierClearance, isCarrier } from './carrier';
import { qrotate } from './quat';
import { isVisitor, RAMA_REACH, spinVector, visitorClearance } from './rama';
import type { Ship } from './ship';
import type { HitReport } from './damage';
import type { Body } from './system';

/**
 * The shape of a station, in metres. There are two designs, each with still
 * parts that carry the docking bays and two habitat rings that turn in
 * opposite directions. Shared with the model that draws it and with the
 * docking autopilot.
 *
 *  drum:  a twelve-sided core (axis: station z) with bays on its two flat
 *         faces; an axle through it along x with a ring either side.
 *  spine: a long square-section spine along z with bays down its four sides
 *         towards both ends; the two rings turn round its middle.
 */
export function layout(station: Body) {
  const R = station.def.radius;
  const spine = station.def.design === 'spine';
  return {
    design: spine ? ('spine' as const) : ('drum' as const),
    /** Radius of the habitat rings (to the middle of the band). */
    R,
    /** Which station axis the rings turn about. */
    ringAxis: spine ? ('z' as const) : ('x' as const),
    /** How far along that axis each ring sits from the station's centre. */
    ringX: (spine ? 0.14 : 0.32) * R,
    /** The band's width along the axis, and its thickness. */
    ringWide: (spine ? 0.1 : 0.07) * R,
    ringThick: (spine ? 0.04 : 0.03) * R,
    /** Half-thickness of the square spokes; three cross each ring, making six. */
    spoke: (spine ? 0.014 : 0.009) * R,
    // drum only
    coreR: 0.2 * R,
    coreHalf: 0.1 * R,
    axleR: 0.03 * R,
    // spine only
    spineHalf: 2.4 * R,
    spineWide: 0.075 * R,
    /** Radius of the hub the rings turn on. */
    hubR: 0.14 * R,
  };
}

/**
 * A station keeps a fixed attitude: its x axis points to the system's north
 * and its z axis lies in the plane of the planets. These turn a vector
 * between the station's own axes and the system's.
 */
export const toStation = (v: Vec3): Vec3 => vec3(v.z, v.y, -v.x);
export const fromStation = (v: Vec3): Vec3 => vec3(-v.z, v.y, v.x);

/** A point in station axes as (distance along the rings' axis, and the two across it). */
export function alongRings(station: Body, v: Vec3): Vec3 {
  return layout(station).ringAxis === 'x' ? vec3(v.x, v.y, v.z) : vec3(v.z, v.x, v.y);
}
/** The reverse of alongRings. */
export function fromRings(station: Body, v: Vec3): Vec3 {
  return layout(station).ringAxis === 'x' ? vec3(v.x, v.y, v.z) : vec3(v.y, v.z, v.x);
}

/** The rings turn to give one gravity at the rim; rate in rad/s. One ring turns one way, the other the opposite way. */
export const wheelRate = (station: Body) => Math.sqrt(9.81 / station.def.radius);
/** How far the first ring has turned at time t, rad. */
export const wheelAngle = (station: Body, t: number) => (wheelRate(station) * t) % (2 * Math.PI);

/** Set by stationClearance: +1 or -1 if the nearest part was a turning ring (and which way it turns), 0 for the still parts. */
let nearestTurns = 0;

/** Distance from a point (system axes, from the station's centre, m) to the station's surface at time t; negative inside. */
export function stationClearance(station: Body, sx: number, sy: number, sz: number, t = 0): number {
  if (isVisitor(station)) {
    nearestTurns = 0;
    return visitorClearance(station.def, sx, sy, sz, t); // the whole of it turns (sim/rama.ts)
  }
  const x = sz, y = sy, z = -sx; // into the station's own axes
  if (isCarrier(station)) {
    nearestTurns = 0;
    return carrierClearance(station, x, y, z);
  }
  const L = layout(station);
  let d: number, u: number, p: number, q: number;
  if (L.design === 'drum') {
    // Core (taken as round, just inside its corners) and axle.
    d = Math.max(Math.hypot(x, y) - 0.98 * L.coreR, Math.abs(z) - L.coreHalf);
    d = Math.min(d, Math.max(Math.hypot(y, z) - L.axleR, Math.abs(x) - (L.ringX + L.ringWide / 2)));
    u = x; p = y; q = z;
  } else {
    // Spine, and the hub the rings turn on.
    d = Math.max(Math.abs(x) - L.spineWide, Math.abs(y) - L.spineWide, Math.abs(z) - L.spineHalf);
    d = Math.min(d, Math.max(Math.hypot(x, y) - L.hubR, Math.abs(z) - (L.ringX + L.ringWide / 2 + 0.03 * L.R)));
    u = z; p = x; q = y;
  }
  nearestTurns = 0;
  const rho = Math.hypot(p, q), turn = wheelAngle(station, t);
  for (const sign of [1, -1]) {
    const du = Math.abs(u - sign * L.ringX);
    let dr = Math.max(Math.abs(rho - L.R) - L.ringThick / 2, du - L.ringWide / 2);
    for (let k = 0; k < 3; k++) {
      const a = sign * turn + (k * Math.PI) / 3, c = Math.cos(a), sn = Math.sin(a);
      const along = p * c + q * sn, across = -p * sn + q * c;
      dr = Math.min(dr, Math.max(Math.abs(along) - L.R, Math.abs(across) - L.spoke, du - L.spoke));
    }
    if (dr < d) {
      d = dr;
      nearestTurns = sign;
    }
  }
  return d;
}

/** The packet's hull as spheres: centre (ship axes, m) and radius. The last is the docking collar. (Every class's: sim/hulls.ts.) */
export const HULL: { at: Vec3; r: number }[] = [
  { at: vec3(-45, 0, -1), r: 9 },
  { at: vec3(-27, 0, -1), r: 9.5 },
  { at: vec3(-9, 0, -1), r: 9.5 },
  { at: vec3(9, 0, -1), r: 9.5 },
  { at: vec3(27, 0, -1.5), r: 8.5 },
  { at: vec3(40, 0, -3), r: 6 },
  { at: vec3(50, 0, -4), r: 3.5 },
  { at: vec3(56, 0, -4.4), r: 1.5 },
];

/** Below this a touch does no harm, m/s. */
export const SCRAPE = 0.5;
/** A single blow at this speed destroys an undamaged ship, m/s. */
export const WRECK = 6;

/**
 * Hull lost to a blow that delivers `energy` J to a ship of `massKg`: the
 * energy over the ship's own kinetic energy at WRECK. A ship striking
 * something immovable at speed v is energy 1/2 M v^2, so (v / WRECK)^2;
 * ring pieces hitting her (sim/ringhit.ts) give their own energy.
 */
export const damageFromEnergy = (energy: number, massKg: number): number => energy / (0.5 * massKg * WRECK * WRECK);

export interface Hit {
  /** How hard the blow was, as a speed: the speed into the surface plus a share of the sliding speed, m/s. */
  speed: number;
  /** Hull integrity lost, 0..1. */
  damage: number;
  wrecked: boolean;
  /** Condition each part lost (sim/damage.ts), if any damage was done. */
  parts?: HitReport['lost'];
  /** The hull sphere that struck: its centre in ship axes. */
  sphere?: Vec3;
  /**
   * Where it struck, from the station's centre (system axes, m), the station's outward normal there, the
   * sliding velocity along it (m/s), whether that part of the station turns (a ring), her change of velocity
   * (m/s) and the blow's energy (J): for the look (docs/damage-visuals.md D3: a jolt, a scrape on the hub).
   */
  point?: Vec3;
  normal?: Vec3;
  slideV?: Vec3;
  turns?: boolean;
  dv?: number;
  energy?: number;
}

const sr = vec3(), sv = vec3(), p = vec3();
const last = new WeakMap<Ship, { station: Body; t: number; x: number; y: number; z: number }>();

/** The deepest-buried hull sphere with the ship's centre at (cx, cy, cz) from the station, or null if clear. */
function deepest(ship: Ship, station: Body, cx: number, cy: number, cz: number) {
  let worst = 0, at: Vec3 | null = null, sphere: Vec3 | null = null, spin = 0;
  for (const s of (ship.hullSpheres ?? HULL) as readonly { at: Vec3; r: number; spin?: number }[]) {
    qrotate(ship.q, s.at, p);
    const d = stationClearance(station, cx + p.x, cy + p.y, cz + p.z, ship.t) - s.r;
    if (d < worst) {
      worst = d;
      at = vec3(cx + p.x, cy + p.y, cz + p.z);
      sphere = s.at;
      spin = s.spin ?? 0;
    }
  }
  return at ? { depth: -worst, at, sphere: sphere!, spin } : null;
}

/**
 * Check the ship against a station's structure and, on a hit, bounce it off
 * and take the damage. Call after every move near a station. A ship moving
 * too fast to be caught between calls is traced along its path.
 */
export function collide(ship: Ship, station: Body): Hit | null {
  if (ship.docked || ship.crashed || ship.parent !== station.parent) return null;
  stateAt(station.def.elements!, station.orbitMu, ship.t, sr, sv);
  let cx = ship.r.x - sr.x, cy = ship.r.y - sr.y, cz = ship.r.z - sr.z;
  const reach = (isCarrier(station) ? carrier(station).half : isVisitor(station) ? RAMA_REACH : station.def.radius * (station.def.design === 'spine' ? 2.5 : 1.15)) + 200;
  const prev = last.get(ship);
  const before = prev && prev.station === station ? prev : null;
  last.set(ship, { station, t: ship.t, x: cx, y: cy, z: cz });
  const vRel = Math.hypot(ship.v.x - sv.x, ship.v.y - sv.y, ship.v.z - sv.z);

  let hit: ReturnType<typeof deepest> = null;
  let traced = false;
  if (before) {
    // Walk the path since the last check, so a fast ship cannot pass straight through.
    const dx = cx - before.x, dy = cy - before.y, dz = cz - before.z;
    const len = Math.hypot(dx, dy, dz);
    // A jump far longer than the ship could have flown is a reposition, not a flight path.
    const flown = len <= 2 * vRel * (ship.t - before.t) + 20;
    if (len > 8 && len < 5e5 && flown) {
      // Find where the hull first touched, not how deep it has got since: the way out is only clear at the surface.
      traced = true;
      // Only the stretch that passes within reach of the station matters.
      const tMid = clamp01(-(before.x * dx + before.y * dy + before.z * dz) / (len * len));
      const half = reach / len;
      const n = Math.min(400, Math.ceil((Math.min(1, tMid + half) - Math.max(0, tMid - half)) * len / 6));
      for (let k = 0; k <= n && !hit; k++) {
        const f = Math.max(0, tMid - half) + (k / Math.max(1, n)) * (Math.min(1, tMid + half) - Math.max(0, tMid - half));
        const x = before.x + dx * f, y = before.y + dy * f, z = before.z + dz * f;
        hit = deepest(ship, station, x, y, z);
        if (hit) { cx = x; cy = y; cz = z; }
      }
    }
  }
  if (!hit && !traced && Math.hypot(cx, cy, cz) < reach) hit = deepest(ship, station, cx, cy, cz);
  if (!hit) return null;

  // Which way is out: the direction in which clearance grows fastest.
  const e = 0.5, a = hit.at, t = ship.t;
  const n = vec3(
    stationClearance(station, a.x + e, a.y, a.z, t) - stationClearance(station, a.x - e, a.y, a.z, t),
    stationClearance(station, a.x, a.y + e, a.z, t) - stationClearance(station, a.x, a.y - e, a.z, t),
    stationClearance(station, a.x, a.y, a.z + e, t) - stationClearance(station, a.x, a.y, a.z - e, t),
  );
  const nm = Math.hypot(n.x, n.y, n.z) || 1;
  n.x /= nm; n.y /= nm; n.z /= nm;

  // The ship's velocity relative to the surface it touched, which is moving if it is part of the wheel.
  stationClearance(station, a.x, a.y, a.z, t);
  const om = nearestTurns * wheelRate(station);
  // The spin of the part touched, as a vector in system axes: a turning ring's, or a visitor's whole body.
  const ax = isVisitor(station) ? spinVector(station.def) : fromStation(fromRings(station, vec3(om, 0, 0)));
  // A turning part of hers (the barque's habitat ring) adds its own motion: spin about her +X, at the sphere that touched.
  const own = hit.spin ? qrotate(ship.q, vec3(0, -hit.spin * hit.sphere.z, hit.spin * hit.sphere.y), vec3()) : null;
  const vx = ship.v.x - sv.x - (ax.y * a.z - ax.z * a.y) + (own?.x ?? 0);
  const vy = ship.v.y - sv.y - (ax.z * a.x - ax.x * a.z) + (own?.y ?? 0);
  const vz = ship.v.z - sv.z - (ax.x * a.y - ax.y * a.x) + (own?.z ?? 0);
  const into = -(vx * n.x + vy * n.y + vz * n.z);
  const slide = Math.hypot(vx + into * n.x, vy + into * n.y, vz + into * n.z);
  // Stepping real forces from here on: the ship is no longer on a clean orbit.
  ship.setFree(true);
  ship.r.x = sr.x + cx + n.x * hit.depth; ship.r.y = sr.y + cy + n.y * hit.depth; ship.r.z = sr.z + cz + n.z * hit.depth;
  last.set(ship, { station, t: ship.t, x: cx + n.x * hit.depth, y: cy + n.y * hit.depth, z: cz + n.z * hit.depth });
  if (into <= 0) return null; // already moving clear
  // Rebound with most of the energy lost; a surface rushing past also drags the ship along with it.
  const k = 1.3 * into;
  ship.v.x += k * n.x - 0.2 * (vx + into * n.x); ship.v.y += k * n.y - 0.2 * (vy + into * n.y); ship.v.z += k * n.z - 0.2 * (vz + into * n.z);
  // Sliding along a surface hurts less than striking it square, but it does hurt.
  const speed = into + 0.2 * slide;
  const damage = speed < SCRAPE ? 0 : damageFromEnergy(0.5 * speed * speed, 1); // (speed / WRECK)^2
  // Onto the parts nearest the hull sphere that struck (sim/damage.ts): the hull falls by the same amount as ever.
  // Her mark (sim/hitmarks.ts): on the sphere that struck, on its side toward the station (against the station's outward normal).
  const energy = 0.5 * ship.airMass * speed * speed;
  const part = damage > 0 ? ship.hitAt(hit.sphere, damage, { n: vec3(-n.x, -n.y, -n.z), energy }) : null;
  const wrecked = ship.hull <= 1e-12;
  if (wrecked) ship.wreck(station.def.name);
  const sl = vec3(vx + into * n.x, vy + into * n.y, vz + into * n.z);
  return {
    speed, damage, wrecked, parts: part?.lost, sphere: hit.sphere,
    point: vec3(a.x, a.y, a.z), normal: vec3(n.x, n.y, n.z), slideV: sl, turns: om !== 0 || isVisitor(station), dv: Math.hypot(k * n.x - 0.2 * sl.x, k * n.y - 0.2 * sl.y, k * n.z - 0.2 * sl.z), energy,
  };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
