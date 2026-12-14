// The player's fleet: every ship she owns or has hired, one of them flown
// (active, the "cockpit": main.ts's one `ship`, with the camera and HUD), the
// others left where they are. Pure, DOM-free.
//
// Real physics for the ones not flown: each keeps her own Ship and is moved on
// every frame (advance): coasting on her Kepler rails, carried round by the
// station she is docked at or the ground she stands on, or clamped to her
// rock. Nothing is frozen. A lander riding a host's cradle moves with the host,
// and her mass is counted in the host's drive and tanks.
//
// Switching keeps main.ts's `ship` object as the cockpit: the two ships'
// states are exchanged (snapshot and restore, with each class's build and
// figures), so everything that holds the cockpit (the autopilots, the panels,
// the views) carries on with the ship now flown. The purse is shared; each
// ship's hold and fittings travel with her (economy.account holds the flown
// ship's; the others are kept here).
//
// Switching away from a ship under power (a burn firing, the throttle open,
// the autopilots flying her) is refused: the simplest honest rule. Planned
// burns are kept but disarmed, and a ship in free flight goes on her rails
// (the same gravity, solved exactly); one that cannot (inside a habitat's air,
// or on a path into the ground over known relief) cannot be left.
import { elementsFromState, vec3, type Vec3 } from './kepler';
import { qFromAxes, qmul, qrotate } from './quat';
import { Ship, type ShipSnapshot } from './ship';
import type { Body } from './system';
import { CAPTURE, portOf, stationPorts } from './docking';
import { REACTION_MAX, SIGN_ON_FEE, caloricFraction, cargoMass, dvSpentAt, goodById, landerWaterQuote, type Account, type CargoLot, type Economy, type GoodId, type WaterQuote } from './trade';
import { offsetLatLon, type Landed } from './surface';
import { fittedMass, gearById } from './mining';
import { armsResale, armsState, cleanArms } from './arms';
import { grappleById, rockMass } from './grapple';
import { SHIP_CLASSES, applyClassLoad, fitClass, isClassId, massNow, propellantOf, resaleOf, type ClassId } from './shipclass';
import { CRADLE, slotOrigin, slotsOf, type CradleSlot } from './cradles';
import { hullFor, hullWithRiders, type HullSphere } from './hulls';
import { portClear, type Lying } from './shiphit';
import { isAirWreck } from './aero';
import { cleanPrize, cleanSail, cleanTow, courtValue, crewRefusal, fullComplement, handsAboard, type PrizeInfo, type SailOrder, type TowAttach } from './prize';
import { minCrew, towPush } from './boarding';
import type { Quat } from './quat';

export { CRADLE, type CradleSlot } from './cradles';

/** A ship's hold and fittings. */
export interface Stores {
  holdCapacity: number;
  hold: CargoLot[];
  gear: string | null;
  grapple: string | null;
  /** Fitted arms (sim/arms.ts): hardpoint id to item id. Saves before version 6 have none. */
  arms: Record<string, string>;
}

/** A lander hired from a station: where from, the day rate, and since when (home clock, s). */
export interface Hire {
  station: string;
  rate: number;
  since: number;
}

export interface FleetShip {
  /** Unique within the fleet, kept in saves. */
  id: string;
  name: string;
  cls: ClassId;
  ship: Ship;
  /** Hold and fittings while not flown (the flown ship's are economy.account's). */
  stores: Stores;
  /** The ship whose cradle she rides, by id; null if free. */
  carriedBy: string | null;
  /** Which of her host's cradle slots (sim/cradles.ts), by index; null if free. */
  slot: number | null;
  hire: Hire | null;
  /** Water in her lander tanks, tonnes (her class's landerWater is the most; 0 for a class with none). Real mass, like cargo. */
  water: number;
  /** Water in her bulk tanks (a whaler's harvest), tonnes (her class's waterTanks is the most). Real mass, like cargo. Unset: none. */
  bulk?: number;
  /** Stage P3 (sim/prize.ts): set while she is a prize not yet condemned or kept. */
  prize?: PrizeInfo | null;
  /** Hands aboard (unset: her full complement, her class's crew and prize-crew berths). */
  hands?: number | null;
  /** In tow: riding the bow of another fleet ship (the boarding clamp). */
  tow?: TowAttach | null;
  /** Sailing by herself to a station under a prize crew. */
  sail?: SailOrder | null;
}

export interface FleetShipSnap {
  id: string;
  name: string;
  cls: ClassId;
  /** Null for the flown ship (she is the save's `ship`). */
  ship: ShipSnapshot | null;
  /** Null for the flown ship (hers are the economy's). */
  stores: Stores | null;
  carriedBy: string | null;
  /** Her host's cradle slot. Saves made before the barque (one cradle, the Packet's) have none: slot 0. */
  slot?: number | null;
  hire: Hire | null;
  /** Water in her lander tanks, tonnes. Version 8 on; older saves have none (empty tanks). */
  water?: number;
  /** Water in her bulk tanks (a whaler's), tonnes. Saves made before the whaler have none (empty tanks). */
  bulk?: number;
  /** Version 14 (stage P3): a prize's record, hands aboard if set, a tow, a prize crew's voyage. Older saves have none. */
  prize?: PrizeInfo | null;
  hands?: number | null;
  tow?: TowAttach | null;
  sail?: SailOrder | null;
}

export interface FleetSnap {
  active: number;
  seq: number;
  ships: FleetShipSnap[];
}

/** Where a carried ship's origin sits in the host's axes: her port face on the slot's (default: the Packet's cradle). */
export function cradleOrigin(cls: ClassId, slot: CradleSlot = CRADLE, out = vec3()): Vec3 {
  return slotOrigin(slot, SHIP_CLASSES[cls].port.pos, out);
}

/** How a lander's port sits against a host's cradle. */
export interface CradleApproach {
  host: FleetShip;
  /** Which of her slots, by index, and the slot. */
  slot: number;
  cradle: CradleSlot;
  /** Port to port, m. */
  range: number;
  /** Speed of one port against the other, m/s, and of approach along the cradle's axis (positive closing). */
  speed: number;
  closing: number;
  /** Between her port's axis and straight into the cradle, degrees. */
  angle: number;
}

const DAY = 86400;
const cross = (a: Vec3, b: Vec3): Vec3 => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const accountOf = (s: Stores): Account => ({ credits: 0, ...s });
const copyStores = (s: Stores): Stores => ({ holdCapacity: s.holdCapacity, hold: s.hold.map((l) => ({ ...l })), gear: s.gear ?? null, grapple: s.grapple ?? null, arms: { ...(s.arms ?? {}) } });
const emptyStores = (cls: ClassId): Stores => ({ holdCapacity: SHIP_CLASSES[cls].holdTonnes, hold: [], gear: null, grapple: null, arms: {} });
const cr = (n: number) => `${Math.round(n).toLocaleString('en-GB')} cr`;

/** A ship's build and figures, which a snapshot does not hold. */
interface Build {
  accel: number; heatSink: number; dvCapacity: number; exhaustVelocity: number; clampMass: number;
  grapple: Ship['grapple'];
}

export interface Deal { ok: boolean; reason?: string; credits: number; index?: number }

/** Where a ship lies with a market to sign on hands at (a station she is docked at, a base she stands at). */
export interface CrewPort { id: string; name: string }

/** Signing on or paying off hands: how many, the fee per hand and the whole cost, and her hands after. */
export interface CrewDeal extends Deal { hands: number; fee: number; n: number }

/** A ship's people, for the panels and hooks. */
export interface CrewInfo {
  name: string;
  /** Hands aboard now; the fewest she sails with; her full complement (crew and prize-crew berths). */
  hands: number; min: number; full: number;
  /** Where she can sign on hands now (null: nowhere), and the fee per hand there. */
  port: string | null; fee: number;
  /** Why she cannot sail for want of hands, or null. */
  short: string | null;
}

/** Scrapping a wreck by salvage contract: her scrap value less the yard's fee for fetching her, credits. */
export interface ScrapDeal extends Deal { value: number; fee: number; distance: number }

/**
 * Wrecks (owner, 2026-12-12). A yard buys a wreck for scrap at SCRAP_SHARE of
 * her class's new price: a wreck has nothing left worth a refit, only metal
 * and parts, so there is no further scaling by hull (it is 0). Nobody can
 * tow a wreck in yet, so a yard fetches her itself, by salvage contract, for
 * a fee growing with the straight-line distance from the yard to her now:
 *   fee = SALVAGE_FEE * sqrt(distance / 384,400 km)
 * the square root because a recovery's cost grows more with the delta-v of
 * the trip than with its length. A wreck at the yard's own doors costs a few
 * credits; one on the Moon, from High Dock, 2,000 cr; one on Mars about
 * 28,000 to 62,000 cr as the planets move. The yard pays the difference, or
 * the player does when the fee is the larger.
 */
export const SCRAP_SHARE = 0.07;
export const SALVAGE_FEE = 2000;
const LUNAR_DISTANCE = 384_400e3;
/**
 * A wrecked hired ship: the yard's damage charge, a set share of her class's
 * new price, settles the hire in full (the day rate included). Paid at any
 * yard, or taken automatically at the next dock.
 */
export const WRECK_HIRE_SHARE = 0.5;

/** Refuelling a carried lander from her host's hold. */
export interface HoldRefuel {
  ok: boolean;
  reason?: string;
  /** Water out of the host's hold into her tanks, tonnes. */
  tonnes: number;
  /** Caloric drawn from the host's own tanks, tonnes. */
  caloricTonnes: number;
  /** Her tanks before and after, fraction by mass. */
  from: number;
  to: number;
  /** Of `tonnes`: out of the host's lander water tanks, and out of her hold (the tanks first). */
  fromTanks: number;
  fromHold: number;
}

/** How far from a landed host's axis a ship torn off (or set down off) her cradle comes to rest, m. */
export const SET_DOWN_OFF = 30;
/** Hull lost by a host landed by hand with a ship on her cradle: the pylon torn out of the keel, and the strike. */
export const CRADLE_TEAR_DAMAGE = 0.1;

export class Fleet {
  ships: FleetShip[];
  active = 0;
  private seq = 1;
  /** More load in a ship's hold that the fleet does not keep itself, tonnes: the rovers aboard her (sim/rovers.ts). */
  extraLoad: ((fs: FleetShip) => number) | null = null;
  /**
   * Where a ship lies with a market (main.ts: the station she is docked at, or
   * the base whose pad or hard standing she stands on), or null. Unset: the
   * station she is docked at (stationOf), any station.
   */
  portOf: ((fs: FleetShip) => CrewPort | null) | null = null;
  /** The fee per hand signed on at a port, credits (main.ts: sim/trade.ts signOnFee). */
  feeAt: (portId: string) => number = () => SIGN_ON_FEE;

