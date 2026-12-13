// Cloud decks of the giants from the condensation rule (docs/jupiter.md J1):
// Sol's four and a generated giant, from their air and mix alone; and the sky
// drawn from them (render/airsky.ts) at the station's level.
import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { airOf, pressure, temperature, type CloudLayer } from './aero';
import { GIANT_MIX, condenseDecks, nh4shK, psat, seededMix } from './condense';
import { heightOfBar } from './giant';
import { cloudSky, skyOf } from '../render/airsky';

const sol = (id: string) => SOL.find((d) => d.id === id)!;
const bar = (id: string, h: number) => pressure(airOf(sol(id))!, h) / 1e5;
const deck = (id: string, name: RegExp): CloudLayer => airOf(sol(id))!.clouds!.find((c) => name.test(c.name))!;

describe('saturation pressures', () => {
  it('pass through their triple points and rise with temperature', () => {
    expect(psat('h2o', 273.16)).toBeCloseTo(611.657, 2);
    expect(psat('nh3', 195.4)).toBeCloseTo(6060, 0);
    expect(psat('ch4', 90.69)).toBeCloseTo(11696, 0);
    expect(psat('h2s', 187.6)).toBeCloseTo(23200, 0);
    for (const id of ['h2o', 'nh3', 'ch4', 'h2s'] as const) expect(psat(id, 150)).toBeGreaterThan(psat(id, 140));
    expect(nh4shK(230)).toBeGreaterThan(nh4shK(200));
  });
});

describe('the decks of Sol\'s giants', () => {
  it('Jupiter: ammonia ice above 1 bar, NH4SH near 2 bar, water near 5 bar; a clear gap at 1.2 bar', () => {
    const nh3 = deck('jupiter', /ammonia ice/), nh4sh = deck('jupiter', /hydrosulphide/), h2o = deck('jupiter', /water/);
    expect(bar('jupiter', nh3.base)).toBeGreaterThan(0.5);
    expect(bar('jupiter', nh3.base)).toBeLessThan(0.9);
    expect(temperature(airOf(sol('jupiter'))!, nh3.base)).toBeLessThan(155);
    expect(bar('jupiter', nh4sh.base)).toBeGreaterThan(1.5);
    expect(bar('jupiter', nh4sh.base)).toBeLessThan(3.2);
    expect(bar('jupiter', h2o.base)).toBeGreaterThan(4);
    expect(bar('jupiter', h2o.base)).toBeLessThan(8);
    const station = heightOfBar(airOf(sol('jupiter'))!, 1.2);
    expect(station).toBeLessThan(nh3.base);
    expect(station).toBeGreaterThan(nh4sh.top);
    for (const c of [nh3, nh4sh]) {
      expect(c.tau).toBeGreaterThan(2);
      expect(c.tau).toBeLessThan(40);
    }
  });

  it('Saturn: the same three decks, deeper; Uranus and Neptune: a thin methane deck near 1.2-1.5 bar over a deep H2S one', () => {
    expect(bar('saturn', deck('saturn', /ammonia ice/).base)).toBeGreaterThan(1.1);
    expect(bar('saturn', deck('saturn', /water/).base)).toBeGreaterThan(8);
    for (const id of ['uranus', 'neptune']) {
      const ch4 = deck(id, /methane/), h2s = deck(id, /sulphide deck/);
      expect(bar(id, ch4.base)).toBeGreaterThan(1);
      expect(bar(id, ch4.base)).toBeLessThan(2);
      expect(ch4.tau).toBeLessThan(5);
      expect(h2s.base).toBeLessThan(ch4.base);
      expect(airOf(sol(id))!.clouds!.some((c) => /ammonia ice/.test(c.name))).toBe(false);
    }
  });

  it('a generated gas giant gets decks from its own air and seeded mix; more ammonia, a lower deck base', () => {
    const d = { id: 'test-gas-b', name: 'b', kind: 'planet' as const, parent: 'x', mu: 1.27e17, radius: 7e7, color: 0, surface: { kind: 'gas giant', temp: 160 } };
    const a = airOf(d)!;
    expect(a.bottomless).toBe(true);
    expect(a.clouds!.length).toBeGreaterThan(1);
    const lo = condenseDecks(a, seededMix(1, false)).find((c) => /ammonia ice/.test(c.name))!;
    const hi = condenseDecks(a, seededMix(5, false)).find((c) => /ammonia ice/.test(c.name))!;
    expect(hi.base).toBeLessThan(lo.base);
    expect(condenseDecks(airOf(sol('jupiter'))!, GIANT_MIX.jupiter).length).toBe(airOf(sol('jupiter'))!.clouds!.length);
  });
});

describe('the sky inside a giant (render/airsky.ts)', () => {
  it('stands on a floor below the deepest deck; at 1.2 bar the light is dim and diffuse under the ammonia ceiling', () => {
    const j = sol('jupiter'), air = airOf(j)!;
    const s = skyOf(j)!;
    expect(s.floor).toBeLessThan(Math.min(...air.clouds!.map((c) => c.base)));
    expect(s.floor).toBeGreaterThanOrEqual(air.h0);
    const h = heightOfBar(air, 1.2) - s.floor;
    const cs = cloudSky(s, j.radius + s.floor, h, 0.9);
    // The ceiling hides the Sun's disc and lets through a fraction of its light.
    expect(cs.sunVeil[1]).toBeLessThan(0.05);
    expect(cs.field[1].down).toBeGreaterThan(0.05);
    expect(cs.field[1].down).toBeLessThan(0.9); // about 0.68 of the sunlight at the top, with the floor deck throwing much back up
    // The band colour stains the floor deck, not the ceiling much.
    const tan = skyOf(j, 5772, [0.5, 0.35, 0.2])!;
    const f = (x: typeof s) => x.clouds.find((c) => /hydrosulphide/.test(c.name))!.albedo;
    expect(f(tan)[2]).toBeLessThan(f(s)[2]);
    expect(tan.floor).toBe(s.floor);
  });
});
