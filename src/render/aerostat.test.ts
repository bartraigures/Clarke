// Headless checks of the floating station's model (render/aerostat.ts): built
// as the game builds it, from the sim's figures, then measured: triangles and
// meshes far and near, broken triangles, NaNs, the envelopes inside the sim's
// spheres, the deck gear clear of the spots and the lanes in to them, the
// spot markers where the sim puts the spots, and the textures' memory. A
// second, made-up station (other counts and sizes) checks that nothing is
// special to Leeway Float. Run with --silent=false to see the figures.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { SOL, SOL_FLOATS, type BodyDef } from '../sim/sol';
import { SHIP_CLASSES } from '../sim/shipclass';
import { floatsIn, sizeOf, type Float } from '../sim/aerostat';
import { aerostatTextureBytes, buildAerostat, setAerostatNight, type AerostatLamp, envelopeShape, envelopePoint, gearPlaces, NEAR_RANGE } from './aerostat';
import { fabricSet, spotPixels } from './aerotex';

const LANDERS = Object.values(SHIP_CLASSES).filter((c) => c.airRating === 'thick' && c.fixedThrust).map((c) => sizeOf(c, c.name));
const leeway = (): Float => floatsIn(SOL, SOL_FLOATS, LANDERS)[0];
/** A made-up float: fewer, smaller envelopes, three decks on four lines (lines lie between the spots' lanes: 4 or 8 with four spots). */
function other(): Float {
  const d = SOL_FLOATS[0];
  const def: BodyDef = {
    ...d, id: 'test-float', name: 'Test Float',
    float: { ...d.float!, tonnes: 70_000, envelopes: { count: 10, radius: 180, ring: 800 }, stack: { ...d.float!.stack, levels: 3, lines: 4, drop: 700 } },
  };
  return floatsIn(SOL, [def], LANDERS)[0];
}

interface Stats { tris: number; nearTris: number; meshes: number; nearMeshes: number; nan: number; degenerate: number; inverted: number; where: string }
function stats(root: THREE.Object3D): Stats {
  root.updateMatrixWorld(true);
  const s: Stats = { tris: 0, nearTris: 0, meshes: 0, nearMeshes: 0, nan: 0, degenerate: 0, inverted: 0, where: '' };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    let inNear = false, farLevel = false;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) {
      if (p.name === 'near-detail') inNear = true;
      if (p.name === 'envelopes-far') farLevel = true;
    }
    if (farLevel || mesh.userData.notWorst) return; // the envelopes' coarse level replaces the fine one, not drawn with it (a station in nodes: the worst case is beside one node)
    const g = mesh.geometry, pos = g.attributes.position, nrm = g.attributes.normal, ix = g.index;
    const count = (ix ? ix.count : pos.count) / 3, inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
    if (inNear) { s.nearTris += count * inst; s.nearMeshes++; } else { s.tris += count * inst; s.meshes++; }
    for (let k = 0; k < pos.count; k++) if (!Number.isFinite(pos.getX(k) + pos.getY(k) + pos.getZ(k))) s.nan++;
    for (let t = 0; t < count; t++) {
      const i = ix ? ix.getX(3 * t) : 3 * t, j = ix ? ix.getX(3 * t + 1) : 3 * t + 1, k = ix ? ix.getX(3 * t + 2) : 3 * t + 2;
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, j); c.fromBufferAttribute(pos, k);
      const f = b.clone().sub(a).cross(c.clone().sub(a));
      if (f.length() < 1e-8) { s.degenerate++; continue; }
      if (nrm && (mesh.material as THREE.Material).side !== THREE.DoubleSide) {
        n.fromBufferAttribute(nrm, i).add(m.fromBufferAttribute(nrm, j)).add(m.fromBufferAttribute(nrm, k));
        if (n.lengthSq() > 1e-6 && f.dot(n) < 0) { s.inverted++; s.where ||= `${mesh.name} near ${a.toArray().map((q) => q.toFixed(1))}`; }
      }
    }
  });
  return s;
}

