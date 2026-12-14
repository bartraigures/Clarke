// Winged flight, stages W1-W2 (docs/wings.md): six degrees of freedom on the
// time grid, trimmed level flight, static stability, the holds and the
// trimmed cruise, warp invariance, never NaN; the caloric air-breather and
// hover on the fans with the existing hover guidance.
import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { System } from './system';
import { airOf, density, heightOfPressure, soundSpeed, temperature } from './aero';
import { qmul, qnormalize, type Quat } from './quat';
import { GIG, localG, wingEnvelope } from './wing';
import { CALORIC_ENERGY, fanThrust, shaftEfficiency } from './airbreather';
import { advanceWing, dropWing, handsOn, headingOf, startTransit, transitLeft, wingCtx, wingReadout, wingWarpRate, FAN_AUG, type WingCraft } from './wingflight';
import { fullFlap, stallSpeed } from './wing';
import { rangeBearing } from './surface';
import { latLon, inertialToFixed } from './surface';

const T0 = 4.2e8;
const sys = new System(SOL);
sys.update(T0);
const def = (id: string) => sys.get(id).def;
const ctxOf = (id: string) => { const b = sys.get(id); return wingCtx(b, airOf(b.def)!, T0); };
const finite = (c: WingCraft) => [c.r.x, c.r.y, c.r.z, c.v.x, c.v.y, c.v.z, ...c.q, c.w.x, c.w.y, c.w.z].every(Number.isFinite);

