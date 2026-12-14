// Docking: where the ports are, how an approach is measured, and what counts
// as a good contact. Stations do not turn, so a station's own axes are the
// system's axes. A spinning visitor (Rama) does: its ports are given in its
// body axes and move with it (portNow), and an approach is measured against
// the port as it moves, turning included.
import { stateAt, vec3, type Vec3 } from './kepler';
import { qFromAxes, qrotate, type Quat } from './quat';
import type { Ship } from './ship';
import type { Body } from './system';
import { SCRAPE, WRECK, fromStation, layout } from './collision';
import { carrier, isCarrier } from './carrier';
import { dockRefusal } from './damage';
import { grappleDockRefusal } from './grapple';
import { RAMA_PORTS, fromBody, isVisitor, spinVector, spinVelocity } from './rama';

/** A docking port: where it is from its owner's centre, and the direction it faces. A ship's is in ship axes; a station's in system axes. */
export interface Port {
  pos: Vec3;
  axis: Vec3;
  /** What the station calls it, such as N3. */
  name?: string;
  /** A carrier's berths: true for a great berth (room for a barque), false for an ordinary one; unset elsewhere. */
  great?: boolean;
}

/** The packet's port: at the tip of the nose, facing forward. Metres, ship axes. */
export const SHIP_PORT: Port = { pos: vec3(57.0, 0, -4.4), axis: vec3(1, 0, 0) };

/** How far a port's collar stands proud of the hub's end, m. */
export const COLLAR = 4;

/** A ship's own port: her class's (sim/shipclass.ts), or the Packet's. */
export const portOf = (ship: Ship): Port => ship.port ?? SHIP_PORT;

const portCache = new WeakMap<Body, Port[]>();

/**
 * A station's ports, numbered from 01.
 *  drum:  twelve bays in a ring on each flat face of the core, facing outward
 *         (01 to 12 on one face, 13 to 24 on the other).
 *  spine: five bays down each of the spine's four sides at each end, facing
 *         straight out from the spine (01 to 20 at one end, 21 to 40 at the other).
 */
export function stationPorts(station: Body): Port[] {
  // A visitor's ports are in its own turning body axes: see portNow.
  if (isVisitor(station)) return RAMA_PORTS;
  let ports = portCache.get(station);
  if (ports) return ports;
  ports = [];
  const L = layout(station);
  const add = (pos: Vec3, axis: Vec3, great?: boolean) =>
    ports!.push({ pos: fromStation(pos), axis: fromStation(axis), name: (great ? 'G' : '') + String(ports!.length + 1).padStart(2, '0'), ...(great === undefined ? {} : { great }) });
  if (isCarrier(station)) {
    for (const bay of carrier(station).bays) add(bay.pos, bay.axis, !!bay.great);
  } else if (L.design === 'drum') {
    const z = L.coreHalf + COLLAR, ring = 0.62 * L.coreR;
    for (const sign of [1, -1]) {
      for (let k = 0; k < 12; k++) {
        const a = Math.PI / 2 - sign * ((k + 0.5) * Math.PI) / 6; // the middle of each of the core's twelve sides
        add(vec3(ring * Math.cos(a), ring * Math.sin(a), sign * z), vec3(0, 0, sign));
      }
    }
  } else {
    const out = L.spineWide + COLLAR;
    for (const end of [1, -1]) {
      for (const f of [0.7, 1.05, 1.4, 1.75, 2.1]) {
        for (const [nx, ny] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          add(vec3(nx * out, ny * out, end * f * L.R), vec3(nx, ny, 0));
        }
      }
    }
  }
  portCache.set(station, ports);
  return ports;
}

/** What makes a contact a capture and not a collision. */
export const CAPTURE = {
  /** Ports this close together count as touching, m. */
  reach: 1.2,
  /** Fastest speed between the ports that the latches can take, m/s. */
  speed: 0.4,
  /** Greatest angle between the two port axes, degrees. */
  angle: 6,
  /** At a spinning body: greatest difference between her turn and its spin, deg/s (the latches cannot take a twist). */
  turn: 0.5,
};

/**
 * Where a station's port is at time t, from the station's centre in system
 * axes: its position, the way it faces, and how it moves (relative to the
 * centre). Still for a station; turning with a visitor.
 */
export function portNow(station: Body, port: Port, t: number): { pos: Vec3; axis: Vec3; vel: Vec3 } {
  if (!isVisitor(station)) return { pos: port.pos, axis: port.axis, vel: vec3() };
  const d = station.def;
  const pos = fromBody(d, port.pos.x, port.pos.y, port.pos.z, t);
  return { pos, axis: fromBody(d, port.axis.x, port.axis.y, port.axis.z, t), vel: spinVelocity(d, pos) };
}

const len3 = (v: Vec3) => Math.hypot(v.x, v.y, v.z);

