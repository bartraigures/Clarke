// The near field (docs/npcs.md stage N2): other ships within a few hundred km
// of the player flown as ships, not as dots on timetables. DOM-free.
//
//  - Ports near the player (her world's: the stations round it, its bases and
//    workings, and the station she is docked at) are made active
//    (harbour.ts): every ship there is placed on her port track (porttrack.ts),
//    and given a port, pad or mooring of her own.
//  - Promotion: a ship within PROMOTE of the flown ship or the camera's focus
//    is promoted (at most CAP moving ones, nearest first, and STILL_CAP lying
//    still: docked, moored, standing); she is demoted beyond DEMOTE
//    (hysteresis). Promoted ships moving on a port track keep clear of the
//    player's ship: if her track over the next minute and a half comes within
//    KEEP of the player, she slows to a stop on her thrusters (her track's
//    clock is slowed, within her thruster push) and waits; then carries on,
//    late by the wait. The lateness is dropped once she lies still again (at
//    a port or mooring), or when she is demoted (out of sight, she rejoins
//    her track exactly).
//  - The timetable and the markets never change: arrivals and sailings are
//    the events' times whatever happens here.
//  - Time warp: tracks are worked out, not stepped, so they are right at any
//    warp; above WARP_OFF of game time a frame (about x70,000 at 120 fps)
//    nothing is promoted and ports are placed as in stage N1.
import { vec3, type Vec3 } from './kepler';
import type { Quat } from './quat';
import type { Body } from './system';
import { NPC_CLASSES, type NpcClassId } from './npcclass';
import { homeOf } from './legestimate';
import { pointFrame } from './surface';
import { Harbours, PLAYER, emptyPose, playerAtPort, type Harbour, type NpcPose } from './harbour';
import { portClear, type Lying } from './shiphit';
import { RCS_SHARE, stepAt, stepIndex } from './porttrack';
import type { NpcShip, NpcWhere, Traffic } from './traffic';

export const PROMOTE = 200e3;
export const DEMOTE = 400e3;
export const CAP = 10;
/**
 * How far ahead a pad must be free of NPC ships for the player's landing autopilot to choose it, s: those on
 * their final approach. Ships due later are moved off it by her claim (setPadClaim).
 */
export const PAD_SPAN = 1800;
export const STILL_CAP = 30;
/** The caps in force: lowered under graphics-memory pressure (render/membudget.ts poolCaps, set from main.ts). */
export const nearCaps = { moving: CAP, still: STILL_CAP };
/** Clear of the player's ship while she moves about, beyond half a ship's length, m. */
export const KEEP = 300;
/** Clear of the player's ship while she lies docked or landed (ports are packed closer than KEEP), m. */
export const KEEP_STILL = 60;
/** How far ahead along her track a ship looks for the player at least (further when she needs more room to stop), s. */
export const LOOKAHEAD = 90;
/** Above this much game time a frame, the near field is off, s. */
export const WARP_OFF = 600;

/** How one docking port of a station stands for the player (NearField.portStates). */
export interface PortState {
  state: 'free' | 'taken' | 'reserved' | 'cramped' | 'held';
  /** The NPC ship at it, or due at it. */
  by: string | null;
  /** From when and until when she holds it, s. */
  from: number;
  until: number;
}

/** What the near field knows of the player. */
export interface PlayerNear {
  /** System-frame position and velocity, m and m/s. */
  pos: Vec3;
  vel: Vec3;
  /** The body she orbits or stands on. */
  parent: Body;
  /** Docked: the station's id and the port's index. */
  docked: { station: string; port: number } | null;
  /** Standing on the ground. */
  landed: boolean;
}

/** A promoted ship, as the models want her. */
export interface NearShip {
  ship: NpcShip;
  id: string;
  cls: NpcClassId;
  /** System-frame position (add nothing: frame.pos is in), m; velocity, m/s. */
  pos: Vec3;
  vel: Vec3;
  /** Ship axes (nose +x) to system axes. */
  q: Quat;
  drive: boolean;
  throttle: number;
  /** Thrusters' push, system axes, m/s^2. */
  rcs: Vec3;
  phase: string;
  place: string;
  /** Lying still (docked, moored, standing): cheap, no clock of her own. */
  still: boolean;
  /** Distance from the flown ship, m. */
  range: number;
  /** How late she runs on her port track (waiting for the player), s. */
  lag: number;
}

