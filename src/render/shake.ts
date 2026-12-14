// Camera shake from a real jolt (docs/damage-visuals.md D3, Q10). Pure: no
// three.js. A blow changes her velocity by dv over the time the hull takes to
// crush, about the dent's depth over the closing speed (docs 4.4: d = E / F,
// 0.1-0.5 s), so the jolt is a = dv / t: 0.2-2 g for a Packet at 1-6 m/s.
// The eye, mounted on her structure, rings down from that: a damped shake
// that is a function of game time since the blow, so it is the same at any
// warp (at high warp it has passed within a frame). Nothing shakes on a timer
// of its own, and a scrape under collision.ts SCRAPE shakes nothing.
import { CRUSH_FORCE } from '../sim/hitmarks';

/** A scrape below this closing speed is no blow (sim/collision.ts SCRAPE). */
export const SHAKE_SCRAPE = 0.5;

/** The shake's tunables (space.damage.fxTune). */
export const SHAKE = {
  /** Eye displacement per g of jolt, m (the eye's mount rings at a few Hz). */
  metresPerG: 0.06,
  /** Eye turn per g of jolt, rad. */
  radPerG: 0.006,
  /** Most displacement and turn, whatever the jolt. */
  maxMetres: 0.35,
  maxRad: 0.03,
  /** Ring-down time constant, s, and the two frequencies mixed, Hz. */
  decay: 0.35,
  freqs: [7.3, 11.9] as [number, number],
  /** Below this a jolt is not felt, g. */
  floor: 0.02,
};

/** A jolt: when (game s), how hard (m/s^2), how long the crush lasted (s: the shake holds that long, then rings down), a seed for its directions. */
export interface Jolt { t: number; a: number; seed: number; dur?: number }

/** Crush time of a blow: the dent's depth (d = E / F) over the closing speed, clamped to 0.05-0.5 s. */
export function crushTime(energy: number, closing: number): number {
  const d = Math.max(0.02, Math.max(0, energy) / CRUSH_FORCE);
  return Math.max(0.05, Math.min(0.5, d / Math.max(0.05, closing)));
}

/**
 * Her jolt, m/s^2: the change in her velocity over the crush time. Zero for a
 * scrape (closing under SHAKE_SCRAPE) or no change in velocity.
 */
export function joltOf(dv: number, closing: number, energy: number): number {
  if (!(closing >= SHAKE_SCRAPE) || !(dv > 0)) return 0;
  return dv / crushTime(energy, closing);
}

const G0 = 9.80665;

/** The shake at game time t from a jolt: eye offset (camera axes: right, up, back; m) and turn (pitch, yaw, roll; rad). All 0 when settled. */
export function shakeAt(j: Jolt | null, t: number, S = SHAKE): { dx: number; dy: number; dz: number; pitch: number; yaw: number; roll: number } {
  const none = { dx: 0, dy: 0, dz: 0, pitch: 0, yaw: 0, roll: 0 };
  if (!j) return none;
  const dt = t - j.t, g = j.a / G0;
  const hold = Math.max(0, j.dur ?? 0);
  if (!(dt >= 0) || g < S.floor || dt > hold + 8 * S.decay) return none;
  const env = dt <= hold ? 1 : Math.exp(-(dt - hold) / S.decay);
  const A = Math.min(S.maxMetres, g * S.metresPerG) * env, R = Math.min(S.maxRad, g * S.radPerG) * env;
  const [f1, f2] = S.freqs, w1 = 2 * Math.PI * f1, w2 = 2 * Math.PI * f2;
  const ph = (k: number) => ((j.seed * 0.618034 + k * 0.381966) % 1) * 2 * Math.PI;
  const osc = (k: number) => 0.65 * Math.sin(w1 * dt + ph(k)) + 0.35 * Math.sin(w2 * dt + ph(k + 7));
  return { dx: A * osc(1), dy: A * osc(2), dz: 0.5 * A * osc(3), pitch: R * osc(4), yaw: R * osc(5), roll: 0.5 * R * osc(6) };
}
