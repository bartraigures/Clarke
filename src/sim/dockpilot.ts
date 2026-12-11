// The docking autopilot. It flies the ship with the same thrusters, at the
// same strength, as a pilot at the keys: it reads the approach, and sets the
// ship's hand controls a few times a second.
//
//   1. turn the nose to face straight into the port;
//   2. fly to a point on the port's axis, a little way out;
//   3. creep down the axis, holding the line, until the latches take.
import { vec3, type Vec3 } from './kepler';
import { CAPTURE, approach, contact, stationPorts, type Approach, type Port } from './docking';
import { qrotate, type Quat } from './quat';
import { carrier, isCarrier } from './carrier';
import { alongRings, collide, fromRings, fromStation, layout, toStation } from './collision';
import type { Ship } from './ship';
import type { Body } from './system';

export type DockPhase = 'transit' | 'final' | 'docked';

/** Seconds between control decisions. */
export const DOCK_TICK = 0.25;
/** How far out along the port's axis the final approach begins, m. */
const GATE = 40;
/** Fastest the ship is allowed to turn, rad/s. */
const MAX_TURN = 0.05;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export class DockPilot {
  phase: DockPhase = 'transit';
  status = '';
  readonly port: Port;
  /** Hard contacts so far; each one sends the ship back out to try again. */
  bumps = 0;

  constructor(readonly ship: Ship, readonly station: Body) {
    if (ship.parent !== station.parent) throw new Error('Docking needs the ship and station to orbit the same body');
    this.port = approach(ship, station).port;
    ship.setFree(true);
    ship.controls.hold = true;
    ship.controls.fine = false;
  }

  /** Fly the ship up to time t, deciding afresh every DOCK_TICK. Returns true once docked. */
  flyTo(t: number): boolean {
    const ship = this.ship;
    while (ship.t < t && this.phase !== 'docked' && !ship.crashed) {
      this.decide();
      ship.advance(Math.min(t, ship.t + DOCK_TICK));
      const hit = contact(ship, this.station, this.port);
      if (hit === 'docked') {
        this.phase = 'docked';
        this.status = `Docked at ${this.station.def.name}`;
      } else if (hit === 'bumped' || collide(ship, this.station)) {
        this.bumps++;
        this.phase = 'transit';
      }
    }
    if (this.phase === 'docked' || ship.crashed) this.letGo();
    return this.phase === 'docked';
  }

  /** Hand the controls back, thrusters off. */
  letGo(): void {
    const c = this.ship.controls;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    c.torque.x = c.torque.y = c.torque.z = 0;
  }

  private decide(): void {
    const ship = this.ship;
    const ap = approach(ship, this.station, this.port);
    this.steer(ap);

    const n = this.port.axis;
    const along = ap.along;
    const lat = vec3(ap.rel.x - along * n.x, ap.rel.y - along * n.y, ap.rel.z - along * n.z);
    const off = Math.hypot(lat.x, lat.y, lat.z);
    const want = vec3(); // velocity wanted, relative to the station
    const name = this.station.def.name;

    if (this.phase === 'final' && (off > 3 || along < -0.5)) this.phase = 'transit'; // lost the line: go round again
    if (this.phase === 'transit') {
      // Where to head for, as a point measured from the port. The only safe way in is
      // between the two turning rings, so: get outside the rings' reach, slide along
      // until level with the gap, then come down on the port from above.
      const L = layout(this.station), P = this.port.pos;
      let gx: number, gy: number, gz: number, atGate = false;
      if (isCarrier(this.station)) {
        // A carrier's berths face aft along the truss. Keep well out from the long
        // axis until on the berth's own side and a little astern of it, then come in.
        const C = carrier(this.station);
        const here = toStation(vec3(P.x + ap.rel.x, P.y + ap.rel.y, P.z + ap.rel.z)), p = toStation(P);
        const pr = Math.hypot(p.x, p.y), ux = p.x / pr, uy = p.y / pr;
        const rho = Math.hypot(here.x, here.y);
        const side = rho > 1 ? (here.x * ux + here.y * uy) / rho : 0; // cosine of the angle round from the berth's side
        const astern = p.z - here.z;
        if (side > 0.8 && astern > -20 && astern < 700) {
          const h = Math.max(GATE, off);
          gx = n.x * h; gy = n.y * h; gz = n.z * h;
          atGate = off <= GATE;
        } else {
          let goal: Vec3;
          if (rho < C.outside - 50) {
            const k = (C.outside + 60) / Math.max(rho, 1);
            goal = rho > 1 ? vec3(here.x * k, here.y * k, here.z) : vec3(ux * C.outside, uy * C.outside, here.z); // straight out
          } else if (side < 0.5) {
            // Round the outside, a sixth of a turn at a time, sliding along as we go.
            const turn = (here.x * uy - here.y * ux > 0 ? -1 : 1) * 0.87, c = Math.cos(turn), sn = Math.sin(turn);
            const k = (1.25 * C.outside) / rho;
            goal = vec3((here.x * c - here.y * sn) * k, (here.x * sn + here.y * c) * k, p.z - 120);
          } else {
            goal = vec3(ux * C.outside, uy * C.outside, p.z - 120);
          }
          const g = fromStation(goal);
          gx = g.x - P.x; gy = g.y - P.y; gz = g.z - P.z;
        }
      } else {
      // The ship's port measured against the rings: u along their axis, rho out from it.
      const here = alongRings(this.station, toStation(vec3(P.x + ap.rel.x, P.y + ap.rel.y, P.z + ap.rel.z)));
      const portU = alongRings(this.station, toStation(P)).x;
      const rho = Math.hypot(here.y, here.z);
      const outside = L.R + L.ringThick / 2 + 300;
      // Clear of the rings' sweep: between them on a drum station, beyond them on a spine.
      const clear = L.design === 'drum'
        ? Math.abs(here.x) < L.ringX - L.ringWide / 2 - 150
        : Math.abs(here.x) > L.ringX + L.ringWide / 2 + 150;
      if (!clear) {
        let goal: Vec3;
        if (rho < outside) {
          const k = rho > 1 ? (outside + 60) / rho : 0;
          goal = vec3(here.x, rho > 1 ? here.y * k : outside + 60, here.z * k); // straight out from the rings' axis
        } else {
          goal = vec3(portU, here.y, here.z); // along, outside the rings' reach
        }
        goal = fromRings(this.station, goal);
        const g = fromStation(goal);
        gx = g.x - P.x; gy = g.y - P.y; gz = g.z - P.z;
      } else {
        // In the gap: aim at a point on the port's axis as high as we are far off it,
        // which brings the ship in down a wide cone, clear of the core's edge.
        const h = Math.max(GATE, off);
        gx = n.x * h; gy = n.y * h; gz = n.z * h;
        atGate = off <= GATE;
      }
      }
      const dx = gx - ap.rel.x, dy = gy - ap.rel.y, dz = gz - ap.rel.z;
      const d = Math.hypot(dx, dy, dz);
      const speed = Math.hypot(ap.relVel.x, ap.relVel.y, ap.relVel.z);
      if (atGate && d < 1.5 && speed < 0.08 && ap.angle < 2) this.phase = 'final';
      // Fast when far, never faster than the thrusters can stop from, and slow close in.
      const limit = clamp(0.02 * ap.range, 0.5, 25);
      const v = Math.min(limit, Math.sqrt(0.7 * ship.rcsAccel * d), 0.15 * d + 0.3 * (atGate ? 0 : 1));
      if (d > 1e-6) { want.x = (dx / d) * v; want.y = (dy / d) * v; want.z = (dz / d) * v; }
      this.status = ap.range > 150
        ? `Docking at ${name}, bay ${this.port.name}: closing, ${ap.range < 1000 ? `${ap.range.toFixed(0)} m` : `${(ap.range / 1e3).toFixed(1)} km`} out`
        : `Docking at ${name}, bay ${this.port.name}: lining up`;
    }
    if (this.phase === 'final') {
      // Hold the line firmly; come in only while straight and centred.
      // Sideways speed 0.3 per second of the miss, capped at 0.3 m/s.
      const k = Math.min(0.3, 0.3 / Math.max(off, 1e-6));
      want.x = -lat.x * k; want.y = -lat.y * k; want.z = -lat.z * k;
      const steady = ap.angle < CAPTURE.angle / 2 && off < Math.max(0.25, 0.02 * along);
      const closing = steady ? clamp(0.05 * along, 0.15, 0.8) : 0;
      want.x -= n.x * closing; want.y -= n.y * closing; want.z -= n.z * closing;
      this.status = `Docking at ${name}, bay ${this.port.name}: final approach, ${Math.max(0, along).toFixed(1)} m`;
    }
    this.push(vec3(want.x - ap.relVel.x, want.y - ap.relVel.y, want.z - ap.relVel.z));
  }

  /** Fire the translation thrusters to take out a velocity error (system axes). */
  private push(err: Vec3): void {
    const ship = this.ship, c = ship.controls;
    const m = Math.hypot(err.x, err.y, err.z);
    if (m < 0.003) {
      c.thrust.x = c.thrust.y = c.thrust.z = 0;
      return;
    }
    // Ask for the error to be gone in about a second, up to full thrust.
    const level = Math.min(1, m / (ship.rcsAccel * 1.0));
    const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
    qrotate(inv, vec3((err.x / m) * level, (err.y / m) * level, (err.z / m) * level), c.thrust);
  }

  /** Turn the nose to face straight into the port. */
  private steer(ap: Approach): void {
    const ship = this.ship, c = ship.controls;
    const axis = (errDeg: number, rate: number): number => {
      const e = (errDeg * Math.PI) / 180;
      if (Math.abs(e) < 2e-4 && Math.abs(rate) < 2e-4) return 0; // near enough: let attitude hold keep it
      // Turn rate that can still be stopped in time, easing off close to the mark.
      const wWant = Math.sign(e) * Math.min(MAX_TURN, 0.6 * Math.abs(e), Math.sqrt(1.2 * ship.rcsAngular * Math.abs(e)));
      return clamp((wWant - rate) / (ship.rcsAngular * 0.5), -1, 1);
    };
    // Facing nearly backwards the two errors are ill-defined; a plain yaw brings the port round.
    const behind = ap.angle > 150;
    c.torque.x = 0; // attitude hold stops any roll
    c.torque.y = behind ? 0 : axis(ap.pitch, ship.w.y);
    c.torque.z = behind ? clamp((MAX_TURN - ship.w.z) / (ship.rcsAngular * 0.5), -1, 1) : axis(ap.yaw, ship.w.z);
  }
}

/** True if the station has docking ports at all. */
export const canDock = (b: Body) => b.def.kind === 'station' && stationPorts(b).length > 0;
