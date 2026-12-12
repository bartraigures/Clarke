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
    const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl, logarithmicDepthBuffer: true } as any);
    renderer._bindings = undefined;
    renderer.hasFeature = () => false;
    const shadows = new ShipShadows();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1.5, 0.5, 1e14);
    const sun = new THREE.PointLight(0xffffff, 3.2, 0, 0);
    const amb = new THREE.AmbientLight(0xffffff, 0.02);
    scene.add(sun, amb);
    const pg = new THREE.PlaneGeometry(100, 100);
    pg.setAttribute('ground', new THREE.BufferAttribute(new Float32Array(4 * pg.attributes.position.count), 4));
    pg.setAttribute('detail', new THREE.BufferAttribute(new Float32Array(2 * pg.attributes.position.count), 2));
    const tag = webgl ? 'glsl' : 'wgsl';
    const out: Record<string, string> = {};
    // The terrain patch's materials (render/grounddetail.ts), plain (as before shadows), and with the node off and on.
    for (const q of ['medium', 'off'] as const) {
      const plainMat = groundMaterial('medium');
      const withNode = groundMaterial('medium', shadows.node);
      if (q === 'off') {
        plainMat.detail(false);
        withNode.detail(false);
      }
      const mesh = (m: THREE.Material) => new THREE.Mesh(pg, m);
      out[`plain-${q}`] = build(renderer, scene, camera, mesh(plainMat.material), [sun, amb]);
      out[`off-${q}`] = build(renderer, scene, camera, mesh(withNode.material), [sun, amb]);
      withNode.shadowed(true);
      out[`on-${q}`] = build(renderer, scene, camera, mesh(withNode.material), [sun, amb]);
      withNode.shadowed(false);
      out[`off2-${q}`] = build(renderer, scene, camera, mesh(withNode.material), [sun, amb]);
    }
    // The rocks: their own material, and the shadowed one.
    const rocks = new RockLayer(shadows.node);
    const rock = rocks.group.children.find((c) => (c as THREE.InstancedMesh).isInstancedMesh && c.name.startsWith('rocks-')) as THREE.InstancedMesh;
    const rockPlain = build(renderer, scene, camera, rock, [sun, amb]);
    rocks.shadowed(true);
    const rockOn = build(renderer, scene, camera, rock, [sun, amb]);
    rocks.shadowed(false);
    expect(build(renderer, scene, camera, rock, [sun, amb]), `${tag} rocks off`).toBe(rockPlain);
    expect(rockPlain).not.toMatch(/52\.98/);
    expect(rockOn).toMatch(/52\.98/); // the PCF disc's per-pixel turn
    // The caster pass and the debug view.
    const proxy = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), (shadows as any).depthMaterial);
    shadows.debug(true);
    const quad = (shadows as any).debugScene.children[0] as THREE.Mesh;
    expect(build(renderer, scene, shadows.camera, proxy, []).length).toBeGreaterThan(100);
    expect(build(renderer, scene, camera, quad, []).length).toBeGreaterThan(100);
    for (const q of ['medium', 'off']) {
      // Off: the very shader the ground had before shadows (bit for bit), and back again after.
      expect(out[`off-${q}`], `${tag} ${q} off`).toBe(out[`plain-${q}`]);
      expect(out[`off2-${q}`], `${tag} ${q} off again`).toBe(out[`plain-${q}`]);
      expect(out[`plain-${q}`]).not.toMatch(/52\.98/);
      expect(out[`on-${q}`], `${tag} ${q} on`).toMatch(/52\.98/);
    }
  }
  it('builds for WebGPU (WGSL)', () => check(false));
  it('builds for the WebGL2 fallback (GLSL)', () => check(true));
});