  /**
   * `cockpit` is the flown ship (main.ts's `ship`), of class `cls`; `account`
   * the economy's account now (it is replaced when a save loads); `body`
   * turns an id into a body (throwing if there is none).
   */
  constructor(
    cockpit: Ship,
    private readonly account: () => Account,
    private readonly body: (id: string) => Body,
    cls: ClassId = 'packet',
    name = SHIP_CLASSES[cls].name,
  ) {
    this.ships = [{ id: 's1', name, cls, ship: cockpit, stores: emptyStores(cls), carriedBy: null, slot: null, hire: null, water: 0 }];
    fitClass(cockpit, SHIP_CLASSES[cls]);
  }

  get current(): FleetShip {
    return this.ships[this.active];
  }

  get cockpit(): Ship {
    return this.current.ship;
  }

  byId(id: string): FleetShip | undefined {
    return this.ships.find((s) => s.id === id);
  }

  indexOf(id: string): number {
    return this.ships.findIndex((s) => s.id === id);
  }

  /** A ship's hold and fittings: the account's for the flown one. */
  storesOf(fs: FleetShip): Stores {
    if (fs === this.current) {
      const a = this.account();
      return { holdCapacity: a.holdCapacity, hold: a.hold, gear: a.gear, grapple: a.grapple ?? null, arms: a.arms ?? {} };
    }
    return fs.stores;
  }

  /** What she carries beyond her dry mass, tonnes: hold, fittings, lander water, bulk water, and any ship on her cradle. */
  loadOf(fs: FleetShip): number {
    const st = accountOf(this.storesOf(fs));
    return cargoMass(st) + fittedMass(st) + (fs.water ?? 0) + (fs.bulk ?? 0) + this.carriedMass(fs) + (this.extraLoad?.(fs) ?? 0);
  }

  /** The mass of the ships riding on her cradles, tonnes (propellant aboard included). */
  carriedMass(host: FleetShip): number {
    let m = 0;
    for (const c of this.ships) {
      if (c.carriedBy !== host.id) continue;
      const st = accountOf(this.storesOf(c));
      m += massNow(SHIP_CLASSES[c.cls], cargoMass(st) + fittedMass(st) + (c.water ?? 0) + (this.extraLoad?.(c) ?? 0), c.ship.propellant);
    }
    return m;
  }

  /** Ships on her cradles. */
  carried(host: FleetShip): FleetShip[] {
    return this.ships.filter((c) => c.carriedBy === host.id);
  }

  /** Her cradle slots (none for a ship that carries nothing). */
  static slots(host: FleetShip): readonly CradleSlot[] {
    return slotsOf(host.cls);
  }

  /** Who rides on her slot k, if anyone. */
  onSlot(host: FleetShip, k: number): FleetShip | undefined {
    return this.ships.find((c) => c.carriedBy === host.id && (c.slot ?? 0) === k);
  }

  /** Her first free slot that takes a ship of class cls (skipping `except`, a ship already on one), or null. */
  freeSlot(host: FleetShip, cls: ClassId, except?: FleetShip): number | null {
    const slots = Fleet.slots(host);
    for (let k = 0; k < slots.length; k++) {
      if (!slots[k].accepts.includes(cls)) continue;
      const on = this.onSlot(host, k);
      if (!on || on === except) return k;
    }
    return null;
  }

  /** The slot a carried ship rides on (her host's), or null. */
  slotOf(fs: FleetShip): CradleSlot | null {
    const host = fs.carriedBy ? this.byId(fs.carriedBy) : undefined;
    return host ? Fleet.slots(host)[fs.slot ?? 0] ?? null : null;
  }

  /** Her cradles in words, one per slot: "1 Pinnace 1", "2 free (lighter)". Empty for a ship with none. */
  cradleLine(host: FleetShip): string {
    return Fleet.slots(host).map((sl, k) => {
      const on = this.onSlot(host, k);
      return `${k + 1} ${on ? on.name : `free (${sl.accepts.map((c) => SHIP_CLASSES[c].name.toLowerCase()).join(', ')})`}`;
    }).join(', ');
  }

  /** A clamped rock's mass, kg. */
  static rockKg(s: Ship): number {
    const r = s.clampedTo;
    return r ? rockMass(r) : 0;
  }

  /** Her load has changed (cargo, fittings, a ship on or off her cradle): new figures, the same propellant. */
  reload(fs: FleetShip): void {
    this.markCradles();
    const st = this.storesOf(fs);
    fs.ship.grapple = SHIP_CLASSES[fs.cls].fits.grapple ? grappleById(st.grapple) : null;
    fs.ship.heatSink = armsState(fs.cls, st.arms ?? {}).sink; // a heat sink fitted (sim/heat.ts)
    const tow = this.towFigures(fs);
    applyClassLoad(fs.ship, SHIP_CLASSES[fs.cls], this.loadOf(fs), Fleet.rockKg(fs.ship) + tow.kg, tow.cap);
  }

  /** Just restored (dvSpent saved with this load): her build and figures, converting nothing. */
  refit(fs: FleetShip): void {
    const st = this.storesOf(fs);
    const tow = this.towFigures(fs);
    fitClass(fs.ship, SHIP_CLASSES[fs.cls], this.loadOf(fs), Fleet.rockKg(fs.ship) + tow.kg, tow.cap);
    fs.ship.grapple = SHIP_CLASSES[fs.cls].fits.grapple ? grappleById(st.grapple) : null;
    fs.ship.heatSink = armsState(fs.cls, st.arms ?? {}).sink;
  }

  // ------------------------------------------------------------ time

  /**
   * Move every ship not flown on to time t (the flown one is main.ts's to
   * move). Carried ships last, with their hosts. A host that has come down on
   * her legs with a ship on her cradle (by hand: the autopilots refuse) tears
   * it off (tearOff); returns the news of that, if any.
   */
  advance(t: number): string[] {
    for (const fs of this.ships) if (fs !== this.current && !fs.carriedBy && !fs.tow && !fs.sail) fs.ship.advance(t);
    for (const fs of this.ships) if (fs.tow) this.rideTow(fs);
    const news: string[] = [];
    for (const fs of this.ships) {
      if (!fs.carriedBy) continue;
      const host = this.byId(fs.carriedBy);
      if (host && Fleet.standing(host.ship)) news.push(this.tearOff(fs, host));
      else if (host && Fleet.ridersLost(host.ship)) {
        const m = this.lostWith(fs, host);
        if (m) news.push(m);
      } else this.ride(fs);
    }
    this.markCradles();
    return news;
  }

  /** Each ship's `carrying`: the name of a ship on her cradle, or null (the surface autopilots refuse while set). */
  markCradles(): void {
    for (const fs of this.ships) fs.ship.carrying = this.carried(fs)[0]?.name ?? null;
    this.markCrew();
  }

  /** Each ship's `shortHanded`: why she cannot sail for want of hands, or null (a wreck: null). */
  markCrew(): void {
    for (const fs of this.ships) fs.ship.shortHanded = this.crewShort(fs);
  }

  /** Standing on her legs on a world's ground (not clamped nose-first to a rock, not docked). */
  static standing(s: Ship): boolean {
    return !!s.landed && !s.landed.clamped;
  }

  /** Put a carried ship where her host's cradle has her now. */
  ride(fs: FleetShip): void {
    const host = this.byId(fs.carriedBy!)?.ship, slot = this.slotOf(fs);
    if (!host || !slot) return;
    const s = fs.ship, o = cradleOrigin(fs.cls, slot);
    const d = qrotate(host.q, o, vec3());
    // The cradle moves with her turn as well as her motion: v + q (w x o).
    const spin = qrotate(host.q, cross(host.w, o), vec3());
    s.parent = host.parent;
    s.t = host.t;
    s.r.x = host.r.x + d.x; s.r.y = host.r.y + d.y; s.r.z = host.r.z + d.z;
    s.v.x = host.v.x + spin.x; s.v.y = host.v.y + spin.y; s.v.z = host.v.z + spin.z;
    s.q = qmul(host.q, slot.q);
    s.w.x = s.w.y = s.w.z = 0;
    s.docked = null;
    s.landed = null;
    s.free = false;
    s.burn = null;
    s.armed = false;
    s.el = elementsFromState(s.r, s.v, s.parent.def.mu, s.t);
  }

  // ------------------------------------------------------------ switching

  /** Why this ship cannot be left to herself now, or null. A wreck can always be left. */
  static leaveRefusal(s: Ship): string | null {
    if (s.crashed) return null;
    if (s.burn) return 'Her drive is firing: wait for the burn to end';
    if (s.controls.main > 0) return 'Her throttle is open: cut it first (x)';
    if (s.free && s.habitat) return `She is flying in ${s.habitat.def.name}'s air: land or fly out first`;
    return null;
  }

  /**
   * Fly ship i instead. Returns why not, or null. The ship left keeps her
   * state; burns planned for her are kept but disarmed; free flight goes on
   * her rails if it can. (main.ts refuses too while an autopilot has her.)
   */
  switchTo(i: number): string | null {
    const to = this.ships[i];
    if (!to) return 'No such ship';
    if (i === this.active) return null;
    if (to.tow) return to.tow.port
      ? `${to.name} is docked with ${this.byId(to.tow.by)?.name ?? 'another ship'}: undock first (u)`
      : `${to.name} is in tow of ${this.byId(to.tow.by)?.name ?? 'another ship'}: hand her over at a station, or let go of her first`;
    if (to.sail) return `${to.name} is sailing for ${to.sail.toName} under her prize crew`;
    // Short-handed: she may be boarded where hands can be signed on (a station, a base with a market),
    // but cannot sail from there until she has them (ship.shortHanded; main.ts crewHold). Elsewhere a prize crew first.
    if (!to.ship.crashed && !this.portFor(to)) {
      const few = this.crewShort(to);
      if (few) return few;
    }
    if (to.carriedBy) {
      // Riding a sound host: launch her first. Riding a wreck: she is taken off it (launched, or stowed at the wreck's station) and flown.
      const host = this.byId(to.carriedBy);
      if (!host?.ship.crashed) return `${to.name} is on ${host?.name ?? 'her host'}'s cradle: launch her first`;
      const off = this.offWreck(i);
      if (off) return off;
    }
    const from = this.current, cockpit = from.ship, other = to.ship;
    if (!from.carriedBy) {
      const no = Fleet.leaveRefusal(cockpit);
      if (no) return no;
      if (cockpit.free && !cockpit.crashed) {
        cockpit.setFree(false);
        if (cockpit.free) return 'She is on a path into the ground: she cannot be left in free flight';
      }
    }
    const k = cockpit.controls;
    k.thrust.x = k.thrust.y = k.thrust.z = k.torque.x = k.torque.y = k.torque.z = 0;
    k.main = 0;
    cockpit.armed = false;
    cockpit.matchSpin = null;
    // Exchange the two states: the cockpit object stays the flown ship.
    const a = this.take(cockpit), b = this.take(other);
    this.put(cockpit, b, to.cls);
    this.put(other, a, from.cls);
    other.groundOf = cockpit.groundOf;
    other.frameOf = cockpit.frameOf;
    other.obstacle = cockpit.obstacle;
    other.judge = cockpit.judge;
    from.ship = other;
    to.ship = cockpit;
    // Holds and fittings: the account carries the flown ship's.
    const acc = this.account();
    from.stores = copyStores({ holdCapacity: acc.holdCapacity, hold: acc.hold, gear: acc.gear, grapple: acc.grapple ?? null, arms: acc.arms ?? {} });
    const st = copyStores(to.stores);
    acc.holdCapacity = st.holdCapacity;
    acc.hold = st.hold;
    acc.gear = st.gear;
    acc.grapple = st.grapple;
    acc.arms = st.arms;
    this.active = i;
    if (from.carriedBy) this.ride(from);
    this.markCradles();
    return null;
  }

