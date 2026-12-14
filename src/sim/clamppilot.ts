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

/** Something to keep clear of on the way (a station, another ship): its centre now (parent frame), its reach, its name. */
export interface Obstacle { pos: Vec3; r: number; name: string }

export interface PilotOpts {
  /** The flying ship's length, m (her whole body is kept clear of the other ship until she is in front of the spot). */
  myLength: number;
  /** What else to keep clear of at t. */
  avoid?: (t: number) => Obstacle[];
}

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
  constructor(readonly ship: Ship, readonly name: string, readonly length: number, readonly pose: PoseFn, readonly mount: ClampMount, readonly spot: ClampSpot, readonly rule: 'clamp' | 'dock' = 'clamp', readonly o: PilotOpts = { myLength: 100 }) {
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
      // Her centre is steered, not her clamp: her whole length (myHalf either way of her centre) must stay clear of the
      // other ship's hull (within herHalf of hers) until she is in front of the spot, where her body trails away from it.
      const myHalf = this.o.myLength / 2;
      const herHalf = this.length / 2;
      const R = herHalf + myHalf + 60; // the sphere she goes round on
      const cm = sub(ship.r, her.r), dm = len(cm);
      const cs = sub(ship.r, at), ds = len(cs), ahead = dot(cs, n);
      // The gate for her centre: her clamp's tip on the gate, her centre where it is from her tip now (she is square by then).
      const gateC = vec3(at.x + n.x * GATE - (f.tip.x - ship.r.x), at.y + n.y * GATE - (f.tip.y - ship.r.y), at.z + n.z * GATE - (f.tip.z - ship.r.z));
      const inFront = ahead > myHalf + 10 && ahead > Math.cos((30 * Math.PI) / 180) * ds;
      let goal: Vec3;
      if (inFront) {
        this.phase = 'gate';
        goal = gateC;
      } else {
        this.phase = 'round';
        const u = dm > 1e-6 ? vec3(cm.x / dm, cm.y / dm, cm.z / dm) : vec3(n.x, n.y, n.z);
        if (dm < R - 5) goal = vec3(her.r.x + u.x * R, her.r.y + u.y * R, her.r.z + u.z * R); // too close: straight out first
        else {
          // Round on the sphere, at most 40 deg a step, towards the gate's side.
          const gm = sub(gateC, her.r), gl = len(gm) || 1;
          const m = vec3(gm.x / gl, gm.y / gl, gm.z / gl);
          const c = clamp(dot(u, m), -1, 1);
          let w = vec3(m.x - c * u.x, m.y - c * u.y, m.z - c * u.z);
          if (len(w) < 1e-6) w = Math.abs(u.x) < 0.9 ? vec3(1 - u.x * u.x, -u.x * u.y, -u.x * u.z) : vec3(-u.y * u.x, 1 - u.y * u.y, -u.y * u.z);
          const wl = len(w), step = Math.min(Math.acos(c), (40 * Math.PI) / 180);
          const g = vec3(u.x * Math.cos(step) + (w.x / wl) * Math.sin(step), u.y * Math.cos(step) + (w.y / wl) * Math.sin(step), u.z * Math.cos(step) + (w.z / wl) * Math.sin(step));
          const Rg = Math.max(R, Math.min(dm, R + 200)); // close in to the sphere as she goes round
          goal = vec3(her.r.x + g.x * Rg, her.r.y + g.y * Rg, her.r.z + g.z * Rg);
        }
      }
      // Anything else in the way (stations, other ships): round it, wide.
      let slow = Infinity, around: string | null = null;
      for (const o of this.o.avoid?.(ship.t) ?? []) {
        // Wide of it, but never so wide that the spot itself (her, moored close to a station) is out of bounds.
        const herOff = len(sub(her.r, o.pos)) - herHalf - myHalf - 20;
        const keep = Math.max(o.r + myHalf + 20, Math.min(o.r + myHalf + 150, herOff));
        const seg = sub(goal, ship.r), sl = len(seg) || 1;
        const k = clamp(dot(sub(o.pos, ship.r), seg) / (sl * sl), 0, 1);
        const near = vec3(ship.r.x + seg.x * k - o.pos.x, ship.r.y + seg.y * k - o.pos.y, ship.r.z + seg.z * k - o.pos.z);
        const nd = len(near);
        slow = Math.min(slow, len(sub(ship.r, o.pos)) - o.r - myHalf);
        if (nd >= keep) continue;
        let p = nd > 1e-6 ? vec3(near.x / nd, near.y / nd, near.z / nd) : vec3(-seg.y / sl, seg.x / sl, 0);
        if (len(p) < 1e-6) p = vec3(0, 0, 1);
        goal = vec3(o.pos.x + p.x * (keep + 100), o.pos.y + p.y * (keep + 100), o.pos.z + p.z * (keep + 100));
        around = o.name;
      }
      const d = sub(goal, ship.r), dl = len(d);
      const speed = len(relVel);
      if (this.phase === 'gate' && len(sub(f.tip, vec3(at.x + n.x * GATE, at.y + n.y * GATE, at.z + n.z * GATE))) < 1.5 && speed < 0.08 && square < 2) this.phase = 'final';
      // Fast far out; never faster than the thrusters can stop from; slow near her hull or anything else.
      const clearHer = Math.max(0, dm - herHalf - myHalf);
      const v = Math.min(clamp(0.02 * range, 0.5, 25), Math.sqrt(0.7 * ship.rcsAccel * dl), 0.15 * dl + 0.3, 0.5 + 0.05 * clearHer, 1 + 0.02 * Math.max(0, slow));
      if (dl > 1e-6) { vWant.x = (d.x / dl) * v; vWant.y = (d.y / dl) * v; vWant.z = (d.z / dl) * v; }
      this.status = `${this.rule === 'dock' ? 'Docking with' : 'Clamping onto'} ${this.name}: ${around ? `round ${around}` : this.phase === 'round' ? 'round to the spot\'s side' : 'to the gate'}, ${range < 1000 ? `${range.toFixed(0)} m` : `${(range / 1e3).toFixed(1)} km`}`;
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
