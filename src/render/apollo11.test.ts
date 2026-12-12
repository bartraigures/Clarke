// Headless checks on Tranquility Base's models (render/apollo11.ts): whole,
// light on draw calls, the right size, every piece on the measured ground
// (none floating, none buried), the ground disc and prints well formed. Set
// SITE_PREVIEW to a folder to also write software-rendered previews.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { heightMapGround } from '../sim/landings';
import { SOL } from '../sim/sol';
import { System } from '../sim/system';
import type { HeightMap } from '../sim/surface';
import { LM, OBJECTS, SITE_DISC, bootPrints, seat, siteFrameOn } from '../sim/apollo11';
import { buildDescentStage, buildObject, buildTranquility, groundOwnOf, pose, siteGroundJob } from './apollo11';
import { PRINT_TEX, printHeight, printPixels } from './grounddetail';
import { inspect, strays, summary } from './ships/shipcheck';
import { encodePNG, rasterise, type Shot } from './ships/softraster';

declare const process: { env: Record<string, string | undefined> };
const OUT = process.env.SITE_PREVIEW;

const sys = new System(SOL);
sys.update(3.1e8);
const moon = sys.get('moon');
const info = JSON.parse(readFileSync(new URL('../../public/textures/moon_height.json', import.meta.url), 'utf8'));
const bin = readFileSync(new URL('../../public/textures/moon_height.bin', import.meta.url));
const MAP: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
const GROUND = heightMapGround(moon.def, MAP);
const { groundZ } = siteFrameOn(GROUND);

/** How far each object's lowest point is above the ground under it, and its deepest point below the ground (m). */
function contact(o: THREE.Object3D): { lowest: number; deepest: number } {
  o.updateMatrixWorld(true);
  let lowest = Infinity, deepest = Infinity;
  const v = new THREE.Vector3();
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh) return;
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 1) {
      v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
      const h = v.z - groundZ(v.x, v.y);
      lowest = Math.min(lowest, h);
      deepest = Math.min(deepest, h);
    }
  });
  return { lowest, deepest };
}

describe("Eagle's descent stage", () => {
  const g = buildDescentStage();
  const r = inspect(new THREE.Group().add(g));
  it('is whole and keeps its size: 9.4 m over the pads, 3.2 m to the deck', () => {
    expect(r.nan).toBe(0);
    expect(r.degenerate).toBe(0);
    expect(strays(r, r.box, 1)).toEqual([]);
    const s = r.box.getSize(new THREE.Vector3());
    expect(s.x).toBeGreaterThan(2 * LM.padRadius + 0.6); // the ladder's pad and the probe opposite
    expect(s.z).toBeGreaterThan(3.1);
    expect(s.z).toBeLessThan(3.8);
    expect(r.box.min.z).toBeGreaterThan(-0.01);
  });
  it('merges to a few draw calls', () => {
    const site = buildTranquility(groundZ);
    let calls = 0;
    site.large.traverse((m) => { if ((m as THREE.Mesh).isMesh) calls++; });
    site.small.traverse((m) => { if ((m as THREE.Mesh).isMesh) calls++; });
    expect(calls).toBeLessThanOrEqual(36);
    const tri = inspect(new THREE.Group().add(site.large, site.small)).triangles;
    expect(tri).toBeLessThan(120000);
  });
});

describe('everything at Tranquility Base sits on the ground', () => {
  for (const obj of OBJECTS) {
    it(`${obj.id}: touching the ground, not buried`, () => {
      const p = seat(obj, groundZ, obj.kind === 'descent-stage' ? LM.padSink : 0);
      const m = buildObject(obj, groundOwnOf(p, groundZ));
      pose(m, p);
      const c = contact(m);
      // Touching: its lowest point within a few cm of the ground (the staff's foot is in it, 12 cm).
      if (obj.kind === 'swc-staff') expect(c.lowest).toBeCloseTo(-0.12, 1);
      else expect(Math.abs(c.lowest)).toBeLessThan(obj.kind === 'descent-stage' ? 0.06 : 0.04);
      // Not buried, but for the footpads pressed in and the staff's foot in the ground.
      if (obj.kind !== 'swc-staff') expect(c.deepest).toBeGreaterThan(-0.06);
    });
  }
});

