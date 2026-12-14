// Part tags in ship models (docs/damage-visuals.md D1): every vertex of a
// ship's model says which of her ten parts (sim/damage.ts SUBSYSTEMS) it
// belongs to, as a one-byte 'part' attribute, for the damage looks that go
// by part (D1's radiator cells; D4's breaking apart along parts).
//
// Where the builder knows, it says so: userData.part on a mesh or any group
// above it (carried through bake(), which writes the attribute for merged
// meshes), and the radiator surfaces are the radiators. The rest is generic,
// so every class (the NPC kits too) is tagged without edits: thruster
// clusters by the nozzle marks near them (render/ships/nozzles.ts), then the
// nearest point of the class's PartLayout to each triangle.
//
// Tag at build time, before the first draw: render/release.ts lets the
// vertex arrays go after it (a released geometry is left alone here).
import * as THREE from 'three/webgpu';
import { SUBSYSTEMS, PLACED, type PartLayout, type SubId } from '../sim/damage';

/** A vertex not yet tagged. */
export const PART_UNKNOWN = 255;
export const PART_ATTR = 'part';
/** The nozzle marks' name (render/ships/nozzles.ts NOZZLE; not imported, which would make a cycle through the hull kit). */
const NOZZLE = 'rcs-nozzle';
/** A triangle this close to a nozzle mark belongs to its thruster cluster, x her length (at least 1.5 m). */
const NOZZLE_REACH = 0.02;

export const partIndex = (p: SubId): number => SUBSYSTEMS.indexOf(p);

/** The explicit part of a mesh: its own userData.part or the nearest group's above it (up to `top`), or its material's (radiator surfaces). */
export function hintedPart(o: THREE.Object3D, top: THREE.Object3D | null): SubId | null {
  for (let p: THREE.Object3D | null = o; p && p !== top; p = p.parent) {
    const h = p.userData?.part;
    if (typeof h === 'string' && (SUBSYSTEMS as readonly string[]).includes(h)) return h as SubId;
  }
  const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
  const m = Array.isArray(mat) ? mat[0] : mat;
  if (m?.userData?.detail === 'radiator') return 'radiators';
  return null;
}

/** Whether a geometry's arrays are still on the CPU (not released after a draw). */
const whole = (g: THREE.BufferGeometry): boolean => {
  const p = g.attributes.position as THREE.BufferAttribute | undefined;
  return !!p && !!p.array && p.array.length >= p.count * p.itemSize;
};

/**
 * Tag every mesh under `root` (its frame: her axes, +X the bow, in whatever
 * units with root's own scale making metres). Geometry shared by clones is
 * tagged once. Returns how many vertices were tagged now.
 */
export function tagParts(root: THREE.Object3D, layout: PartLayout): number {
  root.updateMatrixWorld(true);
  // Root axes in metres: undo root's position and turn, keep its scale.
  const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
  root.matrixWorld.decompose(pos, quat, scl);
  const toRoot = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1)).invert();
  // Nozzle marks: the thruster clusters.
  const nozzles: { p: THREE.Vector3; part: SubId }[] = [];
  const midRcs = (layout.rcsFore.x + layout.rcsAft.x) / 2;
  root.traverse((o) => {
    if (o.name !== NOZZLE) return;
    const p = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(toRoot);
    nozzles.push({ p, part: p.x >= midRcs ? 'rcsFore' : 'rcsAft' });
  });
  let xmin = Infinity, xmax = -Infinity;
  for (const k of PLACED) { xmin = Math.min(xmin, layout[k].x); xmax = Math.max(xmax, layout[k].x); }
  const nozR = Math.max(1.5, NOZZLE_REACH * (xmax - xmin));
  const pts = PLACED.map((k) => ({ k, p: layout[k] }));
  const nearest = (x: number, y: number, z: number): number => {
    for (const n of nozzles) if ((n.p.x - x) ** 2 + (n.p.y - y) ** 2 + (n.p.z - z) ** 2 < nozR * nozR) return partIndex(n.part);
    let best = 0, bd = Infinity;
    for (const { k, p } of pts) {
      // Along her axis counts most (the layout is a string of places along her hull); off it a little.
      const d = (p.x - x) ** 2 + 0.25 * ((p.y - y) ** 2 + (p.z - z) ** 2);
      if (d < bd) { bd = d; best = partIndex(k); }
    }
    return best;
  };
  const m = new THREE.Matrix4(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  keepRadiatorPoints(root, toRoot);
  let tagged = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || !mesh.geometry) return;
    const g = mesh.geometry;
    if (!whole(g)) return;
    const n = g.attributes.position.count;
    let attr = g.getAttribute(PART_ATTR) as THREE.BufferAttribute | undefined;
    if (attr && attr.array.length < n) return; // released
    const arr = attr ? (attr.array as Uint8Array) : new Uint8Array(n).fill(PART_UNKNOWN);
    let open = 0;
    for (let i = 0; i < n; i++) if (arr[i] === PART_UNKNOWN) open++;
    if (!open) return;
    const hint = hintedPart(mesh, root.parent);
    m.multiplyMatrices(toRoot, mesh.matrixWorld);
    const P = g.attributes.position;
    const idx = g.index;
    if (hint) {
      const v = partIndex(hint);
      for (let i = 0; i < n; i++) if (arr[i] === PART_UNKNOWN) arr[i] = v;
    } else if (idx) {
      // Shared vertices: each by its own place.
      for (let i = 0; i < n; i++) {
        if (arr[i] !== PART_UNKNOWN) continue;
        a.fromBufferAttribute(P, i).applyMatrix4(m);
        arr[i] = nearest(a.x, a.y, a.z);
      }
    } else {
      // A triangle soup: each triangle whole by its centre (so no triangle straddles two parts).
      for (let t = 0; t + 2 < n; t += 3) {
        if (arr[t] !== PART_UNKNOWN && arr[t + 1] !== PART_UNKNOWN && arr[t + 2] !== PART_UNKNOWN) continue;
        a.fromBufferAttribute(P, t).applyMatrix4(m);
        b.fromBufferAttribute(P, t + 1).applyMatrix4(m);
        c.fromBufferAttribute(P, t + 2).applyMatrix4(m);
        const v = nearest((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3);
        for (let j = 0; j < 3; j++) if (arr[t + j] === PART_UNKNOWN) arr[t + j] = v;
      }
      for (let i = n - (n % 3); i < n; i++) if (arr[i] === PART_UNKNOWN) arr[i] = partIndex('structure');
    }
    if (!attr) g.setAttribute(PART_ATTR, (attr = new THREE.BufferAttribute(arr, 1)));
    tagged += open;
  });
  return tagged;
}

