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
// Cost: one sphere round the camera, drawn first with no depth test, a
// dozen exp per pixel; hidden (nothing drawn) when the eye is out of the air
// or the sky is switched off. The stars are dimmed by the zenith's
// brightness (render/sky.ts material opacity).
//
// Winds, clouds and multiple scattering proper are not modelled. CHECK in a
// browser: the overall gain against the auto exposure (airSky.gain).
import * as THREE from 'three/webgpu';
import { clamp as clampN, dot, exp, float, max, min, mix, normalize, positionWorld, pow, select, uniform, vec3, vec4 } from 'three/tsl';
import { airOf, density, type Air } from '../sim/aero';
import type { BodyDef } from '../sim/sol';

/** A world's sky: Rayleigh and haze scattering coefficients at the ground, /m (r, g, b), their scale heights, the haze's albedo and forward lobe. */
export interface SkyGas {
  rayleigh: [number, number, number];
  hR: number;
  haze: [number, number, number];
  hM: number;
  albedo: [number, number, number];
  g: number;
}

/** Earth's Rayleigh coefficients at sea level, /m (680, 550, 440 nm). */
const EARTH_RAYLEIGH: [number, number, number] = [5.8e-6, 13.5e-6, 33.1e-6];

/** Known skies. Mars: dust, vertical optical depth about 0.5, absorbing blue. Titan: haze, depth about 4, orange. Venus: cloud deck, depth about 30, yellow-white. */
export const SKIES: Record<string, SkyGas> = {
  earth: { rayleigh: EARTH_RAYLEIGH, hR: 8000, haze: [2.1e-5, 2.1e-5, 2.1e-5], hM: 1200, albedo: [0.9, 0.9, 0.9], g: 0.76 },
  mars: { rayleigh: [1.3e-7, 3e-7, 7.4e-7], hR: 11100, haze: [4.0e-5, 4.4e-5, 5.0e-5], hM: 11100, albedo: [0.95, 0.72, 0.48], g: 0.65 },
  titan: { rayleigh: [2.6e-5, 6e-5, 1.5e-4], hR: 20000, haze: [6e-5, 9e-5, 1.5e-4], hM: 45000, albedo: [0.95, 0.72, 0.4], g: 0.7 },
  venus: { rayleigh: [2.7e-4, 6.3e-4, 1.5e-3], hR: 15900, haze: [1.4e-3, 1.45e-3, 1.55e-3], hM: 20000, albedo: [0.99, 0.96, 0.82], g: 0.8 },
};

/** The sky of a world with air: a known one, or Rayleigh scaled from Earth's by the ground's density, with a thin grey haze. Null for none (or air too thin to see). */
export function skyOf(def: BodyDef): SkyGas | null {
  if (SKIES[def.id]) return SKIES[def.id];
  const air = airOf(def);
  if (!air) return null;
  const k = density(air, 0) / 1.225;
  if (!(k > 1e-3)) return null;
  const H = scaleHeight(air);
  return { rayleigh: EARTH_RAYLEIGH.map((b) => b * k) as [number, number, number], hR: H, haze: [5e-6 * k, 5e-6 * k, 5e-6 * k], hM: H / 4, albedo: [0.9, 0.88, 0.85], g: 0.7 };
}

const scaleHeight = (air: Air): number => {
  const a = density(air, 0), b = density(air, 5000);
  return b > 0 && a > b ? 5000 / Math.log(a / b) : 8000;
};

/** Air mass along a ray from height h (scale height H, planet radius R) at mu = cos(zenith): Chapman-style above the horizon, the tangent path below it. */
export function airMass(mu: number, h: number, H: number, R: number): number {
  const c0 = Math.sqrt((2 * H) / (Math.PI * (R + h)));
  if (mu >= 0) return Math.exp(-h / H) / (mu + c0);
  const ht = (R + h) * Math.sqrt(1 - mu * mu) - R;
  if (ht < 0) return Infinity; // into the ground (or, for the sun, in the planet's shadow)
  return (2 * Math.exp(-ht / H)) / c0 - Math.exp(-h / H) / (-mu + c0);
}

/**
 * Sky radiance (linear, per unit sunlight) seen from height h looking at
 * cos(zenith) `mu`, with the sun at cos(zenith) `muSun` and `cosTheta` the
 * cosine between the view and the sun. The same sum the shader does.
 */
