// Memory probe: builds the game's big things headless and reports what each
// holds on the CPU (geometry arrays, texture pixels), before and after the
// first draw (render/release.ts lets static copies go then; the draw is stood
// in for by the callbacks the renderer makes). A measurement, not a check:
// skipped unless MEMPROBE=1.
//   NODE_OPTIONS=--expose-gc MEMPROBE=1 npx vitest run src/memprobe.test.ts --silent=false
import { expect, test } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { System } from './sim/system';
import { SOL } from './sim/sol';
import { buildStation } from './render/station';
import { buildPacket } from './render/ships/packet';
import { buildShipModel } from './render/ships/fleetmodels';
import { npcModel } from './render/ships/npcmodels';
import { buildBase } from './render/base';
import { knownSites } from './sim/landings';
import { releaseGeometryAfterUpload } from './render/release';
import { reliefSphere } from './render/worldrelief';
import { paintSurfaceNow, surfaceFor, surfaceTextures } from './render/planettex';
import { Traffic, solPorts } from './sim/traffic';
import { createEconomy } from './sim/trade';
import { BoulderCatalogue } from './sim/boulderfield';
import { groundMaterial } from './render/grounddetail';
import { TerrainShadows } from './render/terrainshadow';
import { buildStarSystem } from './sim/starsystem';
import type { Catalogue } from './sim/stars';

declare const process: { env: Record<string, string | undefined>; memoryUsage(): { heapUsed: number; arrayBuffers: number } };
const ON = !!process.env.MEMPROBE;
const MB = (n: number) => (n / 1048576).toFixed(1).padStart(6);
const gc = (globalThis as { gc?: () => void }).gc;
const used = () => { gc?.(); gc?.(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };

/** Every texture reachable from an object (node graphs included). */
function texturesOf(o: unknown, out = new Set<THREE.Texture>(), seen = new Set<unknown>(), depth = 0): Set<THREE.Texture> {
  if (!o || typeof o !== 'object' || seen.has(o) || depth > 14 || ArrayBuffer.isView(o)) return out;
  seen.add(o);
  if ((o as THREE.Texture).isTexture) return out.add(o as THREE.Texture);
  if ((o as THREE.Object3D).isObject3D) {
    (o as THREE.Object3D).traverse((c) => { const m = (c as THREE.Mesh).material; if (m) texturesOf(m, out, seen, depth + 1); });
    return out;
  }
  for (const v of Object.values(o as object)) texturesOf(v, out, seen, depth + 1);
  return out;
}

/** Bytes of geometry and texture data under root, each buffer once (across calls too, through `seen`). */
function held(root: THREE.Object3D, seen: Set<ArrayBufferLike>) {
  let geo = 0, tex = 0;
  const add = (v: ArrayBufferView | undefined) => {
    if (!v?.buffer || seen.has(v.buffer)) return 0;
    seen.add(v.buffer);
    return v.byteLength;
  };
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry;
    if (!g) return;
    for (const a of Object.values(g.attributes)) geo += add((a as THREE.BufferAttribute).array as ArrayBufferView);
    if (g.index) geo += add(g.index.array as ArrayBufferView);
  });
  for (const t of texturesOf(root)) {
    tex += add((t.image as { data?: ArrayBufferView })?.data);
    for (const m of t.mipmaps ?? []) tex += add((m as { data?: ArrayBufferView }).data);
  }
  return { geo, tex };
}

/** What the renderer does after the first draw: textures' onUpdate, meshes' onAfterRender. */
function drawOnce(root: THREE.Object3D) {
  for (const t of texturesOf(root)) t.onUpdate?.(t);
  const s = new THREE.Scene(), c = new THREE.PerspectiveCamera();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.onAfterRender({} as never, s, c, m.geometry, m.material as THREE.Material, null as never);
  });
}

