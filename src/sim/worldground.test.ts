// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { appendFileSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { paintSurfaceNow, surfaceFor, seedOf as paintSeedOf } from '../render/planettex';
import { buildTerrainPatch, displaceGlobe, patchCentre, PATCH } from '../render/worldrelief';
import { elementsFromState, vec3, type Vec3 } from './kepler';
import { qFromAxes, type Quat } from './quat';
import { AU, SOL, type BodyDef } from './sol';
import { buildStarSystem } from './starsystem';
import type { Catalogue } from './stars';
import { System, type Body } from './system';
import { installedHeightMap, installedUnitMap } from './testmaps';
import { UNIT_MAP_BODIES } from './liquid';
import {
  PACKET_GEAR, TOUCHDOWN, aimAtPad, contactState, fixedDir, guideAscent, guideDescent, inertialToFixed, latLon,
  HEIGHT_MAP_TERRAIN, minSafeOrbitHeight, noseOf, padLatLon, planAscent, pointFrame, settle, liftOff, toLocal, levelledFor, meshGroundRadius,
  type AscentPhase, type Aim, type DescentPhase, type Ground,
} from './surface';
import {
  BASE_KEEPOUT, LATTICE_SPACING, attachHeightMap, attachUnitMap, descentOptions, SITE_MAX_LAT, globeFactors, globeVertexRadius, groundFor, judgeTouchdown, landability, latticePatch,
  paintShapeOf, paintedTypeOf, padLayout, padsClear, reliefBudget, seedOf, siteMarket, siteOn, sitesFor, surfaceAt, systemSites,
  terrainRangeOf, worldOf, type GeneratedSite, type GroundType,
} from './worldground';

/** Set TRACE=<file> to write the tables and the flights' summaries there. */
declare const process: { env: Record<string, string | undefined> };
const say = (...a: unknown[]) => { if (process.env.TRACE) appendFileSync(process.env.TRACE, a.map(String).join(' ') + '\n'); };

const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
cat.stars.forEach((s, i) => (s.index = i));

// ---------- vector helpers ----------
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / len(a));
const D = Math.PI / 180;

/** A deterministic stream for sampling points. */
function stream(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}
const randomPoint = (r: () => number) => ({ lat: Math.asin(2 * r() - 1) / D, lon: 360 * r() - 180 });