interface Promo {
  ship: NpcShip;
  /** Her track's own clock runs at rho (0..1) of the game's; lag = t - her clock. */
  lag: number;
  rho: number;
  /** A jump to smooth away (her place was changed while seen), system axes, m; decays. */
  off: Vec3;
  pose: NpcPose;
  near: NearShip;
  seen: number;
}

const SWEEP = 60;

export class NearField {
  readonly harbours: Harbours;
  readonly promoted = new Map<number, Promo>();
  /** Off: nothing promoted, no port tracks (another star system, or a big warp). */
  on = true;
  t = -Infinity;
  private rough: Float64Array;
  private sweep = 0;
  private seeded = false;
  private readonly w: NpcWhere;
  private claimed: { station: string; port: number }[] = [];
  private pilotClaim: { station: string; port: number } | null = null;
  /** The pad the player's landing autopilot is bound for, or stands on (a ground port's spot index). */
  private padClaim: { station: string; port: number } | null = null;
  private avoided: Harbour | null = null;
  private moved = new Set<number>();
  private player: PlayerNear | null = null;

  constructor(readonly traffic: Traffic) {
    this.harbours = new Harbours(traffic);
    this.rough = new Float64Array(3 * traffic.ships.length).fill(NaN);
    this.w = { frame: traffic.ports[0].body, r: vec3(), state: 'port', at: null, from: null, to: null, next: 0, burning: false, voyage: null };
    traffic.tracks = this;
  }

  /** Traffic.where's hook: port tracks, then (for promoted ships, at the live time) her lateness and smoothing. */
  adjust(s: NpcShip, t: number, w: NpcWhere): void {
    if (!this.on) return;
    this.harbours.adjust(s, t, w);
    const p = this.promoted.get(s.idx);
    if (!p || Math.abs(t - this.t) > 2 || (p.lag === 0 && !p.off.x && !p.off.y && !p.off.z)) return;
    // At the live time a promoted ship is where the near field put her.
    const fp = p.pose.frame.pos;
    w.frame = p.pose.frame;
    w.r.x = p.near.pos.x - fp.x; w.r.y = p.near.pos.y - fp.y; w.r.z = p.near.pos.z - fp.z;
  }

  /** Ports to make active: those of the world she is at, and her station's. */
  private wanted(player: PlayerNear): string[] {
    const out: string[] = [];
    for (const p of this.traffic.ports) {
      if (homeOf(p) === player.parent || p.body === player.parent || (player.docked && p.id === player.docked.station)) out.push(p.id);
    }
    return out;
  }

