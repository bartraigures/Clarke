// The sky seen from inside an air (atmosphere stage D).
//
// Analytic single scattering with a crude multiple-scattering floor, per
// world: a Rayleigh gas (blue, its strength from the ground's density) and
// a haze or dust (Mars's butterscotch dust, Titan's orange haze, Venus's
// yellow-white cloud), each thinning exponentially with height. Per view
// direction the optical depth of the path out of the air is a Chapman-style
// air mass (exact enough: 1 / (mu + sqrt(2H / pi R)) above the horizon, the
// tangent path through the limb below it, so seen from high up the air is a
// bright band along the horizon that carries on into the limb glow seen from
// orbit, render/fx.ts). Sunlight reaching the scattering air is dimmed by
// the same air mass toward the sun: the reddening at sunset, and the dark
// once the sun is below the horizon (the planet's shadow).
//
// Every world's sky comes from its air record (skyOf): no world is drawn by
// hand. Cost: one sphere round the camera, drawn first (opaque) with no depth test, a
// dozen exp per pixel; hidden (nothing drawn) when the eye is out of the air
// or the sky is switched off. The stars are dimmed by the zenith's
// brightness (render/sky.ts material opacity).
//
// CLOUD DECKS (any world whose air record has them: sim/aero.ts CloudLayer,
// Venus's from the Pioneer Venus figures, generated hot worlds' by rule):
// along each view the deck's optical depth (exact chords through its shell,
// sim/clouds.ts slantDepth) hides what lies beyond it, Beer-Lambert, and puts
// in its place the deck's own diffuse light (two-stream, sim/clouds.ts
// columnField): from inside or under a deck an overcast sky lit by the
// sunlight it lets through, its brightness and tint following the sun's
// height; from above, the bright cloud tops below. The sunlight reaching the
// clear air is dimmed by the cloud on the way to the sun. The fog inside a
// deck (scene fog: everything drawn is mixed into the deck's light by
// exp(-sigma d)) and the stars' transmission (render/sky.ts, starVeil) come
// from the same figures. The diffuse light is drawn in the units the scene's
// lit surfaces are (LIGHT_UNIT), so a white panel in the fog matches the fog.
//
// Winds and multiple scattering in the clear air are not modelled. CHECK in a
// browser: the overall gain against the auto exposure (airSky.gain).
import * as THREE from 'three/webgpu';
import { Fn, acos, asin, clamp as clampN, dot, exp, float, length, max, min, mix, normalize, output, positionView, positionWorld, sqrt, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { airOf, density, pressure, type Air, type CloudLayer, type Gas } from '../sim/aero';
import { columnField, combine, diffuseRadiance, extinctionAt, horizonMu, slantDepth, type Field, type Part, type RGB } from '../sim/clouds';
import { worldOf } from '../sim/worldground';
import { temperatureColour } from '../sim/stars';
import type { BodyDef } from '../sim/sol';
import { surfaceRadius } from '../sim/spheroid';
import type { Body } from '../sim/system';
import { createDeckSheets } from './clouddecks';

/**
 * A world's sky: Rayleigh and haze extinction at the ground, /m (r, g, b),
 * their scale heights, the haze's albedo and forward lobe, an ozone-like
 * absorber's vertical depth (r, g, b; the Chappuis band, which keeps a dusk
 * sky blue overhead) and the starlight's colour (linear, luminance 1).
 */
export interface SkyGas {
  rayleigh: [number, number, number];
  hR: number;
  haze: [number, number, number];
  hM: number;
  albedo: [number, number, number];
  g: number;
  ozone: [number, number, number];
  sun: [number, number, number];
  /** What the haze is ('dust', 'organic', 'cloud', 'aerosol'), for readouts and tests. */
  kind: HazeKind;
  /** The air record's cloud decks (sim/aero.ts CloudLayer; empty for none). */
  clouds: CloudLayer[];
  /** The ground's albedo under the air (for the light thrown back up into a deck). */
  groundAlbedo: number;
  /** The air record itself (its pressure gives the gas column over any height). */
  air?: Air;
  /**
   * The sky's ground, m over the body's surface (its 1 bar level for a
   * giant): 0 for worlds with ground. A giant (aero.ts `bottomless`) has
   * none, so its sky is drawn over a floor below its deepest deck (FLOOR:
   * twice the pressure at that deck's base, within the air table), and the
   * heights here (the decks, `air`'s table) are over that floor.
   */
  floor: number;
}

/** A giant's sky floor: this many times the pressure at the deepest deck's base. */
const FLOOR_PRESSURE = 2;

/**
 * A giant's band colour at a latitude (linear RGB, any scale), as main.ts
 * reads it from the planet's photograph: it stains the decks under the
 * ceiling (docs/jupiter.md 4: the NH4SH floor takes the belt's tan, the
 * ammonia ceiling the zone's white). Null: the decks' own colours.
 */
export type BandColour = [number, number, number] | null;
/** How strongly the band colour stains each deck's single-scattering albedo: the deepest decks most. */
const BAND_STAIN = { deep: 0.03, top: 0.004 };

/** The scene's sunlight intensity for full sunlight (main.ts sunLight): a white Lambert panel facing the sun draws at LIGHT_UNIT / pi. */
export const LIGHT_UNIT = 3.2;
/** The sky's default gain (airSky.gain). */
export const SKY_GAIN = 1.2;
/** The decks' diffuse light is drawn in lit-surface units: LIGHT_UNIT over the sky's gain (the table is multiplied by the gain). */
export const DIFFUSE_GAIN = LIGHT_UNIT / SKY_GAIN;
/** Residual vertical optical depth of the exponential haze on a world whose clouds are decks (the decks carry the rest). */
const DECK_HAZE_TAU = 0.3;
/** The ground's albedo under an air, for light thrown back into its clouds (a typical rocky surface). */
const GROUND_ALBEDO = 0.15;

/** Earth's Rayleigh coefficients at sea level, /m (680, 550, 440 nm). */
const EARTH_RAYLEIGH: [number, number, number] = [5.8e-6, 13.5e-6, 33.1e-6];
/** Number density of Earth's air at sea level over Avogadro's number (rho / M), mol/m^3. */
const EARTH_MOLES = 1.225 / 0.0289644;
/** Rayleigh strength per molecule against air's ((n - 1) squared, from the gases' refractivities). */
const GAS_RAYLEIGH: Record<Gas, number> = { air: 1, co2: 2.35, n2: 1.06, h2he: 0.2 };
/** Earth's ozone (about 300 Dobson units, Chappuis band), vertical absorption depth. */
const OZONE: [number, number, number] = [0.0098, 0.028, 0.0013];

export type HazeKind = 'dust' | 'organic' | 'cloud' | 'aerosol';
/** Per kind of haze: vertical optical depth at full strength, scale height over the gas's, colour of its extinction (g = 1) and albedo, forward lobe. */
const HAZES: Record<HazeKind, { tau: number; h: number; ext: [number, number, number]; albedo: [number, number, number]; g: number }> = {
  dust: { tau: 0.5, h: 1, ext: [0.9, 1, 1.12], albedo: [0.95, 0.72, 0.48], g: 0.65 },
  // organic: Titan's haze. Single-scattering albedo set so the ground gets about a tenth of the light on the top of the air in the
  // visible (the 2005 probe's finding: about 10 %, mostly diffuse), red getting through best; within the range of the probe's
  // retrievals (about 0.9 in the visible, lower in the blue; CHECK against Tomasko et al. 2008).
  organic: { tau: 4, h: 2.2, ext: [0.67, 1, 1.67], albedo: [0.9, 0.84, 0.7], g: 0.7 },
  cloud: { tau: 30, h: 1.25, ext: [0.97, 1, 1.07], albedo: [0.99, 0.96, 0.82], g: 0.8 },
  aerosol: { tau: 0.1, h: 0.15, ext: [1, 1, 1], albedo: [0.9, 0.9, 0.9], g: 0.76 },
};

/**
 * What hangs in a world's air, from what the game knows of it: hot and
 * crushing (over 500 K and 10 bar): sulphuric cloud; cold nitrogen (under
 * 150 K, some air): photochemical organic haze; a desert world: dust;
 * otherwise a light aerosol. Its strength scales with the air's weight.
 */
export function hazeOf(def: BodyDef, air: Air): { kind: HazeKind; tau: number } {
  const p = pressure(air, 0), w = worldOf(def), T = w?.temp ?? 250;
  // Clouds as decks in the air record (sim/aero.ts): only a thin haze besides them.
  if (air.clouds?.length) return { kind: 'cloud', tau: DECK_HAZE_TAU };
  if (T > 500 && p > 1e6) return { kind: 'cloud', tau: HAZES.cloud.tau * Math.min(1, Math.sqrt(p / 9e6)) };
  if (air.gas === 'n2' && T < 150 && p > 1e4) return { kind: 'organic', tau: HAZES.organic.tau * Math.min(1, p / 1.5e5) };
  if (w?.type === 'desert') return { kind: 'dust', tau: HAZES.dust.tau };
  return { kind: 'aerosol', tau: HAZES.aerosol.tau * Math.min(1, p / 1e5) };
}

/** Starlight's colour at a star's temperature (K), linear, scaled to luminance 1 (white for the Sun). */
export function starTint(T: number): [number, number, number] {
  const lin = (c: number) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  const a = temperatureColour(T).map(lin), sun = temperatureColour(5772).map(lin);
  const c = [a[0] / sun[0], a[1] / sun[1], a[2] / sun[2]];
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return [c[0] / L, c[1] / L, c[2] / L];
}

/**
 * The sky of any world with air, from its air record alone: Rayleigh from
 * the ground's number density and the gas, the haze (hazeOf), ozone where
 * the gas is breathable air, starlight of the star's temperature. Null for
 * none (or air too thin to see).
 */
const SKY_CACHE = new Map<string, { def: BodyDef; k: number; sky: SkyGas | null }>();
export function skyOf(def: BodyDef, starK = 5772, band: BandColour = null): SkyGas | null {
  const key = band ? `${def.id}|${band.map((x) => x.toFixed(3)).join()}` : def.id;
  const hit = SKY_CACHE.get(key);
  if (hit && hit.def === def && hit.k === starK) return hit.sky;
  const sky = makeSky(def, starK, band);
  if (band && SKY_CACHE.size > 256) SKY_CACHE.clear();
  SKY_CACHE.set(key, { def, k: starK, sky });
  return sky;
}

/** A giant's air seen from a floor `floor` m over its 1 bar level: the table and the decks shifted to stand on it. */
function onFloor(air: Air, floor: number): Air {
  return { ...air, h0: air.h0 - floor, top: air.top - floor, clouds: (air.clouds ?? []).map((c) => ({ ...c, base: c.base - floor, top: c.top - floor })) };
}

/** The floor under a giant's sky (see SkyGas.floor), m over its 1 bar level. */
export function skyFloor(air0: Air): number {
  if (!air0.bottomless) return 0;
  const decks = (air0.clouds ?? []).filter((c) => c.name !== 'upper haze');
  const base = decks.length ? Math.min(...decks.map((c) => c.base)) : 0;
  const p = FLOOR_PRESSURE * pressure(air0, base);
  let h = base;
  const step = Math.max(250, air0.dh);
  while (h - step > air0.h0 && pressure(air0, h) < p) h -= step;
  return Math.max(air0.h0, h);
}

/** Stain a giant's decks with its band colour: the deepest most (below the ceiling), the highest least. */
function stain(clouds: CloudLayer[], band: [number, number, number]): CloudLayer[] {
  const m = Math.max(band[0], band[1], band[2], 1e-6);
  const c = band.map((x) => x / m);
  const decks = clouds.filter((l) => l.name !== 'upper haze');
  return clouds.map((l) => {
    const i = decks.indexOf(l);
    if (i < 0) return l;
    const k = i === decks.length - 1 ? BAND_STAIN.top : BAND_STAIN.deep;
    return { ...l, albedo: l.albedo.map((a, j) => Math.max(0.5, a - k * (1 - c[j]))) as [number, number, number] };
  });
}

function makeSky(def: BodyDef, starK: number, band: BandColour = null): SkyGas | null {
  const air0 = airOf(def);
  if (!air0) return null;
  const floor = skyFloor(air0);
  const air = floor !== 0 ? onFloor(band && air0.clouds ? { ...air0, clouds: stain(air0.clouds, band) } : air0, floor) : air0;
  const k = density(air, 0) / air.M / EARTH_MOLES;
  if (!(k > 1e-3)) return null;
  const H = scaleHeight(air);
  const ray = EARTH_RAYLEIGH.map((b) => b * k * GAS_RAYLEIGH[air.gas]) as [number, number, number];
  const hz = hazeOf(def, air), K = HAZES[hz.kind];
  const hM = K.h * H;
  return {
    rayleigh: ray, hR: H, haze: K.ext.map((e) => (e * hz.tau) / hM) as [number, number, number], hM, albedo: K.albedo, g: K.g,
    ozone: air.gas === 'air' ? OZONE : [0, 0, 0], sun: starTint(starK), kind: hz.kind,
    clouds: air.clouds ?? [], groundAlbedo: GROUND_ALBEDO, air, floor,
  };
}

const scaleHeight = (air: Air): number => {
  const a = density(air, 0), b = density(air, 5000);
  return b > 0 && a > b ? 5000 / Math.log(a / b) : 8000;
};

/** Air mass of a thin absorbing layer 25 km up (the ozone), seen at mu = cos(zenith). */
export const layerMass = (mu: number, R: number): number => 1 / Math.sqrt(Math.max(0, mu) ** 2 + (2 * 25e3) / R);

/** Air mass along a ray from height h (scale height H, planet radius R) at mu = cos(zenith): Chapman-style above the horizon, the tangent path below it. */
export function airMass(mu: number, h: number, H: number, R: number): number {
  const c0 = Math.sqrt((2 * H) / (Math.PI * (R + h)));
  if (mu >= 0) return Math.exp(-h / H) / (mu + c0);
  const ht = (R + h) * Math.sqrt(1 - mu * mu) - R;
  if (ht < 0) return Infinity; // into the ground (or, for the sun, in the planet's shadow)
  return (2 * Math.exp(-ht / H)) / c0 - Math.exp(-h / H) / (-mu + c0);
}

/** Where along the view path the sunlight is met: SAMPLES scale heights up (vertically), weighted by the air there. */
export const SUN_SAMPLES: readonly [number, number][] = (() => {
  const xs = [0.5, 1.5, 3, 5];
  const w = xs.map((x) => Math.exp(-x)), t = w.reduce((a, b) => a + b, 0);
  return xs.map((x, i) => [x, w[i] / t] as [number, number]);
})();
/** Ozone's air mass for sunlight from the sun's cos(zenith): the layer's slant, and past the horizon its grazing path (about 30 air masses). */
export const ozoneSunMass = (muSun: number, R: number): number => (muSun >= 0 ? layerMass(muSun, R) : Math.min(30, layerMass(0, R) * (1 + 60 * -muSun)));
/** Sunlight's transmission (channel c) to the air the view path scatters in, averaged over SUN_SAMPLES heights. */
function sunlit(s: SkyGas, c: number, R: number, h: number, mu: number, muSun: number): number {
  let t = 0;
  for (const [x, w] of SUN_SAMPLES) {
    const hs = h + x * s.hR * Math.max(mu, 0.05);
    const sR = airMass(muSun, hs, s.hR, R), sM = airMass(muSun, hs, s.hM, R);
    if (!Number.isFinite(sR) || !Number.isFinite(sM)) continue;
    t += w * Math.exp(-(s.rayleigh[c] * s.hR * sR + s.haze[c] * s.hM * sM));
  }
  return t * Math.exp(-s.ozone[c] * ozoneSunMass(muSun, R));
}

/**
 * Sky radiance (linear, per unit sunlight) seen from height h looking at
 * cos(zenith) `mu`, with the sun at cos(zenith) `muSun` and `cosTheta` the
 * cosine between the view and the sun. The same sum the shader does.
 */
/**
 * THE SKY'S LIGHT, KEPT TO WHAT THE AIR LETS DOWN. The clear-air sum below
 * is single scattering of unattenuated sunlight, saturating as (1 - e^-tau)
 * along every view, in sky units (DIFFUSE_GAIN times radiance per unit
 * sunlight, the decks' own units). Integrated over the sky it shed more
 * light on level ground than falls on the top of the air: under Titan's haze
 * (vertical depth 4-6) four times the sunlight with the sun high, looking
 * into the haze's forward peak; on Earth about a third more at noon and
 * three times at sunset. (Found 2026-12-13: the ground at Marline Hard on
 * Titan washed out to cream.) Now a flux budget: the sky's light on level
 * ground (skyIrradiance over DIFFUSE_GAIN: skyLightOnGround) may not exceed
 * the diffuse flux the column above really lets down (two-stream,
 * sim/clouds.ts columnField, the decks' own sums, over ground of albedo
 * GROUND_ALBEDO: clearDownFlux), in luminance, and no channel over its own by
 * more than a tenth of the whole. Where it would, the whole clear-air sky is
 * scaled (so it keeps its shape): one factor where the air is thin (it keeps
 * its colour), per channel under deep haze (the two-stream's colour). Never
 * brightened. The same light lights the scene (main.ts
 * skyLight), which before was pi times the zenith in sky units (2.7 times
 * too much even for an even sky).
 */
export const THICK_AIR = { on: true };
/** Switch the budget, the sun's reddening by clear air and the exposure from them (off: as before 2026-12-13, to compare: space.air.thick); the skies are made again. */
export function setThickAir(on: boolean): void {
  THICK_AIR.on = on;
  SKY_CACHE.clear();
  FACTORS = new WeakMap();
}

/** The clear air's slabs above and below height h, one channel (Rayleigh gas conservative, the haze with its albedo). */
function clearParts(s: SkyGas, c: number, h: number): { above: Part[]; below: Part[] } {
  const hh = Math.max(0, h);
  const r0 = s.rayleigh[c] * s.hR, m0 = s.haze[c] * s.hM;
  const ra = r0 * Math.exp(-hh / s.hR), ma = m0 * Math.exp(-hh / s.hM);
  const slab = (r: number, m: number): Part[] => [combine([{ tau: r, omega: 1, g: 0 }, { tau: m, omega: s.albedo[c], g: s.g }])];
  return { above: slab(ra, ma), below: slab(r0 - ra, m0 - ma) };
}

/** The clear air's diffuse flux down on level ground at height h (per unit sunlight on a surface facing the sun), per channel: two-stream. */
export function clearDownFlux(s: SkyGas, h: number, muSun: number): RGB {
  const out: RGB = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const p = clearParts(s, c, h);
    out[c] = s.sun[c] * columnField(p.above, p.below, muSun, s.groundAlbedo).down;
  }
  return out;
}

