// Oceans under the ice (docs/oceans.md stage O0): which worlds have a liquid
// ocean under an ice shell, and the physics every later stage reads from it:
// water density and pressure with depth, the level water stands at in a hole
// through floating ice, the freezing point, and what melting and keeping open
// a shaft through the ice costs. Pure functions; SI units (m, kg, s, Pa, K).
//
//   The record. A BodyDef may carry `ocean` (sol.ts OceanRecord): Sol's moons
//   carry published values, as data points. Every other body gets oceanOf's
//   generic rule (section 2.3 of the plan): the shell is as thick as lets the
//   heat made below it (radiogenic from the rock, tidal from its orbit)
//   conduct out through the ice. Nothing here is per-world.
//
//   Pressure. Under floating ice the water's pressure is the weight of the ice
//   over it (isostasy): rho_ice g h. Down through the water it rises by rho g
//   per metre, rho itself rising with pressure (sea water's compressibility,
//   WATER.beta), integrated exactly (columnPressure, columnDepth).
//
//   The waterline. Water in any open hole through the ice rises until the
//   column, with whatever pressure sits on its top, weighs what the ice
//   weighs: waterline().
//
// Gravity is taken as the surface's through the shell and the ocean (a few
// per cent out at the floor of Europa's ocean; noted where it matters).
import type { BodyDef, OceanRecord } from './sol';
import { paintedTypeOf, worldOf } from './worldground';
import { starLuminosity } from './heat';

export type { OceanRecord } from './sol';

/** Gravitational constant, SI. */
const G = 6.674e-11;
const D = Math.PI / 180;
const AU = 1.495978707e11;

/** Ice Ih density, kg/m^3 (at about 250 K). */
export const RHO_ICE = 917;
/**
 * Sea water: rho = (fresh + perSalt S) exp(beta (P - 1 bar)), S in g/kg.
 * perSalt: 0.78 kg/m^3 per g/kg (sea water's 1,027 at 35 g/kg). beta:
 * isothermal compressibility near 0 C, 4.4e-10 /Pa (about 1% per 230 bar;
 * CHECK: it falls slowly with pressure, ignored).
 */
export const WATER = { fresh: 1000, perSalt: 0.78, beta: 4.4e-10 };
/** One bar, Pa. */
export const BAR = 1e5;
/** Latent heat of melting ice, J/kg. */
export const LATENT = 3.34e5;
/** 1 kg of caloric releases this much heat, J (docs/wings.md: 2% of propellant drives a 10,000 km/s exhaust). */
export const CALORIC_J_PER_KG = 2.5e15;
/** Pressure where the ocean meets high-pressure ice (ice III, about 251 K), Pa: deeper water would freeze onto the floor. */
export const HP_ICE_PA = 2090e5;

/** The generic rule's figures (docs/oceans.md 2.3). */
export const RULE = {
  /** Ice conducts k = kT / T W/m/K. */
  kT: 567,
  /** Temperature at the ice-water boundary for the conduction sum, K. */
  Tb: 270,
  /** Radiogenic heat of rock, W/kg (chondritic today, CHECK). */
  radiogenic: 4e-12,
  rhoRock: 3300,
  rhoIceMix: 940,
  /**
   * The shell's tidal loss: Im(k2) = tidal * h / R (a floating shell flexes
   * and dissipates more the thicker it is). Calibrated so that Europa's shell
   * comes out at 20 km (oceanRule on Sol's Europa: ocean.test.ts).
   */
  tidal: 0.1183, // (recalibrated 2026-12-14: Europa's mean e from the orbit fitted to JPL 2000-2050, 0.0091; 0.1132 with the 2024-2031 fit's 0.0093, 0.1111 with E5's 0.0094)
  /** No ocean where the surface is at or above this, K (no shell). */
  Tmelt: 273,
  /** A thin spot (as at Enceladus's south pole) where tides make at least this share of the heat: shellMin = h * thinFrac over `thinRadius` R of arc. */
  thinShare: 0.5,
  thinFrac: 1 / 6,
  thinRadius: 0.25,
};

/** Surface gravity, m/s^2. */
export const gravityOf = (def: BodyDef): number => def.mu / (def.radius * def.radius);

/** Water's density at zero gauge pressure (1 bar) for the record, kg/m^3. */
export const surfaceDensity = (rec: Pick<OceanRecord, 'salinity' | 'rho'>): number => rec.rho ?? WATER.fresh + WATER.perSalt * rec.salinity;

/** Sea water's density at pressure P (Pa), kg/m^3. */
export const waterDensity = (rec: Pick<OceanRecord, 'salinity' | 'rho'>, P: number): number => surfaceDensity(rec) * Math.exp(WATER.beta * (P - BAR));

