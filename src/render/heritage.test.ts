// Headless checks on every heritage site's drawing (render/heritage.ts):
// every object's model whole and standing on the measured ground (none
// floating, none buried, staffs in it), the site merged to few draw calls,
// each ground disc well formed with its prints, unknown kinds drawn as a block
// and new kinds registrable. Set SITE_PREVIEW to a folder to also write
// software-rendered previews of the new models.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { heightMapGround } from '../sim/landings';
import { SOL } from '../sim/sol';
import { System } from '../sim/system';
import type { HeightMap } from '../sim/surface';
import { SITES } from '../sim/heritage';
import { seat } from '../sim/heritage/site';
import type { SiteObjectData } from '../sim/heritage/types';
import { groundOwnOf, pose } from './apollo11';
import { buildSiteHardware, buildSiteObject, modelBuilders, registerModel, siteGroundJob } from './heritage';
import { FLAG_TRANSMIT, buildSband, buildStandingFlag, flagPixels } from './heritagemodels';
import { inspect, strays } from './ships/shipcheck';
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

/** How far each object's lowest point is above the ground under it (m). */
function lowest(o: THREE.Object3D, groundZ: (x: number, y: number) => number): number {
  o.updateMatrixWorld(true);
  let low = Infinity;
  const v = new THREE.Vector3();
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh) return;
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
      low = Math.min(low, v.z - groundZ(v.x, v.y));
    }
  });
  return low;
}

/** Kinds whose foot goes into the ground: how deep, m. */
const IN_GROUND: Record<string, number> = { 'swc-staff': 0.12, 'flag-standing': 0.2, 'geophone-flag': 0.08 };

for (const site of SITES) {
  describe(`${site.name}: drawn`, () => {
    const { groundZ } = site.frameOn(GROUND);

    for (const obj of site.objects) {
      it(`${obj.id} (${obj.kind}): modelled, whole, touching the ground, not buried`, () => {
        expect(modelBuilders().has(obj.kind), `no model for ${obj.kind}`).toBe(true);
        const p = seat(obj, groundZ, obj.sink ?? 0);
        const m = buildSiteObject(obj, groundOwnOf(p, groundZ));
        const r = inspect(new THREE.Group().add(m.clone()));
        expect(r.nan).toBe(0);
        pose(m, p);
        const low = lowest(m, groundZ);
        const deep = (obj.lying ? 0 : IN_GROUND[obj.kind]) ?? 0;
        if (deep) expect(low).toBeCloseTo(-deep, 1);
        else {
          expect(low, obj.id).toBeLessThan(obj.kind === 'descent-stage' ? 0.06 : 0.045);
          // (A leaning descent stage's footpads, tilted with it, dip their rims a little.)
          expect(low, obj.id).toBeGreaterThan(obj.tilt ? -0.2 : -0.06);
        }
      });
    }

    it('merges to a few draw calls, and stays light', () => {
      const hw = buildSiteHardware(site, groundZ);
      let calls = 0;
      hw.large.traverse((m) => { if ((m as THREE.Mesh).isMesh) calls++; });
      hw.small.traverse((m) => { if ((m as THREE.Mesh).isMesh) calls++; });
      expect(calls).toBeLessThanOrEqual(40);
      const tri = inspect(new THREE.Group().add(hw.large, hw.small)).triangles;
      expect(tri).toBeLessThan(150000);
      expect(hw.poses.size).toBe(site.objects.length);
    });

    site.discs.forEach((d, i) => {
      it(`draws its ground disc "${d.name}" from the physics ground, with its prints`, () => {
        const job = siteGroundJob(site, i, GROUND, new THREE.MeshBasicMaterial());
        let s = job.next();
        while (!s.done) s = job.next();
        const sg = s.value;
        const pos = sg.mesh.geometry.attributes.position;
        expect(pos.count).toBeGreaterThan(Math.PI * d.radius * d.radius * 0.9);
        expect(pos.count).toBeLessThan(Math.PI * (d.radius + 2) ** 2 * 1.1);
        expect(sg.radius).toBe(d.radius);
        let nan = 0;
        for (let k = 0; k < pos.count; k++) if (!Number.isFinite(pos.getZ(k))) nan++;
        expect(nan).toBe(0);
        const inside = site.bootPrints().filter((p) => Math.hypot(p.x - d.x, p.y - d.y) < d.radius).length;
        expect(sg.prints.geometry.attributes.position.count).toBe(4 * inside);
        // Albedo near 1 (blast zone a little brighter, trodden ground and trails a little darker).
        const g = sg.mesh.geometry.attributes.ground;
        for (let k = 0; k < g.count; k += 97) {
          expect(g.getX(k)).toBeGreaterThan(0.75);
          expect(g.getX(k)).toBeLessThan(1.2);
        }
      });
    });
  });
}

