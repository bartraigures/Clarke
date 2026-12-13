// Shadows, stage 2: the ground shadowing itself (crater rims, hills, the
// patch's relief), so the terminator is black and sharp as on the real Moon.
//
// HEIGHTFIELD CEILINGS, NOT A SHADOW MAP
//   A shadow map cannot hold 41 km of ground at metre-scale texels. Instead,
//   on the CPU, for the present sun, each texel of a grid laid over the
//   terrain patch gets the height of the "light ceiling" above it: the lowest
//   height at which the sun's ray through that point clears all the ground
//   towards the sun,
//       H(p) = max over s > 0 of  h(p + s a) - s tan e,
//   a the sun's azimuth (unit, in the ground's axes), e its elevation. A point
//   at height z is in shadow if z < H. The grid is laid ALONG the sun's
//   azimuth (rows run towards the sun), so H comes from one sweep per row
//   (sweepCeilings), each texel from the one sunward of it:
//       H(i) = max(h(i+1), H(i+1)) - cell tan e,
//   and with it D, the distance to whatever sets the ceiling, which gives the
//   Sun's real penumbra (its angular diameter times D: a 200 m rim 3 km off
//   blurs its shadow's edge by 28 m on the Moon; a boulder's by nothing).
//   Heights h are the terrain patch's own triangles, rasterised (the highest
//   surface in each texel: the skirts hang under it) in the patch's own axes
//   (x east, y north, z up from the ground under its centre), so the Moon's
//   curve over the patch is in them and the sun's ray is a straight line.
//
// CASCADES
//   Two grids (TERRAIN_CASCADES): a fine one (4-8 m texels, a few km) round
//   the eye, and a coarse one (84 m texels) over the whole 41 km patch. The
//   coarse is swept first; the fine one's sunward edge starts from the coarse
//   ceilings there, so a ridge 15 km off still shades the ground under the
//   eye. The shader takes the finest grid holding the point, blending the
//   two across a band at the fine grid's edge.
//
// WHEN THEY ARE MADE
//   A generator (TerrainShadows.update spends a few ms a frame): rasterising
//   when the patch, the eye's window or the sun's azimuth (> 0.2 deg) change;
//   only the sweep (a few ms) when just the sun's elevation moves (> 0.03
//   deg). The grids keep the frame they were made in (the patch centre's lat,
//   lon and radius), placed each frame by main.ts, so they stay right while a
//   new patch is built and until they are remade for it.
//
// RECEIVING
//   TerrainShadows.node: the share of direct sunlight reaching a fragment
//   (fill .. 1), for the Sun light's shadow node (main.ts multiplies it with
//   the ship's and the casters' maps). The terrain itself, rocks, bases, the
//   ship: anything with receiveShadow, while the grids are on.
//
// COST
//   GPU: 4 fetches a fragment (8 in the blend band), RG32F, on receivers only.
//   CPU: about 10-30 ms of rasterising and sweeping, spread over frames, when
//   the patch or the sun's azimuth changes; a few ms for elevation alone.
//
// Units: metres.
import * as THREE from 'three/webgpu';
import { Fn, If, clamp, float, floor, max, mix, positionWorld, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';

/** A grid: texels a side and metres a texel. */
export interface CascadeSpec {
  size: number;
  cell: number;
  /**
   * Ground this many texels sunward and nearer is left out of a texel's
   * ceiling: a grid this coarse cannot say whether a slope that near shades
   * the point (the lighting's own N.L does), and leaving it in made rows of
   * false shadow along the sun.
   */
  skip: number;
  /** Heights rasterised at this many samples a texel a side and averaged (no aliasing of small craters into stripes). */
  ss: number;
}
export type TerrainQuality = 'low' | 'medium' | 'high';
/** Fine (round the eye) then coarse (the whole patch, 41 km). */
export const TERRAIN_CASCADES: Record<TerrainQuality, readonly CascadeSpec[]> = {
  low: [{ size: 256, cell: 20, skip: 2, ss: 1 }, { size: 256, cell: 168, skip: 2, ss: 3 }],
  medium: [{ size: 512, cell: 8, skip: 2, ss: 1 }, { size: 512, cell: 84, skip: 2, ss: 2 }],
  high: [{ size: 1024, cell: 4, skip: 3, ss: 1 }, { size: 512, cell: 84, skip: 2, ss: 2 }],
};
/**
 * A ceiling is only known to about the drop of the sun's ray over a texel:
 * this share of it widens every shadow's edge (smooth, not stepped, from
 * texel to texel).
 */
export const SOFT = 0.5;
/** No ground here: an empty texel's height and ceiling. */
export const NO_GROUND = -1e9;
/** Distance stand-in where nothing sets the ceiling. */
export const NO_DIST = 1e9;
/** Remake the grids when the sun's azimuth (in their frame) moves this far, rad; sweep again when its elevation does. */
export const AZIMUTH_STEP = (0.2 * Math.PI) / 180;
export const ELEVATION_STEP = (0.03 * Math.PI) / 180;
/** Remake the fine grid when the eye is this share of its width from its centre. */
export const RECENTRE = 0.2;
/** Width of the band at the fine grid's edge where it hands over to the coarse, texels. */
export const BLEND_TEXELS = 24;
/** Margin at a grid's edge never read, texels. */
export const EDGE_TEXELS = 2;

/** A grid laid in a frame along the sun's azimuth: its centre (u, v) in the sun-aligned axes. */
export interface Grid {
  size: number;
  cell: number;
  /** Centre, sun-aligned axes (u towards the sun's azimuth, v to its left), m. */
  cu: number;
  cv: number;
  /** cos and sin of the sun's azimuth (from x east towards y north). */
  ca: number;
  sa: number;
  /** As CascadeSpec (1 if not given). */
  skip?: number;
  ss?: number;
}

/** Frame (x, y) to the grid's continuous texel coordinates (texel i spans [i, i + 1)). */
export function toGrid(g: Grid, x: number, y: number): [number, number] {
  const u = x * g.ca + y * g.sa, v = -x * g.sa + y * g.ca;
  return [(u - g.cu) / g.cell + g.size / 2, (v - g.cv) / g.cell + g.size / 2];
}

/**
 * The highest surface of a triangle mesh in each texel of a grid (frame
 * positions x, y, z, m; indexed triangles), at texel centres; NO_GROUND where
 * none. A generator yielding every `chunk` triangles.
 */
export function* rasterJob(positions: ArrayLike<number>, indices: ArrayLike<number>, g: Grid, out?: Float32Array, chunk = 1500): Generator<void, Float32Array, void> {
  const N = g.size, h = out ?? new Float32Array(N * N);
  h.fill(NO_GROUND);
  const gx = new Float64Array(3), gy = new Float64Array(3), gz = new Float64Array(3);
  let work = 0; // texels looked at since the last pause (big triangles cost more than small)
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const i = indices[t + k];
      const [a, b] = toGrid(g, positions[3 * i], positions[3 * i + 1]);
      gx[k] = a; gy[k] = b; gz[k] = positions[3 * i + 2];
    }
    const x0 = Math.max(0, Math.ceil(Math.min(gx[0], gx[1], gx[2]) - 0.5)), x1 = Math.min(N - 1, Math.floor(Math.max(gx[0], gx[1], gx[2]) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(gy[0], gy[1], gy[2]) - 0.5)), y1 = Math.min(N - 1, Math.floor(Math.max(gy[0], gy[1], gy[2]) - 0.5));
    if (x0 <= x1 && y0 <= y1) {
      const area = (gx[1] - gx[0]) * (gy[2] - gy[0]) - (gx[2] - gx[0]) * (gy[1] - gy[0]);
      if (Math.abs(area) > 1e-12) {
        const inv = 1 / area;
        for (let y = y0; y <= y1; y++) {
          const py = y + 0.5;
          for (let x = x0; x <= x1; x++) {
            const px = x + 0.5;
            const w0 = ((gx[1] - px) * (gy[2] - py) - (gx[2] - px) * (gy[1] - py)) * inv;
            const w1 = ((gx[2] - px) * (gy[0] - py) - (gx[0] - px) * (gy[2] - py)) * inv;
            const w2 = 1 - w0 - w1;
            if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
            const z = w0 * gz[0] + w1 * gz[1] + w2 * gz[2], k = y * N + x;
            if (z > h[k]) h[k] = z;
          }
        }
      }
    }
    work += 8;
    if (x0 <= x1 && y0 <= y1) work += (x1 - x0 + 1) * (y1 - y0 + 1);
    if (work > 25 * chunk * 8) {
      work = 0;
      yield;
    }
  }
  return h;
}

