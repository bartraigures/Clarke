// A strip at a base (sim/strips.ts; docs/wings.md W3): a paved runway laid
// on the apron's flat plane, with functional markings only (edge lines, a
// dashed centre line, threshold bars, touchdown-zone bars). Drawn in the
// base model's local axes (x east, y north, z up), a few centimetres over
// its ground. Plain lit materials; the markings a little brighter.
import * as THREE from 'three/webgpu';
import { STRIP, type Strip } from '../sim/strips';

const PAVE = 0x4a4a48, OVERRUN = 0x5a5850, MARK = 0xd9d6cc;

/** A strip's model, to add to its base's model (render/base.ts buildBase): its centre and bearing from the strip. */
export function buildStrip(s: Strip): THREE.Group {
  const g = new THREE.Group();
  g.name = `strip-${s.site}`;
  const mat = (color: number, offset: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0, polygonOffset: true, polygonOffsetFactor: -offset, polygonOffsetUnits: -offset });
  const pave = mat(PAVE, 1), over = mat(OVERRUN, 1), mark = mat(MARK, 2);
  // Along local +x of the group: the strip's bearing (clockwise from north) turned into the base's east-north axes.
  g.rotation.z = Math.PI / 2 - (s.bearing * Math.PI) / 180;
  g.position.set(s.east, s.north, 0);
  const L = s.length, W = s.width, O = STRIP.overrun;
  const rect = (len: number, wid: number, x: number, y: number, z: number, m: THREE.Material) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(len, wid), m);
    p.position.set(x, y, z);
    p.receiveShadow = false;
    g.add(p);
  };
  rect(L, W, 0, 0, 0.1, pave);
  rect(O, W, -(L + O) / 2, 0, 0.1, over);
  rect(O, W, (L + O) / 2, 0, 0.1, over);
  // Edge lines.
  rect(L, 0.9, 0, W / 2 - 0.8, 0.14, mark);
  rect(L, 0.9, 0, -(W / 2 - 0.8), 0.14, mark);
  // Centre line: 30 m dashes, 20 m gaps, clear of the threshold bars.
  for (let x = -L / 2 + 70; x < L / 2 - 70; x += 50) rect(30, 0.9, x + 15, 0, 0.14, mark);
  // Threshold bars and touchdown-zone bars at each end.
  for (const end of [-1, 1]) {
    const x0 = end * (L / 2 - 15);
    for (let k = -3; k <= 3; k++) if (k !== 0) rect(30, 1.8, x0, k * 3.6, 0.14, mark);
    const x1 = end * (L / 2 - 150);
    for (const y of [-7, 7]) rect(22, 3, x1, y, 0.14, mark);
  }
  return g;
}
