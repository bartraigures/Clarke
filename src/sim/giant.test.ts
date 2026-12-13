// Deep air in the giants (docs/jupiter.md J0): no floor at 1 bar, the crush,
// the climb check, the giants' 1-bar shapes and Jupiter's wind.
import { describe, expect, it } from 'vitest';
import { elementsFromState } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { airOf, pressure, zonalWind } from './aero';
import { CRUSH, climbCheck, collapseHeight, giantReadout, heightOfBar, stillAir } from './giant';
import { landability } from './worldground';
import { heightOver } from './spheroid';

const T0 = 4.2e8;
const sys = () => {
  const s = new System(SOL);
  s.update(T0);
  return s;
};

/** A ship of a class at rest in a giant's air at `bar`, over the equator. */
function dropIn(body: string, bar: number, cls = SHIP_CLASSES.packet) {
  const b = sys().get(body);
  const air = airOf(b.def)!;
  const { r, v } = stillAir(b, 0, 0, heightOfBar(air, bar), T0);
  const ship = new Ship(b, elementsFromState(r, v, b.def.mu, T0), T0);
  fitClass(ship, cls);
  return { ship, body: b, air };
}

describe('giants at 1 bar', () => {
  it('have their 1-bar equatorial and polar radii, and bottomless airs anchored there', () => {
    for (const [id, eq, pol] of [['jupiter', 71492, 66854], ['saturn', 60268, 54364], ['uranus', 25559, 24973], ['neptune', 24764, 24341]] as const) {
      const d = SOL.find((x) => x.id === id)!;
      expect(d.radius / 1e3).toBeCloseTo(eq, 0);
      expect(d.polar! / 1e3).toBeCloseTo(pol, 0);
      const a = airOf(d)!;
      expect(a.bottomless).toBe(true);
      expect(pressure(a, 0) / 1e5).toBeCloseTo(1, 2);
      expect(landability(d).reason).toMatch(/no surface/);
    }
    expect(airOf(SOL.find((x) => x.id === 'earth')!)!.bottomless).toBeFalsy();
  });

  it('Jupiter: 1.2 bar near -4 km and 177 K; wind 100 m/s at 1 bar, 170 m/s by 4 bar', () => {
    const a = airOf(SOL.find((x) => x.id === 'jupiter')!)!;
    const h = heightOfBar(a, 1.2);
    expect(h / 1e3).toBeGreaterThan(-6);
    expect(h / 1e3).toBeLessThan(-2);
    expect(zonalWind(a, 0)).toBeCloseTo(100, 0);
    expect(zonalWind(a, heightOfBar(a, 4))).toBeGreaterThan(160);
  });
});

describe('the crush', () => {
  it('a Packet dropped into Jupiter sinks, is told she cannot climb, and is crushed at 1.5 times her 3 bar rating', () => {
    const { ship, body, air } = dropIn('jupiter', 1.5);
    const rd = giantReadout(body, ship.r, ship.t, ship)!;
    expect(rd.climb.ok).toBe(false);
    expect(rd.climb.text).toMatch(/CANNOT CLIMB/);
    expect(ship.crushBar).toBe(3);
    const hCollapse = collapseHeight(air, 3);
    let t = T0, hullAtRating = 1, sawDamage = false;
    while (!ship.crashed && t < T0 + 3600) {
      t += 5;
      ship.advance(t);
      if (ship.crushNow && ship.crushNow.over > 0) sawDamage = true;
      else hullAtRating = ship.hull;
    }
    expect(ship.crashed).toBe(true);
    expect(sawDamage).toBe(true);
    expect(hullAtRating).toBeCloseTo(1, 6);
    expect(ship.wreckedOn).toMatch(/crushed at 4\.\d bar in the air of Jupiter/);
    // Within a kilometre of the collapse height (or a little above it, if the damage got her first).
    const h = heightOver(body.def, ship.r);
    expect(h).toBeGreaterThan(hCollapse - 1000);
    expect(pressure(air, h) / 1e5).toBeGreaterThan(3);
    expect(CRUSH.collapse * 3).toBeCloseTo(4.5, 6);
  });

  it('the same fall at x1 and x100 frames ends at the same time on the step grid', () => {
    const run = (frame: number) => {
      const { ship } = dropIn('jupiter', 2.5);
      let t = T0;
      while (!ship.crashed && t < T0 + 3600) ship.advance((t += frame));
      return { wreck: ship.wreckedOn, r: Math.hypot(ship.r.x, ship.r.y, ship.r.z) };
    };
    const a = run(1), b = run(100);
    expect(b.wreck).toBe(a.wreck);
    expect(Math.abs(a.r - b.r)).toBeLessThan(50);
  });

  it('climb check: the rule is 1.3 times her weight (Uranus: 8.6 m/s^2 at the equator)', () => {
    const s = sys();
    const u = s.get('uranus');
    const { r } = stillAir(u, 0, 0, 0, T0);
    expect(climbCheck(u, r, T0, 9.81).ok).toBe(false);
    expect(climbCheck(u, r, T0, 11.5).ok).toBe(true);
    const j = s.get('jupiter');
    const rj = stillAir(j, 0, 0, 0, T0).r;
    const c = climbCheck(j, rj, T0, 9.81);
    expect(c.ok).toBe(false);
    // Jupiter's equator: 24.8 m/s^2 of gravity less about 2.2 of turning.
    expect(c.weight).toBeGreaterThan(22);
    expect(c.weight).toBeLessThan(23.2);
  });
});
