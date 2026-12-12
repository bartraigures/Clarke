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
import { qFromAxes, qmul, qrotate, type Quat } from './quat';
import { Ship, type ShipSnapshot } from './ship';
import type { Body } from './system';
import { CAPTURE, portOf, stationPorts } from './docking';
import { cargoMass, goodById, type Account, type CargoLot, type GoodId } from './trade';
import { fittedMass, gearById } from './mining';
import { grappleById, rockMass } from './grapple';
import { SHIP_CLASSES, applyClassLoad, fitClass, isClassId, massNow, resaleOf, type ClassId } from './shipclass';

/** A ship's hold and fittings. */
export interface Stores {
  holdCapacity: number;
  hold: CargoLot[];
  gear: string | null;
  grapple: string | null;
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
  hire: Hire | null;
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
  hire: Hire | null;
}

export interface FleetSnap {
  active: number;
  seq: number;
  ships: FleetShipSnap[];
}

/**
 * The Packet's lander cradle: a docking port on a short pylon under her keel,
 * between the landing-radar blisters, amidships over the hold (render/ships/
 * packet.ts: the belly tray is 9.9 m below her axis; the blisters at 2.5 m and
 * 22.5 m aft leave 14 m clear between them). It faces straight down (-z). Under
 * the keel because the roof is taken by the dorsal machinery spine, antenna and
 * radiator V, and the nose by the docking collar and grapple. The pinnace rides
 * on it crown-first, upside down, her legs out below the keel, her own x axis
 * along the Packet's +z. Metres, Packet axes.
 */
export const CRADLE = {
  pos: vec3(-12.5, 0, -11.5),
  axis: vec3(0, 0, -1),
  /** The carried ship's attitude in the host's axes: her +x (port side up) along the host's +z. */
  q: [0, -Math.SQRT1_2, 0, Math.SQRT1_2] as Quat,
};

/** Where a carried ship's origin sits in the host's axes: her port face on the cradle's. */
export function cradleOrigin(cls: ClassId, out = vec3()): Vec3 {
  const p = SHIP_CLASSES[cls].port.pos;
  const d = qrotate(CRADLE.q, p, vec3());
  out.x = CRADLE.pos.x - d.x; out.y = CRADLE.pos.y - d.y; out.z = CRADLE.pos.z - d.z;
  return out;
}

