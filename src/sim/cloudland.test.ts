// A tender onto Jupiter's cloud station (docs/jupiter.md J4): from 5 km behind Jove Roads, clear of the port, down on the
// torch to the gate over her landing spot, the fall, the landing burn on wet, touchdown; then off the deck, out of the
// keep-out on wet, and the climb to the phasing orbit under the port.
import { describe, expect, it } from 'vitest';
import { Ship } from './ship';
import { SOL, SOL_FLOATS } from './sol';
import { System } from './system';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { GiantPilot } from './giantpilot';
import { floatsIn, deckBody, deckGround, sizeOf } from './aerostat';
import { torchKeepOut } from './tender';

const T0 = 4.2e8;
const report = (line: string) => (globalThis as { process?: { stdout?: { write(s: string): void } } }).process?.stdout?.write(`${line}\n`);

function setup() {
  const sys = new System(SOL);
  sys.update(T0);
  const jup = sys.get('jupiter'), port = sys.get('joveroads');
  const el = port.def.elements!;
  const ship = new Ship(jup, { ...el, M0: el.M0 - 5e3 / el.a }, T0);
  fitClass(ship, SHIP_CLASSES.tender);
  ship.refuel();
  const floats = floatsIn(SOL, SOL_FLOATS, (rating) => Object.values(SHIP_CLASSES).filter((c) => c.airRating === rating && c.fixedThrust).map((c) => sizeOf(c, c.name)));
  const f = floats.find((x) => x.def.id === 'weatherfloat')!;
  ship.torchGuard = (r, b) => torchKeepOut(floats, b, r, ship.t);
  ship.frameOf = (b) => (b.def.id === 'jupiter' ? deckBody(b, f) : b);
  const g = deckGround(f, jup.def.radius);
  ship.groundOf = (b) => (b.def.id === 'jupiter' ? g : null);
  return { sys, jup, port, ship, f };
}

describe('Weather Float', () => {
  it('floats at 1.2 bar in six nodes of seven, decks sized for a tender', () => {
    const { f } = setup();
    report(`Weather Float: level ${(f.level / 1e3).toFixed(2)} km, ${(f.pressure / 1e5).toFixed(2)} bar, ${f.temperature.toFixed(0)} K, wind ${f.wind.toFixed(0)} m/s, round in ${(f.period / 86400).toFixed(1)} d; deck ${(f.deckHeight / 1e3).toFixed(2)} km, radius ${f.deckRadius} m, spots ${f.site.pads.length} of ${f.stack.padRadius} m; one envelope lost: down ${((f.level - f.levelOneLost) / 1e3).toFixed(2)} km`);
    expect(f.pressure / 1e5).toBeGreaterThan(1.1);
    expect(f.pressure / 1e5).toBeLessThan(1.3);
    expect(f.nodes!.centres.length).toBe(6);
    expect(f.shape.envelopes.length).toBe(42);
    expect(f.rating).toBe('deep');
    // No envelope overlaps another.
    const E = f.shape.envelopes;
    for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) expect(Math.hypot(E[i].x - E[j].x, E[i].y - E[j].y)).toBeGreaterThan(2 * f.envelope);
  });

  it('a tender from Jove Roads down onto the deck, and back up to orbit', () => {
    const { jup, ship, f } = setup();
    const water0 = ship.tanks!.torch.kg, h0 = ship.tanks!.wet.kg;
    const p = GiantPilot.land(ship, jup, f, 1);
    let t = ship.t, last = '';
    while (!p.done && t < T0 + 4 * 3600) {
      p.flyTo((t += 1));
      if (p.phase !== last) {
        report(`  ${((t - T0) / 60).toFixed(1)} min: ${p.phase}  look ${JSON.stringify(p.look)} water ${((water0 - ship.tanks!.torch.kg) / 1e3).toFixed(2)} t hydrogen ${((h0 - ship.tanks!.wet.kg) / 1e3).toFixed(1)} t mode ${ship.dual!.mode}`);
        last = p.phase;
      }
    }
    report(`landing: ${p.phase} ${p.why ?? ''} ${JSON.stringify(ship.landed ? ship.landed : null)} water ${((water0 - ship.tanks!.torch.kg) / 1e3).toFixed(2)} t, hydrogen ${((h0 - ship.tanks!.wet.kg) / 1e3).toFixed(1)} t, peak ${p.fig.peakG.toFixed(2)} g, hull ${ship.hull.toFixed(2)}, ${(p.fig.time / 60).toFixed(0)} min`);
    expect(p.phase, p.why ?? '').toBe('landed');
    expect(ship.landed).toBeTruthy();
    expect(ship.hull).toBeGreaterThan(0.95);
    expect(ship.landed!.deck).toBe('weatherfloat');
    const down = { ...p.fig, h: h0 - ship.tanks!.wet.kg };
    // A while on the deck (the station carries her), then off and up.
    for (let k = 0; k < 60; k++) ship.advance((t += 10));
    expect(ship.landed).toBeTruthy();
    const w1 = ship.tanks!.torch.kg, h1 = ship.tanks!.wet.kg;
    ship.refuel(); // the station tops her up (both tanks, for the test)
    const w2 = ship.tanks!.torch.kg, h2 = ship.tanks!.wet.kg;
    const up = GiantPilot.climb(ship, jup);
    last = '';
    let dMin = Infinity;
    while (!up.done && t < T0 + 12 * 3600) {
      up.flyTo((t += 1));
      if (up.phase !== last) {
        report(`  up ${up.phase} at ${((Math.hypot(ship.r.x, ship.r.y, ship.r.z) - jup.def.radius) / 1e3).toFixed(1)} km, hydrogen ${((h2 - ship.tanks!.wet.kg) / 1e3).toFixed(1)} t water ${((w2 - ship.tanks!.torch.kg) / 1e3).toFixed(2)} t`);
        last = up.phase;
      }
    }
    report(`tender onto Weather Float: wait ${((p.fig.time - 0) / 60).toFixed(0)} min in all; down ${(down.waterKg / 1e3).toFixed(2)} t water, ${(down.h / 1e3).toFixed(1)} t hydrogen, peak ${down.peakG.toFixed(2)} g, ${(down.peakHeat / 1e3).toFixed(1)} kW/m2; ` +
      `up ${(up.fig.waterKg / 1e3).toFixed(2)} t water, ${(up.fig.hydrogenKg / 1e3).toFixed(1)} t hydrogen, ${(up.fig.dvWet / 1e3).toFixed(2)} km/s wet, ${(up.fig.dvTorch / 1e3).toFixed(1)} km/s torch, peak ${up.fig.peakG.toFixed(2)} g, ${(up.fig.time / 60).toFixed(0)} min; tanks on the deck before topping up: water ${(w1 / 1e3).toFixed(1)} t, hydrogen ${(h1 / 1e3).toFixed(1)} t`);
    void dMin;
    expect(up.phase, up.why ?? '').toBe('orbit');
    expect(ship.crashed).toBeFalsy();
  }, 900000);
});
