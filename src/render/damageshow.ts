// The marks space.damage.show() puts on a ship (docs/damage-visuals.md D1):
// a test set laid out on one flank round her middle, where space.damage.view()
// looks, each kind spread out so none merge (hitmarks.ts addMark). Pure: the
// gate test (damageshow.test.ts) casts each onto every class's model.
//
// Marks are placed on her body's hull spheres (sim/hulls.ts) as the sim
// places them, read as a long body: a slice at the mark's place along her,
// its radius and centre between the two spheres either side.
import { GLOW, HOLE_SIZE, addMark, coolRate, dentSize, type Mark, type MarkHolder, type MarkKind } from '../sim/hitmarks';
import { nearestParts, type SubId } from '../sim/damage';
import type { HullSphere } from '../sim/hulls';
import { vec3, type Vec3 } from '../sim/kepler';

/** The kinds show() takes one at a time ('all': a representative set). */
export const SHOW_KINDS: readonly MarkKind[] = ['scorch', 'dent', 'hole', 'cut', 'pits', 'heat', 'gone', 'patch'];

const offAxis = (s: HullSphere) => Math.hypot(s.at.y, s.at.z) > Math.max(2 * s.r, 5);

/** Her body (spheres on her axis), sorted along her. */
function bodyOf(hull: readonly HullSphere[]): HullSphere[] {
  const b = hull.filter((s) => !offAxis(s));
  return (b.length ? b : [...hull]).sort((a, c) => a.at.x - c.at.x);
}

/** Her body's extent along her (centres of the end spheres), m. */
export function bodySpan(hull: readonly HullSphere[]): { x0: number; x1: number } {
  const b = bodyOf(hull);
  return b.length ? { x0: b[0].at.x, x1: b[b.length - 1].at.x } : { x0: -5, x1: 5 };
}

/**
 * A point on her flank at `x` along her: out from her body's slice there
 * toward `F` (her axes, across her) turned `tilt` rad about her axis.
 */
export function flankPoint(hull: readonly HullSphere[], x: number, F: Vec3, tilt = 0): { at: Vec3; n: Vec3; r: number } {
  const b = bodyOf(hull);
  let cy = 0, cz = 0, r = 5;
  if (b.length) {
    const xc = Math.max(b[0].at.x, Math.min(b[b.length - 1].at.x, x));
    let i = 0;
    while (i < b.length - 2 && b[i + 1].at.x < xc) i++;
    const s0 = b[i], s1 = b[Math.min(b.length - 1, i + 1)];
    const f = s1.at.x > s0.at.x ? (xc - s0.at.x) / (s1.at.x - s0.at.x) : 0;
    cy = s0.at.y + f * (s1.at.y - s0.at.y);
    cz = s0.at.z + f * (s1.at.z - s0.at.z);
    r = s0.r + f * (s1.r - s0.r);
  }
  const l = Math.hypot(F.y, F.z) || 1, fy = F.y / l, fz = F.z / l;
  const c = Math.cos(tilt), s = Math.sin(tilt);
  const n = vec3(0, fy * c - fz * s, fy * s + fz * c);
  return { at: vec3(x, cy + n.y * r, cz + n.z * r), n, r };
}

/**
 * Marks of `kind` (or the representative set, 'all') on her flank F round
 * her middle, at game time t: added to h.list (merging as any mark does).
 * `L` is her length, m. Returns the marks as kept.
 */
