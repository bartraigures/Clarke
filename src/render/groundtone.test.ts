import { describe, expect, it } from 'vitest';
(globalThis as any).document ??= { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self ??= globalThis;
import * as THREE from 'three/webgpu';
import { materialColor } from 'three/tsl';
import { MACRO, globeTone, hash3, liftJs, macroAt, macroFade, noise3, patchFrame, toneJs, tonedColour } from './groundtone';
import { liftGround } from './grounddetail';
import { groundCover } from '../sim/groundcover';
import { SOL } from '../sim/sol';

const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe('the broad tone (render/groundtone.ts)', () => {
  it('noise and hash stay in 0..1', () => {
    for (let k = 0; k < 2000; k++) {
      const x = (k * 37.17) % 9000, y = (k * 11.3) % 7000, z = k * 0.71;
      const h = hash3(Math.floor(x), Math.floor(y), Math.floor(z)), n = noise3(x, y, z);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
    }
  });

  it('varies the ground by roughly 10-25% in brightness about the map, with no bias, at every place on a world', () => {
    const R = 3389500;
    for (const [lat, lon] of [[1.5, 77.75], [-40, -120], [70, 10]]) {
      const f = patchFrame(lat, lon, R);
      let s = 0, s2 = 0, n = 0;
      for (let i = 0; i < 120; i++) for (let j = 0; j < 120; j++) {
        const x = (i - 60) * 200, y = (j - 60) * 200;
        const p = [0, 1, 2].map((c) => f.c[c] + f.e[c] * x + f.n[c] * y);
        const m = Math.hypot(p[0], p[1], p[2]);
        const t = macroAt([(p[0] / m) * R, (p[1] / m) * R, (p[2] / m) * R], 1);
        const k = lum(toneJs([0.3, 0.12, 0.06], t)) / lum([0.3, 0.12, 0.06]);
        s += k; s2 += k * k; n++;
      }
      const mean = s / n, sd = Math.sqrt(s2 / n - mean * mean);
      expect(Math.abs(mean - 1), `${lat} ${lon} mean`).toBeLessThan(0.08);
      expect(sd, `${lat} ${lon} spread`).toBeGreaterThan(0.08);
      expect(sd, `${lat} ${lon} spread`).toBeLessThan(0.3);
    }
  });

  it('is smooth (no seams) and gone from orbit (footprint past its largest scale)', () => {
    const p: [number, number, number] = [1234567.8, 2345678.9, 1700000.1];
    expect(Math.abs(macroAt(p, 1) - macroAt([p[0] + 0.5, p[1], p[2]], 1))).toBeLessThan(0.01);
    expect(macroAt(p, MACRO.scales[0])).toBe(0);
    expect(macroFade(MACRO.scales[2], 1)).toBe(1);
    expect(macroFade(MACRO.scales[0], 100)).toBe(0); // the largest octave gone by 100 m a pixel: nothing from orbit (Mars looked tiled)
    expect(macroFade(MACRO.scales[2], MACRO.scales[2])).toBe(0);
  });

  it('keeps the map\'s hue: no tone, no change; grey stays grey', () => {
    expect(toneJs([0.3, 0.12, 0.06], 0)).toEqual([0.3, 0.12, 0.06].map((v) => expect.closeTo(v, 12)));
    const g = toneJs([0.2, 0.2, 0.2], 0.8);
    expect(g[0]).toBeCloseTo(g[1], 12);
    expect(g[1]).toBeCloseTo(g[2], 12);
  });

  it('the patch\'s frame is the globe\'s sphere-local frame (render/worldrelief.ts globeJob)', () => {
    for (const [lat, lon] of [[1.5, 77.75], [-33, -170], [80, 45]]) {
      const f = patchFrame(lat, lon, 1);
      // globeJob: u = (lon + 180) / 360, x = -cos(2 pi u) sin(theta), y = cos(theta), z = sin(2 pi u) sin(theta), theta from the north pole.
      const ph = ((lon + 180) / 360) * 2 * Math.PI, th = ((90 - lat) * Math.PI) / 180;
      const g = [-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th)];
      f.u.forEach((v, i) => expect(v).toBeCloseTo(g[i], 12));
      // East and north are unit, square to up and to each other, and east is where the longitude grows.
      const d = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      expect(d(f.e, f.u)).toBeCloseTo(0, 12);
      expect(d(f.n, f.u)).toBeCloseTo(0, 12);
      expect(d(f.e, f.n)).toBeCloseTo(0, 12);
      const ph2 = ((lon + 180.001) / 360) * 2 * Math.PI;
      const g2 = [-Math.cos(ph2) * Math.sin(th), Math.cos(th), Math.sin(ph2) * Math.sin(th)];
      expect(d(f.e, [g2[0] - g[0], g2[1] - g[1], g2[2] - g[2]])).toBeGreaterThan(0);
    }
  });

  it('lifts only under a thick air, by the local mean: Mars keeps its map, Earth keeps its contrast', () => {
    const def = (id: string) => SOL.find((d) => d.id === id)!;
    expect(groundCover(def('mars'))).toBeNull(); // thin air: main.ts gives the floor only with a cover
    expect(liftJs([0.14, 0.05, 0.04], 0)).toBe(1);
    // Fairlead Strand's map, darkest and brightest texels near the base (linear): the old per-pixel floor made them one.
    const dark = [0.1, 0.045, 0.035] as const, bright = [0.3, 0.1, 0.075] as const;
    expect(lum(liftGround([...dark]))).toBeCloseTo(lum(liftGround([...bright])), 6);
    // Lifted by their shared local mean instead, they keep their ratio.
    const k = liftJs([0.14, 0.05, 0.04], 0.16);
    expect(k).toBeGreaterThan(1);
    expect(lum(bright.map((v) => v * k)) / lum(dark.map((v) => v * k))).toBeCloseTo(lum(bright) / lum(dark), 9);
    expect(liftJs([0.14, 0.05, 0.04], 0.16, 0)).toBe(1); // eye out of the air: as from orbit
  });

  for (const webgl of [false, true]) {
    it(`builds on a globe material (${webgl ? 'GLSL' : 'WGSL'})`, () => {
      const renderer: any = new THREE.WebGPURenderer({ forceWebGL: webgl, logarithmicDepthBuffer: true } as any);
      renderer._bindings = undefined;
      renderer.hasFeature = () => false;
      const sun = new THREE.PointLight(0xffffff, 3.2, 0, 0);
      const scene = new THREE.Scene();
      scene.add(sun);
      const camera = new THREE.PerspectiveCamera(50, 1.5, 0.5, 1e14);
      const m = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, specularIntensity: 0 });
      const tone = globeTone(3389500, 0.16);
      m.colorNode = tonedColour(tone, materialColor as any);
      tone.sync(m);
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 4), m);
      const b: any = renderer.backend.createNodeBuilder(mesh, renderer);
      b.scene = scene;
      b.camera = camera;
      b.material = m;
      b.lightsNode = renderer.lighting.getNode(scene, camera);
      b.lightsNode.setLights([sun]);
      b.build();
      expect(b.fragmentShader.length).toBeGreaterThan(1000);
    });
  }
});
