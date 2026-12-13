// Landing anywhere a ship can land: the landing autopilot (surfacepilot.ts)
// flying the real Ship to generated bases on generated ground (landings.ts,
// worldground.ts), the gating by landability, and a ship standing on
// generated ground through a save.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { fleetOfOne } from './fleet';
import { describe, expect, it } from 'vitest';
import { apoapsis, elementsFromState, periapsis, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { airOf } from './aero';
import { Ship } from './ship';
import { AU, SOL, type BodyDef } from './sol';
import { buildStarSystem } from './starsystem';
import type { Catalogue } from './stars';
import { System, type Body } from './system';
import { PACKET_GEAR, TOUCHDOWN, bodyFrame, minSafeOrbitHeight, noseOf, padAt, pointFrame, type Ground } from './surface';
import { SurfacePilot, autopilotRefusal, choosePad, landHereTarget, parkedAt } from './surfacepilot';
import { heightMapGround, descentFor, generatedGround, judgeLanding, knownSites, registerSites, siteById, sitesOn, terrainOf } from './landings';
import { installedHeightMap } from './testmaps';
import { landability, paintedTypeOf, siteOn, systemSites, type GeneratedSite } from './worldground';
import { applyCore, decode, encode, placesOf, resolveSnapshot, takeSnapshot, SectionRegistry } from '../save';

const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
cat.stars.forEach((s, i) => (s.index = i));

const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const unit = (a: Vec3) => { const m = len(a); return vec3(a.x / m, a.y / m, a.z / m); };

const STAR: BodyDef = { id: 'ld-star', name: 'Test star', kind: 'star', mu: 1.32712440018e20, radius: 6.957e8, color: 0xffffff };
/** A planet of a made-up star, painted as `type`, with the given radius and surface gravity. */
function world(tag: string, radius: number, g: number, type: string, dayHours = 31): BodyDef {
  for (let k = 0; k < 500; k++) {
    const def: BodyDef = {
      id: `ld-${tag}-${k}`, name: `World ${tag}`, kind: 'planet', parent: STAR.id, mu: g * radius * radius, radius, color: 0x9a948c,
      elements: { a: AU, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, tilt: 0, dayHours, spin0: 0,
      surface: { kind: radius < 0.55 * 6.371e6 ? 'cold rocky' : 'frozen rocky', temp: 150 },
    };
    if (paintedTypeOf(def)?.type === type) return def;
  }
  throw new Error(`no ${type} world`);
}

/**
 * A Packet in a circular orbit `height` above the mean radius of `body`, in
 * the plane through the point (lat, lon) whose normal is nearest the body's
 * axis (an equatorial orbit for lat 0), `short` rad of travel short of the
 * point, nose prograde: as main.ts space.surface.toOrbit puts her.
 */
function packetOver(body: Body, lat: number, lon: number, height: number, short: number, t: number, ground: Ground | null): Ship {
  const f = bodyFrame(body, t), up = pointFrame(body, lat, lon, 0, t).up, z = f.z;
  const e = unit(cross(z, up));
  const ro = body.def.radius + height, vc = Math.sqrt(body.def.mu / ro);
  const c = Math.cos(-short), s = Math.sin(-short);
  const r = vec3((up.x * c + e.x * s) * ro, (up.y * c + e.y * s) * ro, (up.z * c + e.z * s) * ro);
  const v = vec3((-up.x * s + e.x * c) * vc, (-up.y * s + e.y * c) * vc, (-up.z * s + e.z * c) * vc);
  const ship = new Ship(body, elementsFromState(r, v, body.def.mu, t), t);
  ship.groundOf = (b: Body) => (b === body ? ground : null);
  ship.obstacle = parkedAt;
  const n = unit(v), ru = unit(r), side = cross(ru, n);
  ship.q = qFromAxes(n, side, cross(n, side));
  return ship;
}

/** Fly a pilot as the game does, in short calls near the ground and minute calls above. */
function fly(p: SurfacePilot, tMax: number, ground: Ground) {
  const ship = p.ship, t0 = ship.t, dv0 = ship.dvSpent;
  let lowest = Infinity;
  const phases: string[] = [];
  while (!p.done && ship.t - t0 < tMax) {
    const gc = ship.groundClearance(ground);
    p.flyTo(ship.t + (gc < 3000 ? 1 : 60));
    if (!ship.landed && !ship.crashed) lowest = Math.min(lowest, ship.groundClearance(ground));
    if (phases[phases.length - 1] !== p.phase) phases.push(p.phase);
  }
  return { time: ship.t - t0, dv: ship.dvSpent - dv0, lowest, phases };
}

/** Down on a free pad of `site` from the orbit `ship` is in, then back up; checks the touchdown and the orbit. */
function downAndUp(ship: Ship, body: Body, site: GeneratedSite, ground: Ground, tag: string) {
  const pad = choosePad(site, ship, body)!;
  const p = SurfacePilot.land(ship, body, { kind: 'pad', site: site.id, pad: pad.id });
  const d = fly(p, 12 * 3600, ground);
  const td = ship.touchdown;
  console.log(`${tag} descent:`, JSON.stringify({
    site: site.name, lat: site.lat, pad: pad.id, kind: td?.kind, reason: td?.reason, down: td?.down.toFixed(2), side: td?.side.toFixed(2),
    tiltDeg: td ? (td.tilt * 180 / Math.PI).toFixed(2) : null, hours: (d.time / 3600).toFixed(2), dv: d.dv.toFixed(0), lowestM: d.lowest.toFixed(0), phases: d.phases.join(','),
  }));
  expect(p.failed).toBe('');
  expect(ship.crashed).toBe(false);
  expect(td?.kind).toBe('pad');
  expect(td?.pad?.id).toBe(pad.id);
  expect(td!.down).toBeLessThanOrEqual(TOUCHDOWN.down);
  expect(td!.side).toBeLessThanOrEqual(TOUCHDOWN.side);
  expect(d.lowest).toBeGreaterThan(-0.5);
  const L = ship.landed!;
  expect(padAt(L.lat, L.lon, body.def.id, PACKET_GEAR.span, sitesOn(body.def.id))?.pad.id).toBe(pad.id);
  // Standing: carried round, nose up, at any warp.
  ship.advance(ship.t + 4 * 3600);
  expect(ship.landed).not.toBeNull();
  expect(dot(noseOf(ship.q), unit(ship.r))).toBeGreaterThan(0.9999);
  // Up again, to the parking orbit over the peaks.
  const a = SurfacePilot.ascend(ship, body);
  const u = fly(a, 4 * 3600, ground);
  const R = body.def.radius, el = ship.el;
  console.log(`${tag} ascent:`, JSON.stringify({ hours: (u.time / 3600).toFixed(2), dv: u.dv.toFixed(0), periKm: ((periapsis(el) - R) / 1e3).toFixed(1), apoKm: ((apoapsis(el) - R) / 1e3).toFixed(1), phases: u.phases.join(',') }));
  expect(a.failed).toBe('');
  expect(a.done).toBe(true);
  expect(ship.free).toBe(false);
  expect(periapsis(el) - R).toBeGreaterThan(terrainOf(body.def).max + 5000);
  expect(periapsis(el) - R).toBeGreaterThan(minSafeOrbitHeight(body, terrainOf(body.def)) - 2000);
  return { descent: d, ascent: u };
}

describe('the landing autopilot on generated worlds, flying the real Ship', () => {
  it('a 0.36 g airless planet of another star: down on a generated base\'s pad and back to orbit', () => {
    const def = world('heavy', 3.6e6, 3.5, 'airless');
    const sys = new System([STAR, def]);
    const t = 2.0e7;
    sys.update(t);
    const body = sys.get(def.id);
    const site = siteOn(def, { kind: 'mine', size: 2, n: 1 })!;
    registerSites([site]);
    expect(siteById(site.id)).toBe(site);
    const ground = generatedGround(def)!;
    expect(ground).not.toBeNull();
    expect(autopilotRefusal(body, 9.81)).toBeNull();
    const opt = descentFor(body, site.groundRadius, 9.81);
    const ship = packetOver(body, site.lat, site.lon, opt.orbit, 2.2, t, ground);
    downAndUp(ship, body, site, ground, '0.36 g world');
  }, 240000);

  it('Ceres (0.03 g, a 9 h day): a plane change to pass over Keelson Quay 1.25 deg south, then down and back up', () => {
    const sys = new System(SOL);
    const t = 4.0e8;
    sys.update(t);
    const sites = systemSites({ defs: SOL });
    registerSites(sites);
    const body = sys.get('ceres');
    const site = sitesOn('ceres')[0] as GeneratedSite;
    expect(Math.abs(site.lat)).toBeGreaterThan(0.05); // off the equator: the case for the new plane change
    const ground = generatedGround(body.def)!;
    // An equatorial orbit: it misses the site by 10 km.
    const ship = packetOver(body, 0, site.lon, descentFor(body, site.groundRadius, 9.81).orbit, 2.0, t, ground);
    const pad = choosePad(site, ship, body)!;
    const p = SurfacePilot.land(ship, body, { kind: 'pad', site: site.id, pad: pad.id });
    expect(p.phase).toBe('align');
    const d = fly(p, 16 * 3600, ground);
    console.log('Ceres descent:', JSON.stringify({ kind: ship.touchdown?.kind, reason: ship.touchdown?.reason, down: ship.touchdown?.down.toFixed(2), side: ship.touchdown?.side.toFixed(2), hours: (d.time / 3600).toFixed(2), dv: d.dv.toFixed(0), phases: d.phases.join(',') }));
    expect(d.phases[0]).toBe('align');
    expect(ship.touchdown?.kind).toBe('pad');
    expect(ship.touchdown?.pad?.id).toBe(pad.id);
    expect(d.lowest).toBeGreaterThan(-0.5);
    // Back up.
    const a = SurfacePilot.ascend(ship, body);
    fly(a, 6 * 3600, ground);
    expect(a.done && !a.failed).toBe(true);
    expect(periapsis(ship.el) - body.def.radius).toBeGreaterThan(terrainOf(body.def).max + 5000);
  }, 240000);

  it('Mars: Fairlead Strand on the measured ground, from an equatorial orbit above the air, its thin air flown', () => {
    const sys = new System(SOL);
    const t = 4.2e8;
    sys.update(t);
    registerSites(systemSites({ defs: SOL }));
    const body = sys.get('mars');
    expect(landability(body.def).thinAir).toBe(true);
    const site = sitesOn('mars')[0] as GeneratedSite;
    const ground = heightMapGround(body.def, installedHeightMap('mars')); // MOLA's Mars, as main.ts builds it
    const opt = descentFor(body, site.groundRadius, 9.81);
    // Waiting above the air, coasting no lower than her bare tail can take, braking high (aero.ts, landings.ts airLimits).
    expect(opt.orbit).toBeGreaterThan(airOf(body.def)!.top);
    expect(opt.periapsis).toBeGreaterThan(50e3);
    const ship = packetOver(body, site.lat, site.lon, opt.orbit, 2.4, t, ground);
    downAndUp(ship, body, site, ground, 'Mars');
    expect(ship.hull).toBeGreaterThan(0.99);
    expect(ship.legsLost).toBe(false);
  }, 240000);

  it('"land here" on generated ground: down on open ground, judged by the ground\'s slope', () => {
    const def = world('here', 1.2e6, 0.7, 'ice', 40);
    const sys = new System([STAR, def]);
    const t = 3.0e7;
    sys.update(t);
    const body = sys.get(def.id);
    const ground = generatedGround(def)!;
    const ship = packetOver(body, 0, 30, descentFor(body, def.radius, 9.81).orbit, 1.0, t, ground);
    const target = landHereTarget(ship, body);
    const p = SurfacePilot.land(ship, body, target);
    fly(p, 8 * 3600, ground);
    console.log('land here:', JSON.stringify({ kind: ship.touchdown?.kind, reason: ship.touchdown?.reason }));
    expect(ship.crashed).toBe(false);
    expect(['ground', 'hard']).toContain(ship.touchdown?.kind);
  }, 240000);
});

describe('who the autopilot will fly, and where', () => {
  const sys = new System(SOL);
  sys.update(4e8);
  it('refuses atmospheres, giants and gravity past half the thrust; offers the rest, lumpy rocks included', () => {
    expect(autopilotRefusal(sys.get('venus'), 9.81)).toMatch(/atmosphere/);
    expect(autopilotRefusal(sys.get('titan'), 9.81)).toMatch(/atmosphere/);
    expect(autopilotRefusal(sys.get('jupiter'), 9.81)).toMatch(/No landing/);
    expect(autopilotRefusal(sys.get('phobos'), 9.81)).toBeNull(); // a small rock: hovered down to (rockpilot.ts)
    // A tiny rock never pulls too much: with no thrust the refusal says so, not "too much gravity" (seen at Apophis, 2026-12-13).
    for (const a of [0, NaN]) {
      const m = autopilotRefusal(sys.get('phobos'), a)!;
      expect(m).toMatch(/no thrust/);
      expect(m).not.toMatch(/too much/);
    }
    expect(autopilotRefusal(sys.get('mercury'), 7)).toMatch(/0\.38 g, more than half her thrust \(0\.71 g\)/);
    for (const id of ['moon', 'mars', 'ceres', 'callisto', 'mercury', 'pluto']) expect(autopilotRefusal(sys.get(id), 9.81), id).toBeNull();
    // Mercury at 0.38 g: by hand only for a ship whose drive is weaker than 0.76 g.
    expect(autopilotRefusal(sys.get('mercury'), 7)).toMatch(/by hand/);
    // The landing pilot itself says so.
    const merc = sys.get('mercury');
    const ship = new Ship(merc, { a: merc.def.radius + 60e3, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 4e8 }, 4e8);
    ship.accel = 7;
    ship.groundOf = (b) => generatedGround(b.def);
    expect(() => SurfacePilot.land(ship, merc, { kind: 'point', lat: 0, lon: 0 })).toThrow(/by hand/);
    expect(() => SurfacePilot.ascend(ship, merc)).toThrow(/by hand/);
    const venus = sys.get('venus');
    const v = new Ship(venus, { a: venus.def.radius + 200e3, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 4e8 }, 4e8);
    expect(() => SurfacePilot.land(v, venus, { kind: 'point', lat: 0, lon: 0 })).toThrow(/atmosphere/);
  });

  it('gives ground only where a ship can land; the Moon\'s comes from its height map instead', () => {
    expect(generatedGround(sys.get('venus').def)).toBeNull(); // the old mean-radius rule
    expect(generatedGround(sys.get('jupiter').def)).toBeNull();
    expect(generatedGround(sys.get('moon').def)).toBeNull(); // main.ts: terrainGround
    expect(generatedGround(sys.get('ceres').def)).not.toBeNull();
    expect(terrainOf(sys.get('moon').def).max).toBeCloseTo(10448, 0);
    // The Moon's descent figures are the ones it was tuned with.
    const moon = sys.get('moon');
    expect(descentFor(moon, moon.def.radius - 680, 9.81)).toEqual({ orbit: 50e3, periapsis: 15000, share: 0.6 });
    expect(knownSites()[0].id).toBe('midbay');
  });

  it('judges touchdown on generated ground by its nature, the Moon as before', () => {
    registerSites(systemSites({ defs: SOL }));
    const ceres = sys.get('ceres');
    const site = sitesOn('ceres')[0];
    const pad = site.pads[0];
    const p = { lat: site.lat + (pad.north / site.groundRadius) * 180 / Math.PI, lon: site.lon + (pad.east / site.groundRadius) * 180 / Math.PI };
    const gentle = { down: 1, side: 0.2, tilt: 0.01, rate: 0, ...p };
    expect(judgeLanding(gentle, ceres).kind).toBe('pad');
    expect(judgeLanding({ ...gentle, down: 7 }, ceres).kind).toBe('crash');
    const moon = sys.get('moon');
    expect(judgeLanding({ ...gentle, lat: 30, lon: 30 }, moon).kind).toBe('ground');
  });
});

describe('a ship standing on generated ground, through a save', () => {
  it('comes back standing where she was, on the ground made afresh, in a generated system', () => {
    // The nearest star with a generated base.
    const star = cat.stars.filter((s) => s.pc !== null).sort((a, b) => a.pc! - b.pc!).find((s) => systemSites({ defs: buildStarSystem(cat, s), star: { index: s.index, pc: s.pc } }).length > 0)!;
    const make = () => {
      const sys = new System(SOL);
      sys.add(buildStarSystem(cat, star));
      sys.update(5e8);
      return sys;
    };
    const sys = make();
    const defs = buildStarSystem(cat, star);
    const sites = systemSites({ defs, star: { index: star.index, pc: star.pc } });
    registerSites(sites);
    const site = sites[0];
    const body = sys.get(site.body);
    const ground = generatedGround(body.def)!;
    const ship = new Ship(body, { a: body.def.radius + 80e3, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 5e8 }, 5e8);
    ship.groundOf = (b) => generatedGround(b.def);
    // Stand her on pad 1 as a touchdown would.
    const pad = site.pads[0];
    const lat = site.lat + (pad.north / site.groundRadius) * 180 / Math.PI, lon = site.lon + (pad.east / site.groundRadius) * 180 / Math.PI;
    ship.gear = true;
    ship.land({ body: body.def.id, lat, lon, groundRadius: ground(lat, lon), height: PACKET_GEAR.foot, q: qFromAxes(vec3(0, 0, 1), vec3(1, 0, 0), vec3(0, 1, 0)) });
    const s = takeSnapshot({
      t: ship.t, clockLag: 0, systems: [star.index], ship: ship.snapshot(), carriers: placesOf(sys.bodies.filter((b) => b.def.design === 'truss' || b.def.design === 'needle')),
      berths: [], cross: null, auto: null, docking: null, visitors: [], moved: [], fleet: fleetOfOne(), view: { focus: null, dist: 190, yaw: 0, pitch: 0, orbits: true },
    }, new SectionRegistry(), 1);
    const back = decode(encode(s));
    const sys2 = make();
    const find = (id: string) => { try { return sys2.get(id); } catch { return undefined; } };
    const get = resolveSnapshot(back, { ensureStar: () => undefined, find });
    const copy = new Ship(sys2.get('sun'), { a: 1e11, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
    applyCore(back, sys2, copy, get);
    copy.groundOf = (b) => generatedGround(b.def);
    copy.resettle(copy.ground!);
    expect(copy.landed).not.toBeNull();
    expect(copy.landed!.groundRadius).toBe(ground(lat, lon));
    expect(Math.hypot(copy.r.x - ship.r.x, copy.r.y - ship.r.y, copy.r.z - ship.r.z)).toBeLessThan(1e-6);
    expect(padAt(copy.landed!.lat, copy.landed!.lon, body.def.id, PACKET_GEAR.span, sitesOn(body.def.id))?.site.id).toBe(site.id);
    // She stays standing a day on: carried by the body, not falling through it.
    copy.advance(copy.t + 86400);
    expect(copy.landed).not.toBeNull();
    expect(copy.crashed).toBe(false);
  });
});
