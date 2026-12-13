// Builds Titan's measured relief, its geomorphological units and its seas for
// the game, from two published datasets (not in git; ~30 MB together):
//
//   topo/topo_4PPD_interp.cub   Corlies et al. (2017), "Titan's topography and shape at the end
//   topo/topo_4PPD.cub          of the Cassini mission", GRL 44; dataset: P. Corlies (2017),
//                               SAR-Topo Derived Digital Topographic Models of Saturn's Moon
//                               Titan, Cornell eCommons, DOI 10.7298/m4dv-gv95 (CC0).
//                               ISIS cubes, 1440 x 720 (4 px/deg), 32-bit float LSB, tiled
//                               480 x 360, equirectangular, planetocentric, longitude
//                               POSITIVE EAST, -180..180 (the label says so: this script checks
//                               it), metres over a 2575 km sphere. "_interp" fills the whole
//                               globe by interpolation; the other holds only the pixels Cassini
//                               measured (SAR-topo and altimetry tracks).
//   lopes2020/*.shp             Lopes et al. (2020), "A global geomorphologic map of Saturn's
//                               moon Titan", Nature Astronomy 4; dataset: Mendeley Data,
//                               DOI 10.17632/f6jrtyfp66.2 (CC BY 4.0). Polygon shapefiles in
//                               geographic degrees, -180..180, east positive (checked below on
//                               the seas: Kraken Mare's polygon lies at 20..87 E). Six units:
//                               Basins (code Ba: the paper's "lakes" unit, filled seas and lakes
//                               AND empty basins), Craters, Dunes, Labyrinth, Mountains
//                               (hummocky/mountainous), Plains.
//
// Run with the folder holding topo/ and lopes2020/:
//   node tools/titan/build.mjs [data-src/titan]
//
// Writes, in the Moon's and Mars's conventions (src/sim/surface.ts HeightMap):
//
//   public/textures/titan_height.json/.bin  2880 x 1440 little-endian uint16, row 0 at the north
//                                           pole, column 0 at longitude -180 (east positive);
//                                           radius = base + scale * sample. Bilinear from the
//                                           4 px/deg interpolated grid; every sea and lake held
//                                           flat at its level and the land round it raised just
//                                           above it (see SEAS).
//   public/textures/titan_normal.jpg        the same layout, tangent-space normals (R east,
//                                           G north, B up), true slopes.
//   public/data/titan_units.json/.bin       the units at 16 px/deg (5760 x 2880, the same
//                                           layout), one byte a cell, zlib-deflated: see
//                                           src/sim/liquid.ts UnitMap for the codes.
//
// SEAS: which "Basins" hold liquid. Lopes's unit covers 1.5% of Titan, 1341 separate basins
// at this resolution. Decided here, from where they are and from the measured heights:
//   * none below 50 deg of latitude: the equatorial and mid-latitude basins (Hotei, 150,000
//     km^2 at 24 S 78 W; those round Tui Regio) are dry: no liquid stands at low latitude;
//   * the north polar ones (north of 50 N) are filled: Kraken, Ligeia and Punga Maria and the
//     lakes round them (most northern lakes are filled; 4 px/deg relief cannot tell the empty
//     few from the rest);
//   * a south polar one is filled only where the measured heights inside it are flat (at least
//     10 measured pixels, spread under 45 m): Ontario Lacus (19 m); the large south polar
//     basins (spread 100-170 m, the old dry sea floors) stay dry.
// Each filled basin's level: Kraken, Ligeia and Punga stand on one level (as Cassini found),
// the median of their measured pixels (-1085 m); any other basin whose own measured median
// is within 40 m of it joins that level; the rest each have their own measured median (or the
// interpolated one where none was measured), rounded to 10 m (the unit map stores levels so).
// Heights are put on the game's mean sphere (src/sim/sol.ts Titan, 2574.7 km): radius = R + topo.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const src = path.resolve(process.argv[2] ?? path.join(root, 'data-src/titan'));
const outTex = path.join(root, 'public/textures');
const outData = path.join(root, 'public/data');

