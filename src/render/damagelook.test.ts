// The damage atlas's rows (render/damagelook.ts): marks packed as hitmarks.ts lays them out, the buckets
// along her length, missing radiator panels moved onto the model's panels, and nothing for a sound ship.
import { describe, expect, test } from 'vitest';
import { vec3 } from '../sim/kepler';
import { GLOW, type Mark } from '../sim/hitmarks';
import { soundParts } from '../sim/damage';
import { BUCKETS, BUCKET_COL, EXTRA_COL, ROW_TEXELS, SLOTS, damageSignature, needsRow, packDamageRow, reach } from './damagelook';
import { panelCell } from '../sim/debris';

const mark = (o: Partial<Mark>): Mark => ({ kind: 'hole', part: 'hold', at: vec3(0, 0, 5), n: vec3(0, 0, 1), size: 0.35, energy: 1e8, t: 0, harm: 0.01, hits: 1, ...o });
const row = () => new Float32Array(ROW_TEXELS * 4);
/** The mark indexes in bucket b. */
const bucket = (out: Float32Array, b: number) => Array.from(out.subarray((BUCKET_COL + (b * SLOTS) / 4) * 4, (BUCKET_COL + ((b + 1) * SLOTS) / 4) * 4)).filter((i) => i >= 0);
/** The bucket a point along her axis falls in. */
const bucketAt = (out: Float32Array, x: number) => Math.min(BUCKETS - 1, Math.max(0, Math.floor((x - out[EXTRA_COL * 4 + 1]) * out[EXTRA_COL * 4 + 2])));

