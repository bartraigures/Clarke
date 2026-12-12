// The ship's shadow map (render/shadows.ts): the frustum's fit at low and high
// suns, the switch, the fill, and the shaders built for WGSL and GLSL without a GPU.
import { describe, expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import {
  AIRLESS_FILL, MAX_SPREAD, SHADOW_OFF_ALT, SHADOW_ON_ALT, ShipShadows, airFill, fitShadowFrustum, inFrustum, penumbraStrength, shadowSwitch, sunAngle, toLight, type V3,
} from './shadows';
import { SOL } from '../sim/sol';
import { groundMaterial } from './grounddetail';
import { buildPacket } from './ships/packet';
import { attachExhaust } from './plume';
import { RockLayer } from './rockfield';
import { TerrainShadows } from './terrainshadow';
import { CasterShadows } from './castershadows';

const D = Math.PI / 180;
/** Sun at elevation e (deg), azimuth az (deg from east), with z up. */
const sunAt = (e: number, az = 30): V3 => [Math.cos(e * D) * Math.cos(az * D), Math.cos(e * D) * Math.sin(az * D), Math.sin(e * D)];

describe('frustum fit', () => {
  // A Packet standing on her legs: a 112 m hull, bounding sphere ~60 m, centre 56 m over the ground.
  const R = 60, h = 56;
  const centre: V3 = [12.5, -40, 3 + h]; // camera-relative, the ground at z = 3
  for (const e of [5, 15, 60]) {
    it(`holds her sphere and her shadow's ground footprint at a ${e} deg sun`, () => {
      const sun = sunAt(e);
      const f = fitShadowFrustum(centre, R, sun, [0, 0, 1], h, 2048);
      // The sphere: points all round it.
      for (let i = 0; i < 200; i++) {
        const u = 2 * ((i * 0.618034) % 1) - 1, a = i * 2.399963, s = Math.sqrt(1 - u * u);
        const p: V3 = [centre[0] + R * s * Math.cos(a), centre[1] + R * s * Math.sin(a), centre[2] + R * u];
        expect(inFrustum(f, p), `sphere point ${i}`).toBe(true);
      }
      // The footprint: the sphere's silhouette carried down the light to the ground plane z = 3.
      let longest = 0;
      for (let i = 0; i < 360; i += 5) {
        for (const k of [0.3, 0.7, 1]) {
          const q: V3 = [
            centre[0] + R * k * (Math.cos(i * D) * f.right[0] + Math.sin(i * D) * f.up[0]),
            centre[1] + R * k * (Math.cos(i * D) * f.right[1] + Math.sin(i * D) * f.up[1]),
            centre[2] + R * k * (Math.cos(i * D) * f.right[2] + Math.sin(i * D) * f.up[2]),
          ];
          const t = (q[2] - 3) / sun[2]; // down the light to the ground
          const g: V3 = [q[0] - t * sun[0], q[1] - t * sun[1], 3];
          expect(inFrustum(f, g), `footprint ${i} ${k}`).toBe(true);
          longest = Math.max(longest, Math.hypot(g[0] - centre[0], g[1] - centre[1]));
        }
      }
      // A low sun throws a long shadow: at 5 deg over a kilometre.
      if (e === 5) expect(longest).toBeGreaterThan(1000);
      // Square and texel: the sphere with a small margin; a few cm at 2048.
      expect(f.half).toBeGreaterThanOrEqual(R);
      expect(f.half).toBeLessThan(R * 1.1);
      expect(f.texel).toBeLessThan(0.07);
      // The light-space up is the ground's up seen along the light: the ground point under her centre lies below it on the map.
      const under = toLight(f, [centre[0], centre[1], 3]);
      expect(under[1]).toBeLessThan(0);
      // The basis is orthonormal and right-handed (right x up = towards the Sun).
      const [r, u, d] = [f.right, f.up, f.dir];
      const cr = [r[1] * u[2] - r[2] * u[1], r[2] * u[0] - r[0] * u[2], r[0] * u[1] - r[1] * u[0]];
      cr.forEach((v, i) => expect(v).toBeCloseTo(-d[i], 9));
    });
  }

  it('copes with the Sun straight overhead', () => {
    const f = fitShadowFrustum([0, 0, 50], 20, [0, 0, 1], [0, 0, 1], 50, 1024);
    expect(Math.hypot(...f.up)).toBeCloseTo(1, 9);
    expect(inFrustum(f, [0, 0, 0])).toBe(true);
    expect(f.texel).toBeCloseTo((2 * 20 * 1.04) / 1024, 6);
  });
});

describe('switch', () => {
  const base = { sunSin: 0.3, eyeDist: 100, ground: true };
  it('is on low over the ground and off far from it, with hysteresis', () => {
    expect(shadowSwitch(false, { ...base, altitude: 0 })).toBe(true);
    expect(shadowSwitch(false, { ...base, altitude: SHADOW_ON_ALT - 1 })).toBe(true);
    expect(shadowSwitch(false, { ...base, altitude: SHADOW_ON_ALT + 100 })).toBe(false);
    expect(shadowSwitch(true, { ...base, altitude: SHADOW_ON_ALT + 100 })).toBe(true);
    expect(shadowSwitch(true, { ...base, altitude: SHADOW_OFF_ALT + 1 })).toBe(false);
    expect(shadowSwitch(true, { ...base, altitude: 50e3 })).toBe(false);
    expect(shadowSwitch(true, { ...base, altitude: 400e3 })).toBe(false);
  });
  it('is off at night, with no ground drawn, or with the eye far away', () => {
    expect(shadowSwitch(true, { ...base, altitude: 10, sunSin: -0.05 })).toBe(false);
    expect(shadowSwitch(true, { ...base, altitude: 10, ground: false })).toBe(false);
    expect(shadowSwitch(true, { ...base, altitude: 10, eyeDist: 1e6 })).toBe(false);
    expect(shadowSwitch(true, { ...base, altitude: NaN })).toBe(false);
  });
});

describe('light in the shadow', () => {
  const body = (id: string) => SOL.find((b) => b.id === id)!;
  it('is near black without air and filled by the sky with it', () => {
    expect(airFill(body('moon'))).toBe(AIRLESS_FILL);
    expect(airFill(body('mercury'))).toBe(AIRLESS_FILL);
    const mars = airFill(body('mars')), titan = airFill(body('titan'));
    expect(mars).toBeGreaterThan(0.3);
    expect(mars).toBeLessThan(0.5);
    expect(titan).toBeGreaterThan(mars);
    expect(titan).toBeLessThan(0.95);
  });
  it('fades a shadow cast from high up, where the Sun\'s penumbra is wider than the filter', () => {
    const ang = sunAngle(696e6, 1.496e11); // ~0.0093 rad
    expect(ang).toBeCloseTo(0.0093, 4);
    expect(penumbraStrength(50, ang, 0.06)).toBe(1);
    const far = penumbraStrength(3000, ang, 0.06);
    expect(far).toBeLessThan(0.2);
    expect(far).toBeCloseTo((MAX_SPREAD * 0.06) / (0.5 * 3000 * ang), 6);
  });
});

const stubRenderer = (calls: string[] = []) => ({
  getRenderTarget: () => null, getClearAlpha: () => 1, getClearColor: (c: THREE.Color) => c.set(0), setClearColor: () => {}, autoClear: true,
  setRenderTarget: () => {}, render: (sc: THREE.Scene) => calls.push(`render ${sc.children.filter((c) => c.visible).length}`),
} as unknown as THREE.WebGPURenderer);

/** A Packet standing on her tail with her feet on the ground z = 0, and the pass drawn for a sun `e` deg up. */
function landedPacket(e: number, calls: string[] = []) {
  const shadows = new ShipShadows('low');
  const ship = buildPacket();
  attachExhaust(ship, 'packet'); // a transparent plume: never a caster
  ship.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2); // her +x up
  ship.updateMatrixWorld(true);
  const box = new THREE.Box3();
  ship.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m.material as THREE.Material).transparent) box.expandByObject(m);
  });
  ship.position.set(30, -20, -box.min.z); // feet on z = 0
  const sun = sunAt(e);
  shadows.update(stubRenderer(calls), { anchor: ship, casters: [ship], sun: [...sun], up: [0, 0, 1], ground: [30, -20, 0], sunAngle: 0.0093, fill: AIRLESS_FILL });
  return { shadows, ship, sun, height: box.max.z - box.min.z };
}

