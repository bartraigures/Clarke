// The free-air autopilot (docs/jupiter.md J3): down from a giant's low orbit
// to a point in its air (a pressure level over a latitude and longitude), a
// hover there, and the climb back to an orbit; for any world whose air has
// no floor (aero.ts Air.bottomless), and for any ship whose drive can hold
// her there (giant.ts climbCheck). Generic: nothing here knows Jupiter.
//
// TORCH DESCENT (the default). One law from orbit to the point: the point
// moves with the air (stillAir), and she is flown along a velocity field
// towards an aim above it, closing at the speed she can still stop from
// (sqrt(2 a d), a a share of what her drive gives over the point's gravity),
// with the gravity and the point's own acceleration (the planet's turning)
// fed forward. The aim sits above the point by a third of the distance left
// along the ground times tan 60 deg (no higher than the air's top), so she
// comes to the air nearly at rest over it and the last of it is steep; a straight path that would cut through the
// air far from the point is bent round a waypoint over the middle of the arc.
// In the air she never thrusts down: gravity does that (and with the drive
// cut she swings base-first, ship.ts). Within a floating station's keep-out
// (tender.ts) a two-mode drive is switched to wet, and back to the torch
// outside it.
//
// AERO ENTRY (an option). A torch burn drops her periapsis into the air;
// she then flies the entry on her lift (the tender's L/D 0.3, aero.ts
// liftTrim), banked by a plain rule on her load and climb rate (lift up past
// AERO.gMax), until the air has her down to AERO.handOver; then the powered
// law takes her to the point. It costs ablator (her built-in shield wears:
// airflight.ts), not water.
//
// CLIMB. Straight up out of the thick air (to GIANT_PILOT.liftBar), then a linear-tangent style law
// (time to go from the speed still to gain): the radial acceleration that
// brings her to the target radius with no climb rate as the horizontal speed
// reaches the circular speed there, the rest of the thrust along the
// horizontal, east (with the planet's turning). Full thrust: on the torch
// the climb is thrust-limited, not fuel-limited. It ends on an orbit clear
// of the air (airsafe.ts) and hands her to her rails; the meeting with a
// station is the ordinary autopilot's (autopilot.ts planLeg).
//
// CLEARING A STATION. Started within CLEAR.to of a station in orbit (just
// undocked, say), she first backs away from it: on her thrusters alone,
// keeping her attitude, until her whole length is well clear of its
// structure, then on her drive (wet, inside the torch's keep-out:
// tender.ts), towards a point behind and below it on its orbit, so that the
// descent's braking (against her motion round the planet) carries her
// further from it, never back through it.
//
// Warp-invariant: every decision is made on a fixed grid of GIANT_PILOT.step
// seconds of game time, whatever the frame.
import { elementsFromState, vec3, type Vec3 } from './kepler';
import type { Body } from './system';
import type { BodyDef } from './sol';
import type { Ship } from './ship';
import { AIR_RULES, airOf, airVelocity as airVel, pressure, zonalWind, type Air } from './aero';
import { bodyFrame, pointFrame } from './surface';
import { deckBody, floatLatLon, type Float } from './aerostat';
import { heightOfBar, stillAir } from './giant';
import { qFromAxes } from './quat';
import { airSafeRadius } from './airsafe';
import { liftTrim, trimAlpha } from './entry';
import { heightOver, surfaceRadius } from './spheroid';
import { TORCH_KEEP_OUT, nearestStation } from './tender';
import { qrotate, type Quat } from './quat';
import { stationClearance } from './collision';

const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => { const l = len(a); return l > 0 ? mul(a, 1 / l) : vec3(); };

export const GIANT_PILOT = {
  /** Decision grid, s. */
  step: 0.5,
  /** Share of her spare acceleration (over the point's gravity) she plans to stop with. */
  brakeShare: 0.6,
  /** Gain on the velocity error, 1/s. */
  k: 0.25,
  /** Lowest the aim may sit above the point far off, m (else the air's top), and the glide path down to it, rad. */
  gate: 200e3,
  glide: (60 * Math.PI) / 180,
  /** Dynamic pressure from which the air counts as having her (she then never pushes down), Pa. */
  airQ: 20,
  /** Fastest she closes within 100 km of the point, m/s. */
  nearCap: 800,
  /** Far off, the share of her drive she plans to stop with. */
  farShare: 0.6,
  /** Arrived: within this of the point, m, and this of its speed, m/s. */
  arrive: 150,
  still: 3,
  /** The climb: straight up until this much above where she started, m, and this climb rate, m/s. */
  liftHeight: 4000,
  liftRate: 250,
  /** ... and until the air's pressure is under this, bar (then the turn east costs little in drag). */
  liftBar: 0.02,
  /** Dynamic pressure she closes at, at most, Pa (her thrusters hold her up to AIR_RULES.holdQ). */
  qMax: 2000,
  /** Under power she keeps her load to this share of her axial rating (AeroShape.gAxial, else AIR_RULES.gAxial), and under crewG, g. */
  load: 0.9,
  crewG: 3.6,
  /** The climb ends this far under the low port: a phasing orbit (the ordinary autopilot cannot plan a meeting from nearly the same place on nearly the same orbit), m. */
  phaseBelow: 600e3,
};

/**
 * Down onto a floating station's deck (docs/jupiter.md 2, "Flying her"): on
 * the torch to a gate straight over her landing spot, outside the torch's
 * keep-out; torch off, wet mode, and a fall base-first through the air
 * (no propellant); the landing burn on wet, as late as she can stop (her
 * structure's load, not her crew's comfort: it is short); a short hover and
 * touchdown on her legs. Off the deck: a wet burn straight up, then a coast,
 * until the torch may be lit (out of the keep-out), then the climb as from
 * anywhere in the air.
 */
