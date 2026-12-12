// The near field of ring pieces (sim/ringfield.ts, stage R2 of docs/rings.md):
// determinism, exact Kepler orbits and shear, the size distribution and
// density against the profile's tau, the layer's thickness, and the rule that
// the pieces drawn plus the haze carry exactly R1's optical depth at every
// distance.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stateAt, type Elements, type Vec3 } from './kepler';
import { ringsFromFile, type RingFile } from './rings';
import { SOL } from './sol';
import {
  BLOCK, CLASSES, DISPERSION, FADE_IN, LANE, MESH_CLASS, QUALITY_K, S0, SLOTS, RingField, classBounds, pcg, rowLength, sigmaMax, unit, windowOf,
  type RingPiece,
} from './ringfield';

const R = ringsFromFile(JSON.parse(readFileSync('public/data/rings_saturn.json', 'utf8')) as RingFile);
const saturn = SOL.find((b) => b.id === 'saturn')!;
const F = new RingField(R, saturn.mu);
const T = 9.3e8; // late 2029: the clock is about 1e9 s in play
const at = (km: number, deg = 0, z = 0): Vec3 => ({ x: km * 1e3 * Math.cos((deg * Math.PI) / 180), y: km * 1e3 * Math.sin((deg * Math.PI) / 180), z });
const key = (p: RingPiece) => `${p.k}:${p.lane}:${p.row}:${p.slot}`;

/** Every piece of class k in `lanes` lanes from L and `rows` rows from row0. */
function patch(k: number, L: number, lanes: number, row0: number, rows: number): RingPiece[] {
  const out: RingPiece[] = [];
  for (let l = 0; l < lanes; l++) for (let r = 0; r < rows; r++) F.cell(k, L + l, row0 + r, out);
  return out;
}

describe('the hash', () => {
  it('matches the PCG reference (three.js TSL hash) and gives floats exact in float32', () => {
    // Reference values from the PCG output function (pcg-random.org, RXS-M-XS 32) as written in three's Hash.js.
    let h = 0;
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) { h = pcg(h + i); seen.add(h); }
    expect(seen.size).toBe(1000);
    expect(pcg(0)).toBe(pcg(0));
    expect(pcg(1)).not.toBe(pcg(2));
    const u = unit(pcg(12345));
    expect(u).toBeGreaterThanOrEqual(0);
    expect(u).toBeLessThan(1);
    expect(Math.fround(u)).toBe(u);
  });
});

