// Deep, slow air (entry.ts DEEP): the Lighter from Titan's parking orbit to
// Marline Hard and back up on her own tanks, the same flight at several time
// warps, a generated low-gravity world with thick air, the Packet on her
// drive, and the refusals the physics gives (entryCheck, the climb's need).
import { describe, expect, it } from 'vitest';
import { elementsFromState, periapsis, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { Ship } from './ship';
import { SOL, type BodyDef } from './sol';
import { System, type Body } from './system';
import { SHIP_CLASSES, applyClassLoad, fitClass, type ShipClass } from './shipclass';
import { SurfacePilot, autopilotRefusal, choosePad } from './surfacepilot';
import { HEIGHT_MAP_BODIES, airLimits, generatedGround, heightMapGround, registerSites, sitesOn } from './landings';
import { installedHeightMap, installedUnitMap } from './testmaps';
import { UNIT_MAP_BODIES } from './liquid';
import { airSeverity, systemSites } from './worldground';
import { DEEP, captureHeight, deepAir, deepClimbNeed, entryCheck, trimAlpha } from './entry';
import { AIR_RULES, airOf, density } from './aero';
import { bodyFrame, pointFrame, rangeBearing } from './surface';

const T0 = 4.2e8;
/** The flight's figures, for the report (written straight out: vitest keeps console output of passing tests to itself). */
const report = (line: string) => (globalThis as { process?: { stdout?: { write(s: string): void } } }).process?.stdout?.write(`${line}\n`);
const D = Math.PI / 180;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/** A ship of class `cls` on a round orbit `height` up over (lat, lon) shifted `ahead` rad along it, nose prograde. */
function shipOver(body: Body, lat: number, lon: number, height: number, ahead: number, t: number, cls: ShipClass = SHIP_CLASSES.lighter): Ship {
  const up = pointFrame(body, lat, lon, 0, t).up, z = bodyFrame(body, t).z;
  const e = cross(z, up), em = len(e);
  e.x /= em; e.y /= em; e.z /= em;
  const ro = body.def.radius + height, vc = Math.sqrt(body.def.mu / ro);
  const c = Math.cos(ahead), s = Math.sin(ahead);
  const r = vec3((up.x * c + e.x * s) * ro, (up.y * c + e.y * s) * ro, (up.z * c + e.z * s) * ro);
  const v = vec3((-up.x * s + e.x * c) * vc, (-up.y * s + e.y * c) * vc, (-up.z * s + e.z * c) * vc);
  const ship = new Ship(body, elementsFromState(r, v, body.def.mu, t), t);
  fitClass(ship, cls);
  const n = vec3(v.x / vc, v.y / vc, v.z / vc), ru = vec3(r.x / ro, r.y / ro, r.z / ro), side = cross(ru, n);
  ship.q = qFromAxes(n, side, cross(n, side));
  // A height-map body (Titan) on its measured ground and seas, as main.ts builds it; others their generated ground.
  const ground = HEIGHT_MAP_BODIES.has(body.def.id)
    ? heightMapGround(body.def, installedHeightMap(body.def.id), UNIT_MAP_BODIES.has(body.def.id) ? installedUnitMap(body.def.id) : undefined)
    : generatedGround(body.def);
  ship.groundOf = (b) => (b === body ? ground : null);
  return ship;
}

/** Fly a pilot in frames of `frame` s (the time warp: one frame's worth of sim time each call), checking for NaN. */
function fly(ship: Ship, pilot: SurfacePilot, tMax: number, frame = 1) {
  const t0 = ship.t;
  let finite = true;
  while (!pilot.done && ship.t - t0 < tMax) {
    pilot.flyTo(ship.t + frame);
    if (!Number.isFinite(ship.r.x + ship.r.y + ship.r.z + ship.v.x + ship.v.y + ship.v.z + ship.dvLeft)) { finite = false; break; }
  }
  return { finite, duration: ship.t - t0 };
}

function sol() {
  const sys = new System(SOL);
  sys.update(T0);
  registerSites(systemSites({ defs: SOL }));
  return sys;
}

/** From Titan's parking orbit (the site a radian ahead) to Marline Hard's first free pad. */
function landOnTitan(frame = 1, cls: ShipClass = SHIP_CLASSES.lighter, tonnes = 0, which = 0) {
  const sys = sol();
  const titan = sys.get('titan');
  const site = sitesOn('titan')[which];
  const ship = shipOver(titan, site.lat, site.lon, airLimits(titan.def)!.orbit + 20e3, -1.0, T0, cls);
  if (cls === SHIP_CLASSES.lighter) applyClassLoad(ship, cls, tonnes);
  const pad = choosePad(site, ship, titan)!;
  const dv0 = ship.dvLeft;
  const pilot = SurfacePilot.land(ship, titan, { kind: 'pad', site: site.id, pad: pad.id });
  const f = fly(ship, pilot, 12 * 3600, frame);
  const L = ship.landed;
  const off = L ? rangeBearing(L.lat, L.lon, pilot.aim!.lat, pilot.aim!.lon, titan.def.radius).range : Infinity;
  return { ship, titan, site, pilot, f, off, dvUsed: dv0 - ship.dvLeft };
}

describe('the Lighter through Titan\'s deep, slow air', () => {
  it('rates Titan deep air; the capture height and the deorbit sit where the air takes her', () => {
    const titan = sol().get('titan');
    expect(airSeverity(titan.def)).toBe('mild');
    expect(deepAir(titan)).toBe(true);
    expect(deepAir(sol().get('earth'))).toBe(false);
    const ship = shipOver(titan, 0, 0, airLimits(titan.def)!.orbit + 20e3, 0, T0);
    const h = captureHeight(ship.airCtx());
    expect(h / 1e3).toBeGreaterThan(100);
    expect(h / 1e3).toBeLessThan(300);
    expect(autopilotRefusal(titan, SHIP_CLASSES.lighter.accel, 'thick')).toBeNull();
  });

  const runs = [1, 16, 100].map((frame) => ({ frame, r: null as ReturnType<typeof landOnTitan> | null }));
  for (const run of runs) {
    it(`lands on the pad at Marline Hard from the parking orbit, flown in ${run.frame} s frames`, () => {
      const r = landOnTitan(run.frame);
      run.r = r;
      const { ship, pilot, f, off, dvUsed } = r;
      const td = ship.touchdown!;
      report(`Titan entry (${run.frame} s frames): ${off.toFixed(2)} m off the pad, ${(f.duration / 3600).toFixed(2)} h from the parking orbit, peak ${ship.airPeak.g.toFixed(2)} g, ` +
        `${(ship.airPeak.heat / 1e3).toFixed(1)} kW/m², touchdown ${td?.down.toFixed(2)} m/s down, ${td?.side.toFixed(2)} across, ${(td?.tilt / D).toFixed(1)} deg, ${dvUsed.toFixed(0)} m/s used`);
      expect(f.finite).toBe(true);
      expect(pilot.failed).toBe('');
      expect(ship.crashed).toBe(false);
      expect(td.kind).toBe('pad');
      expect(off).toBeLessThan(50);
      expect(td.down).toBeLessThanOrEqual(2);
      expect(td.side).toBeLessThanOrEqual(1);
      expect(td.tilt).toBeLessThanOrEqual(5 * D);
      expect(ship.airPeak.g).toBeLessThan(1.5);
      expect(ship.airPeak.heat).toBeLessThan(20e3);
      expect(ship.hull).toBe(1);
      expect(dvUsed).toBeLessThan(600);
    }, 120000);
  }

  it('comes down the same whatever the time warp', () => {
    const done = runs.map((x) => x.r).filter((x) => !!x);
    expect(done.length).toBe(runs.length);
    const a = done[0]!;
    for (const b of done.slice(1)) {
      expect(Math.abs(b!.off - a.off)).toBeLessThan(5);
      expect(Math.abs(b!.dvUsed - a.dvUsed)).toBeLessThan(10);
      expect(Math.abs(b!.f.duration - a.f.duration)).toBeLessThan(30);
    }
  });

  it('climbs back to the parking orbit on what is left in her tanks', () => {
    const { ship, titan } = landOnTitan(16);
    const dv0 = ship.dvLeft;
    const need = deepClimbNeed(titan, ship.aero.noseSub / (2 * ship.airMass), titan.def.radius + airLimits(titan.def)!.orbit);
    const pilot = SurfacePilot.ascend(ship, titan);
    const f = fly(ship, pilot, 6 * 3600, 4);
    const used = dv0 - ship.dvLeft;
    report(`Titan climb: ${used.toFixed(0)} m/s used of ${dv0.toFixed(0)} (estimated need ${need.toFixed(0)}), ${ship.dvLeft.toFixed(0)} m/s left; ` +
      `peak ${ship.airPeak.g.toFixed(2)} g, ${(ship.airPeak.q / 1e3).toFixed(1)} kPa, ${(ship.airPeak.heat / 1e3).toFixed(1)} kW/m²; ${(f.duration / 60).toFixed(0)} min`);
    expect(f.finite).toBe(true);
    expect(pilot.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(ship.hull).toBe(1);
    expect(periapsis(ship.el) - titan.def.radius).toBeGreaterThan(airOf(titan.def)!.top);
    expect(need).toBeGreaterThan(used);
    expect(need).toBeLessThan(1.4 * used);
    expect(ship.dvLeft).toBeGreaterThan(1000);
  }, 120000);

  it('refuses the climb before lift-off when her tanks cannot reach the orbit, saying why', () => {
    const { ship, titan } = landOnTitan(16);
    ship.dvSpent = ship.dvCapacity - 3000;
    expect(() => SurfacePilot.ascend(ship, titan)).toThrow(/Not enough propellant to reach orbit.*deep air/);
    expect(ship.landed).toBeTruthy();
  }, 120000);

  it('the Packet comes down at Foreshore Staithe by Ligeia Mare (74 N) from an orbit that passes over it, and climbs back out', () => {
    const { ship, titan, site, off, pilot } = landOnTitan(16, SHIP_CLASSES.packet, 0, 1);
    report(`Packet at ${site.name}: ${off.toFixed(1)} m off the pad, ${pilot.failed || 'ok'}`);
    expect(site.name).toBe('Foreshore Staithe');
    expect(pilot.failed).toBe('');
    expect(ship.touchdown?.kind).toBe('pad');
    expect(off).toBeLessThan(50);
    expect(ship.hull).toBe(1);
    const up = SurfacePilot.ascend(ship, titan);
    const f = fly(ship, up, 6 * 3600, 4);
    expect(f.finite).toBe(true);
    expect(up.failed).toBe('');
    expect(periapsis(ship.el) - titan.def.radius).toBeGreaterThan(airOf(titan.def)!.top);
  }, 120000);

  it('the Packet comes down on her drive and climbs back out through the air, unhurt', () => {
    const { ship, titan, off, pilot } = landOnTitan(16, SHIP_CLASSES.packet);
    expect(pilot.failed).toBe('');
    expect(ship.touchdown?.kind).toBe('pad');
    expect(off).toBeLessThan(50);
    expect(ship.hull).toBe(1);
    const up = SurfacePilot.ascend(ship, titan);
    const f = fly(ship, up, 6 * 3600, 4);
    report(`Packet at Titan: ${off.toFixed(1)} m off the pad; climb peak ${(ship.airPeak.heat / 1e3).toFixed(1)} kW/m², ${(ship.airPeak.q / 1e3).toFixed(1)} kPa`);
    expect(f.finite).toBe(true);
    expect(up.failed).toBe('');
    expect(ship.hull).toBe(1);
    expect(periapsis(ship.el) - titan.def.radius).toBeGreaterThan(airOf(titan.def)!.top);
  }, 120000);
});

describe('a generated low-gravity world with thick air', () => {
  /** A temperate world the size of Mars's big sister and the weight of a big icy moon: thick air, orbital speed about 2 km/s. */
  function deepWorld(): BodyDef {
    const titan = SOL.find((d) => d.id === 'titan')!;
    for (let i = 0; i < 200; i++) {
      const def: BodyDef = { ...titan, id: `deepworld-${i}`, name: `Deepworld ${i}`, kind: 'planet', mu: 1.6e13, radius: 3.6e6, surface: { kind: 'rocky planet', temp: 260 } };
      if (airSeverity(def) === 'mild') return def;
    }
    throw new Error('no deep-air world rolled');
  }

  it('lands where asked from its parking orbit', () => {
    const def = deepWorld();
    const sys = new System([...SOL, def]);
    sys.update(T0);
    const body = sys.get(def.id);
    const air = airOf(def)!;
    expect(deepAir(body)).toBe(true);
    const lat = 0, lon = 40;
    const ship = shipOver(body, lat, lon, airLimits(def)!.orbit + 20e3, -1.2, T0);
    const dv0 = ship.dvLeft;
    const pilot = SurfacePilot.land(ship, body, { kind: 'point', lat, lon });
    const f = fly(ship, pilot, 48 * 3600, 16);
    const L = ship.landed;
    const off = L ? rangeBearing(L.lat, L.lon, pilot.aim!.lat, pilot.aim!.lon, def.radius).range : Infinity;
    const g = def.mu / def.radius ** 2;
    report(`${def.name} (${density(air, 0).toFixed(2)} kg/m³ at the ground, g ${g.toFixed(2)}, air top ${(air.top / 1e3).toFixed(0)} km): ` +
      `${off.toFixed(1)} m off, ${(f.duration / 3600).toFixed(2)} h, peak ${ship.airPeak.g.toFixed(2)} g, ${(ship.airPeak.heat / 1e3).toFixed(1)} kW/m², ${(dv0 - ship.dvLeft).toFixed(0)} m/s used`);
    expect(f.finite).toBe(true);
    expect(pilot.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(ship.landed).toBeTruthy();
    expect(off).toBeLessThan(100);
    expect(ship.touchdown!.down).toBeLessThanOrEqual(2);
    expect(ship.hull).toBe(1);
  }, 120000);
});

describe('refusals from the physics', () => {
  it('refuses an Earth entry with her ablative shield worn through, saying why', () => {
    const sys = sol();
    const earth = sys.get('earth');
    const site = sitesOn('earth')[0];
    const ship = shipOver(earth, site.lat, site.lon, 400e3, -1.0, T0);
    ship.skin.abl = 0;
    const check = entryCheck(earth, ship.airCtx(), trimAlpha(0.3), ship.skin, { t: ship.t, r: ship.r, v: ship.v }, ship.accelNow);
    report(`Earth, shield worn through: ${check.refusal}`);
    expect(check.refusal).toMatch(/would not survive|would hurt her/);
    expect(() => SurfacePilot.land(ship, earth, { kind: 'pad', site: site.id, pad: choosePad(site, ship, earth)!.id })).toThrow(/would not survive|would hurt her/);
  });

  it('passes the Lighter at Earth and Titan with a whole shield (the check flies what the guidance flies)', () => {
    const sys = sol();
    for (const id of ['earth', 'titan']) {
      const body = sys.get(id);
      const ship = shipOver(body, 0, 0, Math.max(400e3, airLimits(body.def)!.orbit + 20e3), 0, T0);
      const c = entryCheck(body, ship.airCtx(), trimAlpha(0.3), ship.skin, { t: ship.t, r: ship.r, v: ship.v }, ship.accelNow);
      report(`${id}: ${c.end}, ${(c.duration / 60).toFixed(0)} min, ${c.peakG.toFixed(2)} g, ${(c.peakHeat / 1e3).toFixed(1)} kW/m², ${c.ground.toFixed(0)} m/s at the ground`);
      expect(c.refusal).toBeNull();
      expect(c.peakG).toBeLessThan(AIR_RULES.gAxial);
    }
  });

  it('refuses a fast, heavy world whose entry is too hard for her, saying why', () => {
    // A big temperate super-Earth (orbital speed 12 km/s): thick air, ground cool enough to stand on.
    const titan = SOL.find((d) => d.id === 'titan')!;
    let def: BodyDef | null = null;
    for (let i = 0; i < 200 && !def; i++) {
      const d: BodyDef = { ...titan, id: `heavyworld-${i}`, name: `Heavyworld ${i}`, kind: 'planet', mu: 2.0e15, radius: 1.4e7, surface: { kind: 'super-Earth', temp: 280 } };
      if (airSeverity(d) === 'thick') def = d;
    }
    const sys = new System([...SOL, def!]);
    sys.update(T0);
    const body = sys.get(def!.id);
    const ship = shipOver(body, 0, 0, airLimits(def!)!.orbit + 20e3, 0, T0);
    const c = entryCheck(body, ship.airCtx(), trimAlpha(0.3), ship.skin, { t: ship.t, r: ship.r, v: ship.v }, ship.accelNow);
    report(`${def!.name}: ${c.refusal}`);
    expect(c.refusal).toMatch(/not survive|hurt her|g, more than/);
  });

  it('keeps the static refusals: no air rating, no ground', () => {
    const sys = sol();
    expect(autopilotRefusal(sys.get('titan'), 9.81 * 3, 'thin')).toMatch(/thick atmosphere/);
    expect(autopilotRefusal(sys.get('venus'), 9.81 * 3, 'thick')).toMatch(/too hot/);
    expect(DEEP.capture).toBeGreaterThan(0);
  });
});
