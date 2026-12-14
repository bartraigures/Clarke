// The docking autopilot never flies her into a station (owner's bug, 2026-12-14:
// "autopilot crash", a Packet wrecked on Mars Roads after Go to → Mars Roads,
// dock on arrival). The harbour gave her a bay on the far face of Mars Roads'
// spine; the pilot flew straight for the point off that bay, through the spine.
// It now goes round the still structure first, checks every straight stretch
// against her hull, and will not close faster than her thrusters (as damaged)
// can stop short of the structure. Weak thrusters or a failed port: refused
// before the start, and on the way in she brakes and is handed back.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stateAt, vec3, type Vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { DockPilot, TRANSIT_MAX, WANDER_MAX } from './dockpilot';
import { stationPorts } from './docking';
import { fromStation, layout, stationClearance } from './collision';
import { AUTO_DOCK_RCS, autoDockRefusal, rcsFactor } from './damage';
import { berthBehind, planLeg, standoffFor } from './autopilot';
import { reachOf } from './carrier';
import { hullFor, hullReach } from './hulls';
import { cradleRefusal } from './cradlepilot';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { addSites, createEconomy } from './trade';
import { Traffic, solPorts } from './traffic';
import { NearField } from './nearfield';

const T0 = 8.5e8;

/** A Packet at rest against the station, `at` metres from its centre in the station's own axes. */
function beside(st: Body, at: Vec3, t = T0): Ship {
  const ship = new Ship(st.parent!, { ...st.def.elements! }, t);
  fitClass(ship, SHIP_CLASSES.packet);
  ship.holdStation(st, 0);
  const s = vec3(), sv = vec3();
  stateAt(st.def.elements!, st.orbitMu, t, s, sv);
  const d = fromStation(at);
  ship.r.x = s.x + d.x; ship.r.y = s.y + d.y; ship.r.z = s.z + d.z;
  ship.v.x = sv.x; ship.v.y = sv.y; ship.v.z = sv.z;
  ship.setFree(true);
  return ship;
}

/** Her centre's clearance from the station's structure, less her hull's reach (negative: some of her may be touching). */
function hullRoom(ship: Ship, st: Body): number {
  const s = vec3();
  stateAt(st.def.elements!, st.orbitMu, ship.t, s);
  return stationClearance(st, ship.r.x - s.x, ship.r.y - s.y, ship.r.z - s.z, ship.t) - hullReach(ship.hullSpheres ?? hullFor('packet'));
}

/**
 * Fly the pilot in `step`-second calls (1 s; a frame at x100 is 1.67 s) up to `limit` s: the least hull room on
 * the way, her fastest against the station, and the most she got farther from its centre than where she started.
 */
function fly(pilot: DockPilot, st: Body, limit: number, step = 1): { done: boolean; least: number; fastest: number; wander: number } {
  const ship = pilot.ship, t0 = ship.t;
  const s = vec3(), sv = vec3();
  const range = () => { stateAt(st.def.elements!, st.orbitMu, ship.t, s, sv); return Math.hypot(ship.r.x - s.x, ship.r.y - s.y, ship.r.z - s.z); };
  const r0 = range();
  let done = false, least = Infinity, fastest = 0, wander = 0;
  while (!done && !ship.crashed && !pilot.stuck && ship.t - t0 < limit) {
    done = pilot.flyTo(ship.t + step);
    if (pilot.phase === 'transit') least = Math.min(least, hullRoom(ship, st));
    wander = Math.max(wander, range() - r0);
    fastest = Math.max(fastest, Math.hypot(ship.v.x - sv.x, ship.v.y - sv.y, ship.v.z - sv.z));
  }
  return { done, least, fastest, wander };
}