/** Pressure at `z` m below a point of the water column at pressure P0, under gravity g. Exact for rho = rho0 exp(beta (P - 1 bar)). */
export function columnPressure(rec: Pick<OceanRecord, 'salinity' | 'rho'>, g: number, P0: number, z: number): number {
  const b = WATER.beta, r0 = surfaceDensity(rec);
  const e = Math.exp(-b * (P0 - BAR)) - b * r0 * g * z;
  return BAR - Math.log(e) / b;
}

/** Depth below a point at pressure P0 where the pressure is P, m (the inverse of columnPressure). */
export function columnDepth(rec: Pick<OceanRecord, 'salinity' | 'rho'>, g: number, P0: number, P: number): number {
  const b = WATER.beta, r0 = surfaceDensity(rec);
  return (Math.exp(-b * (P0 - BAR)) - Math.exp(-b * (P - BAR))) / (b * r0 * g);
}

/** Pressure under floating ice h m thick, Pa (isostasy: the water carries the ice's weight). */
export const icePressure = (g: number, h: number): number => RHO_ICE * g * h;

/**
 * How far below the ice's top surface the water stands in an open hole
 * through a shell h m thick, with pressure Ptop (Pa) on the water's surface
 * (a sealed hall's air): the column below it must weigh what the ice weighs.
 */
export function waterline(rec: Pick<OceanRecord, 'salinity' | 'rho'>, g: number, h: number, Ptop: number): number {
  return h - columnDepth(rec, g, Ptop, icePressure(g, h));
}

/**
 * Freezing point of the water, K: ice Ih melts about 0.0743 K lower per MPa
 * (CHECK; Clausius-Clapeyron near 0 C), and salt lowers it about 0.054 K per
 * g/kg (sea water: -1.9 C at 35 g/kg).
 */
export const freezingPoint = (P: number, salinity: number): number => 273.15 - 0.0743e-6 * (P - BAR) - 0.054 * salinity;

/** The shell's thickness at (lat, lon), m: the thin spot's where there is one, easing to the mean over another radius of arc. */
export function shellAt(rec: OceanRecord, R: number, lat: number, lon: number): number {
  const t = rec.thinAt;
  if (!t || rec.shellMin === undefined) return rec.shell;
  const c = Math.sin(lat * D) * Math.sin(t.lat * D) + Math.cos(lat * D) * Math.cos(t.lat * D) * Math.cos((lon - t.lon) * D);
  const d = R * Math.acos(Math.max(-1, Math.min(1, c)));
  const u = Math.max(0, Math.min(1, (d - t.radius) / t.radius));
  const s = u * u * (3 - 2 * u);
  return rec.shellMin + (rec.shell - rec.shellMin) * s;
}

/** The radius of the ocean's floor from the body's centre, m (the same everywhere: the thin spot's water is deeper). */
export const floorRadius = (rec: OceanRecord, R: number): number => R - rec.shell - rec.depth;

/** Pressure figures at a place: under the ice, per km of water below it, and at the floor, Pa. */
export function pressures(def: BodyDef, rec: OceanRecord, lat = 0, lon = 0): { ceiling: number; perKm: number; floor: number; shell: number; water: number } {
  const g = gravityOf(def), shell = shellAt(rec, def.radius, lat, lon);
  const ceiling = icePressure(g, shell);
  const water = def.radius - shell - floorRadius(rec, def.radius);
  return { ceiling, perKm: columnPressure(rec, g, ceiling, 1000) - ceiling, floor: columnPressure(rec, g, ceiling, water), shell, water };
}

// ---------------------------------------------------------------- the rule

/** Surface temperature for the rule, K: a generated body's own, a photographed body's, else sunlight's equilibrium for an icy albedo of 0.5. */
export function surfaceTemp(def: BodyDef, defs: readonly BodyDef[]): number {
  if (def.surface?.temp) return def.surface.temp;
  if (!paintedTypeOf(def)) {
    const w = worldOf(def);
    if (w) return w.temp;
  }
  // Equilibrium: 278.6 K at 1 AU for a black body; (1 - A)^(1/4) for albedo A; L^(1/4) / sqrt(d).
  let p: BodyDef | undefined = def, d = 0;
  while (p && p.kind !== 'star') {
    const up: BodyDef | undefined = p.parent ? defs.find((x) => x.id === p!.parent) : undefined;
    if (up?.kind === 'star') d = p.elements?.a ?? AU;
    p = up;
  }
  const L = p ? p.luminosity ?? starLuminosity(p.mu) : 1;
  return 278.6 * Math.pow(0.5, 0.25) * Math.pow(L, 0.25) / Math.sqrt((d || AU) / AU);
}

