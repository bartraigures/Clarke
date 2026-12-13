// Cloud decks of the giants from their air alone (docs/jupiter.md J1,
// docs/giants.md 2.2): the equilibrium condensation rule of Weidenschilling
// and Lewis (1973). Air rising from the deep carries a little ammonia,
// hydrogen sulphide, water and methane (their deep mixing ratios, below).
// Going up it cools along the air's own temperature profile, and each vapour
// condenses where its partial pressure first reaches its saturation vapour
// pressure: that height is the deck's base. Above it the vapour left is only
// what saturation allows, falling steeply as the air cools; the deck's top
// is taken where a tenth of it is left. Ammonia and hydrogen sulphide also
// react to solid ammonium hydrosulphide (NH4SH) where the product of their
// partial pressures reaches its equilibrium constant (Lewis 1969); that uses
// up whichever of the two is scarcer, so Jupiter and Saturn (more ammonia
// than H2S) get an ammonia ice deck above it, and the ice giants (more H2S)
// a hydrogen sulphide deck instead.
//
// The deck's optical depth follows Weidenschilling and Lewis's cloud density
// (the condensate formed in a parcel lifted one scale height), turned into
// extinction by particles of the deck's typical size (extinction efficiency
// 2), times RETAIN: the share real decks keep aloft (the rest snows and
// rains out; equilibrium models are known upper bounds). RETAIN is chosen
// so that Jupiter's ammonia deck comes out near the optical depths of about
// 10 seen in its zones. CHECK.
//
// Generic: any giant's air (aero.ts `bottomless`) with its composition, from
// GIANT_MIX for Sol's and from the seed for generated ones (1-5 times solar
// for gas giants, 30-80 times for ice giants, as Sol's are).
//
// Sources (typed in from memory; CHECK): saturation pressures: water,
// Clausius-Clapeyron from its triple point (611.657 Pa, 273.16 K) with
// latent heats 2.834 MJ/kg over ice, 2.501 over liquid; ammonia, from its
// triple point (6.06 kPa, 195.4 K) with 30.9 kJ/mol sublimation and 23.4
// vaporisation;
// NH4SH, ln K(atm^2) = 34.150 - 10834/T (Lewis 1969); methane, from its
// triple point (11.696 kPa, 90.69 K) with 9.7 kJ/mol sublimation and 8.19
// kJ/mol vaporisation; hydrogen sulphide, from its triple point (23.2 kPa,
// 187.6 K) with 21.1 and 18.7 kJ/mol. Mixing ratios: Jupiter, Galileo probe
// and Juno (Niemann et al. 1998, Wong et al. 2004, Li et al. 2017/2020);
// Saturn, Cassini (Fletcher et al. 2009 and later); Uranus and Neptune,
// Voyager radio occultations and ground-based work (Lindal et al., Irwin et
// al. 2018). Solar, Asplund et al. 2009.
import { pressure, temperature, type Air, type CloudLayer } from './aero';

const R_GAS = 8.314462618;

/** A condensing species: its molar mass, kg/mol; particle density, kg/m^3, and typical effective radius, m; its look. */
export interface Condensate {
  id: 'nh3' | 'nh4sh' | 'h2o' | 'ch4' | 'h2s';
  name: string;
  M: number;
  rhoP: number;
  rEff: number;
  ext: [number, number, number];
  albedo: [number, number, number];
  g: number;
  /** Times RETAIN: a species that snows out more (methane's big, fast-falling crystals: the ice giants' methane decks are thin, optical depths of 1 to 3) keeps less. */
  retain?: number;
}

