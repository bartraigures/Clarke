// The gig: a tailless blended flying wing for worlds with air (docs/wings.md
// 5, art/concepts/gig-sheet.png, gig-hero.png, gig-hover.png). A thick
// lenticular centre body holding the cabin and cargo bay blends into a swept,
// tapering wing; four ducted lift fans are buried in the inner wing under
// louvred shutters top and bottom, two cruise fans ride in pods on the aft
// body and tilt up for hover; elevons along the outer trailing edge, canted
// tip fins with rudders, tricycle gear. White thermal paint over composite,
// bare grey composite on the walkway spine, the leading edges and the
// elevons; functional stencils only.
//
// Built in metres in the sim's body axes (sim/wing.ts): +X forward, +Y left,
// +Z up, the origin at her centre of mass. The skin is one smooth height field
// over the planform (two surfaces meeting at a round leading edge and a sharp
// trailing edge): every point comes from the planform (leX, teX), the
// thickness (tcAt, a NACA four-digit section) and the dihedral, so other
// parts (fans, windows, gear, stencils) sit on it exactly.
//
// Moving parts are named children (poseGig): 'elevon-l', 'elevon-r',
// 'rudder-l', 'rudder-r' (pivots on their hinge lines), 'pod-l', 'pod-r'
// (the cruise fans, tilting about Y), 'louvres' and 'rotors' (instanced),
// 'gear' (legs 'gear-nose', 'gear-l', 'gear-r', and 'gear-doors'), and a
// hidden 'plume' (the fans' warm air shows nothing: kept for main.ts's sake).
import * as THREE from 'three/webgpu';
import { markNozzle } from './nozzles';
import { releaseGeometryAfterUpload } from '../release';
import { Raster, bake, chamferBox, dataTexture, glass, glow, revolve, rodMesh, stencilText, surface } from '../hullkit';
import { GIG } from '../../sim/wing';

const D = Math.PI / 180;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// =====================================================================
// Planform, section and skin
// =====================================================================

/** Half span, m. */
export const HALF = GIG.bref / 2;
/** Nose and centre trailing edge, m along X. */
const NOSE_X = 6.68, TAIL_X = -9.52;
/** The outer wing's straight leading edge (from LE_B to the tip) and trailing edge (from TE_B). */
const LE_B: [number, number] = [4.2, 1.48], LE_TIP = -5.82;
const TE_B: [number, number] = [4.4, -7.32], TE_TIP = -7.72;
const leSlope = (LE_TIP - LE_B[1]) / (HALF - LE_B[0]);
const teSlope = (TE_TIP - TE_B[1]) / (HALF - TE_B[0]);

/** Cubic from (0, x0) level to (y1, x1) with slope m1 (the centre body's blend into the straight outer edge). */
function blend(y: number, y1: number, x0: number, x1: number, m1: number): number {
  const t = y / y1, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * x0 + (-2 * t3 + 3 * t2) * x1 + (t3 - t2) * y1 * m1;
}
/** Leading and trailing edge at span station y (either side), m along X. */
export function leX(y: number): number {
  y = Math.min(HALF, Math.abs(y));
  return y >= LE_B[0] ? LE_B[1] + (y - LE_B[0]) * leSlope : blend(y, LE_B[0], NOSE_X, LE_B[1], leSlope);
}
export function teX(y: number): number {
  y = Math.min(HALF, Math.abs(y));
  return y >= TE_B[0] ? TE_B[1] + (y - TE_B[0]) * teSlope : blend(y, TE_B[0], TAIL_X, TE_B[1], teSlope);
}
export const chordAt = (y: number) => leX(y) - teX(y);
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Thickness over chord: 19% at the centre (the cabin), 12.5% where the body meets the wing, 9% at the tip. */
export function tcAt(y: number): number {
  y = Math.abs(y);
  return y < 4.4 ? 0.19 - 0.065 * sstep(0, 4.4, y) : 0.125 - 0.035 * ((y - 4.4) / (HALF - 4.4));
}
/** NACA four-digit half thickness for t/c = 1 at chord share s (closed trailing edge). */
export const naca = (s: number) => {
  s = Math.min(1, Math.max(0, s));
  return 5 * (0.2969 * Math.sqrt(s) - 0.126 * s - 0.3516 * s * s + 0.2843 * s ** 3 - 0.1036 * s ** 4);
};
/** The mean surface's height: the wing plane 0.3 m over her centre of mass plus 2 deg of dihedral (rounded over the centre). */
export const zcAt = (y: number) => 0.3 + Math.tan(2 * D) * (Math.sqrt(y * y + 1) - 1);
/** Upper and lower share of the thickness: the centre body carries more above (the cabin). */
const kUp = (y: number) => 1.1 - 0.1 * sstep(0, 4.4, Math.abs(y));
const kLo = (y: number) => 0.9 + 0.1 * sstep(0, 4.4, Math.abs(y));

/** A point of the skin at chord share s, station y, on the upper or lower surface. */
export function skinPoint(s: number, y: number, upper: boolean, out = new THREE.Vector3()): THREE.Vector3 {
  const c = chordAt(y), t = tcAt(y) * c * naca(s);
  return out.set(leX(y) - s * c, y, zcAt(y) + (upper ? kUp(y) * t : -kLo(y) * t));
}
/** The skin's height over (x, y) in plan (clamped to the chord). */
export function skinZ(x: number, y: number, upper: boolean): number {
  const s = (leX(y) - x) / chordAt(y);
  return skinPoint(Math.min(1, Math.max(0, s)), y, upper).z;
}
const pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3(), pd = new THREE.Vector3();
/** The skin's outward normal at (s, y) (central differences in the parameters). */
export function skinNormal(s: number, y: number, upper: boolean, out = new THREE.Vector3()): THREE.Vector3 {
  const e = 1e-4;
  skinPoint(Math.min(1, s + e), y, upper, pa).sub(skinPoint(Math.max(0, s - e), y, upper, pb)); // along s (aft)
  skinPoint(s, y + e, upper, pc).sub(skinPoint(s, y - e, upper, pd)); // along y (left)
  // Upper: y x s points up; lower: s x y points down.
  return (upper ? out.crossVectors(pc, pa) : out.crossVectors(pa, pc)).normalize();
}

/** Planform area, both halves (m^2): integrated from the edges. */
export function planformArea(n = 2000): number {
  let a = 0;
  for (let i = 0; i < n; i++) a += chordAt(((i + 0.5) / n) * HALF) * (HALF / n);
  return 2 * a;
}

// =====================================================================
// Layout
// =====================================================================

