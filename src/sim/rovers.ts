// The player's rovers (docs/rovers.md stage 1): bought at a yard, carried in
// a ship's hold, driven off beside her once she is landed, and stowed again
// when driven back alongside. Pure, DOM-free; main.ts drives the one being
// driven and moves the others on (a parked rover only draws her standby power).
//
// A rover is not a ship of the fleet (sim/fleet.ts): she never flies, and
// nothing of a ship's (orbits, docking, autopilots) applies to her. She is
// listed beside the fleet in its panel, and her mass rides in her host's
// hold like cargo (Fleet.extraLoad).
import { offsetLatLon, rangeBearing, type Ground } from './surface';
import type { FleetShip } from './fleet';
import { SHIP_CLASSES } from './shipclass';
import { ROVER_CLASSES, isRoverClass, newRover, roverTonnes, speedOf, type RoverClassId, type RoverState } from './rover';

export interface RoverUnit {
  /** Unique, kept in saves. */
  id: string;
  name: string;
  cls: RoverClassId;
  /** The fleet ship whose hold she rides in, by id; null when she is out on the ground. */
  aboard: string | null;
  /** Out on the ground: her state; null while aboard. */
  st: RoverState | null;
}

export interface RoverParkSnap {
  seq: number;
  rovers: RoverUnit[];
}

/** How far beside her host a rover is set down, beyond the host's legs, m. */
export const DEPLOY_OFF = 12;
/** How near (beyond her host's legs) and how slow she must be to drive back aboard, m and m/s. */
export const STOW_REACH = 25;
export const STOW_SPEED = 0.5;

/** A fleet ship's legs' half-span (or her belly's), m: where her feet are. */
export const footOf = (fs: FleetShip) => {
  const c = SHIP_CLASSES[fs.cls];
  return (c.legs ?? c.belly).span / 2;
};

const cr = (n: number) => `${Math.round(n).toLocaleString('en-GB')} cr`;

export class Motorpool {
  rovers: RoverUnit[] = [];
  private seq = 1;

  byId(id: string): RoverUnit | undefined {
    return this.rovers.find((r) => r.id === id);
  }

  /** The rovers in a ship's hold. */
  aboard(shipId: string): RoverUnit[] {
    return this.rovers.filter((r) => r.aboard === shipId);
  }

  /** Tonnes of rover in a ship's hold (crew and kit included). */
  tonnesAboard(shipId: string): number {
    let t = 0;
    for (const r of this.rovers) if (r.aboard === shipId) t += roverTonnes(ROVER_CLASSES[r.cls]);
    return t;
  }

  /** The rovers out on a body's ground. */
  out(bodyId?: string): RoverUnit[] {
    return this.rovers.filter((r) => r.st && (!bodyId || r.st.body === bodyId));
  }

  /**
   * Why a ship cannot take a rover into her hold (null: she can): she must
   * be a ship that lands, with room left in her hold (`cargo`: tonnes of
   * cargo she has aboard already).
   */
  carryRefusal(fs: FleetShip, cls: RoverClassId, cargo: number): string | null {
    const c = SHIP_CLASSES[fs.cls], rc = ROVER_CLASSES[cls];
    if (c.landRefusal) return `${fs.name} never lands: a rover rides in a lander`;
    if (fs.ship.crashed) return `${fs.name} is a wreck`;
    const room = c.holdTonnes - cargo - this.tonnesAboard(fs.id);
    if (room < roverTonnes(rc) - 1e-9) {
      const other = this.tonnesAboard(fs.id);
      const what = [cargo > 0.05 ? `${cargo.toFixed(1)} t of cargo` : '', other > 0.05 ? `${other.toFixed(1)} t of rovers` : ''].filter(Boolean).join(' and ');
      const need = roverTonnes(rc) - Math.max(0, room);
      return `${fs.name}'s hold has ${Math.max(0, room).toFixed(1)} t free of ${c.holdTonnes} t${what ? ` (${what} aboard)` : ''}; a ${rc.name.toLowerCase()} takes ${roverTonnes(rc).toFixed(1)} t.` +
        (cargo > 0.05 ? ` Sell or unload ${need.toFixed(1)} t of cargo first (b: services)` : '');
    }
    return null;
  }

  /** Buy a rover into a ship's hold (the purse is the caller's). Returns her, or why not. */
  buy(cls: RoverClassId, host: FleetShip, cargo: number, credits: number): RoverUnit | string {
    if (!isRoverClass(cls)) return `No such rover: ${String(cls)}`;
    const rc = ROVER_CLASSES[cls];
    if (rc.price > credits) return `A ${rc.name.toLowerCase()} costs ${cr(rc.price)}; you have ${cr(credits)}`;
    const no = this.carryRefusal(host, cls, cargo);
    if (no) return no;
    return this.add(cls, host.id);
  }

  /** Resale at a yard: 70% of new, less her damage. */
  static resale(u: RoverUnit): number {
    return Math.round(0.7 * ROVER_CLASSES[u.cls].price * Math.max(0, Math.min(1, u.st?.hull ?? 1)));
  }

  /** Sell a rover from a ship's hold (the purse is the caller's): her price, or why not. */
  sell(id: string, hostId: string): number | string {
    const u = this.byId(id);
    if (!u) return 'No such rover';
    if (u.aboard !== hostId) return `${u.name} is not aboard`;
    this.rovers = this.rovers.filter((r) => r !== u);
    return Motorpool.resale(u);
  }

  add(cls: RoverClassId, aboard: string | null, st: RoverState | null = null): RoverUnit {
    const id = `r${this.seq++}`;
    const n = this.rovers.filter((r) => r.cls === cls).length + 1;
    const u: RoverUnit = { id, name: `${ROVER_CLASSES[cls].name} ${n}`, cls, aboard, st };
    this.rovers.push(u);
    return u;
  }

