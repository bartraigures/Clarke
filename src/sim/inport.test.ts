// Ships in port at a station (sim/inport.ts): what they are said to be doing
// (docked, at moorings, approaching, ...), where Go takes you (beside her in
// the roads, or the station), the mooring meeting point against the near
// field's port tracks, and staying clear of stations (sim/nearhop.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { System, type Body } from './system';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { addSites, createEconomy } from './trade';
import { Traffic, solPorts, type NpcShip } from './traffic';
import { NearField } from './nearfield';
import { inPort, inPortLong, inPortShort, type InPort } from './inport';
import { mooredPoint, npcGoal, npcReach, NPC_STANDOFF } from './npcmeet';
import { ClearWalk, HOP_LEAD, STATION_MARGIN, besideStation, clearHoldPoint, planHop, stationState } from './nearhop';
import { stationClearance } from './collision';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';

const DAY = 86400, YEAR = 365.25 * DAY;
const T0 = 26 * YEAR;
const fmt = (s: number) => `${Math.round(s / 60)} min`;
const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

let markets: ReturnType<typeof siteMarket>[];
let bases: ReturnType<typeof systemSites>;
beforeAll(() => {
  bases = systemSites({ defs: SOL });
  markets = bases.map((b) => siteMarket(b, SOL));
});

function world() {
  const sys = new System(SOL);
  const econ = createEconomy();
  addSites(econ, markets);
  const traffic = new Traffic({ sys, ports: solPorts(sys, [MIDBAY, ...bases]), econ: () => econ, t: T0 });
  const nf = new NearField(traffic);
  nf.harbours.setActive(['highdock'], T0);
  return { sys, traffic, nf, hd: sys.get('highdock') };
}

/** Ships in port at High Dock over the next days, by what they do, sampled every 10 minutes (the harbour kept up to date). */
function survey(w: ReturnType<typeof world>, days = 2) {
  const found = new Map<string, { s: NpcShip; t: number; ip: InPort; pose: { phase: string; still: boolean } }>();
  for (let t = T0; t < T0 + days * DAY; t += 600) {
    w.nf.harbours.setActive(['highdock'], t);
    for (const s of w.traffic.ships) {
      const ip = inPort(w.traffic, w.nf.harbours, s, t);
      if (!ip || ip.port.id !== 'highdock') continue;
      const key = ip.kind === 'moored' ? `moored:${ip.why}` : ip.kind;
      if (!found.has(key)) { const p = w.nf.harbours.pose(s, t); found.set(key, { s, t, ip, pose: { phase: p.phase, still: p.still } }); }
    }
  }
  return found;
}

