// render/release.ts: CPU copies let go after upload. There is no GPU here, so
// an upload is stood in for by what the renderer calls afterwards (a
// texture's onUpdate, a mesh's onAfterRender). Checked: what is let go, what
// is kept (counts, array types, bounds, a globe's index), and that the CPU's
// own lookups (collision, the globe's hole, terrain shadows, ground detail)
// never depended on what went.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { releaseGeometryAfterUpload, releaseTextureAfterUpload, released } from './release';
import { GlobeHole, reliefSphere } from './worldrelief';
import { buildStation } from './station';
import { buildPacket } from './ships/packet';
import { makeTexture } from './structkit';
import { dataTexture } from './hullkit';
import { TerrainShadows } from './terrainshadow';
import { groundMaterial } from './grounddetail';
import { System } from '../sim/system';
import { SOL } from '../sim/sol';
import { stationClearance } from '../sim/collision';

/** What the renderer does after drawing each mesh once. */
function drawOnce(root: THREE.Object3D) {
  const r = {} as never, s = new THREE.Scene(), c = new THREE.PerspectiveCamera();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.onAfterRender(r, s, c, m.geometry, m.material as THREE.Material, null as never);
  });
}
const uploaded = (t: THREE.Texture) => t.onUpdate?.(t);

describe('textures', () => {
  it('pixels go after the upload; size and array type stay', () => {
    const t = releaseTextureAfterUpload(new THREE.DataTexture(new Uint8Array(64 * 32 * 4).fill(7), 64, 32));
    expect((t.image as { data: Uint8Array }).data.length).toBe(64 * 32 * 4); // nothing goes before it is uploaded
    const before = released.textureBytes;
    uploaded(t);
    const img = t.image as { data: Uint8Array; width: number; height: number };
    expect(img.data).toBeInstanceOf(Uint8Array);
    expect(img.data.length).toBe(0);
    expect([img.width, img.height]).toEqual([64, 32]);
    expect(released.textureBytes - before).toBe(64 * 32 * 4);
    expect(t.onUpdate).toBeNull(); // done once
  });

  it('a picture (img) is dropped, its size kept', () => {
    const t = releaseTextureAfterUpload(new THREE.Texture({ width: 2048, height: 1024 } as never));
    uploaded(t);
    expect(t.image).toEqual({ width: 2048, height: 1024, depth: 1 });
  });

  it('the generated kits mark theirs; terrain shadows and ground detail, rewritten on the CPU, are never marked', () => {
    const p = { width: 8, height: 8, data: new Uint8ClampedArray(256) };
    expect(makeTexture(p as never).userData.release).toBe(true);
    expect(dataTexture(new Uint8Array(256), 8, 8).userData.release).toBe(true);
    const ts = new TerrainShadows();
    const seen: THREE.Texture[] = [];
    const scan = (o: unknown, depth = 0, visited = new Set<unknown>()) => {
      if (!o || typeof o !== 'object' || visited.has(o) || depth > 10 || ArrayBuffer.isView(o)) return;
      visited.add(o);
      if ((o as THREE.Texture).isTexture) return void seen.push(o as THREE.Texture);
      for (const v of Object.values(o as object)) scan(v, depth + 1, visited);
    };
    scan(ts);
    scan(groundMaterial());
    expect(seen.length).toBeGreaterThan(2);
    for (const t of seen) expect(t.userData.release).toBeUndefined();
  });
});

