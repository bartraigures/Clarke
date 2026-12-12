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
  /** An object placed in the scene this frame near the map (the terrain patch's mesh): the receivers measure from it. */
  anchor: THREE.Object3D;
  /** Roots whose visible opaque meshes cast (rocks, bases, Tranquility Base's hardware). */
  casters: readonly (THREE.Object3D | null | undefined)[];
  /** The map's ground point, camera-relative. */
  centre: [number, number, number];
  sun: [number, number, number];
  up: [number, number, number];
  fill: number;
}

export class CasterShadows {
  readonly target: THREE.RenderTarget;
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly node: THREE.Node;
  enabled = true;
  active = false;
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
  private readonly m = new THREE.Matrix4();
  private readonly bx = new THREE.Vector3();
  private readonly by = new THREE.Vector3();
  private readonly bz = new THREE.Vector3();
  private readonly clear = new THREE.Color();
  private ms = 0;
  private casters = 0;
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

  setQuality(q: CasterQuality): void {
    this.quality = q;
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

  off(): void {
    this.active = false;
    this.u.on.value = 0;
  }

  prime(renderer: THREE.WebGPURenderer): void {
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(prev);
  }

  update(renderer: THREE.WebGPURenderer, inp: CasterInput): void {
    const spec = CASTER_MAP[this.quality];
    if (!this.enabled || !spec) return this.off();
    const t0 = performance.now();
    this.anchorObj = inp.anchor;
    this.found.length = 0;
    for (const r of inp.casters) {
      if (!r || !r.visible) continue;
      r.updateMatrixWorld(true);
      r.traverseVisible(this.collect);
    }
    const f = fitCasterFrustum(inp.centre, spec.half, inp.sun, inp.up, spec.size);
    this.frustum = f;
    const cam = this.camera;
    cam.left = -f.half; cam.right = f.half; cam.top = f.half; cam.bottom = -f.half;
    cam.near = f.near; cam.far = f.far;
    cam.updateProjectionMatrix();
    cam.position.set(f.origin[0], f.origin[1], f.origin[2]);
    this.m.makeBasis(this.bx.set(...f.right), this.by.set(...f.up), this.bz.set(-f.dir[0], -f.dir[1], -f.dir[2]));
    cam.quaternion.setFromRotationMatrix(this.m);
    cam.updateMatrixWorld(true);
    // Stand-ins: plain meshes from a pool; each instanced mesh its own, sharing its instance buffer.
    let np = 0;
    for (const p of this.instanced.values()) p.visible = false;
    for (const src of this.found) {
      const inst = src as THREE.InstancedMesh;
      let p: THREE.Mesh;
      if (inst.isInstancedMesh) {
        let ip = this.instanced.get(inst);
        if (!ip) {
          ip = new THREE.InstancedMesh(inst.geometry, this.depthMaterial, 1);
          ip.instanceMatrix = inst.instanceMatrix;
          ip.frustumCulled = false;
          ip.matrixAutoUpdate = false;
          ip.matrixWorldAutoUpdate = false;
          this.instanced.set(inst, ip);
          this.scene.add(ip);
        }
        ip.count = inst.count;
        p = ip;
      } else {
        if (np === this.plain.length) {
          const m = new THREE.Mesh(undefined, this.depthMaterial);
          m.matrixAutoUpdate = false;
          m.matrixWorldAutoUpdate = false;
          m.frustumCulled = false;
          this.plain.push(m);
          this.scene.add(m);
        }
        p = this.plain[np++];
        p.geometry = src.geometry;
      }
      p.visible = true;
      p.matrixWorld.copy(src.matrixWorld);
    }
    for (let i = np; i < this.plain.length; i++) this.plain[i].visible = false;
    this.casters = this.found.length;
    const a = inp.anchor.position, u = this.u;
    u.offset.value.set(f.origin[0] - a.x, f.origin[1] - a.y, f.origin[2] - a.z);
    u.right.value.set(...f.right);
    u.up.value.set(...f.up);
    u.dir.value.set(...f.dir);
    u.invHalf.value = 1 / f.half;
    u.bias.value = CASTER_BIAS * f.texel + 0.02;
    u.offsetN.value = CASTER_OFFSET * f.texel;
    u.fill.value = inp.fill;
    const prevTarget = renderer.getRenderTarget(), prevAlpha = renderer.getClearAlpha(), prevAuto = renderer.autoClear;
    renderer.getClearColor(this.clear);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, cam);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(this.clear, prevAlpha);
    renderer.autoClear = prevAuto;
    u.on.value = 1;
    this.active = true;
    this.ms += 0.1 * (performance.now() - t0 - this.ms);
  }

  info() {
    const f = this.frustum, spec = CASTER_MAP[this.quality];
    return {
      enabled: this.enabled, active: this.active, quality: this.quality, size: spec?.size ?? 0, halfM: spec?.half ?? 0,
      texelCm: f ? +(f.texel * 100).toFixed(1) : null, reach: f ? Math.round((f.far - f.half) / 2) : null, casters: this.casters, cpuMs: +this.ms.toFixed(3),
    };
  }
}