export const DECK = {
  /** The gate: this far over her spot, m, beyond the keep-out. */
  gate: TORCH_KEEP_OUT + 5e3,
  /** The landing burn: a share of her spare thrust (over the weight) she plans to stop with, and the margin she lights it early by, m. */
  brakeShare: 0.75,
  margin: 300,
  /** The landing burn and the lift-off: no more load than this, g (short: under a minute), nor 0.9 of her structure's rating. */
  gMax: 5,
  /** Hover with her feet this high over the deck, m, then down at this rate, m/s (the touchdown rule is 2). */
  hover: 30,
  sink: 1.2,
  /** Arrived over the spot: within this, m, and this, m/s. */
  arrive: 4,
  still: 1,
  /** Waiting in orbit: decide every this many seconds (her line-up moves about 0.02 deg a second at Jupiter), s. */
  waitStep: 10,
  /** Waiting in orbit: go down when the station is within this of the descent's own point, degrees of longitude. */
  lineUp: 0.5,
  /** Lift-off: rise until the coast would carry her this far above the deck, m (beyond the keep-out). */
  rise: TORCH_KEEP_OUT + 3e3,
};

/** Clearing a station before the descent. */
export const CLEAR = {
  /** Clear when this far from any station's centre, m: a two-mode drive, past the torch's keep-out; any other ship, this. */
  to: 5e3,
  /** On her thrusters alone (no turning) until this far from its centre, m. */
  rcsOnly: 3500,
  /** Speed away she builds up to, m/s, and the most she pushes on the drive, m/s^2. */
  vMax: 60,
  aDrive: 1,
  /** Within this of the structure (from her centre, m) she moves only along it or away from it, never towards it. */
  margin: 400,
};

export const AERO = {
  /** Periapsis aimed for by the deorbit burn: where the air's pressure is this, bar (deep enough for the air to take her). */
  periBar: 2e-4,
  /** Loads: lift up past this, g. */
  gMax: 3,
  /** Powered flight takes over below this speed through the air, m/s. */
  handOver: 1200,
  /** The trim's lift over drag. */
  ld: 0.3,
};

/**
 * A giant's low port (docs/jupiter.md 3): its orbit radius, m. Generic: half
 * as high again as the lowest the autopilot aims for (airsafe.ts: the air's
 * top plus a tenth of its depth), so departures and arrivals clear the air
 * with room. Jupiter: 3,248 km over the 1-bar equator (sol.ts Jove Roads).
 */
export function lowPortRadius(def: BodyDef): number {
  return def.radius + 1.5 * (airSafeRadius(def) - def.radius);
}

export type GiantPhase = 'clear' | 'wait' | 'descent' | 'deorbit' | 'entry' | 'hover' | 'fall' | 'final' | 'settle' | 'landed' | 'boost' | 'coast' | 'lift' | 'ascent' | 'circularize' | 'orbit' | 'failed';

/** A free-air autopilot's progress in a save. */
export interface GiantPilotSnap {
  body: string;
  phase: GiantPhase;
  why: string | null;
  point: AirPoint | null;
  orbitR: number;
  aero: boolean;
  fixedPoint: boolean;
  tPoint: number;
  n: Vec3;
  h0: number;
  fig: GiantFigures;
  abl0: number;
  t0: number;
  tanks0: { water: number; hydrogen: number };
  next: number;
  lastG: number;
  vPrev: Vec3 | null;
  /** A deck landing: the station's id, the level, the spot. Absent before J4 saves. */
  deck?: { id: string; level: number; east: number; north: number; name: string } | null;
}

/** Where she is going in the air: a pressure level (bar) over (lat, lon), degrees. */
export interface AirPoint { lat: number; lon: number; bar: number }

/** What a flight cost and how hard it was. */
export interface GiantFigures {
  /** Delta-v flown on the drive, m/s (each mode). */
  dvTorch: number;
  dvWet: number;
  /** Propellant used, kg. */
  waterKg: number;
  hydrogenKg: number;
  /** Peak load (non-gravitational acceleration), g; peak heating, W/m^2; heat taken in, J/m^2 (the hottest face). */
  peakG: number;
  peakHeat: number;
  heatLoad: number;
  /** Ablator worn, kg/m^2. */
  ablator: number;
  /** Time, s. */
  time: number;
}

const G0 = 9.80665;

export class GiantPilot {
  phase: GiantPhase;
  /** Why she gave up, if she did. */
  why: string | null = null;
  /** The point in the air (descent and hover). */
  point: AirPoint | null = null;
  /** The climb's target radius, m. */
  orbitR = 0;
  /** Aero entry rather than the torch. */
  aero = false;
  /** A landing on a floating station's deck: the station, its deck-frame view of the body, the deck level and the spot (east and north from the deck's centre, m). */
  deck: { f: Float; view: Body; level: number; east: number; north: number; name: string } | null = null;
  /** The point was given (else it is chosen downrange, again after clearing a station). */
  fixedPoint = false;
  /** Clear of stations at this distance, m (CLEAR.to; past the torch's keep-out for a two-mode drive). */
  get clearTo(): number {
    return this.ship.dual ? TORCH_KEEP_OUT + 2e3 : CLEAR.to;
  }
  readonly fig: GiantFigures = { dvTorch: 0, dvWet: 0, waterKg: 0, hydrogenKg: 0, peakG: 0, peakHeat: 0, heatLoad: 0, ablator: 0, time: 0 };
  private next: number;
  n: Vec3 = vec3();
  h0 = 0;
  private air: Air;
  private abl0: number;
  private t0: number;
  private vPrev: Vec3 | null = null;
  private tanks0: { water: number; hydrogen: number };

