// The paint and metal of the hardware under the ice (docs/oceans.md stage
// O6): one surface for the smack, the bell and the under-ice station, drawn
// by the underwater scene's lamp-lit material (render/underwater.ts, its
// 'hull' material calls hullSurface for the albedo, a height for the bump
// and the specular strength). Per vertex the models carry:
//   color  the base colour (worn white paint, grey, dark titanium, safety yellow),
//   uv     metres over the surface,
//   pnl    (panel width, panel height, wear 0..1, style),
// style 0: plain painted or bare metal (no panels: pipes, rails, frames);
//       1: painted plating in panels, with seams and rivet rows, chips and stains;
//       2: deck grating (bars over a dark gap);
//       3: bare titanium in welded plates (pressure hull, the bow cap).
// Wear is a baked tiling texture (bakeWear: large grime, paint chips, rust
// streaks running down from the seams, fine mottle), sampled in metres; the
// streaks run down the model's own z (its up). Panels, seams and rivets are
// analytic (sharp at any range). paintAt is the CPU twin, for the software
// previews (render/ocean/preview.ts).
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import { hash01, sampleTile } from '../watermath';
import { textureBytes, type MemEntry } from '../membudget';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
const { attribute, float, floor, fract, fwidth, length, max, min, mix, mod, positionLocal, sin, smoothstep, step, texture, vec2, vec3, dot } = TSL as any;

/** Styles (pnl.w). */
export const STYLE = { plain: 0, panels: 1, grating: 2, titanium: 3 } as const;
/** The wear texture's tile, m. */
export const WEAR_TILE = 8;
/** Stain colour: rust and silt, brown-grey. */
const STAIN: [number, number, number] = [0.36, 0.29, 0.22];
const PRIMER: [number, number, number] = [0.33, 0.34, 0.35];

const wrapI = (i: number, n: number) => ((i % n) + n) % n;
function tileNoise(x: number, y: number, px: number, py: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number) => hash01(wrapI(i, px), wrapI(j, py), s);
  const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function tileFbm(x: number, y: number, px: number, py: number, s: number, oct: number): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let o = 0; o < oct; o++) {
    sum += amp * tileNoise(x * f, y * f, px * f, py * f, s + o * 17);
    norm += amp; amp *= 0.5; f *= 2;
  }
  return sum / norm;
}
const sm = (e0: number, e1: number, x: number) => {
  const u = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return u * u * (3 - 2 * u);
};

/**
 * One tile of wear (RGBA 0..255, n x n, WEAR_TILE m): R large grime (0..1),
 * G paint chips (1 where the paint is off), B streaks (fast across, slow
 * down the tile's v, so sampled at (u, z) they run down), A fine mottle.
 */
export function bakeWear(n: number, seed = 5): Uint8Array {
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n, v = y / n;
      const grime = sm(0.35, 0.75, tileFbm(u * 4, v * 4, 4, 4, seed, 4));
      const cn = tileFbm(u * 48, v * 48, 48, 48, seed + 30, 3);
      const chipZone = sm(0.5, 0.7, tileFbm(u * 6, v * 6, 6, 6, seed + 40, 2));
      const chip = sm(0.6, 0.68, cn) * chipZone;
      // Streaks: thin across (96 cells), long down (3 cells), switched on and off in patches.
      const s1 = tileFbm(u * 96, v * 3, 96, 3, seed + 50, 2);
      const s2 = tileFbm(u * 40, v * 2, 40, 2, seed + 60, 2);
      const gate = sm(0.4, 0.7, tileFbm(u * 5, v * 2, 5, 2, seed + 70, 2));
      const streak = Math.min(1, (sm(0.5, 0.8, s1) * 0.7 + sm(0.55, 0.8, s2) * 0.5) * gate);
      const mottle = tileFbm(u * 128, v * 128, 128, 128, seed + 80, 2);
      const k = (y * n + x) * 4;
      out[k] = Math.round(255 * grime); out[k + 1] = Math.round(255 * chip); out[k + 2] = Math.round(255 * streak); out[k + 3] = Math.round(255 * mottle);
    }
  }
  return out;
}

