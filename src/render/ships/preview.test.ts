// Software-rendered previews of the ships, for checking a model without a
// GPU. Skipped unless SHIP_PREVIEW names an output folder:
//   SHIP_PREVIEW=scratch/png npx vitest run src/render/ships/preview.test.ts
// writes <ship>-<view>.png (one-sided back faces show magenta) and a report.
import { describe, test } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { mkdirSync, writeFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { buildPacket } from './packet';
import { buildTug, setGrapple } from './tug';
import { buildLander, buildLandingLegs, setLegDeploy } from './lander';
import { buildAirLander, buildTender, previewTiles, setEngineCovers, setFlaps, setLighterLegs } from './airlander';
import { buildBarque } from './barque';
import { buildWhaler } from './whaler';
import { buildPrivateer } from './privateer';
import { buildLugger } from './lugger';
import { setArms } from './raiderkit';
import { buildPacketArms } from './packetarms';
import { hardpointsOf, armForMount } from '../../sim/arms';
import { BARQUE_CRADLES, slotOrigin } from '../../sim/cradles';
import { SHIP_CLASSES } from '../../sim/shipclass';
import { inspect, summary } from './shipcheck';
import { encodePNG, rasterise, type Shot } from './softraster';

declare const process: { env: Record<string, string | undefined> };
const OUT = process.env.SHIP_PREVIEW;
const ONLY = process.env.SHIP_PREVIEW_ONLY; // e.g. "packet" or "tug"

type T3 = [number, number, number];
function shots(name: string, o: THREE.Object3D, views: Record<string, Shot>) {
  if (ONLY && !ONLY.split(',').includes(name)) return;
  const wrap = new THREE.Group().add(o);
  writeFileSync(`${OUT}/${name}.txt`, summary(inspect(wrap)) + '\n');
  for (const [v, s] of Object.entries(views)) {
    writeFileSync(`${OUT}/${name}-${v}.png`, encodePNG(960, 600, rasterise(wrap, s, 960, 600)));
  }
}
const shot = (eye: T3, target: T3, fov = 30, up: T3 = [0, 0, 1]): Shot => ({ eye, target, fov, up });

describe.skipIf(!OUT)('ship previews', () => {
  test('packet', () => {
    mkdirSync(OUT!, { recursive: true });
    const p = buildPacket({ numeral: '27' });
    const legs = buildLandingLegs();
    setLegDeploy(legs, Number(process.env.SHIP_PREVIEW_LEGS ?? 1));
    p.add(legs);
    shots('packet', p, {
      side: shot([0, 260, 15], [0, 0, 0]),
      front: shot([150, 150, 90], [0, 0, 0]),
      rear: shot([-170, -120, -60], [-5, 0, 0]),
      nose: shot([78, 20, 4], [54, 0, -4], 35),
      stern: shot([-85, 35, 22], [-50, 0, 0], 40),
      flank: shot([30, 40, 2], [20, 10, -1], 40),
      top: shot([0, 0, 280], [0, 0, 0], 30, [1, 0, 0]),
      pods: shot([-15, 30, 5], [-20, 13, -2], 40),
    });
  });
  test('tug', () => {
    mkdirSync(OUT!, { recursive: true });
    const t = buildTug();
    setGrapple(t, Number(process.env.SHIP_PREVIEW_GRAPPLE ?? 0.5));
    shots('tug', t, {
      side: shot([0, 100, 10], [0, 0, 0]),
      front: shot([60, 45, 35], [0, 0, 0]),
      rear: shot([-60, -40, 25], [0, 0, 0]),
      top: shot([0, 0, 100], [0, 0, 0], 30, [1, 0, 0]),
      crew: shot([18, 12, 6], [3.5, 0, 0], 40),
      bow: shot([35, 10, 6], [16, 0, 0], 40),
    });
  });
  test('lander', () => {
    mkdirSync(OUT!, { recursive: true });
    shots('lander', buildLander(), {
      side: shot([3, 75, 0], [3, 0, 0], 30, [1, 0, 0]),
      high: shot([40, 35, 30], [3, 0, 0], 30, [1, 0, 0]),
      low: shot([-25, 30, -35], [0, 0, 0], 30, [1, 0, 0]),
      hatch: shot([2, 5, 20], [0, 0, 4], 40, [1, 0, 0]),
      feet: shot([-8, 18, 14], [-9, 8, 6], 40, [1, 0, 0]),
    });
  });
  test('lighter', () => {
    mkdirSync(OUT!, { recursive: true });
    previewTiles();
    const l = buildAirLander();
    setLighterLegs(l, Number(process.env.SHIP_PREVIEW_LEGS ?? 1));
    setFlaps(l, Number(process.env.SHIP_PREVIEW_FLAPS ?? 0));
    setEngineCovers(l, process.env.SHIP_PREVIEW_COVERS === '1');
    shots('lighter', l, {
      // Standing: x is up. The labels and the crew windows face +Z.
      front: shot([8, 0, 110], [6, 0, 0], 30, [1, 0, 0]),
      quarter: shot([24, 70, 80], [6, 0, 0], 30, [1, 0, 0]),
      low: shot([-8, 40, 60], [2, 0, 0], 34, [1, 0, 0]),
      top: shot([38, 14, 22], [24, 0, 2], 40, [1, 0, 0]),
      base: shot([-40, 16, 24], [-12, 0, 0], 40, [1, 0, 0]),
      bay: shot([16, 6, 22], [13, 0, 4], 40, [1, 0, 0]),
    });
  });
  test('tender', () => {
    mkdirSync(OUT!, { recursive: true });
    previewTiles();
    const t = buildTender();
    setLighterLegs(t, Number(process.env.SHIP_PREVIEW_LEGS ?? 1));
    setFlaps(t, Number(process.env.SHIP_PREVIEW_FLAPS ?? 0));
    setEngineCovers(t, process.env.SHIP_PREVIEW_COVERS === '1');
    // The Lighter's shots at 1.5 times the distance (she is the same drawing half as big again).
    shots('tender', t, {
      front: shot([12, 0, 165], [9, 0, 0], 30, [1, 0, 0]),
      quarter: shot([36, 105, 120], [9, 0, 0], 30, [1, 0, 0]),
      low: shot([-12, 60, 90], [3, 0, 0], 34, [1, 0, 0]),
      top: shot([57, 21, 33], [36, 0, 3], 40, [1, 0, 0]),
      base: shot([-60, 24, 36], [-18, 0, 0], 40, [1, 0, 0]),
      bay: shot([24, 9, 33], [19.5, 0, 6], 40, [1, 0, 0]),
    });
  });
  test('tender and lighter', () => {
    mkdirSync(OUT!, { recursive: true });
    previewTiles();
    const t = buildTender(), l = buildAirLander();
    for (const m of [t, l]) setLighterLegs(m, 1);
    // Both standing on the same ground (feet at x = -foot), 45 m apart.
    t.position.set(0, -24, 0);
    l.position.set(15.5 - 23.25, 24, 0);
    const pair = new THREE.Group().add(t, l);
    shots('tender-lighter', pair, { side: shot([10, 0, 200], [8, 0, 0], 34, [1, 0, 0]), quarter: shot([60, 120, 150], [8, 0, 0], 30, [1, 0, 0]) });
  });
  test('barque', () => {
    mkdirSync(OUT!, { recursive: true });
    // With her landers on the cradles (in the game they are ships of their own, placed there by sim/fleet.ts ride).
    const b = buildBarque({ lod: false });
    const craft = process.env.SHIP_PREVIEW_CRAFT !== '0';
    const scene = new THREE.Group().add(b);
    if (craft) {
      BARQUE_CRADLES.forEach((slot, k) => {
        const cls = k === 1 ? 'lighter' : 'lander';
        const m = cls === 'lighter' ? buildAirLander() : buildLander();
        const o = slotOrigin(slot, SHIP_CLASSES[cls].port.pos);
        m.position.set(o.x, o.y, o.z);
        m.quaternion.set(slot.q[0], slot.q[1], slot.q[2], slot.q[3]);
        scene.add(m);
      });
    }
    shots('barque', scene, {
      side: shot([0, 420, 0], [0, 0, 0], 30),
      top: shot([0, 0, 420], [0, 0, 0], 30, [1, 0, 0]),
      hero: shot([-230, 190, 120], [0, 0, 5], 34),
      front: shot([230, -170, 90], [10, 0, 5], 34),
      bow: shot([110, -45, 30], [75, 0, 5], 40),
      stern: shot([-130, 50, 40], [-70, 0, 0], 40),
    });
  });
  test('whaler', () => {
    mkdirSync(OUT!, { recursive: true });
    shots('whaler', buildWhaler({ lod: false }), {
      side: shot([0, 640, 0], [0, 0, 0], 30),
      top: shot([0, 0, 640], [0, 0, 0], 30, [1, 0, 0]),
      front: shot([420, 0, 10], [100, 0, 0], 22),
      under: shot([150, 120, -140], [80, 0, -10], 34),
      quarter: shot([330, 250, 120], [20, 0, 0], 34),
      rear: shot([-330, -230, 110], [-40, 0, 0], 34),
      head: shot([250, 140, 50], [100, 0, 0], 36),
      headside: shot([95, 330, 4], [95, 0, 0], 26),
    });
    shots('whaler-open', buildWhaler({ lod: false, mouth: 1, radiators: 0 }), {
      front: shot([420, 0, -10], [100, 0, -5], 22),
      quarter: shot([330, 250, 60], [20, 0, -5], 34),
      mouth: shot([190, 60, -25], [110, 0, -6], 40),
      side: shot([0, 640, 0], [0, 0, 0], 30),
      headside: shot([95, 330, 4], [95, 0, -4], 26),
    });
  });
  // The armed ships: fully armed, or with SHIP_PREVIEW_ARMS=0 bare (empty mounts).
  const armAll = (cls: 'privateer' | 'lugger') =>
    process.env.SHIP_PREVIEW_ARMS === '0' ? {} : Object.fromEntries(hardpointsOf(cls).map((h) => [h.id, armForMount(h.kind).id]));
  test('privateer', () => {
    mkdirSync(OUT!, { recursive: true });
    const p = buildPrivateer({ lod: false });
    setArms(p, armAll('privateer'));
    shots('privateer', p, {
      side: shot([0, -240, 0], [0, 0, 0], 30),
      top: shot([0, 0, 240], [0, 0, 0], 30, [1, 0, 0]),
      hero: shot([62, -95, 42], [2, 0, 0], 40), // the render's view: bow to the right, from above and ahead
      rear: shot([-140, -90, 60], [-5, 0, 0], 34),
      bow: shot([75, -30, 18], [40, 0, 0], 40),
      waist: shot([8, 30, -22], [0, 0, -3], 45),
    });
  });
  test('lugger', () => {
    mkdirSync(OUT!, { recursive: true });
    const l = buildLugger({ lod: false });
    setArms(l, armAll('lugger'));
    shots('lugger', l, {
      side: shot([0, -160, 0], [0, 0, 0], 30),
      top: shot([0, 0, 160], [0, 0, 0], 30, [1, 0, 0]),
      hero: shot([26, -70, 22], [0, 0, 0], 40), // the render's view
      rear: shot([-95, -60, 40], [-3, 0, 0], 34),
      bow: shot([48, -22, 12], [24, 0, 0], 40),
    });
  });
  test('packet-armed', () => {
    mkdirSync(OUT!, { recursive: true });
    const p = buildPacket({ numeral: '27' });
    const a = buildPacketArms();
    p.add(a);
    setArms(p, { turret1: 'laser', clamp1: 'clamp' });
    shots('packet-armed', p, {
      side: shot([0, -260, 15], [0, 0, 0]),
      front: shot([150, -150, 90], [0, 0, 0]),
      nose: shot([85, -30, 10], [50, 0, -4], 40),
    });
  });
});
