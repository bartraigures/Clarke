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
// Output: public/textures/tiles/<name>/{info.json, base.jpg, L<level>/<x>_<y>.jpg},
// level 1 the coarsest (8k), x east from longitude -180 (the map's left edge),
// y down from the north edge.
//
// Uses ImageMagick (`magick`, as tools/make_pluto.sh): MAGICK env to point elsewhere.
//   node tools/tiles/build.mjs [name ...]      (default: all)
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
  { name: 'moon', file: 'moon_16k.jpg', width: 16384 },
  { name: 'pluto', file: 'pluto_16k.jpg', width: 16384 },
  { name: 'earth_clouds', file: 'earth_clouds.jpg', width: 8192, grey: true },
  { name: 'mercury', file: 'mercury.jpg', width: 8192 },
  { name: 'mars', file: 'mars.jpg', width: 8192 },
  { name: 'io', file: 'io.jpg', width: 8192 },
  { name: 'europa', file: 'europa.jpg', width: 8192 },
  { name: 'ganymede', file: 'ganymede.jpg', width: 8192 },
  { name: 'callisto', file: 'callisto.jpg', width: 8192 },
  { name: 'charon', file: 'charon.jpg', width: 8192 },
];

const magick = (args) => execFileSync(MAGICK, [...LIMITS, ...args], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, MAGICK_TEMPORARY_PATH: WORK } });

/** Run jobs (argument lists for magick), n at a time. */
async function pool(jobs, n = 4) {
  let i = 0;
  const one = async () => {
    while (i < jobs.length) {
      const args = jobs[i++];
      await new Promise((ok, no) => {
        const p = spawn(MAGICK, args, { stdio: ['ignore', 'ignore', 'inherit'] });
        p.on('exit', (c) => (c === 0 ? ok() : no(new Error(`magick ${args.join(' ')}: ${c}`))));
      });
    }
  };
  await Promise.all(Array.from({ length: n }, one));
}

const sizeOf = (dir) => readdirSync(dir).reduce((n, f) => {
  const p = join(dir, f), s = statSync(p);
  return n + (s.isDirectory() ? sizeOf(p) : s.size);
}, 0);

async function build(src) {
  const dir = join(OUT, src.name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  mkdirSync(WORK, { recursive: true });
  const file = join(TEX, src.file);
  const H = src.width / 2;
  const colour = src.grey ? ['-colorspace', 'Gray'] : [];
  magick([file, '-resize', `${BASE_W}x${BASE_W / 2}!`, ...colour, '-quality', String(QUALITY), join(dir, 'base.jpg')]);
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
    mkdirSync(join(dir, `L${l}`));
    const jobs = [];
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      jobs.push([...LIMITS, padded, '-crop', `${TILE + 2 * PAD}x${TILE + 2 * PAD}+${x * TILE}+${y * TILE}`, '+repage', '-quality', String(QUALITY), join(dir, `L${l}`, `${x}_${y}.jpg`)]);
    }
    await pool(jobs);
    rmSync(padded, { force: true });
    rmSync(padded.replace(/\.mpc$/, '.cache'), { force: true });
  }
  void H;
  const info = { name: src.name, source: src.file, width: src.width, height: src.width / 2, tile: TILE, pad: PAD, base: { w: BASE_W, h: BASE_W / 2, file: 'base.jpg' }, levels };
  writeFileSync(join(dir, 'info.json'), JSON.stringify(info, null, 1) + '\n');
  return sizeOf(dir);
}

const want = process.argv.slice(2);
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
