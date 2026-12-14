// The ground's broad tone, drawn the SAME way on the globe and on the close-up
// terrain patch (render/worldrelief.ts, render/grounddetail.ts), so the circle
// where the one hands over to the other does not show.
//
// MACRO VARIATION
//   A globe's map has texels of 0.7-5 km (Mars: 5.2 km in its 4096 base,
//   2.6 km in its tiles), so a landing sees one flat colour for kilometres;
//   the detail textures start at 2 km tiles and their albedo varies by ~10%.
//   Real ground from a few hundred metres up is patchy at every scale (dark
//   sand sheets, bright dust, gravel lag, mantled and stripped ground). The
//   macro field is value noise in 3D at three scales (MACRO.scales) on the
//   body-fixed point of the ground (its direction times the mean radius, m):
//   no tile, no seam, no lat/long, the same at a point whatever draws it. The
//   largest scale is made patchy (sharpened), the others soft. Each fades out
//   as the pixel's footprint grows past it, so from orbit nothing changes.
//   It varies the brightness (by up to MACRO.amp in log) and the saturation
//   with it (MACRO.sat: bright dust a little more saturated, dark sand
//   greyer), about the map's own colour: the hue always stays the map's.
//
// LIFT (thick air only)
//   A map made from orbit through a thick air reads too dark for land seen
//   from beside it (render/grounddetail.ts GROUND_FLOOR): it is lifted by the
//   map's LOCAL MEAN (a coarse mip), not per pixel, so the land keeps its own
//   contrast (the old per-pixel floor flattened every texel darker than the
//   floor to the same brightness: Mars at Fairlead Strand, whole map
//   luminance 0.03-0.14 under a 0.16 floor, came out one uniform colour 2.3
//   times brighter than the globe round it). Globe and patch lift alike, both
//   only while the haze is on (the eye low in the air).
//
// Units: metres.
import * as THREE from 'three/webgpu';
import { clamp, dFdx, dFdy, dot, exp, float, floor, fract, length, max, mix, normalize, positionGeometry, select, smoothstep, texture, uniform, uv, vec3, vec4 } from 'three/tsl';
import { HAZE } from './groundcover';

type F = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;

/** The macro field: noise scales (m), their weights, the brightness range (log) and the saturation coupling. */
export const MACRO = { scales: [6000, 1800, 550] as const, weights: [0.6, 0.38, 0.26] as const, amp: 0.3, sat: 0.35 };
/**
 * Footprints (m a pixel, as fractions of a scale) over which an octave fades out. A globe's map already holds
 * the real ground's tone at its own texels (Mars 2.6 km), so the made-up field must be gone well before the map
 * is seen whole: from s/60 a pixel up nothing is left (the 6 km octave by 100 m a pixel: gone from orbit), and it is
 * full only below s/200 (30 m a pixel: the last tens of km of a descent, where the close patch takes over). (It was s/6..s/2: the 6 km octave stayed full out to 1 km a pixel, and Mars from orbit
 * looked tiled.)
 */
export const MACRO_FADE = [1 / 200, 1 / 60] as const;
/**
 * Each octave's lattice turned (orthonormal, a different turn each) so value noise's cube-aligned blobs never
 * line up with each other or with the globe's latitude and longitude.
 */
const rot = (ax: number, ay: number, az: number): number[] => {
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay), Math.cos(az), Math.sin(az)];
  // Rz(az) * Ry(ay) * Rx(ax), rows.
  return [
    cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa,
    sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa,
    -sb, cb * sa, cb * ca,
  ];
};
export const MACRO_TURN = [rot(0.61, 1.13, 0.37), rot(2.05, 0.48, 1.71), rot(1.29, 2.37, 0.83)] as const;
const turnJs = (m: readonly number[], p: readonly [number, number, number]): [number, number, number] => [
  m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[3] * p[0] + m[4] * p[1] + m[5] * p[2], m[6] * p[0] + m[7] * p[1] + m[8] * p[2],
];
/** The largest octave was sharpened (0.3-0.7) to look patchy; on value noise that drew square-edged blocks, so it is left soft (0-1: unchanged). */
const SHARP = [0, 1] as const;
/** Mip level of the map whose colour is the local mean the lift is worked from (16 texels of the map across). */
export const LIFT_LEVEL = 4;
/** Most a dark map is lifted by. */
export const LIFT_MAX = 3;

