// The lighter (sim/shipclass.ts LIGHTER): the air lander's figures, buying and
// hiring her, the cradle refusing her, and the landing autopilot taking her
// down to the Moon and Mars on her legs and back up to orbit. Thick air stays
// refused until entry is modelled.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { elementsFromState, periapsis, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import { createEconomy, type Economy } from './trade';
import { Fleet } from './fleet';
import { LIGHTER, LIGHTER_AERO, LIGHTER_DRIVE, SHIP_CLASSES, applyClassLoad, classFigures, lighterDrive, propellantOf, type ShipClass } from './shipclass';
import { PACKET_TANK, fuelQuote } from './trade';
import { shipFuel } from './loading';
import { fmtSpeed } from '../ui/format';
import { SurfacePilot, autopilotRefusal, choosePad } from './surfacepilot';
import { generatedGround, registerSites, sitesOn, descentFor, terrainOf } from './landings';
import { systemSites, type GeneratedSite } from './worldground';
import { MIDBAY, TOUCHDOWN, bodyFrame, levelledFor, pointFrame, terrainGround, type HeightMap } from './surface';

const T0 = 8.1e8;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const L = SHIP_CLASSES.lighter;

describe('the lighter\'s figures', () => {
  const sys = new System(SOL);
  const earth = sys.get('earth').def, gEarth = earth.mu / earth.radius ** 2;
  /** The class as it would be in a drive mode. */
  const inMode = (mode: 'torch' | 'reaction'): ShipClass => ({ ...L, ...lighterDrive(mode) });

  it('lifts off Earth fully fuelled and laden at over 1.3 times her weight, in either drive mode', () => {
    for (const mode of ['torch', 'reaction'] as const) {
      const c = inMode(mode), fig = classFigures(c, c.holdTonnes);
      expect(fig.accel / gEarth).toBeGreaterThan(1.3);
      // The same engines whatever the mode: 3.8 MN.
      expect(fig.push).toBeCloseTo(LIGHTER.thrust, 0);
    }
    expect(classFigures(inMode('reaction'), 20).mass).toBeCloseTo(256e3, -2);
    expect(classFigures(inMode('reaction'), 20).accel / gEarth).toBeCloseTo(1.5, 1);
  });

  it('in the reaction-mass mode her tanks take her from orbit to Earth\'s ground and back, laden', () => {
    const c = inMode('reaction');
    expect(propellantOf(c)).toBeCloseTo(160, 6);
    expect(c.tank.exhaustVelocity).toBe(1e4);
    // Down (0.3 km/s after the air) and up (9.4 km/s with losses), laden; a little to spare.
    expect(classFigures(c, 20).dvCapacity).toBeGreaterThan(9700);
    expect(classFigures(c, 20).dvCapacity).toBeLessThan(10500);
  });

  it('flies on the reaction-mass drive, and her table carries what the aerodynamics will need', () => {
    expect(LIGHTER_DRIVE).toBe('reaction');
    expect(L.tank.exhaustVelocity).toBe(1e4);
    expect(L.fixedThrust).toBe(true);
    expect(propellantOf(L)).toBeCloseTo(160, 6); // the same tanks in either mode
    expect(L.dryTonnes).toBe(76);
    expect(L.holdTonnes).toBe(20);
    expect(L.legs).toEqual({ foot: 15.5, span: 11.5 });
    expect(L.noseTip).toBe(28);
    expect(L.port.pos.x).toBe(28);
    expect(L.fits).toEqual({ gear: false, grapple: false });
    expect(L.aero).toBe(LIGHTER_AERO);
    // Base first: a 40 m cone on a 16 m shield, the face 201 m^2, a shallow dish.
    const E = L.entry!;
    expect(LIGHTER_AERO.length).toBe(40);
    expect(LIGHTER_AERO.diameter).toBe(16);
    expect(E.endOn).toBeCloseTo(201, 0);
    expect(E.shieldNormal).toEqual({ x: -1, y: 0, z: 0 });
    expect(E.noseRadius).toBeCloseTo(19.2, 6);
    expect(E.shieldArea).toBeGreaterThan(700);
    expect(E.flaps).toBe(4);
    expect(E.flapArea).toBeCloseTo(6.72, 6);
    expect(E.liftToDrag).toBe(0.3);
    // In aero.ts's terms she enters tail first, on an ablative face, far draggier that way than nose first.
    expect(LIGHTER_AERO.built).toEqual({ tail: 'ablator' });
    expect(LIGHTER_AERO.tail).toBeGreaterThan(5 * LIGHTER_AERO.nose);
    expect(LIGHTER_AERO.rn.tail).toBe(E.noseRadius);
    // Coming down light (dry, laden, 10 t of hydrogen left), a blunt capsule's ballistic coefficient.
    const beta = ((L.dryTonnes + 20 + 10) * 1000) / LIGHTER_AERO.tail;
    expect(beta).toBeGreaterThan(300);
    expect(beta).toBeLessThan(450);
    // Her hydrogen fits inside her at 71 kg/m^3 with room for the cabin and the engine bay.
    expect((propellantOf(L) * 1000) / 71).toBeLessThan(2780);
    // Dearer than a pinnace, far cheaper than a hoy; hired by the day.
    expect(L.price).toBeGreaterThan(SHIP_CLASSES.lander.price);
    expect(L.price).toBeLessThan(SHIP_CLASSES.hoy.price);
    expect(L.hirePerDay).toBe(400);
  });
});

