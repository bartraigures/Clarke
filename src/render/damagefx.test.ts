// D2 and D3 in the shaders, headless (as render/groundcover.test.ts builds them): the hull kit's radiator
// surfaces discard the cells gone and every hull-kit surface takes the crumple push, for WebGPU (WGSL) and the
// WebGL2 fallback (GLSL); the effects' pools build and draw what they are given.
import { describe, expect, it } from 'vitest';
/* eslint-disable @typescript-eslint/no-explicit-any */
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
(globalThis as any).performance ??= { now: () => Date.now() };
import * as THREE from 'three/webgpu';
import { surface } from './hullkit';
import { createDamageFx } from './damagefx';
import { shards, sparks, flakes } from '../sim/debris';
import { vec3 } from '../sim/kepler';

function setup(webgl: boolean) {
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl, logarithmicDepthBuffer: true } as any);
  renderer._bindings = undefined;
  renderer.hasFeature = () => false;
  const sun = new THREE.PointLight(0xffffff, 3.2, 0, 0);
  const scene = new THREE.Scene();
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.5, 1e14);
  return (mesh: THREE.Object3D): string => {
    const b: any = renderer.backend.createNodeBuilder(mesh, renderer);
    b.scene = scene;
    b.camera = camera;
    b.material = (mesh as THREE.Mesh).material;
    b.lightsNode = renderer.lighting.getNode(scene, camera);
    b.lightsNode.setLights([sun]);
    b.build();
    return b.vertexShader + '\n----\n' + b.fragmentShader;
  };
}

describe('hull kit: panels cut out, hull crumpled (shaders)', () => {
  for (const webgl of [false, true]) {
    const tag = webgl ? 'glsl' : 'wgsl';
    it(`builds for ${tag}: radiators discard, every surface takes the push`, () => {
      const build = setup(webgl);
      const box = new THREE.BoxGeometry(1, 1, 1);
      const rad = build(new THREE.Mesh(box, surface({ name: 'rad', detail: 'radiator', color: 0x888888, roughness: 0.5, metalness: 0.1 })));
      const plate = build(new THREE.Mesh(box, surface({ name: 'plate', detail: 'plating', color: 0xffffff, roughness: 0.5, metalness: 0.1 })));
      expect(rad).toMatch(/discard/);
      expect(plate).not.toMatch(/discard/);
      for (const s of [rad, plate]) expect(s.length).toBeGreaterThan(1000);
      const plain = build(new THREE.Mesh(box, surface({ name: 'p', detail: 'plating', color: 0xffffff, roughness: 0.5, metalness: 0.1, damage: false })));
      expect(plain).not.toMatch(/discard/);
    });
  }
});

describe('the pools', () => {
  it('build for both back ends and draw what they are given, within their caps', () => {
    const scene = new THREE.Scene();
    const fx = createDamageFx(scene, true);
    const anchor = (_t: number, out: { x: number; y: number; z: number }) => { out.x = 1000; out.y = 0; out.z = 0; };
    const b = { at: vec3(), n: vec3(0, 1, 0), t: 0, energy: 5e7, seed: 4, closing: 3 };
    fx.spawn(anchor, [...shards(b), ...sparks('slug', b), ...flakes(b)]);
    fx.update(0.1, vec3(990, 0, 0), 1e-3, 1, [{ kind: 'water', at: vec3(10, 0, 0), n: vec3(0, 1, 0), mdot: 2.5, sun: 1, seed: 3 }], [
      { at: vec3(5, 0, 0), n: vec3(0, 0, 1), slide: vec3(1, 0, 0), kind: 'scrape', len: 4, wid: 1, fade: 1, seed: 2 },
    ]);
    const c = fx.counts();
    expect(c.shard).toBeGreaterThan(5);
    expect(c.spark).toBeGreaterThan(10);
    expect(c.flake).toBeGreaterThan(3);
    expect(c.jets).toBe(1);
    expect(c.stationMarks).toBe(1);
    // In the dark a jet is not seen; after their lives everything is gone, nothing left drawn.
    fx.update(1e5, vec3(), 1e-3, 0, [{ kind: 'water', at: vec3(10, 0, 0), n: vec3(0, 1, 0), mdot: 2.5, sun: 0, seed: 3 }], []);
    const d = fx.counts();
    expect(d.shard + d.spark + d.flake + d.panel + d.jets + d.stationMarks).toBe(0);
    let drawn = 0;
    scene.traverse((o) => { if (o.visible && o !== scene) drawn++; });
    expect(drawn).toBe(0);
    for (const webgl of [false, true]) {
      const build = setup(webgl);
      for (const o of scene.children) expect(build(o).length).toBeGreaterThan(200);
    }
  });
});

describe('sparks are streaks', () => {
  it('each a quad from where it was an exposure ago to where it is, round-ended, gone fast', () => {
    const scene = new THREE.Scene();
    const fx = createDamageFx(scene, false);
    const anchor = (_t: number, out: { x: number; y: number; z: number }) => { out.x = 0; out.y = 0; out.z = 0; };
    const ps = sparks('slug', { at: vec3(), n: vec3(0, 1, 0), t: 0, energy: 5e7, seed: 9 });
    fx.spawn(anchor, ps);
    const t = 0.05;
    fx.update(t, vec3(0, 0, -200), 1e-3, 1, [], []);
    const mesh = scene.getObjectByName('damage-sparks') as THREE.Mesh;
    const n = fx.counts().spark;
    expect(n).toBeGreaterThan(10);
    expect(mesh.geometry.drawRange.count).toBe(n * 6);
    const P = mesh.geometry.attributes.position.array as Float32Array;
    // The first spark drawn: its length along its flight is its speed times the exposure, plus its two round ends.
    const p = ps.find((q) => q.life > t)!;
    const sp = Math.hypot(p.v.x, p.v.y, p.v.z);
    const tail = new THREE.Vector3(P[0], P[1], P[2]).add(new THREE.Vector3(P[3], P[4], P[5])).multiplyScalar(0.5);
    const head = new THREE.Vector3(P[6], P[7], P[8]).add(new THREE.Vector3(P[9], P[10], P[11])).multiplyScalar(0.5);
    const width = new THREE.Vector3(P[0], P[1], P[2]).distanceTo(new THREE.Vector3(P[3], P[4], P[5]));
    expect(head.distanceTo(tail)).toBeCloseTo(sp * (1 / 30) + width, 3);
    // A slug's spray is all gone within a fraction of a second.
    fx.update(0.31, vec3(0, 0, -200), 1e-3, 1, [], []);
    expect(fx.counts().spark).toBe(0);
    expect(mesh.visible).toBe(false);
  });
});
