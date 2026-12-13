// The lighter: the air lander (sim/shipclass.ts LIGHTER, docs/atmospheres.md
// 4.2, art/concepts/airlander-c.png). A squat cone on a wide base that enters
// BASE FIRST like a blunt capsule: the whole base and the lower cone are a
// dark ablative heat shield of bonded panels, with a ring of eight engines set
// into the face in bays that close with flush covers for entry, and four trim
// flaps hinged on the shield's shoulder. Above it white-painted aluminium with
// stiffener rings and two open truss bays showing the foil-wrapped hydrogen
// tanks inside; the crew cabin with small square windows at the top, under the
// docking collar. Four long legs fold up flat against the cone. Thruster quads,
// access panels and stencilled functional markings only.
//
// Axes as for the pinnace: +X is the thrust axis and, standing, local up (the
// engines fire towards -X, the docking port faces +X). The origin is
// LIGHTER.base (12 m) above the shield's face. Like buildPacket the returned
// group is scaled by SCALE; the parts are laid out in metres inside it.
//
// Moving parts are named children: 'flap-1' .. 'flap-4' (setFlap, setFlaps),
// 'legs' (setLighterLegs), 'covers' (setEngineCovers), and the hidden 'plume'
// under the engines. Everything else is merged per material.
import * as THREE from 'three/webgpu';
import { markNozzle } from './nozzles';
import { releaseGeometryAfterUpload } from '../release';
import { Raster, ablatorTile, bake, bellMaterial, chamferBox, dataTexture, glass, glow, revolve, rodMesh, stencilText, surface } from '../hullkit';
import { LIGHTER, TENDER_SCALE } from '../../sim/shipclass';

/** Metres per design unit (the same as the Packet's). */
export const SCALE = 2.5;

/** Heights above the shield's face, m: the drawn profile. */
const B = -LIGHTER.base; // the face, m along x
const X = (h: number) => B + h;
/** The hull's profile, [height above the face, radius]: face rim, shoulder, the dark cone, the white cone, the cabin's top. */
const PROFILE: [number, number][] = [[0, 7.3], [0.25, 7.75], [1, LIGHTER.radius], [11, 6.3], [33, 3.6], [36.6, 2.4], [37.3, 1.6]];
/** The shield ends (the white hull starts) here; the two open tank bays; the cabin's top. */
const SHIELD_TOP = 11, BAYS: [number, number][] = [[13.5, 19.5], [22, 28]], TOP = 37.3, PORT_H = LIGHTER.base + LIGHTER.port;
/** The tender's torch bay in the middle of the face (Lighter metres): radius and depth. */
const TORCH_R = 2.3, TORCH_DEPTH = 3.4;
/** Engines: eight on a 5 m circle in the face, in bays 1.25 m across and 2.7 m deep. */
const ENGINE_R = 5, BAY_R = 1.25, BAY_DEPTH = 2.7;
/** Legs: hinged on the dark cone at the diagonals, 6 m up; feet at LIGHTER.foot below the origin on LIGHTER.span. */
const HINGE_H = 6, HINGE_OUT = 0.55;

/** The hull's radius at height h above the face. */
export function hullRadius(h: number): number {
  if (h <= PROFILE[0][0]) return PROFILE[0][1];
  for (let k = 1; k < PROFILE.length; k++) {
    const [h0, r0] = PROFILE[k - 1], [h1, r1] = PROFILE[k];
    if (h <= h1) return r0 + ((r1 - r0) * (h - h0)) / (h1 - h0);
  }
  return PROFILE[PROFILE.length - 1][1];
}

const HINGE_R = hullRadius(HINGE_H) + HINGE_OUT;
const FOOT_X = -LIGHTER.foot, FOOT_R = LIGHTER.span;
const LEG_LEN = Math.hypot(FOOT_X - X(HINGE_H), FOOT_R - HINGE_R);
/** Leg angle in the (x, out) plane from +x: folded (up along the cone, leaning in with it), and standing. */
const LEG_STOW = Math.atan2(hullRadius(HINGE_H + LEG_LEN) + HINGE_OUT - HINGE_R, LEG_LEN);
const LEG_DOWN = Math.atan2(FOOT_R - HINGE_R, FOOT_X - X(HINGE_H));