/** Sol, an economy, and a Packet docked at High Dock, flown. */
function atHighDock(credits = 1e6) {
  const sys = new System(SOL);
  sys.update(T0);
  const econ: { e: Economy } = { e: createEconomy({ credits }) };
  const earth = sys.get('earth'), highdock = sys.get('highdock');
  const ship = new Ship(earth, { a: 6.771e6, e: 0.0005, i: 0.3, lan: 0.2, argp: 0, M0: 0, epoch: T0 }, T0);
  const fleet = new Fleet(ship, () => econ.e.account, (id) => sys.get(id));
  Fleet.dockAt(ship, highdock, fleet.freePort(highdock)!);
  return { sys, econ, ship, fleet, highdock };
}

describe('the lighter at the yards', () => {
  it('is bought to a free port, never onto the Packet\'s cradle, and flown from there', () => {
    const f = atHighDock();
    const q = f.fleet.buy('lighter', f.highdock, T0, true);
    expect(q.ok).toBe(true);
    expect(f.econ.e.account.credits).toBe(1e6 - L.price);
    const lt = f.fleet.ships[q.index!];
    expect(lt.name).toBe('Lighter 1');
    expect(lt.carriedBy).toBeNull();
    expect(lt.ship.docked?.station).toBe(f.highdock);
    expect(f.fleet.carriedMass(f.fleet.current)).toBe(0);
    // The cradle will not take her, with the reason.
    expect(f.fleet.mountRefusal(lt, f.fleet.current)).toMatch(/cradle takes a pinnace/);
    expect(f.fleet.mount(lt, f.fleet.current)).toMatch(/cradle/);
    expect(lt.carriedBy).toBeNull();
    // Fly her: her build and figures.
    expect(f.fleet.switchTo(q.index!)).toBeNull();
    expect(f.ship.legs).toEqual(L.legs);
    expect(f.ship.noseTip).toBe(LIGHTER.port);
    expect(f.ship.accel).toBeCloseTo(L.accel, 12);
    expect(f.econ.e.account.holdCapacity).toBe(20);
    // A flown lighter never meets a cradle.
    f.ship.undock(vec3(0, 0, 0.2));
    expect(f.fleet.cradleApproach(1e9)).toBeNull();
  });

  it('is hired by the day, at a port even with the cradle free, and handed back', () => {
    const f = atHighDock();
    const q = f.fleet.hire(f.highdock, T0, true, true, 'lighter');
    expect(q.ok).toBe(true);
    const lt = f.fleet.ships[q.index!];
    expect(lt.cls).toBe('lighter');
    expect(lt.name).toBe('High Dock lighter');
    expect(lt.carriedBy).toBeNull();
    expect(lt.ship.docked?.station).toBe(f.highdock);
    expect(lt.hire?.rate).toBe(400);
    // A pinnace hired now still goes on the cradle.
    const p = f.fleet.hire(f.highdock, T0, true);
    expect(f.fleet.ships[p.index!].carriedBy).toBe(f.fleet.current.id);
    // Two days and a bit: three days' hire.
    const credits = f.econ.e.account.credits;
    expect(f.fleet.sell(q.index!, f.highdock, T0 + 2.2 * 86400, true).credits).toBe(-1200);
    expect(f.econ.e.account.credits).toBe(credits - 1200);
    // Neither the Packet nor the hoy is for hire.
    expect(f.fleet.hire(f.highdock, T0, true, false, 'hoy').ok).toBe(false);
  });
});

