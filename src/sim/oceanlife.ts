// Life under the ice (docs/oceanlife.md stage L0): an easter egg. Pure and
// headless: which oceans hold life, how much, what forms, where they gather,
// where each individual is at any time, how they answer the smack's lamps and
// wake, how far its glow and its sonar echo carry. Nothing is drawn here (L1,
// after O3). Owner, 2026-12-13: nothing in the interface refers to it (no
// logbook, labels, messages, payments or sampling): it is just there.
//
//   Generic. Every ocean (ocean.ts oceanOf: published records and the generic
//   rule alike) is judged from its record, its heat (ocean.ts oceanRule) and
//   its parent; nothing here names a world (a test checks that). A world's
//   answer comes from the saved game's seed mixed with the body's id, so
//   whether a given ocean lives is a discovery in each new game.
//
//   The budget (section 1.2 of the plan): carrying capacity B = eps P / m
//   (kg of carbon), P the chemical power life can capture:
//     reductants  H2 from water-rock reactions at a rock floor, in proportion
//                 to the floor's activity (`vents`) and the heat coming out
//                 (calibrated: 3e9 mol H2 a year for a small active moon with
//                 the record of the one whose plume was sampled);
//     oxidants    O2 made by charged particles in the surface ice: a proxy
//                 from the parent's mass and the moon's distance in parent
//                 radii (a giant's radiation belts), delivered by resurfacing
//                 (the tidal share of the heat) through the shell;
//     aerobic     oxidants burning H2 (400 kJ per mol O2), limited by both;
//     methanogens what H2 is left, 4 H2 + CO2 -> CH4 (100 kJ per mol CH4).
//   A seeded factor spread over two orders of magnitude stands for the real
//   uncertainty. Then a seeded spark: does life exist at all (50%)?
//
//   Placement (section 4.3): a hash grid of 200 m cells in the water's frame,
//   carried along by the ocean's slow current; each cell holds a Poisson
//   number of individuals; each one's place is analytic in time (the current
//   plus its own slow loop), so the same at any warp. Densities are set from
//   the rarity targets (section 5.1) and scaled down where the budget cannot
//   carry them. Sessile forms and mats sit on the ice (or the floor) in a
//   fixed grid. Giants wander their haunt, a few tens per haunt.
//
//   The local frame: as hydro.ts's water frame, flat, x east, y north, z up,
//   metres from a site's ice underside (z = 0; keels ignored; the thin spot's
//   slope ignored over the kilometres a smack works in).
//
// Status: provisional defaults pending the owner (docs/oceanlife.md 9).
import type { BodyDef, OceanRecord } from './sol';
import { oceanRule, shellAt, floorRadius } from './ocean';
import { pcg, unit } from './ringfield';

const G = 6.674e-11;
const YEAR = 3.15576e7;
const D = Math.PI / 180;

// ---------------------------------------------------------------- figures

/** The budget's figures (docs/oceanlife.md 1.2, 4.2). CHECK marks the guesses. */
export const LIFE = {
  /** Share of the chemical power life captures. */
  eps: 0.1,
  /** Maintenance power of cold life, W per kg of carbon (warm anaerobes about 100; cold about a tenth; CHECK). */
  maintenance: 10,
  /** The uncertainty factor: geometric centre and spread (decades, full width). Centred low so a small active moon lands under 10 t C (Affholder et al. 2022). */
  centre: 0.25,
  decades: 2,
  /** Free energy, J per mol: O2 burning H2 (aerobic-like), CH4 made from H2 and CO2 (methanogenesis; 50-120 kJ, Waite et al. 2017). */
  jPerO2: 400e3,
  jPerCH4: 100e3,
  /** H2 made at the floor, mol a year per W of heat out of the ocean, per unit of `vents` (calibrated: 3e9 mol/yr for vents 0.8 and 2.0e10 W). */
  h2PerW: 0.184,
  /**
   * Oxidant made in the surface ice, mol O2 a year per m^2 of surface, for a
   * moon 9.4 parent radii out from a parent of REF_MASS; scaled by
   * (Mp / REF_MASS)^massExp (a weaker field, far weaker belts) and
   * (a / Rp / 9.4)^-distExp (CHECK: energy flux into the ice falls more
   * slowly with distance than the dose). Calibrated with `deliveryRef` so a
   * moon there with a 20 km shell and 0.78 tidal share delivers 3e10 mol O2
   * a year (the middle of 1e9-1e12 published; Greenberg 2010: 3e11).
   */
  oxPerM2: 1.26e-3,
  refMass: 1.898e27,
  refDist: 9.4,
  massExp: 5,
  distExp: 4,
  /** Shell thickness for full delivery, m (delivery scales as refShell / shell times the tidal share). */
  refShell: 20e3,
  /** A planet's own star (UV, cosmic rays): this share of the reference production per m^2, scaled by L / d^2 (AU). */
  starFloor: 1e-6,
  /** Gates: brines over this are taken as too hostile, g/kg (CHECK). */
  salinityMax: 150,
  /** Odds the spark took, for an ocean that passes the gates. */
  spark: 0.5,
  /** The giant form only above this budget, kg C. */
  giantMinC: 1e6,
  /** Multicellular forms may hold at most this share of the budget (the rest is microbial: mats and films). */
  multicellular: 0.2,
  /** Carbon per kg of wet gelatinous body. */
  carbonPerWet: 0.005,
};

/** Rarity targets (docs/oceanlife.md 5.1): a patient dive, lamps dim, the smack still. */
export const RARITY = {
  /** Hours in one dive. */
  diveHours: 3,
  /** Small drifters (glow seen) per hour in a haunt, all forms together. */
  smallPerHour: 2,
  /** Medium forms (10 cm - 1 m) per dive in a haunt. */
  mediumPerDive: 0.25,
  /** The giant: per dive at its haunt. */
  giantPerDive: 1 / 20,
  /** Chance of tufts, and of a mat, in view (30 m) at a haunt's ice or floor. */
  tuftVisit: 0.8,
  matVisit: 0.6,
};