let ssScratch: Float32Array | null = null;
/** rasterJob at `g.ss` samples a texel a side, averaged over the samples with ground. */
export function* rasterSSJob(positions: ArrayLike<number>, indices: ArrayLike<number>, g: Grid, out?: Float32Array, chunk = 1500): Generator<void, Float32Array, void> {
  const ss = Math.max(1, Math.round(g.ss ?? 1)), N = g.size, h = out ?? new Float32Array(N * N);
  if (ss === 1) return yield* rasterJob(positions, indices, g, h, chunk);
  const M = N * ss;
  if (!ssScratch || ssScratch.length !== M * M) ssScratch = new Float32Array(M * M);
  const fine = yield* rasterJob(positions, indices, { ...g, size: M, cell: g.cell / ss, ss: 1 }, ssScratch, chunk);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      let sum = 0, n = 0;
      for (let b = 0; b < ss; b++)
        for (let a = 0; a < ss; a++) {
          const v = fine[(j * ss + b) * M + i * ss + a];
          if (v > NO_GROUND / 2) {
            sum += v;
            n++;
          }
        }
      h[j * N + i] = n ? sum / n : NO_GROUND;
    }
    if ((j & 63) === 63) yield;
  }
  return h;
}

/** Synchronous rasterJob. */
export function rasterHeights(positions: ArrayLike<number>, indices: ArrayLike<number>, g: Grid, out?: Float32Array): Float32Array {
  const job = rasterJob(positions, indices, g, out, Infinity);
  let r = job.next();
  while (!r.done) r = job.next();
  return r.value;
}

