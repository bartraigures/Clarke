// The climb to orbit through air, gentle on her (the owner's report, 2026-12-13:
// the Lighter's climb from Fairlead Strand on Mars glowed with a re-entry
// sheath on the way UP, 53.7 kW/m² at 37 km going 2.76 km/s and 1.6 kPa,
// and tore her legs off: the climb built its speed deep in the air, and the
// gear stayed down). Now every lander class's climb through any world's air
// raises the gear once clear of the ground, keeps the air's push and its
// heating low (entry.ts ASCENT_AIR), and gains its speed above the thick of it.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { elementsFromState, periapsis, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { Ship } from './ship';
import { SOL, SOL_FLOATS } from './sol';
import { System, type Body } from './system';
import { SHIP_CLASSES, applyClassLoad, fitClass, type ShipClass } from './shipclass';
import { SurfacePilot, choosePad } from './surfacepilot';
import { HEIGHT_MAP_BODIES, descentFor, generatedGround, heightMapGround, registerSites, sitesOn } from './landings';
import { installedHeightMap, installedUnitMap } from './testmaps';
import { UNIT_MAP_BODIES } from './liquid';
import { systemSites } from './worldground';
import { AIR_RULES, airOf } from './aero';
import { UPRIGHT, bodyFrame, pointFrame } from './surface';
import { buildStarSystem } from './starsystem';
import { ASCENT_AIR } from './entry';
import { SHEATH_ON } from '../render/reentrymath';
import { deckBody, deckGround, deckOf, floatsIn, sizeOf } from './aerostat';
import type { Catalogue } from './stars';

const T0 = 4.2e8;
const report = (line: string) => (globalThis as { process?: { stdout?: { write(s: string): void } } }).process?.stdout?.write(`${line}\n`);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

function groundFor(body: Body) {
  return HEIGHT_MAP_BODIES.has(body.def.id)
    ? heightMapGround(body.def, installedHeightMap(body.def.id), UNIT_MAP_BODIES.has(body.def.id) ? installedUnitMap(body.def.id) : undefined)
    : generatedGround(body.def)!;
}

