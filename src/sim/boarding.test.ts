// Stage P3 (docs/privateer.md): surrender, the boarding clamp's capture rule,
// boarding fights, prize figures, and the traffic's side (struck from the
// world, berths given back).
import { beforeAll, describe, expect, it } from 'vitest';
import { vec3 } from './kepler';
import { SOL } from './sol';
import { System } from './system';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { addSites, createEconomy } from './trade';
import { Traffic, solPorts } from './traffic';
import { npcSegAt, npcStateIn } from './npcmeet';
import { LooseShips } from './npcloose';
import { Harbours } from './harbour';
import { NPC_CLASSES } from './npcclass';
import { soundParts } from './damage';
import { laserCutRange } from './combat';
import {
  AUTO_STRIKE, Boarding, CLAMP_ON, MAX_ROUNDS, ROUND, TAKE_OVER, boardersFrom, boardingOdds, capsuleOf, hullSpot, judgeClampOn,
  measureClamp, minCrew, portSpot, prizeCargo, prizeValue, strikesAtHail, strikesWhenDisabled, surrenderOdds, towPush,
} from './boarding';
import { cargoAboard, cleanPrize, cleanSail, cleanTow, crewRefusal, handsAboard } from './prize';
import { SHIP_CLASSES } from './shipclass';

const DAY = 86400, YEAR = 365.25 * DAY;
const T0 = 26 * YEAR + 40 * DAY;

let markets: ReturnType<typeof siteMarket>[];
let bases: ReturnType<typeof systemSites>;
beforeAll(() => {
  bases = systemSites({ defs: SOL });
  markets = bases.map((b) => siteMarket(b, SOL));
});
function world(t = T0) {
  const econ = createEconomy();
  addSites(econ, markets);
  const sys = new System(SOL);
  sys.update(t);
  const traffic = new Traffic({ sys, ports: solPorts(sys, [MIDBAY, ...bases]), econ: () => econ, t });
  const loose = new LooseShips(traffic, (id) => sys.get(id));
  return { sys, traffic, loose };
}

const LASERS = { t1: 'laser', t2: 'laser' };
const GUN = { t1: 'coilgun' };

describe('surrender', () => {
  it('a helpless ship always strikes; with no weapons shown none does', () => {
    const parts = soundParts();
    parts.drive = 0;
    expect(surrenderOdds({ parts, driveShare: 0, herAccel: 5, arms: {}, accel: 1, range: 1e6 })).toMatchObject({ odds: 1, helpless: true });
    expect(surrenderOdds({ parts: soundParts(), driveShare: 1, herAccel: 5, arms: {}, accel: 30, range: 100 }).odds).toBe(0);
  });

  it('adds its reasons, each shown, and caps at 0.95', () => {
    const sound = soundParts();
    // Lasers in cutting range only.
    const a = surrenderOdds({ parts: sound, driveShare: 1, herAccel: 5, arms: LASERS, accel: 5, range: laserCutRange() * 0.5 });
    expect(a.odds).toBeCloseTo(0.35, 9);
    expect(a.reasons).toEqual(['your lasers can cut her at this range']);
    // Out of cutting range: they can only blind her.
    expect(surrenderOdds({ parts: sound, driveShare: 1, herAccel: 5, arms: LASERS, accel: 5, range: laserCutRange() * 1.01 }).odds).toBeCloseTo(0.1, 9);
    // The coilgun sure of her, twice her acceleration.
    const b = surrenderOdds({ parts: sound, driveShare: 1, herAccel: 5, arms: GUN, accel: 10, range: 10e3 });
    expect(b.odds).toBeCloseTo(0.4, 9);
    // A half-wrecked hull, radiators cut: capped.
    const hurt = soundParts();
    for (const k of Object.keys(hurt) as (keyof typeof hurt)[]) hurt[k] = 0.3;
    const c = surrenderOdds({ parts: hurt, driveShare: 0.5, herAccel: 5, arms: { ...LASERS, ...GUN, t3: 'coilgun' }, accel: 20, range: 5e3 });
    expect(c.odds).toBe(0.95);
    expect(c.reasons.length).toBe(5);
  });

  it('is a seeded roll per hail: the same answer every time, about the odds over many ships', () => {
    expect(strikesAtHail(7, 12, 0, 0.5)).toBe(strikesAtHail(7, 12, 0, 0.5));
    let yes = 0, auto = 0;
    for (let i = 0; i < 4000; i++) { if (strikesAtHail(1, i, 0, 0.3)) yes++; if (strikesWhenDisabled(1, i)) auto++; }
    expect(yes / 4000).toBeGreaterThan(0.27);
    expect(yes / 4000).toBeLessThan(0.33);
    expect(auto / 4000).toBeCloseTo(AUTO_STRIKE, 1);
    // A refused hail can be answered differently next time.
    const later = [0, 1, 2, 3, 4, 5].map((n) => strikesAtHail(1, 3, n, 0.5));
    expect(new Set(later).size).toBe(2);
  });
});