test.skipIf(!ON)('models and globes: CPU bytes before and after the first draw', () => {
  const sys = new System(SOL);
  const rows: string[] = ['                               before (geo + tex)       after (geo + tex)'];
  let sumB = 0, sumA = 0;
  const things: [string, THREE.Object3D][] = [];
  const probe = (name: string, o: THREE.Object3D) => things.push([name, o]);
  for (const s of sys.bodies.filter((b) => b.def.kind === 'station')) probe(`station ${s.def.id}`, buildStation(s));
  probe('packet (flown ship)', buildPacket());
  for (const c of ['hoy', 'lander', 'lighter'] as const) probe(`fleet ${c}`, buildShipModel(c));
  for (const c of ['brig', 'transport', 'sloop', 'cutter'] as const) probe(`npc ${c}`, npcModel(c, 1));
  for (const site of knownSites().slice(0, 4)) probe(`base ${site.id}`, buildBase(site));
  // Globes: a planet's sphere (256 x 128), the Moon's relief (1536 x 768), both keep their index.
  const globe = (g: THREE.BufferGeometry) => releaseGeometryAfterUpload(new THREE.Mesh(g, new THREE.MeshBasicMaterial()), true);
  probe('planet sphere 256x128', globe(new THREE.SphereGeometry(1, 256, 128)));
  probe('Moon relief 1536x768', globe(reliefSphere(1536, 768)));
  // A painted moon at 1024 (shown while it is over 2 px) and 2048 (close).
  const spec = surfaceFor(sys.get('rhea').def)!;
  for (const w of [1024, 2048]) {
    const t = surfaceTextures(paintSurfaceNow(spec, w));
    const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal ?? null, roughnessMap: t.roughness ?? null }));
    probe(`painted rhea ${w}`, m);
  }
  const before = new Set<ArrayBufferLike>(), after = new Set<ArrayBufferLike>();
  const b = things.map(([, o]) => held(o, before));
  for (const [, o] of things) drawOnce(o);
  const a = things.map(([, o]) => held(o, after));
  things.forEach(([name], i) => {
    sumB += b[i].geo + b[i].tex; sumA += a[i].geo + a[i].tex;
    rows.push(`${name.padEnd(28)} ${MB(b[i].geo)} + ${MB(b[i].tex)} MB   ${MB(a[i].geo)} + ${MB(a[i].tex)} MB`);
  });
  rows.push(`${'total'.padEnd(28)} ${MB(sumB)} MB            ${MB(sumA)} MB`);
  console.log('\n' + rows.join('\n'));
  expect(sumA).toBeLessThan(sumB);
}, 600_000);

test.skipIf(!ON)("the Moon's relief: garbage while building, old way and new", () => {
  // Allocated during the build (no collection in between), less what is kept: the old path's plain arrays.
  const keep: unknown[] = [];
  const b0 = used();
  keep.push(new THREE.SphereGeometry(1, 1536, 768));
  const m = process.memoryUsage();
  const old = m.heapUsed + m.arrayBuffers - b0;
  const k0 = used() - b0;
  const b1 = used();
  keep.push(reliefSphere(1536, 768));
  const m1 = process.memoryUsage();
  const neu = m1.heapUsed + m1.arrayBuffers - b1;
  console.log(`\nMoon relief: SphereGeometry allocated ${MB(old)} MB (kept ${MB(k0)}); reliefSphere allocated ${MB(neu)} MB (gc ${gc ? 'on' : 'OFF'})`);
  expect(keep.length).toBe(2);
}, 600_000);

test.skipIf(!ON)('sim data: heap held (left alone)', () => {
  const keep: unknown[] = [];
  const rows: string[] = [];
  const probe = (name: string, make: () => unknown) => {
    const b = used();
    keep.push(make());
    rows.push(`${name.padEnd(30)} ${MB(used() - b)} MB`);
  };
  const sys = new System(SOL);
  let cat: Catalogue | null = null;
  probe('stars.json parsed', () => (cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8'))));
  probe('a generated star system', () => buildStarSystem(cat!, cat!.stars[1]));
  probe('traffic (400 NPCs)', () => new Traffic({ sys, ports: solPorts(sys, knownSites()), econ: () => createEconomy(), t: 8e8 }));
  probe('boulder catalogue', () => new BoulderCatalogue(SOL));
  probe('ground detail material', () => groundMaterial());
  probe('terrain shadows', () => new TerrainShadows());
  probe('Moon height map (Uint16)', () => new Uint16Array(readFileSync('public/textures/moon_height.bin').buffer.slice(0)));
  console.log('\n' + rows.join('\n') + `\n(gc ${gc ? 'on' : 'OFF'})`);
  expect(keep.length).toBeGreaterThan(0);
}, 600_000);
