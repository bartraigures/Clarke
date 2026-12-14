// The boarding clamp's autopilot (docs/privateer.md stage P3): brings her
// clamp (her docking collar's face, her class's port) square onto a spot on
// a ship that has struck or lies disabled (sim/boarding.ts: her port's face,
// or the nearest spot on her hull), under the clamp's capture rule
// (judgeClampOn), the same rule a hand approach is judged by. The other ship
// holds still (a struck or disabled ship holds her attitude), so this is the
// station docking pilot's final approach, simpler: round her to the spot's
// side if need be, to a gate GATE m out along the spot's normal, then in at
// a crawl. Thrusters only, fixed ticks of DOCK_TICK (as dockpilot.ts).
// Stations round her parent are kept clear of by their real shape (turning
// parts swept): starting close by one (just undocked) she backs straight out
// first, without turning till her ends cannot swing into it, to the margin
// (sim/nearhop.ts STATION_MARGIN, less if the other ship lies closer in), then
// goes round it by waypoints beside it when the straight way is not clear.
import { vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import type { Ship } from './ship';
import { DOCK_TICK, GATE, thrustToward, turnToward } from './dockpilot';
import { CLAMP_ON, capsuleOf, hullSpot, judgeClampOn, judgeShipDock, measureClamp, portSpot, type ClampContact, type ClampSpot } from './boarding';
import { CAPTURE } from './docking';
import { layout, stationClearance } from './collision';
import { isCarrier } from './carrier';
import { stationReach } from './porttrack';
import { STATION_MARGIN, stationState, stationsRound } from './nearhop';
import { isVisitor, RAMA_REACH } from './rama';
import type { Body } from './system';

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

export type ClampPhase = 'out' | 'round' | 'gate' | 'final' | 'latched';

// ---------- keeping clear of stations ----------
// Stations are met by their real shape (sim/collision.ts stationClearance), not a sphere: a ship just undocked sits
// within a few metres of the hub, inside any sphere round it. Their turning rings and spokes are taken as swept (the
// least clearance over a third of a turn: three spokes a ring), so a leg is clear whenever she flies it.

/** A station's reach from its centre, m. */
const reachOf = (st: Body) => (isVisitor(st) ? RAMA_REACH : stationReach(st));
/**
 * Clearance from a station's structure with its turning parts swept round (a point from its centre, system axes), m:
 * the spokes taken as solid discs, so a leg found clear is clear whenever she flies it (sim/collision.ts
 * stationClearance, the same shapes). Carriers do not turn; a visitor is taken as it is at t.
 */
export function sweptClearance(st: Body, pt: Vec3, t: number): number {
  const far = len(pt) - reachOf(st);
  if (far > 2 * STATION_MARGIN + 500) return far; // (a lower bound: enough for any margin out there)
  if (isVisitor(st) || isCarrier(st)) return stationClearance(st, pt.x, pt.y, pt.z, t);
  const x = pt.z, y = pt.y, z = -pt.x; // into the station's own axes
  const L = layout(st);
  let d: number, u: number, p: number, q: number;
  if (L.design === 'drum') {
    d = Math.max(Math.hypot(x, y) - 0.98 * L.coreR, Math.abs(z) - L.coreHalf);
    d = Math.min(d, Math.max(Math.hypot(y, z) - L.axleR, Math.abs(x) - (L.ringX + L.ringWide / 2)));
    u = x; p = y; q = z;
  } else {
    d = Math.max(Math.abs(x) - L.spineWide, Math.abs(y) - L.spineWide, Math.abs(z) - L.spineHalf);
    d = Math.min(d, Math.max(Math.hypot(x, y) - L.hubR, Math.abs(z) - (L.ringX + L.ringWide / 2 + 0.03 * L.R)));
    u = z; p = x; q = y;
  }
  const rho = Math.hypot(p, q);
  for (const sign of [1, -1]) {
    const du = Math.abs(u - sign * L.ringX);
    const band = Math.max(Math.abs(rho - L.R) - L.ringThick / 2, du - L.ringWide / 2);
    const spokes = Math.max(rho - L.R, du - L.spoke);
    d = Math.min(d, band, spokes);
  }
  return d;
}
/**
 * A straight leg a-b (from the station's centre) is clear: never within `need` of its structure, and, from a start
 * closer than that (just undocked), never closer than it has been (the rule of sim/nearhop.ts ClearWalk); towards an
 * end closer in than `need`, never closer than that end and half the way still to go (in at up to 60 deg).
 */
export function legClear(st: Body, a: Vec3, b: Vec3, t: number, need: number): boolean {
  const d = sub(b, a), l = len(d);
  let best = sweptClearance(st, a, t) - 1;
  // Nor, coming up to an end that lies closer in (her, struck on her way to a port), closer than that end.
  const end = sweptClearance(st, b, t) - 5;
  for (let s = 0; ; ) {
    const f = l > 0 ? s / l : 0;
    const c = sweptClearance(st, vec3(a.x + d.x * f, a.y + d.y * f, a.z + d.z * f), t);
    const need2 = Math.min(need, Math.max(best, end + 0.5 * (l - s)));
    if (c < need2) return false;
    best = Math.max(best, c);
    if (s >= l) return true;
    s = Math.min(l, s + Math.max(10, c - need2 + 10));
  }
}
/** Directions round a station for waypoints: its axes, their diagonals and its corners. */
const AROUND: Vec3[] = (() => {
  const out: Vec3[] = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    if (!x && !y && !z) continue;
    const l = Math.hypot(x, y, z);
    out.push(vec3(x / l, y / l, z / l));
  }
  return out;
})();
/**
 * The way from a to b round station st (both from its centre): null if the straight leg is clear, else a waypoint (or
 * two) beside it, the shortest such; undefined if none is found.
 */
