import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { existsSync, readFileSync } from 'node:fs';
import { atlasUV, indirectionLayout, selectTiles, spherePoint, tileAt, uvOf, type TileInfo } from './tilemath';

const EARTH: TileInfo = {
  name: 'earth', width: 16384, height: 8192, tile: 1024, pad: 4, base: { w: 4096, h: 2048, file: 'base.jpg' },
  levels: [{ w: 8192, h: 4096, nx: 8, ny: 4 }, { w: 16384, h: 8192, nx: 16, ny: 8 }],
};
const PX = 2144; // device pixels a radian: 1000 CSS px high, 50 degree view, pixel ratio 2

/** The eye `alt` radii above (lat, lon) degrees, in the sphere's own axes. */
function eye(lat: number, lon: number, alt: number): [number, number, number] {
  const u = (lon + 180) / 360, v = (lat + 90) / 180;
  const p = spherePoint(u, v);
  return p.map((c) => c * (1 + alt)) as [number, number, number];
}

describe('sphere and texture coordinates', () => {
  it('uvOf undoes spherePoint', () => {
    for (const [u, v] of [[0.1, 0.2], [0.5, 0.5], [0.93, 0.77], [0.25, 0.01]]) {
      const [a, b] = uvOf(...spherePoint(u, v));
      expect(a).toBeCloseTo(u, 9);
      expect(b).toBeCloseTo(v, 9);
    }
  });
  it('the indirection table stacks the levels', () => {
    expect(indirectionLayout(EARTH)).toEqual({ offsets: [0, 4], width: 16, height: 12 });
  });
});

describe('tile selection', () => {
  it('none from far away (Earth from the Moon)', () => {
    expect(selectTiles(EARTH, eye(0, 0, 59), PX, 16)).toEqual([]);
  });
  it('a handful in low orbit, the finest level, the tile under the eye first', () => {
    const w = selectTiles(EARTH, eye(10, 20, 400 / 6371), PX, 16);
    expect(w.length).toBeGreaterThan(3);
    expect(w.length).toBeLessThanOrEqual(16);
    const under = tileAt(EARTH, 1, (20 + 180) / 360, (10 + 90) / 180).key;
    expect(w[0].key).toEqual(under);
    expect(w.filter((t) => t.key.l === 1).length).toBeGreaterThan(w.length / 2); // mostly full size; a few coarse ones round the edge
  });
  it('only the tiles round the eye when low over the ground', () => {
    const w = selectTiles(EARTH, eye(40, 100, 2 / 6371), PX, 16);
    const under = tileAt(EARTH, 1, (100 + 180) / 360, (40 + 90) / 180).key;
    expect(w[0].key).toEqual(under);
    for (const t of w) {
      if (t.key.l === 0) { expect(t.key.x).toBe(under.x >> 1); continue; }
      expect(Math.abs(t.key.y - under.y)).toBeLessThanOrEqual(1);
      expect(Math.min(Math.abs(t.key.x - under.x), 16 - Math.abs(t.key.x - under.x))).toBeLessThanOrEqual(1);
    }
  });
  it('across the date line: both edge columns', () => {
    const w = selectTiles(EARTH, eye(5, 179.9, 0.03), PX, 16);
    const xs = new Set(w.filter((t) => t.key.l === 1).map((t) => t.key.x));
    expect(xs.has(15)).toBe(true);
    expect(xs.has(0)).toBe(true);
  });
  it('near the north pole: the top row, many columns', () => {
    const w = selectTiles(EARTH, eye(89.5, 30, 0.05), PX, 16);
    expect(w.length).toBeGreaterThan(4);
    expect(w[0].key.y).toBe(0);
    expect(new Set(w.map((t) => t.key.x)).size).toBeGreaterThan(3);
  });
  it('at a middle distance the coarser level, and never more than the slots', () => {
    const w = selectTiles(EARTH, eye(0, 0, 3), PX, 9);
    expect(w.length).toBeGreaterThan(0);
    expect(w.length).toBeLessThanOrEqual(9);
    expect(w.every((t) => t.key.l === 0)).toBe(true);
  });
  it('a coarse tile all of whose finer tiles are wanted is left out', () => {
    const w = selectTiles(EARTH, eye(0, 0, 0.06), PX, 200);
    const ids = new Set(w.map((t) => `${t.key.l}/${t.key.x}_${t.key.y}`));
    for (const t of w.filter((t) => t.key.l === 0)) {
      const kids = [0, 1].flatMap((j) => [0, 1].map((i) => `1/${2 * t.key.x + i}_${2 * t.key.y + j}`));
      expect(kids.every((k) => ids.has(k))).toBe(false);
    }
  });
});

