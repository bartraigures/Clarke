// The rover's model (render/ships/rover.ts): builds headless, is her size,
// light on draw calls, and her wheels follow the ground and the steering.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { ROVER_WHEELS, buildRover, poseRover, setRoverDetail } from './rover';
import { inspect } from './shipcheck';
import { ROVER_CLASSES } from '../../sim/rover';

const C = ROVER_CLASSES.rover;

describe('rover model', () => {
  const m = buildRover();
  setRoverDetail(m, 10);
  const r = inspect(m);
  test('is whole, her size, and cheap to draw', () => {
    expect(r.nan).toBe(0);
    const size = r.box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(C.length - 0.6);
    expect(size.x).toBeLessThan(C.length + 1.5); // (the arm's gripper reaches past the bumper)
    expect(size.y).toBeGreaterThan(C.width - 0.6);
    expect(size.y).toBeLessThan(C.width + 0.6);
    // On the ground: the wheels touch z = 0, nothing below.
    expect(r.box.min.z).toBeGreaterThan(-0.08);
    expect(r.box.min.z).toBeLessThan(0.08);
    expect(r.drawCalls).toBeLessThan(110);
  });
  test('wheels steer, turn, and ride up and down on their arms within the travel', () => {
    poseRover(m, { steer: 1, spin: 0.7, rise: [0.2, -0.1, 0, 0, 5, -5] });
    const near = m.getObjectByName('near')!;
    const w0 = near.getObjectByName('wheel0')!, w4 = near.getObjectByName('wheel4')!, w5 = near.getObjectByName('wheel5')!, w2 = near.getObjectByName('wheel2')!;
    expect(w0.position.z).toBeCloseTo(C.wheelRadius + 0.2, 6);
    expect(w4.position.z).toBeCloseTo(C.wheelRadius + C.travel, 6);
    expect(w5.position.z).toBeCloseTo(C.wheelRadius - C.travel, 6);
    // Front pair turns one way, rear the other, the middle not at all.
    expect(w0.rotation.z).toBeCloseTo(-C.steerMax, 6);
    expect(w4.rotation.z).toBeCloseTo(C.steerMax, 6);
    expect(w2.rotation.z).toBeCloseTo(0, 6);
    expect(w0.getObjectByName('spin')!.rotation.y).toBeCloseTo(0.7, 6);
    expect(ROVER_WHEELS.length).toBe(6);
  });
  test('far off, a few boxes', () => {
    setRoverDetail(m, 5000);
    expect(m.getObjectByName('near')!.visible).toBe(false);
    expect(inspect(m).drawCalls).toBeLessThan(8);
  });
});