  /** Each frame, after the bodies are placed for t. `dt`: game time since the last frame. */
  update(t: number, dt: number, player: PlayerNear, focus: Vec3 | null): void {
    this.player = player;
    if (!this.on || dt > WARP_OFF) {
      if (this.harbours.active.size) this.harbours.setActive([], t);
      this.promoted.clear();
      this.seeded = false;
      this.t = t;
      return;
    }
    const wasActive = new Set(this.harbours.active);
    this.harbours.setActive(this.wanted(player), t);
    for (const id of this.harbours.active) if (!wasActive.has(id)) this.harbours.harbour(id).onMove = (m) => { for (const st of m) this.moved.add(st.ship.idx); };
    this.t = t;
    this.claims(player, t);

    // Rough places, a slice a frame (all at once at the start).
    const N = this.traffic.ships.length;
    const count = this.seeded ? SWEEP : N;
    this.seeded = true;
    for (let k = 0; k < count; k++) {
      const i = this.sweep;
      this.sweep = (this.sweep + 1) % N;
      this.traffic.where(this.traffic.ships[i], t, this.w);
      const fp = this.w.frame.pos;
      this.rough[3 * i] = fp.x + this.w.r.x; this.rough[3 * i + 1] = fp.y + this.w.r.y; this.rough[3 * i + 2] = fp.z + this.w.r.z;
    }
    const P = player.pos;
    const dist = (x: number, y: number, z: number) => Math.min(
      Math.hypot(x - P.x, y - P.y, z - P.z), focus ? Math.hypot(x - focus.x, y - focus.y, z - focus.z) : Infinity);

    // Who is near: rough pass, then exact places.
    const cand: { s: NpcShip; d: number; still: boolean; pose: NpcPose; abs: Vec3 }[] = [];
    for (let i = 0; i < N; i++) {
      const held = this.promoted.has(i);
      const d0 = dist(this.rough[3 * i], this.rough[3 * i + 1], this.rough[3 * i + 2]);
      if (!(d0 < (held ? DEMOTE : PROMOTE) * 1.5)) { if (held) this.promoted.delete(i); continue; }
      const s = this.traffic.ships[i];
      const pr = this.promoted.get(i);
      if (pr && pr.lag && this.traffic.isStruck(s, t)) pr.lag = 0; // off her timetable: no port track to be late on
      const pose = this.harbours.pose(s, t - (pr?.lag ?? 0), pr?.pose ?? emptyPose(this.w.frame));
      const fp = pose.frame.pos;
      const abs = vec3(fp.x + pose.r.x, fp.y + pose.r.y, fp.z + pose.r.z);
      const d = dist(abs.x, abs.y, abs.z);
      if (d < (held ? DEMOTE : PROMOTE)) cand.push({ s, d, still: pose.still, pose, abs });
      else if (held) this.promoted.delete(i); // demoted: she rejoins her track exactly
    }
    cand.sort((a, b) => a.d - b.d);
    let moving = 0, still = 0;
    const keep = new Set<number>();
    for (const c of cand) {
      if (c.still ? still >= nearCaps.still : moving >= nearCaps.moving) continue;
      if (c.still) still++; else moving++;
      keep.add(c.s.idx);
      let p = this.promoted.get(c.s.idx);
      if (!p) {
        p = { ship: c.s, lag: 0, rho: 1, off: vec3(), pose: c.pose, near: null as unknown as NearShip, seen: t };
        this.promoted.set(c.s.idx, p);
      }
      p.pose = c.pose;
    }
    for (const i of [...this.promoted.keys()]) if (!keep.has(i)) this.promoted.delete(i);

    // Fly the promoted: keep clear of the player, then their poses for the models.
    for (const p of this.promoted.values()) this.fly(p, t, dt, player);
    this.moved.clear();
  }

  /** Her clock against the player's ship, and her pose. */
  private fly(p: Promo, t: number, dt: number, player: PlayerNear): void {
    const s = p.ship, cls = NPC_CLASSES[s.cls];
    const before = p.near ? vec3(p.near.pos.x, p.near.pos.y, p.near.pos.z) : null;
    if (this.traffic.struck.size && this.traffic.isStruck(s, t)) { p.lag = 0; p.rho = 1; }
    let pose = this.harbours.pose(s, t - p.lag, p.pose);
    if (pose.src === 'port' && !pose.still) {
      const keep = (player.docked || player.landed ? KEEP_STILL : KEEP) + 0.5 * cls.length;
      // Slow or speed her clock within her thrusters' push: d(rho)/dt = a / v. She looks ahead as far as she needs to stop.
      const v = Math.hypot(pose.v.x, pose.v.y, pose.v.z);
      const blocked = this.blocked(s, t - p.lag, player, keep, Math.max(LOOKAHEAD, (1.3 * v) / (RCS_SHARE * cls.rcsAccel) + 30), Math.max(5, (0.8 * keep) / Math.max(v, 1)));
      const rate = dt > 5 ? Infinity : (RCS_SHARE * cls.rcsAccel) / Math.max(v, 0.5);
      p.rho = blocked ? Math.max(0, p.rho - rate * dt) : Math.min(1, p.rho + rate * dt);
      p.lag += (1 - p.rho) * dt;
      if (p.lag > 0) pose = this.harbours.pose(s, t - p.lag, p.pose);
    } else p.rho = 1;
    // Lying still both on her clock and on the game's, at the same place: she has caught up.
    if (p.lag > 0 && pose.still) {
      const now = this.harbours.pose(s, t, emptyPose(pose.frame));
      if (now.still && now.place === pose.place && now.phase === pose.phase) { p.lag = 0; pose = this.harbours.pose(s, t, p.pose); }
    }
    p.pose = pose;
    const fp = pose.frame.pos;
    const pos = vec3(fp.x + pose.r.x, fp.y + pose.r.y, fp.z + pose.r.z);
    // Her place was changed (the player took her port): smooth the jump over half a minute.
    if (this.moved.has(s.idx) && before) { p.off.x += before.x - pos.x; p.off.y += before.y - pos.y; p.off.z += before.z - pos.z; }
    const k = Math.exp(-dt / 30);
    p.off.x *= k; p.off.y *= k; p.off.z *= k;
    if (Math.hypot(p.off.x, p.off.y, p.off.z) < 0.01) p.off.x = p.off.y = p.off.z = 0;
    pos.x += p.off.x; pos.y += p.off.y; pos.z += p.off.z;
    const P = player.pos;
    p.near = {
      ship: s, id: s.id, cls: s.cls, pos, vel: vec3(pose.v.x + pose.frame.vel.x, pose.v.y + pose.frame.vel.y, pose.v.z + pose.frame.vel.z),
      q: pose.q, drive: pose.drive, throttle: pose.throttle, rcs: vec3(pose.rcs.x, pose.rcs.y, pose.rcs.z),
      phase: pose.phase, place: pose.place, still: pose.still, range: Math.hypot(pos.x - P.x, pos.y - P.y, pos.z - P.z), lag: p.lag,
    };
  }

