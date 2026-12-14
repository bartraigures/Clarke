// Keeping planned paths out of a planet's rings, as airsafe.ts keeps them out
// of its air. Since rings R3 (ringhit.ts) the rings are real: ice from dust to
// 14 m pieces in a layer a few metres thick, and a ship crossing it at speed
// is struck. The autopilot knew nothing of them, so most trips to Saturn ended
// on a capture orbit whose plane crossing lay in the A or B ring (the owner's
// Packet: "Wrecked in collision with the ice of the A ring").
//
// The hazard rule is ringhit's own, taken on average: a crossing at radius rho
// with velocity w against the local flow (the ice's circular orbit there),
// vertical part wz, sweeps the column Sigma(rho) |w| / |wz| (kg/m2: the ring's
// surface density, the small stuff and the mean of the pieces hit one by one,
// RingHitter.mediumDensity + pieceDensity) with her frontal area A, each kg
// delivering 1/2 (w^2 - RING_SAFE^2); the hull lost is collision.ts
// damageFromEnergy of that. (One crossing scatters about this mean: the big
// pieces come one at a time. At orbital speeds it is all or nothing anyway:
// Saturn's D ring, 1.3e-5 kg/m2 of dust, costs the Packet ~8% at 25 km/s;
// the A ring, 250 kg/m2, wrecks her many times over.)
//
// The keep-out: the radii where a crossing straight through the plane at the
// local circular speed (what an inclined orbit there, or a pass, meets) costs
// a reference ship (the Packet, 2,700 t, broadside) more than KEEP_OUT_LOSS.
// For Saturn that is the D ring's inner edge to the F ring (66,900 - 140,800
// km); only the Maxwell Gap and the Roche Division are clear in between, too
// narrow to aim at, so the planner treats the whole band as closed. The
// default parking orbit lies outside it (RING_CLEAR_MARGIN past the outer
// edge), which costs less to capture into than the old low orbit, not more.
//
// The planner checks every leg it hands back (autopilot.ts ringGuard): the
// actual crossings of every planned coast (exactly, at the conic's nodes) and
// burn (along its traced path), against the actual ship (mass, hull), and
// refuses a leg whose crossing would cost more than PLAN_LOSS.
//
// Generic: any body whose BodyDef has `rings`. With a profile registered
// (registerRings: main.ts does it as the profiles load; public/data/
// rings_<id>.json) the profile decides; without one the whole span in
// BodyDef.rings counts as dense ring.
import { damageFromEnergy, HULL } from './collision';
import { periapsisTime, period, stateAt, vec3, type Elements, type Vec3 } from './kepler';
import { RingField, ringBasis } from './ringfield';
import { RING_SAFE, RingHitter } from './ringhit';
import { regionAt, type Rings } from './rings';
import type { Patch } from './ship';
import type { BodyDef } from './sol';
import type { Body } from './system';

/** Hull a crossing may cost in a plan the autopilot hands back (0..1). */
export const PLAN_LOSS = 0.002;
/** Hull a crossing at the local circular speed must cost the reference ship for its radius to be in the keep-out band (0..1). */
export const KEEP_OUT_LOSS = 0.01;
/** The default parking orbit round a ringed world lies this share past the keep-out band's outer edge. */
export const RING_CLEAR_MARGIN = 0.05;
/** The reference ship of the keep-out band: the Packet with half tanks, kg. */
export const REF_MASS = 2.7e6;
/** A grazing crossing's slant through the layer is counted at most this many times its thickness. */
const SLANT_MAX = 200;
/**
 * A path within this height of the plane counts as in the ring's layer, m
 * (ringhit.ts's reach: six layer thicknesses, the largest hull and the
 * largest piece): a burn flown along it, or an orbit lying in the plane,
 * meets the ice all the way, not at one crossing.
 */
export const LAYER = 150;
/** Shortest stretch of a traced burn path speeds are taken over, s. */
const VEL_BASE = 30;
/** Surface density where no profile is loaded (the whole span counts as a dense ring), kg/m2. */
const UNKNOWN_SIGMA = 500;

const profiles = new Map<string, Rings>();
const hazards = new Map<BodyDef, RingHazard | null>();

/** Make a ring profile known to the planner (main.ts, as the profiles load; tests). */
export function registerRings(id: string, R: Rings): void {
  profiles.set(id, R);
  for (const d of [...hazards.keys()]) if (d.id === id) hazards.delete(d);
}