/** A test world: a planet of a made-up star with the given radius and surface gravity, painted as `type`. */
function testWorld(tag: string, radius: number, g: number, type: GroundType, temp = 150): BodyDef {
  for (let k = 0; k < 500; k++) {
    const def: BodyDef = {
      id: `wg-${tag}-${k}`, name: `Test ${tag}`, kind: 'planet', parent: 'wg-star', mu: g * radius * radius, radius, color: 0x9a948c,
      elements: { a: AU, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, tilt: 0, dayHours: 31, spin0: 0,
      surface: { kind: radius < 0.55 * 6.371e6 ? 'cold rocky' : 'frozen rocky', temp },
    };
    if (paintedTypeOf(def)?.type === type) return def;
  }
  throw new Error(`no ${type} id found`);
}
const STAR: BodyDef = { id: 'wg-star', name: 'Test star', kind: 'star', mu: 1.32712440018e20, radius: 6.957e8, color: 0xffffff };

// =====================================================================

describe('the painted relief is planettex\'s own', () => {
  /** planettex paintSurface's finishing pass: slopes of the relief into normal-map bytes. */
  function normalsFrom(field: (x: number, y: number, z: number) => number, W: number, relief: number): Uint8ClampedArray {
    const H = W >> 1;
    const height = new Float32Array(W * H);
    for (let j = 0; j < H; j++) {
      const theta = Math.PI * (1 - (j + 0.5) / H);
      const st = Math.sin(theta), y = Math.cos(theta);
      for (let i = 0; i < W; i++) {
        const phi = (2 * Math.PI * (i + 0.5)) / W;
        height[j * W + i] = field(-Math.cos(phi) * st, y, Math.sin(phi) * st);
      }
    }
    const normal = new Uint8ClampedArray(W * H * 4);
    const exag = 15 * relief;
    for (let j = 0; j < H; j++) {
      const theta = Math.PI * (1 - (j + 0.5) / H);
      const dE = (2 * Math.PI * Math.max(Math.sin(theta), Math.PI / H)) / W, dN = Math.PI / H;
      const jn = Math.min(H - 1, j + 1), js = Math.max(0, j - 1), row = j * W;
      for (let i = 0; i < W; i++) {
        const e = height[row + (i + 1 === W ? 0 : i + 1)], w = height[row + (i === 0 ? W - 1 : i - 1)];
        const nn = height[jn * W + i], s = height[js * W + i];
        let nx = (-(e - w) / (2 * dE)) * exag, ny = (-(nn - s) / ((jn - js) * dN)) * exag;
        const m = Math.hypot(nx, ny);
        if (m > 2) { nx *= 2 / m; ny *= 2 / m; }
        const l = Math.sqrt(nx * nx + ny * ny + 1), q = (row + i) * 4;
        normal[q] = (nx / l) * 127.5 + 127.5; normal[q + 1] = (ny / l) * 127.5 + 127.5; normal[q + 2] = (1 / l) * 127.5 + 127.5; normal[q + 3] = 255;
      }
    }
    return normal;
  }

  const cases: [GroundType, number, number, number][] = [
    ['airless', 11, 200, 256], ['airless', 12345, 60, 1024], ['desert', 7, 210, 256], ['desert', 99, 450, 256], ['ice', 7, 60, 256], ['ice', 8, 60, 256],
    ['ice', 31, 60, 256], ['lava', 7, 1500, 256], ['temperate', 7, 255, 256], ['ocean', 7, 260, 256], ['generic', 7, 200, 256],
  ];
  for (const [type, seed, temp, W] of cases) {
    it(`${type} seed ${seed} at ${W}: normal map identical byte for byte`, () => {
      const img = paintSurfaceNow({ seed, type, color: 0x808080, tint: 0, temp }, W);
      const mine = normalsFrom(paintShapeOf({ seed, type, temp }, W), W, type === 'lava' ? 0.7 : type === 'generic' ? 0.8 : 1);
      let differ = 0, worst = 0;
      for (let k = 0; k < mine.length; k++) {
        const d = Math.abs(mine[k] - img.normal![k]);
        if (d) differ++;
        worst = Math.max(worst, d);
      }
      expect(worst).toBeLessThanOrEqual(1); // float rounding at most
      expect(differ / mine.length).toBeLessThan(1e-4);
    }, 60000);
  }

  it('same seeds and types as planettex surfaceFor, for Sol and generated bodies', () => {
    expect(seedOf('s123-p2')).toBe(paintSeedOf('s123-p2'));
    const defs = [...SOL, ...buildStarSystem(cat, cat.stars.find((s) => s.name === 'Vega')!), ...buildStarSystem(cat, cat.stars.filter((s) => s.pc !== null).sort((a, b) => a.pc! - b.pc!)[5])];
    for (const d of defs) {
      const theirs = surfaceFor(d), mine = paintedTypeOf(d);
      expect(mine?.type ?? null).toBe(theirs?.type ?? null);
      if (theirs) expect(mine!.temp).toBe(theirs.temp ?? 250);
    }
  });

  it('the physical ground follows the painted relief: craters, maria and volcanoes in the same places', () => {
    for (const id of ['ceres', 'rhea', 'pluto', 'charon']) {
      const w = worldOf(SOL.find((d) => d.id === id)!)!;
      const r = stream(7);
      const a: number[] = [], b: number[] = [];
      for (let k = 0; k < 3000; k++) {
        const z = 2 * r() - 1, t = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
        a.push(w.paintShape(q * Math.cos(t), z, q * Math.sin(t)));
        b.push(w.at(q * Math.cos(t), z, q * Math.sin(t), false));
      }
      // Rank correlation: the physical depths are not proportional to the painted ones (big craters are shallower), but they rise and fall together.
      const corr = correlation(ranks(a), ranks(b));
      say(`${id}: painted vs physical relief rank correlation ${corr.toFixed(3)}`);
      expect(corr).toBeGreaterThan(0.75);
    }
  });
});

function ranks(a: number[]): number[] {
  const order = a.map((v, k) => [v, k]).sort((p, q) => p[0] - q[0]);
  const out = new Array<number>(a.length);
  order.forEach(([, k], r) => (out[k] = r));
  return out;
}
function correlation(a: number[], b: number[]): number {
  const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let k = 0; k < n; k++) { sab += (a[k] - ma) * (b[k] - mb); saa += (a[k] - ma) ** 2; sbb += (b[k] - mb) ** 2; }
  return sab / Math.sqrt(saa * sbb);
}

