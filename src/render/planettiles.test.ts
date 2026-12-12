// The tiled photograph's shader graph (render/planettiles.ts) built for WebGPU (WGSL) and the WebGL2
// fallback (GLSL), headless: a globe's colour, Earth's hazed colour (render/groundcover.ts) and the
// clouds' opacity. It cannot run the shaders; it does catch graph and type errors.
import { describe, expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { materialColor, materialOpacity, vec4 } from 'three/tsl';
import { TiledMap, atlasSize, slotsFor } from './planettiles';
import { globeHaze } from './groundcover';
import type { TileInfo } from './tilemath';

const EARTH: TileInfo = {
  name: 'earth', width: 16384, height: 8192, tile: 1024, pad: 4, base: { w: 4096, h: 2048, file: 'base.jpg' },
  levels: [{ w: 8192, h: 4096, nx: 8, ny: 4 }, { w: 16384, h: 8192, nx: 16, ny: 8 }],
};
const noCopy = { copyTextureToTexture() {} };

function setup(webgl: boolean) {
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl, logarithmicDepthBuffer: true } as any);
  renderer._bindings = undefined;
  renderer.hasFeature = () => false;
  const sun = new THREE.PointLight(0xffffff, 3.2, 0, 0);
  const scene = new THREE.Scene();
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.5, 1e14);
  return (mesh: THREE.Mesh) => {
    const b: any = renderer.backend.createNodeBuilder(mesh, renderer);
    b.scene = scene;
    b.camera = camera;
    b.material = mesh.material;
    b.lightsNode = renderer.lighting.getNode(scene, camera);
    b.lightsNode.setLights([sun]);
    b.build();
    return (b.vertexShader + '\n----\n' + b.fragmentShader) as string;
  };
}

describe('tiled photographs: shaders build', () => {
  for (const webgl of [false, true]) {
    it(webgl ? 'GLSL (WebGL2 fallback)' : 'WGSL (WebGPU)', () => {
      const build = setup(webgl);
      const geo = new THREE.SphereGeometry(1, 16, 8);
      const map = new TiledMap(EARTH, '/t/', true, 4, noCopy);
      const globe = new THREE.MeshStandardMaterial();
      globe.colorNode = vec4(map.sample.rgb.mul(materialColor.rgb), 1);
      const a = build(new THREE.Mesh(geo, globe));
      expect(a.length).toBeGreaterThan(1000);
      expect(a).toMatch(webgl ? /texelFetch/ : /textureLoad/);
      const hazed = new THREE.MeshPhysicalMaterial();
      globeHaze(hazed as unknown as THREE.MeshStandardMaterial, new TiledMap(EARTH, '/t/', true, 4, noCopy).sample as any);
      expect(build(new THREE.Mesh(geo, hazed)).length).toBeGreaterThan(1000);
      const clouds = new TiledMap({ ...EARTH, name: 'earth_clouds', width: 8192, height: 4096, levels: [EARTH.levels[0]] }, '/c/', false, 3, noCopy);
      const cm = new THREE.MeshStandardMaterial({ transparent: true });
      cm.opacityNode = materialOpacity.mul(clouds.sample.g);
      expect(build(new THREE.Mesh(geo, cm)).length).toBeGreaterThan(1000);
    });
  }
});

describe('tiled photographs: sizes', () => {
  it('atlas 4128 on a desktop (68 MB, 16 tiles), 3096 on a phone (38 MB, 9 tiles)', () => {
    expect(slotsFor(1536 * 1048576)).toBe(4);
    expect(slotsFor(450 * 1048576)).toBe(3);
    expect(atlasSize(EARTH, 4)).toBe(4128);
    expect(atlasSize(EARTH, 3)).toBe(3096);
  });
  it('picks nothing and makes no atlas from far away', () => {
    let asked = 0;
    const m = new TiledMap(EARTH, '/t/', true, 4, noCopy, { mayCreate: () => (asked++, true), dropped: () => {} });
    m.update([0, 0, 60], 2144, 1, 0.016);
    expect(m.wanted).toEqual([]);
    expect(asked).toBe(0);
    expect(m.bytes).toBe(0);
  });
});