/** Every drawn vertex (lines and envelopes aside) in station axes, with the mesh's name. */
function vertices(root: THREE.Object3D, fn: (p: THREE.Vector3, name: string) => void): void {
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const pos = mesh.geometry.attributes.position;
    for (let k = 0; k < pos.count; k++) fn(v.fromBufferAttribute(pos, k).applyMatrix4(mesh.matrixWorld), mesh.name);
  });
}

function check(f: Float, label: string) {
  const root = buildAerostat(f);
  const s = stats(root);
  console.log(`${label}: ${s.tris} triangles always (${s.meshes} meshes), ${s.nearTris} more within ${NEAR_RANGE} m (${s.nearMeshes} meshes); textures ${(aerostatTextureBytes() / 1048576).toFixed(1)} MB`);
  expect(s.nan).toBe(0);
  expect(s.degenerate).toBe(0);
  expect(s.inverted, s.where).toBe(0);
  expect(s.tris).toBeLessThan(f.nodes ? 750_000 : 450_000);
  expect(s.nearTris).toBeLessThan(250_000);

  // The envelopes' skin stays inside the sim's sphere (the plume and keep-out rules use it).
  const envs: THREE.InstancedMesh[] = [];
  root.traverse((o) => { if (o.name === 'envelopes-near') envs.push(o as THREE.InstancedMesh); });
  const pos = envs[0].geometry.attributes.position;
  let worst = 0;
  for (let k = 0; k < pos.count; k++) worst = Math.max(worst, Math.hypot(pos.getX(k), pos.getY(k), pos.getZ(k)));
  expect(worst).toBeLessThanOrEqual(f.envelope + 1e-6);
  expect(envs.reduce((a, e) => a + e.count, 0)).toBe(f.shape.envelopes.length);

  // The spots' markers where the sim's spots are, on every deck's top.
  f.levels.forEach((l, i) => {
    for (const p of l.site.pads) {
      const m = root.getObjectByName(`pad-${i + 1}-${p.id}`)!;
      expect(m, `pad-${i + 1}-${p.id}`).toBeTruthy();
      expect(m.position.x).toBeCloseTo(p.east, 6);
      expect(m.position.y).toBeCloseTo(p.north, 6);
      expect(m.position.z).toBeCloseTo(f.shape.decks[i], 6);
    }
  });

  // Nothing drawn stands in a spot or in the lane in to it from beyond the rim, from 1.5 m over a deck to under the deck above
  // (rails and lamps at the rim are lower), and nothing stands proud of a deck's top within its rim but the deck's gear.
  const decks = f.shape.decks, th = f.shape.thick, pads = f.site.pads;
  let intrusions = 0, firstIntrusion = '';
  vertices(root, (p, name) => {
    for (let k = 0; k < decks.length; k++) {
      const z0 = decks[k] + 1.5, z1 = k ? decks[k - 1] - th - 0.01 : decks[k] + f.stack.clear;
      if (p.z < z0 || p.z > z1) continue;
      for (const pad of pads) {
        const d = Math.hypot(pad.east, pad.north), ux = d > 1e-6 ? pad.east / d : 1, uy = d > 1e-6 ? pad.north / d : 0;
        const along = (p.x - pad.east) * ux + (p.y - pad.north) * uy, across = Math.abs(-(p.x - pad.east) * uy + (p.y - pad.north) * ux);
        const inSpot = Math.hypot(p.x - pad.east, p.y - pad.north) < pad.radius;
        const inLane = along > 0 && along < f.deckRadius + f.approach.out && across < pad.radius;
        if (inSpot || inLane) { intrusions++; firstIntrusion ||= `${name} at ${p.toArray().map((q) => q.toFixed(1))} over deck ${k + 1}`; }
      }
    }
  });
  expect(intrusions, firstIntrusion).toBe(0);

  // The deck gear is placed clear of the spots and lanes, every level.
  for (let k = 0; k < decks.length; k++) {
    const g = gearPlaces(f, 101 * k);
    expect(g.length).toBeGreaterThan(4);
    for (const q of g) {
      expect(Math.hypot(q.x, q.y)).toBeLessThan(f.deckRadius - q.foot);
      for (const pad of pads) expect(Math.hypot(q.x - pad.east, q.y - pad.north)).toBeGreaterThan(pad.radius + q.foot);
    }
  }
  return root;
}