describe('the boarding clamp', () => {
  const at = vec3(85, 0, 0), n = vec3(1, 0, 0), still = vec3();
  const axis = vec3(-1, 0, 0);
  it('latches within the stated limits, looser than docking', () => {
    const c = measureClamp(vec3(86.5, 0.5, 0), axis, vec3(-0.4, 0.1, 0), at, n, still, 0.2);
    expect(c.gap).toBeCloseTo(1.5, 9);
    expect(c.off).toBeCloseTo(0.5, 9);
    expect(c.closing).toBeCloseTo(0.4, 9);
    expect(judgeClampOn(c, 'port').result).toBe('latched');
    // Docking would have refused 1.5 m and 0.5 m off; the clamp does not.
    expect(CLAMP_ON.gap).toBeGreaterThan(1.2);
    expect(CLAMP_ON.closing).toBeGreaterThan(0.4);
    expect(CLAMP_ON.angle).toBeGreaterThan(6);
  });

  it('refuses, saying why: off the port, too fast, drifting, askew, her turning', () => {
    const j = (tip: [number, number, number], vel: [number, number, number], ax = axis, turn = 0, kind: 'port' | 'hull' = 'port') =>
      judgeClampOn(measureClamp(vec3(...tip), ax, vec3(...vel), at, n, still, turn), kind);
    expect(j([86, 1.5, 0], [0, 0, 0])).toMatchObject({ result: 'refused' });
    expect(j([86, 1.5, 0], [0, 0, 0], axis, 0, 'hull').result).toBe('latched'); // 3 m on a hull
    expect(j([86, 0, 0], [-0.9, 0, 0]).reason).toMatch(/closing/);
    expect(j([86, 0, 0], [-0.2, 0.7, 0]).reason).toMatch(/sideways/);
    const skew = vec3(-Math.cos(0.3), Math.sin(0.3), 0);
    expect(j([86, 0, 0], [0, 0, 0], skew).reason).toMatch(/off square/);
    expect(j([86, 0, 0], [0, 0, 0], axis, 2).reason).toMatch(/turning/);
    expect(j([86, 0, 0], [-2.5, 0, 0]).result).toBe('hard');
    expect(j([95, 0, 0], [0, 0, 0]).result).toBe('clear');
  });

  it('finds her port at her bow and the nearest spot on her hull', () => {
    expect(portSpot(170).pos.x).toBe(85);
    const cap = capsuleOf(170);
    expect(cap.r).toBeCloseTo(11.9, 9);
    const h = hullSpot(cap, vec3(10, 0, 40));
    expect(h.pos).toEqual(vec3(10, 0, cap.r));
    expect(h.n).toEqual(vec3(0, 0, 1));
  });

  it('caps the pair\'s push by the grips, and by the thrusters when the line misses her centre', () => {
    const big = towPush({ thrust: 50e6, shipKg: 900e3, prizeKg: 2600e3, lateral: 0, rcsForce: 1e6, lever: 48 });
    expect(big).toMatchObject({ push: 10e6, limit: 'grips', miss: 0 });
    const off = towPush({ thrust: 50e6, shipKg: 900e3, prizeKg: 2600e3, lateral: 20, rcsForce: 0.2e6, lever: 48 });
    expect(off.limit).toBe('thrusters');
    expect(off.push).toBeCloseTo((0.2e6 * 48) / off.miss, 3);
    expect(towPush({ thrust: 5e6, shipKg: 900e3, prizeKg: 400e3, lateral: 0, rcsForce: 1e6, lever: 48 }).limit).toBe('drive');
  });
});

