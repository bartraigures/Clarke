// Small asteroids ("boulders", sim/tug.ts) drawn at their true size: a lumpy
// ellipsoid with the boulder's own semi-axes, seeded by its id, coloured by
// composition. Much lighter than render/rocks.ts (whose generator makes
// 150,000-triangle globes with its own random proportions), since a tug pilot
// may have several of these in view and they are only metres across.
//
// The mesh is in metres, in the boulder's own axes (x long, y middle, z short),
// so set its quaternion from sim/tug.ts boulderAttitude(b, t) each frame:
//   mesh.quaternion.set(...boulderAttitude(b, t)).
import * as THREE from 'three/webgpu';
import type { Boulder, BoulderType } from '../sim/tug';

function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Smooth value noise in about -0.5..0.5, its own lattice per seed. */
function noise3(seed: number) {
  const hash = (x: number, y: number, z: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const f = (t: number) => t * t * (3 - 2 * t);
  const n = (x: number, y: number, z: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const u = f(x - xi), v = f(y - yi), w = f(z - zi);
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
      l(l(hash(xi, yi, zi), hash(xi + 1, yi, zi), u), l(hash(xi, yi + 1, zi), hash(xi + 1, yi + 1, zi), u), v),
      l(l(hash(xi, yi, zi + 1), hash(xi + 1, yi, zi + 1), u), l(hash(xi, yi + 1, zi + 1), hash(xi + 1, yi + 1, zi + 1), u), v),
      w,
    ) - 0.5;
  };
  return (x: number, y: number, z: number, octaves: number) => {
    let s = 0, a = 1, k = 1;
    for (let o = 0; o < octaves; o++, a *= 0.5, k *= 2.1) s += a * n(x * k + 11.3, y * k + 3.7, z * k + 7.9);
    return s;
  };
}

/** Base colour by type (linear-ish RGB): sooty carbonaceous, tan stony, grey metal. */
const TINT: Record<BoulderType, [number, number, number]> = {
  C: [0.16, 0.15, 0.14],
  S: [0.46, 0.40, 0.33],
  M: [0.50, 0.49, 0.48],
};

/**
 * Geometry for one boulder, metres, in its own axes. `detail` is the
 * icosphere subdivision: 12 (default) gives 20 x 13^2 = 3,380 triangles,
 * plenty up close; 4 (500) will do for a distant one.
 */
export function boulderGeometry(b: Boulder, detail = 12): THREE.BufferGeometry {
  const r = rng(b.id);
  const fbm = noise3(Math.floor(r() * 2 ** 31));
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  // A few big facets and gouges: small bodies are angular fragments, not potatoes.
  const cuts = Array.from({ length: 5 + Math.floor(r() * 4) }, () => {
    const z = 2 * r() - 1, a = 2 * Math.PI * r(), s = Math.sqrt(1 - z * z);
    return { x: s * Math.cos(a), y: s * Math.sin(a), z, d: 0.78 + 0.15 * r() };
  });
  const [tr, tg, tb] = TINT[b.type];
  const metal = b.type === 'M';
  const d = new THREE.Vector3();
  for (let n = 0; n < pos.count; n++) {
    d.set(pos.getX(n), pos.getY(n), pos.getZ(n)).normalize();
    let R = 1 + 0.22 * fbm(d.x * 1.3, d.y * 1.3, d.z * 1.3, 3) + 0.05 * fbm(d.x * 6, d.y * 6, d.z * 6, 2);
    // Flat faces where a fragment broke off: clip the radius at each cut plane.
    for (const c of cuts) {
      const k = d.x * c.x + d.y * c.y + d.z * c.z;
      if (k > 0) R = Math.min(R, c.d / k);
    }
    pos.setXYZ(n, d.x * R * b.axes.x, d.y * R * b.axes.y, d.z * R * b.axes.z);
    const shade = 0.75 + 0.5 * fbm(d.x * 4 + 20, d.y * 4, d.z * 4, 3) + (metal ? 0.15 * fbm(d.x * 20, d.y * 20, d.z * 20, 1) : 0);
    col[n * 3] = tr * shade * 2;
    col[n * 3 + 1] = tg * shade * 2;
    col[n * 3 + 2] = tb * shade * 2;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** A ready mesh for a boulder at true size (metres), named by its id. */
export function buildBoulder(b: Boulder, detail = 12): THREE.Mesh {
  const metal = b.type === 'M';
  const mesh = new THREE.Mesh(
    boulderGeometry(b, detail),
    new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: metal ? 0.55 : 0.97, metalness: metal ? 0.6 : 0, flatShading: true,
    }),
  );
  mesh.name = b.id;
  return mesh;
}
