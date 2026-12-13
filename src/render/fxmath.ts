// The pure arithmetic behind the effects in fx.ts, plume.ts and ships/rcs.ts:
// spooling, plume shape against throttle, thruster-puff envelopes, exposure,
// floodlight dimming and star brightness. No three.js here, so it is easy to test.

/**
 * Ease a value towards a target, faster on the way up than down (or as given):
 * first-order lag with separate time constants, seconds. Never overshoots.
 */
export function spool(current: number, target: number, dt: number, tauUp: number, tauDown: number): number {
  const tau = target > current ? tauUp : tauDown;
  if (!(dt > 0)) return current;
  if (tau <= 0) return target;
  return target + (current - target) * Math.exp(-dt / tau);
}

/** What a drive plume looks like at a (spooled) throttle level. */
export interface PlumeShape {
  /** Overall brightness multiplier, 0 when off. */
  intensity: number;
  /** Length multiplier for the core and shock structure (1 at full throttle). */
  core: number;
  /** Length of the faint outer plume, in nozzle radii. */
  tail: number;
}

/**
 * Plume shape against throttle 0..1. Brightness rises a little faster than
 * linear at the bottom (a guttering drive is dim) and is 1 at full; the
 * plume lengthens with chamber pressure but never vanishes into a dot.
 */
export function plumeShape(level: number, tailAtFull: number): PlumeShape {
  const l = Math.min(1, Math.max(0, level));
  if (l <= 0) return { intensity: 0, core: 0.35, tail: tailAtFull * 0.3 };
  return {
    intensity: Math.pow(l, 1.3),
    core: 0.35 + 0.65 * Math.sqrt(l),
    tail: tailAtFull * (0.3 + 0.7 * l),
  };
}

/**
 * Apparent size of a far-off light, in world units, for something of the
 * given true size at the given distance: never smaller than minPx screen
 * pixels (pxAngle radians each).
 */
export function apparentSize(trueSize: number, distance: number, minPx: number, pxAngle: number): number {
  return Math.max(trueSize, minPx * pxAngle * Math.max(0, distance));
}

/** Per-nozzle state for a thruster puff. */
export interface PuffState {
  /** Smoothed jet level, 0..1. */
  level: number;
  /** Ignition flash, 0..1, decaying. */
  kick: number;
  /** Last command seen (for detecting a fresh ignition). */
  cmd: number;
}

export const PUFF_ATTACK = 0.025; // s, valve opening
export const PUFF_DECAY = 0.09; // s, gas tailing off after the valve shuts
export const PUFF_KICK = 0.07; // s, the bright first burst of an ignition

/**
 * Advance one nozzle's puff by dt for a commanded level 0..1. The jet comes
 * up in a few hundredths of a second and dies in about a tenth, so short taps
 * still show and nothing pops; a fresh ignition (from near zero) adds a brief
 * brighter root.
 */
export function puffStep(s: PuffState, cmd: number, dt: number): PuffState {
  const c = Math.min(1, Math.max(0, cmd));
  const level = spool(s.level, c, dt, PUFF_ATTACK, PUFF_DECAY);
  let kick = s.kick * Math.exp(-Math.max(0, dt) / PUFF_KICK);
  if (c > 0.005 && s.cmd <= 0.005) kick = Math.max(kick, Math.sqrt(c));
  return { level, kick, cmd: c };
}

/**
 * Exposure for the light falling on the scene, as a fraction (0..1+) of
 * full sunlight at the world's usual brightness. 1 in sunlight; rises as the
 * light fails (between the stars), up to `maxGain` times, so a ship lit only
 * by its own floodlights still reads. Never increases with more light.
 */
export function exposureFor(light: number, base = 1, maxGain = 3.5, floor = 0.03): number {
  const l = Math.max(0, light);
  // Gain such that light=1 gives 1 and light=0 gives maxGain: g = ((l+f)/(1+f))^-p.
  const p = Math.log(maxGain) / Math.log((1 + floor) / floor);
  const g = Math.pow((l + floor) / (1 + floor), -p);
  return base * Math.min(maxGain, Math.max(1 / maxGain, g));
}

/** Ease exposure in log space (the eye adapts in ratios), time constant tau seconds. */
export function adaptExposure(current: number, target: number, dt: number, tau = 1.2): number {
  if (!(current > 0)) return target;
  const k = 1 - Math.exp(-Math.max(0, dt) / tau);
  return Math.exp(Math.log(current) + (Math.log(target) - Math.log(current)) * k);
}

/**
 * Floodlight intensity (candela) for a lit surface at `range` metres: enough
 * to put `target` lux on it, never more than `max`, never less than a
 * twentieth of `max` (so the beam is never cut to nothing). Infinity range: full power.
 */
export function floodIntensity(range: number, max: number, target: number): number {
  if (!Number.isFinite(range)) return max;
  const r = Math.max(1, range);
  return Math.min(max, Math.max(max * 0.05, target * r * r));
}

/**
 * Star brightness (linear, before exposure) and size in pixels for an
 * apparent magnitude. A step of 5 magnitudes is 100 times the light; on a
 * screen that is far too wide a range, so it is squeezed (to about 16 times
 * per 5 magnitudes in brightness, plus size), keeping the order clear so
 * constellations stand out from the background.
 */