/** Elevons: chord share and span stations (each side). */
const HINGE_S = 0.75, ELEVON: [number, number] = [5.2, 12.6];
/** Lift fans (left side; mirrored): centre in plan, hole radius. */
const FAN_R = 1.25, HOLE_R = 1.4;
const fanAt = (y: number, s: number): [number, number] => [leX(y) - s * chordAt(y), y];
export const LIFT_FANS: [number, number][] = [fanAt(3.15, 0.25), fanAt(6.5, 0.3)].flatMap(([x, y]) => [[x, y], [x, -y]] as [number, number][]);
/** Cruise fan pods: pivot (X, |Y|), pod radius and length ahead of and behind the pivot. */
const POD = { x: -8.55, y: 1.85, r: 1.03, fore: 3.1, aft: 0.75, fan: 0.84 };
const podZ = () => skinZ(POD.x + 0.6, POD.y, true) + 1.45;
/** Tip fins: height, cant outboard, leading-edge sweep, chord at the top, thickness. */
const FIN = { h: 2.6, cant: 12 * D, sweep: 38 * D, top: 1.0, tc: 0.09, hinge: 0.7, rud: [0.12, 0.88] as [number, number] };
/** Gear: nose and mains (hinge in plan), wheel radius; the wheels touch at -GIG.gearHeight. */
const GEAR = { nose: { x: 4.1, y: 0, r: 0.4 }, main: { x: -1.2, y: 2.4, r: 0.5 } };
const GROUND = -GIG.gearHeight;

// =====================================================================
// Materials
// =====================================================================

interface Kit {
  white: THREE.Material;
  comp: THREE.Material;
  grey: THREE.Material;
  dark: THREE.Material;
  bright: THREE.Material;
  tyre: THREE.Material;
  glass: THREE.Material;
  lit: THREE.Material;
  red: THREE.Material;
  green: THREE.Material;
  strobe: THREE.Material;
  amber: THREE.Material;
  decal: THREE.Material;
  /** Plain lit metals for the instanced and spinning parts (they carry no detail uvs: a detail map would sample one seam texel and go black). */
  fan: THREE.Material;
  slat: THREE.Material;
}
let kit: Kit | null = null;
function materials(): Kit {
  return (kit ??= {
    white: surface({ name: 'gig-white', color: 0xe2e0da, detail: 'plating', roughness: 0.42, metalness: 0.05, wear: 0.08, grime: 0.35 }),
    comp: surface({ name: 'gig-composite', color: 0x55585c, detail: 'plating', roughness: 0.6, metalness: 0.05, wear: 0.04, grime: 0.3, bare: 0x3e4043 }),
    grey: surface({ name: 'gig-grey', color: 0x9a9da1, detail: 'machinery', roughness: 0.45, metalness: 0.7, wear: 0.12, grime: 0.3 }),
    dark: surface({ name: 'gig-dark', color: 0x2a2b2e, detail: 'machinery', roughness: 0.6, metalness: 0.4, wear: 0.15, grime: 0.25 }),
    bright: surface({ name: 'gig-bright', color: 0xc2c5c9, detail: 'machinery', roughness: 0.28, metalness: 0.9, grime: 0.2 }),
    tyre: surface({ name: 'gig-tyre', color: 0x1b1b1c, detail: 'machinery', roughness: 0.92, metalness: 0, grime: 0.5 }),
    glass: glass('gig-glass'),
    lit: glow(0xd9b47a, 'gig-window-lit'),
    red: glow(0xff3020, 'gig-light-port'),
    green: glow(0x30ff60, 'gig-light-stbd'),
    strobe: glow(0xffffff, 'gig-strobe'),
    amber: glow(0xffb347, 'gig-beacon'),
    decal: decalMaterial(),
    fan: plain('gig-fan', 0xb4b7bb, 0.4, 0.75),
    slat: plain('gig-louvre', 0xd4d4d0, 0.5, 0.15),
  });
}
function plain(name: string, color: number, roughness: number, metalness: number): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  m.name = name;
  return m;
}

// Stencils: dark grey on white, in one small atlas (as the lighter's).
const LABELS = ['NO STEP', 'LIFT FAN - KEEP CLEAR', 'TOW', 'CARGO RAMP', 'CREW ACCESS', 'FAN INTAKE - KEEP CLEAR'];
const ATLAS_W = 1024, ROW = 48, ATLAS_H = 512, PAINT = [0.886, 0.878, 0.855];
function labelWidth(text: string): number { return stencilText(new Raster(1, 1), text, 0, 0, ROW * 0.62, [0, 0, 0]) + 8; }
function decalMaterial(): THREE.Material {
  const r = new Raster(ATLAS_W, ATLAS_H);
  r.rect(0, 0, ATLAS_W, ATLAS_H, PAINT, 1);
  LABELS.forEach((t, i) => stencilText(r, t, 8, i * ROW + ROW * 0.19, ROW * 0.62, [0.17, 0.17, 0.18]));
  const bytes = r.bytes();
  for (let i = 0; i < ATLAS_W * ATLAS_H; i++) {
    const d = Math.abs(bytes[i * 4] / 255 - PAINT[0]) + Math.abs(bytes[i * 4 + 1] / 255 - PAINT[1]) + Math.abs(bytes[i * 4 + 2] / 255 - PAINT[2]);
    bytes[i * 4 + 3] = Math.min(255, Math.round((d / 0.9) * 255 * 1.6));
  }
  const tex = dataTexture(bytes, ATLAS_W, ATLAS_H, { srgb: true, repeat: false, name: 'gig-labels' });
  const m = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, roughness: 0.5, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.name = 'gig-labels';
  m.userData.previewMap = tex;
  m.userData.previewColor = 0xffffff;
  return m;
}

// =====================================================================
// Geometry helpers
// =====================================================================

