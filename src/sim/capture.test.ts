import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { BoulderCatalogue, spinRefusal, type FieldBoulder } from './boulderfield';
import {
  Captures, DELIVER, HAUL_PRICE, cappedStores, deliveryRefusal, dugKg, haulBuyers, haulRun, haulValue, isGone, massNow, newLedger,
  oreLeftT, recordTaken, restoreLedger, rockGrade, rockSite, snapshotLedger, WHOLE_MAX_KG, wholeSaleRefusal, type Haul,
} from './capture';
import { G, GRAPPLE, clampRefusal, moveRock, movedRocks, polePoint, pushRule, restoreMovedRocks, rockMass, unmoveRock } from './grapple';
import { generatedGround } from './landings';
import { MINING_GEAR, mineTo, newMining, startMining, type OreStore } from './mining';
import { Ship, predict } from './ship';
import { SHIP_CLASSES, applyClassLoad, fitClass } from './shipclass';
import { SOL } from './sol';
import { System, type Body } from './system';
import { SurfacePilot } from './surfacepilot';
import { createEconomy, goodById, surfaceSites } from './trade';
import { SUN_MU } from './tug';
import { SectionRegistry, decode, encode, migrate, SAVE_VERSION } from '../save';
import { fleetOfOne } from './fleet';

const T0 = 3.1e8;
const AU = 1.495978707e11;
const HOY = SHIP_CLASSES.hoy;
const cat = new BoulderCatalogue(SOL);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);

const haulOf = (fb: FieldBoulder, kg = fb.boulder.mass): Haul => ({ id: fb.def.id, name: fb.def.name, rock: fb.def.rock!, kg, grade: rockGrade(fb.def) });

describe('a rock sold whole', () => {
  const econ = createEconomy({ credits: 0 });

  it('pays its mass at any yard, and its ore too where a refinery takes that ore', () => {
    const h: Haul = { id: 'x', name: 'x', rock: 'S', kg: 1.234e6, grade: 0.6 };
    const hd = haulValue(econ, 'highdock', h);
    expect(hd.ok).toBe(true);
    expect(hd.ore).toBe(0); // no refinery at High Dock
    expect(hd.credits).toBe(Math.round(HAUL_PRICE.massPerT * 1234));
    const mr = haulValue(econ, 'marsroads', h);
    expect(mr.credits).toBe(Math.round(HAUL_PRICE.massPerT * 1234 + 0.6 * 1234 * goodById('stonyore')!.base));
    // Metal at Mars Roads (smelters), carbon-rich at Port Tranquil; neither the other way round.
    expect(haulValue(econ, 'marsroads', { ...h, rock: 'M' }).ore).toBeCloseTo(0.6 * 1234 * goodById('metalore')!.base, 6);
    expect(haulValue(econ, 'tranquil', { ...h, rock: 'C' }).ore).toBeCloseTo(0.6 * 1234 * goodById('carbonore')!.base, 6);
    expect(haulValue(econ, 'tranquil', { ...h, rock: 'M' }).ore).toBe(0);
    expect(haulValue(econ, 'marsroads', { ...h, rock: 'C' }).ore).toBe(0);
    // Best payer first.
    const b = haulBuyers(econ, ['highdock', 'marsroads', 'tranquil'], { ...h, rock: 'M' });
    expect(b[0].id).toBe('marsroads');
    expect(b.length).toBe(3);
  });

  it('is refused by a station with neither a yard nor a refinery, saying so', () => {
    const sites = surfaceSites();
    const none = sites.map((s) => s.id).filter((id) => !haulValue(econ, id, { id: 'x', name: 'x', rock: 'S', kg: 1e6, grade: 0.5 }).ok);
    expect(none.length).toBeGreaterThan(0);
    expect(haulValue(econ, none[0], { id: 'x', name: 'x', rock: 'S', kg: 1e6, grade: 0.5 }).reason).toMatch(/no yard or refinery/);
  });

  it('is handed over only close alongside and nearly at rest', () => {
    expect(deliveryRefusal(4000, 2, 'Mars Roads')).toBeNull();
    expect(deliveryRefusal(DELIVER.range, DELIVER.speed, 'Mars Roads')).toBeNull();
    expect(deliveryRefusal(DELIVER.range + 1, 1, 'Mars Roads')).toMatch(/^Too far/);
    expect(deliveryRefusal(12e6, 1, 'Mars Roads')).toMatch(/12000 km from Mars Roads/);
    expect(deliveryRefusal(100, DELIVER.speed + 0.1, 'Mars Roads')).toMatch(/^Too fast/);
    expect(deliveryRefusal(NaN, 0, 'x')).toMatch(/^Too far/);
  });

  it('pays well against trading on a near run, but not absurdly (the figures in capture.ts)', () => {
    const run = (rock: 'S' | 'C' | 'M', rockT: number, station: string, d: number, match: number) =>
      haulRun(econ, { rock, grade: 0.6, rockT, distance: d * AU, match, station, t: T0 });
    const erosMars = run('S', 1000, 'marsroads', 0.5, 3000);
    expect(erosMars.days).toBeGreaterThan(120);
    expect(erosMars.days).toBeLessThan(250);
    expect(erosMars.perDay).toBeGreaterThan(2300); // a beginner's trading
    expect(erosMars.perDay).toBeLessThan(6800); // a rich trader's
    const bennu = run('C', 1000, 'tranquil', 0.3, 4000);
    expect(bennu.perDay).toBeGreaterThan(3500);
    expect(bennu.perDay).toBeLessThan(8000);
    // A 10,000 t rock is beyond one hoy's tanks on these runs.
    expect(run('S', 10000, 'marsroads', 0.5, 3000).days).toBe(Infinity);
  });
});

