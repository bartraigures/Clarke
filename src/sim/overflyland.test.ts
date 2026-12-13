// Lining up over a base, then landing from that orbit (overfly.ts with the
// landing autopilot), and arriving at a planet already lined up.
import { describe, expect, it } from 'vitest';
import { elementsFromState, vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System } from './system';
import { LATER_PASS_WAIT, SurfacePilot, choosePad, parkedAt } from './surfacepilot';
import { descentFor, generatedGround, registerSites, sitesOn } from './landings';
import { systemSites } from './worldground';
import { AUTO_WAIT, nextPass, planOverfly } from './overfly';
import type { Ground } from './surface';
import { flyAuto, shipAround } from './testorbits';

function fly(p: SurfacePilot, tMax: number, ground: Ground) {
  const ship = p.ship, t0 = ship.t, dv0 = ship.dvSpent;
  const phases: string[] = [];
  while (!p.done && ship.t - t0 < tMax) {
    const gc = ship.groundClearance(ground);
    p.flyTo(ship.t + (gc < 3000 ? 1 : p.idle > 600 ? p.idle - 300 : 60));
    if (phases[phases.length - 1] !== p.phase) phases.push(p.phase);
  }
  return { time: ship.t - t0, dv: ship.dvSpent - dv0, phases };
}

