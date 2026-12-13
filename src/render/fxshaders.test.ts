// Builds every node material made by fx.ts, plume.ts and ships/rcs.ts (and, for GLSL, the hull
// kit's radiator surface, whose tubes glow with radiatorHeat) into WGSL (WebGPU) and
// GLSL (the WebGL2 fallback) without a GPU, so a mistake in a shader graph fails here rather
// than as a black screen. (It cannot run the shaders; it does catch graph and type errors.)
import { expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {} };
(globalThis as any).location = { search: '' };
import * as THREE from 'three/webgpu';
import { attachExhaust } from './plume';
import { buildRcs } from './ships/rcs';
import { createFx } from './fx';
import { surface } from './hullkit';

function check(webgl: boolean) {
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl } as any);
  renderer._bindings = undefined;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const sun = new THREE.PointLight();
  scene.add(sun);
  const model = new THREE.Group();
  const cone = new THREE.Mesh(new THREE.ConeGeometry(3, 40, 8, 1, true), new THREE.MeshBasicMaterial());
  cone.name = 'plume';
  cone.rotation.z = Math.PI / 2;
  cone.position.x = -40;
  model.add(cone);
  scene.add(model);
  const ex = attachExhaust(model, 'packet');
  const rcs = buildRcs();
  scene.add(rcs.group);
  const radiator = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.1), surface({ name: 'radiator', color: 0x2c2e31, detail: 'radiator', roughness: 0.65, metalness: 0.35, emissive: [0xff5a28, 0.25] }));
  radiator.name = 'radiator';
  // GLSL only: sampling a texture in WGSL asks the (uninitialised) backend for its features.
  if (webgl) scene.add(radiator);
  const fx = createFx(renderer, scene, camera, sun);
  const star = new THREE.Group().add(new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial()));
  scene.add(star);
  fx.dressStar(star, 7e8);
  const earth = new THREE.Group();
  scene.add(earth);
  fx.dressAtmosphere(earth, { colour: [0.2, 0.45, 1], h: 0.022, k: 1.2 }, 6.4e6);
  const lampHost = new THREE.Group();
  scene.add(lampHost);
  const lamp = new THREE.SpotLight();
  lampHost.add(lamp, lamp.target);
  fx.addBeam(lamp, 40);
  fx.addGlow(lampHost, 0xff3020, { blink: 1.6 });
  void ex;
  const objs: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh || (o as THREE.Sprite).isSprite) {
      const m = (o as THREE.Mesh).material as THREE.Material;
      if ((m as any).isNodeMaterial) objs.push(o);
    }
  });
  const errors: string[] = [];
  let built = 0;
  for (const o of objs) {
    const name = `${webgl ? 'glsl' : 'wgsl'}-${o.name || o.type}`;
    try {
      const b: any = renderer.backend.createNodeBuilder(o, renderer);
      b.scene = scene;
      b.camera = camera;
      b.material = (o as THREE.Mesh).material;
      b.build();
      expect(b.vertexShader?.length, name).toBeGreaterThan(100);
      expect(b.fragmentShader?.length, name).toBeGreaterThan(100);
      built++;
    } catch (e) {
      errors.push(`${name}: ${(e as Error).stack}`);
    }
  }
  if (errors.length) throw new Error(errors.join('\n\n'));
  expect(built).toBeGreaterThanOrEqual(8);
}

it('builds the effect shaders for WebGPU', () => check(false));
it('builds the effect shaders for the WebGL2 fallback', () => check(true));
