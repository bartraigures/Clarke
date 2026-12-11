// Packet (fast mail, passengers and light cargo), modelled by hand from
// art/concepts/courier2-ortho.png.
// Local frame: +X forward (nose), +Y port, +Z up.
//
// The shape is laid out in design units and then scaled by SCALE to metres:
// 45 units long, so 112 m. Crews live aboard for months, so it is five decks
// deep, and the painted detail (portholes, bridge windows, seams) is sized in
// metres so that it reads at that scale.
//
// The hull is a loft through eight-sided cross-sections, flat shaded. Its
// livery is painted at runtime into a canvas atlas: one row per side (so the
// numeral reads the right way round on both), one row for the roof.
import * as THREE from 'three/webgpu';

// ---------- livery atlas ----------
const X_MIN = -16.5, X_MAX = 22.5, LEN = X_MAX - X_MIN;
const Z_MIN = -3.6, Z_MAX = 3.6;
const Y_HALF = 5;
const W = 4096, ROW = 1024, H = ROW * 3 + 64;

/** Metres per design unit. */
export const SCALE = 2.5;

const CREAM = '#e4dccb';
const CHARCOAL = '#35363a';
const GLASS = '#10161d';

type Pt = [number, number];

export interface PacketOptions {
  /** Hull numeral painted on both flanks. */
  numeral?: string;
  /** Livery accent colour (CSS). */
  accent?: string;
  /** Seed for weathering and which portholes are lit. */
  seed?: number;
}

