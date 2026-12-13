// The smack (docs/oceans.md 5, stage O6), from art/concepts/ocean-smack.png
// (the model) and ocean-under.png (her paint in the water): a 32 m by 6.4 m
// free-flooding fairing of white panels with a row of darker titanium panels
// along each side and a dark titanium bow cap over the crew sphere, five
// viewport bosses on the bow, her six floods (render/watermath.ts SMACK_LAMPS:
// a bow pair, a chin pair, a top pair) in recessed or raised housings exactly
// where their light comes from, two manipulators under the chin with the
// sample basket on its skid (or lowered on its cables), bow planes, paired
// bottles low along each side, the keel with its drop weights, tunnel
// thruster grilles fore and aft, the docking skirt over the lock (sim/smack.ts
// lock at x -4.8), a short fin with a mast, and the ducted pump-jet with its
// stator vanes behind a cruciform tail whose trailing parts are the stern
// planes and rudders.
//
// Her own axes (as sim/smack.ts and render/watermath.ts SMACK_LAMPS): x
// forward, y to port, z up, m from her middle. Materials: the underwater
// 'hull' material (render/ocean/paint.ts) for everything painted or bare, the
// lamp, viewport materials for what glows. Moving parts are their own meshes
// under named groups: 'prop' (spins about x), 'bowplane-l/r', 'flap-top',
// 'flap-bottom' (rudders), 'flap-port', 'flap-stbd' (stern planes), the arms
// ('arm-l/r' > 'shoulder' > 'elbow' > 'wrist' > 'finger-a/b') and 'basket'
// with its 'cables'. poseSmack moves them.
import * as THREE from 'three/webgpu';
import { SMACK_LAMPS } from '../watermath';
import type { WaterMats } from '../oceanmodels';
import { C, OKit, V, aim, at, box, cyl, disc, grating, latheX, latheZ, panels, plain, rod, sphere, titanium, torus, type MatKey, type Paint } from './okit';

const deg = Math.PI / 180;
/** Her fairing's figures (m). */
export const HULL = {
  /** Mid-body radius; the bow an ellipse over this length; the tail tapers to `tail` at x = tailX. */
  R: 3.2, noseFrom: 10, nose: 16, taperFrom: -6, tailX: -15.2, tail: 0.85,
  /** Panels: columns round (16), rows along (m). */
  cols: 16, row: 2.4,
  /** Pump-jet duct: inner and outer radius, from x0 back to x1. */
  duct: { ri: 1.85, ro: 2.25, x0: -15.0, x1: -16.9 },
  /** Hinge of the tail's moving parts (x), the fins' reach from her axis (m). */
  hinge: -14.25, finSpan: 3.75,
  /** Bow planes: at x (the pivot), out to this far from her axis. */
  bowPlaneX: 10, bowPlaneSpan: 4.75,
  /** The docking skirt over the lock (sim/smack.ts: lock at x -4.8). */
  skirtX: -4.8,
};

/** Her fairing's radius at x (m). */
export function hullR(x: number): number {
  const h = HULL;
  if (x >= h.nose) return 0;
  if (x > h.noseFrom) { const t = (x - h.noseFrom) / (h.nose - h.noseFrom); return h.R * Math.sqrt(Math.max(0, 1 - t * t)); }
  if (x >= h.taperFrom) return h.R;
  if (x > h.tailX) { const t = (h.taperFrom - x) / (h.taperFrom - h.tailX); return h.tail + (h.R - h.tail) * Math.pow(Math.cos((t * Math.PI) / 2), 1.15); }
  return h.tail;
}
/** A point on her fairing at x and angle a (rad, from +z towards +y), and the outward normal there. */
export function onHull(x: number, a: number): { p: THREE.Vector3; n: THREE.Vector3 } {
  const r = hullR(x), e = 0.01, dr = (hullR(x + e) - hullR(x - e)) / (2 * e);
  const p = V(x, r * Math.sin(a), r * Math.cos(a));
  const n = V(-dr, Math.sin(a), Math.cos(a)).normalize();
  return { p, n };
}

/** A frame on her skin at p: z along the normal n, x along her length (as near as the skin allows). */
function skin(p: THREE.Vector3, n: THREE.Vector3, lift = 0): THREE.Matrix4 {
  const ez = n.clone().normalize(), ex = V(1, 0, 0).addScaledVector(ez, -ez.x).normalize(), ey = ez.clone().cross(ex);
  return new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(p.clone().addScaledVector(ez, lift));
}

