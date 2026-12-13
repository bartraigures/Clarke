// Lumpy shapes for small moons and asteroids. Where a body's real proportions
// are known (Phobos, Deimos, Eros...) those are used; the rest get a random but
// repeatable shape, less round the smaller they are. Craters and surface
// mottling are invented, apart from Phobos's great crater Stickney.
//
// Loose water ice (rock type 'I', from the body's data: ring pieces taken out
// of the field, or any small icy aggregate) is drawn as the ring field draws
// its pieces (render/ringfield.ts iceGeometry): the same uncratered aggregate
// shape (sim/iceshape.ts), shaded only by the darkening of its creases, so
// its colour is the body's own (the ring's particle albedo; ringpieces.ts
// pieceColour), clean and bright, with no dark crater floors or grey mottle.
import * as THREE from 'three/webgpu';
import { KNOWN, ROCK_SEGMENTS, rockShape, type RockMake } from '../sim/rockshape';

/** Bodies that get a lumpy shape: asteroids, comet nuclei, and small moons with no photographic map. */
export function isRock(id: string, kind: string, radius: number): boolean {
  return id in KNOWN || kind === 'asteroid' || kind === 'comet' || (kind === 'moon' && radius < 220e3);
}

/**
 * A unit-sized lumpy globe for the body (scale it by the body's mean radius).
 * Poles are along y and longitude 0 along +x, matching the plain spheres.
 * Also returns how far its longest axis sticks out, as a multiple of the radius.
 */
export function buildRock(id: string, radius: number, make: RockMake = {}): { geometry: THREE.BufferGeometry; reach: number; ice: boolean; craters: number } {
  const { surface, fbm, ice = false, craters } = rockShape(id, radius, make);

  const geometry = new THREE.SphereGeometry(1, ROCK_SEGMENTS.w, ROCK_SEGMENTS.h);
  const pos = geometry.attributes.position, nor = geometry.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  const s0 = { r: 0, dug: 0 }, s1 = { r: 0, dug: 0 }, s2 = { r: 0, dug: 0 };
  const d = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
  const EPS = 0.004;
  let reach = 0;
  for (let n = 0; n < pos.count; n++) {
    d.set(pos.getX(n), pos.getY(n), pos.getZ(n)).normalize();
    // Two directions along the surface, to find which way it faces.
    t1.set(-d.z, 0, d.x);
    if (t1.lengthSq() < 1e-8) t1.set(1, 0, 0);
    t1.normalize();
    t2.crossVectors(d, t1);
    surface(d.x, d.y, d.z, s0);
    p0.copy(d).multiplyScalar(s0.r);
    p1.copy(d).addScaledVector(t1, EPS).normalize();
    surface(p1.x, p1.y, p1.z, s1);
    p1.multiplyScalar(s1.r).sub(p0);
    p2.copy(d).addScaledVector(t2, EPS).normalize();
    surface(p2.x, p2.y, p2.z, s2);
    p2.multiplyScalar(s2.r).sub(p0);
    p1.cross(p2).normalize();
    if (p1.dot(d) < 0) p1.negate();
    pos.setXYZ(n, p0.x, p0.y, p0.z);
    nor.setXYZ(n, p1.x, p1.y, p1.z);
    reach = Math.max(reach, s0.r);
    if (ice) {
      // Ice: as the field's lumps (iceGeometry): a little darker low down and in the creases between sub-lumps (less
      // light gets in), and a faint frost mottle; the colour is the body's.
      const ao = Math.min(1, Math.max(0.8, 0.8 + 0.25 * s0.r)) * (1 - 0.12 * s0.dug) * (1 + 0.04 * fbm(d.x * 9, d.y * 9, d.z * 9, 2));
      col[n * 3] = col[n * 3 + 1] = col[n * 3 + 2] = ao;
      continue;
    }
    // Mottled regolith, darker in crater floors, with a faint warm/cool drift.
    const shade = Math.min(1.25, Math.max(0.35,
      0.86 + 0.5 * fbm(d.x * 3, d.y * 3, d.z * 3, 4) + 0.35 * fbm(d.x * 24, d.y * 24, d.z * 24, 3) - 0.22 * Math.min(1, s0.dug)));
    const warm = 0.06 * fbm(d.x * 2 + 40, d.y * 2, d.z * 2, 2);
    col[n * 3] = shade * (1 + warm);
    col[n * 3 + 1] = shade;
    col[n * 3 + 2] = shade * (1 - warm);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geometry.computeBoundingSphere();
  return { geometry, reach, ice, craters };
}