  private take(s: Ship): { snap: ShipSnapshot; build: Build; touchdown: Ship['touchdown'] } {
    return {
      snap: s.snapshot(),
      build: { accel: s.accelRated, heatSink: s.heatSink, dvCapacity: s.dvCapacity, exhaustVelocity: s.exhaustVelocity, clampMass: s.clampMass, grapple: s.grapple },
      touchdown: s.touchdown,
    };
  }

  /** Give ship object s the state taken from a ship of class cls: her class's build, then her exact figures. */
  private put(s: Ship, x: ReturnType<Fleet['take']>, cls: ClassId): void {
    s.restore(x.snap, this.body);
    fitClass(s, SHIP_CLASSES[cls]);
    s.gear = x.snap.gear ?? false;
    Object.assign(s, x.build);
    s.touchdown = x.touchdown;
    s.pushNote = null;
  }

  // ------------------------------------------------------------ yards

  /** A free port at a station (none of the fleet's ships docked at it), or null; at a carrier, a great berth for a ship that needs one. */
  /**
   * A free port at a station for a ship of hull `me` (her hull and her own
   * port, ship axes): none of the fleet's ships docked at it, and her hull
   * clear of every ship lying at the station (the fleet's, and `others`, such
   * as NPCs) by DOCK_CLEAR at any roll (sim/shiphit.ts portClear). Without
   * `me`, only the port itself must be free.
   */
  freePort(station: Body, great = false, me?: { hull: readonly HullSphere[]; port: Vec3 }, others: readonly Lying[] = []): { pos: Vec3; axis: Vec3 } | null {
    const used: Vec3[] = [];
    const lying: Lying[] = [...others];
    for (const fs of this.ships) {
      const d = fs.ship.docked;
      if (!d || d.station !== station) continue;
      const tip = qrotate(fs.ship.q, portOf(fs.ship).pos, vec3());
      used.push(vec3(d.offset.x + tip.x, d.offset.y + tip.y, d.offset.z + tip.z));
      if (!d.q) lying.push({ origin: d.offset, q: fs.ship.q, hull: this.hullOf(fs) }); // (a turning visitor's ports are not checked)
    }
    for (const p of stationPorts(station)) {
      if (great && p.great === false) continue;
      if (used.some((u) => Math.hypot(u.x - p.pos.x, u.y - p.pos.y, u.z - p.pos.z) < 5)) continue;
      if (me && !portClear(p, me.hull, me.port, lying)) continue;
      return p;
    }
    return null;
  }

  /** Her hull as other ships and stations meet it: her class's, with the ships on her cradles (sim/hulls.ts). */
  hullOf(fs: FleetShip): readonly HullSphere[] {
    const riders: { cls: string; slot: CradleSlot; port: Vec3 }[] = [];
    for (const c of this.ships) {
      if (c.carriedBy !== fs.id) continue;
      const slot = this.slotOf(c);
      if (slot) riders.push({ cls: c.cls, slot, port: SHIP_CLASSES[c.cls].port.pos });
    }
    return hullWithRiders(fs.cls, riders);
  }

  /** What a new ship of class cls needs clear at a port. */
  static shapeOf(cls: ClassId): { hull: readonly HullSphere[]; port: Vec3 } {
    return { hull: hullFor(cls), port: SHIP_CLASSES[cls].port.pos };
  }

  /** Dock a ship outright at a (still) station's port, latched square: for yards, and for test scripts. */
  static dockAt(s: Ship, station: Body, port: { pos: Vec3; axis: Vec3 }): void {
    s.place(station.parent!, { ...s.r }, { ...s.v }, s.t);
    const nose = vec3(-port.axis.x, -port.axis.y, -port.axis.z);
    const ref = Math.abs(nose.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
    const side = cross(ref, nose);
    const m = Math.hypot(side.x, side.y, side.z);
    side.x /= m; side.y /= m; side.z /= m;
    const up = cross(nose, side);
    s.q = qFromAxes(nose, side, up);
    const tip = qrotate(s.q, portOf(s).pos, vec3());
    s.dock(station, vec3(port.pos.x - tip.x, port.pos.y - tip.y, port.pos.z - tip.z));
  }

  /** Make a new ship of class cls docked at a station's free port (tanks full, hull sound). */
  private berth(cls: ClassId, station: Body, port: { pos: Vec3; axis: Vec3 }, t: number): Ship {
    const s = new Ship(station.parent!, { ...station.def.elements! }, t);
    const c = SHIP_CLASSES[cls];
    s.port = c.port;
    Fleet.dockAt(s, station, port);
    const cockpit = this.cockpit;
    s.groundOf = cockpit.groundOf;
    s.frameOf = cockpit.frameOf;
    s.obstacle = cockpit.obstacle;
    s.judge = cockpit.judge;
    fitClass(s, c);
    s.dvSpent = 0;
    return s;
  }

  private add(cls: ClassId, ship: Ship, hire: Hire | null): FleetShip {
    const n = this.ships.filter((s) => s.cls === cls).length + 1;
    do this.seq++; while (this.byId(`s${this.seq}`));
    const id = `s${this.seq}`;
    const fs: FleetShip = { id, name: `${SHIP_CLASSES[cls].name} ${n}`, cls, ship, stores: emptyStores(cls), carriedBy: null, slot: null, hire, water: 0 };
    this.ships.push(fs);
    return fs;
  }

  /** The flown ship, if she is docked at this station with a free cradle slot that takes class cls. */
  private freeCradleHere(station: Body, cls: ClassId): FleetShip | null {
    const h = this.current;
    if (h.ship.docked?.station !== station) return null;
    return this.freeSlot(h, cls) !== null ? h : null;
  }

  /** Why a yard at this station does not build ships of class cls, or null. */
  static yardRefusal(cls: ClassId, station: Body): string | null {
    const c = SHIP_CLASSES[cls], min = c.yardMinRadius;
    if (c.prizeOnly) return c.prizeOnly;
    if (min && station.def.radius < min) return `${station.def.name}'s yard is too small to build a ${c.name.toLowerCase()}: only stations ${min / 1e3} km across and more do`;
    if (c.yards && !c.yards.includes(station.def.id)) return `${station.def.name}'s yard does not build them: ${c.yardNote ?? `${c.name}s are built elsewhere`}`;
    return null;
  }

  /**
   * Buy a new ship at the station the flown ship is docked at (commit false:
   * just quote). It starts docked at a free port there, or, a lander with the
   * flown ship's cradle free, on the cradle.
   */
  buy(cls: ClassId, station: Body, t: number, yard: boolean, commit = true): Deal {
    if (!isClassId(cls)) return { ok: false, reason: `No such class: ${String(cls)}`, credits: 0 };
    const c = SHIP_CLASSES[cls], a = this.account();
    const no = (reason: string): Deal => ({ ok: false, reason, credits: c.price });
    if (!yard) return no(`No shipyard at ${station.def.name}`);
    if (c.wings) return no(Fleet.WORLD_BOUND(c.name));
    const small = Fleet.yardRefusal(cls, station);
    if (small) return no(small);
    if (c.price > a.credits) return no(`A ${c.name} costs ${cr(c.price)}; you have ${cr(a.credits)}`);
    const host = c.cradleRefusal === null ? this.freeCradleHere(station, cls) : null;
    const port = host ? null : this.freePort(station, !!c.greatBerth, Fleet.shapeOf(cls));
    if (!host && !port) return no(`No free berth at ${station.def.name}`);
    if (!commit) return { ok: true, credits: c.price };
    a.credits -= c.price;
    const fs = this.add(cls, this.berth(cls, station, port ?? stationPorts(station)[0], t), null);
    if (host) this.mount(fs, host, this.freeSlot(host, cls)!);
    return { ok: true, credits: c.price, index: this.ships.indexOf(fs) };
  }

  /**
   * Hire a lander (a pinnace by default, or a lighter) from a station, paid by
   * the day when she is handed back. A pinnace starts on the flown ship's free
   * cradle if she is docked here; a lighter, too big for one, at a free port.
   */
  hire(station: Body, t: number, yard: boolean, commit = true, cls: ClassId = 'lander'): Deal {
    const c = SHIP_CLASSES[cls], a = this.account(), rate = c?.hirePerDay ?? 0;
    const no = (reason: string): Deal => ({ ok: false, reason, credits: rate });
    if (!c || c.hirePerDay === null) return no(`No ${c?.name ?? String(cls)} for hire anywhere: buy one`);
    if (!yard) return no(`No landers for hire at ${station.def.name}`);
    if (c.wings) return no(Fleet.WORLD_BOUND(c.name));
    if (a.credits < 3 * rate) return no(`Hire is ${cr(rate)} a day, settled on return; the yard wants to see ${cr(3 * rate)}`);
    const host = c.cradleRefusal === null ? this.freeCradleHere(station, cls) : null;
    const port = host ? null : this.freePort(station, false, Fleet.shapeOf(cls));
    if (!host && !port) return no(`No free berth at ${station.def.name}`);
    if (!commit) return { ok: true, credits: rate };
    const fs = this.add(cls, this.berth(cls, station, port ?? stationPorts(station)[0], t), { station: station.def.id, rate, since: t });
    fs.name = `${station.def.name} ${c.name.toLowerCase()}`;
    if (host) this.mount(fs, host, this.freeSlot(host, cls)!);
    return { ok: true, credits: rate, index: this.ships.indexOf(fs) };
  }

  /** Why a station's yard has no winged craft. */
  static WORLD_BOUND = (name: string) => `A ${name.toLowerCase()} is a craft of one world's air: bought or hired at its bases and floating stations, where she can fly`;

  /**
   * Buy (or, with `hire`, hire) a world-bound craft (a class with `wings`)
   * at a base or float where the flown ship stands: she starts parked at
   * `at` on the same world (main.ts picks the spot: a strip's end or a free
   * pad). `refusal` is why she cannot fly there (sim/strips.ts
   * wingSiteRefusal), or null. Commit false: just quote.
   */
  buyLanded(cls: ClassId, body: Body, at: Landed, place: { id: string; name: string }, refusal: string | null, t: number, commit = true, hire = false): Deal {
    const c = SHIP_CLASSES[cls], a = this.account(), rate = c?.hirePerDay ?? 0;
    const price = hire ? rate : c?.price ?? 0;
    const no = (reason: string): Deal => ({ ok: false, reason, credits: price });
    if (!c || !c.wings) return no(`${c?.name ?? String(cls)}s are not sold at bases`);
    if (refusal) return no(`No ${c.name.toLowerCase()}s here: ${refusal}`);
    if (hire && c.hirePerDay === null) return no(`No ${c.name} for hire: buy one`);
    if (hire && a.credits < 3 * rate) return no(`Hire is ${cr(rate)} a day, settled on return; the base wants to see ${cr(3 * rate)}`);
    if (!hire && c.price > a.credits) return no(`A ${c.name} costs ${cr(c.price)}; you have ${cr(a.credits)}`);
    if (!commit) return { ok: true, credits: price };
    const cockpit = this.cockpit;
    const s = new Ship(cockpit.parent, { ...cockpit.el }, t);
    s.groundOf = cockpit.groundOf;
    s.frameOf = cockpit.frameOf;
    s.obstacle = cockpit.obstacle;
    s.judge = cockpit.judge;
    fitClass(s, c);
    s.dvSpent = 0;
    // On her world (the flown ship may be elsewhere), then stood where she is put.
    const R = body.def.radius * 1.01;
    s.place(body, vec3(R, 0, 0), vec3(0, Math.sqrt(body.def.mu / R), 0), t);
    s.land(at);
    if (!hire) a.credits -= c.price;
    const fs = this.add(cls, s, hire ? { station: place.id, rate, since: t } : null);
    if (hire) fs.name = `${place.name} ${c.name.toLowerCase()}`;
    return { ok: true, credits: price, index: this.ships.indexOf(fs) };
  }

  /**
   * Sell (or hand back) world-bound craft i where she stands, at the base or
   * float `place` (main.ts has checked she is parked there): 70% of her
   * price less her damage; a hired one is paid for by the day.
   */
  sellLanded(i: number, t: number, commit = true): Deal {
    const fs = this.ships[i], a = this.account();
    const no = (reason: string): Deal => ({ ok: false, reason, credits: 0 });
    if (!fs) return no('No such ship');
    if (i === this.active) return no('Switch to another ship first: you cannot sell the one you are aboard');
    if (!SHIP_CLASSES[fs.cls].wings) return no(`${fs.name} is sold at a station's yard`);
    if (!fs.ship.landed) return no(`${fs.name} is not parked here`);
    if (fs.stores.hold.length) return no(`${fs.name} has cargo aboard: fly her and sell it first`);
    const credits = fs.hire ? -Fleet.hireBill(fs.hire, t) : resaleOf(SHIP_CLASSES[fs.cls], fs.ship.hull);
    if (!commit) return { ok: true, credits };
    a.credits += credits;
    const flown = this.current;
    this.ships.splice(i, 1);
    this.active = this.ships.indexOf(flown);
    return { ok: true, credits };
  }

  /** The bill for a hired lander so far: whole days, one at least. */
  static hireBill(h: Hire, t: number): number {
    return h.rate * Math.max(1, Math.ceil((t - h.since) / DAY - 1e-9));
  }

  /** Where a ship lies: the station she is docked at, directly or riding a host. */
  stationOf(fs: FleetShip): Body | null {
    if (fs.carriedBy) {
      const h = this.byId(fs.carriedBy);
      return h ? this.stationOf(h) : null;
    }
    return fs.ship.docked?.station ?? null;
  }

  /**
   * Sell ship i (or hand back a hired lander) at this station: she must be
   * there, not flown, with an empty hold and nothing on her cradle. A yard
   * pays 70% of her price less her hull's damage, and her fittings' resale.
   */
  sell(i: number, station: Body, t: number, yard: boolean, commit = true): Deal {
    const fs = this.ships[i], a = this.account();
    const no = (reason: string): Deal => ({ ok: false, reason, credits: 0 });
    if (!fs) return no('No such ship');
    if (!yard) return no(`No shipyard at ${station.def.name}`);
    if (i === this.active) return no('Switch to another ship first: you cannot sell the one you are aboard');
    if (this.stationOf(fs) !== station) return no(`${fs.name} is not here`);
    if (this.carried(fs).length) return no(`${fs.name} has a ship on her cradle`);
    if (fs.prize) return no(`${fs.name} is a prize: the prize court condemns and sells her (station services), or keep her first`);
    if (fs.stores.hold.length) return no(`${fs.name} has cargo aboard: fly her and sell it first`);
    let credits: number;
    if (fs.hire) credits = -Fleet.hireBill(fs.hire, t);
    else {
      const g = gearById(fs.stores.gear), gr = grappleById(fs.stores.grapple);
      credits = resaleOf(SHIP_CLASSES[fs.cls], fs.ship.hull) + (g ? Math.round(g.price * g.resale) : 0) + (gr ? Math.round(gr.price * gr.resale) : 0) + armsResale(fs.stores.arms ?? {});
    }
    if (!commit) return { ok: true, credits };
    a.credits += credits;
    const host = fs.carriedBy ? this.byId(fs.carriedBy) : null;
    const flown = this.current;
    this.ships.splice(i, 1);
    this.active = this.ships.indexOf(flown);
    if (host) this.reload(host);
    return { ok: true, credits };
  }

  rename(i: number, name: string): string | null {
    const fs = this.ships[i];
    const n = name.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!fs) return 'No such ship';
    if (!n) return 'A ship needs a name';
    fs.name = n;
    return null;
  }