const R = 2574700; // src/sim/sol.ts Titan radius, m
const TW = 1440, TH = 720; // topography source (4 px/deg)
const W = 2880, H = 1440; // height map (the Moon's size)
const UW = 5760, UH = 2880; // unit map (16 px/deg)
const SCALE = 0.05; // m a step: Titan's relief spans only ~2.6 km
const BASE = R - 1800; // lowest point is -1764 m; uint16 at 0.05 m reaches R + 1477 m (highest +820)
// Unit codes (src/sim/liquid.ts UNIT_NAMES): land 0..6, liquid LIQUID_CODE + (level - LEVEL_BASE) / LEVEL_STEP.
const UNITS = ['unmapped', 'plains', 'dunes', 'mountains', 'labyrinth', 'craters', 'basin'];
const LIQUID_CODE = 64, LEVEL_BASE = -1500, LEVEL_STEP = 10;
// The land within TAPER height pixels of a sea eases down to its shore (see the height map).
const TAPER = 6;
// The shore field: signed distance to the nearest coast of open liquid at each unit cell, SHORE_STEP m a step,
// int8 (negative on the liquid), clamped at +-127 steps (5 km).
const SHORE_STEP = 40;

// ---------------------------------------------------------------- topography
function readCube(file) {
  const buf = fs.readFileSync(file);
  const label = buf.subarray(0, 65536).toString('latin1');
  const want = {
    StartByte: '65537', Format: 'Tile', TileSamples: '480', TileLines: '360', Samples: '1440', Lines: '720', Bands: '1',
    Type: 'Real', ByteOrder: 'Lsb', Base: '0.0', Multiplier: '1.0', ProjectionName: 'Equirectangular', LatitudeType: 'Planetocentric',
    LongitudeDirection: 'PositiveEast', LongitudeDomain: '180', MinimumLongitude: '-180.0', MaximumLongitude: '180.0', Scale: '4.0 <pixels/degree>',
    EquatorialRadius: '2575000.0 <meters>',
  };
  for (const [k, v] of Object.entries(want)) {
    const m = label.match(new RegExp(`^\\s*${k}\\s*=\\s*(.+?)\\s*$`, 'm'));
    if (!m || m[1] !== v) throw new Error(`${path.basename(file)} label: ${k} is ${m?.[1]}, expected ${v}`);
  }
  // The label's upper-left corner sits half a pixel inside -180 / +90 (-8083983 m, 4039182 m on a
  // 2575 km sphere): 0.125 deg, 5.6 km. Read as the usual grid (pixel c centred on -180 + (c + 0.5) / 4);
  // the half-pixel is under the data's own resolution.
  const a = new Float32Array(TW * TH);
  let off = 65536;
  for (let ty = 0; ty < TH / 360; ty++) for (let tx = 0; tx < TW / 480; tx++) {
    for (let l = 0; l < 360; l++) for (let s = 0; s < 480; s++) {
      const v = buf.readFloatLE(off);
      off += 4;
      a[(ty * 360 + l) * TW + tx * 480 + s] = v < -1e30 || !Number.isFinite(v) ? NaN : v; // ISIS NULL
    }
  }
  return a;
}
const topoI = readCube(path.join(src, 'topo/topo_4PPD_interp.cub'));
const topoM = readCube(path.join(src, 'topo/topo_4PPD.cub'));
{
  let lo = Infinity, hi = -Infinity, wm = 0, wt = 0;
  for (let y = 0; y < TH; y++) {
    const w = Math.cos(((90 - ((y + 0.5) * 180) / TH) * Math.PI) / 180);
    for (let x = 0; x < TW; x++) {
      const v = topoI[y * TW + x];
      if (!(v === v)) throw new Error('the interpolated cube has a hole');
      lo = Math.min(lo, v); hi = Math.max(hi, v);
      wt += w;
      if (topoM[y * TW + x] === topoM[y * TW + x]) wm += w;
    }
  }
  console.log(`topography: ${lo.toFixed(0)} .. ${hi.toFixed(0)} m; measured over ${((100 * wm) / wt).toFixed(1)}% of the surface (the rest interpolated)`);
}
/** Bilinear in the topography grid at (lat, lon), degrees. */
function topoAt(a, lat, lon) {
  const X = ((((lon + 180) / 360) % 1) + 1) % 1 * TW - 0.5, Y = Math.max(0, Math.min(TH - 1, ((90 - lat) / 180) * TH - 0.5));
  const x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0;
  const xa = (x0 + TW) % TW, xb = (x0 + 1) % TW, ya = y0, yb = Math.min(TH - 1, y0 + 1);
  return (a[ya * TW + xa] * (1 - fx) + a[ya * TW + xb] * fx) * (1 - fy) + (a[yb * TW + xa] * (1 - fx) + a[yb * TW + xb] * fx) * fy;
}

