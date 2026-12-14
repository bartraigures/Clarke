#!/usr/bin/env node
// Sharper Mars and Moon tiles from the big USGS mosaics (companion of build.mjs;
// same tile layout: 1024 x 1024 tiles stored 1032 x 1032 with a 4 px border,
// wrapped east-west, edge rows repeated at the poles; L<level>/<x>_<y>.jpg,
// level 1 the 8k one; info.json written by `build.mjs --info`).
//
//   node tools/tiles/build-big.mjs [mars] [moon]          (default: both)
//
// Sources (public domain, never copied into the repository; data-src/ is untracked):
//   MARS_SRC  data-src/maps-mars/Mars_Viking_MDIM21_ClrMosaic_global_232m.tif
//             92160 x 46080 RGB, simple cylindrical, left edge 180 W, centre 0
//   MOON_SRC  data-src/maps-moon/Lunar_LRO_LROC-WAC_Mosaic_global_100m_June2013.tif
//             109164 x 54582 grey, simple cylindrical, left edge 180 W, centre 0
// (both checked with tiffinfo: GeoTIFF tie point x = -pi R; the game's maps
// start at 180 W too, and phase correlation at 4096 wide finds them in line).
// Defaults look in the main checkout's data-src (DATA_SRC to point elsewhere).
//
// Uses libvips (VIPS, default /opt/homebrew/bin/vips; it streams, peak about
// 0.6 GB) for every resample, and node for the arithmetic, in strips of rows
// read straight from vips's uncompressed .v files (pixels from byte 64).
// Scratch (about 15 GB, removed at the end unless --keep): TILE_WORK, default
// $TMPDIR/space-tiles-big. JPEG quality: --q=84 (default).
//
// MARS. MDIM 2.1's colour is brownish grey with bluish dark sands and a frosted
// Hellas, far from the game's orange mars.jpg, and its fine relief is strongly
// sun-shaded. A global colour match cannot make it look like today's Mars, so:
//   result = up(old mars.jpg at 2048 wide) x detail,
//   detail = 1 + 0.6 (B/A - 1) + 0.85 (L/B - 1), held to 0.45..1.8,
// where L is MDIM's luminance at 32k, B the same shrunk to 8192 and back up,
// A shrunk to 2048 and back up. So everything coarser than about 20 km keeps
// today's colours (from orbit Mars looks as before; the frost in Hellas and
// MDIM's blue-grey do not come in), and the finer detail is MDIM's, in grey.
// The 2048-8192 band (features 3-20 km, which the MOLA normal map also shades)
// is at 0.6 so its baked shading is not doubled in full. MDIM is tied to MOLA,
// so it lies on mars_normal / mars_height (checked: shift 0 at 4096 wide; the
// old mars.jpg was about 1 px off there, ~5 km); the old colour enters only
// above 20 km, where that offset hardly shows. Levels 8k, 16k and 32k, and a
// new 4096 base (base.jpg, and base.ktx2 if the KTX encoder is there:
// KTX_BIN or tools/ktx/bin/ktx) from the result, so the base and the tiles agree.
//
// MOON. The game lights the Moon itself (moon_normal, height map), and its
// map (moon_16k.jpg, the CGI Moon Kit's albedo, softer than 16k really) has
// no shading. The WAC mosaic is shaded (sun about 60 deg from vertical), so
// plain WAC tiles would double-shade every crater and darken the Moon's tone.
// Instead only the band moon_16k does not have is taken from the WAC:
//   L3 (32k) = up(moon_16k) x (1 + 0.7 (W/W16 - 1)), held to 0.55..1.6,
// W the WAC at 32k, W16 the same shrunk to 16384 and back up. Craters wider
// than about 1.3 km (which the normal map and today's tiles already show) get
// nothing from the WAC; below that the game has no relief of its own, and the
// WAC's shading there, at 0.7, is what makes small craters read at all. Its sun
// is fixed (it does not follow the game's), the reason for the 0.7.
// The colour and tone are moon_16k's exactly (the detail averages to 1).
// L1, L2 and the base stay as build.mjs makes them from moon_16k; this adds L3.
//
// Where a source has no data (0) the detail is 1.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, openSync, readSync, writeSync, closeSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEX = join(ROOT, 'public', 'textures');
const OUT = join(TEX, 'tiles');
const VIPS = process.env.VIPS ?? '/opt/homebrew/bin/vips';
const DATA = process.env.DATA_SRC ?? join(ROOT, 'data-src');
const MARS_SRC = process.env.MARS_SRC ?? join(DATA, 'maps-mars', 'Mars_Viking_MDIM21_ClrMosaic_global_232m.tif');
const MOON_SRC = process.env.MOON_SRC ?? join(DATA, 'maps-moon', 'Lunar_LRO_LROC-WAC_Mosaic_global_100m_June2013.tif');
const WORK = process.env.TILE_WORK ?? join(tmpdir(), 'space-tiles-big');
const KTX_BIN = process.env.KTX_BIN ?? new URL('../ktx/bin/ktx', import.meta.url).pathname;
const KTX_ENV = { ...process.env, DYLD_LIBRARY_PATH: join(dirname(dirname(KTX_BIN)), 'lib') };
/** As build.mjs: UASTC, RDO, zstd, for the base (with mips). */
const UASTC = ['--encode', 'uastc', '--uastc-quality', '2', '--uastc-rdo', '--uastc-rdo-l', '2', '--zstd', '18'];

