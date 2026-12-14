// The gig as a ship of the fleet (src/gigflight.ts; docs/wings.md W4): parked
// she is an ordinary landed Ship; her fans wake a wingflight.ts craft that the
// cockpit then follows; stopped she is parked again; under way she cannot be
// left; her craft is saved and restored. Headless: a real Ship on Earth's
// mean sphere, no DOM, no model.
import { describe, expect, it } from 'vitest';
import { SOL } from './sim/sol';
import { System } from './sim/system';
import { Ship } from './sim/ship';
import { SHIP_CLASSES, fitClass } from './sim/shipclass';
import { GIG } from './sim/wing';
import { createGig, spot, wreckText, type GigDeps } from './gigflight';
import { isAirWreck } from './sim/aero';
import { latLon, inertialToFixed, rangeBearing } from './sim/surface';
import { vec3 } from './sim/kepler';
import { SOL_FLOATS } from './sim/sol';
import { deckBody, deckGround, floatsIn, sizeOf } from './sim/aerostat';

const T0 = 4.2e8;

function rig(id = 'earth') {
  const sys = new System(SOL);
  sys.update(T0);
  const body = sys.get(id);
  const ship = new Ship(body, { a: body.def.radius * 1.2, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
  fitClass(ship, SHIP_CLASSES.gig);
  const R = body.def.radius;
  ship.place(body, vec3(R * 1.01, 0, 0), vec3(), T0);
  ship.land(spot(GIG, id, 0, 0, R, 90));
  const clock = { t: T0 };
  const said: string[] = [];
  const deps: GigDeps = {
    ship, wings: () => GIG, now: () => clock.t, ground: () => () => R,
    footing: () => ({ footing: 'paved', smooth: true }), loadKg: () => 0, say: (m) => void said.push(m),
  };
  const gig = createGig(deps);
  const run = (seconds: number, frame = 1 / 60, until?: () => boolean) => {
    for (let k = 0; k < seconds / frame; k++) {
      clock.t += frame;
      sys.update(clock.t);
      if (gig.flying()) gig.tick(); else ship.advance(clock.t);
      if (until?.()) break;
    }
  };
  return { sys, body, ship, clock, gig, run, said, deps, R };
}

describe('the gig in the fleet (W4)', () => {
  it('parked she is a landed ship; the take-off helper rolls her, lifts her and holds 300 m up', () => {
    const { ship, gig, run, said, R } = rig();
    expect(ship.landed).not.toBeNull();
    expect(gig.flying()).toBe(false);
    expect(gig.leaveRefusal()).toBeNull();
    const msg = gig.takeoff();
    expect(msg).toMatch(/Rolling/);
    expect(gig.flying()).toBe(true);
    expect(ship.landed).toBeNull();
    expect(gig.leaveRefusal()).toMatch(/park/);
    run(120, 1 / 60, () => said.some((m) => /Climbed away/.test(m)));
    const st = gig.state();
    console.log(`take-off helper: ${said.join(' | ')}; clear ${st.readout!.clear.toFixed(0)} m, ${st.readout!.V.toFixed(0)} m/s`);
    expect(gig.craft()!.hold).not.toBeNull();
    expect(gig.craft()!.gearDown).toBe(false);
    // The cockpit follows her.
    const rm = Math.hypot(ship.r.x, ship.r.y, ship.r.z);
    expect(rm - R).toBeGreaterThan(200);
    run(60);
    expect(Math.abs(gig.readout()!.clear - 300)).toBeLessThan(60);
    expect(gig.warpRate()).toBeLessThanOrEqual(10000);
  });

  it('lifts off on her fans, hovers, comes straight down and parks: a landed ship again', () => {
    const { ship, gig, run, body, clock } = rig();
    const ll0 = latLon(inertialToFixed(body, clock.t, ship.r).r);
    expect(gig.key('u', false)).toBe(true);
    expect(gig.flying()).toBe(true);
    run(40);
    const up = gig.readout()!;
    expect(up.clear).toBeGreaterThan(20);
    expect(gig.key('2', false)).toBe(true);
    run(120, 1 / 60, () => !gig.flying());
    expect(gig.flying()).toBe(false);
    expect(ship.landed).not.toBeNull();
    expect(ship.crashed).toBe(false);
    const L = ship.landed!;
    expect(rangeBearing(ll0.lat, ll0.lon, L.lat, L.lon, body.def.radius).range).toBeLessThan(10);
    expect(L.height).toBeGreaterThan(2);
    expect(L.height).toBeLessThan(3);
  });

  it('throttle from parked rolls her; closed with the brakes on she stops and parks', () => {
    const { ship, gig, run } = rig();
    gig.key('=', false); // 10%
    expect(gig.flying()).toBe(true);
    run(10);
    const v = gig.readout()!.groundSpeed;
    expect(v).toBeGreaterThan(1);
    gig.key('x', false);
    gig.key('g', false);
    run(60, 1 / 60, () => !gig.flying());
    expect(gig.flying()).toBe(false);
    expect(ship.landed).not.toBeNull();
  });

  it('her craft is saved under way and comes back from the save', () => {
    const a = rig();
    a.gig.takeoff();
    a.run(70); // past the take-off helper: the holds have her
    const data = a.gig.save();
    expect(data).not.toBeNull();
    const snap = JSON.parse(JSON.stringify(data));
    const b = rig();
    // The cockpit restored from the save is in the air (ship.ts snapshot); the section brings back her craft.
    b.ship.restore(a.ship.snapshot(), (id) => b.sys.get(id));
    b.clock.t = a.clock.t;
    b.gig.load(snap);
    expect(b.gig.flying()).toBe(true);
    expect(b.ship.landed).toBeNull();
    const ra = a.gig.craft()!.r, rb = b.gig.craft()!.r;
    expect(Math.hypot(ra.x - rb.x, ra.y - rb.y, ra.z - rb.z)).toBeLessThan(1e-6);
    a.run(5); b.run(5);
    expect(Math.hypot(a.ship.r.x - b.ship.r.x, a.ship.r.y - b.ship.r.y, a.ship.r.z - b.ship.r.z)).toBeLessThan(1e-3);
    // Parked: nothing to save.
    expect(rig().gig.save()).toBeNull();
  });

  it('on a floating station\'s deck: up on her fans, down again on the deck, parked with the deck\'s id', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const venus = sys.get('venus');
    const landers = Object.values(SHIP_CLASSES).filter((c) => c.airRating === 'thick' && c.fixedThrust).map((c) => sizeOf(c, c.name));
    const f = floatsIn(SOL, SOL_FLOATS, landers)[0];
    const deck = deckBody(venus, f), ground = deckGround(f, venus.def.radius);
    const ship = new Ship(venus, { a: venus.def.radius * 1.2, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    ship.frameOf = (b) => (b === venus ? deck : b);
    ship.groundOf = (b) => (b === deck ? ground : null);
    fitClass(ship, SHIP_CLASSES.gig);
    ship.place(venus, vec3(venus.def.radius * 1.01, 0, 0), vec3(), T0);
    const top = ground(f.site.lat, f.site.lon);
    ship.land(spot(GIG, 'venus', f.site.lat, f.site.lon, top, 0, f.def.id, 40, 0));
    const clock = { t: T0 };
    const gig = createGig({
      ship, wings: () => GIG, now: () => clock.t, ground: (b) => (b === deck ? ground : null),
      footing: (_b, lat, lon) => (ground(lat, lon) > venus.def.radius + 1 ? { footing: 'paved', smooth: true } : { footing: 'rock', smooth: false, refuse: 'Venus below the decks' }),
      loadKg: () => 0, say: (m) => void said.push(m),
    });
    const said: string[] = [];
    const run = (seconds: number, until?: () => boolean) => {
      for (let k = 0; k < seconds * 60; k++) {
        clock.t += 1 / 60;
        sys.update(clock.t);
        if (gig.flying()) gig.tick(); else ship.advance(clock.t);
        if (until?.()) break;
      }
    };
    run(5);
    expect(ship.landed?.deck).toBe(f.def.id);
    gig.key('u', false);
    run(40);
    if (!gig.readout()) throw new Error(said.join(' | ') + ` landed ${JSON.stringify(ship.landed)} crashed ${ship.crashed}`);
    expect(gig.readout()!.clear).toBeGreaterThan(20);
    gig.key('2', false);
    run(120, () => !gig.flying());
    expect(ship.crashed).toBe(false);
    expect(ship.landed?.deck).toBe(f.def.id);
    expect(Math.abs(ship.landed!.groundRadius - top)).toBeLessThan(0.5);
  });

  it('2 at cruise speed: she slows to a hover over a point ahead, 2 again lands her there; parked with her nacelles up, and they stay up', () => {
    const { ship, gig, run, said } = rig();
    gig.takeoff();
    run(120, 1 / 60, () => said.some((m) => /Climbed away/.test(m)));
    run(30);
    const r0 = gig.readout()!;
    expect(r0.groundSpeed).toBeGreaterThan(60);
    expect(gig.key('2', false)).toBe(true);
    expect(said[said.length - 1]).toMatch(/Slowing to a hover/);
    expect(gig.state().transit).not.toBeNull();
    const lines: string[] = [];
    gig.hud(lines);
    expect(lines.join(' ')).toMatch(/TO HOVER/);
    expect(lines.join(' ')).not.toMatch(/STALL/);
    let pMax = 0;
    run(240, 1 / 30, () => { pMax = Math.max(pMax, Math.abs(gig.readout()!.pitch)); return !!gig.state().hover && gig.readout()!.groundSpeed < 0.3; });
    expect(gig.state().hover).not.toBeNull();
    expect(pMax).toBeLessThan(20);
    // Hovering at a crawl: no stall warning.
    lines.length = 0;
    gig.hud(lines);
    expect(lines.join(' ')).not.toMatch(/STALL/);
    expect(gig.key('2', false)).toBe(true);
    run(240, 1 / 30, () => !gig.flying());
    expect(gig.flying()).toBe(false);
    expect(ship.crashed).toBe(false);
    expect(ship.landed!.tilt!).toBeGreaterThan(80 * Math.PI / 180);
    // Woken again (throttle), the nacelles are where she was parked with them.
    gig.key('=', false);
    expect(gig.craft()!.ctl.tilt).toBeGreaterThan(80 * Math.PI / 180);
  });

  it('a crash reads as a whole phrase ("crashed: her nose struck the ground ..."), not "wrecked on her nose ..."', () => {
    const w = wreckText('her nose struck the ground at 19.4 m/s');
    expect(w).toBe('crashed: her nose struck the ground at 19.4 m/s');
    expect(isAirWreck(w)).toBe(true);
  });

  it('the rocket keys are hers or refused; other keys pass through', () => {
    const { gig, said } = rig();
    expect(gig.key('r', false)).toBe(true);
    expect(gig.key('3', false)).toBe(true);
    expect(said.join(' ')).toMatch(/by hand/);
    expect(gig.key('b', false)).toBe(false);
    expect(gig.key('6', false)).toBe(false);
    expect(gig.key('p', false)).toBe(false);
  });
});
