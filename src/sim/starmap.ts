// The star map's arithmetic, kept free of the DOM and the GPU so it can be tested:
// where each star sits in light-years, how big and bright it is drawn, which stars
// get a name and a stalk, how far apart the range rings go, projecting to the
// screen, and picking the star under the pointer.
//
// Map coordinates are light-years from the Sun along the game's own axes
// (ecliptic J2000: x towards the March equinox, z towards the ecliptic's north pole).
import { LIGHT_YEAR, PARSEC, starTemperature, temperatureColour, type Catalogue, type Star } from './stars';

export const PC_TO_LY = PARSEC / LIGHT_YEAR;
/** How far the view can be zoomed: the radius of the shown region, ly. */
export const MIN_RADIUS = 1.5;
export const MAX_RADIUS = 2000;
/** Stars are drawn at full strength out to the view radius and fade out by this many radii. */
export const FADE_END = 1.25;

/** A star's place on the map, ly from the Sun; null if its distance was never measured. */
export function lyOf(s: Star): [number, number, number] | null {
  if (s.pc === null || !(s.pc > 0)) return null;
  const d = s.pc * PC_TO_LY;
  return [s.dir[0] * d, s.dir[1] * d, s.dir[2] * d];
}

/** Light output in Suns: catalogued, else from absolute magnitude, else the Sun's. */
export function luminosity(s: Star): number {
  if (s.lum !== null && s.lum > 0) return s.lum;
  if (s.abs !== null) return Math.pow(10, 0.4 * (4.83 - s.abs));
  return 1;
}

/** Drawn diameter in CSS pixels, from light output: red dwarfs small, giants large. */
export function pointSize(lum: number): number {
  return Math.min(10, Math.max(2.2, 3.2 + 1.4 * Math.log10(Math.max(lum, 1e-6))));
}

/** Drawn intensity multiplier, from light output. */
export function pointGlow(lum: number): number {
  return Math.min(1.3, Math.max(0.45, 0.8 + 0.15 * Math.log10(Math.max(lum, 1e-6))));
}

/** Everything the map draws per star. Entry `count - 1` is the Sun, which the catalogue lacks. */
export interface MapStars {
  /** The catalogue star for each entry; null for the Sun. */
  stars: (Star | null)[];
  /** x, y, z in ly. */
  pos: Float32Array;
  /** r, g, b, already scaled by glow. */
  colour: Float32Array;
  /** Diameter, px. */
  size: Float32Array;
  lum: Float32Array;
  count: number;
  sol: number;
}

/** Every catalogue star with a known distance, plus the Sun at the origin. */
export function mapStars(cat: Catalogue): MapStars {
  const list: (Star | null)[] = cat.stars.filter((s) => lyOf(s) !== null);
  list.push(null);
  const n = list.length;
  const pos = new Float32Array(n * 3), colour = new Float32Array(n * 3), size = new Float32Array(n), lum = new Float32Array(n);
  list.forEach((s, i) => {
    const p = s ? lyOf(s)! : [0, 0, 0];
    const L = s ? luminosity(s) : 1;
    const [r, g, b] = temperatureColour(s ? starTemperature(s) ?? 5800 : 5772);
    const k = pointGlow(L);
    pos.set(p, i * 3);
    // Pulled towards white, as on the sky: stars look only faintly tinted.
    colour.set([(0.4 + 0.6 * r) * k, (0.4 + 0.6 * g) * k, (0.4 + 0.6 * b) * k], i * 3);
    size[i] = pointSize(L);
    lum[i] = L;
  });
  return { stars: list, pos, colour, size, lum, count: n, sol: n - 1 };
}

/**
 * Spacing of the range rings for a view of this radius: the smallest of
 * 1, 2, 5, 10, 20, 50, 100 ... ly that keeps the rings to `maxRings` or fewer.
 */
export function ringStep(radius: number, maxRings = 6): number {
  for (let p = 1; ; p *= 10) {
    for (const m of [1, 2, 5]) if (radius / (m * p) <= maxRings) return m * p;
  }
}

/** The radii of the rings for a view of this radius. */
export function ringRadii(radius: number, maxRings = 6): number[] {
  const step = ringStep(radius, maxRings), out: number[] = [];
  for (let r = step; r <= radius * 1.0001; r += step) out.push(r);
  return out;
}

export const clampRadius = (r: number) => Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, r));

/** Strength a star is drawn at, by its distance from the map's centre (the shader does the same). */
export function fade(dist: number, radius: number): number {
  const a = radius, b = radius * FADE_END;
  if (dist <= a) return 1;
  if (dist >= b) return 0;
  const t = (dist - a) / (b - a);
  return 1 - t * t * (3 - 2 * t);
}

const d2 = (pos: ArrayLike<number>, i: number, c: ArrayLike<number>) => {
  const x = pos[i * 3] - c[0], y = pos[i * 3 + 1] - c[1], z = pos[i * 3 + 2] - c[2];
  return x * x + y * y + z * z;
};

