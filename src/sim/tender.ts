// The tender (docs/jupiter.md 2, stage J2): the heavy lander for the giants'
// cloud stations. Her figures are in shipclass.ts (TENDER); this file holds
// the rule her two-mode drive flies by near a floating station.
//
// PLUME KEEP-OUT. Her torch (caloric, 10,000 km/s on water) puts out some
// 200 TW at full thrust: inside a station's air that would burn through its
// envelopes and decks. Within TORCH_KEEP_OUT of any floating station she
// flies on her wet mode only (hydrogen heated to 10 km/s: hot gas, no worse
// than a rocket's), the torch held off and the mode switch refused. The
// station tops up her hydrogen from the air. Generic: every floating station
// (sim/aerostat.ts Float), on any world; and every station in orbit (a torch
// lit beside its hull would do the same to it).
import { stateAt, vec3, type Vec3 } from './kepler';
import type { Body } from './system';
import { floatLatLon, type Float } from './aerostat';
import { pointFrame } from './surface';

/** No torch within this distance of a floating station, m (docs/jupiter.md 6, question 3: the owner's 30 km). */
export const TORCH_KEEP_OUT = 30e3;

/** A floating station's centre (its axis at its level) relative to its world's centre at t, system axes. */
export function floatCentre(body: Body, f: Float, t: number): Vec3 {
  const ll = floatLatLon(f, t);
  const fr = pointFrame(body, ll.lat, ll.lon, body.def.radius + f.level, t);
  return fr.origin;
}

/**
 * Why her torch may not burn at r (relative to `body`'s centre) at t, or
 * null: the nearest floating station on that world within TORCH_KEEP_OUT.
 */
export function torchKeepOut(floats: readonly Float[], body: Body, r: Vec3, t: number): string | null {
  const st = nearestStation(body, r, t, TORCH_KEEP_OUT);
  if (st) return `Torch held: ${(st.d / 1e3).toFixed(1)} km from ${st.body.def.name} (no torch within ${TORCH_KEEP_OUT / 1e3} km of a station: wet mode)`;
  for (const f of floats) {
    if (f.body !== body.def.id) continue;
    const c = floatCentre(body, f, t);
    const d = Math.hypot(r.x - c.x, r.y - c.y, r.z - c.z);
    if (d < TORCH_KEEP_OUT) return `Torch held: ${(d / 1e3).toFixed(1)} km from ${f.def.name} (no torch within ${TORCH_KEEP_OUT / 1e3} km of a floating station: wet mode)`;
  }
  return null;
}

/**
 * The nearest station in orbit round `body` within `range` of r (relative to
 * `body`'s centre) at t: the station, its distance (m), and its position and
 * velocity relative to `body`. Null: none that near. Generic: any body of kind
 * 'station' whose parent is `body`.
 */
export function nearestStation(body: Body, r: Vec3, t: number, range: number): { body: Body; d: number; r: Vec3; v: Vec3 } | null {
  let best: { body: Body; d: number; r: Vec3; v: Vec3 } | null = null;
  for (const c of body.children) {
    if (c.def.kind !== 'station' || !c.def.elements) continue;
    const sr = vec3(), sv = vec3();
    stateAt(c.def.elements, c.orbitMu, t, sr, sv);
    const d = Math.hypot(r.x - sr.x, r.y - sr.y, r.z - sr.z);
    if (d < range && (!best || d < best.d)) best = { body: c, d, r: sr, v: sv };
  }
  return best;
}