/** A 32k map (Mars and the Moon since the USGS mosaics: tools/tiles/build-big.mjs). */
const BIG: TileInfo = {
  name: 'mars', width: 32768, height: 16384, tile: 1024, pad: 4, base: { w: 4096, h: 2048, file: 'base.jpg' },
  levels: [{ w: 8192, h: 4096, nx: 8, ny: 4 }, { w: 16384, h: 8192, nx: 16, ny: 8 }, { w: 32768, h: 16384, nx: 32, ny: 16 }],
};

describe('a 32k map (three levels)', () => {
  it('the indirection table stacks three levels', () => {
    expect(indirectionLayout(BIG)).toEqual({ offsets: [0, 4, 12], width: 32, height: 28 });
  });
  it('trying only the children of tiles found picks what trying every tile picks', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let finest = 0;
    for (let k = 0; k < 120; k++) {
      const cam = eye(rnd() * 178 - 89, rnd() * 360 - 180, 10 ** (-3.5 + rnd() * 4));
      const a = selectTiles(BIG, cam, PX, 16), b = selectTiles(BIG, cam, PX, 16, 5, false);
      expect(a).toEqual(b);
      finest += a.filter((t) => t.key.l === 2).length;
    }
    expect(finest).toBeGreaterThan(100); // the 32k level is reached
  });
  it('low over the ground: the 32k tile under the eye first', () => {
    const w = selectTiles(BIG, eye(-5, -70, 20 / 3390), PX, 16);
    expect(w[0].key).toEqual(tileAt(BIG, 2, 110 / 360, 85 / 180).key);
  });
});

describe('the tile sets in public/textures/tiles', () => {
  // Every level of every info.json there has all its tiles (and no more levels than files).
  const root = 'public/textures/tiles';
  const names = JSON.parse(readFileSync('public/textures/ktx.json', 'utf8')).tiles as string[];
  for (const name of names) {
    it(name, () => {
      const info = JSON.parse(readFileSync(`${root}/${name}/info.json`, 'utf8')) as TileInfo;
      expect(info.width).toBe(info.levels[info.levels.length - 1].w);
      expect(info.levels[0].w).toBe(8192);
      info.levels.forEach((lv, i) => {
        expect(lv.w).toBe(8192 * 2 ** i);
        expect([lv.nx, lv.ny]).toEqual([lv.w / 1024, lv.h / 1024]);
        for (let y = 0; y < lv.ny; y++) for (let x = 0; x < lv.nx; x++) expect(existsSync(`${root}/${name}/L${i + 1}/${x}_${y}.jpg`)).toBe(true);
      });
      expect(existsSync(`${root}/${name}/L${info.levels.length + 1}`)).toBe(false);
    });
  }
  it('Mars and the Moon go to 32k', () => {
    for (const n of ['mars', 'moon']) expect(JSON.parse(readFileSync(`${root}/${n}/info.json`, 'utf8')).width).toBe(32768);
  });
});

