// The tender at Jove Roads (2026-12-13 regression: the 60 m tender, bought at a
// far port of the spine, backed away along the spine "straight from its centre"
// and was wrecked on it). From every port: undocked as the u key does, a drift
// of 60 s, and the free-air autopilot's clearing (land at Weather Float, and
// descend), at frames of 1/60 s and at warp 100; and the docking autopilot
// brings her in to a port. The Lighter beside her for comparison.
import { describe, expect, it } from 'vitest';
import { stateAt, vec3 } from './kepler';
import { qrotate } from './quat';
import { Ship } from './ship';
import { SOL, SOL_FLOATS } from './sol';
import { System } from './system';
import { Fleet } from './fleet';
import { stationPorts, undock } from './docking';
import { collide, stationClearance } from './collision';
import { DockPilot } from './dockpilot';
import { GiantPilot } from './giantpilot';
import { floatsIn } from './aerostat';
import { torchKeepOut } from './tender';
import { SHIP_CLASSES, fitClass, type ClassId } from './shipclass';
import { createEconomy } from './trade';

const T0 = 4.2e8;
const sys = new System(SOL);
sys.update(T0);
const jup = sys.get('jupiter'), port = sys.get('joveroads');
const floats = floatsIn(SOL, SOL_FLOATS);
const wf = floats.find((x) => x.def.id === 'weatherfloat')!;

function docked(cls: ClassId, P: ReturnType<typeof stationPorts>[number]): Ship {
  const s = new Ship(jup, { ...port.def.elements! }, T0);
  fitClass(s, SHIP_CLASSES[cls]);
  s.refuel();
  Fleet.dockAt(s, port, P);
  s.torchGuard = (r, b) => torchKeepOut(floats, b, r, s.t);
  return s;
}

describe('a tender leaving Jove Roads', () => {
  it('docked at any port, her hull is clear of the structure', () => {
    for (const P of stationPorts(port)) {
      const s = docked('tender', P), o = s.docked!.offset;
      for (const h of s.hullSpheres!) {
        const p = qrotate(s.q, h.at, vec3());
        expect(stationClearance(port, o.x + p.x, o.y + p.y, o.z + p.z, T0) - h.r, `port ${P.name}`).toBeGreaterThan(1);
      }
    }
  });
  for (const cls of ['tender', 'lighter'] as ClassId[]) {
    for (const [name, frame] of [['1/60 s', 1 / 60], ['warp 100', 100 / 60]] as const) {
      it(`${cls}: from every port, undocked, drifting 60 s, then clearing for a landing and for a descent, never touches it (${name})`, () => {
        const bad: string[] = [];
        for (const P of stationPorts(port)) {
          for (const mode of ['drift', 'land', 'descend'] as const) {
            if (cls !== 'tender' && mode !== 'drift') continue;
            const s = docked(cls, P);
            undock(s);
            let t = s.t;
            for (let k = 0; k < 4 * 60; k++) s.advance((t += 1 / 60)); // the coordinator's 4 s
            const p = mode === 'land' ? GiantPilot.land(s, jup, wf) : mode === 'descend' ? GiantPilot.descend(s, jup, { bar: 1.2 }) : null;
            const t0 = t;
            while (t < t0 + (p ? 1200 : 60)) {
              t += frame;
              if (p) p.flyTo(t); else s.advance(t);
              const h = collide(s, port);
              if (h || s.crashed) { bad.push(`${P.name} ${mode}: H2 ${((p?.fig.hydrogenKg ?? 0) / 1e3).toFixed(2)} t ${s.hull.toFixed(2)} ${(t - t0).toFixed(1)} s, ${h?.speed.toFixed(2)} m/s, phase ${p?.phase}`); break; }
              if (p && p.phase !== 'clear') break;
            }
          }
        }
        expect(bad).toEqual([]);
      }, 600000);
    }
  }
  it('the docking autopilot brings a tender in to a port and latches her', () => {
    const ship = new Ship(jup, { ...port.def.elements! }, T0);
    const fleet = new Fleet(ship, () => createEconomy().account, (x) => sys.get(x), 'tender');
    expect(fleet.current.cls).toBe('tender');
    ship.holdStation(port, 0);
    const s = vec3(), sv = vec3();
    stateAt(port.def.elements!, port.orbitMu, T0, s, sv);
    ship.r.x = s.x + 300; ship.r.y = s.y + 1500; ship.r.z = s.z + 400;
    ship.v.x = sv.x; ship.v.y = sv.y; ship.v.z = sv.z;
    ship.setFree(true);
    const pilot = new DockPilot(ship, port);
    let done = false, hits = 0;
    for (let k = 0; k < 3000 && !done && !ship.crashed; k++) {
      done = pilot.flyTo(ship.t + 1);
      if (!ship.docked && collide(ship, port)) hits++;
    }
    expect(ship.crashed).toBe(false);
    expect(done).toBe(true);
    expect(ship.docked?.station).toBe(port);
    expect(hits).toBe(0);
    // Latched with her port (42 m up her axis) on the station's.
    const tip = qrotate(ship.q, ship.port!.pos, vec3()), o = ship.docked!.offset;
    const P = stationPorts(port).map((q) => Math.hypot(o.x + tip.x - q.pos.x, o.y + tip.y - q.pos.y, o.z + tip.z - q.pos.z));
    expect(Math.min(...P)).toBeLessThan(1.5);
  }, 600000);
});