describe('the ledger: rocks gone for good, and mass dug out', () => {
  it('a sold boulder is out of the world for good, through save and load; older saves (no section) have every rock', () => {
    const fb = cat.all[5];
    const sys = new System(SOL);
    const [rock] = sys.add([{ ...fb.def, elements: { ...fb.def.elements! } }]);
    const l = newLedger();
    const caps = new Captures<Body>();
    let removed: Body | null = null;
    caps.add({ name: 'boulders', owns: (b) => !!cat.get(b.def.id), haul: (b) => haulOf(cat.get(b.def.id)!, rockMass(b)), remove: (b) => ((removed = b), sys.remove(b.def.id)) });
    const econ = createEconomy({ credits: 100 });
    const h = caps.haul(rock)!;
    const q = haulValue(econ, 'marsroads', h);
    econ.account.credits += q.credits;
    expect(caps.remove(rock, l, { id: h.id, how: 'sold', t: T0, at: 'marsroads', credits: q.credits, kg: h.kg })).toBe(true);
    expect(removed).toBe(rock);
    expect(sys.has(fb.def.id)).toBe(false);
    expect(econ.account.credits).toBe(100 + q.credits);
    // Through a save's sections, as text.
    const reg = new SectionRegistry();
    let live = l;
    reg.register('rocks', { save: () => snapshotLedger(live), load: (d) => void (live = restoreLedger(d)), reset: () => void (live = newLedger()) });
    const snap = {
      version: SAVE_VERSION, savedAt: 0, t: T0, clockLag: 0, systems: [], ship: new Ship(sys.get('sun'), sys.get('earth').def.elements!, T0).snapshot(),
      carriers: [], berths: [], cross: null, auto: null, docking: null, surface: null, view: { focus: null, dist: 1, yaw: 0, pitch: 0, orbits: true },
      visitors: [], moved: [], fleet: fleetOfOne(), sections: reg.save(),
    };
    const back = decode(encode(snap as never));
    live = newLedger();
    reg.load(back.sections);
    expect(isGone(live, fb.def.id)).toBe(true);
    expect(live.gone[0]).toMatchObject({ id: fb.def.id, how: 'sold', at: 'marsroads', credits: q.credits });
    // The scan for boulders to bring into the world passes it by.
    const p = vec3();
    stateAt(fb.def.elements!, SUN_MU + fb.def.mu, T0, p);
    expect(cat.near(p, T0, 3, 1e9).map((x) => x.fb.def.id)).toContain(fb.def.id);
    expect(cat.near(p, T0, 3, 1e9, (x) => (isGone(live, x.def.id) ? false : null)).map((x) => x.fb.def.id)).not.toContain(fb.def.id);
    // An older save: no rocks section at all, so every rock as made.
    const old = { ...snap, version: 4 } as Record<string, unknown>;
    delete old.sections;
    delete old.fleet;
    const m = migrate(JSON.parse(JSON.stringify(old)));
    expect(m.version).toBe(SAVE_VERSION);
    live = l;
    reg.load(m.sections);
    expect(live.gone).toEqual([]);
    // Junk in the section is dropped, not trusted.
    const j = restoreLedger({ gone: [{ id: 'a', how: 'stolen', t: 1, kg: 1 }, { id: 'b', how: 'mined', t: 1, kg: 5 }], taken: { c: 7, d: -1, b: 3 } });
    expect(j.gone.map((g) => g.id)).toEqual(['b']);
    expect(j.taken).toEqual({ c: 7 });
  });
});

