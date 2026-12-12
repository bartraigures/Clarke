// The Moon's ground near the surface (sim/landings.ts heightMapGround,
// sim/worldground.ts attachHeightMap): the height map made smooth, with fine
// detail, on the 20 m lattice; Midbay Hard exactly where it was; the drawn
// patch the same surface as the physics; its rim on the drawn globe.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Set TRACE=1 to print the figures. */
declare const process: { env: Record<string, string | undefined> };
const say = (...a: unknown[]) => { if (process.env.TRACE) console.log(...a); };
import { elementsFromState, vec3, type Vec3 } from './kepler';
import { heightMapGround } from './landings';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import {
  MIDBAY, PACKET_GEAR, TOUCHDOWN, aimAtPad, bodyFrame, fixedDir, heightMapRadius, levelled, levelledFor, meshGroundRadius, offsetLatLon, padLatLon,
  siteFrame, terrainGround, type HeightMap,
} from './surface';
import { SurfacePilot, choosePad, parkedAt } from './surfacepilot';
import { heightMapSmooth, latticePatch, patchShape, worldOf } from './worldground';
import { rocksNear } from './rockfield';

const T0 = 3.1e8;
const sys = new System(SOL);
sys.update(T0);
const moon = sys.get('moon');
const R = moon.def.radius, MU = moon.def.mu;
const info = JSON.parse(readFileSync(new URL('../../public/textures/moon_height.json', import.meta.url), 'utf8'));
const bin = readFileSync(new URL('../../public/textures/moon_height.bin', import.meta.url));
const MAP: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
const OLD = terrainGround(MAP, R, levelledFor('moon'));
const GROUND = heightMapGround(moon.def, MAP);
const SITES = [MIDBAY];

const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const D = Math.PI / 180;

