// The landing autopilot and the ground (the owner's browser, 2026-12-13: a
// Lighter whose legs the air had torn off, from a 300 km Mars orbit to
// Fairlead Strand pad 6 with x10,000 asked for, met the ground at 570 m/s).
// Whatever the frames, the landing never flies into the ground (a last
// safeguard against the real ground under her, SurfacePilot.neverIntoGround;
// main.ts caps warp under it low down); with no legs it refuses before
// committing; and legsLost means legs really gone.
import { describe, expect, it } from 'vitest';
import { elementsFromState, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { SurfacePilot, choosePad } from './surfacepilot';
import { heightMapGround, registerSites, sitesOn } from './landings';
import { installedHeightMap } from './testmaps';
import { systemSites } from './worldground';
import { bodyFrame, pointFrame } from './surface';

const T0 = 4.2e8;
const report = (line: string) => (globalThis as { process?: { stdout?: { write(s: string): void } } }).process?.stdout?.write(`${line}\n`);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

function overMars(height: number, ahead: number, legsLost: boolean) {
  const sys = new System(SOL);
  sys.update(T0);
  registerSites(systemSites({ defs: SOL }));
  const mars = sys.get('mars');
  const site = sitesOn('mars')[0];
  const ground = heightMapGround(mars.def, installedHeightMap('mars'));
  const f = bodyFrame(mars, T0), up = pointFrame(mars, site.lat, site.lon, 0, T0).up;
  const e = cross(f.z, up), em = len(e);
  e.x /= em; e.y /= em; e.z /= em;
  const ro = mars.def.radius + height, vc = Math.sqrt(mars.def.mu / ro);
  const c = Math.cos(ahead), s = Math.sin(ahead);
  const r = vec3((up.x * c + e.x * s) * ro, (up.y * c + e.y * s) * ro, (up.z * c + e.z * s) * ro);
  const v = vec3((-up.x * s + e.x * c) * vc, (-up.y * s + e.y * c) * vc, (-up.z * s + e.z * c) * vc);
  const ship = new Ship(mars, elementsFromState(r, v, mars.def.mu, T0), T0);
  fitClass(ship, SHIP_CLASSES.lighter);
  const n = vec3(v.x / vc, v.y / vc, v.z / vc), ru = vec3(r.x / ro, r.y / ro, r.z / ro), side = cross(ru, n);
  ship.q = qFromAxes(n, side, cross(n, side));
  ship.groundOf = (b) => (b === mars ? ground : null);
  ship.legsLost = legsLost;
  return { sys, mars, site, ground, ship };
}

/** Fly a landing in frames of `frame` s (x10,000 at 60 frames a second: 167 s), watching for the ground. */
function flyDown(p: SurfacePilot, ship: Ship, frame: number) {
  const t0 = ship.t;
  while (!p.done && !ship.crashed && ship.t - t0 < 12 * 3600) p.flyTo(ship.t + frame);
}

describe('the landing autopilot never flies into the ground', () => {
  // The owner's script asked for x10,000 throughout (167 s frames) and more (1,000 s).
  for (const frame of [1, 167, 1000]) {
    it(`the Lighter from a 300 km Mars orbit to Fairlead Strand, ${frame} s frames: down softly on the pad`, () => {
      const { mars, site, ship } = overMars(300e3, -2.4, false);
      const pad = choosePad(site, ship, mars)!;
      const p = SurfacePilot.land(ship, mars, { kind: 'pad', site: site.id, pad: pad.id });
      flyDown(p, ship, frame);
      report(`${frame} s frames: ${p.failed || p.status}; ${ship.touchdown?.reason ?? ''}`);
      expect(ship.crashed).toBe(false);
      expect(p.failed).toBe('');
      expect(ship.touchdown?.kind).toBe('pad');
      expect(p.pullUps).toBe(0); // the safeguard is never needed on an ordinary landing
    }, 240000);
  }

  it('with her plan\'s ground 3 km under the real ground, she pulls up, aims again and lands', () => {
    const { mars, site, ship } = overMars(300e3, -2.4, false);
    const pad = choosePad(site, ship, mars)!;
    const p = SurfacePilot.land(ship, mars, { kind: 'pad', site: site.id, pad: pad.id });
    p.aim!.groundRadius -= 3000;
    flyDown(p, ship, 167);
    report(`wrong ground: ${p.failed || p.status}; pull-ups ${p.pullUps}; ${ship.touchdown?.reason ?? ''}`);
    expect(ship.crashed).toBe(false);
    expect(p.pullUps).toBeGreaterThan(0);
    expect(ship.landed).toBeTruthy();
  }, 240000);
});

describe('landing with her legs torn off (Ship.legsLost)', () => {
  it('the landing autopilot refuses before committing, saying why; she stays in orbit', () => {
    const { mars, site, ship } = overMars(300e3, -2.4, true);
    const pad = choosePad(site, ship, mars)!;
    const el = { ...ship.el };
    expect(() => SurfacePilot.land(ship, mars, { kind: 'pad', site: site.id, pad: pad.id })).toThrow(/legs were torn off/);
    expect(() => SurfacePilot.land(ship, mars, { kind: 'point', lat: site.lat, lon: site.lon })).toThrow(/legs were torn off/);
    expect(ship.el.a).toBe(el.a);
    expect(ship.free).toBe(false);
  });
});

describe('legsLost: only for legs that are really gone', () => {
  it('is cleared by a class with no legs, kept through a save, and sets what she lands on', () => {
    const { ship } = overMars(300e3, 0, true);
    expect(ship.landingGear).toBe(ship.belly);
    ship.gear = true;
    expect(ship.gearNow).toBe(ship.belly);
    const back = new Ship(ship.parent, ship.el, ship.t);
    back.restore(ship.snapshot(), (id) => (id === ship.parent.def.id ? ship.parent : ship.parent));
    expect(back.legsLost).toBe(true);
    fitClass(back, SHIP_CLASSES.hoy);
    expect(back.legs).toBeNull();
    expect(back.legsLost).toBe(false);
    const sound = overMars(300e3, 0, false).ship;
    expect(sound.landingGear).toBe(sound.legs);
  });
});