/** Her frontal area at the worst (broadside), m2, from hull spheres (as ringhit.ts sweeps her). */
export function frontalArea(hull: readonly { at: Vec3; r: number }[] = HULL): number {
  const xs = hull.map((h) => h.at.x), rMean = hull.reduce((a, h) => a + h.r, 0) / hull.length;
  return Math.PI * rMean * rMean + 2 * rMean * (Math.max(...xs) - Math.min(...xs));
}
const REF_AREA = frontalArea();

export class RingHazard {
  /** Ring axes: z along the planet's pole (the ring plane z = 0). */
  readonly B: { x: Vec3; y: Vec3; z: Vec3 };
  readonly mu: number;
  /** The keep-out band, m from the centre (0, 0: none). */
  readonly inner: number;
  readonly outer: number;
  /** The default (lowest) parking radius outside the band, m. */
  readonly clear: number;
  private readonly hitter: RingHitter | null;

  constructor(readonly def: BodyDef, readonly R: Rings | null) {
    this.B = ringBasis(def);
    this.mu = def.mu;
    this.hitter = R ? new RingHitter(new RingField(R, def.mu), def) : null;
    let inner = 0, outer = 0;
    if (R) {
      for (let r = R.inner; r <= R.outer; r += R.step) {
        if (this.lossAt(r, Math.sqrt(def.mu / r), Math.sqrt(def.mu / r), REF_MASS, REF_AREA) > KEEP_OUT_LOSS) {
          if (!inner) inner = r;
          outer = r;
        }
      }
    } else if (def.rings) {
      inner = def.rings.inner;
      outer = def.rings.outer;
    }
    this.inner = inner;
    this.outer = outer;
    this.clear = outer > 0 ? outer * (1 + RING_CLEAR_MARGIN) : 0;
  }

  /** Surface density of ring at radius r, kg/m2 (everything there: small stuff and pieces, on average). */
  sigma(r: number): number {
    if (this.hitter) return this.hitter.mediumDensity(r) + this.hitter.pieceDensity(r);
    const s = this.def.rings;
    return s && r >= s.inner && r <= s.outer ? UNKNOWN_SIGMA : 0;
  }

  /** Is radius r in the keep-out band? */
  inBand(r: number): boolean {
    return this.outer > 0 && r >= this.inner && r <= this.outer;
  }

  /** The ring's name at r (a region of the profile, or "rings"). */
  nameAt(r: number): string {
    return (this.R && regionAt(this.R, r)?.name) || 'rings';
  }

  /**
   * Expected hull lost (0..; 1 is the whole hull) crossing the plane at radius
   * r at speed w against the ice, wz of it across the plane, for a ship of
   * mass m (kg) and frontal area A (m2).
   */
  lossAt(r: number, w: number, wz: number, m: number, A: number): number {
    if (!(w >= RING_SAFE)) return 0;
    const sig = this.sigma(r);
    if (!(sig > 0)) return 0;
    const slant = Math.min(SLANT_MAX, w / Math.max(Math.abs(wz), 1e-9));
    return damageFromEnergy(0.5 * sig * A * slant * (w * w - RING_SAFE * RING_SAFE), m);
  }

  /** Position and velocity (planet-centred system axes) into ring axes, and her velocity against the ice there. */
  ringState(r: Vec3, v: Vec3): { rho: number; z: number; w: number; wz: number } {
    const B = this.B;
    const px = r.x * B.x.x + r.y * B.x.y + r.z * B.x.z, py = r.x * B.y.x + r.y * B.y.y + r.z * B.y.z, pz = r.x * B.z.x + r.y * B.z.y + r.z * B.z.z;
    const vx = v.x * B.x.x + v.y * B.x.y + v.z * B.x.z, vy = v.x * B.y.x + v.y * B.y.y + v.z * B.y.z, vz = v.x * B.z.x + v.y * B.z.y + v.z * B.z.z;
    const rho = Math.hypot(px, py) || 1, vc = Math.sqrt(this.mu / rho);
    const wx = vx + (vc * py) / rho, wy = vy - (vc * px) / rho;
    return { rho, z: pz, w: Math.hypot(wx, wy, vz), wz: vz };
  }
}

/** The ring hazard round a world, or null if it has no rings. */
export function ringHazard(def: BodyDef): RingHazard | null {
  let h = hazards.get(def);
  if (h === undefined) {
    h = def.rings ? new RingHazard(def, profiles.get(def.id) ?? null) : null;
    hazards.set(def, h);
  }
  return h;
}

