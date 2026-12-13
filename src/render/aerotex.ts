// Pictures for the floating stations (render/aerostat.ts), as pure pixel
// functions (no canvas: checked numerically in the tests):
//
// - envelope fabric: one gore of a lifting-gas envelope, tileable, sized from
//   the envelope (its gore width): a coated fabric in a pale acid-proof
//   finish, made of strips seamed along the gore, panel joins across it, the
//   load tape down the gore's edge with its two rows of stitching, the odd
//   repair patch, and a faint crease relief for the coating's sheen;
// - deck plating: 16 m of a landing deck's top: extruded non-skid planks with
//   their joints staggered, flush tie-down points on a 4 m grid, drain slots,
//   scuffs and stains;
// - a landing spot's markings, as a see-through decal over the deck: the
//   spot's edge ring, the touchdown circle and an aiming cross, worn paint,
//   and exhaust soot darkest in the middle. Functional markings only, deep
//   yellow and light grey well short of white (a lander's own floodlights
//   would wash white paint out); the spot's number is a separate decal.
//
// The large-scale wear (streaks down an envelope, yellowing low down, soot)
// is not here: it goes in vertex colours over the whole model, so these small
// tiles never show as a repeat from afar.
import { field, hash3, paintSet, type Pixels, type SurfaceSet } from './structkit';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const fade = (t: number) => t * t * (3 - 2 * t);
const smooth = (e0: number, e1: number, v: number) => fade(clamp01((v - e0) / (e1 - e0)));
const mod = (a: number, n: number) => a - Math.floor(a / n) * n;

/**
 * One gore of envelope fabric, G metres square (G the gore's width at the
 * equator), `px` pixels square. u across the gore (the load tape at u = 0,
 * shared with the next gore at u = G), v along it. Tileable both ways.
 */
export function fabricSet(G: number, px = 512, seed = 71): SurfaceSet {
  const tape = Math.min(1.6, G * 0.03); // half the tape's width either side of the gore line
  const strip = G / Math.max(4, Math.round(G / 3)); // fabric strips about 3 m wide, along the gore
  const panel = G / Math.max(2, Math.round(G / 12)); // panel joins about 12 m apart, across it
  const crease = field([G, G], 0.25, 4, seed), mottle = field([G, G], 0.06, 3, seed + 5), fine = field([G, G], 2, 2, seed + 9);
  return paintSet(px, px, [G, G], (x, y, t) => {
    const n = crease(x, y), m = mottle(x, y);
    // The coated fabric: warm pale grey-white, a little mottled.
    let v = 0.86 * (0.97 + 0.05 * m);
    let r = v, g = v * 0.985, b = v * 0.94;
    let h = 0.03 * (n - 0.5) + 0.004 * fine(x, y); // slack between seams: soft creases
    let rough = 0.48 + 0.12 * n;
    // Strip seams along the gore: a narrow welded lap, a touch darker and raised.
    const ds = Math.abs(mod(x + strip / 2, strip) - strip / 2);
    if (ds < 0.06) { h += 0.006; r *= 0.96; g *= 0.96; b *= 0.955; rough += 0.05; }
    // Panel joins across the gore, staggered strip by strip.
    const sIdx = Math.floor(mod(x, G) / strip);
    const dp = Math.abs(mod(y + (sIdx % 2) * panel * 0.5 + panel / 2, panel) - panel / 2);
    if (dp < 0.05) { h += 0.004; r *= 0.97; g *= 0.97; b *= 0.96; }
    // The odd repair patch: a square of newer, brighter coating with a darker welded edge.
    const pi = Math.floor(x / 6), pj = Math.floor(y / 6), np = Math.round(G / 6);
    if (hash3(mod(pi, np), mod(pj, np), 3, seed) > 0.93) {
      const cx = (pi + 0.5) * 6, cy = (pj + 0.5) * 6, half = 1 + 1.2 * hash3(pi, pj, 4, seed);
      const dx = Math.abs(x - cx), dy = Math.abs(y - cy);
      if (dx < half && dy < half && Math.abs(mod(x, G) - G / 2) < G / 2 - tape - 1) {
        const edge = half - Math.max(dx, dy) < 0.08;
        const k = edge ? 0.9 : 1.04;
        r *= k; g *= k; b *= edge ? 0.88 : 1.02; h += 0.005; rough -= 0.05;
      }
    }
    // The load tape down the gore line: a woven strap, greyer and warmer, raised, its stitching in two rows.
    const dt = Math.min(mod(x, G), G - mod(x, G));
    if (dt < tape) {
      v = 0.74 * (0.95 + 0.08 * m) * (0.97 + 0.06 * fine(x, y));
      r = v; g = v * 0.965; b = v * 0.86;
      h = 0.02 * smooth(tape, tape - 0.15, dt);
      rough = 0.7;
      // Stitching: two rows along the tape (too fine to draw stitch by stitch: a darker line each).
      for (const row of [tape * 0.3, tape * 0.75]) {
        if (Math.abs(dt - row) < 0.04) { r *= 0.8; g *= 0.8; b *= 0.78; h -= 0.003; }
      }
    } else if (dt < tape + 0.12) {
      // The fabric just beside the tape: pulled taut, a faint shadow line.
      r *= 0.93; g *= 0.93; b *= 0.92; h -= 0.004;
    }
    t.r = r; t.g = g; t.b = b; t.h = h; t.rough = rough; t.metal = 0;
  });
}

