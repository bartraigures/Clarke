// Builds the near field's node materials (sprites, ice meshes, haze) into WGSL (WebGPU) and GLSL
// (the WebGL2 fallback) without a GPU, as rings.test.ts does for R1: a mistake in the shader graph
// fails here rather than as a black screen. Also checks the ice shapes and the field's textures.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { ringsFromFile, type RingFile } from '../sim/rings';
import { SOL } from '../sim/sol';
import { CLASSES, RingField } from '../sim/ringfield';
import { RingNear, fieldTextures, iceGeometry } from './ringfield';

const R = ringsFromFile(JSON.parse(readFileSync('public/data/rings_saturn.json', 'utf8')) as RingFile);
const saturn = SOL.find((b) => b.id === 'saturn')!;

function check(webgl: boolean) {
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl } as any);
  renderer._bindings = undefined;
  renderer.hasFeature = () => false;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const sun = new THREE.PointLight();
  scene.add(sun);
  const near = new RingNear(saturn, R, sun, 'low');
  scene.add(near.group);
  const built: Record<string, number> = {};
  for (const o of near.group.children as THREE.Mesh[]) {
    const key = o.name.startsWith('ring-ice') ? 'ice' : o.name;
    if (built[key]) continue;
    const b: any = renderer.backend.createNodeBuilder(o, renderer);
    b.scene = scene;
    b.camera = camera;
    b.material = o.material;
    b.build();
    expect(b.fragmentShader?.length, o.name).toBeGreaterThan(100);
    expect(b.vertexShader?.length, o.name).toBeGreaterThan(100);
    built[key] = b.vertexShader.length + b.fragmentShader.length;
  }
  expect(Object.keys(built).sort()).toEqual(['ice', 'ring-haze', 'ring-sprites']);
  return built;
}

it('builds the near-field shaders for WebGPU', () => { check(false); });
it('builds the near-field shaders for the WebGL2 fallback', () => { check(true); });

it('makes closed, indexed ice shapes of about unit radius at three levels of detail', () => {
  for (const detail of [0, 1, 2]) {
    const g = iceGeometry(3, detail);
    expect(g.index).not.toBeNull();
    const p = g.getAttribute('position');
    let mean = 0;
    for (let i = 0; i < p.count; i++) mean += Math.hypot(p.getX(i), p.getY(i), p.getZ(i));
    expect(mean / p.count).toBeCloseTo(1, 5);
    expect(p.count).toBe(10 * (detail + 1) ** 2 + 2); // the icosphere's corners, welded
  }
});

it('packs the profile and the size laws into float textures the shaders read texel by texel', () => {
  const F = new RingField(R, saturn.mu);
  const { prof, law } = fieldTextures(F);
  expect(prof.image.width).toBe(R.tau.length);
  expect(prof.image.width).toBeLessThanOrEqual(8192);
  const i = Math.round((130000e3 - R.inner) / R.step);
  expect((prof.image.data as Float32Array)[4 * i]).toBe(R.tau[i]);
  expect(law.image.width).toBe(F.laws.length);
  const j = F.lawIndex[i];
  for (let k = 0; k < CLASSES; k++) expect((law.image.data as Float32Array)[4 * (Math.floor(k / 4) * F.laws.length + j) + (k % 4)]).toBeCloseTo(F.perTau[j][k], 3);
});

it('a broken eye (NaN) hides the near field instead of throwing every frame', () => {
  const sun = new THREE.PointLight();
  const near = new RingNear(saturn, R, sun, 'low');
  const camera = new THREE.PerspectiveCamera();
  for (let i = 0; i < 3; i++) {
    expect(near.update({ x: NaN, y: NaN, z: NaN }, 1000, camera, 800)).toBe(false);
    expect(near.update({ x: 125000e3, y: 0, z: 0 }, NaN, camera, 800)).toBe(false);
  }
  expect(near.group.visible).toBe(false);
  expect(near.field.lawAt(NaN).law).toBeDefined();
});