describe('mining a boulder away', () => {
  it('her mass goes down as the ore comes aboard, at mining.ts rates, and at the last tonne she is gone', () => {
    const fb = cat.all.reduce((a, b) => (b.boulder.mass < a.boulder.mass ? b : a)); // the smallest
    const kg0 = fb.boulder.mass;
    const site = rockSite(fb.def, MINING_GEAR)!;
    expect(site).not.toBeNull();
    expect(site.grade).toBe(rockGrade(fb.def));
    // One grade for the whole rock, wherever on it she is clamped.
    expect(rockSite(fb.def, MINING_GEAR)!.key).toBe(rockSite(fb.def, MINING_GEAR)!.key);
    const l = newLedger();
    let kg = kg0, aboard = 0;
    const hold: OreStore = { name: 'hold', room: () => 1e9, put: (_g, t) => void (aboard += t) };
    const st = newMining();
    startMining(st, site, T0);
    const want = oreLeftT(kg0, site.grade);
    expect(want).toBeGreaterThan(5);
    let t = T0;
    for (let k = 0; k < 10000 && oreLeftT(kg, site.grade) >= 1; k++) {
      t += 600;
      const r = mineTo(st, site, t, cappedStores([hold], () => oreLeftT(kg, site.grade)));
      const dug = Math.min(kg, dugKg(r.added, site.grade));
      recordTaken(l, fb.def.id, dug);
      const before = kg;
      kg -= dug;
      expect(kg).toBeLessThanOrEqual(before);
    }
    expect(aboard).toBe(want); // every whole tonne of ore in it, no more
    expect(oreLeftT(kg, site.grade)).toBe(0);
    expect(kg).toBeLessThan(1000 / site.grade); // what is left is less than a tonne of ore's worth
    expect(massNow(l, fb.def.id, kg0)).toBeCloseTo(kg, 3);
    // At the rate the power allows: no faster.
    expect((t - T0) / 3600).toBeGreaterThanOrEqual(want / site.rate - 1e-9);
    expect((t - T0) / 3600).toBeLessThan(want / site.rate + 600 / 3600 + 1e-9);
    // Then it is gone, recorded so.
    const caps = new Captures<string>();
    let out = '';
    caps.add({ name: 'b', owns: (id) => id === fb.def.id, haul: () => haulOf(fb, kg), remove: (id) => void (out = id) });
    caps.remove(fb.def.id, l, { id: fb.def.id, how: 'mined', t, kg });
    expect(out).toBe(fb.def.id);
    expect(isGone(l, fb.def.id)).toBe(true);
    expect(l.taken[fb.def.id]).toBeUndefined();
    // A partly dug rock keeps its lighter mass through the save.
    const l2 = newLedger();
    recordTaken(l2, 'bd-x', 1234.5);
    expect(massNow(restoreLedger(JSON.parse(JSON.stringify(snapshotLedger(l2)))), 'bd-x', 5000)).toBeCloseTo(5000 - 1234.5, 6);
  });
});

/** A boulder (slow enough to follow down) made to come at the Earth from outside its sphere of influence. */
function towardsEarth(closing: number, startSoi = 1.1): { sys: System; rock: Body; fb: FieldBoulder; earth: Body } {
  const ok = cat.all.filter((fb) => !spinRefusal(fb.def, HOY.rcsAccel, HOY.noseTip + GRAPPLE.reach));
  const fb = ok.reduce((a, b) => (Math.abs(Math.log(b.boulder.mass / 1e6)) < Math.abs(Math.log(a.boulder.mass / 1e6)) ? b : a));
  const sys = new System(SOL);
  sys.update(T0);
  const earth = sys.get('earth');
  const u = vec3(earth.relVel.x, earth.relVel.y, earth.relVel.z), m = len(u);
  u.x /= m; u.y /= m; u.z /= m;
  const r = vec3(earth.pos.x + u.x * startSoi * earth.soi, earth.pos.y + u.y * startSoi * earth.soi, earth.pos.z + u.z * startSoi * earth.soi);
  const v = vec3(earth.vel.x - u.x * closing, earth.vel.y - u.y * closing, earth.vel.z - u.z * closing);
  const el = elementsFromState(r, v, SUN_MU + fb.def.mu, T0);
  const [rock] = sys.add([{ ...fb.def, elements: el }]);
  sys.update(T0);
  return { sys, rock, fb, earth };
}