/**
 * Switches shared by every ground material (space.surface.look): the macro
 * field's gain (0: off), the lift (0: off), the rim hand-over (0: off) and the
 * compacted apron (0: off).
 */
export const TONE = { gain: uniform(1), lift: uniform(1), rim: uniform(1), apron: uniform(1) };

// ---------------------------------------------------------------------
// The field, on the CPU (tests) and in the shader
// ---------------------------------------------------------------------

const fr = (x: number) => x - Math.floor(x);
/** Hash of a lattice point, 0..1 (as the shader's; Hoskins' hash13 without sine). */
export function hash3(x: number, y: number, z: number): number {
  let a = fr(x * 0.1031), b = fr(y * 0.1031), c = fr(z * 0.1031);
  const d = a * (c + 31.32) + b * (b + 31.32) + c * (a + 31.32);
  a += d; b += d; c += d;
  return fr((a + b) * c);
}
/** Value noise in 3D, 0..1. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const s = (t: number) => t * t * (3 - 2 * t);
  const fx = s(x - ix), fy = s(y - iy), fz = s(z - iz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const h = (i: number, j: number, k: number) => hash3(ix + i, iy + j, iz + k);
  return l(
    l(l(h(0, 0, 0), h(1, 0, 0), fx), l(h(0, 1, 0), h(1, 1, 0), fx), fy),
    l(l(h(0, 0, 1), h(1, 0, 1), fx), l(h(0, 1, 1), h(1, 1, 1), fx), fy),
    fz,
  );
}
const sstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** How much of the scale-s octave is left at a footprint fp (m a pixel). */
export const macroFade = (s: number, fp: number) => 1 - sstep(s * MACRO_FADE[0], s * MACRO_FADE[1], fp);
/** The macro field at a body-fixed point p (m), footprint fp: about -1..1, zero mean. */
export function macroAt(p: readonly [number, number, number], fp: number): number {
  let t = 0;
  MACRO.scales.forEach((s, i) => {
    const w = macroFade(s, fp);
    if (w <= 0) return;
    const q = turnJs(MACRO_TURN[i], p);
    let n = noise3(q[0] / s + 17.1 * i, q[1] / s + 5.3 * i, q[2] / s + 11.7 * i);
    n = i === 0 ? sstep(SHARP[0], SHARP[1], n) : n;
    t += (2 * n - 1) * MACRO.weights[i] * w;
  });
  return t;
}
/** The tone factor on a linear colour: brightness exp(amp t), saturation 1 + sat t (as toneColour). */
export function toneJs(c: readonly [number, number, number], t: number, gain = 1): [number, number, number] {
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const k = Math.max(0, 1 + MACRO.sat * t * gain), f = Math.exp(MACRO.amp * t * gain);
  return [0, 1, 2].map((i) => (L + (c[i] - L) * k) * f) as [number, number, number];
}

const hash3N = (p: V3): F => {
  const p3 = fract(p.mul(0.1031)).toVar();
  p3.addAssign(dot(p3, vec3(p3.z, p3.y, p3.x).add(31.32)));
  return fract(p3.x.add(p3.y).mul(p3.z)) as unknown as F;
};
const noise3N = (p: V3): F => {
  const i = floor(p).toVar(), f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3)).toVar();
  const h = (a: number, b: number, c: number) => hash3N(i.add(vec3(a, b, c)) as unknown as V3);
  return mix(
    mix(mix(h(0, 0, 0), h(1, 0, 0), u.x), mix(h(0, 1, 0), h(1, 1, 0), u.x), u.y),
    mix(mix(h(0, 0, 1), h(1, 0, 1), u.x), mix(h(0, 1, 1), h(1, 1, 1), u.x), u.y),
    u.z,
  ) as unknown as F;
};

/** The macro field in the shader at a body-fixed point p (m): as macroAt, footprint from p's own derivatives. Zero with TONE.gain 0. */
export function macroNode(p: V3): F {
  const fp = max(length(dFdx(p)), length(dFdy(p))).toVar();
  let t = float(0) as unknown as F;
  MACRO.scales.forEach((s, i) => {
    const w = float(1).sub(smoothstep(s * MACRO_FADE[0], s * MACRO_FADE[1], fp));
    const m = MACRO_TURN[i];
    const q = vec3(dot(p, vec3(m[0], m[1], m[2])), dot(p, vec3(m[3], m[4], m[5])), dot(p, vec3(m[6], m[7], m[8])));
    let n = noise3N(q.div(s).add(vec3(17.1 * i, 5.3 * i, 11.7 * i)) as unknown as V3);
    if (i === 0) n = smoothstep(SHARP[0], SHARP[1], n) as unknown as F;
    t = t.add(n.mul(2).sub(1).mul(MACRO.weights[i]).mul(w)) as unknown as F;
  });
  return t;
}

