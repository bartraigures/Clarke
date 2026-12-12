// Pictures for the surface bases, as pure pixel functions (no canvas, so they
// can be checked numerically): the painted face of a landing pad, and the
// graded apron the base stands on, with rover tracks, blast-darkened ground
// round each pad and wear by the kind of base, fading to the bare ground at
// its edge.
import { field, hash3, type Pixels } from './structkit';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * A pad's face, radius R m, `px` square, row 0 at the SOUTH edge (v = 0 at
 * south, as the face's UVs run): sintered ground in mid grey with seams
 * every 8 m, exhaust scorch at the middle, rings to judge height and line by,
 * a cross with ranging ticks every 10 m. The paint is a light grey and a deep
 * yellow, both well short of white, so the ship's own floodlights and the
 * pad's do not wash the markings out. The number is a separate lit decal.
 */
export function padPixels(R: number, px = 1024, seed = 5): Pixels {
  const data = new Uint8Array(px * px * 4);
  const E = R + 1, M = (2 * E) / px;
  const tone = field([64, 64], 0.125, 4, seed);
  const PAINT = [0.56, 0.55, 0.52], YEL = [0.6, 0.47, 0.13];
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      const x = (i + 0.5) * M - E, y = (j + 0.5) * M - E; // east, north
      const r = Math.sqrt(x * x + y * y);
      const n = tone(x + 64, y + 64);
      let v = 0.34 * (0.85 + 0.3 * n);
      // Sintered slabs, 8 m, with joints.
      const sx = x + 1000, sy = y + 1000, fx = sx - Math.floor(sx / 8) * 8, fy = sy - Math.floor(sy / 8) * 8;
      if (fx < 0.08 || fx > 7.92 || fy < 0.08 || fy > 7.92) v *= 0.8;
      v *= 0.97 + 0.06 * hash3(Math.floor(sx / 8), Math.floor(sy / 8), 0, seed);
      // Scorch, darkest at the middle.
      v *= 1 - 0.55 * clamp01(1 - r / (0.45 * R)) ** 1.5;
      let c = [v, v * 0.99, v * 0.97];
      if (Math.abs(r - (R - 3)) < 1) c = PAINT; // edge of the flat
      else if (Math.abs(r - 0.72 * R) < 1.25) c = YEL; // touchdown limit
      else if (Math.abs(r - 0.42 * R) < 0.75) c = PAINT;
      else if (Math.abs(r - 0.16 * R) < 0.6) c = YEL;
      const arm = 0.42 * R, ax = Math.abs(x), ay = Math.abs(y);
      if ((ax < 1.5 && ay < arm) || (ay < 1.5 && ax < arm)) c = PAINT;
      // Ranging ticks every 10 m along the cross's lines, out to the edge; longer at 50 m.
      if (ax < 4 || ay < 4) {
        for (let w = 0; w < 2; w++) {
          const a = w ? ay : ax, b = w ? ax : ay;
          const d = Math.round(a / 10) * 10;
          if (d >= 10 && d < R - 5 && Math.abs(a - d) < 0.4 && b < (d % 50 === 0 ? 4 : 2)) c = PAINT;
        }
      }
      const q = 4 * (j * px + i);
      for (let k = 0; k < 3; k++) data[q + k] = Math.round(clamp01(c[k]) * 255);
      data[q + 3] = 255;
    }
  }
  return { width: px, height: px, data };
}

export interface ApronSpec {
  /** Radius of the graded apron, m. */
  apron: number;
  /** Ground colour, display values 0..1. */
  ground: [number, number, number];
  pads: { east: number; north: number; radius: number }[];
  /** Polylines of rover track (east, north), m. */
  tracks: [number, number][][];
  /** Kind of base, for its wear: ore-dark ground by a mine's rail, frost-pale ground at an ice works. */
  kind?: string;
  seed: number;
}

/**
 * The apron, `px` square over 2 x apron metres (2 m a pixel at Midbay), row 0 at the south: the
 * ground colour with patches of lighter and darker regolith, twin rover
 * tracks, blast-darkened rings round each pad, wear by kind, and an edge that
 * fades into the plain ground colour.
 */
export function apronPixels(s: ApronSpec, px = 1536): Pixels {
  const A = s.apron, M = (2 * A) / px;
  const shade = new Float32Array(px * px).fill(1);
  const patch = field([4096, 4096], 1 / 128, 3, s.seed);
  const at = (x: number, y: number) => {
    const i = Math.floor((x + A) / M), j = Math.floor((y + A) / M);
    return i >= 0 && j >= 0 && i < px && j < px ? j * px + i : -1;
  };
  // Tracks: twin ruts 0.9 m wide, 2.4 m apart, stamped segment by segment.
  for (const line of s.tracks) {
    for (let k = 1; k < line.length; k++) {
      const [x0, y0] = line[k - 1], [x1, y1] = line[k];
      const len = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / len, uy = (y1 - y0) / len;
      for (let d = 0; d < len; d += M * 0.5) {
        for (const off of [-1.2, 1.2]) {
          for (let w = -0.45; w <= 0.45; w += M * 0.5) {
            const q = at(x0 + ux * d - uy * (off + w), y0 + uy * d + ux * (off + w));
            if (q >= 0) shade[q] = Math.min(shade[q], 0.8);
          }
        }
      }
    }
  }
  const data = new Uint8Array(px * px * 4);
  const [gr, gg, gb] = s.ground;
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      const x = (i + 0.5) * M - A, y = (j + 0.5) * M - A, r = Math.sqrt(x * x + y * y);
      let k = shade[j * px + i] * (0.88 + 0.24 * patch(x + 2048, y + 2048));
      let tr = 1, tg = 1, tb = 1;
      for (const p of s.pads) {
        const dx = x - p.east, dy = y - p.north, d2 = dx * dx + dy * dy, far = p.radius + 150;
        if (d2 >= far * far) continue;
        // Blast-darkened ground just outside each pad, thinning out over 150 m.
        const d = Math.sqrt(d2) - p.radius;
        if (d > 0) k *= 1 - 0.22 * (1 - d / 150) ** 2;
      }
      if (s.kind === 'mine' && y < -100 && y > -300 && x > 0 && x < 1400) { const f = 1 - Math.abs(y + 180) / 120; k *= 1 - 0.25 * clamp01(f); tr = 1.02; }
      if (s.kind === 'iceworks' && x < 150 && y < 150) { const f = clamp01(1 - Math.sqrt((x + 150) ** 2 + (y + 150) ** 2) / 300); k *= 1 + 0.18 * f; tb = 1 + 0.06 * f; }
      // Fade to the plain ground at the edge.
      const e = clamp01((r - 0.85 * A) / (0.15 * A));
      k = k * (1 - e) + e;
      const q = 4 * (j * px + i);
      data[q] = Math.round(clamp01(gr * k * tr) * 255);
      data[q + 1] = Math.round(clamp01(gg * k * tg) * 255);
      data[q + 2] = Math.round(clamp01(gb * k * tb) * 255);
      data[q + 3] = 255;
    }
  }
  return { width: px, height: px, data };
}