// ---------------------------------------------------------------- units
/** Polygon(Z/M) shapefile: every record's rings as flat [lon, lat, ...] arrays. */
function readShp(file) {
  const b = fs.readFileSync(file);
  const type = b.readInt32LE(32);
  if (![5, 15, 25].includes(type)) throw new Error(`${path.basename(file)}: shape type ${type}, not a polygon`);
  const recs = [];
  for (let o = 100; o < b.length;) {
    const len = b.readInt32BE(o + 4) * 2, c = o + 8;
    if (b.readInt32LE(c) !== 0) {
      const np = b.readInt32LE(c + 36), npt = b.readInt32LE(c + 40);
      const parts = Array.from({ length: np }, (_, i) => b.readInt32LE(c + 44 + 4 * i));
      const p0 = c + 44 + 4 * np, rings = [];
      for (let i = 0; i < np; i++) {
        const s = parts[i], e = i + 1 < np ? parts[i + 1] : npt, r = new Float64Array((e - s) * 2);
        for (let k = s; k < e; k++) { r[2 * (k - s)] = b.readDoubleLE(p0 + 16 * k); r[2 * (k - s) + 1] = b.readDoubleLE(p0 + 16 * k + 8); }
        rings.push(r);
      }
      recs.push(rings);
    }
    o = c + len;
  }
  return recs;
}
/** Even-odd scanline fill of each record at the cell centres; cells already set keep their code (earlier layers win). */
function rasterise(recs, out, code) {
  for (const rings of recs) {
    const rows = new Map();
    for (const g of rings) {
      const n = g.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, x0 = g[2 * i], y0 = g[2 * i + 1], x1 = g[2 * j], y1 = g[2 * j + 1];
        if (y0 === y1) continue;
        const ya = Math.min(y0, y1), yb = Math.max(y0, y1);
        const r0 = Math.max(0, Math.ceil(((90 - yb) * UH) / 180 - 0.5)), r1 = Math.min(UH - 1, Math.floor(((90 - ya) * UH) / 180 - 0.5));
        for (let r = r0; r <= r1; r++) {
          const c = 90 - ((r + 0.5) * 180) / UH;
          if (c < ya || c >= yb) continue;
          let l = rows.get(r);
          if (!l) rows.set(r, (l = []));
          l.push(x0 + ((c - y0) * (x1 - x0)) / (y1 - y0));
        }
      }
    }
    for (const [r, xs] of rows) {
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, Math.ceil(((xs[k] + 180) * UW) / 360 - 0.5)), b = Math.min(UW - 1, Math.floor(((xs[k + 1] + 180) * UW) / 360 - 0.5));
        for (let x = a; x <= b; x++) if (out[r * UW + x] === 0) out[r * UW + x] = code;
      }
    }
  }
}
const units = new Uint8Array(UW * UH);
// Priority where polygons overlap: basins, craters, mountains, labyrinth, dunes, plains.
for (const [file, name] of [['Basins', 'basin'], ['Craters', 'craters'], ['Mountains', 'mountains'], ['Labyrinth', 'labyrinth'], ['Dunes', 'dunes'], ['Plains_3', 'plains']]) {
  rasterise(readShp(path.join(src, `lopes2020/${file}.shp`)), units, UNITS.indexOf(name));
}
const uLat = (y) => 90 - ((y + 0.5) * 180) / UH, uLon = (x) => -180 + ((x + 0.5) * 360) / UW;
{
  const area = new Array(UNITS.length).fill(0);
  let tot = 0;
  for (let y = 0; y < UH; y++) { const w = Math.cos((uLat(y) * Math.PI) / 180); for (let x = 0; x < UW; x++) { area[units[y * UW + x]] += w; tot += w; } }
  console.log('units, share of the surface:', UNITS.map((n, i) => `${n} ${((100 * area[i]) / tot).toFixed(2)}%`).join(', '));
}