/** cos-weighted quadrature over the upper hemisphere: [mu, cos(azimuth from the sun), weight] (weights sum to pi). */
const HEMI: readonly [number, number, number][] = (() => {
  const out: [number, number, number][] = [];
  const NM = 10, NA = 12;
  for (let i = 0; i < NM; i++) {
    // Equal steps in mu^2 (equal shares of the cos-weighted sky).
    const mu = Math.sqrt((i + 0.5) / NM);
    for (let j = 0; j < NA; j++) out.push([mu, Math.cos(((j + 0.5) * Math.PI) / NA), Math.PI / (NM * NA)]);
  }
  return out;
})();

/** The sky's radiance sum over the sky, cos-weighted, at height h, per channel, in sky units (skyLightOnGround: in light). */
export function skyIrradiance(s: SkyGas, R: number, h: number, muSun: number, o: RadianceOpts = {}): RGB {
  const out: RGB = [0, 0, 0];
  const st = Math.sqrt(Math.max(0, 1 - muSun * muSun));
  for (const [mu, ca, w] of HEMI) {
    const L = skyRadiance(s, R, h, mu, muSun, mu * muSun + Math.sqrt(1 - mu * mu) * st * ca, o);
    for (let c = 0; c < 3; c++) out[c] += w * mu * L[c];
  }
  return out;
}

