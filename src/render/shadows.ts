// Shadows, stage 1: the flown ship's shadow on the ground while she is low
// over a surface (owner's order: (1) this, (2) rocks, crater rims and bases on
// airless worlds, (3) ring shadows and eclipses).
//
// ONE MAP, FITTED TO HER
//   One directional shadow map from the Sun, an orthographic view along the
//   sunlight fitted tightly round her bounding sphere (her model, legs, rig,
//   grapple and any pinnace riding her cradle), so its texels are a few
//   centimetres across her (2048 a side: ~6 cm over a 112 m Packet; 1024 on
//   low quality). In the map's own axes the shadow on the ground is just her
//   silhouette: the frustum's square holds it at any sun height, however long
//   it falls across the ground (a 112 m Packet at a 5 deg sun throws one over
//   a kilometre long). The depth range is extended along the light down to the
//   ground (fitShadowFrustum), so the frustum holds the whole footprint.
//
// WHAT IS STORED
//   Not a depth buffer (the main pass's is logarithmic): her own casters are
//   drawn with a flat material that writes, into a single-channel float32
//   target, the linear distance along the light from the map's near plane
//   plus 1 (so 0, the clear value, means "nothing here"). Only she is in the
//   map; the ground is not, so the ground cannot shadow itself (no acne) and
//   the comparison needs next to no bias: the shadow meets her feet.
//
// RECEIVING
//   The Sun is main.ts's point light. Its custom shadow node is
//   ShipShadows.node (the share of sunlight reaching a fragment, 1 lit), so
//   three.js multiplies the DIRECT sunlight by it on every mesh with
//   receiveShadow, and draws no shadow map of its own for it; the scene's
//   small ambient and the ground detail's own fill stay. Receivers (the
//   terrain patch and Tranquility Base's ground disc, the rocks, bases,
//   Tranquility Base's hardware, and her own hull if self-shadowing is on)
//   get receiveShadow ONLY while the map is drawn (receive()): off, they draw
//   with exactly the shaders they had without shadows.
//   The map's v runs from its top row (three.js's render-target convention
//   on both backends); the debug view and the receivers both read it so.
//   A small PCF: a 5-tap search for the blocker's distance, then 8 taps on
//   a Vogel disc turned per pixel; the filter radius is the Sun's real
//   penumbra (the blocker's distance from the ground times the Sun's angular
//   diameter there: 9 mm per metre at the Moon), at least about a texel, so
//   the shadow is crisp at her feet and soft from her nose; where that
//   penumbra is wider than the filter reaches (MAX_SPREAD texels: from a few
//   hundred metres up) the shadow is drawn fainter by the shortfall. Not
//   filtered: a fixed disc would band; the turned one leaves a fine grain in
//   wide penumbrae instead. On airless worlds the shadow is near black
//   (AIRLESS_FILL: what the sunlit ground round about and her own lit hull
//   scatter in; it multiplies the colour, so the scene's tiny ambient is
//   darkened too); with air the sky fills it (airFill, from the air's optical depth: Mars ~0.4, Titan ~0.8).
//
// CAMERA-RELATIVE
//   Everything is placed relative to her drawn position: the map's origin is
//   kept as an offset from her (float64 on the CPU), and the receivers read
//   her drawn position as each object is drawn (so a second view, the port
//   view's inset, which places the world round another camera, agrees).
//   Nothing is ever far from the origin in float32.
//
// COST
//   Off (the default far from the ground): no pass, and the receivers draw
//   with their own materials (shaders bit for bit as without shadows). On:
//   one pass of her opaque meshes (a few tens of draw calls; the Packet is 13 meshes, ~30k triangles) into 2048^2 R32F, and in
//   the receivers 5 fetches where the map covers the ground and 13 inside the
//   shadow: estimated 0.1-0.4 ms on an M-series GPU at 1080p (budget 1 ms).
//   Self-shadowing (her hull taking the map) is optional and off: self(true).
//   No allocation per frame.
//
// Units: metres.
import * as THREE from 'three/webgpu';
import { Fn, If, cameraViewMatrix, clamp, cos, dot, float, fract, normalView, normalize, positionView, positionWorld, screenCoordinate, select, sin, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { BodyDef } from '../sim/sol';
import { airOf, pressure } from '../sim/aero';

export type V3 = readonly [number, number, number];

/** Shadows switch on below this radar altitude, m, and off above SHADOW_OFF_ALT (hysteresis). */
export const SHADOW_ON_ALT = 3000;
export const SHADOW_OFF_ALT = 3500;
/** Nor with the eye further from her than this, m (her shadow is not to be seen). */
export const SHADOW_EYE_MAX = 40e3;
/** Map size by ground detail quality. */
export const SHADOW_SIZE = { low: 1024, medium: 2048, high: 2048 } as const;
export type ShadowQuality = keyof typeof SHADOW_SIZE;
/** Margin round her bounding sphere in the map, as a share of its radius. */
export const SHADOW_MARGIN = 0.04;
/** Longest reach of the frustum along the light below her, m. */
export const SHADOW_MAX_REACH = 60e3;
/** Lowest sun the frustum is fitted for (sine of its elevation): below it the reach is capped. */
export const SHADOW_MIN_SIN = Math.sin((0.5 * Math.PI) / 180);
/** Blocker search taps and filter taps. */
export const SEARCH_TAPS = 5, FILTER_TAPS = 8;
/** Widest filter radius, texels (beyond it the shadow is made fainter instead: penumbraStrength). */
export const MAX_SPREAD = 24;
/** Narrowest filter radius, texels (no stair steps at her feet). */
export const MIN_SPREAD = 1.25;
/** Share of the direct light left in her shadow on an airless world. */
export const AIRLESS_FILL = 0.04;
/** Comparison bias, m (half a texel is added). */
export const SHADOW_BIAS = 0.02;

/** The light-space frustum: a camera at `origin` looking along `dir` (the way the light travels), `right` and `up` across it. */
export interface ShadowFrustum {
  origin: [number, number, number];
  dir: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  /** Half-width of the square, m. */
  half: number;
  near: number;
  far: number;
  /** From her centre along the light to the farthest point of her shadow on the ground, m. */
  reach: number;
  /** Texel size across the light, m. */
  texel: number;
  /** Depth of her bounding sphere's near side from the near plane, m. */
  nearest: number;
}

export function newFrustum(): ShadowFrustum {
  return { origin: [0, 0, 0], dir: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0], half: 1, near: 0, far: 1, reach: 0, texel: 1, nearest: 0 };
}