export function starLook(mag: number): { glow: number; px: number } {
  const glow = Math.min(4, Math.max(0.07, 1.4 * Math.pow(10, -0.24 * mag)));
  const px = Math.min(10, Math.max(2.0, 7.2 - 0.95 * mag));
  return { glow, px };
}

/** Beacon flash: 0..1 at time t (s), a short bright flash every `period` s with a soft tail. */
export function beaconFlash(t: number, period = 1.6, phase = 0, on = 0.12): number {
  const x = (((t / period + phase) % 1) + 1) % 1;
  if (x < on) return 1;
  return Math.exp(-(x - on) * 18);
}

/**
 * three's ACES filmic curve for a grey (scene-linear value after exposure ->
 * display-linear), as render/fx.ts's output applies it (exposure / 0.6, the
 * RRT+ODT fit; for a grey the colour matrices cancel to within 0.3%). For the
 * metering's tests.
 */
export function acesGrey(v: number): number {
  const x = v / 0.6;
  return Math.min(1, Math.max(0, (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081)));
}
/** Display-linear to an 8-bit sRGB value. */
export const srgb8 = (c: number) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));

/**
 * Exposure near the ground by day (render/fx.ts). Two steps:
 *  1. dayBase: as a photographer's "sunny 16": from the light on the ground,
 *     not from the picture, so a dark world looks dark and an icy one bright.
 *     Ground of albedo METER.albedo (regolith's) lit by the sun at its
 *     elevation (no less than METER.minSine: at a low sun one exposes for the
 *     slopes that face it) shows at METER.key after exposure: a middle grey
 *     through ACES (sRGB about 120). Bounded to METER.lo..METER.hi times the
 *     light-level prior (far from the sun the prior has already opened up).
 *     `flat`: the sunlight on level ground with the sun overhead, as three
 *     shades it (intensity / pi); `sine`: the sun's elevation's sine.
 *  2. meteredExposure: a partial correction from the screen: `meanLog`, the
 *     mean natural log of the scene-linear luminance (before exposure) of the
 *     sunlit pixels (those over a tenth of the key's level); `litShare`, their
 *     share of the screen. Toward the key by (key / shown)^METER.k, clamped to
 *     METER.down..METER.up; with under METER.minLit of the screen sunlit, none.
 */
export const METER = { key: 0.164, albedo: 0.12, minSine: 0.3, lo: 0.5, hi: 6, minLit: 0.1, k: 0.5, down: 0.6, up: 1.4, floor: 0.1, skyMax: 0.3 };
/** `sky`: the sky's light on the ground (an air's skylight, as three shades an ambient light: intensity / pi); under a dusty air (Mars) more than the sun's own. */
export function dayBase(prior: number, flat: number, sine: number, sky = 0): number {
  if (!(flat > 0) || !(sine > 0)) return prior;
  const ground = METER.albedo * (flat * Math.max(sine, METER.minSine) + Math.max(0, sky));
  return Math.min(prior * METER.hi, Math.max(prior * METER.lo, METER.key / ground));
}
/**
 * Under a drawn sky by day: the exposure no higher than puts the zenith at
 * METER.skyMax (scene-linear after exposure; through ACES about sRGB 165), so
 * the sky keeps its colour and the horizon and the sun's side can be brighter
 * than the zenith without all going white (a bright dusty sky over darker
 * ground: Mars). Never below METER.lo of the prior. `zenith`: the zenith's
 * luminance as drawn (before exposure); 0 or less: no sky, no cap.
 */
export function skyCap(want: number, prior: number, zenith: number): number {
  if (!(zenith > 0)) return want;
  return Math.min(want, Math.max(prior * METER.lo, METER.skyMax / zenith));
}
export function meteredExposure(base: number, meanLog: number, litShare: number): number {
  if (!(litShare >= METER.minLit) || !Number.isFinite(meanLog)) return base;
  const shown = Math.exp(meanLog) * base;
  const c = Math.pow(METER.key / Math.max(1e-12, shown), METER.k);
  return base * Math.min(METER.up, Math.max(METER.down, c));
}

/**
 * Night on airless ground (the sun under the horizon): how far the exposure
 * opens beyond the prior for planetshine (render/lightmath.ts planetshine:
 * its share of the sunlight), as an eye adapts: so the ground under full
 * Earthshine (about 5e-5 of the sun) reads as a faint grey (NIGHT.key over
 * the share, about 2,000 times), never past `cap`; with no world in the sky
 * (under about 1e-6) nothing: a night lit by stars alone stays black.
 */
export const NIGHT = { key: 0.1, cap: 3000, from: 1e-6, full: 1e-5 };
export function nightGain(share: number, cap = NIGHT.cap): number {
  if (!(share > 0)) return 1;
  const want = Math.min(cap, Math.max(1, NIGHT.key / share));
  const t = Math.max(0, Math.min(1, (share - NIGHT.from) / (NIGHT.full - NIGHT.from)));
  const w = t * t * (3 - 2 * t);
  return Math.exp(Math.log(want) * w);
}
