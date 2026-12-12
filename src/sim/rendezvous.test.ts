// Bringing a pinnace back to her Packet: the autopilot to one of your own
// ships (sim/rendezvous.ts, on sim/autopilot.ts), and the cradle docking
// autopilot (sim/cradlepilot.ts).
import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { qFromAxes, qrotate } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { createEconomy } from './trade';
import { CRADLE, Fleet, type FleetShip } from './fleet';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { CradlePilot, cradleFix, sweptClearance } from './cradlepilot';
import { berthBehind, planLeg, standoffFor } from './autopilot';
import { SHIP_STANDOFF, shipBody, shipGoal, shipReach } from './rendezvous';
import { collide } from './collision';

const T0 = 8.1e8;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** A pinnace flown (the fleet's cockpit) and a Packet not flown, both round `parentId`; the Packet on the orbit given. */
export function pair(parentId: string, packetEl: { a: number; e: number; i: number; lan: number; argp: number; M0: number }, t = T0) {
  const sys = new System(SOL);
  sys.update(t);
  const P = sys.get(parentId);
  const econ = createEconomy({ credits: 1e5 });
  const pin = new Ship(P, { ...packetEl, epoch: t }, t);
  const fleet = new Fleet(pin, () => econ.account, (id) => sys.get(id), 'lander');
  const packet = new Ship(P, { ...packetEl, epoch: t }, t);
  fitClass(packet, SHIP_CLASSES.packet);
  const host: FleetShip = { id: 's2', name: 'Packet', cls: 'packet', ship: packet, stores: { holdCapacity: 300, hold: [], gear: null, grapple: null }, carriedBy: null, hire: null };
  fleet.ships.push(host);
  return { sys, P, fleet, pin, packet, host };
}

/** Fly a cradle pilot for up to `limit` s in 5 s calls (the fleet's other ships kept moving). */
function run(f: ReturnType<typeof pair>, pilot: CradlePilot, limit: number, watch?: () => void): number {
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
      const took = run(f, pilot, 3 * 3600, () => {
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
    const took = run(f, pilot, 3 * 3600, () => {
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
    void collide;
  }, 60000);
});