describe('height field', () => {
  const ceres = SOL.find((d) => d.id === 'ceres')!;

  it('is deterministic: same id same ground, different ids differ', () => {
    const copy = { ...ceres };
    const a = groundFor(ceres), b = groundFor(copy);
    const other = groundFor({ ...ceres, id: 'ceres-twin' });
    const r = stream(3);
    let diff = 0;
    for (let k = 0; k < 200; k++) {
      const p = randomPoint(r);
      expect(a(p.lat, p.lon)).toBe(b(p.lat, p.lon));
      diff += Math.abs(a(p.lat, p.lon) - other(p.lat, p.lon));
    }
    expect(diff / 200).toBeGreaterThan(200);
  });

  it('is continuous across the 180 deg seam and at the poles', () => {
    for (const id of ['ceres', 'pluto', 'mars']) {
      const def = SOL.find((d) => d.id === id)!;
      const w = worldOf(def)!, g = groundFor(def);
      for (const lat of [-60, -10, 0, 0.003, 25, 71]) {
        expect(Math.abs(w.height(lat, 179.99999) - w.height(lat, -179.99999))).toBeLessThan(1);
        // Ground a few metres either side of the seam differs no more than a cell's slope allows.
        expect(Math.abs(g(lat, 180 - 1e-6) - g(lat, -180 + 1e-6))).toBeLessThan(0.5);
      }
      for (const pole of [90, -90]) {
        // At the pole itself, one value whatever the longitude; 10 m off it, no more than the ground's slope over 20 m.
        const at = [0, 60, 120, 180, -120, -60].map((lon) => g(pole, lon));
        expect(Math.max(...at) - Math.min(...at)).toBeLessThan(0.01);
        const ring = [0, 60, 120, 180, -120, -60].map((lon) => g(pole * 0.9999999, lon));
        expect(Math.max(...ring) - Math.min(...ring)).toBeLessThan(8);
      }
    }
  });

  it('has relief sized to the body: lower on bigger, heavier worlds, within the budget, slopes capped', () => {
    const table: string[] = [];
    const rows: [string, BodyDef][] = [
      ['Ceres', ceres], ['Charon', SOL.find((d) => d.id === 'charon')!], ['Pluto', SOL.find((d) => d.id === 'pluto')!],
      ['Rhea', SOL.find((d) => d.id === 'rhea')!],
      ['small airless 0.06 g', testWorld('a1', 1.0e6, 0.6, 'airless')], ['Moon-like airless', testWorld('a2', 1.74e6, 1.62, 'airless')],
      ['0.4 g airless', testWorld('a3', 3.8e6, 3.92, 'airless')], ['0.7 g airless', testWorld('a4', 5.0e6, 6.9, 'airless', 100)],
      ['0.4 g ice', testWorld('i1', 3.8e6, 3.92, 'ice', 100)], ['0.4 g desert', testWorld('d1', 3.8e6, 3.92, 'desert')],
    ];
    for (const [name, def] of rows) {
      const w = worldOf(def)!;
      const range = terrainRangeOf(def);
      const g = groundFor(def);
      // Slopes over the physics lattice at random places.
      const r = stream(11);
      const slopes: number[] = [];
      const s = LATTICE_SPACING;
      for (let k = 0; k < 600; k++) {
        const p = randomPoint(r);
        const dl = (s / w.R) / D;
        const ge = (g(p.lat, p.lon + dl / Math.max(0.05, Math.cos(p.lat * D))) - g(p.lat, p.lon)) / s;
        const gn = (g(p.lat + dl, p.lon) - g(p.lat, p.lon)) / s;
        slopes.push(Math.atan(Math.hypot(ge, gn)) / D);
      }
      slopes.sort((a, b) => a - b);
      const p50 = slopes[300], p99 = slopes[594], max = slopes[599];
      table.push(`${name.padEnd(22)} R ${(w.R / 1e3).toFixed(0).padStart(5)} km  g ${w.g.toFixed(2).padStart(5)}  H ${(w.H / 1e3).toFixed(1).padStart(5)} km  range ${(range.min / 1e3).toFixed(1)}..+${(range.max / 1e3).toFixed(1)} km  slope p50 ${p50.toFixed(1)} p99 ${p99.toFixed(1)} max ${max.toFixed(1)} deg`);
      expect(range.max - range.min).toBeLessThan(2.2 * w.H);
      expect(range.max - range.min).toBeGreaterThan(0.2 * w.H);
      expect(p50).toBeLessThan(12);
      expect(p99).toBeLessThan(40);
      expect(max).toBeLessThan(50);
    }
    say(table.join('\n'));
    // The budget: falls with gravity, capped at 5% of the radius, smaller for ice and lava.
    expect(reliefBudget(1.74e6, 1.62, 'airless')).toBeCloseTo(19642, -2);
    expect(reliefBudget(6.4e6, 9.8, 'airless')).toBeLessThan(reliefBudget(3.4e6, 3.7, 'airless'));
    expect(reliefBudget(4.7e5, 0.28, 'airless')).toBeCloseTo(0.05 * 4.7e5, 0);
    expect(reliefBudget(3e6, 2, 'ice')).toBeLessThan(reliefBudget(3e6, 2, 'airless'));
  }, 60000);

  it('has a sea at the mean radius on temperate and ocean worlds: water there, land above', () => {
    for (const type of ['temperate', 'ocean'] as const) {
      const def = testWorld(`sea-${type}`, 6.0e6, 9.0, type, 270);
      const at = surfaceAt(def), g = groundFor(def);
      const r = stream(5);
      let wet = 0, dry = 0;
      for (let k = 0; k < 400; k++) {
        const p = randomPoint(r);
        const s = at(p.lat, p.lon);
        // Lattice vertices straddling a coast give a slope of the beach; away from shore it is exact.
        if (s.material === 'water') { wet++; expect(s.radius).toBeLessThan(def.radius + 2 * worldOf(def)!.H); expect(s.radius).toBeGreaterThanOrEqual(def.radius); }
        else { dry++; expect(g(p.lat, p.lon)).toBeGreaterThanOrEqual(def.radius); }
      }
      expect(wet).toBeGreaterThan(type === 'ocean' ? 300 : 100);
      expect(dry).toBeGreaterThan(5);
      // Well out to sea the ground IS the sea surface.
      let checked = 0;
      for (let k = 0; k < 2000 && checked < 50; k++) {
        const p = randomPoint(r);
        const w = worldOf(def)!;
        const info = { material: 'rock' as const, craterFloor: 0, plain: 0, volcano: 0, canyon: 0, shore: 1 };
        const cl = Math.cos(p.lat * D);
        w.at(cl * Math.cos(p.lon * D), Math.sin(p.lat * D), -cl * Math.sin(p.lon * D), false, info);
        if (info.shore > -0.05) continue;
        expect(g(p.lat, p.lon)).toBeCloseTo(def.radius, 6);
        checked++;
      }
      expect(checked).toBe(50);
    }
  });
});

