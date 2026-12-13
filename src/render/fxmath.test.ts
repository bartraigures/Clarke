import { describe, expect, it } from 'vitest';
import {
  METER, NIGHT, acesGrey, adaptExposure, apparentSize, beaconFlash, dayBase, exposureFor, meteredExposure, nightGain, skyCap, srgb8, floodIntensity, plumeShape, puffStep, spool, starLook,
  PUFF_DECAY, type PuffState,
} from './fxmath';

describe('spool', () => {
  it('moves towards the target without overshoot, faster up than down', () => {
    let up = 0, down = 1;
    for (let i = 0; i < 10; i++) {
      up = spool(up, 1, 0.05, 0.2, 0.6);
      down = spool(down, 0, 0.05, 0.2, 0.6);
      expect(up).toBeLessThanOrEqual(1);
      expect(down).toBeGreaterThanOrEqual(0);
    }
    expect(up).toBeGreaterThan(1 - down);
  });
  it('holds still for no time, jumps for no lag', () => {
    expect(spool(0.3, 1, 0, 0.2, 0.2)).toBe(0.3);
    expect(spool(0.3, 1, 0.1, 0, 0)).toBe(1);
  });
});

describe('plumeShape', () => {
  it('is dark when off and full at full throttle', () => {
    expect(plumeShape(0, 40).intensity).toBe(0);
    const full = plumeShape(1, 40);
    expect(full.intensity).toBeCloseTo(1);
    expect(full.core).toBeCloseTo(1);
    expect(full.tail).toBeCloseTo(40);
  });
  it('grows steadily with throttle', () => {
    let prev = plumeShape(0, 40);
    for (let l = 0.05; l <= 1.0001; l += 0.05) {
      const s = plumeShape(l, 40);
      expect(s.intensity).toBeGreaterThan(prev.intensity);
      expect(s.core).toBeGreaterThanOrEqual(prev.core);
      expect(s.tail).toBeGreaterThan(prev.tail);
      prev = s;
    }
  });
  it('clamps out-of-range throttle', () => {
    expect(plumeShape(3, 40)).toEqual(plumeShape(1, 40));
    expect(plumeShape(-1, 40).intensity).toBe(0);
  });
});

describe('apparentSize', () => {
  it('keeps a minimum on-screen size far away and the true size close in', () => {
    expect(apparentSize(10, 100, 3, 1e-3)).toBe(10);
    expect(apparentSize(10, 1e9, 3, 1e-3)).toBeCloseTo(3e6);
  });
});

describe('puffStep', () => {
  const rest: PuffState = { level: 0, kick: 0, cmd: 0 };
  const run = (s: PuffState, cmd: number, seconds: number, dt = 1 / 60) => {
    for (let t = 0; t < seconds - 1e-9; t += dt) s = puffStep(s, cmd, dt);
    return s;
  };
  it('comes up within a few frames, with an ignition flash that dies away', () => {
    const s1 = puffStep(rest, 1, 1 / 60);
    expect(s1.level).toBeGreaterThan(0.4);
    expect(s1.kick).toBeGreaterThan(0.8);
    const s2 = run(s1, 1, 0.5);
    expect(s2.level).toBeGreaterThan(0.99);
    expect(s2.kick).toBeLessThan(0.01);
  });
  it('tails off over about a tenth of a second, not at once', () => {
    const on = run(rest, 1, 0.3);
    const off1 = puffStep(on, 0, 1 / 60);
    expect(off1.level).toBeGreaterThan(0.6);
    const off = run(on, 0, 5 * PUFF_DECAY);
    expect(off.level).toBeLessThan(0.01);
  });
  it('fine control gives a weaker jet', () => {
    expect(run(rest, 0.1, 0.5).level).toBeLessThan(run(rest, 1, 0.5).level);
  });
  it('does not re-flash while held on', () => {
    const on = run(rest, 1, 0.3);
    expect(puffStep(on, 1, 1 / 60).kick).toBeLessThan(on.kick + 1e-12);
  });
});