/** The sky's light on level ground at height h, per channel, per unit sunlight on a surface facing the sun (what lights the scene). */
export function skyLightOnGround(s: SkyGas, R: number, h: number, muSun: number, o: RadianceOpts = {}): RGB {
  const E = skyIrradiance(s, R, h, muSun, o);
  return [E[0] / DIFFUSE_GAIN, E[1] / DIFFUSE_GAIN, E[2] / DIFFUSE_GAIN];
}

let FACTORS = new WeakMap<SkyGas, Map<string, RGB>>();
/** The clear-air sky's scale per channel at height h with the sun at muSun (1: as the single-scattering sum has it). */
export function thickAirScale(s: SkyGas, R: number, h: number, muSun: number): RGB {
  if (!THICK_AIR.on) return [1, 1, 1];
  const hh = Math.max(0, h);
  let m = FACTORS.get(s);
  if (!m) FACTORS.set(s, (m = new Map()));
  // Height to 0.5 % (or 10 m), the sun to 0.002 in cos(zenith).
  const key = `${Math.round(Math.log(hh + 2000) / 0.005)}|${Math.round(muSun / 0.002)}`;
  const hit = m.get(key);
  if (hit) return hit;
  const raw = skyIrradiance(s, R, hh, muSun, { raw: true });
  const want = clearDownFlux(s, hh, muSun);
  // The scale from the light's luminance. Its colour: where single scattering rules (vertical depth under 1: Earth,
  // Mars) the sum's own colour is kept (Mars's butterscotch); where light is scattered many times (Titan, depth 5)
  // the two-stream's colour is taken (what the column really lets down, blue lost on the way), easing between.
  const L = (v: RGB) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  const E: RGB = [raw[0] / DIFFUSE_GAIN, raw[1] / DIFFUSE_GAIN, raw[2] / DIFFUSE_GAIN];
  if (!(L(E) > 0)) return [1, 1, 1];
  const kL = L(want) / L(E);
  const tau = s.rayleigh[1] * s.hR * Math.exp(-hh / s.hR) + s.haze[1] * s.hM * Math.exp(-hh / s.hM);
  const p = Math.max(0, Math.min(1, (tau - 1) / 2));
  // (Under deep haze no channel may pass its own budget by more than a tenth of the whole; thin air's sunsets keep their red.)
  const room = (c: number) => want[c] + (0.1 + 0.3 * (1 - p)) * L(want);
  const k = [0, 1, 2].map((c) => {
    if (!(E[c] > 0)) return 1;
    let kc = kL * Math.pow(Math.max(1e-6, want[c] / E[c] / kL), p);
    kc = Math.min(kc, room(c) / E[c]);
    return Math.min(1, kc);
  }) as RGB;
  if (m.size > 512) m.clear();
  m.set(key, k);
  return k;
}