/** A lighter in a circular orbit `height` over a point (lat, lon) of a body, `ahead` rad round from it (negative: short of it), nose prograde. */
function lighterOver(sys: System, body: Body, lat: number, lon: number, height: number, ahead: number, t: number, cls: 'lighter' | 'lander' = 'lighter'): { ship: Ship; fleet: Fleet } {
  const f = bodyFrame(body, t), up = pointFrame(body, lat, lon, 0, t).up;
  const e = cross(f.z, up);
  const em = len(e); e.x /= em; e.y /= em; e.z /= em;
  const ro = body.def.radius + height, vc = Math.sqrt(body.def.mu / ro);
  const c = Math.cos(ahead), s = Math.sin(ahead);
  const r = vec3((up.x * c + e.x * s) * ro, (up.y * c + e.y * s) * ro, (up.z * c + e.z * s) * ro);
  const v = vec3((-up.x * s + e.x * c) * vc, (-up.y * s + e.y * c) * vc, (-up.z * s + e.z * c) * vc);
  const ship = new Ship(body, elementsFromState(r, v, body.def.mu, t), t);
  const econ = createEconomy();
  const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id), cls);
  const n = vec3(v.x / vc, v.y / vc, v.z / vc), ru = vec3(r.x / ro, r.y / ro, r.z / ro);
  const side = cross(ru, n);
  ship.q = qFromAxes(n, side, cross(n, side));
  return { ship, fleet };
}

function fly(ship: Ship, p: SurfacePilot, ground: Parameters<Ship['groundClearance']>[0], tMax: number) {
  const t0 = ship.t;
  while (!p.done && ship.t - t0 < tMax) p.flyTo(ship.t + (ship.groundClearance(ground) < 3000 ? 1 : 60));
}