describe('in port at a station: one description', () => {
  it('words each state from the harbour and the port track', () => {
    const w = world();
    const found = survey(w);
    const kinds = [...found.keys()];
    // A busy station: ships docked, at moorings, coming in and going.
    for (const k of ['docked', 'approaching', 'to moorings', 'leaving', 'arriving', 'undocking'] as const) expect(kinds).toContain(k);
    expect(kinds.some((k) => k.startsWith('moored:'))).toBe(true);
    const d = found.get('docked')!.ip;
    expect(inPortShort(d)).toMatch(/^docked at High Dock, port \S+$/);
    for (const [k, m] of found) if (k.startsWith('moored:')) {
      expect(inPortShort(m.ip)).toBe('at moorings near High Dock');
      expect(inPortLong(m.ip, m.t, fmt)).toMatch(/^at moorings near High Dock \(mooring \d+\), /);
    }
    const m = found.get('moored:waiting');
    if (m) expect(inPortLong(m.ip, m.t, fmt)).toMatch(/^at moorings near High Dock \(mooring \d+\), waiting for a berth, called in to port \S+ in \d+ min$/);
    if (found.has('moored:done')) expect(inPortLong(found.get('moored:done')!.ip, 0, fmt)).toMatch(/cargo worked at port \S+$/);
    expect(inPortShort(found.get('undocking')!.ip)).toMatch(/^undocking from High Dock, port \S+$/);
    expect(inPortShort(found.get('arriving')!.ip)).toBe('arriving at High Dock');
    expect(inPortShort(found.get('approaching')!.ip)).toMatch(/^approaching High Dock, port \S+$/);
    expect(inPortShort(found.get('to moorings')!.ip)).toBe('going to moorings near High Dock');
    expect(inPortShort(found.get('leaving')!.ip)).toBe('leaving High Dock');
    if (found.has('moored:no berth')) expect(inPortLong(found.get('moored:no berth')!.ip, 0, fmt)).toMatch(/no berth free for her stay/);
    // The words follow the step the near field draws: docked and moored are lying still there.
    for (const { ip, pose } of found.values()) {
      expect(pose.phase).toBe(ip.phase);
      expect(pose.still).toBe(ip.kind === 'docked' || ip.kind === 'moored');
    }
  });

  it('Go: beside her at her mooring when she lies in the roads, the station when she is docked', () => {
    const w = world();
    const found = survey(w, 1);
    const [, m] = [...found].find(([k]) => k.startsWith('moored:'))!;
    w.nf.harbours.setActive(['highdock'], m.t);
    const g = npcGoal(w.traffic, m.s, m.t, w.sys.get('earth'));
    // Long enough at her mooring to be met there, or else the station.
    const left = (m.ip.why === 'waiting' ? m.ip.callIn! : m.ip.harbour!.planOf(m.ip.stay!)[m.ip.step].t1) - m.t;
    expect(g.kind).toBe(left > 20 * 60 ? 'moored' : 'port');
    // Still on her way out to it: met there too.
    const tm = found.get('to moorings');
    if (tm) { w.nf.harbours.setActive(['highdock'], tm.t); expect(['moored', 'port']).toContain(npcGoal(w.traffic, tm.s, tm.t, w.sys.get('earth')).kind); }
    // Coming in to her port: the station.
    const ap = found.get('approaching')!;
    w.nf.harbours.setActive(['highdock'], ap.t);
    expect(npcGoal(w.traffic, ap.s, ap.t, w.sys.get('earth')).kind).toBe('port');
    const d = found.get('docked')!;
    w.nf.harbours.setActive(['highdock'], d.t);
    const gd = npcGoal(w.traffic, d.s, d.t, w.sys.get('earth'));
    expect(gd.kind).toBe('port');
    if (gd.kind === 'port') expect(gd.at?.kind).toBe('docked');
  });

  it('her meeting point is where the near field draws her, at several times, and clear of the station', () => {
    const w = world();
    const found = survey(w, 1);
    let checked = 0;
    for (const { s, t } of found.values()) {
      w.nf.harbours.setActive(['highdock'], t);
      const g = npcGoal(w.traffic, s, t, w.sys.get('earth'));
      if (g.kind !== 'moored') continue;
      // (Within the day the harbour decides ahead: after a longer jump it decides afresh.)
      for (const dt of [0, 300, 1200, 6 * 3600]) {
        const tt = Math.max(t, g.spell.t0) + dt;
        if (tt >= g.spell.t1) continue;
        w.nf.harbours.setActive(['highdock'], tt);
        w.sys.update(tt);
        const pose = w.nf.harbours.pose(s, tt);
        const S = stationState(w.hd, tt);
        const E = w.sys.get('earth').pos, F = pose.frame.pos;
        const drawn = vec3(F.x + pose.r.x - E.x, F.y + pose.r.y - E.y, F.z + pose.r.z - E.z);
        const p = mooredPoint(g, tt);
        expect(pose.frame).toBe(w.hd);
        expect(gap(p.her, drawn)).toBeLessThan(2);
        // The hold point: a few hundred metres off her hull, outside the station's keep-out.
        const off = gap(p.r, p.her);
        expect(off).toBeGreaterThan(NPC_STANDOFF);
        expect(off).toBeLessThan(npcReach(s) + NPC_STANDOFF + 50);
        expect(stationClearance(w.hd, p.r.x - S.r.x, p.r.y - S.r.y, p.r.z - S.r.z, tt)).toBeGreaterThan(STATION_MARGIN);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(2);
  });

  it('says the same whatever the warp: small steps, or a big jump with the harbour switched off between', () => {
    const a = world(), b = world();
    const ts: number[] = [];
    for (let k = 1; k <= 12; k++) ts.push(T0 + k * 1800);
    const said = (w: ReturnType<typeof world>, t: number) => w.traffic.ships.map((s) => { const ip = inPort(w.traffic, w.nf.harbours, s, t); return ip && ip.port.id === 'highdock' ? `${s.id}:${inPortLong(ip, t, fmt)}` : ''; }).join('|');
    const out1: string[] = [], out2: string[] = [];
    // a: every minute; b: warped (near field off), then on again at each time asked.
    let t = T0;
    for (const tt of ts) { while (t < tt) { t = Math.min(tt, t + 60); a.nf.harbours.setActive(['highdock'], t); } out1.push(said(a, tt)); }
    for (const tt of ts) { b.nf.harbours.setActive([], tt - 1); b.nf.harbours.setActive(['highdock'], tt); out2.push(said(b, tt)); }
    expect(out2).toEqual(out1);
  });
});

/** Fly impulsive burns along a coast round P: state at tEnd. */
function fly(P: Body, r0: Vec3, v0: Vec3, t0: number, burns: { t: number; dv: Vec3 }[], tEnd: number) {
  let r = vec3(r0.x, r0.y, r0.z), v = vec3(v0.x, v0.y, v0.z), t = t0;
  for (const b of [...burns, { t: tEnd, dv: vec3() }]) {
    const el = elementsFromState(r, v, P.def.mu, t);
    const r2 = vec3(), v2 = vec3();
    stateAt(el, P.def.mu, b.t, r2, v2);
    r = r2; v = vec3(v2.x + b.dv.x, v2.y + b.dv.y, v2.z + b.dv.z); t = b.t;
  }
  return { r, v };
}

describe('clear of stations (sim/nearhop.ts)', () => {
  it('a straight course through High Dock is caught; one past it is not', () => {
    const w = world(), P = w.sys.get('earth'), t = T0;
    const S = stationState(w.hd, t);
    const side = vec3(0, 0, 1);
    const start = vec3(S.r.x - 5e3 * side.x, S.r.y - 5e3 * side.y, S.r.z - 5e3 * side.z);
    // 25 m/s straight at the centre (relative to the station).
    const through = new ClearWalk([w.hd]);
    through.coast(start, vec3(S.v.x + 25 * side.x, S.v.y + 25 * side.y, S.v.z + 25 * side.z), t, t + 400, P.def.mu);
    expect(through.result().ok).toBe(false);
    expect(through.result().least).toBeLessThan(STATION_MARGIN);
    // Across, 10 km to one side: clear all the way.
    const by = new ClearWalk([w.hd]);
    by.coast(vec3(start.x + 10e3, start.y, start.z), vec3(S.v.x + 25 * side.x, S.v.y + 25 * side.y, S.v.z + 25 * side.z), t, t + 400, P.def.mu);
    expect(by.result().ok).toBe(true);
  });

  it('a hop to a point on the far side of High Dock goes round it, and arrives', () => {
    const w = world(), P = w.sys.get('earth'), t0 = T0;
    const S = stationState(w.hd, t0);
    const out = vec3(S.r.x / Math.hypot(S.r.x, S.r.y, S.r.z), S.r.y / Math.hypot(S.r.x, S.r.y, S.r.z), S.r.z / Math.hypot(S.r.x, S.r.y, S.r.z));
    // Start 6 km below the station (towards Earth), at rest with it; the goal 6 km above: straight through the middle.
    const r0 = vec3(S.r.x - 6e3 * out.x, S.r.y - 6e3 * out.y, S.r.z - 6e3 * out.z);
    const goal = besideStation(w.hd, out, 6e3);
    const hop = planHop({ P, r0, v0: vec3(S.v.x, S.v.y, S.v.z), t0, goal, accel: 3, station: w.hd })!;
    expect(hop).not.toBeNull();
    expect(hop.clear.ok).toBe(true);
    expect(hop.clear.least).toBeGreaterThan(STATION_MARGIN - 30);
    // Flown (as impulses at the burns' centres), she ends at the goal, moving with it.
    const burns = hop.nodes.map((n, i) => ({ t: i === 0 ? n.t : n.t + Math.hypot(n.inertial!.x, n.inertial!.y, n.inertial!.z) / 6, dv: n.inertial! }));
    const end = fly(P, r0, vec3(S.v.x, S.v.y, S.v.z), t0, burns, hop.t2 + 1);
    const g = goal(hop.t2 + 1);
    expect(gap(end.r, g.r)).toBeLessThan(50);
    expect(gap(end.v, g.v)).toBeLessThan(0.5);
    expect(hop.t1).toBe(t0 + HOP_LEAD);
  });

  it('a hold point inside the keep-out is moved out of it', () => {
    const w = world(), P = w.sys.get('earth'), t = T0;
    const S = stationState(w.hd, t);
    const inside = vec3(S.r.x + 300, S.r.y + 200, S.r.z + 100);
    const c = clearHoldPoint(P, inside, t);
    expect(c.moved).toBeGreaterThan(0);
    expect(c.station).toBe(w.hd);
    expect(stationClearance(w.hd, c.r.x - S.r.x, c.r.y - S.r.y, c.r.z - S.r.z, t)).toBeGreaterThanOrEqual(STATION_MARGIN);
    const outside = vec3(S.r.x + 9e3, S.r.y, S.r.z);
    expect(clearHoldPoint(P, outside, t).moved).toBe(0);
  });

  it('meets a moored ship: the hop from near the station ends beside her, clear of High Dock', () => {
    const w = world(), P = w.sys.get('earth');
    const found = survey(w, 1);
    let done = 0;
    for (const { s, t } of found.values()) {
      w.nf.harbours.setActive(['highdock'], t);
      const g = npcGoal(w.traffic, s, t, P);
      if (g.kind !== 'moored') continue;
      const S = stationState(w.hd, t);
      // From 2 km behind the station on its orbit (where the autopilot holds beside it).
      const sp = Math.hypot(S.v.x, S.v.y, S.v.z);
      const r0 = vec3(S.r.x - (S.v.x / sp) * (2400 + 2000), S.r.y - (S.v.y / sp) * 4400, S.r.z - (S.v.z / sp) * 4400);
      const hop = planHop({ P, r0, v0: vec3(S.v.x, S.v.y, S.v.z), t0: t, accel: 3, station: w.hd, goal: (tt) => { const p = mooredPoint(g, Math.max(tt, g.spell.t0)); return { r: p.r, v: p.v }; }, by: g.spell.t1 - 300 });
      expect(hop).not.toBeNull();
      expect(hop!.clear.ok).toBe(true);
      done++;
      if (done >= 2) break;
    }
    expect(done).toBeGreaterThan(0);
  });
});
