// Planetary rings seen from afar (stage R1 of docs/rings.md): a lit,
// shadowed ring disc drawn from a real radial profile, and the rings' shadow
// on the planet. The maths is src/sim/rings.ts's, written again in TSL; the
// tests there check it. Everything is analytic: no shadow maps.
//
// The disc: one annulus in the planet's equatorial plane (a child of the
// planet's tilted group, so its local z is the pole and local xy the ring
// plane). Per fragment: radius -> optical depth, particle albedo and colour,
// dust share from a 1-D profile texture; brightness by the many-particle
// layer photometry (lit face, light diffusing through to the unlit face,
// phase angle with back-scattering particles and forward-scattering dust);
// the planet's shadow by a ray test against the oblate spheroid; Saturnshine.
// It is drawn with premultiplied alpha: what lies behind shows through by
// exp(-tau/mu), and the ring adds its own light.
//
// Cost: one draw call, about 60 ALU operations and three texture reads per
// fragment on the disc; on the planet two extra texture reads and about 30
// operations per fragment. No per-frame CPU work (the uniforms follow the
// Sun light's own position and intensity).
import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, dot, exp, float, Fn, length, materialColor, max, min, mix, modelPosition, modelWorldMatrix, normalize,
  positionLocal, positionWorld, pow, select, smoothstep, sqrt, step, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import type { BodyDef } from '../sim/sol';
import { PHASE_G, ringChannels, ringsFromFile, type RingFile, type Rings } from '../sim/rings';

/** Ring profiles on disk, per planet (tools/rings/build.mjs). */
const RING_FILES: Record<string, string> = { saturn: 'rings_saturn.json' };
/** Geometric albedo of the planet, for the light it throws on its rings. */
const PLANET_ALBEDO: Record<string, number> = { saturn: 0.47 };
const SUN_RADIUS = 6.957e8;

/** Fetch every ring profile the game has. A missing or unreadable file leaves that planet without rings drawn. */
export async function loadRings(base: string): Promise<Map<string, Rings>> {
  const out = new Map<string, Rings>();
  await Promise.all(Object.entries(RING_FILES).map(async ([id, file]) => {
    try {
      const res = await fetch(`${base}data/${file}`);
      if (res.ok) out.set(id, ringsFromFile((await res.json()) as RingFile));
    } catch { /* drawn without rings */ }
  }));
  return out;
}

/**
 * The profile as a texture, one texel per sample, two rows: row 0 (tau, dust
 * share, 0, 1), row 1 (albedo x tint, per channel). Half floats, so linear
 * filtering works everywhere (WebGPU and the WebGL2 fallback).
 */