  // ------------------------------------------------------------ cradles

  /** Why this ship cannot go on that host's cradle slot k (default: her first free one that takes her), or null if she can. */
  mountRefusal(fs: FleetShip, host: FleetShip, k?: number): string | null {
    if (fs === host) return 'A ship cannot ride on herself';
    const no = SHIP_CLASSES[fs.cls].cradleRefusal;
    if (no) return no;
    const slots = Fleet.slots(host);
    if (!slots.length) return `${host.name} has no cradle`;
    if (k === undefined) {
      if (this.freeSlot(host, fs.cls, fs) !== null) return null;
      const takes = slots.some((sl) => sl.accepts.includes(fs.cls));
      return takes ? `${host.name} has no free cradle for a ${SHIP_CLASSES[fs.cls].name.toLowerCase()}` : slots[0].refuse;
    }
    const sl = slots[k];
    if (!sl) return `${host.name} has no cradle ${k + 1}`;
    if (!sl.accepts.includes(fs.cls)) return sl.refuse;
    const on = this.onSlot(host, k);
    if (on && on !== fs) return `${host.name}'s ${sl.name} is taken (${on.name})`;
    return null;
  }

  /** Put a ship on a host's cradle slot k (default: the first free one that takes her) (yard work, or a capture), counting her mass in the host's. Returns why not, or null. */
  mount(fs: FleetShip, host: FleetShip, k?: number): string | null {
    const no = this.mountRefusal(fs, host, k);
    if (no) return no;
    fs.slot = k ?? this.freeSlot(host, fs.cls, fs)!;
    fs.carriedBy = host.id;
    fs.ship.docked = null;
    this.ride(fs);
    this.reload(host);
    return null;
  }

  /**
   * Launch the lander riding on the flown ship's cradle: she drifts off it at
   * `push` m/s straight out of it, on her own rails, and the host's mass drops
   * by hers. The host must be free in space (not docked, not landed, drive cold).
   * Returns the lander's index, or why not.
   */
  launch(i: number, push = 0.3): number | string {
    const fs = this.ships[i];
    if (!fs?.carriedBy) return 'She is not on a cradle';
    const host = this.byId(fs.carriedBy)!;
    const h = host.ship;
    if (h.docked) return `${host.name} is docked: undock first, then launch in open space`;
    if (h.landed || h.habLanded) return `${host.name} is on the ground: launch in orbit`;
    if (!h.crashed && (h.burn || h.controls.main > 0)) return `${host.name}'s drive is firing`;
    this.ride(fs);
    const out = qrotate(h.q, this.slotOf(fs)!.axis, vec3());
    const v = vec3(fs.ship.v.x + out.x * push, fs.ship.v.y + out.y * push, fs.ship.v.z + out.z * push);
    const q = fs.ship.q;
    fs.ship.place(fs.ship.parent, { ...fs.ship.r }, v, h.t);
    fs.ship.q = q;
    fs.carriedBy = null;
    fs.slot = null;
    this.reload(host);
    return i;
  }

  /** The flown lander's port against the nearest free cradle slot that takes her, of another ship of the fleet within `within` m, or null. */
  cradleApproach(within = 2000): CradleApproach | null {
    const me = this.current, s = me.ship;
    if (SHIP_CLASSES[me.cls].cradleRefusal !== null || s.docked || s.landed) return null;
    const P = portOf(s);
    const p = qrotate(s.q, P.pos, vec3()), pa = qrotate(s.q, P.axis, vec3());
    const pv = qrotate(s.q, cross(s.w, P.pos), vec3());
    let best: CradleApproach | null = null;
    for (const host of this.ships) {
      const h = host.ship;
      // A host standing on the ground offers no cradle: it is for spaceflight (the keel is upright, 46 m up).
      if (host === me || h.parent !== s.parent || h.landed || h.habLanded) continue;
      Fleet.slots(host).forEach((slot, k) => {
        if (!slot.accepts.includes(me.cls) || this.onSlot(host, k)) return;
        const c = qrotate(h.q, slot.pos, vec3()), ca = qrotate(h.q, slot.axis, vec3());
        const cv = qrotate(h.q, cross(h.w, slot.pos), vec3());
        const dx = s.r.x + p.x - h.r.x - c.x, dy = s.r.y + p.y - h.r.y - c.y, dz = s.r.z + p.z - h.r.z - c.z;
        const range = Math.hypot(dx, dy, dz);
        if (range > within || (best && range >= best.range)) return;
        const vx = s.v.x + pv.x - h.v.x - cv.x, vy = s.v.y + pv.y - h.v.y - cv.y, vz = s.v.z + pv.z - h.v.z - cv.z;
        const facing = -(pa.x * ca.x + pa.y * ca.y + pa.z * ca.z);
        best = {
          host, slot: k, cradle: slot, range,
          speed: Math.hypot(vx, vy, vz),
          closing: -(vx * ca.x + vy * ca.y + vz * ca.z),
          angle: (Math.acos(Math.min(1, Math.max(-1, facing))) * 180) / Math.PI,
        };
      });
    }
    return best;
  }

