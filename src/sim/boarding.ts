// Boarding and prizes (docs/privateer.md stage P3): when a ship strikes, how
// the boarding clamp takes hold of her, how a boarding goes, and what a prize
// is worth. Pure, DOM-free, seeded (no Math.random): the same at any frame
// step or warp. The owner's answers (2026-12-12) are the frame: ships are
// mostly disabled and taken, not destroyed; real time; crew as numbers.
//
// ------------------------------------------------------------- surrender
//
// A ship heaves to (cuts her drive and opens her port: she "strikes") when
// running or fighting no longer helps her. One plain rule, built from things
// her master can see (surrenderOdds), each reason shown to the player:
//  - helpless: her drive (or her radiators, which her drive needs) gone. A
//    ship in that state strikes when hailed, always; and when it happens to
//    her under fire she strikes by herself AUTO_STRIKE of the time.
//  - otherwise the odds that a hail is answered by striking are a sum:
//      your lasers can cut her at this range (within laserCutRange,
//        about 2,850 km)                                          +0.35
//      (out of cutting range but within the beams' reach: they
//        can still blind her)                                     +0.10
//      your coilgun's slugs are sure of her (within SURE_SLUG)    +0.20
//      you out-accelerate her twice over (she cannot run)          +0.20
//      her hull's damage, 0.6 x (1 - hull)                     up to +0.60
//      her radiators below half (she cannot run for long)         +0.15
//    capped at 0.95, and none at all if you show no weapons. A hail is
//    answered at once (light-time is under 0.01 s at these ranges); one hail
//    a HAIL_EVERY seconds, each with its own seeded roll.
//  - a ship that refuses runs (she is off her timetable from then on, as if
//    fired on: sim/npcloose.ts).
//
// ------------------------------------------------------------- the clamp
//
// The boarding clamp (sim/arms.ts 'clamp': four lattice arms with magnetic
// and mechanical grips round a docking collar, and a telescoping tube with a
// hull cutter) takes hold of her port if she has struck and her port is sound,
// else of her hull anywhere (the tube cuts a way in). Capture rule
// (judgeClampOn), a little looser than docking's (sim/docking.ts CAPTURE:
// within 1.2 m, 0.4 m/s, 6 deg), because the arms reach out and the grips
// take a hull, not a ring:
//   - the clamp's face within CLAMP_ON.gap (2.5 m) of her skin, at most 1 m
//     off the axis of her port (3 m off the spot on her hull);
//   - closing at most 0.6 m/s, sideways at most 0.5 m/s;
//   - square to her within 12 deg;
//   - her own turning at most 1 deg/s (a tumbling hull must be matched
//     first, as the grapple's rule on spinning rocks has it).
// Faster than CLAMP_ON.hard (2 m/s) it is a collision (sim/shiphit.ts).
// Clamped, the two are one: while the boarding goes on the clamping ship
// rides her (her drive cut); once she is taken, the prize rides the clamping
// ship (sim/fleet.ts tow), whose drive pushes both: the grips bear
// CLAMP_PUSH (10 MN, the docs' figure, as the rock grapple's pads), and a
// thrust line that misses the pair's centre of mass must be held by the
// thrusters (towPush), exactly as sim/grapple.ts has it for rocks.
//
// ------------------------------------------------------------- boarding
//
// A struck ship is taken without a fight: the boarding party takes her
// bridge in TAKE_OVER s. Otherwise a short fight, in rounds of ROUND s
// (Lanchester's square law, the plainest honest model of two armed groups):
//   boarders: your crew aboard less a watch (WATCH of them, at least 2);
//   defenders: her crew, less the lives her damage has cost;
//   each round the defenders lose ATTACK x boarders, the boarders lose
//   DEFEND x defenders x BULKHEADS x morale (morale 0.4 + 0.6 x her hull:
//   a shot-up ship's crew has less fight in it), each loss rounded by a
//   seeded roll on its fraction.
// She is taken when her defenders are down to YIELD of their start (the
// rest give up); the boarders are repelled when down to REPEL of theirs, or
// after MAX_ROUNDS (3 minutes) without a decision. While she is losing,
// each round there is a SCUTTLE chance her engineers blow her own drive:
// she is lost to both sides. Losses are lives: yours come off your crew.
import { vec3, type Vec3 } from './kepler';
import { LASER, laserCutRange, roll } from './combat';
import { hullOf, type Conditions } from './damage';
import { armById, type Fitted } from './arms';
import { CAPTURE } from './docking';