/** Triangle soups per material, emitted as meshes into a group. */
class Soup {
  private b = new Map<THREE.Material, { p: number[]; n: number[]; uv: number[] | null }>();
  tri(m: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, na: THREE.Vector3, nb: THREE.Vector3, nc: THREE.Vector3, uv?: [number, number][]): void {
    let e = this.b.get(m);
    if (!e) this.b.set(m, (e = { p: [], n: [], uv: uv ? [] : null }));
    // Wind to agree with the shading normal.
    pa.subVectors(b, a); pb.subVectors(c, a);
    const flip = pc.crossVectors(pa, pb).dot(pd.copy(na).add(nb).add(nc)) < 0;
    const vs = flip ? [[a, na, 0], [c, nc, 2], [b, nb, 1]] as const : [[a, na, 0], [b, nb, 1], [c, nc, 2]] as const;
    for (const [v, n, k] of vs) {
      e.p.push(v.x, v.y, v.z); e.n.push(n.x, n.y, n.z);
      if (e.uv && uv) e.uv.push(uv[k][0], uv[k][1]);
    }
  }
  quad(m: THREE.Material, p: THREE.Vector3[], n: THREE.Vector3[], uv?: [number, number][]): void {
    // Split along the shorter diagonal.
    const d02 = p[0].distanceToSquared(p[2]), d13 = p[1].distanceToSquared(p[3]);
    if (d02 <= d13) {
      this.tri(m, p[0], p[1], p[2], n[0], n[1], n[2], uv && [uv[0], uv[1], uv[2]]);
      this.tri(m, p[0], p[2], p[3], n[0], n[2], n[3], uv && [uv[0], uv[2], uv[3]]);
    } else {
      this.tri(m, p[0], p[1], p[3], n[0], n[1], n[3], uv && [uv[0], uv[1], uv[3]]);
      this.tri(m, p[1], p[2], p[3], n[1], n[2], n[3], uv && [uv[1], uv[2], uv[3]]);
    }
  }
  /** A flat polygon (fan from its centroid), facing `out`. */
  poly(m: THREE.Material, pts: THREE.Vector3[], out: THREE.Vector3): void {
    const c = new THREE.Vector3();
    for (const p of pts) c.add(p);
    c.divideScalar(pts.length);
    const n = out.clone().normalize();
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if (a.distanceToSquared(b) < 1e-10) continue;
      this.tri(m, c, a, b, n, n, n);
    }
  }
  emit(g: THREE.Object3D, shift?: THREE.Vector3): void {
    for (const [m, e] of this.b) {
      if (!e.p.length) continue;
      const geo = new THREE.BufferGeometry();
      const p = new Float32Array(e.p);
      if (shift) for (let i = 0; i < p.length; i += 3) { p[i] -= shift.x; p[i + 1] -= shift.y; p[i + 2] -= shift.z; }
      geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(e.n), 3));
      if (e.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(e.uv), 2));
      const mesh = new THREE.Mesh(geo, m);
      if (e.uv) mesh.userData.uv = 'keep';
      g.add(mesh);
    }
    this.b.clear();
  }
}

/** Chord shares: cosine-spaced (fine at both edges), with the given values snapped in. */
function sList(n: number, snap: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push((1 - Math.cos((Math.PI * i) / n)) / 2);
  for (const v of snap) {
    let k = 1;
    for (let i = 1; i < n; i++) if (Math.abs(out[i] - v) < Math.abs(out[k] - v)) k = i;
    out[k] = v;
  }
  return out;
}
/** Span stations from a to b (a < b), about `step` apart, with the given stations included. */
function yList(a: number, b: number, step: number, must: number[]): number[] {
  const pts = new Set<number>([a, b, ...must.filter((v) => v > a && v < b)]);
  const sorted = [...pts].sort((p, q) => p - q);
  const out: number[] = [];
  for (let k = 0; k < sorted.length - 1; k++) {
    const n = Math.max(1, Math.round((sorted[k + 1] - sorted[k]) / step));
    for (let i = 0; i < n; i++) out.push(sorted[k] + ((sorted[k + 1] - sorted[k]) * i) / n);
  }
  out.push(b);
  return out;
}

/**
 * A patch of skin over chord shares ss and stations ys, `lift` m out along the
 * normal; `pick` gives each cell's material (null: leave it out).
 */
function skinPatch(soup: Soup, ss: number[], ys: number[], upper: boolean, lift: number, pick: (s: number, y: number) => THREE.Material | null): void {
  const P: THREE.Vector3[][] = [], N: THREE.Vector3[][] = [];
  for (const y of ys) {
    const pr: THREE.Vector3[] = [], nr: THREE.Vector3[] = [];
    for (const s of ss) {
      const n = skinNormal(s, y, upper);
      pr.push(skinPoint(s, y, upper).addScaledVector(n, lift));
      nr.push(n);
    }
    P.push(pr); N.push(nr);
  }
  for (let j = 0; j + 1 < ys.length; j++) {
    for (let i = 0; i + 1 < ss.length; i++) {
      const m = pick((ss[i] + ss[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2);
      if (!m) continue;
      soup.quad(m, [P[j][i], P[j][i + 1], P[j + 1][i + 1], P[j + 1][i]], [N[j][i], N[j][i + 1], N[j + 1][i + 1], N[j + 1][i]]);
    }
  }
}

/** The section outline at station y between chord shares s0 and s1 (upper aft-to-fore... as a closed loop: upper s0..s1, lower s1..s0). */
function sectionLoop(y: number, s0: number, s1: number, n = 12): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) pts.push(skinPoint(s0 + ((s1 - s0) * i) / n, y, true));
  for (let i = n; i >= 0; i--) pts.push(skinPoint(s0 + ((s1 - s0) * i) / n, y, false));
  return pts;
}

// =====================================================================
// Build
// =====================================================================

let template: THREE.Group | null = null;

/** A gig: gear down, elevons and rudders neutral, pods forward, louvres shut. Copies share geometry and materials. */
export function buildGig(): THREE.Group {
  template ??= releaseGeometryAfterUpload(makeGig());
  const g = template.clone();
  poseGig(g, { elevL: 0, elevR: 0, rudder: 0, tilt: 0, louvre: 0, gear: 1, spin: 0 });
  return g;
}

