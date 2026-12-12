// Keeping planned paths out of the air. The autopilot's legs coast on Kepler
// rails and fly finite burns; none of them should take the ship into a
// world's air unless the leg is meant to (the Lighter's entry guidance and
// the landings do that themselves). This is the check: the lowest point of
// each leg of a predicted path against the air top of the body it is flown
// round (aero.ts airTopRadius, the same sphere the ship's flight uses to
// decide she is in the air: for an oblate giant such as Saturn that sphere
// is the air top over the equator, so it is on the safe side everywhere
// else), and the margin the autopilot keeps above it.
//
// Generic: every world with an air record (Sol's from data, generated
// worlds' from their type and temperature) is treated alike.
import { airOf, airTopRadius } from './aero';
import { periapsis, periapsisTime, stateAt, vec3 } from './kepler';
import type { Patch } from './ship';
import type { Body } from './system';
import type { BodyDef } from './sol';

/** The room the autopilot keeps above a world's air top, m: a tenth of the air's depth, at least 10 km. 0 without air. */
export function airMargin(def: BodyDef): number {
  const a = airOf(def);
  return a && a.top > 0 ? Math.max(0.1 * a.top, 10e3) : 0;
}

/** The lowest radius the autopilot aims for round a world, m: the air top plus the margin (0 without air). */
export function airSafeRadius(def: BodyDef): number {
  const top = airTopRadius(def);
  return top > 0 ? top + airMargin(def) : 0;
}

/** The lowest point of one leg, m from the centre of its body, and when. */
export function patchLowest(p: Patch): { r: number; t: number } {
  if (p.path) {
    let best = Infinity, k = 0;
    const n = p.path.length / 3;
    for (let i = 0; i < n; i++) {
      const r = Math.hypot(p.path[3 * i], p.path[3 * i + 1], p.path[3 * i + 2]);
      if (r < best) { best = r; k = i; }
    }
    return { r: best, t: p.t0 + ((p.t1 - p.t0) * k) / Math.max(1, n - 1) };
  }
  const mu = p.parent.def.mu, s = vec3(), w = vec3();
  const tp = periapsisTime(p.el, mu, p.t0);
  if (tp >= p.t0 && tp <= p.t1) return { r: periapsis(p.el), t: tp };
  stateAt(p.el, mu, p.t0, s, w);
  const r0 = Math.hypot(s.x, s.y, s.z);
  stateAt(p.el, mu, p.t1, s, w);
  const r1 = Math.hypot(s.x, s.y, s.z);
  return r0 <= r1 ? { r: r0, t: p.t0 } : { r: r1, t: p.t1 };
}

/** A predicted path coming too near (or into) a world's air. */
export interface AirDip {
  body: Body;
  /** When the path is lowest, s. */
  t: number;
  /** Height of that lowest point over the air top, m (negative: inside the air). */
  over: number;
  /** The height over the air top the check asked for, m. */
  asked: number;
  /** True if the path goes into the air itself (not only within the margin). */
  inside: boolean;
}

export interface AirCheck {
  /** Share of airMargin to demand over the air top (default 0: only the air itself). */
  margin?: number;
  /** Check only the legs after the first planned burn (default true): the orbit she is in now is not the plan's doing. */
  plannedOnly?: boolean;
  /**
   * Over these bodies, ask no more than this radius (m): her own orbit's low
   * point, when she is leaving from below the margin; a destination that is
   * itself low over a world (another ship in a low orbit).
   */
  floors?: { body: Body; r: number }[];
}

/**
 * The first leg of a predicted path (ship.ts predictFrom) that comes within
 * the margin asked of a world's air top, or goes into its air; null if none.
 */
export function airDip(patches: readonly Patch[], o: AirCheck = {}): AirDip | null {
  const share = o.margin ?? 0, plannedOnly = o.plannedOnly ?? true;
  for (const p of patches) {
    if (plannedOnly && !p.planned) continue;
    const top = airTopRadius(p.parent.def);
    if (!(top > 0)) continue;
    let want = top + share * airMargin(p.parent.def);
    for (const f of o.floors ?? []) if (f.body === p.parent) want = Math.min(want, f.r);
    if (want < top && !(o.floors ?? []).some((f) => f.body === p.parent && f.r < top)) want = top;
    if (p.end === 'aero') return { body: p.parent, t: p.t0, over: -1, asked: want - top, inside: true };
    const low = patchLowest(p);
    if (low.r < want) return { body: p.parent, t: low.t, over: low.r - top, asked: want - top, inside: low.r < top };
  }
  return null;
}

/** In words, for the plan panel and the autopilot's refusals. */
export function airDipText(d: AirDip): string {
  const km = (m: number) => `${Math.round(m / 1e3).toLocaleString('en')} km`;
  return d.inside
    ? `the path goes into the air of ${d.body.def.name} (${km(-d.over)} below its top)`
    : `the path passes ${km(d.over)} over the air of ${d.body.def.name} (the autopilot keeps ${km(d.asked)})`;
}