/** Where life gathers: the ceiling's layer and the vents' layer, haunt radius, m. */
export const LAYER = { ceiling: 300, vent: 1000, haunt: 3000, giantBand: 150 };
/** How much lives outside the haunts, as shares of the haunt's density: small and medium forms. */
export const OUTSIDE = {
  small: { ceiling: 0.15, deep: 3e-4 },
  medium: { ceiling: 0.005, deep: 1e-5 },
};
/** The hash grid's cell, m; the near field's radius, m (section 4.3). */
export const CELL = 200;
export const NEAR = 300;

// ---------------------------------------------------------------- hashing

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** A seeded uniform in [0, 1) from a seed and keys. */
function u01(seed: number, ...k: number[]): number {
  let h = pcg(seed >>> 0);
  for (const x of k) h = pcg((h ^ Math.imul((x | 0) + 0x9e3779b9, 0x85ebca6b)) >>> 0);
  return unit(h);
}
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const logLerp = (a: number, b: number, u: number) => a * Math.pow(b / a, u);
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** A Poisson draw of mean lam from a uniform (inverse CDF; a normal for large means). */
export function poisson(lam: number, u: number): number {
  if (lam <= 0) return 0;
  if (lam > 60) {
    // Normal approximation by the inverse of a logistic close to the normal's quantile.
    const z = Math.log(Math.max(1e-12, u) / Math.max(1e-12, 1 - u)) / 1.702;
    return Math.max(0, Math.round(lam + Math.sqrt(lam) * z));
  }
  let k = 0, p = Math.exp(-lam), c = p;
  while (u > c && k < 400) {
    k++;
    p *= lam / k;
    c += p;
  }
  return k;
}

/** The seed of a world in a game: the game's seed mixed with the body's id. */
export const worldSeed = (gameSeed: number, bodyId: string): number => pcg((gameSeed >>> 0) ^ hashStr(bodyId));

// ---------------------------------------------------------------- the budget

export interface Budget {
  /** Why barren by the gates (null: habitable). */
  gate: string | null;
  /** H2 from the floor, O2 delivered from the surface, mol a year. */
  h2: number;
  o2: number;
  /** Power, W: aerobic-like, methanogenic, total. */
  pAer: number;
  pMeth: number;
  P: number;
  /** Carrying capacity before and after the seeded factor, kg C; the factor. */
  raw: number;
  factor: number;
  B: number;
  /** The oxidants' share of the power (sets how rich the ice ceiling is). */
  oxShare: number;
  /** Heat out of the ocean used, W; tidal share. */
  heatW: number;
  tidal: number;
}

/** The parent and the star above a body (by ids among defs). */
function parentOf(def: BodyDef, defs: readonly BodyDef[]): BodyDef | undefined {
  return def.parent ? defs.find((d) => d.id === def.parent) : undefined;
}

/** Oxidant made in the surface ice, mol O2 a year (before delivery). */
export function oxidantProduction(def: BodyDef, defs: readonly BodyDef[]): number {
  const area = 4 * Math.PI * def.radius * def.radius;
  const p = parentOf(def, defs);
  if (p && p.kind !== 'star' && def.elements) {
    const Mp = p.mu / G, rp = def.elements.a / p.radius;
    return LIFE.oxPerM2 * area * Math.pow(Mp / LIFE.refMass, LIFE.massExp) * Math.pow(rp / LIFE.refDist, -LIFE.distExp);
  }
  // A planet: its star's own light and the galaxy's cosmic rays, a small floor.
  const L = p?.luminosity ?? 1, dAU = (def.elements?.a ?? 1.496e11) / 1.496e11;
  return LIFE.oxPerM2 * LIFE.starFloor * area * L / (dAU * dAU);
}

/** The gates, the chemical power and the carrying capacity of a body's ocean (seeded factor from `seed`). */
export function budgetOf(def: BodyDef, rec: OceanRecord, defs: readonly BodyDef[], seed: number): Budget {
  const rule = oceanRule({ ...def, ocean: undefined }, defs);
  const heatW = Math.max(0, (rule.qRadio + rule.qTide) * 4 * Math.PI * def.radius * def.radius);
  const tidal = rule.qTide + rule.qRadio > 0 ? rule.qTide / (rule.qTide + rule.qRadio) : 0;
  const h2 = rec.floor === 'rock' ? rec.vents * heatW * LIFE.h2PerW : 0;
  const o2 = oxidantProduction(def, defs) * tidal * Math.min(4, LIFE.refShell / Math.max(1, rec.shell));
  const burnt = Math.min(o2, h2 / 2);
  const pAer = (burnt * LIFE.jPerO2) / YEAR;
  const pMeth = (((h2 - 2 * burnt) / 4) * LIFE.jPerCH4) / YEAR;
  const P = pAer + pMeth;
  const raw = (LIFE.eps * P) / LIFE.maintenance;
  const factor = LIFE.centre * Math.pow(10, LIFE.decades * (u01(seed, 1) - 0.5));
  let gate: string | null = null;
  if (rec.confidence === 'possible') gate = 'the ocean is not known for certain';
  else if (rec.floor !== 'rock' || rec.vents <= 0) gate = 'no rock floor reacting with the water: nothing to eat';
  else if (rec.salinity > LIFE.salinityMax) gate = 'brine too strong';
  else if (!(P > 0)) gate = 'no chemical energy';
  return { gate, h2, o2, pAer, pMeth, P, raw, factor, B: gate ? 0 : raw * factor, oxShare: P > 0 ? pAer / P : 0, heatW, tidal };
}

// ---------------------------------------------------------------- forms

export type Plan = 'bell' | 'ribbon' | 'chain' | 'veil' | 'spindle' | 'tuft';
export type Region = 'ceiling' | 'vent' | 'column';
export type SizeClass = 'small' | 'medium' | 'giant';
export type GlowPattern = 'points' | 'lines' | 'wave';