describe('the standing flag and the S-band antenna', () => {
  it('has a 3 x 5 ft cloth, its top about 2.1 m up, two sheets lit on their own sides, matte, out of the shadow maps', () => {
    const g = buildStandingFlag();
    const cloth = g.children.filter((m) => ((m as THREE.Mesh).material as THREE.Material).name === 'flag-nylon') as THREE.Mesh[];
    expect(cloth.length).toBe(2);
    const n: number[] = [];
    for (const m of cloth) {
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!;
      expect(b.max.x - b.min.x).toBeCloseTo(1.48, 2);
      expect(b.max.z - b.min.z).toBeCloseTo(0.91, 2);
      expect(b.max.z).toBeGreaterThan(2.0);
      expect(b.max.z).toBeLessThan(2.2);
      const nn = m.geometry.attributes.normal;
      let sy = 0;
      for (let i = 0; i < nn.count; i++) sy += nn.getY(i);
      n.push(sy / nn.count);
    }
    expect(n[0] * n[1]).toBeLessThan(-0.5); // facing away from each other
    const mat = cloth[0].material as THREE.MeshStandardMaterial;
    expect(mat.roughness).toBeGreaterThan(0.9);
    expect(mat.metalness).toBe(0);
    expect(mat.userData.noShadow).toBe(true);
    // Backlit: the light through the cloth (an emissive term on the cloth's own colour), a modest share.
    expect((mat as unknown as { emissiveNode: unknown }).emissiveNode).toBeTruthy();
    expect(FLAG_TRANSMIT).toBeGreaterThanOrEqual(0.25);
    expect(FLAG_TRANSMIT).toBeLessThanOrEqual(0.35);
    const box = new THREE.Box3().setFromObject(g);
    expect(box.max.z).toBeLessThan(2.2);
    expect(box.max.x).toBeLessThan(1.6);
  });
  it('draws the flag in faded red, white and blue: blue canton at the hoist, red stripe at the top and foot', () => {
    const w = 256, h = 128, p = flagPixels(w, h);
    const px = (u: number, v: number) => { const k = 4 * (Math.floor(v * h) * w + Math.floor(u * w)); return [p[k], p[k + 1], p[k + 2]]; };
    const top = px(0.8, 0.99), foot = px(0.8, 0.01), canton = px(0.02, 0.95), second = px(0.8, 1 - 1.5 / 13);
    expect(top[0]).toBeGreaterThan(top[2] + 30);
    expect(foot[0]).toBeGreaterThan(foot[2] + 30);
    expect(canton[2]).toBeGreaterThan(canton[0] + 20);
    expect(second[0] - second[2]).toBeLessThan(15); // a white stripe
  });
  it('makes the S-band dish a see-through gold mesh lit on both faces', () => {
    let mesh: THREE.Material | null = null;
    buildSband().traverse((m) => { const mat = (m as THREE.Mesh).material as THREE.Material; if (mat?.name === 'sband-mesh') mesh = mat; });
    const m = mesh as unknown as THREE.MeshStandardMaterial;
    expect(m.transparent).toBe(true);
    expect(m.opacity).toBeLessThan(0.5);
    expect(m.side).toBe(THREE.DoubleSide);
    expect(m.metalness).toBeLessThan(0.3);
  });
});

describe('kinds', () => {
  const obj: SiteObjectData = { id: 'x', name: 'test', kind: 'not-yet-modelled', x: 0, y: 0, heading: 0, contacts: [[0.4, 0.3], [-0.4, -0.3]], source: 'test' };
  it('draws an unknown kind as a plain block the size of its contacts', () => {
    const g = buildSiteObject(obj);
    expect(g.name).toBe('placeholder');
    const b = new THREE.Box3().setFromObject(g);
    expect(b.max.x - b.min.x).toBeCloseTo(0.8, 2);
  });
  it('takes new kinds by registerModel', () => {
    registerModel('test-kind', () => Object.assign(new THREE.Group(), { name: 'registered' }));
    expect(buildSiteObject({ ...obj, kind: 'test-kind' }).name).toBe('registered');
    modelBuilders().delete('test-kind');
  });
});

const shot = (eye: [number, number, number], target: [number, number, number], fov = 35): Shot => ({ eye, target, fov, up: [0, 0, 1] });
describe.skipIf(!OUT)('previews', () => {
  it('writes them', () => {
    mkdirSync(OUT!, { recursive: true });
    const kinds = ['surveyor', 'alsep-central', 'rtg', 'pse', 'lsm', 'sws', 'side', 'mortar', 'met', 'sband', 'flag-standing', 'geophone-flag'];
    for (const kind of kinds) {
      const o = SITES.flatMap((s) => s.objects).find((q) => q.kind === kind)!;
      const g = new THREE.Group().add(buildSiteObject({ ...o, x: 0, y: 0, heading: 90 }));
      const b = new THREE.Box3().setFromObject(g), c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length();
      writeFileSync(`${OUT}/${kind}.png`, encodePNG(640, 400, rasterise(g, shot([c.x + r * 0.9, c.y - r * 0.9, c.z + r * 0.6], [c.x, c.y, c.z]), 640, 400)));
    }
    expect(strays).toBeDefined();
  });
});