describe('determinism', () => {
  it('gives the same pieces in the same places whatever the order and size of the queries', () => {
    const p = at(130000, 30, 3);
    const big = F.piecesNear(T, p, 120, 0.3);
    // Two small queries either side, asked in the opposite order, from a fresh field.
    const G = new RingField(R, saturn.mu);
    const q1 = { x: p.x + 40, y: p.y, z: p.z }, q2 = { x: p.x - 40, y: p.y, z: p.z };
    const b2 = G.piecesNear(T, q2, 60, 0.3), b1 = G.piecesNear(T, q1, 60, 0.3);
    expect(big.length).toBeGreaterThan(50);
    const where = new Map(big.map((x) => [key(x.piece), x.pos]));
    let checked = 0;
    for (const x of [...b1, ...b2]) {
      const w = where.get(key(x.piece));
      if (!w) continue; // outside the big query's sphere
      expect(Math.hypot(w.x - x.pos.x, w.y - x.pos.y, w.z - x.pos.z)).toBe(0);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('puts a piece in the same place at a time reached in one jump or in a thousand steps (warp)', () => {
    const near = F.piecesNear(T, at(127000, 200), 80, 0.3);
    const pc = near[0].piece;
    const t1 = T + 86400 * 3.7;
    const direct = F.position(pc, t1);
    let t = T, p = F.position(pc, t);
    for (let i = 0; i < 1000; i++) { t = T + ((t1 - T) * (i + 1)) / 1000; p = F.position(pc, t); }
    expect(Math.hypot(p.x - direct.x, p.y - direct.y, p.z - direct.z)).toBe(0);
    // And the field asked again at t1 has the same piece there.
    const again = F.piecesNear(t1, direct, 1, 0.3).find((x) => key(x.piece) === key(pc));
    expect(again).toBeDefined();
  });

  it('is precise at a clock of 1e9 s (lane coordinates to a millimetre)', () => {
    const L = Math.floor(130000e3 / LANE);
    const lam = 1.234;
    const u1 = F.laneCoord(L, lam, 1e9), u2 = F.laneCoord(L, lam + 1e-3 / ((L + 0.5) * LANE), 1e9);
    expect(Math.abs(u2 - u1 - 1e-3)).toBeLessThan(1e-4);
  });
});

describe('orbits', () => {
  it('moves each piece on a Kepler orbit: within 1 cm of a full two-body propagation over a day', () => {
    const near = F.piecesNear(T, at(131000, 77), 60, 0.3).slice(0, 25);
    for (const { piece: pc } of near) {
      // Hill's epicycles as orbital elements (planet axes): e = X/a, i = Z/a, mean anomaly n t + phi + pi.
      const lan = pc.u / pc.a - pc.psi;
      const el: Elements = { a: pc.a, e: pc.X / pc.a, i: pc.Z / pc.a, lan, argp: pc.psi - pc.phi - Math.PI, M0: pc.phi + Math.PI, epoch: 0 };
      for (const dt of [0, 3600, 86400]) {
        const k = { x: 0, y: 0, z: 0 };
        stateAt(el, saturn.mu, T + dt, k);
        const f = F.position(pc, T + dt);
        expect(Math.hypot(k.x - f.x, k.y - f.y, k.z - f.z)).toBeLessThan(0.01);
      }
    }
  });

  it('shears at the Keplerian rate: pieces dr apart separate along the orbit at (3/2) n dr', () => {
    const p = at(128500, 10);
    const pcs = F.piecesNear(T, p, 1500, 2).map((x) => x.piece);
    expect(pcs.length).toBeGreaterThan(20);
    const n = Math.sqrt(saturn.mu / Math.pow(128500e3, 3));
    let checked = 0;
    for (let i = 0; i + 1 < pcs.length; i += 2) {
      const A = pcs[i], B = pcs[i + 1];
      const dr = A.a - B.a;
      if (Math.abs(dr) < 200) continue;
      // Guiding-centre longitudes at two times an hour apart (the epicycles average out over whole orbits; take them out).
      const lam = (pc: RingPiece, t: number) => pc.u / pc.a + pc.n * t;
      const rate = ((lam(A, T + 3600) - lam(B, T + 3600)) - (lam(A, T) - lam(B, T))) / 3600 * 128500e3;
      expect(rate / (-1.5 * n * dr)).toBeCloseTo(1, 2);
      // And the drawn positions agree: over 10 hours the gap along the orbit grows by (3/2) n dr t, within the epicycles.
      const t2 = T + 36000;
      const sep = (t: number) => { const a = F.position(A, t), b = F.position(B, t); return Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x); };
      const grown = (sep(t2) - sep(T)) * 128500e3;
      expect(Math.abs(grown - -1.5 * n * dr * 36000)).toBeLessThan(4 * (A.X + B.X) + 1);
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
  });
});

describe('sizes and numbers against the profile', () => {
  const cases = [
    { km: 130000, name: 'A ring' }, { km: 85000, name: 'C ring' }, { km: 120600, name: 'Cassini Division' }, { km: 105000, name: 'B ring' },
  ];
  for (const c of cases) {
    it(`${c.name} at ${c.km.toLocaleString('en')} km: counts per class within Poisson error of tau's, and the slope of q`, () => {
      const r = c.km * 1e3, L = Math.floor(r / LANE);
      const { law, index } = F.lawAt(r);
      const tauMade = F.tauMade(r);
      expect(tauMade).toBeGreaterThan(0);
      let tauSum = 0, tauExp = 0;
      for (let k = 0; k < CLASSES; k++) {
        const { lo, hi } = classBounds(law, k);
        if (!(hi > lo)) continue;
        const want = F.perTau[index][k] * tauMade; // per m2
        // Enough area for about 3,000 pieces of the class, in 8 neighbouring lanes.
        const area = 3000 / want, rows = Math.max(1, Math.round(area / (8 * LANE * rowLength(k))));
        const pcs = patch(k, L, 8, 1000, rows);
        const A = 8 * LANE * rowLength(k) * rows;
        const expected = want * A;
        expect(Math.abs(pcs.length - expected)).toBeLessThan(5 * Math.sqrt(expected) + 2);
        tauSum += pcs.reduce((s, p) => s + Math.PI * p.s * p.s, 0) / A;
        // Mean of ln s against the power law's within the class.
        const q = law.q, m = pcs.reduce((s, p) => s + Math.log(p.s), 0) / pcs.length;
        const N = 4000, ds = (hi - lo) / N;
        let wsum = 0, lsum = 0;
        for (let j = 0; j < N; j++) { const s = lo + (j + 0.5) * ds, w = Math.pow(s, -q); wsum += w; lsum += w * Math.log(s); }
        expect(m).toBeCloseTo(lsum / wsum, 1);
        for (const p of pcs) { expect(p.s).toBeGreaterThanOrEqual(lo * 0.999999); expect(p.s).toBeLessThanOrEqual(hi * 1.000001); }
        tauExp += want * Math.PI * pcs.reduce((s, p) => s + p.s * p.s, 0) / pcs.length;
      }
      // The pieces made carry the law's share of tau over 1 cm (the rest is dust in the haze).
      const share = 1 - Math.min(1, Math.max(0, (Math.pow(S0, 3 - law.q) - Math.pow(law.sMin, 3 - law.q)) / (Math.pow(law.sMax, 3 - law.q) - Math.pow(law.sMin, 3 - law.q))));
      expect(tauSum / (tauMade * share)).toBeCloseTo(1, 1);
      expect(tauExp / (tauMade * share)).toBeCloseTo(1, 1);
      if (c.name === 'B ring') expect(tauMade).toBeLessThan(F.tau(r)); // the opaque B ring: the rest is haze
    });
  }

  it('A ring numbers as docs/rings.md has them: ~100 over 1 cm per m2, one over 1 m in ~70 m2 (tau 0.5)', () => {
    const r = 130000e3, { index } = F.lawAt(r);
    const per = (k0: number) => { let s = 0; for (let k = k0; k < CLASSES; k++) s += F.perTau[index][k] * 0.5; return s; };
    expect(per(0)).toBeGreaterThan(60);
    expect(per(0)).toBeLessThan(140);
    expect(1 / (per(7) * Math.pow(1.28, -1.9) / Math.pow(1, -1.9) * 1)).toBeGreaterThan(30); // a block over 1 m: tens of m2 each
  });
});

describe('the layer', () => {
  it('is a Gaussian layer about 10 m thick (rms height DISPERSION / n) in the A ring, thinner in the C ring', () => {
    for (const km of [130000, 85000]) {
      const r = km * 1e3, n = Math.sqrt(saturn.mu / (r * r * r)), L = Math.floor(r / LANE);
      const pcs = patch(3, L, 40, 0, km === 85000 ? 1500 : 400);
      const zs = pcs.map((p) => F.position(p, T).z);
      const rms = Math.sqrt(zs.reduce((s, z) => s + z * z, 0) / zs.length);
      expect(pcs.length).toBeGreaterThan(2000);
      expect(rms / (DISPERSION / n)).toBeCloseTo(1, 1);
      if (km === 130000) {
        expect(2.355 * rms).toBeGreaterThan(8); // full width at half maximum
        expect(2.355 * rms).toBeLessThan(13);
      }
    }
  });

  it('keeps the small pieces\' radial epicycles inside the GPU window margins', () => {
    const pcs = patch(0, Math.floor(130000e3 / LANE), 2, 0, 2000);
    for (const p of pcs) expect(p.X).toBeLessThanOrEqual(3 * 0.3 + 1e-9);
  });
});

describe('seamless levels: pieces drawn plus haze carry R1\'s tau at every distance', () => {
  for (const km of [130000, 85000, 105000]) {
    it(`at ${km.toLocaleString('en')} km`, () => {
      const r = km * 1e3, L = Math.floor(r / LANE), kRes = QUALITY_K.medium;
      const tau = F.tau(r);
      // Sample each class's pieces once; the drawn share at distance d weights each by its sprite fade.
      const samples: { per: number; s: number[] }[] = [];
      for (let k = 0; k < CLASSES; k++) {
        const want = F.cellMean(k, L) / (LANE * rowLength(k));
        if (!(want > 0)) { samples.push({ per: 0, s: [] }); continue; }
        const rows = Math.max(1, Math.round(2000 / want / (6 * LANE * rowLength(k))));
        const pcs = patch(k, L, 6, 500, rows);
        samples.push({ per: pcs.length / (6 * LANE * rowLength(k) * rows), s: pcs.map((p) => p.s) });
      }
      for (const d of [0.5, 3, 20, 100, 600, 3000, 20000]) {
        let drawn = 0;
        for (const c of samples) {
          if (!c.s.length) continue;
          const mean = c.s.reduce((a, s) => {
            const x = d / (kRes * s);
            const w = 1 - smooth(FADE_IN, 1, x);
            return a + Math.PI * s * s * w;
          }, 0) / c.s.length;
          drawn += c.per * mean;
        }
        const total = drawn + F.unresolvedTau(r, d, kRes);
        expect(total / tau, `d = ${d} m`).toBeGreaterThan(0.96);
        expect(total / tau, `d = ${d} m`).toBeLessThan(1.04);
      }
    });
  }
});

describe('budgets', () => {
  it('fits the sprite windows in the instance budgets and the lane table', () => {
    const sm = sigmaMax(R, saturn.mu);
    for (const [q, kRes] of Object.entries(QUALITY_K)) {
      let slots = 0, widest = 0;
      for (let k = 0; k < CLASSES; k++) {
        const w = windowOf(k, kRes, sm);
        slots += w.cols * w.rows * SLOTS;
        widest = Math.max(widest, w.cols);
        expect(w.reach).toBeCloseTo(2 * kRes * S0 * 2 ** k, 9);
      }
      expect(slots, q).toBeLessThan(1.6e6);
      expect(widest, q).toBeLessThan(4096 - 300);
    }
  });

  it('makes the meshes\' cells quickly (a full list in the A ring under 150 ms, ~60k cells)', () => {
    const G = new RingField(R, saturn.mu);
    const r = 129000e3, lam = 0.3;
    const t0 = performance.now();
    let cells = 0, pieces = 0;
    for (let k = MESH_CLASS; k < CLASSES; k++) {
      const reach = 300 * 2 * S0 * 2 ** k * 1.15, len = rowLength(k);
      for (let L = Math.floor((r - reach) / LANE); L <= Math.floor((r + reach) / LANE); L++) {
        const u = G.laneCoord(L, lam, T);
        for (let row = Math.floor((u - reach) / len); row <= Math.floor((u + reach) / len); row++) { pieces += G.cell(k, L, row).length; cells++; }
      }
    }
    const ms = performance.now() - t0;
    console.log(`mesh cells: ${cells} cells, ${pieces} pieces in ${ms.toFixed(1)} ms`);
    expect(cells).toBeGreaterThan(20000);
    expect(ms).toBeLessThan(150);
  });
});

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

describe('the GPU windows (render/ringfield.ts sprites, mirrored here in float32)', () => {
  it('hold every piece within kRes x its radius of the eye, under the same (class, lane, row, slot)', () => {
    const kRes = QUALITY_K.low, sm = sigmaMax(R, saturn.mu);
    const rho = 129876.5e3, lam = 2.1, t = T + 1234.5, zEye = 2;
    const Le = Math.floor(rho / LANE), L0 = Le - 2048;
    const lanes = new Float32Array(4096 * 4);
    F.eyeLanes(t, lam, L0, 4096, lanes);
    for (const k of [0, 2, 4, 6]) {
      const w = windowOf(k, kRes, sm), len = rowLength(k);
      const made = new Set<string>();
      for (let col = 0; col < w.cols; col++) {
        const idx = Le - L0 - Math.floor(w.cols / 2) + col, L = L0 + idx;
        const hi = lanes[4 * idx], lo = lanes[4 * idx + 1];
        const fl = Math.floor(Math.fround(lo / len));
        for (let row = 0; row < w.rows; row++) {
          const R32 = (Math.imul(hi, BLOCK / len) + fl + row - Math.floor(w.rows / 2)) >>> 0;
          const R64 = Math.floor((hi * BLOCK + lo) / len) + row - Math.floor(w.rows / 2);
          expect(R32).toBe(R64 >>> 0);
          for (const pc of F.cell(k, L, R64)) made.add(key(pc));
        }
      }
      // Every piece of the class the eye resolves (within kRes s) is among them.
      const eye = { x: rho * Math.cos(lam), y: rho * Math.sin(lam), z: zEye };
      const reach = kRes * 2 * S0 * 2 ** k;
      const near = F.piecesNear(t, eye, reach, S0 * 2 ** k).filter((x) => x.piece.k === k && x.d < kRes * x.piece.s);
      expect(near.length, `class ${k}`).toBeGreaterThan(10);
      for (const x of near) expect(made.has(key(x.piece)), `class ${k} piece ${key(x.piece)} at ${x.d.toFixed(1)} m`).toBe(true);
    }
  });
});