const lumN = (c: V3): F => dot(c, vec3(0.2126, 0.7152, 0.0722)) as unknown as F;

/** A colour toned by the macro field t, `weight` 0..1 (none on open liquid, less on graded ground). */
export function toneColour(col: V3, t: F, weight: F | number = 1): V3 {
  const g = TONE.gain.mul(weight).mul(t);
  const L = lumN(col);
  const k = max(float(1).add(g.mul(MACRO.sat)), 0);
  return mix(vec3(L), col, k).mul(exp(g.mul(MACRO.amp))) as unknown as V3;
}

/** The lift of a colour from its local mean (linear rgb): 1 without a floor, the haze off or TONE.lift 0. */
export function liftNode(mean: V3, floorU: F): F {
  const k = clamp(floorU.div(max(lumN(mean), 1e-3)), 1, LIFT_MAX);
  return mix(float(1), k, HAZE.on.mul(TONE.lift).mul(select(floorU.greaterThan(0), float(1), float(0)))) as unknown as F;
}
/** The same on the CPU. */
export function liftJs(mean: readonly [number, number, number], floorV: number, hazeOn = 1): number {
  if (floorV <= 0) return 1;
  const L = Math.max(1e-3, 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2]);
  const k = Math.min(LIFT_MAX, Math.max(1, floorV / L));
  return 1 + (k - 1) * hazeOn;
}

/** A 1 x 1 white stand-in, sRGB as every globe map is, filtered (the shader is then built for a filtered, mipped map). */
function whiteMap(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------------
// On a globe's own material
// ---------------------------------------------------------------------

export interface GlobeTone {
  /** The toned colour from the globe's colour (map times colour, or its tiled photograph). */
  apply(col: V3, wet?: F | null): V3;
  /** Follow the material's map (its local mean, for the lift) and colour. Call when either may have changed (cheap). */
  sync(m: THREE.MeshStandardMaterial): void;
  /** The floor (linear luminance; 0: no lift). */
  floor: { value: number };
}

/**
 * The tone for a landable globe of mean radius R (m): its fragments' body-fixed
 * points are the sphere-local direction of the geometry times R (the patch
 * works out the very same points). `floorV`: the lift's floor (0 for none).
 */
export function globeTone(R: number, floorV: number): GlobeTone {
  const white = whiteMap();
  const mean = texture(white, uv()).level(float(LIFT_LEVEL));
  const tint = uniform(new THREE.Color(0xffffff));
  const floorU = uniform(floorV);
  const RU = uniform(R);
  return {
    floor: floorU,
    apply(col, wet) {
      const p = normalize(positionGeometry).mul(RU) as unknown as V3;
      const lifted = col.mul(liftNode(mean.rgb.mul(tint) as unknown as V3, floorU as unknown as F)) as unknown as V3;
      const t = macroNode(p);
      return toneColour(lifted, t, wet ? float(1).sub(wet) : 1);
    },
    sync(m) {
      const want = m.map ?? white;
      if (mean.value !== want) mean.value = want;
      tint.value.copy(m.color);
    },
  };
}

/** For a globe material: its colour node with the tone (vec4, alpha 1). */
export const tonedColour = (tone: GlobeTone, col: THREE.Node<'vec4'>, wet?: F | null) => vec4(tone.apply(col.rgb as unknown as V3, wet), 1);

/**
 * The body-fixed frame of a terrain patch in its globe's sphere-local axes
 * (render/worldrelief.ts globeMask's: (cos lat cos lon, sin lat, -cos lat
 * sin lon)): the centre point at r0, and the east, north and up axes.
 */
export function patchFrame(lat: number, lon: number, r0: number): { c: [number, number, number]; e: [number, number, number]; n: [number, number, number]; u: [number, number, number] } {
  const D = Math.PI / 180, cl = Math.cos(lat * D), sl = Math.sin(lat * D), co = Math.cos(lon * D), so = Math.sin(lon * D);
  const u: [number, number, number] = [cl * co, sl, -cl * so];
  return { c: [u[0] * r0, u[1] * r0, u[2] * r0], e: [-so, 0, -co], n: [-sl * co, cl, sl * so], u };
}
