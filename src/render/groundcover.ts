// The ground cover of worlds with thick air, in the patch's shader (the sums
// are sim/groundcover.ts coverColour's, there tested), and the air's haze on
// the ground (aerial perspective) for every ground material under an air: the
// patch, the globe round it, the rocks and the bushes.
//
// Built only into the materials of worlds with thick air (grounddetail.ts
// builds a separate material for them): the airless ground's shaders do not
// change at all.
//
// HAZE
//   Light from the ground is dimmed by the air between it and the eye,
//   T = exp(-beta d), and the air in between scatters sunlight into the view,
//   (1 - T) times the sky's own radiance at the horizon (airsky.ts: the same
//   sum the sky is drawn with, towards the sun and away from it, blended by
//   the view's bearing). beta is the air's extinction at the ground (Rayleigh
//   plus haze, airsky.ts skyOf) averaged over the eye's height (a path down
//   from height h through a scale height H sees (H / h)(1 - exp(-h / H)) of
//   the ground's density). Per frame on the CPU (setHaze); per pixel one exp
//   and a blend.
//   Cloud decks (sim/aero.ts CloudLayer) between the eye and the ground add
//   their vertical optical depth spread over the eye's height (a straight
//   path down to ground d away crosses tau d / h of it), and their own light
//   (the decks' diffuse light looking down, airsky.ts) in place of the
//   ground: from above or inside a deck the ground is hidden. The hand-over
//   to the globe's own picture seen from orbit starts above the highest
//   deck.
import * as THREE from 'three/webgpu';
import {
  cameraPosition, dot, exp, materialColor, materialEmissive, vec4, float, floor, fract, length, max, mix, normalize, positionWorld, saturate, smoothstep, uniform, vec2, vec3,
} from 'three/tsl';
import { APRON_DRY, APRON_THIN, COVER_SCALES, HASH_FOLD, PALETTE_BARE, PALETTE_LUSH, SNOW_LAPSE, detailCells, groundCover as groundCoverOf, uvCells, type GroundCover } from '../sim/groundcover';
import { cloudSky, skyOf, skyRadiance } from './airsky';
import { deckTop, verticalDepth } from '../sim/clouds';
import type { BodyDef } from '../sim/sol';

type F = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;

// =====================================================================
// The haze (shared uniforms: one air at a time round the eye)
// =====================================================================

export const HAZE = {
  /** Extinction along a path from the eye, /m (r, g, b), already averaged over the eye's height. */
  beta: uniform(new THREE.Vector3(0, 0, 0)),
  /** The air's radiance at the horizon towards the sun and away from it (drawn units, as the sky). */
  toSun: uniform(new THREE.Vector3(0, 0, 0)),
  away: uniform(new THREE.Vector3(0, 0, 0)),
  /** The sun's direction (scene axes, unit). */
  sun: uniform(new THREE.Vector3(0, 0, 1)),
  /** 0: no haze (eye out of the air, or off). */
  on: uniform(0),
};

/** Mean density along a path down from height h through an exponential layer of scale height H, over the ground's. */
export const pathDensity = (h: number, H: number) => (h < 1 ? 1 : (H / h) * (1 - Math.exp(-h / H)));

export interface HazeFigures {
  beta: [number, number, number];
  toSun: [number, number, number];
  away: [number, number, number];
  on: number;
}

/**
 * The haze round an eye at height h (m) over a world's mean radius R, the
 * sun at cos(zenith) muSun, the sky's gain (airsky.ts: gain times the
 * sunlight's level). Null where there is no sky. Pure (tested).
 */
