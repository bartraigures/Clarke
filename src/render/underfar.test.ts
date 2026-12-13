// Far from the well under the ice (owner's report, 2026-12-13: the Phorcys
// driven 2 km out from Ballast Well showed open space, Jupiter and a grey
// placeholder box): an eye 2 km, 20 km and 60 km out under Europa's ice counts
// as under the ice (sim/underice.ts) and gets the underwater scene with its
// ceiling patch, snow and the phorcys's own lamps, kept exact in float32
// (patches relative to their middle), the station and its lamps left out; and
// the space scene has no placeholder model for the phorcys or the bell.
import { describe, expect, it } from 'vitest';
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => null, addEventListener() {}, width: 1, height: 1 }), createElement: () => ({ getContext: () => null }) };
(globalThis as any).self = globalThis;
import * as THREE from 'three/webgpu';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { SOL } from '../sim/sol';
import { systemSites } from '../sim/worldground';
import { wellOf } from '../sim/well';
import { attitude, wellWater } from '../sim/hydro';
import { underIce } from '../sim/underice';
import { createUnderwater } from './underwater';

const site = systemSites({ defs: SOL }).find((x) => x.body === 'europa' && x.kind === 'well')!;
const def = SOL.find((x) => x.id === 'europa')!;
const w = wellOf(site, def, def.ocean!, SOL);
const env = wellWater(w, def);
/** Distance from the world's centre of a point of the well's (flat, tangent) frame. */
const radial = (p: { x: number; y: number; z: number }) => Math.hypot(p.x, p.y, w.groundRadius - w.shell + p.z);

describe('under the ice at any distance from the well', () => {
  for (const km of [2, 20, 60]) {
    it(`${km} km out: under the ice, underwater scene drawn round the eye, no station`, () => {
      const x = km * 1000 * 0.8, y = km * 1000 * 0.6;
      for (const depth of [50, 2174]) {
        const eye = { x, y, z: env.ceilingAt(x, y) - depth };
        expect(underIce(w, env, eye, radial(eye)), `${km} km, ${depth} m down`).toBe(true);
      }
      // Over the ice there, not.
      const over = { x, y, z: w.shell + 20 };
      expect(underIce(w, env, over, radial(over))).toBe(false);

      const eye = { x, y, z: env.ceilingAt(x, y) - 40 };
      const uw = createUnderwater(false);
      uw.setWell(w, env);
      uw.update({
        origin: new THREE.Vector3(-x, -y, -eye.z), q: new THREE.Quaternion(), eye,
        forward: new THREE.Vector3(1, 0, 0.3).normalize(), up: new THREE.Vector3(0, 0, 1),
        smack: { p: { x: x + 20, y, z: eye.z - 5 }, q: attitude(90, 0) }, bell: null, t: 1000, vel: { x: 0, y: 0, z: 0 }, subject: 30, pixel: 1e-3,
      });
      const ceiling = uw.scene.getObjectByName('ice-ceiling') as THREE.Mesh;
      expect(ceiling.visible).toBe(true);
      expect(uw.stats.ceilingTris).toBeGreaterThan(20000);
      expect(uw.stats.icicles).toBeGreaterThan(20);
      // Vertices relative to the patch's middle (float32 exact far out); the patch round the eye.
      const pos = ceiling.geometry.getAttribute('position');
      let big = 0;
      for (let i = 0; i < pos.count; i++) big = Math.max(big, Math.abs(pos.getX(i)), Math.abs(pos.getY(i)));
      expect(big).toBeLessThan(200);
      expect(Math.hypot(ceiling.position.x - x, ceiling.position.y - y)).toBeLessThan(30);
      expect(Math.hypot(uw.scene.getObjectByName('icicles')!.position.x - x, uw.scene.getObjectByName('icicles')!.position.y - y)).toBeLessThan(30);
      // The snow sits at the eye.
      const snow = uw.beamScene.getObjectByName('marine-snow')!;
      expect(snow.position.x).toBeCloseTo(x, 6);
      // Her own lamps lit; the station's, the well foot's and the shaft's not in play; the station not drawn.
      expect(uw.stats.surface.some((c) => c.startsWith('smack'))).toBe(true);
      expect(uw.stats.surface.concat(uw.stats.ice).some((c) => /^(station|foot|shaft|hall)/.test(c))).toBe(false);
      expect(uw.scene.getObjectByName('smack')!.visible).toBe(true);
      const station = uw.scene.getObjectByName('station')!;
      expect(station.visible).toBe(false);
      // Nothing of the space scene: no box placeholder anywhere in the underwater scene.
      let boxes = 0;
      uw.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry?.type === 'BoxGeometry' && /placeholder/i.test(o.name)) boxes++; });
      expect(boxes).toBe(0);
    }, 60000);
  }

  it('far over the curving ground (600 km out) is not under the ice', () => {
    const p = { x: 600e3, y: 0, z: -5000 };
    expect(radial(p)).toBeGreaterThan(w.groundRadius);
    expect(underIce(w, env, p, radial(p))).toBe(false);
  });

  it('the phorcys and the bell have no placeholder model in the space scene (main.ts oceanView)', () => {
    const src = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('function oceanView('), src.indexOf('function dropOceanView('));
    expect(body.length).toBeGreaterThan(50);
    expect(body).not.toMatch(/BoxGeometry|THREE\.Mesh\(/);
    expect(src).not.toMatch(/Bell \(placeholder\)/);
  });
});