describe('wings W1: six degrees of freedom', () => {
  it('trimmed level flight, hands off: Earth 3 km at 150 m/s holds height within 15 m and speed within 0.5 m/s for 2 min', () => {
    const ctx = ctxOf('earth');
    const c = dropWing(ctx, T0, { h: 3000, V: 150, heading: 1 });
    let hMin = Infinity, hMax = -Infinity;
    for (let k = 1; k <= 120; k++) {
      advanceWing(ctx, c, T0 + k);
      const r = wingReadout(ctx, c);
      hMin = Math.min(hMin, r.h); hMax = Math.max(hMax, r.h);
      expect(Math.abs(r.V - 150)).toBeLessThan(0.5);
    }
    expect(c.mode).toBe('free');
    expect(hMax - 3000).toBeLessThan(15);
    expect(3000 - hMin).toBeLessThan(15);
  });

  it('static stability: after a pitch kick (nose up 6 deg/s) she returns to her trimmed angle of attack, short period damped', () => {
    for (const [id, h, V] of [['earth', 3000, 150], ['titan', 2000, 40], ['earth', 8000, 220]] as const) {
      const ctx = ctxOf(id);
      const c = dropWing(ctx, T0, { h, V });
      const a0 = wingReadout(ctx, c).alpha;
      c.w.y = -6 * (Math.PI / 180); // nose up
      let peak = 0;
      const trace: number[] = [];
      for (let k = 1; k <= 20 * 8; k++) {
        advanceWing(ctx, c, T0 + k / 8);
        const da = wingReadout(ctx, c).alpha - a0;
        trace.push(da);
        peak = Math.max(peak, Math.abs(da));
      }
      const last = trace.slice(-16).map(Math.abs);
      console.log(`${id} ${h / 1e3} km ${V} m/s: kick peak alpha +${peak.toFixed(2)} deg, after 18-20 s within ${Math.max(...last).toFixed(3)} deg`);
      expect(peak).toBeGreaterThan(0.3);
      expect(Math.max(...last)).toBeLessThan(0.15 * peak);
      expect(finite(c)).toBe(true);
    }
  });

  it('dihedral and the fin: a sideslip kick rolls her away from it and the nose comes back into the wind (Dutch roll damped)', () => {
    const ctx = ctxOf('earth');
    const c = dropWing(ctx, T0, { h: 3000, V: 150 });
    c.coord = false;
    c.w.z = 0.05; // nose left: the wind now from her right
    let maxBeta = 0;
    const betas: number[] = [];
    for (let k = 1; k <= 30 * 8; k++) {
      advanceWing(ctx, c, T0 + k / 8);
      const r = wingReadout(ctx, c);
      betas.push(r.beta);
      maxBeta = Math.max(maxBeta, Math.abs(r.beta));
    }
    const tail = betas.slice(-40).map(Math.abs);
    console.log(`yaw kick: sideslip peak ${maxBeta.toFixed(2)} deg, last 5 s within ${Math.max(...tail).toFixed(3)} deg`);
    expect(Math.max(...tail)).toBeLessThan(0.25 * maxBeta);
  });

  it('a stall: full back stick and full rudder at idle stall her inner wing and a wing drops; centred controls at idle recover within 30 s and 2.5 km', () => {
    // A tailless wing with washout: the elevons, trailing edges up, keep the
    // outer wing flying, so full back stick alone only mushes (the centre
    // stalls, the nose drops: benign). Rudder with it yaws her and drops a wing.
    const ctx = ctxOf('earth');
    const c = dropWing(ctx, T0, { h: 6000, V: 90 });
    handsOn(c, { elev: 1, rud: 1, throttle: 0 });
    let stalled = 0, bank = 0;
    for (let k = 1; k <= 20 * 8; k++) {
      advanceWing(ctx, c, T0 + k / 8);
      stalled = Math.max(stalled, c.last.stalled);
      bank = Math.max(bank, Math.abs(wingReadout(ctx, c).bank));
    }
    console.log(`full back stick 20 s: wing stalled ${(stalled * 100).toFixed(0)}%, bank reached ${bank.toFixed(0)} deg, h ${wingReadout(ctx, c).h.toFixed(0)} m`);
    expect(stalled).toBeGreaterThan(0.3);
    expect(bank).toBeGreaterThan(30); // a wing dropped
    expect(finite(c)).toBe(true);
    const h0 = wingReadout(ctx, c).h;
    handsOn(c, { elev: 0, ail: 0, rud: 0, throttle: 0 });
    let flying = -1;
    for (let k = 1; k <= 30 * 8 && flying < 0; k++) {
      advanceWing(ctx, c, T0 + 20 + k / 8);
      const r = wingReadout(ctx, c);
      if (r.alpha > 0 && r.alpha < 10 && c.last.stalled === 0 && Math.abs(c.w.x) + Math.abs(c.w.z) < 0.1) flying = k / 8;
    }
    const r = wingReadout(ctx, c);
    console.log(`recovered (alpha ${r.alpha.toFixed(1)} deg, flowing again) after ${flying} s, ${(h0 - r.h).toFixed(0)} m lost`);
    expect(flying).toBeGreaterThan(0);
    expect(h0 - r.h).toBeLessThan(2500);
  });

  it('never NaN: upside down at speed, at zero air speed with no thrust, tumbling, at Mach 2', () => {
    const ctx = ctxOf('earth');
    const inverted = dropWing(ctx, T0, { h: 5000, V: 150 });
    inverted.q = qnormalize(qmul(inverted.q, [1, 0, 0, 0] as Quat)); // rolled 180 deg
    const still = dropWing(ctx, T0, { h: 5000, V: 0 });
    handsOn(still, { throttle: 0 });
    const tumble = dropWing(ctx, T0, { h: 5000, V: 100 });
    tumble.w = { x: 3, y: -2, z: 1 };
    const fast = dropWing(ctx, T0, { h: 20000, V: 200 });
    fast.v = { x: fast.v.x * 3, y: fast.v.y * 3, z: fast.v.z * 3 };
    for (const c of [inverted, still, tumble, fast]) {
      for (let k = 1; k <= 30; k++) {
        advanceWing(ctx, c, T0 + k);
        expect(finite(c)).toBe(true);
      }
      const r = wingReadout(ctx, c);
      for (const v of Object.values(r)) if (typeof v === 'number') expect(Number.isFinite(v) || v === Infinity).toBe(true);
    }
  });
});