// ------------------------------------------------------------- surrender

/** Seconds between hails (each with its own roll). */
export const HAIL_EVERY = 60;
/** Odds a ship disabled under fire strikes by herself (else she holds out until hailed). */
export const AUTO_STRIKE = 0.5;
/** Within this range the coilgun's slugs are sure of a ship that cannot jink far, m. */
export const SURE_SLUG = 20e3;
/** Below this her radiators keep her from running long. */
const RADIATORS_LOW = 0.5;

export interface SurrenderInput {
  /** Her parts, and the share of her drive they allow (sim/npcloose.ts npcDriveShare). */
  parts: Conditions;
  driveShare: number;
  /** Her class's drive, m/s^2. */
  herAccel: number;
  /** Your fitted arms, your drive now, m/s^2, and the range, m. */
  arms: Fitted;
  accel: number;
  range: number;
}

export interface SurrenderOdds {
  /** The odds a hail now is answered by striking. */
  odds: number;
  /** Her drive is gone: she strikes when hailed. */
  helpless: boolean;
  /** Each part of the rule that counted, for the player. */
  reasons: string[];
}

const countArms = (arms: Fitted, kind: string) => Object.values(arms).filter((id) => armById(id)?.id === kind).length;

/** The odds she strikes when hailed now, and why (the rule above). */
export function surrenderOdds(i: SurrenderInput): SurrenderOdds {
  if (i.driveShare <= 0) return { odds: 1, helpless: true, reasons: ['her drive is gone: she cannot run'] };
  const lasers = countArms(i.arms, 'laser'), gun = countArms(i.arms, 'coilgun');
  if (!lasers && !gun && !countArms(i.arms, 'drone')) return { odds: 0, helpless: false, reasons: ['you show no weapons'] };
  const reasons: string[] = [];
  let p = 0;
  if (lasers && i.range <= laserCutRange()) { p += 0.35; reasons.push('your lasers can cut her at this range'); }
  else if (lasers && i.range <= LASER.range) { p += 0.1; reasons.push('your lasers can blind her'); }
  if (gun && i.range <= SURE_SLUG) { p += 0.2; reasons.push('your coilgun is sure of her'); }
  if (i.accel >= 2 * i.herAccel * i.driveShare) { p += 0.2; reasons.push('you out-accelerate her twice over'); }
  const hull = hullOf(i.parts);
  if (hull < 0.999) { p += 0.6 * (1 - hull); reasons.push(`her hull is at ${Math.round(hull * 100)}%`); }
  if (i.parts.radiators < RADIATORS_LOW) { p += 0.15; reasons.push('her radiators are cut'); }
  return { odds: Math.min(0.95, p), helpless: false, reasons };
}

/** Does she strike at her n-th hail (seeded by the traffic's seed and her index)? */
export const strikesAtHail = (seed: number, idx: number, n: number, odds: number): boolean => roll(seed, idx, n, 41) < odds;
/** Does she strike by herself when disabled (once, seeded)? */
export const strikesWhenDisabled = (seed: number, idx: number): boolean => roll(seed, idx, 0, 43) < AUTO_STRIKE;

// ------------------------------------------------------------- the clamp

/** The boarding clamp's capture rule (see the notes above). Lengths m, speeds m/s, angles deg, turn deg/s. */
export const CLAMP_ON = { gap: 2.5, behind: 0.5, portOff: 1, hullOff: 3, closing: 0.6, side: 0.5, angle: 12, turn: 1, hard: 2 } as const;
/** What the clamp's grips bear in tow, N (the docs' 10 MN, as the rock grapple's pads). */
export const CLAMP_PUSH = 10e6;

