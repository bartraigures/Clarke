#!/usr/bin/env node
// Tiled planet photographs (render/planettiles.ts reads them).
//
// For each big map: a 4096 x 2048 whole-globe base, and the map cut into
// 1024 x 1024 tiles at every level from 8k up to its full size (8k: one level,
// 32 tiles; 16k: two, 32 + 128). Each tile is stored 1032 x 1032: a 4 pixel
// border of its neighbours' pixels round it (wrapped east-west across the date
// line, the edge row repeated at the poles), so bilinear sampling inside a
// tile's slot of the atlas never reaches another tile: no seams.
//
// Mars (all of it) and the Moon's 32k level are made by build-big.mjs from the
// big USGS mosaics with libvips; run it after this when rebuilding those two.
//
// Output: public/textures/tiles/<name>/{info.json, base.jpg, L<level>/<x>_<y>.jpg},
// level 1 the coarsest (8k), x east from longitude -180 (the map's left edge),
// y down from the north edge.
//
// Uses ImageMagick (`magick`, as tools/make_pluto.sh): MAGICK env to point elsewhere.
//   node tools/tiles/build.mjs [--ktx] [--ktx-only] [name ...]      (default: all)
//
// --ktx also writes GPU-compressed copies (KTX2, Basis Universal; three's
// KTX2Loader transcodes them to BC7, ASTC or ETC on the player's machine),
// each picture flipped north-south first so that it lies on the GPU as an
// uploaded JPEG does (row 0 the south edge; compressed textures cannot be
// flipped on upload):
//   tiles/<name>/base.ktx2 and L*/x_y.ktx2   UASTC, RDO, zstd (base with mips)
//   lo/<name>.ktx2                           ETC1S with mips (the small maps)
//   <name>.ktx2                              UASTC with mips (4k whole maps of untiled globes)
//   ktx.json                                 what there is, for main.ts (info.json's `ktx`: the tiles too)
// --info rewrites only info.json and ktx.json from the files there now.
// --ktx-only skips the JPEG tiles (already made). The encoder: KTX_BIN, or
// tools/ktx/bin/ktx in this repository (its lib/ beside it; not committed).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEX = join(ROOT, 'public', 'textures');
const OUT = join(TEX, 'tiles');
const MAGICK = process.env.MAGICK ?? (existsSync('/usr/local/bin/magick') ? '/usr/local/bin/magick' : 'magick');
const WORK = process.env.TILE_WORK ?? join(tmpdir(), 'space-tiles');
const LIMITS = ['-limit', 'memory', '3GiB', '-limit', 'map', '8GiB'];
export const TILE = 1024, PAD = 4, BASE_W = 4096, QUALITY = 90;

/** The maps tiled: the 16k photographs, and the 8k ones of bodies seen close. */
export const SOURCES = [
  { name: 'earth', file: 'earth_16k.jpg', width: 16384 },
  // Level 3 (32k) of the Moon, and all of Mars (32k, from USGS's MDIM 2.1), come from tools/tiles/build-big.mjs.
  { name: 'moon', file: 'moon_16k.jpg', width: 16384, finest: 32768 },
  { name: 'pluto', file: 'pluto_16k.jpg', width: 16384 },
  { name: 'earth_clouds', file: 'earth_clouds.jpg', width: 8192, grey: true },
  { name: 'mercury', file: 'mercury.jpg', width: 8192 },
  { name: 'mars', file: 'mars.jpg', width: 8192, finest: 32768, big: true },
  { name: 'io', file: 'io.jpg', width: 8192 },
  { name: 'europa', file: 'europa.jpg', width: 8192 },
  { name: 'ganymede', file: 'ganymede.jpg', width: 8192 },
  { name: 'callisto', file: 'callisto.jpg', width: 8192 },
  { name: 'charon', file: 'charon.jpg', width: 8192 },
];

const ARGS = process.argv.slice(2);
const KTX = ARGS.includes('--ktx') || ARGS.includes('--ktx-only'), KTX_ONLY = ARGS.includes('--ktx-only');
const KTX_BIN = process.env.KTX_BIN ?? new URL('../ktx/bin/ktx', import.meta.url).pathname;
const KTX_ENV = { ...process.env, DYLD_LIBRARY_PATH: join(dirname(dirname(KTX_BIN)), 'lib') };
/** UASTC, rate-distortion tuned (lambda 2: about 42 dB against its input, files about 2.6 times the JPEG's), zstd. */
const UASTC = ['--encode', 'uastc', '--uastc-quality', '2', '--uastc-rdo', '--uastc-rdo-l', '2', '--zstd', '18'];
const ETC1S = ['--encode', 'basis-lz', '--clevel', '2', '--qlevel', '255'];
/** Untiled whole maps given a compressed copy (4k: seen close). */
const FULL_KTX = ['venus', 'jupiter', 'saturn', 'titan', 'sun'];

