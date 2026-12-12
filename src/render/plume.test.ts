import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { attachExhaust, findAnchor } from './plume';

/** A model like the Packet: scaled group, a cone named 'plume' with its point aft along -x. */
function packetLike() {
  const g = new THREE.Group();
  g.scale.setScalar(2.5);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(3.1, 46, 8, 1, true), new THREE.MeshBasicMaterial());
  cone.name = 'plume';
  cone.rotation.z = Math.PI / 2; // apex to -x
  cone.position.x = -22.5 - 23;
  g.add(cone);
  return g;
}

describe('findAnchor', () => {
  it('finds the nozzle end of the Packet-style plume, pointing aft', () => {
    const a = findAnchor(packetLike(), 'plume')!;
    expect(a).not.toBeNull();
    expect(a.pos.x).toBeCloseTo(-22.5);
    expect(a.dir.x).toBeCloseTo(-1);
    expect(a.radius).toBeCloseTo(3.1);
  });
  it('handles a cone with its point at the nozzle (the lander), using part of its width', () => {
    const g = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(4, 16, 8, 1, true), new THREE.MeshBasicMaterial());
    cone.name = 'plume';
    cone.rotation.z = -Math.PI / 2; // apex to +x (up, at the ship), widening downward
    cone.position.x = -9.2 - 8;
    g.add(cone);
    const a = findAnchor(g, 'plume')!;
    expect(a.pos.x).toBeCloseTo(-9.2);
    expect(a.dir.x).toBeCloseTo(-1);
    expect(a.radius).toBeCloseTo(2);
  });
  it('finds a carrier-style drive: a cylinder inside a group, in a turned parent', () => {
    const whole = new THREE.Group();
    const out = new THREE.Group();
    out.rotation.y = -Math.PI / 2;
    whole.add(out);
    const flame = new THREE.Mesh(new THREE.CylinderGeometry(30, 240, 3780, 8, 1, true), new THREE.MeshBasicMaterial());
    flame.rotation.x = Math.PI / 2;
    flame.position.z = -3420 - 3780 / 2;
    const drive = new THREE.Group().add(flame);
    drive.name = 'drive';
    out.add(drive);
    const a = findAnchor(whole, 'drive')!;
    expect(a.host).toBe(out);
    expect(a.pos.z).toBeCloseTo(-3420);
    expect(a.dir.z).toBeCloseTo(-1);
    expect(a.radius).toBeCloseTo(30);
  });
  it('returns null when there is nothing to find', () => {
    expect(findAnchor(new THREE.Group(), 'plume')).toBeNull();
  });
});

describe('exhaust', () => {
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.5, 1e14);
  camera.position.set(0, 300, 0);
  camera.updateMatrixWorld();
  it('hides the old plume, spools up and down smoothly, and goes out', () => {
    const model = packetLike();
    const ex = attachExhaust(model, 'packet');
    expect(model.getObjectByName('plume')!.visible).toBe(false);
    ex.update(1 / 60, 0, camera);
    expect(ex.object.visible).toBe(false);
    const seen: number[] = [];
    for (let i = 0; i < 120; i++) {
      ex.update(1 / 60, 1, camera);
      seen.push(ex.level);
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    expect(seen[0]).toBeLessThan(0.2);
    expect(ex.level).toBeGreaterThan(0.95);
    expect(ex.object.visible).toBe(true);
    for (let i = 0; i < 600; i++) ex.update(1 / 60, 0, camera);
    expect(ex.level).toBe(0);
    expect(ex.object.visible).toBe(false);
  });
  it('accepts ground and clears it', () => {
    const ex = attachExhaust(packetLike(), 'packet');
    ex.setGround(new THREE.Vector3(1, 0, 0), new THREE.Vector3(-100, 0, 0));
    for (let i = 0; i < 60; i++) ex.update(1 / 60, 1, camera);
    ex.setGround(null);
    ex.update(1 / 60, 1, camera);
    expect(ex.level).toBeGreaterThan(0.5);
  });
});