export function skyRadiance(s: SkyGas, R: number, h: number, mu: number, muSun: number, cosTheta: number, o: RadianceOpts = {}): [number, number, number] {
  const mv = Math.max(mu, -0.999);
  const mR = airMass(mv, h, s.hR, R), mM = airMass(mv, h, s.hM, R);
  const pR = 0.75 * (1 + cosTheta * cosTheta);
  const pM = (1 - s.g * s.g) / Math.pow(1 + s.g * s.g - 2 * s.g * cosTheta, 1.5);
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const tR = s.rayleigh[c] * s.hR * (Number.isFinite(mR) ? mR : 0);
    const tM = s.haze[c] * s.hM * (Number.isFinite(mM) ? mM : 0);
    const tv = tR + tM;
    const sun = s.sun[c] * sunlit(s, c, R, h, mu, muSun) * Math.exp(-s.ozone[c] * layerMass(mu, R));
    const single = tv > 1e-9 ? ((tR * pR + tM * pM * s.albedo[c]) / tv) * (1 - Math.exp(-tv)) : 0;
    // Light scattered more than once: a soft floor in thick air while the sun is up, lasting into twilight (the blue hour).
    const col = s.rayleigh[c] * s.hR * Math.exp(-h / s.hR) + s.haze[c] * s.hM * Math.exp(-h / s.hM);
    const multi = 0.25 * s.sun[c] * s.albedo[c] * Math.sqrt(Math.max(0, muSun + 0.1) / 1.1) * (1 - Math.exp(-col)) * Math.exp(-0.15 * col);
    out[c] = (sun * single + multi * (1 - Math.exp(-tv))) * (o.below ?? 1);
  }
  if (!o.raw) {
    const k = thickAirScale(s, R, h, muSun);
    out[0] *= k[0]; out[1] *= k[1]; out[2] *= k[2];
  }
  if (s.clouds.length && !o.raw) {
    // The decks: what lies beyond them along the view is hidden (and the clear air's sunlight dimmed by the cloud toward
    // the sun); their own diffuse light shows in its place.
    const cs = o.cloud ?? cloudSky(s, R, h, muSun);
    const tc = slantDepth(s.clouds, R, h, mv, TMP);
    for (let c = 0; c < 3; c++) {
      const t = Math.exp(-tc[c]);
      out[c] = out[c] * cs.sunVeil[c] * t + cs.gain * s.sun[c] * diffuseRadiance(cs.field[c], mv) * (1 - t);
    }
  }
  // (Deep in a giant's air at night some of the sums meet 0 x infinity: no light, not NaN in the table.)
  for (let c = 0; c < 3; c++) if (!Number.isFinite(out[c])) out[c] = 0;
  return out;
}
const TMP: RGB = [0, 0, 0];

/** skyRadiance's options: `below` dims the clear air's light (the LUT's rows under the horizon, drawn over by the ground); `cloud` the decks' figures (cloudSky) if already made. */
export interface RadianceOpts { below?: number; cloud?: CloudSky; /** the clear-air sum as it is, without the thick-air scale (thickAirScale's own integral) */ raw?: boolean }

/** The decks' light round an eye: the diffuse field per channel, the direct sunlight's transmission through the cloud, the gain it is drawn at. */
export interface CloudSky { field: [Field, Field, Field]; sunVeil: RGB; gain: number }

/**
 * The column above and below height h, one channel, as slabs cut at the
 * layers' edges (clouds, Rayleigh gas by the air's own pressure, the
 * exponential haze), for the two-stream field: above top first, below
 * bottom first.
 */
export function columns(s: SkyGas, h: number, c: number): { above: Part[]; below: Part[] } {
  const hh = Math.max(0, h);
  const cuts = new Set<number>([0, hh, Infinity]);
  for (const l of s.clouds) { cuts.add(l.base); cuts.add(l.top); }
  const xs = [...cuts].sort((a, b) => a - b);
  const p0 = s.air ? pressure(s.air, 0) : 1;
  // Rayleigh column above a height: by the pressure there (column mass), else the sky's own exponential.
  const rayAbove = (x: number) => (x === Infinity ? 0 : s.air ? (s.rayleigh[c] * s.hR * pressure(s.air, x)) / p0 : s.rayleigh[c] * s.hR * Math.exp(-x / s.hR));
  const hazeAbove = (x: number) => (x === Infinity ? 0 : s.haze[c] * s.hM * Math.exp(-x / s.hM));
  const above: Part[] = [], below: Part[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const x0 = xs[i], x1 = xs[i + 1];
    const parts: Part[] = [
      { tau: Math.max(0, rayAbove(x0) - rayAbove(x1)), omega: 1, g: 0 },
      { tau: Math.max(0, hazeAbove(x0) - hazeAbove(x1)), omega: s.albedo[c], g: s.g },
    ];
    for (const l of s.clouds) {
      const L = Math.min(x1, l.top) - Math.max(x0, l.base);
      if (L > 0) parts.push({ tau: ((l.tau * l.ext[c]) / Math.max(1, l.top - l.base)) * L, omega: l.albedo[c], g: l.g });
    }
    (x0 >= hh ? above : below).push(combine(parts));
  }
  above.reverse();
  return { above, below };
}

