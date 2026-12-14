import { describe, expect, it } from 'vitest';
import {
  DEBRIS, MarkWatch, coolTime, panelCell, radiatorWings, type RadWing, type RadiatorSpan, cooled, deckAir, deckPressure, groundPieces, panelPlace, pieceAt, piecesFor, shardCount, shards, sparks, sunSeen, ventImpulse, ventJets,
  type FxShip, type Piece, type PieceNow,
} from './debris';
import { PACKET_LAYOUT, leakRate, soundParts, type Conditions } from './damage';
import { HULL_MM, coolRate, dentDepth, type Mark } from './hitmarks';
import { panelCut } from '../render/damagelook';
import { vec3 } from './kepler';
import type { HullSphere } from './hulls';

const hull: HullSphere[] = [-40, -20, 0, 20, 40].map((x) => ({ at: vec3(x, 0, 0), r: 6 }));
const now = (): PieceNow => ({ pos: vec3(), angle: 0, T: 0, fade: 1 });
/** Two radiator wings as the Packet's (ships/packet.ts): 5.6 m along her, 4.4 m out, leaning outboard over her back. */
const wing = (side: number): RadWing => ({ x0: -14.3, x1: -8.7, ry: side * 2.27, rz: 4.9, dy: side * Math.sin(0.95), dz: Math.cos(0.95), h: 4.4, thick: 0.15 });
const RAD: RadiatorSpan = { x0: -14.3, x1: -8.7, cells: 24, wings: [wing(1), wing(-1)] };
const fsh: FxShip = { q: [0, 0, 0, 1], rad: RAD, mass: 3e6 };

describe('pieces move as closed forms of time', () => {
  it('a shard is where it is at t whatever frame steps came before', () => {
    const ps = shards({ at: vec3(1, 2, 3), n: vec3(0, 1, 0), t: 100, energy: 3e7, seed: 42, closing: 3 });
    expect(ps.length).toBeGreaterThan(5);
    // Two frame step sizes stepping to the same moments: identical positions (nothing is carried frame to frame).
    for (const p of ps) {
      const a = now(), b = now();
      let ok1 = false, ok2 = false;
      for (let t = 100; t <= 160 + 1e-9; t += 1 / 60) ok1 = pieceAt(p, t, a);
      for (let t = 100; t <= 160 + 1e-9; t += 7.5) ok2 = pieceAt(p, t, b);
      pieceAt(p, 160, a); pieceAt(p, 160, b);
      expect(ok1 || ok2).toBe(true);
      expect(a.pos.x).toBe(b.pos.x); expect(a.pos.y).toBe(b.pos.y); expect(a.pos.z).toBe(b.pos.z);
      expect(a.angle).toBe(b.angle);
      // Straight line from the blow.
      expect(a.pos.x).toBeCloseTo(p.at.x + p.v.x * 60, 9);
    }
  });
  it('the same blow throws the same pieces (seeded)', () => {
    const b = { at: vec3(), n: vec3(1, 0, 0), t: 5, energy: 1e8, seed: 9 };
    expect(sparks('slug', b)).toEqual(sparks('slug', b));
    expect(shards(b, { slug: true })).toEqual(shards(b, { slug: true }));
  });
  it('is gone outside its life, and not before it was made', () => {
    const [p] = shards({ at: vec3(), n: vec3(0, 0, 1), t: 0, energy: 1e7, seed: 1 });
    expect(pieceAt(p, -1, now())).toBe(false);
    expect(pieceAt(p, p.life + 1, now())).toBe(false);
  });
  it('on the ground pieces fall on arcs and are gone when back down', () => {
    const ps = groundPieces(sparks('grind', { at: vec3(), n: vec3(0, 0, 1), t: 0, energy: 1e6, seed: 3, closing: 2 }), vec3(0, 0, 1), 1.62);
    for (const p of ps) {
      const n = now();
      pieceAt(p, p.life, n);
      expect(n.pos.z).toBeGreaterThan(-0.5); // never far below where it started
    }
  });
});