function makeGig(): THREE.Group {
  const k = materials();
  const g = new THREE.Group();
  g.name = 'gig';
  const body = new THREE.Group();
  g.add(body);
  const soup = new Soup();

  // ---- the skin: two height fields, holes for the lift fans, the elevons cut out
  const SS = sList(64, [0.035, 0.3, 0.68, HINGE_S]);
  const must = [1.45, 3.6, ...ELEVON].flatMap((v) => [v, -v]);
  const YS = yList(-HALF, HALF, 0.15, [0, ...must]);
  const inHole = (s: number, y: number) => {
    const x = leX(y) - s * chordAt(y);
    return LIFT_FANS.some(([fx, fy]) => Math.hypot(x - fx, y - fy) < HOLE_R);
  };
  const inElevon = (s: number, y: number) => s > HINGE_S && Math.abs(y) > ELEVON[0] && Math.abs(y) < ELEVON[1];
  for (const upper of [true, false]) {
    skinPatch(soup, SS, YS, upper, 0, (s, y) => {
      if (inHole(s, y) || inElevon(s, y)) return null;
      const ay = Math.abs(y);
      if (upper && ay < 1.45 && s > 0.3 && s < 0.68) return k.comp; // walkway spine
      if (ay > 3.6 && s < 0.035) return k.comp; // leading-edge erosion strip
      return k.white;
    });
  }
  // Tip caps (under the fins).
  for (const side of [1, -1]) soup.poly(k.white, sectionLoop(side * HALF, 0, 1, 16), V(0, side, 0));
  // The elevon wells: the hinge face and the end faces of the cut.
  for (const side of [1, -1]) {
    const ys = yList(ELEVON[0], ELEVON[1], 0.5, []).map((y) => y * side);
    for (let j = 0; j + 1 < ys.length; j++) {
      const a = skinPoint(HINGE_S, ys[j], true), b = skinPoint(HINGE_S, ys[j + 1], true), c = skinPoint(HINGE_S, ys[j + 1], false), d = skinPoint(HINGE_S, ys[j], false);
      const n = V(-1, 0, 0);
      soup.quad(k.dark, [a, b, c, d], [n, n, n, n]);
    }
    for (const y of ELEVON) soup.poly(k.dark, sectionLoop(side * y, HINGE_S, 1), V(0, y === ELEVON[0] ? side : -side, 0));
  }

  // ---- the cockpit glazing: a band round the nose, six panes in a dark frame
  {
    const s0 = 0.03, s1 = 0.072, yw = 1.75, panes = 6, gap = 0.07;
    skinPatch(soup, sList(6, []).map((t) => s0 - 0.006 + t * (s1 - s0 + 0.012)), yList(-yw - 0.08, yw + 0.08, 0.1, [0]), true, 0.012, () => k.dark);
    for (let i = 0; i < panes; i++) {
      const y0 = -yw + (i * 2 * yw) / panes + gap / 2, y1 = -yw + ((i + 1) * 2 * yw) / panes - gap / 2;
      skinPatch(soup, sList(4, []).map((t) => s0 + t * (s1 - s0)), yList(y0, y1, 0.1, []), true, 0.022, () => (i === 2 ? k.lit : k.glass));
    }
  }

  // ---- seams and panels: the belly ramp, the crew door, gear bays (dark outlines a few mm proud)
  const outline = (x0: number, x1: number, y0: number, y1: number, upper: boolean, w = 0.05) => {
    const strip = (xa: number, xb: number, ya: number, yb: number) => {
      const n = Math.max(2, Math.ceil(Math.max(Math.abs(xb - xa), Math.abs(yb - ya)) / 0.3));
      for (let i = 0; i < n; i++) {
        const q = [0, 1].flatMap((t) => [i + t]).map((t) => t / n);
        const p = q.map((t) => [xa + (xb - xa) * t, ya + (yb - ya) * t]);
        const dx = xb - xa, dy = yb - ya, L = Math.hypot(dx, dy), ox = (-dy / L) * w * 0.5, oy = (dx / L) * w * 0.5;
        const pts = [[p[0][0] - ox, p[0][1] - oy], [p[1][0] - ox, p[1][1] - oy], [p[1][0] + ox, p[1][1] + oy], [p[0][0] + ox, p[0][1] + oy]]
          .map(([x, y]) => V(x, y, skinZ(x, y, upper) + (upper ? 0.008 : -0.008)));
        const nn = V(0, 0, upper ? 1 : -1);
        soup.quad(k.dark, pts, [nn, nn, nn, nn]);
      }
    };
    strip(x0, x1, y0, y0); strip(x1, x1, y0, y1); strip(x1, x0, y1, y1); strip(x0, x0, y1, y0);
  };
  outline(-8.6, -4.4, -1.25, 1.25, false); // cargo ramp
  outline(2.3, 3.5, -0.55, 0.55, true); // crew hatch (on top, behind the cockpit)
  outline(-3.6, -2.8, 0.9, 1.35, true, 0.04); // access panels
  outline(-3.6, -2.8, -1.35, -0.9, true, 0.04);

  // ---- tip fins with their rudders (cut out; on pivots below)
  const finPoint = (s: number, eta: number, side: number, outer: boolean, out = new THREE.Vector3()) => {
    const h = eta * FIN.h;
    const c = chordAt(HALF) + (FIN.top - chordAt(HALF)) * eta;
    const le = leX(HALF) - h * Math.tan(FIN.sweep);
    const t = FIN.tc * c * naca(s);
    const ny = side * Math.cos(FIN.cant), nz = -Math.sin(FIN.cant); // the outer face's normal
    const sg = outer ? 1 : -1;
    return out.set(le - s * c, side * (HALF + h * Math.sin(FIN.cant)) + sg * t * ny, zcAt(HALF) + h * Math.cos(FIN.cant) + sg * t * nz);
  };
  const finNormal = (s: number, eta: number, side: number, outer: boolean) => {
    const e = 1e-4;
    finPoint(Math.min(1, s + e), eta, side, outer, pa).sub(finPoint(Math.max(0, s - e), eta, side, outer, pb));
    finPoint(s, Math.min(1, eta + e), side, outer, pc).sub(finPoint(s, Math.max(0, eta - e), side, outer, pd));
    const n = new THREE.Vector3().crossVectors(pc, pa).normalize();
    const want = V(0, side * Math.cos(FIN.cant) * (outer ? 1 : -1), -Math.sin(FIN.cant) * (outer ? 1 : -1));
    if (n.dot(want) < 0 && s > 0.02) n.negate();
    else if (s <= 0.02) { if (n.x < 0) n.negate(); }
    return n;
  };
  const finPatch = (sp: Soup, mat: THREE.Material, side: number, ss: number[], es: number[], skip: (s: number, e: number) => boolean) => {
    for (const outer of [true, false]) {
      const P = es.map((e) => ss.map((s) => finPoint(s, e, side, outer)));
      const N = es.map((e) => ss.map((s) => finNormal(s, e, side, outer)));
      for (let j = 0; j + 1 < es.length; j++) for (let i = 0; i + 1 < ss.length; i++) {
        if (skip((ss[i] + ss[i + 1]) / 2, (es[j] + es[j + 1]) / 2)) continue;
        sp.quad(mat, [P[j][i], P[j][i + 1], P[j + 1][i + 1], P[j + 1][i]], [N[j][i], N[j][i + 1], N[j + 1][i + 1], N[j + 1][i]]);
      }
    }
  };
  const FS = sList(24, [FIN.hinge]);
  const FE = yList(0, 1, 0.08, FIN.rud);
  const finLoop = (side: number, eta: number, s0: number, s1: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) pts.push(finPoint(s0 + ((s1 - s0) * i) / 10, eta, side, true));
    for (let i = 10; i >= 0; i--) pts.push(finPoint(s0 + ((s1 - s0) * i) / 10, eta, side, false));
    return pts;
  };
  const inRudder = (s: number, e: number) => s > FIN.hinge && e > FIN.rud[0] && e < FIN.rud[1];
  for (const side of [1, -1]) {
    finPatch(soup, k.white, side, FS, FE, inRudder);
    const up = V(-Math.tan(FIN.sweep) * 0.3, side * Math.sin(FIN.cant), Math.cos(FIN.cant));
    soup.poly(k.white, finLoop(side, 1, 0, 1), up);
    for (const e of FIN.rud) soup.poly(k.dark, finLoop(side, e, FIN.hinge, 1), e === FIN.rud[0] ? up : up.clone().negate());
    // Strobe and nav light at the fin's top trailing edge, and at the tip's leading edge.
    const top = finPoint(1, 0.97, side, true);
    const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), k.strobe);
    strobe.position.copy(top).add(V(-0.05, 0, 0));
    body.add(strobe);
    const nav = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), side > 0 ? k.red : k.green);
    nav.position.copy(skinPoint(0.02, side * (HALF - 0.25), true)).add(V(0.06, 0, 0.02));
    body.add(nav);
  }

  // ---- lift fans: duct walls, rims top and bottom, stator struts, a dark floor under the rotor's hub
  const rimSides = 48;
  for (const [fx, fy] of LIFT_FANS) {
    for (let i = 0; i < rimSides; i++) {
      const a0 = (i / rimSides) * Math.PI * 2, a1 = ((i + 1) / rimSides) * Math.PI * 2;
      const ring = (r: number, a: number) => [fx + r * Math.cos(a), fy + r * Math.sin(a)] as const;
      // Duct wall (facing the fan's axis).
      const [x0, y0] = ring(FAN_R, a0), [x1, y1] = ring(FAN_R, a1);
      const wall = [V(x0, y0, skinZ(x0, y0, true)), V(x1, y1, skinZ(x1, y1, true)), V(x1, y1, skinZ(x1, y1, false)), V(x0, y0, skinZ(x0, y0, false))];
      const n0 = V(-Math.cos(a0), -Math.sin(a0), 0), n1 = V(-Math.cos(a1), -Math.sin(a1), 0);
      soup.quad(k.grey, wall, [n0, n1, n1, n0]);
      // Rims: a flat ring on each face, a few mm proud.
      for (const upper of [true, false]) {
        const r0 = upper ? FAN_R - 0.05 : FAN_R + 0.01, r1 = HOLE_R + 0.24, lift = upper ? 0.018 : -0.018;
        const nn = V(0, 0, upper ? 1 : -1);
        for (let q = 0; q < 3; q++) {
          const ra = r0 + ((r1 - r0) * q) / 3, rb = r0 + ((r1 - r0) * (q + 1)) / 3;
          const pts = [ring(ra, a0), ring(rb, a0), ring(rb, a1), ring(ra, a1)].map(([x, y]) => V(x, y, skinZ(x, y, upper) + lift));
          soup.quad(k.grey, pts, [nn, nn, nn, nn]);
        }
      }
    }
    const zm = (skinZ(fx, fy, true) + skinZ(fx, fy, false)) / 2;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      body.add(rodMesh(k.dark, V(fx, fy, zm - 0.12), V(fx + FAN_R * Math.cos(a), fy + FAN_R * Math.sin(a), zm - 0.12), 0.035, 6));
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.26, 20).rotateX(Math.PI / 2), k.grey);
    hub.position.set(fx, fy, zm - 0.12);
    body.add(hub);
  }

  // ---- markings
  const label = (text: string, x: number, y: number, along: number, size: number, upper: boolean) => {
    const i = LABELS.indexOf(text);
    const wPx = labelWidth(text), L = (wPx / (ROW * 0.62)) * size, H = size / 0.62;
    const ux = Math.cos(along), uy = Math.sin(along), vx = -uy, vy = ux;
    const u0 = 0, u1 = wPx / ATLAS_W, v1 = 1 - (i * ROW) / ATLAS_H, v0 = 1 - ((i + 1) * ROW) / ATLAS_H;
    const n = 8;
    const corner = (t: number, q: number) => {
      const px = x + (t - 0.5) * L * ux + (q - 0.5) * H * vx * (upper ? 1 : -1), py = y + (t - 0.5) * L * uy + (q - 0.5) * H * vy * (upper ? 1 : -1);
      return V(px, py, skinZ(px, py, upper) + (upper ? 0.012 : -0.012));
    };
    const nn = V(0, 0, upper ? 1 : -1);
    for (let j = 0; j < n; j++) {
      const t0 = j / n, t1 = (j + 1) / n;
      soup.quad(k.decal, [corner(t0, 0), corner(t1, 0), corner(t1, 1), corner(t0, 1)], [nn, nn, nn, nn],
        [[u0 + (u1 - u0) * t0, v0], [u0 + (u1 - u0) * t1, v0], [u0 + (u1 - u0) * t1, v1], [u0 + (u1 - u0) * t0, v1]]);
    }
  };
  for (const [fx, fy] of LIFT_FANS) {
    label('NO STEP', fx + 1.85, fy, -Math.PI / 2 * Math.sign(fy), 0.16, true);
    label('LIFT FAN - KEEP CLEAR', fx - 1.75, fy, Math.PI / 2 * Math.sign(fy), 0.12, false);
  }
  label('CREW ACCESS', 1.95, 0, -Math.PI / 2, 0.13, true);
  label('CARGO RAMP', -6.5, 0, Math.PI / 2, 0.18, false);
  label('TOW', GEAR.nose.x + 0.9, 0, Math.PI / 2, 0.14, false);
  for (const side of [1, -1]) label('FAN INTAKE - KEEP CLEAR', POD.x + 3.4, side * POD.y, Math.PI / 2, 0.11, true);

  // ---- lights: beacons top and bottom, landing lights in the nose
  for (const upper of [true, false]) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 6), k.amber);
    b.position.set(-3.2, 0, skinZ(-3.2, 0, upper) + (upper ? 0.04 : -0.04));
    body.add(b);
  }
  for (const side of [1, -1]) {
    const l = new THREE.Mesh(new THREE.CircleGeometry(0.12, 12).rotateY(Math.PI / 2), k.strobe);
    l.position.copy(skinPoint(0.004, side * 2.3, false)).add(V(0.02, 0, 0));
    body.add(l);
  }

  // ---- puffers (bleed-air reaction control for hover): ports at the tips and the nose
  const puffer = (p: THREE.Vector3, dir: THREE.Vector3) => {
    const n = new THREE.Group();
    n.position.copy(p);
    n.quaternion.setFromUnitVectors(V(1, 0, 0), dir.clone().normalize());
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.05, 12).rotateZ(-Math.PI / 2), k.dark);
    n.add(ring);
    markNozzle(n, 0.03, 0.35);
    body.add(n);
  };
  for (const side of [1, -1]) {
    const y = side * (HALF - 1.0), x = leX(y) - 0.55 * chordAt(y);
    puffer(V(x, y, skinZ(x, y, true)), V(0, 0, 1));
    puffer(V(x, y, skinZ(x, y, false)), V(0, 0, -1));
  }
  for (const upper of [true, false]) puffer(V(5.2, 0, skinZ(5.2, 0, upper)), V(0, 0, upper ? 1 : -1));
  for (const side of [1, -1]) puffer(skinPoint(0.97, side * 2.6, true).add(V(-0.05, 0, 0)), V(0, side, 0));

  soup.emit(body);

  // ---- elevons on their hinges
  for (const side of [1, -1]) {
    const sp = new Soup();
    const ys = yList(ELEVON[0] + 0.03, ELEVON[1] - 0.03, 0.15, []).map((y) => y * side);
    const ss = SS.filter((s) => s >= HINGE_S);
    for (const upper of [true, false]) skinPatch(sp, ss, side > 0 ? ys : [...ys].reverse(), upper, 0, () => k.comp);
    for (const y of [ELEVON[0] + 0.03, ELEVON[1] - 0.03]) sp.poly(k.comp, sectionLoop(side * y, HINGE_S, 1), V(0, y < 8 ? -side : side, 0));
    // A rounded nose at the hinge: a half-cylinder across the cut.
    const a = skinPoint(HINGE_S, side * ELEVON[0], false).add(skinPoint(HINGE_S, side * ELEVON[0], true)).multiplyScalar(0.5);
    const b = skinPoint(HINGE_S, side * ELEVON[1], false).add(skinPoint(HINGE_S, side * ELEVON[1], true)).multiplyScalar(0.5);
    const pivot = new THREE.Group();
    pivot.name = side > 0 ? 'elevon-l' : 'elevon-r';
    pivot.position.copy(a);
    pivot.userData.axis = b.clone().sub(a).normalize().toArray();
    sp.emit(pivot, a);
    const ha = skinPoint(HINGE_S + 0.004, side * ELEVON[0], true), hb = skinPoint(HINGE_S + 0.004, side * ELEVON[0], false);
    pivot.add(rodMesh(k.comp, a.clone().sub(a), b.clone().sub(a), Math.max(0.04, ha.distanceTo(hb) / 2 - 0.005), 10));
    bake(pivot, 1);
    g.add(pivot);
  }

  // ---- rudders
  for (const side of [1, -1]) {
    const sp = new Soup();
    const ss = FS.filter((s) => s >= FIN.hinge);
    const es = yList(FIN.rud[0] + 0.01, FIN.rud[1] - 0.01, 0.08, []);
    finPatch(sp, k.white, side, ss, es, () => false);
    const up = V(-Math.tan(FIN.sweep) * 0.3, side * Math.sin(FIN.cant), Math.cos(FIN.cant));
    sp.poly(k.white, finLoop(side, FIN.rud[0] + 0.01, FIN.hinge, 1), up.clone().negate());
    sp.poly(k.white, finLoop(side, FIN.rud[1] - 0.01, FIN.hinge, 1), up);
    const a = finPoint(FIN.hinge, FIN.rud[0], side, true).add(finPoint(FIN.hinge, FIN.rud[0], side, false)).multiplyScalar(0.5);
    const b = finPoint(FIN.hinge, FIN.rud[1], side, true).add(finPoint(FIN.hinge, FIN.rud[1], side, false)).multiplyScalar(0.5);
    const pivot = new THREE.Group();
    pivot.name = side > 0 ? 'rudder-l' : 'rudder-r';
    pivot.position.copy(a);
    pivot.userData.axis = b.clone().sub(a).normalize().toArray();
    sp.emit(pivot, a);
    bake(pivot, 1);
    g.add(pivot);
  }

  // ---- cruise fan pods: pylon (fixed) and the pod (tilting about Y at the pivot)
  const zP = podZ();
  const podGeo = revolve([
    [-POD.aft, 0.7], [-POD.aft, 0.8], [-0.2, 0.93], [0.8, 1.0], [2.0, POD.r], [2.7, 0.99], [POD.fore - 0.06, 0.94], [POD.fore, 0.88],
    [POD.fore - 0.07, 0.85], [2.4, POD.fan + 0.01], [0.6, 0.8], [-POD.aft, 0.7],
  ], 40);
  const spinner = revolve([[2.05, 0.31], [2.35, 0.27], [2.6, 0.15], [2.72, 0]], 20);
  const plug = revolve([[0.6, 0], [0.6, 0.36], [-0.2, 0.3], [-POD.aft - 0.3, 0.06], [-POD.aft - 0.32, 0]], 20, true); // fore to aft: flip to face out
  for (const side of [1, -1]) {
    const y = side * POD.y;
    // Pylon: a faired blade from the skin to the pod's belly.
    const zs = skinZ(POD.x + 0.6, y, true);
    const py = new THREE.Mesh(chamferBox(2.6, 0.32, zP - POD.r - zs + 0.35, 0.12), k.white);
    py.position.set(POD.x + 0.75, y, (zs - 0.2 + zP - POD.r + 0.15) / 2);
    body.add(py);
    const pod = new THREE.Group();
    pod.name = side > 0 ? 'pod-l' : 'pod-r';
    pod.position.set(POD.x, y, zP);
    pod.add(new THREE.Mesh(podGeo, k.white));
    // The lip and the nozzle ring in bare metal, the fan face dark behind the rotor, stators.
    const lip = new THREE.Mesh(revolve([[POD.fore - 0.25, 0.97], [POD.fore - 0.06, 0.945], [POD.fore, 0.885], [POD.fore - 0.07, 0.855]], 40), k.bright);
    lip.position.x = 0.004;
    lip.scale.set(1, 1.006, 1.006);
    pod.add(lip);
    pod.add(new THREE.Mesh(revolve([[-POD.aft - 0.002, 0.69], [-POD.aft - 0.002, 0.81], [-POD.aft + 0.12, 0.83]], 40), k.dark));
    const face = new THREE.Mesh(new THREE.CircleGeometry(POD.fan + 0.01, 32).rotateY(Math.PI / 2), k.comp);
    face.position.x = 1.8;
    pod.add(face);
    const back = new THREE.Mesh(new THREE.CircleGeometry(0.72, 32).rotateY(-Math.PI / 2), k.dark);
    back.position.x = 0.55;
    pod.add(back);
    pod.add(new THREE.Mesh(spinner, k.grey));
    pod.add(new THREE.Mesh(plug, k.dark));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const st = new THREE.Mesh(chamferBox(0.25, 0.03, POD.fan - 0.3, 0.01), k.dark);
      st.position.set(1.9, Math.cos(a) * (0.3 + (POD.fan - 0.3) / 2), Math.sin(a) * (0.3 + (POD.fan - 0.3) / 2));
      st.rotation.x = a - Math.PI / 2;
      pod.add(st);
    }
    // Hinge fittings at the pivot.
    pod.add(rodMesh(k.grey, V(0, -0.2, -POD.r + 0.05), V(0, 0.2, -POD.r + 0.05), 0.12, 10));
    bake(pod, 1, []);
    // Its rotor (spins): blades round a hub.
    const rotor = new THREE.Mesh(rotorGeometry(POD.fan - 0.02, 0.31, 16), k.fan);
    rotor.name = 'pod-rotor';
    rotor.rotation.y = Math.PI / 2; // the rotor's axis (Z) along the pod's X
    rotor.position.x = 2.1;
    rotor.userData.noBake = true;
    pod.add(rotor);
    g.add(pod);
  }
  bake(body, 1);

  // ---- lift fan rotors and louvres (instanced: one call each)
  {
    const rotors = new THREE.InstancedMesh(rotorGeometry(FAN_R - 0.02, 0.3, 18), k.fan, LIFT_FANS.length);
    rotors.name = 'rotors';
    rotors.frustumCulled = false;
    rotors.userData.at = LIFT_FANS.map(([fx, fy]) => [fx, fy, (skinZ(fx, fy, true) + skinZ(fx, fy, false)) / 2 + 0.05]);
    g.add(rotors);
    const N = 7, w = (2 * FAN_R) / N;
    const slats: number[][] = [];
    for (const [fx, fy] of LIFT_FANS) {
      for (const upper of [true, false]) {
        for (let i = 0; i < N; i++) {
          const dx = -FAN_R + (i + 0.5) * w;
          // Each slat inside the duct wall (its corners too), a little under the skin.
          const len = 2 * Math.sqrt(Math.max(0.01, (FAN_R - 0.02) ** 2 - (Math.abs(dx) + w * 0.35) ** 2));
          const x = fx + dx;
          const zz = skinZ(x, fy, upper) + (upper ? -0.025 : 0.025);
          // Shut, each lies along the skin's chordwise slope there (turned about Y: positive tips its front edge down).
          const slope = -Math.atan2(skinZ(x + 0.05, fy, upper) - skinZ(x - 0.05, fy, upper), 0.1);
          // ...and is rolled to its spanwise slope (the skin thins and rises outboard).
          const roll = Math.atan2(skinZ(x, fy + len / 2, upper) - skinZ(x, fy - len / 2, upper), len);
          slats.push([x, fy, zz, len, w * 1.04, upper ? 1 : -1, slope, roll]);
        }
      }
    }
    const louvres = new THREE.InstancedMesh(chamferBox(1, 1, 0.035, 0.012), k.slat, slats.length);
    louvres.name = 'louvres';
    louvres.frustumCulled = false;
    louvres.userData.slats = slats;
    g.add(louvres);
  }

  // ---- gear: nose and mains, each a leg on a hinge with its wheels; doors that hang open
  const gear = new THREE.Group();
  gear.name = 'gear';
  const leg = (name: string, x: number, y: number, r: number, twin: number, foldAxis: THREE.Vector3, fold: number) => {
    const hz = skinZ(x, y, false) + 0.35;
    const pivot = new THREE.Group();
    pivot.name = name;
    pivot.position.set(x, y, hz);
    pivot.userData.axis = foldAxis.toArray();
    pivot.userData.fold = fold;
    const axle = GROUND + r - hz;
    pivot.add(rodMesh(k.grey, V(0, 0, 0.1), V(0, 0, axle + r * 0.9), 0.14, 12)); // strut
    pivot.add(rodMesh(k.bright, V(0, 0, axle + r * 1.5), V(0, 0, axle + 0.1), 0.09, 10)); // oleo
    pivot.add(rodMesh(k.grey, V(0, -twin - 0.12, axle), V(0, twin + 0.12, axle), 0.07, 8)); // axle
    pivot.add(rodMesh(k.grey, V(0, -0.35, 0.05), V(0, 0.35, 0.05), 0.11, 10)); // trunnion
    pivot.add(rodMesh(k.dark, V(0.0, 0, -0.1), V(0.55, 0, axle * 0.45), 0.05, 6)); // drag brace
    for (const s of [-1, 1]) {
      const t = new THREE.Mesh(revolve([[-0.13, r * 0.62], [-0.15, r * 0.85], [-0.12, r * 0.98], [0, r], [0.12, r * 0.98], [0.15, r * 0.85], [0.13, r * 0.62]], 24), k.tyre);
      t.rotation.z = Math.PI / 2; // axis along Y
      t.position.set(0, s * twin, axle);
      pivot.add(t);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.64, r * 0.64, 0.24, 20), k.grey);
      hub.position.set(0, s * twin, axle);
      pivot.add(hub);
    }
    if (name === 'gear-nose') {
      const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.07, 10).rotateY(Math.PI / 2), k.strobe);
      lamp.position.set(0.16, 0, axle + r * 1.7);
      pivot.add(lamp);
    }
    bake(pivot, 1);
    gear.add(pivot);
  };
  leg('gear-nose', GEAR.nose.x, 0, GEAR.nose.r, 0.24, V(0, 1, 0), Math.PI / 2); // folds aft
  leg('gear-l', GEAR.main.x, GEAR.main.y, GEAR.main.r, 0.3, V(1, 0, 0), -Math.PI / 2); // folds in (towards -Y)
  leg('gear-r', GEAR.main.x, -GEAR.main.y, GEAR.main.r, 0.3, V(1, 0, 0), Math.PI / 2);
  // Doors and open bays (shown with the gear down).
  const doors = new THREE.Group();
  doors.name = 'gear-doors';
  {
    const sp = new Soup();
    const bay = (x0: number, x1: number, y0: number, y1: number) => {
      const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => V(x, y, skinZ(x, y, false) - 0.006));
      const nn = V(0, 0, -1);
      sp.quad(k.dark, pts, [nn, nn, nn, nn]);
    };
    bay(GEAR.nose.x - 1.9, GEAR.nose.x + 0.45, -0.45, 0.45);
    for (const s of [1, -1]) {
      bay(GEAR.main.x - 0.55, GEAR.main.x + 0.55, s > 0 ? 0.4 : -GEAR.main.y - 0.5, s > 0 ? GEAR.main.y + 0.5 : -0.4);
      // A door hanging down along the bay's outer edge.
      const y = s * (GEAR.main.y + 0.5), za = Math.max(skinZ(GEAR.main.x - 0.55, y, false), skinZ(GEAR.main.x + 0.55, y, false));
      sp.poly(k.white, [V(GEAR.main.x - 0.55, y, za), V(GEAR.main.x + 0.55, y, za), V(GEAR.main.x + 0.55, y, za - 0.9), V(GEAR.main.x - 0.55, y, za - 0.9)], V(0, s, 0));
      sp.poly(k.dark, [V(GEAR.main.x - 0.55, y - s * 0.03, za), V(GEAR.main.x + 0.55, y - s * 0.03, za), V(GEAR.main.x + 0.55, y - s * 0.03, za - 0.9), V(GEAR.main.x - 0.55, y - s * 0.03, za - 0.9)], V(0, -s, 0));
    }
    for (const s of [1, -1]) {
      const y = s * 0.47, x0 = GEAR.nose.x - 1.8, x1 = GEAR.nose.x + 0.4, za = Math.max(skinZ(x0, y, false), skinZ(x1, y, false));
      sp.poly(k.white, [V(x0, y, za), V(x1, y, za), V(x1, y, za - 0.6), V(x0, y, za - 0.6)], V(0, s, 0));
      sp.poly(k.dark, [V(x0, y - s * 0.03, za), V(x1, y - s * 0.03, za), V(x1, y - s * 0.03, za - 0.6), V(x0, y - s * 0.03, za - 0.6)], V(0, -s, 0));
    }
    sp.emit(doors);
    bake(doors, 1);
  }
  gear.add(doors);
  g.add(gear);

  // The fans' air is warm and clear: no plume to draw. The name is kept so code that looks for one finds it hidden.
  const plume = new THREE.Object3D();
  plume.name = 'plume';
  plume.visible = false;
  g.add(plume);
  return g;
}

