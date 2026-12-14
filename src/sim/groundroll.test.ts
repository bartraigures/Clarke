// Winged flight on the ground, stage W3 (docs/wings.md 4.6): parked, the
// take-off roll, touchdown and the landing roll, the touchdown rule, nose
// wheel steering, a vertical landing on the fans, belly and wingtip strikes,
// the same steps at any frame length.
import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { System } from './system';
import { airOf } from './aero';
import { inertialToFixed, latLon } from './surface';
import { GIG, fullFlap, stallSpeed } from './wing';
import { advanceWing, dropWing, groundSpeed, handsOn, parkWing, snapWing, unsnapWing, wingCtx, wingReadout, type WingCraft, type WingCtx } from './wingflight';
import { GIG_GEAR, judgeScrape, judgeWheels, steerAngle, tailStrike } from './groundroll';
import { airHere } from './aero';

const T0 = 4.2e8;
const D = Math.PI / 180;
const sys = new System(SOL);
sys.update(T0);
/** A world's context: mean-radius ground, paved and smooth everywhere (a strip), unless rough. */
const ctxOf = (id: string, rough = false): WingCtx => {
  const b = sys.get(id);
  const ctx = wingCtx(b, airOf(b.def)!, T0);
  ctx.surface = () => ({ radius: ctx.R, footing: rough ? 'rock' : 'paved', smooth: !rough });
  return ctx;
};
const where = (ctx: WingCtx, c: WingCraft) => latLon(inertialToFixed(ctx.body, c.t, c.r).r);
const metres = (ctx: WingCtx, a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const R = ctx.R, dl = (b.lat - a.lat) * D, dn = (b.lon - a.lon) * D * Math.cos(a.lat * D);
  return R * Math.hypot(dl, dn);
};

/** Roll her down the ground at full throttle, slats out, rotating at vr; returns the roll to lift-off and whether she climbed away. */
function takeOff(id: string, throttle = 1, frame = 1 / 32): { roll: number; liftV: number; climbed: boolean; c: WingCraft; ctx: WingCtx } {
  const ctx = ctxOf(id);
  const c = parkWing(ctx, T0, { lat: 0, lon: 0, heading: 90 * D });
  const g = ctx.mu / (ctx.R * ctx.R);
  const rho = airHere(ctx.air, 0).rho;
  const vr = 1.1 * stallSpeed(GIG, fullFlap(GIG), rho, GIG.mass * g);
  const p0 = where(ctx, c);
  handsOn(c, { throttle, flap: fullFlap(GIG), tilt: 0 });
  c.brake = 0;
  let t = T0, roll = NaN, liftV = NaN;
  for (let k = 0; k < 120 / frame && t < T0 + 120; k++) {
    t += frame;
    advanceWing(ctx, c, t);
    const r = wingReadout(ctx, c);
    // The pilot: stick back from vr to hold 10 deg of pitch, easing off as it comes (rates damped).
    c.cmd.elev = r.V > vr ? Math.max(-1, Math.min(1, 0.25 * (10 - r.pitch) + 2 * c.w.y)) : 0;
    if (Number.isNaN(roll) && c.wow === 0 && c.airborne > 1) { roll = metres(ctx, p0, where(ctx, c)); liftV = r.V; }
    if (c.status !== 'flying') break;
  }
  return { roll, liftV, climbed: c.status === 'flying' && wingReadout(ctx, c).clear > 30, c, ctx };
}