/** The six body plans (docs/oceanlife.md 3.2): sizes (m), where they live, how they move. */
export const PLANS: Record<Plan, { size: [number, number]; giant?: [number, number]; region: Region; sessile: boolean; cruise: [number, number] }> = {
  bell: { size: [0.01, 0.4], giant: [3, 8], region: 'column', sessile: false, cruise: [0.02, 0.08] },
  ribbon: { size: [0.02, 1], region: 'ceiling', sessile: false, cruise: [0.01, 0.05] },
  chain: { size: [0.05, 5], region: 'column', sessile: false, cruise: [0.01, 0.03] },
  veil: { size: [0.1, 0.6], giant: [5, 20], region: 'ceiling', sessile: false, cruise: [0.01, 0.04] },
  spindle: { size: [0.01, 0.15], region: 'vent', sessile: false, cruise: [0.05, 0.2] },
  tuft: { size: [0.02, 0.3], region: 'ceiling', sessile: true, cruise: [0, 0] },
};

/** A species: a body plan and its seeded parameters (docs/oceanlife.md 3.3). */
export interface Species {
  /** Index in the world's list (form number = index + 1). */
  i: number;
  plan: Plan;
  region: Region;
  sessile: boolean;
  /** Median size, m, and the spread (log-normal sigma); size class from the median. */
  size: number;
  spread: number;
  cls: SizeClass;
  aspect: number;
  /** Bells: radial count; chains: units; spindles: plate rows; veils: fold depth (share of size); filaments and their length ratio. */
  symmetry: number;
  units: number;
  plateRows: number;
  fold: number;
  filaments: number;
  filamentRatio: number;
  translucency: number;
  rimSheen: number;
  /** Body tint, RGB 0..1 (grey-violet to grey-green, never saturated). */
  tint: [number, number, number];
  glow: GlowPattern;
  /** Glow wavelength, nm; pulse period, s; share of the period lit. */
  glowNm: number;
  pulse: number;
  duty: number;
  /** Effective lamp irradiance that makes it go dark, W/m^2; seconds to go dark. */
  threshold: number;
  dimTime: number;
  /** Cruise speed and flight speed when lit, m/s; its own loop radius, m. */
  cruise: number;
  flee: number;
  loop: number;
  /** Mineral or gas inclusions (chains): a faint sonar return. */
  inclusions: boolean;
  /** Density in its haunts, per m^3 (sessile: per m^2 of ice or floor), after the budget's scale. */
  density: number;
}

/** Wet mass of one individual of size L, kg. */
export function wetMass(plan: Plan, L: number): number {
  switch (plan) {
    case 'veil': return 1000 * L * L * 0.005; // a sheet about 5 mm thick
    case 'ribbon': return 1000 * L * L * 0.02 * L * 0.5;
    case 'chain': return 1000 * 0.03 * L * L * L * 0.3;
    case 'bell': return 1000 * 0.15 * L * L * L;
    case 'spindle': return 1000 * 0.1 * L * L * L;
    case 'tuft': return 1000 * 0.05 * L * L * L;
  }
}
export const carbonOf = (plan: Plan, L: number): number => wetMass(plan, L) * LIFE.carbonPerWet;

// ---------------------------------------------------------------- light, glow, sonar

/** The smack's lamps (docs/oceans.md 5.5): six 20 kW floods; light out per W; the beam's solid angle, sr. */
export const LAMPS = { count: 6, watts: 20e3, efficiency: 0.3, beamSr: 0.5 };
export type LampLevel = 'off' | 'dim' | 'full';
/**
 * What each level shows these forms: dim is 2% power through red filters (as
 * deep-sea crews do), to which their photoreception answers about 1% (CHECK):
 * effective 2e-4 of full.
 */
export const LAMP_LEVEL: Record<LampLevel, number> = { off: 0, dim: 2e-4, full: 1 };

/** Effective lamp irradiance d m from the lamps, in the beam, W/m^2 (attenuated by the water's clarity). */
export function lampIrradiance(level: LampLevel, d: number, clarity: number): number {
  const k = LAMP_LEVEL[level];
  if (!k) return 0;
  const r = Math.max(1, d);
  return (k * LAMPS.count * LAMPS.watts * LAMPS.efficiency) / (LAMPS.beamSr * r * r) * Math.exp(-r / clarity);
}

/** Photons in one flash (10^9-10^11, CHECK), by size. */
export const flashPhotons = (L: number): number => clamp(1e9 * Math.pow(L / 0.01, 0.7), 1e9, 1e11);
/** A dark-adapted low-light camera: aperture m^2, photons for a detection with lamps off; times that under dim lamps and full floods (scattered light). */
export const CAMERA = { aperture: 0.01, photons: 1000, dimNoise: 3, fullNoise: 1e4 };

/** How far away its glow can be seen, m, with the lamps at `level` (photons over the aperture, attenuated). */
export function glowRange(L: number, clarity: number, level: LampLevel = 'off'): number {
  const need = CAMERA.photons * (level === 'full' ? CAMERA.fullNoise : level === 'dim' ? CAMERA.dimNoise : 1);
  const N = flashPhotons(L) * CAMERA.aperture;
  const seen = (r: number) => (N / (4 * Math.PI * r * r)) * Math.exp(-r / clarity) >= need;
  if (!seen(0.5)) return 0;
  let a = 0.5, b = 2000;
  for (let i = 0; i < 50; i++) {
    const m = (a + b) / 2;
    if (seen(m)) a = m;
    else b = m;
  }
  return a;
}

/** How far the smack's sonar gets a faint raw echo from it (unlabelled, like any other echo), m: nothing under 1 m (jellies barely reflect sound), giants 100-800 m, chains with inclusions about 100 m. */
export function sonarRange(L: number, inclusions = false): number {
  if (L >= 1) return lerp(100, 800, clamp((L - 1) / 9, 0, 1));
  return inclusions ? 100 * clamp(L / 0.5, 0.2, 1) : 0;
}
/** Faint echoes come and go: whether one shows on the ping at time t (10 s pings, half of them). */
export const sonarShows = (id: string, t: number): boolean => u01(hashStr(id), Math.floor(t / 10)) < 0.5;