const hash = (i: number, j: number) => {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export interface ArmPose { yaw: number; shoulder: number; elbow: number; wrist: number; grip: number }
export interface SmackPose {
  /** Propeller angle (rad). */
  spin: number;
  /** Bow planes, stern planes (trailing edge down +) and rudders (trailing edge to port +), rad. */
  bow: number;
  stern: number;
  rudder: number;
  armL: ArmPose;
  armR: ArmPose;
  /** The basket: 0 on its skid, 1 lowered on its cables (2.4 m). */
  basket: number;
}
/** Arms folded under the chin (running), and reaching out and down (working: ocean-under.png). */
export const ARM_STOWED: ArmPose = { yaw: 0, shoulder: 0.35, elbow: 2.7, wrist: 0.3, grip: 0.1 };
export const ARM_WORK: ArmPose = { yaw: 0.32, shoulder: 0.95, elbow: -0.75, wrist: 0.5, grip: 0.45 };
export const SMACK_REST: SmackPose = { spin: 0, bow: 0, stern: 0, rudder: 0, armL: ARM_STOWED, armR: ARM_STOWED, basket: 0 };

const ARM = { shoulderX: 12.35, shoulderY: 1.2, shoulderZ: -3.05, upper: 1.55, fore: 1.35 };
const SKID = { x0: 11.9, x1: 14.6, z: -3.05, basketZ: -3.5 };
const DROP = 2.4;

/** Build her. */
export function buildSmack(mats: WaterMats): THREE.Group {
  const root = new THREE.Group();
  root.name = 'smack';
  const k = new OKit();
  const H = HULL;
  const pw = (2 * Math.PI * H.R) / H.cols;

  // ---- the fairing: a lathe whose rings and columns fall on the panel seams, painted per panel
  const xs: number[] = [];
  // Rings every 0.6 m on the panel rows' grid (seams at multiples of HULL.row along x).
  for (let j = 0; -15 + 0.6 * j < H.noseFrom - 0.01; j++) xs.push(Math.round((-15 + 0.6 * j) * 100) / 100);
  for (let i = 0; i <= 18; i++) xs.push(H.noseFrom + (H.nose - H.noseFrom) * Math.sin((i / 18) * (Math.PI / 2)));
  const prof: [number, number][] = xs.map((x) => [x, x >= H.nose - 1e-6 ? 0 : hullR(x)]);
  prof.unshift([H.tailX - 0.3, 0], [H.tailX - 0.3, 0.7]);
  const white = panels(C.white, pw, H.row, 0.55);
  const band = titanium([0.2, 0.205, 0.215], pw, H.row, 0.35);
  const fairPaint = (c: THREE.Vector3, uv: [number, number]): Paint => {
    if (c.x > 12.6) return titanium(C.dark, 1.1, 0.9, 0.25); // the bow cap over the crew sphere
    const row = Math.floor(uv[1] / H.row);
    // The dark titanium band along each side (ocean-smack.png): one continuous strip of plates from the
    // equator down 45 deg, from the lock's skirt to the bow cap; laid square, so its edges run straight.
    const ang = uv[0] / H.R, col0 = Math.floor(ang / (pw / H.R));
    if ((col0 === 4 || col0 === 5 || col0 === 10 || col0 === 11) && c.x > -4.8) return band;
    // Odd rows of the white plating are staggered by half a panel (two of the lathe's columns), as plating is laid.
    const du = row % 2 ? pw / 2 : 0;
    const col = Math.floor((uv[0] + du) / pw);
    const sh = (q: Paint): Paint => ({ ...q, du });
    const h = hash(col + 31, row + 7);
    if (h < 0.06) return sh(panels(C.grey, pw, H.row, 0.6));
    if (h < 0.1) return sh(panels(C.cream, pw, H.row, 0.7));
    return sh(white);
  };
  k.add('hull', latheX(prof, 64, H.R), null, fairPaint);

  // ---- keel, drop weights, skid under the chin
  k.add('hull', box(15, 1.5, 0.7), at(0.5, 0, -3.35), panels(C.mid, 1.5, 0.7, 0.6));
  for (const x of [-1.3, 1.3]) k.add('hull', box(1.8, 1.2, 0.45), at(x, 0, -3.85), plain(C.black, 0.5));
  for (const y of [-0.6, 0.6]) {
    k.add('hull', rod(V(SKID.x0, y, SKID.z), V(SKID.x1, y, SKID.z), 0.06, 6), null, plain(C.steel));
    for (const x of [SKID.x0 + 0.3, SKID.x1 - 0.3]) k.add('hull', rod(V(x, y, SKID.z), V(x, y * 0.8, -hullR(x) * 0.97), 0.05, 5), null, plain(C.steel));
  }

  // ---- paired bottles low along each side, on straps
  const bottle = (y: number, z: number) => {
    const L = 13, r = 0.48, x0 = -6.5;
    const p: [number, number][] = [];
    for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); p.push([x0 - r * Math.cos(a) + r, r * Math.sin(a)]); }
    for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); p.push([x0 + L - r + r * Math.sin(a), r * Math.cos(a)]); }
    p[0][1] = 0; p[p.length - 1][1] = 0;
    k.add('hull', latheX(p, 16, r), at(0, y, z), titanium(C.mid, 1.5, 3.25, 0.5));
    for (const x of [-4.4, -1.3, 1.8, 4.9]) k.add('hull', torus(r + 0.03, 0.05, 4, 20).rotateY(Math.PI / 2), at(x, y, z), plain(C.dark));
  };
  for (const s of [-1, 1]) { bottle(s * 2.75, -2.0); bottle(s * 1.92, -2.86); }

  // ---- tunnel thrusters (x = +-11) and vertical thrusters' openings
  for (const x of [11, -10.6]) {
    for (const s of [-1, 1]) {
      const a = s * 100 * deg, { p, n } = onHull(x, a);
      const r = 0.55;
      k.add('hull', disc(r, 20), aim(p.clone().addScaledVector(n, 0.015), n), plain(C.black, 0.2));
      k.add('hull', torus(r + 0.04, 0.06, 6, 24), aim(p.clone().addScaledVector(n, 0.02), n), plain(C.mid));
      for (const t of [-0.6, -0.2, 0.2, 0.6]) k.add('hull', box(0.05, 2 * r * Math.sqrt(1 - t * t), 0.06), skin(p, n, 0.03).multiply(at(t * r, 0, 0)), plain(C.dark));
    }
  }
  for (const x of [9.2, -9.0]) {
    const top = onHull(x, 0), bot = onHull(x, Math.PI);
    k.add('hull', box(1.1, 0.9, 0.08), skin(top.p, top.n, 0.01), grating(C.dark));
    k.add('hull', box(1.1, 0.9, 0.08), skin(bot.p, bot.n, 0.01), grating(C.dark));
  }
  // Deck grilles (vents over the machinery sphere) and lifting eyes.
  for (const [x, y] of [[3.2, 0.9], [3.2, -0.9], [7.4, 0]] as const) {
    const a = Math.atan2(y, 3.2), { p, n } = onHull(x, a);
    k.add('hull', box(2.2, 0.9, 0.07), skin(p, n), grating(C.dark));
  }
  for (const x of [11.5, 0.6, -12.2]) {
    const { p } = onHull(x, 0);
    k.add('hull', box(0.4, 0.3, 0.15), at(p.x, 0, p.z + 0.03), plain(C.grey));
    k.add('hull', torus(0.17, 0.045, 6, 14).rotateX(Math.PI / 2), at(p.x, 0, p.z + 0.26), plain(C.grey, 0.5));
  }
  // Access plates and junction boxes on the fairing (the concept sheet's small raised panels).
  for (const [x, a, w, h] of [[8.2, 62, 1.1, 0.8], [-2.5, 58, 1.4, 0.9], [-8.4, 70, 0.9, 0.7], [8.2, -62, 1.1, 0.8], [-2.5, -58, 1.4, 0.9], [-8.4, -70, 0.9, 0.7], [5.0, 40, 0.7, 0.5], [-0.8, -42, 0.7, 0.5]] as const) {
    const { p, n } = onHull(x, a * deg);
    k.add('hull', box(w, h, 0.06), skin(p, n), panels(C.grey, w, h, 0.6));
  }
  for (const [x, a] of [[1.5, 75], [1.5, -75], [-5.8, 80]] as const) {
    const { p, n } = onHull(x, a * deg);
    k.add('hull', box(0.5, 0.4, 0.3), skin(p, n, 0.12), plain(C.mid, 0.5));
  }
  // Hatch outlines and draught marks: functional markings only.
  for (const s of [-1, 1]) {
    for (const x of [13.4, -11.6]) {
      for (let q = 0; q < 5; q++) {
        const a = s * (118 - q * 7) * deg, { p, n } = onHull(x, a);
        k.add('hull', box(0.06, 0.28, 0.01), skin(p, n, 0.005), plain(C.black, 0));
      }
    }
  }

  // ---- the docking skirt over the lock, and the fin with its mast
  {
    const z0 = H.R - 0.25;
    const skirt = latheZ([[z0, 2.15], [z0 + 0.25, 2.15], [z0 + 0.3, 1.8], [z0 + 1.05, 1.78], [z0 + 1.1, 1.62], [z0 + 0.85, 1.5], [z0 + 0.85, 0]], 40, 1.8);
    k.add('hull', skirt, at(H.skirtX, 0, 0), panels(C.grey, 1.4, 0.4, 0.5));
    k.add('hull', torus(1.86, 0.08, 6, 40), at(H.skirtX, 0, z0 + 1.0), plain(C.dark));
    for (let q = 0; q < 24; q++) {
      const a = (q / 24) * 2 * Math.PI;
      k.add('hull', cyl(0.045, 0.045, 0, 0.1, 6), at(H.skirtX + 1.94 * Math.cos(a), 1.94 * Math.sin(a), z0 + 0.3), plain(C.steel));
    }
    for (let q = 0; q < 6; q++) {
      const a = (q / 6) * 2 * Math.PI + 0.26;
      k.add('hull', box(0.35, 0.3, 0.7), at(H.skirtX + 1.98 * Math.cos(a), 1.98 * Math.sin(a), z0 + 0.65).multiply(new THREE.Matrix4().makeRotationZ(a)), plain(C.dark));
    }
    k.add('hull', torus(0.55, 0.05, 6, 24), at(H.skirtX, 0, z0 + 0.88), plain(C.steel));
  }
  {
    const shape = new THREE.Shape([
      new THREE.Vector2(-12.0, 1.0), new THREE.Vector2(-7.4, 1.0), new THREE.Vector2(-7.4, 3.2), new THREE.Vector2(-8.8, 4.3),
      new THREE.Vector2(-10.4, 4.8), new THREE.Vector2(-11.4, 4.8), new THREE.Vector2(-12.0, 4.5),
    ]);
    const fin = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: true, bevelThickness: 0.25, bevelSize: 0.22, bevelSegments: 3, curveSegments: 4 });
    fin.translate(0, 0, -0.5);
    fin.rotateX(Math.PI / 2); // shape y -> z; depth -> -y
    k.add('hull', fin, null, panels(C.white, 1.2, 0.9, 0.55));
    // Mast: a sonar dome, a whip, the hall lamp.
    k.add('hull', rod(V(-10.4, 0, 4.8), V(-10.4, 0, 6.5), 0.09, 8, false), null, plain(C.steel));
    k.add('hull', sphere(0.32, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), at(-10.4, 0, 6.5), plain(C.white, 0.3));
    k.add('hull', rod(V(-11.1, 0.2, 4.8), V(-11.1, 0.2, 7.6), 0.025, 4), null, plain(C.dark));
    k.add('hull', rod(V(-9.4, 0, 4.7), V(-9.4, 0, 5.6), 0.06, 6, false), null, plain(C.steel));
    k.add('hull', cyl(0.16, 0.16, -0.25, 0, 10), aim({ x: -9.4, y: 0, z: 5.6 }, { x: 0.3, y: 0, z: 1 }), plain(C.dark));
    k.add('lamp', disc(0.12, 10), aim({ x: -9.39, y: 0, z: 5.61 }, { x: 0.3, y: 0, z: 1 }));
  }

  // ---- the viewports: five bosses over the crew sphere
  for (const [x, a, r] of [[15.86, 180, 0.42], [15.4, 125, 0.33], [15.4, -125, 0.33], [15.52, 25, 0.27], [15.52, -25, 0.27]] as const) {
    const { p, n } = onHull(x, a * deg);
    const m = aim(p, n);
    k.add('hull', cyl(r * 1.6, r * 1.25, -0.12, 0.2, 20), m, titanium(C.mid, 0, 0, 0.3));
    k.add('hull', torus(r * 1.08, 0.04, 5, 20), m.clone().multiply(at(0, 0, 0.21)), plain(C.steel));
    for (let q = 0; q < 8; q++) {
      const b = (q / 8) * Math.PI * 2;
      k.add('hull', cyl(0.025, 0.025, 0.2, 0.24, 5), m.clone().multiply(at(r * 1.18 * Math.cos(b), r * 1.18 * Math.sin(b), 0)), plain(C.steel));
    }
    k.add('viewport', sphere(r, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2.6), m.clone().multiply(at(0, 0, 0.2 - r * Math.cos(Math.PI / 2.6))));
  }

  // ---- her six floods, each in a housing with its lens exactly at the lamp's place
  for (const l of SMACK_LAMPS) {
    const n = l.p.z > 2 ? 'top' : l.p.z < -1 ? 'chin' : 'bow';
    const m = aim(l.p, l.d);
    if (n === 'top') {
      // Raised: a pot on a short pedestal from the deck.
      k.add('hull', cyl(0.32, 0.36, -0.6, 0.02, 16), m, plain(C.grey, 0.5));
      const a = Math.atan2(l.p.y, l.p.z), base = onHull(l.p.x, a);
      k.add('hull', rod(V(l.p.x - 0.1, l.p.y * 0.95, l.p.z - 0.25), base.p, 0.16, 8, false), null, plain(C.mid));
    } else {
      // Recessed in the bow or chin: a bezel ring proud of the skin, the pot sunk behind it.
      k.add('hull', cyl(0.36, 0.36, -0.7, 0.03, 16), m, plain(C.dark, 0.3));
      k.add('hull', torus(0.33, 0.06, 6, 20), m.clone().multiply(at(0, 0, 0.03)), plain(C.steel));
    }
    k.add('lamp', disc(0.27, 16), m.clone().multiply(at(0, 0, 0.035)));
  }

  root.add(k.build(mats, 'smack'));

  // ---- bow planes (moving)
  for (const s of [1, -1]) {
    const pl = new OKit();
    const span = H.bowPlaneSpan - (H.R - 0.2);
    const sh = new THREE.Shape([new THREE.Vector2(0.45, 0), new THREE.Vector2(0.45, span * 0.95), new THREE.Vector2(0.2, span), new THREE.Vector2(-0.85, span), new THREE.Vector2(-0.85, 0)]);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 1 });
    g.translate(0, 0, -0.06);
    // Shape (x, span, thickness) -> her (x, +-y, z): the starboard one mirrored (the kit winds it back).
    pl.add('hull', g, new THREE.Matrix4().makeScale(1, s, 1), panels(C.white, 0.65, 0.75, 0.5));
    const grp = new THREE.Group();
    grp.name = s > 0 ? 'bowplane-l' : 'bowplane-r';
    grp.position.set(H.bowPlaneX, s * (H.R - 0.2), 0.2);
    grp.add(pl.build(mats, grp.name));
    root.add(grp);
  }

  // ---- the tail: fixed fins, their moving trailing parts, the duct, stator vanes, the propeller
  const tail = new OKit();
  const finRoot = (x: number) => hullR(x) - 0.25;
  const fins: [string, number][] = [['top', 0], ['port', 90], ['bottom', 180], ['stbd', 270]];
  for (const [name, aDeg] of fins) {
    const a = aDeg * deg;
    const es = V(0, Math.sin(a), Math.cos(a)), et = V(0, Math.cos(a), -Math.sin(a));
    const basis = new THREE.Matrix4().makeBasis(V(1, 0, 0), es, et.clone().negate());
    const span = name === 'top' ? H.finSpan + 0.6 : H.finSpan;
    const sh = new THREE.Shape([
      new THREE.Vector2(-10.9, finRoot(-10.9)), new THREE.Vector2(-13.55, span), new THREE.Vector2(H.hinge, span), new THREE.Vector2(H.hinge, finRoot(H.hinge)),
    ]);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 1 });
    g.translate(0, 0, -0.08);
    tail.add('hull', g, basis, panels(C.white, 0.9, 0.8, 0.6));
    // The moving part: hinged at x = hinge, its own group.
    const fk = new OKit();
    const fsh = new THREE.Shape([new THREE.Vector2(0, finRoot(H.hinge) + 0.1), new THREE.Vector2(0, span), new THREE.Vector2(-0.75, span - 0.05), new THREE.Vector2(-0.75, finRoot(H.hinge - 0.75) + 0.15)]);
    const fg = new THREE.ExtrudeGeometry(fsh, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1 });
    fg.translate(0, 0, -0.07);
    fk.add('hull', fg, null, panels(C.grey, 0.75, 0.9, 0.6));
    const hinge = new THREE.Group();
    hinge.name = `hinge-${name}`;
    hinge.position.set(H.hinge, 0, 0);
    hinge.quaternion.setFromRotationMatrix(basis);
    const flap = new THREE.Group();
    flap.name = `flap-${name}`;
    flap.add(fk.build(mats, flap.name));
    hinge.add(flap);
    root.add(hinge);
  }
  // Duct: a closed ring section (outside running aft to fore faces out).
  {
    const d = H.duct, prof: [number, number][] = [];
    const lip = 0.2;
    for (let i = 0; i <= 8; i++) { const t = i / 8; prof.push([d.x1 + (d.x0 - lip - d.x1) * t, d.ro - 0.12 + 0.12 * Math.sin(t * Math.PI * 0.6)]); }
    for (let i = 1; i <= 6; i++) { const a = (i / 6) * Math.PI; prof.push([d.x0 - lip + lip * Math.sin(a), (d.ro + d.ri) / 2 + ((d.ro - d.ri) / 2) * Math.cos(a)]); }
    prof.push([d.x1, d.ri]);
    prof.push([d.x1, d.ro - 0.12]);
    tail.add('hull', latheX(prof, 48, d.ro), null, panels(C.white, (2 * Math.PI * d.ro) / 12, 2, 0.6));
    // Stator vanes behind the propeller, and the struts joining the duct to her tail.
    for (let q = 0; q < 6; q++) {
      const a = (q / 6) * Math.PI * 2 + 0.3;
      tail.add('hull', box(0.5, 0.06, d.ri - 0.45), new THREE.Matrix4().makeRotationX(-a).multiply(at(-16.55, 0, (d.ri + 0.45) / 2 + 0.02)), plain(C.grey));
    }
    for (const a of [45, 135, 225, 315]) {
      const r = a * deg;
      tail.add('hull', rod(V(-14.2, 0.9 * Math.sin(r), 0.9 * Math.cos(r)), V(-15.2, d.ro * Math.sin(r), d.ro * Math.cos(r)), 0.07, 6), null, plain(C.grey));
    }
    // The tail cone behind the vanes.
    tail.add('hull', latheX([[-16.4, 0.6], [-16.9, 0.5], [-17.3, 0.25], [-17.45, 0]], 20, 0.6), null, plain(C.mid, 0.4));
  }
  root.add(tail.build(mats, 'smack-tail'));
  // Propeller: hub and seven blades (spins about x).
  {
    const pk = new OKit();
    pk.add('hull', latheX([[-15.0, 0], [-15.05, 0.5], [-15.3, 0.62], [-16.3, 0.62], [-16.35, 0]], 20, 0.62), null, plain(C.mid, 0.3));
    for (let q = 0; q < 7; q++) {
      const a = (q / 7) * Math.PI * 2;
      const blade = new THREE.BufferGeometry();
      const pos: number[] = [], N = 6;
      for (let i = 0; i <= N; i++) {
        const r = 0.6 + ((H.duct.ri - 0.08 - 0.6) * i) / N, chord = 0.55 - 0.15 * (i / N), pitch = (55 - 25 * (i / N)) * deg;
        const cx = -15.95;
        const dx = (Math.cos(pitch) * chord) / 2, dt = (Math.sin(pitch) * chord) / 2;
        pos.push(cx + dx, r, dt, cx - dx, r, -dt);
      }
      const idx: number[] = [];
      for (let i = 0; i < N; i++) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); } // one-sided: the water's materials draw both sides
      blade.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      blade.setIndex(idx);
      blade.computeVertexNormals();
      blade.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2));
      pk.add('hull', blade, new THREE.Matrix4().makeRotationX(a), plain(C.steel, 0.3));
    }
    const prop = new THREE.Group();
    prop.name = 'prop';
    prop.add(pk.build(mats, 'prop'));
    root.add(prop);
  }

  // ---- manipulators: turret, upper arm, forearm, wrist and two fingers each
  for (const s of [1, -1]) {
    const base = new OKit();
    base.add('hull', cyl(0.42, 0.42, 0.0, 0.55, 16), at(ARM.shoulderX, s * ARM.shoulderY, ARM.shoulderZ), plain(C.dark, 0.4));
    root.add(base.build(mats, `arm-base-${s > 0 ? 'l' : 'r'}`));
    const arm = new THREE.Group();
    arm.name = s > 0 ? 'arm-l' : 'arm-r';
    arm.position.set(ARM.shoulderX, s * ARM.shoulderY, ARM.shoulderZ);
    arm.userData.side = s;
    const shoulder = new THREE.Group();
    shoulder.name = 'shoulder';
    const up = new OKit();
    up.add('hull', cyl(0.3, 0.3, -0.25, 0.25, 14).rotateX(Math.PI / 2), null, plain(C.dark, 0.4));
    up.add('hull', box(ARM.upper, 0.32, 0.36), at(ARM.upper / 2, 0, 0), panels(C.grey, 0.8, 0.4, 0.5));
    up.add('hull', rod(V(0.25, 0.2, 0.15), V(ARM.upper - 0.2, 0.2, 0.1), 0.045, 6), null, plain(C.yellow, 0.4)); // hydraulic ram
    up.add('hull', rod(V(0.2, -0.2, -0.05), V(ARM.upper - 0.1, -0.2, -0.05), 0.025, 4), null, plain(C.black, 0.2)); // hose
    shoulder.add(up.build(mats, 'upper'));
    const elbow = new THREE.Group();
    elbow.name = 'elbow';
    elbow.position.set(ARM.upper, 0, 0);
    const fo = new OKit();
    fo.add('hull', cyl(0.24, 0.24, -0.22, 0.22, 14).rotateX(Math.PI / 2), null, plain(C.dark, 0.4));
    fo.add('hull', box(ARM.fore, 0.26, 0.28), at(ARM.fore / 2, 0, 0), panels(C.grey, 0.7, 0.4, 0.5));
    fo.add('hull', rod(V(0.2, 0.16, 0.12), V(ARM.fore - 0.25, 0.16, 0.08), 0.035, 6), null, plain(C.yellow, 0.4));
    elbow.add(fo.build(mats, 'fore'));
    const wrist = new THREE.Group();
    wrist.name = 'wrist';
    wrist.position.set(ARM.fore, 0, 0);
    const hd = new OKit();
    hd.add('hull', cyl(0.18, 0.18, -0.16, 0.16, 12).rotateX(Math.PI / 2), null, plain(C.dark, 0.4));
    hd.add('hull', cyl(0.16, 0.2, 0.1, 0.4, 12).rotateY(Math.PI / 2), null, plain(C.steel, 0.4));
    wrist.add(hd.build(mats, 'hand'));
    for (const f of [1, -1]) {
      const fg = new THREE.Group();
      fg.name = f > 0 ? 'finger-a' : 'finger-b';
      fg.position.set(0.42, 0, f * 0.09);
      const fk = new OKit();
      fk.add('hull', box(0.3, 0.08, 0.06), at(0.15, 0, 0), plain(C.steel, 0.4));
      fk.add('hull', box(0.22, 0.07, 0.05), new THREE.Matrix4().makeRotationY(f * 0.7).setPosition(0.36, 0, -f * 0.07), plain(C.steel, 0.4));
      fg.add(fk.build(mats, fg.name));
      wrist.add(fg);
    }
    elbow.add(wrist);
    shoulder.add(elbow);
    arm.add(shoulder);
    root.add(arm);
  }

  // ---- the sample basket (a cage of rods with sample canisters), and its cables
  {
    const bk = new OKit();
    const bx = 1.5, by = 1.0, bz = 0.75;
    const c = (sx: number, sy: number, sz: number) => V((sx * bx) / 2, (sy * by) / 2, (sz * bz) / 2);
    const edges: [THREE.Vector3, THREE.Vector3][] = [];
    for (const sz of [-1, 1]) {
      edges.push([c(-1, -1, sz), c(1, -1, sz)], [c(1, -1, sz), c(1, 1, sz)], [c(1, 1, sz), c(-1, 1, sz)], [c(-1, 1, sz), c(-1, -1, sz)]);
    }
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) edges.push([c(sx, sy, -1), c(sx, sy, 1)]);
    for (const [a, b] of edges) bk.add('hull', rod(a, b, 0.035, 5), null, plain(C.steel, 0.5));
    for (let q = 1; q < 6; q++) {
      const x = -bx / 2 + (q * bx) / 6;
      for (const sy of [-1, 1]) bk.add('hull', rod(V(x, (sy * by) / 2, -bz / 2), V(x, (sy * by) / 2, bz / 2), 0.012, 4), null, plain(C.steel, 0.5));
    }
    for (let q = 1; q < 4; q++) {
      const y = -by / 2 + (q * by) / 4;
      for (const sx of [-1, 1]) bk.add('hull', rod(V((sx * bx) / 2, y, -bz / 2), V((sx * bx) / 2, y, bz / 2), 0.012, 4), null, plain(C.steel, 0.5));
    }
    bk.add('hull', box(bx, by, 0.03), at(0, 0, -bz / 2), grating(C.steel));
    for (const [x, y, r, h, col] of [[-0.45, -0.2, 0.13, 0.5, C.grey], [-0.15, 0.25, 0.11, 0.45, C.yellow], [0.2, -0.15, 0.14, 0.55, C.grey], [0.5, 0.2, 0.1, 0.4, C.white]] as const) {
      bk.add('hull', cyl(r, r, -bz / 2, -bz / 2 + h, 12), at(x, y, 0), plain(col as [number, number, number], 0.4));
    }
    const basket = new THREE.Group();
    basket.name = 'basket';
    basket.position.set((SKID.x0 + SKID.x1) / 2, 0, SKID.basketZ);
    basket.add(bk.build(mats, 'basket'));
    root.add(basket);
    const ck = new OKit();
    for (const [x, y] of [[-0.6, -0.4], [0.6, -0.4], [-0.6, 0.4], [0.6, 0.4]]) ck.add('hull', rod(V(x, y, 0), V(x, y, -1), 0.012, 4), null, plain(C.dark));
    const cables = new THREE.Group();
    cables.name = 'cables';
    cables.position.set((SKID.x0 + SKID.x1) / 2, 0, SKID.z);
    cables.add(ck.build(mats, 'cables'));
    cables.visible = false;
    root.add(cables);
  }

  poseSmack(root, SMACK_REST);
  return root;
}