const ARGS = process.argv.slice(2);
const Q = Number((ARGS.find((a) => a.startsWith('--q=')) ?? '--q=84').slice(4));
const KEEP = ARGS.includes('--keep');
const TILE = 1024, PAD = 4, W = 32768, H = 16384, BASE_W = 4096;

/** The tuning (see the notes above). */
export const MARS = { colourFrom: 2048, mid: 8192, gMid: 0.6, gFine: 0.85, lo: 0.45, hi: 1.8 };
export const MOON = { from: 16384, g: 0.7, lo: 0.55, hi: 1.6 };

const env = { ...process.env, VIPS_CONCURRENCY: process.env.VIPS_CONCURRENCY ?? '2' };
const vips = (...a) => execFileSync(VIPS, a.map(String), { stdio: ['ignore', 'ignore', 'inherit'], env });
const w = (n) => join(WORK, n);
const t0 = Date.now();
const log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(5)} s  ${s}`);
/** vips writes a file only if it is not there yet (scratch kept between runs with --keep). */
const once = (file, ...a) => { if (!existsSync(file)) vips(...a); return file; };

/** Rows y0..y1 of a .v file of `bands` x `bytes` a sample, `width` wide (pixels from byte 64). */
function rows(fd, width, bands, bytes, y0, y1) {
  const n = (y1 - y0) * width * bands * bytes;
  const buf = Buffer.allocUnsafe(n);
  let got = 0;
  while (got < n) got += readSync(fd, buf, got, n - got, 64 + y0 * width * bands * bytes + got);
  return bytes === 4 ? new Float32Array(buf.buffer, buf.byteOffset, n / 4) : new Uint8Array(buf.buffer, buf.byteOffset, n);
}

/** Per strip of rows: inputs [file, bands, bytes], `px(i, ins, out)` fills the output (uchar, `outBands`). Writes a .v (sRGB). */
function combine(inputs, outBands, outFile, px) {
  const raw = outFile.replace(/\.v$/, '.raw');
  const fds = inputs.map(([f]) => openSync(f, 'r'));
  const out = openSync(raw, 'w');
  const STRIP = 256;
  for (let y = 0; y < H; y += STRIP) {
    const y1 = Math.min(H, y + STRIP);
    const ins = inputs.map(([, bands, bytes], k) => rows(fds[k], W, bands, bytes, y, y1));
    const o = new Uint8Array((y1 - y) * W * outBands);
    const n = (y1 - y) * W;
    for (let i = 0; i < n; i++) px(i, ins, o);
    writeSync(out, o);
  }
  fds.forEach((f) => closeSync(f));
  closeSync(out);
  vips('rawload', raw, outFile + '.tmp.v', W, H, outBands);
  vips('copy', outFile + '.tmp.v', outFile, '--interpretation', outBands === 3 ? 'srgb' : 'b-w');
  rmSync(raw); rmSync(outFile + '.tmp.v');
  return outFile;
}

/** Run argument lists for vips, n at a time. */
async function pool(jobs, n = 4) {
  let i = 0;
  const one = async () => {
    while (i < jobs.length) {
      const a = jobs[i++];
      await new Promise((ok, no) => {
        const p = spawn(VIPS, a, { stdio: ['ignore', 'ignore', 'inherit'], env });
        p.on('exit', (c) => (c === 0 ? ok() : no(new Error(`vips ${a.join(' ')}: ${c}`))));
      });
    }
  };
  await Promise.all(Array.from({ length: n }, one));
}

const sizeOf = (dir) => readdirSync(dir).reduce((n, f) => {
  const p = join(dir, f), s = statSync(p);
  return n + (s.isDirectory() ? sizeOf(p) : s.size);
}, 0);

/** One level (`lw` wide, number `l` from 1 at 8k) of the 32k picture `full` cut into padded tiles, as build.mjs cuts them. */
async function cutLevel(name, full, lw, l) {
  const lh = lw / 2, nx = lw / TILE, ny = lh / TILE;
  const lv = lw === W ? full : once(w(`${name}_${lw}.v`), 'resize', full, w(`${name}_${lw}.v`), lw / W);
  // Padded by PAD: wrapped east-west (the image repeated), the edge rows repeated north and south.
  vips('embed', lv, w(`${name}_p1.v`), PAD, 0, lw + 2 * PAD, lh, '--extend', 'repeat');
  vips('embed', w(`${name}_p1.v`), w(`${name}_pad.v`), 0, PAD, lw + 2 * PAD, lh + 2 * PAD, '--extend', 'copy');
  rmSync(w(`${name}_p1.v`));
  const dir = join(OUT, name, `L${l}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const jobs = [];
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    jobs.push(['extract_area', w(`${name}_pad.v`), `${join(dir, `${x}_${y}.jpg`)}[Q=${Q},optimize_coding,keep=none]`, String(x * TILE), String(y * TILE), String(TILE + 2 * PAD), String(TILE + 2 * PAD)]);
  }
  await pool(jobs);
  rmSync(w(`${name}_pad.v`));
  if (lv !== full && !KEEP) rmSync(lv);
  const mb = sizeOf(dir) / 1048576;
  log(`${name} L${l} (${lw}): ${nx * ny} tiles, ${mb.toFixed(1)} MB`);
  return mb;
}

