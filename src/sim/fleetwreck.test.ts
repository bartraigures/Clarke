// A wreck is not the end while another sound ship remains (sim/fleet.ts,
// owner 2026-12-13): the ships that could be flown instead, nearest first;
// switching away from a wreck (whatever her throttle was doing); a host's
// riders lost with her in the ground or the air, sound after a wreck in open
// space and taken off her when flown; game over only with nothing left.
import { describe, expect, it } from 'vitest';
import { vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { createEconomy, type Economy } from './trade';
import { Fleet } from './fleet';

const T0 = 8.1e8;

/** A Packet with a pinnace bought onto her cradle at High Dock, then put in a 100 km lunar orbit, flown. */
function setup(hired = false) {
  const sys = new System(SOL);
  sys.update(T0);
  const econ: { e: Economy } = { e: createEconomy({ credits: 3e6 }) };
  const earth = sys.get('earth'), moon = sys.get('moon'), highdock = sys.get('highdock');
  const ship = new Ship(earth, { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
  const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id));
  Fleet.dockAt(ship, highdock, fleet.freePort(highdock)!);
  const q = hired ? fleet.hire(highdock, T0, true) : fleet.buy('lander', highdock, T0, true);
  expect(q.ok).toBe(true);
  const host = fleet.current, pin = fleet.ships[q.index!];
  const r = moon.def.radius + 1e5;
  ship.undock(vec3());
  ship.place(moon, vec3(r, 0, 0), vec3(0, Math.sqrt(moon.def.mu / r), 0), T0);
  fleet.advance(T0);
  return { sys, econ, ship, fleet, moon, highdock, host, pin, index: q.index! };
}

/** The flown ship struck the ground (as ship.ts does it: crashed, no structure named). */
function impact(s: Ship) {
  s.crashed = true;
  s.free = false;
  s.hull = 0;
}

describe('a wreck with other ships in the fleet', () => {
  it('the only ship wrecked: nothing to fly, game over', () => {
    const f = setup();
    f.fleet.launch(f.index);
    f.pin.ship.wreck('a test');
    impact(f.ship);
    expect(f.fleet.anySound()).toBe(false);
    expect(f.fleet.rescue()).toEqual([]);
  });

  it('a flown pinnace wrecked: her sound host is offered, and switching to her works', () => {
    const f = setup();
    expect(f.fleet.launch(f.index)).toBe(f.index);
    expect(f.fleet.switchTo(f.index)).toBeNull();
    expect(f.fleet.current).toBe(f.pin);
    f.ship.controls.main = 1; // throttle open when she hit
    impact(f.ship);
    expect(Fleet.leaveRefusal(f.ship)).toBeNull();
    expect(f.fleet.anySound()).toBe(true);
    const r = f.fleet.rescue();
    expect(r.map((c) => c.i)).toEqual([0]);
    expect(r[0].distance).toBeLessThan(100);
    expect(f.fleet.switchTo(0)).toBeNull();
    expect(f.fleet.current).toBe(f.host);
    expect(f.fleet.cockpit.crashed).toBe(false);
    // The wreck stays in the list, where she fell.
    expect(f.pin.ship.crashed).toBe(true);
    expect(f.fleet.where(f.pin)).toMatch(/wrecked on Moon/);
    expect(f.fleet.list()[f.index].wreck).toBe(true);
  });

  it('nearest first; a ship riding a sound host is reached through her host, not listed', () => {
    const f = setup();
    // A hoy bought at High Dock (far, by Earth), and a second one put in lunar orbit beside the Packet.
    Fleet.dockAt(f.ship, f.highdock, f.fleet.freePort(f.highdock)!);
    const far = f.fleet.buy('hoy', f.highdock, T0, true).index!;
    const near = f.fleet.buy('hoy', f.highdock, T0, true).index!;
    const r0 = f.moon.def.radius + 1e5;
    f.ship.undock(vec3());
    f.ship.place(f.moon, vec3(r0, 0, 0), vec3(0, Math.sqrt(f.moon.def.mu / r0), 0), T0);
    const n = f.fleet.ships[near].ship;
    n.undock(vec3());
    n.place(f.moon, vec3(r0, 2000, 0), vec3(0, Math.sqrt(f.moon.def.mu / r0), 0), T0);
    f.fleet.advance(T0);
    // Fly the near hoy and wreck her: the Packet (with the pinnace on her cradle) is nearer than the far hoy.
    expect(f.fleet.switchTo(near)).toBeNull();
    impact(f.ship);
    const order = f.fleet.rescue().map((c) => c.i);
    expect(order).toEqual([0, far]);
    expect(order).not.toContain(f.index);
  });

  it('a hired ship counts as a ship to fly', () => {
    const f = setup(true);
    f.fleet.launch(f.index);
    impact(f.ship);
    f.fleet.advance(T0);
    expect(f.fleet.rescue().map((c) => c.i)).toEqual([f.index]);
    expect(f.fleet.switchTo(f.index)).toBeNull();
    expect(f.fleet.current.hire).not.toBeNull();
  });
});

describe('a wrecked host\'s cradle', () => {
  it('struck into the ground: the pinnace on her cradle is lost with her, and the game is over', () => {
    const f = setup();
    impact(f.ship);
    const news = f.fleet.advance(T0 + 1);
    expect(news.join()).toMatch(/lost with her/);
    expect(f.pin.ship.crashed).toBe(true);
    expect(f.pin.carriedBy).toBeNull();
    expect(f.fleet.carried(f.host)).toEqual([]);
    expect(f.fleet.anySound()).toBe(false);
    expect(f.fleet.rescue()).toEqual([]);
    // Said once only.
    expect(f.fleet.advance(T0 + 2)).toEqual([]);
  });

  it('burnt up in air: lost with her too', () => {
    const f = setup();
    f.ship.wreck('burnt up in the air of Venus');
    expect(Fleet.ridersLost(f.ship)).toBe(true);
    f.fleet.advance(T0 + 1);
    expect(f.pin.ship.crashed).toBe(true);
    expect(f.fleet.where(f.pin)).toMatch(/^burnt up/);
  });

  it('wrecked in open space: the pinnace is sound, offered, and launched off the wreck when flown', () => {
    const f = setup();
    f.ship.controls.main = 1;
    f.ship.wreck('damage');
    expect(f.ship.controls.main).toBe(0);
    expect(Fleet.ridersLost(f.ship)).toBe(false);
    f.fleet.advance(T0 + 1);
    expect(f.pin.ship.crashed).toBe(false);
    expect(f.pin.carriedBy).toBe(f.host.id);
    expect(f.fleet.rescue().map((c) => c.i)).toEqual([f.index]);
    expect(f.fleet.switchTo(f.index)).toBeNull();
    expect(f.fleet.current).toBe(f.pin);
    expect(f.pin.carriedBy).toBeNull();
    expect(f.fleet.cockpit.crashed).toBe(false);
    expect(f.fleet.cockpit.parent).toBe(f.moon);
    expect(f.host.ship.crashed).toBe(true);
    // The wreck, her cradle empty now, can be abandoned.
    expect(f.fleet.abandon(0)).toBeNull();
    expect(f.fleet.ships).toHaveLength(1);
  });

  it('a space wreck with a ship still on her cradle cannot be scrapped or abandoned', () => {
    const f = setup();
    // A hoy is flown; the Packet, the pinnace still on her cradle, is wrecked in a collision.
    Fleet.dockAt(f.ship, f.highdock, f.fleet.freePort(f.highdock)!);
    const hoy = f.fleet.buy('hoy', f.highdock, T0, true).index!;
    expect(f.fleet.switchTo(hoy)).toBeNull();
    f.host.ship.wreck('a collision');
    f.fleet.advance(T0 + 1);
    expect(f.pin.ship.crashed).toBe(false);
    expect(f.fleet.abandon(0)).toMatch(/cradle/);
  });

  it('wrecked while docked: the pinnace is stowed at the station when flown', () => {
    const f = setup();
    Fleet.dockAt(f.ship, f.highdock, f.fleet.freePort(f.highdock)!);
    f.ship.wreck('damage');
    f.fleet.advance(T0 + 1);
    expect(f.fleet.switchTo(f.index)).toBeNull();
    expect(f.fleet.current).toBe(f.pin);
    expect(f.fleet.cockpit.docked?.station).toBe(f.highdock);
  });
});