/**
 * Which stars get a name and a stalk: the `nearest` closest to the centre,
 * then the `bright` that look brightest from the centre among those allowed
 * (`eligible`, e.g. stars with a proper name), all within `radius`.
 * Nearest first, then brightest first; no repeats.
 */
export function featured(
  m: Pick<MapStars, 'pos' | 'lum' | 'count'>,
  centre: ArrayLike<number>,
  radius: number,
  nearest: number,
  bright: number,
  eligible: (i: number) => boolean,
): number[] {
  const R2 = radius * radius;
  const near: { i: number; d: number }[] = [];
  const shine: { i: number; v: number }[] = [];
  // Keep only the best few of each as we go: no full sort of thousands.
  const insert = <T>(list: T[], item: T, better: (a: T, b: T) => boolean, cap: number) => {
    if (cap <= 0) return;
    if (list.length >= cap && !better(item, list[list.length - 1])) return;
    let k = list.length;
    while (k > 0 && better(item, list[k - 1])) k--;
    list.splice(k, 0, item);
    if (list.length > cap) list.pop();
  };
  for (let i = 0; i < m.count; i++) {
    const d = d2(m.pos, i, centre);
    if (d > R2) continue;
    insert(near, { i, d }, (a, b) => a.d < b.d, nearest);
    if (eligible(i)) insert(shine, { i, v: m.lum[i] / Math.max(d, 0.25) }, (a, b) => a.v > b.v, bright + nearest);
  }
  const out = near.map((n) => n.i);
  const seen = new Set(out);
  for (const s of shine) {
    if (out.length >= nearest + bright) break;
    if (!seen.has(s.i)) {
      out.push(s.i);
      seen.add(s.i);
    }
  }
  return out;
}

/**
 * Screen position of a point, from a view-projection matrix (column-major, as
 * THREE.Matrix4.elements). False if the point is behind the eye.
 * `out.depth` is the distance along the view axis (clip w).
 */
export function projectPoint(
  m: ArrayLike<number>, x: number, y: number, z: number, width: number, height: number,
  out: { x: number; y: number; depth: number },
): boolean {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (w <= 1e-9) return false;
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
  out.x = (cx / w * 0.5 + 0.5) * width;
  out.y = (-cy / w * 0.5 + 0.5) * height;
  out.depth = w;
  return true;
}

/**
 * The entry under a screen point: within `maxPx` of it, shown (fade above a
 * half at this centre and radius), favouring big stars and those in front.
 * -1 if none.
 */
export function pick(
  m: Pick<MapStars, 'pos' | 'size' | 'count'>,
  viewProj: ArrayLike<number>, width: number, height: number,
  x: number, y: number, centre: ArrayLike<number>, radius: number, maxPx = 12,
): number {
  const p = { x: 0, y: 0, depth: 0 };
  const lim = (radius * (1 + FADE_END) * 0.5) ** 2;
  let best = -1, bestScore = Infinity;
  for (let i = 0; i < m.count; i++) {
    if (d2(m.pos, i, centre) > lim) continue;
    const o = i * 3;
    if (!projectPoint(viewProj, m.pos[o], m.pos[o + 1], m.pos[o + 2], width, height, p)) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d > maxPx + m.size[i] * 0.5) continue;
    const score = d - m.size[i] * 0.6 + p.depth * 1e-6;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/**
 * Which labels to show so that none overlaps another. `boxes` holds n boxes as
 * x, y, w, h (screen px); they are tried in order (most important first) and
 * each is kept (keep[i] = 1) only if it clears every box kept before it.
 * A box with w = 0 is not wanted and is skipped. Allocates nothing.
 */
export function declutter(boxes: ArrayLike<number>, n: number, keep: Uint8Array, pad = 2): void {
  for (let i = 0; i < n; i++) {
    const x = boxes[i * 4], y = boxes[i * 4 + 1], w = boxes[i * 4 + 2], h = boxes[i * 4 + 3];
    let ok = w > 0;
    for (let k = 0; ok && k < i; k++) {
      if (!keep[k]) continue;
      const ox = boxes[k * 4], oy = boxes[k * 4 + 1], ow = boxes[k * 4 + 2], oh = boxes[k * 4 + 3];
      if (x < ox + ow + pad && ox < x + w + pad && y < oy + oh + pad && oy < y + h + pad) ok = false;
    }
    keep[i] = ok ? 1 : 0;
  }
}

/** Distance between two points, ly. */
export const lyBetween = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A distance in ly, to a sensible number of figures. */
export function fmtLy(ly: number): string {
  if (ly < 0.01) return `${(ly * 63241.077).toFixed(ly * 63241 < 100 ? 1 : 0)} AU`;
  return `${ly < 10 ? ly.toFixed(2) : ly < 100 ? ly.toFixed(1) : Math.round(ly).toLocaleString('en')} ly`;
}
