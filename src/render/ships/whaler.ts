// Whaler: the ring-harvest vessel (sim/whaler.ts for her layout and figures,
// docs/harvester.md), modelled from art/concepts/harvester-hero.png and
// harvester-sheet.png: the heavy, flattened, scuffed armoured head with an
// overhanging upper jaw, a long lower jaw and steel screen bars between them;
// behind it the throat and crushers, the melt plant's vessels and pipework,
// six foil-wrapped water tanks in a truss cage, a white crew module, the
// propellant tanks, a big dark hexagonal shadow shield and one caloric torch.
// With the plan's fixes to the art: RADIATOR wings (they fold up against her
// sides while she harvests) where the concept had solar panels, and a mouth
// wider and lower than the art's oval: 56 m by 20 m.
//
// Moving parts, each a group of its own (setMouth, setWhalerRadiators):
//  - 'jaw': the lower jaw, hinged at its back (x 86) and dropping 25 deg;
//  - 'visor': the upper jaw's front, hinged at its top (x 112), lifting 8 deg;
//  - 'bars-1', 'bars-2': the two ranks of screen bars (instanced), hanging
//    from the palate and telescoping down to the jaw's floor as it opens;
//  - 'radiator-wing' (two): folding up about their root spars.
// Functional markings only: hazard bands at the jaw hinges, round the docking
// collar and beside the thruster quads; yellow rails; running lights.
//
// Local frame as for every ship: +X forward (bow), +Y port, +Z up. The group is
// scaled by SCALE like buildPacket's (children in design units, the group as a
// whole in metres); the parts are laid out in metres inside it.
import * as THREE from 'three/webgpu';
import { WHALER, gapeAt, mouthAngles } from '../../sim/whaler';
import { bake, bellMaterial, chamferBox, glass, glow, hazardMaterial, revolve, rodMesh, surface } from '../hullkit';
import { markNozzle } from './nozzles';

/** Metres per design unit (the same as the Packet's, so main.ts scales all ships alike). */
export const SCALE = 2.5;
/** Beyond this distance, m, the far model is drawn instead. */
export const WHALER_FAR = 4000;

export interface WhalerOptions {
  /** Swap to a far model beyond WHALER_FAR (a THREE.LOD). Default true; previews and checks pass false. */
  lod?: boolean;
  /** Mouth open, 0 (shut) .. 1 (wide). Default 0. */
  mouth?: number;
  /** Radiator wings out (1) or folded (0). Default 1. */
  radiators?: number;
}

// ---------- materials (made on first use, so importing this needs no GPU or DOM) ----------
interface Kit {
  armour: THREE.Material;
  truss: THREE.Material;
  gold: THREE.Material;
  silver: THREE.Material;
  white: THREE.Material;
  metal: THREE.Material;
  dark: THREE.Material;
  rail: THREE.Material;
  bellOut: THREE.Material;
  bellIn: THREE.Material;
  shield: THREE.Material;
  radiator: THREE.Material;
  glass: THREE.Material;
  lit: THREE.Material;
  lamp: THREE.Material;
  hazard: THREE.Material;
  red: THREE.Material;
  green: THREE.Material;
}
let kit: Kit | null = null;

function materials(): Kit {
  return (kit ??= {
    // Grey scuffed armour plate: pitted, chipped, frost in the seams (hullkit.ts armourTile). Low metalness, so it reads grey, not black, without a sky to reflect.
    armour: surface({ name: 'whaler-armour', color: 0x9a9da0, detail: 'armour', roughness: 0.62, metalness: 0.3, wear: 0.35, grime: 0.4, bare: 0xb9bcbf }),
    truss: surface({ name: 'whaler-truss', color: 0xb4b8bc, detail: 'machinery', roughness: 0.45, metalness: 0.5, wear: 0.1, grime: 0.35 }),
    // Foil blankets, crinkled film: half metal, rough, strongly creased, so they read lit gold and silver without a sky to mirror.
    gold: surface({ name: 'whaler-foil-gold', color: 0xe0b450, detail: 'foil', roughness: 0.42, metalness: 0.55, grime: 0.12, normalScale: 1.8 }),
    silver: surface({ name: 'whaler-foil-silver', color: 0xd8dbde, detail: 'foil', roughness: 0.4, metalness: 0.5, grime: 0.12, normalScale: 1.8 }),
    white: surface({ name: 'whaler-white', color: 0xd9d9d4, detail: 'plating', roughness: 0.6, metalness: 0.05, wear: 0.3, grime: 0.45 }),
    metal: surface({ name: 'whaler-metal', color: 0x9a9ea3, detail: 'machinery', roughness: 0.4, metalness: 0.8, wear: 0.15, grime: 0.35 }),
    dark: surface({ name: 'whaler-dark', color: 0x34353a, detail: 'machinery', roughness: 0.6, metalness: 0.45, wear: 0.35, grime: 0.3 }),
    rail: surface({ name: 'whaler-rail', color: 0xd9a520, detail: 'machinery', roughness: 0.55, metalness: 0.2, wear: 0.4, grime: 0.3 }),
    bellOut: bellMaterial(false),
    bellIn: bellMaterial(true),
    shield: surface({ name: 'whaler-shield', color: 0x5b5d60, detail: 'machinery', roughness: 0.85, metalness: 0.35, wear: 0.2, grime: 0.6 }),
    // Radiators: white thermal coating over the fin and its coolant tubes (high emittance, low absorptance), not dark solar cells.
    radiator: surface({ name: 'whaler-radiator', color: 0xc4c7c9, detail: 'radiator', roughness: 0.5, metalness: 0.08, grime: 0.2, emissive: [0xff5a28, 0.25], side: THREE.DoubleSide }),
    glass: glass('whaler-glass'),
    lit: glow(0xd9b47a, 'whaler-window-lit'),
    lamp: glow(0xfff4dd, 'whaler-floodlight'),
    hazard: hazardMaterial(),
    red: glow(0xff3020, 'whaler-light-port'),
    green: glow(0x30ff60, 'whaler-light-stbd'),
  });
}

// ---------- building blocks (metres) ----------
const V = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V(1);

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, keepUV = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (keepUV) m.userData.uv = 'keep';
  g.add(m);
  return m;
}
const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, b = 0.04) =>
  add(g, chamferBox(sx, sy, sz, b), mat, x, y, z);
/** Revolved part along X, centred on (y, z). */
const lathe = (g: THREE.Object3D, mat: THREE.Material, profile: [number, number][], sides: number, y = 0, z = 0, keepUV = false) =>
  add(g, revolve(profile, sides), mat, 0, y, z, keepUV);
function rod(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): THREE.Mesh {
  const m = rodMesh(mat, a, b, r, sides);
  g.add(m);
  return m;
}