/** The Lighter standing at (lat, lon) on the body's ground, laden `tonnes`, full tanks. */
function standing(body: Body, lat: number, lon: number, tonnes = 0, cls: ShipClass = SHIP_CLASSES.lighter): Ship {
  const ground = groundFor(body);
  const ship = new Ship(body, { a: body.def.radius * 1.5, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
  fitClass(ship, cls);
  applyClassLoad(ship, cls, tonnes);
  ship.groundOf = (b) => (b === body ? ground : null);
  ship.dvSpent = 0;
  ship.gear = true;
  ship.land({ body: body.def.id, lat, lon, groundRadius: ground(lat, lon), height: ship.gearNow.foot, q: UPRIGHT });
  return ship;
}

interface ClimbFigures {
  failed: string; done: boolean; used: number; left: number; time: number;
  maxQ: number; maxHeat: number; atQ: string; atH: string; qGearDown: number; legsLost: boolean; hull0: number; hull: number; pe: number;
}

/** Fly the climb in `step` s frames, watching the air's push, the nose's heating and her legs. */
function climbWatch(ship: Ship, p: SurfacePilot, step = 1, tMax = 4 * 3600): ClimbFigures {
  const t0 = ship.t, dv0 = ship.dvLeft, hull0 = ship.hull;
  let maxQ = 0, maxHeat = 0, qGearDown = 0, atQ = '', atH = '';
  while (!p.done && ship.t - t0 < tMax) {
    p.flyTo(ship.t + step);
    const a = ship.airNow;
    if (!a || ship.landed) continue;
    const hh = (len(ship.r) - p.body.def.radius) / 1e3, V = Math.sqrt(2 * a.q / Math.max(1e-12, a.rho));
    if (a.q > maxQ) { maxQ = a.q; atQ = `${hh.toFixed(1)} km ${p.phase} V ${V.toFixed(0)}`; }
    if (a.heat.nose > maxHeat) { maxHeat = a.heat.nose; atH = `${hh.toFixed(1)} km ${p.phase} V ${V.toFixed(0)}`; }
    if (ship.gear) qGearDown = Math.max(qGearDown, a.q);
  }
  return {
    failed: p.failed, done: p.done, used: dv0 - ship.dvLeft, left: ship.dvLeft, time: ship.t - t0,
    maxQ, maxHeat, qGearDown, atQ, atH, legsLost: ship.legsLost, hull0, hull: ship.hull, pe: periapsis(ship.el) - p.body.def.radius,
  };
}

const fmt = (name: string, f: ClimbFigures) =>
  `${name}: ${f.failed || (f.done ? 'orbit' : 'not done')}, ${f.used.toFixed(0)} m/s used, ${f.left.toFixed(0)} left, ${(f.time / 60).toFixed(1)} min; ` +
  `max q ${f.maxQ.toFixed(0)} Pa, max nose heat ${(f.maxHeat / 1e3).toFixed(2)} kW/m², q with legs down ${f.qGearDown.toFixed(0)} Pa, legs lost ${f.legsLost}, hull ${f.hull.toFixed(3)}, pe ${(f.pe / 1e3).toFixed(0)} km; q at ${f.atQ}; heat at ${f.atH}`;

function sol() {
  const sys = new System(SOL);
  sys.update(T0);
  registerSites(systemSites({ defs: SOL }));
  return sys;
}

function solClimb(id: string, tonnes = 0, step = 1): ClimbFigures {
  const sys = sol();
  const body = sys.get(id);
  const site = sitesOn(id)[0];
  const ship = standing(body, site.lat, site.lon, tonnes);
  const f = climbWatch(ship, SurfacePilot.ascend(ship, body), step);
  report(fmt(`${body.def.name} (${site.name}), ${tonnes} t, ${step} s steps`, f));
  return f;
}

function venusDeckClimb(tonnes: number): ClimbFigures {
  const LANDERS = Object.values(SHIP_CLASSES).filter((c) => c.airRating === 'thick' && c.fixedThrust);
  const sys = new System(SOL);
  sys.update(T0);
  const venus = sys.get('venus');
  const fl = floatsIn(SOL, SOL_FLOATS, LANDERS.map((c) => sizeOf(c, c.name)))[0];
  const deck = deckBody(venus, fl);
  const ground = deckGround(fl, venus.def.radius);
  const cls = SHIP_CLASSES.lighter;
  const site = fl.site;
  const h = descentFor(deck, site.groundRadius, cls.accel).orbit;
  const up = pointFrame(deck, site.lat, site.lon, 0, T0).up, z = bodyFrame(deck, T0).z;
  const e = cross(z, up), em = len(e);
  e.x /= em; e.y /= em; e.z /= em;
  const ro = venus.def.radius + h, vc = Math.sqrt(venus.def.mu / ro);
  const c = Math.cos(-1), sn = Math.sin(-1);
  const r = vec3((up.x * c + e.x * sn) * ro, (up.y * c + e.y * sn) * ro, (up.z * c + e.z * sn) * ro);
  const v = vec3((-up.x * sn + e.x * c) * vc, (-up.y * sn + e.y * c) * vc, (-up.z * sn + e.z * c) * vc);
  const ship = new Ship(venus, elementsFromState(r, v, venus.def.mu, T0), T0);
  fitClass(ship, cls);
  const n = vec3(v.x / vc, v.y / vc, v.z / vc), ru = vec3(r.x / ro, r.y / ro, r.z / ro), side = cross(ru, n);
  ship.q = qFromAxes(n, side, cross(n, side));
  ship.frameOf = (b) => (b === venus ? deck : b);
  ship.groundOf = (b) => (deckOf(b) ? ground : null);
  const pad = choosePad(site, ship, deck)!;
  const down = SurfacePilot.land(ship, deck, { kind: 'pad', site: site.id, pad: pad.id });
  while (!down.done && ship.t - T0 < 6 * 3600) down.flyTo(ship.t + 4);
  expect(ship.landed).toBeTruthy();
  applyClassLoad(ship, cls, tonnes);
  ship.refuel();
  const f = climbWatch(ship, SurfacePilot.ascend(ship, deck), 1);
  report(fmt(`Venus deck, ${tonnes} t`, f));
  return f;
}

function generatedClimb(star: number, id: string): { f: ClimbFigures; body: Body } {
  const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
  cat.stars.forEach((s, i) => (s.index = i));
  const sys = new System(SOL);
  sys.add(buildStarSystem(cat, cat.stars[star]));
  sys.update(5e8);
  const body = sys.get(id);
  const ship = standing(body, 10, 30);
  const f = climbWatch(ship, SurfacePilot.ascend(ship, body), 1);
  report(fmt(`${body.def.name} (generated)`, f));
  return { f, body };
}

/** What every climb through air must keep to. */
function gentle(f: ClimbFigures, body: Body, qLimit: number | null) {
  expect(f.failed).toBe('');
  expect(f.done).toBe(true);
  expect(f.pe).toBeGreaterThan(airOf(body.def)!.top);
  // Legs in before the air presses at all hard, never lost; the hull as it was.
  expect(f.qGearDown).toBeLessThan(200);
  expect(f.legsLost).toBe(false);
  expect(f.hull).toBe(f.hull0);
  // No glowing shock layer on the way up.
  expect(f.maxHeat).toBeLessThan(SHEATH_ON);
  if (qLimit !== null) expect(f.maxQ).toBeLessThan(qLimit);
}

describe('the climb to orbit through thin air (Mars): up first, speed above the air, legs in', () => {
  for (const [tonnes, step] of [[0, 1], [20, 1], [0, 10]] as const) {
    it(`from Fairlead Strand, ${tonnes} t aboard, ${step} s frames: under ${ASCENT_AIR.q} Pa, no sheath (was 0.7-1.6 kPa and 44-54 kW/m², legs down to 37 km)`, () => {
      const sys = sol();
      const f = solClimb('mars', tonnes, step);
      gentle(f, sys.get('mars'), ASCENT_AIR.q);
      expect(f.used).toBeLessThan(4000); // 3.82 km/s before; 3.88 now
    }, 240000);
  }

  it('the pinnace from Fairlead Strand too (any lander class)', () => {
    const sys = sol();
    const mars = sys.get('mars');
    const site = sitesOn('mars')[0];
    const ship = standing(mars, site.lat, site.lon, 0, SHIP_CLASSES.lander);
    const f = climbWatch(ship, SurfacePilot.ascend(ship, mars), 1);
    report(fmt('Mars, the pinnace', f));
    gentle(f, mars, ASCENT_AIR.q);
  }, 240000);
});

describe('the climb to orbit through thick air: legs in first, no sheath', () => {
  // Through thick air the bottom of it pushes harder than ASCENT_AIR.q at any speed worth climbing at (Earth
  // 18.7 kPa at 10 km): the legs come in first; the q is what the air gives, the heating is kept down.
  it('from Holdfast Landing (Earth), empty and laden 20 t', () => {
    const earth = sol().get('earth');
    const f0 = solClimb('earth', 0);
    gentle(f0, earth, null);
    const f20 = solClimb('earth', 20);
    gentle(f20, earth, null);
    expect(f20.left).toBeGreaterThan(0);
  }, 240000);

  it('from Marline Hard (Titan): the terminal-speed climb, kept cool as the air thins (was 37 kW/m² at 165 km)', () => {
    const f = solClimb('titan', 0);
    gentle(f, sol().get('titan'), null);
  }, 240000);

  it('from a Venus deck', () => {
    const f = venusDeckClimb(0);
    gentle(f, sol().get('venus'), null);
    expect(f.used).toBeLessThan(9800);
  }, 240000);

  it('from a generated Earth-like world (Teegarden\'s Star c)', () => {
    const { f, body } = generatedClimb(11885, 's11885-p2');
    gentle(f, body, null);
  }, 240000);
});

describe('by hand: legs down in air that would tear them off', () => {
  it('the HUD is told (Ship.gearAtRisk) once the air presses toward tearQ, not before, and not with them up', () => {
    const sys = sol();
    const earth = sys.get('earth');
    const site = sitesOn('earth')[0];
    const ship = standing(earth, site.lat, site.lon);
    ship.controls.main = 1;
    ship.liftOffNow();
    let warned = -1, qAt = 0;
    const t0 = ship.t;
    while (ship.t - t0 < 60 && ship.gear && !ship.legsLost) {
      ship.advance(ship.t + 0.1);
      if (!ship.airNow) continue;
      if (ship.airNow.q <= AIR_RULES.gearWarn * AIR_RULES.tearQ) expect(ship.gearAtRisk).toBe(false);
      else if (warned < 0) { warned = ship.t - t0; qAt = ship.airNow.q; break; }
    }
    expect(warned).toBeGreaterThan(0);
    expect(ship.gearAtRisk).toBe(true);
    expect(qAt).toBeLessThan(AIR_RULES.tearQ);
    ship.gear = false;
    expect(ship.gearAtRisk).toBe(false);
  }, 60000);
});

/**
 * The Lighter from a parking orbit to the first pad at a site, flown in the
 * game's frames with the time warp the game allows (x1 within 2 km of the
 * ground: 1/60 s frames; x10 within 20 km; x1,000 above), watching her
 * turning rate; `abortAt`: the owner pressing climb this high on the way down.
 */
function landInFrames(bodyId: string, siteName: string, abortAt = 0) {
  const sys = sol();
  const body = sys.get(bodyId);
  const site = sitesOn(bodyId).find((s) => s.name.startsWith(siteName))!;
  const ground = groundFor(body);
  const h0 = airOf(body.def)!.top + 80e3;
  const up = pointFrame(body, site.lat, site.lon, 0, T0).up, z = bodyFrame(body, T0).z;
  const e = cross(z, up), em = len(e);
  e.x /= em; e.y /= em; e.z /= em;
  const ro = body.def.radius + h0, vc = Math.sqrt(body.def.mu / ro);
  const c = Math.cos(-1), sn = Math.sin(-1);
  const r = vec3((up.x * c + e.x * sn) * ro, (up.y * c + e.y * sn) * ro, (up.z * c + e.z * sn) * ro);
  const v = vec3((-up.x * sn + e.x * c) * vc, (-up.y * sn + e.y * c) * vc, (-up.z * sn + e.z * c) * vc);
  const ship = new Ship(body, elementsFromState(r, v, body.def.mu, T0), T0);
  fitClass(ship, SHIP_CLASSES.lighter);
  const n = vec3(v.x / vc, v.y / vc, v.z / vc), ru = vec3(r.x / ro, r.y / ro, r.z / ro), side = cross(ru, n);
  ship.q = qFromAxes(n, side, cross(n, side));
  ship.groundOf = (b) => (b === body ? ground : null);
  const pad = choosePad(site, ship, body)!;
  const p = SurfacePilot.land(ship, body, { kind: 'pad', site: site.id, pad: pad.id });
  const frame = (h: number) => (h < 2000 ? 1 / 60 : h < 20e3 ? 1 / 6 : 16.7);
  const t0 = ship.t;
  let maxW = 0;
  while (!p.done && !ship.crashed && ship.t - t0 < 12 * 3600) {
    const h = ship.groundClearance(ground);
    if (abortAt && h < abortAt) {
      p.letGo();
      const a = SurfacePilot.ascend(ship, body);
      let w = 0, low = Infinity, minMain = 1;
      const ta = ship.t;
      while (!a.done && !ship.crashed && ship.t - ta < 4 * 3600) {
        const h2 = ship.groundClearance(ground);
        a.flyTo(ship.t + (h2 < 2000 ? 1 / 60 : h2 < 20e3 ? 1 / 6 : 1.67));
        w = Math.max(w, len(ship.w));
        low = Math.min(low, h2);
        if (h2 < 1000 && ship.t - ta > 5) minMain = Math.min(minMain, ship.controls.main);
      }
      report(`${site.name}, climb pressed ${abortAt} m up on the way down: ${a.failed || a.status}; turning at most ${w.toFixed(3)} rad/s, lowest ${low.toFixed(0)} m, drive under 1 km at least ${(100 * minMain).toFixed(0)}%, ${((ship.t - ta) / 60).toFixed(0)} min`);
      return { ship, body, p, a, maxW: w, low, minMain };
    }
    p.flyTo(ship.t + frame(h));
    if (h < 3000) maxW = Math.max(maxW, len(ship.w));
  }
  const td = ship.touchdown;
  report(`${site.name}, landing in the game's frames: ${p.failed || p.status}; ${td ? `${td.down.toFixed(2)} m/s down, ${td.side.toFixed(2)} across` : ''}; turning at most ${maxW.toFixed(3)} rad/s low down; pull-ups ${p.pullUps}`);
  return { ship, body, p, a: null, maxW, low: 0, minMain: 1 };
}

describe('down and up through deep air at x1 (the owner at Foreshore Staithe, Titan, 2026-12-13)', () => {
  // At x1 (1/60 s frames, the warp the landing autopilot now holds within 2 km), the deep-air entry's own
  // time grid was skipped at every point: its guidance never acted again, the airbrake never lit, and she
  // fell onto the ground from her entry at her terminal speed (24 m/s).
  for (const site of ['Foreshore', 'Marline']) {
    it(`lands on the pad at ${site}, turning gently`, () => {
      const { ship, p, maxW } = landInFrames('titan', site);
      expect(ship.crashed).toBe(false);
      expect(p.failed).toBe('');
      expect(ship.touchdown?.kind).toBe('pad');
      expect(maxW).toBeLessThan(0.2);
      expect(p.pullUps).toBe(0);
    }, 600000);
  }

  // Pressing climb part way down: the entry's trim was kept, the air held her to it, the drive waited for
  // her nose to come round and she hung 200-250 m up, bobbing.
  it('climb pressed 250 m up on the way down to Foreshore Staithe: she climbs away and on to orbit', () => {
    const { ship, body, a, maxW, low, minMain } = landInFrames('titan', 'Foreshore', 250);
    expect(ship.crashed).toBe(false);
    expect(a!.failed).toBe('');
    expect(a!.done).toBe(true);
    expect(periapsis(ship.el) - body.def.radius).toBeGreaterThan(airOf(body.def)!.top);
    expect(maxW).toBeLessThan(0.2);
    expect(low).toBeGreaterThan(150);
    expect(minMain).toBeGreaterThan(0);
  }, 600000);

  it('lands at Holdfast Landing (Earth) in the game\'s frames too', () => {
    const { ship, p, maxW } = landInFrames('earth', 'Holdfast');
    expect(ship.crashed).toBe(false);
    expect(p.failed).toBe('');
    expect(ship.touchdown?.kind).toBe('pad');
    expect(maxW).toBeLessThan(0.2);
  }, 600000);
});