  /**
   * Each frame while a lander is flown: if her port touches a free cradle,
   * latch (under the docking capture rules, sim/docking.ts CAPTURE) or bounce.
   * Latched, she rides the host, and the host is flown instead.
   */
  cradleContact(): 'recovered' | 'bumped' | null {
    const ap = this.cradleApproach(CAPTURE.reach + 1);
    if (!ap || ap.range > CAPTURE.reach || ap.closing < -0.02) return null;
    const me = this.current, s = me.ship;
    if (ap.speed <= CAPTURE.speed && ap.angle <= CAPTURE.angle) {
      me.carriedBy = ap.host.id;
      me.slot = ap.slot;
      s.free = false;
      this.ride(me);
      this.switchTo(this.ships.indexOf(ap.host));
      this.reload(ap.host);
      return 'recovered';
    }
    // Too fast or too crooked: she rebounds off the cradle, keeping a third of her speed into it.
    const ca = qrotate(ap.host.ship.q, ap.cradle.axis, vec3());
    if (ap.closing > 0) {
      const k = 1.35 * ap.closing;
      s.v.x += k * ca.x; s.v.y += k * ca.y; s.v.z += k * ca.z;
    }
    return 'bumped';
  }

  /**
   * Stow the lander riding on a docked host's cradle at a free port of the
   * same station (the yard's crane does it): she is left docked there, and
   * the host's mass drops by hers. Returns why not, or null.
   */
  stow(i: number): string | null {
    const fs = this.ships[i];
    if (!fs?.carriedBy) return 'She is not on a cradle';
    const host = this.byId(fs.carriedBy)!;
    const station = host.ship.docked?.station;
    if (!station) return `${host.name} is not docked: stow her at a station, or launch her in open space`;
    const port = this.freePort(station, false, Fleet.shapeOf(fs.cls));
    if (!port) return `No free berth at ${station.def.name}`;
    this.ride(fs);
    fs.carriedBy = null;
    fs.slot = null;
    Fleet.dockAt(fs.ship, station, port);
    this.reload(host);
    return null;
  }

  // ------------------------------------------------------------ the cradle on the ground

  /**
   * Put a carried ship down on the ground beside her landed host, off her
   * cradle: SET_DOWN_OFF m out on the side the cradle faces. Upright on her
   * legs (a save found in that state), or wrecked, lying on her side (torn
   * off at a touchdown). The host's mass drops by hers.
   */
  private setDown(fs: FleetShip, host: FleetShip, wrecked: boolean): void {
    const h = host.ship, L = h.landed!, s = fs.ship;
    const body = h.parent;
    // The cradle's facing, in the host's local level (x east, y north): out from her keel.
    const out = qrotate(L.q, (this.slotOf(fs) ?? CRADLE).axis, vec3());
    let ex = out.x, ny = out.y;
    const m = Math.hypot(ex, ny);
    if (m < 1e-6) { ex = 1; ny = 0; } else { ex /= m; ny /= m; }
    const ll = offsetLatLon(L.lat, L.lon, ex * SET_DOWN_OFF, ny * SET_DOWN_OFF, L.groundRadius);
    const g = s.groundOf?.(body)?.(ll.lat, ll.lon);
    const groundRadius = Number.isFinite(g) ? g! : L.groundRadius;
    const c = SHIP_CLASSES[fs.cls];
    // Local axes x east, y north, z up. Upright: nose up, roof (z) facing away from the host.
    // Wrecked: lying on her side, nose along the line out from the host, roof level.
    const up = vec3(0, 0, 1), away = vec3(ex, ny, 0);
    const q = wrecked ? qFromAxes(away, cross(vec3(-ny, ex, 0), away), vec3(-ny, ex, 0)) : qFromAxes(up, cross(away, up), away);
    const at: Landed = {
      body: body.def.id, lat: ll.lat, lon: ll.lon, groundRadius,
      height: wrecked ? c.belly.span + 1 : (c.legs ?? c.belly).foot, q,
    };
    fs.carriedBy = null;
    fs.slot = null;
    s.parent = body;
    s.t = h.t;
    s.gear = !wrecked && !!c.legs;
    s.land(at);
    if (wrecked) {
      s.crashed = true;
      s.wreckedOn = null;
      s.hull = 0;
    }
    this.reload(host);
  }

  /**
   * A host has come down on her legs with a ship on her cradle (by hand: the
   * autopilots refuse). The cradle holds a pinnace for spaceflight, not
   * through a tail-first landing: the touchdown jolt tears the pylon out of
   * the keel, and the pinnace, hanging sideways some 40 m up the upright hull,
   * falls and is wrecked beside her. The host loses CRADLE_TEAR_DAMAGE of her
   * hull. Returns the news.
   */
  tearOff(fs: FleetShip, host: FleetShip): string {
    const fall = Math.max(0, (SHIP_CLASSES[host.cls].legs?.foot ?? 0) + (this.slotOf(fs) ?? CRADLE).pos.x);
    this.setDown(fs, host, true);
    host.ship.hull = Math.max(0, host.ship.hull - CRADLE_TEAR_DAMAGE);
    return `${host.name} came down with ${fs.name} on her cradle: the touchdown tore the cradle's pylon out of her keel and ` +
      `${fs.name} fell ${fall.toFixed(0)} m to the ground beside her, wrecked. ${host.name}'s hull ${(host.ship.hull * 100).toFixed(0)}%`;
  }

  // ------------------------------------------------------------ a wrecked host's cradles

  /**
   * Whether a wreck takes the ships on her cradles with her (owner,
   * 2026-12-13): struck into a world's ground, burnt up or broken up in air,
   * or wrecked standing on a world or a habitat's floor. A wreck in open space
   * (her hull shot through, a collision with a station, a ship or ring ice)
   * leaves them sound: they can be launched off her and flown.
   */
  static ridersLost(host: Ship): boolean {
    if (!host.crashed) return false;
    if (host.landed || host.habLanded || host.habitat) return true;
    return host.wreckedOn === null || isAirWreck(host.wreckedOn);
  }

  /** A ship on a wrecked host's cradle is lost with her: a wreck of her own, lying where the cradle had her, off it. Returns the news. */
  private lostWith(fs: FleetShip, host: FleetShip): string {
    this.ride(fs);
    fs.carriedBy = null;
    fs.slot = null;
    const was = fs.ship.crashed;
    fs.ship.wreck(host.ship.wreckedOn ?? '');
    fs.ship.wreckedOn = host.ship.wreckedOn;
    this.reload(host);
    return was ? '' : `${fs.name} was on ${host.name}'s cradle: lost with her`;
  }

  /**
   * Take a sound ship off a wrecked host's cradle so she can be flown: in
   * open space she is launched (drifting off at 0.3 m/s); at a station she is
   * stowed at a free port. Returns why not, or null.
   */
  private offWreck(i: number): string | null {
    const fs = this.ships[i], host = fs?.carriedBy ? this.byId(fs.carriedBy) : undefined;
    if (!fs || !host) return null;
    if (host.ship.docked) return this.stow(i);
    const r = this.launch(i);
    return typeof r === 'string' ? r : null;
  }

  /**
   * The flown ship is a wreck: the ships that could be flown instead,
   * nearest first. Every sound ship but those riding a sound host (she is
   * reached through her host, listed in her place); ships on a wreck's cradle
   * are offered (switching takes them off it). Empty: nothing left to fly.
   */
  rescue(): { i: number; name: string; where: string; distance: number }[] {
    const me = this.current.ship, p = me.parent.pos;
    const out: { i: number; name: string; where: string; distance: number }[] = [];
    this.ships.forEach((fs, i) => {
      if (i === this.active || fs.ship.crashed) return;
      const host = fs.carriedBy ? this.byId(fs.carriedBy) : undefined;
      if (host && !host.ship.crashed) return;
      const s = fs.ship, q = s.parent.pos;
      const distance = Math.hypot(q.x + s.r.x - p.x - me.r.x, q.y + s.r.y - p.y - me.r.y, q.z + s.r.z - p.z - me.r.z);
      out.push({ i, name: fs.name, where: this.where(fs), distance });
    });
    return out.sort((a, b) => a.distance - b.distance);
  }

  /** Whether any ship but the flown one is sound (not wrecked): if not, a wreck of the flown one ends the game. */
  anySound(): boolean {
    return this.ships.some((fs, i) => i !== this.active && !fs.ship.crashed);
  }

  // ------------------------------------------------------------ lander water

  /** Her lander water tanks' capacity, tonnes (0: none). */
  static waterCapacity(fs: FleetShip): number {
    return SHIP_CLASSES[fs.cls].landerWater;
  }

  /** Her lander water: level and capacity, tonnes. */
  water(fs: FleetShip = this.current): { name: string; level: number; capacity: number } {
    return { name: fs.name, level: fs.water ?? 0, capacity: Fleet.waterCapacity(fs) };
  }

  /**
   * Buy water into the flown ship's lander tanks at the station (or base) she
   * is docked at, `stationId` (null: she is not docked anywhere with a
   * market), up to `tonnes` more (default: fill them). Priced and taken off
   * the market like any purchase (trade.ts landerWaterQuote). commit false:
   * just quote. Her drive and tanks follow the new mass.
   */
  fillWater(econ: Economy, stationId: string | null, t: number, tonnes = Infinity, commit = true): WaterQuote {
    const fs = this.current, level = fs.water ?? 0, capacity = Fleet.waterCapacity(fs);
    const none: WaterQuote = { ok: false, from: level, to: level, capacity, tonnes: 0, cost: 0 };
    if (!(capacity > 0)) return { ...none, reason: `A ${SHIP_CLASSES[fs.cls].name.toLowerCase()} has no lander water tanks` };
    if (!stationId) return { ...none, reason: 'Dock at a station to take on lander water' };
    const q = landerWaterQuote(econ, stationId, t, level, capacity, level + Math.max(0, tonnes), commit);
    if (commit && q.ok) {
      fs.water = q.to;
      this.reload(fs);
    }
    return q;
  }

  // ------------------------------------------------------------ bulk water (a whaler's tanks)

  /** Her bulk water tanks' capacity, tonnes (0: none). */
  static bulkCapacity(fs: FleetShip): number {
    return SHIP_CLASSES[fs.cls].waterTanks ?? 0;
  }