describe('the lighter, flown by the landing autopilot', () => {
  const moonGround = () => {
    const t = 3.1e8;
    const sys = new System(SOL);
    sys.update(t);
    const moon = sys.get('moon');
    const info = JSON.parse(readFileSync(new URL('../../public/textures/moon_height.json', import.meta.url), 'utf8'));
    const bin = readFileSync(new URL('../../public/textures/moon_height.bin', import.meta.url));
    const map: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
    return { t, sys, moon, ground: terrainGround(map, moon.def.radius, levelledFor('moon')) };
  };

  it('a pinnace with 20 t aboard: down to Midbay on the Moon and back up to orbit on one fill', () => {
    const { t, sys, moon, ground } = moonGround();
    const { ship } = lighterOver(sys, moon, MIDBAY.lat, MIDBAY.lon, 50e3, -2.2, t, 'lander');
    ship.groundOf = (b) => (b === moon ? ground : null);
    const P = SHIP_CLASSES.lander;
    applyClassLoad(ship, P, 20);
    const a0 = ship.accelNow, dv0 = ship.dvLeft;
    expect(dv0).toBeGreaterThan(4500);
    const pad = choosePad(MIDBAY, ship, moon)!;
    const p = SurfacePilot.land(ship, moon, { kind: 'pad', site: 'midbay', pad: pad.id });
    fly(ship, p, ground, 6 * 3600);
    expect(p.failed).toBe('');
    expect(ship.touchdown?.kind).toBe('pad');
    expect(ship.hull).toBe(1);
    // Lighter by the propellant burned: she pushes harder now.
    expect(ship.accelNow).toBeGreaterThan(1.2 * a0);
    const a = SurfacePilot.ascend(ship, moon);
    fly(ship, a, ground, 3 * 3600);
    expect(a.failed).toBe('');
    expect(a.done).toBe(true);
    expect(periapsis(ship.el) - moon.def.radius).toBeGreaterThan(terrainOf(moon.def).max + 5000);
    const used = dv0 - ship.dvLeft;
    expect(used).toBeGreaterThan(3400);
    expect(used).toBeLessThan(4400);
  }, 240000);

  it('down from orbit onto a pad at Midbay on the Moon, and back up', () => {
    const { t, sys, moon, ground } = moonGround();
    const { ship, fleet } = lighterOver(sys, moon, MIDBAY.lat, MIDBAY.lon, 50e3, -2.2, t);
    ship.groundOf = (b) => (b === moon ? ground : null);
    expect(fleet.current.cls).toBe('lighter');
    expect(ship.gear).toBe(false);
    const pad = choosePad(MIDBAY, ship, moon)!;
    const p = SurfacePilot.land(ship, moon, { kind: 'pad', site: 'midbay', pad: pad.id });
    fly(ship, p, ground, 6 * 3600);
    const td = ship.touchdown;
    expect(p.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(td?.kind).toBe('pad');
    expect(td!.down).toBeLessThanOrEqual(TOUCHDOWN.down);
    expect(td!.side).toBeLessThanOrEqual(TOUCHDOWN.side);
    expect(ship.hull).toBe(1);
    // On her own legs (deployed on the way down): her origin LIGHTER.foot over the ground.
    expect(ship.gear).toBe(true);
    expect(ship.landed?.height).toBeCloseTo(LIGHTER.foot, 0);
    const a = SurfacePilot.ascend(ship, moon);
    fly(ship, a, ground, 3 * 3600);
    expect(a.failed).toBe('');
    expect(a.done).toBe(true);
    expect(periapsis(ship.el) - moon.def.radius).toBeGreaterThan(terrainOf(moon.def).max + 5000);
    expect(ship.gear).toBe(false);
    // Down and up on a third of her tanks (about 4 km/s of her 11.7).
    expect(ship.propellant).toBeGreaterThan(0.5);
  }, 240000);

  it('down onto Fairlead Strand\'s pad on Mars and back up', () => {
    const t = 4.2e8;
    const sys = new System(SOL);
    sys.update(t);
    registerSites(systemSites({ defs: SOL }));
    const mars = sys.get('mars');
    const site = sitesOn('mars')[0] as GeneratedSite;
    const ground = generatedGround(mars.def)!;
    const height = descentFor(mars, site.groundRadius, L.accel).orbit;
    const { ship } = lighterOver(sys, mars, site.lat, site.lon, height, -2.4, t);
    ship.groundOf = (b) => (b === mars ? ground : null);
    const pad = choosePad(site, ship, mars)!;
    const p = SurfacePilot.land(ship, mars, { kind: 'pad', site: site.id, pad: pad.id });
    fly(ship, p, ground, 12 * 3600);
    expect(p.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(ship.touchdown?.kind).toBe('pad');
    expect(ship.landed?.height).toBeCloseTo(LIGHTER.foot, 0);
    const a = SurfacePilot.ascend(ship, mars);
    fly(ship, a, ground, 4 * 3600);
    expect(a.done && !a.failed).toBe(true);
    expect(periapsis(ship.el) - mars.def.radius).toBeGreaterThan(terrainOf(mars.def).max + 5000);
  }, 240000);

  it('refuses Earth and Venus until entry guidance exists (atmosphere stage D), saying so', () => {
    const sys = new System(SOL);
    sys.update(T0);
    for (const id of ['earth', 'venus']) {
      const b = sys.get(id);
      expect(autopilotRefusal(b, L.accel)).toMatch(/thick atmosphere.*atmosphere stage D/);
      const { ship } = lighterOver(sys, b, 0, 0, 300e3, -1, T0);
      expect(() => SurfacePilot.land(ship, b, { kind: 'point', lat: 0, lon: 0 })).toThrow(/stage D/);
    }
  });
});

describe('the landers\' reaction-mass drive', () => {
  it('pushes harder as her tanks empty (fixed thrust); the torch ships hold theirs', () => {
    const sys = new System(SOL);
    const { ship } = lighterOver(sys, sys.get('moon'), 0, 0, 50e3, 0, T0, 'lander');
    const P = SHIP_CLASSES.lander;
    expect(ship.accelNow).toBeCloseTo(P.accel, 12);
    ship.dvSpent = ship.dvCapacity; // dry: 82 t down to 45 t
    expect(ship.accelNow).toBeCloseTo(1.5e6 / 45e3, 6);
    const packet = new Ship(sys.get('earth'), { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
    packet.dvSpent = 4e6;
    expect(packet.fixedThrust).toBe(false);
    expect(packet.accelNow).toBe(packet.accel);
  });

  it('buys its reaction mass cheaply at stations and bases; the Packet\'s fuel is priced as before', () => {
    const econ = createEconomy({ credits: 1e6 });
    for (const cls of ['lander', 'lighter'] as const) {
      const c = SHIP_CLASSES[cls];
      const empty = { ...c.tank, dvSpent: c.tank.dvCapacity };
      for (const at of ['highdock', 'midbay']) {
        const q = shipFuel(econ, at, T0, empty, 1, false, { tank: c.tank, dryMass: c.dryTonnes });
        expect(q.ok).toBe(true);
        expect(q.reactionTonnes).toBeCloseTo(propellantOf(c), 6);
        expect(q.caloricTonnes).toBeLessThan(0.001); // grams: the energy of a 10 km/s exhaust is a millionth of the torch's
        // Water prices: tens of credits a tonne.
        expect(q.cost / q.reactionTonnes).toBeGreaterThan(5);
        expect(q.cost / q.reactionTonnes).toBeLessThan(40);
      }
    }
    const pq = fuelQuote(econ, 'highdock', T0, { ...PACKET_TANK, dvSpent: 4e6 });
    expect(pq.reactionTonnes).toBe(0);
    expect(pq.caloricTonnes).toBeCloseTo(pq.propellantTonnes * 0.02, 9);
  });

  it('the HUD reads her delta-v in km/s', () => {
    expect(fmtSpeed(SHIP_CLASSES.lander.tank.dvCapacity)).toBe('6.001 km/s');
  });
});