/** The source shrunk to 32768 x 16384 (vips streams it: about 40 s for Mars, peak 0.6 GB). */
const src32 = (name, src) => {
  const s = vipsHeader(src);
  return once(w(`${name}_src32.v`), 'resize', src, w(`${name}_src32.v`), W / s.w, '--vscale', H / s.h);
};
function vipsHeader(f) {
  const out = execFileSync(VIPS.replace(/vips$/, 'vipsheader'), ['-f', 'width', f]).toString().trim();
  const out2 = execFileSync(VIPS.replace(/vips$/, 'vipsheader'), ['-f', 'height', f]).toString().trim();
  return { w: Number(out), h: Number(out2) };
}

async function mars() {
  log('mars: MDIM 2.1 to 32k');
  const S = src32('mars', MARS_SRC);
  const L = once(w('mars_L.v'), 'colourspace', S, w('mars_L.v'), 'b-w');
  const Lf = once(w('mars_Lf.v'), 'cast', L, w('mars_Lf.v'), 'float');
  once(w('mars_Lmid.v'), 'resize', Lf, w('mars_Lmid.v'), MARS.mid / W);
  once(w('mars_Lcol.v'), 'resize', Lf, w('mars_Lcol.v'), MARS.colourFrom / W);
  const B = once(w('mars_B.v'), 'resize', w('mars_Lmid.v'), w('mars_B.v'), W / MARS.mid, '--kernel', 'cubic');
  const A = once(w('mars_A.v'), 'resize', w('mars_Lcol.v'), w('mars_A.v'), W / MARS.colourFrom, '--kernel', 'cubic');
  if (!KEEP) rmSync(Lf);
  once(w('mars_old_f.v'), 'cast', join(TEX, 'mars.jpg'), w('mars_old_f.v'), 'float');
  once(w('mars_old_col.v'), 'resize', w('mars_old_f.v'), w('mars_old_col.v'), MARS.colourFrom / 8192);
  const O = once(w('mars_O.v'), 'resize', w('mars_old_col.v'), w('mars_O.v'), W / MARS.colourFrom, '--kernel', 'cubic');
  log('mars: combining');
  const { gMid, gFine, lo, hi } = MARS;
  const R = existsSync(w('mars_result.v')) ? w('mars_result.v') : combine([[L, 1, 1], [B, 1, 4], [A, 1, 4], [O, 3, 4]], 3, w('mars_result.v'), (i, [l, b, a, o], out) => {
    let d = 1;
    if (l[i] > 0) {
      const bb = Math.max(1, b[i] + 1), aa = Math.max(1, a[i] + 1);
      d = 1 + gMid * (bb / aa - 1) + gFine * ((l[i] + 1) / bb - 1);
      d = d < lo ? lo : d > hi ? hi : d;
    }
    for (let c = 0; c < 3; c++) {
      const v = o[3 * i + c] * d;
      out[3 * i + c] = v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
    }
  });
  for (const f of [B, A, O, L]) if (!KEEP) rmSync(f, { force: true });
  let total = 0;
  for (const [lw, l] of [[8192, 1], [16384, 2], [32768, 3]]) total += await cutLevel('mars', R, lw, l);
  // The base, from the result (so base and tiles agree), and its KTX2 copy (flipped north-south: see build.mjs).
  vips('resize', R, w('mars_base.v'), BASE_W / W);
  vips('jpegsave', w('mars_base.v'), join(OUT, 'mars', 'base.jpg'), '--Q', 90, '--optimize-coding', '--keep', 'none');
  if (existsSync(KTX_BIN)) {
    vips('flip', w('mars_base.v'), w('mars_base_flip.png'), 'vertical');
    execFileSync(KTX_BIN, ['create', '--format', 'R8G8B8_SRGB', '--assign-tf', 'srgb', ...UASTC, '--generate-mipmap', '--threads', '2', w('mars_base_flip.png'), join(OUT, 'mars', 'base.ktx2')], { stdio: ['ignore', 'ignore', 'inherit'], env: KTX_ENV });
    rmSync(w('mars_base_flip.png'));
  } else log(`mars: no KTX encoder at ${KTX_BIN}: base.ktx2 not remade (it is now out of step with base.jpg)`);
  rmSync(w('mars_base.v'));
  if (!KEEP) for (const f of [S, R]) rmSync(f, { force: true });
  log(`mars: ${total.toFixed(1)} MB of tiles`);
}

