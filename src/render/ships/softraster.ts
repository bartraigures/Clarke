// A small software rasteriser, so a model can be looked at without a GPU:
// z-buffered triangles, one sun plus sky light, albedo from the material's
// colour or (per pixel) from a DataTexture it names in userData.previewMap,
// and the back faces of one-sided materials painted magenta so inside-out
// geometry stands out. Used by preview.test.ts to write PNGs; nothing in the
// game imports it.
import * as THREE from 'three/webgpu';
import { eachTriangle } from './shipcheck';

export interface Shot {
  eye: [number, number, number];
  target: [number, number, number];
  up?: [number, number, number];
  /** Vertical field of view, degrees. */
  fov?: number;
}

interface Surface {
  color: THREE.Color;
  emissive: THREE.Color;
  map: { data: ArrayLike<number>; width: number; height: number; repeat: boolean } | null;
  unlit: boolean;
  twoSided: boolean;
  skip: boolean;
}

function surfaceOf(mat: THREE.Material, cache: Map<THREE.Material, Surface>): Surface {
  let s = cache.get(mat);
  if (s) return s;
  const m = mat as THREE.MeshStandardMaterial;
  const pm = (mat.userData.previewMap ?? null) as THREE.DataTexture | null;
  const img = pm?.image as { data: ArrayLike<number>; width: number; height: number } | undefined;
  s = {
    color: m.color ? m.color.clone() : new THREE.Color(1, 1, 1),
    emissive: m.emissive ? m.emissive.clone().multiplyScalar(Math.min(1, m.emissiveIntensity ?? 1)) : new THREE.Color(0, 0, 0),
    map: img?.data ? { data: img.data, width: img.width, height: img.height, repeat: pm!.wrapS === THREE.RepeatWrapping } : null,
    unlit: (mat as THREE.MeshBasicMaterial).isMeshBasicMaterial === true,
    twoSided: mat.side === THREE.DoubleSide,
    skip: mat.transparent && mat.blending === THREE.AdditiveBlending,
  };
  if (mat.userData.previewColor) s.color.set(mat.userData.previewColor as THREE.ColorRepresentation);
  cache.set(mat, s);
  return s;
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linearToSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** Render root from a viewpoint into an RGBA buffer (sRGB), w x h. */
export function rasterise(root: THREE.Object3D, shot: Shot, w: number, h: number, sun = new THREE.Vector3(0.45, 0.6, 0.66).normalize()): Uint8Array {
  const SS = 2, W = w * SS, H = h * SS;
  const col = new Float32Array(W * H * 3);
  const zb = new Float32Array(W * H).fill(Infinity);
  for (let i = 0; i < W * H; i++) { col[i * 3] = 0.02; col[i * 3 + 1] = 0.025; col[i * 3 + 2] = 0.035; }
  const eye = new THREE.Vector3(...shot.eye), tgt = new THREE.Vector3(...shot.target);
  const fwd = tgt.clone().sub(eye).normalize();
  const right = fwd.clone().cross(new THREE.Vector3(...(shot.up ?? [0, 0, 1]))).normalize();
  const up = right.clone().cross(fwd);
  const f = 1 / Math.tan(((shot.fov ?? 30) * Math.PI) / 360);
  const cache = new Map<THREE.Material, Surface>();
  const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const sx = [0, 0, 0], sy = [0, 0, 0], iz = [0, 0, 0];
  const n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  eachTriangle(root, (a, b, c, mesh, uv) => {
    const s = surfaceOf(mesh.material as THREE.Material, cache);
    if (s.skip) return;
    n.subVectors(b, a).cross(e2.subVectors(c, a));
    if (n.lengthSq() === 0) return;
    n.normalize();
    const pts = [a, b, c];
    for (let k = 0; k < 3; k++) {
      e1.subVectors(pts[k], eye);
      const z = e1.dot(fwd);
      if (z < 0.05) return;
      P[k].set(e1.dot(right), e1.dot(up), z);
      sx[k] = W / 2 + (P[k].x / z) * f * (H / 2);
      sy[k] = H / 2 - (P[k].y / z) * f * (H / 2);
      iz[k] = 1 / z;
    }
    const toEye = e1.subVectors(eye, a);
    let back = n.dot(toEye) < 0;
    const nn = n.clone();
    if (back && s.twoSided) { nn.negate(); back = false; }
    const lam = Math.max(0, nn.dot(sun));
    const sky = 0.18 + 0.12 * (nn.z * 0.5 + 0.5);
    const shade = lam * 0.95 + sky;
    const area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0]);
    if (area === 0) return;
    const x0 = Math.max(0, Math.floor(Math.min(...sx))), x1 = Math.min(W - 1, Math.ceil(Math.max(...sx)));
    const y0 = Math.max(0, Math.floor(Math.min(...sy))), y1 = Math.min(H - 1, Math.ceil(Math.max(...sy)));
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
        let r = s.color.r, g = s.color.g, bl = s.color.b;
        if (s.map && uv) {
          let u = (w0 * uv[0][0] * iz[0] + w1 * uv[1][0] * iz[1] + w2 * uv[2][0] * iz[2]) * z;
          let v = (w0 * uv[0][1] * iz[0] + w1 * uv[1][1] * iz[1] + w2 * uv[2][1] * iz[2]) * z;
          if (s.map.repeat) { u -= Math.floor(u); v -= Math.floor(v); }
          const tx = Math.min(s.map.width - 1, Math.max(0, Math.floor(u * s.map.width)));
          const ty = Math.min(s.map.height - 1, Math.max(0, Math.floor(v * s.map.height))); // DataTexture rows run from v = 0
          const t = (ty * s.map.width + tx) * 4;
          r *= srgbToLinear(s.map.data[t] / 255);
          g *= srgbToLinear(s.map.data[t + 1] / 255);
          bl *= srgbToLinear(s.map.data[t + 2] / 255);
        }
        if (back) { r = 1; g = 0; bl = 1; }
        const k = s.unlit || back ? 1 : shade;
        col[i * 3] = r * k + s.emissive.r;
        col[i * 3 + 1] = g * k + s.emissive.g;
        col[i * 3 + 2] = bl * k + s.emissive.b;
      }
    }
  });
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) {
        const i = ((y * SS + dy) * W + x * SS + dx) * 3;
        r += col[i]; g += col[i + 1]; b += col[i + 2];
      }
      const o = (y * w + x) * 4, q = SS * SS;
      out[o] = Math.round(255 * linearToSrgb(Math.min(1, r / q)));
      out[o + 1] = Math.round(255 * linearToSrgb(Math.min(1, g / q)));
      out[o + 2] = Math.round(255 * linearToSrgb(Math.min(1, b / q)));
      out[o + 3] = 255;
    }
  }
  return out;
}