/** Its own glow, 0..1, at time t: a pulse of `duty` of every `pulse` s, from its phase. */
export function glowAt(sp: Species, phase: number, t: number): number {
  const x = ((t / sp.pulse + phase) % 1 + 1) % 1;
  if (x >= sp.duty) return 0;
  return Math.sin((Math.PI * x) / sp.duty);
}

/**
 * The light response (docs/oceanlife.md 2): over the threshold it stops
 * glowing within its dimming time and drifts or pulses away; under it, the
 * glow comes back over ten times as long. `litFor`: seconds it has been over
 * the threshold (negative: seconds since it last was).
 */
export function lightResponse(sp: Species, E: number, litFor: number): { glow: number; flee: number; over: boolean } {
  const over = E >= sp.threshold;
  if (over) return { glow: Math.exp(-Math.max(0, litFor) / (sp.dimTime / 3)), flee: sp.sessile ? 0 : sp.flee, over };
  const since = litFor < 0 ? -litFor : Infinity;
  return { glow: since === Infinity ? 1 : 1 - Math.exp(-since / (sp.dimTime * 10)), flee: 0, over };
}

/** Sessile tufts pull their filaments in when lit: the share still out. */
export const tuftOut = (sp: Species, E: number): number => (E >= sp.threshold ? 0.2 : 1);

/** Chance a second that the smack's wake sets off a flash d m from her track (moving over 0.3 m/s, or her pump running). */
export function wakeFlash(d: number, speed: number, pumping = false): number {
  if (speed < 0.3 && !pumping) return 0;
  return 0.5 * Math.exp(-d / 4) * clamp(speed / 2, 0.3, 1);
}

/** Giants keep away from a lit or moving smack: the nearest they come, m (0: they ignore her). */
export const giantShy = (level: LampLevel, speed: number, pumping = false): number => (level === 'full' || speed > 0.5 || pumping ? 200 : 0);


// ---------------------------------------------------------------- the biosphere

export interface Haunt {
  kind: 'ceiling' | 'vent';
  lat: number;
  lon: number;
  /** Radius, m; this one holds the giants. */
  r: number;
  giants: number;
}

export interface Biosphere {
  body: string;
  seed: number;
  budget: Budget;
  /** The spark took (and the gates passed). */
  alive: boolean;
  /** Habitable (the gates passed) whatever the spark did. */
  habitable: boolean;
  species: Species[];
  haunts: Haunt[];
  /** The water's slow current, m/s (east, north). */
  current: [number, number];
  /** Densities were cut to this share to stay within the budget (1: the targets fit). */
  scale: number;
  /** Expected multicellular carbon over the ocean, kg, after the scale; mats per m^2 of a haunt's ice. */
  carbonC: number;
  mats: number;
  clarity: number;
  /** Radius of the ice's underside and of the floor (mean), m. */
  rCeil: number;
  rFloor: number;
}

/** How many forms a budget supports (docs/oceanlife.md 3.3): a poor ocean one or two, a rich one all six. */
export const speciesCount = (Bkg: number): number => clamp(Math.round(1 + 1.25 * Math.log10(Math.max(Bkg / 1000, 0.1))), 1, 6);

/**
 * A body's biosphere, or null when it has no ocean. Barren oceans give a
 * record with alive false (the gates and the budget are still worth seeing).
 * `wells`: places (deg) where a well reaches the water; a brine-field haunt
 * is put within 5-20 km of each, so a smack can reach one.
 */
export function lifeOf(def: BodyDef, rec: OceanRecord | null, defs: readonly BodyDef[], gameSeed: number, o: { wells?: { lat: number; lon: number }[]; force?: boolean } = {}): Biosphere | null {
  if (!rec) return null;
  const seed = worldSeed(gameSeed, def.id);
  const budget = budgetOf(def, rec, defs, seed);
  const habitable = !budget.gate;
  const spark = u01(seed, 2) < LIFE.spark;
  const alive = habitable && (spark || !!o.force);
  const rCeil = def.radius - rec.shell, rFloor = floorRadius(rec, def.radius);
  const ang = u01(seed, 3) * 2 * Math.PI, cur = lerp(0.015, 0.04, u01(seed, 4));
  const bio: Biosphere = {
    body: def.id, seed, budget, alive, habitable, species: [], haunts: [], current: [cur * Math.cos(ang), cur * Math.sin(ang)],
    scale: 1, carbonC: 0, mats: 0, clarity: rec.clarity, rCeil, rFloor,
  };
  if (!alive) return bio;
  const B = budget.B;

  // Haunts: brine fields under the ice (seeded, one near each well), vent fields on the floor (seeded, one under a thin spot).
  const nCeil = 4 + Math.floor(u01(seed, 10) * 8);
  for (let k = 0; k < nCeil; k++) bio.haunts.push({ kind: 'ceiling', lat: Math.asin(2 * u01(seed, 11, k) - 1) / D, lon: 360 * u01(seed, 12, k) - 180, r: LAYER.haunt, giants: 0 });
  (o.wells ?? []).forEach((w, k) => {
    const dist = lerp(5e3, 20e3, u01(seed, 13, k)), brg = 2 * Math.PI * u01(seed, 14, k);
    const dLat = (dist * Math.cos(brg)) / rCeil / D, dLon = (dist * Math.sin(brg)) / (rCeil * Math.max(0.05, Math.cos(w.lat * D))) / D;
    bio.haunts.push({ kind: 'ceiling', lat: clamp(w.lat + dLat, -90, 90), lon: ((w.lon + dLon + 540) % 360) - 180, r: LAYER.haunt, giants: 0 });
  });
  const nVent = Math.max(1, Math.round(rec.vents * 12 * u01(seed, 15) + 1));
  if (rec.thinAt) bio.haunts.push({ kind: 'vent', lat: rec.thinAt.lat, lon: rec.thinAt.lon, r: LAYER.haunt, giants: 0 });
  for (let k = 0; k < nVent; k++) bio.haunts.push({ kind: 'vent', lat: Math.asin(2 * u01(seed, 16, k) - 1) / D, lon: 360 * u01(seed, 17, k) - 180, r: LAYER.haunt, giants: 0 });

  // Species: one drifter first, then a tuft, then the rest in a seeded order; the giant (a veil) only on a rich budget.
  const n = speciesCount(B);
  const others: Plan[] = ['bell', 'ribbon', 'chain', 'veil'];
  for (let k = others.length - 1; k > 0; k--) {
    const j = Math.floor(u01(seed, 20, k) * (k + 1));
    [others[k], others[j]] = [others[j], others[k]];
  }
  const plans: Plan[] = [u01(seed, 21) < 0.5 ? 'spindle' : 'bell'];
  plans.push('tuft', ...(['spindle', ...others] as Plan[]).filter((p) => p !== plans[0]));
  const chosen = plans.slice(0, n);
  const giant = B >= LIFE.giantMinC;
  if (giant && !chosen.includes('veil')) chosen[chosen.length - 1] = 'veil';
  chosen.forEach((plan, i) => bio.species.push(makeSpecies(seed, i, plan, giant && plan === 'veil')));

  // Densities from the rarity targets, then the budget's scale.
  densities(bio);
  return bio;
}