describe('damage rows', () => {
  test('a sound ship needs no row; a weak structure or any mark does', () => {
    expect(needsRow(null)).toBe(false);
    expect(needsRow({ marks: [], parts: soundParts() })).toBe(false);
    expect(needsRow({ marks: [], parts: { ...soundParts(), structure: 0.5 } })).toBe(true);
    expect(needsRow({ marks: [mark({})] })).toBe(true);
  });

  test('marks go in as hitmarks.ts packs them, with the count and structure in the extras', () => {
    const out = row();
    const r = packDamageRow({ marks: [mark({ at: vec3(-30, 0, 5) }), mark({ kind: 'dent', at: vec3(20, 4, 0), n: vec3(0, 1, 0), size: 4, depth: 0.3 })], parts: { ...soundParts(), structure: 0.4 } }, 10, null, out);
    expect(r.count).toBe(2);
    expect(out[0]).toBe(-30);
    expect(out[3]).toBeCloseTo(0.35);
    expect(out[16]).toBe(20);
    expect(out[16 + 7]).toBe(1 + 16 * 6); // dent on the hold
    expect(out[16 + 11]).toBeCloseTo(0.3); // its depth
    expect(out[EXTRA_COL * 4]).toBe(2);
    expect(out[EXTRA_COL * 4 + 3]).toBeCloseTo(0.4);
    expect(out[EXTRA_COL * 4 + 7]).toBe(0); // no radiator panels given
    // An empty slot after them.
    expect(out[2 * 16 + 7]).toBe(15);
  });

  test('each bucket holds exactly the marks whose reach covers it', () => {
    const out = row();
    const marks = [mark({ at: vec3(-40, 0, 5) }), mark({ at: vec3(0, 0, 5) }), mark({ kind: 'cut', at: vec3(30, 0, 5), to: vec3(36, 0, 5), size: 0.1, glow: GLOW.cut, cool: 1e-11 })];
    packDamageRow({ marks }, 0, null, out);
    expect(bucket(out, bucketAt(out, -40))).toEqual([0]);
    expect(bucket(out, bucketAt(out, 0))).toEqual([1]);
    expect(bucket(out, bucketAt(out, 33))).toEqual([2]);
    expect(bucket(out, bucketAt(out, 20))).toEqual([]);
    // Every mark is in the buckets its reach spans, and in no other.
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i], rr = reach(m.kind, m.size);
      const lo = Math.min(m.at.x, m.to?.x ?? m.at.x) - rr, hi = Math.max(m.at.x, m.to?.x ?? m.at.x) + rr;
      for (let b = 0; b < BUCKETS; b++) {
        const x0 = out[EXTRA_COL * 4 + 1] + b / out[EXTRA_COL * 4 + 2], x1 = x0 + 1 / out[EXTRA_COL * 4 + 2];
        expect(bucket(out, b).includes(i), `mark ${i} bucket ${b}`).toBe(!(hi < x0 || lo > x1));
      }
    }
  });

  test('a crowded bucket keeps the worst SLOTS marks, holes before scorch', () => {
    const marks: Mark[] = [];
    for (let i = 0; i < 20; i++) marks.push(mark({ kind: i < 10 ? 'scorch' : 'hole', at: vec3(i * 0.01, 0, 5), size: 1 }));
    const out = row();
    packDamageRow({ marks }, 0, null, out);
    const b = bucket(out, bucketAt(out, 0.1));
    expect(b.length).toBe(SLOTS);
    for (let i = 10; i < 20; i++) expect(b).toContain(i);
  });

  test('a missing radiator panel goes onto its wing by its cell, one cell big', () => {
    const out = row();
    const wings = [-1, 1].map((sd) => ({ x0: -36, x1: -22, ry: sd * 2, rz: 4, dy: sd * 0.8, dz: 0.6, h: 6, thick: 0.15 }));
    const rad = { x0: -36, x1: -22, cells: 24, wings };
    packDamageRow({ marks: [mark({ kind: 'gone', part: 'radiators', at: vec3(-9, 3, 9), cell: 5 }), mark({ kind: 'gone', part: 'tanks', at: vec3(-27, 0, 9), size: 1.2, cell: 1 })] }, 0, rad, out);
    const c = panelCell(rad, 5)!;
    expect(out[0]).toBeCloseTo(c.xc);
    expect(out[1]).toBe(c.wing);
    expect(out[2]).toBeCloseTo(c.sc);
    expect(out[3]).toBeCloseTo(c.cw);
    expect(out[9]).toBeCloseTo(c.ch);
    expect(out[10]).toBeCloseTo(0.15);
    expect(out[16]).toBe(-27); // not a radiator: where it was
    const e = EXTRA_COL * 4;
    expect([out[e + 4], out[e + 5], out[e + 6], out[e + 7], out[e + 9]]).toEqual([-36, -22, 24, 1, 2]);
    expect(Array.from(out.subarray(e + 12, e + 20))).toEqual([-2, 4, -0.8, 0.6, 2, 4, 0.8, 0.6].map((v) => Math.fround(v)));
    // No wings found (a band of radiator round her): drawn as D1 has it, where it was.
    const band = row();
    packDamageRow({ marks: [mark({ kind: 'gone', part: 'radiators', at: vec3(-9, 3, 9), cell: 5 })] }, 0, { ...rad, wings: [] }, band);
    expect(band[0]).toBe(-9);
    expect(band[e + 7]).toBe(0);
  });

  test('glowing marks make the row hot (packed again each frame), cooled ones do not', () => {
    const cut = mark({ kind: 'cut', to: vec3(3, 0, 5), size: 0.1, glow: GLOW.cut, cool: 1e-10, t: 0 });
    expect(packDamageRow({ marks: [cut] }, 1, null, row()).hot).toBe(true);
    expect(packDamageRow({ marks: [cut] }, 1e7, null, row()).hot).toBe(false);
  });

  test('the signature changes with the marks and the structure, not otherwise', () => {
    const a = [mark({}), mark({ kind: 'dent', at: vec3(3, 0, 5), depth: 0.2 })];
    const s0 = damageSignature({ marks: a, parts: soundParts() });
    expect(damageSignature({ marks: a.map((m) => ({ ...m })), parts: soundParts() })).toBe(s0);
    expect(damageSignature({ marks: [a[0], { ...a[1], depth: 0.3 }], parts: soundParts() })).not.toBe(s0);
    expect(damageSignature({ marks: a, parts: { ...soundParts(), structure: 0.6 } })).not.toBe(s0);
    expect(damageSignature({ marks: [...a, mark({ kind: 'patch', at: vec3(9, 0, 5) })], parts: soundParts() })).not.toBe(s0);
  });
});