export const CONDENSATES: Record<Condensate['id'], Condensate> = {
  // White ammonia ice: the zones' bright tops.
  nh3: { id: 'nh3', name: 'ammonia ice deck', M: 0.017031, rhoP: 820, rEff: 5e-6, ext: [0.99, 1, 1.01], albedo: [0.9993, 0.9988, 0.9975], g: 0.75 },
  // Ammonium hydrosulphide: in itself white, stained tan and brown in the belts (chromophores; render/airsky.ts takes the map's colour).
  nh4sh: { id: 'nh4sh', name: 'ammonium hydrosulphide deck', M: 0.051111, rhoP: 1170, rEff: 10e-6, ext: [0.99, 1, 1.01], albedo: [0.998, 0.993, 0.982], g: 0.8 },
  h2o: { id: 'h2o', name: 'water cloud deck', M: 0.018015, rhoP: 930, rEff: 15e-6, ext: [1, 1, 1], albedo: [0.9998, 0.9998, 0.9995], g: 0.85 },
  ch4: { id: 'ch4', name: 'methane ice deck', M: 0.016043, rhoP: 490, rEff: 100e-6, ext: [1, 1, 1], albedo: [0.9995, 0.9995, 0.9993], g: 0.8, retain: 0.02 },
  h2s: { id: 'h2s', name: 'hydrogen sulphide deck', M: 0.034081, rhoP: 960, rEff: 10e-6, ext: [1, 1, 1], albedo: [0.9985, 0.997, 0.993], g: 0.78 },
};

/** Deep mixing ratios by volume (CHECK each). */
export interface GiantMix { nh3: number; h2s: number; h2o: number; ch4: number }

/** The Sun's own (Asplund et al. 2009) in a hydrogen-helium air: about 1.16 molecules per H2. */
export const SOLAR_MIX: GiantMix = { nh3: 1.2e-4, h2s: 2.5e-5, h2o: 8.4e-4, ch4: 4.6e-4 };

/** Sol's giants. */
export const GIANT_MIX: Record<string, GiantMix> = {
  jupiter: { nh3: 3.3e-4, h2s: 8.9e-5, h2o: 1.5e-3, ch4: 2.0e-3 },
  saturn: { nh3: 3.0e-4, h2s: 1.0e-4, h2o: 5e-3, ch4: 4.5e-3 },
  uranus: { nh3: 1e-5, h2s: 1e-3, h2o: 1e-2, ch4: 2.3e-2 },
  neptune: { nh3: 1e-5, h2s: 1e-3, h2o: 1e-2, ch4: 1.5e-2 },
};

/** A seeded mix for a generated giant: `k` times solar (ice giants depleted in ammonia, as Sol's are). */
export function seededMix(k: number, ice: boolean): GiantMix {
  const m = { nh3: SOLAR_MIX.nh3 * k, h2s: SOLAR_MIX.h2s * k, h2o: SOLAR_MIX.h2o * k, ch4: SOLAR_MIX.ch4 * k };
  if (ice) m.nh3 = Math.min(m.nh3, 0.05 * m.h2s);
  return m;
}

/** Share of the equilibrium condensate a real deck keeps aloft (see the notes above). CHECK. */
export const RETAIN = 0.004;

/** A deck's top: where this share of its vapour is left. */
const TOP_SHARE = 0.1;

const cc = (T: number, T0: number, p0: number, LoverR: number) => p0 * Math.exp(LoverR * (1 / T0 - 1 / T));

/** Saturation vapour pressure, Pa, at T (K). */
export function psat(id: 'nh3' | 'h2o' | 'ch4' | 'h2s', T: number): number {
  switch (id) {
    case 'h2o': return T < 273.16 ? cc(T, 273.16, 611.657, 2.834e6 / 461.5) : cc(T, 273.16, 611.657, 2.501e6 / 461.5);
    case 'nh3': return T < 195.4 ? cc(T, 195.4, 6060, 30900 / R_GAS) : cc(T, 195.4, 6060, 23400 / R_GAS);
    case 'ch4': return T < 90.69 ? cc(T, 90.69, 11696, 9700 / R_GAS) : cc(T, 90.69, 11696, 8190 / R_GAS);
    case 'h2s': return T < 187.6 ? cc(T, 187.6, 23200, 21100 / R_GAS) : cc(T, 187.6, 23200, 18700 / R_GAS);
  }
}

/** NH4SH's equilibrium constant, Pa^2 (p_NH3 p_H2S at which the solid forms). */
export const nh4shK = (T: number): number => Math.exp(34.15 - 10834 / T) * 101325 * 101325;

/**
 * The decks of a giant's air with this mix, lowest first: base and top, m
 * over the 1 bar level; optical depth from the condensate (see the notes).
 * Also a thin photochemical haze above the highest deck (a few tenths of
 * optical depth, yellowish: hydrocarbons and hydrazine).
 */