describe('cooling (docs 4.2)', () => {
  it('a 1.5 mm panel from 900 K dims to 650 K in about 30 s; exact and additive', () => {
    const k = coolRate(1.5);
    expect(coolTime(900, k, 650)).toBeGreaterThan(20);
    expect(coolTime(900, k, 650)).toBeLessThan(40);
    expect(cooled(cooled(900, k, 10), k, 15)).toBeCloseTo(cooled(900, k, 25), 9);
    expect(coolTime(900, coolRate(HULL_MM), 650)).toBeGreaterThan(60); // 5 mm plate: about a minute and a half
  });
  it('sparks glow at most a few seconds; a slug spray is hotter and faster than grinding', () => {
    const g = sparks('grind', { at: vec3(), n: vec3(1, 0, 0), t: 0, energy: 6e6, seed: 2, closing: 2 });
    const s = sparks('slug', { at: vec3(), n: vec3(1, 0, 0), t: 0, energy: 1.25e8, seed: 2 });
    expect(g.length).toBeLessThan(s.length);
    for (const p of [...g, ...s]) expect(p.life).toBeLessThanOrEqual(DEBRIS.sparkLife);
    // A slug's spray is gone in a fraction of a second.
    for (const p of s) expect(p.life).toBeLessThanOrEqual(DEBRIS.sparkSeen.slug);
    const sp = (p: Piece) => Math.hypot(p.v.x, p.v.y, p.v.z);
    expect(Math.max(...s.map(sp))).toBeGreaterThan(10 * Math.max(...g.map(sp)));
    expect(Math.min(...s.map((p) => p.T0))).toBeGreaterThan(Math.max(...g.map((p) => p.T0)));
  });
});

describe('collisions (docs 4.4)', () => {
  it('dent depth from energy: a 3,000 t Packet at 1, 2, 4, 6 m/s', () => {
    const E = (v: number) => 0.5 * 3e6 * v * v;
    expect(dentDepth(E(1))).toBeCloseTo(0.075, 3);
    expect(dentDepth(E(2))).toBeCloseTo(0.3, 3);
    expect(dentDepth(E(4))).toBeCloseTo(1.2, 3);
    expect(dentDepth(E(6))).toBeCloseTo(2.7, 3);
  });
  it('shards in proportion to the energy, capped', () => {
    expect(shardCount(1.5e6)).toBeLessThanOrEqual(1);
    expect(shardCount(6e6)).toBe(3);
    expect(shardCount(24e6)).toBeGreaterThan(8);
    expect(shardCount(1e10)).toBe(DEBRIS.shardMax);
  });
});

