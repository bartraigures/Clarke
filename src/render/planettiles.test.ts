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

describe('tiled photographs: compressed tiles', () => {
  /** A loader handing back a BC7 tile (16 bytes a 4 x 4 block) at once, as KTX2Loader would after transcoding. */
  const bc7 = {
    urls: [] as string[],
    load(url: string, ok: (t: THREE.Texture) => void) {
      this.urls.push(url);
      const data = new Uint8Array((1032 / 4) * (1032 / 4) * 16);
      ok(new THREE.CompressedTexture([{ data, width: 1032, height: 1032 }] as unknown as ImageData[], 1032, 1032, THREE.RGBA_BPTC_Format));
    },
  };
  for (const webgl of [false, true]) {
    it(`${webgl ? 'WebGL2 fallback: block copies from memory' : 'WebGPU: copies on the GPU'}; the atlas takes the tile's format, 17 MB`, () => {
      const gpu: string[] = [], cpu: string[] = [];
      const renderer = {
        copyTextureToTexture: (_a: THREE.Texture, _b: THREE.Texture, _r: null, p: THREE.Vector2) => gpu.push(`${p.x},${p.y}`),
        initTexture: () => {},
        backend: { isWebGLBackend: webgl, copyTextureToTexture: (_a: THREE.Texture, _b: THREE.Texture, _r: null, p: THREE.Vector2) => cpu.push(`${p.x},${p.y}`) },
      };
      let sized = 0;
      bc7.urls.length = 0;
      const m = new TiledMap({ ...EARTH, ktx: true }, '/t/', true, 4, renderer, { mayCreate: () => true, dropped: () => {}, sized: (b) => (sized = b) }, bc7);
      expect(m.ktx).toBe(true);
      expect(m.expectedBytes).toBe(4128 * 4128);
      m.update([0, 0, 1.0002], 2144, 1, 0.016); // 1.3 km over the ground
      expect(bc7.urls.length).toBeGreaterThan(0);
      expect(bc7.urls.every((u) => u.endsWith('.ktx2'))).toBe(true);
      expect(sized).toBe(4128 * 4128);
      expect(m.bytes).toBe(4128 * 4128);
      const copies = webgl ? cpu : gpu;
      expect(copies.length).toBe(bc7.urls.length);
      expect(webgl ? gpu.length : cpu.length).toBe(0);
      for (const c of copies) for (const v of c.split(',').map(Number)) expect(v % 1032).toBe(0);
      expect((m.atlas as THREE.CompressedTexture).isCompressedTexture).toBe(true);
      expect(m.atlas!.format).toBe(THREE.RGBA_BPTC_Format);
      m.dropAll();
      expect(m.bytes).toBe(0);
    });
  }
});

describe('tiled photographs: the fetch, copy and hold cycle', () => {
  /** A JPEG-like loader: an uncompressed texture, handed back `lagFrames` frames after it is asked for (as the network would). */
  function slowLoader(lagFrames: number) {
    const queue: { due: number; url: string; ok: (t: THREE.Texture) => void }[] = [];
    const urls: string[] = [];
    let frame = 0;
    return {
      urls,
      load(url: string, ok: (t: THREE.Texture) => void) { urls.push(url); queue.push({ due: frame + lagFrames, url, ok }); },
      /** One frame on: whatever is due arrives. */
      tick() {
        frame++;
        for (const q of queue.splice(0).filter((q) => (q.due <= frame ? (q.ok(Object.assign(new THREE.Texture(), { image: { width: 1032, height: 1032 } })), false) : true))) queue.push(q);
      },
    };
  }
  /** A steady eye 400 km over Earth (radii), as `space.surface.toOrbit('earth', 400)`. */
  const leo: [number, number, number] = [0, 0.3, 1.0628 * Math.sqrt(1 - 0.09)];

  function run(map: TiledMap, loader: ReturnType<typeof slowLoader>, seconds: number, from = 0) {
    const dt = 1 / 60;
    for (let i = 0; i < seconds * 60; i++) {
      loader.tick();
      map.update(leo, 2144, from + i * dt, dt);
    }
    return from + seconds * 60 * dt;
  }

  it('JPEG tiles end up held and faded in, and fetching stops (one fetch a tile)', () => {
    const copies: string[] = [];
    const renderer = { copyTextureToTexture: (_a: THREE.Texture, _b: THREE.Texture, _r: null, p: THREE.Vector2) => copies.push(`${p.x},${p.y}`) };
    const loader = slowLoader(6);
    const map = new TiledMap(EARTH, '/t/', true, 4, renderer, undefined, null);
    (map as unknown as { loader: unknown }).loader = loader; // the real TextureLoader's place: same contract
    let t = run(map, loader, 6);
    const r = map.report();
    expect(map.wanted.length).toBeGreaterThan(3);
    expect(r.held.length).toBe(map.wanted.length);
    expect(r.held.every((h) => !h.includes('loading') && h.endsWith('1.00'))).toBe(true);
    expect(map.resident).toBe(map.wanted.length);
    expect(copies.length).toBe(map.wanted.length);
    const loads = map.loads;
    expect(loads).toBe(map.wanted.length);
    t = run(map, loader, 3, t);
    expect(map.loads).toBe(loads); // nothing fetched again with the eye still
    expect(map.atlas).not.toBeNull();
    expect(map.bytes).toBe(4128 * 4128 * 4);
    void t;
  });

  it('a copy that throws: warned once, and no more fetching', () => {
    const warns: unknown[] = [];
    const was = console.warn;
    console.warn = (...a: unknown[]) => void warns.push(a);
    try {
      const renderer = { copyTextureToTexture: () => { throw new Error('no copy'); } };
      const loader = slowLoader(2);
      const map = new TiledMap({ ...EARTH, name: 'earth-broken' }, '/t/', true, 4, renderer, undefined, null);
      (map as unknown as { loader: unknown }).loader = loader;
      run(map, loader, 3);
      expect(map.broken).toBe(true);
      expect(warns.length).toBe(1);
      const loads = map.loads;
      run(map, loader, 2, 3);
      expect(map.loads).toBe(loads);
      expect(map.resident).toBe(0);
    } finally {
      console.warn = was;
    }
  });
});
