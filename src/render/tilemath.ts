// Tiled planet photographs: the maths, without three.js (render/planettiles.ts
// draws with it; tools/tiles/build.mjs cuts the tiles).
//
// A map W x H (equirectangular, x east from longitude -180, y down from the
// north edge) is kept as a whole-globe base (4096 wide, mipmapped) and, at
// each level l = 1..N (level N the full map, each coarser level half the
// size, level 1 8192 wide), as tiles of T x T pixels, stored with a border of
// `pad` pixels of their neighbours (wrapped east-west, the edge rows repeated
// at the poles). Tiles wanted are copied into slots of an atlas, S = T + 2 pad
// pixels square, n x n slots; an indirection table (one texel per tile, all
// levels stacked) says which slot holds a tile, and how far it has faded in.
//
// Texture coordinates follow three.js's sphere: u = 0..1 east from longitude
// -180, v = 1 at the north pole; a sampled texture's row r is at v = (r + 0.5) / height
// with row 0 the bottom of an uploaded picture (pictures are flipped on upload,
// and copied slot by slot as they lie on the GPU).

export interface TileLevel { w: number; h: number; nx: number; ny: number }
export interface TileInfo {
  name: string;
  width: number;
  height: number;
  tile: number;
  pad: number;
  base: { w: number; h: number; file: string };
  levels: TileLevel[];
  /** KTX2 copies of all the tiles are there too (tools/tiles/build.mjs --ktx; the base's is listed in textures/ktx.json). */
  ktx?: boolean;
}
/** A tile: level index (0 = coarsest stored level, i.e. the info's levels[0]), column, row. */
export interface TileKey { l: number; x: number; y: number }
export const tileId = (k: TileKey) => `${k.l}/${k.x}_${k.y}`;
/** Its file under the body's tile folder (levels numbered from 1 there). */
export const tileFile = (k: TileKey, ext: 'jpg' | 'ktx2' = 'jpg') => `L${k.l + 1}/${k.x}_${k.y}.${ext}`;

/** Rows of the indirection table before each level, and its size. */
export function indirectionLayout(info: TileInfo): { offsets: number[]; width: number; height: number } {
  const offsets: number[] = [];
  let h = 0;
  for (const lv of info.levels) { offsets.push(h); h += lv.ny; }
  return { offsets, width: Math.max(...info.levels.map((l) => l.nx)), height: h };
}

/** The tile of level `l` under (u, v), and the place in its stored (padded) picture, pixels from its top left. */
export function tileAt(info: TileInfo, l: number, u: number, v: number): { key: TileKey; lx: number; ly: number } {
  const lv = info.levels[l], T = info.tile;
  const X = u * lv.w, Y = (1 - v) * lv.h;
  const x = Math.min(lv.nx - 1, Math.max(0, Math.floor(X / T)));
  const y = Math.min(lv.ny - 1, Math.max(0, Math.floor(Y / T)));
  return { key: { l, x, y }, lx: X - x * T + info.pad, ly: Y - y * T + info.pad };
}

/**
 * Atlas texture coordinates of (u, v) at level `l`, the tile being in slot
 * (sx, sy) of an atlas `slots` slots across. The shader (planettiles.ts) does
 * the same sums.
 */
export function atlasUV(info: TileInfo, l: number, u: number, v: number, sx: number, sy: number, slots: number): [number, number] {
  const S = info.tile + 2 * info.pad, A = S * slots;
  const { lx, ly } = tileAt(info, l, u, v);
  return [(sx * S + lx) / A, (sy * S + S - ly) / A];
}

/** Point on the unit sphere at (u, v), as three.js's SphereGeometry places it. */
export function spherePoint(u: number, v: number): [number, number, number] {
  const th = (1 - v) * Math.PI, ph = u * 2 * Math.PI;
  return [-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th)];
}

/** (u, v) of a direction (any length) in the sphere's own axes. */
export function uvOf(x: number, y: number, z: number): [number, number] {
  const r = Math.hypot(x, y, z);
  const th = Math.acos(Math.max(-1, Math.min(1, y / r)));
  let ph = Math.atan2(z, -x);
  if (ph < 0) ph += 2 * Math.PI;
  return [ph / (2 * Math.PI), 1 - th / Math.PI];
}

export interface Wanted { key: TileKey; /** Screen pixels a texel of it covers at its nearest visible point (bigger: more wanted). */ score: number }