/** Move her moving parts. */
export function poseSmack(model: THREE.Object3D, p: Partial<SmackPose>): void {
  const q = { ...SMACK_REST, ...(model.userData.pose as SmackPose | undefined), ...p };
  model.userData.pose = q;
  const get = (n: string) => model.getObjectByName(n);
  const prop = get('prop');
  if (prop) prop.rotation.x = q.spin;
  for (const [n, s] of [['bowplane-l', 1], ['bowplane-r', 1]] as const) { const g = get(n); if (g) g.rotation.y = s * q.bow; }
  // Hinge frames: x along her, y along the span, z across; a flap turns about its span.
  const flap = (n: string, a: number) => { const g = get(n); if (g) g.rotation.y = a; };
  flap('flap-port', q.stern); flap('flap-stbd', -q.stern);
  flap('flap-top', q.rudder); flap('flap-bottom', -q.rudder);
  for (const [n, a] of [['arm-l', q.armL], ['arm-r', q.armR]] as const) {
    const arm = get(n);
    if (!arm) continue;
    const s = arm.userData.side as number;
    arm.rotation.z = s * a.yaw;
    const sh = arm.getObjectByName('shoulder'), el = arm.getObjectByName('elbow'), wr = arm.getObjectByName('wrist');
    if (sh) sh.rotation.y = a.shoulder;
    if (el) el.rotation.y = a.elbow;
    if (wr) wr.rotation.y = a.wrist;
    const fa = arm.getObjectByName('finger-a'), fb = arm.getObjectByName('finger-b');
    if (fa) fa.rotation.y = -a.grip;
    if (fb) fb.rotation.y = a.grip;
  }
  const basket = get('basket'), cables = get('cables');
  const drop = Math.max(0, Math.min(1, q.basket)) * DROP;
  if (basket) basket.position.z = SKID.basketZ - drop;
  if (cables) { cables.visible = drop > 0.05; cables.scale.z = Math.max(0.01, drop + (SKID.z - SKID.basketZ) - 0.37); }
}

/** Materials the smack's parts use (for checks). */
export const SMACK_KEYS: MatKey[] = ['hull', 'lamp', 'viewport'];