/**
 * A landing deck's top, 16 m square: extruded non-skid planks 0.5 m wide
 * running along x, joints staggered every 8 m, flush tie-down points every
 * 4 m, drain slots, scuffs and stains. Mid-dark grey.
 */
export function deckSet(px = 1024, seed = 81): SurfaceSet {
  const T = 16, W = 0.5;
  const stain = field([T, T], 0.25, 4, seed), grit = field([T, T], 8, 2, seed + 3), scuff = field([T, T], 1, 3, seed + 7);
  return paintSet(px, px, [T, T], (x, y, t) => {
    const row = Math.floor(y / W), fy = y - row * W;
    const off = (hash3(mod(row, T / W), 0, 1, seed) * 8) | 0; // each plank row's joints, at whole metres
    const fx = mod(x + off, 8);
    const tone = 0.95 + 0.1 * hash3(mod(row, T / W), Math.floor(mod(x + off, T) / 8), 2, seed);
    let v = 0.3 * tone * (0.92 + 0.16 * stain(x, y)) * (0.96 + 0.08 * grit(x, y));
    let h = 0.002 * grit(x, y);
    let rough = 0.82 + 0.1 * grit(x, y);
    // Plank edges: a narrow groove between planks; ribs along each plank for grip.
    if (fy < 0.012 || fy > W - 0.012) { v *= 0.55; h -= 0.012; }
    else h += 0.0015 * Math.cos((fy / 0.05) * 2 * Math.PI);
    // End joints.
    if (fx < 0.01 || fx > 7.99) { v *= 0.6; h -= 0.01; }
    // Scuffs: lighter where boots and trolleys wear the grit off.
    const s = scuff(x, y);
    if (s > 0.62) { v *= 1 + 0.5 * (s - 0.62); rough -= 0.15 * (s - 0.62); }
    let r = v, g = v * 0.99, b = v * 0.97;
    // Tie-down points every 4 m: a recessed steel cup 0.28 m across with a cross bar.
    const tx = mod(x, 4) - 2, ty = mod(y, 4) - 2, tr = Math.sqrt(tx * tx + ty * ty);
    if (tr < 0.14) {
      const bar = Math.abs(tx) < 0.025 || Math.abs(ty) < 0.025;
      v = bar ? 0.42 : 0.12;
      r = v; g = v; b = v * 1.02;
      h = bar ? -0.01 : -0.04;
      rough = 0.5;
      t.metal = 0.6;
    } else if (tr < 0.17) { r *= 0.8; g *= 0.8; b *= 0.8; h -= 0.004; }
    // Drain slots across the planks, along y = 8 m.
    if (mod(y - 4.2, 8) < 0.1 && mod(x, 1) < 0.6 && mod(x, 4) > 0.6) { r = g = b = 0.05; h = -0.03; }
    // Oil and hydraulic stains: a few dark soft blotches.
    const ci = Math.floor(x / 4), cj = Math.floor(y / 4);
    if (hash3(mod(ci, 4), mod(cj, 4), 5, seed) > 0.8) {
      const cx = (ci + 0.3 + 0.4 * hash3(ci, cj, 6, seed)) * 4, cy = (cj + 0.3 + 0.4 * hash3(ci, cj, 7, seed)) * 4;
      const d = Math.hypot(x - cx, y - cy), rad = 0.3 + 0.6 * hash3(ci, cj, 8, seed);
      if (d < rad) { const k = 1 - 0.4 * smooth(rad, rad * 0.4, d); r *= k; g *= k; b *= k * 0.97; rough -= 0.25 * (1 - k); }
    }
    t.r = r; t.g = g; t.b = b; t.h = h; t.rough = rough;
    if (tr >= 0.14) t.metal = 0.05;
  });
}

