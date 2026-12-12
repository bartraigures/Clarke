// Bringing a pinnace back to her Packet: the autopilot to one of your own
// ships (sim/rendezvous.ts, on sim/autopilot.ts), and the cradle docking
// autopilot (sim/cradlepilot.ts).
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stateAt, vec3, type Vec3 } from './kepler';
import { qFromAxes, qrotate } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { createEconomy } from './trade';
import { Fleet, type FleetShip } from './fleet';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { CradlePilot, cradleFix, sweptClearance } from './cradlepilot';
import { berthBehind, planLeg, standoffFor } from './autopilot';
import { SHIP_STANDOFF, shipBody, shipGoal, shipReach, shipsToMeet } from './rendezvous';
import { menuHtml, shipDestinations } from '../ui/plan';
import { MIDBAY, levelledFor, siteFrame, terrainGround, type HeightMap } from './surface';
import { SurfacePilot, choosePad, parkedAt } from './surfacepilot';

const T0 = 8.1e8;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** A pinnace flown (the fleet's cockpit) and a Packet not flown, both round `parentId`; the Packet on the orbit given. */
function pair(parentId: string, packetEl: { a: number; e: number; i: number; lan: number; argp: number; M0: number }, t = T0) {
  const sys = new System(SOL);
  sys.update(t);
  const P = sys.get(parentId);
  const econ = createEconomy({ credits: 1e5 });
  const pin = new Ship(P, { ...packetEl, epoch: t }, t);
  const fleet = new Fleet(pin, () => econ.account, (id) => sys.get(id), 'lander');
  const packet = new Ship(P, { ...packetEl, epoch: t }, t);
  fitClass(packet, SHIP_CLASSES.packet);
  const host: FleetShip = { id: 's2', name: 'Packet', cls: 'packet', ship: packet, stores: { holdCapacity: 300, hold: [], gear: null, grapple: null, arms: {} }, carriedBy: null, slot: null, hire: null, water: 0 };
  fleet.ships.push(host);
  return { sys, P, fleet, pin, packet, host };
}

/** Fly a cradle pilot for up to `limit` s in 5 s calls (it moves the host along with her). */
function run(pilot: CradlePilot, limit: number, watch?: () => void): number {
  const t0 = pilot.ship.t;
  while (pilot.ship.t - t0 < limit) {
    const t = pilot.ship.t + 5;
    const done = pilot.flyTo(t);
    if (done) return pilot.ship.t - t0;
    watch?.();
    if (pilot.ship.crashed) break;
  }
  console.log('gave up:', pilot.status, pilot.phase, cradleFix(pilot.ship, pilot.host));
  return -1;
}

describe('the cradle docking autopilot', () => {
  for (const [where, side] of [['off to one side', vec3(3000, -2500, 2800)], ['straight above her roof', vec3(0, 0, 1)]] as const) {
    it(`takes a pinnace 5 km off a Packet in lunar orbit (${where}) back onto the cradle: recovered, no bump, clear of her hull`, () => {
      const moon = new System(SOL).get('moon');
      const f = pair('moon', { a: moon.def.radius + 100e3, e: 0.001, i: 0.4, lan: 1, argp: 0, M0: 0.3 });
      // The Packet turned some way; the pinnace 5 km off, drifting a little, nose any old way.
      f.packet.q = qFromAxes(vec3(0.6, 0.8, 0), vec3(-0.8, 0.6, 0), vec3(0, 0, 1));
      const off = qrotate(f.packet.q, side, vec3());
      const m = 5000 / len(off);
      f.pin.place(f.P, vec3(f.packet.r.x + off.x * m, f.packet.r.y + off.y * m, f.packet.r.z + off.z * m), vec3(f.packet.v.x + 0.3, f.packet.v.y, f.packet.v.z - 0.2), T0);
      f.pin.q = qFromAxes(vec3(0, 0, 1), vec3(0, 1, 0), vec3(-1, 0, 0));
      const pinFs = f.fleet.current;
      let bumps = 0, closest = Infinity;
      const pilot = new CradlePilot(f.pin, f.packet, 'Packet', () => {
        const h = f.fleet.cradleContact();
        if (h === 'bumped') bumps++;
        return h;
      });
      const took = run(pilot, 3 * 3600, () => {
        // Her port, outside the last stretch up the cradle's axis: never near the Packet's hull.
        const fx = cradleFix(f.pin, f.packet);
        if (f.fleet.current === pinFs && !(fx.off < 5 && fx.along < 60)) closest = Math.min(closest, pilot.clearance(fx.rel) + 30);
      });
      console.log(`cradle from 5 km ${where} took`, took.toFixed(0), 's; port closest to the hull', closest.toFixed(0), 'm');
      expect(took).toBeGreaterThan(0);
      expect(bumps).toBe(0);
      expect(pilot.bumps).toBe(0);
      expect(closest).toBeGreaterThan(15);
      expect(pinFs.carriedBy).toBe('s2');
      expect(f.fleet.current).toBe(f.host); // the Packet is flown again, her pinnace aboard
      expect(f.fleet.current.ship).toBe(f.pin); // (the cockpit object is hers now)
    });
  }

  it('docks a pinnace onto a Packet docked at Port Tranquil without touching the station', () => {
    const st = new System(SOL).get('tranquil');
    const f = pair('moon', { ...st.def.elements! });
    const tranquil = f.sys.get('tranquil');
    const port = f.fleet.freePort(tranquil)!;
    Fleet.dockAt(f.packet, tranquil, port);
    f.packet.advance(T0);
    // The pinnace holding station 1 km off the station's rings (2.5 km from its centre), behind it on its orbit.
    f.pin.place(f.P, { ...f.packet.r }, { ...f.packet.v }, T0);
    f.pin.holdStation(tranquil, tranquil.def.radius + 1000);
    let worst = Infinity;
    const s = vec3();
    const pilot = new CradlePilot(f.pin, f.packet, 'Packet', () => f.fleet.cradleContact());
    const took = run(pilot, 3 * 3600, () => {
      if (f.fleet.current.cls !== 'lander') return;
      stateAt(tranquil.def.elements!, tranquil.orbitMu, f.pin.t, s);
      worst = Math.min(worst, sweptClearance(tranquil, vec3(f.pin.r.x - s.x, f.pin.r.y - s.y, f.pin.r.z - s.z)));
    });
    console.log('cradle at Port Tranquil took', took.toFixed(0), 's; closest to the structure', worst.toFixed(0), 'm');
    expect(took).toBeGreaterThan(0);
    expect(pilot.bumps).toBe(0);
    expect(worst).toBeGreaterThan(30);
    expect(f.fleet.current).toBe(f.host);
    expect(f.host.ship.docked?.station).toBe(tranquil); // still docked, the pinnace aboard
    expect(f.fleet.ships[0].carriedBy).toBe('s2');
    expect(f.fleet.ships[0].ship.hull).toBe(1);
  }, 60000);
});

/**
 * What main.ts's autopilot does with a ship of the fleet as its goal: plan a
 * leg, fly it (the other ships moving on), plan again, until arrived; then hold
 * station beside her. Returns the closest her centre came to the Packet's on the way.
 */
function meet(f: ReturnType<typeof pair>, standoff = SHIP_STANDOFF): { closest: number; log: string[] } {
  const log: string[] = [];
  let closest = Infinity;
  for (let leg = 0; leg < 16; leg++) {
    const g = shipGoal(f.fleet, f.host);
    if (g.kind !== 'orbit') throw new Error(`goal ${g.kind}`);
    const plan = planLeg(f.pin, g.body, 'now', { standoff });
    log.push(plan.message);
    if (plan.status === 'arrived') {
      const gapM = shipReach(f.host) + standoffFor(g.body, standoff);
      f.pin.holdStation(g.body, berthBehind(g.body, gapM));
      return { closest, log };
    }
    if (plan.status !== 'planned') throw new Error(log.join(' | '));
    f.pin.nodes = plan.nodes;
    f.pin.armed = true;
    while ((f.pin.nodes.length || f.pin.burn) && !f.pin.crashed) {
      f.pin.advance(f.pin.t + (f.pin.burn ? 2 : 30));
      f.fleet.advance(f.pin.t);
      if (f.pin.parent === f.packet.parent) closest = Math.min(closest, gap(f.pin.r, f.packet.r));
    }
  }
  throw new Error(`never arrived: ${log.join(' | ')}`);
}

describe('the autopilot to one of your own ships', () => {
  for (const [from, km, M0] of [['below', 60, 2.4], ['above', 150, 0.6], ['just ahead', 100, 0.32]] as const) {
  it(`meets a Packet coasting in lunar orbit (from ${from}) and holds station a few hundred metres off; the berth clears her`, () => {
    const moon = new System(SOL).get('moon');
    const f = pair('moon', { a: moon.def.radius + 100e3, e: 0.001, i: 0.4, lan: 1, argp: 0, M0: 0.3 });
    // The pinnace in a lower orbit, a third of a turn on.
    const r = vec3(), v = vec3();
    stateAt({ a: moon.def.radius + km * 1e3, e: 0.002, i: 0.42, lan: 1, argp: 0, M0, epoch: T0 }, f.P.def.mu, T0, r, v);
    f.pin.place(f.P, r, v, T0);
    const { closest, log } = meet(f);
    console.log(`to the Packet from ${from}:`, log.join(' | '), '; closest', closest.toFixed(0), 'm');
    const d = gap(f.pin.r, f.packet.r);
    expect(d).toBeGreaterThan(shipReach(f.host) + 200);
    expect(d).toBeLessThan(shipReach(f.host) + 500);
    // The path never ran through her: it came no nearer than the berth (less a little for the final match).
    expect(closest).toBeGreaterThan(shipReach(f.host) + 150);
    // And held there: an hour on, still beside her.
    const t1 = f.pin.t + 3600;
    f.pin.advance(t1);
    f.fleet.advance(t1);
    expect(Math.abs(gap(f.pin.r, f.packet.r) - d)).toBeLessThan(5);
    // Then the cradle autopilot takes her in.
    const pilot = new CradlePilot(f.pin, f.packet, 'Packet', () => f.fleet.cradleContact());
    expect(run(pilot, 3600)).toBeGreaterThan(0);
    expect(f.fleet.current).toBe(f.host);
  }, 120000);
  }

  it('goes to where she is: her station, beside her on the ground, or her host', () => {
    const moon = new System(SOL).get('moon');
    const f = pair('moon', { a: moon.def.radius + 100e3, e: 0.001, i: 0.4, lan: 1, argp: 0, M0: 0.3 });
    expect(shipGoal(f.fleet, f.host).kind).toBe('orbit');
    expect(shipBody(f.host)).toBe(shipBody(f.host)); // the same stand-in each time
    const tranquil = f.sys.get('tranquil');
    Fleet.dockAt(f.packet, tranquil, f.fleet.freePort(tranquil)!);
    const g = shipGoal(f.fleet, f.host);
    expect(g.kind === 'station' && g.body).toBe(tranquil);
    // A third ship on the Packet's cradle: going to her means going to the Packet.
    const other: FleetShip = { ...f.fleet.ships[0], id: 's3', name: 'Pinnace 2', ship: new Ship(f.P, { ...f.packet.el }, T0), carriedBy: 's2' };
    f.fleet.ships.push(other);
    expect(shipGoal(f.fleet, other).ship).toBe(f.host);
  });
});


describe('the Go to menu', () => {
  it('lists your other ships by name, class and where they are, under their own heading', () => {
    const moon = new System(SOL).get('moon');
    const f = pair('moon', { a: moon.def.radius + 100e3, e: 0.001, i: 0.4, lan: 1, argp: 0, M0: 0.3 });
    f.host.name = 'Patience <&>';
    const all = () => true;
    const list = shipsToMeet(f.fleet, all);
    expect(list).toEqual([{ i: 1, id: 's2', name: 'Patience <&>', cls: 'Packet', where: 'orbiting Moon', cradle: true }]);
    const html = menuHtml(shipDestinations(list));
    expect(html).toContain('<optgroup label="Your ships">');
    expect(html).toContain('Patience &lt;&amp;>, Packet: orbiting Moon');
    // Not round this star: not listed. Her cradle taken: listed, but no docking on it.
    expect(shipsToMeet(f.fleet, () => false)).toEqual([]);
    const other: FleetShip = { ...f.fleet.ships[0], id: 's3', name: 'Pinnace 2', ship: new Ship(f.P, { ...f.packet.el }, T0), carriedBy: 's2' };
    f.fleet.ships.push(other);
    const two = shipsToMeet(f.fleet, all);
    expect(two.map((m) => [m.name, m.cradle, m.where])).toEqual([['Patience <&>', false, 'orbiting Moon'], ['Pinnace 2', false, "on Patience <&>'s cradle"]]);
    // Flying the Packet: the pinnace on her own cradle is not listed (it goes where she goes).
    f.fleet.ships.pop();
    f.fleet.ships[0].carriedBy = 's2';
    f.fleet.active = 1;
    expect(shipsToMeet(f.fleet, all)).toEqual([]);
  });
});

describe('from the ground in one go', () => {
  it('a pinnace landed at Midbay Hard climbs to orbit, meets the Packet orbiting the Moon, and docks back on her cradle', () => {
    const T = 3.1e8;
    const moon0 = new System(SOL).get('moon');
    const R = moon0.def.radius;
    // The Packet in a 100 km orbit over the equator, some way round from Midbay.
    const f = pair('moon', { a: R + 100e3, e: 0.0005, i: 0, lan: 0, argp: 0, M0: 0 }, T);
    const moon = f.P, MU = moon.def.mu;
    const info = JSON.parse(readFileSync(new URL('../../public/textures/moon_height.json', import.meta.url), 'utf8'));
    const bin = readFileSync(new URL('../../public/textures/moon_height.bin', import.meta.url));
    const MAP: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
    const GROUND = terrainGround(MAP, R, levelledFor('moon'));
    for (const s of [f.pin, f.packet]) {
      s.groundOf = (b: Body) => (b === moon ? GROUND : null);
      s.obstacle = parkedAt;
    }
    // Her orbit in the plane of Midbay's equator: put the Packet there too, a quarter turn on.
    const site = siteFrame(moon, MIDBAY, T), up = site.up;
    const z = vec3(0, 0, 1);
    const east = vec3(z.y * up.z - z.z * up.y, z.z * up.x - z.x * up.z, z.x * up.y - z.y * up.x);
    const em = len(east); east.x /= em; east.y /= em; east.z /= em;
    const orbitAt = (h: number, ang: number) => {
      const ro = R + h, vc = Math.sqrt(MU / ro), c = Math.cos(ang), s = Math.sin(ang);
      return {
        r: vec3((up.x * c + east.x * s) * ro, (up.y * c + east.y * s) * ro, (up.z * c + east.z * s) * ro),
        v: vec3((-up.x * s + east.x * c) * vc, (-up.y * s + east.y * c) * vc, (-up.z * s + east.z * c) * vc),
      };
    };
    const o1 = orbitAt(50e3, -2.2), o2 = orbitAt(100e3, 1.5);
    f.pin.place(moon, o1.r, o1.v, T);
    const n = vec3(o1.v.x, o1.v.y, o1.v.z), nm = len(n); n.x /= nm; n.y /= nm; n.z /= nm;
    const ru = vec3(o1.r.x / len(o1.r), o1.r.y / len(o1.r), o1.r.z / len(o1.r));
    const side = vec3(ru.y * n.z - ru.z * n.y, ru.z * n.x - ru.x * n.z, ru.x * n.y - ru.y * n.x);
    f.pin.q = qFromAxes(n, side, vec3(n.y * side.z - n.z * side.y, n.z * side.x - n.x * side.z, n.x * side.y - n.y * side.x));
    f.packet.place(moon, o2.r, o2.v, T);
    const fly = (p: SurfacePilot, tMax: number) => {
      const t0 = f.pin.t;
      while (!p.done && f.pin.t - t0 < tMax) {
        p.flyTo(f.pin.t + (f.pin.groundClearance(GROUND) < 3000 ? 1 : 60));
        f.fleet.advance(f.pin.t);
      }
    };
    // Down at Midbay first.
    const pad = choosePad(MIDBAY, f.pin, moon)!;
    const land = SurfacePilot.land(f.pin, moon, { kind: 'pad', site: 'midbay', pad: pad.id });
    fly(land, 6 * 3600);
    expect(land.failed).toBe('');
    expect(f.pin.landed).not.toBeNull();
    // Go to: Packet. She is landed, so first the climb to orbit (key 3's autopilot) ...
    const climb = SurfacePilot.ascend(f.pin, moon);
    fly(climb, 3 * 3600);
    expect(climb.done && !climb.failed).toBe(true);
    // ... then the rendezvous and holding station ...
    const { closest, log } = meet(f);
    console.log('from Midbay to the Packet:', log.join(' | '), '; closest', closest.toFixed(0), 'm');
    expect(closest).toBeGreaterThan(shipReach(f.host) + 150);
    // ... then the cradle.
    const pilot = new CradlePilot(f.pin, f.packet, 'Packet', () => f.fleet.cradleContact());
    expect(run(pilot, 3600)).toBeGreaterThan(0);
    expect(pilot.bumps).toBe(0);
    expect(f.fleet.current).toBe(f.host);
    expect(f.fleet.ships[0].carriedBy).toBe('s2');
    expect(f.fleet.ships[0].ship.hull).toBe(1);
  }, 240000);
});