const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Fit the map round her: bounding sphere (centre, radius), the unit vector
 * towards the Sun, the ground's up (unit), and the sphere centre's height over
 * the ground (taken as a plane under her), m; `size` texels a side. The square
 * is the sphere's (with a margin); the depth range runs from just sunward of
 * the sphere down the light to the farthest point of her shadow on the
 * ground: (height + R cos e) / sin e below the centre, for a sun e over the
 * horizon, capped at SHADOW_MAX_REACH. The light-space up is the ground's up
 * as seen along the light, so the shadow's long axis runs up the map.
 */
export function fitShadowFrustum(centre: V3, radius: number, sun: V3, groundUp: V3, height: number, size: number, out: ShadowFrustum = newFrustum()): ShadowFrustum {
  const R = radius * (1 + SHADOW_MARGIN);
  const [lx, ly, lz] = sun;
  out.dir[0] = -lx; out.dir[1] = -ly; out.dir[2] = -lz;
  // up: the ground's up less its part along the light; any perpendicular when the Sun is overhead.
  const s = dot3(groundUp, sun);
  let ux = groundUp[0] - s * lx, uy = groundUp[1] - s * ly, uz = groundUp[2] - s * lz;
  let um = Math.hypot(ux, uy, uz);
  if (um < 1e-6) {
    const a: V3 = Math.abs(lx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const t = dot3(a, sun);
    ux = a[0] - t * lx; uy = a[1] - t * ly; uz = a[2] - t * lz;
    um = Math.hypot(ux, uy, uz);
  }
  ux /= um; uy /= um; uz /= um;
  out.up[0] = ux; out.up[1] = uy; out.up[2] = uz;
  // right = up x back, back = sun (the camera looks along -back): right, up, back right-handed.
  out.right[0] = uy * lz - uz * ly; out.right[1] = uz * lx - ux * lz; out.right[2] = ux * ly - uy * lx;
  out.origin[0] = centre[0] + lx * R; out.origin[1] = centre[1] + ly * R; out.origin[2] = centre[2] + lz * R;
  const sinE = Math.max(SHADOW_MIN_SIN, s), cosE = Math.sqrt(Math.max(0, 1 - sinE * sinE));
  out.reach = Math.min(SHADOW_MAX_REACH, Math.max(R, (Math.max(0, height) + R * cosE) / sinE));
  out.half = R;
  out.near = 0;
  out.far = R + out.reach + R * 0.5;
  out.texel = (2 * R) / size;
  out.nearest = 0;
  return out;
}

/** Light-space coordinates of a point: x, y across (m from the axis), depth along the light from the near plane (m). */
export function toLight(f: ShadowFrustum, p: V3): [number, number, number] {
  const d: V3 = [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]];
  return [dot3(d, f.right), dot3(d, f.up), dot3(d, f.dir)];
}