export function routeRound(st: Body, a: Vec3, b: Vec3, t: number, need: number, keepOut: number): Vec3[] | null | undefined {
  if (legClear(st, a, b, t, need)) return null;
  // Far enough out that the chord between neighbouring directions (up to 55 deg apart) stays outside.
  const Rw = (reachOf(st) + keepOut + 100) / Math.cos((30 * Math.PI) / 180);
  const W = AROUND.map((d) => vec3(d.x * Rw, d.y * Rw, d.z * Rw));
  const fromA = W.map((w) => legClear(st, a, w, t, need));
  const toB = W.map((w) => legClear(st, w, b, t, need));
  let best: Vec3[] | undefined, bl = Infinity;
  W.forEach((w, i) => {
    if (!fromA[i] || !toB[i]) return;
    const l = len(sub(w, a)) + len(sub(b, w));
    if (l < bl) { bl = l; best = [w]; }
  });
  if (best) return best;
  W.forEach((w1, i) => {
    if (!fromA[i]) return;
    W.forEach((w2, j) => {
      if (!toB[j] || i === j) return;
      const l = len(sub(w1, a)) + len(sub(w2, w1)) + len(sub(b, w2));
      if (l < bl && legClear(st, w1, w2, t, need)) { bl = l; best = [w1, w2]; }
    });
  });
  return best;
}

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
  /** Clear of the stations she started by (once clear, legs keep the margin). */
  private cleared = false;
  /** The way round a station: waypoints from its centre, when planned. */
  private route: { st: Body; via: Vec3[]; t: number } | null = null;

  /**
   * `rule`: 'clamp' (the boarding clamp's capture rule) or 'dock' (port to
   * port, the docking latches' rule: sim/boarding.ts judgeShipDock); her
   * `mount` is then her own port.
   */
  constructor(readonly ship: Ship, readonly name: string, readonly length: number, readonly pose: PoseFn, readonly mount: ClampMount, readonly spot: ClampSpot, readonly rule: 'clamp' | 'dock' = 'clamp', readonly o: PilotOpts = { myLength: 100 }) {
    ship.setFree(true);
    ship.controls.hold = true;
    this.status = `${rule === 'dock' ? 'Docking with' : 'Clamping onto'} ${name}: under way`;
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
    let mayTurn = true;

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
      // Stations round her parent: by their real shape. Back out first if she starts close by one (just undocked: along
      // her port's axis, the way the structure falls away fastest), then round it by waypoints beside it if the straight
      // way is not clear by the margin.
      let slow = Infinity, around: string | null = null, out: Body | null = null;
      const myReach = this.myReach;
      const near: { st: Body; S: Vec3; need: number; c: number }[] = [];
      for (const st of stationsRound(ship.parent)) {
        const S = stationState(st, ship.t).r;
        const rel = sub(ship.r, S);
        if (len(rel) > reachOf(st) + 30e3) continue;
        const c = sweptClearance(st, rel, ship.t);
        // The margin: STATION_MARGIN, less if she (struck close in) or the gate (where her centre will be, square to the
        // spot) lies nearer than that.
        const herC = sweptClearance(st, sub(her.r, S), ship.t) - herHalf;
        const k = GATE + len(this.mount.pos);
        const gateC0 = sweptClearance(st, vec3(at.x + n.x * k - S.x, at.y + n.y * k - S.y, at.z + n.z * k - S.z), ship.t);
        const m = clamp(Math.min(herC, gateC0) - myReach - 40, 30, STATION_MARGIN);
        near.push({ st, S, need: myReach + m, c });
        // Going round her on the station's side: on the inner sphere, not out into the structure.
        if (this.phase === 'round' && sweptClearance(st, sub(goal, S), ship.t) < myReach + m) {
          const gh = sub(goal, her.r), gl = len(gh) || 1;
          goal = vec3(her.r.x + (gh.x / gl) * R, her.r.y + (gh.y / gl) * R, her.r.z + (gh.z / gl) * R);
        }
        slow = Math.min(slow, c - myReach);
        if (c < myReach + 30) mayTurn = false;
        // Out first if she starts within the margin, or has drifted well inside it since (then out again to it).
        if (this.cleared && c < myReach + m - 40) this.cleared = false;
        if (!this.cleared && c < myReach + m) out = st;
      }
      if (!out) this.cleared = true;
      if (out) {
        // Straight out: up the gradient of its clearance (at her port, its axis).
        // Leaning outwards from its centre too, so that between two parts (two rings' rims) she does not hunt to and fro.
        const e = 2, n0 = near.find((x) => x.st === out)!, r0 = sub(ship.r, n0.S), t0 = ship.t;
        const cl = (dx: number, dy: number, dz: number) => sweptClearance(out!, vec3(r0.x + dx, r0.y + dy, r0.z + dz), t0);
        let g = vec3(cl(e, 0, 0) - cl(-e, 0, 0), cl(0, e, 0) - cl(0, -e, 0), cl(0, 0, e) - cl(0, 0, -e));
        const gl0 = len(g) || 1, rl = len(r0) || 1;
        g = vec3(g.x / gl0, g.y / gl0, g.z / gl0);
        const lean = vec3(g.x + (0.5 * r0.x) / rl, g.y + (0.5 * r0.y) / rl, g.z + (0.5 * r0.z) / rl);
        if (dot(lean, g) > 0.5 * len(lean)) g = lean;
        const gl = len(g) || 1;
        goal = vec3(ship.r.x + (g.x / gl) * 200, ship.r.y + (g.y / gl) * 200, ship.r.z + (g.z / gl) * 200);
        this.phase = 'out';
        this.route = null;
      } else {
        for (const x of near) {
          const rel = sub(ship.r, x.S), gRel = sub(goal, x.S);
          // The way is planned every 10 s (an empty list: straight there), and again past each waypoint.
          let r = this.route?.st === x.st ? this.route : null;
          if (r && r.via.length && len(sub(rel, r.via[0])) < 80) { r.via.shift(); if (!r.via.length) r = null; }
          if (!r || ship.t - r.t > 10) {
            // Tighter margins if none is found at the full one (down to 30 m of her hull's reach).
            let via: Vec3[] | null | undefined;
            for (const need of [x.need, (x.need + myReach + 30) / 2, myReach + 30]) {
              via = routeRound(x.st, rel, gRel, ship.t, need, need - myReach);
              if (via !== undefined) break;
            }
            // None found (it should not happen): straight out from it, and look again from there.
            const u = len(rel) || 1, far = reachOf(x.st) + 1500;
            r = this.route = { st: x.st, via: via === undefined ? [vec3((rel.x / u) * far, (rel.y / u) * far, (rel.z / u) * far)] : via ?? [], t: ship.t };
          }
          if (r.via.length) {
            goal = vec3(x.S.x + r.via[0].x, x.S.y + r.via[0].y, x.S.z + r.via[0].z);
            around = x.st.def.name;
            break;
          }
        }
      }
      // Other ships in the way: round them, wide.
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
      this.status = `${this.rule === 'dock' ? 'Docking with' : 'Clamping onto'} ${this.name}: ${this.phase === 'out' && out ? `backing out from ${out.def.name}` : around ? `round ${around}` : this.phase === 'round' ? 'round to the spot\'s side' : 'to the gate'}, ${range < 1000 ? `${range.toFixed(0)} m` : `${(range / 1e3).toFixed(1)} km`}`;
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
    // Turning swings her ends: not while she lies close by a station's structure (just undocked); her attitude held.
    if (mayTurn) turnToward(ship, angle, pitch, yaw); else turnToward(ship, 0, 0, 0);
    thrustToward(ship, vec3(vWant.x - relVel.x, vWant.y - relVel.y, vWant.z - relVel.z));
  }

  /** Her hull's furthest reach from her centre, m. */
  private get myReach(): number {
    const h = this.ship.hullSpheres;
    if (!h?.length) return this.o.myLength / 2;
    let r = 0;
    for (const s of h) r = Math.max(r, len(s.at) + s.r);
    return r;
  }
}
