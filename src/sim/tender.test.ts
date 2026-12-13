// The tender (docs/jupiter.md J2): two tanks on one engine, the drive modes,
// the torch keep-out round floating stations, saving, and a hover at
// Jupiter's 1.2 bar on hydrogen.
import { describe, expect, it } from 'vitest';
import { elementsFromState, type Vec3 } from './kepler';
import { Ship } from './ship';
import { SOL, SOL_FLOATS } from './sol';
import { System } from './system';
import { SHIP_CLASSES, TENDER, applyClassLoad, classFigures, fitClass, propellantOf, setClassLoaded } from './shipclass';
import { airOf } from './aero';
import { heightOfBar, stillAir } from './giant';
import { qFromAxes } from './quat';
import { floatCentre, nearestStation, torchKeepOut } from './tender';
import { stateAt, vec3 } from './kepler';
import { floatsIn } from './aerostat';

const T0 = 4.2e8;
const C = SHIP_CLASSES.tender;

function at(bar: number, lat = 0, lon = 0) {
  const s = new System(SOL);
  s.update(T0);
  const b = s.get('jupiter');
  const air = airOf(b.def)!;
  const h = heightOfBar(air, bar);
  const { r, v } = stillAir(b, lat, lon, h, T0);
  const ship = new Ship(b, elementsFromState(r, v, b.def.mu, T0), T0);
  fitClass(ship, C);
  ship.refuel();
  return { ship, body: b, air, h, sys: s };
}