/** One crossing of a ring plane by a path. */
export interface RingCrossing {
  t: number;
  /** Radius in the plane, m. */
  rho: number;
  /** Speed against the ice, and across the plane, m/s. */
  w: number;
  wz: number;
}

/**
 * Every crossing of the ring plane by one leg of a predicted path, in time
 * order: exactly at the conic's nodes for a coast, along the traced path for
 * a burn. A coast lying in the plane (an equatorial orbit) is sampled: each
 * sample over the rings counts as a grazing crossing at its speed against the
 * ice (nothing for a ring orbit, which moves with it).
 */
export function patchCrossings(p: Patch, H: RingHazard): RingCrossing[] {
  const out: RingCrossing[] = [];
  const mu = p.parent.def.mu, r = vec3(), v = vec3();
  if (p.path) {
    // Traced positions are float32 (steps of ~8 m at a planet's distance): speeds are taken over at least
    // VEL_BASE s of path, and a burn shorter than that (a nudge) is left to the coasts either side of it.
    const path = p.path, n = path.length / 3, span = p.t1 - p.t0;
    if (n < 2 || !(span >= VEL_BASE)) return out;
    const dt = span / (n - 1), h = Math.max(1, Math.ceil(VEL_BASE / (2 * dt))), Z = H.B.z;
    const zAt = (i: number) => path[3 * i] * Z.x + path[3 * i + 1] * Z.y + path[3 * i + 2] * Z.z;
    // The velocity on the stretch from point i to i + 1: a difference centred on its middle (i + 1/2), over at
    // least VEL_BASE s where the path allows. (One centred on point i points along the path at i, which on a
    // coarsely sampled orbit is turned from the way she goes mid-stretch: at orbital speed, tens of m/s across
    // the ice that are not there.)
    const at = (i: number, s: number) => {
      const k = Math.max(0, Math.min(h - 1, i, n - 2 - i)), a = i - k, b = i + 1 + k, T = (b - a) * dt;
      r.x = path[3 * i] + s * (path[3 * i + 3] - path[3 * i]);
      r.y = path[3 * i + 1] + s * (path[3 * i + 4] - path[3 * i + 1]);
      r.z = path[3 * i + 2] + s * (path[3 * i + 5] - path[3 * i + 2]);
      v.x = (path[3 * b] - path[3 * a]) / T;
      v.y = (path[3 * b + 1] - path[3 * a + 1]) / T;
      v.z = (path[3 * b + 2] - path[3 * a + 2]) / T;
      return H.ringState(r, v);
    };
    let za = zAt(0);
    for (let i = 1; i < n; i++) {
      const zb = zAt(i);
      if (Math.abs(za) < LAYER && Math.abs(zb) < LAYER) {
        // Along the layer (a burn from a ring orbit): she meets the ice all the way.
        const st = at(i - 1, 0.5);
        out.push({ t: p.t0 + (i - 0.5) * dt, rho: st.rho, w: st.w, wz: 0 });
      } else if (za * zb <= 0 && za !== zb) {
        const s = za / (za - zb), st = at(i - 1, s);
        out.push({ t: p.t0 + (i - 1 + s) * dt, rho: st.rho, w: st.w, wz: st.wz });
      }
      za = zb;
    }
    return out;
  }
  const el = p.el;
  if (!(p.t1 > p.t0)) return out;
  // The orbit's perifocal axes from its periapsis (any one: for a circle, where its mean anomaly is 0).
  const tp = periapsisTime(el, mu, p.t0);
  stateAt(el, mu, tp, r, v);
  const rl = Math.hypot(r.x, r.y, r.z), vl = Math.hypot(v.x, v.y, v.z);
  const Z = H.B.z, e = el.e;
  const a = (r.x * Z.x + r.y * Z.y + r.z * Z.z) / rl, b = (v.x * Z.x + v.y * Z.y + v.z * Z.z) / vl;
  if (Math.hypot(a, b) * (e < 1 ? el.a * (1 + e) : rl) < LAYER) {
    // In the plane (within the layer all round): sample it.
    const N = 96;
    for (let i = 0; i <= N; i++) {
      const t = p.t0 + ((p.t1 - p.t0) * i) / N;
      stateAt(el, mu, t, r, v);
      const st = H.ringState(r, v);
      out.push({ t, rho: st.rho, w: st.w, wz: 0 });
    }
    return out;
  }
  for (const nu0 of [Math.atan2(-a, b), Math.atan2(-a, b) + Math.PI]) {
    const nu = Math.atan2(Math.sin(nu0), Math.cos(nu0));
    if (e >= 1 && 1 + e * Math.cos(nu) <= 1e-9) continue; // not on this branch of the hyperbola
    let M: number;
    if (e < 1) {
      const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
      M = E - e * Math.sin(E);
    } else {
      const H2 = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
      M = e * Math.sinh(H2) - H2;
    }
    const n = Math.sqrt(mu / Math.abs(el.a) ** 3);
    let t = tp + M / n;
    if (e < 1) {
      const T = period(el.a, mu);
      t += Math.ceil((p.t0 - t) / T) * T;
      for (; t <= p.t1; t += T) {
        stateAt(el, mu, t, r, v);
        const st = H.ringState(r, v);
        out.push({ t, rho: st.rho, w: st.w, wz: st.wz });
      }
    } else if (t >= p.t0 && t <= p.t1) {
      stateAt(el, mu, t, r, v);
      const st = H.ringState(r, v);
      out.push({ t, rho: st.rho, w: st.w, wz: st.wz });
    }
  }
  return out.sort((x, y) => x.t - y.t);
}

