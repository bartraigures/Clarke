// Builds Mars's measured relief for the game from the Mars Global Surveyor
// laser altimeter's global topography (MOLA MEGDR, NASA Planetary Data System
// Geosciences Node, public domain):
//
//   megt90n000eb.img / .lbl   MGS-M-MOLA-5-MEGDR-L3-V1.0, 16 px/deg, 5760 x 2880,
//                             MSB signed 16-bit, metres above the areoid; line 1 at
//                             +90 N, sample 1 at 0 E, longitude positive east.
//
// The raw files are not in git (33 MB). Run with the folder holding them:
//   node tools/mola/build.mjs [data-src/mola]
//
// Writes, in the Moon's conventions (src/sim/surface.ts HeightMap,
// heightMapRadius; main.ts heightMap and loadNormal):
//
//   public/textures/mars_height.json  {"width","height","base","scale"}
//   public/textures/mars_height.bin   2880 x 1440 little-endian uint16, row 0 at the north
//                                     pole, column 0 at longitude -180 (east positive);
//                                     radius = base + scale * sample. Each sample is the mean
//                                     of a 2 x 2 block of the source (a box filter).
//   public/textures/mars_normal.jpg   5760 x 2880 tangent-space normal map at the source's
//                                     full resolution, same layout (R east, G north, B up,
//                                     each 0.5 + 0.5 n), true slopes (made with ImageMagick).
//
// Heights are placed on the game's mean sphere (src/sim/sol.ts Mars radius,
// 3389.5 km): radius = R + MOLA topography. The areoid's own flattening (the
// real equator stands ~6 km above the mean, the poles ~13 km below) is left
// out on purpose: the game's Mars is a sphere, its air (sim/aero.ts) is
// measured from the mean radius, and topography over the areoid is what
// "height" means on Mars.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const src = path.resolve(process.argv[2] ?? path.join(root, 'data-src/mola'));
const out = path.join(root, 'public/textures');

const R = 3389500; // src/sim/sol.ts Mars radius, m
const SW = 5760, SH = 2880; // source
const W = 2880, H = 1440; // output (the Moon's size)
const SCALE = 0.5;
const BASE = R - 9000; // lowest MOLA point is -8177 m; uint16 at 0.5 m then reaches R + 23.8 km (highest +21171)

// Check the label says what this script assumes.
const lblFile = fs.readdirSync(src).find((f) => /^megt90n000eb\.lbl$/i.test(f));
const imgFile = fs.readdirSync(src).find((f) => /^megt90n000eb\.img$/i.test(f));
if (!lblFile || !imgFile) throw new Error(`megt90n000eb.img and .lbl not found in ${src}`);
const lbl = fs.readFileSync(path.join(src, lblFile), 'latin1');
const want = {
  LINES: '2880', LINE_SAMPLES: '5760', SAMPLE_TYPE: 'MSB_INTEGER', SAMPLE_BITS: '16',
  POSITIVE_LONGITUDE_DIRECTION: '"EAST"', WESTERNMOST_LONGITUDE: '0.0 <DEGREE>', MAXIMUM_LATITUDE: '90.0 <DEGREE>', MAP_RESOLUTION: '16.0 <PIXEL/DEGREE>',
};
for (const [k, v] of Object.entries(want)) {
  const m = lbl.match(new RegExp(`^\\s*${k}\\s*=\\s*(.+?)\\s*$`, 'm'));
  if (!m || m[1] !== v) throw new Error(`label: ${k} is ${m?.[1]}, expected ${v}`);
}

const buf = fs.readFileSync(path.join(src, imgFile));
if (buf.length !== SW * SH * 2) throw new Error(`image is ${buf.length} bytes, expected ${SW * SH * 2}`);
// Source topography, m, re-laid so column c is centred on longitude -180 + (c + 0.5) / 16 (east positive).
const topo = new Float32Array(SW * SH);
let lo = Infinity, hi = -Infinity;
for (let y = 0; y < SH; y++) {
  for (let c = 0; c < SW; c++) {
    const s = (c + SW / 2) % SW; // source sample 0 is centred on 0 + 1/32 deg E
    const v = buf.readInt16BE((y * SW + s) * 2);
    topo[y * SW + c] = v;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
}
console.log(`source: ${SW} x ${SH}, ${lo} .. ${hi} m`);

// The height map: 2 x 2 box filter.
const data = new Uint16Array(W * H);
let qlo = 65535, qhi = 0;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const a = (2 * y) * SW + 2 * x, b = a + SW;
    const h = 0.25 * (topo[a] + topo[a + 1] + topo[b] + topo[b + 1]);
    const q = Math.round((R + h - BASE) / SCALE);
    if (q < 0 || q > 65535) throw new Error(`height ${h} m does not fit`);
    data[y * W + x] = q;
    if (q < qlo) qlo = q;
    if (q > qhi) qhi = q;
  }
}
const le = Buffer.alloc(W * H * 2);
for (let k = 0; k < data.length; k++) le.writeUInt16LE(data[k], 2 * k);
fs.writeFileSync(path.join(out, 'mars_height.bin'), le);
fs.writeFileSync(path.join(out, 'mars_height.json'), JSON.stringify({ width: W, height: H, base: BASE, scale: SCALE }));
console.log(`mars_height: ${W} x ${H}, base ${BASE}, scale ${SCALE}; ${(BASE + SCALE * qlo - R).toFixed(1)} .. ${(BASE + SCALE * qhi - R).toFixed(1)} m from the mean radius`);

// The normal map at full resolution: central differences, true slopes.
const ppm = Buffer.alloc(SW * SH * 3);
const dn = (Math.PI * R) / SH; // m between rows
for (let y = 0; y < SH; y++) {
  const lat = 90 - ((y + 0.5) * 180) / SH;
  const de = Math.max((2 * Math.PI * R * Math.cos((lat * Math.PI) / 180)) / SW, 0.05 * dn); // m between columns
  const yn = Math.max(0, y - 1), ys = Math.min(SH - 1, y + 1);
  for (let c = 0; c < SW; c++) {
    const e = (c + 1) % SW, w = (c + SW - 1) % SW;
    const gx = (topo[y * SW + e] - topo[y * SW + w]) / (2 * de);
    const gy = (topo[yn * SW + c] - topo[ys * SW + c]) / ((ys - yn) * dn);
    const n = 1 / Math.hypot(gx, gy, 1);
    const k = (y * SW + c) * 3;
    ppm[k] = Math.round(255 * (0.5 - 0.5 * gx * n));
    ppm[k + 1] = Math.round(255 * (0.5 - 0.5 * gy * n));
    ppm[k + 2] = Math.round(255 * (0.5 + 0.5 * n));
  }
}
const tmp = path.join(out, 'mars_normal.tmp.ppm');
fs.writeFileSync(tmp, Buffer.concat([Buffer.from(`P6\n${SW} ${SH}\n255\n`), ppm]));
try {
  execFileSync('magick', [tmp, '-quality', '90', '-sampling-factor', '4:4:4', path.join(out, 'mars_normal.jpg')]);
} finally {
  fs.unlinkSync(tmp);
}
console.log(`mars_normal.jpg: ${SW} x ${SH}`);
