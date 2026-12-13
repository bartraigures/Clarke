// Shadows, stage 2: what stands on the ground near the eye casting shadows:
// the rocks (render/rockfield.ts, instanced), bases (pads, buildings, tanks,
// parked shuttles) and Tranquility Base's hardware, on the ground, on each
// other and on the ship.
//
// One directional shadow map from the Sun, a square CASTER_HALF across the
// light (100-150 m) round a ground point ahead of the eye, extended up-sun far
// enough to hold anything whose shadow reaches that square (at a 3 deg sun a
// 5 m boulder's shadow is 95 m long; a 30 m building's, 570 m). As the ship's
// map (render/shadows.ts) it stores the linear distance along the light + 1
// (0 nothing) in R32F, drawn by stand-in meshes (instanced ones share their
// source's instance buffer) with one flat material. The ground is not in it
// (the terrain shadows itself through render/terrainshadow.ts), so the ground
// has no acne; rocks and buildings, which are in it and receive it, are
// kept from shadowing themselves by a normal offset and a bias of a texel or
// two. Edges: a 4-tap bilinear PCF (the Sun's penumbra from a rock is a few
// centimetres: crisp is right).
//
// The rocks' old soft contact blobs are faded out inside the square
// (RockLayer.blobFade), so the two never double; outside it they stay.
//
// Off (low quality, far from ground, user switch): no pass, and receivers
// draw without it. Units: metres.
import * as THREE from 'three/webgpu';
import { withRockShapes } from './rockfield';
import { Fn, If, cameraViewMatrix, dot, float, floor, mix, normalView, normalize, positionView, positionWorld, select, texture, uniform, vec2, vec4 } from 'three/tsl';
import type { V3 } from './shadows';

export type CasterQuality = 'low' | 'medium' | 'high';
/** Map size and half-width across the light (m); none on low. */
export const CASTER_MAP: Record<CasterQuality, { size: number; half: number } | null> = {
  low: null,
  medium: { size: 2048, half: 100 },
  high: { size: 3072, half: 150 },
};
/** Tallest caster allowed for (m): bases' masts and tanks. */
export const CASTER_TALL = 60;
/** Longest reach up-sun, m. */
export const CASTER_MAX_REACH = 25e3;
/** Normal offset and bias, texels. */
export const CASTER_OFFSET = 1.5, CASTER_BIAS = 1.5;

export interface CasterFrustum {
  origin: [number, number, number];
  dir: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  half: number;
  near: number;
  far: number;
  texel: number;
}

const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The map round a ground point `centre` (camera-relative), `half` m across
 * the light, for a unit `sun` and the ground's `up`: its near plane far
 * enough up-sun that anything up to CASTER_TALL high whose shadow can reach
 * the square is in front of it, its far plane as far behind.
 */