/** What the rule finds for a body (also for Sol's, to check it against their records). */
export interface RuleResult {
  /** Shell thickness, m (NaN when frozen through or nothing to freeze). */
  shell: number;
  /** Liquid depth, m (0: frozen solid). */
  depth: number;
  floor: 'rock' | 'ice';
  /** Heat out through the shell, W/m^2, and the parts: radiogenic, tidal. */
  q: number;
  qRadio: number;
  qTide: number;
  /** Surface temperature used, K; rock fraction by mass; H2O layer thickness, m. */
  Ts: number;
  rockFrac: number;
  layer: number;
}

/**
 * The generic rule (docs/oceans.md 2.3): shell thickness h where conduction
 * out, K / h with K = kT ln(Tb / Ts), equals the heat in, radiogenic plus
 * tidal (the tidal part grows with h: alpha h), so alpha h^2 + q_r h - K = 0.
 */
export function oceanRule(def: BodyDef, defs: readonly BodyDef[]): RuleResult {
  const R = def.radius, M = def.mu / G;
  const rhoMean = M / ((4 / 3) * Math.PI * R ** 3);
  const x = Math.max(0, Math.min(1, (1 / RULE.rhoIceMix - 1 / rhoMean) / (1 / RULE.rhoIceMix - 1 / RULE.rhoRock)));
  const core = Math.cbrt((3 * x * M) / (4 * Math.PI * RULE.rhoRock));
  const layer = Math.max(0, R - core);
  const Ts = surfaceTemp(def, defs);
  const area = 4 * Math.PI * R * R;
  const qRadio = (RULE.radiogenic * x * M) / area;
  // Tidal heat per metre of shell: (21/2) (tidal h / R) G Mp^2 R^5 n e^2 / a^6, over the area.
  let alpha = 0;
  const parent = def.parent ? defs.find((d) => d.id === def.parent) : undefined;
  const el = def.elements;
  if (parent && el && el.e > 0) {
    const Mp = parent.mu / G, a = el.a, n = Math.sqrt((parent.mu + def.mu) / a ** 3);
    alpha = (10.5 * (RULE.tidal / R) * G * Mp * Mp * R ** 5 * n * el.e * el.e) / a ** 6 / area;
  }
  const none: RuleResult = { shell: NaN, depth: 0, floor: 'rock', q: 0, qRadio, qTide: 0, Ts, rockFrac: x, layer };
  if (Ts >= RULE.Tmelt || layer <= 0 || Ts >= RULE.Tb) return none;
  const K = RULE.kT * Math.log(RULE.Tb / Ts);
  // The root of alpha h^2 + q_r h - K = 0, in the form that keeps its digits when alpha is tiny (a planet's own star's tides).
  const h = qRadio > 0 || alpha > 0 ? (2 * K) / (qRadio + Math.sqrt(qRadio * qRadio + 4 * alpha * K)) : Infinity;
  if (!(h < layer)) return { ...none, q: K / Math.min(h, layer), qTide: alpha * Math.min(h, layer) };
  const g = gravityOf(def);
  const rec = { salinity: 10 };
  const ceiling = icePressure(g, h);
  let depth = layer - h, floor: 'rock' | 'ice' = 'rock';
  if (ceiling >= HP_ICE_PA) return { ...none, q: K / h, qTide: alpha * h };
  if (columnPressure(rec, g, ceiling, depth) > HP_ICE_PA) {
    depth = columnDepth(rec, g, ceiling, HP_ICE_PA);
    floor = 'ice';
  }
  return { shell: h, depth, floor, q: K / h, qRadio, qTide: alpha * h, Ts, rockFrac: x, layer };
}

/** A small hash for seeded choices (the thin spot's pole). */
function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const ruleCache = new Map<BodyDef, OceanRecord | null>();

/**
 * A body's ocean: its own record (Sol's moons), or the generic rule's (with a
 * seeded thin spot at a pole where tides make most of the heat), or null.
 */
export function oceanOf(def: BodyDef, defs: readonly BodyDef[]): OceanRecord | null {
  if (def.ocean) return def.ocean;
  if (def.kind !== 'planet' && def.kind !== 'moon' && def.kind !== 'dwarf') return null;
  if (ruleCache.has(def)) return ruleCache.get(def)!;
  let out: OceanRecord | null = null;
  const r = oceanRule(def, defs);
  if (Number.isFinite(r.shell) && r.depth > 0) {
    const g = gravityOf(def);
    const salinity = 10;
    const tidal = r.qTide / (r.qTide + r.qRadio);
    const h = hashId(def.id);
    const thin = tidal >= RULE.thinShare;
    out = {
      shell: r.shell,
      ...(thin ? { shellMin: r.shell * RULE.thinFrac, thinAt: { lat: h & 1 ? -90 : 90, lon: 0, radius: RULE.thinRadius * def.radius } } : {}),
      depth: r.depth,
      floor: r.floor,
      salinity,
      Tb: freezingPoint(icePressure(g, r.shell), salinity),
      clarity: 30 + 30 * ((h >>> 3) % 1000) / 1000,
      vents: r.floor === 'rock' ? Math.min(1, 0.2 + tidal * 0.6) : 0,
      confidence: 'likely',
      rule: true,
    };
  }
  ruleCache.set(def, out);
  return out;
}