describe('boarding', () => {
  it('takes a struck ship without a fight in TAKE_OVER s', () => {
    const b = new Boarding({ t0: 100, seed: 1, idx: 3, boarders: 20, defenders: 15, struck: true, hull: 0.7 });
    expect(b.advance(100 + TAKE_OVER - 1)).toBe('fighting');
    expect(b.advance(100 + TAKE_OVER)).toBe('taken');
    expect(b.lost).toBe(0);
    expect(b.herLost).toBe(0);
    expect(boardingOdds({ idx: 3, boarders: 1, defenders: 99, struck: true, hull: 1 }).taken).toBe(1);
  });

  it('is seeded: the same at any step, and back from a snapshot', () => {
    const o = { t0: 0, seed: 99, idx: 5, boarders: 28, defenders: 15, struck: false, hull: 0.8 };
    const a = new Boarding(o), b = new Boarding(o);
    for (let t = 0; t <= MAX_ROUNDS * ROUND; t += 0.37) a.advance(t);
    b.advance(MAX_ROUNDS * ROUND);
    expect(a.result).toBe(b.result);
    expect([a.att, a.def, a.tEnd]).toEqual([b.att, b.def, b.tEnd]);
    expect(a.result).not.toBe('fighting');
    // Mid-fight snapshot.
    const c = new Boarding(o);
    c.advance(3 * ROUND + 1);
    const back = Boarding.from(JSON.parse(JSON.stringify(c.snapshot())));
    expect([back.k, back.att, back.def]).toEqual([c.k, c.att, c.def]);
    back.advance(MAX_ROUNDS * ROUND);
    expect([back.result, back.att, back.def]).toEqual([b.result, b.att, b.def]);
  });

  it('favours numbers and her damage, as the rule says; a privateer\'s party mostly takes a brig', () => {
    // A privateer: 40 crew and 20 prize-crew berths; she keeps a watch.
    const boarders = boardersFrom(60);
    expect(boarders).toBe(45);
    const brig = NPC_CLASSES.brig.crew;
    const strong = boardingOdds({ idx: 1, boarders, defenders: brig, struck: false, hull: 0.6 });
    expect(strong.taken).toBeGreaterThan(0.9);
    expect(strong.scuttled).toBeLessThan(0.1);
    // Few against many: mostly repelled.
    const weak = boardingOdds({ idx: 1, boarders: 6, defenders: 20, struck: false, hull: 1 });
    expect(weak.repelled).toBeGreaterThan(0.8);
    // Her hull's damage helps the boarders.
    const even = (hull: number) => boardingOdds({ idx: 2, boarders: 14, defenders: 14, struck: false, hull }).taken;
    expect(even(0.3)).toBeGreaterThan(even(1));
    // Rounds take tens of seconds; a fight is over within three minutes.
    expect(ROUND * MAX_ROUNDS).toBe(180);
  });

  it('sends no one without a watch', () => {
    expect(boardersFrom(3)).toBe(1);
    expect(boardersFrom(2)).toBe(0);
    expect(new Boarding({ t0: 0, seed: 1, idx: 1, boarders: 0, defenders: 5, struck: false, hull: 1 }).result).toBe('repelled');
  });
});