describe('a radiator panel cut away (D2)', () => {
  const gone = (cell: number, t = 10): Mark => ({ kind: 'gone', part: 'radiators', at: vec3(0, 7, 0), n: vec3(0, 1, 0), size: 1, cell, t, energy: 0, harm: 0.01, hits: 1, glow: 2743, cool: coolRate(1.5) });
  it('is hidden in its cell on its wing only, and thrown once', () => {
    const m = gone(5);
    const p = panelPlace(RAD, 5)!;
    const c = panelCell(RAD, 5)!;
    const w = RAD.wings[c.wing], o = RAD.wings[1 - c.wing];
    // The cell's middle on its wing (either face): cut. The same place on the other wing, the next cell along, off the wing: not.
    expect(panelCut(vec3(p.at.x, p.at.y + 0.05 * w.dz, p.at.z - 0.05 * w.dy), m, RAD)).toBeGreaterThan(0.5);
    expect(panelCut(vec3(p.at.x, o.ry + o.dy * c.sc, o.rz + o.dz * c.sc), m, RAD)).toBeLessThan(0.5);
    expect(panelCut(vec3(p.at.x + c.cw, p.at.y, p.at.z), m, RAD)).toBeLessThan(0.5);
    expect(panelCut(vec3(p.at.x, p.at.y + 1 * w.dz, p.at.z - 1 * w.dy), m, RAD)).toBeLessThan(0.5);
    const w2 = new MarkWatch();
    // Seen over many frames: one panel, once.
    const list = [m];
    let panels = 0;
    for (let f = 0; f < 50; f++) for (const e of w2.look(list, 10 + f / 60)) panels += piecesFor(e, fsh, w2, 7).filter((x) => x.kind === 'panel').length;
    expect(panels).toBe(1);
    // Even if its event were seen again (a second watcher look-alike), the same mark throws no second panel.
    expect(piecesFor({ mark: m, fresh: true, energy: 0 }, fsh, w2, 7).filter((x) => x.kind === 'panel')).toHaveLength(0);
    // A second cell gone is a second panel.
    list.push(gone(6, 11));
    for (const e of w2.look(list, 11.1)) panels += piecesFor(e, fsh, w2, 8).filter((x) => x.kind === 'panel').length;
    expect(panels).toBe(2);
  });
  it('old marks seen first long after (a load) throw nothing', () => {
    const w = new MarkWatch();
    expect(w.look([gone(3, 0)], 1e6)).toHaveLength(0);
  });
  it('a cut panel is the size of a cell, where it hung, and drifts off slowly', () => {
    const w = new MarkWatch();
    const [e] = w.look([gone(4)], 10);
    const [panel] = piecesFor(e, fsh, w, 1);
    expect(panel.kind).toBe('panel');
    const c = panelCell(RAD, 4)!, p = panelPlace(RAD, 4)!;
    // The Packet's wings: 12 cells each, 4 along by 3 out, 1.4 m by 1.47 m.
    expect(c.cw).toBeCloseTo(1.4, 6);
    expect(c.ch).toBeCloseTo(4.4 / 3, 6);
    expect(panel.size.x).toBeCloseTo(c.cw * 0.97, 6);
    expect(panel.size.y).toBeCloseTo(c.ch * 0.97, 6);
    expect(panel.size.z).toBeLessThan(0.1);
    expect(Math.hypot(panel.at.x - p.at.x, panel.at.y - p.at.y, panel.at.z - p.at.z)).toBeLessThan(1e-9);
    expect(Math.abs(panel.spin)).toBeLessThan(0.35);
    const v = Math.hypot(panel.v.x, panel.v.y, panel.v.z);
    expect(v).toBeGreaterThanOrEqual(DEBRIS.panelMin);
    expect(v).toBeLessThan(5);
  });
});

describe('radiator wings found from the model', () => {
  it('a box per wing, any number of points: its root, direction, height and length', () => {
    const pts: { x: number; y: number; z: number }[] = [];
    for (const w of RAD.wings) {
      const n = { y: -w.dz, z: w.dy };
      for (let i = 0; i <= 10; i++) for (let j = 0; j <= 20; j++) for (const t of [-0.05, 0.05]) {
        const x = w.x0 + ((w.x1 - w.x0) * i) / 10, sv = (w.h * j) / 20;
        pts.push(vec3(x, w.ry + w.dy * sv + n.y * t, w.rz + w.dz * sv + n.z * t));
      }
    }
    const found = radiatorWings(pts);
    expect(found).toHaveLength(2);
    for (const f of found) {
      const w = RAD.wings.find((k) => Math.sign(k.ry) === Math.sign(f.ry))!;
      expect(f.h).toBeCloseTo(4.4, 3);
      expect(f.x1 - f.x0).toBeCloseTo(5.6, 6);
      expect(f.ry).toBeCloseTo(w.ry, 3);
      expect(f.rz).toBeCloseTo(w.rz, 3);
      expect(f.dy * w.dy + f.dz * w.dz).toBeCloseTo(1, 6);
      expect(f.thick).toBeLessThan(0.3);
    }
    // A band all round her is not wings.
    const band = Array.from({ length: 96 }, (_, i) => vec3(0, 5 * Math.cos(i / 15.28), 5 * Math.sin(i / 15.28)));
    expect(radiatorWings(band)).toHaveLength(0);
  });
});