interface Kit {
  white: THREE.Material;
  ablator: THREE.Material;
  grey: THREE.Material;
  dark: THREE.Material;
  bright: THREE.Material;
  foil: THREE.Material;
  dust: THREE.Material;
  bellOut: THREE.Material;
  bellIn: THREE.Material;
  glass: THREE.Material;
  lit: THREE.Material;
  amber: THREE.Material;
  red: THREE.Material;
  green: THREE.Material;
  decal: THREE.Material;
  tenderDecal: THREE.Material;
  coil: THREE.Material;
}
let kit: Kit | null = null;
/** The shared materials (made on first use, so importing this module needs no GPU or DOM). */
function materials(): Kit {
  return (kit ??= {
    white: surface({ name: 'lighter-white', color: 0xdcdad3, detail: 'plating', roughness: 0.5, metalness: 0.1, wear: 0.18, grime: 0.45 }),
    ablator: surface({ name: 'lighter-ablator', color: 0x34302c, detail: 'ablator', roughness: 0.88, metalness: 0, wear: 0.25, grime: 0.35, bare: 0x5c5248 }),
    grey: surface({ name: 'lighter-grey', color: 0x8e9196, detail: 'machinery', roughness: 0.45, metalness: 0.7, wear: 0.15, grime: 0.35 }),
    dark: surface({ name: 'lighter-dark', color: 0x2f3033, detail: 'machinery', roughness: 0.6, metalness: 0.45, wear: 0.25, grime: 0.3 }),
    bright: surface({ name: 'lighter-bright', color: 0xb9bcc0, detail: 'machinery', roughness: 0.3, metalness: 0.85, grime: 0.3 }),
    foil: surface({ name: 'lighter-foil', color: 0xc4c6c8, detail: 'foil', roughness: 0.28, metalness: 1, grime: 0.15 }),
    dust: surface({ name: 'lighter-dust', color: 0x8f877c, detail: 'machinery', roughness: 0.9, metalness: 0.25, grime: 0.8 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    glass: glass('lighter-glass'),
    lit: glow(0xd9b47a, 'lighter-window-lit'),
    amber: glow(0xffb347, 'lighter-beacon'),
    red: glow(0xff3020, 'lighter-light-port'),
    green: glow(0x30ff60, 'lighter-light-stbd'),
    decal: decalMaterial(LABELS, 'lighter-labels'),
    tenderDecal: decalMaterial(TENDER_LABELS, 'tender-labels'),
    coil: surface({ name: 'tender-coil', color: 0xa86a3c, detail: 'machinery', roughness: 0.35, metalness: 0.9, wear: 0.1, grime: 0.3 }),
  });
}

// ---------------------------------------------------------------- markings
// Stencilled labels, all in one small atlas: dark grey on the white hull,
// pale grey on the shield. Each is a strip of the hull's own curve 3 cm out.
interface Label { text: string; h: number; a: number; size: number; on: 'white' | 'shield' }
const LABELS: Label[] = [
  { text: 'CREW CABIN', h: 33.6, a: Math.PI / 2, size: 0.3, on: 'white' },
  { text: 'TANK BAY 2', h: 28.75, a: Math.PI / 2, size: 0.3, on: 'white' },
  { text: 'TANK BAY 1', h: 20.75, a: Math.PI / 2, size: 0.34, on: 'white' },
  { text: 'LH2 FILL', h: 12.3, a: Math.PI + 0.5, size: 0.26, on: 'white' },
  { text: 'HEAT SHIELD (ABLATIVE)', h: 7.6, a: Math.PI / 2 + 0.36, size: 0.26, on: 'shield' },
  ...[0, 1, 2, 3].map((i) => ({ text: `RCS QUAD ${'ABCD'[i]}`, h: 20.1, a: Math.PI / 4 + (i * Math.PI) / 2 + 0.3, size: 0.22, on: 'white' as const })),
  ...[0, 1, 2, 3].map((i) => ({ text: `TRIM FLAP T${i + 1}`, h: LIGHTER.flap.hinge + 1.35, a: (i * Math.PI) / 2, size: 0.2, on: 'shield' as const })),
];
/** The tender's (the same lander built half as big again for a giant's deep air): her hydrogen bays, the torch, the pressure hull. */
const TENDER_LABELS: Label[] = [
  { text: 'CREW CABIN', h: 33.6, a: Math.PI / 2, size: 0.3, on: 'white' },
  { text: 'LH2 TANK BAY 2', h: 28.75, a: Math.PI / 2, size: 0.3, on: 'white' },
  { text: 'LH2 TANK BAY 1', h: 20.75, a: Math.PI / 2, size: 0.3, on: 'white' },
  { text: 'LH2 FILL', h: 12.3, a: Math.PI + 0.5, size: 0.26, on: 'white' },
  { text: 'PRESSURE HULL', h: 31.1, a: -Math.PI / 2 + 0.5, size: 0.22, on: 'white' },
  { text: 'TORCH - NO FIRING NEAR STATIONS', h: 7.6, a: Math.PI / 2 + 0.36, size: 0.2, on: 'shield' },
  ...[0, 1, 2, 3].map((i) => ({ text: `RCS QUAD ${'ABCD'[i]}`, h: 20.1, a: Math.PI / 4 + (i * Math.PI) / 2 + 0.3, size: 0.22, on: 'white' as const })),
  ...[0, 1, 2, 3].map((i) => ({ text: `TRIM FLAP T${i + 1}`, h: LIGHTER.flap.hinge + 1.35, a: (i * Math.PI) / 2, size: 0.2, on: 'shield' as const })),
];
const ATLAS_W = 1024, ROW = 48;
const ATLAS_H = 512;
const WHITE_RGB = [0.86, 0.855, 0.83], SHIELD_RGB = [0.2, 0.19, 0.18];
/** Where each label lies in the atlas (pixels, top-down) and its width in m. */
function labelLayout(labels: Label[]): { x0: number; y0: number; w: number; metres: number }[] {
  return labels.map((l, i) => {
    const w = stencilText(new Raster(1, 1), l.text, 0, 0, ROW * 0.62, [0, 0, 0]);
    return { x0: 8, y0: i * ROW, w: w + 8, metres: ((w + 8) / (ROW * 0.62)) * l.size };
  });
}
function decalMaterial(LABELS: Label[], name: string): THREE.Material {
  const r = new Raster(ATLAS_W, ATLAS_H);
  const lay = labelLayout(LABELS);
  LABELS.forEach((l, i) => {
    const bg = l.on === 'white' ? WHITE_RGB : SHIELD_RGB;
    r.rect(0, lay[i].y0, ATLAS_W, lay[i].y0 + ROW, bg, 1);
    stencilText(r, l.text, lay[i].x0 + 4, lay[i].y0 + ROW * 0.19, ROW * 0.62, l.on === 'white' ? [0.16, 0.16, 0.17] : [0.62, 0.6, 0.57]);
  });
  const bytes = r.bytes();
  // Alpha: where the paint differs from the row's background.
  for (let y = 0; y < ATLAS_H; y++) {
    const row = ATLAS_H - 1 - y; // bytes() runs bottom-up
    const li = Math.floor(row / ROW);
    const bg = LABELS[li] ? (LABELS[li].on === 'white' ? WHITE_RGB : SHIELD_RGB) : [0, 0, 0];
    for (let x = 0; x < ATLAS_W; x++) {
      const i = (y * ATLAS_W + x) * 4;
      const d = Math.abs(bytes[i] / 255 - bg[0]) + Math.abs(bytes[i + 1] / 255 - bg[1]) + Math.abs(bytes[i + 2] / 255 - bg[2]);
      bytes[i + 3] = LABELS[li] ? Math.min(255, Math.round((d / 0.9) * 255 * 1.6)) : 0;
    }
  }
  const tex = dataTexture(bytes, ATLAS_W, ATLAS_H, { srgb: true, repeat: false, name });
  const m = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, roughness: 0.6, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.name = name;
  m.userData.previewMap = tex;
  m.userData.previewColor = 0xffffff;
  return m;
}

/**
 * For the software previews (preview.test.ts) only: give the shield material a
 * flat albedo map of its panels, so they show without a GPU.
 */
export function previewTiles(): void {
  const m = materials().ablator;
  if (m.userData.previewMap) return;
  const t = ablatorTile();
  const S = t.size, data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const a = Math.min(1, t.mask[i * 4] * 2 * (0.3 + 0.7 * t.mask[i * 4 + 2]) * 0.8);
    const c = Math.round(255 * Math.pow(a, 1 / 2.2));
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = c;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, S, S);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  m.userData.previewMap = tex;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}
const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04) =>
  add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
