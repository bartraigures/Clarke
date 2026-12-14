// The boarding clamp's autopilot (stage P3): from a few hundred metres off a
// struck brig, round to her port's side if need be, and onto it under the
// capture rule; and onto her hull when she has not struck.
import { describe, expect, it } from 'vitest';
import { stateAt, vec3, type Elements, type Vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { ClampPilot, STOP_MARGIN, chooseSpot, contactNow, intoHer } from './clamppilot';
import { hullFor } from './hulls';
import { CLAMP_ON, capsuleOf, judgeClampOn, judgeShipDock, measureClamp } from './boarding';
import { qrotate, type Quat } from './quat';
import { lookAlong } from './npcloose';
import { CAPTURE } from './docking';
import { Fleet } from './fleet';
import { createEconomy } from './trade';
import { stationPorts, undock } from './docking';
import { collide, stationClearance } from './collision';
import { stationState } from './nearhop';
import { mooring, stationGeo } from './porttrack';

const T0 = 8.1e8;

function setup(behind: boolean, struck: boolean, far = 0) {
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
  const k = far || (behind ? -400 : 300);
  ship.place(earth, vec3(p0.r.x + bow.x * k + 30, p0.r.y + bow.y * k, p0.r.z + bow.z * k + 20), { ...p0.v }, T0);
  const L = SHIP_CLASSES.brig.length;
  const mount = SHIP_CLASSES.privateer.port;
  const spot = chooseSpot(L, struck, true, intoHer(ship.r, p0.r, q));
  return { ship, pose, mount, spot, L };
}

/** Least distance between two segments (a0-a1, b0-b1), m (sampled finely: enough for a test). */
function segGap(a0: Vec3, a1: Vec3, b0: Vec3, b1: Vec3): number {
  let best = Infinity;
  for (let i = 0; i <= 40; i++) {
    const p = vec3(a0.x + ((a1.x - a0.x) * i) / 40, a0.y + ((a1.y - a0.y) * i) / 40, a0.z + ((a1.z - a0.z) * i) / 40);
    for (let j = 0; j <= 40; j++) {
      const q = vec3(b0.x + ((b1.x - b0.x) * j) / 40, b0.y + ((b1.y - b0.y) * j) / 40, b0.z + ((b1.z - b0.z) * j) / 40);
      best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
    }
  }
  return best;
}
/** Her axis as a segment (centre +- half her length along her +x). */
const axisOf = (r: Vec3, q: Quat, L: number): [Vec3, Vec3] => {
  const x = qrotate(q, vec3(L / 2, 0, 0), vec3());
  return [vec3(r.x - x.x, r.y - x.y, r.z - x.z), vec3(r.x + x.x, r.y + x.y, r.z + x.z)];
};

describe('the clamp autopilot', () => {
  for (const [behind, struck] of [[false, true], [true, true], [false, false]] as const) {
    it(`latches onto her ${struck ? 'port' : 'hull'} from ${behind ? 'astern' : 'ahead'} within the rule, her whole hull clear of the other's on the way`, () => {
      const { ship, pose, mount, spot, L } = setup(behind, struck);
      expect(spot.kind).toBe(struck ? 'port' : 'hull');
      const myL = SHIP_CLASSES.privateer.length;
      const pilot = new ClampPilot(ship, 'Kestrel', L, pose, mount, spot, 'clamp', { myLength: myL });
      let t = T0, done = false, least = Infinity, fastNear = 0;
      const herR = capsuleOf(L).r, myR = capsuleOf(myL).r;
      while (t < T0 + 3 * 3600 && !done) {
        t += 7.3;
        done = pilot.flyTo(t);
        const her = pose(ship.t);
        const g = segGap(...axisOf(ship.r, ship.q, myL), ...axisOf(her.r, her.q, L));
        if (pilot.phase !== 'final' && !done) least = Math.min(least, g);
        if (g < herR + myR + 20) fastNear = Math.max(fastNear, Math.hypot(ship.v.x - her.v.x, ship.v.y - her.v.y, ship.v.z - her.v.z));
      }
      expect(least).toBeGreaterThan(herR + myR);
      expect(fastNear).toBeLessThan(CLAMP_ON.hard);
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
    const pilot = new ClampPilot(ship, 'Kestrel', SHIP_CLASSES.brig.length, pose, mount, spot, 'dock', { myLength: SHIP_CLASSES.packet.length });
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

describe('the clamp autopilot keeps clear of other things', () => {
  it('goes round a station lying between her and the spot, and stays wide of it', () => {
    const { ship, pose, mount, spot, L } = setup(false, true, 3000);
    const p0 = pose(T0);
    // A station of 300 m reach half-way between: it rides her orbit (a fixed offset from her).
    const mid = vec3((ship.r.x - p0.r.x) / 2, (ship.r.y - p0.r.y) / 2, (ship.r.z - p0.r.z) / 2);
    const st = (t: number) => { const h = pose(t); return vec3(h.r.x + mid.x, h.r.y + mid.y, h.r.z + mid.z); };
    const myL = SHIP_CLASSES.privateer.length;
    const pilot = new ClampPilot(ship, 'Kestrel', L, pose, mount, spot, 'clamp', { myLength: myL, avoid: (t) => [{ pos: st(t), r: 300, name: 'High Dock' }] });
    let t = T0, done = false, least = Infinity, said = false;
    while (t < T0 + 4 * 3600 && !done) {
      t += 4.1;
      done = pilot.flyTo(t);
      const c = st(ship.t);
      least = Math.min(least, Math.hypot(ship.r.x - c.x, ship.r.y - c.y, ship.r.z - c.z));
      if (pilot.status.includes('round High Dock')) said = true;
    }
    expect(done).toBe(true);
    expect(said).toBe(true);
    expect(least).toBeGreaterThan(300 + myL / 2);
  });
});

describe('the clamp autopilot from a station port', () => {
  // The case seen in the browser: the privateer just undocked from High Dock (5 s off her port at 0.2 m/s),
  // the struck brig moored in the roads on the station's far side, about 4.6 km off; flown in frames as at warp x10
  // and x100, with the station's collision check (sim/collision.ts collide) after every frame as the game does.
  const cases: [number, number, number][] = [[0, 0, 10], [3, 1, 100], [14, 2, 10], [20, 3, 100]];
  for (const [portIx, pick, warp] of cases) {
    it(`port ${portIx + 1}, mooring on the far side (${pick}), warp x${warp}: backs out, goes round High Dock, latches, never touches it`, () => {
      const sys = new System(SOL);
      sys.update(T0);
      const earth = sys.get('earth'), hd = sys.get('highdock');
      const ship = new Ship(earth, { ...hd.def.elements! }, T0);
      fitClass(ship, SHIP_CLASSES.privateer);
      const port = stationPorts(hd)[portIx];
      Fleet.dockAt(ship, hd, port);
      sys.update(T0);
      undock(ship);
      ship.advance(T0 + 5);
      const st = (t: number) => stationState(hd, t);
      // Moorings on the far side of the station from her port, the pick-th farthest about 4-6 km off.
      const geo = stationGeo(hd);
      const far = geo.moorDirs.map((_, m) => mooring(geo, m).M)
        .map((M) => ({ M, d: Math.hypot(M.x - port.pos.x, M.y - port.pos.y, M.z - port.pos.z) }))
        .sort((a, b) => b.d - a.d);
      const M = far[pick * 3].M;
      const q = lookAlong(vec3(0.3, 1, -0.2));
      const pose = (t: number) => { const s = st(t); return { r: vec3(s.r.x + M.x, s.r.y + M.y, s.r.z + M.z), v: { ...s.v }, q }; };
      const L = SHIP_CLASSES.brig.length, myL = SHIP_CLASSES.privateer.length;
      const p0 = pose(ship.t);
      const range0 = Math.hypot(p0.r.x - ship.r.x, p0.r.y - ship.r.y, p0.r.z - ship.r.z);
      expect(range0).toBeGreaterThan(4000);
      const mount = SHIP_CLASSES.privateer.port;
      const spot = chooseSpot(L, true, true, intoHer(ship.r, p0.r, q));
      const pilot = new ClampPilot(ship, 'City of Bullialdus', L, pose, mount, spot, 'clamp', { myLength: myL });
      let t = ship.t, done = false, hits = 0, least = Infinity, status = '', sawOut = false, sawRound = false, outFor = 0;
      const frame = warp / 60;
      while (t < T0 + 3 * 3600 && !done && !ship.crashed) {
        t += frame;
        done = pilot.flyTo(t);
        if (!status) status = pilot.status;
        if (pilot.status.includes('backing out from High Dock')) sawOut = true;
        if (pilot.status.includes('round High Dock')) sawRound = true;
        if (collide(ship, hd)) hits++;
        if (sawOut && pilot.phase !== 'out' && pilot.phase !== 'final' && !done) outFor = outFor || ship.t - T0;
        if (outFor) least = Math.min(least, stationClearance(hd, ship.r.x - st(ship.t).r.x, ship.r.y - st(ship.t).r.y, ship.r.z - st(ship.t).r.z, ship.t));
      }
      expect(status).not.toBe('');
      expect(hits).toBe(0);
      expect(ship.hull).toBe(1);
      expect(pilot.stuck).toBeNull();
      expect(done).toBe(true);
      expect(sawOut).toBe(true);
      expect(sawRound).toBe(true);
      expect(outFor).toBeLessThan(300); // backed out to the margin in a few minutes
      expect(least).toBeGreaterThan(300); // and never back within 300 m of the structure after that
      expect(t - T0).toBeLessThan(3600);
    });
  }

  for (const [from, to] of [[0, 6], [2, 18]] as const) {
    it(`port ${from + 1} to a brig struck close in on port ${to + 1}'s line: latches without touching the station`, () => {
      const sys = new System(SOL);
      sys.update(T0);
      const earth = sys.get('earth'), hd = sys.get('highdock');
      const ship = new Ship(earth, { ...hd.def.elements! }, T0);
      fitClass(ship, SHIP_CLASSES.privateer);
      const ports = stationPorts(hd);
      Fleet.dockAt(ship, hd, ports[from]);
      undock(ship);
      ship.advance(T0 + 5);
      const P = ports[to], q = lookAlong(vec3(-P.axis.x, -P.axis.y, -P.axis.z)); // bow in, as she came
      const M = vec3(P.pos.x + P.axis.x * 350, P.pos.y + P.axis.y * 350, P.pos.z + P.axis.z * 350);
      const pose = (t: number) => { const s = stationState(hd, t); return { r: vec3(s.r.x + M.x, s.r.y + M.y, s.r.z + M.z), v: { ...s.v }, q }; };
      const L = SHIP_CLASSES.brig.length;
      const spot = chooseSpot(L, true, true, intoHer(ship.r, pose(ship.t).r, q));
      const pilot = new ClampPilot(ship, 'Kestrel', L, pose, SHIP_CLASSES.privateer.port, spot, 'clamp', { myLength: SHIP_CLASSES.privateer.length });
      let t = ship.t, done = false, hits = 0;
      while (t < T0 + 3 * 3600 && !done && !ship.crashed) {
        t += 100 / 60;
        done = pilot.flyTo(t);
        const h = collide(ship, hd);
        if (h) hits++;
      }
      expect(hits).toBe(0);
      expect(ship.hull).toBe(1);
      expect(pilot.stuck).toBeNull();
      expect(done).toBe(true);
    });
  }
});

// Browser bug of 2026-12-14: docking started at 750 m while the rendezvous autopilot still closed fast drove the
// Packet into the other ship and wrecked both. Now she brakes first (nose against the motion, main drive and
// thrusters), never closes on her hull faster than she can stop, and refuses outright if no stop is short enough.
describe('started while closing fast', () => {
  function fast(closing: number, noseAway: boolean, rule: 'dock' | 'clamp' = 'dock') {
    const sys = new System(SOL);
    sys.update(T0);
    const earth = sys.get('earth');
    const el: Elements = { a: 6.9e6, e: 0.002, i: 0.5, lan: 0.1, argp: 0, M0: 0, epoch: T0 };
    const pose = (t: number) => { const r = vec3(), v = vec3(); stateAt(el, earth.def.mu, t, r, v); return { r, v, q: lookAlong(v) }; };
    const p0 = pose(T0);
    const ship = new Ship(earth, { ...el }, T0);
    fitClass(ship, SHIP_CLASSES.packet);
    const ax = qrotate(p0.q, vec3(1, 0, 0), vec3());
    // 750 m out ahead of her bow (a little off her line), closing on her straight.
    ship.place(earth, vec3(p0.r.x + ax.x * 750 + 25, p0.r.y + ax.y * 750, p0.r.z + ax.z * 750 - 15), vec3(p0.v.x - ax.x * closing, p0.v.y - ax.y * closing, p0.v.z - ax.z * closing), T0);
    // Nose away from her (as a braking burn leaves her) or towards her.
    ship.q = noseAway ? lookAlong(ax) : lookAlong(vec3(-ax.x, -ax.y, -ax.z));
    ship.setFree(true);
    const L = SHIP_CLASSES.brig.length;
    const spot = rule === 'dock' ? { kind: 'port' as const, pos: { ...SHIP_CLASSES.brig.port.pos }, n: { ...SHIP_CLASSES.brig.port.axis } } : chooseSpot(L, false, true, intoHer(ship.r, p0.r, p0.q));
    const mount = SHIP_CLASSES.packet.port;
    const pilot = new ClampPilot(ship, 'Kestrel', L, pose, mount, spot, rule, { myLength: SHIP_CLASSES.packet.length, herHull: hullFor('brig') });
    return { ship, pose, pilot, mount, spot };
  }

  for (const [closing, noseAway, rule] of [[40, true, 'dock'], [60, true, 'dock'], [8, false, 'dock'], [30, true, 'clamp']] as const) {
    it(`${rule === 'dock' ? 'docks' : 'clamps on'} from 750 m closing at ${closing} m/s, nose ${noseAway ? 'away from' : 'towards'} her: brakes first, never touches her hull, no hull lost`, () => {
      const { ship, pose, pilot, mount, spot } = fast(closing, noseAway, rule);
      expect(pilot.stuck).toBeNull();
      let t = T0, done = false, least = Infinity, braked = false;
      while (t < T0 + 3 * 3600 && !done && !ship.crashed) {
        t += 0.5;
        done = pilot.flyTo(t);
        if (pilot.phase === 'brake') braked = true;
        if (pilot.phase !== 'final' && !done) least = Math.min(least, pilot.gapAt(ship.r, pose(ship.t)).clear);
      }
      expect(braked).toBe(closing > 10);
      expect(ship.crashed).toBe(false);
      expect(ship.hull).toBe(1);
      expect(least).toBeGreaterThan(STOP_MARGIN);
      expect(pilot.stuck).toBeNull();
      expect(done).toBe(true);
      expect(pilot.bumps).toBe(0);
      const c = contactNow(ship, mount, pose, spot);
      expect((rule === 'dock' ? judgeShipDock(c) : judgeClampOn(c, spot.kind)).result).toBe('latched');
      expect(ship.controls.main).toBe(0);
    });
  }

  it('refuses when no stop is short enough (nose towards her at 40 m/s from 750 m), leaving her controls and burn alone', () => {
    const { ship, pilot } = fast(40, false);
    expect(pilot.stuck).toMatch(/too fast to stop short of her/);
    expect(pilot.stuck).toMatch(/40 m\/s/);
    expect(pilot.flyTo(T0 + 10)).toBe(false);
    expect(ship.t).toBe(T0); // nothing flown
  });

  it('takes over from a burn in progress (the autopilot\'s) when she can stop', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const earth = sys.get('earth');
    const el: Elements = { a: 6.9e6, e: 0.002, i: 0.5, lan: 0.1, argp: 0, M0: 0, epoch: T0 };
    const pose = (t: number) => { const r = vec3(), v = vec3(); stateAt(el, earth.def.mu, t, r, v); return { r, v, q: lookAlong(v) }; };
    const p0 = pose(T0);
    const ship = new Ship(earth, { ...el }, T0);
    fitClass(ship, SHIP_CLASSES.packet);
    ship.place(earth, vec3(p0.r.x + 2000, p0.r.y, p0.r.z), { ...p0.v }, T0);
    ship.burn = { dir: vec3(1, 0, 0), remaining: 50 };
    ship.armed = true;
    const spot = { kind: 'port' as const, pos: { ...SHIP_CLASSES.brig.port.pos }, n: { ...SHIP_CLASSES.brig.port.axis } };
    const pilot = new ClampPilot(ship, 'Kestrel', SHIP_CLASSES.brig.length, pose, SHIP_CLASSES.packet.port, spot, 'dock', { myLength: SHIP_CLASSES.packet.length });
    expect(pilot.stuck).toBeNull();
    expect(ship.burn).toBeNull();
    expect(ship.armed).toBe(false);
  });
});
