// NPC stage N2 (docs/npcs.md): port tracks, berths, the near field.
import { beforeAll, describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { System } from './system';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { addSites, createEconomy, snapshot } from './trade';
import { Traffic, solPorts } from './traffic';
import { Harbours, tideAt, type Harbour } from './harbour';
import { NearField, type PlayerNear } from './nearfield';
import { NPC_CLASSES } from './npcclass';
import { CAPTURE, stationPorts } from './docking';
import { stationClearance } from './collision';
import { GATE_N, MERGE_SHARE, qangle, stepAt, type Step } from './porttrack';
import { stateIn, type Port } from './legestimate';
import { vec3, type Vec3 } from './kepler';
import { qrotate } from './quat';

const DAY = 86400, YEAR = 365.25 * DAY;
const T0 = 26 * YEAR;

let ports: (sys: System) => Port[];
let markets: ReturnType<typeof siteMarket>[];
beforeAll(() => {
  const bases = systemSites({ defs: SOL });
  markets = bases.map((b) => siteMarket(b, SOL));
  ports = (sys) => solPorts(sys, [MIDBAY, ...bases]);
});

function world(t = T0) {
  const sys = new System(SOL);
  const econ = createEconomy();
  addSites(econ, markets);
  const traffic = new Traffic({ sys, ports: ports(sys), econ: () => econ, t });
  return { sys, econ, traffic };
}

const STATIONS = ['highdock', 'tranquil', 'marsroads'];

/** Sample a plan finely: position, velocity, acceleration and attitude in the plan's frame. */
function sampleSteps(steps: Step[], every: number, f: (t: number, s: Step, r: Vec3, v: Vec3, a: Vec3, q: ReturnType<typeof stepAt>) => void) {
  const r = vec3(), v = vec3(), a = vec3();
  for (const s of steps) {
    const n = s.still ? 4 : Math.max(2, Math.min(4000, Math.ceil((s.t1 - s.t0) / every)));
    for (let k = 0; k <= n; k++) {
      const t = s.t0 + ((s.t1 - s.t0) * k) / n;
      const q = stepAt(s, t, r, v, a);
      f(t, s, r, v, a, q);
    }
  }
}

describe('N2: port tracks at stations', () => {
  it('stay within thruster push, turn rate and capture limits, and clear of the structure', () => {
    const { traffic } = world();
    const hb = new Harbours(traffic);
    hb.setActive(STATIONS, T0);
    let docked = 0, checked = 0;
    for (const id of STATIONS) {
      const h = hb.harbour(id);
      const st0 = h.port.body;
      const P = st0.parent!;
      for (const st of h.stays.slice(0, 25)) {
        const cls = NPC_CLASSES[st.ship.cls];
        const plan = h.planOf(st);
        // Steps meet end to end, in time.
        for (let i = 1; i < plan.length; i++) {
          expect(plan[i].t0).toBeCloseTo(plan[i - 1].t1, 3);
          const r1 = vec3(), r2 = vec3(), z = vec3();
          stepAt(plan[i - 1], plan[i - 1].t1, r1, z, z); stepAt(plan[i], plan[i].t0, r2, z, z);
          expect(Math.hypot(r1.x - r2.x, r1.y - r2.y, r1.z - r2.z)).toBeLessThan(1e-6);
        }
        expect(plan[0].t0).toBe(st.A);
        expect(plan[plan.length - 1].t1).toBeCloseTo(st.D, 3);
        let prevQ: ReturnType<typeof stepAt> | null = null, prevT = 0;
        const R = vec3();
        sampleSteps(plan, 5, (t, s, r, v, a, q) => {
          checked++;
          // Thrusters: her acceleration less the tide, within her push.
          stateIn(st0, P, t, R);
          const tide = tideAt(P.def.mu, R, r);
          expect(Math.hypot(a.x - tide.x, a.y - tide.y, a.z - tide.z)).toBeLessThan(cls.rcsAccel);
          if (prevQ && t > prevT) expect(qangle(prevQ, q) / (t - prevT)).toBeLessThan(0.05 + 1e-6);
          prevQ = q; prevT = t;
          // Clear of the structure, except on the line into her port (the last GATE_N + nose).
          if (s.what !== 'final approach' && s.what !== 'docked' && s.what !== 'undocking' && s.what !== 'lining up') {
            const c = stationClearance(st0, r.x, r.y, r.z, 0);
            expect(c).toBeGreaterThan(0.3 * cls.nose);
          }
          if (s.what === 'docked') {
            // Her port's tip on the station's port, facing straight in, and not moving.
            const tip = qrotate(q, vec3(cls.nose, 0, 0), vec3());
            const port = stationPorts(st0)[st.alloc!.berth];
            expect(Math.hypot(r.x + tip.x - port.pos.x, r.y + tip.y - port.pos.y, r.z + tip.z - port.pos.z)).toBeLessThan(CAPTURE.reach);
            const nose = qrotate(q, vec3(1, 0, 0), vec3());
            expect(Math.acos(-(nose.x * port.axis.x + nose.y * port.axis.y + nose.z * port.axis.z)) * 180 / Math.PI).toBeLessThan(CAPTURE.angle);
            expect(Math.hypot(v.x, v.y, v.z)).toBe(0);
          }
        });
        // Contact: the end of the final approach, within the latches' speed.
        const fin = plan.find((s) => s.what === 'final approach');
        if (fin) {
          docked++;
          const r = vec3(), v = vec3(), a = vec3();
          stepAt(fin, fin.t1 - 1e-6, r, v, a);
          expect(Math.hypot(v.x, v.y, v.z)).toBeLessThanOrEqual(CAPTURE.speed);
          expect(Math.hypot(v.x, v.y, v.z)).toBeGreaterThan(0.05);
          expect(fin.prof!.L).toBe(GATE_N);
        }
      }
    }
    expect(docked).toBeGreaterThan(40);
    expect(checked).toBeGreaterThan(10000);
  });

  it('joins her record without a jump, at rest at the zone edge', () => {
    const { traffic, sys } = world();
    const hb = new Harbours(traffic);
    hb.setActive(['highdock', 'tranquil'], T0);
    traffic.tracks = hb;
    let joins = 0, within = 0;
    const a = vec3(), b = vec3();
    // Relative to the Sun's motion of the station's world: the record's speed, not the planet's.
    let home = sys.get('earth');
    const abs = (s: Parameters<typeof traffic.where>[0], t: number, o: Vec3) => {
      sys.update(t);
      const w = traffic.where(s, t);
      o.x = w.frame.pos.x + w.r.x - home.pos.x; o.y = w.frame.pos.y + w.r.y - home.pos.y; o.z = w.frame.pos.z + w.r.z - home.pos.z;
      return o;
    };
    for (const id of ['highdock', 'tranquil']) {
      const h = hb.harbour(id);
      home = h.port.body.parent!;
      for (const st of h.stays.slice(0, 30)) {
        h.joins(st);
        for (const j of [st.arr, st.dep]) {
          if (!j) continue;
          joins++;
          if (j.peak <= MERGE_SHARE * j.accel * 1.001) within++;
          // Continuous where the join meets the record and where it meets the port track.
          for (const t of [j.t0, j.t1]) {
            // No jump: the step across the join's end is what the motion just before it predicts.
            const c = vec3();
            abs(st.ship, t - 0.03, c); abs(st.ship, t - 0.01, a); abs(st.ship, t + 0.01, b);
            const px = a.x + (a.x - c.x), py = a.y + (a.y - c.y), pz = a.z + (a.z - c.z);
            expect(Math.hypot(b.x - px, b.y - py, b.z - pz)).toBeLessThan(2);
          }
        }
      }
    }
    expect(joins).toBeGreaterThan(40);
    // Most joins stay within her drive (interplanetary arrivals at low orbit can ask more: docs/npcs.md).
    expect(within / joins).toBeGreaterThan(0.6);
  });
});

describe('N2: port tracks on the ground', () => {
  it('come down within the touchdown rules and on the drive she has', () => {
    const { traffic } = world();
    const hb = new Harbours(traffic);
    hb.setActive(['midbay', 'mars-b1', 'w-moon-1'], T0);
    let landings = 0;
    for (const id of ['midbay', 'mars-b1', 'w-moon-1']) {
      const h = hb.harbour(id);
      const g = h.port.body.def.mu / h.port.body.def.radius ** 2;
      for (const st of h.stays) {
        const cls = NPC_CLASSES[st.ship.cls];
        const plan = h.planOf(st);
        const down = plan.find((s) => s.what === 'descent')!;
        const r = vec3(), v = vec3(), a = vec3();
        stepAt(down, down.t1 - 1e-6, r, v, a);
        expect(-v.z).toBeLessThanOrEqual(2);
        expect(Math.hypot(v.x, v.y)).toBe(0);
        expect(r.z).toBeCloseTo(cls.foot, 3);
        landings++;
        sampleSteps(plan, 2, (_t, s, _r, _v, acc) => {
          if (s.drive) expect(g + acc.z).toBeLessThan(cls.accel);
        });
      }
    }
    expect(landings).toBeGreaterThan(10);
  });
});

function overlaps(h: Harbour) {
  let bad = 0;
  for (const l of [...h.uses, ...h.moorings]) {
    if (!l) continue;
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) if (l[i].t1 > l[j].t0 && l[j].t1 > l[i].t0) bad++;
  }
  return bad;
}