describe('floating station model', () => {
  test('Leeway Float, from the sim figures', () => {
    check(leeway(), 'Leeway Float');
  });
  test("a station in nodes (Jupiter's Weather Float): clusters, spans, habitat streets", () => {
    const wf = floatsIn(SOL, SOL_FLOATS, (rating) => Object.values(SHIP_CLASSES).filter((c) => c.airRating === rating && c.fixedThrust).map((c) => sizeOf(c, c.name))).find((f) => f.def.id === 'weatherfloat')!;
    check(wf, 'Weather Float');
    // Its lights, for the night's glows: an obstruction light on every envelope's crown and along the spans, windows down the streets, deck floodlights.
    const lamps = buildAerostat(wf).userData.lamps as AerostatLamp[];
    const n = (k: string) => lamps.filter((l) => l.kind === k).length;
    console.log(`Weather Float lamps: ${n('obstruction')} obstruction, ${n('window')} window, ${n('flood')} flood, ${n('end')} end`);
    expect(n('obstruction')).toBeGreaterThanOrEqual(wf.shape.envelopes.length);
    expect(n('window')).toBeGreaterThan(50);
    expect(n('flood')).toBeGreaterThan(0);
    expect(lamps.length).toBeLessThan(600);
    setAerostatNight(0.01, 0.5);
    setAerostatNight(0, 0);
  });
  test('another float: other counts and sizes, same code', () => {
    check(other(), 'Test Float');
  });
  test('the envelope shape is natural (lobed, flattened), inside its sphere', () => {
    const s = envelopeShape(250);
    expect(s.gores % 4).toBe(0);
    const mid = envelopePoint(s, Math.PI / s.gores, 0), tape = envelopePoint(s, 0, 0), crown = envelopePoint(s, 0, Math.PI / 2);
    expect(mid.length()).toBeCloseTo(250, 6);
    expect(tape.length()).toBeLessThan(250 - 1);
    expect(crown.z).toBeLessThan(250);
  });
});

describe('floating station pictures', () => {
  test('envelope fabric tiles seamlessly, the load tape on the gore line', () => {
    const G = 49.087;
    const t = fabricSet(G, 128);
    const w = t.width, a = t.albedo.data;
    let diff = 0;
    for (let j = 0; j < w; j++) diff = Math.max(diff, Math.abs(t.relief[j * w] - t.relief[j * w + w - 1]));
    expect(diff).toBeLessThan(0.02);
    // The tape (column 0) is darker and warmer than the middle of the gore.
    const at = (i: number, j: number, c: number) => a[4 * (j * w + i) + c];
    expect(at(0, 40, 0)).toBeLessThan(at(w / 2, 40, 0));
    expect(at(0, 40, 2)).toBeLessThan(at(0, 40, 0));
  });
  test('spot decal: paint on the ring, clear outside, soot in the middle', () => {
    const R = 35, px = 256, p = spotPixels(R, px);
    const E = R + 1, alpha = (x: number, y: number) => p.data[4 * (Math.floor(((y + E) / (2 * E)) * px) * px + Math.floor(((x + E) / (2 * E)) * px)) + 3];
    expect(alpha(E - 0.1, E - 0.1)).toBe(0);
    let painted = 0;
    for (let q = 0; q < 360; q++) if (alpha((R - 0.6) * Math.cos((q * Math.PI) / 180), (R - 0.6) * Math.sin((q * Math.PI) / 180)) > 100) painted++;
    expect(painted).toBeGreaterThan(180);
    expect(alpha(0.5 * R, 0.5 * R)).toBeLessThan(30);
    expect(alpha(1.5, 1.5)).toBeGreaterThan(40);
  });
});