  private constructor(readonly ship: Ship, readonly body: Body, phase: GiantPhase) {
    const air = airOf(body.def);
    if (!air?.bottomless) throw new Error(`${body.def.name} has no deep air`);
    this.air = air;
    this.phase = phase;
    this.next = Math.ceil(ship.t / GIANT_PILOT.step) * GIANT_PILOT.step;
    this.t0 = ship.t;
    this.abl0 = ship.skin.abl;
    const t = ship.tanks;
    this.tanks0 = { water: t?.torch.kg ?? 0, hydrogen: t?.wet.kg ?? 0 };
  }

  get done(): boolean {
    return this.phase === 'orbit' || this.phase === 'failed' || this.phase === 'landed';
  }

  /**
   * Down onto a floating station's deck at a landing spot (pad id; default the
   * first): the torch to the gate over it, the fall, the landing burn on wet,
   * touchdown. Throws if she cannot use that station's decks (the caller
   * checks aerostat.ts deckRefusal).
   */
  static land(ship: Ship, body: Body, f: Float, level = 1, padId?: string): GiantPilot {
    const p = new GiantPilot(ship, body, 'descent');
    const lv = f.levels[Math.max(0, Math.min(f.levels.length - 1, level - 1))];
    const pad = lv.site.pads.find((x) => x.id === padId) ?? lv.site.pads[0];
    p.deck = { f, view: deckBody(body, f), level: lv.n, east: pad.east, north: pad.north, name: `${lv.site.name}, spot ${pad.id}` };
    p.point = { lat: lv.site.lat, lon: lv.site.lon, bar: lv.pressure / 1e5 };
    p.fixedPoint = true;
    p.tPoint = ship.t;
    ship.setFree(true);
    ship.setTrim(null);
    // Out of the air she waits on her orbit until the station comes round to where her descent would take her.
    const outside = len(ship.r) > body.def.radius + p.air.top;
    if (nearestStation(body, ship.r, ship.t, p.clearTo)) p.phase = 'clear';
    else if (outside) p.phase = 'wait';
    p.torchOrWet();
    return p;
  }

  /** Her landing spot on the deck at t (its top, where her feet stand), relative to the body's centre, and its velocity and up. */
  spotAt(t: number): { r: Vec3; v: Vec3; up: Vec3 } {
    const d = this.deck!, lv = d.f.levels[d.level - 1];
    const at = (tt: number) => {
      const fr = pointFrame(d.view, lv.site.lat, lv.site.lon, lv.site.groundRadius, tt);
      return { r: add(add(fr.origin, mul(fr.east, d.east)), mul(fr.north, d.north)), up: fr.up };
    };
    const a = at(t - 0.5), b = at(t + 0.5), c = at(t);
    return { r: c.r, v: sub(b.r, a.r), up: c.up };
  }

  /** Down to `point` (default: 1.2 bar wherever her track meets the air ahead), on the torch or by aero entry. */
  static descend(ship: Ship, body: Body, point?: Partial<AirPoint>, way: 'torch' | 'aero' = 'torch'): GiantPilot {
    const p = new GiantPilot(ship, body, way === 'aero' ? 'deorbit' : 'descent');
    p.aero = way === 'aero';
    const bar = point?.bar ?? 1.2;
    if (!Number.isFinite(heightOfBar(p.air, bar))) {
      p.fail(`${bar} bar is outside ${body.def.name}'s air table`);
      return p;
    }
    p.tPoint = ship.t;
    p.fixedPoint = point?.lat !== undefined && point.lon !== undefined;
    p.point = p.fixedPoint ? { lat: point!.lat!, lon: point!.lon!, bar } : { ...p.downrange(), bar };
    ship.setFree(true);
    ship.setTrim(null);
    if (nearestStation(body, ship.r, ship.t, p.clearTo)) p.phase = 'clear';
    p.torchOrWet();
    return p;
  }

  /** From where she is in the air (or hovering) up to a circular orbit of radius orbitR (default: the phasing orbit under the low port's, lowPortRadius). */
  static climb(ship: Ship, body: Body, orbitR?: number): GiantPilot {
    const p = new GiantPilot(ship, body, ship.landed ? 'boost' : 'lift');
    p.orbitR = orbitR ?? lowPortRadius(body.def) - GIANT_PILOT.phaseBelow;
    p.h0 = len(ship.r);
    if (ship.landed) ship.liftOffNow(2);
    // The climb's plane: her place and the planet's turning (east).
    const w = bodyFrame(body, ship.t).w;
    const east = unit(cross(w, ship.r));
    p.n = unit(cross(ship.r, len(east) > 0 ? east : vec3(0, 0, 1)));
    ship.setFree(true);
    ship.setTrim(null);
    p.torchOrWet();
    return p;
  }

  /** What a save keeps of her flight (the ship herself is saved with the game). */
  snapshot(): GiantPilotSnap {
    return {
      body: this.body.def.id, phase: this.phase, why: this.why, point: this.point ? { ...this.point } : null, orbitR: this.orbitR,
      aero: this.aero, fixedPoint: this.fixedPoint, tPoint: this.tPoint, n: { ...this.n }, h0: this.h0, fig: { ...this.fig },
      abl0: this.abl0, t0: this.t0, tanks0: { ...this.tanks0 }, next: this.next, lastG: this.lastG, vPrev: this.vPrev ? { ...this.vPrev } : null,
      deck: this.deck ? { id: this.deck.f.def.id, level: this.deck.level, east: this.deck.east, north: this.deck.north, name: this.deck.name } : null,
    };
  }