/**
 * Light ceilings (H) and their distances (D) over a grid of heights `h`, for
 * a sun `tanE` (tangent of its elevation) along +i. `edge(j)` gives the
 * ceiling, its distance and the ground height one texel sunward of the
 * grid's last column in row j (from a coarser grid). Into `H` and `D` (RG interleaved when
 * `rg` is given: [H, D] per texel). Rows j0 to j1 (all by default).
 */
export function sweepCeilings(h: Float32Array, g: Grid, tanE: number, rg: Float32Array, edge?: (j: number) => [number, number, number], j0 = 0, j1 = g.size): Float32Array {
  const N = g.size, dz = g.cell * tanE, c = g.cell, skip = Math.max(1, g.skip ?? 1);
  // The ceilings counting every texel sunward, in a row (those `skip` - 1 texels sunward are what is kept).
  const rowH = skip > 1 ? new Float64Array(N) : null, rowD = skip > 1 ? new Float64Array(N) : null;
  for (let j = j0; j < j1; j++) {
    let H = NO_GROUND, D = NO_DIST;
    let hn = NO_GROUND; // the height sunward of the texel being worked
    if (edge) [H, D, hn] = edge(j);
    for (let i = N - 1; i >= 0; i--) {
      const k = j * N + i;
      // From the texel sunward: its ground or its own ceiling, whichever is higher, one cell lower.
      if (i < N - 1 || edge) {
        if (hn >= H) {
          H = hn - dz;
          D = c;
        } else {
          H -= dz;
          D += c;
        }
      }
      let Hk = H, Dk = D;
      if (rowH && rowD) {
        rowH[i] = H;
        rowD[i] = D;
        const s = i + skip - 1;
        if (s < N) {
          Hk = rowH[s] - (skip - 1) * dz;
          Dk = rowD[s] + (skip - 1) * c;
        }
      }
      rg[2 * k] = Math.max(Hk, NO_GROUND);
      rg[2 * k + 1] = Math.min(Dk, NO_DIST);
      hn = h[k];
    }
  }
  return rg;
}