describe('docking at any bay, from anywhere round the station', () => {
  it('Mars Roads (spine): every one of its 40 bays, from six places round it, sound and with fore thrusters out', () => {
    const sys = new System(SOL);
    const st = sys.get('marsroads');
    const L = layout(st);
    const starts: [number, number, number][] = [
      [0, -1526, 2700], // where the owner's Packet held station (behind it on its orbit, off one end)
      [L.R + 600, 200, 40], // beside the rings
      [300, -900, L.spineHalf + 1500], // off one end
      [-1500, 1800, -900], // out to one side, at the other end
      [0, 0, -(L.spineHalf + 800)], // on the spine's line, off the other end
      [40, 2400, 0], // level with the rings, outside them
    ];
    const ports = stationPorts(st).length;
    let runs = 0;
    for (const fore of [1, 0]) {
      for (const at of starts) {
        for (let p = 0; p < ports; p++) {
          // (Fore thrusters out: every bay from the owner's berth and from one other place, to keep the test quick.)
          if (fore === 0 && at !== starts[0] && at !== starts[3]) continue;
          const ship = beside(st, vec3(...at));
          ship.parts.rcsFore = fore;
          const pilot = new DockPilot(ship, st, p);
          const { done, least, fastest, wander } = fly(pilot, st, 7200);
          runs++;
          const what = `from ${at} to bay ${pilot.port.name}, fore thrusters ${fore * 100}%: ${pilot.status}`;
          expect(ship.crashed, what).toBe(false);
          expect(pilot.bumps, what).toBe(0);
          expect(done, what).toBe(true);
          expect(least, what).toBeGreaterThan(0);
          // Round close and slowly: never above TRANSIT_MAX (plus the controller's overshoot), never far out.
          expect(fastest, what).toBeLessThan(TRANSIT_MAX + 0.5);
          expect(wander, what).toBeLessThan(1000);
        }
      }
    }
    expect(runs).toBe(6 * 40 + 2 * 40);
  }, 240000);

  it('High Dock (drum): every bay on both faces of the core, from either face and from beyond a ring', () => {
    const sys = new System(SOL);
    const st = sys.get('highdock');
    const L = layout(st);
    const starts: [number, number, number][] = [
      [0, 300, L.coreHalf + 2000], // off one face
      [0, -200, -(L.coreHalf + 2000)], // off the other
      [0, L.R + 900, 0], // out past the rings' rim, in the gap between them
    ];
    for (const at of starts) {
      for (let p = 0; p < stationPorts(st).length; p++) {
        const ship = beside(st, vec3(...at));
        const pilot = new DockPilot(ship, st, p);
        const { done, least, fastest, wander } = fly(pilot, st, 7200);
        const what = `from ${at} to bay ${pilot.port.name}: ${pilot.status}`;
        expect(fastest, what).toBeLessThan(TRANSIT_MAX + 0.5);
        expect(wander, what).toBeLessThan(1000);
        expect(ship.crashed, what).toBe(false);
        expect(pilot.bumps, what).toBe(0);
        expect(done, what).toBe(true);
        expect(least, what).toBeGreaterThan(0);
      }
    }
  }, 240000);
});

