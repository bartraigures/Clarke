// The shape of a lump of ring ice (or any small body of loose water ice):
// an aggregate, not a cratered rock. Ring particles are Cuzzi et al.'s
// "dynamic ephemeral bodies": loose clumps of icy regolith that stick
// together and come apart, never old or hard enough to keep an impact
// crater. Three to five rounded sub-lumps welded by a soft union (so the
// seams are gentle creases, not sharp pits), a crust of small clods over it,
// and a slight squash.
//
// One shape for both drawings: render/ringfield.ts builds the field's ice
// meshes from it (iceGeometry), and sim/rockshape.ts gives a body of rock
// type 'I' (a ring piece taken out of the field, BodyDef.lump its shape) the
// same surface, so a piece looks the same before and after it is taken, and
// the landing physics (rockground.ts) stands on what is drawn.
import { rng } from './paintcore';

/** Shapes the ring field draws (render/ringfield.ts SHAPES; sim/ringfield.ts RingPiece.shape is one of them). */
export const ICE_SHAPES = 6;

export interface IceLump {
  /**
   * Along the unit direction v of the unstretched lump: how far out its
   * surface is (before the stretch), and how deep a crease is there (0 to 1:
   * two sub-lumps about as far out).
   */
  radial(vx: number, vy: number, vz: number, out: { r: number; crease: number }): void;
  /** The squash, per axis (the drawn point is v r stretch). */
  stretch: [number, number, number];
}

const lumps = new Map<number, IceLump>();

/** The aggregate with this shape number (any integer; the field uses 0 to ICE_SHAPES - 1). */
export function iceLump(shape: number): IceLump {
  const hit = lumps.get(shape);
  if (hit) return hit;
  const r = rng(0x1ce + 131 * shape);
  const dir = () => {
    const z = 2 * r() - 1, a = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
    return [q * Math.cos(a), q * Math.sin(a), z];
  };
  // Sub-lumps: a core and smaller clumps stuck round it (each reaching back over the centre, so every ray from it
  // leaves each lump once).
  const nSub = 4 + (((shape % 4) + 4) % 4);
  const subs = Array.from({ length: nSub }, (_, j) => {
    const d = dir(), core = j === 0;
    const rad = core ? 0.62 + 0.1 * r() : 0.3 + 0.25 * r();
    const off = core ? 0.08 + 0.08 * r() : rad * (0.75 + 0.4 * r()) + 0.05;
    return { c: d.map((x) => x * off), r: rad };
  });
  const clods = Array.from({ length: 26 }, () => ({ d: dir(), k: 0.03 + 0.05 * r(), pw: 18 + 40 * r() }));
  const stretch: [number, number, number] = [1 + 0.15 * r(), 0.92 + 0.1 * r(), 0.84 + 0.1 * r()];
  const SOFT = 16; // the union's softness (1 / crease width, in radii)
  const radial: IceLump['radial'] = (vx, vy, vz, out) => {
    // Where the ray from the centre leaves each sub-lump; the soft union of those (a log-sum-exp).
    let sum = 0, top = 0, second = 0;
    for (const L of subs) {
      const b = L.c[0] * vx + L.c[1] * vy + L.c[2] * vz, c = L.c[0] ** 2 + L.c[1] ** 2 + L.c[2] ** 2 - L.r * L.r;
      const q = b * b - c;
      if (!(q > 0)) continue; // (a clump this ray misses)
      const t = b + Math.sqrt(q);
      if (!(t > 0)) continue;
      sum += Math.exp(SOFT * t);
      if (t > top) { second = top; top = t; } else if (t > second) second = t;
    }
    let rad = Math.log(sum) / SOFT;
    for (const l of clods) rad += l.k * Math.pow(Math.max(0, vx * l.d[0] + vy * l.d[1] + vz * l.d[2]), l.pw);
    out.r = rad;
    // In a seam two lumps are about as far out: the closer, the deeper the crease.
    out.crease = Math.exp(-((top - second) * SOFT) / 1.5);
  };
  const lump = { radial, stretch };
  lumps.set(shape, lump);
  return lump;
}

/**
 * The lump as a surface along any unit direction d (as rockshape.ts wants
 * it): distance to the stretched surface along d, in units of the lump's
 * mean radius (over directions), and the crease there.
 */
export function iceSurface(shape: number): (x: number, y: number, z: number, out: { r: number; crease: number }) => void {
  const L = iceLump(shape), [sx, sy, sz] = L.stretch;
  const tmp = { r: 0, crease: 0 };
  // The point v r stretch lies along d when v is along d / stretch.
  const raw = (x: number, y: number, z: number, out: { r: number; crease: number }) => {
    let vx = x / sx, vy = y / sy, vz = z / sz;
    const n = Math.hypot(vx, vy, vz);
    vx /= n; vy /= n; vz /= n;
    L.radial(vx, vy, vz, out);
    out.r = out.r * Math.hypot(vx * sx, vy * sy, vz * sz);
  };
  // Mean radius over directions (a Fibonacci sphere of 2,000 points: well under 0.1% off).
  const N = 2000;
  let mean = 0;
  for (let i = 0; i < N; i++) {
    const z = 1 - (2 * i + 1) / N, q = Math.sqrt(1 - z * z), a = i * 2.399963229728653;
    raw(q * Math.cos(a), q * Math.sin(a), z, tmp);
    mean += tmp.r;
  }
  mean /= N;
  return (x, y, z, out) => {
    raw(x, y, z, out);
    out.r /= mean;
  };
}
