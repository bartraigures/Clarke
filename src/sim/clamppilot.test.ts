// The boarding clamp's autopilot (stage P3): from a few hundred metres off a
// struck brig, round to her port's side if need be, and onto it under the
// capture rule; and onto her hull when she has not struck.
import { describe, expect, it } from 'vitest';
import { stateAt, vec3, type Elements } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { ClampPilot, chooseSpot, contactNow, intoHer } from './clamppilot';
import { judgeClampOn, judgeShipDock, measureClamp } from './boarding';
import { qrotate, type Quat } from './quat';
import { lookAlong } from './npcloose';
import { CAPTURE } from './docking';
import { Fleet } from './fleet';
import { createEconomy } from './trade';

const T0 = 8.1e8;

function setup(behind: boolean, struck: boolean) {
  const sys = new System(SOL);
  sys.update(T0);
  const earth = sys.get('earth');
  const el: Elements = { a: 7.2e6, e: 0.001, i: 0.4, lan: 0.3, argp: 0, M0: 0, epoch: T0 };
  // The brig: on that orbit, her bow turned 40 deg off her motion, held.
  const q: Quat = [0, 0, Math.sin(0.35), Math.cos(0.35)];
  const pose = (t: number) => { const r = vec3(), v = vec3(); stateAt(el, earth.def.mu, t, r, v); return { r, v, q }; };
  const p0 = pose(T0);
  const ship = new Ship(earth, { ...el }, T0);
  fitClass(ship, SHIP_CLASSES.privateer);
  // The privateer some hundreds of metres off: ahead of her bow, or behind her stern.
  const bow = vec3(Math.cos(0.7), Math.sin(0.7), 0);
  const k = behind ? -400 : 300;
  ship.place(earth, vec3(p0.r.x + bow.x * k + 30, p0.r.y + bow.y * k, p0.r.z + bow.z * k + 20), { ...p0.v }, T0);
  const L = SHIP_CLASSES.brig.length;
  const mount = SHIP_CLASSES.privateer.port;
  const spot = chooseSpot(L, struck, true, intoHer(ship.r, p0.r, q));
  return { ship, pose, mount, spot, L };
}

describe('the clamp autopilot', () => {
  for (const [behind, struck] of [[false, true], [true, true], [false, false]] as const) {
    it(`latches onto her ${struck ? 'port' : 'hull'} from ${behind ? 'astern' : 'ahead'} within the rule`, () => {
      const { ship, pose, mount, spot, L } = setup(behind, struck);
      expect(spot.kind).toBe(struck ? 'port' : 'hull');
      const pilot = new ClampPilot(ship, 'Kestrel', L, pose, mount, spot);
      let t = T0, done = false;
      while (t < T0 + 3 * 3600 && !done) { t += 7.3; done = pilot.flyTo(t); }
      expect(pilot.stuck).toBeNull();
      expect(done).toBe(true);
      expect(pilot.bumps).toBe(0);
      const c = contactNow(ship, mount, pose, spot);
      expect(judgeClampOn(c, spot.kind).result).toBe('latched');
      expect(t - T0).toBeLessThan(2 * 3600);
    });
  }
});

