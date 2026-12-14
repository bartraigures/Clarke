// The hull damage look (render/damageskin.ts): the hull-kit surfaces build into WGSL and GLSL with the marks' loop
// once (in the colour, guarded by the per-object row), models sharing materials and geometry each find their own
// row, a sound ship has none (her fragments skip the look on one test), and rows of ships not drawn go back.
import { describe, expect, test } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
import { lights } from 'three/tsl';
import { surface, type SurfaceSpec } from './hullkit';
import { _test, damageStats, flushDamage, setDamage, tuneDamage } from './damageskin';
import { DAMAGE_LOOK, EXTRA_COL } from './damagelook';
import { vec3 } from '../sim/kepler';
import { soundParts } from '../sim/damage';
import type { Mark } from '../sim/hitmarks';

function shader(spec: SurfaceSpec, webgl: boolean): string {
  const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl } as any);
  renderer._bindings = undefined;
  // Texture loads in WGSL ask the (uninitialised) backend for its features: none.
  renderer.hasFeature = () => false;
  renderer.backend.hasFeature = () => false;
  const m = surface(spec);
  (m as any).lightsNode = lights([new THREE.DirectionalLight()]);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), m);
  const scene = new THREE.Scene().add(mesh);
  const b: any = renderer.backend.createNodeBuilder(mesh, renderer);
  b.scene = scene;
  b.camera = new THREE.PerspectiveCamera();
  b.material = m;
  b.build();
  return b.fragmentShader as string;
}

const specs: SurfaceSpec[] = [
  { name: 'plating', color: 0xffffff, detail: 'plating', roughness: 0.55, metalness: 0.05 },
  { name: 'radiator', color: 0x2c2e31, detail: 'radiator', roughness: 0.65, metalness: 0.35, emissive: [0xff5a28, 0.25], side: THREE.DoubleSide },
  { name: 'machinery', color: 0x3b3c40, detail: 'machinery', roughness: 0.5, metalness: 0.55, emissive: [0x223344, 0.5] },
  { name: 'foil', color: 0xc9a24a, detail: 'foil', roughness: 0.28, metalness: 1 },
];

describe('damage shaders', () => {
  for (const webgl of [false, true]) {
    for (const spec of specs) {
      test(`${spec.name} builds for ${webgl ? 'WebGL2' : 'WebGPU'}, the marks' loop once, behind the row test`, () => {
        const fs = shader(spec, webgl);
        // One loop over the marks; radiators one more before it, for the cells cut out (D2: panelMask, its own row test).
        expect(fs.match(/for \(/g)?.length ?? 0).toBe(spec.detail === 'radiator' ? 2 : 1);
        if (spec.detail === 'radiator') expect(fs).toMatch(/discard/);
        // Initialised before the loop, read after it.
        const init = fs.indexOf('dmgSoot = 0.0'), loop = fs.indexOf('for (', init), used = fs.lastIndexOf('dmgSoot');
        expect(init).toBeGreaterThan(0);
        expect(init).toBeLessThan(loop);
        expect(used).toBeGreaterThan(loop);
        // The whole look sits inside one uniform test (the row: -1 for a sound ship).
        expect(fs.slice(init, loop)).toMatch(/if \( \( (object\.)?nodeUniform\d+ >= 0\.0 \) \)/);
        // The normal and emissive read what it left.
        expect(fs).toMatch(/dmgGrad/);
        expect(fs).toMatch(/dmgGlow/);
      });
    }
  }
  test('a surface asked for no damage has none of it', () => {
    const fs = shader({ ...specs[0], damage: false }, true);
    expect(fs).not.toMatch(/dmgSoot|for \(/);
  });
});

const mark = (o: Partial<Mark>): Mark => ({ kind: 'hole', part: 'hold', at: vec3(0, 0, 5), n: vec3(0, 0, 1), size: 0.35, energy: 1e8, t: 0, harm: 0.01, hits: 1, ...o });

describe('damage rows per model', () => {
  const mat = surface({ name: 'p', color: 0xffffff, detail: 'plating', roughness: 0.5, metalness: 0 });
  const geo = new THREE.BoxGeometry(10, 2, 2);
  const model = () => new THREE.Group().add(new THREE.Group().add(new THREE.Mesh(geo, mat)));
  const meshOf = (g: THREE.Group) => g.children[0].children[0];

  test('a sound ship has no row, and her meshes read -1', () => {
    const a = model();
    setDamage(a, { marks: [], parts: soundParts() }, 0);
    setDamage(a, null, 0);
    expect(damageStats(a).row).toBe(-1);
    expect(_test.rowFor(meshOf(a))).toBe(-1);
    expect(_test.rowData(a)).toBeNull();
    flushDamage();
  });

  test('two models sharing geometry and material each read their own row', () => {
    const a = model(), b = model(), c = model();
    setDamage(a, { marks: [mark({})] }, 0);
    setDamage(b, { marks: [mark({ kind: 'dent', depth: 0.2, size: 3 })] }, 0);
    setDamage(c, { marks: [] }, 0);
    const ra = _test.rowFor(meshOf(a)), rb = _test.rowFor(meshOf(b));
    expect(ra).toBeGreaterThanOrEqual(0);
    expect(rb).toBeGreaterThanOrEqual(0);
    expect(ra).not.toBe(rb);
    expect(_test.rowFor(meshOf(c))).toBe(-1);
    expect(_test.rowData(a)![EXTRA_COL * 4]).toBe(1);
    expect(_test.rowData(b)![7]).toBe(1 + 16 * 6);
    flushDamage();
    // Next frame only a is drawn: b gives her row back.
    setDamage(a, { marks: [mark({})] }, 1);
    flushDamage();
    expect(_test.rowFor(meshOf(a))).toBe(ra);
    expect(_test.rowFor(meshOf(b))).toBe(-1);
    // The structure alone, weak enough, takes a row.
    setDamage(c, { marks: [], parts: { ...soundParts(), structure: 0.3 } }, 2);
    expect(_test.rowFor(meshOf(c))).toBeGreaterThanOrEqual(0);
    flushDamage();
    flushDamage();
    expect(damageStats().rows).toBe(0);
  });

  test('tuning changes the look and repacks', () => {
    const was = DAMAGE_LOOK.glowGain, soot = [...DAMAGE_LOOK.soot] as [number, number, number];
    expect(tuneDamage({ glowGain: 2.5 }).glowGain).toBe(2.5);
    expect(tuneDamage({ soot: [0.1, 0.1, 0.1] }).soot).toEqual([0.1, 0.1, 0.1]);
    tuneDamage({ glowGain: was, soot });
  });
});