describe('ground for the physics', () => {
  const pluto = SOL.find((d) => d.id === 'pluto')!;

  it('groundFor and surfaceAt agree, and slope comes out of the same ground', () => {
    const g = groundFor(pluto), at = surfaceAt(pluto);
    const r = stream(9);
    for (let k = 0; k < 100; k++) {
      const p = randomPoint(r);
      const s = at(p.lat, p.lon);
      expect(s.radius).toBe(g(p.lat, p.lon));
      expect(s.height).toBeCloseTo(s.radius - pluto.radius, 6);
      expect(s.slope).toBeGreaterThanOrEqual(0);
      expect(s.slope).toBeLessThan(60);
    }
  });

  it('is the lattice: exact at its vertices, and the drawn patch\'s triangles are the same surface', () => {
    const def = SOL.find((d) => d.id === 'ceres')!;
    const w = worldOf(def)!, L = w.lattice, g = groundFor(def);
    expect(Math.abs(L.spacing - LATTICE_SPACING)).toBeLessThan(0.5);
    expect(L.N % 256).toBe(0);
    for (const [i, j] of [[1000, L.M / 2], [L.N - 1, L.M / 2 + 7], [12345, 3456]]) {
      const lat = -90 + j * L.dlat, lon = -180 + i * L.dlon;
      expect(g(lat, lon)).toBeCloseTo(w.R + w.height(lat, lon), 3);
    }
    // Ray-cast the patch's level-0 triangles from the body's centre and compare.
    const patch = latticePatch(def, 1.2345, 67.89, { cells: 16, levels: 2 });
    const c = { lat: patch.lat, lon: patch.lon, r0: patch.r0 };
    const cl = Math.cos(c.lat * D), sl = Math.sin(c.lat * D), co = Math.cos(c.lon * D), so = Math.sin(c.lon * D);
    const E = vec3(-so, co, 0), N = vec3(-sl * co, -sl * so, cl), U = vec3(cl * co, cl * so, sl);
    const P = (k: number) => {
      const x = patch.positions[3 * k], y = patch.positions[3 * k + 1], z = patch.positions[3 * k + 2];
      return add(add(add(mul(U, c.r0), mul(E, x)), mul(N, y)), mul(U, z));
    };
    const r = stream(4);
    let tested = 0, worst = 0;
    for (let n = 0; n < 300; n++) {
      // A random point within level 0 (8 cells either way).
      const lat = c.lat + (r() - 0.5) * 14 * L.dlat, lon = c.lon + (r() - 0.5) * 14 * L.dlon;
      const dir = fixedDir(lat, lon);
      let hit = NaN;
      const level0 = 16 * 16 * 6; // first level's indices
      for (let t = 0; t < level0; t += 3) {
        const a = P(patch.indices[t]), b = P(patch.indices[t + 1]), q = P(patch.indices[t + 2]);
        const nrm = cross(sub(b, a), sub(q, a));
        const den = dot(nrm, dir);
        if (Math.abs(den) < 1e-12) continue;
        const rr = dot(nrm, a) / den;
        const x = mul(dir, rr);
        const v0 = sub(b, a), v1 = sub(q, a), v2 = sub(x, a);
        const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1);
        const dd = d00 * d11 - d01 * d01;
        const bv = (d11 * d20 - d01 * d21) / dd, bw = (d00 * d21 - d01 * d20) / dd;
        if (bv >= -1e-9 && bw >= -1e-9 && bv + bw <= 1 + 1e-9) { hit = rr; break; }
      }
      if (!Number.isFinite(hit)) continue;
      tested++;
      worst = Math.max(worst, Math.abs(hit - g(lat, lon)));
    }
    say(`patch vs physics ground: ${tested} points, worst ${worst.toExponential(2)} m`);
    expect(tested).toBeGreaterThan(250);
    expect(worst).toBeLessThan(0.02); // float32 positions; the surfaces are the same
  });

  it('levels the ground under a site: the apron is the site\'s plane, the globe and patch are levelled the same way', () => {
    const def = SOL.find((d) => d.id === 'ceres')!;
    const site = sitesFor(def, { defs: SOL })[0];
    const g = groundFor(def, [site]);
    for (const pad of site.pads) {
      const p = padLatLon(site, pad);
      expect(g(p.lat, p.lon)).toBeCloseTo(aimAtPad(site, pad).groundRadius, 6);
    }
    // Inside the levelled reach but off the apron: the site's radius (sphere) to within the lattice.
    const q = padLatLon(site, { id: 'x', east: 2500, north: 0, radius: 1 });
    expect(Math.abs(g(q.lat, q.lon) - site.groundRadius)).toBeLessThan(0.01);
    // The globe mesh (coarse field, levelled) reads the site's radius at its vertices too.
    const vr = globeVertexRadius(def, [site]);
    expect(meshGroundRadius(site.lat, site.lon, vr, 1536, 768)).toBeGreaterThan(site.groundRadius - 50);
    expect(levelledFor(def.id, [site])[0].radius).toBe(site.groundRadius);
  });

  it('gives globe displacement factors in three.js SphereGeometry vertex order', () => {
    const def = SOL.find((d) => d.id === 'charon')!;
    const it = globeFactors(def, 64, 32);
    let s = it.next();
    while (!s.done) s = it.next();
    const f = s.value;
    expect(f.length).toBe(65 * 33);
    const w = worldOf(def)!;
    // Vertex (ix, iy) = (16, 16): u = 0.25, lat 0, lon -90.
    expect(f[16 * 65 + 16]).toBeCloseTo((w.R + w.coarse(0, -90)) / w.R, 6); // Float32
    const range = terrainRangeOf(def);
    for (const v of f) {
      expect(v).toBeGreaterThan(1 + range.min / w.R - 1e-9);
      expect(v).toBeLessThan(1 + range.max / w.R + 1e-9);
    }
  });

  it('render helper: patch mesh and displaced globe from the same field', () => {
    const def = SOL.find((d) => d.id === 'ceres')!;
    const site = sitesFor(def, { defs: SOL })[0];
    const c = patchCentre(def, site.lat + 0.01, site.lon - 0.02)!;
    const p = buildTerrainPatch(def, site.lat + 0.01, site.lon - 0.02, { sites: [site] });
    expect(p.lat).toBeCloseTo(c.lat, 12);
    expect(p.lon).toBeCloseTo(c.lon, 12);
    expect(p.r0).toBeCloseTo(groundFor(def, [site])(c.lat, c.lon), 3);
    expect(p.radius).toBeGreaterThan(20e3); // 41 km across
    expect(p.mesh.geometry.getAttribute('position').count).toBeGreaterThan(PATCH.cells * PATCH.cells * PATCH.levels * 0.7);
    const gen = displaceGlobe(def, [site], 48, 24);
    let st = gen.next();
    while (!st.done) st = gen.next();
    expect(st.value.getAttribute('position').count).toBe(49 * 25);
  });

  it('judges touchdown by the ground: sea and lava are lost, steep slopes topple, pads unchanged', () => {
    const base = { down: 1, side: 0.3, tilt: 0.02, rate: 0.001, lat: 0, lon: 0 };
    const flat = { radius: 1, height: 0, material: 'regolith' as const, slope: 1, downhill: 0, apron: false, craterFloor: 0, plain: 0 };
    expect(judgeTouchdown(base, 'x', flat).kind).toBe('ground');
    expect(judgeTouchdown(base, 'x', { ...flat, material: 'water' }).kind).toBe('crash');
    expect(judgeTouchdown(base, 'x', { ...flat, material: 'lava' }).kind).toBe('crash');
    expect(judgeTouchdown(base, 'x', { ...flat, slope: 8 }).kind).toBe('hard');
    expect(judgeTouchdown(base, 'x', { ...flat, slope: 14 }).kind).toBe('crash');
    const site = sitesFor(SOL.find((d) => d.id === 'ceres')!, { defs: SOL })[0];
    const p = padLatLon(site, site.pads[0]);
    const at = surfaceAt(SOL.find((d) => d.id === 'ceres')!, [site])(p.lat, p.lon);
    expect(at.apron).toBe(true);
    expect(at.slope).toBeLessThan(0.5);
    expect(judgeTouchdown({ ...base, ...p }, 'ceres', at, PACKET_GEAR, [site]).kind).toBe('pad');
  });
});