/** The decks' figures for an eye at height h with the sun at cos(zenith) muSun (sim/clouds.ts columnField per channel). */
export function cloudSky(s: SkyGas, R: number, h: number, muSun: number, gain = DIFFUSE_GAIN): CloudSky {
  const hh = Math.max(0, h);
  const field = [0, 1, 2].map((c) => {
    const { above, below } = columns(s, hh, c);
    return columnField(above, below, muSun, s.groundAlbedo);
  }) as [Field, Field, Field];
  const t = slantDepth(s.clouds, R, hh, muSun);
  const sunVeil: RGB = [Math.exp(-t[0]), Math.exp(-t[1]), Math.exp(-t[2])];
  return { field, sunVeil, gain };
}

/**
 * What is left of light from outside the air seen from height h at
 * cos(zenith) mu (r, g, b): the Rayleigh gas, the haze and the decks along
 * the line of sight, Beer-Lambert; 0 below the horizon (the ground). Null
 * sky: an airless world (1 above the horizon). Starlight, the Sun's disc and
 * the planets are dimmed by it.
 */
export function skyTransmission(s: SkyGas | null, R: number, h: number, mu: number, out: RGB = [0, 0, 0]): RGB {
  const hh = Math.max(0, h);
  if (mu < horizonMu(R, hh)) {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  if (!s) {
    out[0] = out[1] = out[2] = 1;
    return out;
  }
  const mR = airMass(mu, hh, s.hR, R), mM = airMass(mu, hh, s.hM, R);
  const tc = slantDepth(s.clouds, R, hh, mu, out);
  for (let c = 0; c < 3; c++) {
    const t = s.rayleigh[c] * s.hR * mR + s.haze[c] * s.hM * mM + tc[c];
    out[c] = Number.isFinite(t) ? Math.exp(-t) : 0;
  }
  return out;
}

/** Rows of the stars' transmission table (render/sky.ts): cos(zenith) from the horizon up, square-spaced so they crowd above the horizon. */
export const VEIL_N = 128;
/** Row v (0..1) of the transmission table to cos(zenith), for a horizon at muH. */
export const veilMu = (v: number, muH: number): number => muH + (1 - muH) * v * v;

/** Fill the transmission table (VEIL_N rows, RGBA) for an eye at height h over a world of radius R (sky null: airless). */
export function fillVeil(s: SkyGas | null, R: number, h: number, out: Float32Array): void {
  const muH = horizonMu(R, h), t: RGB = [0, 0, 0];
  for (let i = 0; i < VEIL_N; i++) {
    // Just above the horizon at the first row (the horizon itself is the ground).
    const mu = Math.min(1, veilMu(i / (VEIL_N - 1), muH) + (i === 0 ? 1e-7 : 0));
    skyTransmission(s, R, h, mu, t);
    out[4 * i] = t[0]; out[4 * i + 1] = t[1]; out[4 * i + 2] = t[2]; out[4 * i + 3] = 1;
  }
}

/**
 * The sky's lookup table: LUT_W columns of azimuth from the sun (0..pi, ends
 * included), LUT_H rows of view elevation from -90 to 90 deg, square-root
 * spaced so they crowd about the horizon (row j at lutMu(j / (LUT_H - 1))).
 */
export const LUT_W = 64, LUT_H = 64;
/** Rows of the table made again per frame (about 0.6 ms). */
const LUT_ROWS_PER_FRAME = 16;
/** Row v (0..1) of the table to the view's cos(zenith), and back. */
export const lutMu = (v: number): number => { const x = 2 * v - 1; return Math.sin(Math.sign(x) * x * x * (Math.PI / 2)); };
export const lutRow = (mu: number): number => { const a = Math.asin(Math.max(-1, Math.min(1, mu))); return 0.5 + 0.5 * Math.sign(a) * Math.sqrt(Math.abs(a) / (Math.PI / 2)); };

/**
 * Fill the table for a sky seen from height h with the sun at cos(zenith)
 * muSun: the radiance (per unit sunlight) at each view direction, darkened
 * below the horizon's dip (the ground is drawn over it there). The same sum
 * as skyRadiance; LUT_W x LUT_H of them, about 2.5 ms in all (rows0..rows1:
 * only those rows).
 */
export function fillSkyLut(s: SkyGas, R: number, h: number, muSun: number, out: Float32Array, rows0 = 0, rows1 = LUT_H): void {
  const sinS = Math.sqrt(Math.max(0, 1 - muSun * muSun));
  const cloud = s.clouds.length ? cloudSky(s, R, h, muSun) : undefined;
  // Clear air over ground: the rows under the horizon's dip take the dip's own light (the ground is drawn over them).
  // Darkened there, the table's rows (0.8 deg apart at a 3 km dip) blended the dark up over the ground's edge: a
  // dark hard line along the horizon (seen from the gig, 2026-12-13). Decks and giants' floors keep their own rows.
  const clamp = s.floor === 0 && !s.clouds.length, muDip = horizonMu(R, h) + 1e-5;
  for (let j = rows0; j < rows1; j++) {
    const mu0 = Math.max(-0.999, Math.min(1, lutMu(j / (LUT_H - 1))));
    const mu = clamp ? Math.max(mu0, muDip) : mu0;
    const sinV = Math.sqrt(Math.max(0, 1 - mu * mu));
    const ht = (R + h) * sinV - R;
    const below = mu >= 0 || clamp ? 1 : Math.max(0.05, Math.min(1, ht / 500 + 1));
    for (let i = 0; i < LUT_W; i++) {
      const phi = (i / (LUT_W - 1)) * Math.PI;
      const c = mu * muSun + sinV * sinS * Math.cos(phi);
      const L = skyRadiance(s, R, h, mu, muSun, c, { below, cloud });
      const k = 4 * (j * LUT_W + i);
      out[k] = L[0]; out[k + 1] = L[1]; out[k + 2] = L[2]; out[k + 3] = 1;
    }
  }
}

/**
 * The sky's render object and its per-frame update. Per pixel it only reads
 * the table (fillSkyLut), made again on the CPU when the sun or her height
 * has moved enough to show.
 */
/**
 * The scene fog's extinction per channel (/m) for an eye at height h over the
 * sky's floor: the cloud deck she is in (Beer-Lambert over the distance from
 * the eye: render on everything drawn with fog on), 0 in the clear air
 * between decks. createAirSky's fog uniform is this.
 */
export function fogSigma(s: SkyGas, h: number): RGB {
  return extinctionAt(s.clouds, Math.max(0, h));
}

/**
 * The clear gas's own extinction per channel (/m) at height h over the sky's
 * floor: Rayleigh and the residual haze (the sky table's own figures). On a
 * giant it is the aerial perspective between the decks (Jupiter at 1.2 bar:
 * about 9e-6 /m in green, a visibility of some 400 km, bluer far off).
 */
export function gasSigma(s: SkyGas, h: number): RGB {
  const hh = Math.max(0, h);
  return [0, 1, 2].map((c) => s.rayleigh[c] * Math.exp(-hh / s.hR) + s.haze[c] * Math.exp(-hh / s.hM)) as RGB;
}

export function createAirSky(scene: THREE.Scene, stars: THREE.Material) {
  const uUp = uniform(new THREE.Vector3(0, 0, 1));
  const uSun = uniform(new THREE.Vector3(0, 0, 1));
  const uGain = uniform(1.2);
  const data = new Float32Array(LUT_W * LUT_H * 4);
  const lut = new THREE.DataTexture(data, LUT_W, LUT_H, THREE.RGBAFormat, THREE.FloatType);
  lut.magFilter = lut.minFilter = THREE.LinearFilter;
  lut.wrapS = lut.wrapT = THREE.ClampToEdgeWrapping;
  lut.colorSpace = THREE.NoColorSpace;
  lut.needsUpdate = true;

  // Opaque, first in the opaque list, no depth test or write: everything drawn after it covers it (a transparent one
  // would be drawn after the opaque scene and over it).
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthTest: false, depthWrite: false, transparent: false, fog: false });
  // The table's light looking along a world direction, in drawn units (the sky, and the cloud sheets: render/clouddecks.ts).
  const skyAt = (d: THREE.Node<'vec3'>): THREE.Node<'vec3'> => {
    const dir = normalize(d);
    const up = normalize(vec3(uUp)), sunDir = normalize(vec3(uSun));
    const mu = clampN(dot(dir, up), -1, 1);
    const muS = dot(sunDir, up);
    const dirH = dir.sub(up.mul(mu)), sunH = sunDir.sub(up.mul(muS));
    const cphi = clampN(dot(dirH, sunH).div(max(length(dirH).mul(length(sunH)), 1e-6)), -1, 1);
    const u = acos(cphi).div(Math.PI);
    const elev = asin(mu);
    const v = float(0.5).add(sqrt(elev.abs().div(Math.PI / 2)).mul(elev.sign()).mul(0.5)); // lutRow
    // Half-texel insets: the table's first and last samples sit on its edges.
    const uv = vec2(u.mul((LUT_W - 1) / LUT_W).add(0.5 / LUT_W), v.mul((LUT_H - 1) / LUT_H).add(0.5 / LUT_H));
    return min(texture(lut, uv).rgb.mul(uGain), vec3(20));
  };
  mat.colorNode = vec4(skyAt(positionWorld), 1);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  mesh.name = 'air-sky';
  mesh.scale.setScalar(1e13);
  mesh.frustumCulled = false;
  mesh.renderOrder = -20;
  mesh.visible = false;
  scene.add(mesh);
  const sheets = createDeckSheets(scene, skyAt);
  let dayRef = 0;

  // Fog inside a cloud deck, on everything drawn with fog on (the scene's fog node, there for good so that no shader
  // changes on entering a cloud; sigma 0 everywhere else, which leaves every colour as it was). Beer-Lambert over the
  // distance from the eye, into the deck's own light; additive glows are only dimmed.
  const uFogSigma = uniform(new THREE.Vector3(0, 0, 0));
  const uFogColour = uniform(new THREE.Vector3(0, 0, 0));
  const fogNode = Fn((builder: { material?: THREE.Material }) => {
    const T = exp(vec3(uFogSigma).mul(length(positionView)).negate());
    if (builder.material?.blending === THREE.AdditiveBlending) return vec4(output.rgb.mul(T), output.a);
    return vec4(mix(vec3(uFogColour), output.rgb, T), output.a);
  })();
  (scene as unknown as { fogNode: unknown }).fogNode = fogNode;

  const starOpacity = stars.opacity;
  let lit = { sky: null as SkyGas | null, muS: NaN, h: NaN, E: [0, 0, 0] as RGB };
  let made = { sky: null as SkyGas | null, h: NaN, muS: NaN };
  const spare = new Float32Array(data.length);
  let job: { s: SkyGas; R: number; h: number; muS: number; row: number } | null = null;
  const state = {
    enabled: true,
    /** The cloud decks' sheets (render/clouddecks.ts): enabled, lightning, last. */
    sheets,
    /** Brightness of the sky against the sunlight (CHECK in a browser against the auto exposure). */
    gain: 1.2,
    /** The light the sky sheds on level ground (skyIrradiance; per unit sunlight), for the scene's sky light. */
    skylight: [0, 0, 0] as [number, number, number],
    /**
     * The direct sunlight's share at the eye (0..1): the cloud on the way to
     * the sun, and the ground when the sun is below the horizon. main.ts
     * dims the sun's light by it. 1 out of any air.
     */
    sunVeil: 1,
    /** The direct sunlight's colour after the air (largest channel 1; sunVeil carries that channel's share). */
    sunTint: [1, 1, 1] as [number, number, number],
    /** The light at the eye against full sunlight, for the auto exposure (1 where the air has no decks: as before). */
    light: 1,
    last: {
      body: null as string | null, heightKm: 0, zenith: [0, 0, 0] as [number, number, number], stars: 1, drawn: false, lutMs: 0, muSun: 0, gain: 0,
      /** In or under a deck: the diffuse flux down and up (green, per unit sunlight), the fog's extinction (/m, green) and visibility (m). */
      cloud: null as null | { down: number; up: number; sunVeil: number; fogSigma: number; visibility: number },
    },
    /**
     * Each frame: the eye at `eye` (m, system axes, double precision), the
     * world nearest it with air, `sunDir` (unit, from the eye), `sunLevel`
     * the sunlight's strength (0 at night or in star flight), the star's temperature.
     */
    update(eye: { x: number; y: number; z: number }, body: { def: BodyDef; pos: { x: number; y: number; z: number } } | null, sunDir: THREE.Vector3, sunLevel: number, starK = 5772, band: BandColour = null, t?: number) {
      const s = body && state.enabled ? skyOf(body.def, starK, band) : null;
      const air = body ? airOf(body.def) : null;
      let drawn = false;
      if (s && air && body) {
        const dx = eye.x - body.pos.x, dy = eye.y - body.pos.y, dz = eye.z - body.pos.z;
        // A giant's sky stands on its floor (SkyGas.floor), on its oblate cloud tops (BodyDef.polar) where she is.
        const rr = Math.hypot(dx, dy, dz), R = surfaceRadius(body.def, { x: dx, y: dy, z: dz }) + s.floor, h = rr - R;
        if (h < Math.min(air.top - s.floor, 25 * Math.max(s.hR, s.hM))) {
          drawn = true;
          uUp.value.set(dx / rr, dy / rr, dz / rr);
          uSun.value.copy(sunDir).normalize();
          uGain.value = state.gain * sunLevel;
          const muS = uSun.value.dot(uUp.value as unknown as THREE.Vector3);
          const hh = Math.max(0, h);
          // The table again when the sun has moved a fifth of a degree or more near the horizon, or her height by 2 % (of a scale height near the ground).
          const t0 = performance.now();
          if (made.sky !== s) {
            // A new world: the whole table at once.
            fillSkyLut(s, R, hh, muS, data);
            lut.needsUpdate = true;
            made = { sky: s, h: hh, muS };
            job = null;
          } else if (!job && (Math.abs(muS - made.muS) > 0.0035 || Math.abs(hh - made.h) > 0.02 * Math.max(hh, s.hR))) {
            job = { s, R, h: hh, muS, row: 0 };
          }
          if (job) {
            // Made again a few rows a frame into a spare table (under warp the sun moves every frame), then swapped in.
            const r1 = Math.min(LUT_H, job.row + LUT_ROWS_PER_FRAME);
            fillSkyLut(job.s, job.R, job.h, job.muS, spare, job.row, r1);
            job.row = r1;
            if (r1 === LUT_H) {
              data.set(spare);
              lut.needsUpdate = true;
              made = { sky: job.s, h: job.h, muS: job.muS };
              job = null;
            }
          }
          state.last.lutMs = performance.now() - t0;
          const cs = s.clouds.length ? cloudSky(s, R, hh, muS) : undefined;
          const z = skyRadiance(s, R, hh, 1, muS, muS, { cloud: cs });
          const lum = 0.2126 * z[0] + 0.7152 * z[1] + 0.0722 * z[2];
          // The sun's disc behind the ground (its own width, about half a degree).
          const shade = Math.max(0, Math.min(1, (muS - horizonMu(R, hh)) / 0.009 + 0.5));
          let cloud: typeof state.last.cloud = null;
          if (cs) {
            // Under or in a deck: the sky's light on everything is the diffuse field's mean ((down + up) / 2 on a
            // surface of any facing), the sunlight what the cloud lets through directly; the fog the deck's own.
            state.skylight = [0, 1, 2].map((c) => (s.sun[c] * (cs.field[c].down + cs.field[c].up)) / 2) as [number, number, number];
            const veil = 0.2126 * cs.sunVeil[0] + 0.7152 * cs.sunVeil[1] + 0.0722 * cs.sunVeil[2];
            state.sunVeil = veil * shade;
            state.sunTint = [1, 1, 1];
            const f = cs.field[1];
            state.light = Math.min(1, state.sunVeil * Math.max(0, muS) + (f.down + f.up) / 2);
            // (On a giant, with the clear gas's own: far structure fades into the air between the decks as the decks do.
            // Elsewhere the ground's own haze does that: render/groundcover.ts.)
            const sc = fogSigma(s, hh), sgas = air.bottomless ? gasSigma(s, hh) : [0, 0, 0];
            const sg = [sc[0] + sgas[0], sc[1] + sgas[1], sc[2] + sgas[2]];
            uFogSigma.value.set(sg[0], sg[1], sg[2]);
            // The fog's colour: the deck's light looking level (the same sum as the sky's), in drawn units.
            const L = skyRadiance(s, R, hh, 0, muS, 0, { cloud: cs });
            uFogColour.value.set(L[0] * uGain.value, L[1] * uGain.value, L[2] * uGain.value);
            cloud = { down: f.down, up: f.up, sunVeil: state.sunVeil, fogSigma: sg[1], visibility: sg[1] > 0 ? 3.912 / sg[1] : Infinity };
          } else {
            // Clear air: the sky's light on level ground (its radiance over the whole sky, cos-weighted; was pi times the
            // zenith, which with the sun high in a forward-scattering haze is its brightest patch), and the sunlight
            // what the air's slant column toward the sun leaves (Titan's: a few % red, nothing blue; Earth's at noon about 0.8).
            // (Made again when the sun or her height has moved enough to matter: it is a sum over the sky, ~0.2 ms.)
            if (lit.sky !== s || Math.abs(muS - lit.muS) > 0.002 || Math.abs(hh - lit.h) > 0.005 * (hh + 2000)) {
              lit = { sky: s, muS, h: hh, E: skyLightOnGround(s, R, hh, muS) };
            }
            const E = THICK_AIR.on ? lit.E : z.map((x) => Math.PI * x);
            state.skylight = [E[0], E[1], E[2]];
            const T = THICK_AIR.on ? skyTransmission(s, R, hh, Math.max(0, muS)) : [1, 1, 1];
            const tm = Math.max(T[0], T[1], T[2]);
            state.sunTint = tm > 0 ? [T[0] / tm, T[1] / tm, T[2] / tm] : [1, 1, 1];
            state.sunVeil = shade * tm;
            // The light at the eye against full sunlight, for the exposure: by day the sun left (level ground) and the
            // sky's light, over what the bare sun would give; at night as before (1: the exposure is left alone).
            const lumT = 0.2126 * T[0] + 0.7152 * T[1] + 0.0722 * T[2], lumE = 0.2126 * E[0] + 0.7152 * E[1] + 0.0722 * E[2];
            const day = Math.min(1, lumT + lumE / Math.max(muS, 0.1));
            state.light = THICK_AIR.on ? shade * day + (1 - shade) : 1;
            uFogSigma.value.set(0, 0, 0);
          }
          const starsLeft = Math.max(0, Math.min(1, 1 - lum * sunLevel * 40));
          stars.opacity = starOpacity * starsLeft;
          state.last = { body: body.def.id, heightKm: h / 1e3, zenith: z, stars: starsLeft, drawn, lutMs: state.last.lutMs, muSun: muS, gain: uGain.value, cloud };
          // The decks round her as sheets with depth (a sim Body and the time given: main.ts).
          if (sunLevel > 0) dayRef = state.gain * sunLevel;
          if (t !== undefined && 'parent' in body && s.clouds.length) sheets.update(s, R, hh, body as unknown as Body, t, { x: dx, y: dy, z: dz }, 0.5 * dayRef, uSun.value);
          else sheets.off();
        }
      }
      if (!drawn) {
        sheets.off();
        stars.opacity = starOpacity;
        state.skylight = [0, 0, 0];
        state.sunVeil = 1;
        state.sunTint = [1, 1, 1];
        state.light = 1;
        uFogSigma.value.set(0, 0, 0);
        state.last = { body: body?.def.id ?? null, heightKm: 0, zenith: [0, 0, 0], stars: 1, drawn, lutMs: state.last.lutMs, muSun: 0, gain: 0, cloud: null };
      }
      mesh.visible = drawn;
    },
  };
  return state;
}

