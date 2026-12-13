// The landing autopilot's line-up (plane change, or waiting for a lined-up
// orbit) at Titan: from a high orbit slightly off the site's plane (seen in
// the browser: "could not bring the ground track over the site"), and from
// inside the air, where no plane change may be flown.
import { describe, expect, it } from 'vitest';
import { vec3 } from './kepler';
import { SOL } from './sol';
import { System, type Body } from './system';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { SurfacePilot, choosePad } from './surfacepilot';
import { heightMapGround, registerSites, sitesOn } from './landings';
import { installedHeightMap, installedUnitMap } from './testmaps';
import { UNIT_MAP_BODIES } from './liquid';
import { systemSites } from './worldground';
import { airOf } from './aero';
import { shipAround } from './testorbits';
import type { Ship } from './ship';

const T0 = 4.2e8;
function titanSetup() {
  const sys = new System(SOL);
  sys.update(T0);
  registerSites(systemSites({ defs: SOL }));
  const titan = sys.get('titan');
  const ground = heightMapGround(titan.def, installedHeightMap('titan'), UNIT_MAP_BODIES.has('titan') ? installedUnitMap('titan') : undefined);
  return { titan, ground };
}
function lighter(titan: Body, ground: ReturnType<typeof titanSetup>['ground'], heightKm: number, incl: number, node: number): Ship {
  const ship = shipAround(titan, heightKm * 1e3, incl, node, 0, T0);
  fitClass(ship, SHIP_CLASSES.lighter);
  ship.groundOf = (b) => (b === titan ? ground : null);
  ship.dvSpent = Math.max(0, ship.dvCapacity - 3560); // 20% fuel, as in the browser
  return ship;
}

describe('the Lighter lining up for a Titan base', () => {
  it('from 1,500 km, a degree off Marline Hard\'s plane: turns the plane and lands', () => {
    const { titan, ground } = titanSetup();
    const site = sitesOn('titan').find((s) => /Marline/.test(s.name))!;
    const ship = lighter(titan, ground, 1500, 0.1, 60);
    const pad = choosePad(site, ship, titan)!;
    const p = SurfacePilot.land(ship, titan, { kind: 'pad', site: site.id, pad: pad.id });
    for (let k = 0; k < 4000 && !p.done; k++) p.flyTo(ship.t + (ship.free ? 1 : 600));
    expect(p.failed).toBe('');
    expect(ship.touchdown?.kind).toBe('pad');
  }, 300000);

  it('from inside the air (300 km), Foreshore Staithe far off her track: refused, climb first', () => {
    const { titan, ground } = titanSetup();
    expect(airOf(titan.def)!.top).toBeGreaterThan(300e3);
    const site = sitesOn('titan').find((s) => /Foreshore/.test(s.name))!;
    const ship = lighter(titan, ground, 300, 7.7, 0);
    const pad = choosePad(site, ship, titan)!;
    expect(() => SurfacePilot.land(ship, titan, { kind: 'pad', site: site.id, pad: pad.id })).toThrow(/too far to reach through the air/);
    void vec3;
  });
});
