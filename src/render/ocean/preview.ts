// Software previews of the hardware under the ice (render/ocean/*.ts), for
// comparing with the concept art without a GPU (models.test.ts writes them
// with OCEAN_PREVIEW=<folder>). Per pixel: the paint (paint.ts paintAt, the
// shader's CPU twin) from the interpolated colour, uv, pnl and local height,
// then either a studio light (grey ground, a sun and sky, as the concept
// sheets) or the water's: the lamps given (watermath.ts spot cones, 1/r^2,
// the water's toll per channel, their fill), the water to the eye, the
// camera's white balance and crosstalk. No beams, bloom or bump.
import * as THREE from 'three/webgpu';
import { paintAt } from './paint';
import { CROSSTALK, FILL, LAMP_GAIN, LUMA, cameraFor, spot, type Lamp, type Optics } from '../watermath';

export interface PreviewShot { eye: [number, number, number]; target: [number, number, number]; up?: [number, number, number]; fov?: number }
export interface PreviewOpts {
  mode: 'studio' | 'water';
  /** Water: lamps (in the root's axes) and optics; the subject's distance for the camera. */
  lamps?: readonly Lamp[];
  optics?: Optics;
  subject?: number;
  exposure?: number;
  /** Studio: the sun's direction (towards it). */
  sun?: [number, number, number];
  /** Studio background (linear). */
  bg?: [number, number, number];
}

/** Own light of the glowing materials (as render/underwater.ts glowMaterial). */
const GLOW: Record<string, [number, number, number]> = {
  lamp: [9, 8.6, 8], porthole: [2.2, 1.45, 0.8], viewport: [0.6, 0.4, 0.24], strip: [5, 4.2, 3.4], throat: [2.6, 2.5, 2.3],
};

const lin2srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

interface Tri { p: THREE.Vector3[]; n: THREE.Vector3[]; col: number[][] | null; uv: number[][] | null; pnl: number[][] | null; lz: number[]; key: string }