/** Bilinear ceiling and distance at continuous texel coordinates (as the shader reads them). */
export function sampleCeiling(rg: Float32Array, N: number, gx: number, gy: number): [number, number] {
  const tx = gx - 0.5, ty = gy - 0.5, bx = Math.floor(tx), by = Math.floor(ty), fx = tx - bx, fy = ty - by;
  const at = (x: number, y: number, c: number) => rg[2 * (Math.min(N - 1, Math.max(0, y)) * N + Math.min(N - 1, Math.max(0, x))) + c];
  const lerp = (c: number) => {
    const a = at(bx, by, c) + (at(bx + 1, by, c) - at(bx, by, c)) * fx;
    const b = at(bx, by + 1, c) + (at(bx + 1, by + 1, c) - at(bx, by + 1, c)) * fx;
    return a + (b - a) * fy;
  };
  return [lerp(0), lerp(1)];
}

/**
 * Share of sunlight at height z under a ceiling H set D away: the Sun's disc
 * (angular diameter `sunAng`) half up at z = H, wholly up a disc above
 * (penumbra, widened by `soft` m: the grid's own uncertainty), at least `fill`. cos2 = cos^2 of the sun's elevation (height
 * over distance to angle). `bias` m added to z.
 */
export function ceilingLit(z: number, H: number, D: number, sunAng: number, cos2: number, cell: number, fill: number, bias = 0, soft = 0): number {
  const width = (Math.max(D, cell) * Math.max(1e-5, sunAng)) / cos2 + soft;
  const lit = Math.min(1, Math.max(0, 0.5 + (z - H + bias) / width));
  return fill + (1 - fill) * lit;
}

/** Brute force: the ceiling over (x, y) by marching towards the sun over a height function, for tests. */
export function marchCeiling(hAt: (x: number, y: number) => number, x: number, y: number, ca: number, sa: number, tanE: number, step: number, reach: number, from = step): number {
  let H = NO_GROUND;
  for (let s = from; s <= reach; s += step) H = Math.max(H, hAt(x + s * ca, y + s * sa) - s * tanE);
  return H;
}

interface Build {
  patchId: string;
  grids: Grid[];
  heights: Float32Array[];
  rg: Float32Array[];
  tanE: number;
  frame: { lat: number; lon: number; r0: number };
}

/** What the grids are made from, each frame. */
export interface TerrainInput {
  /** The terrain patch now: its geometry (patch axes) and where its frame is. */
  patch: { id: string; positions: ArrayLike<number>; indices: ArrayLike<number>; lat: number; lon: number; r0: number };
  /** The sun, unit, in the patch's axes (x east, y north, z up). */
  sun: [number, number, number];
  /** The eye in the patch's axes, m. */
  eye: [number, number, number];
  /** Sun's angular diameter, rad. */
  sunAngle: number;
  /** Share of direct light left in shadow. */
  fill: number;
}

/**
 * The terrain's shadows on itself and on everything over it: the grids (made
 * a few ms a frame), their textures and the receiving node. Each frame:
 * update(); place(position, quaternion) the grids' frame (made from
 * frame(): pointFrame of its lat, lon, r0); off() when there is no patch.
 */