const rod = (g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 8) => {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
};
/** A point at height h, angle a (from +Y towards +Z), radius r. */
const at = (h: number, a: number, r: number) => V(X(h), r * Math.cos(a), r * Math.sin(a));

/** A piece of skin from a profile of [height, radius], round an arc, with its detail uvs in metres over the tile. */
function skin(prof: [number, number][], sides: number, arc: number, a0: number, tile: number, inward = false): THREE.BufferGeometry {
  const geo = revolve(prof.map(([h, r]) => [X(h), r] as [number, number]), sides, inward, arc, a0);
  let L = 0;
  for (let k = 1; k < prof.length; k++) L += Math.hypot(prof[k][0] - prof[k - 1][0], prof[k][1] - prof[k - 1][1]);
  const R = Math.max(...prof.map((p) => p[1]));
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * arc * R) / tile, (uv.getY(i) * L) / tile);
  return geo;
}
/** The profile between two heights, with its corners. */
function span(h0: number, h1: number, lift = 0): [number, number][] {
  const out: [number, number][] = [[h0, hullRadius(h0) + lift]];
  for (const [h, r] of PROFILE) if (h > h0 + 1e-6 && h < h1 - 1e-6) out.push([h, r + lift]);
  out.push([h1, hullRadius(h1) + lift]);
  return out;
}

/** A group sitting on the hull at height h, angle a: its +Z out of the skin, its +X up the hull towards the nose. */
function onSkin(g: THREE.Object3D, h: number, a: number, lift = 0): THREE.Group {
  const dr = (hullRadius(h + 0.05) - hullRadius(h - 0.05)) / 0.1;
  const n = V(-dr, Math.cos(a), Math.sin(a)).normalize();
  const along = V(1, 0, 0).addScaledVector(n, -n.x).normalize();
  const side = n.clone().cross(along);
  const s = new THREE.Group();
  s.position.copy(at(h, a, hullRadius(h))).addScaledVector(n, lift);
  s.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, side, n));
  g.add(s);
  return s;
}

/** The same geometry without its zero-area triangles (the shape triangulator leaves a few where arcs close). */
function dropSlivers(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const keep: number[] = [];
  const p = geo.attributes.position, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    if (b.sub(a).cross(c.sub(a)).length() > 1e-5) keep.push(i, i + 1, i + 2);
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const n = attr.itemSize, src = attr.array as Float32Array, dst = new Float32Array(keep.length * n);
    keep.forEach((v, j) => { for (let q = 0; q < n; q++) dst[j * n + q] = src[v * n + q]; });
    out.setAttribute(name, new THREE.BufferAttribute(dst, n));
  }
  return out;
}