// ---------- PNG (uncompressed deflate, so no zlib is needed) ----------
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Encode RGBA (or a single grey channel, channels = 1) as a PNG file. */
export function encodePNG(w: number, h: number, data: ArrayLike<number>, channels: 1 | 4 = 4): Uint8Array {
  const rowLen = w * channels + 1;
  const raw = new Uint8Array(rowLen * h);
  for (let y = 0; y < h; y++) {
    raw[y * rowLen] = 0;
    for (let i = 0; i < w * channels; i++) raw[y * rowLen + 1 + i] = data[y * w * channels + i];
  }
  // zlib stream of stored blocks.
  const blocks = Math.ceil(raw.length / 65535);
  const z = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  z[0] = 0x78; z[1] = 0x01;
  let o = 2;
  for (let b = 0; b < blocks; b++) {
    const start = b * 65535, len = Math.min(65535, raw.length - start);
    z[o++] = b === blocks - 1 ? 1 : 0;
    z[o++] = len & 0xff; z[o++] = len >> 8; z[o++] = ~len & 0xff; z[o++] = (~len >> 8) & 0xff;
    z.set(raw.subarray(start, start + len), o);
    o += len;
  }
  let s1 = 1, s2 = 0;
  for (let i = 0; i < raw.length; i++) { s1 = (s1 + raw[i]) % 65521; s2 = (s2 + s1) % 65521; }
  const ad = ((s2 << 16) | s1) >>> 0;
  z[o++] = ad >>> 24; z[o++] = (ad >>> 16) & 0xff; z[o++] = (ad >>> 8) & 0xff; z[o++] = ad & 0xff;
  const chunk = (type: string, body: Uint8Array) => {
    const c = new Uint8Array(12 + body.length);
    const dv = new DataView(c.buffer);
    dv.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) c[4 + i] = type.charCodeAt(i);
    c.set(body, 8);
    dv.setUint32(8 + body.length, crc32(c.subarray(4, 8 + body.length)));
    return c;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : 0;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z.subarray(0, o)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