/** A world's limb glow seen from space (render/fx.ts dressAtmosphere; airsky.ts limbOf). */
export interface Limb {
  /** The gas's (Rayleigh) part of the glow's colour, linear RGB (gas + particles: brightest channel 1). */
  colour: [number, number, number];
  /** The particles' part (haze, dust, cloud tops), drawn with their phase function (Henyey-Greenstein, g). */
  haze: [number, number, number];
  g: number;
  /** The glow's shell over the radius, a fraction of the radius. */
  h: number;
  /** Its strength in full sunlight at 1 AU (the shader scales it by the sunlight where it is). */
  k: number;
}

/** Tangent heights the limb is sampled at, and samples along each tangent path. */
const LIMB_HEIGHTS = 96, LIMB_PATH = 32;

/**
 * The limb glow of a world's air seen from space (render/fx.ts
 * dressAtmosphere), from its air record alone so every world with air gets
 * one. Rays grazing the limb at each height over the drawn radius are
 * followed through the gas (Rayleigh, by the air table's density), the haze
 * (skyOf's) and the cloud decks (each with a tail above its top thinning as
 * the gas does: particles stay mixed in the air), giving each ray's optical
 * depth and single-scattering albedo per channel. Below the height where the
 * grazing ray turns opaque (green optical depth 1) the limb is the disc's own
 * edge (the globe's map carries it); above it, the glow: each ray scatters
 * w (1 - exp(-tau)). Its colour is that summed over the glow's heights, split
 * into the gas's share and the particles' (the shader gives the particles
 * their forward-throwing phase function, so a hazy limb, a giant's or
 * Titan's, is faint lit from the front and bright lit from behind); its
 * height fifteen local scale heights over the opaque level; its strength the
 * brightest ray's scattering there. Earth: Rayleigh blue; Mars: dust
 * butterscotch; the giants: a faint pale haze limb (their gas is all under
 * the haze). Null: no air worth drawing.
 */