describe('the pass', () => {
  it('gathers her opaque meshes (not the plume), fits round her and switches off', () => {
    const calls: string[] = [];
    const { shadows } = landedPacket(10, calls);
    const info = shadows.info();
    expect(info.active).toBe(true);
    expect(info.size).toBe(1024);
    expect(info.casters).toBeGreaterThan(5);
    expect(calls).toEqual([`render ${info.casters}`]);
    // A 112 m hull: a sphere of 56-75 m, so texels of 11-15 cm at 1024.
    expect(info.radius).toBeGreaterThan(56);
    expect(info.radius).toBeLessThan(75);
    expect(info.frustum!.texelCm).toBeLessThan(16);
    shadows.off();
    expect(shadows.info().active).toBe(false);
  });
});

describe('the shadow factor (the receiving node, on the CPU from the same uniforms)', () => {
  // A map wholly covered by her at mid depth: whatever is behind her along the light is in shadow.
  const full = (shadows: ShipShadows) => () => shadows.frustum.half + 1;
  for (const e of [5, 15, 60]) {
    it(`is 1 off the frustum and when off, dark only behind her, at a ${e} deg sun`, () => {
      const { shadows, sun, height } = landedPacket(e);
      const map = full(shadows);
      // Ground far off to either side, and towards the Sun: lit.
      expect(shadows.litAt([30 + 500, -20 + 500 * -1, 0], map)).toBe(1);
      expect(shadows.litAt([30 - 400, -20 + 400, 0], map)).toBe(1);
      expect(shadows.litAt([30 + sun[0] * 300, -20 + sun[1] * 300, 0], map)).toBe(1);
      // The ground down-light from her middle: in her shadow, near black (fill 0.04).
      const t = (height / 2) / sun[2];
      const behind: V3 = [30 - sun[0] * t, -20 - sun[1] * t, 0];
      expect(shadows.litAt(behind, map)).toBeLessThan(0.2);
      // An empty map: nothing is shadowed anywhere.
      expect(shadows.litAt(behind, () => 0)).toBe(1);
      // Off: 1 everywhere.
      shadows.off();
      expect(shadows.litAt(behind, map)).toBe(1);
    });
  }
});