function makeSpecies(seed: number, i: number, plan: Plan, giant: boolean): Species {
  const P = PLANS[plan];
  const r = (k: number) => u01(seed, 100 + i, k);
  const [a, b] = giant ? P.giant! : P.size;
  // Most forms sit low in their plan's range (sqrt skew in log).
  const size = logLerp(a, b, giant ? r(1) : r(1) * r(1));
  const cls: SizeClass = giant ? 'giant' : size >= 0.1 ? 'medium' : 'small';
  const cruise = lerp(P.cruise[0], P.cruise[1], r(2));
  const hueG = r(3);
  const grey = lerp(0.72, 0.86, r(4));
  return {
    i, plan, region: P.region, sessile: P.sessile, size, spread: lerp(0.15, 0.4, r(5)), cls,
    aspect: plan === 'spindle' ? lerp(2.5, 5, r(6)) : plan === 'bell' ? lerp(0.35, 0.9, r(6)) * (giant ? 0.6 : 1) : plan === 'ribbon' ? lerp(6, 20, r(6)) : lerp(0.6, 1.4, r(6)),
    symmetry: plan === 'bell' ? 4 + Math.floor(r(7) * 9) : 1,
    units: plan === 'chain' ? 10 + Math.floor(r(8) * r(8) * 191) : 1,
    plateRows: plan === 'spindle' ? 4 + 2 * Math.floor(r(9) * 3) : 0,
    fold: plan === 'veil' ? lerp(0.1, 0.4, r(10)) : 0,
    filaments: plan === 'tuft' ? 20 + Math.floor(r(11) * 180) : plan === 'bell' ? 16 + Math.floor(r(11) * 120) : 0,
    filamentRatio: lerp(1.5, 6, r(12)),
    translucency: lerp(0.85, 0.98, r(13)),
    rimSheen: lerp(0.2, 0.6, r(14)),
    tint: [grey + 0.04 * (1 - hueG), grey + 0.04 * hueG, grey + 0.03],
    glow: (['points', 'lines', 'wave'] as GlowPattern[])[Math.floor(r(15) * 3)],
    glowNm: lerp(465, 500, r(16)),
    pulse: lerp(2, 30, r(17)),
    duty: lerp(0.2, 0.6, r(18)),
    threshold: logLerp(0.01, 0.3, r(19)) * (giant ? 0.3 : 1),
    dimTime: lerp(0.5, 1.5, r(20)),
    cruise, flee: lerp(0.05, 0.2, r(21)) * (giant ? 1.5 : 1),
    loop: giant ? lerp(300, 1500, r(22)) : cls === 'medium' ? lerp(5, 30, r(22)) : lerp(1, 10, r(22)),
    inclusions: plan === 'chain' && r(23) < 0.3,
    density: 0,
  };
}

/** Where a species lives: in which haunts, and its share of the haunt's density in each layer. */
function homeIn(sp: Species, kind: 'ceiling' | 'vent'): boolean {
  if (sp.region === 'column') return true;
  if (sp.plan === 'tuft') return true; // keels and vent flanks both
  return sp.region === kind;
}

/**
 * New individuals a still smack sees per second per unit density: the
 * current carries water past her through a disc of the glow range plus the
 * form's own loop (it swims round a slow loop, not across the ocean).
 */
export const passFlux = (bio: Biosphere, sp: Species, r: number): number => Math.PI * (r + sp.loop) ** 2 * Math.max(0.005, Math.hypot(bio.current[0], bio.current[1]));

