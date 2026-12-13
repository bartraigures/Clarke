// The ground cover and the air's haze in the shaders (render/groundcover.ts,
// grounddetail.ts, rockfield.ts, scrub.ts), headless: the airless ground's
// shaders bit for bit as they were, the covered ones built for WebGPU (WGSL)
// and the WebGL2 fallback (GLSL), the haze's figures.
import { describe, expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { SOL, type BodyDef } from '../sim/sol';
import { coverColour, coverNoise, groundCover } from '../sim/groundcover';
import { groundMaterial, groundStyle, liftGround, type DetailQuality } from './grounddetail';
import { globeHaze, hazeFigures, pathDensity } from './groundcover';
import { RockLayer } from './rockfield';
import { ScrubLayer, bushesIn, SCRUB_CELL } from './scrub';

const def = (id: string) => SOL.find((d) => d.id === id)!;
const temperate = { id: 'gen-temperate-x', name: 'x', kind: 'planet', parent: 'x', mu: 3.98e14, radius: 6.37e6, color: 0x888888, surface: { kind: 'temperate rocky planet', temp: 290 } } as BodyDef;

/** FNV-1a over the shader text: a short fingerprint. */
function fingerprint(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619) >>> 0;
    h2 = Math.imul(h2 ^ s.charCodeAt(s.length - 1 - i), 2246822519) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + ':' + s.length;
}

function setup(webgl: boolean) {
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl, logarithmicDepthBuffer: true } as any);
  renderer._bindings = undefined;
  renderer.hasFeature = () => false;
  const sun = new THREE.PointLight(0xffffff, 3.2, 0, 0);
  const amb = new THREE.AmbientLight(0xffffff, 0.02);
  const scene = new THREE.Scene();
  scene.add(sun, amb);
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.5, 1e14);
  const build = (mesh: THREE.Mesh) => {
    const b: any = renderer.backend.createNodeBuilder(mesh, renderer);
    b.scene = scene;
    b.camera = camera;
    b.material = mesh.material;
    b.lightsNode = renderer.lighting.getNode(scene, camera);
    b.lightsNode.setLights([sun, amb]);
    b.build();
    return b.vertexShader + '\n----\n' + b.fragmentShader as string;
  };
  const pg = new THREE.PlaneGeometry(100, 100);
  pg.setAttribute('ground', new THREE.BufferAttribute(new Float32Array(4 * pg.attributes.position.count), 4));
  pg.setAttribute('detail', new THREE.BufferAttribute(new Float32Array(2 * pg.attributes.position.count), 2));
  const patch = (body: BodyDef, q: DetailQuality | 'off', before?: BodyDef) => {
    const m = groundMaterial('medium');
    if (before) {
      m.style(groundStyle(before));
      void m.material; // its material built
    }
    m.style(groundStyle(body));
    if (q === 'off') m.detail(false);
    else m.quality(q);
    return build(new THREE.Mesh(pg, m.material));
  };
  return { build, patch };
}

describe('airless ground: shaders unchanged', () => {
  // Fingerprints of the airless ground shaders as they were before the ground cover (2026-12-12; checked then against
  // the code on main by a full diff of the shader text). If the airless ground is changed on purpose, these change.
  const BEFORE: Record<string, string> = {};
  const qs = ['off', 'phone', 'low', 'medium', 'high'] as const;
  for (const webgl of [false, true]) {
    const tag = webgl ? 'glsl' : 'wgsl';
    it(`${tag}: the Moon, Mars and Ceres build the same shaders, with or without a covered world before`, () => {
      const { patch } = setup(webgl);
      for (const q of qs) {
        const moon = patch(def('moon'), q);
        BEFORE[`${tag}-${q}`] = fingerprint(moon);
        expect(patch(def('mars'), q), `${tag} mars ${q}`).toBe(moon);
        expect(patch(def('ceres'), q), `${tag} ceres ${q}`).toBe(moon);
        // The same material object, after Earth's covered ground was drawn with it.
        expect(patch(def('moon'), q, def('earth')), `${tag} moon after earth ${q}`).toBe(moon);
        // None of the cover's or the haze's work in it.
        expect(moon).not.toMatch(/0\.2126.*0\.7152.*0\.0722[\s\S]*0\.2126.*0\.7152.*0\.0722[\s\S]*0\.2126/);
      }
    });
  }
  it('bit for bit as before the ground cover (fingerprints)', () => {
    for (const webgl of [false, true]) {
      const tag = webgl ? 'glsl' : 'wgsl';
      const { patch } = setup(webgl);
      for (const q of qs) BEFORE[`${tag}-${q}`] ??= fingerprint(patch(def('moon'), q));
    }
    expect(BEFORE).toEqual(AIRLESS_FINGERPRINTS);
  });

  it('rocks on airless ground keep their shader', () => {
    for (const webgl of [false, true]) {
      const { build } = setup(webgl);
      const rocks = new RockLayer();
      const rock = rocks.group.children.find((c) => c.name.startsWith('rocks-')) as THREE.Mesh;
      const was = build(rock);
      rocks.cover(true, 'S');
      const covered = build(rock);
      expect(covered).not.toBe(was);
      rocks.cover(false);
      expect(build(rock)).toBe(was);
      expect(fingerprint(was)).toBe(ROCK_FINGERPRINTS[webgl ? 'glsl' : 'wgsl']);
    }
  });
});

