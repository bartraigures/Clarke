import { describe, expect, it } from 'vitest';
import { stateAt, vec3 } from './kepler';
import { SOL } from './sol';
import { System } from './system';
import { Ship } from './ship';
import { qFromAxes, qrotate } from './quat';
import { CAPTURE, SHIP_PORT, approach, contact, stationPorts, undock } from './docking';

const T0 = 8.5e8;

/** Unit vectors square to a port's axis: `up` and `side`, with side = up x nose. */
function square(axis: { x: number; y: number; z: number }) {
  const nose = vec3(-axis.x, -axis.y, -axis.z);
  const ref = Math.abs(axis.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
  const d = ref.x * nose.x + ref.y * nose.y + ref.z * nose.z;
  const up = vec3(ref.x - d * nose.x, ref.y - d * nose.y, ref.z - d * nose.z);
  const m = Math.hypot(up.x, up.y, up.z);
  up.x /= m; up.y /= m; up.z /= m;
  const side = vec3(up.y * nose.z - up.z * nose.y, up.z * nose.x - up.x * nose.z, up.x * nose.y - up.y * nose.x);
  return { nose, up, side };
}

/**
 * A ship in free flight facing one of High Dock's ports, `out` metres from it,
 * closing at `speed`, `sideways` metres off the line, and yawed `tilt` radians out of true.
 */
function onApproach(out: number, speed: number, sideways = 0, tilt = 0, which = 0) {
  const sys = new System(SOL);
  const dock = sys.get('highdock');
  const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
  ship.holdStation(dock, 0);
  const port = stationPorts(dock)[which], n = port.axis;
  const { nose, up, side } = square(n);
  const c = Math.cos(tilt), sn = Math.sin(tilt);
  ship.q = qFromAxes(
    vec3(nose.x * c + side.x * sn, nose.y * c + side.y * sn, nose.z * c + side.z * sn),
    vec3(side.x * c - nose.x * sn, side.y * c - nose.y * sn, side.z * c - nose.z * sn),
    up,
  );
  const tip = qrotate(ship.q, SHIP_PORT.pos, vec3());
  const s = vec3(), sv = vec3();
  stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
  ship.r.x = s.x + port.pos.x - tip.x + n.x * out + up.x * sideways;
  ship.r.y = s.y + port.pos.y - tip.y + n.y * out + up.y * sideways;
  ship.r.z = s.z + port.pos.z - tip.z + n.z * out + up.z * sideways;
  ship.v.x = sv.x - n.x * speed; ship.v.y = sv.y - n.y * speed; ship.v.z = sv.z - n.z * speed;
  ship.setFree(true);
  return { sys, dock, ship, port };
}

describe('hand flying', () => {
  it('turns under thruster torque and stops itself when the stick is let go', () => {
    const { ship } = onApproach(500, 0);
    ship.controls.torque.z = 1; // yaw left
    for (let k = 0; k < 100; k++) ship.advance(ship.t + 0.02);
    expect(ship.w.z).toBeCloseTo(0.12, 3);
    ship.controls.torque.z = 0;
    for (let k = 0; k < 200; k++) ship.advance(ship.t + 0.02);
    expect(ship.w.z).toBe(0);
    // 2 s speeding up and 2 s slowing down at 0.06 rad/s^2 is 0.24 rad in all.
    const nose0 = square(stationPorts(new System(SOL).get('highdock'))[0].axis).nose, nose = qrotate(ship.q, vec3(1, 0, 0), vec3());
    expect(Math.acos(nose.x * nose0.x + nose.y * nose0.y + nose.z * nose0.z)).toBeCloseTo(0.24, 2);
    // With hold off, a turn once started carries on.
    ship.controls.hold = false;
    ship.controls.torque.x = 1;
    ship.advance(ship.t + 1);
    ship.controls.torque.x = 0;
    ship.advance(ship.t + 5);
    expect(ship.w.x).toBeCloseTo(0.06, 3);
  });

  it('pushes the ship along its own axes, a tenth as hard in fine mode', () => {
    const { ship, dock } = onApproach(500, 0);
    const rel = () => approach(ship, dock);
    ship.controls.thrust.x = 1; // forward, which is towards the port
    for (let k = 0; k < 200; k++) ship.advance(ship.t + 0.02);
    expect(rel().closing).toBeCloseTo(1.0, 1); // 4 s at 0.25 m/s^2, plus a little real orbital drift
    ship.controls.thrust.x = -1;
    ship.controls.fine = true;
    for (let k = 0; k < 200; k++) ship.advance(ship.t + 0.02);
    expect(rel().closing).toBeCloseTo(0.9, 1); // plus a few mm/s of real orbital drift over those seconds
    expect(ship.dvSpent).toBeCloseTo(1.1, 2);
  });

  it('keeps millimetre accuracy in free flight against the exact orbit', () => {
    const { ship, dock } = onApproach(0, 0);
    const exact = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    exact.holdStation(dock, 0);
    const start = vec3(ship.r.x - exact.r.x, ship.r.y - exact.r.y, ship.r.z - exact.r.z);
    // Half an hour at ordinary frame steps: the two must stay the same distance apart to within tidal drift.
    for (let k = 0; k < 1800; k++) {
      ship.advance(ship.t + 1);
      exact.advance(ship.t);
    }
    const sep = Math.hypot(ship.r.x - exact.r.x, ship.r.y - exact.r.y, ship.r.z - exact.r.z);
    expect(sep).toBeLessThan(Math.hypot(start.x, start.y, start.z) * 3 + 1);
    // And a ship let go exactly on the station's own orbit stays put to a millimetre.
    const twin = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    twin.holdStation(dock, 0);
    twin.setFree(true);
    const rails = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    rails.holdStation(dock, 0);
    for (let k = 0; k < 3000; k++) {
      twin.advance(twin.t + 1);
      rails.advance(twin.t);
    }
    expect(Math.hypot(twin.r.x - rails.r.x, twin.r.y - rails.r.y, twin.r.z - rails.r.z)).toBeLessThan(1e-3);
  });
});

describe('docking', () => {
  it("measures the approach in the port's own terms", () => {
    const { ship, dock } = onApproach(40, 0.3, 2);
    const ap = approach(ship, dock);
    expect(ap.along).toBeCloseTo(40, 3);
    expect(Math.hypot(ap.offX, ap.offY)).toBeCloseTo(2, 3);
    expect(ap.closing).toBeCloseTo(0.3, 3);
    expect(ap.angle).toBeLessThan(0.01);
  });

  it('latches on a slow, straight contact and is then carried by the station', () => {
    // From close in: left alone over a longer run, real orbital drift carries the ship metres off the line.
    const { ship, dock } = onApproach(4, 0.2);
    let result = null;
    for (let k = 0; k < 20000 && !result; k++) {
      ship.advance(ship.t + 0.05);
      result = contact(ship, dock);
    }
    expect(result).toBe('docked');
    expect(ship.docked?.station).toBe(dock);
    ship.advance(ship.t + 5000);
    const ap = approach(ship, dock);
    expect(ap.range).toBeLessThan(1e-6);
    expect(ap.speed).toBeLessThan(1e-9);
    // Letting go drifts the ship straight back out.
    undock(ship);
    expect(ship.docked).toBeNull();
    // The latches must not grab the ship again as it backs out.
    for (let k = 0; k < 400; k++) {
      ship.advance(ship.t + 0.05);
      expect(contact(ship, dock)).toBeNull();
    }
    expect(approach(ship, dock).along).toBeCloseTo(4, 0);
  });

  it('bounces off when it comes in too fast', () => {
    const { ship, dock } = onApproach(20, CAPTURE.speed * 4);
    let result = null;
    for (let k = 0; k < 20000 && !result; k++) {
      ship.advance(ship.t + 0.02);
      result = contact(ship, dock);
    }
    expect(result).toBe('bumped');
    expect(ship.docked).toBeNull();
    expect(approach(ship, dock).closing).toBeLessThan(0);
  });

  it('will not latch when badly out of line', () => {
    const { ship, dock } = onApproach(4, 0.2, 0, 0.3);
    expect(approach(ship, dock).angle).toBeCloseTo(17.19, 1);
    let result = null;
    for (let k = 0; k < 20000 && !result; k++) {
      ship.advance(ship.t + 0.05);
      result = contact(ship, dock);
    }
    expect(result).toBe('bumped');
  });
});

import { DockPilot } from './dockpilot';

describe('docking autopilot', () => {
  /** Fly the pilot for up to `limit` seconds; returns how long it took, or -1. */
  function run(pilot: DockPilot, limit: number): number {
    const t0 = pilot.ship.t;
    let worst = 0;
    while (pilot.ship.t - t0 < limit) {
      if (pilot.flyTo(pilot.ship.t + 5)) return pilot.ship.t - t0;
      worst = Math.max(worst, Math.hypot(pilot.ship.w.x, pilot.ship.w.y, pilot.ship.w.z));
    }
    console.log('gave up:', pilot.status, 'phase', pilot.phase);
    return -1;
  }

  it('docks from a berth 2 km behind the station, whatever way the ship is facing', () => {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    ship.holdStation(dock, dock.def.radius + 2000);
    ship.q = qFromAxes(vec3(0.6, 0.8, 0), vec3(-0.8, 0.6, 0), vec3(0, 0, 1));
    const pilot = new DockPilot(ship, dock);
    const took = run(pilot, 3600);
    console.log('2 km dock took', took.toFixed(0), 's, bumps', pilot.bumps, 'dv', ship.dvSpent.toFixed(1));
    expect(took).toBeGreaterThan(0);
    expect(pilot.bumps).toBe(0);
    expect(ship.docked?.station).toBe(dock);
    expect(ship.dvSpent).toBeLessThan(120);
  });

  it('docks from close beside the hub, facing away', () => {
    const { ship, dock } = onApproach(3, 0, 30); // 3 m out from the port face, 30 m off to one side
    ship.q = qFromAxes(vec3(0, 0, 1), vec3(0, -1, 0), vec3(1, 0, 0)); // nose pointing directly away
    ship.v.x += 0.5; // and drifting
    const pilot = new DockPilot(ship, dock);
    const took = run(pilot, 1800);
    console.log('close dock took', took.toFixed(0), 's, bumps', pilot.bumps);
    expect(took).toBeGreaterThan(0);
    expect(pilot.bumps).toBe(0);
  });

  it('docks at a station round the Moon', () => {
    const sys = new System(SOL);
    const st = sys.get('tranquil');
    const ship = new Ship(st.parent!, { ...st.def.elements! }, T0);
    ship.holdStation(st, st.def.radius + 500);
    const pilot = new DockPilot(ship, st);
    const took = run(pilot, 3600);
    expect(took).toBeGreaterThan(0);
    expect(ship.docked?.station).toBe(st);
  });
});

import { HULL, WRECK, collide, fromStation, layout, toStation, stationClearance as clearance } from './collision';

describe('hitting a station', () => {
  /**
   * A free ship `gap` metres clear of High Dock, moving in at `speed` along
   * the station's y axis: towards the side of the still core, or towards the
   * outside of a turning ring.
   */
  function atRim(gap: number, speed: number, where: 'core' | 'ring' = 'core') {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    ship.holdStation(dock, 0);
    const s = vec3(), sv = vec3();
    stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
    const L = layout(dock);
    // Nose along the station's z, so the ship lies along the core's side (or across the ring's band).
    ship.q = qFromAxes(vec3(1, 0, 0), vec3(0, 0, 1), vec3(0, -1, 0));
    const at = fromStation(vec3(
      where === 'ring' ? L.ringX : 0.5 * L.coreR,
      (where === 'ring' ? L.R + L.ringThick / 2 : Math.sqrt(0.98 ** 2 - 0.25) * L.coreR) + 9.5 + 1 + gap,
      0,
    ));
    ship.r.x = s.x + at.x; ship.r.y = s.y + at.y; ship.r.z = s.z + at.z;
    ship.v.x = sv.x; ship.v.y = sv.y - speed; ship.v.z = sv.z;
    ship.setFree(true);
    return { dock, ship };
  }
  const fly = (ship: Ship, dock: ReturnType<typeof atRim>['dock'], seconds: number, step = 0.05) => {
    for (let t = 0; t < seconds; t += step) {
      ship.advance(ship.t + step);
      const hit = collide(ship, dock);
      if (hit) return hit;
    }
    return null;
  };

  it('knows where the station is solid', () => {
    const dock = new System(SOL).get('highdock');
    const L = layout(dock);
    // Points given in the station's own axes.
    const stationClearance = (b: typeof dock, x: number, y: number, z: number, t = 0) => {
      const p = fromStation(vec3(x, y, z));
      return clearance(b, p.x, p.y, p.z, t);
    };
    expect(stationClearance(dock, 0, 0.5 * L.coreR, 0)).toBeLessThan(0); // inside the core
    expect(stationClearance(dock, 0, 0.5 * L.coreR, L.coreHalf + 100)).toBeCloseTo(100, 6); // above a face
    expect(stationClearance(dock, L.ringX, L.R, 0)).toBeCloseTo(-L.ringThick / 2, 6); // inside a ring's band
    expect(stationClearance(dock, 0, L.R, 0)).toBeGreaterThan(300); // level with the rings, in the gap between them
    expect(stationClearance(dock, 0.2 * L.R, 0, 0)).toBeLessThan(0); // the axle
    expect(HULL.length).toBeGreaterThan(4);
    // Twelve bays on each face, well apart.
    const ports = stationPorts(dock);
    expect(ports.length).toBe(24);
    expect(ports[11].name).toBe('12');
    expect(ports[12].axis.x).toBeCloseTo(-ports[0].axis.x, 9);
    expect(Math.abs(ports[0].axis.z)).toBeLessThan(1e-9); // bays look out along the plane of the planets
    expect(Math.hypot(ports[0].pos.x - ports[1].pos.x, ports[0].pos.y - ports[1].pos.y, ports[0].pos.z - ports[1].pos.z)).toBeGreaterThan(120);
  });

  it('has spokes that sweep round, opposite ways on the two rings', () => {
    const dock = new System(SOL).get('highdock');
    const L = layout(dock), twelfth = Math.PI / 6 / Math.sqrt(9.81 / L.R);
    const stationClearance = (b: typeof dock, x: number, y: number, z: number, t = 0) => {
      const p = fromStation(vec3(x, y, z));
      return clearance(b, p.x, p.y, p.z, t);
    };
    expect(stationClearance(dock, L.ringX, 0.5 * L.R, 0, 0)).toBeLessThan(0);
    expect(stationClearance(dock, L.ringX, 0.5 * L.R, 0, twelfth)).toBeGreaterThan(100);
    const p = [0.5 * L.R * Math.cos(0.2), 0.5 * L.R * Math.sin(0.2)], t = 0.2 / Math.sqrt(9.81 / L.R);
    expect(stationClearance(dock, L.ringX, p[0], p[1], t)).toBeLessThan(0);
    expect(stationClearance(dock, -L.ringX, p[0], p[1], t)).toBeGreaterThan(0);
    expect(stationClearance(dock, -L.ringX, p[0], -p[1], t)).toBeLessThan(0);
  });

  it('shrugs off a slow touch', () => {
    const { ship, dock } = atRim(2, 0.3);
    const hit = fly(ship, dock, 30)!;
    expect(hit.speed).toBeCloseTo(0.3, 1);
    expect(hit.damage).toBe(0);
    expect(ship.hull).toBe(1);
    ship.advance(ship.t + 1);
    expect(collide(ship, dock)).toBeNull(); // rebounding, not stuck
  });

  it('is damaged by a firm knock', () => {
    const { ship, dock } = atRim(5, 3);
    const hit = fly(ship, dock, 30)!;
    expect(hit.damage).toBeCloseTo(0.25, 1);
    expect(ship.hull).toBeCloseTo(0.75, 1);
    expect(ship.crashed).toBe(false);
  });

  it('is wrecked by a fast one, even at a speed that would skip clean through between checks', () => {
    const a = atRim(5, WRECK * 1.2);
    expect(fly(a.ship, a.dock, 30)!.wrecked).toBe(true);
    expect(a.ship.crashed).toBe(true);
    expect(a.ship.wreckedOn).toBe('High Dock');
    // 2 km/s, checked once a second: the ship is never inside the station at a check.
    const b = atRim(3000, 2000);
    expect(fly(b.ship, b.dock, 5, 1)!.wrecked).toBe(true);
  });

  it('is wrecked by the lightest touch on a turning ring, which is passing at over 100 m/s', () => {
    const { ship, dock } = atRim(2, 0.2, 'ring');
    const hit = fly(ship, dock, 30)!;
    expect(hit.speed).toBeGreaterThan(20);
    expect(hit.wrecked).toBe(true);
  });

  it('leaves a ship in the port mouth alone', () => {
    const { ship, dock } = onApproach(0.5, 0);
    expect(collide(ship, dock)).toBeNull();
  });
});

describe('a station with many ports', () => {
  it('docks at whichever port the ship is nearest, north or south', () => {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const ports = stationPorts(dock);
    for (const want of [ports[3], ports[20]]) {
      const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
      ship.holdStation(dock, 0);
      const s = vec3(), sv = vec3();
      stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
      // 300 m out from the chosen port, 40 m to one side, tumbled.
      ship.q = qFromAxes(vec3(0, 1, 0), vec3(0, 0, 1), vec3(1, 0, 0));
      const { up } = square(want.axis);
      ship.r.x = s.x + want.pos.x + want.axis.x * 300 + up.x * 40;
      ship.r.y = s.y + want.pos.y + want.axis.y * 300 + up.y * 40;
      ship.r.z = s.z + want.pos.z + want.axis.z * 300 + up.z * 40;
      ship.v.x = sv.x; ship.v.y = sv.y; ship.v.z = sv.z;
      ship.setFree(true);
      const pilot = new DockPilot(ship, dock);
      expect(pilot.port.name).toBe(want.name);
      let done = false;
      for (let k = 0; k < 400 && !done; k++) done = pilot.flyTo(ship.t + 5);
      expect(done).toBe(true);
      expect(pilot.bumps).toBe(0);
      expect(approach(ship, dock, want).range).toBeLessThan(1e-6);
    }
  });
});

describe('finding the way in past the rings', () => {
  it('docks from beyond a ring on the line of the axle, and from level with a ring', () => {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const L = layout(dock);
    // In the station's own axes: out along the axle beyond a ring; level with a ring, outside it; and off at an angle.
    for (const st of [[4500, 20, -30], [L.ringX + 40, L.R + 900, 100], [-3000, -1500, 2500]]) {
      const { x, y, z } = fromStation(vec3(st[0], st[1], st[2]));
      const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
      ship.holdStation(dock, 0);
      const s = vec3(), sv = vec3();
      stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
      ship.r.x = s.x + x; ship.r.y = s.y + y; ship.r.z = s.z + z;
      ship.v.x = sv.x; ship.v.y = sv.y; ship.v.z = sv.z;
      ship.setFree(true);
      const pilot = new DockPilot(ship, dock);
      let done = false;
      for (let k = 0; k < 1200 && !done && !ship.crashed; k++) done = pilot.flyTo(ship.t + 5);
      console.log(`from ${x},${y},${z}: ${done ? 'docked' : 'failed'} at bay ${pilot.port.name} after ${(ship.t - T0).toFixed(0)} s, bumps ${pilot.bumps}, ${pilot.status}`);
      expect(ship.crashed).toBe(false);
      expect(done).toBe(true);
      expect(pilot.bumps).toBe(0);
    }
  });
});

describe('the spine station', () => {
  it('has forty bays down its sides, clear of the rings, and is solid where it should be', () => {
    const st = new System(SOL).get('marsroads');
    const L = layout(st), ports = stationPorts(st);
    expect(L.design).toBe('spine');
    expect(ports.length).toBe(40);
    const at = (x: number, y: number, z: number, t = 0) => {
      const p = fromStation(vec3(x, y, z));
      return clearance(st, p.x, p.y, p.z, t);
    };
    expect(at(0, 0, 2 * L.R)).toBeLessThan(0); // inside the spine
    expect(at(L.R, 0, L.ringX)).toBeCloseTo(-L.ringThick / 2, 6); // inside a ring's band
    expect(at(L.R, 0, L.R)).toBeGreaterThan(200); // out beside the spine, beyond the rings
    for (const port of ports) {
      // 30 m out from each bay there is open space.
      expect(clearance(st, port.pos.x + port.axis.x * 30, port.pos.y + port.axis.y * 30, port.pos.z + port.axis.z * 30)).toBeGreaterThan(25);
    }
  });

  it('is docked at by the autopilot from beside the rings and from off one end', () => {
    const sys = new System(SOL);
    const st = sys.get('marsroads');
    const L = layout(st);
    for (const at of [[L.R + 600, 200, 40], [300, -900, L.spineHalf + 1500], [-1500, 1800, -900]]) {
      const { x, y, z } = fromStation(vec3(at[0], at[1], at[2]));
      const ship = new Ship(st.parent!, { ...st.def.elements! }, T0);
      ship.holdStation(st, 0);
      const s = vec3(), sv = vec3();
      stateAt(st.def.elements!, st.orbitMu, T0, s, sv);
      ship.r.x = s.x + x; ship.r.y = s.y + y; ship.r.z = s.z + z;
      ship.v.x = sv.x; ship.v.y = sv.y; ship.v.z = sv.z;
      ship.setFree(true);
      const pilot = new DockPilot(ship, st);
      let done = false;
      for (let k = 0; k < 1200 && !done && !ship.crashed; k++) done = pilot.flyTo(ship.t + 5);
      console.log(`spine from ${at}: ${done ? 'docked' : 'failed'} at bay ${pilot.port.name} after ${(ship.t - T0).toFixed(0)} s, bumps ${pilot.bumps}, ${pilot.status}`);
      expect(ship.crashed).toBe(false);
      expect(done).toBe(true);
      expect(pilot.bumps).toBe(0);
    }
  });
});

describe('interstellar carriers', () => {
  for (const id of ['meridian', 'halcyon']) {
    it(`${id}: has 24 berths and 4 great berths facing aft with clear water astern of each`, () => {
      const st = new System(SOL).get(id);
      const ports = stationPorts(st);
      expect(ports.length).toBe(28);
      expect(ports.filter((p) => p.great).length).toBe(4);
      for (const port of ports) {
        expect(toStation(port.axis).z).toBeCloseTo(-1, 9);
        for (const out of [12, 30, 60, 120]) {
          expect(clearance(st, port.pos.x + port.axis.x * out, port.pos.y + port.axis.y * out, port.pos.z + port.axis.z * out)).toBeGreaterThan(Math.min(out, 18));
        }
      }
      const inside = fromStation(vec3(0, 0, 100));
      expect(clearance(st, inside.x, inside.y, inside.z)).toBeLessThan(0);
    });

    it(`${id}: is docked at by the autopilot from ahead, astern and the far side`, () => {
      const sys = new System(SOL);
      const st = sys.get(id);
      for (const at of [[300, 200, 6500], [-200, 150, -5500], [-1500, -900, 2500], [40, 700, 0]]) {
        const { x, y, z } = fromStation(vec3(at[0], at[1], at[2]));
        const ship = new Ship(st.parent!, { ...st.def.elements! }, T0);
        ship.holdStation(st, 0);
        const s = vec3(), sv = vec3();
        stateAt(st.def.elements!, st.orbitMu, T0, s, sv);
        ship.r.x = s.x + x; ship.r.y = s.y + y; ship.r.z = s.z + z;
        ship.v.x = sv.x; ship.v.y = sv.y; ship.v.z = sv.z;
        ship.setFree(true);
        const pilot = new DockPilot(ship, st);
        let done = false;
        for (let k = 0; k < 1500 && !done && !ship.crashed; k++) done = pilot.flyTo(ship.t + 5);
        console.log(`${id} from ${at}: ${done ? 'docked' : 'failed'} at berth ${pilot.port.name} after ${(ship.t - T0).toFixed(0)} s, bumps ${pilot.bumps}, ${pilot.status}`);
        expect(ship.crashed).toBe(false);
        expect(done).toBe(true);
        expect(pilot.bumps).toBe(0);
      }
    });
  }
});