  /** Her bulk water: level and capacity, tonnes. */
  bulkWater(fs: FleetShip = this.current): { name: string; level: number; capacity: number } {
    return { name: fs.name, level: fs.bulk ?? 0, capacity: Fleet.bulkCapacity(fs) };
  }

  /**
   * Set the water in her bulk tanks, tonnes (held to their capacity): for the
   * harvest (docs/harvester.md stage H2) and test scripts. Her drive and tanks
   * follow the new mass. Returns the level now.
   */
  setBulk(fs: FleetShip, tonnes: number): number {
    const cap = Fleet.bulkCapacity(fs);
    fs.bulk = cap > 0 && Number.isFinite(tonnes) ? Math.max(0, Math.min(cap, tonnes)) : 0;
    this.reload(fs);
    return fs.bulk;
  }

  // ------------------------------------------------------------ refuelling from the hold

  /** Water (Water & Volatiles) in a ship's hold, tonnes. */
  waterAboard(fs: FleetShip): number {
    let w = 0;
    for (const l of this.storesOf(fs).hold) if (l.good === 'water') w += l.units * (goodById('water')?.unitMass ?? 1);
    return w;
  }

  /**
   * Refuel a lander on a host's cradle from the host's lander water tanks
   * first, then the water in her hold (commit false: just quote). Her drive heats water or the hydrogen cracked
   * from it, so the hold's Water & Volatiles go into her tanks tonne for tonne,
   * up to `tonnes` (default: as much as she takes), her tanks' room, or the
   * water aboard, whichever is least. The drive's small caloric share
   * (trade.ts caloricFraction: a few grams a fill at 10 km/s) comes out of
   * the host's own tanks; nothing is bought, so nothing is paid. Mass moves
   * from the host's hold to the carried ship, so the host's total is the same
   * but for that caloric.
   */
  refuelFromHost(i: number, tonnes = Infinity, commit = true): HoldRefuel {
    const fs = this.ships[i];
    const none = { tonnes: 0, caloricTonnes: 0, from: fs?.ship.propellant ?? 0, to: fs?.ship.propellant ?? 0, fromTanks: 0, fromHold: 0 };
    const no = (reason: string): HoldRefuel => ({ ok: false, reason, ...none });
    if (!fs) return no('No such ship');
    if (!fs.carriedBy) return no(`${fs.name} is not on a cradle: refuel her from a host's hold only while she rides on it`);
    const host = this.byId(fs.carriedBy);
    if (!host) return no('Her host is gone');
    const c = SHIP_CLASSES[fs.cls], s = fs.ship;
    if (c.tank.exhaustVelocity > REACTION_MAX) return no(`${fs.name}'s drive does not run on water`);
    const P = propellantOf(c), from = s.propellant;
    const room = Math.max(0, P * (1 - from));
    const tanks = host.water ?? 0, inHold = this.waterAboard(host), water = tanks + inHold;
    if (room < 1e-6) return no(`${fs.name}'s tanks are full`);
    if (water <= 0) {
      return no(Fleet.waterCapacity(host) > 0
        ? `No water in ${host.name}'s lander tanks or hold: fill her lander water at a station (b: station services), then refuel ${fs.name} here`
        : `No water in ${host.name}'s hold: buy Water & Volatiles into her hold at a station (b: station services), then refuel ${fs.name} here`);
    }
    const take = Math.min(room, water, Math.max(0, tonnes));
    const fromTanks = Math.min(tanks, take), fromHold = take - fromTanks;
    if (!(take > 0)) return no('Nothing to move');
    const caloricTonnes = take * caloricFraction(c.tank.exhaustVelocity);
    const hc = SHIP_CLASSES[host.cls], hP = propellantOf(hc), hf = host.ship.propellant;
    if (caloricTonnes > hP * hf) return no(`${host.name}'s tanks are dry: no caloric to heat it with`);
    const to = Math.min(1, from + take / P);
    if (!commit) return { ok: true, tonnes: take, caloricTonnes, from, to, fromTanks, fromHold };
    host.water = tanks - fromTanks;
    // The rest out of the hold, lot by lot (the average price paid goes with the units).
    const hold = this.storesOf(host).hold;
    let left = fromHold;
    for (let k = 0; k < hold.length && left > 0; k++) {
      const l = hold[k];
      if (l.good !== 'water') continue;
      const u = Math.min(l.units, left);
      l.paid -= (l.paid * u) / l.units;
      l.units -= u;
      left -= u;
      if (l.units <= 1e-9) hold.splice(k--, 1);
    }
    s.dvSpent = to >= 1 - 1e-12 ? 0 : dvSpentAt(s, to);
    host.ship.dvSpent = dvSpentAt(host.ship, hf - caloricTonnes / hP);
    this.reload(host);
    return { ok: true, tonnes: take, caloricTonnes, from, to: s.propellant, fromTanks, fromHold };
  }

  // ------------------------------------------------------------ wrecks

  /** A yard's scrap price for a wreck of this class, credits. */
  static scrapValue(cls: ClassId): number {
    return Math.round(SCRAP_SHARE * SHIP_CLASSES[cls].price);
  }

  /** The damage charge that settles a wrecked hired ship's hire, credits. */
  static wreckCharge(cls: ClassId): number {
    return Math.round(WRECK_HIRE_SHARE * SHIP_CLASSES[cls].price);
  }

  /** What is owed for a wrecked hired ship, or null (not wrecked, or not hired). */
  owed(fs: FleetShip): number | null {
    return fs.ship.crashed && fs.hire ? Fleet.wreckCharge(fs.cls) : null;
  }

  /** Straight-line distance from a station to a ship now, m (both from their bodies' positions at the system's last update). */
  static distance(fs: FleetShip, station: Body): number {
    const s = fs.ship, p = s.parent.pos, q = station.pos;
    return Math.hypot(p.x + s.r.x - q.x, p.y + s.r.y - q.y, p.z + s.r.z - q.z);
  }

  /** A yard's fee for fetching a wreck from where she lies (see SALVAGE_FEE), credits. */
  static salvageFee(fs: FleetShip, station: Body): number {
    return Math.round(SALVAGE_FEE * Math.sqrt(Fleet.distance(fs, station) / LUNAR_DISTANCE));
  }

  /** Take ship i out of the fleet, keeping the flown one flown. */
  private remove(i: number): void {
    const flown = this.current;
    this.ships.splice(i, 1);
    this.active = this.ships.indexOf(flown);
    this.markCradles();
  }

  /** Why wreck i cannot be scrapped or abandoned (an owned wreck, not the flown ship), or null. */
  private wreckRefusal(i: number): string | null {
    const fs = this.ships[i];
    if (!fs) return 'No such ship';
    if (!fs.ship.crashed) return `${fs.name} is not a wreck`;
    if (i === this.active) return 'Switch to another ship first: you are aboard her';
    const rider = this.carried(fs)[0];
    if (rider) return `${rider.name} is on ${fs.name}'s cradle: fly her off it first (6: switch to her)`;
    if (fs.hire) return `${fs.name} was hired: settle the hire (${cr(Fleet.wreckCharge(fs.cls))}) at a yard`;
    return null;
  }

  /**
   * Scrap wreck i at this station's yard by salvage contract (commit false:
   * just quote): the yard fetches her from wherever she lies and pays her
   * scrap value less its fee; or, when the fee is the larger, charges the
   * difference. Her hold goes with her.
   */
  scrap(i: number, station: Body, yard: boolean, commit = true): ScrapDeal {
    const fs = this.ships[i];
    const value = fs ? Fleet.scrapValue(fs.cls) : 0, fee = fs ? Fleet.salvageFee(fs, station) : 0;
    const distance = fs ? Fleet.distance(fs, station) : 0;
    const out = { value, fee, distance, credits: value - fee };
    if (!yard) return { ok: false, reason: `No shipyard at ${station.def.name}`, ...out };
    const no = this.wreckRefusal(i);
    if (no) return { ok: false, reason: no, ...out };
    const a = this.account();
    if (out.credits < 0 && -out.credits > a.credits) return { ok: false, reason: `Fetching ${fs.name} costs ${cr(fee)} against her scrap value of ${cr(value)}: you have ${cr(a.credits)}`, ...out };
    if (!commit) return { ok: true, ...out };
    a.credits += out.credits;
    this.remove(i);
    return { ok: true, ...out };
  }

  /** Abandon wreck i where she lies: off the fleet's list, for nothing. Returns why not, or null. */
  abandon(i: number): string | null {
    const no = this.wreckRefusal(i);
    if (no) return no;
    this.remove(i);
    return null;
  }

  /** Settle a wrecked hired ship's hire at a yard (commit false: just quote): the damage charge is paid and the yard writes her off. */
  settle(i: number, station: Body, yard: boolean, commit = true): Deal {
    const fs = this.ships[i];
    const charge = fs ? this.owed(fs) : null;
    if (!fs || charge === null) return { ok: false, reason: fs ? `${fs.name} owes nothing` : 'No such ship', credits: 0 };
    if (!yard) return { ok: false, reason: `No shipyard at ${station.def.name}`, credits: charge };
    if (i === this.active) return { ok: false, reason: 'Switch to another ship first: you are aboard her', credits: charge };
    const a = this.account();
    if (charge > a.credits) return { ok: false, reason: `${fs.name}'s damage charge is ${cr(charge)}; you have ${cr(a.credits)}`, credits: charge };
    if (!commit) return { ok: true, credits: charge };
    a.credits -= charge;
    this.remove(i);
    return { ok: true, credits: charge };
  }

  /**
   * Docked at a station: take what is owed for wrecked hired ships (not the
   * flown one), each that can be paid. Returns the news, one line each.
   */
  settleAtDock(station: Body): string[] {
    const news: string[] = [];
    for (let i = this.ships.length - 1; i >= 0; i--) {
      const fs = this.ships[i], charge = this.owed(fs);
      if (charge === null || i === this.active) continue;
      const r = this.settle(i, station, true);
      news.unshift(r.ok
        ? `${station.def.name} took ${cr(charge)} for the wrecked ${fs.name}: her hire is settled`
        : `${fs.name}'s hire is still owed: ${r.reason}`);
    }
    return news;
  }

  // ------------------------------------------------------------ prizes (stage P3, sim/prize.ts)

  /** Hands aboard her now (her set number or full complement, less lives lost). */
  handsOf(fs: FleetShip): number {
    return handsAboard(fs.hands, SHIP_CLASSES[fs.cls], fs.ship.casualties);
  }

  // ------------------------------------------------------------ hands (signing on at stations)

  /** Where she lies with a market to sign on hands at, or null. */
  portFor(fs: FleetShip): CrewPort | null {
    if (fs.tow || fs.sail || fs.ship.crashed) return null;
    if (this.portOf) return this.portOf(fs);
    const st = this.stationOf(fs);
    return st ? { id: st.def.id, name: st.def.name } : null;
  }