  /** Does her track over the next LOOKAHEAD seconds (from her clock tau) come within `keep` of the player? */
  private blocked(s: NpcShip, tau: number, player: PlayerNear, keep: number, ahead: number, every: number): boolean {
    const h = this.harbours;
    const w = this.traffic.whereRecord(s, tau, this.w);
    if (w.state !== 'port' || !w.at || !h.active.has(w.at.id)) return false;
    const hb = h.harbour(w.at.id);
    const st = hb.stayOf(s, tau);
    if (!st) return false;
    const plan = hb.planOf(st);
    const r = vec3(), v = vec3(), a = vec3(), abs = vec3(), fv = vec3();
    const port = hb.port;
    const n = Math.min(80, Math.ceil(ahead / every));
    for (let k = 0; k <= n; k++) {
      const dtp = (k * ahead) / n;
      const tt = tau + dtp;
      const step = plan[stepIndex(plan, tt)];
      stepAt(step, Math.min(step.t1, Math.max(step.t0, tt)), r, v, a);
      // Into the system frame, at the live time (the port barely moves over a minute and a half against her).
      if (port.kind === 'station') {
        const fp = port.body.pos;
        abs.x = fp.x + r.x; abs.y = fp.y + r.y; abs.z = fp.z + r.z;
      } else {
        hb.toFrame(r, this.t, abs, fv);
        const fp = hb.frame.pos;
        abs.x += fp.x; abs.y += fp.y; abs.z += fp.z;
      }
      const px = player.pos.x + player.vel.x * dtp - abs.x, py = player.pos.y + player.vel.y * dtp - abs.y, pz = player.pos.z + player.vel.z * dtp - abs.z;
      // Relative to the port: the player's velocity counts against the port's, which her track already moves with.
      const pv = port.kind === 'station' ? port.body.vel : hb.frame.vel;
      const rx = px - (pv.x * dtp), ry = py - (pv.y * dtp), rz = pz - (pv.z * dtp);
      if (Math.hypot(rx, ry, rz) < keep) return true;
    }
    return false;
  }

  // -------------------------------------------------------------- the player's own port