describe('geometry', () => {
  it("a station's arrays go once drawn; counts, types and bounds stay; collision is the sim's and unchanged", () => {
    const sys = new System(SOL);
    const hd = sys.get('highdock');
    const probe = [[0, 0, 0], [400, 50, -30], [-1200, 300, 800], [0, 0, 2500]];
    const clear0 = probe.map(([x, y, z]) => stationClearance(hd, x, y, z, 1234));
    const st = buildStation(hd);
    const meshes: THREE.Mesh[] = [];
    st.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
    const info = meshes.map((m) => ({ count: m.geometry.attributes.position.count, type: m.geometry.attributes.position.array.constructor, r: m.geometry.boundingSphere?.radius }));
    for (const m of meshes) {
      expect(m.geometry.boundingSphere).not.toBeNull();
      expect(m.geometry.boundingBox).not.toBeNull();
      expect(m.geometry.attributes.position.array.length).toBeGreaterThan(0);
    }
    drawOnce(st);
    meshes.forEach((m, i) => {
      const p = m.geometry.attributes.position;
      expect(p.array.length).toBe(0);
      expect(p.count).toBe(info[i].count);
      expect(p.array.constructor).toBe(info[i].type);
      expect(m.geometry.boundingSphere!.radius).toBe(info[i].r);
      expect(m.geometry.index?.array.length ?? 0).toBe(0);
    });
    expect(probe.map(([x, y, z]) => stationClearance(hd, x, y, z, 1234))).toEqual(clear0);
  });

  it('a clone drawn first lets the shared arrays go; the template is then done too', () => {
    const t = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), new THREE.MeshBasicMaterial()));
    releaseGeometryAfterUpload(t);
    const c = t.clone(true);
    drawOnce(c);
    expect((t.children[0] as THREE.Mesh).geometry.attributes.position.array.length).toBe(0);
  });

  it('only plain static attributes go (instanced and changing ones stay)', () => {
    const g = new THREE.BoxGeometry();
    (g.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    releaseGeometryAfterUpload(m);
    drawOnce(m);
    expect(g.attributes.position.array.length).toBeGreaterThan(0);
  });

  it("the Packet's model keeps her bounds for shadows, exhaust and re-entry glow", () => {
    const p = buildPacket();
    const box0 = new THREE.Box3().setFromObject(p);
    drawOnce(p);
    const box1 = new THREE.Box3().setFromObject(p);
    expect(box1.equals(box0)).toBe(true);
  });
});

describe('globes', () => {
  it('reliefSphere is SphereGeometry scaled, bit for bit (Uint16 and Uint32 index)', () => {
    for (const [w, h] of [[48, 24], [300, 222]]) {
      const f = (u: number, y: number) => 1 + 0.01 * Math.sin(17 * u) * Math.cos(9 * y);
      const ref = new THREE.SphereGeometry(1, w, h);
      const pos = ref.attributes.position, uv = ref.attributes.uv;
      for (let n = 0; n < pos.count; n++) {
        const k = f(uv.getX(n), uv.getY(n));
        pos.setXYZ(n, pos.getX(n) * k, pos.getY(n) * k, pos.getZ(n) * k);
      }
      const g = reliefSphere(w, h, f);
      for (const name of ['position', 'normal', 'uv']) expect(g.attributes[name].array).toEqual(ref.attributes[name].array);
      expect(g.index!.array.constructor).toBe(ref.index!.array.constructor);
      expect(g.index!.array).toEqual(ref.index!.array);
    }
  });

  it("a released globe keeps its index, so the terrain patch's hole can still be cut and shut", () => {
    const g = reliefSphere(256, 128);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    releaseGeometryAfterUpload(m, true);
    drawOnce(m);
    expect(g.attributes.position.array.length).toBe(0);
    const before = Array.from(g.index!.array);
    const hole = new GlobeHole();
    hole.cut(g, 10, 20, 0.05);
    expect(hole.count).toBeGreaterThan(0);
    hole.restore();
    expect(Array.from(g.index!.array)).toEqual(before);
  });
});

describe('a shadow or depth pass first', () => {
  it('keeps the arrays until a draw with the mesh\'s own material (a shadow pass uploads positions alone)', () => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    releaseGeometryAfterUpload(m);
    const r = {} as never, s = new THREE.Scene(), c = new THREE.PerspectiveCamera();
    m.onAfterRender(r, s, c, m.geometry, new THREE.MeshBasicMaterial(), null as never); // the shadow map's override
    expect(m.geometry.attributes.normal.array.length).toBeGreaterThan(0);
    m.onAfterRender(r, s, c, m.geometry, m.material, null as never);
    expect(m.geometry.attributes.normal.array.length).toBe(0);
  });
});