const magick = (args) => execFileSync(MAGICK, [...LIMITS, ...args], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, MAGICK_TEMPORARY_PATH: WORK } });

/** Run jobs (argument lists for magick), n at a time. */
async function pool(jobs, n = 4) {
  let i = 0;
  const run = (bin, args, env) => new Promise((ok, no) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'inherit'], env });
    p.on('exit', (c) => (c === 0 ? ok() : no(new Error(`${bin} ${args.join(' ')}: ${c}`))));
  });
  const one = async () => {
    while (i < jobs.length) {
      const job = jobs[i++];
      // A job is magick's arguments, or a list of steps [bin, args, env] run in turn.
      if (typeof job[0] === 'string') await run(MAGICK, job);
      else for (const [bin, args, env] of job) await run(bin, args, env);
    }
  };
  await Promise.all(Array.from({ length: n }, one));
}

const sizeOf = (dir) => readdirSync(dir).reduce((n, f) => {
  const p = join(dir, f), s = statSync(p);
  return n + (s.isDirectory() ? sizeOf(p) : s.size);
}, 0);

/** ktx create steps for a PNG made by magick from `magickArgs` (flipped north-south), into `out`, then the PNG removed. */
function ktxSteps(magickArgs, out, encode, { grey = false, mips = false } = {}) {
  const png = join(WORK, out.replace(/[\/]/g, '_') + '.png');
  const fmt = grey ? ['--format', 'R8G8B8_UNORM', '--assign-tf', 'linear'] : ['--format', 'R8G8B8_SRGB', '--assign-tf', 'srgb'];
  return [
    [MAGICK, [...LIMITS, ...magickArgs, '-flip', '-type', 'TrueColor', '-depth', '8', png]],
    [KTX_BIN, ['create', ...fmt, ...encode, ...(mips ? ['--generate-mipmap'] : []), '--threads', '2', png, out], KTX_ENV],
    ['/bin/rm', ['-f', png]],
  ];
}

async function build(src) {
  const dir = join(OUT, src.name);
  if (src.big) {
    console.log(`${src.name}: made by tools/tiles/build-big.mjs (from the USGS mosaic), skipped here`);
    return sizeOf(dir);
  }
  if (!KTX_ONLY) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  mkdirSync(WORK, { recursive: true });
  const file = join(TEX, src.file);
  const H = src.width / 2;
  const colour = src.grey ? ['-colorspace', 'Gray'] : [];
  if (!KTX_ONLY) magick([file, '-resize', `${BASE_W}x${BASE_W / 2}!`, ...colour, '-quality', String(QUALITY), join(dir, 'base.jpg')]);
  if (KTX) await pool([ktxSteps([file, '-resize', `${BASE_W}x${BASE_W / 2}!`, ...colour], join(dir, 'base.ktx2'), UASTC, { grey: src.grey, mips: true })], 1);
  const levels = [];
  for (let w = 8192, l = 1; w <= src.width; w *= 2, l++) {
    const h = w / 2, nx = w / TILE, ny = h / TILE;
    levels.push({ w, h, nx, ny });
    const padded = join(WORK, `${src.name}_L${l}.mpc`);
    // Padded by PAD: wrapped east-west, the edge rows repeated north and south.
    magick([file, ...(w === src.width ? [] : ['-resize', `${w}x${h}!`]),
      '-virtual-pixel', 'tile', '-set', 'option:distort:viewport', `${w + 2 * PAD}x${h}-${PAD}+0`, '-filter', 'point', '-distort', 'SRT', '0', '+repage',
      '-virtual-pixel', 'edge', '-set', 'option:distort:viewport', `${w + 2 * PAD}x${h + 2 * PAD}+0-${PAD}`, '-distort', 'SRT', '0', '+repage',
      ...colour, padded]);
    mkdirSync(join(dir, `L${l}`), { recursive: true });
    const jobs = [];
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const crop = [padded, '-crop', `${TILE + 2 * PAD}x${TILE + 2 * PAD}+${x * TILE}+${y * TILE}`, '+repage'];
      if (!KTX_ONLY) jobs.push([...LIMITS, ...crop, '-quality', String(QUALITY), join(dir, `L${l}`, `${x}_${y}.jpg`)]);
      if (KTX) jobs.push(ktxSteps(crop, join(dir, `L${l}`, `${x}_${y}.ktx2`), UASTC, { grey: src.grey }));
    }
    await pool(jobs);
    rmSync(padded, { force: true });
    rmSync(padded.replace(/\.mpc$/, '.cache'), { force: true });
  }
  void H;
  writeInfo(src);
  return sizeOf(dir);
}