export class TerrainShadows {
  readonly node: THREE.Node;
  enabled = true;
  private quality: TerrainQuality = 'medium';
  private readonly frameObj = new THREE.Object3D();
  private readonly textures: THREE.DataTexture[] = [];
  private readonly texNodes: THREE.TextureNode[] = [];
  private live: Build | null = null;
  private job: Generator<void, Build, void> | null = null;
  /** Two sets of height grids (the drawn one and the one being made) and one of ceilings (copied into the textures). */
  private readonly heightBufs: Float32Array[][] = [];
  private rgBufs: Float32Array[] = [];
  private lastMs = 0;
  private builds = 0;
  private readonly u = {
    on: uniform(0),
    anchor: uniform(new THREE.Vector3()),
    toLocal: uniform(new THREE.Matrix3()),
    ca: uniform(1),
    sa: uniform(0),
    sunAng: uniform(0.0093),
    cos2: uniform(1),
    fill: uniform(0.04),
    /** Distances from the grids' centre over which cast shadows fade out, m (fadeOut): the terrain patch's rim, where the globe beyond casts none. */
    fadeFrom: uniform(1e12),
    fadeTo: uniform(2e12),
    grids: [0, 1].map(() => ({ cu: uniform(0), cv: uniform(0), cell: uniform(1), size: uniform(2), bias: uniform(0), soft: uniform(0) })),
  };

  constructor(quality: TerrainQuality = 'medium') {
    this.quality = quality;
    this.u.anchor.onObjectUpdate(() => this.frameObj.position);
    for (let c = 0; c < 2; c++) {
      const t = this.makeTexture(TERRAIN_CASCADES[quality][c].size);
      this.textures.push(t);
      this.texNodes.push(texture(t) as unknown as THREE.TextureNode);
    }
    this.node = this.makeNode();
  }