// ---------------------------------------------------------------- seas
const BASIN = UNITS.indexOf('basin');
const comp = new Int32Array(UW * UH).fill(-1);
const comps = [];
for (let s = 0; s < UW * UH; s++) {
  if (units[s] !== BASIN || comp[s] >= 0) continue;
  const id = comps.length, stack = [s], cells = [];
  comp[s] = id;
  let wsum = 0, latSum = 0, lonMin = 999, lonMax = -999;
  const meas = [], interp = [];
  while (stack.length) {
    const p = stack.pop(), y = (p / UW) | 0, x = p % UW;
    cells.push(p);
    const la = uLat(y), lo = uLon(x), w = Math.cos((la * Math.PI) / 180);
    wsum += w; latSum += la * w; lonMin = Math.min(lonMin, lo); lonMax = Math.max(lonMax, lo);
    // The topography at the cells that fall on a topography pixel's centre (one in 4 x 4).
    if (x % 4 === 1 && y % 4 === 1) {
      const t = ((y - 1) / 4) * TW + (x - 1) / 4;
      if (topoM[t] === topoM[t]) meas.push(topoM[t]);
      interp.push(topoI[t]);
    }
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy;
      if (yy < 0 || yy >= UH) continue;
      const q = yy * UW + ((x + dx + UW) % UW);
      if (units[q] === BASIN && comp[q] < 0) { comp[q] = id; stack.push(q); }
    }
  }
  const km2 = wsum * ((Math.PI * 2575) / UH) * ((2 * Math.PI * 2575) / UW);
  comps.push({ id, cells, km2, lat: latSum / wsum, lonMin, lonMax, meas, interp });
}
const median = (a) => { const b = [...a].sort((p, q) => p - q); return b.length ? b[b.length >> 1] : NaN; };
const spread = (a) => { const m = a.reduce((p, q) => p + q, 0) / a.length; return Math.sqrt(a.reduce((p, q) => p + (q - m) ** 2, 0) / a.length); };
comps.sort((a, b) => b.km2 - a.km2);
// The three maria: the largest basins over 60 N.
const north = comps.filter((c) => c.lat > 60);
const maria = north.slice(0, 3);
const kraken = maria.find((c) => c.lonMin > 0 && c.lonMax < 100 && c.km2 > 300e3);
if (!kraken || kraken.lat < 60 || kraken.lat > 75) throw new Error('Kraken Mare is not where it should be (68 N, 20-90 E): check the longitude convention');
const SEA_LEVEL = Math.round(median(maria.flatMap((c) => c.meas)) / LEVEL_STEP) * LEVEL_STEP;
console.log(`maria: ${maria.map((c) => `${c.km2.toFixed(0)} km^2 at ${c.lat.toFixed(1)} N, ${c.lonMin.toFixed(0)}..${c.lonMax.toFixed(0)} E (measured median ${median(c.meas).toFixed(0)} m)`).join('; ')}; sea level ${SEA_LEVEL} m`);
let filled = 0, filledKm2 = 0, dryKm2 = 0, joined = 0;
for (const c of comps) {
  const mm = median(c.meas);
  let fill = false;
  if (c.lat >= 50) fill = true;
  else if (c.lat <= -50) fill = c.meas.length >= 10 && spread(c.meas) < 45;
  let level = NaN;
  if (fill) {
    if (maria.includes(c) || (c.meas.length >= 5 && Math.abs(mm - SEA_LEVEL) <= 40)) { level = SEA_LEVEL; if (!maria.includes(c)) joined++; }
    else level = Math.round((c.meas.length >= 5 ? mm : median(c.interp)) / LEVEL_STEP) * LEVEL_STEP;
    level = Math.max(LEVEL_BASE, Math.min(LEVEL_BASE + (255 - LIQUID_CODE) * LEVEL_STEP, level));
    filled++; filledKm2 += c.km2;
    const code = LIQUID_CODE + (level - LEVEL_BASE) / LEVEL_STEP;
    for (const p of c.cells) units[p] = code;
    if (c.lat < -60 && c.km2 > 10e3) console.log(`south: filled ${c.km2.toFixed(0)} km^2 at ${c.lat.toFixed(1)}, ${c.lonMin.toFixed(0)}..${c.lonMax.toFixed(0)} E, level ${level} m (measured spread ${spread(c.meas).toFixed(0)} m)`);
  } else dryKm2 += c.km2;
  c.level = level;
}
console.log(`basins: ${comps.length}; filled ${filled} (${filledKm2.toFixed(0)} km^2; ${joined} small ones at the sea level), dry ${comps.length - filled} (${dryKm2.toFixed(0)} km^2)`);