describe('venting (docs 4.3)', () => {
  const base = { layout: PACKET_LAYOUT, hull, crew: 40, propellantKg: 2.206e6, t: 0 };
  it('the water vented equals the tanks leak at every condition', () => {
    for (let c = 0; c <= 1.0001; c += 0.05) {
      const parts: Conditions = { ...soundParts(), tanks: c };
      for (const marks of [[], [{ kind: 'hole', part: 'tanks', at: vec3(-10, 6, 0), n: vec3(0, 1, 0), size: 0.35, t: -5, energy: 1e8, harm: 0.01, hits: 1 } as Mark, { kind: 'cut', part: 'tanks', at: vec3(-12, 0, 6), to: vec3(-14, 0, 6), n: vec3(0, 0, 1), size: 0.1, t: -5, energy: 1e8, harm: 0.01, hits: 1 } as Mark]]) {
        const jets = ventJets({ ...base, parts, marks });
        const water = jets.filter((j) => j.kind === 'water').reduce((s, j) => s + j.mdot, 0);
        expect(water).toBeCloseTo(leakRate(parts) * base.propellantKg, 9);
      }
    }
    // A full Packet's tanks shot through: about 2.55 kg/s, 60 N.
    const j = ventJets({ ...base, parts: { ...soundParts(), tanks: 0 }, marks: [] });
    expect(j[0].mdot).toBeCloseTo(2.55, 1);
    expect(j[0].thrust).toBeGreaterThan(55);
    expect(j[0].thrust).toBeLessThan(70);
  });
  it('a 10 cm hole in a 5,000 m^3 deck: 1.9 kg/s, half pressure in about 40 minutes', () => {
    const hole: Mark = { kind: 'hole', part: 'crew', at: vec3(30, 6, 0), n: vec3(0, 1, 0), size: 0.1, t: 0, energy: 1e8, harm: 0.01, hits: 1 };
    const j = ventJets({ ...base, parts: soundParts(), marks: [hole] });
    expect(j).toHaveLength(1);
    expect(j[0].mdot).toBeCloseTo(1.85, 1);
    const air = deckAir(40);
    const half = (Math.LN2 * air) / (236 * Math.PI * 0.05 ** 2);
    expect(half / 60).toBeGreaterThan(30);
    expect(half / 60).toBeLessThan(50);
    expect(deckPressure([{ t: 0, area: Math.PI * 0.05 ** 2 }], air, half)).toBeCloseTo(0.5, 6);
  });
  it('its push is a closed form: an hour at a time sums to a day at once', () => {
    const marks: Mark[] = [
      { kind: 'hole', part: 'crew', at: vec3(30, 6, 0), n: vec3(0, 1, 0), size: 0.35, t: 1000, energy: 1e8, harm: 0.01, hits: 1 },
      { kind: 'hole', part: 'crew', at: vec3(28, 0, 6), n: vec3(0, 0, 1), size: 0.2, t: 5000, energy: 1e8, harm: 0.01, hits: 1 },
      { kind: 'hole', part: 'tanks', at: vec3(-10, -6, 0), n: vec3(0, -1, 0), size: 0.35, t: 0, energy: 1e8, harm: 0.01, hits: 1 },
    ];
    const o = { ...base, parts: { ...soundParts(), tanks: 0.2 }, marks };
    const day = ventImpulse(o, 0, 86400, 3e6);
    const sum = vec3();
    for (let h = 0; h < 24; h++) { const d = ventImpulse(o, h * 3600, (h + 1) * 3600, 3e6); sum.x += d.x; sum.y += d.y; sum.z += d.z; }
    expect(sum.x).toBeCloseTo(day.x, 9); expect(sum.y).toBeCloseTo(day.y, 9); expect(sum.z).toBeCloseTo(day.z, 9);
    // Pushed away from the holes; small (docs Q6: about a metre a second a day at most).
    expect(day.y).toBeGreaterThan(0); // water out of -Y pushes +Y; air out of +Y pushes -Y but has run out
    expect(Math.hypot(day.x, day.y, day.z)).toBeLessThan(5);
  });
  it('a sound ship vents nothing', () => {
    expect(ventJets({ ...base, parts: soundParts(), marks: [] })).toHaveLength(0);
    const d = ventImpulse({ ...base, parts: soundParts(), marks: [] }, 0, 86400, 3e6);
    expect(Math.hypot(d.x, d.y, d.z)).toBe(0);
  });
});

describe('the Sun past a body', () => {
  it('is hidden in the umbra and seen clear of it', () => {
    const sun = vec3(1.5e11, 0, 0), earth = { pos: vec3(), radius: 6.371e6 };
    expect(sunSeen(vec3(-7e6, 0, 0), sun, 6.96e8, [earth])).toBe(0);
    expect(sunSeen(vec3(0, 7e6, 0), sun, 6.96e8, [earth])).toBe(1);
    expect(sunSeen(vec3(7e6, 0, 0), sun, 6.96e8, [earth])).toBe(1);
  });
});