describe('covered ground: shaders build', () => {
  for (const webgl of [false, true]) {
    const tag = webgl ? 'glsl' : 'wgsl';
    it(`for ${tag === 'wgsl' ? 'WebGPU (WGSL)' : 'the WebGL2 fallback (GLSL)'}: Earth, Titan, Venus, a generated temperate world; rocks, bushes, the globe`, () => {
      const { build, patch } = setup(webgl);
      const moon = patch(def('moon'), 'medium');
      for (const body of [def('earth'), def('titan'), def('venus'), temperate]) {
        expect(groundCover(body), body.id).not.toBeNull();
        for (const q of ['off', 'low', 'medium', 'high'] as const) {
          const s = patch(body, q);
          expect(s.length, `${tag} ${body.id} ${q}`).toBeGreaterThan(1000);
          expect(s).toMatch(/0\.1031/); // the cover's noise
          expect(s).toMatch(/exp\s*\(/); // the haze
        }
        expect(patch(body, 'medium')).not.toBe(moon);
      }
      const rocks = new RockLayer();
      rocks.cover(true, 'C');
      expect(build(rocks.group.children.find((c) => c.name.startsWith('rocks-')) as THREE.Mesh)).toMatch(/exp\s*\(/);
      const scrub = new ScrubLayer();
      expect(build(scrub.group.children[0] as THREE.Mesh)).toMatch(/exp\s*\(/);
      const globe = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, specularIntensity: 0, map: new THREE.DataTexture(new Uint8Array(4), 1, 1) });
      globeHaze(globe);
      expect(build(new THREE.Mesh(new THREE.SphereGeometry(1, 8, 4), globe))).toMatch(/exp\s*\(/);
    });
  }
});

describe('the haze', () => {
  it('Earth near the ground: tens of km of visibility, a bright horizon toward the sun; none on the Moon; handed over above 30 km', () => {
    const earth = def('earth');
    const f = hazeFigures(earth, 20, 0.5, 1.2)!;
    for (const x of [...f.beta, ...f.toSun, ...f.away]) expect(Number.isFinite(x) && x >= 0).toBe(true);
    const vis = 3.9 / f.beta[1];
    expect(vis).toBeGreaterThan(15e3);
    expect(vis).toBeLessThan(150e3);
    expect(f.beta[2]).toBeGreaterThan(f.beta[0]); // bluer light goes first
    expect(f.toSun[1]).toBeGreaterThan(f.away[1]);
    expect(f.on).toBe(1);
    expect(hazeFigures(earth, 45e3, 0.5, 1.2)!.on).toBeCloseTo(0.5, 6);
    expect(hazeFigures(earth, 80e3, 0.5, 1.2)!.on).toBe(0);
    expect(hazeFigures(def('moon'), 20, 0.5, 1.2)).toBeNull();
    // Night: no light added.
    const night = hazeFigures(earth, 20, -0.5, 0)!;
    expect(Math.max(...night.toSun, ...night.away)).toBe(0);
    expect(pathDensity(0, 8000)).toBe(1);
    expect(pathDensity(8000, 8000)).toBeCloseTo(1 - Math.exp(-1), 9);
  });
});

describe('bushes', () => {
  it('are seeded, few on bare ground, none on worlds without plants', () => {
    const c = groundCover(def('earth'))!, R = def('earth').radius;
    let n = 0;
    // 3,600 cells spread over about 30 km: bushes where the cover is vegetation, none on bare ground.
    const J0 = 10, I0 = Math.round(180 / (SCRUB_CELL / R / (Math.PI / 180)));
    for (let j = 0; j < 60; j++) for (let i = 0; i < 60; i++) {
      const J = J0 + 97 * j, I = I0 + 101 * i;
      const a = bushesIn(c, R, 7, J, I), b = bushesIn(c, R, 7, J, I);
      expect(a).toEqual(b);
      n += a.length;
      for (const x of a) {
        expect(x.size).toBeGreaterThan(0.5);
        expect(x.size).toBeLessThan(2.3);
        expect(Number.isFinite(x.lat + x.lon)).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(100);
    expect(n).toBeLessThan(0.9 * 3600 * 25 * c.bushes);
    expect(groundCover(def('titan'))!.bushes).toBe(0);
  });
});

// Remade 2026-12-13 on purpose: the broad tone, the rim's hand-over to the globe and the detail's albedo gain
// (render/groundtone.ts, grounddetail.ts RIM, DETAIL_ALBEDO) are in every ground shader.
const AIRLESS_FINGERPRINTS: Record<string, string> = {
  'glsl-high': '2a94b36661841866:55462',
  'glsl-low': '9138ebbaf935127a:29364',
  'glsl-medium': '2c65936dbc415c0b:43028',
  'glsl-off': '58259e1b5bdf86f9:20837',
  // Added 2026-12-13 (docs/surfacegfx.md S0): the phones' tier, low plus 2-tap shadows in the 32 m layer.
  'glsl-phone': '07fc96cc3385f8d4:31254',
  'wgsl-high': 'c328d20b88cb2285:50042',
  'wgsl-low': 'b508943b3d1fbdd5:30686',
  'wgsl-medium': '42ada529f6a49fd7:42691',
  'wgsl-off': 'dfdb3d08e8e3eca4:22660',
  'wgsl-phone': 'e2d660728a1fa152:32084',
};
const ROCK_FINGERPRINTS: Record<string, string> = { wgsl: '82c0cb5797cb95bd:13953', glsl: '2a067379b93d899f:12623' };

describe('bush layer cost', () => {
  it('rebuilds its lists in well under a millisecond as the eye moves (flat test ground at Holdfast Landing)', () => {
    const earth = def('earth'), R = earth.radius, D = Math.PI / 180;
    const lat0 = 0.25, lon0 = 9.9;
    const cla = Math.cos(lat0 * D), sla = Math.sin(lat0 * D), clo = Math.cos(lon0 * D), slo = Math.sin(lon0 * D);
    const E = [-slo, clo, 0], N = [-sla * clo, -sla * slo, cla], U = [cla * clo, cla * slo, sla];
    // A sphere of radius R as the patch's ground (as worldground.ts PatchShape, axes as rockfield.ts toLatLon).
    const shape = {
      lat: lat0, lon: lon0, r0: R, ci: 0, cj: 0, cells: 64, levels: 6, halfEast: 20e3, halfNorth: 20e3, maskRadius: 18e3,
      vertex: () => R,
      radiusAt: () => R,
      local(lat: number, lon: number, r: number): [number, number, number] {
        const c = Math.cos(lat * D), p = [r * c * Math.cos(lon * D), r * c * Math.sin(lon * D), r * Math.sin(lat * D)];
        const d = (a: number[]) => a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
        return [d(E), d(N), d(U) - R];
      },
    };
    const layer = new ScrubLayer();
    const body = { id: 'earth', radius: R, seed: 99 };
    const c = groundCover(earth);
    // First fill (spread over frames by its budget), then 60 frames of a camera circling 100 m out, 30 m up.
    for (let k = 0; k < 40; k++) layer.update(body, c, [], shape as never, [0, 0, 30]);
    // A first lap judges the cells round the circle; the second is timed.
    for (let k = 0; k < 70; k++) layer.update(body, c, [], shape as never, [100 * Math.cos(k * 0.1), 100 * Math.sin(k * 0.1), 30], 100);
    const t0 = performance.now();
    let worst = 0;
    for (let k = 0; k < 60; k++) {
      const a = k * 0.1, t = performance.now();
      layer.update(body, c, [], shape as never, [100 * Math.cos(a), 100 * Math.sin(a), 30]);
      worst = Math.max(worst, performance.now() - t);
    }
    const avg = (performance.now() - t0) / 60;
    if (process.env.TRACE) console.log('scrub: drawn', layer.stats.drawn, 'cells', layer.stats.cells, 'avg ms', avg.toFixed(3), 'worst', worst.toFixed(3));
    expect(layer.stats.drawn).toBeGreaterThan(0);
    expect(avg).toBeLessThan(1); // node; the browser's JIT is about as fast
  });
});
declare const process: { env: Record<string, string | undefined> };

describe('Holdfast Landing, Earth (0.25 N, 9.9 E): the final ground colour', () => {
  // The photo's own texels there (public/textures/earth.jpg, sRGB, read off the file): the site's (a coastal blend),
  // and the forest inland of it.
  const TEXELS: [number, number, number][] = [[72, 87, 72], [74, 89, 40], [57, 74, 32], [68, 84, 35], [63, 84, 33], [81, 98, 44]];
  const lin = (c: number) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const earth = def('earth'), R = earth.radius, cover = groundCover(earth)!;
  const site = { lat: 0.255, lon: 9.941 };
  // As main.ts: the sun's light 3.2 (1 AU), the sky's gain 1.2 times its level; the sun 37 deg from the zenith.
  const muSun = 0.8, I = 3.2;
  function scene(dist: number, apron: number, haze: boolean) {
    const f = hazeFigures(earth, 2, muSun, 1.2)!;
    const out: [number, number, number][] = [];
    for (const t of TEXELS) {
      const m = liftGround(t.map(lin) as [number, number, number]);
      for (let k = 0; k < 64; k++) {
        // Places round the site at this distance, seen with the footprint a 2 m eye has there (1080 lines, 50 deg).
        const a = (k / 64) * 2 * Math.PI, east = dist * Math.cos(a), north = dist * Math.sin(a);
        const lat = site.lat + (north / R) * (180 / Math.PI), lon = site.lon + (east / (R * Math.cos((site.lat * Math.PI) / 180))) * (180 / Math.PI);
        const fp = (dist * dist) / 2 / 1000;
        const n = coverNoise(R, (lon + 180) / 360, (lat + 90) / 180, east, north, fp, 4096);
        const alb = coverColour(cover, m, m, n, 0, 0, apron);
        // The lit ground (Lambert), dimmed by the air and with its light added: what reaches the eye.
        const L = alb.map((x) => (x * I * muSun) / Math.PI);
        if (!haze) { out.push(L as [number, number, number]); continue; }
        out.push(L.map((x, c) => {
          const T = Math.exp(-f.beta[c] * dist);
          return x * T + 0.5 * (f.toSun[c] + f.away[c]) * (1 - T);
        }) as [number, number, number]);
      }
    }
    return out;
  }
  it('beyond about 2 km the air\'s blue-grey takes over (aerial perspective), the land still greener than red', () => {
    const px = scene(4000, 0, true), clear = scene(4000, 0, false);
    const mean = (q: [number, number, number][]) => [0, 1, 2].map((c) => q.reduce((s, p) => s + p[c], 0) / q.length);
    const m = mean(px), c = mean(clear);
    expect(m[1]).toBeGreaterThan(m[0]);
    expect(c[1]).toBeGreaterThan(c[2]); // the ground itself is green there; the haze makes it blue-grey
    expect(m[2] / m[1]).toBeGreaterThan(c[2] / c[1]);
  });
  for (const [name, dist] of [['near', 50], ['mid', 600], ['far', 1500]] as const) {
    for (const haze of [false, true]) for (const apron of [0, 1]) {
      it(`is green-dominant ${name} (${dist} m), ${haze ? 'with' : 'without'} haze, ${apron ? 'on the base\'s apron' : 'off it'}`, () => {
        const px = scene(dist, apron, haze);
        const mean = [0, 1, 2].map((c) => px.reduce((s, p) => s + p[c], 0) / px.length);
        const greenish = px.filter((p) => p[1] > p[0] && p[1] > p[2]).length / px.length;
        if (process.env.TRACE) console.log(name, haze ? 'haze' : 'clear', apron ? 'apron' : 'open', 'mean', mean.map((x) => x.toFixed(4)).join(' '), 'green-dominant share', greenish.toFixed(2));
        for (const p of px) for (const x of p) expect(Number.isFinite(x)).toBe(true);
        expect(mean[1]).toBeGreaterThan(mean[0]);
        expect(mean[1]).toBeGreaterThan(mean[2]);
        expect(greenish).toBeGreaterThan(apron ? 0.6 : 0.7);
      });
    }
  }
});