// ---------------------------------------------------------------- shore field
// The unit cells give the shore only to a cell (2.8 km north-south; at 74 N 0.75 km east-west): a staircase.
// The polygons give it exactly: the distance from each cell's middle to the nearest edge of a filled basin's
// ring, signed by the cell (inside: liquid, by the same even-odd test). Interpolated between cells it puts
// the shore where the map's polygons have it, smoothly.
const shore = new Int8Array(UW * UH);
{
  const KM = (Math.PI * 2575) / 180; // km per degree of latitude
  const isWet = (x, y) => units[y * UW + ((x + UW) % UW)] >= LIQUID_CODE;
  const cellOf = (lon, lat) => [Math.min(UW - 1, Math.max(0, Math.floor(((lon + 180) * UW) / 360))), Math.min(UH - 1, Math.max(0, Math.floor(((90 - lat) * UH) / 180)))];
  // Rings of filled basins (islands' rings too): most of their vertices beside a liquid cell.
  const edges = [];
  for (const rings of readShp(path.join(src, 'lopes2020/Basins.shp'))) for (const g of rings) {
    const n = g.length / 2;
    let wetV = 0;
    for (let i = 0; i < n; i++) {
      const [x, y] = cellOf(g[2 * i], g[2 * i + 1]);
      let any = false;
      for (let dy = -1; dy <= 1 && !any; dy++) for (let dx = -1; dx <= 1 && !any; dx++) if (y + dy >= 0 && y + dy < UH && isWet(x + dx, y + dy)) any = true;
      if (any) wetV++;
    }
    if (wetV * 2 <= n) continue;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; edges.push(g[2 * i], g[2 * i + 1], g[2 * j], g[2 * j + 1]); }
  }
  // Edges in 0.25 deg buckets.
  const B = 0.25, BW = 360 / B, BH = 180 / B, buckets = new Map();
  for (let e = 0; e < edges.length; e += 4) {
    const lo0 = Math.min(edges[e], edges[e + 2]), lo1 = Math.max(edges[e], edges[e + 2]), la0 = Math.min(edges[e + 1], edges[e + 3]), la1 = Math.max(edges[e + 1], edges[e + 3]);
    for (let by = Math.floor((la0 + 90) / B); by <= Math.min(BH - 1, Math.floor((la1 + 90) / B)); by++) for (let bx = Math.floor((lo0 + 180) / B); bx <= Math.min(BW - 1, Math.floor((lo1 + 180) / B)); bx++) {
      const k = by * BW + bx;
      let l = buckets.get(k);
      if (!l) buckets.set(k, (l = []));
      l.push(e);
    }
  }
  const MAXD = 127 * SHORE_STEP / 1000; // km
  let near = 0;
  for (let y = 0; y < UH; y++) {
    const lat = uLat(y), cl = Math.max(1e-3, Math.cos((lat * Math.PI) / 180));
    const dLonB = Math.ceil(MAXD / (KM * cl) / B) + 1, dLatB = Math.ceil(MAXD / KM / B) + 1;
    // Cells within reach of a change from liquid to land: look 3 cells round (and further east-west near the poles).
    const rx = Math.min(UW / 2, Math.ceil((MAXD / (KM * cl)) * (UW / 360)) + 1), ry = Math.ceil((MAXD / KM) * (UH / 180)) + 1;
    for (let x = 0; x < UW; x++) {
      const w0 = isWet(x, y);
      shore[y * UW + x] = w0 ? -127 : 127;
      // Quick test: any differing cell in the box? (rows above and below, and the row itself, sampled).
      let edge = false;
      for (let dy = -ry; dy <= ry && !edge; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= UH) continue;
        for (let dx = -rx; dx <= rx && !edge; dx += Math.max(1, Math.floor(rx / 8))) if (isWet(x + dx, yy) !== w0) edge = true;
      }
      if (!edge) continue;
      near++;
      const lon = uLon(x);
      const bx0 = Math.floor((lon + 180) / B), by0 = Math.floor((lat + 90) / B);
      let best = MAXD * MAXD;
      const seen = new Set();
      for (let by = Math.max(0, by0 - dLatB); by <= Math.min(BH - 1, by0 + dLatB); by++) for (let i = -dLonB; i <= dLonB; i++) {
        const l = buckets.get(by * BW + ((((bx0 + i) % BW) + BW) % BW));
        if (!l) continue;
        for (const e of l) {
          if (seen.has(e)) continue;
          seen.add(e);
          // In km on the tangent plane at the cell (longitudes unwrapped round it).
          const wrap = (lo) => { let d = lo - lon; if (d > 180) d -= 360; if (d < -180) d += 360; return d * KM * cl; };
          const ax = wrap(edges[e]), ay = (edges[e + 1] - lat) * KM, bxx = wrap(edges[e + 2]), byy = (edges[e + 3] - lat) * KM;
          const vx = bxx - ax, vy = byy - ay, L2 = vx * vx + vy * vy;
          const t = L2 > 0 ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / L2)) : 0;
          const px = ax + t * vx, py = ay + t * vy, d2 = px * px + py * py;
          if (d2 < best) best = d2;
        }
      }
      const q = Math.min(127, Math.round((Math.sqrt(best) * 1000) / SHORE_STEP));
      shore[y * UW + x] = w0 ? -q : q;
    }
  }
  console.log(`shore field: ${edges.length / 4} coast edges; ${near} cells within ${MAXD.toFixed(1)} km of a coast`);
}

