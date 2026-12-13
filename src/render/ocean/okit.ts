// A small model kit for the hardware under the ice (docs/oceans.md O6): parts
// are added with a placement and a paint (render/ocean/paint.ts: base colour
// and pnl = panel width, panel height, wear, style), and built into one mesh
// per material (non-indexed: a part's paint may change per triangle, so panel
// colours end sharp on the geometry's own grid). Every vertex carries
// position, normal, uv (m), color and pnl for the underwater 'hull' material;
// the glowing materials (lamp lenses, portholes, viewports, throats) take the
// position and normal only.
import * as THREE from 'three/webgpu';
import { STYLE } from './paint';

export type RGB = [number, number, number];
export type Pnl = [number, number, number, number];
/** A part's paint: its base colour and pnl (panel w, panel h, wear, style); du shifts the uv's u (staggered panel rows). */
export interface Paint { col: RGB; pnl: Pnl; du?: number }
/** Materials the kit builds into (render/oceanmodels.ts WaterMats keys). */
export type MatKey = 'hull' | 'lamp' | 'porthole' | 'viewport' | 'throat' | 'strip';

/** Paints. Albedos are linear; panels in metres. */
export const C = {
  white: [0.78, 0.78, 0.75] as RGB,
  cream: [0.72, 0.71, 0.66] as RGB,
  grey: [0.5, 0.51, 0.52] as RGB,
  mid: [0.34, 0.35, 0.36] as RGB,
  dark: [0.15, 0.155, 0.165] as RGB,
  steel: [0.42, 0.43, 0.44] as RGB,
  black: [0.05, 0.05, 0.055] as RGB,
  yellow: [0.8, 0.56, 0.08] as RGB,
  rubber: [0.08, 0.08, 0.08] as RGB,
};
export const plain = (col: RGB, wear = 0.3): Paint => ({ col, pnl: [0, 0, wear, STYLE.plain] });
export const panels = (col: RGB, pw: number, ph: number, wear = 0.6): Paint => ({ col, pnl: [pw, ph, wear, STYLE.panels] });
export const titanium = (col: RGB, pw: number, ph: number, wear = 0.3): Paint => ({ col, pnl: [pw, ph, wear, STYLE.titanium] });
export const grating = (col: RGB = C.mid, wear = 0.4): Paint => ({ col, pnl: [0, 0, wear, STYLE.grating] });

/** A paint for each triangle from its centroid (model axes) and its uv centroid (m). */
export type PaintFn = (c: THREE.Vector3, uv: [number, number]) => Paint;

interface Chunk { pos: Float32Array; nor: Float32Array; uv: Float32Array; col: Float32Array; pnl: Float32Array }

const tri = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const nrm = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const cen = new THREE.Vector3();
const nm = new THREE.Matrix3();

export class OKit {
  private parts = new Map<MatKey, Chunk[]>();
  private base: THREE.Matrix4 | null = null;

  /** Add parts in a frame of their own (nested frames multiply). */
  within(m: THREE.Matrix4, fn: () => void): void {
    const was = this.base;
    this.base = was ? was.clone().multiply(m) : m.clone();
    try { fn(); } finally { this.base = was; }
  }

  /** Add a geometry (indexed or not; uv in metres if it has any) placed by m, in a paint (or a paint per triangle). */
  add(key: MatKey, geo: THREE.BufferGeometry, m: THREE.Matrix4 | null = null, paint: Paint | PaintFn = plain(C.grey)): this {
    const M = this.base ? (m ? this.base.clone().multiply(m) : this.base) : m;
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const P = geo.getAttribute('position'), Nn = geo.getAttribute('normal'), U = geo.getAttribute('uv');
    const idx = geo.index;
    const n = idx ? idx.count : P.count;
    const flip = M ? M.determinant() < 0 : false;
    if (M) nm.getNormalMatrix(M);
    const out: Chunk = { pos: new Float32Array(n * 3), nor: new Float32Array(n * 3), uv: new Float32Array(n * 2), col: new Float32Array(n * 3), pnl: new Float32Array(n * 4) };
    const fn = typeof paint === 'function' ? paint : null;
    for (let i = 0; i + 2 < n; i += 3) {
      const ord = flip ? [0, 2, 1] : [0, 1, 2];
      let uc0 = 0, uc1 = 0;
      const vi = [0, 0, 0];
      for (let j = 0; j < 3; j++) {
        const v = idx ? idx.getX(i + ord[j]) : i + ord[j];
        vi[j] = v;
        tri[j].fromBufferAttribute(P, v);
        nrm[j].fromBufferAttribute(Nn, v);
        if (M) { tri[j].applyMatrix4(M); nrm[j].applyMatrix3(nm).normalize(); }
        if (U) { uc0 += U.getX(v) / 3; uc1 += U.getY(v) / 3; }
      }
      const p = fn ? fn(cen.copy(tri[0]).add(tri[1]).add(tri[2]).multiplyScalar(1 / 3), [uc0, uc1]) : (paint as Paint);
      for (let j = 0; j < 3; j++) {
        const k = i + j;
        out.pos[k * 3] = tri[j].x; out.pos[k * 3 + 1] = tri[j].y; out.pos[k * 3 + 2] = tri[j].z;
        out.nor[k * 3] = nrm[j].x; out.nor[k * 3 + 1] = nrm[j].y; out.nor[k * 3 + 2] = nrm[j].z;
        if (U) { out.uv[k * 2] = U.getX(vi[j]) + (p.du ?? 0); out.uv[k * 2 + 1] = U.getY(vi[j]); }
        out.col[k * 3] = p.col[0]; out.col[k * 3 + 1] = p.col[1]; out.col[k * 3 + 2] = p.col[2];
        out.pnl.set(p.pnl, k * 4);
      }
    }
    let list = this.parts.get(key);
    if (!list) this.parts.set(key, (list = []));
    list.push(out);
    return this;
  }

