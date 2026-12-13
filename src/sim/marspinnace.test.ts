// Powered landings through thin air (Mars), by autopilot, flying the real
// Ship at the game's step sizes. The owner's report: the pinnace (an airless
// lander on a 10 km/s reaction drive) crashed at Fairlead Strand from a 220 km
// orbit, at 17 m/s. Cause: the descent's coast met the air floor (landings.ts
// airLimits, 62 km) thousands of km short of where the braking was due (drag
// lowers her path, and near its low point the path is nearly level), and the
// braking was started there at once: a 20 min gentle burn that sagged to
// 17 km at 1.9 km/s, heated her tail to 36-42 kW/m^2 and ended marginal,
// so small differences crashed her (before the fix, the Packet from 221 km
// here struck at 100 m/s, and the pinnace with three times her drag at 74).
// From an orbit inside the air (100 km) she came down nose first at 560 m/s.
// Now she holds her height at the floor on a little thrust until the braking
// is due, the braking keeps her over the floor for her speed (she sinks into
// the air only as she slows), and an orbit inside the air is refused with
// the reason (surfacepilot.ts land).
import { describe, expect, it } from 'vitest';
import { elementsFromState, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { TOUCHDOWN, bodyFrame, padAt, pointFrame, type Ground } from './surface';
import { SurfacePilot, choosePad, parkedAt } from './surfacepilot';
import { heightMapGround, registerSites, sitesOn } from './landings';
import { installedHeightMap } from './testmaps';
import { systemSites, type GeneratedSite } from './worldground';
import { SHIP_CLASSES, fitClass, type ClassId } from './shipclass';

const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => { const m = len(a); return vec3(a.x / m, a.y / m, a.z / m); };
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/** A ship of class `cls` in a circular orbit `height` up, `short` rad of travel short of (lat, lon), inclined `incDeg` to the equator there, nose prograde. */
function over(body: Body, lat: number, lon: number, height: number, short: number, t: number, ground: Ground, cls: ClassId, incDeg = 0, loadT = 0): Ship {
  const up = pointFrame(body, lat, lon, 0, t).up, z = bodyFrame(body, t).z;
  const e0 = unit(cross(z, up)), nn = cross(up, e0), ci = Math.cos(incDeg * Math.PI / 180), si = Math.sin(incDeg * Math.PI / 180);
  const e = vec3(e0.x * ci + nn.x * si, e0.y * ci + nn.y * si, e0.z * ci + nn.z * si);
  const ro = body.def.radius + height, vc = Math.sqrt(body.def.mu / ro);
  const c = Math.cos(-short), s = Math.sin(-short);
  const r = vec3((up.x * c + e.x * s) * ro, (up.y * c + e.y * s) * ro, (up.z * c + e.z * s) * ro);
  const v = vec3((-up.x * s + e.x * c) * vc, (-up.y * s + e.y * c) * vc, (-up.z * s + e.z * c) * vc);
  const ship = new Ship(body, elementsFromState(r, v, body.def.mu, t), t);
  fitClass(ship, SHIP_CLASSES[cls], loadT);
  ship.groundOf = (b: Body) => (b === body ? ground : null);
  ship.obstacle = parkedAt;
  const n = unit(v), side = cross(unit(r), n);
  ship.q = qFromAxes(n, side, cross(n, side));
  return ship;
}

/**
 * Fly as the game's frame loop does at a time warp: each call carries her on
 * by `step` s of game time (x100 at 60 frames a second: 1.67 s; a slow frame
 * at x100: 10 s; x10,000 out of the air: 167 s), all the way to the ground.
 */
function fly(p: SurfacePilot, tMax: number, step: number) {
  const ship = p.ship, t0 = ship.t, dv0 = ship.dvSpent;
  let heat = 0;
  while (!p.done && ship.t - t0 < tMax) {
    p.flyTo(ship.t + step);
    heat = Math.max(heat, ship.airPeak?.heat ?? 0);
  }
  return { time: ship.t - t0, dv: ship.dvSpent - dv0, heat };
}

describe('powered landings through Mars\'s thin air', () => {
  const sys = new System(SOL);
  const t = 4.2e8;
  sys.update(t);
  registerSites(systemSites({ defs: SOL }));
  const body = sys.get('mars');
  const site = sitesOn('mars')[0] as GeneratedSite;
  const ground = heightMapGround(body.def, installedHeightMap('mars')); // MOLA's Mars, as main.ts builds it

  function land(cls: ClassId, h: number, short: number, step: number, inc = 0, load = 0, dragK = 1) {
    const ship = over(body, site.lat, site.lon, h, short, t, ground, cls, inc, load);
    if (dragK !== 1) {
      const a = { ...ship.aero };
      for (const k of ['tail', 'nose', 'cross', 'tailSub', 'noseSub', 'crossSub', 'tailFM', 'noseFM', 'crossFM', 'friction'] as const) a[k] *= dragK;
      ship.aero = a;
    }
    const pad = choosePad(site, ship, body)!;
    const p = SurfacePilot.land(ship, body, { kind: 'pad', site: site.id, pad: pad.id });
    const d = fly(p, 12 * 3600, step);
    const td = ship.touchdown;
    console.log(`${cls} to ${site.name} from ${h / 1e3} km (short ${short}, inc ${inc}, load ${load} t, drag x${dragK}, ${step} s steps):`, JSON.stringify({
      failed: p.failed, kind: td?.kind, down: td?.down.toFixed(2), side: td?.side.toFixed(2), hours: (d.time / 3600).toFixed(2),
      dv: d.dv.toFixed(0), left: (ship.dvCapacity - ship.dvSpent).toFixed(0), peakHeatKW: (d.heat / 1e3).toFixed(1), hull: ship.hull.toFixed(3),
    }));
    expect(p.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(td?.kind).toBe('pad');
    expect(td!.down).toBeLessThanOrEqual(TOUCHDOWN.down);
    expect(td!.side).toBeLessThanOrEqual(TOUCHDOWN.side);
    const L = ship.landed!;
    expect(padAt(L.lat, L.lon, body.def.id, ship.gearNow.span, sitesOn(body.def.id))?.pad.id).toBe(pad.id);
    return { ship, d };
  }

  // The owner's case, at the steps of x1 (as near as matters), x100, a slow x100 frame, and x10,000.
  for (const step of [1 / 6, 1.67, 10, 167]) {
    it(`the pinnace from 220 km, ${step.toFixed(2)} s steps: soft on the pad, her tail kept cool`, () => {
      const { d } = land('lander', 220e3, 2.4, step);
      expect(d.heat).toBeLessThan(25e3); // (was 36-42 kW/m^2 sagging into the air)
      expect(d.dv).toBeLessThan(4100); // (3.6 before, but most of it sagging deep into the air)
    }, 240000);
  }

  it('the pinnace laden (20 t), and from orbits the autopilot arrives in (221 km to 500 km), at x100 and x10,000', () => {
    land('lander', 220e3, 1.0, 1.67, 0, 20);
    for (const h of [221e3, 260e3, 500e3]) for (const step of [1.67, 167]) land('lander', h, 4.0, step);
  }, 480000);

  it('with three times the drag her shape gives (the guidance does not lean on the drag figures being right)', () => {
    for (const step of [1.67, 167]) land('lander', 221e3, 2.4, step, 0, 0, 3);
    land('lander', 221e3, 2.4, 1.67, 0, 0, 0.3);
  }, 240000);

  it('the pinnace from an orbit inclined 5 deg: a plane change first, then down', () => {
    land('lander', 221e3, 2.4, 10, 5);
  }, 240000);

  it('the Packet and the Lighter too', () => {
    land('packet', 221e3, 2.4, 1.67);
    land('lighter', 221e3, 2.4, 1.67);
  }, 240000);

  it('the Packet from 221 km at a slow x100 frame and at x10,000, onto the measured ground', () => {
    for (const step of [10, 167]) land('packet', 221e3, 2.4, step);
  }, 240000);

  it('an orbit inside the air is refused with the reason', () => {
    for (const h of [100e3, 150e3]) {
      const ship = over(body, site.lat, site.lon, h, 2.4, t, ground, 'lander');
      expect(() => SurfacePilot.land(ship, body, { kind: 'pad', site: site.id, pad: choosePad(site, ship, body)!.id })).toThrow(/dips into Mars's air.*raise her orbit to 221 km/);
    }
  });
});
