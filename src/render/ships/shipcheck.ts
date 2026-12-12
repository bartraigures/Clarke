// Headless sanity checks for a ship model, for authors who cannot see a
// render: counts (meshes, draw calls, triangles, materials, texture bytes),
// overall bounds, degenerate triangles, parts lying far from everything else,
// and how many faces of a closed shell point inward. Pure three.js maths, no
// renderer or DOM, so it runs under vitest.
import * as THREE from 'three/webgpu';

export interface PartReport {
  name: string;
  material: string;
  triangles: number;
  instances: number;
  box: THREE.Box3;
}

export interface ShipReport {
  meshes: number;
  /** One per mesh (an InstancedMesh is one call however many instances it draws). */
  drawCalls: number;
  /** Triangles drawn, counting every instance. */
  triangles: number;
  materials: string[];
  /** Bytes of texture data in the base level of every distinct texture (mipmaps add a third). */
  textureBytes: number;
  box: THREE.Box3;
  degenerate: number;
  /** Triangles containing a NaN coordinate. */
  nan: number;
  parts: PartReport[];
}

const tri = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();

/** Call f with the three corners (in the root's frame) of every triangle drawn under root. Hidden objects are skipped. */
export function eachTriangle(
  root: THREE.Object3D,
  f: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, mesh: THREE.Mesh, uv: [number, number][] | null) => void,
): void {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const m = new THREE.Matrix4(), im = new THREE.Matrix4();
  const visit = (o: THREE.Object3D) => {
    if (!o.visible) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const geo = mesh.geometry;
      const pos = geo.attributes.position;
      const uvA = (mesh.material as THREE.Material).userData?.previewUV1 && geo.attributes.uv1 ? geo.attributes.uv1 : geo.attributes.uv;
      const index = geo.index;
      const n = index ? index.count : pos.count;
      const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
      const count = inst ? inst.count : 1;
      for (let k = 0; k < count; k++) {
        m.multiplyMatrices(inv, mesh.matrixWorld);
        if (inst) m.multiply(inst.getMatrixAt(k, im));
        for (let i = 0; i + 2 < n; i += 3) {
          const uv: [number, number][] | null = uvA ? [] : null;
          for (let j = 0; j < 3; j++) {
            const v = index ? index.getX(i + j) : i + j;
            tri[j].fromBufferAttribute(pos, v).applyMatrix4(m);
            if (uv) uv.push([uvA.getX(v), uvA.getY(v)]);
          }
          f(tri[0], tri[1], tri[2], mesh, uv);
        }
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
}

function texBytes(t: THREE.Texture | null | undefined, seen: Set<THREE.Texture>): number {
  if (!t || seen.has(t)) return 0;
  seen.add(t);
  const img = t.image as { width?: number; height?: number; data?: ArrayLike<number> } | undefined;
  if (!img?.width || !img.height) return 0;
  return img.width * img.height * 4;
}

export function inspect(root: THREE.Object3D): ShipReport {
  const parts = new Map<THREE.Mesh, PartReport>();
  const mats = new Set<THREE.Material>();
  const r: ShipReport = { meshes: 0, drawCalls: 0, triangles: 0, materials: [], textureBytes: 0, box: new THREE.Box3(), degenerate: 0, nan: 0, parts: [] };
  eachTriangle(root, (a, b, c, mesh) => {
    let p = parts.get(mesh);
    if (!p) {
      const mat = mesh.material as THREE.Material;
      mats.add(mat);
      p = { name: mesh.name || mesh.parent?.name || '', material: mat.name || mat.type, triangles: 0, instances: (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1, box: new THREE.Box3() };
      parts.set(mesh, p);
    }
    p.triangles++;
    if (![a, b, c].every((v) => Number.isFinite(v.x + v.y + v.z))) {
      r.nan++;
      return;
    }
    p.box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
    const area = e1.subVectors(b, a).cross(e2.subVectors(c, a)).length() / 2;
    const scale = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    if (area < 1e-9 * Math.max(1, scale * scale) || area < 1e-7) r.degenerate++;
  });
  const seen = new Set<THREE.Texture>();
  for (const mat of mats) {
    r.materials.push(mat.name || mat.type);
    for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) r.textureBytes += texBytes(v as THREE.Texture, seen);
    for (const t of (mat.userData.textures as THREE.Texture[] | undefined) ?? []) r.textureBytes += texBytes(t, seen);
  }
  for (const p of parts.values()) {
    r.parts.push(p);
    r.meshes++;
    r.drawCalls++;
    r.triangles += p.triangles;
    r.box.union(p.box);
  }
  return r;
}

/**
 * Fraction of the triangles of a closed shell, convex across every section
 * square to `axis` through `centre`, whose normal (by winding) points back
 * towards the axis: 0 for a well-made shell.
 */
export function inwardFraction(mesh: THREE.Mesh, axis: 'x' | 'y' | 'z', centre: (along: number) => [number, number] = () => [0, 0]): number {
  let inward = 0, all = 0;
  const n = new THREE.Vector3(), g = new THREE.Vector3();
  eachTriangle(mesh, (a, b, c) => {
    n.subVectors(b, a).cross(e2.subVectors(c, a));
    if (n.lengthSq() < 1e-12) return;
    g.copy(a).add(b).add(c).divideScalar(3);
    const along = g[axis];
    const [c0, c1] = centre(along);
    const out = axis === 'x' ? new THREE.Vector3(0, g.y - c0, g.z - c1) : axis === 'y' ? new THREE.Vector3(g.x - c0, 0, g.z - c1) : new THREE.Vector3(g.x - c0, g.y - c1, 0);
    // End caps (normal along the axis) say nothing here.
    if (Math.abs(n.clone().normalize()[axis]) > 0.95) return;
    all++;
    if (n.dot(out) < 0) inward++;
  });
  return all ? inward / all : 0;
}

/** Parts whose bounds lie wholly outside the given box grown by `margin`: candidates for floating or misplaced pieces. */
export function strays(r: ShipReport, within: THREE.Box3, margin: number): PartReport[] {
  const big = within.clone().expandByScalar(margin);
  return r.parts.filter((p) => !p.box.isEmpty() && !big.intersectsBox(p.box));
}

export function summary(r: ShipReport): string {
  const s = r.box.getSize(new THREE.Vector3());
  return `${r.meshes} meshes, ${r.drawCalls} draw calls, ${r.triangles} triangles, ${r.materials.length} materials, ` +
    `${(r.textureBytes / 2 ** 20).toFixed(1)} MiB textures (base levels), bounds ${s.x.toFixed(1)} x ${s.y.toFixed(1)} x ${s.z.toFixed(1)}, ` +
    `${r.degenerate} degenerate, ${r.nan} NaN`;
}