  get triangles(): number {
    let n = 0;
    for (const l of this.parts.values()) for (const c of l) n += c.pos.length / 9;
    return n;
  }

  /** One mesh per material, named `${name}-${key}`. */
  build(mats: Record<MatKey, THREE.Material>, name: string): THREE.Group {
    const g = new THREE.Group();
    g.name = name;
    for (const [key, list] of this.parts) {
      let nv = 0;
      for (const c of list) nv += c.pos.length / 3;
      if (!nv) continue;
      const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3), pnl = new Float32Array(nv * 4);
      let o = 0;
      for (const c of list) {
        const k = c.pos.length / 3;
        pos.set(c.pos, o * 3); nor.set(c.nor, o * 3); uv.set(c.uv, o * 2); col.set(c.col, o * 3); pnl.set(c.pnl, o * 4);
        o += k;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      if (key === 'hull') {
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        geo.setAttribute('pnl', new THREE.BufferAttribute(pnl, 4));
      }
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      const mesh = new THREE.Mesh(geo, mats[key]);
      mesh.name = `${name}-${key}`;
      mesh.userData.okey = key;
      g.add(mesh);
    }
    this.parts.clear();
    return g;
  }
}

// ---------------------------------------------------------------- geometry (uv in metres)

/** Scale a geometry's 0..1 uvs to metres. */
function metres(g: THREE.BufferGeometry, su: number, sv: number): THREE.BufferGeometry {
  const uv = g.getAttribute('uv');
  for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * su, uv.getY(k) * sv);
  return g;
}
/** Box sx (x) by sy (y) by sz (z), centred; uv in metres per face. */
export function box(sx: number, sy: number, sz: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const uv = g.getAttribute('uv'), n = g.getAttribute('normal');
  for (let k = 0; k < uv.count; k++) {
    const ax = Math.abs(n.getX(k)), ay = Math.abs(n.getY(k));
    const [su, sv] = ax > 0.5 ? [sz, sy] : ay > 0.5 ? [sx, sz] : [sx, sy];
    uv.setXY(k, uv.getX(k) * su, uv.getY(k) * sv);
  }
  return g;
}
/** Cylinder along z from z0 to z1, radii r0 (at z0) and r1; uv: round (m at the larger radius), along. */
export function cyl(r0: number, r1: number, z0: number, z1: number, sides = 24, open = false, hs = 1): THREE.BufferGeometry {
  if (z1 < z0) { [z0, z1] = [z1, z0]; [r0, r1] = [r1, r0]; }
  const g = new THREE.CylinderGeometry(r1, r0, z1 - z0, sides, hs, open);
  metres(g, 2 * Math.PI * Math.max(r0, r1), Math.hypot(z1 - z0, r1 - r0));
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, (z0 + z1) / 2);
  return g;
}
/** Sphere: uv round (m on the equator) and pole to pole (m). */
export function sphere(r: number, w = 32, h = 16, phi0 = 0, phiLen = Math.PI * 2, th0 = 0, thLen = Math.PI): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, w, h, phi0, phiLen, th0, thLen);
  metres(g, phiLen * r, thLen * r);
  g.rotateX(Math.PI / 2); // poles on z
  return g;
}
/** Torus about z. */
export function torus(R: number, r: number, radial = 8, tubular = 48, arc = Math.PI * 2): THREE.BufferGeometry {
  return metres(new THREE.TorusGeometry(R, r, radial, tubular, arc), arc * R, 2 * Math.PI * r);
}
/** A flat ring in the xy plane facing +z (or -z with down). */
export function ring(ri: number, ro: number, sides = 48, down = false): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(ri, ro, sides, 1);
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let k = 0; k < p.count; k++) uv.setXY(k, p.getX(k), p.getY(k));
  if (down) g.rotateX(Math.PI);
  return g;
}
export function disc(r: number, sides = 32, down = false): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(r, sides);
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let k = 0; k < p.count; k++) uv.setXY(k, p.getX(k), p.getY(k));
  if (down) g.rotateX(Math.PI);
  return g;
}