function clampHoy(sys: System, rock: Body): Ship {
  const sun = sys.get('sun');
  const r = vec3(), v = vec3();
  stateAt(rock.def.elements!, rock.orbitMu, T0, r, v);
  r.x += 300; r.y += 500; r.z += 700;
  const ship = new Ship(sun, elementsFromState(r, v, sun.def.mu, T0), T0);
  fitClass(ship, HOY);
  const g = generatedGround(rock.def)!;
  ship.groundOf = (b: Body) => (b === rock ? g : null);
  ship.grapple = GRAPPLE;
  expect(ship.changeFrame(rock)).toBe(true);
  const at = polePoint(rock, g, 1);
  const p = SurfacePilot.clamp(ship, rock, { lat: at.lat, lon: at.lon }, 'axis');
  while (!p.done && !ship.crashed && ship.t < T0 + 12 * 3600) p.flyTo(ship.t + 60);
  expect(p.failed).toBe('');
  expect(ship.landed?.clamped).toBe(true);
  applyClassLoad(ship, HOY, GRAPPLE.mass, rockMass(rock));
  return ship;
}

describe('a pushed rock carried into a planet\'s sphere of influence', () => {
  it('coasting clamped into the Earth\'s sphere, the rock goes round the Earth from there, without a jump; the save keeps it there; letting go leaves it there', () => {
    const { sys, rock, earth } = towardsEarth(1000);
    const ship = clampHoy(sys, rock);
    expect(rock.parent!.def.id).toBe('sun');
    // The drawn path goes into the Earth's sphere too.
    expect(predict(ship).some((p) => p.parent === earth)).toBe(true);
    const prev = vec3();
    sys.update(ship.t);
    Object.assign(prev, rock.pos);
    let jump = 0, crossed = -1;
    for (let k = 0; k < 400 && crossed < 0; k++) {
      const t = ship.t + 900;
      ship.advance(t);
      sys.update(t);
      jump = Math.max(jump, len(vec3(rock.pos.x - prev.x - rock.vel.x * 900, rock.pos.y - prev.y - rock.vel.y * 900, rock.pos.z - prev.z - rock.vel.z * 900)));
      Object.assign(prev, rock.pos);
      if (rock.parent === earth) crossed = k;
    }
    expect(crossed).toBeGreaterThan(0);
    expect(jump).toBeLessThan(2e4); // metres off a straight 900 s step (the Sun's pull bends it ~2.5 km): no frame jump (one would be an AU)
    expect(ship.clampedTo).toBe(rock);
    expect(rock.def.parent).toBe('earth');
    expect(rock.def.parent0).toBe('sun');
    expect(earth.children).toContain(rock);
    expect(sys.get('sun').children).not.toContain(rock);
    const d = len(rock.relPos);
    expect(d).toBeLessThan(earth.soi);
    expect(d).toBeGreaterThan(0.95 * earth.soi);
    // Saved round the Earth, and so restored into a world where it was never moved.
    const moved = movedRocks(sys.bodies);
    expect(moved).toEqual([{ id: rock.def.id, parent: 'earth', el: rock.def.elements }]);
    const sys2 = new System(SOL);
    const [r2] = sys2.add([{ ...cat.get(rock.def.id)!.def, elements: { ...cat.get(rock.def.id)!.def.elements! } }]);
    const find = (id: string) => (sys2.has(id) ? sys2.get(id) : undefined);
    restoreMovedRocks(sys2.bodies, JSON.parse(JSON.stringify(moved)), find);
    expect(r2.parent!.def.id).toBe('earth');
    sys2.update(ship.t + 86400);
    sys.update(ship.t + 86400);
    expect(len(vec3(r2.pos.x - rock.pos.x, r2.pos.y - rock.pos.y, r2.pos.z - rock.pos.z))).toBeLessThan(1);
    // Letting go leaves it round the Earth, on the same rails, a day later and after.
    const el = { ...rock.def.elements! };
    ship.release();
    ship.changeFrame(rock.parent!);
    ship.advance(ship.t + 86400);
    expect(rock.parent).toBe(earth);
    expect(rock.def.elements).toEqual(el);
    // Put back on its own orbit (a load of a save from before), it goes back round the Sun.
    unmoveRock(r2, find);
    expect(r2.parent!.def.id).toBe('sun');
    expect(r2.def.parent0).toBeUndefined();
    expect(r2.def.elements0).toBeUndefined();
    expect(sys2.get('earth').children).not.toContain(r2);
  }, 60000);

  it('pushed across the edge of the Earth\'s sphere mid-burn, the rock changes parent there and the push goes on round the Earth', () => {
    const { sys, rock, earth } = towardsEarth(0, 3);
    const ship = clampHoy(sys, rock);
    const axis = pushRule(rock, ship.landed!, ship.t).axis;
    // Put the pair 2 km outside the Earth's sphere, at rest against the Earth, the Earth straight along her push.
    sys.update(ship.t);
    const k = earth.soi + 2000;
    moveRock(rock, elementsFromState(vec3(earth.pos.x - axis.x * k, earth.pos.y - axis.y * k, earth.pos.z - axis.z * k), { ...earth.vel }, rock.orbitMu, ship.t));
    ship.nodes = [{ t: ship.t + 1, prograde: 0, normal: 0, radial: 0, inertial: vec3(axis.x * 200, axis.y * 200, axis.z * 200), push: true }];
    ship.armed = true;
    const tEnd = ship.t + 600;
    while (ship.t < tEnd) ship.advance(Math.min(tEnd, ship.t + 10));
    expect(ship.burn).toBeNull();
    expect(rock.parent).toBe(earth);
    expect(rock.def.parent0).toBe('sun');
    // 200 m/s towards the Earth, from rest against it.
    const v = vec3();
    stateAt(rock.def.elements!, rock.orbitMu, ship.t, vec3(), v);
    expect(Math.abs(v.x * axis.x + v.y * axis.y + v.z * axis.z - 200)).toBeLessThan(1.5); // (and the Earth's pull for ten minutes: ~0.3 m/s)
  }, 60000);

  it('the mass the rock loses to mining is its GM in the System', () => {
    const fb = cat.all[0];
    const kg = 0.5 * fb.boulder.mass;
    expect(G * kg).toBeCloseTo(fb.def.mu / 2, 12);
  });
});