export function condenseDecks(air: Air, mix: GiantMix, step = 250): CloudLayer[] {
  const hLo = air.h0, hHi = Math.min(air.top, 400e3);
  const n = Math.floor((hHi - hLo) / step);
  // Vapour left (mixing ratio) as she goes up; and each deck's base, top and condensed column.
  const x = { ...mix };
  type Run = { base: number; top: number; at0: number; col: number; open: boolean };
  const runs: Partial<Record<Condensate['id'], Run>> = {};
  let H = 25e3;
  for (let i = 0; i <= n; i++) {
    const h = hLo + i * step;
    const p = pressure(air, h), T = temperature(air, h);
    const rho = (p * air.M) / (R_GAS * T);
    // Pressure scale height here (for Weidenschilling and Lewis's cloud density).
    if (i > 0) {
      const pb = pressure(air, h - step);
      if (pb > p) H = step / Math.log(pb / p);
    }
    const take = (id: Condensate['id'], dx: number, M: number) => {
      if (!(dx > 0)) return;
      let r = runs[id];
      if (!r) r = runs[id] = { base: h, top: h, at0: 0, col: 0, open: true };
      if (!r.open) return;
      // Condensate formed over this step, kg/m^2 of column; WL keep it as cloud over a scale height.
      r.col += dx * (M / air.M) * rho * step * (H / step);
      r.top = h;
    };
    // Ammonium hydrosulphide: the product of the two partial pressures held to K.
    const K = nh4shK(T);
    if (x.nh3 * x.h2s * p * p > K) {
      // (x_n - d)(x_s - d) p^2 = K: the smaller root.
      const a = x.nh3 + x.h2s, b = x.nh3 * x.h2s - K / (p * p);
      const d = (a - Math.sqrt(Math.max(0, a * a - 4 * b))) / 2;
      if (d > 0) {
        const dd = Math.min(d, x.nh3, x.h2s);
        x.nh3 -= dd; x.h2s -= dd;
        take('nh4sh', dd, CONDENSATES.nh4sh.M);
        runs.nh4sh!.at0 ||= mix.nh3 * mix.h2s > 0 ? Math.min(mix.nh3, mix.h2s) : 1;
      }
    }
    for (const id of ['h2o', 'nh3', 'h2s', 'ch4'] as const) {
      const sat = psat(id, T) / p;
      if (x[id] > sat) {
        const dx = x[id] - sat;
        x[id] = sat;
        take(id, dx, CONDENSATES[id].M);
        const r = runs[id]!;
        if (!r.at0) r.at0 = sat + dx;
      }
    }
    // A deck ends where a tenth of its vapour (at its base) is left.
    for (const id of Object.keys(runs) as Condensate['id'][]) {
      const r = runs[id]!;
      if (!r.open) continue;
      const left = id === 'nh4sh' ? Math.min(x.nh3, x.h2s) : x[id];
      if (left < TOP_SHARE * r.at0) r.open = false;
    }
  }
  const out: CloudLayer[] = [];
  for (const id of Object.keys(runs) as Condensate['id'][]) {
    const r = runs[id]!, c = CONDENSATES[id];
    if (!(r.top > r.base)) continue;
    // Extinction per kg of particles: 3 Q / (4 rho_p r_e), Q = 2.
    const tau = Math.min(60, RETAIN * (c.retain ?? 1) * r.col * (3 * 2) / (4 * c.rhoP * c.rEff));
    if (!(tau > 0.05)) continue;
    out.push({ name: c.name, base: r.base, top: r.top, tau, ext: [...c.ext], albedo: [...c.albedo], g: c.g });
  }
  out.sort((a, b) => a.base - b.base);
  // The haze over the highest deck: from its top to the 10 mbar level.
  const hi = out.length ? out[out.length - 1].top : 0;
  let hz = hi;
  while (hz < hHi && pressure(air, hz) > 1e3) hz += step;
  if (hz > hi + step) out.push({ name: 'upper haze', base: hi, top: hz, tau: 0.4, ext: [0.85, 1, 1.2], albedo: [0.995, 0.97, 0.88], g: 0.7 });
  return out;
}