/** Open lattice beam of square section w from a to b: four longerons, a batten frame every bay, one diagonal per face per bay. */
function lattice(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, w: number, bay = w): void {
  const d = b.clone().sub(a);
  const L = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(X, d.clone().normalize());
  const at = (s: number, cy: number, cz: number) => V(s, (cy * w) / 2, (cz * w) / 2).applyQuaternion(q).add(a);
  const bays = Math.max(1, Math.round(L / bay));
  const rl = Math.max(0.05, w * 0.04), rb = Math.max(0.035, w * 0.022);
  const C: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (const [cy, cz] of C) rod(g, mat, at(0, cy, cz), at(L, cy, cz), rl, 6);
  for (let i = 0; i <= bays; i++) {
    const s = (i / bays) * L;
    for (let k = 0; k < 4; k++) rod(g, mat, at(s, ...C[k]), at(s, ...C[(k + 1) % 4]), rb, 4);
    if (i === bays) break;
    const s1 = ((i + 1) / bays) * L;
    for (let k = 0; k < 4; k++) {
      const [p, n] = (i + k) % 2 ? [C[k], C[(k + 1) % 4]] : [C[(k + 1) % 4], C[k]];
      rod(g, mat, at(s, ...p), at(s1, ...n), rb, 4);
    }
  }
}

/**
 * A closed, faceted shell lofted along X through cross-sections (each a
 * polygon in (y, z), all with the same number of corners, x increasing),
 * capped at both ends: flat-shaded plates, as armour is built. Any polygon
 * shape (the jaw's is a U); wound outward whichever way the corners are given.
 */
export function loft(secs: { x: number; p: [number, number][] }[]): THREE.BufferGeometry {
  const n = secs[0].p.length;
  let area = 0;
  const p0 = secs[0].p;
  for (let i = 0; i < n; i++) { const [y0, z0] = p0[i], [y1, z1] = p0[(i + 1) % n]; area += y0 * z1 - y1 * z0; }
  const S = area < 0 ? secs.map((s) => ({ x: s.x, p: [...s.p].reverse() })) : secs; // counter-clockwise seen from +X
  const pos: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => pos.push(...a, ...b, ...c);
  for (let s = 0; s + 1 < S.length; s++) {
    const a = S[s], b = S[s + 1];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const A = [a.x, ...a.p[i]], B = [a.x, ...a.p[j]], C = [b.x, ...b.p[j]], D = [b.x, ...b.p[i]];
      tri(A, B, C);
      tri(A, C, D);
    }
  }
  // End caps: the polygon triangulated, facing -X at the first section and +X at the last.
  for (const [sec, out] of [[S[0], -1], [S[S.length - 1], 1]] as const) {
    const contour = sec.p.map(([y, z]) => new THREE.Vector2(y, z));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      const [a, b, c] = [sec.p[i], sec.p[j], sec.p[k]];
      const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
      const P = (q: [number, number]) => [sec.x, q[0], q[1]];
      if (ccw === (out > 0)) tri(P(a), P(b), P(c));
      else tri(P(a), P(c), P(b));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals(); // not indexed: flat facets
  return g;
}

// ---------- the head's shape (metres): a whale's, from the concept's side and top views ----------
//
// In plan the head is widest (64 m) from x 90 to 112, rounds in to 44 m at the
// visor's front edge (x 130) and tapers back to 44 m where it meets the melt
// plant (x 40). In profile its roof rises from the plant to a crest over the
// jaw (x 98) and falls in a blunt wedge to the overhanging upper lip; the long
// lower jaw's belly is flat and rises a little toward its lip. Each section is
// a rounded box (a superellipse: full cheeks, a domed roof and belly), split
// at the lip line: the upper jaw above, the lower jaw (a U round the mouth's
// channel) below.

const lerpTable = (t: readonly (readonly [number, number])[], x: number): number => {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (x <= t[i][0]) { const [x0, y0] = t[i - 1], [x1, y1] = t[i]; return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0); }
  }
  return t[t.length - 1][1];
};
/** Half-width of the head at x, m. */
export function headHalf(x: number): number {
  if (x >= 112) return 32 - 10 * ((x - 112) / 18) ** 2;
  if (x >= 90) return 32;
  return 32 - 10 * ((90 - x) / 50) ** 2;
}
const TOP: readonly (readonly [number, number])[] = [[40, 10], [55, 11.6], [70, 13.1], [86, 14.5], [98, 15], [106, 14.6], [112, 13.5], [118, 11], [123, 7.6], [127, 4.2], [129.2, 1.6], [130, 0.4]];
const BOT: readonly (readonly [number, number])[] = [[40, -10], [55, -11.6], [70, -13.2], [86, -15], [112, -15], [120, -14.6], [126, -14]];
/** The roof's crest and the belly's keel at x, m. */
export const headTop = (x: number) => lerpTable(TOP, x);
export const headBot = (x: number) => lerpTable(BOT, x);
/** The mouth channel's half-width at x (the jaw's cheeks at least 3 m thick). */
const channelHalf = (x: number) => Math.min(WHALER.mouth.half, headHalf(x) - 3);

/**
 * Superellipse exponents of the head's sections (2 an ellipse, larger
 * squarer): the upper jaw's rounded roof and cheeks; the lower jaw boxier,
 * flat-bellied with rounded corners, so its cheeks stay thick round the mouth's
 * channel down to the floor; the body behind rounding off toward the plant.
 */