describe('the Moon\'s ground near the surface', () => {
  it('is the map made smooth: through the samples at their centres, no steps between', () => {
    const sm = heightMapSmooth(MAP);
    // At a sample's centre the bicubic is the sample itself.
    for (const [x, y] of [[1451, 720], [100, 300], [2000, 1000]]) {
      const lon = ((x + 0.5) / MAP.width) * 360 - 180, lat = 90 - ((y + 0.5) / MAP.height) * 180;
      expect(sm(lat, lon)).toBeCloseTo(MAP.base + MAP.scale * MAP.data[y * MAP.width + x], 6);
    }
    // Continuous: 1 m steps change it by centimetres, at most (slopes, not steps), also across the 180 deg seam.
    let worst = 0;
    for (let k = 0; k < 2000; k++) {
      const lat = -80 + 160 * ((k * 0.6180339) % 1), lon = -180 + 360 * ((k * 0.7548776) % 1);
      const q = offsetLatLon(lat, lon, 1, 0, R);
      worst = Math.max(worst, Math.abs(sm(q.lat, q.lon) - sm(lat, lon)));
    }
    const seam = Math.abs(sm(12.3, 179.99999) - sm(12.3, -179.99999));
    say('bicubic: worst change over 1 m', worst.toFixed(3), 'm; across the seam', seam.toExponential(2));
    expect(worst).toBeLessThan(1.5); // the steepest crater walls: about 50 deg
    expect(seam).toBeLessThan(0.2); // the two points are 0.6 m apart
  });

  it('leaves Midbay Hard exactly where it was: ground radius, pads, base frame', () => {
    // The site's centre and its levelled reach: the site's radius, as before.
    expect(GROUND(MIDBAY.lat, MIDBAY.lon)).toBeCloseTo(MIDBAY.groundRadius, 6);
    expect(GROUND(MIDBAY.lat, MIDBAY.lon)).toBeCloseTo(OLD(MIDBAY.lat, MIDBAY.lon), 6);
    // Every pad: the apron's plane, identical to the old ground.
    for (const pad of MIDBAY.pads) {
      const p = padLatLon(MIDBAY, pad);
      expect(GROUND(p.lat, p.lon)).toBeCloseTo(aimAtPad(MIDBAY, pad).groundRadius, 6);
      expect(GROUND(p.lat, p.lon)).toBe(OLD(p.lat, p.lon));
    }
    // The whole apron is the same plane as before.
    for (let k = 0; k < 200; k++) {
      const a = (k * 2.399963) % (2 * Math.PI), d = 1490 * Math.sqrt((k + 0.5) / 200);
      const q = offsetLatLon(MIDBAY.lat, MIDBAY.lon, d * Math.sin(a), d * Math.cos(a), R);
      expect(GROUND(q.lat, q.lon)).toBe(OLD(q.lat, q.lon));
    }
    // Within the levelled reach (12 km) outside the apron: the site's sphere, easing from the plane over 400 m;
    // the old ground had the drawn mesh's chords there (up to 2.5 m under it).
    for (const d of [2500, 5000, 9000, 11500]) {
      const q = offsetLatLon(MIDBAY.lat, MIDBAY.lon, d, 0, R);
      expect(Math.abs(GROUND(q.lat, q.lon) - MIDBAY.groundRadius)).toBeLessThan(0.01);
      expect(Math.abs(GROUND(q.lat, q.lon) - OLD(q.lat, q.lon))).toBeLessThan(4);
    }
    // The base model is placed by siteFrame from the site's constants, which are untouched.
    expect(MIDBAY.groundRadius).toBe(1737400 - 680.5);
    const fr = siteFrame(moon, MIDBAY, T0);
    expect(Math.hypot(fr.origin.x, fr.origin.y, fr.origin.z)).toBeCloseTo(MIDBAY.groundRadius, 6);
  });

  it('is the same surface the close-up patch is drawn with (ray-cast its level-0 triangles)', () => {
    for (const [lat, lon] of [[-23.4, 141.7], [MIDBAY.lat + 0.3, MIDBAY.lon + 0.05], [14.1, -56.8], [0.3, 179.995]]) {
      const patch = latticePatch(moon.def, lat, lon, { sites: SITES, cells: 16, levels: 2 });
      const c = { lat: patch.lat, lon: patch.lon, r0: patch.r0 };
      const U = fixedDir(c.lat, c.lon), cl = Math.cos(c.lat * D), sl = Math.sin(c.lat * D), co = Math.cos(c.lon * D), so = Math.sin(c.lon * D);
      const E = vec3(-so, co, 0), N = vec3(-sl * co, -sl * so, cl);
      const P = (k: number) => add(add(add(mul(U, c.r0), mul(E, patch.positions[3 * k])), mul(N, patch.positions[3 * k + 1])), mul(U, patch.positions[3 * k + 2]));
      const L = worldOf(moon.def)!.lattice;
      let tested = 0, worst = 0;
      for (let n = 0; n < 120; n++) {
        const la = c.lat + (((n * 0.618) % 1) - 0.5) * 14 * L.dlat, lo = c.lon + (((n * 0.7548) % 1) - 0.5) * 14 * L.dlon;
        const dir = fixedDir(la, lo);
        for (let t = 0; t < 16 * 16 * 6; t += 3) {
          const a = P(patch.indices[t]), b = P(patch.indices[t + 1]), q = P(patch.indices[t + 2]);
          const nrm = cross(sub(b, a), sub(q, a));
          const rr = dot(nrm, a) / dot(nrm, dir);
          const x = mul(dir, rr), v0 = sub(b, a), v1 = sub(q, a), v2 = sub(x, a);
          const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1), dd = d00 * d11 - d01 * d01;
          const bv = (d11 * d20 - d01 * d21) / dd, bw = (d00 * d21 - d01 * d20) / dd;
          if (bv >= -1e-9 && bw >= -1e-9 && bv + bw <= 1 + 1e-9) {
            tested++;
            worst = Math.max(worst, Math.abs(rr - GROUND(la, lo)));
            break;
          }
        }
      }
      say(`Moon patch at ${lat},${lon} vs physics: ${tested} points, worst ${worst.toExponential(2)} m`);
      expect(tested).toBeGreaterThan(100);
      expect(worst).toBeLessThan(0.02);
    }
  });

  it('meets the drawn globe at the patch\'s rim: no step, no gap (and the globe\'s chords are inside the patch, hidden)', () => {
    const drawnGlobe = (la: number, lo: number) => meshGroundRadius(la, lo, levelled((u, y) => heightMapRadius(MAP, u, y), levelledFor('moon'), R));
    for (const [lat, lon] of [[-23.4, 141.7], [MIDBAY.lat, MIDBAY.lon + 0.2], [45, 10]]) {
      const shape = patchShape(moon.def, lat, lon, { sites: SITES });
      let worst = 0, sum = 0, sagWorst = 0;
      for (let k = 0; k < 72; k++) {
        const a = (k / 72) * 2 * Math.PI;
        const q = offsetLatLon(shape.lat, shape.lon, shape.maskRadius * Math.sin(a), shape.maskRadius * Math.cos(a), R);
        const step = Math.abs(shape.radiusAt(q.lat, q.lon) - drawnGlobe(q.lat, q.lon));
        worst = Math.max(worst, step);
        sum += step;
        // How far the globe's 7 km chords stand from the fine ground half-way in (what the hole hides).
        const h = offsetLatLon(shape.lat, shape.lon, 0.3 * shape.maskRadius * Math.sin(a), 0.3 * shape.maskRadius * Math.cos(a), R);
        sagWorst = Math.max(sagWorst, Math.abs(drawnGlobe(h.lat, h.lon) - GROUND(h.lat, h.lon)));
      }
      say(`Moon rim at ${lat},${lon}: mask radius ${shape.maskRadius.toFixed(0)} m, step patch/globe mean ${(sum / 72).toFixed(2)} m worst ${worst.toFixed(2)} m; globe vs fine ground inside: up to ${sagWorst.toFixed(0)} m`);
      // The patch's vertices out there (640 m apart) are ON the globe's 7 km triangles; between them the step is only where a
      // globe edge (a kink) crosses a patch cell: metres on average, tens at worst on steep crater walls, 18 km from the ship.
      expect(sum / 72).toBeLessThan(5);
      expect(worst).toBeLessThan(40);
    }
  });

  it('has rocks to see on the open regolith near Midbay (3.5 km west of the base, where the levelled ground is)', () => {
    const q = offsetLatLon(MIDBAY.lat, MIDBAY.lon, -3500, 0, R);
    const near = rocksNear(moon.def, SITES, q.lat, q.lon, 50), big = rocksNear(moon.def, SITES, q.lat, q.lon, 300, 1);
    say(`Moon, 3.5 km west of Midbay: ${near.length} rocks within 50 m (largest ${Math.max(0, ...near.map((r) => r.size)).toFixed(2)} m), ${big.length} of 1 m+ within 300 m`);
    expect(near.length).toBeGreaterThan(15);
    expect(big.length).toBeGreaterThan(10);
  });

  it('is quick to ask (the landing readout asks it every frame)', () => {
    let t = performance.now(), acc = 0;
    for (let k = 0; k < 20000; k++) acc += GROUND(MIDBAY.lat + 0.3 + k * 1e-6, MIDBAY.lon + 0.2);
    const us = ((performance.now() - t) / 20000) * 1000;
    t = performance.now();
    for (let k = 0; k < 20000; k++) acc += GROUND(-23.4 + ((k * 0.618) % 1) * 0.5, 141.7 + ((k * 0.7548) % 1) * 0.5);
    const scattered = ((performance.now() - t) / 20000) * 1000;
    say(`Moon ground: ${us.toFixed(2)} us a call near one place, ${scattered.toFixed(2)} us scattered over 15 km`);
    expect(Number.isFinite(acc)).toBe(true);
    expect(us).toBeLessThan(50);
  });

  it('is built in time slices quick enough (Moon patch)', () => {
    const t = performance.now();
    const p = latticePatch(moon.def, -23.4, 141.7, { sites: SITES, detail: { lat: -23.4, lon: 141.7, period: 4096 } });
    const ms = performance.now() - t;
    say(`Moon patch: ${p.count} vertices, ${p.indices.length / 3} triangles, ${ms.toFixed(0)} ms in all`);
    expect(ms).toBeLessThan(3000);
  });
});