export function limbOf(def: BodyDef): Limb | null {
  const s = skyOf(def);
  if (!s || !s.air) return null;
  const air = s.air, R = def.radius;
  const rho0 = density(air, 0);
  if (!(rho0 > 0)) return null;
  // Heights here are over the sky's floor (a giant's is below its 1 bar level); the globe is drawn at -floor.
  const h0 = -s.floor, top = air.top;
  if (!(top > h0)) return null;
  const decks = s.clouds.map((c) => {
    const w = Math.max(1, c.top - c.base);
    return { c, beta: [0, 1, 2].map((i) => (c.tau * c.ext[i]) / w), rhoTop: density(air, c.top) };
  });
  // Extinction (per m) by gas and by particles at height h, and the particles' scattering and g-weighted scattering.
  const at = (h: number, out: number[]) => {
    const r = density(air, h) / rho0;
    const hz = Math.exp(-Math.max(0, h) / s.hM);
    out.fill(0);
    let gSum = 0;
    for (let i = 0; i < 3; i++) {
      const gas = s.rayleigh[i] * r, haze = s.haze[i] * hz;
      out[i] = gas; // gas extinction (= scattering)
      out[3 + i] = haze; // particle extinction
      out[6 + i] = haze * s.albedo[i]; // particle scattering
      if (i === 1) gSum += haze * s.albedo[i] * s.g;
    }
    for (const d of decks) {
      const k = h < d.c.base ? 0 : h <= d.c.top ? 1 : (d.rhoTop > 0 ? density(air, h) / d.rhoTop : 0);
      if (!(k > 0)) continue;
      for (let i = 0; i < 3; i++) {
        out[3 + i] += d.beta[i] * k;
        out[6 + i] += d.beta[i] * k * d.c.albedo[i];
      }
      gSum += d.beta[1] * k * d.c.albedo[1] * d.c.g;
    }
    out[9] = gSum;
  };
  // Each tangent height: optical depth and scattering along the grazing ray (both halves), per channel.
  const e = new Array(10).fill(0);
  const ray = (ht: number) => {
    const tau = [0, 0, 0], gas = [0, 0, 0], part = [0, 0, 0];
    let gw = 0;
    const r0 = R + ht, S = Math.sqrt(Math.max(0, (R + top) ** 2 - r0 * r0));
    let prev = 0;
    for (let j = 1; j <= LIMB_PATH; j++) {
      const u = (j - 0.5) / LIMB_PATH, sMid = S * u * u, sEnd = S * (j / LIMB_PATH) ** 2;
      const ds = 2 * (sEnd - prev); // both halves of the path
      prev = sEnd;
      at(Math.sqrt(r0 * r0 + sMid * sMid) - R, e);
      for (let i = 0; i < 3; i++) {
        tau[i] += (e[i] + e[3 + i]) * ds;
        gas[i] += e[i] * ds;
        part[i] += e[6 + i] * ds;
      }
      gw += e[9] * ds;
    }
    return { tau, gas, part, g: part[1] > 0 ? gw / part[1] : 0 };
  };
  // Tangent heights from the drawn radius up, spaced geometrically (metres near the bottom, kilometres higher).
  const span = top - h0, first = Math.min(10, span / LIMB_HEIGHTS);
  const hs = Array.from({ length: LIMB_HEIGHTS + 1 }, (_, j) => h0 + first * Math.pow(span / first, j / LIMB_HEIGHTS) - first);
  const rays = hs.map(ray);
  // The opaque level: the highest ray still opaque in green (the drawn radius if none is).
  let o = 0;
  for (let j = 0; j < rays.length; j++) if (rays[j].tau[1] >= 1) o = j;
  const gas = [0, 0, 0], part = [0, 0, 0];
  let gNum = 0, gDen = 0, peak = 0;
  for (let j = o; j < rays.length - 1; j++) {
    const r = rays[j], dh = hs[j + 1] - hs[j];
    for (let i = 0; i < 3; i++) {
      const t = r.tau[i];
      if (!(t > 0)) continue;
      const I = 1 - Math.exp(-t); // the ray's scattered share, split between gas and particles by their scattering
      const sg = (r.gas[i] / t) * I, sp = (r.part[i] / t) * I;
      gas[i] += sg * dh;
      part[i] += sp * dh;
      if (j === o) peak = Math.max(peak, sg + sp);
      if (i === 1) { gNum += sp * dh * r.g; gDen += sp * dh; }
    }
  }
  const most = Math.max(gas[0] + part[0], gas[1] + part[1], gas[2] + part[2]);
  if (!(most > 0) || !(peak > 0)) return null;
  // The shell: fifteen scale heights over the opaque level (the local scale height there).
  const ho = hs[o], dz = 2000;
  const ra = density(air, ho), rb = density(air, ho + dz);
  const H = ra > rb && rb > 0 ? dz / Math.log(ra / rb) : s.hR;
  const h = Math.min(0.15, Math.max(0.003, (ho - h0 + 15 * H) / R));
  return {
    colour: gas.map((x) => x / most) as [number, number, number],
    haze: part.map((x) => x / most) as [number, number, number],
    g: gDen > 0 ? Math.min(0.9, Math.max(0, gNum / gDen)) : 0,
    h,
    k: LIMB_GAIN * Math.min(1, peak),
  };
}

/** The glow's strength per unit of the brightest grazing ray's scattered share (Earth's clear blue limb: about 1.2). */
const LIMB_GAIN = 1.3;