describe('wings W3: on the ground', () => {
  it('parked: stays where she is, level, turning with the ground, for an hour', () => {
    const ctx = ctxOf('earth');
    const c = parkWing(ctx, T0, { lat: 0.25, lon: 9.95, heading: 30 * D });
    const p0 = where(ctx, c);
    advanceWing(ctx, c, T0 + 3600);
    expect(c.status).toBe('down');
    const p1 = where(ctx, c);
    expect(metres(ctx, p0, p1)).toBeLessThan(0.01);
    const r = wingReadout(ctx, c);
    expect(Math.abs(r.pitch)).toBeLessThan(0.1);
    expect(Math.abs(r.bank)).toBeLessThan(0.1);
    expect(Math.abs(r.heading - 30)).toBeLessThan(0.1);
  });

  it('a rolling take-off: Earth at sea level in a few hundred metres, Titan in about a hundred; she climbs away', () => {
    const earth = takeOff('earth');
    const titan = takeOff('titan', 0.08); // a touch of throttle on Titan: full power there is 19 times her weight
    console.log(`take-off roll: Earth ${earth.roll.toFixed(0)} m at ${earth.liftV.toFixed(1)} m/s; Titan ${titan.roll.toFixed(1)} m at ${titan.liftV.toFixed(1)} m/s`);
    expect(earth.climbed).toBe(true);
    expect(titan.climbed).toBe(true);
    expect(earth.roll).toBeGreaterThan(80);
    expect(earth.roll).toBeLessThan(700);
    expect(titan.roll).toBeLessThan(150);
    expect(earth.c.touch).toBeNull(); // never touched down hard on the way
  });

  it('the same take-off at any frame length: the same steps, the same state', () => {
    // Inputs on a fixed timetable (at whole multiples of every frame length tried), so only the frames differ.
    const run = (frame: number) => {
      const ctx = ctxOf('earth');
      const c = parkWing(ctx, T0, { lat: 0, lon: 0, heading: 90 * D });
      handsOn(c, { throttle: 1, flap: fullFlap(GIG) });
      c.brake = 0;
      let t = T0;
      for (let k = 1; t < T0 + 30 - 1e-9; k++) {
        t = T0 + k * frame;
        advanceWing(ctx, c, t);
        // (Set once both have flown to the same time: an input applies to the steps not yet taken.)
        if (Math.abs(t - (T0 + 10)) < 1e-9) c.cmd.elev = 0.5;
        if (Math.abs(t - (T0 + 15)) < 1e-9) c.cmd.elev = 0.1;
      }
      return c;
    };
    const a = run(1 / 64), b = run(1.25);
    expect(a.t).toBe(b.t);
    expect(Math.hypot(a.r.x - b.r.x, a.r.y - b.r.y, a.r.z - b.r.z)).toBeLessThan(1e-6);
    expect(a.wow).toBe(0); // and she is in the air by then
  });

  it('a landing: settling onto her wheels at a gentle sink, then the brakes stop her on a strip', () => {
    for (const id of ['earth', 'titan']) {
      const ctx = ctxOf(id);
      const g = ctx.mu / (ctx.R * ctx.R);
      const rho = airHere(ctx.air, 0).rho;
      const V = 1.3 * stallSpeed(GIG, fullFlap(GIG), rho, GIG.mass * g);
      const c = dropWing(ctx, T0, { h: GIG.gearHeight + 2, V, heading: 0, flap: fullFlap(GIG) });
      expect(c.gearDown).toBe(true);
      const thr = c.ctl.throttle;
      handsOn(c, { throttle: thr * 0.6 });
      let t = T0, p0: { lat: number; lon: number } | null = null, roll = 0;
      for (let k = 0; k < 4000 && c.status === 'flying'; k++) {
        t += 1 / 16;
        advanceWing(ctx, c, t);
        if (c.wow > 0 && !p0) {
          // The mains are down: throttle closed, the nose lowered onto its wheel, then the brakes.
          p0 = where(ctx, c);
          handsOn(c, { throttle: 0, elev: -0.4 });
        }
        if (p0 && c.wow === 3) { c.brake = 1; c.cmd.elev = 0; }
      }
      if (p0) roll = metres(ctx, p0, where(ctx, c));
      console.log(`${id}: touchdown ${c.touch?.kind} (${c.touch?.reason}), approach ${V.toFixed(1)} m/s, landing roll ${roll.toFixed(0)} m, now ${c.status}`);
      expect(c.touch?.kind).toBe('gentle');
      expect(c.status).toBe('down');
      expect(roll).toBeLessThan(id === 'earth' ? 700 : 150);
    }
  });

  it('nose-wheel steering: pedal right turns her right at taxi speed', () => {
    const ctx = ctxOf('earth');
    const c = parkWing(ctx, T0, { lat: 0, lon: 0, heading: 0 });
    handsOn(c, { throttle: 0.08 });
    c.brake = 0;
    let t = T0;
    for (let k = 0; k < 20 * 32; k++) { t += 1 / 32; advanceWing(ctx, c, t); if (k === 4 * 32) c.cmd.throttle = 0.01; }
    const h0 = wingReadout(ctx, c).heading, v0 = groundSpeed(ctx, c);
    expect(v0).toBeGreaterThan(2);
    expect(v0).toBeLessThan(20);
    handsOn(c, { rud: 1 });
    for (let k = 0; k < 4 * 32; k++) { t += 1 / 32; advanceWing(ctx, c, t); }
    const h1 = wingReadout(ctx, c).heading;
    console.log(`taxi ${v0.toFixed(1)} m/s: heading ${h0.toFixed(1)} -> ${h1.toFixed(1)} deg in 4 s with the pedal right`);
    expect(((h1 - h0 + 540) % 360) - 180).toBeGreaterThan(10);
    expect(c.status).toBe('flying');
    expect(c.wow).toBe(3);
  });

  it('a vertical landing on the fans anywhere: hover down onto the wheels, parked', () => {
    for (const id of ['earth', 'titan']) {
      const ctx = ctxOf(id);
      const c = dropWing(ctx, T0, { h: 30, V: 0, heading: 0 });
      const ll = where(ctx, c);
      c.hover = { aim: { lat: ll.lat, lon: ll.lon, groundRadius: ctx.R }, to: { x: 0, y: 0, z: 0 }, tol: 1 };
      let t = T0;
      for (let k = 0; k < 240 * 4 && c.status === 'flying'; k++) { t += 0.25; advanceWing(ctx, c, t); }
      console.log(`${id} vertical: ${c.status}, ${c.touch?.kind} ${c.touch?.reason}`);
      expect(c.touch?.kind).toBe('gentle');
      expect(c.status).toBe('down');
    }
  });

  it('the gear up: a belly landing, badly scraped; a wingtip dug in at speed: a crash', () => {
    const ctx = ctxOf('earth');
    const g = ctx.mu / (ctx.R * ctx.R);
    const V = 1.3 * stallSpeed(GIG, fullFlap(GIG), 1.225, GIG.mass * g);
    const c = dropWing(ctx, T0, { h: GIG.gearHeight + 2, V, heading: 0, flap: fullFlap(GIG) });
    c.gearDown = false; c.gearPos = 0;
    handsOn(c, { throttle: c.ctl.throttle * 0.5 });
    let t = T0;
    for (let k = 0; k < 2000 && c.status === 'flying'; k++) { t += 1 / 16; advanceWing(ctx, c, t); }
    handsOn(c, { throttle: 0 });
    for (let k = 0; k < 4000 && c.status === 'flying'; k++) { t += 1 / 16; advanceWing(ctx, c, t); }
    console.log(`gear up: ${c.status} (${c.why}): ${c.touch?.reason}, damage ${c.damage.toFixed(2)}`);
    expect(c.why).toMatch(/belly/);
    expect(c.damage).toBeGreaterThan(0.25);
    expect(c.status).toBe('down');
    // Banked hard onto the ground at speed.
    const d = dropWing(ctx, T0, { h: GIG.gearHeight + 3, V, heading: 0, flap: fullFlap(GIG) });
    handsOn(d, { throttle: d.ctl.throttle * 0.4, ail: 1, rud: -1 });
    t = T0;
    for (let k = 0; k < 2000 && d.status === 'flying'; k++) { t += 1 / 16; advanceWing(ctx, d, t); }
    console.log(`banked: ${d.status}: ${d.why}`);
    expect(d.status).toBe('crashed');
  });

  it('the touchdown rule: gentle, hard, crash; liquid and the gear up lose her', () => {
    const base = { sink: 1, side: 0.5, along: 50, pitch: 5 * D, bank: 1 * D, footing: 'paved' as const, smooth: true };
    expect(judgeWheels(GIG_GEAR, base, 0).kind).toBe('gentle');
    expect(judgeWheels(GIG_GEAR, { ...base, sink: 4 }, 0).kind).toBe('hard');
    expect(judgeWheels(GIG_GEAR, { ...base, sink: 4 }, 0).damage).toBeGreaterThan(0);
    expect(judgeWheels(GIG_GEAR, { ...base, sink: 7 }, 0).kind).toBe('crash');
    expect(judgeWheels(GIG_GEAR, { ...base, side: 4 }, 0).kind).toBe('hard');
    expect(judgeWheels(GIG_GEAR, { ...base, bank: 8 * D }, 0).kind).toBe('hard');
    expect(judgeWheels(GIG_GEAR, { ...base, bank: 11 * D }, 0).kind).toBe('crash');
    expect(judgeWheels(GIG_GEAR, { ...base, pitch: 15 * D }, 0).kind).toBe('gentle'); // a flying wing lands nose high
    expect(judgeWheels(GIG_GEAR, { ...base, pitch: 19 * D }, 0).kind).toBe('hard');
    expect(tailStrike(GIG_GEAR) / D).toBeGreaterThan(17);
    expect(judgeWheels(GIG_GEAR, { ...base, pitch: -3 * D }, 0).kind).toBe('hard');
    expect(judgeWheels(GIG_GEAR, { ...base, footing: 'sea' }, 0).kind).toBe('crash');
    expect(judgeWheels(GIG_GEAR, { ...base, footing: 'rock', smooth: false }, 0).kind).toBe('hard'); // fast over open rock
    expect(judgeWheels(GIG_GEAR, { ...base, footing: 'soil', smooth: false }, 0).kind).toBe('gentle');
    expect(judgeWheels(GIG_GEAR, { ...base, refuse: 'came down on the world itself' }, 0).kind).toBe('crash');
    const tail = GIG_GEAR.strike.find((k) => k.kind === 'tail')!, tip = GIG_GEAR.strike.find((k) => k.kind === 'tip')!, belly = GIG_GEAR.strike.find((k) => k.kind === 'belly')!;
    expect(judgeScrape(tail, 0.5, 60, true, 0, base).kind).toBe('hard');
    expect(judgeScrape(tail, 5, 60, true, 0, base).kind).toBe('crash');
    expect(judgeScrape(tip, 0.5, 50, true, 0, base).kind).toBe('crash');
    expect(judgeScrape(tip, 0.5, 5, true, 0, base).kind).toBe('hard');
    expect(judgeScrape(belly, 1, 50, false, 0, base).damage).toBeGreaterThan(0.3);
    expect(steerAngle(GIG_GEAR, 1, 0)).toBeCloseTo(GIG_GEAR.steerMax);
    expect(steerAngle(GIG_GEAR, 1, 30)).toBeLessThan(5 * D);
  });

  it('saved and restored mid-roll, she rolls on exactly as before', () => {
    const a = takeOff('earth');
    const s = JSON.parse(JSON.stringify(snapWing(a.c)));
    const b = unsnapWing(s, { gig: GIG })!;
    advanceWing(a.ctx, a.c, a.c.t + 20);
    advanceWing(a.ctx, b, b.t + 20);
    expect(Math.hypot(a.c.r.x - b.r.x, a.c.r.y - b.r.y, a.c.r.z - b.r.z)).toBeLessThan(1e-6);
  });
});