describe('wings W1: the holds and the trimmed cruise', () => {
  it('holds hands-off for 10 min: height within 5 m, speed within 1 m/s, heading within 0.5 deg (Earth 3 km, Titan 2 km, Venus 54 km)', () => {
    for (const [id, h, V] of [['earth', 3000, 150], ['titan', 2000, 40], ['venus', 54000, 120]] as const) {
      const ctx = ctxOf(id);
      const c = dropWing(ctx, T0, { h, V, heading: 1, hold: true });
      let worst = 0, worstV = 0, worstPsi = 0;
      for (let k = 1; k <= 600; k++) {
        advanceWing(ctx, c, T0 + k);
        const r = wingReadout(ctx, c);
        worst = Math.max(worst, Math.abs(r.h - h));
        worstV = Math.max(worstV, Math.abs(r.V - V));
        worstPsi = Math.max(worstPsi, Math.abs(headingOf(ctx, c) - 1));
      }
      console.log(`${id}: hold 10 min in ${c.mode}: height off ${worst.toFixed(2)} m, speed ${worstV.toFixed(3)} m/s, heading ${(worstPsi * 57.3).toFixed(3)} deg`);
      expect(c.mode).toBe('cruise');
      expect(worst).toBeLessThan(5);
      expect(worstV).toBeLessThan(1);
      expect(worstPsi * 57.3).toBeLessThan(0.5);
    }
  });

  it('the holds fly her to a new height, speed and heading (free flight first, then cruise once settled)', () => {
    const ctx = ctxOf('earth');
    const c = dropWing(ctx, T0, { h: 3000, V: 150, heading: 0, hold: true });
    c.hold = { alt: 4000, speed: 180, heading: Math.PI / 2 };
    for (let k = 1; k <= 600; k++) advanceWing(ctx, c, T0 + k);
    const r = wingReadout(ctx, c);
    console.log(`to 4 km, 180 m/s, east: h ${r.h.toFixed(1)}, V ${r.V.toFixed(2)}, heading ${r.heading.toFixed(2)}, ${c.mode}`);
    expect(Math.abs(r.h - 4000)).toBeLessThan(5);
    expect(Math.abs(r.V - 180)).toBeLessThan(1);
    expect(Math.abs(headingOf(ctx, c) * 57.2958 - 90)).toBeLessThan(1);
  });

  it('warp invariance: the same end state at frame steps of 1/60 s and 1.7 s (free flight, cruise, hover)', () => {
    const ctx = ctxOf('earth');
    const make = (kind: string) => {
      if (kind === 'free') { const c = dropWing(ctx, T0, { h: 3000, V: 150 }); handsOn(c, { elev: 0.1, ail: 0.2 }); return c; }
      if (kind === 'cruise') { const c = dropWing(ctx, T0, { h: 3000, V: 150, hold: true }); c.hold!.heading = 0.6; c.hold!.alt = 3300; return c; }
      const c = dropWing(ctx, T0, { h: 40, V: 0 });
      const ll = latLon(inertialToFixed(sys.get('earth'), T0, c.r).r);
      c.hover = { aim: { lat: ll.lat, lon: ll.lon, groundRadius: ctx.R }, to: { x: 60, y: -30, z: 25 }, tol: 1 };
      return c;
    };
    for (const kind of ['free', 'cruise', 'hover', 'transit']) {
      const a = kind === 'transit' ? make('cruise') : make(kind), b = kind === 'transit' ? make('cruise') : make(kind);
      if (kind === 'transit') { a.hold!.heading = b.hold!.heading = 0; a.hold!.alt = b.hold!.alt = 3000; startTransit(ctx, a); startTransit(ctx, b); }
      const span = 120;
      for (let t = 0; t < span; t += 1 / 60) advanceWing(ctx, a, T0 + Math.min(span, t + 1 / 60));
      for (let t = 0; t < span; t += 1.7) advanceWing(ctx, b, T0 + Math.min(span, t + 1.7));
      advanceWing(ctx, a, T0 + span); advanceWing(ctx, b, T0 + span);
      const dr = Math.hypot(a.r.x - b.r.x, a.r.y - b.r.y, a.r.z - b.r.z);
      console.log(`warp invariance, ${kind}: ${dr.toExponential(2)} m apart after ${span} s (t ${a.t} / ${b.t}, mode ${a.mode})`);
      expect(a.t).toBe(b.t);
      expect(dr).toBeLessThan(1e-6);
      expect(finite(a)).toBe(true);
    }
  });

  it('warp caps: x100 in free flight, x10,000 in cruise', () => {
    const ctx = ctxOf('earth');
    const c = dropWing(ctx, T0, { h: 3000, V: 150, hold: true });
    advanceWing(ctx, c, T0 + 10);
    expect(wingWarpRate(c)).toBe(10000);
    handsOn(c, { elev: 0.05 });
    advanceWing(ctx, c, T0 + 11);
    expect(wingWarpRate(c)).toBe(100);
  });
});