export function skyRadiance(s: SkyGas, R: number, h: number, mu: number, muSun: number, cosTheta: number): [number, number, number] {
  const mv = Math.max(mu, -0.999);
  const mR = airMass(mv, h, s.hR, R), mM = airMass(mv, h, s.hM, R);
  const sR = airMass(muSun, h, s.hR, R), sM = airMass(muSun, h, s.hM, R);
  const pR = 0.75 * (1 + cosTheta * cosTheta);
  const pM = (1 - s.g * s.g) / Math.pow(1 + s.g * s.g - 2 * s.g * cosTheta, 1.5);
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const tR = s.rayleigh[c] * s.hR * (Number.isFinite(mR) ? mR : 0);
    const tM = s.haze[c] * s.hM * (Number.isFinite(mM) ? mM : 0);
    const tv = tR + tM;
    const ts = Number.isFinite(sR) && Number.isFinite(sM) ? s.rayleigh[c] * s.hR * sR + s.haze[c] * s.hM * sM : Infinity;
    const sun = Math.exp(-ts);
    const single = tv > 1e-9 ? ((tR * pR + tM * pM * s.albedo[c]) / tv) * (1 - Math.exp(-tv)) : 0;
    // Light scattered more than once: a soft floor in thick air while the sun is up.
    const col = s.rayleigh[c] * s.hR * Math.exp(-h / s.hR) + s.haze[c] * s.hM * Math.exp(-h / s.hM);
    const multi = 0.25 * s.albedo[c] * Math.sqrt(Math.max(0, muSun)) * (1 - Math.exp(-col)) * Math.exp(-0.15 * col);
    out[c] = sun * single + multi * (1 - Math.exp(-tv));
  }
  return out;
}

/** The sky's render object and its per-frame update. */
export function createAirSky(scene: THREE.Scene, stars: THREE.Material) {
  const uUp = uniform(new THREE.Vector3(0, 0, 1));
  const uSun = uniform(new THREE.Vector3(0, 0, 1));
  const uH = uniform(0), uR = uniform(6.371e6), uGain = uniform(2.5);
  const uRay = uniform(new THREE.Vector3()), uHaze = uniform(new THREE.Vector3()), uAlb = uniform(new THREE.Vector3());
  const uHR = uniform(8000), uHM = uniform(1200), uG = uniform(0.76);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type N = any;
  const mass = (mu: N, H: N): N => {
    const c0 = pow(float(2).mul(H).div(float(Math.PI).mul(uR.add(uH))), 0.5);
    const above = exp(uH.negate().div(H)).div(max(mu, 0).add(c0));
    const ht = uR.add(uH).mul(pow(max(float(1).sub(mu.mul(mu)), 0), 0.5)).sub(uR);
    const below = float(2).mul(exp(max(ht, 0).negate().div(H))).div(c0).sub(exp(uH.negate().div(H)).div(mu.negate().add(c0)));
    return select(mu.greaterThanEqual(0), above, below);
  };
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending, fog: false });
  const dir = normalize(positionWorld);
  const up = normalize(vec3(uUp)), sunDir = normalize(vec3(uSun));
  const mu = clampN(dot(dir, up), -0.999, 1);
  const muS = dot(sunDir, up);
  const c = dot(dir, sunDir);
  const mR = mass(mu, uHR), mM = mass(mu, uHM);
  const sR = mass(muS, uHR), sM = mass(muS, uHM);
  // The sun below the horizon by more than the air's depth: in the planet's shadow.
  const htSun = uR.add(uH).mul(pow(max(float(1).sub(muS.mul(muS)), 0), 0.5)).sub(uR);
  const lit = select(muS.greaterThanEqual(0), float(1), smoothShadow(htSun));
  const ray = vec3(uRay), haze = vec3(uHaze), alb = vec3(uAlb);
  const tR = ray.mul(uHR).mul(mR), tM = haze.mul(uHM).mul(mM);
  const tv = tR.add(tM);
  const ts = ray.mul(uHR).mul(sR).add(haze.mul(uHM).mul(sM));
  const pR = float(0.75).mul(c.mul(c).add(1));
  const g2 = uG.mul(uG);
  const pM = float(1).sub(g2).div(pow(float(1).add(g2).sub(uG.mul(2).mul(c)), 1.5));
  const single = tR.mul(pR).add(tM.mul(pM).mul(alb)).div(max(tv, 1e-9)).mul(float(1).sub(exp(tv.negate())));
  const col = ray.mul(uHR).mul(exp(uH.negate().div(uHR))).add(haze.mul(uHM).mul(exp(uH.negate().div(uHM))));
  const multi = alb.mul(0.25).mul(pow(max(muS, 0), 0.5)).mul(float(1).sub(exp(col.negate()))).mul(exp(col.mul(-0.15)));
  const L = exp(ts.negate()).mul(single).mul(lit).add(multi.mul(float(1).sub(exp(tv.negate()))));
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
    gain: 2.5,
    last: { body: null as string | null, heightKm: 0, zenith: [0, 0, 0] as [number, number, number], stars: 1, drawn: false },
    /**
     * Each frame: the eye at `eye` (m, system axes, double precision), the
     * world nearest it with air, `sunDir` (unit, from the eye), `sunLevel`
     * the sunlight's strength (0 at night or in star flight).
     */
    update(eye: { x: number; y: number; z: number }, body: { def: BodyDef; pos: { x: number; y: number; z: number } } | null, sunDir: THREE.Vector3, sunLevel: number) {
      const s = body && state.enabled ? skyOf(body.def) : null;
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