/** A fan rotor: hub disc and twisted blades, its axis along +Z, in one geometry. */
function rotorGeometry(R: number, hub: number, blades: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(new THREE.CylinderGeometry(hub, hub, 0.22, 20).rotateX(Math.PI / 2).toNonIndexed());
  parts.push(new THREE.ConeGeometry(hub * 0.95, hub * 0.9, 20).rotateX(Math.PI / 2).translate(0, 0, 0.11 + hub * 0.45).toNonIndexed());
  for (let i = 0; i < blades; i++) {
    const b = chamferBox(R - hub + 0.02, 0.16, 0.025, 0.008);
    b.translate((R + hub) / 2, 0, 0);
    b.applyMatrix4(new THREE.Matrix4().makeRotationX(0.55)); // pitch
    b.rotateZ((i / blades) * Math.PI * 2);
    parts.push(b.index ? b.toNonIndexed() : b);
  }
  let n = 0;
  for (const p of parts) n += p.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let at = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array as Float32Array, at * 3);
    nor.set(p.attributes.normal.array as Float32Array, at * 3);
    at += p.attributes.position.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// =====================================================================
// Pose
// =====================================================================

export interface GigPose {
  /** Elevon deflections, rad, trailing edge down positive (left: +Y). */
  elevL: number;
  elevR: number;
  /** Rudders, rad: positive swings their trailing edges to her right (-Y): the fins push her tail left, her nose right. */
  rudder: number;
  /** Cruise pods' tilt, rad: 0 forward, pi/2 intakes up. */
  tilt: number;
  /** Louvres 0 shut .. 1 open. */
  louvre: number;
  /** Gear 0 up .. 1 down. */
  gear: number;
  /** Fan rotor angle, rad. */
  spin: number;
}