// =====================================================================

/** Two generated systems with surface bases, and their stars. */
const nearStars = cat.stars.filter((s) => s.pc !== null).sort((a, b) => a.pc! - b.pc!);
const SYSTEMS = (() => {
  const out: { star: (typeof cat.stars)[number]; defs: BodyDef[]; sites: GeneratedSite[] }[] = [];
  // The nearest system with a base, then the nearest (other) one with two.
  for (const star of nearStars.slice(0, 400)) {
    const defs = buildStarSystem(cat, star);
    const sites = systemSites({ defs, star: { index: star.index, pc: star.pc } });
    if (!sites.length) continue;
    if (!out.length || (sites.length === 2 && out[0].sites.length === 1) || (out[0].sites.length === 2 && out.length === 1)) out.push({ star, defs, sites });
    if (out.length >= 2) break;
  }
  return out;
})();

describe('who can land where', () => {
  const sol = (id: string) => landability(SOL.find((d) => d.id === id)!);

  it('Sol: airless and thin-air solid bodies yes, lumpy rocks too; atmospheres later; giants never', () => {
    const rows: string[] = [];
    for (const d of SOL) {
      const l = landability(d);
      rows.push(`${d.name.padEnd(18)} ${l.landable ? 'LAND' : l.needsAtmosphere ? 'atm ' : 'no  '} ${(l.gravity / 9.81).toFixed(3)} g  ${l.reason}`);
    }
    say(rows.join('\n'));
    for (const id of ['mercury', 'ceres', 'callisto', 'ganymede', 'europa', 'io', 'rhea', 'charon', 'oberon', 'enceladus', 'eris', 'moon']) expect(sol(id).landable, id).toBe(true);
    for (const id of ['mars', 'pluto', 'triton']) { expect(sol(id).landable, id).toBe(true); expect(sol(id).thinAir, id).toBe(true); }
    for (const id of ['venus', 'earth', 'titan']) { expect(sol(id).landable, id).toBe(false); expect(sol(id).needsAtmosphere, id).toBe(true); }
    for (const id of ['jupiter', 'saturn', 'uranus', 'neptune', 'sun', 'highdock']) expect(sol(id).landable, id).toBe(false);
    for (const id of ['phobos', 'vesta', 'eros', 'mimas', 'hyperion']) expect(sol(id).landable, id).toBe(true);
    expect(sol('moon').heightMap).toBe(true);
    // Their ground is defined even when they cannot be landed on yet.
    expect(Number.isFinite(groundFor(SOL.find((d) => d.id === 'titan')!)(10, 20))).toBe(true);
  });

  it('generated systems: by painted type, air, heat and gravity', () => {
    const rows: string[] = [];
    let some = 0;
    for (const star of nearStars.slice(0, 60)) {
      for (const d of buildStarSystem(cat, star)) {
        if (d.kind !== 'planet') continue;
        const l = landability(d);
        const type = paintedTypeOf(d)!.type;
        if (type === 'gas' || type === 'icegiant') expect(l.landable).toBe(false);
        if (type === 'temperate' || type === 'ocean') expect(l.needsAtmosphere).toBe(true);
        if (l.landable) {
          some++;
          expect(['airless', 'desert', 'ice', 'lava', 'generic']).toContain(type);
          expect(l.gravity).toBeLessThan(0.7 * 9.81);
          expect(l.escape).toBeLessThan(type === 'airless' ? Infinity : 7000);
        }
        if (rows.length < 30) rows.push(`${d.name.padEnd(22)} ${d.surface!.kind.padEnd(22)} ${type.padEnd(9)} ${(l.gravity / 9.81).toFixed(2)} g  ${l.landable ? 'LAND' : l.needsAtmosphere ? 'atm ' : 'no  '} ${l.reason}`);
      }
    }
    say(rows.join('\n'));
    expect(some).toBeGreaterThan(3);
  });
});