// ---------------------------------------------------------------- the smack's limit, and where wells go

/** Wells only through shells up to this thick, m (docs/oceans.md 8: the first build). */
export const WELL_MAX_SHELL = 30e3;
/** Wells only where the water under the ice is within the smack's working rating, bar (oceans past about 1,000 bar wait for the deep boat). */
export const WELL_MAX_CEILING_BAR = 500;

/**
 * Why no well can go on this body (null: one can), and where it goes: the
 * thin spot's middle pulled 10 deg off the pole (an orbit can reach it; the
 * bores avoid the pole's tangle of fractures), else anywhere (the base
 * generator chooses near the equator).
 */
export function wellRefusal(def: BodyDef, rec: OceanRecord | null): string | null {
  if (!rec) return `${def.name} has no ocean under its ice`;
  if (rec.confidence === 'possible') return `${def.name}'s ocean is not known for certain`;
  const g = gravityOf(def);
  const t = rec.thinAt;
  const shell = t ? shellAt(rec, def.radius, t.lat === 90 ? 80 : t.lat === -90 ? -80 : t.lat, t.lon) : rec.shell;
  if (shell > WELL_MAX_SHELL) return `${def.name}'s ice is ${(shell / 1000).toFixed(0)} km thick: too deep a bore`;
  if (icePressure(g, shell) / BAR > WELL_MAX_CEILING_BAR) return `${(icePressure(g, shell) / BAR).toFixed(0)} bar under ${def.name}'s ice: past a smack's rating`;
  return null;
}

/** Where a well goes (degrees), or null for the base generator's own choice near the equator. */
export function wellSpot(rec: OceanRecord): { lat: number; lon: number } | null {
  const t = rec.thinAt;
  if (!t) return null;
  return { lat: Math.abs(t.lat) > 80 ? Math.sign(t.lat) * 80 : t.lat, lon: t.lon };
}

// ---------------------------------------------------------------- making and keeping a well

/** Specific heat of ice, J/kg/K (cp = 185 + 7.037 T, CHECK: a standard fit, 100-273 K). */
export const iceCp = (T: number): number => 185 + 7.037 * T;
/** Heat to warm ice from T to melting and melt it, J/kg. */
export const meltPerKg = (T: number): number => 185 * (273.15 - T) + (7.037 / 2) * (273.15 ** 2 - T * T) + LATENT;
/** Heat to melt a cubic metre of the shell, J: from its mean temperature (Ts + Tb) / 2. */
export const meltPerM3 = (Ts: number, Tb: number): number => RHO_ICE * meltPerKg((Ts + Tb) / 2);

/** Boring a well: energy (J), caloric (kg) and days for a probe of `power` W. */
export function boreCost(length: number, bore: number, Ts: number, Tb: number, power = 1e9): { J: number; caloric: number; days: number; rate: number } {
  const A = Math.PI * (bore / 2) ** 2, e = meltPerM3(Ts, Tb);
  const J = e * A * length;
  const rate = power / (A * e);
  return { J, caloric: J / CALORIC_J_PER_KG, days: length / rate / 86400, rate };
}

/**
 * Heat the wet shaft loses sideways into the colder ice, W: radial conduction
 * 2 pi k dT / ln(Rw / r) per metre, the warmed radius Rw = r + sqrt(4 kappa t)
 * growing with the well's age t (years; at least a month); the ice's
 * temperature rising linearly from Ts at the top to Tb at the foot. Without
 * it the water's top freezes in hours.
 */
export function wellHeatLoss(shell: number, waterline: number, bore: number, Ts: number, Tb: number, years = 1): number {
  const r = bore / 2, t = Math.max(1 / 12, years) * 3.156e7;
  let Q = 0;
  const n = 200, dz = (shell - waterline) / n;
  for (let i = 0; i < n; i++) {
    const z = waterline + (i + 0.5) * dz;
    const T = Ts + ((Tb - Ts) * z) / shell;
    const k = RULE.kT / T, kappa = k / (RHO_ICE * iceCp(T));
    const Rw = r + Math.sqrt(4 * kappa * t);
    Q += (2 * Math.PI * k * (Tb - T)) / Math.log(Rw / r) * dz;
  }
  return Q;
}