describe('the ground disc', () => {
  it('is the physics ground, with Little West in it, and carries the prints', () => {
    const job = siteGroundJob(GROUND, new THREE.MeshBasicMaterial());
    let s = job.next();
    while (!s.done) s = job.next();
    const sg = s.value;
    const pos = sg.mesh.geometry.attributes.position;
    expect(pos.count).toBeGreaterThan(30000);
    expect(pos.count).toBeLessThan(40000);
    let lo = Infinity, hi = -Infinity, nan = 0;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      if (!Number.isFinite(z)) nan++;
      lo = Math.min(lo, z); hi = Math.max(hi, z);
      expect(Math.hypot(pos.getX(i), pos.getY(i))).toBeLessThan(SITE_DISC + 2.6);
    }
    expect(nan).toBe(0);
    // Little West's floor is the lowest ground in the disc, some 4 m under its surroundings.
    expect(hi - lo).toBeGreaterThan(3.5);
    expect(sg.prints.geometry.attributes.position.count).toBe(4 * bootPrints().length);
  });
});

describe('the boot print texture', () => {
  it('is a sole pressed 2-3 cm in, with a rim, nothing outside, and its mips keep the coverage', () => {
    expect(printHeight(0.5, 0.5).h).toBeLessThan(-0.019);
    expect(printHeight(0.5, 0.5).h).toBeGreaterThan(-0.03);
    expect(printHeight(0.02, 0.5).h).toBe(0);
    expect(printHeight(0.5, 0.02).edge).toBe(0);
    const lv = printPixels();
    expect(lv[0].width).toBe(PRINT_TEX.w);
    expect(lv[lv.length - 1].width).toBe(1);
    const at = (i: number, j: number, c: number) => lv[0].data[4 * (j * PRINT_TEX.w + i) + c];
    expect(at(64, 32, 3)).toBe(255);
    expect(at(1, 1, 3)).toBe(0);
    expect(at(1, 1, 0)).toBe(128); // flat outside
    // Symmetric across the sole (the shader need not mirror it for the left foot).
    for (const i of [20, 64, 100]) expect(Math.abs(at(i, 10, 3) - at(i, PRINT_TEX.h - 11, 3))).toBeLessThanOrEqual(1);
  });
});

const shot = (eye: [number, number, number], target: [number, number, number], fov = 35): Shot => ({ eye, target, fov, up: [0, 0, 1] });
describe.skipIf(!OUT)('previews', () => {
  it('writes them', () => {
    mkdirSync(OUT!, { recursive: true });
    const lm = new THREE.Group().add(buildDescentStage());
    writeFileSync(`${OUT}/eagle.txt`, summary(inspect(lm)) + '\n');
    const views: Record<string, Shot> = {
      front: shot([12, 3, 2.5], [0, 0, 1.6]),
      quarter: shot([8, -8, 4], [0, 0, 1.4]),
      seq: shot([-8, 7, 3], [0, 0, 1.4]),
      ladder: shot([6.5, 1.0, 1.8], [3.3, 0, 1.5], 40),
      top: shot([0.5, 0.5, 14], [0, 0, 0], 50),
    };
    for (const [v, s] of Object.entries(views)) writeFileSync(`${OUT}/eagle-${v}.png`, encodePNG(960, 600, rasterise(lm, s, 960, 600)));
    for (const kind of ['flag', 'psep', 'lrrr', 'tv', 'plss', 'overshoe', 'alscc'] as const) {
      const obj = OBJECTS.find((o) => o.kind === kind)!;
      const g = new THREE.Group().add(buildObject({ ...obj, x: 0, y: 0 }));
      const b = new THREE.Box3().setFromObject(g), c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length();
      writeFileSync(`${OUT}/${kind}.png`, encodePNG(640, 400, rasterise(g, shot([c.x + r * 0.9, c.y - r * 0.9, c.z + r * 0.7], [c.x, c.y, c.z]), 640, 400)));
    }
  });
});