const SQ = 2.6;
const sqLow = (x: number) => (x >= WHALER.jaw.x ? 6 : 3 + (3 * (x - WHALER.plant.x1)) / (WHALER.jaw.x - WHALER.plant.x1));
const se = (c: number, q = SQ) => Math.sign(c) * Math.abs(c) ** (2 / q);
/** The section's points from angle a0 to a1 (rad, 0 = port cheek at the lip line, pi/2 the crest), n steps. */
function arc(x: number, a0: number, a1: number, n: number): [number, number][] {
  const L = WHALER.mouth.lip, w = headHalf(x), up = headTop(x) - L, dn = L - headBot(x);
  const p: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n, c = Math.cos(a), s = Math.sin(a);
    const q = s >= 0 ? SQ : sqLow(x);
    p.push([w * se(c, q), L + (s >= 0 ? up : dn) * se(s, q)]);
  }
  return p;
}
/** Upper-jaw section at x: the roof from cheek to cheek, closed along the palate (the lip line). */
const upperSec = (x: number, n: number) => arc(x, 0, Math.PI, n);
/** Whole section (fixed body behind the jaw's hinge). */
const fullSec = (x: number, n: number) => [...arc(x, 0, Math.PI, n), ...arc(x, Math.PI, 2 * Math.PI, n).slice(1, -1)];
/** Lower-jaw section at x: the belly from cheek to cheek, then up and round the mouth's channel (inside walls, floor). */
function jawSec(x: number, n: number): [number, number][] {
  const L = WHALER.mouth.lip, F = WHALER.jaw.floor, c = channelHalf(x);
  return [...arc(x, Math.PI, 2 * Math.PI, n), [c, L], [c, F], [-c, F], [-c, L]];
}
/** The roof's height at (x, y), m (on the smooth shape; its facets lie within a few cm). */
export function roofZ(x: number, y: number): number {
  const w = headHalf(x), cy = Math.min(1, Math.abs(y) / w);
  const c = cy ** (SQ / 2), sn = Math.sqrt(Math.max(0, 1 - c * c));
  return WHALER.mouth.lip + (headTop(x) - WHALER.mouth.lip) * sn ** (2 / SQ);
}
/** How far out the cheek is at (x, z), m (above the lip line on the upper jaw, below it on the lower). */
export function cheekY(x: number, z: number): number {
  const L = WHALER.mouth.lip, h = z >= L ? headTop(x) - L : L - headBot(x), q = z >= L ? SQ : sqLow(x);
  const sz = Math.min(1, Math.abs(z - L) / h);
  const sn = sz ** (q / 2), c = Math.sqrt(Math.max(0, 1 - sn * sn));
  return headHalf(x) * c ** (2 / q);
}
const stations = (x0: number, x1: number, step: number, extra: number[] = []) => {
  const xs: number[] = [];
  const n = Math.max(1, Math.round((x1 - x0) / step));
  for (let i = 0; i <= n; i++) xs.push(x0 + ((x1 - x0) * i) / n);
  return [...new Set([...xs, ...extra])].sort((a, b) => a - b);
};

/** A thruster quad, local +Z outboard: housing on a pedestal, blanketed cap, five bells (fore, aft, both ways across, out). */
function quad(g: THREE.Object3D, k: Kit, x: number, y: number, z: number, outY: number, outZ: number, scale = 2.4): void {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  q.rotation.x = Math.atan2(outZ, outY) - Math.PI / 2;
  q.scale.setScalar(scale);
  box(q, k.dark, 0.9, 0.9, 0.55, 0, 0, 0.2, 0.08);
  box(q, k.gold, 0.6, 0.6, 0.05, 0, 0, 0.49, 0.02);
  box(q, k.metal, 0.5, 0.5, 0.6, 0, 0, -0.35, 0.04);
  box(q, k.hazard, 0.12, 0.9, 0.3, -0.62, 0, -0.25, 0.02); // hazard plate beside the cluster
  const prof: [number, number][] = [[-0.18, 0.08], [-0.06, 0.13], [0.06, 0.17], [0.18, 0.2]];
  const inner = revolve(prof, 10, true), outer = revolve(prof.map(([px, r]) => [px, r + 0.012] as [number, number]), 10);
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]]) {
    const n = new THREE.Group();
    n.position.set(dx * 0.6, dy * 0.6, 0.25 + dz * 0.45);
    n.quaternion.setFromUnitVectors(X, V(dx, dy, dz));
    add(n, outer, k.bellOut, 0, 0, 0, true);
    add(n, inner, k.bellIn, 0, 0, 0, true);
    markNozzle(n, 0.18, 1.4); // big bells on a heavy ship
    q.add(n);
  }
  g.add(q);
}

/** A foil-wrapped tank along X from x0 to x1 (domes included): blanket bands, alternating gold and silver, and straps. */
function tank(g: THREE.Object3D, k: Kit, x0: number, x1: number, y: number, z: number, r: number, startGold: boolean): void {
  const dome = 0.6 * r, b0 = x0 + dome, b1 = x1 - dome;
  const segs = Math.max(2, Math.round((b1 - b0) / 6.5));
  const matAt = (i: number) => ((i % 2 === 0) === startGold ? k.gold : k.silver);
  for (let i = 0; i < segs; i++) lathe(g, matAt(i), [[b0 + ((b1 - b0) * i) / segs, r], [b0 + ((b1 - b0) * (i + 1)) / segs, r]], 32, y, z);
  const end = (xc: number, dir: number, mat: THREE.Material) => {
    const prof: [number, number][] = [];
    for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); prof.push([xc + dir * Math.sin(a) * dome, Math.max(0, Math.cos(a) * r)]); }
    if (dir < 0) prof.reverse();
    lathe(g, mat, prof, 32, y, z);
  };
  end(b1, 1, matAt(segs - 1));
  end(b0, -1, matAt(0));
  for (let i = 0; i <= segs; i++) {
    const xs = b0 + ((b1 - b0) * i) / segs;
    lathe(g, k.metal, [[xs - 0.15, r], [xs - 0.15, r + 0.09], [xs + 0.15, r + 0.09], [xs + 0.15, r]], 32, y, z);
  }
}

/** A grab rail on stanchions, standing h off a surface whose outward normal is n. */
function handrail(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, n: THREE.Vector3, h = 0.6): void {
  const off = n.clone().multiplyScalar(h);
  rod(g, mat, a.clone().add(off), b.clone().add(off), 0.035, 5);
  const L = a.distanceTo(b), c = Math.max(2, Math.round(L / 1.5) + 1);
  for (let i = 0; i < c; i++) {
    const p = a.clone().lerp(b, i / (c - 1));
    rod(g, mat, p, p.clone().add(off), 0.03, 4);
  }
}

/** A circle as a revolve profile (x along, r out), the outside on the left: a torus about X when revolved. */
function circle(xc: number, rc: number, t: number, n = 14): [number, number][] {
  const p: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const f = -Math.PI + (2 * Math.PI * i) / n;
    p.push([xc + t * Math.sin(f), rc + t * Math.cos(f)]);
  }
  return p;
}

/** A group turning about an axis through `pivot`, whose children are laid out in her own axes (an inner group undoes the pivot). */
function hinged(name: string, pivot: THREE.Vector3): { outer: THREE.Group; inner: THREE.Group } {
  const outer = new THREE.Group();
  outer.name = name;
  outer.position.copy(pivot);
  const inner = new THREE.Group();
  inner.position.copy(pivot).multiplyScalar(-1);
  outer.add(inner);
  return { outer, inner };
}

// ---------- the moving parts ----------

/**
 * Open her mouth by f (0 shut .. 1 wide; near and far models alike): the
 * lower jaw drops about its hinge, the visor lifts, and the screen bars
 * reach down to the jaw's floor. Mouth opening at the lips about 20 m wide open.
 */
export function setMouth(model: THREE.Object3D, f: number): void {
  const a = mouthAngles(f), k = Math.min(1, Math.max(0, f));
  model.traverse((o) => {
    if (o.name === 'jaw') o.rotation.y = a.jaw; // + about Y: her bow end swings down
    else if (o.name === 'visor') o.rotation.y = -a.visor;
    else if (o.name === 'bars-1') o.scale.z = gapeAt(WHALER.bars.x1, k) - BAR_SHORT;
    else if (o.name === 'bars-2') o.scale.z = gapeAt(WHALER.bars.x2, k) - BAR_SHORT;
  });
}

