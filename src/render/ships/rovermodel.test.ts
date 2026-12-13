// The rovers' models (render/ships/rover.ts): build headless, are their
// classes' sizes, light on draw calls, and their wheels follow the ground and
// the steering.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { ROVER_WHEELS, buildRover, poseRover, roverModelClass, roverWheels, setRoverDetail } from './rover';
import { inspect } from './shipcheck';
import { ROVER_CLASSES, type RoverClassId } from '../../sim/rover';

describe.each(['rover', 'heavy'] as RoverClassId[])('%s model', (cls) => {
  const C = ROVER_CLASSES[cls], k = C.modelScale;
  const m = buildRover(cls);
  setRoverDetail(m, 10);
  const r = inspect(m);
  test('is whole, her size, and cheap to draw', () => {
    expect(roverModelClass(m)).toBe(cls);
    expect(r.nan).toBe(0);
    const size = r.box.getSize(new THREE.Vector3()).multiplyScalar(k);
    expect(size.x).toBeGreaterThan(C.length - 0.6 * k);
    expect(size.x).toBeLessThan(C.length + 1.5 * k); // (the arm's gripper reaches past the bumper)
    expect(size.y).toBeGreaterThan(C.width - 0.6 * k);
    expect(size.y).toBeLessThan(C.width + 0.6 * k);
    // On the ground: the wheels touch z = 0, nothing below.
    expect(r.box.min.z).toBeGreaterThan(-0.08);
    expect(r.box.min.z).toBeLessThan(0.08);
    expect(r.drawCalls).toBeLessThan(36);
    expect(r.triangles).toBeLessThan(20000);
  });
  test('her wheels where the class puts them', () => {
    const w = roverWheels(cls);
    expect(w.length).toBe(6);
    expect((w[0].x - w[4].x) * k).toBeCloseTo(C.wheelbase, 6);
    expect((w[0].y - w[1].y) * k).toBeCloseTo(C.track, 6);
    const near = m.getObjectByName('near')!;
    poseRover(m, { steer: 0, spin: 0, rise: [0, 0, 0, 0, 0, 0] });
    expect(near.getObjectByName('wheel2')!.position.z * k).toBeCloseTo(C.wheelRadius, 6);
  });
  test('wheels steer, turn, and ride up and down on their arms within the travel', () => {
    const t = C.travel / k;
    poseRover(m, { steer: 1, spin: 0.7, rise: [0.2, -0.1, 0, 0, 5, -5] });
    const near = m.getObjectByName('near')!;
    const w0 = near.getObjectByName('wheel0')!, w4 = near.getObjectByName('wheel4')!, w5 = near.getObjectByName('wheel5')!, w2 = near.getObjectByName('wheel2')!;
    const R = C.wheelRadius / k;
    expect(w0.position.z).toBeCloseTo(R + 0.2, 6);
    expect(w4.position.z).toBeCloseTo(R + t, 6);
    expect(w5.position.z).toBeCloseTo(R - t, 6);
    // Front pair turns one way, rear the other, the middle not at all.
    expect(w0.rotation.z).toBeCloseTo(-C.steerMax, 6);
    expect(w4.rotation.z).toBeCloseTo(C.steerMax, 6);
    expect(w2.rotation.z).toBeCloseTo(0, 6);
    expect(w0.getObjectByName('spin')!.rotation.y).toBeCloseTo(0.7, 6);
    // Each arm swings so its far end stays on the hub (the arm keeps its length).
    const arm4 = near.getObjectByName('arm4')!;
    const hubLocal = w4.position.clone().sub(arm4.position);
    expect(hubLocal.length()).toBeCloseTo(Math.hypot(near.getObjectByName('arm0')!.position.y - roverWheels(cls)[0].y, arm4.position.z - R), 6);
  });
  test('far off, a few boxes', () => {
    setRoverDetail(m, 5000);
    expect(m.getObjectByName('near')!.visible).toBe(false);
    expect(inspect(m).drawCalls).toBeLessThan(8);
    setRoverDetail(m, 10);
  });
});

test('the two classes are different designs on the same wheel layout', () => {
  expect(roverWheels('heavy')).toEqual(ROVER_WHEELS);
  const a = inspect(buildRover('rover')), b = inspect(buildRover('heavy'));
  expect(a.triangles).not.toBe(b.triangles);
});
