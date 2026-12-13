// The models under the ice (docs/oceans.md stage O6): the smack, the bell and
// the under-ice station, built from the concepts (art/concepts/ocean-smack.png,
// ocean-under.png, ocean-cutaway.png) in render/ocean/*.ts. This module keeps
// the interface render/underwater.ts was written against in stage O3 (the
// materials it hands over, and builders under their old names); the O3
// placeholders are gone. Every lamp's lens sits where render/watermath.ts puts
// its light (the collars' approach lights excepted: see render/ocean/station.ts).
import * as THREE from 'three/webgpu';
import { buildSmack } from './ocean/smack';
import { buildBell } from './ocean/bell';
import { buildStation } from './ocean/station';
import type { Lamp, LampSite } from './watermath';

export { buildSmack, poseSmack, SMACK_REST, ARM_STOWED, ARM_WORK, type SmackPose, type ArmPose } from './ocean/smack';
export { buildBell } from './ocean/bell';
export { buildStation, LOD_NEAR } from './ocean/station';

/**
 * The underwater materials (render/underwater.ts waterMaterial): every one lit
 * by the lamps through the water. `hull` is the models' paint
 * (render/ocean/paint.ts hullSurface: per-vertex colour, uv in metres and
 * pnl, panels, seams, rivets, grating and wear); the glowing ones (lamp,
 * porthole, viewport, strip, throat) shine by their own light.
 */
export interface WaterMats {
  ice: THREE.Material; wall: THREE.Material; icicle: THREE.Material; rock: THREE.Material;
  paint: THREE.Material; white: THREE.Material; dark: THREE.Material; steel: THREE.Material; yellow: THREE.Material; lining: THREE.Material;
  lamp: THREE.Material; porthole: THREE.Material; viewport: THREE.Material; strip: THREE.Material; throat: THREE.Material;
  hull: THREE.Material;
}

/** Merge geometries (positions and normals) into one, non-indexed. */
export function mergeAll(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of parts) n += g.getAttribute('position').count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) {
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, o * 3);
    o += g.getAttribute('position').count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.computeBoundingSphere();
  return out;
}

/** The smack in her own axes (x forward, y to port, z up, m from her middle): render/ocean/smack.ts. */
export function buildSmackStub(mats: WaterMats): THREE.Group {
  return buildSmack(mats);
}
/** The bell, centre at the origin: render/ocean/bell.ts. */
export function buildBellStub(mats: WaterMats): THREE.Group {
  return buildBell(mats);
}
/** The under-ice station in the well's frame: render/ocean/station.ts. */
export function buildStationStub(site: LampSite, ceilingAt: (x: number, y: number) => number, mats: WaterMats, lamps: readonly Lamp[] = []): THREE.Group {
  return buildStation(site, ceilingAt, mats, lamps);
}
