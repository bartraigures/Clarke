// The tiled photograph's shader graph (render/planettiles.ts) built for WebGPU (WGSL) and the WebGL2
// fallback (GLSL), headless: a globe's colour, Earth's hazed colour (render/groundcover.ts) and the
// clouds' opacity. It cannot run the shaders; it does catch graph and type errors.
import { describe, expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { materialColor, materialOpacity, materialReference, uniform, vec4 } from 'three/tsl';
import { TiledMap, atlasSize, slotsFor } from './planettiles';
import { globeHaze } from './groundcover';
import { atlasUV, tileAt, type TileInfo } from './tilemath';

const EARTH: TileInfo = {
  name: 'earth', width: 16384, height: 8192, tile: 1024, pad: 4, base: { w: 4096, h: 2048, file: 'base.jpg' },
  levels: [{ w: 8192, h: 4096, nx: 8, ny: 4 }, { w: 16384, h: 8192, nx: 16, ny: 8 }],
};
const noCopy = { copyTextureToTexture() {} };
const SRGB = () => THREE.SRGBColorSpace;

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
      const map = new TiledMap(EARTH, '/t/', SRGB, 4, noCopy);
      const pic = new THREE.Texture();
      const globe = new THREE.MeshStandardMaterial({ map: pic });
      const tint = uniform(globe.color);
      globe.colorNode = map.over(vec4(materialColor.rgb, 1), (s) => vec4(s.rgb.mul(tint), 1));
      const a = build(new THREE.Mesh(geo, globe));
      expect(a.length).toBeGreaterThan(1000);
      // The atlas sampled bilinearly (with a sampler, level 0), not fetched texel by texel; the indirection table fetched.
      expect(a).toMatch(webgl ? /textureLod\(/ : /textureSampleLevel\(/);
      expect(a).toMatch(webgl ? /texelFetch/ : /textureLoad/);
      const hazed = new THREE.MeshPhysicalMaterial({ map: pic });
      globeHaze(hazed as unknown as THREE.MeshStandardMaterial, new TiledMap(EARTH, '/t/', SRGB, 4, noCopy).over(vec4(materialColor.rgb, 1), (s) => vec4(s.rgb, 1)) as any);
      expect(build(new THREE.Mesh(geo, hazed)).length).toBeGreaterThan(1000);
      const clouds = new TiledMap({ ...EARTH, name: 'earth_clouds', width: 8192, height: 4096, levels: [EARTH.levels[0]] }, '/c/', SRGB, 3, noCopy);
      const cm = new THREE.MeshStandardMaterial({ transparent: true, alphaMap: pic });
      cm.opacityNode = clouds.over(materialOpacity, (s) => (materialReference('opacity', 'float') as unknown as typeof materialOpacity).mul(s.r));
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
    const m = new TiledMap(EARTH, '/t/', SRGB, 4, noCopy, { mayCreate: () => (asked++, true), dropped: () => {} });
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
      const m = new TiledMap({ ...EARTH, ktx: true }, '/t/', SRGB, 4, renderer, { mayCreate: () => true, dropped: () => {}, sized: (b) => (sized = b) }, bc7);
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
    const map = new TiledMap(EARTH, '/t/', SRGB, 4, renderer, undefined, null);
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
      const map = new TiledMap({ ...EARTH, name: 'earth-broken' }, '/t/', SRGB, 4, renderer, undefined, null);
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

// ---------------------------------------------------------------- the clouds: tiled value against the untiled alphaMap
// A small grey cloud picture stored as sRGB bytes (as loadMap loads every skin), cut into tiles as
// tools/tiles/build.mjs cuts it and copied into an atlas as the GPU holds it (tilemath.test.ts has the
// geometry). The GPU decodes an sRGB texel before it filters, so: untiled = opacity x bilinear(decoded
// alphaMap); tiled = TiledMap.over's sum, the alphaMap itself as base, each resident tile mixed over it
// by resident x fade x density weight, decoded as TiledMap decodes its tiles. They must agree everywhere,
// whatever the weights.
describe('tiled clouds against the untiled alphaMap', () => {
  const info: TileInfo = { name: 'c', width: 128, height: 64, tile: 16, pad: 4, base: { w: 32, h: 16, file: '' }, levels: [{ w: 128, h: 64, nx: 8, ny: 4 }] };
  const W = 128, H = 64, T = 16, P = 4, S = T + 2 * P, n = 6, A = S * n;
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // Cloud-like bytes: mostly clear (dark), some thick (bright).
  const bytes = new Uint8Array(W * H).map(() => Math.round(255 * Math.pow(rnd(), 3)));
  const at = (x: number, y: number) => bytes[Math.min(H - 1, Math.max(0, y)) * W + (((x % W) + W) % W)];
  const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const decodeAs = (space: string) => (b: number) => (space === THREE.SRGBColorSpace ? srgbToLinear(b / 255) : b / 255);
  const bilinear = (get: (c: number, r: number) => number, w: number, h: number, s: number, t: number) => {
    const x = s * w - 0.5, y = t * h - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const g = (c: number, r: number) => get(c, Math.min(h - 1, Math.max(0, r)));
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
  };
  const opacity = 0.9;
  const alphaMapSpace = THREE.SRGBColorSpace; // main.ts loadMap: every skin picture, the clouds' too
  const decodeMap = decodeAs(alphaMapSpace);
  const untiled = (u: number, v: number) => opacity * bilinear((c, r) => decodeMap(at(c, H - 1 - r)), W, H, u, v);

  /** The tiled value with tiles decoded as `tileSpace`, every tile resident with the given fade and density weight. */
  function tiledWith(tileSpace: string) {
    const decodeTile = decodeAs(tileSpace);
    const atlas = new Uint8Array(A * A);
    const slotOf = new Map<string, [number, number]>();
    const fade = new Map<string, number>();
    const order: [number, number][] = [];
    for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) order.push([x, y]);
    order.sort(() => rnd() - 0.5);
    order.forEach(([tx, ty], k) => {
      const sx = k % n, sy = Math.floor(k / n);
      slotOf.set(`${tx}_${ty}`, [sx, sy]);
      fade.set(`${tx}_${ty}`, k % 3 === 0 ? 1 : rnd()); // some fully in, some fading
      for (let r = 0; r < S; r++) for (let c = 0; c < S; c++) atlas[(sy * S + (S - 1 - r)) * A + sx * S + c] = at(tx * T + c - P, ty * T + r - P);
    });
    return (u: number, v: number, density: number) => {
      const { key } = tileAt(info, 0, u, v);
      const id = `${key.x}_${key.y}`;
      const [sx, sy] = slotOf.get(id)!;
      const [au, av] = atlasUV(info, 0, u, v, sx, sy, n);
      const tile = opacity * bilinear((c, r) => decodeTile(atlas[r * A + Math.min(A - 1, Math.max(0, c))]), A, A, au, av);
      const w = fade.get(id)! * density;
      return untiled(u, v) * (1 - w) + tile * w; // over(): mix(base, tile, w)
    };
  }

  const pts: [number, number][] = [];
  for (let i = 0; i < 300; i++) pts.push([rnd(), 0.02 + 0.96 * rnd()]);
  for (let i = 0; i <= 8; i++) for (const v of [0.3, 0.71]) pts.push([i / 8 - 1e-4, v], [i / 8 + 1e-4, v]); // tile edges
  for (const v of [0.2, 0.5, 0.8]) pts.push([1e-5, v], [1 - 1e-5, v]); // the date line
  for (const u of [0.1, 0.5, 0.9]) pts.push([u, 0.999], [u, 0.001]); // the poles
  const worst = (f: (u: number, v: number, d: number) => number) =>
    Math.max(...pts.map(([u, v], i) => Math.abs(f(u, v, [1, 0.5, 0.2][i % 3]) - untiled(u, v))));

  it('equal at 350 points (tile edges, the date line, the poles), tiles decoded as TiledMap decodes them', () => {
    const m = new TiledMap(info, '/c/', () => alphaMapSpace, 4, noCopy);
    expect(pts.length).toBeGreaterThan(340);
    expect(worst(tiledWith(m.tileColorSpace()))).toBeLessThan(1e-6);
  });
  it('(tiles read as raw bytes under an sRGB alphaMap, as before this fix, are far off: the test can fail)', () => {
    expect(worst(tiledWith(THREE.NoColorSpace))).toBeGreaterThan(0.1);
  });
});