describe('exposure', () => {
  it('is the base in full light and never increases with more light', () => {
    expect(exposureFor(1)).toBeCloseTo(1);
    let prev = Infinity;
    for (let l = 0; l <= 2; l += 0.01) {
      const e = exposureFor(l);
      expect(e).toBeLessThanOrEqual(prev + 1e-12);
      prev = e;
    }
  });
  it('opens up to the limit in the dark', () => {
    expect(exposureFor(0)).toBeCloseTo(3.5);
    expect(exposureFor(0, 1, 2)).toBeCloseTo(2);
  });
  it('adapts smoothly towards the target', () => {
    let e = 1;
    const seen: number[] = [];
    for (let i = 0; i < 300; i++) seen.push((e = adaptExposure(e, 3, 1 / 60)));
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    expect(e).toBeGreaterThan(2.9);
    expect(adaptExposure(2, 2, 0.1)).toBeCloseTo(2);
  });
});

describe('floodIntensity', () => {
  it('dims as the lit surface comes closer, and is full far off', () => {
    const max = 5000, target = 2;
    expect(floodIntensity(Infinity, max, target)).toBe(max);
    expect(floodIntensity(1e4, max, target)).toBe(max);
    let prev = 0;
    for (let r = 1; r < 200; r += 1) {
      const i = floodIntensity(r, max, target);
      expect(i).toBeGreaterThanOrEqual(prev);
      expect(i).toBeLessThanOrEqual(max);
      expect(i).toBeGreaterThanOrEqual(max * 0.05);
      prev = i;
    }
  });
  it('puts about the target illuminance on the surface in the dimming range', () => {
    const i = floodIntensity(30, 5000, 2);
    expect(i / 30 ** 2).toBeCloseTo(2);
  });
});

describe('starLook', () => {
  it('makes brighter stars brighter and bigger, within limits', () => {
    let prev = starLook(-2);
    for (let m = -1.5; m <= 8; m += 0.5) {
      const s = starLook(m);
      expect(s.glow).toBeLessThanOrEqual(prev.glow);
      expect(s.px).toBeLessThanOrEqual(prev.px);
      prev = s;
    }
    expect(starLook(0).glow / starLook(5).glow).toBeGreaterThan(15);
    expect(starLook(20).glow).toBeGreaterThan(0);
  });
});

describe('beaconFlash', () => {
  it('flashes once a period and is mostly dark', () => {
    expect(beaconFlash(0)).toBe(1);
    expect(beaconFlash(0.8)).toBeLessThan(0.01);
    expect(beaconFlash(1.6)).toBeCloseTo(1);
    let lit = 0;
    for (let t = 0; t < 16; t += 0.01) lit += beaconFlash(t) > 0.5 ? 1 : 0;
    expect(lit / 1600).toBeLessThan(0.25);
  });
});