function densities(bio: Biosphere): void {
  const sps = bio.species, clar = bio.clarity;
  const perHour = (x: number) => x / 3600;
  const small = sps.filter((s) => s.cls === 'small' && !s.sessile), medium = sps.filter((s) => s.cls === 'medium' && !s.sessile);
  for (const sp of sps) {
    if (sp.sessile) {
      // Tufts per m^2 such that one shows within 30 m with chance tuftVisit.
      sp.density = -Math.log(1 - RARITY.tuftVisit) / (Math.PI * 30 * 30);
      continue;
    }
    const r = glowRange(sp.size, clar, 'dim');
    if (sp.cls === 'giant') {
      sp.density = perHour(RARITY.giantPerDive / RARITY.diveHours) / (Math.PI * r * r * sp.cruise);
      continue;
    }
    const list = sp.cls === 'small' ? small : medium;
    // Shared among the forms of its class in its main haunt (vent forms at the vents; the rest under the ice).
    const pool = sp.region === 'vent' ? list.filter((x) => x.region === 'vent') : list.filter((x) => x.region !== 'vent');
    const k = Math.max(1, pool.length);
    const rate = sp.cls === 'small' ? perHour(RARITY.smallPerHour) : perHour(RARITY.mediumPerDive / RARITY.diveHours);
    sp.density = rate / k / passFlux(bio, sp, r);
  }
  bio.mats = -Math.log(1 - RARITY.matVisit) / (Math.PI * 30 * 30);

  // Expected carbon over the ocean.
  const Ac = 4 * Math.PI * bio.rCeil ** 2;
  const Vocean = (4 / 3) * Math.PI * (bio.rCeil ** 3 - bio.rFloor ** 3);
  const hA = Math.PI * LAYER.haunt ** 2;
  const nC = bio.haunts.filter((h) => h.kind === 'ceiling').length, nV = bio.haunts.filter((h) => h.kind === 'vent').length;
  const depth = bio.rCeil - bio.rFloor;
  const giantsPerHaunt = (sp: Species) => sp.density * hA * LAYER.giantBand;
  const carbon = (sp: Species): number => {
    const c = carbonOf(sp.plan, sp.size);
    if (sp.sessile) return sp.density * c * hA * ((homeIn(sp, 'ceiling') ? nC : 0) + (homeIn(sp, 'vent') ? nV : 0));
    if (sp.cls === 'giant') return giantsPerHaunt(sp) * c;
    const out = OUTSIDE[sp.cls === 'small' ? 'small' : 'medium'];
    let V = 0;
    if (homeIn(sp, 'ceiling')) V += nC * hA * LAYER.ceiling + out.ceiling * Math.max(0, Ac - nC * hA) * LAYER.ceiling;
    if (homeIn(sp, 'vent')) V += nV * hA * (Math.min(depth, LAYER.vent) + 0.2 * Math.max(0, depth - LAYER.vent - LAYER.ceiling) + 0.6 * LAYER.ceiling);
    V += out.deep * Vocean;
    return sp.density * c * V;
  };
  const total = sps.reduce((s, sp) => s + carbon(sp), 0);
  const cap = LIFE.multicellular * bio.budget.B;
  bio.scale = total > cap ? cap / total : 1;
  for (const sp of sps) sp.density *= bio.scale;
  bio.mats *= Math.min(1, bio.scale * 10);
  bio.carbonC = total * bio.scale;
  const g = sps.find((s) => s.cls === 'giant');
  if (g) {
    const giantHaunt = bio.haunts.filter((h) => h.kind === 'ceiling').at(-1)!;
    giantHaunt.giants = Math.round(giantsPerHaunt(g));
    if (!giantHaunt.giants) g.density = 0;
  }
}

// ---------------------------------------------------------------- the near field (placement)

/** One individual near the smack. */
export interface Individual {
  /** Stable id: body, form, cell and number. */
  id: string;
  sp: number;
  /** Place in the site's frame, m (x east, y north, z up from the ice). */
  pos: [number, number, number];
  /** Its own size, m; its glow phase (0..1). */
  size: number;
  phase: number;
  /** Lives on the ice or floor. */
  sessile: boolean;
  giant: boolean;
}

export interface Site {
  lat: number;
  lon: number;
}

/** The biosphere seen from a site (local frame): haunts' places in it, the floor's depth. */
export interface LifeField {
  bio: Biosphere;
  site: Site;
  /** z of the floor at the site, m (negative). */
  floorZ: number;
  haunts: { h: Haunt; x: number; y: number }[];
  /** Ids gone (none yet: kept for a later bump rule). */
  gone: ReadonlySet<string>;
}

/** A biosphere's field around a site (a well's foot, or anywhere). */
export function lifeField(bio: Biosphere, def: BodyDef, rec: OceanRecord, site: Site, gone: ReadonlySet<string> = new Set()): LifeField {
  const shell = shellAt(rec, def.radius, site.lat, site.lon);
  const floorZ = -(def.radius - shell - floorRadius(rec, def.radius));
  const R = bio.rCeil;
  const haunts = bio.haunts.map((h) => {
    // Great-circle offset east and north (exact distance; direction from the initial bearing).
    const p1 = site.lat * D, p2 = h.lat * D, dl = (h.lon - site.lon) * D;
    const cosc = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl);
    const dist = R * Math.acos(clamp(cosc, -1, 1));
    const brg = Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
    return { h, x: dist * Math.sin(brg), y: dist * Math.cos(brg) };
  });
  return { bio, site, floorZ, haunts, gone };
}

/** The density factor (share of the haunt density) for a species at a place in the field. */
export function densityFactor(f: LifeField, sp: Species, x: number, y: number, z: number): number {
  if (z > 0 || z < f.floorZ) return 0;
  const out = OUTSIDE[sp.cls === 'small' ? 'small' : 'medium'];
  const top = z > -LAYER.ceiling, low = z < f.floorZ + LAYER.vent;
  let best = out.deep;
  if (top && homeIn(sp, 'ceiling')) best = Math.max(best, out.ceiling);
  for (const { h, x: hx, y: hy } of f.haunts) {
    if (!homeIn(sp, h.kind)) continue;
    const d = Math.hypot(x - hx, y - hy);
    if (d > h.r) continue;
    const e = 1 - (d / h.r) ** 4; // a soft edge
    if (h.kind === 'ceiling') {
      if (top) best = Math.max(best, e);
    } else best = Math.max(best, e * (low ? 1 : top ? 0.6 : 0.2));
  }
  return best;
}

/** Whether a haunt (of a kind) is within `m` of (x, y): to skip cells far from all of them. */
function nearHaunt(f: LifeField, sp: Species, x: number, y: number, m: number): boolean {
  for (const { h, x: hx, y: hy } of f.haunts) if (homeIn(sp, h.kind) && Math.hypot(x - hx, y - hy) < h.r + m) return true;
  return false;
}

