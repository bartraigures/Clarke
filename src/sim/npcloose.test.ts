// Stage P2 (docs/privateer.md): a ship fired on flees off her timetable for
// good; her future events go from the traffic's queue; disabled, she drifts
// as a derelict stand-in; and it all comes back from a save.
import { beforeAll, describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { SOL } from './sol';
import { System } from './system';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { addSites, createEconomy } from './trade';
import { Traffic, solPorts, type NpcShip } from './traffic';
import { isNpcBody, npcGoal, npcSegAt, npcStateIn } from './npcmeet';
import { FLEE_BURN, LooseShips, npcDriveShare, npcLayout } from './npcloose';
import { hullFor } from './hulls';
import { packMarks } from './hitmarks';
import { qrotate } from './quat';
import { NPC_CLASSES } from './npcclass';
import { NearField } from './nearfield';
import { Fight, presentedSize, type CombatTarget, type HeatPort } from './combat';
import { hullOf, soundParts } from './damage';

const DAY = 86400, YEAR = 365.25 * DAY;
const T0 = 26 * YEAR + 40 * DAY;
const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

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

/** A ship coasting round Earth at some time from T0 on, with an arrival still to come. */
function coasting(traffic: Traffic): { s: NpcShip; t: number } {
  for (let k = 0; k < 60; k++) {
    const t = T0 + k * DAY;
    for (const s of traffic.ships) {
      const seg = npcSegAt(traffic, s, t);
      if (seg && seg.k === 'arc' && seg.frame.def.id === 'earth' && seg.t1 - t > 2 * DAY) return { s, t };
    }
  }
  throw new Error('none coasting round Earth');
}

const noHeat: HeatPort = { allows: () => true, add: () => {} };

describe('a ship fired on', () => {
  it('flees at full acceleration straight away, off her timetable for good: her events go, her cargo never lands', () => {
    const { sys, traffic, loose } = world();
    const { s, t } = coasting(traffic);
    traffic.advance(t);
    sys.update(t);
    expect(traffic.queuedFor(s).length).toBeGreaterThan(0);
    const seg = npcSegAt(traffic, s, t)!;
    const { r, v } = npcStateIn(seg, t);
    const away = vec3(0, 0, 1);
    const ls = loose.strike(s, t, seg.frame, r, v, away);
    expect(traffic.queuedFor(s)).toEqual([]);
    expect(traffic.isStruck(s, t)).toBe(true);
    // Her place: the coast she was on, plus 0.5 a t^2 along the way she burns (gravity's pull on the difference is small in a minute).
    const el = elementsFromState(r, v, sys.get('earth').def.mu, t);
    const coast = vec3();
    stateAt(el, sys.get('earth').def.mu, t + 60, coast);
    const w = traffic.where(s, t + 60);
    expect(w.frame.def.id).toBe('earth');
    expect(w.state).toBe('under way');
    expect(w.burning).toBe(true);
    const a = NPC_CLASSES[s.cls].accel;
    expect((w.r.z - coast.z) / (0.5 * a * 3600)).toBeCloseTo(1, 2);
    // A year on, nothing of hers has moved a market.
    const moved: string[] = [];
    traffic.onTrade = (e) => { if (e.ship === s) moved.push(`${e.port.id} ${e.good}`); };
    traffic.advance(t + YEAR, Infinity);
    expect(moved).toEqual([]);
    expect(traffic.queuedFor(s)).toEqual([]);
    // After her burn she coasts: her drive is cold.
    expect(ls.burning(t + FLEE_BURN + 1)).toBe(false);
    expect(traffic.where(s, t + FLEE_BURN + 100).burning).toBe(false);
  });

  it('is disabled when her drive or radiators go, and drifts as a derelict stand-in on her orbit', () => {
    const { sys, traffic, loose } = world();
    const { s, t } = coasting(traffic);
    sys.update(t);
    const seg = npcSegAt(traffic, s, t)!;
    const { r, v } = npcStateIn(seg, t);
    const ls = loose.strike(s, t, seg.frame, r, v, vec3(1, 0, 0));
    // Her radiators cut away 30 s in.
    ls.parts.radiators = 0.05;
    expect(npcDriveShare(ls.parts)).toBe(0);
    expect(loose.damaged(s, t + 30)).toBe(true);
    expect(ls.rec.disabled).toBe(true);
    expect(ls.burning(t + 31)).toBe(false);
    // From then on she coasts: Kepler from her state at 30 s.
    const mu = sys.get('earth').def.mu;
    const at30 = ls.stateAt(t + 30);
    const el = elementsFromState(at30.r, at30.v, mu, t + 30);
    const want = vec3();
    stateAt(el, mu, t + 3 * 3600, want);
    expect(gap(traffic.where(s, t + 3 * 3600).r, want)).toBeLessThan(5);
    // The autopilot's goal: her stand-in Body on that orbit.
    const g = npcGoal(traffic, s, t + 3600, sys.get('earth'));
    expect(g.kind).toBe('orbit');
    if (g.kind !== 'orbit') return;
    expect(isNpcBody(g.body)).toBe(true);
    const p = vec3();
    stateAt(g.body.def.elements!, g.body.orbitMu, t + 3600, p);
    expect(gap(p, ls.stateAt(t + 3600).r)).toBeLessThan(5);
    expect(loose.derelicts().map((d) => d.ship.id)).toEqual([s.id]);
  });

  it('flies the same whatever order and steps she is asked for', () => {
    const a = world(), b = world();
    const { s, t } = coasting(a.traffic);
    const seg = npcSegAt(a.traffic, s, t)!;
    const { r, v } = npcStateIn(seg, t);
    const la = a.loose.strike(s, t, seg.frame, r, v, vec3(0, 1, 0));
    const lb = b.loose.strike(b.traffic.ships[s.idx], t, b.sys.get(seg.frame.def.id), r, v, vec3(0, 1, 0));
    for (let k = 1; k <= 400; k++) la.stateAt(t + k * (1 / 60) * 37);
    const x = la.stateAt(t + 250.3), y = lb.stateAt(t + 250.3);
    expect(gap(x.r, y.r)).toBe(0);
    expect(gap(x.v, y.v)).toBe(0);
  });

  it('comes back from a save: off her timetable, her damage, her place', () => {
    const one = world();
    const { s, t } = coasting(one.traffic);
    const seg = npcSegAt(one.traffic, s, t)!;
    const { r, v } = npcStateIn(seg, t);
    const ls = one.loose.strike(s, t, seg.frame, r, v, vec3(0, 0, -1));
    ls.parts.drive = 0.3;
    ls.parts.sensors = 0.5;
    one.loose.damaged(s, t + 20);
    one.traffic.advance(t + 100);
    const snap = JSON.parse(JSON.stringify({ ...one.traffic.snapshot(), loose: one.loose.snapshot() }));
    const two = world(t + 100);
    two.loose.load(snap.loose);
    two.traffic.load(snap, t + 100);
    const s2 = two.traffic.byId(s.id)!;
    const l2 = two.loose.get(s2)!;
    expect(l2).toBeTruthy();
    expect(two.traffic.isStruck(s2, t + 100)).toBe(true);
    expect(two.traffic.queuedFor(s2)).toEqual([]);
    expect(l2.parts.drive).toBeCloseTo(0.3, 12);
    expect(l2.parts.sensors).toBeCloseTo(0.5, 12);
    expect(gap(l2.stateAt(t + 900).r, ls.stateAt(t + 900).r)).toBe(0);
  });

  it('rammed, she carries the mark on her hull, on her side toward the rammer; it comes back from a save (docs/damage-visuals.md D0)', () => {
    const one = world();
    const { s, t } = coasting(one.traffic);
    const seg = npcSegAt(one.traffic, s, t)!;
    const { r, v } = npcStateIn(seg, t);
    const hull = hullFor(s.cls);
    const res = one.loose.ram(s, t, seg.frame, r, v, vec3(0, 1, 0), hull[0].at, 0.1, 40e6);
    const m = res.ship.marks;
    expect(m.length).toBe(1);
    expect(m[0].kind).toBe('dent');
    // Her outward normal there, in system axes, is toward the rammer (-y): turned back from her axes.
    const q = res.ship.attitude(t).q;
    const nSys = qrotate(q, m[0].n, vec3());
    expect(nSys.y).toBeLessThan(-0.5);
    expect(m[0].harm).toBeCloseTo(0.1, 9);
    const snap = JSON.parse(JSON.stringify({ ...one.traffic.snapshot(), loose: one.loose.snapshot() }));
    const two = world(t);
    two.loose.load(snap.loose);
    two.traffic.load(snap, t);
    const l2 = two.loose.get(two.traffic.byId(s.id)!)!;
    expect(packMarks(l2.marks)).toEqual(packMarks(m));
  });

  it('under fire in the near field: she is promoted, flees with her drive lit, and her parts take the hits', () => {
    const { sys, traffic, loose } = world();
    const near = new NearField(traffic);
    const { s, t } = coasting(traffic);
    sys.update(t);
    const seg = npcSegAt(traffic, s, t)!;
    const her = npcStateIn(seg, t);
    const E = sys.get('earth');
    // The player 50 km behind her, on her orbit.
    const sp = Math.hypot(her.v.x, her.v.y, her.v.z);
    const back = (k: number) => vec3(her.r.x - (her.v.x / sp) * k, her.r.y - (her.v.y / sp) * k, her.r.z - (her.v.z / sp) * k);
    const me = back(50e3);
    const player = (tt: number, p: Vec3, q: Vec3) => { p.x = me.x + her.v.x * (tt - t); p.y = me.y + her.v.y * (tt - t); p.z = me.z + her.v.z * (tt - t); q.x = her.v.x; q.y = her.v.y; q.z = her.v.z; };
    const target: CombatTarget = {
      id: s.id, name: s.name, length: NPC_CLASSES[s.cls].length, size: presentedSize(NPC_CLASSES[s.cls].length), pd: 0, jink: () => 0,
      layout: loose.get(s)?.layout ?? (null as never), parts: null as never,
      state: (tt, p, q) => {
        const w = traffic.whereRecord(s, tt);
        p.x = w.r.x; p.y = w.r.y; p.z = w.r.z;
        const w2 = traffic.whereRecord(s, tt + 0.01);
        q.x = (w2.r.x - w.r.x) / 0.01; q.y = (w2.r.y - w.r.y) / 0.01; q.z = (w2.r.z - w.r.z) / 0.01;
      },
      onFire: (tt, from, at) => {
        const w = traffic.whereRecord(s, tt), w2 = traffic.whereRecord(s, tt + 0.01);
        const vel = vec3((w2.r.x - w.r.x) / 0.01, (w2.r.y - w.r.y) / 0.01, (w2.r.z - w.r.z) / 0.01);
        const ls = loose.strike(s, tt, w.frame, w.r, vel, vec3(at.x - from.x, at.y - from.y, at.z - from.z));
        target.parts = ls.parts;
        target.layout = ls.layout;
      },
      onHit: (tt) => { loose.damaged(s, tt); },
    };
    // Parts until she is struck: sound (replaced by hers at the first shot).
    target.parts = soundParts();
    target.layout = npcLayout(s);
    const f = new Fight({ t, seed: 7, shooter: { state: player, heat: noHeat, arms: { turret1: 'laser', turret2: 'laser' } }, gravity: (p, o) => { const d = Math.hypot(p.x, p.y, p.z), k = -E.def.mu / d ** 3; o.x = k * p.x; o.y = k * p.y; o.z = k * p.z; return o; } });
    f.add(target);
    f.target = s.id;
    f.aim = 'radiators';
    f.firing.laser = true;
    f.advance(t + 4);
    expect(traffic.isStruck(s, t)).toBe(true);
    expect(traffic.queuedFor(s)).toEqual([]);
    // Promoted, fleeing with her drive lit.
    sys.update(t + 4);
    const w = traffic.where(s, t + 4);
    const pos = vec3(E.pos.x + w.r.x, E.pos.y + w.r.y, E.pos.z + w.r.z);
    near.update(t + 4, 1 / 60, { pos: vec3(E.pos.x + me.x, E.pos.y + me.y, E.pos.z + me.z), vel: vec3(), parent: E, docked: null, landed: false }, null);
    const ns = near.ships().find((n) => n.id === s.id);
    expect(ns).toBeTruthy();
    expect(ns!.drive).toBe(true);
    expect(ns!.phase).toBe('fleeing under power');
    expect(gap(ns!.pos, pos)).toBeLessThan(1);
    // The beam keeps on her: her radiators go, she is disabled, and drifts.
    f.advance(t + 40);
    const ls = loose.get(s)!;
    expect(ls.parts.radiators).toBeLessThan(0.1);
    expect(ls.rec.disabled).toBe(true);
    expect(hullOf(ls.parts)).toBeLessThan(1);
    expect(near.ships().length).toBeGreaterThan(0);
  });
});