function paintLivery(numeral: string, ORANGE: string, seed0: number): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  // What shines by its own light: lit portholes and the bridge.
  const c2 = document.createElement('canvas');
  c2.width = W;
  c2.height = H;
  const e = c2.getContext('2d')!;
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  let seed = seed0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  const weather = (top: number) => {
    for (let k = 0; k < 9000; k++) {
      g.fillStyle = `rgba(${50 + rnd() * 40}, ${40 + rnd() * 30}, 30, ${0.04 + rnd() * 0.1})`;
      const s = 1 + rnd() * 5;
      g.fillRect(rnd() * W, top + rnd() * ROW, s * (1 + rnd() * 3), s);
    }
    for (let k = 0; k < 400; k++) {
      g.fillStyle = `rgba(${90 + rnd() * 50}, ${50 + rnd() * 20}, 30, ${0.25 + rnd() * 0.3})`;
      g.beginPath();
      g.ellipse(rnd() * W, top + rnd() * ROW, 1 + rnd() * 5, 1 + rnd() * 2.5, rnd() * 3, 0, Math.PI * 2);
      g.fill();
    }
  };

  // --- the two sides
  for (const noseLeft of [true, false]) {
    const top = noseLeft ? 0 : ROW;
    const X = (x: number) => ((noseLeft ? X_MAX - x : x - X_MIN) / LEN) * W;
    const Z = (z: number) => top + (1 - (z - Z_MIN) / (Z_MAX - Z_MIN)) * ROW;
    const poly = (pts: Pt[], fill: string) => {
      g.beginPath();
      pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))));
      g.closePath();
      g.fillStyle = fill;
      g.fill();
    };
    const rect = (x0: number, x1: number, z0: number, z1: number, fill: string) =>
      poly([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], fill);
    const vent = (x0: number, x1: number, z0: number, z1: number) => {
      rect(x0, x1, z0, z1, CHARCOAL);
      for (let z = z0 + 0.12; z < z1; z += 0.2) rect(x0 - 0.1, x1 + 0.1, z, z + 0.06, '#6d6e70');
    };
    const ticks = (x: number, z: number) => {
      for (let i = 0; i < 3; i++) {
        const o = x - i * 0.5;
        poly([[o, z], [o - 0.28, z], [o - 0.55, z + 0.5], [o - 0.27, z + 0.5]], ORANGE);
      }
    };

    g.save();
    g.beginPath();
    g.rect(0, top, W, ROW);
    g.clip();

    rect(X_MIN, X_MAX, Z_MIN, Z_MAX, CREAM);
    // Diagonal livery block with two pinstripes ahead of it.
    poly([[6.5, -2.3], [-2, -2.3], [-6.5, 3.6], [2, 3.6]], ORANGE);
    poly([[7.45, -2.3], [7.05, -2.3], [2.55, 3.6], [2.95, 3.6]], ORANGE);
    poly([[8.2, -2.3], [7.9, -2.3], [3.4, 3.6], [3.7, 3.6]], ORANGE);
    // Panel seams.
    g.strokeStyle = 'rgba(30, 25, 20, 0.28)';
    g.lineWidth = 2;
    for (let x = X_MIN + 0.5; x < X_MAX; x += 1.04) {
      g.beginPath();
      g.moveTo(X(x), Z(Z_MAX));
      g.lineTo(X(x), Z(Z_MIN));
      g.stroke();
    }
    for (const z of [2.2, 1.0, 0.35, -0.75, -1.85]) {
      g.beginPath();
      g.moveTo(X(X_MIN), Z(z));
      g.lineTo(X(X_MAX), Z(z));
      g.stroke();
    }
    // Recess behind the flank cargo pods, vents, hazard ticks.
    rect(-1.6, -14.6, -2.3, 0.7, CHARCOAL);
    vent(9.4, 7.3, -0.2, 0.9);
    vent(-8.2, -11.6, 1.9, 2.6);
    vent(12.6, 10.6, -2.0, -1.5);
    ticks(15.5, -1.6);
    ticks(-12.2, 1.2);
    // Bridge windows: a slim band along the shoulder facet, about 1.1 m tall.
    poly([[16.5, -0.17], [16.5, 0.27], [11, 2.18], [9.5, 2.37], [9.5, 1.93], [11, 1.74]], GLASS);
    // The bridge glows faintly from within.
    e.fillStyle = '#3d4a52';
    e.beginPath();
    ([[16.5, -0.17], [16.5, 0.27], [11, 2.18], [9.5, 2.37], [9.5, 1.93], [11, 1.74]] as Pt[])
      .forEach(([x, z], i) => (i ? e.lineTo(X(x), Z(z)) : e.moveTo(X(x), Z(z))));
    e.fill();
    for (let x = 16; x > 9.6; x -= 0.5) rect(x, x - 0.05, -0.3, 2.5, CREAM);
    // Portholes on three decks, roughly one in four lit.
    const porthole = (x: number, z: number) => {
      const lit = rnd() < 0.27;
      for (const ctx of lit ? [g, e] : [g]) {
        ctx.fillStyle = lit ? '#ffd98a' : GLASS;
        ctx.beginPath();
        ctx.roundRect(X(x) - 5, Z(z) - 5, 10, 10, 3);
        ctx.fill();
      }
    };
    for (const z of [0.68, -0.42, -1.52]) {
      for (let x = 12.5; x > -1.2; x -= 0.62) if (z > -1.4 || x < 10) porthole(x, z);
    }
    for (let x = -2.2; x > -14.2; x -= 0.62) porthole(x, 1.0);
    // Numeral. The atlas is not square in metres, so undo the stretch.
    g.save();
    g.translate(X(-0.7), Z(1.9));
    g.scale((W / LEN) / (ROW / (Z_MAX - Z_MIN)), 1);
    g.fillStyle = '#f4efe3';
    g.font = `italic 900 ${Math.round((2.9 / (Z_MAX - Z_MIN)) * ROW)}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(numeral, 0, 0);
    g.restore();

    weather(top);
    // Charcoal underbody, with grime creeping up from it.
    rect(X_MIN, X_MAX, Z_MIN, -2.3, CHARCOAL);
    const grime = g.createLinearGradient(0, Z(-2.3), 0, Z(-1.2));
    grime.addColorStop(0, 'rgba(40, 35, 30, 0.45)');
    grime.addColorStop(1, 'rgba(40, 35, 30, 0)');
    g.fillStyle = grime;
    g.fillRect(0, Z(-1.2), W, Z(-2.3) - Z(-1.2));
    g.restore();
  }

  // --- the roof, seen from above with the nose to the right
  {
    const top = ROW * 2;
    const X = (x: number) => ((x - X_MIN) / LEN) * W;
    const Y = (y: number) => top + (1 - (y + Y_HALF) / (2 * Y_HALF)) * ROW;
    const rect = (x0: number, x1: number, y0: number, y1: number, fill: string) => {
      g.fillStyle = fill;
      g.fillRect(Math.min(X(x0), X(x1)), Math.min(Y(y0), Y(y1)), Math.abs(X(x1) - X(x0)), Math.abs(Y(y1) - Y(y0)));
    };
    rect(X_MIN, X_MAX, -Y_HALF, Y_HALF, CREAM);
    rect(2, -6.5, -Y_HALF, Y_HALF, ORANGE);
    weather(top);
    rect(5, X_MIN, -1.1, 1.1, CHARCOAL);
  }

  // --- flat swatches for faces that take a single colour
  g.fillStyle = CHARCOAL;
  g.fillRect(0, ROW * 3, W / 2, 64);
  g.fillStyle = CREAM;
  g.fillRect(W / 2, ROW * 3, W / 2, 64);

  const tex = new THREE.CanvasTexture(c), glow = new THREE.CanvasTexture(c2);
  for (const t of [tex, glow]) {
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
  }
  return { map: tex, glow };
}

const SWATCH_CHARCOAL: Pt = [0.25, 1 - (ROW * 3 + 32) / H];
const SWATCH_CREAM: Pt = [0.75, 1 - (ROW * 3 + 32) / H];

/** Atlas coordinates for a point on a hull face with outward normal n. */
function liveryUV(n: THREE.Vector3, p: THREE.Vector3): Pt {
  if (n.x > 0.9) return SWATCH_CREAM;
  if (n.x < -0.9 || n.z < -0.6) return SWATCH_CHARCOAL;
  if (n.z > 0.95) {
    return [(p.x - X_MIN) / LEN, 1 - (ROW * 2 + (1 - (p.y + Y_HALF) / (2 * Y_HALF)) * ROW) / H];
  }
  const row = n.y >= 0 ? 0 : ROW;
  const u = (n.y >= 0 ? X_MAX - p.x : p.x - X_MIN) / LEN;
  return [u, 1 - (row + (1 - (p.z - Z_MIN) / (Z_MAX - Z_MIN)) * ROW) / H];
}

// ---------- hull ----------
/** One cross-section: half-widths at roof, waist and keel, and the heights between. */
interface Station { x: number; wt: number; wm: number; wb: number; zt: number; zs: number; zl: number; zb: number }

const FULL = { wt: 2.4, wm: 4.6, wb: 3.2, zt: 3.4, zs: 1.4, zl: -2.4, zb: -3.4 };
const STATIONS: Station[] = [
  { x: 22.5, wt: 0.9, wm: 1.3, wb: 0.9, zt: -1.2, zs: -1.5, zl: -2.0, zb: -2.3 }, // blunt nose tip, set low
  { x: 17, wt: 1.6, wm: 3.0, wb: 2.2, zt: 0.2, zs: -0.6, zl: -2.2, zb: -3.0 },
  { x: 11, wt: 2.2, wm: 4.4, wb: 3.0, zt: 2.6, zs: 1.0, zl: -2.4, zb: -3.4 },
  { x: 6, ...FULL },
  { x: -14, ...FULL },
  { x: -16, wt: 2.0, wm: 3.6, wb: 2.6, zt: 2.8, zs: 1.2, zl: -2.0, zb: -2.8 },
];

function buildHull({ map, glow }: { map: THREE.Texture; glow: THREE.Texture }): THREE.Mesh {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  const rings = STATIONS.map((s) =>
    ([[s.wt, s.zt], [s.wm, s.zs], [s.wm, s.zl], [s.wb, s.zb], [-s.wb, s.zb], [-s.wm, s.zl], [-s.wm, s.zs], [-s.wt, s.zt]] as Pt[])
      .map(([y, z]) => new THREE.Vector3(s.x, y, z)),
  );
  const mid = STATIONS.map((s) => (s.zt + s.zb) / 2);
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3(), out = new THREE.Vector3();

  /** Emit a flat polygon (fan from its first vertex), wound to face `out`. */
  const face = (pts: THREE.Vector3[]) => {
    n.crossVectors(e1.subVectors(pts[1], pts[0]), e2.subVectors(pts[2], pts[0])).normalize();
    const flip = n.dot(out) < 0;
    if (flip) n.negate();
    for (let k = 1; k < pts.length - 1; k++) {
      for (const p of flip ? [pts[0], pts[k + 1], pts[k]] : [pts[0], pts[k], pts[k + 1]]) {
        pos.push(p.x, p.y, p.z);
        nor.push(n.x, n.y, n.z);
        uv.push(...liveryUV(n, p));
      }
    }
  };

  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < 8; k++) {
      const a = rings[i][k], b = rings[i][(k + 1) % 8], c = rings[i + 1][(k + 1) % 8], d = rings[i + 1][k];
      out.set(0, (a.y + b.y + c.y + d.y) / 4, (a.z + b.z + c.z + d.z) / 4 - (mid[i] + mid[i + 1]) / 2);
      face([a, b, c, d]);
    }
  }
  out.set(1, 0, 0);
  face(rings[0]);
  out.set(-1, 0, 0);
  face(rings[rings.length - 1]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    map, emissiveMap: glow, emissive: 0xffffff, emissiveIntensity: 1.6, roughness: 0.82, metalness: 0.08,
  }));
}

// ---------- fittings ----------
const PANEL = new THREE.MeshStandardMaterial({ color: 0xe4dccb, roughness: 0.82, metalness: 0.08, flatShading: true });
const MECH = new THREE.MeshStandardMaterial({ color: 0x3a3b3f, roughness: 0.6, metalness: 0.55, flatShading: true });
const BELL = new THREE.MeshStandardMaterial({ color: 0x2c2826, roughness: 0.45, metalness: 0.85, side: THREE.DoubleSide });
const RADIATOR = new THREE.MeshStandardMaterial({
  color: 0x1d1f22, roughness: 0.9, metalness: 0.2, emissive: 0x6a1806, emissiveIntensity: 0.25,
});

const ALONG_X = -Math.PI / 2; // rotation.z that lays a Y-axis cylinder along +X

function box(g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

/** Cylinder or frustum along X from x0 (radius r0) forward to x1 (radius r1). */
function tube(g: THREE.Object3D, mat: THREE.Material, x0: number, x1: number, r0: number, r1: number, sides: number) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, x1 - x0, sides), mat);
  m.rotation.z = ALONG_X;
  m.position.x = (x0 + x1) / 2;
  g.add(m);
  return m;
}

/**
 * Where the manoeuvring-thruster quads sit, in design units: [x, y, z, outY, outZ],
 * (outY, outZ) being the outboard direction. Four at the bow, four at the stern.
 */
export const RCS_QUADS: readonly (readonly [number, number, number, number, number])[] = [13.5, -15].flatMap((x) => {
  const bow = x > 0;
  return [
    [x, 0, bow ? 1.85 : 3.3, 0, 1],
    [x, 0, -3.3, 0, -1],
    [x, bow ? 3.9 : 4.3, -0.6, 1, 0],
    [x, bow ? -3.9 : -4.3, -0.6, -1, 0],
  ] as const;
});

/**
 * Nozzle layout inside a quad (local axes; +Z outboard): exit direction and mouth
 * position. Shared with the gas puffs in rcs.ts.
 */
export const RCS_NOZZLES: readonly (readonly [number, number, number])[] = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1],
];
/** Rotation about x that turns a quad's local +Z to point outboard. */
export const rcsQuadRoll = (outY: number, outZ: number) => Math.atan2(outZ, outY) - Math.PI / 2;

/** A reaction-control quad: a housing with four nozzles, firing fore, aft and both ways across. */
function rcsQuad(g: THREE.Object3D, x: number, y: number, z: number, outY: number, outZ: number) {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  q.rotation.x = rcsQuadRoll(outY, outZ); // local +Z points outboard
  box(q, MECH, 0.9, 0.9, 0.5, 0, 0, 0.2);
  const nozzle = (dx: number, dy: number, dz: number) => {
    const n = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.09, 0.4, 10, 1, true), BELL);
    n.position.set(dx * 0.6, dy * 0.6, 0.3 + dz * 0.4);
    n.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz));
    q.add(n);
  };
  for (const [dx, dy, dz] of RCS_NOZZLES) nozzle(dx, dy, dz);
  g.add(q);
}

export function buildPacket(opts: PacketOptions = {}): THREE.Group {
  const accent = opts.accent ?? '#d4502a';
  const TICK = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.8, metalness: 0.05 });
  const g = new THREE.Group();
  g.scale.setScalar(SCALE);
  g.add(buildHull(paintLivery(opts.numeral ?? '7', accent, opts.seed ?? 7)));

  // Manoeuvring thrusters: four quads around the bow, four around the stern.
  for (const [x, y, z, outY, outZ] of RCS_QUADS) rcsQuad(g, x, y, z, outY, outZ);

  // Three cargo pods a side, standing proud of their recess.
  for (const side of [1, -1]) {
    for (const x of [-3.9, -8.1, -12.3]) {
      box(g, PANEL, 3.8, 1.5, 2.5, x, side * 4.95, -0.85);
      box(g, PANEL, 3.4, 0.3, 2.1, x, side * 5.75, -0.85); // chamfered outer face
      box(g, TICK, 0.5, 0.06, 0.35, x - 1.0, side * 5.91, -1.5);
      box(g, MECH, 0.25, 1.3, 2.9, x + 2.1, side * 4.9, -0.85); // clamp frame between pods
    }
    box(g, MECH, 0.25, 1.3, 2.9, -14.4, side * 4.9, -0.85);
  }

  // Dorsal machinery spine and belly tray.
  box(g, MECH, 17, 1.9, 0.7, -6.5, 0, 3.7);
  for (const [x, len, y] of [[-1, 4, 0.5], [-6, 5, -0.5], [-11.5, 4, 0.45]] as const) {
    tube(g, MECH, x - len / 2, x + len / 2, 0.42, 0.42, 10).position.set(x, y, 4.3);
  }
  box(g, MECH, 2.2, 1.4, 0.5, 2.6, 0, 3.75);
  box(g, MECH, 1.6, 2.4, 0.6, -13.6, 0, 4.1);
  box(g, MECH, 27, 5.2, 0.7, -2.5, 0, -3.6);
  for (const x of [7, -1, -9]) box(g, MECH, 2.4, 3.2, 0.5, x, 0, -4.1);
  // Antennae.
  box(g, MECH, 0.07, 0.07, 1.6, 7.2, 0.5, 4.2);
  box(g, MECH, 0.07, 0.07, 1.0, 7.6, -0.4, 3.9);

  // Two radiators folding out in a V over the stern.
  for (const side of [1, -1]) {
    const hinge = new THREE.Group();
    hinge.position.set(-11.5, side * 1.3, 4.2);
    hinge.rotation.x = -side * 0.95; // lean outboard
    box(hinge, MECH, 0.3, 0.3, 1.4, 0, 0, 0.6);
    box(hinge, RADIATOR, 5.6, 0.14, 4.4, 0, 0, 3.4);
    box(hinge, MECH, 5.8, 0.2, 0.16, 0, 0, 1.15);
    g.add(hinge);
  }

  // Shield plate and drive.
  tube(g, MECH, -18.4, -15.9, 2.1, 2.4, 12);
  tube(g, PANEL, -17.9, -16.9, 4.7, 4.4, 12);
  tube(g, MECH, -18.05, -17.9, 4.2, 4.7, 12);
  const profile: THREE.Vector2[] = [];
  for (let k = 0; k <= 16; k++) {
    const s = k / 16;
    profile.push(new THREE.Vector2(1.5 + 1.9 * Math.pow(s, 0.6), s * 4.4));
  }
  const bell = new THREE.Mesh(new THREE.LatheGeometry(profile, 48), BELL);
  bell.rotation.z = -ALONG_X; // opens aft
  bell.position.x = -18.1;
  g.add(bell);

  // Drive plume, shown only while the main engine is firing.
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(3.1, 46, 32, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x9fd4ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide,
    }),
  );
  plume.name = 'plume';
  plume.rotation.z = -ALONG_X; // apex aft
  plume.position.x = -22.5 - 23;
  plume.visible = false;
  g.add(plume);

  return g;
}
