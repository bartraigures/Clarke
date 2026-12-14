// The cradle docking autopilot: a pinnace (or a lighter) back onto a slot of
// her host's cradles (sim/cradles.ts: the Packet's, a barque's), flown on the same thrusters, at the same strength, as
// a pilot at the keys, the way the station docking autopilot (dockpilot.ts)
// flies into a station's port:
//
//   1. turn her crown (her port) to face straight up the cradle's axis;
//   2. fly to a point on that axis, a little way out from the cradle, by a
//      path clear of the host's hull and, if the host is docked, of the
//      station's structure (the habitat rings taken as solid discs, since
//      they turn);
//   3. creep up the axis, holding the line, until the latches take, under the
//      docking capture rules (sim/docking.ts CAPTURE).
//
// The cradle moves: the host may be coasting on her rails, holding station or
// docked at a station; it is measured afresh at every decision.
import { autoDockRefusal } from './damage';
import { vec3, stateAt, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import { CAPTURE, portOf, type Approach } from './docking';
import { DOCK_TICK, GATE, thrustToward, turnToward } from './dockpilot';
import { alongRings, collide, layout, stationClearance, toStation } from './collision';
import { isCarrier } from './carrier';
import { isVisitor } from './rama';
import { CRADLE, packetShape, type CradleSlot, type HostShape } from './cradles';
import type { Ship } from './ship';
import type { Body } from './system';

export type CradlePhase = 'transit' | 'final' | 'docked';

/** What the port's position and motion are against the cradle's. */
export interface CradleFix {
  /** Her port from the cradle, system axes, m. */
  rel: Vec3;
  /** Her port's velocity against the cradle's (both ships' turning included), m/s. */
  relVel: Vec3;
  /** The cradle's axis (out of it), system axes. */
  n: Vec3;
  /** Distance still to go along the axis, m, and off it. */
  along: number;
  off: number;
  range: number;
  /** Between her port's axis and straight into the cradle, and the same as her own pitch and yaw errors, degrees. */
  angle: number;
  pitch: number;
  yaw: number;
}

const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const crossV = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const inv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Measure her port against the host's cradle. Both ships at the same time, the same parent. */
export function cradleFix(pin: Ship, host: Ship, slot: CradleSlot = CRADLE): CradleFix {
  const P = portOf(pin);
  const p = qrotate(pin.q, P.pos, vec3()), pa = qrotate(pin.q, P.axis, vec3());
  const pv = qrotate(pin.q, crossV(pin.w, P.pos), vec3());
  const c = qrotate(host.q, slot.pos, vec3()), n = qrotate(host.q, slot.axis, vec3());
  const cv = qrotate(host.q, crossV(host.w, slot.pos), vec3());
  const rel = vec3(pin.r.x + p.x - host.r.x - c.x, pin.r.y + p.y - host.r.y - c.y, pin.r.z + p.z - host.r.z - c.z);
  const relVel = vec3(pin.v.x + pv.x - host.v.x - cv.x, pin.v.y + pv.y - host.v.y - cv.y, pin.v.z + pv.z - host.v.z - cv.z);
  const along = dot(rel, n);
  const off = len(sub(rel, mul(n, along)));
  const facing = -dot(pa, n);
  // The way her port should point (straight back down the axis), in her own axes.
  const want = qrotate(inv(pin.q), mul(n, -1), vec3());
  return {
    rel, relVel, n, along, off, range: len(rel),
    angle: (Math.acos(clamp(facing, -1, 1)) * 180) / Math.PI,
    pitch: (Math.atan2(-want.z, want.x) * 180) / Math.PI,
    yaw: (Math.atan2(want.y, want.x) * 180) / Math.PI,
  };
}

/**
 * The cradle as an Approach, for the docking display (ui/docking.ts): the
 * target cross and figures a pilot flies by, the cradle in place of a station's
 * port. `named` gives the name shown (the host's stand-in body, sim/rendezvous.ts).
 */
export function cradleApproachView(pin: Ship, host: Ship, named: Body, slot: CradleSlot = CRADLE): Approach {
  const fx = cradleFix(pin, host, slot), n = fx.n;
  const ref = Math.abs(n.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
  const y = crossV(n, ref), ym = len(y);
  y.x /= ym; y.y /= ym; y.z /= ym;
  const x = crossV(y, n);
  const iq = inv(pin.q);
  return {
    station: named, port: { pos: slot.pos, axis: slot.axis, name: slot.name },
    range: fx.range, along: fx.along, offX: dot(fx.rel, x), offY: dot(fx.rel, y),
    closing: -dot(fx.relVel, n), driftX: dot(fx.relVel, x), driftY: dot(fx.relVel, y), speed: len(fx.relVel),
    angle: fx.angle, pitch: fx.pitch, yaw: fx.yaw,
    target: qrotate(iq, mul(fx.rel, -1), vec3()), targetVel: qrotate(iq, mul(fx.relVel, -1), vec3()),
    rel: fx.rel, relVel: sub(pin.v, host.v), frameVel: vec3(), portVel: fx.relVel, turnError: 0, spin: 0,
  };
}

/**
 * Distance from a point (system axes, from a station's centre, m) to its
 * structure, with the habitat rings and their spokes taken as the solid discs
 * they sweep as they turn. Negative inside.
 */
export function sweptClearance(station: Body, p: Vec3): number {
  let d = stationClearance(station, p.x, p.y, p.z, 0);
  if (isCarrier(station) || isVisitor(station)) return d;
  const L = layout(station), a = alongRings(station, toStation(p));
  const rho = Math.hypot(a.y, a.z);
  for (const sign of [1, -1]) {
    d = Math.min(d, Math.max(Math.abs(a.x - sign * L.ringX) - L.ringWide / 2, rho - (L.R + L.ringThick / 2)));
  }
  return d;
}

/** Why the cradle docking autopilot cannot take her in to this host now, or null. */
export function cradleRefusal(pin: Ship, host: Ship, hostName: string): string | null {
  if (pin.docked || pin.landed || pin.habitat) return 'She must be flying free';
  if (pin.crashed) return 'Wrecked';
  const port = autoDockRefusal(pin.parts); // the latches, and thrusters strong enough to fly her in
  if (port) return port;
  if (host.crashed) return `${hostName} is a wreck`;
  if (host.landed || host.habLanded) return `${hostName} is on the ground: her cradles are for spaceflight`;
  if (pin.parent !== host.parent) return `${hostName} is not in the same orbit`;
  const st = host.docked?.station;
  if (st && isVisitor(st)) return `${hostName} is docked at ${st.def.name}, which turns: undock her first`;
  return null;
}

/** Keep-out margin from a station, m (the host's hull's are her shape's own: sim/cradles.ts). */
const STATION_MARGIN = 60;
/** The farthest out along the cradle's axis the approach starts, m. */
const AXIS_MAX = 2000;

export class CradlePilot {
  phase: CradlePhase = 'transit';
  status = '';
  /** Hard contacts so far (the cradle, or a station); each one sends her back out to try again. */
  bumps = 0;
  /** Why she gave up (damage on the way in: her port or thrusters, sim/damage.ts autoDockRefusal), or null while flying. */
  stuck: string | null = null;
  /** Waypoints still to pass on the way to the axis, from the cradle, system axes. */
  route: Vec3[] = [];
  /** How far out along the axis the way in is clear, m. */
  private axisClear = AXIS_MAX;
  private ticks = 0;
  /** The host's keep-out shape (sim/cradles.ts). */
  readonly shape: HostShape;

  /**
   * `ship` is the flown pinnace, `host` the ship with the cradle (not flown),
   * `contact` latches or bounces her at the cradle (Fleet.cradleContact: on
   * latching it flies the host instead, so the pilot stops at once). `slot`
   * is the cradle slot to dock on (`index` of the host's), `shape` the host's
   * keep-out shape (default: the Packet's capsule).
   */
  constructor(
    readonly ship: Ship,
    readonly host: Ship,
    readonly hostName: string,
    private readonly contact: () => 'recovered' | 'bumped' | null,
    readonly slot: CradleSlot = CRADLE,
    readonly index = 0,
    shape?: HostShape,
  ) {
    this.shape = shape ?? packetShape(Math.max(Math.abs(host.noseTip), 58));
    const no = cradleRefusal(ship, host, hostName);
    if (no) throw new Error(no);
    host.advance(ship.t);
    this.axisClear = this.clearAlongAxis();
    if (this.axisClear < GATE) throw new Error(`${hostName}'s cradle faces into ${host.docked?.station.def.name ?? 'something'}: undock her first`);
    ship.setFree(true);
    ship.controls.hold = true;
    ship.controls.fine = false;
  }

  /** The station the host is docked at, whose structure the way in must clear. */
  get station(): Body | null {
    return this.host.docked?.station ?? null;
  }

  /** Fly her up to time t, deciding afresh every DOCK_TICK. Returns true once latched (the host is then the one flown). */
  flyTo(t: number): boolean {
    const ship = this.ship;
    while (ship.t < t && this.phase !== 'docked' && !ship.crashed) {
      this.host.advance(ship.t);
      // Damage on the way in: brake to rest against the cradle, then hand her back saying why.
      const no = autoDockRefusal(ship.parts) ?? ship.thrustRefusal();
      if (no) {
        const v = cradleFix(ship, this.host, this.slot).relVel;
        const c = ship.controls;
        c.torque.x = c.torque.y = c.torque.z = 0;
        if (Math.hypot(v.x, v.y, v.z) < 0.05 || ship.thrustRefusal()) {
          this.stuck = this.status = `Docking stopped: ${no}`;
          this.letGo();
          return false;
        }
        this.status = `Docking on ${this.hostName}'s cradle: thrusters or port failing, braking to a stop`;
        thrustToward(ship, vec3(-v.x, -v.y, -v.z));
        ship.advance(Math.min(t, ship.t + DOCK_TICK));
        continue;
      }
      this.decide();
      ship.advance(Math.min(t, ship.t + DOCK_TICK));
      this.host.advance(ship.t);
      const st = this.station;
      if (st && collide(ship, st)) {
        this.bumps++;
        this.phase = 'transit';
        this.route = [];
      }
      const hit = this.contact();
      if (hit === 'recovered') {
        this.phase = 'docked';
        this.status = `Latched onto ${this.hostName}'s cradle`;
        return true;
      }
      if (hit === 'bumped') {
        this.bumps++;
        this.phase = 'transit';
      }
    }
    if (ship.crashed) this.letGo();
    return false;
  }

  /** Hand the controls back, thrusters off. */
  letGo(): void {
    const c = this.ship.controls;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    c.torque.x = c.torque.y = c.torque.z = 0;
  }

  // ------------------------------------------------------------ the way in

  /** The host's attitude undone, the cradle from her centre, and the station's centre from the cradle: fixed for one decision. */
  private frame(): { inv: Quat; c: Vec3; st: Vec3 | null } {
    const h = this.host, c = qrotate(h.q, this.slot.pos, vec3()), station = this.station;
    let st: Vec3 | null = null;
    if (station) {
      const s = vec3();
      stateAt(station.def.elements!, station.orbitMu, h.t, s);
      st = vec3(h.r.x + c.x - s.x, h.r.y + c.y - s.y, h.r.z + c.z - s.z);
    }
    return { inv: inv(h.q), c, st };
  }

  /** How clear a point (from the cradle, system axes) is: >0 clear of the host's hull and any station by the margins. */
  clearance(p: Vec3, f = this.frame()): number {
    // The host's own keep-out shape, in her axes (sim/cradles.ts).
    const hp = qrotate(f.inv, add(p, f.c), vec3());
    let d = this.shape(hp, this.index);
    const station = this.station;
    if (station && f.st) d = Math.min(d, sweptClearance(station, add(p, f.st)) - STATION_MARGIN);
    return d;
  }

  /** True if the straight line from a to b (from the cradle) keeps clear. */
  segmentClear(a: Vec3, b: Vec3, f = this.frame()): boolean {
    const d = len(sub(b, a));
    const n = Math.max(1, Math.ceil(d / 12));
    for (let k = 0; k <= n; k++) if (this.clearance(add(a, mul(sub(b, a), k / n)), f) <= 0) return false;
    return true;
  }

  /** How far out along the cradle's axis the line is clear, from the gate out, m (less than GATE: not at all). */
  private clearAlongAxis(): number {
    const f = this.frame(), n = qrotate(this.host.q, this.slot.axis, vec3());
    let h = GATE;
    if (this.clearance(mul(n, h), f) <= 0) return 0;
    while (h < AXIS_MAX && this.clearance(mul(n, h + 10), f) > 0) h += 10;
    return h;
  }

  /**
   * Waypoints from `from` to `to` (from the cradle) clear of everything: none
   * if the straight line is; else one, or two, chosen from points round both
   * ends, the shortest way.
   */
  findRoute(from: Vec3, to: Vec3): Vec3[] {
    const f = this.frame();
    if (this.segmentClear(from, to, f)) return [];
    const dirs: Vec3[] = [];
    const n = qrotate(this.host.q, this.slot.axis, vec3());
    const hx = qrotate(this.host.q, vec3(1, 0, 0), vec3()), hy = qrotate(this.host.q, vec3(0, 1, 0), vec3());
    for (const d of [vec3(1, 0, 0), vec3(0, 1, 0), vec3(0, 0, 1), n, hx, hy]) dirs.push(d, mul(d, -1));
    const cands: Vec3[] = [];
    for (const base of [to, from]) {
      for (const d of dirs) for (const k of [150, 400, 1000, 2500]) {
        const p = add(base, mul(d, k));
        if (this.clearance(p, f) > 0) cands.push(p);
      }
    }
    // Out along the axis too, where the final approach starts.
    for (const k of [this.axisClear, Math.min(this.axisClear, 400)]) cands.push(mul(n, k));
    const fromOk = cands.map((c) => this.segmentClear(from, c, f));
    const toOk = cands.map((c) => this.segmentClear(c, to, f));
    let best: Vec3[] | null = null, bestLen = Infinity;
    cands.forEach((c, i) => {
      if (!fromOk[i] || !toOk[i]) return;
      const L = len(sub(c, from)) + len(sub(to, c));
      if (L < bestLen) { bestLen = L; best = [c]; }
    });
    if (best) return best;
    // Two waypoints: the pairs shortest first, until one is clear between them.
    const pairs: [number, number, number][] = [];
    cands.forEach((a, i) => {
      if (!fromOk[i]) return;
      cands.forEach((b, j) => {
        if (i !== j && toOk[j]) pairs.push([i, j, len(sub(a, from)) + len(sub(b, a)) + len(sub(to, b))]);
      });
    });
    pairs.sort((a, b) => a[2] - b[2]);
    for (const [i, j] of pairs) if (this.segmentClear(cands[i], cands[j], f)) return [cands[i], cands[j]];
    // Boxed in: straight away from the host first, and think again from there.
    return [len(from) > 1 ? mul(from, 1 + 1500 / len(from)) : mul(n, 1500)];
  }

  private decide(): void {
    const ship = this.ship;
    const fx = cradleFix(ship, this.host, this.slot);
    turnToward(ship, fx.angle, fx.pitch, fx.yaw);
    const n = fx.n, along = fx.along, off = fx.off;
    const lat = sub(fx.rel, mul(n, along));
    let want = vec3();
    const name = this.hostName;
    const check = this.ticks++ % 8 === 0; // the way ahead looked over every two seconds

    if (this.phase === 'final' && (off > 3 || along < -0.5)) this.phase = 'transit'; // lost the line: go round again
    if (this.phase === 'transit') {
      // The point on the axis to come in from: as far out as she is off it (a cone onto the gate), within the clear stretch.
      const h = clamp(off, GATE, this.axisClear);
      const cone = mul(n, h);
      while (this.route.length && len(sub(this.route[0], fx.rel)) < 20) this.route.shift();
      // (Already inside a keep-out margin, as just after a bump at the cradle: straight out to the axis.)
      if (check && this.clearance(fx.rel) > 0) {
        const next = this.route[0] ?? cone;
        if (!this.segmentClear(fx.rel, next)) this.route = this.findRoute(fx.rel, cone);
      }
      const goal = this.route[0] ?? cone;
      const atGate = !this.route.length && off <= GATE && along <= GATE + 5;
      // (She slows for each waypoint: turning a corner at speed would carry her wide of it.)
      const g = sub(goal, fx.rel), d = len(g);
      const speed = len(fx.relVel);
      if (atGate && d < 1.5 && speed < 0.08 && fx.angle < 2) this.phase = 'final';
      const limit = clamp(0.02 * fx.range, 0.5, 25);
      const v = Math.min(limit, Math.sqrt(0.7 * ship.rcsAccel * d), 0.15 * d + 0.3 * (atGate ? 0 : 1));
      if (d > 1e-6) want = mul(g, v / d);
      const far = fx.range < 1000 ? `${fx.range.toFixed(0)} m` : `${(fx.range / 1e3).toFixed(1)} km`;
      this.status = fx.range > 150
        ? `Docking on ${name}'s cradle: closing${this.route.length ? ', round her' + (this.station ? ` and ${this.station.def.name}` : '') : ''}, ${far} out`
        : `Docking on ${name}'s cradle: lining up`;
    }
    if (this.phase === 'final') {
      // Hold the line firmly; come in only while straight and centred.
      const k = Math.min(0.3, 0.3 / Math.max(off, 1e-6));
      want = mul(lat, -k);
      const steady = fx.angle < CAPTURE.angle / 2 && off < Math.max(0.25, 0.02 * along);
      const closing = steady ? clamp(0.05 * along, 0.15, 0.8) : 0;
      want = sub(want, mul(n, closing));
      this.status = `Docking on ${name}'s cradle: final approach, ${Math.max(0, along).toFixed(1)} m`;
    }
    thrustToward(ship, sub(want, fx.relVel));
  }
}