/** A bell along -X from its throat at x0: heat-tinted outside, sooted inside, a lip ring; the chamber above it. */
function bell(g: THREE.Object3D, k: Kit, x0: number, y: number, z: number, throat: number, exit: number, len: number, sides: number) {
  const prof: [number, number][] = [];
  for (let i = 0; i <= 8; i++) { const s = i / 8; prof.push([x0 - s * len, throat + (exit - throat) * Math.pow(s, 0.6)]); }
  add(g, revolve(prof, sides), k.bellIn, 0, y, z, true);
  add(g, revolve(prof.map(([x, r]) => [x, r + 0.04] as [number, number]), sides, true), k.bellOut, 0, y, z, true);
  const xe = x0 - len;
  add(g, revolve([[xe - 0.06, exit], [xe - 0.06, exit + 0.08], [xe + 0.06, exit + 0.08], [xe + 0.06, exit], [xe - 0.06, exit]], sides), k.grey, 0, y, z);
}

/** A thruster quad, local +Z outboard: housing, cap, four small bells (up, down, both ways round). */
function quad(g: THREE.Object3D, k: Kit) {
  box(g, k.dark, 0.9, 0.9, 0.6, 0, 0, 0.12, 0.08);
  box(g, k.grey, 0.6, 0.6, 0.06, 0, 0, 0.44, 0.02);
  const prof: [number, number][] = [[-0.2, 0.1], [-0.07, 0.15], [0.06, 0.19], [0.2, 0.23]];
  const inner = revolve(prof, 10, true), outer = revolve([...prof.map(([x, r]) => [x, r + 0.015] as [number, number]), [0.2, 0.23]], 10);
  for (const d of [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0)]) {
    const n = new THREE.Group();
    n.position.copy(d).multiplyScalar(0.62).add(V(0, 0, 0.18));
    n.quaternion.setFromUnitVectors(V(1, 0, 0), d);
    add(n, outer, k.bellOut, 0, 0, 0, true);
    add(n, inner, k.bellIn, 0, 0, 0, true);
    markNozzle(n, 0.2, 0.6);
    g.add(n);
  }
}

let template: THREE.Group | null = null, tenderTemplate: THREE.Group | null = null;

/** A lighter: legs folded, flaps flush, engine covers open. Copies share geometry and materials. */
export function buildAirLander(): THREE.Group {
  template ??= releaseGeometryAfterUpload(makeAirLander(false)); // clones share its geometry: arrays let go once drawn (render/release.ts)
  const g = template.clone();
  setLighterLegs(g, 0);
  setFlaps(g, 0);
  setEngineCovers(g, false);
  return g;
}

/**
 * A tender (sim/shipclass.ts TENDER): the Lighter's design built TENDER_SCALE
 * times as big, with what is her own: the torch's magnetic nozzle in the
 * middle of the base (its bay closes with the engines' covers), the hydrogen
 * for her wet drive in bigger tanks in both bays and a foil-wrapped tank
 * band between them, a ring-stiffened pressure hull for 10 bar, and heavier
 * legs on broad pads for a float's deck. Legs, flaps and covers as the
 * Lighter's (setLighterLegs, setFlaps, setEngineCovers).
 */
export function buildTender(): THREE.Group {
  tenderTemplate ??= releaseGeometryAfterUpload(makeAirLander(true));
  const g = tenderTemplate.clone();
  setLighterLegs(g, 0);
  setFlaps(g, 0);
  setEngineCovers(g, false);
  return g;
}

