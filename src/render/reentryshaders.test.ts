// Builds the re-entry glow's node materials (render/reentry.ts: the patched hull, the shock-layer
// shells, the wake, the glint) into WGSL and GLSL without a GPU, as fxshaders.test.ts does, so a
// graph or type error fails here rather than as a black screen.
import { expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { createReentry } from './reentry';
import { buildAirLander } from './ships/airlander';

function check(webgl: boolean) {
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl } as any);
  renderer._bindings = undefined;
  renderer.hasFeature = () => false; // headless: no backend to ask
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 1e6);
  camera.position.set(0, -80, 10);
  scene.add(new THREE.PointLight());
  const host = new THREE.Group();
  host.add(buildAirLander());
  scene.add(host);
  const r = createReentry(host);
  r.patchModel(host);
  r.setModel(host);
  const f = { tail: 0, nose: 0, belly: 0, side: 0 };
  r.update({
    u: [-1, 0, 0], heat: { ...f, tail: 6e5 }, skinT: { ...f, tail: 1700 }, char: { ...f, tail: 0.5 },
    airId: 'earth', gas: 'air', gamma: 1.4, molar: 0.029, T: 250, V: 7000, mach: 23, rn: 19,
  }, camera);
  expect(r.last.sheath).toBeGreaterThan(1);
  expect(r.last.wake).toBeGreaterThan(100);
  const objs: THREE.Object3D[] = [];
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material;
    if (((o as THREE.Mesh).isMesh || (o as THREE.Sprite).isSprite) && (m?.userData?.heatPatched || /^reentry/.test(o.name))) objs.push(o);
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
      expect(b.fragmentShader?.length, name).toBeGreaterThan(100);
      built++;
    } catch (e) {
      errors.push(`${name}: ${(e as Error).stack}`);
    }
  }
  if (errors.length) throw new Error(errors.join('\n\n'));
  expect(built).toBeGreaterThanOrEqual(8);
}

it('builds the re-entry shaders for WebGPU', () => check(false));
it('builds the re-entry shaders for the WebGL2 fallback', () => check(true));
