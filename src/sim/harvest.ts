// The whaler's harvest (docs/harvester.md stage H2): ring ice taken in at her
// mouth, through the screens and the melt plant, into her water tanks.
//
// Intake. She sweeps through the ring's layer with her mouth open, nose along
// her motion against the local ring flow (a circular orbit at her radius in
// the ring plane). What enters is the surface density Sigma (the ring's
// profile through its size law: sim/ringfield.ts, sim/ringhit.ts massPerTau),
// times the mouth's width, times the share of the layer's column her gape
// spans (the layer is Gaussian, sigma = DISPERSION / n, about 4.6 m at the A
// ring, so a 20 m gape centred on the plane takes 97%), times her speed
// forward against the flow:
//     intake = Sigma w share v   (kg/s)
// A ring: about 12.8 t per metre swept; B ring core about 54; C ring about 1.1.
//
// The plant takes at most PLANT_RATE (5,000 t/h); a faster sweep only
// throttles the gape (the jaws close part-way), so the plant, not the ring,
// sets the rate. Of what it takes, the ice share goes to the water tanks and
// the rest (silicate grit, dark matter) is pumped out aft as rejects.
//
// Screens. They wear by 1% per 20,000 t processed (a placeholder for the
// damage part of stage H3); below half, the plant's rate falls in step with
// them; at 2% the mouth must stay shut.
//
// Exact under warp. Over a step the conditions (Sigma, the share, the speed)
// are taken as they are at its start; with them fixed, what is processed is
// solved exactly through the screens' wear and the tanks' filling (a straight
// line while the screens are over half, an exponential below), so one long
// step and many short ones give the same tonnes (as sim/mining.ts does).
//
// Speeds: under RING_SAFE (1 m/s) against the ice nothing is harmed (ringhit.ts);
// harvesting is at centimetres to a metre a second, so it never is.
import { vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import { DISPERSION, ringBasis, type RingField } from './ringfield';
import { massPerTau, RING_SAFE } from './ringhit';
import { regionAt } from './rings';
import type { BodyDef } from './sol';

/** The melt plant's rating, kg/s (5,000 t/h, for the 56 m mouth). */
export const PLANT_RATE = 5e6 / 3600;
/** Screen wear per kg processed: 1% per 20,000 t. */
export const SCREEN_WEAR = 0.01 / 2e7;
/** Below this screen state the plant's rate falls in step with it. */
export const SCREEN_FULL = 0.5;
/** At or below this the mouth must stay shut (screens worn through). */
export const SCREEN_MIN = 0.02;
/** The mouth: width (m) and its height at the lips wide open (m). */
export const MOUTH_WIDTH = 56, MOUTH_HEIGHT = 20;
/** Ice share of what she takes in, by ring region (docs section 1): over 95% in A and B, about 90% in the C ring and the Cassini Division. */
export const ICE_SHARE: Record<string, number> = { 'A ring': 0.97, 'B ring': 0.97, 'Cassini Division': 0.9, 'C ring': 0.9, 'F ring': 0.8, 'D ring': 0.5, 'Roche Division': 0.5 };
/** Elsewhere in a ring (any other planet's, generic). */
export const ICE_DEFAULT = 0.9;
/** Harvesting at a sweep faster than this is ploughing (ringhit.ts does the damage): she still eats, the plant permitting. */
export const SWEEP_SAFE = RING_SAFE;

/** erf to 1.5e-7 (Abramowitz and Stegun 7.1.26). */
function erf(x: number): number {
  const s = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

/** The ring layer's thickness (Gaussian sigma) at radius r about a planet of mu, m. */
export const layerSigma = (mu: number, r: number) => DISPERSION / Math.sqrt(mu / (r * r * r));

/** Share of the layer's column between heights z - h/2 and z + h/2 (z her mouth's centre off the plane), 0..1. */
export function columnShare(z: number, h: number, sigma: number): number {
  if (!(h > 0)) return 0;
  const k = sigma * Math.SQRT2;
  return Math.max(0, 0.5 * (erf((z + h / 2) / k) - erf((z - h / 2) / k)));
}

/** Surface density of the whole ring (every size) at radius r, kg/m2. */
export function ringSigma(F: RingField, r: number): number {
  const tau = F.tau(r);
  if (!(tau > 0)) return 0;
  const { law } = F.lawAt(r);
  return massPerTau(law, law.sMin, law.sMax) * tau;
}

/** Ice share of the ring at radius r. */
export function iceShareAt(F: RingField, r: number): number {
  const g = regionAt(F.R, r);
  const km = r / 1e3;
  if (F.R.gaps?.some((x) => km >= x.inner && km <= x.outer)) return 0.5; // a named gap: dust only
  return g ? ICE_SHARE[g.name] ?? ICE_DEFAULT : ICE_DEFAULT;
}

/** Where she is in the ring, and what her mouth meets. */
export interface HarvestConditions {
  /** Her radius in the ring plane, m, and her height off it (+ north), m. */
  radius: number;
  height: number;
  /** Region name ('' outside every region). */
  region: string;
  /** Surface density there, kg/m2. */
  sigma: number;
  /** The layer's Gaussian thickness there, m. */
  layer: number;
  /** Share of the layer's column her open mouth spans. */
  share: number;
  /** Ice share of what she takes in. */
  ice: number;
  /** Her speed against the local ring flow, m/s, and its part along her nose (forward; negative: backing). */
  speed: number;
  forward: number;
  /** Intake the ring offers, kg/s (before the plant's limit and the screens). */
  intake: number;
}

/**
 * What her mouth meets: `r`, `v` her place and velocity relative to the
 * planet (system axes), `q` her attitude, `open` her mouth (0 shut .. 1
 * wide: the gape's height at the lips scales with it).
 */
export function conditions(F: RingField, planet: BodyDef, r: Vec3, v: Vec3, q: Quat, open: number): HarvestConditions {
  const B = ringBasis(planet);
  const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
  const px = dot(r, B.x), py = dot(r, B.y), pz = dot(r, B.z);
  const vx = dot(v, B.x), vy = dot(v, B.y), vz = dot(v, B.z);
  const rho = Math.hypot(px, py) || 1, vc = Math.sqrt(F.mu / rho);
  // Her velocity against the flow (ring axes), then into system axes to take its part along her nose.
  const rx = vx + (vc * py) / rho, ry = vy - (vc * px) / rho, rz = vz;
  const rel = vec3(rx * B.x.x + ry * B.y.x + rz * B.z.x, rx * B.x.y + ry * B.y.y + rz * B.z.y, rx * B.x.z + ry * B.y.z + rz * B.z.z);
  const nose = qrotate(q, vec3(1, 0, 0), vec3());
  const speed = Math.hypot(rx, ry, rz), forward = dot(rel, nose);
  const sigma = ringSigma(F, rho), layer = layerSigma(F.mu, rho);
  const share = columnShare(pz, MOUTH_HEIGHT * Math.min(1, Math.max(0, open)), layer);
  const g = regionAt(F.R, rho);
  return {
    radius: rho, height: pz, region: g?.name ?? '', sigma, layer, share, ice: iceShareAt(F, rho), speed, forward,
    intake: sigma * MOUTH_WIDTH * share * Math.max(0, forward),
  };
}

/** Tonnes swallowed per metre swept, wide open and centred on the plane, at radius r. */
export function perMetre(F: RingField, r: number): number {
  return (ringSigma(F, r) * MOUTH_WIDTH * columnShare(0, MOUTH_HEIGHT, layerSigma(F.mu, r))) / 1e3;
}

/** Sweep speed that keeps the plant full at radius r (m/s). */
export const fullSweep = (F: RingField, r: number) => PLANT_RATE / (perMetre(F, r) * 1e3);

/** The harvest's state (saved). */
export interface Harvest {
  on: boolean;
  /** Screens, 1 new .. 0 worn through. */
  screens: number;
  /** This run's totals, kg: processed, to the tanks, rejected. */
  processed: number;
  water: number;
  rejects: number;
  /** The rate at the last step, kg/s processed (0 when idle). */
  rate: number;
}

export const newHarvest = (screens = 1): Harvest => ({ on: false, screens, processed: 0, water: 0, rejects: 0, rate: 0 });

/** A step's result. */
export interface HarvestStep {
  /** Kg processed, into the tanks, and pumped out as rejects. */
  processed: number;
  water: number;
  rejects: number;
  /** The tanks filled during the step (harvest stops). */
  full: boolean;
  /** Screens worn through during the step (harvest stops). */
  worn: boolean;
}

/** The plant's rate with screens at s, kg/s, for an offered intake. */
export const plantRate = (intake: number, s: number) => Math.min(Math.max(0, intake), PLANT_RATE) * (s <= SCREEN_MIN ? 0 : Math.min(1, s / SCREEN_FULL));

/**
 * Harvest for dt seconds at a fixed offered intake (kg/s) and ice share,
 * with `room` kg left in the tanks: exact through the screens' wear and the
 * tanks' filling. Changes h (screens, totals, rate).
 */
export function harvestFor(h: Harvest, intake: number, ice: number, dt: number, room: number): HarvestStep {
  const out: HarvestStep = { processed: 0, water: 0, rejects: 0, full: false, worn: false };
  const r0 = Math.min(Math.max(0, intake), PLANT_RATE);
  h.rate = plantRate(intake, h.screens);
  if (!h.on || !(dt > 0) || !(r0 > 0) || h.screens <= SCREEN_MIN) return out;
  if (!(room > 0) || !(ice > 0)) {
    out.full = room <= 0;
    return out;
  }
  const W = SCREEN_WEAR, s0 = h.screens;
  // Phase 1: screens over half, the full rate, until they reach half. Phase 2: rate r0 s / SCREEN_FULL, s falling exponentially, k = r0 W / SCREEN_FULL.
  const t1 = s0 > SCREEN_FULL ? (s0 - SCREEN_FULL) / (r0 * W) : 0;
  const s1 = Math.min(s0, SCREEN_FULL), k = (r0 * W) / SCREEN_FULL;
  const processedBy = (t: number) => (t <= t1 ? r0 * t : r0 * t1 + (s1 / W) * (1 - Math.exp(-k * (t - t1))));
  const screensAt = (t: number) => (t <= t1 ? s0 - r0 * W * t : s1 * Math.exp(-k * (t - t1)));
  // The screens' last useful moment (SCREEN_MIN), and the tanks' filling.
  const tWorn = t1 + Math.log(s1 / SCREEN_MIN) / k;
  const need = room / ice; // kg to process to fill them
  let tFull = Infinity;
  if (need <= r0 * t1) tFull = need / r0;
  else {
    const f = ((need - r0 * t1) * W) / s1;
    if (f < 1) tFull = t1 - Math.log(1 - f) / k;
  }
  const t = Math.min(dt, tWorn, tFull);
  const P = t === tFull ? need : processedBy(t);
  out.processed = P;
  out.water = t === tFull ? room : P * ice;
  out.rejects = P - out.water;
  h.screens = t === tWorn ? SCREEN_MIN : screensAt(t);
  out.full = t === tFull && tFull <= dt;
  out.worn = t === tWorn && tWorn <= dt && !out.full;
  h.processed += P;
  h.water += out.water;
  h.rejects += out.rejects;
  h.rate = out.full || out.worn ? 0 : plantRate(intake, h.screens);
  if (out.full || out.worn) h.on = false;
  return out;
}

/** Why she cannot start harvesting here (null: she can). */
export function harvestRefusal(c: HarvestConditions | null, open: number, screens: number): string | null {
  if (!c || !(c.sigma > 0)) return 'Not in a ring';
  if (screens <= SCREEN_MIN) return 'The screens are worn through: re-line them at a yard';
  if (!(open > 0.05)) return 'Open her mouth first';
  if (c.share < 0.01) return `Out of the ring's layer: ${Math.abs(c.height).toFixed(0)} m ${c.height >= 0 ? 'north' : 'south'} of the plane (the layer is about ${(2.355 * c.layer).toFixed(0)} m thick)`;
  return null;
}

export const snapshotHarvest = (h: Harvest) => ({ ...h });
export function restoreHarvest(d: unknown): Harvest {
  const o = (d ?? {}) as Partial<Harvest>;
  const n = (x: unknown, dflt: number) => (typeof x === 'number' && Number.isFinite(x) ? x : dflt);
  return { on: !!o.on, screens: Math.min(1, Math.max(0, n(o.screens, 1))), processed: n(o.processed, 0), water: n(o.water, 0), rejects: n(o.rejects, 0), rate: 0 };
}