function makeAirLander(tender: boolean): THREE.Group {
  const k = materials();
  const outer = new THREE.Group();
  outer.scale.setScalar(SCALE);
  const g = new THREE.Group();
  g.name = tender ? 'tender' : 'lighter';
  // Laid out in the Lighter's metres; the tender is the same drawing TENDER_SCALE times as big.
  g.scale.setScalar((tender ? TENDER_SCALE : 1) / SCALE);
  outer.add(g);
  const engines: [number, number][] = [];
  for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4 + Math.PI / 8; engines.push([ENGINE_R * Math.cos(a), ENGINE_R * Math.sin(a)]); }

  // ---- the heat shield: the face (a disc with the eight engine bays in it), the shoulder and the dark cone
  {
    // The rim on exactly the skin's 56 corners (a = 0 at +Y, towards +Z; the shape's (x, y) become (z, y)).
    const face = new THREE.Shape();
    for (let i = 0; i < 56; i++) {
      const a = (i / 56) * Math.PI * 2, p = [PROFILE[0][1] * Math.sin(a), PROFILE[0][1] * Math.cos(a)] as const;
      if (i === 0) face.moveTo(p[0], p[1]);
      else face.lineTo(p[0], p[1]);
    }
    for (const [y, z] of engines) {
      const hole = new THREE.Path();
      hole.absarc(z, y, BAY_R, 0, Math.PI * 2, true);
      face.holes.push(hole);
    }
    if (tender) {
      const hole = new THREE.Path();
      hole.absarc(0, 0, TORCH_R, 0, Math.PI * 2, true);
      face.holes.push(hole);
    }
    const geo = new THREE.ShapeGeometry(face, 24).rotateY(-Math.PI / 2); // shape (x, y) -> (z, y), facing -X
    add(g, dropSlivers(geo.toNonIndexed()), k.ablator, X(0));
    add(g, skin(span(0, SHIELD_TOP), 56, Math.PI * 2, 0, 4), k.ablator, 0, 0, 0, true);
  }
  // Engine bays: a wall and a roof each, a bell hanging in it with its lip just inside the face.
  for (const [y, z] of engines) {
    add(g, revolve([[X(0), BAY_R], [X(BAY_DEPTH), BAY_R]], 20, true), k.dark, 0, y, z);
    add(g, revolve([[X(BAY_DEPTH), 0], [X(BAY_DEPTH), BAY_R]], 20), k.dark, 0, y, z);
    bell(g, k, X(BAY_DEPTH - 0.05), y, z, 0.38, 1.1, BAY_DEPTH - 0.2, 22);
  }

  // ---- the tender's torch: a deeper bay in the middle of the face, the magnetic nozzle's coil rings round a narrow throat
  if (tender) {
    add(g, revolve([[X(0), TORCH_R], [X(TORCH_DEPTH), TORCH_R]], 28, true), k.dark);
    add(g, revolve([[X(TORCH_DEPTH), 0], [X(TORCH_DEPTH), TORCH_R]], 28), k.dark);
    for (let i = 0; i < 4; i++) {
      const x = X(0.35 + i * 0.75), r = TORCH_R * (0.78 - i * 0.1);
      add(g, revolve([[x - 0.22, r - 0.3], [x - 0.22, r], [x + 0.22, r], [x + 0.22, r - 0.3], [x - 0.22, r - 0.3]], 28), k.coil);
    }
    add(g, revolve([[X(TORCH_DEPTH - 0.6), 0.55], [X(TORCH_DEPTH - 0.05), 0.4], [X(TORCH_DEPTH - 0.05), 0]], 20), k.bright); // the throat
  }

  // ---- the white hull: solid where there are no bays; in the bays, panels on the diagonals and the windows open
  let h0 = SHIELD_TOP;
  for (const [b0, b1] of [...BAYS, [TOP, TOP] as [number, number]]) {
    // (The tender: the band between her two bays is a hydrogen tank's wall itself, under foil.)
    add(g, skin(span(h0, b0), 48, Math.PI * 2, 0, 5), tender && h0 === BAYS[0][1] ? k.foil : k.white, 0, 0, 0, true);
    if (b1 > b0) {
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        add(g, skin(span(b0, b1), 10, (40 * Math.PI) / 180, a - (20 * Math.PI) / 180, 5), k.white, 0, 0, 0, true);
      }
      // Inside: the panels' backs, a central core, a floor and a roof, so the bay is a bay and not a hole.
      const mid = (b0 + b1) / 2;
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        add(g, skin(span(b0, b1, -0.06), 10, (40 * Math.PI) / 180, a - (20 * Math.PI) / 180, 5, true), k.dark, 0, 0, 0, true);
      }
      add(g, revolve([[X(b0), 1.7], [X(b1), 1.5]], 24), k.dark);
      add(g, revolve([[X(b0) + 0.02, hullRadius(b0)], [X(b0) + 0.02, 0]], 32), k.dark);
      add(g, revolve([[X(b1) - 0.02, 0], [X(b1) - 0.02, hullRadius(b1)]], 32), k.dark);
      // The tanks: a foil-wrapped capsule in each window, girth bands, and their struts and feed lines.
      const rt = tender ? 1.8 : 1.5, rb = hullRadius(mid) - 0.45 - rt, len = b1 - b0 - 0.6;
      const cap: [number, number][] = [];
      for (let j = 0; j <= 6; j++) { const t = (j / 6) * (Math.PI / 2); cap.push([-len / 2 + rt - rt * Math.cos(t), rt * Math.sin(t)]); }
      for (let j = 0; j <= 6; j++) { const t = (j / 6) * (Math.PI / 2); cap.push([len / 2 - rt + rt * Math.sin(t), rt * Math.cos(t)]); }
      const capsule = revolve(cap, 20);
      const band = revolve([[-0.12, rt + 0.01], [-0.12, rt + 0.05], [0.12, rt + 0.05], [0.12, rt + 0.01]], 20);
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const c = at(mid, a, rb);
        add(g, capsule.clone(), k.foil, c.x, c.y, c.z);
        add(g, band.clone(), k.grey, c.x, c.y, c.z);
        // Columns at the window's edges, an X brace across it, two feed lines down it.
        const e = (25 * Math.PI) / 180;
        for (const s of [-1, 1]) rod(g, k.grey, at(b0, a + s * e, hullRadius(b0) - 0.12), at(b1, a + s * e, hullRadius(b1) - 0.12), 0.13, 8);
        rod(g, k.grey, at(b0 + 0.2, a - e, hullRadius(b0 + 0.2) - 0.18), at(b1 - 0.2, a + e, hullRadius(b1 - 0.2) - 0.18), 0.08, 6);
        rod(g, k.grey, at(b0 + 0.2, a + e, hullRadius(b0 + 0.2) - 0.18), at(b1 - 0.2, a - e, hullRadius(b1 - 0.2) - 0.18), 0.08, 6);
        for (const s of [-0.2, 0.2]) rod(g, k.bright, at(b0, a + s, rb + 1.6), at(b1, a + s, rb + 1.4), 0.07, 6);
        // Tank mounts: short struts from the tank to the floor and roof rings.
        for (const s of [-1, 1]) {
          rod(g, k.grey, at(mid + s * (len / 2 - 0.4), a, rb + 0.9), at(s < 0 ? b0 + 0.05 : b1 - 0.05, a + 0.12, hullRadius(s < 0 ? b0 : b1) - 0.35), 0.07, 6);
          rod(g, k.grey, at(mid + s * (len / 2 - 0.4), a, rb + 0.9), at(s < 0 ? b0 + 0.05 : b1 - 0.05, a - 0.12, hullRadius(s < 0 ? b0 : b1) - 0.35), 0.07, 6);
        }
      }
    }
    h0 = b1;
  }
  // The cabin's top: a flat deck round the collar.
  add(g, revolve([[X(TOP), PROFILE[PROFILE.length - 1][1]], [X(TOP), 0]], 32), k.white);
  // Stiffener rings at every joint of the hull: proud bands.
  // (The tender's pressure hull: frames every metre and a half on the solid hull.)
  for (const h of [SHIELD_TOP, ...BAYS.flat(), 29.6, 33, ...(tender ? [12.2, 28.8, 31.4, 34.2, 35.8] : [])]) {
    const r0 = hullRadius(h - 0.18), r1 = hullRadius(h + 0.18);
    add(g, revolve([[X(h - 0.18), r0 - 0.06], [X(h - 0.18), r0 + 0.1], [X(h + 0.18), r1 + 0.1], [X(h + 0.18), r1 - 0.06], [X(h - 0.18), r0 - 0.06]], 56), h === SHIELD_TOP ? k.grey : k.white);
  }

  // ---- the docking collar and port at the top: a neck, the collar ring, the guide ring and hatch face, petals, latches
  const P = X(PORT_H);
  add(g, revolve([[X(TOP), 1.35], [X(TOP) + 0.9, 1.35], [X(TOP) + 0.9, 1.7], [X(TOP) + 1.3, 1.7], [X(TOP) + 1.3, 1.2], [P - 0.35, 1.2], [P - 0.35, 0]], 32), k.grey);
  add(g, revolve([[P - 0.35, 0.8], [P - 0.35, 1.05], [P - 0.2, 1.05], [P, 0.9], [P, 0.6], [P, 0]], 28), k.grey);
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Group();
    p.rotation.x = (i * Math.PI * 2) / 3 + 0.3;
    const petal = box(p, k.grey, 0.4, 0.05, 0.36, P + 0.12, 0, 0.9, 0.012);
    petal.rotation.y = 0.45;
    g.add(p);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    box(g, i % 2 ? k.dark : k.grey, 0.4, 0.3, 0.3, X(TOP) + 1.1, 1.85 * Math.cos(a), 1.85 * Math.sin(a), 0.04); // latches and lamp housings
  }
  add(g, new THREE.SphereGeometry(0.14, 10, 6), k.amber, X(TOP) + 0.12, 0, 1.5); // beacon on the deck

  // ---- the cabin: small square windows round the top, the hatch, running lights
  for (const a of [Math.PI / 2 - 0.5, Math.PI / 2 - 0.17, Math.PI / 2 + 0.17, Math.PI / 2 + 0.5, -Math.PI / 2 - 0.25, -Math.PI / 2 + 0.25]) {
    const w = onSkin(g, 34.9, a, 0);
    box(w, k.dark, 0.72, 0.72, 0.12, 0, 0, 0.02, 0.03);
    add(w, new THREE.PlaneGeometry(0.5, 0.5), Math.abs(a - Math.PI / 2) < 0.2 ? k.lit : k.glass, 0, 0, 0.085);
  }
  {
    // Crew hatch on the cabin band: a dark seam, the door 3 cm proud, hinges, a handle.
    const a = Math.PI / 2 + 0.45, h0 = 29.9, h1 = 32.3, half = 0.7 / hullRadius(31);
    add(g, skin(span(h0 - 0.06, h1 + 0.06, 0.03), 10, 2 * half + 0.12 / 4, a - half - 0.06 / 4, 5), k.dark, 0, 0, 0, true);
    add(g, skin(span(h0, h1, 0.06), 10, 2 * half, a - half, 5), k.white, 0, 0, 0, true);
    const hd = onSkin(g, 31.1, a, 0.06);
    box(hd, k.grey, 0.12, 0.3, 0.06, 0.1, 0.45, 0.03, 0.02);
    for (const x of [-0.8, 0.8]) box(hd, k.grey, 0.22, 0.12, 0.08, x, -0.75, 0.02, 0.02);
  }
  for (const [a, mat] of [[0, k.red], [Math.PI, k.green]] as const) {
    const l = onSkin(g, 32.6, a, 0);
    box(l, k.dark, 0.3, 0.3, 0.2, 0, 0, 0.05, 0.03);
    add(l, new THREE.SphereGeometry(0.1, 8, 6), mat, 0, 0, 0.2);
  }

  // ---- thruster quads: four between the bays and four round the cabin, on the diagonals
  for (const h of [20.75, 31]) for (let i = 0; i < 4; i++) quad(onSkin(g, h, Math.PI / 4 + (i * Math.PI) / 2, 0), k);
  // Access panels and the hydrogen fill and vent ports.
  for (const [h, a, sx, sy] of [[12.3, Math.PI + 0.25, 0.8, 0.7], [12.3, Math.PI - 0.2, 0.6, 0.6], [21.2, Math.PI / 2 + 0.6, 0.9, 0.6], [32.4, -Math.PI / 2, 1.0, 0.7], [29.2, 0.5, 0.6, 0.5]] as const) {
    const p = onSkin(g, h, a, 0);
    box(p, k.dark, sx, sy, 0.12, 0, 0, 0.02, 0.03);
    box(p, k.grey, sx * 0.5, sy * 0.4, 0.14, 0, 0, 0.05, 0.02);
  }

  // ---- shield fittings: flap actuator fairings over the hinges, leg hinge housings
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const f = onSkin(g, LIGHTER.flap.hinge + 0.45, a, 0);
    box(f, k.dark, 0.8, LIGHTER.flap.width + 0.3, 0.4, 0, 0, 0.1, 0.1);
    const l = onSkin(g, HINGE_H, a + Math.PI / 4, 0);
    box(l, k.dark, 1.6, 2.6, 1.1, 0, 0, 0.35, 0.12);
  }

  // ---- markings
  const labels = tender ? TENDER_LABELS : LABELS, decal = tender ? k.tenderDecal : k.decal;
  const lay = labelLayout(labels);
  labels.forEach((l, i) => {
    const { x0, y0, w, metres } = lay[i];
    const r = hullRadius(l.h), arc = metres / r, hh = l.size * (ROW / (ROW * 0.62));
    const geo = skin(span(l.h - hh / 2, l.h + hh / 2, l.on === 'shield' ? 0.04 : 0.025), 6, arc, l.a - arc / 2, 1);
    const uv = geo.attributes.uv, u0 = x0 / ATLAS_W, u1 = (x0 + w) / ATLAS_W, v0 = 1 - (y0 + ROW) / ATLAS_H, v1 = 1 - y0 / ATLAS_H;
    // skin() put u in metres round and v in metres along: back to 0..1, then into the label's box.
    for (let j = 0; j < uv.count; j++) uv.setXY(j, u0 + ((uv.getX(j) / (arc * r)) * (u1 - u0)), v0 + (uv.getY(j) / hh) * (v1 - v0));
    add(g, geo, decal, 0, 0, 0, true);
  });

  bake(g, 1);

  // ---- engine covers (shown closed for entry, slid away for the burns): one mesh
  {
    const covers = new THREE.Group();
    covers.name = 'covers';
    for (const [y, z] of engines) add(covers, new THREE.CircleGeometry(BAY_R + 0.08, 24).rotateY(-Math.PI / 2), k.ablator, X(0) - 0.015, y, z);
    if (tender) add(covers, new THREE.CircleGeometry(TORCH_R + 0.08, 32).rotateY(-Math.PI / 2), k.ablator, X(0) - 0.015, 0, 0);
    bake(covers, 1);
    g.add(covers);
  }

  // ---- trim flaps on their hinges (each its own mesh, to swing)
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const pivot = onSkin(g, LIGHTER.flap.hinge, a, 0.12);
    pivot.name = `flap-${i + 1}`;
    pivot.userData.base = pivot.quaternion.toArray(); // (plain numbers: userData is copied through JSON by clone)
    const { length: L, width: W } = LIGHTER.flap;
    box(pivot, k.ablator, L, W, 0.14, -L / 2, 0, 0, 0.05);
    pivot.add(rodMesh(k.ablator, V(0, -W / 2, 0), V(0, W / 2, 0), 0.12, 10)); // hinge barrel
    bake(pivot, 1);
  }

  // ---- legs: four on the diagonals, folding up flat against the cone
  const legs = new THREE.Group();
  legs.name = 'legs';
  const L = LEG_LEN;
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const r = V(0, Math.cos(a), Math.sin(a));
    const pivot = new THREE.Group();
    pivot.position.set(X(HINGE_H), r.y * HINGE_R, r.z * HINGE_R);
    pivot.userData.axis = V(1, 0, 0).cross(r).normalize().toArray();
    const beam = new THREE.Group();
    const across = V(1, 0, 0).cross(r).normalize();
    beam.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(1, 0, 0), r, across));
    // (The tender's legs carry ten times the Lighter's mass at Jupiter's 2.5 g: a third heavier in section, and doubled struts.)
    const w = tender ? 1.35 : 1;
    beam.add(rodMesh(k.grey, V(0, 0, -1.0), V(0, 0, 1.0), 0.3 * w, 12)); // hinge pin and knuckles
    box(beam, k.grey, L * 0.55, 0.62 * w, 0.58 * w, L * 0.3, 0, 0, 0.1);
    beam.add(rodMesh(k.grey, V(L * 0.5, 0, 0), V(L * 0.82, 0, 0), 0.38 * w, 12)); // absorber
    beam.add(rodMesh(k.grey, V(L * 0.8, 0, 0), V(L - 0.3, 0, 0), 0.21 * w, 10)); // piston
    box(beam, k.grey, 0.34, 0.85 * w, 0.8 * w, L * 0.52, 0, 0, 0.06); // absorber clamp
    for (const z of [-1, 1]) beam.add(rodMesh(k.grey, V(0.1, 0, z * 0.9), V(L * 0.52, 0, z * 0.28), 0.13 * w, 8)); // A-frame struts
    if (tender) for (const z of [-1, 1]) beam.add(rodMesh(k.grey, V(0.1, 0.4, z * 0.9), V(L * 0.7, 0.3, z * 0.2), 0.11, 8)); // second struts
    beam.add(rodMesh(k.grey, V(0.6, -0.36, 0.16), V(L * 0.78, -0.36, 0.16), 0.05, 5)); // hydraulic line
    pivot.add(beam);
    const foot = new THREE.Group();
    foot.name = 'foot';
    foot.position.x = L;
    const fm = new THREE.Group(); // the sole is the foot's x = 0 plane, facing -X
    // (The tender's pads are broad, to spread her load on a float's deck plates.)
    const pr = tender ? 1.6 : 1.1;
    add(fm, new THREE.SphereGeometry(0.3, 10, 8), k.dust, 0.38, 0, 0);
    add(fm, revolve([[0, 0], [0, pr], [0.1, pr + 0.06], [0.28, pr - 0.1], [0.38, 0.38], [0.38, 0]], 24), k.dust);
    for (let j = 0; j < 6; j++) {
      const b = (j * Math.PI) / 3;
      const rib = box(fm, k.dust, 0.24, 0.05, pr * 0.5, 0.26, pr * 0.45 * Math.cos(b), pr * 0.45 * Math.sin(b), 0.01);
      rib.rotation.x = b + Math.PI / 2;
    }
    foot.add(fm);
    pivot.add(foot);
    // Folded, the pad lies flat against the outside of the leg, its sole towards the hull.
    pivot.userData.flush = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), r).toArray();
    bake(beam, 1);
    bake(fm, 1);
    legs.add(pivot);
  }
  g.add(legs);

  // Plume, shown only while the engines fire (the name main.ts and plume.ts look for): a cone, apex at the face.
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(6.4, 16, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  plume.name = 'plume';
  plume.rotation.z = -Math.PI / 2;
  plume.position.x = X(0) - 8;
  plume.visible = false;
  g.add(plume);

  return outer;
}