  private makeTexture(N: number): THREE.DataTexture {
    const t = new THREE.DataTexture(new Float32Array(2 * N * N).fill(NO_GROUND), N, N, THREE.RGFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    return t;
  }

  private makeNode(): THREE.Node {
    const u = this.u;
    // Lit share from one grid at continuous texel coordinates g (bilinear over its four texels).
    const fromGrid = (c: number, g: THREE.Node<'vec2'>, z: THREE.Node<'float'>) => {
      const G = u.grids[c], tn = this.texNodes[c];
      const t = g.sub(0.5), b = floor(t), f = t.sub(b);
      const at = (ox: number, oy: number) => tn.sample(b.add(vec2(ox, oy)).add(0.5).div(G.size)) as unknown as THREE.Node<'vec4'>;
      const s00 = at(0, 0), s10 = at(1, 0), s01 = at(0, 1), s11 = at(1, 1);
      const r = mix(mix(s00.xy, s10.xy, f.x), mix(s01.xy, s11.xy, f.x), f.y);
      const width = max(r.y, G.cell).mul(u.sunAng).div(u.cos2).add(G.soft);
      const lit = clamp(float(0.5).add(z.sub(r.x).add(G.bias).div(width)), 0, 1);
      return lit;
    };
    return Fn(() => {
      const out = float(1).toVar();
      If(u.on.greaterThan(0.5), () => {
        const loc = u.toLocal.mul(positionWorld.sub(u.anchor)).toVar();
        const uu = loc.x.mul(u.ca).add(loc.y.mul(u.sa)), vv = loc.y.mul(u.ca).sub(loc.x.mul(u.sa));
        const z = loc.z;
        const gOf = (c: number) => {
          const G = u.grids[c];
          return vec2(uu.sub(G.cu), vv.sub(G.cv)).div(G.cell).add(G.size.mul(0.5)).toVar();
        };
        const g0 = gOf(0), g1 = gOf(1);
        // Texels from the fine grid's edge (negative outside).
        const e0 = vec2(g0.x.min(u.grids[0].size.sub(g0.x)), g0.y.min(u.grids[0].size.sub(g0.y))).toVar();
        const edge0 = e0.x.min(e0.y).sub(EDGE_TEXELS).toVar();
        const e1 = vec2(g1.x.min(u.grids[1].size.sub(g1.x)), g1.y.min(u.grids[1].size.sub(g1.y)));
        const edge1 = e1.x.min(e1.y).sub(EDGE_TEXELS).toVar();
        const lit = float(1).toVar();
        If(edge0.greaterThan(0), () => {
          lit.assign(fromGrid(0, g0, z));
          If(edge0.lessThan(BLEND_TEXELS).and(edge1.greaterThan(0)), () => {
            lit.assign(mix(fromGrid(1, g1, z), lit, smoothstep(0, BLEND_TEXELS, edge0)));
          });
        }).ElseIf(edge1.greaterThan(0), () => {
          lit.assign(fromGrid(1, g1, z));
        });
        // Out at the patch's rim the shadows fade (the globe beyond it casts none): no ring where they stop.
        lit.assign(mix(lit, float(1), smoothstep(u.fadeFrom, u.fadeTo, loc.xy.length())));
        out.assign(u.fill.add(float(1).sub(u.fill).mul(lit)));
      });
      return out;
    })();
  }

  /** Cast shadows fade out from `from` to `to` m from the grids' centre (Infinity: never). */
  fadeOut(from: number, to: number): void {
    this.u.fadeFrom.value = Number.isFinite(from) ? from : 1e12;
    this.u.fadeTo.value = Number.isFinite(to) ? Math.max(to, from + 1) : 2e12;
  }

  /** Quality: the grids' sizes (remade at the next update). */
  setQuality(q: TerrainQuality): void {
    if (q === this.quality) return;
    this.quality = q;
    TERRAIN_CASCADES[q].forEach((spec, c) => {
      if (this.textures[c].image.width !== spec.size) {
        this.textures[c].dispose();
        this.textures[c] = this.makeTexture(spec.size);
        this.texNodes[c].value = this.textures[c];
      }
    });
    this.live = null;
    this.job = null;
    this.u.on.value = 0;
  }

  /** The frame the drawn grids were made in (place it with pointFrame each frame), or null. */
  frame(): { lat: number; lon: number; r0: number } | null {
    return this.live?.frame ?? null;
  }

  /** Where the grids' frame is now: camera-relative position and its turn (patch axes to scene). */
  place(position: THREE.Vector3, q: THREE.Quaternion): void {
    this.frameObj.position.copy(position);
    this.frameObj.quaternion.copy(q);
    // Scene to frame axes: the inverse turn.
    const m4 = _m4.makeRotationFromQuaternion(_q.copy(q).invert());
    this.u.toLocal.value.setFromMatrix4(m4);
  }

  off(): void {
    this.u.on.value = 0;
  }

  get active(): boolean {
    return this.u.on.value > 0.5;
  }

  /** Forget the grids (another body). */
  reset(): void {
    this.live = null;
    this.job = null;
    this.off();
  }

  /**
   * Each frame: start or carry on making the grids for the present patch,
   * eye and sun (up to `ms` of work), and draw the last ones made. A job
   * under way is always finished before the next is begun.
   */
  update(inp: TerrainInput, ms = 3): void {
    if (!this.enabled) return this.off();
    const [sx, sy, sz] = inp.sun;
    const sh = Math.hypot(sx, sy);
    if (sz < -0.01 || sh < 1e-6) return this.off();
    const az = Math.atan2(sy, sx), el = Math.atan2(sz, sh);
    this.u.sunAng.value = inp.sunAngle;
    this.u.fill.value = inp.fill;
    const live = this.live;
    if (live) this.u.on.value = 1;
    if (!this.job) {
      const specs = TERRAIN_CASCADES[this.quality];
      const fine = live?.grids[0];
      let keep = !!live && !!fine && live.patchId === inp.patch.id && fine.size === specs[0].size
        && Math.abs(Math.atan2(Math.sin(az - Math.atan2(fine.sa, fine.ca)), Math.cos(az - Math.atan2(fine.sa, fine.ca)))) <= AZIMUTH_STEP;
      if (keep && fine) {
        const eu = inp.eye[0] * fine.ca + inp.eye[1] * fine.sa, ev = -inp.eye[0] * fine.sa + inp.eye[1] * fine.ca;
        keep = Math.hypot(eu - fine.cu, ev - fine.cv) <= RECENTRE * fine.size * fine.cell;
      }
      if (!keep) {
        const ca = Math.cos(az), sa = Math.sin(az);
        const eu = inp.eye[0] * ca + inp.eye[1] * sa, ev = -inp.eye[0] * sa + inp.eye[1] * ca;
        // The fine grid's centre on whole coarse texels (no crawling as the eye moves).
        const snap = specs[1].cell;
        const grids: Grid[] = [
          { ...specs[0], cu: Math.round(eu / snap) * snap, cv: Math.round(ev / snap) * snap, ca, sa },
          { ...specs[1], cu: 0, cv: 0, ca, sa },
        ];
        this.job = this.buildJob(inp, grids, el, null);
      } else if (Math.abs(Math.atan(live!.tanE) - el) > ELEVATION_STEP) {
        this.job = this.buildJob(inp, live!.grids, el, live!.heights);
      }
    }
    if (!this.job) return;
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      const r = this.job.next();
      if (!r.done) continue;
      this.install(r.value);
      this.job = null;
      break;
    }
    this.lastMs = performance.now() - t0;
  }