describe('ship to ship, port to port', () => {
  it('the docking autopilot latches onto a moving port (a coasting ship turning with her orbit) under the docking rule', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const earth = sys.get('earth');
    const el: Elements = { a: 6.9e6, e: 0.002, i: 0.5, lan: 0.1, argp: 0, M0: 0, epoch: T0 };
    // Her nose along her motion: her port turns with her orbit (about 0.06 deg/s here).
    const pose = (t: number) => { const r = vec3(), v = vec3(); stateAt(el, earth.def.mu, t, r, v); return { r, v, q: lookAlong(v) }; };
    const p0 = pose(T0);
    const ship = new Ship(earth, { ...el }, T0);
    fitClass(ship, SHIP_CLASSES.packet);
    const ax = qrotate(p0.q, vec3(1, 0, 0), vec3());
    ship.place(earth, vec3(p0.r.x + ax.x * 600 + 40, p0.r.y + ax.y * 600, p0.r.z + ax.z * 600 - 30), { ...p0.v }, T0);
    const spot = { kind: 'port' as const, pos: { ...SHIP_CLASSES.brig.port.pos }, n: { ...SHIP_CLASSES.brig.port.axis } };
    const mount = SHIP_CLASSES.packet.port;
    const pilot = new ClampPilot(ship, 'Kestrel', SHIP_CLASSES.brig.length, pose, mount, spot, 'dock');
    let t = T0, done = false;
    while (t < T0 + 3 * 3600 && !done) { t += 5.1; done = pilot.flyTo(t); }
    expect(pilot.stuck).toBeNull();
    expect(done).toBe(true);
    const c = contactNow(ship, mount, pose, spot);
    expect(judgeShipDock(c).result).toBe('latched');
    expect(Math.hypot(Math.max(0, c.gap), c.off)).toBeLessThanOrEqual(CAPTURE.reach);
    expect(Math.hypot(c.closing, c.side)).toBeLessThanOrEqual(CAPTURE.speed);
  });

  it('the docking rule is the stations\' latches, tighter than the clamp', () => {
    const at = vec3(85, 0, 0), n = vec3(1, 0, 0), still = vec3(), axis = vec3(-1, 0, 0);
    const m = (tip: [number, number, number], vel: [number, number, number], turn = 0) => measureClamp(vec3(...tip), axis, vec3(...vel), at, n, still, turn);
    expect(judgeShipDock(m([86, 0.3, 0], [-0.2, 0, 0])).result).toBe('latched');
    expect(judgeShipDock(m([86, 0.5, 0], [-0.5, 0, 0])).reason).toMatch(/m\/s/);
    expect(judgeClampOn(m([86, 0.5, 0], [-0.5, 0, 0]), 'port').result).toBe('latched');
    expect(judgeShipDock(m([85.5, 1.5, 0], [0, 0, 0])).reason).toMatch(/off her port/);
    expect(judgeShipDock(m([85.5, 0, 0], [0, 0, 0], 1)).reason).toMatch(/turning/);
    expect(judgeShipDock(m([85.5, 0, 0], [-3, 0, 0])).result).toBe('hard');
  });

  it('two of your ships docked fly as one, and undock apart', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const earth = sys.get('earth');
    const econ = createEconomy({ credits: 1e7 });
    const ship = new Ship(earth, { a: 7e6, e: 0.001, i: 0.2, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id));
    const hd = sys.get('highdock');
    Fleet.dockAt(ship, hd, fleet.freePort(hd)!);
    const q = fleet.buy('hoy', hd, T0, true);
    expect(q.ok).toBe(true);
    const hoy = fleet.ships[q.index!];
    ship.undock(vec3());
    ship.place(earth, vec3(7e6, 0, 0), vec3(0, Math.sqrt(earth.def.mu / 7e6), 0), T0);
    const accel0 = ship.accel;
    // Her port against the Packet's: 60 m ahead, turned to face her.
    fleet.attachTow(hoy, fleet.current, vec3(60, 0, 0), [0, 0, 1, 0], 0, true);
    expect(fleet.where(hoy)).toMatch(/docked with/);
    expect(ship.accel).toBeLessThan(accel0); // the pair's mass on her drive
    expect(fleet.switchTo(fleet.ships.indexOf(hoy))).toMatch(/undock first/);
    // A burn: the hoy goes with her.
    ship.place(earth, vec3(7e6, 0, 0), vec3(10, Math.sqrt(earth.def.mu / 7e6), 0), T0 + 1);
    fleet.advance(T0 + 1);
    expect(hoy.ship.v.x).toBeCloseTo(10, 6);
    expect(hoy.ship.r.x).toBeCloseTo(7e6 + 60, 3);
    fleet.releaseTow(hoy, 0.3);
    expect(hoy.tow).toBeNull();
    expect(ship.accel).toBeCloseTo(accel0, 9);
    expect(hoy.ship.v.x - ship.v.x).toBeCloseTo(0.3, 6);
    // Saved and back: the docked state kept.
    fleet.attachTow(hoy, fleet.current, vec3(60, 0, 0), [0, 0, 1, 0], 0, true);
    const snap = JSON.parse(JSON.stringify(fleet.snapshot()));
    expect(snap.ships[1].tow.port).toBe(true);
  });
});

describe('a prize in the fleet', () => {
  it('takes a prize crew, is refused when short-handed, saves and loads, and sells at the court', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const earth = sys.get('earth'), hd = sys.get('highdock');
    const econ = createEconomy({ credits: 0 });
    const ship = new Ship(earth, { a: 7e6, e: 0.001, i: 0.2, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id));
    fleet.reset(ship, 'privateer');
    const ps = new Ship(earth, { a: 7e6, e: 0.001, i: 0.2, lan: 0, argp: 0, M0: 0.0001, epoch: T0 }, T0);
    const info = { npc: 'n7', was: 'Kestrel', line: 'Ceres Bulk', seed: 8, t: T0, where: 'Earth', struck: true, prisoners: 12, crewFrom: 's1' };
    const fs = fleet.addPrize('brig', ps, 'Kestrel', info, [{ good: 'alloys', units: 40, paid: 0 }]);
    ps.setParts({ ...ps.parts, structure: 0.5 });
    const i = fleet.ships.indexOf(fs);
    expect(fleet.handsOf(fs)).toBe(0);
    expect(fleet.switchTo(i)).toMatch(/needs 6/);
    expect(fleet.sendCrew(fleet.current, fs, 6)).toBeNull();
    expect(fleet.handsOf(fs)).toBe(6);
    expect(fleet.handsOf(fleet.current)).toBe(54);
    expect(fleet.sendCrew(fleet.current, fs, 50)).toMatch(/must keep 16/);
    // In tow: her mass on the privateer's drive.
    const a0 = ship.accel;
    fleet.attachTow(fs, fleet.current, vec3(90, 0, 0), [0, 0, 0, 1], 0);
    expect(ship.accel).toBeLessThan(a0);
    // Saved and back.
    const snap = JSON.parse(JSON.stringify(fleet.snapshot()));
    const f2 = new Fleet(ship, () => econ.account, (id) => sys.get(id));
    f2.restore(snap, ship);
    const back = f2.ships[i];
    expect(back.prize).toMatchObject({ npc: 'n7', struck: true, prisoners: 12 });
    expect(f2.handsOf(back)).toBe(6);
    expect(back.tow?.by).toBe('s1');
    expect(back.stores.hold).toEqual([{ good: 'alloys', units: 40, paid: 0 }]);
    // The court: not with cargo aboard; then 60% of the class's price times her hull; her prize crew go home.
    expect(fleet.sellPrize(i, hd, true).reason).toMatch(/cargo/);
    fs.stores.hold = [];
    expect(fleet.sellPrize(i, hd, false).reason).toMatch(/not at/);
    const hull = fs.ship.hull;
    const r = fleet.sellPrize(i, hd, true);
    expect(r.ok).toBe(true);
    expect(r.credits).toBe(Math.round(0.6 * SHIP_CLASSES.brig.price * hull));
    expect(econ.account.credits).toBe(r.credits);
    expect(fleet.ships.length).toBe(1);
    expect(fleet.handsOf(fleet.current)).toBe(60);
    expect(ship.accel).toBeCloseTo(a0, 9);
  });
});