/** Individuals within `radius` m of p (site frame) at time t: drifters carried by the current on their loops, sessile forms on the ice or floor, giants wandering their haunt. */
export function lifeNear(f: LifeField, p: [number, number, number], t: number, radius = NEAR): Individual[] {
  const out: Individual[] = [];
  const { bio } = f;
  const [cx, cy] = bio.current;
  for (const sp of bio.species) {
    if (sp.density <= 0) continue;
    if (sp.cls === 'giant') {
      giantsNear(f, sp, p, t, radius, out);
      continue;
    }
    if (sp.sessile) {
      sessileNear(f, sp, p, radius, out);
      continue;
    }
    // Drifters: the lattice is in the water, which moves with the current.
    const qx = p[0] - cx * t, qy = p[1] - cy * t, qz = p[2];
    const m = radius + sp.loop * 1.3 + 1;
    const near = nearHaunt(f, sp, p[0], p[1], m + CELL);
    const i0 = Math.floor((qx - m) / CELL), i1 = Math.floor((qx + m) / CELL);
    const j0 = Math.floor((qy - m) / CELL), j1 = Math.floor((qy + m) / CELL);
    const k0 = Math.floor((qz - m) / CELL), k1 = Math.floor((qz + m) / CELL);
    for (let k = k0; k <= k1; k++) {
      // Bound the factor over the cell's layer: top layer, low layer, deep.
      const zTop = (k + 1) * CELL, zBot = k * CELL;
      if (zBot > 0 || zTop < f.floorZ) continue;
      const out0 = OUTSIDE[sp.cls === 'small' ? 'small' : 'medium'];
      const fmax = near ? 1 : zTop > -LAYER.ceiling && homeIn(sp, 'ceiling') ? out0.ceiling : out0.deep;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const cs = pcg(pcg(pcg(bio.seed ^ Math.imul(sp.i + 1, 0x9e3779b9)) ^ (i >>> 0)) ^ (j >>> 0)) ^ (k >>> 0);
        const lam = sp.density * fmax * CELL ** 3;
        const n = poisson(lam, unit(pcg(cs)));
        for (let a = 0; a < n; a++) {
          const h = pcg(cs + Math.imul(a + 1, 0x632be5ab));
          const h1 = pcg(h), h2 = pcg(h1), h3 = pcg(h2), h4 = pcg(h3), h5 = pcg(h4), h6 = pcg(h5), h7 = pcg(h6);
          const rho = sp.loop * (0.5 + unit(h4)), w = sp.cruise / Math.max(0.5, rho), ph = 2 * Math.PI * unit(h5);
          const x = (i + unit(h1)) * CELL + cx * t + rho * Math.cos(w * t + ph);
          const y = (j + unit(h2)) * CELL + cy * t + rho * Math.sin(w * t + ph);
          const z = (k + unit(h3)) * CELL + 0.3 * rho * Math.sin(0.7 * w * t + 2 * ph);
          const dx = x - p[0], dy = y - p[1], dz = z - p[2];
          if (dx * dx + dy * dy + dz * dz > radius * radius) continue;
          if (unit(h6) * fmax >= densityFactor(f, sp, x, y, z)) continue;
          const id = `${bio.body}:${sp.i}:${i},${j},${k}:${a}`;
          if (f.gone.has(id)) continue;
          out.push({ id, sp: sp.i, pos: [x, y, z], size: sp.size * Math.exp(sp.spread * normalish(unit(h7))), phase: unit(pcg(h7)), sessile: false, giant: false });
        }
      }
    }
  }
  return out;
}

/** A rough standard normal from a uniform (logistic quantile). */
const normalish = (u: number) => Math.log(Math.max(1e-9, u) / Math.max(1e-9, 1 - u)) / 1.702;

function sessileNear(f: LifeField, sp: Species, p: [number, number, number], radius: number, out: Individual[]): void {
  const { bio } = f;
  // On the ice (z = 0) and on the floor (vent flanks).
  for (const surf of [0, f.floorZ]) {
    const kind = surf === 0 ? 'ceiling' : 'vent';
    if (!homeIn(sp, kind)) continue;
    const dz = p[2] - surf;
    if (Math.abs(dz) > radius) continue;
    const rr = Math.sqrt(radius * radius - dz * dz);
    const i0 = Math.floor((p[0] - rr) / CELL), i1 = Math.floor((p[0] + rr) / CELL);
    const j0 = Math.floor((p[1] - rr) / CELL), j1 = Math.floor((p[1] + rr) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const cx = (i + 0.5) * CELL, cy = (j + 0.5) * CELL;
      let fmax = 0;
      for (const { h, x, y } of f.haunts) if (h.kind === kind && Math.hypot(cx - x, cy - y) < h.r + CELL) fmax = 1;
      if (!fmax) continue;
      const cs = pcg(pcg(pcg(bio.seed ^ Math.imul(sp.i + 1, 0x7f4a7c15) ^ (kind === 'vent' ? 0x5bd1e995 : 0)) ^ (i >>> 0)) ^ (j >>> 0));
      const n = poisson(sp.density * CELL * CELL, unit(pcg(cs)));
      for (let a = 0; a < n; a++) {
        const h = pcg(cs + Math.imul(a + 1, 0x632be5ab)), h1 = pcg(h), h2 = pcg(h1), h3 = pcg(h2);
        const x = (i + unit(h)) * CELL, y = (j + unit(h1)) * CELL;
        if ((x - p[0]) ** 2 + (y - p[1]) ** 2 + dz * dz > radius * radius) continue;
        let inside = false;
        for (const { h: hh, x: hx, y: hy } of f.haunts) if (hh.kind === kind && Math.hypot(x - hx, y - hy) < hh.r) inside = true;
        if (!inside) continue;
        const id = `${bio.body}:${sp.i}:${kind[0]}${i},${j}:${a}`;
        if (f.gone.has(id)) continue;
        out.push({ id, sp: sp.i, pos: [x, y, surf], size: sp.size * Math.exp(sp.spread * normalish(unit(h2))), phase: unit(h3), sessile: true, giant: false });
      }
    }
  }
}

