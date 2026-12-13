// The free-air autopilot (docs/jupiter.md J3): a tender from Jupiter's low
// port (Jove Roads) down to 1.2 bar on the torch, a minute's hover, the climb
// back to the port's orbit, and the ordinary autopilot's meeting with the
// port; the same descent under two warps; and the aero entry option.
import { describe, expect, it } from 'vitest';
import { stateAt, vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { airOf, pressure } from './aero';
import { GIANT_PILOT, GiantPilot, lowPortRadius } from './giantpilot';
import { planLeg } from './autopilot';
import { heightOver } from './spheroid';
import { stationPorts, undock } from './docking';
import { collide } from './collision';
import { qFromAxes, qrotate } from './quat';
import { TORCH_KEEP_OUT, nearestStation, torchKeepOut } from './tender';
import { floatsIn } from './aerostat';
import { SOL_FLOATS } from './sol';

const T0 = 4.2e8;
const report = (line: string) => (globalThis as { process?: { stdout?: { write(s: string): void } } }).process?.stdout?.write(`${line}\n`);

/** A fuelled tender 5 km behind Jove Roads on its orbit. */
function atPort() {
  const sys = new System(SOL);
  sys.update(T0);
  const jup = sys.get('jupiter'), port = sys.get('joveroads');
  const r = vec3(), v = vec3();
  stateAt(port.def.elements!, port.orbitMu, T0 - 5e3 / 41e3, r, v);
  const ship = new Ship(jup, { ...port.def.elements!, M0: port.def.elements!.M0 - 5e3 / port.def.elements!.a, epoch: port.def.elements!.epoch }, T0);
  fitClass(ship, SHIP_CLASSES.tender);
  ship.refuel();
  return { sys, jup, port, ship };
}

const barAt = (ship: Ship, jup: { def: (typeof SOL)[number] }) => {
  const air = airOf(jup.def)!;
  return pressure(air, heightOver(jup.def, ship.r)) / 1e5;
};

describe('Jove Roads', () => {
  it('sits at the generic low-port height: 1.5 times the air-safe height over 1 bar', () => {
    const d = SOL.find((x) => x.id === 'joveroads')!, j = SOL.find((x) => x.id === 'jupiter')!;
    expect(d.elements!.a).toBeCloseTo(lowPortRadius(j), -4);
  });
});

describe('the tender, low port to 1.2 bar and back', () => {
  it('flies down on the torch, hovers at 1.2 bar, climbs to a phasing orbit under the port and meets it', () => {
    const { jup, port, ship } = atPort();
    const water0 = ship.tanks!.torch.kg;
    const p = GiantPilot.descend(ship, jup, { bar: 1.2 });
    let t = ship.t;
    while (!p.done && p.phase !== 'hover' && t < T0 + 3 * 3600) p.flyTo((t += 5));
    expect(p.phase, p.why ?? '').toBe('hover');
    const down = { ...p.fig };
    const bar = barAt(ship, jup);
    expect(bar).toBeGreaterThan(1.1);
    expect(bar).toBeLessThan(1.3);
    const t1 = t;
    while (t < t1 + 60) p.flyTo((t += 5));
    expect(p.look.d).toBeLessThan(200);
    const hover = p.fig.dvTorch - down.dvTorch;
    p.climbNow(port.def.elements!.a - GIANT_PILOT.phaseBelow);
    while (!p.done && t < t1 + 3 * 3600) p.flyTo((t += 5));
    expect(p.phase, p.why ?? '').toBe('orbit');
    const up = { dv: p.fig.dvTorch - down.dvTorch - hover, water: p.fig.waterKg - down.waterKg, time: p.fig.time - down.time };
    // The rest is the ordinary autopilot's: meet the port.
    let plan = planLeg(ship, port, 'now', { standoff: 2000 });
    const log = [plan.message];
    for (let leg = 0; leg < 12 && plan.status === 'planned'; leg++) {
      ship.nodes = plan.nodes;
      ship.armed = true;
      while ((ship.nodes.length || ship.burn) && !ship.crashed) ship.advance(ship.t + (ship.burn ? 2 : 600));
      plan = planLeg(ship, port, 'now', { standoff: 2000 });
      log.push(plan.message);
    }
    expect(plan.status, log.join(' | ')).toBe('arrived');
    const water = water0 - ship.tanks!.torch.kg;
    report(`tender round trip: down ${(down.dvTorch / 1e3).toFixed(1)} km/s, ${(down.waterKg / 1e3).toFixed(2)} t water, ${(down.time / 60).toFixed(0)} min, peak ${down.peakG.toFixed(2)} g, ${(down.peakHeat / 1e3).toFixed(1)} kW/m2; ` +
      `hover 60 s ${(hover / 1e3).toFixed(2)} km/s; up ${(up.dv / 1e3).toFixed(1)} km/s, ${(up.water / 1e3).toFixed(2)} t, ${(up.time / 60).toFixed(0)} min, peak ${p.fig.peakG.toFixed(2)} g, ${(p.fig.peakHeat / 1e3).toFixed(1)} kW/m2, ${(p.fig.heatLoad / 1e6).toFixed(2)} MJ/m2; ` +
      `meeting the port ${log.length - 1} legs; water in all ${(water / 1e3).toFixed(2)} t of ${(water0 / 1e3).toFixed(0)}`);
    // Section 1's figures: down about 45-65 km/s and up 38-45 km/s at a load under 4 g; well inside her 20 t of water.
    expect(down.dvTorch / 1e3).toBeGreaterThan(35);
    expect(down.dvTorch / 1e3).toBeLessThan(75);
    expect(up.dv / 1e3).toBeGreaterThan(35);
    expect(up.dv / 1e3).toBeLessThan(50);
    expect(p.fig.peakG).toBeLessThan(4);
    expect(p.fig.peakHeat).toBeLessThan(100e3);
    expect(water).toBeLessThan(15e3);
    expect(ship.crashed).toBeFalsy();
  }, 600000);

  it('the same descent whatever the warp: frames of 2 s and of 60 s end in the same place', () => {
    const ends: { x: number; y: number; z: number; t: number; dv: number }[] = [];
    for (const step of [2, 60]) {
      const { jup, ship } = atPort();
      const p = GiantPilot.descend(ship, jup, { bar: 1.2 });
      let t = ship.t;
      while (t < T0 + 1200) p.flyTo((t = Math.min(T0 + 1200, t + step)));
      ends.push({ ...ship.r, t: ship.t, dv: ship.dvSpent });
    }
    expect(ends[1].t).toBe(ends[0].t);
    expect(Math.hypot(ends[1].x - ends[0].x, ends[1].y - ends[0].y, ends[1].z - ends[0].z)).toBeLessThan(1);
    expect(ends[1].dv).toBeCloseTo(ends[0].dv, 3);
  }, 300000);

  it('aero entry (the option): on her lift and her ablative base, about 6 g, then down to 1.2 bar under power; it wears the ablator, not the water', () => {
    const { jup, ship } = atPort();
    const p = GiantPilot.descend(ship, jup, { bar: 1.2 }, 'aero');
    let t = ship.t;
    while (!p.done && p.phase !== 'hover' && t < T0 + 4 * 3600) p.flyTo((t += 5));
    report(`tender aero entry: ${p.phase} ${p.why ?? ''} torch ${(p.fig.dvTorch / 1e3).toFixed(1)} km/s, ${(p.fig.waterKg / 1e3).toFixed(2)} t water, peak ${p.fig.peakG.toFixed(2)} g, ${(p.fig.peakHeat / 1e6).toFixed(2)} MW/m2, ` +
      `${(p.fig.heatLoad / 1e9).toFixed(2)} GJ/m2, ablator ${p.fig.ablator.toFixed(1)} kg/m2, ${(p.fig.time / 60).toFixed(0)} min, hull ${ship.hull.toFixed(2)}`);
    expect(p.phase, p.why ?? '').toBe('hover');
    expect(p.fig.peakG).toBeLessThan(8);
    expect(p.fig.ablator).toBeGreaterThan(0);
  }, 600000);
});

/** A fuelled tender docked at Jove Roads' first port, as a capture would leave her, then let go and left 25 s. */
function justUndocked() {
  const sys = new System(SOL);
  sys.update(T0);
  const jup = sys.get('jupiter'), port = sys.get('joveroads');
  const ship = new Ship(jup, { ...port.def.elements!, epoch: port.def.elements!.epoch }, T0);
  fitClass(ship, SHIP_CLASSES.tender);
  ship.refuel();
  const P = stationPorts(port)[0];
  const nose = vec3(-P.axis.x, -P.axis.y, -P.axis.z);
  const ref = Math.abs(nose.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
  const side = vec3(ref.y * nose.z - ref.z * nose.y, ref.z * nose.x - ref.x * nose.z, ref.x * nose.y - ref.y * nose.x);
  const m = Math.hypot(side.x, side.y, side.z); side.x /= m; side.y /= m; side.z /= m;
  const up = vec3(nose.y * side.z - nose.z * side.y, nose.z * side.x - nose.x * side.z, nose.x * side.y - nose.y * side.x);
  ship.q = qFromAxes(nose, side, up);
  const tip = qrotate(ship.q, ship.port!.pos, vec3());
  ship.dock(port, vec3(P.pos.x - tip.x, P.pos.y - tip.y, P.pos.z - tip.z));
  const floats = floatsIn(SOL, SOL_FLOATS);
  ship.torchGuard = (r, b) => torchKeepOut(floats, b, r, ship.t);
  ship.advance(T0 + 10);
  undock(ship);
  for (let k = 0; k < 250; k++) {
    ship.advance(ship.t + 0.1);
    expect(collide(ship, port)).toBeNull();
  }
  return { sys, jup, port, ship };
}

describe('the descent from just undocked', () => {
  for (const [name, frame] of [['x1 (frames of 1/60 s, then 0.5 s)', 1 / 60], ['warp 100 (frames of 1.7 s)', 100 / 60]] as const) {
    it(`backs away from the port on her thrusters, then on wet, and lights the torch only past ${TORCH_KEEP_OUT / 1e3} km: ${name}`, () => {
      const { jup, port, ship } = justUndocked();
      const p = GiantPilot.descend(ship, jup, { bar: 1.2 });
      expect(p.phase).toBe('clear');
      let t = ship.t, hits = 0, torchNear = 0, cleared = 0, dMin = Infinity;
      const t0 = t;
      while (t < t0 + 3600 && p.phase !== 'hover' && !p.done) {
        const dt = frame < 1 && t - t0 > 120 ? 0.5 : frame;
        p.flyTo((t += dt));
        if (collide(ship, port)) hits++;
        const st = nearestStation(jup, ship.r, ship.t, TORCH_KEEP_OUT);
        if (st) dMin = Math.min(dMin, st.d);
        if (st && ship.dual?.mode === 'torch' && ship.controls.main > 0) torchNear++;
        if (!cleared && p.phase !== 'clear') cleared = ship.t - t0;
      }
      report(`cleared Jove Roads in ${(cleared / 60).toFixed(1)} min (${name}); hydrogen ${(p.fig.hydrogenKg / 1e3).toFixed(2)} t; then ${p.phase} at ${((ship.t - t0) / 60).toFixed(0)} min`);
      expect(hits).toBe(0);
      expect(torchNear).toBe(0);
      expect(cleared).toBeGreaterThan(0);
      expect(p.phase, p.why ?? '').toBe('hover');
      expect(ship.crashed).toBeFalsy();
    }, 600000);
  }
});

describe('a save in the air', () => {
  it('a hover at 1.2 bar carries on after a load (pilot and ship from JSON), without dropping her', () => {
    const { jup, ship } = atPort();
    const p = GiantPilot.descend(ship, jup, { bar: 1.2 });
    let t = ship.t;
    while (!p.done && p.phase !== 'hover' && t < T0 + 3 * 3600) p.flyTo((t += 5));
    expect(p.phase).toBe('hover');
    const saved = JSON.parse(JSON.stringify({ ship: ship.snapshot(), pilot: p.snapshot() }));
    // A fresh game: the same world, her ship as saved, the pilot from its section.
    const sys2 = new System(SOL);
    sys2.update(ship.t);
    const jup2 = sys2.get('jupiter');
    const s2 = new Ship(jup2, { ...sys2.get('joveroads').def.elements! }, ship.t);
    s2.restore(saved.ship, (id) => sys2.get(id));
    fitClass(s2, SHIP_CLASSES.tender);
    const p2 = GiantPilot.restore(s2, jup2, saved.pilot);
    expect(p2.phase).toBe('hover');
    let t2 = s2.t;
    for (let k = 0; k < 24; k++) {
      p2.flyTo((t2 += 5));
      p.flyTo(t2);
    }
    expect(s2.crashed).toBeFalsy();
    expect(p2.phase).toBe('hover');
    expect(p2.look.d).toBeLessThan(200);
    // The same flight as had she never been saved.
    expect(Math.hypot(s2.r.x - ship.r.x, s2.r.y - ship.r.y, s2.r.z - ship.r.z)).toBeLessThan(1);
  }, 600000);
});