/** Her hull as a capsule along her axis (x, her bow forward): the half-length of its straight part and its radius, m. */
export interface Capsule { half: number; r: number }
/** A hull of this length as a capsule: about 7% of her length across (4 to 20 m). */
export function capsuleOf(length: number): Capsule {
  const r = Math.min(20, Math.max(4, 0.07 * length));
  return { half: Math.max(0, length / 2 - r), r };
}

/** Where the clamp takes hold: her port's face at her bow, or a spot on her hull; the skin's outward normal; her axes. */
export interface ClampSpot { kind: 'port' | 'hull'; pos: Vec3; n: Vec3 }

/** Her port's face (on her axis at her bow, facing forward). */
export const portSpot = (length: number): ClampSpot => ({ kind: 'port', pos: vec3(length / 2, 0, 0), n: vec3(1, 0, 0) });

/** The spot on her hull nearest a point (her axes). */
export function hullSpot(cap: Capsule, p: Vec3): ClampSpot {
  const x = Math.max(-cap.half, Math.min(cap.half, p.x));
  let dx = p.x - x, dy = p.y, dz = p.z;
  let d = Math.hypot(dx, dy, dz);
  if (!(d > 1e-9)) { dx = 0; dy = 0; dz = 1; d = 1; }
  const n = vec3(dx / d, dy / d, dz / d);
  return { kind: 'hull', pos: vec3(x + n.x * cap.r, n.y * cap.r, n.z * cap.r), n };
}

/** The clamp's face against her, measured (all in one frame). */
export interface ClampContact {
  /** Along her skin's normal from the spot to the clamp's face, m (negative: pressed into her), and off the spot across it. */
  gap: number;
  off: number;
  /** Closing speed (positive: towards her) and sideways speed, m/s. */
  closing: number;
  side: number;
  /** Between the clamp's axis and straight into her skin, deg; her turning, deg/s. */
  angle: number;
  turn: number;
}