/** How far her turn is from a spinning station's spin (deg/s); 0 at a still station that she is not turning against. */
export function turnMismatch(ship: Ship, station: Body): number {
  const w = qrotate(ship.q, ship.w, vec3());
  const s = isVisitor(station) ? spinVector(station.def) : vec3();
  return (Math.hypot(w.x - s.x, w.y - s.y, w.z - s.z) * 180) / Math.PI;
}

/** How the ship's port sits and moves relative to a station port. */
export interface Approach {
  station: Body;
  port: Port;
  /** Port-to-port distance, m. */
  range: number;
  /** Distance still to go along the station port's axis, m (negative: gone past its face). */
  along: number;
  /** Sideways miss in the port's own cross-axes, m. */
  offX: number;
  offY: number;
  /** Speed of approach along the axis, m/s (negative: backing away). */
  closing: number;
  /** Sideways drift, m/s. */
  driftX: number;
  driftY: number;
  /** Total speed of one port relative to the other, m/s. */
  speed: number;
  /** Angle between the ship's port axis and the line straight into the station port, degrees. */
  angle: number;
  /** The same split into the ship's own pitch and yaw errors, degrees: turn by these to line up. */
  pitch: number;
  yaw: number;
  /** Where the station port is from the ship's port, in the ship's own axes (forward, to port, up), m. */
  target: Vec3;
  /** How the station port appears to be moving, in the same axes, m/s. */
  targetVel: Vec3;
  /** The ship's port from the station's port, system axes, m. */
  rel: Vec3;
  /** The ship's velocity relative to the station (its turning left out), system axes, m/s. */
  relVel: Vec3;
  /**
   * At a spinning station: the velocity of its turning frame at the ship's port (omega x r),
   * which relVel must equal to keep pace with it there; zero at a still one. System axes, m/s.
   */
  frameVel: Vec3;
  /** The velocity of the ship's port (her turning included) relative to the station's centre, system axes, m/s. */
  portVel: Vec3;
  /** At a spinning station: how far her turn is from its spin, deg/s. */
  turnError: number;
  /** How fast the station turns, deg/s (0 for a still one). */
  spin: number;
}

const sr = vec3(), sv = vec3(), a = vec3(), b = vec3(), c = vec3();

