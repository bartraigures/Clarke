// Software-rendered previews of the NPC-only ships (brig, transport, sloop,
// cutter), several variants each, near and far. Skipped unless SHIP_PREVIEW
// names an output folder:
//   SHIP_PREVIEW=art/previews npx vitest run src/render/ships/npcpreview.test.ts
// SHIP_PREVIEW_ONLY=brig,cutter limits the classes.
import { describe, test } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { mkdirSync, writeFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { buildNpcModel, NPC_MODEL_CLASSES } from './npcmodels';
import { inspect, summary } from './shipcheck';
import { encodePNG, rasterise, type Shot } from './softraster';
import { NPC_CLASSES } from '../../sim/npcclass';

declare const process: { env: Record<string, string | undefined> };
const OUT = process.env.SHIP_PREVIEW;
const ONLY = process.env.SHIP_PREVIEW_ONLY;
const SEEDS = (process.env.SHIP_PREVIEW_SEEDS ?? '1,2,3').split(',').map(Number);

type T3 = [number, number, number];
const shot = (eye: T3, target: T3, fov = 30, up: T3 = [0, 0, 1]): Shot => ({ eye, target, fov, up });

describe.skipIf(!OUT)('NPC ship previews', () => {
  for (const cls of NPC_MODEL_CLASSES) {
    test(cls, () => {
      if (ONLY && !ONLY.split(',').includes(cls)) return;
      mkdirSync(OUT!, { recursive: true });
      const L = NPC_CLASSES[cls].length;
      const views: Record<string, Shot> = {
        side: shot([0, 2.2 * L, 0.05 * L], [0, 0, 0]),
        top: shot([0, 0, 2.2 * L], [0, 0, 0], 30, [1, 0, 0]),
        front: shot([1.1 * L, 1.0 * L, 0.6 * L], [0, 0, 0]),
        rear: shot([-1.2 * L, -0.9 * L, 0.5 * L], [0, 0, 0]),
        bow: shot([0.75 * L, 0.35 * L, 0.2 * L], [0.3 * L, 0, 0], 40),
      };
      let log = '';
      for (const seed of SEEDS) {
        const m = buildNpcModel(cls, seed);
        const wrap = new THREE.Group().add(m);
        log += `seed ${seed} ${m.userData.npc.variant}: ${summary(inspect(wrap))}\n`;
        for (const [v, s] of Object.entries(views)) writeFileSync(`${OUT}/${cls}-${seed}-${v}.png`, encodePNG(960, 600, rasterise(wrap, s, 960, 600)));
        if (seed === SEEDS[0]) {
          m.getObjectByName('npc-near')!.visible = false;
          m.getObjectByName('npc-far')!.visible = true;
          log += `far: ${summary(inspect(wrap))}\n`;
          writeFileSync(`${OUT}/${cls}-far-front.png`, encodePNG(960, 600, rasterise(wrap, views.front, 960, 600)));
        }
      }
      writeFileSync(`${OUT}/${cls}.txt`, log);
    });
  }
});