/** Render root from the shot into RGBA bytes (sRGB), w x h. */
export function renderPreview(root: THREE.Object3D, shot: PreviewShot, w: number, h: number, opts: PreviewOpts): Uint8Array {
  const SS = 2, W = w * SS, H = h * SS;
  const col = new Float32Array(W * H * 3);
  const zb = new Float32Array(W * H).fill(Infinity);
  const bg = opts.mode === 'studio' ? opts.bg ?? [0.36, 0.37, 0.38] : [0, 0, 0];
  for (let i = 0; i < W * H; i++) { col[i * 3] = bg[0]; col[i * 3 + 1] = bg[1]; col[i * 3 + 2] = bg[2]; }
  const eye = new THREE.Vector3(...shot.eye), tgt = new THREE.Vector3(...shot.target);
  const fwd = tgt.clone().sub(eye).normalize();
  const right = fwd.clone().cross(new THREE.Vector3(...(shot.up ?? [0, 0, 1]))).normalize();
  const up = right.clone().cross(fwd);
  const f = 1 / Math.tan(((shot.fov ?? 30) * Math.PI) / 360);
  const sun = new THREE.Vector3(...(opts.sun ?? [0.35, -0.55, 0.75])).normalize();
  const o = opts.optics;
  const cam = o ? cameraFor(o, opts.subject ?? 30) : { gain: [1, 1, 1], exposure: 1 };
  const gain = cam.gain.map((g) => g * cam.exposure * (opts.exposure ?? 1));
  const lamps = opts.lamps ?? [];

  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const tris: Tri[] = [];
  const nm = new THREE.Matrix3();
  root.traverseVisible((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const key = (mesh.userData.okey as string | undefined) ?? (mesh.name.split('-').pop() ?? 'hull');
    const g = mesh.geometry;
    const P = g.getAttribute('position'), Nn = g.getAttribute('normal');
    const Cc = g.getAttribute('color'), U = g.getAttribute('uv'), K = g.getAttribute('pnl');
    const m = inv.clone().multiply(mesh.matrixWorld);
    nm.getNormalMatrix(m);
    const idx = g.index, n = idx ? idx.count : P.count;
    const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
    const reps = inst ? inst.count : 1;
    const im = new THREE.Matrix4();
    for (let r = 0; r < reps; r++) {
      const mm = inst ? m.clone().multiply(inst.getMatrixAt(r, im)) : m;
      const nmm = inst ? new THREE.Matrix3().getNormalMatrix(mm) : nm;
      for (let i = 0; i + 2 < n; i += 3) {
        const t: Tri = { p: [], n: [], col: Cc ? [] : null, uv: U ? [] : null, pnl: K ? [] : null, lz: [], key };
        for (let j = 0; j < 3; j++) {
          const v = idx ? idx.getX(i + j) : i + j;
          const lp = new THREE.Vector3().fromBufferAttribute(P, v);
          t.lz.push(lp.z);
          t.p.push(lp.applyMatrix4(mm));
          t.n.push(Nn ? new THREE.Vector3().fromBufferAttribute(Nn, v).applyMatrix3(nmm).normalize() : new THREE.Vector3(0, 0, 1));
          if (Cc) t.col!.push([Cc.getX(v), Cc.getY(v), Cc.getZ(v)]);
          if (U) t.uv!.push([U.getX(v), U.getY(v)]);
          if (K) t.pnl!.push([K.getX(v), K.getY(v), K.getZ(v), K.getW(v)]);
        }
        tris.push(t);
      }
    }
  });

  const sx = [0, 0, 0], sy = [0, 0, 0], iz = [0, 0, 0];
  const e1 = new THREE.Vector3(), Pp = new THREE.Vector3(), Np = new THREE.Vector3(), Vv = new THREE.Vector3();
  for (const t of tris) {
    let skip = false;
    for (let k = 0; k < 3; k++) {
      e1.subVectors(t.p[k], eye);
      const z = e1.dot(fwd);
      if (z < 0.05) { skip = true; break; }
      sx[k] = W / 2 + (e1.dot(right) / z) * f * (H / 2);
      sy[k] = H / 2 - (e1.dot(up) / z) * f * (H / 2);
      iz[k] = 1 / z;
    }
    if (skip) continue;
    const area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0]);
    if (area === 0) continue;
    const x0 = Math.max(0, Math.floor(Math.min(...sx))), x1 = Math.min(W - 1, Math.ceil(Math.max(...sx)));
    const y0 = Math.max(0, Math.floor(Math.min(...sy))), y1 = Math.min(H - 1, Math.ceil(Math.max(...sy)));
    const glow = GLOW[t.key];
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const qx = px + 0.5, qy = py + 0.5;
        const w0 = ((sx[1] - qx) * (sy[2] - qy) - (sx[2] - qx) * (sy[1] - qy)) / area;
        const w1 = ((sx[2] - qx) * (sy[0] - qy) - (sx[0] - qx) * (sy[2] - qy)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const izp = w0 * iz[0] + w1 * iz[1] + w2 * iz[2];
        const z = 1 / izp;
        const i = py * W + px;
        if (z >= zb[i]) continue;
        zb[i] = z;
        const b0 = w0 * iz[0] * z, b1 = w1 * iz[1] * z, b2 = w2 * iz[2] * z;
        const lerp = (a: number[][], c: number) => a[0][c] * b0 + a[1][c] * b1 + a[2][c] * b2;
        Pp.set(0, 0, 0).addScaledVector(t.p[0], b0).addScaledVector(t.p[1], b1).addScaledVector(t.p[2], b2);
        Vv.subVectors(Pp, eye);
        const d = Vv.length();
        Vv.multiplyScalar(1 / d);
        let r: number, g: number, b: number;
        if (glow) {
          if (o) {
            const T = [0, 1, 2].map((c) => Math.exp(-o.view[c] * d));
            [r, g, b] = [0, 1, 2].map((c) => glow[c] * (T[c] * 0.4 + T[1] * 0.6));
          } else [r, g, b] = glow.map((x) => Math.min(1.2, x * 0.35));
        } else {
          Np.set(0, 0, 0).addScaledVector(t.n[0], b0).addScaledVector(t.n[1], b1).addScaledVector(t.n[2], b2).normalize();
          if (Np.dot(Vv) > 0) Np.negate();
          let alb: [number, number, number] = t.col ? [lerp(t.col, 0), lerp(t.col, 1), lerp(t.col, 2)] : [0.6, 0.6, 0.6];
          let spec = 0.2;
          if (t.col && t.uv && t.pnl) {
            const pnl: [number, number, number, number] = [t.pnl[0][0], t.pnl[0][1], t.pnl[0][2], t.pnl[0][3]];
            const lz = t.lz[0] * b0 + t.lz[1] * b1 + t.lz[2] * b2;
            const out = paintAt(alb, lerp(t.uv, 0), lerp(t.uv, 1), pnl, lz);
            alb = out.alb; spec = out.spec;
          }
          if (opts.mode === 'studio') {
            const lam = Math.max(0, Np.dot(sun));
            const sky = 0.22 + 0.14 * (Np.z * 0.5 + 0.5);
            const hv = sun.clone().sub(Vv).normalize();
            const sp = spec * Math.pow(Math.max(0, Np.dot(hv)), 40) * lam * 2;
            [r, g, b] = alb.map((a) => a * (lam * 1.1 + sky) + sp);
          } else {
            let L = [0, 0, 0], S = 0;
            for (const l of lamps) {
              const wx = Pp.x - l.p.x, wy = Pp.y - l.p.y, wz = Pp.z - l.p.z;
              const r2 = Math.max(0.01, wx * wx + wy * wy + wz * wz), rr = Math.sqrt(r2);
              const u = { x: wx / rr, y: wy / rr, z: wz / rr };
              const sp = spot(l, u);
              const nl = -(Np.x * u.x + Np.y * u.y + Np.z * u.z);
              const I = l.kW * LAMP_GAIN;
              for (let c = 0; c < 3; c++) {
                const T = Math.exp(-o!.lit[c] * rr) * I * l.colour[c];
                L[c] += T * ((sp * Math.max(nl, 0)) / r2 + (FILL * (nl * 0.4 + 0.6)) / (r2 + 4));
              }
              if (sp > 0 && nl > 0) {
                const hx = -u.x - Vv.x, hy = -u.y - Vv.y, hz = -u.z - Vv.z, hl = Math.hypot(hx, hy, hz) || 1;
                S += (I * sp * Math.pow(Math.max(0, (Np.x * hx + Np.y * hy + Np.z * hz) / hl), 30) * nl * Math.exp(-o!.lit[1] * rr)) / r2;
              }
            }
            L = L.map((x) => x);
            [r, g, b] = [0, 1, 2].map((c) => ((alb[c] / Math.PI) * L[c] + spec * S * 0.8) * Math.exp(-o!.view[c] * d));
          }
        }
        if (o) {
          const gg = [r * gain[0], g * gain[1], b * gain[2]];
          const lum = gg[0] * LUMA[0] + gg[1] * LUMA[1] + gg[2] * LUMA[2];
          [r, g, b] = gg.map((x) => x + (lum - x) * CROSSTALK);
        }
        col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
      }
    }
  }
  const out = new Uint8Array(w * h * 4);
  const tone = (x: number) => (opts.mode === 'water' ? 1 - Math.exp(-x * 1.2) : Math.min(1, x));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) {
        const i = ((y * SS + dy) * W + x * SS + dx) * 3;
        r += tone(Math.max(0, col[i])); g += tone(Math.max(0, col[i + 1])); b += tone(Math.max(0, col[i + 2]));
      }
      const q = SS * SS, k = (y * w + x) * 4;
      out[k] = Math.round(255 * lin2srgb(Math.min(1, r / q)));
      out[k + 1] = Math.round(255 * lin2srgb(Math.min(1, g / q)));
      out[k + 2] = Math.round(255 * lin2srgb(Math.min(1, b / q)));
      out[k + 3] = 255;
    }
  }
  return out;
}