describe('prizes', () => {
  it('are worth PRIZE_SHARE of the class, scaled by her hull; her cargo less what a damaged hold spilled', () => {
    expect(prizeValue(SHIP_CLASSES.brig.price, 1)).toBe(936000);
    expect(prizeValue(SHIP_CLASSES.brig.price, 0.5)).toBe(468000);
    expect(prizeCargo([{ good: 'metals', units: 100 }, { good: 'water', units: 1 }], 0.5)).toEqual([{ good: 'metals', units: 50, paid: 0 }]);
  });

  it('need enough hands to sail: 40% of her crew', () => {
    expect(minCrew(15)).toBe(6);
    expect(handsAboard(undefined, SHIP_CLASSES.privateer)).toBe(60);
    expect(handsAboard(10, SHIP_CLASSES.brig, 2.5)).toBe(7);
    expect(crewRefusal('Kestrel', 0, SHIP_CLASSES.brig)).toMatch(/needs 6/);
    expect(crewRefusal('Kestrel', 6, SHIP_CLASSES.brig)).toBeNull();
  });

  it('the NPC-only classes are flyable prizes, never sold at yards', () => {
    for (const id of ['brig', 'transport', 'sloop', 'cutter'] as const) {
      expect(SHIP_CLASSES[id].prizeOnly).toBeTruthy();
      expect(SHIP_CLASSES[id].crew).toBe(NPC_CLASSES[id].crew);
    }
  });

  it('saved records are checked on load', () => {
    expect(cleanPrize({ npc: 'n3', t: 5, struck: 1 })).toMatchObject({ npc: 'n3', struck: true, prisoners: 0, crewFrom: null });
    expect(cleanPrize({ t: 5 })).toBeNull();
    expect(cleanTow({ by: 's1', pos: [1, 2, 3], q: [0, 0, 0, 1] })).toMatchObject({ lateral: 0 });
    expect(cleanTow({ by: 's1', pos: [1, 2], q: [0, 0, 0, 1] })).toBeNull();
    expect(cleanSail({ to: 'x' })).toBeNull();
  });
});

describe('the traffic\'s side', () => {
  it('a taken ship leaves the world for good; a ship in port gives her berth back', () => {
    const { sys, traffic, loose } = world();
    const hb = new Harbours(traffic);
    hb.setActive(['highdock'], T0);
    const h = hb.harbour('highdock');
    // A ship at her berth now (the middle of her time at it).
    const u = h.uses.flat().find((x) => x.stay && x.t1 - x.t0 > 100 && x.t1 < Infinity)!;
    expect(u).toBeTruthy();
    const st = u.stay!;
    const s = st.ship, t = (u.t0 + u.t1) / 2;
    const k = st.alloc!.berth;
    expect(h.usedBy(k, t + 1, t + 2)).toBe(st);
    const w = traffic.where(s, t);
    const cargo = cargoAboard(traffic, s, t);
    loose.heaveTo(s, t, w.frame, w.r, vec3(), 'test');
    expect(loose.get(s)!.struck(t)).toBe(true);
    expect(loose.take(s, t)).toBeTruthy();
    expect(hb.release(s, t)).toBeGreaterThan(0);
    expect(h.usedBy(k, t + 1, t + 2)).toBeNull();
    expect(traffic.present(s, t)).toBe(false);
    expect(traffic.present(s, t - 1)).toBe(true);
    expect(Number.isNaN(traffic.where(s, t + 10).r.x)).toBe(true);
    expect(traffic.queuedFor(s)).toEqual([]);
    expect(loose.get(s)).toBeNull();
    // Cargo: what she was loading for her next passage (or carrying).
    expect(Array.isArray(cargo)).toBe(true);
    sys.update(t);
  });

  it('a struck ship under way holds still and her cargo is the voyage\'s', () => {
    const { traffic, loose } = world();
    let found: { s: ReturnType<typeof traffic.byId>; t: number } | null = null;
    for (let k = 0; k < 40 && !found; k++) {
      const t = T0 + k * DAY;
      for (const s of traffic.ships) {
        const seg = npcSegAt(traffic, s, t);
        if (seg && seg.k === 'arc') { found = { s, t }; break; }
      }
    }
    const s = found!.s!, t = found!.t;
    const n = traffic.slotAt(s, t);
    const v = [n, n - 1, n + 1].map((x) => traffic.voyage(s, x)).find((x) => x && t >= x.timing.depart && t < x.timing.arrive)!;
    expect(cargoAboard(traffic, s, t)).toEqual(v.cargo.map((l) => ({ good: l.good, units: l.units })));
    const seg = npcSegAt(traffic, s, t)!;
    const { r, v: vel } = npcStateIn(seg, t);
    const ls = loose.heaveTo(s, t, seg.frame, r, vel);
    expect(ls.burning(t + 1)).toBe(false);
    const q0 = ls.attitude(t + 5).q, q1 = ls.attitude(t + 500).q;
    expect(q1).toEqual(q0);
    expect(ls.attitude(t + 5).phase).toBe('struck, hove to');
    expect(loose.damaged(s, t + 10)).toBe(false); // struck: her drive stays cut, not "disabled" anew
    expect(ls.shareAt(t + 20)).toBe(0);
  });
});
