import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { System } from './system';
import { bodyFrame } from './surface';
import { chaseYaw, enuAxes, patchPoint, viewDir } from './viewground';
import { createWingTest } from '../wingtest';

const T0 = 0;
const sys = new System(SOL);
sys.update(T0);
const dot = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;

/** A test gig dropped as main.ts does, with the scene side stubbed: what the view gets from her. */
function gigOver(id: string, km: number, ms: number, heading = 90) {
  let attached = 0;
  const w = createWingTest({
    sys, now: () => T0, here: () => null, ground: () => null,
    attach: () => { attached++; return { focus: () => {}, remove: () => {} }; },
  });
  w.api.drop(id, km, ms, { lat: 10, lon: -150, heading });
  return { w, attached };
}

describe('the view round a craft in the air (sim/viewground.ts)', () => {
  it('ground axes: up is away from the centre, east and north level, right-handed', () => {
    const b = sys.get('earth'), pole = bodyFrame(b, T0).z;
    for (const r of [{ x: 6.4e6, y: 1e5, z: 2e6 }, { x: -3e6, y: 5e6, z: -1e6 }, { x: pole.x * 6.4e6, y: pole.y * 6.4e6, z: pole.z * 6.4e6 }]) {
      const a = enuAxes(r, pole)!;
      const rl = Math.hypot(r.x, r.y, r.z);
      expect(dot(a.u, r) / rl).toBeCloseTo(1, 9);
      expect(dot(a.e, a.u)).toBeCloseTo(0, 9);
      expect(dot(a.n, a.u)).toBeCloseTo(0, 9);
      expect(dot(a.e, a.n)).toBeCloseTo(0, 9);
      // e x n = u
      const c = { x: a.e.y * a.n.z - a.e.z * a.n.y, y: a.e.z * a.n.x - a.e.x * a.n.z, z: a.e.x * a.n.y - a.e.y * a.n.x };
      expect(dot(c, a.u)).toBeCloseTo(1, 9);
    }
  });

  it('a dropped gig: the camera is in her ground axes, pitch 0 level, yaw about the local vertical, eye behind her', () => {
    const { w, attached } = gigOver('earth', 3, 150, 90);
    expect(attached).toBe(1);
    const at = w.where()!;
    expect(at.body.def.id).toBe('earth');
    expect(at.height).toBeGreaterThan(2900);
    expect(at.height).toBeLessThan(3100);
    expect(at.lat).toBeCloseTo(10, 3);
    const a = enuAxes(at.r, bodyFrame(at.body, T0).z)!;
    const rl = Math.hypot(at.r.x, at.r.y, at.r.z), up = { x: at.r.x / rl, y: at.r.y / rl, z: at.r.z / rl };
    // Pitch 0: the eye's direction is level (the horizon through the middle of the view) at every yaw.
    for (let yaw = 0; yaw < 6.3; yaw += 0.7) expect(Math.abs(dot(viewDir(yaw, 0, a), up))).toBeLessThan(1e-9);
    // Pitch 12 deg: 12 deg above her at every yaw (yaw turns about the local vertical).
    for (let yaw = 0; yaw < 6.3; yaw += 0.7) expect(Math.asin(dot(viewDir(yaw, 0.2094, a), up))).toBeCloseTo(0.2094, 6);
    // Heading east (90): the chase eye is to her west.
    const d = viewDir(chaseYaw(at.heading), 0, a);
    expect(dot(d, a.e)).toBeLessThan(-0.99);
    expect(chaseYaw(0)).toBeCloseTo(-Math.PI / 2, 9); // heading north: eye to the south
  });

  it('the close ground goes under the gig when the view is on her and she is low, whatever the flown ship does', () => {
    const { w } = gigOver('earth', 3, 150);
    const at = w.where()!;
    const craft = { body: at.body, lat: at.lat, lon: at.lon, height: at.height };
    const shipFar = { body: sys.get('moon'), lat: 0, lon: 0, height: 4e5 };
    const p = patchPoint({ craft, ship: shipFar }, 25e3)!;
    expect(p.body.def.id).toBe('earth');
    expect(p.lat).toBeCloseTo(10, 3);
    expect(p.lon).toBeCloseTo(-150, 3);
    // Hovering at 50 m: still under her.
    const low = gigOver('earth', 0.05, 0).w.where()!;
    expect(low.height).toBeLessThan(60);
    expect(patchPoint({ craft: { ...low }, ship: null }, 25e3)?.body.def.id).toBe('earth');
    // Too high for the patch (the globe alone), and the flown ship's own rules unchanged.
    expect(patchPoint({ craft: { ...craft, height: 30e3 }, ship: shipFar }, 25e3)).toBeNull();
    expect(patchPoint({ ship: shipFar }, 25e3)).toBeNull();
    expect(patchPoint({ ship: { ...shipFar, height: 100 } }, 25e3)?.body.def.id).toBe('moon');
    expect(patchPoint({ ship: shipFar, landed: true }, 25e3)?.body.def.id).toBe('moon');
    const rover = { body: sys.get('mars'), lat: 1, lon: 2, height: 0 };
    expect(patchPoint({ rover, craft, ship: shipFar }, 25e3)).toBe(rover);
  });

  it('no craft: nothing to look at', () => {
    const w = createWingTest({ sys, now: () => T0, here: () => null, ground: () => null, attach: () => ({ focus: () => {}, remove: () => {} }) });
    expect(w.where()).toBeNull();
  });
});