export function hazeFigures(def: BodyDef, h: number, muSun: number, gain: number, starK = 5772): HazeFigures | null {
  const s = skyOf(def, starK);
  if (!s) return null;
  const R = def.radius, hh = Math.max(0, h);
  const fR = pathDensity(hh, s.hR), fM = pathDensity(hh, s.hM);
  const beta = [0, 1, 2].map((c) => s.rayleigh[c] * fR + s.haze[c] * fM) as [number, number, number];
  // The horizon a little above level (the ground's far edge), towards the sun's bearing and away from it.
  const mu = 0.03, sinV = Math.sqrt(1 - mu * mu), sinS = Math.sqrt(Math.max(0, 1 - muSun * muSun));
  const at = (cphi: number) => skyRadiance(s, R, hh, mu, muSun, mu * muSun + sinV * sinS * cphi).map((x) => x * gain) as [number, number, number];
  // Handed over to the limb glow seen from orbit (render/fx.ts) over 30 km, from 30 km up or the top of the highest deck.
  const start = Math.max(30e3, deckTop(s.clouds));
  const on = 1 - Math.max(0, Math.min(1, (hh - start) / 30e3));
  const toSun = at(1), away = at(-1);
  if (s.clouds.length) {
    // The decks under the eye: their depth over her height, and their light looking down (both bearings alike).
    const tv = verticalDepth(s.clouds, 0, hh);
    if (tv[1] > 0) {
      const cs = cloudSky(s, R, hh, muSun);
      const look = skyRadiance(s, R, hh, -0.3, muSun, -0.3 * muSun, { cloud: cs }).map((x) => x * gain);
      for (let c = 0; c < 3; c++) {
        const bc = tv[c] / Math.max(hh, 100), b = beta[c] + bc;
        toSun[c] = (beta[c] * toSun[c] + bc * look[c]) / b;
        away[c] = (beta[c] * away[c] + bc * look[c]) / b;
        beta[c] = b;
      }
    }
  }
  return { beta, toSun, away, on };
}

/** How far the close-up ground reaches from the eye, m (about the patch's mask radius): the haze over it is judged there. */
export const HAZE_REACH = 18e3;
/** Least the haze may take out over HAZE_REACH for a world without a ground cover to be drawn hazed. */
export const HAZE_MIN = 0.02;
/**
 * The ground is drawn hazed: under a thick air (its ground cover), or under
 * a thin one whose haze takes out more than HAZE_MIN of the light over the
 * close-up ground (Mars's dust; from the air record alone, whatever the air's
 * class). The airless worlds' shaders are not touched.
 */
export function hazedGround(def: BodyDef): boolean {
  if (groundCoverOf(def)) return true;
  const s = skyOf(def);
  if (!s) return false;
  return 1 - Math.exp(-(s.rayleigh[1] + s.haze[1]) * HAZE_REACH) > HAZE_MIN;
}

/** Set the shared haze (null: none). */
export function setHaze(f: HazeFigures | null, sunDir?: THREE.Vector3): void {
  HAZE.on.value = f ? f.on : 0;
  if (!f) return;
  HAZE.beta.value.set(...f.beta);
  HAZE.toSun.value.set(...f.toSun);
  HAZE.away.value.set(...f.away);
  if (sunDir) HAZE.sun.value.copy(sunDir).normalize();
}

/** The haze at this fragment: what is left of the ground's light (T) and the light the air adds. */
export function hazeNodes(): { T: V3; add: V3 } {
  const view = positionWorld.sub(cameraPosition);
  const d = length(view);
  const T0 = exp(vec3(HAZE.beta).mul(d).negate());
  const T = mix(vec3(1), T0, HAZE.on) as unknown as V3;
  const w = saturate(dot(normalize(view), vec3(HAZE.sun)).mul(0.5).add(0.5));
  const col = mix(vec3(HAZE.away), vec3(HAZE.toSun), w.mul(w));
  return { T, add: col.mul(vec3(1).sub(T)) as unknown as V3 };
}

/**
 * Haze on a globe's own material (worlds with thick air only; main.ts): its
 * colour (map times colour) dimmed, the air's light added. Off (HAZE.on 0)
 * it draws as before.
 */
export function globeHaze(material: THREE.MeshStandardMaterial, given?: { rgb: V3 }): void {
  // `colour`: map times colour, or a tiled photograph's (render/planettiles.ts); kept for a later call (main.ts seaGloss).
  const colour = given ?? (material.userData.hazeColour as { rgb: V3 } | undefined) ?? (materialColor as unknown as { rgb: V3 });
  material.userData.hazeColour = colour;
  const { T, add } = hazeNodes();
  material.colorNode = vec4(colour.rgb.mul(T), 1);
  // Open liquid on the globe (main.ts seaGloss): the sky it mirrors, dimmed by the air as the ground is.
  const sea = material.userData.seaLight as V3 | undefined;
  material.emissiveNode = sea ? materialEmissive.rgb.mul(T).add(sea.mul(T)).add(add) : materialEmissive.rgb.mul(T).add(add);
  material.needsUpdate = true;
}