export function fitCasterFrustum(centre: V3, half: number, sun: V3, up: V3, size: number): CasterFrustum {
  const s = dot3(sun, up), sinE = Math.max(0.02, s), tanE = sinE / Math.sqrt(1 - sinE * sinE);
  let ux = up[0] - s * sun[0], uy = up[1] - s * sun[1], uz = up[2] - s * sun[2];
  let um = Math.hypot(ux, uy, uz);
  if (um < 1e-6) {
    const a: V3 = Math.abs(sun[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const t = dot3(a, sun);
    ux = a[0] - t * sun[0]; uy = a[1] - t * sun[1]; uz = a[2] - t * sun[2];
    um = Math.hypot(ux, uy, uz);
  }
  ux /= um; uy /= um; uz /= um;
  const right: [number, number, number] = [uy * sun[2] - uz * sun[1], uz * sun[0] - ux * sun[2], ux * sun[1] - uy * sun[0]];
  const reach = Math.min(CASTER_MAX_REACH, (half + CASTER_TALL) / tanE + CASTER_TALL);
  return {
    origin: [centre[0] + sun[0] * reach, centre[1] + sun[1] * reach, centre[2] + sun[2] * reach],
    dir: [-sun[0], -sun[1], -sun[2]], right, up: [ux, uy, uz], half, near: 0, far: 2 * reach + half, texel: (2 * half) / size,
  };
}

/** Light-space (x, y across, depth) of a point. */
export function casterLight(f: CasterFrustum, p: V3): [number, number, number] {
  const d: V3 = [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]];
  return [dot3(d, f.right), dot3(d, f.up), dot3(d, f.dir)];
}

const isCaster = (o: THREE.Object3D): o is THREE.Mesh => {
  const m = o as THREE.Mesh;
  if (!m.isMesh || o.userData.noShadow) return false;
  if ((m as THREE.InstancedMesh).isInstancedMesh && (m as THREE.InstancedMesh).count === 0) return false;
  const mat = m.material as THREE.Material;
  if (!mat || Array.isArray(mat)) return !!mat;
  return mat.visible !== false && !mat.transparent && mat.depthWrite !== false && mat.colorWrite !== false;
};

export interface CasterInput {
  /**
   * The object whose axes the map is made in and placed by each frame (the
   * terrain patch's mesh, its own axes x east, y north, z up). The casters
   * must stand still in it (rocks, bases, Tranquility's hardware do), so a
   * map made once serves while only the camera moves.
   */
  anchor: THREE.Object3D;
  /** Roots whose visible opaque meshes cast (rocks, bases, Tranquility Base's hardware). */
  casters: readonly (THREE.Object3D | null | undefined)[];
  /** Changes whenever a caster's instances change (the rock layer's upload count). */
  stamp: number;
  /** The map's ground point, in the anchor's axes. */
  centre: [number, number, number];
  /** Unit, to the Sun, in the anchor's axes. */
  sun: [number, number, number];
  fill: number;
}

/** Redraw for the Sun when it has moved this far (rad): a 10 m caster's shadow tip at a 4 deg sun moves a texel. */
export const CASTER_SUN_STEP = 5e-5;
/** At most one redraw for the Sun alone in this many frames (time warp). */
export const CASTER_SUN_FRAMES = 8;
/** The map's centre is kept on a lattice of this share of its half-width (redrawn when it steps). */
export const CASTER_STEP = 0.1;
/** Casters smaller across than this many texels are left out (their shadows would be a speck). */
export const CASTER_MIN_TEXELS = 3;

const UP: V3 = [0, 0, 1];

/** Is a sphere (centre c, radius r, in the frustum's axes) over the map's square? */
export function overSquare(f: CasterFrustum, c: V3, r: number): boolean {
  const [x, y, d] = casterLight(f, c);
  return Math.abs(x) < f.half + r && Math.abs(y) < f.half + r && d > f.near - r && d < f.far + r;
}

export class CasterShadows {
  readonly target: THREE.RenderTarget;
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly node: THREE.Node;
  enabled = true;
  active = false;
  /** The map's frustum, in the anchor's axes. */
  frustum: CasterFrustum | null = null;
  private quality: CasterQuality = 'medium';
  private readonly scene = new THREE.Scene();
  private readonly depthMaterial: THREE.MeshBasicNodeMaterial;
  private readonly plain: THREE.Mesh[] = [];
  private readonly instanced = new Map<THREE.InstancedMesh, THREE.InstancedMesh>();
  private readonly found: THREE.Mesh[] = [];
  private readonly collect = (o: THREE.Object3D) => {
    if (isCaster(o)) this.found.push(o);
  };
  private anchorObj: THREE.Object3D | null = null;
  // What the map was drawn for.
  private drawn: { anchor: THREE.Object3D; cx: number; cy: number; sun: V3; stamp: number; roots: (THREE.Object3D | null | undefined)[]; frame: number } | null = null;
  private frameNo = 0;
  private redraws = 0;
  private readonly m = new THREE.Matrix4();
  private readonly mi = new THREE.Matrix4();
  private readonly mt = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly bx = new THREE.Vector3();
  private readonly by = new THREE.Vector3();
  private readonly bz = new THREE.Vector3();
  private readonly sph = new THREE.Sphere();
  private readonly clear = new THREE.Color();
  private ms = 0;
  private casters = 0;
  private instances = 0;
  private readonly u = {
    on: uniform(0),
    anchor: uniform(new THREE.Vector3()),
    offset: uniform(new THREE.Vector3()),
    right: uniform(new THREE.Vector3(1, 0, 0)),
    up: uniform(new THREE.Vector3(0, 1, 0)),
    dir: uniform(new THREE.Vector3(0, 0, -1)),
    invHalf: uniform(1),
    size: uniform(2048),
    bias: uniform(0.1),
    offsetN: uniform(0.1),
    fill: uniform(0.04),
  };

  constructor(quality: CasterQuality = 'medium') {
    this.quality = quality;
    const n = CASTER_MAP[quality]?.size ?? 2048;
    this.target = new THREE.RenderTarget(n, n, {
      type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true,
    });
    this.target.texture.name = 'caster-shadow';
    this.scene.matrixWorldAutoUpdate = false;
    this.depthMaterial = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    this.depthMaterial.outputNode = vec4(positionView.z.negate().add(1), float(0), float(0), float(1));
    this.u.anchor.onObjectUpdate(() => (this.anchorObj ? this.anchorObj.position : undefined));
    this.u.size.value = n;
    this.node = this.makeNode();
  }

  private makeNode(): THREE.Node {
    const u = this.u, map = this.target.texture;
    return Fn(() => {
      const lit = float(1).toVar();
      // Made outside every branch (see render/shadows.ts).
      const nW = normalize(vec4(normalView, 0).mul(cameraViewMatrix).xyz).toVar();
      If(u.on.greaterThan(0.5), () => {
        const rel = positionWorld.add(nW.mul(u.offsetN)).sub(u.anchor.add(u.offset)).toVar();
        // v from the map's top row (three.js's render-target convention; see render/shadows.ts).
        const at = vec2(dot(rel, u.right).mul(u.invHalf).mul(0.5).add(0.5), float(0.5).sub(dot(rel, u.up).mul(u.invHalf).mul(0.5))).toVar();
        const d = dot(rel, u.dir).sub(u.bias).toVar();
        If(at.x.greaterThan(0).and(at.x.lessThan(1)).and(at.y.greaterThan(0)).and(at.y.lessThan(1)).and(d.greaterThan(0)), () => {
          // Bilinear PCF over the four nearest texels.
          const t = at.mul(u.size).sub(0.5), b = floor(t), f = t.sub(b);
          const occ = (ox: number, oy: number) => {
            const v = texture(map, b.add(vec2(ox, oy)).add(0.5).div(u.size)).x;
            return select(v.greaterThan(0).and(v.sub(1).lessThan(d)), float(1), float(0));
          };
          const o = mix(mix(occ(0, 0), occ(1, 0), f.x), mix(occ(0, 1), occ(1, 1), f.x), f.y);
          lit.assign(float(1).sub(o.mul(float(1).sub(u.fill))));
        });
      });
      return lit;
    })();
  }


  private rockDepthMaterial: THREE.MeshBasicNodeMaterial | null = null;
  /** The depth material for the rocks' stand-ins: the same depth, the atlas's shapes. */
  private rockDepth(): THREE.MeshBasicNodeMaterial {
    if (!this.rockDepthMaterial) {
      const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
      m.outputNode = vec4(positionView.z.negate().add(1), float(0), float(0), float(1));
      withRockShapes(m);
      this.rockDepthMaterial = m;
    }
    return this.rockDepthMaterial;
  }

  setQuality(q: CasterQuality): void {
    this.quality = q;
    this.drawn = null;
    const spec = CASTER_MAP[q];
    if (spec && this.target.width !== spec.size) {
      this.target.setSize(spec.size, spec.size);
      this.u.size.value = spec.size;
    }
  }

  /** The map's half-width now (m), or 0 if there is none on this quality. */
  get half(): number {
    return CASTER_MAP[this.quality]?.half ?? 0;
  }

  /** The map's ground point now (in the anchor's axes), or null. */
  get centre(): V3 | null {
    const d = this.drawn;
    return d && this.active ? [d.cx, d.cy, this.centreZ] : null;
  }
  private centreZ = 0;

  off(): void {
    this.active = false;
    this.u.on.value = 0;
  }

  /** Forget the map (it is drawn again at the next update). */
  invalidate(): void {
    this.drawn = null;
  }

  prime(renderer: THREE.WebGPURenderer): void {
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(prev);
  }

  /**
   * Each frame. Draws the map only when it must (the centre stepped, the
   * casters changed, a new anchor, or the Sun moved CASTER_SUN_STEP, at most
   * every CASTER_SUN_FRAMES frames for the Sun alone); otherwise only places
   * the one drawn (a handful of uniforms).
   */
  update(renderer: THREE.WebGPURenderer, inp: CasterInput): void {
    const spec = CASTER_MAP[this.quality];
    if (!this.enabled || !spec) return this.off();
    this.frameNo++;
    const step = CASTER_STEP * spec.half;
    const cx = Math.round(inp.centre[0] / step) * step, cy = Math.round(inp.centre[1] / step) * step;
    const d = this.drawn, sun = inp.sun;
    let redraw = !d || d.anchor !== inp.anchor || d.cx !== cx || d.cy !== cy || d.stamp !== inp.stamp || d.roots.length !== inp.casters.length;
    if (!redraw && d) for (let i = 0; i < inp.casters.length && !redraw; i++) redraw = d.roots[i] !== inp.casters[i];
    if (!redraw && d) {
      const c = sun[0] * d.sun[0] + sun[1] * d.sun[1] + sun[2] * d.sun[2];
      redraw = Math.acos(Math.min(1, c)) > CASTER_SUN_STEP && this.frameNo - d.frame >= CASTER_SUN_FRAMES;
    }
    this.anchorObj = inp.anchor;
    if (redraw) {
      // The height under a re-centred map: the one given (the ground near the eye; a step off changes it little).
      if (!d || d.cx !== cx || d.cy !== cy || d.anchor !== inp.anchor) this.centreZ = inp.centre[2];
      this.draw(renderer, inp, [cx, cy, this.centreZ], spec.half, spec.size);
      this.drawn = { anchor: inp.anchor, cx, cy, sun: [sun[0], sun[1], sun[2]], stamp: inp.stamp, roots: inp.casters.slice(), frame: this.frameNo };
    }
    // Place it: its axes and origin from the anchor's axes into the scene's (the anchor is in the scene's root).
    const f = this.frustum!, a = inp.anchor, u = this.u;
    this.q.copy(a.quaternion);
    u.right.value.set(...f.right).applyQuaternion(this.q);
    u.up.value.set(...f.up).applyQuaternion(this.q);
    u.dir.value.set(...f.dir).applyQuaternion(this.q);
    u.offset.value.set(...f.origin).applyQuaternion(this.q);
    u.fill.value = inp.fill;
    u.on.value = 1;
    this.active = true;
  }

  private draw(renderer: THREE.WebGPURenderer, inp: CasterInput, centre: V3, half: number, size: number): void {
    const t0 = performance.now();
    const a = inp.anchor;
    a.updateMatrixWorld(true);
    this.mi.copy(a.matrixWorld).invert();
    const f = fitCasterFrustum(centre, half, inp.sun, UP, size);
    this.frustum = f;
    const minR = 0.5 * CASTER_MIN_TEXELS * f.texel;
    this.found.length = 0;
    for (const r of inp.casters) {
      if (!r || !r.visible) continue;
      r.updateMatrixWorld(true);
      r.traverseVisible(this.collect);
    }
    // The camera: the frustum's frame in the anchor's axes, into the scene's.
    const cam = this.camera;
    cam.left = -f.half; cam.right = f.half; cam.top = f.half; cam.bottom = -f.half;
    cam.near = f.near; cam.far = f.far;
    cam.updateProjectionMatrix();
    this.m.makeBasis(this.bx.set(...f.right), this.by.set(...f.up), this.bz.set(-f.dir[0], -f.dir[1], -f.dir[2]));
    this.m.setPosition(f.origin[0], f.origin[1], f.origin[2]);
    cam.matrixWorld.multiplyMatrices(a.matrixWorld, this.m);
    cam.matrixWorld.decompose(cam.position, cam.quaternion, cam.scale);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.matrixAutoUpdate = false;
    cam.matrixWorldAutoUpdate = false;
    // Stand-ins: plain meshes over the square from a pool; instanced ones their own copy of the instances over it.
    let np = 0, ni = 0;
    for (const p of this.instanced.values()) p.visible = false;
    const c: [number, number, number] = [0, 0, 0];
    for (const src of this.found) {
      const geo = src.geometry;
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      const bs = geo.boundingSphere!;
      // Source to the anchor's axes.
      this.mt.multiplyMatrices(this.mi, src.matrixWorld);
      const inst = src as THREE.InstancedMesh;
      if (inst.isInstancedMesh) {
        let ip = this.instanced.get(inst);
        if (!ip || ip.instanceMatrix.count < inst.count) {
          if (ip) {
            this.scene.remove(ip);
            ip.dispose();
          }
          // The rocks' stand-ins draw their atlas shapes (the row rides in the matrices copied below: render/rockfield.ts).
          ip = new THREE.InstancedMesh(geo, inst.userData.rockShapes ? this.rockDepth() : this.depthMaterial, Math.max(16, inst.instanceMatrix.count));
          ip.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          ip.frustumCulled = false;
          ip.matrixAutoUpdate = false;
          ip.matrixWorldAutoUpdate = false;
          this.instanced.set(inst, ip);
          this.scene.add(ip);
        }
        const from = inst.instanceMatrix.array as Float32Array, to = ip.instanceMatrix.array as Float32Array;
        const e = this.mt.elements;
        let n = 0;
        for (let k = 0; k < inst.count; k++) {
          const o = 16 * k;
          // The instance's bounding sphere, in the anchor's axes.
          const sx = Math.hypot(from[o], from[o + 1], from[o + 2]), sy = Math.hypot(from[o + 4], from[o + 5], from[o + 6]), sz = Math.hypot(from[o + 8], from[o + 9], from[o + 10]);
          const r = bs.radius * Math.max(sx, sy, sz) * this.mt.getMaxScaleOnAxis();
          if (r < minR) continue;
          const lx = from[o] * bs.center.x + from[o + 4] * bs.center.y + from[o + 8] * bs.center.z + from[o + 12];
          const ly = from[o + 1] * bs.center.x + from[o + 5] * bs.center.y + from[o + 9] * bs.center.z + from[o + 13];
          const lz = from[o + 2] * bs.center.x + from[o + 6] * bs.center.y + from[o + 10] * bs.center.z + from[o + 14];
          c[0] = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
          c[1] = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
          c[2] = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
          if (!overSquare(f, c, r)) continue;
          to.set(from.subarray(o, o + 16), 16 * n++);
        }
        if (!n) continue;
        ip.count = n;
        ip.instanceMatrix.clearUpdateRanges();
        ip.instanceMatrix.addUpdateRange(0, 16 * n);
        ip.instanceMatrix.needsUpdate = true;
        ip.matrixWorld.copy(src.matrixWorld);
        ip.visible = true;
        ni += n;
      } else {
        this.sph.copy(bs).applyMatrix4(this.mt);
        if (this.sph.radius < minR) continue;
        c[0] = this.sph.center.x; c[1] = this.sph.center.y; c[2] = this.sph.center.z;
        if (!overSquare(f, c, this.sph.radius)) continue;
        if (np === this.plain.length) {
          const m = new THREE.Mesh(undefined, this.depthMaterial);
          m.matrixAutoUpdate = false;
          m.matrixWorldAutoUpdate = false;
          m.frustumCulled = false;
          this.plain.push(m);
          this.scene.add(m);
        }
        const p = this.plain[np++];
        p.geometry = geo;
        p.visible = true;
        p.matrixWorld.copy(src.matrixWorld);
      }
    }
    for (let i = np; i < this.plain.length; i++) this.plain[i].visible = false;
    this.casters = np + ni;
    this.instances = ni;
    const u = this.u;
    u.invHalf.value = 1 / f.half;
    u.bias.value = CASTER_BIAS * f.texel + 0.02;
    u.offsetN.value = CASTER_OFFSET * f.texel;
    const prevTarget = renderer.getRenderTarget(), prevAlpha = renderer.getClearAlpha(), prevAuto = renderer.autoClear;
    renderer.getClearColor(this.clear);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, cam);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(this.clear, prevAlpha);
    renderer.autoClear = prevAuto;
    this.redraws++;
    this.ms += 0.2 * (performance.now() - t0 - this.ms);
  }

  info() {
    const f = this.frustum, spec = CASTER_MAP[this.quality];
    return {
      enabled: this.enabled, active: this.active, quality: this.quality, size: spec?.size ?? 0, halfM: spec?.half ?? 0,
      texelCm: f ? +(f.texel * 100).toFixed(1) : null, reach: f ? Math.round((f.far - f.half) / 2) : null,
      casters: this.casters, rocks: this.instances, redraws: this.redraws, frames: this.frameNo, drawMs: +this.ms.toFixed(3),
    };
  }
}