describe('N2: berths', () => {
  it('never gives one port (or mooring, or pad) to two ships at once, over days of traffic', () => {
    const { traffic } = world();
    const hb = new Harbours(traffic);
    for (let t = T0; t < T0 + 6 * DAY; t += 600) hb.setActive([...STATIONS, 'midbay'], t);
    for (const id of [...STATIONS, 'midbay']) {
      const h = hb.harbour(id);
      expect(overlaps(h)).toBe(0);
      expect(h.stays.length).toBeGreaterThan(5);
    }
  });

  it('keeps the player\'s port for her, and moves a ship that held it', () => {
    const { traffic } = world();
    const hb = new Harbours(traffic);
    hb.setActive(['tranquil'], T0);
    const h = hb.harbour('tranquil');
    const used = h.uses.findIndex((l) => l && l.some((u) => u.stay && u.t1 > T0 + 3600));
    expect(used).toBeGreaterThanOrEqual(0);
    h.claim(used, T0);
    for (let t = T0; t < T0 + 2 * DAY; t += 900) hb.setActive(['tranquil'], t);
    expect(h.uses[used].filter((u) => u.stay && u.t1 > T0).length).toBe(0);
    expect(overlaps(h)).toBe(0);
  });

  it('holds ships off at their moorings when every port is taken, and calls them in as ports free', () => {
    const { traffic } = world();
    const hb = new Harbours(traffic);
    hb.setActive(['highdock'], T0);
    const h = hb.harbour('highdock');
    // The player (as it were) holds all but two of the 24 ports.
    for (let k = 2; k < 24; k++) h.claim(k, T0);
    for (let t = T0; t < T0 + 4 * DAY; t += 1800) hb.setActive(['highdock'], t);
    const late = h.stays.filter((st) => st.A > T0 + DAY);
    const waited = late.filter((st) => st.alloc!.callIn !== null);
    const never = late.filter((st) => st.alloc!.berth < 0);
    expect(late.every((st) => st.alloc!.berth < 2)).toBe(true);
    expect(waited.length + never.length).toBeGreaterThan(0);
    expect(overlaps(h)).toBe(0);
    for (const st of waited) {
      const plan = h.planOf(st);
      expect(plan.some((s) => s.what === 'moored' && s.t1 <= st.alloc!.callIn! + 1e-6)).toBe(true);
      expect(plan.some((s) => s.what === 'docked')).toBe(true);
    }
  });
});