/**
 * The sky an open liquid's surface mirrors, by Fresnel (Schlick, from the
 * reflectance f0 looking straight down): near black looking down at it,
 * brighter towards grazing views. The sky in the mirrored direction: the air's
 * own radiance at the horizon (HAZE, towards the sun and away blended by the
 * bearing, as the haze), dimmer as the mirrored ray climbs towards the zenith.
 * Under no air (HAZE.on 0) nothing. `normal`: the liquid's surface normal, world axes.
 */
export function seaSkyNode(normal: V3, f0: F | number): V3 {
  const view = normalize(positionWorld.sub(cameraPosition));
  const c = saturate(dot(view, normal).negate());
  const k = float(1).sub(c), k2 = k.mul(k);
  const r0 = (typeof f0 === 'number' ? float(f0) : f0) as F;
  const fres = r0.add(float(1).sub(r0).mul(k2.mul(k2).mul(k)));
  const w = saturate(dot(view, vec3(HAZE.sun)).mul(0.5).add(0.5));
  const horizon = mix(vec3(HAZE.away), vec3(HAZE.toSun), w.mul(w));
  return horizon.mul(mix(float(1), float(0.45), c)).mul(fres).mul(HAZE.on) as unknown as V3;
}

// =====================================================================
// The cover (as sim/groundcover.ts coverColour)
// =====================================================================

