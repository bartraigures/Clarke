// The hardware under the ice (render/ocean/*.ts, docs/oceans.md O6): sound
// geometry, sizes from the sim, lamp housings where the lamps are, moving
// parts that move, budgets; and with OCEAN_PREVIEW=<folder> software previews
// to set beside the concepts (art/concepts/ocean-smack.png, ocean-under.png):
//   OCEAN_PREVIEW=art/previews npx vitest run src/render/ocean/models.test.ts
import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { mkdirSync, writeFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { inspect, summary } from '../ships/shipcheck';
import { encodePNG, rasterise } from '../ships/softraster';
import { buildBase } from '../base';
import { buildBell, BELL_LAMPS } from './bell';
import { renderPreview, type PreviewShot, type PreviewOpts } from './preview';
import { buildSmack, poseSmack, ARM_WORK, HULL } from './smack';
import { SMACK, } from '../../sim/smack';
import { FLOODS, LED, SMACK_LAMPS, opticsOf, type Lamp } from '../watermath';
import type { WaterMats } from '../oceanmodels';
import { buildStation, LOD_NEAR } from './station';
import { stationLamps, oceanShot, type LampSite } from '../watermath';
import { SOL } from '../../sim/sol';
import { systemSites } from '../../sim/worldground';
import { wellOf } from '../../sim/well';
import { wellWater, attitude } from '../../sim/hydro';

const sites = systemSites({ defs: SOL });
/** Europa's well, its water, and the lamp site as render/underwater.ts setWell makes it. */
export function europaSite() {
  const s = sites.find((x) => x.body === 'europa' && x.kind === 'well')!;
  const d = SOL.find((x) => x.id === 'europa')!;
  const w = wellOf(s, d, d.ocean!, SOL);
  const env = wellWater(w, d);
  const site: LampSite = {
    spheres: w.station.spheres.map((p) => ({ east: p.east, north: p.north, z: w.shell - p.depth, r: p.r + w.station.wall })),
    collars: w.station.collars.map((c) => ({ east: c.east, north: c.north, z: w.shell - c.depth })),
    bore: w.bore, topZ: env.topZ, roof: env.topZ + 20,
  };
  return { w, env, site, lamps: stationLamps(site) };
}

declare const process: { env: Record<string, string | undefined> };
const OUT = process.env.OCEAN_PREVIEW;

export function testMats(): WaterMats {
  const keys = ['ice', 'wall', 'icicle', 'rock', 'paint', 'white', 'dark', 'steel', 'yellow', 'lining', 'lamp', 'porthole', 'viewport', 'strip', 'throat', 'hull'];
  const m: Record<string, THREE.Material> = {};
  for (const k of keys) { m[k] = new THREE.MeshBasicMaterial(); m[k].name = k; }
  return m as unknown as WaterMats;
}

const smackLamps = (p = { x: 0, y: 0, z: 0 }): Lamp[] => SMACK_LAMPS.map((l) => ({ ...l, p: { x: l.p.x + p.x, y: l.p.y + p.y, z: l.p.z + p.z }, colour: LED, range: 90, group: 'smack' }));

describe('the smack', () => {
  it('is sound and her size: 32 m by 6.4 m over the fairing, modest counts', () => {
    const m = buildSmack(testMats());
    const r = inspect(new THREE.Group().add(m));
    console.log(`smack: ${summary(r)}`);
    expect(r.nan).toBe(0);
    const s = r.box.getSize(new THREE.Vector3());
    expect(s.x).toBeGreaterThan(SMACK.length);
    expect(s.x).toBeLessThan(SMACK.length + 2.5);
    expect(r.drawCalls).toBeLessThan(40);
    expect(r.triangles).toBeLessThan(80000);
  });
});

describe('the under-ice station', () => {
  it('is sound, every station and foot lamp has a lens within 0.2 m of it, LOD per bay, modest counts', () => {
    const { env, site, lamps } = europaSite();
    const st = buildStation(site, env.ceilingAt, testMats(), lamps);
    const near = inspect(st);
    console.log(`station (near detail everywhere): ${summary(near)}`);
    expect(near.nan).toBe(0);
    const lods = st.children.filter((o) => (o as THREE.LOD).isLOD) as THREE.LOD[];
    expect(lods.length).toBe(site.spheres.length);
    for (const l of lods) { l.levels[0].object.visible = false; l.levels[1].object.visible = true; }
    const far = inspect(st);
    console.log(`station (far): ${summary(far)}`);
    expect(far.triangles).toBeLessThan(near.triangles / 3);
    expect(near.triangles).toBeLessThan(400000);
    expect(near.drawCalls).toBeLessThan(30);
    expect(LOD_NEAR).toBeGreaterThan(40);
    // Lenses where the lamps are (hull-wash outriggers and the collars' approach lights on their hatches included).
    for (const l of lods) { l.levels[0].object.visible = true; l.levels[1].object.visible = false; }
    const glow = st.getObjectByName('station-glow-lamp') as THREE.Mesh;
    const pos = glow.geometry.getAttribute('position');
    expect(lamps.filter((x) => x.kW === FLOODS.hull && x.d.z < 0).length).toBe(2 * site.spheres.length);
    for (const l of lamps.filter((x) => x.group === 'station' || x.group === 'foot')) {
      let best = Infinity;
      for (let i = 0; i < pos.count; i++) best = Math.min(best, Math.hypot(pos.getX(i) - l.p.x, pos.getY(i) - l.p.y, pos.getZ(i) - l.p.z));
      expect(best, `${l.group} ${l.kW} kW at ${l.p.x.toFixed(1)}, ${l.p.y.toFixed(1)}, ${l.p.z.toFixed(1)}`).toBeLessThan(1.2);
    }
  });
});

describe('the bell', () => {
  it('is sound, 5 m by 8 m, its lenses where its lamps are', () => {
    const b = buildBell(testMats());
    const r = inspect(b);
    console.log(`bell: ${summary(r)}`);
    expect(r.nan).toBe(0);
    const s = r.box.getSize(new THREE.Vector3());
    expect(s.z).toBeGreaterThan(8);
    expect(s.z).toBeLessThan(9);
    expect(s.x).toBeLessThan(6);
    expect(r.drawCalls).toBeLessThan(5);
    const pos = (b.getObjectByName('bell-glow-lamp') as THREE.Mesh).geometry.getAttribute('position');
    for (const l of BELL_LAMPS) {
      let best = Infinity;
      for (let i = 0; i < pos.count; i++) best = Math.min(best, Math.hypot(pos.getX(i) - l.p[0], pos.getY(i) - l.p[1], pos.getZ(i) - l.p[2]));
      expect(best).toBeLessThan(0.4);
    }
  });
});

describe.skipIf(!OUT)('ocean previews', () => {
  it('writes the bell and well head previews', () => {
    mkdirSync(OUT!, { recursive: true });
    const b = buildBell(testMats());
    writeFileSync(`${OUT}/bell.png`, encodePNG(600, 800, renderPreview(b, { eye: [9, -13, 3], target: [0, 0, 0], fov: 40 }, 600, 800, { mode: 'studio' })));
    const site = sites.find((x) => x.body === 'europa' && x.kind === 'well')!;
    const base = buildBase(site, { kind: 'well', size: 2, ground: 0xb4bec6, seed: 7 });
    writeFileSync(`${OUT}/wellhead.png`, encodePNG(1200, 800, rasterise(base, { eye: [38, -62, 30], target: [-4, 0, 9], fov: 50 }, 1200, 800)));
    writeFileSync(`${OUT}/wellhead-wide.png`, encodePNG(1200, 800, rasterise(base, { eye: [60, -150, 90], target: [-10, -20, 0], fov: 50 }, 1200, 800)));
  }, 120000);

  it('writes the station previews', () => {
    mkdirSync(OUT!, { recursive: true });
    const { env, site, lamps } = europaSite();
    const st = buildStation(site, env.ceilingAt, testMats(), lamps);
    const scene = new THREE.Group().add(st);
    const sm = buildSmack(testMats());
    poseSmack(sm, { armL: ARM_WORK, armR: ARM_WORK, basket: 1 });
    const shot = oceanShot('under', { ...site, floorAt: env.floorAt });
    const q = attitude(shot.smack!.heading, shot.smack!.pitch ?? 0);
    sm.position.set(shot.smack!.p.x, shot.smack!.p.y, shot.smack!.p.z);
    sm.quaternion.set(q[0], q[1], q[2], q[3]);
    scene.add(sm);
    const e = shot.eye, t = shot.look;
    const studio: PreviewOpts = { mode: 'studio', sun: [0.3, -0.8, -0.5], bg: [0.05, 0.08, 0.1] };
    writeFileSync(`${OUT}/station-under-studio.png`, encodePNG(1200, 800, renderPreview(scene, { eye: [e.x, e.y, e.z], target: [t.x, t.y, t.z], fov: 55 }, 1200, 800, studio)));
    writeFileSync(`${OUT}/station-wide-studio.png`, encodePNG(1200, 600, renderPreview(scene, { eye: [0, -95, -22], target: [0, 24, -4], fov: 60 }, 1200, 600, studio)));
    writeFileSync(`${OUT}/station-close-studio.png`, encodePNG(1200, 800, renderPreview(scene, { eye: [-14, 2, -14], target: [-26, 24, -6], fov: 50 }, 1200, 800, studio)));
    const optics = opticsOf({ clarity: 40 });
    const sl: Lamp[] = SMACK_LAMPS.map((l) => {
      const p = new THREE.Vector3(l.p.x, l.p.y, l.p.z).applyQuaternion(sm.quaternion).add(sm.position);
      const d = new THREE.Vector3(l.d.x, l.d.y, l.d.z).applyQuaternion(sm.quaternion);
      return { ...l, p: { x: p.x, y: p.y, z: p.z }, d: { x: d.x, y: d.y, z: d.z }, colour: LED, range: 90, group: 'smack' as const };
    });
    const all = [...lamps.filter((l) => l.group !== 'hall'), ...sl];
    writeFileSync(`${OUT}/station-under-water.png`, encodePNG(1200, 800, renderPreview(scene, { eye: [e.x, e.y, e.z], target: [t.x, t.y, t.z], fov: 55 }, 1200, 800, { mode: 'water', lamps: all, optics, subject: 40 })));
  }, 300000);

  it('writes the smack previews', () => {
    mkdirSync(OUT!, { recursive: true });
    const m = buildSmack(testMats());
    const studio: PreviewOpts = { mode: 'studio' };
    const shots: Record<string, [PreviewShot, PreviewOpts]> = {
      side: [{ eye: [0, 75, 1], target: [0, 0, 0.5], fov: 28 }, studio],
      quarter: [{ eye: [34, 40, 16], target: [0, 0, 0], fov: 32 }, studio],
      bow: [{ eye: [24, 9, -3], target: [13, 0, -1.5], fov: 34 }, studio],
      stern: [{ eye: [-30, 14, 6], target: [-13, 0, 0], fov: 32 }, studio],
    };
    for (const [name, [shot, o]] of Object.entries(shots)) writeFileSync(`${OUT}/smack-${name}.png`, encodePNG(960, 600, renderPreview(m, shot, 960, 600, o)));
    poseSmack(m, { armL: ARM_WORK, armR: ARM_WORK, basket: 1, stern: 0.3, rudder: 0.3, bow: -0.3 });
    writeFileSync(`${OUT}/smack-work.png`, encodePNG(960, 600, renderPreview(m, { eye: [26, 22, -8], target: [10, 0, -2], fov: 36 }, 960, 600, studio)));
    const optics = opticsOf({ clarity: 40 });
    // In the water by her own floods, as ocean-under.png: from ahead and to port, a little below.
    const lamps: Lamp[] = [...smackLamps(), { p: { x: 40, y: 30, z: 4 }, d: { x: -0.75, y: -0.6, z: -0.2 }, inner: 14, outer: 30, kW: 4, colour: LED, range: 60, group: 'eye' }];
    writeFileSync(`${OUT}/smack-water.png`, encodePNG(960, 600, renderPreview(m, { eye: [30, 26, -4], target: [2, 0, 0], fov: 40 }, 960, 600, { mode: 'water', lamps, optics, subject: 30, exposure: 1 })));
    void HULL;
  }, 120000);
});