function playerAt(sys: System, stationId: string, t: number, off: Vec3, docked: PlayerNear['docked'] = null): PlayerNear {
  sys.update(t);
  const st = sys.get(stationId);
  return { pos: vec3(st.pos.x + off.x, st.pos.y + off.y, st.pos.z + off.z), vel: vec3(st.vel.x, st.vel.y, st.vel.z), parent: st.parent!, docked, landed: false };
}

describe('N2: the near field', () => {
  it('promotes ships near the player and demotes them onto their tracks exactly, timetable untouched', () => {
    const { sys, traffic } = world();
    const nf = new NearField(traffic);
    let t = T0;
    nf.update(t, 0.01, playerAt(sys, 'highdock', t, vec3(30e3, 0, 0)), null);
    const first = nf.ships();
    expect(first.length).toBeGreaterThan(3);
    expect(first.filter((s) => !s.still).length).toBeLessThanOrEqual(10);
    expect(first.filter((s) => s.still).length).toBeLessThanOrEqual(30);
    for (const s of first) expect(s.range).toBeLessThan(200e3);
    // Run a few minutes beside the station, then go far off: all demoted.
    for (let k = 0; k < 300; k++) { t += 1; nf.update(t, 1, playerAt(sys, 'highdock', t, vec3(30e3, 0, 0)), null); }
    const s0 = nf.ships()[0].ship;
    t += 1;
    nf.update(t, 1, playerAt(sys, 'highdock', t, vec3(30e3, 0, 0)), null);
    const held = nf.ships().find((x) => x.ship === s0)!.pos;
    nf.update(t, 1, playerAt(sys, 'highdock', t, vec3(3000e3, 0, 0)), null);
    expect(nf.ships().length).toBe(0);
    // Demoted, she is where her track puts her (no lag: nothing was in her way), and where the harbour alone puts her.
    const w = traffic.where(s0, t);
    const p = vec3(w.frame.pos.x + w.r.x, w.frame.pos.y + w.r.y, w.frame.pos.z + w.r.z);
    expect(Math.hypot(p.x - held.x, p.y - held.y, p.z - held.z)).toBeLessThan(1);
    // The timetable is the record's: arrival and sailing times unchanged by any of it.
    const plain = world().traffic;
    for (const s of traffic.ships.slice(0, 50)) {
      const a = traffic.where(s, t), b = plain.where(s, t);
      expect(a.state).toBe(b.state);
      expect(a.next).toBe(b.next);
    }
  });

  it('moves the markets exactly as without it', () => {
    const A = world(), B = world();
    const nf = new NearField(A.traffic);
    for (let t = T0; t < T0 + 3 * DAY; t += 120) {
      nf.update(t, 120, playerAt(A.sys, 'highdock', t, vec3(5e3, 0, 0)), null);
      A.traffic.advance(t); B.traffic.advance(t);
    }
    expect(A.traffic.stats).toEqual(B.traffic.stats);
    expect(snapshot(A.econ)).toEqual(snapshot(B.econ));
  });

  it('keeps clear of the player: a ship coming in stops short and waits, then carries on, late', () => {
    const { sys, traffic } = world();
    const nf = new NearField(traffic);
    const hb = nf.harbours;
    hb.setActive(['highdock'], T0);
    const h = hb.harbour('highdock');
    // A ship that comes straight in to a port, some hours on.
    const st = h.stays.find((x) => x.A > T0 + 3600 && x.alloc!.berth >= 0 && x.alloc!.callIn === null)!;
    expect(st).toBeTruthy();
    const plan = h.planOf(st);
    const app = plan.find((s) => s.what === 'approach')!;
    // The player parks on her line in, 3 km from the gate.
    const L = app.prof!.L;
    const park = vec3(), z = vec3();
    const tPark = app.t0 + 0.3 * app.prof!.T;
    stepAt(app, app.t0 + app.prof!.T, park, z, z); // the gate
    const dir = vec3(app.a.x - app.b.x, app.a.y - app.b.y, app.a.z - app.b.z);
    const k = 3000 / L;
    park.x += dir.x * k; park.y += dir.y * k; park.z += dir.z * k;
    let t = tPark - 120;
    const here = () => playerAt(sys, 'highdock', t, park);
    nf.update(t, 0.01, here(), null);
    let lagMax = 0, closest = Infinity;
    for (let i = 0; i < 1200; i++) {
      t += 1;
      nf.update(t, 1, here(), null);
      const me = nf.ships().find((x) => x.ship === st.ship);
      if (me) {
        lagMax = Math.max(lagMax, me.lag);
        const P = here().pos;
        closest = Math.min(closest, Math.hypot(me.pos.x - P.x, me.pos.y - P.y, me.pos.z - P.z));
      }
    }
    expect(lagMax).toBeGreaterThan(300);
    expect(closest).toBeGreaterThan(300);
    // The player leaves: she carries on and docks, late (by no more than she waited).
    const seen = new Set<string>();
    let dockedLag = -1;
    for (let i = 0; i < 1080; i++) {
      t += 10;
      nf.update(t, 10, playerAt(sys, 'highdock', t, vec3(15e3, 15e3, 0)), null);
      const me = nf.ships().find((x) => x.ship === st.ship);
      if (me) { seen.add(me.phase); if (me.phase === 'docked' && dockedLag < 0) dockedLag = t; }
    }
    expect(seen.has('final approach') || seen.has('docked')).toBe(true);
    expect(dockedLag).toBeGreaterThan(0);
    const dockAt = plan.find((x) => x.what === 'docked')!.t0;
    expect(dockedLag - dockAt).toBeGreaterThan(200);
    expect(dockedLag - dockAt).toBeLessThan(lagMax + 120);
  });

  it('is off at high warp, and cheap a frame at x1 and at x10,000', () => {
    const { sys, traffic } = world();
    const nf = new NearField(traffic);
    let t = T0;
    nf.update(t, 0.01, playerAt(sys, 'tranquil', t, vec3(10e3, 0, 0)), null);
    const cost = (dt: number) => {
      const t0 = performance.now();
      for (let k = 0; k < 240; k++) { t += dt; nf.update(t, dt, playerAt(sys, 'tranquil', t, vec3(10e3, 0, 0)), null); }
      return (performance.now() - t0) / 240;
    };
    cost(1 / 120); // warm up
    const x1 = cost(1 / 120), x10k = cost(10000 / 120);
    console.log(`near field: ${x1.toFixed(3)} ms a frame at x1, ${x10k.toFixed(3)} at x10,000; ${nf.ships().length} promoted`);
    expect(x1).toBeLessThan(0.5);
    expect(x10k).toBeLessThan(1.5);
    nf.update(t + 1e6, 1e6, playerAt(sys, 'tranquil', t + 1e6, vec3(10e3, 0, 0)), null);
    expect(nf.ships().length).toBe(0);
    const s = traffic.ships[0];
    expect(traffic.where(s, t + 1e6).r).toEqual(traffic.whereRecord(s, t + 1e6).r);
  });
});