const hashN = (p: V2): F => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
  p3.addAssign(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z)) as unknown as F;
};
/** x mod P, never negative (WGSL's % keeps the sign). */
const modP = (x: F, P: F | number): F => x.sub(floor(x.div(P)).mul(P)) as unknown as F;
const fold = (i: F, P: F | number) => modP(modP(i, P), HASH_FOLD);
/** Value noise 0..1 on a lattice wrapped every P cells (sim/groundcover.ts wrappedNoise). */
const noiseW = (p: V2, Px: F | number, Py: F | number): F => {
  const i = floor(p), f = fract(p), u = f.mul(f).mul(f.mul(-2).add(3));
  const x0 = fold(i.x as F, Px), x1 = fold(i.x.add(1) as F, Px), y0 = fold(i.y as F, Py), y1 = fold(i.y.add(1) as F, Py);
  const a = hashN(vec2(x0, y0)), b = hashN(vec2(x1, y0)), c = hashN(vec2(x0, y1)), d = hashN(vec2(x1, y1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) as unknown as F;
};
const lum = (c: V3): F => dot(c, vec3(0.2126, 0.7152, 0.0722)) as unknown as F;
/** Cap the HSV saturation of a linear colour, keeping its luminance (sim/groundcover.ts capSaturation). */
const capSat = (c: V3, s: F): V3 => {
  const L = lum(c), mx = max(max(c.x, c.y), c.z), mn = c.x.min(c.y).min(c.z);
  const k = s.mul(L).div(max(mx.sub(mn).sub(s.mul(mx.sub(L))), 1e-6)).min(1);
  return vec3(L).add(c.sub(vec3(L)).mul(k)) as unknown as V3;
};

/** The cover's uniforms (one set per ground material; set from a GroundCover by `set`). */
export function coverUniforms() {
  const u = {
    lush: uniform(new THREE.Vector3(1, 1, 1)), dry: uniform(new THREE.Vector3(1, 1, 1)),
    soil: uniform(new THREE.Vector3(1, 1, 1)), rock: uniform(new THREE.Vector3(1, 1, 1)),
    cover: uniform(0.5), dryShare: uniform(0.3), green: uniform(0), sat: uniform(0.6), contrast: uniform(1), vary: uniform(1),
    /** Cells of the large and mid noise round the world and pole to pole. */
    large: uniform(new THREE.Vector2(1, 1)), mid: uniform(new THREE.Vector2(1, 1)),
    /** The snow line over the mean radius here, m, and the mean radius. */
    snowLine: uniform(1e9), R: uniform(1),
    /** 1 where the body's second ground (the `ground` attribute's x) is snow. */
    secSnow: uniform(0),
  };
  return {
    u,
    set(c: GroundCover, R: number, secondaryIsSnow: boolean) {
      u.lush.value.set(...c.tints.lush); u.dry.value.set(...c.tints.dry);
      u.soil.value.set(...c.tints.soil); u.rock.value.set(...c.tints.rock);
      u.cover.value = c.cover; u.dryShare.value = c.dry; u.green.value = c.green;
      u.sat.value = c.sat; u.contrast.value = c.contrast; u.vary.value = c.vary;
      u.large.value.set(...uvCells(R, COVER_SCALES.large)); u.mid.value.set(...uvCells(R, COVER_SCALES.mid));
      u.R.value = R;
      u.secSnow.value = secondaryIsSnow ? 1 : 0;
    },
  };
}
export type CoverUniforms = ReturnType<typeof coverUniforms>['u'];

/**
 * The covered ground's colour: `m` the map's colour (lifted), `mb` its local
 * mean (lifted), `uvG` the globe uv, `dxy` the detail coordinates (m), `fp`
 * the footprint (m), `steep` 0..1, `alt` height over the mean radius (m),
 * `cleared` a base's apron (graded ground: thinner, drier cover, no outcrops), `period` the detail
 * period. As coverColour.
 */
export function coverColourNode(U: CoverUniforms, m: V3, mb: V3, uvG: V2, dxy: V2, fp: F, steep: F, alt: F, secShare: F, cleared: F, period: number): V3 {
  const at = (s: number, off: number) => {
    const P = detailCells(s, period), k = P / period;
    return noiseW(vec2(dxy.x.mul(k).add(off), dxy.y.mul(k).add(off * 0.37)), P, P);
  };
  const fade = (s: number) => float(1).sub(smoothstep(s / 16, s / 4, fp));
  const fn = (s: number, off: number) => at(s, off).sub(0.5).mul(fade(s)).add(0.5);
  const nLarge = noiseW(vec2(uvG.x.mul(U.large.x), uvG.y.mul(U.large.y)), U.large.x as unknown as F, U.large.y as unknown as F).toVar();
  const nMid = noiseW(vec2(uvG.x.mul(U.mid.x).add(17), uvG.y.mul(U.mid.y).add(5)), U.mid.x as unknown as F, U.mid.y as unknown as F).toVar();
  const nClump = fn(COVER_SCALES.clump, 0).toVar(), nFine = fn(COVER_SCALES.fine, 31);
  // The photo's own variation, brought out.
  const p = max(mb.add(m.sub(mb).mul(U.contrast)), vec3(0)).toVar();
  const L = lum(p as unknown as V3).toVar();
  const hue = capSat(p.div(max(L, 1e-4)) as unknown as V3, U.sat as unknown as F);
  const green = saturate(p.y.sub(max(p.x, p.z)).div(max(L, 1e-4)).mul(2));
  const raw = U.cover.mul(float(1).add(U.green.mul(green.sub(0.5))))
    .add(nLarge.sub(0.5).mul(1.1)).add(nMid.sub(0.5).mul(0.8)).add(nClump.sub(0.5).mul(0.55)).sub(steep.mul(1.3));
  const cov = smoothstep(0.3, 0.7, raw).mul(float(1).sub(cleared.mul(APRON_THIN)));
  const dryW = saturate(U.dryShare.add(nMid.sub(0.5).mul(1.2)).add(nClump.sub(0.5).mul(0.9)).sub(nLarge.sub(0.5).mul(0.6)).add(cleared.mul(APRON_DRY)));
  const rockW = saturate(steep.sub(0.35).mul(2.5).add(nLarge.sub(0.72).mul(3)).add(nMid.sub(0.75).mul(2))).mul(float(1).sub(cleared));
  const tint = mix(mix(vec3(U.soil), vec3(U.rock), rockW), mix(vec3(U.lush), vec3(U.dry), dryW), cov).toVar();
  const tl = lum(tint as unknown as V3).toVar();
  const vary = float(1).add(U.vary.mul(nClump.sub(0.5).mul(0.22).add(nFine.sub(0.5).mul(0.4)).add(nMid.sub(0.5).mul(0.12))));
  const share = mix(float(PALETTE_BARE), float(PALETTE_LUSH), cov.mul(float(1).sub(dryW)));
  const out = mix(vec3(hue), tint.div(max(tl, 1e-4)), share).mul(L.mul(tl).mul(vary));
  // Snow: the body's own snow (its second ground) and above the snow line, patchy near it.
  const snow = max(secShare.mul(U.secSnow), smoothstep(-150, 150, alt.sub(U.snowLine).add(nMid.sub(0.5).mul(500))));
  const snowC = vec3(0.8, 0.83, 0.88).mul(nClump.mul(0.16).add(0.92));
  return capSat(mix(out, snowC, snow) as unknown as V3, U.sat as unknown as F);
}

/** The lapse rate the snow line uses (sim/groundcover.ts), for main.ts readouts. */
export { SNOW_LAPSE };