/** A predicted path crossing a world's rings where it would cost her. */
export interface RingDip {
  body: Body;
  /** When, s. */
  t: number;
  /** Where (radius in the plane, m), and which ring. */
  rho: number;
  ring: string;
  /** Speed against the ice there, m/s. */
  speed: number;
  /** Expected hull lost (0..; 1 or more wrecks her). */
  loss: number;
}

export interface RingCheck {
  /** Her mass, kg (default the reference ship's). */
  massKg?: number;
  /** Her hull spheres (default the Packet's). */
  hull?: readonly { at: Vec3; r: number }[] | null;
  /** Hull loss a crossing may cost (default PLAN_LOSS). */
  limit?: number;
  /** Check only legs after the first planned burn (default true). */
  plannedOnly?: boolean;
  /** Ignore crossings before this time, s. */
  after?: number;
}

/** The first crossing of any world's rings along a predicted path (ship.ts predictFrom) that would cost more than the limit; null if none. */
export function ringDip(patches: readonly Patch[], o: RingCheck = {}): RingDip | null {
  const m = o.massKg ?? REF_MASS, A = o.hull ? frontalArea(o.hull) : REF_AREA, limit = o.limit ?? PLAN_LOSS, plannedOnly = o.plannedOnly ?? true;
  for (const p of patches) {
    if (plannedOnly && !p.planned) continue;
    if (p.end === 'aero') continue;
    const H = ringHazard(p.parent.def);
    if (!H || !(H.outer > 0)) continue;
    for (const c of patchCrossings(p, H)) {
      if (o.after !== undefined && c.t < o.after) continue;
      const loss = H.lossAt(c.rho, c.w, c.wz, m, A);
      if (loss > limit) return { body: p.parent, t: c.t, rho: c.rho, ring: H.nameAt(c.rho), speed: c.w, loss };
    }
  }
  return null;
}

/** The hull a crossing would cost, in words. */
export const ringLossText = (loss: number): string => (loss >= 1 ? 'she would be wrecked' : `about ${loss < 0.01 ? (loss * 100).toFixed(1) : Math.round(loss * 100)}% of the hull`);

/** In words, for the plan panel and the autopilot's refusals. */
export function ringDipText(d: RingDip): string {
  const km = `${Math.round(d.rho / 1e3).toLocaleString('en')} km`;
  const sp = d.speed >= 1000 ? `${(d.speed / 1000).toFixed(1)} km/s` : `${d.speed.toFixed(0)} m/s`;
  return `the path crosses the ${d.ring} of ${d.body.def.name} (${km} out) at ${sp} against the ice: ${ringLossText(d.loss)}`;
}

/** Does an orbit (radius range rp..ra, m) round this world meet its keep-out band? (An orbit whose low and high points both lie clear of it crosses the plane clear of it only if its apsides lie on the line of nodes.) */
export function orbitMeetsBand(H: RingHazard, rp: number, ra: number): boolean {
  return H.outer > 0 && ra >= H.inner && rp <= H.outer;
}

/** Elements' radius range, m. */
export const radiusRange = (el: Elements): [number, number] => [el.a * (1 - el.e), el.e < 1 ? el.a * (1 + el.e) : Infinity];