/**
 * A landing spot's markings as a see-through decal, radius R m, `px` square,
 * covering R + 1 m each way of the middle (UV 0..1 across). Row 0 at -y.
 * Alpha is the paint's (and the soot's) coverage.
 */
export function spotPixels(R: number, px = 1024, seed = 91): Pixels {
  const data = new Uint8Array(px * px * 4);
  const E = R + 1, M = (2 * E) / px;
  const wear = field([64, 64], 0.5, 3, seed), soot = field([64, 64], 0.15, 4, seed + 1), chip = field([64, 64], 4, 2, seed + 2);
  const YEL = [0.6, 0.47, 0.13], GREY = [0.56, 0.55, 0.52];
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      const x = (i + 0.5) * M - E, y = (j + 0.5) * M - E, r = Math.sqrt(x * x + y * y);
      const a = Math.atan2(y, x);
      let paint: number[] | null = null;
      // The spot's edge: a ring 0.8 m wide just inside R, broken into 24 dashes with short gaps.
      if (Math.abs(r - (R - 0.6)) < 0.4 && mod(a / (2 * Math.PI) * 24, 1) < 0.86) paint = YEL;
      // Touchdown circle: where her feet should come down, a 0.3 m grey ring.
      else if (Math.abs(r - 0.55 * R) < 0.15) paint = GREY;
      // Aiming cross in the middle, 3 m arms, 0.3 m wide; a small gap at the very middle.
      else if (r > 0.6 && ((Math.abs(x) < 0.15 && Math.abs(y) < 3) || (Math.abs(y) < 0.15 && Math.abs(x) < 3))) paint = GREY;
      // Ranging ticks on the edge ring every 30 deg, 1.5 m inward.
      else if (r > R - 2.6 && r < R - 1) {
        const k = Math.round(a / (Math.PI / 6)) * (Math.PI / 6);
        if (Math.abs(a - k) * r < 0.15) paint = YEL;
      }
      // Soot from the drives: darkest in the middle, out to about half the spot, mottled.
      const sA = clamp01(0.75 * smooth(0.55 * R, 0.05 * R, r) * (0.55 + 0.6 * soot(x + 64, y + 64)));
      let c: number[], alpha: number;
      if (paint) {
        // Worn paint: thinner where feet and drives scour it; small chips to the deck beneath.
        const w = wear(x + 64, y + 64);
        alpha = clamp01(0.95 - 0.35 * w - (chip(x + 64, y + 64) > 0.78 ? 0.7 : 0));
        const k = 1 - 0.7 * sA;
        c = [paint[0] * k, paint[1] * k, paint[2] * k];
        alpha = Math.max(alpha, sA);
      } else {
        c = [0.05, 0.045, 0.04];
        alpha = sA;
      }
      if (r > E - 0.05) alpha = 0;
      const q = 4 * (j * px + i);
      for (let k = 0; k < 3; k++) data[q + k] = Math.round(clamp01(c[k]) * 255);
      data[q + 3] = Math.round(clamp01(alpha) * 255);
    }
  }
  return { width: px, height: px, data };
}