// ---------------------------------------------------------------- height map
const isLiquid = (code) => code >= LIQUID_CODE;
const levelOf = (code) => LEVEL_BASE + (code - LIQUID_CODE) * LEVEL_STEP;
const hm = new Float64Array(W * H);
const wet = new Float64Array(W * H).fill(NaN); // level of a liquid pixel
for (let y = 0; y < H; y++) {
  const lat = 90 - ((y + 0.5) * 180) / H;
  for (let x = 0; x < W; x++) {
    const lon = -180 + ((x + 0.5) * 360) / W;
    hm[y * W + x] = topoAt(topoI, lat, lon);
    // A height pixel is liquid where most of its 2 x 2 unit cells are; it takes their (lowest) level.
    let n = 0, lv = Infinity;
    for (const [dy, dx] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
      const c = units[(2 * y + dy) * UW + 2 * x + dx];
      if (isLiquid(c)) { n++; lv = Math.min(lv, levelOf(c)); }
    }
    if (n >= 2) wet[y * W + x] = lv;
  }
}
// The land round each sea raised to just above it (the interpolated relief often runs below a
// sea's level beside it): 2 m at the shore plus 4 m a pixel (5.6 km), out to 4 pixels.
{
  let front = [];
  const near = new Float64Array(W * H).fill(NaN), dist = new Int32Array(W * H).fill(-1);
  for (let p = 0; p < W * H; p++) if (wet[p] === wet[p]) { near[p] = wet[p]; dist[p] = 0; front.push(p); }
  for (let d = 1; d <= TAPER; d++) {
    const next = [];
    for (const p of front) {
      const y = (p / W) | 0, x = p % W;
      for (const [dy, dx] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        const q = yy * W + ((x + dx + W) % W);
        if (dist[q] >= 0) continue;
        dist[q] = d; near[q] = near[p]; next.push(q);
      }
    }
    front = next;
  }
  let raised = 0, lowered = 0;
  for (let p = 0; p < W * H; p++) {
    if (wet[p] === wet[p]) hm[p] = wet[p];
    else if (dist[p] > 0) {
      const d = dist[p], floor = near[p] + 2 + 4 * Math.min(d - 1, 3);
      if (hm[p] < floor) { hm[p] = floor; raised++; }
      else {
        // Eased down towards the shore: the interpolated relief beside a sea comes from the land around it (inside the
        // sea it stood hundreds of metres above the measured level), so the shore was a cliff one pixel high, up to
        // 700 m: drawn as a bright and a dark line round every sea. Out to TAPER pixels (34 km) it rises smoothly.
        const x = d / (TAPER + 1), k = x * x * (3 - 2 * x);
        const eased = floor + (hm[p] - floor) * k;
        if (eased < hm[p] - 1) lowered++;
        hm[p] = eased;
      }
    }
  }
  console.log(`height map: ${raised} coastal land pixels raised above their sea, ${lowered} eased down towards it`);
}
const data = Buffer.alloc(W * H * 2);
let qlo = 65535, qhi = 0;
for (let p = 0; p < W * H; p++) {
  const q = Math.round((R + hm[p] - BASE) / SCALE);
  if (q < 0 || q > 65535) throw new Error(`height ${hm[p]} m does not fit`);
  data.writeUInt16LE(q, 2 * p);
  qlo = Math.min(qlo, q); qhi = Math.max(qhi, q);
}
fs.writeFileSync(path.join(outTex, 'titan_height.bin'), data);
fs.writeFileSync(path.join(outTex, 'titan_height.json'), JSON.stringify({ width: W, height: H, base: BASE, scale: SCALE }));
console.log(`titan_height: ${W} x ${H}, base ${BASE}, scale ${SCALE}; ${(BASE + SCALE * qlo - R).toFixed(2)} .. ${(BASE + SCALE * qhi - R).toFixed(2)} m from the mean radius`);