function qAxes(x: Vec3, y: Vec3, z: Vec3): [number, number, number, number] {
  const tr = x.x + y.y + z.z;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    return [(y.z - z.y) * s, (z.x - x.z) * s, (x.y - y.x) * s, 0.25 / s];
  }
  if (x.x > y.y && x.x > z.z) {
    const s = 2 * Math.sqrt(1 + x.x - y.y - z.z);
    return [0.25 * s, (y.x + x.y) / s, (z.x + x.z) / s, (y.z - z.y) / s];
  }
  if (y.y > z.z) {
    const s = 2 * Math.sqrt(1 + y.y - x.x - z.z);
    return [(y.x + x.y) / s, 0.25 * s, (z.y + y.z) / s, (z.x - x.z) / s];
  }
  const s = 2 * Math.sqrt(1 + z.z - x.x - y.y);
  return [(z.x + x.z) / s, (z.y + y.z) / s, 0.25 * s, (x.y - y.x) / s];
}

describe('the landing autopilot on the Moon\'s new ground', () => {
  function packet(ahead: number): Ship {
    const t = T0, f = bodyFrame(moon, t), site = siteFrame(moon, MIDBAY, t);
    const x = { ...site.up }, y0 = f.z;
    const e = { x: y0.y * x.z - y0.z * x.y, y: y0.z * x.x - y0.x * x.z, z: y0.x * x.y - y0.y * x.x };
    const ro = R + 50e3, vc = Math.sqrt(MU / ro), c = Math.cos(ahead), s = Math.sin(ahead);
    const r = vec3((x.x * c + e.x * s) * ro, (x.y * c + e.y * s) * ro, (x.z * c + e.z * s) * ro);
    const v = vec3((-x.x * s + e.x * c) * vc, (-x.y * s + e.y * c) * vc, (-x.z * s + e.z * c) * vc);
    const ship = new Ship(moon, elementsFromState(r, v, MU, t), t);
    ship.groundOf = (b: Body) => (b === moon ? GROUND : null);
    ship.obstacle = parkedAt;
    const n = { x: v.x / vc, y: v.y / vc, z: v.z / vc }, up = { x: r.x / ro, y: r.y / ro, z: r.z / ro };
    const side = { x: up.y * n.z - up.z * n.y, y: up.z * n.x - up.x * n.z, z: up.x * n.y - up.y * n.x };
    ship.q = qAxes(n, side, { x: n.y * side.z - n.z * side.y, y: n.z * side.x - n.x * side.z, z: n.x * side.y - n.y * side.x });
    return ship;
  }
  const fly = (p: SurfacePilot) => {
    let lowest = Infinity;
    while (!p.done && p.ship.t - T0 < 6 * 3600) {
      const gc = p.ship.groundClearance(GROUND);
      p.flyTo(p.ship.t + (gc < 3000 ? 1 : 60));
      if (!p.ship.landed && !p.ship.crashed) lowest = Math.min(lowest, p.ship.groundClearance(GROUND));
    }
    return lowest;
  };

  it('puts her down on a Midbay pad, gently, as before', () => {
    const ship = packet(-2.2);
    const pad = choosePad(MIDBAY, ship, moon)!;
    const p = SurfacePilot.land(ship, moon, { kind: 'pad', site: 'midbay', pad: pad.id });
    const lowest = fly(p);
    const td = ship.touchdown!;
    say('Midbay on the new ground:', td.kind, td.down.toFixed(2), td.side.toFixed(2), (td.tilt / D).toFixed(2), 'lowest', lowest.toFixed(1));
    expect(p.failed).toBe('');
    expect(td.kind).toBe('pad');
    expect(td.down).toBeLessThanOrEqual(TOUCHDOWN.down);
    expect(lowest).toBeGreaterThan(-0.5);
    expect(ship.landed!.groundRadius).toBeCloseTo(aimAtPad(MIDBAY, pad).groundRadius, 2);
    void PACKET_GEAR;
  });

  it('puts her down on open ground 30 km short of Midbay', () => {
    const ship = packet(-2.2);
    const q = offsetLatLon(MIDBAY.lat, MIDBAY.lon, -30e3, 2e3, R);
    const p = SurfacePilot.land(ship, moon, { kind: 'point', lat: q.lat, lon: q.lon });
    const lowest = fly(p);
    const td = ship.touchdown!;
    say('open ground on the new ground:', td.kind, td.down.toFixed(2), td.side.toFixed(2), (td.tilt / D).toFixed(2), 'lowest', lowest.toFixed(1));
    expect(p.failed).toBe('');
    expect(['ground', 'hard']).toContain(td.kind);
    expect(td.down).toBeLessThanOrEqual(TOUCHDOWN.down);
    expect(ship.crashed).toBe(false);
  });
});
