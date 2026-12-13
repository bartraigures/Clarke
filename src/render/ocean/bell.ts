// The bell (docs/oceans.md 3.3, stage O6): the 1 bar lift car that rides the
// well's rails on linear motors, from art/concepts/ocean-cutaway.png: a white
// pressure capsule 5 m across and 8 m tall (sim/well.ts BELL), a band of lit
// windows, heavy frame rings, guide beams with shoes and motor plates on the
// two rails (render/underwater.ts buildShaft: rails at x = +-2.9), bolted
// hatches top and bottom, and its lamps (two under it, one over:
// render/underwater.ts) in housings with their lenses where the light is.
// Centre at the origin, z up (the well's frame turned as the bell rides).
import * as THREE from 'three/webgpu';
import type { WaterMats } from '../oceanmodels';
import { C, OKit, V, at, box, cyl, disc, latheZ, panels, plain, rod, titanium, torus } from './okit';

export const BELL_SIZE = { r: 2.5, half: 4, rail: 2.9 };
/** Its lamps' lenses (m from its centre, facing down or up), as render/underwater.ts lights them. */
export const BELL_LAMPS: { p: [number, number, number]; up: boolean }[] = [
  { p: [1.4, 0, -4.3], up: false }, { p: [-1.4, 0, -4.3], up: false }, { p: [0, 1.4, 4.3], up: true },
];

export function buildBell(mats: WaterMats): THREE.Group {
  const k = new OKit();
  const { r, half } = BELL_SIZE;
  const cylHalf = half - 1.0;
  // The capsule: domed ends (ellipses 1 m deep) on a 6 m cylinder, plated in rows (geometry on the rows).
  const prof: [number, number][] = [];
  for (let q = 0; q <= 8; q++) { const a = (q / 8) * (Math.PI / 2); prof.push([-cylHalf - Math.cos(a) * 1.0, Math.sin(a) * r]); }
  for (let z = -cylHalf + 1; z < cylHalf - 0.01; z += 1) prof.push([z, r]);
  for (let q = 0; q <= 8; q++) { const a = (q / 8) * (Math.PI / 2); prof.push([cylHalf + Math.sin(a) * 1.0, Math.cos(a) * r]); }
  const pw = (2 * Math.PI * r) / 12;
  k.add('hull', latheZ(prof, 48, r), null, panels(C.white, pw, 1.0, 0.55));
  // Frame rings top and bottom, a girth band under the windows.
  for (const z of [-cylHalf, cylHalf]) {
    k.add('hull', torus(r + 0.12, 0.16, 6, 48), at(0, 0, z), plain(C.mid, 0.5));
  }
  k.add('hull', cyl(r + 0.05, r + 0.05, 0.15, 0.45, 48, true), null, titanium(C.mid, pw, 0.3, 0.4));
  k.add('hull', cyl(r + 0.05, r + 0.05, 1.75, 2.0, 48, true), null, titanium(C.mid, pw, 0.3, 0.4));
  // A band of windows (lit cabin), clear of the guide beams.
  const win = new OKit();
  for (let q = 0; q < 10; q++) {
    const a = ((q + 0.5) / 10) * Math.PI * 2;
    if (Math.abs(Math.cos(a)) > 0.93) continue; // behind the guide beams
    const n = V(Math.cos(a), Math.sin(a), 0);
    const m = new THREE.Matrix4().makeBasis(V(-Math.sin(a), Math.cos(a), 0), V(0, 0, 1), n).setPosition(n.clone().multiplyScalar(r + 0.02).setZ(1.1));
    k.add('hull', box(0.9, 1.05, 0.1), m, plain(C.dark, 0.3));
    win.add('porthole', box(0.72, 0.85, 0.04), m.clone().multiply(at(0, 0, 0.04)));
  }
  // Guide beams with shoes and the motors' reaction plates, one on each rail.
  for (const s of [-1, 1]) {
    const x = s * (r + 0.15);
    k.add('hull', box(0.3, 0.7, 2 * cylHalf + 0.6), at(x, 0, 0), plain(C.mid, 0.5));
    for (const z of [-cylHalf - 0.2, cylHalf + 0.2]) {
      k.add('hull', box(0.5, 0.9, 0.7), at(s * (BELL_SIZE.rail - 0.3), 0, z), plain(C.dark, 0.5));
      for (const y of [-0.3, 0.3]) k.add('hull', cyl(0.14, 0.14, -0.1, 0.1, 10).rotateX(Math.PI / 2), at(s * (BELL_SIZE.rail - 0.12), y, z), plain(C.black, 0.3));
    }
    for (let z = -cylHalf + 0.6; z < cylHalf - 0.3; z += 0.9) k.add('hull', box(0.12, 0.6, 0.7), at(s * (r + 0.36), 0, z), titanium([0.2, 0.22, 0.25], 0, 0, 0.3));
    // Struts from the frame rings out to the beam.
    for (const z of [-cylHalf, cylHalf]) for (const y of [-0.9, 0.9]) k.add('hull', rod(V(s * Math.sqrt(r * r - y * y), y, z), V(x, y * 0.4, z), 0.08, 5), null, plain(C.mid));
  }
  // Hatches: the lock's at the bottom (it mates with the hub's top lock), the escape hatch on top.
  for (const z of [-half, half]) {
    const sg = Math.sign(z);
    k.add('hull', cyl(0.9, 0.9, z - sg * 0.12, z + sg * 0.05, 24), null, plain(C.grey, 0.5));
    k.add('hull', torus(0.92, 0.06, 5, 24), at(0, 0, z + sg * 0.05), plain(C.steel));
    for (let q = 0; q < 12; q++) {
      const a = (q / 12) * Math.PI * 2;
      k.add('hull', cyl(0.04, 0.04, z, z + sg * 0.1, 5), at(0.78 * Math.cos(a), 0.78 * Math.sin(a), 0), plain(C.steel));
    }
  }
  // Lamps: housings with the lens at each light.
  for (const l of BELL_LAMPS) {
    const [x, y, z] = l.p, sg = l.up ? 1 : -1;
    k.add('hull', cyl(0.42, 0.42, z - sg * 0.6, z - sg * 0.02, 16), at(x, y, 0), plain(C.dark, 0.4));
    k.add('hull', torus(0.4, 0.05, 5, 18), at(x, y, z - sg * 0.02), plain(C.steel));
    win.add('lamp', disc(0.34, 16, !l.up), at(x, y, z));
  }
  const g = new THREE.Group();
  g.name = 'bell';
  g.add(k.build(mats, 'bell'));
  g.add(win.build(mats, 'bell-glow'));
  return g;
}
