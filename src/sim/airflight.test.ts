import { describe, expect, it } from 'vitest';
import { apoapsis, periapsis, stateAt, vec3, type Vec3 } from './kepler';
import { SOL } from './sol';
import { System, type Body } from './system';
import { Ship, airWarpRate, predict } from './ship';
import { airOf, density, type AirTrim } from './aero';
import { bodyFrame } from './surface';
import { entryState } from './airflight';
import { parkingRadius } from './autopilot';

const T0 = 4.2e8;
const sys = new System(SOL);
sys.update(T0);
const body = (id: string) => sys.get(id);

/** A Packet (full tanks unless dry) `lead` s before the air top on an orbit apo x peri (km), holding a trim. */
function packetFor(b: Body, apoKm: number, periKm: number, trim: AirTrim | null, o: { dry?: boolean; polar?: boolean; lead?: number } = {}): Ship {
  const s = entryState(b, { apo: apoKm * 1e3, peri: periKm * 1e3, t: T0, lead: o.lead ?? 60, polar: o.polar });
  const ship = new Ship(b, s.el, T0);
  if (o.dry) ship.dvSpent = ship.dvCapacity; // tanks empty: dry mass only
  ship.setTrim(trim);
  return ship;
}

/** Fly her until she is out of the air again (climbing), down, lost, or tMax passes; frames of `step` s. */
function flyPass(ship: Ship, step: number, tMax: number, stopAlt = -Infinity): { maxQ: number } {
  const t1 = ship.t + tMax;
  let wasIn = false, maxQ = 0;
  while (ship.t < t1 && !ship.crashed && !ship.landed) {
    ship.advance(Math.min(t1, ship.t + step));
    const inAir = !!ship.airNow;
    if (inAir) maxQ = Math.max(maxQ, ship.airNow!.q);
    if (wasIn && !inAir) break;
    wasIn = wasIn || inAir;
    if (Math.hypot(ship.r.x, ship.r.y, ship.r.z) - ship.parent.def.radius < stopAlt) break;
  }
  return { maxQ };
}

const kms = (x: number) => (x / 1e3).toFixed(1);

describe('passes and entries (docs/atmospheres.md 2)', () => {
  it('Mars: a broadside pass at 65 km, full tanks, takes about 2,000 km off the apoapsis', () => {
    const mars = body('mars');
    const ship = packetFor(mars, 20000, 65, { mode: 'broadside', bank: 0 }, { polar: true });
    const apo0 = apoapsis(ship.el) - mars.def.radius;
    flyPass(ship, 30, 6 * 3600);
    expect(ship.crashed).toBe(false);
    const drop = apo0 - (apoapsis(ship.el) - mars.def.radius);
    console.log(`Mars pass, broadside, 65 km: apoapsis down ${kms(drop)} km; peak ${(ship.airPeak.heat / 1e3).toFixed(1)} kW/m², ${ship.airPeak.g.toFixed(3)} g, ${ship.airPeak.q.toFixed(0)} Pa; hull ${ship.hull.toFixed(3)}`);
    // The plan: 1,215 km at 70 km and 3,545 at 60 (log-interpolated: 2,075 at 65), within 20%.
    expect(drop / 2075e3).toBeGreaterThan(0.8);
    expect(drop / 2075e3).toBeLessThan(1.2);
    expect(ship.airPeak.heat).toBeGreaterThan(15e3);
    expect(ship.airPeak.heat).toBeLessThan(45e3);
  });

  it('Earth: the Packet tail-first from low orbit, no shield, is lost', () => {
    const earth = body('earth');
    const ship = packetFor(earth, 390, 20, { mode: 'tail', bank: 0 });
    flyPass(ship, 10, 3 * 3600);
    console.log(`Earth entry, tail-first: ${ship.crashed ? ship.wreckedOn ?? 'impact' : 'survived'}; peak ${(ship.airPeak.heat / 1e6).toFixed(2)} MW/m², ${ship.airPeak.g.toFixed(1)} g; tail ${ship.skin.T.tail.toFixed(0)} K`);
    expect(ship.crashed).toBe(true);
    expect(ship.wreckedOn).toMatch(/^(burnt|broke) up in the air of Earth/);
  });

  it('Titan: tail-first from low orbit, full tanks, no shield, survives to terminal speed', () => {
    const titan = body('titan');
    const top = airOf(titan.def)!.top;
    // From a round orbit just above the air, the drive lowering the periapsis to 200 km: a shallow entry, as the plan's 2.5.
    const ship = packetFor(titan, top / 1e3 + 30, 200, { mode: 'tail', bank: 0 });
    flyPass(ship, 10, 6 * 3600, 5000);
    const sp = ship.airNow?.V ?? 0;
    console.log(`Titan entry, tail-first: ${ship.crashed ? ship.wreckedOn ?? 'impact' : 'flying'} at ${kms(Math.hypot(ship.r.x, ship.r.y, ship.r.z) - titan.def.radius)} km, ${sp.toFixed(0)} m/s through the air; peak ${(ship.airPeak.heat / 1e3).toFixed(1)} kW/m², ${ship.airPeak.g.toFixed(2)} g; tail ${ship.skin.T.tail.toFixed(0)} K; hull ${ship.hull.toFixed(3)}`);
    expect(ship.crashed).toBe(false);
    expect(ship.hull).toBeGreaterThan(0.99);
    expect(sp).toBeLessThan(150);
    expect(ship.airPeak.heat).toBeLessThan(25e3);
  });
});

