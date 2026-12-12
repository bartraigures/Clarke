// Builds the ring disc's and the ringed globe's node materials into WGSL (WebGPU) and GLSL (the
// WebGL2 fallback) without a GPU, as fxshaders.test.ts does for the effects: a mistake in the
// shader graph fails here rather than as a black screen. Also checks the profile texture.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { ringsFromFile, type RingFile } from '../sim/rings';
import { SOL } from '../sim/sol';
import { buildRingDisc, ringedGlobeMaterial, ringTexture } from './rings';

const R = ringsFromFile(JSON.parse(readFileSync('public/data/rings_saturn.json', 'utf8')) as RingFile);
const saturn = SOL.find((b) => b.id === 'saturn')!;

function check(webgl: boolean) {
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl } as any);
  renderer._bindings = undefined;
  renderer.hasFeature = () => false; // headless: no backend to ask (float32 filtering is not needed: the texture is half floats)
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const sun = new THREE.PointLight();
  scene.add(sun);
  const group = new THREE.Group();
  const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), ringedGlobeMaterial(saturn, R, sun));
  globe.name = 'globe';
  group.add(globe, buildRingDisc(saturn, R, sun));
  scene.add(group);
  const lengths: Record<string, number> = {};
  for (const o of group.children as THREE.Mesh[]) {
    const b: any = renderer.backend.createNodeBuilder(o, renderer);
    b.scene = scene;
    b.camera = camera;
    b.material = o.material;
    b.build();
    expect(b.fragmentShader?.length, o.name).toBeGreaterThan(100);
    lengths[o.name] = b.fragmentShader.length;
  }
  return lengths;
}

it('builds the ring shaders for WebGPU', () => { check(false); });
it('builds the ring shaders for the WebGL2 fallback', () => { check(true); });

it('packs the profile into a half-float texture of one row of samples and one of colours', () => {
  const tex = ringTexture(R);
  expect(tex.image.width).toBe(R.tau.length);
  expect(tex.image.width).toBeLessThanOrEqual(8192);
  expect(tex.image.height).toBe(2);
  const i = Math.round((105000e3 - R.inner) / R.step);
  expect(THREE.DataUtils.fromHalfFloat((tex.image.data as Uint16Array)[4 * i])).toBeCloseTo(R.tau[i], 2);
});