  /** Why she cannot be driven off her host now (null: she can). */
  deployRefusal(u: RoverUnit, host: FleetShip | undefined, ground: Ground | null): string | null {
    if (u.st) return `${u.name} is out already`;
    if (!host || u.aboard !== host.id) return `${u.name} is not aboard`;
    const L = host.ship.landed;
    if (!L) return `${host.name} must be landed to set a rover down`;
    if (L.clamped) return `${host.name} is clamped to a rock, not standing on ground`;
    if (L.deck) return `${host.name} stands on a floating station's deck: nowhere to drive`;
    if (host.ship.crashed) return `${host.name} is a wreck`;
    if (!ground) return `No ground here a rover can drive on`;
    return null;
  }

  /**
   * Drive her off her landed host: she is set down beside her, DEPLOY_OFF m
   * beyond the host's feet on her east side, facing away, on the ground as it is.
   */
  deploy(u: RoverUnit, host: FleetShip, ground: Ground, t: number, side = 90): string | null {
    const no = this.deployRefusal(u, host, ground);
    if (no) return no;
    const L = host.ship.landed!;
    const off = footOf(host) + DEPLOY_OFF + ROVER_CLASSES[u.cls].length / 2;
    const a = side * Math.PI / 180;
    const at = offsetLatLon(L.lat, L.lon, off * Math.sin(a), off * Math.cos(a), L.groundRadius);
    u.st = newRover(u.cls, L.body, at.lat, at.lon, a, ground, t);
    u.aboard = null;
    return null;
  }

  /** How far she is from a landed ship's feet, m (Infinity if the ship is not on her ground). */
  static gap(u: RoverUnit, host: FleetShip): number {
    const L = host.ship.landed, s = u.st;
    if (!L || !s || L.body !== s.body || L.deck) return Infinity;
    return rangeBearing(s.lat, s.lon, L.lat, L.lon, L.groundRadius).range - footOf(host) - ROVER_CLASSES[u.cls].length / 2;
  }

  /** Why she cannot drive aboard `host` now (null: she can). */
  stowRefusal(u: RoverUnit, host: FleetShip, cargo: number): string | null {
    const s = u.st;
    if (!s) return `${u.name} is aboard already`;
    if (!host.ship.landed || host.ship.landed.clamped || host.ship.landed.deck) return `${host.name} is not standing on the ground`;
    if (s.tipped) return `${u.name} is on her side`;
    if (s.hull <= 0) return `${u.name} is a wreck: she cannot drive aboard`;
    const gap = Motorpool.gap(u, host);
    if (!(gap <= STOW_REACH)) return `Drive within ${STOW_REACH} m of ${host.name} first (${Number.isFinite(gap) ? `${Math.round(gap)} m` : 'not here'})`;
    if (speedOf(s) > STOW_SPEED) return `Stop beside ${host.name} first`;
    return this.carryRefusal(host, u.cls, cargo);
  }

  /** Drive her into her host's hold (her power store is charged from the ship's). */
  stow(u: RoverUnit, host: FleetShip, cargo: number): string | null {
    const no = this.stowRefusal(u, host, cargo);
    if (no) return no;
    u.aboard = host.id;
    u.st = null;
    return null;
  }

  /** The nearest landed ship (of these) she could drive aboard, within reach, or null. */
  nearestHost(u: RoverUnit, ships: readonly FleetShip[]): FleetShip | null {
    let best: FleetShip | null = null, d = Infinity;
    for (const fs of ships) {
      const g = Motorpool.gap(u, fs);
      if (g < d) { d = g; best = fs; }
    }
    return best && d <= STOW_REACH ? best : null;
  }

  /** Rovers aboard a ship that is no longer in the fleet go with her (sold, scrapped, abandoned). Returns their names. */
  dropOrphans(fleetIds: ReadonlySet<string>): string[] {
    const lost = this.rovers.filter((r) => r.aboard && !fleetIds.has(r.aboard));
    this.rovers = this.rovers.filter((r) => !lost.includes(r));
    return lost.map((r) => r.name);
  }

  /** Where she is, in words. */
  where(u: RoverUnit, shipName: (id: string) => string, bodyName: (id: string) => string): string {
    if (u.aboard) return `in ${shipName(u.aboard)}'s hold`;
    const s = u.st!;
    const state = s.hull <= 0 ? 'wrecked' : s.tipped ? 'on her side' : s.auto ? `driving to ${s.auto.name}` : speedOf(s) > 0.1 ? 'driving' : 'parked';
    return `${state} on ${bodyName(s.body)}, ${s.lat.toFixed(3)}°, ${s.lon.toFixed(3)}°`;
  }

  snapshot(): RoverParkSnap {
    return { seq: this.seq, rovers: this.rovers.map((r) => ({ ...r, st: r.st ? { ...r.st, auto: r.st.auto ? { ...r.st.auto } : null } : null })) };
  }

  restore(snap: RoverParkSnap | undefined | null): void {
    this.rovers = [];
    this.seq = 1;
    if (!snap) return;
    this.seq = Number.isInteger(snap.seq) && snap.seq > 0 ? snap.seq : 1;
    for (const r of snap.rovers ?? []) {
      if (!r || !isRoverClass(r.cls) || typeof r.id !== 'string') continue;
      const st = r.st ? { ...r.st, auto: r.st.auto ? { ...r.st.auto } : null } : null;
      this.rovers.push({ id: r.id, name: String(r.name ?? r.id), cls: r.cls, aboard: st ? null : r.aboard ?? null, st });
    }
  }
}