describe('wings W2: the caloric air-breather and the fans', () => {
  it('shaft efficiency from the gas and the inlet temperature (docs/wings.md 3.1): Earth air 36%, Titan N2 39%, giants 39-41%', () => {
    const e = GIG.engine;
    const eff = (id: string, h: number) => { const a = airOf(def(id))!; return shaftEfficiency(e, a.gamma, temperature(a, h)); };
    console.log(`shaft efficiency: Earth ${(eff('earth', 0) * 100).toFixed(1)}%, Venus 54 km ${(eff('venus', 54e3) * 100).toFixed(1)}%, Titan ${(eff('titan', 0) * 100).toFixed(1)}%, Uranus 3 bar ${(eff('uranus', heightOfPressure(airOf(def('uranus'))!, 3e5)) * 100).toFixed(1)}%`);
    expect(eff('earth', 0)).toBeCloseTo(0.36, 2);
    expect(eff('titan', 0)).toBeCloseTo(0.39, 2);
    expect(eff('venus', 54e3)).toBeLessThan(eff('earth', 0));
    // Ram heating lowers it.
    expect(shaftEfficiency(e, 1.4, 288, 0.8)).toBeLessThan(shaftEfficiency(e, 1.4, 288, 0));
  });

  it('hover thrust over weight per world (docs/wings.md 3.3): Earth 1.50, Earth 8 km 0.85, Venus decks 1.33, Titan 18.7, Uranus 3 bar 1.64, Saturn 5 bar 0.99', () => {
    const cases: [string, number | null, number | undefined, number][] = [
      ['earth', 0, undefined, 1.5], ['earth', 8, undefined, 0.85], ['venus', 54, undefined, 1.33], ['titan', 0, undefined, 18.7],
      ['titan', 40, undefined, 3.2], ['uranus', null, 3, 1.64], ['saturn', null, 5, 0.99],
    ];
    for (const [id, km, bar, want] of cases) {
      const a = airOf(def(id))!;
      const h = bar !== undefined ? heightOfPressure(a, bar * 1e5) : km! * 1e3;
      const T = fanThrust(GIG.engine, a.gamma, density(a, h), temperature(a, h), soundSpeed(a, h), 0, 0, 1).thrust;
      const tw = T / (GIG.mass * localG(def(id), h));
      console.log(`${id} ${km ?? `${bar} bar`}: hover T/W ${tw.toFixed(2)} (plan ${want})`);
      expect(Math.abs(tw / want - 1)).toBeLessThan(0.06);
    }
  });

  it('a gram of caloric lasts about a week at full power; 0.14 g an hour at 100 MW', () => {
    expect((100e6 * 3600) / CALORIC_ENERGY * 1e3).toBeCloseTo(0.144, 3);
    const ctx = ctxOf('earth');
    const c = dropWing(ctx, T0, { h: 3000, V: 150, hold: true });
    advanceWing(ctx, c, T0 + 3600);
    console.log(`an hour's cruise at 3 km, 150 m/s: ${(c.caloric * 1e3).toFixed(4)} g of caloric`);
    expect(c.caloric * 1e3).toBeLessThan(0.05);
  });

  it('the envelope: hover where the plan says, top speeds and ceilings; generated worlds never NaN', () => {
    for (const id of ['earth', 'venus', 'titan', 'uranus', 'saturn']) {
      const e = wingEnvelope(def(id));
      console.log(`${id}: ref ${(e.ref!.h / 1e3).toFixed(1)} km (${(e.ref!.p / 1e5).toFixed(2)} bar): hover T/W ${e.hoverTW.toFixed(2)}${e.hover ? ' (hovers)' : ''}, top ${e.ref!.top.toFixed(0)} m/s (Mach ${(e.ref!.top / e.ref!.a).toFixed(2)}), ceiling ${(e.ceiling / 1e3).toFixed(1)} km`);
    }
    expect(wingEnvelope(def('earth')).hover).toBe(true);
    expect(wingEnvelope(def('titan')).hover).toBe(true);
    expect(wingEnvelope(def('saturn')).hover).toBe(false);
  });
});

