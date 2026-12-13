// The rings close up (stage R2 of docs/rings.md): the ring pieces round the
// eye, drawn from src/sim/ringfield.ts's field. Three layers, and one rule
// that keeps the brightness the same at every distance: a piece of radius s
// is drawn as itself out to kRes x s (meshes out to K_MESH x s, sprites from
// there), and beyond that it is part of a haze that carries exactly the
// optical depth the drawn pieces leave out (RingField.unresolvedTau). Nothing
// pops and nothing is counted twice.
//
//   Meshes:  pieces of 32 cm and up within kMesh x s (by quality; at most
//            ~10,000 at medium), as clumped aggregates of icy regolith in 6
//            shapes x 5 levels of detail (up to 30 draw calls), with frost,
//            grain, glints and a tholin-stained dust in the shader. The
//            CPU lists them (cells cached; rebuilt when the field has moved a
//            few metres); the GPU moves them along their orbits.
//   Sprites: every piece of 1 cm and up within kRes x s, made on the GPU from
//            the same hash as the CPU's (one draw call, 0.33 / 0.54 / 1.5 M
//            instance slots by quality; empty slots stop after the hash).
//            Each instance slot is a (class, lane, row, slot) round the eye.
//   Haze:    a sphere round the eye whose fragments march the view ray
//            through the layer (Gaussian in height, the profile's tau by
//            radius, less what the pieces draw at that distance), with sunlight
//            dimmed by the layer above (self-shadowing), the planet's shadow,
//            Saturnshine, the sheet's diffuse glow on the unlit side, and the
//            ring photometry's phase function. It marches each ray all the way
//            across the rings (to the far side and the planet), so near the
//            layer it replaces R1's disc (render/rings.ts) entirely, which
//            fades out below 20 km from the ring plane. Heights along the ray
//            come from the eye's float64 height, not from float32 positions.
//
// Positions: every piece's place is computed on the GPU relative to the eye,
// in a frame at the eye's longitude (x out, y along the orbit, z north), from
// a per-lane table the CPU fills each frame in float64 (the eye's lane
// coordinate in whole BLOCKs and the rest, and the lane's orbital phase): no
// large numbers reach float32. Lighting: the Sun with the planet's analytic
// shadow (the oblate test of render/rings.ts) and self-shadowing in the
// layer, Saturnshine, and a fill from the sheet's own glow.
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import type { BodyDef } from '../sim/sol';
import { PHASE_G, planetShine, regionAt, ringChannels, ringReflectance, type Rings } from '../sim/rings';
import {
  BLOCK, CLASSES, DISPERSION, FADE_IN, FADE_MID, K_MESH, LANE, MESH_CLASS, QUALITY_HAZE, QUALITY_K, QUALITY_MESH, S0, SLOTS, X_TRUNC,
  RingField, radialCap, ringBasis, rowLength, sigmaMax, windowOf, type RingPiece, type RingQuality,
} from '../sim/ringfield';
import { rng } from '../sim/paintcore';
import { parsePieceKey } from '../sim/ringpieces';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
// The node graph is built loosely typed: TSL's types cannot follow the integer and bit operations here.
const {
  Break, Fn, If, Loop, abs, atan, attribute, clamp, cos, cross, dFdx, dFdy, dot, exp, float, floor, fract, fwidth, int, ivec2, instanceIndex,
  length, log, max, min, mix, mx_noise_float, normalWorld, normalize, positionLocal, positionWorld, pow, select, sign, sin, smoothstep, sqrt, step,
  textureLoad, uint, uniformArray, varyingProperty, vec2, vec3, vec4,
} = TSL as any;
const uniform = TSL.uniform;

const SUN_RADIUS = 6.957e8;
const X_TAIL = 1 - Math.exp(-0.5 * X_TRUNC * X_TRUNC);
/** Lanes in the per-lane table (a 64 x 64 texture): +-8 km round its centre. */
const LANE_TEX = 64, LANES = LANE_TEX * LANE_TEX;
/** The haze sphere's radius round the eye, m (beyond every piece drawn). */
const HAZE_RADIUS = 30e3;
/** Furthest the haze looks, m (past the far side of the rings). */
const HAZE_FAR = 4e8;
/** The near field is on within this height of the ring plane, m; the haze replaces R1's disc below HAZE_FULL. */
export const NEAR_HEIGHT = 25e3, HAZE_FULL = 6e3;
const PLANET_ALBEDO: Record<string, number> = { saturn: 0.47 };

/** Mesh levels of detail: icosphere subdivision, instances each of the 6 shapes holds, out to this many radii. */
const LODS = [
  { detail: 5, max: 32, upTo: 5 }, { detail: 4, max: 256, upTo: 12 }, { detail: 3, max: 512, upTo: 30 }, { detail: 2, max: 2048, upTo: 90 },
  { detail: 1, max: 8192, upTo: Infinity },
] as const;
const SHAPES = 6;
/** Most time a frame may spend listing meshes, ms (a fresh field takes a few frames; then a list is a few ms, when the field has moved). */
const REBUILD_BUDGET = 5;
/** The haze's speckle repeats every this many metres (2^14 of its finest cells, 1 cm, times 25: every cell size divides it). */
const SPECKLE_PERIOD = 4096, SPECKLE_CELL = 0.01;
/** The speckle's depth: the haze's light varies by up to about this share either way (its noise has a spread of a quarter of that). */
const SPECKLE_AMP = 0.6;
/**
 * Light on a piece from its neighbours (the sheet's glow, render: glow()), as a share of the glow: inside the layer a
 * piece is surrounded by lit ice on every side, not half.
 */
const FILL = 1;
/** A sprite's lump has this mean radius in its triangle's inscribed circle (its lobes reach to 0.98: inside it). */
const SPRITE_LUMP = 0.88;
/** Gone pieces (taken or knocked out) the sprites can leave out at once: the nearest to the eye. */
const GONE_MAX = 16;
/** Meshes aimed at, by quality (the reach shrinks in a dense ring to keep near this). */
const MESH_BUDGET = { low: 4000, medium: 10000, high: 36000 } as const;

/** Per planet: the uniform R1's disc multiplies its alpha by (1 far from the ring plane, 0 in the haze). */
const fades = new Map<string, N>();
export function discFade(id: string): N {
  let u = fades.get(id);
  if (!u) fades.set(id, (u = uniform(1)));
  return u;
}

/**
 * A lump of ring ice: an aggregate (Cuzzi et al.'s "dynamic ephemeral
 * bodies": ring particles are loose clumps of icy regolith that stick
 * together and come apart). Three to five rounded sub-lumps welded by a soft
 * union (so the seams are gentle creases, not sharp pits), a crust of small
 * clods over it, and a slight squash; no craters (nothing out there is old
 * or hard enough to keep one). Smooth-shaded and indexed, mean radius 1. The
 * fine frost and grain are drawn in the shader. A vertex colour darkens the
 * creases a little (less light gets into them).
 */
