// Hands (sim/fleet.ts signOn, payOff, crewShort): signed on in port for a fee
// (sim/trade.ts signOnFee), up to her full complement; a short-handed ship in
// port may be boarded but not sailed; one adrift still needs a prize crew;
// the hands survive a save.
import { describe, expect, it } from 'vitest';
import { qFromAxes, qrotate } from './quat';
import { vec3, type Vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { SIGN_ON_FEE, createEconomy, signOnFee, type Economy } from './trade';
import { Fleet, type FleetSnap } from './fleet';
import { SHIP_CLASSES } from './shipclass';
import { SHIP_PORT } from './docking';
import { minCrew } from './boarding';
import { fullComplement } from './prize';

const T0 = 8.1e8;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);

function setup(credits = 3e6) {
  const sys = new System(SOL);
  sys.update(T0);
  const econ: { e: Economy } = { e: createEconomy({ credits }) };
  const earth = sys.get('earth');
  const ship = new Ship(earth, { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
  const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id));
  fleet.feeAt = (id) => signOnFee(econ.e, id);
  return { sys, econ, ship, fleet, highdock: sys.get('highdock') };
}

function dockFlown(f: ReturnType<typeof setup>, station: Body) {
  const port = f.fleet.freePort(station)!;
  const nose = vec3(-port.axis.x, -port.axis.y, -port.axis.z);
  const ref = Math.abs(nose.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
  const side = vec3(ref.y * nose.z - ref.z * nose.y, ref.z * nose.x - ref.x * nose.z, ref.x * nose.y - ref.y * nose.x);
  const m = len(side); side.x /= m; side.y /= m; side.z /= m;
  const up = vec3(nose.y * side.z - nose.z * side.y, nose.z * side.x - nose.x * side.z, nose.x * side.y - nose.y * side.x);
  const s = f.ship;
  s.parent = station.parent!;
  s.q = qFromAxes(nose, side, up);
  const tip = qrotate(s.q, (s.port ?? SHIP_PORT).pos, vec3());
  s.dock(station, vec3(port.pos.x - tip.x, port.pos.y - tip.y, port.pos.z - tip.z));
}

/** The Packet docked at High Dock, with a bought hoy berthed there that has no hands. */
function shortHoy(credits = 3e6) {
  const f = setup(credits);
  dockFlown(f, f.highdock);
  const q = f.fleet.buy('hoy', f.highdock, T0, true);
  const i = q.index!;
  const hoy = f.fleet.ships[i];
  hoy.hands = 0;
  f.fleet.markCrew();
  return { ...f, i, hoy };
}

describe('signing on hands', () => {
  it('the fee is one figure, a little cheaper at big ports, within 0.8-1.2 of it', () => {
    const e = createEconomy();
    for (const id of e.sites.keys()) {
      const fee = signOnFee(e, id);
      expect(fee).toBeGreaterThanOrEqual(0.8 * SIGN_ON_FEE);
      expect(fee).toBeLessThanOrEqual(1.2 * SIGN_ON_FEE);
    }
    expect(SIGN_ON_FEE).toBeGreaterThanOrEqual(1500);
    expect(SIGN_ON_FEE).toBeLessThanOrEqual(3000);
  });

  it('costs money per hand and is capped at her full complement', () => {
    const f = shortHoy();
    const a = f.econ.e.account, before = a.credits, fee = signOnFee(f.econ.e, 'highdock');
    const full = fullComplement(SHIP_CLASSES.hoy);
    expect(f.fleet.crew(f.hoy)).toMatchObject({ hands: 0, min: minCrew(SHIP_CLASSES.hoy.crew), full, port: 'High Dock', fee });
    // A quote moves nothing.
    expect(f.fleet.signOn(f.i, 1, false)).toMatchObject({ ok: true, credits: fee, n: 1 });
    expect(a.credits).toBe(before);
    const d = f.fleet.signOn(f.i, 1);
    expect(d.ok).toBe(true);
    expect(a.credits).toBe(before - fee);
    expect(f.fleet.handsOf(f.hoy)).toBe(1);
    // Asking for a hundred signs on only as many as her berths take.
    const all = f.fleet.signOn(f.i, 100);
    expect(all.n).toBe(full - 1);
    expect(f.fleet.handsOf(f.hoy)).toBe(full);
    expect(a.credits).toBe(before - full * fee);
    expect(f.fleet.signOn(f.i, 1).ok).toBe(false); // full
    // Paying off: no refund.
    const p = f.fleet.payOff(f.i, 2);
    expect(p.ok).toBe(true);
    expect(f.fleet.handsOf(f.hoy)).toBe(full - 2);
    expect(a.credits).toBe(before - full * fee);
  });

  it('signs on to make up lives lost: hands aboard, not the stored figure, are capped', () => {
    const f = setup();
    dockFlown(f, f.highdock);
    f.ship.casualties = 3; // the Packet lost three
    const full = fullComplement(SHIP_CLASSES.packet);
    expect(f.fleet.handsOf(f.fleet.current)).toBe(full - 3);
    const d = f.fleet.signOn(0, 10);
    expect(d.n).toBe(3);
    expect(f.fleet.handsOf(f.fleet.current)).toBe(full);
  });

  it('is refused when you cannot afford it, and away from a station', () => {
    const f = shortHoy();
    const a = f.econ.e.account;
    a.credits = 100;
    const r = f.fleet.signOn(f.i, 2);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/you have/);
    expect(f.fleet.handsOf(f.hoy)).toBe(0);
    expect(a.credits).toBe(100);
    a.credits = 1e6;
    f.hoy.ship.undock(vec3(0, 0, 0.2));
    expect(f.fleet.portFor(f.hoy)).toBeNull();
    const away = f.fleet.signOn(f.i, 2);
    expect(away.ok).toBe(false);
    expect(away.reason).toMatch(/not at a station/);
    expect(f.fleet.payOff(f.i, 1).ok).toBe(false);
  });

  it('a short-handed ship in port can be boarded but not sailed; signing on frees her', () => {
    const f = shortHoy();
    expect(f.hoy.ship.shortHanded).toMatch(/needs 2 to sail: sign on 2 more at High Dock/);
    expect(f.fleet.switchTo(f.i)).toBeNull();
    expect(f.fleet.active).toBe(f.i);
    // The cockpit object is the hoy now, and still marked short (main.ts crewHold refuses u, lift-off, Go to).
    expect(f.ship.shortHanded).toMatch(/sign on/);
    expect(f.fleet.crewShort(f.fleet.current)).toMatch(/High Dock's station services/);
    expect(f.ship.docked?.station).toBe(f.highdock);
    // Sign on enough to sail.
    expect(f.fleet.signOn(f.i, 2).ok).toBe(true);
    expect(f.ship.shortHanded).toBeNull();
    expect(f.fleet.crewShort(f.fleet.current)).toBeNull();
  });

  it('a short-handed ship adrift cannot be boarded: a prize crew first', () => {
    const f = shortHoy();
    f.hoy.ship.undock(vec3(0, 0, 0.2));
    f.fleet.markCrew();
    const no = f.fleet.switchTo(f.i);
    expect(no).toMatch(/put a prize crew aboard/);
    expect(f.fleet.active).toBe(0);
    // Sending hands across from the Packet (as a prize crew is) lets her sail.
    expect(f.fleet.sendCrew(f.fleet.current, f.hoy, 2)).toBeNull();
    expect(f.fleet.switchTo(f.i)).toBeNull();
  });

  it('a wreck needs no hands to be boarded, and none can be signed on', () => {
    const f = shortHoy();
    f.hoy.ship.crashed = true;
    expect(f.fleet.crewShort(f.hoy)).toBeNull();
    expect(f.fleet.signOn(f.i, 1).ok).toBe(false);
  });

  it('hands signed on survive a save', () => {
    const f = shortHoy();
    f.fleet.signOn(f.i, 2);
    f.fleet.switchTo(f.i); // fly her, so her hands are the active ship's in the save
    const snap = JSON.parse(JSON.stringify(f.fleet.snapshot())) as FleetSnap;
    const shipSnap = JSON.parse(JSON.stringify(f.ship.snapshot()));
    const sys = new System(SOL);
    sys.update(T0);
    const cockpit = new Ship(sys.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
    cockpit.restore(shipSnap, (id) => sys.get(id));
    const econ = createEconomy({ credits: 1 });
    const g = new Fleet(cockpit, () => econ.account, (id) => sys.get(id));
    g.restore(snap, cockpit);
    expect(g.handsOf(g.ships[f.i])).toBe(2);
    expect(g.handsOf(g.ships[0])).toBe(fullComplement(SHIP_CLASSES.packet));
    g.markCrew();
    expect(g.ships[f.i].ship.shortHanded).toBeNull();
  });
});