/** Whether a point lies inside the frustum. */
export function inFrustum(f: ShadowFrustum, p: V3, slack = 1e-6): boolean {
  const [x, y, d] = toLight(f, p);
  return Math.abs(x) <= f.half * (1 + slack) && Math.abs(y) <= f.half * (1 + slack) && d >= f.near - slack && d <= f.far * (1 + slack);
}

/**
 * On or off, with hysteresis: on below SHADOW_ON_ALT (radar altitude, m),
 * off above SHADOW_OFF_ALT; never with the Sun wholly under her horizon
 * (`sunSin`, sine of its elevation; its disc is about 0.27 deg in radius at
 * 1 AU), nor with the eye far from her, nor without ground drawn to take it.
 */
export function shadowSwitch(wasOn: boolean, o: { altitude: number; sunSin: number; eyeDist: number; ground: boolean }): boolean {
  if (!o.ground || !Number.isFinite(o.altitude) || o.sunSin < -0.006 || o.eyeDist > SHADOW_EYE_MAX) return false;
  return o.altitude < (wasOn ? SHADOW_OFF_ALT : SHADOW_ON_ALT);
}

/** Known optical depths of the air at the ground (dust and haze, not only gas). */
const TAU: Record<string, number> = { mars: 0.6, titan: 5, venus: 30, earth: 0.25, triton: 0.05, pluto: 0.1 };

/**
 * Share of the direct light left in a shadow on a body: AIRLESS_FILL with no
 * air; with air, the sky's diffuse light by the air's optical depth at the
 * ground (known values for Sol; otherwise Rayleigh-like, scaled from Earth's
 * 0.1 for its 10.3 t/m^2 column, by the column mass p0 / g).
 */
export function airFill(def: BodyDef): number {
  const air = airOf(def);
  if (!air) return AIRLESS_FILL;
  let tau = TAU[def.id];
  if (tau === undefined) {
    const g = def.mu / (def.radius * def.radius);
    tau = (0.1 * (pressure(air, 0) / Math.max(1e-6, g))) / 10330;
  }
  return AIRLESS_FILL + (1 - AIRLESS_FILL) * 0.85 * (1 - Math.exp(-tau));
}

/** The Sun's angular diameter, rad, at a distance. */
export const sunAngle = (sunRadius: number, distance: number) => (2 * sunRadius) / Math.max(1, distance);

/**
 * How dark her shadow can be drawn when the Sun's true penumbra is wider than
 * the filter can reach (radius MAX_SPREAD texels): the light she blocks is
 * then spread wider and fainter, so scale it down by the shortfall (as the
 * shader does per pixel, by that pixel's blocker distance). `reach` is a
 * blocker's distance from the ground along the light.
 */