  /** Hold the player's port (docked, or her docking autopilot bound for it), and keep her ground clear. */
  private claims(player: PlayerNear, t: number): void {
    // (a port booked from the Port menu, sim/portchoice.ts, is held while she lies docked elsewhere too)
    const want = [player.docked, this.pilotClaim, this.padClaim].filter((c): c is { station: string; port: number } => !!c);
    const same = (a: { station: string; port: number }, b: { station: string; port: number }) => a.station === b.station && a.port === b.port;
    for (const c of this.claimed) {
      if (!want.some((w) => same(w, c)) && this.harbours.map.has(c.station)) this.harbours.harbour(c.station).unclaim(t, c.port);
    }
    this.claimed = want;
    for (const w of want) {
      if (!this.harbours.active.has(w.station)) continue;
      const h = this.harbours.harbour(w.station);
      if (!h.claims.some((c) => c.berth === w.port)) h.claim(w.port, t); // new, or re-made after a restart
    }
    // On the ground: the harbour of the nearest ground port on her world keeps its pads and spots clear of her.
    let hit: Harbour | null = null, east = 0, north = 0;
    if (player.landed) {
      for (const id of this.harbours.active) {
        const h = this.harbours.harbour(id), p = h.port;
        if (p.kind === 'station' || p.body !== player.parent) continue;
        const f = pointFrame(p.body, p.lat, p.lon, p.ground, t);
        const dx = player.pos.x - p.body.pos.x - f.origin.x, dy = player.pos.y - p.body.pos.y - f.origin.y, dz = player.pos.z - p.body.pos.z - f.origin.z;
        const e = dx * f.east.x + dy * f.east.y + dz * f.east.z, n = dx * f.north.x + dy * f.north.y + dz * f.north.z;
        if (Math.hypot(e, n) < 5000) { hit = h; east = e; north = n; break; }
      }
    }
    if (this.avoided && this.avoided !== hit) this.avoided.setAvoid(null, t);
    if (hit) hit.setAvoid({ east, north }, t);
    this.avoided = hit;
  }

  /**
   * A free port for the player's docking autopilot at a station: the nearest
   * to `from` (system frame) that no ship holds over the next two hours, with
   * room for her hull (harbour.ts playerAtPort) beside the ships lying at the
   * ports round it then, and beside `others` (her own fleet's, station frame). It is
   * held for her until `releasePilot` (or until she docks there). Null if all
   * are taken.
   */
  portForPlayer(stationId: string, from: Vec3, t: number, others: readonly Lying[] = []): number | null {
    if (!this.harbours.map.has(stationId) && !this.traffic.ports.some((p) => p.id === stationId)) return null;
    const h = this.harbours.harbour(stationId);
    if (!this.harbours.active.has(stationId)) h.advance(t);
    const geo = h.geo;
    if (!geo) return null;
    const st = h.port.body.pos;
    let best = -1, bd = Infinity;
    geo.berths.forEach((b, k) => {
      const busy = (h.uses[k] ?? []).some((u) => u.stay && u.t1 > t && u.t0 < t + 7200);
      if (busy) return;
      // Room for her hull beside the ships at the neighbouring ports (harbour.ts berthsClash), and beside her own fleet's (`others`).
      if (h.crowded(k, PLAYER, t, t + 7200)) return;
      if (others.length && !portClear({ pos: b.P, axis: b.n }, playerAtPort.hull, playerAtPort.port, others)) return;
      const d = Math.hypot(st.x + b.P.x - from.x, st.y + b.P.y - from.y, st.z + b.P.z - from.z);
      if (d < bd) { bd = d; best = k; }
    });
    if (best < 0) return null;
    this.pilotClaim = { station: stationId, port: best };
    return best;
  }

  releasePilot(): void {
    this.pilotClaim = null;
  }

  /** The port held for her docking autopilot or booked from the Port menu, if any. */
  get pilotPort(): { station: string; port: number } | null { return this.pilotClaim; }

  /**
   * How each docking port of a station stands for the player at t (null if
   * the harbour does not know the station: not in the traffic's ports):
   *  - 'held': held for the player (booked, bound for it, or docked there);
   *  - 'taken': an NPC ship is at it or on her way in and out now (`by`, until `until`);
   *  - 'reserved': an NPC ship is given it within the next two hours (`by`, from `from`);
   *  - 'cramped': free, but a ship at a neighbouring port would leave no room for her hull;
   *  - 'free'.
   * The same rules as portForPlayer.
   */
  portStates(stationId: string, t: number): PortState[] | null {
    if (!this.harbours.map.has(stationId) && !this.traffic.ports.some((p) => p.id === stationId && p.kind === 'station')) return null;
    const h = this.harbours.harbour(stationId);
    if (!this.harbours.active.has(stationId)) h.advance(t);
    const geo = h.geo;
    if (!geo) return null;
    const name = (s: NpcShip) => `${NPC_CLASSES[s.cls].name.toLowerCase()} ${s.name}`;
    return geo.berths.map((_, k) => {
      const list = h.uses[k] ?? [];
      if (list.some((u) => !u.stay && u.t0 <= t && u.t1 > t)) return { state: 'held', by: null, from: -Infinity, until: Infinity };
      const now = list.find((u) => u.stay && u.t0 <= t && u.t1 > t);
      if (now) return { state: 'taken', by: name(now.stay!.ship), from: now.t0, until: now.t1 };
      const soon = list.filter((u) => u.stay && u.t0 > t && u.t0 < t + 7200).sort((a, b) => a.t0 - b.t0)[0];
      if (soon) return { state: 'reserved', by: name(soon.stay!.ship), from: soon.t0, until: soon.t1 };
      if (h.crowded(k, PLAYER, t, t + 7200)) return { state: 'cramped', by: null, from: -Infinity, until: Infinity };
      return { state: 'free', by: null, from: -Infinity, until: Infinity };
    });
  }

