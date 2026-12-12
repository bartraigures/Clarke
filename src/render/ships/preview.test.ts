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
import { buildAirLander, previewTiles, setFins, setLighterLegs } from './airlander';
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
    setFins(l, Number(process.env.SHIP_PREVIEW_FINS ?? 0), Number(process.env.SHIP_PREVIEW_FINS ?? 0));
    shots('lighter', l, {
      // Standing: x is up. The shield faces -Z, the lee (windows, doors) +Z, the fins stick out along Y.
      front: shot([4, 0, -150], [4, 0, 0], 30, [1, 0, 0]),
      side: shot([4, 150, 0], [4, 0, 0], 30, [1, 0, 0]),
      quarter: shot([20, 95, -110], [3, 0, 0], 30, [1, 0, 0]),
      lee: shot([25, -70, 110], [3, 0, 0], 30, [1, 0, 0]),
      nose: shot([34, 12, 22], [25, 0, 1], 40, [1, 0, 0]),
      base: shot([-38, 20, -24], [-19, 0, 0], 40, [1, 0, 0]),
      tiles: shot([0, 6, -16], [0, 2, -4], 40, [1, 0, 0]),
    });
  });
});