// ---------------------------------------------------------------- indirection against direct sampling
// A small map, cut as tools/tiles/build.mjs cuts it (border wrapped east-west, edge rows at the poles),
// packed into an atlas as the GPU holds it (each tile flipped on upload, copied into its slot as it lies),
// sampled bilinearly as a GPU samples (row 0 at v = 0): the atlas through atlasUV must give what the whole
// map gives at the same (u, v), wrapped east-west.
describe('indirection maths', () => {
  const info: TileInfo = { name: 't', width: 128, height: 64, tile: 16, pad: 4, base: { w: 32, h: 16, file: '' }, levels: [{ w: 128, h: 64, nx: 8, ny: 4 }] };
  const W = 128, H = 64, T = 16, P = 4, S = T + 2 * P;
  // Image rows from the top, one channel.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const img = new Float32Array(W * H).map(() => rnd());
  const at = (x: number, y: number) => img[Math.min(H - 1, Math.max(0, y)) * W + (((x % W) + W) % W)];
  // The atlas: n x n slots; tile (x, y) goes into a slot by a shuffled order.
  const n = 6, A = S * n;
  const atlas = new Float32Array(A * A); // GPU rows: row 0 first
  const slotOf = new Map<string, [number, number]>();
  let k = 0;
  const order: [number, number][] = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) order.push([x, y]);
  order.sort(() => rnd() - 0.5);
  for (const [tx, ty] of order) {
    const sx = k % n, sy = Math.floor(k / n);
    k++;
    slotOf.set(`${tx}_${ty}`, [sx, sy]);
    for (let r = 0; r < S; r++) for (let c = 0; c < S; c++) {
      const v = at(tx * T + c - P, ty * T + r - P); // the stored tile's pixel (c, r), r from its top
      atlas[(sy * S + (S - 1 - r)) * A + sx * S + c] = v; // flipped on upload: its top row is the slot's last
    }
  }
  /** Bilinear on a GPU texture w x h at (s, t), rows from the bottom; `get` reads (column, GPU row). */
  const bilinear = (get: (c: number, r: number) => number, w: number, h: number, s: number, t: number) => {
    const x = s * w - 0.5, y = t * h - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const g = (c: number, r: number) => get(c, Math.min(h - 1, Math.max(0, r)));
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
  };
  const direct = (u: number, v: number) => bilinear((c, r) => at(c, H - 1 - r), W, H, u, v); // the whole map, wrapped east-west
  const viaAtlas = (u: number, v: number) => {
    const { key } = tileAt(info, 0, u, v);
    const [sx, sy] = slotOf.get(`${key.x}_${key.y}`)!;
    const [au, av] = atlasUV(info, 0, u, v, sx, sy, n);
    return bilinear((c, r) => atlas[r * A + Math.min(A - 1, Math.max(0, c))], A, A, au, av);
  };

  it('matches the whole map at 400 points, tile edges, the date line and the poles included', () => {
    const pts: [number, number][] = [];
    for (let i = 0; i < 300; i++) pts.push([rnd(), 0.02 + 0.96 * rnd()]);
    for (let i = 0; i <= 8; i++) for (const v of [0.3, 0.71]) pts.push([i / 8 - 1e-4, v], [i / 8 + 1e-4, v]); // tile edges east-west
    for (let j = 1; j < 4; j++) for (const u of [0.13, 0.6]) pts.push([u, j / 4 - 1e-4], [u, j / 4 + 1e-4]); // tile edges north-south
    for (const v of [0.2, 0.5, 0.8]) pts.push([1e-5, v], [1 - 1e-5, v], [0.5 / W, v], [1 - 0.5 / W, v]); // the date line
    for (const u of [0.1, 0.5, 0.9]) pts.push([u, 0.999], [u, 0.001], [u, 1], [u, 0]); // the poles
    let worst = 0;
    for (const [u, v] of pts) worst = Math.max(worst, Math.abs(viaAtlas(u >= 1 ? u - 1e-9 : u, v) - direct(u, v)));
    expect(pts.length).toBeGreaterThan(350);
    expect(worst).toBeLessThan(1e-6); // the same texels and weights: float rounding only
  });
});