  /** Why she cannot sail for want of hands (pointing to signing on where she lies, if she can), or null. A wreck: null. */
  crewShort(fs: FleetShip): string | null {
    if (fs.ship.crashed) return null;
    const c = SHIP_CLASSES[fs.cls];
    if (this.handsOf(fs) >= minCrew(c.crew)) return null;
    return crewRefusal(fs.name, this.handsOf(fs), c, this.portFor(fs)?.name ?? null);
  }

  /** Her people: hands, the sailing minimum, her full complement, where and at what fee she can sign on more. */
  crew(fs: FleetShip): CrewInfo {
    const c = SHIP_CLASSES[fs.cls], port = this.portFor(fs);
    return {
      name: fs.name, hands: this.handsOf(fs), min: minCrew(c.crew), full: fullComplement(c),
      port: port?.name ?? null, fee: port ? this.feeAt(port.id) : 0, short: this.crewShort(fs),
    };
  }

  /**
   * Sign on n hands for ship i where she lies (a station or base with a
   * market), at its fee per hand, up to her full complement (n is cut to the
   * berths free). commit false: just quote.
   */
  signOn(i: number, n: number, commit = true): CrewDeal {
    const fs = this.ships[i];
    const no = (reason: string, fee = 0): CrewDeal => ({ ok: false, reason, credits: 0, hands: fs ? this.handsOf(fs) : 0, fee, n: 0 });
    if (!fs) return no('No such ship');
    if (fs.ship.crashed) return no(`${fs.name} is a wreck: no one will sign on`);
    const port = this.portFor(fs);
    if (!port) return no(`${fs.name} is not at a station or base with a market: hands are signed on in port`);
    const fee = this.feeAt(port.id);
    n = Math.floor(n);
    if (!(n > 0)) return no('Choose a number of hands, one at least', fee);
    const have = this.handsOf(fs), room = fullComplement(SHIP_CLASSES[fs.cls]) - have;
    if (room <= 0) return no(`${fs.name} has her full complement (${have})`, fee);
    n = Math.min(n, room);
    const cost = n * fee, a = this.account();
    if (cost > a.credits) {
      const can = Math.floor(a.credits / fee);
      return no(`${n} hand${n === 1 ? '' : 's'} at ${cr(fee)} each cost ${cr(cost)}; you have ${cr(a.credits)}${can > 0 ? ` (enough for ${can})` : ''}`, fee);
    }
    if (commit) {
      a.credits -= cost;
      fs.hands = (fs.hands ?? fullComplement(SHIP_CLASSES[fs.cls])) + n;
      this.markCrew();
    }
    return { ok: true, credits: cost, hands: have + (commit ? n : 0), fee, n };
  }

  /** Pay off (discharge) n hands from ship i in port: no refund of their fee. */
  payOff(i: number, n: number): CrewDeal {
    const fs = this.ships[i];
    const no = (reason: string): CrewDeal => ({ ok: false, reason, credits: 0, hands: fs ? this.handsOf(fs) : 0, fee: 0, n: 0 });
    if (!fs) return no('No such ship');
    if (!this.portFor(fs)) return no(`${fs.name} is not at a station or base with a market: hands are paid off in port`);
    n = Math.floor(n);
    if (!(n > 0)) return no('Choose a number of hands, one at least');
    const have = this.handsOf(fs);
    if (have <= 0) return no(`${fs.name} has no hands aboard`);
    n = Math.min(n, have);
    fs.hands = (fs.hands ?? fullComplement(SHIP_CLASSES[fs.cls])) - n;
    this.markCrew();
    return { ok: true, credits: 0, hands: have - n, fee: 0, n };
  }

  /** The prizes not yet condemned or kept, with their indexes. */
  prizes(): { i: number; fs: FleetShip }[] {
    return this.ships.flatMap((fs, i) => (fs.prize ? [{ i, fs }] : []));
  }

  /** Add a ship taken as a prize (her Ship already where she is, class fitted): no hands of her own. Returns her entry. */
  addPrize(cls: ClassId, ship: Ship, name: string, prize: PrizeInfo, hold: Stores['hold'] = []): FleetShip {
    const cockpit = this.cockpit;
    ship.groundOf = cockpit.groundOf;
    ship.frameOf = cockpit.frameOf;
    ship.obstacle = cockpit.obstacle;
    ship.judge = cockpit.judge;
    do this.seq++; while (this.byId(`s${this.seq}`));
    const st = emptyStores(cls);
    st.hold = hold.map((l) => ({ ...l }));
    const fs: FleetShip = { id: `s${this.seq}`, name, cls, ship, stores: st, carriedBy: null, slot: null, hire: null, water: 0, prize, hands: 0, tow: null, sail: null };
    this.ships.push(fs);
    this.refit(fs);
    return fs;
  }

  /** The ships in tow of this one. */
  towed(host: FleetShip): FleetShip[] {
    return this.ships.filter((c) => c.tow?.by === host.id);
  }

  /**
   * The tow's figures for a host: the mass of the ships in her tow, kg
   * (propellant aboard included), and the push her clamp and thrusters
   * allow (sim/boarding.ts towPush), N; none in tow: 0 and no cap.
   */
  towFigures(host: FleetShip): { kg: number; cap: number | undefined } {
    const tw = this.towed(host);
    if (!tw.length) return { kg: 0, cap: undefined };
    const c = SHIP_CLASSES[host.cls];
    let kg = 0, lateral = 0;
    for (const t of tw) {
      const st = accountOf(this.storesOf(t));
      const m = massNow(SHIP_CLASSES[t.cls], cargoMass(st) + fittedMass(st), t.ship.propellant) * 1000;
      kg += m;
      lateral += m * t.tow!.lateral;
    }
    lateral /= kg;
    const shipKg = massNow(c, this.loadOf(host), host.ship.propellant) * 1000;
    const thrust = c.accel * (c.dryTonnes + propellantOf(c)) * 1000;
    const p = towPush({ thrust, shipKg, prizeKg: kg, lateral, rcsForce: c.rcsAccel * shipKg, lever: c.length / 2 });
    return { kg, cap: p.push };
  }

  /** Put a towed ship where her tower's bow has her now (a rigid pair). */
  rideTow(fs: FleetShip): void {
    const host = fs.tow ? this.byId(fs.tow.by)?.ship : undefined;
    if (!host) return;
    const s = fs.ship, o = vec3(...fs.tow!.pos);
    const d = qrotate(host.q, o, vec3());
    const spin = qrotate(host.q, cross(host.w, o), vec3());
    s.parent = host.parent;
    s.t = host.t;
    s.r.x = host.r.x + d.x; s.r.y = host.r.y + d.y; s.r.z = host.r.z + d.z;
    s.v.x = host.v.x + spin.x; s.v.y = host.v.y + spin.y; s.v.z = host.v.z + spin.z;
    s.q = qmul(host.q, fs.tow!.q);
    s.w.x = s.w.y = s.w.z = 0;
    s.docked = null;
    s.landed = null;
    s.free = false;
    s.burn = null;
    s.armed = false;
    s.el = elementsFromState(s.r, s.v, s.parent.def.mu, s.t);
  }

  /** Take ship fs in tow of host, at `pos`/`q` in the host's axes (her centre `lateral` m off the host's axis). */
  attachTow(fs: FleetShip, host: FleetShip, pos: Vec3, q: Quat, lateral: number, port = false): void {
    fs.tow = { by: host.id, pos: [pos.x, pos.y, pos.z], q, lateral, ...(port ? { port: true } : {}) };
    fs.sail = null;
    this.rideTow(fs);
    this.reload(host);
  }

  /** Let go of a towed ship: she goes on her own rails from where she is, drifting off at `back` m/s along the tower's axis. */
  releaseTow(fs: FleetShip, back = 0.2): void {
    const host = fs.tow ? this.byId(fs.tow.by) : undefined;
    if (!fs.tow) return;
    this.rideTow(fs);
    fs.tow = null;
    if (host) {
      const ax = qrotate(host.ship.q, vec3(1, 0, 0), vec3());
      fs.ship.v.x += ax.x * back; fs.ship.v.y += ax.y * back; fs.ship.v.z += ax.z * back;
    }
    fs.ship.place(fs.ship.parent, { ...fs.ship.r }, { ...fs.ship.v }, fs.ship.t);
    if (host) this.reload(host);
  }

  /** Berth ship fs at a free port of a station (a prize handed over, or arrived under her prize crew). Returns why not, or null. */
  berthAt(fs: FleetShip, station: Body, others: readonly Lying[] = []): string | null {
    const port = this.freePort(station, !!SHIP_CLASSES[fs.cls].greatBerth, this.hullOf(fs) ? { hull: this.hullOf(fs), port: SHIP_CLASSES[fs.cls].port.pos } : undefined, others);
    if (!port) return `No free berth at ${station.def.name} for a ${SHIP_CLASSES[fs.cls].name.toLowerCase()}`;
    const host = fs.tow ? this.byId(fs.tow.by) : undefined;
    fs.tow = null;
    fs.sail = null;
    Fleet.dockAt(fs.ship, station, port);
    if (host) this.reload(host);
    return null;
  }

  /** Send n hands from one ship to another (a prize crew aboard a prize, or back). Returns why not, or null. */
  sendCrew(from: FleetShip, to: FleetShip, n: number): string | null {
    n = Math.floor(n);
    if (!(n > 0)) return 'Choose a number of hands, one at least';
    const have = this.handsOf(from), cf = SHIP_CLASSES[from.cls], ct = SHIP_CLASSES[to.cls];
    const keep = from.prize ? 0 : Math.max(1, Math.ceil(0.4 * cf.crew));
    if (have - n < keep) return `${from.name} has ${have} hands and must keep ${keep} to sail: ${Math.max(0, have - keep)} can go`;
    const room = fullComplement(ct) - this.handsOf(to);
    if (n > room) return `${to.name} has berths for ${Math.max(0, room)} more`;
    from.hands = (from.hands ?? fullComplement(cf)) - n;
    to.hands = (to.hands ?? fullComplement(ct)) + n;
    if (to.prize && !from.prize) to.prize.crewFrom = from.id;
    return null;
  }