/** How a lander's port sits against a host's cradle. */
export interface CradleApproach {
  host: FleetShip;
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
const copyStores = (s: Stores): Stores => ({ holdCapacity: s.holdCapacity, hold: s.hold.map((l) => ({ ...l })), gear: s.gear ?? null, grapple: s.grapple ?? null });
const emptyStores = (cls: ClassId): Stores => ({ holdCapacity: SHIP_CLASSES[cls].holdTonnes, hold: [], gear: null, grapple: null });
const cr = (n: number) => `${Math.round(n).toLocaleString('en-GB')} cr`;

/** A ship's build and figures, which a snapshot does not hold. */
interface Build {
  accel: number; dvCapacity: number; exhaustVelocity: number; clampMass: number;
  grapple: Ship['grapple'];
}

export interface Deal { ok: boolean; reason?: string; credits: number; index?: number }

export class Fleet {
  ships: FleetShip[];
  active = 0;
  private seq = 1;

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
    this.ships = [{ id: 's1', name, cls, ship: cockpit, stores: emptyStores(cls), carriedBy: null, hire: null }];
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
      return { holdCapacity: a.holdCapacity, hold: a.hold, gear: a.gear, grapple: a.grapple ?? null };
    }
    return fs.stores;
  }

  /** What she carries beyond her dry mass, tonnes: hold, fittings, and any ship on her cradle. */
  loadOf(fs: FleetShip): number {
    const st = accountOf(this.storesOf(fs));
    return cargoMass(st) + fittedMass(st) + this.carriedMass(fs);
  }

  /** The mass of the ships riding on her cradles, tonnes (propellant aboard included). */
  carriedMass(host: FleetShip): number {
    let m = 0;
    for (const c of this.ships) {
      if (c.carriedBy !== host.id) continue;
      const st = accountOf(this.storesOf(c));
      m += massNow(SHIP_CLASSES[c.cls], cargoMass(st) + fittedMass(st), c.ship.propellant);
    }
    return m;
  }

  /** Ships on her cradles. */
  carried(host: FleetShip): FleetShip[] {
    return this.ships.filter((c) => c.carriedBy === host.id);
  }

  /** A clamped rock's mass, kg. */
  static rockKg(s: Ship): number {
    const r = s.clampedTo;
    return r ? rockMass(r) : 0;
  }

  /** Her load has changed (cargo, fittings, a ship on or off her cradle): new figures, the same propellant. */
  reload(fs: FleetShip): void {
    const st = this.storesOf(fs);
    fs.ship.grapple = SHIP_CLASSES[fs.cls].fits.grapple ? grappleById(st.grapple) : null;
    applyClassLoad(fs.ship, SHIP_CLASSES[fs.cls], this.loadOf(fs), Fleet.rockKg(fs.ship));
  }

  /** Just restored (dvSpent saved with this load): her build and figures, converting nothing. */
  refit(fs: FleetShip): void {
    const st = this.storesOf(fs);
    fitClass(fs.ship, SHIP_CLASSES[fs.cls], this.loadOf(fs), Fleet.rockKg(fs.ship));
    fs.ship.grapple = SHIP_CLASSES[fs.cls].fits.grapple ? grappleById(st.grapple) : null;
  }

  // ------------------------------------------------------------ time

  /** Move every ship not flown on to time t (the flown one is main.ts's to move). Carried ships last, with their hosts. */
  advance(t: number): void {
    for (const fs of this.ships) if (fs !== this.current && !fs.carriedBy) fs.ship.advance(t);
    for (const fs of this.ships) if (fs.carriedBy) this.ride(fs);
  }

  /** Put a carried ship where her host's cradle has her now. */
  ride(fs: FleetShip): void {
    const host = this.byId(fs.carriedBy!)?.ship;
    if (!host) return;
    const s = fs.ship, o = cradleOrigin(fs.cls);
    const d = qrotate(host.q, o, vec3());
    // The cradle moves with her turn as well as her motion: v + q (w x o).
    const spin = qrotate(host.q, cross(host.w, o), vec3());
    s.parent = host.parent;
    s.t = host.t;
    s.r.x = host.r.x + d.x; s.r.y = host.r.y + d.y; s.r.z = host.r.z + d.z;
    s.v.x = host.v.x + spin.x; s.v.y = host.v.y + spin.y; s.v.z = host.v.z + spin.z;
    s.q = qmul(host.q, CRADLE.q);
    s.w.x = s.w.y = s.w.z = 0;
    s.docked = null;
    s.landed = null;
    s.free = false;
    s.burn = null;
    s.armed = false;
    s.el = elementsFromState(s.r, s.v, s.parent.def.mu, s.t);
  }

  // ------------------------------------------------------------ switching

  /** Why this ship cannot be left to herself now, or null. */
  static leaveRefusal(s: Ship): string | null {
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
    if (to.carriedBy) return `${to.name} is on ${this.byId(to.carriedBy)?.name ?? 'her host'}'s cradle: launch her first`;
    const from = this.current, cockpit = from.ship, other = to.ship;
    if (!from.carriedBy) {
      const no = Fleet.leaveRefusal(cockpit);
      if (no) return no;
      if (cockpit.free) {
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
    other.obstacle = cockpit.obstacle;
    other.judge = cockpit.judge;
    from.ship = other;
    to.ship = cockpit;
    // Holds and fittings: the account carries the flown ship's.
    const acc = this.account();
    from.stores = copyStores({ holdCapacity: acc.holdCapacity, hold: acc.hold, gear: acc.gear, grapple: acc.grapple ?? null });
    const st = copyStores(to.stores);
    acc.holdCapacity = st.holdCapacity;
    acc.hold = st.hold;
    acc.gear = st.gear;
    acc.grapple = st.grapple;
    this.active = i;
    if (from.carriedBy) this.ride(from);
    return null;
  }

  private take(s: Ship): { snap: ShipSnapshot; build: Build; touchdown: Ship['touchdown'] } {
    return {
      snap: s.snapshot(),
      build: { accel: s.accel, dvCapacity: s.dvCapacity, exhaustVelocity: s.exhaustVelocity, clampMass: s.clampMass, grapple: s.grapple },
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

  /** A free port at a station (none of the fleet's ships docked at it), or null. */
  freePort(station: Body): { pos: Vec3; axis: Vec3 } | null {
    const used: Vec3[] = [];
    for (const fs of this.ships) {
      const d = fs.ship.docked;
      if (!d || d.station !== station) continue;
      const tip = qrotate(fs.ship.q, portOf(fs.ship).pos, vec3());
      used.push(vec3(d.offset.x + tip.x, d.offset.y + tip.y, d.offset.z + tip.z));
    }
    for (const p of stationPorts(station)) {
      if (used.some((u) => Math.hypot(u.x - p.pos.x, u.y - p.pos.y, u.z - p.pos.z) < 5)) continue;
      return p;
    }
    return null;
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
    const fs: FleetShip = { id, name: `${SHIP_CLASSES[cls].name} ${n}`, cls, ship, stores: emptyStores(cls), carriedBy: null, hire };
    this.ships.push(fs);
    return fs;
  }

  /** The flown ship's free cradle, if she has one and is docked at this station. */
  private freeCradleHere(station: Body): FleetShip | null {
    const h = this.current;
    if (h.ship.docked?.station !== station) return null;
    return SHIP_CLASSES[h.cls].cradles > this.carried(h).length ? h : null;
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
    if (c.price > a.credits) return no(`A ${c.name} costs ${cr(c.price)}; you have ${cr(a.credits)}`);
    const host = c.cradleRefusal === null ? this.freeCradleHere(station) : null;
    const port = host ? null : this.freePort(station);
    if (!host && !port) return no(`No free berth at ${station.def.name}`);
    if (!commit) return { ok: true, credits: c.price };
    a.credits -= c.price;
    const fs = this.add(cls, this.berth(cls, station, port ?? stationPorts(station)[0], t), null);
    if (host) this.mount(fs, host);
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
    if (a.credits < 3 * rate) return no(`Hire is ${cr(rate)} a day, settled on return; the yard wants to see ${cr(3 * rate)}`);
    const host = c.cradleRefusal === null ? this.freeCradleHere(station) : null;
    const port = host ? null : this.freePort(station);
    if (!host && !port) return no(`No free berth at ${station.def.name}`);
    if (!commit) return { ok: true, credits: rate };
    const fs = this.add(cls, this.berth(cls, station, port ?? stationPorts(station)[0], t), { station: station.def.id, rate, since: t });
    fs.name = `${station.def.name} ${c.name.toLowerCase()}`;
    if (host) this.mount(fs, host);
    return { ok: true, credits: rate, index: this.ships.indexOf(fs) };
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
    if (fs.stores.hold.length) return no(`${fs.name} has cargo aboard: fly her and sell it first`);
    let credits: number;
    if (fs.hire) credits = -Fleet.hireBill(fs.hire, t);
    else {
      const g = gearById(fs.stores.gear), gr = grappleById(fs.stores.grapple);
      credits = resaleOf(SHIP_CLASSES[fs.cls], fs.ship.hull) + (g ? Math.round(g.price * g.resale) : 0) + (gr ? Math.round(gr.price * gr.resale) : 0);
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

  /** Why this ship cannot go on that host's cradle, or null if she can. */
  mountRefusal(fs: FleetShip, host: FleetShip): string | null {
    if (fs === host) return 'A ship cannot ride on herself';
    const no = SHIP_CLASSES[fs.cls].cradleRefusal;
    if (no) return no;
    if (SHIP_CLASSES[host.cls].cradles <= this.carried(host).filter((c) => c !== fs).length) return `${host.name} has no free cradle`;
    return null;
  }

  /** Put a ship on a host's cradle (yard work, or a capture), counting her mass in the host's. Returns why not, or null. */
  mount(fs: FleetShip, host: FleetShip): string | null {
    const no = this.mountRefusal(fs, host);
    if (no) return no;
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
    if (h.burn || h.controls.main > 0) return `${host.name}'s drive is firing`;
    this.ride(fs);
    const out = qrotate(h.q, CRADLE.axis, vec3());
    const v = vec3(fs.ship.v.x + out.x * push, fs.ship.v.y + out.y * push, fs.ship.v.z + out.z * push);
    const q = fs.ship.q;
    fs.ship.place(fs.ship.parent, { ...fs.ship.r }, v, h.t);
    fs.ship.q = q;
    fs.carriedBy = null;
    this.reload(host);
    return i;
  }

  /** The flown lander's port against the nearest free cradle of another ship of the fleet within `within` m, or null. */
  cradleApproach(within = 2000): CradleApproach | null {
    const me = this.current, s = me.ship;
    if (SHIP_CLASSES[me.cls].cradleRefusal !== null || s.docked || s.landed) return null;
    const P = portOf(s);
    const p = qrotate(s.q, P.pos, vec3()), pa = qrotate(s.q, P.axis, vec3());
    const pv = qrotate(s.q, cross(s.w, P.pos), vec3());
    let best: CradleApproach | null = null;
    for (const host of this.ships) {
      const h = host.ship;
      if (host === me || h.parent !== s.parent || SHIP_CLASSES[host.cls].cradles <= this.carried(host).length) continue;
      const c = qrotate(h.q, CRADLE.pos, vec3()), ca = qrotate(h.q, CRADLE.axis, vec3());
      const cv = qrotate(h.q, cross(h.w, CRADLE.pos), vec3());
      const dx = s.r.x + p.x - h.r.x - c.x, dy = s.r.y + p.y - h.r.y - c.y, dz = s.r.z + p.z - h.r.z - c.z;
      const range = Math.hypot(dx, dy, dz);
      if (range > within || (best && range >= best.range)) continue;
      const vx = s.v.x + pv.x - h.v.x - cv.x, vy = s.v.y + pv.y - h.v.y - cv.y, vz = s.v.z + pv.z - h.v.z - cv.z;
      const facing = -(pa.x * ca.x + pa.y * ca.y + pa.z * ca.z);
      best = {
        host, range,
        speed: Math.hypot(vx, vy, vz),
        closing: -(vx * ca.x + vy * ca.y + vz * ca.z),
        angle: (Math.acos(Math.min(1, Math.max(-1, facing))) * 180) / Math.PI,
      };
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
      s.free = false;
      this.ride(me);
      this.switchTo(this.ships.indexOf(ap.host));
      this.reload(ap.host);
      return 'recovered';
    }
    // Too fast or too crooked: she rebounds off the cradle, keeping a third of her speed into it.
    const ca = qrotate(ap.host.ship.q, CRADLE.axis, vec3());
    if (ap.closing > 0) {
      const k = 1.35 * ap.closing;
      s.v.x += k * ca.x; s.v.y += k * ca.y; s.v.z += k * ca.z;
    }
    return 'bumped';
  }

  // ------------------------------------------------------------ describing

  /** Where she is, in words. */
  where(fs: FleetShip): string {
    const s = fs.ship;
    if (fs.carriedBy) return `on ${this.byId(fs.carriedBy)?.name ?? 'a host'}'s cradle`;
    if (s.crashed) return s.wreckedOn ? (/^(burnt up|broke up)/.test(s.wreckedOn) ? s.wreckedOn : `wrecked on ${s.wreckedOn}`) : `wrecked on ${s.parent.def.name}`;
    if (s.docked) return `docked at ${s.docked.station.def.name}`;
    if (s.landed?.clamped) return `clamped to ${s.parent.def.name}`;
    if (s.landed) return `landed on ${s.parent.def.name}`;
    if (s.habLanded && s.habitat) return `standing in ${s.habitat.def.name}`;
    if (s.el.e < 1 && s.el.a * (1 + s.el.e) < s.parent.soi) return `orbiting ${s.parent.def.name}`;
    return `coasting, ${s.parent.def.name}'s sphere`;
  }

  /** One line of figures for each ship. */
  list(): { i: number; id: string; name: string; cls: string; where: string; fuel: number; cargo: number; hold: number; hull: number; active: boolean; carried: string | null; hired: boolean }[] {
    return this.ships.map((fs, i) => {
      const st = this.storesOf(fs);
      return {
        i, id: fs.id, name: fs.name, cls: SHIP_CLASSES[fs.cls].name, where: this.where(fs),
        fuel: fs.ship.propellant, cargo: cargoMass(accountOf(st)), hold: st.holdCapacity, hull: fs.ship.hull,
        active: i === this.active, carried: fs.carriedBy, hired: !!fs.hire,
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
        hire: fs.hire ? { ...fs.hire } : null,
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
        ship.obstacle = cockpit.obstacle;
        ship.judge = cockpit.judge;
      }
      const stores = f.stores ? copyStores(f.stores) : emptyStores(f.cls);
      stores.hold = stores.hold.filter((l) => goodById(l.good as GoodId) && l.units > 0);
      ships.push({ id: f.id, name: f.name, cls: f.cls, ship, stores, carriedBy: f.carriedBy, hire: f.hire ? { ...f.hire } : null });
    });
    this.ships = ships;
    this.active = snap.active;
    this.seq = snap.seq;
    for (const fs of this.ships) if (fs.carriedBy) this.ride(fs);
    for (const fs of this.ships) this.refit(fs);
  }

  /** A fleet of one: the flown ship, of this class (a new game, or an old save). */
  reset(cockpit: Ship, cls: ClassId = 'packet'): void {
    this.ships = [{ id: 's1', name: SHIP_CLASSES[cls].name, cls, ship: cockpit, stores: emptyStores(cls), carriedBy: null, hire: null }];
    this.active = 0;
    this.seq = 1;
    this.refit(this.current);
  }
}

/** The saved fleet of an old save: the one ship she flew, a Packet. */
export const fleetOfOne = (): FleetSnap => ({
  active: 0, seq: 1,
  ships: [{ id: 's1', name: 'Packet', cls: 'packet', ship: null, stores: null, carriedBy: null, hire: null }],
});