/** tiles/<name>/info.json, saying whether KTX2 tiles are there (all of them): main.ts and render/planettiles.ts read it. */
function writeInfo(src) {
  const dir = join(OUT, src.name);
  const levels = [];
  const finest = src.finest ?? src.width;
  for (let w = 8192; w <= finest; w *= 2) levels.push({ w, h: w / 2, nx: w / TILE, ny: w / 2 / TILE });
  const source = src.name === 'mars' ? 'Mars_Viking_MDIM21_ClrMosaic_global_232m.tif with mars.jpg colour (build-big.mjs)'
    : src.finest ? `${src.file} (level ${levels.length} with LROC WAC detail, build-big.mjs)` : src.file;
  const info = { name: src.name, source, width: finest, height: finest / 2, tile: TILE, pad: PAD, base: { w: BASE_W, h: BASE_W / 2, file: 'base.jpg' }, levels };
  const all = levels.every((lv, i) => {
    for (let y = 0; y < lv.ny; y++) for (let x = 0; x < lv.nx; x++) if (!existsSync(join(dir, `L${i + 1}`, `${x}_${y}.ktx2`))) return false;
    return true;
  });
  if (all) info.ktx = true;
  writeFileSync(join(dir, 'info.json'), JSON.stringify(info, null, 1) + '\n');
}

/** textures/ktx.json: the KTX2 files there are (small maps, whole maps, tiled globes' bases). */
function writeList() {
  const lo = readdirSync(join(TEX, 'lo')).filter((f) => f.endsWith('.ktx2')).map((f) => f.slice(0, -5));
  const full = FULL_KTX.filter((n) => existsSync(join(TEX, `${n}.ktx2`)));
  const tiles = SOURCES.map((s) => s.name).filter((n) => existsSync(join(OUT, n, 'base.ktx2')));
  writeFileSync(join(TEX, 'ktx.json'), JSON.stringify({ lo, full, tiles }, null, 1) + '\n');
}

if (ARGS.includes('--info')) {
  // Only the lists, from the files there now (after some were moved out or put back).
  for (const s of SOURCES) if (existsSync(join(OUT, s.name))) writeInfo(s);
  writeList();
  process.exit(0);
}

const want = ARGS.filter((a) => !a.startsWith('--'));
let total = 0, sources = 0;
for (const s of SOURCES) {
  if (want.length && !want.includes(s.name)) continue;
  const t0 = Date.now();
  const bytes = await build(s);
  total += bytes;
  sources += statSync(join(TEX, s.file)).size;
  console.log(`${s.name.padEnd(13)} ${(bytes / 1048576).toFixed(1).padStart(6)} MB (source ${(statSync(join(TEX, s.file)).size / 1048576).toFixed(1)} MB) ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
console.log(`tiles ${(total / 1048576).toFixed(1)} MB, sources ${(sources / 1048576).toFixed(1)} MB`);

if (KTX && !want.length) {
  // The small maps (ETC1S) and the 4k whole maps of untiled globes (UASTC), with mips; then the list main.ts reads.
  const lo = readdirSync(join(TEX, 'lo')).filter((f) => f.endsWith('.jpg')).map((f) => f.slice(0, -4));
  const grey = (n) => n === 'earth_clouds';
  await pool([
    ...lo.map((n) => ktxSteps([join(TEX, 'lo', `${n}.jpg`)], join(TEX, 'lo', `${n}.ktx2`), ETC1S, { grey: grey(n), mips: true })),
    ...FULL_KTX.map((n) => ktxSteps([join(TEX, `${n}.jpg`), '-resize', '4096x2048!'], join(TEX, `${n}.ktx2`), UASTC, { mips: true })),
  ]);
  writeList();
  const kb = (f) => statSync(f).size;
  const loMB = lo.reduce((n, x) => n + kb(join(TEX, 'lo', `${x}.ktx2`)), 0) / 1048576, fullMB = FULL_KTX.reduce((n, x) => n + kb(join(TEX, `${x}.ktx2`)), 0) / 1048576;
  console.log(`ktx: small maps ${loMB.toFixed(1)} MB, whole 4k maps ${fullMB.toFixed(1)} MB`);
}
