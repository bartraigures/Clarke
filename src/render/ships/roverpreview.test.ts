// Software-rendered previews of the rovers (render/ships/rover.ts), both
// classes, near and far. Skipped unless SHIP_PREVIEW names an output folder:
//   SHIP_PREVIEW=art/previews npx vitest run src/render/ships/roverpreview.test.ts
// (the weave's holes are not cut here: the rasteriser draws the tyres solid).
import { describe, test } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { mkdirSync, writeFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { buildRover, poseRover, setRoverDetail } from './rover';
import { inspect, summary } from './shipcheck';
import { encodePNG, rasterise, type Shot } from './softraster';
import type { RoverClassId } from '../../sim/rover';

declare const process: { env: Record<string, string | undefined> };
const OUT = process.env.SHIP_PREVIEW;

type T3 = [number, number, number];
const shot = (eye: T3, target: T3, fov = 30, up: T3 = [0, 0, 1]): Shot => ({ eye, target, fov, up });

describe.skipIf(!OUT)('rover previews', () => {
  for (const cls of ['rover', 'heavy'] as RoverClassId[]) {
    test(cls, () => {
      mkdirSync(OUT!, { recursive: true });
      const views: Record<string, Shot> = {
        side: shot([0, 22, 2.2], [0, 0, 2]),
        front: shot([14, 11, 5], [0.5, 0, 1.8]),
        rear: shot([-14, -10, 6], [-0.5, 0, 2]),
        top: shot([0, 0, 24], [0, 0, 0], 30, [1, 0, 0]),
        wheel: shot([4.8, 4.6, 1.4], [3.1, 1.9, 0.9], 35),
        under: shot([2, 9, 0.6], [0, 0, 1.0], 40),
      };
      const m = buildRover(cls);
      setRoverDetail(m, 10);
      poseRover(m, { steer: 0.5, spin: 0.3, rise: [0.15, 0, -0.1, 0.05, 0, -0.2] });
      const wrap = new THREE.Group().add(m);
      let log = `near: ${summary(inspect(wrap))}\n`;
      for (const [v, s] of Object.entries(views)) writeFileSync(`${OUT}/rover-${cls}-${v}.png`, encodePNG(960, 600, rasterise(wrap, s, 960, 600)));
      setRoverDetail(m, 5000);
      log += `far: ${summary(inspect(wrap))}\n`;
      writeFileSync(`${OUT}/rover-${cls}-far-front.png`, encodePNG(960, 600, rasterise(wrap, views.front, 960, 600)));
      writeFileSync(`${OUT}/rover-${cls}.txt`, log);
    });
  }
});
