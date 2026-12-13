// The tender (sim/shipclass.ts TENDER; docs/jupiter.md 2): a plain stand-in
// model on the shared NPC kit until stage J5's concept renders. A squat
// base-first blunt cone, 44 m from the shield face to the port, 30 m across
// the base: the ablative base with six engines recessed round an open middle,
// a white pressure hull narrowing to the docking port, six legs on a 26 m
// circle, radiator panels folded flat on the flanks, thruster quads and
// running lights. +X is forward (the port), in metres, like every fleet model.
import * as THREE from 'three/webgpu';
import { TENDER } from '../../sim/shipclass';
import { releaseGeometryAfterUpload } from '../release';
import { V, add, box, dockingPort, lathe, npcKit, quad, rod, runningLights } from './npckit';
import { bake } from '../hullkit';

/** The six engines' circle round her axis, m, and each bell's exit radius. */
export const TENDER_ENGINE_RING = 8.5;
const BELL_R = 2.4;

let template: THREE.Group | null = null;

/** A tender, in metres (clones share the template's geometry). */
export function buildTender(): THREE.Group {
  template ??= releaseGeometryAfterUpload(makeTender());
  return template.clone();
}

function makeTender(): THREE.Group {
  const k = npcKit();
  const root = new THREE.Group();
  root.name = 'tender';
  const g = new THREE.Group();
  const xs = -TENDER.base, R = TENDER.radius, top = TENDER.port;

  // ---- the base: the ablative shield face (dark), its shoulder, and six recessed engine bays round an open middle
  lathe(g, k.shield, [[xs, 0], [xs, R - 1.2], [xs + 1.2, R], [xs + 3, R]], 48);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 6, y = TENDER_ENGINE_RING * Math.cos(a), z = TENDER_ENGINE_RING * Math.sin(a);
    // The bay (a dark well), the bell inside it ending just above the face, and its throat.
    lathe(g, k.dark, [[xs + 0.05, BELL_R * 1.2], [xs + 3.5, BELL_R * 1.2], [xs + 3.5, 0]], 20, y, z);
    lathe(g, k.bellIn, [[xs + 0.3, BELL_R], [xs + 1.4, BELL_R * 0.75], [xs + 3.2, BELL_R * 0.3], [xs + 3.2, 0]], 20, y, z, true);
  }
  // The open middle: a well through the base (her plume goes down through a pier ring's open well).
  lathe(g, k.metal, [[xs + 0.05, 3.2], [xs + 3.5, 3.2], [xs + 3.5, 3.4], [xs + 0.05, 3.4]], 24);

  // ---- the hull: white pressure cone from the shoulder to the port collar, a band of foil, windows
  lathe(g, k.white, [[xs + 3, R], [xs + 11, R - 1.5], [top - 6, 6.2], [top - 3, 4.6], [top - 3, 0]], 48);
  lathe(g, k.gold, [[xs + 5, R - 0.35], [xs + 8.5, R - 1.0], [xs + 8.5, R - 1.2], [xs + 5, R - 0.55]], 48);
  lathe(g, k.grey, [[top - 3, 4.6], [top - 1.5, 3.4], [top - 1.5, 0]], 32);
  dockingPort(g, k, top - 1.5, 2.2, 1.5);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6, x = top - 11, rr = 7.6;
    const w = add(g, new THREE.CircleGeometry(0.45, 8), i % 3 === 0 ? k.lit : k.glass, x, rr * Math.cos(a), rr * Math.sin(a));
    w.quaternion.setFromUnitVectors(V(0, 0, 1), V(0.45, Math.cos(a), Math.sin(a)).normalize());
  }

  // ---- six legs on the 26 m circle: a strut from the shoulder to a foot pad level with the soles
  const foot = -TENDER.foot;
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3, c = Math.cos(a), s = Math.sin(a);
    const hip = V(xs + 6, (R - 1.8) * c, (R - 1.8) * s), sole = V(foot + 0.4, TENDER.span * c, TENDER.span * s);
    rod(g, k.metal, hip, sole, 0.45, 8);
    rod(g, k.metal, V(xs + 1.5, (R - 0.6) * c, (R - 0.6) * s), sole.clone().lerp(hip, 0.35), 0.3, 6);
    lathe(g, k.dark, [[foot, 0], [foot, 1.6], [foot + 0.4, 1.4], [foot + 0.4, 0]], 12, sole.y, sole.z);
  }

  // ---- radiator panels folded flat on two flanks, thruster quads round the upper hull, running lights
  for (const sgn of [1, -1]) box(g, k.radiator, 12, 0.25, 6, xs + 15, sgn * 10.6, 0);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    quad(g, k, top - 8, 7.2 * Math.cos(a), 7.2 * Math.sin(a), Math.cos(a), Math.sin(a), 1.3);
  }
  runningLights(g, k, xs + 4, R, 0);

  bake(g, 1);
  root.add(g);
  // The plume: one for the six bells, from the base, aft (hidden until she burns).
  const L = 90, rp = BELL_R * Math.sqrt(6) * 1.1;
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(rp, L, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  plume.name = 'plume';
  plume.rotation.z = Math.PI / 2;
  plume.position.x = xs - L / 2;
  plume.visible = false;
  plume.userData.noBake = true;
  root.add(plume);
  return root;
}
