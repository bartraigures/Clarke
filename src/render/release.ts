// Dropping CPU copies once the GPU has them.
//
// three.js keeps every texture's pixels and every geometry's vertex arrays in
// JavaScript after they are uploaded, in case they are uploaded again. For
// the game's big static things (station, base and ship models, their
// generated textures, painted planet maps, the globes) nothing ever uploads
// them again or reads them back, so the copies are dead weight: about 150 MB
// or more of the heap. Here they are swapped for empty arrays of the same type
// right after the first upload; the GPU keeps its own copy.
//
// Rules for anything passed here:
// - never set needsUpdate on it again (the upload would be empty);
// - texture coordinates (uv, uv1, ...) are kept: a material may first need them after the first draw;
// - never read its arrays or pixels on the CPU after it has been drawn
//   (ground heights, sea colour, collision, terrain shadows keep their own
//   data and are not passed here);
// - never dispose it and draw it again (dispose frees the GPU copy).
// Bounding boxes and spheres are worked out before the arrays go, so culling,
// shadow fitting and the like still work. Vertex counts and array types stay
// (the renderer reads them to build pipelines).
import * as THREE from 'three/webgpu';

/** What has been let go so far (bytes), for space.memory. */
export const released = { textures: 0, textureBytes: 0, geometries: 0, geometryBytes: 0 };

type Typed = Float32Array | Uint32Array | Uint16Array | Uint8Array | Uint8ClampedArray | Int32Array | Int16Array | Int8Array | Float64Array;
/** An empty array of the same kind (the renderer still asks the array for its element size and type). */
const emptyLike = (a: Typed): Typed => new (a.constructor as new (n: number) => Typed)(0);

/** Let a texture's pixels go once it is on the GPU. Returns the texture. */
export function releaseTextureAfterUpload<T extends THREE.Texture>(t: T): T {
  if ((t.userData as { release?: boolean }).release) return t;
  (t.userData as { release?: boolean }).release = true;
  const before = t.onUpdate;
  t.onUpdate = (tex: THREE.Texture) => {
    before?.(tex);
    tex.onUpdate = before ?? null;
    const img = tex.image as { width?: number; height?: number; depth?: number; data?: Typed } | null;
    if (!img) return;
    const { width = 0, height = 0, depth = 1 } = img;
    if (img.data && ArrayBuffer.isView(img.data)) {
      released.textureBytes += img.data.byteLength;
      tex.image = { width, height, depth, data: emptyLike(img.data) };
    } else {
      // A picture (an <img> or bitmap): let the browser free its decoded copy.
      released.textureBytes += width * height * 4;
      tex.image = { width, height, depth };
    }
    for (const m of tex.mipmaps ?? []) {
      const md = m as { data?: Typed };
      if (md.data && ArrayBuffer.isView(md.data)) {
        released.textureBytes += md.data.byteLength;
        md.data = emptyLike(md.data);
      }
    }
    released.textures++;
  };
  return t;
}

const gone = new WeakSet<THREE.BufferGeometry>();

/** Swap a geometry's arrays for empty ones (its bounds worked out first); `keepIndex` keeps the index (a globe's hole is cut in it). */
export function releaseGeometryNow(g: THREE.BufferGeometry, keepIndex = false): void {
  if (gone.has(g)) return;
  gone.add(g);
  let bytes = 0;
  for (const [name, a] of Object.entries(g.attributes) as [string, THREE.BufferAttribute][]) {
    if (!a.array || !ArrayBuffer.isView(a.array)) continue;
    // Texture coordinates stay: a mesh first drawn without a map (a globe before its picture comes) never uploads them,
    // and a later map would sample one corner of the picture for good (Jupiter drawn plain grey). They are small.
    if (/^uv\d*$/.test(name)) continue;
    bytes += a.array.byteLength;
    a.array = emptyLike(a.array as Typed) as typeof a.array; // count stays: it is a plain field set when the attribute was made
  }
  if (g.index && !keepIndex) {
    bytes += g.index.array.byteLength;
    g.index.array = emptyLike(g.index.array as Typed) as typeof g.index.array;
  }
  released.geometries++;
  released.geometryBytes += bytes;
}

/** Can this geometry's arrays go after upload: plain static attributes only (no instanced, interleaved or changing ones). */
function releasable(g: THREE.BufferGeometry): boolean {
  if (g.morphAttributes && Object.keys(g.morphAttributes).length) return false;
  for (const a of Object.values(g.attributes) as THREE.BufferAttribute[]) {
    const any = a as unknown as { isInterleavedBufferAttribute?: boolean; isInstancedBufferAttribute?: boolean };
    if (any.isInterleavedBufferAttribute || any.isInstancedBufferAttribute || a.usage !== THREE.StaticDrawUsage) return false;
  }
  return !g.index || g.index.usage === THREE.StaticDrawUsage;
}

/** Geometries waiting to go, and whether each keeps its index. */
const waiting = new WeakMap<THREE.BufferGeometry, boolean>();

// Every mesh, after it is drawn: if its geometry is waiting, the GPU has it now. On the prototype (a WeakMap look-up
// a draw), not on each mesh, because clones (NPC ships, landers, the Lighter) do not copy a mesh's own callbacks.
const meshAfter = THREE.Mesh.prototype.onAfterRender;
THREE.Mesh.prototype.onAfterRender = function (this: THREE.Mesh, renderer, scene, camera, geometry, material, group) {
  meshAfter.call(this, renderer, scene, camera, geometry, material, group);
  const keep = waiting.get(geometry);
  if (keep === undefined) return;
  // Only after a draw with her own material: a shadow or depth pass (an override material) uploads the positions
  // alone, and letting the rest go then leaves the normals empty for the first real draw (a GPU validation error each
  // frame that freezes the whole picture: seen 2026-12-13, the Packet's radiators first drawn into the Sun's shadow map).
  if (Array.isArray(this.material) ? !this.material.includes(material as THREE.Material) : material !== this.material) return;
  waiting.delete(geometry);
  releaseGeometryNow(geometry, keep);
};

/**
 * Let the vertex arrays of every mesh under root (and of any clone of it) go
 * once each is first drawn: its geometry is then on the GPU. Bounds are
 * worked out now. Static models only: see the rules at the top of this file.
 * `keepIndex` keeps the index arrays.
 */
export function releaseGeometryAfterUpload<T extends THREE.Object3D>(root: T, keepIndex = false): T {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const g = mesh.geometry;
    if (gone.has(g) || waiting.has(g) || !releasable(g)) return;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.boundingBox) {
      // Exact for models; for a big globe (a million vertices: a hitch) the cube round its sphere, which nothing fits closely.
      if ((g.attributes.position?.count ?? 0) < 200_000) g.computeBoundingBox();
      else g.boundingSphere!.getBoundingBox((g.boundingBox = new THREE.Box3()));
    }
    waiting.set(g, keepIndex);
  });
  return root;
}