// The normal map from the height map as stored.
{
  const ppm = Buffer.alloc(W * H * 3);
  const dn = (Math.PI * R) / H;
  const at = (y, x) => BASE + SCALE * data.readUInt16LE(2 * (y * W + x));
  for (let y = 0; y < H; y++) {
    const lat = 90 - ((y + 0.5) * 180) / H;
    const de = Math.max((2 * Math.PI * R * Math.cos((lat * Math.PI) / 180)) / W, 0.05 * dn);
    const yn = Math.max(0, y - 1), ys = Math.min(H - 1, y + 1);
    for (let x = 0; x < W; x++) {
      const gx = (at(y, (x + 1) % W) - at(y, (x + W - 1) % W)) / (2 * de);
      const gy = (at(yn, x) - at(ys, x)) / ((ys - yn) * dn);
      const n = 1 / Math.hypot(gx, gy, 1);
      const k = (y * W + x) * 3;
      ppm[k] = Math.round(255 * (0.5 - 0.5 * gx * n));
      ppm[k + 1] = Math.round(255 * (0.5 - 0.5 * gy * n));
      ppm[k + 2] = Math.round(255 * (0.5 + 0.5 * n));
    }
  }
  const tmp = path.join(outTex, 'titan_normal.tmp.ppm');
  fs.writeFileSync(tmp, Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), ppm]));
  try {
    execFileSync('magick', [tmp, '-quality', '90', '-sampling-factor', '4:4:4', path.join(outTex, 'titan_normal.jpg')]);
  } finally {
    fs.unlinkSync(tmp);
  }
  console.log(`titan_normal.jpg: ${W} x ${H}`);
}

// The unit map.
fs.mkdirSync(outData, { recursive: true });
const packed = zlib.deflateSync(units, { level: 9 });
fs.writeFileSync(path.join(outData, 'titan_units.bin'), packed);
const packedShore = zlib.deflateSync(new Uint8Array(shore.buffer), { level: 9 });
fs.writeFileSync(path.join(outData, 'titan_shore.bin'), packedShore);
console.log(`titan_shore: ${(packedShore.length / 1024).toFixed(0)} kB deflated`);
fs.writeFileSync(path.join(outData, 'titan_units.json'), JSON.stringify({
  width: UW, height: UH, units: UNITS, liquidCode: LIQUID_CODE, levelBase: LEVEL_BASE, levelStep: LEVEL_STEP, seaLevel: SEA_LEVEL, shoreStep: SHORE_STEP,
  source: 'Lopes et al. (2020) Nature Astronomy 4, DOI 10.17632/f6jrtyfp66.2 (CC BY 4.0); levels from Corlies et al. (2017), DOI 10.7298/m4dv-gv95 (CC0); tools/titan/build.mjs',
}));
console.log(`titan_units: ${UW} x ${UH}, ${(packed.length / 1024).toFixed(0)} kB deflated`);