describe('the map\'s orientation (a CPU raster of her stand-ins, as the GPU draws them)', () => {
  /**
   * Her stand-ins drawn as the GPU would: through the shadow camera's own
   * matrices, NDC y = +1 on row 0 (WebGPU's framebuffer; three.js makes WebGL
   * sample render targets the same way), the stored value her distance + 1.
   * Sampled as the receivers' textureLoad does: row floor(v N), no flip.
   */
  function rasterMap(shadows: ShipShadows, N: number) {
    const map = new Float32Array(N * N);
    const cam = shadows.camera;
    const pv = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const view = new THREE.Vector3();
    for (const p of (shadows as any).proxies as THREE.Mesh[]) {
      if (!p.visible) continue;
      const g = p.geometry, pos = g.getAttribute('position'), idx = g.index;
      const n = idx ? idx.count : pos.count;
      const P = (k: number, out: THREE.Vector3) => out.fromBufferAttribute(pos, idx ? idx.getX(k) : k).applyMatrix4(p.matrixWorld);
      for (let t = 0; t < n; t += 3) {
        const w = [P(t, a).clone(), P(t + 1, b).clone(), P(t + 2, c).clone()];
        const s = w.map((q) => {
          const d = view.copy(q).applyMatrix4(cam.matrixWorldInverse).z;
          const ndc = q.clone().applyMatrix4(pv);
          return { x: (ndc.x * 0.5 + 0.5) * N, y: (0.5 - ndc.y * 0.5) * N, v: -d + 1 };
        });
        const x0 = Math.max(0, Math.floor(Math.min(...s.map((q) => q.x)))), x1 = Math.min(N - 1, Math.ceil(Math.max(...s.map((q) => q.x))));
        const y0 = Math.max(0, Math.floor(Math.min(...s.map((q) => q.y)))), y1 = Math.min(N - 1, Math.ceil(Math.max(...s.map((q) => q.y))));
        const area = (s[1].x - s[0].x) * (s[2].y - s[0].y) - (s[2].x - s[0].x) * (s[1].y - s[0].y);
        if (Math.abs(area) < 1e-12) continue;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((s[1].x - px) * (s[2].y - py) - (s[2].x - px) * (s[1].y - py)) / area;
          const w1 = ((s[2].x - px) * (s[0].y - py) - (s[0].x - px) * (s[2].y - py)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const v = w0 * s[0].v + w1 * s[1].v + w2 * s[2].v, k = y * N + x;
          if (map[k] === 0 || v < map[k]) map[k] = v;
        }
      }
    }
    return (u: number, v: number) => {
      const x = Math.min(N - 1, Math.max(0, Math.floor(u * N))), y = Math.min(N - 1, Math.max(0, Math.floor(v * N)));
      return map[y * N + x];
    };
  }

  for (const e of [10, 30]) {
    it(`puts her shadow on the ground behind her and meeting her feet, not mirrored (sun ${e} deg)`, () => {
      const { shadows, sun, height } = landedPacket(e);
      const map = rasterMap(shadows, 256);
      const t = (z: number) => z / sun[2];
      const along = (z: number): V3 => [30 - sun[0] * t(z), -20 - sun[1] * t(z), 0]; // the ground point her axis at height z shades
      // Down-light of her hull, low and high: dark.
      expect(shadows.litAt(along(height * 0.2), map)).toBeLessThan(0.3);
      expect(shadows.litAt(along(height * 0.8), map)).toBeLessThan(0.3);
      // Just beyond the shadow of her nose: lit (a mirrored map would shade it with her legs' or miss her nose).
      expect(shadows.litAt(along(height * 1.08), map)).toBe(1);
      // At her feet, down-light: dark; a few metres sunward of her feet: lit.
      expect(shadows.litAt(along(1.5), map)).toBeLessThan(0.3);
      expect(shadows.litAt([30 + sun[0] * 15, -20 + sun[1] * 15, 0], map)).toBe(1);
    });
  }
});