  /**
   * Book docking port k of a station for the player (chosen from the Port
   * menu): held at once, so no NPC ship is given it (any that had it later
   * is moved), until releasePilot. Refused (the reason, in words) if a ship
   * holds it within two hours, if ships at neighbouring ports leave no room
   * for her hull, or if it would put her too close to one of her own fleet's
   * (`others`, station frame). Null: booked.
   */
  bookPort(stationId: string, k: number, t: number, others: readonly Lying[] = []): string | null {
    const states = this.portStates(stationId, t);
    const h = states ? this.harbours.harbour(stationId) : null;
    const b = h?.geo?.berths[k];
    if (!states || !h || !b) return 'no such port';
    const s = states[k];
    const mine = this.pilotClaim && this.pilotClaim.station === stationId && this.pilotClaim.port === k;
    if (s.state === 'taken') return `the ${s.by} is at it`;
    if (s.state === 'reserved') return `the ${s.by} is due at it within two hours`;
    if (s.state === 'held' && !mine) return 'it is already held for you';
    if (s.state === 'cramped') return 'ships at the ports beside it leave no room for her hull';
    if (others.length && !portClear({ pos: b.P, axis: b.n }, playerAtPort.hull, playerAtPort.port, others)) return 'one of your own ships lies too close to it';
    const was = this.pilotClaim;
    if (was && !(was.station === stationId && was.port === k) && this.harbours.map.has(was.station)) {
      this.harbours.harbour(was.station).unclaim(t, was.port);
      this.claimed = this.claimed.filter((x) => !(x.station === was.station && x.port === was.port));
    }
    this.pilotClaim = { station: stationId, port: k };
    // Held at once, even if the harbour is not active yet (as setPadClaim does): a restart carries it over.
    if (!h.claims.some((c) => c.berth === k)) h.claim(k, t);
    if (!this.claimed.some((x) => x.station === stationId && x.port === k)) this.claimed.push({ station: stationId, port: k });
    return null;
  }

  /**
   * Who (an NPC ship) holds pad `pad` (index into the port's pads) of ground
   * port `portId` at any time from t - 10 min to t + `span`: standing on it,
   * coming down to it or climbing off it. Null if nobody, or no such port.
   */
  padHolder(portId: string, pad: number, t: number, span = PAD_SPAN): NpcShip | null {
    const p = this.traffic.ports.find((x) => x.id === portId);
    if (!p || p.kind === 'station' || !p.pads || pad < 0 || pad >= p.pads.length) return null;
    const h = this.harbours.harbour(portId);
    if (!this.harbours.active.has(portId)) h.advance(t);
    return h.usedBy(pad, t - 600, t + span)?.ship ?? null;
  }

  /** When pad `pad` of ground port `portId` next comes free of NPC ships (as padHolder judges), or null if no such port. */
  padFreeAt(portId: string, pad: number, t: number, span = PAD_SPAN): number | null {
    const p = this.traffic.ports.find((x) => x.id === portId);
    if (!p || p.kind === 'station' || !p.pads || pad < 0 || pad >= p.pads.length) return null;
    const h = this.harbours.harbour(portId);
    if (!this.harbours.active.has(portId)) h.advance(t);
    return h.freeFrom(pad, t, 600, span);
  }