describe('generated surface bases', () => {
  const all: { system: string; defs: BodyDef[]; sites: GeneratedSite[]; star?: { index: number; pc: number | null } }[] = [
    { system: 'Sol', defs: SOL, sites: systemSites({ defs: SOL }) },
    ...SYSTEMS.map((s) => ({ system: s.star.name || s.star.des, defs: s.defs, sites: s.sites, star: { index: s.star.index, pc: s.star.pc } })),
  ];

  it('Sol gets Mars, Ceres, Callisto, two Earth bases (for air landers), two on Titan and well heads on Europa and Enceladus; two generated systems get one or two each', () => {
    expect(all[0].sites.map((s) => s.body)).toEqual(['mars', 'ceres', 'callisto', 'earth', 'earth', 'titan', 'titan', 'europa', 'enceladus']);
    expect(SYSTEMS.length).toBe(2);
    for (const s of SYSTEMS) expect(s.sites.length).toBeGreaterThanOrEqual(1);
    expect(SYSTEMS.some((s) => s.sites.length === 2)).toBe(true);
    const rows: string[] = [];
    for (const sys of all) for (const s of sys.sites) {
      const def = sys.defs.find((d) => d.id === s.body)!;
      rows.push(`${sys.system.padEnd(14)} ${def.name.padEnd(16)} ${s.name.padEnd(20)} ${s.kind.padEnd(8)} size ${s.size} ${s.layout.padEnd(6)} ${s.pads.length} pads  lat ${s.lat.toFixed(3)} lon ${s.lon.toFixed(3)}  ground ${(s.groundRadius - def.radius).toFixed(0)} m  ${s.setting}  ${(s.gravity / 9.81).toFixed(2)} g`);
    }
    say(rows.join('\n'));
  });

  it('stand on flat, dry ground near the equator (or where put by hand), the same every time, with unique names', () => {
    for (const sys of all) {
      const names = new Set(sys.defs.map((d) => d.name));
      for (const s of sys.sites) {
        const def = sys.defs.find((d) => d.id === s.body)!;
        // Chosen bases near the equator; one put by hand may be anywhere (Foreshore Staithe, by Ligeia Mare at 74 N; Enceladus's well head at 80 S).
        if (s.id !== 'titan-b2' && s.id !== 'enceladus-b1') expect(Math.abs(s.lat)).toBeLessThanOrEqual(SITE_MAX_LAT);
        expect(names.has(s.name)).toBe(false);
        names.add(s.name);
        for (const bad of ['High Dock', 'Port Tranquil', 'Mars Roads', 'Midbay Hard']) expect(s.name).not.toBe(bad);
        expect(padsClear(s.pads)).toBe(true);
        expect(s.pads.length).toBeGreaterThanOrEqual(2);
        expect(s.pads.length).toBeLessThanOrEqual(8);
        // Unlevelled ground over the apron and around: no more than a few tens of metres off the site's level.
        // (A height-map body's base is placed on its measured ground: that ground, as main.ts attaches it.)
        if (UNIT_MAP_BODIES.has(def.id)) attachUnitMap(def.id, installedUnitMap(def.id));
        if (HEIGHT_MAP_TERRAIN.has(def.id)) attachHeightMap(def.id, installedHeightMap(def.id));
        const raw = groundFor(def), at = surfaceAt(def);
        let worst = 0;
        for (const rr of [500, 1000, 1500, 3000]) for (let k = 0; k < 12; k++) {
          const p = padLatLon(s, { id: '', east: rr * Math.sin(k * Math.PI / 6), north: rr * Math.cos(k * Math.PI / 6), radius: 1 });
          worst = Math.max(worst, Math.abs(raw(p.lat, p.lon) - s.groundRadius));
          const m = at(p.lat, p.lon).material;
          expect(m === 'water' || m === 'sea' || m === 'lava').toBe(false);
        }
        say(`${s.name}: unlevelled ground within 3 km of the centre is within ${worst.toFixed(0)} m of the site's level`);
        expect(worst).toBeLessThan(Math.max(150, 0.012 * worldOf(def)!.H));
        // Every pad's ground is the apron plane: level.
        const lv = surfaceAt(def, [s]);
        for (const pad of s.pads) { const p = padLatLon(s, pad); expect(lv(p.lat, p.lon).slope).toBeLessThan(0.3); }
      }
    }
    // Stable across calls (and across a fresh computation).
    expect(systemSites({ defs: SOL })).toEqual(all[0].sites);
    const again = siteOn(SOL.find((d) => d.id === 'ceres')!, { kind: 'iceworks', size: 2, taken: SOL.map((d) => d.name) });
    expect(again?.lat).toBe(all[0].sites[1].lat);
    expect(again?.lon).toBe(all[0].sites[1].lon);
  }, 60000);

  it('pad layouts vary, 2 to 8 pads, always clear of the base works', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed < 200; seed++) {
      for (const size of [1, 2, 3] as const) {
        const { layout, pads } = padLayout(seed * 7919, size, 'mine');
        seen.add(`${layout}${pads.length}`);
        expect(padsClear(pads)).toBe(true);
        expect(pads.length).toBeGreaterThanOrEqual(2);
        expect(pads.length).toBeLessThanOrEqual(8);
      }
    }
    expect(seen.size).toBeGreaterThan(8);
    expect(BASE_KEEPOUT.length).toBeGreaterThan(3);
  });

  it('carry a market hook trade.ts can take', () => {
    const s = all[0].sites[0];
    const m = siteMarket(s, SOL);
    expect(m.parent?.id).toBe('mars');
    expect(m.system).toBe('sol');
    expect(m.carrier).toBe(false);
    const g = SYSTEMS[0];
    const m2 = siteMarket(g.sites[0], g.defs, { index: g.star.index, pc: g.star.pc });
    expect(m2.system).toBe(`s${g.star.index}`);
    expect(Object.keys(m2.bias).length).toBeGreaterThan(0);
  });
});