  private *buildJob(inp: TerrainInput, grids: Grid[], el: number, reuse: Float32Array[] | null): Generator<void, Build, void> {
    const tanE = Math.tan(Math.max(1e-4, el));
    const patch = { ...inp.patch };
    let heights = reuse;
    if (!heights) {
      // Into the pair of height buffers the drawn grids are not using (heightAt reads those meanwhile).
      const spare = this.live?.heights === this.heightBufs[0] ? 1 : 0;
      heights = this.heightBufs[spare] = grids.map((g, c) => {
        const old = this.heightBufs[spare]?.[c];
        return old && old.length === g.size * g.size ? old : new Float32Array(g.size * g.size);
      });
      for (let c = 0; c < grids.length; c++) {
        yield* rasterSSJob(patch.positions, patch.indices, grids[c], heights[c]);
        yield;
      }
    }
    // Coarse first; the fine grid's sunward edge from it. Rows in bands of ~128 k texels a step.
    const rg = (this.rgBufs = grids.map((g, c) => (this.rgBufs[c]?.length === 2 * g.size * g.size ? this.rgBufs[c] : new Float32Array(2 * g.size * g.size))));
    const band = (N: number) => Math.max(1, Math.floor(65536 / N));
    for (let j = 0; j < grids[1].size; j += band(grids[1].size)) {
      sweepCeilings(heights[1], grids[1], tanE, rg[1], undefined, j, Math.min(grids[1].size, j + band(grids[1].size)));
      yield;
    }
    const f = grids[0], c = grids[1], hc = heights[1];
    const edge = (j: number): [number, number, number] => {
      // One texel sunward of the fine grid's last column, read in the coarse grid.
      const u = f.cu + (f.size / 2 + 0.5) * f.cell, v = f.cv + (j + 0.5 - f.size / 2) * f.cell;
      const gx = (u - c.cu) / c.cell + c.size / 2, gy = (v - c.cv) / c.cell + c.size / 2;
      if (gx <= 0 || gy <= 0 || gx >= c.size || gy >= c.size) return [NO_GROUND, NO_DIST, NO_GROUND];
      const [H, D] = sampleCeiling(rg[1], c.size, gx, gy);
      return [H, D, hc[Math.floor(gy) * c.size + Math.floor(gx)]];
    };
    for (let j = 0; j < f.size; j += band(f.size)) {
      sweepCeilings(heights[0], f, tanE, rg[0], edge, j, Math.min(f.size, j + band(f.size)));
      yield;
    }
    return { patchId: patch.id, grids, heights, rg, tanE, frame: { lat: patch.lat, lon: patch.lon, r0: patch.r0 } };
  }