/** The lower jaw's front (its lip), m: 4 m behind the visor's overhanging edge. */
const JAW_FRONT = 126;

/** The bars stop this far short of the palate-to-floor height (they hang from 0.4 m under the palate to 0.4 m over the floor). */
const BAR_SHORT = 0.8;

/** Radiator wings out (1) or folded up against her sides (0), or between. */
export function setWhalerRadiators(model: THREE.Object3D, f: number): void {
  const k = Math.min(1, Math.max(0, f));
  model.traverse((o) => {
    if (o.name === 'radiator-wing') o.rotation.x = (o.userData.side as number) * (1 - k) * (Math.PI / 2);
  });
}

// ---------- the model ----------

/** The Whaler in metres, origin amidships, as described in the file comment. Scaled by SCALE like the other ships. */
export function buildWhaler(opts: WhalerOptions = {}): THREE.Group {
  const g = new THREE.Group();
  g.name = 'whaler';
  g.scale.setScalar(SCALE);
  const m = new THREE.Group(); // everything below is in metres
  m.scale.setScalar(1 / SCALE);
  g.add(m);
  const near = buildNear();
  if (opts.lod === false) m.add(near);
  else {
    const lod = new THREE.LOD();
    lod.name = 'whaler-lod';
    lod.addLevel(near, 0);
    lod.addLevel(buildWhalerFar(), WHALER_FAR);
    m.add(lod);
  }
  // Drive plume, shown only while the main drive fires (render/plume.ts takes its place): the wide end at the bell.
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(7, 48, 32, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  plume.name = 'plume';
  plume.rotation.z = Math.PI / 2;
  plume.position.x = WHALER.stern - 24;
  plume.visible = false;
  m.add(plume);
  setMouth(g, opts.mouth ?? 0);
  setWhalerRadiators(g, opts.radiators ?? 1);
  return g;
}

function buildNear(): THREE.Group {
  const k = materials();
  const W = WHALER;
  const root = new THREE.Group();
  root.name = 'whaler-near';
  const hull = new THREE.Group();
  root.add(hull);
  const S = W.spine.half, L = W.mouth.lip, MW = W.mouth.half, J = W.jaw;

  // ---- the head, fixed parts: the body from the melt plant to the jaw's hinge (whole sections), the upper jaw on to the visor.
  const NS = 14; // facets on each half of a section
  add(hull, loft(stations(W.plant.x1, J.x, 4).map((x) => ({ x, p: fullSec(x, NS) }))), k.armour);
  add(hull, loft(stations(J.x, W.visor.x, 4).map((x) => ({ x, p: upperSec(x, NS) }))), k.armour);
  // The palate: a dark plate under the upper jaw, over the mouth, with floodlights; the throat's mouth at the jaw's hinge, dark.
  box(hull, k.dark, W.visor.x - J.x, 2 * MW - 0.6, 0.4, (W.visor.x + J.x) / 2, 0, L - 0.2, 0.05);
  box(hull, k.dark, 0.6, 2 * channelHalf(J.x) - 0.4, L - J.floor + 2, J.x + 0.2, 0, (L + J.floor) / 2, 0.1);
  for (const y of [-22, -11, 0, 11, 22]) {
    box(hull, k.dark, 1.4, 2.2, 0.7, 104, y, L - 0.75, 0.08);
    const lamp = add(hull, new THREE.PlaneGeometry(1.0, 1.8), k.lamp, 104, y, L - 1.12);
    lamp.rotation.x = Math.PI; // facing down into the mouth
  }
  // Jaw hinge knuckles outside the cheeks, with hazard plates.
  for (const s of [1, -1]) {
    const ky = cheekY(J.x, J.z);
    rod(hull, k.metal, V(J.x, s * (ky - 1), J.z), V(J.x, s * (ky + 1.4), J.z), 2.2, 16);
    box(hull, k.hazard, 4.4, 0.2, 1.0, J.x, s * (ky + 0.6), J.z + 3.1, 0.03);
    box(hull, k.hazard, 4.4, 0.2, 1.0, J.x, s * (ky + 0.6), J.z - 3.1, 0.03);
  }
  // Raised armour panels and hatches on the roof, a sensor dome and masts, rails, running lights.
  // Raised plates: doubled armour over the crest, and a row of heavy plates down each side of the roof.
  for (const [x, y, sx, sy] of [[84, 9, 10, 7], [84, -9, 10, 7], [96, 0, 9, 10], [72, 0, 8, 9], [102, 17, 8, 6], [102, -17, 8, 6], [92, 21, 9, 5], [92, -21, 9, 5], [78, 17, 9, 6], [78, -17, 9, 6]] as const) {
    const pl = box(hull, k.armour, sx, sy, 0.7, x, y, roofZ(x, y) + 0.05, 0.25);
    pl.rotation.x = Math.atan2(roofZ(x, y + 0.5) - roofZ(x, y - 0.5), 1); // lying on the roof's slope
  }
  // Heavy plates down the upper cheeks, standing proud (the concept's patchwork of armour).
  for (const s of [1, -1]) {
    for (const [x, z, sx, sz] of [[76, 6, 10, 5], [88, 8, 9, 5], [100, 2, 10, 4], [74, -6, 10, 4]] as const) {
      const y = cheekY(x, z);
      const pl = box(hull, k.armour, sx, 0.7, sz, x, s * (y - 0.1), z, 0.2);
      const dy = cheekY(x, z + 0.5) - cheekY(x, z - 0.5);
      pl.rotation.x = -s * Math.atan2(dy, 1); // lying on the cheek's slope
    }
  }
  box(hull, k.dark, 2.4, 2.4, 0.4, 88, 3, roofZ(88, 3) + 0.15, 0.06); // roof hatch
  box(hull, k.hazard, 3.0, 0.25, 0.1, 88, 4.4, roofZ(88, 4.4) + 0.3, 0.02);
  const dome = new THREE.Group();
  dome.position.set(80, -4, roofZ(80, 4) - 0.2);
  dome.rotation.y = -Math.PI / 2; // lathe's +x to +z
  lathe(dome, k.white, [[0, 2.6], [0.6, 2.6], [1.6, 2.2], [2.4, 1.3], [2.8, 0]], 24);
  lathe(dome, k.dark, [[-0.6, 0], [-0.6, 2.8], [0, 2.8]], 24);
  hull.add(dome);
  for (const [x, y, h] of [[82, 5, 7], [92, -14, 5]] as const) {
    rod(hull, k.metal, V(x, y, roofZ(x, y) - 0.3), V(x, y, roofZ(x, y) + h), 0.12, 6);
    box(hull, k.dark, 0.5, 0.5, 0.5, x, y, roofZ(x, y) + h, 0.05);
  }
  for (const s of [1, -1]) {
    handrail(hull, k.rail, V(80, s * 12.5, roofZ(80, 12.5)), V(100, s * 12.5, roofZ(100, 12.5)), V(0, 0, 1), 0.7);
    const ry = cheekY(106, 6);
    box(hull, k.dark, 0.5, 0.5, 0.5, 106, s * (ry + 0.1), 6, 0.05);
    add(hull, new THREE.SphereGeometry(0.3, 8, 6), s > 0 ? k.red : k.green, 106, s * (ry + 0.5), 6);
  }

  // ---- the docking boom: a lattice out over the visor to the collar, the port face at x 138.
  const B = W.boom;
  box(hull, k.dark, 6, 5, B.z - roofZ(B.x0, 0) + 0.8, B.x0, 0, (B.z + roofZ(B.x0, 0) - 0.8) / 2, 0.2); // its foot on the roof
  lattice(hull, k.truss, V(B.x0, 0, B.z), V(B.x1 - 4, 0, B.z), 2, 2.4);
  const col = new THREE.Group();
  col.position.set(0, 0, B.z);
  lathe(col, k.metal, [[B.x1 - 4.2, 0], [B.x1 - 4.2, 2.4], [B.x1 - 0.4, 2.4], [B.x1 - 0.4, 1.7], [B.x1, 1.7], [B.x1, 0]], 32);
  lathe(col, k.hazard, [[B.x1 - 3.8, 2.43], [B.x1 - 2.6, 2.43]], 32);
  add(col, revolve(circle(B.x1 - 0.12, 2.0, 0.12, 8), 40), k.metal); // capture ring
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    box(col, k.dark, 0.6, 0.45, 0.45, B.x1 - 0.8, 2.6 * Math.cos(a), 2.6 * Math.sin(a), 0.05);
  }
  hull.add(col);
  box(hull, k.dark, 0.4, 0.4, 0.4, B.x1 - 2.5, 0, B.z + 2.6, 0.05);
  add(hull, new THREE.SphereGeometry(0.22, 8, 6), k.lamp, B.x1 - 2.5, 0, B.z + 2.95); // bow light, white

  // ---- thruster quads at the head's four corners, and four round the drive.
  for (const s of [1, -1]) {
    for (const [x, z] of [[100, 8], [81, -7]] as const) {
      const y = cheekY(x, z);
      box(hull, k.metal, 2.4, 1.6 + 0.4, 1.6, x, s * (y + 0.2), z, 0.1);
      quad(hull, k, x, s * (y + 1.2), z, s, 0);
    }
  }

  // ---- throat and crushers (x 40-70, inside the head's tapering body): roll-crusher drums along its belly, motors at their ends.
  const T = W.throat;
  for (const x of [50, 61]) {
    const drum = new THREE.Group();
    drum.position.set(x, 0, headBot(x) - 0.6);
    drum.rotation.z = Math.PI / 2; // lathe's +x along y
    lathe(drum, k.metal, [[-15, 0], [-15, 3.2], [15, 3.2], [15, 0]], 24);
    for (const yy of [-10, -3.5, 3.5, 10]) lathe(drum, k.dark, [[yy - 0.4, 3.2], [yy - 0.4, 3.45], [yy + 0.4, 3.45], [yy + 0.4, 3.2]], 24);
    hull.add(drum);
    for (const s of [1, -1]) box(hull, k.dark, 4, 3, 4.5, x, s * 16.8, headBot(x) - 0.6, 0.2); // motor and gearbox
  }
  for (const s of [1, -1]) for (const x of [46, 56, 66]) box(hull, k.dark, 3, 0.4, 5, x, s * (cheekY(x, 0) + 0.1), 0, 0.05); // access panels

  // ---- melt plant (x 15-40): heat exchangers and settling vessels round the spine, pipework, rails.
  const P = W.plant;
  for (const [y, z] of [[7, 6], [-7, 6], [7, -6], [-7, -6]] as const) {
    lathe(hull, k.metal, [[P.x0 + 1.5, 0], [P.x0 + 2.5, 3.4], [P.x0 + 3.5, 4.3], [P.x1 - 4, 4.3], [P.x1 - 3, 3.4], [P.x1 - 2, 0]], 24, y, z);
    for (const x of [P.x0 + 7, P.x1 - 9]) lathe(hull, k.dark, [[x - 0.3, 4.3], [x - 0.3, 4.55], [x + 0.3, 4.55], [x + 0.3, 4.3]], 24, y, z);
  }
  for (const s of [1, -1]) {
    // A settling vessel standing up each side (white, insulated), with its legs.
    const v = new THREE.Group();
    v.position.set((P.x0 + P.x1) / 2, s * 15.5, -9);
    v.rotation.y = -Math.PI / 2;
    lathe(v, k.white, [[0, 0], [0.5, 3.2], [1.5, 3.8], [15, 3.8], [16, 3.2], [16.8, 0]], 24);
    hull.add(v);
    for (const [x, y, z] of [[P.x0 + 2, s * 7, 6], [P.x1 - 2, s * 7, -6]] as const) rod(hull, k.dark, V(x, y, z), V((P.x0 + P.x1) / 2, s * 11, z * 0.8), 0.5, 8);
    rod(hull, k.dark, V(P.x1 + 1, s * 10, -9), V(P.x0 - 1, s * 10, -9), 0.6, 8); // water main to the tanks
    rod(hull, k.metal, V(T.x0, s * 4, 9.5), V(P.x0 - 2, s * 4, 4), 0.45, 8); // slurry from the crushers
    handrail(hull, k.rail, V(P.x0 + 1, s * 12, 9), V(P.x1 - 1, s * 12, 9), V(0, 0, 1), 0.8);
  }
  box(hull, k.dark, P.x1 - P.x0 + 1, 18, 1.0, (P.x0 + P.x1) / 2, 0, 0, 0.1); // plant deck
  box(hull, k.dark, 3, 3, 3, P.x0 + 2, 0, -10.5, 0.2); // reject pump, outlet aft and down
  rod(hull, k.metal, V(P.x0 + 2, 0, -12), V(P.x0 - 6, 0, -15), 0.5, 8);

  // ---- the spine: a 5 m lattice from the shadow shield to the plant, pipe runs along it.
  lattice(hull, k.truss, V(W.spine.x0), V(W.spine.x1), 2 * S, 5);
  for (const [y, z, r] of [[1.5, -1.6, 0.3], [-1.5, -1.6, 0.22]] as const) rod(hull, k.dark, V(W.spine.x0 + 2, y, z), V(W.spine.x1 - 2, y, z), r, 8);

  // ---- water tanks: three pairs either side of the spine, in a truss cage.
  const Wt = W.water;
  for (let i = 0; i < Wt.pairs; i++) {
    const x1 = Wt.x1 - i * Wt.len, x0 = x1 - Wt.len;
    for (const s of [1, -1]) {
      tank(hull, k, x0 + 0.5, x1 - 0.5, s * Wt.off, 0, Wt.r, (i + (s > 0 ? 0 : 1)) % 2 === 0);
      for (const x of [x0 + 6, x1 - 6]) {
        rod(hull, k.metal, V(x, s * S, 0), V(x, s * (Wt.off - Wt.r + 0.2), 0), 0.3, 6);
        rod(hull, k.metal, V(x, s * (Wt.off + Wt.r - 0.2), 0), V(x, s * 19.5, 0), 0.3, 6);
      }
    }
  }
  const cx0 = Wt.x1 - Wt.pairs * Wt.len;
  // An open cage: a light longeron at each corner, a ring frame of single tubes between the pairs, one diagonal brace a face.
  const CY = 19.5, CZ = 9;
  for (const [y, z] of [[CY, CZ], [-CY, CZ], [-CY, -CZ], [CY, -CZ]] as const) rod(hull, k.truss, V(cx0, y, z), V(Wt.x1, y, z), 0.35, 8);
  for (let i = 0; i <= Wt.pairs; i++) {
    const x = Wt.x1 - i * Wt.len;
    const C4: [number, number][] = [[CY, CZ], [-CY, CZ], [-CY, -CZ], [CY, -CZ]];
    for (let c = 0; c < 4; c++) rod(hull, k.truss, V(x, ...C4[c]), V(x, ...C4[(c + 1) % 4]), 0.25, 6);
    if (i < Wt.pairs) for (const [a, b] of [[0, 1], [2, 3]] as const) rod(hull, k.truss, V(x, ...C4[a]), V(x - Wt.len, ...C4[b]), 0.14, 5); // top and bottom diagonals
  }
  // Catwalks over and under the spine between the tanks (pipe galleries), rails along them.
  for (const z of [6, -6]) {
    box(hull, k.metal, Wt.x1 - cx0, 4, 0.3, (cx0 + Wt.x1) / 2, 0, z, 0.05);
    for (let x = cx0 + 4; x < Wt.x1; x += 8) rod(hull, k.truss, V(x, 0, z), V(x, 0, Math.sign(z) * S), 0.15, 5); // its posts to the spine
  }
  for (const s of [1, -1]) handrail(hull, k.rail, V(cx0 + 2, s * 1.9, 6.15), V(Wt.x1 - 2, s * 1.9, 6.15), V(0, 0, 1), 0.8);

  // ---- crew module (x -75 to -60): white pressure hull on the spine, windows, hatch, dome and antennas.
  const C = W.crew;
  const cxm = (C.x0 + C.x1) / 2, czm = (C.z0 + C.z1) / 2;
  box(hull, k.white, C.x1 - C.x0, 2 * C.half, C.z1 - C.z0, cxm, 0, czm, 1.4);
  box(hull, k.dark, C.x1 - C.x0 + 0.3, 2 * C.half + 0.3, 0.8, cxm, 0, C.z0 + 2.5, 0.15); // equipment belt
  for (const s of [1, -1]) {
    for (let i = 0; i < 6; i++) {
      const pane = add(hull, new THREE.PlaneGeometry(1.0, 0.7), (i * 3 + (s > 0 ? 1 : 2)) % 4 < 2 ? k.lit : k.glass, C.x0 + 2 + i * 2.2, s * (C.half + 0.02), 5);
      pane.quaternion.setFromUnitVectors(V(0, 0, 1), V(0, s, 0));
    }
    box(hull, k.hazard, 2.2, 0.12, 2.8, C.x1 - 2.5, s * (C.half - 0.02), 0.8, 0.03);
    box(hull, k.white, 1.8, 0.2, 2.4, C.x1 - 2.5, s * (C.half + 0.02), 0.8, 0.05);
    handrail(hull, k.rail, V(C.x0 + 1.5, s * C.half, 3), V(C.x1 - 4.5, s * C.half, 3), V(0, s, 0), 0.3);
  }
  const cdome = new THREE.Group();
  cdome.position.set(C.x0 + 4, 0, C.z1);
  cdome.rotation.y = -Math.PI / 2;
  lathe(cdome, k.white, [[0, 2.0], [0.5, 2.0], [1.4, 1.6], [2.0, 0.9], [2.3, 0]], 24);
  hull.add(cdome);
  rod(hull, k.metal, V(C.x1 - 3, 3, C.z1), V(C.x1 - 3, 3, C.z1 + 6), 0.1, 5);

  // ---- radiator booms to the wing roots (the wings themselves fold: groups of their own below).
  const R = W.radiators;
  for (const s of [1, -1]) {
    for (const x of [R.x0 + 6, R.x1 - 6]) lattice(hull, k.truss, V(x, s * S, 0), V(x, s * (R.y0 - 0.4), 0), 1.2, 1.6);
    rod(hull, k.metal, V(R.x0 + 4, s * S, 0.6), V(R.x0 + 4, s * (R.y0 - 0.4), 0.6), 0.18, 6); // coolant line
    lathe(hull, k.metal, [[R.x0 + 1.5, 0.8], [R.x1 - 1.5, 0.8]], 12, s * R.y0, 0); // hinge spar
    for (const x of [R.x0 + 1.5, R.x1 - 3.5]) lathe(hull, k.hazard, [[x, 0.84], [x + 2, 0.84]], 12, s * R.y0, 0); // hazard bands at its hinges
  }

  // ---- propellant: four white insulated tanks on the diagonals; struts to the spine.
  const Pt = W.prop;
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const ty = Pt.off * y, tz = Pt.off * z, d = 0.6 * Pt.r;
    const prof: [number, number][] = [[Pt.x0, 0]];
    for (let i = 1; i <= 5; i++) { const a = (i / 5) * (Math.PI / 2); prof.push([Pt.x0 + d - Math.cos(a) * d, Math.sin(a) * Pt.r]); }
    for (let i = 4; i >= 0; i--) { const a = (i / 5) * (Math.PI / 2); prof.push([Pt.x1 - d + Math.cos(a) * d, Math.sin(a) * Pt.r]); }
    lathe(hull, k.white, prof, 28, ty, tz);
    for (const x of [Pt.x0 + 6, Pt.x1 - 6]) {
      lathe(hull, k.metal, [[x - 0.15, Pt.r], [x - 0.15, Pt.r + 0.08], [x + 0.15, Pt.r + 0.08], [x + 0.15, Pt.r]], 28, ty, tz);
      rod(hull, k.metal, V(x, S * y, S * z), V(x, ty - 0.68 * Pt.r * y, tz - 0.68 * Pt.r * z), 0.25);
    }
    rod(hull, k.dark, V(Pt.x0 - 0.5, ty * 0.6, tz * 0.6), V(W.drive.x1, ty * 0.35, tz * 0.35), 0.3, 8); // feed
  }

  // ---- shadow shield (a big dark hexagon), the drive block, the torch and its field coils.
  const Sh = W.shield, D = W.drive;
  lathe(hull, k.shield, [[Sh.x - 0.7, 0], [Sh.x - 0.7, Sh.r], [Sh.x + 0.7, Sh.r], [Sh.x + 0.7, 0]], 6);
  lathe(hull, k.metal, [[Sh.x - 0.8, Sh.r - 0.2], [Sh.x - 0.8, Sh.r + 0.25], [Sh.x + 0.8, Sh.r + 0.25], [Sh.x + 0.8, Sh.r - 0.2], [Sh.x - 0.8, Sh.r - 0.2]], 6);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    rod(hull, k.dark, V(D.x0 + 1, D.half * Math.cos(a), D.half * Math.sin(a)), V(Sh.x - 0.7, Sh.r * 0.9 * Math.cos(a), Sh.r * 0.9 * Math.sin(a)), 0.35, 6);
  }
  box(hull, k.white, D.x1 - D.x0, 2 * D.half, 2 * D.half, (D.x0 + D.x1) / 2, 0, 0, 1.0);
  box(hull, k.dark, D.x1 - D.x0 + 0.3, 2 * D.half + 0.3, 1.0, (D.x0 + D.x1) / 2, 0, 0, 0.15);
  const E = W.stern;
  lathe(hull, k.dark, [[-119, 0], [-119, 2.0], [D.x0, 2.6], [D.x0, 0]], 20); // chamber
  const bprof: [number, number][] = [];
  for (let i = 0; i <= 12; i++) { const s = i / 12; bprof.push([-119 + s * (E + 119), 1.3 + 5.2 * Math.pow(s, 0.6)]); }
  lathe(hull, k.bellIn, bprof, 40, 0, 0, true);
  add(hull, revolve(bprof.map(([x, r]) => [x, r + 0.08] as [number, number]), 40, true), k.bellOut, 0, 0, 0, true);
  lathe(hull, k.metal, [[E - 0.1, 6.4], [E - 0.1, 6.7], [E + 0.15, 6.7], [E + 0.15, 6.4], [E - 0.1, 6.4]], 40); // exit lip
  for (const f of [0.25, 0.55, 0.85]) {
    const x = -119 + f * (E + 119), rr = 1.3 + 5.2 * Math.pow(f, 0.6) + 0.5;
    add(hull, revolve(circle(x, rr, 0.35, 8), 40), k.metal); // field coils round the bell
  }
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const r = Math.SQRT1_2;
    box(hull, k.metal, 1.6, 1.6, 1.6, -112, y * 5.8, z * 5.8, 0.1);
    quad(hull, k, -112, y * 6.9, z * 6.9, y * r, z * r);
  }
  box(hull, k.dark, 0.5, 0.5, 0.5, Sh.x + 1, 0, Sh.r - 1, 0.05);
  add(hull, new THREE.SphereGeometry(0.25, 8, 6), k.lamp, Sh.x + 1.3, 0, Sh.r - 1); // stern light, white

  for (const x of [W.bars.x1, W.bars.x2]) box(hull, k.dark, 1.6, 2 * MW, 1.0, x, 0, L - 0.5, 0.1); // header beams carrying the screen bars
  bake(hull, 1);

  // ---- the visor: the upper jaw's front, hinged at its top, the floodlights under its lip.
  const vis = hinged('visor', V(W.visor.x, 0, W.visor.z));
  add(vis.inner, loft(stations(W.visor.x, W.bow, 3, [127.5, 129.2]).map((x) => ({ x, p: upperSec(x, NS) }))), k.armour);
  box(vis.inner, k.dark, W.bow - W.visor.x - 2, 2 * channelHalf(124) - 0.6, 0.4, (W.bow + W.visor.x) / 2 - 1, 0, L - 0.2, 0.05); // its underside over the mouth
  for (const y of [-20, -12, -4, 4, 12, 20]) {
    box(vis.inner, k.dark, 1.4, 2.6, 0.8, 125.5, y, L - 0.8, 0.08);
    const lamp = add(vis.inner, new THREE.PlaneGeometry(1.0, 2.2), k.lamp, 125.5, y, L - 1.22);
    lamp.rotation.x = Math.PI;
  }
  for (const [x, y] of [[117, 10], [117, -10], [122, 0]] as const) {
    const pl = box(vis.inner, k.armour, 7, 6, 0.6, x, y, roofZ(x, y) + 0.05, 0.2);
    pl.rotation.y = Math.atan2(roofZ(x - 0.5, y) - roofZ(x + 0.5, y), 1); // on the visor's slope
  }
  bake(vis.inner, 1);
  root.add(vis.outer);

  // ---- the lower jaw: a deep U of armour hinged at its back, the conveyor floor inside, the lip wall at its front.
  const jaw = hinged('jaw', V(J.x, 0, J.z));
  add(jaw.inner, loft(stations(J.x, JAW_FRONT, 4).map((x) => ({ x, p: jawSec(x, NS) }))), k.armour);
  const lipC = channelHalf(JAW_FRONT - 2);
  box(jaw.inner, k.armour, 4.5, 2 * lipC + 0.2, L - J.floor, JAW_FRONT - 2.25, 0, (L + J.floor) / 2, 0.4); // the lip wall
  box(jaw.inner, k.dark, JAW_FRONT - 4.5 - J.x, 2 * channelHalf(JAW_FRONT) - 0.4, 0.3, (JAW_FRONT - 4.5 + J.x) / 2, 0, J.floor + 0.15, 0.05); // conveyor floor
  for (let x = J.x + 5; x < JAW_FRONT - 5; x += 6) box(jaw.inner, k.metal, 0.4, 2 * channelHalf(x) - 0.8, 0.35, x, 0, J.floor + 0.45, 0.05); // its flights
  for (const s of [1, -1]) {
    // The channel's inside walls lined dark (wear liners), so the open mouth reads as a dark slot behind the bars.
    box(jaw.inner, k.dark, 116 - J.x, 0.25, L - J.floor - 0.4, (116 + J.x) / 2, s * (WHALER.mouth.half - 0.13), (L + J.floor) / 2, 0.03);
    box(jaw.inner, k.dark, 0.8, 0.3, L - J.floor - 1, 118, s * (channelHalf(118) - 0.1), (L + J.floor) / 2, 0.05);
    const cy = cheekY(104, -8);
    const pl = box(jaw.inner, k.armour, 16, 0.8, 6, 104, s * (cy + 0.1), -8, 0.25); // cheek plates
    pl.rotation.x = s * 0.18;
    const ly = cheekY(120, -4);
    box(jaw.inner, k.dark, 0.5, 0.5, 0.5, 120, s * (ly + 0.1), -4, 0.05);
    add(jaw.inner, new THREE.SphereGeometry(0.3, 8, 6), k.lamp, 120, s * (ly + 0.45), -4); // lip lights, white
  }
  bake(jaw.inner, 1);
  root.add(jaw.outer);

  // ---- screen bars: two ranks hanging from the palate, instanced; their groups stretch down to the jaw's floor.
  const Bk = W.bars;
  for (const [name, x, pitch, r, sides] of [['bars-1', Bk.x1, Bk.pitch1, 0.32, 8], ['bars-2', Bk.x2, Bk.pitch2, 0.075, 5]] as const) {
    const n = Math.floor((2 * MW - 1) / pitch) + 1;
    const geo = new THREE.CylinderGeometry(r, r, 1, sides, 1, false);
    geo.rotateX(Math.PI / 2); // along z
    geo.translate(0, 0, -0.5); // from the palate down
    // Detail uvs in tiles (metres / 2 m): round and along.
    const uvs = geo.attributes.uv;
    for (let i = 0; i < uvs.count; i++) uvs.setXY(i, (uvs.getX(i) * 2 * Math.PI * r) / 2, (uvs.getY(i) * 20) / 2);
    const bars = new THREE.InstancedMesh(geo, k.metal, n);
    bars.name = `${name}-mesh`;
    const mtx = new THREE.Matrix4();
    for (let i = 0; i < n; i++) bars.setMatrixAt(i, mtx.makeTranslation(0, -((n - 1) * pitch) / 2 + i * pitch, 0));
    bars.instanceMatrix.needsUpdate = true;
    bars.computeBoundingSphere();
    bars.frustumCulled = false; // (the group's z scale changes)
    const grp = new THREE.Group();
    grp.name = name;
    grp.position.set(x, 0, L - 0.4);
    grp.add(bars);
    root.add(grp);
  }

  // ---- radiator wings: each a group turning about its root spar (rotation.x): one thin white panel of fin and coolant
  // tubes, its supply and return headers along the root and tip, and a few thin stiffeners standing edge-on across it.
  for (const s of [1, -1]) {
    const w = hinged('radiator-wing', V((R.x0 + R.x1) / 2, s * R.y0, 0));
    w.outer.userData.side = s;
    const r0 = R.y0 + 0.7, r1 = R.y1;
    box(w.inner, k.radiator, R.x1 - R.x0, r1 - r0, 0.08, (R.x0 + R.x1) / 2, (s * (r0 + r1)) / 2, 0, 0.02);
    for (const x of [R.x0 + 0.5, (R.x0 + R.x1) / 2, R.x1 - 0.5]) box(w.inner, k.metal, 0.06, r1 - r0, 0.5, x, (s * (r0 + r1)) / 2, 0.29, 0.01); // stiffeners, edge-on
    rod(w.inner, k.metal, V(R.x0, s * (r1 + 0.1), 0), V(R.x1, s * (r1 + 0.1), 0), 0.14, 6); // tip header
    rod(w.inner, k.metal, V(R.x0, s * (R.y0 + 0.3), 0), V(R.x1, s * (R.y0 + 0.3), 0), 0.3, 8); // root spar and supply header
    bake(w.inner, 1);
    root.add(w.outer);
  }
  return root;
}

