// Taking your own ship back in tow (sim/reclamp.ts): a prize let go of with a
// wrecked drive is a clamp target; the clamp's autopilot latches onto her
// and she rides in tow again, cargo, damage and prize record as they were;
// and letting go says truly how she can be moved.
import { describe, expect, it } from 'vitest';
import { stateAt, vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { SHIP_CLASSES } from './shipclass';
import { Fleet } from './fleet';
import { createEconomy } from './trade';
import { ClampPilot, chooseSpot, clampFace, contactNow, intoHer } from './clamppilot';
import { judgeClampOn } from './boarding';
import { letGoText, latchOwn, ownClampCandidates, ownClampRefusal, wantsClamp, PORT_SOUND } from './reclamp';
import { planSail } from './prize';

const T0 = 8.1e8;

function setup(o: { drive?: number; port?: number } = {}) {
  const sys = new System(SOL);
  sys.update(T0);
  const earth = sys.get('earth');
  const econ = createEconomy({ credits: 0 });
  const el = { a: 7.2e6, e: 0.001, i: 0.4, lan: 0.3, argp: 0, M0: 0, epoch: T0 };
  const ship = new Ship(earth, { ...el }, T0);
  const fleet = new Fleet(ship, () => econ.account, (id) => sys.get(id));
  fleet.reset(ship, 'privateer');
  const ps = new Ship(earth, { ...el }, T0);
  const info = { npc: 'n7', was: 'Kestrel', line: 'Ceres Bulk', seed: 8, t: T0, where: 'Earth', struck: true, prisoners: 12, crewFrom: 's1' };
  const fs = fleet.addPrize('brig', ps, 'Kestrel', info, [{ good: 'alloys', units: 40, paid: 0 }]);
  fs.ship.setParts({ ...fs.ship.parts, drive: o.drive ?? 0, port: o.port ?? 0.1, structure: 0.5 });
  fleet.reload(fs);
  fs.ship.marks = [{ part: 'drive', at: [1, 2, 3], kind: 'burn', size: 2, t: T0 } as never];
  // Her ahead on the same orbit, 400 m on, held; then on the clamp and let go of.
  const p0 = vec3(), v0 = vec3();
  stateAt(el, earth.def.mu, T0, p0, v0);
  const along = vec3(v0.x, v0.y, v0.z), sp = Math.hypot(along.x, along.y, along.z);
  fs.ship.place(earth, vec3(p0.x + (along.x / sp) * 400, p0.y + (along.y / sp) * 400, p0.z + (along.z / sp) * 400), { ...v0 }, T0);
  ship.place(earth, p0, { ...v0 }, T0);
  return { sys, earth, ship, fleet, fs };
}

/** Her pose on her rails (as main.ts fleetPose). */
const poseOf = (fs: { ship: Ship }) => (t: number) => {
  const r = vec3(), v = vec3();
  stateAt(fs.ship.el, fs.ship.parent.def.mu, t, r, v);
  return { r, v, q: fs.ship.q };
};

describe('your own ship adrift as a clamp target', () => {
  it('a released prize with a wrecked drive is a target; the flown ship, a ship in tow, and a sound non-prize are not', () => {
    const { ship, fleet, fs, earth } = setup();
    const range = (x: typeof fs) => Math.hypot(x.ship.r.x - ship.r.x, x.ship.r.y - ship.r.y, x.ship.r.z - ship.r.z);
    expect(fs.ship.accelNow).toBe(0);
    expect(ownClampRefusal(fs, fleet.current, earth)).toBeNull();
    const c = ownClampCandidates(fleet.ships, fleet.current, earth, range);
    expect(c.map((x) => x.fs)).toEqual([fs]);
    expect(c[0].range).toBeGreaterThan(300);
    expect(c[0].range).toBeLessThan(500);
    expect(ownClampCandidates(fleet.ships, fleet.current, earth, range, 100)).toEqual([]);
    expect(ownClampRefusal(fleet.current, fleet.current, earth)).toMatch(/fly/);
    expect(ownClampRefusal(fs, fleet.current, {})).toMatch(/not near/);
    fleet.attachTow(fs, fleet.current, vec3(90, 0, 0), [0, 0, 0, 1], 0);
    expect(ownClampRefusal(fs, fleet.current, earth)).toMatch(/in tow/);
    fleet.releaseTow(fs, 0.3);
    // Not a prize, port and drive sound: dock or fly her instead.
    fs.prize = null;
    fs.ship.setParts({ ...fs.ship.parts, drive: 1, port: 1 });
    fleet.reload(fs);
    expect(wantsClamp(fs)).toBe(false);
    expect(ownClampRefusal(fs, fleet.current, earth)).toMatch(/port and drive both work/);
    // A wrecked port alone is enough.
    fs.ship.setParts({ ...fs.ship.parts, port: PORT_SOUND - 0.01 });
    expect(ownClampRefusal(fs, fleet.current, earth)).toBeNull();
  });

  it('the clamp autopilot latches onto her hull, and she goes back in tow with her cargo, damage, marks and prize record', () => {
    const { ship, fleet, fs } = setup();
    const hull0 = fs.ship.hull, parts0 = { ...fs.ship.parts }, marks0 = JSON.stringify(fs.ship.marks), prize0 = { ...fs.prize };
    const L = SHIP_CLASSES.brig.length, mount = SHIP_CLASSES.privateer.port;
    const pose = poseOf(fs);
    const tip = clampFace(ship, mount).tip;
    const spot = chooseSpot(L, true, fs.ship.parts.port >= PORT_SOUND, intoHer(tip, pose(T0).r, pose(T0).q));
    expect(spot.kind).toBe('hull'); // her port is wrecked
    const pilot = new ClampPilot(ship, fs.name, L, pose, mount, spot, 'clamp', { myLength: SHIP_CLASSES.privateer.length });
    let t = T0, done = false;
    while (t < T0 + 3 * 3600 && !done) { t += 5.3; done = pilot.flyTo(t); }
    expect(done).toBe(true);
    expect(judgeClampOn(contactNow(ship, mount, pose, spot), spot.kind).result).toBe('latched');
    fleet.advance(ship.t);
    const text = latchOwn(fleet, fs, pose(ship.t).r, fs.ship.q);
    expect(text).toMatch(/in tow/);
    expect(fs.tow?.by).toBe(fleet.current.id);
    expect(fs.tow?.port).toBeUndefined();
    expect(fleet.towed(fleet.current)).toEqual([fs]);
    expect(fleet.where(fs)).toMatch(/in tow of/);
    expect(fs.ship.hull).toBeCloseTo(hull0, 9);
    expect(fs.ship.parts).toEqual(parts0);
    expect(JSON.stringify(fs.ship.marks)).toBe(marks0);
    expect(fs.prize).toEqual(prize0);
    expect(fs.stores.hold).toEqual([{ good: 'alloys', units: 40, paid: 0 }]);
    // She rides where she was latched: a burn of yours carries her.
    const d0 = Math.hypot(fs.ship.r.x - ship.r.x, fs.ship.r.y - ship.r.y, fs.ship.r.z - ship.r.z);
    ship.place(ship.parent, { ...ship.r }, vec3(ship.v.x + 5, ship.v.y, ship.v.z), ship.t + 1);
    fleet.advance(ship.t);
    expect(Math.hypot(fs.ship.r.x - ship.r.x, fs.ship.r.y - ship.r.y, fs.ship.r.z - ship.r.z)).toBeCloseTo(d0, 3);
    expect(fs.ship.v.x - ship.v.x).toBeCloseTo(0, 6);
  });
});

describe('letting go: the message tells the truth', () => {
  it('drive and port wrecked: only Clamp on', () => {
    const { fs } = setup();
    const m = letGoText(fs);
    expect(m).toMatch(/Clamp on again to take her back in tow/);
    expect(m).not.toMatch(/port to port|prize crew|fly her/);
    expect(m).toMatch(/her drive gives nothing/);
  });
  it('port sound, drive wrecked: Clamp on or dock port to port, no sailing', () => {
    const { fs } = setup({ port: 0.8 });
    const m = letGoText(fs);
    expect(m).toMatch(/Clamp on again to take her back in tow, or dock port to port with g/);
    expect(m).not.toMatch(/prize crew/);
  });
  it('drive works: a prize crew may sail her', () => {
    const { fs, fleet } = setup({ drive: 1, port: 0.1 });
    fleet.reload(fs);
    expect(fs.ship.accelNow).toBeGreaterThan(0);
    const m = letGoText(fs);
    expect(m).toMatch(/Clamp on again to take her back in tow, or send a prize crew to sail her\)$/);
  });
  it('a prize crew cannot sail her on a dead drive: the reason points to the clamp', () => {
    const { fs, sys } = setup();
    const hd = sys.get('highdock');
    const to = { id: 'highdock', name: 'High Dock', kind: 'station' as const, body: hd, lat: 0, lon: 0, ground: 0, market: null };
    const r = planSail({ id: fs.id, name: fs.name, frame: fs.ship.parent, r: fs.ship.r, v: fs.ship.v, t: T0, accel: fs.ship.accelNow, dvLeft: fs.ship.dvLeft, to });
    expect('reason' in r && r.reason).toMatch(/Clamp on/);
  });
});