async function moon() {
  log('moon: LROC WAC to 32k');
  const S = src32('moon', MOON_SRC);
  const Sf = once(w('moon_Sf.v'), 'cast', S, w('moon_Sf.v'), 'float');
  once(w('moon_S16.v'), 'resize', Sf, w('moon_S16.v'), MOON.from / W);
  const B = once(w('moon_B.v'), 'resize', w('moon_S16.v'), w('moon_B.v'), W / MOON.from, '--kernel', 'cubic');
  if (!KEEP) rmSync(Sf);
  const O = once(w('moon_O.v'), 'resize', join(TEX, 'moon_16k.jpg'), w('moon_O.v'), W / 16384, '--kernel', 'cubic');
  log('moon: combining');
  const { g, lo, hi } = MOON;
  const R = existsSync(w('moon_result.v')) ? w('moon_result.v') : combine([[S, 1, 1], [B, 1, 4], [O, 3, 1]], 3, w('moon_result.v'), (i, [s, b, o], out) => {
    let d = 1;
    if (s[i] > 0) {
      d = 1 + g * ((s[i] + 1) / Math.max(1, b[i] + 1) - 1);
      d = d < lo ? lo : d > hi ? hi : d;
    }
    for (let c = 0; c < 3; c++) {
      const v = o[3 * i + c] * d;
      out[3 * i + c] = v >= 255 ? 255 : Math.round(v);
    }
  });
  for (const f of [B, O]) if (!KEEP) rmSync(f, { force: true });
  const mb = await cutLevel('moon', R, 32768, 3);
  if (!KEEP) for (const f of [S, R]) rmSync(f, { force: true });
  log(`moon: L3 ${mb.toFixed(1)} MB`);
}

mkdirSync(WORK, { recursive: true });
const want = ARGS.filter((a) => !a.startsWith('--'));
if (!want.length || want.includes('mars')) await mars();
if (!want.length || want.includes('moon')) await moon();
// info.json (levels to 32k: build.mjs SOURCES) and ktx.json.
execFileSync(process.execPath, [join(ROOT, 'tools', 'tiles', 'build.mjs'), '--info'], { stdio: 'inherit' });