describe('time warp, saving, prediction', () => {
  const end = (s: Ship) => ({ r: { ...s.r }, v: { ...s.v }, t: s.t, Q: s.skin.Q.belly + s.skin.Q.tail + s.skin.Q.side + s.skin.Q.nose });
  const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  it('the same Mars pass at x1 and at x1,000 ends within a metre, with the same heat taken', () => {
    const mars = body('mars');
    const a = packetFor(mars, 3000, 60, { mode: 'broadside', bank: 0 }, { lead: 5 });
    const b = packetFor(mars, 3000, 60, { mode: 'broadside', bank: 0 }, { lead: 5 });
    const tEnd = a.t + 1500;
    // x1: frames of 1/60 s. x1,000: frames of 16.7 s.
    while (a.t < tEnd) a.advance(Math.min(tEnd, a.t + 1 / 60));
    while (b.t < tEnd) b.advance(Math.min(tEnd, b.t + 1000 / 60));
    const A = end(a), B = end(b);
    console.log(`x1 vs x1000 after the pass: ${gap(A.r, B.r).toFixed(4)} m, ${gap(A.v, B.v).toExponential(2)} m/s; heat ${(A.Q / 1e6).toFixed(4)} vs ${(B.Q / 1e6).toFixed(4)} MJ/m²`);
    expect(a.airPeak.q).toBeGreaterThan(10);
    expect(gap(A.r, B.r)).toBeLessThan(1);
    expect(Math.abs(A.Q - B.Q) / A.Q).toBeLessThan(1e-3);
  });

  it('the game\'s frame loop (60 frames a second, warp capped by airWarpRate) flies one Mars pass alike at x1, x20 and x200, as the first-order drag estimate says', () => {
    const mars = body('mars');
    const drops: number[] = [];
    let one: Ship | null = null;
    for (const warp of [1, 20, 200]) {
      // As space.air.pass(): 20,000 x 65 km, broadside, polar, two minutes short of the air.
      const ship = packetFor(mars, 20000, 65, { mode: 'broadside', bank: 0 }, { polar: true, lead: 120 });
      const apo0 = apoapsis(ship.el);
      let t = ship.t, was = false;
      for (let i = 0; i < 1e6; i++) {
        t += (1 / 60) * Math.min(warp, airWarpRate(ship, t)); // main.ts: state.t += dt * WARPS[min(warp, warpLimit())]
        ship.advance(t);
        if (ship.airNow) was = true;
        else if (was) break; // out again: main.ts stops the warp here
      }
      expect(ship.airNow).toBeNull();
      drops.push(apo0 - apoapsis(ship.el));
      one = ship;
    }
    // First-order estimate: the drag of the vacuum Kepler path (no feedback); its work W per kg
    // takes 1/a up by 2 W / mu (energy -mu / 2a), and with the periapsis kept the apoapsis drops by 2 da.
    // (The closed form sqrt(2 pi r_p H) misses that her path curves less than the ground:
    // with e = 0.74 the drag arc is sqrt((1 + e) / e) = 1.5 times longer.)
    const ship = one!, air = airOf(mars.def)!, R = mars.def.radius, mu = mars.def.mu;
    const cdA = (ship.airPeak.g * 9.80665 * ship.airMass) / ship.airPeak.q; // her drag area, as flown
    const el = packetFor(mars, 20000, 65, null, { polar: true, lead: 120 }).el;
    const w = bodyFrame(mars, T0).w, r = vec3(), v = vec3();
    let work = 0;
    const tp = el.epoch, dt = 0.25;
    for (let t = tp - 900; t < tp + 900; t += dt) {
      stateAt(el, mu, t, r, v);
      const h = Math.hypot(r.x, r.y, r.z) - R;
      if (h > air.top) continue;
      const ux = v.x - (w.y * r.z - w.z * r.y), uy = v.y - (w.z * r.x - w.x * r.z), uz = v.z - (w.x * r.y - w.y * r.x);
      const vr = Math.hypot(ux, uy, uz);
      const D = 0.5 * density(air, h) * vr * cdA / ship.airMass; // per unit of vr: drag/m = D vr
      work += D * (ux * v.x + uy * v.y + uz * v.z) * dt;
    }
    const est = 2 * (el.a - 1 / (1 / el.a + (2 * work) / mu));
    console.log(`frame loop, Mars pass: x1 ${kms(drops[0])} km, x20 ${kms(drops[1])}, x200 ${kms(drops[2])}; first-order drag estimate ${kms(est)} km`);
    for (const d of drops) {
      expect(Math.abs(d - drops[0])).toBeLessThan(1); // metres
      expect(Math.abs(d / 1784e3 - 1)).toBeLessThan(0.03); // the pass test above
      expect(Math.abs(d / est - 1)).toBeLessThan(0.03);
    }
  });

  it('saved mid-pass and loaded, she flies on exactly as before', () => {
    const mars = body('mars');
    const a = packetFor(mars, 3000, 60, { mode: 'belly', bank: 0.5 }, { lead: 5 });
    while (!a.airNow || a.airNow.q < 50) a.advance(a.t + 2);
    const snap = JSON.parse(JSON.stringify(a.snapshot()));
    const b = new Ship(mars, a.el, a.t);
    b.restore(snap, (id) => sys.get(id));
    const tEnd = a.t + 900;
    while (a.t < tEnd) a.advance(Math.min(tEnd, a.t + 5));
    while (b.t < tEnd) b.advance(Math.min(tEnd, b.t + 5));
    expect(gap(a.r, b.r)).toBe(0);
    expect(a.skin.T.belly).toBe(b.skin.T.belly);
    expect(b.airTrim).toEqual(a.airTrim);
  });

  it('the drawn path through a pass ends where the flown pass ends', () => {
    const mars = body('mars');
    const ship = packetFor(mars, 3000, 60, { mode: 'broadside', bank: 0 }, { lead: 120 });
    const p = predict(ship);
    const i = p.findIndex((x) => x.end === 'aero');
    expect(i).toBeGreaterThan(0);
    expect(p[i - 1].end).toBe('air');
    const leg = p[i], n = leg.path!.length;
    const tOut = leg.t1;
    while (ship.t < tOut) ship.advance(Math.min(tOut, ship.t + 10));
    const drawn = { x: leg.path![n - 3], y: leg.path![n - 2], z: leg.path![n - 1] };
    const off = gap(drawn, ship.r);
    console.log(`prediction vs flight at the pass's end: ${off.toFixed(1)} m (Float32 path)`);
    expect(off).toBeLessThan(500);
    // After the pass, the orbit predicted is the orbit flown.
    expect(Math.abs(apoapsis(p[i].el) - apoapsis(ship.el))).toBeLessThan(2000);
  });
});

describe('parking orbits', () => {
  it('lie above every body\'s air', () => {
    for (const b of sys.bodies) {
      const air = airOf(b.def);
      if (!air || !(b.soi > 0)) continue;
      expect(parkingRadius(b) - b.def.radius, b.def.id).toBeGreaterThan(air.top + 10e3);
    }
    expect(periapsis({ a: 1, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 })).toBe(1);
  });
});