/** Her nose (+X, the port) straight up at r: the drive pushes her up. */
function noseUp(ship: Ship): void {
  const r = ship.r, n = Math.hypot(r.x, r.y, r.z), x: Vec3 = { x: r.x / n, y: r.y / n, z: r.z / n };
  const a: Vec3 = Math.abs(x.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const yv = { x: a.y * x.z - a.z * x.y, y: a.z * x.x - a.x * x.z, z: a.x * x.y - a.y * x.x };
  const yn = Math.hypot(yv.x, yv.y, yv.z), y = { x: yv.x / yn, y: yv.y / yn, z: yv.z / yn };
  const z = { x: x.y * y.z - x.z * y.y, y: x.z * y.x - x.x * y.z, z: x.x * y.y - x.y * y.x };
  ship.q = qFromAxes(x, y, z);
}

describe('the tender: one engine, two tanks', () => {
  it('starts in wet mode, full: 940 t, 4.3 g, 2.4 km/s on hydrogen laden, about 200 km/s on the torch', () => {
    const { ship } = at(0.5);
    expect(ship.dual!.mode).toBe('wet');
    applyClassLoad(ship, C, TENDER.payloadTonnes);
    const m = ship.dryKg + ship.loadKg + ship.dual!.idleKg + ship.activeKg;
    expect(m / 1000).toBeCloseTo(940, 0);
    expect(ship.accelNow / 9.81).toBeCloseTo(40e6 / 940e3 / 9.81, 2);
    expect(ship.dvLeft / 1e3).toBeGreaterThan(2.2);
    expect(ship.dvLeft / 1e3).toBeLessThan(2.6);
    expect(ship.setDriveMode('torch')).toBeNull();
    expect(ship.dvLeft / 1e3).toBeGreaterThan(190);
    expect(ship.dvLeft / 1e3).toBeLessThan(230);
    // Both masses kept exactly.
    const t = ship.tanks!;
    expect(t.wet.kg).toBeCloseTo(TENDER.hydrogenTonnes * 1000, 3);
    expect(t.torch.kg).toBeCloseTo(TENDER.waterTonnes * 1000, 3);
    expect(ship.accelNow).toBeCloseTo(40e6 / 940e3, 6);
  });

  it('counts both tanks: the class\'s propellant and thrust, and each mode\'s delta-v left with the other tank as dead mass', () => {
    expect(propellantOf(C)).toBeCloseTo(TENDER.hydrogenTonnes + TENDER.waterTonnes, 9);
    const f = classFigures(C, 0);
    expect(f.push).toBeCloseTo(TENDER.thrust, 3);
    const { ship } = at(0.5);
    expect(f.dvCapacity).toBeCloseTo(ship.dvCapacity, 3);
    const r = ship.dualReserve!;
    expect(r.fill).toBeCloseTo(1, 9);
    expect(r.wet).toBeCloseTo(ship.dvLeft, 3);
    expect(ship.setDriveMode('torch')).toBeNull();
    expect(ship.dualReserve!.torch).toBeCloseTo(ship.dvLeft, 3);
    expect(ship.dualReserve!.wet).toBeCloseTo(r.wet, 3);
  });

  it('no torch within 30 km of a station in orbit either (Jove Roads), generic: any station round her world', () => {
    const s = new System(SOL);
    s.update(T0);
    const jup = s.get('jupiter'), port = s.get('joveroads');
    const r = vec3(), v = vec3();
    stateAt(port.def.elements!, port.orbitMu, T0, r, v);
    const off = (km: number) => vec3(r.x + km * 1e3, r.y, r.z);
    expect(nearestStation(jup, off(10), T0, 30e3)?.body.def.id).toBe('joveroads');
    expect(torchKeepOut([], jup, off(10), T0)).toMatch(/Torch held: 10\.0 km from Jove Roads/);
    expect(torchKeepOut([], jup, off(31), T0)).toBeNull();
  });

  it('switching back and forth after burning keeps both tanks to the gram; refused mid-burn', () => {
    const { ship } = at(0.5);
    ship.dvSpent = 800; // some hydrogen gone
    const h0 = ship.activeKg;
    ship.setDriveMode('torch');
    ship.dvSpent += 5000; // some water gone
    const w0 = ship.activeKg;
    ship.setDriveMode('wet');
    expect(ship.activeKg).toBeCloseTo(h0, 3);
    expect(ship.dual!.idleKg).toBeCloseTo(w0, 3);
    ship.setDriveMode('torch');
    expect(ship.activeKg).toBeCloseTo(w0, 3);
    (ship as unknown as { burn: unknown }).burn = {};
    expect(ship.setDriveMode('wet')).toMatch(/burn/);
  });

  it('a load change keeps the propellant aboard; a save keeps the mode and both tanks', () => {
    const { ship, sys } = at(0.5);
    ship.setDriveMode('torch');
    ship.dvSpent = 20000;
    const w = ship.activeKg, h = ship.dual!.idleKg;
    applyClassLoad(ship, C, 150);
    expect(ship.activeKg).toBeCloseTo(w, 3);
    const snap = JSON.parse(JSON.stringify(ship.snapshot()));
    const back = new Ship(sys.get('jupiter'), ship.el, ship.t);
    back.restore(snap, (id) => sys.get(id));
    fitClass(back, C);
    setClassLoaded(back, C, 150);
    expect(back.dual!.mode).toBe('torch');
    expect(back.activeKg).toBeCloseTo(w, 2);
    expect(back.dual!.idleKg).toBeCloseTo(h, 2);
    // Another class: no second tank.
    fitClass(back, SHIP_CLASSES.packet);
    setClassLoaded(back, SHIP_CLASSES.packet, 0);
    expect(back.dual).toBeNull();
  });

  it('no torch within 30 km of a floating station: the switch is refused, a lit torch held; generic (Leeway Float)', () => {
    const { ship, sys } = at(0.5);
    const venus = sys.get('venus');
    const floats = floatsIn(SOL, SOL_FLOATS);
    const leeway = floats.find((f) => f.def.id === 'leeway')!;
    const c = floatCentre(venus, leeway, T0);
    const n = Math.hypot(c.x, c.y, c.z), up = { x: c.x / n, y: c.y / n, z: c.z / n };
    const near = { x: c.x + up.x * 20e3, y: c.y + up.y * 20e3, z: c.z + up.z * 20e3 };
    const far = { x: c.x + up.x * 40e3, y: c.y + up.y * 40e3, z: c.z + up.z * 40e3 };
    expect(torchKeepOut(floats, venus, near, T0)).toMatch(/Torch held: 20\.0 km from Leeway Float/);
    expect(torchKeepOut(floats, venus, far, T0)).toBeNull();
    expect(torchKeepOut(floats, sys.get('jupiter'), near, T0)).toBeNull();
    // On the ship: the switch refused while the guard says so; a lit torch held (main drive at nothing).
    let inside = true;
    ship.torchGuard = () => (inside ? 'Torch held: near a float' : null);
    expect(ship.setDriveMode('torch')).toMatch(/Torch held/);
    expect(ship.dual!.mode).toBe('wet');
    inside = false;
    expect(ship.setDriveMode('torch')).toBeNull();
    inside = true;
    ship.setFree(true);
    ship.controls.main = 1;
    const kg = ship.activeKg;
    ship.advance(ship.t + 1);
    expect(ship.torchHeld).toMatch(/Torch held/);
    expect(ship.activeKg).toBeCloseTo(kg, 6);
  });
});

describe('the tender in Jupiter\'s air', () => {
  it('hovers at 1.2 bar on hydrogen, nose up: holds her height for a minute on about weight / 10 km/s of hydrogen a second', () => {
    const { ship, body } = at(1.2);
    const R0 = Math.hypot(ship.r.x, ship.r.y, ship.r.z);
    ship.setFree(true);
    ship.controls.hold = true;
    const g = body.def.mu / (R0 * R0);
    const kg0 = ship.activeKg;
    let worst = 0;
    for (let i = 0; i < 600; i++) {
      noseUp(ship);
      const R = Math.hypot(ship.r.x, ship.r.y, ship.r.z);
      // A plain height hold: weight less the air's turning (still air co-rotating), plus a little feedback on height and climb rate.
      const vr = (ship.v.x * ship.r.x + ship.v.y * ship.r.y + ship.v.z * ship.r.z) / R;
      const want = g + 0.02 * (R0 - R) - 0.4 * vr;
      ship.controls.main = Math.max(0, Math.min(1, want / ship.accelNow));
      ship.advance(ship.t + 0.1);
      worst = Math.max(worst, Math.abs(R - R0));
    }
    expect(ship.crashed).toBeFalsy();
    expect(worst).toBeLessThan(300);
    const used = kg0 - ship.activeKg;
    const m = ship.dryKg + ship.dual!.idleKg + ship.activeKg;
    // About m g t / ve (60 s).
    expect(used).toBeGreaterThan(0.7 * (m * g * 60) / 1e4);
    expect(used).toBeLessThan(1.3 * (m * g * 60) / 1e4);
  });
});