describe('metered exposure', () => {
  // Sunlit regolith (albedo 0.12) under the full sun at 1 AU (three: 3.2 / pi on level ground with the sun overhead).
  const flat = 3.2 / Math.PI, L = (sine: number) => 0.12 * flat * sine;
  it('sunlit regolith a middle grey (sRGB 100-140) at a 10-60 deg sun by the day base alone; shadows stay black', () => {
    for (const deg of [10, 20, 30, 45, 60]) {
      const s = Math.sin((deg * Math.PI) / 180);
      const e = dayBase(1, flat, s);
      // The slopes facing a low sun (at least METER.minSine) are what is exposed for; level ground at 30-60 deg.
      const lit = srgb8(acesGrey(L(Math.max(s, METER.minSine)) * e));
      expect(lit, `${deg} deg`).toBeGreaterThanOrEqual(100);
      expect(lit, `${deg} deg`).toBeLessThanOrEqual(140);
      // Level ground in the open at that sun: no darker than dusk (sRGB 60) even at 10 deg.
      expect(srgb8(acesGrey(L(s) * e)), `${deg} deg level`).toBeGreaterThan(60);
      // A shadow lit only by the 0.02 ambient: black.
      expect(srgb8(acesGrey(0.12 * 0.02 / Math.PI * e)), `${deg} deg shadow`).toBeLessThan(25);
    }
    // At 30 deg: the S1 exposure (the prior, 1) left it at about sRGB 60, the coordinator's "dusk".
    expect(srgb8(acesGrey(L(0.5)))).toBeLessThan(70);
  });
  it('an icy world brighter than the Moon (from the light, not the picture); far from the sun bounded by the prior', () => {
    const e = dayBase(1, flat, 0.5);
    expect(srgb8(acesGrey(0.6 * flat * 0.5 * e))).toBeGreaterThan(200);
    expect(dayBase(4, flat / 900, 0.5)).toBe(4 * METER.hi);
    expect(dayBase(2, 0, 0.5)).toBe(2);
  });
  it('the screen corrects partially, within its clamp; too little sunlit on screen and the base stands', () => {
    const base = dayBase(1, flat, 0.5);
    // The screen agreeing with the base: no change.
    expect(meteredExposure(base, Math.log(METER.key / base), 0.5)).toBeCloseTo(base, 9);
    // Bright ice filling the screen: stopped down, to the clamp at most.
    expect(meteredExposure(base, Math.log(0.6 * flat * 0.5), 0.6)).toBeCloseTo(base * METER.down, 9);
    // Dark ground: lifted within the clamp.
    expect(meteredExposure(base, Math.log(0.001), 0.9)).toBeCloseTo(base * METER.up, 9);
    expect(meteredExposure(base, Math.log(0.6), 0.05)).toBe(base);
    expect(meteredExposure(base, NaN, 0.9)).toBe(base);
  });
});

describe('under a sky by day (Mars at a 26 deg sun, from render/airsky.ts figures)', () => {
  // Mars: sun 0.43 of 1 AU's, 0.36 of it through the dust at 26 deg; the sky's light on the ground 0.24 of the full sun;
  // the zenith drawn at 0.077, the horizon toward the sun 0.81 (scene-linear, before exposure); ground albedo 0.25.
  const sunI = 3.2 * 0.43 * 0.36, skyI = 3.2 * 0.43 * 0.24, s = Math.sin((26 * Math.PI) / 180);
  const groundL = 0.25 * (sunI * s + skyI) / Math.PI;
  it('the skylight counts in the day base; the zenith is capped; the ground stays a mid-tone, the sky brighter but coloured', () => {
    const prior = 1.5;
    const without = dayBase(prior, sunI / Math.PI, s), withSky = dayBase(prior, sunI / Math.PI, s, skyI / Math.PI);
    expect(withSky).toBeLessThan(without);
    const e = skyCap(withSky, prior, 0.077);
    expect(e).toBeCloseTo(METER.skyMax / 0.077, 6);
    const zenith = srgb8(acesGrey(0.077 * e)), ground = srgb8(acesGrey(groundL * e));
    expect(zenith).toBeGreaterThan(140);
    expect(zenith).toBeLessThan(185);
    expect(ground).toBeGreaterThan(90);
    expect(ground).toBeLessThan(zenith);
    // No sky: no cap; never below half the prior.
    expect(skyCap(5, 1, 0)).toBe(5);
    expect(skyCap(5, 1, 100)).toBe(METER.lo);
  });
});

describe('night gain (planetshine)', () => {
  it('full Earthshine about 2,000; a starlit night nothing; never past the cap; smooth as the world sets', () => {
    expect(nightGain(5e-5)).toBeCloseTo(NIGHT.key / 5e-5, 6);
    expect(nightGain(0)).toBe(1);
    expect(nightGain(5e-7)).toBe(1);
    expect(nightGain(1e-5, 1000)).toBeLessThanOrEqual(1000);
    let prev = 1;
    for (let s = 1e-6; s <= 1e-5; s += 2e-7) {
      const g = nightGain(s);
      expect(g).toBeGreaterThanOrEqual(1);
      expect(Math.abs(Math.log(g) - Math.log(prev))).toBeLessThan(0.6);
      prev = g;
    }
  });
});