export function ringTexture(R: Rings): THREE.DataTexture {
  const n = R.tau.length, { colour, dust } = ringChannels(R);
  const data = new Uint16Array(n * 2 * 4);
  const h = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < n; i++) {
    data.set([h(R.tau[i]), h(dust[i]), 0, h(1)], 4 * i);
    data.set([h(colour[3 * i]), h(colour[3 * i + 1]), h(colour[3 * i + 2]), h(1)], 4 * (n + i));
  }
  const tex = new THREE.DataTexture(data, n, 2, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

type F = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;

/** Sampling the profile at radius r (m): optical depth (0 outside it), dust share, and albedo per channel. */
function profileSampler(R: Rings, tex: THREE.DataTexture) {
  const n = R.tau.length;
  return (r: F) => {
    const x = r.sub(R.inner).div(R.step);
    const inside = step(0, x).mul(step(x, n - 1));
    const u = x.add(0.5).div(n);
    const a = texture(tex, vec2(u, 0.25)).toVar(); // read once, whatever branches use it
    return { tau: a.x.mul(inside).toVar(), dust: a.y, albedo: texture(tex, vec2(u, 0.75)).xyz.toVar() };
  };
}

const hg = (g: number, cosScatter: F) => float(1 - g * g).div(pow(float(1 + g * g).sub(cosScatter.mul(2 * g)), 1.5));
const hFn = (mu: F, w: F) => mu.mul(2).add(1).div(mu.mul(2).mul(sqrt(max(float(1).sub(w), 0))).add(1));

/**
 * The ring disc for a ringed body: add it to the body's tilted group. `fade`
 * (0..1) scales its opacity and light: render/ringfield.ts's haze takes over
 * from it near the ring plane.
 */
export function buildRingDisc(def: BodyDef, R: Rings, sun: THREE.PointLight, fade?: THREE.Node<'float'>): THREE.Mesh {
  const tex = ringTexture(R);
  const sample = profileSampler(R, tex);
  const eq = def.radius, pol = def.polar ?? def.radius;
  const sunPos = uniform(sun.position); // the light's own vector: follows it with no per-frame code
  const sunI = uniform(sun.intensity).onRenderUpdate(() => sun.intensity);
  const planetAlbedo = PLANET_ALBEDO[def.id] ?? 0.4;

  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
  mat.premultipliedAlpha = true;
  mat.colorNode = Fn(() => {
    const r = length(positionLocal.xy);
    const { tau, dust, albedo } = sample(r);
    const w = dot(albedo, vec3(1 / 3)).max(1e-3);
    const centre = modelPosition;
    const nrm = normalize(modelWorldMatrix.mul(vec4(0, 0, 1, 0)).xyz);
    const p = positionWorld.sub(centre);
    const toSun = sunPos.sub(positionWorld);
    const s = normalize(toSun);
    const v = normalize(cameraPosition.sub(positionWorld));
    const mu0s = dot(s, nrm), mus = dot(v, nrm);
    const mu0 = max(abs(mu0s), 1e-3), mu = max(abs(mus), 1e-3);
    const cosPhase = dot(s, v);
    // Phase function and multiple scattering (sim/rings.ts ringReflectance).
    const P = mix(hg(PHASE_G.particles, cosPhase.negate()), hg(PHASE_G.dust, cosPhase.negate()), dust);
    const M = P.add(hFn(mu, w).mul(hFn(mu0, w))).sub(1);
    const litFace = float(w).div(4).mul(mu0.div(mu.add(mu0))).mul(M).mul(float(1).sub(exp(tau.negate().mul(float(1).div(mu).add(float(1).div(mu0))))));
    const d = mu.sub(mu0);
    const near = abs(d).lessThan(1e-5);
    const spread = select(near,
      tau.div(mu0).mul(exp(tau.negate().div(mu0))), // the limit as mu -> mu0
      mu0.div(select(near, float(1), d)).mul(exp(tau.negate().div(mu)).sub(exp(tau.negate().div(mu0)))));
    const unlitFace = float(w).div(4).mul(M).mul(spread);
    const sunIoF = select(mu0s.mul(mus).greaterThan(0), litFace, max(unlitFace, 0));
    // The planet's shadow: the ray to the Sun against the spheroid, stretched along the pole into a sphere of radius eq.
    const k = eq / pol - 1;
    const q = p.add(nrm.mul(dot(p, nrm).mul(k)));
    const s2 = normalize(s.add(nrm.mul(mu0s.mul(k))));
    const tc = dot(q, s2).negate();
    const miss = length(q.add(s2.mul(tc)));
    const pen = max(tc.mul(SUN_RADIUS).div(length(toSun)), 1);
    const lit = select(tc.lessThanEqual(0), float(1), smoothstep(pen.negate().add(eq), pen.add(eq), miss));
    // Saturnshine (sim/rings.ts planetShine), lighting both faces alike.
    const dist = length(p);
    const sinT = min(float(eq).div(dist), 1);
    const omega = float(1).sub(sqrt(float(1).sub(sinT.mul(sinT)))).mul(2 * Math.PI);
    const f = dot(p, s).div(dist).add(1).mul(0.5);
    const muS = sinT.mul(0.4).add(0.02);
    const share = f.mul(planetAlbedo / Math.PI).mul(omega.mul(0.5)).mul(muS);
    const shineIoF = float(w).div(4).mul(share).div(mu.add(muS)).mul(float(1).sub(exp(tau.negate().mul(float(1).div(mu).add(float(1).div(muS))))));
    const iof = sunIoF.mul(lit).add(shineIoF);
    // I/F to radiance under this light: a white Lambert plate facing it gives I/F = 1 and radiance intensity/pi.
    const radiance = albedo.div(w).mul(iof).mul(sunI).div(Math.PI) as V3;
    const alpha = float(1).sub(exp(tau.negate().div(mu)));
    return vec4(radiance.div(max(alpha, 1e-6)), fade ? alpha.mul(fade) : alpha); // premultiplied: the output multiplies by alpha again
  })();

  const geo = new THREE.RingGeometry(R.inner, R.outer, 720, 6);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'rings';
  mesh.renderOrder = 2; // after the planet and before the air shells (renderOrder 3)
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * The planet's own material, with the rings' shadow: per fragment, the ray
 * towards the Sun is met with the ring plane and the sunlit colour dimmed by
 * exp(-tau/mu0) there (sim/rings.ts ringShadow), averaged over three points
 * across the Sun's disc for the penumbra. The globe mesh must be the unit
 * sphere with its poles along local y (as main.ts builds it).
 */
export function ringedGlobeMaterial(def: BodyDef, R: Rings, sun: THREE.PointLight): THREE.MeshStandardNodeMaterial {
  const tex = ringTexture(R);
  const sample = profileSampler(R, tex);
  const sunPos = uniform(sun.position);
  const mat = new THREE.MeshStandardNodeMaterial({ color: def.color, roughness: 1, metalness: 0 });
  mat.colorNode = Fn(() => {
    const centre = modelPosition;
    const nrm = normalize(modelWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz);
    const p = positionWorld.sub(centre);
    const toSun = sunPos.sub(positionWorld);
    const s = normalize(toSun);
    const h = dot(p, nrm), sn = dot(s, nrm);
    const crosses = h.mul(sn).lessThan(0);
    const snSafe = select(abs(sn).lessThan(1e-4), float(1e-4), sn);
    const t = h.negate().div(snSafe).max(0);
    const r = length(p.add(s.mul(t)));
    const pen = t.mul(SUN_RADIUS).div(length(toSun)); // the Sun's disc, projected on the ring plane: smears radii by this much
    const mu0 = max(abs(sn), 2e-3);
    const tr = (dr: number) => exp(sample(r.add(pen.mul(dr))).tau.negate().div(mu0));
    const T = tr(-0.7).mul(0.25).add(tr(0).mul(0.5)).add(tr(0.7).mul(0.25));
    return materialColor.mul(select(crosses, T, float(1)));
  })();
  return mat;
}
