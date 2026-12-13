// A floating station (sim/aerostat.ts): PROVISIONAL placeholder model, no art
// pass. The owner sees a concept render first; the real model replaces this
// file. Plain grey and white standard materials, lit by the existing
// pipeline; cheap: one instanced mesh for all the envelopes, one for all the
// decks, one set of line segments for every line and the truss ring, a box
// for the gondola. No textures.
//
// Local axes as the bases': x east, y north, z up; the origin on the
// station's axis at its level (the envelopes' centres). Everything is placed
// from the station's figures (Float.shape): the envelopes on their ring, the
// truss ring through them, the bridles from the ring down to the top deck's
// rim, the vertical lines down the stack, the decks (all one width) and their
// landing spots.
import * as THREE from 'three/webgpu';
import type { Float } from '../sim/aerostat';
import { releaseGeometryAfterUpload } from './release';

const WHITE = new THREE.MeshStandardMaterial({ color: 0xe6e3dc, roughness: 0.8, metalness: 0 });
const GREY = new THREE.MeshStandardMaterial({ color: 0x8a8d90, roughness: 0.7, metalness: 0.3 });
const DECK = new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.9, metalness: 0.1 });
const MARK = new THREE.MeshStandardMaterial({ color: 0xd8d2b0, roughness: 0.9, metalness: 0 });
const LINE = new THREE.LineBasicMaterial({ color: 0x9a9da0 });

/** The placeholder: envelope cluster, truss ring, gondola, lines, the stack of decks and their spots. */
export function buildAerostat(f: Float): THREE.Group {
  const g = new THREE.Group();
  g.name = `aerostat:${f.def.id}`;
  const R = f.envelope, sh = f.shape, n = sh.envelopes.length;
  const m4 = new THREE.Matrix4();
  // Envelopes: one instanced sphere.
  const env = new THREE.InstancedMesh(new THREE.SphereGeometry(R, 24, 12), WHITE, n);
  sh.envelopes.forEach((e, i) => env.setMatrixAt(i, m4.makeTranslation(e.x, e.y, e.z)));
  g.add(env);
  // Lines: the truss ring through the envelopes' centres, the bridles and the stack's lines.
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = sh.envelopes[i], b = sh.envelopes[(i + 1) % n];
    pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  for (const [a, b] of sh.tethers) pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(lg, LINE));
  // Gondola: works and quarters, slung under the truss ring between two envelopes.
  const a0 = Math.PI / n, rr = sh.envelopes[0] ? Math.hypot(sh.envelopes[0].x, sh.envelopes[0].y) * Math.cos(Math.PI / n) : 0;
  const gondola = new THREE.Mesh(new THREE.BoxGeometry(60, 220, 50), GREY);
  gondola.position.set(rr * Math.cos(a0), rr * Math.sin(a0), -R * 0.6);
  gondola.rotation.z = a0;
  g.add(gondola);
  // Decks: one instanced disc, its top at each deck's height; the spots' rings on each.
  const decks = new THREE.InstancedMesh(new THREE.CylinderGeometry(f.deckRadius, f.deckRadius, sh.thick, 40), DECK, sh.decks.length);
  const rx = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  sh.decks.forEach((z, i) => decks.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, 0, z - sh.thick / 2).multiply(rx)));
  g.add(decks);
  const pads = f.site.pads;
  const rings = new THREE.InstancedMesh(new THREE.RingGeometry(pads[0].radius - 1.5, pads[0].radius, 32), MARK, sh.decks.length * pads.length);
  let k = 0;
  for (const z of sh.decks) for (const p of pads) rings.setMatrixAt(k++, m4.makeTranslation(p.east, p.north, z + 0.05));
  g.add(rings);
  return releaseGeometryAfterUpload(g);
}