/** A tile is wanted while its texels are at least this many pixels on screen (2^-1.25: the shader fades it out by then). */
export const WANT_PX = 2 ** -1.25;

/**
 * Tiles wanted for an eye at `cam` (the sphere's own axes, in units of its
 * radius), with `pxPerRad` screen pixels a radian: those above the horizon
 * whose texels cover at least WANT_PX pixels at their nearest point, finest
 * first where both a tile and all four of its finer tiles are wanted (the
 * coarse one is then left out), most wanted first, at most `slots`.
 * None when far.
 *
 * Below the coarsest level only the children of tiles found at the level
 * above are tried (`prune`; a tile's texels are twice its children's over
 * ground at least as near, so a wanted child has a wanted parent): a 32k map
 * has 512 tiles at its finest level, and only a few dozen are looked at.
 */
export function selectTiles(info: TileInfo, cam: [number, number, number], pxPerRad: number, slots: number, grid = 5, prune = true): Wanted[] {
  const [cx, cy, cz] = cam;
  const cr = Math.hypot(cx, cy, cz);
  const alt = Math.max(1e-9, cr - 1);
  const N = info.levels.length;
  // Texel of level l, radians of arc (north-south; east-west it is no larger).
  const texel = (l: number) => Math.PI / info.levels[l].h;
  if ((texel(0) / alt) * pxPerRad < WANT_PX) return []; // the coarsest stored level is not wanted even straight below
  const [su, sv] = uvOf(cx, cy, cz);
  const found = new Map<string, Wanted>();
  for (let l = 0; l < N; l++) {
    const lv = info.levels[l], T = info.tile;
    if ((texel(l) / alt) * pxPerRad < WANT_PX) continue; // not even straight below
    // Each tile tried (every tile at the coarsest level, then the children of those found): its nearest point
    // above the horizon, from a grid over it and its point nearest the sub-eye point.
    for (let y = 0; y < lv.ny; y++) for (let x = 0; x < lv.nx; x++) {
      if (prune && l > 0 && !found.has(tileId({ l: l - 1, x: x >> 1, y: y >> 1 }))) continue;
      let best = Infinity;
      const u0 = (x * T) / lv.w, v0 = 1 - ((y + 1) * T) / lv.h, du = T / lv.w, dv = T / lv.h;
      const test = (u: number, v: number) => {
        const [px, py, pz] = spherePoint(u, v);
        if (px * cx + py * cy + pz * cz <= 1) return; // below the horizon
        const d = Math.hypot(cx - px, cy - py, cz - pz);
        if (d < best) best = d;
      };
      for (let i = 0; i < grid; i++) for (let j = 0; j < grid; j++) test(u0 + (du * i) / (grid - 1), v0 + (dv * j) / (grid - 1));
      // The point of the tile nearest the sub-eye point in (u, v), across the date line too.
      let cu = su;
      for (const k of [su - 1, su + 1]) if (Math.abs(k - (u0 + du / 2)) < Math.abs(cu - (u0 + du / 2))) cu = k;
      test(Math.min(u0 + du, Math.max(u0, cu)), Math.min(v0 + dv, Math.max(v0, sv)));
      if (best === Infinity) continue;
      const score = (texel(l) / best) * pxPerRad;
      if (score >= WANT_PX) found.set(tileId({ l, x, y }), { key: { l, x, y }, score });
    }
  }
  // A coarse tile all four of whose finer tiles are wanted is covered by them.
  const out: Wanted[] = [];
  for (const w of found.values()) {
    const { l, x, y } = w.key;
    if (l + 1 < N) {
      let all = true;
      for (let j = 0; j < 2 && all; j++) for (let i = 0; i < 2 && all; i++) all = found.has(tileId({ l: l + 1, x: 2 * x + i, y: 2 * y + j }));
      if (all) continue;
    }
    out.push(w);
  }
  // Most wanted first: by the pixels a full-size texel covers there (the same for a tile and the finer ones over
  // the same ground), the finer level first where equal; coarse tiles round the edge of the fine ones go first when slots run short.
  const key = (w: Wanted) => w.score / 2 ** (N - 1 - w.key.l);
  out.sort((a, b) => key(b) - key(a) || b.key.l - a.key.l);
  return out.slice(0, slots);
}