describe('wings W2: hover on the fans (surface.ts guideHoverTo)', () => {
  for (const id of ['earth', 'titan']) {
    it(`${id}: from rest in the air at 40 m, hover across to a point 60 m east, 30 m south, 25 m up and hold it`, () => {
      const ctx = ctxOf(id);
      const body = sys.get(id);
      const c = dropWing(ctx, T0, { h: 40, V: 0 });
      const ll = latLon(inertialToFixed(body, T0, c.r).r);
      c.hover = { aim: { lat: ll.lat, lon: ll.lon, groundRadius: ctx.R }, to: { x: 60, y: -30, z: 25 }, tol: 1 };
      let lowest = Infinity;
      for (let k = 1; k <= 120 * 4; k++) {
        advanceWing(ctx, c, T0 + k / 4);
        lowest = Math.min(lowest, wingReadout(ctx, c).clear);
        expect(c.status).toBe('flying');
      }
      const fr = inertialToFixed(body, c.t, c.r).r;
      const now = latLon(fr);
      const R = ctx.R;
      const k = Math.PI / 180; // latLon gives degrees
      const east = (now.lon - ll.lon) * k * R * Math.cos(ll.lat * k), north = (now.lat - ll.lat) * k * R;
      const r = wingReadout(ctx, c);
      console.log(`${id} hover: at ${east.toFixed(2)} E ${north.toFixed(2)} N, wheels ${r.clear.toFixed(2)} m up, pitch ${r.pitch.toFixed(1)} bank ${r.bank.toFixed(1)}, throttle ${r.throttle.toFixed(3)}, lowest ${lowest.toFixed(1)} m`);
      expect(Math.abs(east - 60)).toBeLessThan(2);
      expect(Math.abs(north + 30)).toBeLessThan(2);
      expect(Math.abs(r.clear - 25)).toBeLessThan(2);
      expect(Math.abs(r.pitch)).toBeLessThan(5);
      expect(Math.abs(r.bank)).toBeLessThan(5);
      expect(lowest).toBeGreaterThan(10);
    });
  }
});