// =====================================================================
// Flights to generated sites on generated worlds (integrator copied from surface.test.ts)

interface Craft { t: number; r: Vec3; v: Vec3; nose: Vec3; rate: number; dv: number }
const A = 9.81, TURN = 0.05;

function qNose(n: Vec3): Quat {
  const ref = Math.abs(n.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0);
  const y = unit(cross(ref, n));
  return qFromAxes(n, y, cross(n, y));
}
function turnToward(a: Vec3, b: Vec3, ang: number): Vec3 {
  const c = Math.max(-1, Math.min(1, dot(a, b)));
  const th = Math.acos(c);
  if (th <= ang) return { ...b };
  let axis = cross(a, b);
  if (len(axis) < 1e-9) axis = unit(cross(a, Math.abs(a.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0)));
  else axis = unit(axis);
  const s = Math.sin(ang), co = Math.cos(ang);
  return unit(add(add(mul(a, co), mul(cross(axis, a), s)), mul(axis, dot(axis, a) * (1 - co))));
}
function step(mu: number, r: Vec3, v: Vec3, thrust: Vec3, dt: number): { r: Vec3; v: Vec3 } {
  const acc = (p: Vec3) => add(mul(p, -mu / len(p) ** 3), thrust);
  const k1v = acc(r), k1r = v;
  const k2v = acc(add(r, mul(k1r, dt / 2))), k2r = add(v, mul(k1v, dt / 2));
  const k3v = acc(add(r, mul(k2r, dt / 2))), k3r = add(v, mul(k2v, dt / 2));
  const k4v = acc(add(r, mul(k3r, dt))), k4r = add(v, mul(k3v, dt));
  return {
    r: add(r, mul(add(add(k1r, mul(k2r, 2)), add(mul(k3r, 2), k4r)), dt / 6)),
    v: add(v, mul(add(add(k1v, mul(k2v, 2)), add(mul(k3v, 2), k4v)), dt / 6)),
  };
}
function clearance(body: Body, c: Craft, ground: Ground, ends: number[]): number {
  let lo = Infinity;
  for (const e of ends) {
    const ll = latLon(inertialToFixed(body, c.t, add(c.r, mul(c.nose, e))).r);
    lo = Math.min(lo, ll.radius - ground(ll.lat, ll.lon));
  }
  return lo;
}
function fly<P extends string>(
  body: Body, c: Craft, phase: P, guide: (phase: P, s: { t: number; r: Vec3; v: Vec3; nose: Vec3 }, tf?: number) => { dir: Vec3; throttle: number; phase: P; wait: number; tf?: number },
  done: (p: P) => boolean, ground: Ground, tMax: number,
) {
  let lowest = Infinity, contact = false, tf: number | undefined;
  const t0 = c.t, mu = body.def.mu;
  for (let guard = 0; guard < 400000 && c.t - t0 < tMax; guard++) {
    const cmd = guide(phase, c, tf);
    phase = cmd.phase;
    tf = cmd.tf;
    if (done(phase)) break;
    const near = clearance(body, c, ground, [-PACKET_GEAR.foot]);
    const h = Math.min(near, clearance(body, c, ground, [56]));
    let dt = cmd.throttle > 0 ? (near < 300 ? 0.05 : 0.2) : Math.min(20, Math.max(0.2, cmd.wait));
    if (cmd.throttle === 0 && dot(c.nose, cmd.dir) < 0.999) dt = Math.min(dt, 0.5);
    if (near < 2000) dt = Math.min(dt, 0.1);
    const old = c.nose;
    c.nose = turnToward(c.nose, cmd.dir, TURN * dt);
    c.rate = Math.acos(Math.min(1, dot(old, c.nose))) / dt;
    const s = step(mu, c.r, c.v, mul(c.nose, cmd.throttle * A), dt);
    c.r = s.r; c.v = s.v; c.t += dt;
    c.dv += cmd.throttle * A * dt;
    lowest = Math.min(lowest, h);
    if (clearance(body, c, ground, [-PACKET_GEAR.foot]) <= 0) { contact = true; break; }
  }
  return { phase, lowest, contact };
}
function orbitOver(body: Body, aim: Aim, t: number, height: number, behind: number): Craft {
  const fr = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, t + 3000);
  const n = unit(cross(fr.up, fr.east));
  const s = fr.up, q = cross(n, s);
  const ro = body.def.radius + height;
  const r = mul(add(mul(s, Math.cos(-behind)), mul(q, Math.sin(-behind))), ro);
  const v = mul(unit(cross(n, r)), Math.sqrt(body.def.mu / ro));
  return { t, r, v, nose: unit(mul(v, -1)), rate: 0, dv: 0 };
}

