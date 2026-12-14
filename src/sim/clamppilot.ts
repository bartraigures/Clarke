// The boarding clamp's autopilot (docs/privateer.md stage P3): brings her
// clamp (her docking collar's face, her class's port) square onto a spot on
// a ship that has struck or lies disabled (sim/boarding.ts: her port's face,
// or the nearest spot on her hull), under the clamp's capture rule
// (judgeClampOn), the same rule a hand approach is judged by. The other ship
// holds still (a struck or disabled ship holds her attitude), so this is the
// station docking pilot's final approach, simpler: round her to the spot's
// side if need be, to a gate GATE m out along the spot's normal, then in at
// a crawl. Thrusters only, fixed ticks of DOCK_TICK (as dockpilot.ts).
import { vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import type { Ship } from './ship';
import { DOCK_TICK, GATE, thrustToward, turnToward } from './dockpilot';
import { CLAMP_ON, capsuleOf, hullSpot, judgeClampOn, judgeShipDock, measureClamp, portSpot, type ClampContact, type ClampSpot } from './boarding';
import { CAPTURE } from './docking';

/** The other ship at t, in the flying ship's parent's frame: her centre, velocity and (held) attitude. */
export type PoseFn = (t: number) => { r: Vec3; v: Vec3; q: Quat };

/** Where her clamp is (her class's port: its face and axis, her axes). */
export interface ClampMount { pos: Vec3; axis: Vec3 }

const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The clamp's face and axis in the parent frame, and its velocity (her turning included). */
export function clampFace(ship: Ship, m: ClampMount): { tip: Vec3; axis: Vec3; vel: Vec3 } {
  const d = qrotate(ship.q, m.pos, vec3());
  const w = qrotate(ship.q, ship.w, vec3());
  return {
    tip: vec3(ship.r.x + d.x, ship.r.y + d.y, ship.r.z + d.z),
    axis: qrotate(ship.q, m.axis, vec3()),
    vel: vec3(ship.v.x + w.y * d.z - w.z * d.y, ship.v.y + w.z * d.x - w.x * d.z, ship.v.z + w.x * d.y - w.y * d.x),
  };
}

/** The spot to clamp on, her axes: her port if she has struck and it is sound, else her hull nearest the clamp now. */
export function chooseSpot(length: number, struck: boolean, portSound: boolean, tipInHer: Vec3): ClampSpot {
  return struck && portSound ? portSpot(length) : hullSpot(capsuleOf(length), tipInHer);
}

/** A point in the frame into her axes (her centre r, attitude q). */
export function intoHer(p: Vec3, r: Vec3, q: Quat): Vec3 {
  return qrotate([-q[0], -q[1], -q[2], q[3]], sub(p, r), vec3());
}

/**
 * The spot at t: its place, its normal, and its velocity (her centre's, and her turning's on its arm: by a central
 * difference over a second, so a ship that turns with her orbit is matched too); and her turn rate, deg/s.
 */
export function spotAt(pose: PoseFn, spot: ClampSpot, t: number): { at: Vec3; n: Vec3; vel: Vec3; turn: number } {
  const her = pose(t);
  const place = (h: { r: Vec3; q: Quat }) => { const a = qrotate(h.q, spot.pos, vec3()); a.x += h.r.x; a.y += h.r.y; a.z += h.r.z; return a; };
  const at = place(her);
  const a = pose(t - 0.5), b = pose(t + 0.5);
  const pa = place(a), pb = place(b);
  // Her centre's own motion over the second is taken from her velocity (the difference keeps only her turning's part).
  const vel = vec3(pb.x - pa.x - (b.r.x - a.r.x) + her.v.x, pb.y - pa.y - (b.r.y - a.r.y) + her.v.y, pb.z - pa.z - (b.r.z - a.r.z) + her.v.z);
  const dq = Math.abs(a.q[0] * b.q[0] + a.q[1] * b.q[1] + a.q[2] * b.q[2] + a.q[3] * b.q[3]);
  const turn = (2 * Math.acos(Math.min(1, dq)) * 180) / Math.PI;
  return { at, n: qrotate(her.q, spot.n, vec3()), vel, turn };
}

/** The clamp measured against the spot now (the turn: hers against yours, deg/s). */
export function contactNow(ship: Ship, m: ClampMount, pose: PoseFn, spot: ClampSpot, t = ship.t): ClampContact {
  const f = clampFace(ship, m);
  const sp = spotAt(pose, spot, t);
  return measureClamp(f.tip, f.axis, f.vel, sp.at, sp.n, sp.vel, Math.abs((len(ship.w) * 180) / Math.PI - sp.turn));
}

export type ClampPhase = 'round' | 'gate' | 'final' | 'latched';

export class ClampPilot {
  phase: ClampPhase = 'gate';
  status = '';
  /** Hard contacts (each sends her back to the gate). */
  bumps = 0;
  /** Why she gave up, or null. */
  stuck: string | null = null;
  /** The last contact judged (for the panel). */
  last: ClampContact | null = null;

  /**
   * `rule`: 'clamp' (the boarding clamp's capture rule) or 'dock' (port to
   * port, the docking latches' rule: sim/boarding.ts judgeShipDock); her
   * `mount` is then her own port.
   */
  constructor(readonly ship: Ship, readonly name: string, readonly length: number, readonly pose: PoseFn, readonly mount: ClampMount, readonly spot: ClampSpot, readonly rule: 'clamp' | 'dock' = 'clamp') {
    ship.setFree(true);
    ship.controls.hold = true;
  }

  /** Fly to t. Returns true once latched. */
  flyTo(t: number): boolean {
    const ship = this.ship;
    while (ship.t < t && this.phase !== 'latched' && !ship.crashed) {
      const dry = ship.thrustRefusal();
      if (dry) { this.stuck = this.status = `Clamping stopped: ${dry}`; this.letGo(); return false; }
      this.decide();
      ship.advance(Math.min(t, ship.t + DOCK_TICK));
      const c = (this.last = contactNow(ship, this.mount, this.pose, this.spot));
      const j = this.rule === 'dock' ? judgeShipDock(c) : judgeClampOn(c, this.spot.kind);
      if (j.result === 'latched') { this.phase = 'latched'; this.status = this.rule === 'dock' ? `Docked with ${this.name}` : `Clamped onto ${this.name}`; }
      else if (j.result === 'hard') { this.bumps++; this.phase = 'gate'; }
      if (this.bumps > 3) { this.stuck = this.status = `Clamping stopped: struck ${this.name} ${this.bumps} times`; this.letGo(); return false; }
    }
    if (this.phase === 'latched') this.letGo();
    return this.phase === 'latched';
  }

  letGo(): void {
    const c = this.ship.controls;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    c.torque.x = c.torque.y = c.torque.z = 0;
  }

  private decide(): void {
    const ship = this.ship, her = this.pose(ship.t);
    const f = clampFace(ship, this.mount);
    const { at, n, vel: spotVel } = spotAt(this.pose, this.spot, ship.t);
    // Turn: her clamp's axis straight into the skin (along -n).
    const want = qrotate([-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]], vec3(-n.x, -n.y, -n.z), vec3());
    // Errors from her clamp's axis (her +x, her port's, for every class) to where it should point.
    const angle = (Math.acos(clamp(want.x, -1, 1)) * 180) / Math.PI;
    const pitch = (Math.atan2(-want.z, want.x) * 180) / Math.PI, yaw = (Math.atan2(want.y, want.x) * 180) / Math.PI;
    turnToward(ship, angle, pitch, yaw);

    const rel = sub(f.tip, at);
    const along = dot(rel, n);
    const lat = vec3(rel.x - along * n.x, rel.y - along * n.y, rel.z - along * n.z);
    const off = len(lat);
    const relVel = sub(f.vel, spotVel);
    const range = len(rel);
    const vWant = vec3();
    const square = angle;
    if (this.phase === 'final' && (off > 3 || along < -1)) this.phase = 'gate';
    if (this.phase !== 'final') {
      // In front of the spot (outside her hull's reach): straight for the gate; else round her first, at a safe distance.
      const centre = sub(f.tip, her.r);
      const R0 = this.length / 2 + 80;
      let goal: Vec3;
      const inFront = along > 0.4 * GATE || (along > 0 && off < GATE);
      if (!inFront) {
        this.phase = 'round';
        const u = vec3(centre.x / (len(centre) || 1), centre.y / (len(centre) || 1), centre.z / (len(centre) || 1));
        const c = clamp(dot(u, n), -1, 1);
        let w = vec3(n.x - c * u.x, n.y - c * u.y, n.z - c * u.z);
        if (len(w) < 1e-6) w = Math.abs(u.x) < 0.9 ? vec3(1 - u.x * u.x, -u.x * u.y, -u.x * u.z) : vec3(-u.y * u.x, 1 - u.y * u.y, -u.y * u.z);
        const wl = len(w);
        const step = Math.min(Math.acos(c), Math.PI / 3);
        const g = vec3(u.x * Math.cos(step) + (w.x / wl) * Math.sin(step), u.y * Math.cos(step) + (w.y / wl) * Math.sin(step), u.z * Math.cos(step) + (w.z / wl) * Math.sin(step));
        goal = vec3(her.r.x + g.x * R0, her.r.y + g.y * R0, her.r.z + g.z * R0);
      } else {
        this.phase = 'gate';
        goal = vec3(at.x + n.x * GATE, at.y + n.y * GATE, at.z + n.z * GATE);
      }
      const d = sub(goal, f.tip), dl = len(d);
      const speed = len(relVel);
      if (this.phase === 'gate' && dl < 1.5 && speed < 0.08 && square < 2) this.phase = 'final';
      const v = Math.min(clamp(0.02 * range, 0.5, 25), Math.sqrt(0.7 * ship.rcsAccel * dl), 0.15 * dl + 0.3);
      if (dl > 1e-6) { vWant.x = (d.x / dl) * v; vWant.y = (d.y / dl) * v; vWant.z = (d.z / dl) * v; }
      this.status = `${this.rule === 'dock' ? 'Docking with' : 'Clamping onto'} ${this.name}: ${this.phase === 'round' ? 'round to the spot\'s side' : 'to the gate'}, ${range < 1000 ? `${range.toFixed(0)} m` : `${(range / 1e3).toFixed(1)} km`}`;
    }
    if (this.phase === 'final') {
      const k = Math.min(0.3, 0.3 / Math.max(off, 1e-6));
      vWant.x = -lat.x * k; vWant.y = -lat.y * k; vWant.z = -lat.z * k;
      const dock = this.rule === 'dock';
      const steady = square < (dock ? CAPTURE.angle / 3 : CLAMP_ON.angle / 3) && off < Math.max(dock ? 0.2 : 0.3, 0.02 * along);
      const closing = steady ? clamp(0.05 * along, 0.15, dock ? 0.3 : 0.4) : 0;
      vWant.x -= n.x * closing; vWant.y -= n.y * closing; vWant.z -= n.z * closing;
      this.status = `${this.rule === 'dock' ? 'Docking with' : 'Clamping onto'} ${this.name}: final approach, ${Math.max(0, along).toFixed(1)} m`;
    }
    thrustToward(ship, vec3(vWant.x - relVel.x, vWant.y - relVel.y, vWant.z - relVel.z));
  }
}