export function showMarks(h: MarkHolder, kind: string, count: number, F: Vec3, t: number, L: number): Mark[] | string {
  const span = bodySpan(h.hull);
  const s = Math.max(1.2, 0.04 * L); // the layout's unit, m (4.5 m on the Packet)
  const mid = Math.max(span.x0, Math.min(span.x1, 0));
  const clampX = (x: number) => Math.max(span.x0, Math.min(span.x1, x));
  const made: Mark[] = [];
  const put = (k: MarkKind, x: number, tilt: number, extra: Partial<Mark> & { size: number }, part?: SubId) => {
    const p = flankPoint(h.hull, clampX(x), F, tilt);
    const m: Mark = { kind: k, part: part ?? nearestParts(h.layout, p.at)[0], at: p.at, n: p.n, t, energy: 1e8, harm: 0.01, hits: 1, ...extra };
    made.push(addMark(h.list, m));
    return p;
  };
  const cut = (x: number, tilt: number, len: number, age: number, width = 0.12) => {
    const p = flankPoint(h.hull, clampX(x), F, tilt);
    const q = flankPoint(h.hull, clampX(x + len), F, tilt - 0.02 * len / Math.max(1, p.r));
    made.push(addMark(h.list, { kind: 'cut', part: nearestParts(h.layout, p.at)[0], at: p.at, n: p.n, to: q.at, size: width, t: t - age, energy: 1e8, harm: 0.01, hits: 1, glow: GLOW.cut, cool: coolRate(10) }));
  };
  const hole = (x: number, tilt: number, scale: number, hot: boolean) =>
    put('hole', x, tilt, { size: HOLE_SIZE * scale, ...(hot ? { glow: GLOW.hole, cool: coolRate(10) } : {}) });
  const dent = (x: number, tilt: number, depth: number) => {
    const p = flankPoint(h.hull, clampX(x), F, tilt);
    put('dent', x, tilt, { size: dentSize(depth, p.r), depth });
  };
  const alt = (k: number) => (k % 2 ? -1 : 1);
  const one: Record<string, (k: number) => void> = {
    scorch: (k) => put('scorch', mid + (k - (count - 1) / 2) * 1.6 * s, alt(k) * 0.12, { size: 1.1 * s }),
    dent: (k) => dent(mid + (k - (count - 1) / 2) * 0.9 * s, alt(k) * 0.15, [0.08, 0.05, 0.11][k % 3]),
    hole: (k) => hole(mid + (k - (count - 1) / 2) * 0.6 * s, alt(k) * 0.18, [1.2, 0.9, 1.5, 1][k % 4], k === 0),
    cut: (k) => cut(mid - 0.8 * s, (k - (count - 1) / 2) * 0.16, (1.2 + 0.25 * (k % 3)) * s, [0, 20, 90, 600][k % 4], 0.1 + 0.03 * (k % 3)),
    pits: (k) => put('pits', mid + (k - (count - 1) / 2) * 1.1 * s, alt(k) * 0.12, { size: 0.9 * s, glow: k === 0 ? GLOW.pits : undefined, cool: coolRate(10) }),
    heat: (k) => put('heat', mid + (k - (count - 1) / 2) * 1.6 * s, alt(k) * 0.1, { size: 1.2 * s, face: (['side', 'belly', 'nose', 'tail'] as const)[k % 4], glow: k ? 0 : 1100, cool: coolRate(5) }),
    gone: (k) => put('gone', mid, 0, { size: 1, cell: 2 * k + 3 }, 'radiators'),
    patch: (k) => put('patch', mid + (k - (count - 1) / 2) * 0.7 * s, alt(k) * 0.15, { size: 1.4 + 0.3 * (k % 3), was: 'hole', t: t - k * 60 * 86400 }),
  };
  if (kind === 'all') {
    // As the concept has it: a long laser slot with soot streaked along it, slug holes either side, a deep dent, a pellet splash, patches.
    cut(mid - 2.2 * s, 0.04, 3.2 * s, 0, 0.14);
    cut(mid + 0.6 * s, -0.3, 1.1 * s, 600, 0.1);
    put('scorch', mid - 0.8 * s, 0.02, { size: 1.3 * s });
    hole(mid - 1.7 * s, 0.24, 1.5, true);
    hole(mid - 1.1 * s, -0.2, 1.1, false);
    hole(mid + 0.3 * s, 0.32, 0.9, false);
    hole(mid + 1.8 * s, -0.22, 1.3, false);
    dent(mid + 1.0 * s, -0.45, 0.1);
    put('pits', mid + 2.6 * s, 0.2, { size: 0.9 * s });
    put('patch', mid - 3.1 * s, -0.35, { size: 1.6, was: 'hole' });
    put('patch', mid + 3.2 * s, 0.38, { size: 1.3, was: 'hole', t: t - 60 * 86400 });
    for (let k = 0; k < 3; k++) one.gone(k);
    return made;
  }
  const f = one[kind];
  if (!f) return `No kind ${kind} (all, ${SHOW_KINDS.join(', ')})`;
  for (let k = 0; k < count; k++) f(k);
  return made;
}