export function penumbraStrength(reach: number, sunAng: number, texel: number): number {
  const want = 0.5 * reach * sunAng, can = MAX_SPREAD * texel;
  return want <= can ? 1 : Math.max(0.1, can / want);
}

/** Vogel disc offsets (unit radius). */
export const VOGEL: readonly (readonly [number, number])[] = Array.from({ length: FILTER_TAPS }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / FILTER_TAPS), a = i * 2.399963;
  return [r * Math.cos(a), r * Math.sin(a)] as const;
});

const isCaster = (o: THREE.Object3D): o is THREE.Mesh => {
  const m = o as THREE.Mesh;
  if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || o.userData.noShadow) return false;
  const mat = m.material as THREE.Material;
  if (!mat || Array.isArray(mat)) return !!mat;
  return mat.visible !== false && !mat.transparent && mat.depthWrite !== false && mat.colorWrite !== false;
};

export interface ShadowInput {
  /** Her drawn root (camera-relative); the receivers measure from it. */
  anchor: THREE.Object3D;
  /** Roots whose visible opaque meshes cast: her model, a pinnace on her cradle. */
  casters: readonly THREE.Object3D[];
  /** Unit vector towards the Sun (scene axes). */
  sun: [number, number, number];
  /** The ground's up under her (unit). */
  up: [number, number, number];
  /** A point of the ground under her, camera-relative, m. */
  ground: [number, number, number];
  /** Sun's angular diameter, rad. */
  sunAngle: number;
  /** Share of the direct light left in shadow. */
  fill: number;
}

/**
 * The ship's shadow map and its receiving node. Make one; before anything
 * is compiled set `light.shadow.shadowNode = shadows.node`,
 * `light.castShadow = true` and `renderer.shadowMap.enabled = true`; each
 * frame, once she and the ground are placed and just before the main render,
 * call update() with her and the Sun (or off()), then receive() the
 * receivers with `active`.
 */
export class ShipShadows {
  readonly target: THREE.RenderTarget;
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly frustum = newFrustum();
  /** The receiving node: the share of direct sunlight reaching a fragment (1 lit). */
  readonly node: THREE.Node;
  /** User switch (space.shadows.on). */
  enabled = true;
  /** Whether the map was drawn this frame. */
  active = false;
  private quality: ShadowQuality = 'medium';
  private readonly casterScene = new THREE.Scene();
  private readonly depthMaterial: THREE.MeshBasicNodeMaterial;
  private readonly proxies: THREE.Mesh[] = [];
  private readonly found: THREE.Mesh[] = [];
  private readonly box = new THREE.Box3();
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpS = new THREE.Vector3();
  private readonly bx = new THREE.Vector3();
  private readonly by = new THREE.Vector3();
  private readonly bz = new THREE.Vector3();
  private readonly tmpM = new THREE.Matrix4();
  private readonly inv = new THREE.Matrix4();
  private readonly clear = new THREE.Color();
  private readonly collect = (o: THREE.Object3D) => {
    if (isCaster(o)) this.found.push(o);
  };
  private casters = 0;
  private ms = 0;
  private radius = 0;
  private strengthNow = 1;
  private debugOn = false;
  private selfOn = false;
  private readonly marked = new WeakMap<THREE.Object3D, boolean>();
  private debugScene: THREE.Scene | null = null;
  private debugCam: THREE.OrthographicCamera | null = null;
  private readonly u = {
    on: uniform(0),
    anchor: uniform(new THREE.Vector3()),
    offset: uniform(new THREE.Vector3()),
    right: uniform(new THREE.Vector3(1, 0, 0)),
    up: uniform(new THREE.Vector3(0, 1, 0)),
    dir: uniform(new THREE.Vector3(0, 0, -1)),
    invHalf: uniform(1),
    /** uv per metre of blocker distance (half the Sun's angle over the map's width). */
    penK: uniform(0),
    minR: uniform(MIN_SPREAD / 2048),
    maxR: uniform(MAX_SPREAD / 2048),
    nearest: uniform(0),
    bias: uniform(SHADOW_BIAS),
    fill: uniform(AIRLESS_FILL),
    /** Debug: share taken off the light wherever the map is read (0 off). */
    tint: uniform(0),
    normalOffset: uniform(0),
    selfOn: uniform(0),
    isHull: uniform(0).onObjectUpdate((frame: { object?: THREE.Object3D | null }) => (frame.object?.userData.shipHull ? 1 : 0)),
    /** Overall darkness (1: as physics has it). */
    strength: uniform(1),
    span: uniform(1),
  };
  private anchorObj: THREE.Object3D | null = null;