  /** Carry on from a save: she must be round the same body (the caller checks). Throws if the body has no deep air. */
  static restore(ship: Ship, body: Body, x: GiantPilotSnap, floatById: (id: string) => Float | null = () => null): GiantPilot {
    const p = new GiantPilot(ship, body, x.phase);
    if (x.deck) {
      const f = floatById(x.deck.id);
      if (!f) throw new Error(`no floating station ${x.deck.id}`);
      p.deck = { f, view: deckBody(body, f), level: x.deck.level, east: x.deck.east, north: x.deck.north, name: x.deck.name };
    }
    p.why = x.why;
    p.point = x.point ? { ...x.point } : null;
    p.orbitR = x.orbitR;
    p.aero = !!x.aero;
    p.fixedPoint = !!x.fixedPoint;
    p.tPoint = x.tPoint;
    p.n = vec3(x.n.x, x.n.y, x.n.z);
    p.h0 = x.h0;
    Object.assign(p.fig, x.fig);
    p.abl0 = x.abl0;
    p.t0 = x.t0;
    p.tanks0 = { ...x.tanks0 };
    // On the decision grid from where she is now (her clock may differ by a frame from the saved grid).
    p.next = Math.max(x.next, Math.ceil(ship.t / GIANT_PILOT.step) * GIANT_PILOT.step);
    p.lastG = x.lastG;
    p.vPrev = x.vPrev ? vec3(x.vPrev.x, x.vPrev.y, x.vPrev.z) : null;
    if (x.phase !== 'wait') ship.setFree(true);
    return p;
  }

  /** Go on from a hover to the climb (keeps the figures). */
  climbNow(orbitR?: number): void {
    const c = GiantPilot.climb(this.ship, this.body, orbitR);
    this.phase = 'lift';
    this.orbitR = c.orbitR;
    this.n = c.n;
    this.h0 = c.h0;
  }

  /** Fly to game time t. */
  flyTo(t: number): void {
    const s = this.ship;
    while (this.next <= t && !this.done) {
      if (s.crashed) {
        this.fail(`Lost: ${s.wreckedOn ?? 'wrecked'}`);
        break;
      }
      this.decide();
      const tank0 = s.tanks, dv0 = s.dvSpent, mode = s.dual?.mode;
      s.advance(this.next);
      this.account(tank0, dv0, mode);
      this.next += this.phase === 'wait' ? DECK.waitStep : GIANT_PILOT.step; // (waiting on rails: a coarser grid, still fixed)
    }
    if (!this.done && s.t < t) s.advance(t);
  }

  // ---------------------------------------------------------------- the laws

  private decide(): void {
    const s = this.ship;
    s.controls.hold = true;
    if (this.phase !== 'clear') s.controls.thrust.x = s.controls.thrust.y = s.controls.thrust.z = 0;
    switch (this.phase) {
      case 'clear':
        this.torchOrWet();
        return this.clear();
      case 'descent':
      case 'hover':
        this.torchOrWet();
        return this.toPoint();
      case 'wait':
        return this.waitForStation();
      case 'fall':
      case 'final':
      case 'settle':
        this.torchOrWet();
        return this.onDeck();
      case 'boost':
      case 'coast':
        this.torchOrWet();
        return this.offDeck();
      case 'deorbit':
        return this.deorbit();
      case 'entry':
        return this.entry();
      case 'lift':
      case 'ascent':
      case 'circularize':
        this.torchOrWet();
        return this.ascend();
    }
  }