  /**
   * The prize court at a station (commit false: just quote): prize i lying
   * there (docked, or in tow of a ship docked or holding there) is condemned
   * and sold at her court value (sim/prize.ts courtValue). Her hold must be
   * empty (her cargo is sold through the market first); her prize crew go
   * back to the ship that sent them.
   */
  sellPrize(i: number, station: Body, here: boolean, commit = true): Deal {
    const fs = this.ships[i];
    const no = (reason: string): Deal => ({ ok: false, reason, credits: 0 });
    if (!fs?.prize) return no('No such prize');
    if (i === this.active) return no('Switch to another ship first: you are aboard her');
    if (!here) return no(`${fs.name} is not at ${station.def.name}: berth her there (hand her over from the tow, or sail her in)`);
    if (fs.stores.hold.length) return no(`${fs.name} has cargo aboard: sell it first`);
    const credits = courtValue(SHIP_CLASSES[fs.cls].price, fs.ship.hull);
    if (!commit) return { ok: true, credits };
    this.account().credits += credits;
    const home = fs.prize.crewFrom ? this.byId(fs.prize.crewFrom) : undefined;
    const back = this.handsOf(fs);
    if (home && back > 0) home.hands = Math.min(fullComplement(SHIP_CLASSES[home.cls]), (home.hands ?? fullComplement(SHIP_CLASSES[home.cls])) + back);
    const host = fs.tow ? this.byId(fs.tow.by) : undefined;
    this.remove(i);
    if (host) this.reload(host);
    return { ok: true, credits };
  }

  /** Keep prize i: no longer a prize, an ordinary ship of the fleet (stage P4 may make the court's say needed). */
  keepPrize(i: number): string | null {
    const fs = this.ships[i];
    if (!fs?.prize) return 'No such prize';
    fs.prize = null;
    return null;
  }

  // ------------------------------------------------------------ describing

  /** Where she is, in words. */
  where(fs: FleetShip): string {
    const s = fs.ship;
    if (fs.tow) return `${fs.tow.port ? 'docked with' : 'in tow of'} ${this.byId(fs.tow.by)?.name ?? 'a ship'}`;
    if (fs.sail) return `sailing for ${fs.sail.toName} under a prize crew`;
    if (fs.carriedBy) {
      const host = this.byId(fs.carriedBy);
      const many = host && Fleet.slots(host).length > 1;
      return `on ${host?.name ?? 'a host'}'s cradle${many ? ` ${(fs.slot ?? 0) + 1}` : ''}`;
    }
    if (s.crashed) {
      const w = s.wreckedOn ? (isAirWreck(s.wreckedOn) ? s.wreckedOn : `wrecked on ${s.wreckedOn}`) : `wrecked on ${s.parent.def.name}`;
      const owed = this.owed(fs);
      return owed === null ? w : `${w} (hire owed ${cr(owed)})`;
    }
    if (s.docked) return `docked at ${s.docked.station.def.name}`;
    if (s.landed?.clamped) return `clamped to ${s.parent.def.name}`;
    if (s.landed && SHIP_CLASSES[fs.cls].wings) return `parked on ${s.parent.def.name}`;
    if (s.landed) return `landed on ${s.parent.def.name}`;
    if (s.habLanded && s.habitat) return `standing in ${s.habitat.def.name}`;
    if (s.el.e < 1 && s.el.a * (1 + s.el.e) < s.parent.soi) return `orbiting ${s.parent.def.name}`;
    return `coasting, ${s.parent.def.name}'s sphere`;
  }

  /** One line of figures for each ship. */
  list(): { i: number; id: string; name: string; cls: string; where: string; fuel: number; cargo: number; hold: number; hull: number; active: boolean; carried: string | null; slot: number | null; cradles: string; water: number; waterCap: number; hired: boolean; wreck: boolean; owed: number | null; prize: boolean; hands: number; needs: number; full: number; port: string | null; fee: number }[] {
    return this.ships.map((fs, i) => {
      const st = this.storesOf(fs), cap = Fleet.waterCapacity(fs), water = fs.water ?? 0, bulkCap = Fleet.bulkCapacity(fs);
      const tanks = cap > 0 ? `water ${Math.round(water).toLocaleString('en-GB')}/${cap.toLocaleString('en-GB')} t`
        : bulkCap > 0 ? `water tanks ${Math.round(fs.bulk ?? 0).toLocaleString('en-GB')}/${bulkCap.toLocaleString('en-GB')} t` : '';
      const cradles = [this.cradleLine(fs), tanks].filter(Boolean).join('; ');
      return {
        i, id: fs.id, name: fs.name, cls: SHIP_CLASSES[fs.cls].name, where: this.where(fs),
        fuel: fs.ship.propellant, cargo: cargoMass(accountOf(st)), hold: st.holdCapacity, hull: fs.ship.hull,
        active: i === this.active, carried: fs.carriedBy, slot: fs.carriedBy ? fs.slot ?? 0 : null, cradles, water, waterCap: cap, hired: !!fs.hire,
        wreck: fs.ship.crashed, owed: this.owed(fs),
        prize: !!fs.prize, hands: this.handsOf(fs), needs: minCrew(SHIP_CLASSES[fs.cls].crew), full: fullComplement(SHIP_CLASSES[fs.cls]),
        port: this.portFor(fs)?.name ?? null, fee: (() => { const p = this.portFor(fs); return p ? this.feeAt(p.id) : 0; })(),
      };
    });
  }

  // ------------------------------------------------------------ saving

  snapshot(): FleetSnap {
    return {
      active: this.active,
      seq: this.seq,
      ships: this.ships.map((fs, i) => ({
        id: fs.id, name: fs.name, cls: fs.cls,
        ship: i === this.active ? null : fs.ship.snapshot(),
        stores: i === this.active ? null : copyStores(fs.stores),
        carriedBy: fs.carriedBy,
        slot: fs.carriedBy ? fs.slot ?? 0 : null,
        hire: fs.hire ? { ...fs.hire } : null,
        water: fs.water ?? 0,
        ...(fs.bulk ? { bulk: fs.bulk } : {}),
        ...(fs.prize ? { prize: { ...fs.prize } } : {}),
        ...(fs.hands != null ? { hands: fs.hands } : {}),
        ...(fs.tow ? { tow: { ...fs.tow, pos: [...fs.tow.pos] as [number, number, number], q: [...fs.tow.q] as Quat } } : {}),
        ...(fs.sail ? { sail: { ...fs.sail, el: { ...fs.sail.el }, timing: { ...fs.sail.timing } } } : {}),
      })),
    };
  }

  /**
   * Take back a snapshot. The flown ship (the cockpit) has been restored from
   * the save's `ship` already; the others are made afresh. Figures from the
   * load are set by refit (the flown ship's again when the economy loads).
   */
  restore(snap: FleetSnap, cockpit: Ship): void {
    const ships: FleetShip[] = [];
    snap.ships.forEach((f, i) => {
      let ship: Ship;
      if (i === snap.active) ship = cockpit;
      else {
        const s = f.ship!;
        ship = new Ship(this.body(s.parent), { ...s.el }, s.t);
        ship.restore(s, this.body);
        ship.groundOf = cockpit.groundOf;
        ship.frameOf = cockpit.frameOf;
        ship.obstacle = cockpit.obstacle;
        ship.judge = cockpit.judge;
      }
      const stores = f.stores ? copyStores(f.stores) : emptyStores(f.cls);
      stores.hold = stores.hold.filter((l) => goodById(l.good as GoodId) && l.units > 0);
      stores.arms = cleanArms(f.cls, stores.arms);
      const cap = SHIP_CLASSES[f.cls].landerWater, w = Number(f.water ?? 0);
      const bulkCap = SHIP_CLASSES[f.cls].waterTanks ?? 0, b = Number(f.bulk ?? 0);
      const hands = typeof f.hands === 'number' && Number.isFinite(f.hands) ? Math.max(0, f.hands) : null;
      ships.push({ id: f.id, name: f.name, cls: f.cls, ship, stores, carriedBy: f.carriedBy, slot: f.carriedBy ? f.slot ?? null : null, hire: f.hire ? { ...f.hire } : null,
        water: Number.isFinite(w) ? Math.max(0, Math.min(cap, w)) : 0,
        ...(bulkCap > 0 && Number.isFinite(b) && b > 0 ? { bulk: Math.min(bulkCap, b) } : {}),
        prize: cleanPrize(f.prize), hands, tow: i === snap.active ? null : cleanTow(f.tow), sail: i === snap.active ? null : cleanSail(f.sail) });
    });
    this.ships = ships;
    this.active = snap.active;
    this.seq = snap.seq;
    this.settleSlots();
    for (const fs of this.ships) if (fs.tow && (!this.byId(fs.tow.by) || fs.tow.by === fs.id || this.byId(fs.tow.by)!.tow)) fs.tow = null;
    for (const fs of this.ships) if (fs.carriedBy) this.ride(fs);
    for (const fs of this.ships) if (fs.tow) this.rideTow(fs);
    // An older save may have a host standing on the ground with a ship on her cradle: set that ship down beside her, upright and sound.
    for (const fs of this.ships) {
      const host = fs.carriedBy ? this.byId(fs.carriedBy) : undefined;
      if (host && Fleet.standing(host.ship)) this.setDown(fs, host, false);
    }
    for (const fs of this.ships) this.refit(fs);
    this.markCradles();
  }

  /**
   * Every carried ship on a slot of her host's that takes her, one to a slot:
   * a save from before the barque (the Packet's one cradle, no slots) puts
   * her on slot 0; a slot out of range, taken, or not hers moves her to the
   * first free one that is. One with no such slot left is set free beside her
   * host (on her rails, where the cradle had her).
   */
  private settleSlots(): void {
    for (const fs of this.ships) {
      if (!fs.carriedBy) { fs.slot = null; continue; }
      const host = this.byId(fs.carriedBy);
      const slots = host ? Fleet.slots(host) : [];
      const k = fs.slot ?? 0;
      const clash = host && this.ships.some((o) => o !== fs && o.carriedBy === host.id && o.slot === k);
      if (host && slots[k]?.accepts.includes(fs.cls) && !clash) { fs.slot = k; continue; }
      fs.slot = null;
      const free = host ? this.freeSlot(host, fs.cls, fs) : null;
      if (free !== null) fs.slot = free;
      else fs.carriedBy = null;
    }
  }

  /** A fleet of one: the flown ship, of this class (a new game, or an old save). */
  reset(cockpit: Ship, cls: ClassId = 'packet'): void {
    this.ships = [{ id: 's1', name: SHIP_CLASSES[cls].name, cls, ship: cockpit, stores: emptyStores(cls), carriedBy: null, slot: null, hire: null, water: 0 }];
    this.active = 0;
    this.seq = 1;
    this.refit(this.current);
  }
}

/** The saved fleet of an old save: the one ship she flew, a Packet. */
export const fleetOfOne = (): FleetSnap => ({
  active: 0, seq: 1,
  ships: [{ id: 's1', name: 'Packet', cls: 'packet', ship: null, stores: null, carriedBy: null, hire: null, water: 0 }],
});
