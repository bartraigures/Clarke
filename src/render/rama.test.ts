// Rama's model: its shader graphs build for WebGPU and WebGL2 without a GPU (as fxshaders.test.ts
// does for the effects), the model fits the collision shape, and it turns with its spin.
import { expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, removeEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { buildRama, buildRamaInterior, spinRama } from './rama';
import { fromBody, makeRama, ramaBodyClearance, RAMA_PERIOD } from '../sim/rama';

function build(webgl: boolean) {
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl } as any);
  renderer._bindings = undefined;
  renderer.hasFeature = () => false; // no GPU here: textures are built as plain filterable ones
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  scene.add(new THREE.PointLight());
  const model = buildRama();
  buildRamaInterior(model);
  scene.add(model);
  const errors: string[] = [];
  let built = 0;
  model.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (!(o as THREE.Mesh).isMesh || !m) return;
    try {
      const b: any = renderer.backend.createNodeBuilder(o, renderer);
      b.scene = scene;
      b.camera = camera;
      b.material = m;
      b.build();
      expect(b.fragmentShader?.length).toBeGreaterThan(100);
      built++;
    } catch (e) {
      errors.push(`${o.name || o.type}: ${(e as Error).stack}`);
    }
  });
  if (errors.length) throw new Error(errors.join('\n\n'));
  return built;
}

it('builds its shaders for WebGPU', () => expect(build(false)).toBeGreaterThan(20));
it('builds its shaders for the WebGL2 fallback', () => expect(build(true)).toBeGreaterThan(20));

it('stays within the collision shape, which in turn stays within a few metres of it', () => {
  const model = buildRama();
  let outside = 0, n = 0;
  const p = new THREE.Vector3();
  model.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g || o.name === 'passage') return;
    const pos = g.attributes.position;
    for (let k = 0; k < pos.count; k += 7) {
      p.fromBufferAttribute(pos, k);
      const d = ramaBodyClearance(p.x, p.y, p.z);
      n++;
      if (d > 20) outside++; // the rims and the dome collars stand a little proud
    }
  });
  expect(n).toBeGreaterThan(1000);
  expect(outside / n).toBeLessThan(0.01);
});

it('turns the model with the sim: a point on it goes where fromBody says', () => {
  const def = makeRama(8.5e8);
  const model = buildRama();
  for (const t of [8.5e8, 8.5e8 + 37.5, 8.5e8 + 1e6 * RAMA_PERIOD + 120]) {
    spinRama(model, def, t);
    model.updateMatrixWorld(true);
    const v = new THREE.Vector3(10100, 0, 3000).applyMatrix4(model.matrixWorld);
    const w = fromBody(def, 10100, 0, 3000, t);
    expect(Math.hypot(v.x - w.x, v.y - w.y, v.z - w.z)).toBeLessThan(0.5);
  }
});