const qa = new THREE.Quaternion(), qf = new THREE.Quaternion(), qb = new THREE.Quaternion(), ax = new THREE.Vector3();
/** Swing the legs: 0 folded up against the cone, 1 standing (soles LIGHTER.foot below the origin on a LIGHTER.span circle). */
export function setLighterLegs(model: THREE.Object3D, deploy: number): void {
  const legs = model.getObjectByName('legs');
  if (!legs) return;
  const d = Math.min(1, Math.max(0, deploy));
  if (legs.userData.deploy === d) return;
  legs.userData.deploy = d;
  const s = Math.min(1, d / 0.6);
  const level = s * s * (3 - 2 * s);
  for (const pivot of legs.children) {
    pivot.quaternion.setFromAxisAngle(ax.fromArray(pivot.userData.axis as number[]), LEG_STOW + d * (LEG_DOWN - LEG_STOW));
    const foot = pivot.getObjectByName('foot')!;
    qa.copy(pivot.quaternion).invert();
    foot.quaternion.copy(qf.fromArray(pivot.userData.flush as number[])).slerp(qa, level);
  }
}

/** The flaps' greatest swing out from the cone, rad. */
export const FLAP_MAX = (40 * Math.PI) / 180;
/** Swing one flap (flap-1 at +Y, flap-2 at +Z, flap-3 at -Y, flap-4 at -Z): 0 flush, up to FLAP_MAX with its lower edge out into the flow. */
export function setFlap(model: THREE.Object3D, name: string, swing: number): void {
  const p = model.getObjectByName(name);
  if (!p) return;
  const a = Math.min(FLAP_MAX, Math.max(0, swing));
  p.quaternion.fromArray(p.userData.base as number[]).multiply(qb.setFromAxisAngle(ax.set(0, 1, 0), a));
}
/** All four flaps alike. */
export function setFlaps(model: THREE.Object3D, swing: number): void {
  for (let i = 1; i <= 4; i++) setFlap(model, `flap-${i}`, swing);
}
/** Close the engine bays' covers (for entry) or open them (for the engines). */
export function setEngineCovers(model: THREE.Object3D, closed: boolean): void {
  const c = model.getObjectByName('covers');
  if (c) c.visible = closed;
}