/**
 * Her far model (beyond WHALER_FAR): the same outline in a few hundred
 * triangles, plain colours. The jaw and the wings are named as the near
 * model's, so they move with it (the visor and bars are too small to see).
 */
export function buildWhalerFar(): THREE.Group {
  const k = materials();
  const W = WHALER;
  const g = new THREE.Group();
  g.name = 'whaler-far';
  const hull = new THREE.Group();
  g.add(hull);
  const S = W.spine.half;
  add(hull, loft([40, 60, 75, W.jaw.x].map((x) => ({ x, p: fullSec(x, 5) }))), k.armour);
  add(hull, loft([W.jaw.x, 98, 112, 120, 126, 130].map((x) => ({ x, p: upperSec(x, 5) }))), k.armour);
  box(hull, k.white, W.plant.x1 - W.plant.x0, 22, 18, (W.plant.x0 + W.plant.x1) / 2, 0, 0, 0.5);
  box(hull, k.dark, W.spine.x1 - W.spine.x0, 2 * S, 2 * S, (W.spine.x0 + W.spine.x1) / 2, 0, 0, 0.2);
  const Wt = W.water;
  for (let i = 0; i < Wt.pairs; i++) {
    const x1 = Wt.x1 - i * Wt.len, x0 = x1 - Wt.len;
    for (const s of [1, -1]) {
      lathe(hull, (i + (s > 0 ? 0 : 1)) % 2 === 0 ? k.gold : k.silver, [[x0 + 0.5, 0], [x0 + 4, Wt.r], [x1 - 4, Wt.r], [x1 - 0.5, 0]], 8, s * Wt.off, 0);
    }
  }
  const C = W.crew;
  box(hull, k.white, C.x1 - C.x0, 2 * C.half, C.z1 - C.z0, (C.x0 + C.x1) / 2, 0, (C.z0 + C.z1) / 2, 0.6);
  for (const [y, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) lathe(hull, k.white, [[W.prop.x0, 0], [W.prop.x0 + 2, W.prop.r], [W.prop.x1 - 2, W.prop.r], [W.prop.x1, 0]], 6, y * W.prop.off, z * W.prop.off);
  lathe(hull, k.dark, [[W.shield.x - 0.7, 0], [W.shield.x - 0.7, W.shield.r], [W.shield.x + 0.7, W.shield.r], [W.shield.x + 0.7, 0]], 6);
  box(hull, k.white, W.drive.x1 - W.drive.x0, 2 * W.drive.half, 2 * W.drive.half, (W.drive.x0 + W.drive.x1) / 2, 0, 0, 0.3);
  lathe(hull, k.dark, [[W.stern, 6.6], [-119, 1.5], [-119, 0]], 10);
  bake(hull, 1);
  const jaw = hinged('jaw', V(W.jaw.x, 0, W.jaw.z));
  add(jaw.inner, loft([W.jaw.x, 112, JAW_FRONT].map((x) => ({ x, p: jawSec(x, 5) }))), k.armour);
  bake(jaw.inner, 1);
  g.add(jaw.outer);
  const R = W.radiators;
  for (const s of [1, -1]) {
    const w = hinged('radiator-wing', V((R.x0 + R.x1) / 2, s * R.y0, 0));
    w.outer.userData.side = s;
    box(w.inner, k.radiator, R.x1 - R.x0, R.y1 - R.y0, 0.1, (R.x0 + R.x1) / 2, (s * (R.y0 + R.y1)) / 2, 0, 0.03);
    bake(w.inner, 1);
    g.add(w.outer);
  }
  return g;
}
