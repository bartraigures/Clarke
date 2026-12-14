// A tender with her hydrogen spent near Jove Roads (2026-12-14, the owner's
// save: hydrogen 0 / 200 t, water 13.5 / 20 t, 2.1 km off the station, in the
// torch keep-out so flying wet). Her thrusters feed from either tank (ship.ts
// THRUSTER_VE), so the docking autopilot brings her in on her water; bone dry
// it refuses, and stops with a reason if she runs dry on the way. Station fuel
// fills both tanks, each priced for its drive (trade.ts dualFuelQuote).
import { describe, expect, it } from 'vitest';
import { stateAt, vec3 } from './kepler';
import { Ship, THRUSTER_VE } from './ship';
import { SOL, SOL_FLOATS } from './sol';
import { System } from './system';
import { Fleet } from './fleet';
import { DockPilot } from './dockpilot';
import { floatsIn } from './aerostat';
import { torchKeepOut } from './tender';
import { createEconomy, dualFuelQuote } from './trade';

const T0 = 4.2e8;
const sys = new System(SOL);
sys.update(T0);
const jup = sys.get('jupiter'), port = sys.get('joveroads');
const floats = floatsIn(SOL, SOL_FLOATS);

/** A tender 2.1 km off Jove Roads, moving with it, flying wet, with these tanks (kg). */
function stranded(hydrogenKg: number, waterKg: number): Ship {
  const ship = new Ship(jup, { ...port.def.elements! }, T0);
  new Fleet(ship, () => createEconomy().account, (x) => sys.get(x), 'tender');
  ship.torchGuard = (r, b) => torchKeepOut(floats, b, r, ship.t);
  expect(ship.setDriveMode('wet')).toBeNull();
  ship.fillTank('torch'); // (full, then set below: fillTank never takes out)
  ship.dual!.idleKg = waterKg;
  ship.retank(hydrogenKg);
  ship.holdStation(port, 0);
  const s = vec3(), sv = vec3();
  stateAt(port.def.elements!, port.orbitMu, T0, s, sv);
  ship.r.x = s.x + 400; ship.r.y = s.y + 2000; ship.r.z = s.z + 500;
  ship.v.x = sv.x; ship.v.y = sv.y; ship.v.z = sv.z;
  ship.setFree(true);
  return ship;
}

describe('a tender with her hydrogen spent at Jove Roads', () => {
  it('docks on her water, through her thrusters, the tanks never below empty', () => {
    const ship = stranded(0, 13500);
    expect(ship.dvLeft).toBe(0);
    expect(ship.thrustRefusal()).toBeNull();
    const pilot = new DockPilot(ship, port);
    let done = false, low = Infinity;
    for (let k = 0; k < 3000 && !done && !ship.crashed; k++) {
      done = pilot.flyTo(ship.t + 1);
      low = Math.min(low, ship.dual!.idleKg, ship.dvCapacity - ship.dvSpent);
    }
    expect(ship.crashed).toBe(false);
    expect(pilot.stuck).toBeNull();
    expect(done).toBe(true);
    expect(ship.docked?.station).toBe(port);
    expect(low).toBeGreaterThanOrEqual(0);
    expect(ship.dvLeft).toBe(0);
    expect(ship.tanks!.wet.kg).toBeCloseTo(0, 6);
    // Some water burned (about 5.2 t: some 33 m/s of thruster work at 3.3 km/s on 534 t), not all of it.
    const used = 13500 - ship.dual!.idleKg;
    expect(used).toBeGreaterThan(0);
    expect(used).toBeLessThan(13500);
    expect(THRUSTER_VE.torch).toBeCloseTo(3345, 0);
  }, 600000);

  it('bone dry, the docking autopilot refuses, saying why', () => {
    const ship = stranded(0, 0);
    expect(ship.thrustRefusal()).toMatch(/Both tanks dry/);
    expect(() => new DockPilot(ship, port)).toThrow(/Both tanks dry/);
  });

  it('running dry on the way in, it stops and says so (no hanging on dead thrusters)', () => {
    const ship = stranded(0, 1);
    const pilot = new DockPilot(ship, port);
    let done = false;
    for (let k = 0; k < 600 && !done && !pilot.stuck; k++) done = pilot.flyTo(ship.t + 1);
    expect(done).toBe(false);
    expect(pilot.stuck).toMatch(/Docking stopped: Both tanks dry/);
    expect(ship.dual!.idleKg).toBe(0);
    expect(ship.controls.thrust).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('station fuel for a two-tank ship', () => {
  const tanks = (h: number, w: number) => ({ wet: { kg: h, fullKg: 200e3, ve: 1e4 }, torch: { kg: w, fullKg: 20e3, ve: 1e7 } });

  it('fills both tanks, hydrogen off the water market and the torch water by its caloric', () => {
    const econ = createEconomy();
    econ.account.credits = 1e7;
    const q = dualFuelQuote(econ, 'joveroads', T0, tanks(0, 13500));
    expect(q.ok).toBe(true);
    expect(q.tanks.wet).toMatchObject({ fromKg: 0, toKg: 200e3, reactionTonnes: 200 });
    expect(q.tanks.torch).toMatchObject({ fromKg: 13500, toKg: 20e3, reactionTonnes: 0 });
    expect(q.tanks.torch.caloricTonnes).toBeCloseTo(6.5 * 0.02, 9);
    expect(q.tanks.wet.caloricTonnes).toBeLessThan(1e-5);
    expect(q.tanks.wet.cost + q.tanks.torch.cost).toBe(q.cost);
    expect(q.tanks.wet.cost).toBeGreaterThan(0);
    expect(q.tanks.torch.cost).toBeGreaterThan(0);
    // The torch tank costs what a one-tank torch ship pays for the same caloric (fuelQuote).
    const before = econ.account.credits;
    const c = dualFuelQuote(econ, 'joveroads', T0, tanks(0, 13500), undefined, true);
    expect(c.cost).toBe(q.cost);
    expect(econ.account.credits).toBe(before - q.cost);
    // Bought: the market's stock is lower, so the same fill costs more now.
    expect(dualFuelQuote(econ, 'joveroads', T0, tanks(0, 13500)).cost).toBeGreaterThanOrEqual(q.cost);
  });

  it('+10% each tank, and full tanks cost nothing', () => {
    const econ = createEconomy();
    const q = dualFuelQuote(econ, 'joveroads', T0, tanks(0, 13500), 0.1);
    expect(q.tanks.wet.toKg).toBeCloseTo(20e3, 6);
    expect(q.tanks.torch.toKg).toBeCloseTo(15500, 6);
    const full = dualFuelQuote(econ, 'joveroads', T0, tanks(200e3, 20e3));
    expect(full).toMatchObject({ ok: true, cost: 0 });
  });

  it('the ship takes it: Ship.fillTank to each level, the other tank kept', () => {
    const ship = stranded(0, 13500);
    ship.setFree(false);
    const q = dualFuelQuote(createEconomy(), 'joveroads', T0, {
      wet: { ...ship.tanks!.wet, ve: ship.dual!.drives.wet.ve }, torch: { ...ship.tanks!.torch, ve: ship.dual!.drives.torch.ve },
    });
    ship.fillTank('wet', q.tanks.wet.toKg);
    ship.fillTank('torch', q.tanks.torch.toKg);
    expect(ship.tanks!.wet.kg).toBeCloseTo(200e3, 3);
    expect(ship.tanks!.torch.kg).toBeCloseTo(20e3, 6);
    expect(ship.dvLeft).toBeCloseTo(ship.dvCapacity, 6);
  });

});