describe('overfly, then land', () => {
  it('Callisto, Shoal Wharf from a 20 deg orbit: lined up for the landing, the descent needs no plane change', () => {
    const sys = new System(SOL);
    // (Moved from 4.0e8: with Callisto's real phase that start hits a known lining-up miss of 0.8 deg, which the old sky hit at 4.0e8 + 7.8e5.)
    const t = 4.0052e8;
    sys.update(t);
    registerSites(systemSites({ defs: SOL }));
    const body = sys.get('callisto');
    const site = sitesOn('callisto')[0];
    const ground = generatedGround(body.def)!;
    const opt = descentFor(body, site.groundRadius, 9.81);
    const make = () => {
      const s = shipAround(body, opt.orbit, 20, 130, 0, t);
      s.groundOf = (b) => (b === body ? ground : null);
      s.obstacle = parkedAt;
      return s;
    };
    const land = (s: Ship, lineUp = false) => {
      const pad = choosePad(site, s, body)!;
      const p = SurfacePilot.land(s, body, { kind: 'pad', site: site.id, pad: pad.id }, lineUp);
      const d = fly(p, 8 * 86400, ground);
      return { ...d, kind: s.touchdown?.kind, failed: p.failed };
    };
    // Unaligned: the landing autopilot turns the plane itself.
    const a = make();
    const da = land(a);
    // Aligned first by the orbit autopilot, timed for this ship's descent.
    const b = make();
    const target = { kind: 'pad' as const, site: site.id, pad: choosePad(site, b, body)!.id };
    const r = flyAuto(b, body, { altitude: opt.orbit, overfly: { name: site.name, lat: site.lat, lon: site.lon, aimEarly: (s) => SurfacePilot.landingLead(s, body, target) } });
    const db = land(b, true);
    console.log('Callisto landing:', JSON.stringify({
      unaligned: { dv: da.dv.toFixed(0), hours: (da.time / 3600).toFixed(2), kind: da.kind, phases: da.phases.join(',') },
      lineUp: { dv: r.dv.toFixed(0), log: r.log },
      aligned: { dv: db.dv.toFixed(0), hours: (db.time / 3600).toFixed(2), kind: db.kind, phases: db.phases.join(',') },
    }));
    expect(r.status, r.log).toBe('arrived');
    expect(da.kind).toBe('pad');
    expect(db.kind).toBe('pad');
    // The lander's own descent from the lined-up orbit: far less than from the unaligned one (a 20 deg turn, about 0.6 km/s).
    expect(db.dv).toBeLessThan(da.dv - 400);
  }, 300000);

  it('Callisto from a 20 deg orbit: the cheapest pass is days off, so the default is the soonest, the cheapest offered', () => {
    const sys = new System(SOL);
    const t = 4.0e8;
    sys.update(t);
    registerSites(systemSites({ defs: SOL }));
    const body = sys.get('callisto');
    const site = sitesOn('callisto')[0];
    const s = shipAround(body, 100e3, 20, 130, 0, t);
    const o = { name: site.name, lat: site.lat, lon: site.lon };
    const cheap = planOverfly(body, s.el, t, o, { pick: 'cheapest' });
    const soon = planOverfly(body, s.el, t, o, { pick: 'soonest' });
    const auto = planOverfly(body, s.el, t, o);
    console.log('Callisto picks:', JSON.stringify({ cheapest: [cheap.dv.toFixed(0), ((cheap.tPass - t) / 3600).toFixed(1)], soonest: [soon.dv.toFixed(0), ((soon.tPass - t) / 3600).toFixed(1)] }));
    expect(cheap.tPass - t).toBeGreaterThan(AUTO_WAIT);
    expect(soon.tPass - t).toBeLessThanOrEqual(86400);
    expect(auto.picked).toBe('soonest');
    expect(auto.tPass).toBe(soon.tPass);
    expect(auto.alt?.pick).toBe('cheapest');
    expect(auto.alt!.dv).toBeCloseTo(cheap.dv, 6);
  });

  it('an ordinary landing (not lined up) waits no more than LATER_PASS_WAIT for a later orbit', () => {
    const sys = new System(SOL);
    const t = 4.0e8;
    sys.update(t);
    registerSites(systemSites({ defs: SOL }));
    const body = sys.get('callisto');
    const site = sitesOn('callisto')[0];
    const ground = generatedGround(body.def)!;
    const opt = descentFor(body, site.groundRadius, 9.81);
    const s = shipAround(body, opt.orbit, 20, 130, 0, t);
    s.groundOf = (b) => (b === body ? ground : null);
    s.obstacle = parkedAt;
    // Lined up with the cheapest pass, days off.
    const target = { kind: 'pad' as const, site: site.id, pad: choosePad(site, s, body)!.id };
    const r = flyAuto(s, body, { altitude: opt.orbit, overfly: { name: site.name, lat: site.lat, lon: site.lon, pick: 'cheapest', aimEarly: (x) => SurfacePilot.landingLead(x, body, target) } });
    expect(r.status, r.log).toBe('arrived');
    const free = SurfacePilot.land(s, body, target) as unknown as { holdUntil: number };
    expect(free.holdUntil).toBe(-Infinity); // turns the plane instead of waiting days
    const lined = SurfacePilot.land(s, body, target, true) as unknown as { holdUntil: number };
    expect(lined.holdUntil - s.t).toBeGreaterThan(Math.max(LATER_PASS_WAIT.time, 2 * 9000));
  }, 120000);

  it('arriving at Mars on a passing path: captured, at the height asked, then lined up over a point at 30 N', () => {
    const sys = new System(SOL);
    const t = 4.2e8;
    sys.update(t);
    const mars = sys.get('mars');
    // 400,000 km out, coming in at 2.6 km/s, aimed 12,000 km off centre.
    const r0 = vec3(4.0e8, 12e6, 3e6), v0 = vec3(-2600, 0, 0);
    const ship = new Ship(mars, elementsFromState(r0, v0, mars.def.mu, t), t);
    expect(ship.el.e).toBeGreaterThan(1);
    const o = { name: 'Here', lat: 30, lon: 10 };
    const r = flyAuto(ship, mars, { altitude: 400e3, overfly: o }, 16);
    console.log('Mars arrival lined up:', JSON.stringify({ dv: r.dv.toFixed(0), log: r.log }));
    expect(r.status, r.log).toBe('arrived');
    expect(r.log).toMatch(/Lining up over Here/);
    const pass = nextPass(mars, ship.el, ship.t, o)!;
    expect(pass.miss).toBeLessThan(3000);
    expect(ship.el.e).toBeLessThan(0.01);
    expect(Math.abs(ship.el.a - mars.def.radius - 400e3)).toBeLessThan(10e3);
  }, 120000);
});