  /**
   * Hold pad `pad` of ground port `portId` for the player (her landing
   * autopilot bound for it, or standing on it), or let go (null): no NPC is
   * given it (or a spot within her footprint round it) while held, and any
   * that had it is moved. Kept until set otherwise; cheap to call each frame.
   */
  setPadClaim(c: { portId: string; pad: number } | null, t: number): void {
    const want = c && this.traffic.ports.some((p) => p.id === c.portId && p.kind !== 'station' && !!p.pads && c.pad >= 0 && c.pad < p.pads.length)
      ? { station: c.portId, port: c.pad } : null;
    const was = this.padClaim;
    if ((!want && !was) || (want && was && want.station === was.station && want.port === was.port)) return;
    this.padClaim = want;
    if (was && this.harbours.map.has(was.station)) {
      this.harbours.harbour(was.station).unclaim(t, was.port);
      this.claimed = this.claimed.filter((x) => !(x.station === was.station && x.port === was.port));
    }
    if (want) {
      // Held at once, even if the harbour is not active yet (as portForPlayer does): a restart carries it over.
      const h = this.harbours.harbour(want.station);
      if (!this.harbours.active.has(want.station)) h.advance(t);
      if (!h.claims.some((x) => x.berth === want.port)) h.claim(want.port, t);
      this.claimed.push(want);
    }
  }

  // -------------------------------------------------------------- what is shown

  /** Every promoted ship, nearest first: moving ones (at most CAP) and still ones (at most STILL_CAP). */
  ships(): NearShip[] {
    return [...this.promoted.values()].map((p) => p.near).filter(Boolean).sort((a, b) => a.range - b.range);
  }

  /** Who is at which port of a station (or which pad of a base) now: ports in order, then moorings and the hard standing. */
  ports(portId: string, t = this.t): { place: string; ship: string | null; state: string; until: number }[] {
    const h = this.harbours.harbour(portId);
    if (!this.harbours.active.has(portId)) h.advance(t);
    const out: { place: string; ship: string | null; state: string; until: number }[] = [];
    const name = (s: NpcShip) => `${NPC_CLASSES[s.cls].name.toLowerCase()} ${s.name} (${s.id})`;
    const n = h.geo ? h.geo.berths.length : h.port.pads?.length ?? 0;
    for (let k = 0; k < n; k++) {
      const label = h.geo ? `port ${h.geo.berths[k].name}` : `pad ${k + 1}`;
      const u = (h.uses[k] ?? []).find((x) => x.t0 <= t && x.t1 > t);
      if (!u) { out.push({ place: label, ship: null, state: 'free', until: Infinity }); continue; }
      if (!u.stay) { out.push({ place: label, ship: 'the player', state: 'held', until: u.t1 }); continue; }
      const plan = h.planOf(u.stay);
      const step = plan[stepIndex(plan, t)];
      out.push({ place: label, ship: name(u.stay.ship), state: step.what, until: u.t1 });
    }
    for (const st of h.stays) {
      if (!(st.A <= t && st.D > t)) continue;
      const plan = h.planOf(st);
      const step = plan[stepIndex(plan, t)];
      const atPort = h.geo ? st.alloc!.berth >= 0 && ['approach', 'lining up', 'final approach', 'docked', 'undocking', 'to a port'].includes(step.what) : h.spotAt(st, t) < n;
      if (atPort) continue;
      const place = h.geo ? `mooring ${st.alloc!.mooring + 1}` : `hard standing ${h.spotAt(st, t) - n + 1}`;
      const wait = h.geo && st.alloc!.callIn !== null && t < st.alloc!.callIn ? `waiting for port ${h.geo.berths[st.alloc!.berth].name}` : step.what;
      out.push({ place, ship: name(st.ship), state: wait, until: st.D });
    }
    return out;
  }

  /** For the debug hook: the promoted, in words. */
  list(): { id: string; name: string; cls: string; phase: string; place: string; km: number; lag: number; drive: boolean; still: boolean }[] {
    return this.ships().map((n) => ({
      id: n.id, name: n.ship.name, cls: NPC_CLASSES[n.cls].name, phase: n.phase, place: n.place, km: +(n.range / 1e3).toFixed(2), lag: Math.round(n.lag), drive: n.drive, still: n.still,
    }));
  }

  /** The player last passed to update (for hooks). */
  get lastPlayer(): PlayerNear | null { return this.player; }
}
