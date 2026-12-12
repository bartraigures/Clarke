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
// Winds, clouds and multiple scattering proper are not modelled. CHECK in a
// browser: the overall gain against the auto exposure (airSky.gain).
import * as THREE from 'three/webgpu';
import { clamp as clampN, dot, exp, float, max, min, mix, normalize, positionWorld, pow, select, uniform, vec3, vec4 } from 'three/tsl';
import { airOf, density, pressure, type Air, type Gas } from '../sim/aero';
import { worldOf } from '../sim/worldground';
import { temperatureColour } from '../sim/stars';
import type { BodyDef } from '../sim/sol';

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
}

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
  organic: { tau: 4, h: 2.2, ext: [0.67, 1, 1.67], albedo: [0.95, 0.72, 0.4], g: 0.7 },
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
export function skyOf(def: BodyDef, starK = 5772): SkyGas | null {
  const hit = SKY_CACHE.get(def.id);
  if (hit && hit.def === def && hit.k === starK) return hit.sky;
  const sky = makeSky(def, starK);
  SKY_CACHE.set(def.id, { def, k: starK, sky });
  return sky;
}
function makeSky(def: BodyDef, starK: number): SkyGas | null {
  const air = airOf(def);
  if (!air) return null;
  const k = density(air, 0) / air.M / EARTH_MOLES;
  if (!(k > 1e-3)) return null;
  const H = scaleHeight(air);
  const ray = EARTH_RAYLEIGH.map((b) => b * k * GAS_RAYLEIGH[air.gas]) as [number, number, number];
  const hz = hazeOf(def, air), K = HAZES[hz.kind];
  const hM = K.h * H;
  return {
    rayleigh: ray, hR: H, haze: K.ext.map((e) => (e * hz.tau) / hM) as [number, number, number], hM, albedo: K.albedo, g: K.g,
    ozone: air.gas === 'air' ? OZONE : [0, 0, 0], sun: starTint(starK), kind: hz.kind,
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
export function skyRadiance(s: SkyGas, R: number, h: number, mu: number, muSun: number, cosTheta: number): [number, number, number] {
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
    out[c] = sun * single + multi * (1 - Math.exp(-tv));
  }
  return out;
}

/** The sky's render object and its per-frame update. */
export function createAirSky(scene: THREE.Scene, stars: THREE.Material) {
  const uUp = uniform(new THREE.Vector3(0, 0, 1));
  const uSun = uniform(new THREE.Vector3(0, 0, 1));
  const uH = uniform(0), uR = uniform(6.371e6), uGain = uniform(1.2);
  const uRay = uniform(new THREE.Vector3()), uHaze = uniform(new THREE.Vector3()), uAlb = uniform(new THREE.Vector3());
  const uHR = uniform(8000), uHM = uniform(1200), uG = uniform(0.76);
  const uOzone = uniform(new THREE.Vector3()), uTint = uniform(new THREE.Vector3(1, 1, 1));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type N = any;
  const mass = (mu: N, H: N, h: N = uH): N => {
    const c0 = pow(float(2).mul(H).div(float(Math.PI).mul(uR.add(h))), 0.5);
    const above = exp(h.negate().div(H)).div(max(mu, 0).add(c0));
    const ht = uR.add(h).mul(pow(max(float(1).sub(mu.mul(mu)), 0), 0.5)).sub(uR);
    const below = float(2).mul(exp(max(ht, 0).negate().div(H))).div(c0).sub(exp(h.negate().div(H)).div(mu.negate().add(c0)));
    return select(mu.greaterThanEqual(0), above, below);
  };
  // Opaque, first in the opaque list, no depth test or write: everything drawn after it covers it (a transparent one
  // would be drawn after the opaque scene and over it).
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthTest: false, depthWrite: false, transparent: false, fog: false });
  const dir = normalize(positionWorld);
  const up = normalize(vec3(uUp)), sunDir = normalize(vec3(uSun));
  const mu = clampN(dot(dir, up), -0.999, 1);
  const muS = dot(sunDir, up);
  const c = dot(dir, sunDir);
  const mR = mass(mu, uHR), mM = mass(mu, uHM);
  const ray = vec3(uRay), haze = vec3(uHaze), alb = vec3(uAlb);
  const tR = ray.mul(uHR).mul(mR), tM = haze.mul(uHM).mul(mM);
  const tv = tR.add(tM);
  // Sunlight met along the view path at a few heights (render as sunlit in the CPU sum), each in or out of the planet's shadow.
  let sunT: N = vec3(0);
  for (const [x, w] of SUN_SAMPLES) {
    const hs = uH.add(uHR.mul(x).mul(max(mu, 0.05)));
    const sR = mass(muS, uHR, hs), sM = mass(muS, uHM, hs);
    const ht = uR.add(hs).mul(pow(max(float(1).sub(muS.mul(muS)), 0), 0.5)).sub(uR);
    const lit = select(muS.greaterThanEqual(0), float(1), smoothShadow(ht));
    sunT = sunT.add(exp(ray.mul(uHR).mul(sR).add(haze.mul(uHM).mul(sM)).negate()).mul(lit).mul(w));
  }
  const pR = float(0.75).mul(c.mul(c).add(1));
  const g2 = uG.mul(uG);
  const pM = float(1).sub(g2).div(pow(float(1).add(g2).sub(uG.mul(2).mul(c)), 1.5));
  const single = tR.mul(pR).add(tM.mul(pM).mul(alb)).div(max(tv, 1e-9)).mul(float(1).sub(exp(tv.negate())));
  const col = ray.mul(uHR).mul(exp(uH.negate().div(uHR))).add(haze.mul(uHM).mul(exp(uH.negate().div(uHM))));
  const multi = alb.mul(0.25).mul(pow(max(muS.add(0.1), 0).div(1.1), 0.5)).mul(float(1).sub(exp(col.negate()))).mul(exp(col.mul(-0.15)));
  const lm = (m: N): N => float(1).div(pow(max(m, 0).mul(max(m, 0)).add(float(5e4).div(uR)), 0.5));
  const ozoneSun = select(muS.greaterThanEqual(0), lm(muS), min(float(30), lm(float(0)).mul(float(1).sub(muS.mul(60)))));
  const ozone = exp(vec3(uOzone).mul(ozoneSun.add(lm(mu))).negate());
  const tint = vec3(uTint);
  // Below the horizon's dip the eye looks at the ground (drawn over this): kept dark, never a white floor.
  const htView = uR.add(uH).mul(pow(max(float(1).sub(mu.mul(mu)), 0), 0.5)).sub(uR);
  const sky = select(mu.greaterThanEqual(0), float(1), clampN(htView.div(500).add(1), 0.05, 1));
  const L = sunT.mul(ozone).mul(tint).mul(single).add(multi.mul(tint).mul(float(1).sub(exp(tv.negate())))).mul(sky);
  mat.colorNode = vec4(min(L.mul(uGain), vec3(20)), 1);
  function smoothShadow(ht: N): N {
    return mix(float(0), float(1), clampN(ht.div(2000), 0, 1));
  }
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  mesh.name = 'air-sky';
  mesh.scale.setScalar(1e13);
  mesh.frustumCulled = false;
  mesh.renderOrder = -20;
  mesh.visible = false;
  scene.add(mesh);

  const starOpacity = stars.opacity;
  const state = {
    enabled: true,
    /** Brightness of the sky against the sunlight (CHECK in a browser against the auto exposure). */
    gain: 1.2,
    last: { body: null as string | null, heightKm: 0, zenith: [0, 0, 0] as [number, number, number], stars: 1, drawn: false },
    /**
     * Each frame: the eye at `eye` (m, system axes, double precision), the
     * world nearest it with air, `sunDir` (unit, from the eye), `sunLevel`
     * the sunlight's strength (0 at night or in star flight).
     */
    update(eye: { x: number; y: number; z: number }, body: { def: BodyDef; pos: { x: number; y: number; z: number } } | null, sunDir: THREE.Vector3, sunLevel: number, starK = 5772) {
      const s = body && state.enabled ? skyOf(body.def, starK) : null;
      const air = body ? airOf(body.def) : null;
      let drawn = false;
      if (s && air && body) {
        const dx = eye.x - body.pos.x, dy = eye.y - body.pos.y, dz = eye.z - body.pos.z;
        const rr = Math.hypot(dx, dy, dz), R = body.def.radius, h = rr - R;
        // Visible while the air above her still scatters (two scale heights' worth of the thickest part).
        if (h < Math.min(air.top, 25 * Math.max(s.hR, s.hM))) {
          drawn = true;
          uUp.value.set(dx / rr, dy / rr, dz / rr);
          uSun.value.copy(sunDir).normalize();
          uH.value = Math.max(0, h);
          uR.value = R;
          uRay.value.set(...s.rayleigh); uHaze.value.set(...s.haze); uAlb.value.set(...s.albedo);
          uHR.value = s.hR; uHM.value = s.hM; uG.value = s.g;
          uOzone.value.set(...s.ozone); uTint.value.set(...s.sun);
          uGain.value = state.gain * sunLevel;
          const muS = uSun.value.dot(uUp.value as unknown as THREE.Vector3);
          const z = skyRadiance(s, R, Math.max(0, h), 1, muS, muS);
          const lum = 0.2126 * z[0] + 0.7152 * z[1] + 0.0722 * z[2];
          // Stars gone by day (a zenith as bright as Earth's at noon is far past them), back at dusk.
          const starsLeft = Math.max(0, Math.min(1, 1 - lum * sunLevel * 40));
          stars.opacity = starOpacity * starsLeft;
          state.last = { body: body.def.id, heightKm: h / 1e3, zenith: z, stars: starsLeft, drawn };
        }
      }
      if (!drawn) {
        stars.opacity = starOpacity;
        state.last = { body: body?.def.id ?? null, heightKm: 0, zenith: [0, 0, 0], stars: 1, drawn };
      }
      mesh.visible = drawn;
    },
  };
  return state;
}
