// The gig's model (render/ships/gig.ts): sound geometry, the planform the sim
// flies (sim/wing.ts GIG), moving parts that move the right way, and (with
// SHIP_PREVIEW=<folder>) software-rendered previews:
//   SHIP_PREVIEW=art/previews npx vitest run src/render/ships/gig.test.ts
import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { mkdirSync, writeFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { GIG } from '../../sim/wing';
import { buildGig, chordAt, elevonAngles, leX, planformArea, poseGig, skinZ, type GigPose } from './gig';
import { inspect, summary, eachTriangle } from './shipcheck';
import { encodePNG, rasterise, type Shot } from './softraster';
import { modelNozzles } from './nozzles';

declare const process: { env: Record<string, string | undefined> };
const OUT = process.env.SHIP_PREVIEW;
const rest: GigPose = { elevL: 0, elevR: 0, rudder: 0, tilt: 0, louvre: 0, gear: 1, spin: 0 };

/** Bounds of the named part's triangles in the model's frame. */
function boxOf(model: THREE.Object3D, name: string): THREE.Box3 {
  const box = new THREE.Box3();
  const part = model.getObjectByName(name)!;
  model.updateMatrixWorld(true);
  eachTriangle(part, (a, b, c) => {
    for (const v of [a, b, c]) box.expandByPoint(v.clone().applyMatrix4(part.matrixWorld).applyMatrix4(model.matrixWorld.clone().invert()));
  });
  return box;
}

describe('the gig model', () => {
  it('is sound: no NaN or degenerate triangles, about 26 m span, sensible counts', () => {
    const m = buildGig();
    const r = inspect(new THREE.Group().add(m));
    console.log(`gig: ${summary(r)}`);
    expect(r.nan).toBe(0);
    expect(r.degenerate).toBeLessThan(r.triangles * 0.002);
    const s = r.box.getSize(new THREE.Vector3());
    expect(s.y).toBeGreaterThan(25.9);
    expect(s.y).toBeLessThan(27.5);
    expect(s.x).toBeGreaterThan(16);
    expect(s.x).toBeLessThan(20);
    expect(r.drawCalls).toBeLessThan(60);
    expect(r.triangles).toBeLessThan(150000);
    // Wheels on the ground she stands on.
    expect(r.box.min.z).toBeCloseTo(-GIG.gearHeight, 1);
    expect(modelNozzles(m).length).toBe(8);
  });

  it('flies the planform the sim flies: the same area, span and centre of mass ahead of the mean quarter chord', () => {
    const S = planformArea();
    console.log(`planform ${S.toFixed(1)} m^2 (sim ${GIG.sref}), nose ${leX(0).toFixed(2)} m, root chord ${chordAt(0).toFixed(2)} m`);
    expect(Math.abs(S / GIG.sref - 1)).toBeLessThan(0.02);
    // Area-weighted quarter-chord point behind her centre of mass (positive static margin), within a metre of the sim's.
    let a = 0, mx = 0;
    for (let i = 0; i < 2000; i++) { const y = ((i + 0.5) / 2000) * 13, c = chordAt(y); a += c; mx += (leX(y) - c / 4) * c; }
    const xac = mx / a;
    console.log(`area-weighted quarter chord at x ${xac.toFixed(2)} m`);
    expect(xac).toBeLessThan(0);
    expect(xac).toBeGreaterThan(-1.5);
    // The skin is thick enough at the centre for a cabin.
    expect(skinZ(2, 0, true) - skinZ(2, 0, false)).toBeGreaterThan(2.6);
  });

  it('moving parts move the right way: elevons, rudders, pods, gear', () => {
    const m = buildGig();
    const te = (name: string) => boxOf(m, name);
    poseGig(m, rest);
    const eL0 = te('elevon-l'), rL0 = te('rudder-l'), p0 = te('pod-l'), g0 = te('gear-l');
    // Stick back (elevator +): both trailing edges up.
    const [l, r] = elevonAngles(1, 0);
    expect(l).toBeLessThan(0);
    expect(r).toBeLessThan(0);
    poseGig(m, { ...rest, elevL: 0.4, elevR: 0.4 });
    expect(te('elevon-l').min.z).toBeLessThan(eL0.min.z - 0.3); // trailing edge down
    expect(te('elevon-r').min.z).toBeLessThan(eL0.min.z - 0.3);
    // Roll right (aileron +): left trailing edge down, right up.
    const [al, ar] = elevonAngles(0, 1);
    expect(al).toBeGreaterThan(0);
    expect(ar).toBeLessThan(0);
    poseGig(m, { ...rest, rudder: 0.4 });
    expect(te('rudder-l').min.y).toBeLessThan(rL0.min.y - 0.1); // trailing edge to her right (-Y)
    poseGig(m, { ...rest, tilt: Math.PI / 2 });
    expect(te('pod-l').max.z).toBeGreaterThan(p0.max.z + 1.5);
    poseGig(m, { ...rest, gear: 0 });
    expect(m.getObjectByName('gear-l')!.visible).toBe(false);
    poseGig(m, { ...rest, gear: 0.5 });
    expect(te('gear-l').min.z).toBeGreaterThan(g0.min.z + 0.2);
    // Gear up: the folded legs stay inside the skin's depth.
    for (const n of ['gear-nose', 'gear-l', 'gear-r']) {
      poseGig(m, { ...rest, gear: 0.021 });
      const b = te(n);
      const c = b.getCenter(new THREE.Vector3());
      console.log(`${n} folded: bottom ${b.min.z.toFixed(2)} m, belly there ${skinZ(c.x, c.y, false).toFixed(2)} m`);
      expect(b.min.z).toBeGreaterThan(skinZ(c.x, c.y, false) - 0.25);
    }
  });
});

type T3 = [number, number, number];
const shot = (eye: T3, target: T3, fov = 30, up: T3 = [0, 0, 1]): Shot => ({ eye, target, fov, up });

describe.skipIf(!OUT)('gig previews', () => {
  it('renders', () => {
    mkdirSync(OUT!, { recursive: true });
    const views: Record<string, [Shot, Partial<GigPose>]> = {
      hero: [shot([30, 26, 16], [-1, 0, 0]), { gear: 0 }],
      front: [shot([60, 0, 3], [0, 0, 0], 28), {}],
      side: [shot([0, -60, 0.5], [-1, 0, -0.5], 22), {}],
      top: [shot([0, 0, 70], [-1, 0, 0], 26, [1, 0, 0]), {}],
      under: [shot([12, 30, -14], [-1, 0, -0.5]), {}],
      rear: [shot([-30, -22, 12], [-1, 0, 0]), { elevL: 0.35, elevR: -0.35, rudder: 0.3 }],
      hover: [shot([26, 24, 10], [-1, 0, 0]), { tilt: Math.PI / 2, louvre: 1, spin: 0.4 }],
      fan: [shot([3, 9, 9], [-1, 3.5, 0.6], 40), { tilt: Math.PI / 2, louvre: 1, spin: 0.4 }],
      nose: [shot([14, 6, 3.5], [3, 0, 0.6], 34), {}],
      fantop: [shot([-1.6, 3.15, 12], [-1.6, 3.15, 0], 16, [1, 0, 0]), { louvre: 1 }],
      fanshut: [shot([2, 5, 5], [-1.6, 3.15, 0.6], 30), {}],
    };
    const m = buildGig();
    const wrap = new THREE.Group().add(m);
    let log = `${summary(inspect(wrap))}\n`;
    for (const [v, [s, p]] of Object.entries(views)) {
      poseGig(m, { ...rest, ...p });
      writeFileSync(`${OUT}/gig-${v}.png`, encodePNG(960, 600, rasterise(wrap, s, 960, 600)));
    }
    writeFileSync(`${OUT}/gig.txt`, log);
    log = '';
  });
});