describe('receivers', () => {
  it('take the shadow only while it is drawn', () => {
    const shadows = new ShipShadows('low');
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial());
    const rocks = new THREE.Group();
    rocks.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
    patch.add(rocks);
    shadows.receive([patch, rocks, null], true);
    expect(patch.receiveShadow && rocks.children[0].receiveShadow).toBe(true);
    shadows.receive([patch, rocks], false);
    expect(patch.receiveShadow || rocks.children[0].receiveShadow).toBe(false);
    // A new patch while it is drawn.
    const next = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial());
    shadows.receive([next], true);
    expect(next.receiveShadow).toBe(true);
  });
});

describe('shaders', () => {
  const build = (renderer: any, scene: THREE.Scene, camera: THREE.Camera, o: THREE.Mesh, lights: THREE.Light[]) => {
    const b: any = renderer.backend.createNodeBuilder(o, renderer);
    b.scene = scene;
    b.camera = camera;
    b.material = o.material;
    b.lightsNode = renderer.lighting.getNode(scene, camera);
    b.lightsNode.setLights(lights); // the render list's lights, as a frame would give them
    b.build();
    return b.fragmentShader as string;
  };
  function check(webgl: boolean) {
    const tag = webgl ? 'glsl' : 'wgsl';
    const shadows = new ShipShadows();
    const terrain = new TerrainShadows(), casters = new CasterShadows();
    // As main.ts has it, and as it was before shadows (no shadow map, no castShadow).
    const make = (withShadows: boolean) => {
      const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl, logarithmicDepthBuffer: true } as any);
      renderer._bindings = undefined;
      renderer.hasFeature = () => false;
      renderer.shadowMap.enabled = withShadows;
      const sun = new THREE.PointLight(0xffffff, 3.2, 0, 0);
      if (withShadows) {
        sun.castShadow = true;
        (sun.shadow as unknown as { shadowNode: THREE.Node }).shadowNode = (shadows.node as THREE.Node<'float'>).mul(terrain.node as THREE.Node<'float'>).mul(casters.node as THREE.Node<'float'>);
      }
      const amb = new THREE.AmbientLight(0xffffff, 0.02);
      const scene = new THREE.Scene();
      scene.add(sun, amb);
      return { renderer, scene, lights: [sun, amb] as THREE.Light[] };
    };
    const now = make(true), before = make(false);
    const camera = new THREE.PerspectiveCamera(50, 1.5, 0.5, 1e14);
    const pg = new THREE.PlaneGeometry(100, 100);
    pg.setAttribute('ground', new THREE.BufferAttribute(new Float32Array(4 * pg.attributes.position.count), 4));
    pg.setAttribute('detail', new THREE.BufferAttribute(new Float32Array(2 * pg.attributes.position.count), 2));
    const detailOff = groundMaterial('medium');
    detailOff.detail(false);
    const rocks = new RockLayer();
    const rock = rocks.group.children.find((c) => c.name.startsWith('rocks-')) as THREE.InstancedMesh;
    const meshes: Record<string, THREE.Mesh> = {
      patch: new THREE.Mesh(pg, groundMaterial('medium').material),
      'patch-plain': new THREE.Mesh(pg, detailOff.material),
      rock,
      base: new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.8 })),
    };
    for (const [name, m] of Object.entries(meshes)) {
      m.receiveShadow = false;
      const was = build(before.renderer, before.scene, camera, m, before.lights);
      const off = build(now.renderer, now.scene, camera, m, now.lights);
      // Off: bit for bit the shader it had before shadows.
      expect(off, `${tag} ${name} off`).toBe(was);
      expect(off).not.toMatch(/52\.98/);
      m.receiveShadow = true;
      const on = build(now.renderer, now.scene, camera, m, now.lights);
      expect(on, `${tag} ${name} on`).toMatch(/52\.98/); // the PCF disc's per-pixel turn
      // The terrain's grids (four RG fetches a grid, two grids) and the casters' map (four) are in it too.
      expect((on.match(/24\.0|24\.0f/g) ?? []).length, `${tag} ${name} terrain blend band`).toBeGreaterThan(0);
      expect(on.length - off.length, `${tag} ${name} grown`).toBeGreaterThan(3000);
      m.receiveShadow = false;
      expect(build(now.renderer, now.scene, camera, m, now.lights), `${tag} ${name} off again`).toBe(was);
    }
    // The caster pass and the debug view.
    const proxy = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), (shadows as any).depthMaterial);
    shadows.debug(true);
    const quad = (shadows as any).debugScene.children[0] as THREE.Mesh;
    expect(build(now.renderer, now.scene, shadows.camera, proxy, []).length).toBeGreaterThan(100);
    // The rocks' contact blobs (faded where the casters' map is).
    const blob = rocks.group.children.find((c) => c.name === 'rock-shadows') as THREE.Mesh;
    expect(build(now.renderer, now.scene, camera, blob, now.lights).length).toBeGreaterThan(100);
    const cproxy = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), (casters as any).depthMaterial, 4);
    expect(build(now.renderer, now.scene, casters.camera, cproxy, []).length).toBeGreaterThan(100);
    expect(build(now.renderer, now.scene, camera, quad, []).length).toBeGreaterThan(100);
  }
  it('builds for WebGPU (WGSL)', () => check(false));
  it('builds for the WebGL2 fallback (GLSL)', () => check(true));
});