/** Two unit vectors square to `axis`, for measuring sideways miss. */
function crossAxes(axis: Vec3): { x: Vec3; y: Vec3 } {
  const ref = Math.abs(axis.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
  const y = vec3(axis.y * ref.z - axis.z * ref.y, axis.z * ref.x - axis.x * ref.z, axis.x * ref.y - axis.y * ref.x);
  const m = Math.hypot(y.x, y.y, y.z);
  y.x /= m; y.y /= m; y.z /= m;
  const x = vec3(y.y * axis.z - y.z * axis.y, y.z * axis.x - y.x * axis.z, y.x * axis.y - y.y * axis.x);
  return { x, y };
}

/**
 * Measure the approach to one of the station's ports: the one given, or
 * whichever is nearer. Ship and station must share a parent.
 */
export function approach(ship: Ship, station: Body, only?: Port): Approach {
  stateAt(station.def.elements!, station.orbitMu, ship.t, sr, sv);
  // Ship's port in system axes, relative to the station's centre, and its velocity (turning included).
  const SP = portOf(ship);
  qrotate(ship.q, SP.pos, a);
  const px = ship.r.x - sr.x + a.x, py = ship.r.y - sr.y + a.y, pz = ship.r.z - sr.z + a.z;
  qrotate(ship.q, vec3(ship.w.y * SP.pos.z - ship.w.z * SP.pos.y, ship.w.z * SP.pos.x - ship.w.x * SP.pos.z, ship.w.x * SP.pos.y - ship.w.y * SP.pos.x), b);
  const vx0 = ship.v.x - sv.x + b.x, vy0 = ship.v.y - sv.y + b.y, vz0 = ship.v.z - sv.z + b.z;
  qrotate(ship.q, SP.axis, c);

  let best: Approach | null = null;
  const spinning = isVisitor(station);
  const frameVel = spinning ? spinVelocity(station.def, vec3(px, py, pz)) : vec3();
  const turnError = spinning ? turnMismatch(ship, station) : 0;
  // A ship too big for a carrier's ordinary berths (the barque) is measured against its great berths only.
  const ports = only ? [only] : ship.greatBerth ? stationPorts(station).filter((p) => p.great !== false) : stationPorts(station);
  for (const port of ports) {
    const now = portNow(station, port, ship.t);
    const dx = px - now.pos.x, dy = py - now.pos.y, dz = pz - now.pos.z;
    const range = Math.hypot(dx, dy, dz);
    if (best && range >= best.range) continue;
    // Velocities against the port itself, which on a spinning body is moving.
    const vx = vx0 - now.vel.x, vy = vy0 - now.vel.y, vz = vz0 - now.vel.z;
    const n = now.axis, { x, y } = crossAxes(n);
    // To line up, the ship's port must face straight back down the station port's axis.
    const facing = -(c.x * n.x + c.y * n.y + c.z * n.z);
    // The direction the nose should point, seen in the ship's own axes.
    const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
    const want = qrotate(inv, vec3(-n.x, -n.y, -n.z), vec3());
    best = {
      station, port, range,
      along: dx * n.x + dy * n.y + dz * n.z,
      offX: dx * x.x + dy * x.y + dz * x.z,
      offY: dx * y.x + dy * y.y + dz * y.z,
      closing: -(vx * n.x + vy * n.y + vz * n.z),
      driftX: vx * x.x + vy * x.y + vz * x.z,
      driftY: vx * y.x + vy * y.y + vz * y.z,
      speed: Math.hypot(vx, vy, vz),
      angle: (Math.acos(Math.min(1, Math.max(-1, facing))) * 180) / Math.PI,
      pitch: (Math.atan2(-want.z, want.x) * 180) / Math.PI,
      yaw: (Math.atan2(want.y, want.x) * 180) / Math.PI,
      target: qrotate(inv, vec3(-dx, -dy, -dz), vec3()),
      targetVel: qrotate(inv, vec3(-vx, -vy, -vz), vec3()),
      rel: vec3(dx, dy, dz),
      relVel: vec3(ship.v.x - sv.x, ship.v.y - sv.y, ship.v.z - sv.z),
      frameVel, turnError, spin: spinning ? (len3(spinVector(station.def)) * 180) / Math.PI : 0, portVel: vec3(vx0, vy0, vz0),
    };
  }
  return best!;
}

export type Contact = 'docked' | 'bumped' | null;

/**
 * If the ports are touching, either latch (slow and straight enough) or bounce
 * off. Call every frame while hand flying near a station.
 */
export function contact(ship: Ship, station: Body, only?: Port): Contact {
  if (ship.docked || ship.parent !== station.parent) return null;
  const ap = approach(ship, station, only);
  if (ap.range > CAPTURE.reach) return null;
  if (ap.closing < -0.02) return null; // backing away: just undocked, or already rebounding
  const now = portNow(station, ap.port, ship.t);
  // A port damaged past holding (sim/damage.ts dockRefusal): the latches do not catch, and she bounces off.
  // The grapple out (grapple.ts grappleDockRefusal): its pads stand beyond her port, and meet the station first.
  if (ap.speed <= CAPTURE.speed && ap.angle <= CAPTURE.angle && ap.turnError <= CAPTURE.turn && !dockRefusal(ship.parts) && !grappleDockRefusal(ship)) {
    // Latches pull the two faces square and together.
    const n = now.axis;
    const nose = vec3(-n.x, -n.y, -n.z);
    // Keep the ship's present roll as nearly as the new nose direction allows.
    const up0 = qrotate(ship.q, vec3(0, 0, 1), vec3());
    const d = up0.x * nose.x + up0.y * nose.y + up0.z * nose.z;
    const up = vec3(up0.x - d * nose.x, up0.y - d * nose.y, up0.z - d * nose.z);
    const um = Math.hypot(up.x, up.y, up.z);
    up.x /= um; up.y /= um; up.z /= um;
    const side = vec3(up.y * nose.z - up.z * nose.y, up.z * nose.x - up.x * nose.z, up.x * nose.y - up.y * nose.x);
    ship.q = qFromAxes(nose, side, up);
    const tip = qrotate(ship.q, portOf(ship).pos, vec3());
    ship.dock(station, vec3(now.pos.x - tip.x, now.pos.y - tip.y, now.pos.z - tip.z));
    return 'docked';
  }
  // Too fast, too crooked or turning against it: the ship rebounds, keeping a third of its speed.
  stateAt(station.def.elements!, station.orbitMu, ship.t, sr, sv);
  const n = now.axis;
  const rel = vec3(ship.v.x - sv.x - now.vel.x, ship.v.y - sv.y - now.vel.y, ship.v.z - sv.z - now.vel.z);
  const into = -(rel.x * n.x + rel.y * n.y + rel.z * n.z);
  if (into > 0) {
    const k = 1.35 * into;
    ship.v.x += k * n.x; ship.v.y += k * n.y; ship.v.z += k * n.z;
    // A port rammed too hard is damaged like any other part of the hull.
    if (into >= SCRAPE) {
      ship.hitAt(portOf(ship).pos, (into / WRECK) ** 2, { n: vec3(-n.x, -n.y, -n.z), energy: 0.5 * ship.airMass * into * into }); // (her mark at her collar)
      if (ship.hull <= 1e-12) ship.wreck(station.def.name);
    }
  }
  return 'bumped';
}

/** Release from the station with a gentle push straight out of the port. */
export function undock(ship: Ship): void {
  if (!ship.docked) return;
  const nose = qrotate(ship.q, portOf(ship).axis, vec3());
  ship.undock(vec3(-0.2 * nose.x, -0.2 * nose.y, -0.2 * nose.z));
}