/** Measure the clamp (its face `tip`, pointing along `axis`, moving at `vel`) against a spot (`at`, normal `n`, moving at `atVel`). */
export function measureClamp(tip: Vec3, axis: Vec3, vel: Vec3, at: Vec3, n: Vec3, atVel: Vec3, turn: number): ClampContact {
  const rx = tip.x - at.x, ry = tip.y - at.y, rz = tip.z - at.z;
  const gap = rx * n.x + ry * n.y + rz * n.z;
  const off = Math.hypot(rx - gap * n.x, ry - gap * n.y, rz - gap * n.z);
  const vx = vel.x - atVel.x, vy = vel.y - atVel.y, vz = vel.z - atVel.z;
  const along = vx * n.x + vy * n.y + vz * n.z;
  const side = Math.hypot(vx - along * n.x, vy - along * n.y, vz - along * n.z);
  const am = Math.hypot(axis.x, axis.y, axis.z) || 1;
  const c = -(axis.x * n.x + axis.y * n.y + axis.z * n.z) / am;
  return { gap, off, closing: -along, side, angle: (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI, turn };
}

export type ClampJudgement = { result: 'clear' | 'latched' | 'refused' | 'hard'; reason: string | null };

/** The capture rule: out of reach, latched, touched but refused (why), or a hard contact (a collision). */
export function judgeClampOn(c: ClampContact, kind: ClampSpot['kind']): ClampJudgement {
  const offMax = kind === 'port' ? CLAMP_ON.portOff : CLAMP_ON.hullOff;
  if (c.gap > CLAMP_ON.gap || c.gap < -CLAMP_ON.behind - 2 || c.off > 2 * offMax + 2) return { result: 'clear', reason: null };
  if (c.closing > CLAMP_ON.hard) return { result: 'hard', reason: `struck her at ${c.closing.toFixed(1)} m/s` };
  const no = (r: string): ClampJudgement => ({ result: 'refused', reason: r });
  if (c.off > offMax) return no(`${c.off.toFixed(1)} m off ${kind === 'port' ? 'her port\'s axis' : 'the spot'} (${offMax} m at most)`);
  if (c.closing > CLAMP_ON.closing) return no(`closing at ${c.closing.toFixed(2)} m/s (${CLAMP_ON.closing} at most)`);
  if (c.side > CLAMP_ON.side) return no(`drifting sideways at ${c.side.toFixed(2)} m/s (${CLAMP_ON.side} at most)`);
  if (c.angle > CLAMP_ON.angle) return no(`${c.angle.toFixed(0)} deg off square (${CLAMP_ON.angle} at most)`);
  if (c.turn > CLAMP_ON.turn) return no(`she is turning at ${c.turn.toFixed(1)} deg/s (${CLAMP_ON.turn} at most): match her first`);
  return { result: 'latched', reason: null };
}

/**
 * Ship-to-ship docking, port to port (the owner, 2026-12-14: "dock ship to
 * ship straight on to docking ports"): the same latches as at a station
 * (sim/docking.ts CAPTURE: the port faces within 1.2 m, at most 0.4 m/s
 * between them, axes within 6 deg; her turning within 0.5 deg/s), judged on
 * the same measure as the clamp (her port's face and axis as the spot).
 * Faster than CLAMP_ON.hard it is a collision.
 */
export function judgeShipDock(c: ClampContact): ClampJudgement {
  const reach = Math.hypot(Math.max(0, c.gap), c.off);
  if (c.gap > CAPTURE.reach || c.gap < -CLAMP_ON.behind - 2 || c.off > 2 * CAPTURE.reach + 2) return { result: 'clear', reason: null };
  if (c.closing > CLAMP_ON.hard) return { result: 'hard', reason: `struck her at ${c.closing.toFixed(1)} m/s` };
  const no = (r: string): ClampJudgement => ({ result: 'refused', reason: r });
  if (reach > CAPTURE.reach) return no(`${c.off.toFixed(1)} m off her port's axis (${CAPTURE.reach} m at most)`);
  const speed = Math.hypot(c.closing, c.side);
  if (speed > CAPTURE.speed) return no(`${speed.toFixed(2)} m/s between the ports (${CAPTURE.speed} at most)`);
  if (c.angle > CAPTURE.angle) return no(`${c.angle.toFixed(0)} deg off her port's axis (${CAPTURE.angle} at most)`);
  if (c.turn > CAPTURE.turn) return no(`turning ${c.turn.toFixed(1)} deg/s against her (${CAPTURE.turn} at most)`);
  return { result: 'latched', reason: null };
}

/**
 * The push the clamping ship may give the pair in tow, N: her drive's
 * `thrust`, at most what the grips bear, and no more than her thrusters can
 * hold against the turning moment when the line of thrust misses the pair's
 * centre of mass (the prize's centre `lateral` m off her axis: the miss is
 * the pair's centre, prize / (ship + prize) of that). `rcsForce` her
 * thrusters' push, N, at `lever` m from her centre.
 */
export function towPush(o: { thrust: number; shipKg: number; prizeKg: number; lateral: number; rcsForce: number; lever: number }): { push: number; miss: number; limit: 'drive' | 'grips' | 'thrusters' } {
  const miss = (o.prizeKg * Math.abs(o.lateral)) / (o.shipKg + o.prizeKg);
  const hold = miss > 1e-6 ? (o.rcsForce * o.lever) / miss : Infinity;
  const push = Math.min(o.thrust, CLAMP_PUSH, hold);
  return { push, miss, limit: push === o.thrust ? 'drive' : push === CLAMP_PUSH ? 'grips' : 'thrusters' };
}

// ------------------------------------------------------------- boarding

/** Seconds a round of a boarding fight lasts; most rounds before the boarders give up. */
export const ROUND = 10;
export const MAX_ROUNDS = 18;
/** Seconds for a boarding party to take a ship that has struck. */
export const TAKE_OVER = 30;
/** Share of your crew kept aboard as a watch (at least 2). */
export const WATCH = 0.25;
/** Losses a round: per boarder to the defenders, and per defender to the boarders (before her bulkheads and morale). */
export const ATTACK = 0.05;
export const DEFEND = 0.03;
/** Her internal bulkheads and locked hatches make each defender count this much more. */
export const BULKHEADS = 1.5;
/** She yields when her defenders are down to this share; the boarders are repelled when down to this share of theirs. */
export const YIELD = 0.3;
export const REPEL = 0.5;
/** Each round she is losing, the odds her engineers blow her own drive. */
export const SCUTTLE = 0.012;

/** The fewest hands a ship sails with: 40% of her crew, at least one. */
export const minCrew = (crew: number): number => Math.max(1, Math.ceil(0.4 * crew));
/** Boarders a ship with `aboard` hands sends, keeping a watch. */
export const boardersFrom = (aboard: number): number => Math.max(0, Math.floor(aboard) - Math.max(2, Math.ceil(WATCH * aboard)));
/** Her morale's factor on her defence: 0.4 + 0.6 of her hull. */
export const morale = (hull: number): number => 0.4 + 0.6 * Math.max(0, Math.min(1, hull));

export type BoardResult = 'fighting' | 'taken' | 'repelled' | 'scuttled';

export interface BoardingInit {
  /** When the boarders go in, s; the seed (the traffic's), her index (for the rolls). */
  t0: number;
  seed: number;
  idx: number;
  boarders: number;
  defenders: number;
  /** She has struck: no fight. */
  struck: boolean;
  /** Her hull now (0..1). */
  hull: number;
}

export interface BoardingSnap extends BoardingInit { k: number; att: number; def: number; result: BoardResult; tEnd: number; log: { t: number; text: string }[] }

/** A boarding, stepped on its own grid of ROUND s from t0. */
export class Boarding {
  /** Rounds done. */
  k = 0;
  att: number;
  def: number;
  result: BoardResult = 'fighting';
  /** When it was decided (Infinity while fighting). */
  tEnd = Infinity;
  readonly log: { t: number; text: string }[] = [];

  constructor(readonly o: BoardingInit) {
    this.att = Math.max(0, Math.floor(o.boarders));
    this.def = Math.max(0, Math.floor(o.defenders));
    if (o.struck) this.log.push({ t: o.t0, text: `The boarding party goes in: she has struck, ${this.def} of her crew stand aside` });
    else this.log.push({ t: o.t0, text: `${this.att} boarders go in against ${this.def} of her crew` });
    if (!o.struck && this.att <= 0) this.decide(o.t0, 'repelled', 'No one to send: keep a watch of at least 2');
  }

  /** Your losses so far, and hers. */
  get lost(): number { return Math.max(0, Math.floor(this.o.boarders) - this.att); }
  get herLost(): number { return Math.max(0, Math.floor(this.o.defenders) - this.def); }
  /** Seconds since it began, at t; and when it will be decided at the latest. */
  get ends(): number { return this.o.t0 + (this.o.struck ? TAKE_OVER : MAX_ROUNDS * ROUND); }

  private decide(t: number, r: BoardResult, text: string): void {
    this.result = r;
    this.tEnd = t;
    this.log.push({ t, text });
  }

  /** Bring it up to t. */
  advance(t: number): BoardResult {
    const o = this.o;
    if (this.result !== 'fighting') return this.result;
    if (o.struck) {
      if (t >= o.t0 + TAKE_OVER) this.decide(o.t0 + TAKE_OVER, 'taken', 'Her bridge is ours: she is taken');
      return this.result;
    }
    const m = morale(o.hull);
    while (this.result === 'fighting' && o.t0 + (this.k + 1) * ROUND <= t + 1e-9) {
      const tk = o.t0 + (this.k + 1) * ROUND, k = this.k;
      const A = this.att, D = this.def;
      const lose = (x: number, salt: number) => Math.floor(x) + (roll(o.seed, o.idx, k, salt) < x - Math.floor(x) ? 1 : 0);
      const dDef = Math.min(D, lose(ATTACK * A, 51));
      const dAtt = Math.min(A, lose(DEFEND * D * BULKHEADS * m, 53));
      this.def -= dDef;
      this.att -= dAtt;
      this.k++;
      const losing = A > D * BULKHEADS * m;
      if (this.def <= YIELD * o.defenders) this.decide(tk, 'taken', `She is taken: ${this.def} of her crew give up (${this.herLost} of hers and ${this.lost} of ours lost)`);
      else if (losing && roll(o.seed, o.idx, k, 57) < SCUTTLE) this.decide(tk, 'scuttled', 'Her engineers have blown her drive: she is lost to us both. The boarders come back');
      else if (this.att <= REPEL * o.boarders) this.decide(tk, 'repelled', `Repelled: ${this.lost} of ours lost, ${this.herLost} of hers`);
      else if (this.k >= MAX_ROUNDS) this.decide(tk, 'repelled', `Repelled: she held out (${this.lost} of ours lost, ${this.herLost} of hers)`);
    }
    return this.result;
  }

  snapshot(): BoardingSnap {
    return { ...this.o, k: this.k, att: this.att, def: this.def, result: this.result, tEnd: this.tEnd, log: this.log.map((l) => ({ ...l })) };
  }

  /** From a snapshot: replayed from the start (the rolls are seeded), so it is exactly as it was. */
  static from(s: BoardingSnap): Boarding {
    const b = new Boarding({ t0: s.t0, seed: s.seed, idx: s.idx, boarders: s.boarders, defenders: s.defenders, struck: s.struck, hull: s.hull });
    if (Number.isFinite(s.tEnd)) b.advance(s.tEnd);
    else b.advance(s.t0 + s.k * ROUND);
    return b;
  }
}

/** The outcome's odds before going in (the same rule over many seeds): taken, repelled, scuttled; and the mean of your losses. */
export function boardingOdds(o: Omit<BoardingInit, 't0' | 'seed'>, n = 400): { taken: number; repelled: number; scuttled: number; lost: number } {
  if (o.struck) return { taken: 1, repelled: 0, scuttled: 0, lost: 0 };
  let taken = 0, repelled = 0, scuttled = 0, lost = 0;
  for (let s = 0; s < n; s++) {
    const b = new Boarding({ ...o, t0: 0, seed: 0x9e3779b9 ^ s });
    b.advance(MAX_ROUNDS * ROUND);
    if (b.result === 'taken') taken++; else if (b.result === 'scuttled') scuttled++; else repelled++;
    lost += b.lost;
  }
  return { taken: taken / n, repelled: repelled / n, scuttled: scuttled / n, lost: lost / n };
}

// ------------------------------------------------------------- prizes

/** A prize is condemned and sold at this share of her class's value new, times her hull. */
export const PRIZE_SHARE = 0.6;
/** The court's price for a prize ship (her cargo is sold through the market). */
export const prizeValue = (price: number, hull: number): number => Math.round(PRIZE_SHARE * price * Math.max(0, Math.min(1, hull)));

/** Her cargo as taken: each lot of her voyage, less what her damaged hold has spilled (its condition's share kept). */
export function prizeCargo(lots: readonly { good: string; units: number }[], hold: number): { good: string; units: number; paid: number }[] {
  const keep = Math.max(0, Math.min(1, hold));
  return lots.map((l) => ({ good: l.good, units: Math.floor(l.units * keep), paid: 0 })).filter((l) => l.units > 0);
}

/** The clamp (or a port-to-port dock) holding a ship that is not yet yours, as heldWords needs it. */
export interface HeldByClamp {
  name: string;
  /** A willing ship you are docked with as a guest. */
  willing?: boolean;
  /** Docked port to port (else clamped). */
  port?: boolean;
  /** She has struck (taken without a fight). */
  struck: boolean;
  /** Your boarders are aboard her now. */
  boarding?: boolean;
}

/**
 * Why no course can be set while the clamp holds a ship not yet taken, in
 * words. Held, you ride her (her place sets yours), so no burn of yours moves
 * the two; she is towed only once she is yours, taken by Board and put on the
 * clamp in tow (docs/privateer.md 6.3). The autopilot says this at once
 * instead of planning legs that could never be flown.
 */
export function heldWords(h: HeldByClamp): string {
  if (h.willing) return `Docked with ${h.name} as a guest: she carries you while she coasts. Undock (u) before setting a course`;
  if (h.boarding) return `Your boarders are aboard ${h.name}: wait for it to be decided; taken, she rides your clamp in tow`;
  const how = h.struck ? 'she has struck: taken without a fight' : 'her crew will fight';
  return `${h.port ? 'Docked at' : 'Clamped to'} ${h.name}, who is not yet yours: you cannot move her. Board her first (9: weapons, Board; ${how}) to take her as a prize in tow, then set your course; or let go (u)`;
}