describe('clamped to a named asteroid (Bennu): clamped, but not for sale whole', () => {
  it('a body the grapple takes that no capture source owns is still a clamped rock, refused sale for its size', () => {
    const sys = new System(SOL);
    const captures = new Captures<ReturnType<System['get']>>();
    captures.add({ name: 'field', owns: (b) => b.def.id.startsWith('boulder:'), haul: () => ({ id: 'x', name: 'x', rock: 'C', kg: 1, grade: 0 }), remove: () => {} });
    for (const id of ['bennu', 'apophis', 'eros', 'phobos']) {
      const b = sys.get(id);
      // The grapple takes it, so the HUD must treat it as a clamped rock...
      expect(clampRefusal(b), id).toBeNull();
      // ... though no capture source sells it whole: the reason is its size, never "not clamped".
      expect(captures.haul(b), id).toBeNull();
      const why = wholeSaleRefusal(b.def.name, rockMass(b));
      expect(rockMass(b), id).toBeGreaterThan(WHOLE_MAX_KG);
      expect(why, id).toMatch(new RegExp(`^${b.def.name} is [\\d,]+ t: far too big to sell whole`));
      expect(why).not.toMatch(/not clamped/i);
    }
    expect(wholeSaleRefusal('Bennu', rockMass(sys.get('bennu')))).toMatch(/^Bennu is 7\d,\d{3},\d{3} t/);
    // Something small that is still no source's: refused, with a reason, not "not clamped".
    expect(wholeSaleRefusal('Pebble', 5e6)).toBe('Pebble is not a rock a station buys whole: dig it for ore instead');
  });
});