export const WEAR_PX = 512;
/** The wear texture as a memory-budget entry (main.ts registers it with the underwater scene; counted, never evicted). */
export const WEAR_MEM: MemEntry = { name: 'paint:ocean-wear', owner: 'ocean', kind: 'paint', bytes: textureBytes(WEAR_PX, WEAR_PX), resident: true, loadAt: 0 };
let wearData: Uint8Array | null = null;
/** The baked wear (shared by the GPU texture and the previews). */
export function wearPixels(): Uint8Array {
  return (wearData ??= bakeWear(WEAR_PX));
}
let wearTex: THREE.DataTexture | null = null;
export function wearTexture(): THREE.DataTexture {
  if (wearTex) return wearTex;
  const t = new THREE.DataTexture(wearPixels(), WEAR_PX, WEAR_PX, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return (wearTex = t);
}

/** Rivet rows: this far in from a seam (m), this far apart along it (m), this big (m radius). */
const RIVET = { inset: 0.07, pitch: 0.2, r: 0.017 };
const SEAM = { half: 0.012, soft: 0.022 };

const hashCPU = (x: number, y: number) => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
};
const fr = (x: number) => x - Math.floor(x);

export interface PaintOut { alb: [number, number, number]; H: number; spec: number }

/** The CPU twin of hullSurface (no anti-aliasing): base colour, uv (m), pnl, the model's z (m). */
export function paintAt(base: [number, number, number], u: number, v: number, pnl: [number, number, number, number], z: number, wear = wearPixels()): PaintOut {
  const [pw, ph, w, style] = pnl;
  const panelled = style > 0.5 && style < 1.5, ti = style > 2.5, grate = style > 1.5 && style < 2.5;
  let tone = 1, seam = 0, rivet = 0, H = 0;
  if ((panelled || ti) && pw > 0 && ph > 0) {
    const cx = u / pw, cy = v / ph, fx = fr(cx), fy = fr(cy);
    const dx = Math.min(fx, 1 - fx) * pw, dy = Math.min(fy, 1 - fy) * ph, ds = Math.min(dx, dy);
    seam = 1 - sm(SEAM.half, SEAM.half + SEAM.soft, ds);
    tone = 0.93 + 0.1 * hashCPU(Math.floor(cx), Math.floor(cy));
    if (panelled) {
      const r1 = Math.hypot(fr(u / RIVET.pitch) * RIVET.pitch - RIVET.pitch / 2, dy - RIVET.inset);
      const r2 = Math.hypot(fr(v / RIVET.pitch) * RIVET.pitch - RIVET.pitch / 2, dx - RIVET.inset);
      rivet = 1 - sm(RIVET.r * 0.6, RIVET.r, Math.min(r1, r2));
    }
    H = -seam * 0.006 + rivet * 0.008;
  }
  let alb: [number, number, number] = [base[0] * tone * (1 - 0.5 * seam), base[1] * tone * (1 - 0.5 * seam), base[2] * tone * (1 - 0.5 * seam)];
  if (grate) {
    const bar = Math.max(fr(u / 0.05) < 0.32 ? 1 : 0, fr(v / 0.2) < 0.1 ? 1 : 0);
    alb = alb.map((c) => c * (0.08 + 0.92 * bar)) as typeof alb;
    H = bar * 0.02;
  }
  const g = sampleTile(wear, WEAR_PX, u / WEAR_TILE, v / WEAR_TILE, 0);
  const chips = sampleTile(wear, WEAR_PX, u / WEAR_TILE, v / WEAR_TILE, 1);
  const mottle = sampleTile(wear, WEAR_PX, u / WEAR_TILE, v / WEAR_TILE, 3);
  const st = sampleTile(wear, WEAR_PX, u / WEAR_TILE, z / WEAR_TILE, 2);
  const dirt = Math.min(1, w * (0.3 * g + 0.6 * st + 0.35 * seam));
  const chip = panelled ? w * chips : 0;
  for (let c = 0; c < 3; c++) {
    alb[c] = alb[c] + (STAIN[c] * (0.35 + 0.65 * base[c]) - alb[c]) * dirt;
    alb[c] = alb[c] + (PRIMER[c] - alb[c]) * chip;
    alb[c] *= 0.9 + 0.2 * mottle;
  }
  const spec = ti ? 0.35 : grate ? 0.08 : panelled ? 0.14 * (1 - dirt) + 0.04 : 0.2;
  return { alb, H, spec };
}