  private install(b: Build): void {
    b.grids.forEach((g, c) => {
      const t = this.textures[c];
      if (t.image.width !== g.size) return;
      (t.image.data as Float32Array).set(b.rg[c]);
      b.rg[c] = t.image.data as Float32Array; // litAt reads what is drawn; the job's buffer is reused
      t.needsUpdate = true;
      const G = this.u.grids[c];
      G.cu.value = g.cu;
      G.cv.value = g.cv;
      G.cell.value = g.cell;
      G.size.value = g.size;
      G.bias.value = 0.15 * g.cell * b.tanE + 0.05;
      G.soft.value = SOFT * g.cell * b.tanE;
    });
    this.u.ca.value = b.grids[0].ca;
    this.u.sa.value = b.grids[0].sa;
    const cosE = Math.cos(Math.atan(b.tanE));
    this.u.cos2.value = cosE * cosE;
    this.live = b;
    this.builds++;
    this.u.on.value = 1;
  }

  /** Lit share at a point in the grids' frame (x, y, z), as the shader works it (for tests). */
  litAt(x: number, y: number, z: number): number {
    const b = this.live;
    if (!b || this.u.on.value < 0.5) return 1;
    const lit = (c: number) => {
      const g = b.grids[c], [gx, gy] = toGrid(g, x, y), [H, D] = sampleCeiling(b.rg[c], g.size, gx, gy);
      return { edge: Math.min(gx, g.size - gx, gy, g.size - gy) - EDGE_TEXELS, v: ceilingLit(z, H, D, this.u.sunAng.value, this.u.cos2.value, g.cell, 0, this.u.grids[c].bias.value, this.u.grids[c].soft.value) };
    };
    const a = lit(0), c = lit(1);
    let v = 1;
    if (a.edge > 0) {
      v = a.v;
      if (a.edge < BLEND_TEXELS && c.edge > 0) {
        const t = Math.min(1, a.edge / BLEND_TEXELS), s = t * t * (3 - 2 * t);
        v = c.v + (a.v - c.v) * s;
      }
    } else if (c.edge > 0) v = c.v;
    const fill = this.u.fill.value;
    return fill + (1 - fill) * v;
  }

  /** Ground height in the grids' frame at (x, y), from the finest grid holding it, or null. */
  heightAt(x: number, y: number): number | null {
    const b = this.live;
    if (!b) return null;
    for (let c = 0; c < b.grids.length; c++) {
      const g = b.grids[c], [gx, gy] = toGrid(g, x, y);
      const i = Math.floor(gx), j = Math.floor(gy);
      if (i < 0 || j < 0 || i >= g.size || j >= g.size) continue;
      const h = b.heights[c][j * g.size + i];
      if (h > NO_GROUND / 2) return h;
    }
    return null;
  }

  info() {
    const b = this.live;
    return {
      enabled: this.enabled, active: this.active, quality: this.quality, building: !!this.job, builds: this.builds, lastMs: +this.lastMs.toFixed(2),
      sunDeg: b ? +((Math.atan(b.tanE) * 180) / Math.PI).toFixed(3) : null,
      grids: b ? b.grids.map((g) => ({ size: g.size, cellM: g.cell, widthKm: +((g.size * g.cell) / 1e3).toFixed(2), centre: [Math.round(g.cu), Math.round(g.cv)] })) : [],
      bytes: TERRAIN_CASCADES[this.quality].reduce((a, s) => a + 8 * s.size * s.size, 0),
    };
  }
}

const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion();
void vec3;