describe('the transition: key 2 at speed slows her to a hover over a point ahead (owner, 2026-12-14)', () => {
  const D = Math.PI / 180;
  for (const [id, V, most] of [['earth', 110, 6000], ['titan', 40, 2500], ['titan', 120, 8000]] as const) {
    it(`${id}, 300 m up at ${V} m/s: a stable hover over the point within ${most / 1e3} km, never stalled, pitch within 20 deg, height within 60 m`, () => {
      const ctx = ctxOf(id), body = sys.get(id);
      const c = dropWing(ctx, T0, { h: 300, V, heading: 1, hold: true });
      advanceWing(ctx, c, T0 + 5);
      const ll0 = latLon(inertialToFixed(body, c.t, c.r).r);
      const { dist } = startTransit(ctx, c);
      const aim = c.transit!.aim;
      expect(c.cmd.flap).toBe(fullFlap(GIG));
      let pMax = -90, pMin = 90, stall = 0, hMin = Infinity, hMax = -Infinity, hoverAt = -1, t = T0 + 5;
      const g = ctx.mu / (c.r.x ** 2 + c.r.y ** 2 + c.r.z ** 2);
      for (let k = 0; k < 300 * 4 && c.status === 'flying'; k++) {
        t += 0.25;
        advanceWing(ctx, c, t);
        const r = wingReadout(ctx, c);
        pMax = Math.max(pMax, r.pitch); pMin = Math.min(pMin, r.pitch);
        hMin = Math.min(hMin, r.h); hMax = Math.max(hMax, r.h);
        // The wing's stall, while the wing flies her (above 0.6 of the slats' stall).
        if (r.V > 0.6 * stallSpeed(GIG, fullFlap(GIG), c.last.rho, c.mass * g)) stall = Math.max(stall, r.stalled);
        if (hoverAt < 0 && c.hover) hoverAt = t - T0;
      }
      const r = wingReadout(ctx, c), ll = latLon(inertialToFixed(body, c.t, c.r).r);
      const off = rangeBearing(aim.lat, aim.lon, ll.lat, ll.lon, aim.groundRadius).range;
      const went = rangeBearing(ll0.lat, ll0.lon, ll.lat, ll.lon, aim.groundRadius).range;
      console.log(`transition, ${id} ${V} m/s: point ${dist.toFixed(0)} m ahead; hovering after ${hoverAt.toFixed(0)} s; stopped ${went.toFixed(0)} m on, ${off.toFixed(1)} m from the point, ${r.groundSpeed.toFixed(2)} m/s; pitch ${pMin.toFixed(1)} to ${pMax.toFixed(1)} deg; height ${hMin.toFixed(0)}-${hMax.toFixed(0)} m; stalled ${stall.toFixed(2)}`);
      expect(c.status).toBe('flying');
      expect(c.hover).not.toBeNull();
      expect(transitLeft(ctx, c)).toBeNull();
      expect(hoverAt).toBeGreaterThan(0);
      expect(r.groundSpeed).toBeLessThan(0.5);
      expect(off).toBeLessThan(5);
      expect(went).toBeLessThan(most);
      expect(Math.max(pMax, -pMin)).toBeLessThan(20);
      expect(Math.abs(r.pitch)).toBeLessThan(3);
      expect(stall).toBeLessThan(0.05);
      expect(hMax - 300).toBeLessThan(60);
      expect(300 - hMin).toBeLessThan(60);
      expect(finite(c)).toBe(true);
      void D;
    });
  }

  it('the fans\' ram drag: full power, nacelles up at 95 m/s brakes her hard (it is the air they swallow, losing its speed across them)', () => {
    const ctx = ctxOf('earth');
    const c = dropWing(ctx, T0, { h: 300, V: 95, heading: 1 });
    handsOn(c, { flap: fullFlap(GIG), tilt: 90 * (Math.PI / 180), throttle: 0.05 });
    advanceWing(ctx, c, T0 + 12); // the nacelles swing up
    handsOn(c, { throttle: 1 });
    const V0 = wingReadout(ctx, c).V;
    advanceWing(ctx, c, T0 + 22);
    const r = wingReadout(ctx, c);
    console.log(`ram drag: ${V0.toFixed(0)} to ${r.V.toFixed(0)} m/s in 10 s at full power, nacelles up (ram ${(-c.ram!.x / 1e3).toFixed(0)} kN now)`);
    expect(r.V).toBeLessThan(V0 - 10);
    expect(-c.ram!.x).toBeGreaterThan(0.4 * c.mass * 9.8);
  });

  it('the owner\'s crash, 2026-12-14: slowing by hand, slats out, nacelles up, then full power at about 90 m/s: the fans\' attitude hold keeps her within 20 deg; she does not pitch up and stall', () => {
    const ctx = ctxOf('earth');
    const c = dropWing(ctx, T0, { h: 300, V: 95, heading: 1 });
    // Hands on: stick held back a little (as the owner held her off), throttle closed, slats, nacelles up.
    handsOn(c, { throttle: 0, flap: fullFlap(GIG), tilt: 90 * (Math.PI / 180), elev: c.ctl.elev + 0.1 });
    let t = T0, pMax = -90, pMin = 90, aug = false;
    for (let k = 0; k < 60 * 4 && c.status === 'flying'; k++) {
      t += 0.25;
      if (k === 40) handsOn(c, { throttle: 1 });
      advanceWing(ctx, c, t);
      const r = wingReadout(ctx, c);
      if (k > 40) { pMax = Math.max(pMax, r.pitch); pMin = Math.min(pMin, r.pitch); aug ||= !!c.aug; }
    }
    const r = wingReadout(ctx, c);
    console.log(`full power at ${'~90'} m/s, nacelles up: pitch ${pMin.toFixed(1)} to ${pMax.toFixed(1)} deg; after 50 s ${r.V.toFixed(0)} m/s, ${r.h.toFixed(0)} m, ${c.status}`);
    expect(aug).toBe(true);
    expect(c.status).toBe('flying');
    expect(Math.max(pMax, -pMin)).toBeLessThan(FAN_AUG.pitchMax / (Math.PI / 180) + 1);
  });

  it('the fans\' attitude hold lets go off the fans: nacelles forward, she flies on her surfaces again', () => {
    const ctx = ctxOf('earth');
    const c = dropWing(ctx, T0, { h: 300, V: 0 });
    handsOn(c, { throttle: c.ctl.throttle });
    advanceWing(ctx, c, T0 + 1);
    expect(c.aug).toBeTruthy();
    handsOn(c, { tilt: 0, throttle: 1 });
    advanceWing(ctx, c, T0 + 30);
    expect(c.aug).toBeFalsy();
    expect(c.status).toBe('flying');
  });
});