/** Land on a generated site's pad 1 from orbit and fly back up; returns what happened. */
function landAndReturn(def: BodyDef, t: number, behind = 2.5) {
  const sys = new System([STAR, def]);
  sys.update(t);
  const body = sys.get(def.id);
  const site = siteOn(def, { kind: 'outpost', size: 2 })!;
  const ground = groundFor(def, [site]);
  const range = terrainRangeOf(def);
  const R = def.radius, mu = def.mu;
  const safe = minSafeOrbitHeight(body, range);
  const aim = aimAtPad(site, site.pads[0]);
  // Parking orbit over the peaks, descent orbit's low point over the peaks, braking share for slow worlds.
  const opts = descentOptions(def, aim.groundRadius, A);
  const height = opts.orbit;
  expect(height).toBeGreaterThan(safe);
  const plan = { body, aim, accel: A, gear: PACKET_GEAR, periapsis: opts.periapsis, share: opts.share };
  const c = orbitOver(body, aim, t, height, behind);
  const d = fly<DescentPhase>(body, c, 'deorbit', (ph, s, tf) => guideDescent(plan, ph, s, tf), (p) => p === 'down', ground, 6 * 3600);
  const q = qNose(c.nose);
  const cs = contactState(body, c.t, c.r, c.v, q, vec3(c.rate, 0, 0), ground);
  const td = judgeTouchdown(cs, def.id, surfaceAt(def, [site])(cs.lat, cs.lon), PACKET_GEAR, [site]);
  const missFr = pointFrame(body, aim.lat, aim.lon, aim.groundRadius, c.t);
  const miss = toLocal(missFr, c.r, c.v).p;
  const descent = { contact: d.contact, kind: td.kind, down: cs.down, side: cs.side, tilt: cs.tilt / D, miss: Math.hypot(miss.x, miss.y), dv: c.dv, lowest: d.lowest };
  // Up again.
  const L = settle(body, c.t, c.r, q, ground);
  const tUp = c.t + 3600;
  const off = liftOff(body, L, tUp);
  const asc = planAscent(body, L.lat, L.lon, L.groundRadius, tUp, 90, height, A);
  const u: Craft = { t: tUp, r: off.r, v: off.v, nose: noseOf(off.q), rate: 0, dv: 0 };
  const a = fly<AscentPhase>(body, u, 'rise', (ph, s) => guideAscent(asc, ph, s), (p) => p === 'orbit', ground, 4 * 3600);
  const el = elementsFromState(u.r, u.v, mu, u.t);
  const ascent = { contact: a.contact, phase: a.phase, peri: el.a * (1 - el.e) - R, apo: el.a * (1 + el.e) - R, dv: u.dv, lowest: a.lowest };
  return { site, range, safe, height, descent, ascent, g: mu / (R * R) };
}

describe('powered descent and ascent on generated worlds', () => {
  const worlds: [string, BodyDef][] = [
    ['small slow moon, 0.03 g', testWorld('fly-tiny', 6.0e5, 0.28, 'airless', 100)],
    ['light airless world, 0.06 g', testWorld('fly-light', 1.0e6, 0.6, 'airless')],
    ['heavy airless world, 0.4 g', testWorld('fly-heavy', 3.8e6, 3.92, 'airless')],
  ];
  for (const [name, def] of worlds) {
    it(`lands on a generated pad and returns to a stable orbit clear of the terrain: ${name}`, () => {
      const res = landAndReturn(def, 2.0e7);
      say(name, JSON.stringify({ site: res.site.name, terrain: res.range, safeOrbitKm: res.safe / 1e3, descent: res.descent, ascent: res.ascent }));
      expect(landability(def).landable).toBe(true);
      expect(landability(def).autopilot).toBe(true);
      expect(res.descent.contact).toBe(true);
      expect(res.descent.kind).toBe('pad');
      expect(res.descent.down).toBeLessThanOrEqual(TOUCHDOWN.down);
      expect(res.descent.side).toBeLessThanOrEqual(TOUCHDOWN.side);
      expect(res.descent.miss).toBeLessThan(20);
      expect(res.descent.lowest).toBeGreaterThan(-0.5);
      expect(res.ascent.contact).toBe(false);
      expect(res.ascent.phase).toBe('orbit');
      expect(res.ascent.peri).toBeGreaterThan(res.range.max + 5000);
      expect(res.ascent.peri).toBeGreaterThan(res.safe - 2000);
    }, 120000);
  }
});