/**
 * The GPU's paint (TSL): reads the model's color, uv and pnl attributes and
 * its local position; returns the albedo, a height towards the eye's side (m)
 * for the bump, and the specular strength.
 */
export function hullSurface(): { alb: N; H: N; spec: N } {
  const W = texture(wearTexture());
  const base = attribute('color', 'vec3');
  const uv = attribute('uv', 'vec2');
  const pnl = attribute('pnl', 'vec4');
  const style = pnl.w;
  const panelled = step(0.5, style).mul(step(style, 1.5));
  const ti = step(2.5, style);
  const grate = step(1.5, style).mul(step(style, 2.5));
  const pw = max(pnl.x, 1e-3), ph = max(pnl.y, 1e-3);
  const hasPanels = max(panelled, ti).mul(step(1e-3, pnl.x));
  const c = uv.div(vec2(pw, ph));
  const f = fract(c);
  const dx = min(f.x, float(1).sub(f.x)).mul(pw), dy = min(f.y, float(1).sub(f.y)).mul(ph);
  const ds = min(dx, dy);
  const aa = fwidth(ds).mul(0.7);
  const seam = float(1).sub(smoothstep(float(SEAM.half).sub(aa), aa.add(SEAM.half + SEAM.soft), ds)).mul(hasPanels);
  const id = floor(c);
  const hs = fract(sin(dot(id, vec2(12.9898, 78.233))).mul(43758.5453));
  const tone = mix(float(1), hs.mul(0.1).add(0.93), hasPanels);
  const P = RIVET.pitch;
  const r1 = length(vec2(mod(uv.x, P).sub(P / 2), dy.sub(RIVET.inset)));
  const r2 = length(vec2(mod(uv.y, P).sub(P / 2), dx.sub(RIVET.inset)));
  const rr = min(r1, r2);
  const raa = fwidth(rr).mul(0.7);
  const rivet = float(1).sub(smoothstep(float(RIVET.r * 0.6).sub(raa), raa.add(RIVET.r), rr)).mul(panelled).mul(step(1e-3, pnl.x));
  const bar = max(step(fract(uv.x.div(0.05)), 0.32), step(fract(uv.y.div(0.2)), 0.1));
  const grateK = mix(float(1), bar.mul(0.92).add(0.08), grate);
  let alb: N = base.mul(tone).mul(float(1).sub(seam.mul(0.5))).mul(grateK);
  const H = seam.mul(-0.006).add(rivet.mul(0.008)).add(bar.mul(0.02).mul(grate));
  const s = W.sample(uv.div(WEAR_TILE));
  const st = W.sample(vec2(uv.x, positionLocal.z).div(WEAR_TILE)).z;
  const w = pnl.z;
  const dirt = min(w.mul(s.x.mul(0.3).add(st.mul(0.6)).add(seam.mul(0.35))), 1);
  const chip = w.mul(s.y).mul(panelled);
  const stain = vec3(...STAIN).mul(base.mul(0.65).add(0.35));
  alb = mix(alb, stain, dirt);
  alb = mix(alb, vec3(...PRIMER), chip);
  alb = alb.mul(s.w.mul(0.2).add(0.9));
  const spec = mix(mix(mix(float(0.2), float(0.14).mul(float(1).sub(dirt)).add(0.04), panelled), float(0.08), grate), float(0.35), ti);
  return { alb, H, spec };
}