function giantsNear(f: LifeField, sp: Species, p: [number, number, number], t: number, radius: number, out: Individual[]): void {
  for (const { h, x: hx, y: hy } of f.haunts) {
    if (!h.giants || Math.hypot(p[0] - hx, p[1] - hy) > h.r + radius + sp.loop) continue;
    for (let a = 0; a < h.giants; a++) {
      const s = pcg(f.bio.seed ^ Math.imul(a + 1, 0x2545f491) ^ 0x6a09e667);
      const r = (k: number) => u01(s, k);
      // A slow wander: two incommensurate loops inside the haunt, in the band under the ice.
      const R1 = (h.r - sp.loop) * Math.sqrt(r(1)), R2 = sp.loop * r(2);
      const w1 = sp.cruise / Math.max(100, R1 * 3), w2 = sp.cruise / Math.max(50, R2);
      const x = hx + R1 * Math.cos(w1 * t + 6.283 * r(3)) + R2 * Math.cos(w2 * t + 6.283 * r(4));
      const y = hy + R1 * Math.sin(w1 * t + 6.283 * r(3)) + R2 * Math.sin(w2 * t * 1.3 + 6.283 * r(5));
      const z = -LAYER.giantBand * (0.15 + 0.7 * (0.5 + 0.5 * Math.sin(w2 * t * 0.4 + 6.283 * r(6))));
      const dx = x - p[0], dy = y - p[1], dz = z - p[2];
      if (dx * dx + dy * dy + dz * dz > radius * radius) continue;
      out.push({ id: `${f.bio.body}:${sp.i}:g:${a}`, sp: sp.i, pos: [x, y, z], size: sp.size * Math.exp(sp.spread * normalish(r(7))), phase: r(8), sessile: false, giant: true });
    }
  }
}

/** The species of an individual. */
export const speciesOf = (bio: Biosphere, ind: Individual): Species => bio.species[ind.sp];

/** Whether the smack (at p, lamps at `level`) sees an individual by its glow now: in glow range and glowing. Light response not applied (the near field's state does that, L2). */
export function seesGlow(bio: Biosphere, ind: Individual, p: [number, number, number], t: number, level: LampLevel, inBeam = level === 'full'): boolean {
  const sp = speciesOf(bio, ind);
  const d = Math.hypot(ind.pos[0] - p[0], ind.pos[1] - p[1], ind.pos[2] - p[2]);
  if (d > glowRange(ind.size, bio.clarity, level)) return false;
  if (inBeam && lampIrradiance(level, d, bio.clarity) >= sp.threshold) return false; // gone dark
  return glowAt(sp, ind.phase, t) > 0.05 || sp.pulse * sp.duty > 1; // a pulse long enough is caught on any look
}

/** A patient dive, lamps dim, still at p for `hours`: distinct individuals seen by size class (checked every `step` s). */
export function simulateDive(f: LifeField, p: [number, number, number], t0: number, hours = RARITY.diveHours, level: LampLevel = 'dim', step = 10): { small: number; medium: number; giant: number; tufts: number; mats: boolean } {
  const seen = new Set<string>();
  const res = { small: 0, medium: 0, giant: 0, tufts: 0, mats: false };
  const maxR = Math.min(NEAR, Math.max(...f.bio.species.map((s) => glowRange(s.cls === 'giant' ? s.size : Math.max(s.size, 0.1) * 2, f.bio.clarity, level))) + 5);
  for (let t = t0; t < t0 + hours * 3600; t += step) {
    for (const ind of lifeNear(f, p, t, maxR)) {
      if (ind.sessile || seen.has(ind.id)) continue;
      if (!seesGlow(f.bio, ind, p, t, level)) continue;
      seen.add(ind.id);
      res[speciesOf(f.bio, ind).cls]++;
    }
  }
  for (const ind of lifeNear(f, p, t0, 30)) if (ind.sessile) res.tufts++;
  res.mats = matsNear(f, p, 30);
  return res;
}

/** Mat patches within r m of p on the ice or floor (a haunt's surface only): any in view. */
export function matsNear(f: LifeField, p: [number, number, number], r: number): boolean {
  if (!f.bio.alive || f.bio.mats <= 0) return false;
  for (const surf of [0, f.floorZ]) {
    const kind = surf === 0 ? 'ceiling' : 'vent';
    const dz = Math.abs(p[2] - surf);
    if (dz > r) continue;
    if (!f.haunts.some(({ h, x, y }) => h.kind === kind && Math.hypot(p[0] - x, p[1] - y) < h.r)) continue;
    const area = Math.PI * (r * r - dz * dz);
    const cell = (Math.floor(p[0] / 50) * 73856093) ^ (Math.floor(p[1] / 50) * 19349663) ^ (surf ? 0x5bd1 : 0);
    return u01(f.bio.seed, 900, cell) < 1 - Math.exp(-f.bio.mats * area);
  }
  return false;
}

// ---------------------------------------------------------------- saving

/**
 * The save section 'life': only the game's seed (owner, 2026-12-13: nothing
 * in the interface refers to the life, so there is no logbook, no sampling,
 * nothing taken and nothing else to keep).
 */
export interface LifeSave {
  seed: number;
}
/** Check a loaded section's shape (throws on nonsense). */
export function readLifeSave(d: unknown): LifeSave {
  const s = d as Partial<LifeSave> | null;
  if (!s || typeof s.seed !== 'number' || !Number.isFinite(s.seed)) throw new Error('life: no seed');
  return { seed: s.seed >>> 0 };
}

/** A fresh game's seed. */
export const newLifeSeed = (rnd = Math.random): number => Math.floor(rnd() * 4294967296) >>> 0;

/** For the fact sheet and hooks: a biosphere in round figures. */
export function lifeSummary(bio: Biosphere): Record<string, unknown> {
  const b = bio.budget;
  const r = (x: number, d = 2) => Number(x.toPrecision(d));
  return {
    alive: bio.alive, habitable: bio.habitable, gate: b.gate,
    h2_mol_yr: r(b.h2), o2_mol_yr: r(b.o2), power_MW: r(b.P / 1e6, 3), aerobicShare: r(b.oxShare),
    budget_tC: r(b.B / 1000, 3), raw_tC: r(b.raw / 1000, 3), factor: r(b.factor),
    forms: bio.species.map((s) => `${s.i + 1} ${s.plan} ${s.cls} ${r(s.size * 100, 2)} cm, ${s.region}`),
    haunts: bio.haunts.length, giants: bio.haunts.reduce((s, h) => s + h.giants, 0),
    scale: r(bio.scale), multicellular_tC: r(bio.carbonC / 1000, 3),
    current_ms: r(Math.hypot(...bio.current)),
  };
}
