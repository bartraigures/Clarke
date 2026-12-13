// A floating station (sim/aerostat.ts): PROVISIONAL placeholder model, no art
// pass. The owner sees a concept render first; the real model replaces this
// file. Plain grey and white standard materials, lit by the existing
// pipeline; low polygon counts; no textures.
//
// Local axes as the bases': x east, y north, z up; the origin on the
// station's axis at its level (the envelopes' centres). Everything is placed
// from the station's figures (Float.shape): the envelopes on their ring, the
// truss ring between them, a gondola slung under the ring on one side, the
// tethers from the ring's nodes down to the deck's rim, the deck under the
// open middle of the ring, and its pads.
import * as THREE from 'three/webgpu';
import type { Float } from '../sim/aerostat';
import { releaseGeometryAfterUpload } from './release';

const WHITE = new THREE.MeshStandardMaterial({ color: 0xe6e3dc, roughness: 0.8, metalness: 0 });
const GREY = new THREE.MeshStandardMaterial({ color: 0x8a8d90, roughness: 0.7, metalness: 0.3 });
const DECK = new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.9, metalness: 0.1 });
const MARK = new THREE.MeshStandardMaterial({ color: 0xd8d2b0, roughness: 0.9, metalness: 0 });

type V = { x: number; y: number; z: number };
/** A straight member (box section `w` m) from a to b. */
function member(a: V, b: V, w: number, mat: THREE.Material): THREE.Mesh {
  const A = new THREE.Vector3(a.x, a.y, a.z), B = new THREE.Vector3(b.x, b.y, b.z);
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, A.distanceTo(B), w), mat);
  m.position.copy(A).add(B).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  return m;
}

/** The placeholder: envelope cluster, truss ring, gondola, tethers, deck and pads. */
export function buildAerostat(f: Float): THREE.Group {
  const g = new THREE.Group();
  g.name = `aerostat:${f.def.id}`;
  const R = f.envelope, sh = f.shape, n = sh.envelopes.length;
  const sphere = new THREE.SphereGeometry(R, 24, 12);
  for (const e of sh.envelopes) {
    const m = new THREE.Mesh(sphere, WHITE);
    m.position.set(e.x, e.y, e.z);
    g.add(m);
  }
  // Truss ring through the envelopes' centres (the members pass through their waists, where the envelopes are slung).
  for (let i = 0; i < n; i++) g.add(member(sh.envelopes[i], sh.envelopes[(i + 1) % n], 12, GREY));
  // Gondola: works and quarters, slung under the ring at one node, outboard of the deck's column.
  const [node] = sh.tethers[n - 1];
  const gp = { x: node.x * 1.05, y: node.y * 1.05, z: -R * 0.55 };
  const gondola = new THREE.Mesh(new THREE.BoxGeometry(160, 60, 50), GREY);
  gondola.position.set(gp.x, gp.y, gp.z);
  gondola.rotation.z = Math.atan2(node.y, node.x) + Math.PI / 2;
  g.add(gondola);
  g.add(member(node, { x: gp.x, y: gp.y, z: gp.z + 25 }, 6, GREY));
  // Tethers: thin lines from the ring's nodes down to the deck's rim.
  for (const [a, b] of sh.tethers) g.add(member(a, b, 1.5, GREY));
  // Deck: a flat disc, its top at the deck's height, its pads ringed.
  const thick = 4, d = sh.deck;
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(f.deckRadius, f.deckRadius, thick, 32), DECK);
  deck.rotation.x = Math.PI / 2;
  deck.position.set(d.x, d.y, d.z - thick / 2);
  g.add(deck);
  for (const p of f.def.float!.deck.pads) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(p.radius - 1.5, p.radius, 32), MARK);
    ring.position.set(d.x + p.east, d.y + p.north, d.z + 0.05);
    g.add(ring);
  }
  return releaseGeometryAfterUpload(g);
}
