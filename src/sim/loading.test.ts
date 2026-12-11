import { describe, expect, it } from 'vitest';
import { applyCargo, loadedFigures, setLoaded, shipFuel } from './loading';
import { PACKET_DRY_MASS, PACKET_TANK, createEconomy, fullPropellant, fuelQuote, tankFraction, type Tank } from './trade';

const T0 = 8e8;
const ship = (dvSpent = 0) => ({ ...PACKET_TANK, dvSpent, accel: 9.81 });
const dvLeft = (s: Tank) => s.dvCapacity - s.dvSpent;

describe('cargo and the tanks', () => {
  it('leaves an empty hold exactly as ship.ts has it', () => {
    expect(loadedFigures(0, 9.81)).toEqual({ dvCapacity: PACKET_TANK.dvCapacity, accel: 9.81 });
    const s = ship(1e6);
    applyCargo(s, 0, 9.81);
    expect(s).toEqual(ship(1e6));
  });

  it('cuts drive and delta-v with cargo aboard', () => {
    const L = loadedFigures(300, 9.81);
    expect(L.dvCapacity).toBeLessThan(PACKET_TANK.dvCapacity);
    expect(L.accel).toBeLessThan(9.81);
    expect(L.accel).toBeGreaterThan(9.81 * 0.9);
  });

  it('neither makes nor destroys propellant when cargo comes and goes', () => {
    for (const spent of [0, 1e6, 4e6, 7.9e6]) {
      const s = ship(spent);
      const f = tankFraction(s);
      applyCargo(s, 250, 9.81);
      expect(tankFraction(s)).toBeCloseTo(f, 12);
      // Delta-v left is the rocket equation on the laden ship with that propellant.
      const m = PACKET_DRY_MASS + 250, P = fullPropellant(PACKET_TANK) * f;
      expect(dvLeft(s)).toBeCloseTo(PACKET_TANK.exhaustVelocity * Math.log((m + P) / m), 3);
      applyCargo(s, 120, 9.81);
      expect(tankFraction(s)).toBeCloseTo(f, 12);
      applyCargo(s, 0, 9.81);
      expect(s.dvCapacity).toBe(PACKET_TANK.dvCapacity);
      expect(s.dvSpent).toBeCloseTo(spent, 3);
      expect(s.accel).toBe(9.81);
    }
  });

  it('keeps full tanks exactly full', () => {
    const s = ship(0);
    applyCargo(s, 300, 9.81);
    expect(s.dvSpent).toBe(0);
  });

  it('setLoaded leaves dvSpent alone (for a restored save)', () => {
    const s = ship(2e6);
    setLoaded(s, 200, 9.81);
    expect(s.dvSpent).toBe(2e6);
    expect(s.dvCapacity).toBe(loadedFigures(200, 9.81).dvCapacity);
  });
});

describe('fuel for a laden ship', () => {
  it('is the model\'s own quote when the hold is empty', () => {
    const econ = createEconomy();
    const s = ship(3e6);
    expect(shipFuel(econ, 'highdock', T0, s)).toEqual(fuelQuote(econ, 'highdock', T0, s));
  });

  it('costs the same for the same propellant, laden or not, and fills the laden tanks', () => {
    const econ = createEconomy();
    const empty = ship(3e6), laden = ship(3e6);
    applyCargo(laden, 280, 9.81);
    const a = shipFuel(econ, 'highdock', T0, empty), b = shipFuel(econ, 'highdock', T0, laden);
    expect(b.ok).toBe(true);
    expect(b.cost).toBe(a.cost);
    expect(b.propellantTonnes).toBeCloseTo(a.propellantTonnes, 6);
    expect(b.dvSpent).toBe(0);
    expect(b.dvRestored).toBeCloseTo(laden.dvSpent, 6);
  });

  it('buys part of a tank: the gauge reads the fraction asked for', () => {
    const econ = createEconomy();
    const s = ship(5e6);
    applyCargo(s, 150, 9.81);
    const to = tankFraction(s) + 0.1;
    const q = shipFuel(econ, 'tranquil', T0, s, to, true);
    expect(q.ok).toBe(true);
    s.dvSpent = q.dvSpent;
    expect(tankFraction(s)).toBeCloseTo(to, 9);
    expect(econ.account.credits).toBe(10_000 - q.cost);
  });
});