  constructor(quality: ShadowQuality = 'medium') {
    this.quality = quality;
    const n = SHADOW_SIZE[quality];
    this.target = new THREE.RenderTarget(n, n, {
      type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      generateMipmaps: false, depthBuffer: true,
    });
    this.target.texture.name = 'ship-shadow';
    this.casterScene.matrixWorldAutoUpdate = false;
    this.camera.matrixAutoUpdate = true;
    // Her casters: distance along the light from the map's near plane, + 1 (0 is "nothing").
    this.depthMaterial = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    this.depthMaterial.outputNode = vec4(positionView.z.negate().add(1), float(0), float(0), float(1));
    this.u.anchor.onObjectUpdate(() => (this.anchorObj ? this.anchorObj.position : undefined));
    this.u.minR.value = MIN_SPREAD / n;
    this.u.maxR.value = MAX_SPREAD / n;
    this.node = this.makeNode();
  }

  private makeNode(): THREE.Node {
    const u = this.u, map = this.target.texture;
    return Fn(() => {
      const lit = float(1).toVar();
      // The fragment's world normal, made here, outside every branch, and not through three's shared `normalWorld`
      // variable (a named variable first assigned inside a branch would be left unset for the rest of the shader).
      const nW = normalize(vec4(normalView, 0).mul(cameraViewMatrix).xyz).toVar();
      // Her own hull (userData.shipHull, set by receive) takes her map only with self-shadowing on; it may still receive
      // the terrain's and the casters' shadows (render/terrainshadow.ts, render/castershadows.ts).
      If(u.on.greaterThan(0.5).and(u.isHull.lessThan(0.5).or(u.selfOn.greaterThan(0.5))), () => {
        const rel = positionWorld.add(nW.mul(u.normalOffset)).sub(u.anchor.add(u.offset)).toVar();
        // Map uv: three.js samples a render target with v = 0 at its TOP row (NDC y = +1), on WebGPU and on WebGL alike.
        const sx = dot(rel, u.right).mul(u.invHalf).mul(0.5).add(0.5);
        const sy = float(0.5).sub(dot(rel, u.up).mul(u.invHalf).mul(0.5));
        const at = vec2(sx, sy).toVar();
        const d = dot(rel, u.dir).sub(u.bias).toVar();
        If(at.x.greaterThan(0).and(at.x.lessThan(1)).and(at.y.greaterThan(0)).and(at.y.lessThan(1)).and(d.greaterThan(0)), () => {
          // The blocker's distance: the search reaches as far as a penumbra from her nearest point could.
          const rS = clamp(d.sub(u.nearest).mul(u.penK), u.minR, u.maxR);
          const sum = float(0).toVar(), hits = float(0).toVar();
          const search: [number, number][] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
          for (const [ox, oy] of search) {
            const v = texture(map, at.add(vec2(ox, oy).mul(rS))).x;
            const occ = v.greaterThan(0).and(v.sub(1).lessThan(d));
            sum.addAssign(select(occ, v.sub(1), float(0)));
            hits.addAssign(select(occ, float(1), float(0)));
          }
          If(hits.greaterThan(0), () => {
            const block = sum.div(hits);
            const raw = d.sub(block).mul(u.penK).toVar();
            const rP = clamp(raw, u.minR, u.maxR).toVar();
            // Where the Sun's penumbra is wider than the filter reaches, the light she blocks is spread wider and fainter.
            const k = clamp(u.maxR.div(raw.max(1e-9)), 0.1, 1).mul(u.strength);
            // Interleaved gradient noise turns the disc per pixel (no banding in wide penumbrae).
            const ign = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189));
            const a = ign.mul(2 * Math.PI);
            const ca = cos(a).mul(rP), sa = sin(a).mul(rP);
            const occ = float(0).toVar();
            for (const [ox, oy] of VOGEL) {
              const o = vec2(ca.mul(ox).sub(sa.mul(oy)), sa.mul(ox).add(ca.mul(oy)));
              const v = texture(map, at.add(o)).x;
              occ.addAssign(select(v.greaterThan(0).and(v.sub(1).lessThan(d)), float(1), float(0)));
            }
            lit.assign(float(1).sub(occ.mul(1 / FILTER_TAPS).mul(float(1).sub(u.fill)).mul(k)));
          });
          // Debug: the receivers inside the map's square, down-light of its near plane, a little darker (where the map is read).
          lit.mulAssign(float(1).sub(u.tint));
        });
      });
      return lit;
    })();
  }

  /** Her own hull takes the map too (normal offset and a larger bias against acne). Off by default. */
  self(on: boolean): void {
    this.selfOn = on;
    this.u.selfOn.value = on ? 1 : 0;
  }

  get selfShadowing(): boolean {
    return this.selfOn;
  }

  /**
   * Receivers on or off: receiveShadow on every mesh under each root (but
   * those whose material says userData.noShadow), set
   * only where it differs from what that root was last given (a traversal
   * when the shadow switches or a root is new). Draw the receivers with it on
   * only while `active`: off, their shaders are exactly those without shadows.
   */
  receive(roots: Iterable<THREE.Object3D | null | undefined>, on: boolean, hull = false): void {
    for (const r of roots) {
      if (!r || this.marked.get(r) === on) continue;
      this.marked.set(r, on);
      r.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        // A material may opt out (a thin sheet such as a flag would shadow itself: render/heritagemodels.ts).
        o.receiveShadow = on && !((o as THREE.Mesh).material as THREE.Material).userData?.noShadow;
        if (hull) o.userData.shipHull = true;
      });
    }
  }

  /** Ground-detail quality: the map's size. */
  setQuality(q: ShadowQuality): void {
    if (q === this.quality) return;
    this.quality = q;
    const n = SHADOW_SIZE[q];
    this.target.setSize(n, n);
    this.u.minR.value = MIN_SPREAD / n;
    this.u.maxR.value = MAX_SPREAD / n;
  }

  get size(): number {
    return SHADOW_SIZE[this.quality];
  }

  /** Nothing to draw this frame. */
  off(): void {
    this.active = false;
    this.u.on.value = 0;
  }

  /** Draw the map for this frame: once she, her passenger and the ground are placed for the main camera. */
  update(renderer: THREE.WebGPURenderer, inp: ShadowInput): void {
    const t0 = performance.now();
    this.anchorObj = inp.anchor;
    // Her casters: visible opaque meshes (no plume, puffs, glows, windows).
    this.found.length = 0;
    for (const root of inp.casters) {
      if (!root.visible) continue;
      root.updateMatrixWorld(true);
      root.traverseVisible(this.collect);
    }
    // Her bounds in her own axes (a box in world axes grows as she turns), then the sphere round them in the scene's.
    const root = inp.casters[0];
    if (!root) return this.off();
    const box = this.box.makeEmpty();
    this.inv.copy(root.matrixWorld).invert();
    for (const m of this.found) {
      const g = m.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      box.union(this.tmpBox.copy(g.boundingBox!).applyMatrix4(this.tmpM.multiplyMatrices(this.inv, m.matrixWorld)));
    }
    if (box.isEmpty()) return this.off();
    const c = box.getCenter(this.tmpV).applyMatrix4(root.matrixWorld);
    const radius = Math.max(0.5, (box.getSize(this.tmpS).length() / 2) * root.matrixWorld.getMaxScaleOnAxis());
    this.radius = radius;
    const height = (c.x - inp.ground[0]) * inp.up[0] + (c.y - inp.ground[1]) * inp.up[1] + (c.z - inp.ground[2]) * inp.up[2];
    const f = fitShadowFrustum([c.x, c.y, c.z], radius, inp.sun, inp.up, height, this.size, this.frustum);
    f.nearest = f.half - radius;
    // The camera, from the frustum's basis.
    const cam = this.camera;
    cam.left = -f.half; cam.right = f.half; cam.top = f.half; cam.bottom = -f.half;
    cam.near = f.near; cam.far = f.far;
    cam.updateProjectionMatrix();
    cam.position.set(f.origin[0], f.origin[1], f.origin[2]);
    this.tmpM.makeBasis(this.bx.set(f.right[0], f.right[1], f.right[2]), this.by.set(f.up[0], f.up[1], f.up[2]), this.bz.set(-f.dir[0], -f.dir[1], -f.dir[2]));
    cam.quaternion.setFromRotationMatrix(this.tmpM);
    cam.updateMatrixWorld(true);
    // The casters' stand-ins: her geometry with the depth material, at her meshes' places.
    while (this.proxies.length < this.found.length) {
      const p = new THREE.Mesh(undefined, this.depthMaterial);
      p.matrixAutoUpdate = false;
      p.matrixWorldAutoUpdate = false;
      p.frustumCulled = false;
      this.proxies.push(p);
      this.casterScene.add(p);
    }
    this.proxies.forEach((p, i) => {
      const src = this.found[i];
      p.visible = !!src;
      if (!src) return;
      p.geometry = src.geometry;
      p.matrixWorld.copy(src.matrixWorld);
    });
    this.casters = this.found.length;
    // Uniforms, measured from her drawn place.
    const a = inp.anchor.position, u = this.u;
    u.offset.value.set(f.origin[0] - a.x, f.origin[1] - a.y, f.origin[2] - a.z);
    u.right.value.set(f.right[0], f.right[1], f.right[2]);
    u.up.value.set(f.up[0], f.up[1], f.up[2]);
    u.dir.value.set(f.dir[0], f.dir[1], f.dir[2]);
    u.invHalf.value = 1 / f.half;
    u.penK.value = (0.5 * inp.sunAngle) / (2 * f.half);
    u.nearest.value = f.nearest;
    u.fill.value = inp.fill;
    u.span.value = 2 * f.half;
    // For info: how faint the shadow of her centre is drawn (the shader fades each pixel by its own blocker's distance).
    this.strengthNow = penumbraStrength(Math.max(0, height) / Math.max(SHADOW_MIN_SIN, dot3(inp.sun, inp.up)), inp.sunAngle, f.texel);
    u.normalOffset.value = this.selfOn ? 1.5 * f.texel : 0;
    u.bias.value = SHADOW_BIAS + (this.selfOn ? 2 : 0.5) * f.texel;
    // The pass.
    const prevTarget = renderer.getRenderTarget(), prevAlpha = renderer.getClearAlpha(), prevAuto = renderer.autoClear;
    renderer.getClearColor(this.clear);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    renderer.setRenderTarget(this.target);
    renderer.render(this.casterScene, cam);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(this.clear, prevAlpha);
    renderer.autoClear = prevAuto;
    u.on.value = 1;
    this.active = true;
    this.ms += 0.1 * (performance.now() - t0 - this.ms);
  }

  /** Clear the map once (so the texture exists before any receiver is drawn). */
  prime(renderer: THREE.WebGPURenderer): void {
    for (const p of this.proxies) p.visible = false;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.casterScene, this.camera);
    renderer.setRenderTarget(prev);
  }

  /** Debug: show the map in the lower left corner (near: bright; nothing: dark blue). */
  debug(on: boolean): void {
    this.debugOn = on;
    this.u.tint.value = on ? 0.25 : 0;
    if (on && !this.debugScene) {
      this.debugScene = new THREE.Scene();
      this.debugCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const mat = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, fog: false });
      const v = texture(this.target.texture, vec2(uv().x, float(1).sub(uv().y))).x; // the map's top row at the quad's top
      const shade = float(1).sub(v.sub(1).div(this.u.span).clamp(0, 1)).mul(0.8).add(0.2);
      mat.outputNode = select(v.greaterThan(0), vec4(vec3(shade), float(1)), vec4(0.02, 0.03, 0.12, 1));
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      quad.frustumCulled = false;
      quad.position.z = -0.5;
      this.debugScene.add(quad);
    }
  }

  /** After the main render: the debug view, if on. */
  renderDebug(renderer: THREE.WebGPURenderer): void {
    if (!this.debugOn || !this.debugScene || !this.debugCam) return;
    const s = 256, top = renderer.domElement.clientHeight - s - 16;
    const prevAuto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setViewport(16, top, s, s);
    renderer.setScissor(16, top, s, s);
    renderer.setScissorTest(true);
    renderer.render(this.debugScene, this.debugCam);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, renderer.domElement.clientWidth, renderer.domElement.clientHeight);
    renderer.autoClear = prevAuto;
  }

  /**
   * The receiving node's sum on the CPU, from the same uniforms (for tests):
   * the share of sunlight reaching a scene point (camera-relative, m), with
   * `sample(u, v)` standing for the map (0 nothing, else depth + 1). The
   * filter's per-pixel turn is taken as nil.
   */
  litAt(p: V3, sample: (u: number, v: number) => number): number {
    const u = this.u;
    if (u.on.value <= 0.5) return 1;
    const a = this.anchorObj?.position ?? u.anchor.value, o = u.offset.value;
    const rel: V3 = [p[0] - a.x - o.x, p[1] - a.y - o.y, p[2] - a.z - o.z]; // (no normal offset: self-shadowing off)
    const v3 = (w: THREE.Vector3) => rel[0] * w.x + rel[1] * w.y + rel[2] * w.z;
    const sx = v3(u.right.value) * u.invHalf.value * 0.5 + 0.5, sy = 0.5 - v3(u.up.value) * u.invHalf.value * 0.5;
    const d = v3(u.dir.value) - u.bias.value;
    if (!(sx > 0 && sx < 1 && sy > 0 && sy < 1 && d > 0)) return 1;
    const cl = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
    const rS = cl((d - u.nearest.value) * u.penK.value, u.minR.value, u.maxR.value);
    let sum = 0, hits = 0;
    for (const [ox, oy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const v = sample(sx + ox * rS, sy + oy * rS);
      if (v > 0 && v - 1 < d) { sum += v - 1; hits++; }
    }
    const t = 1 - u.tint.value;
    if (!hits) return t;
    const raw = (d - sum / hits) * u.penK.value, rP = cl(raw, u.minR.value, u.maxR.value);
    const k = cl(u.maxR.value / Math.max(raw, 1e-9), 0.1, 1) * u.strength.value;
    let occ = 0;
    for (const [ox, oy] of VOGEL) {
      const v = sample(sx + ox * rP, sy + oy * rP);
      if (v > 0 && v - 1 < d) occ++;
    }
    return (1 - (occ / FILTER_TAPS) * (1 - u.fill.value) * k) * t;
  }

  info() {
    const f = this.frustum;
    return {
      enabled: this.enabled, active: this.active, size: this.size, quality: this.quality,
      frustum: this.active ? { half: +f.half.toFixed(2), far: Math.round(f.far), reach: Math.round(f.reach), texelCm: +(f.texel * 100).toFixed(2) } : null,
      radius: +this.radius.toFixed(1), casters: this.casters, fill: +this.u.fill.value.toFixed(3), centreStrength: +this.strengthNow.toFixed(3),
      debug: this.debugOn, self: this.selfOn,
      /** Main-thread time of the pass (gather, fit, submit), ms (smoothed). GPU time is not measured here. */
      cpuMs: +this.ms.toFixed(3),
      bytes: this.size * this.size * (4 + 4),
    };
  }
}