/** Most radiator points kept per model (D2's wings and cells: render/damageskin.ts radiatorSpan). */
const RAD_POINTS = 2000;

/**
 * Keep points over the radiator surfaces (root's axes, metres; their triangles sampled evenly, at most about
 * RAD_POINTS) in root.userData.radPts, while the vertex arrays are still there (render/release.ts lets them go
 * after the first draw): the D2 panels' wings and cells are found from them (sim/debris.ts radiatorWings).
 */
function keepRadiatorPoints(root: THREE.Object3D, toRoot: THREE.Matrix4): void {
  const tris: number[] = []; // corners, 9 a triangle, root axes
  const m = new THREE.Matrix4(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || !mesh.geometry) return;
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material | undefined;
    if (mat?.userData?.detail !== 'radiator') return;
    const g = mesh.geometry, P = g.attributes.position;
    if (!P || P.array.length < P.count * P.itemSize) return; // released
    m.multiplyMatrices(toRoot, mesh.matrixWorld);
    const n = g.index ? g.index.count : P.count;
    for (let t = 0; t + 2 < n; t += 3) {
      const at = (k: number) => (g.index ? g.index.getX(t + k) : t + k);
      a.fromBufferAttribute(P, at(0)).applyMatrix4(m);
      b.fromBufferAttribute(P, at(1)).applyMatrix4(m);
      c.fromBufferAttribute(P, at(2)).applyMatrix4(m);
      tris.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  });
  if (!tris.length) return;
  root.userData.radPts = samplePoints(tris, RAD_POINTS); // a plain array: clone() copies userData through JSON
}

/** Points spread evenly over triangles (corners, 9 numbers a triangle), about `most` of them, and each triangle's corners. */
export function samplePoints(tris: readonly number[], most: number): number[] {
  const out: number[] = [];
  let area = 0;
  const areas: number[] = [];
  for (let i = 0; i < tris.length; i += 9) {
    const ux = tris[i + 3] - tris[i], uy = tris[i + 4] - tris[i + 1], uz = tris[i + 5] - tris[i + 2];
    const vx = tris[i + 6] - tris[i], vy = tris[i + 7] - tris[i + 1], vz = tris[i + 8] - tris[i + 2];
    const A = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    areas.push(A);
    area += A;
  }
  const spacing = Math.max(0.05, Math.sqrt(area / Math.max(1, most)));
  for (let i = 0, k = 0; i < tris.length; i += 9, k++) {
    // A triangular grid of n steps a side: about area / spacing^2 points.
    const n = Math.max(1, Math.min(64, Math.round(Math.sqrt((2 * areas[k]) / (spacing * spacing)))));
    for (let p = 0; p <= n; p++) {
      for (let q = 0; q <= n - p; q++) {
        const u = p / n, v = q / n, w = 1 - u - v;
        out.push(
          w * tris[i] + u * tris[i + 3] + v * tris[i + 6],
          w * tris[i + 1] + u * tris[i + 4] + v * tris[i + 7],
          w * tris[i + 2] + u * tris[i + 5] + v * tris[i + 8],
        );
      }
    }
  }
  return out;
}

/** Count of vertices per part under root (tests and space.damage.parts), and how many are untagged or missing the attribute. */
export function partCounts(root: THREE.Object3D): { byPart: Record<SubId, number>; unknown: number; missing: number } {
  const byPart = Object.fromEntries(SUBSYSTEMS.map((s) => [s, 0])) as Record<SubId, number>;
  let unknown = 0, missing = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || !mesh.geometry || !whole(mesh.geometry)) return;
    const attr = mesh.geometry.getAttribute(PART_ATTR) as THREE.BufferAttribute | undefined;
    const n = mesh.geometry.attributes.position.count;
    if (!attr) { missing += n; return; }
    for (let i = 0; i < n; i++) {
      const v = (attr.array as Uint8Array)[i];
      if (v === PART_UNKNOWN || v >= SUBSYSTEMS.length) unknown++;
      else byPart[SUBSYSTEMS[v]]++;
    }
  });
  return { byPart, unknown, missing };
}