/** The elevon command mix the sim uses (sim/wing.ts wingAero): left and right trailing-edge-down angles from elevator and aileron commands. */
export function elevonAngles(elev: number, ail: number): [number, number] {
  const c = GIG.surfaces[0].ctrl!;
  const p = c.pitch ?? 0;
  const lim = (v: number) => Math.max(-1, Math.min(1, v));
  return [c.max * lim(ail - p * elev), c.max * lim(-ail - p * elev)];
}

const ax = new THREE.Vector3(), qq = new THREE.Quaternion(), q2 = new THREE.Quaternion(), m4 = new THREE.Matrix4(), sc = new THREE.Vector3(), tp = new THREE.Vector3();
const ZUP = new THREE.Vector3(0, 0, 1);

/** Set her moving parts. Cheap enough for every frame (11 transforms and 62 instance matrices). */
export function poseGig(model: THREE.Object3D, p: GigPose): void {
  const hinge = (name: string, angle: number) => {
    const o = model.getObjectByName(name);
    if (!o) return;
    o.quaternion.setFromAxisAngle(ax.fromArray(o.userData.axis as number[]), angle);
  };
  // Elevon axes run outboard from the root: about +axis on the left (+Y) a positive angle lifts the trailing edge; flip for TE down.
  hinge('elevon-l', -p.elevL);
  hinge('elevon-r', p.elevR);
  // Rudder axes run up the fins: a positive turn about one swings the trailing edge (behind it) towards -Y.
  hinge('rudder-l', p.rudder);
  hinge('rudder-r', p.rudder);
  for (const n of ['pod-l', 'pod-r']) {
    const o = model.getObjectByName(n);
    if (o) o.rotation.set(0, -Math.max(0, Math.min(Math.PI / 2, p.tilt)), 0);
    const r = o?.getObjectByName('pod-rotor');
    if (r) r.rotation.set(0, Math.PI / 2, p.spin * 1.3, 'YXZ');
  }
  const rotors = model.getObjectByName('rotors') as THREE.InstancedMesh | undefined;
  if (rotors) {
    const at = rotors.userData.at as number[][];
    at.forEach(([x, y, z], i) => {
      qq.setFromAxisAngle(ZUP, (i % 2 ? -1 : 1) * p.spin);
      rotors.setMatrixAt(i, m4.compose(tp.set(x, y, z), qq, sc.set(1, 1, 1)));
    });
    rotors.instanceMatrix.needsUpdate = true;
  }
  const louvres = model.getObjectByName('louvres') as THREE.InstancedMesh | undefined;
  if (louvres) {
    const open = Math.max(0, Math.min(1, p.louvre)) * 78 * D;
    const slats = louvres.userData.slats as number[][];
    slats.forEach(([x, y, z, len, w, up, slope, roll], i) => {
      qq.setFromAxisAngle(ax.set(1, 0, 0), roll).multiply(q2.setFromAxisAngle(ax.set(0, 1, 0), slope + up * open));
      louvres.setMatrixAt(i, m4.compose(tp.set(x, y, z), qq, sc.set(w, len, 1)));
    });
    louvres.instanceMatrix.needsUpdate = true;
  }
  const gd = Math.max(0, Math.min(1, p.gear));
  for (const n of ['gear-nose', 'gear-l', 'gear-r']) {
    const o = model.getObjectByName(n);
    if (!o) continue;
    o.quaternion.setFromAxisAngle(ax.fromArray(o.userData.axis as number[]), (1 - gd) * (o.userData.fold as number));
    o.visible = gd > 0.02;
  }
  const doors = model.getObjectByName('gear-doors');
  if (doors) doors.visible = gd > 0.02;
}