export function iceGeometry(shape: number, detail: number): THREE.BufferGeometry {
  const r = rng(0x1ce + 131 * shape);
  const dir = () => {
    const z = 2 * r() - 1, a = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
    return [q * Math.cos(a), q * Math.sin(a), z];
  };
  // Sub-lumps: a core and smaller clumps stuck round it (each reaching back over the centre, so every ray from it
  // leaves each lump once).
  const nSub = 4 + (shape % 4);
  const subs = Array.from({ length: nSub }, (_, j) => {
    const d = dir(), core = j === 0;
    const rad = core ? 0.62 + 0.1 * r() : 0.3 + 0.25 * r();
    const off = core ? 0.08 + 0.08 * r() : rad * (0.75 + 0.4 * r()) + 0.05;
    return { c: d.map((x) => x * off), r: rad };
  });
  const clods = Array.from({ length: 26 }, () => ({ d: dir(), k: 0.03 + 0.05 * r(), pw: 18 + 40 * r() }));
  const stretch = [1 + 0.15 * r(), 0.92 + 0.1 * r(), 0.84 + 0.1 * r()];
  const SOFT = 16; // the union's softness (1 / crease width, in radii)
  const src = new THREE.IcosahedronGeometry(1, detail);
  const p = src.getAttribute('position');
  // Weld the corners (the icosahedron comes unindexed) so the shape shades smoothly.
  const index: number[] = [], pos: number[] = [], crease: number[] = [], seen = new Map<number, number>();
  const q5 = (x: number) => Math.round(x * 1e5) + 100001; // (0 to 200002: three of them fit a double exactly)
  for (let k = 0; k < p.count; k++) {
    const key = (q5(p.getX(k)) * 200003 + q5(p.getY(k))) * 200003 + q5(p.getZ(k));
    let j = seen.get(key);
    if (j === undefined) {
      j = pos.length / 3;
      seen.set(key, j);
      const v = new THREE.Vector3(p.getX(k), p.getY(k), p.getZ(k)).normalize();
      // Where the ray from the centre leaves each sub-lump; the soft union of those (a log-sum-exp).
      let sum = 0, top = 0, second = 0;
      for (const L of subs) {
        const b = L.c[0] * v.x + L.c[1] * v.y + L.c[2] * v.z, c = L.c[0] ** 2 + L.c[1] ** 2 + L.c[2] ** 2 - L.r * L.r;
        const q = b * b - c;
        if (!(q > 0)) continue; // (a clump this ray misses)
        const t = b + Math.sqrt(q);
        if (!(t > 0)) continue;
        sum += Math.exp(SOFT * t);
        if (t > top) { second = top; top = t; } else if (t > second) second = t;
      }
      let rad = Math.log(sum) / SOFT;
      for (const l of clods) rad += l.k * Math.pow(Math.max(0, v.x * l.d[0] + v.y * l.d[1] + v.z * l.d[2]), l.pw);
      pos.push(v.x * rad * stretch[0], v.y * rad * stretch[1], v.z * rad * stretch[2]);
      // In a seam two lumps are about as far out: the closer, the deeper the crease.
      crease.push(Math.exp(-((top - second) * SOFT) / 1.5));
    }
    index.push(j);
  }
  src.dispose();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  // Normalise to a mean radius of 1 (a piece's radius is its size); creases a touch darker.
  let mean = 0;
  for (let k = 0; k < pos.length; k += 3) mean += Math.hypot(pos[k], pos[k + 1], pos[k + 2]);
  mean /= pos.length / 3;
  const col = new Float32Array(pos.length);
  const P = geo.getAttribute('position');
  for (let k = 0; k < P.count; k++) {
    const x = P.getX(k) / mean, y = P.getY(k) / mean, z = P.getZ(k) / mean;
    P.setXYZ(k, x, y, z);
    const ao = Math.min(1, Math.max(0.8, 0.8 + 0.25 * Math.hypot(x, y, z))) * (1 - 0.12 * crease[k]);
    col[3 * k] = col[3 * k + 1] = col[3 * k + 2] = ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** Ring pieces' colour against the region's: nearly pure water ice, so whiter and slightly creamy (the albedo is kept). */
const ICE_CREAM = [1.03, 1.0, 0.93];
const ICE_WHITEN = 0.6;

/** The field's profile as float textures read texel by texel (no filtering, so the GPU's tau is the CPU's). */
export function fieldTextures(F: RingField): { prof: THREE.DataTexture; law: THREE.DataTexture } {
  const R = F.R, n = R.tau.length, { colour, dust } = ringChannels(R);
  const a = new Float32Array(n * 3 * 4);
  for (let i = 0; i < n; i++) {
    a.set([R.tau[i], F.lawIndex[i], dust[i], 0], 4 * i);
    const w = Math.max(1e-3, (colour[3 * i] + colour[3 * i + 1] + colour[3 * i + 2]) / 3);
    a.set([colour[3 * i], colour[3 * i + 1], colour[3 * i + 2], w], 4 * (n + i));
    // Row 2: the pieces' own colour (the region's albedo, tinted towards clean ice).
    const ice = [0, 1, 2].map((c) => w * ((1 - ICE_WHITEN) * (colour[3 * i + c] / w) + ICE_WHITEN * ICE_CREAM[c]));
    a.set([ice[0], ice[1], ice[2], 0], 4 * (2 * n + i));
  }
  const prof = new THREE.DataTexture(a, n, 3, THREE.RGBAFormat, THREE.FloatType);
  const nl = F.laws.length, b = new Float32Array(nl * 5 * 4);
  for (let j = 0; j < nl; j++) {
    for (let k = 0; k < CLASSES; k++) b[4 * (Math.floor(k / 4) * nl + j) + (k % 4)] = F.perTau[j][k];
    const L = F.laws[j];
    b.set([L.q, L.sMin, L.sMax, Math.min(F.caps[j], 1e30)], 4 * (3 * nl + j));
    // Row 4: the tau share's powers (sim/ringfield.ts tauShareBelow; q = 3 taken as 3 - 1e-4), so the GPU needs one pow.
    const e = Math.abs(3 - L.q) < 1e-4 ? 1e-4 : 3 - L.q;
    b.set([e, Math.pow(L.sMin, e), Math.pow(L.sMax, e), 0], 4 * (4 * nl + j));
  }
  const law = new THREE.DataTexture(b, nl, 5, THREE.RGBAFormat, THREE.FloatType);
  for (const t of [prof, law]) {
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
  }
  return { prof, law };
}

interface Bank extends Array<{ mesh: THREE.InstancedMesh; o1: THREE.InstancedBufferAttribute; o2: THREE.InstancedBufferAttribute; o3: THREE.InstancedBufferAttribute; lod: number; n: number }> {}
interface Job { t: number; lambda: number; rho: number; z: number; kMesh: number; L0: number; k: number; L: number; drawn: number; ms: number; frames: number }

export interface RingNearStats {
  on: boolean;
  quality: RingQuality;
  kRes: number;
  kMesh: number;
  /** Sprite instance slots (one draw call), meshes drawn (up to 30 draw calls), pieces cached on the CPU. */
  spriteSlots: number;
  meshes: number;
  cachedCells: number;
  cachedPieces: number;
  /** Last mesh-list rebuild, ms, and the worst so far; per-frame CPU work (lane table, uniforms), ms. */
  rebuildMs: number;
  worstMs: number;
  frameMs: number;
  rebuilds: number;
  /** The eye: region, optical depth, height over the plane (m), radius (km). */
  region: string;
  tau: number;
  height: number;
  radiusKm: number;
  /** Haze share (0: R1's disc only; 1: haze only). */
  haze: number;
}

/** The near field of one ringed planet. Add `group` to the scene (at the camera-relative origin). */
export class RingNear {
  readonly group = new THREE.Group();
  readonly field: RingField;
  readonly def: BodyDef;
  readonly stats: RingNearStats;
  private readonly tex: { prof: THREE.DataTexture; law: THREE.DataTexture };
  private readonly laneData = new Float32Array(LANES * 4);
  private readonly laneTex: THREE.DataTexture;
  private readonly basis: ReturnType<typeof ringBasis>;
  private readonly sun: THREE.PointLight;
  private readonly u = {
    eR: uniform(new THREE.Vector3(1, 0, 0)), eL: uniform(new THREE.Vector3(0, 1, 0)), eZ: uniform(new THREE.Vector3(0, 0, 1)),
    zEye: uniform(0), rEye: uniform(1e8), laneOff: uniform(0), laneEye: uniform(2048), L0hi: uniform(0), L0lo: uniform(0), xBase: uniform(0),
    sun: uniform(new THREE.Vector3(1, 0, 0)), sunI: uniform(3.2), sunAng: uniform(0.0005), pe: uniform(new THREE.Vector3(1e8, 0, 0)),
    camR: uniform(new THREE.Vector3(1, 0, 0)), camU: uniform(new THREE.Vector3(0, 1, 0)), pix: uniform(1e-3),
    kRes: uniform(400), kMesh: uniform(K_MESH), shine: uniform(0), toPlanet: uniform(new THREE.Vector3(-1, 0, 0)), fillLit: uniform(0), fillUnlit: uniform(0),
    sigEye: uniform(4), haze: uniform(0), xAnch: uniform(0), yAnch: uniform(0),
  };
  private sprites: THREE.Mesh | null = null;
  private haze: THREE.Mesh | null = null;
  /** Layers switched on (space.rings.parts, for measuring what costs). */
  readonly parts = { haze: true, sprites: true, meshes: true };
  private readonly banks: Bank[] = [];
  /** The bank drawn. */
  private front = 0;
  /** A list being made into the other bank, carried over frames. */
  private job: Job | null = null;
  private quality: RingQuality = 'medium';
  /** The lane table's first lane (absolute index): moved only when the eye has gone far across. */
  private L0 = NaN;
  private readonly cells = new Map<number, Map<number, RingPiece[]>>();
  private cellCount = 0;
  private pieceCount = 0;
  private built: { t: number; lambda: number; rho: number; z: number; L0: number; kMesh: number } | null = null;
  private lastRebuild = -Infinity;
  private readonly eq: number;
  /** Kept for the per-frame work: nothing is allocated a frame. */
  /** Gone pieces the sprites leave out (see buildSprites), refreshed each frame. */
  private readonly goneU = uniformArray(Array.from({ length: GONE_MAX }, () => new THREE.Vector4(-1, -1, 0, 0)), 'vec4');
  private goneSeen = -1;
  private goneParsed: { k: number; L: number; row: number; slot: number }[] = [];
  private readonly scratch = {
    v: new THREE.Vector3(), sunP: { x: 0, y: 0, z: 0 }, eyeP: { x: 0, y: 0, z: 0 }, p: { x: 0, y: 0, z: 0 }, e: { x: 0, y: 0, z: 0 },
    mtx: new THREE.Matrix4(), qt: new THREE.Quaternion(), sc: new THREE.Vector3(), zero: new THREE.Vector3(), ax: new THREE.Vector3(),
  };
  private readonly pol: number;

  /** `field`: the field to draw (shared with the ship's collisions and the taken-piece record), or a new one. */
  constructor(def: BodyDef, R: Rings, sun: THREE.PointLight, quality: RingQuality = 'medium', field?: RingField) {
    this.def = def;
    this.sun = sun;
    this.field = field ?? new RingField(R, def.mu);
    this.basis = ringBasis(def);
    this.eq = def.radius;
    this.pol = def.polar ?? def.radius;
    this.tex = fieldTextures(this.field);
    this.laneTex = new THREE.DataTexture(this.laneData, LANE_TEX, LANE_TEX, THREE.RGBAFormat, THREE.FloatType);
    this.laneTex.magFilter = this.laneTex.minFilter = THREE.NearestFilter;
    this.laneTex.generateMipmaps = false;
    this.laneTex.needsUpdate = true;
    this.stats = {
      on: false, quality, kRes: QUALITY_K[quality], kMesh: K_MESH, spriteSlots: 0, meshes: 0, cachedCells: 0, cachedPieces: 0,
      rebuildMs: 0, worstMs: 0, frameMs: 0, rebuilds: 0, region: '', tau: 0, height: 0, radiusKm: 0, haze: 0,
    };
    this.group.name = 'ring-near';
    this.group.visible = false;
    this.buildMeshes();
    this.setQuality(quality);
  }

  // ---------- shader pieces ----------

  /** PCG hash on the GPU (sim/ringfield.ts pcg). */
  private static pcg = Fn(([x]: [N]) => {
    const state = x.mul(uint(747796405)).add(uint(2891336453));
    const word = state.shiftRight(state.shiftRight(uint(28)).add(uint(4))).bitXor(state).mul(uint(277803737));
    return word.shiftRight(uint(22)).bitXor(word);
  }, { x: 'uint', return: 'uint' } as any) as unknown as (x: N) => N;

  private static unit = (h: N): N => float(h.shiftRight(uint(8))).mul(1 / 16777216);

  /** The profile at radius sample coordinate x (fractional sample index): tau (linear), law index, dust, colour and mean albedo (nearest). */
  private profile(x: N) {
    const n = this.field.R.tau.length;
    const i = clamp(int(floor(x)), int(0), int(n - 2));
    const f = x.sub(float(i));
    const t0 = textureLoad(this.tex.prof, ivec2(i, int(0))).x, t1 = textureLoad(this.tex.prof, ivec2(i.add(int(1)), int(0))).x;
    const inside = step(0, x).mul(step(x, n - 1));
    const near = clamp(int(floor(x.add(0.5))), int(0), int(n - 1));
    const a = textureLoad(this.tex.prof, ivec2(near, int(0)));
    const c = textureLoad(this.tex.prof, ivec2(near, int(1)));
    return { tau: mix(t0, t1, f).mul(inside).toVar(), law: int(a.y).toVar(), dust: a.z, col: c.xyz, w: c.w, near };
  }

  /** The pieces' own colour (albedo) at a profile sample. */
  private iceColour(near: N): N {
    return textureLoad(this.tex.prof, ivec2(near, int(2))).xyz;
  }

  /** A law's (q, sMin, sMax, cap). */
  private lawRow(law: N): N {
    return textureLoad(this.tex.law, ivec2(law, int(3)));
  }

  /** Pieces of class k per m2 per unit tau under a law. */
  private perTau(law: N, k: N): N {
    const v = textureLoad(this.tex.law, ivec2(law, k.div(int(4))));
    const m = k.mod(int(4));
    const one = (j: number) => select(m.equal(int(j)), float(1), float(0));
    return dot(v, vec4(one(0), one(1), one(2), one(3)));
  }

  /** A law's tau-share powers: (3 - q, sMin^(3-q), sMax^(3-q), 0). */
  private lawPow(law: N): N {
    return textureLoad(this.tex.law, ivec2(law, int(4)));
  }

  /**
   * Optical depth an eye d metres away does not see as pieces (sim/ringfield.ts
   * unresolvedTau; every law's largest piece is under the largest class, so the
   * share above it is 0). lr: the law's row, lp: its powers.
   */
  private unresolved(tau: N, lr: N, lp: N, d: N): N {
    const made = min(tau, lr.w);
    const sCut = clamp(d.div(this.u.kRes.mul(FADE_MID)), lr.y, lr.z);
    const share = clamp(pow(sCut, lp.x).sub(lp.y).div(lp.z.sub(lp.y)), 0, 1);
    return made.mul(share).add(tau.sub(made));
  }

  /** How much of the Sun a point p (relative to the planet's centre, world axes) sees past the oblate planet (sim/rings.ts planetShadow). */
  private sunlit(p: N): N {
    const { eZ, sun, sunAng } = this.u, eq = this.eq, k = eq / this.pol - 1;
    const q = p.add(eZ.mul(dot(p, eZ).mul(k)));
    const s2 = normalize(sun.add(eZ.mul(dot(sun, eZ).mul(k))));
    const tc = dot(q, s2).negate();
    const miss = length(q.add(s2.mul(tc)));
    const pen = max(tc.mul(sunAng), 1);
    return select(tc.lessThanEqual(0), float(1), smoothstep(pen.negate().add(eq), pen.add(eq), miss));
  }

  /** Share of the layer's optical depth between height z and the sunlit face (the Gaussian's tail, by a logistic fit). */
  private above(z: N, sigma: N): N {
    const mu0s = dot(this.u.sun, this.u.eZ);
    const zs = z.mul(select(mu0s.greaterThanEqual(0), float(1), float(-1)));
    return float(1).div(exp(clamp(zs.div(sigma).mul(1.702), -30, 30)).add(1));
  }

  /** Sunlight left after the layer between height z and the sunlit face: exp(-tau Q(z/sigma)/mu0). */
  private selfShadow(tau: N, z: N, sigma: N): N {
    return exp(tau.mul(this.above(z, sigma)).negate().div(max(abs(dot(this.u.sun, this.u.eZ)), 0.02)));
  }

  /** The sheet's own glow at height z (I/F): the lit face's on the sunlit side, the unlit face's on the other, blended through the layer. */
  private glow(z: N, sigma: N): N {
    return mix(this.u.fillLit, this.u.fillUnlit, this.above(z, sigma));
  }

  /**
   * Frosty ice's response to a light from direction l (cosine to the normal mu0)
   * seen from direction v (cosine mu), per unit irradiance x albedo: half a
   * softened Lambert (light wraps a little round the terminator, as in a
   * porous, translucent regolith), half Lommel-Seeliger (the flat, bright-limbed
   * look of snow and regolith), and a faint forward-scattered rim when the
   * piece is lit from behind (cosPhase < 0).
   */
  private static frost(mu0: N, mu: N, cosPhase: N): N {
    const wrap = clamp(mu0.add(0.3).div(1.3), 0, 1);
    const m0 = max(mu0, 0);
    const ls = min(m0.mul(2).div(m0.add(max(mu, 0.05))), 1.6);
    const rim = pow(float(1).sub(clamp(mu, 0, 1)), 3).mul(max(cosPhase.negate(), 0)).mul(0.35);
    return wrap.mul(wrap).mul(0.55).add(ls.mul(0.45)).add(rim);
  }

  /**
   * The ring's dust on the ice (tholins and silicates: what reddens the rings), as a colour multiplying the ice's:
   * the region's tint against grey, deepened (a thin stain on bright ice shows its hue more than the mean does).
   */
  private static dirt(col: N, w: N): N {
    const t = col.div(max(w, 1e-3));
    return t.mul(t).mul(t).mul(0.82);
  }

  /** Gaussian layer density (per m) at height z. */
  private static layer(z: N, sigma: N): N {
    return exp(z.mul(z).div(sigma.mul(sigma).mul(-2))).div(sigma.mul(Math.sqrt(2 * Math.PI)));
  }

  /**
   * The ring photometry's source in I/F units (render/rings.ts): w/4 (P + H H - 1)
   * sunlight + Saturnshine, and where the direct sunlight has gone (the unlit
   * side of the layer), the sheet's diffuse glow scattered on (glow, I/F).
   * hgP, hgD: the two phase functions, when the caller has them per ray.
   */
  private source(w: N, dust: N, mu: N, cosPhase: N, sunT: N, glow: N, hgP?: N, hgD?: N): N {
    const hg = (g: number) => float(1 - g * g).div(pow(float(1 + g * g).add(cosPhase.mul(2 * g)), 1.5)); // -cosPhase is the scattering cosine
    const H = (m: N) => m.mul(2).add(1).div(m.mul(2).mul(sqrt(max(float(1).sub(w), 0))).add(1));
    const mu0 = max(abs(dot(this.u.sun, this.u.eZ)), 0.02);
    const P = mix(hgP ?? hg(PHASE_G.particles), hgD ?? hg(PHASE_G.dust), dust);
    const M = P.add(H(mu).mul(H(mu0))).sub(1);
    return w.div(4).mul(M.mul(sunT).add(this.u.shine).add(glow.mul(float(1).sub(sunT)).mul(4)));
  }

  /**
   * A piece's place relative to the eye (world axes) from its lane (index in
   * the lane table), its guiding centre's lane coordinate less the eye's (dU),
   * and its epicycles. Also its height over the ring plane.
   */
  private place(idx: N, dU: N, X: N, phi: N, Z: N, psi: N, phase: N): { rel: N; z: N; a: N } {
    const { eR, eL, eZ, zEye, rEye, laneOff } = this.u;
    const da = laneOff.add(float(idx).mul(LANE));
    const th = phase.add(phi);
    const y = dU.sub(X.mul(2).mul(sin(th))).toVar();
    const x = da.add(X.mul(cos(th))).sub(y.mul(y).div(rEye.mul(2)));
    const z = Z.mul(sin(phase.add(psi))).toVar();
    return { rel: eR.mul(x).add(eL.mul(y)).add(eZ.mul(z.sub(zEye))).toVar(), z, a: rEye.add(da) };
  }

  /** The lane table's entry for lane idx: (whole blocks, rest, phase, 0). */
  private lane(idx: N): N {
    const i = clamp(idx, int(0), int(LANES - 1));
    return textureLoad(this.laneTex, ivec2(i.mod(int(LANE_TEX)), i.div(int(LANE_TEX))));
  }

  /** Fog between the eye and a piece d away at height z: transmittance and in-scattered radiance (vec3). */
  private fog(d: N, z: N, tau: N, lr: N, lp: N, col: N, w: N, dust: N, sigma: N, cosPhase: N, lit: N): { T: N; S: N } {
    const zMid = z.add(this.u.zEye).mul(0.5);
    const tu = this.unresolved(tau, lr, lp, d.mul(0.5));
    const t = tu.mul(RingNear.slab(this.u.zEye, z, d, sigma));
    const T = exp(t.negate()).toVar();
    // (A mean slant of 0.5 for the short paths to pieces.)
    const S = col.div(w).mul(this.source(w, dust, float(0.5), cosPhase, this.selfShadow(tau, zMid, sigma).mul(lit), this.glow(zMid, sigma))).mul(this.u.sunI.div(Math.PI));
    return { T, S: S.mul(float(1).sub(T)) };
  }

  /** Path length weighted by the layer's density (per unit tau, so tau x this is the optical depth) between heights z1 and z2, d apart: exact for the Gaussian. */
  private static slab(z1: N, z2: N, d: N, sigma: N): N {
    const Phi = (z: N) => float(1).div(exp(clamp(z.div(sigma).mul(-1.702), -30, 30)).add(1));
    const dz = z2.sub(z1);
    const steep = d.mul(Phi(z2).sub(Phi(z1)).div(select(abs(dz).lessThan(1e-6), float(1e-6), dz)));
    const flat = RingNear.layer(z1.add(z2).mul(0.5), sigma).mul(d);
    return select(abs(dz).greaterThan(sigma.mul(0.1)), steep, flat);
  }

  // ---------- the sprites ----------

  private buildSprites(): THREE.Mesh {
    const kRes = QUALITY_K[this.quality], sm = sigmaMax(this.field.R, this.field.mu);
    const wins = Array.from({ length: CLASSES }, (_, k) => windowOf(k, kRes, sm));
    const starts: number[] = [];
    let total = 0;
    for (const w of wins) { starts.push(total); total += w.cols * w.rows * SLOTS; }
    const uStart = uniformArray(starts, 'float'), uCols = uniformArray(wins.map((w) => w.cols), 'float'), uRows = uniformArray(wins.map((w) => w.rows), 'float');
    const uLen = uniformArray(Array.from({ length: CLASSES }, (_, k) => rowLength(k)), 'float');
    const uBlk = uniformArray(Array.from({ length: CLASSES }, (_, k) => BLOCK / rowLength(k)), 'float');
    const uCap = uniformArray(Array.from({ length: CLASSES }, (_, k) => radialCap(k)), 'float');
    const U = this.u, step_ = this.field.R.step;

    const v0 = varyingProperty('vec4', 'vRing0'); // corner xy, alpha, fog transmittance
    const v1 = varyingProperty('vec3', 'vRingSunDir');
    const v2 = varyingProperty('vec3', 'vRingSunCol');
    const v3 = varyingProperty('vec3', 'vRingShineDir');
    const v4 = varyingProperty('vec3', 'vRingShineCol');
    const v5 = varyingProperty('vec3', 'vRingAdd'); // fill and fog in-scattering
    const v6 = varyingProperty('float', 'vRingSeed'); // the piece's own shape

    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
    mat.positionNode = Fn(() => {
      const iu = uint(instanceIndex);
      const i = float(iu);
      // Which class: the instance slots run class by class.
      let kk: N = int(0);
      for (let k = 1; k < CLASSES; k++) kk = kk.add(select(i.greaterThanEqual(starts[k]), int(1), int(0)));
      const k = int(kk).toVar();
      const rem = uint(i.sub(uStart.element(k)));
      const cols = uint(uCols.element(k)), rows = uint(uRows.element(k));
      const slot = rem.mod(uint(SLOTS));
      const cell = rem.div(uint(SLOTS));
      const col = int(cell.mod(cols)), row = int(cell.div(cols));
      const idx = int(U.laneEye).sub(int(cols.div(uint(2)))).add(col).toVar();
      const rowRel = row.sub(int(rows.div(uint(2))));
      const ln = this.lane(idx).toVar();
      const len = uLen.element(k).toVar();
      const fl = floor(ln.y.div(len)).toVar();
      // The cell's seed (sim/ringfield.ts cellSeed): lane and row as 32-bit integers.
      const L = uint(U.L0hi).mul(uint(65536)).add(uint(U.L0lo)).add(uint(idx));
      const R = uint(ln.x).mul(uint(uBlk.element(k))).add(uint(fl)).add(uint(rowRel));
      const salt = uint(k.add(int(1))).mul(uint(0x9e3779b9));
      const seed = RingNear.pcg(RingNear.pcg(L.bitXor(salt)).bitXor(R));
      const h0 = RingNear.pcg(seed.add(slot)).toVar();
      // Where the lane is in the profile: its optical depth and size law.
      const pr = this.profile(U.xBase.add(float(idx).mul(LANE / step_)));
      const lr = this.lawRow(pr.law).toVar();
      const p = this.perTau(pr.law, k).mul(min(pr.tau, lr.w)).mul(len.mul(LANE / SLOTS));
      // Pieces gone from the field (taken or knocked out) near the eye: (class x 4 + slot, lane in the table, row's high and low 16 bits).
      const code = k.mul(int(4)).add(int(slot));
      let gone: N = float(0);
      for (let j = 0; j < GONE_MAX; j++) {
        const g = this.goneU.element(j);
        gone = gone.add(select(
          int(g.x).equal(code).and(int(g.y).equal(idx)).and(R.equal(uint(g.z).mul(uint(65536)).add(uint(g.w)))), float(1), float(0)));
      }
      const exists = RingNear.unit(h0).lessThan(p).and(idx.greaterThanEqual(int(0))).and(idx.lessThan(int(LANES))).and(gone.lessThan(0.5));
      // Most slots are empty (about 70% in the A ring, more elsewhere): those stop here, as a point off nowhere.
      const out = vec3(0).toVar();
      v0.assign(vec4(0));
      v1.assign(vec3(0)); v2.assign(vec3(0)); v3.assign(vec3(0)); v4.assign(vec3(0)); v5.assign(vec3(0)); v6.assign(float(0));
      If(exists, () => {
        const h1 = RingNear.pcg(h0), h2 = RingNear.pcg(h1), h3 = RingNear.pcg(h2), h4 = RingNear.pcg(h3), h5 = RingNear.pcg(h4), h6 = RingNear.pcg(h5), h7 = RingNear.pcg(h6);
        const sk = float(S0).mul(pow(float(2), float(k)));
        const lo = max(sk, lr.y), hi = min(sk.mul(2), lr.z), q1 = float(1).sub(lr.x);
        const lo1 = pow(lo, q1), hi1 = pow(max(hi, lo), q1);
        const s = pow(lo1.add(RingNear.unit(h1).mul(hi1.sub(lo1))), float(1).div(q1)).toVar();
        const dU = float(rowRel).mul(len).add(RingNear.unit(h2).mul(len)).sub(ln.y.sub(fl.mul(len)));
        const a0 = U.rEye.add(U.laneOff).add(float(idx).mul(LANE));
        const nOrb = sqrt(float(this.field.mu).div(a0.mul(a0).mul(a0)));
        const sz = float(DISPERSION).div(nOrb), sr = min(sz, uCap.element(k));
        const X = sr.mul(sqrt(log(float(1).sub(RingNear.unit(h3).mul(X_TAIL))).mul(-2)));
        const Z = sz.mul(sqrt(log(float(1).sub(RingNear.unit(h5))).mul(-2)));
        const pl = this.place(idx, dU, X, RingNear.unit(h4).mul(2 * Math.PI), Z, RingNear.unit(h6).mul(2 * Math.PI), ln.z);
        const d = length(pl.rel).toVar();
        // Light: the Sun (planet's shadow, the layer above), Saturnshine, the sheet's glow; fog to the eye.
        const lit = this.sunlit(U.pe.add(pl.rel));
        const back = pl.rel.negate().div(max(d, 1e-3));
        const cosPhase = dot(U.sun, back);
        const fg = this.fog(d, pl.z, pr.tau, lr, this.lawPow(pr.law), pr.col, pr.w, pr.dust, sz, cosPhase, lit);
        // Drawn from the mesh reach (for the classes meshes take) to kRes s, fading over the last fifth; not when the fog hides it.
        const reach = U.kRes.mul(s);
        const fade = float(1).sub(smoothstep(reach.mul(FADE_IN), reach, d));
        const meshTakes = select(k.greaterThanEqual(int(MESH_CLASS)), step(d, U.kMesh.mul(s)), float(0));
        const vis = fade.mul(float(1).sub(meshTakes)).mul(step(0.015, fg.T)).toVar();
        // A sprite never smaller than a pixel and a half across: what it lacks in size it gives up in alpha (same cross-section).
        const rDraw = max(s, U.pix.mul(d).mul(0.75));
        const cover = s.div(rDraw).mul(s.div(rDraw));
        const sunT = this.selfShadow(pr.tau, pl.z, sz).mul(lit);
        const shade = float(0.92).add(RingNear.unit(RingNear.pcg(h7)).mul(0.16)); // as the CPU's (the meshes' o3.x)
        const alb = this.iceColour(pr.near).mul(shade);
        const toCam = (v: N) => vec3(dot(v, U.camR), dot(v, U.camU), dot(v, back));
        const E = U.sunI.div(Math.PI);
        v0.assign(vec4(attribute('position', 'vec3').xy, vis.mul(cover), fg.T));
        v1.assign(toCam(U.sun));
        v2.assign(alb.mul(sunT).mul(E));
        v3.assign(toCam(U.toPlanet));
        v4.assign(alb.mul(U.shine).mul(E));
        v5.assign(alb.mul(this.glow(pl.z, sz)).mul(E).mul(FILL).mul(fg.T).add(fg.S));
        v6.assign(RingNear.unit(RingNear.pcg(h7.add(uint(17)))));
        const corner = attribute('position', 'vec3');
        // (Grown so the lump, a mean SPRITE_LUMP across the triangle's inscribed circle, is s across: same cross-section.)
        const off = U.camR.mul(corner.x).add(U.camU.mul(corner.y)).mul(rDraw.div(SPRITE_LUMP)).mul(step(1e-6, vis));
        out.assign(pl.rel.add(off));
      });
      return out;
    })();
    mat.colorNode = Fn(() => {
      // A lump, not a disc: its outline swells and dips round the centre (three lobes' worth, each piece its own), and
      // its face is clodded a little.
      const q0 = v0.xy, sd = v6.mul(2 * Math.PI);
      const th = atan(q0.y, q0.x.add(1e-7)); // (never atan(0, 0))
      const lobes = sin(th.mul(2).add(sd.mul(3))).mul(0.5).add(sin(th.mul(3).add(sd.mul(7))).mul(0.3)).add(sin(th.mul(5).add(sd.mul(13))).mul(0.2));
      const q = q0.div(lobes.mul(0.1).add(SPRITE_LUMP)).toVar();
      const r2 = dot(q, q);
      const cov = float(1).sub(smoothstep(0.72, 1, r2));
      const clod = vec2(sin(q.x.mul(6.3).add(sd.mul(5))), sin(q.y.mul(5.7).add(sd.mul(11)))).mul(0.18);
      const nrm = normalize(vec3(q.x.add(clod.x), q.y.add(clod.y), sqrt(max(float(1).sub(r2), 0))));
      // Frosty ice: the eye looks along +z in the sprite's frame; v1.z is the phase angle's cosine.
      const sunR = RingNear.frost(dot(nrm, v1), nrm.z, v1.z);
      const shineR = RingNear.frost(dot(nrm, v3), nrm.z, v3.z);
      const c = v2.mul(sunR).add(v4.mul(shineR)).mul(v0.w).add(v5);
      return vec4(c, v0.z.mul(cov));
    })();
    // One triangle round the unit circle per instance (its corners 2 from the centre: the circle is inscribed).
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 2, 0, -Math.sqrt(3), -1, 0, Math.sqrt(3), -1, 0], 3));
    geo.instanceCount = total;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'ring-sprites';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3.2; // after the haze
    this.stats.spriteSlots = total;
    return mesh;
  }

  // ---------- the meshes ----------

  private buildMeshes(): void {
    const U = this.u, step_ = this.field.R.step;
    const o1 = attribute('ringO1', 'vec4'); // lane index in the table, u's whole blocks, u's rest, radius
    const o2 = attribute('ringO2', 'vec4'); // X, phi, Z, psi
    const o3 = attribute('ringO3', 'vec4'); // shade, seed (0-1), 0, 0
    const vSun = varyingProperty('vec3', 'vIceSun');
    const vShine = varyingProperty('vec3', 'vIceShine');
    const vFill = varyingProperty('vec3', 'vIceFill');
    const vFog = varyingProperty('vec3', 'vIceFog');
    const vDirt = varyingProperty('vec3', 'vIceDirt');
    const vT = varyingProperty('float', 'vIceT');
    const vS = varyingProperty('float', 'vIceS');
    const vSeed = varyingProperty('float', 'vIceSeed');
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false });
    mat.positionNode = Fn(() => {
      const idx = int(o1.x).toVar();
      const ln = this.lane(idx);
      const dU = o1.y.sub(ln.x).mul(BLOCK).add(o1.z.sub(ln.y));
      const pl = this.place(idx, dU, o2.x, o2.y, o2.z, o2.w, ln.z);
      const s = o1.w;
      const d = length(pl.rel);
      const pr = this.profile(U.xBase.add(float(idx).mul(LANE / step_)));
      const lr = this.lawRow(pr.law);
      const a0 = U.rEye.add(U.laneOff).add(float(idx).mul(LANE));
      const sz = float(DISPERSION).div(sqrt(float(this.field.mu).div(a0.mul(a0).mul(a0))));
      const lit = this.sunlit(U.pe.add(pl.rel));
      const back = pl.rel.negate().div(max(d, 1e-3));
      const fg = this.fog(d, pl.z, pr.tau, lr, this.lawPow(pr.law), pr.col, pr.w, pr.dust, sz, dot(U.sun, back), lit);
      // Out past the mesh reach the sprites draw it; deep in the fog nothing does.
      const vis = step(d, U.kMesh.mul(s)).mul(step(0.01, fg.T));
      const alb = this.iceColour(pr.near).mul(o3.x);
      const E = U.sunI.div(Math.PI);
      vSun.assign(alb.mul(this.selfShadow(pr.tau, pl.z, sz).mul(lit)).mul(E));
      vShine.assign(alb.mul(U.shine).mul(E));
      vFill.assign(alb.mul(this.glow(pl.z, sz)).mul(E).mul(FILL).mul(fg.T));
      vFog.assign(fg.S);
      vDirt.assign(RingNear.dirt(pr.col, pr.w));
      vT.assign(fg.T);
      vS.assign(s);
      vSeed.assign(o3.y);
      return positionLocal.mul(vis).add(pl.rel);
    })();
    mat.colorNode = Fn(() => {
      const p = attribute('position', 'vec3').toVar(); // on the unit-sized lump, turning with it
      const off = vec3(vSeed.mul(53.1), vSeed.mul(17.7), vSeed.mul(31.3)); // each piece its own frost
      const n0 = normalize(normalWorld).toVar();
      const view = normalize(positionWorld).negate().toVar(); // the eye is at the origin
      const fw = max(length(fwidth(p)), 1e-6).toVar(); // a pixel, in radii
      // Clods and frost: a height field over the lump (in radii), each octave faded out once a pixel spans it.
      const q = p.add(off);
      const n1 = mx_noise_float(q.mul(2.2)).toVar();
      const n2 = mx_noise_float(q.mul(6.5)).mul(float(1).sub(smoothstep(0.08, 0.3, fw.mul(6.5)))).toVar();
      const n3 = mx_noise_float(q.mul(19)).mul(float(1).sub(smoothstep(0.08, 0.3, fw.mul(19))));
      const hgt = n2.mul(0.03).add(n3.mul(0.01)).toVar();
      // ...bent into the normal by its slope across the pixel (Mikkelsen's surface gradient), in metres.
      const H = hgt.mul(vS);
      const dpx = dFdx(positionWorld), dpy = dFdy(positionWorld);
      const r1 = cross(dpy, n0), r2 = cross(n0, dpx);
      const det = dot(dpx, r1);
      const grad = r1.mul(dFdx(H)).add(r2.mul(dFdy(H))).mul(sign(det));
      const nrm = normalize(abs(det).mul(n0).sub(grad).add(n0.mul(1e-12))).toVar();
      const mu = dot(nrm, view);
      // The ice's own colour: clean frost a little brighter on the clods, the ring's dust (tholins, silicates) in the
      // hollows and in patches; on the whole as bright as the ring's photometry says (sprites and haze the same).
      const stain = smoothstep(0.05, 0.6, n1.mul(-1).sub(n2.mul(0.4))).mul(0.55);
      const frosty = float(1).add(smoothstep(0, 0.06, hgt).mul(0.12)).sub(smoothstep(0, 0.05, hgt.negate()).mul(0.06));
      const albMod = mix(vec3(1), vDirt, stain).mul(frosty).mul(1.03).toVar();
      const cp = dot(U.sun, view), cs = dot(U.toPlanet, view);
      const lit = vSun.mul(RingNear.frost(dot(nrm, U.sun), mu, cp)).add(vShine.mul(RingNear.frost(dot(nrm, U.toPlanet), mu, cs))).mul(vT);
      // Glints: here and there an ice grain's facet throws the Sun straight at the eye (grains of about a 40th of the
      // lump; only while a grain is bigger than a pixel, so they never fizz).
      const G = 40;
      const glint = float(0).toVar();
      If(fw.mul(G).lessThan(0.6), () => {
        const cell = floor(p.mul(G).add(off));
        const hs = (k: N) => fract(sin(dot(cell, k)).mul(43758.5453));
        const h1 = hs(vec3(127.1, 311.7, 74.7)), h2 = hs(vec3(269.5, 183.3, 246.1)), h3 = hs(vec3(113.5, 271.9, 124.6));
        const facet = normalize(nrm.add(vec3(h2, h3, h1).sub(0.5).mul(0.7)));
        const half = normalize(U.sun.add(view));
        glint.assign(pow(max(dot(facet, half), 0), 400).mul(step(0.92, h1)).mul(step(0, dot(nrm, U.sun)))
          .mul(float(1).sub(smoothstep(0.25, 0.6, fw.mul(G)))).mul(8));
      });
      const c = lit.mul(albMod).add(vFill.mul(albMod)).mul(attribute('color', 'vec3')).add(vSun.mul(glint).mul(vT)).add(vFog);
      return vec4(c, 1);
    })();
    // Two banks of the 30 meshes: one drawn while the other's lists are made, over as many frames as that takes.
    const geos = LODS.map((l) => Array.from({ length: SHAPES }, (_, sh) => iceGeometry(sh, l.detail)));
    for (let bank = 0; bank < 2; bank++) {
      const list: Bank = [];
      for (let lod = 0; lod < LODS.length; lod++) {
        for (let sh = 0; sh < SHAPES; sh++) {
          const max = LODS[lod].max;
          const geo = new THREE.BufferGeometry();
          const g0 = geos[lod][sh];
          geo.setAttribute('position', g0.getAttribute('position'));
          geo.setAttribute('normal', g0.getAttribute('normal'));
          geo.setAttribute('color', g0.getAttribute('color'));
          geo.setIndex(g0.getIndex());
          geo.boundingSphere = g0.boundingSphere;
          const a1 = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
          const a2 = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
          const a3 = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
          geo.setAttribute('ringO1', a1);
          geo.setAttribute('ringO2', a2);
          geo.setAttribute('ringO3', a3);
          const mesh = new THREE.InstancedMesh(geo, mat, max);
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.count = 0;
          mesh.frustumCulled = false;
          mesh.visible = bank === 0;
          mesh.name = `ring-ice-${bank}-${lod}-${sh}`;
          this.group.add(mesh);
          list.push({ mesh, o1: a1, o2: a2, o3: a3, lod, n: 0 });
        }
      }
      this.banks.push(list);
    }
  }

  // ---------- the haze ----------

  private buildHaze(steps: number): THREE.Mesh {
    const U = this.u, R = this.field.R, eq = this.eq, kq = eq / this.pol - 1;
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.BackSide, fog: false });
    mat.colorNode = Fn(() => {
      const dir = normalize(positionWorld).toVar();
      // The ray in the eye's frame (out, along, north): heights and radii from the eye's own (float64-made) height
      // and radius, never from the planet-centred position (float32 holds that only to 8 m, as thick as the layer).
      const uz = dot(dir, U.eZ).toVar(), ua = dot(dir, U.eR).toVar(), ub = dot(dir, U.eL).toVar();
      const ze = U.zEye;
      const zc = float(4 * sigmaMax(R, this.field.mu)); // the layer's edge for every radius (its sigma is largest outermost)
      const inside = abs(ze).lessThan(zc);
      // Where the ray is inside the layer (|z| < 4 sigma).
      const uzs = select(abs(uz).lessThan(1e-7), float(1e-7), uz);
      const dA = zc.negate().sub(ze).div(uzs), dB = zc.sub(ze).div(uzs);
      const d0 = max(min(dA, dB), 0.25).toVar();
      const d1 = min(max(dA, dB), HAZE_FAR).toVar();
      // ...and short of the planet (its spheroid stretched to a sphere along the pole; km are enough here).
      const pq = U.pe.add(U.eZ.mul(dot(U.pe, U.eZ).mul(kq)));
      const dq = dir.add(U.eZ.mul(uz.mul(kq)));
      const qa = dot(dq, dq), qb = dot(pq, dq), qc = dot(pq, pq).sub(eq * eq);
      const disc = qb.mul(qb).sub(qa.mul(qc));
      const tHit = qb.negate().sub(sqrt(max(disc, 0))).div(qa);
      d1.assign(select(disc.greaterThan(0).and(tHit.greaterThan(0)), min(d1, tHit), d1));
      const T = float(1).toVar(), acc = vec3(0).toVar();
      // Rays that miss the layer (half the sky, from above it) cost nothing more.
      If(d1.greaterThan(d0), () => {
        const ratio = max(d1.div(d0), 1.000001).toVar();
        const mu = max(abs(uz), 0.02).toVar();
        const cosPhase = dot(U.sun, dir.negate()).toVar();
        const hg = (g: number) => float(1 - g * g).div(pow(float(1 + g * g).add(cosPhase.mul(2 * g)), 1.5));
        const hgP = hg(PHASE_G.particles).toVar(), hgD = hg(PHASE_G.dust).toVar();
        // Steps: from inside the layer, spaced geometrically (metres near, kilometres far); from outside, evenly
        // across the crossing (even in height, which is what the Gaussian needs).
        const at = (f: N) => select(inside, d0.mul(pow(ratio, f)), mix(d0, d1, f));
        Loop(steps, ({ i }: { i: N }) => {
          const ta = at(float(i).div(steps)), tb = at(float(i).add(1).div(steps));
          const tm = ta.add(tb).mul(0.5);
          const za = ze.add(uz.mul(ta)), zb = ze.add(uz.mul(tb)), zm = za.add(zb).mul(0.5);
          const x = U.rEye.add(ua.mul(tm)), y = ub.mul(tm);
          const rr = sqrt(x.mul(x).add(y.mul(y)));
          const pr = this.profile(rr.sub(R.inner).div(R.step));
          const lr = this.lawRow(pr.law), lp = this.lawPow(pr.law);
          const sig = float(DISPERSION).div(sqrt(float(this.field.mu).div(rr.mul(rr).mul(rr))));
          const dt = this.unresolved(pr.tau, lr, lp, tm).mul(RingNear.slab(za, zb, tb.sub(ta), sig));
          // The planet's shadow at each sample (the far ring can be in it when the near ring is not; km are enough here).
          const lit = this.sunlit(U.pe.add(dir.mul(tm)));
          const S = this.source(pr.w, pr.dust, mu, cosPhase, this.selfShadow(pr.tau, zm, sig).mul(lit), this.glow(zm, sig), hgP, hgD);
          const e = exp(dt.negate());
          acc.addAssign(pr.col.div(pr.w).mul(S).mul(T.mul(float(1).sub(e))));
          T.mulAssign(e);
          If(T.lessThan(0.003), () => { Break(); });
        });
        acc.mulAssign(this.speckle(uz, ua, ub));
      });
      const alpha = float(1).sub(T).mul(U.haze);
      const rad = acc.mul(U.sunI.div(Math.PI)).mul(U.haze);
      return vec4(rad.div(max(alpha, 1e-5)), alpha);
    })();
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(HAZE_RADIUS, 48, 24), mat);
    mesh.name = 'ring-haze';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3.1; // after the planets' air shells (3), so the layer hides them as it hides the planet
    return mesh;
  }

  /**
   * The haze's grain. The haze stands for pieces too small to draw one by one, but those nearest the cut are still a
   * few pixels across, and a pixel sees few of them: its brightness wanders from pixel to pixel (shot noise), dying
   * away only where each pixel holds many. So the haze's light is speckled where the view ray meets a reference
   * level of the layer (the mid-plane, or 2 sigma beyond it for rays that never reach it), in cells fixed to the ice,
   * from the pixel's footprint there up to the size of the largest pieces the haze carries, at that distance.
   * Returns the factor (mean 1) on the haze's light.
   */
  private speckle(uz: N, ua: N, ub: N): N {
    const U = this.u, R = this.field.R, ze = U.zEye, sg = U.sigEye.mul(2);
    const down = uz.lessThan(0);
    const zRef = select(down, select(ze.greaterThan(0), float(0), sg.negate()), select(ze.lessThan(0), float(0), sg));
    const ok = select(down, ze.greaterThan(sg.negate()), ze.lessThan(sg));
    const uzs = select(abs(uz).lessThan(1e-6), float(1e-6), uz);
    const t = max(zRef.sub(ze).div(uzs), 0).toVar();
    const x = ua.mul(t), y = ub.mul(t);
    // The size cut there (as unresolved()), within the local law's sizes.
    const rr = sqrt(U.rEye.add(x).mul(U.rEye.add(x)).add(y.mul(y)));
    const pr = this.profile(rr.sub(R.inner).div(R.step));
    const lr = this.lawRow(pr.law);
    const cut = clamp(t.div(U.kRes.mul(FADE_MID)), lr.y, lr.z);
    // (The footprint along the ray's way across the plane, the longer one: no cell is ever finer than a pixel.)
    const foot = t.mul(U.pix).div(max(abs(uz), 0.02)).toVar();
    // Three octaves of cells from about two pixels up (sizes 1 cm x 2^k, so all divide the period).
    const k0 = clamp(floor(log(max(foot.mul(1.5).div(SPECKLE_CELL), 1)).div(Math.LN2)).add(1), 0, 12);
    const X = x.add(U.xAnch), Y = y.add(U.yAnch);
    // Seen only looking well down into the layer (at a graze the cells smear into streaks) and where the reference level is.
    const amp = select(ok, float(SPECKLE_AMP), float(0)).mul(smoothstep(0.06, 0.25, abs(uz))).toVar();
    const out = float(1).toVar();
    If(amp.greaterThan(0.001), () => {
      let sum: N = float(0), wsum: N = float(0);
      for (let o = 0; o < 3; o++) {
        const c = pow(float(2), k0.add(o)).mul(SPECKLE_CELL);
        const per = float(SPECKLE_PERIOD).div(c);
        const P = vec2(X.div(c), Y.div(c));
        const i = floor(P), f = P.sub(i);
        const u = f.mul(f).mul(f.mul(-2).add(3));
        const h = (dx: number, dy: number) => {
          const ix = uint(i.x.add(dx).mod(per).add(per).mod(per)), iy = uint(i.y.add(dy).mod(per).add(per).mod(per));
          return RingNear.unit(RingNear.pcg(RingNear.pcg(ix.add(uint(0x9e3779b9 * (o + 1) >>> 0))).bitXor(iy)));
        };
        const v = mix(mix(h(0, 0), h(1, 0), u.x), mix(h(0, 1), h(1, 1), u.x), u.y);
        // Seen only while the cell is over a pixel or two across, and while pieces that size are left to the haze.
        const w = smoothstep(1.5, 3, c.div(foot)).mul(float(1).sub(smoothstep(2, 4, c.div(cut))));
        sum = sum.add(v.sub(0.5).mul(w));
        wsum = wsum.add(w);
      }
      out.assign(float(1).add(sum.div(max(wsum, 1e-3)).mul(amp.mul(2).mul(min(wsum, 1)))));
    });
    return out;
  }

  // ---------- per frame ----------

  /** Change the budgets: sprites (kRes), mesh reach and haze samples. Low: about 0.3 M sprite slots, medium 0.54 M, high 1.5 M. */
  setQuality(q: RingQuality): void {
    this.quality = q;
    this.u.kRes.value = QUALITY_K[q];
    this.stats.quality = q;
    this.stats.kRes = QUALITY_K[q];
    if (this.sprites) {
      this.group.remove(this.sprites);
      this.sprites.geometry.dispose();
      (this.sprites.material as THREE.Material).dispose();
    }
    this.sprites = this.buildSprites();
    this.group.add(this.sprites);
    if (this.haze) {
      this.group.remove(this.haze);
      this.haze.geometry.dispose();
      (this.haze.material as THREE.Material).dispose();
    }
    this.haze = this.buildHaze(QUALITY_HAZE[q]);
    this.group.add(this.haze);
    this.built = null; // the mesh reach changed: list again
    this.L0 = NaN; // the windows changed: re-centre the lane table
  }

  /** Nothing near: hide everything (the far disc carries the rings). */
  hide(): void {
    this.group.visible = false;
    this.stats.on = false;
    discFade(this.def.id).value = 1;
  }

  /**
   * Each frame near the rings: the eye relative to the planet (system axes, m,
   * float64), the time, the camera (for the sprites' facing and pixel size).
   * Returns false (and hides) when the eye is too far from the ring plane.
   */
  update(eye: { x: number; y: number; z: number }, t: number, camera: THREE.PerspectiveCamera, height: number): boolean {
    const c0 = performance.now();
    const B = this.basis;
    const px = eye.x * B.x.x + eye.y * B.x.y + eye.z * B.x.z;
    const py = eye.x * B.y.x + eye.y * B.y.y + eye.z * B.y.z;
    const pz = eye.x * B.z.x + eye.y * B.z.y + eye.z * B.z.z;
    const rho = Math.hypot(px, py), lambda = Math.atan2(py, px);
    const R = this.field.R;
    // A broken eye (NaN or infinite: a bad state) draws nothing rather than throwing every frame.
    if (!Number.isFinite(rho) || !Number.isFinite(pz) || !Number.isFinite(lambda) || !Number.isFinite(t)) {
      this.job = null;
      this.hide();
      return false;
    }
    if (Math.abs(pz) > NEAR_HEIGHT || rho < R.inner - 50e3 || rho > R.outer + 50e3) {
      this.hide();
      return false;
    }
    this.group.visible = true;
    this.stats.on = true;
    const U = this.u;
    // The eye's frame: out, along, north.
    const cl = Math.cos(lambda), sl = Math.sin(lambda);
    U.eR.value.set(cl * B.x.x + sl * B.y.x, cl * B.x.y + sl * B.y.y, cl * B.x.z + sl * B.y.z);
    U.eL.value.set(-sl * B.x.x + cl * B.y.x, -sl * B.x.y + cl * B.y.y, -sl * B.x.z + cl * B.y.z);
    U.eZ.value.set(B.z.x, B.z.y, B.z.z);
    U.zEye.value = pz;
    U.rEye.value = rho;
    // The lane table: re-centred when the eye has crossed far enough that the widest window would run off it.
    const Le = Math.floor(rho / LANE);
    const widest = windowOf(CLASSES - 1, QUALITY_K[this.quality], sigmaMax(R, this.field.mu)).cols;
    if (!Number.isFinite(this.L0) || Math.abs(Le - (this.L0 + LANES / 2)) > LANES / 2 - widest / 2 - 64) {
      this.L0 = Le - LANES / 2;
      // The meshes' lane indices refer to the table: drop them (the sprites draw those pieces) until new lists are made.
      this.built = null;
      this.job = null;
      for (const m of this.banks[this.front]) m.mesh.count = 0;
      U.kMesh.value = 0;
    }
    const L0 = this.L0;
    U.laneEye.value = Le - L0;
    U.laneOff.value = (L0 + 0.5) * LANE - rho;
    U.L0hi.value = Math.floor(L0 / 65536);
    U.L0lo.value = L0 - Math.floor(L0 / 65536) * 65536;
    U.xBase.value = ((L0 + 0.5) * LANE - R.inner) / R.step;
    // Only the lanes the widest window reaches are filled.
    const fillFrom = Math.max(0, Le - L0 - (widest >> 1) - 16), fillTo = Math.min(LANES, Le - L0 + (widest >> 1) + 16);
    this.field.eyeLanes(t, lambda, L0, LANES, this.laneData, fillFrom, fillTo);
    this.laneTex.needsUpdate = true;
    U.sigEye.value = DISPERSION / Math.sqrt(this.field.mu / (rho * rho * rho));
    // Where the eye is on the ring (out, along with the ice), modulo the speckle's period (haze: speckle).
    U.xAnch.value = mod(rho, SPECKLE_PERIOD);
    U.yAnch.value = mod(this.field.laneCoord(Le, lambda, t), SPECKLE_PERIOD);
    // Sun, planet, camera.
    const sp = this.sun.position, sd = sp.length() || 1;
    U.sun.value.copy(sp).divideScalar(sd);
    U.sunI.value = this.sun.intensity;
    U.sunAng.value = SUN_RADIUS / sd;
    U.pe.value.set(eye.x, eye.y, eye.z);
    const el = Math.hypot(eye.x, eye.y, eye.z);
    U.toPlanet.value.set(-eye.x / el, -eye.y / el, -eye.z / el);
    camera.matrixWorld.extractBasis(U.camR.value, U.camU.value, this.scratch.v);
    U.pix.value = ((camera.fov * Math.PI) / 180) / Math.max(1, height);
    const sv = U.sun.value, sunP = this.scratch.sunP;
    sunP.x = sv.x * B.x.x + sv.y * B.x.y + sv.z * B.x.z;
    sunP.y = sv.x * B.y.x + sv.y * B.y.y + sv.z * B.y.z;
    sunP.z = sv.x * B.z.x + sv.y * B.z.y + sv.z * B.z.z;
    this.scratch.eyeP.x = px; this.scratch.eyeP.y = py; this.scratch.eyeP.z = pz;
    U.shine.value = planetShine(this.scratch.eyeP, sunP, this.eq, PLANET_ALBEDO[this.def.id] ?? 0.4).share;
    const tau = this.field.tau(rho);
    const reg = regionAt(R, rho);
    // The sheet's glow on its two faces (I/F, seen at 60 degrees from the plane's normal): pieces and haze take the one of their side.
    const mu0s = sunP.z === 0 ? 1e-3 : sunP.z;
    U.fillLit.value = tau > 0 ? ringReflectance(tau, reg?.albedo ?? 0.5, reg?.dust ?? 0, mu0s, Math.sign(mu0s) * 0.5, 0).iof : 0;
    U.fillUnlit.value = tau > 0 ? ringReflectance(tau, reg?.albedo ?? 0.5, reg?.dust ?? 0, mu0s, -Math.sign(mu0s) * 0.5, 0).iof : 0;
    // Haze in, R1's disc out, as the eye comes down to the plane.
    const h = Math.abs(pz);
    const hz = 1 - smooth(HAZE_FULL, 20e3, h);
    U.haze.value = hz;
    discFade(this.def.id).value = 1 - hz;
    this.haze!.visible = hz > 0 && this.parts.haze;
    this.sprites!.visible = this.parts.sprites;
    for (const m of this.banks[this.front]) m.mesh.visible = this.parts.meshes;
    this.stats.haze = hz;
    this.stats.region = reg?.name ?? 'outside the rings';
    this.stats.tau = tau;
    this.stats.height = pz;
    this.stats.radiusKm = rho / 1e3;
    this.goneTick(Le);
    this.stats.frameMs = performance.now() - c0;
    // Meshes: listed afresh when the field has moved enough under the eye (or the table moved).
    this.meshTick(t, lambda, rho, pz);
    return true;
  }

  /** Pieces gone from the field: the meshes are listed afresh, the sprites told the nearest few. */
  private goneTick(Le: number): void {
    const gone = this.field.gone;
    if (gone.size !== this.goneSeen) {
      this.goneSeen = gone.size;
      this.goneParsed = [...gone].map(parsePieceKey).filter((x): x is NonNullable<typeof x> => !!x && x.k < CLASSES);
      // Cached cells may hold them: make the lists again.
      this.cells.clear();
      this.cellCount = this.pieceCount = 0;
      this.built = null;
      this.job = null;
    }
    const arr = this.goneU.array as THREE.Vector4[];
    const near = this.goneParsed.length > GONE_MAX
      ? [...this.goneParsed].sort((a, b) => Math.abs(a.L - Le) - Math.abs(b.L - Le)).slice(0, GONE_MAX)
      : this.goneParsed;
    for (let j = 0; j < GONE_MAX; j++) {
      const g = near[j];
      const idx = g ? g.L - this.L0 : -1;
      if (!g || idx < 0 || idx >= LANES) arr[j].set(-1, -1, 0, 0);
      else {
        const row = g.row >>> 0;
        arr[j].set(g.k * 4 + g.slot, idx, Math.floor(row / 65536), row % 65536);
      }
    }
  }

  /** Should the mesh lists be rebuilt? The furthest a listed piece can have moved relative to the eye since they were made, m. */
  private drift(t: number, lambda: number, rho: number, z: number): number {
    const b = this.built;
    if (!b) return Infinity;
    const n = Math.sqrt(this.field.mu / (rho * rho * rho));
    const far = K_MESH * 2 * S0 * Math.pow(2, CLASSES - 1); // the reach of the biggest blocks
    const along = Math.abs(wrapPi(lambda - b.lambda - n * (t - b.t))) * rho; // the eye against its own lane
    return along + 1.5 * n * far * Math.abs(t - b.t) + Math.abs(rho - b.rho) + Math.abs(z - b.z);
  }

  private meshTick(t: number, lambda: number, rho: number, z: number): void {
    if (!this.job) {
      const moved = this.drift(t, lambda, rho, z);
      if (!(moved > 6)) return;
      if (performance.now() - this.lastRebuild < 150 && this.built) return;
      this.startJob(t, lambda, rho, z);
      if (!this.job) return;
    }
    this.work();
  }

  /** The cached cell (k, L, row), made if new. */
  private cellOf(k: number, L: number, row: number): RingPiece[] {
    const key = k * 1e8 + L;
    let m = this.cells.get(key);
    if (!m) this.cells.set(key, (m = new Map()));
    let c = m.get(row);
    if (!c) {
      c = this.field.cell(k, L, row);
      m.set(row, c);
      this.cellCount++;
      this.pieceCount += c.length;
    }
    return c;
  }

  private startJob(t: number, lambda: number, rho: number, z: number): void {
    if (![t, lambda, rho, z].every(Number.isFinite)) return; // (update refuses these; never list from a broken eye)
    if (this.cellCount > 400000) { this.cells.clear(); this.cellCount = 0; this.pieceCount = 0; }
    const F = this.field;
    // Mesh reach: K_MESH, less in a dense ring so the meshes stay within their buffers.
    const lr = F.lawAt(rho);
    let est = 0;
    const kq = QUALITY_MESH[this.quality];
    for (let k = MESH_CLASS; k < CLASSES; k++) est += F.perTau[lr.index][k] * F.tauMade(rho) * Math.PI * Math.pow(kq * 1.5 * S0 * Math.pow(2, k), 2);
    const kMesh = Math.min(kq, kq * Math.sqrt(MESH_BUDGET[this.quality] / Math.max(1, est)));
    const back = this.banks[1 - this.front];
    for (const m of back) m.n = 0;
    this.job = { t, lambda, rho, z, kMesh, L0: this.L0, k: CLASSES - 1, L: NaN, drawn: 0, ms: 0, frames: 0 };
  }

  /** Carry on making the mesh lists for up to REBUILD_BUDGET ms; swap banks when done. */
  private work(): void {
    const job = this.job!;
    const c0 = performance.now();
    const F = this.field, back = this.banks[1 - this.front];
    const { t, lambda, rho, z, kMesh, L0 } = job;
    const { p, e, mtx, qt, sc, zero, ax } = this.scratch;
    e.x = rho * Math.cos(lambda); e.y = rho * Math.sin(lambda); e.z = z;
    let visited = 0;
    for (; job.k >= MESH_CLASS; job.k--, job.L = NaN) {
      const k = job.k;
      const reach = kMesh * 2 * S0 * Math.pow(2, k) * 1.15 + 10;
      const len = rowLength(k);
      const La = Math.floor((rho - reach) / LANE) - 2, Lb = Math.floor((rho + reach) / LANE) + 2;
      if (!Number.isFinite(job.L)) job.L = La;
      for (; job.L <= Lb; job.L++) {
        if ((++visited & 15) === 0 && performance.now() - c0 > REBUILD_BUDGET) {
          job.ms += performance.now() - c0;
          job.frames++;
          return; // more next frame
        }
        const L = job.L, a = (L + 0.5) * LANE;
        const dr = Math.abs(a - rho);
        if (dr > reach + 20 || a < F.R.inner || a > F.R.outer) continue;
        if (!(F.cellMean(k, L) > 0)) continue;
        const half = Math.sqrt(Math.max(0, reach * reach - Math.max(0, dr - 20) ** 2)) + 2 * X_TRUNC * radialCap(k) + len;
        const u = F.laneCoord(L, lambda, t);
        const r0 = Math.floor((u - half) / len), r1 = Math.floor((u + half) / len);
        for (let row = r0; row <= r1; row++) {
          for (const pc of this.cellOf(k, L, row)) {
            F.position(pc, t, p);
            const d = Math.hypot(p.x - e.x, p.y - e.y, p.z - e.z);
            if (d > kMesh * pc.s * 1.15 + 6) continue;
            let lod = 0;
            while (d >= LODS[lod].upTo * pc.s) lod++;
            // A full level of detail hands its pieces on to the next (coarser, never missing).
            while (lod < LODS.length - 1 && back[lod * SHAPES + pc.shape].n >= LODS[lod].max) lod++;
            const slot = back[lod * SHAPES + pc.shape];
            const c = slot.n;
            if (c >= LODS[lod].max) continue;
            slot.n++;
            job.drawn++;
            const hi = Math.floor(pc.u / BLOCK);
            slot.o1.setXYZW(c, L - L0, hi, pc.u - hi * BLOCK, pc.s);
            slot.o2.setXYZW(c, pc.X, pc.phi, pc.Z, pc.psi);
            slot.o3.setXYZW(c, pc.shade, (pc.h[1] >>> 8) / 16777216, 0, 0);
            let m = (pc as RingPiece & { m?: Float32Array }).m;
            if (!m) {
              // Its turn and size, made once and kept with the cached piece.
              ax.set(pc.h[0] / 2 ** 32 - 0.5, pc.h[1] / 2 ** 32 - 0.5, pc.h[2] / 2 ** 32 - 0.5).normalize();
              qt.setFromAxisAngle(ax, (pc.h[0] % 6283) / 1000);
              sc.setScalar(pc.s);
              m = (pc as RingPiece & { m?: Float32Array }).m = new Float32Array(mtx.compose(zero, qt, sc).elements);
            }
            (slot.mesh.instanceMatrix.array as Float32Array).set(m, 16 * c);
          }
        }
      }
    }
    // Done: show the new lists.
    if (job.L0 !== this.L0) { this.job = null; this.built = null; return; } // the lane table moved meanwhile: start again
    for (const m of back) {
      m.mesh.count = m.n;
      if (m.n > 0) {
        m.mesh.instanceMatrix.clearUpdateRanges();
        m.mesh.instanceMatrix.needsUpdate = true;
        m.o1.needsUpdate = m.o2.needsUpdate = m.o3.needsUpdate = true;
      }
      m.mesh.visible = this.parts.meshes;
    }
    for (const m of this.banks[this.front]) m.mesh.visible = false;
    this.front = 1 - this.front;
    this.u.kMesh.value = kMesh;
    this.job = null;
    this.lastRebuild = performance.now();
    this.built = { t, lambda, rho, z, L0, kMesh };
    const ms = job.ms + (performance.now() - c0);
    this.stats.rebuildMs = ms;
    this.stats.worstMs = Math.max(this.stats.worstMs, ms);
    this.stats.rebuilds++;
    this.stats.meshes = job.drawn;
    this.stats.kMesh = kMesh;
    this.stats.cachedCells = this.cellCount;
    this.stats.cachedPieces = this.pieceCount;
  }

  /** Draw calls the near field makes now. */
  drawCalls(): number {
    if (!this.group.visible) return 0;
    return (this.sprites?.visible ? 1 : 0) + (this.haze?.visible ? 1 : 0) + this.banks[this.front].filter((m) => m.mesh.visible && m.mesh.count > 0).length;
  }
}

function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function wrapPi(x: number): number {
  const y = ((x + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  return y - Math.PI;
}