  /** The powered law to the point (descent and hover). */
  private toPoint(): void {
    const s = this.ship, P = this.point!, b = this.body;
    const hT = heightOfBar(this.air, P.bar);
    const T = this.target(s.t);
    const w = bodyFrame(b, s.t).w;
    const upT = unit(T.r);
    const e = sub(T.r, s.r), d = len(e);
    // Along the ground and above the point.
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(unit(s.r), upT))));
    const along = ang * len(T.r);
    // The aim above the point: on a steep glide path (GIANT_PILOT.glide above the level), no higher than the air's top.
    const gate = Math.max(GIANT_PILOT.gate, this.air.top - hT);
    let aim = add(T.r, mul(upT, Math.min(gate, along * Math.tan(GIANT_PILOT.glide))));
    // A straight path through the air far from the point: bend it round a waypoint over the middle of the arc.
    const rMin = surfaceRadius(b.def, upT) + this.air.top;
    if (along > 2 * gate && chordLow(s.r, aim) < rMin) aim = mul(unit(add(unit(s.r), unit(aim))), Math.max(len(s.r), rMin + GIANT_PILOT.gate));
    const toAim = sub(aim, s.r), dAim = len(toAim);
    this.look = { along, d, aimUp: len(aim) - len(T.r), vRel: len(sub(s.v, T.v)) };
    const g = mul(unit(s.r), -b.def.mu / dot(s.r, s.r));
    const gT = b.def.mu / dot(T.r, T.r);
    const aMax = Math.min(s.accelNow, loadCap(s));
    // Stopping: near the point with a share of what she has over its gravity; far off (where gravity is mostly her
    // orbit's) harder, easing between 300 and 1,500 km.
    const near = Math.max(2, GIANT_PILOT.brakeShare * (aMax - gT)), far = GIANT_PILOT.farShare * aMax;
    const x = Math.max(0, Math.min(1, (dAim - 300e3) / 1200e3));
    const aB = near + (far - near) * x;
    let vc = Math.sqrt(2 * aB * dAim);
    // Never faster through the air than gives qMax of dynamic pressure (the air's load on her stays small).
    if (s.airNow && s.airNow.rho > 0) vc = Math.min(vc, Math.sqrt((2 * GIANT_PILOT.qMax) / s.airNow.rho));
    if (d < 100e3) vc = Math.min(vc, GIANT_PILOT.nearCap);
    // Speeds against the air where she is (it turns with the planet: the point's own motion where she gets there).
    // (Over a station's deck, the last of it against the gate's own motion: the station's wind, not the wind up there.)
    const vAir = this.deck && d < 50e3 ? T.v : airVel(w, s.r, vec3(), this.air);
    const vDes = add(vAir, mul(unit(toAim), dAim > 1 ? vc : 0));
    const aT = cross(w, cross(w, s.r));
    const want = add(add(aT, mul(sub(vDes, s.v), GIANT_PILOT.k)), mul(g, -1));
    // The air matters (for not pushing down) where it has some hold on her.
    const inAir = !!s.airNow && s.airNow.q > GIANT_PILOT.airQ;
    if (this.phase === 'descent' && d < GIANT_PILOT.arrive && len(sub(s.v, T.v)) < GIANT_PILOT.still) this.phase = this.deck ? 'fall' : 'hover';
    this.thrust(want, inAir);
  }

  /**
   * On her orbit until the station is where her descent would come down (the
   * point downrange that a descent to anywhere would choose), within
   * DECK.lineUp of longitude; then down to it. At most one turn of her orbit
   * against the planet's (Jove Roads: about 4.7 h).
   */
  private waitForStation(): void {
    const s = this.ship;
    s.controls.main = 0;
    if (s.free) s.setFree(false);
    const dr = this.downrange(), at = floatLatLon(this.deck!.f, s.t);
    const dl = ((((at.lon - dr.lon) % 360) + 540) % 360) - 180;
    this.look = { along: dl, d: 0, aimUp: 0, vRel: 0 };
    if (Math.abs(dl) < DECK.lineUp) {
      s.setFree(true);
      this.tPoint = s.t;
      this.phase = 'descent';
    }
  }

  /** Her structure's load less the air's (the landing burn and the lift-off are short: the crew's 3.6 g does not hold them), m/s^2. */
  private aLand(): number {
    const s = this.ship;
    const aero = s.airNow ? len(s.airNow.accel) : 0;
    return Math.max(0, Math.min(s.accelNow, Math.min(DECK.gMax, GIANT_PILOT.load * (s.aero?.gAxial ?? AIR_RULES.gAxial)) * G0 - aero));
  }

  /** The fall from the gate, the landing burn, the hover and touchdown on the deck. */
  private onDeck(): void {
    const s = this.ship, b = this.body;
    if (s.landed) {
      s.controls.main = 0;
      this.phase = 'landed';
      return;
    }
    const S = this.spotAt(s.t), up = S.up;
    const foot = s.landingGear.foot;
    // Where she hovers: her feet DECK.hover over the spot (her origin is `foot` above her feet, nose up).
    const H = add(S.r, mul(up, foot + DECK.hover));
    const e = sub(H, s.r), h = dot(sub(s.r, H), up);
    const eh = sub(e, mul(up, dot(e, up)));
    const u = sub(s.v, S.v), vz = dot(u, up);
    const g = b.def.mu / dot(s.r, s.r);
    const aMax = this.aLand();
    this.look = { along: len(eh), d: len(e), aimUp: h, vRel: len(u) };
    const gv = mul(unit(s.r), -g), aT = cross(bodyFrame(b, s.t).w, cross(bodyFrame(b, s.t).w, s.r));
    if (this.phase === 'fall') {
      // Drive off; she falls base first (in thick air she swings so). Light up when the stop would take all the height left.
      const aB = DECK.brakeShare * Math.max(0.5, aMax - g);
      s.controls.main = 0;
      // (Her whole speed against the spot: the wind up here is not the wind at the deck, and she falls with it.)
      if (vz < 0 && h <= dot(u, u) / (2 * aB) + DECK.margin) this.phase = 'final';
      else if (h < DECK.margin) this.phase = 'final';
      else {
        point(s, up);
        return;
      }
    }
    if (this.phase === 'final') {
      // Down to the hover point at the speed she can still stop from; across to it at once.
      const aB = DECK.brakeShare * Math.max(0.5, aMax - g);
      // (Close in, in proportion: a square-root law alone chatters about the point.)
      const vDown = -Math.min(Math.sqrt(2 * aB * Math.max(0, h)), 0.5 * Math.max(0, h));
      const vAcross = mul(unit(eh), Math.min(30, 0.4 * len(eh), Math.sqrt(2 * 0.3 * aB * len(eh))));
      // The height first: what holds her to the speed down she can still stop from; across with what is left.
      const uh = sub(u, mul(up, vz));
      // (Following that speed down takes aB of braking over her weight, fed forward; the error trimmed on top.)
      const av = Math.max(0, Math.min(aMax, g + (vz < 0 && h > 100 ? aB : 0) + 0.8 * (vDown - vz)));
      let ah = mul(sub(vAcross, uh), 0.8);
      const room = Math.sqrt(Math.max(0, aMax * aMax - av * av));
      if (len(ah) > room) ah = mul(unit(ah), room);
      const want = add(add(mul(up, av), ah), aT);
      if (h < DECK.arrive && len(eh) < DECK.arrive * 2 && len(u) < DECK.still * 2) {
        this.phase = 'settle';
        s.gear = true;
      }
      return this.push(want, aMax);
    }
    // Settle: straight down at DECK.sink, held over the spot.
    s.gear = true;
    const vDes = add(add(S.v, mul(up, -DECK.sink)), mul(eh, 0.3));
    const want = add(add(aT, mul(sub(vDes, s.v), 1.0)), mul(gv, -1));
    // Upright: her nose along the local up, whatever the small corrections (the touchdown rule allows 5 deg).
    this.push(want, aMax, up);
  }

  /** Off the deck: wet, straight up, then a coast, until the torch may be lit; then the climb. */
  private offDeck(): void {
    const s = this.ship, b = this.body, up = unit(s.r);
    if (s.landed) s.liftOffNow(2);
    const vr = dot(sub(s.v, cross(bodyFrame(b, s.t).w, s.r)), up);
    const risen = len(s.r) - this.h0;
    const g = b.def.mu / dot(s.r, s.r);
    const drag = s.airNow ? Math.max(0, -dot(s.airNow.accel, up)) : 0;
    const apex = risen + (vr > 0 ? (vr * vr) / (2 * (g + drag)) : 0);
    const held = !!s.torchGuard?.(s.r, s.parent) || (!!s.dual && nearestStation(b, s.r, s.t, TORCH_KEEP_OUT) !== null);
    if (!held && s.dual?.mode === 'torch') {
      this.phase = 'lift';
      return this.ascend();
    }
    point(s, up);
    if (this.phase === 'boost' && apex >= DECK.rise) this.phase = 'coast';
    if (this.phase === 'coast' && (vr < 20 || apex < DECK.rise * 0.98)) this.phase = 'boost';
    s.controls.main = this.phase === 'boost' ? this.aLand() / Math.max(1e-9, s.accelNow) : 0;
  }

  /** Thrust along `want` (m/s^2, system axes) capped at aMax, never down; nose along `nose` if given (else along the push). */
  private push(want: Vec3, aMax: number, nose?: Vec3): void {
    const s = this.ship, up = unit(s.r);
    const a = len(want);
    if (!(a > 1e-6) || !(s.accelNow > 0) || dot(want, up) < 0) {
      s.controls.main = 0;
      if (nose) point(s, nose);
      return;
    }
    const dir = nose ? nose : unit(want);
    point(s, dir);
    // Along a fixed nose: just the part of the want along it.
    const along = nose ? Math.max(0, dot(want, nose)) : a;
    s.controls.main = Math.min(1, Math.min(along, aMax) / s.accelNow);
  }

  /** Backing away from the station she started beside (CLEAR), then on to the descent. */
  private clear(): void {
    const s = this.ship, b = this.body;
    const st = nearestStation(b, s.r, s.t, this.clearTo);
    if (!st) {
      s.controls.main = 0;
      s.controls.thrust.x = s.controls.thrust.y = s.controls.thrust.z = 0;
      if (!this.aero && !this.fixedPoint) {
        this.point = { ...this.downrange(), bar: this.point!.bar };
        this.tPoint = s.t;
      }
      this.phase = this.deck ? 'wait' : this.aero ? 'deorbit' : 'descent';
      return;
    }
    const p = sub(s.r, st.r), u = sub(s.v, st.v), d = st.d;
    // The place to go: behind it on its orbit and below, a little past the clear distance.
    const back = unit(add(mul(unit(st.v), -1), mul(unit(st.r), -1)));
    const goal = mul(back, this.clearTo * 1.1);
    const toGoal = sub(goal, p);
    // Close in, straight out from its structure first (the way its clearance grows fastest: off a long spine
    // that is square to it, not along it towards the far end), and never on towards the structure until well clear.
    const near = Math.max(0, (CLEAR.rcsOnly + 1500 - d) / 1500);
    let out = unit(p), toward = unit(toGoal);
    if (near > 0) {
      const e = 2, c0 = stationClearance(st.body, p.x, p.y, p.z, s.t);
      const g = vec3(
        stationClearance(st.body, p.x + e, p.y, p.z, s.t) - stationClearance(st.body, p.x - e, p.y, p.z, s.t),
        stationClearance(st.body, p.x, p.y + e, p.z, s.t) - stationClearance(st.body, p.x, p.y - e, p.z, s.t),
        stationClearance(st.body, p.x, p.y, p.z + e, s.t) - stationClearance(st.body, p.x, p.y, p.z - e, s.t),
      );
      if (len(g) > 1e-9) out = unit(g);
      const into = dot(toward, out);
      if (c0 < CLEAR.margin && into < 0) toward = unit(sub(toward, mul(out, into)));
    }
    const dir = unit(add(toward, mul(out, 3 * near)));
    const rcsOnly = d < CLEAR.rcsOnly;
    const aUse = rcsOnly ? 0.8 * s.rcsAccel : Math.min(CLEAR.aDrive, s.accelNow);
    const vDes = mul(dir, Math.min(CLEAR.vMax, Math.sqrt(2 * 0.5 * aUse * len(toGoal)), rcsOnly ? 20 : Infinity));
    const want = mul(sub(vDes, u), 0.3);
    const a = len(want);
    if (rcsOnly) {
      // Thrusters, in her own axes; her attitude kept as it is (a turn beside the hull could swing her into it).
      s.controls.main = 0;
      const q = s.q, inv: Quat = [-q[0], -q[1], -q[2], q[3]];
      const body = qrotate(inv, unit(want), vec3());
      const level = Math.min(1, a / Math.max(1e-9, s.rcsAccel));
      s.controls.thrust.x = body.x * level;
      s.controls.thrust.y = body.y * level;
      s.controls.thrust.z = body.z * level;
      return;
    }
    s.controls.thrust.x = s.controls.thrust.y = s.controls.thrust.z = 0;
    if (!(a > 1e-4)) {
      s.controls.main = 0;
      return;
    }
    point(s, unit(want));
    s.controls.main = Math.min(1, Math.min(a, aUse) / Math.max(1e-9, s.accelNow));
  }

  /** Point her along `want` (an acceleration, m/s^2, system axes) and set the throttle; in air never pushing down. */
  private thrust(want: Vec3, inAir: boolean): void {
    const s = this.ship, up = unit(s.r);
    const a = len(want);
    if (!(a > 1e-6) || !(s.accelNow > 0) || (inAir && dot(want, up) < 0)) {
      s.controls.main = 0;
      return;
    }
    point(s, unit(want));
    s.controls.main = Math.min(1, Math.min(a, this.aCap()) / s.accelNow);
  }

  /** The most her drive may push now, m/s^2: the load she is built for (AIR_RULES.gAxial, with a margin; out of the air too, for her crew) less what the air already puts on her. */
  private aCap(): number {
    const s = this.ship;
    const aero = s.airNow ? len(s.airNow.accel) : 0;
    return Math.max(0, Math.min(s.accelNow, loadCap(s) - aero));
  }

  /** The climb: straight up out of the thick air, then the linear-tangent law to the orbit. */
  private ascend(): void {
    const s = this.ship, b = this.body, mu = b.def.mu;
    const r = len(s.r), up = unit(s.r);
    const hor = unit(cross(this.n, up));
    const vr = dot(s.v, up), vh = dot(s.v, hor);
    const aMax = this.aCap();
    const g = mu / (r * r);
    if (this.phase === 'lift') {
      // Straight up (with the air's sideways speed kept) until clear of the thickest air.
      const bar = pressure(this.air, heightOver(b.def, s.r)) / 1e5;
      if (r - this.h0 > GIANT_PILOT.liftHeight && vr > GIANT_PILOT.liftRate && bar < GIANT_PILOT.liftBar) this.phase = 'ascent';
      point(s, up);
      s.controls.main = this.aCap() / Math.max(1e-9, s.accelNow);
      return;
    }
    const rt = this.orbitR, vt = Math.sqrt(mu / rt);
    if (this.phase === 'circularize' || vh >= vt - 0.5) {
      // The last of it: match the circular orbit where she is (no climb rate, the circular speed along the level).
      this.phase = 'circularize';
      const dv = sub(mul(hor, Math.sqrt(mu / r)), s.v), m = len(dv);
      if (m < 0.3) {
        s.controls.main = 0;
        s.setFree(false);
        this.phase = len(s.r) > airSafeRadius(b.def) ? 'orbit' : 'failed';
        if (this.phase === 'failed') this.why = 'Her orbit would touch the air';
        return;
      }
      point(s, unit(dv));
      s.controls.main = Math.min(aMax, m / GIANT_PILOT.step) / Math.max(1e-9, s.accelNow);
      return;
    }
    const tgo = Math.max(2, (vt - vh) / (0.95 * aMax));
    let ar = (2 * (rt - r - vr * tgo)) / (tgo * tgo) + g - (vh * vh) / r;
    const inAir = r < surfaceRadius(b.def, up) + this.air.top;
    if (inAir) ar = Math.max(ar, g - (vh * vh) / r + 2);
    ar = Math.max(-0.5 * aMax, Math.min(aMax, ar));
    const ah = Math.sqrt(Math.max(0, aMax * aMax - ar * ar));
    const dir = add(mul(up, ar), mul(hor, vh < vt ? ah : -ah * 0.2));
    point(s, unit(dir));
    // The last of it: no more than the speed still wanted.
    const full = aMax / Math.max(1e-9, s.accelNow);
    s.controls.main = full * (vh < vt ? Math.min(1, Math.max(0.05, (vt - vh) / (aMax * GIANT_PILOT.step) + Math.abs(ar) / aMax)) : 1);
  }

  /** Aero entry, 1: the torch burn that drops her periapsis into the air. */
  private deorbit(): void {
    const s = this.ship, b = this.body, mu = b.def.mu;
    const R1 = b.def.radius;
    const rp = R1 + heightOfBar(this.air, AERO.periBar);
    const el = elementsFromState(s.r, s.v, mu, s.t);
    const peri = el.a * (1 - el.e);
    if (peri <= rp || len(s.r) < R1 + this.air.top) {
      s.controls.main = 0;
      this.phase = 'entry';
      return;
    }
    // Retrograde (against her motion round the planet), at a rate that does not overshoot.
    point(s, mul(unit(s.v), -1));
    s.controls.main = Math.min(1, Math.max(0.05, (peri - rp) / 2e6));
  }

  /** Aero entry, 2: on her lift, banked by load and climb rate, until slow enough to fly the rest under power. */
  private entry(): void {
    const s = this.ship, b = this.body;
    const up = unit(s.r);
    const air = cross(bodyFrame(b, s.t).w, s.r);
    const rel = sub(s.v, air), V = len(rel);
    const inAir = len(s.r) < surfaceRadius(b.def, up) + this.air.top;
    s.controls.main = 0;
    if (!inAir) {
      s.setTrim(null);
      return;
    }
    if (V < AERO.handOver) {
      s.setTrim(null);
      this.point = { ...this.downrange(), bar: this.point?.bar ?? 1.2 };
      this.tPoint = s.t;
      this.phase = 'descent';
      return;
    }
    const vr = dot(rel, up);
    const gNow = this.lastG;
    // Lift up (sigma 0) while she sinks or the load builds; once climbing back out, lift turned aside in proportion.
    const sigma = gNow > AERO.gMax || vr < 0 ? 0 : Math.min(Math.PI / 2, (vr / (0.01 * V)) * (Math.PI / 2));
    s.setTrim(liftTrim(trimAlpha(AERO.ld), sigma));
  }

  // ---------------------------------------------------------------- helpers

  private lastG = 0;
  private tPrev = -Infinity;
  /** The descent's last figures (for readouts): along the ground and straight-line distance to the point, the aim's height over it, m; speed against it, m/s. */
  look = { along: 0, d: 0, aimUp: 0, vRel: 0 };

  /**
   * The point now: it rides the air at its level, the planet's turning and the
   * zonal wind there (eastward u(h), so its longitude moves at u / R), as a
   * floating station there does.
   */
  target(t: number): { r: Vec3; v: Vec3 } {
    if (this.deck) {
      // The gate, straight over her spot.
      const gate = (tt: number) => { const S = this.spotAt(tt); return add(S.r, mul(S.up, DECK.gate)); };
      return { r: gate(t), v: sub(gate(t + 0.5), gate(t - 0.5)) };
    }
    const P = this.point!, hT = heightOfBar(this.air, P.bar);
    const u = zonalWind(this.air, hT), R = this.body.def.radius + hT;
    const at = (tt: number) => stillAir(this.body, P.lat, P.lon + ((u / R) * (tt - this.tPoint) * 180) / Math.PI, hT, tt).r;
    // Its velocity as it moves (the turning and the drift together).
    const a = at(t - 0.5), b = at(t + 0.5);
    return { r: at(t), v: sub(b, a) };
  }
  /** When the point's longitude was given. */
  tPoint = 0;

  /** Two-mode drive: the torch, except within a floating station's keep-out (wet). */
  private torchOrWet(): void {
    const s = this.ship;
    if (!s.dual) return;
    const held = s.torchGuard?.(s.r, s.parent) ?? null;
    if (held && s.dual.mode === 'torch') s.setDriveMode('wet');
    else if (!held && s.dual.mode === 'wet') s.setDriveMode('torch');
  }

  /** Where her track meets the point's level, ahead by the distance she needs to stop from her speed over the air. */
  private downrange(): { lat: number; lon: number } {
    const s = this.ship, b = this.body;
    const f = bodyFrame(b, s.t);
    const air = cross(f.w, s.r);
    const rel = sub(s.v, air), up = unit(s.r);
    const vh = sub(rel, mul(up, dot(rel, up)));
    const aB = Math.max(2, GIANT_PILOT.farShare * Math.min(s.accelNow, loadCap(s)));
    const D = this.aero ? 0 : dot(vh, vh) / (2 * aB);
    const ang = D / len(s.r);
    const dir = len(vh) > 1 ? unit(vh) : unit(cross(f.z, up));
    const p = add(mul(up, Math.cos(ang)), mul(dir, Math.sin(ang)));
    const x = dot(p, f.x), y = dot(p, f.y), z = dot(p, f.z);
    return { lat: (Math.asin(Math.max(-1, Math.min(1, z))) * 180) / Math.PI, lon: (Math.atan2(y, x) * 180) / Math.PI };
  }

  private account(tank0: { torch: { kg: number }; wet: { kg: number } } | null, dv0: number, mode: string | undefined): void {
    const s = this.ship, F = this.fig;
    const dv = Math.max(0, s.dvSpent - dv0);
    if (mode === 'wet') F.dvWet += dv;
    else F.dvTorch += dv;
    const t = s.tanks;
    if (t && tank0) {
      F.waterKg = Math.max(0, this.tanks0.water - t.torch.kg);
      F.hydrogenKg = Math.max(0, this.tanks0.hydrogen - t.wet.kg);
    }
    // The load: what is not gravity in her change of speed.
    const dt = Math.max(1e-6, s.t - this.tPrev);
    if (this.vPrev && dt <= 2 * GIANT_PILOT.step) {
      const g = mul(unit(s.r), -this.body.def.mu / dot(s.r, s.r));
      const a = sub(mul(sub(s.v, this.vPrev), 1 / dt), g);
      this.lastG = len(a) / G0;
      F.peakG = Math.max(F.peakG, this.lastG);
    }
    this.vPrev = { ...s.v };
    this.tPrev = s.t;
    const h = s.airNow?.heat;
    const heat = h ? Math.max(h.tail, h.nose, h.belly, h.side) : 0;
    F.peakHeat = Math.max(F.peakHeat, heat);
    F.heatLoad += heat * Math.min(dt, 2 * GIANT_PILOT.step);
    F.ablator = Math.max(0, this.abl0 - s.skin.abl);
    F.time = s.t - this.t0;
  }

  private fail(why: string): void {
    this.why = why;
    this.phase = 'failed';
    this.ship.controls.main = 0;
  }
}

/** The most load the autopilot puts on her under power, m/s^2: her crew's limit, or her structure's (with a margin) if lower. */
function loadCap(s: Ship): number {
  return Math.min(GIANT_PILOT.crewG, GIANT_PILOT.load * (s.aero?.gAxial ?? AIR_RULES.gAxial)) * G0;
}

/** The lowest radius on the straight line from a to b, m. */
function chordLow(a: Vec3, b: Vec3): number {
  const d = sub(b, a), L2 = dot(d, d);
  const s = L2 > 0 ? Math.max(0, Math.min(1, -dot(a, d) / L2)) : 0;
  return len(add(a, mul(d, s)));
}

/** Her nose (+X: the drive pushes her this way) along x, her +Z as near the world's +Z as may be. */
function point(s: Ship, x: Vec3): void {
  const ref = Math.abs(x.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0);
  const y = unit(cross(ref, x));
  const z = cross(x, y);
  s.q = qFromAxes(x, y, z);
  s.w.x = s.w.y = s.w.z = 0;
}