describe('damaged thrusters', () => {
  it('fore thrusters out alone leaves her the aft cluster: still allowed (83% of full)', () => {
    const ship = new Ship(new System(SOL).get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    ship.parts.rcsFore = 0;
    expect(rcsFactor(ship.parts)).toBeCloseTo(0.5 / 0.6, 6);
    expect(autoDockRefusal(ship.parts)).toBeNull();
  });

  it('both clusters nearly gone: the docking autopilot refuses, saying why', () => {
    const st = new System(SOL).get('marsroads');
    const ship = beside(st, vec3(0, -1526, 2700));
    ship.parts.rcsFore = 0;
    ship.parts.rcsAft = 0.1;
    expect(rcsFactor(ship.parts)).toBeLessThan(AUTO_DOCK_RCS);
    expect(autoDockRefusal(ship.parts)).toMatch(/Thrusters at \d+% \(fore 0%, aft 10%\): too weak/);
    expect(() => new DockPilot(ship, st)).toThrow(/too weak/);
  });

  it('the same rule holds for a pinnace onto a cradle', () => {
    const earth = new System(SOL).get('earth');
    const el = { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 };
    const pin = new Ship(earth, { ...el }, T0), host = new Ship(earth, { ...el }, T0);
    fitClass(pin, SHIP_CLASSES.lander);
    fitClass(host, SHIP_CLASSES.packet);
    expect(cradleRefusal(pin, host, 'Packet')).toBeNull();
    pin.parts.rcsFore = pin.parts.rcsAft = 0.05;
    expect(cradleRefusal(pin, host, 'Packet')).toMatch(/too weak to fly her in by autopilot/);
  });

  it('thrusters shot away on the way in: she brakes to a stop clear of the station and is handed back', () => {
    const sys = new System(SOL);
    const st = sys.get('marsroads');
    const ship = beside(st, vec3(0, -1526, 2700));
    const pilot = new DockPilot(ship, st, 1); // the far-face bay the owner's Packet was given
    for (let k = 0; k < 90; k++) pilot.flyTo(ship.t + 1);
    const s = vec3(), sv = vec3();
    stateAt(st.def.elements!, st.orbitMu, ship.t, s, sv);
    const speed = () => {
      stateAt(st.def.elements!, st.orbitMu, ship.t, s, sv);
      return Math.hypot(ship.v.x - sv.x, ship.v.y - sv.y, ship.v.z - sv.z);
    };
    expect(speed()).toBeGreaterThan(2); // well under way
    ship.parts.rcsFore = 0;
    ship.parts.rcsAft = 0.1;
    let least = Infinity;
    for (let k = 0; k < 3000 && !pilot.stuck && !ship.crashed; k++) {
      pilot.flyTo(ship.t + 1);
      least = Math.min(least, hullRoom(ship, st));
    }
    expect(ship.crashed).toBe(false);
    expect(pilot.stuck).toMatch(/Docking stopped: Thrusters at/);
    expect(speed()).toBeLessThan(0.1);
    expect(least).toBeGreaterThan(0);
    expect(ship.controls.thrust.x).toBe(0);
  });
});

describe('a docking that goes wrong ends with a message, not silently', () => {
  it('knocked well away from the way in: she brakes, stops and is handed back, saying how far out she is', () => {
    const st = new System(SOL).get('marsroads');
    const ship = beside(st, vec3(0, -1526, 2700));
    const pilot = new DockPilot(ship, st, 37);
    for (let k = 0; k < 60; k++) pilot.flyTo(ship.t + 1);
    // A 40 m/s blow straight out from the station (a collision with another ship, say).
    const s = vec3(), sv = vec3();
    stateAt(st.def.elements!, st.orbitMu, ship.t, s, sv);
    const out = vec3(ship.r.x - s.x, ship.r.y - s.y, ship.r.z - s.z), m = Math.hypot(out.x, out.y, out.z);
    ship.v.x += (40 * out.x) / m; ship.v.y += (40 * out.y) / m; ship.v.z += (40 * out.z) / m;
    for (let k = 0; k < 4000 && !pilot.stuck && !ship.crashed; k++) pilot.flyTo(ship.t + 1);
    expect(pilot.stuck).toMatch(/Docking stopped: she drifted [\d.]+ km out from Mars Roads/);
    stateAt(st.def.elements!, st.orbitMu, ship.t, s, sv);
    expect(Math.hypot(ship.v.x - sv.x, ship.v.y - sv.y, ship.v.z - sv.z)).toBeLessThan(0.1);
    expect(Math.hypot(ship.r.x - s.x, ship.r.y - s.y, ship.r.z - s.z)).toBeGreaterThan(m + WANDER_MAX);
  });
});

const SAVE = '/private/tmp/claude-501/s/401593977521/scratchpad/before-crash.clarke.json';

describe("the owner's save (skipped where it is not on this machine)", () => {
  it.skipIf(!existsSync(SAVE))('Go to Mars Roads, Fast, dock on arrival: arrives, holds, and docks at every bay without touching the station', () => {
    const s = JSON.parse(readFileSync(SAVE, 'utf8')).save;
    const sys = new System(SOL);
    sys.update(s.t);
    const st = sys.get('marsroads');
    const ship = new Ship(sys.get(s.ship.parent), { ...s.ship.el }, s.t);
    fitClass(ship, SHIP_CLASSES.packet);
    ship.restore(s.ship, (id: string) => sys.get(id));
    expect(ship.parts.rcsFore).toBe(0);
    const arrival = { ...s.auto.arrival };
    ship.nodes = [];
    let plan = planLeg(ship, st, 'fast', arrival);
    for (let leg = 0; leg < 12 && plan.status === 'planned'; leg++) {
      ship.nodes = plan.nodes;
      ship.armed = true;
      while ((ship.nodes.length || ship.burn) && !ship.crashed) ship.advance(ship.t + (ship.burn ? 1 : 20));
      plan = planLeg(ship, st, 'fast', arrival);
    }
    expect(plan.status, plan.message).toBe('arrived');
    // As main.ts autopilotTick: hold station behind it, then the docking autopilot, at whichever bay the harbour gives.
    ship.holdStation(st, berthBehind(st, reachOf(st) + standoffFor(st, arrival.standoff)));
    const held = ship.snapshot();
    // The bay the harbour gives her, with the save's NPC traffic (main.ts startDocking: nearField.portForPlayer).
    const bases = systemSites({ defs: SOL });
    const econ = createEconomy();
    addSites(econ, bases.map((b) => siteMarket(b, SOL)));
    const traffic = new Traffic({ sys, ports: solPorts(sys, [MIDBAY, ...bases]), econ: () => econ, t: ship.t });
    traffic.load(s.sections.npcs, ship.t);
    const nf = new NearField(traffic);
    const at = vec3(ship.parent.pos.x + ship.r.x, ship.parent.pos.y + ship.r.y, ship.parent.pos.z + ship.r.z);
    for (let k = 0; k < 5; k++) nf.update(ship.t, 1, { pos: at, vel: vec3(), parent: ship.parent, docked: null, landed: false }, null);
    const given = nf.portForPlayer('marsroads', at, ship.t, []);
    expect(given).not.toBeNull();
    // That bay first at frame steps at x100 (1.67 s), then every bay.
    const order = [given!, ...stationPorts(st).map((_, i) => i)];
    for (const [k, p] of order.entries()) {
      ship.restore(held, (id: string) => sys.get(id));
      const pilot = new DockPilot(ship, st, p);
      const { done, least, fastest, wander } = fly(pilot, st, 7200, k === 0 ? 100 / 60 : 1);
      expect(fastest).toBeLessThan(TRANSIT_MAX + 0.5);
      expect(wander).toBeLessThan(1000);
      const what = `bay ${pilot.port.name}: ${pilot.status}`;
      expect(ship.crashed, what).toBe(false);
      expect(pilot.bumps, what).toBe(0);
      expect(done, what).toBe(true);
      expect(least, what).toBeGreaterThan(0);
    }
  }, 120000);
});
