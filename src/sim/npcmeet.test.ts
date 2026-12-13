// Going to another ship (sim/npcmeet.ts on sim/autopilot.ts): the stand-in
// Body on her voyage arc, the rendezvous with a coasting ship, the port when
// she is in port, and the change of goal when she arrives or sails.
import { beforeAll, describe, expect, it } from 'vitest';
import { stateAt, vec3, type Vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { addSites, createEconomy } from './trade';
import { Traffic, solPorts, type NpcShip } from './traffic';
import { berthBehind, planLeg, standoffFor } from './autopilot';
import { segPos } from './legestimate';
import { ARRIVE_BEFORE, npcStandoff, isNpcBody, npcBody, npcGoal, npcReach, npcSegAt, npcStateIn } from './npcmeet';

const DAY = 86400, YEAR = 365.25 * DAY;
const T0 = 26 * YEAR + 40 * DAY;
const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

let sys: System, traffic: Traffic;
beforeAll(() => {
  const bases = systemSites({ defs: SOL });
  const econ = createEconomy();
  addSites(econ, bases.map((b) => siteMarket(b, SOL)));
  sys = new System(SOL);
  sys.update(T0);
  traffic = new Traffic({ sys, ports: solPorts(sys, [MIDBAY, ...bases]), econ: () => econ, t: T0 });
});

/** The first ship (in fleet order, from the `skip`th) that at some time from t on, a day at a time, is on an arc of the frame given with `left` s or more of it ahead. */
function coasting(frame: string, left: number, t = T0, skip = 0, clearOf?: string): { s: NpcShip; t: number } {
  for (let k = 0; k < 60; k++) {
    const tk = t + k * DAY;
    for (const s of traffic.ships.slice(skip)) {
      const seg = npcSegAt(traffic, s, tk);
      if (seg && seg.k === 'arc' && seg.frame.def.id === frame && seg.t1 - tk > left && (!clearOf || endsClear(seg, clearOf))) return { s, t: tk };
    }
  }
  throw new Error(`no ship coasting round ${frame}`);
}

/** Does the arc end well outside the sphere of the body given (not bound into it)? */
function endsClear(seg: NonNullable<ReturnType<typeof npcSegAt>>, id: string): boolean {
  const b = sys.get(id), m = vec3();
  stateAt(b.def.elements!, b.orbitMu, seg.t1, m);
  return gap(npcStateIn(seg, seg.t1).r, m) > 2 * b.soi;
}

/** Her true position in her arc's frame at t. */
const herIn = (s: NpcShip, t: number) => { const seg = npcSegAt(traffic, s, t)!; return { seg, ...npcStateIn(seg, t) }; };

describe('the autopilot to another ship', () => {
  it('puts her stand-in exactly where her voyage record has her, now and as it coasts on', () => {
    const { s, t } = coasting('earth', 2 * DAY);
    const seg = npcSegAt(traffic, s, t)!;
    if (seg.k !== 'arc') throw new Error('arc');
    const b = npcBody(s, seg, t);
    expect(isNpcBody(b)).toBe(true);
    expect(b.parent).toBe(seg.frame);
    const p = vec3(), r = vec3(), v = vec3();
    segPos(seg, t, p);
    stateAt(b.def.elements!, b.orbitMu, t, r, v);
    expect(gap(p, r)).toBeLessThan(1);
    // An hour on, the fitted orbit and her path differ only by the arc's slow correction.
    segPos(seg, t + 3600, p);
    stateAt(b.def.elements!, b.orbitMu, t + 3600, r);
    expect(gap(p, r)).toBeLessThan(200);
    // Her velocity matches the path's.
    const a = vec3(), c = vec3();
    segPos(seg, t - 10, a); segPos(seg, t + 10, c);
    expect(Math.hypot((c.x - a.x) / 20 - v.x, (c.y - a.y) / 20 - v.y, (c.z - a.z) / 20 - v.z)).toBeLessThan(0.05);
  });

  it('meets ships coasting out from High Dock and holds station beside each, within a kilometre and a few m/s', () => {
    // The first five ships found coasting in the Earth's sphere with 1.5 days or more of their arc ahead.
    const hd = sys.get('highdock');
    let skip = 0, met = 0, failed = 0;
    for (let n = 0; n < 5; n++) {
      // (Not ships bound into the Moon's sphere: with the real Moon's phase at T0 the first ones found are, and
      // those are met at their destination instead, as main.ts does.)
      const { s, t } = coasting('earth', 1.5 * DAY, T0, skip, 'moon');
      skip = s.idx + 1;
      // The Packet in High Dock's orbit, a little behind the station.
      const ship = new Ship(sys.get('earth'), { ...hd.def.elements!, M0: hd.def.elements!.M0 - 0.02 }, t);
      const log: string[] = [];
      let arrived = false;
      for (let leg = 0; leg < 16 && !arrived; leg++) {
        const g = npcGoal(traffic, s, ship.t, ship.parent, leg > 0);
        if (g.kind !== 'orbit') { log.push(`goal ${g.kind}`); break; }
        const plan = planLeg(ship, g.body, 'now', { standoff: npcStandoff(g.body, Math.min(g.until - ARRIVE_BEFORE, ship.t + 2 * DAY)), by: g.until - ARRIVE_BEFORE });
        log.push(plan.message);
        if (plan.status === 'arrived') {
          ship.holdStation(g.body, berthBehind(g.body, npcReach(s) + standoffFor(g.body, npcStandoff(g.body, ship.t))));
          arrived = true;
        } else if (plan.status !== 'planned') break;
        else {
          ship.nodes = plan.nodes;
          ship.armed = true;
          while ((ship.nodes.length || ship.burn) && !ship.crashed) ship.advance(ship.t + (ship.burn ? 2 : 60));
        }
      }
      if (!arrived) {
        // main.ts then meets her at her destination instead.
        console.log(`to ${s.name}: no rendezvous: ${log.join(' | ')}`);
        failed++;
        continue;
      }
      const her = herIn(s, ship.t);
      const d = gap(ship.r, her.r), dv = gap(ship.v, her.v);
      console.log(`to ${s.name}: ${log.join(' | ')}; took ${((ship.t - t) / 3600).toFixed(1)} h; beside her ${d.toFixed(0)} m, ${dv.toFixed(2)} m/s`);
      expect(ship.parent).toBe(her.seg.frame);
      expect(d).toBeLessThan(1000);
      expect(d).toBeGreaterThan(npcReach(s) + 100);
      expect(dv).toBeLessThan(5);
      // And held there: an hour on (her arc permitting), still near her.
      if (her.seg.t1 - ship.t > 2 * 3600) {
        ship.advance(ship.t + 3600);
        expect(gap(ship.r, herIn(s, ship.t).r)).toBeLessThan(1500);
      }
      met++;
    }
    expect(met).toBeGreaterThanOrEqual(3);
    expect(failed).toBeLessThanOrEqual(2);
  }, 180000);

  it('goes to her port while she lies there, and says when she sails', () => {
    const s = traffic.ships.find((x) => traffic.where(x, T0).state === 'port' && traffic.where(x, T0).at!.kind === 'station')!;
    const g = npcGoal(traffic, s, T0);
    expect(g.kind).toBe('port');
    if (g.kind !== 'port') return;
    expect(g.port).toBe(traffic.where(s, T0).at);
    expect(g.port.body.def.kind).toBe('station');
    expect(g.sails).toBeGreaterThan(T0);
    expect(g.to).not.toBeNull();
  });

  it('changes goal as her timetable runs: in port, coasting, then her destination', () => {
    // A ship in port: when she sails the goal moves off the port; when she arrives it is her new port.
    const s = traffic.ships.find((x) => x.mode === 'economy' && traffic.where(x, T0).state === 'port' && traffic.where(x, T0).at!.kind === 'station')!;
    const g0 = npcGoal(traffic, s, T0);
    if (g0.kind !== 'port') throw new Error('in port');
    const v = traffic.where(s, g0.sails + 1).voyage!;
    const mid = (v.timing.depart + v.timing.arrive) / 2;
    const g1 = npcGoal(traffic, s, mid);
    expect(['orbit', 'arrival']).toContain(g1.kind);
    const g2 = npcGoal(traffic, s, v.timing.arrive + 60);
    expect(g2.kind).toBe('port');
    if (g2.kind === 'port') expect(g2.port).toBe(g0.to);
    // A ship on a torch leg: meet her at her destination on arrival.
    const fast = traffic.ships.find((x) => x.mode === 'fast' && traffic.where(x, T0).state === 'under way');
    if (fast) {
      const gf = npcGoal(traffic, fast, T0);
      expect(gf.kind).toBe('arrival');
      if (gf.kind === 'arrival') { expect(gf.why).toBe('burning'); expect(gf.port).toBe(traffic.where(fast, T0).to); }
    }
  });
});
