// Builds every node material of the underwater scene (render/underwater.ts:
// the lamp-lit surfaces with their beams, the water round the eye, the hall's
// water surface, marine snow) into WGSL and GLSL without a GPU, so a mistake in
// a shader graph fails here rather than as a black screen; and checks the
// scene's layout for a Sol well (patches round the eye, lamps chosen).
import { expect, it } from 'vitest';
declare const process: { env: Record<string, string | undefined> };
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { SOL } from '../sim/sol';
import { systemSites } from '../sim/worldground';
import { wellOf } from '../sim/well';
import { wellWater } from '../sim/hydro';
import { attitude } from '../sim/hydro';
import { createUnderwater } from './underwater';

const sites = systemSites({ defs: SOL });
function europa() {
  const s = sites.find((x) => x.body === 'europa' && x.kind === 'well')!;
  const d = SOL.find((x) => x.id === 'europa')!;
  const w = wellOf(s, d, d.ocean!, SOL);
  return { w, env: wellWater(w, d) };
}

function setUp(small: boolean) {
  const uw = createUnderwater(small);
  const { w, env } = europa();
  uw.setWell(w, env);
  uw.update({
    origin: new THREE.Vector3(0, 0, 50), q: new THREE.Quaternion(), eye: { x: -40, y: -14, z: -35 },
    forward: new THREE.Vector3(0.6, 0.8, 0.2).normalize(), up: new THREE.Vector3(0, 0, 1),
    smack: { p: { x: -39, y: 19, z: -32 }, q: attitude(90, 5) }, bell: 40, t: 1000, vel: { x: 1, y: 0, z: 0 }, subject: 30, pixel: 1e-3,
  });
  return uw;
}

function check(webgl: boolean) {
  const uw = setUp(false);
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl } as any);
  renderer._bindings = undefined;
  renderer.hasFeature = () => false; // headless: no backend to ask (the baked textures are plain filterable ones)
  const camera = new THREE.PerspectiveCamera();
  const seen = new Set<THREE.Material>();
  const objs: THREE.Object3D[] = [];
  for (const b of uw.beamScene.children) b.visible = true;
  [uw.scene, uw.beamScene].forEach((sc) => sc.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if ((o as THREE.Mesh).isMesh && m && (m as any).isNodeMaterial && !seen.has(m)) { seen.add(m); objs.push(o); }
  }));
  const errors: string[] = [];
  let built = 0;
  for (const o of objs) {
    const name = `${webgl ? 'glsl' : 'wgsl'}-${o.name || o.type}`;
    try {
      const b: any = renderer.backend.createNodeBuilder(o, renderer);
      b.scene = uw.scene;
      b.camera = camera;
      b.material = (o as THREE.Mesh).material;
      b.build();
      expect(b.fragmentShader?.length, name).toBeGreaterThan(100);
      built++; if (process.env.UW_DUMP) console.log(name, b.vertexShader.length, b.fragmentShader.length);
    } catch (e) {
      errors.push(`${name}: ${(e as Error).stack}`);
    }
  }
  if (errors.length) throw new Error(errors.join('\n\n'));
  expect(built).toBeGreaterThanOrEqual(12);
}

it('builds the underwater shaders for WebGPU', () => check(false), 120000);
it('builds the underwater shaders for the WebGL2 fallback', () => check(true), 120000);

it('lays the scene out round the eye: ceiling patch with icicles, the station, lamps chosen (the station floods among them); phones fewer', () => {
  const hi = setUp(false), lo = setUp(true);
  expect(hi.stats.ceilingTris).toBeGreaterThan(30000);
  expect(hi.stats.ceilingTris).toBeLessThan(50000);
  expect(lo.stats.ceilingTris).toBeLessThan(hi.stats.ceilingTris);
  expect(hi.stats.icicles).toBeGreaterThan(50);
  expect(hi.stats.surface.length).toBe(6);
  expect(lo.stats.surface.length).toBe(4);
  expect(hi.stats.ice.length).toBeGreaterThan(2);
  expect(hi.stats.surface.concat(hi.stats.ice).some((c) => c.startsWith('station'))).toBe(true);
  expect(hi.stats.beams).toBe(16);
  expect(lo.stats.beams).toBe(8);
  expect(hi.scene.getObjectByName('station-stub')).toBeTruthy();
  expect(hi.scene.getObjectByName('smack-stub')!.visible).toBe(true);
});