const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
/** A rod (closed-ended cylinder) from a to b. */
export function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6, open = true): THREE.BufferGeometry {
  const d = b.clone().sub(a), L = d.length();
  const g = new THREE.CylinderGeometry(r, r, L, sides, 1, open);
  metres(g, 2 * Math.PI * r, L);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, d.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

/**
 * A surface of revolution about x: profile points [x, r] (in order), `sides`
 * round, from angle a0 over `arc` (angle from +z towards +y). uv: u = angle x
 * uR (m at radius uR), v = x (m). Smooth normals from the profile; the
 * side to the left of the profile's direction in (x, r) faces out (a
 * profile running +x faces away from the axis).
 */
export function latheX(profile: [number, number][], sides: number, uR: number, a0 = 0, arc = Math.PI * 2): THREE.BufferGeometry {
  const n = profile.length;
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const [x, r] = profile[i];
    const [xa, ra] = profile[Math.max(0, i - 1)], [xb, rb] = profile[Math.min(n - 1, i + 1)];
    let tx = xb - xa, tr = rb - ra;
    const tl = Math.hypot(tx, tr) || 1;
    tx /= tl; tr /= tl;
    // The normal is the tangent turned left in the (x, radial) plane: a profile running +x faces out.
    const nx = -tr, nr = tx;
    for (let s = 0; s <= sides; s++) {
      const a = a0 + (arc * s) / sides, sa = Math.sin(a), ca = Math.cos(a);
      pos.push(x, r * sa, r * ca);
      nor.push(nx, nr * sa, nr * ca);
      uv.push(a * uR, x);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let s = 0; s < sides; s++) {
      const a = i * (sides + 1) + s, b = a + 1, c = a + sides + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
/** The same about z (x -> z): profile [z, r]. Angle from +x towards +y. */
export function latheZ(profile: [number, number][], sides: number, uR: number, a0 = 0, arc = Math.PI * 2): THREE.BufferGeometry {
  const g = latheX(profile, sides, uR, a0, arc);
  // (x, y, z) about x with angle from +z towards +y  ->  about z: x' = z, y' = y, z' = x.
  const m = new THREE.Matrix4().set(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1);
  g.applyMatrix4(m);
  // That mirror turned the triangles inside out: wind them back.
  const ix = g.index!;
  for (let k = 0; k < ix.count; k += 3) { const b = ix.getX(k + 1); ix.setX(k + 1, ix.getX(k + 2)); ix.setX(k + 2, b); }
  return g;
}

/** A matrix placing a part's +z along dir at p (roll about it from +x as near as can be). */
export function aim(p: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, scale = 1): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromUnitVectors(Z, new THREE.Vector3(dir.x, dir.y, dir.z).normalize());
  return new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(scale, scale, scale));
}
export const at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);
export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * A square lattice truss from a to b: four chords at the corners of a
 * `width` square, ladder rungs and X bracing on each face every `bay` m.
 */
export function lattice(a: THREE.Vector3, b: THREE.Vector3, width: number, chord: number, bay: number): THREE.BufferGeometry[] {
  const d = b.clone().sub(a), L = d.length(), ax = d.clone().normalize();
  const p = Math.abs(ax.z) < 0.9 ? V(0, 0, 1) : V(1, 0, 0);
  const u = p.clone().cross(ax).normalize(), v = ax.clone().cross(u).normalize();
  const h = width / 2;
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([s, t]) => u.clone().multiplyScalar(s * h).add(v.clone().multiplyScalar(t * h)));
  const out: THREE.BufferGeometry[] = [];
  for (const c of corners) out.push(rod(a.clone().add(c), b.clone().add(c), chord, 6));
  const n = Math.max(1, Math.round(L / bay));
  for (let i = 0; i <= n; i++) {
    const s0 = (i / n) * L;
    const o0 = a.clone().add(ax.clone().multiplyScalar(s0));
    for (let k = 0; k < 4; k++) out.push(rod(o0.clone().add(corners[k]), o0.clone().add(corners[(k + 1) % 4]), chord * 0.55, 4));
    if (i === n) break;
    const o1 = a.clone().add(ax.clone().multiplyScalar(((i + 1) / n) * L));
    for (let k = 0; k < 4; k++) {
      const c0 = corners[k], c1 = corners[(k + 1) % 4];
      // Alternate the diagonals bay by bay (a Warren pattern on each face).
      if (i % 2 === 0) out.push(rod(o0.clone().add(c0), o1.clone().add(c1), chord * 0.45, 4));
      else out.push(rod(o0.clone().add(c1), o1.clone().add(c0), chord * 0.45, 4));
    }
  }
  return out;
}
